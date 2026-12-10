/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { TktDocumentRow } from "../types";

export const TKT_DOCUMENT_COLUMNS: ReadonlyArray<keyof TktDocumentRow> = [
  "record_indicator",
  "pnr_locator_id",
  "pnr_create_date",
  "primary_doc_nbr",
  "vcr_create_date",
  "transaction_date_time",
  "airline_accounting_code",
  "end_doc_nbr",
  "vendor_name",
  "point_of_tkt_issuance",
  "validating_vendor_code",
  "validating_vendor_nbr",
  "pnr_purge_date",
  "crs_pnr_locator",
  "doc_issue_date",
  "customer_full_name",
  "agent_country_code",
  "intl_doc_sale_code",
  "tour_code",
  "agent_sine",
  "owning_city_code",
  "aaa_city_code",
  "doc_issue_aaa_iata_nbr",
  "home_city_code",
  "restrictions",
  "curr_conver_rate",
  "bank_sell_rate",
  "bank_buy_rate",
  "intl_clear_house_rate",
  "exchg_tkt_amt",
  "settlement_auth_code",
  "base_fare_curr_code",
  "base_fare_amt",
  "total_fare_curr_code",
  "total_doc_amt",
  "equiv_base_fare_curr_code",
  "equiv_base_fare_amt",
  "data_ind",
  "fare_calc",
  "fare_calc_type",
  "original_issue_date",
  "original_issue_city",
  "original_iata_nbr",
  "original_fop",
  "original_tkt_nbr",
  "exchg_fop",
  "addl_exchg_tkt_data",
  "exchg_coupon",
  "auto_price_code",
  "doc_type_code",
  "doc_status_code",
  "passenger_type",
  "source_system_id",
  "oac_station_nbr",
  "refundable_ind",
  "commissionable_ind",
  "interline_ind",
  "emd_rfi_code",
  "emd_type",
  "tax_ex_ind",
  "consumed_at_issue_ind",
  "electronic_document_ind",
  "manual_document_ind",
  "voucher_refund_ind",
  "rfi_code",
  "rfi_txt",
  "pta_svc_charge_curr_code",
  "pta_svc_charge_amt",
  "pta_add_funds_desc",
  "pta_add_funds_curr_code",
  "pta_add_funds_amt",
  "exchg_change_fee_curr_code",
  "exchg_change_fee_amt",
  "other_fee_curr_code",
  "other_fee_amt",
  "add_collect_curr_code",
  "add_collect_amt",
  "oac_default_partition_code",
  "oac_city_code",
  "oac_acct_code",
  "non_ref_fee_curr_code",
  "non_ref_fee_amt",
  "ob_fee_desc_text",
  "ob_fee_pricing_code",
  "ob_fee_waiver_code",
  "ob_fee_total_curr_code",
  "ob_fee_total",
  "ob_fee_total_usd",
  "priced_passenger_type",
  "owner_curr_code",
  "base_fare_owner_amt",
  "base_fare_amt_usd",
  "total_doc_owner_amt",
  "total_doc_amt_usd",
];

export interface TktDocumentFileMeta {
  fileName: string;
  fileDate: string; // YYYYMMDD
  recordsCount: number; // Deduplicated rows imported from this file
  rawRowsCount?: number;
  duplicatesMergedCount?: number;
  importTimestamp: string;
  fileType: "TKTDOC";
}

export const TKT_DOCUMENTS_DB_NAME = "kp_tkt_documents_db";
export const TKT_DOCUMENTS_DB_VERSION = 2;
export const TKT_DOCUMENTS_STORE = "TktDocuments";
export const TKT_DOCUMENT_FILES_STORE = "tkt_doc_files";
export const TKT_DOCUMENT_META_STORE = "tkt_doc_meta";
export const TKT_DOCUMENT_RPT_STORE = "tkt_doc_rpt";
export const TKT_DOCUMENTS_UPDATED_EVENT = "kp-tkt-documents-updated";
const TKT_DOCS_FOLDER_PATH_KEY = "kp_tkt_documents_folder_path_v1";

// In-memory fallback (for SSR / Node test environments or restricted IndexedDB)
const memoryRowsMap = new Map<string, TktDocumentRow>();
const memoryFilesMap = new Map<string, TktDocumentFileMeta>();

const MONTHS_MAP: Record<string, string> = {
  JAN: "01",
  FEB: "02",
  MAR: "03",
  APR: "04",
  MAY: "05",
  JUN: "06",
  JUL: "07",
  AUG: "08",
  SEP: "09",
  OCT: "10",
  NOV: "11",
  DEC: "12",
};

export function isValidTktDocumentFileName(fileName: string): boolean {
  const baseName = ((fileName || "").split(/[/\\]/).pop() || "").toUpperCase();
  return (
    baseName.startsWith("TKTDOCUMENT_") ||
    baseName.startsWith("TKT_DOCUMENT") ||
    baseName === "TKTDOCUMENT" ||
    baseName.startsWith("TKTDOCUMENT.") ||
    baseName.startsWith("TKT_DOC")
  );
}

export function extractStrictTktDocumentDate(raw?: string): string {
  const s = ((raw || "").split(/[/\\]/).pop() || raw || "").toUpperCase().trim();
  const m =
    s.match(/(?:TKTDOCUMENT|TKT_DOCUMENT|TKT_DOC)[_\-](\d{8})/i) ||
    s.match(/^(\d{8})$/) ||
    s.match(/(\d{8})/);
  if (!m || !m[1]) return "";
  const cand = m[1];
  const yr = parseInt(cand.slice(0, 4), 10);
  const mo = parseInt(cand.slice(4, 6), 10);
  const dy = parseInt(cand.slice(6, 8), 10);
  if (yr < 2000 || yr > 2099 || mo < 1 || mo > 12 || dy < 1 || dy > 31) {
    return "";
  }
  const dt = new Date(yr, mo - 1, dy);
  if (
    dt.getFullYear() !== yr ||
    dt.getMonth() !== mo - 1 ||
    dt.getDate() !== dy
  ) {
    return "";
  }
  return cand;
}

export function extractTktDocumentFileDate(fileName: string): string {
  const strict = extractStrictTktDocumentDate(fileName);
  if (strict) return strict;
  const now = new Date();
  const y = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${y}${mm}${dd}`;
}

export function normalizeTktDocumentFileMeta(raw: unknown): TktDocumentFileMeta | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const fileName = typeof obj.fileName === "string" ? obj.fileName.trim() : "";
  if (!fileName) return null;
  const rawDate = typeof obj.fileDate === "string" ? obj.fileDate.trim() : "";
  const fileDate =
    extractStrictTktDocumentDate(rawDate) ||
    extractStrictTktDocumentDate(fileName) ||
    rawDate;
  const recordsCountNum = Number(obj.recordsCount);
  const rawRowsNum = Number(obj.rawRowsCount);
  const dupsNum = Number(obj.duplicatesMergedCount);
  return {
    fileName,
    fileDate,
    recordsCount: Number.isFinite(recordsCountNum) && recordsCountNum >= 0 ? recordsCountNum : 0,
    ...(Number.isFinite(rawRowsNum) && rawRowsNum >= 0 ? { rawRowsCount: rawRowsNum } : {}),
    ...(Number.isFinite(dupsNum) && dupsNum >= 0 ? { duplicatesMergedCount: dupsNum } : {}),
    importTimestamp: typeof obj.importTimestamp === "string" ? obj.importTimestamp : "",
    fileType: "TKTDOC",
  };
}

export interface MissingTktDocFileReport {
  fileDate: string; // YYYYMMDD
  formattedDate: string; // DD/MM/YYYY
  expectedFileName: string;
}

export interface TktDocDateGap {
  fromDate: string; // YYYYMMDD
  toDate: string; // YYYYMMDD
  fromFormatted: string;
  toFormatted: string;
  missingCount: number;
}

function formatYyyymmddToDisplay(yyyymmdd: string): string {
  if (!/^\d{8}$/.test(yyyymmdd)) return yyyymmdd;
  return `${yyyymmdd.slice(6, 8)}/${yyyymmdd.slice(4, 6)}/${yyyymmdd.slice(0, 4)}`;
}

export function checkMissingTktDocumentFiles(files: TktDocumentFileMeta[]): {
  sortedFiles: TktDocumentFileMeta[];
  missingFiles: MissingTktDocFileReport[];
  dateGaps: TktDocDateGap[];
  minDateFormatted: string;
  maxDateFormatted: string;
} {
  const normalizedFiles = files
    .map((f) => normalizeTktDocumentFileMeta(f))
    .filter((f): f is TktDocumentFileMeta => Boolean(f));

  const sortedFiles = [...normalizedFiles].sort(
    (a, b) =>
      (b.fileDate || "").localeCompare(a.fileDate || "") ||
      (a.fileName || "").localeCompare(b.fileName || "")
  );

  const validDatesSet = new Set<string>();
  for (const f of sortedFiles) {
    const valid =
      extractStrictTktDocumentDate(f.fileDate) ||
      extractStrictTktDocumentDate(f.fileName);
    if (valid) validDatesSet.add(valid);
  }

  const sortedDatesAsc = Array.from(validDatesSet).sort();
  if (sortedDatesAsc.length === 0) {
    return {
      sortedFiles,
      missingFiles: [],
      dateGaps: [],
      minDateFormatted: "",
      maxDateFormatted: "",
    };
  }

  const minStr = sortedDatesAsc[0];
  const maxStr = sortedDatesAsc[sortedDatesAsc.length - 1];

  const startDate = new Date(
    parseInt(minStr.slice(0, 4), 10),
    parseInt(minStr.slice(4, 6), 10) - 1,
    parseInt(minStr.slice(6, 8), 10)
  );
  const endDate = new Date(
    parseInt(maxStr.slice(0, 4), 10),
    parseInt(maxStr.slice(4, 6), 10) - 1,
    parseInt(maxStr.slice(6, 8), 10)
  );

  const missingFiles: MissingTktDocFileReport[] = [];
  const curr = new Date(startDate);
  let guard = 0;

  while (curr <= endDate && guard < 3660) {
    guard++;
    const y = curr.getFullYear();
    const m = String(curr.getMonth() + 1).padStart(2, "0");
    const d = String(curr.getDate()).padStart(2, "0");
    const dateKey = `${y}${m}${d}`;

    if (!validDatesSet.has(dateKey)) {
      missingFiles.push({
        fileDate: dateKey,
        formattedDate: `${d}/${m}/${y}`,
        expectedFileName: `Tkt_document_${dateKey}.dat`,
      });
    }

    curr.setDate(curr.getDate() + 1);
  }

  // Detect explicit date jumps between consecutive imported file dates
  const dateGaps: TktDocDateGap[] = [];
  for (let i = 1; i < sortedDatesAsc.length; i++) {
    const prevStr = sortedDatesAsc[i - 1];
    const nextStr = sortedDatesAsc[i];
    const prevDt = new Date(
      parseInt(prevStr.slice(0, 4), 10),
      parseInt(prevStr.slice(4, 6), 10) - 1,
      parseInt(prevStr.slice(6, 8), 10)
    );
    const nextDt = new Date(
      parseInt(nextStr.slice(0, 4), 10),
      parseInt(nextStr.slice(4, 6), 10) - 1,
      parseInt(nextStr.slice(6, 8), 10)
    );
    const diffDays = Math.round((nextDt.getTime() - prevDt.getTime()) / 86_400_000);
    if (diffDays > 1) {
      dateGaps.push({
        fromDate: prevStr,
        toDate: nextStr,
        fromFormatted: formatYyyymmddToDisplay(prevStr),
        toFormatted: formatYyyymmddToDisplay(nextStr),
        missingCount: diffDays - 1,
      });
    }
  }

  missingFiles.sort((a, b) => b.fileDate.localeCompare(a.fileDate));
  dateGaps.sort((a, b) => b.toDate.localeCompare(a.toDate));

  return {
    sortedFiles,
    missingFiles,
    dateGaps,
    minDateFormatted: formatYyyymmddToDisplay(minStr),
    maxDateFormatted: formatYyyymmddToDisplay(maxStr),
  };
}

export function normalizePrimaryDocNbr(raw?: string): string {
  return (raw || "")
    .trim()
    .toUpperCase()
    .replace(/^WEMD\*/, "")
    .replace(/^EMD-/, "")
    .replace(/[\s\-]/g, "");
}

export function makeCompositeTktDocKey(
  primaryDocNbr: string,
  vcrCreateDate: string
): string {
  return `${normalizePrimaryDocNbr(primaryDocNbr)}\u0000${(vcrCreateDate || "").trim()}`;
}

/**
 * Converts a Sabre timestamp/date string into a sortable canonical key YYYYMMDDHHMMSSffffff.
 * Supports:
 * - YYYY-MM-DD HH:MM:SS(.ffffff)
 * - YYYY-MM-DD-HH.MM.SS.ffffff
 * - YYYYMMDDHHMMSS
 * - YYYY-MM-DD / YYYYMMDD
 * - DD/MM/YYYY HH:MM:SS
 * - DDMMMYY HH:MM:SS / DDMMMYY
 */
export function toComparableDateTimeKey(raw?: string): string {
  const s = (raw || "").trim().toUpperCase();
  if (!s) return "";

  // ISO or Sabre dash/space timestamp: YYYY-MM-DD[T| |-]HH[:.]MM[:.]SS([.,]frac)?
  const isoMatch = s.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[\sT\-_]+(\d{1,2})[:.](\d{1,2})(?:[:.](\d{1,2}))?(?:[.,](\d+))?)?/
  );
  if (isoMatch) {
    const yr = isoMatch[1];
    const mo = isoMatch[2].padStart(2, "0");
    const dy = isoMatch[3].padStart(2, "0");
    const hh = (isoMatch[4] || "00").padStart(2, "0");
    const mm = (isoMatch[5] || "00").padStart(2, "0");
    const ss = (isoMatch[6] || "00").padStart(2, "0");
    const frac = (isoMatch[7] || "000000").padEnd(6, "0").slice(0, 6);
    return `${yr}${mo}${dy}${hh}${mm}${ss}${frac}`;
  }

  // DD/MM/YYYY HH:MM:SS
  const dmyMatch = s.match(
    /^(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})(?:[\sT]+(\d{1,2})[:.](\d{1,2})(?:[:.](\d{1,2}))?)?/
  );
  if (dmyMatch) {
    const dy = dmyMatch[1].padStart(2, "0");
    const mo = dmyMatch[2].padStart(2, "0");
    const yr = dmyMatch[3];
    const hh = (dmyMatch[4] || "00").padStart(2, "0");
    const mm = (dmyMatch[5] || "00").padStart(2, "0");
    const ss = (dmyMatch[6] || "00").padStart(2, "0");
    return `${yr}${mo}${dy}${hh}${mm}${ss}000000`;
  }

  // DDMMMYY or DDMMMYYYY with optional time
  const sabreMatch = s.match(
    /^(\d{1,2})([A-Z]{3})(\d{2,4})?(?:[\sT]+(\d{1,2}):?(\d{2})(?::?(\d{2}))?)?/
  );
  if (sabreMatch && MONTHS_MAP[sabreMatch[2]]) {
    const dy = sabreMatch[1].padStart(2, "0");
    const mo = MONTHS_MAP[sabreMatch[2]];
    const yrRaw = sabreMatch[3] || "26";
    const yr = yrRaw.length === 2 ? `20${yrRaw}` : yrRaw;
    const hh = (sabreMatch[4] || "00").padStart(2, "0");
    const mm = (sabreMatch[5] || "00").padStart(2, "0");
    const ss = (sabreMatch[6] || "00").padStart(2, "0");
    return `${yr}${mo}${dy}${hh}${mm}${ss}000000`;
  }

  // Compact digits YYYYMMDD[HHMMSS...]
  const digits = s.replace(/\D/g, "");
  if (digits.length >= 8) {
    return digits.padEnd(20, "0").slice(0, 20);
  }

  return s;
}

function isStandardIsoTimestamp(s: string): boolean {
  // Fast check for "YYYY-MM-DD" or "YYYY-MM-DD HH:MM:SS(.ffffff)"
  const len = s.length;
  if (len < 10) return false;
  if (
    s.charCodeAt(4) !== 45 ||
    s.charCodeAt(7) !== 45
  ) {
    return false;
  }
  const c0 = s.charCodeAt(0);
  if (c0 < 48 || c0 > 57) return false;
  if (len === 10) return true;
  const sep = s.charCodeAt(10);
  return (sep === 32 || sep === 84) && len >= 19 && s.charCodeAt(13) === 58 && s.charCodeAt(16) === 58;
}

/**
 * Returns > 0 if `a` is strictly more recent than `b`, < 0 if older, 0 if equal.
 */
export function compareTransactionDateTime(a?: string, b?: string): number {
  const ta = (a || "").trim();
  const tb = (b || "").trim();
  if (ta === tb) return 0;
  if (!ta) return -1;
  if (!tb) return 1;
  if (ta.length === tb.length && isStandardIsoTimestamp(ta) && isStandardIsoTimestamp(tb)) {
    return ta > tb ? 1 : -1;
  }
  const ka = toComparableDateTimeKey(ta);
  const kb = toComparableDateTimeKey(tb);
  if (ka === kb) return 0;
  return ka > kb ? 1 : -1;
}

/**
 * Deduplicates rows by composite (primary_doc_nbr, vcr_create_date),
 * always keeping the row whose transaction_date_time is the most recent.
 */
export function deduplicateTktDocumentRows(
  rows: TktDocumentRow[]
): { deduplicated: TktDocumentRow[]; duplicatesMergedCount: number } {
  const map = new Map<string, TktDocumentRow>();
  let duplicatesMergedCount = 0;

  for (const row of rows) {
    const docNbr = normalizePrimaryDocNbr(row.primary_doc_nbr);
    if (!docNbr) continue;
    const vcrDate = (row.vcr_create_date || "").trim();
    const normalizedRow: TktDocumentRow =
      docNbr === row.primary_doc_nbr && vcrDate === row.vcr_create_date
        ? row
        : { ...row, primary_doc_nbr: docNbr, vcr_create_date: vcrDate };

    const key = makeCompositeTktDocKey(docNbr, vcrDate);
    const existing = map.get(key);
    if (!existing) {
      map.set(key, normalizedRow);
    } else {
      duplicatesMergedCount++;
      if (
        compareTransactionDateTime(
          normalizedRow.transaction_date_time,
          existing.transaction_date_time
        ) >= 0
      ) {
        map.set(key, normalizedRow);
      }
    }
  }

  return {
    deduplicated: Array.from(map.values()),
    duplicatesMergedCount,
  };
}

/**
 * Resolves a Map keyed by primary_doc_nbr from a list of TktDocumentRow,
 * picking the most recent vcr_create_date (and transaction_date_time tie-breaker) per primary_doc_nbr.
 */
export function buildTktDocumentByPrimaryNbrMap(
  rows: TktDocumentRow[]
): Map<string, TktDocumentRow> {
  const byDoc = new Map<string, TktDocumentRow>();
  for (const row of rows) {
    const docNbr = normalizePrimaryDocNbr(row.primary_doc_nbr);
    if (!docNbr) continue;
    const existing = byDoc.get(docNbr);
    if (!existing) {
      byDoc.set(docNbr, row);
      continue;
    }
    const vcrCmp = compareTransactionDateTime(
      row.vcr_create_date,
      existing.vcr_create_date
    );
    if (
      vcrCmp > 0 ||
      (vcrCmp === 0 &&
        compareTransactionDateTime(
          row.transaction_date_time,
          existing.transaction_date_time
        ) >= 0)
    ) {
      byDoc.set(docNbr, row);
    }
  }
  return byDoc;
}

function splitDelimitedLine(line: string, delimiter: "|" | "," | "\t"): string[] {
  if (delimiter === "|" || delimiter === "\t") {
    return line.split(delimiter).map((s) => s.trim().replace(/^"|"$/g, ""));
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

function createEmptyTktDocumentRow(): TktDocumentRow {
  return {
    record_indicator: "",
    pnr_locator_id: "",
    pnr_create_date: "",
    primary_doc_nbr: "",
    vcr_create_date: "",
    transaction_date_time: "",
    airline_accounting_code: "",
    end_doc_nbr: "",
    vendor_name: "",
    point_of_tkt_issuance: "",
    validating_vendor_code: "",
    validating_vendor_nbr: "",
    pnr_purge_date: "",
    crs_pnr_locator: "",
    doc_issue_date: "",
    customer_full_name: "",
    agent_country_code: "",
    intl_doc_sale_code: "",
    tour_code: "",
    agent_sine: "",
    owning_city_code: "",
    aaa_city_code: "",
    doc_issue_aaa_iata_nbr: "",
    home_city_code: "",
    restrictions: "",
    curr_conver_rate: "",
    bank_sell_rate: "",
    bank_buy_rate: "",
    intl_clear_house_rate: "",
    exchg_tkt_amt: "",
    settlement_auth_code: "",
    base_fare_curr_code: "",
    base_fare_amt: "",
    total_fare_curr_code: "",
    total_doc_amt: "",
    equiv_base_fare_curr_code: "",
    equiv_base_fare_amt: "",
    data_ind: "",
    fare_calc: "",
    fare_calc_type: "",
    original_issue_date: "",
    original_issue_city: "",
    original_iata_nbr: "",
    original_fop: "",
    original_tkt_nbr: "",
    exchg_fop: "",
    addl_exchg_tkt_data: "",
    exchg_coupon: "",
    auto_price_code: "",
    doc_type_code: "",
    doc_status_code: "",
    passenger_type: "",
    source_system_id: "",
    oac_station_nbr: "",
    refundable_ind: "",
    commissionable_ind: "",
    interline_ind: "",
    emd_rfi_code: "",
    emd_type: "",
    tax_ex_ind: "",
    consumed_at_issue_ind: "",
    electronic_document_ind: "",
    manual_document_ind: "",
    voucher_refund_ind: "",
    rfi_code: "",
    rfi_txt: "",
    pta_svc_charge_curr_code: "",
    pta_svc_charge_amt: "",
    pta_add_funds_desc: "",
    pta_add_funds_curr_code: "",
    pta_add_funds_amt: "",
    exchg_change_fee_curr_code: "",
    exchg_change_fee_amt: "",
    other_fee_curr_code: "",
    other_fee_amt: "",
    add_collect_curr_code: "",
    add_collect_amt: "",
    oac_default_partition_code: "",
    oac_city_code: "",
    oac_acct_code: "",
    non_ref_fee_curr_code: "",
    non_ref_fee_amt: "",
    ob_fee_desc_text: "",
    ob_fee_pricing_code: "",
    ob_fee_waiver_code: "",
    ob_fee_total_curr_code: "",
    ob_fee_total: "",
    ob_fee_total_usd: "",
    priced_passenger_type: "",
    owner_curr_code: "",
    base_fare_owner_amt: "",
    base_fare_amt_usd: "",
    total_doc_owner_amt: "",
    total_doc_amt_usd: "",
  };
}

const KNOWN_COLUMN_SET = new Set<string>(TKT_DOCUMENT_COLUMNS as ReadonlyArray<string>);
const COMPACT_HEADER_TO_COLUMN = new Map<string, keyof TktDocumentRow>();
for (const col of TKT_DOCUMENT_COLUMNS) {
  COMPACT_HEADER_TO_COLUMN.set(col.replace(/_/g, "").toLowerCase(), col);
}
COMPACT_HEADER_TO_COLUMN.set("custumerfullname", "customer_full_name");

function normalizeHeaderColumnName(rawHeader: string): keyof TktDocumentRow | null {
  const clean = rawHeader.trim().toLowerCase().replace(/^"|"$/g, "");
  if (!clean) return null;
  if (clean === "custumer_full_name") return "customer_full_name";
  if (KNOWN_COLUMN_SET.has(clean)) {
    return clean as keyof TktDocumentRow;
  }
  const compact = clean.replace(/[^a-z0-9]/g, "");
  return COMPACT_HEADER_TO_COLUMN.get(compact) || null;
}

function isTktDocumentHeaderRow(parts: string[]): boolean {
  let matched = 0;
  let hasAnchor = false;
  for (const part of parts) {
    const col = normalizeHeaderColumnName(part);
    if (col) {
      matched++;
      if (
        col === "primary_doc_nbr" ||
        col === "record_indicator" ||
        col === "pnr_locator_id" ||
        col === "vcr_create_date"
      ) {
        hasAnchor = true;
      }
    }
  }
  return hasAnchor && matched >= 2;
}

export interface TktDocStreamProgress {
  phase: "PARSING" | "SAVING";
  processedLines: number;
  bytesRead: number;
  totalBytes: number;
  dedupedRowsInFile: number;
  savedRowsInFile: number;
}

export interface TktDocStreamImportResult {
  fileMeta: TktDocumentFileMeta;
  rawRowsCount: number;
  uniqueRowsInFile: number;
  duplicatesMergedInFile: number;
  insertedOrUpdatedCount: number;
  keptExistingNewerCount: number;
  cancelled?: boolean;
}

function populateRowFromFastDelimited(
  raw: string,
  delimiter: "|" | "\t",
  row: TktDocumentRow,
  columnMapping: Array<keyof TktDocumentRow | null> | null
): void {
  const len = raw.length;
  const maxDefaultCols = TKT_DOCUMENT_COLUMNS.length;
  const mapLen = columnMapping ? columnMapping.length : maxDefaultCols;
  let pos = 0;
  let colIdx = 0;

  while (pos <= len && colIdx < mapLen) {
    const nextDelim = raw.indexOf(delimiter, pos);
    const cellEnd = nextDelim === -1 ? len : nextDelim;
    const key = columnMapping
      ? columnMapping[colIdx]
      : TKT_DOCUMENT_COLUMNS[colIdx];

    if (key) {
      let left = pos;
      let right = cellEnd - 1;
      while (left <= right && raw.charCodeAt(left) <= 32) left++;
      while (right >= left && raw.charCodeAt(right) <= 32) right--;
      if (
        right > left &&
        raw.charCodeAt(left) === 34 &&
        raw.charCodeAt(right) === 34
      ) {
        left++;
        right--;
        while (left <= right && raw.charCodeAt(left) <= 32) left++;
        while (right >= left && raw.charCodeAt(right) <= 32) right--;
      }
      if (left <= right) {
        row[key] = raw.slice(left, right + 1);
      }
    }

    colIdx++;
    if (nextDelim === -1) break;
    pos = nextDelim + 1;
  }
}

function parseLineIntoTktDocRow(
  raw: string,
  delimiter: "|" | "," | "\t",
  columnMapping: Array<keyof TktDocumentRow | null> | null
): TktDocumentRow | null {
  const row = createEmptyTktDocumentRow();
  if (delimiter === "|" || delimiter === "\t") {
    populateRowFromFastDelimited(raw, delimiter, row, columnMapping);
  } else {
    const parts = splitDelimitedLine(raw, delimiter);
    if (columnMapping) {
      for (let colIdx = 0; colIdx < columnMapping.length; colIdx++) {
        const key = columnMapping[colIdx];
        if (key && colIdx < parts.length && parts[colIdx]) {
          row[key] = parts[colIdx].trim();
        }
      }
    } else {
      const maxCols = Math.min(parts.length, TKT_DOCUMENT_COLUMNS.length);
      for (let colIdx = 0; colIdx < maxCols; colIdx++) {
        const val = parts[colIdx];
        if (val) {
          row[TKT_DOCUMENT_COLUMNS[colIdx]] = val.trim();
        }
      }
    }
  }

  const cleanDocNbr = normalizePrimaryDocNbr(row.primary_doc_nbr);
  if (!cleanDocNbr) return null;

  row.primary_doc_nbr = cleanDocNbr;
  row.vcr_create_date = (row.vcr_create_date || "").trim();
  if (row.pnr_locator_id) {
    row.pnr_locator_id = row.pnr_locator_id.trim().toUpperCase();
  }
  if (row.crs_pnr_locator) {
    row.crs_pnr_locator = row.crs_pnr_locator.trim().toUpperCase();
  }
  if (row.oac_city_code) {
    row.oac_city_code = row.oac_city_code.trim().toUpperCase();
  }
  if (row.oac_acct_code) {
    row.oac_acct_code = row.oac_acct_code.trim().toUpperCase();
  }
  return row;
}

/**
 * Parses a Tkt_document_... text string importing ALL rows (tickets + EMDs, all 89 columns),
 * deduplicating by composite (primary_doc_nbr, vcr_create_date) keeping the most recent transaction_date_time.
 */
export async function parseTktDocumentFullFileAsync(
  fileName: string,
  content: string,
  onProgress?: (
    processedLines: number,
    totalLines: number,
    dedupedRowsCount: number
  ) => void
): Promise<{
  rows: TktDocumentRow[];
  rawRowsCount: number;
  duplicatesMergedCount: number;
  fileDate: string;
  totalLines: number;
}> {
  const baseName = (fileName || "").split(/[/\\]/).pop() || fileName;
  const fileDate = extractTktDocumentFileDate(baseName);
  const text = content || "";
  const textLen = text.length;
  // Estimate line count for progress without allocating a giant lines[] array
  let approxTotalLines = 1;
  for (let p = 0; p < textLen; p++) {
    if (text.charCodeAt(p) === 10) approxTotalLines++;
  }
  const chunkYield = Math.max(250, Math.min(1500, Math.ceil(approxTotalLines / 10)));

  let delimiter: "|" | "," | "\t" | null = null;
  let headerChecked = false;
  let columnMapping: Array<keyof TktDocumentRow | null> | null = null;

  const rowMap = new Map<string, TktDocumentRow>();
  let rawRowsCount = 0;
  let duplicatesMergedCount = 0;
  let lineIndex = 0;
  let pos = 0;

  while (pos <= textLen) {
    const nextNl = text.indexOf("\n", pos);
    const end = nextNl === -1 ? textLen : nextNl;
    const raw = text.slice(pos, end).replace(/\r$/, "").trim();
    pos = nextNl === -1 ? textLen + 1 : nextNl + 1;
    lineIndex++;

    if (raw && !raw.startsWith("#")) {
      if (!delimiter) {
        if (raw.includes("|")) delimiter = "|";
        else if (raw.includes("\t")) delimiter = "\t";
        else delimiter = ",";
      }

      if (!headerChecked) {
        headerChecked = true;
        const headerParts = splitDelimitedLine(raw, delimiter);
        if (isTktDocumentHeaderRow(headerParts)) {
          columnMapping = headerParts.map((p) => normalizeHeaderColumnName(p));
          if (lineIndex % chunkYield === 0 || pos > textLen) {
            onProgress?.(lineIndex, approxTotalLines, rowMap.size);
          }
          continue;
        }
      }

      const row = parseLineIntoTktDocRow(raw, delimiter, columnMapping);
      if (row) {
        rawRowsCount++;
        const key = makeCompositeTktDocKey(row.primary_doc_nbr, row.vcr_create_date);
        const existing = rowMap.get(key);
        if (!existing) {
          rowMap.set(key, row);
        } else {
          duplicatesMergedCount++;
          if (
            compareTransactionDateTime(
              row.transaction_date_time,
              existing.transaction_date_time
            ) >= 0
          ) {
            rowMap.set(key, row);
          }
        }
      }
    }

    if (lineIndex % chunkYield === 0 || pos > textLen) {
      onProgress?.(lineIndex, approxTotalLines, rowMap.size);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  return {
    rows: Array.from(rowMap.values()),
    rawRowsCount,
    duplicatesMergedCount,
    fileDate,
    totalLines: lineIndex,
  };
}

function openTktDocumentsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      reject(new Error("IndexedDB non disponible."));
      return;
    }
    const req = window.indexedDB.open(TKT_DOCUMENTS_DB_NAME, TKT_DOCUMENTS_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TKT_DOCUMENTS_STORE)) {
        const store = db.createObjectStore(TKT_DOCUMENTS_STORE, {
          keyPath: ["primary_doc_nbr", "vcr_create_date"],
        });
        store.createIndex("primary_doc_nbr", "primary_doc_nbr", { unique: false });
        store.createIndex("vcr_create_date", "vcr_create_date", { unique: false });
        store.createIndex("pnr_locator_id", "pnr_locator_id", { unique: false });
        store.createIndex("doc_issue_date", "doc_issue_date", { unique: false });
        store.createIndex("doc_type_code", "doc_type_code", { unique: false });
      }
      if (!db.objectStoreNames.contains(TKT_DOCUMENT_FILES_STORE)) {
        const fileStore = db.createObjectStore(TKT_DOCUMENT_FILES_STORE, {
          keyPath: "fileName",
        });
        fileStore.createIndex("fileDate", "fileDate", { unique: false });
      }
      if (!db.objectStoreNames.contains(TKT_DOCUMENT_META_STORE)) {
        db.createObjectStore(TKT_DOCUMENT_META_STORE, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(TKT_DOCUMENT_RPT_STORE)) {
        db.createObjectStore(TKT_DOCUMENT_RPT_STORE, {
          keyPath: ["primary_doc_nbr", "vcr_create_date"],
        });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          // Ignore
        }
      };
      resolve(db);
    };
    req.onblocked = () => {
      reject(new Error("IndexedDB TktDocuments bloqué par une autre connexion."));
    };
    req.onerror = () =>
      reject(req.error || new Error("Erreur ouverture IndexedDB TktDocuments."));
  });
}

export function dispatchTktDocumentsUpdated(): void {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(TKT_DOCUMENTS_UPDATED_EVENT));
  }
}

function upsertMemoryFallback(
  deduplicated: TktDocumentRow[],
  newFileMetas: TktDocumentFileMeta[]
): { insertedOrUpdatedCount: number; keptExistingNewerCount: number } {
  let memInserted = 0;
  let memKeptExisting = 0;
  for (const row of deduplicated) {
    const key = makeCompositeTktDocKey(row.primary_doc_nbr, row.vcr_create_date);
    const existing = memoryRowsMap.get(key);
    if (
      existing &&
      compareTransactionDateTime(
        existing.transaction_date_time,
        row.transaction_date_time
      ) > 0
    ) {
      memKeptExisting++;
    } else {
      memoryRowsMap.set(key, row);
      memInserted++;
    }
  }
  for (const fm of newFileMetas) {
    memoryFilesMap.set(fm.fileName, fm);
  }
  return {
    insertedOrUpdatedCount: memInserted,
    keptExistingNewerCount: memKeptExisting,
  };
}

/**
 * Saves parsed TktDocumentRow entries into IndexedDB TktDocuments table,
 * enforcing the composite (primary_doc_nbr, vcr_create_date) deduplication rule
 * against existing rows so the row with the most recent transaction_date_time always wins.
 */
export async function upsertTktDocumentsAndFiles(
  incomingRows: TktDocumentRow[],
  newFileMetas: TktDocumentFileMeta[],
  onSaveProgress?: (savedCount: number, totalCount: number) => void,
  options?: {
    skipDispatchEvent?: boolean;
    existingDb?: IDBDatabase;
    alreadyDeduplicated?: boolean;
  }
): Promise<{
  insertedOrUpdatedCount: number;
  keptExistingNewerCount: number;
}> {
  const deduplicated = options?.alreadyDeduplicated
    ? incomingRows
    : deduplicateTktDocumentRows(incomingRows).deduplicated;

  let dbInsertedOrUpdated = 0;
  let dbNewRowsInserted = 0;
  let dbKeptExisting = 0;
  let openedHere: IDBDatabase | null = null;

  try {
    const db = options?.existingDb || (await openTktDocumentsDb());
    if (!options?.existingDb) {
      openedHere = db;
    }

    const CHUNK = 5000;
    for (let start = 0; start < deduplicated.length; start += CHUNK) {
      const slice = deduplicated.slice(start, start + CHUNK);
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(TKT_DOCUMENTS_STORE, "readwrite");
        const store = tx.objectStore(TKT_DOCUMENTS_STORE);

        for (let i = 0; i < slice.length; i++) {
          const row = slice[i];
          const getReq = store.get([row.primary_doc_nbr, row.vcr_create_date]);
          getReq.onsuccess = () => {
            const existing = getReq.result as TktDocumentRow | undefined;
            if (
              existing &&
              compareTransactionDateTime(
                existing.transaction_date_time,
                row.transaction_date_time
              ) > 0
            ) {
              dbKeptExisting++;
            } else {
              if (!existing) dbNewRowsInserted++;
              store.put(row);
              dbInsertedOrUpdated++;
            }
          };
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      onSaveProgress?.(
        Math.min(start + slice.length, deduplicated.length),
        deduplicated.length
      );
    }

    // Mirror Refund Protect (RPT) rows into dedicated lightweight store for <5ms reads
    if (
      deduplicated.length > 0 &&
      db.objectStoreNames.contains(TKT_DOCUMENT_RPT_STORE)
    ) {
      const rptRows = deduplicated.filter(isRefundProtectTktDocumentRow);
      if (rptRows.length > 0) {
        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(TKT_DOCUMENT_RPT_STORE, "readwrite");
            const rptStore = tx.objectStore(TKT_DOCUMENT_RPT_STORE);
            for (const rptRow of rptRows) {
              const getReq = rptStore.get([
                rptRow.primary_doc_nbr,
                rptRow.vcr_create_date,
              ]);
              getReq.onsuccess = () => {
                const existing = getReq.result as TktDocumentRow | undefined;
                if (
                  !existing ||
                  compareTransactionDateTime(
                    existing.transaction_date_time,
                    rptRow.transaction_date_time
                  ) <= 0
                ) {
                  rptStore.put(rptRow);
                }
              };
            }
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          } catch {
            resolve();
          }
        });
      }
    }

    if (dbNewRowsInserted > 0 && db.objectStoreNames.contains(TKT_DOCUMENT_META_STORE)) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(TKT_DOCUMENT_META_STORE, "readwrite");
          const metaStore = tx.objectStore(TKT_DOCUMENT_META_STORE);
          const getReq = metaStore.get("totalRowsCount");
          getReq.onsuccess = () => {
            const prevVal = Number(getReq.result?.value);
            if (Number.isFinite(prevVal) && prevVal >= 0) {
              metaStore.put({
                key: "totalRowsCount",
                value: prevVal + dbNewRowsInserted,
              });
              if (prevVal === 0) {
                metaStore.put({ key: "rptCacheReady", value: true });
              }
            }
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }

    if (newFileMetas.length > 0) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(TKT_DOCUMENT_FILES_STORE, "readwrite");
        const fileStore = tx.objectStore(TKT_DOCUMENT_FILES_STORE);
        for (const fm of newFileMetas) {
          const normalizedFm = normalizeTktDocumentFileMeta(fm) || fm;
          fileStore.put(normalizedFm);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    if (openedHere) {
      openedHere.close();
      openedHere = null;
    }
    if (!options?.skipDispatchEvent) {
      dispatchTktDocumentsUpdated();
    }
    return {
      insertedOrUpdatedCount: dbInsertedOrUpdated,
      keptExistingNewerCount: dbKeptExisting,
    };
  } catch {
    if (openedHere) {
      try {
        openedHere.close();
      } catch {
        // Ignore
      }
    }
    // Only use in-memory fallback when IndexedDB is unavailable (e.g. Node/SSR tests)
    const fallbackStats = upsertMemoryFallback(deduplicated, newFileMetas);
    if (!options?.skipDispatchEvent) {
      dispatchTktDocumentsUpdated();
    }
    return fallbackStats;
  }
}

/**
 * Streams a File line-by-line (never holding the full file text or giant row arrays in RAM)
 * and persists deduplicated batches directly to IndexedDB `TktDocuments`.
 * Writes the `TktDocumentFileMeta` entry immediately after the file succeeds so any crash
 * mid-folder preserves all completed files and avoids restarting from 0.
 */
export async function streamImportTktDocumentFileAsync(
  file: File,
  options?: {
    batchSize?: number;
    skipDispatchEvent?: boolean;
    onProgress?: (progress: TktDocStreamProgress) => void;
    waitIfPaused?: () => Promise<void>;
    shouldCancel?: () => boolean;
  }
): Promise<TktDocStreamImportResult> {
  const fileName = (file.name || "").split(/[/\\]/).pop() || file.name;
  const fileDate = extractTktDocumentFileDate(fileName);
  const totalBytes = file.size || 0;
  const batchLimit = Math.max(1000, options?.batchSize || 6000);

  let delimiter: "|" | "," | "\t" | null = null;
  let headerChecked = false;
  let columnMapping: Array<keyof TktDocumentRow | null> | null = null;

  const batchMap = new Map<string, TktDocumentRow>();
  let processedLines = 0;
  let rawRowsCount = 0;
  let duplicatesMergedInFile = 0;
  let uniqueRowsPassedToDb = 0;
  let insertedOrUpdatedCount = 0;
  let keptExistingNewerCount = 0;
  let bytesRead = 0;
  let cancelled = false;

  let db: IDBDatabase | undefined;
  try {
    db = await openTktDocumentsDb();
  } catch {
    db = undefined;
  }

  const flushBatch = async () => {
    if (batchMap.size === 0) return;
    const batchRows = Array.from(batchMap.values());
    uniqueRowsPassedToDb += batchRows.length;
    batchMap.clear();

    options?.onProgress?.({
      phase: "SAVING",
      processedLines,
      bytesRead,
      totalBytes,
      dedupedRowsInFile: uniqueRowsPassedToDb,
      savedRowsInFile: insertedOrUpdatedCount + keptExistingNewerCount,
    });

    const stats = await upsertTktDocumentsAndFiles(
      batchRows,
      [],
      undefined,
      {
        skipDispatchEvent: true,
        existingDb: db,
        alreadyDeduplicated: true,
      }
    );
    insertedOrUpdatedCount += stats.insertedOrUpdatedCount;
    keptExistingNewerCount += stats.keptExistingNewerCount;
  };

  const processLineSync = (rawLine: string): boolean => {
    processedLines++;
    let end = rawLine.length;
    if (end > 0 && rawLine.charCodeAt(end - 1) === 13) end--;
    let start = 0;
    while (start < end && rawLine.charCodeAt(start) <= 32) start++;
    while (end > start && rawLine.charCodeAt(end - 1) <= 32) end--;
    if (start >= end || rawLine.charCodeAt(start) === 35 /* '#' */) return false;

    const raw =
      start === 0 && end === rawLine.length ? rawLine : rawLine.slice(start, end);

    if (!delimiter) {
      if (raw.includes("|")) delimiter = "|";
      else if (raw.includes("\t")) delimiter = "\t";
      else delimiter = ",";
    }

    if (!headerChecked) {
      headerChecked = true;
      const headerParts = splitDelimitedLine(raw, delimiter);
      if (isTktDocumentHeaderRow(headerParts)) {
        columnMapping = headerParts.map((p) => normalizeHeaderColumnName(p));
        return false;
      }
    }

    const row = parseLineIntoTktDocRow(raw, delimiter, columnMapping);
    if (!row) return false;

    rawRowsCount++;
    const key = makeCompositeTktDocKey(row.primary_doc_nbr, row.vcr_create_date);
    const existing = batchMap.get(key);
    if (!existing) {
      batchMap.set(key, row);
    } else {
      duplicatesMergedInFile++;
      if (
        compareTransactionDateTime(
          row.transaction_date_time,
          existing.transaction_date_time
        ) >= 0
      ) {
        batchMap.set(key, row);
      }
    }

    return batchMap.size >= batchLimit;
  };

  try {
    let lastYieldTime = Date.now();

    if (typeof file.stream === "function") {
      const reader = file.stream().getReader();
      const decoder = new TextDecoder("utf-8");
      let carry = "";

      while (true) {
        if (options?.waitIfPaused) {
          await options.waitIfPaused();
        }
        if (options?.shouldCancel?.()) {
          cancelled = true;
          try {
            await reader.cancel();
          } catch {
            // Ignore
          }
          break;
        }

        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          bytesRead += value.byteLength;
          carry += decoder.decode(value, { stream: true });
          let start = 0;
          while (true) {
            const nl = carry.indexOf("\n", start);
            if (nl === -1) break;
            const line = carry.slice(start, nl);
            start = nl + 1;
            if (processLineSync(line)) {
              await flushBatch();
              lastYieldTime = Date.now();
            }
          }
          carry = start > 0 ? carry.slice(start) : carry;
        }

        const now = Date.now();
        if (now - lastYieldTime >= 150) {
          lastYieldTime = now;
          options?.onProgress?.({
            phase: "PARSING",
            processedLines,
            bytesRead,
            totalBytes,
            dedupedRowsInFile: uniqueRowsPassedToDb + batchMap.size,
            savedRowsInFile: insertedOrUpdatedCount + keptExistingNewerCount,
          });
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }

      if (!cancelled) {
        carry += decoder.decode();
        if (carry.length > 0) {
          if (processLineSync(carry)) {
            await flushBatch();
          }
          carry = "";
        }
      }
    } else {
      const fullText = await file.text();
      bytesRead = totalBytes || fullText.length;
      let pos = 0;
      while (pos <= fullText.length) {
        if (options?.waitIfPaused && processedLines % 2000 === 0) {
          await options.waitIfPaused();
        }
        if (options?.shouldCancel?.()) {
          cancelled = true;
          break;
        }
        const nl = fullText.indexOf("\n", pos);
        const end = nl === -1 ? fullText.length : nl;
        const line = fullText.slice(pos, end);
        pos = nl === -1 ? fullText.length + 1 : nl + 1;
        if (processLineSync(line)) {
          await flushBatch();
          lastYieldTime = Date.now();
        } else if (processedLines % 5000 === 0) {
          const now = Date.now();
          if (now - lastYieldTime >= 150) {
            lastYieldTime = now;
            options?.onProgress?.({
              phase: "PARSING",
              processedLines,
              bytesRead,
              totalBytes: bytesRead,
              dedupedRowsInFile: uniqueRowsPassedToDb + batchMap.size,
              savedRowsInFile: insertedOrUpdatedCount + keptExistingNewerCount,
            });
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
          }
        }
      }
    }

    await flushBatch();

    const fileMeta: TktDocumentFileMeta = {
      fileName,
      fileDate,
      recordsCount: uniqueRowsPassedToDb,
      rawRowsCount,
      duplicatesMergedCount: duplicatesMergedInFile,
      importTimestamp: new Date().toISOString(),
      fileType: "TKTDOC",
    };

    // Only mark file as completed in tkt_doc_files when not cancelled mid-file
    if (!cancelled) {
      await upsertTktDocumentsAndFiles([], [fileMeta], undefined, {
        skipDispatchEvent: options?.skipDispatchEvent,
        existingDb: db,
        alreadyDeduplicated: true,
      });
    }

    options?.onProgress?.({
      phase: "SAVING",
      processedLines,
      bytesRead: totalBytes || bytesRead,
      totalBytes: totalBytes || bytesRead,
      dedupedRowsInFile: uniqueRowsPassedToDb,
      savedRowsInFile: insertedOrUpdatedCount + keptExistingNewerCount,
    });

    return {
      fileMeta,
      rawRowsCount,
      uniqueRowsInFile: uniqueRowsPassedToDb,
      duplicatesMergedInFile,
      insertedOrUpdatedCount,
      keptExistingNewerCount,
      cancelled,
    };
  } finally {
    batchMap.clear();
    if (db) {
      try {
        db.close();
      } catch {
        // Ignore
      }
    }
  }
}

function getDocNumberLookupCandidates(cleanDocNbr: string): string[] {
  const candidates = new Set<string>();
  if (!cleanDocNbr) return [];
  candidates.add(cleanDocNbr);

  // If 13 digits (e.g. 0324400114134), also check 10-digit serial (4400114134) & 14-digit zero-padded
  if (/^\d{13}$/.test(cleanDocNbr)) {
    candidates.add(cleanDocNbr.slice(3));
    candidates.add(`0${cleanDocNbr}`);
  } else if (/^\d{14}$/.test(cleanDocNbr)) {
    candidates.add(cleanDocNbr.slice(0, 13));
    if (cleanDocNbr.startsWith("0")) {
      candidates.add(cleanDocNbr.slice(1));
      candidates.add(cleanDocNbr.slice(4));
    }
  } else if (/^\d{10}$/.test(cleanDocNbr)) {
    candidates.add(`032${cleanDocNbr}`);
  }

  const trimmedZeros = cleanDocNbr.replace(/^0+/, "");
  if (trimmedZeros && trimmedZeros.length >= 8) {
    candidates.add(trimmedZeros);
  }
  return Array.from(candidates);
}

function getRowMatchKeys(row: TktDocumentRow): string[] {
  const keys = new Set<string>();
  const primary = normalizePrimaryDocNbr(row.primary_doc_nbr);
  if (!primary) return [];
  keys.add(primary);

  const acct = (row.airline_accounting_code || "").trim().replace(/\D/g, "");
  if (acct && /^\d{10}$/.test(primary)) {
    keys.add(`${acct.padStart(3, "0")}${primary}`);
  }
  if (/^\d{13}$/.test(primary)) {
    keys.add(primary.slice(3));
    keys.add(`0${primary}`);
  }
  if (/^\d{14}$/.test(primary)) {
    if (primary.startsWith("0")) keys.add(primary.slice(1));
    keys.add(primary.slice(0, 13));
  }
  const noZeros = primary.replace(/^0+/, "");
  if (noZeros && noZeros.length >= 8) {
    keys.add(noZeros);
  }
  return Array.from(keys);
}

/**
 * Looks up matching rows in IndexedDB `TktDocuments` for a given list of EMD numbers
 * (`primary_doc_nbr`), resolving the latest vcr_create_date / transaction_date_time per EMD.
 * Supports 13-digit, 10-digit + airline_accounting_code, zero-padded, and hyphenated formats.
 */
export async function lookupTktDocumentsByPrimaryNbrs(
  emdNumbers: string[]
): Promise<Map<string, TktDocumentRow>> {
  const uniqueRequested = Array.from(
    new Set(emdNumbers.map((n) => normalizePrimaryDocNbr(n)).filter(Boolean))
  );
  const result = new Map<string, TktDocumentRow>();
  if (uniqueRequested.length === 0) return result;

  const candidateToRequested = new Map<string, Set<string>>();
  for (const reqNbr of uniqueRequested) {
    for (const cand of getDocNumberLookupCandidates(reqNbr)) {
      let set = candidateToRequested.get(cand);
      if (!set) {
        set = new Set<string>();
        candidateToRequested.set(cand, set);
      }
      set.add(reqNbr);
    }
  }
  const allCandidates = Array.from(candidateToRequested.keys());

  const resolveRowsIntoResult = (rows: TktDocumentRow[]) => {
    const bucketByRequested = new Map<string, TktDocumentRow[]>();
    const requestedSet = new Set(uniqueRequested);

    for (const row of rows) {
      const rowKeys = getRowMatchKeys(row);
      const matchedReqs = new Set<string>();
      for (const rk of rowKeys) {
        if (requestedSet.has(rk)) matchedReqs.add(rk);
        const mapped = candidateToRequested.get(rk);
        if (mapped) {
          for (const reqNbr of mapped) matchedReqs.add(reqNbr);
        }
      }
      for (const reqNbr of matchedReqs) {
        // Verify carrier prefix compatibility when comparing 10-digit serial + airline_accounting_code
        const rowAcct = (row.airline_accounting_code || "").trim().replace(/\D/g, "");
        const rowPrim = normalizePrimaryDocNbr(row.primary_doc_nbr);
        if (
          rowAcct &&
          /^\d{10}$/.test(rowPrim) &&
          /^\d{13}$/.test(reqNbr) &&
          reqNbr.slice(0, 3) !== rowAcct.padStart(3, "0")
        ) {
          continue;
        }
        let arr = bucketByRequested.get(reqNbr);
        if (!arr) {
          arr = [];
          bucketByRequested.set(reqNbr, arr);
        }
        arr.push(row);
      }
    }

    for (const [reqNbr, matchedRows] of bucketByRequested.entries()) {
      const bestMap = buildTktDocumentByPrimaryNbrMap(matchedRows);
      let winner: TktDocumentRow | undefined;
      for (const candidateRow of bestMap.values()) {
        if (!winner) {
          winner = candidateRow;
        } else {
          const vcrCmp = compareTransactionDateTime(
            candidateRow.vcr_create_date,
            winner.vcr_create_date
          );
          if (
            vcrCmp > 0 ||
            (vcrCmp === 0 &&
              compareTransactionDateTime(
                candidateRow.transaction_date_time,
                winner.transaction_date_time
              ) >= 0)
          ) {
            winner = candidateRow;
          }
        }
      }
      if (winner) {
        result.set(reqNbr, winner);
      }
    }
    return result;
  };

  let db: IDBDatabase | null = null;
  try {
    db = await openTktDocumentsDb();
    const collectedRows: TktDocumentRow[] = [];

    const CHUNK = 800;
    for (let start = 0; start < allCandidates.length; start += CHUNK) {
      const slice = allCandidates.slice(start, start + CHUNK);
      await new Promise<void>((resolve) => {
        if (!db) {
          resolve();
          return;
        }
        const tx = db.transaction(TKT_DOCUMENTS_STORE, "readonly");
        const index = tx.objectStore(TKT_DOCUMENTS_STORE).index("primary_doc_nbr");

        for (const candNbr of slice) {
          const req = index.getAll(candNbr);
          req.onsuccess = () => {
            const rows = (req.result as TktDocumentRow[]) || [];
            for (const r of rows) collectedRows.push(r);
          };
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }

    return resolveRowsIntoResult(collectedRows);
  } catch {
    const matchingMem: TktDocumentRow[] = [];
    const candSet = new Set(allCandidates);
    for (const row of memoryRowsMap.values()) {
      const rowKeys = getRowMatchKeys(row);
      if (rowKeys.some((k) => candSet.has(k))) {
        matchingMem.push(row);
      }
    }
    return resolveRowsIntoResult(matchingMem);
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // Ignore
      }
    }
  }
}

export function isRefundProtectTktDocumentRow(row: TktDocumentRow): boolean {
  const rfi = (row.rfi_code || "").trim().toUpperCase();
  const emdRfi = (row.emd_rfi_code || "").trim().toUpperCase();
  const obPricing = (row.ob_fee_pricing_code || "").trim().toUpperCase();
  const rfiTxt = (row.rfi_txt || "").trim().toUpperCase();
  const obDesc = (row.ob_fee_desc_text || "").trim().toUpperCase();
  const ptaDesc = (row.pta_add_funds_desc || "").trim().toUpperCase();
  return (
    rfi === "RPT" ||
    emdRfi === "RPT" ||
    obPricing === "RPT" ||
    rfiTxt.includes("REFUND PROTECT") ||
    rfiTxt.includes("REFUNDPROTECT") ||
    obDesc.includes("REFUND PROTECT") ||
    ptaDesc.includes("REFUND PROTECT")
  );
}

let inFlightRptLookupPromise: Promise<TktDocumentRow[]> | null = null;

/**
 * Returns the latest deduplicated TktDocuments rows matching Refund Protect (RPT)
 * using the dedicated `tkt_doc_rpt` store (<5ms), with a one-time batched `getAll`
 * backfill if migrating legacy v1 data.
 */
export async function lookupRefundProtectTktDocuments(): Promise<TktDocumentRow[]> {
  if (inFlightRptLookupPromise) {
    return inFlightRptLookupPromise;
  }

  const resolveList = (rows: TktDocumentRow[]): TktDocumentRow[] => {
    const byDoc = buildTktDocumentByPrimaryNbrMap(rows);
    return Array.from(byDoc.values());
  };

  inFlightRptLookupPromise = (async () => {
    let db: IDBDatabase | null = null;
    try {
      db = await openTktDocumentsDb();
      const hasRptStore = db.objectStoreNames.contains(TKT_DOCUMENT_RPT_STORE);
      const hasMetaStore = db.objectStoreNames.contains(TKT_DOCUMENT_META_STORE);

      if (hasRptStore && hasMetaStore) {
        const [rptReady, filesCount] = await Promise.all([
          new Promise<boolean>((resolve) => {
            try {
              const tx = db!.transaction(TKT_DOCUMENT_META_STORE, "readonly");
              const req = tx.objectStore(TKT_DOCUMENT_META_STORE).get("rptCacheReady");
              req.onsuccess = () => resolve(req.result?.value === true);
              req.onerror = () => resolve(false);
            } catch {
              resolve(false);
            }
          }),
          new Promise<number>((resolve) => {
            try {
              const tx = db!.transaction(TKT_DOCUMENT_FILES_STORE, "readonly");
              const req = tx.objectStore(TKT_DOCUMENT_FILES_STORE).count();
              req.onsuccess = () => resolve(typeof req.result === "number" ? req.result : 1);
              req.onerror = () => resolve(1);
            } catch {
              resolve(1);
            }
          }),
        ]);

        if (rptReady) {
          const cachedRows = await new Promise<TktDocumentRow[]>((resolve) => {
            try {
              const tx = db!.transaction(TKT_DOCUMENT_RPT_STORE, "readonly");
              const req = tx.objectStore(TKT_DOCUMENT_RPT_STORE).getAll();
              req.onsuccess = () => resolve((req.result as TktDocumentRow[]) || []);
              req.onerror = () => resolve([]);
            } catch {
              resolve([]);
            }
          });
          return resolveList(cachedRows);
        }

        if (filesCount === 0) {
          await new Promise<void>((resolve) => {
            try {
              const tx = db!.transaction(TKT_DOCUMENT_META_STORE, "readwrite");
              tx.objectStore(TKT_DOCUMENT_META_STORE).put({
                key: "rptCacheReady",
                value: true,
              });
              tx.oncomplete = () => resolve();
              tx.onerror = () => resolve();
            } catch {
              resolve();
            }
          });
          return [];
        }
      }

      // One-time fast batched getAll scan over TKT_DOCUMENTS_STORE (20-50x faster than openCursor)
      const matched: TktDocumentRow[] = [];
      const BATCH_LIMIT = 5000;
      let lowerKey: [string, string] | null = null;
      let hasMore = true;

      while (hasMore) {
        const batch = await new Promise<TktDocumentRow[]>((resolve) => {
          try {
            const tx = db!.transaction(TKT_DOCUMENTS_STORE, "readonly");
            const store = tx.objectStore(TKT_DOCUMENTS_STORE);
            const range = lowerKey
              ? IDBKeyRange.lowerBound(lowerKey, true)
              : null;
            const req = store.getAll(range, BATCH_LIMIT);
            req.onsuccess = () => resolve((req.result as TktDocumentRow[]) || []);
            req.onerror = () => resolve([]);
          } catch {
            resolve([]);
          }
        });

        for (let i = 0; i < batch.length; i++) {
          const row = batch[i];
          if (isRefundProtectTktDocumentRow(row)) {
            matched.push(row);
          }
        }

        if (batch.length < BATCH_LIMIT) {
          hasMore = false;
        } else {
          const last = batch[batch.length - 1];
          if (
            last &&
            typeof last.primary_doc_nbr === "string" &&
            typeof last.vcr_create_date === "string"
          ) {
            lowerKey = [last.primary_doc_nbr, last.vcr_create_date];
          } else {
            hasMore = false;
          }
        }
      }

      if (hasRptStore && hasMetaStore) {
        await new Promise<void>((resolve) => {
          try {
            const tx = db!.transaction(
              [TKT_DOCUMENT_RPT_STORE, TKT_DOCUMENT_META_STORE],
              "readwrite"
            );
            const rptStore = tx.objectStore(TKT_DOCUMENT_RPT_STORE);
            rptStore.clear();
            for (const row of matched) {
              rptStore.put(row);
            }
            tx.objectStore(TKT_DOCUMENT_META_STORE).put({
              key: "rptCacheReady",
              value: true,
            });
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          } catch {
            resolve();
          }
        });
      }

      return resolveList(matched);
    } catch {
      const matched: TktDocumentRow[] = [];
      for (const row of memoryRowsMap.values()) {
        if (isRefundProtectTktDocumentRow(row)) {
          matched.push(row);
        }
      }
      return resolveList(matched);
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // Ignore
        }
      }
      inFlightRptLookupPromise = null;
    }
  })();

  return inFlightRptLookupPromise;
}

let inFlightStatsPromise: Promise<{
  totalCount: number;
  files: TktDocumentFileMeta[];
}> | null = null;

export async function getTktDocumentsStats(): Promise<{
  totalCount: number;
  files: TktDocumentFileMeta[];
}> {
  if (inFlightStatsPromise) {
    return inFlightStatsPromise;
  }

  inFlightStatsPromise = (async () => {
    let db: IDBDatabase | null = null;
    try {
      db = await openTktDocumentsDb();

      const hasMetaStore = db.objectStoreNames.contains(TKT_DOCUMENT_META_STORE);
      const [rawFiles, cachedCountVal] = await Promise.all([
        new Promise<unknown[]>((resolve) => {
          try {
            const tx = db!.transaction(TKT_DOCUMENT_FILES_STORE, "readonly");
            const req = tx.objectStore(TKT_DOCUMENT_FILES_STORE).getAll();
            req.onsuccess = () => resolve((req.result as unknown[]) || []);
            req.onerror = () => resolve([]);
          } catch {
            resolve([]);
          }
        }),
        hasMetaStore
          ? new Promise<number | null>((resolve) => {
              try {
                const tx = db!.transaction(TKT_DOCUMENT_META_STORE, "readonly");
                const req = tx.objectStore(TKT_DOCUMENT_META_STORE).get("totalRowsCount");
                req.onsuccess = () => {
                  const val = Number(req.result?.value);
                  resolve(Number.isFinite(val) && val >= 0 ? val : null);
                };
                req.onerror = () => resolve(null);
              } catch {
                resolve(null);
              }
            })
          : Promise.resolve(null),
      ]);

      const files = rawFiles
        .map((item) => normalizeTktDocumentFileMeta(item))
        .filter((f): f is TktDocumentFileMeta => Boolean(f));

      files.sort(
        (a, b) =>
          (b.fileDate || "").localeCompare(a.fileDate || "") ||
          (a.fileName || "").localeCompare(b.fileName || "")
      );

      let totalCount: number;
      if (cachedCountVal !== null && (cachedCountVal > 0 || files.length === 0)) {
        totalCount = cachedCountVal;
      } else {
        // Compute exact store count once (with timeout fallback to summed file row counts)
        const filesSumFallback = files.reduce((acc, f) => acc + (f.recordsCount || 0), 0);
        totalCount = await new Promise<number>((resolve) => {
          let settled = false;
          const timer = setTimeout(() => {
            if (!settled) {
              settled = true;
              resolve(filesSumFallback);
            }
          }, 4500);
          try {
            const tx = db!.transaction(TKT_DOCUMENTS_STORE, "readonly");
            const req = tx.objectStore(TKT_DOCUMENTS_STORE).count();
            req.onsuccess = () => {
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve(typeof req.result === "number" ? req.result : filesSumFallback);
              }
            };
            req.onerror = () => {
              if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve(filesSumFallback);
              }
            };
          } catch {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(filesSumFallback);
            }
          }
        });

        if (hasMetaStore && totalCount >= 0) {
          try {
            await new Promise<void>((resolve) => {
              const tx = db!.transaction(TKT_DOCUMENT_META_STORE, "readwrite");
              tx.objectStore(TKT_DOCUMENT_META_STORE).put({
                key: "totalRowsCount",
                value: totalCount,
              });
              tx.oncomplete = () => resolve();
              tx.onerror = () => resolve();
            });
          } catch {
            // Ignore meta write failure
          }
        }
      }

      return { totalCount, files };
    } catch {
      const files = Array.from(memoryFilesMap.values())
        .map((f) => normalizeTktDocumentFileMeta(f))
        .filter((f): f is TktDocumentFileMeta => Boolean(f))
        .sort(
          (a, b) =>
            (b.fileDate || "").localeCompare(a.fileDate || "") ||
            (a.fileName || "").localeCompare(b.fileName || "")
        );
      return {
        totalCount: memoryRowsMap.size,
        files,
      };
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // Ignore
        }
      }
      inFlightStatsPromise = null;
    }
  })();

  return inFlightStatsPromise;
}

/**
 * Searches the IndexedDB `TktDocuments` table using cursor/indexes with an upper bound,
 * so inspecting records remains instant even with 100k+ stored documents.
 */
export async function searchTktDocumentsInDb(
  query: string,
  limit = 100
): Promise<TktDocumentRow[]> {
  const q = (query || "").trim().toUpperCase();
  try {
    const db = await openTktDocumentsDb();
    const matches: TktDocumentRow[] = [];

    await new Promise<void>((resolve) => {
      const tx = db.transaction(TKT_DOCUMENTS_STORE, "readonly");
      const store = tx.objectStore(TKT_DOCUMENTS_STORE);

      // Fast direct index lookup when query looks like exact doc nbr or PNR
      if (q && /^\d{10,14}$/.test(q)) {
        const idxReq = store.index("primary_doc_nbr").getAll(q);
        idxReq.onsuccess = () => {
          const direct = (idxReq.result as TktDocumentRow[]) || [];
          if (direct.length > 0) {
            matches.push(...direct.slice(0, limit));
            resolve();
            return;
          }
          scanWithCursor();
        };
        idxReq.onerror = () => scanWithCursor();
      } else if (q && /^[A-Z0-9]{6}$/.test(q)) {
        const pnrReq = store.index("pnr_locator_id").getAll(q);
        pnrReq.onsuccess = () => {
          const direct = (pnrReq.result as TktDocumentRow[]) || [];
          if (direct.length > 0) {
            matches.push(...direct.slice(0, limit));
            resolve();
            return;
          }
          scanWithCursor();
        };
        pnrReq.onerror = () => scanWithCursor();
      } else {
        scanWithCursor();
      }

      function scanWithCursor() {
        const cursorReq = store.openCursor(null, "prev");
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor || matches.length >= limit) {
            resolve();
            return;
          }
          const r = cursor.value as TktDocumentRow;
          if (!q) {
            matches.push(r);
          } else {
            const hay =
              `${r.primary_doc_nbr} ${r.pnr_locator_id} ${r.customer_full_name} ${r.oac_city_code} ${r.oac_acct_code} ${r.doc_type_code} ${r.rfi_code} ${r.rfi_txt} ${r.agent_sine} ${r.doc_issue_date}`.toUpperCase();
            if (hay.includes(q)) {
              matches.push(r);
            }
          }
          cursor.continue();
        };
        cursorReq.onerror = () => resolve();
      }
    });

    db.close();
    return matches;
  } catch {
    const out: TktDocumentRow[] = [];
    for (const r of memoryRowsMap.values()) {
      if (!q) {
        out.push(r);
      } else {
        const hay =
          `${r.primary_doc_nbr} ${r.pnr_locator_id} ${r.customer_full_name} ${r.oac_city_code} ${r.oac_acct_code} ${r.doc_type_code} ${r.rfi_code} ${r.rfi_txt} ${r.agent_sine} ${r.doc_issue_date}`.toUpperCase();
        if (hay.includes(q)) out.push(r);
      }
      if (out.length >= limit) break;
    }
    return out;
  }
}

export async function clearTktDocumentsStorage(): Promise<void> {
  memoryRowsMap.clear();
  memoryFilesMap.clear();
  try {
    const db = await openTktDocumentsDb();
    const hasMetaStore = db.objectStoreNames.contains(TKT_DOCUMENT_META_STORE);
    const hasRptStore = db.objectStoreNames.contains(TKT_DOCUMENT_RPT_STORE);
    const stores = [TKT_DOCUMENTS_STORE, TKT_DOCUMENT_FILES_STORE];
    if (hasMetaStore) stores.push(TKT_DOCUMENT_META_STORE);
    if (hasRptStore) stores.push(TKT_DOCUMENT_RPT_STORE);

    await new Promise<void>((resolve) => {
      const tx = db.transaction(stores, "readwrite");
      tx.objectStore(TKT_DOCUMENTS_STORE).clear();
      tx.objectStore(TKT_DOCUMENT_FILES_STORE).clear();
      if (hasRptStore) {
        tx.objectStore(TKT_DOCUMENT_RPT_STORE).clear();
      }
      if (hasMetaStore) {
        const metaStore = tx.objectStore(TKT_DOCUMENT_META_STORE);
        metaStore.put({ key: "totalRowsCount", value: 0 });
        metaStore.put({ key: "rptCacheReady", value: true });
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
  dispatchTktDocumentsUpdated();
}

export function loadTktDocFolderPath(): string {
  try {
    if (typeof localStorage === "undefined") return "";
    return localStorage.getItem(TKT_DOCS_FOLDER_PATH_KEY) || "";
  } catch {
    return "";
  }
}

export async function saveTktDocFolderPath(folderPath: string): Promise<void> {
  const clean = (folderPath || "").trim();
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(TKT_DOCS_FOLDER_PATH_KEY, clean);
    }
  } catch {
    // Ignore
  }
  try {
    const db = await openTktDocumentsDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(TKT_DOCUMENT_META_STORE, "readwrite");
      tx.objectStore(TKT_DOCUMENT_META_STORE).put({
        key: "lastFolderPath",
        value: clean,
      });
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

export async function saveTktDocFolderHandleToDb(
  folderPath: string,
  handle: FileSystemDirectoryHandle
): Promise<void> {
  const key = `dirHandle::${(folderPath || "").trim().toLowerCase()}`;
  try {
    const db = await openTktDocumentsDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(TKT_DOCUMENT_META_STORE, "readwrite");
      tx.objectStore(TKT_DOCUMENT_META_STORE).put({ key, value: handle });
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

export async function loadTktDocFolderHandleFromDb(
  folderPath: string
): Promise<FileSystemDirectoryHandle | null> {
  const key = `dirHandle::${(folderPath || "").trim().toLowerCase()}`;
  let db: IDBDatabase | null = null;
  try {
    db = await openTktDocumentsDb();
    return await new Promise<FileSystemDirectoryHandle | null>((resolve) => {
      const tx = db!.transaction(TKT_DOCUMENT_META_STORE, "readonly");
      const req = tx.objectStore(TKT_DOCUMENT_META_STORE).get(key);
      req.onsuccess = () =>
        resolve((req.result?.value as FileSystemDirectoryHandle) || null);
      req.onerror = () => resolve(null);
      tx.onerror = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // Ignore
      }
    }
  }
}
