/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import jsPDF from "jspdf";
import autoTableImport from "jspdf-autotable";
import * as XLSX from "xlsx";
import {
  ManifestBagItem,
  ManifestFlight,
  ManifestPassenger,
  PnrBagCheckinRecord,
  PnrBagRoutingLeg,
  PnrBagRoutingSection,
  PnrCheckedBagDetail,
} from "../types";
import { downloadAnsiFile } from "./flightParser";
import {
  identifyPassengerExcessBags,
  normalizeDcsFlightDate,
} from "./manifestParser";
import { resolveAgentDisplayName } from "./agentDirectory";

const BAG_PNR_BT_STORAGE_KEY = "kp_bag_pnr_bt_details_v1";

const MONTH_MAP: Record<string, number> = {
  JAN: 1,
  FEB: 2,
  MAR: 3,
  APR: 4,
  MAY: 5,
  JUN: 6,
  JUL: 7,
  AUG: 8,
  SEP: 9,
  OCT: 10,
  NOV: 11,
  DEC: 12,
};

export function normalizePnrCode(raw?: string): string {
  return (raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function generatePnrBtWincmdCommand(pnr?: string): string {
  const clean = normalizePnrCode(pnr);
  return `WINCMD("PTR*${clean}*BT")`;
}

export function generatePnrBtWincmdText(pnrs: string[]): string {
  const unique = Array.from(
    new Set(pnrs.map(normalizePnrCode).filter((p) => p.length >= 5))
  ).sort();
  if (unique.length === 0) return "";
  return unique.map((p) => generatePnrBtWincmdCommand(p)).join("\r\n") + "\r\n";
}

export interface PnrBtDownloadResult {
  totalCommands: number;
  filesCount: number;
}

export function downloadPnrBtWincmdAnsi(
  pnrs: string[],
  dateLabel?: string,
  chunkSize = 1300
): PnrBtDownloadResult {
  const unique = Array.from(
    new Set(pnrs.map(normalizePnrCode).filter((p) => p.length >= 5))
  ).sort();
  if (unique.length === 0) return { totalCommands: 0, filesCount: 0 };

  const safeDate =
    (dateLabel || "GLOBAL")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "") || "GLOBAL";

  const size = Math.max(1, chunkSize);
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += size) {
    chunks.push(unique.slice(i, i + size));
  }

  const totalFiles = chunks.length;
  chunks.forEach((chunk, idx) => {
    const text =
      chunk.map((p) => generatePnrBtWincmdCommand(p)).join("\r\n") + "\r\n";
    const fileName =
      totalFiles === 1
        ? `WINCMD_BAG_PTR_PNR_BT_${safeDate}_ANSI.txt`
        : `WINCMD_BAG_PTR_PNR_BT_${safeDate}_PART_${idx + 1}_of_${totalFiles}_ANSI.txt`;

    if (idx === 0) {
      downloadAnsiFile(fileName, text);
    } else {
      window.setTimeout(() => {
        downloadAnsiFile(fileName, text);
      }, idx * 250);
    }
  });

  return { totalCommands: unique.length, filesCount: totalFiles };
}

function parseDcsBagTimestamp(timeRaw: string, dateRaw: string): {
  timeFormatted: string;
  timestamp: number;
} {
  const tDigits = (timeRaw || "").replace(/\D/g, "").padStart(4, "0").slice(-4);
  const hh = parseInt(tDigits.slice(0, 2), 10) || 0;
  const mm = parseInt(tDigits.slice(2, 4), 10) || 0;
  const timeFormatted = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;

  const dMatch = (dateRaw || "").trim().toUpperCase().match(/^(\d{2})([A-Z]{3})(\d{2,4})?$/);
  if (!dMatch) {
    return { timeFormatted, timestamp: hh * 100 + mm };
  }
  const day = parseInt(dMatch[1], 10) || 1;
  const month = MONTH_MAP[dMatch[2]] || 1;
  let year = 2026;
  if (dMatch[3]) {
    const yNum = parseInt(dMatch[3], 10);
    year = dMatch[3].length === 2 ? 2000 + yNum : yNum;
  }
  const timestamp =
    year * 100000000 + month * 1000000 + day * 10000 + hh * 100 + mm;
  return { timeFormatted, timestamp };
}

function parseRoutingLegs(routingLine: string): PnrBagRoutingLeg[] {
  const legs: PnrBagRoutingLeg[] = [];
  const body = routingLine.replace(/^ROUTING-\s*/i, "");
  const parts = body.split("/");
  for (const part of parts) {
    const m = part
      .trim()
      .toUpperCase()
      .match(/^([A-Z0-9]{2})\s+(\d{1,4})\s+([A-Z]{3})(?:\s+([A-Z]{3}))?/);
    if (!m) continue;
    if (m[4]) {
      legs.push({
        airline: m[1],
        flightNumber: String(parseInt(m[2], 10)),
        boardPoint: m[3],
        offPoint: m[4],
      });
    } else {
      legs.push({
        airline: m[1],
        flightNumber: String(parseInt(m[2], 10)),
        offPoint: m[3],
      });
    }
  }
  return legs;
}

function parseSinglePnrBtBlock(lines: string[]): PnrBagCheckinRecord | null {
  let pnr = "";
  const sections: PnrBagRoutingSection[] = [];
  let currentSection: PnrBagRoutingSection | null = null;
  let currentBag: PnrCheckedBagDetail | null = null;

  const ensureSection = (): PnrBagRoutingSection => {
    if (currentSection) return currentSection;
    const created: PnrBagRoutingSection = {
      routings: [],
      routingLegs: [],
      passengerName: "",
      bags: [],
    };
    sections.push(created);
    return created;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.replace(/\u00AB/g, "").trim();
    if (!trimmed) continue;

    // Footer timestamp line: HDQ.HDQ8HEA 0247 27-NOV-2026 476159
    if (/^HDQ\.[A-Z0-9]+/i.test(trimmed)) {
      continue;
    }

    const headerMatch = trimmed.match(/^(?:PTR)?\*([A-Z0-9]{5,8})\*BT\b/i);
    if (headerMatch) {
      pnr = normalizePnrCode(headerMatch[1]);
      continue;
    }

    if (/^BAGGAGE\s+INFORMATION\b/i.test(trimmed)) {
      continue;
    }

    if (/^ROUTING-/i.test(trimmed)) {
      // Start a new section if the active section already has bags or totals or passenger name
      if (
        currentSection &&
        (currentSection.bags.length > 0 ||
          currentSection.checkedInPiecesDeclared !== undefined ||
          currentSection.passengerName)
      ) {
        currentSection = null;
        currentBag = null;
      }
      const sec = ensureSection();
      currentSection = sec;
      const cleanedRouting = trimmed.replace(/^ROUTING-\s*/i, "").replace(/\s+/g, " ").trim();
      sec.routings.push(cleanedRouting);
      sec.routingLegs.push(...parseRoutingLegs(trimmed));
      continue;
    }

    // BAG STATUS line (attaches to the most recent bag)
    const statusMatch = trimmed.match(/^BAG\s+STATUS\s+([A-Z0-9 _-]+)$/i);
    if (statusMatch && currentBag) {
      const st = statusMatch[1].trim().toUpperCase();
      if (st && !currentBag.statuses.includes(st)) {
        currentBag.statuses.push(st);
        if (st.includes("CXLD") || st.includes("CANCEL")) {
          currentBag.isCancelled = true;
        }
        if (st.includes("VOLSEP")) {
          currentBag.isVolSep = true;
        }
        if (st.includes("PRIORITY") || st.includes("PRIO")) {
          currentBag.isPriority = true;
        }
      }
      continue;
    }

    // Summary lines
    const pcsMatch = trimmed.match(/^CHECKED-IN\s+PIECES\s*-\s*(\d+|NA)/i);
    if (pcsMatch) {
      const sec = ensureSection();
      currentSection = sec;
      const val = parseInt(pcsMatch[1], 10);
      sec.checkedInPiecesDeclared = Number.isFinite(val) ? val : 0;
      currentBag = null;
      continue;
    }

    const wtMatch = trimmed.match(/^TOTAL\s+WEIGHT\s*-\s*(.+)$/i);
    if (wtMatch) {
      const sec = ensureSection();
      currentSection = sec;
      const numMatch = wtMatch[1].match(/(\d+)/);
      sec.totalWeightDeclared = numMatch ? parseInt(numMatch[1], 10) : null;
      currentBag = null;
      continue;
    }

    const cabMatch = trimmed.match(/^CABIN\s+BAG\s*-\s*(.+)$/i);
    if (cabMatch) {
      const sec = ensureSection();
      currentSection = sec;
      sec.cabinBag = cabMatch[1].trim();
      currentBag = null;
      continue;
    }

    // Bag line: "BKO  KP 3032035933/  16KG - BY JNB61P  0151/25NOV26"
    // or "ABJ  ET 0071491698/  23KG - BY HDQEAL  1603/24NOV26"
    const bagMatch = trimmed.match(
      /^([A-Z]{3})\s+([A-Z0-9]{2})\s+(\d{6,12})\/\s*(\d+|NA|-)?\s*(?:KG)?\s*-\s*BY\s+([A-Z0-9]+)\s+(\d{4})\/([0-9]{2}[A-Z]{3}[0-9]{0,4})/i
    );
    if (bagMatch) {
      const sec = ensureSection();
      currentSection = sec;
      const dest = bagMatch[1].toUpperCase();
      const airline = bagMatch[2].toUpperCase();
      const tag = bagMatch[3];
      const rawWt = bagMatch[4];
      const weight =
        rawWt && /^\d+$/.test(rawWt) ? parseInt(rawWt, 10) : null;
      const issuedByRaw = bagMatch[5].toUpperCase();
      const checkinStation = issuedByRaw.slice(0, 3);
      const checkinAgent =
        issuedByRaw.length > 3 ? issuedByRaw.slice(3) : issuedByRaw;
      const checkinTimeRaw = bagMatch[6];
      const checkinDate = bagMatch[7].toUpperCase();
      const { timeFormatted, timestamp } = parseDcsBagTimestamp(
        checkinTimeRaw,
        checkinDate
      );

      const detail: PnrCheckedBagDetail = {
        destination: dest,
        airline,
        tag,
        weight,
        issuedByRaw,
        checkinStation,
        checkinAgent,
        checkinTimeRaw,
        checkinTime: timeFormatted,
        checkinDate,
        checkinTimestamp: timestamp,
        statuses: [],
        isCancelled: false,
        isVolSep: false,
        isPriority: false,
        routingSummary: sec.routings.join(" | "),
      };
      sec.bags.push(detail);
      currentBag = detail;
      continue;
    }

    // Passenger name line (e.g. "DAO/DAOUDA MR" or "ATABEDU/ALVIN CHRISTIAN")
    if (
      /^[A-Z][A-Z\s'-]*\/[A-Z\s'-]+$/i.test(trimmed) ||
      (currentSection &&
        !currentSection.passengerName &&
        currentSection.bags.length === 0 &&
        !/^(NO\s+BAGGAGE|UNABLE|INVALID)/i.test(trimmed))
    ) {
      const sec = ensureSection();
      currentSection = sec;
      if (!sec.passengerName) {
        sec.passengerName = trimmed.replace(/\s+/g, " ").trim().toUpperCase();
      }
      continue;
    }
  }

  if (!pnr) return null;

  const passengerNames = Array.from(
    new Set(sections.map((s) => s.passengerName).filter(Boolean))
  );
  const allBags = sections.flatMap((s) => s.bags);

  return {
    pnr,
    passengerNames,
    sections,
    allBags,
    wincmd: generatePnrBtWincmdCommand(pnr),
    updatedAt: new Date().toISOString(),
  };
}

export interface PnrBtParseResult {
  records: PnrBagCheckinRecord[];
  blocksCount: number;
  bagsParsedCount: number;
  cancelledCount: number;
  volSepCount: number;
}

export function parsePnrBtOutputFile(content: string): PnrBtParseResult {
  const normalized = (content || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawChunks = normalized.split("\f");

  const blocks: string[][] = [];
  for (const chunk of rawChunks) {
    const lines = chunk.split("\n");
    let current: string[] = [];
    for (const line of lines) {
      const trimmed = line.replace(/\u00AB/g, "").trim();
      if (/^(?:PTR)?\*([A-Z0-9]{5,8})\*BT\b/i.test(trimmed)) {
        if (current.some((l) => l.trim().length > 0)) {
          blocks.push(current);
        }
        current = [line];
      } else {
        current.push(line);
      }
    }
    if (current.some((l) => l.trim().length > 0)) {
      blocks.push(current);
    }
  }

  const byPnr = new Map<string, PnrBagCheckinRecord>();
  let blocksCount = 0;

  for (const block of blocks) {
    const parsed = parseSinglePnrBtBlock(block);
    if (!parsed) continue;
    blocksCount++;
    const existing = byPnr.get(parsed.pnr);
    if (!existing) {
      byPnr.set(parsed.pnr, parsed);
    } else {
      // Merge sections across blocks if the same PNR appears multiple times
      const seenTags = new Set(existing.allBags.map((b) => `${b.tag}|${b.routingSummary || ""}`));
      const mergedSections = [...existing.sections];
      for (const sec of parsed.sections) {
        const key = `${sec.routings.join("|")}::${sec.bags.map((b) => b.tag).join(",")}`;
        const dup = mergedSections.some(
          (es) => `${es.routings.join("|")}::${es.bags.map((b) => b.tag).join(",")}` === key
        );
        if (!dup) mergedSections.push(sec);
      }
      const mergedBags = [...existing.allBags];
      for (const b of parsed.allBags) {
        const k = `${b.tag}|${b.routingSummary || ""}`;
        if (!seenTags.has(k)) {
          seenTags.add(k);
          mergedBags.push(b);
        }
      }
      byPnr.set(parsed.pnr, {
        ...parsed,
        passengerNames: Array.from(
          new Set([...existing.passengerNames, ...parsed.passengerNames])
        ),
        sections: mergedSections,
        allBags: mergedBags,
      });
    }
  }

  const records = Array.from(byPnr.values()).sort((a, b) =>
    a.pnr.localeCompare(b.pnr)
  );
  let bagsParsedCount = 0;
  let cancelledCount = 0;
  let volSepCount = 0;
  for (const rec of records) {
    for (const bag of rec.allBags) {
      bagsParsedCount++;
      if (bag.isCancelled) cancelledCount++;
      if (bag.isVolSep) volSepCount++;
    }
  }

  return {
    records,
    blocksCount,
    bagsParsedCount,
    cancelledCount,
    volSepCount,
  };
}

export function loadStoredBagDetails(): Record<string, PnrBagCheckinRecord> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(BAG_PNR_BT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, PnrBagCheckinRecord>;
    }
    return {};
  } catch {
    return {};
  }
}

export function saveStoredBagDetails(
  map: Record<string, PnrBagCheckinRecord>
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BAG_PNR_BT_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent("kp-bag-details-updated"));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function upsertBagDetails(
  prev: Record<string, PnrBagCheckinRecord>,
  incoming: PnrBagCheckinRecord[]
): Record<string, PnrBagCheckinRecord> {
  const next = { ...prev };
  for (const rec of incoming) {
    const key = normalizePnrCode(rec.pnr);
    if (!key) continue;
    next[key] = { ...rec, pnr: key };
  }
  return next;
}

export function clearStoredBagDetails(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(BAG_PNR_BT_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent("kp-bag-details-updated"));
  } catch {
    // Ignore
  }
}

function normalizeFlightNum(num?: string): string {
  return (num || "").trim().replace(/^0+(?=\d)/, "").toUpperCase();
}

function normalizePersonName(name?: string): string {
  return (name || "")
    .toUpperCase()
    .replace(/\b(MR|MRS|MS|MISS|MSTR|DR|PROF)\b/g, "")
    .replace(/[^A-Z]/g, "");
}

function selectRelevantPnrSections(
  record: PnrBagCheckinRecord,
  flight: ManifestFlight,
  pax: ManifestPassenger
): PnrBagRoutingSection[] {
  if (record.sections.length === 0) return [];
  if (record.sections.length === 1) return record.sections;

  const targetFlightNum = normalizeFlightNum(flight.flightNumber);
  const targetAirline = (flight.airline || "KP").toUpperCase();
  const paxTags = new Set((pax.bags || []).map((b) => b.tag));

  // Prefer sections whose bag tags match manifest bag tags OR whose routing includes current flight
  const tagMatched = record.sections.filter((sec) =>
    sec.bags.some((b) => paxTags.has(b.tag))
  );
  if (tagMatched.length > 0) return tagMatched;

  const flightMatched = record.sections.filter((sec) =>
    sec.routingLegs.some(
      (leg) =>
        leg.airline === targetAirline &&
        normalizeFlightNum(leg.flightNumber) === targetFlightNum
    )
  );
  if (flightMatched.length > 0) return flightMatched;

  const dest = (pax.baggageDestination || pax.destination || "").toUpperCase();
  const destMatched = record.sections.filter((sec) =>
    sec.bags.some((b) => b.destination === dest)
  );
  if (destMatched.length > 0) return destMatched;

  // Fallback: match by passenger name if multiple passengers share PNR
  const paxNorm = normalizePersonName(`${pax.lastName}${pax.firstName}`);
  const nameMatched = record.sections.filter((sec) => {
    const sn = normalizePersonName(sec.passengerName);
    return sn && paxNorm && (sn.includes(paxNorm.slice(0, 6)) || paxNorm.includes(sn.slice(0, 6)));
  });
  return nameMatched.length > 0 ? nameMatched : record.sections;
}

export interface ReconciledPassengerBaggage {
  bags: ManifestBagItem[]; // active + CXLD bags combined for display
  activeBagsCount: number;
  activeTotalWeight: number;
  cancelledBagsCount: number;
  volSepBagsCount: number;
  priorityBagsCount: number;
  excessMarkedCount: number;
  excessMarkedWeight: number;
  excessBagTags: string[];
  hasPnrBtDetail: boolean;
  pnrBtRecord?: PnrBagCheckinRecord;
  matchedSections: PnrBagRoutingSection[];
  checkinStations: string[];
  checkinAgents: string[];
}

export function reconcilePassengerBaggage(
  pax: ManifestPassenger,
  flight: ManifestFlight,
  bagDetailsMap: Record<string, PnrBagCheckinRecord>
): ReconciledPassengerBaggage {
  const pnr = normalizePnrCode(pax.pnr);
  const pnrBtRecord = pnr ? bagDetailsMap[pnr] : undefined;
  const manifestBags = pax.bags || [];

  if (!pnrBtRecord) {
    // Fallback strictly to manifest baggage info + last-checked excess tagging
    const excessEval = identifyPassengerExcessBags(
      manifestBags,
      pax.allowedBagsCount,
      pax.allowedTotalWeight
    );
    const enrichedBags: ManifestBagItem[] = manifestBags.map((b) => ({
      ...b,
      fromPnrBt: false,
      isExcessMarked: excessEval.excessBagTags.has(b.tag),
      excessReason: excessEval.excessReasonsByTag.get(b.tag),
    }));

    return {
      bags: enrichedBags,
      activeBagsCount: Math.max(
        manifestBags.length,
        pax.bagsDeclaredCount || 0,
        pax.bagsTotalDeclaredLine?.count || 0
      ),
      activeTotalWeight: pax.totalBagWeight,
      cancelledBagsCount: 0,
      volSepBagsCount: 0,
      priorityBagsCount: enrichedBags.filter((b) => b.marker === "P").length,
      excessMarkedCount: excessEval.excessBagTags.size,
      excessMarkedWeight: enrichedBags
        .filter((b) => b.isExcessMarked)
        .reduce((s, b) => s + (b.weight || 0), 0),
      excessBagTags: Array.from(excessEval.excessBagTags),
      hasPnrBtDetail: false,
      matchedSections: [],
      checkinStations: [],
      checkinAgents: [],
    };
  }

  const matchedSections = selectRelevantPnrSections(pnrBtRecord, flight, pax);
  const pnrBagsByTag = new Map<string, PnrCheckedBagDetail>();
  for (const sec of matchedSections) {
    for (const b of sec.bags) {
      pnrBagsByTag.set(b.tag, b);
    }
  }
  // Also allow enrichment from any section in the PNR if tag matches manifest directly
  for (const b of pnrBtRecord.allBags) {
    if (!pnrBagsByTag.has(b.tag) && manifestBags.some((mb) => mb.tag === b.tag)) {
      pnrBagsByTag.set(b.tag, b);
    }
  }

  const combinedMap = new Map<string, ManifestBagItem>();

  // 1. Start with manifest bags enriched with *PNR*BT metadata
  for (const mb of manifestBags) {
    const bt = pnrBagsByTag.get(mb.tag);
    combinedMap.set(mb.tag, {
      ...mb,
      weight: bt?.weight !== null && bt?.weight !== undefined ? bt.weight : mb.weight,
      statuses: bt?.statuses,
      isCancelled: bt?.isCancelled || false,
      isVolSep: bt?.isVolSep || false,
      isPriority: bt?.isPriority || mb.marker === "P",
      checkinStation: bt?.checkinStation,
      checkinAgent: bt?.issuedByRaw,
      checkinTime: bt?.checkinTime,
      checkinDate: bt?.checkinDate,
      checkinTimestamp: bt?.checkinTimestamp,
      fromPnrBt: Boolean(bt),
    });
  }

  // 2. Inject bags from matched *PNR*BT sections that were deleted (CXLD) or absent from manifest
  for (const bt of pnrBagsByTag.values()) {
    if (combinedMap.has(bt.tag)) continue;
    // Inject CXLD bags explicitly (and VOLSEP if absent from active leg manifest)
    if (bt.isCancelled || bt.isVolSep) {
      combinedMap.set(bt.tag, {
        tag: bt.tag,
        weight: bt.weight ?? 0,
        hasMissingWeight: bt.weight === null,
        marker: bt.isPriority ? "P" : undefined,
        destination: bt.destination,
        carrier: bt.airline,
        statuses: bt.statuses,
        isCancelled: bt.isCancelled,
        isVolSep: bt.isVolSep,
        isPriority: bt.isPriority,
        checkinStation: bt.checkinStation,
        checkinAgent: bt.issuedByRaw,
        checkinTime: bt.checkinTime,
        checkinDate: bt.checkinDate,
        checkinTimestamp: bt.checkinTimestamp,
        fromPnrBt: true,
      });
    }
  }

  const combinedList = Array.from(combinedMap.values()).sort((a, b) => {
    const ta = a.checkinTimestamp || Number.MAX_SAFE_INTEGER;
    const tb = b.checkinTimestamp || Number.MAX_SAFE_INTEGER;
    if (ta !== tb) return ta - tb;
    return a.tag.localeCompare(b.tag);
  });

  // 3. Identify excess among active (non-CXLD) bags strictly from latest check-ins
  const excessEval = identifyPassengerExcessBags(
    combinedList,
    pax.allowedBagsCount,
    pax.allowedTotalWeight
  );

  const finalBags: ManifestBagItem[] = combinedList.map((b) => {
    const isExcess = !b.isCancelled && excessEval.excessBagTags.has(b.tag);
    return {
      ...b,
      isExcessMarked: isExcess,
      excessReason: isExcess ? excessEval.excessReasonsByTag.get(b.tag) : undefined,
    };
  });

  const activeBags = finalBags.filter((b) => !b.isCancelled);
  const activeTotalWeight =
    activeBags.reduce((s, b) => s + (b.weight || 0), 0) ||
    (activeBags.length === 0 ? 0 : pax.totalBagWeight);

  const checkinStations = Array.from(
    new Set(finalBags.map((b) => b.checkinStation).filter(Boolean) as string[])
  ).sort();
  const checkinAgents = Array.from(
    new Set(finalBags.map((b) => b.checkinAgent).filter(Boolean) as string[])
  ).sort();

  return {
    bags: finalBags,
    activeBagsCount: activeBags.length,
    activeTotalWeight,
    cancelledBagsCount: finalBags.filter((b) => b.isCancelled).length,
    volSepBagsCount: finalBags.filter((b) => b.isVolSep).length,
    priorityBagsCount: finalBags.filter((b) => b.isPriority).length,
    excessMarkedCount: excessEval.excessBagTags.size,
    excessMarkedWeight: finalBags
      .filter((b) => b.isExcessMarked)
      .reduce((s, b) => s + (b.weight || 0), 0),
    excessBagTags: Array.from(excessEval.excessBagTags),
    hasPnrBtDetail: true,
    pnrBtRecord,
    matchedSections,
    checkinStations,
    checkinAgents,
  };
}

export interface BagExcessAuditRow {
  id: string;
  date: string;
  dateSortOrder: number;
  flightId: string;
  flightLabel: string;
  origin: string;
  destination: string;
  pax: ManifestPassenger;
  flight: ManifestFlight;
  reconciled: ReconciledPassengerBaggage;
}

export interface BagItemAuditRow {
  id: string;
  bagTag: string;
  bag: ManifestBagItem;
  date: string;
  dateSortOrder: number;
  flightId: string;
  flightLabel: string;
  legFlights?: string[];
  origin: string;
  destination: string;
  fullRouting?: string;
  pax: ManifestPassenger;
  flight: ManifestFlight;
  reconciled: ReconciledPassengerBaggage;
}

const pdfAutoTable = (
  doc: jsPDF,
  options: Parameters<typeof autoTableImport>[1]
) => {
  const fn =
    (autoTableImport as unknown as {
      default?: typeof autoTableImport;
    }).default || autoTableImport;
  return fn(doc, options);
};

export function exportBagExcessListToPDF(params: {
  rows: BagItemAuditRow[];
  scopeLabel: string;
  language?: "fr" | "en";
}) {
  const { rows, scopeLabel, language = "fr" } = params;
  const isEn = language === "en";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  doc.setFillColor(50, 27, 10);
  doc.rect(0, 0, 297, 30, "F");
  doc.setFillColor(232, 156, 29);
  doc.rect(0, 28, 297, 2, "F");

  doc.setTextColor(247, 186, 66);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(
    isEn
      ? "ASKY Airlines - Baggage & Excess List (*PNR*BT)"
      : "ASKY Airlines - Liste Bagages & Excédents (*PNR*BT)",
    14,
    13
  );

  doc.setTextColor(243, 233, 216);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(`${scopeLabel} · ${rows.length} ${isEn ? "bags" : "bagages"}`, 14, 21);

  pdfAutoTable(doc, {
    startY: 36,
    margin: { left: 12, right: 12 },
    theme: "striped",
    styles: { fontSize: 7.5, cellPadding: 2, textColor: [31, 18, 9] },
    headStyles: { fillColor: [76, 40, 18], textColor: [247, 186, 66], fontStyle: "bold" },
    head: [
      [
        isEn ? "Bag No." : "N° Bagage",
        isEn ? "Status" : "Statut",
        isEn ? "Weight" : "Poids",
        isEn ? "Origin" : "Origine",
        isEn ? "Final Dest." : "Destination finale",
        isEn ? "Passenger / PNR" : "Passager / PNR",
        isEn ? "Flight / Date" : "Vol / Date",
        isEn ? "Check-in" : "Enregistrement",
        "EMD",
      ],
    ],
    body: rows.map((r) => {
      const p = r.pax;
      const b = r.bag;
      const statuses = [
        b.isCancelled ? "CXLD" : "",
        b.isVolSep ? "VOLSEP" : "",
        b.isPriority ? "PRIORITY" : "",
        b.isExcessMarked && !b.isCancelled ? (isEn ? "EXCESS" : "EXCES") : "",
      ]
        .filter(Boolean)
        .join(", ");

      return [
        `${b.carrier || "KP"} ${b.tag}`,
        statuses || (b.fromPnrBt ? "OK" : isEn ? "Manifest" : "Manifeste"),
        b.hasMissingWeight ? "N/D" : `${b.weight} kg`,
        r.origin || "-",
        b.destination || r.destination || "-",
        `${p.fullNameDisplay}\n${p.pnr || "-"}`,
        `${r.flightLabel}\n${normalizeDcsFlightDate(r.date)}`,
        b.checkinAgent
          ? `${b.checkinStation || r.origin} (${resolveAgentDisplayName({
              compositeCode: b.checkinAgent,
              station: b.checkinStation || r.origin,
            })})\n${b.checkinTime || ""} ${b.checkinDate || ""}`.trim()
          : `${r.origin} (${isEn ? "Manifest" : "Manifeste"})`,
        p.emdNumbers.join(", ") || "-",
      ];
    }),
  });

  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120, 90, 65);
    doc.text(
      `ASKY Airlines · Bag & Excess · Page ${i}/${pageCount}`,
      14,
      203
    );
  }

  doc.save(`ASKY_Bagages_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export interface BagStationSummaryRow {
  station: string;
  flightsCount: number;
  paxCount: number;
  totalBags: number;
  activeBags: number;
  cancelledBags: number;
  volSepBags: number;
  priorityBags: number;
  totalWeightKg: number;
  excessPieces: number;
  excessWeightKg: number;
  infantPax: number;
  coveredEmdPax: number;
  uncoveredExcessPax: number;
}

export function exportBagExcessStationSummaryToPDF(params: {
  stations: BagStationSummaryRow[];
  scopeLabel: string;
  language?: "fr" | "en";
}) {
  const { stations, scopeLabel, language = "fr" } = params;
  const isEn = language === "en";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  const totals = stations.reduce(
    (acc, s) => {
      acc.flightsCount += s.flightsCount;
      acc.paxCount += s.paxCount;
      acc.totalBags += s.totalBags;
      acc.activeBags += s.activeBags;
      acc.cancelledBags += s.cancelledBags;
      acc.volSepBags += s.volSepBags;
      acc.priorityBags += s.priorityBags;
      acc.totalWeightKg += s.totalWeightKg;
      acc.excessPieces += s.excessPieces;
      acc.excessWeightKg += s.excessWeightKg;
      acc.infantPax += s.infantPax;
      acc.coveredEmdPax += s.coveredEmdPax;
      acc.uncoveredExcessPax += s.uncoveredExcessPax;
      return acc;
    },
    {
      flightsCount: 0,
      paxCount: 0,
      totalBags: 0,
      activeBags: 0,
      cancelledBags: 0,
      volSepBags: 0,
      priorityBags: 0,
      totalWeightKg: 0,
      excessPieces: 0,
      excessWeightKg: 0,
      infantPax: 0,
      coveredEmdPax: 0,
      uncoveredExcessPax: 0,
    }
  );

  // Header band
  doc.setFillColor(50, 27, 10);
  doc.rect(0, 0, 297, 30, "F");
  doc.setFillColor(232, 156, 29);
  doc.rect(0, 28, 297, 2, "F");

  doc.setTextColor(247, 186, 66);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(
    isEn
      ? "ASKY Airlines - General Baggage & Excess Station Report"
      : "ASKY Airlines - Rapport Général Bagages & Excédents par Station",
    14,
    13
  );

  doc.setTextColor(243, 233, 216);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(
    `${scopeLabel} · ${stations.length} stations · ${totals.totalBags} ${
      isEn ? "bags" : "bagages"
    } · ${totals.totalWeightKg.toLocaleString("fr-FR")} kg`,
    14,
    21
  );

  // Compact KPI summary strip
  const kpiBoxes = [
    {
      label: isEn ? "Stations" : "Stations",
      value: String(stations.length),
    },
    {
      label: isEn ? "Active / Total Bags" : "Actifs / Total",
      value: `${totals.activeBags} / ${totals.totalBags}`,
    },
    {
      label: isEn ? "Total Weight" : "Poids Total",
      value: `${totals.totalWeightKg.toLocaleString("fr-FR")} kg`,
    },
    {
      label: isEn ? "Excess Pcs / Kg" : "Excédents",
      value: `${totals.excessPieces} pcs (${totals.excessWeightKg} kg)`,
    },
    {
      label: "CXLD / VOLSEP",
      value: `${totals.cancelledBags} / ${totals.volSepBags}`,
    },
    {
      label: isEn ? "EMD / Uncovered" : "EMD / Écarts",
      value: `${totals.coveredEmdPax} / ${totals.uncoveredExcessPax}`,
    },
  ];

  const boxWidth = 43.5;
  const gap = 2.4;
  kpiBoxes.forEach((box, idx) => {
    const x = 12 + idx * (boxWidth + gap);
    doc.setFillColor(250, 247, 242);
    doc.setDrawColor(230, 215, 195);
    doc.roundedRect(x, 34, boxWidth, 14, 2, 2, "FD");
    doc.setTextColor(140, 82, 20);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.text(box.label.toUpperCase(), x + 2.5, 39);
    doc.setTextColor(50, 27, 10);
    doc.setFontSize(9.5);
    doc.text(box.value, x + 2.5, 45);
  });

  pdfAutoTable(doc, {
    startY: 53,
    margin: { left: 12, right: 12 },
    theme: "striped",
    styles: { fontSize: 7.5, cellPadding: 2.2, textColor: [31, 18, 9] },
    headStyles: {
      fillColor: [76, 40, 18],
      textColor: [247, 186, 66],
      fontStyle: "bold",
    },
    footStyles: {
      fillColor: [50, 27, 10],
      textColor: [247, 186, 66],
      fontStyle: "bold",
    },
    columnStyles: {
      0: { fontStyle: "bold", halign: "left" },
      1: { halign: "right" },
      2: { halign: "right" },
      3: { halign: "right" },
      4: { halign: "right" },
      5: { halign: "right" },
      6: { halign: "right" },
      7: { halign: "right" },
      8: { halign: "right" },
      9: { halign: "right" },
      10: { halign: "right" },
      11: { halign: "right" },
      12: { halign: "right" },
    },
    head: [
      [
        "Station",
        isEn ? "Flights" : "Vols",
        "Pax",
        isEn ? "Total" : "Total",
        isEn ? "Active" : "Actifs",
        "CXLD",
        "VOLSEP",
        isEn ? "Weight (kg)" : "Poids (kg)",
        isEn ? "Excess Pcs" : "Exc. (pcs)",
        isEn ? "Excess Kg" : "Exc. (kg)",
        "INF",
        "EMD",
        isEn ? "Uncovered" : "Écarts",
      ],
    ],
    body: stations.map((s) => [
      s.station,
      String(s.flightsCount),
      String(s.paxCount),
      String(s.totalBags),
      String(s.activeBags),
      String(s.cancelledBags),
      String(s.volSepBags),
      s.totalWeightKg.toLocaleString("fr-FR"),
      String(s.excessPieces),
      s.excessWeightKg.toLocaleString("fr-FR"),
      String(s.infantPax),
      String(s.coveredEmdPax),
      String(s.uncoveredExcessPax),
    ]),
    foot: [
      [
        isEn ? "TOTAL" : "TOTAL GÉNÉRAL",
        String(totals.flightsCount),
        String(totals.paxCount),
        String(totals.totalBags),
        String(totals.activeBags),
        String(totals.cancelledBags),
        String(totals.volSepBags),
        totals.totalWeightKg.toLocaleString("fr-FR"),
        String(totals.excessPieces),
        totals.excessWeightKg.toLocaleString("fr-FR"),
        String(totals.infantPax),
        String(totals.coveredEmdPax),
        String(totals.uncoveredExcessPax),
      ],
    ],
  });

  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120, 90, 65);
    doc.text(
      `ASKY Airlines · ${
        isEn ? "Station Baggage Report" : "Rapport Général Stations Bagages"
      } · Page ${i}/${pageCount}`,
      14,
      203
    );
  }

  doc.save(
    `ASKY_Rapport_Stations_Bagages_${new Date().toISOString().slice(0, 10)}.pdf`
  );
}

export function exportBagExcessListToExcel(params: {
  rows: BagItemAuditRow[];
  language?: "fr" | "en";
}) {
  const { rows, language = "fr" } = params;
  const isEn = language === "en";
  const wb = XLSX.utils.book_new();

  const sheetRows = rows.map((r) => {
    const p = r.pax;
    const b = r.bag;
    const rec = r.reconciled;
    return {
      [isEn ? "Bag Number" : "N° Bagage"]: b.tag,
      [isEn ? "Carrier" : "Compagnie"]: b.carrier || "KP",
      [isEn ? "Weight (kg)" : "Poids (kg)"]: b.weight,
      [isEn ? "Bag Dest." : "Dest. Bagage"]: b.destination || r.destination,
      CXLD: b.isCancelled ? "OUI" : "NON",
      VOLSEP: b.isVolSep ? "OUI" : "NON",
      PRIORITY: b.isPriority ? "OUI" : "NON",
      [isEn ? "Excess Flag" : "Excédent"]: b.isExcessMarked && !b.isCancelled ? "OUI" : "NON",
      [isEn ? "Excess Reason" : "Motif Excédent"]: b.excessReason || "",
      [isEn ? "Check-in Station" : "Station Enreg."]: b.checkinStation || "",
      [isEn ? "Check-in Agent" : "Agent Enreg."]: b.checkinAgent
        ? resolveAgentDisplayName({
            compositeCode: b.checkinAgent,
            station: b.checkinStation || r.origin,
          })
        : "",
      [isEn ? "Check-in Time" : "Heure Enreg."]: b.checkinTime || "",
      [isEn ? "Check-in Date" : "Date Enreg."]: b.checkinDate || "",
      [isEn ? "Passenger" : "Passager"]: p.fullNameDisplay,
      PNR: p.pnr || "",
      [isEn ? "Seat" : "Siège"]: p.seat || "",
      [isEn ? "Cabin" : "Cabine"]: p.cabinClass,
      Infant: p.hasInfant ? "OUI" : "NON",
      WB: p.isWebCheckin ? "OUI" : "NON",
      [isEn ? "Flight" : "Vol"]: r.flightLabel,
      [isEn ? "Flight Date" : "Date Vol"]: normalizeDcsFlightDate(r.date),
      [isEn ? "Origin" : "Départ"]: r.origin,
      [isEn ? "Pax Dest." : "Dest. Pax"]: r.destination,
      [isEn ? "Pax Active Bags" : "Total Bagages Pax"]: rec.activeBagsCount,
      [isEn ? "Pax Total Kg" : "Total Poids Pax"]: rec.activeTotalWeight,
      [isEn ? "Allowed Pcs" : "Franchise Pcs"]: p.allowedBagsCount,
      [isEn ? "Allowed Kg" : "Franchise Kg"]: p.allowedTotalWeight,
      [isEn ? "Compliance" : "Conformité"]: p.baggageCompliance,
      EMDs: p.emdNumbers.join(", "),
    };
  });

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(sheetRows.length > 0 ? sheetRows : [{ Info: "-" }]),
    isEn ? "Bags & Excess" : "Bagages & Excédents"
  );
  XLSX.writeFile(
    wb,
    `ASKY_Bagages_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}
