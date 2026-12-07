/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowRightLeft,
  Calendar,
  FileSpreadsheet,
  FileText,
  MapPin,
  PlaneLanding,
  PlaneTakeoff,
  Search,
  Upload,
  Users,
  X,
} from "lucide-react";
import {
  FlightScheduleParseResult,
  FlightSegment,
  FlightStatusDetail,
  ManifestFlight,
  ManifestParseResult,
} from "../../types";
import { StoredManifestDayRecord } from "../../utils/manifestDb";
import { aggregateManifestFlights } from "../../utils/manifestParser";
import {
  buildStationConnectionMatrixForRange,
  getAvailableHubDates,
  getAvailableHubStations,
  HubConnectionPassengerEntry,
  HubMatrixMode,
} from "../../utils/hubConnectionMatrix";
import {
  formatDcsDateToIso,
  formatIsoDateToDcs,
} from "../../utils/flightParser";
import {
  exportHubConnectionMatrixToExcel,
  exportHubConnectionMatrixToPDF,
} from "../../utils/hubConnectionExport";
import { useLanguage } from "../../context/LanguageContext";

interface HubConnectionsModuleProps {
  savedRecords: StoredManifestDayRecord[];
  activeManifest: ManifestParseResult | null;
  scheduleData: FlightScheduleParseResult | null;
  storedScheduleSegments: FlightSegment[];
  flightStatusDetails: FlightStatusDetail[];
  onGoToManifestUpload?: () => void;
  onGoToSchedule?: () => void;
}

interface SelectedCellDrilldown {
  title: string;
  subtitle: string;
  passengers: HubConnectionPassengerEntry[];
}

const PREPARED_BY_STORAGE_KEY = "kp_hub_matrix_prepared_by_v1";
const CROSS_CHECKED_BY_STORAGE_KEY = "kp_hub_matrix_cross_checked_by_v1";
const MATRIX_MODE_STORAGE_KEY = "kp_hub_matrix_mode_v1";

function loadMatrixModePref(): HubMatrixMode {
  try {
    if (typeof window === "undefined") return "REAL";
    return window.localStorage.getItem(MATRIX_MODE_STORAGE_KEY) === "FORECAST"
      ? "FORECAST"
      : "REAL";
  } catch {
    return "REAL";
  }
}

function loadTextPref(key: string): string {
  try {
    return typeof window !== "undefined" ? window.localStorage.getItem(key) || "" : "";
  } catch {
    return "";
  }
}

export const HubConnectionsModule: React.FC<HubConnectionsModuleProps> = ({
  savedRecords,
  activeManifest,
  scheduleData,
  storedScheduleSegments,
  flightStatusDetails,
  onGoToManifestUpload,
  onGoToSchedule,
}) => {
  const { pick } = useLanguage();

  // Merge all unique ManifestFlights across archive + active manifest
  const allFlights = useMemo<ManifestFlight[]>(() => {
    const raw: ManifestFlight[] = [];
    for (const rec of savedRecords) {
      raw.push(...rec.data.flights);
    }
    if (activeManifest) {
      raw.push(...activeManifest.flights);
    }
    if (raw.length === 0) return [];
    return aggregateManifestFlights(raw).flights;
  }, [savedRecords, activeManifest]);

  // Merge all unique ScheduleSegments across active schedule + stored history
  const allScheduleSegments = useMemo<FlightSegment[]>(() => {
    const map = new Map<string, FlightSegment>();
    for (const seg of storedScheduleSegments || []) {
      map.set(`${seg.date}|${seg.flightNumber}|${seg.origin}|${seg.destination}`, seg);
    }
    for (const seg of scheduleData?.segments || []) {
      map.set(`${seg.date}|${seg.flightNumber}|${seg.origin}|${seg.destination}`, seg);
    }
    return Array.from(map.values());
  }, [scheduleData, storedScheduleSegments]);

  const availableStations = useMemo(
    () => getAvailableHubStations(allFlights, allScheduleSegments),
    [allFlights, allScheduleSegments]
  );

  const availableDates = useMemo(
    () => getAvailableHubDates(allFlights, allScheduleSegments),
    [allFlights, allScheduleSegments]
  );

  const dateBounds = useMemo(() => {
    if (availableDates.length === 0) {
      return {
        latestIso: "",
        earliestIso: "",
      };
    }
    const sortedAsc = availableDates
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const first = sortedAsc[0];
    const latestManifest =
      availableDates.find((d) => d.manifestFlightsCount > 0) ||
      sortedAsc[sortedAsc.length - 1];
    const toIso = (d: typeof first) => {
      const yrNum = parseInt(d.extractedYear || "26", 10);
      const fullYr = Number.isFinite(yrNum)
        ? yrNum < 100
          ? 2000 + yrNum
          : yrNum
        : new Date().getFullYear();
      return formatDcsDateToIso(d.dateKey, fullYr);
    };
    return {
      earliestIso: toIso(first),
      latestIso: toIso(latestManifest),
    };
  }, [availableDates]);

  const [selectedStation, setSelectedStation] = useState<string>("LFW");
  const [startDateIso, setStartDateIso] = useState<string>(() => dateBounds.latestIso);
  const [endDateIso, setEndDateIso] = useState<string>(() => dateBounds.latestIso);
  const [matrixMode, setMatrixMode] = useState<HubMatrixMode>(() => loadMatrixModePref());

  // Sync default date interval when data loads asynchronously
  useEffect(() => {
    if (!dateBounds.latestIso) return;
    setStartDateIso((prev) => prev || dateBounds.latestIso);
    setEndDateIso((prev) => prev || dateBounds.latestIso);
  }, [dateBounds.latestIso]);

  useEffect(() => {
    try {
      window.localStorage.setItem(MATRIX_MODE_STORAGE_KEY, matrixMode);
    } catch {
      // Ignore storage quota errors
    }
  }, [matrixMode]);

  const [preparedBy, setPreparedBy] = useState<string>(() =>
    loadTextPref(PREPARED_BY_STORAGE_KEY)
  );
  const [crossCheckedBy, setCrossCheckedBy] = useState<string>(() =>
    loadTextPref(CROSS_CHECKED_BY_STORAGE_KEY)
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(PREPARED_BY_STORAGE_KEY, preparedBy);
    } catch {
      // Ignore storage quota errors
    }
  }, [preparedBy]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CROSS_CHECKED_BY_STORAGE_KEY, crossCheckedBy);
    } catch {
      // Ignore storage quota errors
    }
  }, [crossCheckedBy]);

  const matrix = useMemo(() => {
    if (!startDateIso) return null;
    const startKey = formatIsoDateToDcs(startDateIso);
    const endKey = formatIsoDateToDcs(endDateIso || startDateIso);
    if (!startKey) return null;
    return buildStationConnectionMatrixForRange({
      station: selectedStation,
      startDateKey: startKey,
      endDateKey: endKey || startKey,
      startIso: startDateIso,
      endIso: endDateIso || startDateIso,
      flights: allFlights,
      scheduleSegments: allScheduleSegments,
      flightStatusDetails,
      mode: matrixMode,
    });
  }, [
    selectedStation,
    startDateIso,
    endDateIso,
    allFlights,
    allScheduleSegments,
    flightStatusDetails,
    matrixMode,
  ]);

  const [hoveredCell, setHoveredCell] = useState<{
    rowKey: string;
    colKey: string;
  } | null>(null);
  const [drilldown, setDrilldown] = useState<SelectedCellDrilldown | null>(null);
  const [drilldownQuery, setDrilldownQuery] = useState<string>("");

  const filteredDrilldownPassengers = useMemo(() => {
    if (!drilldown) return [];
    const q = drilldownQuery.trim().toUpperCase();
    if (!q) return drilldown.passengers;
    return drilldown.passengers.filter(
      (p) =>
        p.fullName.toUpperCase().includes(q) ||
        p.pnr.toUpperCase().includes(q) ||
        p.ticketNumber.toUpperCase().includes(q) ||
        p.origin.toUpperCase().includes(q) ||
        p.destination.toUpperCase().includes(q) ||
        (p.travelDate || "").toUpperCase().includes(q) ||
        (p.inboundDate || "").toUpperCase().includes(q) ||
        (p.outboundDate || "").toUpperCase().includes(q)
    );
  }, [drilldown, drilldownQuery]);

  const hasAnyData = allFlights.length > 0 || allScheduleSegments.length > 0;

  const hasAnyManifestInMatrix = useMemo(() => {
    if (!matrix) return false;
    return (
      matrix.inboundRows.some((r) => r.hasManifest) ||
      matrix.outboundColumns.some((c) => c.hasManifest)
    );
  }, [matrix]);

  if (!hasAnyData || !matrix) {
    return (
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-8 text-center shadow-xs space-y-5 max-w-2xl mx-auto mt-6">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-[#FAF7F2] dark:bg-[#2A180D] border border-[#E6D7C3] dark:border-[#4C2812] flex items-center justify-center text-[#E89C1D]">
          <ArrowRightLeft className="w-7 h-7" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-extrabold text-[#4C2812] dark:text-[#F7BA42]">
            {pick(
              "Matrice de Connexion Hub & Escale",
              "Hub & Station Connection Matrix"
            )}
          </h2>
          <p className="text-sm text-[#7A5C43] dark:text-[#DECAB1]">
            {pick(
              "Importez vos manifestes DCS et votre Flight Schedule (avec PTRG*) pour générer la matrice des correspondances par station et l'exporter en PDF et Excel.",
              "Import your DCS manifests and Flight Schedule (with PTRG*) to build the station connection matrix and export it to PDF and Excel."
            )}
          </p>
        </div>
        {(onGoToManifestUpload || onGoToSchedule) && (
          <div className="flex flex-wrap items-center justify-center gap-3">
            {onGoToManifestUpload && (
              <button
                type="button"
                onClick={onGoToManifestUpload}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#4C2812] hover:bg-[#321B0A] text-[#F7BA42] text-xs font-bold cursor-pointer transition-colors"
              >
                <Upload className="w-4 h-4" />
                {pick("Importer des Manifestes", "Import Manifests")}
              </button>
            )}
            {onGoToSchedule && (
              <button
                type="button"
                onClick={onGoToSchedule}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#2A180D] border border-[#E6D7C3] dark:border-[#4C2812] text-[#4C2812] dark:text-[#F3E9D8] hover:border-[#E89C1D] text-xs font-bold cursor-pointer transition-colors"
              >
                <Calendar className="w-4 h-4" />
                {pick("Ouvrir Flight Schedule", "Open Flight Schedule")}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  const formatPct = (val: number | null, digits = 0) =>
    val === null ? "—" : `${(val * 100).toFixed(digits)}%`;

  const formatCellCount = (val: number | null) =>
    val === null ? "—" : String(val);

  return (
    <div className="space-y-4">
      {/* Control Header & Export Toolbar */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <ArrowRightLeft className="w-5 h-5 text-[#E89C1D] shrink-0" />
              <h1 className="text-base sm:text-lg font-extrabold text-[#4C2812] dark:text-[#F7BA42] tracking-tight">
                {`ASKY AIRLINES : Daily Connection Matrix at HUB ${matrix.station}`}
              </h1>
            </div>
            <p className="text-xs text-[#7A5C43] dark:text-[#DECAB1]">
              {pick(
                "Matrice croisée arrivées / départs avec correspondances KP & compagnies partenaires, immatriculations A/C, ETA et capacités PTRG*.",
                "Inbound / outbound cross-matrix with KP & partner airline transfers, aircraft registrations, ETA and PTRG* capacities."
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                exportHubConnectionMatrixToPDF(matrix, {
                  preparedBy,
                  crossCheckedBy,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4C2812] hover:bg-[#321B0A] text-[#F7BA42] text-xs font-bold cursor-pointer transition-colors shadow-xs"
            >
              <FileText className="w-3.5 h-3.5" />
              {pick("Exporter PDF", "Export PDF")}
            </button>
            <button
              type="button"
              onClick={() =>
                exportHubConnectionMatrixToExcel(matrix, {
                  preparedBy,
                  crossCheckedBy,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#E89C1D] hover:bg-[#D48A14] text-[#1F1209] text-xs font-bold cursor-pointer transition-colors shadow-xs"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              {pick("Exporter Excel", "Export Excel")}
            </button>
          </div>
        </div>

        {/* Selectors Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-12 gap-3 pt-2 border-t border-[#EFE5D8] dark:border-[#3A2010]">
          {/* Station Picker (Clean station codes only, no counts) */}
          <label className="block space-y-1 xl:col-span-2">
            <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#7A5C43] dark:text-[#DECAB1]">
              <MapPin className="w-3.5 h-3.5 text-[#E89C1D]" />
              {pick("Station", "Station")}
            </span>
            <div className="flex items-center gap-1.5">
              <select
                value={selectedStation}
                onChange={(e) => setSelectedStation(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#140B05] border border-[#E6D7C3] dark:border-[#4C2812] text-xs font-bold text-[#321B0A] dark:text-[#F3E9D8] focus:outline-none focus:border-[#E89C1D]"
              >
                {availableStations.map((st) => (
                  <option key={st.code} value={st.code}>
                    {st.code}
                  </option>
                ))}
              </select>
              {selectedStation !== "LFW" && (
                <button
                  type="button"
                  onClick={() => setSelectedStation("LFW")}
                  className="px-2.5 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#2A180D] border border-[#E6D7C3] dark:border-[#4C2812] text-[11px] font-bold text-[#4C2812] dark:text-[#F7BA42] hover:border-[#E89C1D] cursor-pointer shrink-0"
                  title={pick("Revenir à LFW", "Reset to LFW")}
                >
                  LFW
                </button>
              )}
            </div>
          </label>

          {/* Date Interval Picker */}
          <div className="space-y-1 xl:col-span-5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#7A5C43] dark:text-[#DECAB1]">
                <Calendar className="w-3.5 h-3.5 text-[#E89C1D]" />
                {pick("Intervalle de dates", "Date Range")}
              </span>
              {dateBounds.earliestIso &&
                dateBounds.latestIso &&
                dateBounds.earliestIso !== dateBounds.latestIso && (
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setStartDateIso(dateBounds.latestIso);
                        setEndDateIso(dateBounds.latestIso);
                      }}
                      className="text-[#7A5C43] dark:text-[#DECAB1] hover:text-[#E89C1D] font-semibold cursor-pointer"
                    >
                      {pick("Dernier jour", "Latest day")}
                    </button>
                    <span className="text-[#D8C7B3] dark:text-[#4C2812]">·</span>
                    <button
                      type="button"
                      onClick={() => {
                        setStartDateIso(dateBounds.earliestIso);
                        setEndDateIso(dateBounds.latestIso);
                      }}
                      className="text-[#7A5C43] dark:text-[#DECAB1] hover:text-[#E89C1D] font-semibold cursor-pointer"
                    >
                      {pick("Toute la période", "Full period")}
                    </button>
                  </div>
                )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#FAF7F2] dark:bg-[#140B05] border border-[#E6D7C3] dark:border-[#4C2812]">
                <span className="text-[11px] font-bold text-[#7A5C43] dark:text-[#DECAB1] shrink-0">
                  {pick("Du", "From")}
                </span>
                <input
                  type="date"
                  value={startDateIso}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setStartDateIso(nextStart);
                    if (endDateIso && nextStart && nextStart > endDateIso) {
                      setEndDateIso(nextStart);
                    }
                  }}
                  className="w-full bg-transparent text-xs font-bold font-mono text-[#321B0A] dark:text-[#F3E9D8] focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#FAF7F2] dark:bg-[#140B05] border border-[#E6D7C3] dark:border-[#4C2812]">
                <span className="text-[11px] font-bold text-[#7A5C43] dark:text-[#DECAB1] shrink-0">
                  {pick("Au", "To")}
                </span>
                <input
                  type="date"
                  value={endDateIso}
                  onChange={(e) => {
                    const nextEnd = e.target.value;
                    setEndDateIso(nextEnd);
                    if (startDateIso && nextEnd && nextEnd < startDateIso) {
                      setStartDateIso(nextEnd);
                    }
                  }}
                  className="w-full bg-transparent text-xs font-bold font-mono text-[#321B0A] dark:text-[#F3E9D8] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Prepared By */}
          <label className="block space-y-1 xl:col-span-3">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#7A5C43] dark:text-[#DECAB1]">
              Prepared by
            </span>
            <input
              type="text"
              value={preparedBy}
              onChange={(e) => setPreparedBy(e.target.value)}
              placeholder={pick("Nom de l'agent / analyste", "Analyst name")}
              className="w-full px-3 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#140B05] border border-[#E6D7C3] dark:border-[#4C2812] text-xs text-[#321B0A] dark:text-[#F3E9D8] placeholder:text-[#9E846C] focus:outline-none focus:border-[#E89C1D]"
            />
          </label>

          {/* Cross-Checked By */}
          <label className="block space-y-1 xl:col-span-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#7A5C43] dark:text-[#DECAB1]">
              Cross-Checked by
            </span>
            <input
              type="text"
              value={crossCheckedBy}
              onChange={(e) => setCrossCheckedBy(e.target.value)}
              placeholder={pick("Nom du vérificateur", "Supervisor name")}
              className="w-full px-3 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#140B05] border border-[#E6D7C3] dark:border-[#4C2812] text-xs text-[#321B0A] dark:text-[#F3E9D8] placeholder:text-[#9E846C] focus:outline-none focus:border-[#E89C1D]"
            />
          </label>
        </div>

        {/* Matrix Basis Mode Selector: Réel vs Prévisionnel */}
        <div className="pt-2 border-t border-[#EFE5D8] dark:border-[#3A2010] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Users className="w-3.5 h-3.5 text-[#E89C1D] shrink-0" />
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#7A5C43] dark:text-[#DECAB1]">
              {pick("Base de calcul de la matrice", "Matrix Calculation Basis")}
            </span>
          </div>

          <div
            role="group"
            aria-label={pick("Mode de la matrice", "Matrix Mode")}
            className="inline-grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#FAF7F2] dark:bg-[#140B05] border border-[#E6D7C3] dark:border-[#4C2812]"
          >
            <button
              type="button"
              onClick={() => setMatrixMode("REAL")}
              title={pick(
                "Inclut uniquement les passagers ayant voyagé (avec siège attribué)",
                "Includes only traveled/seated passengers (assigned seat)"
              )}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                matrixMode === "REAL"
                  ? "bg-[#4C2812] text-[#F7BA42] shadow-xs"
                  : "text-[#7A5C43] dark:text-[#DECAB1] hover:text-[#321B0A] dark:hover:text-[#F3E9D8]"
              }`}
            >
              {pick("Réel (Avec sièges)", "Real (Seated)")}
            </button>
            <button
              type="button"
              onClick={() => setMatrixMode("FORECAST")}
              title={pick(
                "Inclut tous les passagers du manifeste, y compris ceux sans siège attribué",
                "Includes all manifest passengers, including unseated passengers"
              )}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                matrixMode === "FORECAST"
                  ? "bg-[#E89C1D] text-[#1F1209] shadow-xs"
                  : "text-[#7A5C43] dark:text-[#DECAB1] hover:text-[#321B0A] dark:hover:text-[#F3E9D8]"
              }`}
            >
              {pick("Prévisionnel (Tous passagers)", "Forecast (All Pax)")}
            </button>
          </div>
        </div>
      </div>

      {!hasAnyManifestInMatrix &&
        (matrix.inboundRows.length > 0 || matrix.outboundColumns.length > 0) && (
          <div className="bg-[#FDF4E3] dark:bg-[#2A180D] border border-[#E89C1D]/50 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-start sm:items-center gap-2.5 text-xs text-[#4C2812] dark:text-[#F3E9D8]">
              <Calendar className="w-4 h-4 text-[#E89C1D] shrink-0 mt-0.5 sm:mt-0" />
              <span>
                {pick(
                  "Vols pré-remplis depuis le Programme des vols (KP et codeshares/partenaires du programme). En attente des manifestes DCS pour renseigner les passagers (PAX), les correspondances (CNX) et les autres compagnies contenant des passagers venant de KP ou continuant sur KP.",
                  "Flights pre-filled from the Flight Schedule (KP and scheduled codeshare/partner flights). Waiting for DCS manifests to populate passenger totals (PAX), connections (CNX), and other airlines carrying passengers from or continuing onto KP."
                )}
              </span>
            </div>
            {onGoToManifestUpload && (
              <button
                type="button"
                onClick={onGoToManifestUpload}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#4C2812] hover:bg-[#321B0A] text-[#F7BA42] text-xs font-bold cursor-pointer transition-colors shrink-0 self-start sm:self-auto"
              >
                <Upload className="w-3.5 h-3.5" />
                {pick("Importer des Manifestes", "Import Manifests")}
              </button>
            )}
          </div>
        )}

      {/* Top KPI Strip Matching Template (IN / OUT / TTL + CNX & LOCAL) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-[#FAF6F0] dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-xs">
          <div className="px-4 py-2.5 bg-[#4A2C0A] dark:bg-[#140B05] text-white flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold tracking-wide">
              {`SYNTHÈSE ${matrix.station} · ${matrix.dateFormatted} · ${
                matrix.mode === "FORECAST"
                  ? pick("Prévisionnel", "Forecast")
                  : pick("Réel", "Real")
              }`}
            </span>
            <span className="text-[11px] text-[#F7BA42] font-mono tabular-nums">
              {`${matrix.summary.inAc} IN / ${matrix.summary.outAc} OUT`}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E6D7C3] dark:border-[#4C2812] text-[#7A5C43] dark:text-[#DECAB1]">
                  <th className="py-2 px-4 text-left font-bold">Indicateur KP</th>
                  <th className="py-2 px-4 text-right font-bold">IN</th>
                  <th className="py-2 px-4 text-right font-bold">OUT</th>
                  <th className="py-2 px-4 text-right font-bold bg-[#321B0A] text-[#F7BA42]">
                    TTL
                  </th>
                </tr>
              </thead>
              <tbody className="font-mono tabular-nums divide-y divide-[#EFE5D8] dark:divide-[#3A2010]">
                <tr>
                  <td className="py-2 px-4 font-sans font-bold text-[#321B0A] dark:text-[#F3E9D8]">
                    AC (Vols KP)
                  </td>
                  <td className="py-2 px-4 text-right font-semibold text-[#321B0A] dark:text-[#F3E9D8]">
                    {matrix.summary.inAc}
                  </td>
                  <td className="py-2 px-4 text-right font-semibold text-[#321B0A] dark:text-[#F3E9D8]">
                    {matrix.summary.outAc}
                  </td>
                  <td className="py-2 px-4 text-right font-bold text-[#4C2812] dark:text-[#F7BA42]">
                    {matrix.summary.ttlAc.toFixed(1)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-4 font-sans font-bold text-[#321B0A] dark:text-[#F3E9D8]">
                    Seats (Capacité CAP)
                  </td>
                  <td className="py-2 px-4 text-right font-semibold text-[#321B0A] dark:text-[#F3E9D8]">
                    {matrix.summary.inSeats.toLocaleString()}
                  </td>
                  <td className="py-2 px-4 text-right font-semibold text-[#321B0A] dark:text-[#F3E9D8]">
                    {matrix.summary.outSeats.toLocaleString()}
                  </td>
                  <td className="py-2 px-4 text-right font-bold text-[#4C2812] dark:text-[#F7BA42]">
                    {matrix.summary.ttlSeats.toLocaleString()}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-4 font-sans font-bold text-[#321B0A] dark:text-[#F3E9D8]">
                    Pax (Passagers)
                  </td>
                  <td className="py-2 px-4 text-right font-semibold text-[#321B0A] dark:text-[#F3E9D8]">
                    {matrix.summary.inPax.toLocaleString()}
                  </td>
                  <td className="py-2 px-4 text-right font-semibold text-[#321B0A] dark:text-[#F3E9D8]">
                    {matrix.summary.outPax.toLocaleString()}
                  </td>
                  <td className="py-2 px-4 text-right font-bold text-[#4C2812] dark:text-[#F7BA42]">
                    {matrix.summary.ttlPax.toLocaleString()}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 px-4 font-sans font-bold text-[#321B0A] dark:text-[#F3E9D8]">
                    SF% (Remplissage)
                  </td>
                  <td className="py-2 px-4 text-right font-bold text-[#321B0A] dark:text-[#F3E9D8]">
                    {formatPct(matrix.summary.inSf, 0)}
                  </td>
                  <td className="py-2 px-4 text-right font-bold text-[#321B0A] dark:text-[#F3E9D8]">
                    {formatPct(matrix.summary.outSf, 0)}
                  </td>
                  <td className="py-2 px-4 text-right font-extrabold bg-black text-white">
                    {formatPct(matrix.summary.ttlSf, 1)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Connections & Local Summary Cards */}
        <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-3">
          <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 flex items-center justify-between shadow-xs">
            <div className="space-y-0.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#7A5C43] dark:text-[#DECAB1]">
                {pick("Passagers en Correspondance (CNX)", "Connecting Pax (CNX)")}
              </p>
              <p className="text-2xl font-extrabold font-mono tabular-nums text-[#4C2812] dark:text-[#F7BA42]">
                {matrix.summary.totalConnections.toLocaleString()}
              </p>
            </div>
            <ArrowRightLeft className="w-6 h-6 text-[#E89C1D]" />
          </div>

          <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 flex items-center justify-between shadow-xs">
            <div className="space-y-0.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#7A5C43] dark:text-[#DECAB1]">
                {pick("Embarquement Local (LOCAL)", "Local Boarding (LOCAL)")}
              </p>
              <p className="text-2xl font-extrabold font-mono tabular-nums text-[#321B0A] dark:text-[#F3E9D8]">
                {matrix.summary.totalLocalOutbound.toLocaleString()}
              </p>
            </div>
            <PlaneTakeoff className="w-6 h-6 text-[#7A5C43] dark:text-[#DECAB1]" />
          </div>

          <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 flex items-center justify-between shadow-xs">
            <div className="space-y-0.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#7A5C43] dark:text-[#DECAB1]">
                {pick("Débarquement Local (LCL)", "Local Disembarking (LCL)")}
              </p>
              <p className="text-2xl font-extrabold font-mono tabular-nums text-[#321B0A] dark:text-[#F3E9D8]">
                {matrix.summary.totalLocalInbound.toLocaleString()}
              </p>
            </div>
            <PlaneLanding className="w-6 h-6 text-[#7A5C43] dark:text-[#DECAB1]" />
          </div>
        </div>
      </div>

      {/* Interactive Connection Matrix Sheet View */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl shadow-xs overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#EFE5D8] dark:border-[#3A2010] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-4 text-[#7A5C43] dark:text-[#DECAB1]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-emerald-100 dark:bg-emerald-900/60 border border-emerald-400/50 inline-block" />
              {pick("Vols Compagnies Partenaires", "Partner Airlines")}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-xs bg-amber-50 dark:bg-amber-900/40 border border-amber-300/60 inline-block" />
              {pick("Champs Schedule / PTRG* (A/C, ETA)", "Schedule / PTRG* Fields (A/C, ETA)")}
            </span>
          </div>
          <span className="text-[11px] text-[#7A5C43] dark:text-[#DECAB1]">
            {pick(
              "Cliquez sur une cellule non nulle pour afficher la liste nominative des passagers.",
              "Click any non-zero cell to inspect connecting passenger details."
            )}
          </span>
        </div>

        <div className="overflow-x-auto max-h-[75vh] overflow-y-auto">
          <table className="border-collapse text-[11px] w-max min-w-full">
            <thead className="sticky top-0 z-20 bg-white dark:bg-[#1F1209]">
              {/* Row 2: FLT # */}
              <tr className="border-b border-[#D8C7B3] dark:border-[#4C2812]">
                <th
                  colSpan={9}
                  rowSpan={2}
                  className="sticky left-0 z-30 bg-[#FAF6F0] dark:bg-[#2A180D] text-left px-3 py-2 border-r border-[#D8C7B3] dark:border-[#4C2812] align-middle"
                >
                  <div className="text-xs font-extrabold text-[#4A2C0A] dark:text-[#F7BA42]">
                    {`HUB ${matrix.station} — ${matrix.dateFormatted}`}
                  </div>
                  <div className="text-[10px] font-medium text-[#7A5C43] dark:text-[#DECAB1] mt-0.5">
                    {`${matrix.inboundRows.length} ${pick("vols entrants", "inbound")} · ${matrix.outboundColumns.length} ${pick("vols sortants", "outbound")} · ${
                      matrix.mode === "FORECAST"
                        ? pick("Prévisionnel", "Forecast")
                        : pick("Réel", "Real")
                    }`}
                  </div>
                </th>
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-1.5 border-r border-[#D8C7B3] dark:border-[#4C2812] text-center">
                  FLT #
                </th>
                {matrix.outboundColumns.map((col) => {
                  const hasOffDate = !col.isKpOperated && Boolean(col.dateLabel);
                  return (
                    <th
                      key={`h-flt-${col.key}`}
                      title={
                        hasOffDate
                          ? `${col.flightCode} — ${pick("Départ compagnie tierce", "Other airline departure")}: ${col.dateLabel}`
                          : undefined
                      }
                      className={`px-2 py-1.5 font-extrabold border-r border-[#D8C7B3] dark:border-[#4C2812] text-center whitespace-nowrap ${
                        col.isKpOperated
                          ? "bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F7BA42]"
                          : "bg-[#DEFFDE] dark:bg-emerald-950/60 text-emerald-950 dark:text-emerald-200"
                      }`}
                    >
                      <div>{col.flightCode}</div>
                      {hasOffDate && (
                        <div className="text-[9px] font-bold text-emerald-800 dark:text-emerald-300 leading-tight mt-0.5">
                          {`${pick("Dép.", "Dep.")} ${col.dateLabel}`}
                        </div>
                      )}
                    </th>
                  );
                })}
                <th className="bg-white dark:bg-[#1F1209] px-2 py-1.5 font-bold text-center" />
              </tr>

              {/* Row 3: TO: */}
              <tr className="border-b border-[#D8C7B3] dark:border-[#4C2812]">
                <th className="bg-black text-white font-bold px-2 py-1.5 border-r border-[#D8C7B3] dark:border-[#4C2812] text-center">
                  TO:
                </th>
                {matrix.outboundColumns.map((col) => (
                  <th
                    key={`h-to-${col.key}`}
                    className={`px-1.5 py-1.5 font-bold text-[10px] leading-tight border-r border-[#D8C7B3] dark:border-[#4C2812] text-center min-w-[54px] max-w-[74px] ${
                      col.isKpOperated
                        ? "bg-white dark:bg-[#1F1209] text-[#4C2812] dark:text-[#F3E9D8]"
                        : "bg-[#F0FFF0] dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200"
                    }`}
                  >
                    {col.toStations || "—"}
                  </th>
                ))}
                <th className="bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F7BA42] px-2 py-1.5 font-extrabold text-center">
                  LCL
                </th>
              </tr>

              {/* Row 4: STD */}
              <tr className="border-b border-[#EFE5D8] dark:border-[#3A2010]">
                <th
                  colSpan={9}
                  className="sticky left-0 z-30 bg-[#FAF6F0] dark:bg-[#2A180D] border-r border-[#D8C7B3] dark:border-[#4C2812]"
                />
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-1 border-r border-[#D8C7B3] dark:border-[#4C2812] text-center">
                  STD
                </th>
                {matrix.outboundColumns.map((col) => (
                  <th
                    key={`h-std-${col.key}`}
                    className={`px-1.5 py-1 font-mono tabular-nums font-normal border-r border-[#EFE5D8] dark:border-[#3A2010] text-center ${
                      col.isKpOperated
                        ? "bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F3E9D8]"
                        : "bg-[#FFFFCC] dark:bg-amber-950/30 text-[#321B0A] dark:text-amber-100"
                    }`}
                  >
                    {col.std || ""}
                  </th>
                ))}
                <th className="bg-white dark:bg-[#1F1209]" />
              </tr>

              {/* Row 5: A/C */}
              <tr className="border-b border-[#EFE5D8] dark:border-[#3A2010]">
                <th
                  colSpan={9}
                  className="sticky left-0 z-30 bg-[#FAF6F0] dark:bg-[#2A180D] border-r border-[#D8C7B3] dark:border-[#4C2812]"
                />
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-1 border-r border-[#D8C7B3] dark:border-[#4C2812] text-center">
                  A/C
                </th>
                {matrix.outboundColumns.map((col) => (
                  <th
                    key={`h-ac-${col.key}`}
                    className="px-1.5 py-1 font-mono text-[10px] font-bold bg-[#FFFFCC] dark:bg-amber-950/30 text-[#321B0A] dark:text-amber-100 border-r border-[#EFE5D8] dark:border-[#3A2010] text-center whitespace-nowrap"
                  >
                    {col.aircraftReg || ""}
                  </th>
                ))}
                <th className="bg-white dark:bg-[#1F1209]" />
              </tr>

              {/* Row 6: CAP */}
              <tr className="border-b border-[#EFE5D8] dark:border-[#3A2010]">
                <th
                  colSpan={9}
                  className="sticky left-0 z-30 bg-[#FAF6F0] dark:bg-[#2A180D] border-r border-[#D8C7B3] dark:border-[#4C2812]"
                />
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-1 border-r border-[#D8C7B3] dark:border-[#4C2812] text-center">
                  CAP
                </th>
                {matrix.outboundColumns.map((col) => (
                  <th
                    key={`h-cap-${col.key}`}
                    className="px-1.5 py-1 font-mono tabular-nums font-normal bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F3E9D8] border-r border-[#EFE5D8] dark:border-[#3A2010] text-center"
                  >
                    {col.cap !== null ? col.cap : ""}
                  </th>
                ))}
                <th className="bg-white dark:bg-[#1F1209]" />
              </tr>

              {/* Row 7: CNX */}
              <tr className="border-b border-[#EFE5D8] dark:border-[#3A2010]">
                <th
                  colSpan={9}
                  className="sticky left-0 z-30 bg-[#FAF6F0] dark:bg-[#2A180D] border-r border-[#D8C7B3] dark:border-[#4C2812]"
                />
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-1 border-r border-[#D8C7B3] dark:border-[#4C2812] text-center">
                  CNX
                </th>
                {matrix.outboundColumns.map((col) => (
                  <th
                    key={`h-cnx-${col.key}`}
                    className={`px-1.5 py-1 font-mono tabular-nums font-extrabold border-r border-[#EFE5D8] dark:border-[#3A2010] text-center ${
                      col.isKpOperated
                        ? "bg-white dark:bg-[#1F1209] text-[#4C2812] dark:text-[#F7BA42]"
                        : "bg-[#DEFFDE] dark:bg-emerald-950/60 text-emerald-950 dark:text-emerald-200"
                    }`}
                  >
                    {col.cnx > 0 ? col.cnx : ""}
                  </th>
                ))}
                <th className="px-2 py-1 font-mono tabular-nums font-extrabold bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F7BA42] text-center">
                  {matrix.summary.totalLocalInbound}
                </th>
              </tr>

              {/* Row 8: PAX */}
              <tr className="border-b border-[#EFE5D8] dark:border-[#3A2010]">
                <th
                  colSpan={9}
                  className="sticky left-0 z-30 bg-[#FAF6F0] dark:bg-[#2A180D] border-r border-[#D8C7B3] dark:border-[#4C2812]"
                />
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-1 border-r border-[#D8C7B3] dark:border-[#4C2812] text-center">
                  PAX
                </th>
                {matrix.outboundColumns.map((col) => (
                  <th
                    key={`h-pax-${col.key}`}
                    className="px-1.5 py-1 font-mono tabular-nums font-bold bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F3E9D8] border-r border-[#EFE5D8] dark:border-[#3A2010] text-center"
                  >
                    {col.isKpOperated && col.pax !== null ? col.pax : ""}
                  </th>
                ))}
                <th className="bg-white dark:bg-[#1F1209]" />
              </tr>

              {/* Row 9: SF% */}
              <tr className="border-b border-[#D8C7B3] dark:border-[#4C2812]">
                <th
                  colSpan={9}
                  className="sticky left-0 z-30 bg-[#FAF6F0] dark:bg-[#2A180D] border-r border-[#D8C7B3] dark:border-[#4C2812]"
                />
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-1 border-r border-[#D8C7B3] dark:border-[#4C2812] text-center">
                  SF%
                </th>
                {matrix.outboundColumns.map((col) => (
                  <th
                    key={`h-sf-${col.key}`}
                    className="px-1.5 py-1 font-mono tabular-nums font-bold bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F3E9D8] border-r border-[#EFE5D8] dark:border-[#3A2010] text-center"
                  >
                    {col.isKpOperated && col.sf !== null
                      ? formatPct(col.sf, 0)
                      : ""}
                  </th>
                ))}
                <th className="bg-white dark:bg-[#1F1209]" />
              </tr>

              {/* Row 10: Inbound Column Headers */}
              <tr className="border-b-2 border-[#4A2C0A]">
                <th className="sticky left-0 z-30 w-[78px] min-w-[78px] bg-[#4A2C0A] text-white font-bold px-2.5 py-2 border-r border-[#6E472B] text-center whitespace-nowrap">
                  FLT#
                </th>
                <th className="sticky left-[78px] z-30 bg-black text-white font-bold px-2.5 py-2 border-r border-[#6E472B] text-left whitespace-nowrap">
                  FROM:
                </th>
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-2 border-r border-[#6E472B] text-center">
                  STA
                </th>
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-2 border-r border-[#6E472B] text-center">
                  ETA
                </th>
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-2 border-r border-[#6E472B] text-center">
                  A/C
                </th>
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-2 border-r border-[#6E472B] text-center">
                  CAP
                </th>
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-2 border-r border-[#6E472B] text-center">
                  CNX
                </th>
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-2 border-r border-[#6E472B] text-center">
                  PAX
                </th>
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-2 border-r border-[#6E472B] text-center">
                  SF%
                </th>
                <th className="bg-[#4A2C0A] text-white font-bold px-2 py-2 border-r border-[#6E472B] text-center">
                  PARK
                </th>
                {matrix.outboundColumns.map((col) => (
                  <th
                    key={`h-bar-${col.key}`}
                    className="bg-[#FFFFCC] dark:bg-amber-950/40 py-2 border-r border-[#EFE5D8] dark:border-[#3A2010]"
                  />
                ))}
                <th className="bg-white dark:bg-[#1F1209]" />
              </tr>
            </thead>

            <tbody className="divide-y divide-[#EFE5D8] dark:divide-[#3A2010]">
              {matrix.inboundRows.map((row, idx) => {
                const isPartner = !row.isKpOperated;
                const partnerGreenClass =
                  idx % 2 === 0
                    ? "bg-[#DEFFDE] dark:bg-emerald-950/60 text-emerald-950 dark:text-emerald-200"
                    : "bg-[#F0FFF0] dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-200";
                const yellowFieldClass =
                  idx % 2 === 0
                    ? "bg-[#FFFFF0] dark:bg-amber-950/20 text-[#321B0A] dark:text-amber-100"
                    : "bg-[#FFFFCC] dark:bg-amber-950/35 text-[#321B0A] dark:text-amber-100";
                const isHoveredRow = hoveredCell?.rowKey === row.key;

                return (
                  <tr
                    key={`in-${row.key}`}
                    className={
                      isHoveredRow ? "ring-1 ring-inset ring-[#E89C1D]/50" : ""
                    }
                  >
                    <td
                      title={
                        isPartner && row.dateLabel
                          ? `${row.flightCode} — ${pick("Arrivée compagnie tierce", "Other airline arrival")}: ${row.dateLabel}`
                          : undefined
                      }
                      className={`sticky left-0 z-10 w-[78px] min-w-[78px] px-2.5 py-1.5 font-extrabold border-r border-[#D8C7B3] dark:border-[#4C2812] text-center whitespace-nowrap ${
                        isPartner
                          ? partnerGreenClass
                          : "bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F7BA42]"
                      }`}
                    >
                      <div>{row.flightCode}</div>
                      {isPartner && row.dateLabel && (
                        <div className="text-[9px] font-bold text-emerald-800 dark:text-emerald-300 leading-tight mt-0.5">
                          {`Arr. ${row.dateLabel}`}
                        </div>
                      )}
                    </td>
                    <td
                      className={`sticky left-[78px] z-10 px-2.5 py-1.5 font-medium border-r border-[#D8C7B3] dark:border-[#4C2812] text-left whitespace-nowrap max-w-[140px] truncate ${
                        isPartner
                          ? partnerGreenClass
                          : "bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F3E9D8]"
                      }`}
                      title={row.fromStations}
                    >
                      {row.fromStations || "—"}
                    </td>
                    <td
                      className={`px-2 py-1.5 font-mono tabular-nums border-r border-[#EFE5D8] dark:border-[#3A2010] text-center ${
                        isPartner
                          ? yellowFieldClass
                          : "bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F3E9D8]"
                      }`}
                    >
                      {row.sta || ""}
                    </td>
                    <td
                      className={`px-2 py-1.5 font-mono tabular-nums border-r border-[#EFE5D8] dark:border-[#3A2010] text-center ${yellowFieldClass}`}
                    >
                      {row.eta ? `${row.eta}${row.etaActual ? "*" : ""}` : ""}
                    </td>
                    <td
                      className={`px-2 py-1.5 font-mono font-bold border-r border-[#EFE5D8] dark:border-[#3A2010] text-center whitespace-nowrap ${yellowFieldClass}`}
                    >
                      {row.aircraftReg}
                    </td>
                    <td className="px-2 py-1.5 font-mono tabular-nums border-r border-[#EFE5D8] dark:border-[#3A2010] text-center bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F3E9D8]">
                      {row.isKpOperated && row.cap !== null ? row.cap : ""}
                    </td>
                    <td
                      className={`px-2 py-1.5 font-mono tabular-nums font-extrabold border-r border-[#EFE5D8] dark:border-[#3A2010] text-center ${
                        isPartner
                          ? partnerGreenClass
                          : "bg-white dark:bg-[#1F1209] text-[#4C2812] dark:text-[#F7BA42]"
                      }`}
                    >
                      {row.cnx > 0 ? row.cnx : ""}
                    </td>
                    <td className="px-2 py-1.5 font-mono tabular-nums font-bold border-r border-[#EFE5D8] dark:border-[#3A2010] text-center bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F3E9D8]">
                      {row.isKpOperated ? formatCellCount(row.pax) : ""}
                    </td>
                    <td className="px-2 py-1.5 font-mono tabular-nums font-bold border-r border-[#EFE5D8] dark:border-[#3A2010] text-center bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F3E9D8]">
                      {row.isKpOperated && row.sf !== null
                        ? formatPct(row.sf, 0)
                        : ""}
                    </td>
                    <td
                      className={`px-2 py-1.5 font-mono border-r border-[#D8C7B3] dark:border-[#4C2812] text-center ${yellowFieldClass}`}
                    >
                      {row.park}
                    </td>

                    {/* Matrix Cross Cells */}
                    {matrix.outboundColumns.map((col) => {
                      const entries =
                        matrix.cells[`${row.key}::${col.key}`] || [];
                      const count = entries.length;
                      const colIsPartner = !col.isKpOperated;
                      const isColHovered = hoveredCell?.colKey === col.key;

                      let bgCls =
                        "bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F3E9D8]";
                      if (isPartner) {
                        bgCls = partnerGreenClass;
                      } else if (colIsPartner) {
                        bgCls =
                          idx % 2 === 0
                            ? "bg-[#F5FFF5] dark:bg-emerald-950/30 text-emerald-950 dark:text-emerald-200"
                            : "bg-[#DEFFDE] dark:bg-emerald-950/55 text-emerald-950 dark:text-emerald-200";
                      }
                      if (isHoveredRow || isColHovered) {
                        bgCls += " bg-[#E89C1D]/15 dark:bg-[#E89C1D]/20";
                      }

                      return (
                        <td
                          key={`cell-${row.key}-${col.key}`}
                          onMouseEnter={() =>
                            setHoveredCell({ rowKey: row.key, colKey: col.key })
                          }
                          onMouseLeave={() => setHoveredCell(null)}
                          onClick={() => {
                            if (count === 0) return;
                            setDrilldownQuery("");
                            setDrilldown({
                              title: `${row.flightCode} (${row.fromStations || "?"}) → ${col.flightCode} (${col.toStations || "?"})`,
                              subtitle: `${count} ${pick("passagers en correspondance à", "connecting passengers at")} ${matrix.station} · ${matrix.dateFormatted}`,
                              passengers: entries,
                            });
                          }}
                          title={
                            count > 0
                              ? `${row.flightCode} → ${col.flightCode} : ${count} pax`
                              : undefined
                          }
                          className={`px-1.5 py-1.5 font-mono tabular-nums border-r border-[#EFE5D8] dark:border-[#3A2010] text-center transition-colors ${bgCls} ${
                            count > 0
                              ? "font-extrabold cursor-pointer hover:bg-[#E89C1D]/35"
                              : ""
                          }`}
                        >
                          {count > 0 ? count : ""}
                        </td>
                      );
                    })}

                    {/* LCL Column */}
                    <td className="px-2 py-1.5 font-mono tabular-nums font-bold bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#F3E9D8] text-center">
                      {row.isKpOperated &&
                      row.lclPax !== null &&
                      row.lclPax !== 0
                        ? row.lclPax
                        : ""}
                    </td>
                  </tr>
                );
              })}

              {/* Final LOCAL Row */}
              <tr className="bg-[#FAF6F0] dark:bg-[#2A180D] border-t-2 border-[#4A2C0A] font-bold">
                <td className="sticky left-0 z-10 w-[78px] min-w-[78px] bg-[#FAF6F0] dark:bg-[#2A180D] px-2.5 py-2 border-r border-[#D8C7B3] dark:border-[#4C2812]" />
                <td className="sticky left-[78px] z-10 bg-[#FAF6F0] dark:bg-[#2A180D] px-2.5 py-2 border-r border-[#D8C7B3] dark:border-[#4C2812] text-left font-extrabold text-[#4C2812] dark:text-[#F7BA42]">
                  LOCAL
                </td>
                <td colSpan={4} className="border-r border-[#EFE5D8] dark:border-[#3A2010]" />
                <td className="px-2 py-2 font-mono tabular-nums font-extrabold text-center text-[#4C2812] dark:text-[#F7BA42] border-r border-[#EFE5D8] dark:border-[#3A2010]">
                  {matrix.summary.totalLocalOutbound}
                </td>
                <td colSpan={3} className="border-r border-[#D8C7B3] dark:border-[#4C2812]" />
                {matrix.outboundColumns.map((col) => (
                  <td
                    key={`local-${col.key}`}
                    onClick={() => {
                      if (!col.isKpOperated || col.localPassengers.length === 0)
                        return;
                      setDrilldownQuery("");
                      setDrilldown({
                        title: `LOCAL ${matrix.station} → ${col.flightCode} (${col.toStations || "?"})`,
                        subtitle: `${col.localPassengers.length} ${pick("passagers locaux embarqués à", "local boarding passengers at")} ${matrix.station} · ${matrix.dateFormatted}`,
                        passengers: col.localPassengers,
                      });
                    }}
                    className={`px-1.5 py-2 font-mono tabular-nums font-extrabold text-center border-r border-[#EFE5D8] dark:border-[#3A2010] text-[#321B0A] dark:text-[#F3E9D8] ${
                      col.isKpOperated && col.localPassengers.length > 0
                        ? "cursor-pointer hover:bg-[#E89C1D]/25"
                        : ""
                    }`}
                  >
                    {col.isKpOperated && col.localPax > 0 ? col.localPax : ""}
                  </td>
                ))}
                <td />
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Passenger Drilldown Modal */}
      {drilldown && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl shadow-2xl w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-[#321B0A] dark:bg-[#140B05] text-white flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold text-[#F7BA42] truncate">
                  {drilldown.title}
                </h3>
                <p className="text-xs text-[#DECAB1] truncate">
                  {drilldown.subtitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrilldown(null)}
                className="p-1.5 rounded-xl hover:bg-[#4C2812] text-[#F7BA42] cursor-pointer transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-[#EFE5D8] dark:border-[#3A2010] flex items-center gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[#9E846C] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={drilldownQuery}
                  onChange={(e) => setDrilldownQuery(e.target.value)}
                  placeholder={pick(
                    "Rechercher un nom, PNR ou numéro de billet...",
                    "Search passenger name, PNR or ticket number..."
                  )}
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#140B05] border border-[#E6D7C3] dark:border-[#4C2812] text-xs text-[#321B0A] dark:text-[#F3E9D8] focus:outline-none focus:border-[#E89C1D]"
                />
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold font-mono tabular-nums text-[#4C2812] dark:text-[#F7BA42]">
                <Users className="w-4 h-4 text-[#E89C1D]" />
                {filteredDrilldownPassengers.length}
              </span>
            </div>

            <div className="overflow-y-auto flex-1">
              <table className="w-full text-xs border-collapse">
                <thead className="bg-[#FAF6F0] dark:bg-[#2A180D] sticky top-0 border-b border-[#E6D7C3] dark:border-[#4C2812]">
                  <tr>
                    <th className="py-2 px-3 text-left font-bold text-[#7A5C43] dark:text-[#DECAB1]">
                      #
                    </th>
                    <th className="py-2 px-3 text-left font-bold text-[#7A5C43] dark:text-[#DECAB1]">
                      {pick("Passager", "Passenger")}
                    </th>
                    <th className="py-2 px-3 text-left font-bold text-[#7A5C43] dark:text-[#DECAB1]">
                      PNR
                    </th>
                    <th className="py-2 px-3 text-left font-bold text-[#7A5C43] dark:text-[#DECAB1]">
                      {pick("Billet", "Ticket")}
                    </th>
                    <th className="py-2 px-3 text-center font-bold text-[#7A5C43] dark:text-[#DECAB1]">
                      {pick("Siège / Cl.", "Seat / Cl.")}
                    </th>
                    <th className="py-2 px-3 text-center font-bold text-[#7A5C43] dark:text-[#DECAB1]">
                      {pick("Parcours", "Routing")}
                    </th>
                    <th className="py-2 px-3 text-center font-bold text-[#7A5C43] dark:text-[#DECAB1]">
                      {pick("Date", "Date")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFE5D8] dark:divide-[#3A2010]">
                  {filteredDrilldownPassengers.map((p, idx) => (
                    <tr
                      key={`${p.key}-${idx}`}
                      className="hover:bg-[#FAF7F2] dark:hover:bg-[#2A180D]/60"
                    >
                      <td className="py-2 px-3 font-mono tabular-nums text-[#7A5C43] dark:text-[#DECAB1]">
                        {idx + 1}
                      </td>
                      <td className="py-2 px-3 font-bold text-[#321B0A] dark:text-[#F3E9D8]">
                        {p.fullName}
                      </td>
                      <td className="py-2 px-3 font-mono font-bold text-[#4C2812] dark:text-[#F7BA42]">
                        {p.pnr || "—"}
                      </td>
                      <td className="py-2 px-3 font-mono text-[#321B0A] dark:text-[#DECAB1]">
                        {p.ticketNumber || "—"}
                      </td>
                      <td className="py-2 px-3 text-center font-mono">
                        {p.seat ? (
                          `${p.seat} · ${p.bookingClass || "—"}`
                        ) : (
                          <span>
                            <span className="text-amber-700 dark:text-amber-300 font-bold">
                              {pick("Sans siège", "No seat")}
                            </span>
                            {` · ${p.bookingClass || "—"}`}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-center font-mono font-semibold text-[#4C2812] dark:text-[#F7BA42]">
                        {`${p.origin || "?"} → ${matrix.station} → ${p.destination || "?"}`}
                      </td>
                      <td className="py-2 px-3 text-center font-mono text-[#7A5C43] dark:text-[#DECAB1]">
                        <div>{p.travelDate || matrix.dateKey}</div>
                        {(p.inboundDate || p.outboundDate) && (
                          <div className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 mt-0.5 whitespace-nowrap">
                            {[
                              p.inboundDate ? `Arr. ${p.inboundDate}` : "",
                              p.outboundDate ? `${pick("Dép.", "Dep.")} ${p.outboundDate}` : "",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
