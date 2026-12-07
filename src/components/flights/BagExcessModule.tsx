/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Baby,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Eye,
  FileSpreadsheet,
  FileText,
  Luggage,
  PieChart as PieChartIcon,
  Plane,
  Search,
  Terminal,
  Trash2,
  TrendingUp,
  Upload,
  Users,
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
  PnrBagCheckinRecord,
} from "../../types";
import { StoredManifestDayRecord } from "../../utils/manifestDb";
import {
  getDcsFlightDateSortOrder,
  normalizeDcsFlightDate,
  buildCleanStationChain,
} from "../../utils/manifestParser";
import { compareChronologicalPointsUtc } from "../../utils/airportTimezones";
import {
  BagItemAuditRow,
  BagStationSummaryRow,
  downloadPnrBtWincmdAnsi,
  exportBagExcessListToExcel,
  exportBagExcessListToPDF,
  exportBagExcessStationSummaryToPDF,
  generatePnrBtWincmdText,
  normalizePnrCode,
  parsePnrBtOutputFile,
  reconcilePassengerBaggage,
} from "../../utils/baggageAudit";
import {
  classifyEmdBaggagePieces,
  formatEmdMonetaryValue,
  formatEmdRouteCouponLabel,
  formatFopMethodLabel,
  getEmdIssuanceInfo,
  getEmdStatusBadge,
  normalizeEmdNumber,
} from "../../utils/emdAudit";
import { useLanguage } from "../../context/LanguageContext";
import { useTheme } from "../../context/ThemeContext";
import { Bar3DProps, IsometricBar3DShape } from "../ui/Bar3DShapes";
import { dcsDateToIso, isoToDcsDate } from "../ui/DateRangePicker";
import { Donut3DChart } from "../ui/Donut3DChart";
import { ExpandableChartCard } from "../ui/ExpandableChartCard";
import { TablePagination } from "../ui/TablePagination";
import { useAgentDirectory } from "../../utils/agentDirectory";

interface BagExcessModuleProps {
  savedRecords: StoredManifestDayRecord[];
  activeManifest: ManifestParseResult | null;
  allArchiveFlights?: ManifestFlight[];
  bagDetailsMap: Record<string, PnrBagCheckinRecord>;
  onImportBagDetails: (records: PnrBagCheckinRecord[]) => void;
  onClearBagDetails: () => void;
  emdDetailsMap: Record<string, EmdDocumentDetail>;
}

type BagViewMode = "LIST" | "ANALYTICS";
type DateFilterMode = "SINGLE" | "RANGE" | "ALL";
type BagComplianceFilter =
  | "ALL"
  | "EXCESS_PAX"
  | "ECART_NON_COUVERT"
  | "COUVERT_EMD"
  | "INFANT";
type BagStatusFilter =
  | "ALL"
  | "CXLD"
  | "VOLSEP"
  | "PRIORITY"
  | "EXCESS_BAG"
  | "HAS_PNR_BT"
  | "NO_PNR_BT"
  | "MISSING_WEIGHT";
type BagPieDimension = "STATUS" | "COMPLIANCE";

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
  const { isDark } = useTheme();
  const { resolveAgentName } = useAgentDirectory();

  const [viewMode, setViewMode] = useState<BagViewMode>("LIST");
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
  const [copiedCmds, setCopiedCmds] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<{
    type: "success" | "error" | "info";
    text: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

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

  // Pre-compute lightweight flight date/label metadata once (O(flights))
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

  // Sorted distinct manifest dates + ISO equivalents for calendar inputs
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

  // Synchronously resolve effective dates without waiting for a second useEffect render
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

  // Filter flights by date, flight, and origin BEFORE iterating/reconciling passengers
  const scopedFlightEntries = useMemo(() => {
    return flightEntries.filter((fe) => {
      if (dateFilterMode === "SINGLE" && effectiveSingleDate !== "ALL") {
        if (fe.dateNorm !== effectiveSingleDate) return false;
      } else if (dateFilterMode === "RANGE") {
        if (orderedRangeStartIso && fe.dateIso && fe.dateIso < orderedRangeStartIso) {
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

  // Build deduplicated individual bag rows (one row per physical bag tag across multi-leg flights)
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
      const depNum = parseInt((flight.departureTime || "0").replace(/\D/g, ""), 10) || 0;
      const legOrderKey = `${String(dateSortOrder).padStart(10, "0")}-${String(depNum).padStart(4, "0")}`;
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
          const personKey = pnrNorm || (pax.lastName || pax.fullNameDisplay || "").trim().toUpperCase();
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
      // Sort chronologically in UTC: earliest UTC date/departure first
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

      // Merge bag flags & details across matched occurrences
      const mergedBag = { ...primaryEntry.bag };
      for (const l of sortedLegs) {
        if (l.bag.fromPnrBt && !mergedBag.fromPnrBt) {
          mergedBag.fromPnrBt = true;
          mergedBag.checkinStation = l.bag.checkinStation || mergedBag.checkinStation;
          mergedBag.checkinAgent = l.bag.checkinAgent || mergedBag.checkinAgent;
          mergedBag.checkinTime = l.bag.checkinTime || mergedBag.checkinTime;
          mergedBag.checkinDate = l.bag.checkinDate || mergedBag.checkinDate;
          mergedBag.checkinTimestamp = l.bag.checkinTimestamp || mergedBag.checkinTimestamp;
          mergedBag.statuses = l.bag.statuses || mergedBag.statuses;
        }
        if (l.bag.isCancelled) mergedBag.isCancelled = true;
        if (l.bag.isVolSep) mergedBag.isVolSep = true;
        if (l.bag.isPriority) mergedBag.isPriority = true;
        if (l.bag.isExcessMarked) {
          mergedBag.isExcessMarked = true;
          mergedBag.excessReason = mergedBag.excessReason || l.bag.excessReason;
        }
        if ((!mergedBag.weight || mergedBag.hasMissingWeight) && l.bag.weight > 0) {
          mergedBag.weight = l.bag.weight;
          mergedBag.hasMissingWeight = false;
        }
      }

      // Origin: bag check-in airport (excluding central HDQ) -> earliest *PNR*BT board point -> manifest origin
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

      // Final destination: *PNR*BT bag destination -> last routing leg off-point -> outbound connection -> manifest dest
      const allBtLegs = primaryEntry.reconciled.matchedSections.flatMap(
        (s) => s.routingLegs
      );
      const lastBtOffPoint =
        allBtLegs.length > 0 ? allBtLegs[allBtLegs.length - 1].offPoint : "";
      const bagFinalDest =
        mergedBag.destination ||
        lastBtOffPoint ||
        lastEntry.pax.outboundFlight?.destination ||
        lastEntry.pax.baggageDestination ||
        lastEntry.pax.destination ||
        lastEntry.flight.primaryDestination ||
        "";
      mergedBag.destination = bagFinalDest;

      // Build Complete Routing chain (e.g. "ACC → LFW (KP 21) → DSS (KP 50)")
      const routingParts: string[] = [];
      const legFlightsSet = new Set<string>();
      for (const l of sortedLegs) {
        legFlightsSet.add(l.flightLabel);
      }

      const uniqueRoutesFromLegs: { from: string; to: string; flt: string }[] = [];
      for (const l of sortedLegs) {
        const from = l.flight.origin;
        const to = l.pax.destination || l.flight.primaryDestination;
        if (
          !uniqueRoutesFromLegs.some(
            (r) => r.from === from && r.to === to && r.flt === l.flightLabel
          )
        ) {
          uniqueRoutesFromLegs.push({ from, to, flt: l.flightLabel });
        }
      }

      if (uniqueRoutesFromLegs.length > 0) {
        const inbound = primaryEntry.pax.inboundFlight;
        if (
          inbound?.origin &&
          inbound.origin !== uniqueRoutesFromLegs[0].from
        ) {
          routingParts.push(
            `${inbound.origin} (${inbound.carrier} ${inbound.flightNumber})`
          );
        }
        uniqueRoutesFromLegs.forEach((seg, idx) => {
          if (idx === 0) {
            routingParts.push(seg.from);
          }
          routingParts.push(`${seg.to} (${seg.flt})`);
        });
        const outbound = lastEntry.pax.outboundFlight;
        const lastTo = uniqueRoutesFromLegs[uniqueRoutesFromLegs.length - 1].to;
        if (outbound?.destination && outbound.destination !== lastTo) {
          routingParts.push(
            `${outbound.destination} (${outbound.carrier} ${outbound.flightNumber})`
          );
        }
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
        legFlights.length > 1 ? legFlights.join(" / ") : primaryEntry.flightLabel;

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
        fullRouting,
        pax: primaryEntry.pax,
        flight: primaryEntry.flight,
        reconciled: primaryEntry.reconciled,
      });
    }

    return rows;
  }, [scopedFlightEntries, bagDetailsMap]);

  // Filter options derived cleanly (flights/origins from flightEntries, stations/agents from scopedBagRows)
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

  // Filtered bag rows
  const filteredBagRows = useMemo(() => {
    const q = searchTerm.trim().toUpperCase();

    return scopedBagRows
      .filter((r) => {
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

        if (bagStatusFilter === "CXLD" && !b.isCancelled) return false;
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
          !b.isExcessMarked &&
          p.baggageCompliance !== "ECART_NON_COUVERT" &&
          p.baggageCompliance !== "COUVERT_EMD"
        ) {
          return false;
        }
        if (
          complianceFilter === "ECART_NON_COUVERT" &&
          p.baggageCompliance !== "ECART_NON_COUVERT"
        ) {
          return false;
        }
        if (
          complianceFilter === "COUVERT_EMD" &&
          p.baggageCompliance !== "COUVERT_EMD"
        ) {
          return false;
        }
        if (complianceFilter === "INFANT" && !p.hasInfant) {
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
            ...p.emdNumbers,
          ]
            .join(" ")
            .toUpperCase();
          if (!hay.includes(q)) return false;
        }

        return true;
      })
      .sort(
        (a, b) =>
          Number(Boolean(b.bag.isCancelled)) -
            Number(Boolean(a.bag.isCancelled)) ||
          Number(Boolean(b.bag.isExcessMarked)) -
            Number(Boolean(a.bag.isExcessMarked)) ||
          (b.bag.weight || 0) - (a.bag.weight || 0) ||
          a.bagTag.localeCompare(b.bagTag)
      );
  }, [
    scopedBagRows,
    selectedCheckinStation,
    selectedCheckinAgent,
    bagStatusFilter,
    complianceFilter,
    searchTerm,
  ]);

  // Pagination slice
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

  // Keep side drawer synchronized
  const activeSelectedRow = useMemo(() => {
    if (!selectedBagId) return null;
    return scopedBagRows.find((r) => r.id === selectedBagId) || null;
  }, [selectedBagId, scopedBagRows]);

  // KPI & Analytics aggregations computed accurately from filteredBagRows (deduplicating passenger counts)
  const summary = useMemo(() => {
    let activeBags = 0;
    let totalWeightKg = 0;
    let cancelledBags = 0;
    let volSepBags = 0;
    let priorityBags = 0;
    let excessPieces = 0;
    let excessWeightKg = 0;
    let withPnrBtCount = 0;

    const paxFlightMap = new Map<string, BagItemAuditRow>();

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
      if (!paxFlightMap.has(paxKey)) {
        paxFlightMap.set(paxKey, r);
      }

      if (b.fromPnrBt) withPnrBtCount++;

      const isCxl = Boolean(b.isCancelled);
      const isEx = Boolean(b.isExcessMarked && !isCxl);
      const wt = !isCxl ? b.weight || 0 : 0;

      if (isCxl) {
        cancelledBags++;
      } else {
        activeBags++;
        totalWeightKg += wt;
      }
      if (b.isVolSep) volSepBags++;
      if (b.isPriority) priorityBags++;
      if (isEx) {
        excessPieces++;
        excessWeightKg += wt;
      }

      const stKey = b.checkinStation || r.origin || "N/D";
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
      stBucket.flightIds.add(r.flightId);
      stBucket.totalBags++;
      if (!stBucket.paxKeys.has(paxKey)) {
        stBucket.paxKeys.add(paxKey);
        if (r.pax.hasInfant) stBucket.infantPax++;
        if (r.pax.baggageCompliance === "COUVERT_EMD") stBucket.coveredEmdPax++;
        else if (r.pax.baggageCompliance === "ECART_NON_COUVERT") {
          stBucket.uncoveredExcessPax++;
        }
      }
      if (isCxl) stBucket.cancelledBags++;
      else {
        stBucket.activeBags++;
        stBucket.totalWeightKg += wt;
      }
      if (isEx) {
        stBucket.excessPieces++;
        stBucket.excessWeightKg += wt;
      }
      if (b.isVolSep) stBucket.volSepBags++;
      if (b.isPriority) stBucket.priorityBags++;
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
      if (r.pax.hasInfant) infantPax++;
      if (r.pax.baggageCompliance === "ECART_NON_COUVERT") {
        uncoveredExcessPax++;
      } else if (r.pax.baggageCompliance === "COUVERT_EMD") {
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
      {
        name: "CXLD",
        value: cancelledBags,
        color: "#E11D48",
      },
      {
        name: "VOLSEP",
        value: volSepBags,
        color: "#F59E0B",
      },
      {
        name: "PRIORITY",
        value: priorityBags,
        color: "#0EA5E9",
      },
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
      totalBagsCount: filteredBagRows.length,
      activeBags,
      totalWeightKg,
      cancelledBags,
      volSepBags,
      priorityBags,
      excessPieces,
      excessWeightKg,
      uncoveredExcessPax,
      coveredEmdPax,
      infantPax,
      withPnrBtCount,
      stationSummaryRows,
      stationChart,
      cancelledByStationChart,
      flightChart,
      dailyChart,
      statusPie,
      compliancePie,
    };
  }, [filteredBagRows, pick]);

  const uniquePnrsInSelection = useMemo(() => {
    const hasBagSpecificFilter =
      selectedCheckinStation !== "ALL" ||
      selectedCheckinAgent !== "ALL" ||
      bagStatusFilter !== "ALL";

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

        if (complianceFilter === "INFANT" && !pax.hasInfant) continue;
        if (
          complianceFilter === "ECART_NON_COUVERT" &&
          pax.baggageCompliance !== "ECART_NON_COUVERT"
        ) {
          continue;
        }
        if (
          complianceFilter === "COUVERT_EMD" &&
          pax.baggageCompliance !== "COUVERT_EMD"
        ) {
          continue;
        }
        if (
          complianceFilter === "EXCESS_PAX" &&
          pax.baggageCompliance !== "ECART_NON_COUVERT" &&
          pax.baggageCompliance !== "COUVERT_EMD"
        ) {
          continue;
        }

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
  const handleCopySingleBag = async (tag: string) => {
    await navigator.clipboard.writeText(tag);
    setCopiedBagTag(tag);
    setTimeout(() => setCopiedBagTag(null), 1500);
  };

  const handleDownloadPnrBtCmd = () => {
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
        `${totalCommands} commande(s) WINCMD("PTR*pnr*BT") extraite(s) en ${filesCount} fichier(s) (max 1300/fichier).`,
        `${totalCommands} WINCMD("PTR*pnr*BT") command(s) exported across ${filesCount} file(s) (max 1300/file).`
      ),
    });
  };

  const handleCopyPnrBtCmd = async () => {
    const txt = generatePnrBtWincmdText(uniquePnrsInSelection);
    if (!txt) {
      setFeedbackMessage({
        type: "error",
        text: pick("Aucun PNR à copier.", "No PNRs to copy."),
      });
      return;
    }
    await navigator.clipboard.writeText(txt);
    setCopiedCmds(true);
    setTimeout(() => setCopiedCmds(false), 1800);
    setFeedbackMessage({
      type: "info",
      text: pick(
        `${uniquePnrsInSelection.length} commande(s) copiée(s).`,
        `${uniquePnrsInSelection.length} command(s) copied.`
      ),
    });
  };

  const handleImportPnrBtFiles = async (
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
            "Aucun bloc *PNR*BT valide détecté.",
            "No valid *PNR*BT blocks detected."
          ),
        });
      } else {
        onImportBagDetails(allParsed);
        setFeedbackMessage({
          type: "success",
          text: pick(
            `${allParsed.length} PNR*BT importé(s) (${bagsSum} bagages · ${cancelledSum} CXLD · ${volSepSum} VOLSEP).`,
            `${allParsed.length} PNR*BT imported (${bagsSum} bags · ${cancelledSum} CXLD · ${volSepSum} VOLSEP).`
          ),
        });
      }
    } catch {
      setFeedbackMessage({
        type: "error",
        text: pick(
          "Erreur de lecture du fichier *PNR*BT.",
          "Error reading *PNR*BT file."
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
    selectedCheckinStation !== "ALL" ||
    selectedCheckinAgent !== "ALL" ||
    bagStatusFilter !== "ALL" ||
    complianceFilter !== "ALL" ||
    searchTerm !== "";

  return (
    <div className="space-y-5">
      {/* Top Action & Filter Bar */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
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
              <Luggage className="w-3.5 h-3.5" />
              <span>{pick("Bagages & Excédents", "Baggage & Excess")}</span>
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
              <TrendingUp className="w-3.5 h-3.5" />
              <span>{pick("Analyse & Graphiques", "Analytics & Charts")}</span>
            </button>
          </div>

          {/* Right Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPnrBtCmd}
              disabled={uniquePnrsInSelection.length === 0}
              className="px-3.5 py-2 rounded-xl bg-[#4C2812] hover:bg-[#321B0A] dark:bg-[#E89C1D] dark:hover:bg-[#d98e14] text-[#F7BA42] dark:text-[#1F1209] font-bold text-xs inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:opacity-45"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>PTR*PNR*BT CMD ({uniquePnrsInSelection.length})</span>
            </button>

            <button
              type="button"
              onClick={handleCopyPnrBtCmd}
              disabled={uniquePnrsInSelection.length === 0}
              className="px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[#4C2812] dark:text-[#F7BA42] font-semibold text-xs inline-flex items-center gap-1.5 hover:bg-[#E89C1D]/15 transition cursor-pointer disabled:opacity-45"
            >
              {copiedCmds ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{pick("Copier CMD", "Copy CMD")}</span>
            </button>

            <label className="px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer transition">
              <Upload className="w-3.5 h-3.5" />
              <span>
                {pick("Importer *PNR*BT (.txt)", "Import *PNR*BT (.txt)")}
              </span>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".txt,.log,.dat,.out"
                onChange={handleImportPnrBtFiles}
                className="hidden"
              />
            </label>

            {filteredBagRows.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    exportBagExcessStationSummaryToPDF({
                      stations: summary.stationSummaryRows,
                      scopeLabel,
                      language: locale === "fr-FR" ? "fr" : "en",
                    })
                  }
                  className="px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#E89C1D]/15 text-[#4C2812] dark:text-[#F7BA42] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-[#E89C1D]" />
                  <span>{pick("Rapport Stations (PDF)", "Station Report (PDF)")}</span>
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
                  className="px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] hover:bg-[#FAF7F2] text-[#4C2812] dark:text-[#FAF7F2] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-rose-600" />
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
                  className="px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] hover:bg-[#FAF7F2] text-[#4C2812] dark:text-[#FAF7F2] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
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
                    text: pick("Données *PNR*BT effacées.", "*PNR*BT cleared."),
                  });
                }}
                className="p-2 rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Date Filter + Multi-criteria Filter Bar */}
        <div className="pt-3 border-t border-[#E6D7C3]/70 dark:border-[#4C2812] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Date Scope Picker */}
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

            {/* Compact *PNR*BT counter */}
            <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1] flex items-center gap-2">
              <span>
                *PNR*BT:{" "}
                <strong className="text-[#4C2812] dark:text-[#F7BA42]">
                  {pnrBtCount} PNR
                </strong>{" "}
                ·{" "}
                <strong className="text-emerald-700 dark:text-emerald-400">
                  {summary.withPnrBtCount}/{filteredBagRows.length}
                </strong>{" "}
                {pick("bagages", "bags")}
              </span>
            </div>
          </div>

          {/* Multi-criteria Filter Row */}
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
              <option value="EXCESS_BAG">
                {pick("Pièces en Excédent", "Excess Bags")}
              </option>
              <option value="CXLD">CXLD</option>
              <option value="VOLSEP">VOLSEP</option>
              <option value="PRIORITY">PRIORITY</option>
              <option value="HAS_PNR_BT">*PNR*BT</option>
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
                setComplianceFilter(e.target.value as BagComplianceFilter)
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
              <option value="COUVERT_EMD">
                {pick("Couverts EMD", "EMD Covered")}
              </option>
              <option value="INFANT">
                {pick("Bébé (INF)", "Infant (INF)")}
              </option>
            </select>

            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-[#8C5214] absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={pick(
                  "N° Bagage, Passager, PNR, Agent, EMD...",
                  "Bag Tag, Passenger, PNR, Agent, EMD..."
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

      {/* 5-Card KPI Strip */}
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

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Actifs & Statuts", "Active & Statuses")}</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {summary.activeBags.toLocaleString(locale)}{" "}
            <span className="text-xs font-semibold">
              {pick("actifs", "active")}
            </span>
          </div>
          <div className="text-[11px] font-mono flex flex-wrap gap-1.5">
            <span className="text-rose-600 dark:text-rose-400 font-bold">
              {summary.cancelledBags} CXLD
            </span>
            <span>·</span>
            <span className="text-amber-600 dark:text-amber-400 font-bold">
              {summary.volSepBags} VOLSEP
            </span>
            {summary.priorityBags > 0 && (
              <>
                <span>·</span>
                <span className="text-sky-600 dark:text-sky-400 font-bold">
                  {summary.priorityBags} PRIO
                </span>
              </>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Poids Total", "Total Weight")}</span>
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
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Pièces en Excédent", "Excess Pieces")}</span>
            <AlertTriangle className="w-4 h-4 text-rose-500" />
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
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Dossiers Bébé (INF)", "Infant Files (INF)")}</span>
            <Baby className="w-4 h-4 text-sky-500" />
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

      {/* Empty Manifest Warning */}
      {allFlights.length === 0 ? (
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-10 text-center space-y-2">
          <Luggage className="w-9 h-9 text-[#E89C1D] mx-auto" />
          <div className="text-sm font-bold text-[#321B0A] dark:text-[#FAF7F2]">
            {pick("Aucun manifeste chargé.", "No manifest loaded.")}
          </div>
        </div>
      ) : viewMode === "LIST" ? (
        /* Paginated Bag-per-row Audit Table keyed by Bag Tag Number */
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
                    <th className="py-3 px-3">{pick("Poids", "Weight")}</th>
                    <th className="py-3 px-3">{pick("Origine", "Origin")}</th>
                    <th className="py-3 px-3">
                      {pick("Destination finale", "Final Dest.")}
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
                    const rowBg = b.isCancelled
                      ? "bg-rose-50/75 dark:bg-rose-950/35 hover:bg-rose-100/80 dark:hover:bg-rose-950/55"
                      : rIdx % 2 === 0
                      ? "bg-white dark:bg-[#1F1209] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                      : "bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]";

                    return (
                      <tr
                        key={r.id}
                        onClick={() => setSelectedBagId(r.id)}
                        className={`cursor-pointer transition-colors ${rowBg}`}
                      >
                        {/* 1. Primary ID: Bag Number + Status */}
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
                              title={pick("Copier N° bagage", "Copy bag number")}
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
                            {!b.isCancelled &&
                              !b.isVolSep &&
                              !b.isPriority &&
                              !b.isExcessMarked && (
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                    b.fromPnrBt
                                      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
                                      : "bg-[#F3E9D8] dark:bg-[#3A2212] text-[#6E472B] dark:text-[#DECAB1]"
                                  }`}
                                >
                                  {b.fromPnrBt ? "OK" : pick("Manifeste", "Manifest")}
                                </span>
                              )}
                          </div>
                        </td>

                        {/* 2. Weight */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`font-bold ${
                              b.isCancelled
                                ? "text-rose-700 dark:text-rose-300"
                                : "text-[#321B0A] dark:text-[#FAF7F2]"
                            }`}
                          >
                            {b.hasMissingWeight ? "N/D" : `${b.weight} kg`}
                          </span>
                        </td>

                        {/* 3. Origin */}
                        <td className="py-3 px-3 whitespace-nowrap font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                          {r.origin || "—"}
                        </td>

                        {/* 4. Final Destination */}
                        <td className="py-3 px-3 whitespace-nowrap font-bold text-[#8C5214] dark:text-[#F7BA42]">
                          {b.destination || r.destination || "—"}
                        </td>

                        {/* 5. Passenger / PNR (without seat) */}
                        <td className="py-3 px-3 font-sans">
                          <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] flex flex-wrap items-center gap-1.5">
                            <span>{p.fullNameDisplay}</span>
                            {p.hasInfant && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 font-mono text-[9px] font-bold inline-flex items-center gap-0.5">
                                <Baby className="w-2.5 h-2.5" />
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

                        {/* 6. Flight / Date (without route/parcours) */}
                        <td className="py-3 px-3 text-[11px] whitespace-nowrap">
                          <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                            {r.flightLabel}
                          </div>
                          <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42]">
                            {r.date}
                          </div>
                        </td>

                        {/* 7. Check-in Station / Agent / Time */}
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
                                    station: b.checkinStation || r.origin,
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

                        {/* 8. Open Drawer Action */}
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
      ) : (
        /* Analytics & Expandable Charts View */
        <div className="space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {/* Chart 1: Bags & Excess by Station */}
            <ExpandableChartCard
              variant="asky"
              icon={<Building2 className="w-4 h-4 text-[#E89C1D]" />}
              title={pick(
                "Stations : Bagages, Excédents & CXLD",
                "Stations: Bags, Excess & CXLD"
              )}
              subtitle={`${summary.stationChart.length} stations`}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
            >
              {(isExpanded) => {
                const stData = isExpanded
                  ? summary.stationChart
                  : summary.stationChart.slice(0, 12);
                if (stData.length === 0) {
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
                        data={stData}
                        margin={{ top: 16, right: 16, left: 2, bottom: 16 }}
                      >
                        <defs>
                          <linearGradient id="bagStActive" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#34D399" />
                            <stop offset="100%" stopColor="#059669" />
                          </linearGradient>
                          <linearGradient id="bagStEx" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#FBBF24" />
                            <stop offset="100%" stopColor="#D97706" />
                          </linearGradient>
                          <linearGradient id="bagStCxl" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#FB7185" />
                            <stop offset="100%" stopColor="#E11D48" />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                        <XAxis
                          dataKey="station"
                          interval={isExpanded ? 0 : "preserveStartEnd"}
                          angle={stData.length > 8 ? -30 : 0}
                          textAnchor={stData.length > 8 ? "end" : "middle"}
                          tick={{ fill: axisTickColor, fontSize: 10.5, fontFamily: "monospace", fontWeight: 700 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          yAxisId="cnt"
                          allowDecimals={false}
                          tick={{ fill: axisTickColor, fontSize: 10.5, fontFamily: "monospace" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          yAxisId="wt"
                          orientation="right"
                          tick={{ fill: "#4F46E5", fontSize: 10.5, fontFamily: "monospace", fontWeight: 700 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Legend wrapperStyle={{ fontSize: "10.5px" }} />
                        <Bar
                          yAxisId="cnt"
                          dataKey="activeBags"
                          stackId="bags"
                          name={pick("Bagages Actifs", "Active Bags")}
                          fill="#10B981"
                          maxBarSize={32}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="bagStActive"
                              sideColor="#065F46"
                              topColor="#6EE7B7"
                              showShadow
                            />
                          )}
                        />
                        <Bar
                          yAxisId="cnt"
                          dataKey="excessPieces"
                          stackId="bags"
                          name={pick("Pièces Excédent", "Excess Pcs")}
                          fill="#F59E0B"
                          maxBarSize={32}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="bagStEx"
                              sideColor="#92400E"
                              topColor="#FCD34D"
                            />
                          )}
                        />
                        <Bar
                          yAxisId="cnt"
                          dataKey="cancelledBags"
                          stackId="bags"
                          name="CXLD"
                          fill="#E11D48"
                          maxBarSize={32}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="bagStCxl"
                              sideColor="#9F1239"
                              topColor="#FDA4AF"
                            />
                          )}
                        />
                        <Line
                          yAxisId="wt"
                          type="monotone"
                          dataKey="totalWeightKg"
                          name={pick("Poids Total (kg)", "Total Weight (kg)")}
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

            {/* Chart 2: Top Flights by Baggage Weight & Excess */}
            <ExpandableChartCard
              variant="asky"
              icon={<Plane className="w-4 h-4 text-[#E89C1D]" />}
              title={pick(
                "Vols : Poids Bagages (kg) & Excédents",
                "Flights: Baggage Weight (kg) & Excess"
              )}
              subtitle={`${summary.flightChart.length} ${pick("vols", "flights")}`}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
            >
              {(isExpanded) => {
                const flData = isExpanded
                  ? summary.flightChart
                  : summary.flightChart.slice(0, 10);
                if (flData.length === 0) {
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
                        data={flData}
                        margin={{ top: 16, right: 16, left: 2, bottom: isExpanded ? 42 : 28 }}
                      >
                        <defs>
                          <linearGradient id="bagFlWt" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#38BDF8" />
                            <stop offset="100%" stopColor="#0284C7" />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                        <XAxis
                          dataKey="flight"
                          interval={0}
                          angle={-28}
                          textAnchor="end"
                          tick={{ fill: axisTickColor, fontSize: 9.5, fontFamily: "monospace", fontWeight: 700 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          yAxisId="wt"
                          tick={{ fill: axisTickColor, fontSize: 10.5, fontFamily: "monospace" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          yAxisId="ex"
                          orientation="right"
                          allowDecimals={false}
                          tick={{ fill: "#E11D48", fontSize: 10.5, fontFamily: "monospace", fontWeight: 700 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Legend wrapperStyle={{ fontSize: "10.5px" }} />
                        <Bar
                          yAxisId="wt"
                          dataKey="totalWeightKg"
                          name={pick("Poids Total (kg)", "Total Weight (kg)")}
                          fill="#0EA5E9"
                          maxBarSize={30}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="bagFlWt"
                              sideColor="#0369A1"
                              topColor="#7DD3FC"
                              showShadow
                            />
                          )}
                        />
                        <Line
                          yAxisId="ex"
                          type="monotone"
                          dataKey="excessPieces"
                          name={pick("Pièces Excédent", "Excess Pcs")}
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

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {/* Chart 3: Bag Statuses & Compliance 3D Pie */}
            <ExpandableChartCard
              variant="asky"
              icon={<PieChartIcon className="w-4 h-4 text-[#E89C1D]" />}
              title={pick(
                "Répartition Statuts & Conformité",
                "Status & Compliance Distribution"
              )}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
              headerRight={
                <div className="inline-flex bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] p-0.5 rounded-lg text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setPieDimension("STATUS")}
                    className={`px-2.5 py-0.5 rounded-md cursor-pointer transition ${
                      pieDimension === "STATUS"
                        ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                        : "text-[#6E472B] dark:text-[#DECAB1]"
                    }`}
                  >
                    {pick("Statuts Bagages", "Bag Statuses")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPieDimension("COMPLIANCE")}
                    className={`px-2.5 py-0.5 rounded-md cursor-pointer transition ${
                      pieDimension === "COMPLIANCE"
                        ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                        : "text-[#6E472B] dark:text-[#DECAB1]"
                    }`}
                  >
                    {pick("Conformité", "Compliance")}
                  </button>
                </div>
              }
            >
              {(isExpanded) => (
                <Donut3DChart
                  data={
                    pieDimension === "STATUS"
                      ? summary.statusPie
                      : summary.compliancePie
                  }
                  variant="pie"
                  heightClass={isExpanded ? "h-full" : "h-56"}
                  legendLayout="right"
                />
              )}
            </ExpandableChartCard>

            {/* Chart 4: Daily Baggage Weight & Excess Evolution */}
            {isMultiDateSelected && summary.dailyChart.length > 0 && (
              <ExpandableChartCard
                variant="asky"
                icon={<TrendingUp className="w-4 h-4 text-indigo-500" />}
                title={pick(
                  "Évolution Journalière Poids (kg) & Excédents",
                  "Daily Weight (kg) & Excess Evolution"
                )}
                subtitle={`${summary.dailyChart.length} ${pick("jours", "days")}`}
                expandLabel={pick("Agrandir", "Expand")}
                closeLabel={pick("Fermer", "Close")}
              >
                {(isExpanded) => (
                  <div className={isExpanded ? "h-full w-full" : "h-56 w-full"}>
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={summary.dailyChart}
                        margin={{ top: 14, right: 16, left: 2, bottom: 4 }}
                      >
                        <defs>
                          <linearGradient id="bagDailyWt" x1="0" y1="0" x2="0" y2="1">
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
                          yAxisId="wt"
                          tick={{ fill: axisTickColor, fontSize: 10.5, fontFamily: "monospace" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          yAxisId="ex"
                          orientation="right"
                          allowDecimals={false}
                          tick={{ fill: "#E11D48", fontSize: 10.5, fontFamily: "monospace" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Legend wrapperStyle={{ fontSize: "10.5px" }} />
                        <Bar
                          yAxisId="wt"
                          dataKey="totalWeightKg"
                          name={pick("Poids (kg)", "Weight (kg)")}
                          fill="#4F46E5"
                          maxBarSize={34}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="bagDailyWt"
                              sideColor="#312E81"
                              topColor="#A5B4FC"
                              showShadow
                            />
                          )}
                        />
                        <Line
                          yAxisId="ex"
                          type="monotone"
                          dataKey="excessPieces"
                          name={pick("Excédents (pcs)", "Excess (pcs)")}
                          stroke="#E11D48"
                          strokeWidth={2.5}
                          dot={{ r: 3.5, fill: "#E11D48" }}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </ExpandableChartCard>
            )}
            {/* Chart 5: Cancelled Bags (CXLD) by Station */}
            <ExpandableChartCard
              variant="asky"
              icon={<Trash2 className="w-4 h-4 text-rose-500" />}
              title={pick(
                "Bagages supprimés (CXLD) par station",
                "Cancelled Bags (CXLD) by Station"
              )}
              subtitle={`${summary.cancelledBags} CXLD · ${summary.cancelledByStationChart.length} station(s)`}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
            >
              {(isExpanded) => {
                const cxldData = isExpanded
                  ? summary.cancelledByStationChart
                  : summary.cancelledByStationChart.slice(0, 12);
                if (cxldData.length === 0) {
                  return (
                    <div className="h-56 flex items-center justify-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
                      {pick(
                        "Aucun bagage supprimé (CXLD) dans cette sélection.",
                        "No cancelled (CXLD) bags in this selection."
                      )}
                    </div>
                  );
                }
                return (
                  <div className={isExpanded ? "h-full w-full" : "h-56 w-full"}>
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart
                        data={cxldData}
                        margin={{ top: 16, right: 16, left: 2, bottom: 16 }}
                      >
                        <defs>
                          <linearGradient id="bagCxldSt" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#FB7185" />
                            <stop offset="100%" stopColor="#E11D48" />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                        <XAxis
                          dataKey="station"
                          interval={isExpanded ? 0 : "preserveStartEnd"}
                          angle={cxldData.length > 8 ? -30 : 0}
                          textAnchor={cxldData.length > 8 ? "end" : "middle"}
                          tick={{ fill: axisTickColor, fontSize: 10.5, fontFamily: "monospace", fontWeight: 700 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          allowDecimals={false}
                          tick={{ fill: axisTickColor, fontSize: 10.5, fontFamily: "monospace" }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Legend wrapperStyle={{ fontSize: "10.5px" }} />
                        <Bar
                          dataKey="cancelledBags"
                          name={pick("Bagages CXLD", "CXLD Bags")}
                          fill="#E11D48"
                          maxBarSize={34}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="bagCxldSt"
                              sideColor="#9F1239"
                              topColor="#FDA4AF"
                              showShadow
                            />
                          )}
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                );
              }}
            </ExpandableChartCard>
          </div>
        </div>
      )}

      {/* Fluent Side Drawer keyed on Selected Bag */}
      {activeSelectedRow && (() => {
        const pax = activeSelectedRow.pax;
        const bag = activeSelectedRow.bag;
        const rec = activeSelectedRow.reconciled;
        const dossierEmds = Array.from(
          new Set([
            ...(pax.emdNumbers || []).map(normalizeEmdNumber).filter(Boolean),
            ...(pax.ancillaries || [])
              .map((a) => normalizeEmdNumber(a.emdNumber))
              .filter(Boolean),
          ])
        );

        return (
          <div className="fixed inset-0 z-50 bg-[#321B0A]/50 dark:bg-black/70 backdrop-blur-xs flex justify-end animate-in fade-in duration-200">
            <div className="bg-white dark:bg-[#1F1209] w-full max-w-2xl h-full border-l border-[#E6D7C3] dark:border-[#4C2812] shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-right duration-300">
              {/* Drawer Header */}
              <div className="px-6 py-4 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex items-center justify-between gap-4 shrink-0">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center flex-wrap gap-2 text-xs font-mono text-[#6E472B] dark:text-[#DECAB1]">
                    <span className="font-bold text-[#4C2812] dark:text-[#F7BA42] inline-flex items-center gap-1.5">
                      <Luggage className="w-4 h-4 text-[#E89C1D]" />
                      {activeSelectedRow.flightLabel} · {activeSelectedRow.origin} →{" "}
                      {activeSelectedRow.destination} ({activeSelectedRow.date})
                    </span>
                    {pax.pnr && (
                      <span className="px-2 py-0.5 rounded bg-[#F7BA42] text-[#1F1209] font-black text-[11px]">
                        PNR: {pax.pnr}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 mt-1.5">
                    <h3
                      className={`text-lg font-extrabold font-mono ${
                        bag.isCancelled
                          ? "text-rose-700 dark:text-rose-300"
                          : "text-[#321B0A] dark:text-[#FAF7F2]"
                      }`}
                    >
                      {bag.carrier || "KP"} {activeSelectedRow.bagTag}
                    </h3>

                    <button
                      type="button"
                      onClick={() => handleCopySingleBag(activeSelectedRow.bagTag)}
                      className="p-1 rounded-md hover:bg-[#E89C1D]/20 text-[#6E472B] dark:text-[#DECAB1] cursor-pointer"
                    >
                      {copiedBagTag === activeSelectedRow.bagTag ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>

                    {bag.isCancelled && (
                      <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-black text-[10px]">
                        CXLD
                      </span>
                    )}
                    {bag.isVolSep && (
                      <span className="px-2 py-0.5 rounded bg-amber-500 text-[#1F1209] font-black text-[10px]">
                        VOLSEP
                      </span>
                    )}
                    {bag.isPriority && (
                      <span className="px-2 py-0.5 rounded bg-sky-600 text-white font-black text-[10px]">
                        PRIORITY
                      </span>
                    )}
                    {bag.isExcessMarked && !bag.isCancelled && (
                      <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-black text-[10px]">
                        {pick("EXCÈS", "EXCESS")}
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedBagId(null)}
                  className="p-2 rounded-lg text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#E89C1D]/20 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Drawer Body */}
              <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs font-mono">
                {/* 1. Cohesive Bag & Passenger Details (Zero Duplication) */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 bg-[#FAF7F2] dark:bg-[#28170C] p-4 rounded-xl border border-[#E6D7C3] dark:border-[#4C2812]">
                  <div className="col-span-2">
                    <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                      {pick("Passager", "Passenger")}
                    </div>
                    <div className="font-sans font-bold text-sm text-[#321B0A] dark:text-[#FAF7F2] mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span>{pax.fullNameDisplay}</span>
                      {pax.hasInfant && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 font-mono text-[10px] font-bold inline-flex items-center gap-0.5">
                          <Baby className="w-3 h-3" />
                          INF
                        </span>
                      )}
                      {pax.isWebCheckin && (
                        <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 font-mono text-[10px] font-bold">
                          WB
                        </span>
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                      {pick("Siège / Cabine", "Seat / Cabin")}
                    </div>
                    <div className="font-bold text-sm text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                      {pax.seat || "—"} · {pax.cabinClass}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                      {pick("Poids Bagage", "Bag Weight")}
                    </div>
                    <div
                      className={`font-bold text-sm mt-0.5 ${
                        bag.isCancelled
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-[#321B0A] dark:text-[#FAF7F2]"
                      }`}
                    >
                      {bag.hasMissingWeight ? "N/D" : `${bag.weight} kg`}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                      {pick("Destination finale", "Final Destination")}
                    </div>
                    <div className="font-bold text-sm text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                      {bag.destination || activeSelectedRow.destination || "—"}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                      {pick("Transporté / Franchise", "Carried / Allowance")}
                    </div>
                    <div className="font-bold text-sm text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                      {rec.activeBagsCount}/{pax.allowedBagsCount} pcs ·{" "}
                      {rec.activeTotalWeight}/{pax.allowedTotalWeight} kg
                    </div>
                  </div>

                  <div className="col-span-2 sm:col-span-3 pt-2 border-t border-[#E6D7C3]/70 dark:border-[#4C2812]">
                    <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                      {pick("Routing complet", "Complete Routing")}
                    </div>
                    <div className="font-bold text-xs text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                      {activeSelectedRow.fullRouting ||
                        `${activeSelectedRow.origin} → ${bag.destination || activeSelectedRow.destination}`}
                    </div>
                  </div>

                  <div className="col-span-2 sm:col-span-3 pt-2 border-t border-[#E6D7C3]/70 dark:border-[#4C2812] flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                        {pick("Enregistrement", "Check-in")}
                      </div>
                      <div
                        className="font-bold text-xs text-[#321B0A] dark:text-[#FAF7F2] mt-0.5"
                        title={bag.checkinAgent || ""}
                      >
                        {bag.checkinAgent
                          ? `${bag.checkinStation || activeSelectedRow.origin} (${resolveAgentName({
                              compositeCode: bag.checkinAgent,
                              station: bag.checkinStation || activeSelectedRow.origin,
                            })}) · ${bag.checkinTime || ""} ${bag.checkinDate || ""}`.trim()
                          : `${activeSelectedRow.origin} · ${pick("Manifeste DCS", "DCS Manifest")}`}
                      </div>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-sans font-bold text-[11px] ${
                        pax.baggageCompliance === "ECART_NON_COUVERT"
                          ? "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                          : pax.baggageCompliance === "COUVERT_EMD"
                          ? "bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300"
                          : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                      }`}
                    >
                      {pax.baggageCompliance === "ECART_NON_COUVERT"
                        ? pick("Écart sans EMD", "Uncovered Excess")
                        : pax.baggageCompliance === "COUVERT_EMD"
                        ? pick("Couvert EMD", "EMD Covered")
                        : pick("Conforme Franchise", "Compliant")}
                    </span>
                  </div>

                  {bag.excessReason && !bag.isCancelled && (
                    <div className="col-span-2 sm:col-span-3 pt-2 border-t border-[#E6D7C3]/70 dark:border-[#4C2812] text-rose-700 dark:text-rose-300 font-sans font-bold">
                      {bag.excessReason}
                    </div>
                  )}
                </div>

                {/* 2. All Bags on Same Dossier with Excess Count */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-sans font-bold text-xs text-[#4C2812] dark:text-[#F7BA42] uppercase tracking-wider flex items-center gap-1.5">
                      <Luggage className="w-3.5 h-3.5" />
                      <span>
                        {pick(
                          `Bagages du dossier (${rec.bags.length})`,
                          `Bags on Dossier (${rec.bags.length})`
                        )}
                      </span>
                    </div>

                    <span
                      className={`px-2.5 py-0.5 rounded font-sans font-bold text-[11px] ${
                        rec.excessMarkedCount > 0
                          ? "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-300 dark:border-rose-800"
                          : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                      }`}
                    >
                      {rec.excessMarkedCount}{" "}
                      {pick(
                        rec.excessMarkedCount > 1 ? "excédents" : "excédent",
                        rec.excessMarkedCount > 1 ? "excess bags" : "excess bag"
                      )}
                      {rec.excessMarkedWeight > 0
                        ? ` (${rec.excessMarkedWeight} kg)`
                        : ""}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {rec.bags.map((b, i) => {
                      const isCurrent = b.tag === activeSelectedRow.bagTag;
                      const matchRow = scopedBagRows.find(
                        (r) =>
                          r.flightId === activeSelectedRow.flightId &&
                          r.pax.id === pax.id &&
                          r.bagTag === b.tag
                      );
                      return (
                        <div
                          key={`${b.tag}-${i}`}
                          onClick={() => {
                            if (matchRow) setSelectedBagId(matchRow.id);
                          }}
                          className={`p-3 rounded-xl border space-y-1.5 transition ${
                            matchRow ? "cursor-pointer" : ""
                          } ${isCurrent ? "ring-2 ring-[#E89C1D]" : ""} ${
                            b.isCancelled
                              ? "bg-rose-50 dark:bg-rose-950/40 border-rose-500 text-rose-800 dark:text-rose-200"
                              : b.isExcessMarked
                              ? "bg-amber-50 dark:bg-amber-950/30 border-amber-400"
                              : "bg-[#FAF7F2] dark:bg-[#28170C] border-[#E6D7C3] dark:border-[#4C2812]"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`font-bold text-sm ${
                                  b.isCancelled
                                    ? "text-rose-700 dark:text-rose-300"
                                    : "text-[#321B0A] dark:text-[#FAF7F2]"
                                }`}
                              >
                                {b.carrier || "KP"} {b.tag}
                              </span>
                              <span
                                className={`font-bold ${
                                  b.isCancelled
                                    ? "text-rose-700 dark:text-rose-300"
                                    : "text-[#4C2812] dark:text-[#F7BA42]"
                                }`}
                              >
                                {b.hasMissingWeight ? "N/D" : `${b.weight} KG`}
                              </span>
                              {b.destination && (
                                <span className="px-1.5 py-0.5 rounded bg-white/80 dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] text-[10px]">
                                  → {b.destination}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {b.isCancelled && (
                                <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-black text-[10px]">
                                  CXLD
                                </span>
                              )}
                              {b.isVolSep && (
                                <span className="px-2 py-0.5 rounded bg-amber-500 text-[#1F1209] font-black text-[10px]">
                                  VOLSEP
                                </span>
                              )}
                              {b.isPriority && (
                                <span className="px-2 py-0.5 rounded bg-sky-600 text-white font-black text-[10px]">
                                  PRIORITY
                                </span>
                              )}
                              {b.isExcessMarked && !b.isCancelled && (
                                <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-black text-[10px]">
                                  {pick("EXCÈS", "EXCESS")}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] opacity-90">
                            <div>
                              {b.checkinAgent ? (
                                <span title={b.checkinAgent}>
                                  BY{" "}
                                  <strong>
                                    {resolveAgentName({
                                      compositeCode: b.checkinAgent,
                                      station: b.checkinStation || activeSelectedRow.origin,
                                    })}
                                  </strong>{" "}
                                  ({b.checkinStation}) · {b.checkinTime} /{" "}
                                  {b.checkinDate}
                                </span>
                              ) : (
                                <span>
                                  {pick("Manifeste DCS", "DCS Manifest")}
                                </span>
                              )}
                            </div>
                            {b.excessReason && !b.isCancelled && (
                              <span className="font-sans font-bold text-rose-700 dark:text-rose-300">
                                {b.excessReason}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* 3. EMD Details Issued on This Dossier + Excess QTY & Franchise Discrepancy Check */}
                {(dossierEmds.length > 0 || rec.excessMarkedCount > 0) && (() => {
                  const emdItemsWithQty = dossierEmds.map((cleanEmd) => {
                    const detail = emdDetailsMap[cleanEmd];
                    const matchingAnc = (pax.ancillaries || []).filter(
                      (a) => normalizeEmdNumber(a.emdNumber) === cleanEmd
                    );

                    let purchasedExcessQty = 0;
                    if (detail) {
                      const cls = classifyEmdBaggagePieces(detail);
                      if (cls.isExcessBaggage) {
                        purchasedExcessQty =
                          cls.pieces32kg + cls.pieces23kg + cls.specialBagPieces;
                      }
                    } else if (matchingAnc.length > 0) {
                      const bgAncs = matchingAnc.filter((a) => {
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
                      const byCoupon = new Map<string, number>();
                      bgAncs.forEach((a, idx) => {
                        const k = (a.emdCoupon || `IDX-${idx}`).toUpperCase();
                        const qVal = a.quantity && a.quantity > 0 ? a.quantity : 1;
                        byCoupon.set(k, Math.max(byCoupon.get(k) || 0, qVal));
                      });
                      purchasedExcessQty = Array.from(byCoupon.values()).reduce(
                        (s, v) => s + v,
                        0
                      );
                    }

                    return { cleanEmd, detail, matchingAnc, purchasedExcessQty };
                  });

                  const totalEmdExcessQty = emdItemsWithQty.reduce(
                    (sum, item) => sum + item.purchasedExcessQty,
                    0
                  );
                  const excessRequired = rec.excessMarkedCount;
                  const hasDiscrepancy =
                    excessRequired !== totalEmdExcessQty &&
                    (excessRequired > 0 || totalEmdExcessQty > 0);
                  const isCoveredMatch =
                    excessRequired > 0 && totalEmdExcessQty === excessRequired;

                  return (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-sans font-bold text-xs text-[#4C2812] dark:text-[#F7BA42] uppercase tracking-wider flex items-center gap-1.5">
                          <CreditCard className="w-3.5 h-3.5" />
                          <span>
                            {pick(
                              `EMDs émis dans le dossier (${dossierEmds.length})`,
                              `EMDs Issued on Dossier (${dossierEmds.length})`
                            )}
                          </span>
                        </div>

                        {dossierEmds.length > 0 && (
                          <span className="px-2.5 py-0.5 rounded bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-mono font-black text-[11px]">
                            {pick("Total QTY Excédent EMD:", "Total EMD Excess QTY:")}{" "}
                            {totalEmdExcessQty}
                          </span>
                        )}
                      </div>

                      {/* Franchise vs EMD QTY Discrepancy Comparison Banner */}
                      <div
                        className={`p-3 rounded-xl border font-sans flex flex-wrap items-center justify-between gap-2 text-xs ${
                          hasDiscrepancy
                            ? "bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200"
                            : isCoveredMatch
                            ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                            : "bg-[#FAF7F2] dark:bg-[#28170C] border-[#E6D7C3] dark:border-[#4C2812] text-[#321B0A] dark:text-[#FAF7F2]"
                        }`}
                      >
                        <div className="flex items-center gap-2 font-bold">
                          {hasDiscrepancy ? (
                            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                          ) : (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          )}
                          <span>
                            {hasDiscrepancy
                              ? pick(
                                  "Discrepancy détectée (Franchise vs QTY EMD)",
                                  "Discrepancy Detected (Allowance vs EMD QTY)"
                                )
                              : isCoveredMatch
                              ? pick(
                                  "Conforme : QTY EMD couvre exactement l'excédent",
                                  "Compliant: EMD QTY matches excess bags"
                                )
                              : pick(
                                  "Aucun excédent bagage requis",
                                  "No excess bag required"
                                )}
                          </span>
                        </div>
                        <div className="font-mono font-bold text-[11px]">
                          {pick("Excédents:", "Excess:")} {excessRequired} ·{" "}
                          {pick("QTY EMD:", "EMD QTY:")} {totalEmdExcessQty}
                        </div>
                      </div>

                      {emdItemsWithQty.length > 0 && (
                        <div className="space-y-3">
                          {emdItemsWithQty.map(
                            ({
                              cleanEmd,
                              detail,
                              matchingAnc,
                              purchasedExcessQty,
                            }) => {
                              const statusBadge = getEmdStatusBadge(detail);
                              const issuance = getEmdIssuanceInfo(detail);
                              const langCode = locale === "fr-FR" ? "fr" : "en";

                              return (
                                <div
                                  key={cleanEmd}
                                  className="p-4 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] space-y-3"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6D7C3]/70 dark:border-[#4C2812] pb-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-extrabold text-sm text-[#4C2812] dark:text-[#F7BA42]">
                                        EMD {cleanEmd}
                                      </span>
                                      {detail && (
                                        <span
                                          className={`px-2 py-0.5 rounded font-black text-[10px] ${
                                            statusBadge.isUsed
                                              ? "bg-emerald-600 text-white"
                                              : "bg-amber-500 text-[#1F1209]"
                                          }`}
                                        >
                                          {statusBadge.code}
                                        </span>
                                      )}
                                      <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 dark:bg-sky-950/70 dark:text-sky-200 font-black text-[10px]">
                                        QTY {purchasedExcessQty}
                                      </span>
                                    </div>
                                    {detail?.totalValue && (
                                      <span className="font-extrabold text-sm text-emerald-700 dark:text-emerald-400">
                                        {formatEmdMonetaryValue(
                                          detail.totalValue,
                                          locale
                                        )}
                                      </span>
                                    )}
                                  </div>

                                  {detail ? (
                                    <div className="space-y-2.5">
                                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-[11px]">
                                        <div>
                                          <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                                            {pick(
                                              "Raison d'émission",
                                              "Reason for Issuance"
                                            )}
                                          </div>
                                          <div className="font-sans font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                            {detail.reasonForIssuance || "—"}
                                          </div>
                                        </div>

                                        <div>
                                          <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                                            {pick("Date d'émission", "Issue Date")}
                                          </div>
                                          <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                            {detail.dateOfIssue || "—"}
                                          </div>
                                        </div>

                                        <div>
                                          <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                                            {pick(
                                              "Billet associé",
                                              "Connected Ticket"
                                            )}
                                          </div>
                                          <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                            {detail.issuedInConnectionWith || "—"}
                                          </div>
                                        </div>

                                        <div>
                                          <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                                            {pick(
                                              "Montant de base",
                                              "Base Amount"
                                            )}
                                          </div>
                                          <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                            {formatEmdMonetaryValue(
                                              detail.baseValue,
                                              locale
                                            )}
                                          </div>
                                        </div>

                                        <div>
                                          <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                                            {pick(
                                              "Paiement (FOP)",
                                              "Form of Payment"
                                            )}
                                          </div>
                                          <div className="font-sans font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                            {detail.fopSummary ||
                                              detail.fopEntries
                                                .map((f) =>
                                                  formatFopMethodLabel(
                                                    f.methodCode,
                                                    langCode
                                                  )
                                                )
                                                .join(", ") ||
                                              "—"}
                                          </div>
                                        </div>

                                        <div>
                                          <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                                            {pick(
                                              "Émetteur / Station",
                                              "Issuer / Station"
                                            )}
                                          </div>
                                          <div
                                            className="font-bold text-[#321B0A] dark:text-[#FAF7F2]"
                                            title={issuance.issuingAgent || ""}
                                          >
                                            {[
                                              issuance.issuingStation,
                                              issuance.issuingAgent
                                                ? resolveAgentName({
                                                    compositeCode: issuance.issuingAgent,
                                                    station: issuance.issuingStation,
                                                    signIn: issuance.issuingAgentSignIn,
                                                  })
                                                : "",
                                              issuance.issuingStationNumber
                                                ? `STA-${issuance.issuingStationNumber}`
                                                : "",
                                            ]
                                              .filter(Boolean)
                                              .join(" · ") ||
                                              detail.issuedAt ||
                                              "—"}
                                          </div>
                                        </div>
                                      </div>

                                      {detail.coupons.length > 0 && (
                                        <div className="pt-2 border-t border-[#E6D7C3]/70 dark:border-[#4C2812] space-y-1">
                                          {detail.coupons.map((cpn, cIdx) => (
                                            <div
                                              key={`${cpn.couponNumber}-${cIdx}`}
                                              className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1F1209] border border-[#E6D7C3]/60 dark:border-[#4C2812] text-[11px]"
                                            >
                                              <div className="flex flex-wrap items-center gap-2">
                                                <span className="font-bold text-[#8C5214] dark:text-[#F7BA42]">
                                                  {formatEmdRouteCouponLabel(cpn.route, cpn.couponNumber)}
                                                </span>
                                                {cpn.rfisc && (
                                                  <span className="text-[10px] opacity-80">
                                                    {cpn.rfisc}
                                                    {cpn.reasonForIssuanceSubCode
                                                      ? ` · ${cpn.reasonForIssuanceSubCode}`
                                                      : ""}
                                                  </span>
                                                )}
                                              </div>
                                              <span className="font-bold text-[10px] uppercase">
                                                {cpn.status}
                                                {cpn.quantity !== undefined
                                                  ? ` · QTY ${cpn.quantity}`
                                                  : ""}
                                              </span>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="text-[11px] font-sans text-[#6E472B] dark:text-[#DECAB1] space-y-1">
                                      {matchingAnc.length > 0 ? (
                                        matchingAnc.map((anc, aIdx) => {
                                          const pair = formatEmdRouteCouponLabel(
                                            anc.route,
                                            anc.emdCoupon
                                          );
                                          return (
                                            <div key={aIdx} className="flex flex-wrap items-center gap-1.5">
                                              <strong className="font-mono">
                                                {anc.serviceType || anc.flightCode}
                                              </strong>
                                              {pair && (
                                                <span className="px-1.5 py-0.5 rounded bg-[#E6D7C3]/70 dark:bg-[#3A2212] text-[#4C2812] dark:text-[#F7BA42] font-mono font-bold text-[10px]">
                                                  {pair}
                                                </span>
                                              )}
                                              {anc.description
                                                ? <span>· {anc.description}</span>
                                                : null}
                                              {anc.quantity
                                                ? <span>(QTY {anc.quantity})</span>
                                                : null}
                                            </div>
                                          );
                                        })
                                      ) : (
                                        <div>
                                          {pick(
                                            "Détails WEMD non encore importés dans Gestion EMD.",
                                            "WEMD details not yet imported in EMD Management."
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            }
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* Drawer Footer */}
              <div className="px-6 py-4 bg-[#FAF7F2] dark:bg-[#28170C] border-t border-[#E6D7C3] dark:border-[#4C2812] flex items-center justify-between shrink-0">
                <span className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
                  {bag.carrier || "KP"} {activeSelectedRow.bagTag} ·{" "}
                  {pax.pnr || pax.fullNameDisplay}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedBagId(null)}
                  className="px-4 py-2 rounded-xl bg-[#4C2812] text-[#F7BA42] font-bold text-xs cursor-pointer hover:bg-[#321B0A]"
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
