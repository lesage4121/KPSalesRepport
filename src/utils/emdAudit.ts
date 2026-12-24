/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { idbGetItem, idbRemoveItem, idbSetItem } from "./idbStorage";

import {
  EmdCouponDetail,
  EmdDocumentDetail,
  EmdFopEntry,
  EmdMonetaryValue,
  ManifestAncillaryItem,
  ManifestFlight,
  TktDocumentRow,
} from "../types";
import { downloadAnsiFile } from "./flightParser";
import { getDcsFlightDateSortOrder, normalizeDcsFlightDate } from "./manifestParser";

const EMD_AUDIT_STORAGE_KEY = "kp_emd_audit_details_v1";

export interface EmdAuditFlightRef {
  flightId: string;
  airline: string;
  flightNumber: string;
  date: string;
  origin: string;
  primaryDestination: string;
  route: string;
}

export interface EmdAuditRecord {
  emdNumber: string;
  wincmd: string;
  coupons: string[];
  passengerNames: string[];
  flights: EmdAuditFlightRef[];
  dates: string[];
  routes: string[];
  ancillaryDescriptions: string[];
  bagsCountDeclared: number;
  totalBagWeight: number;
}

export function normalizeEmdNumber(raw?: string): string {
  return (raw || "")
    .trim()
    .toUpperCase()
    .replace(/^WEMD\*/, "")
    .replace(/^EMD-/, "");
}

export function generateEmdWincmdCommand(emdNumber?: string): string {
  const clean = normalizeEmdNumber(emdNumber);
  return `WINCMD("PTRWEMD*${clean}")`;
}

export function normalizeBaseTicketNumber(raw?: string): string {
  const upper = (raw || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!upper) return "";
  // Strip trailing Sabre coupon suffix like C01, C1, C02
  return upper.replace(/C\d{1,2}$/, "");
}

export function getEmdLinkedTicketNumber(detail?: EmdDocumentDetail): string {
  if (!detail) return "";
  const primary = normalizeBaseTicketNumber(detail.issuedInConnectionWith);
  if (primary) return primary;
  for (const cpn of detail.coupons || []) {
    const conn = normalizeBaseTicketNumber(cpn.inConnectionWithDocument);
    if (conn) return conn;
  }
  return "";
}

export function isEmdUsed(detail?: EmdDocumentDetail): boolean {
  if (!detail) return false;
  const coupons = detail.coupons || [];
  if (coupons.length === 0) return false;
  return coupons.some(
    (c) => (c.status || "").trim().toUpperCase() === "USED"
  );
}

export function getEmdStatusBadge(detail?: EmdDocumentDetail): {
  code: string;
  isUsed: boolean;
} {
  if (!detail) return { code: "N/D", isUsed: false };
  const statuses = (detail.coupons || [])
    .map((c) => (c.status || "").trim().toUpperCase())
    .filter(Boolean);
  if (statuses.length === 0) return { code: "N/D", isUsed: false };
  const usedCount = statuses.filter((s) => s === "USED").length;
  if (usedCount === statuses.length) return { code: "USED", isUsed: true };
  if (usedCount > 0) return { code: "USED (PART)", isUsed: true };
  return { code: statuses[0], isUsed: false };
}

export interface EmdUsageMatchFlight {
  flightId: string;
  flightLabel: string;
  date: string;
  extractedYear?: string;
  origin: string;
  destination: string;
  ticketNumber?: string;
  ticketDate?: string;
  ticketStatus?: string;
  infantTicketNumber?: string;
  infantTicketStatus?: string;
  passengerTraveled: boolean;
}

export interface TicketUsageIndex {
  byTicket: Map<string, EmdUsageMatchFlight[]>;
  byEmd: Map<string, EmdUsageMatchFlight[]>;
}

export function isAssociatedTicketStatusUsed(rawStatus?: string): boolean {
  const s = (rawStatus || "").trim().toUpperCase();
  if (!s) return false;
  return (
    s === "USED" ||
    s === "U" ||
    s === "F" ||
    s === "FLOWN" ||
    s === "USED/FLOWN"
  );
}

export function isManualWemdDetail(detail?: EmdDocumentDetail): boolean {
  if (!detail) return false;
  if (
    detail.dataSource === "MANUAL_WEMD" ||
    detail.dataSource === "MANUAL_WEMD+TKTDOCUMENT"
  ) {
    return true;
  }
  if (detail.dataSource === "TKTDOCUMENT_DB") {
    return false;
  }
  // Pre-existing W*EMD entries saved without explicit dataSource have no tktDocument
  return !detail.tktDocument;
}

function getCandidateTicketStatusForEmd(
  cand: EmdUsageMatchFlight,
  linkedTickets: string[]
): string | undefined {
  if (
    cand.infantTicketNumber &&
    linkedTickets.includes(cand.infantTicketNumber) &&
    (!cand.ticketNumber || cand.infantTicketNumber !== cand.ticketNumber)
  ) {
    return cand.infantTicketStatus;
  }
  return cand.ticketStatus;
}

export function collectEmdMatchCandidates(
  emdNumber: string,
  linkedTickets: string[],
  index?: TicketUsageIndex
): EmdUsageMatchFlight[] {
  if (!index) return [];
  const candidates: EmdUsageMatchFlight[] = [];
  const seenKeys = new Set<string>();
  const addCandidate = (list?: EmdUsageMatchFlight[]) => {
    if (!list) return;
    for (const item of list) {
      const k = `${item.flightId}|${item.destination}|${item.ticketNumber || ""}|${
        item.infantTicketNumber || ""
      }`;
      if (!seenKeys.has(k)) {
        seenKeys.add(k);
        candidates.push(item);
      }
    }
  };

  for (const rawTkt of linkedTickets) {
    const cleanTkt = normalizeBaseTicketNumber(rawTkt);
    if (cleanTkt) addCandidate(index.byTicket.get(cleanTkt));
  }
  const cleanEmd = normalizeEmdNumber(emdNumber);
  if (cleanEmd) addCandidate(index.byEmd.get(cleanEmd));

  return candidates;
}

export function resolveDefaultEmdStatusFromUsage(
  emdNumber: string,
  linkedTickets: string[],
  index?: TicketUsageIndex,
  couponRoute?: string
): { isUsed: boolean; statusCode: string; linkedTicketNumber: string } {
  const normalizedLinked = linkedTickets
    .map((t) => normalizeBaseTicketNumber(t))
    .filter(Boolean);
  const candidates = collectEmdMatchCandidates(emdNumber, normalizedLinked, index);

  const firstLinkedFromIndex =
    normalizedLinked[0] ||
    candidates.find((c) => c.ticketNumber)?.ticketNumber ||
    "";

  if (candidates.length === 0) {
    return {
      isUsed: false,
      statusCode: "OPEN",
      linkedTicketNumber: firstLinkedFromIndex,
    };
  }

  const cleanRoute = (couponRoute || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
  const routeMatches =
    cleanRoute.length === 6
      ? candidates.filter(
          (c) =>
            `${(c.origin || "").toUpperCase()}${(
              c.destination || ""
            ).toUpperCase()}` === cleanRoute
        )
      : candidates;

  const pool =
    cleanRoute.length === 6
      ? routeMatches
      : candidates;

  const hasTraveledAndUsed = pool.some((cand) => {
    if (!cand.passengerTraveled) return false;
    const tktStatus = getCandidateTicketStatusForEmd(cand, normalizedLinked);
    return isAssociatedTicketStatusUsed(tktStatus);
  });

  return {
    isUsed: hasTraveledAndUsed,
    statusCode: hasTraveledAndUsed ? "USED" : "OPEN",
    linkedTicketNumber: firstLinkedFromIndex,
  };
}

export function buildTicketUsageIndex(
  flights: ManifestFlight[]
): TicketUsageIndex {
  const byTicket = new Map<string, EmdUsageMatchFlight[]>();
  const byEmd = new Map<string, EmdUsageMatchFlight[]>();

  const pushUnique = (
    map: Map<string, EmdUsageMatchFlight[]>,
    key: string,
    entry: EmdUsageMatchFlight
  ) => {
    if (!key) return;
    const arr = map.get(key) || [];
    if (
      !arr.some(
        (x) =>
          x.flightId === entry.flightId &&
          x.destination === entry.destination &&
          (x.ticketNumber || "") === (entry.ticketNumber || "") &&
          (x.infantTicketNumber || "") === (entry.infantTicketNumber || "")
      )
    ) {
      arr.push(entry);
      map.set(key, arr);
    }
  };

  for (const flight of flights) {
    const flightLabel = `${flight.airline} ${flight.flightNumber}`;
    for (const pax of flight.passengers) {
      const tkt = normalizeBaseTicketNumber(
        pax.ticket?.ticketNumber || pax.ticket?.paperTicketNumber
      );
      const infTkt = normalizeBaseTicketNumber(pax.infant?.ticket?.ticketNumber);
      const baseEntry: EmdUsageMatchFlight = {
        flightId: flight.id,
        flightLabel,
        date: flight.date,
        extractedYear: flight.extractedYear,
        origin: flight.origin,
        destination: pax.destination || flight.primaryDestination,
        ticketNumber: tkt || undefined,
        ticketDate: pax.ticket?.date,
        ticketStatus: pax.ticket?.status,
        infantTicketNumber: infTkt || undefined,
        infantTicketStatus: pax.infant?.ticket?.status,
        passengerTraveled: !pax.isOffloadedOrNoSeat,
      };
      if (tkt) pushUnique(byTicket, tkt, baseEntry);
      if (infTkt) pushUnique(byTicket, infTkt, baseEntry);

      for (const rawEmd of pax.emdNumbers || []) {
        pushUnique(byEmd, normalizeEmdNumber(rawEmd), baseEntry);
      }
      for (const anc of pax.ancillaries || []) {
        if (anc.emdNumber) {
          pushUnique(byEmd, normalizeEmdNumber(anc.emdNumber), baseEntry);
        }
      }
    }
  }

  return { byTicket, byEmd };
}

export function parseDcsDateMeta(
  rawDate?: string,
  fallbackYear?: string
): { dateKey: string; sortOrder: number } {
  const clean = (rawDate || "").trim().toUpperCase();
  if (!clean) return { dateKey: "N/D", sortOrder: Number.MAX_SAFE_INTEGER };
  const m = clean.match(/^(\d{2}[A-Z]{3})(\d{2,4})?$/);
  if (m) {
    const dateKey = normalizeDcsFlightDate(m[1]);
    const year = m[2]
      ? m[2].length === 2
        ? `20${m[2]}`
        : m[2]
      : fallbackYear;
    return {
      dateKey,
      sortOrder: getDcsFlightDateSortOrder(m[1], year),
    };
  }
  return {
    dateKey: normalizeDcsFlightDate(clean) || clean,
    sortOrder: getDcsFlightDateSortOrder(clean, fallbackYear),
  };
}

export interface EmdUsageResolution {
  isUsed: boolean;
  statusCode: string;
  linkedTicketNumber: string;
  issueDateKey: string;
  issueDateSortOrder: number;
  usageDateKey: string;
  usageDateSortOrder: number;
  usageDateSource: "TICKET_FLIGHT" | "TICKET_DATE" | "ISSUE_FALLBACK" | "NONE";
  matchedFlight?: EmdUsageMatchFlight;
  matchedFlights: EmdUsageMatchFlight[];
}

export function resolveEmdUsageInfo(
  detail: EmdDocumentDetail,
  index?: TicketUsageIndex
): EmdUsageResolution {
  const rawBadge = getEmdStatusBadge(detail);
  const linkedTickets = Array.from(
    new Set(
      [
        detail.issuedInConnectionWith,
        ...(detail.coupons || []).map((c) => c.inConnectionWithDocument),
      ]
        .map((t) => normalizeBaseTicketNumber(t))
        .filter(Boolean)
    )
  );
  const issueMeta = parseDcsDateMeta(detail.dateOfIssue);

  const candidates = collectEmdMatchCandidates(
    detail.emdNumber,
    linkedTickets,
    index
  );
  const linkedTicketNumber =
    getEmdLinkedTicketNumber(detail) ||
    candidates.find((c) => c.ticketNumber)?.ticketNumber ||
    "";

  // Manual W*EMD details ALWAYS use the status reported in those W*EMD details.
  // Non-manual details (e.g. TktDocuments) use passenger travel + associated ticket USED status.
  let effectiveBadge = rawBadge;
  if (!isManualWemdDetail(detail) && index) {
    const coupons = detail.coupons || [];
    if (coupons.length > 0) {
      const couponStatuses = coupons.map((c) => {
        const cTickets = c.inConnectionWithDocument
          ? [c.inConnectionWithDocument, ...linkedTickets]
          : linkedTickets;
        return resolveDefaultEmdStatusFromUsage(
          detail.emdNumber,
          cTickets,
          index,
          c.route
        ).statusCode;
      });
      const usedCount = couponStatuses.filter((s) => s === "USED").length;
      if (usedCount === couponStatuses.length) {
        effectiveBadge = { code: "USED", isUsed: true };
      } else if (usedCount > 0) {
        effectiveBadge = { code: "USED (PART)", isUsed: true };
      } else {
        effectiveBadge = { code: "OPEN", isUsed: false };
      }
    } else {
      const fallback = resolveDefaultEmdStatusFromUsage(
        detail.emdNumber,
        linkedTickets,
        index
      );
      effectiveBadge = {
        code: fallback.statusCode,
        isUsed: fallback.isUsed,
      };
    }
  }

  // Pick candidate matching coupon route (prioritizing USED coupons), else first chronological candidate
  const usedCouponRoutes = new Set(
    (detail.coupons || [])
      .filter((c) => (c.status || "").trim().toUpperCase() === "USED")
      .map((c) => (c.route || "").trim().toUpperCase())
      .filter(Boolean)
  );
  const allCouponRoutes = new Set(
    (detail.coupons || [])
      .map((c) => (c.route || "").trim().toUpperCase())
      .filter(Boolean)
  );

  let matchedFlight: EmdUsageMatchFlight | undefined;
  if (candidates.length > 0) {
    matchedFlight =
      candidates.find((c) => usedCouponRoutes.has(`${c.origin}${c.destination}`)) ||
      candidates.find((c) => allCouponRoutes.has(`${c.origin}${c.destination}`)) ||
      candidates.find(
        (c) =>
          c.passengerTraveled &&
          isAssociatedTicketStatusUsed(
            getCandidateTicketStatusForEmd(c, linkedTickets)
          )
      ) ||
      candidates.find((c) => isAssociatedTicketStatusUsed(c.ticketStatus)) ||
      candidates[0];
  }

  if (matchedFlight) {
    const flightDateRaw = matchedFlight.date || matchedFlight.ticketDate;
    const meta = parseDcsDateMeta(flightDateRaw, matchedFlight.extractedYear);
    if (meta.dateKey !== "N/D") {
      return {
        isUsed: effectiveBadge.isUsed,
        statusCode: effectiveBadge.code,
        linkedTicketNumber,
        issueDateKey: issueMeta.dateKey,
        issueDateSortOrder: issueMeta.sortOrder,
        usageDateKey: meta.dateKey,
        usageDateSortOrder: meta.sortOrder,
        usageDateSource: matchedFlight.date ? "TICKET_FLIGHT" : "TICKET_DATE",
        matchedFlight,
        matchedFlights: candidates,
      };
    }
  }

  return {
    isUsed: effectiveBadge.isUsed,
    statusCode: effectiveBadge.code,
    linkedTicketNumber,
    issueDateKey: issueMeta.dateKey,
    issueDateSortOrder: issueMeta.sortOrder,
    usageDateKey: issueMeta.dateKey,
    usageDateSortOrder: issueMeta.sortOrder,
    usageDateSource: issueMeta.dateKey !== "N/D" ? "ISSUE_FALLBACK" : "NONE",
    matchedFlight: undefined,
    matchedFlights: [],
  };
}

export function formatEmdRoute(route: string): string {
  const clean = (route || "").trim().toUpperCase();
  if (/^[A-Z]{6}$/.test(clean)) {
    return `${clean.slice(0, 3)} → ${clean.slice(3, 6)}`;
  }
  return clean;
}

export function normalizeCouponCode(coupon?: string): string {
  const clean = (coupon || "").trim().toUpperCase();
  if (!clean) return "";
  const match = clean.match(/^C?(\d{1,2})$/);
  if (match) {
    return `C${match[1].padStart(2, "0")}`;
  }
  return clean;
}

export function formatEmdRouteCouponLabel(
  route?: string,
  couponNumber?: string
): string {
  const r = (route || "").trim().toUpperCase().replace(/[^A-Z]/g, "");
  const c = normalizeCouponCode(couponNumber);
  if (r && c) return `${r} ${c}`;
  return r || c;
}

export interface EmdRouteCouponPair {
  route: string;
  coupon: string;
  label: string;
  flightCode?: string;
  status?: string;
  rfisc?: string;
  subCode?: string;
  description?: string;
}

export function getEmdRouteCouponPairs(
  detail?: EmdDocumentDetail,
  ancillaries: ManifestAncillaryItem[] = [],
  emdNumber?: string
): EmdRouteCouponPair[] {
  const targetEmd = normalizeEmdNumber(emdNumber || detail?.emdNumber || "");
  const pairs: EmdRouteCouponPair[] = [];
  const seenKeys = new Set<string>();

  const pushPair = (p: Omit<EmdRouteCouponPair, "label">) => {
    const r = (p.route || "").trim().toUpperCase().replace(/[^A-Z]/g, "");
    const c = normalizeCouponCode(p.coupon);
    if (!r && !c) return;
    const label = formatEmdRouteCouponLabel(r, c);
    const key = `${r}|${c}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    pairs.push({
      ...p,
      route: r,
      coupon: c,
      label,
    });
  };

  if (detail?.coupons && detail.coupons.length > 0) {
    for (const cpn of detail.coupons) {
      pushPair({
        route: cpn.route,
        coupon: cpn.couponNumber,
        status: cpn.status,
        rfisc: cpn.rfisc,
        subCode: cpn.reasonForIssuanceSubCode,
      });
    }
  }

  for (const anc of ancillaries) {
    if (targetEmd && anc.emdNumber && normalizeEmdNumber(anc.emdNumber) !== targetEmd) {
      continue;
    }
    if (targetEmd && !anc.emdNumber) continue;
    if (!anc.route && !anc.emdCoupon) continue;
    pushPair({
      route: anc.route || "",
      coupon: anc.emdCoupon || "",
      flightCode: anc.flightCode,
      description: anc.description,
    });
  }

  return pairs.sort((a, b) => a.coupon.localeCompare(b.coupon) || a.route.localeCompare(b.route));
}

export function formatCleanNumber(
  num: number,
  locale = "fr-FR",
  minDigits = 0,
  maxDigits = 0
): string {
  if (!Number.isFinite(num)) return "—";
  return num
    .toLocaleString(locale, {
      minimumFractionDigits: minDigits,
      maximumFractionDigits: maxDigits,
    })
    .replace(/[\u202F\u00A0]/g, " ");
}

export function formatEmdMonetaryValue(
  val?: EmdMonetaryValue,
  locale = "fr-FR"
): string {
  if (!val) return "—";
  const hasDecimals = /\.\d{1,2}$/.test(val.rawAmount.trim());
  const formattedNum = Number.isFinite(val.amount)
    ? formatCleanNumber(val.amount, locale, hasDecimals ? 2 : 0, hasDecimals ? 2 : 0)
    : val.rawAmount;
  return `${formattedNum} ${val.currency}`;
}

export function formatFopMethodLabel(
  code: string,
  language: "fr" | "en" = "fr"
): string {
  const upper = (code || "").trim().toUpperCase();
  if (upper === "CA") return language === "en" ? "Cash (CA)" : "Espèces (CA)";
  if (upper === "VI") return language === "en" ? "Visa Card (VI)" : "Carte Visa (VI)";
  if (upper === "MC" || upper === "CA/MC")
    return language === "en" ? "Mastercard (MC)" : "Mastercard (MC)";
  if (upper === "AX") return language === "en" ? "Amex (AX)" : "Amex (AX)";
  if (upper === "CC") return language === "en" ? "Credit Card (CC)" : "Carte Bancaire (CC)";
  if (upper === "CK") return language === "en" ? "Cheque (CK)" : "Chèque (CK)";
  return upper || "—";
}

export interface EmdIssuanceInfo {
  issuingOffice?: string;
  issuingStation?: string;
  issuingPointCode?: string;
  issuingAgent?: string; // Full station + sign-in e.g. COOC06
  issuingAgentSignIn?: string; // Raw sign-in e.g. C06
  issuingStationNumber?: string;
}

export function formatCompositeAgentId(
  station?: string,
  signIn?: string
): string | undefined {
  const st = (station || "").trim().toUpperCase();
  const ag = (signIn || "").trim().toUpperCase();
  if (!ag) return undefined;
  if (!st) return ag;
  if (ag.startsWith(st) && ag.length > st.length) return ag;
  return `${st}${ag}`;
}

export function parseIssuedAtLine(issuedAt?: string): EmdIssuanceInfo {
  const clean = (issuedAt || "").replace(/\s+/g, " ").trim().toUpperCase();
  if (!clean) return {};

  // Format: "COOAP COO C06 STA-03222962"
  const fullMatch = clean.match(
    /^([A-Z0-9]{3,10})\s+([A-Z]{3})\s+([A-Z0-9]+)\s+STA-([A-Z0-9]+)$/
  );
  if (fullMatch) {
    const issuingOffice = fullMatch[1];
    const issuingStation = fullMatch[2];
    const signIn = fullMatch[3];
    const issuingPointCode = issuingOffice.startsWith(issuingStation)
      ? issuingOffice.slice(issuingStation.length) || undefined
      : issuingOffice.length >= 5
      ? issuingOffice.slice(3, 5)
      : undefined;
    return {
      issuingOffice,
      issuingStation,
      issuingPointCode,
      issuingAgent: formatCompositeAgentId(issuingStation, signIn),
      issuingAgentSignIn: signIn,
      issuingStationNumber: fullMatch[4],
    };
  }

  // Fallback without STA- or with missing space
  const staMatch = clean.match(/\bSTA-([A-Z0-9]+)\b/);
  const tokens = clean.replace(/\bSTA-[A-Z0-9]+\b/, "").trim().split(/\s+/).filter(Boolean);
  const officeToken = tokens[0];
  const stationToken =
    tokens[1] && /^[A-Z]{3}$/.test(tokens[1])
      ? tokens[1]
      : officeToken && /^[A-Z]{3}/.test(officeToken)
      ? officeToken.slice(0, 3)
      : undefined;
  const signInToken =
    tokens[2] || (tokens[1] && tokens[1] !== stationToken ? tokens[1] : undefined);
  const pointCode =
    officeToken && stationToken && officeToken.startsWith(stationToken)
      ? officeToken.slice(stationToken.length) || undefined
      : undefined;

  return {
    issuingOffice: officeToken,
    issuingStation: stationToken,
    issuingPointCode: pointCode,
    issuingAgent: formatCompositeAgentId(stationToken, signInToken),
    issuingAgentSignIn: signInToken,
    issuingStationNumber: staMatch?.[1],
  };
}

export function getEmdIssuanceInfo(detail?: EmdDocumentDetail): EmdIssuanceInfo {
  if (!detail) return {};
  if (
    detail.issuingStation ||
    detail.issuingAgent ||
    detail.issuingStationNumber ||
    detail.issuingPointCode
  ) {
    const parsedFallback = detail.issuedAt ? parseIssuedAtLine(detail.issuedAt) : {};
    const station = detail.issuingStation || parsedFallback.issuingStation;
    const rawSignIn =
      detail.issuingAgentSignIn ||
      parsedFallback.issuingAgentSignIn ||
      detail.issuingAgent;
    return {
      issuingOffice: detail.issuingOffice || parsedFallback.issuingOffice,
      issuingStation: station,
      issuingPointCode: detail.issuingPointCode || parsedFallback.issuingPointCode,
      issuingAgent: formatCompositeAgentId(station, rawSignIn),
      issuingAgentSignIn: rawSignIn,
      issuingStationNumber:
        detail.issuingStationNumber || parsedFallback.issuingStationNumber,
    };
  }
  return parseIssuedAtLine(detail.issuedAt);
}

export function formatIssuingPointLabel(
  pointCode?: string,
  language: "fr" | "en" = "fr"
): string {
  const code = (pointCode || "").trim().toUpperCase();
  if (!code) return "";
  if (code === "AP") return language === "en" ? "Airport" : "Aéroport";
  if (code === "CT") return language === "en" ? "City Office" : "Agence Ville";
  if (code === "IB") return language === "en" ? "Online" : "En ligne";
  if (code === "EM") return language === "en" ? "Hub Counter" : "Comptoir Hub";
  return code;
}

export interface EmdBaggagePieceBreakdown {
  isExcessBaggage: boolean;
  pieces32kg: number;
  pieces23kg: number;
  specialBagPieces: number;
  inFlightUpgradeCount: number;
  otherServiceCount: number;
  excessWeightKg: number;
  unitWeightsKg: number[];
  segmentsCount: number;
  journeyLabel?: string;
}

export interface AncillaryBaggageSummary {
  qty: number;
  paidWeightKg: number;
  unitWeightsKg: number[];
  segmentsCount: number;
  routes: string[];
  journeyLabel?: string;
}

export function parseBaggageUnitWeightKg(text?: string): number | null {
  if (!text) return null;
  const upper = text.toUpperCase();
  const kgMatch = upper.match(/(\d{1,3}(?:[.,]\d+)?)\s*KG\b/);
  if (kgMatch) {
    const val = parseFloat(kgMatch[1].replace(",", "."));
    if (Number.isFinite(val) && val > 0 && val <= 200) return val;
  }
  if (/0C6|UPTO70LB/.test(upper)) return 32;
  if (/0C3|UPTO50LB/.test(upper)) return 23;
  return null;
}

export function buildJourneyChainLabel(routes: string[]): string | undefined {
  const valid = routes
    .map((r) => r.trim().toUpperCase().replace(/[^A-Z]/g, ""))
    .filter((r) => r.length === 6);
  const unique = Array.from(new Set(valid));
  if (unique.length < 2) return undefined;

  const pairs = unique.map((r) => ({ from: r.slice(0, 3), to: r.slice(3, 6) }));
  const destinations = new Set(pairs.map((p) => p.to));
  const start = pairs.find((p) => !destinations.has(p.from)) || pairs[0];

  const remaining = [...pairs];
  const chain: string[] = [start.from, start.to];
  const startIdx = remaining.indexOf(start);
  if (startIdx >= 0) remaining.splice(startIdx, 1);

  let guard = 0;
  while (remaining.length > 0 && guard < 20) {
    guard++;
    const last = chain[chain.length - 1];
    const nextIdx = remaining.findIndex((p) => p.from === last);
    if (nextIdx === -1) break;
    chain.push(remaining[nextIdx].to);
    remaining.splice(nextIdx, 1);
  }

  if (remaining.length === 0 && chain.length >= 3) {
    return chain.join(" → ");
  }
  return undefined;
}

export function summarizeBaggageAncillariesForEmd(
  ancillaries: ManifestAncillaryItem[]
): AncillaryBaggageSummary {
  const bgAncs = (ancillaries || []).filter((a) => {
    const st = (a.serviceType || "").toUpperCase();
    const desc = (a.description || "").toUpperCase();
    return (
      st === "BG" ||
      desc.includes("BAG") ||
      desc.includes("KG") ||
      desc.includes("LB") ||
      desc.includes("PIECE") ||
      desc.includes("PC")
    );
  });

  if (bgAncs.length === 0) {
    return {
      qty: 0,
      paidWeightKg: 0,
      unitWeightsKg: [],
      segmentsCount: 0,
      routes: [],
      journeyLabel: undefined,
    };
  }

  type CouponEntry = { qty: number; unitWeightKg: number | null };
  const byRoute = new Map<string, Map<string, CouponEntry>>();
  const routeOrder: string[] = [];
  const unitWeightSet = new Set<number>();

  bgAncs.forEach((anc, idx) => {
    const cleanRoute = (anc.route || "").trim().toUpperCase().replace(/[^A-Z]/g, "");
    const routeKey = cleanRoute.length === 6 ? cleanRoute : "__NO_ROUTE__";
    const couponKey = (anc.emdCoupon || `IDX-${idx}`).trim().toUpperCase();
    const qVal = anc.quantity && anc.quantity > 0 ? anc.quantity : 1;
    const unitWeight =
      parseBaggageUnitWeightKg(`${anc.description || ""} ${anc.rawHeader || ""}`);
    if (unitWeight !== null) unitWeightSet.add(unitWeight);

    let couponMap = byRoute.get(routeKey);
    if (!couponMap) {
      couponMap = new Map<string, CouponEntry>();
      byRoute.set(routeKey, couponMap);
      if (routeKey !== "__NO_ROUTE__") routeOrder.push(routeKey);
    }

    const prev = couponMap.get(couponKey);
    if (!prev) {
      couponMap.set(couponKey, { qty: qVal, unitWeightKg: unitWeight });
    } else {
      couponMap.set(couponKey, {
        qty: Math.max(prev.qty, qVal),
        unitWeightKg:
          unitWeight !== null && prev.unitWeightKg !== null
            ? Math.max(prev.unitWeightKg, unitWeight)
            : unitWeight ?? prev.unitWeightKg,
      });
    }
  });

  let maxRouteQty = 0;
  let maxRouteWeightKg = 0;

  for (const [routeKey, couponMap] of byRoute.entries()) {
    const entries = Array.from(couponMap.values());
    if (routeKey === "__NO_ROUTE__") {
      // Without explicit route info, multiple coupons in one EMD may be connecting legs:
      // take max across coupons to avoid double-counting.
      for (const e of entries) {
        maxRouteQty = Math.max(maxRouteQty, e.qty);
        if (e.unitWeightKg !== null) {
          maxRouteWeightKg = Math.max(maxRouteWeightKg, e.qty * e.unitWeightKg);
        }
      }
    } else {
      // Within the exact same route, sum distinct coupons (multiple bags bought on same leg).
      // Across different routes (connecting legs or return leg), take max (single journey allowance).
      let routeQty = 0;
      let routeWeight = 0;
      for (const e of entries) {
        routeQty += e.qty;
        if (e.unitWeightKg !== null) {
          routeWeight += e.qty * e.unitWeightKg;
        }
      }
      maxRouteQty = Math.max(maxRouteQty, routeQty);
      maxRouteWeightKg = Math.max(maxRouteWeightKg, routeWeight);
    }
  }

  return {
    qty: maxRouteQty,
    paidWeightKg: maxRouteWeightKg,
    unitWeightsKg: Array.from(unitWeightSet).sort((a, b) => b - a),
    segmentsCount: routeOrder.length,
    routes: routeOrder,
    journeyLabel: buildJourneyChainLabel(routeOrder),
  };
}

export function classifyEmdBaggagePieces(
  detail: EmdDocumentDetail
): EmdBaggagePieceBreakdown {
  const emdRfiCode = (detail.tktDocument?.emd_rfi_code || "").trim().toUpperCase();
  const isBaggageReason =
    emdRfiCode === "C" || /BAGGAGE/i.test(detail.reasonForIssuance || "");
  const isInFlightReason = /IN-FLIGHT|UPGRADE/i.test(
    detail.reasonForIssuance || ""
  );

  type RouteBucket = {
    coupons32: Map<string, number>;
    coupons23: Map<string, number>;
    couponsSpecial: Map<string, number>;
    couponsUpgrade: Map<string, number>;
    couponsOther: Map<string, number>;
    weightByCoupon: Map<string, { qty: number; unitWeightKg: number }>;
  };

  const byRoute = new Map<string, RouteBucket>();
  const routeOrder: string[] = [];
  const unitWeightSet = new Set<number>();

  const getBucket = (routeKey: string): RouteBucket => {
    let b = byRoute.get(routeKey);
    if (!b) {
      b = {
        coupons32: new Map(),
        coupons23: new Map(),
        couponsSpecial: new Map(),
        couponsUpgrade: new Map(),
        couponsOther: new Map(),
        weightByCoupon: new Map(),
      };
      byRoute.set(routeKey, b);
      if (routeKey !== "__NO_ROUTE__") routeOrder.push(routeKey);
    }
    return b;
  };

  const coupons = detail.coupons || [];
  coupons.forEach((cpn, idx) => {
    const qty = cpn.quantity && cpn.quantity > 0 ? cpn.quantity : 1;
    const sub = `${cpn.rfisc || ""} ${cpn.reasonForIssuanceSubCode || ""}`.toUpperCase();
    const cleanRoute = (cpn.route || "").trim().toUpperCase().replace(/[^A-Z]/g, "");
    const routeKey = cleanRoute.length === 6 ? cleanRoute : "__NO_ROUTE__";
    const cpnKey = (cpn.couponNumber || `IDX-${idx}`).trim().toUpperCase();
    const bucket = getBucket(routeKey);

    const parsedWeight = parseBaggageUnitWeightKg(sub);
    if (parsedWeight !== null) {
      unitWeightSet.add(parsedWeight);
      const prevW = bucket.weightByCoupon.get(cpnKey);
      if (!prevW || qty * parsedWeight > prevW.qty * prevW.unitWeightKg) {
        bucket.weightByCoupon.set(cpnKey, { qty, unitWeightKg: parsedWeight });
      }
    }

    if (/0C6|UPTO70LB|32KG/.test(sub)) {
      bucket.coupons32.set(cpnKey, Math.max(bucket.coupons32.get(cpnKey) || 0, qty));
    } else if (/0C3|UPTO50LB|23KG BAGGAGE/.test(sub)) {
      bucket.coupons23.set(cpnKey, Math.max(bucket.coupons23.get(cpnKey) || 0, qty));
    } else if (/0HQ|026|OBT|PET|GOLF|SPORT|BIKE|BULK/.test(sub)) {
      bucket.couponsSpecial.set(cpnKey, Math.max(bucket.couponsSpecial.get(cpnKey) || 0, qty));
    } else if (/0BJ|UPGRADE/.test(sub) || isInFlightReason) {
      bucket.couponsUpgrade.set(cpnKey, Math.max(bucket.couponsUpgrade.get(cpnKey) || 0, qty));
    } else if (isBaggageReason) {
      bucket.couponsSpecial.set(cpnKey, Math.max(bucket.couponsSpecial.get(cpnKey) || 0, qty));
    } else {
      bucket.couponsOther.set(cpnKey, Math.max(bucket.couponsOther.get(cpnKey) || 0, qty));
    }
  });

  const aggregateMap = (m: Map<string, number>, isNoRoute: boolean): number => {
    const vals = Array.from(m.values());
    if (vals.length === 0) return 0;
    return isNoRoute ? Math.max(...vals) : vals.reduce((s, v) => s + v, 0);
  };

  let max32 = 0;
  let max23 = 0;
  let maxSpecial = 0;
  let maxUpgrade = 0;
  let maxOther = 0;
  let maxWeightKg = 0;

  for (const [routeKey, bucket] of byRoute.entries()) {
    const isNoRoute = routeKey === "__NO_ROUTE__";
    max32 = Math.max(max32, aggregateMap(bucket.coupons32, isNoRoute));
    max23 = Math.max(max23, aggregateMap(bucket.coupons23, isNoRoute));
    maxSpecial = Math.max(maxSpecial, aggregateMap(bucket.couponsSpecial, isNoRoute));
    maxUpgrade = Math.max(maxUpgrade, aggregateMap(bucket.couponsUpgrade, isNoRoute));
    maxOther = Math.max(maxOther, aggregateMap(bucket.couponsOther, isNoRoute));

    const wEntries = Array.from(bucket.weightByCoupon.values());
    if (wEntries.length > 0) {
      const routeWeight = isNoRoute
        ? Math.max(...wEntries.map((w) => w.qty * w.unitWeightKg))
        : wEntries.reduce((s, w) => s + w.qty * w.unitWeightKg, 0);
      maxWeightKg = Math.max(maxWeightKg, routeWeight);
    }
  }

  if (coupons.length === 0) {
    if (isBaggageReason) maxSpecial = 1;
    else if (isInFlightReason) maxUpgrade = 1;
    else maxOther = 1;
  }

  return {
    isExcessBaggage: isBaggageReason || max32 > 0 || max23 > 0 || maxSpecial > 0,
    pieces32kg: max32,
    pieces23kg: max23,
    specialBagPieces: maxSpecial,
    inFlightUpgradeCount: maxUpgrade,
    otherServiceCount: maxOther,
    excessWeightKg: maxWeightKg,
    unitWeightsKg: Array.from(unitWeightSet).sort((a, b) => b - a),
    segmentsCount: routeOrder.length,
    journeyLabel: buildJourneyChainLabel(routeOrder),
  };
}

export interface CurrencyTotalEntry {
  currency: string;
  amount: number;
}

export function accumulateCurrencyTotals(
  details: EmdDocumentDetail[],
  field: "totalValue" | "baseValue" = "totalValue"
): CurrencyTotalEntry[] {
  const byCurrency = new Map<string, number>();
  for (const d of details) {
    const mv = d[field] || (field === "totalValue" ? d.baseValue : undefined);
    if (!mv || !mv.currency || !Number.isFinite(mv.amount)) continue;
    const cur = mv.currency.trim().toUpperCase();
    byCurrency.set(cur, (byCurrency.get(cur) || 0) + mv.amount);
  }
  return Array.from(byCurrency.entries())
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => b.amount - a.amount || a.currency.localeCompare(b.currency));
}

export function formatCurrencyTotals(
  totals: CurrencyTotalEntry[],
  locale = "fr-FR"
): string {
  if (!totals || totals.length === 0) return "—";
  return totals
    .map((entry) => {
      const hasDecimals = Math.abs(entry.amount % 1) > 0.005;
      const numStr = formatCleanNumber(
        entry.amount,
        locale,
        hasDecimals ? 2 : 0,
        hasDecimals ? 2 : 0
      );
      return `${numStr} ${entry.currency}`;
    })
    .join(" · ");
}

const XOF_RATES_STORAGE_KEY = "kp_xof_exchange_rates_v1";

export const DEFAULT_XOF_RATES: Record<string, number> = {
  XOF: 1,
  XAF: 1,
  EUR: 655.957,
  USD: 598,
  NGN: 0.428,
  ZAR: 34.3,
  GHS: 49.8,
  MRU: 14.75,
  GMD: 8.5,
  LRD: 3.1,
  SLE: 26,
  SLL: 0.026,
  GBP: 760,
  CAD: 430,
  CHF: 685,
  MAD: 60,
  GNF: 0.069,
  CVE: 5.95,
  AOA: 0.65,
  CDF: 0.21,
};

export function loadXofRates(): Record<string, number> {
  if (typeof window === "undefined") return { ...DEFAULT_XOF_RATES };
  try {
    const raw = idbGetItem(XOF_RATES_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_XOF_RATES };
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const merged = { ...DEFAULT_XOF_RATES };
      for (const [k, v] of Object.entries(parsed)) {
        const num = Number(v);
        if (k && Number.isFinite(num) && num > 0) {
          merged[k.trim().toUpperCase()] = num;
        }
      }
      merged.XOF = 1;
      merged.XAF = 1;
      return merged;
    }
  } catch {
    // Ignore storage read errors
  }
  return { ...DEFAULT_XOF_RATES };
}

export function saveXofRates(rates: Record<string, number>): void {
  if (typeof window === "undefined") return;
  try {
    const clean: Record<string, number> = { ...DEFAULT_XOF_RATES };
    for (const [k, v] of Object.entries(rates)) {
      const num = Number(v);
      if (k && Number.isFinite(num) && num > 0) {
        clean[k.trim().toUpperCase()] = num;
      }
    }
    clean.XOF = 1;
    clean.XAF = 1;
    idbSetItem(XOF_RATES_STORAGE_KEY, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent("kp-xof-rates-updated"));
  } catch {
    // Ignore storage quota errors
  }
}

export function resetXofRates(): Record<string, number> {
  if (typeof window !== "undefined") {
    try {
      idbRemoveItem(XOF_RATES_STORAGE_KEY);
      window.dispatchEvent(new CustomEvent("kp-xof-rates-updated"));
    } catch {
      // Ignore
    }
  }
  return { ...DEFAULT_XOF_RATES };
}

export function convertAmountToXof(
  amount: number,
  currency: string,
  rates: Record<string, number> = DEFAULT_XOF_RATES
): number | null {
  if (!Number.isFinite(amount)) return null;
  const cur = (currency || "").trim().toUpperCase();
  if (!cur) return null;
  if (cur === "XOF" || cur === "XAF") return Math.round(amount);
  const rate = rates[cur] ?? DEFAULT_XOF_RATES[cur];
  if (!rate || !Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(amount * rate);
}

export function convertEmdDetailToXof(
  detail?: EmdDocumentDetail,
  rates: Record<string, number> = DEFAULT_XOF_RATES,
  field: "totalValue" | "baseValue" = "totalValue"
): number | null {
  if (!detail) return null;
  if (field === "totalValue") {
    const tot = detail.totalValue;
    if (tot && (tot.currency === "XOF" || tot.currency === "XAF")) {
      return Math.round(tot.amount);
    }
    if (detail.equivValue && (detail.equivValue.currency === "XOF" || detail.equivValue.currency === "XAF")) {
      return Math.round(detail.equivValue.amount);
    }
    if (tot) {
      const direct = convertAmountToXof(tot.amount, tot.currency, rates);
      if (direct !== null) return direct;
    }
    if (detail.baseValue) {
      return convertAmountToXof(
        detail.baseValue.amount,
        detail.baseValue.currency,
        rates
      );
    }
    return null;
  } else {
    const bv = detail.baseValue;
    if (bv) {
      return convertAmountToXof(bv.amount, bv.currency, rates);
    }
    return convertEmdDetailToXof(detail, rates, "totalValue");
  }
}

export function computeEmdTotalXof(
  details: EmdDocumentDetail[],
  rates: Record<string, number> = DEFAULT_XOF_RATES,
  field: "totalValue" | "baseValue" = "totalValue"
): { totalXof: number; convertedCount: number; missingCurrencies: string[] } {
  let totalXof = 0;
  let convertedCount = 0;
  const missing = new Set<string>();
  for (const d of details) {
    const val = convertEmdDetailToXof(d, rates, field);
    if (val !== null) {
      totalXof += val;
      convertedCount++;
    } else {
      const cur = d[field]?.currency || d.totalValue?.currency || d.baseValue?.currency;
      if (cur) missing.add(cur);
    }
  }
  return {
    totalXof,
    convertedCount,
    missingCurrencies: Array.from(missing).sort(),
  };
}

const DISPLAY_CURRENCY_STORAGE_KEY = "kp_emd_display_currency_v1";

export const ZERO_DECIMAL_CURRENCIES = new Set([
  "XOF",
  "XAF",
  "GNF",
  "CDF",
  "SLL",
  "CVE",
]);

export function loadDisplayCurrency(): string {
  if (typeof window === "undefined") return "XOF";
  try {
    const raw = idbGetItem(DISPLAY_CURRENCY_STORAGE_KEY);
    const clean = (raw || "").trim().toUpperCase();
    if (clean && /^[A-Z]{3}$/.test(clean)) return clean;
  } catch {
    // Ignore storage read errors
  }
  return "XOF";
}

export function saveDisplayCurrency(currency: string): void {
  if (typeof window === "undefined") return;
  const clean = (currency || "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(clean)) return;
  try {
    idbSetItem(DISPLAY_CURRENCY_STORAGE_KEY, clean);
    window.dispatchEvent(new CustomEvent("kp-display-currency-updated"));
  } catch {
    // Ignore
  }
}

export function convertXofToCurrency(
  amountXof: number | null,
  targetCurrency: string,
  rates: Record<string, number> = DEFAULT_XOF_RATES
): number | null {
  if (amountXof === null || !Number.isFinite(amountXof)) return null;
  const target = (targetCurrency || "XOF").trim().toUpperCase();
  if (target === "XOF" || target === "XAF") return Math.round(amountXof);
  const rate = rates[target] ?? DEFAULT_XOF_RATES[target];
  if (!rate || !Number.isFinite(rate) || rate <= 0) return null;
  const raw = amountXof / rate;
  return ZERO_DECIMAL_CURRENCIES.has(target)
    ? Math.round(raw)
    : Number(raw.toFixed(2));
}

export function convertAmountBetweenCurrencies(
  amount: number,
  fromCurrency: string,
  targetCurrency: string,
  rates: Record<string, number> = DEFAULT_XOF_RATES
): number | null {
  if (!Number.isFinite(amount)) return null;
  const from = (fromCurrency || "").trim().toUpperCase();
  const target = (targetCurrency || "XOF").trim().toUpperCase();
  if (!from || !target) return null;
  if (from === target) {
    return ZERO_DECIMAL_CURRENCIES.has(target)
      ? Math.round(amount)
      : Number(amount.toFixed(2));
  }
  if ((from === "XOF" && target === "XAF") || (from === "XAF" && target === "XOF")) {
    return Math.round(amount);
  }
  const fromRate = from === "XOF" || from === "XAF" ? 1 : rates[from] ?? DEFAULT_XOF_RATES[from];
  const targetRate = target === "XOF" || target === "XAF" ? 1 : rates[target] ?? DEFAULT_XOF_RATES[target];
  if (!fromRate || !targetRate || fromRate <= 0 || targetRate <= 0) return null;
  const converted = (amount * fromRate) / targetRate;
  return ZERO_DECIMAL_CURRENCIES.has(target)
    ? Math.round(converted)
    : Number(converted.toFixed(2));
}

export function convertEmdDetailToCurrency(
  detail?: EmdDocumentDetail,
  targetCurrency = "XOF",
  rates: Record<string, number> = DEFAULT_XOF_RATES,
  field: "totalValue" | "baseValue" = "totalValue"
): number | null {
  if (!detail) return null;
  const target = (targetCurrency || "XOF").trim().toUpperCase();
  if (target === "XOF") {
    return convertEmdDetailToXof(detail, rates, field);
  }

  if (field === "totalValue") {
    if (detail.totalValue && detail.totalValue.currency.trim().toUpperCase() === target) {
      return ZERO_DECIMAL_CURRENCIES.has(target)
        ? Math.round(detail.totalValue.amount)
        : Number(detail.totalValue.amount.toFixed(2));
    }
    if (detail.equivValue && detail.equivValue.currency.trim().toUpperCase() === target) {
      return ZERO_DECIMAL_CURRENCIES.has(target)
        ? Math.round(detail.equivValue.amount)
        : Number(detail.equivValue.amount.toFixed(2));
    }
  } else if (detail.baseValue && detail.baseValue.currency.trim().toUpperCase() === target) {
    return ZERO_DECIMAL_CURRENCIES.has(target)
      ? Math.round(detail.baseValue.amount)
      : Number(detail.baseValue.amount.toFixed(2));
  }

  const xof = convertEmdDetailToXof(detail, rates, field);
  return convertXofToCurrency(xof, target, rates);
}

export function computeEmdTotalInCurrency(
  details: EmdDocumentDetail[],
  targetCurrency = "XOF",
  rates: Record<string, number> = DEFAULT_XOF_RATES,
  field: "totalValue" | "baseValue" = "totalValue"
): { total: number; convertedCount: number; missingCurrencies: string[] } {
  const target = (targetCurrency || "XOF").trim().toUpperCase();
  let total = 0;
  let convertedCount = 0;
  const missing = new Set<string>();
  for (const d of details) {
    const val = convertEmdDetailToCurrency(d, target, rates, field);
    if (val !== null) {
      total += val;
      convertedCount++;
    } else {
      const cur = d[field]?.currency || d.totalValue?.currency || d.baseValue?.currency;
      if (cur) missing.add(cur);
    }
  }
  const rounded = ZERO_DECIMAL_CURRENCIES.has(target)
    ? Math.round(total)
    : Number(total.toFixed(2));
  return {
    total: rounded,
    convertedCount,
    missingCurrencies: Array.from(missing).sort(),
  };
}

export function formatCurrencyAmount(
  amount: number | null,
  currency = "XOF",
  locale = "fr-FR"
): string {
  if (amount === null || !Number.isFinite(amount)) return "—";
  const cur = (currency || "XOF").trim().toUpperCase();
  const isZeroDec = ZERO_DECIMAL_CURRENCIES.has(cur) || Math.abs(amount % 1) < 0.005;
  const val = ZERO_DECIMAL_CURRENCIES.has(cur) ? Math.round(amount) : amount;
  return `${formatCleanNumber(val, locale, isZeroDec ? 0 : 2, isZeroDec ? 0 : 2)} ${cur}`;
}

export function formatXofAmount(amountXof: number | null, locale = "fr-FR"): string {
  return formatCurrencyAmount(amountXof, "XOF", locale);
}

export function formatEmdMonetaryWithTarget(
  detail?: EmdDocumentDetail,
  targetCurrency = "XOF",
  rates: Record<string, number> = DEFAULT_XOF_RATES,
  locale = "fr-FR"
): string {
  if (!detail?.totalValue) return "—";
  const target = (targetCurrency || "XOF").trim().toUpperCase();
  const localStr = formatEmdMonetaryValue(detail.totalValue, locale);
  const cur = detail.totalValue.currency.trim().toUpperCase();
  if (cur === target) return localStr;
  const converted = convertEmdDetailToCurrency(detail, target, rates, "totalValue");
  if (converted === null) return localStr;
  return `${localStr} (≈ ${formatCurrencyAmount(converted, target, locale)})`;
}

export function formatEmdMonetaryWithXof(
  detail?: EmdDocumentDetail,
  rates: Record<string, number> = DEFAULT_XOF_RATES,
  locale = "fr-FR"
): string {
  return formatEmdMonetaryWithTarget(detail, "XOF", rates, locale);
}

export function formatTotalsWithTarget(
  details: EmdDocumentDetail[],
  targetCurrency = "XOF",
  rates: Record<string, number> = DEFAULT_XOF_RATES,
  locale = "fr-FR"
): string {
  if (!details || details.length === 0) return "—";
  const target = (targetCurrency || "XOF").trim().toUpperCase();
  const totals = accumulateCurrencyTotals(details, "totalValue");
  if (totals.length === 0) return "—";
  const localStr = formatCurrencyTotals(totals, locale);
  if (totals.length === 1 && totals[0].currency === target) {
    return localStr;
  }
  const { total } = computeEmdTotalInCurrency(details, target, rates, "totalValue");
  return `${localStr} · Total ≈ ${formatCurrencyAmount(total, target, locale)}`;
}

export function formatTotalsWithXof(
  details: EmdDocumentDetail[],
  rates: Record<string, number> = DEFAULT_XOF_RATES,
  locale = "fr-FR"
): string {
  return formatTotalsWithTarget(details, "XOF", rates, locale);
}

export interface StationFlightEmdSummary {
  flightOrigin: string;
  totalFlightEmdsCount: number;
  stationIssuedEmds: EmdDocumentDetail[];
  stationUsedIssuedEmds: EmdDocumentDetail[];
  stationUnusedIssuedEmds: EmdDocumentDetail[];
  transitOrForeignEmds: EmdDocumentDetail[];
  unauditedEmdNumbers: string[];
  stationTotalsByCurrency: CurrencyTotalEntry[];
  stationTotalXof: number;
  stationTotalTarget: number;
  targetCurrency: string;
  stationExcessPieces32kg: number;
  stationExcessPieces23kg: number;
  stationSpecialBagPieces: number;
  stationInFlightUpgrades: number;
}

export function computeStationFlightEmdSummary(
  flight: ManifestFlight,
  emdDetailsMap: Record<string, EmdDocumentDetail>,
  xofRates: Record<string, number> = DEFAULT_XOF_RATES,
  targetCurrency = "XOF"
): StationFlightEmdSummary {
  const origin = (flight.origin || "").trim().toUpperCase();
  const target = (targetCurrency || "XOF").trim().toUpperCase();
  const uniqueEmdNums = new Set<string>();

  for (const pax of flight.passengers) {
    for (const rawNum of pax.emdNumbers || []) {
      const clean = normalizeEmdNumber(rawNum);
      if (clean) uniqueEmdNums.add(clean);
    }
    for (const anc of pax.ancillaries || []) {
      if (!anc.emdNumber) continue;
      const clean = normalizeEmdNumber(anc.emdNumber);
      if (clean) uniqueEmdNums.add(clean);
    }
  }

  const stationIssuedEmds: EmdDocumentDetail[] = [];
  const stationUsedIssuedEmds: EmdDocumentDetail[] = [];
  const stationUnusedIssuedEmds: EmdDocumentDetail[] = [];
  const transitOrForeignEmds: EmdDocumentDetail[] = [];
  const unauditedEmdNumbers: string[] = [];

  for (const emdNum of uniqueEmdNums) {
    const detail = emdDetailsMap[emdNum];
    if (!detail) {
      unauditedEmdNumbers.push(emdNum);
      continue;
    }
    const issuance = getEmdIssuanceInfo(detail);
    if (issuance.issuingStation && issuance.issuingStation === origin) {
      stationIssuedEmds.push(detail);
      if (isEmdUsed(detail)) {
        stationUsedIssuedEmds.push(detail);
      } else {
        stationUnusedIssuedEmds.push(detail);
      }
    } else {
      transitOrForeignEmds.push(detail);
    }
  }

  let stationExcessPieces32kg = 0;
  let stationExcessPieces23kg = 0;
  let stationSpecialBagPieces = 0;
  let stationInFlightUpgrades = 0;

  // Revenue and realized service pieces strictly count USED EMDs
  for (const d of stationUsedIssuedEmds) {
    const b = classifyEmdBaggagePieces(d);
    stationExcessPieces32kg += b.pieces32kg;
    stationExcessPieces23kg += b.pieces23kg;
    stationSpecialBagPieces += b.specialBagPieces;
    stationInFlightUpgrades += b.inFlightUpgradeCount;
  }

  const { totalXof } = computeEmdTotalXof(stationUsedIssuedEmds, xofRates, "totalValue");
  const { total: stationTotalTarget } = computeEmdTotalInCurrency(
    stationUsedIssuedEmds,
    target,
    xofRates,
    "totalValue"
  );

  return {
    flightOrigin: origin,
    totalFlightEmdsCount: uniqueEmdNums.size,
    stationIssuedEmds,
    stationUsedIssuedEmds,
    stationUnusedIssuedEmds,
    transitOrForeignEmds,
    unauditedEmdNumbers,
    stationTotalsByCurrency: accumulateCurrencyTotals(stationUsedIssuedEmds, "totalValue"),
    stationTotalXof: totalXof,
    stationTotalTarget,
    targetCurrency: target,
    stationExcessPieces32kg,
    stationExcessPieces23kg,
    stationSpecialBagPieces,
    stationInFlightUpgrades,
  };
}

export function extractUniqueEmdsFromFlights(
  flights: ManifestFlight[]
): EmdAuditRecord[] {
  interface MutableEmdAcc {
    emdNumber: string;
    coupons: Set<string>;
    passengerNames: Set<string>;
    flightsMap: Map<string, EmdAuditFlightRef>;
    dates: Set<string>;
    routes: Set<string>;
    ancillaryDescriptions: Set<string>;
    seenPaxKeys: Set<string>;
    bagsCountDeclared: number;
    totalBagWeight: number;
  }

  const byEmd = new Map<string, MutableEmdAcc>();

  const getOrCreate = (emdNumber: string): MutableEmdAcc => {
    let acc = byEmd.get(emdNumber);
    if (!acc) {
      acc = {
        emdNumber,
        coupons: new Set<string>(),
        passengerNames: new Set<string>(),
        flightsMap: new Map<string, EmdAuditFlightRef>(),
        dates: new Set<string>(),
        routes: new Set<string>(),
        ancillaryDescriptions: new Set<string>(),
        seenPaxKeys: new Set<string>(),
        bagsCountDeclared: 0,
        totalBagWeight: 0,
      };
      byEmd.set(emdNumber, acc);
    }
    return acc;
  };

  for (const flight of flights) {
    const flightDateSort = getDcsFlightDateSortOrder(
      flight.date,
      flight.extractedYear
    );
    void flightDateSort;

    for (const pax of flight.passengers) {
      const emdCouponsForPax = new Map<string, Set<string>>();
      const emdDescsForPax = new Map<string, Set<string>>();

      for (const rawEmd of pax.emdNumbers || []) {
        const clean = normalizeEmdNumber(rawEmd);
        if (!clean) continue;
        if (!emdCouponsForPax.has(clean)) {
          emdCouponsForPax.set(clean, new Set<string>());
        }
      }

      for (const anc of pax.ancillaries || []) {
        if (!anc.emdNumber) continue;
        const clean = normalizeEmdNumber(anc.emdNumber);
        if (!clean) continue;
        if (!emdCouponsForPax.has(clean)) {
          emdCouponsForPax.set(clean, new Set<string>());
        }
        if (anc.emdCoupon) {
          emdCouponsForPax.get(clean)!.add(anc.emdCoupon.trim().toUpperCase());
        }
        const desc = (anc.description || anc.serviceType || "").trim();
        if (desc) {
          if (!emdDescsForPax.has(clean)) {
            emdDescsForPax.set(clean, new Set<string>());
          }
          emdDescsForPax.get(clean)!.add(desc);
        }
      }

      if (emdCouponsForPax.size > 0 && Array.isArray(pax.rawLines)) {
        for (const line of pax.rawLines) {
          const m = line.trim().match(/^EMD-([A-Z0-9]+)(?:\s+(C\d+))?/i);
          if (!m) continue;
          const clean = normalizeEmdNumber(m[1]);
          if (clean && emdCouponsForPax.has(clean) && m[2]) {
            emdCouponsForPax.get(clean)!.add(m[2].toUpperCase());
          }
        }
      }

      if (emdCouponsForPax.size === 0) continue;

      const legDest = pax.destination || flight.primaryDestination || "";
      const legRoute = legDest
        ? `${flight.origin}-${legDest}`
        : flight.origin;
      const paxUniqueKey = `${flight.id}::${pax.id}`;

      for (const [emdNumber, coupons] of emdCouponsForPax.entries()) {
        const acc = getOrCreate(emdNumber);

        for (const c of coupons) acc.coupons.add(c);
        if (pax.fullNameDisplay) {
          acc.passengerNames.add(pax.fullNameDisplay);
        }
        if (flight.date) {
          acc.dates.add(flight.date);
        }
        if (legRoute) {
          acc.routes.add(legRoute);
        }
        if (!acc.flightsMap.has(flight.id)) {
          acc.flightsMap.set(flight.id, {
            flightId: flight.id,
            airline: flight.airline,
            flightNumber: flight.flightNumber,
            date: flight.date,
            origin: flight.origin,
            primaryDestination: flight.primaryDestination,
            route: legRoute,
          });
        }
        const descs = emdDescsForPax.get(emdNumber);
        if (descs) {
          for (const d of descs) acc.ancillaryDescriptions.add(d);
        }

        if (!acc.seenPaxKeys.has(paxUniqueKey)) {
          acc.seenPaxKeys.add(paxUniqueKey);
          acc.bagsCountDeclared += pax.bagsDeclaredCount || 0;
          acc.totalBagWeight += pax.totalBagWeight || 0;
        }
      }
    }
  }

  return Array.from(byEmd.values())
    .map((acc) => ({
      emdNumber: acc.emdNumber,
      wincmd: generateEmdWincmdCommand(acc.emdNumber),
      coupons: Array.from(acc.coupons).sort(),
      passengerNames: Array.from(acc.passengerNames),
      flights: Array.from(acc.flightsMap.values()),
      dates: Array.from(acc.dates),
      routes: Array.from(acc.routes),
      ancillaryDescriptions: Array.from(acc.ancillaryDescriptions),
      bagsCountDeclared: acc.bagsCountDeclared,
      totalBagWeight: acc.totalBagWeight,
    }))
    .sort((a, b) => a.emdNumber.localeCompare(b.emdNumber));
}

export function generateEmdWincmdText(records: EmdAuditRecord[]): string {
  if (records.length === 0) return "";
  return records.map((r) => r.wincmd).join("\r\n") + "\r\n";
}

export function downloadEmdWincmdAnsi(
  records: EmdAuditRecord[],
  dateLabel?: string
): number {
  if (records.length === 0) return 0;
  const text = generateEmdWincmdText(records);
  const safeDate = (dateLabel || "GLOBAL")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const filename = `WINCMD_AUDIT_EMD_${safeDate || "GLOBAL"}_ANSI.txt`;
  downloadAnsiFile(filename, text);
  return records.length;
}

function parseMonetaryPair(currency: string, rawAmount: string): EmdMonetaryValue {
  const cleanRaw = rawAmount.trim();
  const numeric = parseFloat(cleanRaw.replace(/,/g, ""));
  return {
    currency: currency.trim().toUpperCase(),
    amount: Number.isFinite(numeric) ? numeric : 0,
    rawAmount: cleanRaw,
  };
}

function parseFopLine(rawAfterPrefix: string): EmdFopEntry {
  const collapsed = rawAfterPrefix.replace(/\s+/g, " ").trim();
  const appMatch = collapsed.match(/\bAPP\s+CODE-([A-Z0-9]+)$/i);
  const approvalCode = appMatch ? appMatch[1].trim() : undefined;
  const body = appMatch
    ? collapsed.slice(0, appMatch.index).trim()
    : collapsed;

  const tokens = body.split(/\s+/).filter(Boolean);
  const methodDetails = tokens[0] || collapsed;
  const methodCode = methodDetails.slice(0, 2).toUpperCase();
  const trailing = tokens.length > 1 ? tokens[tokens.length - 1] : undefined;
  const amount =
    trailing && /^[\d.,]+$/.test(trailing) ? trailing : undefined;

  return {
    methodCode,
    methodDetails,
    amount,
    approvalCode,
    raw: collapsed,
  };
}

function parseSingleWemdBlock(blockLines: string[]): EmdDocumentDetail | null {
  let emdNumber = "";
  let passengerName = "";
  let pnr: string | undefined;
  let dateOfIssue: string | undefined;
  let totalCouponsCount: number | undefined;
  let reasonForIssuance = "";
  let baseValue: EmdMonetaryValue | undefined;
  let equivValue: EmdMonetaryValue | undefined;
  let totalValue: EmdMonetaryValue | undefined;
  let valueCalc: string | undefined;
  const fopEntries: EmdFopEntry[] = [];
  let issuedAt: string | undefined;
  let issuedInConnectionWith: string | undefined;
  const endorsementLines: string[] = [];

  const summaryCoupons: EmdCouponDetail[] = [];
  const detailCoupons: EmdCouponDetail[] = [];
  let currentDetailCoupon: EmdCouponDetail | null = null;

  let section: "HEADER" | "SUMMARY_COUPONS" | "ENDORSEMENTS" | "COUPON_DETAILS" =
    "HEADER";

  for (const rawLine of blockLines) {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      if (section === "SUMMARY_COUPONS" && summaryCoupons.length > 0) {
        section = "HEADER";
      }
      continue;
    }

    if (/^HDQ\./i.test(trimmed)) {
      section = "HEADER";
      continue;
    }

    const wemdHdr = trimmed.match(/^WEMD\*([A-Z0-9]+)/i);
    if (wemdHdr) {
      emdNumber = normalizeEmdNumber(wemdHdr[1]);
      continue;
    }

    if (/^\*{3,}\s*VALUE COUPONS DETAILS\s*\*{3,}/i.test(trimmed)) {
      section = "COUPON_DETAILS";
      currentDetailCoupon = null;
      continue;
    }

    // Document number + Passenger Name line
    const docNameMatch = trimmed.match(/^([A-Z0-9]{10,18})\s+NAME-(.+)$/i);
    if (docNameMatch) {
      if (!emdNumber) {
        emdNumber = normalizeEmdNumber(docNameMatch[1]);
      }
      passengerName = docNameMatch[2].trim();
      continue;
    }

    if (!passengerName) {
      const nameOnly = trimmed.match(/\bNAME-(.+)$/);
      if (nameOnly) {
        passengerName = nameOnly[1].trim();
      }
    }

    const ttlMatch = trimmed.match(/TTL NBR OF CPNS-(\d+)/i);
    if (ttlMatch) {
      totalCouponsCount = parseInt(ttlMatch[1], 10);
    }

    const doiMatch = trimmed.match(/DATE OF ISSUE-([A-Z0-9]+)/i);
    if (doiMatch && !dateOfIssue) {
      dateOfIssue = doiMatch[1].trim().toUpperCase();
    }

    const pnrMatch = trimmed.match(/\bPNR-([A-Z0-9]+)/i);
    if (pnrMatch) {
      pnr = pnrMatch[1].trim().toUpperCase();
    }

    const reasonHeaderMatch = trimmed.match(
      /^REASON FOR ISSUANCE CODE-(.+)$/i
    );
    if (reasonHeaderMatch) {
      reasonForIssuance = reasonHeaderMatch[1].trim();
      section = "HEADER";
      continue;
    }

    if (section === "COUPON_DETAILS") {
      const cpnMarker = trimmed.match(/^CPN\s+(\d+)\s+OF\s+(\d+)/i);
      if (cpnMarker) {
        currentDetailCoupon = {
          couponNumber: cpnMarker[1].padStart(2, "0"),
          airline: "",
          route: "",
          rfisc: "",
          status: "",
          reasonForIssuanceSubCode: "",
        };
        detailCoupons.push(currentDetailCoupon);
        continue;
      }

      if (/^CPN\s+A\/L\s+BRDOFF/i.test(trimmed)) {
        continue;
      }

      // Note: intentionally ignore CPN BASE VALUE and CPN TOTAL VALUE per user instruction
      if (/^CPN\s+(BASE|TOTAL)\s+VALUE\b/i.test(trimmed)) {
        continue;
      }

      if (currentDetailCoupon) {
        const cpnRowMatch = trimmed.match(
          /^(\d{1,2})\s+([A-Z0-9]{2})\s+([A-Z]{6})\s+([A-Z0-9]{2,4})\s+([A-Z]+)(?:\s+(\d+))?$/i
        );
        if (cpnRowMatch) {
          currentDetailCoupon.couponNumber = cpnRowMatch[1].padStart(2, "0");
          currentDetailCoupon.airline = cpnRowMatch[2].toUpperCase();
          currentDetailCoupon.route = cpnRowMatch[3].toUpperCase();
          currentDetailCoupon.rfisc = cpnRowMatch[4].toUpperCase();
          currentDetailCoupon.status = cpnRowMatch[5].toUpperCase();
          if (cpnRowMatch[6]) {
            currentDetailCoupon.quantity = parseInt(cpnRowMatch[6], 10);
          }
          continue;
        }

        const subReasonMatch = trimmed.match(
          /^REASON FOR ISSUANCE SUB CODE-(.+)$/i
        );
        if (subReasonMatch) {
          currentDetailCoupon.reasonForIssuanceSubCode = subReasonMatch[1].trim();
          continue;
        }

        const connDocMatch = trimmed.match(
          /^IN CONNECTION WITH DOCUMENT-([^\s]+)(?:\s+(ASSOCIATED|DISASSOCIATED))?/i
        );
        if (connDocMatch) {
          currentDetailCoupon.inConnectionWithDocument = connDocMatch[1].trim();
          if (connDocMatch[2]) {
            currentDetailCoupon.associationStatus = connDocMatch[2].toUpperCase();
          }
          continue;
        }
      }
      continue;
    }

    if (/^CPN\s+A\/L\s+BRDOFF/i.test(trimmed)) {
      section = "SUMMARY_COUPONS";
      continue;
    }

    if (section === "SUMMARY_COUPONS") {
      const sumMatch = trimmed.match(
        /^(\d{1,2})\s+([A-Z0-9]{2})\s+([A-Z]{6})\s+([A-Z0-9]{2,4})\s+([A-Z]+)$/i
      );
      if (sumMatch) {
        summaryCoupons.push({
          couponNumber: sumMatch[1].padStart(2, "0"),
          airline: sumMatch[2].toUpperCase(),
          route: sumMatch[3].toUpperCase(),
          rfisc: sumMatch[4].toUpperCase(),
          status: sumMatch[5].toUpperCase(),
          reasonForIssuanceSubCode: "",
        });
        continue;
      }
      section = "HEADER";
    }

    if (/^ENDORSEMENTS\/RESTRICTIONS-/i.test(trimmed)) {
      section = "ENDORSEMENTS";
      const inlineText = trimmed
        .replace(/^ENDORSEMENTS\/RESTRICTIONS-/i, "")
        .trim();
      if (inlineText) endorsementLines.push(inlineText);
      continue;
    }

    if (section === "ENDORSEMENTS") {
      endorsementLines.push(trimmed);
      continue;
    }

    // Monetary lines (EMD global values only)
    if (/\bBASE VALUE\b/i.test(trimmed)) {
      const bMatch = trimmed.match(/BASE VALUE\s+([A-Z]{3})\s+([\d.,]+)/i);
      if (bMatch) {
        baseValue = parseMonetaryPair(bMatch[1], bMatch[2]);
      }
      const eMatch = trimmed.match(/EQUIV VALUE\s+([A-Z]{3})\s+([\d.,]+)/i);
      if (eMatch) {
        equivValue = parseMonetaryPair(eMatch[1], eMatch[2]);
      }
      continue;
    }

    const totalMatch = trimmed.match(/^TOTAL VALUE\s+([A-Z]{3})\s+([\d.,]+)/i);
    if (totalMatch) {
      totalValue = parseMonetaryPair(totalMatch[1], totalMatch[2]);
      continue;
    }

    const valCalcMatch = trimmed.match(/^VALUE CALC\s+(.+)$/i);
    if (valCalcMatch) {
      valueCalc = valCalcMatch[1].trim();
      continue;
    }

    const fopMatch = trimmed.match(/^FOP-\s*(.+)$/i);
    if (fopMatch) {
      fopEntries.push(parseFopLine(fopMatch[1]));
      continue;
    }

    const issuedAtMatch = trimmed.match(/ISSUED AT-(.+)$/i);
    if (issuedAtMatch) {
      issuedAt = issuedAtMatch[1].replace(/\s+/g, " ").trim();
      continue;
    }

    const connMatch = trimmed.match(
      /^ISSUED IN CONNECTION WITH\s*-\s*([A-Z0-9]+)/i
    );
    if (connMatch) {
      issuedInConnectionWith = connMatch[1].trim().toUpperCase();
      continue;
    }
  }

  if (!emdNumber) return null;

  // Merge coupon details with summary rows (never keeping per-coupon monetary totals)
  const mergedCouponsMap = new Map<string, EmdCouponDetail>();
  for (const s of summaryCoupons) {
    mergedCouponsMap.set(s.couponNumber, { ...s });
  }
  for (const d of detailCoupons) {
    const existing = mergedCouponsMap.get(d.couponNumber);
    mergedCouponsMap.set(d.couponNumber, {
      couponNumber: d.couponNumber,
      airline: d.airline || existing?.airline || "",
      route: d.route || existing?.route || "",
      rfisc: d.rfisc || existing?.rfisc || "",
      status: d.status || existing?.status || "",
      quantity: d.quantity ?? existing?.quantity,
      reasonForIssuanceSubCode:
        d.reasonForIssuanceSubCode || existing?.reasonForIssuanceSubCode || "",
      inConnectionWithDocument:
        d.inConnectionWithDocument || existing?.inConnectionWithDocument,
      associationStatus: d.associationStatus || existing?.associationStatus,
    });
  }

  const coupons = Array.from(mergedCouponsMap.values()).sort((a, b) =>
    a.couponNumber.localeCompare(b.couponNumber)
  );

  const fopSummary =
    fopEntries.length > 0
      ? fopEntries
          .map((f) => {
            const parts = [f.methodDetails];
            if (f.amount) parts.push(f.amount);
            if (f.approvalCode) parts.push(`APP ${f.approvalCode}`);
            return parts.join(" · ");
          })
          .join(" / ")
      : "";

  const endorsementsRestrictions =
    endorsementLines.length > 0 ? endorsementLines.join(" · ") : undefined;
  const issuance = parseIssuedAtLine(issuedAt);

  return {
    emdNumber,
    passengerName,
    pnr,
    dateOfIssue,
    totalCouponsCount,
    reasonForIssuance,
    coupons,
    baseValue,
    equivValue,
    totalValue,
    valueCalc,
    fopEntries,
    fopSummary,
    endorsementsRestrictions,
    issuedAt,
    issuingOffice: issuance.issuingOffice,
    issuingStation: issuance.issuingStation,
    issuingPointCode: issuance.issuingPointCode,
    issuingAgent: issuance.issuingAgent,
    issuingAgentSignIn: issuance.issuingAgentSignIn,
    issuingStationNumber: issuance.issuingStationNumber,
    issuedInConnectionWith,
    updatedAt: new Date().toISOString(),
    wincmd: generateEmdWincmdCommand(emdNumber),
    dataSource: "MANUAL_WEMD",
  };
}

export interface WemdParseResult {
  emds: EmdDocumentDetail[];
  blocksCount: number;
  duplicatesMerged: number;
}

export function parseWemdOutputFile(content: string): WemdParseResult {
  const normalized = (content || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawChunks = normalized.split("\f");

  const blocks: string[][] = [];
  for (const chunk of rawChunks) {
    const lines = chunk.split("\n");
    let current: string[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (/^WEMD\*[A-Z0-9]+/i.test(trimmed)) {
        if (current.some((l) => l.trim().length > 0)) {
          blocks.push(current);
        }
        current = [line];
      } else if (
        /^ELECTRONIC MISCELLANEOUS DOCUMENT/i.test(trimmed) &&
        current.some((l) => /^NAME-|\bPNR-|REASON FOR ISSUANCE/i.test(l.trim()))
      ) {
        blocks.push(current);
        current = [line];
      } else {
        current.push(line);
      }
    }
    if (current.some((l) => l.trim().length > 0)) {
      blocks.push(current);
    }
  }

  const byEmd = new Map<string, EmdDocumentDetail>();
  let blocksCount = 0;
  let duplicatesMerged = 0;

  for (const block of blocks) {
    const parsed = parseSingleWemdBlock(block);
    if (!parsed) continue;
    blocksCount++;
    if (byEmd.has(parsed.emdNumber)) {
      duplicatesMerged++;
    }
    byEmd.set(parsed.emdNumber, parsed);
  }

  return {
    emds: Array.from(byEmd.values()).sort((a, b) =>
      a.emdNumber.localeCompare(b.emdNumber)
    ),
    blocksCount,
    duplicatesMerged,
  };
}

export function loadStoredEmdDetails(): Record<string, EmdDocumentDetail> {
  if (typeof window === "undefined") return {};
  try {
    const raw = idbGetItem(EMD_AUDIT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, EmdDocumentDetail>;
    }
    return {};
  } catch {
    return {};
  }
}

export function saveStoredEmdDetails(
  map: Record<string, EmdDocumentDetail>
): void {
  if (typeof window === "undefined") return;
  try {
    idbSetItem(EMD_AUDIT_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent("kp-emd-details-updated"));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function upsertEmdDetails(
  prev: Record<string, EmdDocumentDetail>,
  incoming: EmdDocumentDetail[]
): Record<string, EmdDocumentDetail> {
  const next = { ...prev };
  for (const item of incoming) {
    const key = normalizeEmdNumber(item.emdNumber);
    if (!key) continue;
    next[key] = { ...item, emdNumber: key };
  }
  return next;
}

export function clearStoredEmdDetails(): void {
  if (typeof window === "undefined") return;
  try {
    idbRemoveItem(EMD_AUDIT_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent("kp-emd-details-updated"));
  } catch {
    // Ignore
  }
}

const MONTH_NAMES_EN = [
  "JAN",
  "FEB",
  "MAR",
  "APR",
  "MAY",
  "JUN",
  "JUL",
  "AUG",
  "SEP",
  "OCT",
  "NOV",
  "DEC",
];

export function formatTktDocDateToSabre(raw?: string): string | undefined {
  const clean = (raw || "").trim().toUpperCase();
  if (!clean) return undefined;
  if (/^\d{1,2}[A-Z]{3}(\d{2,4})?$/.test(clean)) {
    const m = clean.match(/^(\d{1,2})([A-Z]{3})(\d{2,4})?$/);
    if (m) {
      const yr = m[3] ? (m[3].length === 4 ? m[3].slice(2) : m[3]) : "";
      return `${m[1].padStart(2, "0")}${m[2]}${yr}`;
    }
    return clean;
  }
  const iso = clean.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (iso) {
    const yr2 = iso[1].slice(2);
    const moIdx = parseInt(iso[2], 10) - 1;
    const dy = iso[3].padStart(2, "0");
    if (moIdx >= 0 && moIdx < 12) {
      return `${dy}${MONTH_NAMES_EN[moIdx]}${yr2}`;
    }
  }
  const compact = clean.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) {
    const yr2 = compact[1].slice(2);
    const moIdx = parseInt(compact[2], 10) - 1;
    const dy = compact[3];
    if (moIdx >= 0 && moIdx < 12) {
      return `${dy}${MONTH_NAMES_EN[moIdx]}${yr2}`;
    }
  }
  return clean;
}

function parseTktDocMonetaryValue(
  currency?: string,
  amountStr?: string
): EmdMonetaryValue | undefined {
  const cur = (currency || "").trim().toUpperCase();
  const rawAmt = (amountStr || "").trim();
  if (!rawAmt) return undefined;
  const num = parseFloat(rawAmt.replace(/,/g, ""));
  if (!Number.isFinite(num)) return undefined;
  if (!cur && num === 0) return undefined;
  return {
    currency: cur || "XOF",
    amount: num,
    rawAmount: rawAmt,
  };
}

function pickBestPositiveMonetaryValue(
  candidates: Array<EmdMonetaryValue | undefined>
): EmdMonetaryValue | undefined {
  let firstDefined: EmdMonetaryValue | undefined;
  for (const cand of candidates) {
    if (!cand) continue;
    if (!firstDefined) firstDefined = cand;
    if (cand.amount > 0) return cand;
  }
  return firstDefined;
}

export function mapTktDocStatusToCouponStatus(
  docStatusCode?: string,
  consumedAtIssue?: string,
  voucherRefundInd?: string
): string {
  const s = (docStatusCode || "").trim().toUpperCase();
  const consumed = (consumedAtIssue || "").trim().toUpperCase() === "Y";
  const vouchRefund = (voucherRefundInd || "").trim().toUpperCase() === "Y";
  if (["U", "USED", "F", "FLOWN", "USED/FLOWN", "C"].includes(s)) return "USED";
  if (["V", "VOID"].includes(s)) return "VOID";
  if (["E", "EXCH", "EXCHANGED"].includes(s)) return "EXCH";
  if (["R", "RFND", "REFUNDED"].includes(s) || (vouchRefund && !s)) return "RFND";
  if (consumed) return "USED";
  if (vouchRefund) return "RFND";
  if (["O", "OPEN", "A", "OK", "I", "ISSUED"].includes(s)) return "OPEN";
  return s || "OPEN";
}

function mapTktDocEmdTypeToAssociationStatus(emdType?: string): string | undefined {
  const clean = (emdType || "").trim().toUpperCase();
  if (clean === "A") return "ASSOCIATED";
  if (clean === "S") return "STAND-ALONE";
  return clean || undefined;
}

function normalizeTktDocFopMethodCode(token: string): string {
  const upper = token.trim().toUpperCase();
  if (!upper) return "";
  if (upper === "CASH" || upper === "CA") return "CA";
  if (upper.startsWith("VI")) return "VI";
  if (upper.startsWith("MC")) return "MC";
  if (upper.startsWith("AX")) return "AX";
  if (upper === "CREDIT" || upper === "CARD" || upper === "CC") return "CC";
  if (upper === "CHECK" || upper === "CHEQUE" || upper === "CK") return "CK";
  return upper.slice(0, 2);
}

function parseTktDocFopEntries(
  rawFop?: string
): { fopEntries: EmdFopEntry[]; fopSummary: string } {
  const clean = (rawFop || "").trim().toUpperCase();
  if (!clean) return { fopEntries: [], fopSummary: "" };
  const parts = clean
    .split(/[\/,;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const fopEntries: EmdFopEntry[] = parts.map((p) => {
    const tokens = p.split(/\s+/).filter(Boolean);
    const methodDetails = tokens[0] || p;
    const methodCode = normalizeTktDocFopMethodCode(methodDetails);
    const trailing = tokens.length > 1 ? tokens[tokens.length - 1] : undefined;
    const amount = trailing && /^[\d.,]+$/.test(trailing) ? trailing : undefined;
    return {
      methodCode,
      methodDetails,
      amount,
      raw: p,
    };
  });
  return { fopEntries, fopSummary: clean };
}

export interface EmdRfiCodeInfo {
  code: string;
  title: string;
  description: string;
}

export const EMD_RFI_CODE_DESCRIPTIONS: Record<
  string,
  { title: string; description: string }
> = {
  A: {
    title: "Air Transport",
    description:
      "Air Transport - to be used for all air transportation related sub-codes which include, but not limited to Charter, Involuntary Downgrading and Upgrading",
  },
  B: {
    title: "Surface Transportation/Non Air Services",
    description:
      "Surface Transportation/Non Air Services - to be used for all surface transportation/non air services related sub-codes which include, but not limited to, Bus and Car Hire.",
  },
  C: {
    title: "Baggage",
    description:
      "Baggage - to be used for all baggage related sub-codes which include, but not limited to, Angling Equipment and Biking Equipment",
  },
  D: {
    title: "Financial Impact",
    description:
      "Financial Impact - to be used for all financial impact related sub-codes which include, but not limited to, Reservation Change Fee and Refundable Balances",
  },
  E: {
    title: "Airport Services",
    description:
      "Airport Services - to be used for all airport services related sub-codes which include, but not limited to, Check In and Lounge Access",
  },
  F: {
    title: "Merchandise",
    description:
      "Merchandise - to be used for all merchandise related sub-codes which include, but not limited to T-shirt",
  },
  G: {
    title: "Inflight Services",
    description:
      "Inflight Services - to be used for all inflight services related sub-codes which include, but not limited to, Sleeper Berth and Beverage",
  },
  H: {
    title: "Reserved for future ATPCO use",
    description: "Reserved for future ATPCO use",
  },
  I: {
    title: "Reserved for individual airline use",
    description: "Reserved for individual airline use",
  },
};

export function getEmdRfiCodeInfo(emdRfiCode?: string): EmdRfiCodeInfo {
  const code = (emdRfiCode || "").trim().toUpperCase();
  if (!code) {
    return {
      code: "",
      title: "EMD not issued",
      description: "EMD not issued",
    };
  }
  const found = EMD_RFI_CODE_DESCRIPTIONS[code];
  if (found) {
    return {
      code,
      title: found.title,
      description: found.description,
    };
  }
  return {
    code,
    title: code,
    description: code,
  };
}

export function buildTktDocReasonText(doc: TktDocumentRow): string {
  const rfiCode = (doc.rfi_code || "").trim().toUpperCase();
  const emdRfiCode = (doc.emd_rfi_code || "").trim().toUpperCase();
  const obPricingCode = (doc.ob_fee_pricing_code || "").trim().toUpperCase();
  const rfiTxt = (doc.rfi_txt || doc.ob_fee_desc_text || "").trim();

  if (emdRfiCode) {
    const info = getEmdRfiCodeInfo(emdRfiCode);
    const label = `${emdRfiCode} - ${info.title}`;
    const extraParts: string[] = [];
    if (rfiCode && rfiCode !== emdRfiCode) {
      extraParts.push(rfiCode);
    }
    if (
      rfiTxt &&
      rfiTxt.toUpperCase() !== info.title.toUpperCase() &&
      rfiTxt.toUpperCase() !== label.toUpperCase()
    ) {
      extraParts.push(rfiTxt);
    }
    return extraParts.length > 0
      ? `${label} · ${extraParts.join(" - ")}`
      : label;
  }

  const code = rfiCode || obPricingCode;
  if (code && rfiTxt) {
    if (rfiTxt.toUpperCase().startsWith(code)) return rfiTxt;
    return `${code} - ${rfiTxt}`;
  }
  if (rfiTxt || code) {
    return rfiTxt || code;
  }
  return "EMD not issued";
}

export function buildEmdDetailFromTktDocument(
  doc: TktDocumentRow,
  manifestHint?: {
    routes?: string[];
    coupons?: string[];
    passengers?: string[];
  },
  usageIndex?: TicketUsageIndex
): EmdDocumentDetail {
  const emdNumber = normalizeEmdNumber(doc.primary_doc_nbr);
  const passengerName =
    (doc.customer_full_name || "").trim() ||
    (manifestHint?.passengers?.[0] || "").trim() ||
    "";
  const pnr =
    (doc.pnr_locator_id || doc.crs_pnr_locator || "").trim().toUpperCase() ||
    undefined;
  const dateOfIssue = formatTktDocDateToSabre(
    doc.doc_issue_date || doc.vcr_create_date || doc.original_issue_date
  );
  const reasonForIssuance = buildTktDocReasonText(doc);

  const posClean = (doc.point_of_tkt_issuance || "").trim().toUpperCase();
  const issuingStation =
    (
      doc.oac_city_code ||
      doc.home_city_code ||
      doc.owning_city_code ||
      doc.aaa_city_code ||
      doc.original_issue_city ||
      (/^[A-Z]{3}$/.test(posClean) ? posClean : "") ||
      ""
    )
      .trim()
      .toUpperCase() || undefined;
  const issuingPointCode =
    (doc.oac_acct_code || doc.point_of_tkt_issuance || "")
      .trim()
      .toUpperCase() || undefined;
  const issuingOffice = issuingStation
    ? `${issuingStation}${issuingPointCode || ""}`
    : posClean || undefined;
  const issuingAgentSignIn =
    (doc.agent_sine || "").trim().toUpperCase() || undefined;
  const issuingAgent = formatCompositeAgentId(
    issuingStation,
    issuingAgentSignIn
  );
  const issuingStationNumber =
    (
      doc.oac_station_nbr ||
      doc.doc_issue_aaa_iata_nbr ||
      doc.original_iata_nbr ||
      ""
    ).trim() || undefined;

  const ownerCurr = (doc.owner_curr_code || "").trim().toUpperCase();
  const baseValue = pickBestPositiveMonetaryValue([
    parseTktDocMonetaryValue(
      doc.base_fare_curr_code || ownerCurr || doc.total_fare_curr_code,
      doc.base_fare_amt
    ),
    parseTktDocMonetaryValue(ownerCurr, doc.base_fare_owner_amt),
    parseTktDocMonetaryValue("USD", doc.base_fare_amt_usd),
  ]);
  const equivValue = pickBestPositiveMonetaryValue([
    parseTktDocMonetaryValue(
      doc.equiv_base_fare_curr_code || ownerCurr,
      doc.equiv_base_fare_amt
    ),
    parseTktDocMonetaryValue(ownerCurr, doc.base_fare_owner_amt),
  ]);
  const fallbackCurr =
    doc.total_fare_curr_code ||
    doc.equiv_base_fare_curr_code ||
    doc.base_fare_curr_code ||
    ownerCurr;
  const totalValue = pickBestPositiveMonetaryValue([
    parseTktDocMonetaryValue(fallbackCurr, doc.total_doc_amt),
    parseTktDocMonetaryValue(ownerCurr || fallbackCurr, doc.total_doc_owner_amt),
    parseTktDocMonetaryValue("USD", doc.total_doc_amt_usd),
    parseTktDocMonetaryValue(doc.add_collect_curr_code || fallbackCurr, doc.add_collect_amt),
    parseTktDocMonetaryValue(doc.other_fee_curr_code || fallbackCurr, doc.other_fee_amt),
    parseTktDocMonetaryValue(doc.exchg_change_fee_curr_code || fallbackCurr, doc.exchg_change_fee_amt),
    parseTktDocMonetaryValue(doc.non_ref_fee_curr_code || fallbackCurr, doc.non_ref_fee_amt),
    parseTktDocMonetaryValue(doc.pta_svc_charge_curr_code || fallbackCurr, doc.pta_svc_charge_amt),
    parseTktDocMonetaryValue(doc.pta_add_funds_curr_code || fallbackCurr, doc.pta_add_funds_amt),
    parseTktDocMonetaryValue(doc.ob_fee_total_curr_code || fallbackCurr, doc.ob_fee_total),
    parseTktDocMonetaryValue("USD", doc.ob_fee_total_usd),
    parseTktDocMonetaryValue(fallbackCurr, doc.exchg_tkt_amt),
    equivValue,
    baseValue,
  ]);

  const { fopEntries, fopSummary } = parseTktDocFopEntries(
    doc.original_fop || doc.exchg_fop
  );

  // IMPORTANT: Never use TktDocument status (doc_status_code / consumed_at_issue_ind / voucher_refund_ind)
  // for EMDs. By default, EMD status is determined by associated ticket USED + passenger traveled.
  const connDoc = (doc.original_tkt_nbr || "").trim().toUpperCase() || undefined;
  const linkedTickets = connDoc ? [connDoc] : [];
  const resolveCouponStatus = (couponRoute?: string): string =>
    resolveDefaultEmdStatusFromUsage(
      emdNumber,
      linkedTickets,
      usageIndex,
      couponRoute
    ).statusCode;

  const associationStatus = mapTktDocEmdTypeToAssociationStatus(doc.emd_type);
  const emdRfiCode = (doc.emd_rfi_code || "").trim().toUpperCase();
  const rfisc = (
    doc.rfi_code ||
    doc.ob_fee_pricing_code ||
    emdRfiCode ||
    ""
  )
    .trim()
    .toUpperCase();
  const subCode = (
    doc.rfi_txt ||
    doc.ob_fee_desc_text ||
    (emdRfiCode ? getEmdRfiCodeInfo(emdRfiCode).title : "")
  ).trim();
  const airline =
    (doc.validating_vendor_code || "").trim().toUpperCase() || "KP";

  const coupons: EmdCouponDetail[] = [];
  const hintRoutes = manifestHint?.routes || [];
  const hintCoupons = manifestHint?.coupons || [];

  if (hintRoutes.length > 0) {
    for (let i = 0; i < hintRoutes.length; i++) {
      const cleanRoute = hintRoutes[i].replace(/\s+C\d+$/i, "").trim().toUpperCase();
      const cpnNum =
        normalizeCouponCode(hintCoupons[i] || `0${i + 1}`).replace(/^C/, "") ||
        String(i + 1).padStart(2, "0");
      coupons.push({
        couponNumber: cpnNum,
        airline,
        route: cleanRoute,
        rfisc,
        status: resolveCouponStatus(cleanRoute),
        reasonForIssuanceSubCode: subCode,
        inConnectionWithDocument: connDoc,
        associationStatus,
      });
    }
  } else if (hintCoupons.length > 0) {
    for (const c of hintCoupons) {
      coupons.push({
        couponNumber: normalizeCouponCode(c).replace(/^C/, "") || "01",
        airline,
        route: "",
        rfisc,
        status: resolveCouponStatus(),
        reasonForIssuanceSubCode: subCode,
        inConnectionWithDocument: connDoc,
        associationStatus,
      });
    }
  } else {
    coupons.push({
      couponNumber: "01",
      airline,
      route: "",
      rfisc,
      status: resolveCouponStatus(),
      reasonForIssuanceSubCode: subCode,
      inConnectionWithDocument: connDoc,
      associationStatus,
    });
  }

  return {
    emdNumber,
    passengerName,
    pnr,
    dateOfIssue,
    totalCouponsCount: coupons.length,
    reasonForIssuance,
    coupons,
    baseValue,
    equivValue,
    totalValue,
    valueCalc: (doc.fare_calc || "").trim() || undefined,
    fopEntries,
    fopSummary,
    endorsementsRestrictions:
      (doc.restrictions || doc.pta_add_funds_desc || "").trim() || undefined,
    issuedAt:
      (doc.oac_city_code || doc.point_of_tkt_issuance || "").trim().toUpperCase() ||
      undefined,
    issuingOffice,
    issuingStation,
    issuingPointCode,
    issuingAgent,
    issuingAgentSignIn,
    issuingStationNumber,
    issuedInConnectionWith: connDoc,
    updatedAt: doc.transaction_date_time || doc.vcr_create_date || undefined,
    wincmd: generateEmdWincmdCommand(emdNumber),
    tktDocument: doc,
    dataSource: "TKTDOCUMENT_DB",
  };
}

export function mergeEmdDetailWithTktDocument(
  existingDetail: EmdDocumentDetail | undefined,
  doc: TktDocumentRow | undefined,
  manifestHint?: {
    routes?: string[];
    coupons?: string[];
    passengers?: string[];
  },
  usageIndex?: TicketUsageIndex
): EmdDocumentDetail | undefined {
  if (!doc) return existingDetail;
  const fromDoc = buildEmdDetailFromTktDocument(doc, manifestHint, usageIndex);
  if (!existingDetail) return fromDoc;

  // If existingDetail came purely from TktDocuments (not manual W*EMD), rebuild fresh with
  // the current manifestHint & usageIndex so ticket+travel status is never treated as manual W*EMD.
  if (!isManualWemdDetail(existingDetail)) {
    return fromDoc;
  }

  const existingIss = getEmdIssuanceInfo(existingDetail);
  const mergedStation = existingIss.issuingStation || fromDoc.issuingStation;
  const mergedPoint = existingIss.issuingPointCode || fromDoc.issuingPointCode;
  const mergedSignIn =
    existingIss.issuingAgentSignIn || fromDoc.issuingAgentSignIn;
  const mergedAgent =
    existingIss.issuingAgent ||
    formatCompositeAgentId(mergedStation, mergedSignIn);

  // Manual W*EMD details: ALWAYS preserve the exact coupon statuses from W*EMD!
  // Never replace or override them with TktDocument status.
  const docCpn = fromDoc.coupons[0];
  const mergedCoupons =
    existingDetail.coupons && existingDetail.coupons.length > 0
      ? existingDetail.coupons.map((c) => {
          const curStatus = (c.status || "").trim().toUpperCase();
          return {
            ...c,
            airline: c.airline || docCpn?.airline || "",
            rfisc: c.rfisc || docCpn?.rfisc || "",
            status: curStatus || "OPEN",
            reasonForIssuanceSubCode:
              c.reasonForIssuanceSubCode ||
              docCpn?.reasonForIssuanceSubCode ||
              "",
            inConnectionWithDocument:
              c.inConnectionWithDocument || fromDoc.issuedInConnectionWith,
            associationStatus: c.associationStatus || docCpn?.associationStatus,
          };
        })
      : fromDoc.coupons;

  const pickMonetary = (
    primary?: EmdMonetaryValue,
    fallback?: EmdMonetaryValue
  ) => {
    if (primary && primary.amount > 0) return primary;
    if (fallback && fallback.amount > 0) return fallback;
    return primary || fallback;
  };

  return {
    ...existingDetail,
    emdNumber: existingDetail.emdNumber || fromDoc.emdNumber,
    passengerName: existingDetail.passengerName || fromDoc.passengerName,
    pnr: existingDetail.pnr || fromDoc.pnr,
    dateOfIssue: existingDetail.dateOfIssue || fromDoc.dateOfIssue,
    totalCouponsCount:
      existingDetail.totalCouponsCount ??
      (mergedCoupons.length || fromDoc.totalCouponsCount),
    reasonForIssuance:
      existingDetail.reasonForIssuance || fromDoc.reasonForIssuance,
    coupons: mergedCoupons,
    baseValue: pickMonetary(existingDetail.baseValue, fromDoc.baseValue),
    equivValue: pickMonetary(existingDetail.equivValue, fromDoc.equivValue),
    totalValue: pickMonetary(existingDetail.totalValue, fromDoc.totalValue),
    valueCalc: existingDetail.valueCalc || fromDoc.valueCalc,
    fopEntries:
      existingDetail.fopEntries && existingDetail.fopEntries.length > 0
        ? existingDetail.fopEntries
        : fromDoc.fopEntries,
    fopSummary: existingDetail.fopSummary || fromDoc.fopSummary,
    endorsementsRestrictions:
      existingDetail.endorsementsRestrictions ||
      fromDoc.endorsementsRestrictions,
    issuedAt: existingDetail.issuedAt || fromDoc.issuedAt,
    issuingOffice:
      existingDetail.issuingOffice ||
      existingIss.issuingOffice ||
      fromDoc.issuingOffice,
    issuingStation: mergedStation,
    issuingPointCode: mergedPoint,
    issuingAgent: mergedAgent,
    issuingAgentSignIn: mergedSignIn,
    issuingStationNumber:
      existingDetail.issuingStationNumber ||
      existingIss.issuingStationNumber ||
      fromDoc.issuingStationNumber,
    issuedInConnectionWith:
      existingDetail.issuedInConnectionWith || fromDoc.issuedInConnectionWith,
    updatedAt: existingDetail.updatedAt || fromDoc.updatedAt,
    wincmd: existingDetail.wincmd || fromDoc.wincmd,
    tktDocument: doc,
    dataSource: "MANUAL_WEMD+TKTDOCUMENT",
  };
}

export function collectUniqueEmdNumbersFromFlights(
  flights: ManifestFlight[],
  existingMap?: Record<string, EmdDocumentDetail>
): string[] {
  const nums = new Set<string>();
  for (const fl of flights) {
    for (const pax of fl.passengers) {
      for (const rawEmd of pax.emdNumbers || []) {
        const clean = normalizeEmdNumber(rawEmd);
        if (clean) nums.add(clean);
      }
      for (const anc of pax.ancillaries || []) {
        if (!anc.emdNumber) continue;
        const clean = normalizeEmdNumber(anc.emdNumber);
        if (clean) nums.add(clean);
      }
    }
  }
  if (existingMap) {
    for (const key of Object.keys(existingMap)) {
      const clean = normalizeEmdNumber(key);
      if (clean) nums.add(clean);
    }
  }
  return Array.from(nums);
}

export function enrichEmdDetailsMapWithTktDocuments(
  baseMap: Record<string, EmdDocumentDetail>,
  tktDocsMap: Map<string, TktDocumentRow>,
  manifestFlights: ManifestFlight[] = []
): Record<string, EmdDocumentDetail> {
  if (tktDocsMap.size === 0) return baseMap;

  const usageIndex =
    manifestFlights.length > 0
      ? buildTicketUsageIndex(manifestFlights)
      : undefined;

  const hintsByEmd = new Map<
    string,
    { routes: string[]; coupons: string[]; passengers: string[] }
  >();

  for (const fl of manifestFlights) {
    for (const pax of fl.passengers) {
      const paxName = pax.fullNameDisplay || "";
      const legDest = pax.destination || fl.primaryDestination || "";
      const fallbackRoute = legDest ? `${fl.origin}${legDest}` : fl.origin;

      const touchHint = (emdNum: string, route?: string, coupon?: string) => {
        if (!emdNum) return;
        let h = hintsByEmd.get(emdNum);
        if (!h) {
          h = { routes: [], coupons: [], passengers: [] };
          hintsByEmd.set(emdNum, h);
        }
        if (paxName && !h.passengers.includes(paxName)) h.passengers.push(paxName);
        if (route && !h.routes.includes(route)) h.routes.push(route);
        if (coupon && !h.coupons.includes(coupon)) h.coupons.push(coupon);
      };

      for (const rawEmd of pax.emdNumbers || []) {
        const clean = normalizeEmdNumber(rawEmd);
        if (clean) touchHint(clean, fallbackRoute);
      }
      for (const anc of pax.ancillaries || []) {
        if (!anc.emdNumber) continue;
        const clean = normalizeEmdNumber(anc.emdNumber);
        if (clean) {
          touchHint(
            clean,
            anc.route || fallbackRoute,
            anc.emdCoupon ? normalizeCouponCode(anc.emdCoupon) : undefined
          );
        }
      }
    }
  }

  const next: Record<string, EmdDocumentDetail> = { ...baseMap };

  for (const [key, rawDetail] of Object.entries(baseMap)) {
    const clean = normalizeEmdNumber(key);
    const tktDoc = tktDocsMap.get(clean) || tktDocsMap.get(key);
    if (!tktDoc) continue;
    const merged = mergeEmdDetailWithTktDocument(
      rawDetail,
      tktDoc,
      hintsByEmd.get(clean),
      usageIndex
    );
    if (merged) {
      next[clean] = merged;
    }
  }

  for (const [emdKey, tktDoc] of tktDocsMap.entries()) {
    const clean = normalizeEmdNumber(emdKey);
    if (!clean) continue;
    const merged = mergeEmdDetailWithTktDocument(
      next[clean],
      tktDoc,
      hintsByEmd.get(clean),
      usageIndex
    );
    if (merged) {
      next[clean] = merged;
    }
  }

  return next;
}

