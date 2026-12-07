/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Upload,
  FolderSearch,
  FileText,
  FileSpreadsheet,
  Trash2,
  Search,
  Check,
  X,
  AlertTriangle,
  Calendar,
  DollarSign,
  Building2,
  TrendingUp,
  SlidersHorizontal,
  Loader2,
  CheckCircle2,
  RotateCcw,
  BarChart3,
} from "lucide-react";
import {
  RefundProtectRecord,
  RefundProtectFileMeta,
  RefundProtectShares,
  TktDocumentInfo,
  loadRefundProtectFromDb,
  saveRefundProtectStorage,
  clearRefundProtectStorage,
  parseTktMsrFileAsync,
  parseTktDocumentFileAsync,
  enrichRecordsWithTktDocInfo,
  checkMissingRefundProtectFiles,
  exportRefundProtectReportToPDF,
  exportRefundProtectReportToExcel,
  exportRefundProtectCurrencySummaryToPDF,
  exportRefundProtectCurrencySummaryToExcel,
  loadRefundProtectShares,
  saveRefundProtectShares,
  loadLastFolderPath,
  saveLastFolderPath,
  saveFolderHandleToDb,
  loadFolderHandleFromDb,
  isValidTktMsrFileName,
  isValidTktDocumentFileName,
  isSupportedRefundProtectFileName,
  extractFileDateFromName,
  REFUND_PROTECT_UPDATED_EVENT,
} from "../../utils/refundProtectParser";
import { useLanguage } from "../../context/LanguageContext";
import { TablePagination } from "../ui/TablePagination";
import { XofRatesPopover } from "./XofRatesPopover";
import { RefundProtectAnalyticsView } from "./RefundProtectAnalyticsView";
import {
  loadDisplayCurrency,
  loadXofRates,
  formatCurrencyAmount,
  convertAmountBetweenCurrencies,
} from "../../utils/emdAudit";

type RefundProtectSubTab = "REPORTS" | "ANALYTICS" | "IMPORT";

interface ImportProgressState {
  isRunning: boolean;
  phase: "SCANNING" | "FILTERING" | "PARSING" | "SAVING" | "DONE";
  currentFileName: string;
  currentFileIndex: number;
  totalFiles: number;
  ignoredFilesCount: number;
  skippedAlreadyReadCount: number;
  processedLines: number;
  totalLines: number;
  foundRptCount: number;
  percent: number;
}

function getDefaultLastWeekRange(): { from: string; to: string } {
  const now = new Date();
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const from = new Date(to);
  from.setDate(from.getDate() - 7);
  const fmt = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };
  return { from: fmt(from), to: fmt(to) };
}

function getLast30DaysRange(): { from: string; to: string } {
  const now = new Date();
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const from = new Date(to);
  from.setDate(from.getDate() - 30);
  const fmt = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };
  return { from: fmt(from), to: fmt(to) };
}

/**
 * Custom Insurance Emblem Logo for Refund Protect (Shield + Protective Umbrella + Check)
 */
const RefundProtectInsuranceLogo: React.FC<{ className?: string }> = ({
  className = "w-12 h-12 shrink-0",
}) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-label="Refund Protect Insurance Logo"
  >
    <defs>
      <linearGradient id="rpShieldGrad" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#4C2812" />
        <stop offset="100%" stopColor="#1F1209" />
      </linearGradient>
      <linearGradient id="rpUmbrellaGrad" x1="18" y1="18" x2="46" y2="34" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#F7BA42" />
        <stop offset="100%" stopColor="#E89C1D" />
      </linearGradient>
    </defs>
    {/* Outer Shield */}
    <path
      d="M32 5L54 13.5V30.5C54 44.5 44.4 55.2 32 59.5C19.6 55.2 10 44.5 10 30.5V13.5L32 5Z"
      fill="url(#rpShieldGrad)"
      stroke="#E89C1D"
      strokeWidth="2.5"
      strokeLinejoin="round"
    />
    {/* Inner Shield Trim */}
    <path
      d="M32 10.2L49.2 16.9V30.2C49.2 41.3 41.7 49.9 32 53.7C22.3 49.9 14.8 41.3 14.8 30.2V16.9L32 10.2Z"
      stroke="#F7BA42"
      strokeOpacity="0.35"
      strokeWidth="1.2"
      strokeLinejoin="round"
    />
    {/* Insurance Umbrella Dome */}
    <path
      d="M19 30C19 22.8 24.8 17.5 32 17.5C39.2 17.5 45 22.8 45 30C42.5 28.7 39.8 28.7 37.3 30C35.5 28.8 33.8 28.8 32 30C30.2 28.8 28.5 28.8 26.7 30C24.2 28.7 21.5 28.7 19 30Z"
      fill="url(#rpUmbrellaGrad)"
    />
    {/* Umbrella Stem & Hook */}
    <path
      d="M32 15.5V39.5C32 41.4 30.5 43 28.6 43C27 43 25.8 41.9 25.6 40.4"
      stroke="#FAF7F2"
      strokeWidth="2.2"
      strokeLinecap="round"
    />
    {/* Verified Protection Check Badge */}
    <circle cx="44.5" cy="44.5" r="9.5" fill="#16A34A" stroke="#FAF7F2" strokeWidth="2" />
    <path
      d="M40.5 44.6L43.2 47.3L48.7 41.8"
      stroke="#FFFFFF"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const RefundProtectModule: React.FC = () => {
  const { locale, pick } = useLanguage();
  const isEn = locale !== "fr-FR";

  const [activeSubTab, setActiveSubTab] = useState<RefundProtectSubTab>("REPORTS");
  const [records, setRecords] = useState<RefundProtectRecord[]>([]);
  const [files, setFiles] = useState<RefundProtectFileMeta[]>([]);
  const [docInfoList, setDocInfoList] = useState<TktDocumentInfo[]>([]);
  const [shares, setShares] = useState<RefundProtectShares>(() => loadRefundProtectShares());
  const [dbLoaded, setDbLoaded] = useState(false);

  // Filters (Emission date interval defaults to last week)
  const defaultRange = useMemo(() => getDefaultLastWeekRange(), []);
  const [dateFrom, setDateFrom] = useState<string>(defaultRange.from);
  const [dateTo, setDateTo] = useState<string>(defaultRange.to);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCurrency, setSelectedCurrency] = useState("ALL");
  const [selectedChannel, setSelectedChannel] = useState("ALL");
  const [selectedIssueCity, setSelectedIssueCity] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // Share adjustment modal state
  const [isSharesModalOpen, setIsSharesModalOpen] = useState(false);
  const [draftAskyPct, setDraftAskyPct] = useState<number>(Math.round(shares.askySharePct * 100));

  // Folder path input & import progress
  const [folderPath, setFolderPath] = useState<string>(() => loadLastFolderPath());
  const [importProgress, setImportProgress] = useState<ImportProgressState | null>(null);

  const [displayCurrency, setDisplayCurrency] = useState<string>(() => loadDisplayCurrency());
  const [xofRates, setXofRates] = useState<Record<string, number>>(() => loadXofRates());
  const [feedback, setFeedback] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const refreshFromDb = useCallback(async () => {
    const data = await loadRefundProtectFromDb();
    setRecords(data.records);
    setFiles(data.files);
    setDocInfoList(data.docInfoList);
    setShares(data.shares);
    if (data.lastFolderPath) {
      setFolderPath((prev) => prev || data.lastFolderPath);
    }
    setDbLoaded(true);
  }, []);

  useEffect(() => {
    void refreshFromDb();
    const handleUpdate = () => {
      void refreshFromDb();
    };
    window.addEventListener(REFUND_PROTECT_UPDATED_EVENT, handleUpdate);
    const syncCur = () => setDisplayCurrency(loadDisplayCurrency());
    const syncRates = () => setXofRates(loadXofRates());
    window.addEventListener("kp-display-currency-updated", syncCur);
    window.addEventListener("kp-xof-rates-updated", syncRates);

    return () => {
      window.removeEventListener(REFUND_PROTECT_UPDATED_EVENT, handleUpdate);
      window.removeEventListener("kp-display-currency-updated", syncCur);
      window.removeEventListener("kp-xof-rates-updated", syncRates);
    };
  }, [refreshFromDb]);

  const handleProcessFiles = async (rawFiles: File[]) => {
    if (rawFiles.length === 0) return;

    setImportProgress({
      isRunning: true,
      phase: "FILTERING",
      currentFileName: "",
      currentFileIndex: 0,
      totalFiles: rawFiles.length,
      ignoredFilesCount: 0,
      skippedAlreadyReadCount: 0,
      processedLines: 0,
      totalLines: 0,
      foundRptCount: 0,
      percent: 5,
    });

    // Accept both TktMSR_ and Tkt_document files
    const supportedFiles = rawFiles.filter((f) => isSupportedRefundProtectFileName(f.name));
    const ignoredFilesCount = rawFiles.length - supportedFiles.length;

    if (supportedFiles.length === 0) {
      setImportProgress(null);
      setFeedback({
        type: "error",
        text: pick(
          `Aucun fichier valide trouvé (${ignoredFilesCount} fichier(s) ignoré(s)). Seuls les fichiers TktMSR_ et TktDocument_ sont traités.`,
          `No valid files found (${ignoredFilesCount} file(s) ignored). Only TktMSR_ and TktDocument_ files are processed.`
        ),
      });
      return;
    }

    const currentFilesMap = new Map<string, RefundProtectFileMeta>();
    for (const f of files) {
      if (isSupportedRefundProtectFileName(f.fileName)) {
        currentFilesMap.set(f.fileName, f);
      }
    }

    // Strict rule: do NOT re-read or re-process a file that was already read & processed
    const newFilesToRead: File[] = [];
    let skippedAlreadyReadCount = 0;
    for (const f of supportedFiles) {
      const baseName = f.name.split(/[/\\]/).pop() || f.name;
      if (currentFilesMap.has(baseName)) {
        skippedAlreadyReadCount++;
      } else {
        newFilesToRead.push(f);
      }
    }

    if (newFilesToRead.length === 0) {
      setImportProgress({
        isRunning: false,
        phase: "DONE",
        currentFileName: "",
        currentFileIndex: 0,
        totalFiles: 0,
        ignoredFilesCount,
        skippedAlreadyReadCount,
        processedLines: 0,
        totalLines: 0,
        foundRptCount: 0,
        percent: 100,
      });
      setFeedback({
        type: "info",
        text: pick(
          `Aucun nouveau fichier à lire : ${skippedAlreadyReadCount} fichier(s) déjà lu(s) et traité(s) ignoré(s).`,
          `No new files to read: ${skippedAlreadyReadCount} already-processed file(s) skipped.`
        ),
      });
      return;
    }

    // Order strictly by date ascending, and within each date read ALL TktMSR_ files BEFORE TktDocument_ files
    newFilesToRead.sort((a, b) => {
      const nameA = a.name.split(/[/\\]/).pop() || a.name;
      const nameB = b.name.split(/[/\\]/).pop() || b.name;
      const dateA = extractFileDateFromName(nameA);
      const dateB = extractFileDateFromName(nameB);
      const dateCmp = dateA.localeCompare(dateB);
      if (dateCmp !== 0) return dateCmp;
      const typeRankA = isValidTktDocumentFileName(nameA) ? 1 : 0;
      const typeRankB = isValidTktDocumentFileName(nameB) ? 1 : 0;
      if (typeRankA !== typeRankB) return typeRankA - typeRankB;
      return nameA.localeCompare(nameB);
    });

    let addedRecordsCount = 0;
    let updatedRecordsCount = 0;
    let totalFoundInBatch = 0;
    let tktDocMatchesAdded = 0;
    let deferredDocFilesCount = 0;
    const deferredDocDates = new Set<string>();

    const currentRecordsMap = new Map<string, RefundProtectRecord>();
    for (const r of records) {
      currentRecordsMap.set(r.id, r);
    }

    const currentDocMap = new Map<string, TktDocumentInfo>();
    for (const d of docInfoList) {
      currentDocMap.set(d.primaryDocNbr, d);
    }

    let processedFilesCount = 0;

    for (let i = 0; i < newFilesToRead.length; i++) {
      const file = newFilesToRead[i];
      const fileName = file.name.split(/[/\\]/).pop() || file.name;
      const isDocFile = isValidTktDocumentFileName(fileName);

      if (isDocFile) {
        const docFileDate = extractFileDateFromName(fileName);
        const hasExplicitDate = /\d{8}/.test(fileName);
        const hasMsrForDate =
          Array.from(currentFilesMap.values()).some(
            (meta) => !isValidTktDocumentFileName(meta.fileName) && meta.fileDate === docFileDate
          ) ||
          Array.from(currentRecordsMap.values()).some((r) => r.fileDate === docFileDate);

        if ((hasExplicitDate && !hasMsrForDate) || (!hasExplicitDate && currentRecordsMap.size === 0)) {
          deferredDocFilesCount++;
          deferredDocDates.add(docFileDate);
          continue;
        }
      }

      setImportProgress({
        isRunning: true,
        phase: "PARSING",
        currentFileName: fileName,
        currentFileIndex: i + 1,
        totalFiles: newFilesToRead.length,
        ignoredFilesCount,
        skippedAlreadyReadCount,
        processedLines: 0,
        totalLines: 0,
        foundRptCount: totalFoundInBatch,
        percent: Math.max(8, Math.round((i / newFilesToRead.length) * 90)),
      });

      try {
        const text = await file.text();

        if (isDocFile) {
          // Only read & keep rows belonging to already-collected Refund Protect EMDs
          const targetEmdSet = new Set<string>();
          for (const r of currentRecordsMap.values()) {
            const cleanEmd = (r.emdNumber || "").trim();
            if (cleanEmd) targetEmdSet.add(cleanEmd);
          }

          const { docs, fileDate } = await parseTktDocumentFileAsync(
            fileName,
            text,
            (processedLines, totalLines, fileFound) => {
              const fileRatio = totalLines > 0 ? processedLines / totalLines : 1;
              const overallPct = Math.min(
                95,
                Math.max(8, Math.round(((i + fileRatio) / newFilesToRead.length) * 90))
              );
              setImportProgress({
                isRunning: true,
                phase: "PARSING",
                currentFileName: fileName,
                currentFileIndex: i + 1,
                totalFiles: newFilesToRead.length,
                ignoredFilesCount,
                skippedAlreadyReadCount,
                processedLines,
                totalLines,
                foundRptCount: totalFoundInBatch + fileFound,
                percent: overallPct,
              });
            },
            targetEmdSet
          );

          for (const d of docs) {
            currentDocMap.set(d.primaryDocNbr, d);
          }
          tktDocMatchesAdded += docs.length;

          currentFilesMap.set(fileName, {
            fileName,
            fileDate,
            recordsCount: docs.length,
            importTimestamp: new Date().toISOString(),
            fileType: "TKTDOC",
          });
          processedFilesCount++;
        } else if (isValidTktMsrFileName(fileName)) {
          const { records: parsedRecs, fileDate } = await parseTktMsrFileAsync(
            fileName,
            text,
            (processedLines, totalLines, fileFound) => {
              const fileRatio = totalLines > 0 ? processedLines / totalLines : 1;
              const overallPct = Math.min(
                95,
                Math.max(8, Math.round(((i + fileRatio) / newFilesToRead.length) * 90))
              );
              setImportProgress({
                isRunning: true,
                phase: "PARSING",
                currentFileName: fileName,
                currentFileIndex: i + 1,
                totalFiles: newFilesToRead.length,
                ignoredFilesCount,
                skippedAlreadyReadCount,
                processedLines,
                totalLines,
                foundRptCount: totalFoundInBatch + fileFound,
                percent: overallPct,
              });
            }
          );

          totalFoundInBatch += parsedRecs.length;

          for (const pr of parsedRecs) {
            if (currentRecordsMap.has(pr.id)) {
              updatedRecordsCount++;
            } else {
              addedRecordsCount++;
            }
            currentRecordsMap.set(pr.id, pr);
          }

          currentFilesMap.set(fileName, {
            fileName,
            fileDate,
            recordsCount: parsedRecs.length,
            importTimestamp: new Date().toISOString(),
            fileType: "TKTMSR",
          });
          processedFilesCount++;
        }
      } catch (err) {
        console.error("Error reading Refund Protect file:", fileName, err);
      }
    }

    setImportProgress((prev) =>
      prev
        ? {
            ...prev,
            phase: "SAVING",
            percent: 97,
          }
        : null
    );

    // Enrich all RPT records with TktDocument metadata (passengerName, issueCity, channel)
    const enrichedRecords = enrichRecordsWithTktDocInfo(
      Array.from(currentRecordsMap.values()),
      currentDocMap
    ).sort((a, b) => b.emdCreateDate.localeCompare(a.emdCreateDate));

    const updatedFiles = Array.from(currentFilesMap.values()).sort(
      (a, b) => b.fileDate.localeCompare(a.fileDate) || a.fileName.localeCompare(b.fileName)
    );
    const updatedDocInfoList = Array.from(currentDocMap.values());

    await saveRefundProtectStorage(enrichedRecords, updatedFiles, updatedDocInfoList);
    setRecords(enrichedRecords);
    setFiles(updatedFiles);
    setDocInfoList(updatedDocInfoList);

    setImportProgress({
      isRunning: false,
      phase: "DONE",
      currentFileName: "",
      currentFileIndex: processedFilesCount,
      totalFiles: newFilesToRead.length,
      ignoredFilesCount,
      skippedAlreadyReadCount,
      processedLines: 0,
      totalLines: 0,
      foundRptCount: totalFoundInBatch,
      percent: 100,
    });

    const deferredList = Array.from(deferredDocDates).sort().join(", ");
    setFeedback({
      type: deferredDocFilesCount > 0 && processedFilesCount === 0 ? "info" : "success",
      text: pick(
        `Traitement terminé : ${processedFilesCount} nouveau(x) fichier(s) lu(s)${
          skippedAlreadyReadCount > 0
            ? `, ${skippedAlreadyReadCount} déjà traité(s) ignoré(s)`
            : ""
        }${
          deferredDocFilesCount > 0
            ? `, ${deferredDocFilesCount} fichier(s) TktDocument_ en attente (importer d'abord TktMSR_ pour : ${deferredList})`
            : ""
        }${
          ignoredFilesCount > 0 ? `, ${ignoredFilesCount} non-supporté(s) ignoré(s)` : ""
        } · ${addedRecordsCount} EMD(s) RPT ajouté(s), ${updatedRecordsCount} mis à jour${
          tktDocMatchesAdded > 0 ? `, ${tktDocMatchesAdded} correspondance(s) TktDocument_ associée(s)` : ""
        }.`,
        `Done: ${processedFilesCount} new file(s) read${
          skippedAlreadyReadCount > 0
            ? `, ${skippedAlreadyReadCount} already processed skipped`
            : ""
        }${
          deferredDocFilesCount > 0
            ? `, ${deferredDocFilesCount} TktDocument_ file(s) waiting for same-date TktMSR_ (${deferredList})`
            : ""
        }${
          ignoredFilesCount > 0 ? `, ${ignoredFilesCount} unsupported ignored` : ""
        } · ${addedRecordsCount} RPT EMD(s) added, ${updatedRecordsCount} updated${
          tktDocMatchesAdded > 0 ? `, ${tktDocMatchesAdded} TktDocument_ match(es) linked` : ""
        }.`
      ),
    });
  };

  const handleImportFilesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void handleProcessFiles(Array.from(e.target.files));
      e.target.value = "";
    }
  };

  const collectFilesFromDirectoryHandle = async (
    dirHandle: FileSystemDirectoryHandle
  ): Promise<File[]> => {
    const collected: File[] = [];
    const walk = async (handle: FileSystemDirectoryHandle) => {
      for await (const entry of (handle as any).values()) {
        if (entry.kind === "file") {
          const file: File = await entry.getFile();
          collected.push(file);
        } else if (entry.kind === "directory") {
          await walk(entry);
        }
      }
    };
    await walk(dirHandle);
    return collected;
  };

  const handleScanFolderByPath = async () => {
    const trimmedPath = folderPath.trim();
    if (!trimmedPath) {
      setFeedback({
        type: "error",
        text: pick(
          "Veuillez préciser le chemin du dossier sur la machine (ex : C:\\ASKY\\TktMSR\\2026-11).",
          "Please specify the folder path on your machine (e.g. C:\\ASKY\\TktMSR\\2026-11)."
        ),
      });
      return;
    }

    await saveLastFolderPath(trimmedPath);

    setImportProgress({
      isRunning: true,
      phase: "SCANNING",
      currentFileName: trimmedPath,
      currentFileIndex: 0,
      totalFiles: 0,
      ignoredFilesCount: 0,
      skippedAlreadyReadCount: 0,
      processedLines: 0,
      totalLines: 0,
      foundRptCount: 0,
      percent: 2,
    });

    try {
      // 1. Reuse previously authorized directory handle for this path if available
      const cachedHandle = await loadFolderHandleFromDb(trimmedPath);
      if (cachedHandle) {
        const perm = await (cachedHandle as any).queryPermission?.({ mode: "read" });
        const finalPerm =
          perm === "granted"
            ? "granted"
            : await (cachedHandle as any).requestPermission?.({ mode: "read" });
        if (finalPerm === "granted") {
          const folderFiles = await collectFilesFromDirectoryHandle(cachedHandle);
          await handleProcessFiles(folderFiles);
          return;
        }
      }

      // 2. If running top-level and showDirectoryPicker is available, request permission for that folder
      const isTopLevel = typeof window !== "undefined" && window.self === window.top;
      if (isTopLevel && typeof (window as any).showDirectoryPicker === "function") {
        const handle: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({
          mode: "read",
        });
        await saveFolderHandleToDb(trimmedPath, handle);
        const folderFiles = await collectFilesFromDirectoryHandle(handle);
        await handleProcessFiles(folderFiles);
        return;
      }
    } catch (err: any) {
      if (err?.name === "AbortError") {
        setImportProgress(null);
        return;
      }
      // Fall through to webkitdirectory input when in cross-origin iframe or unsupported browser
    }

    // 3. Universal browser/iframe directory access fallback
    setImportProgress(null);
    folderInputRef.current?.click();
  };

  const currenciesInUse = useMemo(() => {
    const s = new Set<string>();
    for (const r of records) {
      if (r.currency) s.add(r.currency);
    }
    return Array.from(s).sort();
  }, [records]);

  const { channelsInUse, hasUnspecifiedChannel } = useMemo(() => {
    const s = new Set<string>();
    let hasEmpty = false;
    for (const r of records) {
      const ch = (r.channel || "").trim();
      if (ch && ch !== "—") s.add(ch);
      else hasEmpty = true;
    }
    return { channelsInUse: Array.from(s).sort(), hasUnspecifiedChannel: hasEmpty };
  }, [records]);

  const { issueCitiesInUse, hasUnspecifiedIssueCity } = useMemo(() => {
    const s = new Set<string>();
    let hasEmpty = false;
    for (const r of records) {
      const city = (r.issueCity || "").trim();
      if (city && city !== "—") s.add(city);
      else hasEmpty = true;
    }
    return { issueCitiesInUse: Array.from(s).sort(), hasUnspecifiedIssueCity: hasEmpty };
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = searchTerm.trim().toUpperCase();
    return records.filter((r) => {
      if (selectedCurrency !== "ALL" && r.currency !== selectedCurrency) return false;
      if (selectedChannel !== "ALL") {
        const ch = (r.channel || "").trim();
        if (selectedChannel === "__EMPTY__") {
          if (ch && ch !== "—") return false;
        } else if (ch !== selectedChannel) {
          return false;
        }
      }
      if (selectedIssueCity !== "ALL") {
        const city = (r.issueCity || "").trim();
        if (selectedIssueCity === "__EMPTY__") {
          if (city && city !== "—") return false;
        } else if (city !== selectedIssueCity) {
          return false;
        }
      }
      if (dateFrom && r.emdCreateDate && r.emdCreateDate !== "—" && r.emdCreateDate < dateFrom) {
        return false;
      }
      if (dateTo && r.emdCreateDate && r.emdCreateDate !== "—" && r.emdCreateDate > dateTo) {
        return false;
      }
      if (q) {
        const hay = `${r.pnr} ${r.emdNumber} ${r.passengerName || ""} ${r.issueCity || ""} ${r.channel || ""} ${r.currency} ${r.sourceFileName}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [records, selectedCurrency, selectedChannel, selectedIssueCity, dateFrom, dateTo, searchTerm]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedCurrency, selectedChannel, selectedIssueCity, dateFrom, dateTo]);

  // Financial calculations on filtered records
  const companySharePct = shares.askySharePct;
  const parentSharePct = shares.refundProtectSharePct;

  const currencyTotals = useMemo(() => {
    const map = new Map<string, { count: number; gross: number; company: number; parent: number }>();
    for (const r of filteredRecords) {
      const cur = r.currency || "XOF";
      const existing = map.get(cur) || { count: 0, gross: 0, company: 0, parent: 0 };
      existing.count++;
      existing.gross += r.chargeAmount;
      existing.company += r.chargeAmount * companySharePct;
      existing.parent += r.chargeAmount * parentSharePct;
      map.set(cur, existing);
    }
    return Array.from(map.entries()).map(([currency, stats]) => ({
      currency,
      ...stats,
    }));
  }, [filteredRecords, companySharePct, parentSharePct]);

  const totalGrossDefaultCurrency = useMemo(() => {
    let sum = 0;
    for (const r of filteredRecords) {
      const converted = convertAmountBetweenCurrencies(
        r.chargeAmount,
        r.currency,
        displayCurrency,
        xofRates
      );
      sum += converted !== null ? converted : r.chargeAmount;
    }
    return sum;
  }, [filteredRecords, displayCurrency, xofRates]);

  const totalCompanyDefaultCurrency = totalGrossDefaultCurrency * companySharePct;
  const totalParentDefaultCurrency = totalGrossDefaultCurrency * parentSharePct;

  const singleFilteredCurrency = useMemo(() => {
    const set = new Set(filteredRecords.map((r) => r.currency).filter(Boolean));
    return set.size === 1 ? Array.from(set)[0] : null;
  }, [filteredRecords]);

  const tableFooterCurrency = singleFilteredCurrency || displayCurrency;
  const tableFooterGross = useMemo(() => {
    if (singleFilteredCurrency) {
      return filteredRecords.reduce((acc, r) => acc + r.chargeAmount, 0);
    }
    return totalGrossDefaultCurrency;
  }, [singleFilteredCurrency, filteredRecords, totalGrossDefaultCurrency]);
  const tableFooterAsky = tableFooterGross * companySharePct;
  const tableFooterRefundProtect = tableFooterGross * parentSharePct;

  const { sortedFiles, missingFiles } = useMemo(() => {
    return checkMissingRefundProtectFiles(files);
  }, [files]);

  const activeScopeLabel = useMemo(() => {
    const parts: string[] = [];
    if (dateFrom && dateTo) parts.push(`${dateFrom} → ${dateTo}`);
    else if (dateFrom) parts.push(`≥ ${dateFrom}`);
    else if (dateTo) parts.push(`≤ ${dateTo}`);
    else parts.push(pick("Toutes les dates", "All dates"));

    if (selectedChannel !== "ALL") {
      parts.push(
        `${pick("Canal", "Channel")}: ${
          selectedChannel === "__EMPTY__" ? pick("Non renseigné", "Unspecified") : selectedChannel
        }`
      );
    }
    if (selectedIssueCity !== "ALL") {
      parts.push(
        `${pick("Lieu", "POS")}: ${
          selectedIssueCity === "__EMPTY__" ? pick("Non renseigné", "Unspecified") : selectedIssueCity
        }`
      );
    }
    return parts.join(" · ");
  }, [dateFrom, dateTo, selectedChannel, selectedIssueCity, pick]);

  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRecords = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRecords.slice(start, start + pageSize);
  }, [filteredRecords, safePage, pageSize]);

  const handleOpenSharesModal = () => {
    setDraftAskyPct(Math.round(shares.askySharePct * 100));
    setIsSharesModalOpen(true);
  };

  const handleSaveShares = async (e: React.FormEvent) => {
    e.preventDefault();
    const clamped = Math.max(0, Math.min(100, Number.isFinite(draftAskyPct) ? draftAskyPct : 40));
    const updated = await saveRefundProtectShares(clamped / 100);
    setShares(updated);
    setIsSharesModalOpen(false);
    setFeedback({
      type: "success",
      text: pick(
        `Répartition mise à jour : Part ASKY ${Math.round(updated.askySharePct * 100)}% / Part Refund Protect ${Math.round(updated.refundProtectSharePct * 100)}%.`,
        `Shares updated: ASKY Share ${Math.round(updated.askySharePct * 100)}% / Refund Protect Share ${Math.round(updated.refundProtectSharePct * 100)}%.`
      ),
    });
  };

  const handleApplyLastDataWeek = () => {
    if (records.length === 0) return;
    const dates = records
      .map((r) => r.emdCreateDate)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    if (dates.length === 0) {
      setDateFrom("");
      setDateTo("");
      return;
    }
    const maxStr = dates[dates.length - 1];
    const [y, m, d] = maxStr.split("-").map(Number);
    const maxDate = new Date(y, m - 1, d);
    const minDate = new Date(maxDate);
    minDate.setDate(minDate.getDate() - 7);
    const fmt = (dt: Date) =>
      `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    setDateFrom(fmt(minDate));
    setDateTo(maxStr);
  };

  return (
    <div className="space-y-6">
      {/* Top Header & Sub-menu Bar */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <RefundProtectInsuranceLogo className="w-12 h-12 shrink-0 drop-shadow-xs" />
            <div>
              <h2 className="text-xl font-black text-[#321B0A] dark:text-[#FAF7F2] tracking-tight">
                EMD Refund Protect
              </h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <XofRatesPopover currenciesInUse={currenciesInUse} theme="warm" />

            <button
              type="button"
              onClick={handleOpenSharesModal}
              className="px-3.5 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[#4C2812] dark:text-[#F7BA42] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer hover:border-[#E89C1D] transition whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#E89C1D]" />
              <span>{pick("Ajuster les parts", "Adjust Shares")}</span>
            </button>

            {filteredRecords.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    exportRefundProtectReportToPDF({
                      records: filteredRecords,
                      scopeLabel: activeScopeLabel,
                      currency: displayCurrency,
                      language: isEn ? "en" : "fr",
                      shares,
                      xofRates,
                    })
                  }
                  className="px-3.5 py-2 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-bold text-xs inline-flex items-center gap-1.5 shadow-xs cursor-pointer whitespace-nowrap"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportRefundProtectReportToExcel({
                      records: filteredRecords,
                      currency: displayCurrency,
                      language: isEn ? "en" : "fr",
                      shares,
                      xofRates,
                    })
                  }
                  className="px-3.5 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] text-[#4C2812] dark:text-[#FAF7F2] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#FAF7F2] whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Excel</span>
                </button>
              </>
            )}

            {(records.length > 0 || files.length > 0 || docInfoList.length > 0) && (
              <button
                type="button"
                onClick={async () => {
                  await clearRefundProtectStorage();
                  setRecords([]);
                  setFiles([]);
                  setDocInfoList([]);
                  setImportProgress(null);
                  setFeedback({
                    type: "info",
                    text: pick("Base locale IndexedDB Refund Protect effacée.", "Refund Protect IndexedDB records cleared."),
                  });
                }}
                className="p-2 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 hover:bg-rose-50 cursor-pointer"
                title={pick("Effacer la base Refund Protect", "Clear Refund Protect database")}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Sub-menu Tabs (3 sub-menus: Reports, 3D Analytics, and Data Import with missing files monitor) */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#E6D7C3] dark:border-[#4C2812]">
          <button
            type="button"
            onClick={() => setActiveSubTab("REPORTS")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeSubTab === "REPORTS"
                ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#E89C1D]/15"
            }`}
          >
            <TrendingUp className="w-4 h-4" />
            <span>{pick("Rapports & Bénéfices RPT", "Reports & RPT Profits")}</span>
            <span className="font-mono text-[11px] opacity-80">({filteredRecords.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab("ANALYTICS")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeSubTab === "ANALYTICS"
                ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#E89C1D]/15"
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            <span>{pick("Analytique", "Analytics")}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab("IMPORT")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeSubTab === "IMPORT"
                ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#E89C1D]/15"
            }`}
          >
            <Upload className="w-4 h-4" />
            <span>{pick("Importation Donnée", "Data Import")}</span>
            <span className="font-mono text-[11px] opacity-80">({files.length})</span>
            {missingFiles.length > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold">
                {missingFiles.length} {pick("manquant(s)", "missing")}
              </span>
            )}
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
            feedback.type === "error"
              ? "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200"
              : feedback.type === "info"
              ? "bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200"
              : "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200"
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === "error" ? (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            ) : (
              <Check className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="cursor-pointer opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Shared Filter Bar (Date, Canal, Lieu d'émission) for Reports & Analytics */}
      {(activeSubTab === "REPORTS" || activeSubTab === "ANALYTICS") && (
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-xs space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#4C2812] dark:text-[#F7BA42]">
                <Calendar className="w-4 h-4 text-[#E89C1D]" />
                <span>{pick("DATE D'EMISSION :", "ISSUE DATE:")}</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1] flex items-center gap-1.5">
                  <span>{pick("Du", "From")}</span>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-mono text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                  />
                </label>

                <label className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1] flex items-center gap-1.5">
                  <span>{pick("Au", "To")}</span>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="px-2.5 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-mono text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                  />
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const rng = getDefaultLastWeekRange();
                  setDateFrom(rng.from);
                  setDateTo(rng.to);
                }}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer transition ${
                  dateFrom === defaultRange.from && dateTo === defaultRange.to
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                    : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] border border-[#E6D7C3] dark:border-[#5C351B] hover:border-[#E89C1D]"
                }`}
              >
                {pick("Dernière semaine", "Last Week")}
              </button>
              <button
                type="button"
                onClick={() => {
                  const rng = getLast30DaysRange();
                  setDateFrom(rng.from);
                  setDateTo(rng.to);
                }}
                className="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] border border-[#E6D7C3] dark:border-[#5C351B] hover:border-[#E89C1D] cursor-pointer transition"
              >
                {pick("30 jours", "30 Days")}
              </button>
              {records.length > 0 && (
                <button
                  type="button"
                  onClick={handleApplyLastDataWeek}
                  className="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] border border-[#E6D7C3] dark:border-[#5C351B] hover:border-[#E89C1D] cursor-pointer transition"
                >
                  {pick("Dernière sem. données", "Latest Data Week")}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setDateFrom("");
                  setDateTo("");
                }}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer transition ${
                  dateFrom === "" && dateTo === ""
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                    : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] border border-[#E6D7C3] dark:border-[#5C351B] hover:border-[#E89C1D]"
                }`}
              >
                {pick("Toutes les dates", "All Dates")}
              </button>
            </div>
          </div>

          {/* Canal & Lieu d'émission filters */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2.5 border-t border-[#E6D7C3]/70 dark:border-[#4C2812]/70">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-[11px] font-extrabold text-[#4C2812] dark:text-[#F7BA42] flex items-center gap-2">
                <span className="uppercase">{pick("Canal :", "Channel:")}</span>
                <select
                  value={selectedChannel}
                  onChange={(e) => setSelectedChannel(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-mono font-semibold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                >
                  <option value="ALL">{pick("Tous les canaux", "All channels")}</option>
                  {channelsInUse.map((ch) => (
                    <option key={ch} value={ch}>
                      {ch}
                    </option>
                  ))}
                  {hasUnspecifiedChannel && (
                    <option value="__EMPTY__">{pick("Non renseigné", "Unspecified")}</option>
                  )}
                </select>
              </label>

              <label className="text-[11px] font-extrabold text-[#4C2812] dark:text-[#F7BA42] flex items-center gap-2">
                <span className="uppercase">{pick("Lieu d'émission :", "Issue City:")}</span>
                <select
                  value={selectedIssueCity}
                  onChange={(e) => setSelectedIssueCity(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-mono font-semibold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                >
                  <option value="ALL">{pick("Tous les lieux", "All cities")}</option>
                  {issueCitiesInUse.map((city) => (
                    <option key={city} value={city}>
                      {city}
                    </option>
                  ))}
                  {hasUnspecifiedIssueCity && (
                    <option value="__EMPTY__">{pick("Non renseigné", "Unspecified")}</option>
                  )}
                </select>
              </label>
            </div>

            {(selectedChannel !== "ALL" || selectedIssueCity !== "ALL" || selectedCurrency !== "ALL") && (
              <button
                type="button"
                onClick={() => {
                  setSelectedChannel("ALL");
                  setSelectedIssueCity("ALL");
                  setSelectedCurrency("ALL");
                }}
                className="px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[#4C2812] dark:text-[#F7BA42] text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer hover:border-[#E89C1D]"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{pick("Réinitialiser filtres", "Reset Filters")}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 1: REPORTS & PROFITS */}
      {activeSubTab === "REPORTS" && (
        <div className="space-y-5">

          {/* KPI Summary Cards (Never specify percentage values outside adjustment modal) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-5 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-[#6E472B] dark:text-[#DECAB1]">
                  {pick("EMDs Refund Protect", "Refund Protect EMDs")}
                </span>
                <TrendingUp className="w-5 h-5 text-[#E89C1D]" />
              </div>
              <div className="mt-3">
                <span className="text-2xl font-black font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2]">
                  {filteredRecords.length.toLocaleString(locale)}
                </span>
                <p className="text-[11px] text-[#6E472B] dark:text-[#DECAB1] mt-0.5">
                  {activeScopeLabel}
                </p>
              </div>
            </div>

            <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-5 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-[#6E472B] dark:text-[#DECAB1]">
                  {pick("Montant Brut Collecté", "Total Gross Collected")}
                </span>
                <DollarSign className="w-5 h-5 text-emerald-600" />
              </div>
              <div className="mt-3">
                <span className="text-2xl font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatCurrencyAmount(totalGrossDefaultCurrency, displayCurrency, locale)}
                </span>
                <p className="text-[11px] text-[#6E472B] dark:text-[#DECAB1] mt-0.5">
                  {pick("Valeur totale payée", "Total paid amount")}
                </p>
              </div>
            </div>

            <div className="bg-gradient-to-br from-[#4C2812] to-[#321B0A] text-white border border-[#5C351B] rounded-2xl p-5 shadow-md flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-[#F7BA42]">
                  {pick("Part ASKY", "ASKY Share")}
                </span>
                <TrendingUp className="w-5 h-5 text-[#E89C1D]" />
              </div>
              <div className="mt-3">
                <span className="text-2xl font-black font-mono tabular-nums text-[#F7BA42]">
                  {formatCurrencyAmount(totalCompanyDefaultCurrency, displayCurrency, locale)}
                </span>
                <p className="text-[11px] text-[#DECAB1] mt-0.5">
                  {pick("Bénéfice conservé par ASKY", "Retained company share")}
                </p>
              </div>
            </div>

            <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-5 shadow-xs flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-[#6E472B] dark:text-[#DECAB1]">
                  {pick("Part Refund Protect", "Refund Protect Share")}
                </span>
                <Building2 className="w-5 h-5 text-amber-600" />
              </div>
              <div className="mt-3">
                <span className="text-2xl font-black font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2]">
                  {formatCurrencyAmount(totalParentDefaultCurrency, displayCurrency, locale)}
                </span>
                <p className="text-[11px] text-[#6E472B] dark:text-[#DECAB1] mt-0.5">
                  {pick("Montant à reverser", "Amount payable")}
                </p>
              </div>
            </div>
          </div>

          {/* Currency Breakdown */}
          {currencyTotals.length > 0 && (
            <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-[#321B0A] dark:text-[#FAF7F2] uppercase tracking-wider">
                  {pick("Ventilation par Devise", "Currency Breakdown")}
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      exportRefundProtectCurrencySummaryToPDF({
                        currencyTotals,
                        records: filteredRecords,
                        scopeLabel: activeScopeLabel,
                        displayCurrency,
                        language: isEn ? "en" : "fr",
                        xofRates,
                        shares,
                      })
                    }
                    className="px-3 py-1.5 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-bold text-[11px] inline-flex items-center gap-1.5 shadow-xs cursor-pointer whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>{pick("PDF Devises", "PDF Currencies")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      exportRefundProtectCurrencySummaryToExcel({
                        currencyTotals,
                        records: filteredRecords,
                        displayCurrency,
                        language: isEn ? "en" : "fr",
                        xofRates,
                        shares,
                      })
                    }
                    className="px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[#4C2812] dark:text-[#FAF7F2] font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer hover:border-[#E89C1D] whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                    <span>{pick("Excel Devises", "Excel Currencies")}</span>
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {currencyTotals.map((ct) => (
                  <div
                    key={ct.currency}
                    className="p-3.5 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-black text-[#4C2812] dark:text-[#F7BA42]">
                        {ct.currency}
                      </span>
                      <span className="font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                        {ct.count} EMD(s)
                      </span>
                    </div>
                    <div className="pt-1 text-xs font-mono tabular-nums space-y-0.5">
                      <div className="flex justify-between">
                        <span className="opacity-85">{pick("Brut :", "Gross:")}</span>
                        <strong className="text-[#321B0A] dark:text-[#FAF7F2]">
                          {ct.gross.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                        </strong>
                      </div>
                      <div className="flex justify-between text-emerald-700 dark:text-emerald-400 font-bold">
                        <span>{pick("Part ASKY :", "ASKY Share:")}</span>
                        <span>{ct.company.toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>
                      </div>
                      <div className="flex justify-between text-amber-700 dark:text-amber-400">
                        <span>{pick("Part Refund Protect :", "Refund Protect:")}</span>
                        <span>{ct.parent.toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Records Table Card */}
          <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-xs">
            <div className="px-5 py-4 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-extrabold text-[#321B0A] dark:text-[#FAF7F2]">
                  {pick("Liste des EMDs Refund Protect", "Refund Protect EMDs")} ({filteredRecords.length})
                </h3>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#8C5214] absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={pick("Rechercher PNR, EMD, Passager...", "Search PNR, EMD, Passenger...")}
                    className="pl-8 pr-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-xs text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D] w-48 sm:w-60"
                  />
                </div>

                <select
                  value={selectedCurrency}
                  onChange={(e) => setSelectedCurrency(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2]"
                >
                  <option value="ALL">{pick("Toutes devises", "All currencies")}</option>
                  {currenciesInUse.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {!dbLoaded ? (
              <div className="p-10 text-center text-xs text-[#6E472B] dark:text-[#DECAB1] flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#E89C1D]" />
                <span>{pick("Chargement IndexedDB...", "Loading IndexedDB...")}</span>
              </div>
            ) : filteredRecords.length === 0 ? (
              <div className="p-12 text-center space-y-3">
                {records.length === 0 ? (
                  <>
                    <p className="text-xs text-[#6E472B] dark:text-[#DECAB1]">
                      {pick(
                        "Aucun EMD Refund Protect enregistré. Veuillez importer les fichiers TktMSR_* dans le sous-menu Importation Donnée.",
                        "No Refund Protect EMDs stored. Please import TktMSR_* files in Data Import."
                      )}
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveSubTab("IMPORT")}
                      className="px-4 py-2 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>{pick("Aller à Importation Donnée", "Go to Data Import")}</span>
                    </button>
                  </>
                ) : (
                  <>
                    <p className="text-xs text-[#6E472B] dark:text-[#DECAB1]">
                      {pick(
                        `Aucun EMD émis sur l'intervalle sélectionné (${activeScopeLabel}). ${records.length} EMD(s) existent dans la base locale.`,
                        `No EMDs issued in selected date range (${activeScopeLabel}). ${records.length} EMD(s) exist in local database.`
                      )}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={handleApplyLastDataWeek}
                        className="px-4 py-2 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-bold text-xs cursor-pointer"
                      >
                        {pick("Dernière semaine des données", "Latest Week in Data")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDateFrom("");
                          setDateTo("");
                          setSelectedCurrency("ALL");
                          setSelectedChannel("ALL");
                          setSelectedIssueCity("ALL");
                          setSearchTerm("");
                        }}
                        className="px-4 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] text-[#4C2812] dark:text-[#FAF7F2] font-bold text-xs cursor-pointer"
                      >
                        {pick("Réinitialiser les filtres", "Reset Filters")}
                      </button>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                  <thead>
                    <tr className="bg-[#4C2812] dark:bg-[#2E180A] text-[#F7BA42] text-[11px] font-bold uppercase tracking-wider">
                      <th className="py-3 pl-5 pr-3">PNR</th>
                      <th className="py-3 px-3">EMD</th>
                      <th className="py-3 px-3">DATE D'EMISSION</th>
                      <th className="py-3 px-3">PASSENGER</th>
                      <th className="py-3 px-3">DEVISE</th>
                      <th className="py-3 px-3 text-right">MONTANT PAYE</th>
                      <th className="py-3 px-3">LIEU D'EMISSION</th>
                      <th className="py-3 px-3">CANAL</th>
                      <th className="py-3 px-3 text-right text-emerald-400">
                        {pick("Part ASKY", "ASKY Share")}
                      </th>
                      <th className="py-3 pr-5 pl-3 text-right text-amber-300">
                        {pick("Part Refund Protect", "Refund Protect Share")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70">
                    {paginatedRecords.map((r, idx) => {
                      const companyPart = r.chargeAmount * companySharePct;
                      const parentPart = r.chargeAmount * parentSharePct;
                      return (
                        <tr
                          key={r.id}
                          className={
                            idx % 2 === 0
                              ? "bg-white dark:bg-[#1F1209]"
                              : "bg-[#FAF7F2] dark:bg-[#28170C]"
                          }
                        >
                          <td className="py-2.5 pl-5 pr-3 font-bold text-[#4C2812] dark:text-[#F7BA42]">
                            {r.pnr}
                          </td>
                          <td className="py-2.5 px-3 text-[#321B0A] dark:text-[#FAF7F2]">
                            {r.emdNumber}
                          </td>
                          <td className="py-2.5 px-3 text-[#6E472B] dark:text-[#DECAB1]">
                            {r.emdCreateDate}
                          </td>
                          <td className="py-2.5 px-3 font-sans font-semibold text-[#321B0A] dark:text-[#FAF7F2]">
                            {r.passengerName || "—"}
                          </td>
                          <td className="py-2.5 px-3 font-bold">{r.currency}</td>
                          <td className="py-2.5 px-3 text-right font-black text-[#321B0A] dark:text-[#FAF7F2]">
                            {r.chargeAmount.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-[#4C2812] dark:text-[#F7BA42]">
                            {r.issueCity || "—"}
                          </td>
                          <td className="py-2.5 px-3 text-[#6E472B] dark:text-[#DECAB1]">
                            {r.channel || "—"}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-emerald-700 dark:text-emerald-400">
                            {companyPart.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                          </td>
                          <td className="py-2.5 pr-5 pl-3 text-right text-amber-800 dark:text-amber-300">
                            {parentPart.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-[#4C2812] dark:bg-[#2E180A] text-[#F7BA42] font-bold text-xs border-t-2 border-[#E89C1D]">
                      <td className="py-3 pl-5 pr-3 uppercase">{pick("TOTAUX", "TOTALS")}</td>
                      <td className="py-3 px-3">{filteredRecords.length} EMD(s)</td>
                      <td className="py-3 px-3" colSpan={2} />
                      <td className="py-3 px-3">{tableFooterCurrency}</td>
                      <td className="py-3 px-3 text-right font-black text-white">
                        {tableFooterGross.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-3 px-3" colSpan={2} />
                      <td className="py-3 px-3 text-right text-emerald-300 font-black">
                        {tableFooterAsky.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                      </td>
                      <td className="py-3 pr-5 pl-3 text-right text-amber-200 font-black">
                        {tableFooterRefundProtect.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            {filteredRecords.length > 0 && (
              <TablePagination
                currentPage={safePage}
                pageSize={pageSize}
                totalItems={filteredRecords.length}
                onPageChange={setCurrentPage}
                onPageSizeChange={(sz) => {
                  setPageSize(sz);
                  setCurrentPage(1);
                }}
              />
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 2: 3D ANALYTICS */}
      {activeSubTab === "ANALYTICS" && (
        <RefundProtectAnalyticsView
          records={filteredRecords}
          displayCurrency={displayCurrency}
          xofRates={xofRates}
          shares={shares}
          scopeLabel={activeScopeLabel}
          onGoToImport={() => setActiveSubTab("IMPORT")}
        />
      )}

      {/* SUB-TAB 3: IMPORTATION DONNEE + MISSING FILES MONITOR */}
      {activeSubTab === "IMPORT" && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-6 sm:p-8 space-y-6 shadow-xs">
            <div className="max-w-3xl space-y-1.5">
              <h3 className="text-base font-extrabold text-[#321B0A] dark:text-[#FAF7F2]">
                {pick(
                  "Importation Données (TktMSR_ & TktDocument_)",
                  "Data Import (TktMSR_ & TktDocument_)"
                )}
              </h3>
              <p className="text-xs text-[#6E472B] dark:text-[#DECAB1] leading-relaxed">
                {pick(
                  "Pour chaque date, l'application lit d'abord le fichier TktMSR_AAAAMMJJ.dat (rfi_sub_code = RPT) afin de récupérer tous les EMDs Refund Protect, puis analyse TktDocument_AAAAMMJJ.dat pour associer le Passager, le Lieu d'émission et le Canal. Les fichiers déjà lus et traités ne sont jamais relus.",
                  "For each date, TktMSR_YYYYMMDD.dat (rfi_sub_code = RPT) is parsed first to collect Refund Protect EMDs before reading TktDocument_YYYYMMDD.dat for Passenger, Issue City, and Channel. Previously read files are automatically skipped."
                )}
              </p>
            </div>

            {/* Folder Path Input + Direct File Selector */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
              <div className="lg:col-span-2 p-5 rounded-2xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] space-y-3 flex flex-col justify-between">
                <div className="space-y-2">
                  <label
                    htmlFor="rp-folder-path-input"
                    className="block text-xs font-extrabold text-[#321B0A] dark:text-[#FAF7F2]"
                  >
                    {pick(
                      "Lien du dossier sur la machine",
                      "Folder path on your machine"
                    )}
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="rp-folder-path-input"
                      type="text"
                      value={folderPath}
                      onChange={(e) => setFolderPath(e.target.value)}
                      placeholder={pick(
                        "Ex : C:\\ASKY\\RefundProtect\\2026-11 ou /Users/.../TktMSR",
                        "e.g. C:\\ASKY\\RefundProtect\\2026-11 or /Users/.../TktMSR"
                      )}
                      className="flex-1 px-3.5 py-2.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-xs font-mono text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                    />
                    <button
                      type="button"
                      disabled={Boolean(importProgress?.isRunning)}
                      onClick={() => void handleScanFolderByPath()}
                      className="px-4 py-2.5 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-bold text-xs inline-flex items-center justify-center gap-2 shadow-xs cursor-pointer hover:opacity-95 disabled:opacity-50 whitespace-nowrap"
                    >
                      <FolderSearch className="w-4 h-4" />
                      <span>
                        {pick(
                          "Parcourir & Traiter",
                          "Scan & Process"
                        )}
                      </span>
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                  {pick(
                    "Saisissez le lien du dossier mensuel ; au clic, le système parcourt le dossier et traite uniquement les nouveaux fichiers TktMSR_ et TktDocument_ (TktMSR_ avant TktDocument_ pour chaque date).",
                    "Enter the monthly folder path; clicking scans the folder and processes only new TktMSR_ and TktDocument_ files (TktMSR_ before TktDocument_ per date)."
                  )}
                </p>

                {/* Hidden directory input used when browser requires sandboxed directory permission */}
                <input
                  ref={folderInputRef}
                  type="file"
                  multiple
                  {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                  onChange={handleImportFilesChange}
                  className="hidden"
                />
              </div>

              <label className="p-5 rounded-2xl border-2 border-dashed border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] hover:border-[#E89C1D] text-center cursor-pointer transition flex flex-col items-center justify-center gap-2.5 group">
                <div className="w-11 h-11 rounded-2xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] flex items-center justify-center shadow-sm group-hover:scale-105 transition">
                  <Upload className="w-5 h-5" />
                </div>
                <div>
                  <span className="text-xs font-extrabold text-[#321B0A] dark:text-[#FAF7F2] block">
                    {pick("Importer des fichiers directement", "Import files directly")}
                  </span>
                  <span className="text-[11px] text-[#6E472B] dark:text-[#DECAB1] block mt-0.5 font-mono">
                    TktMSR_* · TktDocument_*
                  </span>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".dat,.txt,.csv"
                  onChange={handleImportFilesChange}
                  className="hidden"
                />
              </label>
            </div>

            {/* File Reading & Processing Progress Module */}
            {importProgress && (
              <div className="border-2 border-[#E89C1D]/70 bg-[#FAF7F2] dark:bg-[#28170C] rounded-2xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`p-2.5 rounded-xl shrink-0 ${
                        importProgress.phase === "DONE"
                          ? "bg-emerald-600 text-white"
                          : "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                      }`}
                    >
                      {importProgress.phase === "DONE" ? (
                        <CheckCircle2 className="w-5 h-5" />
                      ) : (
                        <Loader2 className="w-5 h-5 animate-spin" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-[#321B0A] dark:text-[#FAF7F2] truncate">
                        {importProgress.phase === "SCANNING" &&
                          pick("Parcours du dossier en cours...", "Scanning folder...")}
                        {importProgress.phase === "FILTERING" &&
                          pick("Filtrage des fichiers TktMSR_ & TktDocument_...", "Filtering files...")}
                        {importProgress.phase === "PARSING" &&
                          `${pick("Lecture & traitement :", "Reading & parsing:")} ${importProgress.currentFileName}`}
                        {importProgress.phase === "SAVING" &&
                          pick("Enregistrement dans IndexedDB...", "Saving to IndexedDB...")}
                        {importProgress.phase === "DONE" &&
                          pick(
                            `Traitement terminé (${importProgress.currentFileIndex}/${importProgress.totalFiles} nouveau(x) fichier(s))`,
                            `Processing complete (${importProgress.currentFileIndex}/${importProgress.totalFiles} new file(s))`
                          )}
                      </div>
                      <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1] mt-0.5 flex flex-wrap gap-x-3 gap-y-1">
                        <span>
                          {pick("Fichier", "File")} : {importProgress.currentFileIndex} /{" "}
                          {importProgress.totalFiles}
                        </span>
                        {importProgress.totalLines > 0 && (
                          <span>
                            {pick("Lignes lues", "Lines read")} :{" "}
                            {importProgress.processedLines.toLocaleString(locale)} /{" "}
                            {importProgress.totalLines.toLocaleString(locale)}
                          </span>
                        )}
                        <span>
                          {pick("EMDs RPT extraits", "RPT EMDs found")} :{" "}
                          <strong>{importProgress.foundRptCount}</strong>
                        </span>
                        {importProgress.skippedAlreadyReadCount > 0 && (
                          <span className="text-amber-700 dark:text-amber-300 font-semibold">
                            {pick("Déjà traités ignorés", "Already read skipped")} :{" "}
                            {importProgress.skippedAlreadyReadCount}
                          </span>
                        )}
                        {importProgress.ignoredFilesCount > 0 && (
                          <span>
                            {pick("Non supportés", "Ignored")} : {importProgress.ignoredFilesCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="text-lg font-black font-mono tabular-nums text-[#4C2812] dark:text-[#F7BA42]">
                    {importProgress.percent}%
                  </div>
                </div>

                <div className="w-full h-3 rounded-full bg-white dark:bg-[#140B05] border border-[#E6D7C3] dark:border-[#4C2812] p-0.5 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#4C2812] via-[#8C5214] to-[#E89C1D] dark:from-[#E89C1D] dark:to-[#F7BA42] transition-all duration-150"
                    style={{ width: `${importProgress.percent}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Missing Files Monitor inside Data Import sub-menu */}
          {missingFiles.length > 0 && (
            <div className="p-4 sm:p-5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-900 dark:text-rose-200 space-y-2.5">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
                <h4 className="text-sm font-extrabold">
                  {pick(
                    `Suivi chronologique : ${missingFiles.length} fichier(s) manquant(s) détecté(s)`,
                    `Chronological Monitor: ${missingFiles.length} missing file(s) detected`
                  )}
                </h4>
              </div>
              <p className="text-xs leading-relaxed">
                {pick(
                  "Dates manquantes entre le premier et le dernier fichier TktMSR_AAAAMMJJ traité :",
                  "Missing dates detected between the earliest and latest imported TktMSR_YYYYMMDD files:"
                )}
              </p>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {missingFiles.map((mf) => (
                  <span
                    key={mf.fileDate}
                    className="px-2.5 py-1 rounded-lg bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200 font-mono text-xs font-bold"
                  >
                    TktMSR_{mf.fileDate}.dat ({mf.formattedDate})
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Processed Files Report (Descending chronological order) inside Data Import */}
          <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-xs">
            <div className="px-5 py-4 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#E89C1D]" />
                <h3 className="text-sm font-extrabold text-[#321B0A] dark:text-[#FAF7F2]">
                  {pick(
                    "Rapport des Fichiers Traités (Ordre Décroissant des Dates)",
                    "Processed Files Report (Descending Date Order)"
                  )}{" "}
                  ({sortedFiles.length})
                </h3>
              </div>
            </div>

            {sortedFiles.length === 0 ? (
              <div className="p-10 text-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
                {pick("Aucun fichier TktMSR_ enregistré.", "No TktMSR_ files recorded.")}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                  <thead>
                    <tr className="bg-[#4C2812] dark:bg-[#2E180A] text-[#F7BA42] text-[11px] font-bold uppercase tracking-wider">
                      <th className="py-3 pl-5 pr-3">#</th>
                      <th className="py-3 px-3">{pick("Nom du Fichier", "File Name")}</th>
                      <th className="py-3 px-3">Type</th>
                      <th className="py-3 px-3">{pick("Date Fichier", "File Date")}</th>
                      <th className="py-3 px-3 text-right">{pick("Lignes / EMDs", "Rows / EMDs")}</th>
                      <th className="py-3 pr-5 pl-3">{pick("Date d'Importation", "Import Timestamp")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70">
                    {sortedFiles.map((sf, idx) => {
                      const isDoc = sf.fileType === "TKTDOC" || isValidTktDocumentFileName(sf.fileName);
                      return (
                        <tr
                          key={sf.fileName}
                          className={
                            idx % 2 === 0
                              ? "bg-white dark:bg-[#1F1209]"
                              : "bg-[#FAF7F2] dark:bg-[#28170C]"
                          }
                        >
                          <td className="py-2.5 pl-5 pr-3 text-[#6E472B] dark:text-[#DECAB1]">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-[#4C2812] dark:text-[#F7BA42]">
                            {sf.fileName}
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                isDoc
                                  ? "bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300"
                                  : "bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300"
                              }`}
                            >
                              {isDoc ? "TktDocument_" : "TktMSR_"}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-black text-[#321B0A] dark:text-[#FAF7F2]">
                            {sf.fileDate}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold">{sf.recordsCount}</td>
                          <td className="py-2.5 pr-5 pl-3 font-sans text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                            {new Date(sf.importTimestamp).toLocaleString(locale)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Share Percentages Adjustment Modal */}
      {isSharesModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[1px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="rp-shares-modal-title"
        >
          <form
            onSubmit={handleSaveShares}
            className="w-full max-w-md bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] rounded-2xl p-6 shadow-xl space-y-5"
          >
            <div className="flex items-center justify-between">
              <h3
                id="rp-shares-modal-title"
                className="text-base font-black text-[#321B0A] dark:text-[#FAF7F2]"
              >
                {pick("Ajuster les parts de répartition", "Adjust Revenue Shares")}
              </h3>
              <button
                type="button"
                onClick={() => setIsSharesModalOpen(false)}
                className="p-1.5 rounded-lg text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#FAF7F2] dark:hover:bg-[#28170C] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <label className="space-y-1.5 block">
                <span className="text-xs font-bold text-[#4C2812] dark:text-[#F7BA42] block">
                  {pick("Part ASKY (%)", "ASKY Share (%)")}
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={draftAskyPct}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setDraftAskyPct(Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono font-bold text-sm text-[#321B0A] dark:text-[#FAF7F2]"
                />
              </label>

              <label className="space-y-1.5 block">
                <span className="text-xs font-bold text-[#4C2812] dark:text-[#F7BA42] block">
                  {pick("Part Refund Protect (%)", "Refund Protect (%)")}
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={Number((100 - draftAskyPct).toFixed(2))}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    const refVal = Number.isFinite(val) ? Math.max(0, Math.min(100, val)) : 0;
                    setDraftAskyPct(Number((100 - refVal).toFixed(2)));
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono font-bold text-sm text-[#321B0A] dark:text-[#FAF7F2]"
                />
              </label>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#E6D7C3] dark:border-[#4C2812]">
              <button
                type="button"
                onClick={() => setDraftAskyPct(40)}
                className="px-3 py-2 rounded-xl text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#FAF7F2] dark:hover:bg-[#28170C] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{pick("Par défaut (40% / 60%)", "Default (40% / 60%)")}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsSharesModalOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1] cursor-pointer"
                >
                  {pick("Annuler", "Cancel")}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold cursor-pointer"
                >
                  {pick("Enregistrer", "Save")}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
