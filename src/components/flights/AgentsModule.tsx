/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useRef, useState } from "react";
import {
  BarChart,
  Bar,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Building2,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  KeyRound,
  RotateCcw,
  Search,
  Shield,
  Terminal,
  Trash2,
  Upload,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import { useLanguage } from "../../context/LanguageContext";
import { useTheme } from "../../context/ThemeContext";
import { AgentEprRecord } from "../../types";
import {
  exportAgentsDirectoryToExcel,
  useAgentDirectory,
} from "../../utils/agentDirectory";
import {
  Bar3DProps,
  HorizontalBar3DShape,
  IsometricBar3DShape,
} from "../ui/Bar3DShapes";
import { Donut3DChart, Donut3DSlice } from "../ui/Donut3DChart";
import { ExpandableChartCard } from "../ui/ExpandableChartCard";
import { FilterCombobox } from "../ui/FilterCombobox";
import { TablePagination } from "../ui/TablePagination";
import { AgentStationsCommandsModal } from "./AgentStationsCommandsModal";
import { OfficeCodesModule } from "./OfficeCodesModule";
import { SabreUserCreatorModule } from "./SabreUserCreatorModule";

export type AgentsSubTab = "LIST" | "ANALYTICS" | "CREATE" | "OFFICE_CODES";

interface AgentsModuleProps {
  activeSubPage?: AgentsSubTab;
  onChangeSubPage?: (sub: AgentsSubTab) => void;
}

const AGENCY_COLORS = [
  "#0EA5E9",
  "#10B981",
  "#8B5CF6",
  "#F43F5E",
  "#14B8A6",
  "#EC4899",
  "#6366F1",
  "#D97706",
];

function formatDutyLabel(code: string, isEn: boolean): string {
  switch (code) {
    case "5":
      return isEn ? "5 · Ticketing / Ops" : "5 · Billetterie / Ops";
    case "1":
      return isEn ? "1 · Duty 1" : "1 · Duty 1";
    case "2":
      return isEn ? "2 · Duty 2" : "2 · Duty 2";
    case "4":
      return isEn ? "4 · Duty 4" : "4 · Duty 4";
    case "6":
      return isEn ? "6 · Duty 6" : "6 · Duty 6";
    case "7":
      return isEn ? "7 · Supervisor" : "7 · Superviseur";
    case "8":
      return isEn ? "8 · Duty 8" : "8 · Duty 8";
    case "9":
      return isEn ? "9 · Duty 9" : "9 · Duty 9";
    case "0":
      return isEn ? "0 · Duty 0" : "0 · Duty 0";
    default:
      return code;
  }
}

type AgentSortCol =
  | "station"
  | "agentId"
  | "initialMarker"
  | "name"
  | "status"
  | "signIn"
  | "gr"
  | "ofc"
  | "areaFlag"
  | "scr"
  | "dutyCodes"
  | "extracted";

type AgentSortDir = "asc" | "desc";

const SABRE_MONTHS: Record<string, number> = {
  JAN: 0,
  FEB: 1,
  MAR: 2,
  APR: 3,
  MAY: 4,
  JUN: 5,
  JUL: 6,
  AUG: 7,
  SEP: 8,
  OCT: 9,
  NOV: 10,
  DEC: 11,
};

function parseSabreExtractedTimestamp(dateStr: string, timeStr: string): number {
  const dm = dateStr.trim().toUpperCase().match(/^(\d{2})([A-Z]{3})(\d{2})$/);
  if (!dm) return 0;
  const day = parseInt(dm[1], 10);
  const mon = SABRE_MONTHS[dm[2]];
  const year = 2000 + parseInt(dm[3], 10);
  if (mon === undefined) return 0;

  let hours = 0;
  let minutes = 0;
  const tm = timeStr.trim().toUpperCase().match(/^(\d{2})(\d{2})([AP])?$/);
  if (tm) {
    hours = parseInt(tm[1], 10);
    minutes = parseInt(tm[2], 10);
    const mer = tm[3];
    if (mer === "A") {
      if (hours === 12) hours = 0;
    } else if (mer === "P") {
      if (hours < 12) hours += 12;
    }
  }
  return Date.UTC(year, mon, day, hours, minutes);
}

function compareTextValues(a: string, b: string, emptyLast = true): number | null {
  const va = (a || "").trim();
  const vb = (b || "").trim();
  if (emptyLast) {
    if (!va && !vb) return 0;
    if (!va) return 1;
    if (!vb) return -1;
  }
  return va.localeCompare(vb, undefined, { numeric: true, sensitivity: "base" });
}

export const AgentsModule: React.FC<AgentsModuleProps> = ({
  activeSubPage,
  onChangeSubPage,
}) => {
  const { locale, language, pick } = useLanguage();
  const { isDark } = useTheme();
  const isEn = language === "en";

  const {
    directory,
    importEprText,
    clearAll,
  } = useAgentDirectory();

  const [localSubTab, setLocalSubTab] = useState<AgentsSubTab>("LIST");
  const subTab = activeSubPage || localSubTab;
  const setSubTab = (next: AgentsSubTab) => {
    setLocalSubTab(next);
    onChangeSubPage?.(next);
  };

  // Filters covering all EPR columns
  const [searchTerm, setSearchTerm] = useState("");
  const [stationFilter, setStationFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "A" | "I">("ALL");
  const [agencyFilter, setAgencyFilter] = useState("ALL");
  const [signInFilter, setSignInFilter] = useState("ALL");
  const [scrFilter, setScrFilter] = useState("ALL");
  const [dutyFilter, setDutyFilter] = useState("ALL");
  const [areaFlagFilter, setAreaFlagFilter] = useState("ALL");
  const [initialFilter, setInitialFilter] = useState("ALL");
  const [extViewMode, setExtViewMode] = useState<"AGENCIES" | "AREA">("AGENCIES");

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [sortCol, setSortCol] = useState<AgentSortCol | null>(null);
  const [sortDir, setSortDir] = useState<AgentSortDir>("asc");
  const [uploadFeedback, setUploadFeedback] = useState<string>("");
  const [uploadError, setUploadError] = useState<string>("");
  const [mergeOnImport, setMergeOnImport] = useState<boolean>(false);
  const [isCommandsModalOpen, setIsCommandsModalOpen] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const agents = directory.agents;

  // Dynamic filter options derived from loaded EPR records
  const filterOptions = useMemo(() => {
    const stationCounts = new Map<string, number>();
    const agencyCounts = new Map<string, number>();
    const signInsSet = new Set<string>();
    const scrCounts = new Map<string, number>();
    const dutyCounts = new Map<string, number>();
    const initialSet = new Set<string>();
    const areaCounts = new Map<string, number>();

    for (const a of agents) {
      stationCounts.set(a.station, (stationCounts.get(a.station) || 0) + 1);
      agencyCounts.set(
        a.agencyCode,
        (agencyCounts.get(a.agencyCode) || 0) + 1
      );
      signInsSet.add(a.signIn);
      scrCounts.set(a.scr, (scrCounts.get(a.scr) || 0) + 1);
      if (a.initialMarker) initialSet.add(a.initialMarker);
      const areaKey = a.areaFlag || "BLANK";
      areaCounts.set(areaKey, (areaCounts.get(areaKey) || 0) + 1);

      for (const tok of a.dutyCodeTokens) {
        dutyCounts.set(tok, (dutyCounts.get(tok) || 0) + 1);
      }
    }

    return {
      stations: Array.from(stationCounts.entries()).sort((a, b) =>
        b[1] - a[1] || a[0].localeCompare(b[0])
      ),
      agencies: Array.from(agencyCounts.entries()).sort((a, b) =>
        a[0] === "KP" ? -1 : b[0] === "KP" ? 1 : b[1] - a[1]
      ),
      signIns: Array.from(signInsSet).sort(),
      scrs: Array.from(scrCounts.entries()).sort((a, b) =>
        a[0].localeCompare(b[0])
      ),
      duties: Array.from(dutyCounts.entries()).sort((a, b) => b[1] - a[1]),
      initials: Array.from(initialSet).sort(),
      areas: Array.from(areaCounts.entries()),
    };
  }, [agents]);

  const filteredAgents = useMemo<AgentEprRecord[]>(() => {
    const q = searchTerm.trim().toUpperCase();
    return agents.filter((a) => {
      if (stationFilter !== "ALL") {
        if (!a.station.includes(stationFilter.trim().toUpperCase())) return false;
      }
      if (statusFilter !== "ALL" && a.status !== statusFilter) return false;

      if (agencyFilter === "KP_INTERNAL") {
        if (a.isExternalAgency) return false;
      } else if (agencyFilter === "EXTERNAL_ALL") {
        if (!a.isExternalAgency) return false;
      } else if (agencyFilter !== "ALL") {
        if (!a.agencyCode.includes(agencyFilter.trim().toUpperCase()))
          return false;
      }

      if (signInFilter !== "ALL") {
        const sQ = signInFilter.trim().toUpperCase();
        if (!a.signIn.includes(sQ) && !a.compositeSignIn.includes(sQ))
          return false;
      }

      if (scrFilter !== "ALL") {
        if (!a.scr.includes(scrFilter.trim().toUpperCase())) return false;
      }

      if (dutyFilter !== "ALL") {
        const dQ = dutyFilter.trim().toUpperCase();
        if (!a.dutyCodes.toUpperCase().includes(dQ)) return false;
      }

      if (areaFlagFilter === "BLANK") {
        if (a.areaFlag !== "") return false;
      } else if (areaFlagFilter !== "ALL") {
        if (a.areaFlag !== areaFlagFilter) return false;
      }

      if (initialFilter !== "ALL") {
        if (!a.initialMarker.includes(initialFilter.trim().toUpperCase()))
          return false;
      }

      if (q) {
        const hay = [
          a.station,
          a.agentIdFull,
          a.agentIdNumeric,
          a.agencyCode,
          a.initialMarker,
          a.name,
          a.signIn,
          a.compositeSignIn,
          a.scr,
          a.dutyCodes,
          a.areaFlag,
        ]
          .join(" ")
          .toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    agents,
    searchTerm,
    stationFilter,
    statusFilter,
    agencyFilter,
    signInFilter,
    scrFilter,
    dutyFilter,
    areaFlagFilter,
    initialFilter,
  ]);

  const hasActiveFilter =
    searchTerm.trim() !== "" ||
    stationFilter !== "ALL" ||
    statusFilter !== "ALL" ||
    agencyFilter !== "ALL" ||
    signInFilter !== "ALL" ||
    scrFilter !== "ALL" ||
    dutyFilter !== "ALL" ||
    areaFlagFilter !== "ALL" ||
    initialFilter !== "ALL";

  const resetFilters = () => {
    setSearchTerm("");
    setStationFilter("ALL");
    setStatusFilter("ALL");
    setAgencyFilter("ALL");
    setSignInFilter("ALL");
    setScrFilter("ALL");
    setDutyFilter("ALL");
    setAreaFlagFilter("ALL");
    setInitialFilter("ALL");
    setCurrentPage(1);
  };

  const handleSort = (col: AgentSortCol) => {
    if (sortCol === col) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortCol(col);
      setSortDir("asc");
    }
    setCurrentPage(1);
  };

  const renderSortIcon = (col: AgentSortCol) => {
    if (sortCol !== col) {
      return <ArrowUpDown className="w-3 h-3 opacity-45 shrink-0" />;
    }
    return sortDir === "asc" ? (
      <ArrowUp className="w-3 h-3 text-[#E89C1D] dark:text-[#F7BA42] shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[#E89C1D] dark:text-[#F7BA42] shrink-0" />
    );
  };

  const sortedAgents = useMemo<AgentEprRecord[]>(() => {
    if (!sortCol) return filteredAgents;
    const mul = sortDir === "asc" ? 1 : -1;

    return [...filteredAgents].sort((a, b) => {
      switch (sortCol) {
        case "station": {
          const cmp = a.station.localeCompare(b.station, undefined, {
            sensitivity: "base",
          });
          return cmp !== 0
            ? cmp * mul
            : a.agentIdFull.localeCompare(b.agentIdFull, undefined, { numeric: true });
        }
        case "agentId": {
          const numA = /^\d+$/.test(a.agentIdNumeric)
            ? Number(a.agentIdNumeric)
            : Number.NaN;
          const numB = /^\d+$/.test(b.agentIdNumeric)
            ? Number(b.agentIdNumeric)
            : Number.NaN;
          if (!Number.isNaN(numA) && !Number.isNaN(numB) && numA !== numB) {
            return (numA - numB) * mul;
          }
          const agCmp = a.agencyCode.localeCompare(b.agencyCode, undefined, {
            sensitivity: "base",
          });
          if (agCmp !== 0) return agCmp * mul;
          return (
            a.agentIdFull.localeCompare(b.agentIdFull, undefined, {
              numeric: true,
              sensitivity: "base",
            }) * mul
          );
        }
        case "initialMarker": {
          const va = (a.initialMarker || "").trim();
          const vb = (b.initialMarker || "").trim();
          if (!va && !vb) return 0;
          if (!va) return 1;
          if (!vb) return -1;
          return (
            (compareTextValues(va, vb, false) ?? 0) * mul ||
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
          );
        }
        case "name":
          return (
            a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) * mul ||
            a.station.localeCompare(b.station)
          );
        case "status": {
          const cmp = a.status.localeCompare(b.status);
          return cmp !== 0
            ? cmp * mul
            : a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
        }
        case "signIn": {
          const cmp = a.signIn.localeCompare(b.signIn, undefined, {
            numeric: true,
            sensitivity: "base",
          });
          return cmp !== 0
            ? cmp * mul
            : a.compositeSignIn.localeCompare(b.compositeSignIn, undefined, {
                numeric: true,
                sensitivity: "base",
              }) * mul;
        }
        case "gr":
          return (
            (compareTextValues(a.gr, b.gr, true) ?? 0) *
            ((a.gr || "").trim() && (b.gr || "").trim() ? mul : 1)
          );
        case "ofc":
          return (
            (compareTextValues(a.ofc, b.ofc, true) ?? 0) *
            ((a.ofc || "").trim() && (b.ofc || "").trim() ? mul : 1)
          );
        case "areaFlag": {
          const va = (a.areaFlag || "").trim();
          const vb = (b.areaFlag || "").trim();
          if (!va && !vb) return 0;
          if (!va) return 1;
          if (!vb) return -1;
          return va.localeCompare(vb, undefined, { sensitivity: "base" }) * mul;
        }
        case "scr":
          return (
            (compareTextValues(a.scr, b.scr, true) ?? 0) *
            ((a.scr || "").trim() && (b.scr || "").trim() ? mul : 1)
          );
        case "dutyCodes": {
          const va = (a.dutyCodes || "").trim();
          const vb = (b.dutyCodes || "").trim();
          if (!va && !vb) return 0;
          if (!va) return 1;
          if (!vb) return -1;
          return (
            va.localeCompare(vb, undefined, { numeric: true, sensitivity: "base" }) *
            mul
          );
        }
        case "extracted": {
          const tsA = parseSabreExtractedTimestamp(a.extractedDate, a.extractedTime);
          const tsB = parseSabreExtractedTimestamp(b.extractedDate, b.extractedTime);
          if (tsA !== tsB) return (tsA - tsB) * mul;
          return (
            `${a.extractedDate} ${a.extractedTime}`.localeCompare(
              `${b.extractedDate} ${b.extractedTime}`
            ) * mul
          );
        }
        default:
          return 0;
      }
    });
  }, [filteredAgents, sortCol, sortDir]);

  // Pagination slice
  const totalPages = Math.max(1, Math.ceil(sortedAgents.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedAgents = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return sortedAgents.slice(start, start + pageSize);
  }, [sortedAgents, safePage, pageSize]);

  // Analytics datasets computed on filteredAgents
  const analytics = useMemo(() => {
    let activeCount = 0;
    let inactiveCount = 0;
    let internalKpCount = 0;
    let externalCount = 0;
    let privilegedScrCount = 0;

    const stationMap = new Map<
      string,
      { station: string; total: number; active: number; inactive: number; kp: number; ext: number }
    >();
    const agencyMap = new Map<
      string,
      { code: string; total: number; active: number; inactive: number }
    >();
    const dutyMap = new Map<
      string,
      { code: string; total: number; active: number; inactive: number }
    >();
    const scrMap = new Map<
      string,
      { scr: string; total: number; active: number; inactive: number }
    >();
    const areaMap = new Map<string, number>();

    for (const a of filteredAgents) {
      const isAct = a.status === "A";
      if (isAct) activeCount++;
      else inactiveCount++;

      if (a.isExternalAgency) externalCount++;
      else internalKpCount++;

      if (a.scr !== "000") privilegedScrCount++;

      // Station
      const st = stationMap.get(a.station) || {
        station: a.station,
        total: 0,
        active: 0,
        inactive: 0,
        kp: 0,
        ext: 0,
      };
      st.total++;
      if (isAct) st.active++;
      else st.inactive++;
      if (a.isExternalAgency) st.ext++;
      else st.kp++;
      stationMap.set(a.station, st);

      // Agency
      const ag = agencyMap.get(a.agencyCode) || {
        code: a.agencyCode,
        total: 0,
        active: 0,
        inactive: 0,
      };
      ag.total++;
      if (isAct) ag.active++;
      else ag.inactive++;
      agencyMap.set(a.agencyCode, ag);

      // Duty codes
      for (const tok of a.dutyCodeTokens) {
        const dt = dutyMap.get(tok) || {
          code: tok,
          total: 0,
          active: 0,
          inactive: 0,
        };
        dt.total++;
        if (isAct) dt.active++;
        else dt.inactive++;
        dutyMap.set(tok, dt);
      }

      // SCR
      const sc = scrMap.get(a.scr) || {
        scr: a.scr,
        total: 0,
        active: 0,
        inactive: 0,
      };
      sc.total++;
      if (isAct) sc.active++;
      else sc.inactive++;
      scrMap.set(a.scr, sc);

      // Area flag
      const areaKey = a.areaFlag || "STANDARD";
      areaMap.set(areaKey, (areaMap.get(areaKey) || 0) + 1);
    }

    const stationRows = Array.from(stationMap.values()).sort(
      (a, b) => b.total - a.total || a.station.localeCompare(b.station)
    );
    const agencyRows = Array.from(agencyMap.values()).sort(
      (a, b) => b.total - a.total
    );
    const externalAgencyRows = agencyRows.filter((r) => r.code !== "KP");
    const dutyRows = Array.from(dutyMap.values()).sort(
      (a, b) => b.total - a.total
    );
    const scrRows = Array.from(scrMap.values()).sort(
      (a, b) => b.total - a.total
    );

    const statusPieSlices: Donut3DSlice[] = [
      {
        name: pick("Actifs (A)", "Active (A)"),
        value: activeCount,
        color: "#10B981",
        detail: `${filteredAgents.length > 0 ? ((activeCount / filteredAgents.length) * 100).toFixed(1) : "0"}%`,
      },
      {
        name: pick("Inactifs (I)", "Inactive (I)"),
        value: inactiveCount,
        color: "#F43F5E",
        detail: `${filteredAgents.length > 0 ? ((inactiveCount / filteredAgents.length) * 100).toFixed(1) : "0"}%`,
      },
    ];

    const entityPieSlices: Donut3DSlice[] = [
      {
        name: "KP (ASKY)",
        value: internalKpCount,
        color: "#E89C1D",
        detail: pick("Personnel compagnie ASKY", "ASKY Airline staff"),
      },
      ...externalAgencyRows.slice(0, 6).map((r, i) => ({
        name: r.code,
        value: r.total,
        color: AGENCY_COLORS[i % AGENCY_COLORS.length],
        detail: `${r.active} ${pick("actifs", "active")} · ${r.inactive} ${pick("inactifs", "inactive")}`,
      })),
    ];
    if (externalAgencyRows.length > 6) {
      const rest = externalAgencyRows.slice(6);
      entityPieSlices.push({
        name: pick("Autres agences", "Other agencies"),
        value: rest.reduce((s, r) => s + r.total, 0),
        color: "#64748B",
        detail: rest.map((r) => `${r.code}(${r.total})`).join(", "),
      });
    }

    const areaRows = Array.from(areaMap.entries())
      .map(([flag, count]) => ({
        label:
          flag === "H"
            ? pick("H · Siège / Hub", "H · HQ / Hub")
            : flag === "L"
            ? pick("L · Local Station", "L · Local Station")
            : pick("Standard (vide)", "Standard (blank)"),
        count,
      }))
      .sort((a, b) => b.count - a.count);

    return {
      total: filteredAgents.length,
      activeCount,
      inactiveCount,
      activePct:
        filteredAgents.length > 0
          ? Number(((activeCount / filteredAgents.length) * 100).toFixed(1))
          : 0,
      internalKpCount,
      externalCount,
      privilegedScrCount,
      stationsCount: stationRows.length,
      dutyCodesCount: dutyRows.length,
      stationRows,
      agencyRows,
      externalAgencyRows,
      dutyRows,
      scrRows,
      areaRows,
      statusPieSlices,
      entityPieSlices,
    };
  }, [filteredAgents, pick]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploadError("");
    setUploadFeedback("");

    try {
      let combinedCount = 0;
      let latestStations = 0;
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const text = await f.text();
        const shouldMerge = mergeOnImport || i > 0;
        const res = importEprText(text, {
          fileName: f.name,
          merge: shouldMerge,
        });
        if (res.agents.length === 0) {
          setUploadError(
            pick(
              `Aucun agent EPR valide détecté dans "${f.name}".`,
              `No valid EPR agents found in "${f.name}".`
            )
          );
          return;
        }
        combinedCount = res.totalCount;
        latestStations = res.stations.length;
      }
      setCurrentPage(1);
      setUploadFeedback(
        pick(
          `Import réussi : ${combinedCount.toLocaleString(locale)} agents sur ${latestStations} stations.`,
          `Imported successfully: ${combinedCount.toLocaleString(locale)} agents across ${latestStations} stations.`
        )
      );
    } catch {
      setUploadError(
        pick(
          "Erreur lors de la lecture du fichier EPR.",
          "Failed to read EPR file."
        )
      );
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const axisTickColor = isDark ? "#DECAB1" : "#6E472B";
  const gridStroke = isDark ? "rgba(230,215,195,0.12)" : "rgba(76,40,18,0.1)";
  const tooltipStyle = {
    backgroundColor: isDark ? "#1F1209" : "#FFFFFF",
    borderColor: isDark ? "#5C351B" : "#E6D7C3",
    borderRadius: "12px",
    fontSize: "12px",
    color: isDark ? "#FAF7F2" : "#321B0A",
  };

  return (
    <div className="space-y-4">
      {/* Header Control & Sub-menu Bar */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-[#FDF4E3] dark:bg-[#2E1A0D] border border-[#E6D7C3] dark:border-[#5C351B]">
                <Users className="w-4 h-4 text-[#8C5214] dark:text-[#F7BA42]" />
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-[#4C2812] dark:text-[#F7BA42]">
                  {pick("Répertoire des Agents (EPR)", "Agents Directory (EPR)")}
                </h2>
                <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1] tabular-nums">
                  {agents.length > 0 ? (
                    <>
                      {agents.length.toLocaleString(locale)}{" "}
                      {pick("agents", "agents")} · {directory.stations.length}{" "}
                      {pick("stations", "stations")}
                      {directory.extractedDateSummary
                        ? ` · ${directory.extractedDateSummary}`
                        : ""}
                    </>
                  ) : (
                    pick("Aucun répertoire EPR chargé", "No EPR directory loaded")
                  )}
                </div>
              </div>
            </div>

            {/* Sub-menus */}
            <div className="inline-flex bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] p-0.5 rounded-xl text-xs font-bold">
              <button
                type="button"
                onClick={() => setSubTab("LIST")}
                className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                  subTab === "LIST"
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                    : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A]"
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>{pick("Liste des Utilisateurs", "Users List")}</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab("ANALYTICS")}
                className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                  subTab === "ANALYTICS"
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                    : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A]"
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>{pick("Analytiques 3D", "3D Analytics")}</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab("CREATE")}
                className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                  subTab === "CREATE"
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                    : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A]"
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{pick("Créer Utilisateurs", "Create Users")}</span>
              </button>
              <button
                type="button"
                onClick={() => setSubTab("OFFICE_CODES")}
                className={`px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
                  subTab === "OFFICE_CODES"
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                    : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A]"
                }`}
              >
                <Database className="w-3.5 h-3.5" />
                <span>{pick("Office Codes (OC)", "Office Codes (OC)")}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1] cursor-pointer px-2 py-1 rounded-lg bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B]">
              <input
                type="checkbox"
                checked={mergeOnImport}
                onChange={(e) => setMergeOnImport(e.target.checked)}
                className="accent-[#8C5214]"
              />
              <span>{pick("Fusionner à l'import", "Merge on import")}</span>
            </label>

            {sortedAgents.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  exportAgentsDirectoryToExcel(sortedAgents, language)
                }
                className="px-2.5 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] text-[#321B0A] dark:text-[#FAF7F2] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Excel ({sortedAgents.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsCommandsModalOpen(true)}
              className="px-2.5 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] text-[#4C2812] dark:text-[#F7BA42] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>{pick("Commandes Stations (.txt)", "Station Commands (.txt)")}</span>
            </button>

            <label className="px-3 py-1.5 rounded-xl bg-[#4C2812] hover:bg-[#321B0A] dark:bg-[#E89C1D] dark:hover:bg-[#F7BA42] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
              <Upload className="w-3.5 h-3.5" />
              <span>{pick("Importer EPR (.txt)", "Import EPR (.txt)")}</span>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".txt,.log,.dat,.out"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>

            {agents.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  clearAll();
                  setUploadFeedback("");
                }}
                className="p-1.5 rounded-xl border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                title={pick("Effacer le répertoire", "Clear directory")}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {(uploadFeedback || uploadError) && (
          <div
            className={`text-xs font-semibold px-3 py-1.5 rounded-xl border ${
              uploadError
                ? "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300"
                : "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300"
            }`}
          >
            {uploadError || uploadFeedback}
          </div>
        )}

        {/* Full Multi-Field Filter Bar */}
        {agents.length > 0 && (subTab === "LIST" || subTab === "ANALYTICS") && (
          <div className="pt-2.5 border-t border-[#E6D7C3] dark:border-[#4C2812] flex flex-wrap items-center gap-2">
            {/* Free search */}
            <div className="relative w-52">
              <Search className="w-3.5 h-3.5 text-[#8C5214] dark:text-[#F7BA42] absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder={pick(
                  "ID, nom, S/I, station, duty...",
                  "ID, name, S/I, station, duty..."
                )}
                className="w-full min-h-[34px] pl-8 pr-2.5 py-1 bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
              />
            </div>

            {/* Station */}
            <FilterCombobox
              value={stationFilter}
              onChange={(v) => {
                setStationFilter(v);
                setCurrentPage(1);
              }}
              options={filterOptions.stations.map(([st, cnt]) => ({
                value: st,
                label: `${st} (${cnt})`,
                searchText: st,
              }))}
              placeholder={`Station (${filterOptions.stations.length})`}
              allLabel={pick("Toutes stations", "All stations")}
              theme="warm"
              widthClass="w-36"
            />

            {/* Status ST */}
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as "ALL" | "A" | "I");
                setCurrentPage(1);
              }}
              className="min-h-[34px] px-2.5 py-1 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
            >
              <option value="ALL">
                {pick("Statut (ST) : Tous", "Status (ST): All")}
              </option>
              <option value="A">{pick("A · Actifs", "A · Active")}</option>
              <option value="I">{pick("I · Inactifs", "I · Inactive")}</option>
            </select>

            {/* Agency / Entity */}
            <FilterCombobox
              value={agencyFilter}
              onChange={(v) => {
                setAgencyFilter(v);
                setCurrentPage(1);
              }}
              options={[
                {
                  value: "KP_INTERNAL",
                  label: pick("KP · ASKY Interne", "KP · ASKY Internal"),
                  searchText: "ASKY INTERNE KP",
                },
                {
                  value: "EXTERNAL_ALL",
                  label: pick("Agences Externes (Toutes)", "External Agencies (All)"),
                  searchText: "EXTERNE AGENCE",
                },
                ...filterOptions.agencies.map(([ag, cnt]) => ({
                  value: ag,
                  label: `${ag} (${cnt})`,
                  searchText: ag,
                })),
              ]}
              placeholder={pick("Entité / Agence", "Entity / Agency")}
              allLabel={pick("Toutes entités", "All entities")}
              theme="warm"
              widthClass="w-40"
            />

            {/* Sign-in A/S */}
            <FilterCombobox
              value={signInFilter}
              onChange={(v) => {
                setSignInFilter(v);
                setCurrentPage(1);
              }}
              options={filterOptions.signIns.map((si) => ({
                value: si,
                label: si,
              }))}
              placeholder={`S/I (${filterOptions.signIns.length})`}
              allLabel={pick("Tous S/I", "All S/I")}
              theme="warm"
              widthClass="w-28"
            />

            {/* SCR */}
            <FilterCombobox
              value={scrFilter}
              onChange={(v) => {
                setScrFilter(v);
                setCurrentPage(1);
              }}
              options={filterOptions.scrs.map(([sc, cnt]) => ({
                value: sc,
                label: `${sc} (${cnt})`,
                searchText: sc,
              }))}
              placeholder={`SCR (${filterOptions.scrs.length})`}
              allLabel={pick("Tous SCR", "All SCR")}
              theme="warm"
              widthClass="w-32"
            />

            {/* Duty Code */}
            <FilterCombobox
              value={dutyFilter}
              onChange={(v) => {
                setDutyFilter(v);
                setCurrentPage(1);
              }}
              options={filterOptions.duties.map(([dc, cnt]) => ({
                value: dc,
                label: `${dc} (${cnt})`,
                searchText: formatDutyLabel(dc, isEn),
              }))}
              placeholder={`Duty (${filterOptions.duties.length})`}
              allLabel={pick("Tous Duty Codes", "All Duty Codes")}
              theme="warm"
              widthClass="w-32"
            />

            {/* Area Flag A */}
            <select
              value={areaFlagFilter}
              onChange={(e) => {
                setAreaFlagFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="min-h-[34px] px-2.5 py-1 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
            >
              <option value="ALL">
                {pick("Zone (A) : Toutes", "Area (A): All")}
              </option>
              <option value="H">H ({pick("Siège/Hub", "HQ/Hub")})</option>
              <option value="L">L ({pick("Local", "Local")})</option>
              <option value="BLANK">{pick("Standard (vide)", "Standard (blank)")}</option>
            </select>

            {/* Initial marker */}
            <FilterCombobox
              value={initialFilter}
              onChange={(v) => {
                setInitialFilter(v);
                setCurrentPage(1);
              }}
              options={filterOptions.initials.map((init) => ({
                value: init,
                label: init,
              }))}
              placeholder={pick("Initiale", "Initial")}
              allLabel={pick("Toutes initiales", "All initials")}
              theme="warm"
              widthClass="w-28"
            />

            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{pick("Réinitialiser", "Reset")}</span>
              </button>
            )}

            <span className="ml-auto text-[11px] font-mono font-bold text-[#6E472B] dark:text-[#DECAB1] tabular-nums">
              {filteredAgents.length.toLocaleString(locale)} /{" "}
              {agents.length.toLocaleString(locale)}
            </span>
          </div>
        )}
      </div>

      {/* Tab Content */}
      {subTab === "CREATE" ? (
        <SabreUserCreatorModule
          existingAgents={agents}
          onGoToOfficeCodes={() => setSubTab("OFFICE_CODES")}
        />
      ) : subTab === "OFFICE_CODES" ? (
        <OfficeCodesModule />
      ) : agents.length === 0 ? (
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-10 text-center space-y-3">
          <Users className="w-9 h-9 text-[#8C5214] dark:text-[#F7BA42] mx-auto" />
          <div className="text-sm font-bold text-[#321B0A] dark:text-[#FAF7F2]">
            {pick(
              "Aucun fichier EPR chargé",
              "No EPR file loaded"
            )}
          </div>
          <p className="text-xs text-[#6E472B] dark:text-[#DECAB1] max-w-md mx-auto">
            {pick(
              "Importez votre fichier de liste d'utilisateurs EPR (commande H*CST) pour afficher les agents, les graphiques 3D et résoudre les sign-ins sur toute l'application.",
              "Import your Sabre EPR user list file (H*CST command) to view agents, 3D analytics, and resolve sign-ins across all modules."
            )}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-4 py-2 rounded-xl bg-[#4C2812] hover:bg-[#321B0A] dark:bg-[#E89C1D] dark:hover:bg-[#F7BA42] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>
                {pick("Importer un fichier EPR (.txt)", "Import EPR file (.txt)")}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setIsCommandsModalOpen(true)}
              className="px-4 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] text-[#4C2812] dark:text-[#F7BA42] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>
                {pick("Extraire commandes stations (.txt)", "Export station commands (.txt)")}
              </span>
            </button>
          </div>
        </div>
      ) : subTab === "LIST" ? (
        /* SUB-MENU 1: USERS LIST */
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-[#FAF7F2] dark:bg-[#28170C] border-b border-[#E6D7C3] dark:border-[#4C2812] text-[#6E472B] dark:text-[#F7BA42] uppercase tracking-wider font-bold text-[10px]">
                <tr>
                  <th className="py-3 pl-4 pr-2">
                    <button
                      type="button"
                      onClick={() => handleSort("station")}
                      className={`inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap hover:text-[#4C2812] dark:hover:text-[#FDE68A] ${
                        sortCol === "station" ? "text-[#4C2812] dark:text-[#FAF7F2]" : ""
                      }`}
                    >
                      {renderSortIcon("station")}
                      <span>Station</span>
                    </button>
                  </th>
                  <th className="py-3 px-2">
                    <button
                      type="button"
                      onClick={() => handleSort("agentId")}
                      className={`inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap hover:text-[#4C2812] dark:hover:text-[#FDE68A] ${
                        sortCol === "agentId" ? "text-[#4C2812] dark:text-[#FAF7F2]" : ""
                      }`}
                    >
                      {renderSortIcon("agentId")}
                      <span>Agent ID</span>
                    </button>
                  </th>
                  <th className="py-3 px-2">
                    <button
                      type="button"
                      onClick={() => handleSort("initialMarker")}
                      className={`inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap hover:text-[#4C2812] dark:hover:text-[#FDE68A] ${
                        sortCol === "initialMarker" ? "text-[#4C2812] dark:text-[#FAF7F2]" : ""
                      }`}
                    >
                      {renderSortIcon("initialMarker")}
                      <span>{pick("Init.", "Init.")}</span>
                    </button>
                  </th>
                  <th className="py-3 px-3">
                    <button
                      type="button"
                      onClick={() => handleSort("name")}
                      className={`inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap hover:text-[#4C2812] dark:hover:text-[#FDE68A] ${
                        sortCol === "name" ? "text-[#4C2812] dark:text-[#FAF7F2]" : ""
                      }`}
                    >
                      {renderSortIcon("name")}
                      <span>{pick("Nom (NAME)", "Name")}</span>
                    </button>
                  </th>
                  <th className="py-3 px-2">
                    <button
                      type="button"
                      onClick={() => handleSort("status")}
                      className={`inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap hover:text-[#4C2812] dark:hover:text-[#FDE68A] ${
                        sortCol === "status" ? "text-[#4C2812] dark:text-[#FAF7F2]" : ""
                      }`}
                    >
                      {renderSortIcon("status")}
                      <span>ST</span>
                    </button>
                  </th>
                  <th className="py-3 px-2">
                    <button
                      type="button"
                      onClick={() => handleSort("signIn")}
                      className={`inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap hover:text-[#4C2812] dark:hover:text-[#FDE68A] ${
                        sortCol === "signIn" ? "text-[#4C2812] dark:text-[#FAF7F2]" : ""
                      }`}
                    >
                      {renderSortIcon("signIn")}
                      <span>A/S (S/I)</span>
                    </button>
                  </th>
                  <th className="py-3 px-2">
                    <button
                      type="button"
                      onClick={() => handleSort("gr")}
                      className={`inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap hover:text-[#4C2812] dark:hover:text-[#FDE68A] ${
                        sortCol === "gr" ? "text-[#4C2812] dark:text-[#FAF7F2]" : ""
                      }`}
                    >
                      {renderSortIcon("gr")}
                      <span>GR</span>
                    </button>
                  </th>
                  <th className="py-3 px-2">
                    <button
                      type="button"
                      onClick={() => handleSort("ofc")}
                      className={`inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap hover:text-[#4C2812] dark:hover:text-[#FDE68A] ${
                        sortCol === "ofc" ? "text-[#4C2812] dark:text-[#FAF7F2]" : ""
                      }`}
                    >
                      {renderSortIcon("ofc")}
                      <span>OFC</span>
                    </button>
                  </th>
                  <th className="py-3 px-2">
                    <button
                      type="button"
                      onClick={() => handleSort("areaFlag")}
                      className={`inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap hover:text-[#4C2812] dark:hover:text-[#FDE68A] ${
                        sortCol === "areaFlag" ? "text-[#4C2812] dark:text-[#FAF7F2]" : ""
                      }`}
                    >
                      {renderSortIcon("areaFlag")}
                      <span>A</span>
                    </button>
                  </th>
                  <th className="py-3 px-2">
                    <button
                      type="button"
                      onClick={() => handleSort("scr")}
                      className={`inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap hover:text-[#4C2812] dark:hover:text-[#FDE68A] ${
                        sortCol === "scr" ? "text-[#4C2812] dark:text-[#FAF7F2]" : ""
                      }`}
                    >
                      {renderSortIcon("scr")}
                      <span>SCR</span>
                    </button>
                  </th>
                  <th className="py-3 px-3">
                    <button
                      type="button"
                      onClick={() => handleSort("dutyCodes")}
                      className={`inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap hover:text-[#4C2812] dark:hover:text-[#FDE68A] ${
                        sortCol === "dutyCodes" ? "text-[#4C2812] dark:text-[#FAF7F2]" : ""
                      }`}
                    >
                      {renderSortIcon("dutyCodes")}
                      <span>Duty Codes</span>
                    </button>
                  </th>
                  <th className="py-3 pl-2 pr-4 text-right">
                    <button
                      type="button"
                      onClick={() => handleSort("extracted")}
                      className={`inline-flex items-center gap-1 ml-auto cursor-pointer transition-colors whitespace-nowrap hover:text-[#4C2812] dark:hover:text-[#FDE68A] ${
                        sortCol === "extracted" ? "text-[#4C2812] dark:text-[#FAF7F2]" : ""
                      }`}
                    >
                      {renderSortIcon("extracted")}
                      <span>{pick("Extraction", "Extracted")}</span>
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70 font-mono tabular-nums">
                {paginatedAgents.length === 0 ? (
                  <tr>
                    <td
                      colSpan={12}
                      className="py-10 text-center font-sans text-xs text-[#6E472B] dark:text-[#DECAB1]"
                    >
                      {pick(
                        "Aucun utilisateur ne correspond aux filtres sélectionnés.",
                        "No users match the selected filters."
                      )}
                    </td>
                  </tr>
                ) : (
                  paginatedAgents.map((a) => (
                    <tr
                      key={a.id}
                      className="hover:bg-[#FDF4E3]/70 dark:hover:bg-[#2E1A0D]/70 transition-colors"
                    >
                      <td className="py-2.5 pl-4 pr-2 font-bold text-[#4C2812] dark:text-[#F7BA42] whitespace-nowrap">
                        {a.station}
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                          {a.agentIdNumeric}
                        </span>
                        <span
                          className={`ml-1 font-bold ${
                            a.isExternalAgency
                              ? "text-sky-700 dark:text-sky-400"
                              : "text-[#8C5214] dark:text-[#E89C1D]"
                          }`}
                          title={
                            a.isExternalAgency
                              ? pick("Agence externe", "External agency")
                              : "ASKY Airlines (KP)"
                          }
                        >
                          {a.agencyCode}
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-[#6E472B] dark:text-[#DECAB1] whitespace-nowrap">
                        {a.initialMarker}
                      </td>
                      <td className="py-2.5 px-3 font-sans font-bold text-[#321B0A] dark:text-[#FAF7F2] whitespace-nowrap">
                        {a.name}
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-sans font-bold text-[10px] ${
                            a.status === "A"
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                              : "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                          }`}
                        >
                          {a.status === "A" ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <XCircle className="w-3 h-3" />
                          )}
                          <span>
                            {a.status} ·{" "}
                            {a.status === "A"
                              ? pick("Actif", "Active")
                              : pick("Inactif", "Inactive")}
                          </span>
                        </span>
                      </td>
                      <td className="py-2.5 px-2 whitespace-nowrap">
                        <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                          {a.signIn}
                        </span>
                        <span className="ml-1.5 text-[10px] text-[#8C5214] dark:text-[#DECAB1]">
                          ({a.compositeSignIn})
                        </span>
                      </td>
                      <td className="py-2.5 px-2 text-[#6E472B] dark:text-[#DECAB1]">
                        {a.gr}
                      </td>
                      <td className="py-2.5 px-2 text-[#6E472B] dark:text-[#DECAB1]">
                        {a.ofc}
                      </td>
                      <td className="py-2.5 px-2 font-bold text-[#8C5214] dark:text-[#F7BA42]">
                        {a.areaFlag || "—"}
                      </td>
                      <td className="py-2.5 px-2 text-[#321B0A] dark:text-[#FAF7F2] font-semibold">
                        {a.scr}
                      </td>
                      <td className="py-2.5 px-3 text-[#4C2812] dark:text-[#F7BA42] font-bold">
                        {a.dutyCodes || "—"}
                      </td>
                      <td className="py-2.5 pl-2 pr-4 text-right text-[11px] text-[#6E472B] dark:text-[#DECAB1] whitespace-nowrap">
                        {a.extractedDate} {a.extractedTime}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <TablePagination
            currentPage={safePage}
            totalItems={filteredAgents.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
            itemLabel={pick("agents", "agents")}
          />
        </div>
      ) : (
        /* SUB-MENU 2: 3D ANALYTICS */
        <div className="space-y-4">
          {/* 4-Card KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs font-medium text-[#6E472B] dark:text-[#DECAB1]">
                <span>{pick("Utilisateurs EPR", "EPR Users")}</span>
                <Users className="w-4 h-4 text-[#E89C1D]" />
              </div>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2]">
                {analytics.total.toLocaleString(locale)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#6E472B] dark:text-[#DECAB1]">
                {analytics.stationsCount}{" "}
                {pick("stations actives", "stations")}
              </div>
            </div>

            <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs font-medium text-[#6E472B] dark:text-[#DECAB1]">
                <span>{pick("Statut Actifs / Inactifs", "Active / Inactive")}</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                {analytics.activeCount.toLocaleString(locale)}{" "}
                <span className="text-xs font-bold">
                  ({analytics.activePct}%)
                </span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-rose-700 dark:text-rose-400">
                {analytics.inactiveCount.toLocaleString(locale)}{" "}
                {pick("inactifs (I)", "inactive (I)")}
              </div>
            </div>

            <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs font-medium text-[#6E472B] dark:text-[#DECAB1]">
                <span>{pick("ASKY (KP) vs Agences", "ASKY (KP) vs Agencies")}</span>
                <Building2 className="w-4 h-4 text-sky-500" />
              </div>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-[#4C2812] dark:text-[#F7BA42]">
                {analytics.internalKpCount.toLocaleString(locale)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-sky-700 dark:text-sky-400">
                {analytics.externalCount.toLocaleString(locale)}{" "}
                {pick("agences externes", "external agencies")} (
                {analytics.externalAgencyRows.length})
              </div>
            </div>

            <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
              <div className="flex items-center justify-between text-xs font-medium text-[#6E472B] dark:text-[#DECAB1]">
                <span>{pick("Profils SCR & Duty", "SCR & Duty Profiles")}</span>
                <Shield className="w-4 h-4 text-amber-500" />
              </div>
              <div className="text-2xl font-extrabold font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2]">
                {analytics.privilegedScrCount.toLocaleString(locale)}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#6E472B] dark:text-[#DECAB1]">
                {pick("SCR ≠ 000", "SCR ≠ 000")} · {analytics.dutyCodesCount}{" "}
                {pick("codes Duty", "Duty codes")}
              </div>
            </div>
          </div>

          {/* Row 1: Two 3D Pie / Donut Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ExpandableChartCard
              variant="asky"
              icon={<CheckCircle2 className="w-4 h-4 text-emerald-500" />}
              title={pick(
                "Répartition Actifs vs Inactifs",
                "Active vs Inactive Users Split"
              )}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
              expandedDetails={
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
                  <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800">
                    <div className="font-sans font-bold text-emerald-800 dark:text-emerald-300">
                      {pick("Statut A · Comptes Actifs", "Status A · Active Accounts")}
                    </div>
                    <div className="text-lg font-extrabold text-emerald-700 dark:text-emerald-400 mt-1 tabular-nums">
                      {analytics.activeCount.toLocaleString(locale)} ({analytics.activePct}%)
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800">
                    <div className="font-sans font-bold text-rose-800 dark:text-rose-300">
                      {pick("Statut I · Comptes Inactifs", "Status I · Inactive Accounts")}
                    </div>
                    <div className="text-lg font-extrabold text-rose-700 dark:text-rose-400 mt-1 tabular-nums">
                      {analytics.inactiveCount.toLocaleString(locale)} (
                      {analytics.total > 0
                        ? ((analytics.inactiveCount / analytics.total) * 100).toFixed(1)
                        : "0"}
                      %)
                    </div>
                  </div>
                </div>
              }
            >
              {(isExpanded) => (
                <Donut3DChart
                  data={analytics.statusPieSlices}
                  variant="pie"
                  heightClass={isExpanded ? "h-full" : "h-52"}
                  legendLayout="right"
                  isExpanded={isExpanded}
                />
              )}
            </ExpandableChartCard>

            <ExpandableChartCard
              variant="asky"
              icon={<Building2 className="w-4 h-4 text-sky-500" />}
              title={pick(
                "Entité Interne vs Agences Externes",
                "Internal ASKY vs External Agencies"
              )}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
            >
              {(isExpanded) => (
                <Donut3DChart
                  data={analytics.entityPieSlices}
                  variant="donut"
                  centerLabel={pick("Agents", "Agents")}
                  centerValue={analytics.total.toLocaleString(locale)}
                  heightClass={isExpanded ? "h-full" : "h-52"}
                  legendLayout="right"
                  isExpanded={isExpanded}
                />
              )}
            </ExpandableChartCard>
          </div>

          {/* Row 2: Station Ranking 3D Histogram (Active vs Inactive) */}
          <ExpandableChartCard
            variant="asky"
            icon={<BarChart3 className="w-4 h-4 text-[#E89C1D]" />}
            title={pick(
              "Classement des Stations par Nombre d'Utilisateurs",
              "Station Ranking by User Count"
            )}
            expandLabel={pick("Agrandir", "Expand")}
            closeLabel={pick("Fermer", "Close")}
            expandedDetails={
              <div className="overflow-x-auto max-h-60 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                  <thead className="sticky top-0 bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#F7BA42] text-[10px] uppercase">
                    <tr>
                      <th className="py-2 px-3">#</th>
                      <th className="py-2 px-3">Station</th>
                      <th className="py-2 px-3 text-right">Total</th>
                      <th className="py-2 px-3 text-right">{pick("Actifs (A)", "Active (A)")}</th>
                      <th className="py-2 px-3 text-right">{pick("Inactifs (I)", "Inactive (I)")}</th>
                      <th className="py-2 px-3 text-right">KP</th>
                      <th className="py-2 px-3 text-right">{pick("Agences Ext.", "Ext. Agencies")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6D7C3]/60 dark:divide-[#4C2812]/60">
                    {analytics.stationRows.map((s, idx) => (
                      <tr key={s.station}>
                        <td className="py-1.5 px-3 text-[#8C5214] dark:text-[#F7BA42]">{idx + 1}</td>
                        <td className="py-1.5 px-3 font-bold text-[#321B0A] dark:text-[#FAF7F2]">{s.station}</td>
                        <td className="py-1.5 px-3 text-right font-bold">{s.total}</td>
                        <td className="py-1.5 px-3 text-right text-emerald-700 dark:text-emerald-400">{s.active}</td>
                        <td className="py-1.5 px-3 text-right text-rose-700 dark:text-rose-400">{s.inactive}</td>
                        <td className="py-1.5 px-3 text-right">{s.kp}</td>
                        <td className="py-1.5 px-3 text-right text-sky-700 dark:text-sky-400">{s.ext}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            }
          >
            {(isExpanded) => {
              const rows = isExpanded
                ? analytics.stationRows
                : analytics.stationRows.slice(0, 16);
              return (
                <div className={isExpanded ? "h-full w-full" : "h-64 w-full"}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={rows}
                      margin={{
                        top: 14,
                        right: 16,
                        left: 0,
                        bottom: isExpanded ? 28 : 4,
                      }}
                    >
                      <defs>
                        <linearGradient id="grad3dAgActive" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#34D399" />
                          <stop offset="100%" stopColor="#059669" />
                        </linearGradient>
                        <linearGradient id="grad3dAgInactive" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#FB7185" />
                          <stop offset="100%" stopColor="#E11D48" />
                        </linearGradient>
                      </defs>
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke={gridStroke}
                        vertical={false}
                      />
                      <XAxis
                        dataKey="station"
                        interval={0}
                        angle={isExpanded && rows.length > 18 ? -35 : 0}
                        textAnchor={isExpanded && rows.length > 18 ? "end" : "middle"}
                        tick={{
                          fill: axisTickColor,
                          fontSize: 11,
                          fontFamily: "monospace",
                        }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{
                          fill: axisTickColor,
                          fontSize: 11,
                          fontFamily: "monospace",
                        }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        contentStyle={tooltipStyle}
                        labelFormatter={(label, payload) => {
                          const row = payload?.[0]?.payload as
                            | (typeof rows)[number]
                            | undefined;
                          if (!row) return String(label ?? "");
                          return `${row.station} · Total: ${row.total} (KP ${row.kp} / Ext ${row.ext})`;
                        }}
                      />
                      <Bar
                        dataKey="active"
                        name={pick("Actifs (A)", "Active (A)")}
                        fill="#10B981"
                        maxBarSize={isExpanded ? 26 : 22}
                        shape={(props: unknown) => (
                          <IsometricBar3DShape
                            {...(props as Bar3DProps)}
                            gradId="grad3dAgActive"
                            sideColor="#047857"
                            topColor="#6EE7B7"
                            showShadow
                          />
                        )}
                      />
                      <Bar
                        dataKey="inactive"
                        name={pick("Inactifs (I)", "Inactive (I)")}
                        fill="#F43F5E"
                        maxBarSize={isExpanded ? 26 : 22}
                        shape={(props: unknown) => (
                          <IsometricBar3DShape
                            {...(props as Bar3DProps)}
                            gradId="grad3dAgInactive"
                            sideColor="#9F1239"
                            topColor="#FDA4AF"
                            showShadow
                          />
                        )}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              );
            }}
          </ExpandableChartCard>

          {/* Row 3: Two Additional 3D Analytical Charts (Duty Codes & SCR / Agencies) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <ExpandableChartCard
              variant="asky"
              icon={<KeyRound className="w-4 h-4 text-[#E89C1D]" />}
              title={pick(
                "Habilitations par Duty Code",
                "Authorizations by Duty Code"
              )}
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
            >
              {(isExpanded) => {
                const rows = isExpanded
                  ? analytics.dutyRows
                  : analytics.dutyRows.slice(0, 12);
                return (
                  <div className={isExpanded ? "h-full w-full" : "h-60 w-full"}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={rows}
                        margin={{ top: 14, right: 16, left: 0, bottom: 8 }}
                      >
                        <defs>
                          <linearGradient id="grad3dDutyGold" x1="0" y1="0" x2="0" y2="1">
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
                          dataKey="code"
                          interval={0}
                          tick={{
                            fill: axisTickColor,
                            fontSize: 11,
                            fontFamily: "monospace",
                          }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          allowDecimals={false}
                          tick={{
                            fill: axisTickColor,
                            fontSize: 11,
                            fontFamily: "monospace",
                          }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={tooltipStyle}
                          formatter={(val: unknown) => [
                            `${Number(val || 0).toLocaleString(locale)} ${pick("agents", "agents")}`,
                            "Duty",
                          ]}
                          labelFormatter={(label, payload) => {
                            const row = payload?.[0]?.payload as
                              | (typeof rows)[number]
                              | undefined;
                            if (!row) return String(label ?? "");
                            return `${formatDutyLabel(row.code, isEn)} · ${row.active} A / ${row.inactive} I`;
                          }}
                        />
                        <Bar
                          dataKey="total"
                          name={pick("Agents habilités", "Authorized Agents")}
                          fill="#E89C1D"
                          maxBarSize={isExpanded ? 36 : 28}
                          shape={(props: unknown) => (
                            <IsometricBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="grad3dDutyGold"
                              sideColor="#78350F"
                              topColor="#FDE68A"
                              showShadow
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
              variant="asky"
              icon={<Shield className="w-4 h-4 text-sky-500" />}
              title={
                extViewMode === "AGENCIES"
                  ? pick("Profils SCR & Top Codes Sécurité", "Security SCR Profiles")
                  : pick("Agences Externes & Zones A", "External Agencies & Area Flags")
              }
              expandLabel={pick("Agrandir", "Expand")}
              closeLabel={pick("Fermer", "Close")}
              headerRight={
                <div className="inline-flex bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] p-0.5 rounded-lg text-[10px] font-bold">
                  <button
                    type="button"
                    onClick={() => setExtViewMode("AGENCIES")}
                    className={`px-2 py-0.5 rounded-md transition cursor-pointer ${
                      extViewMode === "AGENCIES"
                        ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                        : "text-[#6E472B] dark:text-[#DECAB1]"
                    }`}
                  >
                    SCR
                  </button>
                  <button
                    type="button"
                    onClick={() => setExtViewMode("AREA")}
                    className={`px-2 py-0.5 rounded-md transition cursor-pointer ${
                      extViewMode === "AREA"
                        ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                        : "text-[#6E472B] dark:text-[#DECAB1]"
                    }`}
                  >
                    {pick("Agences / Zones", "Agencies / Area")}
                  </button>
                </div>
              }
            >
              {(isExpanded) => {
                if (extViewMode === "AGENCIES") {
                  const rows = isExpanded
                    ? analytics.scrRows
                    : analytics.scrRows.slice(0, 10);
                  return (
                    <div className={isExpanded ? "h-full w-full" : "h-60 w-full"}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          layout="vertical"
                          data={rows}
                          margin={{ top: 8, right: 24, left: 10, bottom: 8 }}
                        >
                          <defs>
                            <linearGradient id="grad3dScrH" x1="0" y1="0" x2="1" y2="0">
                              <stop offset="0%" stopColor="#0284C7" />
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
                            allowDecimals={false}
                            tick={{
                              fill: axisTickColor,
                              fontSize: 11,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <YAxis
                            type="category"
                            dataKey="scr"
                            width={52}
                            tick={{
                              fill: axisTickColor,
                              fontSize: 11,
                              fontFamily: "monospace",
                            }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Tooltip
                            contentStyle={tooltipStyle}
                            formatter={(val: unknown) => [
                              `${Number(val || 0).toLocaleString(locale)} ${pick("agents", "agents")}`,
                              "SCR",
                            ]}
                          />
                          <Bar
                            dataKey="total"
                            name={pick("Utilisateurs", "Users")}
                            fill="#0EA5E9"
                            barSize={isExpanded ? 20 : 15}
                            shape={(props: unknown) => (
                              <HorizontalBar3DShape
                                {...(props as Bar3DProps)}
                                gradId="grad3dScrH"
                                sideColor="#0369A1"
                                topColor="#7DD3FC"
                              />
                            )}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  );
                }

                const extRows = isExpanded
                  ? analytics.externalAgencyRows
                  : analytics.externalAgencyRows.slice(0, 10);
                return (
                  <div className={isExpanded ? "h-full w-full" : "h-60 w-full"}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        layout="vertical"
                        data={
                          extRows.length > 0
                            ? extRows
                            : analytics.areaRows.map((ar) => ({
                                code: ar.label,
                                total: ar.count,
                                active: ar.count,
                                inactive: 0,
                              }))
                        }
                        margin={{ top: 8, right: 24, left: 10, bottom: 8 }}
                      >
                        <defs>
                          <linearGradient id="grad3dExtH" x1="0" y1="0" x2="1" y2="0">
                            <stop offset="0%" stopColor="#7C3AED" />
                            <stop offset="100%" stopColor="#A78BFA" />
                          </linearGradient>
                        </defs>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke={gridStroke}
                          horizontal={false}
                        />
                        <XAxis
                          type="number"
                          allowDecimals={false}
                          tick={{
                            fill: axisTickColor,
                            fontSize: 11,
                            fontFamily: "monospace",
                          }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          type="category"
                          dataKey="code"
                          width={76}
                          tick={{
                            fill: axisTickColor,
                            fontSize: 11,
                            fontFamily: "monospace",
                          }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <Tooltip
                          contentStyle={tooltipStyle}
                          formatter={(val: unknown) => [
                            `${Number(val || 0).toLocaleString(locale)} ${pick("agents", "agents")}`,
                            pick("Agence", "Agency"),
                          ]}
                        />
                        <Bar
                          dataKey="total"
                          name={pick("Agents externes", "External Agents")}
                          fill="#8B5CF6"
                          barSize={isExpanded ? 20 : 15}
                          shape={(props: unknown) => (
                            <HorizontalBar3DShape
                              {...(props as Bar3DProps)}
                              gradId="grad3dExtH"
                              sideColor="#5B21B6"
                              topColor="#C4B5FD"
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
        </div>
      )}

      <AgentStationsCommandsModal
        isOpen={isCommandsModalOpen}
        onClose={() => setIsCommandsModalOpen(false)}
        loadedEprStations={directory.stations.map((s) => s.station)}
      />
    </div>
  );
};
