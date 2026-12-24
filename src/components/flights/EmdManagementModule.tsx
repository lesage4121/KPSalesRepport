/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import {
  CreditCard,
  FileSpreadsheet,
  FileText,
  Search,
  DollarSign,
  Building2,
  Plane,
  Calendar,
  CheckCircle2,
  AlertTriangle,
  Terminal,
  Upload,
  Trash2,
  Eye,
  Award,
  Info,
  Copy,
  Check,
  X,
  ArrowLeftRight,
  Luggage,
  Wallet,
  TrendingUp,
  TrendingDown,
  ArrowUpDown,
  PieChart as PieChartIcon,
  Database,
  Loader2,
  ShieldAlert,
  Table2,
  Edit3,
  Plus,
} from "lucide-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  EmdDocumentDetail,
  ManifestParseResult,
  ManifestFlight,
  TktDocumentRow,
} from "../../types";
import {
  normalizeEmdNumber,
  getEmdIssuanceInfo,
  isEmdUsed,
  buildTicketUsageIndex,
  resolveEmdUsageInfo,
  resolveDefaultEmdStatusFromUsage,
  getEmdRfiCodeInfo,
  classifyEmdBaggagePieces,
  convertEmdDetailToCurrency,
  convertEmdDetailToXof,
  generateEmdWincmdCommand,
  formatCurrencyAmount,
  formatCurrencyTotals,
  formatEmdMonetaryValue,
  formatEmdRouteCouponLabel,
  formatIssuingPointLabel,
  formatTotalsWithTarget,
  getEmdRouteCouponPairs,
  loadDisplayCurrency,
  loadXofRates,
  mergeEmdDetailWithTktDocument,
  normalizeCouponCode,
  parseWemdOutputFile,
  formatFopMethodLabel,
} from "../../utils/emdAudit";
import {
  TKT_DOCUMENTS_UPDATED_EVENT,
  checkMissingTktDocumentFiles,
  getTktDocumentsStats,
  lookupTktDocumentsByPrimaryNbrs,
} from "../../utils/tktDocumentsDb";
const EmdTktDocumentsSubMenu = lazy(() =>
  import("./EmdTktDocumentsSubMenu").then((m) => ({
    default: m.EmdTktDocumentsSubMenu,
  }))
);
const EmdTariffGridView = lazy(() =>
  import("./emd/EmdTariffGridView").then((m) => ({
    default: m.EmdTariffGridView,
  }))
);
import type { TariffRuleDraftPrefill } from "./emd/EmdTariffGridView";
import {
  EMD_TARIFF_GRID_UPDATED_EVENT,
  EmdTariffAuditResult,
  EmdTariffAuditStatus,
  EmdTariffRule,
  auditEmdAgainstTariffGrid,
  buildTariffRuleMap,
  deleteEmdTariffRule,
  exportEmdPaymentAuditToExcel,
  exportEmdPaymentAuditToPDF,
  loadEmdTariffGrid,
  resetEmdTariffGrid,
  resetSingleTariffRule,
  summarizeTariffAuditResults,
  upsertEmdTariffRule,
} from "../../utils/emdTariffGrid";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { PageLoader } from "../ui/PageLoader";
import {
  EmdAnalyticsFilterState,
  computeEmdAnalytics,
} from "../../utils/emdAnalytics";
import {
  getDcsFlightDateSortOrder,
  normalizeDcsFlightDate,
} from "../../utils/manifestParser";
import { downloadAnsiFile } from "../../utils/flightParser";
import { useLanguage } from "../../context/LanguageContext";
import { useTheme } from "../../context/ThemeContext";
import {
  exportEmdAgentStatsToExcel,
  exportEmdAgentStatsToPDF,
  exportEmdAuditListToExcel,
  exportEmdAuditListToPDF,
  exportEmdFlightStationToExcel,
  exportEmdFlightStationToPDF,
  exportEmdStationsRankingToExcel,
  exportEmdStationsRankingToPDF,
} from "../../utils/emdPdfExport";
import { Bar3DProps, IsometricBar3DShape } from "../ui/Bar3DShapes";
import { Donut3DChart } from "../ui/Donut3DChart";
import { ExpandableChartCard } from "../ui/ExpandableChartCard";
import { TablePagination } from "../ui/TablePagination";
import { XofRatesPopover } from "./XofRatesPopover";
import { useAgentDirectory } from "../../utils/agentDirectory";

interface EmdManagementModuleProps {
  parsedResult: ManifestParseResult | null;
  allArchiveFlights?: ManifestFlight[];
  emdDetailsMap: Record<string, EmdDocumentDetail>;
  onImportEmdDetails: (emds: EmdDocumentDetail[]) => void;
  onClearEmdDetails: () => void;
  onSelectFlight?: (flightId: string) => void;
}

type EmdViewMode =
  | "LIST"
  | "TARIFF_GRID"
  | "ANALYTICS"
  | "TKT_DOCUMENTS";
type DateFilterMode = "SINGLE" | "RANGE" | "ALL";
type UsageStatusFilter = "ALL" | "USED" | "UNUSED";
type AuditListFilter = "ALL" | "DISCREPANCY" | EmdTariffAuditStatus;
type AnalyticsSubTab = "BY_FLIGHT_STATION" | "BY_AGENT" | "EMD_LIST";
type PieDimension = "CHANNELS" | "PRODUCTS";

const DEFAULT_ANALYTICS_FILTERS: EmdAnalyticsFilterState = {
  scopeMode: "ALL_IMPORTED",
  station: "ALL",
  pointCode: "ALL",
  agent: "ALL",
  stationNumber: "ALL",
  reason: "ALL",
  currency: "ALL",
  fop: "ALL",
  search: "",
};

const PIE_PALETTE = [
  "#4F46E5",
  "#10B981",
  "#F59E0B",
  "#0EA5E9",
  "#EC4899",
  "#8B5CF6",
  "#D97706",
  "#14B8A6",
];

function formatCompactCurrencyAxis(val: number): string {
  if (!Number.isFinite(val)) return "0";
  const abs = Math.abs(val);
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${Math.round(val / 1_000)}k`;
  if (abs >= 10) return String(Math.round(val));
  return val.toFixed(0);
}

function parseTooltipNum(value: unknown): number {
  const raw = Array.isArray(value) ? value[0] : value;
  return typeof raw === "number" ? raw : Number(raw);
}

export const EmdManagementModule: React.FC<EmdManagementModuleProps> = ({
  parsedResult,
  allArchiveFlights,
  emdDetailsMap,
  onImportEmdDetails,
  onClearEmdDetails,
}) => {
  const { language, locale, pick } = useLanguage();
  const { isDark } = useTheme();
  const { resolveAgentName } = useAgentDirectory();
  const [viewMode, setViewMode] = useState<EmdViewMode>("LIST");
  const [renderedViewMode, setRenderedViewMode] = useState<EmdViewMode>("LIST");

  useEffect(() => {
    if (renderedViewMode === viewMode) return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setRenderedViewMode(viewMode);
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [viewMode, renderedViewMode]);

  const isViewTransitioning = renderedViewMode !== viewMode;

  // Date filters (based on linked ticket usage date, falling back to issue date)
  const [dateFilterMode, setDateFilterMode] = useState<DateFilterMode>("SINGLE");
  const [selectedSingleDate, setSelectedSingleDate] = useState<string>("ALL");
  const [rangeStartDate, setRangeStartDate] = useState<string>("");
  const [rangeEndDate, setRangeEndDate] = useState<string>("");

  // Criteria filters
  const [selectedStation, setSelectedStation] = useState<string>("ALL");
  const [selectedFlightCode, setSelectedFlightCode] = useState<string>("ALL");
  const [selectedIssuingAgent, setSelectedIssuingAgent] = useState<string>("ALL");
  const [selectedStationNumber, setSelectedStationNumber] = useState<string>("ALL");
  const [selectedReason, setSelectedReason] = useState<string>("ALL");
  const [usageStatusFilter, setUsageStatusFilter] = useState<UsageStatusFilter>("ALL");
  const [auditListFilter, setAuditListFilter] = useState<AuditListFilter>("ALL");
  const [prioritizeDiscrepancies, setPrioritizeDiscrepancies] = useState<boolean>(true);
  const [stationOriginOnly, setStationOriginOnly] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>("");

  // Analytics & Dashboard sub-tabs state
  const [pieDimension, setPieDimension] = useState<PieDimension>("CHANNELS");
  const [analyticsSubTab, setAnalyticsSubTab] =
    useState<AnalyticsSubTab>("BY_FLIGHT_STATION");
  const [isStationRankOpen, setIsStationRankOpen] = useState<boolean>(false);

  // UI interaction states
  const [rawSelectedEmdDetail, setSelectedEmdDetail] = useState<
    EmdDocumentDetail | null | undefined
  >(null);
  const [copiedCmd, setCopiedCmd] = useState<boolean>(false);
  const [copiedEmdNum, setCopiedEmdNum] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);

  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Reactive Currency & Exchange Rates state
  const [xofRates, setXofRates] = useState<Record<string, number>>(() =>
    loadXofRates()
  );
  const [displayCurrency, setDisplayCurrency] = useState<string>(() =>
    loadDisplayCurrency()
  );

  // Reactive Tariff Grid state (persisted in IndexedDB, pre-seeded from SJPM)
  const [tariffRules, setTariffRules] = useState<EmdTariffRule[]>(() =>
    loadEmdTariffGrid()
  );
  const [tariffPrefillDraft, setTariffPrefillDraft] =
    useState<TariffRuleDraftPrefill | null>(null);
  const [tariffFocusRuleId, setTariffFocusRuleId] = useState<string | null>(null);

  useEffect(() => {
    const syncRates = () => setXofRates(loadXofRates());
    const syncCur = () => setDisplayCurrency(loadDisplayCurrency());
    const syncGrid = () => setTariffRules(loadEmdTariffGrid());
    window.addEventListener("kp-xof-rates-updated", syncRates);
    window.addEventListener("kp-display-currency-updated", syncCur);
    window.addEventListener(EMD_TARIFF_GRID_UPDATED_EVENT, syncGrid);
    return () => {
      window.removeEventListener("kp-xof-rates-updated", syncRates);
      window.removeEventListener("kp-display-currency-updated", syncCur);
      window.removeEventListener(EMD_TARIFF_GRID_UPDATED_EVENT, syncGrid);
    };
  }, []);

  useEffect(() => {
    if (!isStationRankOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsStationRankOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isStationRankOpen]);

  // Combine flights from all archived manifests (fallback to active parsedResult)
  const effectiveFlights = useMemo(() => {
    if (allArchiveFlights && allArchiveFlights.length > 0) {
      return allArchiveFlights;
    }
    return parsedResult?.flights || [];
  }, [allArchiveFlights, parsedResult]);

  const ticketUsageIndex = useMemo(
    () => buildTicketUsageIndex(effectiveFlights),
    [effectiveFlights]
  );

  // Extract all unique EMD numbers present in manifest flights
  const manifestEmdEntries = useMemo(() => {
    interface ManifestEmdAcc {
      emdNumber: string;
      flights: Set<string>;
      flightOrigins: Set<string>;
      dates: Set<string>;
      passengers: Set<string>;
      routes: Set<string>;
      coupons: Set<string>;
    }
    if (effectiveFlights.length === 0) return [] as ManifestEmdAcc[];
    const map = new Map<string, ManifestEmdAcc>();

    for (const f of effectiveFlights) {
      const flightLabel = `${f.airline} ${f.flightNumber} (${f.date})`;
      const normDate = normalizeDcsFlightDate(f.date);
      for (const p of f.passengers) {
        const pName = p.fullNameDisplay;
        const allNums = new Set<string>();
        for (const num of p.emdNumbers || []) {
          if (num) allNums.add(num);
        }
        for (const anc of p.ancillaries || []) {
          if (anc.emdNumber) allNums.add(anc.emdNumber);
        }
        for (const rawNum of allNums) {
          const clean = normalizeEmdNumber(rawNum);
          if (!clean) continue;
          let entry = map.get(clean);
          if (!entry) {
            entry = {
              emdNumber: clean,
              flights: new Set<string>(),
              flightOrigins: new Set<string>(),
              dates: new Set<string>(),
              passengers: new Set<string>(),
              routes: new Set<string>(),
              coupons: new Set<string>(),
            };
            map.set(clean, entry);
          }
          entry.flights.add(flightLabel);
          if (f.origin) entry.flightOrigins.add(f.origin);
          if (normDate) entry.dates.add(normDate);
          entry.passengers.add(pName);
          let hasAncRouteForEmd = false;
          for (const anc of p.ancillaries || []) {
            if (anc.emdNumber && normalizeEmdNumber(anc.emdNumber) === clean) {
              if (anc.emdCoupon) {
                entry.coupons.add(normalizeCouponCode(anc.emdCoupon));
              }
              const pairLabel = formatEmdRouteCouponLabel(anc.route, anc.emdCoupon);
              if (pairLabel) {
                entry.routes.add(pairLabel);
                hasAncRouteForEmd = true;
              }
            }
          }
          if (!hasAncRouteForEmd) {
            const legDest = p.destination || f.primaryDestination || "";
            if (legDest) entry.routes.add(`${f.origin}${legDest}`);
          }
        }
      }
    }
    return Array.from(map.values());
  }, [effectiveFlights]);

  const [tktDocsByPrimaryNbr, setTktDocsByPrimaryNbr] = useState<
    Map<string, TktDocumentRow>
  >(() => new Map());
  const [tktDocFilesCount, setTktDocFilesCount] = useState<number>(0);
  const [tktDocMissingCount, setTktDocMissingCount] = useState<number>(0);
  const [isLoadingTktDocs, setIsLoadingTktDocs] = useState<boolean>(true);

  const displayedEmdNumbers = useMemo(() => {
    const s = new Set<string>();
    for (const me of manifestEmdEntries) {
      if (me.emdNumber) s.add(me.emdNumber);
    }
    for (const num of Object.keys(emdDetailsMap)) {
      const clean = normalizeEmdNumber(num);
      if (clean) s.add(clean);
    }
    return Array.from(s);
  }, [manifestEmdEntries, emdDetailsMap]);

  useEffect(() => {
    let active = true;
    const loadMatches = async () => {
      if (active) setIsLoadingTktDocs(true);
      try {
        const [map, stats] = await Promise.all([
          lookupTktDocumentsByPrimaryNbrs(displayedEmdNumbers),
          getTktDocumentsStats(),
        ]);
        if (!active) return;
        setTktDocsByPrimaryNbr(map);
        setTktDocFilesCount(stats.files.length);
        setTktDocMissingCount(
          checkMissingTktDocumentFiles(stats.files).missingFiles.length
        );
      } catch (err) {
        console.error("Error loading TktDocuments for EMD management:", err);
      } finally {
        if (active) setIsLoadingTktDocs(false);
      }
    };
    void loadMatches();
    const onUpdated = () => {
      void loadMatches();
    };
    window.addEventListener(TKT_DOCUMENTS_UPDATED_EVENT, onUpdated);
    return () => {
      active = false;
      window.removeEventListener(TKT_DOCUMENTS_UPDATED_EVENT, onUpdated);
    };
  }, [displayedEmdNumbers]);

  // Combined list of EMD records (manifest EMDs + audited EMD details map + TktDocuments IndexedDB enrichment)
  const allEmdRecords = useMemo(() => {
    const recordsMap = new Map<
      string,
      {
        emdNumber: string;
        detail?: EmdDocumentDetail;
        isUsed: boolean;
        statusCode: string;
        usageDate: string;
        issueDate: string;
        usageDateSource: string;
        linkedTicketNumber: string;
        flights: string[];
        flightOrigins: string[];
        dates: string[]; // Effective usage dates for filtering
        passengers: string[];
        routes: string[];
        coupons: string[];
      }
    >();

    for (const me of manifestEmdEntries) {
      const rawDetail = emdDetailsMap[me.emdNumber];
      const tktDoc = tktDocsByPrimaryNbr.get(me.emdNumber);
      const detail = mergeEmdDetailWithTktDocument(
        rawDetail,
        tktDoc,
        {
          routes: Array.from(me.routes),
          coupons: Array.from(me.coupons),
          passengers: Array.from(me.passengers),
        },
        ticketUsageIndex
      );
      const usage = detail ? resolveEmdUsageInfo(detail, ticketUsageIndex) : null;
      const fallbackUsage = !detail
        ? resolveDefaultEmdStatusFromUsage(me.emdNumber, [], ticketUsageIndex)
        : null;
      const dates = new Set<string>();
      me.dates.forEach((d) => dates.add(d));
      if (dates.size === 0 && usage?.usageDateKey && usage.usageDateKey !== "N/D") {
        dates.add(usage.usageDateKey);
      }
      const matchedFlightsLabels = (usage?.matchedFlights || []).map(
        (mf) => `${mf.flightLabel} (${normalizeDcsFlightDate(mf.date)})`
      );
      const flightsMerged = Array.from(
        new Set<string>([...me.flights, ...matchedFlightsLabels])
      );
      const originsMerged = Array.from(
        new Set<string>([
          ...me.flightOrigins,
          ...(usage?.matchedFlights || []).map((mf) => mf.origin),
        ])
      );
      const fallbackDate: string = Array.from<string>(me.dates)[0] ?? "—";
      const resolvedUsageDate: string =
        usage && usage.usageDateKey && usage.usageDateKey !== "N/D"
          ? usage.usageDateKey
          : fallbackDate;
      const detailPairs = detail
        ? getEmdRouteCouponPairs(detail, [], me.emdNumber).map((p) => p.label)
        : [];
      const mergedRoutes: string[] =
        detailPairs.length > 0 ? detailPairs : Array.from<string>(me.routes);
      const mergedCoupons: string[] =
        detail && detail.coupons.length > 0
          ? Array.from<string>(
              new Set<string>(
                detail.coupons
                  .map((c) => normalizeCouponCode(c.couponNumber))
                  .filter(Boolean)
              )
            )
          : Array.from<string>(me.coupons);
      recordsMap.set(me.emdNumber, {
        emdNumber: me.emdNumber,
        detail,
        isUsed: usage ? usage.isUsed : fallbackUsage ? fallbackUsage.isUsed : false,
        statusCode: usage
          ? usage.statusCode
          : fallbackUsage
          ? fallbackUsage.statusCode
          : "OPEN",
        usageDate: resolvedUsageDate,
        issueDate: detail?.dateOfIssue || "—",
        usageDateSource: usage?.usageDateSource || "NONE",
        linkedTicketNumber:
          usage?.linkedTicketNumber || fallbackUsage?.linkedTicketNumber || "",
        flights: flightsMerged,
        flightOrigins: originsMerged,
        dates: Array.from(dates),
        passengers: Array.from(me.passengers),
        routes: mergedRoutes,
        coupons: mergedCoupons,
      });
    }

    // Also include any audited EMD details not explicitly listed on manifest EMD- lines (linked via ticket!)
    for (const [num, detailRaw] of Object.entries(emdDetailsMap)) {
      const clean = normalizeEmdNumber(num);
      if (!clean || recordsMap.has(clean)) continue;
      const tktDoc = tktDocsByPrimaryNbr.get(clean);
      const detail =
        mergeEmdDetailWithTktDocument(
          detailRaw as EmdDocumentDetail,
          tktDoc,
          undefined,
          ticketUsageIndex
        ) ||
        (detailRaw as EmdDocumentDetail);
      const usage = resolveEmdUsageInfo(detail, ticketUsageIndex);
      const dates =
        usage.usageDateKey && usage.usageDateKey !== "N/D"
          ? [usage.usageDateKey]
          : detail.dateOfIssue
          ? [normalizeDcsFlightDate(detail.dateOfIssue)].filter(Boolean)
          : [];
      const linkedFlights = usage.matchedFlights.map(
        (mf) => `${mf.flightLabel} (${normalizeDcsFlightDate(mf.date)})`
      );
      const origins = Array.from(
        new Set(
          usage.matchedFlights.length > 0
            ? usage.matchedFlights.map((mf) => mf.origin)
            : detail.issuingStation
            ? [detail.issuingStation]
            : []
        )
      );
      recordsMap.set(clean, {
        emdNumber: clean,
        detail,
        isUsed: usage.isUsed,
        statusCode: usage.statusCode,
        usageDate: usage.usageDateKey !== "N/D" ? usage.usageDateKey : "—",
        issueDate: detail.dateOfIssue || "—",
        usageDateSource: usage.usageDateSource,
        linkedTicketNumber: usage.linkedTicketNumber,
        flights: linkedFlights,
        flightOrigins: origins,
        dates,
        passengers: [detail.passengerName || "N/A"],
        routes: detail.coupons
          .map((c) => formatEmdRouteCouponLabel(c.route, c.couponNumber))
          .filter(Boolean),
        coupons: detail.coupons
          .map((c) => normalizeCouponCode(c.couponNumber))
          .filter(Boolean),
      });
    }

    return Array.from(recordsMap.values());
  }, [manifestEmdEntries, emdDetailsMap, ticketUsageIndex, tktDocsByPrimaryNbr]);

  const selectedEmdDetail = useMemo(() => {
    if (!rawSelectedEmdDetail) return rawSelectedEmdDetail;
    const cleanNum = normalizeEmdNumber(rawSelectedEmdDetail.emdNumber);
    const matched = allEmdRecords.find((r) => r.emdNumber === cleanNum)?.detail;
    if (matched) return matched;
    const doc = tktDocsByPrimaryNbr.get(cleanNum);
    return (
      mergeEmdDetailWithTktDocument(
        rawSelectedEmdDetail,
        doc,
        undefined,
        ticketUsageIndex
      ) ||
      rawSelectedEmdDetail
    );
  }, [rawSelectedEmdDetail, allEmdRecords, tktDocsByPrimaryNbr, ticketUsageIndex]);

  const matchedTktDocCount = useMemo(
    () => allEmdRecords.filter((r) => Boolean(r.detail?.tktDocument)).length,
    [allEmdRecords]
  );

  // Extract all chronologically sorted available dates
  const availableDates = useMemo(() => {
    const map = new Map<string, number>();
    for (const rec of allEmdRecords) {
      for (const d of rec.dates) {
        if (!d || d === "SANS_DATE") continue;
        const norm = normalizeDcsFlightDate(d);
        const order = getDcsFlightDateSortOrder(norm);
        const prev = map.get(norm);
        if (prev === undefined || order < prev) {
          map.set(norm, order);
        }
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => a[1] - b[1])
      .map(([date]) => date);
  }, [allEmdRecords]);

  // Default date selection to latest date when availableDates are discovered
  const hasInitializedDateRef = useRef<boolean>(false);
  useEffect(() => {
    if (availableDates.length > 0 && !hasInitializedDateRef.current) {
      hasInitializedDateRef.current = true;
      const latest = availableDates[availableDates.length - 1];
      setSelectedSingleDate(latest);
      setRangeStartDate(availableDates[0]);
      setRangeEndDate(latest);
    }
  }, [availableDates]);

  // Filter options for dropdowns
  const stationOptions = useMemo(() => {
    const set = new Set<string>();
    for (const rec of allEmdRecords) {
      if (rec.detail) {
        const iss = getEmdIssuanceInfo(rec.detail);
        if (iss.issuingStation) set.add(iss.issuingStation);
      }
    }
    return Array.from(set).sort();
  }, [allEmdRecords]);

  const flightOptions = useMemo(() => {
    const set = new Set<string>();
    for (const rec of allEmdRecords) {
      for (const fl of rec.flights) set.add(fl);
    }
    return Array.from(set).sort();
  }, [allEmdRecords]);

  const agentOptions = useMemo(() => {
    const set = new Set<string>();
    for (const rec of allEmdRecords) {
      if (rec.detail) {
        const iss = getEmdIssuanceInfo(rec.detail);
        if (iss.issuingAgent) set.add(iss.issuingAgent);
      }
    }
    return Array.from(set).sort();
  }, [allEmdRecords]);

  const stationNumberOptions = useMemo(() => {
    const set = new Set<string>();
    for (const rec of allEmdRecords) {
      if (rec.detail) {
        const iss = getEmdIssuanceInfo(rec.detail);
        if (iss.issuingStationNumber) set.add(iss.issuingStationNumber);
      }
    }
    return Array.from(set).sort();
  }, [allEmdRecords]);

  const reasonOptions = useMemo(() => {
    const set = new Set<string>();
    for (const rec of allEmdRecords) {
      if (rec.detail?.reasonForIssuance) {
        set.add(rec.detail.reasonForIssuance);
      }
    }
    return Array.from(set).sort();
  }, [allEmdRecords]);

  // Filtered EMD records based on date and criteria
  const filteredRecords = useMemo(() => {
    return allEmdRecords.filter((rec) => {
      // 1. Date Filtering
      if (dateFilterMode === "SINGLE") {
        if (selectedSingleDate !== "ALL") {
          const norm = normalizeDcsFlightDate(selectedSingleDate);
          if (
            rec.dates.length === 0 ||
            !rec.dates.some((d) => normalizeDcsFlightDate(d) === norm)
          ) {
            return false;
          }
        }
      } else if (dateFilterMode === "RANGE") {
        if (rangeStartDate || rangeEndDate) {
          const startOrder = rangeStartDate
            ? getDcsFlightDateSortOrder(rangeStartDate)
            : -Infinity;
          const endOrder = rangeEndDate
            ? getDcsFlightDateSortOrder(rangeEndDate)
            : Infinity;
          if (rec.dates.length === 0) return false;
          const inRange = rec.dates.some((d) => {
            const order = getDcsFlightDateSortOrder(d);
            return order >= startOrder && order <= endOrder;
          });
          if (!inRange) return false;
        }
      }

      // 2. Station Filter
      if (selectedStation !== "ALL") {
        const iss = rec.detail ? getEmdIssuanceInfo(rec.detail) : null;
        if (!iss?.issuingStation || iss.issuingStation !== selectedStation) {
          return false;
        }
      }

      // 3. Flight Filter
      if (selectedFlightCode !== "ALL") {
        if (!rec.flights.some((f) => f.includes(selectedFlightCode))) return false;
      }

      // 4. Station origin only filter
      if (stationOriginOnly && selectedFlightCode !== "ALL") {
        const iss = rec.detail ? getEmdIssuanceInfo(rec.detail) : null;
        if (iss?.issuingStation && !rec.flightOrigins.includes(iss.issuingStation)) {
          return false;
        }
      }

      // 5. Agent Filter
      if (selectedIssuingAgent !== "ALL") {
        const iss = rec.detail ? getEmdIssuanceInfo(rec.detail) : null;
        if (!iss?.issuingAgent || iss.issuingAgent !== selectedIssuingAgent) {
          return false;
        }
      }

      // 6. Station Number Filter
      if (selectedStationNumber !== "ALL") {
        const iss = rec.detail ? getEmdIssuanceInfo(rec.detail) : null;
        if (
          !iss?.issuingStationNumber ||
          iss.issuingStationNumber !== selectedStationNumber
        ) {
          return false;
        }
      }

      // 7. Reason Filter
      if (selectedReason !== "ALL") {
        if (!rec.detail || rec.detail.reasonForIssuance !== selectedReason) {
          return false;
        }
      }

      // 7b. Usage status filter
      if (usageStatusFilter === "USED" && !rec.isUsed) {
        return false;
      }
      if (usageStatusFilter === "UNUSED" && rec.isUsed) {
        return false;
      }

      // 8. Search Term Filter
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase().trim();
        const matchNum = rec.emdNumber.toLowerCase().includes(q);
        const matchPax = rec.passengers.some((p) => p.toLowerCase().includes(q));
        const matchFlight = rec.flights.some((f) => f.toLowerCase().includes(q));
        const matchTicket = rec.linkedTicketNumber.toLowerCase().includes(q);
        const matchPnr = rec.detail?.pnr
          ? rec.detail.pnr.toLowerCase().includes(q)
          : false;
        const iss = rec.detail ? getEmdIssuanceInfo(rec.detail) : null;
        const resolvedAgent = iss?.issuingAgent
          ? resolveAgentName({
              compositeCode: iss.issuingAgent,
              station: iss.issuingStation,
              signIn: iss.issuingAgentSignIn,
            })
          : "";
        const matchAgent =
          iss?.issuingAgent?.toLowerCase().includes(q) ||
          resolvedAgent.toLowerCase().includes(q);
        const matchStation = iss?.issuingStation?.toLowerCase().includes(q);
        const matchStationNum = iss?.issuingStationNumber?.toLowerCase().includes(q);
        if (
          !matchNum &&
          !matchPax &&
          !matchFlight &&
          !matchTicket &&
          !matchPnr &&
          !matchAgent &&
          !matchStation &&
          !matchStationNum
        ) {
          return false;
        }
      }

      return true;
    });
  }, [
    allEmdRecords,
    dateFilterMode,
    selectedSingleDate,
    rangeStartDate,
    rangeEndDate,
    selectedStation,
    selectedFlightCode,
    stationOriginOnly,
    selectedIssuingAgent,
    selectedStationNumber,
    selectedReason,
    usageStatusFilter,
    searchTerm,
  ]);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    dateFilterMode,
    selectedSingleDate,
    rangeStartDate,
    rangeEndDate,
    selectedStation,
    selectedFlightCode,
    stationOriginOnly,
    selectedIssuingAgent,
    selectedStationNumber,
    selectedReason,
    usageStatusFilter,
    auditListFilter,
    prioritizeDiscrepancies,
    searchTerm,
  ]);

  // Financial Analytics computations on filtered EMDs (ONLY USED EMDs count toward realized revenue!)
  const financialSummary = useMemo(() => {
    const totalEmdCount = filteredRecords.length;
    let auditedCount = 0;
    let unauditedCount = 0;
    let usedCount = 0;
    let unusedCount = 0;
    let totalValueXof = 0;
    let totalValueTarget = 0;
    const currencyTotals: Record<string, number> = {};
    const reasonDistribution: Record<
      string,
      { count: number; xof: number; target: number }
    > = {};

    type StackedBucket = {
      emdCount: number;
      totalTarget: number;
      rev32kg: number;
      rev23kg: number;
      revUpgrade: number;
      revOther: number;
      pieces32kg: number;
      pieces23kg: number;
      upgradesCount: number;
    };

    const makeBucket = (): StackedBucket => ({
      emdCount: 0,
      totalTarget: 0,
      rev32kg: 0,
      rev23kg: 0,
      revUpgrade: 0,
      revOther: 0,
      pieces32kg: 0,
      pieces23kg: 0,
      upgradesCount: 0,
    });

    const stationAcc = new Map<string, StackedBucket>();
    const flightAcc = new Map<string, StackedBucket>();

    let excess32kgCount = 0;
    let excess23kgCount = 0;
    let specialBagCount = 0;
    let upgradeCount = 0;

    for (const rec of filteredRecords) {
      if (rec.detail) {
        auditedCount++;
        if (!isEmdUsed(rec.detail)) {
          unusedCount++;
          continue;
        }
        usedCount++;
        const val = rec.detail.totalValue?.amount || 0;
        const cur = (rec.detail.totalValue?.currency || "XOF")
          .trim()
          .toUpperCase();
        currencyTotals[cur] = (currencyTotals[cur] || 0) + val;

        const valXof =
          convertEmdDetailToXof(rec.detail, xofRates) ??
          val * (xofRates[cur] || 1);
        const valTarget =
          convertEmdDetailToCurrency(
            rec.detail,
            displayCurrency,
            xofRates,
            "totalValue"
          ) ?? valXof;

        totalValueXof += valXof;
        totalValueTarget += valTarget;

        const iss = getEmdIssuanceInfo(rec.detail);
        const st = iss.issuingStation || "N/D";

        const rsn = rec.detail.reasonForIssuance || "OTHER";
        if (!reasonDistribution[rsn]) {
          reasonDistribution[rsn] = { count: 0, xof: 0, target: 0 };
        }
        reasonDistribution[rsn].count++;
        reasonDistribution[rsn].xof += valXof;
        reasonDistribution[rsn].target += valTarget;

        const bPieces = classifyEmdBaggagePieces(rec.detail);
        excess32kgCount += bPieces.pieces32kg;
        excess23kgCount += bPieces.pieces23kg;
        specialBagCount += bPieces.specialBagPieces;
        upgradeCount += bPieces.inFlightUpgradeCount;

        // Allocate EMD revenue across product stacks proportionally
        const totalUnits =
          bPieces.pieces32kg +
          bPieces.pieces23kg +
          bPieces.specialBagPieces +
          bPieces.inFlightUpgradeCount +
          bPieces.otherServiceCount;

        let part32 = 0;
        let part23 = 0;
        let partUpg = 0;
        let partOther = 0;

        if (totalUnits > 0) {
          part32 = (valTarget * bPieces.pieces32kg) / totalUnits;
          part23 = (valTarget * bPieces.pieces23kg) / totalUnits;
          partUpg = (valTarget * bPieces.inFlightUpgradeCount) / totalUnits;
          partOther = Math.max(0, valTarget - part32 - part23 - partUpg);
        } else {
          partOther = valTarget;
        }

        const stEntry = stationAcc.get(st) || makeBucket();
        stEntry.emdCount++;
        stEntry.totalTarget += valTarget;
        stEntry.rev32kg += part32;
        stEntry.rev23kg += part23;
        stEntry.revUpgrade += partUpg;
        stEntry.revOther += partOther;
        stEntry.pieces32kg += bPieces.pieces32kg;
        stEntry.pieces23kg += bPieces.pieces23kg;
        stEntry.upgradesCount += bPieces.inFlightUpgradeCount;
        stationAcc.set(st, stEntry);

        const flightTargets =
          rec.flights.length > 0
            ? rec.flights
            : [pick("Hors manifeste", "Unlinked")];
        for (const fl of flightTargets) {
          const flEntry = flightAcc.get(fl) || makeBucket();
          flEntry.emdCount++;
          flEntry.totalTarget += valTarget;
          flEntry.rev32kg += part32;
          flEntry.rev23kg += part23;
          flEntry.revUpgrade += partUpg;
          flEntry.revOther += partOther;
          flEntry.pieces32kg += bPieces.pieces32kg;
          flEntry.pieces23kg += bPieces.pieces23kg;
          flEntry.upgradesCount += bPieces.inFlightUpgradeCount;
          flightAcc.set(fl, flEntry);
        }
      } else {
        unauditedCount++;
      }
    }

    const roundVal = (n: number) =>
      displayCurrency === "XOF" ? Math.round(n) : Number(n.toFixed(2));

    const stationStackedRanking = Array.from(stationAcc.entries())
      .map(([station, v]) => ({
        station,
        emdCount: v.emdCount,
        totalTarget: roundVal(v.totalTarget),
        rev32kg: roundVal(v.rev32kg),
        rev23kg: roundVal(v.rev23kg),
        revUpgrade: roundVal(v.revUpgrade),
        revOther: roundVal(v.revOther),
        pieces32kg: v.pieces32kg,
        pieces23kg: v.pieces23kg,
        upgradesCount: v.upgradesCount,
      }))
      .sort(
        (a, b) =>
          b.totalTarget - a.totalTarget ||
          b.emdCount - a.emdCount ||
          a.station.localeCompare(b.station)
      )
      .map((item, idx) => ({ ...item, rank: idx + 1 }));

    const flightStackedRanking = Array.from(flightAcc.entries())
      .map(([flight, v]) => ({
        flight,
        shortLabel: flight.replace(/\s+\(/, " · ").replace(/\)$/, ""),
        emdCount: v.emdCount,
        totalTarget: roundVal(v.totalTarget),
        rev32kg: roundVal(v.rev32kg),
        rev23kg: roundVal(v.rev23kg),
        revUpgrade: roundVal(v.revUpgrade),
        revOther: roundVal(v.revOther),
        pieces32kg: v.pieces32kg,
        pieces23kg: v.pieces23kg,
        upgradesCount: v.upgradesCount,
      }))
      .sort(
        (a, b) =>
          b.totalTarget - a.totalTarget ||
          b.emdCount - a.emdCount ||
          a.flight.localeCompare(b.flight)
      )
      .map((item, idx) => ({ ...item, rank: idx + 1 }));

    return {
      totalEmdCount,
      auditedCount,
      unauditedCount,
      usedCount,
      unusedCount,
      totalValueXof,
      totalValueTarget: roundVal(totalValueTarget),
      currencyTotals,
      stationStackedRanking,
      flightStackedRanking,
      reasonDistribution: Object.entries(reasonDistribution)
        .sort((a, b) => b[1].target - a[1].target || b[1].count - a[1].count)
        .map(([reason, data]) => ({
          reason,
          count: data.count,
          xof: data.xof,
          target: roundVal(data.target),
        })),
      excess32kgCount,
      excess23kgCount,
      specialBagCount,
      upgradeCount,
    };
  }, [filteredRecords, xofRates, displayCurrency, pick]);

  const auditedRecordsList = useMemo(() => {
    return filteredRecords
      .map((r) => r.detail)
      .filter((d): d is EmdDocumentDetail => Boolean(d));
  }, [filteredRecords]);

  // Tariff Grid Lookup & Payment Discrepancy Audit
  const tariffRuleMap = useMemo(
    () => buildTariffRuleMap(tariffRules),
    [tariffRules]
  );

  const paymentAuditResults = useMemo(() => {
    const results: EmdTariffAuditResult[] = [];
    for (const rec of filteredRecords) {
      if (!rec.detail) continue;
      results.push(
        auditEmdAgainstTariffGrid(
          rec.detail,
          tariffRuleMap,
          xofRates,
          displayCurrency,
          ticketUsageIndex,
          rec.flights
        )
      );
    }
    return results;
  }, [
    filteredRecords,
    tariffRuleMap,
    xofRates,
    displayCurrency,
    ticketUsageIndex,
  ]);

  const paymentAuditByEmd = useMemo(() => {
    const map = new Map<string, EmdTariffAuditResult>();
    for (const res of paymentAuditResults) {
      map.set(res.emdNumber, res);
    }
    return map;
  }, [paymentAuditResults]);

  const paymentAuditSummary = useMemo(
    () => summarizeTariffAuditResults(paymentAuditResults, displayCurrency),
    [paymentAuditResults, displayCurrency]
  );

  // Records filtered & highlighted by live tariff audit for the unified LIST view
  const listDisplayRecords = useMemo(() => {
    const filtered =
      auditListFilter === "ALL"
        ? filteredRecords
        : filteredRecords.filter((rec) => {
            const audit = paymentAuditByEmd.get(rec.emdNumber);
            if (!audit) return false;
            if (auditListFilter === "DISCREPANCY") {
              return audit.status === "UNDERPAID" || audit.status === "OVERPAID";
            }
            return audit.status === auditListFilter;
          });

    if (!prioritizeDiscrepancies) return filtered;

    const statusPriority: Record<EmdTariffAuditStatus, number> = {
      UNDERPAID: 0,
      OVERPAID: 1,
      MISSING_RULE: 2,
      MISSING_DATA: 3,
      MATCH: 4,
    };

    return [...filtered].sort((a, b) => {
      const audA = paymentAuditByEmd.get(a.emdNumber);
      const audB = paymentAuditByEmd.get(b.emdNumber);
      const pA = audA ? statusPriority[audA.status] : 5;
      const pB = audB ? statusPriority[audB.status] : 5;
      if (pA !== pB) return pA - pB;
      const absA = Math.abs(audA?.varianceDisplayCurrency || 0);
      const absB = Math.abs(audB?.varianceDisplayCurrency || 0);
      if (absA !== absB) return absB - absA;
      return a.emdNumber.localeCompare(b.emdNumber);
    });
  }, [filteredRecords, auditListFilter, prioritizeDiscrepancies, paymentAuditByEmd]);

  const listAuditExportResults = useMemo(
    () =>
      listDisplayRecords
        .map((r) => paymentAuditByEmd.get(r.emdNumber))
        .filter((a): a is EmdTariffAuditResult => Boolean(a)),
    [listDisplayRecords, paymentAuditByEmd]
  );

  const totalPages = Math.max(1, Math.ceil(listDisplayRecords.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRecords = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return listDisplayRecords.slice(start, start + pageSize);
  }, [listDisplayRecords, safePage, pageSize]);

  const handleSaveTariffRule = (input: {
    origin: string;
    destination: string;
    via?: string;
    rfisc: string;
    serviceLabel?: string;
    unitAmount: number;
    currency: string;
    notes?: string;
  }) => {
    const next = upsertEmdTariffRule(tariffRules, input);
    setTariffRules(next);
    setFeedbackMessage({
      type: "success",
      text: pick(
        `Tarif ${input.origin}-${input.destination} (${input.rfisc}) mis à jour dans la grille.`,
        `Tariff ${input.origin}-${input.destination} (${input.rfisc}) updated in grid.`
      ),
    });
  };

  const handleDeleteTariffRule = (ruleId: string) => {
    const next = deleteEmdTariffRule(tariffRules, ruleId);
    setTariffRules(next);
  };

  const handleResetSingleTariffRule = (ruleId: string) => {
    const next = resetSingleTariffRule(tariffRules, ruleId);
    setTariffRules(next);
  };

  const handleResetAllTariffRules = () => {
    const next = resetEmdTariffGrid();
    setTariffRules(next);
    setFeedbackMessage({
      type: "info",
      text: pick(
        "Grille tarifaire réinitialisée aux 100 tarifs initiaux SJPM.",
        "Tariff grid reset to the 100 initial SJPM defaults."
      ),
    });
  };

  const handleJumpToEditTariffRule = (ruleId: string) => {
    setSelectedEmdDetail(null);
    setTariffPrefillDraft(null);
    setTariffFocusRuleId(ruleId);
    setViewMode("TARIFF_GRID");
  };

  const handleJumpToCreateTariffRule = (draft: TariffRuleDraftPrefill) => {
    setSelectedEmdDetail(null);
    setTariffFocusRuleId(null);
    setTariffPrefillDraft(draft);
    setViewMode("TARIFF_GRID");
  };

  // Dashboard-grade analytics computed strictly on the filtered records & archived flights
  const dashboardAnalytics = useMemo(() => {
    const filteredDetailsMap: Record<string, EmdDocumentDetail> = {};
    for (const r of filteredRecords) {
      if (r.detail) {
        filteredDetailsMap[normalizeEmdNumber(r.detail.emdNumber)] = r.detail;
      }
    }

    const scopedFlights: ManifestFlight[] = effectiveFlights.filter((f) => {
      const norm = normalizeDcsFlightDate(f.date);
      if (dateFilterMode === "SINGLE" && selectedSingleDate !== "ALL") {
        if (norm !== normalizeDcsFlightDate(selectedSingleDate)) return false;
      } else if (
        dateFilterMode === "RANGE" &&
        (rangeStartDate || rangeEndDate)
      ) {
        const startOrder = rangeStartDate
          ? getDcsFlightDateSortOrder(rangeStartDate)
          : -Infinity;
        const endOrder = rangeEndDate
          ? getDcsFlightDateSortOrder(rangeEndDate)
          : Infinity;
        const order = getDcsFlightDateSortOrder(f.date, f.extractedYear);
        if (order < startOrder || order > endOrder) return false;
      }
      if (selectedFlightCode !== "ALL") {
        const label = `${f.airline} ${f.flightNumber} (${f.date})`;
        if (!label.includes(selectedFlightCode)) return false;
      }
      return true;
    });

    return computeEmdAnalytics(
      scopedFlights,
      filteredDetailsMap,
      DEFAULT_ANALYTICS_FILTERS,
      xofRates,
      displayCurrency
    );
  }, [
    filteredRecords,
    effectiveFlights,
    dateFilterMode,
    selectedSingleDate,
    rangeStartDate,
    rangeEndDate,
    selectedFlightCode,
    xofRates,
    displayCurrency,
  ]);

  const currenciesInUse = useMemo(() => {
    const set = new Set<string>(Object.keys(financialSummary.currencyTotals));
    for (const rec of allEmdRecords) {
      const cur = rec.detail?.totalValue?.currency;
      if (cur) set.add(cur.trim().toUpperCase());
    }
    return Array.from(set).sort();
  }, [financialSummary.currencyTotals, allEmdRecords]);

  const reasonPieSlices = useMemo(
    () =>
      financialSummary.reasonDistribution.map((r, idx) => ({
        name: r.reason,
        value: r.target,
        color: PIE_PALETTE[idx % PIE_PALETTE.length],
      })),
    [financialSummary.reasonDistribution]
  );

  const channelPieSlices = useMemo(
    () =>
      dashboardAnalytics.pointBreakdown.map((pt, idx) => ({
        name:
          pt.pointCode === "N/D"
            ? "N/D"
            : `${pt.pointCode} (${formatIssuingPointLabel(pt.pointCode, language)})`,
        value: pt.totalTarget,
        color: PIE_PALETTE[idx % PIE_PALETTE.length],
      })),
    [dashboardAnalytics.pointBreakdown, language]
  );

  const productPieSlices = useMemo(
    () =>
      dashboardAnalytics.productBreakdown.map((p, idx) => ({
        name: language === "en" ? p.labelEn : p.labelFr,
        value: p.totalTarget,
        color: PIE_PALETTE[idx % PIE_PALETTE.length],
      })),
    [dashboardAnalytics.productBreakdown, language]
  );

  const dailyChartData = useMemo(
    () =>
      dashboardAnalytics.dailyRevenue.map((d) => ({
        dateKey: d.dateKey,
        totalTarget: d.totalTarget,
        emdCount: d.emdCount,
        pieces: d.pieces32kg + d.pieces23kg + d.specialBagPieces,
      })),
    [dashboardAnalytics.dailyRevenue]
  );

  const isMultiDateSelected = useMemo(() => {
    if (dateFilterMode === "RANGE") {
      return (
        Boolean(rangeStartDate && rangeEndDate && rangeStartDate !== rangeEndDate) ||
        dailyChartData.length > 1
      );
    }
    if (dateFilterMode === "ALL") {
      return availableDates.length > 1 || dailyChartData.length > 1;
    }
    if (dateFilterMode === "SINGLE" && selectedSingleDate === "ALL") {
      return availableDates.length > 1 || dailyChartData.length > 1;
    }
    return dailyChartData.length > 1;
  }, [
    dateFilterMode,
    rangeStartDate,
    rangeEndDate,
    selectedSingleDate,
    availableDates.length,
    dailyChartData.length,
  ]);

  const totalTargetAllStations = useMemo(
    () =>
      dashboardAnalytics.byStation.reduce((sum, s) => sum + s.totalTarget, 0),
    [dashboardAnalytics.byStation]
  );

  const axisTickColor = isDark ? "#DECAB1" : "#4C2812";
  const gridStroke = isDark
    ? "rgba(222,202,177,0.14)"
    : "rgba(76,40,18,0.09)";
  const tooltipStyle = {
    backgroundColor: isDark ? "#1F1209" : "#FFFFFF",
    borderColor: isDark ? "#5C351B" : "#E6D7C3",
    borderRadius: "12px",
    color: isDark ? "#FAF7F2" : "#321B0A",
    fontSize: "12px",
  };

  // EMDs CMD Action: extracts the .txt file of WINCMD commands to execute in Sabre
  const handleDownloadEmdsCmd = () => {
    const uniqueNums: string[] = Array.from(
      new Set<string>(
        filteredRecords
          .map((r) => normalizeEmdNumber(r.emdNumber))
          .filter((n): n is string => Boolean(n))
      )
    ).sort();

    if (uniqueNums.length === 0) {
      setFeedbackMessage({
        type: "error",
        text: pick(
          "Aucun document EMD trouvé dans la sélection actuelle.",
          "No EMD documents found in current selection."
        ),
      });
      return;
    }

    const commandsText =
      uniqueNums.map((num) => generateEmdWincmdCommand(num)).join("\r\n") +
      "\r\n";

    const dateTag =
      dateFilterMode === "SINGLE" && selectedSingleDate !== "ALL"
        ? selectedSingleDate
        : dateFilterMode === "RANGE" && rangeStartDate && rangeEndDate
        ? `${rangeStartDate}_TO_${rangeEndDate}`
        : "GLOBAL";

    const safeDate = dateTag
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "");

    const filename = `WINCMD_EMDS_CMD_${safeDate || "GLOBAL"}_ANSI.txt`;
    downloadAnsiFile(filename, commandsText);

    setFeedbackMessage({
      type: "success",
      text: pick(
        `${uniqueNums.length} requête(s) exportée(s) dans le fichier "${filename}". Exécutez ce fichier pour récupérer les montants.`,
        `${uniqueNums.length} request(s) exported into "${filename}". Run this file to fetch monetary amounts.`
      ),
    });
  };

  // Copy WINCMD commands to clipboard
  const handleCopyEmdsCmd = async () => {
    const uniqueNums: string[] = Array.from(
      new Set<string>(
        filteredRecords
          .map((r) => normalizeEmdNumber(r.emdNumber))
          .filter((n): n is string => Boolean(n))
      )
    ).sort();

    if (uniqueNums.length === 0) return;

    const commandsText =
      uniqueNums.map((num) => generateEmdWincmdCommand(num)).join("\r\n") +
      "\r\n";

    try {
      await navigator.clipboard.writeText(commandsText);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 2000);
      setFeedbackMessage({
        type: "info",
        text: pick(
          `${uniqueNums.length} requête(s) copiée(s) dans le presse-papiers.`,
          `${uniqueNums.length} request(s) copied to clipboard.`
        ),
      });
    } catch {
      // ignore clipboard error
    }
  };

  // Import Sabre WEMD* output text file
  const handleImportWemdFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const allParsed: EmdDocumentDetail[] = [];
    let totalDuplicates = 0;
    let totalBlocks = 0;
    const fileNames: string[] = [];

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        fileNames.push(file.name);
        const text = await file.text();
        const res = parseWemdOutputFile(text);
        totalBlocks += res.blocksCount;
        totalDuplicates += res.duplicatesMerged;
        allParsed.push(...res.emds);
      }

      if (allParsed.length === 0) {
        setFeedbackMessage({
          type: "error",
          text: pick(
            `Aucun détail EMD valide détecté dans ${fileNames.join(", ")}.`,
            `No valid EMD details detected in ${fileNames.join(", ")}.`
          ),
        });
      } else {
        onImportEmdDetails(allParsed);
        setFeedbackMessage({
          type: "success",
          text: pick(
            `${allParsed.length} EMD(s) importé(s) avec succès depuis ${fileNames.join(", ")}${
              totalDuplicates > 0
                ? ` (${totalDuplicates} doublons fusionnés / ${totalBlocks} blocs)`
                : ""
            }. Les montants et analyses financières sont désormais débloqués !`,
            `${allParsed.length} EMD(s) successfully imported from ${fileNames.join(", ")}${
              totalDuplicates > 0
                ? ` (${totalDuplicates} duplicates merged / ${totalBlocks} blocks)`
                : ""
            }. Financial amounts and analytics are now unlocked!`
          ),
        });
      }
    } catch {
      setFeedbackMessage({
        type: "error",
        text: pick(
          "Impossible de lire le fichier EMD sélectionné.",
          "Failed to read the selected EMD file."
        ),
      });
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  };

  const handleCopySingleEmd = async (num: string) => {
    try {
      await navigator.clipboard.writeText(num);
      setCopiedEmdNum(num);
      setTimeout(() => setCopiedEmdNum(null), 1800);
    } catch {
      // ignore
    }
  };

  const hasActiveFilters =
    dateFilterMode !== "ALL" ||
    selectedStation !== "ALL" ||
    selectedFlightCode !== "ALL" ||
    stationOriginOnly ||
    selectedIssuingAgent !== "ALL" ||
    selectedStationNumber !== "ALL" ||
    selectedReason !== "ALL" ||
    usageStatusFilter !== "ALL" ||
    auditListFilter !== "ALL" ||
    Boolean(searchTerm);

  const handleResetFilters = () => {
    setDateFilterMode("ALL");
    setSelectedSingleDate("ALL");
    setRangeStartDate("");
    setRangeEndDate("");
    setSelectedStation("ALL");
    setSelectedFlightCode("ALL");
    setStationOriginOnly(false);
    setSelectedIssuingAgent("ALL");
    setSelectedStationNumber("ALL");
    setSelectedReason("ALL");
    setUsageStatusFilter("ALL");
    setAuditListFilter("ALL");
    setSearchTerm("");
  };

  return (
    <div className="space-y-4">
      {/* Hidden File Input for Sabre WEMD* (.txt) file import */}
      <input
        type="file"
        ref={fileInputRef}
        accept=".txt,.wincmd"
        multiple
        onChange={handleImportWemdFile}
        className="hidden"
      />

      {/* Top Menu Bar (Balanced segmented navigation + compact action groups) */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-2.5 sm:p-3 shadow-sm flex flex-wrap items-center justify-between gap-2.5">
        {/* Left: Segmented View Mode Navigation Tabs */}
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3]/80 dark:border-[#4C2812] shrink-0 overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => setViewMode("LIST")}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              viewMode === "LIST"
                ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                : "text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212]"
            }`}
          >
            {isViewTransitioning && viewMode === "LIST" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <CreditCard className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{pick("Liste & Audit", "List & Audit")}</span>
            <span className="px-1.5 py-0.5 rounded-md bg-black/10 dark:bg-white/15 font-mono text-[10px] leading-none">
              {filteredRecords.length}
            </span>
            {paymentAuditSummary.discrepancyCount > 0 && (
              <span
                className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white font-mono text-[10px] font-bold leading-none"
                title={pick(
                  `${paymentAuditSummary.discrepancyCount} écart(s) de paiement détecté(s)`,
                  `${paymentAuditSummary.discrepancyCount} payment discrepancy(ies) detected`
                )}
              >
                {paymentAuditSummary.discrepancyCount} {pick("écart", "var.")}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setViewMode("TARIFF_GRID")}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              viewMode === "TARIFF_GRID"
                ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                : "text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212]"
            }`}
            title={pick(
              "Consulter et modifier la grille tarifaire par tronçon",
              "View and edit route tariff grid"
            )}
          >
            {isViewTransitioning && viewMode === "TARIFF_GRID" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Table2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{pick("Grille Tarifs", "Tariff Grid")}</span>
            <span className="px-1.5 py-0.5 rounded-md bg-black/10 dark:bg-white/15 font-mono text-[10px] leading-none">
              {tariffRules.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setViewMode("ANALYTICS")}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              viewMode === "ANALYTICS"
                ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                : "text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212]"
            }`}
          >
            {isViewTransitioning && viewMode === "ANALYTICS" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <DollarSign className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{pick("Statistiques", "Statistics")}</span>
          </button>

          <button
            type="button"
            onClick={() => setViewMode("TKT_DOCUMENTS")}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              viewMode === "TKT_DOCUMENTS"
                ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                : "text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212]"
            }`}
          >
            {isLoadingTktDocs || (isViewTransitioning && viewMode === "TKT_DOCUMENTS") ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#E89C1D] shrink-0" />
            ) : (
              <Database className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{pick("Import", "Import")}</span>
            <span className="px-1.5 py-0.5 rounded-md bg-black/10 dark:bg-white/15 font-mono text-[10px] leading-none">
              {isLoadingTktDocs ? "..." : tktDocFilesCount}
            </span>
            {!isLoadingTktDocs && tktDocMissingCount > 0 && (
              <span
                className="px-1.5 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-bold leading-none"
                title={pick(
                  `${tktDocMissingCount} fichier(s) manquant(s)`,
                  `${tktDocMissingCount} missing file(s)`
                )}
              >
                {tktDocMissingCount} {pick("manq.", "miss.")}
              </span>
            )}
          </button>
        </div>

        {/* Right: Clean Compact Action Controls */}
        <div className="flex flex-wrap items-center gap-1.5 xl:justify-end">
          {/* Export Requests Split Button */}
          <div className="inline-flex items-center rounded-xl overflow-hidden shadow-xs border border-[#E89C1D]/60 bg-[#E89C1D] shrink-0">
            <button
              type="button"
              onClick={handleDownloadEmdsCmd}
              className="px-3 py-1.5 h-[34px] hover:bg-[#F7BA42] text-[#1F1209] text-xs font-black inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              title={pick(
                "Extraire le fichier des requêtes à exécuter pour récupérer les détails EMD",
                "Extract the request file to retrieve EMD details"
              )}
            >
              <Terminal className="w-3.5 h-3.5 shrink-0" />
              <span>{pick("Requêtes", "Requests")}</span>
              <span className="px-1.5 py-0.5 rounded-md bg-[#1F1209]/15 text-[10px] font-mono leading-none">
                {filteredRecords.length}
              </span>
            </button>
            <button
              type="button"
              onClick={handleCopyEmdsCmd}
              className="px-2 py-1.5 h-[34px] border-l border-[#1F1209]/20 hover:bg-[#F7BA42] text-[#1F1209] text-xs inline-flex items-center justify-center transition cursor-pointer"
              title={pick(
                "Copier toutes les requêtes dans le presse-papiers",
                "Copy all requests to clipboard"
              )}
            >
              {copiedCmd ? (
                <Check className="w-3.5 h-3.5 text-emerald-900" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {/* Import EMD details output text file */}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-1.5 h-[34px] rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] text-[#4C2812] dark:text-[#F7BA42] border border-[#E6D7C3] dark:border-[#5C351B] text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer shadow-2xs whitespace-nowrap shrink-0"
            title={pick(
              "Importer le fichier texte des détails EMD (.txt) pour afficher les montants",
              "Import the EMD details text file (.txt) to reveal monetary values"
            )}
          >
            <Upload className="w-3.5 h-3.5 text-[#E89C1D] shrink-0" />
            <span>{pick("Importer (.txt)", "Import (.txt)")}</span>
          </button>

          <span className="hidden xl:block w-px h-5 bg-[#E6D7C3] dark:bg-[#4C2812] mx-0.5 shrink-0" />

          {/* Currency Selector & Exchange Rates */}
          <XofRatesPopover currenciesInUse={currenciesInUse} theme="warm" />

          {/* PDF Export */}
          {auditedRecordsList.length > 0 && (
            <button
              type="button"
              onClick={() =>
                exportEmdAuditListToPDF({
                  details: auditedRecordsList,
                  scopeLabel: pick("Audit EMD", "EMD Audit"),
                  xofRates,
                  targetCurrency: displayCurrency,
                  language,
                })
              }
              className="px-2.5 py-1.5 h-[34px] rounded-xl bg-white dark:bg-[#1F1209] hover:bg-[#FAF7F2] dark:hover:bg-[#2A180D] text-[#4C2812] dark:text-[#FAF7F2] border border-[#E6D7C3] dark:border-[#4C2812] text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer shadow-2xs whitespace-nowrap shrink-0"
              title={pick("Exporter rapport PDF", "Export PDF report")}
            >
              <FileText className="w-3.5 h-3.5 text-[#E89C1D] shrink-0" />
              <span>PDF</span>
            </button>
          )}

          {/* Excel Export */}
          {auditedRecordsList.length > 0 && (
            <button
              type="button"
              onClick={() =>
                exportEmdAuditListToExcel({
                  details: auditedRecordsList,
                  xofRates,
                  targetCurrency: displayCurrency,
                  language,
                })
              }
              className="px-2.5 py-1.5 h-[34px] rounded-xl bg-white dark:bg-[#1F1209] hover:bg-[#FAF7F2] dark:hover:bg-[#2A180D] text-[#4C2812] dark:text-[#FAF7F2] border border-[#E6D7C3] dark:border-[#4C2812] text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer shadow-2xs whitespace-nowrap shrink-0"
              title={pick("Exporter tableau Excel", "Export Excel sheet")}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span>Excel</span>
            </button>
          )}

          {/* Clear Loaded Data */}
          {auditedRecordsList.length > 0 && (
            <button
              type="button"
              onClick={onClearEmdDetails}
              className="w-[34px] h-[34px] rounded-xl bg-rose-50 dark:bg-rose-950/60 hover:bg-rose-100 dark:hover:bg-rose-900/80 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 inline-flex items-center justify-center transition cursor-pointer shrink-0"
              title={pick("Effacer les données EMD chargées", "Clear loaded EMD data")}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Dismissible Feedback Alert Banner */}
      {feedbackMessage && (
        <div
          className={`rounded-2xl p-3.5 text-xs flex items-center justify-between gap-3 border shadow-xs ${
            feedbackMessage.type === "success"
              ? "bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200"
              : feedbackMessage.type === "error"
              ? "bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200"
              : "bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200"
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackMessage.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : feedbackMessage.type === "error" ? (
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
            ) : (
              <Info className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
            )}
            <span className="font-semibold">{feedbackMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackMessage(null)}
            className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer text-current"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Complete Filter Toolbar + Shared KPI Strip (Hidden when importing TktDocuments or editing Tariff Grid) */}
      {!isViewTransitioning &&
        (renderedViewMode === "LIST" ||
          renderedViewMode === "ANALYTICS") && (
        <>
      <div className="bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-3 shadow-sm">
        {/* Row 1: Date Filter Control (Date Unique vs Intervalle de dates vs Toutes les dates) */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E6D7C3]/70 dark:border-[#4C2812]/70">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className="text-xs font-bold text-[#4C2812] dark:text-[#F7BA42] inline-flex items-center gap-1.5"
              title={pick(
                "Filtré sur la date d'utilisation du billet associé (ou date d'émission si non lié)",
                "Filtered by linked ticket usage date (or issue date if unlinked)"
              )}
            >
              <Calendar className="w-4 h-4" />
              <span>{pick("Date d'utilisation :", "Usage Date:")}</span>
            </span>

            {/* Mode Selector */}
            <div className="inline-flex items-center bg-white dark:bg-[#1F1209] p-1 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] text-xs">
              <button
                type="button"
                onClick={() => setDateFilterMode("SINGLE")}
                className={`px-3 py-1 rounded-lg font-semibold transition cursor-pointer ${
                  dateFilterMode === "SINGLE"
                    ? "bg-[#4C2812] text-[#F7BA42] font-bold"
                    : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A]"
                }`}
              >
                {pick("Date Unique", "Single Date")}
              </button>
              <button
                type="button"
                onClick={() => setDateFilterMode("RANGE")}
                className={`px-3 py-1 rounded-lg font-semibold transition cursor-pointer inline-flex items-center gap-1 ${
                  dateFilterMode === "RANGE"
                    ? "bg-[#4C2812] text-[#F7BA42] font-bold"
                    : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A]"
                }`}
              >
                <ArrowLeftRight className="w-3 h-3" />
                <span>{pick("Intervalle de dates", "Date Range")}</span>
              </button>
              <button
                type="button"
                onClick={() => setDateFilterMode("ALL")}
                className={`px-3 py-1 rounded-lg font-semibold transition cursor-pointer ${
                  dateFilterMode === "ALL"
                    ? "bg-[#4C2812] text-[#F7BA42] font-bold"
                    : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A]"
                }`}
              >
                {pick("Toutes les dates", "All Dates")}
              </button>
            </div>

            {/* Single Date Selection */}
            {dateFilterMode === "SINGLE" && (
              <select
                value={selectedSingleDate}
                onChange={(e) => setSelectedSingleDate(e.target.value)}
                className="min-h-[34px] px-3 py-1 bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
              >
                <option value="ALL">{pick("Toutes les dates", "All dates")}</option>
                {availableDates.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            )}

            {/* Date Range Selection (Start - End) */}
            {dateFilterMode === "RANGE" && (
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1">
                  <span className="text-xs font-bold text-[#6E472B] dark:text-[#DECAB1]">
                    {pick("Du :", "From:")}
                  </span>
                  <select
                    value={rangeStartDate}
                    onChange={(e) => setRangeStartDate(e.target.value)}
                    className="min-h-[34px] px-2.5 py-1 bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
                  >
                    <option value="">{pick("Début...", "Start...")}</option>
                    {availableDates.map((d) => (
                      <option key={`start-${d}`} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-1">
                  <span className="text-xs font-bold text-[#6E472B] dark:text-[#DECAB1]">
                    {pick("Au :", "To:")}
                  </span>
                  <select
                    value={rangeEndDate}
                    onChange={(e) => setRangeEndDate(e.target.value)}
                    className="min-h-[34px] px-2.5 py-1 bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
                  >
                    <option value="">{pick("Fin...", "End...")}</option>
                    {availableDates.map((d) => (
                      <option key={`end-${d}`} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* Station origin only checkbox */}
          <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold text-[#4C2812] dark:text-[#F7BA42] select-none">
            <input
              type="checkbox"
              checked={stationOriginOnly}
              onChange={(e) => setStationOriginOnly(e.target.checked)}
              className="rounded accent-[#E89C1D] w-3.5 h-3.5 cursor-pointer"
            />
            <span>{pick("Station départ vol uniquement", "Flight departure station only")}</span>
          </label>
        </div>

        {/* Row 2: Secondary Dropdown Filters + Search */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Search Field */}
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-[#8C5214] dark:text-[#F7BA42] absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={pick(
                "Rechercher par N° EMD, passager, PNR, vol, agent, STA...",
                "Search by EMD No., passenger, PNR, flight, agent, STA..."
              )}
              className="w-full min-h-[36px] pl-9 pr-3 py-1 bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-medium text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
            />
          </div>

          {/* Station Filter */}
          <select
            value={selectedStation}
            onChange={(e) => setSelectedStation(e.target.value)}
            className="min-h-[36px] px-3 py-1 bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
          >
            <option value="ALL">
              {pick("Toutes stations d'émission", "All issuing stations")}
            </option>
            {stationOptions.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          {/* Flight Filter */}
          <select
            value={selectedFlightCode}
            onChange={(e) => setSelectedFlightCode(e.target.value)}
            className="min-h-[36px] px-3 py-1 bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer max-w-[220px]"
          >
            <option value="ALL">{pick("Tous les vols", "All flights")}</option>
            {flightOptions.map((fl) => (
              <option key={fl} value={fl}>
                {fl}
              </option>
            ))}
          </select>

          {/* Agent Filter */}
          <select
            value={selectedIssuingAgent}
            onChange={(e) => setSelectedIssuingAgent(e.target.value)}
            className="min-h-[36px] px-3 py-1 bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
          >
            <option value="ALL">
              {pick("Tous les agents émetteurs", "All issuing agents")}
            </option>
            {agentOptions.map((ag) => {
              const name = resolveAgentName({ compositeCode: ag });
              return (
                <option key={ag} value={ag}>
                  {name !== ag ? `${name} (${ag})` : ag}
                </option>
              );
            })}
          </select>

          {/* Station Number Filter */}
          {stationNumberOptions.length > 0 && (
            <select
              value={selectedStationNumber}
              onChange={(e) => setSelectedStationNumber(e.target.value)}
              className="min-h-[36px] px-3 py-1 bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
            >
              <option value="ALL">
                {pick("Tous les N° STA", "All station numbers")}
              </option>
              {stationNumberOptions.map((sn) => (
                <option key={sn} value={sn}>
                  STA-{sn}
                </option>
              ))}
            </select>
          )}

          {/* Reason Filter */}
          <select
            value={selectedReason}
            onChange={(e) => setSelectedReason(e.target.value)}
            className="min-h-[36px] px-3 py-1 bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
          >
            <option value="ALL">{pick("Tous les motifs EMD", "All EMD reasons")}</option>
            {reasonOptions.map((rsn) => (
              <option key={rsn} value={rsn}>
                {rsn}
              </option>
            ))}
          </select>

          {/* Coupon Usage Status Filter */}
          <select
            value={usageStatusFilter}
            onChange={(e) => setUsageStatusFilter(e.target.value as UsageStatusFilter)}
            className="min-h-[36px] px-3 py-1 bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
          >
            <option value="ALL">{pick("Statuts : Tous", "Status: All")}</option>
            <option value="USED">{pick("USED (Revenu comptabilisé)", "USED (Realized Revenue)")}</option>
            <option value="UNUSED">{pick("Non utilisés (OPEN/VOID/EXCH)", "Unused (OPEN/VOID/EXCH)")}</option>
          </select>

          {/* Reset Filters */}
          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A] dark:hover:text-white text-xs font-semibold cursor-pointer transition"
            >
              {pick("Réinitialiser", "Reset")}
            </button>
          )}
        </div>
      </div>

      {/* Shared 5-Card KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        {/* 1. Total EMDs KPI */}
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-sm space-y-1">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1] uppercase tracking-wider">
            <span>{pick("Total EMDs", "Total EMDs")}</span>
            <CreditCard className="w-4 h-4 text-[#E89C1D]" />
          </div>
          <div className="text-2xl font-black font-mono text-[#321B0A] dark:text-[#FAF7F2] tabular-nums">
            {financialSummary.totalEmdCount}
          </div>
        </div>

        {/* 2. Total Realized Revenue (USED only) in Display Currency */}
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-sm space-y-1">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1] uppercase tracking-wider">
            <span>
              {pick(
                `Revenu Réalisé USED (${displayCurrency})`,
                `Realized Revenue USED (${displayCurrency})`
              )}
            </span>
            <Wallet className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-black font-mono text-emerald-700 dark:text-emerald-400 tabular-nums leading-tight">
            {formatCurrencyAmount(
              financialSummary.totalValueTarget,
              displayCurrency,
              locale
            )}
          </div>
        </div>

        {/* 3. Excess Baggage Pieces */}
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-sm space-y-1">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1] uppercase tracking-wider">
            <span>{pick("Excédents Bagages", "Excess Baggage")}</span>
            <Luggage className="w-4 h-4 text-sky-500" />
          </div>
          <div className="text-2xl font-black font-mono text-sky-700 dark:text-sky-400 tabular-nums">
            {financialSummary.excess32kgCount +
              financialSummary.excess23kgCount +
              financialSummary.specialBagCount}{" "}
            <span className="text-xs font-bold">pcs</span>
          </div>
        </div>

        {/* 4. Paid Upgrades */}
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-sm space-y-1">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1] uppercase tracking-wider">
            <span>{pick("Surclassements (UP)", "Upgrades (UP)")}</span>
            <Award className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-black font-mono text-indigo-700 dark:text-indigo-400 tabular-nums">
            {financialSummary.upgradeCount}
          </div>
        </div>

        {/* 5. Audit Coverage & FOP */}
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-sm space-y-1">
          <div className="flex items-center justify-between text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1] uppercase tracking-wider">
            <span>{pick("Audit & Paiements", "Audit & FOP")}</span>
            <CheckCircle2 className="w-4 h-4 text-[#E89C1D]" />
          </div>
          <div className="text-2xl font-black font-mono text-[#8C5214] dark:text-[#F7BA42] tabular-nums">
            {financialSummary.totalEmdCount > 0
              ? `${Math.round(
                  (financialSummary.auditedCount /
                    financialSummary.totalEmdCount) *
                    100
                )}%`
              : "0%"}
          </div>
        </div>
      </div>
        </>
      )}

      {/* Main Content: TktDocuments Import VS EMD List & Details VS Financial Analytics */}
      {isViewTransitioning ? (
        <PageLoader
          variant="compact"
          label={pick("Chargement de la vue EMD...", "Loading EMD view...")}
        />
      ) : renderedViewMode === "TKT_DOCUMENTS" ? (
        <ErrorBoundary
          title={pick("Erreur lors du chargement des imports", "Failed to load imports")}
          description={pick(
            "Une erreur est survenue pendant l'affichage du module d'import.",
            "An unexpected error occurred while rendering the import module."
          )}
          retryLabel={pick("Réessayer", "Retry")}
          onReset={() => setViewMode("LIST")}
        >
          <Suspense
            fallback={
              <PageLoader
                variant="compact"
                label={pick("Chargement des imports...", "Loading imports...")}
              />
            }
          >
            <EmdTktDocumentsSubMenu
              displayedEmdCount={allEmdRecords.length}
              matchedEmdCount={matchedTktDocCount}
              isLoadingEmdMatches={isLoadingTktDocs}
            />
          </Suspense>
        </ErrorBoundary>
      ) : renderedViewMode === "TARIFF_GRID" ? (
        <ErrorBoundary
          title={pick("Erreur lors du chargement de la grille tarifaire", "Failed to load tariff grid")}
          description={pick(
            "Une erreur est survenue pendant l'affichage de la grille tarifaire.",
            "An unexpected error occurred while rendering the tariff grid."
          )}
          retryLabel={pick("Réessayer", "Retry")}
          onReset={() => setViewMode("LIST")}
        >
          <Suspense
            fallback={
              <PageLoader
                variant="compact"
                label={pick("Chargement de la grille tarifaire...", "Loading tariff grid...")}
              />
            }
          >
            <EmdTariffGridView
              rules={tariffRules}
              xofRates={xofRates}
              displayCurrency={displayCurrency}
              onSaveRule={handleSaveTariffRule}
              onDeleteRule={handleDeleteTariffRule}
              onResetSingleRule={handleResetSingleTariffRule}
              onResetAllRules={handleResetAllTariffRules}
              prefillDraft={tariffPrefillDraft}
              focusRuleId={tariffFocusRuleId}
              onConsumePrefill={() => {
                setTariffPrefillDraft(null);
                setTariffFocusRuleId(null);
              }}
            />
          </Suspense>
        </ErrorBoundary>
      ) : renderedViewMode === "LIST" ? (
        <div className="space-y-3">
          {/* Live Tariff Discrepancy Audit Strip directly inside List */}
          {paymentAuditSummary.totalAudited > 0 && (
            <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-3 shadow-sm flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="inline-flex items-center gap-1.5 pr-2 mr-1 border-r border-[#E6D7C3] dark:border-[#4C2812]">
                  <ShieldAlert className="w-4 h-4 text-[#E89C1D]" />
                  <span className="text-xs font-black text-[#321B0A] dark:text-[#FAF7F2]">
                    {pick("Audit Grille :", "Tariff Audit:")}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setAuditListFilter("ALL")}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer border ${
                    auditListFilter === "ALL"
                      ? "bg-[#4C2812] text-[#F7BA42] border-[#4C2812]"
                      : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#5C351B] hover:border-[#E89C1D]"
                  }`}
                >
                  {pick("Tous", "All")} ({filteredRecords.length})
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setAuditListFilter((prev) =>
                      prev === "DISCREPANCY" ? "ALL" : "DISCREPANCY"
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer border inline-flex items-center gap-1.5 ${
                    auditListFilter === "DISCREPANCY"
                      ? "bg-rose-600 text-white border-rose-600 shadow-xs"
                      : paymentAuditSummary.discrepancyCount > 0
                      ? "bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border-rose-300 dark:border-rose-800 hover:bg-rose-100"
                      : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#5C351B]"
                  }`}
                >
                  <AlertTriangle className="w-3 h-3" />
                  <span>
                    {pick("Écarts", "Discrepancies")} ({paymentAuditSummary.discrepancyCount})
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setAuditListFilter((prev) =>
                      prev === "UNDERPAID" ? "ALL" : "UNDERPAID"
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer border inline-flex items-center gap-1 ${
                    auditListFilter === "UNDERPAID"
                      ? "bg-rose-700 text-white border-rose-700"
                      : "bg-[#FAF7F2] dark:bg-[#28170C] text-rose-700 dark:text-rose-400 border-[#E6D7C3] dark:border-[#5C351B] hover:border-rose-400"
                  }`}
                >
                  <TrendingDown className="w-3 h-3" />
                  <span>
                    {pick("Sous-payés", "Underpaid")} ({paymentAuditSummary.underpaidCount})
                    {paymentAuditSummary.totalUnderpaidDisplay > 0
                      ? ` · -${formatCurrencyAmount(
                          paymentAuditSummary.totalUnderpaidDisplay,
                          displayCurrency,
                          locale
                        )}`
                      : ""}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setAuditListFilter((prev) =>
                      prev === "OVERPAID" ? "ALL" : "OVERPAID"
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer border inline-flex items-center gap-1 ${
                    auditListFilter === "OVERPAID"
                      ? "bg-amber-600 text-white border-amber-600"
                      : "bg-[#FAF7F2] dark:bg-[#28170C] text-amber-700 dark:text-amber-400 border-[#E6D7C3] dark:border-[#5C351B] hover:border-amber-400"
                  }`}
                >
                  <TrendingUp className="w-3 h-3" />
                  <span>
                    {pick("Surpayés", "Overpaid")} ({paymentAuditSummary.overpaidCount})
                    {paymentAuditSummary.totalOverpaidDisplay > 0
                      ? ` · +${formatCurrencyAmount(
                          paymentAuditSummary.totalOverpaidDisplay,
                          displayCurrency,
                          locale
                        )}`
                      : ""}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setAuditListFilter((prev) =>
                      prev === "MISSING_RULE" ? "ALL" : "MISSING_RULE"
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer border ${
                    auditListFilter === "MISSING_RULE"
                      ? "bg-indigo-600 text-white border-indigo-600"
                      : "bg-[#FAF7F2] dark:bg-[#28170C] text-indigo-700 dark:text-indigo-300 border-[#E6D7C3] dark:border-[#5C351B] hover:border-indigo-400"
                  }`}
                >
                  {pick("Hors grille", "Missing Tariff")} ({paymentAuditSummary.missingRuleCount})
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setAuditListFilter((prev) =>
                      prev === "MATCH" ? "ALL" : "MATCH"
                    )
                  }
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer border ${
                    auditListFilter === "MATCH"
                      ? "bg-emerald-600 text-white border-emerald-600"
                      : "bg-[#FAF7F2] dark:bg-[#28170C] text-emerald-700 dark:text-emerald-400 border-[#E6D7C3] dark:border-[#5C351B] hover:border-emerald-400"
                  }`}
                >
                  {pick("Conformes", "Match")} ({paymentAuditSummary.matchedCount})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPrioritizeDiscrepancies((prev) => !prev)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer border inline-flex items-center gap-1 ${
                    prioritizeDiscrepancies
                      ? "bg-[#FDF4E3] dark:bg-[#351F11] text-[#8C5214] dark:text-[#F7BA42] border-[#E89C1D]"
                      : "bg-white dark:bg-[#1F1209] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#5C351B]"
                  }`}
                  title={pick(
                    "Afficher les EMDs présentant un écart en haut de la liste",
                    "Sort EMDs with discrepancies to the top of the list"
                  )}
                >
                  <ArrowUpDown className="w-3 h-3" />
                  <span>{pick("Écarts en premier", "Discrepancies first")}</span>
                </button>

                {listAuditExportResults.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        exportEmdPaymentAuditToPDF(
                          listAuditExportResults,
                          paymentAuditSummary,
                          displayCurrency,
                          locale,
                          language
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#F3E9D8] dark:hover:bg-[#351F11] text-[#4C2812] dark:text-[#FAF7F2] border border-[#E6D7C3] dark:border-[#5C351B] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      title={pick("Exporter l'audit des écarts en PDF", "Export discrepancy audit PDF")}
                    >
                      <FileText className="w-3 h-3 text-[#E89C1D]" />
                      <span>{pick("Audit PDF", "Audit PDF")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        exportEmdPaymentAuditToExcel(
                          listAuditExportResults,
                          displayCurrency,
                          language
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#F3E9D8] dark:hover:bg-[#351F11] text-[#4C2812] dark:text-[#FAF7F2] border border-[#E6D7C3] dark:border-[#5C351B] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      title={pick("Exporter l'audit des écarts en Excel", "Export discrepancy audit Excel")}
                    >
                      <FileSpreadsheet className="w-3 h-3 text-emerald-500" />
                      <span>{pick("Audit Excel", "Audit Excel")}</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          )}

          <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-sm">
          {isLoadingTktDocs && listDisplayRecords.length === 0 ? (
            <div className="p-10 text-center text-xs text-[#6E472B] dark:text-[#DECAB1] flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#E89C1D]" />
              <span>{pick("Chargement...", "Loading...")}</span>
            </div>
          ) : listDisplayRecords.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-[#FDF4E3] dark:bg-[#2E1A0D] text-[#8C5214] dark:text-[#F7BA42]">
                <CreditCard className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                {pick(
                  "Aucun document EMD ne correspond aux critères de recherche.",
                  "No EMD documents match the search criteria."
                )}
              </div>
              <p className="text-xs text-[#6E472B] dark:text-[#DECAB1]">
                {pick(
                  "Modifiez vos dates ou réinitialisez les filtres pour afficher les EMDs.",
                  "Change your dates or reset filters to view EMDs."
                )}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#4C2812] dark:bg-[#2E180A] text-[#F7BA42] border-b border-[#321B0A] dark:border-[#5C351B] text-[11px] font-semibold uppercase tracking-wider">
                    <th className="py-3 pl-5 pr-3">{pick("N° EMD", "EMD No.")}</th>
                    <th className="py-3 px-3">{pick("Passager / PNR", "Passenger / PNR")}</th>
                    <th className="py-3 px-3">{pick("Vol(s) / Dates / Parcours", "Flight(s) / Dates / Route")}</th>
                    <th className="py-3 px-3">{pick("Station / Agent / N° STA", "Station / Agent / STA#")}</th>
                    <th className="py-3 px-3">{pick("Motif / Prestation", "Reason / Service")}</th>
                    <th className="py-3 px-3 text-right">{pick("Montant / Audit Grille", "Amount / Tariff Audit")}</th>
                    <th className="py-3 pr-5 pl-3 text-right">{pick("Actions", "Actions")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70 font-mono">
                  {paginatedRecords.map((rec, rIdx) => {
                    const detail = rec.detail;
                    const iss = detail ? getEmdIssuanceInfo(detail) : null;
                    const pnr = detail?.pnr;
                    const rowAudit = paymentAuditByEmd.get(rec.emdNumber);
                    const isUnderpaid = rowAudit?.status === "UNDERPAID";
                    const isOverpaid = rowAudit?.status === "OVERPAID";
                    const isMissingRule = rowAudit?.status === "MISSING_RULE";

                    return (
                      <tr
                        key={rec.emdNumber}
                        onClick={() => {
                          if (detail) setSelectedEmdDetail(detail);
                        }}
                        className={`cursor-pointer transition-colors border-l-4 ${
                          isUnderpaid
                            ? "border-l-rose-500 bg-rose-50/85 dark:bg-rose-950/30 hover:bg-rose-100/80 dark:hover:bg-rose-950/45"
                            : isOverpaid
                            ? "border-l-amber-500 bg-amber-50/85 dark:bg-amber-950/25 hover:bg-amber-100/80 dark:hover:bg-amber-950/40"
                            : isMissingRule
                            ? `border-l-indigo-400/80 ${
                                rIdx % 2 === 0
                                  ? "bg-white dark:bg-[#1F1209] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                                  : "bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                              }`
                            : `border-l-transparent ${
                                rIdx % 2 === 0
                                  ? "bg-white dark:bg-[#1F1209] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                                  : "bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                              }`
                        }`}
                      >
                        {/* EMD Number & Usage Status */}
                        <td className="py-3 pl-4 pr-3 font-bold text-[#4C2812] dark:text-[#F7BA42] whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            {isUnderpaid && (
                              <span
                                className="w-2 h-2 rounded-full bg-rose-500 shrink-0"
                                title={pick("Sous-paiement détecté", "Underpayment detected")}
                              />
                            )}
                            {isOverpaid && (
                              <span
                                className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
                                title={pick("Surpaiement détecté", "Overpayment detected")}
                              />
                            )}
                            <span>EMD {rec.emdNumber}</span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCopySingleEmd(rec.emdNumber);
                              }}
                              className="p-1 rounded hover:bg-[#E89C1D]/20 text-[#6E472B] dark:text-[#DECAB1] cursor-pointer"
                              title={pick("Copier le numéro EMD", "Copy EMD number")}
                            >
                              {copiedEmdNum === rec.emdNumber ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                            {rec.statusCode && rec.statusCode !== "N/D" && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-sans font-bold ${
                                  rec.isUsed
                                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
                                    : "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300"
                                }`}
                              >
                                {rec.statusCode}
                              </span>
                            )}
                            {rec.coupons.length > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-[#F3E9D8] dark:bg-[#3A2212] text-[10px] font-sans">
                                {rec.coupons.join(", ")}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Passenger Name & PNR */}
                        <td className="py-3 px-3 font-sans">
                          <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                            {detail?.passengerName || rec.passengers[0] || "—"}
                          </div>
                          {pnr && (
                            <div className="font-mono text-[11px] font-black tracking-wider text-[#8C5214] dark:text-[#F7BA42]">
                              {pnr}
                            </div>
                          )}
                        </td>

                        {/* Flights, Usage Date vs Issue Date, Routes */}
                        <td className="py-3 px-3 text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                          <div className="font-semibold text-[#321B0A] dark:text-[#FAF7F2] truncate max-w-[220px]">
                            {rec.flights.join(" · ") || "—"}
                          </div>
                          <div className="text-[10px] font-mono text-[#8C5214] dark:text-[#F7BA42]">
                            {pick("Util.", "Used")}: {rec.usageDate}
                            {rec.issueDate !== "—" && rec.issueDate !== rec.usageDate
                              ? ` · ${pick("Émis", "Iss")}: ${rec.issueDate}`
                              : ""}
                          </div>
                          {rec.routes.length > 0 && (
                            <div className="text-[10px]">{rec.routes.join(" | ")}</div>
                          )}
                        </td>

                        {/* Station / Agent / Station Number */}
                        <td className="py-3 px-3 text-[11px]">
                          {iss?.issuingStation ? (
                            <div>
                              <strong className="text-[#321B0A] dark:text-[#FAF7F2]">
                                {iss.issuingStation}
                              </strong>
                              {iss.issuingAgent && (
                                <span
                                  className="font-sans font-semibold text-[#6E472B] dark:text-[#DECAB1]"
                                  title={iss.issuingAgent}
                                >
                                  {" "}
                                  ({resolveAgentName({
                                    compositeCode: iss.issuingAgent,
                                    station: iss.issuingStation,
                                    signIn: iss.issuingAgentSignIn,
                                  })})
                                </span>
                              )}
                              {iss.issuingStationNumber && (
                                <div className="text-[10px] font-mono text-[#8C5214] dark:text-[#F7BA42]">
                                  STA-{iss.issuingStationNumber}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-400 font-sans italic text-[11px]">
                              {pick("Station non spécifiée", "Station unassigned")}
                            </span>
                          )}
                        </td>

                        {/* Reason / Ancillary Service */}
                        <td className="py-3 px-3 font-sans text-[11px]">
                          {detail?.reasonForIssuance ? (
                            <div className="space-y-0.5">
                              <span
                                title={
                                  detail.tktDocument
                                    ? getEmdRfiCodeInfo(detail.tktDocument.emd_rfi_code)
                                        .description
                                    : detail.reasonForIssuance
                                }
                                className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#FDF4E3] dark:bg-[#2E1A0D] text-[#8C5214] dark:text-[#F7BA42] font-semibold"
                              >
                                {detail.reasonForIssuance}
                              </span>
                              {rowAudit && rowAudit.extracted.origin && rowAudit.extracted.destination && (
                                <div className="text-[10px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
                                  {rowAudit.extracted.origin}→{rowAudit.extracted.destination} · {rowAudit.extracted.rfisc} × {rowAudit.extracted.quantity}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-400 italic text-[11px]">
                              {pick("Montant en attente de détails", "Amount awaiting details")}
                            </span>
                          )}
                        </td>

                        {/* Total Amount + Live Tariff Audit Highlight */}
                        <td className="py-3 px-3 text-right font-bold tabular-nums whitespace-nowrap">
                          {detail?.totalValue ? (
                            <div className="space-y-0.5">
                              <div className={rec.isUsed ? "text-[#321B0A] dark:text-[#FAF7F2]" : "text-[#8C5214]/60 dark:text-[#DECAB1]/60 line-through"}>
                                <div>
                                  {formatEmdMonetaryValue(
                                    detail.totalValue,
                                    language === "fr" ? "fr-FR" : "en-US"
                                  )}
                                </div>
                                {detail.totalValue.currency.trim().toUpperCase() !==
                                  displayCurrency && (
                                  <div className="text-[10px] text-[#6E472B] dark:text-[#DECAB1] font-mono">
                                    ≈{" "}
                                    {formatCurrencyAmount(
                                      convertEmdDetailToCurrency(
                                        detail,
                                        displayCurrency,
                                        xofRates,
                                        "totalValue"
                                      ),
                                      displayCurrency,
                                      locale
                                    )}
                                  </div>
                                )}
                              </div>

                              {!rec.isUsed && (
                                <div className="text-[9px] font-sans text-amber-700 dark:text-amber-400">
                                  {pick("Non comptabilisé (non USED)", "Excluded (not USED)")}
                                </div>
                              )}

                              {rowAudit && rowAudit.expectedTotalAmount !== null && rowAudit.expectedCurrency && (
                                <div className="text-[10px] font-mono font-normal text-[#6E472B] dark:text-[#DECAB1]">
                                  {pick("Grille :", "Grid:")}{" "}
                                  <span className="font-bold">
                                    {formatCurrencyAmount(
                                      rowAudit.expectedTotalAmount,
                                      rowAudit.expectedCurrency,
                                      locale
                                    )}
                                  </span>
                                </div>
                              )}

                              {rowAudit?.status === "UNDERPAID" &&
                                rowAudit.varianceRuleCurrency !== null &&
                                rowAudit.expectedCurrency && (
                                  <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-sans font-black shadow-2xs">
                                    <AlertTriangle className="w-3 h-3 shrink-0" />
                                    <span>
                                      {pick("SOUS-PAYÉ", "UNDERPAID")}{" "}
                                      {formatCurrencyAmount(
                                        rowAudit.varianceRuleCurrency,
                                        rowAudit.expectedCurrency,
                                        locale
                                      )}
                                      {rowAudit.variancePct !== null
                                        ? ` (${rowAudit.variancePct}%)`
                                        : ""}
                                    </span>
                                  </div>
                                )}

                              {rowAudit?.status === "OVERPAID" &&
                                rowAudit.varianceRuleCurrency !== null &&
                                rowAudit.expectedCurrency && (
                                  <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500 text-[#1F1209] text-[10px] font-sans font-black shadow-2xs">
                                    <TrendingUp className="w-3 h-3 shrink-0" />
                                    <span>
                                      {pick("SURPAYÉ", "OVERPAID")} +
                                      {formatCurrencyAmount(
                                        rowAudit.varianceRuleCurrency,
                                        rowAudit.expectedCurrency,
                                        locale
                                      )}
                                      {rowAudit.variancePct !== null
                                        ? ` (+${rowAudit.variancePct}%)`
                                        : ""}
                                    </span>
                                  </div>
                                )}

                              {rowAudit?.status === "MATCH" && (
                                <div className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300 text-[9.5px] font-sans font-bold">
                                  <CheckCircle2 className="w-2.5 h-2.5" />
                                  <span>{pick("Conforme grille", "Grid Match")}</span>
                                </div>
                              )}

                              {rowAudit?.status === "MISSING_RULE" &&
                                rowAudit.extracted.origin &&
                                rowAudit.extracted.destination &&
                                rowAudit.extracted.rfisc && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleJumpToCreateTariffRule({
                                        origin: rowAudit.extracted.origin,
                                        destination: rowAudit.extracted.destination,
                                        via: rowAudit.extracted.via,
                                        rfisc: rowAudit.extracted.rfisc,
                                        unitAmount:
                                          rowAudit.reverseRuleHint?.unitAmount ??
                                          rowAudit.observedUnitAmount ??
                                          undefined,
                                        currency:
                                          rowAudit.reverseRuleHint?.currency ??
                                          rowAudit.observedUnitCurrency ??
                                          "XOF",
                                        notes: `Observé sur EMD ${rowAudit.emdNumber}`,
                                      });
                                    }}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/70 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[9.5px] font-sans font-bold cursor-pointer"
                                    title={pick(
                                      "Tronçon absent de la grille · Cliquer pour l'ajouter",
                                      "Route missing from tariff grid · Click to add"
                                    )}
                                  >
                                    <Plus className="w-2.5 h-2.5" />
                                    <span>{pick("Hors grille · Ajouter", "Add to Grid")}</span>
                                  </button>
                                )}
                            </div>
                          ) : (
                            <span className="text-[#8C5214]/50 dark:text-[#DECAB1]/40 font-sans">
                              —
                            </span>
                          )}
                        </td>

                        {/* Open Details & Tariff Quick Action */}
                        <td
                          className="py-3 pr-5 pl-3 text-right font-sans whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {detail ? (
                            <div className="inline-flex items-center justify-end gap-1">
                              {rowAudit?.matchedRule && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleJumpToEditTariffRule(rowAudit.matchedRule!.id)
                                  }
                                  className="p-1.5 rounded-lg hover:bg-[#FDF4E3] dark:hover:bg-[#351F11] text-[#8C5214] dark:text-[#F7BA42] cursor-pointer"
                                  title={pick(
                                    "Modifier ce tarif dans la grille",
                                    "Edit this tariff in grid"
                                  )}
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setSelectedEmdDetail(detail)}
                                className="text-xs font-semibold text-[#4C2812] dark:text-[#F7BA42] hover:underline inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>{pick("Ouvrir", "View")}</span>
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-[#8C5214]/50 italic">
                              {pick("Détails requis", "Details required")}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {listDisplayRecords.length > 0 && (
            <TablePagination
              currentPage={safePage}
              totalItems={listDisplayRecords.length}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={setPageSize}
              itemLabel="EMDs"
            />
          )}
          </div>
        </div>
      ) : (
        /* Financial Analytics & Revenue Study View */
        <div className="space-y-6">
          {/* 1. 3D Cumulative Ranking Charts: Station & Flight (Sorted Highest -> Lowest Revenue + EMD Count) */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {/* 3D Cumulative Ranking by Issuing Station */}
            <ExpandableChartCard
              variant="asky"
              icon={<Building2 className="w-4 h-4 text-[#E89C1D]" />}
              title={pick(
                `Classement Station : Revenus (${displayCurrency}) & EMDs USED`,
                `Station Ranking: Revenue (${displayCurrency}) & USED EMDs`
              )}
              subtitle={`${financialSummary.stationStackedRanking.length} ${pick("stations · revenus comptabilisés sur EMD USED uniquement", "stations · revenue counted on USED EMDs only")}`}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
              headerRight={
                dashboardAnalytics.byStation.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setIsStationRankOpen(true)}
                    className="text-[11px] font-bold text-[#8C5214] dark:text-[#F7BA42] hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Award className="w-3.5 h-3.5" />
                    <span>{pick("Classement complet", "Full ranking")}</span>
                  </button>
                ) : undefined
              }
            >
              {(isExpanded) => {
                const stationData = isExpanded
                  ? financialSummary.stationStackedRanking
                  : financialSummary.stationStackedRanking.slice(0, 12);
                if (stationData.length === 0) {
                  return (
                    <div className="h-72 flex items-center justify-center text-xs text-[#6E472B] dark:text-[#DECAB1] italic">
                      {pick(
                        "Aucune donnée financière USED par station (importez les détails EMD).",
                        "No USED station revenue data (import EMD details)."
                      )}
                    </div>
                  );
                }
                return (
                  <div className={isExpanded ? "h-full w-full" : "h-80 w-full"}>
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={stationData}
                        margin={{
                          top: 16,
                          right: 14,
                          left: 2,
                          bottom: 8,
                        }}
                      >
                        <defs>
                          <linearGradient id="grad3dSt32" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#34D399" />
                            <stop offset="100%" stopColor="#059669" />
                          </linearGradient>
                          <linearGradient id="grad3dSt23" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#38BDF8" />
                            <stop offset="100%" stopColor="#0284C7" />
                          </linearGradient>
                          <linearGradient id="grad3dStUp" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#818CF8" />
                            <stop offset="100%" stopColor="#4F46E5" />
                          </linearGradient>
                          <linearGradient id="grad3dStOt" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#FBBF24" />
                            <stop offset="100%" stopColor="#D97706" />
                          </linearGradient>
                        </defs>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke={gridStroke}
                          vertical={false}
                        />
                        <XAxis
                          dataKey="station"
                          interval={isExpanded || stationData.length <= 14 ? 0 : "preserveStartEnd"}
                          angle={stationData.length > 8 ? -30 : 0}
                          textAnchor={stationData.length > 8 ? "end" : "middle"}
                          height={stationData.length > 8 ? 50 : 32}
                          dy={stationData.length > 8 ? 4 : 6}
                          tick={{
                            fill: axisTickColor,
                            fontSize: isExpanded ? 11.5 : 10.5,
                            fontFamily: "monospace",
                            fontWeight: 700,
                          }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          yAxisId="rev"
                          tickFormatter={formatCompactCurrencyAxis}
                          tick={{
                            fill: axisTickColor,
                            fontSize: 10.5,
                            fontFamily: "monospace",
                          }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          yAxisId="cnt"
                          orientation="right"
                          allowDecimals={false}
                          tick={{
                            fill: "#DC2626",
                            fontSize: 10.5,
                            fontFamily: "monospace",
                            fontWeight: 700,
                          }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={tooltipStyle}
                          formatter={(value, name) => {
                            const num = parseTooltipNum(value);
                            if (name === "emdCount") {
                              return [
                                `${Number.isFinite(num) ? num : 0} EMD`,
                                pick("Nombre d'EMDs USED", "USED EMD Count"),
                              ];
                            }
                            return [
                              formatCurrencyAmount(
                                Number.isFinite(num) ? num : 0,
                                displayCurrency,
                                locale
                              ),
                              String(name),
                            ];
                          }}
                          labelFormatter={(label, payload) => {
                            const row = payload?.[0]?.payload as
                              | (typeof financialSummary.stationStackedRanking)[number]
                              | undefined;
                            if (!row) return String(label ?? "");
                            return `#${row.rank} ${label} · ${formatCurrencyAmount(
                              row.totalTarget,
                              displayCurrency,
                              locale
                            )} (${row.emdCount} EMD USED)`;
                          }}
                        />
                        <Legend
                          verticalAlign="bottom"
                          align="center"
                          iconSize={10}
                          wrapperStyle={{ fontSize: "11px", paddingTop: "8px" }}
                          formatter={(value) => (
                            <span className="font-semibold text-[#4C2812] dark:text-[#DECAB1]">
                              {value === "emdCount"
                                ? pick("EMDs USED", "USED EMDs")
                                : String(value)}
                            </span>
                          )}
                        />
                        <Bar
                          yAxisId="rev"
                          dataKey="rev32kg"
                          stackId="rev"
                          name="32kg"
                          fill="#10B981"
                          maxBarSize={isExpanded ? 38 : 30}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="grad3dSt32"
                              sideColor="#065F46"
                              topColor="#6EE7B7"
                              showShadow
                            />
                          )}
                        />
                        <Bar
                          yAxisId="rev"
                          dataKey="rev23kg"
                          stackId="rev"
                          name="23kg"
                          fill="#0EA5E9"
                          maxBarSize={isExpanded ? 38 : 30}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="grad3dSt23"
                              sideColor="#0369A1"
                              topColor="#7DD3FC"
                            />
                          )}
                        />
                        <Bar
                          yAxisId="rev"
                          dataKey="revUpgrade"
                          stackId="rev"
                          name={pick("Upgrade", "Upgrade")}
                          fill="#6366F1"
                          maxBarSize={isExpanded ? 38 : 30}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="grad3dStUp"
                              sideColor="#312E81"
                              topColor="#A5B4FC"
                            />
                          )}
                        />
                        <Bar
                          yAxisId="rev"
                          dataKey="revOther"
                          stackId="rev"
                          name={pick("Autres", "Other")}
                          fill="#F59E0B"
                          maxBarSize={isExpanded ? 38 : 30}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="grad3dStOt"
                              sideColor="#92400E"
                              topColor="#FCD34D"
                            />
                          )}
                        />
                        <Line
                          yAxisId="cnt"
                          type="monotone"
                          dataKey="emdCount"
                          name="emdCount"
                          stroke="#DC2626"
                          strokeWidth={2.5}
                          dot={{
                            r: 3.5,
                            fill: "#DC2626",
                            stroke: "#FFFFFF",
                            strokeWidth: 1.5,
                          }}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                );
              }}
            </ExpandableChartCard>

            {/* 3D Cumulative Ranking by Flight */}
            <ExpandableChartCard
              variant="asky"
              icon={<Plane className="w-4 h-4 text-[#E89C1D]" />}
              title={pick(
                `Classement Vols : Revenus (${displayCurrency}) & EMDs USED`,
                `Flight Ranking: Revenue (${displayCurrency}) & USED EMDs`
              )}
              subtitle={`${financialSummary.flightStackedRanking.length} ${pick("vols · aperçu Top 10, cliquez pour tout afficher", "flights · Top 10 preview, click to view all")}`}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
            >
              {(isExpanded) => {
                const flightData = isExpanded
                  ? financialSummary.flightStackedRanking
                  : financialSummary.flightStackedRanking.slice(0, 10);
                if (flightData.length === 0) {
                  return (
                    <div className="h-72 flex items-center justify-center text-xs text-[#6E472B] dark:text-[#DECAB1] italic">
                      {pick(
                        "Aucune donnée financière USED par vol.",
                        "No USED flight revenue data."
                      )}
                    </div>
                  );
                }
                return (
                  <div className={isExpanded ? "h-full w-full" : "h-80 w-full"}>
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={flightData}
                        margin={{
                          top: 16,
                          right: 14,
                          left: 4,
                          bottom: 8,
                        }}
                      >
                        <defs>
                          <linearGradient id="grad3dFl32" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#34D399" />
                            <stop offset="100%" stopColor="#059669" />
                          </linearGradient>
                          <linearGradient id="grad3dFl23" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#38BDF8" />
                            <stop offset="100%" stopColor="#0284C7" />
                          </linearGradient>
                          <linearGradient id="grad3dFlUp" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#818CF8" />
                            <stop offset="100%" stopColor="#4F46E5" />
                          </linearGradient>
                          <linearGradient id="grad3dFlOt" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#FBBF24" />
                            <stop offset="100%" stopColor="#D97706" />
                          </linearGradient>
                        </defs>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke={gridStroke}
                          vertical={false}
                        />
                        <XAxis
                          dataKey="shortLabel"
                          interval={0}
                          angle={-30}
                          textAnchor="end"
                          height={isExpanded ? 68 : 64}
                          dy={6}
                          tick={{
                            fill: axisTickColor,
                            fontSize: isExpanded ? 10.5 : 9.5,
                            fontFamily: "monospace",
                            fontWeight: 700,
                          }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          yAxisId="rev"
                          tickFormatter={formatCompactCurrencyAxis}
                          tick={{
                            fill: axisTickColor,
                            fontSize: 10.5,
                            fontFamily: "monospace",
                          }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          yAxisId="cnt"
                          orientation="right"
                          allowDecimals={false}
                          tick={{
                            fill: "#DC2626",
                            fontSize: 10.5,
                            fontFamily: "monospace",
                            fontWeight: 700,
                          }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={tooltipStyle}
                          formatter={(value, name) => {
                            const num = parseTooltipNum(value);
                            if (name === "emdCount") {
                              return [
                                `${Number.isFinite(num) ? num : 0} EMD`,
                                pick("Nombre d'EMDs USED", "USED EMD Count"),
                              ];
                            }
                            return [
                              formatCurrencyAmount(
                                Number.isFinite(num) ? num : 0,
                                displayCurrency,
                                locale
                              ),
                              String(name),
                            ];
                          }}
                          labelFormatter={(label, payload) => {
                            const row = payload?.[0]?.payload as
                              | (typeof financialSummary.flightStackedRanking)[number]
                              | undefined;
                            if (!row) return String(label ?? "");
                            return `#${row.rank} ${row.flight} · ${formatCurrencyAmount(
                              row.totalTarget,
                              displayCurrency,
                              locale
                            )} (${row.emdCount} EMD USED)`;
                          }}
                        />
                        <Legend
                          verticalAlign="bottom"
                          align="center"
                          iconSize={10}
                          wrapperStyle={{ fontSize: "11px", paddingTop: "8px" }}
                          formatter={(value) => (
                            <span className="font-semibold text-[#4C2812] dark:text-[#DECAB1]">
                              {value === "emdCount"
                                ? pick("EMDs USED", "USED EMDs")
                                : String(value)}
                            </span>
                          )}
                        />
                        <Bar
                          yAxisId="rev"
                          dataKey="rev32kg"
                          stackId="rev"
                          name="32kg"
                          fill="#10B981"
                          maxBarSize={isExpanded ? 36 : 28}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="grad3dFl32"
                              sideColor="#065F46"
                              topColor="#6EE7B7"
                              showShadow
                            />
                          )}
                        />
                        <Bar
                          yAxisId="rev"
                          dataKey="rev23kg"
                          stackId="rev"
                          name="23kg"
                          fill="#0EA5E9"
                          maxBarSize={isExpanded ? 36 : 28}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="grad3dFl23"
                              sideColor="#0369A1"
                              topColor="#7DD3FC"
                            />
                          )}
                        />
                        <Bar
                          yAxisId="rev"
                          dataKey="revUpgrade"
                          stackId="rev"
                          name={pick("Upgrade", "Upgrade")}
                          fill="#6366F1"
                          maxBarSize={isExpanded ? 36 : 28}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="grad3dFlUp"
                              sideColor="#312E81"
                              topColor="#A5B4FC"
                            />
                          )}
                        />
                        <Bar
                          yAxisId="rev"
                          dataKey="revOther"
                          stackId="rev"
                          name={pick("Autres", "Other")}
                          fill="#F59E0B"
                          maxBarSize={isExpanded ? 36 : 28}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="grad3dFlOt"
                              sideColor="#92400E"
                              topColor="#FCD34D"
                            />
                          )}
                        />
                        <Line
                          yAxisId="cnt"
                          type="monotone"
                          dataKey="emdCount"
                          name="emdCount"
                          stroke="#DC2626"
                          strokeWidth={2.5}
                          dot={{
                            r: 3.5,
                            fill: "#DC2626",
                            stroke: "#FFFFFF",
                            strokeWidth: 1.5,
                          }}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                );
              }}
            </ExpandableChartCard>
          </div>

          {/* 2. 3D Circular Pie Charts: Reasons for Issuance (% Revenue) & Channels / Products */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {/* 3D Pie Chart: Reason for Issuance (% Revenue) */}
            <ExpandableChartCard
              variant="asky"
              icon={<PieChartIcon className="w-4 h-4 text-[#E89C1D]" />}
              title={pick(
                `Part des Raisons d'Émission (% Revenu ${displayCurrency})`,
                `Issuance Reasons Share (% Revenue ${displayCurrency})`
              )}
              subtitle={`${reasonPieSlices.length} ${pick("motifs · basé sur les EMDs USED", "reasons · based on USED EMDs")}`}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
            >
              {(isExpanded) => (
                <Donut3DChart
                  data={reasonPieSlices}
                  variant="pie"
                  heightClass={isExpanded ? "h-full" : "h-56"}
                  legendLayout="right"
                  valueFormatter={(v) =>
                    formatCurrencyAmount(v, displayCurrency, locale)
                  }
                  emptyText={pick(
                    "Importez les détails EMD (EMDs USED) pour afficher la répartition par motif.",
                    "Import EMD details (USED EMDs) to view reason share."
                  )}
                />
              )}
            </ExpandableChartCard>

            {/* 3D Pie Chart: Channels (AP/CT/IB/EM) & Products */}
            <ExpandableChartCard
              variant="asky"
              icon={<PieChartIcon className="w-4 h-4 text-[#E89C1D]" />}
              title={pick(
                `Canaux (AP/CT/IB/EM) & Produits (${displayCurrency})`,
                `Channels (AP/CT/IB/EM) & Products (${displayCurrency})`
              )}
              subtitle={pick(
                "Répartition du revenu réalisé (EMDs USED)",
                "Realized revenue share (USED EMDs)"
              )}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
              headerRight={
                <div className="inline-flex bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] p-0.5 rounded-lg text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setPieDimension("CHANNELS")}
                    className={`px-2.5 py-0.5 rounded-md cursor-pointer transition ${
                      pieDimension === "CHANNELS"
                        ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                        : "text-[#6E472B] dark:text-[#DECAB1]"
                    }`}
                  >
                    {pick("Canaux", "Channels")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPieDimension("PRODUCTS")}
                    className={`px-2.5 py-0.5 rounded-md cursor-pointer transition ${
                      pieDimension === "PRODUCTS"
                        ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                        : "text-[#6E472B] dark:text-[#DECAB1]"
                    }`}
                  >
                    {pick("Produits", "Products")}
                  </button>
                </div>
              }
            >
              {(isExpanded) => (
                <Donut3DChart
                  data={
                    pieDimension === "CHANNELS" ? channelPieSlices : productPieSlices
                  }
                  variant="pie"
                  heightClass={isExpanded ? "h-full" : "h-56"}
                  legendLayout="right"
                  valueFormatter={(v) =>
                    formatCurrencyAmount(v, displayCurrency, locale)
                  }
                  emptyText={pick(
                    "Importez les détails EMD (EMDs USED) pour afficher les canaux et produits.",
                    "Import EMD details (USED EMDs) to view channels and products."
                  )}
                />
              )}
            </ExpandableChartCard>
          </div>

          {/* 3. Daily EMD Revenue Evolution (Shown when multiple dates are selected) */}
          {isMultiDateSelected && dailyChartData.length > 0 && (
            <ExpandableChartCard
              variant="asky"
              icon={<TrendingUp className="w-4 h-4 text-indigo-500" />}
              title={pick(
                `Évolution des Recettes EMD par Date d'Utilisation (${displayCurrency})`,
                `Daily EMD Revenue Evolution by Ticket Usage Date (${displayCurrency})`
              )}
              subtitle={`${dailyChartData.length} ${pick("jours · classés selon la date d'utilisation du billet lié", "days · grouped by linked ticket usage date")}`}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
            >
              {(isExpanded) => (
                <div className={isExpanded ? "h-full w-full" : "h-60 w-full"}>
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart
                      data={dailyChartData}
                      margin={{ top: 14, right: 16, left: 2, bottom: isExpanded ? 24 : 0 }}
                    >
                      <defs>
                        <linearGradient id="grad3dMgmtDaily" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#818CF8" />
                          <stop offset="100%" stopColor="#3730A3" />
                        </linearGradient>
                      </defs>
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke={gridStroke}
                        vertical={false}
                      />
                      <XAxis
                        dataKey="dateKey"
                        interval={isExpanded ? 0 : "preserveStartEnd"}
                        angle={isExpanded && dailyChartData.length > 8 ? -25 : 0}
                        textAnchor={isExpanded && dailyChartData.length > 8 ? "end" : "middle"}
                        tick={{
                          fill: axisTickColor,
                          fontSize: 11,
                          fontFamily: "monospace",
                        }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        yAxisId="rev"
                        tickFormatter={formatCompactCurrencyAxis}
                        tick={{
                          fill: axisTickColor,
                          fontSize: 11,
                          fontFamily: "monospace",
                        }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        yAxisId="cnt"
                        orientation="right"
                        allowDecimals={false}
                        tick={{
                          fill: "#F59E0B",
                          fontSize: 11,
                          fontFamily: "monospace",
                        }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={tooltipStyle}
                        formatter={(value, name) => {
                          const num = parseTooltipNum(value);
                          if (name === "emdCount") {
                            return [`${Number.isFinite(num) ? num : 0} EMD USED`, "EMDs"];
                          }
                          return [
                            formatCurrencyAmount(
                              Number.isFinite(num) ? num : null,
                              displayCurrency,
                              locale
                            ),
                            displayCurrency,
                          ];
                        }}
                        labelFormatter={(label, payload) => {
                          const row = payload?.[0]?.payload as
                            | (typeof dailyChartData)[number]
                            | undefined;
                          if (!row) return String(label ?? "");
                          return `${label} · ${row.emdCount} EMD USED · ${row.pieces} pcs`;
                        }}
                      />
                      <Bar
                        yAxisId="rev"
                        dataKey="totalTarget"
                        name={displayCurrency}
                        fill="#4F46E5"
                        maxBarSize={isExpanded ? 42 : 34}
                        shape={(props: unknown) => (
                          <IsometricBar3DShape
                            {...(props as Bar3DProps)}
                            gradId="grad3dMgmtDaily"
                            sideColor="#312E81"
                            topColor="#A5B4FC"
                            showShadow
                          />
                        )}
                      />
                      <Line
                        yAxisId="cnt"
                        type="monotone"
                        dataKey="emdCount"
                        name="emdCount"
                        stroke="#F59E0B"
                        strokeWidth={2.5}
                        dot={{ r: 3.5, fill: "#F59E0B" }}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
            </ExpandableChartCard>
          )}

          {/* 4. Dashboard EMD Detailed Tables (Par Vol · Station / Stations · Agents · STA / Détail EMDs) */}
          <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-sm">
            <div className="px-4 py-3 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] p-0.5 rounded-xl text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setAnalyticsSubTab("BY_FLIGHT_STATION")}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                    analyticsSubTab === "BY_FLIGHT_STATION"
                      ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                      : "text-[#6E472B] dark:text-[#DECAB1]"
                  }`}
                >
                  {pick(
                    `Par Vol · Station (${dashboardAnalytics.byFlightStationRevenue.length})`,
                    `By Flight · Station (${dashboardAnalytics.byFlightStationRevenue.length})`
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setAnalyticsSubTab("BY_AGENT")}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                    analyticsSubTab === "BY_AGENT"
                      ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                      : "text-[#6E472B] dark:text-[#DECAB1]"
                  }`}
                >
                  {pick(
                    `Stations · Agents · STA (${dashboardAnalytics.byAgentStation.length})`,
                    `Stations · Agents · STA (${dashboardAnalytics.byAgentStation.length})`
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setAnalyticsSubTab("EMD_LIST")}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${
                    analyticsSubTab === "EMD_LIST"
                      ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                      : "text-[#6E472B] dark:text-[#DECAB1]"
                  }`}
                >
                  {pick(
                    `Détail EMDs (${dashboardAnalytics.filteredDetails.length})`,
                    `EMD Details (${dashboardAnalytics.filteredDetails.length})`
                  )}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1] tabular-nums mr-1">
                  {`${dashboardAnalytics.filteredDetails.length} EMD · ${formatTotalsWithTarget(
                    dashboardAnalytics.filteredDetails,
                    displayCurrency,
                    xofRates,
                    locale
                  )}`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (analyticsSubTab === "BY_FLIGHT_STATION") {
                      exportEmdFlightStationToPDF({
                        rows: dashboardAnalytics.byFlightStationRevenue,
                        scopeLabel: pick("Ancilliaries", "Ancilliaries"),
                        targetCurrency: displayCurrency,
                        language,
                      });
                    } else if (analyticsSubTab === "BY_AGENT") {
                      exportEmdAgentStatsToPDF({
                        rows: dashboardAnalytics.byAgentStation,
                        scopeLabel: pick("Ancilliaries", "Ancilliaries"),
                        targetCurrency: displayCurrency,
                        language,
                      });
                    } else {
                      exportEmdAuditListToPDF({
                        details: dashboardAnalytics.filteredDetails,
                        scopeLabel: pick("Ancilliaries", "Ancilliaries"),
                        xofRates,
                        targetCurrency: displayCurrency,
                        language,
                      });
                    }
                  }}
                  className="px-2.5 py-1 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] hover:bg-[#FAF7F2] dark:hover:bg-[#351F11] text-[#4C2812] dark:text-[#FAF7F2] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (analyticsSubTab === "BY_FLIGHT_STATION") {
                      exportEmdFlightStationToExcel({
                        rows: dashboardAnalytics.byFlightStationRevenue,
                        targetCurrency: displayCurrency,
                        language,
                      });
                    } else if (analyticsSubTab === "BY_AGENT") {
                      exportEmdAgentStatsToExcel({
                        rows: dashboardAnalytics.byAgentStation,
                        targetCurrency: displayCurrency,
                        language,
                      });
                    } else {
                      exportEmdAuditListToExcel({
                        details: dashboardAnalytics.filteredDetails,
                        xofRates,
                        targetCurrency: displayCurrency,
                        language,
                      });
                    }
                  }}
                  className="px-2.5 py-1 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] hover:bg-[#FAF7F2] dark:hover:bg-[#351F11] text-[#4C2812] dark:text-[#FAF7F2] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Excel</span>
                </button>
              </div>
            </div>

            {analyticsSubTab === "BY_FLIGHT_STATION" ? (
              <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-[#4C2812] dark:bg-[#2E180A] text-[#F7BA42] uppercase tracking-wider font-bold text-[10px]">
                    <tr>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3">{pick("Vol", "Flight")}</th>
                      <th className="py-2.5 px-3">{pick("Station Départ", "Dep. Station")}</th>
                      <th className="py-2.5 px-3 text-right">{pick("Émis Station", "Station")}</th>
                      <th className="py-2.5 px-3 text-right">{pick("Hors Station", "Foreign")}</th>
                      <th className="py-2.5 px-3 text-right">32kg</th>
                      <th className="py-2.5 px-3 text-right">23kg</th>
                      <th className="py-2.5 px-3 text-right">{pick("Monnaie Locale", "Local")}</th>
                      <th className="py-2.5 px-3 text-right">
                        {pick(`Équiv. ${displayCurrency}`, `Equiv. ${displayCurrency}`)}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70 font-mono tabular-nums">
                    {dashboardAnalytics.byFlightStationRevenue.length === 0 ? (
                      <tr>
                        <td
                          colSpan={9}
                          className="py-8 text-center text-xs font-sans text-[#6E472B] dark:text-[#DECAB1] italic"
                        >
                          {pick(
                            "Aucune donnée vol/station à afficher.",
                            "No flight/station data to display."
                          )}
                        </td>
                      </tr>
                    ) : (
                      dashboardAnalytics.byFlightStationRevenue.map((row) => (
                        <tr
                          key={row.flightId}
                          className="hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                        >
                          <td className="py-2 px-3 text-[#6E472B] dark:text-[#DECAB1]">{row.date}</td>
                          <td className="py-2 px-3 font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                            {row.flightLabel} → {row.primaryDestination}
                          </td>
                          <td className="py-2 px-3 font-bold text-indigo-700 dark:text-indigo-400">
                            {row.origin}
                          </td>
                          <td className="py-2 px-3 text-right font-bold text-emerald-700 dark:text-emerald-400">
                            {row.stationIssuedCount} / {row.totalFlightEmds}
                          </td>
                          <td className="py-2 px-3 text-right text-amber-700 dark:text-amber-400">
                            {row.transitExcludedCount}
                          </td>
                          <td className="py-2 px-3 text-right">{row.pieces32kg}</td>
                          <td className="py-2 px-3 text-right">{row.pieces23kg}</td>
                          <td className="py-2 px-3 text-right text-[#6E472B] dark:text-[#DECAB1]">
                            {formatCurrencyTotals(row.stationTotalsByCurrency, locale)}
                          </td>
                          <td className="py-2 px-3 text-right font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            {formatCurrencyAmount(
                              row.stationTotalTarget,
                              displayCurrency,
                              locale
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ) : analyticsSubTab === "BY_AGENT" ? (
              <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-[#4C2812] dark:bg-[#2E180A] text-[#F7BA42] uppercase tracking-wider font-bold text-[10px]">
                    <tr>
                      <th className="py-2.5 px-3">Station</th>
                      <th className="py-2.5 px-3">{pick("Point", "Point")}</th>
                      <th className="py-2.5 px-3">Agent</th>
                      <th className="py-2.5 px-3">N° STA</th>
                      <th className="py-2.5 px-3 text-right">EMDs</th>
                      <th className="py-2.5 px-3 text-right">32kg</th>
                      <th className="py-2.5 px-3 text-right">23kg</th>
                      <th className="py-2.5 px-3 text-right">Upg</th>
                      <th className="py-2.5 px-3">FOP</th>
                      <th className="py-2.5 px-3 text-right">{pick("Monnaie Locale", "Local")}</th>
                      <th className="py-2.5 px-3 text-right">Total {displayCurrency}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70 font-mono tabular-nums">
                    {dashboardAnalytics.byAgentStation.length === 0 ? (
                      <tr>
                        <td
                          colSpan={11}
                          className="py-8 text-center text-xs font-sans text-[#6E472B] dark:text-[#DECAB1] italic"
                        >
                          {pick(
                            "Importez les détails EMD pour afficher les statistiques par agent.",
                            "Import EMD details to view agent statistics."
                          )}
                        </td>
                      </tr>
                    ) : (
                      dashboardAnalytics.byAgentStation.map((row) => (
                        <tr
                          key={row.key}
                          className="hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                        >
                          <td className="py-2 px-3 font-bold text-[#321B0A] dark:text-[#FAF7F2]">{row.station}</td>
                          <td className="py-2 px-3 text-[#6E472B] dark:text-[#DECAB1]">
                            {row.pointCode}
                            {formatIssuingPointLabel(row.pointCode, language)
                              ? ` (${formatIssuingPointLabel(row.pointCode, language)})`
                              : ""}
                          </td>
                          <td className="py-2 px-3 font-bold text-indigo-700 dark:text-indigo-400">{row.agent}</td>
                          <td className="py-2 px-3 text-[#6E472B] dark:text-[#DECAB1]">{row.stationNumber}</td>
                          <td className="py-2 px-3 text-right font-bold">{row.emdCount}</td>
                          <td className="py-2 px-3 text-right">{row.pieces32kg}</td>
                          <td className="py-2 px-3 text-right">{row.pieces23kg}</td>
                          <td className="py-2 px-3 text-right">{row.upgradesCount}</td>
                          <td className="py-2 px-3">{row.primaryFop}</td>
                          <td className="py-2 px-3 text-right text-[#6E472B] dark:text-[#DECAB1]">
                            {formatCurrencyTotals(row.totalsByCurrency, locale)}
                          </td>
                          <td className="py-2 px-3 text-right font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            {formatCurrencyAmount(row.totalTarget, displayCurrency, locale)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-[#4C2812] dark:bg-[#2E180A] text-[#F7BA42] uppercase tracking-wider font-bold text-[10px]">
                    <tr>
                      <th className="py-2.5 px-3">EMD</th>
                      <th className="py-2.5 px-3">Station / Agent / STA</th>
                      <th className="py-2.5 px-3">{pick("Passager / PNR", "Passenger / PNR")}</th>
                      <th className="py-2.5 px-3">{pick("Parcours", "Routes")}</th>
                      <th className="py-2.5 px-3">{pick("Raison / Pièces", "Reason / Pieces")}</th>
                      <th className="py-2.5 px-3 text-right">{pick("Montant Local", "Local")}</th>
                      <th className="py-2.5 px-3 text-right">
                        {pick(`Équiv. ${displayCurrency}`, `Equiv. ${displayCurrency}`)}
                      </th>
                      <th className="py-2.5 px-3">FOP</th>
                      <th className="py-2.5 px-3">Restrictions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70 font-mono tabular-nums">
                    {dashboardAnalytics.filteredDetails.length === 0 ? (
                      <tr>
                        <td
                          colSpan={9}
                          className="py-8 text-center text-xs font-sans text-[#6E472B] dark:text-[#DECAB1] italic"
                        >
                          {pick(
                            "Aucun document EMD audité dans cette sélection.",
                            "No audited EMD document in this selection."
                          )}
                        </td>
                      </tr>
                    ) : (
                      dashboardAnalytics.filteredDetails.map((d) => {
                        const iss = getEmdIssuanceInfo(d);
                        const cls = classifyEmdBaggagePieces(d);
                        const targetVal = convertEmdDetailToCurrency(
                          d,
                          displayCurrency,
                          xofRates,
                          "totalValue"
                        );
                        const pieceTag = [
                          cls.pieces32kg > 0 ? `${cls.pieces32kg}×32kg` : "",
                          cls.pieces23kg > 0 ? `${cls.pieces23kg}×23kg` : "",
                          cls.specialBagPieces > 0 ? `${cls.specialBagPieces}×Spéc` : "",
                          cls.inFlightUpgradeCount > 0 ? `${cls.inFlightUpgradeCount}×Upg` : "",
                        ]
                          .filter(Boolean)
                          .join(" · ");

                        return (
                          <tr
                            key={d.emdNumber}
                            onClick={() => setSelectedEmdDetail(d)}
                            className="cursor-pointer hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                          >
                            <td className="py-2 px-3 font-bold text-[#4C2812] dark:text-[#F7BA42] whitespace-nowrap">
                              {d.emdNumber}
                            </td>
                            <td className="py-2 px-3 whitespace-nowrap text-[#6E472B] dark:text-[#DECAB1]">
                              <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                {iss.issuingStation || "—"}
                                {iss.issuingPointCode ? `(${iss.issuingPointCode})` : ""}
                              </span>
                              {iss.issuingAgent ? (
                                <span
                                  className="font-sans font-semibold text-[#321B0A] dark:text-[#FAF7F2]"
                                  title={iss.issuingAgent}
                                >
                                  {` · ${resolveAgentName({
                                    compositeCode: iss.issuingAgent,
                                    station: iss.issuingStation,
                                    signIn: iss.issuingAgentSignIn,
                                  })}`}
                                </span>
                              ) : (
                                ""
                              )}
                              {iss.issuingStationNumber ? (
                                <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42]">
                                  STA-{iss.issuingStationNumber}
                                </div>
                              ) : null}
                            </td>
                            <td className="py-2 px-3">
                              <div className="font-sans font-semibold text-[#321B0A] dark:text-[#FAF7F2]">
                                {d.passengerName || "—"}
                              </div>
                              {d.pnr && (
                                <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42]">
                                  {d.pnr}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-3 text-[#6E472B] dark:text-[#DECAB1]">
                              {d.coupons
                                .map((c) => formatEmdRouteCouponLabel(c.route, c.couponNumber))
                                .join(" · ") || "—"}
                            </td>
                            <td className="py-2 px-3">
                              <div>{d.reasonForIssuance || "—"}</div>
                              {pieceTag && (
                                <div className="text-[10px] text-indigo-600 dark:text-indigo-400">
                                  {pieceTag}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right text-[#6E472B] dark:text-[#DECAB1] whitespace-nowrap">
                              {formatEmdMonetaryValue(d.totalValue, locale)}
                            </td>
                            <td className="py-2 px-3 text-right font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                              {formatCurrencyAmount(targetVal, displayCurrency, locale)}
                            </td>
                            <td className="py-2 px-3 text-[#6E472B] dark:text-[#DECAB1]">
                              {d.fopEntries
                                .map((f) => formatFopMethodLabel(f.methodCode, language))
                                .join(" / ") ||
                                d.fopSummary ||
                                "—"}
                            </td>
                            <td
                              className="py-2 px-3 text-[#6E472B] dark:text-[#DECAB1] max-w-[200px] truncate"
                              title={d.endorsementsRestrictions || ""}
                            >
                              {d.endorsementsRestrictions || "—"}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Full Station Ranking Modal */}
      {isStationRankOpen && (
        <div
          onClick={() => setIsStationRankOpen(false)}
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-[#321B0A]/65 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] rounded-2xl shadow-2xl w-full max-w-4xl max-h-[82vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Award className="w-4 h-4 text-[#E89C1D]" />
                <h3 className="text-sm font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                  {pick(
                    `Classement EMD des Stations (${dashboardAnalytics.byStation.length})`,
                    `All Stations EMD Ranking (${dashboardAnalytics.byStation.length})`
                  )}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mr-1">
                  {formatCurrencyAmount(
                    totalTargetAllStations,
                    displayCurrency,
                    locale
                  )}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    exportEmdStationsRankingToPDF({
                      stations: dashboardAnalytics.byStation,
                      scopeLabel: pick("Ancilliaries", "Ancilliaries"),
                      targetCurrency: displayCurrency,
                      language,
                    })
                  }
                  className="px-2.5 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] hover:bg-[#FAF7F2] dark:hover:bg-[#351F11] text-[#321B0A] dark:text-[#FAF7F2] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportEmdStationsRankingToExcel({
                      stations: dashboardAnalytics.byStation,
                      targetCurrency: displayCurrency,
                      language,
                    })
                  }
                  className="px-2.5 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] hover:bg-[#FAF7F2] dark:hover:bg-[#351F11] text-[#321B0A] dark:text-[#FAF7F2] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsStationRankOpen(false)}
                  className="p-1.5 rounded-lg text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#E89C1D]/20 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-[#4C2812] dark:bg-[#2E180A] text-[#F7BA42] uppercase tracking-wider font-bold text-[10px]">
                  <tr>
                    <th className="py-2.5 px-3 w-10">#</th>
                    <th className="py-2.5 px-3">Station</th>
                    <th className="py-2.5 px-3 text-right">EMDs</th>
                    <th className="py-2.5 px-3 text-right">32kg</th>
                    <th className="py-2.5 px-3 text-right">23kg</th>
                    <th className="py-2.5 px-3 text-right">Upg</th>
                    <th className="py-2.5 px-3">{pick("Canaux", "Channels")}</th>
                    <th className="py-2.5 px-3 text-right">{pick("Agents", "Agents")}</th>
                    <th className="py-2.5 px-3 text-right">{pick("Monnaie Locale", "Local")}</th>
                    <th className="py-2.5 px-3 text-right">Total {displayCurrency}</th>
                    <th className="py-2.5 px-3 text-right">%</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70 font-mono tabular-nums">
                  {dashboardAnalytics.byStation.map((s, idx) => {
                    const share =
                      totalTargetAllStations > 0
                        ? ((s.totalTarget / totalTargetAllStations) * 100).toFixed(1)
                        : "0.0";
                    return (
                      <tr
                        key={s.station}
                        className="hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                      >
                        <td className="py-2 px-3 font-bold text-[#8C5214] dark:text-[#F7BA42]">
                          {idx + 1}
                        </td>
                        <td className="py-2 px-3 font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                          {s.station}
                        </td>
                        <td className="py-2 px-3 text-right font-bold">{s.emdCount}</td>
                        <td className="py-2 px-3 text-right">{s.pieces32kg}</td>
                        <td className="py-2 px-3 text-right">{s.pieces23kg}</td>
                        <td className="py-2 px-3 text-right">{s.upgradesCount}</td>
                        <td className="py-2 px-3 text-[#6E472B] dark:text-[#DECAB1]">
                          {s.pointCodes.join(", ") || "—"}
                        </td>
                        <td className="py-2 px-3 text-right text-[#6E472B] dark:text-[#DECAB1]">
                          {s.agents.length}
                        </td>
                        <td className="py-2 px-3 text-right text-[#6E472B] dark:text-[#DECAB1]">
                          {formatCurrencyTotals(s.totalsByCurrency, locale)}
                        </td>
                        <td className="py-2 px-3 text-right font-bold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          {formatCurrencyAmount(s.totalTarget, displayCurrency, locale)}
                        </td>
                        <td className="py-2 px-3 text-right text-[#6E472B] dark:text-[#DECAB1]">
                          {share}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* EMD Side Drawer */}
      {selectedEmdDetail && (() => {
        const drawerUsage = resolveEmdUsageInfo(selectedEmdDetail, ticketUsageIndex);
        return (
        <div className="fixed inset-0 z-50 bg-[#321B0A]/50 dark:bg-black/70 backdrop-blur-xs flex justify-end animate-in fade-in duration-200">
          <div className="bg-white dark:bg-[#1F1209] w-full max-w-xl h-full border-l border-[#E6D7C3] dark:border-[#4C2812] shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-right duration-300">
            {/* Drawer Header */}
            <div className="px-6 py-4 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex items-center justify-between gap-4 shrink-0">
              <div className="min-w-0 flex-1">
                <div className="flex items-center flex-wrap gap-2 text-xs font-mono text-[#6E472B] dark:text-[#DECAB1]">
                  <span className="font-bold text-[#4C2812] dark:text-[#F7BA42] inline-flex items-center gap-1.5">
                    <CreditCard className="w-4 h-4 text-[#E89C1D]" />
                    EMD {selectedEmdDetail.emdNumber}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded font-black text-[10px] uppercase ${
                      drawerUsage.isUsed
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                        : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                    }`}
                  >
                    {drawerUsage.statusCode}
                    {drawerUsage.isUsed
                      ? ` · ${pick("Comptabilisé", "Counted")}`
                      : ` · ${pick("Hors revenu", "Excluded")}`}
                  </span>
                  {selectedEmdDetail.pnr && (
                    <>
                      <span>·</span>
                      <span className="px-2 py-0.5 rounded bg-[#F7BA42] text-[#1F1209] font-black text-[11px]">
                        PNR: {selectedEmdDetail.pnr}
                      </span>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-baseline justify-between gap-3 mt-1">
                  <h3 className="text-lg font-bold text-[#321B0A] dark:text-[#FAF7F2] truncate flex items-center gap-2 min-w-0">
                    <span className="truncate">
                      {selectedEmdDetail.passengerName || pick("Dossier EMD", "EMD Dossier")}
                    </span>
                  </h3>
                  <div
                    className={`text-xs font-mono font-bold ${
                      drawerUsage.isUsed
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-amber-700 dark:text-amber-400"
                    }`}
                  >
                    {formatEmdMonetaryValue(
                      selectedEmdDetail.totalValue,
                      language === "fr" ? "fr-FR" : "en-US"
                    )}
                    {selectedEmdDetail.totalValue?.currency &&
                      selectedEmdDetail.totalValue.currency.trim().toUpperCase() !==
                        displayCurrency && (
                        <span className="ml-1 text-[10px] text-[#6E472B] dark:text-[#DECAB1]">
                          (≈{" "}
                          {formatCurrencyAmount(
                            convertEmdDetailToCurrency(
                              selectedEmdDetail,
                              displayCurrency,
                              xofRates,
                              "totalValue"
                            ),
                            displayCurrency,
                            locale
                          )}
                          )
                        </span>
                      )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedEmdDetail(null)}
                className="p-2 rounded-lg text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#E89C1D]/20 transition-colors cursor-pointer"
                title={pick("Fermer", "Close")}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs font-mono">
              {/* Key Metadata Grid */}
              <div className="grid grid-cols-2 gap-4 bg-[#FAF7F2] dark:bg-[#28170C] p-4 rounded-xl border border-[#E6D7C3] dark:border-[#4C2812]">
                <div>
                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                    {pick("Passager", "Passenger")}
                  </div>
                  <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5 text-sm">
                    {selectedEmdDetail.passengerName || "—"}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                    {pick("Code PNR", "PNR Code")}
                  </div>
                  <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5 text-sm">
                    {selectedEmdDetail.pnr || "—"}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                    {pick("Statut EMD", "EMD Status")}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <span
                      className={`px-2 py-0.5 rounded font-bold text-[11px] uppercase ${
                        drawerUsage.isUsed
                          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                          : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                      }`}
                    >
                      {drawerUsage.statusCode}
                    </span>
                    <span className="text-[10px] font-sans text-[#6E472B] dark:text-[#DECAB1]">
                      {drawerUsage.isUsed
                        ? pick("Revenu comptabilisé", "Revenue counted")
                        : pick("Non utilisé (exclu)", "Not used (excluded)")}
                    </span>
                    {selectedEmdDetail.dataSource && (
                      <span className="px-1.5 py-0.5 rounded bg-[#E6D7C3]/70 dark:bg-[#3A2212] text-[#4C2812] dark:text-[#F7BA42] text-[9.5px] font-sans font-bold">
                        {selectedEmdDetail.dataSource === "TKTDOCUMENT_DB"
                          ? "TktDocuments"
                          : selectedEmdDetail.dataSource === "MANUAL_WEMD"
                          ? pick("Import manuel", "Manual import")
                          : pick("Import + Base TktDoc", "Import + TktDoc DB")}
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                    {pick("Billet associé", "Linked Ticket")}
                  </div>
                  <div className="font-bold text-[#4C2812] dark:text-[#F7BA42] mt-0.5">
                    {drawerUsage.linkedTicketNumber || "—"}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                    {pick("Date d'utilisation (billet)", "Ticket Usage Date")}
                  </div>
                  <div className="font-bold text-emerald-700 dark:text-emerald-400 mt-0.5">
                    {drawerUsage.usageDateKey !== "N/D"
                      ? drawerUsage.usageDateKey
                      : "—"}
                    {drawerUsage.matchedFlight && (
                      <span className="ml-1.5 text-[10px] font-sans font-normal text-[#6E472B] dark:text-[#DECAB1]">
                        ({drawerUsage.matchedFlight.flightLabel})
                      </span>
                    )}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                    {pick("Date d'émission", "Date of Issue")}
                  </div>
                  <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                    {selectedEmdDetail.dateOfIssue || "—"}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                    {pick("Motif d'émission", "Reason for Issuance")}
                  </div>
                  <div className="font-bold text-[#4C2812] dark:text-[#F7BA42] mt-0.5">
                    {selectedEmdDetail.reasonForIssuance || "—"}
                  </div>
                  {selectedEmdDetail.tktDocument && (
                    <div className="text-[10px] font-sans text-[#6E472B] dark:text-[#DECAB1] mt-0.5">
                      {getEmdRfiCodeInfo(selectedEmdDetail.tktDocument.emd_rfi_code).description}
                    </div>
                  )}
                </div>

                <div>
                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                    {pick("Lieu / Bureau d'émission", "Issuing Place / Office")}
                  </div>
                  <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                    {selectedEmdDetail.issuingOffice || getEmdIssuanceInfo(selectedEmdDetail).issuingOffice || "—"}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                    {pick("Station & Émetteur", "Station & Issuer")}
                  </div>
                  <div
                    className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5"
                    title={getEmdIssuanceInfo(selectedEmdDetail).issuingAgent || ""}
                  >
                    {getEmdIssuanceInfo(selectedEmdDetail).issuingStation || "—"} (
                    {getEmdIssuanceInfo(selectedEmdDetail).issuingAgent
                      ? resolveAgentName({
                          compositeCode: getEmdIssuanceInfo(selectedEmdDetail).issuingAgent,
                          station: getEmdIssuanceInfo(selectedEmdDetail).issuingStation,
                          signIn: getEmdIssuanceInfo(selectedEmdDetail).issuingAgentSignIn,
                        })
                      : "—"}
                    )
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                    {pick("Numéro de Station (STA)", "Station Number (STA)")}
                  </div>
                  <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                    {getEmdIssuanceInfo(selectedEmdDetail).issuingStationNumber ? `STA-${getEmdIssuanceInfo(selectedEmdDetail).issuingStationNumber}` : "—"}
                  </div>
                </div>

                <div>
                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                    {pick("Point de vente", "Issuing Point")}
                  </div>
                  <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                    {formatIssuingPointLabel(getEmdIssuanceInfo(selectedEmdDetail).issuingPointCode, language)}
                  </div>
                </div>
              </div>

              {/* Financial Breakdown Section */}
              <div className="space-y-2">
                <div className="font-sans font-bold text-xs text-[#4C2812] dark:text-[#F7BA42] flex items-center gap-1.5 uppercase tracking-wider">
                  <DollarSign className="w-3.5 h-3.5" />
                  <span>{pick("Détails Financiers & Paiement", "Financial & Payment Details")}</span>
                </div>
                <div className="bg-[#FAF7F2] dark:bg-[#28170C] p-4 rounded-xl border border-[#E6D7C3] dark:border-[#4C2812] space-y-3">
                  <div className="grid grid-cols-2 gap-3 pb-3 border-b border-[#E6D7C3] dark:border-[#4C2812]">
                    <div>
                      <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase">
                        {pick("Montant de base", "Base Amount")}
                      </div>
                      <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                        {formatEmdMonetaryValue(selectedEmdDetail.baseValue, language === "fr" ? "fr-FR" : "en-US")}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase">
                        {pick("Montant total payé", "Total Paid Amount")}
                      </div>
                      <div className="font-bold text-emerald-700 dark:text-emerald-400 mt-0.5 text-sm">
                        {formatEmdMonetaryValue(selectedEmdDetail.totalValue, language === "fr" ? "fr-FR" : "en-US")}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase mb-1">
                      {pick("Moyen de paiement (FOP)", "Form of Payment (FOP)")}
                    </div>
                    {selectedEmdDetail.fopEntries && selectedEmdDetail.fopEntries.length > 0 ? (
                      <div className="space-y-1">
                        {selectedEmdDetail.fopEntries.map((fop, fIdx) => (
                          <div key={fIdx} className="p-2 bg-white dark:bg-[#1F1209] rounded-lg border border-[#E6D7C3] dark:border-[#4C2812] flex items-center justify-between">
                            <span className="font-bold text-[#4C2812] dark:text-[#F7BA42]">
                              {formatFopMethodLabel(fop.methodCode, language)} {fop.methodDetails ? `(${fop.methodDetails})` : ""}
                            </span>
                            {fop.amount && (
                              <span className="font-bold text-emerald-700 dark:text-emerald-400">
                                {fop.amount}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                        {selectedEmdDetail.fopSummary || pick("Non spécifié", "Not specified")}
                      </div>
                    )}
                  </div>

                  {selectedEmdDetail.valueCalc && (
                    <div>
                      <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase mb-1">
                        {pick("Calcul de valeur / Tarif", "Value Calculation")}
                      </div>
                      <div className="p-2.5 bg-white dark:bg-[#1F1209] rounded-lg border border-[#E6D7C3] dark:border-[#4C2812] text-[11px] font-mono break-all">
                        {selectedEmdDetail.valueCalc}
                      </div>
                    </div>
                  )}

                  {/* Tariff Grid Audit Box */}
                  {(() => {
                    const drawerAudit = auditEmdAgainstTariffGrid(
                      selectedEmdDetail,
                      tariffRuleMap,
                      xofRates,
                      displayCurrency,
                      ticketUsageIndex
                    );
                    const odLabel =
                      drawerAudit.extracted.origin && drawerAudit.extracted.destination
                        ? `${drawerAudit.extracted.origin} → ${drawerAudit.extracted.destination}`
                        : drawerAudit.extracted.routeLabel;

                    return (
                      <div className="p-3 bg-white dark:bg-[#1F1209] rounded-xl border border-[#E6D7C3] dark:border-[#4C2812] space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-sans font-bold text-[11px] text-[#4C2812] dark:text-[#F7BA42] inline-flex items-center gap-1.5">
                            <ShieldAlert className="w-3.5 h-3.5 text-[#E89C1D]" />
                            <span>{pick("Contrôle Grille Tarifaire", "Tariff Grid Check")}</span>
                          </div>
                          {drawerAudit.status === "MATCH" && (
                            <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 font-sans font-bold text-[10px]">
                              {pick("Conforme", "Match")}
                            </span>
                          )}
                          {drawerAudit.status === "UNDERPAID" && (
                            <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300 font-sans font-bold text-[10px]">
                              {pick("Sous-payé", "Underpaid")}
                            </span>
                          )}
                          {drawerAudit.status === "OVERPAID" && (
                            <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 font-sans font-bold text-[10px]">
                              {pick("Surpayé", "Overpaid")}
                            </span>
                          )}
                          {drawerAudit.status === "MISSING_RULE" && (
                            <span className="px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-300 font-sans font-bold text-[10px]">
                              {pick("Hors grille", "Not in Grid")}
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-[11px]">
                          <div>
                            <span className="text-[10px] font-sans text-[#6E472B] dark:text-[#DECAB1] block">
                              {pick("Tronçon / RFISC / Qté", "Route / RFISC / Qty")}
                            </span>
                            <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                              {odLabel} · {drawerAudit.extracted.rfisc || "—"} × {drawerAudit.extracted.quantity}
                            </span>
                          </div>
                          <div className="text-right">
                            <span className="text-[10px] font-sans text-[#6E472B] dark:text-[#DECAB1] block">
                              {pick("Attendu grille", "Grid Expected")}
                            </span>
                            <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                              {drawerAudit.expectedTotalAmount !== null && drawerAudit.expectedCurrency
                                ? `${formatCurrencyAmount(drawerAudit.expectedTotalAmount, drawerAudit.expectedCurrency, locale)} (${formatCurrencyAmount(drawerAudit.expectedUnitAmount, drawerAudit.expectedCurrency, locale)}/u)`
                                : "—"}
                            </span>
                          </div>
                        </div>

                        {drawerAudit.varianceRuleCurrency !== null && drawerAudit.expectedCurrency && (
                          <div className="flex items-center justify-between pt-1.5 border-t border-[#E6D7C3]/70 dark:border-[#4C2812]/70 text-[11px]">
                            <span className="font-sans text-[#6E472B] dark:text-[#DECAB1]">
                              {pick("Écart détecté :", "Detected variance:")}
                            </span>
                            <span
                              className={`font-black ${
                                drawerAudit.status === "UNDERPAID"
                                  ? "text-rose-600 dark:text-rose-400"
                                  : drawerAudit.status === "OVERPAID"
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "text-emerald-600 dark:text-emerald-400"
                              }`}
                            >
                              {drawerAudit.varianceRuleCurrency > 0 ? "+" : ""}
                              {formatCurrencyAmount(
                                drawerAudit.varianceRuleCurrency,
                                drawerAudit.expectedCurrency,
                                locale
                              )}
                              {drawerAudit.variancePct !== null && drawerAudit.status !== "MATCH"
                                ? ` (${drawerAudit.variancePct > 0 ? "+" : ""}${drawerAudit.variancePct}%)`
                                : ""}
                            </span>
                          </div>
                        )}

                        <div className="pt-1 flex justify-end">
                          {drawerAudit.matchedRule ? (
                            <button
                              type="button"
                              onClick={() =>
                                handleJumpToEditTariffRule(drawerAudit.matchedRule!.id)
                              }
                              className="px-2.5 py-1 rounded-lg bg-[#FDF4E3] dark:bg-[#28170C] hover:bg-[#F3E9D8] text-[#4C2812] dark:text-[#F7BA42] border border-[#E6D7C3] dark:border-[#5C351B] font-sans font-bold text-[10.5px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>{pick("Modifier ce tarif dans la grille", "Edit tariff in grid")}</span>
                            </button>
                          ) : drawerAudit.extracted.origin &&
                            drawerAudit.extracted.destination &&
                            drawerAudit.extracted.rfisc ? (
                            <button
                              type="button"
                              onClick={() =>
                                handleJumpToCreateTariffRule({
                                  origin: drawerAudit.extracted.origin,
                                  destination: drawerAudit.extracted.destination,
                                  via: drawerAudit.extracted.via,
                                  rfisc: drawerAudit.extracted.rfisc,
                                  unitAmount:
                                    drawerAudit.reverseRuleHint?.unitAmount ??
                                    drawerAudit.observedUnitAmount ??
                                    undefined,
                                  currency:
                                    drawerAudit.reverseRuleHint?.currency ??
                                    drawerAudit.observedUnitCurrency ??
                                    "XOF",
                                  notes: `Observé sur EMD ${drawerAudit.emdNumber}`,
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-sans font-bold text-[10.5px] inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>{pick("Ajouter ce tronçon à la grille", "Add route to grid")}</span>
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Coupons & Journey Segments */}
              <div className="space-y-2">
                <div className="font-sans font-bold text-xs text-[#4C2812] dark:text-[#F7BA42] flex items-center gap-1.5 uppercase tracking-wider">
                  <Plane className="w-3.5 h-3.5" />
                  <span>{pick("Segments de voyages & Coupons EMD", "Journey Segments & EMD Coupons")}</span>
                </div>
                {selectedEmdDetail.coupons && selectedEmdDetail.coupons.length > 0 ? (
                  <div className="space-y-2">
                    {selectedEmdDetail.coupons.map((c, cIdx) => (
                      <div
                        key={cIdx}
                        className="p-3 bg-[#FAF7F2] dark:bg-[#28170C] rounded-xl border border-[#E6D7C3] dark:border-[#4C2812] space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-[#4C2812] dark:text-[#F7BA42] text-xs">
                            {formatEmdRouteCouponLabel(c.route, c.couponNumber)} · {c.airline}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 font-bold text-[10px] uppercase">
                            {c.status || "USED"}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                          <div>
                            <span className="font-sans opacity-70">{pick("RFISC / Sous-code :", "RFISC / Subcode:")}</span>{" "}
                            <span className="font-bold">{c.rfisc || "—"} {c.reasonForIssuanceSubCode ? `(${c.reasonForIssuanceSubCode})` : ""}</span>
                          </div>
                          {c.inConnectionWithDocument && (
                            <div>
                              <span className="font-sans opacity-70">{pick("Billet associé :", "Associated Ticket:")}</span>{" "}
                              <span className="font-bold text-[#4C2812] dark:text-[#F7BA42]">{c.inConnectionWithDocument}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-4 bg-[#FAF7F2] dark:bg-[#28170C] rounded-xl border border-[#E6D7C3] dark:border-[#4C2812] text-center text-[#8C5214]">
                    {pick("Aucun coupon de vol détaillé dans cet EMD.", "No detailed flight coupons in this EMD.")}
                  </div>
                )}
              </div>

              {/* Endorsements & Restrictions */}
              {selectedEmdDetail.endorsementsRestrictions && (
                <div className="space-y-1">
                  <div className="font-sans font-bold text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                    {pick("Mentions & Restrictions :", "Endorsements & Restrictions:")}
                  </div>
                  <div className="p-3 bg-[#FAF7F2] dark:bg-[#28170C] rounded-xl border border-[#E6D7C3] dark:border-[#4C2812] text-[11px]">
                    {selectedEmdDetail.endorsementsRestrictions}
                  </div>
                </div>
              )}

              {/* IndexedDB TktDocuments Metadata Section */}
              {selectedEmdDetail.tktDocument && (() => {
                const td = selectedEmdDetail.tktDocument;
                const candidateFields: Array<[string, string]> = [
                  ["primary_doc_nbr", td.primary_doc_nbr],
                  ["end_doc_nbr", td.end_doc_nbr],
                  ["record_indicator", td.record_indicator],
                  ["vcr_create_date", td.vcr_create_date],
                  ["doc_issue_date", td.doc_issue_date],
                  ["transaction_date_time", td.transaction_date_time],
                  ["pnr_locator_id", td.pnr_locator_id],
                  ["crs_pnr_locator", td.crs_pnr_locator],
                  ["pnr_create_date", td.pnr_create_date],
                  ["pnr_purge_date", td.pnr_purge_date],
                  ["customer_full_name", td.customer_full_name],
                  ["passenger_type / priced", [td.passenger_type, td.priced_passenger_type].filter(Boolean).join(" / ")],
                  ["airline_accounting_code", td.airline_accounting_code],
                  ["validating_vendor", [td.validating_vendor_code, td.validating_vendor_nbr, td.vendor_name].filter(Boolean).join(" · ")],
                  ["doc_type / doc_status", [td.doc_type_code, td.doc_status_code].filter(Boolean).join(" / ")],
                  ["emd_type / consumed", [td.emd_type, td.consumed_at_issue_ind].filter(Boolean).join(" · ")],
                  ["emd_rfi_code", td.emd_rfi_code ? `${td.emd_rfi_code} — ${getEmdRfiCodeInfo(td.emd_rfi_code).description}` : "(Blank) — EMD not issued"],
                  ["rfi_code", td.rfi_code],
                  ["rfi_txt", td.rfi_txt],
                  ["ob_fee_desc_text", [td.ob_fee_pricing_code, td.ob_fee_desc_text, td.ob_fee_waiver_code].filter(Boolean).join(" · ")],
                  ["oac_city / acct / partition", [td.oac_city_code, td.oac_acct_code, td.oac_default_partition_code].filter(Boolean).join(" · ")],
                  ["oac_station_nbr / iata", [td.oac_station_nbr, td.doc_issue_aaa_iata_nbr].filter(Boolean).join(" · ")],
                  ["owning / home / aaa city", [td.owning_city_code, td.home_city_code, td.aaa_city_code].filter(Boolean).join(" · ")],
                  ["point_of_tkt_issuance / intl", [td.point_of_tkt_issuance, td.intl_doc_sale_code, td.agent_country_code].filter(Boolean).join(" · ")],
                  ["agent_sine / source_system", [td.agent_sine, td.source_system_id].filter(Boolean).join(" · ")],
                  ["tour_code / auto_price", [td.tour_code, td.auto_price_code, td.settlement_auth_code].filter(Boolean).join(" · ")],
                  ["base_fare", [td.base_fare_amt, td.base_fare_curr_code].filter(Boolean).join(" ")],
                  ["equiv_base_fare", [td.equiv_base_fare_amt, td.equiv_base_fare_curr_code].filter(Boolean).join(" ")],
                  ["total_doc_amt", [td.total_doc_amt, td.total_fare_curr_code].filter(Boolean).join(" ")],
                  ["owner_curr / base / total", [td.owner_curr_code, td.base_fare_owner_amt, td.total_doc_owner_amt].filter(Boolean).join(" · ")],
                  ["usd (base / total)", [td.base_fare_amt_usd ? `Base $${td.base_fare_amt_usd}` : "", td.total_doc_amt_usd ? `Total $${td.total_doc_amt_usd}` : ""].filter(Boolean).join(" · ")],
                  ["add_collect / other_fee", [[td.add_collect_amt, td.add_collect_curr_code].filter(Boolean).join(" "), [td.other_fee_amt, td.other_fee_curr_code].filter(Boolean).join(" ")].filter(Boolean).join(" · ")],
                  ["exchg_change / non_ref_fee", [[td.exchg_change_fee_amt, td.exchg_change_fee_curr_code].filter(Boolean).join(" "), [td.non_ref_fee_amt, td.non_ref_fee_curr_code].filter(Boolean).join(" ")].filter(Boolean).join(" · ")],
                  ["pta_svc / pta_add_funds", [[td.pta_svc_charge_amt, td.pta_svc_charge_curr_code].filter(Boolean).join(" "), [td.pta_add_funds_amt, td.pta_add_funds_curr_code, td.pta_add_funds_desc].filter(Boolean).join(" ")].filter(Boolean).join(" · ")],
                  ["ob_fee_total / usd", [[td.ob_fee_total, td.ob_fee_total_curr_code].filter(Boolean).join(" "), td.ob_fee_total_usd ? `${td.ob_fee_total_usd} USD` : ""].filter(Boolean).join(" · ")],
                  ["original_fop / exchg_fop", [td.original_fop, td.exchg_fop].filter(Boolean).join(" · ")],
                  ["original_tkt / issue", [td.original_tkt_nbr, td.original_issue_date, td.original_issue_city, td.original_iata_nbr].filter(Boolean).join(" · ")],
                  ["exchg_tkt / cpn / addl", [td.exchg_tkt_amt, td.exchg_coupon, td.addl_exchg_tkt_data].filter(Boolean).join(" · ")],
                  ["rates (conv / sell / buy / ich)", [td.curr_conver_rate, td.bank_sell_rate, td.bank_buy_rate, td.intl_clear_house_rate].filter(Boolean).join(" / ")],
                  ["fare_calc", [td.fare_calc, td.fare_calc_type].filter(Boolean).join(" · ")],
                  ["restrictions", td.restrictions],
                  [
                    "indicators (ref/comm/intl/elec/man/tax/vouch)",
                    [
                      td.refundable_ind ? `REF:${td.refundable_ind}` : "",
                      td.commissionable_ind ? `COMM:${td.commissionable_ind}` : "",
                      td.interline_ind ? `INTL:${td.interline_ind}` : "",
                      td.electronic_document_ind ? `ETKT:${td.electronic_document_ind}` : "",
                      td.manual_document_ind ? `MAN:${td.manual_document_ind}` : "",
                      td.tax_ex_ind ? `TAXEX:${td.tax_ex_ind}` : "",
                      td.voucher_refund_ind ? `VOUCH:${td.voucher_refund_ind}` : "",
                      td.data_ind ? `DATA:${td.data_ind}` : "",
                    ]
                      .filter(Boolean)
                      .join(" · "),
                  ],
                ];
                const populatedFields = candidateFields.filter(([, val]) =>
                  Boolean(val && val.trim())
                );

                return (
                  <div className="space-y-2">
                    <div className="font-sans font-bold text-xs text-[#4C2812] dark:text-[#F7BA42] flex items-center gap-1.5 uppercase tracking-wider">
                      <Database className="w-3.5 h-3.5" />
                      <span>{pick("Données TktDocuments (IndexedDB)", "TktDocuments Data (IndexedDB)")}</span>
                    </div>
                    <div className="bg-[#FAF7F2] dark:bg-[#28170C] p-4 rounded-xl border border-[#E6D7C3] dark:border-[#4C2812] grid grid-cols-2 gap-3 text-[11px]">
                      {populatedFields.map(([label, val]) => (
                        <div
                          key={label}
                          className={val.length > 36 ? "col-span-2" : ""}
                        >
                          <span className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase block">
                            {label}
                          </span>
                          <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2] break-words">
                            {val}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* WINCMD Command */}
              <div className="space-y-1">
                <div className="flex items-center justify-between font-sans font-bold text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                  <span>{pick("Requête de consultation :", "Lookup request:")}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      const cmd =
                        selectedEmdDetail.wincmd ||
                        generateEmdWincmdCommand(selectedEmdDetail.emdNumber);
                      await navigator.clipboard.writeText(cmd);
                      setFeedbackMessage({
                        type: "info",
                        text: pick("Requête copiée !", "Request copied!"),
                      });
                    }}
                    className="text-[#4C2812] dark:text-[#F7BA42] hover:underline cursor-pointer inline-flex items-center gap-1 font-semibold"
                  >
                    <Copy className="w-3 h-3" />
                    <span>{pick("Copier", "Copy")}</span>
                  </button>
                </div>
                <div className="p-3 bg-[#FAF7F2] dark:bg-[#28170C] rounded-xl border border-[#E6D7C3] dark:border-[#4C2812] select-all font-mono text-[11px] text-[#321B0A] dark:text-[#FAF7F2]">
                  {selectedEmdDetail.wincmd ||
                    generateEmdWincmdCommand(selectedEmdDetail.emdNumber)}
                </div>
              </div>
            </div>

            {/* Drawer Footer */}
            <div className="px-6 py-4 bg-[#FAF7F2] dark:bg-[#28170C] border-t border-[#E6D7C3] dark:border-[#4C2812] flex items-center justify-between shrink-0">
              <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
                EMD #{selectedEmdDetail.emdNumber}
              </div>
              <button
                type="button"
                onClick={() => setSelectedEmdDetail(null)}
                className="px-4 py-2 rounded-xl bg-[#4C2812] text-[#F7BA42] font-bold text-xs cursor-pointer hover:bg-[#321B0A] transition-colors"
              >
                {pick("Fermer", "Close")}
              </button>
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
};
