/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import jsPDF from "jspdf";
import autoTableImport from "jspdf-autotable";
import * as XLSX from "xlsx";
import { convertAmountBetweenCurrencies } from "./emdAudit";

export interface RefundProtectRecord {
  id: string; // deterministic: `${emdNumber}_${coupon}_${pnr}`
  pnr: string;
  pnrCreateDate: string;
  emdNumber: string;
  emdCreateDate: string; // YYYY-MM-DD (DATE D'EMISSION)
  transactionDateTime: string;
  coupon: string;
  description: string;
  currency: string;
  chargeAmount: number;
  sourceFileName: string;
  fileDate: string; // AAAAMMJJ
  passengerName?: string; // customer_full_name from Tkt_document
  issueCity?: string; // oac_city_code from Tkt_document
  channel?: string; // oac_acct_code from Tkt_document
}

export interface TktDocumentInfo {
  primaryDocNbr: string;
  passengerName: string;
  issueCity: string;
  channel: string;
}

export interface RefundProtectFileMeta {
  fileName: string;
  fileDate: string; // AAAAMMJJ
  recordsCount: number;
  importTimestamp: string;
  fileType?: "TKTMSR" | "TKTDOC";
}

export interface RefundProtectShares {
  askySharePct: number; // default 0.40
  refundProtectSharePct: number; // default 0.60
}

const RP_DB_NAME = "kp_refund_protect_db";
const RP_DB_VERSION = 2;
const STORE_RECORDS = "rpt_records";
const STORE_FILES = "imported_files";
const STORE_META = "rp_meta";
const STORE_DOC_INFO = "tkt_doc_info";

const REFUND_PROTECT_RECORDS_STORAGE_KEY = "kp_refund_protect_records_v1";
const REFUND_PROTECT_FILES_STORAGE_KEY = "kp_refund_protect_files_v1";
const REFUND_PROTECT_SHARES_STORAGE_KEY = "kp_refund_protect_shares_v1";
const REFUND_PROTECT_FOLDER_PATH_KEY = "kp_refund_protect_folder_path_v1";
export const REFUND_PROTECT_UPDATED_EVENT = "kp-refund-protect-updated";

let memoryRecordsFallback: RefundProtectRecord[] = [];
let memoryFilesFallback: RefundProtectFileMeta[] = [];
let memoryDocInfoFallback: TktDocumentInfo[] = [];

export function isValidTktMsrFileName(fileName: string): boolean {
  const baseName = (fileName || "").split(/[/\\]/).pop() || "";
  return baseName.toUpperCase().startsWith("TKTMSR_");
}

export function isValidTktDocumentFileName(fileName: string): boolean {
  const baseName = ((fileName || "").split(/[/\\]/).pop() || "").toUpperCase();
  return (
    baseName.startsWith("TKTDOCUMENT_") ||
    baseName.startsWith("TKT_DOCUMENT") ||
    baseName === "TKTDOCUMENT" ||
    baseName.startsWith("TKTDOCUMENT.")
  );
}

export function isSupportedRefundProtectFileName(fileName: string): boolean {
  return isValidTktMsrFileName(fileName) || isValidTktDocumentFileName(fileName);
}

export function extractFileDateFromName(fileName: string): string {
  const baseName = ((fileName || "").split(/[/\\]/).pop() || fileName).toUpperCase().trim();
  const m =
    baseName.match(/(?:TKTMSR|TKTDOCUMENT|TKT_DOCUMENT)[_\-](\d{8})/i) ||
    baseName.match(/(\d{8})/);
  if (m && m[1]) {
    return m[1];
  }
  const now = new Date();
  const y = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${y}${mm}${dd}`;
}

function openRefundProtectDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      reject(new Error("IndexedDB non disponible."));
      return;
    }
    const req = window.indexedDB.open(RP_DB_NAME, RP_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_RECORDS)) {
        const recStore = db.createObjectStore(STORE_RECORDS, { keyPath: "id" });
        recStore.createIndex("emdCreateDate", "emdCreateDate", { unique: false });
        recStore.createIndex("fileDate", "fileDate", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        const fileStore = db.createObjectStore(STORE_FILES, { keyPath: "fileName" });
        fileStore.createIndex("fileDate", "fileDate", { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORE_DOC_INFO)) {
        db.createObjectStore(STORE_DOC_INFO, { keyPath: "primaryDocNbr" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("Erreur ouverture IndexedDB Refund Protect."));
  });
}

export function loadRefundProtectShares(): RefundProtectShares {
  try {
    if (typeof localStorage === "undefined") {
      return { askySharePct: 0.4, refundProtectSharePct: 0.6 };
    }
    const raw = localStorage.getItem(REFUND_PROTECT_SHARES_STORAGE_KEY);
    if (!raw) return { askySharePct: 0.4, refundProtectSharePct: 0.6 };
    const parsed = JSON.parse(raw);
    const asky = typeof parsed.askySharePct === "number" && parsed.askySharePct >= 0 && parsed.askySharePct <= 1
      ? parsed.askySharePct
      : 0.4;
    const ref = Number((1 - asky).toFixed(4));
    return { askySharePct: asky, refundProtectSharePct: ref };
  } catch {
    return { askySharePct: 0.4, refundProtectSharePct: 0.6 };
  }
}

export async function saveRefundProtectShares(askySharePct: number): Promise<RefundProtectShares> {
  const cleanAsky = Number(Math.max(0, Math.min(1, askySharePct)).toFixed(4));
  const cleanRef = Number((1 - cleanAsky).toFixed(4));
  const shares: RefundProtectShares = {
    askySharePct: cleanAsky,
    refundProtectSharePct: cleanRef,
  };
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(REFUND_PROTECT_SHARES_STORAGE_KEY, JSON.stringify(shares));
    }
  } catch {
    // Ignore storage error
  }
  try {
    const db = await openRefundProtectDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, "readwrite");
      tx.objectStore(STORE_META).put({ key: "shares", value: shares });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Non-blocking fallback
  }
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(REFUND_PROTECT_UPDATED_EVENT));
  }
  return shares;
}

export function loadLastFolderPath(): string {
  try {
    if (typeof localStorage === "undefined") return "";
    return localStorage.getItem(REFUND_PROTECT_FOLDER_PATH_KEY) || "";
  } catch {
    return "";
  }
}

export async function saveLastFolderPath(folderPath: string): Promise<void> {
  const clean = (folderPath || "").trim();
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(REFUND_PROTECT_FOLDER_PATH_KEY, clean);
    }
  } catch {
    // Ignore
  }
  try {
    const db = await openRefundProtectDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_META, "readwrite");
      tx.objectStore(STORE_META).put({ key: "lastFolderPath", value: clean });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore
  }
}

export async function saveFolderHandleToDb(
  folderPath: string,
  handle: FileSystemDirectoryHandle
): Promise<void> {
  const key = `dirHandle::${(folderPath || "").trim().toLowerCase()}`;
  try {
    const db = await openRefundProtectDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_META, "readwrite");
      tx.objectStore(STORE_META).put({ key, value: handle });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore if handle not structured-cloneable
  }
}

export async function loadFolderHandleFromDb(
  folderPath: string
): Promise<FileSystemDirectoryHandle | null> {
  const key = `dirHandle::${(folderPath || "").trim().toLowerCase()}`;
  try {
    const db = await openRefundProtectDb();
    return await new Promise<FileSystemDirectoryHandle | null>((resolve) => {
      const tx = db.transaction(STORE_META, "readonly");
      const req = tx.objectStore(STORE_META).get(key);
      req.onsuccess = () => resolve((req.result?.value as FileSystemDirectoryHandle) || null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

function parseLineToRecord(
  line: string,
  baseName: string,
  fileDate: string
): RefundProtectRecord | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  const parts = trimmed.split("|");
  if (parts.length < 17) return null;

  const rfiSubCode = (parts[16] || "").trim().toUpperCase();
  if (rfiSubCode !== "RPT") return null;

  const pnr = (parts[1] || "").trim().toUpperCase();
  const pnrCreateDate = (parts[2] || "").trim();
  const emdNumber = (parts[3] || "").trim();
  const emdCreateDate = (parts[4] || "").trim();
  const transactionDateTime = (parts[5] || "").trim();
  const coupon = (parts[6] || "1").trim();
  const typeDesc = (parts[9] || "REFUND PROTECT").trim();
  const currency = (parts[10] || "XOF").trim().toUpperCase();
  const rawAmount = parseFloat((parts[11] || "0").trim());
  const chargeAmount = Number.isFinite(rawAmount) ? rawAmount : 0;

  if (!emdNumber) return null;

  return {
    id: `${emdNumber}_${coupon}_${pnr}`,
    pnr: pnr || "N/D",
    pnrCreateDate: pnrCreateDate || "—",
    emdNumber,
    emdCreateDate: emdCreateDate || "—",
    transactionDateTime: transactionDateTime || "—",
    coupon: coupon || "1",
    description: typeDesc || "REFUND PROTECT",
    currency: currency || "XOF",
    chargeAmount,
    sourceFileName: baseName,
    fileDate,
  };
}

export function parseTktMsrFile(
  fileName: string,
  content: string
): { records: RefundProtectRecord[]; fileDate: string } {
  const baseName = (fileName || "").split(/[/\\]/).pop() || fileName;
  if (!isValidTktMsrFileName(baseName)) {
    return { records: [], fileDate: "" };
  }

  const fileDate = extractFileDateFromName(baseName);
  const lines = (content || "").split(/\r?\n/);
  const records: RefundProtectRecord[] = [];

  for (const line of lines) {
    const rec = parseLineToRecord(line, baseName, fileDate);
    if (rec) records.push(rec);
  }

  return { records, fileDate };
}

export async function parseTktMsrFileAsync(
  fileName: string,
  content: string,
  onProgress?: (processedLines: number, totalLines: number, foundCount: number) => void
): Promise<{ records: RefundProtectRecord[]; fileDate: string; totalLines: number }> {
  const baseName = (fileName || "").split(/[/\\]/).pop() || fileName;
  if (!isValidTktMsrFileName(baseName)) {
    return { records: [], fileDate: "", totalLines: 0 };
  }

  const fileDate = extractFileDateFromName(baseName);
  const lines = (content || "").split(/\r?\n/);
  const totalLines = lines.length;
  const records: RefundProtectRecord[] = [];
  const chunkSize = Math.max(50, Math.min(400, Math.ceil(totalLines / 8)));

  for (let i = 0; i < totalLines; i++) {
    const rec = parseLineToRecord(lines[i], baseName, fileDate);
    if (rec) records.push(rec);

    if ((i + 1) % chunkSize === 0 || i === totalLines - 1) {
      onProgress?.(i + 1, totalLines, records.length);
      await new Promise<void>((resolve) => window.setTimeout(resolve, 12));
    }
  }

  return { records, fileDate, totalLines };
}

function splitDelimitedLine(line: string, delimiter: "|" | ","): string[] {
  if (delimiter === "|") {
    return line.split("|").map((s) => s.trim().replace(/^"|"$/g, ""));
  }
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export async function parseTktDocumentFileAsync(
  fileName: string,
  content: string,
  onProgress?: (processedLines: number, totalLines: number, foundCount: number) => void,
  targetEmdSet?: Set<string>
): Promise<{ docs: TktDocumentInfo[]; fileDate: string; totalLines: number }> {
  const baseName = (fileName || "").split(/[/\\]/).pop() || fileName;
  if (!isValidTktDocumentFileName(baseName)) {
    return { docs: [], fileDate: "", totalLines: 0 };
  }

  const fileDate = extractFileDateFromName(baseName);
  const lines = (content || "").split(/\r?\n/);
  const totalLines = lines.length;
  const docMap = new Map<string, TktDocumentInfo>();
  const chunkSize = Math.max(100, Math.min(800, Math.ceil(totalLines / 8)));
  const filterByTargetEmds = targetEmdSet !== undefined;

  let delimiter: "|" | "," | null = null;
  let idxPrimaryDoc = 3;
  let idxPassenger = 15;
  let idxIssueCity = 78;
  let idxChannel = 79;
  let headerChecked = false;

  for (let i = 0; i < totalLines; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith("#")) {
      if ((i + 1) % chunkSize === 0 || i === totalLines - 1) {
        onProgress?.(i + 1, totalLines, docMap.size);
        await new Promise<void>((resolve) => window.setTimeout(resolve, 10));
      }
      continue;
    }

    if (!delimiter) {
      delimiter = raw.includes("|") ? "|" : ",";
    }

    const parts = splitDelimitedLine(raw, delimiter);

    if (!headerChecked) {
      headerChecked = true;
      const lowerParts = parts.map((p) => p.toLowerCase().trim());
      const docHeaderIdx = lowerParts.indexOf("primary_doc_nbr");
      if (docHeaderIdx >= 0) {
        idxPrimaryDoc = docHeaderIdx;
        const paxHeaderIdx = lowerParts.findIndex(
          (h) => h === "customer_full_name" || h === "custumer_full_name"
        );
        if (paxHeaderIdx >= 0) idxPassenger = paxHeaderIdx;
        const cityHeaderIdx = lowerParts.indexOf("oac_city_code");
        if (cityHeaderIdx >= 0) idxIssueCity = cityHeaderIdx;
        const chanHeaderIdx = lowerParts.indexOf("oac_acct_code");
        if (chanHeaderIdx >= 0) idxChannel = chanHeaderIdx;
        continue; // Skip header line
      }
    }

    if (parts.length > idxPrimaryDoc) {
      const primaryDocNbr = (parts[idxPrimaryDoc] || "").trim();
      if (primaryDocNbr && (!filterByTargetEmds || targetEmdSet.has(primaryDocNbr))) {
        const passengerName = (parts[idxPassenger] || "").trim();
        const issueCity = (parts[idxIssueCity] || "").trim().toUpperCase();
        const channel = (parts[idxChannel] || "").trim().toUpperCase();
        if (passengerName || issueCity || channel) {
          docMap.set(primaryDocNbr, {
            primaryDocNbr,
            passengerName: passengerName || "—",
            issueCity: issueCity || "—",
            channel: channel || "—",
          });
        }
      }
    }

    if ((i + 1) % chunkSize === 0 || i === totalLines - 1) {
      onProgress?.(i + 1, totalLines, docMap.size);
      await new Promise<void>((resolve) => window.setTimeout(resolve, 10));
    }
  }

  return { docs: Array.from(docMap.values()), fileDate, totalLines };
}

export function enrichRecordsWithTktDocInfo(
  records: RefundProtectRecord[],
  docMap: Map<string, TktDocumentInfo>
): RefundProtectRecord[] {
  if (docMap.size === 0) return records;
  return records.map((r) => {
    const cleanEmd = (r.emdNumber || "").trim();
    const info = docMap.get(cleanEmd);
    if (!info) return r;
    return {
      ...r,
      passengerName: info.passengerName !== "—" ? info.passengerName : r.passengerName || "—",
      issueCity: info.issueCity !== "—" ? info.issueCity : r.issueCity || "—",
      channel: info.channel !== "—" ? info.channel : r.channel || "—",
    };
  });
}

export function loadRefundProtectRecords(): RefundProtectRecord[] {
  try {
    if (typeof localStorage === "undefined") {
      return [...memoryRecordsFallback];
    }
    const raw = localStorage.getItem(REFUND_PROTECT_RECORDS_STORAGE_KEY);
    if (!raw) return [...memoryRecordsFallback];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    memoryRecordsFallback = parsed;
    return parsed;
  } catch {
    return [...memoryRecordsFallback];
  }
}

export function loadRefundProtectFiles(): RefundProtectFileMeta[] {
  try {
    if (typeof localStorage === "undefined") {
      return [...memoryFilesFallback];
    }
    const raw = localStorage.getItem(REFUND_PROTECT_FILES_STORAGE_KEY);
    if (!raw) return [...memoryFilesFallback];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    memoryFilesFallback = parsed;
    return parsed;
  } catch {
    return [...memoryFilesFallback];
  }
}

export async function loadRefundProtectFromDb(): Promise<{
  records: RefundProtectRecord[];
  files: RefundProtectFileMeta[];
  docInfoList: TktDocumentInfo[];
  shares: RefundProtectShares;
  lastFolderPath: string;
}> {
  const fallbackShares = loadRefundProtectShares();
  const fallbackFolder = loadLastFolderPath();
  const legacyRecs = loadRefundProtectRecords();
  const legacyFiles = loadRefundProtectFiles();

  try {
    const db = await openRefundProtectDb();

    const [dbRecords, dbFiles, dbMeta, dbDocInfo] = await Promise.all([
      new Promise<RefundProtectRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_RECORDS, "readonly");
        const req = tx.objectStore(STORE_RECORDS).getAll();
        req.onsuccess = () => resolve((req.result as RefundProtectRecord[]) || []);
        req.onerror = () => reject(req.error);
      }),
      new Promise<RefundProtectFileMeta[]>((resolve, reject) => {
        const tx = db.transaction(STORE_FILES, "readonly");
        const req = tx.objectStore(STORE_FILES).getAll();
        req.onsuccess = () => resolve((req.result as RefundProtectFileMeta[]) || []);
        req.onerror = () => reject(req.error);
      }),
      new Promise<Array<{ key: string; value: unknown }>>((resolve) => {
        const tx = db.transaction(STORE_META, "readonly");
        const req = tx.objectStore(STORE_META).getAll();
        req.onsuccess = () => resolve((req.result as Array<{ key: string; value: unknown }>) || []);
        req.onerror = () => resolve([]);
      }),
      db.objectStoreNames.contains(STORE_DOC_INFO)
        ? new Promise<TktDocumentInfo[]>((resolve) => {
            const tx = db.transaction(STORE_DOC_INFO, "readonly");
            const req = tx.objectStore(STORE_DOC_INFO).getAll();
            req.onsuccess = () => resolve((req.result as TktDocumentInfo[]) || []);
            req.onerror = () => resolve([]);
          })
        : Promise.resolve([] as TktDocumentInfo[]),
    ]);

    db.close();

    let records = dbRecords;
    let files = dbFiles;

    // One-time migration from legacy localStorage if IndexedDB is empty
    if (records.length === 0 && legacyRecs.length > 0) {
      records = legacyRecs;
      files = legacyFiles;
      await saveRefundProtectStorage(records, files, dbDocInfo);
    }

    memoryRecordsFallback = records;
    memoryFilesFallback = files;
    memoryDocInfoFallback = dbDocInfo;

    const sharesMeta = dbMeta.find((m) => m.key === "shares")?.value as RefundProtectShares | undefined;
    const folderMeta = dbMeta.find((m) => m.key === "lastFolderPath")?.value as string | undefined;

    const resolvedShares =
      sharesMeta && typeof sharesMeta.askySharePct === "number"
        ? sharesMeta
        : fallbackShares;

    try {
      localStorage.setItem(REFUND_PROTECT_SHARES_STORAGE_KEY, JSON.stringify(resolvedShares));
      if (folderMeta) {
        localStorage.setItem(REFUND_PROTECT_FOLDER_PATH_KEY, folderMeta);
      }
    } catch {
      // Ignore
    }

    return {
      records: [...records].sort((a, b) => b.emdCreateDate.localeCompare(a.emdCreateDate)),
      files: [...files].sort((a, b) => b.fileDate.localeCompare(a.fileDate)),
      docInfoList: dbDocInfo,
      shares: resolvedShares,
      lastFolderPath: folderMeta || fallbackFolder,
    };
  } catch {
    return {
      records: [...legacyRecs].sort((a, b) => b.emdCreateDate.localeCompare(a.emdCreateDate)),
      files: [...legacyFiles].sort((a, b) => b.fileDate.localeCompare(a.fileDate)),
      docInfoList: [...memoryDocInfoFallback],
      shares: fallbackShares,
      lastFolderPath: fallbackFolder,
    };
  }
}

export async function saveRefundProtectStorage(
  records: RefundProtectRecord[],
  files: RefundProtectFileMeta[],
  docInfoList?: TktDocumentInfo[]
): Promise<void> {
  const validFiles = files.filter((f) => isSupportedRefundProtectFileName(f.fileName));
  memoryRecordsFallback = [...records];
  memoryFilesFallback = [...validFiles];
  if (docInfoList) {
    memoryDocInfoFallback = [...docInfoList];
  }

  try {
    const db = await openRefundProtectDb();
    const storesToOpen = docInfoList && db.objectStoreNames.contains(STORE_DOC_INFO)
      ? [STORE_RECORDS, STORE_FILES, STORE_DOC_INFO]
      : [STORE_RECORDS, STORE_FILES];

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storesToOpen, "readwrite");
      const recStore = tx.objectStore(STORE_RECORDS);
      const fileStore = tx.objectStore(STORE_FILES);
      recStore.clear();
      for (const r of records) {
        recStore.put(r);
      }
      fileStore.clear();
      for (const f of validFiles) {
        fileStore.put(f);
      }
      if (docInfoList && storesToOpen.includes(STORE_DOC_INFO)) {
        const docStore = tx.objectStore(STORE_DOC_INFO);
        docStore.clear();
        for (const d of docInfoList) {
          docStore.put(d);
        }
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    // Fallback to localStorage if IndexedDB fails
  }

  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(REFUND_PROTECT_RECORDS_STORAGE_KEY, JSON.stringify(records));
      localStorage.setItem(REFUND_PROTECT_FILES_STORAGE_KEY, JSON.stringify(validFiles));
    }
  } catch {
    // Ignore quota limits (IndexedDB holds full dataset)
  }

  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(REFUND_PROTECT_UPDATED_EVENT));
  }
}

export async function clearRefundProtectStorage(): Promise<void> {
  memoryRecordsFallback = [];
  memoryFilesFallback = [];
  memoryDocInfoFallback = [];
  try {
    const db = await openRefundProtectDb();
    const stores = db.objectStoreNames.contains(STORE_DOC_INFO)
      ? [STORE_RECORDS, STORE_FILES, STORE_DOC_INFO]
      : [STORE_RECORDS, STORE_FILES];
    await new Promise<void>((resolve) => {
      const tx = db.transaction(stores, "readwrite");
      tx.objectStore(STORE_RECORDS).clear();
      tx.objectStore(STORE_FILES).clear();
      if (stores.includes(STORE_DOC_INFO)) {
        tx.objectStore(STORE_DOC_INFO).clear();
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    });
  } catch {
    // Ignore
  }
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(REFUND_PROTECT_RECORDS_STORAGE_KEY);
      localStorage.removeItem(REFUND_PROTECT_FILES_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(REFUND_PROTECT_UPDATED_EVENT));
  }
}

export interface MissingFileReport {
  fileDate: string; // AAAAMMJJ
  formattedDate: string;
}

export function checkMissingRefundProtectFiles(files: RefundProtectFileMeta[]): {
  sortedFiles: RefundProtectFileMeta[];
  missingFiles: MissingFileReport[];
} {
  const supportedFiles = files.filter((f) => isSupportedRefundProtectFileName(f.fileName));
  const sortedFiles = [...supportedFiles].sort(
    (a, b) => b.fileDate.localeCompare(a.fileDate) || a.fileName.localeCompare(b.fileName)
  );
  const validFiles = supportedFiles.filter((f) => isValidTktMsrFileName(f.fileName));
  if (validFiles.length === 0) {
    return { sortedFiles, missingFiles: [] };
  }

  const fileDateSet = new Set(validFiles.map((f) => f.fileDate));
  const dateStrs = validFiles.map((f) => f.fileDate).filter((d) => /^\d{8}$/.test(d)).sort();
  if (dateStrs.length === 0) {
    return { sortedFiles, missingFiles: [] };
  }

  const minStr = dateStrs[0];
  const maxStr = dateStrs[dateStrs.length - 1];

  const minYear = parseInt(minStr.substring(0, 4), 10);
  const minMonth = parseInt(minStr.substring(4, 6), 10) - 1;
  const minDay = parseInt(minStr.substring(6, 8), 10);

  const maxYear = parseInt(maxStr.substring(0, 4), 10);
  const maxMonth = parseInt(maxStr.substring(4, 6), 10) - 1;
  const maxDay = parseInt(maxStr.substring(6, 8), 10);

  const startDate = new Date(minYear, minMonth, minDay);
  const endDate = new Date(maxYear, maxMonth, maxDay);

  const missingFiles: MissingFileReport[] = [];
  const curr = new Date(startDate);

  while (curr <= endDate) {
    const y = curr.getFullYear();
    const m = String(curr.getMonth() + 1).padStart(2, "0");
    const d = String(curr.getDate()).padStart(2, "0");
    const dateKey = `${y}${m}${d}`;

    if (!fileDateSet.has(dateKey)) {
      missingFiles.push({
        fileDate: dateKey,
        formattedDate: `${d}/${m}/${y}`,
      });
    }

    curr.setDate(curr.getDate() + 1);
  }

  missingFiles.sort((a, b) => b.fileDate.localeCompare(a.fileDate));

  return { sortedFiles, missingFiles };
}

function computeConvertedTotals(
  records: RefundProtectRecord[],
  displayCurrency: string,
  xofRates: Record<string, number>,
  shares: RefundProtectShares
): {
  totalGross: number;
  totalAsky: number;
  totalRefundProtect: number;
  effectiveCurrency: string;
} {
  const distinctCurrencies = Array.from(new Set(records.map((r) => r.currency).filter(Boolean)));
  const singleCurrency = distinctCurrencies.length === 1 ? distinctCurrencies[0] : null;
  const targetCurrency = singleCurrency || displayCurrency || "XOF";

  let totalGross = 0;
  for (const r of records) {
    if (singleCurrency) {
      totalGross += r.chargeAmount;
    } else {
      const converted = convertAmountBetweenCurrencies(r.chargeAmount, r.currency, targetCurrency, xofRates);
      totalGross += converted !== null ? converted : r.chargeAmount;
    }
  }

  return {
    totalGross,
    totalAsky: totalGross * shares.askySharePct,
    totalRefundProtect: totalGross * shares.refundProtectSharePct,
    effectiveCurrency: targetCurrency,
  };
}

export function exportRefundProtectReportToPDF(params: {
  records: RefundProtectRecord[];
  scopeLabel: string;
  currency: string;
  language: "fr" | "en";
  shares: RefundProtectShares;
  xofRates?: Record<string, number>;
}): void {
  const { records, scopeLabel, currency, language, shares, xofRates = {} } = params;
  const isEn = language === "en";

  const doc = new jsPDF("l", "mm", "a4");
  const primaryColor: [number, number, number] = [76, 40, 18];

  // Title Banner
  doc.setFillColor(primaryColor[0], primaryColor[1], primaryColor[2]);
  doc.rect(0, 0, 297, 22, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(
    isEn ? "ASKY AIRLINES - EMD REFUND PROTECT REPORT" : "ASKY AIRLINES - RAPPORT EMD REFUND PROTECT",
    14,
    14
  );

  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  doc.text(`${isEn ? "Period" : "Période"} : ${scopeLabel}`, 283, 14, { align: "right" });

  const { totalGross, totalAsky, totalRefundProtect, effectiveCurrency } = computeConvertedTotals(
    records,
    currency,
    xofRates,
    shares
  );

  doc.setTextColor(50, 50, 50);
  doc.setFontSize(10);
  doc.text(
    `Total EMDs : ${records.length} | ${isEn ? "Amount" : "Montant"} : ${totalGross.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${effectiveCurrency} | ${isEn ? "ASKY Share" : "Part ASKY"} : ${totalAsky.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${effectiveCurrency} | ${isEn ? "Refund Protect Share" : "Part Refund Protect"} : ${totalRefundProtect.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${effectiveCurrency}`,
    14,
    30
  );

  const tableRows: Array<Array<string | number>> = records.map((r) => [
    r.pnr,
    r.emdNumber,
    r.emdCreateDate,
    r.currency,
    r.chargeAmount.toLocaleString("en-US", { maximumFractionDigits: 2 }),
    (r.chargeAmount * shares.askySharePct).toLocaleString("en-US", { maximumFractionDigits: 2 }),
    (r.chargeAmount * shares.refundProtectSharePct).toLocaleString("en-US", { maximumFractionDigits: 2 }),
  ]);

  // Append totals row strictly as the LAST line of the table
  const totalsRowIndex = tableRows.length;
  tableRows.push([
    isEn ? "TOTALS" : "TOTAUX",
    `${records.length} EMD(s)`,
    "",
    effectiveCurrency,
    totalGross.toLocaleString("en-US", { maximumFractionDigits: 2 }),
    totalAsky.toLocaleString("en-US", { maximumFractionDigits: 2 }),
    totalRefundProtect.toLocaleString("en-US", { maximumFractionDigits: 2 }),
  ]);

  autoTableImport(doc, {
    startY: 35,
    head: [[
      "PNR",
      "EMD",
      "DATE D'EMISSION",
      isEn ? "Currency" : "Devise",
      isEn ? "Amount" : "Montant",
      isEn ? "ASKY Share" : "Part ASKY",
      isEn ? "Refund Protect Share" : "Part Refund Protect",
    ]],
    body: tableRows,
    theme: "striped",
    headStyles: {
      fillColor: primaryColor,
      textColor: [247, 186, 66],
      fontSize: 8.5,
      fontStyle: "bold",
    },
    bodyStyles: {
      fontSize: 8,
      textColor: [30, 30, 30],
    },
    alternateRowStyles: {
      fillColor: [250, 247, 242],
    },
    didParseCell: (data) => {
      if (data.section === "body" && data.row.index === totalsRowIndex) {
        data.cell.styles.fillColor = [76, 40, 18];
        data.cell.styles.textColor = [247, 186, 66];
        data.cell.styles.fontStyle = "bold";
        data.cell.styles.fontSize = 8.5;
      }
    },
    margin: { left: 14, right: 14 },
  });

  const fileNamePdf = `ASKY_REFUND_PROTECT_REPORT_${new Date().toISOString().slice(0, 10)}.pdf`;
  doc.save(fileNamePdf);
}

export function exportRefundProtectReportToExcel(params: {
  records: RefundProtectRecord[];
  currency: string;
  language: "fr" | "en";
  shares: RefundProtectShares;
  xofRates?: Record<string, number>;
}): void {
  const { records, currency, language, shares, xofRates = {} } = params;
  const isEn = language === "en";

  const { totalGross, totalAsky, totalRefundProtect, effectiveCurrency } = computeConvertedTotals(
    records,
    currency,
    xofRates,
    shares
  );

  const colCur = isEn ? "Currency" : "Devise";
  const colAmount = isEn ? "Amount" : "Montant";
  const colAsky = isEn ? "ASKY Share" : "Part ASKY";
  const colRefProt = isEn ? "Refund Protect Share" : "Part Refund Protect";

  const rows: Record<string, string | number>[] = records.map((r) => {
    const gross = r.chargeAmount;
    const askyPart = Number((gross * shares.askySharePct).toFixed(2));
    const refPart = Number((gross * shares.refundProtectSharePct).toFixed(2));

    return {
      PNR: r.pnr,
      EMD: r.emdNumber,
      "DATE D'EMISSION": r.emdCreateDate,
      [colCur]: r.currency,
      [colAmount]: gross,
      [colAsky]: askyPart,
      [colRefProt]: refPart,
    };
  });

  // Final totals row at the last line
  rows.push({
    PNR: isEn ? "TOTALS" : "TOTAUX",
    EMD: `${records.length} EMD(s)`,
    "DATE D'EMISSION": "",
    [colCur]: effectiveCurrency,
    [colAmount]: Number(totalGross.toFixed(2)),
    [colAsky]: Number(totalAsky.toFixed(2)),
    [colRefProt]: Number(totalRefundProtect.toFixed(2)),
  });

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet["!cols"] = [
    { wch: 12 },
    { wch: 18 },
    { wch: 16 },
    { wch: 12 },
    { wch: 16 },
    { wch: 16 },
    { wch: 22 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Refund Protect EMDs");

  const fileNameExcel = `ASKY_REFUND_PROTECT_REPORT_${new Date().toISOString().slice(0, 10)}.xlsx`;
  XLSX.writeFile(workbook, fileNameExcel);
}

export interface CurrencySummaryExportItem {
  currency: string;
  count: number;
  gross: number;
  company: number;
  parent: number;
}

export function exportRefundProtectCurrencySummaryToPDF(params: {
  currencyTotals: CurrencySummaryExportItem[];
  records?: RefundProtectRecord[];
  scopeLabel: string;
  displayCurrency: string;
  language: "fr" | "en";
  xofRates?: Record<string, number>;
  shares: RefundProtectShares;
}): void {
  const {
    currencyTotals,
    records = [],
    scopeLabel,
    displayCurrency,
    language,
    xofRates = {},
    shares,
  } = params;
  const isEn = language === "en";

  const doc = new jsPDF("l", "mm", "a4");
  const primaryColor: [number, number, number] = [76, 40, 18];

  doc.setFillColor(primaryColor[0], primaryColor[1], primaryColor[2]);
  doc.rect(0, 0, 297, 22, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(
    isEn
      ? "ASKY AIRLINES - REFUND PROTECT CURRENCY BREAKDOWN"
      : "ASKY AIRLINES - VENTILATION PAR DEVISE REFUND PROTECT",
    14,
    14
  );

  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  doc.text(`${isEn ? "Period" : "Période"} : ${scopeLabel}`, 283, 14, { align: "right" });

  let totalEmds = 0;
  let totalConvertedGross = 0;

  const tableRows: Array<Array<string | number>> = currencyTotals.map((ct) => {
    totalEmds += ct.count;
    const conv = convertAmountBetweenCurrencies(ct.gross, ct.currency, displayCurrency, xofRates);
    const equivGross = conv !== null ? conv : ct.gross;
    totalConvertedGross += equivGross;

    return [
      ct.currency,
      ct.count,
      ct.gross.toLocaleString("en-US", { maximumFractionDigits: 2 }),
      ct.company.toLocaleString("en-US", { maximumFractionDigits: 2 }),
      ct.parent.toLocaleString("en-US", { maximumFractionDigits: 2 }),
      `${equivGross.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${displayCurrency}`,
    ];
  });

  const totalConvertedAsky = totalConvertedGross * shares.askySharePct;
  const totalConvertedRef = totalConvertedGross * shares.refundProtectSharePct;

  const totalsRowIndex = tableRows.length;
  tableRows.push([
    isEn ? "TOTALS" : "TOTAUX",
    totalEmds,
    `${totalConvertedGross.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${displayCurrency}`,
    `${totalConvertedAsky.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${displayCurrency}`,
    `${totalConvertedRef.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${displayCurrency}`,
    `${totalConvertedGross.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${displayCurrency}`,
  ]);

  autoTableImport(doc, {
    startY: 30,
    head: [[
      isEn ? "Currency" : "Devise",
      isEn ? "EMDs Count" : "Nombre d'EMDs",
      isEn ? "Total Amount" : "Montant Total",
      isEn ? "ASKY Share" : "Part ASKY",
      isEn ? "Refund Protect Share" : "Part Refund Protect",
      `${isEn ? "Equiv." : "Équiv."} ${displayCurrency}`,
    ]],
    body: tableRows,
    theme: "striped",
    headStyles: {
      fillColor: primaryColor,
      textColor: [247, 186, 66],
      fontSize: 9,
      fontStyle: "bold",
    },
    bodyStyles: {
      fontSize: 8.5,
      textColor: [30, 30, 30],
    },
    alternateRowStyles: {
      fillColor: [250, 247, 242],
    },
    didParseCell: (data) => {
      if (data.section === "body" && data.row.index === totalsRowIndex) {
        data.cell.styles.fillColor = [76, 40, 18];
        data.cell.styles.textColor = [247, 186, 66];
        data.cell.styles.fontStyle = "bold";
        data.cell.styles.fontSize = 9;
      }
    },
    margin: { left: 14, right: 14 },
  });

  // Grouped EMD details by currency
  if (records.length > 0) {
    const groupedMap = new Map<string, RefundProtectRecord[]>();
    for (const r of records) {
      const cur = (r.currency || "XOF").toUpperCase();
      const arr = groupedMap.get(cur) || [];
      arr.push(r);
      groupedMap.set(cur, arr);
    }

    const orderedCurrencies = [
      ...currencyTotals.map((ct) => ct.currency.toUpperCase()),
      ...Array.from(groupedMap.keys()).filter(
        (cur) => !currencyTotals.some((ct) => ct.currency.toUpperCase() === cur)
      ),
    ];

    for (const cur of orderedCurrencies) {
      const groupRecs = groupedMap.get(cur);
      if (!groupRecs || groupRecs.length === 0) continue;

      const sortedGroup = [...groupRecs].sort((a, b) =>
        b.emdCreateDate.localeCompare(a.emdCreateDate) || a.emdNumber.localeCompare(b.emdNumber)
      );

      let curGross = 0;
      const detailRows: Array<Array<string | number>> = sortedGroup.map((r) => {
        curGross += r.chargeAmount;
        return [
          r.pnr,
          r.emdNumber,
          r.emdCreateDate,
          r.currency,
          r.chargeAmount.toLocaleString("en-US", { maximumFractionDigits: 2 }),
          (r.chargeAmount * shares.askySharePct).toLocaleString("en-US", { maximumFractionDigits: 2 }),
          (r.chargeAmount * shares.refundProtectSharePct).toLocaleString("en-US", { maximumFractionDigits: 2 }),
        ];
      });

      const curAsky = curGross * shares.askySharePct;
      const curRef = curGross * shares.refundProtectSharePct;
      const subtotalIdx = detailRows.length;
      detailRows.push([
        `${isEn ? "SUBTOTAL" : "SOUS-TOTAL"} ${cur}`,
        `${sortedGroup.length} EMD(s)`,
        "",
        cur,
        curGross.toLocaleString("en-US", { maximumFractionDigits: 2 }),
        curAsky.toLocaleString("en-US", { maximumFractionDigits: 2 }),
        curRef.toLocaleString("en-US", { maximumFractionDigits: 2 }),
      ]);

      const lastY =
        (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 30;
      let nextY = lastY + 10;
      if (nextY > 170) {
        doc.addPage();
        nextY = 18;
      }

      doc.setTextColor(76, 40, 18);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10.5);
      doc.text(
        `${isEn ? "Currency Details" : "Détails Devise"} : ${cur} (${sortedGroup.length} EMD)`,
        14,
        nextY
      );

      autoTableImport(doc, {
        startY: nextY + 3,
        head: [[
          "PNR",
          "EMD",
          "DATE D'EMISSION",
          isEn ? "Currency" : "Devise",
          isEn ? "Amount" : "Montant",
          isEn ? "ASKY Share" : "Part ASKY",
          isEn ? "Refund Protect Share" : "Part Refund Protect",
        ]],
        body: detailRows,
        theme: "striped",
        headStyles: {
          fillColor: primaryColor,
          textColor: [247, 186, 66],
          fontSize: 8.5,
          fontStyle: "bold",
        },
        bodyStyles: {
          fontSize: 8,
          textColor: [30, 30, 30],
        },
        alternateRowStyles: {
          fillColor: [250, 247, 242],
        },
        didParseCell: (data) => {
          if (data.section === "body" && data.row.index === subtotalIdx) {
            data.cell.styles.fillColor = [76, 40, 18];
            data.cell.styles.textColor = [247, 186, 66];
            data.cell.styles.fontStyle = "bold";
            data.cell.styles.fontSize = 8.5;
          }
        },
        margin: { left: 14, right: 14 },
      });
    }
  }

  doc.save(`ASKY_REFUND_PROTECT_DEVISES_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportRefundProtectCurrencySummaryToExcel(params: {
  currencyTotals: CurrencySummaryExportItem[];
  records?: RefundProtectRecord[];
  displayCurrency: string;
  language: "fr" | "en";
  xofRates?: Record<string, number>;
  shares: RefundProtectShares;
}): void {
  const {
    currencyTotals,
    records = [],
    displayCurrency,
    language,
    xofRates = {},
    shares,
  } = params;
  const isEn = language === "en";

  const colCur = isEn ? "Currency" : "Devise";
  const colCount = isEn ? "EMDs Count" : "Nombre d'EMDs";
  const colTotal = isEn ? "Total Amount" : "Montant Total";
  const colAsky = isEn ? "ASKY Share" : "Part ASKY";
  const colRefProt = isEn ? "Refund Protect Share" : "Part Refund Protect";
  const colEquiv = `${isEn ? "Equiv." : "Équiv."} (${displayCurrency})`;

  let totalEmds = 0;
  let totalConvertedGross = 0;

  const summaryRows: Record<string, string | number>[] = currencyTotals.map((ct) => {
    totalEmds += ct.count;
    const conv = convertAmountBetweenCurrencies(ct.gross, ct.currency, displayCurrency, xofRates);
    const equivGross = conv !== null ? conv : ct.gross;
    totalConvertedGross += equivGross;

    return {
      [colCur]: ct.currency,
      [colCount]: ct.count,
      [colTotal]: Number(ct.gross.toFixed(2)),
      [colAsky]: Number(ct.company.toFixed(2)),
      [colRefProt]: Number(ct.parent.toFixed(2)),
      [colEquiv]: Number(equivGross.toFixed(2)),
    };
  });

  summaryRows.push({
    [colCur]: `${isEn ? "TOTALS" : "TOTAUX"} (${displayCurrency})`,
    [colCount]: totalEmds,
    [colTotal]: Number(totalConvertedGross.toFixed(2)),
    [colAsky]: Number((totalConvertedGross * shares.askySharePct).toFixed(2)),
    [colRefProt]: Number((totalConvertedGross * shares.refundProtectSharePct).toFixed(2)),
    [colEquiv]: Number(totalConvertedGross.toFixed(2)),
  });

  const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
  summarySheet["!cols"] = [
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 22 },
    { wch: 20 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    summarySheet,
    isEn ? "Currency Breakdown" : "Ventilation Devises"
  );

  // Sheet 2: Detailed EMDs grouped by currency
  if (records.length > 0) {
    const colAmount = isEn ? "Amount" : "Montant";
    const groupedMap = new Map<string, RefundProtectRecord[]>();
    for (const r of records) {
      const cur = (r.currency || "XOF").toUpperCase();
      const arr = groupedMap.get(cur) || [];
      arr.push(r);
      groupedMap.set(cur, arr);
    }

    const orderedCurrencies = [
      ...currencyTotals.map((ct) => ct.currency.toUpperCase()),
      ...Array.from(groupedMap.keys()).filter(
        (cur) => !currencyTotals.some((ct) => ct.currency.toUpperCase() === cur)
      ),
    ];

    const detailRows: Record<string, string | number>[] = [];

    orderedCurrencies.forEach((cur, groupIdx) => {
      const groupRecs = groupedMap.get(cur);
      if (!groupRecs || groupRecs.length === 0) return;

      if (groupIdx > 0) {
        detailRows.push({
          PNR: "",
          EMD: "",
          "DATE D'EMISSION": "",
          [colCur]: "",
          [colAmount]: "",
          [colAsky]: "",
          [colRefProt]: "",
        });
      }

      const sortedGroup = [...groupRecs].sort((a, b) =>
        b.emdCreateDate.localeCompare(a.emdCreateDate) || a.emdNumber.localeCompare(b.emdNumber)
      );

      let curGross = 0;
      for (const r of sortedGroup) {
        curGross += r.chargeAmount;
        detailRows.push({
          PNR: r.pnr,
          EMD: r.emdNumber,
          "DATE D'EMISSION": r.emdCreateDate,
          [colCur]: r.currency,
          [colAmount]: Number(r.chargeAmount.toFixed(2)),
          [colAsky]: Number((r.chargeAmount * shares.askySharePct).toFixed(2)),
          [colRefProt]: Number((r.chargeAmount * shares.refundProtectSharePct).toFixed(2)),
        });
      }

      detailRows.push({
        PNR: `${isEn ? "SUBTOTAL" : "SOUS-TOTAL"} ${cur}`,
        EMD: `${sortedGroup.length} EMD(s)`,
        "DATE D'EMISSION": "",
        [colCur]: cur,
        [colAmount]: Number(curGross.toFixed(2)),
        [colAsky]: Number((curGross * shares.askySharePct).toFixed(2)),
        [colRefProt]: Number((curGross * shares.refundProtectSharePct).toFixed(2)),
      });
    });

    detailRows.push({
      PNR: "",
      EMD: "",
      "DATE D'EMISSION": "",
      [colCur]: "",
      [colAmount]: "",
      [colAsky]: "",
      [colRefProt]: "",
    });
    detailRows.push({
      PNR: isEn ? "TOTALS" : "TOTAUX",
      EMD: `${records.length} EMD(s)`,
      "DATE D'EMISSION": "",
      [colCur]: displayCurrency,
      [colAmount]: Number(totalConvertedGross.toFixed(2)),
      [colAsky]: Number((totalConvertedGross * shares.askySharePct).toFixed(2)),
      [colRefProt]: Number((totalConvertedGross * shares.refundProtectSharePct).toFixed(2)),
    });

    const detailsSheet = XLSX.utils.json_to_sheet(detailRows);
    detailsSheet["!cols"] = [
      { wch: 18 },
      { wch: 18 },
      { wch: 16 },
      { wch: 12 },
      { wch: 16 },
      { wch: 16 },
      { wch: 22 },
    ];
    XLSX.utils.book_append_sheet(
      workbook,
      detailsSheet,
      isEn ? "Details by Currency" : "Détails par Devise"
    );
  }

  XLSX.writeFile(workbook, `ASKY_REFUND_PROTECT_DEVISES_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

