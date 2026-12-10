/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  FolderSearch,
  Loader2,
  Pause,
  Play,
  Square,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useLanguage } from "../../context/LanguageContext";
import {
  TKT_DOCUMENTS_UPDATED_EVENT,
  TktDocumentFileMeta,
  checkMissingTktDocumentFiles,
  clearTktDocumentsStorage,
  getTktDocumentsStats,
  isValidTktDocumentFileName,
  loadTktDocFolderHandleFromDb,
  loadTktDocFolderPath,
  normalizeTktDocumentFileMeta,
  saveTktDocFolderHandleToDb,
  saveTktDocFolderPath,
} from "../../utils/tktDocumentsDb";
import {
  TktDocImportFeedback,
  TktDocImportProgressState,
  cancelTktDocImport,
  clearTktDocImportUiState,
  isTktDocImportActive,
  pauseTktDocImport,
  resumeTktDocImport,
  setTktDocImportFeedback,
  setTktDocImportScanning,
  startBackgroundTktDocImport,
  subscribeTktDocImport,
} from "../../utils/tktDocumentsImportManager";

interface EmdTktDocumentsSubMenuProps {
  displayedEmdCount: number;
  matchedEmdCount: number;
  isLoadingEmdMatches?: boolean;
}

export const EmdTktDocumentsSubMenu: React.FC<EmdTktDocumentsSubMenuProps> = ({
  displayedEmdCount,
  matchedEmdCount,
  isLoadingEmdMatches = false,
}) => {
  const { locale, pick } = useLanguage();

  const [isLoadingStats, setIsLoadingStats] = useState<boolean>(true);
  const [totalStoredRows, setTotalStoredRows] = useState<number>(0);
  const [files, setFiles] = useState<TktDocumentFileMeta[]>([]);

  const [folderPath, setFolderPath] = useState<string>(() =>
    loadTktDocFolderPath()
  );
  const [importProgress, setImportProgress] =
    useState<TktDocImportProgressState | null>(null);
  const [managerFeedback, setManagerFeedback] =
    useState<TktDocImportFeedback | null>(null);
  const [localFeedback, setLocalFeedback] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const lastFileRef = useRef<string>("");
  const wasRunningRef = useRef<boolean>(false);

  const refreshStats = useCallback(async () => {
    try {
      const stats = await getTktDocumentsStats();
      setTotalStoredRows(
        Number.isFinite(stats.totalCount) && stats.totalCount >= 0
          ? stats.totalCount
          : 0
      );
      setFiles(Array.isArray(stats.files) ? stats.files : []);
    } catch (err) {
      console.error("Failed to refresh TktDocuments stats:", err);
    } finally {
      setIsLoadingStats(false);
    }
  }, []);

  useEffect(() => {
    void refreshStats();
  }, [refreshStats]);

  useEffect(() => {
    const onUpdated = () => {
      if (isTktDocImportActive()) return;
      void refreshStats();
    };
    window.addEventListener(TKT_DOCUMENTS_UPDATED_EVENT, onUpdated);
    return () => {
      window.removeEventListener(TKT_DOCUMENTS_UPDATED_EVENT, onUpdated);
    };
  }, [refreshStats]);

  useEffect(() => {
    return subscribeTktDocImport((snap) => {
      setImportProgress(snap.progress);
      setManagerFeedback(snap.feedback);
      const completedMeta = normalizeTktDocumentFileMeta(
        snap.lastCompletedFileMeta
      );
      if (completedMeta && completedMeta.fileName !== lastFileRef.current) {
        lastFileRef.current = completedMeta.fileName;
        setFiles((prev) => {
          const nextMap = new Map<string, TktDocumentFileMeta>();
          for (const item of prev) {
            const norm = normalizeTktDocumentFileMeta(item);
            if (norm) nextMap.set(norm.fileName, norm);
          }
          nextMap.set(completedMeta.fileName, completedMeta);
          return Array.from(nextMap.values()).sort(
            (a, b) =>
              (b.fileDate || "").localeCompare(a.fileDate || "") ||
              (a.fileName || "").localeCompare(b.fileName || "")
          );
        });
        if (snap.lastInsertedDelta > 0) {
          setTotalStoredRows((prev) => prev + snap.lastInsertedDelta);
        }
      }

      const isCurrentlyRunning = Boolean(snap.progress?.isRunning);
      if (wasRunningRef.current && !isCurrentlyRunning) {
        void refreshStats();
      }
      wasRunningRef.current = isCurrentlyRunning;
    });
  }, [refreshStats]);

  const handleImportFilesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const selectedList: File[] = Array.from<File>(e.target.files);
      const firstRel = (selectedList[0] as File & { webkitRelativePath?: string })
        ?.webkitRelativePath;
      if (!folderPath.trim() && firstRel && firstRel.includes("/")) {
        const rootDirName = firstRel.split("/")[0]?.trim();
        if (rootDirName) {
          setFolderPath(rootDirName);
          void saveTktDocFolderPath(rootDirName);
        }
      }
      setLocalFeedback(null);
      void startBackgroundTktDocImport(selectedList);
      e.target.value = "";
    }
  };

  const collectNewTktDocFilesFromDirectoryHandle = async (
    dirHandle: FileSystemDirectoryHandle,
    scanLabel: string
  ): Promise<{
    files: File[];
    skippedAlreadyReadCount: number;
    ignoredFilesCount: number;
  }> => {
    const latestStats = await getTktDocumentsStats();
    const existingSet = new Set<string>(
      latestStats.files.map((f) => f.fileName)
    );
    const collected: File[] = [];
    let skippedAlreadyReadCount = 0;
    let ignoredFilesCount = 0;
    let scannedCount = 0;

    const walk = async (handle: FileSystemDirectoryHandle) => {
      for await (const entry of (handle as any).values()) {
        if (entry.kind === "file") {
          scannedCount++;
          const entryName: string = entry.name || "";
          if (!isValidTktDocumentFileName(entryName)) {
            ignoredFilesCount++;
          } else {
            const baseName = entryName.split(/[/\\]/).pop() || entryName;
            if (existingSet.has(baseName)) {
              skippedAlreadyReadCount++;
            } else {
              const file: File = await entry.getFile();
              collected.push(file);
            }
          }
          if (scannedCount % 40 === 0) {
            setTktDocImportScanning(scanLabel, {
              skippedAlreadyReadCount,
              ignoredFilesCount,
            });
          }
        } else if (entry.kind === "directory") {
          await walk(entry);
        }
      }
    };
    await walk(dirHandle);
    return {
      files: collected,
      skippedAlreadyReadCount,
      ignoredFilesCount,
    };
  };

  const handleScanFolderByPath = async () => {
    if (isTktDocImportActive()) return;
    const trimmedPath = folderPath.trim();
    const scanLabel =
      trimmedPath || pick("Sélection du dossier...", "Selecting folder...");

    setLocalFeedback(null);
    if (trimmedPath) {
      await saveTktDocFolderPath(trimmedPath);
    }
    setTktDocImportScanning(scanLabel);

    try {
      if (trimmedPath) {
        const cachedHandle = await loadTktDocFolderHandleFromDb(trimmedPath);
        if (cachedHandle) {
          const perm = await (cachedHandle as any).queryPermission?.({
            mode: "read",
          });
          const finalPerm =
            perm === "granted"
              ? "granted"
              : await (cachedHandle as any).requestPermission?.({ mode: "read" });
          if (finalPerm === "granted") {
            const scanRes = await collectNewTktDocFilesFromDirectoryHandle(
              cachedHandle,
              scanLabel
            );
            await startBackgroundTktDocImport(scanRes.files, {
              preFiltered: true,
              skippedAlreadyReadCount: scanRes.skippedAlreadyReadCount,
              ignoredFilesCount: scanRes.ignoredFilesCount,
            });
            return;
          }
        }
      }

      const isTopLevel =
        typeof window !== "undefined" && window.self === window.top;
      if (
        isTopLevel &&
        typeof (window as any).showDirectoryPicker === "function"
      ) {
        const handle: FileSystemDirectoryHandle = await (
          window as any
        ).showDirectoryPicker({
          mode: "read",
        });
        const resolvedPath = trimmedPath || handle.name || "";
        if (!trimmedPath && resolvedPath) {
          setFolderPath(resolvedPath);
          await saveTktDocFolderPath(resolvedPath);
        }
        if (resolvedPath) {
          await saveTktDocFolderHandleToDb(resolvedPath, handle);
        }
        const scanRes = await collectNewTktDocFilesFromDirectoryHandle(
          handle,
          resolvedPath || scanLabel
        );
        await startBackgroundTktDocImport(scanRes.files, {
          preFiltered: true,
          skippedAlreadyReadCount: scanRes.skippedAlreadyReadCount,
          ignoredFilesCount: scanRes.ignoredFilesCount,
        });
        return;
      }
    } catch (err: any) {
      if (err?.name === "AbortError") {
        clearTktDocImportUiState(true);
        return;
      }
    }

    clearTktDocImportUiState(true);
    folderInputRef.current?.click();
  };

  const activeFeedback = localFeedback
    ? localFeedback
    : managerFeedback
    ? {
        type: managerFeedback.type,
        text: pick(managerFeedback.textFr, managerFeedback.textEn),
      }
    : null;

  const {
    sortedFiles,
    missingFiles,
    minDateFormatted,
    maxDateFormatted,
  } = useMemo(() => checkMissingTktDocumentFiles(files), [files]);

  return (
    <div className="space-y-6">
      {/* Feedback Banner */}
      {activeFeedback && (
        <div
          className={`px-4 py-3 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
            activeFeedback.type === "error"
              ? "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-800 dark:text-rose-200"
              : activeFeedback.type === "info"
              ? "bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200"
              : "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200"
          }`}
        >
          <div className="flex items-center gap-2">
            {activeFeedback.type === "error" ? (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            ) : (
              <Check className="w-4 h-4 text-emerald-600 shrink-0" />
            )}
            <span>{activeFeedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setLocalFeedback(null);
              setTktDocImportFeedback(null);
            }}
            className="cursor-pointer opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* KPI Strip for TktDocuments IndexedDB */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Table IndexedDB : TktDocuments", "IndexedDB Table: TktDocuments")}</span>
            <span className="inline-flex items-center gap-1.5 shrink-0">
              {isLoadingStats && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E89C1D]" />}
              <Database className="w-4 h-4 text-[#E89C1D]" />
            </span>
          </div>
          <div className="text-2xl font-black font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2]">
            {totalStoredRows.toLocaleString(locale)}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Fichiers Tkt_document_ Traités", "Processed Tkt_document_ Files")}</span>
            <span className="inline-flex items-center gap-1.5 shrink-0">
              {isLoadingStats && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E89C1D]" />}
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            </span>
          </div>
          <div className="text-2xl font-black font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2]">
            {sortedFiles.length.toLocaleString(locale)}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("EMDs Enrichis", "Enriched EMDs")}</span>
            <span className="inline-flex items-center gap-1.5 shrink-0">
              {(isLoadingStats || isLoadingEmdMatches) && (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E89C1D]" />
              )}
              <CheckCircle2 className="w-4 h-4 text-indigo-500" />
            </span>
          </div>
          <div className="text-2xl font-black font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {matchedEmdCount.toLocaleString(locale)}
            <span className="text-sm font-bold text-[#6E472B] dark:text-[#DECAB1]">
              {" "}
              / {displayedEmdCount.toLocaleString(locale)}
            </span>
          </div>
        </div>
      </div>

      {/* Import Card */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-6 sm:p-8 space-y-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <h3 className="text-base font-extrabold text-[#321B0A] dark:text-[#FAF7F2]">
            {pick(
              "Importation des fichiers Tkt_document_",
              "Import Tkt_document_ files"
            )}
          </h3>

          {(totalStoredRows > 0 || files.length > 0) && !importProgress?.isRunning && (
            <button
              type="button"
              onClick={async () => {
                await clearTktDocumentsStorage();
                setTotalStoredRows(0);
                setFiles([]);
                clearTktDocImportUiState(true);
                setLocalFeedback({
                  type: "info",
                  text: pick(
                    "Table IndexedDB TktDocuments vidée.",
                    "IndexedDB TktDocuments table cleared."
                  ),
                });
              }}
              className="px-3.5 py-2 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 font-bold text-xs inline-flex items-center gap-1.5 hover:bg-rose-100 cursor-pointer shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{pick("Vider TktDocuments", "Clear TktDocuments")}</span>
            </button>
          )}
        </div>

        {/* Folder Path Input + Direct File Selector */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
          <div className="lg:col-span-2 min-w-0 p-5 rounded-2xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] flex flex-col justify-center">
            <div className="space-y-2 min-w-0">
              <label
                htmlFor="tktdoc-folder-path-input"
                className="block text-xs font-extrabold text-[#321B0A] dark:text-[#FAF7F2]"
              >
                {pick(
                  "Lien du dossier sur la machine",
                  "Folder path on your machine"
                )}
              </label>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
                <input
                  id="tktdoc-folder-path-input"
                  type="text"
                  value={folderPath}
                  onChange={(e) => setFolderPath(e.target.value)}
                  placeholder="C:\ASKY\Tkt_document\2026-12"
                  className="flex-1 min-w-0 w-full px-3.5 py-2.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-xs font-mono text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                />
                <button
                  type="button"
                  disabled={Boolean(importProgress?.isRunning)}
                  onClick={() => void handleScanFolderByPath()}
                  className="shrink-0 px-4 py-2.5 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-bold text-xs inline-flex items-center justify-center gap-2 shadow-xs cursor-pointer hover:opacity-95 disabled:opacity-50 whitespace-nowrap"
                >
                  <FolderSearch className="w-4 h-4 shrink-0" />
                  <span>{pick("Parcourir & Traiter", "Scan & Process")}</span>
                </button>
              </div>
            </div>

            <input
              ref={folderInputRef}
              type="file"
              multiple
              {...({ webkitdirectory: "", directory: "" } as Record<
                string,
                string
              >)}
              onChange={handleImportFilesChange}
              className="hidden"
            />
          </div>

          <label
            className={`p-5 rounded-2xl border-2 border-dashed border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-center transition flex flex-col items-center justify-center gap-2.5 group ${
              importProgress?.isRunning
                ? "opacity-50 pointer-events-none"
                : "hover:border-[#E89C1D] cursor-pointer"
            }`}
          >
            <div className="w-11 h-11 rounded-2xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] flex items-center justify-center shadow-sm group-hover:scale-105 transition">
              <Upload className="w-5 h-5" />
            </div>
            <div>
              <span className="text-xs font-extrabold text-[#321B0A] dark:text-[#FAF7F2] block">
                {pick("Importer des fichiers Tkt_document_", "Import Tkt_document_ files")}
              </span>
              <span className="text-[11px] text-[#6E472B] dark:text-[#DECAB1] block mt-0.5 font-mono">
                Tkt_document_* · TktDocument_*
              </span>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".dat,.txt,.csv"
              disabled={Boolean(importProgress?.isRunning)}
              onChange={handleImportFilesChange}
              className="hidden"
            />
          </label>
        </div>

        {/* File Reading & IndexedDB Save Progress Bar with Pause / Resume / Stop */}
        {importProgress && (
          <div className="border-2 border-[#E89C1D]/70 bg-[#FAF7F2] dark:bg-[#28170C] rounded-2xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`p-2.5 rounded-xl shrink-0 ${
                    importProgress.phase === "DONE"
                      ? "bg-emerald-600 text-white"
                      : importProgress.isPaused
                      ? "bg-amber-600 text-white"
                      : "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                  }`}
                >
                  {importProgress.phase === "DONE" ? (
                    <CheckCircle2 className="w-5 h-5" />
                  ) : importProgress.isPaused ? (
                    <Pause className="w-5 h-5" />
                  ) : (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-[#321B0A] dark:text-[#FAF7F2] truncate">
                    {importProgress.phase === "SCANNING" &&
                      pick("Parcours du dossier en cours...", "Scanning folder...")}
                    {importProgress.phase === "FILTERING" &&
                      pick("Filtrage des fichiers Tkt_document_...", "Filtering Tkt_document_ files...")}
                    {importProgress.phase === "PAUSED" &&
                      `${pick("Lecture suspendue :", "Reading paused:")} ${importProgress.currentFileName || "—"}`}
                    {importProgress.phase === "PARSING" &&
                      `${pick("Lecture intégrale :", "Full file parsing:")} ${importProgress.currentFileName}`}
                    {importProgress.phase === "SAVING" &&
                      `${pick("Enregistrement IndexedDB :", "Saving to IndexedDB:")} ${importProgress.currentFileName}`}
                    {importProgress.phase === "CANCELLED" &&
                      pick("Lecture interrompue", "Import stopped")}
                    {importProgress.phase === "DONE" &&
                      pick("Importation terminée", "Import complete")}
                  </div>
                  <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1] mt-0.5 flex flex-wrap gap-x-3 gap-y-1">
                    <span>
                      {pick("Fichier", "File")} : {importProgress.currentFileIndex} /{" "}
                      {importProgress.totalFiles}
                    </span>
                    <span>
                      {pick("Enregistrés", "Saved")} :{" "}
                      <strong>{importProgress.completedFilesCount}</strong>
                    </span>
                    {(importProgress.processedLines > 0 || importProgress.totalLines > 0) && (
                      <span>
                        {pick("Lignes", "Rows")} :{" "}
                        {importProgress.processedLines.toLocaleString(locale)}
                        {importProgress.totalLines > 0
                          ? ` / ${importProgress.totalLines.toLocaleString(locale)}`
                          : ""}
                      </span>
                    )}
                    <span>
                      {pick("Lignes uniques", "Unique rows")} :{" "}
                      <strong>
                        {importProgress.dedupedRowsCount.toLocaleString(locale)}
                      </strong>
                    </span>
                    {importProgress.skippedAlreadyReadCount > 0 && (
                      <span className="text-amber-700 dark:text-amber-300 font-semibold">
                        {pick("Déjà traités ignorés", "Already read skipped")} :{" "}
                        {importProgress.skippedAlreadyReadCount}
                      </span>
                    )}
                    {importProgress.ignoredFilesCount > 0 && (
                      <span>
                        {pick("Ignorés", "Ignored")} : {importProgress.ignoredFilesCount}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {importProgress.isRunning && (
                  <>
                    {importProgress.isPaused ? (
                      <button
                        type="button"
                        onClick={() => resumeTktDocImport()}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>{pick("Reprendre", "Resume")}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => pauseTktDocImport()}
                        className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                      >
                        <Pause className="w-3.5 h-3.5" />
                        <span>{pick("Suspendre", "Pause")}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => cancelTktDocImport()}
                      className="px-3 py-1.5 rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 hover:bg-rose-100 font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>{pick("Arrêter", "Stop")}</span>
                    </button>
                  </>
                )}
                <div className="text-lg font-black font-mono tabular-nums text-[#4C2812] dark:text-[#F7BA42] pl-1">
                  {importProgress.percent}%
                </div>
              </div>
            </div>

            <div className="w-full h-3 rounded-full bg-white dark:bg-[#140B05] border border-[#E6D7C3] dark:border-[#4C2812] p-0.5 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-150 ${
                  importProgress.isPaused
                    ? "bg-amber-500"
                    : "bg-gradient-to-r from-[#4C2812] via-[#8C5214] to-[#E89C1D] dark:from-[#E89C1D] dark:to-[#F7BA42]"
                }`}
                style={{ width: `${importProgress.percent}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Missing Tkt_document_ Files Monitor */}
      {isLoadingStats ? (
        <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] flex items-center justify-center gap-2 text-xs text-[#6E472B] dark:text-[#DECAB1] shadow-xs">
          <Loader2 className="w-4 h-4 animate-spin text-[#E89C1D]" />
          <span>{pick("Chargement...", "Loading...")}</span>
        </div>
      ) : missingFiles.length > 0 ? (
        <div className="p-4 sm:p-5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-900 dark:text-rose-200 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
              <h4 className="text-sm font-extrabold">
                {missingFiles.length}{" "}
                {missingFiles.length > 1
                  ? pick("fichiers manquants", "missing files")
                  : pick("fichier manquant", "missing file")}
              </h4>
            </div>
            {minDateFormatted && maxDateFormatted && (
              <span className="text-[11px] font-mono font-semibold opacity-85">
                {minDateFormatted} → {maxDateFormatted}
              </span>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5 pt-1 max-h-40 overflow-y-auto">
            {missingFiles.map((mf) => (
              <span
                key={mf.fileDate}
                className="px-2.5 py-1 rounded-lg bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200 font-mono text-xs font-bold"
              >
                {mf.expectedFileName} · {mf.formattedDate}
              </span>
            ))}
          </div>
        </div>
      ) : sortedFiles.length > 0 && minDateFormatted && maxDateFormatted ? (
        <div className="px-4 py-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200 text-xs flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{pick("Aucun fichier manquant", "No missing files")}</span>
        </div>
      ) : null}

      {/* Processed Tkt_document_ Files Table */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#E89C1D]" />
            <h3 className="text-sm font-extrabold text-[#321B0A] dark:text-[#FAF7F2]">
              {pick(
                "Fichiers Tkt_document_ Importés",
                "Imported Tkt_document_ Files"
              )}
            </h3>
            <span className="px-2 py-0.5 rounded-md bg-[#E89C1D]/20 text-[#4C2812] dark:text-[#F7BA42] font-mono text-xs font-bold">
              {isLoadingStats ? "..." : sortedFiles.length}
            </span>
          </div>
        </div>

        {isLoadingStats ? (
          <div className="p-8 text-center text-xs text-[#6E472B] dark:text-[#DECAB1] flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#E89C1D]" />
            <span>{pick("Chargement...", "Loading...")}</span>
          </div>
        ) : sortedFiles.length === 0 ? (
          <div className="p-8 text-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
            {pick(
              "Aucun fichier Tkt_document_ importé dans IndexedDB.",
              "No Tkt_document_ files imported in IndexedDB yet."
            )}
          </div>
        ) : (
          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
              <thead className="sticky top-0 bg-[#4C2812] dark:bg-[#2E180A] text-[#F7BA42] text-[11px] font-bold uppercase tracking-wider">
                <tr>
                  <th className="py-3 pl-5 pr-3">#</th>
                  <th className="py-3 px-3">{pick("Nom du Fichier", "File Name")}</th>
                  <th className="py-3 px-3">{pick("Date Fichier", "File Date")}</th>
                  <th className="py-3 px-3 text-right">{pick("Lignes Importées", "Imported Rows")}</th>
                  <th className="py-3 px-3 text-right">{pick("Doublons Fusionnés", "Duplicates Merged")}</th>
                  <th className="py-3 pr-5 pl-3">{pick("Date d'Importation", "Import Timestamp")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70">
                {sortedFiles.map((sf, idx) => {
                  const parsedTs = sf.importTimestamp
                    ? new Date(sf.importTimestamp)
                    : null;
                  const tsLabel =
                    parsedTs && !Number.isNaN(parsedTs.getTime())
                      ? parsedTs.toLocaleString(locale)
                      : "—";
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
                      <td className="py-2.5 px-3 font-black text-[#321B0A] dark:text-[#FAF7F2]">
                        {sf.fileDate || "—"}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold">
                        {(Number(sf.recordsCount) || 0).toLocaleString(locale)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[#6E472B] dark:text-[#DECAB1]">
                        {(Number(sf.duplicatesMergedCount) || 0).toLocaleString(locale)}
                      </td>
                      <td className="py-2.5 pr-5 pl-3 font-sans text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                        {tsLabel}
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
  );
};
