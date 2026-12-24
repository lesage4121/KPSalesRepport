/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRightLeft,
  BookOpen,
  Building2,
  Calendar,
  Check,
  Copy,
  CreditCard,
  Database,
  DollarSign,
  Eye,
  FileSpreadsheet,
  FileText,
  Landmark,
  Layers,
  Loader2,
  PieChart as PieChartIcon,
  Plane,
  Receipt,
  Search,
  Terminal,
  Ticket,
  Trash2,
  TrendingUp,
  Upload,
  X,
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
  ManifestFlight,
  ManifestParseResult,
  TicketVcrDetail,
} from "../../types";
import { StoredManifestDayRecord } from "../../utils/manifestDb";
import {
  getDcsFlightDateSortOrder,
  normalizeDcsFlightDate,
} from "../../utils/manifestParser";
import {
  convertAmountBetweenCurrencies,
  formatCurrencyAmount,
  formatEmdMonetaryValue,
  formatEmdRoute,
  getEmdStatusBadge,
  loadDisplayCurrency,
  loadXofRates,
} from "../../utils/emdAudit";
import {
  ScopedFlightRef,
  TicketRevenueRow,
  analyzeTicketsAndRevenue,
  downloadVcrWincmdAnsi,
  exportTicketFinancialReportToPDF,
  exportTicketRevenueToExcel,
  exportTicketTaxesReportToPDF,
  generateVcrWincmdText,
  normalizeTicketNumber,
  parseVcrOutputFile,
} from "../../utils/ticketRevenue";
import { useLanguage } from "../../context/LanguageContext";
import { useTheme } from "../../context/ThemeContext";
import { Bar3DProps, IsometricBar3DShape } from "../ui/Bar3DShapes";
import { dcsDateToIso, isoToDcsDate } from "../ui/DateRangePicker";
import { Donut3DChart } from "../ui/Donut3DChart";
import { ExpandableChartCard } from "../ui/ExpandableChartCard";
import { TablePagination } from "../ui/TablePagination";
import { XofRatesPopover } from "./XofRatesPopover";
const IataTaxCatalogModal = lazy(() =>
  import("./IataTaxCatalogModal").then((m) => ({
    default: m.IataTaxCatalogModal,
  }))
);
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { PageLoader } from "../ui/PageLoader";
import {
  IATA_TAXES_UPDATED_EVENT,
  hasExactCatalogTaxDefinition,
  normalizeTaxCode,
} from "../../iata_taxes";
import { useAgentDirectory } from "../../utils/agentDirectory";

interface TicketRevenueModuleProps {
  savedRecords: StoredManifestDayRecord[];
  activeManifest: ManifestParseResult | null;
  allArchiveFlights?: ManifestFlight[];
  ticketDetailsMap: Record<string, TicketVcrDetail>;
  onImportTicketDetails: (tickets: TicketVcrDetail[]) => void;
  onClearTicketDetails: () => void;
  emdDetailsMap: Record<string, EmdDocumentDetail>;
  isLoadingTicketDetails?: boolean;
}

type TicketViewMode = "LIST" | "ANALYTICS";
type DateFilterMode = "SINGLE" | "RANGE" | "ALL";
type VcrStatusFilter =
  | "ALL"
  | "HAS_VCR"
  | "NO_VCR"
  | "USED_IN_SCOPE"
  | "EXCHANGE"
  | "HAS_EMD";
type TicketPieDimension = "MIX" | "CABIN" | "CHANNEL";

export const TicketRevenueModule: React.FC<TicketRevenueModuleProps> = ({
  savedRecords,
  activeManifest,
  allArchiveFlights,
  ticketDetailsMap,
  onImportTicketDetails,
  onClearTicketDetails,
  emdDetailsMap,
  isLoadingTicketDetails = false,
}) => {
  const { locale, pick } = useLanguage();
  const { isDark } = useTheme();
  const { resolveAgentName } = useAgentDirectory();
  const langCode: "fr" | "en" = locale === "fr-FR" ? "fr" : "en";

  const [viewMode, setViewMode] = useState<TicketViewMode>("LIST");
  const [renderedViewMode, setRenderedViewMode] = useState<TicketViewMode>("LIST");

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
  const [dateFilterMode, setDateFilterMode] =
    useState<DateFilterMode>("SINGLE");
  const [selectedSingleDate, setSelectedSingleDate] =
    useState<string>("__LATEST__");
  const [rangeStartIso, setRangeStartIso] = useState<string>("");
  const [rangeEndIso, setRangeEndIso] = useState<string>("");

  const [selectedFlight, setSelectedFlight] = useState<string>("ALL");
  const [selectedOrigin, setSelectedOrigin] = useState<string>("ALL");
  const [selectedCabin, setSelectedCabin] = useState<"ALL" | "C" | "Y">("ALL");
  const [selectedChannel, setSelectedChannel] = useState<string>("ALL");
  const [vcrFilter, setVcrFilter] = useState<VcrStatusFilter>("ALL");
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [includeYrInRevenue, setIncludeYrInRevenue] = useState<boolean>(false);

  const [displayCurrency, setDisplayCurrency] = useState<string>(() =>
    loadDisplayCurrency()
  );
  const [xofRates, setXofRates] = useState<Record<string, number>>(() =>
    loadXofRates()
  );

  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);

  const [pieDimension, setPieDimension] = useState<TicketPieDimension>("MIX");
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [showTaxCatalogModal, setShowTaxCatalogModal] = useState<boolean>(false);
  const [taxCatalogInitialCode, setTaxCatalogInitialCode] = useState<string | null>(null);
  const [taxCatalogVersion, setTaxCatalogVersion] = useState<number>(0);
  const [copiedTicketNum, setCopiedTicketNum] = useState<string | null>(null);
  const [copiedCmds, setCopiedCmds] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const syncRates = () => setXofRates(loadXofRates());
    const syncCur = () => setDisplayCurrency(loadDisplayCurrency());
    const syncTaxes = () => setTaxCatalogVersion((v) => v + 1);
    window.addEventListener("kp-xof-rates-updated", syncRates);
    window.addEventListener("kp-display-currency-updated", syncCur);
    window.addEventListener(IATA_TAXES_UPDATED_EVENT, syncTaxes);
    return () => {
      window.removeEventListener("kp-xof-rates-updated", syncRates);
      window.removeEventListener("kp-display-currency-updated", syncCur);
      window.removeEventListener(IATA_TAXES_UPDATED_EVENT, syncTaxes);
    };
  }, []);

  const allFlights = useMemo<ManifestFlight[]>(() => {
    if (allArchiveFlights && allArchiveFlights.length > 0) {
      return allArchiveFlights;
    }
    const byId = new Map<string, ManifestFlight>();
    for (const rec of savedRecords) {
      for (const fl of rec.data.flights) {
        if (!byId.has(fl.id)) byId.set(fl.id, fl);
      }
    }
    if (activeManifest) {
      for (const fl of activeManifest.flights) {
        byId.set(fl.id, fl);
      }
    }
    return Array.from(byId.values());
  }, [allArchiveFlights, savedRecords, activeManifest]);

  const flightEntries = useMemo<ScopedFlightRef[]>(() => {
    return allFlights.map((flight) => {
      const dateNorm = normalizeDcsFlightDate(flight.date);
      return {
        flight,
        dateNorm,
        dateIso: dcsDateToIso(dateNorm, flight.extractedYear || "26"),
        dateSortOrder: getDcsFlightDateSortOrder(
          flight.date,
          flight.extractedYear
        ),
        flightLabel: `${flight.airline} ${flight.flightNumber}`,
      };
    });
  }, [allFlights]);

  const availableDateEntries = useMemo(() => {
    const map = new Map<string, { dcs: string; iso: string; sortOrder: number }>();
    for (const fe of flightEntries) {
      if (!fe.dateNorm) continue;
      const prev = map.get(fe.dateNorm);
      if (!prev || fe.dateSortOrder < prev.sortOrder) {
        map.set(fe.dateNorm, {
          dcs: fe.dateNorm,
          iso: fe.dateIso,
          sortOrder: fe.dateSortOrder,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.sortOrder - b.sortOrder);
  }, [flightEntries]);

  const availableDates = useMemo(
    () => availableDateEntries.map((d) => d.dcs),
    [availableDateEntries]
  );

  const minAvailableIso = availableDateEntries[0]?.iso || "";
  const maxAvailableIso =
    availableDateEntries[availableDateEntries.length - 1]?.iso || "";

  const effectiveSingleDate = useMemo(() => {
    if (availableDates.length === 0) return "ALL";
    if (selectedSingleDate === "ALL") return "ALL";
    if (selectedSingleDate === "__LATEST__") {
      return availableDates[availableDates.length - 1];
    }
    return availableDates.includes(selectedSingleDate)
      ? selectedSingleDate
      : availableDates[availableDates.length - 1];
  }, [availableDates, selectedSingleDate]);

  const effectiveRangeStartIso = rangeStartIso || minAvailableIso;
  const effectiveRangeEndIso = rangeEndIso || maxAvailableIso;

  const [orderedRangeStartIso, orderedRangeEndIso] = useMemo(() => {
    if (!effectiveRangeStartIso || !effectiveRangeEndIso) {
      return [effectiveRangeStartIso, effectiveRangeEndIso];
    }
    return effectiveRangeStartIso <= effectiveRangeEndIso
      ? [effectiveRangeStartIso, effectiveRangeEndIso]
      : [effectiveRangeEndIso, effectiveRangeStartIso];
  }, [effectiveRangeStartIso, effectiveRangeEndIso]);

  const allowedDatesSet = useMemo(() => {
    if (dateFilterMode === "SINGLE") {
      if (effectiveSingleDate === "ALL") return null;
      return new Set([effectiveSingleDate]);
    }
    if (dateFilterMode === "RANGE") {
      const set = new Set<string>();
      for (const d of availableDateEntries) {
        if (orderedRangeStartIso && d.iso < orderedRangeStartIso) continue;
        if (orderedRangeEndIso && d.iso > orderedRangeEndIso) continue;
        set.add(d.dcs);
      }
      return set;
    }
    return null;
  }, [
    dateFilterMode,
    effectiveSingleDate,
    availableDateEntries,
    orderedRangeStartIso,
    orderedRangeEndIso,
  ]);

  const scopedFlightEntries = useMemo(() => {
    return flightEntries.filter((fe) => {
      if (dateFilterMode === "SINGLE" && effectiveSingleDate !== "ALL") {
        if (fe.dateNorm !== effectiveSingleDate) return false;
      } else if (dateFilterMode === "RANGE") {
        if (
          orderedRangeStartIso &&
          fe.dateIso &&
          fe.dateIso < orderedRangeStartIso
        ) {
          return false;
        }
        if (orderedRangeEndIso && fe.dateIso && fe.dateIso > orderedRangeEndIso) {
          return false;
        }
      }
      if (selectedFlight !== "ALL" && fe.flightLabel !== selectedFlight) {
        return false;
      }
      if (selectedOrigin !== "ALL" && fe.flight.origin !== selectedOrigin) {
        return false;
      }
      return true;
    });
  }, [
    flightEntries,
    dateFilterMode,
    effectiveSingleDate,
    orderedRangeStartIso,
    orderedRangeEndIso,
    selectedFlight,
    selectedOrigin,
  ]);

  const currenciesInUse = useMemo(() => {
    const set = new Set<string>(["XOF", "EUR", "USD", "XAF"]);
    for (const v of Object.values(ticketDetailsMap) as TicketVcrDetail[]) {
      if (v.baseFare?.currency) set.add(v.baseFare.currency);
      if (v.ticketTotal?.currency) set.add(v.ticketTotal.currency);
      for (const t of v.taxes) {
        if (t.currency) set.add(t.currency);
      }
    }
    for (const e of Object.values(emdDetailsMap) as EmdDocumentDetail[]) {
      if (e.totalValue?.currency) set.add(e.totalValue.currency);
    }
    return Array.from(set).sort();
  }, [ticketDetailsMap, emdDetailsMap]);

  const analysis = useMemo(() => {
    void taxCatalogVersion;
    return analyzeTicketsAndRevenue({
      scopedFlightEntries,
      ticketDetailsMap,
      emdDetailsMap,
      targetCurrency: displayCurrency,
      rates: xofRates,
      includeYrInCompanyRevenue: includeYrInRevenue,
      language: langCode,
      filterOrigin: selectedOrigin,
      filterFlight: selectedFlight,
      allowedDatesSet,
    });
  }, [
    scopedFlightEntries,
    ticketDetailsMap,
    emdDetailsMap,
    displayCurrency,
    xofRates,
    includeYrInRevenue,
    langCode,
    selectedOrigin,
    selectedFlight,
    allowedDatesSet,
    taxCatalogVersion,
  ]);

  const observedVcrTaxCodes = useMemo(() => {
    const codes = new Set<string>();
    for (const v of Object.values(ticketDetailsMap) as TicketVcrDetail[]) {
      for (const t of v.taxes) {
        const clean = normalizeTaxCode(t.code);
        if (clean) codes.add(clean);
      }
    }
    for (const row of analysis.taxBreakdownRows) {
      const clean = normalizeTaxCode(row.code);
      if (clean) codes.add(clean);
    }
    return Array.from(codes).sort();
  }, [ticketDetailsMap, analysis.taxBreakdownRows]);

  const uncataloguedTaxesCount = useMemo(() => {
    void taxCatalogVersion;
    return observedVcrTaxCodes.filter(
      (c) => c !== "TFC" && !hasExactCatalogTaxDefinition(c)
    ).length;
  }, [observedVcrTaxCodes, taxCatalogVersion]);

  const openTaxCatalog = (focusCode: string | null = null) => {
    setTaxCatalogInitialCode(focusCode);
    setShowTaxCatalogModal(true);
  };

  const filterOptions = useMemo(() => {
    const flightsSet = new Set<string>();
    const originsSet = new Set<string>();
    for (const fe of flightEntries) {
      if (fe.flightLabel) flightsSet.add(fe.flightLabel);
      if (fe.flight.origin) originsSet.add(fe.flight.origin);
    }
    const channelsSet = new Set<string>();
    for (const r of analysis.rows) {
      if (r.channel && r.channel !== "N/D") channelsSet.add(r.channel);
    }
    return {
      flights: Array.from(flightsSet).sort(),
      origins: Array.from(originsSet).sort(),
      channels: Array.from(channelsSet).sort(),
    };
  }, [flightEntries, analysis.rows]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toUpperCase();
    return analysis.rows.filter((r) => {
      if (selectedCabin !== "ALL" && r.cabinClass !== selectedCabin) return false;
      if (selectedChannel !== "ALL" && r.channel !== selectedChannel) return false;
      if (vcrFilter === "HAS_VCR" && !r.hasVcrDetail) return false;
      if (vcrFilter === "NO_VCR" && r.hasVcrDetail) return false;
      if (vcrFilter === "USED_IN_SCOPE" && r.usedInScopeCouponsCount === 0)
        return false;
      if (vcrFilter === "EXCHANGE" && !r.isExchange) return false;
      if (vcrFilter === "HAS_EMD" && r.linkedEmdNumbers.length === 0) return false;

      if (q) {
        const resolvedAgent =
          r.issuingAgent && r.issuingAgent !== "—"
            ? resolveAgentName({
                compositeCode: r.issuingAgent,
                station: r.issuingStation !== "N/D" ? r.issuingStation : undefined,
              })
            : "";
        const hay = [
          r.ticketNumber,
          r.passengerName,
          r.pnr || "",
          r.flightLabel,
          r.routeSummary,
          r.issuingStation,
          r.issuingAgent,
          resolvedAgent,
          r.channel,
          r.statusBadge,
          ...r.linkedEmdNumbers,
          ...(r.vcr?.taxes.map((t) => t.code) || []),
        ]
          .join(" ")
          .toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    analysis.rows,
    selectedCabin,
    selectedChannel,
    vcrFilter,
    searchTerm,
  ]);

  const filteredTicketNumbers = useMemo(
    () =>
      Array.from(
        new Set(filteredRows.map((r) => normalizeTicketNumber(r.ticketNumber)).filter(Boolean))
      ).sort(),
    [filteredRows]
  );

  // Pagination slice
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, safePage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    dateFilterMode,
    effectiveSingleDate,
    orderedRangeStartIso,
    orderedRangeEndIso,
    selectedFlight,
    selectedOrigin,
    selectedCabin,
    selectedChannel,
    vcrFilter,
    searchTerm,
  ]);

  const activeSelectedRow = useMemo<TicketRevenueRow | null>(() => {
    if (!selectedTicketId) return null;
    return analysis.rows.find((r) => r.id === selectedTicketId) || null;
  }, [selectedTicketId, analysis.rows]);

  const scopeLabel = useMemo(() => {
    if (dateFilterMode === "SINGLE" && effectiveSingleDate !== "ALL") {
      return effectiveSingleDate;
    }
    if (
      dateFilterMode === "RANGE" &&
      orderedRangeStartIso &&
      orderedRangeEndIso
    ) {
      const startDcs = isoToDcsDate(orderedRangeStartIso) || orderedRangeStartIso;
      const endDcs = isoToDcsDate(orderedRangeEndIso) || orderedRangeEndIso;
      return `${startDcs} -> ${endDcs}`;
    }
    return pick("Toutes dates", "All Dates");
  }, [
    dateFilterMode,
    effectiveSingleDate,
    orderedRangeStartIso,
    orderedRangeEndIso,
    pick,
  ]);

  // Handlers
  const handleCopySingleTicket = async (tkt: string) => {
    await navigator.clipboard.writeText(tkt);
    setCopiedTicketNum(tkt);
    setTimeout(() => setCopiedTicketNum(null), 1500);
  };

  const handleDownloadVcrCmd = () => {
    if (filteredTicketNumbers.length === 0) {
      setFeedbackMessage({
        type: "error",
        text: pick(
          "Aucun numéro de billet valide dans la sélection.",
          "No valid ticket numbers in selection."
        ),
      });
      return;
    }
    const { totalCommands, filesCount } = downloadVcrWincmdAnsi(
      filteredTicketNumbers,
      scopeLabel,
      1000
    );
    setFeedbackMessage({
      type: "success",
      text: pick(
        `${totalCommands} requête(s) billets exportée(s) en ${filesCount} fichier(s) (max 1000/fichier).`,
        `${totalCommands} ticket request(s) exported across ${filesCount} file(s) (max 1000/file).`
      ),
    });
  };

  const handleCopyVcrCmd = async () => {
    const txt = generateVcrWincmdText(filteredTicketNumbers);
    if (!txt) {
      setFeedbackMessage({
        type: "error",
        text: pick("Aucun billet à copier.", "No tickets to copy."),
      });
      return;
    }
    await navigator.clipboard.writeText(txt);
    setCopiedCmds(true);
    setTimeout(() => setCopiedCmds(false), 1800);
    setFeedbackMessage({
      type: "info",
      text: pick(
        `${filteredTicketNumbers.length} requête(s) billets copiée(s).`,
        `${filteredTicketNumbers.length} ticket request(s) copied.`
      ),
    });
  };

  const handleImportVcrFiles = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const imported: TicketVcrDetail[] = [];
    let usedCouponsSum = 0;
    let exchangesSum = 0;

    try {
      for (let i = 0; i < files.length; i++) {
        const text = await files[i].text();
        const res = parseVcrOutputFile(text);
        imported.push(...res.tickets);
        usedCouponsSum += res.usedCouponsCount;
        exchangesSum += res.exchangesCount;
      }

      if (imported.length === 0) {
        setFeedbackMessage({
          type: "error",
          text: pick(
            "Aucun billet valide détecté dans le fichier.",
            "No valid ticket records detected in file."
          ),
        });
      } else {
        onImportTicketDetails(imported);
        setFeedbackMessage({
          type: "success",
          text: pick(
            `${imported.length} billet(s) importé(s) (${usedCouponsSum} coupons USED · ${exchangesSum} échange(s)).`,
            `${imported.length} ticket(s) imported (${usedCouponsSum} USED coupons · ${exchangesSum} exchange(s)).`
          ),
        });
      }
    } catch {
      setFeedbackMessage({
        type: "error",
        text: pick(
          "Erreur lors de la lecture du fichier billets.",
          "Error reading ticket file."
        ),
      });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleResetFilters = () => {
    setSelectedFlight("ALL");
    setSelectedOrigin("ALL");
    setSelectedCabin("ALL");
    setSelectedChannel("ALL");
    setVcrFilter("ALL");
    setSearchTerm("");
  };

  const vcrStoredCount = Object.keys(ticketDetailsMap).length;
  const manualVcrStoredCount = useMemo(
    () =>
      (Object.values(ticketDetailsMap) as TicketVcrDetail[]).filter(
        (v) => v.dataSource !== "TKTDOCUMENT_DB"
      ).length,
    [ticketDetailsMap]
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

  const hasActiveFilters =
    selectedFlight !== "ALL" ||
    selectedOrigin !== "ALL" ||
    selectedCabin !== "ALL" ||
    selectedChannel !== "ALL" ||
    vcrFilter !== "ALL" ||
    searchTerm !== "";

  return (
    <div className="space-y-5">
      {/* Top Action & Filter Toolbar */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          {/* Sub-menu Tabs */}
          <div className="inline-flex bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] p-1 rounded-xl shrink-0 self-start">
            <button
              type="button"
              onClick={() => setViewMode("LIST")}
              className={`px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-2 ${
                viewMode === "LIST"
                  ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                  : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#4C2812]"
              }`}
            >
              {isViewTransitioning && viewMode === "LIST" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Ticket className="w-3.5 h-3.5" />
              )}
              <span>{pick("Liste des Billets", "Ticket List")}</span>
            </button>

            <button
              type="button"
              onClick={() => setViewMode("ANALYTICS")}
              className={`px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-2 ${
                viewMode === "ANALYTICS"
                  ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                  : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#4C2812]"
              }`}
            >
              {isViewTransitioning && viewMode === "ANALYTICS" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <TrendingUp className="w-3.5 h-3.5" />
              )}
              <span>
                {pick("Analyse Financière & Taxes", "Financial & Tax Study")}
              </span>
            </button>
          </div>

          {/* Right Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <XofRatesPopover currenciesInUse={currenciesInUse} theme="warm" />

            <button
              type="button"
              onClick={() => openTaxCatalog(null)}
              className="px-3.5 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#E89C1D]/15 text-[#4C2812] dark:text-[#F7BA42] font-bold text-xs inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer"
              title={pick(
                "Consulter, éditer ou ajouter des taxes et leurs explications",
                "View, edit or add IATA tax explanations"
              )}
            >
              <BookOpen className="w-3.5 h-3.5 text-[#E89C1D]" />
              <span>{pick("Liste des Taxes", "Tax Directory")}</span>
              {uncataloguedTaxesCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500 text-[#1F1209] text-[10px] font-black leading-none">
                  +{uncataloguedTaxesCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownloadVcrCmd}
              disabled={filteredTicketNumbers.length === 0}
              className="px-3.5 py-2 rounded-xl bg-[#4C2812] hover:bg-[#321B0A] dark:bg-[#E89C1D] dark:hover:bg-[#d98e14] text-[#F7BA42] dark:text-[#1F1209] font-bold text-xs inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:opacity-45"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>{pick("Exporter requêtes", "Export requests")} ({filteredTicketNumbers.length})</span>
            </button>

            <button
              type="button"
              onClick={handleCopyVcrCmd}
              disabled={filteredTicketNumbers.length === 0}
              className="px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[#4C2812] dark:text-[#F7BA42] font-semibold text-xs inline-flex items-center gap-1.5 hover:bg-[#E89C1D]/15 transition cursor-pointer disabled:opacity-45"
            >
              {copiedCmds ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{pick("Copier", "Copy")}</span>
            </button>

            <label className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer transition">
              <Upload className="w-3.5 h-3.5" />
              <span>
                {pick("Importer billets (.txt)", "Import tickets (.txt)")}
              </span>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".txt,.log,.dat,.out"
                onChange={handleImportVcrFiles}
                className="hidden"
              />
            </label>

            {analysis.totalTickets > 0 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    exportTicketFinancialReportToPDF({
                      analysis,
                      scopeLabel,
                      currency: displayCurrency,
                      language: langCode,
                    })
                  }
                  className="px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#E89C1D]/15 text-[#4C2812] dark:text-[#F7BA42] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-[#E89C1D]" />
                  <span>{pick("Rapport Financier PDF", "Financial Report PDF")}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportTicketTaxesReportToPDF({
                      taxRows: analysis.taxBreakdownRows,
                      scopeLabel,
                      currency: displayCurrency,
                      language: langCode,
                    })
                  }
                  className="px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] hover:bg-[#FAF7F2] text-[#4C2812] dark:text-[#FAF7F2] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Receipt className="w-3.5 h-3.5 text-rose-600" />
                  <span>{pick("Taxes PDF", "Taxes PDF")}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportTicketRevenueToExcel({
                      analysis,
                      currency: displayCurrency,
                      language: langCode,
                    })
                  }
                  className="px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] hover:bg-[#FAF7F2] text-[#4C2812] dark:text-[#FAF7F2] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Excel</span>
                </button>
              </>
            )}

            {manualVcrStoredCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  onClearTicketDetails();
                  setFeedbackMessage({
                    type: "info",
                    text: pick("Détails billets effacés.", "Ticket records cleared."),
                  });
                }}
                title={pick("Effacer les détails billets importés", "Clear stored ticket details")}
                className="p-2 rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Date Scope & Filters */}
        <div className="pt-3 border-t border-[#E6D7C3]/70 dark:border-[#4C2812] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-bold text-[#6E472B] dark:text-[#DECAB1] inline-flex items-center gap-1">
                <Calendar className="w-3.5 h-3.5 text-[#E89C1D]" />
                {pick("Période :", "Period:")}
              </span>
              <div className="inline-flex bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] p-0.5 rounded-lg text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setDateFilterMode("SINGLE")}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                    dateFilterMode === "SINGLE"
                      ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                      : "text-[#6E472B] dark:text-[#DECAB1]"
                  }`}
                >
                  {pick("Date Unique", "Single Date")}
                </button>
                <button
                  type="button"
                  onClick={() => setDateFilterMode("RANGE")}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                    dateFilterMode === "RANGE"
                      ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                      : "text-[#6E472B] dark:text-[#DECAB1]"
                  }`}
                >
                  {pick("Intervalle", "Date Range")}
                </button>
                <button
                  type="button"
                  onClick={() => setDateFilterMode("ALL")}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                    dateFilterMode === "ALL"
                      ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                      : "text-[#6E472B] dark:text-[#DECAB1]"
                  }`}
                >
                  {pick("Toutes dates", "All Dates")}
                </button>
              </div>

              {dateFilterMode === "SINGLE" && (
                <select
                  value={effectiveSingleDate}
                  onChange={(e) => setSelectedSingleDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-mono font-bold text-[#321B0A] dark:text-[#FAF7F2]"
                >
                  <option value="ALL">{pick("Toutes dates", "All Dates")}</option>
                  {availableDates.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              )}

              {dateFilterMode === "RANGE" && (
                <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C]">
                    <span className="font-sans text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                      {pick("Du", "From")}
                    </span>
                    <input
                      type="date"
                      value={effectiveRangeStartIso}
                      min={minAvailableIso || undefined}
                      max={maxAvailableIso || undefined}
                      onChange={(e) => setRangeStartIso(e.target.value)}
                      className="bg-transparent font-bold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none cursor-pointer"
                    />
                  </label>
                  <span className="text-[#8C5214]">→</span>
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C]">
                    <span className="font-sans text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                      {pick("Au", "To")}
                    </span>
                    <input
                      type="date"
                      value={effectiveRangeEndIso}
                      min={minAvailableIso || undefined}
                      max={maxAvailableIso || undefined}
                      onChange={(e) => setRangeEndIso(e.target.value)}
                      className="bg-transparent font-bold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none cursor-pointer"
                    />
                  </label>
                </div>
              )}
            </div>

            {/* YR Toggle + VCR Coverage Counter */}
            <div className="flex flex-wrap items-center gap-3 text-[11px]">
              <label className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] cursor-pointer font-semibold text-[#321B0A] dark:text-[#FAF7F2]">
                <input
                  type="checkbox"
                  checked={includeYrInRevenue}
                  onChange={(e) => setIncludeYrInRevenue(e.target.checked)}
                  className="accent-[#E89C1D] cursor-pointer"
                />
                <span>
                  {pick("Inclure YR dans Revenu Compagnie", "Include YR in Company Revenue")}
                </span>
              </label>

              <span className="font-mono text-[#6E472B] dark:text-[#DECAB1] inline-flex items-center gap-1.5">
                {pick("Détails / TktDoc :", "Details / TktDoc:")}{" "}
                {isLoadingTicketDetails ? (
                  <span className="inline-flex items-center gap-1 text-[#8C5214] dark:text-[#F7BA42] font-sans font-semibold">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>{pick("Chargement...", "Loading...")}</span>
                  </span>
                ) : (
                  <>
                    <strong className="text-emerald-700 dark:text-emerald-400">
                      {analysis.vcrLoadedCount}/{analysis.totalTickets}
                    </strong>{" "}
                    <span>({vcrStoredCount} {pick("en base", "stored")})</span>
                  </>
                )}
              </span>
            </div>
          </div>

          {/* Multi-criteria Filters Row */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedFlight}
              onChange={(e) => setSelectedFlight(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2]"
            >
              <option value="ALL">
                {pick(
                  `Tous Vols (${filterOptions.flights.length})`,
                  `All Flights (${filterOptions.flights.length})`
                )}
              </option>
              {filterOptions.flights.map((fl) => (
                <option key={fl} value={fl}>
                  {fl}
                </option>
              ))}
            </select>

            <select
              value={selectedOrigin}
              onChange={(e) => setSelectedOrigin(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2]"
            >
              <option value="ALL">
                {pick("Station / Départ : Toutes", "Station / Origin: All")}
              </option>
              {filterOptions.origins.map((st) => (
                <option key={st} value={st}>
                  {pick("Départ :", "Origin:")} {st}
                </option>
              ))}
            </select>

            <select
              value={selectedCabin}
              onChange={(e) =>
                setSelectedCabin(e.target.value as "ALL" | "C" | "Y")
              }
              className="px-2.5 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2]"
            >
              <option value="ALL">{pick("Cabine : Toutes", "Cabin: All")}</option>
              <option value="C">Business (C/J/D)</option>
              <option value="Y">{pick("Économique (Y)", "Economy (Y)")}</option>
            </select>

            <select
              value={selectedChannel}
              onChange={(e) => setSelectedChannel(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2]"
            >
              <option value="ALL">
                {pick("Canal : Tous", "Channel: All")}
              </option>
              {filterOptions.channels.map((ch) => (
                <option key={ch} value={ch}>
                  {ch}
                </option>
              ))}
            </select>

            <select
              value={vcrFilter}
              onChange={(e) =>
                setVcrFilter(e.target.value as VcrStatusFilter)
              }
              className="px-2.5 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2]"
            >
              <option value="ALL">
                {pick("Audit billets : Tous", "Ticket Audit: All")}
              </option>
              <option value="HAS_VCR">
                {pick("Détails / TktDoc chargés", "Details / TktDoc Loaded")}
              </option>
              <option value="NO_VCR">
                {pick("Manifeste seul (sans détail)", "Manifest Only (No Detail)")}
              </option>
              <option value="USED_IN_SCOPE">
                {pick("Coupons USED Période", "USED Coupons in Scope")}
              </option>
              <option value="EXCHANGE">
                {pick("Billets Échangés (EXCH)", "Exchanged Tickets")}
              </option>
              <option value="HAS_EMD">
                {pick("Avec EMD Lié", "With Linked EMD")}
              </option>
            </select>

            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-[#8C5214] absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={pick(
                  "N° Billet, Passager, PNR, Agent, Taxe...",
                  "Ticket No., Passenger, PNR, Agent, Tax..."
                )}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
              />
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-semibold cursor-pointer"
              >
                {pick("Réinitialiser", "Reset")}
              </button>
            )}
          </div>
        </div>

        {feedbackMessage && (
          <div
            className={`px-3.5 py-2.5 rounded-xl text-xs font-medium flex items-center justify-between gap-2 ${
              feedbackMessage.type === "error"
                ? "bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 border border-rose-200 dark:border-rose-800"
                : feedbackMessage.type === "success"
                ? "bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800"
                : "bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-800"
            }`}
          >
            <span>{feedbackMessage.text}</span>
            <button
              type="button"
              onClick={() => setFeedbackMessage(null)}
              className="p-0.5 hover:opacity-75 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* 5-Card Financial KPI Strip (Always visible in List & Analytics) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Revenu Compagnie Estimé", "Est. Airline Revenue")}</span>
            <DollarSign className="w-4 h-4 text-[#E89C1D]" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2]">
            {formatCurrencyAmount(analysis.totalAirlineRevenue, displayCurrency, locale)}
          </div>
          <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 font-bold">
            {pick("Marge nette vs taxes:", "Net share vs taxes:")}{" "}
            {analysis.netAirlineMarginPct}%
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Tarif Base Proratisé", "Prorated Base Fare")}</span>
            <Ticket className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {formatCurrencyAmount(analysis.earnedBaseRevenue, displayCurrency, locale)}
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {analysis.totalUsedSegmentsInScope} seg USED ·{" "}
            {formatCurrencyAmount(analysis.avgYieldPerSegment, displayCurrency, locale)}/seg
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Taxe YQ (Compagnie)", "Carrier YQ (Company)")}</span>
            <Landmark className="w-4 h-4 text-[#E89C1D]" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-[#8C5214] dark:text-[#F7BA42]">
            {formatCurrencyAmount(analysis.earnedYqRevenue, displayCurrency, locale)}
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            YR: {formatCurrencyAmount(analysis.earnedYrRevenue, displayCurrency, locale)}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("EMDs Liés (USED)", "Linked EMDs (USED)")}</span>
            <CreditCard className="w-4 h-4 text-sky-600" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-sky-700 dark:text-sky-400">
            {formatCurrencyAmount(analysis.earnedEmdRevenue, displayCurrency, locale)}
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {analysis.linkedUsedEmdsCount} {pick("EMD utilisés", "USED EMDs")}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Taxes Tiers à Reverser", "Payable 3rd-Party Taxes")}</span>
            <Receipt className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold font-mono tabular-nums text-rose-600 dark:text-rose-400">
            {formatCurrencyAmount(analysis.payableTaxesProrated, displayCurrency, locale)}
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {analysis.totalTickets} {pick("billets", "tickets")} ·{" "}
            {analysis.exchangesCount} EXCH
          </div>
        </div>
      </div>

      {allFlights.length === 0 && vcrStoredCount === 0 ? (
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-10 text-center space-y-2">
          <Ticket className="w-9 h-9 text-[#E89C1D] mx-auto" />
          <div className="text-sm font-bold text-[#321B0A] dark:text-[#FAF7F2]">
            {pick(
              "Aucun manifeste ni fichier de billets chargé.",
              "No manifest or ticket file loaded."
            )}
          </div>
        </div>
      ) : isViewTransitioning ? (
        <PageLoader
          variant="compact"
          label={pick("Chargement de la vue Billets...", "Loading Tickets view...")}
        />
      ) : renderedViewMode === "LIST" ? (
        /* Paginated Ticket & Revenue Table */
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-xs">
          {filteredRows.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
              {pick(
                "Aucun billet ne correspond aux critères sélectionnés.",
                "No tickets match the selected criteria."
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#4C2812] dark:bg-[#2E180A] text-[#F7BA42] border-b border-[#321B0A] dark:border-[#5C351B] text-[11px] font-semibold uppercase tracking-wider">
                    <th className="py-3 pl-5 pr-3">
                      {pick("N° Billet", "Ticket No.")}
                    </th>
                    <th className="py-3 px-3">
                      {pick("Passager / PNR", "Passenger / PNR")}
                    </th>
                    <th className="py-3 px-3">
                      {pick("Émission / Date", "Issuance / Date")}
                    </th>
                    <th className="py-3 px-3 text-right">
                      {pick("Base Proratisée", "Prorated Base")}
                    </th>
                    <th className="py-3 px-3 text-right">YQ (ASKY)</th>
                    <th className="py-3 px-3 text-right">EMD (USED)</th>
                    <th className="py-3 px-3 text-right">
                      {pick("Revenu Compagnie", "Airline Rev.")}
                    </th>
                    <th className="py-3 px-3 text-right">
                      {pick("Taxes Tiers", "3rd-Party Tax")}
                    </th>
                    <th className="py-3 pr-5 pl-3 text-right">
                      {pick("Détails", "Details")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70 font-mono">
                  {paginatedRows.map((r, rIdx) => {
                    const rowBg =
                      rIdx % 2 === 0
                        ? "bg-white dark:bg-[#1F1209] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                        : "bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]";

                    return (
                      <tr
                        key={r.id}
                        onClick={() => setSelectedTicketId(r.id)}
                        className={`cursor-pointer transition-colors ${rowBg}`}
                      >
                        <td className="py-3 pl-5 pr-3 font-bold whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[#4C2812] dark:text-[#F7BA42]">
                              {r.ticketNumber}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCopySingleTicket(r.ticketNumber);
                              }}
                              className="p-1 rounded hover:bg-[#E89C1D]/20 text-[#6E472B] dark:text-[#DECAB1] cursor-pointer"
                              title={pick("Copier N° billet", "Copy ticket number")}
                            >
                              {copiedTicketNum === r.ticketNumber ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                          <div className="flex flex-wrap items-center gap-1 mt-1 font-sans">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                                r.usedInScopeCouponsCount > 0 ||
                                r.statusBadge.startsWith("USED")
                                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
                                  : "bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300"
                              }`}
                            >
                              {r.statusBadge}
                            </span>
                            {r.hasVcrDetail ? (
                              r.vcr?.dataSource === "TKTDOCUMENT_DB" ? (
                                <span
                                  title={pick(
                                    "Détails chargés par défaut depuis TktDocuments (IndexedDB)",
                                    "Details loaded by default from TktDocuments (IndexedDB)"
                                  )}
                                  className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300 text-[9px] font-black"
                                >
                                  TktDoc
                                </span>
                              ) : (
                                <span
                                  title={
                                    r.vcr?.dataSource === "MANUAL_VCR+TKTDOCUMENT"
                                      ? pick(
                                          "Import manuel enrichi par TktDocuments",
                                          "Manual import enriched by TktDocuments"
                                        )
                                      : undefined
                                  }
                                  className="px-1.5 py-0.5 rounded bg-[#4C2812] text-[#F7BA42] text-[9px] font-black"
                                >
                                  {r.vcr?.dataSource === "MANUAL_VCR+TKTDOCUMENT"
                                    ? pick("Détail+", "Detail+")
                                    : pick("Détail", "Detail")}
                                </span>
                              )
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-[#F3E9D8] dark:bg-[#3A2212] text-[#6E472B] dark:text-[#DECAB1] text-[9px] font-bold">
                                MANIFEST
                              </span>
                            )}
                            {r.isExchange && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300 text-[9px] font-black">
                                EXCH
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-3 font-sans">
                          <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                            {r.passengerName}
                          </div>
                          <div className="font-mono text-[11px] text-[#6E472B] dark:text-[#DECAB1] flex flex-wrap items-center gap-1.5">
                            {r.pnr && (
                              <span className="font-black text-[#8C5214] dark:text-[#F7BA42]">
                                {r.pnr}
                              </span>
                            )}
                            <span>
                              · {r.cabinClass} ({r.bookingClass})
                            </span>
                            {r.channel !== "N/D" && (
                              <span className="text-[10px] opacity-80">
                                · {r.channel}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                            {r.dateOfIssue !== "—" ? r.dateOfIssue : r.primaryFlightDate}
                          </div>
                          {r.hasVcrDetail ? (
                            <div
                              className="text-[10px] text-[#6E472B] dark:text-[#DECAB1]"
                              title={r.issuingAgent}
                            >
                              {r.issuingStation} (
                              {r.issuingAgent && r.issuingAgent !== "—"
                                ? resolveAgentName({
                                    compositeCode: r.issuingAgent,
                                    station: r.issuingStation !== "N/D" ? r.issuingStation : undefined,
                                  })
                                : "—"}
                              )
                            </div>
                          ) : (
                            <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42]">
                              {pick("Manifeste DCS", "DCS Manifest")}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                          {r.hasVcrDetail ? (
                            <div>
                              <div>
                                {formatCurrencyAmount(
                                  r.earnedBaseInScope,
                                  displayCurrency,
                                  locale
                                )}
                              </div>
                              <div className="text-[9px] font-sans font-semibold mt-0.5">
                                {r.prorationMethod === "FARE_CALC_IATA" ? (
                                  <span className="text-emerald-700 dark:text-emerald-400">
                                    IATA FARE CALC
                                  </span>
                                ) : (
                                  <span className="text-[#6E472B] dark:text-[#DECAB1] opacity-75">
                                    {pick("Prorata", "Prorated")} /{r.totalCoupons}
                                  </span>
                                )}
                              </div>
                            </div>
                          ) : (
                            "—"
                          )}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums font-bold text-[#8C5214] dark:text-[#F7BA42]">
                          {r.hasVcrDetail
                            ? formatCurrencyAmount(
                                r.earnedYqInScope,
                                displayCurrency,
                                locale
                              )
                            : "—"}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums font-bold text-sky-700 dark:text-sky-400">
                          {r.emdUsedRevenue > 0
                            ? formatCurrencyAmount(
                                r.emdUsedRevenue,
                                displayCurrency,
                                locale
                              )
                            : r.linkedEmdNumbers.length > 0
                            ? `${r.linkedEmdNumbers.length} EMD`
                            : "—"}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums font-extrabold text-emerald-700 dark:text-emerald-400">
                          {r.hasVcrDetail || r.emdUsedRevenue > 0
                            ? formatCurrencyAmount(
                                r.totalAirlineRevenueInScope,
                                displayCurrency,
                                locale
                              )
                            : "—"}
                        </td>

                        <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums font-bold text-rose-600 dark:text-rose-400">
                          {r.hasVcrDetail
                            ? formatCurrencyAmount(
                                r.payableTaxesInScope,
                                displayCurrency,
                                locale
                              )
                            : "—"}
                        </td>

                        <td className="py-3 pr-5 pl-3 text-right font-sans">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedTicketId(r.id);
                            }}
                            className="text-xs font-semibold text-[#4C2812] dark:text-[#F7BA42] hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{pick("Ouvrir", "View")}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {filteredRows.length > 0 && (
            <TablePagination
              currentPage={safePage}
              totalItems={filteredRows.length}
              pageSize={pageSize}
              onPageChange={setCurrentPage}
              onPageSizeChange={setPageSize}
              itemLabel={pick("billets", "tickets")}
            />
          )}
        </div>
      ) : (
        /* Financial Study & Taxes Report View */
        <div className="space-y-6">
          {/* Executive Financial Metrics Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-3.5">
              <div className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                {pick("Utilisation des Coupons", "Coupon Utilization")}
              </div>
              <div className="text-lg font-extrabold font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                {analysis.couponUtilizationPct}%{" "}
                <span className="text-xs font-normal text-[#8C5214]">
                  ({analysis.totalUsedSegmentsInScope}/{analysis.totalSegmentsAllTickets})
                </span>
              </div>
            </div>

            <div className="bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-3.5">
              <div className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                {pick("Revenu Moyen / Billet", "Avg Revenue / Ticket")}
              </div>
              <div className="text-lg font-extrabold font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                {formatCurrencyAmount(
                  analysis.avgRevenuePerTicket,
                  displayCurrency,
                  locale
                )}
              </div>
            </div>

            <div className="bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-3.5">
              <div className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                {pick("Yield Moyen / Segment", "Avg Yield / Segment")}
              </div>
              <div className="text-lg font-extrabold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                {formatCurrencyAmount(
                  analysis.avgYieldPerSegment,
                  displayCurrency,
                  locale
                )}
              </div>
            </div>

            <div className="bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-3.5">
              <div className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                {pick("Volume Brut Billets + EMD", "Gross Ticket + EMD Flow")}
              </div>
              <div className="text-lg font-extrabold font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                {formatCurrencyAmount(
                  analysis.grossCollectedVolume,
                  displayCurrency,
                  locale
                )}
              </div>
            </div>
          </div>

          {/* Charts Row 1 */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <ExpandableChartCard
              variant="asky"
              icon={<Plane className="w-4 h-4 text-[#E89C1D]" />}
              title={pick(
                `Revenu Compagnie par Vol (${displayCurrency})`,
                `Airline Revenue by Flight (${displayCurrency})`
              )}
              subtitle={`${analysis.flightBreakdown.length} ${pick("vols", "flights")}`}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
            >
              {(isExpanded) => {
                const data = isExpanded
                  ? analysis.flightBreakdown
                  : analysis.flightBreakdown.slice(0, 12);
                if (data.length === 0) {
                  return (
                    <div className="h-72 flex items-center justify-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
                      {pick(
                        "Importez les fichiers billets pour afficher le revenu par vol.",
                        "Import ticket files to display revenue by flight."
                      )}
                    </div>
                  );
                }
                return (
                  <div className={isExpanded ? "h-full w-full" : "h-72 w-full"}>
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={data}
                        margin={{ top: 16, right: 16, left: 6, bottom: 20 }}
                      >
                        <defs>
                          <linearGradient id="tktFlBase" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#34D399" />
                            <stop offset="100%" stopColor="#059669" />
                          </linearGradient>
                          <linearGradient id="tktFlYq" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#FBBF24" />
                            <stop offset="100%" stopColor="#D97706" />
                          </linearGradient>
                          <linearGradient id="tktFlEmd" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#38BDF8" />
                            <stop offset="100%" stopColor="#0284C7" />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                        <XAxis
                          dataKey="flight"
                          interval={0}
                          angle={-25}
                          textAnchor="end"
                          tick={{ fill: axisTickColor, fontSize: 10, fontFamily: "monospace", fontWeight: 700 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fill: axisTickColor, fontSize: 10.5, fontFamily: "monospace" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Legend wrapperStyle={{ fontSize: "10.5px" }} />
                        <Bar
                          dataKey="baseRevenue"
                          stackId="rev"
                          name={pick("Base Proratisée", "Prorated Base")}
                          fill="#10B981"
                          maxBarSize={30}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="tktFlBase"
                              sideColor="#065F46"
                              topColor="#6EE7B7"
                              showShadow
                            />
                          )}
                        />
                        <Bar
                          dataKey="yqRevenue"
                          stackId="rev"
                          name="YQ (ASKY)"
                          fill="#F59E0B"
                          maxBarSize={30}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="tktFlYq"
                              sideColor="#92400E"
                              topColor="#FCD34D"
                            />
                          )}
                        />
                        <Bar
                          dataKey="emdRevenue"
                          stackId="rev"
                          name="EMD (USED)"
                          fill="#0EA5E9"
                          maxBarSize={30}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="tktFlEmd"
                              sideColor="#0369A1"
                              topColor="#7DD3FC"
                            />
                          )}
                        />
                        <Line
                          type="monotone"
                          dataKey="payableTaxes"
                          name={pick("Taxes Tiers à Payer", "Payable Taxes")}
                          stroke="#E11D48"
                          strokeWidth={2.2}
                          dot={{ r: 3, fill: "#E11D48" }}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                );
              }}
            </ExpandableChartCard>

            <ExpandableChartCard
              variant="asky"
              icon={<Building2 className="w-4 h-4 text-[#E89C1D]" />}
              title={pick(
                `Revenu par Station Émettrice (${displayCurrency})`,
                `Revenue by Issuing Station (${displayCurrency})`
              )}
              subtitle={`${analysis.stationBreakdown.length} stations`}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
            >
              {(isExpanded) => {
                const data = isExpanded
                  ? analysis.stationBreakdown
                  : analysis.stationBreakdown.slice(0, 12);
                if (data.length === 0) {
                  return (
                    <div className="h-72 flex items-center justify-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
                      {pick("Aucune donnée.", "No data.")}
                    </div>
                  );
                }
                return (
                  <div className={isExpanded ? "h-full w-full" : "h-72 w-full"}>
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={data}
                        margin={{ top: 16, right: 16, left: 6, bottom: 16 }}
                      >
                        <defs>
                          <linearGradient id="tktStBase" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#34D399" />
                            <stop offset="100%" stopColor="#059669" />
                          </linearGradient>
                          <linearGradient id="tktStYq" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#FBBF24" />
                            <stop offset="100%" stopColor="#D97706" />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                        <XAxis
                          dataKey="station"
                          interval={0}
                          tick={{ fill: axisTickColor, fontSize: 10.5, fontFamily: "monospace", fontWeight: 700 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fill: axisTickColor, fontSize: 10.5, fontFamily: "monospace" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Legend wrapperStyle={{ fontSize: "10.5px" }} />
                        <Bar
                          dataKey="baseRevenue"
                          stackId="st"
                          name={pick("Base Proratisée", "Prorated Base")}
                          fill="#10B981"
                          maxBarSize={32}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="tktStBase"
                              sideColor="#065F46"
                              topColor="#6EE7B7"
                              showShadow
                            />
                          )}
                        />
                        <Bar
                          dataKey="yqRevenue"
                          stackId="st"
                          name="YQ (ASKY)"
                          fill="#F59E0B"
                          maxBarSize={32}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="tktStYq"
                              sideColor="#92400E"
                              topColor="#FCD34D"
                            />
                          )}
                        />
                        <Line
                          type="monotone"
                          dataKey="totalAirlineRevenue"
                          name={pick("Total Compagnie", "Total Airline Rev.")}
                          stroke="#4F46E5"
                          strokeWidth={2.5}
                          dot={{ r: 3.5, fill: "#4F46E5" }}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                );
              }}
            </ExpandableChartCard>
          </div>

          {/* Charts Row 2 */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <ExpandableChartCard
              variant="asky"
              icon={<PieChartIcon className="w-4 h-4 text-[#E89C1D]" />}
              title={pick(
                "Structure des Revenus, Cabines & Canaux",
                "Revenue Mix, Cabins & Channels"
              )}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
              headerRight={
                <div className="inline-flex bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] p-0.5 rounded-lg text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setPieDimension("MIX")}
                    className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                      pieDimension === "MIX"
                        ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                        : "text-[#6E472B] dark:text-[#DECAB1]"
                    }`}
                  >
                    {pick("Mix Revenu", "Rev. Mix")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPieDimension("CABIN")}
                    className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                      pieDimension === "CABIN"
                        ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                        : "text-[#6E472B] dark:text-[#DECAB1]"
                    }`}
                  >
                    {pick("Cabine", "Cabin")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPieDimension("CHANNEL")}
                    className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                      pieDimension === "CHANNEL"
                        ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                        : "text-[#6E472B] dark:text-[#DECAB1]"
                    }`}
                  >
                    {pick("Canaux", "Channels")}
                  </button>
                </div>
              }
            >
              {(isExpanded) => (
                <Donut3DChart
                  data={
                    pieDimension === "MIX"
                      ? analysis.revenueMixPie
                      : pieDimension === "CABIN"
                      ? analysis.cabinBreakdown
                      : analysis.channelBreakdown
                  }
                  variant="pie"
                  valueFormatter={(val) =>
                    formatCurrencyAmount(val, displayCurrency, locale)
                  }
                  heightClass={isExpanded ? "h-full" : "h-56"}
                  legendLayout="right"
                />
              )}
            </ExpandableChartCard>

            <ExpandableChartCard
              variant="asky"
              icon={<TrendingUp className="w-4 h-4 text-indigo-500" />}
              title={pick(
                `Évolution Journalière des Revenus (${displayCurrency})`,
                `Daily Revenue Evolution (${displayCurrency})`
              )}
              subtitle={`${analysis.dailyEvolution.length} ${pick("jours", "days")}`}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
            >
              {(isExpanded) => {
                if (analysis.dailyEvolution.length === 0) {
                  return (
                    <div className="h-56 flex items-center justify-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
                      {pick("Aucune donnée.", "No data.")}
                    </div>
                  );
                }
                return (
                  <div className={isExpanded ? "h-full w-full" : "h-56 w-full"}>
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={analysis.dailyEvolution}
                        margin={{ top: 14, right: 16, left: 6, bottom: 4 }}
                      >
                        <defs>
                          <linearGradient id="tktDayTot" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#818CF8" />
                            <stop offset="100%" stopColor="#3730A3" />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                        <XAxis
                          dataKey="dateKey"
                          tick={{ fill: axisTickColor, fontSize: 10.5, fontFamily: "monospace" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fill: axisTickColor, fontSize: 10.5, fontFamily: "monospace" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Legend wrapperStyle={{ fontSize: "10.5px" }} />
                        <Bar
                          dataKey="totalAirlineRevenue"
                          name={pick("Revenu Compagnie", "Airline Revenue")}
                          fill="#4F46E5"
                          maxBarSize={34}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="tktDayTot"
                              sideColor="#312E81"
                              topColor="#A5B4FC"
                              showShadow
                            />
                          )}
                        />
                        <Line
                          type="monotone"
                          dataKey="payableTaxes"
                          name={pick("Taxes à Reverser", "Payable Taxes")}
                          stroke="#E11D48"
                          strokeWidth={2.5}
                          dot={{ r: 3.5, fill: "#E11D48" }}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                );
              }}
            </ExpandableChartCard>
          </div>

          {/* Complete Taxes to Pay & Carrier Surcharges Report Table */}
          <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-xs">
            <div className="px-5 py-4 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Receipt className="w-4 h-4 text-[#E89C1D]" />
                <div>
                  <h3 className="text-sm font-extrabold text-[#321B0A] dark:text-[#FAF7F2]">
                    {pick(
                      `Rapport des Taxes à Payer & Surcharges Compagnie (${displayCurrency})`,
                      `Payable Taxes & Carrier Surcharges Report (${displayCurrency})`
                    )}
                  </h3>
                  <p className="text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                    {pick(
                      "YQ/YQF attribué à la compagnie ASKY · Taxes aéroportuaires et d'État isolées pour reversement.",
                      "YQ/YQF attributed to ASKY Airlines · Airport & state taxes isolated for remittance."
                    )}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => openTaxCatalog(null)}
                  className="px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] hover:bg-[#E89C1D]/15 text-[#4C2812] dark:text-[#F7BA42] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5 text-[#E89C1D]" />
                  <span>{pick("Liste & Édition Taxes", "Tax List & Editor")}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportTicketTaxesReportToPDF({
                      taxRows: analysis.taxBreakdownRows,
                      scopeLabel,
                      currency: displayCurrency,
                      language: langCode,
                    })
                  }
                  disabled={analysis.taxBreakdownRows.length === 0}
                  className="px-3 py-1.5 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>{pick("Exporter Rapport Taxes PDF", "Export Taxes PDF")}</span>
                </button>
              </div>
            </div>

            {analysis.taxBreakdownRows.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
                {pick(
                  "Aucune taxe TFC extraite dans la sélection (importez les fichiers billets).",
                  "No TFC taxes extracted in selection (import ticket files)."
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#4C2812] dark:bg-[#2E180A] text-[#F7BA42] text-[11px] font-semibold uppercase tracking-wider">
                      <th className="py-3 pl-5 pr-3">Code</th>
                      <th className="py-3 px-3">
                        {pick("Affectation", "Attribution")}
                      </th>
                      <th className="py-3 px-3">
                        {pick("Désignation", "Designation")}
                      </th>
                      <th className="py-3 px-3 text-right">
                        {pick("Billets", "Tickets")}
                      </th>
                      <th className="py-3 px-3 text-right">
                        {pick("Proratisé Période", "Prorated Scope")}
                      </th>
                      <th className="py-3 px-3 text-right">
                        {pick("Brut Billets", "Full Face")}
                      </th>
                      <th className="py-3 px-3 text-right">
                        {pick("Collecté Émission", "Newly Collected")}
                      </th>
                      <th className="py-3 pr-5 pl-3 text-right">
                        {pick("Antérieur (PD)", "Paid Prev. (PD)")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70 font-mono">
                    {analysis.taxBreakdownRows.map((tx, idx) => (
                      <tr
                        key={tx.code}
                        className={
                          tx.category === "COMPANY_YQ"
                            ? "bg-emerald-50/60 dark:bg-emerald-950/20"
                            : idx % 2 === 0
                            ? "bg-white dark:bg-[#1F1209]"
                            : "bg-[#FAF7F2] dark:bg-[#28170C]"
                        }
                      >
                        <td className="py-2.5 pl-5 pr-3 font-black text-[#4C2812] dark:text-[#F7BA42]">
                          <button
                            type="button"
                            onClick={() => openTaxCatalog(tx.code)}
                            title={pick(
                              `Voir ou modifier l'explication de ${tx.code}`,
                              `View or edit explanation for ${tx.code}`
                            )}
                            className="hover:underline decoration-[#E89C1D] underline-offset-2 cursor-pointer"
                          >
                            {tx.code}
                          </button>
                        </td>
                        <td className="py-2.5 px-3 font-sans">
                          {tx.category === "COMPANY_YQ" ? (
                            <span className="px-2 py-0.5 rounded bg-emerald-600 text-white font-bold text-[10px]">
                              {pick("Revenu ASKY", "ASKY Revenue")}
                            </span>
                          ) : tx.category === "CARRIER_YR" ? (
                            <span className="px-2 py-0.5 rounded bg-amber-500 text-[#1F1209] font-bold text-[10px]">
                              {pick("Transporteur YR", "Carrier YR")}
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 font-bold text-[10px]">
                              {pick("À Reverser Tiers", "Payable 3rd-Party")}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-sans text-[#321B0A] dark:text-[#FAF7F2]">
                          {tx.description}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {tx.ticketsCount}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                          {formatCurrencyAmount(
                            tx.proratedInScopeAmount,
                            displayCurrency,
                            locale
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">
                          {formatCurrencyAmount(
                            tx.totalFullAmount,
                            displayCurrency,
                            locale
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
                          {formatCurrencyAmount(
                            tx.newlyCollectedAmount,
                            displayCurrency,
                            locale
                          )}
                        </td>
                        <td className="py-2.5 pr-5 pl-3 text-right tabular-nums opacity-80">
                          {formatCurrencyAmount(
                            tx.paidPreviouslyAmount,
                            displayCurrency,
                            locale
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Fluent Side Drawer for Selected Ticket */}
      {activeSelectedRow && (() => {
        const r = activeSelectedRow;
        const vcr = r.vcr;
        const yqTaxes = vcr?.taxes.filter((t) => t.category === "COMPANY_YQ") || [];
        const yrTaxes = vcr?.taxes.filter((t) => t.category === "CARRIER_YR") || [];
        const payableTaxes =
          vcr?.taxes.filter((t) => t.category === "PAYABLE_TAX") || [];

        const inScopeSet = new Set(r.couponsInScope.map((c) => c.couponNumber));

        return (
          <div className="fixed inset-0 z-50 bg-[#321B0A]/50 dark:bg-black/70 backdrop-blur-xs flex justify-end animate-in fade-in duration-200">
            <div className="bg-white dark:bg-[#1F1209] w-full max-w-2xl h-full border-l border-[#E6D7C3] dark:border-[#4C2812] shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-right duration-300">
              {/* Header */}
              <div className="px-6 py-4 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex items-center justify-between gap-4 shrink-0">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#6E472B] dark:text-[#DECAB1]">
                    <span className="font-bold text-[#4C2812] dark:text-[#F7BA42] inline-flex items-center gap-1.5">
                      <Ticket className="w-4 h-4 text-[#E89C1D]" />
                      {r.flightLabel} · {r.routeSummary} ({r.primaryFlightDate})
                    </span>
                    {r.pnr && (
                      <span className="px-2 py-0.5 rounded bg-[#F7BA42] text-[#1F1209] font-black text-[11px]">
                        PNR: {r.pnr}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 mt-1.5">
                    <h3 className="text-lg font-extrabold font-mono text-[#321B0A] dark:text-[#FAF7F2]">
                      {r.ticketNumber}
                    </h3>
                    <button
                      type="button"
                      onClick={() => handleCopySingleTicket(r.ticketNumber)}
                      className="p-1 rounded-md hover:bg-[#E89C1D]/20 text-[#6E472B] dark:text-[#DECAB1] cursor-pointer"
                    >
                      {copiedTicketNum === r.ticketNumber ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <span className="px-2 py-0.5 rounded bg-emerald-600 text-white font-black text-[10px]">
                      {r.statusBadge}
                    </span>
                    {r.isExchange && (
                      <span className="px-2 py-0.5 rounded bg-indigo-600 text-white font-black text-[10px]">
                        EXCH
                      </span>
                    )}
                    {vcr?.dataSource && (
                      <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300 font-bold text-[10px]">
                        {vcr.dataSource === "TKTDOCUMENT_DB"
                          ? "TktDocuments"
                          : vcr.dataSource === "MANUAL_VCR+TKTDOCUMENT"
                          ? pick("Import + TktDocuments", "Import + TktDocuments")
                          : pick("Import manuel", "Manual import")}
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedTicketId(null)}
                  className="p-2 rounded-lg text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#E89C1D]/20 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Drawer Body */}
              <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs font-mono">
                {/* 1. Identity & Issuance */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 bg-[#FAF7F2] dark:bg-[#28170C] p-4 rounded-xl border border-[#E6D7C3] dark:border-[#4C2812]">
                  <div className="col-span-2">
                    <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                      {pick("Passager", "Passenger")}
                    </div>
                    <div className="font-sans font-bold text-sm text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                      {r.passengerName}
                      {vcr?.nameRef ? (
                        <span className="ml-2 font-mono text-[11px] font-normal text-[#6E472B] dark:text-[#DECAB1]">
                          ({vcr.nameRef})
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                      {pick("Émission", "Issued")}
                    </div>
                    <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                      {r.dateOfIssue} · {r.issuingStation}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                      {pick("Agent / Canal", "Agent / Channel")}
                    </div>
                    <div
                      className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5"
                      title={r.issuingAgent}
                    >
                      {r.issuingAgent && r.issuingAgent !== "—"
                        ? resolveAgentName({
                            compositeCode: r.issuingAgent,
                            station: r.issuingStation !== "N/D" ? r.issuingStation : undefined,
                          })
                        : "—"}{" "}
                      · {r.channel}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                      IATA / CRS
                    </div>
                    <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                      {vcr?.iataNumber || "—"} · {vcr?.crs || "—"}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                      {pick("Paiement (FOP)", "Form of Payment")}
                    </div>
                    <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                      {vcr?.fopSummary || "—"}
                    </div>
                  </div>
                </div>

                {/* Exchange Info Banner if Exchange */}
                {vcr?.isExchange && (
                  <div className="p-3.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/35 border border-indigo-200 dark:border-indigo-800 space-y-1 font-sans">
                    <div className="flex items-center gap-1.5 font-bold text-indigo-800 dark:text-indigo-300">
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      <span>
                        {pick("Billet issu d'un Échange / Réémission", "Reissued / Exchange Ticket")}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-indigo-900 dark:text-indigo-200 flex flex-wrap gap-x-4 gap-y-1">
                      {vcr.origTicketNumber && (
                        <span>Orig TKT: {vcr.origTicketNumber}</span>
                      )}
                      {vcr.origIssueDatePlace && (
                        <span>Orig Issue: {vcr.origIssueDatePlace}</span>
                      )}
                      {vcr.addCollectAmount !== undefined && (
                        <span>
                          Add-Collect:{" "}
                          {formatCurrencyAmount(
                            convertAmountBetweenCurrencies(
                              vcr.addCollectAmount,
                              vcr.ticketTotal?.currency || "XOF",
                              displayCurrency,
                              xofRates
                            ),
                            displayCurrency,
                            locale
                          )}
                        </span>
                      )}
                      {vcr.changeFeeInfo && <span>{vcr.changeFeeInfo}</span>}
                    </div>
                  </div>
                )}

                {/* 2. Proration & Financial Breakdown */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-sans font-bold text-xs text-[#4C2812] dark:text-[#F7BA42] uppercase tracking-wider flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5" />
                      <span>
                        {pick(
                          `Proratisation Financière (${displayCurrency})`,
                          `Financial Proration (${displayCurrency})`
                        )}
                      </span>
                    </div>
                    {vcr && (
                      <span
                        className={`px-2 py-0.5 rounded font-sans font-bold text-[10px] ${
                          r.prorationMethod === "FARE_CALC_IATA"
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                        }`}
                      >
                        {r.prorationMethod === "FARE_CALC_IATA"
                          ? pick(
                              "IATA FARE CALC + TPM (NUC × ROE)",
                              "IATA FARE CALC + TPM (NUC × ROE)"
                            )
                          : pick(
                              "Prorata Égal / Coupon",
                              "Equal Coupon Proration"
                            )}
                      </span>
                    )}
                  </div>

                  {vcr ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#FAF7F2] dark:bg-[#28170C] p-4 rounded-xl border border-[#E6D7C3] dark:border-[#4C2812]">
                      <div>
                        <div className="text-[10px] font-sans text-[#6E472B] dark:text-[#DECAB1]">
                          {pick("Tarif Base Brut", "Full Base Fare")}
                        </div>
                        <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                          {formatCurrencyAmount(
                            r.baseFareFull,
                            displayCurrency,
                            locale
                          )}
                        </div>
                        <div className="text-[10px] opacity-75">
                          ({formatEmdMonetaryValue(vcr.baseFare, locale)})
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] font-sans text-[#6E472B] dark:text-[#DECAB1]">
                          {r.prorationMethod === "FARE_CALC_IATA"
                            ? pick("Moy. / Segment", "Avg / Segment")
                            : pick("Tarif / Segment", "Base / Segment")}
                        </div>
                        <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                          {formatCurrencyAmount(
                            r.basePerSegment,
                            displayCurrency,
                            locale
                          )}
                        </div>
                        <div className="text-[10px] opacity-75">
                          /{r.totalCoupons} segs
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] font-sans text-[#6E472B] dark:text-[#DECAB1]">
                          {pick("Base Acquise Période", "Earned Base")}
                        </div>
                        <div className="font-extrabold text-emerald-700 dark:text-emerald-400">
                          {formatCurrencyAmount(
                            r.earnedBaseInScope,
                            displayCurrency,
                            locale
                          )}
                        </div>
                        <div className="text-[10px] opacity-75">
                          ×{r.usedInScopeCouponsCount} USED
                        </div>
                      </div>

                      <div>
                        <div className="text-[10px] font-sans text-[#6E472B] dark:text-[#DECAB1]">
                          {pick("Revenu Compagnie", "Airline Revenue")}
                        </div>
                        <div className="font-extrabold text-sm text-[#4C2812] dark:text-[#F7BA42]">
                          {formatCurrencyAmount(
                            r.totalAirlineRevenueInScope,
                            displayCurrency,
                            locale
                          )}
                        </div>
                        <div className="text-[10px] opacity-75">
                          Base + YQ + EMD
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 font-sans text-amber-900 dark:text-amber-200">
                      {pick(
                        "Détails tarifaires non encore importés pour ce billet. Exportez les requêtes puis importez le fichier texte.",
                        "Fare details not imported yet for this ticket. Export requests and import the text file."
                      )}
                    </div>
                  )}

                  {vcr?.dataSource === "TKTDOCUMENT_DB" && (
                    <div className="px-3.5 py-2 rounded-xl bg-sky-50 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800/70 font-sans text-[11px] text-sky-900 dark:text-sky-200">
                      {pick(
                        "Montants, FOP, PNR et calcul tarifaire chargés par défaut depuis TktDocuments (IndexedDB). Importez le fichier de détails billets pour obtenir la ventilation par code taxe (YQ, CI, OJ...).",
                        "Amounts, FOP, PNR, and fare calculation loaded by default from TktDocuments (IndexedDB). Import the ticket details file to break down individual tax codes (YQ, CI, etc.)."
                      )}
                    </div>
                  )}

                  {/* IATA Fare Construction Breakdown */}
                  {vcr && r.fareCalcBreakdown && r.fareCalcBreakdown.components.length > 0 && (() => {
                    const fcb = r.fareCalcBreakdown!;
                    const totalCompEffNuc = fcb.components.reduce(
                      (s, c) => s + c.effectiveNuc,
                      0
                    );
                    return (
                      <div className="p-4 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6D7C3]/70 dark:border-[#4C2812] pb-2">
                          <span className="font-sans font-bold text-[11px] text-[#4C2812] dark:text-[#F7BA42] uppercase">
                            {pick(
                              "Décomposition Construction Tarifaire (FARE CALC)",
                              "IATA Fare Construction Breakdown"
                            )}
                          </span>
                          <span className="text-[10px] text-[#6E472B] dark:text-[#DECAB1]">
                            {fcb.declaredTotalNuc.toFixed(2)} {fcb.currency} × ROE{" "}
                            {fcb.roe} ≈{" "}
                            <strong className="text-[#321B0A] dark:text-[#FAF7F2]">
                              {fcb.localEquivalentFromNuc.toLocaleString(locale, {
                                maximumFractionDigits: 2,
                              })}
                            </strong>{" "}
                            {vcr.baseFare?.currency || ""}
                          </span>
                        </div>

                        <div className="space-y-2">
                          {fcb.components.map((comp) => {
                            const compTargetBase =
                              totalCompEffNuc > 0
                                ? (r.baseFareFull * comp.effectiveNuc) /
                                  totalCompEffNuc
                                : 0;
                            return (
                              <div
                                key={comp.index}
                                className="p-2.5 rounded-lg bg-white dark:bg-[#1F1209] border border-[#E6D7C3]/80 dark:border-[#4C2812]/80 space-y-1.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="px-1.5 py-0.5 rounded bg-[#4C2812] text-[#F7BA42] font-black text-[10px]">
                                      FC#{comp.index}
                                    </span>
                                    <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                      {comp.routingDisplay}
                                    </span>
                                    {comp.fareBasis && (
                                      <span className="px-1.5 py-0.5 rounded bg-[#F3E9D8] dark:bg-[#3A2212] text-[#6E472B] dark:text-[#DECAB1] text-[9.5px] font-bold">
                                        {comp.fareBasis}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-right tabular-nums">
                                    <span className="font-extrabold text-emerald-700 dark:text-emerald-400">
                                      {formatCurrencyAmount(
                                        compTargetBase,
                                        displayCurrency,
                                        locale
                                      )}
                                    </span>
                                    <span className="ml-2 text-[10px] text-[#6E472B] dark:text-[#DECAB1]">
                                      ({comp.effectiveNuc.toFixed(2)} {fcb.currency} ·{" "}
                                      {comp.sharePct.toFixed(1)}%)
                                    </span>
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#6E472B] dark:text-[#DECAB1]">
                                  <span>
                                    {pick("Portion", "Base")}: {comp.baseNuc.toFixed(2)}{" "}
                                    {fcb.currency}
                                    {comp.allocatedSurchargeNuc > 0
                                      ? ` + ${pick("Surcharge", "Surcharge")} Q: ${comp.allocatedSurchargeNuc.toFixed(2)} ${fcb.currency}`
                                      : ""}
                                  </span>
                                  {comp.sectors.length > 1 && (
                                    <span className="font-sans">
                                      {pick(
                                        `Répartition TPM/Distance (${comp.sectors.length} tronçons):`,
                                        `Distance/TPM Split (${comp.sectors.length} sectors):`
                                      )}
                                    </span>
                                  )}
                                </div>

                                {comp.sectors.length > 1 && (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 border-t border-[#E6D7C3]/50 dark:border-[#4C2812]/60">
                                    {comp.sectors.map((sec, sIdx) => (
                                      <div
                                        key={`${comp.index}-${sIdx}`}
                                        className="flex items-center justify-between text-[10px] px-2 py-1 rounded bg-[#FAF7F2] dark:bg-[#28170C]"
                                      >
                                        <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                          {sec.origin} → {sec.destination}
                                        </span>
                                        <span className="tabular-nums text-[#6E472B] dark:text-[#DECAB1]">
                                          {sec.distanceMiles
                                            ? `${sec.distanceMiles} mi · `
                                            : ""}
                                          {(sec.weightRatio * 100).toFixed(1)}% ·{" "}
                                          <strong className="text-[#321B0A] dark:text-[#FAF7F2]">
                                            {sec.proratedTotalNuc.toFixed(2)} NUC
                                          </strong>
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {fcb.surcharges.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 pt-1 text-[10.5px]">
                            <span className="font-sans font-bold text-[#8C5214] dark:text-[#F7BA42]">
                              {pick("Surcharges Tarifaires:", "Fare Surcharges:")}
                            </span>
                            {fcb.surcharges.map((s, sIdx) => (
                              <span
                                key={sIdx}
                                className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 font-bold"
                              >
                                {s.code} {s.cities}: {s.nucAmount.toFixed(2)} {fcb.currency}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* 3. Coupons & Segments */}
                {vcr && vcr.coupons.length > 0 ? (
                  <div className="space-y-2">
                    <div className="font-sans font-bold text-xs text-[#4C2812] dark:text-[#F7BA42] uppercase tracking-wider flex items-center gap-1.5">
                      <Plane className="w-3.5 h-3.5" />
                      <span>
                        {pick(
                          `Coupons & Segments (${vcr.coupons.length})`,
                          `Coupons & Segments (${vcr.coupons.length})`
                        )}
                      </span>
                    </div>

                    <div className="space-y-2">
                      {vcr.coupons.map((cpn) => {
                        const isUsedCpn =
                          (cpn.status || "").toUpperCase() === "USED";
                        const isScope = inScopeSet.has(cpn.couponNumber);
                        const cpnPror = r.couponProrations?.[cpn.couponNumber];

                        return (
                          <div
                            key={cpn.couponNumber}
                            className={`p-3 rounded-xl border space-y-1.5 ${
                              isScope && isUsedCpn
                                ? "bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800"
                                : "bg-[#FAF7F2] dark:bg-[#28170C] border-[#E6D7C3] dark:border-[#4C2812]"
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-black text-[#4C2812] dark:text-[#F7BA42]">
                                  CPN {cpn.couponNumber}
                                  {cpn.stopoverCode || ""}
                                </span>
                                <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                  {cpn.airline} {cpn.flightNumber} ({cpn.bookingClass})
                                </span>
                                <span>{formatEmdRoute(cpn.route)}</span>
                                <span>{cpn.date}</span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                {cpnPror && (
                                  <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 font-extrabold text-[10.5px] tabular-nums">
                                    {formatCurrencyAmount(
                                      cpnPror.proratedAmountTarget,
                                      displayCurrency,
                                      locale
                                    )}
                                  </span>
                                )}
                                {isScope && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#4C2812] text-[#F7BA42] text-[9px] font-sans font-bold">
                                    {pick("Période", "In Scope")}
                                  </span>
                                )}
                                <span
                                  className={`px-2 py-0.5 rounded font-black text-[10px] ${
                                    isUsedCpn
                                      ? "bg-emerald-600 text-white"
                                      : "bg-amber-500 text-[#1F1209]"
                                  }`}
                                >
                                  {cpn.status}
                                </span>
                              </div>
                            </div>
                            <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[10.5px] text-[#6E472B] dark:text-[#DECAB1]">
                              {cpn.fareBasis && <span>F/B: {cpn.fareBasis}</span>}
                              <span>BAG: {cpn.baggageAllowance}</span>
                              {cpn.nva && <span>NVA: {cpn.nva}</span>}
                              {cpn.ffNumber && <span>FF: {cpn.ffNumber}</span>}
                              {cpn.flownFlightInfo && (
                                <span>Flown: {cpn.flownFlightInfo}</span>
                              )}
                              {cpnPror && (
                                <span className="text-[#4C2812] dark:text-[#F7BA42] font-semibold">
                                  {r.prorationMethod === "FARE_CALC_IATA"
                                    ? `FC#${cpnPror.componentIndex} · ${cpnPror.proratedNuc.toFixed(2)} NUC (${cpnPror.distanceMiles ? `${cpnPror.distanceMiles} mi · ` : ""}${cpnPror.intraComponentPct.toFixed(1)}%)`
                                    : `${pick("Prorata égal", "Equal share")} (${cpnPror.intraComponentPct.toFixed(1)}%)`}
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  r.matchedLegs.length > 0 && (
                    <div className="space-y-2">
                      <div className="font-sans font-bold text-xs text-[#4C2812] dark:text-[#F7BA42] uppercase tracking-wider flex items-center gap-1.5">
                        <Plane className="w-3.5 h-3.5" />
                        <span>
                          {pick(
                            `Vols & Segments Manifeste (${r.matchedLegs.length})`,
                            `Manifest Flights & Segments (${r.matchedLegs.length})`
                          )}
                        </span>
                      </div>
                      <div className="space-y-2">
                        {r.matchedLegs.map((leg, idx) => (
                          <div
                            key={`${leg.flightId}-${idx}`}
                            className="p-3 rounded-xl border bg-[#FAF7F2] dark:bg-[#28170C] border-[#E6D7C3] dark:border-[#4C2812] flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-black text-[#4C2812] dark:text-[#F7BA42]">
                                {leg.flightLabel}
                              </span>
                              <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                {leg.origin} → {leg.destination}
                              </span>
                              <span className="text-[#6E472B] dark:text-[#DECAB1]">
                                {leg.date}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="px-2 py-0.5 rounded bg-[#E6D7C3]/70 dark:bg-[#3A2212] text-[#321B0A] dark:text-[#FAF7F2] font-bold text-[10px]">
                                {leg.cabinClass} ({leg.bookingClass})
                              </span>
                              {leg.manifestStatus && (
                                <span className="px-2 py-0.5 rounded bg-emerald-600 text-white font-black text-[10px]">
                                  {leg.manifestStatus}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                )}

                {/* 4. Itemized Taxes Breakdown */}
                {vcr && vcr.taxes.length > 0 && (
                  <div className="space-y-2">
                    <div className="font-sans font-bold text-xs text-[#4C2812] dark:text-[#F7BA42] uppercase tracking-wider flex items-center gap-1.5">
                      <Receipt className="w-3.5 h-3.5" />
                      <span>
                        {pick(
                          `Détail des Taxes TFC (${vcr.taxes.length})`,
                          `Itemized TFC Taxes (${vcr.taxes.length})`
                        )}
                      </span>
                    </div>

                    <div className="p-3.5 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] space-y-2.5">
                      {yqTaxes.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-sans font-bold text-emerald-700 dark:text-emerald-400 uppercase">
                            {pick(
                              "YQ / YQF Compagnie (Revenu ASKY)",
                              "YQ / YQF Carrier Revenue"
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {yqTaxes.map((t, i) => (
                              <button
                                key={i}
                                type="button"
                                onClick={() => openTaxCatalog(t.code)}
                                title={pick(
                                  `Voir ou éditer l'explication de ${t.code}`,
                                  `View or edit explanation for ${t.code}`
                                )}
                                className="px-2 py-1 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 hover:ring-1 hover:ring-emerald-500 text-emerald-900 dark:text-emerald-200 text-[11px] font-bold cursor-pointer transition"
                              >
                                {t.isPaidPreviously ? "PD " : ""}
                                {t.code}: {t.rawAmount} {t.currency}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {yrTaxes.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-sans font-bold text-amber-700 dark:text-amber-400 uppercase">
                            {pick("Surcharge Transporteur YR", "Carrier YR")}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {yrTaxes.map((t, i) => (
                              <button
                                key={i}
                                type="button"
                                onClick={() => openTaxCatalog(t.code)}
                                title={pick(
                                  `Voir ou éditer l'explication de ${t.code}`,
                                  `View or edit explanation for ${t.code}`
                                )}
                                className="px-2 py-1 rounded-lg bg-amber-100 dark:bg-amber-950/60 hover:ring-1 hover:ring-amber-500 text-amber-900 dark:text-amber-200 text-[11px] font-bold cursor-pointer transition"
                              >
                                {t.isPaidPreviously ? "PD " : ""}
                                {t.code}: {t.rawAmount} {t.currency}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {payableTaxes.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-sans font-bold text-rose-700 dark:text-rose-400 uppercase">
                            {pick(
                              "Taxes Tiers à Reverser",
                              "Payable 3rd-Party Taxes"
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {payableTaxes.map((t, i) => (
                              <button
                                key={i}
                                type="button"
                                onClick={() => openTaxCatalog(t.code)}
                                title={pick(
                                  `Voir ou éditer l'explication de ${t.code}`,
                                  `View or edit explanation for ${t.code}`
                                )}
                                className="px-2 py-1 rounded-lg bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] hover:border-[#E89C1D] text-[#321B0A] dark:text-[#FAF7F2] text-[11px] cursor-pointer transition"
                              >
                                {t.isPaidPreviously ? "PD " : ""}
                                <strong>{t.code}</strong>: {t.rawAmount}{" "}
                                {t.currency}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* 5. Linked EMDs */}
                {r.linkedEmdNumbers.length > 0 && (
                  <div className="space-y-2">
                    <div className="font-sans font-bold text-xs text-[#4C2812] dark:text-[#F7BA42] uppercase tracking-wider flex items-center gap-1.5">
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>
                        {pick(
                          `EMDs Liés au Billet (${r.linkedEmdNumbers.length})`,
                          `Linked EMDs (${r.linkedEmdNumbers.length})`
                        )}
                      </span>
                    </div>
                    <div className="space-y-2">
                      {r.linkedEmdNumbers.map((num) => {
                        const det = emdDetailsMap[num];
                        const badge = getEmdStatusBadge(det);
                        return (
                          <div
                            key={num}
                            className="p-3 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-[#4C2812] dark:text-[#F7BA42]">
                                EMD {num}
                              </span>
                              {det && (
                                <span
                                  className={`px-2 py-0.5 rounded font-black text-[10px] ${
                                    badge.isUsed
                                      ? "bg-emerald-600 text-white"
                                      : "bg-amber-500 text-[#1F1209]"
                                  }`}
                                >
                                  {badge.code}
                                </span>
                              )}
                              {det?.reasonForIssuance && (
                                <span className="font-sans text-[11px] opacity-85">
                                  {det.reasonForIssuance}
                                </span>
                              )}
                            </div>
                            <span className="font-bold text-emerald-700 dark:text-emerald-400">
                              {det?.totalValue
                                ? formatEmdMonetaryValue(det.totalValue, locale)
                                : pick("Non importé", "Not imported")}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 6. Fare Calc & Endorsements */}
                {vcr && (vcr.fareCalc || vcr.endorsementsRestrictions) && (
                  <div className="p-3.5 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] space-y-2 text-[11px]">
                    {vcr.fareCalc && (
                      <div>
                        <span className="font-sans font-bold text-[#8C5214] dark:text-[#F7BA42] uppercase text-[10px]">
                          Fare Calculation{vcr.roe ? ` · ROE ${vcr.roe}` : ""}
                        </span>
                        <div className="mt-0.5 break-all text-[#321B0A] dark:text-[#FAF7F2]">
                          {vcr.fareCalc}
                        </div>
                      </div>
                    )}
                    {vcr.endorsementsRestrictions && (
                      <div>
                        <span className="font-sans font-bold text-[#8C5214] dark:text-[#F7BA42] uppercase text-[10px]">
                          Endorsements / Restrictions
                        </span>
                        <div className="mt-0.5 text-[#321B0A] dark:text-[#FAF7F2]">
                          {vcr.endorsementsRestrictions}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* 7. IndexedDB TktDocuments Metadata Section */}
                {vcr?.tktDocument && (() => {
                  const td = vcr.tktDocument;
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
                    [
                      "passenger_type / priced",
                      [td.passenger_type, td.priced_passenger_type].filter(Boolean).join(" / "),
                    ],
                    ["airline_accounting_code", td.airline_accounting_code],
                    [
                      "validating_vendor",
                      [td.validating_vendor_code, td.validating_vendor_nbr, td.vendor_name]
                        .filter(Boolean)
                        .join(" · "),
                    ],
                    [
                      "doc_type / doc_status",
                      [td.doc_type_code, td.doc_status_code].filter(Boolean).join(" / "),
                    ],
                    [
                      "oac_city / acct / partition",
                      [td.oac_city_code, td.oac_acct_code, td.oac_default_partition_code]
                        .filter(Boolean)
                        .join(" · "),
                    ],
                    [
                      "oac_station_nbr / iata",
                      [td.oac_station_nbr, td.doc_issue_aaa_iata_nbr].filter(Boolean).join(" · "),
                    ],
                    [
                      "owning / home / aaa city",
                      [td.owning_city_code, td.home_city_code, td.aaa_city_code]
                        .filter(Boolean)
                        .join(" · "),
                    ],
                    [
                      "point_of_tkt_issuance / intl",
                      [td.point_of_tkt_issuance, td.intl_doc_sale_code, td.agent_country_code]
                        .filter(Boolean)
                        .join(" · "),
                    ],
                    [
                      "agent_sine / source_system",
                      [td.agent_sine, td.source_system_id].filter(Boolean).join(" · "),
                    ],
                    [
                      "tour_code / auto_price",
                      [td.tour_code, td.auto_price_code, td.settlement_auth_code]
                        .filter(Boolean)
                        .join(" · "),
                    ],
                    [
                      "base_fare",
                      [td.base_fare_amt, td.base_fare_curr_code].filter(Boolean).join(" "),
                    ],
                    [
                      "equiv_base_fare",
                      [td.equiv_base_fare_amt, td.equiv_base_fare_curr_code]
                        .filter(Boolean)
                        .join(" "),
                    ],
                    [
                      "total_doc_amt",
                      [td.total_doc_amt, td.total_fare_curr_code].filter(Boolean).join(" "),
                    ],
                    [
                      "owner_curr / base / total",
                      [td.owner_curr_code, td.base_fare_owner_amt, td.total_doc_owner_amt]
                        .filter(Boolean)
                        .join(" · "),
                    ],
                    [
                      "usd (base / total)",
                      [
                        td.base_fare_amt_usd ? `Base $${td.base_fare_amt_usd}` : "",
                        td.total_doc_amt_usd ? `Total $${td.total_doc_amt_usd}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · "),
                    ],
                    [
                      "add_collect / other_fee",
                      [
                        [td.add_collect_amt, td.add_collect_curr_code].filter(Boolean).join(" "),
                        [td.other_fee_amt, td.other_fee_curr_code].filter(Boolean).join(" "),
                      ]
                        .filter(Boolean)
                        .join(" · "),
                    ],
                    [
                      "exchg_change / non_ref_fee",
                      [
                        [td.exchg_change_fee_amt, td.exchg_change_fee_curr_code]
                          .filter(Boolean)
                          .join(" "),
                        [td.non_ref_fee_amt, td.non_ref_fee_curr_code].filter(Boolean).join(" "),
                      ]
                        .filter(Boolean)
                        .join(" · "),
                    ],
                    [
                      "original_fop / exchg_fop",
                      [td.original_fop, td.exchg_fop].filter(Boolean).join(" · "),
                    ],
                    [
                      "original_tkt / issue",
                      [
                        td.original_tkt_nbr,
                        td.original_issue_date,
                        td.original_issue_city,
                        td.original_iata_nbr,
                      ]
                        .filter(Boolean)
                        .join(" · "),
                    ],
                    [
                      "exchg_tkt / cpn / addl",
                      [td.exchg_tkt_amt, td.exchg_coupon, td.addl_exchg_tkt_data]
                        .filter(Boolean)
                        .join(" · "),
                    ],
                    [
                      "rates (conv / sell / buy / ich)",
                      [
                        td.curr_conver_rate,
                        td.bank_sell_rate,
                        td.bank_buy_rate,
                        td.intl_clear_house_rate,
                      ]
                        .filter(Boolean)
                        .join(" / "),
                    ],
                    ["fare_calc", [td.fare_calc, td.fare_calc_type].filter(Boolean).join(" · ")],
                    ["restrictions", td.restrictions],
                    [
                      "indicators",
                      [
                        td.refundable_ind ? `REF:${td.refundable_ind}` : "",
                        td.commissionable_ind ? `COMM:${td.commissionable_ind}` : "",
                        td.interline_ind ? `INTL:${td.interline_ind}` : "",
                        td.electronic_document_ind ? `ETKT:${td.electronic_document_ind}` : "",
                        td.manual_document_ind ? `MAN:${td.manual_document_ind}` : "",
                        td.tax_ex_ind ? `TAXEX:${td.tax_ex_ind}` : "",
                        td.voucher_refund_ind ? `VOUCH:${td.voucher_refund_ind}` : "",
                        td.consumed_at_issue_ind ? `CONS:${td.consumed_at_issue_ind}` : "",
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
                        <span>
                          {pick("Données TktDocuments (IndexedDB)", "TktDocuments Data (IndexedDB)")}
                        </span>
                      </div>
                      <div className="bg-[#FAF7F2] dark:bg-[#28170C] p-4 rounded-xl border border-[#E6D7C3] dark:border-[#4C2812] grid grid-cols-2 gap-3 text-[11px]">
                        {populatedFields.map(([label, val]) => (
                          <div key={label} className={val.length > 36 ? "col-span-2" : ""}>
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
              </div>

              {/* Footer */}
              <div className="px-6 py-4 bg-[#FAF7F2] dark:bg-[#28170C] border-t border-[#E6D7C3] dark:border-[#4C2812] flex items-center justify-between shrink-0">
                <span className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
                  {r.ticketNumber} · {r.passengerName}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedTicketId(null)}
                  className="px-4 py-2 rounded-xl bg-[#4C2812] text-[#F7BA42] font-bold text-xs cursor-pointer hover:bg-[#321B0A]"
                >
                  {pick("Fermer", "Close")}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      {showTaxCatalogModal && (
        <ErrorBoundary
          title={pick("Erreur du répertoire des taxes", "Tax directory error")}
          description={pick(
            "Impossible d'afficher le répertoire des taxes.",
            "Unable to render the tax directory."
          )}
          retryLabel={pick("Réessayer", "Retry")}
          onReset={() => {
            setShowTaxCatalogModal(false);
            setTaxCatalogInitialCode(null);
          }}
        >
          <Suspense fallback={null}>
            <IataTaxCatalogModal
              isOpen={showTaxCatalogModal}
              onClose={() => {
                setShowTaxCatalogModal(false);
                setTaxCatalogInitialCode(null);
              }}
              observedTaxCodes={observedVcrTaxCodes}
              initialFocusCode={taxCatalogInitialCode}
              onCatalogUpdated={() => setTaxCatalogVersion((v) => v + 1)}
            />
          </Suspense>
        </ErrorBoundary>
      )}
    </div>
  );
};

