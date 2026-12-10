/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  REFUND_PROTECT_UPDATED_EVENT,
  RefundProtectFileMeta,
  RefundProtectRecord,
  TktDocumentInfo,
  enrichRecordsWithTktDocuments,
  extractFileDateFromName,
  isSupportedRefundProtectFileName,
  isValidTktDocumentFileName,
  isValidTktMsrFileName,
  loadRefundProtectFromDb,
  loadRefundProtectLocalOnlyFromDb,
  parseTktMsrFileStreamAsync,
  saveRefundProtectStorage,
  upsertRefundProtectFileCheckpoint,
} from "./refundProtectParser";
import {
  TktDocumentFileMeta,
  dispatchTktDocumentsUpdated,
  getTktDocumentsStats,
  lookupTktDocumentsByPrimaryNbrs,
  normalizePrimaryDocNbr,
  streamImportTktDocumentFileAsync,
} from "./tktDocumentsDb";

export interface RefundProtectImportProgressState {
  isRunning: boolean;
  isPaused: boolean;
  phase: "SCANNING" | "FILTERING" | "PARSING" | "SAVING" | "PAUSED" | "DONE" | "CANCELLED";
  currentFileName: string;
  currentFileIndex: number;
  totalFiles: number;
  ignoredFilesCount: number;
  skippedAlreadyReadCount: number;
  processedLines: number;
  totalLines: number;
  foundRptCount: number;
  percent: number;
  completedFilesCount: number;
}

export interface RefundProtectImportFeedback {
  type: "success" | "error" | "info";
  textFr: string;
  textEn: string;
}

export interface RefundProtectImportSnapshot {
  progress: RefundProtectImportProgressState | null;
  feedback: RefundProtectImportFeedback | null;
  latestTktDocFile: TktDocumentFileMeta | null;
  latestRpFiles: RefundProtectFileMeta[] | null;
}

let state: RefundProtectImportSnapshot = {
  progress: null,
  feedback: null,
  latestTktDocFile: null,
  latestRpFiles: null,
};

const listeners = new Set<(snap: RefundProtectImportSnapshot) => void>();

let pausePromise: Promise<void> | null = null;
let resumeResolve: (() => void) | null = null;
let cancelRequested = false;
let isImportJobRunning = false;

let lastProgressEmitAt = 0;

function emit(throttled = false) {
  const now = Date.now();
  if (throttled && now - lastProgressEmitAt < 120) {
    return;
  }
  lastProgressEmitAt = now;
  const snap: RefundProtectImportSnapshot = {
    progress: state.progress ? { ...state.progress } : null,
    feedback: state.feedback ? { ...state.feedback } : null,
    latestTktDocFile: state.latestTktDocFile,
    latestRpFiles: state.latestRpFiles,
  };
  for (const l of listeners) {
    l(snap);
  }
}

export function subscribeRefundProtectImport(
  listener: (snap: RefundProtectImportSnapshot) => void
): () => void {
  listeners.add(listener);
  listener({
    progress: state.progress ? { ...state.progress } : null,
    feedback: state.feedback ? { ...state.feedback } : null,
    latestTktDocFile: state.latestTktDocFile,
    latestRpFiles: state.latestRpFiles,
  });
  return () => {
    listeners.delete(listener);
  };
}

export function isRefundProtectImportActive(): boolean {
  return Boolean(state.progress?.isRunning);
}

export function setRefundProtectImportScanning(
  folderPath: string,
  stats?: { skippedAlreadyReadCount?: number; ignoredFilesCount?: number }
): void {
  if (isImportJobRunning) return;
  const shouldThrottle = state.progress?.phase === "SCANNING";
  state = {
    ...state,
    feedback: null,
    progress: {
      isRunning: true,
      isPaused: false,
      phase: "SCANNING",
      currentFileName: folderPath,
      currentFileIndex: 0,
      totalFiles: 0,
      ignoredFilesCount: stats?.ignoredFilesCount || 0,
      skippedAlreadyReadCount: stats?.skippedAlreadyReadCount || 0,
      processedLines: 0,
      totalLines: 0,
      foundRptCount: 0,
      percent: 2,
      completedFilesCount: 0,
    },
  };
  emit(shouldThrottle);
}

export function clearRefundProtectImportUiState(force = false): void {
  if (isImportJobRunning && !force) return;
  state = {
    progress: null,
    feedback: null,
    latestTktDocFile: null,
    latestRpFiles: null,
  };
  emit();
}

export function setRefundProtectImportFeedback(
  feedback: RefundProtectImportFeedback | null
): void {
  state = {
    ...state,
    feedback,
  };
  emit();
}

export function pauseRefundProtectImport(): void {
  if (!state.progress?.isRunning || state.progress.isPaused) return;
  if (!pausePromise) {
    pausePromise = new Promise<void>((resolve) => {
      resumeResolve = resolve;
    });
  }
  state = {
    ...state,
    progress: {
      ...state.progress,
      isPaused: true,
      phase: "PAUSED",
    },
  };
  emit();
}

export function resumeRefundProtectImport(): void {
  if (!state.progress?.isRunning || !state.progress.isPaused) return;
  if (resumeResolve) {
    const r = resumeResolve;
    resumeResolve = null;
    pausePromise = null;
    r();
  }
  state = {
    ...state,
    progress: {
      ...state.progress,
      isPaused: false,
      phase: "PARSING",
    },
  };
  emit();
}

export function cancelRefundProtectImport(): void {
  if (!state.progress?.isRunning) return;
  cancelRequested = true;
  if (resumeResolve) {
    const r = resumeResolve;
    resumeResolve = null;
    pausePromise = null;
    r();
  }
}

async function waitIfPaused(): Promise<void> {
  while (pausePromise && !cancelRequested) {
    await pausePromise;
  }
}

export async function startBackgroundRefundProtectImport(
  rawFiles: File[],
  options?: {
    preFiltered?: boolean;
    skippedAlreadyReadCount?: number;
    ignoredFilesCount?: number;
  }
): Promise<void> {
  if (rawFiles.length === 0 && !options?.preFiltered) return;
  if (isImportJobRunning) {
    state = {
      ...state,
      feedback: {
        type: "info",
        textFr: "Une importation Refund Protect est déjà en cours en arrière-plan.",
        textEn: "A Refund Protect import is already running in the background.",
      },
    };
    emit();
    return;
  }

  isImportJobRunning = true;
  cancelRequested = false;
  pausePromise = null;
  resumeResolve = null;

  try {
    let ignoredFilesCount = options?.ignoredFilesCount || 0;
    let skippedAlreadyReadCount = options?.skippedAlreadyReadCount || 0;
    const newFilesToRead: File[] = [];

    if (!options?.preFiltered) {
      state = {
        progress: {
          isRunning: true,
          isPaused: false,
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
          completedFilesCount: 0,
        },
        feedback: null,
        latestTktDocFile: null,
        latestRpFiles: null,
      };
      emit();

      const supportedFiles = rawFiles.filter((f) => isSupportedRefundProtectFileName(f.name));
      ignoredFilesCount = rawFiles.length - supportedFiles.length;

      if (supportedFiles.length === 0) {
        state = {
          progress: null,
          feedback: {
            type: "error",
            textFr: `Aucun fichier valide trouvé (${ignoredFilesCount} fichier(s) ignoré(s)). Seuls les fichiers TktMSR_ et TktDocument_ sont traités.`,
            textEn: `No valid files found (${ignoredFilesCount} file(s) ignored). Only TktMSR_ and TktDocument_ files are processed.`,
          },
          latestTktDocFile: null,
          latestRpFiles: null,
        };
        emit();
        return;
      }

      const [rpLocalData, latestTktStats] = await Promise.all([
        loadRefundProtectLocalOnlyFromDb(),
        getTktDocumentsStats(),
      ]);

      const existingRpSet = new Set<string>();
      for (const f of rpLocalData.files) {
        if (isSupportedRefundProtectFileName(f.fileName)) {
          existingRpSet.add(f.fileName);
        }
      }
      const existingDocSet = new Set<string>(
        latestTktStats.files.map((df) => df.fileName)
      );

      for (const f of supportedFiles) {
        const baseName = f.name.split(/[/\\]/).pop() || f.name;
        const alreadyInRp = existingRpSet.has(baseName);
        const alreadyInTktDocs =
          isValidTktDocumentFileName(baseName) && existingDocSet.has(baseName);
        if (alreadyInRp || alreadyInTktDocs) {
          skippedAlreadyReadCount++;
        } else {
          newFilesToRead.push(f);
        }
      }
    } else {
      newFilesToRead.push(...rawFiles);
    }

    if (newFilesToRead.length === 0) {
      if (skippedAlreadyReadCount > 0) {
        state = {
          progress: {
            isRunning: false,
            isPaused: false,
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
            completedFilesCount: 0,
          },
          feedback: {
            type: "info",
            textFr: `Aucun nouveau fichier à lire : ${skippedAlreadyReadCount} fichier(s) déjà lu(s) et traité(s) ignoré(s).`,
            textEn: `No new files to read: ${skippedAlreadyReadCount} already-processed file(s) skipped.`,
          },
          latestTktDocFile: null,
          latestRpFiles: null,
        };
      } else {
        state = {
          progress: null,
          feedback: {
            type: "error",
            textFr: `Aucun fichier valide trouvé (${ignoredFilesCount} fichier(s) ignoré(s)). Seuls les fichiers TktMSR_ et TktDocument_ sont traités.`,
            textEn: `No valid files found (${ignoredFilesCount} file(s) ignored). Only TktMSR_ and TktDocument_ files are processed.`,
          },
          latestTktDocFile: null,
          latestRpFiles: null,
        };
      }
      emit();
      return;
    }

    const [rpData, latestTktStats] = await Promise.all([
      loadRefundProtectLocalOnlyFromDb(),
      getTktDocumentsStats(),
    ]);

    const currentFilesMap = new Map<string, RefundProtectFileMeta>();
    for (const f of rpData.files) {
      if (isSupportedRefundProtectFileName(f.fileName)) {
        currentFilesMap.set(f.fileName, f);
      }
    }
    const currentDocFilesMap = new Map<string, TktDocumentFileMeta>();
    for (const df of latestTktStats.files) {
      currentDocFilesMap.set(df.fileName, df);
    }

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
    let tktDocRowsImportedCount = 0;

    const currentRecordsMap = new Map<string, RefundProtectRecord>();
    for (const r of rpData.records) {
      if (r.dataSource !== "TKTDOCUMENT") {
        currentRecordsMap.set(r.id, r);
      }
    }
    const legacyDocMap = new Map<string, TktDocumentInfo>();
    for (const d of rpData.docInfoList) {
      legacyDocMap.set(normalizePrimaryDocNbr(d.primaryDocNbr), d);
    }

    let processedFilesCount = 0;
    let hasTktMsrChanges = false;
    let hasTktDocChanges = false;

    try {
      for (let i = 0; i < newFilesToRead.length; i++) {
      await waitIfPaused();
      if (cancelRequested) break;

      const file = newFilesToRead[i];
      const fileName = file.name.split(/[/\\]/).pop() || file.name;
      const isDocFile = isValidTktDocumentFileName(fileName);

      state = {
        ...state,
        progress: {
          isRunning: true,
          isPaused: Boolean(pausePromise),
          phase: pausePromise ? "PAUSED" : "PARSING",
          currentFileName: fileName,
          currentFileIndex: i + 1,
          totalFiles: newFilesToRead.length,
          ignoredFilesCount,
          skippedAlreadyReadCount,
          processedLines: 0,
          totalLines: 0,
          foundRptCount: totalFoundInBatch,
          percent: Math.max(8, Math.round((i / newFilesToRead.length) * 90)),
          completedFilesCount: processedFilesCount,
        },
      };
      emit();

      try {
        if (isDocFile) {
          const result = await streamImportTktDocumentFileAsync(file, {
            batchSize: 6000,
            skipDispatchEvent: true,
            waitIfPaused,
            shouldCancel: () => cancelRequested,
            onProgress: (prog) => {
              const fileRatio =
                prog.totalBytes > 0
                  ? Math.min(1, prog.bytesRead / prog.totalBytes)
                  : 0.5;
              const overallPct = Math.min(
                92,
                Math.max(8, Math.round(((i + fileRatio) / newFilesToRead.length) * 90))
              );
              const prevPhase = state.progress?.phase;
              const nextPhase = pausePromise ? "PAUSED" : prog.phase;
              state = {
                ...state,
                progress: {
                  isRunning: true,
                  isPaused: Boolean(pausePromise),
                  phase: nextPhase,
                  currentFileName: fileName,
                  currentFileIndex: i + 1,
                  totalFiles: newFilesToRead.length,
                  ignoredFilesCount,
                  skippedAlreadyReadCount,
                  processedLines: prog.processedLines,
                  totalLines: 0,
                  foundRptCount: totalFoundInBatch,
                  percent: overallPct,
                  completedFilesCount: processedFilesCount,
                },
              };
              emit(prevPhase === nextPhase);
            },
          });

          tktDocRowsImportedCount += result.insertedOrUpdatedCount;
          if (result.cancelled || cancelRequested) break;

          currentDocFilesMap.set(fileName, result.fileMeta);
          hasTktDocChanges = true;
          processedFilesCount++;
          state = {
            ...state,
            latestTktDocFile: result.fileMeta,
          };
          emit();
        } else if (isValidTktMsrFileName(fileName)) {
          const parsed = await parseTktMsrFileStreamAsync(
            file,
            (processedLines, bytesRead, totalBytes, fileFound) => {
              const fileRatio =
                totalBytes > 0 ? Math.min(1, bytesRead / totalBytes) : 0.5;
              const overallPct = Math.min(
                92,
                Math.max(8, Math.round(((i + fileRatio) / newFilesToRead.length) * 90))
              );
              state = {
                ...state,
                progress: {
                  isRunning: true,
                  isPaused: Boolean(pausePromise),
                  phase: pausePromise ? "PAUSED" : "PARSING",
                  currentFileName: fileName,
                  currentFileIndex: i + 1,
                  totalFiles: newFilesToRead.length,
                  ignoredFilesCount,
                  skippedAlreadyReadCount,
                  processedLines,
                  totalLines: 0,
                  foundRptCount: totalFoundInBatch + fileFound,
                  percent: overallPct,
                  completedFilesCount: processedFilesCount,
                },
              };
              emit(true);
            },
            {
              waitIfPaused,
              shouldCancel: () => cancelRequested,
            }
          );

          if (parsed.cancelled || cancelRequested) break;

          totalFoundInBatch += parsed.records.length;
          for (const pr of parsed.records) {
            if (currentRecordsMap.has(pr.id)) {
              updatedRecordsCount++;
            } else {
              addedRecordsCount++;
            }
            currentRecordsMap.set(pr.id, pr);
          }

          const fileMeta: RefundProtectFileMeta = {
            fileName,
            fileDate: parsed.fileDate,
            recordsCount: parsed.records.length,
            importTimestamp: new Date().toISOString(),
            fileType: "TKTMSR",
          };
          currentFilesMap.set(fileName, fileMeta);

          const checkpointFiles = Array.from(currentFilesMap.values()).sort(
            (a, b) =>
              (b.fileDate || "").localeCompare(a.fileDate || "") ||
              (a.fileName || "").localeCompare(b.fileName || "")
          );
          await upsertRefundProtectFileCheckpoint(parsed.records, fileMeta);
          hasTktMsrChanges = true;
          processedFilesCount++;
          state = {
            ...state,
            latestRpFiles: checkpointFiles,
          };
          emit();
        }
      } catch (err) {
        console.error("Error reading Refund Protect file:", fileName, err);
      }
    }

    if (hasTktMsrChanges || hasTktDocChanges) {
      state = {
        ...state,
        progress: state.progress
          ? { ...state.progress, isPaused: false, phase: "SAVING", percent: 95 }
          : null,
      };
      emit();

      const allRpts = Array.from(currentRecordsMap.values());
      const tktDocLookupMap = await lookupTktDocumentsByPrimaryNbrs(
        allRpts.map((r) => r.emdNumber)
      );
      const enrichedRecords = enrichRecordsWithTktDocuments(
        allRpts,
        tktDocLookupMap,
        legacyDocMap
      ).sort((a, b) => b.emdCreateDate.localeCompare(a.emdCreateDate));

      const updatedRpFiles = Array.from(currentFilesMap.values()).sort(
        (a, b) => b.fileDate.localeCompare(a.fileDate) || a.fileName.localeCompare(b.fileName)
      );

      await saveRefundProtectStorage(enrichedRecords, updatedRpFiles, undefined, {
        skipDispatchEvent: true,
      });
    }
    } finally {
      pausePromise = null;
      resumeResolve = null;
      if (hasTktDocChanges) {
        dispatchTktDocumentsUpdated();
      }
      if (hasTktMsrChanges || hasTktDocChanges) {
        if (typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent(REFUND_PROTECT_UPDATED_EVENT));
        }
      }
    }

    const wasCancelled = cancelRequested;
    cancelRequested = false;

    state = {
      progress: {
        isRunning: false,
        isPaused: false,
        phase: wasCancelled ? "CANCELLED" : "DONE",
        currentFileName: "",
        currentFileIndex: processedFilesCount,
        totalFiles: newFilesToRead.length,
        ignoredFilesCount,
        skippedAlreadyReadCount,
        processedLines: 0,
        totalLines: 0,
        foundRptCount: totalFoundInBatch,
        percent: wasCancelled
          ? Math.max(5, Math.round((processedFilesCount / newFilesToRead.length) * 100))
          : 100,
        completedFilesCount: processedFilesCount,
      },
      feedback: wasCancelled
        ? {
            type: "info",
            textFr: `Traitement interrompu : ${processedFilesCount} fichier(s) complet(s) sauvegardé(s). Vous pourrez reprendre sans relire les fichiers terminés.`,
            textEn: `Processing stopped: ${processedFilesCount} completed file(s) saved. You can resume later without re-reading completed files.`,
          }
        : {
            type: "success",
            textFr: `Traitement terminé : ${processedFilesCount} nouveau(x) fichier(s) lu(s) et enregistré(s) un par un${
              skippedAlreadyReadCount > 0 ? `, ${skippedAlreadyReadCount} déjà traité(s) ignoré(s)` : ""
            }${
              ignoredFilesCount > 0 ? `, ${ignoredFilesCount} non-supporté(s) ignoré(s)` : ""
            } · ${addedRecordsCount} EMD(s) RPT ajouté(s), ${updatedRecordsCount} mis à jour${
              tktDocRowsImportedCount > 0
                ? `, ${tktDocRowsImportedCount.toLocaleString("fr-FR")} ligne(s) enregistrée(s) dans TktDocuments`
                : ""
            }.`,
            textEn: `Done: ${processedFilesCount} new file(s) read and saved incrementally${
              skippedAlreadyReadCount > 0 ? `, ${skippedAlreadyReadCount} already processed skipped` : ""
            }${
              ignoredFilesCount > 0 ? `, ${ignoredFilesCount} unsupported ignored` : ""
            } · ${addedRecordsCount} RPT EMD(s) added, ${updatedRecordsCount} updated${
              tktDocRowsImportedCount > 0
                ? `, ${tktDocRowsImportedCount.toLocaleString("en-US")} row(s) stored in TktDocuments`
                : ""
            }.`,
          },
      latestTktDocFile: null,
      latestRpFiles: null,
    };
    emit();
  } finally {
    isImportJobRunning = false;
  }
}
