/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  FileSpreadsheet,
  FileText,
  FileWarning,
  Loader2,
  Luggage,
  Plane,
  Search,
  Terminal,
  Trash2,
  TrendingUp,
  Upload,
  X,
} from "lucide-react";
import {
  EmdDocumentDetail,
  ManifestFlight,
  ManifestParseResult,
  PnrBagCheckinRecord,
} from "../../types";
import { StoredManifestDayRecord } from "../../utils/manifestDb";
import {
  buildCleanStationChain,
  getDcsFlightDateSortOrder,
  normalizeDcsFlightDate,
} from "../../utils/manifestParser";
import { compareChronologicalPointsUtc } from "../../utils/airportTimezones";
import {
  BagItemAuditRow,
  BagStationSummaryRow,
  computePassengerDynamicCompliance,
  downloadPnrBtWincmdAnsi,
  exportBagExcessListToExcel,
  exportBagExcessListToPDF,
  exportBagExcessStationSummaryToPDF,
  exportDestMismatchToPDF,
  generatePnrBtWincmdCommand,
  generatePnrBtWincmdText,
  normalizePnrCode,
  parsePnrBtOutputFile,
  reconcilePassengerBaggage,
} from "../../utils/baggageAudit";
import { useLanguage } from "../../context/LanguageContext";
import { dcsDateToIso, isoToDcsDate } from "../ui/DateRangePicker";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { PageLoader } from "../ui/PageLoader";
import { TablePagination } from "../ui/TablePagination";
import { useAgentDirectory } from "../../utils/agentDirectory";
import type { BagPieDimension } from "./bags/BagAnalyticsView";
import type {
  MissingBtAuditRow,
  MissingBtFilterMode,
} from "./bags/BagMissingDetailsView";
import { BagDetailDrawer } from "./bags/BagDetailDrawer";
import { BabyBottleIcon } from "./BabyBottleIcon";

const BagAnalyticsView = lazy(() =>
  import("./bags/BagAnalyticsView").then((m) => ({
    default: m.BagAnalyticsView,
  }))
);
const BagCancelledAuditView = lazy(() =>
  import("./bags/BagCancelledAuditView").then((m) => ({
    default: m.BagCancelledAuditView,
  }))
);
const BagMissingDetailsView = lazy(() =>
  import("./bags/BagMissingDetailsView").then((m) => ({
    default: m.BagMissingDetailsView,
  }))
);

interface BagExcessModuleProps {
  savedRecords: StoredManifestDayRecord[];
  activeManifest: ManifestParseResult | null;
  allArchiveFlights?: ManifestFlight[];
  bagDetailsMap: Record<string, PnrBagCheckinRecord>;
  onImportBagDetails: (records: PnrBagCheckinRecord[]) => void;
  onClearBagDetails: () => void;
  emdDetailsMap: Record<string, EmdDocumentDetail>;
}

type BagViewMode = "LIST" | "CXLD" | "ANALYTICS" | "MISSING_BT";
type DateFilterMode = "SINGLE" | "RANGE" | "ALL";
type BagComplianceFilter =
  | "ALL"
  | "EXCESS_PAX"
  | "ECART_NON_COUVERT"
  | "COUVERT_EMD"
  | "EMD_DISCREPANCY"
  | "INFANT";
type BagStatusFilter =
  | "ALL"
  | "CXLD"
  | "DEST_MISMATCH"
  | "VOLSEP"
  | "PRIORITY"
  | "EXCESS_BAG"
  | "HAS_PNR_BT"
  | "NO_PNR_BT"
  | "MISSING_WEIGHT";

interface FlightEntryMeta {
  flight: ManifestFlight;
  dateNorm: string;
  dateIso: string;
  dateSortOrder: number;
  flightLabel: string;
}

export const BagExcessModule: React.FC<BagExcessModuleProps> = ({
  savedRecords,
  activeManifest,
  allArchiveFlights,
  bagDetailsMap,
  onImportBagDetails,
  onClearBagDetails,
  emdDetailsMap,
}) => {
  const { locale, pick } = useLanguage();
  const { resolveAgentName } = useAgentDirectory();

  const [viewMode, setViewMode] = useState<BagViewMode>("LIST");
  const [renderedViewMode, setRenderedViewMode] = useState<BagViewMode>("LIST");
  const [isViewTransitioning, setIsViewTransitioning] = useState(false);

  const [dateFilterMode, setDateFilterMode] =
    useState<DateFilterMode>("SINGLE");
  const [selectedSingleDate, setSelectedSingleDate] =
    useState<string>("__LATEST__");
  const [rangeStartIso, setRangeStartIso] = useState<string>("");
  const [rangeEndIso, setRangeEndIso] = useState<string>("");

  const [selectedFlight, setSelectedFlight] = useState<string>("ALL");
  const [selectedOrigin, setSelectedOrigin] = useState<string>("ALL");
  const [selectedCheckinStation, setSelectedCheckinStation] =
    useState<string>("ALL");
  const [selectedCheckinAgent, setSelectedCheckinAgent] =
    useState<string>("ALL");
  const [bagStatusFilter, setBagStatusFilter] =
    useState<BagStatusFilter>("ALL");
  const [complianceFilter, setComplianceFilter] =
    useState<BagComplianceFilter>("ALL");
  const [searchTerm, setSearchTerm] = useState<string>("");

  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);

  const [pieDimension, setPieDimension] = useState<BagPieDimension>("STATUS");
  const [selectedBagId, setSelectedBagId] = useState<string | null>(null);
  const [copiedBagTag, setCopiedBagTag] = useState<string | null>(null);
  const [copiedRequests, setCopiedRequests] = useState(false);
  const [copiedSinglePnr, setCopiedSinglePnr] = useState<string | null>(null);
  const [missingFilterMode, setMissingFilterMode] =
    useState<MissingBtFilterMode>("ALL");
  const [selectedMissingPnrs, setSelectedMissingPnrs] = useState<Set<string>>(
    () => new Set()
  );
  const [missingPage, setMissingPage] = useState<number>(1);
  const [missingPageSize, setMissingPageSize] = useState<number>(50);
  const [showMissingPreview, setShowMissingPreview] = useState(false);
  const [copiedMissingRequests, setCopiedMissingRequests] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Smooth double-rAF transition when switching sub-menus so spinner paints cleanly before heavy tables/charts
  useEffect(() => {
    if (viewMode === renderedViewMode) {
      setIsViewTransitioning(false);
      return;
    }
    setIsViewTransitioning(true);
    let innerRaf = 0;
    const outerRaf = requestAnimationFrame(() => {
      innerRaf = requestAnimationFrame(() => {
        setRenderedViewMode(viewMode);
        setIsViewTransitioning(false);
      });
    });
    return () => {
      cancelAnimationFrame(outerRaf);
      if (innerRaf) cancelAnimationFrame(innerRaf);
    };
  }, [viewMode, renderedViewMode]);

  const handleSelectViewMode = (next: BagViewMode) => {
    if (next === viewMode) return;
    setViewMode(next);
  };

  // Use pre-deduplicated archive flights from parent when available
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

  const flightEntries = useMemo<FlightEntryMeta[]>(() => {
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
    const map = new Map<
      string,
      { dcs: string; iso: string; sortOrder: number }
    >();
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
        if (
          orderedRangeEndIso &&
          fe.dateIso &&
          fe.dateIso > orderedRangeEndIso
        ) {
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

  // Deduplicated individual bag rows with dynamic compliance & Pax Dest vs Bag Dest check
  const scopedBagRows = useMemo<BagItemAuditRow[]>(() => {
    interface CandidateBagLeg {
      bag: BagItemAuditRow["bag"];
      dateNorm: string;
      dateSortOrder: number;
      flightLabel: string;
      flight: ManifestFlight;
      pax: BagItemAuditRow["pax"];
      reconciled: BagItemAuditRow["reconciled"];
      legOrderKey: string;
    }

    const groupedByTag = new Map<string, CandidateBagLeg[]>();

    for (const fe of scopedFlightEntries) {
      const { flight, dateNorm, dateSortOrder, flightLabel } = fe;
      const depNum =
        parseInt((flight.departureTime || "0").replace(/\D/g, ""), 10) || 0;
      const legOrderKey = `${String(dateSortOrder).padStart(10, "0")}-${String(
        depNum
      ).padStart(4, "0")}`;
      const passengers = flight.passengers;

      for (let pIdx = 0; pIdx < passengers.length; pIdx++) {
        const pax = passengers[pIdx];
        const pnrNorm = normalizePnrCode(pax.pnr);
        const hasBagDetails = Boolean(pnrNorm && bagDetailsMap[pnrNorm]);
        if (pax.bags.length === 0 && !hasBagDetails) continue;

        const reconciled = reconcilePassengerBaggage(
          pax,
          flight,
          bagDetailsMap
        );
        for (let bIdx = 0; bIdx < reconciled.bags.length; bIdx++) {
          const bag = reconciled.bags[bIdx];
          if (!bag.tag) continue;
          const personKey =
            pnrNorm ||
            (pax.lastName || pax.fullNameDisplay || "").trim().toUpperCase();
          const dedupKey = `${bag.tag}|${personKey}`;
          const list = groupedByTag.get(dedupKey) || [];
          list.push({
            bag,
            dateNorm,
            dateSortOrder,
            flightLabel,
            flight,
            pax,
            reconciled,
            legOrderKey,
          });
          groupedByTag.set(dedupKey, list);
        }
      }
    }

    const rows: BagItemAuditRow[] = [];
    for (const [dedupKey, legs] of groupedByTag.entries()) {
      const sortedLegs = [...legs].sort((a, b) => {
        const utcCmp = compareChronologicalPointsUtc(
          {
            date: a.dateNorm,
            dateSortOrder: a.dateSortOrder,
            time: a.flight.departureTime,
            airportCode: a.flight.origin,
            extractedYear: a.flight.extractedYear,
          },
          {
            date: b.dateNorm,
            dateSortOrder: b.dateSortOrder,
            time: b.flight.departureTime,
            airportCode: b.flight.origin,
            extractedYear: b.flight.extractedYear,
          }
        );
        if (utcCmp !== 0) return utcCmp;
        return a.legOrderKey.localeCompare(b.legOrderKey);
      });

      const primaryEntry =
        sortedLegs.find((l) => !l.pax.isTransitMarker) || sortedLegs[0];
      const lastEntry = sortedLegs[sortedLegs.length - 1];

      const mergedBag = { ...primaryEntry.bag };
      for (const l of sortedLegs) {
        if (l.bag.fromPnrBt && !mergedBag.fromPnrBt) {
          mergedBag.fromPnrBt = true;
          mergedBag.checkinStation =
            l.bag.checkinStation || mergedBag.checkinStation;
          mergedBag.checkinAgent = l.bag.checkinAgent || mergedBag.checkinAgent;
          mergedBag.checkinTime = l.bag.checkinTime || mergedBag.checkinTime;
          mergedBag.checkinDate = l.bag.checkinDate || mergedBag.checkinDate;
          mergedBag.checkinTimestamp =
            l.bag.checkinTimestamp || mergedBag.checkinTimestamp;
          mergedBag.statuses = l.bag.statuses || mergedBag.statuses;
        }
        if (l.bag.isCancelled) mergedBag.isCancelled = true;
        if (l.bag.isVolSep) mergedBag.isVolSep = true;
        if (l.bag.isPriority) mergedBag.isPriority = true;
        if (l.bag.isExcessMarked) {
          mergedBag.isExcessMarked = true;
          mergedBag.excessReason = mergedBag.excessReason || l.bag.excessReason;
        }
        if (
          (!mergedBag.weight || mergedBag.hasMissingWeight) &&
          l.bag.weight > 0
        ) {
          mergedBag.weight = l.bag.weight;
          mergedBag.hasMissingWeight = false;
        }
      }

      const pnrBtOriginLeg = primaryEntry.reconciled.matchedSections
        .flatMap((s) => s.routingLegs)
        .find((rl) => rl.boardPoint);
      const validCheckinStn =
        mergedBag.checkinStation && mergedBag.checkinStation !== "HDQ"
          ? mergedBag.checkinStation
          : "";
      const bagOrigin =
        validCheckinStn ||
        pnrBtOriginLeg?.boardPoint ||
        primaryEntry.pax.inboundFlight?.origin ||
        primaryEntry.flight.origin ||
        "";

      const allBtLegs = primaryEntry.reconciled.matchedSections.flatMap(
        (s) => s.routingLegs
      );
      const lastBtOffPoint =
        allBtLegs.length > 0 ? allBtLegs[allBtLegs.length - 1].offPoint : "";
      const rawBtBagDest = mergedBag.destination || "";
      const paxFinalDest = (
        lastEntry.pax.outboundFlight?.destination ||
        lastBtOffPoint ||
        lastEntry.pax.destination ||
        lastEntry.flight.primaryDestination ||
        rawBtBagDest ||
        ""
      ).toUpperCase();
      const bagFinalDest = (
        rawBtBagDest ||
        lastEntry.pax.baggageDestination ||
        primaryEntry.pax.baggageDestination ||
        lastBtOffPoint ||
        lastEntry.pax.outboundFlight?.destination ||
        lastEntry.pax.destination ||
        lastEntry.flight.primaryDestination ||
        ""
      ).toUpperCase();
      mergedBag.destination = bagFinalDest;
      const hasDestMismatch = Boolean(
        paxFinalDest && bagFinalDest && paxFinalDest !== bagFinalDest
      );

      const legFlightsSet = new Set<string>();
      for (const l of sortedLegs) {
        legFlightsSet.add(l.flightLabel);
      }

      const btRawRouting = primaryEntry.reconciled.matchedSections
        .flatMap((s) => s.routings)
        .filter(Boolean)
        .join(" / ");

      const rawChainSegments = sortedLegs.map((l) => ({
        origin: l.flight.origin,
        destination: l.pax.destination || l.flight.primaryDestination,
        date: l.dateNorm,
        time: l.flight.departureTime,
        extractedYear: l.flight.extractedYear,
        isTransit: Boolean(l.pax.isTransitMarker),
      }));
      const cleanChain = buildCleanStationChain(rawChainSegments);
      const fullRouting =
        cleanChain.length >= 2
          ? cleanChain.join(" → ")
          : btRawRouting || `${bagOrigin} → ${bagFinalDest}`;

      const legFlights = Array.from(legFlightsSet);
      const displayFlightLabel =
        legFlights.length > 1
          ? legFlights.join(" / ")
          : primaryEntry.flightLabel;

      const dynamic = computePassengerDynamicCompliance(
        primaryEntry.pax,
        primaryEntry.reconciled,
        emdDetailsMap
      );

      rows.push({
        id: `${primaryEntry.flight.id}-${dedupKey}`,
        bagTag: mergedBag.tag,
        bag: mergedBag,
        date: primaryEntry.dateNorm,
        dateSortOrder: primaryEntry.dateSortOrder,
        flightId: primaryEntry.flight.id,
        flightLabel: displayFlightLabel,
        legFlights,
        origin: bagOrigin,
        destination: bagFinalDest,
        paxDestination: paxFinalDest,
        bagDestination: bagFinalDest,
        hasDestMismatch,
        fullRouting,
        dynamicCompliance: dynamic.compliance,
        excessRequiredCount: dynamic.excessRequired,
        emdExcessQty: dynamic.emdExcessQty,
        emdExcessWeightKg: dynamic.emdExcessWeightKg,
        hasEmdDiscrepancy: dynamic.hasEmdDiscrepancy,
        pax: primaryEntry.pax,
        flight: primaryEntry.flight,
        reconciled: primaryEntry.reconciled,
      });
    }

    return rows;
  }, [scopedFlightEntries, bagDetailsMap, emdDetailsMap]);

  const filterOptions = useMemo(() => {
    const flightsSet = new Set<string>();
    const originsSet = new Set<string>();
    for (const fe of flightEntries) {
      if (fe.flightLabel) flightsSet.add(fe.flightLabel);
      if (fe.flight.origin) originsSet.add(fe.flight.origin);
    }

    const checkinStationsSet = new Set<string>();
    const checkinAgentsSet = new Set<string>();
    for (const r of scopedBagRows) {
      if (r.bag.checkinStation) checkinStationsSet.add(r.bag.checkinStation);
      if (r.bag.checkinAgent) checkinAgentsSet.add(r.bag.checkinAgent);
    }

    return {
      flights: Array.from(flightsSet).sort(),
      origins: Array.from(originsSet).sort(),
      checkinStations: Array.from(checkinStationsSet).sort(),
      checkinAgents: Array.from(checkinAgentsSet).sort(),
    };
  }, [flightEntries, scopedBagRows]);

  // Pre-filter rows by station, agent & search term (shared with CXLD tab)
  const commonFilteredRows = useMemo(() => {
    const q = searchTerm.trim().toUpperCase();
    return scopedBagRows.filter((r) => {
      const b = r.bag;
      const p = r.pax;
      if (
        selectedCheckinStation !== "ALL" &&
        b.checkinStation !== selectedCheckinStation
      ) {
        return false;
      }
      if (
        selectedCheckinAgent !== "ALL" &&
        b.checkinAgent !== selectedCheckinAgent
      ) {
        return false;
      }
      if (q) {
        const resolvedCheckinAgent = b.checkinAgent
          ? resolveAgentName({
              compositeCode: b.checkinAgent,
              station: b.checkinStation || r.origin,
            })
          : "";
        const hay = [
          b.tag,
          `${b.carrier || "KP"} ${b.tag}`,
          b.destination || "",
          b.checkinAgent || "",
          resolvedCheckinAgent,
          b.checkinStation || "",
          b.statuses?.join(" ") || "",
          p.fullNameDisplay,
          p.pnr || "",
          p.seat || "",
          r.flightLabel,
          r.fullRouting || "",
          r.origin,
          r.destination,
          r.paxDestination || "",
          r.bagDestination || "",
          ...p.emdNumbers,
        ]
          .join(" ")
          .toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    scopedBagRows,
    selectedCheckinStation,
    selectedCheckinAgent,
    searchTerm,
    resolveAgentName,
  ]);

  // Quick badge counters over commonFilteredRows
  const quickCounts = useMemo(() => {
    let destMismatch = 0;
    let cxld = 0;
    let excessBag = 0;
    let uncovered = 0;
    let emdDiscrepancy = 0;
    let volSep = 0;
    let priority = 0;
    let missingWeight = 0;

    for (const r of commonFilteredRows) {
      const b = r.bag;
      if (r.hasDestMismatch) destMismatch++;
      if (b.isCancelled) {
        cxld++;
        continue;
      }
      if (b.isExcessMarked) excessBag++;
      if (r.dynamicCompliance === "ECART_NON_COUVERT") uncovered++;
      if (r.hasEmdDiscrepancy) emdDiscrepancy++;
      if (b.isVolSep) volSep++;
      if (b.isPriority) priority++;
      if (b.hasMissingWeight || b.weight <= 0) missingWeight++;
    }

    return {
      destMismatch,
      cxld,
      excessBag,
      uncovered,
      emdDiscrepancy,
      volSep,
      priority,
      missingWeight,
    };
  }, [commonFilteredRows]);

  const filteredBagRows = useMemo(() => {
    return commonFilteredRows
      .filter((r) => {
        const b = r.bag;
        const p = r.pax;
        const dynComp = r.dynamicCompliance || "CONFORME";

        if (bagStatusFilter === "CXLD" && !b.isCancelled) return false;
        if (bagStatusFilter === "DEST_MISMATCH" && !r.hasDestMismatch) {
          return false;
        }
        if (bagStatusFilter === "VOLSEP" && !b.isVolSep) return false;
        if (bagStatusFilter === "PRIORITY" && !b.isPriority) return false;
        if (
          bagStatusFilter === "EXCESS_BAG" &&
          !(b.isExcessMarked && !b.isCancelled)
        ) {
          return false;
        }
        if (bagStatusFilter === "HAS_PNR_BT" && !b.fromPnrBt) return false;
        if (bagStatusFilter === "NO_PNR_BT" && b.fromPnrBt) return false;
        if (
          bagStatusFilter === "MISSING_WEIGHT" &&
          !(b.hasMissingWeight || b.weight <= 0)
        ) {
          return false;
        }

        if (
          complianceFilter === "EXCESS_PAX" &&
          (b.isCancelled ||
            (!b.isExcessMarked &&
              dynComp !== "ECART_NON_COUVERT" &&
              dynComp !== "COUVERT_EMD"))
        ) {
          return false;
        }
        if (
          complianceFilter === "ECART_NON_COUVERT" &&
          (b.isCancelled || dynComp !== "ECART_NON_COUVERT")
        ) {
          return false;
        }
        if (
          complianceFilter === "COUVERT_EMD" &&
          (b.isCancelled || dynComp !== "COUVERT_EMD")
        ) {
          return false;
        }
        if (
          complianceFilter === "EMD_DISCREPANCY" &&
          (b.isCancelled || !r.hasEmdDiscrepancy)
        ) {
          return false;
        }
        if (complianceFilter === "INFANT" && !p.hasInfant) {
          return false;
        }

        return true;
      })
      .sort(
        (a, b) =>
          Number(Boolean(b.hasDestMismatch)) -
            Number(Boolean(a.hasDestMismatch)) ||
          Number(Boolean(b.bag.isCancelled)) -
            Number(Boolean(a.bag.isCancelled)) ||
          Number(Boolean(b.bag.isExcessMarked)) -
            Number(Boolean(a.bag.isExcessMarked)) ||
          (b.bag.weight || 0) - (a.bag.weight || 0) ||
          a.bagTag.localeCompare(b.bagTag)
      );
  }, [commonFilteredRows, bagStatusFilter, complianceFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredBagRows.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedBagRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredBagRows.slice(start, start + pageSize);
  }, [filteredBagRows, safePage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [
    dateFilterMode,
    effectiveSingleDate,
    orderedRangeStartIso,
    orderedRangeEndIso,
    selectedFlight,
    selectedOrigin,
    selectedCheckinStation,
    selectedCheckinAgent,
    bagStatusFilter,
    complianceFilter,
    searchTerm,
  ]);

  const activeSelectedRow = useMemo(() => {
    if (!selectedBagId) return null;
    return scopedBagRows.find((r) => r.id === selectedBagId) || null;
  }, [selectedBagId, scopedBagRows]);

  // Dynamic KPI & Analytics aggregations (excluding cancelled bags from excess, gaps, compliance & weight)
  const summary = useMemo(() => {
    let activeBags = 0;
    let totalWeightKg = 0;
    let cancelledBags = 0;
    let volSepBags = 0;
    let priorityBags = 0;
    let excessPieces = 0;
    let excessWeightKg = 0;
    let withPnrBtCount = 0;
    let destMismatchCount = 0;
    let emdDiscrepancyCount = 0;

    const paxFlightMap = new Map<string, BagItemAuditRow>();
    const destMismatchStnAcc = new Map<string, number>();

    const stationAcc = new Map<
      string,
      {
        station: string;
        flightIds: Set<string>;
        paxKeys: Set<string>;
        infantPax: number;
        coveredEmdPax: number;
        uncoveredExcessPax: number;
        totalBags: number;
        activeBags: number;
        excessPieces: number;
        excessWeightKg: number;
        cancelledBags: number;
        volSepBags: number;
        priorityBags: number;
        totalWeightKg: number;
      }
    >();
    const flightAcc = new Map<
      string,
      {
        flight: string;
        activeBags: number;
        totalWeightKg: number;
        excessPieces: number;
        excessWeightKg: number;
        cancelledBags: number;
      }
    >();
    const dailyAcc = new Map<
      string,
      {
        dateKey: string;
        sortOrder: number;
        activeBags: number;
        totalWeightKg: number;
        excessPieces: number;
        cancelledBags: number;
      }
    >();

    for (const r of filteredBagRows) {
      const b = r.bag;
      const paxKey = `${r.flightId}-${r.pax.id}`;
      const dynComp = r.dynamicCompliance || "CONFORME";

      if (b.fromPnrBt) withPnrBtCount++;

      const stKey = b.checkinStation || r.origin || "N/D";
      if (r.hasDestMismatch) {
        destMismatchCount++;
        destMismatchStnAcc.set(stKey, (destMismatchStnAcc.get(stKey) || 0) + 1);
      }

      const isCxl = Boolean(b.isCancelled);
      const isEx = Boolean(b.isExcessMarked && !isCxl);
      const wt = !isCxl ? b.weight || 0 : 0;

      if (isCxl) {
        cancelledBags++;
      } else {
        if (!paxFlightMap.has(paxKey)) {
          paxFlightMap.set(paxKey, r);
          if (r.hasEmdDiscrepancy) emdDiscrepancyCount++;
        }
        activeBags++;
        totalWeightKg += wt;
        if (b.isVolSep) volSepBags++;
        if (b.isPriority) priorityBags++;
        if (isEx) {
          excessPieces++;
          excessWeightKg += wt;
        }
      }

      const stBucket = stationAcc.get(stKey) || {
        station: stKey,
        flightIds: new Set<string>(),
        paxKeys: new Set<string>(),
        infantPax: 0,
        coveredEmdPax: 0,
        uncoveredExcessPax: 0,
        totalBags: 0,
        activeBags: 0,
        excessPieces: 0,
        excessWeightKg: 0,
        cancelledBags: 0,
        volSepBags: 0,
        priorityBags: 0,
        totalWeightKg: 0,
      };
      if (isCxl) {
        stBucket.cancelledBags++;
      } else {
        stBucket.flightIds.add(r.flightId);
        stBucket.totalBags++;
        if (!stBucket.paxKeys.has(paxKey)) {
          stBucket.paxKeys.add(paxKey);
          if (r.pax.hasInfant) stBucket.infantPax++;
          if (dynComp === "COUVERT_EMD") {
            stBucket.coveredEmdPax++;
          } else if (dynComp === "ECART_NON_COUVERT") {
            stBucket.uncoveredExcessPax++;
          }
        }
        stBucket.activeBags++;
        stBucket.totalWeightKg += wt;
        if (isEx) {
          stBucket.excessPieces++;
          stBucket.excessWeightKg += wt;
        }
        if (b.isVolSep) stBucket.volSepBags++;
        if (b.isPriority) stBucket.priorityBags++;
      }
      stationAcc.set(stKey, stBucket);

      const flKey = `${r.flightLabel} · ${r.date}`;
      const flBucket = flightAcc.get(flKey) || {
        flight: flKey,
        activeBags: 0,
        totalWeightKg: 0,
        excessPieces: 0,
        excessWeightKg: 0,
        cancelledBags: 0,
      };
      if (isCxl) flBucket.cancelledBags++;
      else {
        flBucket.activeBags++;
        flBucket.totalWeightKg += wt;
      }
      if (isEx) {
        flBucket.excessPieces++;
        flBucket.excessWeightKg += wt;
      }
      flightAcc.set(flKey, flBucket);

      const dBucket = dailyAcc.get(r.date) || {
        dateKey: r.date,
        sortOrder: r.dateSortOrder,
        activeBags: 0,
        totalWeightKg: 0,
        excessPieces: 0,
        cancelledBags: 0,
      };
      if (isCxl) dBucket.cancelledBags++;
      else {
        dBucket.activeBags++;
        dBucket.totalWeightKg += wt;
      }
      if (isEx) dBucket.excessPieces++;
      dailyAcc.set(r.date, dBucket);
    }

    let uncoveredExcessPax = 0;
    let coveredEmdPax = 0;
    let compliantPax = 0;
    let infantPax = 0;

    for (const r of paxFlightMap.values()) {
      const dynComp = r.dynamicCompliance || "CONFORME";
      if (r.pax.hasInfant) infantPax++;
      if (dynComp === "ECART_NON_COUVERT") {
        uncoveredExcessPax++;
      } else if (dynComp === "COUVERT_EMD") {
        coveredEmdPax++;
      } else {
        compliantPax++;
      }
    }

    const stationSummaryRows: BagStationSummaryRow[] = Array.from(
      stationAcc.values()
    )
      .map((s) => ({
        station: s.station,
        flightsCount: s.flightIds.size,
        paxCount: s.paxKeys.size,
        totalBags: s.totalBags,
        activeBags: s.activeBags,
        cancelledBags: s.cancelledBags,
        volSepBags: s.volSepBags,
        priorityBags: s.priorityBags,
        totalWeightKg: s.totalWeightKg,
        excessPieces: s.excessPieces,
        excessWeightKg: s.excessWeightKg,
        infantPax: s.infantPax,
        coveredEmdPax: s.coveredEmdPax,
        uncoveredExcessPax: s.uncoveredExcessPax,
      }))
      .sort(
        (a, b) =>
          b.totalWeightKg - a.totalWeightKg ||
          b.activeBags - a.activeBags ||
          a.station.localeCompare(b.station)
      );

    const stationChart = stationSummaryRows.map((s) => ({
      station: s.station,
      activeBags: s.activeBags,
      excessPieces: s.excessPieces,
      cancelledBags: s.cancelledBags,
      volSepBags: s.volSepBags,
      totalWeightKg: s.totalWeightKg,
    }));

    const cancelledByStationChart = stationSummaryRows
      .filter((s) => s.cancelledBags > 0)
      .sort(
        (a, b) =>
          b.cancelledBags - a.cancelledBags ||
          b.totalBags - a.totalBags ||
          a.station.localeCompare(b.station)
      )
      .map((s) => ({
        station: s.station,
        cancelledBags: s.cancelledBags,
        totalBags: s.totalBags,
      }));

    const destMismatchByStationChart = Array.from(destMismatchStnAcc.entries())
      .map(([station, mismatchCount]) => ({ station, mismatchCount }))
      .sort(
        (a, b) =>
          b.mismatchCount - a.mismatchCount || a.station.localeCompare(b.station)
      );

    const flightChart = Array.from(flightAcc.values()).sort(
      (a, b) =>
        b.totalWeightKg - a.totalWeightKg ||
        b.excessPieces - a.excessPieces ||
        a.flight.localeCompare(b.flight)
    );
    const dailyChart = Array.from(dailyAcc.values()).sort(
      (a, b) => a.sortOrder - b.sortOrder
    );

    const normalActiveBags = Math.max(
      0,
      activeBags - volSepBags - priorityBags
    );

    const statusPie = [
      {
        name: pick("Actifs Standards", "Standard Active"),
        value: normalActiveBags,
        color: "#10B981",
      },
      { name: "CXLD", value: cancelledBags, color: "#E11D48" },
      { name: "VOLSEP", value: volSepBags, color: "#F59E0B" },
      { name: "PRIORITY", value: priorityBags, color: "#0EA5E9" },
    ].filter((s) => s.value > 0);

    const compliancePie = [
      {
        name: pick("Conforme Franchise", "Compliant"),
        value: compliantPax,
        color: "#10B981",
      },
      {
        name: pick("Couvert EMD", "EMD Covered"),
        value: coveredEmdPax,
        color: "#0EA5E9",
      },
      {
        name: pick("Écart sans EMD", "Uncovered Excess"),
        value: uncoveredExcessPax,
        color: "#E11D48",
      },
    ].filter((s) => s.value > 0);

    return {
      paxWithBags: paxFlightMap.size,
      totalBagsCount: activeBags,
      activeBags,
      totalWeightKg,
      cancelledBags,
      volSepBags,
      priorityBags,
      excessPieces,
      excessWeightKg,
      uncoveredExcessPax,
      coveredEmdPax,
      emdDiscrepancyCount,
      destMismatchCount,
      infantPax,
      withPnrBtCount,
      stationSummaryRows,
      stationChart,
      cancelledByStationChart,
      destMismatchByStationChart,
      flightChart,
      dailyChart,
      statusPie,
      compliancePie,
    };
  }, [filteredBagRows, pick]);

  // Distinct PNRs for request file export
  const uniquePnrsInSelection = useMemo(() => {
    const hasBagSpecificFilter =
      selectedCheckinStation !== "ALL" ||
      selectedCheckinAgent !== "ALL" ||
      bagStatusFilter !== "ALL" ||
      complianceFilter !== "ALL";

    if (hasBagSpecificFilter) {
      const set = new Set<string>();
      for (const r of filteredBagRows) {
        const p = normalizePnrCode(r.pax.pnr);
        if (p.length >= 5) set.add(p);
      }
      return Array.from(set).sort();
    }

    const q = searchTerm.trim().toUpperCase();
    const set = new Set<string>();
    for (const fe of scopedFlightEntries) {
      for (const pax of fe.flight.passengers) {
        const pnr = normalizePnrCode(pax.pnr);
        if (pnr.length < 5) continue;
        if (q) {
          const hay = [
            pax.fullNameDisplay,
            pnr,
            pax.seat || "",
            fe.flightLabel,
            fe.flight.origin,
            pax.destination || "",
            ...(pax.emdNumbers || []),
            ...(pax.bags || []).map((b) => b.tag),
          ]
            .join(" ")
            .toUpperCase();
          if (!hay.includes(q)) continue;
        }
        set.add(pnr);
      }
    }
    return Array.from(set).sort();
  }, [
    scopedFlightEntries,
    filteredBagRows,
    selectedCheckinStation,
    selectedCheckinAgent,
    bagStatusFilter,
    complianceFilter,
    searchTerm,
  ]);

  // Missing imported baggage details audit across all distinct PNRs
  const missingBtAudit = useMemo(() => {
    interface MutableGroup {
      key: string;
      pnr: string;
      isValidPnr: boolean;
      hasAnyPnrBtRecord: boolean;
      hasManifestBags: boolean;
      passengers: Set<string>;
      flights: Set<string>;
      dates: Set<string>;
      origins: Set<string>;
      destinations: Set<string>;
      missingTags: Set<string>;
      declaredFallbackCount: number;
      missingWeightCount: number;
      knownWeightKg: number;
      hasExcess: boolean;
    }

    const ensureGroup = (
      groups: Map<string, MutableGroup>,
      key: string,
      pnr: string,
      isValidPnr: boolean,
      hasAnyPnrBtRecord: boolean
    ): MutableGroup => {
      let g = groups.get(key);
      if (!g) {
        g = {
          key,
          pnr,
          isValidPnr,
          hasAnyPnrBtRecord,
          hasManifestBags: false,
          passengers: new Set(),
          flights: new Set(),
          dates: new Set(),
          origins: new Set(),
          destinations: new Set(),
          missingTags: new Set(),
          declaredFallbackCount: 0,
          missingWeightCount: 0,
          knownWeightKg: 0,
          hasExcess: false,
        };
        groups.set(key, g);
      }
      return g;
    };

    const groups = new Map<string, MutableGroup>();
    const pnrTotalTags = new Map<string, Set<string>>();
    const allDistinctPnrs = new Set<string>();
    const importedDistinctPnrsSet = new Set<string>();
    let totalScopedBags = 0;
    let importedScopedBags = 0;

    for (const r of scopedBagRows) {
      totalScopedBags += 1;
      const pnr = normalizePnrCode(r.pax.pnr);
      const isValidPnr = pnr.length >= 5;
      const key = isValidPnr
        ? pnr
        : `__NO_PNR__:${(r.pax.fullNameDisplay || r.bag.tag)
            .trim()
            .toUpperCase()}`;

      if (!pnrTotalTags.has(key)) pnrTotalTags.set(key, new Set());
      if (r.bag.tag) pnrTotalTags.get(key)!.add(r.bag.tag);

      if (r.bag.fromPnrBt) {
        importedScopedBags += 1;
        continue;
      }

      const g = ensureGroup(
        groups,
        key,
        pnr,
        isValidPnr,
        isValidPnr && Boolean(bagDetailsMap[pnr])
      );
      g.hasManifestBags = true;
      if (r.pax.fullNameDisplay) g.passengers.add(r.pax.fullNameDisplay);
      if (r.flightLabel) g.flights.add(r.flightLabel);
      if (r.date) g.dates.add(r.date);
      if (r.origin) g.origins.add(r.origin);
      if (r.destination) g.destinations.add(r.destination);
      if (r.bag.tag) g.missingTags.add(r.bag.tag);
      if (r.bag.hasMissingWeight || r.bag.weight <= 0) {
        g.missingWeightCount += 1;
      } else {
        g.knownWeightKg += r.bag.weight;
      }
      if (
        !r.bag.isCancelled &&
        (r.bag.isExcessMarked ||
          r.dynamicCompliance === "ECART_NON_COUVERT" ||
          r.dynamicCompliance === "COUVERT_EMD")
      ) {
        g.hasExcess = true;
      }
    }

    for (const fe of scopedFlightEntries) {
      for (const pax of fe.flight.passengers) {
        const pnr = normalizePnrCode(pax.pnr);
        const isValidPnr = pnr.length >= 5;
        const hasImportedRecord = isValidPnr && Boolean(bagDetailsMap[pnr]);

        if (isValidPnr) {
          allDistinctPnrs.add(pnr);
          if (hasImportedRecord) importedDistinctPnrsSet.add(pnr);
        }

        const declared = Math.max(
          pax.bagsDeclaredCount || 0,
          pax.bagsTotalDeclaredLine?.count || 0
        );
        const hasTagOnManifest = Boolean(pax.bags && pax.bags.length > 0);
        const hasBagEvidence = declared > 0 || (pax.totalBagWeight || 0) > 0;

        if (hasImportedRecord) {
          const existing = groups.get(pnr);
          if (existing && pax.fullNameDisplay) {
            existing.passengers.add(pax.fullNameDisplay);
          }
          continue;
        }

        if (!isValidPnr && !hasBagEvidence && !hasTagOnManifest) continue;

        const key = isValidPnr
          ? pnr
          : `__NO_PNR__:${(pax.fullNameDisplay || fe.flightLabel)
              .trim()
              .toUpperCase()}`;
        const g = ensureGroup(groups, key, pnr, isValidPnr, false);

        if (pax.fullNameDisplay) g.passengers.add(pax.fullNameDisplay);
        if (fe.flightLabel) g.flights.add(fe.flightLabel);
        if (fe.dateNorm) g.dates.add(fe.dateNorm);
        if (fe.flight.origin) g.origins.add(fe.flight.origin);
        if (pax.destination || fe.flight.primaryDestination) {
          g.destinations.add(pax.destination || fe.flight.primaryDestination);
        }

        if (hasBagEvidence && !hasTagOnManifest) {
          g.hasManifestBags = true;
          g.declaredFallbackCount = Math.max(
            g.declaredFallbackCount,
            declared || 1
          );
          if ((pax.totalBagWeight || 0) <= 0) {
            g.missingWeightCount += declared || 1;
          } else {
            g.knownWeightKg += pax.totalBagWeight || 0;
          }
        }
        if (
          hasBagEvidence &&
          (pax.baggageCompliance === "ECART_NON_COUVERT" ||
            pax.baggageCompliance === "COUVERT_EMD")
        ) {
          g.hasExcess = true;
        }
      }
    }

    const rows: MissingBtAuditRow[] = Array.from(groups.values())
      .map((g) => {
        const totalTagsForKey = pnrTotalTags.get(g.key)?.size || 0;
        const missingBagsCount =
          g.missingTags.size > 0 ? g.missingTags.size : g.declaredFallbackCount;
        const totalBagsCount = Math.max(totalTagsForKey, missingBagsCount);
        const status: "PNR_ABSENT" | "TAG_PARTIAL" = g.hasAnyPnrBtRecord
          ? "TAG_PARTIAL"
          : "PNR_ABSENT";
        return {
          key: g.key,
          pnr: g.pnr,
          isValidPnr: g.isValidPnr,
          status,
          hasManifestBags: g.hasManifestBags,
          passengers: Array.from(g.passengers).sort(),
          flights: Array.from(g.flights).sort(),
          dates: Array.from(g.dates).sort(),
          origins: Array.from(g.origins).sort(),
          destinations: Array.from(g.destinations).sort(),
          tags: Array.from(g.missingTags).sort(),
          missingBagsCount,
          totalBagsCount,
          missingWeightCount: g.missingWeightCount,
          knownWeightKg: Math.round(g.knownWeightKg),
          hasExcess: g.hasExcess,
        };
      })
      .sort((a, b) => {
        if (a.isValidPnr !== b.isValidPnr) return a.isValidPnr ? -1 : 1;
        if (a.hasManifestBags !== b.hasManifestBags) {
          return a.hasManifestBags ? -1 : 1;
        }
        if (b.missingBagsCount !== a.missingBagsCount) {
          return b.missingBagsCount - a.missingBagsCount;
        }
        return (a.pnr || a.key).localeCompare(b.pnr || b.key);
      });

    const missingScopedBags = Math.max(0, totalScopedBags - importedScopedBags);
    const coveragePct =
      totalScopedBags > 0
        ? Number(((importedScopedBags / totalScopedBags) * 100).toFixed(1))
        : 100;
    const totalDistinctPnrs = allDistinctPnrs.size;
    const importedDistinctPnrs = importedDistinctPnrsSet.size;
    const pnrCoveragePct =
      totalDistinctPnrs > 0
        ? Number(((importedDistinctPnrs / totalDistinctPnrs) * 100).toFixed(1))
        : 100;
    const validMissingPnrsCount = rows.filter((r) => r.isValidPnr).length;
    const pnrAbsentCount = rows.filter((r) => r.status === "PNR_ABSENT").length;
    const tagPartialCount = rows.filter((r) => r.status === "TAG_PARTIAL").length;
    const noManifestBagsPnrsCount = rows.filter(
      (r) => !r.hasManifestBags
    ).length;
    const missingWeightPnrsCount = rows.filter(
      (r) => r.missingWeightCount > 0
    ).length;
    const excessPnrsCount = rows.filter((r) => r.hasExcess).length;
    const impactedOrigins = new Set(rows.flatMap((r) => r.origins));
    const impactedFlights = new Set(rows.flatMap((r) => r.flights));

    return {
      rows,
      summary: {
        totalScopedBags,
        importedScopedBags,
        missingScopedBags,
        coveragePct,
        totalDistinctPnrs,
        importedDistinctPnrs,
        pnrCoveragePct,
        validMissingPnrsCount,
        pnrAbsentCount,
        tagPartialCount,
        noManifestBagsPnrsCount,
        missingWeightPnrsCount,
        excessPnrsCount,
        impactedOriginsCount: impactedOrigins.size,
        impactedFlightsCount: impactedFlights.size,
      },
    };
  }, [scopedBagRows, scopedFlightEntries, bagDetailsMap]);

  const filteredMissingBtRows = useMemo(() => {
    const q = searchTerm.trim().toUpperCase();
    return missingBtAudit.rows.filter((r) => {
      if (missingFilterMode === "PNR_ABSENT" && r.status !== "PNR_ABSENT") {
        return false;
      }
      if (missingFilterMode === "TAG_PARTIAL" && r.status !== "TAG_PARTIAL") {
        return false;
      }
      if (missingFilterMode === "NO_MANIFEST_BAG" && r.hasManifestBags) {
        return false;
      }
      if (
        missingFilterMode === "MISSING_WEIGHT" &&
        r.missingWeightCount <= 0
      ) {
        return false;
      }
      if (missingFilterMode === "EXCESS_ONLY" && !r.hasExcess) {
        return false;
      }
      if (q) {
        const hay = [
          r.pnr,
          ...r.passengers,
          ...r.flights,
          ...r.dates,
          ...r.origins,
          ...r.destinations,
          ...r.tags,
        ]
          .join(" ")
          .toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [missingBtAudit.rows, missingFilterMode, searchTerm]);

  useEffect(() => {
    setMissingPage(1);
  }, [
    dateFilterMode,
    effectiveSingleDate,
    orderedRangeStartIso,
    orderedRangeEndIso,
    selectedFlight,
    selectedOrigin,
    missingFilterMode,
    searchTerm,
  ]);

  const paginatedMissingBtRows = useMemo(() => {
    const start = (missingPage - 1) * missingPageSize;
    return filteredMissingBtRows.slice(start, start + missingPageSize);
  }, [filteredMissingBtRows, missingPage, missingPageSize]);

  const filteredValidMissingPnrs = useMemo(
    () =>
      Array.from(
        new Set(
          filteredMissingBtRows.filter((r) => r.isValidPnr).map((r) => r.pnr)
        )
      ).sort(),
    [filteredMissingBtRows]
  );

  const missingBtTargetPnrs = useMemo(() => {
    if (selectedMissingPnrs.size === 0) return filteredValidMissingPnrs;
    return filteredValidMissingPnrs.filter((pnr) =>
      selectedMissingPnrs.has(pnr)
    );
  }, [filteredValidMissingPnrs, selectedMissingPnrs]);

  const missingPreviewText = useMemo(
    () => generatePnrBtWincmdText(missingBtTargetPnrs),
    [missingBtTargetPnrs]
  );

  const allFilteredValidSelected =
    filteredValidMissingPnrs.length > 0 &&
    filteredValidMissingPnrs.every((pnr) => selectedMissingPnrs.has(pnr));

  const isMultiDateSelected = useMemo(() => {
    if (dateFilterMode === "RANGE") {
      return (
        Boolean(
          orderedRangeStartIso &&
            orderedRangeEndIso &&
            orderedRangeStartIso !== orderedRangeEndIso
        ) || summary.dailyChart.length > 1
      );
    }
    if (dateFilterMode === "ALL") {
      return availableDates.length > 1 || summary.dailyChart.length > 1;
    }
    return summary.dailyChart.length > 1;
  }, [
    dateFilterMode,
    orderedRangeStartIso,
    orderedRangeEndIso,
    availableDates.length,
    summary.dailyChart.length,
  ]);

  const scopeLabel = useMemo(() => {
    if (dateFilterMode === "SINGLE" && effectiveSingleDate !== "ALL") {
      return effectiveSingleDate;
    }
    if (
      dateFilterMode === "RANGE" &&
      orderedRangeStartIso &&
      orderedRangeEndIso
    ) {
      const startDcs =
        isoToDcsDate(orderedRangeStartIso) || orderedRangeStartIso;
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
  const handleCopySingleBag = async (tag: string) => {
    await navigator.clipboard.writeText(tag);
    setCopiedBagTag(tag);
    setTimeout(() => setCopiedBagTag(null), 1500);
  };

  const handleDownloadRequests = () => {
    if (uniquePnrsInSelection.length === 0) {
      setFeedbackMessage({
        type: "error",
        text: pick(
          "Aucun code PNR valide dans la sélection.",
          "No valid PNR codes in selection."
        ),
      });
      return;
    }
    const { totalCommands, filesCount } = downloadPnrBtWincmdAnsi(
      uniquePnrsInSelection,
      scopeLabel,
      1300
    );
    setFeedbackMessage({
      type: "success",
      text: pick(
        `${totalCommands} requête(s) bagages exportée(s) en ${filesCount} fichier(s) (max 1300/fichier).`,
        `${totalCommands} baggage request(s) exported across ${filesCount} file(s) (max 1300/file).`
      ),
    });
  };

  const handleCopyRequests = async () => {
    const txt = generatePnrBtWincmdText(uniquePnrsInSelection);
    if (!txt) {
      setFeedbackMessage({
        type: "error",
        text: pick("Aucun PNR à copier.", "No PNRs to copy."),
      });
      return;
    }
    await navigator.clipboard.writeText(txt);
    setCopiedRequests(true);
    setTimeout(() => setCopiedRequests(false), 1800);
    setFeedbackMessage({
      type: "info",
      text: pick(
        `${uniquePnrsInSelection.length} requête(s) copiée(s).`,
        `${uniquePnrsInSelection.length} request(s) copied.`
      ),
    });
  };

  const handleDownloadMissingRequests = () => {
    if (missingBtTargetPnrs.length === 0) {
      setFeedbackMessage({
        type: "error",
        text: pick(
          "Aucun PNR valide manquant à extraire.",
          "No valid missing PNRs to export."
        ),
      });
      return;
    }
    const { totalCommands, filesCount } = downloadPnrBtWincmdAnsi(
      missingBtTargetPnrs,
      `${scopeLabel}_MANQUANTS`,
      1300
    );
    setFeedbackMessage({
      type: "success",
      text: pick(
        `${totalCommands} requête(s) pour dossiers manquants exportée(s) en ${filesCount} fichier(s) (max 1300/fichier).`,
        `${totalCommands} request(s) for missing records exported across ${filesCount} file(s) (max 1300/file).`
      ),
    });
  };

  const handleCopyMissingRequests = async () => {
    if (!missingPreviewText) {
      setFeedbackMessage({
        type: "error",
        text: pick("Aucune requête à copier.", "No requests to copy."),
      });
      return;
    }
    await navigator.clipboard.writeText(missingPreviewText);
    setCopiedMissingRequests(true);
    setTimeout(() => setCopiedMissingRequests(false), 1800);
    setFeedbackMessage({
      type: "info",
      text: pick(
        `${missingBtTargetPnrs.length} requête(s) pour dossiers manquants copiée(s).`,
        `${missingBtTargetPnrs.length} request(s) for missing records copied.`
      ),
    });
  };

  const handleCopySinglePnrRequest = async (pnr: string) => {
    await navigator.clipboard.writeText(generatePnrBtWincmdCommand(pnr));
    setCopiedSinglePnr(pnr);
    setTimeout(() => setCopiedSinglePnr(null), 1500);
  };

  const handleToggleMissingPnr = (pnr: string) => {
    setSelectedMissingPnrs((prev) => {
      const next = new Set(prev);
      if (next.has(pnr)) next.delete(pnr);
      else next.add(pnr);
      return next;
    });
  };

  const handleToggleSelectAllMissing = () => {
    if (allFilteredValidSelected) {
      setSelectedMissingPnrs((prev) => {
        const next = new Set(prev);
        for (const pnr of filteredValidMissingPnrs) next.delete(pnr);
        return next;
      });
    } else {
      setSelectedMissingPnrs((prev) => {
        const next = new Set(prev);
        for (const pnr of filteredValidMissingPnrs) next.add(pnr);
        return next;
      });
    }
  };

  const handleImportBagDetailFiles = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const allParsed: PnrBagCheckinRecord[] = [];
    let cancelledSum = 0;
    let volSepSum = 0;
    let bagsSum = 0;

    try {
      for (let i = 0; i < files.length; i++) {
        const text = await files[i].text();
        const res = parsePnrBtOutputFile(text);
        allParsed.push(...res.records);
        cancelledSum += res.cancelledCount;
        volSepSum += res.volSepCount;
        bagsSum += res.bagsParsedCount;
      }
      if (allParsed.length === 0) {
        setFeedbackMessage({
          type: "error",
          text: pick(
            "Aucun détail bagages valide détecté.",
            "No valid baggage detail blocks detected."
          ),
        });
      } else {
        onImportBagDetails(allParsed);
        setFeedbackMessage({
          type: "success",
          text: pick(
            `${allParsed.length} dossier(s) bagages importé(s) (${bagsSum} bagages · ${cancelledSum} annulés · ${volSepSum} VOLSEP).`,
            `${allParsed.length} baggage record(s) imported (${bagsSum} bags · ${cancelledSum} cancelled · ${volSepSum} VOLSEP).`
          ),
        });
      }
    } catch {
      setFeedbackMessage({
        type: "error",
        text: pick(
          "Erreur de lecture du fichier de détails bagages.",
          "Error reading baggage details file."
        ),
      });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleResetFilters = () => {
    setSelectedFlight("ALL");
    setSelectedOrigin("ALL");
    setSelectedCheckinStation("ALL");
    setSelectedCheckinAgent("ALL");
    setBagStatusFilter("ALL");
    setComplianceFilter("ALL");
    setSearchTerm("");
  };

  const pnrBtCount = Object.keys(bagDetailsMap).length;
  const hasActiveFilters =
    selectedFlight !== "ALL" ||
    selectedOrigin !== "ALL" ||
    selectedCheckinStation !== "ALL" ||
    selectedCheckinAgent !== "ALL" ||
    bagStatusFilter !== "ALL" ||
    complianceFilter !== "ALL" ||
    searchTerm !== "";

  return (
    <div className="space-y-5">
      {/* Top Action & Filter Bar */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-3.5 sm:p-4 shadow-xs space-y-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
          {/* Sub-menu Tabs */}
          <div className="inline-flex flex-wrap sm:flex-nowrap bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] p-0.5 rounded-xl shrink-0 self-start">
            <button
              type="button"
              onClick={() => handleSelectViewMode("LIST")}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                viewMode === "LIST"
                  ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                  : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#4C2812]"
              }`}
            >
              {isViewTransitioning && viewMode === "LIST" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Luggage className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{pick("Bagages & Excédents", "Baggage & Excess")}</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectViewMode("CXLD")}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                viewMode === "CXLD"
                  ? "bg-rose-700 text-white shadow-xs"
                  : "text-[#6E472B] dark:text-[#DECAB1] hover:text-rose-700"
              }`}
            >
              {isViewTransitioning && viewMode === "CXLD" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{pick("Supprimés (CXLD)", "Cancelled (CXLD)")}</span>
              {quickCounts.cxld > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] leading-none font-mono font-extrabold tabular-nums ${
                    viewMode === "CXLD"
                      ? "bg-white/20 text-white"
                      : "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                  }`}
                >
                  {quickCounts.cxld}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleSelectViewMode("ANALYTICS")}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                viewMode === "ANALYTICS"
                  ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                  : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#4C2812]"
              }`}
            >
              {isViewTransitioning && viewMode === "ANALYTICS" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <TrendingUp className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{pick("Analyse & Graphiques", "Analytics & Charts")}</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectViewMode("MISSING_BT")}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                viewMode === "MISSING_BT"
                  ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                  : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#4C2812]"
              }`}
            >
              {isViewTransitioning && viewMode === "MISSING_BT" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <FileWarning className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{pick("Détails Manquants", "Missing Details")}</span>
              {missingBtAudit.summary.validMissingPnrsCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] leading-none font-mono font-extrabold tabular-nums ${
                    viewMode === "MISSING_BT"
                      ? "bg-[#F7BA42]/20 text-[#F7BA42] dark:bg-[#1F1209]/20 dark:text-[#1F1209]"
                      : "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                  }`}
                >
                  {missingBtAudit.summary.validMissingPnrsCount}
                </span>
              )}
            </button>
          </div>

          {/* Right Toolbar */}
          <div className="flex flex-wrap items-center gap-1.5 xl:justify-end">
            <button
              type="button"
              onClick={handleDownloadRequests}
              disabled={uniquePnrsInSelection.length === 0}
              title={pick(
                "Exporter le fichier de requêtes bagages (.txt)",
                "Export baggage requests file (.txt)"
              )}
              className="px-2.5 py-1.5 rounded-lg bg-[#4C2812] hover:bg-[#321B0A] dark:bg-[#E89C1D] dark:hover:bg-[#d98e14] text-[#F7BA42] dark:text-[#1F1209] font-bold text-[11px] inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:opacity-45 whitespace-nowrap"
            >
              <Terminal className="w-3 h-3 shrink-0" />
              <span>
                {pick("Exporter", "Export")} ({uniquePnrsInSelection.length})
              </span>
            </button>

            <button
              type="button"
              onClick={handleCopyRequests}
              disabled={uniquePnrsInSelection.length === 0}
              title={pick(
                "Copier les requêtes bagages",
                "Copy baggage requests"
              )}
              className="px-2.5 py-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[#4C2812] dark:text-[#F7BA42] font-semibold text-[11px] inline-flex items-center gap-1 hover:bg-[#E89C1D]/15 transition cursor-pointer disabled:opacity-45 whitespace-nowrap"
            >
              {copiedRequests ? (
                <Check className="w-3 h-3 text-emerald-600 shrink-0" />
              ) : (
                <Copy className="w-3 h-3 shrink-0" />
              )}
              <span>{pick("Copier", "Copy")}</span>
            </button>

            <label
              title={pick(
                "Importer un fichier de détails bagages (.txt)",
                "Import baggage details file (.txt)"
              )}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold inline-flex items-center gap-1 shadow-xs cursor-pointer transition whitespace-nowrap"
            >
              <Upload className="w-3 h-3 shrink-0" />
              <span>{pick("Importer (.txt)", "Import (.txt)")}</span>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".txt,.log,.dat,.out"
                onChange={handleImportBagDetailFiles}
                className="hidden"
              />
            </label>

            {filteredBagRows.length > 0 && (
              <>
                <span className="hidden sm:block h-5 w-px bg-[#E6D7C3] dark:bg-[#4C2812] mx-0.5 shrink-0" />
                <button
                  type="button"
                  onClick={() =>
                    exportBagExcessStationSummaryToPDF({
                      stations: summary.stationSummaryRows,
                      scopeLabel,
                      language: locale === "fr-FR" ? "fr" : "en",
                    })
                  }
                  title={pick(
                    "Rapport Stations (PDF)",
                    "Station Report (PDF)"
                  )}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#E89C1D]/15 text-[#4C2812] dark:text-[#F7BA42] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <FileText className="w-3 h-3 text-[#E89C1D] shrink-0" />
                  <span>{pick("Stations PDF", "Stations PDF")}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportBagExcessListToPDF({
                      rows: filteredBagRows,
                      scopeLabel,
                      language: locale === "fr-FR" ? "fr" : "en",
                    })
                  }
                  title={pick("Exporter la liste en PDF", "Export list to PDF")}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] hover:bg-[#FAF7F2] text-[#4C2812] dark:text-[#FAF7F2] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <FileText className="w-3 h-3 text-rose-600 shrink-0" />
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportBagExcessListToExcel({
                      rows: filteredBagRows,
                      language: locale === "fr-FR" ? "fr" : "en",
                    })
                  }
                  title={pick(
                    "Exporter la liste en Excel",
                    "Export list to Excel"
                  )}
                  className="px-2.5 py-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] hover:bg-[#FAF7F2] text-[#4C2812] dark:text-[#FAF7F2] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3 h-3 text-emerald-600 shrink-0" />
                  <span>Excel</span>
                </button>
              </>
            )}

            {pnrBtCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  onClearBagDetails();
                  setFeedbackMessage({
                    type: "info",
                    text: pick(
                      "Détails bagages effacés.",
                      "Baggage details cleared."
                    ),
                  });
                }}
                title={pick(
                  "Effacer les détails bagages importés",
                  "Clear imported baggage details"
                )}
                className="p-1.5 rounded-lg border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Date Filter + Multi-criteria Filter Bar */}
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
                  <option value="ALL">
                    {pick("Toutes dates", "All Dates")}
                  </option>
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

            <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1] flex items-center gap-2">
              <span>
                {pick("Détails bagages :", "Baggage details:")}{" "}
                <strong className="text-[#4C2812] dark:text-[#F7BA42]">
                  {missingBtAudit.summary.importedDistinctPnrs}/
                  {missingBtAudit.summary.totalDistinctPnrs} PNR
                </strong>{" "}
                ·{" "}
                <strong className="text-emerald-700 dark:text-emerald-400">
                  {summary.withPnrBtCount}/{filteredBagRows.length}
                </strong>{" "}
                {pick("bagages", "bags")}
              </span>
            </div>
          </div>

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
                {pick("Départ : Toutes", "Origin: All")}
              </option>
              {filterOptions.origins.map((st) => (
                <option key={st} value={st}>
                  {pick("Départ :", "Origin:")} {st}
                </option>
              ))}
            </select>

            {viewMode !== "MISSING_BT" && (
              <>
                <select
                  value={selectedCheckinStation}
                  onChange={(e) => setSelectedCheckinStation(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2]"
                >
                  <option value="ALL">
                    {pick(
                      `Station Enreg. (${filterOptions.checkinStations.length})`,
                      `Check-in Stn (${filterOptions.checkinStations.length})`
                    )}
                  </option>
                  {filterOptions.checkinStations.map((st) => (
                    <option key={st} value={st}>
                      BY {st}
                    </option>
                  ))}
                </select>

                <select
                  value={selectedCheckinAgent}
                  onChange={(e) => setSelectedCheckinAgent(e.target.value)}
                  className="px-2.5 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2]"
                >
                  <option value="ALL">
                    {pick(
                      `Agent Enreg. (${filterOptions.checkinAgents.length})`,
                      `Check-in Agent (${filterOptions.checkinAgents.length})`
                    )}
                  </option>
                  {filterOptions.checkinAgents.map((ag) => {
                    const name = resolveAgentName({ compositeCode: ag });
                    return (
                      <option key={ag} value={ag}>
                        {name !== ag ? `${name} (${ag})` : ag}
                      </option>
                    );
                  })}
                </select>

                {viewMode !== "CXLD" && (
                  <>
                    <select
                      value={bagStatusFilter}
                      onChange={(e) =>
                        setBagStatusFilter(e.target.value as BagStatusFilter)
                      }
                      className="px-2.5 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2]"
                    >
                      <option value="ALL">
                        {pick("Statut Bag : Tous", "Bag Status: All")}
                      </option>
                      <option value="DEST_MISMATCH">
                        {pick(
                          `Écart Pax Dest / Bag Dest (${quickCounts.destMismatch})`,
                          `Pax Dest / Bag Dest Mismatch (${quickCounts.destMismatch})`
                        )}
                      </option>
                      <option value="EXCESS_BAG">
                        {pick("Pièces en Excédent", "Excess Bags")}
                      </option>
                      <option value="CXLD">CXLD ({quickCounts.cxld})</option>
                      <option value="VOLSEP">VOLSEP</option>
                      <option value="PRIORITY">PRIORITY</option>
                      <option value="HAS_PNR_BT">
                        {pick("Détails importés", "Details Imported")}
                      </option>
                      <option value="NO_PNR_BT">
                        {pick("Manifeste seul", "Manifest Only")}
                      </option>
                      <option value="MISSING_WEIGHT">
                        {pick("Poids non mentionné", "Missing Weight")}
                      </option>
                    </select>

                    <select
                      value={complianceFilter}
                      onChange={(e) =>
                        setComplianceFilter(
                          e.target.value as BagComplianceFilter
                        )
                      }
                      className="px-2.5 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2]"
                    >
                      <option value="ALL">
                        {pick("Conformité : Tous", "Compliance: All")}
                      </option>
                      <option value="EXCESS_PAX">
                        {pick("Dossiers en Excédent", "Excess Files")}
                      </option>
                      <option value="ECART_NON_COUVERT">
                        {pick("Écarts sans EMD", "Uncovered Excess")}
                      </option>
                      <option value="EMD_DISCREPANCY">
                        {pick(
                          "Écart QTY EMD vs Excédent",
                          "EMD QTY vs Excess Gap"
                        )}
                      </option>
                      <option value="COUVERT_EMD">
                        {pick("Couverts EMD", "EMD Covered")}
                      </option>
                      <option value="INFANT">
                        {pick("Bébé (INF)", "Infant (INF)")}
                      </option>
                    </select>
                  </>
                )}
              </>
            )}

            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-[#8C5214] absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={pick(
                  "N° Bagage, Passager, PNR, Dest, Agent...",
                  "Bag Tag, Passenger, PNR, Dest, Agent..."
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

      {/* 5-Card KPI Strip (dynamic, excluding CXLD) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Total Bagages", "Total Bags")}</span>
            <Luggage className="w-4 h-4 text-[#E89C1D]" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2]">
            {summary.totalBagsCount.toLocaleString(locale)}
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {summary.paxWithBags} pax · {uniquePnrsInSelection.length} PNR
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            handleSelectViewMode("LIST");
            setBagStatusFilter(
              bagStatusFilter === "DEST_MISMATCH" ? "ALL" : "DEST_MISMATCH"
            );
          }}
          className={`text-left bg-white dark:bg-[#1F1209] border rounded-2xl p-4 space-y-1 transition cursor-pointer ${
            bagStatusFilter === "DEST_MISMATCH"
              ? "border-amber-500 ring-2 ring-amber-400/40"
              : quickCounts.destMismatch > 0
              ? "border-amber-300 dark:border-amber-700 hover:border-amber-500"
              : "border-[#E6D7C3] dark:border-[#4C2812]"
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Écarts Destinations", "Dest Mismatches")}</span>
            <AlertTriangle className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {quickCounts.destMismatch.toLocaleString(locale)}
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {pick("Pax Dest ≠ Bag Dest", "Pax Dest ≠ Bag Dest")}
          </div>
        </button>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Poids Actif Total", "Total Active Weight")}</span>
            <Plane className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2]">
            {summary.totalWeightKg.toLocaleString(locale)}{" "}
            <span className="text-sm font-bold text-[#8C5214]">kg</span>
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {summary.activeBags > 0
              ? `${(summary.totalWeightKg / summary.activeBags).toFixed(1)} kg / bag`
              : "0 kg / bag"}
            {" · "}
            <span className="text-rose-600 dark:text-rose-400 font-bold">
              {quickCounts.cxld} CXLD
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            handleSelectViewMode("LIST");
            setComplianceFilter(
              complianceFilter === "EMD_DISCREPANCY"
                ? "ALL"
                : "EMD_DISCREPANCY"
            );
          }}
          className={`text-left bg-white dark:bg-[#1F1209] border rounded-2xl p-4 space-y-1 transition cursor-pointer ${
            complianceFilter === "EMD_DISCREPANCY"
              ? "border-rose-500 ring-2 ring-rose-400/40"
              : "border-[#E6D7C3] dark:border-[#4C2812] hover:border-rose-400"
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Excédents & EMD", "Excess & EMD")}</span>
            <CheckCircle2 className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-rose-600 dark:text-rose-400">
            {summary.excessPieces.toLocaleString(locale)}{" "}
            <span className="text-xs font-semibold">
              ({summary.excessWeightKg} kg)
            </span>
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            <span className="text-rose-600 dark:text-rose-400 font-bold">
              {summary.uncoveredExcessPax} {pick("écarts", "uncovered")}
            </span>{" "}
            ·{" "}
            <span className="text-sky-600 dark:text-sky-400 font-bold">
              {summary.coveredEmdPax} EMD
            </span>
          </div>
        </button>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Dossiers Bébé (INF)", "Infant Files (INF)")}</span>
            <BabyBottleIcon className="w-4 h-4" variant="blue" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-sky-700 dark:text-sky-400">
            {summary.infantPax.toLocaleString(locale)}{" "}
            <span className="text-xs font-semibold">pax</span>
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            Y: 3 pcs · 69 kg | C: 3 pcs · 87 kg
          </div>
        </div>
      </div>

      {/* Main Content */}
      {allFlights.length === 0 ? (
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-10 text-center space-y-2">
          <Luggage className="w-9 h-9 text-[#E89C1D] mx-auto" />
          <div className="text-sm font-bold text-[#321B0A] dark:text-[#FAF7F2]">
            {pick("Aucun manifeste chargé.", "No manifest loaded.")}
          </div>
        </div>
      ) : isViewTransitioning ? (
        <PageLoader
          variant="compact"
          label={pick("Chargement de la vue...", "Loading view...")}
        />
      ) : (
        <ErrorBoundary>
          <Suspense
            fallback={
              <PageLoader
                variant="compact"
                label={pick("Chargement de la vue...", "Loading view...")}
              />
            }
          >
            {renderedViewMode === "LIST" ? (
              <div className="space-y-3">
                {/* Quick Audit Filter Pills */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setBagStatusFilter("ALL");
                      setComplianceFilter("ALL");
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                      bagStatusFilter === "ALL" && complianceFilter === "ALL"
                        ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] border-[#4C2812] dark:border-[#E89C1D]"
                        : "bg-white dark:bg-[#1F1209] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#4C2812]"
                    }`}
                  >
                    {pick("Tous", "All")} ({commonFilteredRows.length})
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setBagStatusFilter(
                        bagStatusFilter === "DEST_MISMATCH"
                          ? "ALL"
                          : "DEST_MISMATCH"
                      )
                    }
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition inline-flex items-center gap-1 ${
                      bagStatusFilter === "DEST_MISMATCH"
                        ? "bg-amber-600 text-white border-amber-600"
                        : "bg-amber-50 dark:bg-amber-950/35 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800 hover:border-amber-500"
                    }`}
                  >
                    <AlertTriangle className="w-3 h-3" />
                    <span>
                      {pick("Pax Dest ≠ Bag Dest", "Pax Dest ≠ Bag Dest")} (
                      {quickCounts.destMismatch})
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setComplianceFilter(
                        complianceFilter === "ECART_NON_COUVERT"
                          ? "ALL"
                          : "ECART_NON_COUVERT"
                      )
                    }
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                      complianceFilter === "ECART_NON_COUVERT"
                        ? "bg-rose-600 text-white border-rose-600"
                        : "bg-white dark:bg-[#1F1209] text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900"
                    }`}
                  >
                    {pick("Écarts sans EMD", "Uncovered Excess")} (
                    {quickCounts.uncovered})
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setComplianceFilter(
                        complianceFilter === "EMD_DISCREPANCY"
                          ? "ALL"
                          : "EMD_DISCREPANCY"
                      )
                    }
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                      complianceFilter === "EMD_DISCREPANCY"
                        ? "bg-indigo-600 text-white border-indigo-600"
                        : "bg-white dark:bg-[#1F1209] text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-900"
                    }`}
                  >
                    {pick("Écart QTY EMD", "EMD QTY Gap")} (
                    {quickCounts.emdDiscrepancy})
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setBagStatusFilter(
                        bagStatusFilter === "EXCESS_BAG" ? "ALL" : "EXCESS_BAG"
                      )
                    }
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                      bagStatusFilter === "EXCESS_BAG"
                        ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] border-[#4C2812]"
                        : "bg-white dark:bg-[#1F1209] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#4C2812]"
                    }`}
                  >
                    {pick("Excès", "Excess")} ({quickCounts.excessBag})
                  </button>

                  {quickCounts.volSep > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setBagStatusFilter(
                          bagStatusFilter === "VOLSEP" ? "ALL" : "VOLSEP"
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                        bagStatusFilter === "VOLSEP"
                          ? "bg-amber-500 text-[#1F1209] border-amber-500"
                          : "bg-white dark:bg-[#1F1209] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#4C2812]"
                      }`}
                    >
                      VOLSEP ({quickCounts.volSep})
                    </button>
                  )}

                  {quickCounts.priority > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setBagStatusFilter(
                          bagStatusFilter === "PRIORITY" ? "ALL" : "PRIORITY"
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                        bagStatusFilter === "PRIORITY"
                          ? "bg-sky-600 text-white border-sky-600"
                          : "bg-white dark:bg-[#1F1209] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#4C2812]"
                      }`}
                    >
                      PRIO ({quickCounts.priority})
                    </button>
                  )}

                  {quickCounts.missingWeight > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setBagStatusFilter(
                          bagStatusFilter === "MISSING_WEIGHT"
                            ? "ALL"
                            : "MISSING_WEIGHT"
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                        bagStatusFilter === "MISSING_WEIGHT"
                          ? "bg-[#4C2812] text-[#F7BA42] border-[#4C2812]"
                          : "bg-white dark:bg-[#1F1209] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#4C2812]"
                      }`}
                    >
                      {pick("Sans poids", "No Weight")} (
                      {quickCounts.missingWeight})
                    </button>
                  )}
                </div>

                {/* Dedicated Pax Dest ≠ Bag Dest Audit Banner */}
                {bagStatusFilter === "DEST_MISMATCH" && (
                  <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-xs text-amber-950 dark:text-amber-200">
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold">
                          {pick(
                            `Audit des écarts Pax Dest / Bag Dest (${filteredBagRows.length} bagage(s))`,
                            `Pax Dest / Bag Dest Mismatch Audit (${filteredBagRows.length} bag(s))`
                          )}
                        </div>
                        <div className="text-[11px] opacity-90">
                          {summary.destMismatchByStationChart.length > 0
                            ? `${pick("Stations concernées :", "Impacted stations:")} ${summary.destMismatchByStationChart
                                .slice(0, 6)
                                .map((s) => `${s.station} (${s.mismatchCount})`)
                                .join(", ")}`
                            : pick(
                                "Aucun écart détecté dans ce périmètre.",
                                "No mismatches detected in this scope."
                              )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={filteredBagRows.length === 0}
                        onClick={() =>
                          exportDestMismatchToPDF({
                            rows: filteredBagRows,
                            scopeLabel,
                            language: locale === "fr-FR" ? "fr" : "en",
                          })
                        }
                        className="px-3 py-1.5 rounded-xl border border-amber-400 dark:border-amber-700 bg-white dark:bg-[#1F1209] hover:bg-amber-100/70 text-amber-900 dark:text-amber-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 whitespace-nowrap"
                      >
                        <FileText className="w-3.5 h-3.5 text-amber-600" />
                        <span>{pick("Audit PDF", "Audit PDF")}</span>
                      </button>
                      <button
                        type="button"
                        disabled={filteredBagRows.length === 0}
                        onClick={() =>
                          exportBagExcessListToExcel({
                            rows: filteredBagRows,
                            language: locale === "fr-FR" ? "fr" : "en",
                            filePrefix: "ASKY_Ecarts_Destinations_Bagages",
                            sheetName: pick(
                              "Écarts Destinations",
                              "Dest Mismatches"
                            ),
                          })
                        }
                        className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 whitespace-nowrap"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>{pick("Audit Excel", "Audit Excel")}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Paginated Bag-per-row Audit Table */}
                <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-xs">
                  {filteredBagRows.length === 0 ? (
                    <div className="p-8 text-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
                      {pick(
                        "Aucun bagage ne correspond aux critères sélectionnés.",
                        "No bags match the selected criteria."
                      )}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-[#4C2812] dark:bg-[#2E180A] text-[#F7BA42] border-b border-[#321B0A] dark:border-[#5C351B] text-[11px] font-semibold uppercase tracking-wider">
                            <th className="py-3 pl-5 pr-3">
                              {pick("N° Bagage", "Bag No.")}
                            </th>
                            <th className="py-3 px-3">
                              {pick("Poids", "Weight")}
                            </th>
                            <th className="py-3 px-3">
                              {pick("Origine", "Origin")}
                            </th>
                            <th className="py-3 px-2.5 whitespace-nowrap">
                              Pax Dest
                            </th>
                            <th className="py-3 px-2.5 whitespace-nowrap">
                              Bag Dest
                            </th>
                            <th className="py-3 px-3">
                              {pick("Passager / PNR", "Passenger / PNR")}
                            </th>
                            <th className="py-3 px-3">
                              {pick("Vol / Date", "Flight / Date")}
                            </th>
                            <th className="py-3 px-3">
                              {pick("Enregistrement", "Check-in")}
                            </th>
                            <th className="py-3 pr-5 pl-3 text-right">
                              {pick("Détails", "Details")}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70 font-mono">
                          {paginatedBagRows.map((r, rIdx) => {
                            const b = r.bag;
                            const p = r.pax;
                            const paxD = (
                              r.paxDestination ||
                              r.destination ||
                              ""
                            ).toUpperCase();
                            const bagD = (
                              r.bagDestination ||
                              b.destination ||
                              r.destination ||
                              ""
                            ).toUpperCase();
                            const isDiff = Boolean(r.hasDestMismatch);
                            const rowBg = b.isCancelled
                              ? "bg-rose-50/75 dark:bg-rose-950/35 hover:bg-rose-100/80 dark:hover:bg-rose-950/55"
                              : isDiff
                              ? "bg-amber-50/55 dark:bg-amber-950/20 hover:bg-amber-100/60 dark:hover:bg-amber-950/35"
                              : rIdx % 2 === 0
                              ? "bg-white dark:bg-[#1F1209] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                              : "bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]";

                            return (
                              <tr
                                key={r.id}
                                onClick={() => setSelectedBagId(r.id)}
                                className={`cursor-pointer transition-colors ${rowBg}`}
                              >
                                <td className="py-3 pl-5 pr-3 font-bold whitespace-nowrap">
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={
                                        b.isCancelled
                                          ? "text-rose-700 dark:text-rose-300"
                                          : "text-[#4C2812] dark:text-[#F7BA42]"
                                      }
                                    >
                                      {b.carrier || "KP"} {b.tag}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleCopySingleBag(b.tag);
                                      }}
                                      className="p-1 rounded hover:bg-[#E89C1D]/20 text-[#6E472B] dark:text-[#DECAB1] cursor-pointer"
                                      title={pick(
                                        "Copier N° bagage",
                                        "Copy bag number"
                                      )}
                                    >
                                      {copiedBagTag === b.tag ? (
                                        <Check className="w-3 h-3 text-emerald-600" />
                                      ) : (
                                        <Copy className="w-3 h-3" />
                                      )}
                                    </button>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1 mt-1 font-sans">
                                    {b.isCancelled && (
                                      <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-black text-[9px] uppercase">
                                        CXLD
                                      </span>
                                    )}
                                    {b.isVolSep && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-500 text-[#1F1209] font-black text-[9px] uppercase">
                                        VOLSEP
                                      </span>
                                    )}
                                    {b.isPriority && (
                                      <span className="px-1.5 py-0.5 rounded bg-sky-600 text-white font-black text-[9px] uppercase">
                                        PRIO
                                      </span>
                                    )}
                                    {b.isExcessMarked && !b.isCancelled && (
                                      <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-black text-[9px] uppercase">
                                        {pick("EXCÈS", "EXCESS")}
                                      </span>
                                    )}
                                    {!b.isCancelled && r.hasEmdDiscrepancy && (
                                      <span
                                        className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300 font-black text-[9px] uppercase"
                                        title={pick(
                                          `Excédents actifs: ${r.excessRequiredCount || 0} vs QTY EMD: ${r.emdExcessQty || 0}${
                                            r.emdExcessWeightKg ? ` (${r.emdExcessWeightKg} kg payés)` : ""
                                          }`,
                                          `Active excess: ${r.excessRequiredCount || 0} vs EMD QTY: ${r.emdExcessQty || 0}${
                                            r.emdExcessWeightKg ? ` (${r.emdExcessWeightKg} kg paid)` : ""
                                          }`
                                        )}
                                      >
                                        EMD {r.emdExcessQty || 0}/
                                        {r.excessRequiredCount || 0}
                                      </span>
                                    )}
                                    {!b.isCancelled &&
                                      !b.isVolSep &&
                                      !b.isPriority &&
                                      !b.isExcessMarked &&
                                      !r.hasEmdDiscrepancy && (
                                        <span
                                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                            b.fromPnrBt
                                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
                                              : "bg-[#F3E9D8] dark:bg-[#3A2212] text-[#6E472B] dark:text-[#DECAB1]"
                                          }`}
                                        >
                                          {b.fromPnrBt
                                            ? "OK"
                                            : pick("Manifeste", "Manifest")}
                                        </span>
                                      )}
                                  </div>
                                </td>

                                <td className="py-3 px-3 whitespace-nowrap">
                                  <span
                                    className={`font-bold ${
                                      b.isCancelled
                                        ? "text-rose-700 dark:text-rose-300"
                                        : "text-[#321B0A] dark:text-[#FAF7F2]"
                                    }`}
                                  >
                                    {b.hasMissingWeight
                                      ? "N/D"
                                      : `${b.weight} kg`}
                                  </span>
                                </td>

                                <td className="py-3 px-3 whitespace-nowrap font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                  {r.origin || "—"}
                                </td>

                                <td className="py-3 px-2.5 whitespace-nowrap font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                  {paxD || "—"}
                                </td>

                                <td className="py-3 px-2.5 whitespace-nowrap">
                                  <span
                                    className={
                                      isDiff
                                        ? "inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700 font-bold"
                                        : "font-bold text-[#8C5214] dark:text-[#F7BA42]"
                                    }
                                    title={
                                      isDiff
                                        ? pick(
                                            `Destination bagage différente de la destination passager (${paxD})`,
                                            `Bag destination differs from passenger destination (${paxD})`
                                          )
                                        : undefined
                                    }
                                  >
                                    {isDiff && (
                                      <AlertTriangle className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                                    )}
                                    <span>{bagD || "—"}</span>
                                  </span>
                                </td>

                                <td className="py-3 px-3 font-sans">
                                  <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] flex flex-wrap items-center gap-1.5">
                                    <span>{p.fullNameDisplay}</span>
                                    {p.hasInfant && (
                                      <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 font-mono text-[9px] font-bold inline-flex items-center gap-0.5">
                                        <BabyBottleIcon className="w-3 h-3" variant="blue" />
                                        INF
                                      </span>
                                    )}
                                    {p.isWebCheckin && (
                                      <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 font-mono text-[9px] font-bold">
                                        WB
                                      </span>
                                    )}
                                  </div>
                                  <div className="font-mono text-[11px] text-[#6E472B] dark:text-[#DECAB1] flex flex-wrap items-center gap-1.5">
                                    {p.pnr && (
                                      <span className="font-black text-[#8C5214] dark:text-[#F7BA42]">
                                        {p.pnr}
                                      </span>
                                    )}
                                    <span>· {p.cabinClass}</span>
                                  </div>
                                </td>

                                <td className="py-3 px-3 text-[11px] whitespace-nowrap">
                                  <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                    {r.flightLabel}
                                  </div>
                                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42]">
                                    {r.date}
                                  </div>
                                </td>

                                <td className="py-3 px-3 text-[11px] whitespace-nowrap">
                                  {b.checkinAgent ? (
                                    <div>
                                      <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                        {b.checkinStation || r.origin}{" "}
                                        <span
                                          className="font-sans font-semibold text-[#6E472B] dark:text-[#DECAB1]"
                                          title={b.checkinAgent}
                                        >
                                          ({resolveAgentName({
                                            compositeCode: b.checkinAgent,
                                            station:
                                              b.checkinStation || r.origin,
                                          })})
                                        </span>
                                      </div>
                                      <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42]">
                                        {b.checkinTime} · {b.checkinDate}
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="text-[#6E472B] dark:text-[#DECAB1]">
                                      <span className="font-semibold text-[#321B0A] dark:text-[#FAF7F2]">
                                        {r.origin}
                                      </span>
                                      <div className="text-[10px] font-sans opacity-75">
                                        {pick("Manifeste", "Manifest")}
                                      </div>
                                    </div>
                                  )}
                                </td>

                                <td className="py-3 pr-5 pl-3 text-right font-sans">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedBagId(r.id);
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
                  {filteredBagRows.length > 0 && (
                    <TablePagination
                      currentPage={safePage}
                      totalItems={filteredBagRows.length}
                      pageSize={pageSize}
                      onPageChange={setCurrentPage}
                      onPageSizeChange={setPageSize}
                      itemLabel={pick("bagages", "bags")}
                    />
                  )}
                </div>
              </div>
            ) : renderedViewMode === "CXLD" ? (
              <BagCancelledAuditView
                rows={commonFilteredRows}
                scopeLabel={scopeLabel}
                onSelectBag={setSelectedBagId}
              />
            ) : renderedViewMode === "ANALYTICS" ? (
              <BagAnalyticsView
                summary={summary}
                pieDimension={pieDimension}
                onPieDimensionChange={setPieDimension}
                isMultiDateSelected={isMultiDateSelected}
              />
            ) : (
              <BagMissingDetailsView
                rows={missingBtAudit.rows}
                filteredRows={filteredMissingBtRows}
                paginatedRows={paginatedMissingBtRows}
                summary={missingBtAudit.summary}
                filterMode={missingFilterMode}
                onFilterModeChange={setMissingFilterMode}
                selectedPnrs={selectedMissingPnrs}
                onClearSelectedPnrs={() => setSelectedMissingPnrs(new Set())}
                onTogglePnr={handleToggleMissingPnr}
                onToggleSelectAll={handleToggleSelectAllMissing}
                allFilteredValidSelected={allFilteredValidSelected}
                filteredValidMissingPnrsCount={filteredValidMissingPnrs.length}
                targetPnrsCount={missingBtTargetPnrs.length}
                showPreview={showMissingPreview}
                onTogglePreview={() => setShowMissingPreview((v) => !v)}
                previewText={missingPreviewText}
                copiedMissing={copiedMissingRequests}
                copiedSinglePnr={copiedSinglePnr}
                onCopyMissing={handleCopyMissingRequests}
                onDownloadMissing={handleDownloadMissingRequests}
                onCopySinglePnr={handleCopySinglePnrRequest}
                page={missingPage}
                pageSize={missingPageSize}
                onPageChange={setMissingPage}
                onPageSizeChange={setMissingPageSize}
              />
            )}
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Enhanced Side Drawer */}
      {activeSelectedRow && (
        <BagDetailDrawer
          activeSelectedRow={activeSelectedRow}
          scopedBagRows={scopedBagRows}
          emdDetailsMap={emdDetailsMap}
          copiedBagTag={copiedBagTag}
          onCopyBagTag={handleCopySingleBag}
          onSelectBag={setSelectedBagId}
          onClose={() => setSelectedBagId(null)}
        />
      )}
    </div>
  );
};
