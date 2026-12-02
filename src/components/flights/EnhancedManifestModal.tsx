/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccountInfo } from "@azure/msal-browser";
import {
  X,
  Download,
  Copy,
  Check,
  FileText,
  Layers,
  Plane,
  CloudUpload,
  Settings,
  Loader2,
  AlertCircle,
  CheckCircle2,
  LogIn,
  LogOut,
  FolderOpen,
} from "lucide-react";
import {
  FlightStatusDetail,
  ManifestFlight,
  PnrBagCheckinRecord,
} from "../../types";
import {
  downloadTextFile,
  formatEnhancedManifestFilename,
  generateAllEnhancedManifestsText,
  generateEnhancedManifestText,
} from "../../utils/manifestParser";
import {
  SharePointConfig,
  acquireSharePointGraphToken,
  formatSharePointManifestFolderName,
  getActiveMicrosoftAccount,
  isSharePointConfigured,
  loadSharePointConfig,
  saveSharePointConfig,
  signInWithMicrosoft,
  signOutMicrosoft,
  uploadManifestToSharePoint,
} from "../../utils/sharepointUpload";
import { useLanguage } from "../../context/LanguageContext";

interface EnhancedManifestModalProps {
  isOpen: boolean;
  onClose: () => void;
  flights: ManifestFlight[];
  selectedFlight: ManifestFlight | null;
  initialScope?: "SINGLE" | "ALL";
  flightStatusDetails?: FlightStatusDetail[];
  bagDetailsMap?: Record<string, PnrBagCheckinRecord>;
}

export const EnhancedManifestModal: React.FC<EnhancedManifestModalProps> = ({
  isOpen,
  onClose,
  flights,
  selectedFlight,
  initialScope = "SINGLE",
  flightStatusDetails,
  bagDetailsMap,
}) => {
  const { pick } = useLanguage();
  const [scope, setScope] = useState<"SINGLE" | "ALL">(initialScope);
  const [excludeUnboarded, setExcludeUnboarded] = useState(true);
  const [copied, setCopied] = useState(false);

  const [spConfig, setSpConfig] = useState<SharePointConfig>(() =>
    loadSharePointConfig()
  );
  const [msalAccount, setMsalAccount] = useState<AccountInfo | null>(null);
  const [msalBusy, setMsalBusy] = useState(false);
  const [showSpSettings, setShowSpSettings] = useState(false);
  const [spSending, setSpSending] = useState(false);
  const [spStatus, setSpStatus] = useState<{
    kind: "success" | "error" | "progress";
    message: string;
  } | null>(null);
  const autoSentForOpenRef = useRef(false);

  useEffect(() => {
    if (isOpen) {
      setScope(initialScope);
      setSpStatus(null);
      autoSentForOpenRef.current = false;
    }
  }, [isOpen, initialScope]);

  useEffect(() => {
    if (!isOpen || !spConfig.clientId.trim()) {
      setMsalAccount(null);
      return;
    }
    let cancelled = false;
    void getActiveMicrosoftAccount(spConfig).then((acct) => {
      if (!cancelled) setMsalAccount(acct);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, spConfig]);

  const activeFlight = selectedFlight || flights[0] || null;
  const effectiveScope = activeFlight ? scope : "ALL";

  const previewText = useMemo(() => {
    if (effectiveScope === "ALL" || !activeFlight) {
      return generateAllEnhancedManifestsText(flights, {
        excludeUnboarded,
        flightStatusDetails,
        bagDetailsMap,
      });
    }
    return generateEnhancedManifestText(activeFlight, {
      excludeUnboarded,
      flightStatusDetails,
      bagDetailsMap,
    });
  }, [
    effectiveScope,
    activeFlight,
    flights,
    excludeUnboarded,
    flightStatusDetails,
    bagDetailsMap,
  ]);

  const targetFolderLabel = useMemo(() => {
    const refFlight =
      effectiveScope === "SINGLE" && activeFlight ? activeFlight : flights[0];
    return formatSharePointManifestFolderName(refFlight);
  }, [effectiveScope, activeFlight, flights]);

  const handleMicrosoftSignIn = async () => {
    if (!spConfig.clientId.trim()) {
      setShowSpSettings(true);
      setSpStatus({
        kind: "error",
        message: pick(
          "Renseignez le Client ID de l'application Microsoft Entra ID.",
          "Enter the Microsoft Entra ID Application Client ID first."
        ),
      });
      return;
    }
    setMsalBusy(true);
    setSpStatus(null);
    try {
      const res = await signInWithMicrosoft(spConfig);
      setMsalAccount(res.account);
      setSpStatus({
        kind: "success",
        message: pick(
          `Connecté à Microsoft Entra ID (${res.account.username}).`,
          `Signed in to Microsoft Entra ID (${res.account.username}).`
        ),
      });
    } catch (err) {
      setSpStatus({
        kind: "error",
        message:
          err instanceof Error
            ? err.message
            : pick("Échec de connexion Microsoft.", "Microsoft sign-in failed."),
      });
    } finally {
      setMsalBusy(false);
    }
  };

  const handleMicrosoftSignOut = async () => {
    setMsalBusy(true);
    try {
      await signOutMicrosoft(spConfig);
      setMsalAccount(null);
      setSpStatus(null);
    } catch (err) {
      setSpStatus({
        kind: "error",
        message:
          err instanceof Error
            ? err.message
            : pick("Erreur de déconnexion.", "Sign-out error."),
      });
    } finally {
      setMsalBusy(false);
    }
  };

  const handleUploadToSharePoint = useCallback(
    async (targetFlights: ManifestFlight[], cfgOverride?: SharePointConfig) => {
      const cfg = cfgOverride || spConfig;
      if (!isSharePointConfigured(cfg)) {
        setShowSpSettings(true);
        setSpStatus({
          kind: "error",
          message: pick(
            "Configurez Entra ID (Client ID, Tenant ID) et SharePoint (Drive ID ou Site ID).",
            "Configure Entra ID (Client ID, Tenant ID) and SharePoint (Drive ID or Site ID) first."
          ),
        });
        return;
      }
      if (targetFlights.length === 0) return;

      setSpSending(true);
      let okCount = 0;
      let lastErr = "";

      let graphToken: string;
      try {
        setSpStatus({
          kind: "progress",
          message: pick(
            "Authentification Microsoft Entra ID (@azure/msal-browser)...",
            "Authenticating with Microsoft Entra ID (@azure/msal-browser)..."
          ),
        });
        graphToken = await acquireSharePointGraphToken(cfg);
        const acct = await getActiveMicrosoftAccount(cfg);
        if (acct) setMsalAccount(acct);
      } catch (err) {
        setSpSending(false);
        setSpStatus({
          kind: "error",
          message:
            err instanceof Error
              ? err.message
              : pick(
                  "Authentification Microsoft Entra ID requise.",
                  "Microsoft Entra ID authentication required."
                ),
        });
        return;
      }

      for (let i = 0; i < targetFlights.length; i++) {
        const flt = targetFlights[i];
        const fileName = formatEnhancedManifestFilename(flt);
        const folderName = formatSharePointManifestFolderName(flt);
        setSpStatus({
          kind: "progress",
          message: pick(
            `Envoi SharePoint (${i + 1}/${targetFlights.length}) : ${folderName}/${fileName}...`,
            `Uploading to SharePoint (${i + 1}/${targetFlights.length}): ${folderName}/${fileName}...`
          ),
        });
        const content = generateEnhancedManifestText(flt, {
          excludeUnboarded,
          flightStatusDetails,
          bagDetailsMap,
        });
        const res = await uploadManifestToSharePoint(
          cfg,
          {
            fileName,
            content,
            folderName,
            flightNumber: `${flt.airline}${flt.flightNumber}`,
            date: flt.date,
            origin: flt.origin,
          },
          graphToken
        );
        if (res.ok) {
          okCount += 1;
        } else {
          lastErr = res.error || "Erreur";
        }
      }

      setSpSending(false);
      if (okCount === targetFlights.length) {
        setSpStatus({
          kind: "success",
          message: pick(
            `${okCount} fichier(s) manifeste envoyé(s) sur SharePoint dans ${targetFolderLabel}.`,
            `${okCount} manifest file(s) uploaded to SharePoint in ${targetFolderLabel}.`
          ),
        });
      } else {
        setSpStatus({
          kind: "error",
          message: pick(
            `Envoyés : ${okCount}/${targetFlights.length}. Erreur : ${lastErr}`,
            `Uploaded: ${okCount}/${targetFlights.length}. Error: ${lastErr}`
          ),
        });
      }
    },
    [
      spConfig,
      excludeUnboarded,
      flightStatusDetails,
      bagDetailsMap,
      targetFolderLabel,
      pick,
    ]
  );

  // Automatic SharePoint send on open if enabled & configured
  useEffect(() => {
    if (!isOpen || flights.length === 0) return;
    if (autoSentForOpenRef.current) return;
    if (!spConfig.autoSendOnOpen || !isSharePointConfigured(spConfig)) return;

    autoSentForOpenRef.current = true;
    const targets =
      effectiveScope === "ALL" || !activeFlight ? flights : [activeFlight];
    void handleUploadToSharePoint(targets, spConfig);
  }, [
    isOpen,
    flights,
    spConfig,
    effectiveScope,
    activeFlight,
    handleUploadToSharePoint,
  ]);

  if (!isOpen || flights.length === 0) return null;

  const lineCount = previewText.split(/\r?\n/).length;

  const defaultFilename =
    effectiveScope === "ALL" || !activeFlight
      ? `ENHANCED_MANIFEST_${pick("TOUS_VOLS", "ALL_FLIGHTS")}_${flights[0]?.date || "KP"}.txt`
      : formatEnhancedManifestFilename(activeFlight);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(previewText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard fallback not required
    }
  };

  const handleDownload = () => {
    downloadTextFile(defaultFilename, previewText);
  };

  const handleDownloadAllSeparate = () => {
    flights.forEach((flt, idx) => {
      const fileName = formatEnhancedManifestFilename(flt);
      const content = generateEnhancedManifestText(flt, {
        excludeUnboarded,
        flightStatusDetails,
        bagDetailsMap,
      });
      if (idx === 0) {
        downloadTextFile(fileName, content);
      } else {
        window.setTimeout(() => {
          downloadTextFile(fileName, content);
        }, idx * 150);
      }
    });
  };

  const updateSpConfig = (patch: Partial<SharePointConfig>) => {
    setSpConfig((prev) => {
      const next = { ...prev, ...patch };
      saveSharePointConfig(next);
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#321B0A]/60 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl shadow-2xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E6D7C3] dark:border-[#4C2812] flex items-center justify-between gap-4 bg-[#FAF7F2] dark:bg-[#28170C]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                {pick("Export Enhanced Passenger Manifest", "Enhanced Passenger Manifest Export")}
              </h3>
              <p className="text-xs text-[#6E472B] dark:text-[#DECAB1] font-medium">
                {pick(
                  "Format DCS complet (C/Y, poids de chaque bagage, billet bébé INF, carte fidélité FF) · SharePoint Entra ID (MSAL + Graph)",
                  "Full DCS format (C/Y, all bag weights, infant ticket INF, frequent flyer FF) · SharePoint Entra ID (MSAL + Graph)"
                )}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-lg text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A] dark:hover:text-[#FAF7F2] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] transition cursor-pointer"
            aria-label={pick("Fermer", "Close")}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Controls Bar */}
        <div className="px-6 py-3 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-white dark:bg-[#1F1209] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {activeFlight && (
              <button
                type="button"
                onClick={() => setScope("SINGLE")}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-2 border transition cursor-pointer ${
                  effectiveScope === "SINGLE"
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] border-[#4C2812] dark:border-[#E89C1D]"
                    : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#4C2812] dark:text-[#FAF7F2] border-[#E6D7C3] dark:border-[#5C351B] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                }`}
              >
                <Plane className="w-3.5 h-3.5" />
                {formatEnhancedManifestFilename(activeFlight)}
              </button>
            )}

            <button
              type="button"
              onClick={() => setScope("ALL")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-2 border transition cursor-pointer ${
                effectiveScope === "ALL"
                  ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] border-[#4C2812] dark:border-[#E89C1D]"
                  : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#4C2812] dark:text-[#FAF7F2] border-[#E6D7C3] dark:border-[#5C351B] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              {pick(
                `Tous les vols combinés (${flights.length})`,
                `All combined flights (${flights.length})`
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs font-medium text-[#4C2812] dark:text-[#FAF7F2] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={excludeUnboarded}
                onChange={(e) => setExcludeUnboarded(e.target.checked)}
                className="rounded border-[#D8C3A5] dark:border-[#5C351B] text-[#4C2812] focus:ring-[#E89C1D]"
              />
              {pick(
                "Exclure sans siège / non embarqués",
                "Exclude unseated / offloaded"
              )}
            </label>

            <button
              type="button"
              onClick={() => setShowSpSettings((prev) => !prev)}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                showSpSettings || isSharePointConfigured(spConfig)
                  ? "border-sky-600/40 bg-sky-50 dark:bg-sky-950/30 text-sky-800 dark:text-sky-300"
                  : "border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[#4C2812] dark:text-[#DECAB1]"
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>SharePoint ({msalAccount ? msalAccount.username : "Entra ID"})</span>
            </button>
          </div>
        </div>

        {/* SharePoint Collapsible Configuration Panel */}
        {showSpSettings && (
          <div className="px-6 py-3.5 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-sky-50/60 dark:bg-[#19110A] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                <CloudUpload className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <span>
                  {pick(
                    "Architecture SharePoint : React → @azure/msal-browser → Microsoft Entra ID → Microsoft Graph → SharePoint",
                    "SharePoint Architecture: React → @azure/msal-browser → Microsoft Entra ID → Microsoft Graph → SharePoint"
                  )}
                </span>
              </div>

              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] text-[11px] font-mono text-[#4C2812] dark:text-[#F7BA42]">
                <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {pick("Sous-dossier :", "Subfolder:")} <strong>{targetFolderLabel}</strong>
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5">
              <input
                type="text"
                value={spConfig.clientId}
                onChange={(e) => updateSpConfig({ clientId: e.target.value })}
                placeholder="VITE_AZURE_CLIENT_ID (Client ID)"
                className="px-3 py-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] text-xs font-mono text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <input
                type="text"
                value={spConfig.tenantId}
                onChange={(e) => updateSpConfig({ tenantId: e.target.value })}
                placeholder="VITE_AZURE_TENANT_ID (Tenant ID)"
                className="px-3 py-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] text-xs font-mono text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <input
                type="text"
                value={spConfig.driveId}
                onChange={(e) => updateSpConfig({ driveId: e.target.value })}
                placeholder="VITE_SHAREPOINT_DRIVE_ID (Drive ID)"
                className="px-3 py-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] text-xs font-mono text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <input
                type="text"
                value={spConfig.folderId}
                onChange={(e) => updateSpConfig({ folderId: e.target.value })}
                placeholder="VITE_SHAREPOINT_FOLDER_ID (ou root)"
                className="px-3 py-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] text-xs font-mono text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <input
                type="text"
                value={spConfig.siteId}
                onChange={(e) => updateSpConfig({ siteId: e.target.value })}
                placeholder="Site ID ou URL (si Drive ID vide)"
                className="px-3 py-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] text-xs font-mono text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {msalAccount ? (
                  <>
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 font-semibold font-mono">
                      {msalAccount.name ? `${msalAccount.name} · ` : ""}
                      {msalAccount.username}
                    </span>
                    <button
                      type="button"
                      disabled={msalBusy}
                      onClick={() => void handleMicrosoftSignOut()}
                      className="px-2.5 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] hover:bg-rose-50 dark:hover:bg-rose-950/30 text-[#4C2812] dark:text-[#FAF7F2] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      {pick("Déconnexion", "Sign out")}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={msalBusy}
                    onClick={() => void handleMicrosoftSignIn()}
                    className="px-3 py-1.5 rounded-lg bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {msalBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <LogIn className="w-3.5 h-3.5" />
                    )}
                    {pick(
                      "Connexion Microsoft (Entra ID)",
                      "Sign in with Microsoft (Entra ID)"
                    )}
                  </button>
                )}
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#4C2812] dark:text-[#FAF7F2] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={spConfig.autoSendOnOpen}
                  onChange={(e) => updateSpConfig({ autoSendOnOpen: e.target.checked })}
                  className="rounded border-[#D8C3A5] dark:border-[#5C351B] text-sky-600 focus:ring-sky-500"
                />
                {pick(
                  "Envoyer automatiquement sur SharePoint à l'ouverture de cette fenêtre",
                  "Automatically upload to SharePoint when opening this window"
                )}
              </label>
            </div>
          </div>
        )}

        {/* SharePoint Upload Feedback Banner */}
        {spStatus && (
          <div
            className={`px-6 py-2 text-xs font-medium flex items-center gap-2 border-b ${
              spStatus.kind === "success"
                ? "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300"
                : spStatus.kind === "error"
                ? "bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300"
                : "bg-sky-50 dark:bg-sky-950/30 border-sky-200 dark:border-sky-800 text-sky-800 dark:text-sky-300"
            }`}
          >
            {spStatus.kind === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : spStatus.kind === "error" ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
            )}
            <span>{spStatus.message}</span>
          </div>
        )}

        {/* Monospace Preview */}
        <div className="flex-1 overflow-auto bg-[#231206] p-5 border-y border-transparent dark:border-[#4C2812]">
          <pre className="font-mono text-[11px] leading-relaxed text-[#FAF7F2] whitespace-pre tabular-nums">
            {previewText}
          </pre>
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-3.5 border-t border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#6E472B] dark:text-[#DECAB1] font-medium font-mono tabular-nums">
            {defaultFilename} · {lineCount} {pick("lignes", "lines")} · SharePoint: {targetFolderLabel}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              className="px-3 py-2 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11] text-[#4C2812] dark:text-[#FAF7F2] text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  {pick("Copié", "Copied")}
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  {pick("Copier", "Copy")}
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownload}
              className="px-3.5 py-2 rounded-lg bg-[#4C2812] dark:bg-[#5C3016] hover:bg-[#321B0A] dark:hover:bg-[#6E3B1D] text-[#F7BA42] border border-transparent dark:border-[#E89C1D]/45 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {pick("Télécharger (.txt)", "Download (.txt)")}
            </button>

            {flights.length > 1 && (
              <button
                type="button"
                onClick={handleDownloadAllSeparate}
                className="px-3.5 py-2 rounded-lg bg-[#8C5214] hover:bg-[#6E472B] text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                title={pick(
                  "Télécharger simultanément chaque vol dans son propre fichier .txt (ex: KP023-01DEC26 FNA.txt)",
                  "Download each flight simultaneously as its own .txt file (e.g. KP023-01DEC26 FNA.txt)"
                )}
              >
                <Layers className="w-3.5 h-3.5" />
                {pick(
                  `Télécharger tous vol par vol (${flights.length})`,
                  `Download all flight by flight (${flights.length})`
                )}
              </button>
            )}

            {effectiveScope === "SINGLE" && activeFlight && (
              <button
                type="button"
                disabled={spSending}
                onClick={() => void handleUploadToSharePoint([activeFlight])}
                className="px-3.5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                title={pick(
                  `Envoyer ${formatEnhancedManifestFilename(activeFlight)} dans ${formatSharePointManifestFolderName(activeFlight)}`,
                  `Upload ${formatEnhancedManifestFilename(activeFlight)} to ${formatSharePointManifestFolderName(activeFlight)}`
                )}
              >
                {spSending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CloudUpload className="w-3.5 h-3.5" />
                )}
                {pick("Envoyer SharePoint", "Send to SharePoint")}
              </button>
            )}

            {flights.length > 1 && (
              <button
                type="button"
                disabled={spSending}
                onClick={() => void handleUploadToSharePoint(flights)}
                className="px-3.5 py-2 rounded-lg bg-sky-800 hover:bg-sky-900 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
                title={pick(
                  `Envoyer tous les fichiers vol par vol vers SharePoint (${targetFolderLabel})`,
                  `Upload all files flight by flight to SharePoint (${targetFolderLabel})`
                )}
              >
                {spSending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CloudUpload className="w-3.5 h-3.5" />
                )}
                {pick(
                  `Envoyer tous vol par vol SharePoint (${flights.length})`,
                  `Send all flight by flight SharePoint (${flights.length})`
                )}
              </button>
            )}

            {flights.length === 1 && effectiveScope === "ALL" && (
              <button
                type="button"
                disabled={spSending}
                onClick={() => void handleUploadToSharePoint(flights)}
                className="px-3.5 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
              >
                {spSending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CloudUpload className="w-3.5 h-3.5" />
                )}
                {pick("Envoyer SharePoint", "Send to SharePoint")}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
