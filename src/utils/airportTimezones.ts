/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AIRPORT_COORDINATES } from "./airportCoordinates";

interface TimezoneEntry {
  offsetMin: number; // Standard (non-DST) UTC offset in minutes
  iana?: string; // Only needed for DST-observing stations
}

const FIXED_AIRPORT_OFFSETS: Record<string, TimezoneEntry> = {
  // UTC-1 (Cap-Vert)
  RAI: { offsetMin: -60 },
  SID: { offsetMin: -60 },
  VXE: { offsetMin: -60 },
  BVC: { offsetMin: -60 },
  SFL: { offsetMin: -60 },

  // UTC+0 (Togo, Côte d'Ivoire, Ghana, Burkina Faso, Mali, Guinée, Sierra Leone, Liberia, Gambie, Sénégal, Guinée-Bissau, Mauritanie, São Tomé)
  LFW: { offsetMin: 0 },
  LRL: { offsetMin: 0 },
  ABJ: { offsetMin: 0 },
  BYK: { offsetMin: 0 },
  SPY: { offsetMin: 0 },
  HGO: { offsetMin: 0 },
  DJO: { offsetMin: 0 },
  ACC: { offsetMin: 0 },
  KMS: { offsetMin: 0 },
  TML: { offsetMin: 0 },
  TKD: { offsetMin: 0 },
  OUA: { offsetMin: 0 },
  BOY: { offsetMin: 0 },
  BKO: { offsetMin: 0 },
  GAQ: { offsetMin: 0 },
  TOM: { offsetMin: 0 },
  MZI: { offsetMin: 0 },
  CKY: { offsetMin: 0 },
  KNN: { offsetMin: 0 },
  LEK: { offsetMin: 0 },
  NZE: { offsetMin: 0 },
  FNA: { offsetMin: 0 },
  ROB: { offsetMin: 0 },
  MLW: { offsetMin: 0 },
  BJL: { offsetMin: 0 },
  DSS: { offsetMin: 0 },
  DKR: { offsetMin: 0 },
  ZIG: { offsetMin: 0 },
  CSK: { offsetMin: 0 },
  OXB: { offsetMin: 0 },
  NKC: { offsetMin: 0 },
  NDB: { offsetMin: 0 },
  TMS: { offsetMin: 0 },

  // UTC+1 (Bénin, Nigeria, Niger, Cameroun, Gabon, Guinée Éq., RCA, Tchad, Congo, RDC Ouest, Angola, Maghreb)
  COO: { offsetMin: 60 },
  PKO: { offsetMin: 60 },
  LOS: { offsetMin: 60 },
  ABV: { offsetMin: 60 },
  KAN: { offsetMin: 60 },
  PHC: { offsetMin: 60 },
  BNI: { offsetMin: 60 },
  ENU: { offsetMin: 60 },
  CBQ: { offsetMin: 60 },
  QOW: { offsetMin: 60 },
  QUO: { offsetMin: 60 },
  ILR: { offsetMin: 60 },
  ABB: { offsetMin: 60 },
  YOL: { offsetMin: 60 },
  MIU: { offsetMin: 60 },
  SKO: { offsetMin: 60 },
  KAD: { offsetMin: 60 },
  IBA: { offsetMin: 60 },
  QRW: { offsetMin: 60 },
  JOS: { offsetMin: 60 },
  NIM: { offsetMin: 60 },
  AJY: { offsetMin: 60 },
  ZND: { offsetMin: 60 },
  MFQ: { offsetMin: 60 },
  DLA: { offsetMin: 60 },
  NSI: { offsetMin: 60 },
  GOU: { offsetMin: 60 },
  MVR: { offsetMin: 60 },
  BFX: { offsetMin: 60 },
  NGE: { offsetMin: 60 },
  LBV: { offsetMin: 60 },
  POG: { offsetMin: 60 },
  MVB: { offsetMin: 60 },
  OYE: { offsetMin: 60 },
  SSG: { offsetMin: 60 },
  BSG: { offsetMin: 60 },
  BGF: { offsetMin: 60 },
  NDJ: { offsetMin: 60 },
  MQQ: { offsetMin: 60 },
  SRH: { offsetMin: 60 },
  AEH: { offsetMin: 60 },
  BZV: { offsetMin: 60 },
  PNR: { offsetMin: 60 },
  DIS: { offsetMin: 60 },
  OLL: { offsetMin: 60 },
  FIH: { offsetMin: 60 }, // Kinshasa UTC+1
  FKI: { offsetMin: 60 }, // Kisangani UTC+1
  MJM: { offsetMin: 60 }, // Mbuji-Mayi UTC+1
  KGA: { offsetMin: 60 }, // Kananga UTC+1
  LAD: { offsetMin: 60 },
  NBJ: { offsetMin: 60 },
  CAB: { offsetMin: 60 },
  SDD: { offsetMin: 60 },
  CMN: { offsetMin: 60 },
  RAK: { offsetMin: 60 },
  AGA: { offsetMin: 60 },
  RBA: { offsetMin: 60 },
  TNG: { offsetMin: 60 },
  ALG: { offsetMin: 60 },
  ORN: { offsetMin: 60 },
  TUN: { offsetMin: 60 },
  DJE: { offsetMin: 60 },

  // UTC+2 (RDC Est/Sud, Rwanda, Burundi, Afrique Australe, Soudan, Libye)
  FBM: { offsetMin: 120 }, // Lubumbashi UTC+2
  KWZ: { offsetMin: 120 }, // Kolwezi UTC+2
  GOM: { offsetMin: 120 }, // Goma UTC+2
  BKY: { offsetMin: 120 }, // Bukavu UTC+2
  KGL: { offsetMin: 120 },
  BJM: { offsetMin: 120 },
  JUB: { offsetMin: 120 },
  KRT: { offsetMin: 120 },
  PZU: { offsetMin: 120 },
  JNB: { offsetMin: 120 },
  CPT: { offsetMin: 120 },
  DUR: { offsetMin: 120 },
  LUN: { offsetMin: 120 },
  NLA: { offsetMin: 120 },
  LVI: { offsetMin: 120 },
  HRE: { offsetMin: 120 },
  VFA: { offsetMin: 120 },
  LLW: { offsetMin: 120 },
  BLZ: { offsetMin: 120 },
  MPM: { offsetMin: 120 },
  BEW: { offsetMin: 120 },
  GBE: { offsetMin: 120 },
  WDH: { offsetMin: 120 },
  MJI: { offsetMin: 120 },

  // UTC+3 (Afrique de l'Est, Océan Indien Ouest, Turquie, Golfe Ouest)
  ADD: { offsetMin: 180 },
  DIR: { offsetMin: 180 },
  BJR: { offsetMin: 180 },
  NBO: { offsetMin: 180 },
  MBA: { offsetMin: 180 },
  EBB: { offsetMin: 180 },
  DAR: { offsetMin: 180 },
  ZNZ: { offsetMin: 180 },
  JRO: { offsetMin: 180 },
  TNR: { offsetMin: 180 },
  HAH: { offsetMin: 180 },
  DZA: { offsetMin: 180 },
  DJI: { offsetMin: 180 },
  MGQ: { offsetMin: 180 },
  ASM: { offsetMin: 180 },
  IST: { offsetMin: 180 },
  DOH: { offsetMin: 180 },
  JED: { offsetMin: 180 },
  DMM: { offsetMin: 180 },
  RUH: { offsetMin: 180 },
  MED: { offsetMin: 180 },
  KWI: { offsetMin: 180 },
  AMM: { offsetMin: 180 },

  // UTC+4 (Océan Indien Est, EAU)
  MRU: { offsetMin: 240 },
  SEZ: { offsetMin: 240 },
  RUN: { offsetMin: 240 },
  DXB: { offsetMin: 240 },
  AUH: { offsetMin: 240 },
  SHJ: { offsetMin: 240 },

  // Amérique du Sud
  GRU: { offsetMin: -180 },

  // DST-observing stations (Europe, Égypte, Liban, Amérique du Nord)
  LHR: { offsetMin: 0, iana: "Europe/London" },
  LGW: { offsetMin: 0, iana: "Europe/London" },
  MAN: { offsetMin: 0, iana: "Europe/London" },
  LIS: { offsetMin: 0, iana: "Europe/Lisbon" },
  CDG: { offsetMin: 60, iana: "Europe/Paris" },
  ORY: { offsetMin: 60, iana: "Europe/Paris" },
  LYS: { offsetMin: 60, iana: "Europe/Paris" },
  MRS: { offsetMin: 60, iana: "Europe/Paris" },
  NCE: { offsetMin: 60, iana: "Europe/Paris" },
  TLS: { offsetMin: 60, iana: "Europe/Paris" },
  BRU: { offsetMin: 60, iana: "Europe/Brussels" },
  FRA: { offsetMin: 60, iana: "Europe/Berlin" },
  MUC: { offsetMin: 60, iana: "Europe/Berlin" },
  AMS: { offsetMin: 60, iana: "Europe/Amsterdam" },
  GVA: { offsetMin: 60, iana: "Europe/Zurich" },
  ZRH: { offsetMin: 60, iana: "Europe/Zurich" },
  FCO: { offsetMin: 60, iana: "Europe/Rome" },
  MXP: { offsetMin: 60, iana: "Europe/Rome" },
  MAD: { offsetMin: 60, iana: "Europe/Madrid" },
  BCN: { offsetMin: 60, iana: "Europe/Madrid" },
  VIE: { offsetMin: 60, iana: "Europe/Vienna" },
  ATH: { offsetMin: 120, iana: "Europe/Athens" },
  CAI: { offsetMin: 120, iana: "Africa/Cairo" },
  HBE: { offsetMin: 120, iana: "Africa/Cairo" },
  BEY: { offsetMin: 120, iana: "Asia/Beirut" },
  IAD: { offsetMin: -300, iana: "America/New_York" },
  JFK: { offsetMin: -300, iana: "America/New_York" },
  EWR: { offsetMin: -300, iana: "America/New_York" },
  ATL: { offsetMin: -300, iana: "America/New_York" },
  MIA: { offsetMin: -300, iana: "America/New_York" },
  BOS: { offsetMin: -300, iana: "America/New_York" },
  YYZ: { offsetMin: -300, iana: "America/Toronto" },
  YUL: { offsetMin: -300, iana: "America/Toronto" },
  ORD: { offsetMin: -360, iana: "America/Chicago" },
};

const COUNTRY_FALLBACK_OFFSETS: Record<string, number> = {
  Togo: 0,
  "Côte d'Ivoire": 0,
  Ghana: 0,
  "Burkina Faso": 0,
  Mali: 0,
  Guinée: 0,
  "Sierra Leone": 0,
  Liberia: 0,
  Gambie: 0,
  Sénégal: 0,
  "Guinée-Bissau": 0,
  Mauritanie: 0,
  "São Tomé": 0,
  "Cap-Vert": -60,
  Bénin: 60,
  Nigeria: 60,
  Niger: 60,
  Cameroun: 60,
  Gabon: 60,
  "Guinée Éq.": 60,
  RCA: 60,
  Tchad: 60,
  Congo: 60,
  Angola: 60,
  Maroc: 60,
  Algérie: 60,
  Tunisie: 60,
  Rwanda: 120,
  Burundi: 120,
  "Afrique du Sud": 120,
  Zambie: 120,
  Zimbabwe: 120,
  Malawi: 120,
  Mozambique: 120,
  Botswana: 120,
  Namibie: 120,
  Soudan: 120,
  "Soudan du Sud": 120,
  Libye: 120,
  Égypte: 120,
  Éthiopie: 180,
  Kenya: 180,
  Ouganda: 180,
  Tanzanie: 180,
  Madagascar: 180,
  Comores: 180,
  Mayotte: 180,
  Djibouti: 180,
  Somalie: 180,
  Érythrée: 180,
  Turquie: 180,
  Qatar: 180,
  "Arabie Saoudite": 180,
  Koweït: 180,
  Jordanie: 180,
  Maurice: 240,
  Seychelles: 240,
  "La Réunion": 240,
  EAU: 240,
  Brésil: -180,
};

const DCS_MONTH_INDEX: Record<string, number> = {
  JAN: 0,
  FEB: 1,
  MAR: 2,
  APR: 3,
  MAY: 4,
  JUN: 5,
  JUL: 6,
  AUG: 7,
  SEP: 8,
  OCT: 9,
  NOV: 10,
  DEC: 11,
};

const dstOffsetCache = new Map<string, number>();

export function parseDcsDateParts(
  rawDate?: string,
  extractedYear = "26"
): { year: number; monthIndex: number; day: number } | null {
  const clean = (rawDate || "").trim().toUpperCase();
  const match = clean.match(/^(\d{1,2})([A-Z]{3})(\d{2,4})?$/);
  if (!match) return null;

  const day = parseInt(match[1], 10);
  const monthIndex = DCS_MONTH_INDEX[match[2]];
  if (!Number.isFinite(day) || day < 1 || day > 31 || monthIndex === undefined) {
    return null;
  }

  const yrStr = match[3] || extractedYear || "26";
  const yrNum = parseInt(yrStr, 10);
  const year = Number.isFinite(yrNum) ? (yrNum < 100 ? 2000 + yrNum : yrNum) : 2026;

  return { year, monthIndex, day };
}

function getIanaOffsetMinutesForDate(
  iana: string,
  year: number,
  monthIndex: number,
  day: number,
  fallbackOffset: number
): number {
  const cacheKey = `${iana}|${year}-${monthIndex + 1}-${day}`;
  const cached = dstOffsetCache.get(cacheKey);
  if (cached !== undefined) return cached;

  try {
    const probeUtc = new Date(Date.UTC(year, monthIndex, day, 12, 0, 0));
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: iana,
      timeZoneName: "shortOffset",
    });
    const parts = fmt.formatToParts(probeUtc);
    const tzPart = parts.find((p) => p.type === "timeZoneName")?.value || "";
    // Expected formats: "GMT", "UTC", "GMT+1", "GMT+2", "GMT-5", "GMT+05:30"
    if (/^(?:GMT|UTC)$/i.test(tzPart)) {
      dstOffsetCache.set(cacheKey, 0);
      return 0;
    }
    const m = tzPart.match(/(?:GMT|UTC)([+-])(\d{1,2})(?::?(\d{2}))?/i);
    if (m) {
      const sign = m[1] === "-" ? -1 : 1;
      const hrs = parseInt(m[2], 10) || 0;
      const mins = parseInt(m[3] || "0", 10) || 0;
      const offset = sign * (hrs * 60 + mins);
      dstOffsetCache.set(cacheKey, offset);
      return offset;
    }
  } catch {
    // Fallback to standard offset
  }

  dstOffsetCache.set(cacheKey, fallbackOffset);
  return fallbackOffset;
}

/**
 * Returns the local UTC offset in minutes for an IATA airport code
 * (e.g. LFW -> 0, NIM -> 60, ADD -> 180, RAI -> -60).
 */
export function getAirportUtcOffsetMinutes(
  airportCode?: string,
  dcsDate?: string,
  extractedYear = "26"
): number {
  const code = (airportCode || "").trim().toUpperCase();
  if (!code) return 0;

  const entry = FIXED_AIRPORT_OFFSETS[code];
  if (entry) {
    if (entry.iana && dcsDate) {
      const parts = parseDcsDateParts(dcsDate, extractedYear);
      if (parts) {
        return getIanaOffsetMinutesForDate(
          entry.iana,
          parts.year,
          parts.monthIndex,
          parts.day,
          entry.offsetMin
        );
      }
    }
    return entry.offsetMin;
  }

  const geo = AIRPORT_COORDINATES[code];
  if (geo?.country && COUNTRY_FALLBACK_OFFSETS[geo.country] !== undefined) {
    return COUNTRY_FALLBACK_OFFSETS[geo.country];
  }

  return 0;
}

export function formatUtcOffsetLabel(offsetMinutes: number): string {
  if (offsetMinutes === 0) return "UTC+0";
  const sign = offsetMinutes > 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  const hrs = Math.floor(abs / 60);
  const mins = abs % 60;
  return mins === 0
    ? `UTC${sign}${hrs}`
    : `UTC${sign}${hrs}:${String(mins).padStart(2, "0")}`;
}

/**
 * Parses a DCS/schedule/formatted time string into local minutes since midnight [0..1440].
 * Supports formats like "0930", "930", "09:30", "09h30", "ETD 15:15", "ETA1135", "1029*".
 */
export function parseDcsTimeMinutes(rawTime?: string): number | null {
  if (!rawTime) return null;
  const cleaned = rawTime
    .trim()
    .toUpperCase()
    // Strip leading date token if formatted like "29NOV · 09:50"
    .replace(/\b\d{1,2}[A-Z]{3}(?:\d{2,4})?\b/g, " ")
    .replace(/\b(?:ETA|ETD|ATA|ATD|STD|SKD)\b/g, " ")
    .replace(/\*/g, " ")
    .trim();

  if (!cleaned) return null;

  const sepMatch = cleaned.match(/\b(\d{1,2})[:hH](\d{2})\b/);
  if (sepMatch) {
    const hh = parseInt(sepMatch[1], 10);
    const mm = parseInt(sepMatch[2], 10);
    if (hh >= 0 && hh <= 24 && mm >= 0 && mm <= 59) {
      return hh * 60 + mm;
    }
    return null;
  }

  const compactMatch = cleaned.match(/\b(\d{3,4})\b/);
  if (compactMatch) {
    const padded = compactMatch[1].padStart(4, "0");
    const hh = parseInt(padded.slice(0, 2), 10);
    const mm = parseInt(padded.slice(2, 4), 10);
    if (hh >= 0 && hh <= 24 && mm >= 0 && mm <= 59) {
      return hh * 60 + mm;
    }
  }

  return null;
}

/**
 * Converts a local clock time (minutes since midnight at `airportCode`)
 * to UTC minutes relative to 00:00 UTC of the same nominal day (may be < 0 or >= 1440).
 */
export function localMinutesToUtcDayMinutes(
  localMinutes: number,
  airportCode?: string,
  dcsDate?: string,
  extractedYear = "26"
): number {
  const offset = getAirportUtcOffsetMinutes(airportCode, dcsDate, extractedYear);
  return localMinutes - offset;
}

/**
 * Converts a DCS local date + local time at `airportCode` into absolute UTC epoch minutes.
 */
export function localDateTimeToUtcEpochMinutes(
  dcsDate: string | undefined,
  rawTime: string | undefined,
  airportCode: string | undefined,
  extractedYear = "26"
): number | null {
  const parts = parseDcsDateParts(dcsDate, extractedYear);
  const localMins = parseDcsTimeMinutes(rawTime);
  if (!parts || localMins === null) return null;

  const offset = getAirportUtcOffsetMinutes(airportCode, dcsDate, extractedYear);
  const baseEpochMin = Math.floor(
    Date.UTC(parts.year, parts.monthIndex, parts.day, 0, 0, 0) / 60000
  );
  return baseEpochMin + localMins - offset;
}

export interface ChronologicalTimePoint {
  date?: string;
  time?: string;
  airportCode?: string;
  extractedYear?: string;
  dateSortOrder?: number;
}

/**
 * Compares two flight events chronologically by converting each event's local date+time
 * to UTC using its local airport timezone.
 * Returns < 0 if `a` is earlier, > 0 if `b` is earlier, or 0 if tied/undeterminable.
 */
export function compareChronologicalPointsUtc(
  a: ChronologicalTimePoint,
  b: ChronologicalTimePoint
): number {
  const aEpoch = localDateTimeToUtcEpochMinutes(
    a.date,
    a.time,
    a.airportCode,
    a.extractedYear
  );
  const bEpoch = localDateTimeToUtcEpochMinutes(
    b.date,
    b.time,
    b.airportCode,
    b.extractedYear
  );

  if (aEpoch !== null && bEpoch !== null) {
    return aEpoch - bEpoch;
  }

  // If dates differ and at least one side lacks a valid time, compare calendar dates
  if (a.dateSortOrder && b.dateSortOrder && a.dateSortOrder !== b.dateSortOrder) {
    return a.dateSortOrder - b.dateSortOrder;
  }
  const pa = parseDcsDateParts(a.date, a.extractedYear);
  const pb = parseDcsDateParts(b.date, b.extractedYear);
  if (pa && pb) {
    const dayA = Date.UTC(pa.year, pa.monthIndex, pa.day);
    const dayB = Date.UTC(pb.year, pb.monthIndex, pb.day);
    if (dayA !== dayB) return dayA - dayB;
  }

  // Same date (or missing dates on both sides): compare UTC-normalized time-of-day
  const aMins = parseDcsTimeMinutes(a.time);
  const bMins = parseDcsTimeMinutes(b.time);
  if (aMins !== null && bMins !== null) {
    const aUtc = localMinutesToUtcDayMinutes(
      aMins,
      a.airportCode,
      a.date,
      a.extractedYear
    );
    const bUtc = localMinutesToUtcDayMinutes(
      bMins,
      b.airportCode,
      b.date,
      b.extractedYear
    );
    if (aUtc !== bUtc) return aUtc - bUtc;
  }

  return 0;
}

/**
 * Computes true elapsed flight duration in minutes between a departure in `depAirport`
 * local time and an arrival in `arrAirport` local time.
 * Handles cross-timezone flights (e.g. NIM UTC+1 -> OUA UTC+0) and overnight rollovers.
 */
export function computeUtcElapsedMinutes(
  depTime: string | undefined,
  depAirport: string | undefined,
  arrTime: string | undefined,
  arrAirport: string | undefined,
  depDate?: string,
  arrDate?: string,
  extractedYear = "26"
): number | null {
  if (depDate && arrDate) {
    const depEpoch = localDateTimeToUtcEpochMinutes(
      depDate,
      depTime,
      depAirport,
      extractedYear
    );
    const arrEpoch = localDateTimeToUtcEpochMinutes(
      arrDate,
      arrTime,
      arrAirport,
      extractedYear
    );
    if (depEpoch !== null && arrEpoch !== null) {
      let diff = arrEpoch - depEpoch;
      if (diff < 0 && depDate === arrDate) {
        diff += 1440;
      }
      return diff >= 0 ? diff : null;
    }
  }

  const depLocal = parseDcsTimeMinutes(depTime);
  const arrLocal = parseDcsTimeMinutes(arrTime);
  if (depLocal === null || arrLocal === null) return null;

  const refDate = depDate || arrDate;
  const depUtc = localMinutesToUtcDayMinutes(
    depLocal,
    depAirport,
    refDate,
    extractedYear
  );
  let arrUtc = localMinutesToUtcDayMinutes(
    arrLocal,
    arrAirport,
    arrDate || depDate,
    extractedYear
  );

  while (arrUtc < depUtc) {
    arrUtc += 1440;
  }
  return arrUtc - depUtc;
}
