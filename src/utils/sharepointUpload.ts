import { AccountInfo } from "@azure/msal-browser";
import {
  acquireSharePointAccessToken,
  getActiveMsalAccount,
  loginWithMicrosoftPopup,
  logoutMicrosoftPopup,
} from "../auth/msalConfig";
import { ManifestFlight } from "../types";
import { normalizeDcsFlightDate } from "./manifestParser";
import { idbGetItem, idbSetItem } from "./idbStorage";

export interface SharePointConfig {
  clientId: string;
  tenantId: string;
  siteId: string;
  driveId: string;
  folderId: string;
  autoSendOnOpen: boolean;
}

export interface SharePointUploadPayload {
  fileName: string;
  content: string;
  folderName: string;
  flightNumber?: string;
  date?: string;
  origin?: string;
}

export interface SharePointUploadResult {
  ok: boolean;
  error?: string;
  webUrl?: string;
}

const STORAGE_KEY = "kp_sharepoint_msal_config_v3";

const envDefaults: SharePointConfig = {
  clientId: (import.meta.env.VITE_AZURE_CLIENT_ID || "").trim(),
  tenantId: (import.meta.env.VITE_AZURE_TENANT_ID || "").trim() || "common",
  siteId: (import.meta.env.VITE_SHAREPOINT_SITE_ID || "").trim(),
  driveId: (import.meta.env.VITE_SHAREPOINT_DRIVE_ID || "").trim(),
  folderId: (import.meta.env.VITE_SHAREPOINT_FOLDER_ID || "").trim(),
  autoSendOnOpen: false,
};

const resolvedDriveIdCache = new Map<string, string>();

/**
 * Computes SharePoint target subfolder name:
 * e.g. flight.date="01DEC", flight.extractedYear="26" -> "Manifestes_01DEC2026"
 */
export function formatSharePointManifestFolderName(
  flight?: Pick<ManifestFlight, "date" | "extractedYear"> | null
): string {
  if (!flight) {
    return "Manifestes_SANS_DATE";
  }
  const normDate = normalizeDcsFlightDate(flight.date);
  const rawYear = (flight.extractedYear || "26").trim();
  const fullYear = /^\d{4}$/.test(rawYear)
    ? rawYear
    : /^\d{2}$/.test(rawYear)
    ? `20${rawYear}`
    : "2026";
  return `Manifestes_${normDate}${fullYear}`;
}

export function loadSharePointConfig(): SharePointConfig {
  try {
    const raw = idbGetItem(STORAGE_KEY);
    if (!raw) return { ...envDefaults };
    const parsed = JSON.parse(raw) as Partial<SharePointConfig>;
    return {
      clientId:
        typeof parsed.clientId === "string" && parsed.clientId.trim()
          ? parsed.clientId.trim()
          : envDefaults.clientId,
      tenantId:
        typeof parsed.tenantId === "string" && parsed.tenantId.trim()
          ? parsed.tenantId.trim()
          : envDefaults.tenantId,
      siteId:
        typeof parsed.siteId === "string" && parsed.siteId.trim()
          ? parsed.siteId.trim()
          : envDefaults.siteId,
      driveId:
        typeof parsed.driveId === "string" && parsed.driveId.trim()
          ? parsed.driveId.trim()
          : envDefaults.driveId,
      folderId:
        typeof parsed.folderId === "string" && parsed.folderId.trim()
          ? parsed.folderId.trim()
          : envDefaults.folderId,
      autoSendOnOpen: Boolean(parsed.autoSendOnOpen),
    };
  } catch {
    return { ...envDefaults };
  }
}

export function saveSharePointConfig(config: SharePointConfig): void {
  try {
    idbSetItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

export function isSharePointConfigured(config: SharePointConfig): boolean {
  const hasClient = config.clientId.trim().length > 0;
  const hasDestination =
    config.driveId.trim().length > 0 || config.siteId.trim().length > 0;
  return hasClient && hasDestination;
}

export async function getActiveMicrosoftAccount(
  config: SharePointConfig
): Promise<AccountInfo | null> {
  return getActiveMsalAccount(config.clientId, config.tenantId);
}

export async function signInWithMicrosoft(
  config: SharePointConfig
): Promise<{ account: AccountInfo; accessToken: string }> {
  return loginWithMicrosoftPopup(config.clientId, config.tenantId);
}

export async function signOutMicrosoft(
  config: SharePointConfig
): Promise<void> {
  resolvedDriveIdCache.clear();
  await logoutMicrosoftPopup(config.clientId, config.tenantId);
}

export async function acquireSharePointGraphToken(
  config: SharePointConfig
): Promise<string> {
  return acquireSharePointAccessToken(config.clientId, config.tenantId);
}

async function resolveDriveId(
  config: SharePointConfig,
  accessToken: string
): Promise<string> {
  const directDrive = config.driveId.trim();
  if (directDrive) return directDrive;

  const siteTarget = config.siteId.trim();
  if (!siteTarget) {
    throw new Error("Drive ID ou Site ID / URL SharePoint requis.");
  }

  const cached = resolvedDriveIdCache.get(siteTarget);
  if (cached) return cached;

  let driveLookupUrl: string;
  if (siteTarget.startsWith("http://") || siteTarget.startsWith("https://")) {
    const parsed = new URL(siteTarget);
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (
      segments.length >= 2 &&
      (segments[0].toLowerCase() === "sites" || segments[0].toLowerCase() === "teams")
    ) {
      driveLookupUrl = `https://graph.microsoft.com/v1.0/sites/${parsed.hostname}:/${segments[0]}/${segments[1]}:/drive?$select=id`;
    } else {
      driveLookupUrl = `https://graph.microsoft.com/v1.0/sites/${parsed.hostname}/drive?$select=id`;
    }
  } else {
    driveLookupUrl = `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(
      siteTarget
    )}/drive?$select=id`;
  }

  const res = await fetch(driveLookupUrl, {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Impossible de résoudre le Drive SharePoint (HTTP ${res.status})${
        errText ? `: ${errText.slice(0, 140)}` : ""
      }`
    );
  }
  const data = (await res.json()) as { id?: string };
  if (!data.id) {
    throw new Error("Drive SharePoint introuvable pour ce Site ID.");
  }
  resolvedDriveIdCache.set(siteTarget, data.id);
  return data.id;
}

/**
 * Uploads a manifest file via Microsoft Graph inside `Manifestes_<Date>`:
 * - With folderId: PUT /v1.0/drives/{driveId}/items/{folderId}:/{folderName}/{fileName}:/content
 * - Without folderId (root): PUT /v1.0/drives/{driveId}/root:/{folderName}/{fileName}:/content
 */
export async function uploadManifestToSharePoint(
  config: SharePointConfig,
  payload: SharePointUploadPayload,
  accessTokenOverride?: string
): Promise<SharePointUploadResult> {
  if (!isSharePointConfigured(config)) {
    return {
      ok: false,
      error:
        "Configuration Entra ID / SharePoint incomplète (Client ID et Drive ID ou Site ID requis).",
    };
  }

  try {
    const accessToken =
      accessTokenOverride || (await acquireSharePointGraphToken(config));
    const driveId = await resolveDriveId(config, accessToken);
    const folderId = config.folderId.trim();

    const encodedSubfolder = encodeURIComponent(payload.folderName);
    const encodedFile = encodeURIComponent(payload.fileName);

    const url =
      folderId && folderId.toLowerCase() !== "root"
        ? `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(
            driveId
          )}/items/${encodeURIComponent(
            folderId
          )}:/${encodedSubfolder}/${encodedFile}:/content`
        : `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(
            driveId
          )}/root:/${encodedSubfolder}/${encodedFile}:/content`;

    const fileBlob = new Blob([payload.content], {
      type: "text/plain;charset=utf-8",
    });

    const response = await fetch(url, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "text/plain;charset=utf-8",
      },
      body: fileBlob,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      return {
        ok: false,
        error: `HTTP ${response.status}${
          errorText ? `: ${errorText.slice(0, 160)}` : ""
        }`,
      };
    }

    const resultJson = (await response.json().catch(() => null)) as {
      webUrl?: string;
    } | null;
    return { ok: true, webUrl: resultJson?.webUrl };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Erreur réseau SharePoint.",
    };
  }
}
