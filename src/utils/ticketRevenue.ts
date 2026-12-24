/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import jsPDF from "jspdf";
import autoTableImport from "jspdf-autotable";
import * as XLSX from "xlsx";
import { idbGetItem, idbRemoveItem, idbSetItem } from "./idbStorage";
import {
  EmdDocumentDetail,
  ManifestFlight,
  ManifestPassenger,
  TicketVcrCoupon,
  TicketVcrDetail,
  TicketVcrFopEntry,
  TicketVcrMonetaryValue,
  TicketVcrTaxCategory,
  TicketVcrTaxItem,
  TktDocumentRow,
  FareCalcBreakdown,
  FareCalcComponent,
  FareCalcSector,
  FareCalcSurcharge,
} from "../types";
import { getAirportGeoInfo } from "./airportCoordinates";
import { resolveAgentDisplayName } from "./agentDirectory";
import { sanitizePdfText } from "./emdPdfExport";
import {
  DEFAULT_XOF_RATES,
  ZERO_DECIMAL_CURRENCIES,
  convertAmountBetweenCurrencies,
  convertEmdDetailToCurrency,
  formatCleanNumber,
  formatCompositeAgentId,
  formatCurrencyAmount,
  formatTktDocDateToSabre,
  getEmdLinkedTicketNumber,
  isEmdUsed,
  mapTktDocStatusToCouponStatus,
  normalizeBaseTicketNumber,
  normalizeEmdNumber,
  parseDcsDateMeta,
} from "./emdAudit";
import { downloadAnsiFile } from "./flightParser";
import {
  getDcsFlightDateSortOrder,
  normalizeDcsFlightDate,
  buildCleanStationChain,
  normalizeChainedJourneySegments,
} from "./manifestParser";
import { normalizePrimaryDocNbr } from "./tktDocumentsDb";
import {
  IATA_TAXES_DICTIONARY,
  getCustomIataTaxOverride,
} from "../iata_taxes";
import { areFlightCodesEquivalent } from "./codeshareMapping";

const TICKET_VCR_STORAGE_KEY = "kp_ticket_vcr_details_v1";

// IATA multi-airport metropolitan city <-> airport code equivalence
const CITY_AIRPORT_EQUIV: Record<string, string> = {
  DSS: "DKR",
  DKR: "DKR",
  CDG: "PAR",
  ORY: "PAR",
  BVA: "PAR",
  PAR: "PAR",
  LHR: "LON",
  LGW: "LON",
  STN: "LON",
  LCY: "LON",
  LTN: "LON",
  LON: "LON",
  JFK: "NYC",
  EWR: "NYC",
  LGA: "NYC",
  NYC: "NYC",
  IAD: "WAS",
  DCA: "WAS",
  BWI: "WAS",
  WAS: "WAS",
  ORD: "CHI",
  MDW: "CHI",
  CHI: "CHI",
  MXP: "MIL",
  LIN: "MIL",
  BGY: "MIL",
  MIL: "MIL",
  FCO: "ROM",
  CIA: "ROM",
  ROM: "ROM",
  GRU: "SAO",
  CGH: "SAO",
  VCP: "SAO",
  SAO: "SAO",
  GIG: "RIO",
  SDU: "RIO",
  RIO: "RIO",
  SVO: "MOW",
  DME: "MOW",
  VKO: "MOW",
  MOW: "MOW",
  PEK: "BJS",
  PKX: "BJS",
  BJS: "BJS",
  PVG: "SHA",
  HND: "TYO",
  NRT: "TYO",
  TYO: "TYO",
  ICN: "SEL",
  GMP: "SEL",
  SEL: "SEL",
  YYZ: "YTO",
  YTZ: "YTO",
  YTO: "YTO",
  YUL: "YMQ",
  YMQ: "YMQ",
  JNB: "JNB",
  HLA: "JNB",
  NBJ: "LAD",
  LAD: "LAD",
  MLW: "ROB",
  ROB: "ROB",
};

export function normalizeCityAirportCode(code?: string): string {
  const c = (code || "").trim().toUpperCase();
  return CITY_AIRPORT_EQUIV[c] || c;
}

export function sameCityAirport(a?: string, b?: string): boolean {
  const na = normalizeCityAirportCode(a);
  const nb = normalizeCityAirportCode(b);
  return Boolean(na && nb && na === nb);
}

/**
 * Computes great-circle distance in statute miles (IATA TPM proxy) between two IATA codes.
 */
function computeAirportDistanceMiles(a?: string, b?: string): number | undefined {
  const ca = (a || "").trim().toUpperCase();
  const cb = (b || "").trim().toUpperCase();
  if (!ca || !cb || ca === cb) return undefined;
  const geoA = getAirportGeoInfo(ca) || getAirportGeoInfo(normalizeCityAirportCode(ca));
  const geoB = getAirportGeoInfo(cb) || getAirportGeoInfo(normalizeCityAirportCode(cb));
  if (!geoA || !geoB) return undefined;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(geoB.lat - geoA.lat);
  const dLng = toRad(geoB.lng - geoA.lng);
  const lat1 = toRad(geoA.lat);
  const lat2 = toRad(geoB.lat);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const distMiles = 2 * 3958.7613 * Math.asin(Math.min(1, Math.sqrt(h)));
  return Math.max(1, Math.round(distMiles));
}

function joinFareCalcLines(
  rawLines: { rawLen: number; trimmed: string }[]
): string {
  if (rawLines.length === 0) return "";
  let acc = rawLines[0].trimmed;
  let prevRawLen = rawLines[0].rawLen;
  for (let i = 1; i < rawLines.length; i++) {
    const next = rawLines[i].trimmed;
    if (!next) continue;
    const splitsMidToken =
      (/\d$/.test(acc) && /^[.\d]/.test(next)) ||
      (/\bN$/i.test(acc) && /^UC/i.test(next)) ||
      (/\bNU$/i.test(acc) && /^C/i.test(next)) ||
      (/\bE$/i.test(acc) && /^ND\b/i.test(next)) ||
      (/\bEN$/i.test(acc) && /^D\b/i.test(next)) ||
      (/\bR$/i.test(acc) && /^OE/i.test(next)) ||
      (/\bRO$/i.test(acc) && /^E/i.test(next)) ||
      (/\bQ\s+[A-Z]{3}$/i.test(acc) && /^[A-Z]{3}\d/i.test(next)) ||
      prevRawLen >= 61;
    acc += splitsMidToken ? next : ` ${next}`;
    prevRawLen = rawLines[i].rawLen;
  }
  return acc.replace(/\s+/g, " ").trim();
}

function repairLegacyFareCalcSpacing(raw: string): string {
  return (raw || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(\d)\s+(\.\d{1,2})/g, "$1$2")
    .replace(/\bN\s+UC(?=\s*\d)/gi, "NUC")
    .replace(/\bNU\s+C(?=\s*\d)/gi, "NUC")
    .replace(/\b(NUC\d+)\s+(\d+(?:\.\d{1,2})?)/gi, "$1$2")
    .replace(/\bE\s+ND\b/gi, "END")
    .replace(/\bR\s+OE\b/gi, "ROE");
}

function parseComponentRoutePoints(
  chunkRaw: string,
  inheritedOrigin: string
): {
  origin: string;
  destination: string;
  sectors: { origin: string; destination: string; airline: string; isTransitPoint: boolean }[];
  routingDisplay: string;
} {
  let clean = chunkRaw
    .replace(/^[A-Z0-9]{1,8}(?=\s+(?:[A-Z0-9]{2}\s+(?:[XO]\/)?[A-Z]{3}|\/\/-?))/, (m) => {
      // If leading token before carrier/surface isn't an airport (e.g. fare basis from previous component), strip unless no inheritedOrigin
      return inheritedOrigin && m !== inheritedOrigin ? "" : m;
    })
    .trim();

  let hasSurfaceStart = false;
  if (/^\/\/-?|^\/-/.test(clean)) {
    hasSurfaceStart = true;
    clean = clean.replace(/^\/\/-?|^\/-/, "").trim();
  }

  // Split glued carrier+city or carrier+X/city (e.g., KPX/LFW -> KP X/LFW, KPLFW -> KP LFW)
  clean = clean
    .replace(/([A-Z0-9]{2})([XO]\/[A-Z]{3})/g, "$1 $2")
    .replace(/\/\/-?/g, " // ")
    .replace(/\s+/g, " ")
    .trim();

  const rawTokens = clean.split(" ").filter(Boolean);
  const tokens: string[] = [];
  for (const tk of rawTokens) {
    // Handle glued 5-letter carrier+city (like KPLFW) when not a surface marker
    if (/^(?:KP|[A-Z]\d|\d[A-Z]|[A-Z]{2})[A-Z]{3}$/.test(tk) && tk.length === 5) {
      // Only split 5-letter token if first 2 letters are carrier (or matches KP) and it's not a single token origin
      tokens.push(tk.slice(0, 2), tk.slice(2));
    } else {
      tokens.push(tk);
    }
  }

  const ignoredTags = /^(?:\d{1,3}M|M|EMS|HIP|BHC|COM|OSC|RSC|S|E|IT|BT)$/i;
  const filtered = tokens.filter((t) => !ignoredTags.test(t));

  let idx = 0;
  let origin = "";
  if (filtered.length > 0 && /^[A-Z]{3}$/.test(filtered[0]) && (!inheritedOrigin || hasSurfaceStart)) {
    origin = filtered[0];
    idx = 1;
  } else if (
    filtered.length >= 3 &&
    /^[A-Z]{3}$/.test(filtered[0]) &&
    /^[A-Z0-9]{2}$/.test(filtered[1])
  ) {
    origin = filtered[0];
    idx = 1;
  } else {
    origin = inheritedOrigin;
  }

  let cursorCity = origin;
  let pendingCarrier = "KP";
  let nextIsSurface = false;
  const sectors: {
    origin: string;
    destination: string;
    airline: string;
    isTransitPoint: boolean;
  }[] = [];
  const displayParts: string[] = origin ? [origin] : [];

  for (; idx < filtered.length; idx++) {
    const tk = filtered[idx];
    if (tk === "//" || tk === "/-") {
      nextIsSurface = true;
      continue;
    }
    const pointM = tk.match(/^(?:([XO])\/)?([A-Z]{3})$/);
    if (pointM) {
      const prefix = pointM[1] || "";
      const city = pointM[2];
      if (nextIsSurface || !cursorCity) {
        cursorCity = city;
        displayParts.push(`// ${city}`);
        nextIsSurface = false;
      } else {
        sectors.push({
          origin: cursorCity,
          destination: city,
          airline: pendingCarrier || "KP",
          isTransitPoint: prefix === "X",
        });
        displayParts.push(`${prefix ? `${prefix}/` : ""}${city}`);
        cursorCity = city;
      }
      continue;
    }
    if (/^(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])$/.test(tk)) {
      pendingCarrier = tk;
      continue;
    }
  }

  return {
    origin: origin || (sectors[0]?.origin ?? ""),
    destination: cursorCity || origin,
    sectors,
    routingDisplay: displayParts.join(" → "),
  };
}

/**
 * Parses an IATA FARE CALC string into Fare Components, Q/S/D/P Surcharges, NUC Total & ROE,
 * and computes IATA Mileage/TPM-weighted NUC proration across every component and sector.
 */
export function parseFareCalculation(
  rawFareCalc?: string,
  roeHint?: number
): FareCalcBreakdown | undefined {
  if (!rawFareCalc || !rawFareCalc.trim()) return undefined;
  const cleanedRaw = rawFareCalc.replace(/^FARE\s+CALC\s*/i, "").trim();
  const normalized = repairLegacyFareCalcSpacing(cleanedRaw).toUpperCase();
  if (!normalized || /\b(?:IT|BT)\b/.test(normalized) && !/\d+\.\d{2}/.test(normalized)) {
    return undefined;
  }

  // Extract total currency+amount, END, and ROE
  const endRoeMatch = normalized.match(
    /(NUC|[A-Z]{3})\s*([\d]+(?:\.\d{1,2})?)\s*END(?:\s+ROE\s*([\d.]+))?/i
  );
  let totalCurrency = "NUC";
  let declaredTotalNuc = 0;
  let roe = roeHint || 1;
  let body = normalized;

  if (endRoeMatch && endRoeMatch.index !== undefined) {
    totalCurrency = endRoeMatch[1].toUpperCase();
    declaredTotalNuc = parseFloat(endRoeMatch[2]) || 0;
    if (endRoeMatch[3]) roe = parseFloat(endRoeMatch[3]) || roe;
    body = normalized.slice(0, endRoeMatch.index).trim();
  } else {
    const endOnly = normalized.match(/\bEND(?:\s+ROE\s*([\d.]+))?/i);
    if (endOnly && endOnly.index !== undefined) {
      if (endOnly[1]) roe = parseFloat(endOnly[1]) || roe;
      body = normalized.slice(0, endOnly.index).trim();
    }
    const roeOnly = normalized.match(/\bROE\s*([\d.]+)/i);
    if (roeOnly) roe = parseFloat(roeOnly[1]) || roe;
  }

  // Strip trailing non-monetary codes before NUC (e.g., PD..., XT...)
  body = body.replace(/\s+/g, " ").trim();

  // Scan every monetary decimal amount (or integer fallback if body has no decimal amounts)
  const hasDecimals = /\d+\.\d{2}/.test(body);
  const amountRegex = hasDecimals
    ? /(\d+\.\d{2})/g
    : /(?<=[A-Z]{3}\s*)(\d{2,})/g;

  const amountMatches: { amount: number; start: number; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = amountRegex.exec(body)) !== null) {
    const val = parseFloat(m[1]);
    if (Number.isFinite(val) && val > 0) {
      amountMatches.push({
        amount: val,
        start: m.index,
        end: m.index + m[0].length,
      });
    }
  }

  if (amountMatches.length === 0) return undefined;

  const rawComponents: {
    index: number;
    origin: string;
    destination: string;
    routingDisplay: string;
    fareBasis?: string;
    baseNuc: number;
    sectors: { origin: string; destination: string; airline: string; isTransitPoint: boolean }[];
  }[] = [];
  const surcharges: FareCalcSurcharge[] = [];

  let cursorPos = 0;
  let prevDest = "";

  for (let i = 0; i < amountMatches.length; i++) {
    const cur = amountMatches[i];
    let chunk = body.slice(cursorPos, cur.start).trim();
    cursorPos = cur.end;

    // Check if previous component had an attached Fare Basis right after its amount
    // Example: "...1097.50JRT KP X/LFW KP FIH..." -> chunk starts with "JRT KP X/LFW..."
    if (i > 0 && rawComponents.length > 0 && /^[A-Z0-9]{1,8}\s+/.test(chunk)) {
      const splitFirst = chunk.match(/^([A-Z0-9]{1,8})\s+(.+)$/);
      if (splitFirst) {
        const head = splitFirst[1];
        const rest = splitFirst[2];
        // If head is NOT a carrier (like KP) and NOT Q/S/D/P and rest starts with a carrier or surcharge
        const headIsCarrier = /^(?:KP|[A-Z]\d|\d[A-Z]|[A-Z]{2})$/.test(head) && /^(?:[XO]\/)?[A-Z]{3}\b/.test(rest);
        const headIsSurcharge = /^[QSDP]$/.test(head);
        if (!headIsCarrier && !headIsSurcharge && !/^\/\/-?/.test(head)) {
          rawComponents[rawComponents.length - 1].fareBasis = head;
          chunk = rest.trim();
        }
      }
    }

    // Check if chunk is a Surcharge (Q, S, D, P)
    const surchargeM = chunk.match(/^([QSDP])(?:\s*([A-Z]{3}))?(?:\s*([A-Z]{3}))?\s*$/);
    if (surchargeM) {
      const code = surchargeM[1];
      const c1 = surchargeM[2];
      const c2 = surchargeM[3];
      surcharges.push({
        code,
        cities: [c1, c2].filter(Boolean).join(""),
        fromCity: c1,
        toCity: c2 || c1,
        nucAmount: cur.amount,
      });
      continue;
    }

    // Also handle glued Q city-pair without space like "Q LFWLFW" or "Q ABJABJ"
    const gluedSurchargeM = chunk.match(/^([QSDP])\s*([A-Z]{3})([A-Z]{3})\s*$/);
    if (gluedSurchargeM) {
      surcharges.push({
        code: gluedSurchargeM[1],
        cities: `${gluedSurchargeM[2]}${gluedSurchargeM[3]}`,
        fromCity: gluedSurchargeM[2],
        toCity: gluedSurchargeM[3],
        nucAmount: cur.amount,
      });
      continue;
    }

    // Otherwise it's a Fare Component
    const parsedRoute = parseComponentRoutePoints(chunk, prevDest);
    if (parsedRoute.sectors.length > 0) {
      prevDest = parsedRoute.destination;
      rawComponents.push({
        index: rawComponents.length + 1,
        origin: parsedRoute.origin,
        destination: parsedRoute.destination,
        routingDisplay: parsedRoute.routingDisplay,
        baseNuc: cur.amount,
        sectors: parsedRoute.sectors,
      });
    }
  }

  // Capture trailing fare basis on the very last component if present (e.g. 1097.50JRT)
  const tailText = body.slice(cursorPos).trim();
  if (tailText && rawComponents.length > 0 && /^[A-Z0-9]{1,10}$/.test(tailText)) {
    rawComponents[rawComponents.length - 1].fareBasis = tailText;
  }

  if (rawComponents.length === 0) return undefined;

  const sumComponentsNuc = rawComponents.reduce((s, c) => s + c.baseNuc, 0);
  const sumSurchargesNuc = surcharges.reduce((s, q) => s + q.nucAmount, 0);
  const computedSumNuc = Number((sumComponentsNuc + sumSurchargesNuc).toFixed(2));
  const effectiveTotalNuc =
    declaredTotalNuc > 0 ? declaredTotalNuc : computedSumNuc;

  if (computedSumNuc <= 0 || effectiveTotalNuc <= 0) return undefined;

  const isValid =
    declaredTotalNuc === 0 ||
    Math.abs(computedSumNuc - declaredTotalNuc) <=
      Math.max(0.75, declaredTotalNuc * 0.025);

  // Allocate surcharges (Q, S, D, P) to components
  const allocatedSurchargePerComp = rawComponents.map(() => 0);
  for (const s of surcharges) {
    let matchedIdx = -1;
    if (s.fromCity && s.toCity && !sameCityAirport(s.fromCity, s.toCity)) {
      const candidates = rawComponents
        .map((c, idx) => ({ c, idx }))
        .filter(
          ({ c }) =>
            sameCityAirport(c.origin, s.fromCity) &&
            sameCityAirport(c.destination, s.toCity)
        );
      if (candidates.length === 1) {
        matchedIdx = candidates[0].idx;
      }
    }
    if (matchedIdx >= 0) {
      allocatedSurchargePerComp[matchedIdx] += s.nucAmount;
    } else if (sumComponentsNuc > 0) {
      // Ticket-level surcharge (e.g., Q ABJABJ 70.93 or Q LFWLFW 96.59): allocate proportionally by component NUC
      for (let i = 0; i < rawComponents.length; i++) {
        allocatedSurchargePerComp[i] +=
          s.nucAmount * (rawComponents[i].baseNuc / sumComponentsNuc);
      }
    }
  }

  const totalEffectiveRaw = rawComponents.reduce(
    (s, c, idx) => s + c.baseNuc + allocatedSurchargePerComp[idx],
    0
  );

  const components: FareCalcComponent[] = rawComponents.map((comp, idx) => {
    const allocatedSurchargeNuc = allocatedSurchargePerComp[idx];
    const effectiveNuc = comp.baseNuc + allocatedSurchargeNuc;
    const sharePct =
      totalEffectiveRaw > 0
        ? Number(((effectiveNuc / totalEffectiveRaw) * 100).toFixed(2))
        : 0;

    // Intra-component TPM (great-circle mileage) weighting
    const sectorDistances = comp.sectors.map((sec) =>
      computeAirportDistanceMiles(sec.origin, sec.destination)
    );
    const allHaveDistances = sectorDistances.every(
      (d): d is number => typeof d === "number" && d > 0
    );
    const totalMiles = allHaveDistances
      ? sectorDistances.reduce((a, b) => a + b, 0)
      : 0;

    const sectors: FareCalcSector[] = comp.sectors.map((sec, sIdx) => {
      const dist = sectorDistances[sIdx];
      const weightRatio =
        allHaveDistances && totalMiles > 0 && dist
          ? dist / totalMiles
          : 1 / comp.sectors.length;
      return {
        origin: sec.origin,
        destination: sec.destination,
        airline: sec.airline,
        isTransitPoint: sec.isTransitPoint,
        distanceMiles: dist,
        weightRatio,
        proratedBaseNuc: Number((comp.baseNuc * weightRatio).toFixed(2)),
        proratedSurchargeNuc: Number((allocatedSurchargeNuc * weightRatio).toFixed(2)),
        proratedTotalNuc: Number((effectiveNuc * weightRatio).toFixed(2)),
      };
    });

    return {
      index: comp.index,
      origin: comp.origin,
      destination: comp.destination,
      routingDisplay: comp.routingDisplay,
      fareBasis: comp.fareBasis,
      baseNuc: comp.baseNuc,
      allocatedSurchargeNuc: Number(allocatedSurchargeNuc.toFixed(2)),
      effectiveNuc: Number(effectiveNuc.toFixed(2)),
      sharePct,
      sectors,
    };
  });

  return {
    raw: rawFareCalc,
    normalized,
    currency: totalCurrency,
    declaredTotalNuc,
    computedSumNuc,
    roe,
    localEquivalentFromNuc: Number((effectiveTotalNuc * roe).toFixed(2)),
    components,
    surcharges,
    isValid,
  };
}

export interface CouponFareCalcProration {
  couponNumber: string;
  componentIndex: number;
  componentRouting: string;
  distanceMiles?: number;
  intraComponentPct: number;
  proratedNuc: number;
  proratedAmountTarget: number;
}

function computeCouponProrationsFromFareCalc(
  breakdown: FareCalcBreakdown | undefined,
  coupons: TicketVcrCoupon[],
  baseFareFullTarget: number
): Record<string, CouponFareCalcProration> | null {
  if (!breakdown || !breakdown.isValid || coupons.length === 0) return null;

  const flatSectors: {
    componentIndex: number;
    componentRouting: string;
    sector: FareCalcSector;
    used: boolean;
  }[] = [];
  for (const comp of breakdown.components) {
    for (const sec of comp.sectors) {
      flatSectors.push({
        componentIndex: comp.index,
        componentRouting: comp.routingDisplay,
        sector: sec,
        used: false,
      });
    }
  }
  if (flatSectors.length === 0) return null;

  const totalNucWeight = flatSectors.reduce(
    (sum, item) => sum + item.sector.proratedTotalNuc,
    0
  );
  if (totalNucWeight <= 0) return null;

  const result: Record<string, CouponFareCalcProration> = {};
  let cursor = 0;

  for (let i = 0; i < coupons.length; i++) {
    const cpn = coupons[i];
    // 1. Sequential exact city-pair match (with metropolitan code equiv like DKR <-> DSS)
    let matchedIdx = -1;
    for (let j = cursor; j < flatSectors.length; j++) {
      if (flatSectors[j].used) continue;
      if (
        sameCityAirport(flatSectors[j].sector.origin, cpn.boardPoint) &&
        sameCityAirport(flatSectors[j].sector.destination, cpn.offPoint)
      ) {
        matchedIdx = j;
        break;
      }
    }

    // 2. Fallback: span multiple contiguous sectors inside a component (e.g., direct flight skipping intermediate point)
    if (matchedIdx < 0) {
      for (let j = cursor; j < flatSectors.length; j++) {
        if (flatSectors[j].used) continue;
        if (sameCityAirport(flatSectors[j].sector.origin, cpn.boardPoint)) {
          let endIdx = j;
          while (
            endIdx + 1 < flatSectors.length &&
            !flatSectors[endIdx + 1].used &&
            flatSectors[endIdx].componentIndex === flatSectors[endIdx + 1].componentIndex &&
            !sameCityAirport(flatSectors[endIdx].sector.destination, cpn.offPoint)
          ) {
            endIdx++;
          }
          if (sameCityAirport(flatSectors[endIdx].sector.destination, cpn.offPoint)) {
            let sumNuc = 0;
            let sumMiles = 0;
            let sumPct = 0;
            for (let k = j; k <= endIdx; k++) {
              flatSectors[k].used = true;
              sumNuc += flatSectors[k].sector.proratedTotalNuc;
              sumMiles += flatSectors[k].sector.distanceMiles || 0;
              sumPct += flatSectors[k].sector.weightRatio * 100;
            }
            cursor = endIdx + 1;
            result[cpn.couponNumber] = {
              couponNumber: cpn.couponNumber,
              componentIndex: flatSectors[j].componentIndex,
              componentRouting: flatSectors[j].componentRouting,
              distanceMiles: sumMiles > 0 ? sumMiles : undefined,
              intraComponentPct: Number(sumPct.toFixed(1)),
              proratedNuc: Number(sumNuc.toFixed(2)),
              proratedAmountTarget:
                baseFareFullTarget * (sumNuc / totalNucWeight),
            };
            matchedIdx = -2; // sentinel handled
            break;
          }
        }
      }
    }

    if (matchedIdx === -2) continue;

    // 3. Fallback positional 1-to-1 if counts match
    if (matchedIdx < 0 && flatSectors.length === coupons.length && !flatSectors[i].used) {
      matchedIdx = i;
    }

    if (matchedIdx >= 0) {
      const item = flatSectors[matchedIdx];
      item.used = true;
      cursor = matchedIdx + 1;
      result[cpn.couponNumber] = {
        couponNumber: cpn.couponNumber,
        componentIndex: item.componentIndex,
        componentRouting: item.componentRouting,
        distanceMiles: item.sector.distanceMiles,
        intraComponentPct: Number((item.sector.weightRatio * 100).toFixed(1)),
        proratedNuc: item.sector.proratedTotalNuc,
        proratedAmountTarget:
          baseFareFullTarget * (item.sector.proratedTotalNuc / totalNucWeight),
      };
    }
  }

  // Ensure every coupon is mapped cleanly; if some coupons weren't matched, fall back
  if (Object.keys(result).length !== coupons.length) {
    return null;
  }

  return result;
}

export function normalizeTicketNumber(raw?: string): string {
  const clean = normalizeBaseTicketNumber(raw);
  return clean;
}

export function generateVcrWincmdCommand(ticketNumber?: string): string {
  const clean = normalizeTicketNumber(ticketNumber);
  return `WINCMD("PTRVCR*${clean}")`;
}

export function generateVcrWincmdText(ticketNumbers: string[]): string {
  const unique = Array.from(
    new Set(
      ticketNumbers
        .map(normalizeTicketNumber)
        .filter((t) => t.length >= 10 && /^\d+$/.test(t))
    )
  ).sort();
  if (unique.length === 0) return "";
  return unique.map((t) => generateVcrWincmdCommand(t)).join("\r\n") + "\r\n";
}

export interface VcrDownloadResult {
  totalCommands: number;
  filesCount: number;
}

/**
 * Exports distinct WINCMD("PTRVCR*numerobillet") commands in ANSI .txt files split
 * strictly into batches of max 1,000 commands per file.
 */
export function downloadVcrWincmdAnsi(
  ticketNumbers: string[],
  dateLabel?: string,
  chunkSize = 1000
): VcrDownloadResult {
  const unique = Array.from(
    new Set(
      ticketNumbers
        .map(normalizeTicketNumber)
        .filter((t) => t.length >= 10 && /^\d+$/.test(t))
    )
  ).sort();
  if (unique.length === 0) return { totalCommands: 0, filesCount: 0 };

  const safeDate =
    (dateLabel || "GLOBAL")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "") || "GLOBAL";

  const size = Math.min(1000, Math.max(1, chunkSize));
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += size) {
    chunks.push(unique.slice(i, i + size));
  }

  const totalFiles = chunks.length;
  chunks.forEach((chunk, idx) => {
    const text =
      chunk.map((t) => generateVcrWincmdCommand(t)).join("\r\n") + "\r\n";
    const fileName =
      totalFiles === 1
        ? `WINCMD_VCR_TICKETS_${safeDate}_ANSI.txt`
        : `WINCMD_VCR_TICKETS_${safeDate}_PART_${idx + 1}_of_${totalFiles}_ANSI.txt`;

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

export function classifyVcrTaxCode(code: string): TicketVcrTaxCategory {
  const clean = (code || "").trim().toUpperCase();
  if (clean === "YQ" || clean.startsWith("YQ")) return "COMPANY_YQ";
  if (clean === "YR" || clean.startsWith("YR")) return "CARRIER_YR";
  return "PAYABLE_TAX";
}

export function getTaxCodeDescription(
  code: string,
  language: "fr" | "en" = "fr"
): string {
  const c = (code || "").trim().toUpperCase();
  const isEn = language === "en";
  const customOverride = getCustomIataTaxOverride(c);
  if (customOverride?.name) {
    return customOverride.name;
  }
  const dict: Record<string, [string, string]> = {
    YQ: [
      "Surcharge carburant compagnie (Revenu ASKY)",
      "Airline Fuel Surcharge (Company Revenue)",
    ],
    YQF: [
      "Surcharge carburant compagnie (Revenu ASKY)",
      "Airline Fuel Surcharge (Company Revenue)",
    ],
    YR: [
      "Surcharge service transporteur",
      "Carrier Service / Ticketing Surcharge",
    ],
    YRF: [
      "Surcharge service transporteur",
      "Carrier Service / Ticketing Surcharge",
    ],
    CI: ["Taxe aéroportuaire Côte d'Ivoire", "Ivory Coast Airport Fee"],
    CI3: ["Redevance développement aéroport (CI)", "Airport Development Tax (CI)"],
    CI5: ["Redevance sûreté aéroportuaire (CI)", "Airport Security Fee (CI)"],
    FQ: ["Taxe facilitation passagers", "Passenger Facilitation Fee"],
    FQ3: ["Taxe facilitation / équipement", "Facilitation / Equipment Tax"],
    OJ: ["Redevance passager aérogare", "Passenger Terminal Charge"],
    OJ3: ["Taxe d'usage terminal aéroport", "Airport Terminal Usage Fee"],
    RQ: ["Redevance passager / embarquement", "Passenger Service / Boarding Charge"],
    J8: ["Taxe sûreté / contrôle frontalier", "Aviation Security Charge"],
    J82: ["Supplément sûreté aéroportuaire", "Airport Security Supplement"],
    VO: ["Taxe solidarité / développement touristique", "Solidarity / Tourism Tax"],
    Y4: ["Taxe redevance infrastructure aéronautique", "Aviation Infrastructure Charge"],
    Y42: ["Supplément infrastructure aéronautique", "Aviation Infrastructure Supplement"],
    YH: ["Taxe passager / contrôle sanitaire", "Passenger Facility / Health Charge"],
    YG: ["Redevance assistance / aéroport", "Airport Handling / Assistance Tax"],
    DF: ["Taxe départ aéroport", "Airport Departure Tax"],
    HP: ["Redevance passager internationale", "International Passenger Charge"],
    KQ: ["Taxe transit / redevance sûreté", "Transit / Security Tax"],
    VH: ["Taxe contrôle aviation civile", "Civil Aviation Authority Fee"],
    ZE: ["Taxe développement aéroportuaire", "Airport Development Levy"],
    ZT: ["Taxe passager / timbre fiscal", "Passenger / Fiscal Stamp Tax"],
    SM: ["Taxe sûreté maritime / aéroport", "Airport Security Tax"],
    CD: ["Redevance passager RD Congo (GoPass/IDEF)", "DR Congo Passenger Charge"],
    GM: ["Taxe gouvernementale / émission", "Government / Issuance Tax"],
    K8: ["Taxe statistique / embarquement", "Embarkation / Statistical Tax"],
    LW: ["Taxe facilitation aéroportuaire", "Airport Facilitation Tax"],
    ZG: ["Taxe aéroportuaire Tchad (NDJ)", "Chad Airport Passenger Tax"],
    BX: ["Redevance sûreté / aérogare", "Terminal & Security Charge"],
    IB: ["Taxe embarquement internationale", "International Boarding Tax"],
    IP: ["Taxe infrastructure passagers", "Passenger Infrastructure Charge"],
    G6: ["Taxe gouvernementale aviation", "Government Aviation Levy"],
    I3: ["Redevance contrôle aérien / sûreté", "Air Control / Security Fee"],
    TFC: [
      "Taxes & Surcharges Globales (TktDocument — sans détail PTRVCR*)",
      "Total TFC Taxes & Surcharges (TktDocument — no PTRVCR* breakdown)",
    ],
  };
  const found = dict[c];
  if (found) return isEn ? found[1] : found[0];
  if (IATA_TAXES_DICTIONARY[c]?.name) {
    return IATA_TAXES_DICTIONARY[c].name;
  }
  return isEn ? `Airport / State Tax (${c})` : `Taxe Aéroport / État (${c})`;
}

export function classifyTicketChannel(detail?: TicketVcrDetail): string {
  if (!detail) return "N/D";
  const city = (detail.issuingCity || "").toUpperCase();
  const crs = (detail.crs || "").toUpperCase();
  const oac = (detail.oac || "").toUpperCase();
  if (city.endsWith("AP") || oac.includes(" AP ")) return "AP";
  if (city.endsWith("CT") || oac.includes(" CT ")) return "CT";
  if (
    city.endsWith("EM") ||
    city.endsWith("IB") ||
    oac.includes(" IB ") ||
    oac.includes(" WEB ") ||
    oac.includes(" EM ") ||
    crs.includes("WEB") ||
    crs.includes("IB")
  ) {
    return "IB";
  }
  if (crs.includes("1G") || crs.includes("1A") || crs.includes("1S") || crs.includes("1P")) {
    return "GDS";
  }
  if (crs.startsWith("KP")) return "CT";
  return "AG";
}

function parseMonetaryLineValue(
  rawSegment: string
): TicketVcrMonetaryValue | undefined {
  const clean = (rawSegment || "").trim().toUpperCase();
  const m = clean.match(/^([A-Z]{3})\s+([\d.,]+)(A)?\b/);
  if (!m) return undefined;
  const currency = m[1];
  const rawNum = m[2].replace(/,/g, "");
  const amount = parseFloat(rawNum);
  if (!Number.isFinite(amount)) return undefined;
  return {
    currency,
    amount,
    rawAmount: m[2],
    isAddCollect: Boolean(m[3]),
  };
}

function parseSingleVcrBlock(lines: string[]): TicketVcrDetail | null {
  let ticketNumber = "";
  let dateOfIssue = "";
  let issuingCity = "";
  let iataNumber = "";
  let issuingAgent = "";
  let pnrRaw = "";
  let pnr = "";
  let countryCode = "";
  let oac = "";
  let crs = "";
  let passengerName = "";
  let nameRef = "";
  let totalCouponsCount = 0;

  const coupons: TicketVcrCoupon[] = [];
  const couponByNum = new Map<string, TicketVcrCoupon>();
  let currentCoupon: TicketVcrCoupon | null = null;
  let inCpnDetails = false;
  let inTfcSection = false;
  let inFopSection = false;
  let inEndorsements = false;
  let inCarrierFees = false;
  let fareCalcLines: { rawLen: number; trimmed: string }[] = [];
  let inFareCalc = false;

  let roe: number | undefined;
  let fcmi = "";
  let fcpi = "";
  let ticketedPsgrType = "";
  let pricedPsgrType = "";
  let baseFare: TicketVcrMonetaryValue | undefined;
  let equivPaid: TicketVcrMonetaryValue | undefined;
  let tfcTotal: TicketVcrMonetaryValue | undefined;
  let xtTotal: TicketVcrMonetaryValue | undefined;
  let ticketTotal: TicketVcrMonetaryValue | undefined;
  let feeTotal: TicketVcrMonetaryValue | undefined;
  let grandTotal: TicketVcrMonetaryValue | undefined;

  const taxes: TicketVcrTaxItem[] = [];
  const fopEntries: TicketVcrFopEntry[] = [];
  const endorsementsLines: string[] = [];
  let origTicketNumber = "";
  let origIssueDatePlace = "";
  let origIataNumber = "";
  let addCollectAmount: number | undefined;
  let changeFeeInfo = "";
  let tourCode = "";
  let isExchange = false;

  const upsertCoupon = (cpn: TicketVcrCoupon): TicketVcrCoupon => {
    const existing = couponByNum.get(cpn.couponNumber);
    if (!existing) {
      couponByNum.set(cpn.couponNumber, cpn);
      coupons.push(cpn);
      return cpn;
    }
    if (cpn.stopoverCode && !existing.stopoverCode) existing.stopoverCode = cpn.stopoverCode;
    if (cpn.fareBasis && !existing.fareBasis) existing.fareBasis = cpn.fareBasis;
    if (cpn.ffNumber && !existing.ffNumber) existing.ffNumber = cpn.ffNumber;
    if (cpn.status) existing.status = cpn.status;
    return existing;
  };

  for (const rawLine of lines) {
    const line = rawLine.replace(/\u00AB/g, "").replace(/\s+$/g, "");
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^HDQ\.[A-Z0-9]+/i.test(trimmed)) continue;
    if (/^VIRTUAL\s+COUPON\s+RECORD/i.test(trimmed)) continue;

    // VCR*0325884397226
    const vcrHead = trimmed.match(/^VCR\*(\d{10,15})\b/i);
    if (vcrHead) {
      ticketNumber = normalizeTicketNumber(vcrHead[1]);
      continue;
    }

    // TKT-0325884397226     ISSUED-07NOV26   CTY-ABJ    STA-39201816
    if (/^TKT-/i.test(trimmed)) {
      const tktM = trimmed.match(/TKT-(\d{10,15})/i);
      if (tktM) ticketNumber = normalizeTicketNumber(tktM[1]);
      const issM = trimmed.match(/ISSUED-([A-Z0-9]+)/i);
      if (issM) dateOfIssue = issM[1].toUpperCase();
      const ctyM = trimmed.match(/CTY-([A-Z0-9]+)/i);
      if (ctyM) issuingCity = ctyM[1].toUpperCase();
      const staM = trimmed.match(/STA-([A-Z0-9]+)/i);
      if (staM) iataNumber = staM[1].toUpperCase();
      continue;
    }

    // AGNT-ABJZ8R           PNR-  PURGED/25NOV26        CTRY-CI
    if (/^AGNT-/i.test(trimmed)) {
      const agM = trimmed.match(/AGNT-([A-Z0-9]+)/i);
      if (agM) issuingAgent = agM[1].toUpperCase();
      const pnrM = trimmed.match(/PNR-\s*([A-Z0-9]+\/[A-Z0-9]+|[A-Z0-9]+)/i);
      if (pnrM) {
        pnrRaw = pnrM[1].toUpperCase();
        const codePart = pnrRaw.split("/")[0].trim();
        pnr = codePart === "PURGED" ? "" : codePart;
      }
      const ctryM = trimmed.match(/CTRY-([A-Z]{2,3})/i);
      if (ctryM) countryCode = ctryM[1].toUpperCase();
      continue;
    }

    // OAC- 1G ABJ    3920181                            CRS -1G 8RC3
    if (/^OAC-/i.test(trimmed)) {
      const crsIdx = trimmed.toUpperCase().indexOf("CRS");
      if (crsIdx >= 0) {
        oac = trimmed.slice(4, crsIdx).replace(/\s+/g, " ").trim().toUpperCase();
        crs = trimmed
          .slice(crsIdx)
          .replace(/^CRS\s*-?\s*/i, "")
          .replace(/\s+/g, " ")
          .trim()
          .toUpperCase();
      } else {
        oac = trimmed.slice(4).replace(/\s+/g, " ").trim().toUpperCase();
      }
      continue;
    }

    if (/^NAME REF-/i.test(trimmed)) {
      nameRef = trimmed.replace(/^NAME REF-\s*/i, "").trim().toUpperCase();
      continue;
    }

    if (/^NAME-/i.test(trimmed)) {
      passengerName = trimmed.replace(/^NAME-\s*/i, "").trim().toUpperCase();
      continue;
    }

    if (/^TTL NBR OF CPNS-/i.test(trimmed)) {
      const m = trimmed.match(/TTL NBR OF CPNS-\s*(\d+)/i);
      if (m) totalCouponsCount = parseInt(m[1], 10) || 0;
      continue;
    }

    // Section switches
    if (/^CPN DETAILS\b/i.test(trimmed)) {
      inCpnDetails = true;
      inTfcSection = false;
      inFopSection = false;
      inEndorsements = false;
      inCarrierFees = false;
      inFareCalc = false;
      currentCoupon = null;
      continue;
    }

    if (/^TAXES\/FEES\/CARRIER-IMPOSED CHARGES-TFC/i.test(trimmed)) {
      inTfcSection = true;
      inFopSection = false;
      inEndorsements = false;
      inCpnDetails = false;
      inCarrierFees = false;
      inFareCalc = false;
      continue;
    }

    if (/^FORM OF PAYMENT/i.test(trimmed)) {
      inFopSection = true;
      inTfcSection = false;
      inEndorsements = false;
      inCpnDetails = false;
      inCarrierFees = false;
      inFareCalc = false;
      continue;
    }

    if (/^ENDORSEMENTS\/RESTRICTIONS-/i.test(trimmed)) {
      inEndorsements = true;
      inFopSection = false;
      inTfcSection = false;
      inCpnDetails = false;
      inCarrierFees = false;
      inFareCalc = false;
      const tail = trimmed.replace(/^ENDORSEMENTS\/RESTRICTIONS-\s*/i, "").trim();
      if (tail) endorsementsLines.push(tail);
      continue;
    }

    if (/^TOUR CODE-/i.test(trimmed)) {
      inEndorsements = false;
      tourCode = trimmed.replace(/^TOUR CODE-\s*/i, "").trim();
      continue;
    }

    if (/^REMARKS-/i.test(trimmed)) {
      inEndorsements = false;
      continue;
    }

    if (/^CARRIER-IMPOSED FEES/i.test(trimmed)) {
      inCarrierFees = true;
      inCpnDetails = false;
      inTfcSection = false;
      inFopSection = false;
      inEndorsements = false;
      inFareCalc = false;
      continue;
    }

    // FARE CALC block (possibly multi-line until FCMI- or BASE FARE)
    if (/^FARE CALC\b/i.test(trimmed)) {
      inFareCalc = true;
      const bodyPart = trimmed.replace(/^FARE CALC\s*/i, "").trim();
      fareCalcLines.push({ rawLen: line.length, trimmed: bodyPart });
      const roeM = trimmed.match(/ROE\s*([\d.]+)/i);
      if (roeM) roe = parseFloat(roeM[1]);
      continue;
    }

    if (inFareCalc) {
      if (/^(FCMI-|BASE FARE)/i.test(trimmed)) {
        inFareCalc = false;
      } else {
        fareCalcLines.push({ rawLen: line.length, trimmed });
        const roeM = trimmed.match(/ROE\s*([\d.]+)/i);
        if (roeM) roe = parseFloat(roeM[1]);
        continue;
      }
    }

    if (/^FCMI-/i.test(trimmed)) {
      const m1 = trimmed.match(/FCMI-([A-Z0-9]+)/i);
      if (m1) fcmi = m1[1].toUpperCase();
      const m2 = trimmed.match(/TICKETED PSGR TYPE-([A-Z0-9]+)/i);
      if (m2) ticketedPsgrType = m2[1].toUpperCase();
      const m3 = trimmed.match(/PRICED PSGR TYPE-([A-Z0-9]+)/i);
      if (m3) pricedPsgrType = m3[1].toUpperCase();
      const m4 = trimmed.match(/FCPI-([A-Z0-9]+)/i);
      if (m4) fcpi = m4[1].toUpperCase();
      continue;
    }

    // Monetary summary lines
    if (/^BASE FARE\b/i.test(trimmed)) {
      baseFare = parseMonetaryLineValue(trimmed.replace(/^BASE FARE\s*/i, ""));
      continue;
    }
    if (/^EQUIV PAID\b/i.test(trimmed)) {
      equivPaid = parseMonetaryLineValue(trimmed.replace(/^EQUIV PAID\s*/i, ""));
      continue;
    }
    if (/^TFC TOTAL\b/i.test(trimmed)) {
      const xtIdx = trimmed.toUpperCase().indexOf("XT TTL");
      if (xtIdx >= 0) {
        tfcTotal = parseMonetaryLineValue(
          trimmed.slice(0, xtIdx).replace(/^TFC TOTAL\s*/i, "")
        );
        xtTotal = parseMonetaryLineValue(
          trimmed.slice(xtIdx).replace(/^XT TTL\s*/i, "")
        );
      } else {
        tfcTotal = parseMonetaryLineValue(trimmed.replace(/^TFC TOTAL\s*/i, ""));
      }
      continue;
    }
    if (/^TICKET TOTAL\b/i.test(trimmed)) {
      ticketTotal = parseMonetaryLineValue(
        trimmed.replace(/^TICKET TOTAL\s*/i, "")
      );
      if (ticketTotal?.isAddCollect) isExchange = true;
      continue;
    }
    if (/^FEE TOTAL\b/i.test(trimmed)) {
      const parsedFee = parseMonetaryLineValue(
        trimmed.replace(/^FEE TOTAL\s*/i, "")
      );
      if (parsedFee) feeTotal = parsedFee;
      continue;
    }
    if (/^GRAND TOTAL\b/i.test(trimmed)) {
      grandTotal = parseMonetaryLineValue(
        trimmed.replace(/^GRAND TOTAL\s*/i, "")
      );
      continue;
    }

    // Itemized taxes inside TFC section
    if (inTfcSection) {
      const taxRegex = /(PD\s+)?([A-Z]{3})\s+([\d.,]+)\s+([A-Z0-9]{2,3})\b/gi;
      let match: RegExpExecArray | null;
      while ((match = taxRegex.exec(trimmed)) !== null) {
        const isPaidPreviously = Boolean(match[1]);
        const currency = match[2].toUpperCase();
        const rawAmount = match[3];
        const amount = parseFloat(rawAmount.replace(/,/g, ""));
        const code = match[4].toUpperCase();
        if (!Number.isFinite(amount)) continue;
        taxes.push({
          code,
          currency,
          amount,
          rawAmount,
          isPaidPreviously,
          category: classifyVcrTaxCode(code),
        });
      }
      continue;
    }

    // Form of Payment & Exchange details
    if (inFopSection) {
      if (/^ORIG TICKET NBR-/i.test(trimmed)) {
        isExchange = true;
        const origM = trimmed.match(/ORIG TICKET NBR-\s*([A-Z0-9]+)/i);
        if (origM) origTicketNumber = normalizeTicketNumber(origM[1]);
        const dtM = trimmed.match(/DATE\/PLACE OF ISSUE-\s*([^\s]+)/i);
        if (dtM) origIssueDatePlace = dtM[1].toUpperCase();
        continue;
      }
      if (/^ORIG IATA NBR-/i.test(trimmed)) {
        origIataNumber = trimmed.replace(/^ORIG IATA NBR-\s*/i, "").trim();
        continue;
      }
      if (/^EXCH-/i.test(trimmed)) {
        isExchange = true;
        continue;
      }
      if (/^ADD COLLECT AMOUNT-/i.test(trimmed)) {
        isExchange = true;
        const numM = trimmed.match(/([\d.,]+)/);
        if (numM) addCollectAmount = parseFloat(numM[1].replace(/,/g, ""));
        continue;
      }
      const fopM = trimmed.match(
        /^(FOP|A\/C|ORIGINAL FOP|EXCHANGE FOP)-\s*([A-Z0-9/]+)(?:\s+([A-Z]{3})\s+([\d.,]+))?/i
      );
      if (fopM) {
        const prefix = fopM[1].toUpperCase();
        const kind: TicketVcrFopEntry["kind"] = prefix.startsWith("A/C")
          ? "A/C"
          : prefix.startsWith("ORIGINAL")
          ? "ORIGINAL"
          : prefix.startsWith("EXCHANGE")
          ? "EXCHANGE"
          : "FOP";
        if (kind === "A/C" || kind === "EXCHANGE") isExchange = true;
        const currency = fopM[3]?.toUpperCase();
        const amount = fopM[4] ? parseFloat(fopM[4].replace(/,/g, "")) : undefined;
        fopEntries.push({
          kind,
          method: fopM[2].toUpperCase(),
          currency,
          amount: Number.isFinite(amount as number) ? amount : undefined,
          raw: trimmed,
        });
      }
      continue;
    }

    if (inEndorsements) {
      endorsementsLines.push(trimmed);
      continue;
    }

    if (inCarrierFees) {
      if (/^CHGFEE\b/i.test(trimmed)) {
        changeFeeInfo = trimmed.replace(/\s+/g, " ").trim();
      }
      continue;
    }

    // Coupon table header or CPN X OF Y marker
    if (/^CPN\s+A\/L\s+FLT\b/i.test(trimmed) || /^CPN\s+\d+\s+OF\s+\d+/i.test(trimmed)) {
      continue;
    }

    // Coupon line: " 1X KP  11     J  15NOV26  ABJLFW  1015A OK     2PC    USED"
    const cpnMatch = trimmed.match(
      /^(\d{1,2})([XO])?\s+([A-Z0-9]{2})\s+(\d{1,4}|OPEN)\s+([A-Z]{1,2})\s+(\d{2}[A-Z]{3}\d{0,4}|OPEN)\s+([A-Z]{6})\s+(\S+)\s+(\S+)\s+(\S+)\s+([A-Z]+)\b/i
    );
    if (cpnMatch) {
      const couponNumber = String(parseInt(cpnMatch[1], 10));
      const route = cpnMatch[7].toUpperCase();
      const created: TicketVcrCoupon = {
        couponNumber,
        stopoverCode: cpnMatch[2]?.toUpperCase() || undefined,
        airline: cpnMatch[3].toUpperCase(),
        flightNumber: cpnMatch[4].toUpperCase(),
        bookingClass: cpnMatch[5].toUpperCase(),
        date: cpnMatch[6].toUpperCase(),
        boardPoint: route.slice(0, 3),
        offPoint: route.slice(3, 6),
        route,
        time: cpnMatch[8].toUpperCase(),
        pnrStatus: cpnMatch[9].toUpperCase(),
        baggageAllowance: cpnMatch[10].toUpperCase(),
        status: cpnMatch[11].toUpperCase(),
      };
      currentCoupon = upsertCoupon(created);
      continue;
    }

    // Coupon sub-lines: F/B, FF NBR, NVB/NVA, FLOWN FLT INFO, MARKETED BY, OPERATED BY
    if (currentCoupon) {
      if (/^F\/B-/i.test(trimmed)) {
        currentCoupon.fareBasis = trimmed.replace(/^F\/B-\s*/i, "").trim().toUpperCase();
        continue;
      }
      if (/^FF NBR-/i.test(trimmed)) {
        currentCoupon.ffNumber = trimmed
          .replace(/^FF NBR-\s*/i, "")
          .replace(/\s+/g, " ")
          .trim()
          .toUpperCase();
        continue;
      }
      if (/^NVB-/i.test(trimmed)) {
        const nvbM = trimmed.match(/NVB-([^\s]+)?\s*NVA-([^\s]+)?/i);
        if (nvbM) {
          if (nvbM[1]) currentCoupon.nvb = nvbM[1].toUpperCase();
          if (nvbM[2]) currentCoupon.nva = nvbM[2].toUpperCase();
        }
        continue;
      }
      if (/^FLOWN FLT INFO-/i.test(trimmed)) {
        const origIdx = trimmed.toUpperCase().indexOf("ORIGINATED-");
        if (origIdx >= 0) {
          currentCoupon.flownFlightInfo = trimmed
            .slice(15, origIdx)
            .replace(/\s+/g, " ")
            .trim()
            .toUpperCase();
          currentCoupon.originatedDate = trimmed
            .slice(origIdx + 11)
            .trim()
            .toUpperCase();
        } else {
          currentCoupon.flownFlightInfo = trimmed
            .slice(15)
            .replace(/\s+/g, " ")
            .trim()
            .toUpperCase();
        }
        continue;
      }
      if (/^MARKETED BY\s+/i.test(trimmed)) {
        currentCoupon.marketedBy = trimmed
          .replace(/^MARKETED BY\s+/i, "")
          .replace(/\s+/g, " ")
          .trim()
          .toUpperCase();
        continue;
      }
      if (/^OPERATED BY\s+/i.test(trimmed)) {
        currentCoupon.operatedBy = trimmed
          .replace(/^OPERATED BY\s+/i, "")
          .replace(/\s+/g, " ")
          .trim()
          .toUpperCase();
        continue;
      }
    }
    void inCpnDetails;
  }

  if (!ticketNumber) return null;

  const issuingStation = issuingCity ? issuingCity.slice(0, 3) : undefined;
  const fopPrimary = fopEntries.filter((f) => f.kind === "FOP" || f.kind === "A/C");
  const fopSummary = Array.from(
    new Set((fopPrimary.length > 0 ? fopPrimary : fopEntries).map((f) => f.method))
  ).join(" / ");

  const joinedFareCalc = joinFareCalcLines(fareCalcLines);
  const fareCalcBreakdown = joinedFareCalc
    ? parseFareCalculation(joinedFareCalc, roe)
    : undefined;
  const effectiveRoe = roe ?? fareCalcBreakdown?.roe;

  const detail: TicketVcrDetail = {
    ticketNumber,
    dateOfIssue: dateOfIssue || undefined,
    issuingCity: issuingCity || undefined,
    issuingStation,
    iataNumber: iataNumber || undefined,
    issuingAgent: issuingAgent || undefined,
    pnr: pnr || undefined,
    pnrRaw: pnrRaw || undefined,
    countryCode: countryCode || undefined,
    oac: oac || undefined,
    crs: crs || undefined,
    passengerName: passengerName || "N/D",
    nameRef: nameRef || undefined,
    totalCouponsCount: totalCouponsCount || coupons.length,
    coupons,
    fareCalc: joinedFareCalc || undefined,
    fareCalcBreakdown,
    roe: effectiveRoe,
    fcmi: fcmi || undefined,
    fcpi: fcpi || undefined,
    ticketedPsgrType: ticketedPsgrType || undefined,
    pricedPsgrType: pricedPsgrType || undefined,
    baseFare,
    equivPaid,
    tfcTotal,
    xtTotal,
    ticketTotal,
    feeTotal,
    grandTotal,
    taxes,
    fopEntries,
    fopSummary: fopSummary || "—",
    isExchange,
    origTicketNumber: origTicketNumber || undefined,
    origIssueDatePlace: origIssueDatePlace || undefined,
    origIataNumber: origIataNumber || undefined,
    addCollectAmount,
    changeFeeInfo: changeFeeInfo || undefined,
    endorsementsRestrictions:
      endorsementsLines.join(" ").replace(/\s+/g, " ").trim() || undefined,
    tourCode: tourCode || undefined,
    wincmd: generateVcrWincmdCommand(ticketNumber),
    updatedAt: new Date().toISOString(),
  };

  detail.issuingChannel = classifyTicketChannel(detail);
  return detail;
}

export interface VcrParseResult {
  tickets: TicketVcrDetail[];
  blocksCount: number;
  usedCouponsCount: number;
  exchangesCount: number;
}

export function parseVcrOutputFile(content: string): VcrParseResult {
  const normalized = (content || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rawChunks = normalized.split("\f");

  const blocks: string[][] = [];
  for (const chunk of rawChunks) {
    const lines = chunk.split("\n");
    let current: string[] = [];
    for (const line of lines) {
      const trimmed = line.replace(/\u00AB/g, "").trim();
      if (/^VCR\*\d{10,15}\b/i.test(trimmed)) {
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

  const byTicket = new Map<string, TicketVcrDetail>();
  let blocksCount = 0;

  for (const block of blocks) {
    const parsed = parseSingleVcrBlock(block);
    if (!parsed) continue;
    blocksCount++;
    byTicket.set(parsed.ticketNumber, parsed);
  }

  const tickets = Array.from(byTicket.values()).sort((a, b) =>
    a.ticketNumber.localeCompare(b.ticketNumber)
  );
  let usedCouponsCount = 0;
  let exchangesCount = 0;
  for (const t of tickets) {
    if (t.isExchange) exchangesCount++;
    usedCouponsCount += t.coupons.filter(
      (c) => (c.status || "").toUpperCase() === "USED"
    ).length;
  }

  return {
    tickets,
    blocksCount,
    usedCouponsCount,
    exchangesCount,
  };
}

export function loadStoredTicketDetails(): Record<string, TicketVcrDetail> {
  if (typeof window === "undefined") return {};
  try {
    const raw = idbGetItem(TICKET_VCR_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, TicketVcrDetail>;
    }
    return {};
  } catch {
    return {};
  }
}

export function saveStoredTicketDetails(
  map: Record<string, TicketVcrDetail>
): void {
  if (typeof window === "undefined") return;
  try {
    idbSetItem(TICKET_VCR_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent("kp-ticket-details-updated"));
  } catch {
    // Ignore storage quota overflow gracefully
  }
}

export function upsertTicketDetails(
  prev: Record<string, TicketVcrDetail>,
  incoming: TicketVcrDetail[]
): Record<string, TicketVcrDetail> {
  const next = { ...prev };
  for (const t of incoming) {
    const key = normalizeTicketNumber(t.ticketNumber);
    if (!key) continue;
    next[key] = { ...t, ticketNumber: key };
  }
  return next;
}

export function clearStoredTicketDetails(): void {
  if (typeof window === "undefined") return;
  try {
    idbRemoveItem(TICKET_VCR_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent("kp-ticket-details-updated"));
  } catch {
    // Ignore
  }
}

// ---------- IndexedDB TktDocuments Default Fallback & Enrichment ----------

function parseTktDocNum(raw?: string): number | undefined {
  const clean = (raw || "").trim();
  if (!clean) return undefined;
  const num = parseFloat(clean.replace(/,/g, ""));
  return Number.isFinite(num) ? num : undefined;
}

function makeTktDocMonetaryValue(
  currency?: string,
  amountStr?: string
): TicketVcrMonetaryValue | undefined {
  const cur = (currency || "").trim().toUpperCase();
  const rawAmt = (amountStr || "").trim();
  const num = parseTktDocNum(rawAmt);
  if (num === undefined) return undefined;
  if (!cur && num === 0) return undefined;
  return {
    currency: cur || "XOF",
    amount: num,
    rawAmount: rawAmt,
  };
}

function pickBestTicketMonetary(
  candidates: Array<TicketVcrMonetaryValue | undefined>
): TicketVcrMonetaryValue | undefined {
  let firstDefined: TicketVcrMonetaryValue | undefined;
  for (const cand of candidates) {
    if (!cand) continue;
    if (!firstDefined) firstDefined = cand;
    if (cand.amount > 0) return cand;
  }
  return firstDefined;
}

function buildCouponsFromTktDocument(
  doc: TktDocumentRow,
  fareCalcBreakdown: FareCalcBreakdown | undefined,
  dateOfIssue: string | undefined,
  docLevelStatus: string,
  legs: TicketMatchedLeg[]
): TicketVcrCoupon[] {
  const carrierFallback =
    (doc.validating_vendor_code || "").trim().toUpperCase() || "KP";
  const sortedLegs = normalizeChainedJourneySegments(
    [...legs].sort((a, b) => a.dateSortOrder - b.dateSortOrder)
  );
  const legUsedFlags = sortedLegs.map(() => false);
  const isDocTerminalNonFlown =
    docLevelStatus === "VOID" ||
    docLevelStatus === "RFND" ||
    docLevelStatus === "EXCH";

  const parseFlightParts = (label: string, fallbackAirline: string) => {
    const parts = (label || "").trim().split(/\s+/);
    if (parts.length >= 2) {
      return { airline: parts[0].toUpperCase(), flightNumber: parts[1].toUpperCase() };
    }
    return { airline: fallbackAirline, flightNumber: parts[0] || "OPEN" };
  };

  const resolveLegCouponStatus = (leg: TicketMatchedLeg): string => {
    if (isDocTerminalNonFlown) return docLevelStatus;
    const ms = (leg.manifestStatus || "").trim().toUpperCase();
    if (ms) return ms;
    return docLevelStatus === "USED" ? "USED" : "OPEN";
  };

  const flatSectors: Array<{
    origin: string;
    destination: string;
    airline: string;
    isTransitPoint: boolean;
    fareBasis?: string;
  }> = [];
  if (fareCalcBreakdown && fareCalcBreakdown.components.length > 0) {
    for (const comp of fareCalcBreakdown.components) {
      for (const sec of comp.sectors) {
        flatSectors.push({
          origin: sec.origin,
          destination: sec.destination,
          airline: sec.airline || carrierFallback,
          isTransitPoint: sec.isTransitPoint,
          fareBasis: comp.fareBasis,
        });
      }
    }
  }

  const coupons: TicketVcrCoupon[] = [];
  const usedCouponNumbers = new Set<string>();

  if (flatSectors.length > 0) {
    for (let idx = 0; idx < flatSectors.length; idx++) {
      const sec = flatSectors[idx];

      // 1. Exact origin -> destination match (respecting metro codes like DKR/DSS)
      let legIdx = sortedLegs.findIndex(
        (l, i) =>
          !legUsedFlags[i] &&
          sameCityAirport(l.origin, sec.origin) &&
          sameCityAirport(l.destination, sec.destination)
      );
      // 2. Fallback match by boardPoint (handles thru-flight/split-sector legs)
      if (legIdx < 0) {
        legIdx = sortedLegs.findIndex(
          (l, i) => !legUsedFlags[i] && sameCityAirport(l.origin, sec.origin)
        );
      }

      const matchedLeg = legIdx >= 0 ? sortedLegs[legIdx] : undefined;
      if (legIdx >= 0) legUsedFlags[legIdx] = true;

      let cpnNum = matchedLeg?.couponNumber
        ? String(parseInt(matchedLeg.couponNumber.replace(/^C/i, ""), 10) || idx + 1)
        : String(idx + 1);
      while (usedCouponNumbers.has(cpnNum)) {
        cpnNum = String(parseInt(cpnNum, 10) + 1);
      }
      usedCouponNumbers.add(cpnNum);

      const flt = matchedLeg
        ? parseFlightParts(matchedLeg.flightLabel, sec.airline)
        : { airline: sec.airline || carrierFallback, flightNumber: "OPEN" };

      coupons.push({
        couponNumber: cpnNum,
        stopoverCode: sec.isTransitPoint ? "X" : undefined,
        airline: flt.airline,
        flightNumber: flt.flightNumber,
        bookingClass:
          matchedLeg?.bookingClass ||
          (sec.fareBasis ? sec.fareBasis.slice(0, 1) : "Y"),
        date: matchedLeg?.date || dateOfIssue || "OPEN",
        boardPoint: sec.origin,
        offPoint: sec.destination,
        route: `${sec.origin}${sec.destination}`,
        time: "",
        pnrStatus: "OK",
        baggageAllowance: "",
        status: matchedLeg ? resolveLegCouponStatus(matchedLeg) : docLevelStatus,
        fareBasis: sec.fareBasis,
      });
    }
    return coupons;
  }

  // Fallback when FARE CALC could not be parsed: synthesize coupons from manifest legs
  if (sortedLegs.length > 0) {
    sortedLegs.forEach((leg, idx) => {
      let cpnNum = leg.couponNumber
        ? String(parseInt(leg.couponNumber.replace(/^C/i, ""), 10) || idx + 1)
        : String(idx + 1);
      while (usedCouponNumbers.has(cpnNum)) {
        cpnNum = String(parseInt(cpnNum, 10) + 1);
      }
      usedCouponNumbers.add(cpnNum);

      const flt = parseFlightParts(leg.flightLabel, carrierFallback);
      const board = (leg.origin || "").toUpperCase();
      const off = (leg.destination || "").toUpperCase();
      coupons.push({
        couponNumber: cpnNum,
        airline: flt.airline,
        flightNumber: flt.flightNumber,
        bookingClass: leg.bookingClass || "Y",
        date: leg.date || dateOfIssue || "OPEN",
        boardPoint: board,
        offPoint: off,
        route: `${board}${off}`,
        time: "",
        pnrStatus: "OK",
        baggageAllowance: "",
        status: resolveLegCouponStatus(leg),
      });
    });
    return coupons;
  }

  // Last-resort single coupon when neither FARE CALC nor manifest legs exist
  coupons.push({
    couponNumber: "1",
    airline: carrierFallback,
    flightNumber: "OPEN",
    bookingClass: "Y",
    date: dateOfIssue || "OPEN",
    boardPoint: (doc.oac_city_code || doc.home_city_code || "").toUpperCase(),
    offPoint: "",
    route: (doc.oac_city_code || doc.home_city_code || "").toUpperCase(),
    time: "",
    pnrStatus: "OK",
    baggageAllowance: "",
    status: docLevelStatus,
  });
  return coupons;
}

export function buildTicketVcrDetailFromTktDocument(
  doc: TktDocumentRow,
  hint?: {
    legs?: TicketMatchedLeg[];
    paxNames?: string[];
    pnrs?: string[];
  }
): TicketVcrDetail {
  const ticketNumber = normalizeTicketNumber(doc.primary_doc_nbr);
  const dateOfIssue = formatTktDocDateToSabre(
    doc.doc_issue_date || doc.vcr_create_date || doc.original_issue_date
  );

  const posClean = (doc.point_of_tkt_issuance || "").trim().toUpperCase();
  const oacCityClean = (doc.oac_city_code || "").trim().toUpperCase();
  const issuingStation =
    (
      oacCityClean ||
      doc.home_city_code ||
      doc.owning_city_code ||
      doc.aaa_city_code ||
      doc.original_issue_city ||
      (/^[A-Z]{3}$/.test(posClean) ? posClean : "") ||
      ""
    )
      .trim()
      .toUpperCase() || undefined;
  const oacAcct = (doc.oac_acct_code || "").trim().toUpperCase();
  const issuingCity = issuingStation
    ? `${issuingStation}${oacAcct}`
    : posClean || undefined;
  const iataNumber =
    (
      doc.doc_issue_aaa_iata_nbr ||
      doc.oac_station_nbr ||
      doc.original_iata_nbr ||
      ""
    ).trim() || undefined;
  const agentSignIn = (doc.agent_sine || "").trim().toUpperCase();
  const issuingAgent = formatCompositeAgentId(issuingStation, agentSignIn);

  const pnr =
    (doc.pnr_locator_id || doc.crs_pnr_locator || hint?.pnrs?.[0] || "")
      .trim()
      .toUpperCase() || undefined;
  const purgeFmt = formatTktDocDateToSabre(doc.pnr_purge_date);
  const pnrRaw = pnr
    ? purgeFmt
      ? `${pnr}/${purgeFmt}`
      : pnr
    : purgeFmt
    ? `PURGED/${purgeFmt}`
    : undefined;

  const oacParts = [
    doc.oac_default_partition_code,
    doc.oac_city_code,
    doc.oac_acct_code,
    doc.oac_station_nbr,
  ]
    .map((s) => (s || "").trim().toUpperCase())
    .filter(Boolean);
  const oac = oacParts.join(" ") || undefined;

  const crsParts = [doc.source_system_id, doc.point_of_tkt_issuance]
    .map((s) => (s || "").trim().toUpperCase())
    .filter(Boolean);
  const crs = crsParts.join(" ") || undefined;

  const passengerName =
    (doc.customer_full_name || "").trim().toUpperCase() ||
    (hint?.paxNames?.[0] || "").trim().toUpperCase() ||
    "N/D";

  const roe =
    parseTktDocNum(doc.curr_conver_rate) ||
    parseTktDocNum(doc.bank_sell_rate) ||
    parseTktDocNum(doc.bank_buy_rate) ||
    parseTktDocNum(doc.intl_clear_house_rate);
  const rawFareCalc = (doc.fare_calc || "").trim();
  const fareCalcBreakdown = rawFareCalc
    ? parseFareCalculation(rawFareCalc, roe)
    : undefined;
  const effectiveRoe = roe ?? fareCalcBreakdown?.roe;

  const ownerCurr = (doc.owner_curr_code || "").trim().toUpperCase();
  const baseCurr = (doc.base_fare_curr_code || "").trim().toUpperCase();
  const equivCurr = (doc.equiv_base_fare_curr_code || "").trim().toUpperCase();
  const totalCurr = (
    doc.total_fare_curr_code ||
    equivCurr ||
    baseCurr ||
    ownerCurr ||
    "XOF"
  )
    .trim()
    .toUpperCase();

  const baseFare = pickBestTicketMonetary([
    makeTktDocMonetaryValue(baseCurr || totalCurr, doc.base_fare_amt),
    ownerCurr ? makeTktDocMonetaryValue(ownerCurr, doc.base_fare_owner_amt) : undefined,
    makeTktDocMonetaryValue("USD", doc.base_fare_amt_usd),
  ]);

  const equivPaid = pickBestTicketMonetary([
    makeTktDocMonetaryValue(equivCurr || totalCurr, doc.equiv_base_fare_amt),
    ownerCurr && ownerCurr !== baseFare?.currency
      ? makeTktDocMonetaryValue(ownerCurr, doc.base_fare_owner_amt)
      : undefined,
  ]);

  const ticketTotal = pickBestTicketMonetary([
    makeTktDocMonetaryValue(totalCurr, doc.total_doc_amt),
    ownerCurr ? makeTktDocMonetaryValue(ownerCurr, doc.total_doc_owner_amt) : undefined,
    makeTktDocMonetaryValue("USD", doc.total_doc_amt_usd),
  ]);
  const grandTotal = ticketTotal;

  // FOP entries
  const fopEntries: TicketVcrFopEntry[] = [];
  const pushFopTokens = (rawStr: string | undefined, kind: TicketVcrFopEntry["kind"]) => {
    const clean = (rawStr || "").trim().toUpperCase();
    if (!clean) return;
    const parts = clean
      .split(/[\/,;]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    for (const p of parts) {
      const tokens = p.split(/\s+/).filter(Boolean);
      const method = tokens[0] || p;
      let currency: string | undefined;
      let amount: number | undefined;
      for (const tk of tokens.slice(1)) {
        if (/^[A-Z]{3}$/.test(tk) && !currency) currency = tk;
        else if (/^[\d.,]+$/.test(tk)) {
          const v = parseTktDocNum(tk);
          if (v !== undefined) amount = v;
        }
      }
      fopEntries.push({
        kind,
        method,
        currency,
        amount,
        raw: p,
      });
    }
  };
  pushFopTokens(doc.original_fop, "FOP");
  if ((doc.exchg_fop || "").trim()) {
    pushFopTokens(doc.exchg_fop, "EXCHANGE");
  }
  const fopPrimary = fopEntries.filter((f) => f.kind === "FOP" || f.kind === "A/C");
  const fopSummary =
    Array.from(
      new Set((fopPrimary.length > 0 ? fopPrimary : fopEntries).map((f) => f.method))
    ).join(" / ") || "—";

  // Fees & exchange details
  const addCollectNum = parseTktDocNum(doc.add_collect_amt);
  const addCollectAmount =
    addCollectNum !== undefined && addCollectNum > 0 ? addCollectNum : undefined;
  const origTicketNumber = normalizeTicketNumber(doc.original_tkt_nbr) || undefined;
  const origIssueDateFmt = formatTktDocDateToSabre(doc.original_issue_date);
  const origIssueCityClean = (doc.original_issue_city || "").trim().toUpperCase();
  const origIssueDatePlace =
    [origIssueDateFmt, origIssueCityClean].filter(Boolean).join("/") || undefined;
  const origIataNumber = (doc.original_iata_nbr || "").trim() || undefined;
  const exchgChangeFeeNum = parseTktDocNum(doc.exchg_change_fee_amt);
  const changeFeeInfo =
    exchgChangeFeeNum && exchgChangeFeeNum > 0
      ? `CHGFEE ${(doc.exchg_change_fee_curr_code || totalCurr).toUpperCase()} ${doc.exchg_change_fee_amt.trim()}`
      : undefined;

  const docStatusUpper = (doc.doc_status_code || "").trim().toUpperCase();
  const isExchange = Boolean(
    (origTicketNumber && origTicketNumber.length >= 10) ||
      (addCollectAmount && addCollectAmount > 0) ||
      (exchgChangeFeeNum && exchgChangeFeeNum > 0) ||
      (doc.exchg_fop || "").trim() ||
      (doc.addl_exchg_tkt_data || "").trim() ||
      docStatusUpper === "E" ||
      docStatusUpper === "EXCH"
  );

  // Sum carrier / other / OB fees in ticketTotal currency when available
  let sameCurrFees = 0;
  let primaryFeeCurrency = "";
  const feePairs: Array<[string | undefined, string | undefined]> = [
    [doc.exchg_change_fee_curr_code, doc.exchg_change_fee_amt],
    [doc.other_fee_curr_code, doc.other_fee_amt],
    [doc.ob_fee_total_curr_code, doc.ob_fee_total],
    [doc.non_ref_fee_curr_code, doc.non_ref_fee_amt],
    [doc.pta_svc_charge_curr_code, doc.pta_svc_charge_amt],
  ];
  for (const [fCurrRaw, fAmtRaw] of feePairs) {
    const val = parseTktDocNum(fAmtRaw);
    if (!val || val <= 0) continue;
    const fCurr = (fCurrRaw || totalCurr).trim().toUpperCase();
    if (!primaryFeeCurrency) primaryFeeCurrency = fCurr;
    if (fCurr === (ticketTotal?.currency || totalCurr)) {
      sameCurrFees += val;
    } else if (ticketTotal) {
      const conv = convertAmountBetweenCurrencies(
        val,
        fCurr,
        ticketTotal.currency,
        DEFAULT_XOF_RATES
      );
      if (conv !== null) sameCurrFees += conv;
    }
  }
  const feeTotal =
    sameCurrFees > 0
      ? {
          currency: ticketTotal?.currency || primaryFeeCurrency || totalCurr,
          amount: Number(sameCurrFees.toFixed(2)),
          rawAmount: String(Number(sameCurrFees.toFixed(2))),
        }
      : undefined;

  // Synthesize aggregate TFC tax bucket when TotalDocAmt > BaseFare (and not itemized by PTRVCR*)
  const taxes: TicketVcrTaxItem[] = [];
  let tfcTotal: TicketVcrMonetaryValue | undefined;
  if (ticketTotal && ticketTotal.amount > 0) {
    const baseSource =
      equivPaid && equivPaid.amount > 0
        ? equivPaid
        : baseFare && baseFare.amount > 0
        ? baseFare
        : undefined;
    let baseInTotalCurr: number | null = null;
    if (baseSource) {
      if (baseSource.currency === ticketTotal.currency) {
        baseInTotalCurr = baseSource.amount;
      } else {
        baseInTotalCurr = convertAmountBetweenCurrencies(
          baseSource.amount,
          baseSource.currency,
          ticketTotal.currency,
          DEFAULT_XOF_RATES
        );
      }
    }
    if (baseInTotalCurr !== null && baseInTotalCurr >= 0) {
      const gap = Number(
        (ticketTotal.amount - baseInTotalCurr - sameCurrFees).toFixed(2)
      );
      if (gap > 0.01) {
        tfcTotal = {
          currency: ticketTotal.currency,
          amount: gap,
          rawAmount: String(gap),
        };
        taxes.push({
          code: "TFC",
          currency: ticketTotal.currency,
          amount: gap,
          rawAmount: String(gap),
          isPaidPreviously: false,
          category: "PAYABLE_TAX",
        });
      }
    }
  }

  const docLevelStatus = mapTktDocStatusToCouponStatus(
    doc.doc_status_code,
    doc.consumed_at_issue_ind,
    doc.voucher_refund_ind
  );

  const coupons = buildCouponsFromTktDocument(
    doc,
    fareCalcBreakdown,
    dateOfIssue,
    docLevelStatus,
    hint?.legs || []
  );

  const detail: TicketVcrDetail = {
    ticketNumber,
    dateOfIssue: dateOfIssue || undefined,
    issuingCity,
    issuingStation,
    issuingChannel: oacAcct || undefined,
    iataNumber,
    issuingAgent,
    pnr,
    pnrRaw,
    countryCode: (doc.agent_country_code || "").trim().toUpperCase() || undefined,
    oac,
    crs,
    passengerName,
    totalCouponsCount: coupons.length,
    coupons,
    fareCalc: rawFareCalc || undefined,
    fareCalcBreakdown,
    roe: effectiveRoe,
    fcpi: (doc.fare_calc_type || "").trim().toUpperCase() || undefined,
    ticketedPsgrType: (doc.passenger_type || "").trim().toUpperCase() || undefined,
    pricedPsgrType: (doc.priced_passenger_type || "").trim().toUpperCase() || undefined,
    baseFare,
    equivPaid,
    tfcTotal,
    ticketTotal,
    feeTotal,
    grandTotal,
    taxes,
    fopEntries,
    fopSummary,
    isExchange,
    origTicketNumber,
    origIssueDatePlace,
    origIataNumber,
    addCollectAmount,
    changeFeeInfo,
    endorsementsRestrictions: (doc.restrictions || "").trim() || undefined,
    tourCode: (doc.tour_code || "").trim() || undefined,
    docStatusCode: docStatusUpper || undefined,
    dataSource: "TKTDOCUMENT_DB",
    tktDocument: doc,
    wincmd: generateVcrWincmdCommand(ticketNumber),
    updatedAt: doc.transaction_date_time || doc.vcr_create_date || undefined,
  };

  detail.issuingChannel = classifyTicketChannel(detail);
  return detail;
}

export function mergeTicketVcrDetailWithTktDocument(
  existingDetail: TicketVcrDetail | undefined,
  doc: TktDocumentRow | undefined,
  hint?: {
    legs?: TicketMatchedLeg[];
    paxNames?: string[];
    pnrs?: string[];
  }
): TicketVcrDetail | undefined {
  if (!doc) return existingDetail;
  const fromDoc = buildTicketVcrDetailFromTktDocument(doc, hint);
  if (!existingDetail) return fromDoc;

  const pickMon = (
    primary?: TicketVcrMonetaryValue,
    fallback?: TicketVcrMonetaryValue
  ) => {
    if (primary && primary.amount > 0) return primary;
    if (fallback && fallback.amount > 0) return fallback;
    return primary || fallback;
  };

  const mergedCity = existingDetail.issuingCity || fromDoc.issuingCity;
  const mergedStation =
    existingDetail.issuingStation ||
    (mergedCity ? mergedCity.slice(0, 3) : undefined) ||
    fromDoc.issuingStation;

  const merged: TicketVcrDetail = {
    ...existingDetail,
    ticketNumber: existingDetail.ticketNumber || fromDoc.ticketNumber,
    dateOfIssue: existingDetail.dateOfIssue || fromDoc.dateOfIssue,
    issuingCity: mergedCity,
    issuingStation: mergedStation,
    iataNumber: existingDetail.iataNumber || fromDoc.iataNumber,
    issuingAgent:
      existingDetail.issuingAgent && existingDetail.issuingAgent !== "—"
        ? existingDetail.issuingAgent
        : fromDoc.issuingAgent,
    pnr: existingDetail.pnr || fromDoc.pnr,
    pnrRaw: existingDetail.pnrRaw || fromDoc.pnrRaw,
    countryCode: existingDetail.countryCode || fromDoc.countryCode,
    oac: existingDetail.oac || fromDoc.oac,
    crs: existingDetail.crs || fromDoc.crs,
    passengerName:
      existingDetail.passengerName && existingDetail.passengerName !== "N/D"
        ? existingDetail.passengerName
        : fromDoc.passengerName,
    totalCouponsCount:
      existingDetail.totalCouponsCount || fromDoc.totalCouponsCount,
    coupons:
      existingDetail.coupons && existingDetail.coupons.length > 0
        ? existingDetail.coupons
        : fromDoc.coupons,
    fareCalc: existingDetail.fareCalc || fromDoc.fareCalc,
    fareCalcBreakdown:
      existingDetail.fareCalcBreakdown || fromDoc.fareCalcBreakdown,
    roe: existingDetail.roe ?? fromDoc.roe,
    fcpi: existingDetail.fcpi || fromDoc.fcpi,
    ticketedPsgrType:
      existingDetail.ticketedPsgrType || fromDoc.ticketedPsgrType,
    pricedPsgrType: existingDetail.pricedPsgrType || fromDoc.pricedPsgrType,
    baseFare: pickMon(existingDetail.baseFare, fromDoc.baseFare),
    equivPaid: pickMon(existingDetail.equivPaid, fromDoc.equivPaid),
    tfcTotal:
      existingDetail.taxes.length > 0
        ? existingDetail.tfcTotal
        : pickMon(existingDetail.tfcTotal, fromDoc.tfcTotal),
    ticketTotal: pickMon(existingDetail.ticketTotal, fromDoc.ticketTotal),
    feeTotal: pickMon(existingDetail.feeTotal, fromDoc.feeTotal),
    grandTotal: pickMon(existingDetail.grandTotal, fromDoc.grandTotal),
    taxes:
      existingDetail.taxes && existingDetail.taxes.length > 0
        ? existingDetail.taxes
        : fromDoc.taxes,
    fopEntries:
      existingDetail.fopEntries && existingDetail.fopEntries.length > 0
        ? existingDetail.fopEntries
        : fromDoc.fopEntries,
    fopSummary:
      existingDetail.fopSummary && existingDetail.fopSummary !== "—"
        ? existingDetail.fopSummary
        : fromDoc.fopSummary,
    isExchange: existingDetail.isExchange || fromDoc.isExchange,
    origTicketNumber:
      existingDetail.origTicketNumber || fromDoc.origTicketNumber,
    origIssueDatePlace:
      existingDetail.origIssueDatePlace || fromDoc.origIssueDatePlace,
    origIataNumber: existingDetail.origIataNumber || fromDoc.origIataNumber,
    addCollectAmount:
      existingDetail.addCollectAmount ?? fromDoc.addCollectAmount,
    changeFeeInfo: existingDetail.changeFeeInfo || fromDoc.changeFeeInfo,
    endorsementsRestrictions:
      existingDetail.endorsementsRestrictions ||
      fromDoc.endorsementsRestrictions,
    tourCode: existingDetail.tourCode || fromDoc.tourCode,
    docStatusCode: existingDetail.docStatusCode || fromDoc.docStatusCode,
    dataSource: "MANUAL_VCR+TKTDOCUMENT",
    tktDocument: doc,
    wincmd: existingDetail.wincmd || fromDoc.wincmd,
    updatedAt: existingDetail.updatedAt || fromDoc.updatedAt,
  };

  merged.issuingChannel =
    existingDetail.issuingChannel || classifyTicketChannel(merged);
  return merged;
}

export function collectUniqueTicketNumbersFromFlights(
  flights: ManifestFlight[],
  existingMap?: Record<string, TicketVcrDetail>
): string[] {
  const nums = new Set<string>();
  const addNum = (raw?: string) => {
    const clean = normalizeTicketNumber(raw);
    if (clean && clean.length >= 10) nums.add(clean);
  };
  for (const fl of flights) {
    for (const pax of fl.passengers) {
      addNum(pax.ticket?.ticketNumber || pax.ticket?.paperTicketNumber);
      addNum(pax.infant?.ticket?.ticketNumber);
    }
  }
  if (existingMap) {
    for (const key of Object.keys(existingMap)) {
      addNum(key);
    }
  }
  return Array.from(nums);
}

export function enrichTicketDetailsMapWithTktDocuments(
  baseMap: Record<string, TicketVcrDetail>,
  tktDocsMap: Map<string, TktDocumentRow>,
  manifestFlights: ManifestFlight[] = []
): Record<string, TicketVcrDetail> {
  if (tktDocsMap.size === 0) return baseMap;

  const hintsByTicket = new Map<
    string,
    { legs: TicketMatchedLeg[]; paxNames: string[]; pnrs: string[] }
  >();

  for (const fl of manifestFlights) {
    const dateNorm = normalizeDcsFlightDate(fl.date);
    const dateSortOrder = getDcsFlightDateSortOrder(fl.date, fl.extractedYear);
    const flightLabel = `${fl.airline} ${fl.flightNumber}`;

    for (const pax of fl.passengers) {
      const registerHint = (
        tktRaw: string | undefined,
        paxDisplay: string,
        couponNumber?: string
      ) => {
        const clean = normalizeTicketNumber(tktRaw);
        if (!clean || clean.length < 10) return;
        let h = hintsByTicket.get(clean);
        if (!h) {
          h = { legs: [], paxNames: [], pnrs: [] };
          hintsByTicket.set(clean, h);
        }
        if (paxDisplay && !h.paxNames.includes(paxDisplay)) {
          h.paxNames.push(paxDisplay);
        }
        const pnrClean = (pax.pnr || "").trim().toUpperCase();
        if (pnrClean && !h.pnrs.includes(pnrClean)) {
          h.pnrs.push(pnrClean);
        }
        h.legs.push({
          flightId: fl.id,
          flightLabel,
          date: dateNorm,
          dateSortOrder,
          origin: fl.origin,
          destination: pax.destination || fl.primaryDestination,
          bookingClass: pax.ticket?.bookingClass || pax.bookingClass,
          cabinClass: pax.cabinClass,
          manifestStatus: pax.ticket?.status,
          couponNumber,
          paxName: paxDisplay,
          pnr: pax.pnr,
        });
      };

      const primaryTkt =
        pax.ticket?.ticketNumber || pax.ticket?.paperTicketNumber;
      if (primaryTkt) {
        registerHint(
          primaryTkt,
          pax.fullNameDisplay,
          pax.ticket?.couponNumber
        );
      }
      if (pax.infant?.ticket?.ticketNumber) {
        registerHint(
          pax.infant.ticket.ticketNumber,
          `${pax.infant.fullNameDisplay} (INF)`,
          pax.infant.ticket.couponNumber
        );
      }
    }
  }

  const next: Record<string, TicketVcrDetail> = { ...baseMap };

  for (const [key, rawDetail] of Object.entries(baseMap)) {
    const clean = normalizePrimaryDocNbr(key) || normalizeTicketNumber(key);
    const tktDoc = tktDocsMap.get(clean) || tktDocsMap.get(key);
    if (!tktDoc) continue;
    const merged = mergeTicketVcrDetailWithTktDocument(
      rawDetail,
      tktDoc,
      hintsByTicket.get(clean)
    );
    if (merged) {
      next[clean] = merged;
    }
  }

  for (const [tktKey, tktDoc] of tktDocsMap.entries()) {
    const clean = normalizePrimaryDocNbr(tktKey) || normalizeTicketNumber(tktKey);
    if (!clean) continue;
    const merged = mergeTicketVcrDetailWithTktDocument(
      next[clean],
      tktDoc,
      hintsByTicket.get(clean)
    );
    if (merged) {
      next[clean] = merged;
    }
  }

  return next;
}

// ---------- Airline Revenue & Tax Analytics Engine ----------

export interface ScopedFlightRef {
  flight: ManifestFlight;
  dateNorm: string;
  dateIso: string;
  dateSortOrder: number;
  flightLabel: string;
}

export interface TicketMatchedLeg {
  flightId: string;
  flightLabel: string;
  date: string;
  dateSortOrder: number;
  origin: string;
  destination: string;
  bookingClass: string;
  cabinClass: "C" | "Y";
  manifestStatus?: string;
  couponNumber?: string;
  paxName: string;
  pnr?: string;
}

export interface TicketRevenueRow {
  id: string;
  ticketNumber: string;
  passengerName: string;
  pnr?: string;
  hasVcrDetail: boolean;
  vcr?: TicketVcrDetail;
  dateOfIssue: string;
  primaryFlightDate: string;
  dateSortOrder: number;
  flightLabel: string;
  origin: string;
  destination: string;
  routeSummary: string;
  cabinClass: "C" | "Y";
  bookingClass: string;
  channel: string;
  issuingStation: string;
  issuingAgent: string;
  isExchange: boolean;
  totalCoupons: number;
  usedCouponsTotal: number;
  inScopeCouponsCount: number;
  usedInScopeCouponsCount: number;
  couponsInScope: TicketVcrCoupon[];
  matchedLegs: TicketMatchedLeg[];
  linkedEmds: EmdDocumentDetail[];
  linkedEmdNumbers: string[];
  // All monetary amounts below are converted into displayCurrency
  prorationMethod: "FARE_CALC_IATA" | "EQUAL_COUPON" | "NONE";
  fareCalcBreakdown?: FareCalcBreakdown;
  couponProrations: Record<string, CouponFareCalcProration>;
  baseFareFull: number;
  basePerSegment: number;
  earnedBaseInScope: number;
  yqFull: number;
  yqPerSegment: number;
  earnedYqInScope: number;
  yrFull: number;
  yrPerSegment: number;
  earnedYrInScope: number;
  payableTaxesFull: number;
  payableTaxesInScope: number;
  newlyCollectedTaxes: number;
  emdUsedRevenue: number;
  grossTicketFaceValue: number;
  totalAirlineRevenueInScope: number; // Base (used) + YQ (used) + EMD (used) + optional YR
  missingConversionCurrencies: string[];
  statusBadge: string;
}

export interface TaxBreakdownRow {
  code: string;
  category: TicketVcrTaxCategory;
  description: string;
  ticketsCount: number;
  totalFullAmount: number;
  proratedInScopeAmount: number;
  newlyCollectedAmount: number;
  paidPreviouslyAmount: number;
}

export interface FlightRevenueBreakdownRow {
  flight: string;
  ticketsCount: number;
  usedSegments: number;
  baseRevenue: number;
  yqRevenue: number;
  yrRevenue: number;
  emdRevenue: number;
  payableTaxes: number;
  totalAirlineRevenue: number;
}

export interface StationRevenueBreakdownRow {
  station: string;
  ticketsCount: number;
  usedSegments: number;
  baseRevenue: number;
  yqRevenue: number;
  emdRevenue: number;
  payableTaxes: number;
  totalAirlineRevenue: number;
}

export interface DailyRevenuePoint {
  dateKey: string;
  sortOrder: number;
  ticketsCount: number;
  usedSegments: number;
  baseRevenue: number;
  yqRevenue: number;
  emdRevenue: number;
  payableTaxes: number;
  totalAirlineRevenue: number;
}

export interface TicketRevenueAnalysis {
  rows: TicketRevenueRow[];
  totalTickets: number;
  vcrLoadedCount: number;
  exchangesCount: number;
  totalSegmentsAllTickets: number;
  totalUsedSegmentsInScope: number;
  couponUtilizationPct: number;
  // Financial Totals (Display Currency)
  earnedBaseRevenue: number;
  earnedYqRevenue: number;
  earnedYrRevenue: number;
  earnedEmdRevenue: number;
  totalAirlineRevenue: number;
  payableTaxesProrated: number;
  payableTaxesFullFace: number;
  payableTaxesNewlyCollected: number;
  grossCollectedVolume: number;
  netAirlineMarginPct: number;
  avgRevenuePerTicket: number;
  avgYieldPerSegment: number;
  linkedUsedEmdsCount: number;
  missingCurrencies: string[];
  taxBreakdownRows: TaxBreakdownRow[];
  flightBreakdown: FlightRevenueBreakdownRow[];
  stationBreakdown: StationRevenueBreakdownRow[];
  dailyEvolution: DailyRevenuePoint[];
  cabinBreakdown: { name: string; value: number; color: string }[];
  channelBreakdown: { name: string; value: number; color: string }[];
  revenueMixPie: { name: string; value: number; color: string }[];
}

function roundForCurrency(amount: number, currency: string): number {
  if (!Number.isFinite(amount)) return 0;
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase())
    ? Math.round(amount)
    : Number(amount.toFixed(2));
}

function normalizeFlightNum(num?: string): string {
  return (num || "").trim().replace(/^0+(?=\d)/, "").toUpperCase();
}

export function analyzeTicketsAndRevenue(params: {
  scopedFlightEntries: ScopedFlightRef[];
  ticketDetailsMap: Record<string, TicketVcrDetail>;
  emdDetailsMap: Record<string, EmdDocumentDetail>;
  targetCurrency: string;
  rates?: Record<string, number>;
  includeYrInCompanyRevenue?: boolean;
  language?: "fr" | "en";
  filterOrigin?: string;
  filterFlight?: string;
  allowedDatesSet?: Set<string> | null;
}): TicketRevenueAnalysis {
  const {
    scopedFlightEntries,
    ticketDetailsMap,
    emdDetailsMap,
    targetCurrency,
    rates = DEFAULT_XOF_RATES,
    includeYrInCompanyRevenue = false,
    language = "fr",
    filterOrigin = "ALL",
    filterFlight = "ALL",
    allowedDatesSet = null,
  } = params;

  const target = (targetCurrency || "XOF").trim().toUpperCase();
  const missingCurrenciesSet = new Set<string>();

  const toTarget = (amount: number, fromCurrency?: string): number => {
    const cur = (fromCurrency || target).trim().toUpperCase();
    if (!Number.isFinite(amount) || amount === 0) return 0;
    const conv = convertAmountBetweenCurrencies(amount, cur, target, rates);
    if (conv === null) {
      if (cur) missingCurrenciesSet.add(cur);
      return 0;
    }
    return conv;
  };

  // 1. Index manifest tickets and EMD linkages across scoped flights
  interface TicketAccumulator {
    ticketNumber: string;
    paxNames: Set<string>;
    pnrs: Set<string>;
    legs: TicketMatchedLeg[];
    emdNumbers: Set<string>;
  }

  const accByTicket = new Map<string, TicketAccumulator>();
  const ensureAcc = (tkt: string): TicketAccumulator => {
    let acc = accByTicket.get(tkt);
    if (!acc) {
      acc = {
        ticketNumber: tkt,
        paxNames: new Set(),
        pnrs: new Set(),
        legs: [],
        emdNumbers: new Set(),
      };
      accByTicket.set(tkt, acc);
    }
    return acc;
  };

  // Pre-index EMDs by linked ticket number
  const emdsByLinkedTicket = new Map<string, EmdDocumentDetail[]>();
  for (const emd of Object.values(emdDetailsMap)) {
    const linked = getEmdLinkedTicketNumber(emd);
    if (!linked) continue;
    const arr = emdsByLinkedTicket.get(linked) || [];
    arr.push(emd);
    emdsByLinkedTicket.set(linked, arr);
  }

  const registerPaxTicket = (
    tktNumRaw: string | undefined,
    pax: ManifestPassenger,
    fe: ScopedFlightRef,
    paxDisplay: string,
    couponOverride?: string
  ) => {
    const tkt = normalizeTicketNumber(tktNumRaw);
    if (!tkt || tkt.length < 10) return;
    const acc = ensureAcc(tkt);
    if (paxDisplay) acc.paxNames.add(paxDisplay);
    if (pax.pnr) acc.pnrs.add(pax.pnr.trim().toUpperCase());
    for (const e of pax.emdNumbers || []) {
      const clean = normalizeEmdNumber(e);
      if (clean) acc.emdNumbers.add(clean);
    }
    for (const a of pax.ancillaries || []) {
      if (a.emdNumber) {
        const clean = normalizeEmdNumber(a.emdNumber);
        if (clean) acc.emdNumbers.add(clean);
      }
    }
    acc.legs.push({
      flightId: fe.flight.id,
      flightLabel: fe.flightLabel,
      date: fe.dateNorm,
      dateSortOrder: fe.dateSortOrder,
      origin: fe.flight.origin,
      destination: pax.destination || fe.flight.primaryDestination,
      bookingClass: pax.ticket?.bookingClass || pax.bookingClass,
      cabinClass: pax.cabinClass,
      manifestStatus: pax.ticket?.status,
      couponNumber: couponOverride || pax.ticket?.couponNumber,
      paxName: paxDisplay,
      pnr: pax.pnr,
    });
  };

  for (const fe of scopedFlightEntries) {
    for (const pax of fe.flight.passengers) {
      const primaryTkt =
        pax.ticket?.ticketNumber || pax.ticket?.paperTicketNumber;
      if (primaryTkt) {
        registerPaxTicket(primaryTkt, pax, fe, pax.fullNameDisplay);
      }
      if (pax.infant?.ticket?.ticketNumber) {
        registerPaxTicket(
          pax.infant.ticket.ticketNumber,
          pax,
          fe,
          `${pax.infant.fullNameDisplay} (INF)`,
          pax.infant.ticket.couponNumber
        );
      }
    }
  }

  // Also include imported VCR* tickets whose USED/flown coupons fall into the active filter scope even if manifest wasn't loaded for one of its segments
  const scopedFlightKeys = new Set(
    scopedFlightEntries.map(
      (fe) => `${fe.dateNorm}|${fe.flight.airline}|${normalizeFlightNum(fe.flight.flightNumber)}`
    )
  );
  const scopedFlightsByDate = new Map<
    string,
    Array<{ airline: string; flightNumber: string }>
  >();
  for (const fe of scopedFlightEntries) {
    const arr = scopedFlightsByDate.get(fe.dateNorm) || [];
    arr.push({
      airline: fe.flight.airline,
      flightNumber: fe.flight.flightNumber,
    });
    scopedFlightsByDate.set(fe.dateNorm, arr);
  }
  const couponMatchesScope = (cpn: TicketVcrCoupon): boolean => {
    const cpnDateMeta = parseDcsDateMeta(cpn.date);
    const cpnDateNorm = cpnDateMeta.dateKey;
    if (allowedDatesSet && allowedDatesSet.size > 0 && !allowedDatesSet.has(cpnDateNorm)) {
      return false;
    }
    if (filterOrigin !== "ALL" && cpn.boardPoint !== filterOrigin) {
      return false;
    }
    if (filterFlight !== "ALL") {
      const fParts = filterFlight.trim().split(/\s+/);
      const fCarrier = fParts.length >= 2 ? fParts[0] : "KP";
      const fNum = fParts.length >= 2 ? fParts[1] : fParts[0];
      if (!areFlightCodesEquivalent(cpn.airline, cpn.flightNumber, fCarrier, fNum)) {
        return false;
      }
    }
    const flightKey = `${cpnDateNorm}|${cpn.airline}|${normalizeFlightNum(cpn.flightNumber)}`;
    if (scopedFlightKeys.size === 0) return true;
    if (scopedFlightKeys.has(flightKey)) return true;
    const sameDateScopedFlights = scopedFlightsByDate.get(cpnDateNorm);
    if (
      sameDateScopedFlights &&
      sameDateScopedFlights.some((sf) =>
        areFlightCodesEquivalent(sf.airline, sf.flightNumber, cpn.airline, cpn.flightNumber)
      )
    ) {
      return true;
    }
    // If ticket is already present in manifest scoped entries, allow coupons matching the selected date filter
    return Boolean(allowedDatesSet && allowedDatesSet.has(cpnDateNorm));
  };

  for (const vcr of Object.values(ticketDetailsMap)) {
    if (accByTicket.has(vcr.ticketNumber)) continue;
    const anyMatch = vcr.coupons.some(
      (c) => (c.status || "").toUpperCase() === "USED" && couponMatchesScope(c)
    );
    if (anyMatch) {
      ensureAcc(vcr.ticketNumber);
    }
  }

  // Aggregators
  const rows: TicketRevenueRow[] = [];
  const taxMap = new Map<
    string,
    {
      code: string;
      category: TicketVcrTaxCategory;
      tickets: Set<string>;
      totalFullAmount: number;
      proratedInScopeAmount: number;
      newlyCollectedAmount: number;
      paidPreviouslyAmount: number;
    }
  >();
  const flightAcc = new Map<string, FlightRevenueBreakdownRow>();
  const stationAcc = new Map<string, StationRevenueBreakdownRow>();
  const dailyAcc = new Map<string, DailyRevenuePoint>();
  let cabinC = 0;
  let cabinY = 0;
  const channelAcc = new Map<string, number>();

  let totalAirlineRevenue = 0;
  let earnedBaseRevenue = 0;
  let earnedYqRevenue = 0;
  let earnedYrRevenue = 0;
  let earnedEmdRevenue = 0;
  let payableTaxesProrated = 0;
  let payableTaxesFullFace = 0;
  let payableTaxesNewlyCollected = 0;
  let grossCollectedVolume = 0;
  let totalSegmentsAllTickets = 0;
  let totalUsedSegmentsInScope = 0;
  let vcrLoadedCount = 0;
  let exchangesCount = 0;
  const countedUsedEmdsGlobal = new Set<string>();

  for (const acc of accByTicket.values()) {
    const tkt = acc.ticketNumber;
    const vcr = ticketDetailsMap[tkt];
    if (vcr) vcrLoadedCount++;
    if (vcr?.isExchange) exchangesCount++;

    const sortedLegs = normalizeChainedJourneySegments(
      [...acc.legs].sort((a, b) => a.dateSortOrder - b.dateSortOrder)
    );

    // Linked EMDs (union from manifest passenger & from EMD issuedInConnectionWith)
    const linkedEmdsMap = new Map<string, EmdDocumentDetail>();
    for (const emdNum of acc.emdNumbers) {
      const det = emdDetailsMap[emdNum];
      if (det) linkedEmdsMap.set(det.emdNumber, det);
    }
    for (const det of emdsByLinkedTicket.get(tkt) || []) {
      linkedEmdsMap.set(det.emdNumber, det);
    }
    const linkedEmds = Array.from(linkedEmdsMap.values());
    const linkedEmdNumbers = Array.from(
      new Set([
        ...acc.emdNumbers,
        ...linkedEmds.map((d) => d.emdNumber),
      ])
    ).sort();

    // Calculate USED EMD revenue linked to this ticket
    let emdUsedRevenue = 0;
    for (const det of linkedEmds) {
      if (!isEmdUsed(det)) continue;
      if (countedUsedEmdsGlobal.has(det.emdNumber)) continue;
      countedUsedEmdsGlobal.add(det.emdNumber);
      const val = convertEmdDetailToCurrency(det, target, rates, "totalValue");
      if (val !== null) {
        emdUsedRevenue += val;
      }
    }

    // Coupon scoping & segment proration
    const allCoupons = vcr?.coupons || [];
    const totalCoupons = Math.max(
      1,
      vcr?.totalCouponsCount || allCoupons.length || Math.max(1, sortedLegs.length)
    );

    const matchedInScopeCoupons: TicketVcrCoupon[] = [];
    if (vcr && allCoupons.length > 0) {
      for (const cpn of allCoupons) {
        const cpnDateNorm = parseDcsDateMeta(cpn.date).dateKey;
        const matchesManifestLeg = sortedLegs.some((l) => {
          if (l.origin !== cpn.boardPoint || l.date !== cpnDateNorm) return false;
          const parts = l.flightLabel.trim().split(/\s+/);
          const legCarrier = parts.length >= 2 ? parts[0] : "KP";
          const legNum = parts.length >= 2 ? parts[1] : parts[0];
          return areFlightCodesEquivalent(
            legCarrier,
            legNum,
            cpn.airline,
            cpn.flightNumber
          );
        });
        if (matchesManifestLeg || couponMatchesScope(cpn)) {
          matchedInScopeCoupons.push(cpn);
        }
      }
    }

    const usedCouponsAll = allCoupons.filter(
      (c) => (c.status || "").toUpperCase() === "USED"
    );
    const usedCouponsInScope = matchedInScopeCoupons.filter(
      (c) => (c.status || "").toUpperCase() === "USED"
    );

    // Fallback: if VCR imported with USED coupons and none matched specific leg string, use legs intersection
    let effectiveUsedCouponsList = usedCouponsInScope;
    if (vcr && effectiveUsedCouponsList.length === 0 && matchedInScopeCoupons.length === 0 && sortedLegs.length > 0) {
      effectiveUsedCouponsList = usedCouponsAll.filter((c) => {
        const dKey = parseDcsDateMeta(c.date).dateKey;
        return sortedLegs.some((l) => l.date === dKey);
      });
    }
    const effectiveUsedInScope = effectiveUsedCouponsList.length;

    const prorationRatio = vcr
      ? Math.min(1, effectiveUsedInScope / totalCoupons)
      : 0;

    // Base Fare converted (respecting EQUIV PAID if present with amount, else BASE FARE; fallback to FARE CALC NUC * ROE)
    const rawBaseMv =
      vcr?.equivPaid && vcr.equivPaid.amount > 0 ? vcr.equivPaid : vcr?.baseFare;
    const fareCalcBreakdown = vcr?.fareCalc
      ? parseFareCalculation(vcr.fareCalc, vcr.roe) || vcr.fareCalcBreakdown
      : undefined;

    let baseFareFull = rawBaseMv
      ? toTarget(rawBaseMv.amount, rawBaseMv.currency)
      : 0;
    if (baseFareFull <= 0 && fareCalcBreakdown && fareCalcBreakdown.localEquivalentFromNuc > 0) {
      baseFareFull = fareCalcBreakdown.localEquivalentFromNuc;
    }

    const couponProrationsMap =
      vcr && fareCalcBreakdown
        ? computeCouponProrationsFromFareCalc(
            fareCalcBreakdown,
            allCoupons,
            baseFareFull
          )
        : null;

    const prorationMethod: "FARE_CALC_IATA" | "EQUAL_COUPON" | "NONE" = !vcr
      ? "NONE"
      : couponProrationsMap
      ? "FARE_CALC_IATA"
      : "EQUAL_COUPON";

    const couponProrations: Record<string, CouponFareCalcProration> = {};
    if (couponProrationsMap) {
      for (const [k, v] of Object.entries(couponProrationsMap)) {
        couponProrations[k] = {
          ...v,
          proratedAmountTarget: roundForCurrency(v.proratedAmountTarget, target),
        };
      }
    }

    const equalBasePerSegment = vcr ? baseFareFull / totalCoupons : 0;
    const earnedBaseInScope = !vcr
      ? 0
      : couponProrationsMap
      ? effectiveUsedCouponsList.reduce(
          (sum, cpn) =>
            sum + (couponProrationsMap[cpn.couponNumber]?.proratedAmountTarget ?? equalBasePerSegment),
          0
        )
      : equalBasePerSegment * effectiveUsedInScope;
    const basePerSegment =
      effectiveUsedInScope > 0
        ? earnedBaseInScope / effectiveUsedInScope
        : equalBasePerSegment;

    // Taxes breakdown from VCR*
    let yqFull = 0;
    let yrFull = 0;
    let payableTaxesFull = 0;
    let newlyCollectedTaxes = 0;

    if (vcr) {
      for (const tx of vcr.taxes) {
        const amtTarget = toTarget(tx.amount, tx.currency);
        if (tx.category === "COMPANY_YQ") {
          yqFull += amtTarget;
        } else if (tx.category === "CARRIER_YR") {
          yrFull += amtTarget;
        } else {
          payableTaxesFull += amtTarget;
        }
        if (!tx.isPaidPreviously) {
          newlyCollectedTaxes += amtTarget;
        }

        const bucket = taxMap.get(tx.code) || {
          code: tx.code,
          category: tx.category,
          tickets: new Set<string>(),
          totalFullAmount: 0,
          proratedInScopeAmount: 0,
          newlyCollectedAmount: 0,
          paidPreviouslyAmount: 0,
        };
        bucket.tickets.add(tkt);
        bucket.totalFullAmount += amtTarget;
        bucket.proratedInScopeAmount += amtTarget * prorationRatio;
        if (tx.isPaidPreviously) bucket.paidPreviouslyAmount += amtTarget;
        else bucket.newlyCollectedAmount += amtTarget;
        taxMap.set(tx.code, bucket);
      }
    }

    const yqPerSegment = vcr ? yqFull / totalCoupons : 0;
    const earnedYqInScope = yqPerSegment * effectiveUsedInScope;
    const yrPerSegment = vcr ? yrFull / totalCoupons : 0;
    const earnedYrInScope = yrPerSegment * effectiveUsedInScope;
    const payableTaxesInScope = payableTaxesFull * prorationRatio;

    const grossFaceMv = vcr?.grandTotal || vcr?.ticketTotal;
    const grossTicketFaceValue = grossFaceMv
      ? toTarget(grossFaceMv.amount, grossFaceMv.currency)
      : baseFareFull + yqFull + yrFull + payableTaxesFull;

    const totalAirlineRevenueInScope =
      earnedBaseInScope +
      earnedYqInScope +
      (includeYrInCompanyRevenue ? earnedYrInScope : 0) +
      emdUsedRevenue;

    totalSegmentsAllTickets += vcr ? totalCoupons : sortedLegs.length;
    totalUsedSegmentsInScope += effectiveUsedInScope;
    earnedBaseRevenue += earnedBaseInScope;
    earnedYqRevenue += earnedYqInScope;
    earnedYrRevenue += earnedYrInScope;
    earnedEmdRevenue += emdUsedRevenue;
    totalAirlineRevenue += totalAirlineRevenueInScope;
    payableTaxesProrated += payableTaxesInScope;
    payableTaxesFullFace += payableTaxesFull;
    payableTaxesNewlyCollected += newlyCollectedTaxes;
    grossCollectedVolume += grossTicketFaceValue + emdUsedRevenue;

    // Metadata resolution
    const primaryLeg = sortedLegs[0];
    const lastLeg = sortedLegs[sortedLegs.length - 1];
    const refCoupon =
      usedCouponsInScope[0] ||
      matchedInScopeCoupons[0] ||
      allCoupons[0];

    const origin =
      primaryLeg?.origin || refCoupon?.boardPoint || vcr?.issuingStation || "";
    const destination =
      lastLeg?.destination ||
      (allCoupons.length > 0 ? allCoupons[allCoupons.length - 1].offPoint : "") ||
      "";

    const segmentsForChain =
      vcr && allCoupons.length > 0
        ? allCoupons.map((c) => ({
            origin: c.boardPoint,
            destination: c.offPoint,
            date: c.date,
            time: c.time,
          }))
        : sortedLegs.map((l) => ({
            origin: l.origin,
            destination: l.destination,
            date: l.date,
          }));
    const cleanChain = buildCleanStationChain(segmentsForChain);
    const routeSummary =
      cleanChain.join(" → ") || `${origin} → ${destination}`;

    const flightLabel =
      sortedLegs.length > 0
        ? Array.from(new Set(sortedLegs.map((l) => l.flightLabel))).join(" / ")
        : refCoupon
        ? `${refCoupon.airline} ${normalizeFlightNum(refCoupon.flightNumber)}`
        : "—";

    const primaryFlightDate =
      primaryLeg?.date ||
      (refCoupon ? parseDcsDateMeta(refCoupon.date).dateKey : "") ||
      (vcr?.dateOfIssue ? parseDcsDateMeta(vcr.dateOfIssue).dateKey : "N/D");

    const dateSortOrder =
      primaryLeg?.dateSortOrder ??
      (refCoupon
        ? parseDcsDateMeta(refCoupon.date).sortOrder
        : parseDcsDateMeta(vcr?.dateOfIssue).sortOrder);

    const bookingClass =
      primaryLeg?.bookingClass || refCoupon?.bookingClass || "Y";
    const cabinClass: "C" | "Y" =
      primaryLeg?.cabinClass ||
      (["C", "J", "D", "Z", "I", "R"].includes(bookingClass) ? "C" : "Y");

    const issuingStation = vcr?.issuingStation || origin || "N/D";
    const issuingAgent = vcr?.issuingAgent || "—";
    const channel = vcr ? classifyTicketChannel(vcr) : "N/D";
    const pnr =
      vcr?.pnr ||
      Array.from(acc.pnrs)[0] ||
      undefined;
    const passengerName =
      vcr?.passengerName || Array.from(acc.paxNames)[0] || "N/D";

    const statusBadge = vcr
      ? effectiveUsedInScope > 0
        ? effectiveUsedInScope === totalCoupons
          ? "USED"
          : `USED (${effectiveUsedInScope}/${totalCoupons})`
        : usedCouponsAll.length > 0
        ? `USED (${usedCouponsAll.length}/${totalCoupons})`
        : allCoupons[0]?.status || "OPEN"
      : primaryLeg?.manifestStatus || "MANIFEST";

    // Cabin / Channel Breakdown
    if (cabinClass === "C") cabinC += totalAirlineRevenueInScope;
    else cabinY += totalAirlineRevenueInScope;
    if (vcr) {
      channelAcc.set(
        channel,
        (channelAcc.get(channel) || 0) + totalAirlineRevenueInScope
      );
    }

    // Per-Flight Revenue Attribution across used coupons (using exact FARE CALC per-coupon proration when available)
    const revCouponsForSplit =
      usedCouponsInScope.length > 0
        ? usedCouponsInScope
        : effectiveUsedCouponsList.length > 0
        ? effectiveUsedCouponsList
        : matchedInScopeCoupons.filter((c) => (c.status || "").toUpperCase() === "USED");

    if (revCouponsForSplit.length > 0) {
      const emdShare = emdUsedRevenue / revCouponsForSplit.length;
      const taxShare = payableTaxesInScope / revCouponsForSplit.length;
      for (const cpn of revCouponsForSplit) {
        const cpnBaseAmount = couponProrationsMap
          ? couponProrationsMap[cpn.couponNumber]?.proratedAmountTarget ?? equalBasePerSegment
          : equalBasePerSegment;
        const fltKey = `${cpn.airline} ${normalizeFlightNum(cpn.flightNumber)}`;
        const fb = flightAcc.get(fltKey) || {
          flight: fltKey,
          ticketsCount: 0,
          usedSegments: 0,
          baseRevenue: 0,
          yqRevenue: 0,
          yrRevenue: 0,
          emdRevenue: 0,
          payableTaxes: 0,
          totalAirlineRevenue: 0,
        };
        fb.ticketsCount++;
        fb.usedSegments++;
        fb.baseRevenue += cpnBaseAmount;
        fb.yqRevenue += yqPerSegment;
        fb.yrRevenue += yrPerSegment;
        fb.emdRevenue += emdShare;
        fb.payableTaxes += taxShare;
        fb.totalAirlineRevenue +=
          cpnBaseAmount +
          yqPerSegment +
          (includeYrInCompanyRevenue ? yrPerSegment : 0) +
          emdShare;
        flightAcc.set(fltKey, fb);

        const dMeta = parseDcsDateMeta(cpn.date);
        const db = dailyAcc.get(dMeta.dateKey) || {
          dateKey: dMeta.dateKey,
          sortOrder: dMeta.sortOrder,
          ticketsCount: 0,
          usedSegments: 0,
          baseRevenue: 0,
          yqRevenue: 0,
          emdRevenue: 0,
          payableTaxes: 0,
          totalAirlineRevenue: 0,
        };
        db.ticketsCount++;
        db.usedSegments++;
        db.baseRevenue += cpnBaseAmount;
        db.yqRevenue += yqPerSegment;
        db.emdRevenue += emdShare;
        db.payableTaxes += taxShare;
        db.totalAirlineRevenue +=
          cpnBaseAmount +
          yqPerSegment +
          (includeYrInCompanyRevenue ? yrPerSegment : 0) +
          emdShare;
        dailyAcc.set(dMeta.dateKey, db);
      }
    } else if (primaryLeg && totalAirlineRevenueInScope > 0) {
      const fb = flightAcc.get(primaryLeg.flightLabel) || {
        flight: primaryLeg.flightLabel,
        ticketsCount: 0,
        usedSegments: 0,
        baseRevenue: 0,
        yqRevenue: 0,
        yrRevenue: 0,
        emdRevenue: 0,
        payableTaxes: 0,
        totalAirlineRevenue: 0,
      };
      fb.ticketsCount++;
      fb.emdRevenue += emdUsedRevenue;
      fb.totalAirlineRevenue += totalAirlineRevenueInScope;
      flightAcc.set(primaryLeg.flightLabel, fb);
    }

    // Station breakdown (Issuing Station)
    const stBucket = stationAcc.get(issuingStation) || {
      station: issuingStation,
      ticketsCount: 0,
      usedSegments: 0,
      baseRevenue: 0,
      yqRevenue: 0,
      emdRevenue: 0,
      payableTaxes: 0,
      totalAirlineRevenue: 0,
    };
    stBucket.ticketsCount++;
    stBucket.usedSegments += effectiveUsedInScope;
    stBucket.baseRevenue += earnedBaseInScope;
    stBucket.yqRevenue += earnedYqInScope;
    stBucket.emdRevenue += emdUsedRevenue;
    stBucket.payableTaxes += payableTaxesInScope;
    stBucket.totalAirlineRevenue += totalAirlineRevenueInScope;
    stationAcc.set(issuingStation, stBucket);

    rows.push({
      id: tkt,
      ticketNumber: tkt,
      passengerName,
      pnr,
      hasVcrDetail: Boolean(vcr),
      vcr,
      dateOfIssue: vcr?.dateOfIssue || "—",
      primaryFlightDate,
      dateSortOrder,
      flightLabel,
      origin,
      destination,
      routeSummary,
      cabinClass,
      bookingClass,
      channel,
      issuingStation,
      issuingAgent,
      isExchange: Boolean(vcr?.isExchange),
      totalCoupons,
      usedCouponsTotal: usedCouponsAll.length,
      inScopeCouponsCount: matchedInScopeCoupons.length,
      usedInScopeCouponsCount: effectiveUsedInScope,
      couponsInScope: matchedInScopeCoupons,
      matchedLegs: sortedLegs,
      linkedEmds,
      linkedEmdNumbers,
      baseFareFull: roundForCurrency(baseFareFull, target),
      prorationMethod,
      fareCalcBreakdown,
      couponProrations,
      basePerSegment: roundForCurrency(basePerSegment, target),
      earnedBaseInScope: roundForCurrency(earnedBaseInScope, target),
      yqFull: roundForCurrency(yqFull, target),
      yqPerSegment: roundForCurrency(yqPerSegment, target),
      earnedYqInScope: roundForCurrency(earnedYqInScope, target),
      yrFull: roundForCurrency(yrFull, target),
      yrPerSegment: roundForCurrency(yrPerSegment, target),
      earnedYrInScope: roundForCurrency(earnedYrInScope, target),
      payableTaxesFull: roundForCurrency(payableTaxesFull, target),
      payableTaxesInScope: roundForCurrency(payableTaxesInScope, target),
      newlyCollectedTaxes: roundForCurrency(newlyCollectedTaxes, target),
      emdUsedRevenue: roundForCurrency(emdUsedRevenue, target),
      grossTicketFaceValue: roundForCurrency(grossTicketFaceValue, target),
      totalAirlineRevenueInScope: roundForCurrency(totalAirlineRevenueInScope, target),
      missingConversionCurrencies: Array.from(missingCurrenciesSet),
      statusBadge,
    });
  }

  // Sort rows: highest revenue & VCR-loaded first, then ticket number
  rows.sort(
    (a, b) =>
      b.totalAirlineRevenueInScope - a.totalAirlineRevenueInScope ||
      Number(b.hasVcrDetail) - Number(a.hasVcrDetail) ||
      a.ticketNumber.localeCompare(b.ticketNumber)
  );

  const taxBreakdownRows: TaxBreakdownRow[] = Array.from(taxMap.values())
    .map((b) => ({
      code: b.code,
      category: b.category,
      description: getTaxCodeDescription(b.code, language),
      ticketsCount: b.tickets.size,
      totalFullAmount: roundForCurrency(b.totalFullAmount, target),
      proratedInScopeAmount: roundForCurrency(b.proratedInScopeAmount, target),
      newlyCollectedAmount: roundForCurrency(b.newlyCollectedAmount, target),
      paidPreviouslyAmount: roundForCurrency(b.paidPreviouslyAmount, target),
    }))
    .sort(
      (a, b) =>
        (a.category === "COMPANY_YQ" ? -1 : a.category === "CARRIER_YR" ? 0 : 1) -
          (b.category === "COMPANY_YQ" ? -1 : b.category === "CARRIER_YR" ? 0 : 1) ||
        b.proratedInScopeAmount - a.proratedInScopeAmount ||
        b.totalFullAmount - a.totalFullAmount
    );

  const flightBreakdown: FlightRevenueBreakdownRow[] = Array.from(
    flightAcc.values()
  )
    .map((f) => ({
      ...f,
      baseRevenue: roundForCurrency(f.baseRevenue, target),
      yqRevenue: roundForCurrency(f.yqRevenue, target),
      yrRevenue: roundForCurrency(f.yrRevenue, target),
      emdRevenue: roundForCurrency(f.emdRevenue, target),
      payableTaxes: roundForCurrency(f.payableTaxes, target),
      totalAirlineRevenue: roundForCurrency(f.totalAirlineRevenue, target),
    }))
    .sort((a, b) => b.totalAirlineRevenue - a.totalAirlineRevenue);

  const stationBreakdown: StationRevenueBreakdownRow[] = Array.from(
    stationAcc.values()
  )
    .map((s) => ({
      ...s,
      baseRevenue: roundForCurrency(s.baseRevenue, target),
      yqRevenue: roundForCurrency(s.yqRevenue, target),
      emdRevenue: roundForCurrency(s.emdRevenue, target),
      payableTaxes: roundForCurrency(s.payableTaxes, target),
      totalAirlineRevenue: roundForCurrency(s.totalAirlineRevenue, target),
    }))
    .sort(
      (a, b) =>
        b.totalAirlineRevenue - a.totalAirlineRevenue ||
        b.ticketsCount - a.ticketsCount
    );

  const dailyEvolution: DailyRevenuePoint[] = Array.from(dailyAcc.values())
    .map((d) => ({
      ...d,
      baseRevenue: roundForCurrency(d.baseRevenue, target),
      yqRevenue: roundForCurrency(d.yqRevenue, target),
      emdRevenue: roundForCurrency(d.emdRevenue, target),
      payableTaxes: roundForCurrency(d.payableTaxes, target),
      totalAirlineRevenue: roundForCurrency(d.totalAirlineRevenue, target),
    }))
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const cabinBreakdown = [
    {
      name: language === "en" ? "Business (C)" : "Business (C)",
      value: roundForCurrency(cabinC, target),
      color: "#E89C1D",
    },
    {
      name: language === "en" ? "Economy (Y)" : "Économique (Y)",
      value: roundForCurrency(cabinY, target),
      color: "#4C2812",
    },
  ].filter((c) => c.value > 0);

  const channelColors: Record<string, string> = {
    AP: "#E89C1D",
    CT: "#10B981",
    GDS: "#0EA5E9",
    IB: "#6366F1",
    AG: "#F59E0B",
  };
  const channelBreakdown = Array.from(channelAcc.entries())
    .map(([name, val]) => ({
      name,
      value: roundForCurrency(val, target),
      color: channelColors[name] || "#8C5214",
    }))
    .filter((c) => c.value > 0)
    .sort((a, b) => b.value - a.value);

  const revenueMixPie = [
    {
      name:
        language === "en"
          ? "Prorated Base Fare"
          : "Tarif de Base Proratisé",
      value: roundForCurrency(earnedBaseRevenue, target),
      color: "#10B981",
    },
    {
      name:
        language === "en"
          ? "Carrier YQ (Company)"
          : "Taxe YQ (Compagnie)",
      value: roundForCurrency(earnedYqRevenue, target),
      color: "#E89C1D",
    },
    ...(includeYrInCompanyRevenue && earnedYrRevenue > 0
      ? [
          {
            name: language === "en" ? "Carrier YR" : "Surcharge YR",
            value: roundForCurrency(earnedYrRevenue, target),
            color: "#F59E0B",
          },
        ]
      : []),
    {
      name: language === "en" ? "Used EMDs" : "EMDs Utilisés",
      value: roundForCurrency(earnedEmdRevenue, target),
      color: "#0EA5E9",
    },
    {
      name:
        language === "en"
          ? "Payable 3rd-Party Taxes"
          : "Taxes Tiers à Reverser",
      value: roundForCurrency(payableTaxesProrated, target),
      color: "#E11D48",
    },
  ].filter((s) => s.value > 0);

  const totalBasePlusTaxFlow = totalAirlineRevenue + payableTaxesProrated;
  const netAirlineMarginPct =
    totalBasePlusTaxFlow > 0
      ? Number(((totalAirlineRevenue / totalBasePlusTaxFlow) * 100).toFixed(1))
      : 0;
  const couponUtilizationPct =
    totalSegmentsAllTickets > 0
      ? Number(((totalUsedSegmentsInScope / totalSegmentsAllTickets) * 100).toFixed(1))
      : 0;

  return {
    rows,
    totalTickets: rows.length,
    vcrLoadedCount,
    exchangesCount,
    totalSegmentsAllTickets,
    totalUsedSegmentsInScope,
    couponUtilizationPct,
    earnedBaseRevenue: roundForCurrency(earnedBaseRevenue, target),
    earnedYqRevenue: roundForCurrency(earnedYqRevenue, target),
    earnedYrRevenue: roundForCurrency(earnedYrRevenue, target),
    earnedEmdRevenue: roundForCurrency(earnedEmdRevenue, target),
    totalAirlineRevenue: roundForCurrency(totalAirlineRevenue, target),
    payableTaxesProrated: roundForCurrency(payableTaxesProrated, target),
    payableTaxesFullFace: roundForCurrency(payableTaxesFullFace, target),
    payableTaxesNewlyCollected: roundForCurrency(payableTaxesNewlyCollected, target),
    grossCollectedVolume: roundForCurrency(grossCollectedVolume, target),
    netAirlineMarginPct,
    avgRevenuePerTicket:
      vcrLoadedCount > 0
        ? roundForCurrency(totalAirlineRevenue / vcrLoadedCount, target)
        : 0,
    avgYieldPerSegment:
      totalUsedSegmentsInScope > 0
        ? roundForCurrency(totalAirlineRevenue / totalUsedSegmentsInScope, target)
        : 0,
    linkedUsedEmdsCount: countedUsedEmdsGlobal.size,
    missingCurrencies: Array.from(missingCurrenciesSet).sort(),
    taxBreakdownRows,
    flightBreakdown,
    stationBreakdown,
    dailyEvolution,
    cabinBreakdown,
    channelBreakdown,
    revenueMixPie,
  };
}

const sanitizeTicketTableRow = (row: unknown[]): unknown[] =>
  row.map((cell) => {
    if (typeof cell === "string") return sanitizePdfText(cell);
    if (cell && typeof cell === "object" && "content" in cell) {
      const c = cell as Record<string, unknown>;
      return {
        ...c,
        content:
          typeof c.content === "string" || typeof c.content === "number"
            ? sanitizePdfText(c.content)
            : c.content,
      };
    }
    return cell;
  });

const pdfAutoTable = (
  doc: jsPDF,
  options: Parameters<typeof autoTableImport>[1]
) => {
  const fn =
    (autoTableImport as unknown as {
      default?: typeof autoTableImport;
    }).default || autoTableImport;
  const sanitizedOptions = { ...options };
  if (Array.isArray(options.head)) {
    sanitizedOptions.head = options.head.map((row) =>
      Array.isArray(row) ? sanitizeTicketTableRow(row) : row
    ) as typeof options.head;
  }
  if (Array.isArray(options.body)) {
    sanitizedOptions.body = options.body.map((row) =>
      Array.isArray(row) ? sanitizeTicketTableRow(row) : row
    ) as typeof options.body;
  }
  if (Array.isArray(options.foot)) {
    sanitizedOptions.foot = options.foot.map((row) =>
      Array.isArray(row) ? sanitizeTicketTableRow(row) : row
    ) as typeof options.foot;
  }
  const userDidParseCell = options.didParseCell;
  sanitizedOptions.didParseCell = (data) => {
    if (Array.isArray(data.cell.text)) {
      data.cell.text = data.cell.text.map((line) => sanitizePdfText(line));
    }
    userDidParseCell?.(data);
  };
  return fn(doc, sanitizedOptions);
};

export function exportTicketFinancialReportToPDF(params: {
  analysis: TicketRevenueAnalysis;
  scopeLabel: string;
  currency: string;
  language?: "fr" | "en";
}) {
  const { analysis, scopeLabel, currency, language = "fr" } = params;
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  doc.setFillColor(50, 27, 10);
  doc.rect(0, 0, 297, 30, "F");
  doc.setFillColor(232, 156, 29);
  doc.rect(0, 28, 297, 2, "F");

  doc.setTextColor(247, 186, 66);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(
    sanitizePdfText(
      isEn
        ? `ASKY Airlines - Ticket & Revenue Financial Report (${currency})`
        : `ASKY Airlines - Rapport Financier Billets, EMDs & Taxes (${currency})`
    ),
    14,
    13
  );

  doc.setTextColor(243, 233, 216);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(
    sanitizePdfText(
      `${scopeLabel} · ${analysis.totalTickets} ${isEn ? "tickets" : "billets"} (${
        analysis.vcrLoadedCount
      } VCR*) · ${analysis.totalUsedSegmentsInScope} ${
        isEn ? "used segments" : "segments utilisés"
      }`
    ),
    14,
    21
  );

  const kpis = [
    {
      label: isEn ? "Net Airline Revenue" : "Revenu Net Compagnie",
      value: formatCurrencyAmount(analysis.totalAirlineRevenue, currency, locale),
    },
    {
      label: isEn ? "Prorated Base Fare" : "Tarif Base Proratisé",
      value: formatCurrencyAmount(analysis.earnedBaseRevenue, currency, locale),
    },
    {
      label: isEn ? "Carrier YQ (Company)" : "Taxe YQ (Compagnie)",
      value: formatCurrencyAmount(analysis.earnedYqRevenue, currency, locale),
    },
    {
      label: isEn ? "Used EMDs Revenue" : "Revenu EMDs Utilisés",
      value: formatCurrencyAmount(analysis.earnedEmdRevenue, currency, locale),
    },
    {
      label: isEn ? "Payable 3rd-Party Taxes" : "Taxes Tiers à Reverser",
      value: formatCurrencyAmount(analysis.payableTaxesProrated, currency, locale),
    },
    {
      label: isEn ? "Yield / Used Segment" : "Yield / Segment Utilisé",
      value: formatCurrencyAmount(analysis.avgYieldPerSegment, currency, locale),
    },
  ];

  const boxWidth = 43.5;
  const gap = 2.4;
  kpis.forEach((box, idx) => {
    const x = 12 + idx * (boxWidth + gap);
    doc.setFillColor(250, 247, 242);
    doc.setDrawColor(230, 215, 195);
    doc.roundedRect(x, 34, boxWidth, 14, 2, 2, "FD");
    doc.setTextColor(140, 82, 20);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.8);
    doc.text(sanitizePdfText(box.label.toUpperCase()), x + 2.5, 39);
    doc.setTextColor(50, 27, 10);
    doc.setFontSize(8.5);
    doc.text(sanitizePdfText(box.value), x + 2.5, 45);
  });

  // Table 1: Revenue by Flight
  pdfAutoTable(doc, {
    startY: 53,
    margin: { left: 12, right: 12 },
    theme: "striped",
    styles: { fontSize: 7.5, cellPadding: 2, textColor: [31, 18, 9] },
    headStyles: { fillColor: [76, 40, 18], textColor: [247, 186, 66], fontStyle: "bold" },
    head: [
      [
        isEn ? "Flight" : "Vol",
        isEn ? "Tickets" : "Billets",
        isEn ? "Used Segs" : "Seg. Used",
        isEn ? "Base Fare" : "Tarif Base",
        "YQ (ASKY)",
        "EMD (USED)",
        isEn ? "Airline Revenue" : "Revenu Compagnie",
        isEn ? "Payable Taxes" : "Taxes à Reverser",
      ],
    ],
    body: analysis.flightBreakdown.map((f) => [
      f.flight,
      String(f.ticketsCount),
      String(f.usedSegments),
      formatCleanNumber(f.baseRevenue, locale, 0, 2),
      formatCleanNumber(f.yqRevenue, locale, 0, 2),
      formatCleanNumber(f.emdRevenue, locale, 0, 2),
      formatCleanNumber(f.totalAirlineRevenue, locale, 0, 2),
      formatCleanNumber(f.payableTaxes, locale, 0, 2),
    ]),
  });

  // Page 2: Taxes to Pay & Carrier Surcharges Report
  doc.addPage();
  doc.setFillColor(50, 27, 10);
  doc.rect(0, 0, 297, 24, "F");
  doc.setTextColor(247, 186, 66);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text(
    sanitizePdfText(
      isEn
        ? `Payable Taxes & Carrier Surcharges Breakdown (${currency})`
        : `Rapport Détaillé des Taxes à Reverser & Surcharges Compagnie (${currency})`
    ),
    14,
    15
  );

  pdfAutoTable(doc, {
    startY: 30,
    margin: { left: 12, right: 12 },
    theme: "striped",
    styles: { fontSize: 7.5, cellPadding: 2, textColor: [31, 18, 9] },
    headStyles: { fillColor: [76, 40, 18], textColor: [247, 186, 66], fontStyle: "bold" },
    head: [
      [
        isEn ? "Tax Code" : "Code Taxe",
        isEn ? "Category" : "Nature",
        isEn ? "Designation" : "Désignation",
        isEn ? "Tickets" : "Billets",
        isEn ? "Prorated Used Scope" : "Proratisé (Période)",
        isEn ? "Full Ticket Face" : "Montant Brut Billets",
        isEn ? "Newly Collected" : "Collecté Émission",
        isEn ? "Paid Prev. (PD)" : "Déjà Payé (PD)",
      ],
    ],
    body: analysis.taxBreakdownRows.map((t) => [
      t.code,
      t.category === "COMPANY_YQ"
        ? isEn
          ? "Company (YQ)"
          : "Revenu ASKY (YQ)"
        : t.category === "CARRIER_YR"
        ? isEn
          ? "Carrier (YR)"
          : "Transporteur (YR)"
        : isEn
        ? "Payable Tax"
        : "À Reverser",
      t.description,
      String(t.ticketsCount),
      formatCleanNumber(t.proratedInScopeAmount, locale, 0, 2),
      formatCleanNumber(t.totalFullAmount, locale, 0, 2),
      formatCleanNumber(t.newlyCollectedAmount, locale, 0, 2),
      formatCleanNumber(t.paidPreviouslyAmount, locale, 0, 2),
    ]),
  });

  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(120, 90, 65);
    doc.text(
      sanitizePdfText(
        `ASKY Airlines · Ticket & Revenue Expert Audit · Page ${i}/${pageCount}`
      ),
      14,
      203
    );
  }

  doc.save(`ASKY_Ticket_Revenu_Rapport_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportTicketTaxesReportToPDF(params: {
  taxRows: TaxBreakdownRow[];
  scopeLabel: string;
  currency: string;
  language?: "fr" | "en";
}) {
  const { taxRows, scopeLabel, currency, language = "fr" } = params;
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  doc.setFillColor(50, 27, 10);
  doc.rect(0, 0, 297, 28, "F");
  doc.setFillColor(232, 156, 29);
  doc.rect(0, 26, 297, 2, "F");
  doc.setTextColor(247, 186, 66);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(
    sanitizePdfText(
      isEn
        ? `ASKY Airlines - Payable Taxes & YQ/YR Audit Report (${currency})`
        : `ASKY Airlines - Rapport des Taxes à Payer & Surcharges YQ/YR (${currency})`
    ),
    14,
    12
  );
  doc.setTextColor(243, 233, 216);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(
    sanitizePdfText(`${scopeLabel} · ${taxRows.length} ${isEn ? "tax codes" : "codes taxe"}`),
    14,
    20
  );

  pdfAutoTable(doc, {
    startY: 34,
    margin: { left: 12, right: 12 },
    theme: "striped",
    styles: { fontSize: 7.5, cellPadding: 2, textColor: [31, 18, 9] },
    headStyles: { fillColor: [76, 40, 18], textColor: [247, 186, 66], fontStyle: "bold" },
    head: [
      [
        isEn ? "Code" : "Code",
        isEn ? "Attribution" : "Affectation",
        isEn ? "Designation" : "Désignation",
        isEn ? "Tickets" : "Billets",
        isEn ? `Prorated (${currency})` : `Proratisé (${currency})`,
        isEn ? `Full Face (${currency})` : `Brut Billets (${currency})`,
        isEn ? `New Issue (${currency})` : `Collecté (${currency})`,
        isEn ? `PD Exchange (${currency})` : `Antérieur PD (${currency})`,
      ],
    ],
    body: taxRows.map((t) => [
      t.code,
      t.category === "COMPANY_YQ"
        ? isEn
          ? "Company Revenue (YQ)"
          : "Revenu Compagnie (YQ)"
        : t.category === "CARRIER_YR"
        ? isEn
          ? "Carrier YR"
          : "Surcharge YR"
        : isEn
        ? "Payable 3rd-Party"
        : "Taxe à Payer (Tiers)",
      t.description,
      String(t.ticketsCount),
      formatCleanNumber(t.proratedInScopeAmount, locale, 0, 2),
      formatCleanNumber(t.totalFullAmount, locale, 0, 2),
      formatCleanNumber(t.newlyCollectedAmount, locale, 0, 2),
      formatCleanNumber(t.paidPreviouslyAmount, locale, 0, 2),
    ]),
  });

  doc.save(`ASKY_Rapport_Taxes_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportTicketRevenueToExcel(params: {
  analysis: TicketRevenueAnalysis;
  currency: string;
  language?: "fr" | "en";
}) {
  const { analysis, currency, language = "fr" } = params;
  const isEn = language === "en";
  const wb = XLSX.utils.book_new();

  const ticketSheet = analysis.rows.map((r) => ({
    [isEn ? "Ticket Number" : "N° Billet"]: r.ticketNumber,
    [isEn ? "Passenger" : "Passager"]: r.passengerName,
    PNR: r.pnr || "",
    [isEn ? "VCR Imported" : "VCR Importé"]: r.hasVcrDetail
      ? r.vcr?.dataSource === "TKTDOCUMENT_DB"
        ? "OUI (TktDoc)"
        : "OUI"
      : "NON",
    [isEn ? "Status" : "Statut"]: r.statusBadge,
    [isEn ? "Issue Date" : "Date Émission"]: r.dateOfIssue,
    [isEn ? "Flight" : "Vol"]: r.flightLabel,
    [isEn ? "Flight Date" : "Date Vol"]: normalizeDcsFlightDate(r.primaryFlightDate),
    [isEn ? "Origin" : "Origine"]: r.origin,
    [isEn ? "Destination" : "Destination"]: r.destination,
    [isEn ? "Routing" : "Itinéraire"]: r.routeSummary,
    [isEn ? "Station" : "Station"]: r.issuingStation,
    [isEn ? "Agent" : "Agent"]:
      r.issuingAgent && r.issuingAgent !== "—"
        ? resolveAgentDisplayName({
            compositeCode: r.issuingAgent,
            station: r.issuingStation !== "N/D" ? r.issuingStation : undefined,
          })
        : r.issuingAgent,
    [isEn ? "Channel" : "Canal"]: r.channel,
    [isEn ? "Exchange" : "Échange"]: r.isExchange ? "OUI" : "NON",
    [isEn ? "Total Coupons" : "Total Coupons"]: r.totalCoupons,
    [isEn ? "Used in Scope" : "Used Période"]: r.usedInScopeCouponsCount,
    [`${isEn ? "Base Fare Full" : "Base Brut"} (${currency})`]: r.baseFareFull,
    [isEn ? "Proration Method" : "Méthode Prorata"]: r.prorationMethod,
    [`${isEn ? "Earned Base" : "Base Proratisée"} (${currency})`]: r.earnedBaseInScope,
    [`${isEn ? "Company YQ" : "YQ Compagnie"} (${currency})`]: r.earnedYqInScope,
    [`${isEn ? "Carrier YR" : "Surcharge YR"} (${currency})`]: r.earnedYrInScope,
    [`${isEn ? "Used EMD" : "EMD Utilisés"} (${currency})`]: r.emdUsedRevenue,
    [`${isEn ? "Airline Revenue" : "Revenu Compagnie"} (${currency})`]: r.totalAirlineRevenueInScope,
    [`${isEn ? "Payable Taxes" : "Taxes à Reverser"} (${currency})`]: r.payableTaxesInScope,
    EMDs: r.linkedEmdNumbers.join(", "),
  }));

  const taxSheet = analysis.taxBreakdownRows.map((t) => ({
    [isEn ? "Tax Code" : "Code Taxe"]: t.code,
    [isEn ? "Category" : "Catégorie"]:
      t.category === "COMPANY_YQ"
        ? "Revenu Compagnie (YQ)"
        : t.category === "CARRIER_YR"
        ? "Surcharge Transporteur (YR)"
        : "Taxe à Payer Tiers",
    [isEn ? "Designation" : "Désignation"]: t.description,
    [isEn ? "Tickets" : "Billets"]: t.ticketsCount,
    [`${isEn ? "Prorated Used Scope" : "Proratisé Période"} (${currency})`]: t.proratedInScopeAmount,
    [`${isEn ? "Full Ticket Face" : "Brut Billets"} (${currency})`]: t.totalFullAmount,
    [`${isEn ? "Newly Collected" : "Collecté Émission"} (${currency})`]: t.newlyCollectedAmount,
    [`${isEn ? "Paid Previously (PD)" : "Antérieur PD"} (${currency})`]: t.paidPreviouslyAmount,
  }));

  const flightSheet = analysis.flightBreakdown.map((f) => ({
    [isEn ? "Flight" : "Vol"]: f.flight,
    [isEn ? "Tickets" : "Billets"]: f.ticketsCount,
    [isEn ? "Used Segments" : "Segments Used"]: f.usedSegments,
    [`Base (${currency})`]: f.baseRevenue,
    [`YQ (${currency})`]: f.yqRevenue,
    [`YR (${currency})`]: f.yrRevenue,
    [`EMD (${currency})`]: f.emdRevenue,
    [`${isEn ? "Total Airline Rev" : "Revenu Total Compagnie"} (${currency})`]: f.totalAirlineRevenue,
    [`${isEn ? "Payable Taxes" : "Taxes à Reverser"} (${currency})`]: f.payableTaxes,
  }));

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(ticketSheet.length > 0 ? ticketSheet : [{ Info: "-" }]),
    isEn ? "Tickets & Revenue" : "Billets & Revenus"
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(taxSheet.length > 0 ? taxSheet : [{ Info: "-" }]),
    isEn ? "Payable Taxes" : "Taxes à Payer"
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(flightSheet.length > 0 ? flightSheet : [{ Info: "-" }]),
    isEn ? "Revenue by Flight" : "Revenu par Vol"
  );

  XLSX.writeFile(wb, `ASKY_Ticket_Revenu_${new Date().toISOString().slice(0, 10)}.xlsx`);
}
