/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  TrendingUp,
  RotateCcw,
  FileText,
  FileDown,
  Layers,
  Plane,
  UserX,
  Search,
  FileSpreadsheet,
  Clock,
  Users,
  Gauge,
  Briefcase,
  Compass,
  LayoutGrid,
  Armchair,
  Globe,
  CreditCard,
  Loader2,
} from "lucide-react";
import { Bar3DProps, HorizontalBar3DShape, IsometricBar3DShape } from "../ui/Bar3DShapes";
import { dcsDateToIso } from "../ui/DateRangePicker";
import { Donut3DChart } from "../ui/Donut3DChart";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { PageLoader } from "../ui/PageLoader";
import { WebCheckinBadge } from "../ui/WebCheckinBadge";
import { ExpandableChartCard } from "../ui/ExpandableChartCard";
import { FlightBiMatrices } from "./FlightBiMatrices";

const FlightRouteMapModule = lazy(() =>
  import("./FlightRouteMapModule").then((m) => ({
    default: m.FlightRouteMapModule,
  }))
);
const FlightSeatOccupancyModule = lazy(() =>
  import("./FlightSeatOccupancyModule").then((m) => ({
    default: m.FlightSeatOccupancyModule,
  }))
);
const EmdAnalyticsModule = lazy(() =>
  import("./EmdAnalyticsModule").then((m) => ({
    default: m.EmdAnalyticsModule,
  }))
);
import {
  ResponsiveContainer,
  ComposedChart,
  BarChart,
  Bar,
  Line,
  Area,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
} from "recharts";
import {
  EmdDocumentDetail,
  FlightScheduleParseResult,
  FlightSegment,
  FlightStatusDetail,
  ManifestFlight,
  ManifestParseResult,
} from "../../types";
import { StoredManifestDayRecord } from "../../utils/manifestDb";
import {
  aggregateManifestFlights,
  getDcsFlightDateSortOrder,
  normalizeDcsFlightDate,
} from "../../utils/manifestParser";
import { formatIsoDateToDcs } from "../../utils/flightParser";
import {
  normalizeStatusFlightNumber,
  resolveFlightStatusDetail,
} from "../../utils/flightStatusParser";
import {
  clearStoredEmdDetails,
  loadStoredEmdDetails,
  saveStoredEmdDetails,
  upsertEmdDetails,
} from "../../utils/emdAudit";
import { useTktDocumentsEmdMap } from "../../utils/useTktDocumentsEmdMap";
import { EmdAnalyticsScopeContext } from "../../utils/emdAnalytics";
import {
  ForecastMethod,
  computeFullAviationAnalytics,
  computeTrafficForecast,
  formatMinutesAsDuration,
} from "../../utils/flightAnalytics";
import {
  exportBaggageAuditToExcel,
  exportBaggageAuditToPDF,
  exportFlightAnalyticsReportToCSV,
  exportFlightAnalyticsReportToExcel,
  exportFlightAnalyticsReportToPDF,
  exportNoShowReportToCSV,
  exportNoShowReportToExcel,
  exportNoShowReportToPDF,
  exportWebCheckinTableToExcel,
  exportWebCheckinTableToPDF,
} from "../../utils/flightStatsExport";
import { useLanguage } from "../../context/LanguageContext";
import { useTheme } from "../../context/ThemeContext";

export type BiLens =
  | "ALL"
  | "TRAFFIC"
  | "MAP"
  | "FLEET"
  | "CABIN_SEATS"
  | "WEB_CHECKIN"
  | "BAGGAGE"
  | "EMD"
  | "NOSHOW";

interface FlightAnalyticsDashboardViewProps {
  savedRecords: StoredManifestDayRecord[];
  activeManifest: ManifestParseResult | null;
  flightStatusDetails?: FlightStatusDetail[];
  scheduleData?: FlightScheduleParseResult | null;
  storedScheduleSegments?: FlightSegment[];
  focusedFlightNumber?: string;
  onGoToManifestUpload: () => void;
  onGoToSchedule?: () => void;
  activeLens?: BiLens;
  onChangeLens?: (lens: BiLens) => void;
}

type AircraftTimeChartMode = "CUMUL" | "DAILY" | "GANTT";

const CHART_COLORS = {
  eco: "#4F46E5", // Indigo 600
  biz: "#8B5CF6", // Violet 500
  capacity: "#0EA5E9", // Sky 500
  emptySeats: "#CBD5E1", // Slate 300
  loadFactor: "#10B981", // Emerald 500
  forecast: "#F59E0B", // Amber 500
  forecastBand: "#FDE68A", // Amber 200
  noShow: "#F43F5E", // Rose 500
  teal: "#14B8A6", // Teal 500
  blue: "#3B82F6", // Blue 500
  flightTime: "#0284C7", // Sky 600
  groundTime: "#F59E0B", // Amber 500
};

export const FlightAnalyticsDashboardView: React.FC<
  FlightAnalyticsDashboardViewProps
> = ({
  savedRecords,
  activeManifest,
  flightStatusDetails = [],
  scheduleData = null,
  storedScheduleSegments = [],
  focusedFlightNumber = "",
  onGoToManifestUpload,
  onGoToSchedule,
  activeLens: controlledActiveLens,
  onChangeLens,
}) => {
  const { language, locale, pick } = useLanguage();
  const { isDark } = useTheme();

  const [periodStart, setPeriodStart] = useState<string>(""); // ISO "YYYY-MM-DD"
  const [periodEnd, setPeriodEnd] = useState<string>(""); // ISO "YYYY-MM-DD"
  const [flightFilter, setFlightFilter] = useState<string>(
    focusedFlightNumber ? normalizeStatusFlightNumber(focusedFlightNumber) : "ALL"
  );
  const [originFilter, setOriginFilter] = useState<string>("ALL");
  const [aircraftFilter, setAircraftFilter] = useState<string>("ALL");

  // Forecasting Controls
  const [forecastHorizon, setForecastHorizon] = useState<7 | 14 | 30>(14);
  const [forecastMethod, setForecastMethod] = useState<ForecastMethod>("LINEAR");

  // No-Show, Baggage & Web Check-in Audit Controls
  const [noShowViewMode, setNoShowViewMode] = useState<"FLIGHTS" | "PASSENGERS">("FLIGHTS");
  const [noShowSearch, setNoShowSearch] = useState<string>("");
  const [baggageSearch, setBaggageSearch] = useState<string>("");
  const [baggageOnlyIssues, setBaggageOnlyIssues] = useState<boolean>(false);
  const [webCheckinTableMode, setWebCheckinTableMode] = useState<
    "BY_ORIGIN" | "BY_FLIGHT" | "BY_SEGMENT"
  >("BY_ORIGIN");
  const [webCheckinSearch, setWebCheckinSearch] = useState<string>("");

  // Aircraft & Flight Utilization Time Chart Controls
  const [aircraftTimeMode, setAircraftTimeMode] =
    useState<AircraftTimeChartMode>("CUMUL");
  const [flightTimeMode, setFlightTimeMode] =
    useState<AircraftTimeChartMode>("CUMUL");

  // BI Dashboard Lens & Tail Sort (Global View with charts only by default)
  const [internalBiLens, setInternalBiLens] = useState<BiLens>("ALL");
  const biLens = controlledActiveLens ?? internalBiLens;
  const [renderedBiLens, setRenderedBiLens] = useState<BiLens>(biLens);
  const setBiLens = (nextLens: BiLens) => {
    setInternalBiLens(nextLens);
    onChangeLens?.(nextLens);
  };

  useEffect(() => {
    if (renderedBiLens === biLens) return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setRenderedBiLens(biLens);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [biLens, renderedBiLens]);

  const isLensTransitioning = renderedBiLens !== biLens;
  const [tailSortMode, setTailSortMode] = useState<"PAX" | "LF">("PAX");
  const [wbStationSortMode, setWbStationSortMode] = useState<"VOL" | "RATE">("VOL");

  useEffect(() => {
    if (focusedFlightNumber) {
      setFlightFilter(normalizeStatusFlightNumber(focusedFlightNumber));
    }
  }, [focusedFlightNumber]);

  const hasInitializedDefaultDateRef = useRef<boolean>(false);

  const [rawEmdDetailsMap, setRawEmdDetailsMap] = useState<
    Record<string, EmdDocumentDetail>
  >(() => loadStoredEmdDetails());

  useEffect(() => {
    const syncEmd = () => setRawEmdDetailsMap(loadStoredEmdDetails());
    window.addEventListener("kp-emd-details-updated", syncEmd);
    window.addEventListener("storage", syncEmd);
    return () => {
      window.removeEventListener("kp-emd-details-updated", syncEmd);
      window.removeEventListener("storage", syncEmd);
    };
  }, []);

  const handleImportEmdDetails = (incoming: EmdDocumentDetail[]) => {
    setRawEmdDetailsMap((prev) => {
      const next = upsertEmdDetails(prev, incoming);
      saveStoredEmdDetails(next);
      return next;
    });
  };

  const handleClearEmdDetails = () => {
    clearStoredEmdDetails();
    setRawEmdDetailsMap({});
  };

  // Combined deduplicated flight corpus (DB + active manifest)
  const baseFlights = useMemo<ManifestFlight[]>(() => {
    const bucket: ManifestFlight[] = [];
    for (const rec of savedRecords) {
      bucket.push(...rec.data.flights);
    }
    if (activeManifest) {
      return aggregateManifestFlights([
        ...activeManifest.flights,
        ...bucket,
      ]).flights;
    }
    if (bucket.length === 0) return [];
    return aggregateManifestFlights(bucket).flights;
  }, [savedRecords, activeManifest]);

  const { enrichedMap: emdDetailsMap } = useTktDocumentsEmdMap(
    rawEmdDetailsMap,
    baseFlights
  );

  const effectiveScheduleSegments = useMemo(() => {
    const activeSegs = scheduleData?.segments || [];
    if (storedScheduleSegments.length === 0) return activeSegs;
    const seen = new Set<string>();
    const combined: FlightSegment[] = [];
    const pushSeg = (s: FlightSegment) => {
      const k = `${normalizeDcsFlightDate(s.date)}|${normalizeStatusFlightNumber(
        s.flightNumber
      )}|${(s.origin || "").trim().toUpperCase()}|${(
        s.destination || ""
      )
        .trim()
        .toUpperCase()}|${s.carrierType}`;
      if (seen.has(k)) return;
      seen.add(k);
      combined.push(s);
    };
    for (const s of activeSegs) pushSeg(s);
    for (const s of storedScheduleSegments) pushSeg(s);
    return combined;
  }, [scheduleData, storedScheduleSegments]);

  // Filter options derived from baseFlights + schedule + Tab 1 flightStatusDetails
  const filterMeta = useMemo(() => {
    const dateMap = new Map<string, number>();
    const fnSet = new Set<string>();
    const originSet = new Set<string>();
    const regOrEqSet = new Map<string, string>(); // value -> label

    for (const f of baseFlights) {
      const dk = normalizeDcsFlightDate(f.date);
      dateMap.set(dk, getDcsFlightDateSortOrder(dk, f.extractedYear));
      fnSet.add(normalizeStatusFlightNumber(f.flightNumber));
      if (f.origin) originSet.add(f.origin);

      const resolved = resolveFlightStatusDetail(
        f.flightNumber,
        dk,
        f.origin,
        flightStatusDetails
      );
      if (resolved.detail?.registration) {
        const reg = resolved.detail.registration;
        const eq = resolved.detail.aircraftType || f.aircraftType;
        regOrEqSet.set(`REG:${reg}`, `${reg} (${eq})`);
      }
    }

    const hasKpSched = effectiveScheduleSegments.some(
      (s) => s.carrierType !== "CODESHARE"
    );
    for (const s of effectiveScheduleSegments) {
      if (hasKpSched && s.carrierType === "CODESHARE") continue;
      const dk = normalizeDcsFlightDate(s.date);
      if (dk) dateMap.set(dk, getDcsFlightDateSortOrder(dk));
      const fn = normalizeStatusFlightNumber(s.flightNumber);
      if (fn) fnSet.add(fn);
      const orig = (s.origin || "").trim().toUpperCase();
      if (orig) originSet.add(orig);
    }

    for (const d of flightStatusDetails) {
      const dk = normalizeDcsFlightDate(d.date);
      if (dk) dateMap.set(dk, getDcsFlightDateSortOrder(dk));
      const fn = normalizeStatusFlightNumber(d.flightNumber);
      if (fn) fnSet.add(fn);
      const orig = (d.origin || "").trim().toUpperCase();
      if (orig) originSet.add(orig);
      if (d.registration) {
        const eq = d.aircraftType || "ACFT";
        regOrEqSet.set(`REG:${d.registration}`, `${d.registration} (${eq})`);
      }
    }

    const datesAsc = Array.from(dateMap.entries())
      .sort((a, b) => a[1] - b[1])
      .map(([d, sortOrder]) => ({ date: d, sortOrder }));
    const datesDesc = [...datesAsc].reverse().map((x) => x.date);
    const flightNumbers = Array.from(fnSet).sort(
      (a, b) => (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0)
    );
    const origins = Array.from(originSet).sort();
    const aircraftOptions = Array.from(regOrEqSet.entries())
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label));

    return { datesAsc, datesDesc, flightNumbers, origins, aircraftOptions };
  }, [baseFlights, effectiveScheduleSegments, flightStatusDetails]);

  const availableIsoDates = useMemo(() => {
    const out = new Set<string>();
    for (const f of baseFlights) {
      const iso = dcsDateToIso(f.date, f.extractedYear);
      if (iso) out.add(iso);
    }
    for (const s of effectiveScheduleSegments) {
      const iso = dcsDateToIso(s.date);
      if (iso) out.add(iso);
    }
    for (const d of flightStatusDetails) {
      const iso = dcsDateToIso(d.date);
      if (iso) out.add(iso);
    }
    return Array.from(out).sort();
  }, [baseFlights, effectiveScheduleSegments, flightStatusDetails]);

  // Default Analytics Du / Au date fields to the latest available day
  useEffect(() => {
    if (hasInitializedDefaultDateRef.current) return;
    if (periodStart || periodEnd) {
      hasInitializedDefaultDateRef.current = true;
      return;
    }
    const latestIso = availableIsoDates[availableIsoDates.length - 1] || "";
    if (latestIso) {
      setPeriodStart(latestIso);
      setPeriodEnd(latestIso);
      hasInitializedDefaultDateRef.current = true;
    }
  }, [availableIsoDates, periodStart, periodEnd]);

  // Determine effective period bounds from Du / Au date inputs
  const effectiveDateRange = useMemo(() => {
    const parseIsoOrder = (iso: string): number | null => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
      const n = parseInt(iso.replace(/-/g, ""), 10);
      return Number.isFinite(n) ? n : null;
    };
    const s = periodStart ? parseIsoOrder(periodStart) : null;
    const e = periodEnd ? parseIsoOrder(periodEnd) : null;
    if (s === null && e === null) {
      return { active: false, minOrder: -Infinity, maxOrder: Infinity };
    }
    if (s !== null && e !== null) {
      return { active: true, minOrder: Math.min(s, e), maxOrder: Math.max(s, e) };
    }
    return {
      active: true,
      minOrder: s ?? -Infinity,
      maxOrder: e ?? Infinity,
    };
  }, [periodStart, periodEnd]);

  const scopedFlights = useMemo(() => {
    return baseFlights.filter((f) => {
      const dk = normalizeDcsFlightDate(f.date);
      const sortOrder = getDcsFlightDateSortOrder(dk, f.extractedYear);

      if (effectiveDateRange.active) {
        if (
          sortOrder < effectiveDateRange.minOrder ||
          sortOrder > effectiveDateRange.maxOrder
        ) {
          return false;
        }
      }

      if (
        flightFilter !== "ALL" &&
        normalizeStatusFlightNumber(f.flightNumber) !== flightFilter
      ) {
        return false;
      }

      if (originFilter !== "ALL" && f.origin !== originFilter) {
        return false;
      }

      if (aircraftFilter !== "ALL") {
        const resolved = resolveFlightStatusDetail(
          f.flightNumber,
          dk,
          f.origin,
          flightStatusDetails
        );
        if (aircraftFilter.startsWith("REG:")) {
          const targetReg = aircraftFilter.slice(4);
          if (resolved.detail?.registration !== targetReg) return false;
        }
      }

      return true;
    });
  }, [
    baseFlights,
    effectiveDateRange,
    flightFilter,
    originFilter,
    aircraftFilter,
    flightStatusDetails,
  ]);

  const scopedScheduleSegments = useMemo(() => {
    return effectiveScheduleSegments.filter((s) => {
      const dk = normalizeDcsFlightDate(s.date);
      const sortOrder = getDcsFlightDateSortOrder(dk);
      if (effectiveDateRange.active) {
        if (
          sortOrder < effectiveDateRange.minOrder ||
          sortOrder > effectiveDateRange.maxOrder
        ) {
          return false;
        }
      }
      const fn = normalizeStatusFlightNumber(s.flightNumber);
      if (flightFilter !== "ALL" && fn !== flightFilter) return false;
      const orig = (s.origin || "").trim().toUpperCase();
      if (originFilter !== "ALL" && orig !== originFilter) return false;
      if (aircraftFilter.startsWith("REG:")) {
        const targetReg = aircraftFilter.slice(4);
        const matchDetail =
          flightStatusDetails.find(
            (d) =>
              normalizeStatusFlightNumber(d.flightNumber) === fn &&
              normalizeDcsFlightDate(d.date) === dk &&
              (d.origin || "").trim().toUpperCase() === orig
          ) ||
          flightStatusDetails.find(
            (d) =>
              normalizeStatusFlightNumber(d.flightNumber) === fn &&
              normalizeDcsFlightDate(d.date) === dk &&
              Boolean(d.registration)
          );
        if (matchDetail?.registration !== targetReg) return false;
      }
      return true;
    });
  }, [
    effectiveScheduleSegments,
    effectiveDateRange,
    flightFilter,
    originFilter,
    aircraftFilter,
    flightStatusDetails,
  ]);

  const scopedStatusDetails = useMemo(() => {
    return flightStatusDetails.filter((d) => {
      const dk = normalizeDcsFlightDate(d.date);
      const sortOrder = getDcsFlightDateSortOrder(dk);
      if (effectiveDateRange.active) {
        if (
          sortOrder < effectiveDateRange.minOrder ||
          sortOrder > effectiveDateRange.maxOrder
        ) {
          return false;
        }
      }
      const fn = normalizeStatusFlightNumber(d.flightNumber);
      if (flightFilter !== "ALL" && fn !== flightFilter) return false;
      const orig = (d.origin || "").trim().toUpperCase();
      if (
        originFilter !== "ALL" &&
        orig !== originFilter &&
        !(d.legs || []).some((l) => l.station === originFilter)
      ) {
        return false;
      }
      if (aircraftFilter.startsWith("REG:")) {
        const targetReg = aircraftFilter.slice(4);
        if (d.registration !== targetReg) return false;
      }
      return true;
    });
  }, [
    flightStatusDetails,
    effectiveDateRange,
    flightFilter,
    originFilter,
    aircraftFilter,
  ]);

  const analytics = useMemo(
    () =>
      computeFullAviationAnalytics(
        scopedFlights,
        scopedFlights.length > 0 ? flightStatusDetails : scopedStatusDetails,
        scopedFlights.length > 0 ? effectiveScheduleSegments : scopedScheduleSegments,
        baseFlights
      ),
    [
      scopedFlights,
      flightStatusDetails,
      scopedStatusDetails,
      effectiveScheduleSegments,
      scopedScheduleSegments,
      baseFlights,
    ]
  );

  const emdScopeContext: EmdAnalyticsScopeContext = useMemo(
    () => ({
      restrictToFlightsScope: true,
      dateFilter:
        periodStart && periodEnd && periodStart === periodEnd
          ? formatIsoDateToDcs(periodStart) || null
          : null,
      hasFlightOrAircraftFilter: flightFilter !== "ALL" || aircraftFilter !== "ALL",
      originFilter,
    }),
    [periodStart, periodEnd, flightFilter, aircraftFilter, originFilter]
  );

  const forecast = useMemo(
    () =>
      computeTrafficForecast(
        analytics.dailySeries,
        forecastHorizon,
        forecastMethod
      ),
    [analytics.dailySeries, forecastHorizon, forecastMethod]
  );

  const hasActiveFilters =
    Boolean(periodStart || periodEnd) ||
    flightFilter !== "ALL" ||
    originFilter !== "ALL" ||
    aircraftFilter !== "ALL";

  const resetFilters = () => {
    hasInitializedDefaultDateRef.current = true;
    setPeriodStart("");
    setPeriodEnd("");
    setFlightFilter("ALL");
    setOriginFilter("ALL");
    setAircraftFilter("ALL");
  };

  // Chart Styling (Neutral modern palette, dark/light safe)
  const axisTickColor = isDark ? "#94A3B8" : "#475569";
  const gridStroke = isDark ? "rgba(148,163,184,0.16)" : "rgba(15,23,42,0.08)";
  const tooltipStyle = {
    backgroundColor: isDark ? "#0F172A" : "#FFFFFF",
    borderColor: isDark ? "#334155" : "#E2E8F0",
    borderRadius: "12px",
    color: isDark ? "#F8FAFC" : "#0F172A",
    fontSize: "12px",
    boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.25)",
  };

  const { kpis } = analytics;

  const cabinPieData = useMemo(
    () =>
      [
        {
          name: pick("Économie (Y)", "Economy (Y)"),
          value: kpis.traveledEco,
          color: CHART_COLORS.eco,
          detail: `${pick("Cap.", "Cap.")}: ${kpis.offeredEcoCapacity.toLocaleString(locale)} · LF: ${
            kpis.ecoLoadFactorPct !== null ? `${kpis.ecoLoadFactorPct}%` : "—"
          } · WB: ${kpis.webCheckinEco.toLocaleString(locale)}`,
        },
        {
          name: pick("Business (C)", "Business (C)"),
          value: kpis.traveledBiz,
          color: CHART_COLORS.biz,
          detail: `${pick("Cap.", "Cap.")}: ${kpis.offeredBizCapacity.toLocaleString(locale)} · LF: ${
            kpis.bizLoadFactorPct !== null ? `${kpis.bizLoadFactorPct}%` : "—"
          } · WB: ${kpis.webCheckinBiz.toLocaleString(locale)}`,
        },
      ].filter((d) => d.value > 0),
    [
      kpis.traveledEco,
      kpis.traveledBiz,
      kpis.offeredEcoCapacity,
      kpis.offeredBizCapacity,
      kpis.ecoLoadFactorPct,
      kpis.bizLoadFactorPct,
      kpis.webCheckinEco,
      kpis.webCheckinBiz,
      locale,
      pick,
    ]
  );

  const seatStatusPieData = useMemo(
    () =>
      [
        {
          name: pick("Transportés (Avec siège)", "Traveled (Seated)"),
          value: kpis.traveledTotal,
          color: CHART_COLORS.loadFactor,
          detail: `Y: ${kpis.traveledEco.toLocaleString(locale)} · C: ${kpis.traveledBiz.toLocaleString(locale)}`,
        },
        {
          name: pick("No-Show (Sans siège)", "No-Show (Unseated)"),
          value: kpis.noShowTotal,
          color: CHART_COLORS.noShow,
          detail: `Y: ${analytics.noShowReport.summary.noShowEco.toLocaleString(locale)} · C: ${analytics.noShowReport.summary.noShowBiz.toLocaleString(locale)} · ${kpis.noShowRatePct}%`,
        },
      ].filter((d) => d.value > 0),
    [
      kpis.traveledTotal,
      kpis.traveledEco,
      kpis.traveledBiz,
      kpis.noShowTotal,
      kpis.noShowRatePct,
      analytics.noShowReport.summary.noShowEco,
      analytics.noShowReport.summary.noShowBiz,
      locale,
      pick,
    ]
  );

  const demographicsBarData = useMemo(
    () => [
      { name: pick("Hommes (M)", "Men (M)"), count: kpis.maleCount, fill: "#3B82F6" },
      { name: pick("Femmes (F)", "Women (F)"), count: kpis.femaleCount, fill: "#8B5CF6" },
      { name: pick("Enfants (CHD)", "Children (CHD)"), count: kpis.childCount, fill: "#10B981" },
      { name: pick("Bébés (INF)", "Infants (INF)"), count: kpis.infantCount, fill: "#F59E0B" },
    ],
    [kpis.maleCount, kpis.femaleCount, kpis.childCount, kpis.infantCount, pick]
  );

  const baggageCompliancePieData = useMemo(() => {
    const compliant = Math.max(
      0,
      kpis.traveledTotal - kpis.uncoveredDeviations - kpis.coveredDeviations
    );
    return [
      {
        name: pick("Conformes", "Compliant"),
        value: compliant,
        color: CHART_COLORS.loadFactor,
        detail: `${pick("Franchise respectée", "Within allowance")}`,
      },
      {
        name: pick("Couverts EMD", "EMD Covered"),
        value: kpis.coveredDeviations,
        color: CHART_COLORS.capacity,
        detail: `${kpis.emdCount.toLocaleString(locale)} EMD (${kpis.emdPenetrationPct}%)`,
      },
      {
        name: pick("Écarts sans EMD", "Uncovered"),
        value: kpis.uncoveredDeviations,
        color: CHART_COLORS.noShow,
        detail: `${pick("À régulariser", "Uncovered excess")}`,
      },
      {
        name: pick("Poids manquant", "Missing weight"),
        value: kpis.missingBagWeightCount,
        color: CHART_COLORS.forecast,
        detail: `${pick("Pièces sans poids DCS", "Pieces missing DCS weight")}`,
      },
    ].filter((d) => d.value > 0);
  }, [
    kpis.traveledTotal,
    kpis.uncoveredDeviations,
    kpis.coveredDeviations,
    kpis.missingBagWeightCount,
    kpis.emdCount,
    kpis.emdPenetrationPct,
    locale,
    pick,
  ]);

  const equipmentPieData = useMemo(() => {
    const palette = ["#4F46E5", "#0EA5E9", "#10B981", "#F59E0B", "#8B5CF6", "#EC4899"];
    return analytics.equipmentSummary.map((eq, idx) => ({
      name: eq.equipmentType,
      value: eq.traveledTotal,
      color: palette[idx % palette.length],
      detail: `${eq.segmentsCount} ${pick("vols", "flts")} · ${eq.offeredSeats.toLocaleString(locale)} ${pick("sièges", "seats")} · LF: ${
        eq.loadFactorPct !== null ? `${eq.loadFactorPct}%` : "—"
      } · Y:${eq.traveledEco} / C:${eq.traveledBiz}`,
    }));
  }, [analytics.equipmentSummary, locale, pick]);

  const sortedTailUtilization = useMemo(() => {
    const rows = [...analytics.tailUtilization];
    if (tailSortMode === "LF") {
      rows.sort((a, b) => b.loadFactorPct - a.loadFactorPct || b.traveledTotal - a.traveledTotal);
    } else {
      rows.sort((a, b) => b.traveledTotal - a.traveledTotal);
    }
    return rows;
  }, [analytics.tailUtilization, tailSortMode]);

  const sortedWebCheckinStations = useMemo(() => {
    const rows = [...analytics.webCheckinStationBreakdown];
    if (wbStationSortMode === "RATE") {
      rows.sort(
        (a, b) =>
          b.webCheckinRatePct - a.webCheckinRatePct ||
          b.webCheckinCount - a.webCheckinCount
      );
    } else {
      rows.sort(
        (a, b) =>
          b.webCheckinCount - a.webCheckinCount ||
          b.webCheckinRatePct - a.webCheckinRatePct
      );
    }
    return rows;
  }, [analytics.webCheckinStationBreakdown, wbStationSortMode]);

  const baggageStationBreakdown = useMemo(() => {
    const map = new Map<
      string,
      {
        station: string;
        segmentsCount: number;
        traveledTotal: number;
        bagsCount: number;
        totalWeight: number;
        emdCount: number;
        uncoveredDeviations: number;
        missingBagWeightCount: number;
      }
    >();
    for (const seg of analytics.segmentMetrics) {
      const st = (seg.flight.origin || "N/D").trim().toUpperCase() || "N/D";
      const curr = map.get(st) || {
        station: st,
        segmentsCount: 0,
        traveledTotal: 0,
        bagsCount: 0,
        totalWeight: 0,
        emdCount: 0,
        uncoveredDeviations: 0,
        missingBagWeightCount: 0,
      };
      curr.segmentsCount += 1;
      curr.traveledTotal += seg.traveledTotal;
      curr.bagsCount += seg.bagsCount;
      curr.totalWeight += seg.totalWeight;
      curr.emdCount += seg.flight.emdCount;
      curr.uncoveredDeviations += seg.flight.baggageUncoveredDeviationsCount;
      curr.missingBagWeightCount += seg.flight.baggageMissingWeightCount || 0;
      map.set(st, curr);
    }
    return Array.from(map.values()).map((r) => ({
      ...r,
      totalWeightRounded: Math.round(r.totalWeight),
      avgKgPerBag:
        r.bagsCount > 0 ? Number((r.totalWeight / r.bagsCount).toFixed(1)) : 0,
      avgKgPerPax:
        r.traveledTotal > 0
          ? Number((r.totalWeight / r.traveledTotal).toFixed(1))
          : 0,
      avgBagsPerPax:
        r.traveledTotal > 0
          ? Number((r.bagsCount / r.traveledTotal).toFixed(2))
          : 0,
    }));
  }, [analytics.segmentMetrics]);

  const baggageStationsByWeight = useMemo(
    () =>
      [...baggageStationBreakdown].sort(
        (a, b) => b.totalWeight - a.totalWeight || b.bagsCount - a.bagsCount
      ),
    [baggageStationBreakdown]
  );

  const baggageStationsByCount = useMemo(
    () =>
      [...baggageStationBreakdown].sort(
        (a, b) => b.bagsCount - a.bagsCount || b.totalWeight - a.totalWeight
      ),
    [baggageStationBreakdown]
  );

  const filteredBaggageSegments = useMemo(() => {
    const q = baggageSearch.trim().toLowerCase();
    return analytics.segmentMetrics
      .filter((seg) => {
        if (
          baggageOnlyIssues &&
          seg.flight.baggageUncoveredDeviationsCount === 0 &&
          (seg.flight.baggageMissingWeightCount || 0) === 0
        ) {
          return false;
        }
        if (!q) return true;
        return [
          `${seg.flight.airline}${seg.cleanFlightNumber}`,
          seg.dateKey,
          seg.flight.origin,
          seg.flight.primaryDestination,
          seg.registration,
          seg.aircraftType,
        ]
          .join(" ")
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => b.totalWeight - a.totalWeight || b.sortOrder - a.sortOrder);
  }, [analytics.segmentMetrics, baggageSearch, baggageOnlyIssues]);

  const webCheckinChannelPieData = useMemo(
    () =>
      [
        {
          name: pick("Check-in En Ligne (WB)", "Web Check-in (WB)"),
          value: kpis.webCheckinTotal,
          color: "#2563EB",
          detail: `Y: ${kpis.webCheckinEco} (${kpis.webCheckinEcoRatePct}%) · C: ${kpis.webCheckinBiz} (${kpis.webCheckinBizRatePct}%) · Bag: ${kpis.webCheckinWithBagsCount}`,
        },
        {
          name: pick("Comptoir Aéroport", "Airport Counter"),
          value: kpis.airportCheckinTotal,
          color: isDark ? "#475569" : "#94A3B8",
          detail: `${pick("Locaux sans WB", "Local airport check-in")} (${(100 - kpis.webCheckinRatePct).toFixed(1)}%)`,
        },
      ].filter((d) => d.value > 0),
    [
      kpis.webCheckinTotal,
      kpis.airportCheckinTotal,
      kpis.webCheckinEco,
      kpis.webCheckinEcoRatePct,
      kpis.webCheckinBiz,
      kpis.webCheckinBizRatePct,
      kpis.webCheckinWithBagsCount,
      kpis.webCheckinRatePct,
      pick,
      isDark,
    ]
  );

  const webCheckinCabinBarData = useMemo(
    () => [
      {
        name: pick("Économie (Y)", "Economy (Y)"),
        wbCount: kpis.webCheckinEco,
        counterCount: Math.max(0, kpis.localTraveledEco - kpis.webCheckinEco),
        ratePct: kpis.webCheckinEcoRatePct,
      },
      {
        name: pick("Business (C)", "Business (C)"),
        wbCount: kpis.webCheckinBiz,
        counterCount: Math.max(0, kpis.localTraveledBiz - kpis.webCheckinBiz),
        ratePct: kpis.webCheckinBizRatePct,
      },
    ],
    [
      kpis.webCheckinEco,
      kpis.localTraveledEco,
      kpis.webCheckinEcoRatePct,
      kpis.webCheckinBiz,
      kpis.localTraveledBiz,
      kpis.webCheckinBizRatePct,
      pick,
    ]
  );

  const webCheckinTopFlightsData = useMemo(
    () =>
      [...analytics.flightNumberGroups]
        .sort((a, b) => b.webCheckinCount - a.webCheckinCount || b.traveledTotal - a.traveledTotal)
        .slice(0, 12)
        .map((fg) => ({
          name: `KP${fg.flightNumber}`,
          webCheckinCount: fg.webCheckinCount,
          airportCheckinCount: fg.airportCheckinCount,
          webCheckinRatePct: fg.webCheckinRatePct,
        })),
    [analytics.flightNumberGroups]
  );

  const filteredWbStations = useMemo(() => {
    const q = webCheckinSearch.trim().toLowerCase();
    if (!q) return analytics.webCheckinStationBreakdown;
    return analytics.webCheckinStationBreakdown.filter((s) =>
      s.origin.toLowerCase().includes(q)
    );
  }, [analytics.webCheckinStationBreakdown, webCheckinSearch]);

  const filteredWbFlights = useMemo(() => {
    const q = webCheckinSearch.trim().toLowerCase();
    const sorted = [...analytics.flightNumberGroups].sort(
      (a, b) => b.webCheckinCount - a.webCheckinCount || b.traveledTotal - a.traveledTotal
    );
    if (!q) return sorted;
    return sorted.filter((fg) =>
      [
        `${fg.airline}${fg.flightNumber}`,
        `KP${fg.flightNumber}`,
        fg.origins.join(" "),
        fg.destinations.join(" "),
      ]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [analytics.flightNumberGroups, webCheckinSearch]);

  const filteredWbSegments = useMemo(() => {
    const q = webCheckinSearch.trim().toLowerCase();
    const sorted = [...analytics.segmentMetrics].sort(
      (a, b) => b.webCheckinCount - a.webCheckinCount || b.sortOrder - a.sortOrder
    );
    if (!q) return sorted;
    return sorted.filter((seg) =>
      [
        seg.dateKey,
        `${seg.flight.airline}${seg.cleanFlightNumber}`,
        seg.flight.origin,
        seg.physicalDestination || seg.flight.primaryDestination,
        seg.aircraftType,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [analytics.segmentMetrics, webCheckinSearch]);

  const handleExportReport = (format: "CSV" | "EXCEL" | "PDF") => {
    const scopeParts: string[] = [pick("Base + Actif", "DB + Active")];
    if (periodStart || periodEnd) {
      scopeParts.push(`${periodStart || "..."} → ${periodEnd || "..."}`);
    }
    if (flightFilter !== "ALL") scopeParts.push(`KP${flightFilter}`);
    if (originFilter !== "ALL") scopeParts.push(originFilter);
    if (aircraftFilter !== "ALL") scopeParts.push(aircraftFilter);

    const summary = {
      scopeLabel: scopeParts.join(" · "),
      totalDays: kpis.totalDays,
      totalSegments: kpis.totalSegments,
      assignedSegments: kpis.assignedSegments,
      traveledTotal: kpis.traveledTotal,
      traveledEco: kpis.traveledEco,
      traveledBiz: kpis.traveledBiz,
      offeredTotalCapacity: kpis.offeredTotalCapacity,
      globalLoadFactorPct: kpis.globalLoadFactorPct,
      ecoLoadFactorPct: kpis.ecoLoadFactorPct,
      bizLoadFactorPct: kpis.bizLoadFactorPct,
      noShowTotal: kpis.noShowTotal,
      noShowRatePct: kpis.noShowRatePct,
      totalBags: kpis.totalBags,
      totalWeight: kpis.totalWeight,
      avgWeightPerPax: kpis.avgWeightPerPax,
      uncoveredDeviations: kpis.uncoveredDeviations,
      emdCount: kpis.emdCount,
      webCheckinTotal: kpis.webCheckinTotal,
      webCheckinRatePct: kpis.webCheckinRatePct,
    };

    const rows = analytics.flightNumberGroups.map((fg) => ({
      flightLabel: `${fg.airline} ${fg.flightNumber}`,
      origins: fg.origins.join("/"),
      destinations: fg.destinations.slice(0, 4).join("/"),
      tailNbr: fg.registrations.join("/") || fg.primaryRegistration || "",
      equipmentType: fg.primaryAircraftType || fg.equipmentHints[0] || "",
      seatCapacity: fg.avgCapacity,
      segmentsCount: fg.segmentsCount,
      traveledTotal: fg.traveledTotal,
      traveledEco: fg.traveledEco,
      traveledBiz: fg.traveledBiz,
      avgTraveled: fg.avgTraveled,
      loadFactorPct: fg.loadFactorPct,
      ecoLfPct: fg.ecoLfPct,
      bizLfPct: fg.bizLfPct,
      noShowTotal: fg.noShowTotal,
      noShowRatePct: fg.noShowRatePct,
      totalWeight: fg.totalWeight,
      avgWeightPerPax: fg.avgWeightPerPax,
      uncoveredDeviations: fg.uncoveredDeviations,
      emdCount: fg.emdCount,
      webCheckinCount: fg.webCheckinCount,
      webCheckinRatePct: fg.webCheckinRatePct,
    }));

    if (format === "CSV") {
      exportFlightAnalyticsReportToCSV(summary, rows, language);
    } else if (format === "EXCEL") {
      exportFlightAnalyticsReportToExcel(summary, rows, language);
    } else {
      exportFlightAnalyticsReportToPDF(summary, rows, language);
    }
  };

  const buildScopeLabel = () => {
    const scopeParts: string[] = [pick("Base + Actif", "DB + Active")];
    if (periodStart || periodEnd) {
      scopeParts.push(`${periodStart || "..."} → ${periodEnd || "..."}`);
    }
    if (flightFilter !== "ALL") scopeParts.push(`KP${flightFilter}`);
    if (originFilter !== "ALL") scopeParts.push(originFilter);
    if (aircraftFilter !== "ALL") scopeParts.push(aircraftFilter);
    return scopeParts.join(" · ");
  };

  const filteredNoShowFlights = useMemo(() => {
    const q = noShowSearch.trim().toLowerCase();
    if (!q) return analytics.noShowReport.byFlight;
    return analytics.noShowReport.byFlight.filter((row) =>
      [row.dateKey, row.flightLabel, row.origin, row.destination, row.registration, row.aircraftType]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [analytics.noShowReport.byFlight, noShowSearch]);

  const filteredNoShowPassengers = useMemo(() => {
    const q = noShowSearch.trim().toLowerCase();
    if (!q) return analytics.noShowReport.passengers;
    return analytics.noShowReport.passengers.filter((row) =>
      [
        row.dateKey,
        row.flightLabel,
        row.origin,
        row.destination,
        row.fullNameDisplay,
        row.ticketNumber,
        row.bookingClass,
        row.editCodes,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [analytics.noShowReport.passengers, noShowSearch]);

  const handleExportNoShow = (format: "CSV" | "EXCEL" | "PDF") => {
    const summaryPayload = {
      scopeLabel: buildScopeLabel(),
      ...analytics.noShowReport.summary,
    };
    if (format === "CSV") {
      exportNoShowReportToCSV(
        summaryPayload,
        filteredNoShowFlights,
        filteredNoShowPassengers,
        language
      );
    } else if (format === "EXCEL") {
      exportNoShowReportToExcel(
        summaryPayload,
        filteredNoShowFlights,
        filteredNoShowPassengers,
        language
      );
    } else {
      exportNoShowReportToPDF(
        summaryPayload,
        filteredNoShowFlights,
        filteredNoShowPassengers,
        language
      );
    }
  };

  const hasScheduleOrStatus =
    effectiveScheduleSegments.length > 0 || flightStatusDetails.length > 0;
  const hasUtilizationData =
    analytics.aircraftTimeUtilization.length > 0 ||
    analytics.flightTimeUtilization.length > 0;
  const isScheduleOnlyView = scopedFlights.length === 0 && hasUtilizationData;

  if (baseFlights.length === 0 && !hasScheduleOrStatus) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-4">
        <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800">
          <BarChart3 className="w-6 h-6" />
        </div>
        <div className="space-y-1.5 max-w-lg mx-auto">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
            {pick("Aucune donnée disponible", "No flight data available")}
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {pick(
              "Importez un programme des vols ou un manifeste pour afficher les graphiques.",
              "Import a flight schedule or manifest file to view analytics."
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5">
          {onGoToSchedule && (
            <button
              type="button"
              onClick={onGoToSchedule}
              className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition"
            >
              <Plane className="w-4 h-4" />
              {pick("Programme des Vols", "Flight Schedule")}
            </button>
          )}
          <button
            type="button"
            onClick={onGoToManifestUpload}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition"
          >
            <Layers className="w-4 h-4" />
            {pick("Aller aux Manifestes", "Go to Manifests")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Compact Analytics Filter & Export Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800 shrink-0">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 tracking-tight">
                {pick("Statistiques & Prévisions", "Analytics & Forecast")}
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 mt-0.5">
                {isScheduleOnlyView ? (
                  <span>
                    {analytics.flightTimeUtilization.length}{" "}
                    {pick("vol(s) programmé(s)", "scheduled flight(s)")} ·{" "}
                    {analytics.aircraftTimeUtilization.length}{" "}
                    {pick("appareil(s)", "aircraft")}
                  </span>
                ) : (
                  <span>
                    {kpis.totalDays} {pick("j", "d")} · {kpis.totalSegments}{" "}
                    {pick("vol(s)", "flight(s)")} ·{" "}
                    <strong className="text-slate-900 dark:text-slate-200">
                      {kpis.traveledTotal.toLocaleString(locale)}
                    </strong>{" "}
                    pax
                  </span>
                )}
                {!isScheduleOnlyView && kpis.assignedSegments === 0 && onGoToSchedule && (
                  <button
                    type="button"
                    onClick={onGoToSchedule}
                    className="text-amber-600 dark:text-amber-400 hover:underline font-sans font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plane className="w-3 h-3" />
                    {pick("Importer PTRG*", "Import PTRG*")}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExportReport("PDF")}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 dark:hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportReport("EXCEL")}
              className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Excel</span>
            </button>
          </div>
        </div>

        {/* Rich Multi-Axis Filter Row: Du / Au, Flight #, Origin, Registration/Aircraft */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-600 dark:text-slate-300 font-semibold">
              <span>{pick("Du", "From")}</span>
              <input
                type="date"
                value={periodStart}
                onChange={(e) => {
                  hasInitializedDefaultDateRef.current = true;
                  setPeriodStart(e.target.value);
                }}
                className="bg-transparent font-mono font-semibold text-slate-800 dark:text-slate-200 focus:outline-none cursor-pointer"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-600 dark:text-slate-300 font-semibold">
              <span>{pick("Au", "To")}</span>
              <input
                type="date"
                value={periodEnd}
                onChange={(e) => {
                  hasInitializedDefaultDateRef.current = true;
                  setPeriodEnd(e.target.value);
                }}
                className="bg-transparent font-mono font-semibold text-slate-800 dark:text-slate-200 focus:outline-none cursor-pointer"
              />
            </label>
          </div>

          {/* Flight Number Filter */}
          <select
            value={flightFilter}
            onChange={(e) => setFlightFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono font-semibold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
          >
            <option value="ALL">
              {pick(
                `N° Vol : Tous (${filterMeta.flightNumbers.length})`,
                `Flight #: All (${filterMeta.flightNumbers.length})`
              )}
            </option>
            {filterMeta.flightNumbers.map((fn) => (
              <option key={fn} value={fn}>
                KP{fn}
              </option>
            ))}
          </select>

          {/* Origin Station Filter */}
          <select
            value={originFilter}
            onChange={(e) => setOriginFilter(e.target.value)}
            className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono font-semibold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
          >
            <option value="ALL">
              {pick(
                `Origine : Toutes (${filterMeta.origins.length})`,
                `Origin: All (${filterMeta.origins.length})`
              )}
            </option>
            {filterMeta.origins.map((orig) => (
              <option key={orig} value={orig}>
                {orig}
              </option>
            ))}
          </select>

          {/* Registration / Aircraft Filter */}
          {filterMeta.aircraftOptions.length > 0 && (
            <select
              value={aircraftFilter}
              onChange={(e) => setAircraftFilter(e.target.value)}
              className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-mono font-semibold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
            >
              <option value="ALL">
                {pick("Appareil / Immat. : Tous", "Aircraft / Reg: All")}
              </option>
              {filterMeta.aircraftOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          )}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {pick("Réinitialiser", "Reset")}
            </button>
          )}
        </div>

        {/* BI Lens Switcher (Vue Globale Graphs-Only first, then Detailed Modules) */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100/90 dark:bg-slate-800/90 rounded-xl border border-slate-200/80 dark:border-slate-700/80">
            <button
              type="button"
              onClick={() => setBiLens("ALL")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                biLens === "ALL"
                  ? "bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-md shadow-indigo-600/25 dark:from-indigo-500 dark:to-blue-500 dark:shadow-indigo-500/20"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {isLensTransitioning && biLens === "ALL" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <LayoutGrid className="w-3.5 h-3.5" />
              )}
              {pick("Vue Globale", "Global View")}
            </button>
            <button
              type="button"
              onClick={() => setBiLens("TRAFFIC")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                biLens === "TRAFFIC"
                  ? "bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-md shadow-indigo-600/25 dark:from-indigo-500 dark:to-blue-500 dark:shadow-indigo-500/20"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {isLensTransitioning && biLens === "TRAFFIC" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <TrendingUp className="w-3.5 h-3.5" />
              )}
              {pick("Trafic & O&D", "Traffic & O&D")}
            </button>
            <button
              type="button"
              onClick={() => setBiLens("MAP")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                biLens === "MAP"
                  ? "bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-md shadow-indigo-600/25 dark:from-indigo-500 dark:to-blue-500 dark:shadow-indigo-500/20"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {isLensTransitioning && biLens === "MAP" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Globe className="w-3.5 h-3.5" />
              )}
              {pick("Réseau & Carte", "Network Map")}
            </button>
            <button
              type="button"
              onClick={() => setBiLens("FLEET")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                biLens === "FLEET"
                  ? "bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-md shadow-indigo-600/25 dark:from-indigo-500 dark:to-blue-500 dark:shadow-indigo-500/20"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {isLensTransitioning && biLens === "FLEET" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Plane className="w-3.5 h-3.5" />
              )}
              {pick("Flotte & Vols", "Fleet & Flights")}
            </button>
            <button
              type="button"
              onClick={() => setBiLens("CABIN_SEATS")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                biLens === "CABIN_SEATS"
                  ? "bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-md shadow-indigo-600/25 dark:from-indigo-500 dark:to-blue-500 dark:shadow-indigo-500/20"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {isLensTransitioning && biLens === "CABIN_SEATS" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Armchair className="w-3.5 h-3.5" />
              )}
              {pick("Cabines & Sièges", "Cabins & Seats")}
            </button>
            <button
              type="button"
              onClick={() => setBiLens("WEB_CHECKIN")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                biLens === "WEB_CHECKIN"
                  ? "bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-md shadow-indigo-600/25 dark:from-indigo-500 dark:to-blue-500 dark:shadow-indigo-500/20"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {isLensTransitioning && biLens === "WEB_CHECKIN" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <WebCheckinBadge size="xs" />
              )}
              {pick("Check-in Web (WB)", "Web Check-in (WB)")}
            </button>
            <button
              type="button"
              onClick={() => setBiLens("BAGGAGE")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                biLens === "BAGGAGE"
                  ? "bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-md shadow-indigo-600/25 dark:from-indigo-500 dark:to-blue-500 dark:shadow-indigo-500/20"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {isLensTransitioning && biLens === "BAGGAGE" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Briefcase className="w-3.5 h-3.5" />
              )}
              {pick("Bagages", "Baggage")}
            </button>
            <button
              type="button"
              onClick={() => setBiLens("EMD")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                biLens === "EMD"
                  ? "bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-md shadow-indigo-600/25 dark:from-indigo-500 dark:to-blue-500 dark:shadow-indigo-500/20"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {isLensTransitioning && biLens === "EMD" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CreditCard className="w-3.5 h-3.5" />
              )}
              {pick("EMDs & Excédents", "EMDs & Excess")}
            </button>
            <button
              type="button"
              onClick={() => setBiLens("NOSHOW")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                biLens === "NOSHOW"
                  ? "bg-gradient-to-r from-indigo-600 to-blue-600 text-white shadow-md shadow-indigo-600/25 dark:from-indigo-500 dark:to-blue-500 dark:shadow-indigo-500/20"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {isLensTransitioning && biLens === "NOSHOW" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <UserX className="w-3.5 h-3.5" />
              )}
              No-Show
            </button>
          </div>
        </div>
      </div>

      {scopedFlights.length === 0 &&
      biLens !== "EMD" &&
      !(isScheduleOnlyView && (biLens === "ALL" || biLens === "FLEET")) ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-3">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
            {isScheduleOnlyView
              ? pick(
                  "Cet onglet nécessite l'importation d'un manifeste. Les graphiques d'utilisation flotte/vols sont disponibles dans « Vue Globale » et « Flotte & Vols ».",
                  "This tab requires imported manifests. Aircraft & flight utilization charts are available in Global View and Fleet & Flights."
                )
              : pick(
                  "Aucun vol ne correspond aux filtres sélectionnés.",
                  "No flights match the selected filters."
                )}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {isScheduleOnlyView ? (
              <button
                type="button"
                onClick={() => setBiLens("FLEET")}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
              >
                {pick("Voir Flotte & Vols", "View Fleet & Flights")}
              </button>
            ) : (
              <button
                type="button"
                onClick={resetFilters}
                className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
              >
                {pick("Réinitialiser les filtres", "Reset filters")}
              </button>
            )}
          </div>
        </div>
      ) : isLensTransitioning ? (
        <PageLoader
          variant="compact"
          label={pick("Chargement de la section...", "Loading section...")}
        />
      ) : (
        <ErrorBoundary
          key={renderedBiLens}
          title={pick("Erreur d'affichage de la section", "Section render error")}
          description={pick(
            "Une erreur est survenue dans ce graphique. Vous pouvez réessayer sans perdre vos filtres.",
            "An unexpected error occurred in this view. You can retry without losing your filters."
          )}
          retryLabel={pick("Réessayer", "Retry")}
          onReset={() => setBiLens("ALL")}
        >
        <div className="space-y-5">
          {isScheduleOnlyView && biLens !== "EMD" && (
            <div className="bg-sky-50/80 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/70 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-sky-900 dark:text-sky-200">
                <Clock className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span>
                  {pick(
                    "Mode Programme des Vols (sans manifeste) — Les temps de vol et d'escale en GMT sont calculés depuis le programme importé (heures estimées / détails vol).",
                    "Flight Schedule Mode (no manifest) — Flight & turnaround times in GMT are computed from the imported schedule (estimated times / flight details)."
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={onGoToManifestUpload}
                className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer transition shrink-0"
              >
                {pick("Importer un manifeste", "Import manifest")}
              </button>
            </div>
          )}

          {/* Main Executive KPI Strip (Global View Only) */}
          {biLens === "ALL" && !isScheduleOnlyView && (
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>{pick("Pax Transportés", "Traveled Pax")}</span>
                <Users className="w-4 h-4 text-indigo-500" />
              </div>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {kpis.traveledTotal.toLocaleString(locale)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {kpis.ecoSharePct}% Y · {kpis.bizSharePct}% C
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>{pick("Load Factor Global", "Global Load Factor")}</span>
                <Gauge className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {kpis.globalLoadFactorPct !== null ? `${kpis.globalLoadFactorPct}%` : "—"}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Y {kpis.ecoLoadFactorPct ?? "—"}% · C {kpis.bizLoadFactorPct ?? "—"}%
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>{pick("Flotte & Capacité", "Fleet & Capacity")}</span>
                <Plane className="w-4 h-4 text-sky-500" />
              </div>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {analytics.tailUtilization.length}{" "}
                <span className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                  {pick("avions", "acft")}
                </span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {kpis.offeredTotalCapacity.toLocaleString(locale)} {pick("sièges", "seats")}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>WEB CHECK-IN</span>
                <Globe className="w-4 h-4 text-blue-500" />
              </div>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-blue-600 dark:text-blue-400">
                {kpis.webCheckinTotal.toLocaleString(locale)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {kpis.webCheckinRatePct}% · {kpis.webCheckinEco}Y / {kpis.webCheckinBiz}C
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>{pick("No-Show Global", "Global No-Show")}</span>
                <UserX className="w-4 h-4 text-rose-500" />
              </div>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-rose-600 dark:text-rose-400">
                {kpis.noShowTotal.toLocaleString(locale)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {kpis.noShowRatePct}% · {analytics.noShowReport.summary.noShowEco}Y / {analytics.noShowReport.summary.noShowBiz}C
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                <span>{pick("Bagages & EMD", "Baggage & EMD")}</span>
                <Briefcase className="w-4 h-4 text-amber-500" />
              </div>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {Math.round(kpis.totalWeight).toLocaleString(locale)}{" "}
                <span className="text-sm font-semibold text-slate-500 dark:text-slate-400">kg</span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {kpis.avgWeightPerPax} kg/pax · {kpis.emdCount} EMD · {kpis.uncoveredDeviations} {pick("écarts", "dev.")}
              </div>
            </div>
          </div>
          )}

          {(() => {
            const dailyTrafficCard = (
              <ExpandableChartCard
                variant="slate"
                expandLabel={pick("Agrandir", "Expand")}
                closeLabel={pick("Fermer", "Close")}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col gap-2.5 h-full"
                title={pick(
                  "Trafic Quotidien, Capacité & Load Factor",
                  "Daily Traffic, Capacity & Load Factor"
                )}
                expandedDetails={
                  analytics.dailySeries.length > 0 ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5">
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-slate-500">{pick("Jours", "Days")}</div>
                          <div className="text-base font-extrabold font-mono text-slate-900 dark:text-slate-100">{analytics.dailySeries.length}</div>
                        </div>
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-slate-500">{pick("Vols", "Flights")}</div>
                          <div className="text-base font-extrabold font-mono text-slate-900 dark:text-slate-100">{kpis.totalSegments}</div>
                        </div>
                        <div className="rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-indigo-600 dark:text-indigo-400">{pick("Pax Transportés", "Traveled Pax")}</div>
                          <div className="text-base font-extrabold font-mono text-indigo-700 dark:text-indigo-300">{kpis.traveledTotal.toLocaleString(locale)}</div>
                        </div>
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-slate-500">{pick("Cabine Y / C", "Cabin Y / C")}</div>
                          <div className="text-sm font-extrabold font-mono text-slate-900 dark:text-slate-100">{kpis.traveledEco}Y / {kpis.traveledBiz}C</div>
                        </div>
                        <div className="rounded-xl bg-sky-50/70 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-sky-600 dark:text-sky-400">{pick("Capacité Offerte", "Offered Seats")}</div>
                          <div className="text-base font-extrabold font-mono text-sky-700 dark:text-sky-300">{kpis.offeredTotalCapacity.toLocaleString(locale)}</div>
                        </div>
                        <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">Load Factor</div>
                          <div className="text-base font-extrabold font-mono text-emerald-700 dark:text-emerald-300">{kpis.globalLoadFactorPct ?? "—"}%</div>
                        </div>
                      </div>
                      <div className="overflow-x-auto max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                            <tr>
                              <th className="py-2 px-3">Date</th>
                              <th className="py-2 px-3 text-right">{pick("Vols", "Flts")}</th>
                              <th className="py-2 px-3 text-right">{pick("Éco (Y)", "Eco (Y)")}</th>
                              <th className="py-2 px-3 text-right">{pick("Biz (C)", "Biz (C)")}</th>
                              <th className="py-2 px-3 text-right">{pick("Total Pax", "Total Pax")}</th>
                              <th className="py-2 px-3 text-right">{pick("Capacité", "Capacity")}</th>
                              <th className="py-2 px-3 text-right">LF %</th>
                              <th className="py-2 px-3 text-right">No-Show</th>
                              <th className="py-2 px-3 text-right">Web WB</th>
                              <th className="py-2 px-3 text-right">{pick("Poids (kg)", "Weight (kg)")}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                            {analytics.dailySeries.map((d) => (
                              <tr key={d.dateKey} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">{d.dateKey}</td>
                                <td className="py-1.5 px-3 text-right">{d.segmentsCount}</td>
                                <td className="py-1.5 px-3 text-right text-indigo-600 dark:text-indigo-400">{d.traveledEco}</td>
                                <td className="py-1.5 px-3 text-right text-violet-600 dark:text-violet-400">{d.traveledBiz}</td>
                                <td className="py-1.5 px-3 text-right font-bold">{d.traveledTotal}</td>
                                <td className="py-1.5 px-3 text-right text-sky-600 dark:text-sky-400">{d.offeredCapacity || "—"}</td>
                                <td className="py-1.5 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                                  {d.loadFactorPct !== null ? `${d.loadFactorPct}%` : "—"}
                                </td>
                                <td className="py-1.5 px-3 text-right text-rose-600 dark:text-rose-400">{d.noShowCount} ({d.noShowRatePct}%)</td>
                                <td className="py-1.5 px-3 text-right text-blue-600 dark:text-blue-400">{d.webCheckinCount} ({d.webCheckinRatePct}%)</td>
                                <td className="py-1.5 px-3 text-right">{Math.round(d.totalWeight).toLocaleString(locale)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : undefined
                }
              >
                {(isExpanded) => (
                  <div className={isExpanded ? "h-full w-full" : "h-[250px] w-full"}>
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={analytics.dailySeries}
                        barSize={isExpanded ? 42 : 24}
                        barGap={0}
                        margin={{ top: 10, right: 10, left: -14, bottom: 2 }}
                      >
                        <defs>
                          <linearGradient id="grad3dEco" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#6366F1" />
                            <stop offset="100%" stopColor="#3730A3" />
                          </linearGradient>
                          <linearGradient id="grad3dBiz" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#A78BFA" />
                            <stop offset="100%" stopColor="#6D28D9" />
                          </linearGradient>
                          <linearGradient id="grad3dCap" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#38BDF8" stopOpacity={0.38} />
                            <stop offset="100%" stopColor="#0284C7" stopOpacity={0.14} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke={gridStroke}
                          vertical={false}
                        />
                        <XAxis
                          dataKey="dateKey"
                          interval={isExpanded || analytics.dailySeries.length <= 10 ? 0 : "preserveStartEnd"}
                          tick={{
                            fill: axisTickColor,
                            fontSize: isExpanded ? 11 : 10,
                            fontFamily: "monospace",
                          }}
                          axisLine={{ stroke: gridStroke }}
                          tickLine={false}
                        />
                        <YAxis
                          yAxisId="pax"
                          tick={{
                            fill: axisTickColor,
                            fontSize: 10,
                            fontFamily: "monospace",
                          }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          yAxisId="lf"
                          orientation="right"
                          domain={[0, 110]}
                          unit="%"
                          tick={{
                            fill: CHART_COLORS.loadFactor,
                            fontSize: 10,
                            fontFamily: "monospace",
                          }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Legend wrapperStyle={{ fontSize: "11px", paddingTop: "4px" }} />
                        <Bar
                          yAxisId="pax"
                          dataKey="traveledEco"
                          stackId="pax"
                          name={pick("Éco (Y)", "Economy (Y)")}
                          fill={CHART_COLORS.eco}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="grad3dEco"
                              sideColor="#312E81"
                              topColor="#818CF8"
                              showShadow
                            />
                          )}
                        />
                        <Bar
                          yAxisId="pax"
                          dataKey="traveledBiz"
                          stackId="pax"
                          name={pick("Business (C)", "Business (C)")}
                          fill={CHART_COLORS.biz}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="grad3dBiz"
                              sideColor="#5B21B6"
                              topColor="#C4B5FD"
                            />
                          )}
                        />
                        <Bar
                          yAxisId="pax"
                          dataKey="offeredCapacity"
                          name={pick("Capacité Offerte", "Offered Capacity")}
                          fill={CHART_COLORS.capacity}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="grad3dCap"
                              sideColor="rgba(2, 132, 199, 0.25)"
                              topColor="rgba(125, 211, 252, 0.45)"
                            />
                          )}
                        />
                        <Line
                          yAxisId="lf"
                          type="monotone"
                          dataKey="loadFactorPct"
                          name="Load Factor (%)"
                          stroke={CHART_COLORS.loadFactor}
                          strokeWidth={2.5}
                          dot={{ r: isExpanded ? 4 : 3, fill: CHART_COLORS.loadFactor }}
                          connectNulls
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </ExpandableChartCard>
            );

            const flightPerformanceCard = (
              <ExpandableChartCard
                variant="slate"
                expandLabel={pick("Agrandir", "Expand")}
                closeLabel={pick("Fermer", "Close")}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col gap-2.5 h-full"
                title={pick(
                  "Performance par N° de Vol",
                  "Flight # Performance"
                )}
                headerRight={
                  flightFilter !== "ALL" ? (
                    <button
                      type="button"
                      onClick={() => setFlightFilter("ALL")}
                      className="text-xs font-semibold text-indigo-600 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      {pick(
                        `Filtre actif : KP${flightFilter} (Effacer)`,
                        `Active filter: KP${flightFilter} (Clear)`
                      )}
                    </button>
                  ) : undefined
                }
                expandedDetails={
                  analytics.flightNumberGroups.length > 0 ? (
                    <div className="overflow-x-auto max-h-64 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                          <tr>
                            <th className="py-2 px-3">{pick("N° Vol", "Flight #")}</th>
                            <th className="py-2 px-3">{pick("Origines", "Origins")}</th>
                            <th className="py-2 px-3">{pick("Destinations", "Destinations")}</th>
                            <th className="py-2 px-3">{pick("Appareil", "Aircraft")}</th>
                            <th className="py-2 px-3 text-right">{pick("Vols", "Segs")}</th>
                            <th className="py-2 px-3 text-right">{pick("Total Pax", "Total Pax")}</th>
                            <th className="py-2 px-3 text-right">Y / C</th>
                            <th className="py-2 px-3 text-right">{pick("Moy. Pax", "Avg Pax")}</th>
                            <th className="py-2 px-3 text-right">{pick("Cap. Moy", "Avg Cap")}</th>
                            <th className="py-2 px-3 text-right">LF %</th>
                            <th className="py-2 px-3 text-right">No-Show</th>
                            <th className="py-2 px-3 text-right">Web WB</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                          {analytics.flightNumberGroups.map((fg) => (
                            <tr key={fg.flightNumber} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">{fg.airline}{fg.flightNumber}</td>
                              <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300">{fg.origins.join("/")}</td>
                              <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300">{fg.destinations.slice(0, 4).join("/")}</td>
                              <td className="py-1.5 px-3 text-slate-500">{fg.primaryAircraftType || "—"} {fg.primaryRegistration ? `(${fg.primaryRegistration})` : ""}</td>
                              <td className="py-1.5 px-3 text-right">{fg.segmentsCount}</td>
                              <td className="py-1.5 px-3 text-right font-bold">{fg.traveledTotal.toLocaleString(locale)}</td>
                              <td className="py-1.5 px-3 text-right">{fg.traveledEco}/{fg.traveledBiz}</td>
                              <td className="py-1.5 px-3 text-right text-indigo-600 dark:text-indigo-400">{fg.avgTraveled}</td>
                              <td className="py-1.5 px-3 text-right text-sky-600 dark:text-sky-400">{fg.avgCapacity ?? "—"}</td>
                              <td className="py-1.5 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                                {fg.loadFactorPct !== null ? `${fg.loadFactorPct}%` : "—"}
                              </td>
                              <td className="py-1.5 px-3 text-right text-rose-600 dark:text-rose-400">{fg.noShowTotal} ({fg.noShowRatePct}%)</td>
                              <td className="py-1.5 px-3 text-right text-blue-600 dark:text-blue-400">{fg.webCheckinRatePct}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : undefined
                }
              >
                {(isExpanded) => {
                  const displayFlights = isExpanded
                    ? analytics.flightNumberGroups
                    : analytics.flightNumberGroups.slice(0, 8);
                  return (
                    <div className={isExpanded ? "h-full w-full" : "h-[250px] w-full"}>
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart
                          data={displayFlights.map((fg) => ({
                            name: `KP${fg.flightNumber}`,
                            rawFlightNumber: fg.flightNumber,
                            avgTraveled: fg.avgTraveled,
                            capacity: fg.avgCapacity,
                            loadFactorPct: fg.loadFactorPct,
                          }))}
                          barGap={0}
                          margin={{ top: 10, right: 10, left: -14, bottom: 2 }}
                        >
                          <defs>
                            <linearGradient id="grad3dPerfPax" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#6366F1" />
                              <stop offset="100%" stopColor="#3730A3" />
                            </linearGradient>
                            <linearGradient id="grad3dPerfCap" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#38BDF8" stopOpacity={0.42} />
                              <stop offset="100%" stopColor="#0284C7" stopOpacity={0.18} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke={gridStroke}
                            vertical={false}
                          />
                          <XAxis
                            dataKey="name"
                            interval={0}
                            angle={displayFlights.length > 8 ? -25 : 0}
                            textAnchor={displayFlights.length > 8 ? "end" : "middle"}
                            height={displayFlights.length > 8 ? 44 : 26}
                            tick={{
                              fill: axisTickColor,
                              fontSize: isExpanded ? 11 : 10,
                              fontFamily: "monospace",
                            }}
                            axisLine={{ stroke: gridStroke }}
                            tickLine={false}
                          />
                          <YAxis
                            yAxisId="pax"
                            tick={{
                              fill: axisTickColor,
                              fontSize: 10,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            yAxisId="lf"
                            orientation="right"
                            domain={[0, 110]}
                            unit="%"
                            tick={{
                              fill: CHART_COLORS.loadFactor,
                              fontSize: 10,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip contentStyle={tooltipStyle} />
                          <Legend wrapperStyle={{ fontSize: "11px" }} />
                          <Bar
                            yAxisId="pax"
                            dataKey="avgTraveled"
                            name={pick("Moy. Pax Transportés", "Avg Traveled Pax")}
                            fill={CHART_COLORS.eco}
                            maxBarSize={isExpanded ? 32 : 24}
                            className="cursor-pointer"
                            onClick={(data) => {
                              const fn = (data as unknown as { rawFlightNumber?: string })?.rawFlightNumber;
                              if (fn) setFlightFilter((curr) => (curr === fn ? "ALL" : fn));
                            }}
                            shape={(props: unknown) => (
                              <IsometricBar3DShape
                                {...(props as Bar3DProps)}
                                gradId="grad3dPerfPax"
                                sideColor="#312E81"
                                topColor="#818CF8"
                                showShadow
                              />
                            )}
                          />
                          <Bar
                            yAxisId="pax"
                            dataKey="capacity"
                            name={pick("Capacité Moy.", "Avg Capacity")}
                            fill={CHART_COLORS.capacity}
                            maxBarSize={isExpanded ? 32 : 24}
                            className="cursor-pointer"
                            onClick={(data) => {
                              const fn = (data as unknown as { rawFlightNumber?: string })?.rawFlightNumber;
                              if (fn) setFlightFilter((curr) => (curr === fn ? "ALL" : fn));
                            }}
                            shape={(props: unknown) => (
                              <IsometricBar3DShape
                                {...(props as Bar3DProps)}
                                gradId="grad3dPerfCap"
                                sideColor="rgba(2, 132, 199, 0.25)"
                                topColor="rgba(125, 211, 252, 0.45)"
                              />
                            )}
                          />
                          <Line
                            yAxisId="lf"
                            type="monotone"
                            dataKey="loadFactorPct"
                            name="Load Factor (%)"
                            stroke={CHART_COLORS.loadFactor}
                            strokeWidth={2.5}
                            dot={{ r: isExpanded ? 3.5 : 3, fill: CHART_COLORS.loadFactor }}
                            connectNulls
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                  );
                }}
              </ExpandableChartCard>
            );

            const forecastCard = (
              <ExpandableChartCard
                variant="slate"
                expandLabel={pick("Agrandir", "Expand")}
                closeLabel={pick("Fermer", "Close")}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col gap-2.5 h-full"
                icon={<TrendingUp className="w-4 h-4 text-amber-500" />}
                title={pick(
                  "Prévision de la Demande",
                  "Demand & Capacity Forecast"
                )}
                headerRight={
                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => setForecastMethod("LINEAR")}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                          forecastMethod === "LINEAR"
                            ? "bg-amber-500 text-slate-950 font-bold"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        OLS
                      </button>
                      <button
                        type="button"
                        onClick={() => setForecastMethod("WMA")}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                          forecastMethod === "WMA"
                            ? "bg-amber-500 text-slate-950 font-bold"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        WMA
                      </button>
                    </div>

                    <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
                      {([7, 14, 30] as const).map((h) => (
                        <button
                          key={h}
                          type="button"
                          onClick={() => setForecastHorizon(h)}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold transition cursor-pointer ${
                            forecastHorizon === h
                              ? "bg-indigo-600 text-white"
                              : "text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          +{h}j
                        </button>
                      ))}
                    </div>
                  </div>
                }
                expandedDetails={
                  forecast.points.length > 0 ? (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-slate-500">{pick("Méthode", "Method")}</div>
                          <div className="text-sm font-extrabold font-mono text-slate-900 dark:text-slate-100">
                            {forecastMethod === "LINEAR" ? pick("Régression Linéaire", "Linear OLS") : pick("Moy. Mobile Pond.", "Weighted MA")}
                          </div>
                        </div>
                        <div className="rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-indigo-600 dark:text-indigo-400">{pick("Moy. Hist. / j", "Hist. Avg / d")}</div>
                          <div className="text-base font-extrabold font-mono text-indigo-700 dark:text-indigo-300">{forecast.avgDailyHistoricalPax} pax</div>
                        </div>
                        <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400">{pick("Moy. Prév. / j", "Forecast Avg / d")}</div>
                          <div className="text-base font-extrabold font-mono text-amber-700 dark:text-amber-300">{forecast.avgDailyForecastPax} pax</div>
                        </div>
                        <div className="rounded-xl bg-sky-50/70 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-sky-600 dark:text-sky-400">{pick("Cap. Moy. / j", "Avg Cap / d")}</div>
                          <div className="text-base font-extrabold font-mono text-sky-700 dark:text-sky-300">{forecast.avgDailyCapacityRef ?? "—"}</div>
                        </div>
                        <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">{pick("LF Projeté", "Projected LF")}</div>
                          <div className="text-base font-extrabold font-mono text-emerald-700 dark:text-emerald-300">{forecast.projectedAvgLoadFactorPct !== null ? `${forecast.projectedAvgLoadFactorPct}%` : "—"}</div>
                        </div>
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-2.5">
                          <div className="text-[10px] font-bold uppercase text-slate-500">{pick("Tendance / R²", "Growth / R²")}</div>
                          <div className="text-sm font-extrabold font-mono text-slate-900 dark:text-slate-100">
                            {forecast.growthPctOverHorizon >= 0 ? `+${forecast.growthPctOverHorizon}%` : `${forecast.growthPctOverHorizon}%`} · R² {forecast.rSquared}
                          </div>
                        </div>
                      </div>
                      <div className="overflow-x-auto max-h-48 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                            <tr>
                              <th className="py-2 px-3">{pick("Période", "Date / Horizon")}</th>
                              <th className="py-2 px-3">{pick("Type", "Type")}</th>
                              <th className="py-2 px-3 text-right">{pick("Réel (Pax)", "Actual (Pax)")}</th>
                              <th className="py-2 px-3 text-right">{pick("Prévision (Pax)", "Forecast (Pax)")}</th>
                              <th className="py-2 px-3 text-right">{pick("Intervalle Min–Max", "Low–High Band")}</th>
                              <th className="py-2 px-3 text-right">{pick("LF Projeté", "Proj. LF%")}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                            {forecast.points.map((pt) => (
                              <tr key={pt.label} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">{pt.label}</td>
                                <td className="py-1.5 px-3">
                                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${pt.isForecast ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300" : "bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300"}`}>
                                    {pt.isForecast ? pick("Prévision", "Forecast") : pick("Réel", "Actual")}
                                  </span>
                                </td>
                                <td className="py-1.5 px-3 text-right text-indigo-600 dark:text-indigo-400">{pt.historicalPax ?? "—"}</td>
                                <td className="py-1.5 px-3 text-right font-bold text-amber-600 dark:text-amber-400">{pt.forecastPax ?? "—"}</td>
                                <td className="py-1.5 px-3 text-right text-slate-500">
                                  {pt.forecastLow !== null && pt.forecastHigh !== null ? `${pt.forecastLow} – ${pt.forecastHigh}` : "—"}
                                </td>
                                <td className="py-1.5 px-3 text-right text-emerald-600 dark:text-emerald-400">
                                  {pt.projectedLoadFactorPct !== null ? `${pt.projectedLoadFactorPct}%` : "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : undefined
                }
              >
                {(isExpanded) => (
                  <div className={isExpanded ? "h-full w-full" : "h-[250px] w-full"}>
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={forecast.points}
                        margin={{ top: 10, right: 12, left: -14, bottom: 2 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke={gridStroke}
                          vertical={false}
                        />
                        <XAxis
                          dataKey="label"
                          interval={isExpanded ? 0 : "preserveStartEnd"}
                          angle={isExpanded && forecast.points.length > 14 ? -25 : 0}
                          textAnchor={isExpanded && forecast.points.length > 14 ? "end" : "middle"}
                          height={isExpanded && forecast.points.length > 14 ? 42 : 24}
                          tick={{
                            fill: axisTickColor,
                            fontSize: isExpanded ? 11 : 10,
                            fontFamily: "monospace",
                          }}
                          axisLine={{ stroke: gridStroke }}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{
                            fill: axisTickColor,
                            fontSize: 10,
                            fontFamily: "monospace",
                          }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Legend wrapperStyle={{ fontSize: "11px", paddingTop: "4px" }} />
                        <Area
                          type="monotone"
                          dataKey="forecastHigh"
                          name={pick("Borne haute", "Upper band")}
                          fill={CHART_COLORS.forecastBand}
                          fillOpacity={isDark ? 0.14 : 0.35}
                          stroke="none"
                          connectNulls
                        />
                        <Line
                          type="monotone"
                          dataKey="historicalPax"
                          name={pick("Historique Réel", "Historical Pax")}
                          stroke={CHART_COLORS.eco}
                          strokeWidth={2.5}
                          dot={{ r: 3, fill: CHART_COLORS.eco }}
                          connectNulls
                        />
                        <Line
                          type="monotone"
                          dataKey="forecastPax"
                          name={pick("Prévision Pax", "Forecast Pax")}
                          stroke={CHART_COLORS.forecast}
                          strokeWidth={2.5}
                          strokeDasharray="6 4"
                          dot={{ r: 3, fill: CHART_COLORS.forecast }}
                          connectNulls
                        />
                        {forecast.avgDailyCapacityRef !== null && (
                          <ReferenceLine
                            y={forecast.avgDailyCapacityRef}
                            stroke={CHART_COLORS.capacity}
                            strokeDasharray="4 4"
                            label={{
                              value: `${pick("Cap. Moy/j", "Avg Cap/d")}: ${forecast.avgDailyCapacityRef}`,
                              fill: CHART_COLORS.capacity,
                              fontSize: 10,
                              position: "insideTopRight",
                            }}
                          />
                        )}
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </ExpandableChartCard>
            );

            const tailUtilizationCard = (
              <ExpandableChartCard
                variant="slate"
                expandLabel={pick("Agrandir", "Expand")}
                closeLabel={pick("Fermer", "Close")}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col gap-2.5 h-full"
                title={pick(
                  "Utilisation par Immatriculation",
                  "Aircraft Utilization by Registration"
                )}
                headerRight={
                  <div className="flex flex-wrap items-center gap-1.5">
                    {aircraftFilter !== "ALL" && (
                      <button
                        type="button"
                        onClick={() => setAircraftFilter("ALL")}
                        className="text-[11px] font-semibold text-indigo-600 dark:text-amber-400 hover:underline cursor-pointer"
                      >
                        {aircraftFilter.replace("REG:", "")} ✕
                      </button>
                    )}
                    <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => setTailSortMode("PAX")}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                          tailSortMode === "PAX"
                            ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {pick("Sièges", "Seats")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setTailSortMode("LF")}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                          tailSortMode === "LF"
                            ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        LF%
                      </button>
                    </div>
                  </div>
                }
                expandedDetails={
                  sortedTailUtilization.length > 0 ? (
                    <div className="overflow-x-auto max-h-60 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                          <tr>
                            <th className="py-2 px-3">{pick("Immat.", "Reg.")}</th>
                            <th className="py-2 px-3">{pick("Type / Cfg", "Type / Cfg")}</th>
                            <th className="py-2 px-3">{pick("N° Vols", "Flight #s")}</th>
                            <th className="py-2 px-3 text-right">{pick("Étapes", "Segs")}</th>
                            <th className="py-2 px-3 text-right">{pick("Sièges Off.", "Offered")}</th>
                            <th className="py-2 px-3 text-right">{pick("Occupés", "Occupied")}</th>
                            <th className="py-2 px-3 text-right">{pick("Dispo.", "Empty")}</th>
                            <th className="py-2 px-3 text-right">LF %</th>
                            <th className="py-2 px-3 text-right">Y LF / C LF</th>
                            <th className="py-2 px-3 text-right">{pick("Bag. (kg)", "Bags (kg)")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                          {sortedTailUtilization.map((t) => (
                            <tr key={t.tailNbr} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">{t.tailNbr}</td>
                              <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300">{t.equipmentType} ({t.aircraftConfig})</td>
                              <td className="py-1.5 px-3 text-slate-500 max-w-[160px] truncate">{t.flightNumbers.join(", ")}</td>
                              <td className="py-1.5 px-3 text-right">{t.segmentsCount}</td>
                              <td className="py-1.5 px-3 text-right text-sky-600 dark:text-sky-400">{t.offeredSeats.toLocaleString(locale)}</td>
                              <td className="py-1.5 px-3 text-right font-bold text-indigo-600 dark:text-indigo-400">{t.traveledTotal.toLocaleString(locale)}</td>
                              <td className="py-1.5 px-3 text-right text-slate-500">{t.emptySeats.toLocaleString(locale)}</td>
                              <td className="py-1.5 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">{t.loadFactorPct}%</td>
                              <td className="py-1.5 px-3 text-right">{t.ecoLfPct}% / {t.bizLfPct !== null ? `${t.bizLfPct}%` : "—"}</td>
                              <td className="py-1.5 px-3 text-right">{Math.round(t.totalWeight).toLocaleString(locale)} ({t.avgWeightPerPax}kg/p)</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : undefined
                }
              >
                {(isExpanded) => {
                  const displayTails = isExpanded
                    ? sortedTailUtilization
                    : sortedTailUtilization.slice(0, 8);
                  return (
                    <div className={isExpanded ? "h-full w-full" : "h-[250px] w-full"}>
                      {displayTails.length > 0 ? (
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart
                            data={displayTails.map((t) => ({
                              name: isExpanded ? `${t.tailNbr} (${t.equipmentType})` : t.tailNbr,
                              regValue: `REG:${t.tailNbr}`,
                              traveledTotal: t.traveledTotal,
                              emptySeats: t.emptySeats,
                              loadFactorPct: t.loadFactorPct,
                            }))}
                            margin={{ top: 10, right: 10, left: -14, bottom: 4 }}
                          >
                            <defs>
                              <linearGradient id="grad3dOcc" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#6366F1" />
                                <stop offset="100%" stopColor="#312E81" />
                              </linearGradient>
                              <linearGradient id="grad3dAvail" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={isDark ? "#475569" : "#CBD5E1"} />
                                <stop offset="100%" stopColor={isDark ? "#334155" : "#94A3B8"} />
                              </linearGradient>
                            </defs>
                            <CartesianGrid
                              strokeDasharray="3 3"
                              stroke={gridStroke}
                              vertical={false}
                            />
                            <XAxis
                              dataKey="name"
                              interval={0}
                              angle={isExpanded || displayTails.length > 6 ? -25 : 0}
                              textAnchor={isExpanded || displayTails.length > 6 ? "end" : "middle"}
                              height={isExpanded ? 64 : displayTails.length > 6 ? 40 : 26}
                              tick={{
                                fill: axisTickColor,
                                fontSize: isExpanded ? 10 : 9.5,
                                fontFamily: "monospace",
                              }}
                              axisLine={{ stroke: gridStroke }}
                              tickLine={false}
                            />
                            <YAxis
                              yAxisId="seats"
                              tick={{
                                fill: axisTickColor,
                                fontSize: 10,
                                fontFamily: "monospace",
                              }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              yAxisId="lf"
                              orientation="right"
                              domain={[0, 110]}
                              unit="%"
                              tick={{
                                fill: CHART_COLORS.loadFactor,
                                fontSize: 10,
                                fontFamily: "monospace",
                              }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip contentStyle={tooltipStyle} />
                            <Legend wrapperStyle={{ fontSize: "11px" }} />
                            <Bar
                              yAxisId="seats"
                              dataKey="traveledTotal"
                              stackId="cap"
                              name={pick("Sièges Occupés", "Occupied Seats")}
                              fill={CHART_COLORS.eco}
                              maxBarSize={isExpanded ? 36 : 26}
                              className="cursor-pointer"
                              onClick={(data) => {
                                const rv = (data as unknown as { regValue?: string })?.regValue;
                                if (rv) setAircraftFilter((curr) => (curr === rv ? "ALL" : rv));
                              }}
                              shape={(props: unknown) => (
                                <IsometricBar3DShape
                                  {...(props as Bar3DProps)}
                                  gradId="grad3dOcc"
                                  sideColor="#1E1B4B"
                                  topColor="#818CF8"
                                  showShadow
                                />
                              )}
                            />
                            <Bar
                              yAxisId="seats"
                              dataKey="emptySeats"
                              stackId="cap"
                              name={pick("Sièges Disponibles", "Available Seats")}
                              fill={CHART_COLORS.emptySeats}
                              maxBarSize={isExpanded ? 36 : 26}
                              className="cursor-pointer"
                              onClick={(data) => {
                                const rv = (data as unknown as { regValue?: string })?.regValue;
                                if (rv) setAircraftFilter((curr) => (curr === rv ? "ALL" : rv));
                              }}
                              shape={(props: unknown) => (
                                <IsometricBar3DShape
                                  {...(props as Bar3DProps)}
                                  gradId="grad3dAvail"
                                  sideColor={isDark ? "#1E293B" : "#64748B"}
                                  topColor={isDark ? "#64748B" : "#E2E8F0"}
                                  opacity={isDark ? 0.55 : 0.8}
                                />
                              )}
                            />
                            <Line
                              yAxisId="lf"
                              type="monotone"
                              dataKey="loadFactorPct"
                              name="Load Factor (%)"
                              stroke={CHART_COLORS.loadFactor}
                              strokeWidth={2.5}
                              dot={{ r: 3, fill: CHART_COLORS.loadFactor }}
                            />
                          </ComposedChart>
                        </ResponsiveContainer>
                      ) : (
                        <div className="h-full rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex flex-col items-center justify-center p-5 text-center gap-2.5">
                          <Plane className="w-6 h-6 text-amber-500" />
                          <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                            {pick(
                              "Détails PTRG* non importés",
                              "PTRG* details not imported"
                            )}
                          </p>
                          {onGoToSchedule && (
                            <button
                              type="button"
                              onClick={onGoToSchedule}
                              className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer transition"
                            >
                              {pick("Programme des Vols", "Flight Schedule")}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                }}
              </ExpandableChartCard>
            );

            const aircraftTimeCard = (
              <ExpandableChartCard
                variant="slate"
                expandLabel={pick("Agrandir", "Expand")}
                closeLabel={pick("Fermer", "Close")}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs flex flex-col gap-2.5 h-full"
                icon={
                  <div className="p-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/70 text-sky-600 dark:text-sky-400 border border-sky-200 dark:border-sky-800 shrink-0">
                    <Clock className="w-3.5 h-3.5" />
                  </div>
                }
                title={pick(
                  "Temps d'Utilisation des Avions",
                  "Aircraft Utilization Time"
                )}
                headerRight={
                  analytics.aircraftTimeUtilization.length > 0 ? (
                    <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 self-start lg:self-auto">
                      <button
                        type="button"
                        onClick={() => setAircraftTimeMode("CUMUL")}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                          aircraftTimeMode === "CUMUL"
                            ? "bg-gradient-to-r from-sky-600 to-indigo-600 text-white shadow-xs"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {pick("Cumul", "Total")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAircraftTimeMode("DAILY")}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                          aircraftTimeMode === "DAILY"
                            ? "bg-gradient-to-r from-sky-600 to-indigo-600 text-white shadow-xs"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {pick("Moy/j", "Avg/d")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setAircraftTimeMode("GANTT")}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                          aircraftTimeMode === "GANTT"
                            ? "bg-gradient-to-r from-sky-600 to-indigo-600 text-white shadow-xs"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        24h GMT
                      </button>
                    </div>
                  ) : undefined
                }
                expandedDetails={
                  analytics.aircraftTimeUtilization.length > 0 ? (
                    <div className="overflow-x-auto max-h-60 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                          <tr>
                            <th className="py-2 px-3">{pick("Appareil", "Aircraft")}</th>
                            <th className="py-2 px-3">{pick("Type / Cfg", "Type / Cfg")}</th>
                            <th className="py-2 px-3 text-right">{pick("Jours", "Days")}</th>
                            <th className="py-2 px-3 text-right">{pick("Étapes", "Legs")}</th>
                            <th className="py-2 px-3 text-right">{pick("Heures Vol", "Flight Time")}</th>
                            <th className="py-2 px-3 text-right">{pick("Temps Sol", "Turnaround")}</th>
                            <th className="py-2 px-3 text-right">{pick("Moy. Étape", "Avg Leg")}</th>
                            <th className="py-2 px-3 text-right">{pick("Moy. / Jour", "Avg / Day")}</th>
                            <th className="py-2 px-3 text-right">{pick("Util. (12h)", "Util. %")}</th>
                            <th className="py-2 px-3">{pick("Vols", "Flights")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                          {analytics.aircraftTimeUtilization.map((ac) => (
                            <tr key={ac.tailNbr} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">{ac.tailNbr}</td>
                              <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300">{ac.equipmentType} ({ac.aircraftConfig})</td>
                              <td className="py-1.5 px-3 text-right">{ac.activeDaysCount}</td>
                              <td className="py-1.5 px-3 text-right">{ac.legsCount}</td>
                              <td className="py-1.5 px-3 text-right font-bold text-sky-600 dark:text-sky-400">{formatMinutesAsDuration(ac.totalFlightMinutes)}</td>
                              <td className="py-1.5 px-3 text-right text-amber-600 dark:text-amber-400">{formatMinutesAsDuration(ac.totalTurnaroundMinutes)}</td>
                              <td className="py-1.5 px-3 text-right">{formatMinutesAsDuration(ac.avgLegMinutes)}</td>
                              <td className="py-1.5 px-3 text-right font-semibold">{ac.avgDailyFlightHours}h/j</td>
                              <td className="py-1.5 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">{ac.utilizationRatePct}%</td>
                              <td className="py-1.5 px-3 text-slate-500 max-w-[160px] truncate">{ac.flightNumbers.join(", ")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : undefined
                }
              >
                {(isExpanded) =>
                  analytics.aircraftTimeUtilization.length === 0 ? (
                    <div className="h-[250px] rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex flex-col items-center justify-center p-5 text-center gap-2.5">
                      <Clock className="w-6 h-6 text-sky-500" />
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        {pick(
                          "Aucune durée calculée sans fiches PTRG* (immatriculation)",
                          "No aircraft duration computed without PTRG* registration"
                        )}
                      </p>
                      {onGoToSchedule && (
                        <button
                          type="button"
                          onClick={onGoToSchedule}
                          className="px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer transition"
                        >
                          {pick("Programme des Vols", "Flight Schedule")}
                        </button>
                      )}
                    </div>
                  ) : aircraftTimeMode === "GANTT" ? (
                    <div className="space-y-2 h-full flex flex-col">
                      <div className="flex items-center text-[10px] font-mono text-slate-500 dark:text-slate-400 px-2 shrink-0">
                        <div className="w-32 sm:w-40 shrink-0 font-bold uppercase tracking-wider">
                          {pick("Appareil / Date (GMT)", "Aircraft / Date (GMT)")}
                        </div>
                        <div className="flex-1 grid grid-cols-6 border-b border-slate-200 dark:border-slate-700 pb-1">
                          {["00h", "04h", "08h", "12h", "16h", "20h GMT"].map((hr) => (
                            <span key={hr} className="text-left">{hr}</span>
                          ))}
                        </div>
                        <div className="w-20 text-right shrink-0 font-bold uppercase tracking-wider">
                          {pick("Vol / Sol", "Flt / Gnd")}
                        </div>
                      </div>

                      <div className={`space-y-1.5 overflow-y-auto pr-1 ${isExpanded ? "flex-1 min-h-0" : "max-h-[218px]"}`}>
                        {analytics.aircraftTimeUtilization.flatMap((ac) => {
                          const byDate = new Map<string, typeof ac.timelineSegments>();
                          for (const seg of ac.timelineSegments) {
                            const list = byDate.get(seg.dateKey) || [];
                            list.push(seg);
                            byDate.set(seg.dateKey, list);
                          }
                          return Array.from(byDate.entries()).map(([dk, segs]) => {
                            const fltMin = segs
                              .filter((s) => s.kind === "FLIGHT")
                              .reduce((a, b) => a + b.durationMin, 0);
                            const gndMin = segs
                              .filter((s) => s.kind === "GROUND")
                              .reduce((a, b) => a + b.durationMin, 0);
                            return (
                              <div
                                key={`${ac.tailNbr}-${dk}`}
                                className="flex items-center gap-2 px-2 py-1.5 rounded-xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/70"
                              >
                                <div className="w-32 sm:w-40 shrink-0">
                                  <div className="text-[11px] font-mono font-extrabold text-slate-900 dark:text-slate-100">
                                    {ac.tailNbr}{" "}
                                    <span className="text-sky-600 dark:text-sky-400">({ac.equipmentType})</span>
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                                    {dk} · {segs.filter((s) => s.kind === "FLIGHT").length} {pick("ét.", "lg")}
                                  </div>
                                </div>

                                <div className="flex-1 relative h-7 rounded-lg bg-slate-200/70 dark:bg-slate-900/80 overflow-hidden shadow-inner">
                                  {[16.66, 33.33, 50, 66.66, 83.33].map((pct) => (
                                    <div
                                      key={pct}
                                      style={{ left: `${pct}%` }}
                                      className="absolute top-0 bottom-0 w-px bg-slate-300/60 dark:bg-slate-700/60"
                                    />
                                  ))}

                                  {segs.map((seg) => {
                                    const leftPct = Math.max(0, Math.min(98, (seg.startMin / 1440) * 100));
                                    const rightMin = Math.min(1440, seg.endMin);
                                    const widthPct = Math.max(1.4, ((rightMin - seg.startMin) / 1440) * 100);
                                    const isFlight = seg.kind === "FLIGHT";
                                    return (
                                      <div
                                        key={seg.id}
                                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                        title={`${seg.flightLabel} · ${seg.route} · ${seg.startLabel}–${seg.endLabel} (${formatMinutesAsDuration(seg.durationMin)})`}
                                        className={`absolute top-1 bottom-1 rounded-md px-1 flex items-center justify-center overflow-hidden text-[9px] font-mono font-bold text-white shadow-md cursor-default ${
                                          isFlight
                                            ? "bg-gradient-to-b from-sky-400 via-sky-500 to-indigo-700 border-t border-white/50"
                                            : "bg-gradient-to-b from-amber-400 to-amber-600 border-t border-white/40"
                                        }`}
                                      >
                                        <span className="truncate">
                                          {isFlight
                                            ? `${seg.fromStation}→${seg.toStation}`
                                            : formatMinutesAsDuration(seg.durationMin)}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>

                                <div className="w-20 text-right shrink-0 font-mono text-[10px] tabular-nums">
                                  <div className="font-bold text-sky-600 dark:text-sky-400">
                                    {formatMinutesAsDuration(fltMin)}
                                  </div>
                                  <div className="text-[9px] text-amber-600 dark:text-amber-400">
                                    {gndMin > 0 ? `+${formatMinutesAsDuration(gndMin)}` : "—"}
                                  </div>
                                </div>
                              </div>
                            );
                          });
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className={isExpanded ? "h-full w-full" : "h-[250px] w-full"}>
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart
                          data={(isExpanded
                            ? analytics.aircraftTimeUtilization
                            : analytics.aircraftTimeUtilization.slice(0, 8)
                          ).map((a) => ({
                            name: isExpanded ? `${a.tailNbr} (${a.equipmentType})` : a.tailNbr,
                            flightHours:
                              aircraftTimeMode === "CUMUL"
                                ? a.totalFlightHours
                                : a.avgDailyFlightHours,
                            turnaroundHours:
                              aircraftTimeMode === "CUMUL"
                                ? a.totalTurnaroundHours
                                : Number(
                                    (a.totalTurnaroundHours / a.activeDaysCount).toFixed(2)
                                  ),
                            utilizationRatePct: a.utilizationRatePct,
                            raw: a,
                          }))}
                          margin={{ top: 10, right: 10, left: -12, bottom: 2 }}
                        >
                          <defs>
                            <linearGradient id="grad3dFlightTime" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#38BDF8" />
                              <stop offset="55%" stopColor="#0284C7" />
                              <stop offset="100%" stopColor="#1E3A8A" />
                            </linearGradient>
                            <linearGradient id="grad3dGroundTime" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#FCD34D" />
                              <stop offset="60%" stopColor="#F59E0B" />
                              <stop offset="100%" stopColor="#B45309" />
                            </linearGradient>
                          </defs>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke={gridStroke}
                            vertical={false}
                          />
                          <XAxis
                            dataKey="name"
                            interval={0}
                            angle={isExpanded ? -20 : 0}
                            textAnchor={isExpanded ? "end" : "middle"}
                            height={isExpanded ? 46 : 26}
                            tick={{
                              fill: axisTickColor,
                              fontSize: isExpanded ? 11 : 10,
                              fontFamily: "monospace",
                              fontWeight: 700,
                            }}
                            axisLine={{ stroke: gridStroke }}
                            tickLine={false}
                          />
                          <YAxis
                            yAxisId="hrs"
                            unit="h"
                            tick={{
                              fill: axisTickColor,
                              fontSize: 10,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            yAxisId="pct"
                            orientation="right"
                            domain={[0, 110]}
                            unit="%"
                            tick={{
                              fill: CHART_COLORS.loadFactor,
                              fontSize: 10,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            content={({ active, payload }) => {
                              if (!active || !payload || payload.length === 0) return null;
                              const row = payload[0]?.payload?.raw;
                              if (!row) return null;
                              return (
                                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-3 shadow-xl text-xs space-y-1.5 min-w-[210px]">
                                  <div className="font-mono font-extrabold text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-700 pb-1">
                                    {row.tailNbr} · {row.equipmentType} ({row.aircraftConfig})
                                  </div>
                                  <div className="flex justify-between gap-4 font-mono tabular-nums">
                                    <span className="text-sky-600 dark:text-sky-400">
                                      {pick("Temps de vol", "Flight time")}:
                                    </span>
                                    <strong className="text-slate-900 dark:text-slate-100">
                                      {formatMinutesAsDuration(row.totalFlightMinutes)}
                                    </strong>
                                  </div>
                                  <div className="flex justify-between gap-4 font-mono tabular-nums">
                                    <span className="text-amber-600 dark:text-amber-400">
                                      {pick("Temps d'escale", "Turnaround")}:
                                    </span>
                                    <strong className="text-slate-900 dark:text-slate-100">
                                      {formatMinutesAsDuration(row.totalTurnaroundMinutes)}
                                    </strong>
                                  </div>
                                  <div className="flex justify-between gap-4 font-mono tabular-nums">
                                    <span className="text-slate-500 dark:text-slate-400">
                                      {pick("Moy. / jour", "Avg / day")}:
                                    </span>
                                    <strong className="text-emerald-600 dark:text-emerald-400">
                                      {row.avgDailyFlightHours}h / j ({row.utilizationRatePct}% · 12h)
                                    </strong>
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200 dark:border-slate-700">
                                    {row.legsCount} {pick("étapes", "legs")} · {row.activeDaysCount}{" "}
                                    {pick("jour(s)", "day(s)")} · {row.flightNumbers.join(", ")}
                                  </div>
                                </div>
                              );
                            }}
                          />
                          <Legend wrapperStyle={{ fontSize: "11px", paddingTop: "4px" }} />
                          {aircraftTimeMode === "DAILY" && (
                            <ReferenceLine
                              yAxisId="hrs"
                              y={12}
                              stroke="#10B981"
                              strokeDasharray="4 4"
                              label={{
                                value: pick("Cible 12h/j", "Target 12h/d"),
                                fill: "#10B981",
                                fontSize: 10,
                                position: "insideTopRight",
                              }}
                            />
                          )}
                          <Bar
                            yAxisId="hrs"
                            dataKey="flightHours"
                            stackId="time"
                            name={
                              aircraftTimeMode === "CUMUL"
                                ? pick("Heures de Vol", "Flight Hours")
                                : pick("Moy. Vol / j", "Avg Flight / d")
                            }
                            fill="#0284C7"
                            maxBarSize={isExpanded ? 42 : 28}
                            shape={(props: unknown) => (
                              <IsometricBar3DShape
                                {...(props as Bar3DProps)}
                                gradId="grad3dFlightTime"
                                sideColor="#1E3A8A"
                                topColor="#7DD3FC"
                                showShadow
                              />
                            )}
                          />
                          <Bar
                            yAxisId="hrs"
                            dataKey="turnaroundHours"
                            stackId="time"
                            name={
                              aircraftTimeMode === "CUMUL"
                                ? pick("Temps Sol", "Turnaround")
                                : pick("Moy. Sol / j", "Avg Ground / d")
                            }
                            fill="#F59E0B"
                            maxBarSize={isExpanded ? 42 : 28}
                            shape={(props: unknown) => (
                              <IsometricBar3DShape
                                {...(props as Bar3DProps)}
                                gradId="grad3dGroundTime"
                                sideColor="#92400E"
                                topColor="#FDE68A"
                              />
                            )}
                          />
                          <Line
                            yAxisId="pct"
                            type="monotone"
                            dataKey="utilizationRatePct"
                            name={pick("Util. % (12h/j)", "Util. % (12h/d)")}
                            stroke={CHART_COLORS.loadFactor}
                            strokeWidth={2.5}
                            dot={{ r: 3, fill: CHART_COLORS.loadFactor }}
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                  )
                }
              </ExpandableChartCard>
            );

            const flightTimeCard = (
              <ExpandableChartCard
                variant="slate"
                expandLabel={pick("Agrandir", "Expand")}
                closeLabel={pick("Fermer", "Close")}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-xs flex flex-col gap-2.5 h-full"
                icon={
                  <div className="p-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800 shrink-0">
                    <Clock className="w-3.5 h-3.5" />
                  </div>
                }
                title={pick(
                  "Temps de Vol & Escale par Numéro de Vol",
                  "Flight & Turnaround Time by Flight Number"
                )}
                headerRight={
                  analytics.flightTimeUtilization.length > 0 ? (
                    <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700 self-start lg:self-auto">
                      <button
                        type="button"
                        onClick={() => setFlightTimeMode("CUMUL")}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                          flightTimeMode === "CUMUL"
                            ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {pick("Cumul", "Total")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setFlightTimeMode("DAILY")}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                          flightTimeMode === "DAILY"
                            ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {pick("Moy/j", "Avg/d")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setFlightTimeMode("GANTT")}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                          flightTimeMode === "GANTT"
                            ? "bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        24h GMT
                      </button>
                    </div>
                  ) : undefined
                }
                expandedDetails={
                  analytics.flightTimeUtilization.length > 0 ? (
                    <div className="overflow-x-auto max-h-60 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                          <tr>
                            <th className="py-2 px-3">{pick("Vol", "Flight")}</th>
                            <th className="py-2 px-3">{pick("Itinéraires", "Routes")}</th>
                            <th className="py-2 px-3">{pick("Appareils", "Aircraft")}</th>
                            <th className="py-2 px-3 text-right">{pick("Jours", "Days")}</th>
                            <th className="py-2 px-3 text-right">{pick("Étapes", "Legs")}</th>
                            <th className="py-2 px-3 text-right">{pick("Escales", "Stops")}</th>
                            <th className="py-2 px-3 text-right">{pick("Temps Vol", "Flight Time")}</th>
                            <th className="py-2 px-3 text-right">{pick("Temps Escale", "Turnaround")}</th>
                            <th className="py-2 px-3 text-right">{pick("Temps Bloc", "Block Time")}</th>
                            <th className="py-2 px-3 text-right">{pick("Moy. Étape", "Avg Leg")}</th>
                            <th className="py-2 px-3 text-right">{pick("Moy. Escale", "Avg Stop")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                          {analytics.flightTimeUtilization.map((fn) => (
                            <tr key={fn.flightNumber} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                              <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">{fn.flightLabel}</td>
                              <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300 max-w-[180px] truncate">{fn.routes.join(", ")}</td>
                              <td className="py-1.5 px-3 text-slate-500 max-w-[130px] truncate">{fn.registrations.join(", ") || fn.equipmentTypes.join(", ") || "—"}</td>
                              <td className="py-1.5 px-3 text-right">{fn.activeDaysCount}</td>
                              <td className="py-1.5 px-3 text-right">{fn.legsCount}</td>
                              <td className="py-1.5 px-3 text-right">{fn.turnaroundsCount}</td>
                              <td className="py-1.5 px-3 text-right font-bold text-sky-600 dark:text-sky-400">{formatMinutesAsDuration(fn.totalFlightMinutes)}</td>
                              <td className="py-1.5 px-3 text-right font-bold text-amber-600 dark:text-amber-400">{formatMinutesAsDuration(fn.totalTurnaroundMinutes)}</td>
                              <td className="py-1.5 px-3 text-right font-bold text-indigo-600 dark:text-indigo-400">{formatMinutesAsDuration(fn.totalBlockMinutes)}</td>
                              <td className="py-1.5 px-3 text-right">{formatMinutesAsDuration(fn.avgLegMinutes)}</td>
                              <td className="py-1.5 px-3 text-right">{fn.turnaroundsCount > 0 ? formatMinutesAsDuration(fn.avgTurnaroundMinutes) : "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : undefined
                }
              >
                {(isExpanded) =>
                  analytics.flightTimeUtilization.length === 0 ? (
                    <div className="h-[250px] rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 flex flex-col items-center justify-center p-5 text-center gap-2.5">
                      <Clock className="w-6 h-6 text-indigo-500" />
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        {pick(
                          "Importez le programme des vols (ESTIME) ou des fiches PTRG* pour calculer les temps par vol",
                          "Import Flight Schedule (ESTIME) or PTRG* details to compute per-flight durations"
                        )}
                      </p>
                      {onGoToSchedule && (
                        <button
                          type="button"
                          onClick={onGoToSchedule}
                          className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer transition"
                        >
                          {pick("Programme des Vols", "Flight Schedule")}
                        </button>
                      )}
                    </div>
                  ) : flightTimeMode === "GANTT" ? (
                    <div className="space-y-2 h-full flex flex-col">
                      <div className="flex items-center text-[10px] font-mono text-slate-500 dark:text-slate-400 px-2 shrink-0">
                        <div className="w-32 sm:w-40 shrink-0 font-bold uppercase tracking-wider">
                          {pick("Vol / Date (GMT)", "Flight / Date (GMT)")}
                        </div>
                        <div className="flex-1 grid grid-cols-6 border-b border-slate-200 dark:border-slate-700 pb-1">
                          {["00h", "04h", "08h", "12h", "16h", "20h GMT"].map((hr) => (
                            <span key={hr} className="text-left">{hr}</span>
                          ))}
                        </div>
                        <div className="w-20 text-right shrink-0 font-bold uppercase tracking-wider">
                          {pick("Vol / Esc.", "Flt / Stop")}
                        </div>
                      </div>

                      <div className={`space-y-1.5 overflow-y-auto pr-1 ${isExpanded ? "flex-1 min-h-0" : "max-h-[218px]"}`}>
                        {analytics.flightTimeUtilization.flatMap((fn) => {
                          const byDate = new Map<string, typeof fn.timelineSegments>();
                          for (const seg of fn.timelineSegments) {
                            const list = byDate.get(seg.dateKey) || [];
                            list.push(seg);
                            byDate.set(seg.dateKey, list);
                          }
                          return Array.from(byDate.entries()).map(([dk, segs]) => {
                            const fltMin = segs
                              .filter((s) => s.kind === "FLIGHT")
                              .reduce((a, b) => a + b.durationMin, 0);
                            const gndMin = segs
                              .filter((s) => s.kind === "GROUND")
                              .reduce((a, b) => a + b.durationMin, 0);
                            return (
                              <div
                                key={`${fn.flightNumber}-${dk}`}
                                className="flex items-center gap-2 px-2 py-1.5 rounded-xl bg-slate-50/80 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/70"
                              >
                                <div className="w-32 sm:w-40 shrink-0">
                                  <div className="text-[11px] font-mono font-extrabold text-slate-900 dark:text-slate-100">
                                    {fn.flightLabel}
                                    {fn.registrations[0] ? (
                                      <span className="text-indigo-600 dark:text-indigo-400"> ({fn.registrations[0]})</span>
                                    ) : fn.equipmentTypes[0] ? (
                                      <span className="text-slate-500"> ({fn.equipmentTypes[0]})</span>
                                    ) : null}
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                                    {dk} · {segs.filter((s) => s.kind === "FLIGHT").length} {pick("ét.", "lg")}
                                  </div>
                                </div>

                                <div className="flex-1 relative h-7 rounded-lg bg-slate-200/70 dark:bg-slate-900/80 overflow-hidden shadow-inner">
                                  {[16.66, 33.33, 50, 66.66, 83.33].map((pct) => (
                                    <div
                                      key={pct}
                                      style={{ left: `${pct}%` }}
                                      className="absolute top-0 bottom-0 w-px bg-slate-300/60 dark:bg-slate-700/60"
                                    />
                                  ))}

                                  {segs.map((seg) => {
                                    const leftPct = Math.max(0, Math.min(98, (seg.startMin / 1440) * 100));
                                    const rightMin = Math.min(1440, seg.endMin);
                                    const widthPct = Math.max(1.4, ((rightMin - seg.startMin) / 1440) * 100);
                                    const isFlight = seg.kind === "FLIGHT";
                                    return (
                                      <div
                                        key={seg.id}
                                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                                        title={`${seg.flightLabel} · ${seg.route} · ${seg.startLabel}–${seg.endLabel} (${formatMinutesAsDuration(seg.durationMin)})`}
                                        className={`absolute top-1 bottom-1 rounded-md px-1 flex items-center justify-center overflow-hidden text-[9px] font-mono font-bold text-white shadow-md cursor-default ${
                                          isFlight
                                            ? "bg-gradient-to-b from-indigo-400 via-indigo-600 to-violet-800 border-t border-white/50"
                                            : "bg-gradient-to-b from-amber-400 to-amber-600 border-t border-white/40"
                                        }`}
                                      >
                                        <span className="truncate">
                                          {isFlight
                                            ? `${seg.fromStation}→${seg.toStation}`
                                            : formatMinutesAsDuration(seg.durationMin)}
                                        </span>
                                      </div>
                                    );
                                  })}
                                </div>

                                <div className="w-20 text-right shrink-0 font-mono text-[10px] tabular-nums">
                                  <div className="font-bold text-indigo-600 dark:text-indigo-400">
                                    {formatMinutesAsDuration(fltMin)}
                                  </div>
                                  <div className="text-[9px] text-amber-600 dark:text-amber-400">
                                    {gndMin > 0 ? `+${formatMinutesAsDuration(gndMin)}` : "—"}
                                  </div>
                                </div>
                              </div>
                            );
                          });
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className={isExpanded ? "h-full w-full" : "h-[250px] w-full"}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={(isExpanded
                            ? analytics.flightTimeUtilization
                            : analytics.flightTimeUtilization.slice(0, 12)
                          ).map((fn) => ({
                            name: `KP${fn.flightNumber}`,
                            flightHours:
                              flightTimeMode === "CUMUL"
                                ? fn.totalFlightHours
                                : fn.avgDailyFlightHours,
                            turnaroundHours:
                              flightTimeMode === "CUMUL"
                                ? fn.totalTurnaroundHours
                                : fn.avgDailyTurnaroundHours,
                            raw: fn,
                          }))}
                          margin={{ top: 10, right: 10, left: -12, bottom: 2 }}
                        >
                          <defs>
                            <linearGradient id="grad3dFnFlightTime" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#818CF8" />
                              <stop offset="55%" stopColor="#4F46E5" />
                              <stop offset="100%" stopColor="#312E81" />
                            </linearGradient>
                            <linearGradient id="grad3dFnGroundTime" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#FCD34D" />
                              <stop offset="60%" stopColor="#F59E0B" />
                              <stop offset="100%" stopColor="#B45309" />
                            </linearGradient>
                          </defs>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke={gridStroke}
                            vertical={false}
                          />
                          <XAxis
                            dataKey="name"
                            interval={0}
                            angle={isExpanded ? -20 : 0}
                            textAnchor={isExpanded ? "end" : "middle"}
                            height={isExpanded ? 46 : 26}
                            tick={{
                              fill: axisTickColor,
                              fontSize: isExpanded ? 11 : 10,
                              fontFamily: "monospace",
                              fontWeight: 700,
                            }}
                            axisLine={{ stroke: gridStroke }}
                            tickLine={false}
                          />
                          <YAxis
                            unit="h"
                            tick={{
                              fill: axisTickColor,
                              fontSize: 10,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            content={({ active, payload }) => {
                              if (!active || !payload || payload.length === 0) return null;
                              const row = payload[0]?.payload?.raw;
                              if (!row) return null;
                              return (
                                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md p-3 shadow-xl text-xs space-y-1.5 min-w-[220px]">
                                  <div className="font-mono font-extrabold text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-700 pb-1">
                                    {row.flightLabel}
                                    {row.registrations.length > 0 ? ` · ${row.registrations.join("/")}` : ""}
                                  </div>
                                  <div className="flex justify-between gap-4 font-mono tabular-nums">
                                    <span className="text-indigo-600 dark:text-indigo-400">
                                      {pick("Temps de vol", "Flight time")}:
                                    </span>
                                    <strong className="text-slate-900 dark:text-slate-100">
                                      {formatMinutesAsDuration(row.totalFlightMinutes)}
                                    </strong>
                                  </div>
                                  <div className="flex justify-between gap-4 font-mono tabular-nums">
                                    <span className="text-amber-600 dark:text-amber-400">
                                      {pick("Temps d'escale", "Turnaround")}:
                                    </span>
                                    <strong className="text-slate-900 dark:text-slate-100">
                                      {formatMinutesAsDuration(row.totalTurnaroundMinutes)}
                                    </strong>
                                  </div>
                                  <div className="flex justify-between gap-4 font-mono tabular-nums">
                                    <span className="text-slate-500 dark:text-slate-400">
                                      {pick("Temps bloc", "Block time")}:
                                    </span>
                                    <strong className="text-slate-900 dark:text-slate-100">
                                      {formatMinutesAsDuration(row.totalBlockMinutes)}
                                    </strong>
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 pt-1 border-t border-slate-200 dark:border-slate-700">
                                    {row.legsCount} {pick("étapes", "legs")} · {row.turnaroundsCount}{" "}
                                    {pick("escales", "stops")} · {row.activeDaysCount}{" "}
                                    {pick("jour(s)", "day(s)")}
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-[230px]">
                                    {row.routes.join(" · ")}
                                  </div>
                                </div>
                              );
                            }}
                          />
                          <Legend wrapperStyle={{ fontSize: "11px", paddingTop: "4px" }} />
                          <Bar
                            dataKey="flightHours"
                            stackId="fnTime"
                            name={
                              flightTimeMode === "CUMUL"
                                ? pick("Heures de Vol", "Flight Hours")
                                : pick("Moy. Vol / j", "Avg Flight / d")
                            }
                            fill="#4F46E5"
                            maxBarSize={isExpanded ? 42 : 28}
                            shape={(props: unknown) => (
                              <IsometricBar3DShape
                                {...(props as Bar3DProps)}
                                gradId="grad3dFnFlightTime"
                                sideColor="#312E81"
                                topColor="#A5B4FC"
                                showShadow
                              />
                            )}
                          />
                          <Bar
                            dataKey="turnaroundHours"
                            stackId="fnTime"
                            name={
                              flightTimeMode === "CUMUL"
                                ? pick("Temps d'Escale", "Turnaround")
                                : pick("Moy. Escale / j", "Avg Stop / d")
                            }
                            fill="#F59E0B"
                            maxBarSize={isExpanded ? 42 : 28}
                            shape={(props: unknown) => (
                              <IsometricBar3DShape
                                {...(props as Bar3DProps)}
                                gradId="grad3dFnGroundTime"
                                sideColor="#92400E"
                                topColor="#FDE68A"
                              />
                            )}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )
                }
              </ExpandableChartCard>
            );

            const equipmentSplitCard = (
              <ExpandableChartCard
                variant="slate"
                expandLabel={pick("Agrandir", "Expand")}
                closeLabel={pick("Fermer", "Close")}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col gap-2.5 h-full"
                title={pick("Répartition par Type Appareil", "Fleet Equipment Split")}
                expandedDetails={
                  analytics.equipmentSummary.length > 0 ? (
                    <div className="overflow-x-auto max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                          <tr>
                            <th className="py-2 px-3">{pick("Type Appareil", "Equipment Type")}</th>
                            <th className="py-2 px-3 text-right">{pick("Vols", "Segments")}</th>
                            <th className="py-2 px-3 text-right">{pick("Sièges Offerts", "Offered Seats")}</th>
                            <th className="py-2 px-3 text-right">{pick("Pax Transportés", "Traveled Pax")}</th>
                            <th className="py-2 px-3 text-right">{pick("Éco (Y)", "Eco (Y)")}</th>
                            <th className="py-2 px-3 text-right">{pick("Biz (C)", "Biz (C)")}</th>
                            <th className="py-2 px-3 text-right">Load Factor</th>
                            <th className="py-2 px-3 text-right">{pick("Part Trafic", "Traffic Share")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                          {analytics.equipmentSummary.map((eq) => {
                            const sharePct =
                              kpis.traveledTotal > 0
                                ? ((eq.traveledTotal / kpis.traveledTotal) * 100).toFixed(1)
                                : "0.0";
                            return (
                              <tr key={eq.equipmentType} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">{eq.equipmentType}</td>
                                <td className="py-1.5 px-3 text-right">{eq.segmentsCount}</td>
                                <td className="py-1.5 px-3 text-right text-sky-600 dark:text-sky-400">{eq.offeredSeats.toLocaleString(locale)}</td>
                                <td className="py-1.5 px-3 text-right font-bold text-indigo-600 dark:text-indigo-400">{eq.traveledTotal.toLocaleString(locale)}</td>
                                <td className="py-1.5 px-3 text-right">{eq.traveledEco.toLocaleString(locale)}</td>
                                <td className="py-1.5 px-3 text-right text-violet-600 dark:text-violet-400">{eq.traveledBiz.toLocaleString(locale)}</td>
                                <td className="py-1.5 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                                  {eq.loadFactorPct !== null ? `${eq.loadFactorPct}%` : "—"}
                                </td>
                                <td className="py-1.5 px-3 text-right font-semibold">{sharePct}%</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : undefined
                }
              >
                {(isExpanded) => (
                  <Donut3DChart
                    data={equipmentPieData}
                    centerValue={String(analytics.equipmentSummary.length)}
                    centerLabel={pick("Types", "Types")}
                    isExpanded={isExpanded}
                    heightClass={isExpanded ? "h-full min-h-[380px]" : "min-h-[250px]"}
                  />
                )}
              </ExpandableChartCard>
            );

            if (isScheduleOnlyView && (biLens === "ALL" || biLens === "FLEET")) {
              return (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                  {aircraftTimeCard}
                  {flightTimeCard}
                </div>
              );
            }

            if (biLens === "ALL") {
              return (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                    {dailyTrafficCard}
                    {flightPerformanceCard}
                  </div>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                    {forecastCard}
                    {tailUtilizationCard}
                  </div>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                    {aircraftTimeCard}
                    {flightTimeCard}
                  </div>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                    {equipmentSplitCard}
                  </div>
                </div>
              );
            }

            if (biLens === "TRAFFIC") {
              return (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                  {dailyTrafficCard}
                  {forecastCard}
                </div>
              );
            }

            if (biLens === "FLEET") {
              return (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                    {flightPerformanceCard}
                    {tailUtilizationCard}
                  </div>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                    {aircraftTimeCard}
                    {flightTimeCard}
                  </div>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                    {equipmentSplitCard}
                  </div>
                </div>
              );
            }

            return null;
          })()}

          {/* Dedicated Network Map Module (ONLY Map & Route Flows) */}
          {!isScheduleOnlyView && (biLens === "ALL" || biLens === "MAP") && (
            <Suspense fallback={<PageLoader variant="compact" />}>
              <FlightRouteMapModule
                flightRouteFlows={analytics.flightRouteFlows}
                sectorPerformance={analytics.sectorPerformance}
                routeOndBreakdown={analytics.routeOndBreakdown}
                isDark={isDark}
                originFilter={originFilter}
                onSelectOriginStation={(code) =>
                  setOriginFilter((curr) => (curr === code ? "ALL" : code))
                }
                totalManifestFlights={kpis.totalSegments}
                unmappedMapFlights={analytics.unmappedMapFlights}
              />
            </Suspense>
          )}

          {/* Traffic & O&D Network Module */}
          {!isScheduleOnlyView && (biLens === "ALL" || biLens === "TRAFFIC") && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <ExpandableChartCard
                variant="slate"
                expandLabel={pick("Agrandir", "Expand")}
                closeLabel={pick("Fermer", "Close")}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3"
                title={pick("Top Destinations Finales", "Top Final Destinations")}
                expandedDetails={
                  analytics.destinationBreakdown.length > 0 ? (
                    <div className="space-y-3">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {pick("Détail Complet par Destination Finale", "Complete Final Destination Breakdown")} ({analytics.destinationBreakdown.length})
                      </div>
                      <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                            <tr>
                              <th className="py-2 px-3">{pick("Destination", "Destination")}</th>
                              <th className="py-2 px-3 text-right">{pick("Passagers", "Passengers")}</th>
                              <th className="py-2 px-3 text-right">{pick("Part %", "Share %")}</th>
                              <th className="py-2 px-3 text-right">{pick("Vols / Seg.", "Segments")}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                            {analytics.destinationBreakdown.map((row) => (
                              <tr key={row.code} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">{row.code}</td>
                                <td className="py-1.5 px-3 text-right font-bold text-sky-600 dark:text-sky-400">{row.passengers.toLocaleString(locale)}</td>
                                <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">{row.sharePct}%</td>
                                <td className="py-1.5 px-3 text-right text-slate-500 dark:text-slate-400">{row.segmentsCount}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : undefined
                }
              >
                {(isExpanded) => {
                  const data = isExpanded
                    ? analytics.destinationBreakdown
                    : analytics.destinationBreakdown.slice(0, 8);
                  return (
                    <div className={isExpanded ? "h-full w-full" : "h-64 w-full"}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={data}
                          layout="vertical"
                          margin={{ top: 8, right: 24, left: 4, bottom: 4 }}
                        >
                          <defs>
                            <linearGradient id="grad3dDest" x1="0" y1="0" x2="1" y2="0">
                              <stop offset="0%" stopColor="#1D4ED8" />
                              <stop offset="100%" stopColor="#38BDF8" />
                            </linearGradient>
                          </defs>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke={gridStroke}
                            horizontal={false}
                          />
                          <XAxis
                            type="number"
                            tick={{
                              fill: axisTickColor,
                              fontSize: 10,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            type="category"
                            dataKey="code"
                            width={44}
                            interval={0}
                            tick={{
                              fill: axisTickColor,
                              fontSize: 11,
                              fontFamily: "monospace",
                              fontWeight: 700,
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip contentStyle={tooltipStyle} />
                          <Bar
                            dataKey="passengers"
                            name={pick("Passagers", "Passengers")}
                            fill={CHART_COLORS.blue}
                            maxBarSize={20}
                            shape={(props: unknown) => (
                              <HorizontalBar3DShape
                                {...(props as Bar3DProps)}
                                gradId="grad3dDest"
                                sideColor="#1E3A8A"
                                topColor="#7DD3FC"
                              />
                            )}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  );
                }}
              </ExpandableChartCard>

              <ExpandableChartCard
                variant="slate"
                expandLabel={pick("Agrandir", "Expand")}
                closeLabel={pick("Fermer", "Close")}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3"
                title={pick("Meilleures Stations de Départ", "Top Origin Stations")}
                headerRight={
                  originFilter !== "ALL" ? (
                    <button
                      type="button"
                      onClick={() => setOriginFilter("ALL")}
                      className="text-[11px] font-semibold text-indigo-600 dark:text-amber-400 hover:underline cursor-pointer"
                    >
                      {originFilter} ✕
                    </button>
                  ) : undefined
                }
                expandedDetails={
                  analytics.originBreakdown.length > 0 ? (
                    <div className="space-y-3">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {pick("Détail Complet des Escales de Départ", "Complete Origin Stations Breakdown")} ({analytics.originBreakdown.length})
                      </div>
                      <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                            <tr>
                              <th className="py-2 px-3">{pick("Origine", "Origin")}</th>
                              <th className="py-2 px-3 text-right">{pick("Passagers", "Passengers")}</th>
                              <th className="py-2 px-3 text-right">{pick("Part %", "Share %")}</th>
                              <th className="py-2 px-3 text-right">{pick("Segments", "Segments")}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                            {analytics.originBreakdown.map((row) => (
                              <tr key={row.code} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">{row.code}</td>
                                <td className="py-1.5 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">{row.passengers.toLocaleString(locale)}</td>
                                <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">{row.sharePct}%</td>
                                <td className="py-1.5 px-3 text-right text-slate-500 dark:text-slate-400">{row.segmentsCount}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : undefined
                }
              >
                {(isExpanded) => {
                  const data = isExpanded
                    ? analytics.originBreakdown
                    : analytics.originBreakdown.slice(0, 8);
                  return (
                    <div className={isExpanded ? "h-full w-full" : "h-64 w-full"}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={data}
                          layout="vertical"
                          margin={{ top: 8, right: 24, left: 4, bottom: 4 }}
                        >
                          <defs>
                            <linearGradient id="grad3dOrigin" x1="0" y1="0" x2="1" y2="0">
                              <stop offset="0%" stopColor="#059669" />
                              <stop offset="100%" stopColor="#34D399" />
                            </linearGradient>
                          </defs>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke={gridStroke}
                            horizontal={false}
                          />
                          <XAxis
                            type="number"
                            tick={{
                              fill: axisTickColor,
                              fontSize: 10,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            type="category"
                            dataKey="code"
                            width={44}
                            interval={0}
                            tick={{
                              fill: axisTickColor,
                              fontSize: 11,
                              fontFamily: "monospace",
                              fontWeight: 700,
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip contentStyle={tooltipStyle} />
                          <Bar
                            dataKey="passengers"
                            name={pick("Passagers Origine", "Origin Passengers")}
                            fill={CHART_COLORS.teal}
                            maxBarSize={20}
                            className="cursor-pointer"
                            onClick={(data) => {
                              const code = (data as unknown as { code?: string })?.code;
                              if (code) setOriginFilter((curr) => (curr === code ? "ALL" : code));
                            }}
                            shape={(props: unknown) => (
                              <HorizontalBar3DShape
                                {...(props as Bar3DProps)}
                                gradId="grad3dOrigin"
                                sideColor="#064E3B"
                                topColor="#6EE7B7"
                              />
                            )}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  );
                }}
              </ExpandableChartCard>

              <ExpandableChartCard
                variant="slate"
                expandLabel={pick("Agrandir", "Expand")}
                closeLabel={pick("Fermer", "Close")}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3"
                title={pick("Top Paires O&D", "Top O&D City Pairs")}
                expandedDetails={
                  analytics.routeOndBreakdown.length > 0 ? (
                    <div className="space-y-3">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {pick("Toutes les Paires O&D", "All O&D City Pairs")} ({analytics.routeOndBreakdown.length})
                      </div>
                      <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                            <tr>
                              <th className="py-2 px-3">{pick("Paire O&D", "O&D Pair")}</th>
                              <th className="py-2 px-3">{pick("Origine", "Origin")}</th>
                              <th className="py-2 px-3">{pick("Destination", "Dest")}</th>
                              <th className="py-2 px-3 text-right">{pick("Passagers", "Passengers")}</th>
                              <th className="py-2 px-3 text-right">{pick("Part %", "Share %")}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                            {analytics.routeOndBreakdown.map((row) => (
                              <tr key={row.route} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">{row.route}</td>
                                <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300">{row.origin}</td>
                                <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300">{row.destination}</td>
                                <td className="py-1.5 px-3 text-right font-bold text-amber-600 dark:text-amber-400">{row.passengers.toLocaleString(locale)}</td>
                                <td className="py-1.5 px-3 text-right text-slate-700 dark:text-slate-300">{row.sharePct}%</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : undefined
                }
              >
                {(isExpanded) => {
                  const data = isExpanded
                    ? analytics.routeOndBreakdown.slice(0, 20)
                    : analytics.routeOndBreakdown.slice(0, 8);
                  return (
                    <div className={isExpanded ? "h-full w-full" : "h-64 w-full"}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={data}
                          layout="vertical"
                          margin={{ top: 8, right: 24, left: 4, bottom: 4 }}
                        >
                          <defs>
                            <linearGradient id="grad3dRouteOnd" x1="0" y1="0" x2="1" y2="0">
                              <stop offset="0%" stopColor="#D97706" />
                              <stop offset="100%" stopColor="#FBBF24" />
                            </linearGradient>
                          </defs>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke={gridStroke}
                            horizontal={false}
                          />
                          <XAxis
                            type="number"
                            tick={{
                              fill: axisTickColor,
                              fontSize: 10,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            type="category"
                            dataKey="route"
                            width={78}
                            interval={0}
                            tick={{
                              fill: axisTickColor,
                              fontSize: 10,
                              fontFamily: "monospace",
                              fontWeight: 700,
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip contentStyle={tooltipStyle} />
                          <Bar
                            dataKey="passengers"
                            name={pick("Passagers O&D", "O&D Passengers")}
                            fill={CHART_COLORS.forecast}
                            maxBarSize={20}
                            shape={(props: unknown) => (
                              <HorizontalBar3DShape
                                {...(props as Bar3DProps)}
                                gradId="grad3dRouteOnd"
                                sideColor="#78350F"
                                topColor="#FDE68A"
                              />
                            )}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  );
                }}
              </ExpandableChartCard>
            </div>
          )}

          {/* Dedicated Cabins & Seat Occupancy Module */}
          {!isScheduleOnlyView && (biLens === "ALL" || biLens === "CABIN_SEATS") && (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <ExpandableChartCard
                  variant="slate"
                  expandLabel={pick("Agrandir", "Expand")}
                  closeLabel={pick("Fermer", "Close")}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3"
                  title={pick(
                    "Répartition Cabines",
                    "Cabin Split"
                  )}
                  expandedDetails={
                    <div className="space-y-3">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {pick("Comparatif Détaillé Économie (Y) vs Business (C)", "Detailed Economy (Y) vs Business (C) Comparison")}
                      </div>
                      <div className="overflow-x-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                            <tr>
                              <th className="py-2 px-3">{pick("Cabine", "Cabin")}</th>
                              <th className="py-2 px-3 text-right">{pick("Transportés", "Traveled")}</th>
                              <th className="py-2 px-3 text-right">{pick("Part %", "Share %")}</th>
                              <th className="py-2 px-3 text-right">{pick("Sièges Offerts", "Offered Seats")}</th>
                              <th className="py-2 px-3 text-right">LF %</th>
                              <th className="py-2 px-3 text-right">Web WB</th>
                              <th className="py-2 px-3 text-right">No-Show</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                            <tr className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                              <td className="py-2 px-3 font-bold text-blue-600 dark:text-blue-400">{pick("Économie (Y)", "Economy (Y)")}</td>
                              <td className="py-2 px-3 text-right font-bold">{kpis.traveledEco.toLocaleString(locale)}</td>
                              <td className="py-2 px-3 text-right">{kpis.ecoSharePct}%</td>
                              <td className="py-2 px-3 text-right">{kpis.offeredEcoCapacity.toLocaleString(locale)}</td>
                              <td className="py-2 px-3 text-right font-bold">{kpis.ecoLoadFactorPct !== null ? `${kpis.ecoLoadFactorPct}%` : "—"}</td>
                              <td className="py-2 px-3 text-right">{kpis.webCheckinEco.toLocaleString(locale)} ({kpis.webCheckinEcoRatePct}%)</td>
                              <td className="py-2 px-3 text-right text-rose-600 dark:text-rose-400">{analytics.noShowReport.summary.noShowEco.toLocaleString(locale)}</td>
                            </tr>
                            <tr className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                              <td className="py-2 px-3 font-bold text-violet-600 dark:text-violet-400">{pick("Business (C)", "Business (C)")}</td>
                              <td className="py-2 px-3 text-right font-bold">{kpis.traveledBiz.toLocaleString(locale)}</td>
                              <td className="py-2 px-3 text-right">{kpis.bizSharePct}%</td>
                              <td className="py-2 px-3 text-right">{kpis.offeredBizCapacity.toLocaleString(locale)}</td>
                              <td className="py-2 px-3 text-right font-bold">{kpis.bizLoadFactorPct !== null ? `${kpis.bizLoadFactorPct}%` : "—"}</td>
                              <td className="py-2 px-3 text-right">{kpis.webCheckinBiz.toLocaleString(locale)} ({kpis.webCheckinBizRatePct}%)</td>
                              <td className="py-2 px-3 text-right text-rose-600 dark:text-rose-400">{analytics.noShowReport.summary.noShowBiz.toLocaleString(locale)}</td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </div>
                  }
                >
                  {(isExpanded) => (
                    <Donut3DChart
                      data={cabinPieData}
                      centerValue={kpis.traveledTotal.toLocaleString(locale)}
                      centerLabel={pick("Pax Total", "Total Pax")}
                      isExpanded={isExpanded}
                      heightClass={isExpanded ? "h-full min-h-[380px]" : "min-h-[240px]"}
                    />
                  )}
                </ExpandableChartCard>

                <ExpandableChartCard
                  variant="slate"
                  expandLabel={pick("Agrandir", "Expand")}
                  closeLabel={pick("Fermer", "Close")}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3"
                  title={pick(
                    "Mix Classes Tarifaires",
                    "Booking Class Yield Mix"
                  )}
                  expandedDetails={
                    analytics.bookingClassBreakdown.length > 0 ? (
                      <div className="space-y-3">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {pick("Toutes les Classes de Réservation", "All Booking Classes")} ({analytics.bookingClassBreakdown.length})
                        </div>
                        <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                              <tr>
                                <th className="py-2 px-3">{pick("Classe", "Class")}</th>
                                <th className="py-2 px-3">{pick("Cabine", "Cabin")}</th>
                                <th className="py-2 px-3 text-right">{pick("Passagers", "Passengers")}</th>
                                <th className="py-2 px-3 text-right">{pick("Part %", "Share %")}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                              {analytics.bookingClassBreakdown.map((bc) => (
                                <tr key={`${bc.cabin}-${bc.bookingClass}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                  <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">{bc.bookingClass}</td>
                                  <td className="py-1.5 px-3">
                                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${bc.cabin === "C" ? "bg-violet-100 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300" : "bg-indigo-100 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300"}`}>
                                      {bc.cabin === "C" ? "Business (C)" : "Economy (Y)"}
                                    </span>
                                  </td>
                                  <td className="py-1.5 px-3 text-right font-bold">{bc.passengers.toLocaleString(locale)}</td>
                                  <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-300">{bc.sharePct}%</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : undefined
                  }
                >
                  {(isExpanded) => (
                    <div className={isExpanded ? "h-full w-full" : "h-60 w-full"}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={
                            isExpanded
                              ? analytics.bookingClassBreakdown
                              : analytics.bookingClassBreakdown.slice(0, 14)
                          }
                          margin={{ top: 14, right: 12, left: -12, bottom: 4 }}
                        >
                          <defs>
                            <linearGradient id="grad3dBcEco" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#6366F1" />
                              <stop offset="100%" stopColor="#312E81" />
                            </linearGradient>
                            <linearGradient id="grad3dBcBiz" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#A78BFA" />
                              <stop offset="100%" stopColor="#5B21B6" />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                          <XAxis
                            dataKey="bookingClass"
                            tick={{
                              fill: axisTickColor,
                              fontSize: 11,
                              fontFamily: "monospace",
                              fontWeight: 700,
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            tick={{ fill: axisTickColor, fontSize: 11, fontFamily: "monospace" }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip contentStyle={tooltipStyle} />
                          <Bar
                            dataKey="passengers"
                            name={pick("Passagers", "Passengers")}
                            maxBarSize={32}
                            shape={(props: unknown) => {
                              const p = props as Bar3DProps & { payload?: { cabin?: string } };
                              const isBiz = p.payload?.cabin === "C";
                              return (
                                <IsometricBar3DShape
                                  {...p}
                                  gradId={isBiz ? "grad3dBcBiz" : "grad3dBcEco"}
                                  sideColor={isBiz ? "#4C1D95" : "#1E1B4B"}
                                  topColor={isBiz ? "#DDD6FE" : "#818CF8"}
                                  showShadow
                                />
                              );
                            }}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </ExpandableChartCard>

                <ExpandableChartCard
                  variant="slate"
                  expandLabel={pick("Agrandir", "Expand")}
                  closeLabel={pick("Fermer", "Close")}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3"
                  title={pick(
                    "Profil Démographique",
                    "Passenger Demographics"
                  )}
                  expandedDetails={
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {demographicsBarData.map((d) => {
                          const totalDemo = demographicsBarData.reduce((s, item) => s + item.count, 0);
                          const pct = totalDemo > 0 ? ((d.count / totalDemo) * 100).toFixed(1) : "0.0";
                          return (
                            <div key={d.name} className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5">
                              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: d.fill }} />
                                <span className="truncate">{d.name}</span>
                              </div>
                              <div className="text-base font-extrabold font-mono text-slate-900 dark:text-slate-100 mt-1">
                                {d.count.toLocaleString(locale)}{" "}
                                <span className="text-xs font-bold text-slate-500 dark:text-slate-400">({pct}%)</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <div className="overflow-x-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                            <tr>
                              <th className="py-2 px-3">{pick("Catégorie", "Category")}</th>
                              <th className="py-2 px-3 text-right">{pick("Effectif", "Count")}</th>
                              <th className="py-2 px-3 text-right">{pick("Part %", "Share %")}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                            {demographicsBarData.map((d) => {
                              const totalDemo = demographicsBarData.reduce((s, item) => s + item.count, 0);
                              const pct = totalDemo > 0 ? ((d.count / totalDemo) * 100).toFixed(1) : "0.0";
                              return (
                                <tr key={d.name}>
                                  <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">{d.name}</td>
                                  <td className="py-1.5 px-3 text-right font-bold">{d.count.toLocaleString(locale)}</td>
                                  <td className="py-1.5 px-3 text-right">{pct}%</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  }
                >
                  {(isExpanded) => (
                    <div className={isExpanded ? "h-full w-full" : "h-60 w-full"}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={demographicsBarData}
                          margin={{ top: 14, right: 12, left: -12, bottom: 4 }}
                        >
                          <defs>
                            <linearGradient id="grad3dDemo0" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#60A5FA" />
                              <stop offset="100%" stopColor="#1D4ED8" />
                            </linearGradient>
                            <linearGradient id="grad3dDemo1" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#A78BFA" />
                              <stop offset="100%" stopColor="#6D28D9" />
                            </linearGradient>
                            <linearGradient id="grad3dDemo2" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#34D399" />
                              <stop offset="100%" stopColor="#047857" />
                            </linearGradient>
                            <linearGradient id="grad3dDemo3" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#FBBF24" />
                              <stop offset="100%" stopColor="#B45309" />
                            </linearGradient>
                          </defs>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke={gridStroke}
                            vertical={false}
                          />
                          <XAxis
                            dataKey="name"
                            tick={{ fill: axisTickColor, fontSize: 11 }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            tick={{
                              fill: axisTickColor,
                              fontSize: 11,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip contentStyle={tooltipStyle} />
                          <Bar
                            dataKey="count"
                            maxBarSize={44}
                            shape={(props: unknown) => {
                              const p = props as Bar3DProps & { index?: number };
                              const idx = p.index ?? 0;
                              const palettes = [
                                { gradId: "grad3dDemo0", side: "#1E3A8A", top: "#93C5FD" },
                                { gradId: "grad3dDemo1", side: "#4C1D95", top: "#DDD6FE" },
                                { gradId: "grad3dDemo2", side: "#064E3B", top: "#6EE7B7" },
                                { gradId: "grad3dDemo3", side: "#78350F", top: "#FDE68A" },
                              ];
                              const pal = palettes[idx % palettes.length];
                              return (
                                <IsometricBar3DShape
                                  {...p}
                                  gradId={pal.gradId}
                                  sideColor={pal.side}
                                  topColor={pal.top}
                                  showShadow
                                />
                              );
                            }}
                          >
                            {demographicsBarData.map((entry, idx) => (
                              <Cell key={idx} fill={entry.fill} />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </ExpandableChartCard>
              </div>

              {/* Seat Occupancy Analysis inside Cabins & Seats Module */}
              <Suspense fallback={<PageLoader variant="compact" />}>
                <FlightSeatOccupancyModule seatOccupancy={analytics.seatOccupancy} />
              </Suspense>
            </>
          )}

          {/* Dedicated Web Check-in (WB) Analytics Module */}
          {!isScheduleOnlyView && (biLens === "ALL" || biLens === "WEB_CHECKIN") && (
            <div className="space-y-4">
              {/* Module Header & KPI Summary (when in WEB_CHECKIN detail lens) */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <WebCheckinBadge size="md" />
                    <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                      {pick(
                        "Analyse Check-in En Ligne (Code WB)",
                        "Online Check-in Analytics (Edit Code WB)"
                      )}
                    </h4>
                  </div>
                </div>

                {biLens === "WEB_CHECKIN" && (
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 p-3 space-y-0.5">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {pick("Total Check-in Web (WB)", "Total Web Check-in (WB)")}
                      </div>
                      <div className="text-xl font-extrabold font-mono tabular-nums text-blue-600 dark:text-blue-400">
                        {kpis.webCheckinTotal.toLocaleString(locale)}{" "}
                        <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                          ({kpis.webCheckinRatePct}%)
                        </span>
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 p-3 space-y-0.5">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {pick("Adoption par Cabine", "Adoption by Cabin")}
                      </div>
                      <div className="text-sm font-extrabold font-mono tabular-nums text-slate-900 dark:text-slate-100 pt-1">
                        Y {kpis.webCheckinEcoRatePct}% ({kpis.webCheckinEco}) · C{" "}
                        {kpis.webCheckinBizRatePct}% ({kpis.webCheckinBiz})
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 p-3 space-y-0.5">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {pick("Comptoir Aéroport", "Airport Counter")}
                      </div>
                      <div className="text-xl font-extrabold font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {kpis.airportCheckinTotal.toLocaleString(locale)}{" "}
                        <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                          ({(100 - kpis.webCheckinRatePct).toFixed(1)}%)
                        </span>
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 p-3 space-y-0.5">
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {pick("WB avec Bagages / No-Show", "WB w/ Bags / No-Show")}
                      </div>
                      <div className="text-sm font-extrabold font-mono tabular-nums text-slate-900 dark:text-slate-100 pt-1">
                        {kpis.webCheckinWithBagsCount} {pick("bag.", "bags")} ({kpis.webCheckinBagsRatePct}%) ·{" "}
                        <span className="text-rose-600 dark:text-rose-400">
                          {kpis.webCheckinNoShow} NS
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* Graphs Row 1: Daily WB Trend + 3D Channel Pie */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <ExpandableChartCard
                    variant="slate"
                    expandLabel={pick("Agrandir", "Expand")}
                    closeLabel={pick("Fermer", "Close")}
                    className="lg:col-span-2 rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 flex flex-col gap-3"
                    title={pick(
                      "Évolution Quotidienne : Check-in En Ligne vs Comptoir & Taux d'Adoption",
                      "Daily Trend: Web Check-in vs Airport Counter & Adoption Rate"
                    )}
                    expandedDetails={
                      analytics.dailySeries.length > 0 ? (
                        <div className="space-y-3">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            {pick("Détail Quotidien Web Check-in (WB) vs Comptoir", "Daily Web Check-in (WB) vs Counter Breakdown")}
                          </div>
                          <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                            <table className="w-full text-left text-xs border-collapse">
                              <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                                <tr>
                                  <th className="py-2 px-3">{pick("Date", "Date")}</th>
                                  <th className="py-2 px-3 text-right">{pick("Pax Locaux", "Local Pax")}</th>
                                  <th className="py-2 px-3 text-right">{pick("Web WB", "Web WB")}</th>
                                  <th className="py-2 px-3 text-right">{pick("Comptoir", "Counter")}</th>
                                  <th className="py-2 px-3 text-right">{pick("Taux WB %", "WB Rate %")}</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                                {analytics.dailySeries.map((day) => (
                                  <tr key={day.dateKey} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                    <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">{day.dateKey}</td>
                                    <td className="py-1.5 px-3 text-right">{day.localTraveledTotal.toLocaleString(locale)}</td>
                                    <td className="py-1.5 px-3 text-right font-bold text-blue-600 dark:text-blue-400">{day.webCheckinCount.toLocaleString(locale)}</td>
                                    <td className="py-1.5 px-3 text-right text-slate-600 dark:text-slate-300">{day.airportCheckinCount.toLocaleString(locale)}</td>
                                    <td className="py-1.5 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">{day.webCheckinRatePct}%</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ) : undefined
                    }
                  >
                    {(isExpanded) => (
                      <div className={isExpanded ? "h-full w-full" : "h-64 w-full"}>
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart
                            data={analytics.dailySeries}
                            margin={{ top: 14, right: 16, left: -10, bottom: 5 }}
                          >
                            <defs>
                              <linearGradient id="grad3dWbDaily" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#3B82F6" />
                                <stop offset="100%" stopColor="#1E40AF" />
                              </linearGradient>
                              <linearGradient id="grad3dCtrDaily" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={isDark ? "#64748B" : "#CBD5E1"} />
                                <stop offset="100%" stopColor={isDark ? "#334155" : "#94A3B8"} />
                              </linearGradient>
                            </defs>
                            <CartesianGrid
                              strokeDasharray="3 3"
                              stroke={gridStroke}
                              vertical={false}
                            />
                            <XAxis
                              dataKey="dateKey"
                              tick={{
                                fill: axisTickColor,
                                fontSize: 11,
                                fontFamily: "monospace",
                              }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              yAxisId="pax"
                              tick={{
                                fill: axisTickColor,
                                fontSize: 11,
                                fontFamily: "monospace",
                              }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              yAxisId="rate"
                              orientation="right"
                              domain={[0, 100]}
                              unit="%"
                              tick={{
                                fill: CHART_COLORS.loadFactor,
                                fontSize: 10,
                                fontFamily: "monospace",
                              }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip contentStyle={tooltipStyle} />
                            <Legend wrapperStyle={{ fontSize: "11px" }} />
                            <Bar
                              yAxisId="pax"
                              dataKey="webCheckinCount"
                              stackId="wbChannel"
                              name={pick("Check-in En Ligne (WB)", "Web Check-in (WB)")}
                              fill="#2563EB"
                              maxBarSize={36}
                              shape={(props: unknown) => (
                                <IsometricBar3DShape
                                  {...(props as Bar3DProps)}
                                  gradId="grad3dWbDaily"
                                  sideColor="#1E3A8A"
                                  topColor="#93C5FD"
                                  showShadow
                                />
                              )}
                            />
                            <Bar
                              yAxisId="pax"
                              dataKey="airportCheckinCount"
                              stackId="wbChannel"
                              name={pick("Comptoir Aéroport", "Airport Counter")}
                              fill="#94A3B8"
                              maxBarSize={36}
                              shape={(props: unknown) => (
                                <IsometricBar3DShape
                                  {...(props as Bar3DProps)}
                                  gradId="grad3dCtrDaily"
                                  sideColor={isDark ? "#1E293B" : "#64748B"}
                                  topColor={isDark ? "#94A3B8" : "#E2E8F0"}
                                  opacity={isDark ? 0.65 : 0.8}
                                />
                              )}
                            />
                            <Line
                              yAxisId="rate"
                              type="monotone"
                              dataKey="webCheckinRatePct"
                              name={pick("Taux WB (%)", "WB Rate (%)")}
                              stroke={CHART_COLORS.loadFactor}
                              strokeWidth={2.5}
                              dot={{ r: 3.5, fill: CHART_COLORS.loadFactor }}
                            />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </ExpandableChartCard>

                  <ExpandableChartCard
                    variant="slate"
                    expandLabel={pick("Agrandir", "Expand")}
                    closeLabel={pick("Fermer", "Close")}
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 flex flex-col gap-3"
                    title={pick(
                      "Part Check-in Web vs Comptoir",
                      "Web Check-in vs Counter Split"
                    )}
                    expandedDetails={
                      <div className="space-y-3">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                          <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5">
                            <div className="text-[10px] text-slate-500">{pick("Locaux Éligibles", "Eligible Local")}</div>
                            <div className="text-sm font-extrabold font-mono">{kpis.localTraveledTotal.toLocaleString(locale)}</div>
                          </div>
                          <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5">
                            <div className="text-[10px] text-slate-500">Web WB</div>
                            <div className="text-sm font-extrabold font-mono text-blue-600 dark:text-blue-400">{kpis.webCheckinTotal.toLocaleString(locale)} ({kpis.webCheckinRatePct}%)</div>
                          </div>
                          <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5">
                            <div className="text-[10px] text-slate-500">{pick("WB avec Bagages", "WB w/ Bags")}</div>
                            <div className="text-sm font-extrabold font-mono">{kpis.webCheckinWithBagsCount.toLocaleString(locale)} ({kpis.webCheckinBagsRatePct}%)</div>
                          </div>
                          <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2.5">
                            <div className="text-[10px] text-slate-500">WB No-Show</div>
                            <div className="text-sm font-extrabold font-mono text-rose-600 dark:text-rose-400">{kpis.webCheckinNoShow.toLocaleString(locale)}</div>
                          </div>
                        </div>
                        {analytics.webCheckinStationBreakdown.length > 0 && (
                          <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                            <table className="w-full text-left text-xs border-collapse">
                              <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                                <tr>
                                  <th className="py-2 px-3">{pick("Escale", "Station")}</th>
                                  <th className="py-2 px-3 text-right">{pick("Locaux", "Local")}</th>
                                  <th className="py-2 px-3 text-right">WB</th>
                                  <th className="py-2 px-3 text-right">{pick("Comptoir", "Counter")}</th>
                                  <th className="py-2 px-3 text-right">{pick("Taux WB %", "WB %")}</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                                {analytics.webCheckinStationBreakdown.map((st) => (
                                  <tr key={st.origin} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                    <td className="py-1.5 px-3 font-bold">{st.origin}</td>
                                    <td className="py-1.5 px-3 text-right">{st.localTotal.toLocaleString(locale)}</td>
                                    <td className="py-1.5 px-3 text-right font-bold text-blue-600 dark:text-blue-400">{st.webCheckinCount.toLocaleString(locale)}</td>
                                    <td className="py-1.5 px-3 text-right">{st.airportCount.toLocaleString(locale)}</td>
                                    <td className="py-1.5 px-3 text-right font-bold">{st.webCheckinRatePct}%</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    }
                  >
                    {(isExpanded) => (
                      <Donut3DChart
                        variant="pie"
                        data={webCheckinChannelPieData}
                        centerValue={`${kpis.webCheckinRatePct}%`}
                        centerLabel="Web WB"
                        isExpanded={isExpanded}
                        heightClass={isExpanded ? "h-full min-h-[380px]" : "min-h-[240px]"}
                      />
                    )}
                  </ExpandableChartCard>
                </div>

                {/* Graphs Row 2: Cabin Adoption, Origin Station Rate & Flight # Ranking */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <ExpandableChartCard
                    variant="slate"
                    expandLabel={pick("Agrandir", "Expand")}
                    closeLabel={pick("Fermer", "Close")}
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 flex flex-col gap-3"
                    title={pick(
                      "Adoption WB par Cabine",
                      "WB Adoption by Cabin"
                    )}
                    expandedDetails={
                      <div className="overflow-x-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                        <table className="w-full text-left text-xs border-collapse">
                          <thead className="bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                            <tr>
                              <th className="py-2 px-3">{pick("Cabine", "Cabin")}</th>
                              <th className="py-2 px-3 text-right">{pick("Locaux", "Local Pax")}</th>
                              <th className="py-2 px-3 text-right">Web WB</th>
                              <th className="py-2 px-3 text-right">{pick("Comptoir", "Counter")}</th>
                              <th className="py-2 px-3 text-right">{pick("Taux WB %", "WB Rate %")}</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                            {webCheckinCabinBarData.map((row) => (
                              <tr key={row.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                <td className="py-2 px-3 font-bold">{row.name}</td>
                                <td className="py-2 px-3 text-right">{(row.wbCount + row.counterCount).toLocaleString(locale)}</td>
                                <td className="py-2 px-3 text-right font-bold text-blue-600 dark:text-blue-400">{row.wbCount.toLocaleString(locale)}</td>
                                <td className="py-2 px-3 text-right">{row.counterCount.toLocaleString(locale)}</td>
                                <td className="py-2 px-3 text-right font-bold">{row.ratePct}%</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    }
                  >
                    {(isExpanded) => (
                      <div className={isExpanded ? "h-full w-full" : "h-60 w-full"}>
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart
                            data={webCheckinCabinBarData}
                            margin={{ top: 14, right: 16, left: -12, bottom: 4 }}
                          >
                            <defs>
                              <linearGradient id="grad3dWbCab" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#3B82F6" />
                                <stop offset="100%" stopColor="#1D4ED8" />
                              </linearGradient>
                              <linearGradient id="grad3dCtrCab" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor={isDark ? "#64748B" : "#CBD5E1"} />
                                <stop offset="100%" stopColor={isDark ? "#334155" : "#94A3B8"} />
                              </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                            <XAxis
                              dataKey="name"
                              tick={{ fill: axisTickColor, fontSize: 11, fontWeight: 700 }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              yAxisId="pax"
                              tick={{ fill: axisTickColor, fontSize: 10, fontFamily: "monospace" }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              yAxisId="rate"
                              orientation="right"
                              domain={[0, 100]}
                              unit="%"
                              tick={{ fill: CHART_COLORS.loadFactor, fontSize: 10, fontFamily: "monospace" }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip contentStyle={tooltipStyle} />
                            <Legend wrapperStyle={{ fontSize: "11px" }} />
                            <Bar
                              yAxisId="pax"
                              dataKey="wbCount"
                              stackId="cab"
                              name={pick("Web Check-in (WB)", "Web Check-in (WB)")}
                              maxBarSize={44}
                              shape={(props: unknown) => (
                                <IsometricBar3DShape
                                  {...(props as Bar3DProps)}
                                  gradId="grad3dWbCab"
                                  sideColor="#1E3A8A"
                                  topColor="#93C5FD"
                                  showShadow
                                />
                              )}
                            />
                            <Bar
                              yAxisId="pax"
                              dataKey="counterCount"
                              stackId="cab"
                              name={pick("Comptoir", "Counter")}
                              maxBarSize={44}
                              shape={(props: unknown) => (
                                <IsometricBar3DShape
                                  {...(props as Bar3DProps)}
                                  gradId="grad3dCtrCab"
                                  sideColor={isDark ? "#1E293B" : "#64748B"}
                                  topColor={isDark ? "#94A3B8" : "#E2E8F0"}
                                  opacity={isDark ? 0.65 : 0.8}
                                />
                              )}
                            />
                            <Line
                              yAxisId="rate"
                              type="monotone"
                              dataKey="ratePct"
                              name={pick("Taux WB (%)", "WB Rate (%)")}
                              stroke={CHART_COLORS.loadFactor}
                              strokeWidth={2.5}
                              dot={{ r: 4, fill: CHART_COLORS.loadFactor }}
                            />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </ExpandableChartCard>

                  <ExpandableChartCard
                    variant="slate"
                    expandLabel={pick("Agrandir", "Expand")}
                    closeLabel={pick("Fermer", "Close")}
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 flex flex-col gap-3"
                    title={pick(
                      "Check-in Web par Escale de Départ",
                      "Web Check-in by Origin Station"
                    )}
                    headerRight={
                      <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
                        <button
                          type="button"
                          onClick={() => setWbStationSortMode("VOL")}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                            wbStationSortMode === "VOL"
                              ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs"
                              : "text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          {pick("Volume", "Volume")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setWbStationSortMode("RATE")}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition cursor-pointer ${
                            wbStationSortMode === "RATE"
                              ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs"
                              : "text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          {pick("Taux %", "Rate %")}
                        </button>
                      </div>
                    }
                    expandedDetails={
                      sortedWebCheckinStations.length > 0 ? (
                        <div className="space-y-3">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            {pick("Performance WB Détaillée par Escale", "Detailed WB Performance by Origin Station")} ({sortedWebCheckinStations.length})
                          </div>
                          <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                            <table className="w-full text-left text-xs border-collapse">
                              <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                                <tr>
                                  <th className="py-2 px-3">{pick("Escale", "Station")}</th>
                                  <th className="py-2 px-3 text-right">{pick("Vols", "Segs")}</th>
                                  <th className="py-2 px-3 text-right">{pick("Locaux", "Local")}</th>
                                  <th className="py-2 px-3 text-right">Web WB</th>
                                  <th className="py-2 px-3 text-right">{pick("Comptoir", "Counter")}</th>
                                  <th className="py-2 px-3 text-right">{pick("Taux WB %", "WB %")}</th>
                                  <th className="py-2 px-3 text-right">Y %</th>
                                  <th className="py-2 px-3 text-right">C %</th>
                                  <th className="py-2 px-3 text-right">{pick("Avec Bag.", "w/ Bags")}</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                                {sortedWebCheckinStations.map((st) => (
                                  <tr key={st.origin} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                    <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">{st.origin}</td>
                                    <td className="py-1.5 px-3 text-right">{st.segmentsCount}</td>
                                    <td className="py-1.5 px-3 text-right">{st.localTotal.toLocaleString(locale)}</td>
                                    <td
                                      className={`py-1.5 px-3 text-right ${
                                        wbStationSortMode === "VOL"
                                          ? "font-bold text-blue-600 dark:text-blue-400"
                                          : ""
                                      }`}
                                    >
                                      {st.webCheckinCount.toLocaleString(locale)}
                                    </td>
                                    <td className="py-1.5 px-3 text-right">{st.airportCount.toLocaleString(locale)}</td>
                                    <td
                                      className={`py-1.5 px-3 text-right font-bold ${
                                        wbStationSortMode === "RATE"
                                          ? "text-blue-600 dark:text-blue-400"
                                          : ""
                                      }`}
                                    >
                                      {st.webCheckinRatePct}%
                                    </td>
                                    <td className="py-1.5 px-3 text-right">{st.ecoRatePct}%</td>
                                    <td className="py-1.5 px-3 text-right">{st.bizRatePct}%</td>
                                    <td className="py-1.5 px-3 text-right">{st.withBagsCount}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ) : undefined
                    }
                  >
                    {(isExpanded) => (
                      <div className={isExpanded ? "h-full w-full" : "h-60 w-full"}>
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={
                              isExpanded
                                ? sortedWebCheckinStations
                                : sortedWebCheckinStations.slice(0, 8)
                            }
                            layout="vertical"
                            margin={{ top: 6, right: 24, left: 4, bottom: 4 }}
                          >
                            <defs>
                              <linearGradient id="grad3dWbStation" x1="0" y1="0" x2="1" y2="0">
                                <stop offset="0%" stopColor="#1D4ED8" />
                                <stop offset="100%" stopColor="#38BDF8" />
                              </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} horizontal={false} />
                            <XAxis
                              type="number"
                              domain={wbStationSortMode === "RATE" ? [0, 100] : [0, "auto"]}
                              tickFormatter={(v) =>
                                wbStationSortMode === "RATE" ? `${v}%` : `${v}`
                              }
                              tick={{ fill: axisTickColor, fontSize: 10, fontFamily: "monospace" }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              type="category"
                              dataKey="origin"
                              width={42}
                              interval={0}
                              tick={{
                                fill: axisTickColor,
                                fontSize: 11,
                                fontFamily: "monospace",
                                fontWeight: 700,
                              }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip
                              contentStyle={tooltipStyle}
                              formatter={(value: unknown, name: unknown, item: { payload?: { webCheckinCount?: number; webCheckinRatePct?: number; localTotal?: number } }) => {
                                const p = item?.payload;
                                if (wbStationSortMode === "RATE") {
                                  return [
                                    `${value}% (${(p?.webCheckinCount ?? 0).toLocaleString(locale)} / ${(p?.localTotal ?? 0).toLocaleString(locale)})`,
                                    String(name ?? ""),
                                  ];
                                }
                                return [
                                  `${Number(value ?? 0).toLocaleString(locale)} (${p?.webCheckinRatePct ?? 0}%)`,
                                  String(name ?? ""),
                                ];
                              }}
                            />
                            <Bar
                              dataKey={
                                wbStationSortMode === "RATE"
                                  ? "webCheckinRatePct"
                                  : "webCheckinCount"
                              }
                              name={
                                wbStationSortMode === "RATE"
                                  ? pick("Taux WB (%)", "WB Rate (%)")
                                  : pick("Passagers WB", "WB Passengers")
                              }
                              maxBarSize={18}
                              className="cursor-pointer"
                              onClick={(data) => {
                                const orig = (data as unknown as { origin?: string })?.origin;
                                if (orig) setOriginFilter((curr) => (curr === orig ? "ALL" : orig));
                              }}
                              shape={(props: unknown) => (
                                <HorizontalBar3DShape
                                  {...(props as Bar3DProps)}
                                  gradId="grad3dWbStation"
                                  sideColor="#1E3A8A"
                                  topColor="#93C5FD"
                                />
                              )}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </ExpandableChartCard>

                  <ExpandableChartCard
                    variant="slate"
                    expandLabel={pick("Agrandir", "Expand")}
                    closeLabel={pick("Fermer", "Close")}
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-4 flex flex-col gap-3"
                    title={pick(
                      "Top Vols KP par Volume & Taux WB",
                      "Top KP Flights by WB Volume & Rate"
                    )}
                    expandedDetails={
                      analytics.flightNumberGroups.length > 0 ? (
                        <div className="space-y-3">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            {pick("Classement Complet des Vols KP par Check-in Web", "Complete KP Flight Web Check-in Ranking")} ({analytics.flightNumberGroups.length})
                          </div>
                          <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                            <table className="w-full text-left text-xs border-collapse">
                              <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                                <tr>
                                  <th className="py-2 px-3">{pick("Vol", "Flight")}</th>
                                  <th className="py-2 px-3">{pick("Origines", "Origins")}</th>
                                  <th className="py-2 px-3 text-right">{pick("Locaux", "Local")}</th>
                                  <th className="py-2 px-3 text-right">Web WB</th>
                                  <th className="py-2 px-3 text-right">{pick("Comptoir", "Counter")}</th>
                                  <th className="py-2 px-3 text-right">{pick("Taux WB %", "WB %")}</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                                {[...analytics.flightNumberGroups]
                                  .sort((a, b) => b.webCheckinCount - a.webCheckinCount || b.traveledTotal - a.traveledTotal)
                                  .map((fg) => (
                                    <tr key={fg.flightNumber} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                      <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">KP{fg.flightNumber}</td>
                                      <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300 truncate max-w-[160px]">{fg.origins.join(", ")}</td>
                                      <td className="py-1.5 px-3 text-right">{fg.localTraveledTotal.toLocaleString(locale)}</td>
                                      <td className="py-1.5 px-3 text-right font-bold text-blue-600 dark:text-blue-400">{fg.webCheckinCount.toLocaleString(locale)}</td>
                                      <td className="py-1.5 px-3 text-right">{fg.airportCheckinCount.toLocaleString(locale)}</td>
                                      <td className="py-1.5 px-3 text-right font-bold">{fg.webCheckinRatePct}%</td>
                                    </tr>
                                  ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ) : undefined
                    }
                  >
                    {(isExpanded) => {
                      const wbFlightData = isExpanded
                        ? [...analytics.flightNumberGroups]
                            .sort((a, b) => b.webCheckinCount - a.webCheckinCount || b.traveledTotal - a.traveledTotal)
                            .map((fg) => ({
                              name: `KP${fg.flightNumber}`,
                              webCheckinCount: fg.webCheckinCount,
                              airportCheckinCount: fg.airportCheckinCount,
                              webCheckinRatePct: fg.webCheckinRatePct,
                            }))
                        : webCheckinTopFlightsData;
                      return (
                      <div className={isExpanded ? "h-full w-full" : "h-60 w-full"}>
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart
                            data={wbFlightData}
                            margin={{ top: 14, right: 14, left: -12, bottom: 8 }}
                          >
                            <defs>
                              <linearGradient id="grad3dWbFlt" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#6366F1" />
                                <stop offset="100%" stopColor="#1D4ED8" />
                              </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                            <XAxis
                              dataKey="name"
                              interval={0}
                              angle={wbFlightData.length > 7 ? -25 : 0}
                              textAnchor={wbFlightData.length > 7 ? "end" : "middle"}
                              height={wbFlightData.length > 7 ? 42 : 28}
                              tick={{ fill: axisTickColor, fontSize: 10, fontFamily: "monospace" }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              yAxisId="pax"
                              tick={{ fill: axisTickColor, fontSize: 10, fontFamily: "monospace" }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              yAxisId="rate"
                              orientation="right"
                              domain={[0, 100]}
                              unit="%"
                              tick={{ fill: CHART_COLORS.loadFactor, fontSize: 10, fontFamily: "monospace" }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip contentStyle={tooltipStyle} />
                            <Legend wrapperStyle={{ fontSize: "11px" }} />
                            <Bar
                              yAxisId="pax"
                              dataKey="webCheckinCount"
                              name={pick("Check-in WB", "WB Check-in")}
                              maxBarSize={28}
                              shape={(props: unknown) => (
                                <IsometricBar3DShape
                                  {...(props as Bar3DProps)}
                                  gradId="grad3dWbFlt"
                                  sideColor="#1E1B4B"
                                  topColor="#93C5FD"
                                  showShadow
                                />
                              )}
                            />
                            <Line
                              yAxisId="rate"
                              type="monotone"
                              dataKey="webCheckinRatePct"
                              name={pick("Taux WB (%)", "WB Rate (%)")}
                              stroke={CHART_COLORS.loadFactor}
                              strokeWidth={2.5}
                              dot={{ r: 3.5, fill: CHART_COLORS.loadFactor }}
                            />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                      );
                    }}
                  </ExpandableChartCard>
                </div>
              </div>

              {/* Detail Table: ONLY in WEB_CHECKIN detail lens (never in Global View) */}
              {biLens === "WEB_CHECKIN" && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <WebCheckinBadge size="md" />
                      <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                        {pick(
                          "Détail Check-in En Ligne (WB)",
                          "Online Check-in Breakdown (WB)"
                        )}
                      </h4>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
                        <button
                          type="button"
                          onClick={() => setWebCheckinTableMode("BY_ORIGIN")}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                            webCheckinTableMode === "BY_ORIGIN"
                              ? "bg-blue-600 text-white shadow-xs"
                              : "text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          {pick(`Escales (${filteredWbStations.length})`, `Stations (${filteredWbStations.length})`)}
                        </button>
                        <button
                          type="button"
                          onClick={() => setWebCheckinTableMode("BY_FLIGHT")}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                            webCheckinTableMode === "BY_FLIGHT"
                              ? "bg-blue-600 text-white shadow-xs"
                              : "text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          {pick(`N° Vol (${filteredWbFlights.length})`, `Flights (${filteredWbFlights.length})`)}
                        </button>
                        <button
                          type="button"
                          onClick={() => setWebCheckinTableMode("BY_SEGMENT")}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                            webCheckinTableMode === "BY_SEGMENT"
                              ? "bg-blue-600 text-white shadow-xs"
                              : "text-slate-600 dark:text-slate-300"
                          }`}
                        >
                          {pick(`Tronçons (${filteredWbSegments.length})`, `Segments (${filteredWbSegments.length})`)}
                        </button>
                      </div>

                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                        <input
                          type="text"
                          value={webCheckinSearch}
                          onChange={(e) => setWebCheckinSearch(e.target.value)}
                          placeholder={pick("Escale, vol, date...", "Station, flight, date...")}
                          className="pl-8 pr-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 w-44 sm:w-52"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          exportWebCheckinTableToPDF({
                            mode: webCheckinTableMode,
                            scopeLabel: buildScopeLabel(),
                            stations: filteredWbStations,
                            flights: filteredWbFlights.map((fg) => ({
                              flightLabel: `${fg.airline}${fg.flightNumber}`,
                              origins: fg.origins.join(", "),
                              segmentsCount: fg.segmentsCount,
                              traveledTotal: fg.traveledTotal,
                              localTraveledTotal: fg.localTraveledTotal,
                              webCheckinCount: fg.webCheckinCount,
                              airportCheckinCount: fg.airportCheckinCount,
                              webCheckinRatePct: fg.webCheckinRatePct,
                            })),
                            segments: filteredWbSegments.map((seg) => ({
                              dateKey: seg.dateKey,
                              flightLabel: `${seg.flight.airline}${seg.cleanFlightNumber}`,
                              sector: `${seg.flight.origin} -> ${seg.physicalDestination || seg.flight.primaryDestination}`,
                              traveledTotal: seg.traveledTotal,
                              localSeatedTotal: seg.localSeatedTotal,
                              webCheckinCount: seg.webCheckinCount,
                              airportCheckinCount: seg.airportCheckinCount,
                              webCheckinRatePct: seg.webCheckinRatePct,
                              ecoWb: seg.webCheckinEco,
                              bizWb: seg.webCheckinBiz,
                              withBagsCount: seg.webCheckinWithBagsCount,
                            })),
                            language,
                          })
                        }
                        className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                        <span>PDF</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          exportWebCheckinTableToExcel({
                            mode: webCheckinTableMode,
                            stations: filteredWbStations,
                            flights: filteredWbFlights.map((fg) => ({
                              flightLabel: `${fg.airline}${fg.flightNumber}`,
                              origins: fg.origins.join(", "),
                              segmentsCount: fg.segmentsCount,
                              traveledTotal: fg.traveledTotal,
                              localTraveledTotal: fg.localTraveledTotal,
                              webCheckinCount: fg.webCheckinCount,
                              airportCheckinCount: fg.airportCheckinCount,
                              webCheckinRatePct: fg.webCheckinRatePct,
                            })),
                            segments: filteredWbSegments.map((seg) => ({
                              dateKey: seg.dateKey,
                              flightLabel: `${seg.flight.airline}${seg.cleanFlightNumber}`,
                              sector: `${seg.flight.origin} -> ${seg.physicalDestination || seg.flight.primaryDestination}`,
                              traveledTotal: seg.traveledTotal,
                              localSeatedTotal: seg.localSeatedTotal,
                              webCheckinCount: seg.webCheckinCount,
                              airportCheckinCount: seg.airportCheckinCount,
                              webCheckinRatePct: seg.webCheckinRatePct,
                              ecoWb: seg.webCheckinEco,
                              bizWb: seg.webCheckinBiz,
                              withBagsCount: seg.webCheckinWithBagsCount,
                            })),
                            language,
                          })
                        }
                        className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>Excel</span>
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto max-h-[380px] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    {webCheckinTableMode === "BY_ORIGIN" ? (
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 uppercase tracking-wider font-bold text-[10px]">
                          <tr>
                            <th className="py-2.5 px-3">{pick("Escale", "Station")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Vols", "Flights")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Pax Transportés", "Traveled Pax")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Locaux", "Local")}</th>
                            <th className="py-2.5 px-3 text-right">
                              {pick("Check-in Web (WB)", "Web Check-in (WB)")} ·{" "}
                              {kpis.webCheckinTotal} WB
                            </th>
                            <th className="py-2.5 px-3 text-right">{pick("Comptoir", "Counter")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Taux WB (% Loc.)", "WB Rate (% Local)")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Éco Y WB", "Eco Y WB")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Biz C WB", "Biz C WB")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Avec Bag.", "w/ Bags")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                          {filteredWbStations.map((st) => (
                            <tr
                              key={st.origin}
                              className="hover:bg-blue-50/40 dark:hover:bg-blue-950/20 transition-colors"
                            >
                              <td className="py-2 px-3 font-bold text-slate-900 dark:text-slate-100">
                                {st.origin}
                              </td>
                              <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                {st.segmentsCount}
                              </td>
                              <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                {st.traveledTotal.toLocaleString(locale)}
                              </td>
                              <td className="py-2 px-3 text-right font-semibold text-slate-800 dark:text-slate-200">
                                {st.localTotal.toLocaleString(locale)}
                              </td>
                              <td className="py-2 px-3 text-right font-bold text-blue-600 dark:text-blue-400">
                                <span className="inline-flex items-center gap-1.5">
                                  <WebCheckinBadge size="xs" />
                                  {st.webCheckinCount.toLocaleString(locale)}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                {st.airportCount.toLocaleString(locale)}
                              </td>
                              <td className="py-2 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                                {st.webCheckinRatePct}%
                              </td>
                              <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">
                                {st.ecoWb} ({st.ecoRatePct}%)
                              </td>
                              <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">
                                {st.bizWb} ({st.bizRatePct}%)
                              </td>
                              <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                {st.withBagsCount}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : webCheckinTableMode === "BY_FLIGHT" ? (
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 uppercase tracking-wider font-bold text-[10px]">
                          <tr>
                            <th className="py-2.5 px-3">{pick("Vol", "Flight")}</th>
                            <th className="py-2.5 px-3">{pick("Origines", "Origins")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Vols", "Segs")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Pax Transportés", "Traveled Pax")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Locaux", "Local")}</th>
                            <th className="py-2.5 px-3 text-right">
                              {pick("Check-in Web (WB)", "Web Check-in (WB)")} ·{" "}
                              {kpis.webCheckinTotal} WB
                            </th>
                            <th className="py-2.5 px-3 text-right">{pick("Comptoir", "Counter")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Taux WB (% Loc.)", "WB Rate (% Local)")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                          {filteredWbFlights.map((fg) => (
                            <tr
                              key={fg.flightNumber}
                              className="hover:bg-blue-50/40 dark:hover:bg-blue-950/20 transition-colors"
                            >
                              <td className="py-2 px-3 font-bold text-slate-900 dark:text-slate-100">
                                {fg.airline}
                                {fg.flightNumber}
                              </td>
                              <td className="py-2 px-3 text-slate-600 dark:text-slate-400">
                                {fg.origins.join(", ")}
                              </td>
                              <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                {fg.segmentsCount}
                              </td>
                              <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                {fg.traveledTotal.toLocaleString(locale)}
                              </td>
                              <td className="py-2 px-3 text-right font-semibold text-slate-800 dark:text-slate-200">
                                {fg.localTraveledTotal.toLocaleString(locale)}
                              </td>
                              <td className="py-2 px-3 text-right font-bold text-blue-600 dark:text-blue-400">
                                <span className="inline-flex items-center gap-1.5">
                                  <WebCheckinBadge size="xs" />
                                  {fg.webCheckinCount.toLocaleString(locale)}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                {fg.airportCheckinCount.toLocaleString(locale)}
                              </td>
                              <td className="py-2 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                                {fg.webCheckinRatePct}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 uppercase tracking-wider font-bold text-[10px]">
                          <tr>
                            <th className="py-2.5 px-3">{pick("Date", "Date")}</th>
                            <th className="py-2.5 px-3">{pick("Vol", "Flight")}</th>
                            <th className="py-2.5 px-3">{pick("Tronçon", "Sector")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Pax", "Pax")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Locaux", "Local")}</th>
                            <th className="py-2.5 px-3 text-right">
                              {pick("Check-in Web (WB)", "Web Check-in (WB)")} ·{" "}
                              {kpis.webCheckinTotal} WB
                            </th>
                            <th className="py-2.5 px-3 text-right">{pick("Comptoir", "Counter")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Taux WB (% Loc.)", "WB Rate (% Local)")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Y / C WB", "Y / C WB")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Bag. WB", "WB Bags")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                          {filteredWbSegments.map((seg) => (
                            <tr
                              key={seg.flight.id}
                              className="hover:bg-blue-50/40 dark:hover:bg-blue-950/20 transition-colors"
                            >
                              <td className="py-2 px-3 text-slate-700 dark:text-slate-300">
                                {seg.dateKey}
                              </td>
                              <td className="py-2 px-3 font-bold text-slate-900 dark:text-slate-100">
                                {seg.flight.airline}
                                {seg.cleanFlightNumber}
                              </td>
                              <td className="py-2 px-3 text-slate-700 dark:text-slate-300">
                                {seg.flight.origin} → {seg.physicalDestination || seg.flight.primaryDestination}
                              </td>
                              <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                {seg.traveledTotal}
                              </td>
                              <td className="py-2 px-3 text-right font-semibold text-slate-800 dark:text-slate-200">
                                {seg.localSeatedTotal}
                              </td>
                              <td className="py-2 px-3 text-right font-bold text-blue-600 dark:text-blue-400">
                                <span className="inline-flex items-center gap-1.5">
                                  <WebCheckinBadge size="xs" />
                                  {seg.webCheckinCount}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                {seg.airportCheckinCount}
                              </td>
                              <td className="py-2 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400">
                                {seg.webCheckinRatePct}%
                              </td>
                              <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                {seg.webCheckinEco}Y / {seg.webCheckinBiz}C
                              </td>
                              <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                {seg.webCheckinWithBagsCount}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Dedicated Baggage & Compliance Module */}
          {!isScheduleOnlyView && (biLens === "ALL" || biLens === "BAGGAGE") && (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <ExpandableChartCard
                  variant="slate"
                  expandLabel={pick("Agrandir", "Expand")}
                  closeLabel={pick("Fermer", "Close")}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3"
                  title={pick(
                    "Charge Bagages Quotidienne & Poids Moyen / Passager",
                    "Daily Baggage Payload & Avg Weight / Passenger"
                  )}
                  expandedDetails={
                    analytics.dailySeries.length > 0 ? (
                      <div className="space-y-3">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {pick("Détail Quotidien Charge Bagages & Conformité", "Daily Baggage Payload & Compliance Breakdown")}
                        </div>
                        <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                              <tr>
                                <th className="py-2 px-3">{pick("Date", "Date")}</th>
                                <th className="py-2 px-3 text-right">{pick("Pax", "Pax")}</th>
                                <th className="py-2 px-3 text-right">{pick("Pièces", "Bags")}</th>
                                <th className="py-2 px-3 text-right">{pick("Poids (kg)", "Weight (kg)")}</th>
                                <th className="py-2 px-3 text-right">{pick("Moy. kg/pax", "Avg kg/pax")}</th>
                                <th className="py-2 px-3 text-right">EMD</th>
                                <th className="py-2 px-3 text-right">{pick("Écarts Non Couv.", "Uncov. Dev.")}</th>
                                <th className="py-2 px-3 text-right">{pick("Poids Manq.", "Missing Wt")}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                              {analytics.dailySeries.map((d) => (
                                <tr key={d.dateKey} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                  <td className="py-1.5 px-3 font-bold">{d.dateKey}</td>
                                  <td className="py-1.5 px-3 text-right">{d.traveledTotal.toLocaleString(locale)}</td>
                                  <td className="py-1.5 px-3 text-right">{d.bagsCount.toLocaleString(locale)}</td>
                                  <td className="py-1.5 px-3 text-right font-bold text-teal-600 dark:text-teal-400">{Math.round(d.totalWeight).toLocaleString(locale)}</td>
                                  <td className="py-1.5 px-3 text-right">{d.avgWeightPerPax}</td>
                                  <td className="py-1.5 px-3 text-right text-indigo-600 dark:text-indigo-400 font-semibold">{d.emdCount}</td>
                                  <td className="py-1.5 px-3 text-right text-rose-600 dark:text-rose-400 font-semibold">{d.uncoveredDeviations}</td>
                                  <td className="py-1.5 px-3 text-right text-amber-600 dark:text-amber-400 font-semibold">{d.missingBagWeightCount}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : undefined
                  }
                >
                  {(isExpanded) => (
                    <div className={isExpanded ? "h-full w-full" : "h-64 w-full"}>
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart
                          data={analytics.dailySeries}
                          margin={{ top: 14, right: 16, left: -6, bottom: 5 }}
                        >
                          <defs>
                            <linearGradient id="grad3dTeal" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#2DD4BF" />
                              <stop offset="100%" stopColor="#0F766E" />
                            </linearGradient>
                          </defs>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke={gridStroke}
                            vertical={false}
                          />
                          <XAxis
                            dataKey="dateKey"
                            tick={{
                              fill: axisTickColor,
                              fontSize: 11,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            yAxisId="kg"
                            tick={{
                              fill: axisTickColor,
                              fontSize: 10,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            yAxisId="avg"
                            orientation="right"
                            unit="kg"
                            tick={{
                              fill: CHART_COLORS.forecast,
                              fontSize: 10,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip contentStyle={tooltipStyle} />
                          <Legend wrapperStyle={{ fontSize: "11px" }} />
                          <Bar
                            yAxisId="kg"
                            dataKey="totalWeight"
                            name={pick("Poids Total (kg)", "Total Weight (kg)")}
                            fill={CHART_COLORS.teal}
                            maxBarSize={34}
                            shape={(props: unknown) => (
                              <IsometricBar3DShape
                                {...(props as Bar3DProps)}
                                gradId="grad3dTeal"
                                sideColor="#115E59"
                                topColor="#5EEAD4"
                                showShadow
                              />
                            )}
                          />
                          <Line
                            yAxisId="avg"
                            type="monotone"
                            dataKey="avgWeightPerPax"
                            name={pick("Moy. kg/pax", "Avg kg/pax")}
                            stroke={CHART_COLORS.forecast}
                            strokeWidth={2.5}
                            dot={{ r: 3.5, fill: CHART_COLORS.forecast }}
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </ExpandableChartCard>

                <ExpandableChartCard
                  variant="slate"
                  expandLabel={pick("Agrandir", "Expand")}
                  closeLabel={pick("Fermer", "Close")}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3"
                  title={pick(
                    "Conformité Bagages, EMD & Poids Manquants",
                    "Baggage Compliance, EMD Coverage & Missing Weights"
                  )}
                  expandedDetails={
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2">
                          <div className="text-[10px] text-slate-500">{pick("Pièces Bag.", "Total Bags")}</div>
                          <div className="text-sm font-extrabold font-mono">{kpis.totalBags.toLocaleString(locale)}</div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2">
                          <div className="text-[10px] text-slate-500">{pick("Poids Total", "Total Weight")}</div>
                          <div className="text-sm font-extrabold font-mono text-teal-600 dark:text-teal-400">{Math.round(kpis.totalWeight).toLocaleString(locale)} kg</div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2">
                          <div className="text-[10px] text-slate-500">{pick("Moy. kg/pax", "Avg kg/pax")}</div>
                          <div className="text-sm font-extrabold font-mono">{kpis.avgWeightPerPax} kg</div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2">
                          <div className="text-[10px] text-slate-500">EMD</div>
                          <div className="text-sm font-extrabold font-mono text-indigo-600 dark:text-indigo-400">{kpis.emdCount.toLocaleString(locale)}</div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2">
                          <div className="text-[10px] text-slate-500">{pick("Écarts Non Couv.", "Uncov. Dev.")}</div>
                          <div className="text-sm font-extrabold font-mono text-rose-600 dark:text-rose-400">{kpis.uncoveredDeviations.toLocaleString(locale)}</div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2">
                          <div className="text-[10px] text-slate-500">{pick("Poids Manq.", "Missing Wt")}</div>
                          <div className="text-sm font-extrabold font-mono text-amber-600 dark:text-amber-400">{kpis.missingBagWeightCount.toLocaleString(locale)}</div>
                        </div>
                      </div>
                      {analytics.segmentMetrics.length > 0 && (
                        <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                              <tr>
                                <th className="py-2 px-3">{pick("Date", "Date")}</th>
                                <th className="py-2 px-3">{pick("Vol", "Flight")}</th>
                                <th className="py-2 px-3">{pick("Tronçon", "Sector")}</th>
                                <th className="py-2 px-3 text-right">{pick("Bag.", "Bags")}</th>
                                <th className="py-2 px-3 text-right">{pick("Poids (kg)", "Wt (kg)")}</th>
                                <th className="py-2 px-3 text-right">EMD</th>
                                <th className="py-2 px-3 text-right">{pick("Écarts", "Dev.")}</th>
                                <th className="py-2 px-3 text-right">{pick("Manq.", "Miss.")}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                              {[...analytics.segmentMetrics]
                                .sort((a, b) => (b.flight.baggageUncoveredDeviationsCount + (b.flight.baggageMissingWeightCount || 0)) - (a.flight.baggageUncoveredDeviationsCount + (a.flight.baggageMissingWeightCount || 0)) || b.totalWeight - a.totalWeight)
                                .slice(0, 20)
                                .map((seg) => (
                                  <tr key={seg.flight.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                    <td className="py-1.5 px-3">{seg.dateKey}</td>
                                    <td className="py-1.5 px-3 font-bold">{seg.flight.airline}{seg.cleanFlightNumber}</td>
                                    <td className="py-1.5 px-3">{seg.flight.origin} → {seg.flight.primaryDestination}</td>
                                    <td className="py-1.5 px-3 text-right">{seg.bagsCount}</td>
                                    <td className="py-1.5 px-3 text-right font-bold text-teal-600 dark:text-teal-400">{Math.round(seg.totalWeight).toLocaleString(locale)}</td>
                                    <td className="py-1.5 px-3 text-right">{seg.flight.emdCount}</td>
                                    <td className="py-1.5 px-3 text-right text-rose-600 dark:text-rose-400 font-bold">{seg.flight.baggageUncoveredDeviationsCount}</td>
                                    <td className="py-1.5 px-3 text-right text-amber-600 dark:text-amber-400 font-bold">{seg.flight.baggageMissingWeightCount || 0}</td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  }
                >
                  {(isExpanded) => (
                    <Donut3DChart
                      data={baggageCompliancePieData}
                      centerValue={`${kpis.deviationRatePct}%`}
                      centerLabel={pick("Taux écart", "Deviation")}
                      isExpanded={isExpanded}
                      heightClass={isExpanded ? "h-full min-h-[380px]" : "min-h-[256px]"}
                    />
                  )}
                </ExpandableChartCard>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <ExpandableChartCard
                  variant="slate"
                  expandLabel={pick("Agrandir", "Expand")}
                  closeLabel={pick("Fermer", "Close")}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3"
                  title={pick(
                    "Poids Total des Bagages par Escale (kg)",
                    "Total Baggage Weight by Station (kg)"
                  )}
                  headerRight={
                    originFilter !== "ALL" ? (
                      <button
                        type="button"
                        onClick={() => setOriginFilter("ALL")}
                        className="text-[11px] font-semibold text-indigo-600 dark:text-amber-400 hover:underline cursor-pointer"
                      >
                        {originFilter} ✕
                      </button>
                    ) : undefined
                  }
                  expandedDetails={
                    baggageStationsByWeight.length > 0 ? (
                      <div className="space-y-3">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {pick(
                            "Poids Total Bagages par Escale de Départ",
                            "Total Baggage Weight by Departure Station"
                          )}{" "}
                          ({baggageStationsByWeight.length})
                        </div>
                        <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                              <tr>
                                <th className="py-2 px-3">{pick("Escale", "Station")}</th>
                                <th className="py-2 px-3 text-right">{pick("Vols", "Segs")}</th>
                                <th className="py-2 px-3 text-right">{pick("Pax", "Pax")}</th>
                                <th className="py-2 px-3 text-right">{pick("Poids (kg)", "Weight (kg)")}</th>
                                <th className="py-2 px-3 text-right">{pick("Moy. kg/bag", "Avg kg/bag")}</th>
                                <th className="py-2 px-3 text-right">{pick("Moy. kg/pax", "Avg kg/pax")}</th>
                                <th className="py-2 px-3 text-right">{pick("Manq.", "Miss.")}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                              {baggageStationsByWeight.map((st) => (
                                <tr key={st.station} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                  <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">
                                    {st.station}
                                  </td>
                                  <td className="py-1.5 px-3 text-right">{st.segmentsCount}</td>
                                  <td className="py-1.5 px-3 text-right">{st.traveledTotal.toLocaleString(locale)}</td>
                                  <td className="py-1.5 px-3 text-right font-bold text-teal-600 dark:text-teal-400">
                                    {st.totalWeightRounded.toLocaleString(locale)}
                                  </td>
                                  <td className="py-1.5 px-3 text-right">{st.avgKgPerBag}</td>
                                  <td className="py-1.5 px-3 text-right">{st.avgKgPerPax}</td>
                                  <td className="py-1.5 px-3 text-right text-amber-600 dark:text-amber-400 font-semibold">
                                    {st.missingBagWeightCount}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : undefined
                  }
                >
                  {(isExpanded) =>
                    baggageStationsByWeight.length === 0 ? (
                      <div className="h-64 flex items-center justify-center text-xs text-slate-400 dark:text-slate-500">
                        {pick(
                          "Aucune donnée bagages disponible pour cette sélection.",
                          "No baggage data available for this selection."
                        )}
                      </div>
                    ) : (
                      <div className={isExpanded ? "h-full w-full" : "h-64 w-full"}>
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={
                              isExpanded
                                ? baggageStationsByWeight
                                : baggageStationsByWeight.slice(0, 10)
                            }
                            margin={{ top: 14, right: 16, left: 4, bottom: 5 }}
                          >
                            <defs>
                              <linearGradient id="grad3dStationBagWeight" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#2DD4BF" />
                                <stop offset="100%" stopColor="#0F766E" />
                              </linearGradient>
                            </defs>
                            <CartesianGrid
                              strokeDasharray="3 3"
                              stroke={gridStroke}
                              vertical={false}
                            />
                            <XAxis
                              dataKey="station"
                              tick={{
                                fill: axisTickColor,
                                fontSize: 11,
                                fontFamily: "monospace",
                                fontWeight: 700,
                              }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              tick={{
                                fill: axisTickColor,
                                fontSize: 10,
                                fontFamily: "monospace",
                              }}
                              axisLine={false}
                              tickLine={false}
                              tickFormatter={(v) =>
                                v >= 1000 ? `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}t` : `${v}`
                              }
                            />
                            <Tooltip
                              contentStyle={tooltipStyle}
                              formatter={(value, name, item) => {
                                const num = Number(value ?? 0);
                                const p = (item?.payload ?? {}) as { avgKgPerBag?: number };
                                return [
                                  `${num.toLocaleString(locale)} kg (${p.avgKgPerBag ?? 0} kg/bag)`,
                                  String(name ?? ""),
                                ];
                              }}
                            />
                            <Bar
                              dataKey="totalWeightRounded"
                              name={pick("Poids Total (kg)", "Total Weight (kg)")}
                              fill={CHART_COLORS.teal}
                              maxBarSize={32}
                              className="cursor-pointer"
                              onClick={(data) => {
                                const st = (data as unknown as { station?: string })?.station;
                                if (st) setOriginFilter((curr) => (curr === st ? "ALL" : st));
                              }}
                              shape={(props: unknown) => (
                                <IsometricBar3DShape
                                  {...(props as Bar3DProps)}
                                  gradId="grad3dStationBagWeight"
                                  sideColor="#115E59"
                                  topColor="#5EEAD4"
                                  showShadow
                                />
                              )}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )
                  }
                </ExpandableChartCard>

                <ExpandableChartCard
                  variant="slate"
                  expandLabel={pick("Agrandir", "Expand")}
                  closeLabel={pick("Fermer", "Close")}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3"
                  title={pick(
                    "Nombre Total de Bagages par Escale (Pièces)",
                    "Total Baggage Count by Station (Pieces)"
                  )}
                  headerRight={
                    originFilter !== "ALL" ? (
                      <button
                        type="button"
                        onClick={() => setOriginFilter("ALL")}
                        className="text-[11px] font-semibold text-indigo-600 dark:text-amber-400 hover:underline cursor-pointer"
                      >
                        {originFilter} ✕
                      </button>
                    ) : undefined
                  }
                  expandedDetails={
                    baggageStationsByCount.length > 0 ? (
                      <div className="space-y-3">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {pick(
                            "Nombre Total de Pièces par Escale de Départ",
                            "Total Baggage Pieces by Departure Station"
                          )}{" "}
                          ({baggageStationsByCount.length})
                        </div>
                        <div className="max-h-60 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                              <tr>
                                <th className="py-2 px-3">{pick("Escale", "Station")}</th>
                                <th className="py-2 px-3 text-right">{pick("Vols", "Segs")}</th>
                                <th className="py-2 px-3 text-right">{pick("Pax", "Pax")}</th>
                                <th className="py-2 px-3 text-right">{pick("Pièces", "Bags")}</th>
                                <th className="py-2 px-3 text-right">{pick("Bag./pax", "Bags/pax")}</th>
                                <th className="py-2 px-3 text-right">EMD</th>
                                <th className="py-2 px-3 text-right">{pick("Écarts", "Dev.")}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                              {baggageStationsByCount.map((st) => (
                                <tr key={st.station} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                  <td className="py-1.5 px-3 font-bold text-slate-900 dark:text-slate-100">
                                    {st.station}
                                  </td>
                                  <td className="py-1.5 px-3 text-right">{st.segmentsCount}</td>
                                  <td className="py-1.5 px-3 text-right">{st.traveledTotal.toLocaleString(locale)}</td>
                                  <td className="py-1.5 px-3 text-right font-bold text-indigo-600 dark:text-indigo-400">
                                    {st.bagsCount.toLocaleString(locale)}
                                  </td>
                                  <td className="py-1.5 px-3 text-right">{st.avgBagsPerPax}</td>
                                  <td className="py-1.5 px-3 text-right text-indigo-600 dark:text-indigo-400 font-semibold">
                                    {st.emdCount}
                                  </td>
                                  <td className="py-1.5 px-3 text-right text-rose-600 dark:text-rose-400 font-semibold">
                                    {st.uncoveredDeviations}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : undefined
                  }
                >
                  {(isExpanded) =>
                    baggageStationsByCount.length === 0 ? (
                      <div className="h-64 flex items-center justify-center text-xs text-slate-400 dark:text-slate-500">
                        {pick(
                          "Aucune donnée bagages disponible pour cette sélection.",
                          "No baggage data available for this selection."
                        )}
                      </div>
                    ) : (
                      <div className={isExpanded ? "h-full w-full" : "h-64 w-full"}>
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={
                              isExpanded
                                ? baggageStationsByCount
                                : baggageStationsByCount.slice(0, 10)
                            }
                            margin={{ top: 14, right: 16, left: 4, bottom: 5 }}
                          >
                            <defs>
                              <linearGradient id="grad3dStationBagCount" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#818CF8" />
                                <stop offset="100%" stopColor="#4338CA" />
                              </linearGradient>
                            </defs>
                            <CartesianGrid
                              strokeDasharray="3 3"
                              stroke={gridStroke}
                              vertical={false}
                            />
                            <XAxis
                              dataKey="station"
                              tick={{
                                fill: axisTickColor,
                                fontSize: 11,
                                fontFamily: "monospace",
                                fontWeight: 700,
                              }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              tick={{
                                fill: axisTickColor,
                                fontSize: 10,
                                fontFamily: "monospace",
                              }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip
                              contentStyle={tooltipStyle}
                              formatter={(value, name, item) => {
                                const num = Number(value ?? 0);
                                const p = (item?.payload ?? {}) as { avgBagsPerPax?: number };
                                return [
                                  `${num.toLocaleString(locale)} ${pick("pièces", "pcs")} (${p.avgBagsPerPax ?? 0}/pax)`,
                                  String(name ?? ""),
                                ];
                              }}
                            />
                            <Bar
                              dataKey="bagsCount"
                              name={pick("Nombre de Bagages", "Total Bags")}
                              fill="#6366F1"
                              maxBarSize={32}
                              className="cursor-pointer"
                              onClick={(data) => {
                                const st = (data as unknown as { station?: string })?.station;
                                if (st) setOriginFilter((curr) => (curr === st ? "ALL" : st));
                              }}
                              shape={(props: unknown) => (
                                <IsometricBar3DShape
                                  {...(props as Bar3DProps)}
                                  gradId="grad3dStationBagCount"
                                  sideColor="#312E81"
                                  topColor="#A5B4FC"
                                  showShadow
                                />
                              )}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )
                  }
                </ExpandableChartCard>
              </div>

              {/* Dedicated Baggage Audit Table (Detail Lens Only — hidden in Global View) */}
              {biLens === "BAGGAGE" && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 border border-amber-200 dark:border-amber-800 shrink-0">
                      <Briefcase className="w-5 h-5" />
                    </div>
                    <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                      {pick("Audit Bagages par Vol", "Baggage Audit by Flight")}
                    </h4>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => setBaggageOnlyIssues(false)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                          !baggageOnlyIssues
                            ? "bg-amber-500 text-slate-950 font-bold shadow-xs"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {pick("Tous les vols", "All flights")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setBaggageOnlyIssues(true)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                          baggageOnlyIssues
                            ? "bg-amber-500 text-slate-950 font-bold shadow-xs"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {pick("Écarts / Poids manq.", "Deviations / Missing")}
                      </button>
                    </div>

                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                      <input
                        type="text"
                        value={baggageSearch}
                        onChange={(e) => setBaggageSearch(e.target.value)}
                        placeholder={pick("Vol, escale, immat...", "Flight, station, reg...")}
                        className="pl-8 pr-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-amber-500 w-44 sm:w-52"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        exportBaggageAuditToPDF({
                          rows: filteredBaggageSegments.map((seg) => ({
                            dateKey: seg.dateKey,
                            flightLabel: `${seg.flight.airline}${seg.cleanFlightNumber}`,
                            sector: `${seg.flight.origin} -> ${seg.flight.primaryDestination}`,
                            traveledTotal: seg.traveledTotal,
                            bagsCount: seg.bagsCount,
                            totalWeight: seg.totalWeight,
                            avgKgPerPax:
                              seg.traveledTotal > 0
                                ? Number((seg.totalWeight / seg.traveledTotal).toFixed(1))
                                : 0,
                            emdCount: seg.flight.emdCount,
                            uncoveredDeviations: seg.flight.baggageUncoveredDeviationsCount,
                            missingWeightCount: seg.flight.baggageMissingWeightCount || 0,
                          })),
                          scopeLabel: buildScopeLabel(),
                          language,
                        })
                      }
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                      <span>PDF</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        exportBaggageAuditToExcel({
                          rows: filteredBaggageSegments.map((seg) => ({
                            dateKey: seg.dateKey,
                            flightLabel: `${seg.flight.airline}${seg.cleanFlightNumber}`,
                            sector: `${seg.flight.origin} -> ${seg.flight.primaryDestination}`,
                            traveledTotal: seg.traveledTotal,
                            bagsCount: seg.bagsCount,
                            totalWeight: seg.totalWeight,
                            avgKgPerPax:
                              seg.traveledTotal > 0
                                ? Number((seg.totalWeight / seg.traveledTotal).toFixed(1))
                                : 0,
                            emdCount: seg.flight.emdCount,
                            uncoveredDeviations: seg.flight.baggageUncoveredDeviationsCount,
                            missingWeightCount: seg.flight.baggageMissingWeightCount || 0,
                          })),
                          language,
                        })
                      }
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Excel</span>
                    </button>
                  </div>
                </div>

                {filteredBaggageSegments.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    {pick(
                      "Aucun vol correspondant à ce filtre bagages.",
                      "No flights match this baggage filter."
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[360px] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 uppercase tracking-wider font-bold text-[10px]">
                        <tr>
                          <th className="py-2.5 px-3">{pick("Date", "Date")}</th>
                          <th className="py-2.5 px-3">{pick("Vol", "Flight")}</th>
                          <th className="py-2.5 px-3">{pick("Tronçon", "Sector")}</th>
                          <th className="py-2.5 px-3 text-right">{pick("Pax", "Pax")}</th>
                          <th className="py-2.5 px-3 text-right">{pick("Bagages", "Bags")}</th>
                          <th className="py-2.5 px-3 text-right">{pick("Poids (kg)", "Weight (kg)")}</th>
                          <th className="py-2.5 px-3 text-right">{pick("Moy. kg/pax", "Avg kg/pax")}</th>
                          <th className="py-2.5 px-3 text-right">EMD</th>
                          <th className="py-2.5 px-3 text-right">{pick("Écarts Non Couv.", "Uncov. Dev.")}</th>
                          <th className="py-2.5 px-3 text-right">{pick("Poids Manq.", "Missing Wt")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                        {filteredBaggageSegments.map((seg) => {
                          const avgKg =
                            seg.traveledTotal > 0
                              ? (seg.totalWeight / seg.traveledTotal).toFixed(1)
                              : "0.0";
                          return (
                            <tr
                              key={seg.flight.id}
                              className="hover:bg-amber-50/40 dark:hover:bg-amber-950/20 transition-colors"
                            >
                              <td className="py-2 px-3 text-slate-700 dark:text-slate-300">
                                {seg.dateKey}
                              </td>
                              <td className="py-2 px-3 font-bold text-slate-900 dark:text-slate-100">
                                {seg.flight.airline}
                                {seg.cleanFlightNumber}
                              </td>
                              <td className="py-2 px-3 text-slate-700 dark:text-slate-300">
                                {seg.flight.origin} → {seg.flight.primaryDestination}
                              </td>
                              <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">
                                {seg.traveledTotal}
                              </td>
                              <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">
                                {seg.bagsCount}
                              </td>
                              <td className="py-2 px-3 text-right font-bold text-teal-600 dark:text-teal-400">
                                {Math.round(seg.totalWeight).toLocaleString(locale)}
                              </td>
                              <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                {avgKg}
                              </td>
                              <td className="py-2 px-3 text-right text-indigo-600 dark:text-indigo-400 font-semibold">
                                {seg.flight.emdCount}
                              </td>
                              <td className="py-2 px-3 text-right">
                                {seg.flight.baggageUncoveredDeviationsCount > 0 ? (
                                  <span className="px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 font-bold text-[11px]">
                                    {seg.flight.baggageUncoveredDeviationsCount}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">0</span>
                                )}
                              </td>
                              <td className="py-2 px-3 text-right">
                                {(seg.flight.baggageMissingWeightCount || 0) > 0 ? (
                                  <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 font-bold text-[11px]">
                                    {seg.flight.baggageMissingWeightCount || 0}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">0</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                </div>
              )}
            </>
          )}

          {/* Dedicated No-Show & Integrity Module */}
          {!isScheduleOnlyView && (biLens === "ALL" || biLens === "NOSHOW") && (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <ExpandableChartCard
                  variant="slate"
                  expandLabel={pick("Agrandir", "Expand")}
                  closeLabel={pick("Fermer", "Close")}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3"
                  title={pick(
                    "Transportés vs No-Show / Sans Siège",
                    "Traveled vs No-Show / Unseated"
                  )}
                  expandedDetails={
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2">
                          <div className="text-[10px] text-slate-500">{pick("Listés", "Listed")}</div>
                          <div className="text-sm font-extrabold font-mono">{analytics.noShowReport.summary.listedTotal.toLocaleString(locale)}</div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2">
                          <div className="text-[10px] text-slate-500">{pick("Transportés", "Traveled")}</div>
                          <div className="text-sm font-extrabold font-mono text-emerald-600 dark:text-emerald-400">{analytics.noShowReport.summary.traveledTotal.toLocaleString(locale)}</div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2">
                          <div className="text-[10px] text-slate-500">No-Show Total</div>
                          <div className="text-sm font-extrabold font-mono text-rose-600 dark:text-rose-400">{analytics.noShowReport.summary.totalNoShow.toLocaleString(locale)} ({analytics.noShowReport.summary.noShowRatePct}%)</div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2">
                          <div className="text-[10px] text-slate-500">NS Éco / Biz</div>
                          <div className="text-sm font-extrabold font-mono">Y:{analytics.noShowReport.summary.noShowEco} / C:{analytics.noShowReport.summary.noShowBiz}</div>
                        </div>
                        <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-2">
                          <div className="text-[10px] text-slate-500">{pick("Vols impactés", "Affected Flts")}</div>
                          <div className="text-sm font-extrabold font-mono">{analytics.noShowReport.summary.flightsAffectedCount} / {analytics.noShowReport.summary.totalFlightsCount}</div>
                        </div>
                      </div>
                      {analytics.noShowReport.byFlight.length > 0 && (
                        <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                              <tr>
                                <th className="py-2 px-3">{pick("Date", "Date")}</th>
                                <th className="py-2 px-3">{pick("Vol", "Flight")}</th>
                                <th className="py-2 px-3">{pick("Tronçon", "Sector")}</th>
                                <th className="py-2 px-3 text-right">{pick("Listés", "Listed")}</th>
                                <th className="py-2 px-3 text-right">{pick("Transp.", "Trav.")}</th>
                                <th className="py-2 px-3 text-right">No-Show</th>
                                <th className="py-2 px-3 text-right">{pick("Taux %", "Rate %")}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                              {analytics.noShowReport.byFlight.slice(0, 25).map((row, idx) => (
                                <tr key={`${row.dateKey}-${row.flightLabel}-${row.origin}-${idx}`} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                  <td className="py-1.5 px-3">{row.dateKey}</td>
                                  <td className="py-1.5 px-3 font-bold">{row.flightLabel}</td>
                                  <td className="py-1.5 px-3">{row.origin} → {row.destination}</td>
                                  <td className="py-1.5 px-3 text-right">{row.listedTotal}</td>
                                  <td className="py-1.5 px-3 text-right">{row.traveledTotal}</td>
                                  <td className="py-1.5 px-3 text-right font-bold text-rose-600 dark:text-rose-400">{row.noShowTotal}</td>
                                  <td className="py-1.5 px-3 text-right font-bold">{row.noShowRatePct}%</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  }
                >
                  {(isExpanded) => (
                    <Donut3DChart
                      data={seatStatusPieData}
                      centerValue={`${kpis.noShowRatePct}%`}
                      centerLabel="No-Show"
                      isExpanded={isExpanded}
                      heightClass={isExpanded ? "h-full min-h-[380px]" : "min-h-[240px]"}
                    />
                  )}
                </ExpandableChartCard>

                <ExpandableChartCard
                  variant="slate"
                  expandLabel={pick("Agrandir", "Expand")}
                  closeLabel={pick("Fermer", "Close")}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3"
                  icon={<UserX className="w-4 h-4 text-rose-500" />}
                  title={pick(
                    "Évolution Quotidienne des No-Show & Taux",
                    "Daily No-Show Trend & Rate"
                  )}
                  expandedDetails={
                    analytics.dailySeries.length > 0 ? (
                      <div className="space-y-3">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {pick("Détail Quotidien des No-Show", "Daily No-Show Breakdown")}
                        </div>
                        <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                              <tr>
                                <th className="py-2 px-3">{pick("Date", "Date")}</th>
                                <th className="py-2 px-3 text-right">{pick("Listés", "Listed")}</th>
                                <th className="py-2 px-3 text-right">{pick("Transportés", "Traveled")}</th>
                                <th className="py-2 px-3 text-right">{pick("Sans Siège", "Unseated")}</th>
                                <th className="py-2 px-3 text-right">No-Show</th>
                                <th className="py-2 px-3 text-right">{pick("Taux NS %", "NS Rate %")}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                              {analytics.dailySeries.map((d) => (
                                <tr key={d.dateKey} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                  <td className="py-1.5 px-3 font-bold">{d.dateKey}</td>
                                  <td className="py-1.5 px-3 text-right">{d.listedTotal.toLocaleString(locale)}</td>
                                  <td className="py-1.5 px-3 text-right text-emerald-600 dark:text-emerald-400 font-semibold">{d.traveledTotal.toLocaleString(locale)}</td>
                                  <td className="py-1.5 px-3 text-right">{d.unseatedCount.toLocaleString(locale)}</td>
                                  <td className="py-1.5 px-3 text-right font-bold text-rose-600 dark:text-rose-400">{d.noShowCount.toLocaleString(locale)}</td>
                                  <td className="py-1.5 px-3 text-right font-bold">{d.noShowRatePct}%</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : undefined
                  }
                >
                  {(isExpanded) => (
                    <div className={isExpanded ? "h-full w-full" : "h-60 w-full"}>
                      <ResponsiveContainer width="100%" height="100%">
                        <ComposedChart
                          data={analytics.dailySeries}
                          margin={{ top: 14, right: 16, left: -10, bottom: 5 }}
                        >
                          <defs>
                            <linearGradient id="grad3dNoShow" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#FB7185" />
                              <stop offset="100%" stopColor="#BE123C" />
                            </linearGradient>
                          </defs>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke={gridStroke}
                            vertical={false}
                          />
                          <XAxis
                            dataKey="dateKey"
                            tick={{
                              fill: axisTickColor,
                              fontSize: 11,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            yAxisId="count"
                            tick={{
                              fill: axisTickColor,
                              fontSize: 11,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            yAxisId="rate"
                            orientation="right"
                            unit="%"
                            tick={{
                              fill: CHART_COLORS.forecast,
                              fontSize: 10,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip contentStyle={tooltipStyle} />
                          <Legend wrapperStyle={{ fontSize: "11px" }} />
                          <Bar
                            yAxisId="count"
                            dataKey="noShowCount"
                            name={pick("Passagers No-Show", "No-Show Pax")}
                            fill={CHART_COLORS.noShow}
                            maxBarSize={34}
                            shape={(props: unknown) => (
                              <IsometricBar3DShape
                                {...(props as Bar3DProps)}
                                gradId="grad3dNoShow"
                                sideColor="#881337"
                                topColor="#FDA4AF"
                                showShadow
                              />
                            )}
                          />
                          <Line
                            yAxisId="rate"
                            type="monotone"
                            dataKey="noShowRatePct"
                            name={pick("Taux No-Show (%)", "No-Show Rate (%)")}
                            stroke={CHART_COLORS.forecast}
                            strokeWidth={2.5}
                            dot={{ r: 3.5, fill: CHART_COLORS.forecast }}
                          />
                        </ComposedChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </ExpandableChartCard>

                <ExpandableChartCard
                  variant="slate"
                  expandLabel={pick("Agrandir", "Expand")}
                  closeLabel={pick("Fermer", "Close")}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 flex flex-col gap-3"
                  title={pick(
                    "No-Show par N° de Vol",
                    "No-Show by Flight #"
                  )}
                  expandedDetails={
                    analytics.flightNumberGroups.some((fg) => fg.noShowTotal > 0) ? (
                      <div className="space-y-3">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {pick("Classement des Vols par No-Show", "Flights Ranked by No-Show")}
                        </div>
                        <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200/80 dark:border-slate-700/80">
                          <table className="w-full text-left text-xs border-collapse">
                            <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800 text-[10px] uppercase font-bold text-slate-600 dark:text-slate-300">
                              <tr>
                                <th className="py-2 px-3">{pick("Vol", "Flight")}</th>
                                <th className="py-2 px-3">{pick("Origines", "Origins")}</th>
                                <th className="py-2 px-3 text-right">{pick("Segs", "Segs")}</th>
                                <th className="py-2 px-3 text-right">{pick("Transp.", "Traveled")}</th>
                                <th className="py-2 px-3 text-right">No-Show</th>
                                <th className="py-2 px-3 text-right">{pick("Taux NS %", "NS Rate %")}</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                              {analytics.flightNumberGroups
                                .filter((fg) => fg.noShowTotal > 0)
                                .sort((a, b) => b.noShowTotal - a.noShowTotal)
                                .map((fg) => (
                                  <tr key={fg.flightNumber} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                                    <td className="py-1.5 px-3 font-bold">KP{fg.flightNumber}</td>
                                    <td className="py-1.5 px-3 text-slate-600 dark:text-slate-300 truncate max-w-[160px]">{fg.origins.join(", ")}</td>
                                    <td className="py-1.5 px-3 text-right">{fg.segmentsCount}</td>
                                    <td className="py-1.5 px-3 text-right">{fg.traveledTotal.toLocaleString(locale)}</td>
                                    <td className="py-1.5 px-3 text-right font-bold text-rose-600 dark:text-rose-400">{fg.noShowTotal.toLocaleString(locale)}</td>
                                    <td className="py-1.5 px-3 text-right font-bold">{fg.noShowRatePct}%</td>
                                  </tr>
                                ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : undefined
                  }
                >
                  {(isExpanded) => {
                    const noShowFlights = analytics.flightNumberGroups
                      .filter((fg) => fg.noShowTotal > 0)
                      .sort((a, b) => b.noShowTotal - a.noShowTotal);
                    const sliced = isExpanded ? noShowFlights : noShowFlights.slice(0, 10);
                    return (
                      <div className={isExpanded ? "h-full w-full" : "h-60 w-full"}>
                        <ResponsiveContainer width="100%" height="100%">
                          <ComposedChart
                            data={sliced.map((fg) => ({
                              name: `KP${fg.flightNumber}`,
                              noShowTotal: fg.noShowTotal,
                              noShowRatePct: fg.noShowRatePct,
                            }))}
                            margin={{ top: 14, right: 16, left: -10, bottom: 5 }}
                          >
                            <defs>
                              <linearGradient id="grad3dNoShowFlight" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#FB7185" />
                                <stop offset="100%" stopColor="#BE123C" />
                              </linearGradient>
                            </defs>
                            <CartesianGrid
                              strokeDasharray="3 3"
                              stroke={gridStroke}
                              vertical={false}
                            />
                            <XAxis
                              dataKey="name"
                              interval={0}
                              angle={sliced.length > 8 ? -25 : 0}
                              textAnchor={sliced.length > 8 ? "end" : "middle"}
                              height={sliced.length > 8 ? 44 : 28}
                              tick={{
                                fill: axisTickColor,
                                fontSize: 11,
                                fontFamily: "monospace",
                              }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              yAxisId="count"
                              tick={{
                                fill: axisTickColor,
                                fontSize: 11,
                                fontFamily: "monospace",
                              }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <YAxis
                              yAxisId="rate"
                              orientation="right"
                              unit="%"
                              tick={{
                                fill: CHART_COLORS.forecast,
                                fontSize: 10,
                                fontFamily: "monospace",
                              }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip contentStyle={tooltipStyle} />
                            <Legend wrapperStyle={{ fontSize: "11px" }} />
                            <Bar
                              yAxisId="count"
                              dataKey="noShowTotal"
                              name="No-Show"
                              fill={CHART_COLORS.noShow}
                              maxBarSize={32}
                              shape={(props: unknown) => (
                                <IsometricBar3DShape
                                  {...(props as Bar3DProps)}
                                  gradId="grad3dNoShowFlight"
                                  sideColor="#881337"
                                  topColor="#FDA4AF"
                                  showShadow
                                />
                              )}
                            />
                            <Line
                              yAxisId="rate"
                              type="monotone"
                              dataKey="noShowRatePct"
                              name={pick("Taux (%)", "Rate (%)")}
                              stroke={CHART_COLORS.forecast}
                              strokeWidth={2.5}
                              dot={{ r: 3.5, fill: CHART_COLORS.forecast }}
                            />
                          </ComposedChart>
                        </ResponsiveContainer>
                      </div>
                    );
                  }}
                </ExpandableChartCard>
              </div>

              {/* Dedicated Rapport No-Show Section (Detail Lens Only — hidden in Global View) */}
              {biLens === "NOSHOW" && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-800 shrink-0">
                      <UserX className="w-5 h-5" />
                    </div>
                    <h4 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                      {pick("Rapport No-Show", "No-Show Report")}
                    </h4>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700">
                      <button
                        type="button"
                        onClick={() => setNoShowViewMode("FLIGHTS")}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                          noShowViewMode === "FLIGHTS"
                            ? "bg-rose-600 text-white shadow-xs"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {pick(
                          `Par Vol (${filteredNoShowFlights.length})`,
                          `By Flight (${filteredNoShowFlights.length})`
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setNoShowViewMode("PASSENGERS")}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                          noShowViewMode === "PASSENGERS"
                            ? "bg-rose-600 text-white shadow-xs"
                            : "text-slate-600 dark:text-slate-300"
                        }`}
                      >
                        {pick(
                          `Passagers (${filteredNoShowPassengers.length})`,
                          `Passengers (${filteredNoShowPassengers.length})`
                        )}
                      </button>
                    </div>

                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                      <input
                        type="text"
                        value={noShowSearch}
                        onChange={(e) => setNoShowSearch(e.target.value)}
                        placeholder={pick("Nom, vol, billet...", "Name, flight, ticket...")}
                        className="pl-8 pr-3 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-rose-500 w-44 sm:w-52"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => handleExportNoShow("PDF")}
                      className="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportNoShow("EXCEL")}
                      className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>Excel</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportNoShow("CSV")}
                      className="px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                    >
                      <FileDown className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>CSV</span>
                    </button>
                  </div>
                </div>

                {noShowViewMode === "FLIGHTS" ? (
                  filteredNoShowFlights.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                      {pick("Aucun No-Show détecté pour ce périmètre.", "No No-Show detected in this scope.")}
                    </div>
                  ) : (
                    <div className="overflow-x-auto max-h-[380px] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 uppercase tracking-wider font-bold text-[10px]">
                          <tr>
                            <th className="py-2.5 px-3">{pick("Date", "Date")}</th>
                            <th className="py-2.5 px-3">{pick("Vol", "Flight")}</th>
                            <th className="py-2.5 px-3">{pick("Tronçon", "Sector")}</th>
                            <th className="py-2.5 px-3">{pick("Appareil", "Aircraft")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Voyagés", "Traveled")}</th>
                            <th className="py-2.5 px-3 text-right">No-Show</th>
                            <th className="py-2.5 px-3 text-right">{pick("Éco / Biz", "Y / C")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("En liste", "Listed")}</th>
                            <th className="py-2.5 px-3 text-right">{pick("Taux %", "Rate %")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                          {filteredNoShowFlights.map((row) => (
                            <tr
                              key={row.flightId}
                              className="hover:bg-rose-50/50 dark:hover:bg-rose-950/20 transition-colors"
                            >
                              <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">{row.dateKey}</td>
                              <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-slate-100">
                                {row.flightLabel}
                              </td>
                              <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                                {row.origin} → {row.destination}
                              </td>
                              <td className="py-2.5 px-3 text-slate-600 dark:text-slate-400">
                                {row.registration
                                  ? `${row.aircraftType}/${row.registration}`
                                  : row.aircraftType || "—"}
                              </td>
                              <td className="py-2.5 px-3 text-right text-emerald-700 dark:text-emerald-400 font-semibold">
                                {row.traveledTotal}
                              </td>
                              <td className="py-2.5 px-3 text-right font-extrabold text-rose-600 dark:text-rose-400">
                                {row.noShowTotal}
                              </td>
                              <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-400">
                                {row.noShowEco}Y / {row.noShowBiz}C
                              </td>
                              <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-400">
                                {row.listedTotal}
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <span className="px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 font-bold text-[11px]">
                                  {row.noShowRatePct}%
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                ) : filteredNoShowPassengers.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    {pick("Aucun passager No-Show trouvé.", "No No-Show passenger found.")}
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[380px] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 uppercase tracking-wider font-bold text-[10px]">
                        <tr>
                          <th className="py-2.5 px-3">{pick("Date", "Date")}</th>
                          <th className="py-2.5 px-3">{pick("Vol", "Flight")}</th>
                          <th className="py-2.5 px-3">{pick("Tronçon", "Sector")}</th>
                          <th className="py-2.5 px-3">{pick("Ordre", "Seq")}</th>
                          <th className="py-2.5 px-3">{pick("Passager", "Passenger")}</th>
                          <th className="py-2.5 px-3">{pick("Cabine", "Cabin")}</th>
                          <th className="py-2.5 px-3">{pick("Type", "Type")}</th>
                          <th className="py-2.5 px-3">{pick("N° Billet", "Ticket No.")}</th>
                          <th className="py-2.5 px-3">{pick("Codes", "Codes")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 font-mono tabular-nums">
                        {filteredNoShowPassengers.map((p) => (
                          <tr
                            key={`${p.flightId}-${p.paxId}`}
                            className="hover:bg-rose-50/50 dark:hover:bg-rose-950/20 transition-colors"
                          >
                            <td className="py-2 px-3 text-slate-700 dark:text-slate-300">{p.dateKey}</td>
                            <td className="py-2 px-3 font-bold text-slate-900 dark:text-slate-100">
                              {p.flightLabel}
                            </td>
                            <td className="py-2 px-3 text-slate-700 dark:text-slate-300">
                              {p.origin} → {p.destination}
                            </td>
                            <td className="py-2 px-3 text-slate-500 dark:text-slate-400">#{p.seqLabel}</td>
                            <td className="py-2 px-3 font-sans font-bold text-slate-900 dark:text-slate-100">
                              {p.fullNameDisplay}
                            </td>
                            <td className="py-2 px-3 text-slate-700 dark:text-slate-300">
                              {p.cabinClass} ({p.bookingClass})
                            </td>
                            <td className="py-2 px-3 text-slate-600 dark:text-slate-400">
                              {p.genderOrType}
                              {p.hasInfant ? "+INF" : ""}
                            </td>
                            <td className="py-2 px-3 text-slate-700 dark:text-slate-300">
                              {p.ticketNumber || "—"}
                              {p.ticketStatus ? ` (${p.ticketStatus})` : ""}
                            </td>
                            <td className="py-2 px-3 text-amber-700 dark:text-amber-400">
                              {p.editCodes || "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                </div>
              )}
            </>
          )}

          {!isScheduleOnlyView && (biLens === "FLEET" || biLens === "TRAFFIC") && (
            <FlightBiMatrices
              flightNumberGroups={analytics.flightNumberGroups}
              tailUtilization={analytics.tailUtilization}
              aircraftTimeUtilization={analytics.aircraftTimeUtilization}
              sectorPerformance={analytics.sectorPerformance}
              visibleTab={
                biLens === "FLEET"
                  ? "FLEET"
                  : biLens === "TRAFFIC"
                  ? "SECTORS"
                  : undefined
              }
              activeFlightFilter={flightFilter}
              activeAircraftFilter={aircraftFilter}
              onSelectFlight={setFlightFilter}
              onSelectAircraft={setAircraftFilter}
            />
          )}

          {!isScheduleOnlyView && biLens === "ALL" && Object.keys(emdDetailsMap).length > 0 && (
            <Suspense fallback={<PageLoader variant="compact" />}>
              <EmdAnalyticsModule
                flights={scopedFlights}
                emdDetailsMap={emdDetailsMap}
                onImportEmdDetails={handleImportEmdDetails}
                onClearEmdDetails={handleClearEmdDetails}
                scopeLabel={
                  periodStart && periodEnd
                    ? periodStart === periodEnd
                      ? formatIsoDateToDcs(periodStart) || periodStart
                      : `${periodStart} → ${periodEnd}`
                    : periodStart || periodEnd || "Global"
                }
                chartsOnly
                scopeContext={emdScopeContext}
              />
            </Suspense>
          )}

          {biLens === "EMD" && (
            <Suspense fallback={<PageLoader variant="compact" />}>
              <EmdAnalyticsModule
                flights={scopedFlights}
                emdDetailsMap={emdDetailsMap}
                onImportEmdDetails={handleImportEmdDetails}
                onClearEmdDetails={handleClearEmdDetails}
                scopeLabel={
                  periodStart && periodEnd
                    ? periodStart === periodEnd
                      ? formatIsoDateToDcs(periodStart) || periodStart
                      : `${periodStart} → ${periodEnd}`
                    : periodStart || periodEnd || "Global"
                }
                scopeContext={emdScopeContext}
              />
            </Suspense>
          )}
        </div>
        </ErrorBoundary>
      )}
    </div>
  );
};
