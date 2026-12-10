/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  TktDocumentFileMeta,
  dispatchTktDocumentsUpdated,
  extractTktDocumentFileDate,
  getTktDocumentsStats,
  isValidTktDocumentFileName,
  streamImportTktDocumentFileAsync,
} from "./tktDocumentsDb";

export interface TktDocImportProgressState {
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
  dedupedRowsCount: number;
  percent: number;
  completedFilesCount: number;
}

export interface TktDocImportFeedback {
  type: "success" | "error" | "info";
  textFr: string;
  textEn: string;
}

export interface TktDocImportSnapshot {
  progress: TktDocImportProgressState | null;
  feedback: TktDocImportFeedback | null;
  lastCompletedFileMeta: TktDocumentFileMeta | null;
  lastInsertedDelta: number;
}

let state: TktDocImportSnapshot = {
  progress: null,
  feedback: null,
  lastCompletedFileMeta: null,
  lastInsertedDelta: 0,
};

const listeners = new Set<(snap: TktDocImportSnapshot) => void>();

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
  const snap: TktDocImportSnapshot = {
    progress: state.progress ? { ...state.progress } : null,
    feedback: state.feedback ? { ...state.feedback } : null,
    lastCompletedFileMeta: state.lastCompletedFileMeta,
    lastInsertedDelta: state.lastInsertedDelta,
  };
  for (const l of listeners) {
    l(snap);
  }
}

export function subscribeTktDocImport(
  listener: (snap: TktDocImportSnapshot) => void
): () => void {
  listeners.add(listener);
  listener({
    progress: state.progress ? { ...state.progress } : null,
    feedback: state.feedback ? { ...state.feedback } : null,
    lastCompletedFileMeta: state.lastCompletedFileMeta,
    lastInsertedDelta: state.lastInsertedDelta,
  });
  return () => {
    listeners.delete(listener);
  };
}

export function getTktDocImportSnapshot(): TktDocImportSnapshot {
  return state;
}

export function isTktDocImportActive(): boolean {
  return Boolean(state.progress?.isRunning);
}

export function setTktDocImportScanning(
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
      dedupedRowsCount: 0,
      percent: 2,
      completedFilesCount: 0,
    },
  };
  emit(shouldThrottle);
}

export function clearTktDocImportUiState(force = false): void {
  if (isImportJobRunning && !force) return;
  state = {
    progress: null,
    feedback: null,
    lastCompletedFileMeta: null,
    lastInsertedDelta: 0,
  };
  emit();
}

export function setTktDocImportFeedback(feedback: TktDocImportFeedback | null): void {
  state = {
    ...state,
    feedback,
  };
  emit();
}

export function pauseTktDocImport(): void {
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

export function resumeTktDocImport(): void {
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

export function cancelTktDocImport(): void {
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

export async function startBackgroundTktDocImport(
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
        textFr: "Une importation TktDocuments est déjà en cours en arrière-plan.",
        textEn: "A TktDocuments import is already running in the background.",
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
    let newFilesToRead: File[] = [];

    if (options?.preFiltered) {
      newFilesToRead = [...rawFiles];
    } else {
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
          dedupedRowsCount: 0,
          percent: 5,
          completedFilesCount: 0,
        },
        feedback: null,
        lastCompletedFileMeta: null,
        lastInsertedDelta: 0,
      };
      emit();

      const supportedFiles = rawFiles.filter((f) => isValidTktDocumentFileName(f.name));
      ignoredFilesCount = rawFiles.length - supportedFiles.length;

      if (supportedFiles.length === 0) {
        state = {
          progress: null,
          feedback: {
            type: "error",
            textFr: `Aucun fichier Tkt_document_ valide détecté.`,
            textEn: `No valid Tkt_document_ files found.`,
          },
          lastCompletedFileMeta: null,
          lastInsertedDelta: 0,
        };
        emit();
        return;
      }

      const latestStats = await getTktDocumentsStats();
      const existingFilesSet = new Set(latestStats.files.map((f) => f.fileName));

      for (const f of supportedFiles) {
        const baseName = f.name.split(/[/\\]/).pop() || f.name;
        if (existingFilesSet.has(baseName)) {
          skippedAlreadyReadCount++;
        } else {
          newFilesToRead.push(f);
        }
      }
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
            dedupedRowsCount: 0,
            percent: 100,
            completedFilesCount: 0,
          },
          feedback: {
            type: "info",
            textFr: `Aucun nouveau fichier à lire : ${skippedAlreadyReadCount} fichier(s) déjà traité(s) ignoré(s).`,
            textEn: `No new files to read: ${skippedAlreadyReadCount} already-processed file(s) skipped.`,
          },
          lastCompletedFileMeta: null,
          lastInsertedDelta: 0,
        };
      } else {
        state = {
          progress: null,
          feedback: {
            type: "error",
            textFr: `Aucun fichier Tkt_document_ valide détecté.`,
            textEn: `No valid Tkt_document_ files found.`,
          },
          lastCompletedFileMeta: null,
          lastInsertedDelta: 0,
        };
      }
      emit();
      return;
    }

    newFilesToRead.sort((a, b) => {
      const nameA = a.name.split(/[/\\]/).pop() || a.name;
      const nameB = b.name.split(/[/\\]/).pop() || b.name;
      const dateA = extractTktDocumentFileDate(nameA);
      const dateB = extractTktDocumentFileDate(nameB);
      return dateA.localeCompare(dateB) || nameA.localeCompare(nameB);
    });

    let totalInsertedOrUpdated = 0;
    let totalDuplicatesResolved = 0;
    let totalRawRows = 0;
    let processedFilesCount = 0;
    let failedFilesCount = 0;

    try {
      for (let i = 0; i < newFilesToRead.length; i++) {
      await waitIfPaused();
      if (cancelRequested) break;

      const file = newFilesToRead[i];
      const fileName = file.name.split(/[/\\]/).pop() || file.name;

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
          dedupedRowsCount: totalInsertedOrUpdated,
          percent: Math.max(5, Math.round((i / newFilesToRead.length) * 95)),
          completedFilesCount: processedFilesCount,
        },
      };
      emit();

      try {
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
              98,
              Math.max(5, Math.round(((i + fileRatio) / newFilesToRead.length) * 95))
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
                dedupedRowsCount: totalInsertedOrUpdated + prog.savedRowsInFile,
                percent: overallPct,
                completedFilesCount: processedFilesCount,
              },
            };
            emit(prevPhase === nextPhase);
          },
        });

        totalInsertedOrUpdated += result.insertedOrUpdatedCount;
        totalDuplicatesResolved +=
          result.duplicatesMergedInFile + result.keptExistingNewerCount;
        totalRawRows += result.rawRowsCount;

        if (result.cancelled || cancelRequested) {
          break;
        }

        processedFilesCount++;
        state = {
          ...state,
          lastCompletedFileMeta: result.fileMeta,
          lastInsertedDelta: result.insertedOrUpdatedCount,
        };
        emit();
      } catch (err) {
        failedFilesCount++;
        console.error("Error streaming/saving Tkt_document file:", fileName, err);
      }
    }
    } finally {
      pausePromise = null;
      resumeResolve = null;
      dispatchTktDocumentsUpdated();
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
        processedLines: totalInsertedOrUpdated,
        totalLines: totalRawRows,
        dedupedRowsCount: totalInsertedOrUpdated,
        percent: wasCancelled
          ? Math.max(5, Math.round((processedFilesCount / newFilesToRead.length) * 100))
          : 100,
        completedFilesCount: processedFilesCount,
      },
      feedback: wasCancelled
        ? {
            type: "info",
            textFr: `Importation interrompue : ${processedFilesCount} fichier(s) complet(s) sauvegardé(s).`,
            textEn: `Import stopped: ${processedFilesCount} completed file(s) saved.`,
          }
        : {
            type: failedFilesCount > 0 ? "info" : "success",
            textFr: `Import terminé : ${processedFilesCount} fichier(s) enregistré(s), ${totalInsertedOrUpdated.toLocaleString(
              "fr-FR"
            )} ligne(s) ajoutée(s)/mise(s) à jour${
              totalDuplicatesResolved > 0
                ? ` · ${totalDuplicatesResolved.toLocaleString("fr-FR")} doublon(s) résolu(s)`
                : ""
            }${
              skippedAlreadyReadCount > 0
                ? ` · ${skippedAlreadyReadCount} déjà traité(s) ignoré(s)`
                : ""
            }${failedFilesCount > 0 ? ` · ${failedFilesCount} erreur(s)` : ""}.`,
            textEn: `Import complete: ${processedFilesCount} file(s) saved, ${totalInsertedOrUpdated.toLocaleString(
              "en-US"
            )} row(s) inserted/updated${
              totalDuplicatesResolved > 0
                ? ` · ${totalDuplicatesResolved.toLocaleString("en-US")} duplicate(s) resolved`
                : ""
            }${
              skippedAlreadyReadCount > 0
                ? ` · ${skippedAlreadyReadCount} already processed skipped`
                : ""
            }${failedFilesCount > 0 ? ` · ${failedFilesCount} error(s)` : ""}.`,
          },
      lastCompletedFileMeta: null,
      lastInsertedDelta: 0,
    };
    emit();
  } finally {
    isImportJobRunning = false;
  }
}
