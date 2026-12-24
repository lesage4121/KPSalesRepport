/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { EmdDocumentDetail, EmdMonetaryValue } from "../types";
import {
  DEFAULT_XOF_RATES,
  ZERO_DECIMAL_CURRENCIES,
  convertAmountBetweenCurrencies,
  formatCurrencyAmount,
  getEmdIssuanceInfo,
  normalizeEmdNumber,
  resolveEmdUsageInfo,
  TicketUsageIndex,
} from "./emdAudit";
import { sanitizePdfText } from "./emdPdfExport";
import { idbGetItem, idbRemoveItem, idbSetItem } from "./idbStorage";

const EMD_TARIFF_GRID_STORAGE_KEY = "kp_emd_tariff_grid_v1";
export const EMD_TARIFF_GRID_UPDATED_EVENT = "kp-emd-tariff-grid-updated";

export type EmdTariffServiceCategory =
  | "BAGGAGE_23KG"
  | "BAGGAGE_32KG"
  | "BAGGAGE_SPECIAL"
  | "UPGRADE"
  | "AIRPORT_SERVICE"
  | "OTHER";

export type EmdTariffSource = "SEED_SJPM" | "EDITED" | "CUSTOM";

export interface EmdTariffRule {
  id: string;
  origin: string;
  destination: string;
  via: string;
  rfisc: string;
  serviceLabel: string;
  category: EmdTariffServiceCategory;
  unitAmount: number;
  currency: string;
  source: EmdTariffSource;
  observedCount: number;
  updatedAt: string;
  notes?: string;
}

interface RawSeedRule {
  origin: string;
  destination: string;
  via: string;
  rfisc: string;
  unitAmount: number;
  currency: string;
  observedCount: number;
}

export interface RfiscServiceCatalogEntry {
  rfisc: string;
  labelFr: string;
  labelEn: string;
  category: EmdTariffServiceCategory;
}

export const RFISC_SERVICE_CATALOG: Record<string, RfiscServiceCatalogEntry> = {
  "0C3": {
    rfisc: "0C3",
    labelFr: "Excédent Bagage 23 kg (UPTO50LB)",
    labelEn: "23 kg Excess Baggage (UPTO50LB)",
    category: "BAGGAGE_23KG",
  },
  "0C6": {
    rfisc: "0C6",
    labelFr: "Excédent Bagage 32 kg (UPTO70LB)",
    labelEn: "32 kg Excess Baggage (UPTO70LB)",
    category: "BAGGAGE_32KG",
  },
  "086": {
    rfisc: "086",
    labelFr: "Téléviseur 55 à 65 pouces (086)",
    labelEn: "TV 55 to 65 inch (086)",
    category: "BAGGAGE_SPECIAL",
  },
  "0F2": {
    rfisc: "0F2",
    labelFr: "Instruments de musique (0F2)",
    labelEn: "Musical Instruments (0F2)",
    category: "BAGGAGE_SPECIAL",
  },
  OBT: {
    rfisc: "OBT",
    labelFr: "Animal en cabine <= 7 kg (OBT)",
    labelEn: "Pet in Cabin <= 7 kg (OBT)",
    category: "BAGGAGE_SPECIAL",
  },
  "02W": {
    rfisc: "02W",
    labelFr: "Accueil & Assistance (Meet & Assist)",
    labelEn: "Meet & Assist (02W)",
    category: "AIRPORT_SERVICE",
  },
  "0BJ": {
    rfisc: "0BJ",
    labelFr: "Surclassement Dernière Minute (0BJ)",
    labelEn: "Last Minute Upgrade (0BJ)",
    category: "UPGRADE",
  },
};

export function getRfiscCatalogInfo(rfisc: string): RfiscServiceCatalogEntry {
  const code = (rfisc || "").trim().toUpperCase();
  if (RFISC_SERVICE_CATALOG[code]) return RFISC_SERVICE_CATALOG[code];
  if (code === "0HQ" || code === "026") {
    return {
      rfisc: code,
      labelFr: `Bagage spécial (${code})`,
      labelEn: `Special Baggage (${code})`,
      category: "BAGGAGE_SPECIAL",
    };
  }
  return {
    rfisc: code || "AUTRE",
    labelFr: code ? `Prestation ${code}` : "Autre prestation",
    labelEn: code ? `Service ${code}` : "Other service",
    category: "OTHER",
  };
}

export function buildTariffRuleId(
  origin: string,
  destination: string,
  rfisc: string
): string {
  const o = (origin || "").trim().toUpperCase().slice(0, 3);
  const d = (destination || "").trim().toUpperCase().slice(0, 3);
  const r = (rfisc || "").trim().toUpperCase();
  return `${o}-${d}|${r}`;
}

const RAW_SJPM_SEEDS: RawSeedRule[] = [
  { origin: "ABJ", destination: "BGF", via: "LFW", rfisc: "0C3", unitAmount: 94000, currency: "XOF", observedCount: 1 },
  { origin: "ABJ", destination: "DLA", via: "LFW", rfisc: "0C3", unitAmount: 69000, currency: "XOF", observedCount: 1 },
  { origin: "ABJ", destination: "LFW", via: "", rfisc: "0C3", unitAmount: 23000, currency: "XOF", observedCount: 1 },
  { origin: "ABJ", destination: "NDJ", via: "LFW", rfisc: "0C3", unitAmount: 92000, currency: "XOF", observedCount: 4 },
  { origin: "ABJ", destination: "NDJ", via: "LFW", rfisc: "0C6", unitAmount: 128000, currency: "XOF", observedCount: 1 },
  { origin: "ABV", destination: "DSS", via: "LFW", rfisc: "0C3", unitAmount: 115, currency: "USD", observedCount: 1 },
  { origin: "ACC", destination: "BJL", via: "", rfisc: "0C3", unitAmount: 115, currency: "USD", observedCount: 1 },
  { origin: "ACC", destination: "DSS", via: "LFW", rfisc: "02W", unitAmount: 50, currency: "USD", observedCount: 1 },
  { origin: "ACC", destination: "FNA", via: "", rfisc: "0C3", unitAmount: 115, currency: "USD", observedCount: 1 },
  { origin: "ACC", destination: "ROB", via: "", rfisc: "0C3", unitAmount: 125, currency: "USD", observedCount: 5 },
  { origin: "ACC", destination: "SSG", via: "LFW", rfisc: "02W", unitAmount: 50, currency: "USD", observedCount: 2 },
  { origin: "BGF", destination: "ABJ", via: "LFW", rfisc: "0C3", unitAmount: 92000, currency: "XAF", observedCount: 1 },
  { origin: "BGF", destination: "FIH", via: "LFW", rfisc: "0C3", unitAmount: 92000, currency: "XAF", observedCount: 1 },
  { origin: "BGF", destination: "LFW", via: "", rfisc: "0C3", unitAmount: 92000, currency: "XAF", observedCount: 1 },
  { origin: "BGF", destination: "LFW", via: "", rfisc: "0C6", unitAmount: 128000, currency: "XAF", observedCount: 1 },
  { origin: "BJL", destination: "FNA", via: "", rfisc: "0C3", unitAmount: 46, currency: "USD", observedCount: 1 },
  { origin: "BKO", destination: "LBV", via: "LFW", rfisc: "0C3", unitAmount: 57500, currency: "XOF", observedCount: 1 },
  { origin: "BKO", destination: "LFW", via: "", rfisc: "0BJ", unitAmount: 150000, currency: "XOF", observedCount: 1 },
  { origin: "BZV", destination: "ABJ", via: "LFW", rfisc: "0C6", unitAmount: 96000, currency: "XAF", observedCount: 1 },
  { origin: "BZV", destination: "BKO", via: "LFW", rfisc: "0C3", unitAmount: 48000, currency: "XAF", observedCount: 1 },
  { origin: "BZV", destination: "CKY", via: "LFW", rfisc: "0C3", unitAmount: 80500, currency: "XAF", observedCount: 1 },
  { origin: "COO", destination: "BGF", via: "LFW", rfisc: "0C3", unitAmount: 92000, currency: "XOF", observedCount: 2 },
  { origin: "COO", destination: "BGF", via: "LFW", rfisc: "0C6", unitAmount: 128000, currency: "XOF", observedCount: 1 },
  { origin: "COO", destination: "BZV", via: "LFW", rfisc: "0C3", unitAmount: 46000, currency: "XOF", observedCount: 2 },
  { origin: "COO", destination: "DLA", via: "LFW", rfisc: "0C3", unitAmount: 34500, currency: "XOF", observedCount: 2 },
  { origin: "COO", destination: "DLA", via: "LFW", rfisc: "0C6", unitAmount: 48000, currency: "XOF", observedCount: 2 },
  { origin: "COO", destination: "FIH", via: "LFW", rfisc: "0C3", unitAmount: 59500, currency: "XOF", observedCount: 1 },
  { origin: "COO", destination: "FIH", via: "LFW", rfisc: "0C6", unitAmount: 82000, currency: "XOF", observedCount: 4 },
  { origin: "DLA", destination: "JNB", via: "LFW", rfisc: "0C3", unitAmount: 53500, currency: "XAF", observedCount: 1 },
  { origin: "DSS", destination: "BGF", via: "LFW", rfisc: "0C3", unitAmount: 94000, currency: "XOF", observedCount: 5 },
  { origin: "DSS", destination: "BGF", via: "LFW", rfisc: "0C6", unitAmount: 130000, currency: "XOF", observedCount: 2 },
  { origin: "DSS", destination: "COO", via: "LFW", rfisc: "0C3", unitAmount: 69000, currency: "XOF", observedCount: 1 },
  { origin: "DSS", destination: "DLA", via: "LFW", rfisc: "0C3", unitAmount: 69000, currency: "XOF", observedCount: 2 },
  { origin: "DSS", destination: "DLA", via: "LFW", rfisc: "0C6", unitAmount: 96000, currency: "XOF", observedCount: 2 },
  { origin: "DSS", destination: "FIH", via: "LFW", rfisc: "0C3", unitAmount: 80500, currency: "XOF", observedCount: 1 },
  { origin: "DSS", destination: "LBV", via: "LFW", rfisc: "0C3", unitAmount: 82500, currency: "XOF", observedCount: 1 },
  { origin: "DSS", destination: "LBV", via: "LFW", rfisc: "0C6", unitAmount: 114000, currency: "XOF", observedCount: 2 },
  { origin: "DSS", destination: "LFW", via: "", rfisc: "0C3", unitAmount: 57500, currency: "XOF", observedCount: 1 },
  { origin: "DSS", destination: "LFW", via: "", rfisc: "0C6", unitAmount: 80000, currency: "XOF", observedCount: 1 },
  { origin: "DSS", destination: "NDJ", via: "LFW", rfisc: "0C3", unitAmount: 94000, currency: "XOF", observedCount: 1 },
  { origin: "DSS", destination: "NDJ", via: "LFW", rfisc: "0C6", unitAmount: 130000, currency: "XOF", observedCount: 3 },
  { origin: "DSS", destination: "NSI", via: "LFW", rfisc: "086", unitAmount: 100, currency: "USD", observedCount: 1 },
  { origin: "DSS", destination: "NSI", via: "LFW", rfisc: "0C3", unitAmount: 80500, currency: "XOF", observedCount: 3 },
  { origin: "DSS", destination: "OUA", via: "LFW", rfisc: "0C3", unitAmount: 57500, currency: "XOF", observedCount: 1 },
  { origin: "DSS", destination: "RAI", via: "", rfisc: "0BJ", unitAmount: 125000, currency: "XOF", observedCount: 1 },
  { origin: "DSS", destination: "RAI", via: "", rfisc: "0C3", unitAmount: 36500, currency: "XOF", observedCount: 1 },
  { origin: "DSS", destination: "RAI", via: "", rfisc: "0C6", unitAmount: 50000, currency: "XOF", observedCount: 1 },
  { origin: "FIH", destination: "ABJ", via: "LFW", rfisc: "0C3", unitAmount: 138, currency: "USD", observedCount: 1 },
  { origin: "FIH", destination: "ACC", via: "LFW", rfisc: "0C3", unitAmount: 138, currency: "USD", observedCount: 1 },
  { origin: "FIH", destination: "BKO", via: "LFW", rfisc: "0C6", unitAmount: 132, currency: "USD", observedCount: 1 },
  { origin: "FIH", destination: "CKY", via: "LFW", rfisc: "0C3", unitAmount: 138, currency: "USD", observedCount: 1 },
  { origin: "FIH", destination: "JNB", via: "", rfisc: "0C3", unitAmount: 90, currency: "USD", observedCount: 2 },
  { origin: "FIH", destination: "NDJ", via: "LFW", rfisc: "0C6", unitAmount: 256, currency: "USD", observedCount: 1 },
  { origin: "FNA", destination: "ACC", via: "", rfisc: "0C3", unitAmount: 92, currency: "USD", observedCount: 4 },
  { origin: "FNA", destination: "LFW", via: "", rfisc: "OBT", unitAmount: 60, currency: "USD", observedCount: 1 },
  { origin: "LBV", destination: "BKO", via: "LFW", rfisc: "0C3", unitAmount: 80500, currency: "XAF", observedCount: 1 },
  { origin: "LBV", destination: "LFW", via: "", rfisc: "0C3", unitAmount: 46000, currency: "XAF", observedCount: 1 },
  { origin: "LBV", destination: "OUA", via: "LFW", rfisc: "0C3", unitAmount: 69000, currency: "XAF", observedCount: 1 },
  { origin: "LFW", destination: "ABJ", via: "", rfisc: "0BJ", unitAmount: 125000, currency: "XOF", observedCount: 1 },
  { origin: "LFW", destination: "ABV", via: "", rfisc: "OBT", unitAmount: 60, currency: "USD", observedCount: 1 },
  { origin: "LFW", destination: "BGF", via: "", rfisc: "0C3", unitAmount: 94000, currency: "XOF", observedCount: 1 },
  { origin: "LFW", destination: "BGF", via: "", rfisc: "0C6", unitAmount: 130000, currency: "XOF", observedCount: 2 },
  { origin: "LFW", destination: "BKO", via: "", rfisc: "0C3", unitAmount: 46000, currency: "XOF", observedCount: 1 },
  { origin: "LFW", destination: "CKY", via: "", rfisc: "0C3", unitAmount: 69000, currency: "XOF", observedCount: 1 },
  { origin: "LFW", destination: "CKY", via: "", rfisc: "0C6", unitAmount: 96000, currency: "XOF", observedCount: 1 },
  { origin: "LFW", destination: "DLA", via: "", rfisc: "0C3", unitAmount: 48000, currency: "XOF", observedCount: 3 },
  { origin: "LFW", destination: "DLA", via: "", rfisc: "0C6", unitAmount: 66000, currency: "XOF", observedCount: 1 },
  { origin: "LFW", destination: "DSS", via: "", rfisc: "0BJ", unitAmount: 250000, currency: "XOF", observedCount: 2 },
  { origin: "LFW", destination: "DSS", via: "", rfisc: "0C3", unitAmount: 57500, currency: "XOF", observedCount: 2 },
  { origin: "LFW", destination: "DSS", via: "", rfisc: "0C6", unitAmount: 80000, currency: "XOF", observedCount: 3 },
  { origin: "LFW", destination: "LBV", via: "", rfisc: "0C3", unitAmount: 48000, currency: "XOF", observedCount: 2 },
  { origin: "LFW", destination: "LBV", via: "", rfisc: "0C6", unitAmount: 66000, currency: "XOF", observedCount: 6 },
  { origin: "LFW", destination: "NDJ", via: "", rfisc: "0C3", unitAmount: 94000, currency: "XOF", observedCount: 2 },
  { origin: "LFW", destination: "NDJ", via: "", rfisc: "0C6", unitAmount: 130000, currency: "XOF", observedCount: 5 },
  { origin: "LFW", destination: "RAI", via: "", rfisc: "0C3", unitAmount: 57500, currency: "XOF", observedCount: 1 },
  { origin: "LOS", destination: "FIH", via: "LFW", rfisc: "0C6", unitAmount: 170, currency: "USD", observedCount: 2 },
  { origin: "LOS", destination: "NDJ", via: "LFW", rfisc: "0C3", unitAmount: 184, currency: "USD", observedCount: 1 },
  { origin: "LOS", destination: "RAI", via: "LFW", rfisc: "0C3", unitAmount: 138, currency: "USD", observedCount: 1 },
  { origin: "LOS", destination: "ROB", via: "LFW", rfisc: "0C6", unitAmount: 165500, currency: "NGN", observedCount: 4 },
  { origin: "NBJ", destination: "BKO", via: "LFW", rfisc: "0C3", unitAmount: 150, currency: "USD", observedCount: 4 },
  { origin: "NBJ", destination: "CKY", via: "LFW", rfisc: "0C3", unitAmount: 150, currency: "USD", observedCount: 1 },
  { origin: "NBJ", destination: "LOS", via: "LFW", rfisc: "0C3", unitAmount: 100, currency: "USD", observedCount: 2 },
  { origin: "NBJ", destination: "NKC", via: "LFW", rfisc: "0F2", unitAmount: 100, currency: "USD", observedCount: 1 },
  { origin: "NBO", destination: "BJL", via: "LFW", rfisc: "0C3", unitAmount: 200, currency: "USD", observedCount: 5 },
  { origin: "NBO", destination: "BKO", via: "LFW", rfisc: "0C6", unitAmount: 250, currency: "USD", observedCount: 1 },
  { origin: "NBO", destination: "FNA", via: "LFW", rfisc: "0C3", unitAmount: 125, currency: "USD", observedCount: 5 },
  { origin: "NBO", destination: "FNA", via: "LFW", rfisc: "0C6", unitAmount: 175, currency: "USD", observedCount: 1 },
  { origin: "NBO", destination: "LFW", via: "", rfisc: "0C3", unitAmount: 200, currency: "USD", observedCount: 1 },
  { origin: "NDJ", destination: "NSI", via: "", rfisc: "0C3", unitAmount: 92000, currency: "XAF", observedCount: 1 },
  { origin: "NIM", destination: "DSS", via: "LFW", rfisc: "0C3", unitAmount: 57500, currency: "XOF", observedCount: 1 },
  { origin: "NSI", destination: "ABJ", via: "LFW", rfisc: "0C3", unitAmount: 69000, currency: "XAF", observedCount: 1 },
  { origin: "NSI", destination: "COO", via: "LFW", rfisc: "0C3", unitAmount: 34500, currency: "XAF", observedCount: 1 },
  { origin: "NSI", destination: "LFW", via: "", rfisc: "0C6", unitAmount: 64000, currency: "XAF", observedCount: 1 },
  { origin: "OUA", destination: "LFW", via: "", rfisc: "0C3", unitAmount: 34500, currency: "XOF", observedCount: 2 },
  { origin: "OUA", destination: "SSG", via: "LFW", rfisc: "0C3", unitAmount: 69000, currency: "XOF", observedCount: 1 },
  { origin: "OXB", destination: "ABJ", via: "LFW", rfisc: "0C3", unitAmount: 69000, currency: "XOF", observedCount: 3 },
  { origin: "OXB", destination: "ABJ", via: "LFW", rfisc: "0C6", unitAmount: 96000, currency: "XOF", observedCount: 1 },
  { origin: "OXB", destination: "OXB", via: "DSS", rfisc: "02W", unitAmount: 50, currency: "USD", observedCount: 2 },
  { origin: "PNR", destination: "BKO", via: "LFW", rfisc: "0C3", unitAmount: 57500, currency: "XAF", observedCount: 1 },
  { origin: "PNR", destination: "NKC", via: "LFW", rfisc: "0C3", unitAmount: 92000, currency: "XAF", observedCount: 1 },
];

const SEED_EPOCH_ISO = "2026-12-23T00:00:00.000Z";

export function buildDefaultSjpmTariffGrid(): EmdTariffRule[] {
  return RAW_SJPM_SEEDS.map((r) => {
    const info = getRfiscCatalogInfo(r.rfisc);
    return {
      id: buildTariffRuleId(r.origin, r.destination, r.rfisc),
      origin: r.origin,
      destination: r.destination,
      via: r.via,
      rfisc: r.rfisc,
      serviceLabel: info.labelFr,
      category: info.category,
      unitAmount: r.unitAmount,
      currency: r.currency,
      source: "SEED_SJPM",
      observedCount: r.observedCount,
      updatedAt: SEED_EPOCH_ISO,
    };
  });
}

export const DEFAULT_SJPM_TARIFF_GRID: EmdTariffRule[] =
  buildDefaultSjpmTariffGrid();

const DEFAULT_SEED_MAP = new Map<string, EmdTariffRule>(
  DEFAULT_SJPM_TARIFF_GRID.map((r) => [r.id, r])
);

export function getDefaultSeedRuleById(id: string): EmdTariffRule | undefined {
  return DEFAULT_SEED_MAP.get(id);
}

function sortTariffRules(rules: EmdTariffRule[]): EmdTariffRule[] {
  return [...rules].sort(
    (a, b) =>
      a.origin.localeCompare(b.origin) ||
      a.destination.localeCompare(b.destination) ||
      a.rfisc.localeCompare(b.rfisc)
  );
}

export function loadEmdTariffGrid(): EmdTariffRule[] {
  const defaults = buildDefaultSjpmTariffGrid();
  if (typeof window === "undefined") return defaults;
  try {
    const raw = idbGetItem(EMD_TARIFF_GRID_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaults;

    const clean: EmdTariffRule[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const origin = String(item.origin || "")
        .trim()
        .toUpperCase()
        .slice(0, 3);
      const destination = String(item.destination || "")
        .trim()
        .toUpperCase()
        .slice(0, 3);
      const rfisc = String(item.rfisc || "")
        .trim()
        .toUpperCase();
      const currency = String(item.currency || "XOF")
        .trim()
        .toUpperCase()
        .slice(0, 3);
      const unitAmount = Number(item.unitAmount);
      if (
        origin.length !== 3 ||
        destination.length !== 3 ||
        !rfisc ||
        currency.length !== 3 ||
        !Number.isFinite(unitAmount) ||
        unitAmount < 0
      ) {
        continue;
      }
      const id = buildTariffRuleId(origin, destination, rfisc);
      if (seen.has(id)) continue;
      seen.add(id);
      const info = getRfiscCatalogInfo(rfisc);
      const seed = DEFAULT_SEED_MAP.get(id);
      const source: EmdTariffSource =
        item.source === "EDITED" || item.source === "CUSTOM" || item.source === "SEED_SJPM"
          ? item.source
          : seed
          ? "EDITED"
          : "CUSTOM";
      clean.push({
        id,
        origin,
        destination,
        via: String(item.via || "").trim().toUpperCase(),
        rfisc,
        serviceLabel: String(item.serviceLabel || info.labelFr).trim(),
        category: (item.category as EmdTariffServiceCategory) || info.category,
        unitAmount,
        currency,
        source,
        observedCount: Number.isFinite(Number(item.observedCount))
          ? Number(item.observedCount)
          : seed?.observedCount || 0,
        updatedAt: String(item.updatedAt || new Date().toISOString()),
        notes: item.notes ? String(item.notes).trim() : undefined,
      });
    }
    return clean.length > 0 ? sortTariffRules(clean) : defaults;
  } catch {
    return defaults;
  }
}

export function saveEmdTariffGrid(rules: EmdTariffRule[]): EmdTariffRule[] {
  const sorted = sortTariffRules(rules);
  if (typeof window !== "undefined") {
    try {
      idbSetItem(EMD_TARIFF_GRID_STORAGE_KEY, JSON.stringify(sorted));
      window.dispatchEvent(new CustomEvent(EMD_TARIFF_GRID_UPDATED_EVENT));
    } catch {
      // Ignore storage quota errors
    }
  }
  return sorted;
}

export function upsertEmdTariffRule(
  currentRules: EmdTariffRule[],
  input: {
    origin: string;
    destination: string;
    via?: string;
    rfisc: string;
    serviceLabel?: string;
    unitAmount: number;
    currency: string;
    notes?: string;
  }
): EmdTariffRule[] {
  const origin = input.origin.trim().toUpperCase().slice(0, 3);
  const destination = input.destination.trim().toUpperCase().slice(0, 3);
  const rfisc = input.rfisc.trim().toUpperCase();
  const currency = input.currency.trim().toUpperCase().slice(0, 3);
  const id = buildTariffRuleId(origin, destination, rfisc);
  const info = getRfiscCatalogInfo(rfisc);
  const seed = DEFAULT_SEED_MAP.get(id);
  const existing = currentRules.find((r) => r.id === id);

  let source: EmdTariffSource = "CUSTOM";
  if (seed) {
    const matchesSeed =
      Math.abs(seed.unitAmount - input.unitAmount) < 0.001 &&
      seed.currency === currency &&
      (seed.via || "") === (input.via || "").trim().toUpperCase();
    source = matchesSeed ? "SEED_SJPM" : "EDITED";
  }

  const nextRule: EmdTariffRule = {
    id,
    origin,
    destination,
    via: (input.via ?? existing?.via ?? seed?.via ?? "").trim().toUpperCase(),
    rfisc,
    serviceLabel: (
      input.serviceLabel ||
      existing?.serviceLabel ||
      info.labelFr
    ).trim(),
    category: existing?.category || info.category,
    unitAmount: ZERO_DECIMAL_CURRENCIES.has(currency)
      ? Math.round(input.unitAmount)
      : Number(input.unitAmount.toFixed(2)),
    currency,
    source,
    observedCount: existing?.observedCount ?? seed?.observedCount ?? 0,
    updatedAt: new Date().toISOString(),
    notes: input.notes?.trim() || undefined,
  };

  const without = currentRules.filter((r) => r.id !== id);
  return saveEmdTariffGrid([...without, nextRule]);
}

export function deleteEmdTariffRule(
  currentRules: EmdTariffRule[],
  ruleId: string
): EmdTariffRule[] {
  const filtered = currentRules.filter((r) => r.id !== ruleId);
  return saveEmdTariffGrid(filtered);
}

export function resetSingleTariffRule(
  currentRules: EmdTariffRule[],
  ruleId: string
): EmdTariffRule[] {
  const seed = DEFAULT_SEED_MAP.get(ruleId);
  if (!seed) return currentRules;
  const without = currentRules.filter((r) => r.id !== ruleId);
  return saveEmdTariffGrid([...without, { ...seed }]);
}

export function resetEmdTariffGrid(): EmdTariffRule[] {
  const defaults = buildDefaultSjpmTariffGrid();
  if (typeof window !== "undefined") {
    try {
      idbRemoveItem(EMD_TARIFF_GRID_STORAGE_KEY);
      window.dispatchEvent(new CustomEvent(EMD_TARIFF_GRID_UPDATED_EVENT));
    } catch {
      // Ignore
    }
  }
  return defaults;
}

export interface ExtractedEmdRouteService {
  origin: string;
  destination: string;
  via: string;
  routeLabel: string;
  segments: string[];
  rfisc: string;
  subCode: string;
  quantity: number;
}

function parseOriginDestFromValueCalc(valueCalc?: string): {
  origin: string;
  destination: string;
  via: string;
} | null {
  if (!valueCalc) return null;
  const clean = valueCalc.trim().toUpperCase();
  const fareIdx = clean.search(/\d/);
  const routePart = (fareIdx >= 0 ? clean.slice(0, fareIdx) : clean).trim();
  const tokens = routePart
    .split(/\s+/)
    .map((t) => t.replace(/^X\//, "").trim())
    .filter((t) => /^[A-Z]{3}$/.test(t) && t !== "KP");
  if (tokens.length < 2) return null;
  const normalizeCityToAirport = (code: string) =>
    code === "DKR" ? "DSS" : code;
  const origin = normalizeCityToAirport(tokens[0]);
  const destination = normalizeCityToAirport(tokens[tokens.length - 1]);
  const via =
    tokens.length > 2
      ? tokens
          .slice(1, -1)
          .map(normalizeCityToAirport)
          .join("-")
      : "";
  return { origin, destination, via };
}

export function extractEmdRouteAndService(
  detail: EmdDocumentDetail
): ExtractedEmdRouteService {
  const coupons = detail.coupons || [];
  const validSegs: Array<{
    route: string;
    couponNumber: string;
    rfisc: string;
    subCode: string;
    quantity: number;
  }> = [];

  for (let i = 0; i < coupons.length; i++) {
    const c = coupons[i];
    const cleanRoute = (c.route || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z]/g, "");
    const rfisc = (c.rfisc || "").trim().toUpperCase();
    const subCode = (c.reasonForIssuanceSubCode || "").trim();
    const qty = c.quantity && c.quantity > 0 ? c.quantity : 1;
    validSegs.push({
      route: cleanRoute.length === 6 ? cleanRoute : "",
      couponNumber: c.couponNumber || String(i + 1).padStart(2, "0"),
      rfisc,
      subCode,
      quantity: qty,
    });
  }

  const routeSegs = validSegs.filter((s) => s.route.length === 6);
  let origin = "";
  let destination = "";
  let via = "";
  const segments = routeSegs.map((s) => s.route);

  if (routeSegs.length > 0) {
    origin = routeSegs[0].route.slice(0, 3);
    destination = routeSegs[routeSegs.length - 1].route.slice(3, 6);
    if (routeSegs.length > 1) {
      via = routeSegs
        .slice(0, -1)
        .map((s) => s.route.slice(3, 6))
        .filter(Boolean)
        .join("-");
    }
  } else {
    const fromCalc = parseOriginDestFromValueCalc(detail.valueCalc);
    if (fromCalc) {
      origin = fromCalc.origin;
      destination = fromCalc.destination;
      via = fromCalc.via;
    }
  }

  let rfisc =
    validSegs.find((s) => s.rfisc && /^[A-Z0-9]{2,4}$/.test(s.rfisc))?.rfisc ||
    "";
  const subCode =
    validSegs.find((s) => s.subCode)?.subCode ||
    detail.tktDocument?.rfi_txt ||
    detail.tktDocument?.ob_fee_desc_text ||
    "";

  if (!rfisc && subCode) {
    const prefix = subCode.match(/^([A-Z0-9]{3})\//i);
    if (prefix) rfisc = prefix[1].toUpperCase();
    else if (/32\s*KG|UPTO70LB/i.test(subCode)) rfisc = "0C6";
    else if (/23\s*KG|UPTO50LB/i.test(subCode)) rfisc = "0C3";
  }
  if (!rfisc && detail.tktDocument) {
    rfisc = (
      detail.tktDocument.rfi_code ||
      detail.tktDocument.ob_fee_pricing_code ||
      ""
    )
      .trim()
      .toUpperCase();
  }

  // Deduplicate quantity across connecting legs (e.g. DSSLFW qty=2 + LFWBGF qty=2 => qty=2)
  // while summing distinct coupons on the exact same leg.
  const qtyByRoute = new Map<string, Map<string, number>>();
  validSegs.forEach((s, idx) => {
    const rKey = s.route || "__NO_ROUTE__";
    const cKey = s.couponNumber || `IDX-${idx}`;
    let cMap = qtyByRoute.get(rKey);
    if (!cMap) {
      cMap = new Map<string, number>();
      qtyByRoute.set(rKey, cMap);
    }
    cMap.set(cKey, Math.max(cMap.get(cKey) || 0, s.quantity));
  });

  let quantity = 1;
  if (qtyByRoute.size > 0) {
    let maxQty = 0;
    for (const [rKey, cMap] of qtyByRoute.entries()) {
      const vals = Array.from(cMap.values());
      const routeQty =
        rKey === "__NO_ROUTE__"
          ? Math.max(...vals)
          : vals.reduce((sum, v) => sum + v, 0);
      maxQty = Math.max(maxQty, routeQty);
    }
    if (maxQty > 0) quantity = maxQty;
  }

  const routeLabel =
    origin && destination
      ? via
        ? `${origin}-${via}-${destination}`
        : `${origin}-${destination}`
      : segments.join(" → ") || "—";

  return {
    origin,
    destination,
    via,
    routeLabel,
    segments,
    rfisc,
    subCode,
    quantity,
  };
}

export type EmdTariffAuditStatus =
  | "MATCH"
  | "UNDERPAID"
  | "OVERPAID"
  | "MISSING_RULE"
  | "MISSING_DATA";

export interface EmdTariffAuditResult {
  emdNumber: string;
  detail: EmdDocumentDetail;
  extracted: ExtractedEmdRouteService;
  status: EmdTariffAuditStatus;
  matchedRule?: EmdTariffRule;
  reverseRuleHint?: EmdTariffRule;
  expectedUnitAmount: number | null;
  expectedTotalAmount: number | null;
  expectedCurrency: string | null;
  paidValue?: EmdMonetaryValue;
  paidSource: "BASE_VALUE" | "TOTAL_VALUE" | "NONE";
  paidInRuleCurrency: number | null;
  observedUnitAmount: number | null;
  observedUnitCurrency: string | null;
  varianceRuleCurrency: number | null;
  varianceDisplayCurrency: number | null;
  variancePct: number | null;
  usedFxConversion: boolean;
  isUsed: boolean;
  statusCode: string;
  issuingStation: string;
  issuingAgent: string;
  usageDate: string;
  issueDate: string;
  flightLabels: string[];
}

export interface EmdTariffAuditSummary {
  totalAudited: number;
  matchedCount: number;
  underpaidCount: number;
  overpaidCount: number;
  discrepancyCount: number;
  missingRuleCount: number;
  missingDataCount: number;
  totalUnderpaidDisplay: number;
  totalOverpaidDisplay: number;
  netVarianceDisplay: number;
  displayCurrency: string;
}

export function buildTariffRuleMap(
  rules: EmdTariffRule[]
): Map<string, EmdTariffRule> {
  const map = new Map<string, EmdTariffRule>();
  for (const r of rules) {
    map.set(r.id, r);
  }
  return map;
}

export function auditEmdAgainstTariffGrid(
  detail: EmdDocumentDetail,
  ruleMap: Map<string, EmdTariffRule>,
  xofRates: Record<string, number> = DEFAULT_XOF_RATES,
  displayCurrency = "XOF",
  usageIndex?: TicketUsageIndex,
  manifestFlights: string[] = []
): EmdTariffAuditResult {
  const emdNumber = normalizeEmdNumber(detail.emdNumber);
  const extracted = extractEmdRouteAndService(detail);
  const issuance = getEmdIssuanceInfo(detail);
  const usage = resolveEmdUsageInfo(detail, usageIndex);

  const paidBase =
    detail.baseValue && Number.isFinite(detail.baseValue.amount) && detail.baseValue.amount > 0
      ? detail.baseValue
      : undefined;
  const paidTotal =
    detail.totalValue && Number.isFinite(detail.totalValue.amount) && detail.totalValue.amount > 0
      ? detail.totalValue
      : undefined;

  const paidValue = paidBase || paidTotal;
  const paidSource: EmdTariffAuditResult["paidSource"] = paidBase
    ? "BASE_VALUE"
    : paidTotal
    ? "TOTAL_VALUE"
    : "NONE";

  const observedUnitCurrency = paidValue?.currency?.trim().toUpperCase() || null;
  const observedUnitAmount =
    paidValue && extracted.quantity > 0
      ? ZERO_DECIMAL_CURRENCIES.has(observedUnitCurrency || "XOF")
        ? Math.round(paidValue.amount / extracted.quantity)
        : Number((paidValue.amount / extracted.quantity).toFixed(2))
      : null;

  const baseResult = {
    emdNumber,
    detail,
    extracted,
    paidValue,
    paidSource,
    observedUnitAmount,
    observedUnitCurrency,
    isUsed: usage.isUsed,
    statusCode: usage.statusCode,
    issuingStation: issuance.issuingStation || "",
    issuingAgent: issuance.issuingAgent || "",
    usageDate: usage.usageDateKey !== "N/D" ? usage.usageDateKey : detail.dateOfIssue || "—",
    issueDate: detail.dateOfIssue || "—",
    flightLabels: manifestFlights,
  };

  if (
    !extracted.origin ||
    !extracted.destination ||
    !extracted.rfisc ||
    !paidValue
  ) {
    return {
      ...baseResult,
      status: "MISSING_DATA",
      expectedUnitAmount: null,
      expectedTotalAmount: null,
      expectedCurrency: null,
      paidInRuleCurrency: null,
      varianceRuleCurrency: null,
      varianceDisplayCurrency: null,
      variancePct: null,
      usedFxConversion: false,
    };
  }

  const ruleId = buildTariffRuleId(
    extracted.origin,
    extracted.destination,
    extracted.rfisc
  );
  const matchedRule = ruleMap.get(ruleId);
  const reverseRuleHint = !matchedRule
    ? ruleMap.get(
        buildTariffRuleId(
          extracted.destination,
          extracted.origin,
          extracted.rfisc
        )
      )
    : undefined;

  if (!matchedRule) {
    return {
      ...baseResult,
      status: "MISSING_RULE",
      reverseRuleHint,
      expectedUnitAmount: null,
      expectedTotalAmount: null,
      expectedCurrency: null,
      paidInRuleCurrency: null,
      varianceRuleCurrency: null,
      varianceDisplayCurrency: null,
      variancePct: null,
      usedFxConversion: false,
    };
  }

  const expectedCurrency = matchedRule.currency.trim().toUpperCase();
  const expectedUnitAmount = matchedRule.unitAmount;
  const expectedTotalAmount = ZERO_DECIMAL_CURRENCIES.has(expectedCurrency)
    ? Math.round(expectedUnitAmount * extracted.quantity)
    : Number((expectedUnitAmount * extracted.quantity).toFixed(2));

  const paidCurrency = paidValue.currency.trim().toUpperCase();
  const isSameOrXofXafParity =
    paidCurrency === expectedCurrency ||
    ((paidCurrency === "XOF" || paidCurrency === "XAF") &&
      (expectedCurrency === "XOF" || expectedCurrency === "XAF"));

  const usedFxConversion = !isSameOrXofXafParity;
  const paidInRuleCurrency = isSameOrXofXafParity
    ? paidValue.amount
    : convertAmountBetweenCurrencies(
        paidValue.amount,
        paidCurrency,
        expectedCurrency,
        xofRates
      );

  if (paidInRuleCurrency === null) {
    return {
      ...baseResult,
      status: "MISSING_DATA",
      matchedRule,
      expectedUnitAmount,
      expectedTotalAmount,
      expectedCurrency,
      paidInRuleCurrency: null,
      varianceRuleCurrency: null,
      varianceDisplayCurrency: null,
      variancePct: null,
      usedFxConversion: true,
    };
  }

  const rawVariance = paidInRuleCurrency - expectedTotalAmount;
  const varianceRuleCurrency = ZERO_DECIMAL_CURRENCIES.has(expectedCurrency)
    ? Math.round(rawVariance)
    : Number(rawVariance.toFixed(2));

  const varianceDisplayCurrency = convertAmountBetweenCurrencies(
    varianceRuleCurrency,
    expectedCurrency,
    displayCurrency,
    xofRates
  );

  const variancePct =
    expectedTotalAmount > 0
      ? Number(((varianceRuleCurrency / expectedTotalAmount) * 100).toFixed(2))
      : null;

  // Tolerance: ignore tiny rounding on decimal currencies or minor FX drift (<= 1% if FX converted)
  const baseTolerance = ZERO_DECIMAL_CURRENCIES.has(expectedCurrency) ? 5 : 0.5;
  const fxTolerance = usedFxConversion
    ? Math.max(baseTolerance, expectedTotalAmount * 0.015)
    : baseTolerance;

  let status: EmdTariffAuditStatus = "MATCH";
  if (varianceRuleCurrency < -fxTolerance) {
    status = "UNDERPAID";
  } else if (varianceRuleCurrency > fxTolerance) {
    status = "OVERPAID";
  }

  return {
    ...baseResult,
    status,
    matchedRule,
    expectedUnitAmount,
    expectedTotalAmount,
    expectedCurrency,
    paidInRuleCurrency,
    varianceRuleCurrency,
    varianceDisplayCurrency,
    variancePct,
    usedFxConversion,
  };
}

export function summarizeTariffAuditResults(
  results: EmdTariffAuditResult[],
  displayCurrency = "XOF"
): EmdTariffAuditSummary {
  let matchedCount = 0;
  let underpaidCount = 0;
  let overpaidCount = 0;
  let missingRuleCount = 0;
  let missingDataCount = 0;
  let totalUnderpaidDisplay = 0;
  let totalOverpaidDisplay = 0;

  for (const r of results) {
    switch (r.status) {
      case "MATCH":
        matchedCount++;
        break;
      case "UNDERPAID":
        underpaidCount++;
        if (r.varianceDisplayCurrency !== null) {
          totalUnderpaidDisplay += Math.abs(r.varianceDisplayCurrency);
        }
        break;
      case "OVERPAID":
        overpaidCount++;
        if (r.varianceDisplayCurrency !== null) {
          totalOverpaidDisplay += Math.abs(r.varianceDisplayCurrency);
        }
        break;
      case "MISSING_RULE":
        missingRuleCount++;
        break;
      case "MISSING_DATA":
        missingDataCount++;
        break;
    }
  }

  const isZero = ZERO_DECIMAL_CURRENCIES.has(displayCurrency.toUpperCase());
  const roundDisp = (n: number) => (isZero ? Math.round(n) : Number(n.toFixed(2)));

  return {
    totalAudited: results.length,
    matchedCount,
    underpaidCount,
    overpaidCount,
    discrepancyCount: underpaidCount + overpaidCount,
    missingRuleCount,
    missingDataCount,
    totalUnderpaidDisplay: roundDisp(totalUnderpaidDisplay),
    totalOverpaidDisplay: roundDisp(totalOverpaidDisplay),
    netVarianceDisplay: roundDisp(totalOverpaidDisplay - totalUnderpaidDisplay),
    displayCurrency: displayCurrency.toUpperCase(),
  };
}

export function exportEmdTariffGridToExcel(
  rules: EmdTariffRule[],
  language: "fr" | "en" = "fr"
): void {
  const rows = rules.map((r) => ({
    [language === "fr" ? "Origine" : "Origin"]: r.origin,
    [language === "fr" ? "Destination" : "Destination"]: r.destination,
    Via: r.via || "-",
    RFISC: r.rfisc,
    [language === "fr" ? "Prestation" : "Service"]: r.serviceLabel,
    [language === "fr" ? "Tarif Unitaire" : "Unit Tariff"]: r.unitAmount,
    [language === "fr" ? "Devise" : "Currency"]: r.currency,
    Source: r.source,
    [language === "fr" ? "EMDs SJPM observés" : "SJPM Observed"]: r.observedCount,
    Notes: r.notes || "",
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    ws,
    language === "fr" ? "Grille Tarifs" : "Tariff Grid"
  );
  XLSX.writeFile(wb, `GRILLE_TARIFS_EXCEDENTS_EMD.xlsx`);
}

export function exportEmdPaymentAuditToExcel(
  rows: EmdTariffAuditResult[],
  displayCurrency: string,
  language: "fr" | "en" = "fr"
): void {
  const fr = language === "fr";
  const statusLabel = (s: EmdTariffAuditStatus) => {
    switch (s) {
      case "MATCH":
        return fr ? "Conforme" : "Match";
      case "UNDERPAID":
        return fr ? "Sous-payé (Écart -)" : "Underpaid (-)";
      case "OVERPAID":
        return fr ? "Surpayé (Écart +)" : "Overpaid (+)";
      case "MISSING_RULE":
        return fr ? "Hors grille" : "Missing rule";
      default:
        return fr ? "Données incomplètes" : "Incomplete";
    }
  };

  const data = rows.map((r) => ({
    [fr ? "N° EMD" : "EMD No."]: r.emdNumber,
    [fr ? "Statut EMD" : "EMD Status"]: r.statusCode,
    [fr ? "Passager" : "Passenger"]: r.detail.passengerName || "-",
    PNR: r.detail.pnr || "-",
    [fr ? "Date" : "Date"]: r.usageDate,
    [fr ? "Station" : "Station"]: r.issuingStation || "-",
    [fr ? "Tronçon (O&D)" : "Route (O&D)"]:
      r.extracted.origin && r.extracted.destination
        ? `${r.extracted.origin}-${r.extracted.destination}`
        : r.extracted.routeLabel,
    Via: r.extracted.via || "-",
    RFISC: r.extracted.rfisc || "-",
    [fr ? "Qté" : "Qty"]: r.extracted.quantity,
    [fr ? "Tarif Unitaire Grille" : "Grid Unit Tariff"]:
      r.expectedUnitAmount ?? "-",
    [fr ? "Attendu Total" : "Expected Total"]: r.expectedTotalAmount ?? "-",
    [fr ? "Devise Grille" : "Grid Currency"]: r.expectedCurrency || "-",
    [fr ? "Payé (Base EMD)" : "Paid (EMD Base)"]: r.paidValue?.amount ?? "-",
    [fr ? "Devise Payée" : "Paid Currency"]: r.paidValue?.currency || "-",
    [fr ? "Écart (Devise Grille)" : "Variance (Grid Cur)"]:
      r.varianceRuleCurrency ?? "-",
    [fr ? `Écart (${displayCurrency})` : `Variance (${displayCurrency})`]:
      r.varianceDisplayCurrency ?? "-",
    [fr ? "Écart %" : "Variance %"]:
      r.variancePct !== null ? `${r.variancePct}%` : "-",
    [fr ? "Verdict Audit" : "Audit Verdict"]: statusLabel(r.status),
  }));

  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    ws,
    fr ? "Audit Écarts EMD" : "EMD Payment Audit"
  );
  XLSX.writeFile(wb, `AUDIT_ECARTS_PAIEMENTS_EMD_${displayCurrency}.xlsx`);
}

export function exportEmdPaymentAuditToPDF(
  rows: EmdTariffAuditResult[],
  summary: EmdTariffAuditSummary,
  displayCurrency: string,
  locale = "fr-FR",
  language: "fr" | "en" = "fr"
): void {
  const fr = language === "fr";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFillColor(50, 27, 10);
  doc.rect(0, 0, pageWidth, 28, "F");
  doc.setFillColor(232, 156, 29);
  doc.rect(0, 28, pageWidth, 2, "F");

  doc.setTextColor(247, 186, 66);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(
    sanitizePdfText(
      fr
        ? "ASKY AIRLINES - AUDIT DES ECARTS DE PAIEMENTS EMD"
        : "ASKY AIRLINES - EMD PAYMENT VARIANCE AUDIT"
    ),
    14,
    12
  );

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text(
    sanitizePdfText(
      fr
        ? `${summary.totalAudited} EMD(s) audites | ${summary.matchedCount} Conformes | ${summary.underpaidCount} Sous-payes (-${formatCurrencyAmount(summary.totalUnderpaidDisplay, displayCurrency, locale)}) | ${summary.overpaidCount} Surpayes (+${formatCurrencyAmount(summary.totalOverpaidDisplay, displayCurrency, locale)}) | ${summary.missingRuleCount} Hors grille`
        : `${summary.totalAudited} audited EMDs | ${summary.matchedCount} Match | ${summary.underpaidCount} Underpaid (-${formatCurrencyAmount(summary.totalUnderpaidDisplay, displayCurrency, locale)}) | ${summary.overpaidCount} Overpaid (+${formatCurrencyAmount(summary.totalOverpaidDisplay, displayCurrency, locale)}) | ${summary.missingRuleCount} Missing rule`
    ),
    14,
    21
  );

  const statusText = (s: EmdTariffAuditStatus) => {
    switch (s) {
      case "MATCH":
        return fr ? "Conforme" : "Match";
      case "UNDERPAID":
        return fr ? "Sous-paye" : "Underpaid";
      case "OVERPAID":
        return fr ? "Surpaye" : "Overpaid";
      case "MISSING_RULE":
        return fr ? "Hors grille" : "Missing rule";
      default:
        return fr ? "Incomplet" : "Incomplete";
    }
  };

  autoTable(doc, {
    startY: 34,
    head: [
      [
        sanitizePdfText(fr ? "N° EMD" : "EMD No."),
        sanitizePdfText(fr ? "Passager" : "Passenger"),
        "Statut",
        "Station",
        sanitizePdfText(fr ? "Troncon" : "Route"),
        "RFISC",
        sanitizePdfText(fr ? "Qte" : "Qty"),
        sanitizePdfText(fr ? "Attendu Grille" : "Grid Expected"),
        sanitizePdfText(fr ? "Paye EMD" : "EMD Paid"),
        sanitizePdfText(fr ? `Ecart (${displayCurrency})` : `Var (${displayCurrency})`),
        "Verdict",
      ],
    ],
    body: rows.map((r) => [
      sanitizePdfText(r.emdNumber),
      sanitizePdfText(r.detail.passengerName || "-"),
      sanitizePdfText(r.statusCode),
      sanitizePdfText(r.issuingStation || "-"),
      sanitizePdfText(
        r.extracted.origin && r.extracted.destination
          ? `${r.extracted.origin}-${r.extracted.destination}`
          : r.extracted.routeLabel
      ),
      sanitizePdfText(r.extracted.rfisc || "-"),
      String(r.extracted.quantity),
      sanitizePdfText(
        r.expectedTotalAmount !== null && r.expectedCurrency
          ? formatCurrencyAmount(r.expectedTotalAmount, r.expectedCurrency, locale)
          : "-"
      ),
      sanitizePdfText(
        r.paidValue
          ? formatCurrencyAmount(r.paidValue.amount, r.paidValue.currency, locale)
          : "-"
      ),
      sanitizePdfText(
        r.varianceDisplayCurrency !== null
          ? `${r.varianceDisplayCurrency > 0 ? "+" : ""}${formatCurrencyAmount(
              r.varianceDisplayCurrency,
              displayCurrency,
              locale
            )}`
          : "-"
      ),
      sanitizePdfText(statusText(r.status)),
    ]),
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [76, 40, 18], textColor: [247, 186, 66] },
    alternateRowStyles: { fillColor: [250, 247, 242] },
    didParseCell: (data) => {
      if (Array.isArray(data.cell.text)) {
        data.cell.text = data.cell.text.map((line) => sanitizePdfText(line));
      }
    },
  });

  doc.save(`AUDIT_ECARTS_PAIEMENTS_EMD_${displayCurrency}.pdf`);
}
