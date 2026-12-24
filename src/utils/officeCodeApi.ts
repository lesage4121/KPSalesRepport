/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { OfficeCodeImportResult, OfficeCodeRecord } from "../types";
import { idbGetItem, idbRemoveItem } from "./idbStorage";

const DB_NAME = "kp_office_codes_db";
const DB_VERSION = 1;
const STORE_NAME = "office_codes";
const LEGACY_STORAGE_KEY = "kp_office_codes_v1";
export const OFFICE_CODES_UPDATED_EVENT = "kp-office-codes-updated";

export interface OfficeCodeInput {
  city: string;
  officeCode: string;
  ac: string;
  oac?: string;
  oacFull?: string;
  airline?: string;
  vxcr?: string;
  tkt: boolean;
  bill: boolean;
  ntkt: boolean;
  ndc: boolean;
  asr: boolean;
  isDefault: boolean;
}

let memoryCache: OfficeCodeRecord[] | null = null;
let dbPromise: Promise<IDBDatabase> | null = null;

function formatOfficeCode(digits: string): string {
  const clean = digits.replace(/\D/g, "");
  if (clean.length !== 8) return clean;
  return `${clean.slice(0, 3)} ${clean.slice(3, 5)} ${clean.slice(5, 7)} ${clean.slice(7, 8)}`;
}

function buildRecordId(city: string, ac: string, officeCode: string): string {
  return `${city.toUpperCase()}_${ac.toUpperCase()}_${officeCode.replace(/\D/g, "")}`;
}

function sortRecords(records: OfficeCodeRecord[]): OfficeCodeRecord[] {
  return [...records].sort((a, b) => {
    const cityCmp = a.city.localeCompare(b.city);
    if (cityCmp !== 0) return cityCmp;
    const acCmp = a.ac.localeCompare(b.ac);
    if (acCmp !== 0) return acCmp;
    return a.officeCode.localeCompare(b.officeCode);
  });
}

function notifyUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OFFICE_CODES_UPDATED_EVENT));
  }
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB non disponible dans ce navigateur."));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error("Impossible d'ouvrir la base IndexedDB."));
    };
  });

  return dbPromise;
}

function readLegacyLocalStorage(): OfficeCodeRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = idbGetItem(LEGACY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfficeCodeRecord[]) : [];
  } catch {
    return [];
  }
}

function clearLegacyLocalStorage(): void {
  if (typeof window === "undefined") return;
  try {
    idbRemoveItem(LEGACY_STORAGE_KEY);
  } catch {
    // ignore
  }
}

async function readAllFromDb(): Promise<OfficeCodeRecord[]> {
  try {
    const db = await openDb();
    const rows = await new Promise<OfficeCodeRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () =>
        resolve(Array.isArray(req.result) ? (req.result as OfficeCodeRecord[]) : []);
      req.onerror = () => reject(req.error || new Error("Erreur de lecture IndexedDB."));
    });

    if (rows.length > 0) {
      const sorted = sortRecords(rows);
      memoryCache = sorted;
      return sorted;
    }

    // One-time migration from legacy localStorage if present
    const legacy = readLegacyLocalStorage();
    if (legacy.length > 0) {
      const saved = await writeAllToDb(legacy);
      clearLegacyLocalStorage();
      return saved;
    }

    memoryCache = [];
    return [];
  } catch {
    if (memoryCache) return memoryCache;
    return readLegacyLocalStorage();
  }
}

async function writeAllToDb(records: OfficeCodeRecord[]): Promise<OfficeCodeRecord[]> {
  const sorted = sortRecords(records);
  const db = await openDb();

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.clear();
    for (const rec of sorted) {
      store.put(rec);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error || new Error("Impossible d'enregistrer dans IndexedDB."));
    tx.onabort = () =>
      reject(tx.error || new Error("Enregistrement IndexedDB interrompu."));
  });

  memoryCache = sorted;
  clearLegacyLocalStorage();
  notifyUpdated();
  return sorted;
}

function parseBoolFlag(token: string | undefined): boolean {
  if (!token) return false;
  const up = token.trim().toUpperCase();
  return up === "YES" || up === "Y" || up === "TRUE" || up === "1";
}

export function parseOfficeCodesFile(rawText: string): {
  records: OfficeCodeRecord[];
  stationsFound: string[];
} {
  const normalized = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  const nowIso = new Date().toISOString();

  const byKey = new Map<string, OfficeCodeRecord>();
  const byOfficeCode = new Map<string, OfficeCodeRecord>();
  const stationsSet = new Set<string>();

  let currentCity = "";

  for (const rawLine of lines) {
    // Strip leading form-feed characters (\f) often emitted by Sabre before WJ<CITY>
    const cleaned = rawLine.replace(/\f+/g, "").trim();
    if (!cleaned) continue;

    // Station header line: e.g. WJ*ABJ, WJABJ or PTRWJABJ
    const headerMatch = cleaned.match(/^(?:PTR)?WJ\*?([A-Z0-9]{3})$/i);
    if (headerMatch) {
      currentCity = headerMatch[1].toUpperCase();
      stationsSet.add(currentCity);
      continue;
    }

    // Ignore separator / table header / totals / footer lines
    if (
      /^[-=_]{3,}$/.test(cleaned) ||
      /^STATION\s+OFFICE\s+ACCOUNT/i.test(cleaned) ||
      /^STATION\s+CITY\s+TKT/i.test(cleaned) ||
      /^TOTALS\b/i.test(cleaned) ||
      /^[A-Z0-9]{3}\.[A-Z0-9]+\s+\d{4}\s+\d{2}-[A-Z]{3}-\d{4}/i.test(cleaned) ||
      /^WINCMD\(/i.test(cleaned)
    ) {
      continue;
    }

    // Table 1 row:
    // 032 22 51 6 KP ABJ CT 0322251 CTO
    const mainMatch = cleaned.match(
      /^(\d{3})\s+(\d{2})\s+(\d{2})\s+(\d)\s+([A-Z0-9]{2})\s+([A-Z]{3})\s+([A-Z0-9]{2})\s*(.*)$/i
    );
    if (mainMatch) {
      const officeCode = `${mainMatch[1]}${mainMatch[2]}${mainMatch[3]}${mainMatch[4]}`;
      const airline = mainMatch[5].toUpperCase();
      const city = mainMatch[6].toUpperCase();
      const ac = mainMatch[7].toUpperCase();
      const oacFull = (mainMatch[8] || "").trim().replace(/\s+/g, " ");
      const oacParts = oacFull.split(" ").filter(Boolean);
      const oac =
        oacParts.length >= 2
          ? oacParts.slice(1).join(" ").toUpperCase()
          : (oacParts[0] || "").toUpperCase();

      stationsSet.add(city);
      currentCity = city;

      const id = buildRecordId(city, ac, officeCode);
      const existing = byKey.get(id);
      const record: OfficeCodeRecord = existing
        ? {
            ...existing,
            officeCode,
            officeCodeFormatted: formatOfficeCode(officeCode),
            airline,
            city,
            ac,
            oac,
            oacFull,
            source: "IMPORT",
            updatedAt: nowIso,
          }
        : {
            id,
            officeCode,
            officeCodeFormatted: formatOfficeCode(officeCode),
            airline,
            city,
            ac,
            oac,
            oacFull,
            tkt: false,
            bill: false,
            ntkt: false,
            ndc: false,
            asr: false,
            isDefault: false,
            vxcr: airline,
            source: "IMPORT",
            updatedAt: nowIso,
          };

      byKey.set(id, record);
      byOfficeCode.set(`${city}_${officeCode}`, record);
      continue;
    }

    // Table 2 row (rights):
    // 032 22 51 6 ABJCT YES YES YES NO YES KP
    // or with explicit DEFAULT column (6 YES/NO tokens):
    // 032 22 51 6 ABJCT YES YES YES NO YES NO KP
    const rightsMatch = cleaned.match(
      /^(\d{3})\s+(\d{2})\s+(\d{2})\s+(\d)\s+([A-Z]{3})([A-Z0-9]{2})\s+(.+)$/i
    );
    if (rightsMatch) {
      const officeCode = `${rightsMatch[1]}${rightsMatch[2]}${rightsMatch[3]}${rightsMatch[4]}`;
      const city = rightsMatch[5].toUpperCase();
      const ac = rightsMatch[6].toUpperCase();
      const restTokens = rightsMatch[7].trim().split(/\s+/).filter(Boolean);

      const boolTokens: string[] = [];
      let vxcr = "";
      for (const tok of restTokens) {
        const up = tok.toUpperCase();
        if (up === "YES" || up === "NO" || up === "Y" || up === "N") {
          boolTokens.push(up);
        } else {
          vxcr = up;
        }
      }

      const tkt = parseBoolFlag(boolTokens[0]);
      const bill = parseBoolFlag(boolTokens[1]);
      const ntkt = parseBoolFlag(boolTokens[2]);
      const ndc = parseBoolFlag(boolTokens[3]);
      const asr = parseBoolFlag(boolTokens[4]);
      const isDefault = boolTokens.length >= 6 ? parseBoolFlag(boolTokens[5]) : false;

      const id = buildRecordId(city, ac, officeCode);
      const target = byKey.get(id) || byOfficeCode.get(`${city}_${officeCode}`);

      if (target) {
        target.tkt = tkt;
        target.bill = bill;
        target.ntkt = ntkt;
        target.ndc = ndc;
        target.asr = asr;
        target.isDefault = isDefault;
        if (vxcr) target.vxcr = vxcr;
        target.updatedAt = nowIso;
      } else {
        if (city || currentCity) stationsSet.add(city || currentCity);
        const newRec: OfficeCodeRecord = {
          id,
          officeCode,
          officeCodeFormatted: formatOfficeCode(officeCode),
          airline: vxcr || "KP",
          city,
          ac,
          oac: ac === "AP" ? "ATO" : ac === "CT" ? "CTO" : "WEB",
          oacFull: "",
          tkt,
          bill,
          ntkt,
          ndc,
          asr,
          isDefault,
          vxcr: vxcr || "KP",
          source: "IMPORT",
          updatedAt: nowIso,
        };
        byKey.set(id, newRec);
        byOfficeCode.set(`${city}_${officeCode}`, newRec);
      }
    }
  }

  return {
    records: Array.from(byKey.values()),
    stationsFound: Array.from(stationsSet).filter(Boolean).sort(),
  };
}

function buildValidatedRecord(input: OfficeCodeInput): OfficeCodeRecord {
  const rawCity = String(input.city ?? "").trim().toUpperCase();
  const rawOc = String(input.officeCode ?? "").replace(/\D/g, "");
  const rawAc = String(input.ac ?? "").trim().toUpperCase();
  const rawOac = String(input.oac ?? "").trim().toUpperCase();
  const rawAirline = String(input.airline ?? "KP").trim().toUpperCase() || "KP";
  const rawVxcr = String(input.vxcr ?? rawAirline).trim().toUpperCase() || rawAirline;

  if (!/^[A-Z0-9]{3}$/.test(rawCity)) {
    throw new Error("Le code ville (CITY) doit contenir exactement 3 caractères.");
  }
  if (!/^\d{8}$/.test(rawOc)) {
    throw new Error("L'office code (OC) doit contenir exactement 8 chiffres.");
  }
  if (!/^[A-Z0-9]{2}$/.test(rawAc)) {
    throw new Error("Le code canal (AC) doit contenir exactement 2 caractères (ex: AP, CT).");
  }

  const oacFull =
    String(input.oacFull ?? "").trim() || `${rawOc.slice(0, 7)} ${rawOac || rawAc}`.trim();

  return {
    id: buildRecordId(rawCity, rawAc, rawOc),
    officeCode: rawOc,
    officeCodeFormatted: formatOfficeCode(rawOc),
    airline: rawAirline.slice(0, 2),
    city: rawCity,
    ac: rawAc,
    oac: rawOac || (rawAc === "AP" ? "ATO" : rawAc === "CT" ? "CTO" : "WEB"),
    oacFull,
    tkt: Boolean(input.tkt),
    bill: Boolean(input.bill),
    ntkt: Boolean(input.ntkt),
    ndc: Boolean(input.ndc),
    asr: Boolean(input.asr),
    isDefault: Boolean(input.isDefault),
    vxcr: rawVxcr.slice(0, 2),
    source: "MANUAL",
    updatedAt: new Date().toISOString(),
  };
}

export async function fetchOfficeCodes(city?: string): Promise<OfficeCodeRecord[]> {
  const all = await readAllFromDb();
  if (!city) return all;
  const target = city.trim().toUpperCase();
  return all.filter((r) => r.city === target);
}

export async function saveOfficeCode(
  input: OfficeCodeInput,
  existingId?: string
): Promise<OfficeCodeRecord[]> {
  const record = buildValidatedRecord(input);
  const existing = await readAllFromDb();
  const next = existing.filter((r) =>
    existingId ? r.id !== existingId && r.id !== record.id : r.id !== record.id
  );
  next.push(record);
  return writeAllToDb(next);
}

export async function deleteOfficeCode(id: string): Promise<OfficeCodeRecord[]> {
  const existing = await readAllFromDb();
  const next = existing.filter((r) => r.id !== id);
  if (next.length === existing.length) {
    throw new Error("Office code introuvable.");
  }
  return writeAllToDb(next);
}

export async function importOfficeCodesFile(
  rawText: string
): Promise<OfficeCodeImportResult> {
  if (!rawText || !rawText.trim()) {
    throw new Error("Le contenu du fichier est vide.");
  }

  const { records: parsedRecords, stationsFound } = parseOfficeCodesFile(rawText);
  if (parsedRecords.length === 0) {
    throw new Error(
      "Aucun bloc WJ / office_code valide n'a été détecté dans ce fichier."
    );
  }

  const existing = await readAllFromDb();
  const map = new Map<string, OfficeCodeRecord>();
  for (const rec of existing) {
    map.set(rec.id, rec);
  }

  let createdCount = 0;
  let updatedCount = 0;
  for (const rec of parsedRecords) {
    if (map.has(rec.id)) {
      updatedCount++;
    } else {
      createdCount++;
    }
    map.set(rec.id, rec);
  }

  const saved = await writeAllToDb(Array.from(map.values()));
  return {
    records: saved,
    importedCount: parsedRecords.length,
    createdCount,
    updatedCount,
    stationsFound,
  };
}
