/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  FlightSegment,
  FlightStatusDetail,
  ManifestFlight,
  ManifestPassenger,
} from "../types";
import {
  getOperatedFlightForMarketed,
  parseFlightDesignator,
} from "./codeshareMapping";
import {
  normalizeDcsScheduleDate,
  formatFlightTime,
} from "./flightParser";
import {
  normalizeStatusDate,
  normalizeStatusFlightNumber,
  resolveArrivalTimeFromStatusDetail,
  resolveFlightStatusDetail,
} from "./flightStatusParser";
import {
  buildPriorFlightPaxKeysMap,
  getDcsFlightDateSortOrder,
  getPassengerDepartureType,
  isPassengerWithSeat,
  normalizeDcsFlightDate,
} from "./manifestParser";

export interface HubConnectionPassengerEntry {
  key: string;
  fullName: string;
  pnr: string;
  ticketNumber: string;
  seat: string;
  bookingClass: string;
  origin: string;
  destination: string;
  inboundCode: string;
  outboundCode: string;
  travelDate?: string;
  inboundDate?: string;
  outboundDate?: string;
}

export interface HubMatrixOutboundColumn {
  key: string; // canonical padded flight code e.g. "KP022" or "ET514"
  carrier: string; // e.g. "KP", "ET"
  flightNumberRaw: string; // e.g. "22", "514"
  flightCode: string; // e.g. "KP022", "ET514"
  isKpOperated: boolean;
  toStations: string; // e.g. "ACC FNA BJL"
  std: string; // HH:mm e.g. "12:30"
  aircraftReg: string; // e.g. "ETBAR"
  aircraftType: string;
  cap: number | null;
  cnx: number;
  pax: number | null;
  localPax: number;
  sf: number | null; // ratio 0..1
  hasManifest: boolean;
  manifestFlightId?: string;
  localPassengers: HubConnectionPassengerEntry[];
  offDates?: string[];
  dateLabel?: string;
}

export interface HubMatrixInboundRow {
  key: string; // canonical padded flight code e.g. "KP063" or "ET514"
  carrier: string;
  flightNumberRaw: string;
  flightCode: string;
  isKpOperated: boolean;
  fromStations: string; // e.g. "TMS LBV"
  sta: string; // HH:mm e.g. "11:00"
  eta: string; // HH:mm e.g. "10:55"
  etaActual: boolean;
  aircraftReg: string;
  aircraftType: string;
  cap: number | null;
  cnx: number;
  pax: number | null;
  lclPax: number | null;
  sf: number | null; // ratio 0..1
  park: string;
  hasManifest: boolean;
  manifestFlightId?: string;
  offDates?: string[];
  dateLabel?: string;
}

export interface HubConnectionMatrixSummary {
  inAc: number;
  outAc: number;
  ttlAc: number;
  inSeats: number;
  outSeats: number;
  ttlSeats: number;
  inPax: number;
  outPax: number;
  ttlPax: number;
  inSf: number | null; // ratio 0..1
  outSf: number | null; // ratio 0..1
  ttlSf: number | null; // ratio 0..1
  totalConnections: number;
  totalLocalInbound: number;
  totalLocalOutbound: number;
  missingCapacityCount: number;
  missingEtaCount: number;
}

export type HubMatrixMode = "REAL" | "FORECAST";

export interface HubConnectionMatrixData {
  station: string;
  dateKey: string;
  dateFormatted: string; // e.g. "Fri 04 Dec 2026"
  mode: HubMatrixMode;
  inboundRows: HubMatrixInboundRow[];
  outboundColumns: HubMatrixOutboundColumn[];
  cells: Record<string, HubConnectionPassengerEntry[]>; // `${inKey}::${outKey}` -> entries
  summary: HubConnectionMatrixSummary;
}

export interface HubAvailableStationOption {
  code: string;
  inboundCount: number;
  outboundCount: number;
  totalFlights: number;
}

export interface HubAvailableDateOption {
  dateKey: string;
  sortOrder: number;
  extractedYear: string;
  manifestFlightsCount: number;
  scheduleSegmentsCount: number;
  formattedLabel: string;
}

const MONTH_INDEX: Record<string, number> = {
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

const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS_TITLE = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function formatDcsDateForMatrixHeader(
  dateKey: string,
  extractedYear = "26"
): string {
  const norm = normalizeDcsFlightDate(dateKey);
  const m = norm.match(/^(\d{2})([A-Z]{3})$/);
  if (!m) return dateKey;
  const day = parseInt(m[1], 10);
  const monthIdx = MONTH_INDEX[m[2]];
  if (monthIdx === undefined) return norm;
  const yrNum = parseInt(extractedYear, 10);
  const fullYear = Number.isFinite(yrNum)
    ? yrNum < 100
      ? 2000 + yrNum
      : yrNum
    : 2026;
  const dt = new Date(Date.UTC(fullYear, monthIdx, day));
  const weekday = WEEKDAYS_EN[dt.getUTCDay()];
  const monthLabel = MONTHS_TITLE[monthIdx];
  return `${weekday} ${String(day).padStart(2, "0")} ${monthLabel} ${fullYear}`;
}

function normalizeTimeToHHmm(raw?: string): string {
  if (!raw) return "";
  const clean = raw.trim().replace(/[hH]/g, ":").replace(/\*/g, "");
  const colonMatch = clean.match(/^(\d{1,2}):(\d{2})$/);
  if (colonMatch) {
    return `${colonMatch[1].padStart(2, "0")}:${colonMatch[2]}`;
  }
  const digits = clean.replace(/\D/g, "");
  if (digits.length === 3) {
    return `0${digits[0]}:${digits.slice(1, 3)}`;
  }
  if (digits.length >= 4) {
    return `${digits.slice(0, 2)}:${digits.slice(2, 4)}`;
  }
  return "";
}

function timeToSortMinutes(hhmm?: string): number {
  if (!hhmm) return 9999;
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return 9999;
  return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
}

/**
 * Resolves a flight code to its canonical operated flight (applying the ASKY codeshare table).
 * e.g. KP1050 -> ET514, ET1025 -> KP063, KP63 -> KP063
 */
function canonicalizeOperatedCode(
  carrierRaw: string,
  numberRaw: string
): {
  carrier: string;
  number: string;
  padded: string;
  compact: string;
  isKpOperated: boolean;
} | null {
  const mapped = getOperatedFlightForMarketed(carrierRaw, numberRaw);
  if (mapped) {
    return {
      carrier: mapped.operatedCarrier,
      number: mapped.operatedNumber,
      padded: mapped.operated,
      compact: `${mapped.operatedCarrier}${mapped.operatedNumber}`,
      isKpOperated:
        mapped.operatedCarrier === "KP" && mapped.operatedNumber.length <= 2,
    };
  }
  const norm = parseFlightDesignator(carrierRaw, numberRaw);
  if (!norm) return null;
  return {
    carrier: norm.carrier,
    number: norm.number,
    padded: norm.padded,
    compact: norm.compact,
    // ASKY-operated flight numbers are strictly 1-2 digits; KPxxxx codeshares (3-4 digits) are partner-operated
    isKpOperated: norm.carrier === "KP" && norm.number.length <= 2,
  };
}

function resolveSegmentAirline(seg: FlightSegment): string {
  const gdMatch = (seg.rawLine || "").match(/^\s*\d{3}\s+([A-Z0-9]{2})\s+\d{1,4}\b/i);
  if (gdMatch) return gdMatch[1].toUpperCase();
  return "KP";
}

function resolveSegmentOperatedCode(seg: FlightSegment): {
  carrier: string;
  number: string;
  padded: string;
  compact: string;
  isKpOperated: boolean;
} | null {
  const segAirline = resolveSegmentAirline(seg);
  const op = canonicalizeOperatedCode(segAirline, seg.flightNumber);
  if (!op) return null;
  const effectiveKpOperated =
    op.isKpOperated &&
    (seg.isKpOperated || op.carrier !== segAirline || segAirline !== "KP");
  return {
    ...op,
    isKpOperated: effectiveKpOperated,
  };
}

function buildPassengerIdentityKey(pax: ManifestPassenger): string {
  const tkt = (pax.ticket?.ticketNumber || pax.ticket?.paperTicketNumber || "")
    .trim()
    .toUpperCase();
  if (tkt) return `TKT:${tkt}`;
  const last = (pax.lastName || "").trim().toUpperCase().replace(/\s+/g, " ");
  const first = (pax.firstName || "").trim().toUpperCase().replace(/\s+/g, " ");
  const pnr = (pax.pnr || "").trim().toUpperCase();
  if (pnr) return `PNR:${pnr}:${last}|${first}`;
  return `NAME:${last}|${first}`;
}

function sortDcsDatesAsc(dates: Iterable<string>): string[] {
  const unique = Array.from(new Set(Array.from(dates).filter(Boolean)));
  return unique.sort(
    (a, b) => getDcsFlightDateSortOrder(a) - getDcsFlightDateSortOrder(b)
  );
}

function toPassengerEntry(
  pax: ManifestPassenger,
  origin: string,
  destination: string,
  inboundCode: string,
  outboundCode: string,
  dates?: { inboundDate?: string; outboundDate?: string }
): HubConnectionPassengerEntry {
  return {
    key: buildPassengerIdentityKey(pax),
    fullName:
      pax.fullNameDisplay ||
      `${pax.lastName || ""} ${pax.firstName || ""}`.trim(),
    pnr: (pax.pnr || "").trim().toUpperCase(),
    ticketNumber: (
      pax.ticket?.ticketNumber ||
      pax.ticket?.paperTicketNumber ||
      ""
    )
      .trim()
      .toUpperCase(),
    seat: (pax.seat || "").trim().toUpperCase(),
    bookingClass: (pax.bookingClass || "").trim().toUpperCase(),
    origin: (origin || "").trim().toUpperCase(),
    destination: (destination || "").trim().toUpperCase(),
    inboundCode,
    outboundCode,
    ...(dates?.inboundDate ? { inboundDate: dates.inboundDate } : {}),
    ...(dates?.outboundDate ? { outboundDate: dates.outboundDate } : {}),
  };
}

function resolveEquipmentForFlight(
  flightNumberRaw: string,
  dateKey: string,
  preferredOrigin: string,
  details: FlightStatusDetail[]
): FlightStatusDetail | null {
  if (!details || details.length === 0) return null;
  const exact = resolveFlightStatusDetail(
    flightNumberRaw,
    dateKey,
    preferredOrigin,
    details
  );
  if (exact.detail) return exact.detail;

  // Fallback on same flightNumber + date when PTRG* was pulled at an earlier/main leg
  const normFn = normalizeStatusFlightNumber(flightNumberRaw);
  const normDate = normalizeStatusDate(dateKey);
  const sameFlight = details.filter(
    (d) =>
      normalizeStatusFlightNumber(d.flightNumber) === normFn &&
      normalizeStatusDate(d.date) === normDate
  );
  if (sameFlight.length === 0) return null;

  return (
    sameFlight.find((d) => d.registration && d.totalCapacity > 0) ||
    sameFlight.find((d) => d.totalCapacity > 0) ||
    sameFlight.find((d) => d.registration) ||
    sameFlight[0]
  );
}

/**
 * Extracts ordered downstream stations from a schedule chain starting at `station`
 * (e.g. LFW -> ACC -> FNA -> BJL returns "ACC FNA BJL").
 */
function resolveOutboundRouteFromSchedule(
  flightCode: string,
  station: string,
  daySegments: FlightSegment[],
  statusDetail: FlightStatusDetail | null,
  manifestFlight?: ManifestFlight
): string {
  const flightSegs = daySegments.filter(
    (s) => resolveSegmentOperatedCode(s)?.padded === flightCode
  );

  // Follow chain starting at `station`
  const orderedStations: string[] = [];
  const visited = new Set<string>([station]);
  let cursor = station;
  for (let hop = 0; hop < 8; hop++) {
    const nextSeg = flightSegs.find(
      (s) =>
        s.origin.trim().toUpperCase() === cursor &&
        !visited.has(s.destination.trim().toUpperCase())
    );
    if (!nextSeg) break;
    const dest = nextSeg.destination.trim().toUpperCase();
    // If segment carries GD* downline stations and it's the first hop, check them
    if (
      hop === 0 &&
      Array.isArray(nextSeg.gdDownlineStations) &&
      nextSeg.gdDownlineStations.length > 0
    ) {
      for (const st of nextSeg.gdDownlineStations) {
        const clean = st.trim().toUpperCase();
        if (clean && clean !== station && !orderedStations.includes(clean)) {
          orderedStations.push(clean);
        }
      }
      if (orderedStations.length > 0) break;
    }
    orderedStations.push(dest);
    visited.add(dest);
    cursor = dest;
  }

  if (orderedStations.length > 0) {
    return orderedStations.join(" ");
  }

  // Fallback to PTRG* legs after `station`
  if (statusDetail && statusDetail.legs.length > 0) {
    const idx = statusDetail.legs.findIndex(
      (l) => l.station.toUpperCase() === station
    );
    if (idx >= 0) {
      const after = statusDetail.legs
        .slice(idx + 1)
        .map((l) => l.station.toUpperCase())
        .filter((st) => st && st !== station);
      if (after.length > 0) return after.join(" ");
    }
  }

  // Fallback to manifest destination counts
  if (manifestFlight) {
    const dests = (manifestFlight.destinationCounts || [])
      .map((d) => d.code.toUpperCase())
      .filter((c) => c && c !== station);
    if (dests.length > 0) return dests.join(" ");
    if (
      manifestFlight.primaryDestination &&
      manifestFlight.primaryDestination.toUpperCase() !== station
    ) {
      return manifestFlight.primaryDestination.toUpperCase();
    }
  }

  return "";
}

/**
 * Extracts upstream origin stations arriving into `station`
 * (e.g. TMS -> LBV -> LFW returns "TMS LBV").
 */
function resolveInboundRouteBeforeStation(
  flightCode: string,
  station: string,
  daySegments: FlightSegment[],
  sameFlightManifests: ManifestFlight[],
  statusDetail: FlightStatusDetail | null,
  chosenManifestOrigin?: string
): string {
  const flightSegs = daySegments.filter(
    (s) => resolveSegmentOperatedCode(s)?.padded === flightCode
  );

  // Backward chain ending at `station`
  const reversed: string[] = [];
  const visited = new Set<string>([station]);
  let cursor = station;
  for (let hop = 0; hop < 8; hop++) {
    const prevSeg = flightSegs.find(
      (s) =>
        s.destination.trim().toUpperCase() === cursor &&
        !visited.has(s.origin.trim().toUpperCase())
    );
    if (!prevSeg) break;
    const orig = prevSeg.origin.trim().toUpperCase();
    reversed.unshift(orig);
    visited.add(orig);
    cursor = orig;
  }

  if (reversed.length > 0) {
    return reversed.join(" ");
  }

  // Fallback for GD* segments carrying multi-stop downlineStations reaching `station`
  for (const s of flightSegs) {
    const downline = (s.gdDownlineStations || []).map((st) =>
      st.trim().toUpperCase()
    );
    const idx = downline.indexOf(station);
    if (idx >= 0) {
      const orig = s.origin.trim().toUpperCase();
      const routeBefore = [
        ...(orig && orig !== station ? [orig] : []),
        ...downline.slice(0, idx).filter((st) => st && st !== station),
      ];
      if (routeBefore.length > 0) {
        return Array.from(new Set(routeBefore)).join(" ");
      }
    }
  }

  // Fallback to PTRG* legs before `station`
  if (statusDetail && statusDetail.legs.length > 0) {
    const idx = statusDetail.legs.findIndex(
      (l) => l.station.toUpperCase() === station
    );
    if (idx > 0) {
      const before = statusDetail.legs
        .slice(0, idx)
        .map((l) => l.station.toUpperCase())
        .filter((st) => st && st !== station);
      if (before.length > 0) return before.join(" ");
    }
  }

  // Fallback to manifest origins of this flight sorted by departure time
  const origins = Array.from(
    new Set(
      sameFlightManifests
        .slice()
        .sort(
          (a, b) =>
            timeToSortMinutes(normalizeTimeToHHmm(a.departureTimeFormatted)) -
            timeToSortMinutes(normalizeTimeToHHmm(b.departureTimeFormatted))
        )
        .map((m) => m.origin.trim().toUpperCase())
        .filter((o) => o && o !== station)
    )
  );
  if (origins.length > 0) return origins.join(" ");

  return chosenManifestOrigin || "";
}

/**
 * Lists all stations present in manifests or schedule segments, with LFW first when present.
 */
export function getAvailableHubStations(
  flights: ManifestFlight[],
  scheduleSegments: FlightSegment[]
): HubAvailableStationOption[] {
  const map = new Map<string, { inboundCount: number; outboundCount: number }>();

  const bump = (code: string | undefined, kind: "in" | "out") => {
    const clean = (code || "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(clean)) return;
    const entry = map.get(clean) || { inboundCount: 0, outboundCount: 0 };
    if (kind === "in") entry.inboundCount += 1;
    else entry.outboundCount += 1;
    map.set(clean, entry);
  };

  for (const fl of flights) {
    bump(fl.origin, "out");
    if (fl.primaryDestination) bump(fl.primaryDestination, "in");
    for (const d of fl.destinationCounts || []) {
      bump(d.code, "in");
    }
  }

  for (const seg of scheduleSegments) {
    bump(seg.origin, "out");
    bump(seg.destination, "in");
  }

  // Ensure LFW is always selectable as default hub
  if (!map.has("LFW")) {
    map.set("LFW", { inboundCount: 0, outboundCount: 0 });
  }

  return Array.from(map.entries())
    .map(([code, counts]) => ({
      code,
      inboundCount: counts.inboundCount,
      outboundCount: counts.outboundCount,
      totalFlights: counts.inboundCount + counts.outboundCount,
    }))
    .sort((a, b) => {
      if (a.code === "LFW" && b.code !== "LFW") return -1;
      if (b.code === "LFW" && a.code !== "LFW") return 1;
      return b.totalFlights - a.totalFlights || a.code.localeCompare(b.code);
    });
}

/**
 * Lists all distinct DCS dates available across manifests and schedule segments (newest first).
 */
export function getAvailableHubDates(
  flights: ManifestFlight[],
  scheduleSegments: FlightSegment[]
): HubAvailableDateOption[] {
  const byDate = new Map<
    string,
    {
      extractedYear: string;
      manifestFlightsCount: number;
      scheduleSegmentsCount: number;
    }
  >();

  for (const fl of flights) {
    const d = normalizeDcsFlightDate(fl.date);
    if (!d || d === "SANS_DATE") continue;
    const prev = byDate.get(d) || {
      extractedYear: fl.extractedYear || "26",
      manifestFlightsCount: 0,
      scheduleSegmentsCount: 0,
    };
    prev.manifestFlightsCount += 1;
    if (fl.extractedYear) prev.extractedYear = fl.extractedYear;
    byDate.set(d, prev);
  }

  for (const seg of scheduleSegments) {
    const d = normalizeDcsScheduleDate(seg.date);
    if (!d || d === "SANS_DATE") continue;
    const prev = byDate.get(d) || {
      extractedYear: "26",
      manifestFlightsCount: 0,
      scheduleSegmentsCount: 0,
    };
    prev.scheduleSegmentsCount += 1;
    byDate.set(d, prev);
  }

  return Array.from(byDate.entries())
    .map(([dateKey, meta]) => ({
      dateKey,
      sortOrder: getDcsFlightDateSortOrder(dateKey, meta.extractedYear),
      extractedYear: meta.extractedYear,
      manifestFlightsCount: meta.manifestFlightsCount,
      scheduleSegmentsCount: meta.scheduleSegmentsCount,
      formattedLabel: formatDcsDateForMatrixHeader(dateKey, meta.extractedYear),
    }))
    .sort((a, b) => b.sortOrder - a.sortOrder);
}

/**
 * Builds the complete Daily Connection Matrix for any chosen station `S` and date `D`.
 */
export function buildStationConnectionMatrix(params: {
  station: string;
  dateKey: string;
  flights: ManifestFlight[];
  scheduleSegments: FlightSegment[];
  flightStatusDetails: FlightStatusDetail[];
  mode?: HubMatrixMode;
}): HubConnectionMatrixData {
  const station = (params.station || "LFW").trim().toUpperCase();
  const dateKey = normalizeDcsFlightDate(params.dateKey);
  const mode: HubMatrixMode = params.mode === "FORECAST" ? "FORECAST" : "REAL";
  const isPassengerEligible = (pax: ManifestPassenger): boolean =>
    mode === "FORECAST" ? true : isPassengerWithSeat(pax);

  const dayManifests = params.flights.filter(
    (f) => normalizeDcsFlightDate(f.date) === dateKey
  );
  const daySegments = params.scheduleSegments.filter(
    (s) => normalizeDcsScheduleDate(s.date) === dateKey
  );

  const sampleYear =
    dayManifests.find((m) => m.extractedYear)?.extractedYear || "26";
  const dateFormatted = formatDcsDateForMatrixHeader(dateKey, sampleYear);

  // ---------------------------------------------------------------------------
  // 1. Identify KP Outbound Flights departing `station` on `dateKey`
  // ---------------------------------------------------------------------------
  const outboundMap = new Map<
    string,
    {
      carrier: string;
      flightNumberRaw: string;
      flightCode: string;
      isKpOperated: boolean;
      manifest?: ManifestFlight;
      scheduleSeg?: FlightSegment;
      partnerToStations: string;
      partnerStd: string;
      offDates: Set<string>;
    }
  >();

  // 1a. Manifest KP flights departing `station`
  for (const fl of dayManifests) {
    if (fl.origin.trim().toUpperCase() !== station) continue;
    const op = canonicalizeOperatedCode(fl.airline || "KP", fl.flightNumber);
    if (!op || !op.isKpOperated) continue;
    const existing = outboundMap.get(op.padded);
    if (!existing || fl.passengers.length > (existing.manifest?.passengers.length || 0)) {
      outboundMap.set(op.padded, {
        carrier: op.carrier,
        flightNumberRaw: op.number,
        flightCode: op.padded,
        isKpOperated: op.isKpOperated,
        manifest: fl,
        scheduleSeg: existing?.scheduleSeg,
        partnerToStations: existing?.partnerToStations || "",
        partnerStd: existing?.partnerStd || "",
        offDates: existing?.offDates || new Set<string>(),
      });
    }
  }

  // 1b. Enrich / add KP flights from Flight Schedule departing `station`
  // (Other airlines' flights are only listed based on manifest connections in step 3)
  for (const seg of daySegments) {
    if (seg.origin.trim().toUpperCase() !== station) continue;
    const op = resolveSegmentOperatedCode(seg);
    if (!op || !op.isKpOperated) continue;
    const segStd = normalizeTimeToHHmm(seg.schedDepFormatted || seg.schedDep);
    const existing = outboundMap.get(op.padded);
    if (existing) {
      if (!existing.scheduleSeg) existing.scheduleSeg = seg;
      if (!existing.partnerStd && segStd) existing.partnerStd = segStd;
    } else {
      outboundMap.set(op.padded, {
        carrier: op.carrier,
        flightNumberRaw: op.number,
        flightCode: op.padded,
        isKpOperated: true,
        scheduleSeg: seg,
        partnerToStations: "",
        partnerStd: "",
        offDates: new Set<string>(),
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Identify KP Inbound Flights arriving at `station` on `dateKey`
  // ---------------------------------------------------------------------------
  // Group manifests by normalized flight number on dateKey to pick final leg entering `station`
  const manifestsByNum = new Map<string, ManifestFlight[]>();
  for (const fl of dayManifests) {
    if (fl.origin.trim().toUpperCase() === station) continue;
    const op = canonicalizeOperatedCode(fl.airline || "KP", fl.flightNumber);
    if (!op) continue;
    const list = manifestsByNum.get(op.padded) || [];
    list.push(fl);
    manifestsByNum.set(op.padded, list);
  }

  const inboundMap = new Map<
    string,
    {
      carrier: string;
      flightNumberRaw: string;
      flightCode: string;
      isKpOperated: boolean;
      manifest?: ManifestFlight;
      sameFlightManifests: ManifestFlight[];
      scheduleSeg?: FlightSegment;
      partnerFromStations: string;
      partnerSta: string;
      offDates: Set<string>;
    }
  >();

  // 2a. Manifest KP flights arriving at `station`
  for (const [flightCode, list] of manifestsByNum.entries()) {
    const sampleOp = canonicalizeOperatedCode(
      list[0].airline || "KP",
      list[0].flightNumber
    );
    if (!sampleOp || !sampleOp.isKpOperated) continue;

    // Check if any leg enters `station` directly or carries passengers disembarking at `station`
    const arrivingLegs = list.filter(
      (m) =>
        m.primaryDestination?.trim().toUpperCase() === station ||
        (m.destinationCounts || []).some(
          (d) => d.code.trim().toUpperCase() === station && d.count > 0
        ) ||
        m.passengers.some((p) => {
          if (!isPassengerEligible(p)) return false;
          const paxDest = (p.destination || "").trim().toUpperCase();
          if (paxDest) return paxDest === station;
          return (p.outboundFlight?.origin || "").trim().toUpperCase() === station;
        })
    );
    if (arrivingLegs.length === 0) continue;

    // Pick final leg arriving into `station`: prefer leg whose schedule segment goes directly to `station`,
    // or primaryDestination === station, or latest departureTime before station.
    const sortedLegs = arrivingLegs.slice().sort((a, b) => {
      const aPrimaryMatch =
        a.primaryDestination?.trim().toUpperCase() === station ? 1 : 0;
      const bPrimaryMatch =
        b.primaryDestination?.trim().toUpperCase() === station ? 1 : 0;
      if (aPrimaryMatch !== bPrimaryMatch) return bPrimaryMatch - aPrimaryMatch;

      const aSegDirect = daySegments.some(
        (s) =>
          s.isKpOperated &&
          normalizeStatusFlightNumber(s.flightNumber) ===
            normalizeStatusFlightNumber(a.flightNumber) &&
          s.origin.toUpperCase() === a.origin.toUpperCase() &&
          s.destination.toUpperCase() === station
      )
        ? 1
        : 0;
      const bSegDirect = daySegments.some(
        (s) =>
          s.isKpOperated &&
          normalizeStatusFlightNumber(s.flightNumber) ===
            normalizeStatusFlightNumber(b.flightNumber) &&
          s.origin.toUpperCase() === b.origin.toUpperCase() &&
          s.destination.toUpperCase() === station
      )
        ? 1
        : 0;
      if (aSegDirect !== bSegDirect) return bSegDirect - aSegDirect;

      return (
        timeToSortMinutes(normalizeTimeToHHmm(b.departureTimeFormatted)) -
        timeToSortMinutes(normalizeTimeToHHmm(a.departureTimeFormatted))
      );
    });

    const chosen = sortedLegs[0];
    const op = canonicalizeOperatedCode(
      chosen.airline || "KP",
      chosen.flightNumber
    )!;
    const directSeg = daySegments.find(
      (s) =>
        s.isKpOperated &&
        normalizeStatusFlightNumber(s.flightNumber) === op.number &&
        s.origin.trim().toUpperCase() === chosen.origin.trim().toUpperCase() &&
        s.destination.trim().toUpperCase() === station
    );

    inboundMap.set(flightCode, {
      carrier: op.carrier,
      flightNumberRaw: op.number,
      flightCode: op.padded,
      isKpOperated: true,
      manifest: chosen,
      sameFlightManifests: arrivingLegs,
      scheduleSeg:
        directSeg ||
        daySegments.find(
          (s) =>
            resolveSegmentOperatedCode(s)?.padded === op.padded &&
            s.destination.trim().toUpperCase() === station
        ),
      partnerFromStations: "",
      partnerSta: "",
      offDates: new Set<string>(),
    });
  }

  // 2b. Enrich / add KP flights from Flight Schedule arriving at `station`
  // (Other airlines' flights are only listed based on manifest connections in step 3)
  for (const seg of daySegments) {
    const directDestMatch = seg.destination.trim().toUpperCase() === station;
    const downlineMatch =
      !directDestMatch &&
      seg.origin.trim().toUpperCase() !== station &&
      Array.isArray(seg.gdDownlineStations) &&
      seg.gdDownlineStations.some((st) => st.trim().toUpperCase() === station);
    if (!directDestMatch && !downlineMatch) continue;

    const op = resolveSegmentOperatedCode(seg);
    if (!op || !op.isKpOperated) continue;
    const existing = inboundMap.get(op.padded);
    if (existing) {
      if (
        directDestMatch &&
        (!existing.scheduleSeg ||
          existing.scheduleSeg.destination.trim().toUpperCase() !== station)
      ) {
        existing.scheduleSeg = seg;
      }
    } else {
      inboundMap.set(op.padded, {
        carrier: op.carrier,
        flightNumberRaw: op.number,
        flightCode: op.padded,
        isKpOperated: true,
        sameFlightManifests: [],
        scheduleSeg: directDestMatch ? seg : undefined,
        partnerFromStations: "",
        partnerSta: "",
        offDates: new Set<string>(),
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Extract Connections & Discover Partner Inbound/Outbound Flights
  // ---------------------------------------------------------------------------
  // Map of `${inKey}::${outKey}` -> Map<paxIdentityKey, HubConnectionPassengerEntry>
  const cellPaxMap = new Map<string, Map<string, HubConnectionPassengerEntry>>();
  // Per-outbound flight set of passenger identity keys already matched to an inbound flight
  const outboundConnectedKeys = new Map<string, Set<string>>();

  const recordConnection = (
    inKey: string,
    outKey: string,
    entry: HubConnectionPassengerEntry
  ) => {
    const cellKey = `${inKey}::${outKey}`;
    let map = cellPaxMap.get(cellKey);
    if (!map) {
      map = new Map<string, HubConnectionPassengerEntry>();
      cellPaxMap.set(cellKey, map);
    }
    if (!map.has(entry.key)) {
      map.set(entry.key, entry);
    } else {
      // Enrich missing PNR/ticket if the complementary manifest has them
      const prev = map.get(entry.key)!;
      map.set(entry.key, {
        ...prev,
        pnr: prev.pnr || entry.pnr,
        ticketNumber: prev.ticketNumber || entry.ticketNumber,
        seat: prev.seat || entry.seat,
        origin: prev.origin || entry.origin,
        destination: prev.destination || entry.destination,
        inboundDate: prev.inboundDate || entry.inboundDate,
        outboundDate: prev.outboundDate || entry.outboundDate,
      });
    }

    let outSet = outboundConnectedKeys.get(outKey);
    if (!outSet) {
      outSet = new Set<string>();
      outboundConnectedKeys.set(outKey, outSet);
    }
    outSet.add(entry.key);
  };

  const mergeStationTokens = (existing: string, addedRaw: string): string => {
    const existingTokens = (existing || "").trim().split(/\s+/).filter(Boolean);
    const addedTokens = (addedRaw || "")
      .trim()
      .toUpperCase()
      .split(/\s+/)
      .filter(Boolean);
    for (const tok of addedTokens) {
      if (!existingTokens.includes(tok)) {
        existingTokens.push(tok);
      }
    }
    return existingTokens.join(" ");
  };

  const priorLegPaxKeysMap = buildPriorFlightPaxKeysMap(dayManifests);

  const doesKpFlightServeStation = (
    opPadded: string,
    opNumber: string,
    role: "INBOUND" | "OUTBOUND"
  ): boolean => {
    if (role === "INBOUND" && inboundMap.has(opPadded)) return true;
    if (role === "OUTBOUND" && outboundMap.has(opPadded)) return true;

    // When the daily flight schedule is loaded, all KP flights serving `station`
    // are already populated in Steps 1 and 2. Never invent ghost KP flights from
    // upstream/downstream stops.
    if (daySegments.length > 0) return false;

    const normDate = normalizeStatusDate(dateKey);
    const matchingPtrg = params.flightStatusDetails.filter(
      (d) =>
        normalizeStatusFlightNumber(d.flightNumber) === opNumber &&
        normalizeStatusDate(d.date) === normDate
    );
    if (matchingPtrg.length > 0) {
      return matchingPtrg.some((d) => {
        if (role === "INBOUND") {
          return d.legs.some(
            (l, idx) => idx > 0 && l.station.toUpperCase() === station
          );
        }
        return d.legs.some(
          (l, idx) =>
            idx < d.legs.length - 1 && l.station.toUpperCase() === station
        );
      });
    }

    const sameFlightManifestsExist = dayManifests.some(
      (m) =>
        canonicalizeOperatedCode(m.airline || "KP", m.flightNumber)?.padded ===
        opPadded
    );
    if (sameFlightManifestsExist) {
      // Manifests exist for this KP flight on `dateKey`, yet Steps 1a/2a did not
      // match `station`, confirming it operates elsewhere.
      return false;
    }

    return true;
  };

  // 3a. Scan Inbound Manifests arriving at `station` -> onward `pax.outboundFlight`
  for (const [inKey, inInfo] of inboundMap.entries()) {
    const legsToScan: ManifestFlight[] = [];
    if (inInfo.manifest) legsToScan.push(inInfo.manifest);
    for (const m of inInfo.sameFlightManifests) {
      if (m !== inInfo.manifest) legsToScan.push(m);
    }
    if (legsToScan.length === 0) continue;

    for (const legManifest of legsToScan) {
      for (const pax of legManifest.passengers) {
        if (!isPassengerEligible(pax)) continue;
        if (!pax.outboundFlight) continue;

        const outOrigin = (pax.outboundFlight.origin || "").trim().toUpperCase();
        const effectiveOutOrigin =
          outOrigin || (pax.destination || "").trim().toUpperCase();
        if (effectiveOutOrigin !== station) continue;

        const outOp = canonicalizeOperatedCode(
          pax.outboundFlight.carrier,
          pax.outboundFlight.flightNumber
        );
        if (!outOp || outOp.padded === inKey) continue;

        const outDate = normalizeDcsFlightDate(pax.outboundFlight.date);
        const hasExplicitOutDate = Boolean(outDate && outDate !== "SANS_DATE");
        const isDifferentOutDate = hasExplicitOutDate && outDate !== dateKey;

        // KP flights: DO NOT consider continuations when departure date differs
        if (outOp.isKpOperated && isDifferentOutDate) continue;

        // KP flights: only list KP flights that actually depart `station`
        if (
          outOp.isKpOperated &&
          !doesKpFlightServeStation(outOp.padded, outOp.number, "OUTBOUND")
        ) {
          continue;
        }

        // Ensure partner outbound flight (or unrecorded KP outbound) appears in outboundMap
        if (!outboundMap.has(outOp.padded)) {
          // Check if schedule has a segment for this partner/flight departing `station`
          const schedMatch = daySegments.find(
            (s) =>
              s.origin.trim().toUpperCase() === station &&
              resolveSegmentOperatedCode(s)?.padded === outOp.padded
          );
          const offDates = new Set<string>();
          if (!outOp.isKpOperated && isDifferentOutDate) {
            offDates.add(outDate);
          }
          outboundMap.set(outOp.padded, {
            carrier: outOp.carrier,
            flightNumberRaw: outOp.number,
            flightCode: outOp.padded,
            isKpOperated: outOp.isKpOperated,
            scheduleSeg: schedMatch,
            partnerToStations: (pax.outboundFlight.destination || "")
              .trim()
              .toUpperCase(),
            partnerStd: normalizeTimeToHHmm(pax.outboundFlight.time),
            offDates,
          });
        } else {
          const col = outboundMap.get(outOp.padded)!;
          if (!col.isKpOperated) {
            col.partnerToStations = mergeStationTokens(
              col.partnerToStations,
              pax.outboundFlight.destination || ""
            );
            if (!col.partnerStd && pax.outboundFlight.time) {
              col.partnerStd = normalizeTimeToHHmm(pax.outboundFlight.time);
            }
            if (isDifferentOutDate) {
              col.offDates.add(outDate);
            }
          }
        }

        const entry = toPassengerEntry(
          pax,
          legManifest.origin,
          pax.outboundFlight.destination || pax.destination,
          inKey,
          outOp.padded,
          !outOp.isKpOperated && isDifferentOutDate
            ? { outboundDate: outDate }
            : undefined
        );
        recordConnection(inKey, outOp.padded, entry);
      }
    }
  }

  // 3b. Scan Outbound Manifests departing `station` -> incoming `pax.inboundFlight`
  for (const [outKey, outInfo] of outboundMap.entries()) {
    if (!outInfo.manifest) continue;
    const priorLegPaxKeys = priorLegPaxKeysMap.get(outInfo.manifest.id);
    for (const pax of outInfo.manifest.passengers) {
      if (!isPassengerEligible(pax)) continue;
      if (!pax.inboundFlight) continue;

      // Through-transit passengers (e.g. ABJ -(KP011)-> LFW -(KP022)-> ACC -> FNA seen at ACC)
      // stayed on board the same flight from an earlier stop: they are TRANSIT at `station`,
      // NOT an inbound connection into `station`.
      if (
        getPassengerDepartureType(pax, outInfo.manifest, priorLegPaxKeys) ===
        "TRANSIT"
      ) {
        continue;
      }

      const inDest = (pax.inboundFlight.destination || "").trim().toUpperCase();
      if (inDest && inDest !== station) continue;

      const inOp = canonicalizeOperatedCode(
        pax.inboundFlight.carrier,
        pax.inboundFlight.flightNumber
      );
      if (!inOp || inOp.padded === outKey) continue;

      const inDate = normalizeDcsFlightDate(pax.inboundFlight.date);
      const hasExplicitInDate = Boolean(inDate && inDate !== "SANS_DATE");
      const isDifferentInDate = hasExplicitInDate && inDate !== dateKey;

      // KP flights: DO NOT consider arrivals when inbound date differs (treated as LOCAL on departing KP flight)
      if (inOp.isKpOperated && isDifferentInDate) continue;

      // KP flights: only list KP flights that actually arrive at `station`
      if (
        inOp.isKpOperated &&
        !doesKpFlightServeStation(inOp.padded, inOp.number, "INBOUND")
      ) {
        continue;
      }

      // Ensure partner inbound flight (or unrecorded KP inbound) appears in inboundMap
      if (!inboundMap.has(inOp.padded)) {
        const schedMatch = daySegments.find(
          (s) =>
            s.destination.trim().toUpperCase() === station &&
            resolveSegmentOperatedCode(s)?.padded === inOp.padded
        );
        const offDates = new Set<string>();
        if (!inOp.isKpOperated && isDifferentInDate) {
          offDates.add(inDate);
        }
        inboundMap.set(inOp.padded, {
          carrier: inOp.carrier,
          flightNumberRaw: inOp.number,
          flightCode: inOp.padded,
          isKpOperated: inOp.isKpOperated,
          sameFlightManifests: [],
          scheduleSeg: schedMatch,
          partnerFromStations: (pax.inboundFlight.origin || "")
            .trim()
            .toUpperCase(),
          partnerSta: normalizeTimeToHHmm(pax.inboundFlight.time),
          offDates,
        });
      } else {
        const row = inboundMap.get(inOp.padded)!;
        if (!row.isKpOperated) {
          row.partnerFromStations = mergeStationTokens(
            row.partnerFromStations,
            pax.inboundFlight.origin || ""
          );
          if (!row.partnerSta && pax.inboundFlight.time) {
            row.partnerSta = normalizeTimeToHHmm(pax.inboundFlight.time);
          }
          if (isDifferentInDate) {
            row.offDates.add(inDate);
          }
        }
      }

      const entry = toPassengerEntry(
        pax,
        pax.inboundFlight.origin || "",
        pax.destination,
        inOp.padded,
        outKey,
        !inOp.isKpOperated && isDifferentInDate
          ? { inboundDate: inDate }
          : undefined
      );
      recordConnection(inOp.padded, outKey, entry);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Build Enriched Outbound Columns (KP sorted by STD, then Partner sorted by STD)
  // ---------------------------------------------------------------------------
  const outboundColumns: HubMatrixOutboundColumn[] = Array.from(
    outboundMap.values()
  ).map((info) => {
    const statusDetail = info.isKpOperated
      ? resolveEquipmentForFlight(
          info.flightNumberRaw,
          dateKey,
          station,
          params.flightStatusDetails
        )
      : null;

    const schedOutboundRoute = resolveOutboundRouteFromSchedule(
      info.flightCode,
      station,
      daySegments,
      statusDetail,
      info.manifest
    );
    const toStations = info.isKpOperated
      ? schedOutboundRoute
      : schedOutboundRoute || info.partnerToStations;

    const std = normalizeTimeToHHmm(
      info.scheduleSeg?.schedDepFormatted ||
        info.manifest?.departureTimeFormatted ||
        statusDetail?.etdHeader ||
        info.partnerStd
    );

    const aircraftReg = info.isKpOperated
      ? (statusDetail?.registration || "").trim().toUpperCase()
      : "";
    const aircraftType = info.isKpOperated
      ? (
          statusDetail?.aircraftType ||
          info.scheduleSeg?.gdAircraftType ||
          info.manifest?.aircraftType ||
          ""
        )
          .trim()
          .toUpperCase()
      : "";
    const cap =
      info.isKpOperated && statusDetail && statusDetail.totalCapacity > 0
        ? statusDetail.totalCapacity
        : null;

    // Sum CNX down all inbound rows for this outbound column
    let cnx = 0;
    for (const inKey of inboundMap.keys()) {
      const entries = cellPaxMap.get(`${inKey}::${info.flightCode}`);
      if (entries) cnx += entries.size;
    }

    const connectedSet = outboundConnectedKeys.get(info.flightCode) || new Set<string>();
    const eligibleManifestPax = info.manifest
      ? info.manifest.passengers.filter(isPassengerEligible)
      : [];

    const localPassengersList: HubConnectionPassengerEntry[] = [];
    for (const pax of eligibleManifestPax) {
      const idKey = buildPassengerIdentityKey(pax);
      if (!connectedSet.has(idKey)) {
        localPassengersList.push(
          toPassengerEntry(
            pax,
            station,
            pax.destination,
            "LOCAL",
            info.flightCode
          )
        );
      }
    }

    const hasManifest = Boolean(info.manifest);
    let paxTotal: number | null = null;
    let localPax = 0;

    if (info.isKpOperated) {
      if (hasManifest) {
        paxTotal = Math.max(eligibleManifestPax.length, cnx);
        localPax = Math.max(0, paxTotal - cnx);
      } else {
        paxTotal = cnx > 0 ? cnx : null;
        localPax = 0;
      }
    } else {
      // Partner outbound flights do not have KP local/CAP metrics
      paxTotal = null;
      localPax = 0;
    }

    const sf =
      info.isKpOperated && cap && cap > 0 && paxTotal !== null
        ? paxTotal / cap
        : null;

    const offDatesArr = !info.isKpOperated
      ? sortDcsDatesAsc(info.offDates)
      : [];
    const dateLabel = offDatesArr.length > 0 ? offDatesArr.join(", ") : undefined;

    return {
      key: info.flightCode,
      carrier: info.carrier,
      flightNumberRaw: info.flightNumberRaw,
      flightCode: info.flightCode,
      isKpOperated: info.isKpOperated,
      toStations,
      std,
      aircraftReg,
      aircraftType,
      cap,
      cnx,
      pax: paxTotal,
      localPax,
      sf,
      hasManifest,
      manifestFlightId: info.manifest?.id,
      localPassengers: localPassengersList,
      ...(offDatesArr.length > 0 ? { offDates: offDatesArr, dateLabel } : {}),
    };
  });

  outboundColumns.sort((a, b) => {
    if (a.isKpOperated !== b.isKpOperated) return a.isKpOperated ? -1 : 1;
    const ta = timeToSortMinutes(a.std);
    const tb = timeToSortMinutes(b.std);
    if (ta !== tb) return ta - tb;
    return a.flightCode.localeCompare(b.flightCode);
  });

  // ---------------------------------------------------------------------------
  // 5. Build Enriched Inbound Rows (KP sorted by STA/ETA, then Partner)
  // ---------------------------------------------------------------------------
  const inboundRows: HubMatrixInboundRow[] = Array.from(inboundMap.values()).map(
    (info) => {
      const preferredOrigin =
        info.manifest?.origin?.trim().toUpperCase() ||
        info.scheduleSeg?.origin?.trim().toUpperCase() ||
        station;

      const statusDetail = info.isKpOperated
        ? resolveEquipmentForFlight(
            info.flightNumberRaw,
            dateKey,
            preferredOrigin,
            params.flightStatusDetails
          )
        : null;

      const schedInboundRoute = resolveInboundRouteBeforeStation(
        info.flightCode,
        station,
        daySegments,
        info.sameFlightManifests,
        statusDetail,
        info.manifest?.origin
      );
      const fromStations = info.isKpOperated
        ? schedInboundRoute
        : schedInboundRoute || info.partnerFromStations;

      // STA from native schedule (non-PTRG)
      const sta = normalizeTimeToHHmm(
        info.scheduleSeg && !info.scheduleSeg.arrFromPtrg
          ? info.scheduleSeg.schedArrFormatted
          : info.partnerSta
      );

      // ETA from PTRG* arrival leg matching `station`, else schedule actualArrFormatted / arrFromPtrg
      let eta = "";
      let etaActual = false;
      if (info.isKpOperated) {
        const ptrgArr = resolveArrivalTimeFromStatusDetail(
          {
            flightNumber: info.flightNumberRaw,
            date: dateKey,
            origin: preferredOrigin,
            destination: station,
          },
          params.flightStatusDetails
        );
        if (ptrgArr?.arrTime) {
          eta = normalizeTimeToHHmm(ptrgArr.arrTime);
          etaActual = ptrgArr.isActual;
        } else if (info.scheduleSeg?.actualArrFormatted) {
          eta = normalizeTimeToHHmm(info.scheduleSeg.actualArrFormatted);
        } else if (
          info.scheduleSeg?.arrFromPtrg &&
          info.scheduleSeg.schedArrFormatted
        ) {
          eta = normalizeTimeToHHmm(info.scheduleSeg.schedArrFormatted);
          etaActual = Boolean(info.scheduleSeg.arrIsActualFromPtrg);
        } else if (statusDetail) {
          const destLeg = statusDetail.legs.find(
            (l) => l.station.toUpperCase() === station && Boolean(l.eta)
          );
          if (destLeg) {
            eta = normalizeTimeToHHmm(destLeg.eta);
            etaActual = Boolean(destLeg.etaActual);
          }
        }
      } else if (info.scheduleSeg?.actualArrFormatted) {
        eta = normalizeTimeToHHmm(info.scheduleSeg.actualArrFormatted);
      } else if (
        info.scheduleSeg?.arrFromPtrg &&
        info.scheduleSeg.schedArrFormatted
      ) {
        eta = normalizeTimeToHHmm(info.scheduleSeg.schedArrFormatted);
        etaActual = Boolean(info.scheduleSeg.arrIsActualFromPtrg);
      }

      const aircraftReg = info.isKpOperated
        ? (statusDetail?.registration || "").trim().toUpperCase()
        : "";
      const aircraftType = info.isKpOperated
        ? (
            statusDetail?.aircraftType ||
            info.scheduleSeg?.gdAircraftType ||
            info.manifest?.aircraftType ||
            ""
          )
            .trim()
            .toUpperCase()
        : "";
      const cap =
        info.isKpOperated && statusDetail && statusDetail.totalCapacity > 0
          ? statusDetail.totalCapacity
          : null;

      // Sum CNX across all outbound columns for this inbound row
      let cnx = 0;
      for (const col of outboundColumns) {
        const entries = cellPaxMap.get(`${info.flightCode}::${col.key}`);
        if (entries) cnx += entries.size;
      }

      const eligibleManifestPax = info.manifest
        ? info.manifest.passengers.filter(isPassengerEligible)
        : [];
      const hasManifest = Boolean(info.manifest);

      let paxTotal: number | null = null;
      let lclPax: number | null = null;
      if (info.isKpOperated) {
        if (hasManifest) {
          paxTotal = eligibleManifestPax.length;
          lclPax = paxTotal - cnx;
        } else {
          paxTotal = null;
          lclPax = null;
        }
      }

      const sf =
        info.isKpOperated && cap && cap > 0 && paxTotal !== null
          ? paxTotal / cap
          : null;

      // Parking / Gate if arriving segment/status carries gate at destination
      const park = "";

      const offDatesArr = !info.isKpOperated
        ? sortDcsDatesAsc(info.offDates)
        : [];
      const dateLabel = offDatesArr.length > 0 ? offDatesArr.join(", ") : undefined;

      return {
        key: info.flightCode,
        carrier: info.carrier,
        flightNumberRaw: info.flightNumberRaw,
        flightCode: info.flightCode,
        isKpOperated: info.isKpOperated,
        fromStations,
        sta,
        eta,
        etaActual,
        aircraftReg,
        aircraftType,
        cap,
        cnx,
        pax: paxTotal,
        lclPax,
        sf,
        park,
        hasManifest,
        manifestFlightId: info.manifest?.id,
        ...(offDatesArr.length > 0 ? { offDates: offDatesArr, dateLabel } : {}),
      };
    }
  );

  inboundRows.sort((a, b) => {
    if (a.isKpOperated !== b.isKpOperated) return a.isKpOperated ? -1 : 1;
    const ta = timeToSortMinutes(a.sta || a.eta);
    const tb = timeToSortMinutes(b.sta || b.eta);
    if (ta !== tb) return ta - tb;
    return a.flightCode.localeCompare(b.flightCode);
  });

  // ---------------------------------------------------------------------------
  // 6. Flatten Cell Passenger Lists & Compute Top Summary (IN / OUT / TTL)
  // ---------------------------------------------------------------------------
  const cells: Record<string, HubConnectionPassengerEntry[]> = {};
  for (const [k, paxMap] of cellPaxMap.entries()) {
    cells[k] = Array.from(paxMap.values());
  }

  const kpInbound = inboundRows.filter((r) => r.isKpOperated);
  const kpOutbound = outboundColumns.filter((c) => c.isKpOperated);

  const inAc = kpInbound.length;
  const outAc = kpOutbound.length;
  const ttlAc = (inAc + outAc) / 2;

  const inSeats = kpInbound.reduce((s, r) => s + (r.cap || 0), 0);
  const outSeats = kpOutbound.reduce((s, c) => s + (c.cap || 0), 0);
  const ttlSeats = inSeats + outSeats;

  const inPax = kpInbound.reduce((s, r) => s + (r.pax || 0), 0);
  const outPax = kpOutbound.reduce((s, c) => s + (c.pax || 0), 0);
  const ttlPax = inPax + outPax;

  const inSf = inSeats > 0 ? inPax / inSeats : null;
  const outSf = outSeats > 0 ? outPax / outSeats : null;
  const ttlSf = ttlSeats > 0 ? ttlPax / ttlSeats : null;

  const totalConnections = outboundColumns.reduce((s, c) => s + c.cnx, 0);
  const totalLocalInbound = kpInbound.reduce(
    (s, r) => s + (r.lclPax !== null ? Math.max(0, r.lclPax) : 0),
    0
  );
  const totalLocalOutbound = kpOutbound.reduce((s, c) => s + c.localPax, 0);

  const missingCapacityCount =
    kpInbound.filter((r) => !r.cap).length +
    kpOutbound.filter((c) => !c.cap).length;
  const missingEtaCount = kpInbound.filter((r) => !r.eta && !r.sta).length;

  return {
    station,
    dateKey,
    dateFormatted,
    mode,
    inboundRows,
    outboundColumns,
    cells,
    summary: {
      inAc,
      outAc,
      ttlAc,
      inSeats,
      outSeats,
      ttlSeats,
      inPax,
      outPax,
      ttlPax,
      inSf,
      outSf,
      ttlSf,
      totalConnections,
      totalLocalInbound,
      totalLocalOutbound,
      missingCapacityCount,
      missingEtaCount,
    },
  };
}

function formatRangeHeader(
  startDateKey: string,
  endDateKey: string,
  startYear = "26",
  endYear = "26"
): string {
  const sNorm = normalizeDcsFlightDate(startDateKey);
  const eNorm = normalizeDcsFlightDate(endDateKey);
  if (sNorm === eNorm) {
    return formatDcsDateForMatrixHeader(sNorm, startYear);
  }
  const sm = sNorm.match(/^(\d{2})([A-Z]{3})$/);
  const em = eNorm.match(/^(\d{2})([A-Z]{3})$/);
  if (!sm || !em) return `${sNorm} - ${eNorm}`;
  const sMonthIdx = MONTH_INDEX[sm[2]];
  const eMonthIdx = MONTH_INDEX[em[2]];
  const sYrNum = parseInt(startYear, 10);
  const eYrNum = parseInt(endYear, 10);
  const sFullYr = Number.isFinite(sYrNum) ? (sYrNum < 100 ? 2000 + sYrNum : sYrNum) : 2026;
  const eFullYr = Number.isFinite(eYrNum) ? (eYrNum < 100 ? 2000 + eYrNum : eYrNum) : 2026;
  const sMonthLabel = sMonthIdx !== undefined ? MONTHS_TITLE[sMonthIdx] : sm[2];
  const eMonthLabel = eMonthIdx !== undefined ? MONTHS_TITLE[eMonthIdx] : em[2];

  if (sFullYr === eFullYr) {
    return `${sm[1]} ${sMonthLabel} - ${em[1]} ${eMonthLabel} ${eFullYr}`;
  }
  return `${sm[1]} ${sMonthLabel} ${sFullYr} - ${em[1]} ${eMonthLabel} ${eFullYr}`;
}

function isoToSortNumber(iso?: string): number | null {
  if (!iso) return null;
  const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return parseInt(`${m[1]}${m[2]}${m[3]}`, 10);
}

/**
 * Builds the Daily Connection Matrix for a chosen station `S` over an inclusive
 * date interval `[startDateKey .. endDateKey]` or `[startIso .. endIso]`.
 * When resolving to a single day, delegates directly to `buildStationConnectionMatrix`.
 * Over multiple days, computes each day independently and merges totals cleanly.
 */
export function buildStationConnectionMatrixForRange(params: {
  station: string;
  startDateKey: string;
  endDateKey: string;
  startIso?: string;
  endIso?: string;
  flights: ManifestFlight[];
  scheduleSegments: FlightSegment[];
  flightStatusDetails: FlightStatusDetail[];
  mode?: HubMatrixMode;
}): HubConnectionMatrixData {
  const station = (params.station || "LFW").trim().toUpperCase();
  const mode: HubMatrixMode = params.mode === "FORECAST" ? "FORECAST" : "REAL";
  const startNorm = normalizeDcsFlightDate(params.startDateKey);
  const endNorm = normalizeDcsFlightDate(params.endDateKey || params.startDateKey);

  if (!startNorm || startNorm === "SANS_DATE") {
    return buildStationConnectionMatrix({
      station,
      dateKey: startNorm,
      flights: params.flights,
      scheduleSegments: params.scheduleSegments,
      flightStatusDetails: params.flightStatusDetails,
      mode,
    });
  }

  const allDates = getAvailableHubDates(params.flights, params.scheduleSegments);
  const dateMetaMap = new Map(allDates.map((d) => [d.dateKey, d]));
  const startMeta = dateMetaMap.get(startNorm);
  const endMeta = dateMetaMap.get(endNorm);

  const isoSortA = isoToSortNumber(params.startIso);
  const isoSortB = isoToSortNumber(params.endIso || params.startIso);

  const sortA = isoSortA ?? startMeta?.sortOrder ?? getDcsFlightDateSortOrder(startNorm);
  const sortB = isoSortB ?? endMeta?.sortOrder ?? getDcsFlightDateSortOrder(endNorm);
  const minSort = Math.min(sortA, sortB);
  const maxSort = Math.max(sortA, sortB);
  const firstKey = sortA <= sortB ? startNorm : endNorm;
  const lastKey = sortA <= sortB ? endNorm : startNorm;
  const firstYear =
    (params.startIso && sortA <= sortB
      ? params.startIso.slice(0, 4)
      : params.endIso && sortB < sortA
      ? params.endIso.slice(0, 4)
      : (sortA <= sortB ? startMeta : endMeta)?.extractedYear) || "26";
  const lastYear =
    (params.endIso && sortA <= sortB
      ? params.endIso.slice(0, 4)
      : params.startIso && sortB < sortA
      ? params.startIso.slice(0, 4)
      : (sortA <= sortB ? endMeta : startMeta)?.extractedYear) || "26";

  const datesInRange = allDates
    .filter((d) => d.sortOrder >= minSort && d.sortOrder <= maxSort)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  if (datesInRange.length === 0) {
    const empty = buildStationConnectionMatrix({
      station,
      dateKey: firstKey,
      flights: [],
      scheduleSegments: [],
      flightStatusDetails: [],
      mode,
    });
    return {
      ...empty,
      dateKey: firstKey === lastKey ? firstKey : `${firstKey}_${lastKey}`,
      dateFormatted: formatRangeHeader(firstKey, lastKey, firstYear, lastYear),
    };
  }

  if (datesInRange.length === 1 && firstKey === lastKey) {
    return buildStationConnectionMatrix({
      station,
      dateKey: datesInRange[0].dateKey,
      flights: params.flights,
      scheduleSegments: params.scheduleSegments,
      flightStatusDetails: params.flightStatusDetails,
      mode,
    });
  }

  const dailyMatrices = datesInRange.map((d) =>
    buildStationConnectionMatrix({
      station,
      dateKey: d.dateKey,
      flights: params.flights,
      scheduleSegments: params.scheduleSegments,
      flightStatusDetails: params.flightStatusDetails,
      mode,
    })
  );

  // Merge Outbound Columns across all days
  interface OutAcc {
    col: HubMatrixOutboundColumn;
    regs: Set<string>;
    types: Set<string>;
    offDates: Set<string>;
    capSum: number;
    hasCap: boolean;
    paxSum: number;
    hasPax: boolean;
    localSum: number;
    cnxSum: number;
    localPassengers: HubConnectionPassengerEntry[];
  }
  const outAccMap = new Map<string, OutAcc>();

  for (const dm of dailyMatrices) {
    for (const col of dm.outboundColumns) {
      let acc = outAccMap.get(col.key);
      if (!acc) {
        acc = {
          col: { ...col },
          regs: new Set<string>(),
          types: new Set<string>(),
          offDates: new Set<string>(),
          capSum: 0,
          hasCap: false,
          paxSum: 0,
          hasPax: false,
          localSum: 0,
          cnxSum: 0,
          localPassengers: [],
        };
        outAccMap.set(col.key, acc);
      }
      if (!acc.col.isKpOperated && col.toStations) {
        const existingTokens = acc.col.toStations ? acc.col.toStations.split(/\s+/).filter(Boolean) : [];
        for (const t of col.toStations.split(/\s+/).filter(Boolean)) {
          if (!existingTokens.includes(t)) existingTokens.push(t);
        }
        acc.col.toStations = existingTokens.join(" ");
      } else if (!acc.col.toStations && col.toStations) {
        acc.col.toStations = col.toStations;
      }
      if (!acc.col.isKpOperated && col.offDates) {
        for (const d of col.offDates) acc.offDates.add(d);
      }
      if (!acc.col.std && col.std) acc.col.std = col.std;
      if (col.aircraftReg) acc.regs.add(col.aircraftReg);
      if (col.aircraftType) acc.types.add(col.aircraftType);
      if (col.cap !== null) {
        acc.capSum += col.cap;
        acc.hasCap = true;
      }
      if (col.pax !== null) {
        acc.paxSum += col.pax;
        acc.hasPax = true;
      }
      acc.localSum += col.localPax;
      acc.cnxSum += col.cnx;
      acc.col.hasManifest = acc.col.hasManifest || col.hasManifest;
      for (const lp of col.localPassengers) {
        acc.localPassengers.push({
          ...lp,
          key: `${dm.dateKey}::${lp.key}`,
          travelDate: dm.dateKey,
        });
      }
    }
  }

  const outboundColumns: HubMatrixOutboundColumn[] = Array.from(outAccMap.values()).map((acc) => {
    const regsArr = Array.from(acc.regs);
    const aircraftReg =
      regsArr.length === 0
        ? ""
        : regsArr.length <= 2
        ? regsArr.join("/")
        : `${regsArr.length} A/C`;
    const cap = acc.hasCap ? acc.capSum : null;
    const pax = acc.col.isKpOperated && acc.hasPax ? acc.paxSum : null;
    const sf =
      acc.col.isKpOperated && cap && cap > 0 && pax !== null ? pax / cap : null;
    const offDatesArr = !acc.col.isKpOperated
      ? sortDcsDatesAsc(acc.offDates)
      : [];
    const dateLabel = offDatesArr.length > 0 ? offDatesArr.join(", ") : undefined;

    return {
      ...acc.col,
      aircraftReg,
      aircraftType: Array.from(acc.types).join("/") || acc.col.aircraftType,
      cap,
      cnx: acc.cnxSum,
      pax,
      localPax: acc.localSum,
      sf,
      localPassengers: acc.localPassengers,
      offDates: offDatesArr.length > 0 ? offDatesArr : undefined,
      dateLabel,
    };
  });

  outboundColumns.sort((a, b) => {
    if (a.isKpOperated !== b.isKpOperated) return a.isKpOperated ? -1 : 1;
    const ta = timeToSortMinutes(a.std);
    const tb = timeToSortMinutes(b.std);
    if (ta !== tb) return ta - tb;
    return a.flightCode.localeCompare(b.flightCode);
  });

  // Merge Inbound Rows across all days
  interface InAcc {
    row: HubMatrixInboundRow;
    regs: Set<string>;
    types: Set<string>;
    etas: Set<string>;
    offDates: Set<string>;
    capSum: number;
    hasCap: boolean;
    paxSum: number;
    hasPax: boolean;
    lclSum: number;
    hasLcl: boolean;
    cnxSum: number;
  }
  const inAccMap = new Map<string, InAcc>();

  for (const dm of dailyMatrices) {
    for (const row of dm.inboundRows) {
      let acc = inAccMap.get(row.key);
      if (!acc) {
        acc = {
          row: { ...row },
          regs: new Set<string>(),
          types: new Set<string>(),
          etas: new Set<string>(),
          offDates: new Set<string>(),
          capSum: 0,
          hasCap: false,
          paxSum: 0,
          hasPax: false,
          lclSum: 0,
          hasLcl: false,
          cnxSum: 0,
        };
        inAccMap.set(row.key, acc);
      }
      if (!acc.row.isKpOperated && row.fromStations) {
        const existingTokens = acc.row.fromStations ? acc.row.fromStations.split(/\s+/).filter(Boolean) : [];
        for (const t of row.fromStations.split(/\s+/).filter(Boolean)) {
          if (!existingTokens.includes(t)) existingTokens.push(t);
        }
        acc.row.fromStations = existingTokens.join(" ");
      } else if (!acc.row.fromStations && row.fromStations) {
        acc.row.fromStations = row.fromStations;
      }
      if (!acc.row.isKpOperated && row.offDates) {
        for (const d of row.offDates) acc.offDates.add(d);
      }
      if (!acc.row.sta && row.sta) acc.row.sta = row.sta;
      if (row.eta) acc.etas.add(row.eta);
      if (row.aircraftReg) acc.regs.add(row.aircraftReg);
      if (row.aircraftType) acc.types.add(row.aircraftType);
      if (row.cap !== null) {
        acc.capSum += row.cap;
        acc.hasCap = true;
      }
      if (row.pax !== null) {
        acc.paxSum += row.pax;
        acc.hasPax = true;
      }
      if (row.lclPax !== null) {
        acc.lclSum += row.lclPax;
        acc.hasLcl = true;
      }
      acc.cnxSum += row.cnx;
      acc.row.hasManifest = acc.row.hasManifest || row.hasManifest;
    }
  }

  const inboundRows: HubMatrixInboundRow[] = Array.from(inAccMap.values()).map((acc) => {
    const regsArr = Array.from(acc.regs);
    const aircraftReg =
      regsArr.length === 0
        ? ""
        : regsArr.length <= 2
        ? regsArr.join("/")
        : `${regsArr.length} A/C`;
    const etasArr = Array.from(acc.etas);
    const eta = etasArr.length === 1 ? etasArr[0] : "";
    const cap = acc.hasCap ? acc.capSum : null;
    const pax = acc.row.isKpOperated && acc.hasPax ? acc.paxSum : null;
    const lclPax = acc.row.isKpOperated && acc.hasLcl ? acc.lclSum : null;
    const sf =
      acc.row.isKpOperated && cap && cap > 0 && pax !== null ? pax / cap : null;
    const offDatesArr = !acc.row.isKpOperated
      ? sortDcsDatesAsc(acc.offDates)
      : [];
    const dateLabel = offDatesArr.length > 0 ? offDatesArr.join(", ") : undefined;

    return {
      ...acc.row,
      eta,
      etaActual: etasArr.length === 1 ? acc.row.etaActual : false,
      aircraftReg,
      aircraftType: Array.from(acc.types).join("/") || acc.row.aircraftType,
      cap,
      cnx: acc.cnxSum,
      pax,
      lclPax,
      sf,
      offDates: offDatesArr.length > 0 ? offDatesArr : undefined,
      dateLabel,
    };
  });

  inboundRows.sort((a, b) => {
    if (a.isKpOperated !== b.isKpOperated) return a.isKpOperated ? -1 : 1;
    const ta = timeToSortMinutes(a.sta || a.eta);
    const tb = timeToSortMinutes(b.sta || b.eta);
    if (ta !== tb) return ta - tb;
    return a.flightCode.localeCompare(b.flightCode);
  });

  // Merge intersection cells
  const cells: Record<string, HubConnectionPassengerEntry[]> = {};
  for (const dm of dailyMatrices) {
    for (const [cellKey, entries] of Object.entries(dm.cells)) {
      if (!cells[cellKey]) cells[cellKey] = [];
      for (const entry of entries) {
        cells[cellKey].push({
          ...entry,
          key: `${dm.dateKey}::${entry.key}`,
          travelDate: dm.dateKey,
        });
      }
    }
  }

  const inAc = dailyMatrices.reduce((s, dm) => s + dm.summary.inAc, 0);
  const outAc = dailyMatrices.reduce((s, dm) => s + dm.summary.outAc, 0);
  const ttlAc = (inAc + outAc) / 2;

  const inSeats = dailyMatrices.reduce((s, dm) => s + dm.summary.inSeats, 0);
  const outSeats = dailyMatrices.reduce((s, dm) => s + dm.summary.outSeats, 0);
  const ttlSeats = inSeats + outSeats;

  const inPax = dailyMatrices.reduce((s, dm) => s + dm.summary.inPax, 0);
  const outPax = dailyMatrices.reduce((s, dm) => s + dm.summary.outPax, 0);
  const ttlPax = inPax + outPax;

  const inSf = inSeats > 0 ? inPax / inSeats : null;
  const outSf = outSeats > 0 ? outPax / outSeats : null;
  const ttlSf = ttlSeats > 0 ? ttlPax / ttlSeats : null;

  const totalConnections = outboundColumns.reduce((s, c) => s + c.cnx, 0);
  const totalLocalInbound = inboundRows
    .filter((r) => r.isKpOperated)
    .reduce((s, r) => s + (r.lclPax !== null ? Math.max(0, r.lclPax) : 0), 0);
  const totalLocalOutbound = outboundColumns
    .filter((c) => c.isKpOperated)
    .reduce((s, c) => s + c.localPax, 0);

  return {
    station,
    dateKey: firstKey === lastKey ? firstKey : `${firstKey}_${lastKey}`,
    dateFormatted: formatRangeHeader(firstKey, lastKey, firstYear, lastYear),
    mode,
    inboundRows,
    outboundColumns,
    cells,
    summary: {
      inAc,
      outAc,
      ttlAc,
      inSeats,
      outSeats,
      ttlSeats,
      inPax,
      outPax,
      ttlPax,
      inSf,
      outSf,
      ttlSf,
      totalConnections,
      totalLocalInbound,
      totalLocalOutbound,
      missingCapacityCount: inboundRows.filter((r) => r.isKpOperated && !r.cap).length +
        outboundColumns.filter((c) => c.isKpOperated && !c.cap).length,
      missingEtaCount: inboundRows.filter((r) => r.isKpOperated && !r.eta && !r.sta).length,
    },
  };
}

export { formatFlightTime };
