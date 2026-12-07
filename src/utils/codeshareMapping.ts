/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ManifestPassenger } from "../types";

export interface CodeshareMappingEntry {
  marketed: string; // e.g. "ET1051", "KP1050", "HC3002", "KQ4759"
  operated: string; // e.g. "KP051", "ET514"
  marketedCarrier: string;
  marketedNumber: string; // normalized without leading zeros, e.g. "1051"
  operatedCarrier: string;
  operatedNumber: string; // normalized without leading zeros, e.g. "51"
  isCustom?: boolean;
}

export interface NormalizedFlightCode {
  carrier: string;
  number: string; // stripped leading zeros, e.g. "51", "1050"
  compact: string; // e.g. "KP51", "ET1051"
  padded: string; // e.g. "KP051", "ET1051"
}

const CODESHARE_CUSTOM_STORAGE_KEY = "kp_codeshare_custom_mappings_v1";
export const CODESHARE_MAPPINGS_UPDATED_EVENT = "kp-codeshare-mappings-updated";

export const RAW_DEFAULT_CODESHARE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["ET1051", "KP051"],
  ["KP1050", "ET514"],
  ["ET1045", "KP079"],
  ["ET1006", "KP021"],
  ["ET1043", "KP023"],
  ["ET1047", "KP053"],
  ["HC3002", "KP053"],
  ["HC3003", "KP051"],
  ["ET1018", "KP045"],
  ["ET1002", "KP011"],
  ["ET1041", "KP065"],
  ["ET1053", "KP037"],
  ["ET1016", "KP071"],
  ["KP1802", "ET516"],
  ["ET1013", "KP015"],
  ["HC3006", "KP039"],
  ["HC3014", "KP071"],
  ["HC3010", "KP035"],
  ["ET1025", "KP063"],
  ["ET1010", "KP033"],
  ["ET1021", "KP061"],
  ["ET1035", "KP035"],
  ["ET1028", "KP047"],
  ["ET1023", "KP029"],
  ["ET1012", "KP039"],
  ["ET1039", "KP055"],
  ["KP1051", "ET515"],
  ["HC3008", "KP055"],
  ["ET1059", "KP081"],
  ["ET1037", "KP041"],
  ["HC3020", "KP079"],
  ["ET1008", "KP031"],
  ["ET1004", "KP017"],
  ["HC3026", "KP041"],
  ["ET1033", "KP019"],
  ["KQ4759", "KP051"],
  ["ET1031", "KP069"],
  ["KQ4753", "KP023"],
  ["ET1061", "KP011"],
  ["ET1044", "KP078"],
  ["ET1040", "KP064"],
  ["ET1026", "KP062"],
  ["HC3004", "KP050"],
  ["ET1007", "KP030"],
  ["HC3011", "KP060"],
  ["ET1052", "KP036"],
  ["ET1017", "KP044"],
  ["ET1001", "KP010"],
  ["HC3001", "KP052"],
  ["HC3012", "KP061"],
  ["HC3018", "KP077"],
  ["ET1042", "KP022"],
  ["ET1034", "KP034"],
  ["ET1015", "KP070"],
  ["ET1036", "KP040"],
  ["ET1030", "KP068"],
  ["ET1005", "KP020"],
  ["HC3009", "KP034"],
  ["HC3013", "KP070"],
  ["HC3025", "KP040"],
  ["HC3007", "KP054"],
];

export const AIRLINE_PARTNER_NAMES: Record<string, string> = {
  KP: "ASKY Airlines",
  ET: "Ethiopian Airlines",
  HC: "Air Sénégal",
  KQ: "Kenya Airways",
  AW: "Africa World Airlines",
  AF: "Air France",
  SN: "Brussels Airlines",
  KL: "KLM",
  AT: "Royal Air Maroc",
  MS: "EgyptAir",
  TK: "Turkish Airlines",
  LH: "Lufthansa",
  BA: "British Airways",
  QR: "Qatar Airways",
  EK: "Emirates",
  SA: "South African Airways",
  HF: "Air Côte d'Ivoire",
  W3: "Arik Air",
  P4: "Air Peace",
  WB: "RwandAir",
  DT: "TAAG Angola Airlines",
  "2J": "Air Burkina",
  TP: "TAP Air Portugal",
  UX: "Air Europa",
  IB: "Iberia",
  LX: "SWISS",
  DL: "Delta Air Lines",
  UA: "United Airlines",
  SS: "Corsair",
  TX: "Air Caraïbes",
  TU: "Tunisair",
  AH: "Air Algérie",
  TC: "Air Tanzania",
  UR: "Uganda Airlines",
  Z4: "Ibom Air",
  QI: "Ibom Air",
};

export function getAirlineDisplayName(carrierCode: string): string {
  const code = (carrierCode || "").trim().toUpperCase();
  if (!code) return "";
  const name = AIRLINE_PARTNER_NAMES[code];
  return name ? `${code} — ${name}` : code;
}

export function parseFlightDesignator(
  carrierOrCombined: string,
  flightNumberArg?: string
): NormalizedFlightCode | null {
  if (flightNumberArg !== undefined) {
    const carrier = (carrierOrCombined || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    const rawNum = (flightNumberArg || "").trim().toUpperCase().replace(/^0+(?=\d)/, "");
    if (!/^[A-Z0-9]{2}$/.test(carrier) || !/^\d{1,4}$/.test(rawNum)) {
      return null;
    }
    const paddedNum = rawNum.length < 3 ? rawNum.padStart(3, "0") : rawNum;
    return {
      carrier,
      number: rawNum,
      compact: `${carrier}${rawNum}`,
      padded: `${carrier}${paddedNum}`,
    };
  }

  const clean = (carrierOrCombined || "").trim().toUpperCase().replace(/\s+/g, "");
  const m = clean.match(/^([A-Z0-9]{2})(\d{1,4})$/);
  if (!m) {
    // Numeric-only flight code defaults to KP
    if (/^\d{1,4}$/.test(clean)) {
      const num = clean.replace(/^0+(?=\d)/, "") || "0";
      const paddedNum = num.length < 3 ? num.padStart(3, "0") : num;
      return {
        carrier: "KP",
        number: num,
        compact: `KP${num}`,
        padded: `KP${paddedNum}`,
      };
    }
    return null;
  }

  const carrier = m[1];
  const rawNum = m[2].replace(/^0+(?=\d)/, "") || "0";
  const paddedNum = rawNum.length < 3 ? rawNum.padStart(3, "0") : rawNum;
  return {
    carrier,
    number: rawNum,
    compact: `${carrier}${rawNum}`,
    padded: `${carrier}${paddedNum}`,
  };
}

function buildEntry(
  rawMarketed: string,
  rawOperated: string,
  isCustom = false
): CodeshareMappingEntry | null {
  const m = parseFlightDesignator(rawMarketed);
  const o = parseFlightDesignator(rawOperated);
  if (!m || !o) return null;
  return {
    marketed: m.padded,
    operated: o.padded,
    marketedCarrier: m.carrier,
    marketedNumber: m.number,
    operatedCarrier: o.carrier,
    operatedNumber: o.number,
    isCustom,
  };
}

export const DEFAULT_CODESHARE_MAPPINGS: CodeshareMappingEntry[] =
  RAW_DEFAULT_CODESHARE_PAIRS.map(([m, o]) => buildEntry(m, o, false)).filter(
    (e): e is CodeshareMappingEntry => Boolean(e)
  );

export function loadCustomCodesharePairs(): Array<{ marketed: string; operated: string }> {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(CODESHARE_CUSTOM_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is { marketed: string; operated: string } =>
        Boolean(item && typeof item.marketed === "string" && typeof item.operated === "string")
    );
  } catch {
    return [];
  }
}

export function getAllCodeshareMappings(): CodeshareMappingEntry[] {
  const map = new Map<string, CodeshareMappingEntry>();
  for (const entry of DEFAULT_CODESHARE_MAPPINGS) {
    map.set(`${entry.marketedCarrier}${entry.marketedNumber}`, entry);
  }
  for (const custom of loadCustomCodesharePairs()) {
    const built = buildEntry(custom.marketed, custom.operated, true);
    if (built) {
      map.set(`${built.marketedCarrier}${built.marketedNumber}`, built);
    }
  }
  return Array.from(map.values());
}

export function saveCustomCodesharePair(
  marketedRaw: string,
  operatedRaw: string
): CodeshareMappingEntry {
  const built = buildEntry(marketedRaw, operatedRaw, true);
  if (!built) {
    throw new Error("Format de vol invalide (ex : ET1051 et KP051).");
  }
  const existing = loadCustomCodesharePairs().filter((p) => {
    const parsed = parseFlightDesignator(p.marketed);
    return parsed?.compact !== `${built.marketedCarrier}${built.marketedNumber}`;
  });
  existing.push({ marketed: built.marketed, operated: built.operated });
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(CODESHARE_CUSTOM_STORAGE_KEY, JSON.stringify(existing));
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CODESHARE_MAPPINGS_UPDATED_EVENT));
  }
  return built;
}

export function removeCustomCodesharePair(marketedRaw: string): void {
  const target = parseFlightDesignator(marketedRaw);
  if (!target) return;
  const filtered = loadCustomCodesharePairs().filter((p) => {
    const parsed = parseFlightDesignator(p.marketed);
    return parsed?.compact !== target.compact;
  });
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(CODESHARE_CUSTOM_STORAGE_KEY, JSON.stringify(filtered));
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(CODESHARE_MAPPINGS_UPDATED_EVENT));
  }
}

/**
 * Given a MARKETED flight (e.g. "ET1051", "KP1050", or ("KP", "1050")),
 * returns the matching correspondence entry (and therefore the OPERATED flight).
 */
export function getOperatedFlightForMarketed(
  carrierOrCombined: string,
  flightNumberArg?: string
): CodeshareMappingEntry | null {
  const norm = parseFlightDesignator(carrierOrCombined, flightNumberArg);
  if (!norm) return null;
  const all = getAllCodeshareMappings();
  return (
    all.find(
      (e) => e.marketedCarrier === norm.carrier && e.marketedNumber === norm.number
    ) || null
  );
}

/**
 * Given an OPERATED flight (e.g. "KP051", "ET514", or ("KP", "51")),
 * returns all partner MARKETED entries pointing to it (e.g. ET1051, HC3003, KQ4759).
 */
export function getMarketedFlightsForOperated(
  carrierOrCombined: string,
  flightNumberArg?: string
): CodeshareMappingEntry[] {
  const norm = parseFlightDesignator(carrierOrCombined, flightNumberArg);
  if (!norm) return [];
  const all = getAllCodeshareMappings();
  return all.filter(
    (e) => e.operatedCarrier === norm.carrier && e.operatedNumber === norm.number
  );
}

/**
 * Resolves full bidirectional codeshare equivalence for any flight designator.
 */
export function resolveCodeshareEquivalence(
  carrierOrCombined: string,
  flightNumberArg?: string
): {
  self: NormalizedFlightCode | null;
  operatedEntry: CodeshareMappingEntry | null; // present if input is a MARKETED codeshare
  marketedEntries: CodeshareMappingEntry[]; // present if input is an OPERATED flight
  equivalentCompactCodes: string[]; // all compact codes ("KP51", "ET1051", ...)
  searchTokens: string[];
} {
  const self = parseFlightDesignator(carrierOrCombined, flightNumberArg);
  if (!self) {
    return {
      self: null,
      operatedEntry: null,
      marketedEntries: [],
      equivalentCompactCodes: [],
      searchTokens: [],
    };
  }

  const all = getAllCodeshareMappings();
  const operatedEntry =
    all.find(
      (e) => e.marketedCarrier === self.carrier && e.marketedNumber === self.number
    ) || null;

  // Determine canonical operated key to gather sibling marketed codes too
  const opCarrier = operatedEntry ? operatedEntry.operatedCarrier : self.carrier;
  const opNumber = operatedEntry ? operatedEntry.operatedNumber : self.number;

  const marketedEntries = all.filter(
    (e) => e.operatedCarrier === opCarrier && e.operatedNumber === opNumber
  );

  const compactSet = new Set<string>([self.compact, `${opCarrier}${opNumber}`]);
  const tokensSet = new Set<string>([self.compact, self.padded, self.number]);

  if (operatedEntry) {
    tokensSet.add(operatedEntry.operated);
    tokensSet.add(`${operatedEntry.operatedCarrier}${operatedEntry.operatedNumber}`);
    tokensSet.add(`${operatedEntry.operatedCarrier} ${operatedEntry.operatedNumber}`);
  }
  for (const m of marketedEntries) {
    compactSet.add(`${m.marketedCarrier}${m.marketedNumber}`);
    tokensSet.add(m.marketed);
    tokensSet.add(`${m.marketedCarrier}${m.marketedNumber}`);
    tokensSet.add(`${m.marketedCarrier} ${m.marketedNumber}`);
  }

  return {
    self,
    operatedEntry,
    marketedEntries,
    equivalentCompactCodes: Array.from(compactSet),
    searchTokens: Array.from(tokensSet),
  };
}

/**
 * Checks whether two flight numbers are identical OR share the same codeshare operated flight.
 */
export function areFlightCodesEquivalent(
  carrierA: string,
  numberA: string,
  carrierB: string,
  numberB: string
): boolean {
  const a = parseFlightDesignator(carrierA, numberA);
  const b = parseFlightDesignator(carrierB, numberB);
  if (!a || !b) return false;
  if (a.compact === b.compact) return true;

  const resA = resolveCodeshareEquivalence(a.carrier, a.number);
  return resA.equivalentCompactCodes.includes(b.compact);
}

export type AirlineConnectionDirectionFilter =
  | "ALL"
  | "FROM_OAL"
  | "TO_OAL"
  | "ANY_OAL"
  | "ANY_IB"
  | "ANY_OB";

export interface ConnectionCarrierInfo {
  rawCarrier: string;
  operatedCarrier: string;
  isKpOperated: boolean;
}

export function getConnectionEffectiveCarrier(
  carrier?: string | null,
  flightNumber?: string | null
): ConnectionCarrierInfo | null {
  const rawCarrier = (carrier || "").trim().toUpperCase();
  if (!rawCarrier) return null;
  const eq = resolveCodeshareEquivalence(rawCarrier, flightNumber || "");
  const operatedCarrier = eq.operatedEntry
    ? eq.operatedEntry.operatedCarrier
    : rawCarrier;
  return {
    rawCarrier,
    operatedCarrier,
    isKpOperated: operatedCarrier === "KP",
  };
}

export function matchesAirlineConnectionFilter(
  pax: Pick<ManifestPassenger, "inboundFlight" | "outboundFlight">,
  direction: AirlineConnectionDirectionFilter,
  airline: string
): boolean {
  const targetAirline = (airline || "ALL").trim().toUpperCase();
  const hasSpecificAirline = targetAirline !== "" && targetAirline !== "ALL";

  if (direction === "ALL" && !hasSpecificAirline) {
    return true;
  }

  const ibInfo = pax.inboundFlight
    ? getConnectionEffectiveCarrier(
        pax.inboundFlight.carrier,
        pax.inboundFlight.flightNumber
      )
    : null;
  const obInfo = pax.outboundFlight
    ? getConnectionEffectiveCarrier(
        pax.outboundFlight.carrier,
        pax.outboundFlight.flightNumber
      )
    : null;

  const matchesLeg = (
    info: ConnectionCarrierInfo | null,
    oalOnly: boolean
  ): boolean => {
    if (!info) return false;
    if (oalOnly && info.isKpOperated) return false;
    if (!hasSpecificAirline) return true;
    return info.operatedCarrier === targetAirline;
  };

  switch (direction) {
    case "FROM_OAL":
      return matchesLeg(ibInfo, true);
    case "TO_OAL":
      return matchesLeg(obInfo, true);
    case "ANY_OAL":
      return matchesLeg(ibInfo, true) || matchesLeg(obInfo, true);
    case "ANY_IB":
      return matchesLeg(ibInfo, false);
    case "ANY_OB":
      return matchesLeg(obInfo, false);
    case "ALL":
    default:
      return matchesLeg(ibInfo, false) || matchesLeg(obInfo, false);
  }
}

export interface ConnectionAirlineSummaryItem {
  code: string;
  label: string;
  count: number;
  inCount: number;
  outCount: number;
  inOalCount: number;
  outOalCount: number;
  isKp: boolean;
}

export interface ConnectionFilterSummary {
  directionCounts: {
    FROM_OAL: number;
    TO_OAL: number;
    ANY_OAL: number;
    ANY_IB: number;
    ANY_OB: number;
  };
  airlines: ConnectionAirlineSummaryItem[];
}

export function summarizePassengerConnections(
  passengers: ReadonlyArray<
    Pick<ManifestPassenger, "inboundFlight" | "outboundFlight">
  >
): ConnectionFilterSummary {
  const directionCounts = {
    FROM_OAL: 0,
    TO_OAL: 0,
    ANY_OAL: 0,
    ANY_IB: 0,
    ANY_OB: 0,
  };
  const airlineMap = new Map<
    string,
    {
      paxCount: number;
      inCount: number;
      outCount: number;
      inOalCount: number;
      outOalCount: number;
    }
  >();

  for (const p of passengers) {
    const ibInfo = p.inboundFlight
      ? getConnectionEffectiveCarrier(
          p.inboundFlight.carrier,
          p.inboundFlight.flightNumber
        )
      : null;
    const obInfo = p.outboundFlight
      ? getConnectionEffectiveCarrier(
          p.outboundFlight.carrier,
          p.outboundFlight.flightNumber
        )
      : null;

    if (ibInfo) directionCounts.ANY_IB++;
    if (obInfo) directionCounts.ANY_OB++;
    const isFromOal = Boolean(ibInfo && !ibInfo.isKpOperated);
    const isToOal = Boolean(obInfo && !obInfo.isKpOperated);
    if (isFromOal) directionCounts.FROM_OAL++;
    if (isToOal) directionCounts.TO_OAL++;
    if (isFromOal || isToOal) directionCounts.ANY_OAL++;

    const seenCarriers = new Set<string>();
    if (ibInfo) {
      const entry = airlineMap.get(ibInfo.operatedCarrier) || {
        paxCount: 0,
        inCount: 0,
        outCount: 0,
        inOalCount: 0,
        outOalCount: 0,
      };
      entry.inCount++;
      if (!ibInfo.isKpOperated) entry.inOalCount++;
      if (!seenCarriers.has(ibInfo.operatedCarrier)) {
        entry.paxCount++;
        seenCarriers.add(ibInfo.operatedCarrier);
      }
      airlineMap.set(ibInfo.operatedCarrier, entry);
    }
    if (obInfo) {
      const entry = airlineMap.get(obInfo.operatedCarrier) || {
        paxCount: 0,
        inCount: 0,
        outCount: 0,
        inOalCount: 0,
        outOalCount: 0,
      };
      entry.outCount++;
      if (!obInfo.isKpOperated) entry.outOalCount++;
      if (!seenCarriers.has(obInfo.operatedCarrier)) {
        entry.paxCount++;
        seenCarriers.add(obInfo.operatedCarrier);
      }
      airlineMap.set(obInfo.operatedCarrier, entry);
    }
  }

  const airlines = Array.from(airlineMap.entries())
    .map(([code, stats]) => ({
      code,
      label: getAirlineDisplayName(code),
      count: stats.paxCount,
      inCount: stats.inCount,
      outCount: stats.outCount,
      inOalCount: stats.inOalCount,
      outOalCount: stats.outOalCount,
      isKp: code === "KP",
    }))
    .sort((a, b) => {
      if (a.isKp !== b.isKp) return a.isKp ? 1 : -1;
      return b.count - a.count || a.code.localeCompare(b.code);
    });

  return { directionCounts, airlines };
}

export function getFilteredConnectionAirlineOptions(
  airlines: ConnectionAirlineSummaryItem[],
  direction: AirlineConnectionDirectionFilter,
  selectedAirline: string
): { code: string; label: string; count: number }[] {
  const out: { code: string; label: string; count: number }[] = [];
  for (const a of airlines) {
    let count = a.count;
    if (direction === "FROM_OAL") {
      count = a.inOalCount;
    } else if (direction === "TO_OAL") {
      count = a.outOalCount;
    } else if (direction === "ANY_OAL") {
      count = a.isKp ? 0 : a.count;
    } else if (direction === "ANY_IB") {
      count = a.inCount;
    } else if (direction === "ANY_OB") {
      count = a.outCount;
    }
    if (count > 0 || a.code === selectedAirline) {
      out.push({ code: a.code, label: a.label, count });
    }
  }
  return out;
}
