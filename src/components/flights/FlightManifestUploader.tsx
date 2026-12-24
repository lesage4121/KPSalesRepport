/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Upload,
  RotateCcw,
  Download,
  FileSpreadsheet,
  FileText,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  Luggage,
  Award,
  ArrowRight,
  Users,
  Layers,
  LayoutDashboard,
  Plane,
  GitCompareArrows,
  Plus,
  Database,
  FolderOpen,
  Calendar,
  Search,
  ChevronDown,
  ChevronUp,
  FileDown,
  Trash2,
  CheckSquare,
  Square,
  Check,
  X,
  Pencil,
  CreditCard,
  UserX,
  TicketX,
  Smartphone,
  Loader2,
  ArrowRightLeft,
} from "lucide-react";
import {
  EmdDocumentDetail,
  FlightScheduleParseResult,
  FlightSegment,
  FlightStatusDetail,
  ManifestFlight,
  ManifestParseResult,
  PnrBagCheckinRecord,
  TransportedPassengerReport,
} from "../../types";
import {
  removeFlightStatusDetailById,
  resolveFlightStatusDetail,
  saveStoredFlightStatusDetails,
  upsertFlightStatusDetail,
} from "../../utils/flightStatusParser";
import {
  buildPriorFlightPaxKeysMap,
  computeTransportedPassengerReport,
  downloadTextFile,
  formatEnhancedManifestFilename,
  generateEnhancedManifestText,
  getDcsFlightDateSortOrder,
  getFlightLocalWebCheckinStats,
  getFlightWebCheckinCount,
  isPassengerNoShow,
  isPassengerNoTicket,
  mergeManifestResults,
  normalizeDcsFlightDate,
  parseManifestFile,
} from "../../utils/manifestParser";
import { loadStoredBagDetails } from "../../utils/baggageAudit";
import { formatDcsDateToIso, formatIsoDateToDcs } from "../../utils/flightParser";
import { WebCheckinBadge } from "../ui/WebCheckinBadge";
import { reconcileManifestWithSchedule } from "../../utils/manifestReconciliation";
import {
  StoredManifestDayRecord,
  StoredManifestDaySummary,
  clearAllManifestsFromDb,
  deleteManifestDayFromDb,
  getSavedManifestDay,
  listSavedManifestDays,
  loadCombinedManifestForDates,
  saveManifestToDb,
} from "../../utils/manifestDb";
import {
  exportManifestOverviewReportToExcel,
  exportManifestOverviewReportToPDF,
} from "../../utils/flightStatsExport";
import { EnhancedManifestModal } from "./EnhancedManifestModal";
import { FlightEquipmentEditModal } from "./FlightEquipmentEditModal";
import {
  extractUniqueEmdsFromFlights,
  loadStoredEmdDetails,
} from "../../utils/emdAudit";
import { useTktDocumentsEmdMap } from "../../utils/useTktDocumentsEmdMap";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { PageLoader } from "../ui/PageLoader";
import { CollapsiblePanel } from "./CollapsiblePanel";
import { FilterOptionField } from "./FilterOptionField";
import { useLanguage } from "../../context/LanguageContext";
import {
  AirlineConnectionDirectionFilter,
  ConnectionAirlineSummaryItem,
  getAirlineDisplayName,
  getFilteredConnectionAirlineOptions,
  matchesAirlineConnectionFilter,
  summarizePassengerConnections,
} from "../../utils/codeshareMapping";

const ManifestFlightDetailView = lazy(() =>
  import("./ManifestFlightDetailView").then((m) => ({
    default: m.ManifestFlightDetailView,
  }))
);
const MultiFlightPassengersView = lazy(() =>
  import("./MultiFlightPassengersView").then((m) => ({
    default: m.MultiFlightPassengersView,
  }))
);
const ManifestAuditView = lazy(() =>
  import("./ManifestAuditView").then((m) => ({
    default: m.ManifestAuditView,
  }))
);
const ManifestReconciliationView = lazy(() =>
  import("./ManifestReconciliationView").then((m) => ({
    default: m.ManifestReconciliationView,
  }))
);
const HubConnectionsModule = lazy(() =>
  import("./HubConnectionsModule").then((m) => ({
    default: m.HubConnectionsModule,
  }))
);

const EMPTY_MANIFEST_FLIGHTS: ManifestFlight[] = [];

export interface ManifestFileMeta {
  name: string;
  size: number;
  uploadedAt: string;
  linesCount: number;
}

export type ManifestPageTab =
  | "OVERVIEW"
  | "FLIGHT_DETAIL"
  | "ALL_PASSENGERS"
  | "AUDIT"
  | "RECONCILIATION"
  | "CONNECTION_MATRIX";

interface ManifestImportLoadingState {
  isLoading: boolean;
  fileNames: string;
  filesCount: number;
  totalSizeBytes: number;
  progress: number;
  stageIndex: 0 | 1 | 2 | 3;
}

const INITIAL_MANIFEST_LOADING_STATE: ManifestImportLoadingState = {
  isLoading: false,
  fileNames: "",
  filesCount: 0,
  totalSizeBytes: 0,
  progress: 0,
  stageIndex: 0,
};

const MANIFEST_LOAD_SIMULATION_MS = 3000;

function formatManifestFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface FlightManifestUploaderProps {
  scheduleData?: FlightScheduleParseResult | null;
  storedScheduleSegments?: FlightSegment[];
  onScheduleLoaded?: (data: FlightScheduleParseResult | null) => void;
  flightStatusDetails?: FlightStatusDetail[];
  onUpsertFlightStatusDetail?: (detail: FlightStatusDetail) => void;
  onRemoveManualFlightStatusDetail?: (id: string) => void;
  manifestData?: ManifestParseResult | null;
  manifestFileMeta?: ManifestFileMeta | null;
  onManifestLoaded?: (
    data: ManifestParseResult | null,
    meta: ManifestFileMeta | null
  ) => void;
  requestedFlightId?: string | null;
  onRequestedFlightConsumed?: () => void;
  onOpenAnalytics?: (flightNumber?: string, origin?: string) => void;
  onSavedToDb?: () => void;
  activeSubPage?: ManifestPageTab;
  onChangeSubPage?: (
    sub: ManifestPageTab,
    options?: { flightId?: string; replace?: boolean }
  ) => void;
  selectedFlightId?: string;
  onChangeSelectedFlightId?: (
    flightId: string,
    options?: { replace?: boolean }
  ) => void;
  onOpenEmdAudit?: () => void;
  savedRecords?: StoredManifestDayRecord[];
}

export const FlightManifestUploader: React.FC<FlightManifestUploaderProps> = ({
  scheduleData: controlledScheduleData,
  storedScheduleSegments = [],
  onScheduleLoaded,
  flightStatusDetails: controlledFlightStatusDetails = [],
  onUpsertFlightStatusDetail,
  onRemoveManualFlightStatusDetail,
  manifestData: controlledManifestData,
  manifestFileMeta: controlledFileMeta,
  onManifestLoaded,
  requestedFlightId,
  onRequestedFlightConsumed,
  onOpenAnalytics,
  onSavedToDb,
  activeSubPage: controlledActiveSubPage,
  onChangeSubPage,
  selectedFlightId: controlledSelectedFlightId,
  onChangeSelectedFlightId,
  onOpenEmdAudit,
  savedRecords = [],
}) => {
  // Local fallbacks if used standalone
  const [internalManifest, setInternalManifest] =
    useState<ManifestParseResult | null>(null);
  const [internalMeta, setInternalMeta] = useState<ManifestFileMeta | null>(
    null
  );
  const [internalSchedule, setInternalSchedule] =
    useState<FlightScheduleParseResult | null>(null);
  const [internalStatusDetails, setInternalStatusDetails] = useState<FlightStatusDetail[]>(
    controlledFlightStatusDetails
  );
  const [editingEquipmentFlight, setEditingEquipmentFlight] =
    useState<ManifestFlight | null>(null);

  const flightStatusDetails = onUpsertFlightStatusDetail
    ? controlledFlightStatusDetails
    : internalStatusDetails.length > 0
    ? internalStatusDetails
    : controlledFlightStatusDetails;

  const handleSaveFlightEquipment = (updated: FlightStatusDetail) => {
    if (onUpsertFlightStatusDetail) {
      onUpsertFlightStatusDetail(updated);
    } else {
      const next = upsertFlightStatusDetail(flightStatusDetails, updated);
      saveStoredFlightStatusDetails(next);
      setInternalStatusDetails(next);
    }
  };

  const handleRemoveFlightEquipment = (id: string) => {
    if (onRemoveManualFlightStatusDetail) {
      onRemoveManualFlightStatusDetail(id);
    } else {
      const next = removeFlightStatusDetailById(flightStatusDetails, id);
      saveStoredFlightStatusDetails(next);
      setInternalStatusDetails(next);
    }
  };

  const parsedResult =
    controlledManifestData !== undefined
      ? controlledManifestData
      : internalManifest;
  const fileMeta =
    controlledFileMeta !== undefined ? controlledFileMeta : internalMeta;
  const scheduleData =
    controlledScheduleData !== undefined
      ? controlledScheduleData
      : internalSchedule;

  const setManifestState = (
    data: ManifestParseResult | null,
    meta: ManifestFileMeta | null
  ) => {
    if (onManifestLoaded) {
      onManifestLoaded(data, meta);
    } else {
      setInternalManifest(data);
      setInternalMeta(meta);
    }
  };

  const setScheduleState = (data: FlightScheduleParseResult | null) => {
    if (onScheduleLoaded) {
      onScheduleLoaded(data);
    } else {
      setInternalSchedule(data);
    }
  };

  const { language, locale, pick } = useLanguage();
  const [internalSubPage, setInternalSubPage] =
    useState<ManifestPageTab>("OVERVIEW");
  const [internalSelectedFlightId, setInternalSelectedFlightId] =
    useState<string>("");

  const activeSubPage = controlledActiveSubPage ?? internalSubPage;
  const [renderedSubPage, setRenderedSubPage] =
    useState<ManifestPageTab>(activeSubPage);
  const selectedFlightId =
    controlledSelectedFlightId !== undefined
      ? controlledSelectedFlightId
      : internalSelectedFlightId;

  useEffect(() => {
    if (renderedSubPage === activeSubPage) return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setRenderedSubPage(activeSubPage);
      });
    });
    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [activeSubPage, renderedSubPage]);

  const isSubPageTransitioning = renderedSubPage !== activeSubPage;

  const setActiveSubPage = (
    nextSub: ManifestPageTab,
    options?: { flightId?: string; replace?: boolean }
  ) => {
    if (options?.flightId !== undefined) {
      setInternalSelectedFlightId(options.flightId);
    }
    setInternalSubPage(nextSub);
    onChangeSubPage?.(nextSub, options);
  };

  const setSelectedFlightId = (
    nextId: string,
    options?: { replace?: boolean }
  ) => {
    setInternalSelectedFlightId(nextId);
    onChangeSelectedFlightId?.(nextId, options);
  };
  const [preselectedPaxDates, setPreselectedPaxDates] = useState<
    string[] | null
  >(null);
  const [preselectedPaxFlightNumbers, setPreselectedPaxFlightNumbers] =
    useState<string[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [manifestImportState, setManifestImportState] =
    useState<ManifestImportLoadingState>(INITIAL_MANIFEST_LOADING_STATE);
  const manifestLoadRafRef = useRef<number | null>(null);
  const manifestLoadTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (manifestLoadRafRef.current !== null) {
        window.cancelAnimationFrame(manifestLoadRafRef.current);
      }
      if (manifestLoadTimerRef.current !== null) {
        window.clearTimeout(manifestLoadTimerRef.current);
      }
    };
  }, []);

  const [savedDbInfo, setSavedDbInfo] = useState<{
    kind: "saved" | "loaded" | "deleted";
    detail: string;
  } | null>(null);
  const [quickSavedDays, setQuickSavedDays] = useState<
    StoredManifestDaySummary[]
  >([]);
  const [selectedBackupDates, setSelectedBackupDates] = useState<string[]>([]);
  const [confirmDeleteDayKey, setConfirmDeleteDayKey] = useState<string | null>(
    null
  );
  const [confirmClearAllBackups, setConfirmClearAllBackups] =
    useState<boolean>(false);

  const savedDbStatus = savedDbInfo
    ? savedDbInfo.kind === "saved"
      ? pick(
          `Sauvegardé en base locale (${savedDbInfo.detail})`,
          `Saved to local database (${savedDbInfo.detail})`
        )
      : savedDbInfo.kind === "deleted"
      ? pick(
          `Sauvegarde supprimée (${savedDbInfo.detail})`,
          `Backup deleted (${savedDbInfo.detail})`
        )
      : pick(
          `Chargé depuis la base locale (${savedDbInfo.detail})`,
          `Loaded from local database (${savedDbInfo.detail})`
        )
    : null;
  const [modalConfig, setModalConfig] = useState<{
    isOpen: boolean;
    scope: "SINGLE" | "ALL";
    flight: ManifestFlight | null;
  }>({ isOpen: false, scope: "ALL", flight: null });
  const hasLoadedManifestEmdRef = useRef<boolean>(false);
  const hasLoadedManifestBagRef = useRef<boolean>(false);

  const needsManifestEmdData =
    activeSubPage === "FLIGHT_DETAIL" ||
    activeSubPage === "ALL_PASSENGERS" ||
    activeSubPage === "AUDIT" ||
    renderedSubPage === "FLIGHT_DETAIL" ||
    renderedSubPage === "ALL_PASSENGERS" ||
    renderedSubPage === "AUDIT" ||
    modalConfig.isOpen;
  const needsManifestBagData = modalConfig.isOpen;

  const [rawEmdDetailsMap, setRawEmdDetailsMap] = useState<
    Record<string, EmdDocumentDetail>
  >({});

  useEffect(() => {
    if (!needsManifestEmdData || hasLoadedManifestEmdRef.current) return;
    hasLoadedManifestEmdRef.current = true;
    const loaded = loadStoredEmdDetails();
    if (Object.keys(loaded).length > 0) {
      setRawEmdDetailsMap(loaded);
    }
  }, [needsManifestEmdData]);

  const { enrichedMap: emdDetailsMap } = useTktDocumentsEmdMap(
    rawEmdDetailsMap,
    needsManifestEmdData && parsedResult
      ? parsedResult.flights
      : EMPTY_MANIFEST_FLIGHTS
  );

  const [bagDetailsMap, setBagDetailsMap] = useState<
    Record<string, PnrBagCheckinRecord>
  >({});

  useEffect(() => {
    if (!needsManifestBagData || hasLoadedManifestBagRef.current) return;
    hasLoadedManifestBagRef.current = true;
    const loaded = loadStoredBagDetails();
    if (Object.keys(loaded).length > 0) {
      setBagDetailsMap(loaded);
    }
  }, [needsManifestBagData]);

  const [backupDateSearch, setBackupDateSearch] = useState<string>("");

  useEffect(() => {
    const syncBags = () => {
      if (hasLoadedManifestBagRef.current) {
        setBagDetailsMap(loadStoredBagDetails());
      }
    };
    const syncEmds = () => {
      if (hasLoadedManifestEmdRef.current) {
        setRawEmdDetailsMap(loadStoredEmdDetails());
      }
    };
    window.addEventListener("kp-bag-details-updated", syncBags);
    window.addEventListener("kp-emd-details-updated", syncEmds);
    return () => {
      window.removeEventListener("kp-bag-details-updated", syncBags);
      window.removeEventListener("kp-emd-details-updated", syncEmds);
    };
  }, []);

  const filteredQuickSavedDays = useMemo(() => {
    const q = backupDateSearch.trim().toUpperCase();
    if (!q) return quickSavedDays;
    return quickSavedDays.filter((d) => d.dateKey.toUpperCase().includes(q));
  }, [quickSavedDays, backupDateSearch]);

  // Multi-criteria filters & date grouping for the Overview flights table
  const [overviewDateFilter, setOverviewDateFilter] = useState<string>("ALL");
  const [overviewFlightNumFilter, setOverviewFlightNumFilter] =
    useState<string>("ALL");
  const [overviewOriginFilter, setOverviewOriginFilter] =
    useState<string>("ALL");
  const [overviewDestFilter, setOverviewDestFilter] = useState<string>("ALL");
  const [overviewAircraftFilter, setOverviewAircraftFilter] =
    useState<string>("ALL");
  const [overviewRegistrationFilter, setOverviewRegistrationFilter] =
    useState<string>("ALL");
  const [overviewAuditFilter, setOverviewAuditFilter] = useState<string>("ALL");
  const [overviewConnDirectionFilter, setOverviewConnDirectionFilter] =
    useState<AirlineConnectionDirectionFilter>("ALL");
  const [overviewConnAirlineFilter, setOverviewConnAirlineFilter] =
    useState<string>("ALL");
  const [overviewSearchTerm, setOverviewSearchTerm] = useState<string>("");
  const [collapsedDateGroups, setCollapsedDateGroups] = useState<
    Record<string, boolean>
  >({});

  const resetOverviewFilters = () => {
    setOverviewDateFilter("ALL");
    setOverviewFlightNumFilter("ALL");
    setOverviewOriginFilter("ALL");
    setOverviewDestFilter("ALL");
    setOverviewAircraftFilter("ALL");
    setOverviewRegistrationFilter("ALL");
    setOverviewAuditFilter("ALL");
    setOverviewConnDirectionFilter("ALL");
    setOverviewConnAirlineFilter("ALL");
    setOverviewSearchTerm("");
  };

  const refreshQuickDays = useCallback(() => {
    void listSavedManifestDays()
      .then((days) => setQuickSavedDays(days))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshQuickDays();
  }, [refreshQuickDays]);

  useEffect(() => {
    if (requestedFlightId && parsedResult) {
      const match = parsedResult.flights.find((f) => f.id === requestedFlightId);
      if (match) {
        setActiveSubPage("FLIGHT_DETAIL", { flightId: match.id, replace: true });
      }
      onRequestedFlightConsumed?.();
    }
  }, [requestedFlightId, parsedResult, onRequestedFlightConsumed]);

  const persistManifestToBrowserDb = (
    data: ManifestParseResult,
    sourceName: string,
    metaForSync?: ManifestFileMeta
  ) => {
    void saveManifestToDb(data, sourceName)
      .then(async (dates) => {
        if (dates.length > 0) {
          setSavedDbInfo({ kind: "saved", detail: dates.join(", ") });
          if (metaForSync) {
            const combined = await loadCombinedManifestForDates(dates);
            if (combined && combined.data.flights.length >= data.flights.length) {
              setManifestState(combined.data, {
                ...metaForSync,
                linesCount: combined.data.totalFlights,
              });
            }
          }
        }
        refreshQuickDays();
        onSavedToDb?.();
      })
      .catch(() => {
        // Ignore IndexedDB errors if private mode blocks storage
      });
  };

  const handleOpenSavedDay = async (dateKey: string) => {
    try {
      const rec = await getSavedManifestDay(dateKey);
      if (!rec) return;
      const meta: ManifestFileMeta = {
        name: `${rec.sourceFileName} (Archive ${rec.dateKey})`,
        size: 0,
        uploadedAt: new Date(rec.savedAt).toLocaleString(locale),
        linesCount: rec.data.totalFlights,
      };
      setManifestState(rec.data, meta);
      setActiveSubPage("OVERVIEW", {
        flightId: rec.data.flights[0]?.id || "",
        replace: true,
      });
      setSavedDbInfo({ kind: "loaded", detail: rec.dateKey });
      setLoadError(null);
      resetOverviewFilters();
      setCollapsedDateGroups({});
    } catch {
      setLoadError(
        pick(
          "Erreur lors du chargement de la journée archivée.",
          "Error loading archived day."
        )
      );
    }
  };

  const handleLoadBackupDates = async (dates: string[] | "ALL") => {
    try {
      const combined = await loadCombinedManifestForDates(dates);
      if (!combined) {
        setLoadError(
          pick(
            "Aucune donnée trouvée pour les dates sélectionnées.",
            "No data found for the selected dates."
          )
        );
        return;
      }
      const meta: ManifestFileMeta = {
        name:
          dates === "ALL"
            ? pick(
                `Toutes les sauvegardes (${combined.loadedDates.length} jours)`,
                `All saved backups (${combined.loadedDates.length} days)`
              )
            : combined.sourceLabel,
        size: 0,
        uploadedAt: new Date(combined.latestSavedAt).toLocaleString(locale),
        linesCount: combined.data.totalFlights,
      };
      setManifestState(combined.data, meta);
      setActiveSubPage("OVERVIEW", {
        flightId: combined.data.flights[0]?.id || "",
        replace: true,
      });
      setSavedDbInfo({
        kind: "loaded",
        detail:
          dates === "ALL"
            ? pick(
                `Toutes les dates (${combined.loadedDates.length})`,
                `All dates (${combined.loadedDates.length})`
              )
            : combined.loadedDates.join(", "),
      });
      setLoadError(null);
      resetOverviewFilters();
      setCollapsedDateGroups({});
    } catch {
      setLoadError(
        pick(
          "Erreur lors du chargement des journées sélectionnées.",
          "Error loading selected archived dates."
        )
      );
    }
  };

  const toggleBackupDateSelection = (dateKey: string) => {
    setSelectedBackupDates((prev) =>
      prev.includes(dateKey)
        ? prev.filter((d) => d !== dateKey)
        : [...prev, dateKey]
    );
  };

  const handleDeleteSavedDay = async (dateKey: string) => {
    try {
      await deleteManifestDayFromDb(dateKey);
      setConfirmDeleteDayKey(null);
      setSelectedBackupDates((prev) => prev.filter((d) => d !== dateKey));
      refreshQuickDays();
      onSavedToDb?.();
      setSavedDbInfo({ kind: "deleted", detail: dateKey });
    } catch {
      setLoadError(
        pick(
          `Impossible de supprimer la sauvegarde du ${dateKey}.`,
          `Failed to delete backup for ${dateKey}.`
        )
      );
    }
  };

  const handleClearAllSavedDays = async () => {
    try {
      await clearAllManifestsFromDb();
      setConfirmClearAllBackups(false);
      setSelectedBackupDates([]);
      refreshQuickDays();
      onSavedToDb?.();
      setSavedDbInfo({
        kind: "deleted",
        detail: pick("Base locale vidée", "Local DB cleared"),
      });
    } catch {
      setLoadError(
        pick(
          "Impossible de vider la base locale.",
          "Failed to clear local database."
        )
      );
    }
  };

  const processManifestContent = (
    content: string,
    name: string,
    size: number
  ) => {
    const result = parseManifestFile(content);
    if (result.flights.length === 0) {
      setLoadError(
        pick(
          "Aucun vol DCS valide détecté dans ce fichier. Vérifiez qu'il s'agit bien d'un manifeste de vols (ex. G*L...).",
          "No valid DCS flights detected in this file. Please ensure it is a flight manifest (e.g. G*L...)."
        )
      );
      return;
    }
    const meta: ManifestFileMeta = {
      name,
      size,
      uploadedAt: new Date().toLocaleTimeString(locale),
      linesCount: content.split(/\r?\n/).length,
    };
    setManifestState(result, meta);
    setActiveSubPage("OVERVIEW", {
      flightId: result.flights[0]?.id || "",
      replace: true,
    });
    setLoadError(null);
    resetOverviewFilters();
    setCollapsedDateGroups({});
    persistManifestToBrowserDb(result, name);
  };

  const processManifestFiles = async (files: File[], append: boolean) => {
    if (files.length === 0 || manifestImportState.isLoading) return;

    if (manifestLoadRafRef.current !== null) {
      window.cancelAnimationFrame(manifestLoadRafRef.current);
      manifestLoadRafRef.current = null;
    }
    if (manifestLoadTimerRef.current !== null) {
      window.clearTimeout(manifestLoadTimerRef.current);
      manifestLoadTimerRef.current = null;
    }

    const totalSize = files.reduce((sum, f) => sum + f.size, 0);
    const fileNames = files.map((f) => f.name).join(" + ");
    const startedAt = performance.now();

    setLoadError(null);
    setManifestImportState({
      isLoading: true,
      fileNames,
      filesCount: files.length,
      totalSizeBytes: totalSize,
      progress: 4,
      stageIndex: 0,
    });

    const animateProgress = (now: number) => {
      if (!isMountedRef.current) return;
      const elapsed = now - startedAt;
      const ratio = Math.min(1, elapsed / MANIFEST_LOAD_SIMULATION_MS);
      const eased = 1 - Math.pow(1 - ratio, 2.2);
      const progress = Math.min(100, Math.max(4, Math.round(eased * 100)));
      const stageIndex: 0 | 1 | 2 | 3 =
        progress >= 85 ? 3 : progress >= 55 ? 2 : progress >= 25 ? 1 : 0;

      setManifestImportState((prev) =>
        prev.isLoading ? { ...prev, progress, stageIndex } : prev
      );

      if (ratio < 1) {
        manifestLoadRafRef.current = window.requestAnimationFrame(animateProgress);
      } else {
        manifestLoadRafRef.current = null;
      }
    };

    manifestLoadRafRef.current = window.requestAnimationFrame(animateProgress);

    try {
      const [contents] = await Promise.all([
        Promise.all(files.map((file) => file.text())),
        new Promise<void>((resolve) => {
          manifestLoadTimerRef.current = window.setTimeout(
            resolve,
            MANIFEST_LOAD_SIMULATION_MS
          );
        }),
      ]);

      if (!isMountedRef.current) return;

      if (manifestLoadRafRef.current !== null) {
        window.cancelAnimationFrame(manifestLoadRafRef.current);
        manifestLoadRafRef.current = null;
      }
      manifestLoadTimerRef.current = null;

      const merged = append
        ? mergeManifestResults(parsedResult, contents)
        : mergeManifestResults(null, contents);

      setManifestImportState(INITIAL_MANIFEST_LOADING_STATE);

      if (merged.flights.length === 0) {
        setLoadError(
          pick(
            "Aucun vol DCS valide détecté dans le(s) fichier(s) sélectionné(s).",
            "No valid DCS flights detected in the selected file(s)."
          )
        );
        return;
      }

      const newNames = files.map((f) => f.name).join(" + ");
      const mergedSize =
        (append && fileMeta ? fileMeta.size : 0) + totalSize;
      const totalLines =
        (append && fileMeta ? fileMeta.linesCount : 0) +
        contents.reduce((sum, c) => sum + c.split(/\r?\n/).length, 0);

      const mergedName =
        append && fileMeta ? `${fileMeta.name} + ${newNames}` : newNames;

      const meta: ManifestFileMeta = {
        name: mergedName,
        size: mergedSize,
        uploadedAt: new Date().toLocaleTimeString(locale),
        linesCount: totalLines,
      };

      setManifestState(merged, meta);
      if (!append || !selectedFlightId) {
        setActiveSubPage("OVERVIEW", {
          flightId: merged.flights[0]?.id || "",
          replace: true,
        });
      }
      setLoadError(null);
      persistManifestToBrowserDb(merged, mergedName, append ? undefined : meta);
    } catch {
      if (!isMountedRef.current) return;
      if (manifestLoadRafRef.current !== null) {
        window.cancelAnimationFrame(manifestLoadRafRef.current);
        manifestLoadRafRef.current = null;
      }
      if (manifestLoadTimerRef.current !== null) {
        window.clearTimeout(manifestLoadTimerRef.current);
        manifestLoadTimerRef.current = null;
      }
      setManifestImportState(INITIAL_MANIFEST_LOADING_STATE);
      setLoadError(
        pick(
          "Erreur lors de la lecture des fichiers manifeste.",
          "Error reading manifest file(s)."
        )
      );
    }
  };

  const handleFileUpload = (
    e: React.ChangeEvent<HTMLInputElement>,
    append = false
  ) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    void processManifestFiles(Array.from(fileList), append);
    e.target.value = "";
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const fileList = e.dataTransfer.files;
    if (!fileList || fileList.length === 0) return;
    void processManifestFiles(Array.from(fileList), false);
  };

  const handleReset = () => {
    setManifestState(null, null);
    setActiveSubPage("OVERVIEW", { flightId: "", replace: true });
    resetOverviewFilters();
    setCollapsedDateGroups({});
  };

  const activeFlight = useMemo(() => {
    if (!parsedResult || parsedResult.flights.length === 0) return null;
    return (
      parsedResult.flights.find((f) => f.id === selectedFlightId) ||
      parsedResult.flights[0]
    );
  }, [parsedResult, selectedFlightId]);

  // Metadata for Overview flights table filters
  const overviewFilterMeta = useMemo(() => {
    if (!parsedResult) {
      return {
        dates: [] as { date: string; sortOrder: number; count: number }[],
        flightNumbers: [] as { num: string; count: number }[],
        origins: [] as { code: string; count: number }[],
        destinations: [] as { code: string; count: number }[],
        aircrafts: [] as { code: string; count: number }[],
        registrations: [] as { reg: string; count: number }[],
        unassignedRegCount: 0,
        connections: summarizePassengerConnections([]),
      };
    }

    const dateMap = new Map<string, { sortOrder: number; count: number }>();
    const flightNumCounts: Record<string, number> = {};
    const originCounts: Record<string, number> = {};
    const destCounts: Record<string, number> = {};
    const aircraftCounts: Record<string, number> = {};
    const regCounts: Record<string, number> = {};
    let unassignedRegCount = 0;
    const connDirectionCounts = {
      FROM_OAL: 0,
      TO_OAL: 0,
      ANY_OAL: 0,
      ANY_IB: 0,
      ANY_OB: 0,
    };
    const connAirlineMap = new Map<
      string,
      {
        count: number;
        inCount: number;
        outCount: number;
        inOalCount: number;
        outOalCount: number;
        isKp: boolean;
      }
    >();

    for (const f of parsedResult.flights) {
      const normDate = normalizeDcsFlightDate(f.date);
      const sortOrder = getDcsFlightDateSortOrder(normDate, f.extractedYear);
      const dEntry = dateMap.get(normDate) || { sortOrder, count: 0 };
      dEntry.count += 1;
      dateMap.set(normDate, dEntry);

      const cleanNum = f.flightNumber.replace(/^0+/, "") || f.flightNumber;
      flightNumCounts[cleanNum] = (flightNumCounts[cleanNum] || 0) + 1;

      const flightOrigins = new Set<string>();
      if (f.origin) flightOrigins.add(f.origin.trim().toUpperCase());
      for (const p of f.passengers) {
        const ibOrig = (p.inboundFlight?.origin || "").trim().toUpperCase();
        if (ibOrig) flightOrigins.add(ibOrig);
      }
      for (const origCode of flightOrigins) {
        originCounts[origCode] = (originCounts[origCode] || 0) + 1;
      }

      const flightDests = new Set<string>();
      if (f.destinationCounts && f.destinationCounts.length > 0) {
        for (const d of f.destinationCounts) {
          if (d.code) flightDests.add(d.code.trim().toUpperCase());
        }
      } else if (f.primaryDestination) {
        flightDests.add(f.primaryDestination.trim().toUpperCase());
      }
      for (const p of f.passengers) {
        const obDest = (p.outboundFlight?.destination || "").trim().toUpperCase();
        if (obDest) flightDests.add(obDest);
      }
      for (const destCode of flightDests) {
        destCounts[destCode] = (destCounts[destCode] || 0) + 1;
      }

      const statusRes = resolveFlightStatusDetail(
        f.flightNumber,
        f.date,
        f.origin,
        flightStatusDetails
      );
      const acType = statusRes.detail?.aircraftType || f.aircraftType;
      if (acType) {
        aircraftCounts[acType] = (aircraftCounts[acType] || 0) + 1;
      }

      const reg = (statusRes.detail?.registration || "").trim().toUpperCase();
      if (reg) {
        regCounts[reg] = (regCounts[reg] || 0) + 1;
      } else {
        unassignedRegCount += 1;
      }

      const fConn = summarizePassengerConnections(f.passengers);
      if (fConn.directionCounts.FROM_OAL > 0) connDirectionCounts.FROM_OAL++;
      if (fConn.directionCounts.TO_OAL > 0) connDirectionCounts.TO_OAL++;
      if (fConn.directionCounts.ANY_OAL > 0) connDirectionCounts.ANY_OAL++;
      if (fConn.directionCounts.ANY_IB > 0) connDirectionCounts.ANY_IB++;
      if (fConn.directionCounts.ANY_OB > 0) connDirectionCounts.ANY_OB++;
      for (const a of fConn.airlines) {
        const cur = connAirlineMap.get(a.code) || {
          count: 0,
          inCount: 0,
          outCount: 0,
          inOalCount: 0,
          outOalCount: 0,
          isKp: a.isKp,
        };
        cur.count++;
        if (a.inCount > 0) cur.inCount++;
        if (a.outCount > 0) cur.outCount++;
        if (a.inOalCount > 0) cur.inOalCount++;
        if (a.outOalCount > 0) cur.outOalCount++;
        connAirlineMap.set(a.code, cur);
      }
    }

    const connAirlines: ConnectionAirlineSummaryItem[] = Array.from(
      connAirlineMap.entries()
    )
      .map(([code, stats]) => ({
        code,
        label: getAirlineDisplayName(code),
        ...stats,
      }))
      .sort((a, b) => {
        if (a.isKp !== b.isKp) return a.isKp ? 1 : -1;
        return b.count - a.count || a.code.localeCompare(b.code);
      });

    return {
      dates: Array.from(dateMap.entries())
        .map(([date, info]) => ({ date, ...info }))
        .sort((a, b) => b.sortOrder - a.sortOrder),
      flightNumbers: Object.entries(flightNumCounts)
        .sort((a, b) => (parseInt(a[0], 10) || 0) - (parseInt(b[0], 10) || 0))
        .map(([num, count]) => ({ num, count })),
      origins: Object.entries(originCounts)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([code, count]) => ({ code, count })),
      destinations: Object.entries(destCounts)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([code, count]) => ({ code, count })),
      aircrafts: Object.entries(aircraftCounts)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([code, count]) => ({ code, count })),
      registrations: Object.entries(regCounts)
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([reg, count]) => ({ reg, count })),
      unassignedRegCount,
      connections: {
        directionCounts: connDirectionCounts,
        airlines: connAirlines,
      },
    };
  }, [parsedResult, flightStatusDetails]);

  const filteredOverviewConnAirlines = useMemo(
    () =>
      getFilteredConnectionAirlineOptions(
        overviewFilterMeta.connections.airlines,
        overviewConnDirectionFilter,
        overviewConnAirlineFilter
      ),
    [
      overviewFilterMeta.connections.airlines,
      overviewConnDirectionFilter,
      overviewConnAirlineFilter,
    ]
  );

  const hasOverviewFilters =
    overviewDateFilter !== "ALL" ||
    overviewFlightNumFilter !== "ALL" ||
    overviewOriginFilter !== "ALL" ||
    overviewDestFilter !== "ALL" ||
    overviewAircraftFilter !== "ALL" ||
    overviewRegistrationFilter !== "ALL" ||
    overviewAuditFilter !== "ALL" ||
    overviewConnDirectionFilter !== "ALL" ||
    overviewConnAirlineFilter !== "ALL" ||
    overviewSearchTerm.trim() !== "";

  const filteredOverviewFlights = useMemo(() => {
    if (!parsedResult) return [];
    const q = overviewSearchTerm.toLowerCase().trim();

    return parsedResult.flights.filter((f) => {
      const normDate = normalizeDcsFlightDate(f.date);
      if (overviewDateFilter !== "ALL" && normDate !== overviewDateFilter) {
        return false;
      }

      const cleanNum = f.flightNumber.replace(/^0+/, "") || f.flightNumber;
      if (
        overviewFlightNumFilter !== "ALL" &&
        cleanNum !== overviewFlightNumFilter
      ) {
        return false;
      }

      if (overviewOriginFilter !== "ALL") {
        const hasOrigin =
          f.origin === overviewOriginFilter ||
          f.passengers.some(
            (p) =>
              (p.inboundFlight?.origin || "").trim().toUpperCase() ===
              overviewOriginFilter
          );
        if (!hasOrigin) return false;
      }

      if (overviewDestFilter !== "ALL") {
        const hasDest =
          (f.destinationCounts &&
            f.destinationCounts.some((d) => d.code === overviewDestFilter)) ||
          f.primaryDestination === overviewDestFilter ||
          f.passengers.some(
            (p) =>
              (p.outboundFlight?.destination || "").trim().toUpperCase() ===
              overviewDestFilter
          );
        if (!hasDest) return false;
      }

      const statusRes = resolveFlightStatusDetail(
        f.flightNumber,
        f.date,
        f.origin,
        flightStatusDetails
      );
      const acType = statusRes.detail?.aircraftType || f.aircraftType;
      const reg = (statusRes.detail?.registration || "").trim().toUpperCase();

      if (overviewAircraftFilter === "PURE_ECO" && !f.isPureEconomy) {
        return false;
      } else if (
        overviewAircraftFilter !== "ALL" &&
        overviewAircraftFilter !== "PURE_ECO" &&
        acType !== overviewAircraftFilter
      ) {
        return false;
      }

      if (overviewRegistrationFilter === "UNASSIGNED" && reg !== "") {
        return false;
      } else if (
        overviewRegistrationFilter !== "ALL" &&
        overviewRegistrationFilter !== "UNASSIGNED" &&
        reg !== overviewRegistrationFilter
      ) {
        return false;
      }

      if (
        overviewAuditFilter === "UNCOVERED" &&
        f.baggageUncoveredDeviationsCount === 0
      ) {
        return false;
      }
      if (
        overviewAuditFilter === "MISSING_WEIGHT" &&
        (f.baggageMissingWeightCount || 0) === 0
      ) {
        return false;
      }
      if (
        overviewAuditFilter === "COVERED" &&
        f.baggageCoveredDeviationsCount === 0
      ) {
        return false;
      }
      if (
        overviewAuditFilter === "CONFORME" &&
        (f.baggageUncoveredDeviationsCount > 0 ||
          f.baggageCoveredDeviationsCount > 0 ||
          (f.baggageMissingWeightCount || 0) > 0)
      ) {
        return false;
      }

      if (
        overviewConnDirectionFilter !== "ALL" ||
        overviewConnAirlineFilter !== "ALL"
      ) {
        const hasMatchingConn = f.passengers.some((p) =>
          matchesAirlineConnectionFilter(
            p,
            overviewConnDirectionFilter,
            overviewConnAirlineFilter
          )
        );
        if (!hasMatchingConn) return false;
      }

      if (!q) return true;
      const haystack = [
        f.airline,
        f.flightNumber,
        `${f.airline}${f.flightNumber}`,
        `${f.airline} ${f.flightNumber}`,
        normDate,
        f.origin,
        f.primaryDestination,
        ...(f.destinationCounts || []).map((d) => d.code),
        ...Array.from(
          new Set(
            f.passengers.flatMap((p) => [
              p.inboundFlight?.origin || "",
              p.inboundFlight ? `${p.inboundFlight.carrier}${p.inboundFlight.flightNumber}` : "",
              p.outboundFlight?.destination || "",
              p.outboundFlight ? `${p.outboundFlight.carrier}${p.outboundFlight.flightNumber}` : "",
            ])
          )
        ),
        acType,
        reg,
        f.departureTimeFormatted,
        f.gate || "",
        f.configRaw,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [
    parsedResult,
    flightStatusDetails,
    overviewDateFilter,
    overviewFlightNumFilter,
    overviewOriginFilter,
    overviewDestFilter,
    overviewAircraftFilter,
    overviewRegistrationFilter,
    overviewAuditFilter,
    overviewConnDirectionFilter,
    overviewConnAirlineFilter,
    overviewSearchTerm,
  ]);

  const filteredUniqueEmdsCount = useMemo(
    () => extractUniqueEmdsFromFlights(filteredOverviewFlights).length,
    [filteredOverviewFlights]
  );

  const fullPriorLegPaxKeysMap = useMemo(
    () =>
      parsedResult
        ? buildPriorFlightPaxKeysMap(parsedResult.flights)
        : new Map<string, Set<string>>(),
    [parsedResult]
  );

  // Split filtered flights by departure date, ordering most recent date first
  const overviewDateGroups = useMemo(() => {
    const groupsMap = new Map<
      string,
      {
        date: string;
        sortOrder: number;
        flights: ManifestFlight[];
        totalPax: number;
        totalC: number;
        totalY: number;
        totalBags: number;
        totalWeight: number;
        totalUncovered: number;
        transported: TransportedPassengerReport;
      }
    >();

    for (const f of filteredOverviewFlights) {
      const normDate = normalizeDcsFlightDate(f.date);
      const sortOrder = getDcsFlightDateSortOrder(normDate, f.extractedYear);
      const grp = groupsMap.get(normDate) || {
        date: normDate,
        sortOrder,
        flights: [],
        totalPax: 0,
        totalC: 0,
        totalY: 0,
        totalBags: 0,
        totalWeight: 0,
        totalUncovered: 0,
        transported: {
          totalPassengers: 0,
          rawPassengersCount: 0,
          deduplicatedCount: 0,
          economy: 0,
          business: 0,
          localPassengers: 0,
          localEconomy: 0,
          localBusiness: 0,
          male: 0,
          female: 0,
          child: 0,
          infant: 0,
          unknownGender: 0,
          webCheckin: 0,
        },
      };
      grp.flights.push(f);
      grp.totalPax += f.grandTotals.passengersCount;
      grp.totalC += f.businessTotals.passengersCount;
      grp.totalY += f.economyTotals.passengersCount;
      grp.totalBags += f.grandTotals.bagsCount;
      grp.totalWeight += f.grandTotals.totalWeight;
      grp.totalUncovered += f.baggageUncoveredDeviationsCount;
      groupsMap.set(normDate, grp);
    }

    const groups = Array.from(groupsMap.values()).sort(
      (a, b) => b.sortOrder - a.sortOrder
    );
    for (const grp of groups) {
      grp.transported = computeTransportedPassengerReport(
        grp.flights,
        fullPriorLegPaxKeysMap
      );
    }
    return groups;
  }, [filteredOverviewFlights, fullPriorLegPaxKeysMap]);

  const filteredOverviewTotals = useMemo(() => {
    const transported = computeTransportedPassengerReport(
      filteredOverviewFlights,
      fullPriorLegPaxKeysMap
    );
    let bags = 0;
    let weight = 0;
    let uncoveredDeviations = 0;
    let missingBagWeight = 0;
    let emd = 0;
    let ff = 0;
    let fqtv = 0;
    let noShow = 0;
    let noTicket = 0;

    for (const f of filteredOverviewFlights) {
      bags += f.grandTotals.bagsCount;
      weight += f.grandTotals.totalWeight;
      uncoveredDeviations += f.baggageUncoveredDeviationsCount;
      missingBagWeight += f.baggageMissingWeightCount || 0;
      emd += f.emdCount;
      ff += f.ffCount;
      fqtv += f.fqtvCount;
      for (const pax of f.passengers) {
        if (isPassengerNoShow(pax)) {
          noShow += 1;
        }
        if (isPassengerNoTicket(pax)) {
          noTicket += 1;
        }
      }
    }

    return {
      pax: filteredOverviewFlights.reduce(
        (s, f) => s + f.grandTotals.passengersCount,
        0
      ),
      bags,
      weight,
      uncoveredDeviations,
      missingBagWeight,
      emd: filteredUniqueEmdsCount,
      ff,
      fqtv,
      loyaltyTotal: ff + fqtv,
      noShow,
      noTicket,
      transported,
    };
  }, [filteredOverviewFlights, filteredUniqueEmdsCount, fullPriorLegPaxKeysMap]);

  // Automatic comparison with Programme des Vols whenever both are present
  const reconciliationSummary = useMemo(() => {
    if (!parsedResult || (!scheduleData && storedScheduleSegments.length === 0)) {
      return null;
    }
    return reconcileManifestWithSchedule(
      scheduleData,
      parsedResult,
      storedScheduleSegments
    );
  }, [parsedResult, scheduleData, storedScheduleSegments]);

  const openFlightDetail = (flightId: string) => {
    setActiveSubPage("FLIGHT_DETAIL", { flightId });
  };

  const getSubPageLabel = (sub: ManifestPageTab): string => {
    switch (sub) {
      case "FLIGHT_DETAIL":
        return pick("Par Vol", "By Flight");
      case "ALL_PASSENGERS":
        return pick("Passagers", "Passengers");
      case "AUDIT":
        return pick("Écarts & Audit", "Audit");
      case "RECONCILIATION":
        return pick("Rapprochement", "Reconciliation");
      case "CONNECTION_MATRIX":
        return pick("Matrice de Connection", "Connection Matrix");
      default:
        return pick("Vue d'ensemble", "Overview");
    }
  };

  const renderSubPageLoader = (sub: ManifestPageTab) => (
    <PageLoader
      variant="contained"
      label={pick(
        `Chargement de ${getSubPageLabel(sub)}...`,
        `Loading ${getSubPageLabel(sub)}...`
      )}
      sublabel={pick(
        "Préparation des données et tableaux",
        "Preparing data and tables"
      )}
    />
  );

  if (!parsedResult) {
    if (activeSubPage === "CONNECTION_MATRIX") {
      return (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ArrowRightLeft className="w-4 h-4 text-[#E89C1D]" />
              <span className="text-xs font-extrabold text-[#4C2812] dark:text-[#F7BA42]">
                {pick("Matrice de Connection", "Connection Matrix")}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveSubPage("OVERVIEW")}
              className="px-3 py-1.5 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {pick("Importer des Manifestes", "Import Manifests")}
            </button>
          </div>
          {isSubPageTransitioning ? (
            renderSubPageLoader("CONNECTION_MATRIX")
          ) : (
            <ErrorBoundary
              key="empty-connection-matrix"
              title={pick(
                "Erreur lors du chargement de la matrice",
                "Failed to load connection matrix"
              )}
              description={pick(
                "Une erreur est survenue lors de l'affichage. Vous pouvez réessayer ou revenir à la vue d'ensemble.",
                "An unexpected error occurred. You can retry or return to the overview."
              )}
              retryLabel={pick("Réessayer", "Retry")}
              resetLabel={pick("Retour à la vue d'ensemble", "Back to overview")}
              onReset={() => setActiveSubPage("OVERVIEW")}
            >
              <Suspense fallback={renderSubPageLoader("CONNECTION_MATRIX")}>
                <HubConnectionsModule
                  savedRecords={savedRecords}
                  activeManifest={null}
                  scheduleData={scheduleData ?? null}
                  storedScheduleSegments={storedScheduleSegments}
                  flightStatusDetails={flightStatusDetails}
                  onGoToManifestUpload={() => setActiveSubPage("OVERVIEW")}
                />
              </Suspense>
            </ErrorBoundary>
          )}
        </div>
      );
    }

    return (
      <div className="bg-white dark:bg-[#1F1209] rounded-2xl border border-[#E6D7C3] dark:border-[#4C2812] p-5 md:p-7">
        <div className="max-w-5xl mx-auto space-y-6">
          <div className="text-center space-y-1.5">
            <div className="inline-flex items-center justify-center w-11 h-11 rounded-xl bg-[#FDF4E3] dark:bg-[#2E1A0D] text-[#4C2812] dark:text-[#F7BA42] border border-[#E6D7C3] dark:border-[#5C351B] mb-1">
              <Layers className="w-5 h-5" />
            </div>
            <h3 className="text-xl font-bold text-[#321B0A] dark:text-[#FAF7F2] tracking-tight">
              {pick("Manifestes de Vols (DCS)", "Flight Manifests (DCS)")}
            </h3>
            <p className="text-xs text-[#6E472B] dark:text-[#DECAB1] max-w-lg mx-auto">
              {pick(
                "Importez un ou plusieurs fichiers manifestes (format G*L...).",
                "Import one or more DCS manifest files (format G*L...)."
              )}
            </p>
            {(savedRecords.length > 0 || scheduleData || storedScheduleSegments.length > 0) && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setActiveSubPage("CONNECTION_MATRIX")}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] hover:border-[#E89C1D] text-xs font-bold text-[#4C2812] dark:text-[#F7BA42] cursor-pointer transition"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5 text-[#E89C1D]" />
                  {pick("Ouvrir Matrice de Connection", "Open Connection Matrix")}
                </button>
              </div>
            )}
          </div>

          {scheduleData && (
            <div className="px-3.5 py-2 rounded-xl bg-[#FDF4E3] dark:bg-[#2E1A0D] border border-[#E89C1D]/50 text-xs text-[#321B0A] dark:text-[#FAF7F2] flex items-center justify-center gap-2">
              <span className="font-bold text-[#4C2812] dark:text-[#F7BA42]">
                {pick("Programme actif :", "Active schedule:")}
              </span>
              <span className="font-mono font-semibold">{scheduleData.date}</span>
              <span className="text-[#6E472B] dark:text-[#DECAB1]">
                ({scheduleData.kpOperatedSegmentsCount} {pick("tronçons KP", "KP legs")})
              </span>
            </div>
          )}

          {loadError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200 text-xs font-medium text-center">
              {loadError}
            </div>
          )}

          {manifestImportState.isLoading ? (
            <div className="border-2 border-[#E89C1D]/70 dark:border-[#E89C1D]/60 bg-[#FAF7F2] dark:bg-[#28170C] rounded-2xl p-8 flex flex-col items-center justify-center text-center space-y-4">
              <div className="relative flex items-center justify-center w-16 h-16 rounded-2xl bg-[#4C2812] dark:bg-[#E89C1D]/15 border border-[#E89C1D]/40 shadow-sm">
                <Loader2 className="w-9 h-9 text-[#F7BA42] dark:text-[#E89C1D] animate-spin" />
              </div>

              <div className="space-y-1 max-w-md">
                <p className="text-sm font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                  {manifestImportState.stageIndex === 0
                    ? pick(
                        "Lecture du fichier manifeste en cours...",
                        "Reading manifest file..."
                      )
                    : manifestImportState.stageIndex === 1
                    ? pick(
                        "Extraction des vols et passagers DCS...",
                        "Extracting DCS flights and passengers..."
                      )
                    : manifestImportState.stageIndex === 2
                    ? pick(
                        "Contrôle des bagages, franchises et EMD...",
                        "Auditing baggage, allowances and EMDs..."
                      )
                    : pick(
                        "Finalisation du manifeste...",
                        "Finalizing manifest..."
                      )}
                </p>
                <p className="text-xs font-mono text-[#6E472B] dark:text-[#DECAB1] truncate">
                  {manifestImportState.fileNames} ·{" "}
                  {formatManifestFileSize(manifestImportState.totalSizeBytes)}
                </p>
              </div>

              <div className="w-full max-w-md space-y-1.5">
                <div className="w-full h-2.5 rounded-full bg-white dark:bg-[#140B05] border border-[#E6D7C3] dark:border-[#4C2812] p-0.5 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#4C2812] via-[#8C5214] to-[#E89C1D] dark:from-[#8C5214] dark:via-[#E89C1D] dark:to-[#F7BA42] transition-all duration-100 ease-out"
                    style={{ width: `${manifestImportState.progress}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono font-bold text-[#8C5214] dark:text-[#F7BA42]">
                  <span>
                    {manifestImportState.filesCount}{" "}
                    {pick(
                      manifestImportState.filesCount > 1 ? "fichiers" : "fichier",
                      manifestImportState.filesCount > 1 ? "files" : "file"
                    )}
                  </span>
                  <span>{manifestImportState.progress}%</span>
                </div>
              </div>
            </div>
          ) : (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={handleDrop}
              className="border-2 border-dashed border-[#D8C3A5] dark:border-[#5C351B] hover:border-[#4C2812] dark:hover:border-[#E89C1D] bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#FDF4E3]/70 dark:hover:bg-[#351F11] rounded-2xl p-8 transition-colors flex flex-col items-center justify-center cursor-pointer relative text-center"
            >
              <input
                type="file"
                multiple
                accept=".txt,.pnl,.pgl,.prl,.csv,.dat,.log"
                onChange={(e) => handleFileUpload(e, false)}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />
              <Upload className="w-9 h-9 text-[#4C2812] dark:text-[#F7BA42] mb-2.5" />
              <p className="text-[#321B0A] dark:text-[#FAF7F2] font-semibold text-sm">
                {pick(
                  "Glissez-déposez vos fichiers manifestes (.txt) ou cliquez",
                  "Drag and drop manifest files (.txt) or click"
                )}
              </p>
              <p className="text-xs text-[#6E472B] dark:text-[#DECAB1] mt-1">
                {pick(
                  "Multi-fichiers pris en charge (.txt, .pnl, .pgl, .prl, .csv)",
                  "Multi-file supported (.txt, .pnl, .pgl, .prl, .csv)"
                )}
              </p>
            </div>
          )}

          {quickSavedDays.length > 0 && (
            <div className="pt-4 border-t border-[#E6D7C3] dark:border-[#4C2812] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                  <Database className="w-4 h-4 text-[#4C2812] dark:text-[#F7BA42]" />
                  <span>
                    {pick(
                      `Sauvegardes locales disponibles (${quickSavedDays.length} journée${quickSavedDays.length > 1 ? "s" : ""})`,
                      `Available local backups (${quickSavedDays.length} day${quickSavedDays.length > 1 ? "s" : ""})`
                    )}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1">
                    <input
                      type="date"
                      value={
                        /^\d{2}[A-Z]{3}$/.test(backupDateSearch.trim().toUpperCase())
                          ? formatDcsDateToIso(backupDateSearch.trim().toUpperCase())
                          : ""
                      }
                      onChange={(e) => {
                        const dcs = formatIsoDateToDcs(e.target.value);
                        if (dcs) setBackupDateSearch(dcs);
                      }}
                      className="px-2 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[11px] font-semibold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D] tabular-nums"
                      title={pick("Rechercher une date", "Search a date")}
                    />
                    <div className="relative">
                      <Search className="w-3 h-3 text-[#8C5214] dark:text-[#F7BA42] absolute left-2 top-2" />
                      <input
                        type="text"
                        value={backupDateSearch}
                        onChange={(e) => setBackupDateSearch(e.target.value.toUpperCase())}
                        placeholder={pick("Date (01DEC)", "Date (01DEC)")}
                        className="w-28 pl-6 pr-2 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[11px] font-mono font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                      />
                    </div>
                    {backupDateSearch && (
                      <button
                        type="button"
                        onClick={() => setBackupDateSearch("")}
                        className="text-[11px] font-bold text-rose-700 dark:text-rose-400 hover:underline px-1 cursor-pointer"
                      >
                        ✕
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleLoadBackupDates("ALL")}
                    className="px-2.5 py-1 rounded-lg bg-[#4C2812] dark:bg-[#E89C1D] hover:bg-[#321B0A] dark:hover:bg-[#F7BA42] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    {pick(
                      `Afficher toutes (${quickSavedDays.length})`,
                      `Show all (${quickSavedDays.length})`
                    )}
                  </button>

                  {selectedBackupDates.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleLoadBackupDates(selectedBackupDates)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      {pick(
                        `Afficher sélection (${selectedBackupDates.length})`,
                        `Load selected (${selectedBackupDates.length})`
                      )}
                    </button>
                  )}

                  {!confirmClearAllBackups ? (
                    <button
                      type="button"
                      onClick={() => setConfirmClearAllBackups(true)}
                      className="px-2 py-1 rounded-lg border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {pick("Tout supprimer", "Delete all")}
                    </button>
                  ) : (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleClearAllSavedDays()}
                        className="px-2 py-1 rounded-lg bg-rose-700 text-white text-xs font-bold cursor-pointer"
                      >
                        {pick("Confirmer", "Confirm")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearAllBackups(false)}
                        className="px-2 py-1 rounded-lg bg-[#F3E9D8] dark:bg-[#3A2212] text-[#4C2812] dark:text-[#FAF7F2] text-xs font-semibold cursor-pointer"
                      >
                        {pick("Annuler", "Cancel")}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 max-h-[118px] overflow-y-auto pr-1">
                {filteredQuickSavedDays.map((day) => {
                  const isChecked = selectedBackupDates.includes(day.dateKey);
                  const isConfirming = confirmDeleteDayKey === day.dateKey;
                  return (
                    <div
                      key={day.dateKey}
                      className={`p-2 rounded-xl border transition ${
                        isChecked
                          ? "bg-[#FDF4E3] dark:bg-[#2E1A0D] border-[#E89C1D]"
                          : "border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggleBackupDateSelection(day.dateKey)}
                          className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
                          title={pick("Sélectionner pour affichage multi-dates", "Select for multi-date display")}
                        >
                          {isChecked ? (
                            <CheckSquare className="w-3.5 h-3.5 text-[#E89C1D]" />
                          ) : (
                            <Square className="w-3.5 h-3.5 text-[#8C5214] dark:text-[#DECAB1]" />
                          )}
                          <span>{day.dateKey}</span>
                        </button>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleOpenSavedDay(day.dateKey)}
                            className="px-1.5 py-0.5 rounded-md bg-[#4C2812] dark:bg-[#5C3016] hover:bg-[#321B0A] dark:hover:bg-[#6E3B1D] text-[#F7BA42] text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <FolderOpen className="w-2.5 h-2.5" />
                            {pick("Ouvrir", "Open")}
                          </button>
                          {!isConfirming ? (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteDayKey(day.dateKey)}
                              className="p-0.5 rounded-md border border-[#E6D7C3] dark:border-[#5C351B] hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[#8C5214] dark:text-[#DECAB1] hover:text-rose-700 dark:hover:text-rose-400 cursor-pointer"
                              title={pick(`Supprimer la sauvegarde du ${day.dateKey}`, `Delete backup for ${day.dateKey}`)}
                            >
                              <Trash2 className="w-2.5 h-2.5" />
                            </button>
                          ) : (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => void handleDeleteSavedDay(day.dateKey)}
                                className="p-0.5 rounded bg-rose-700 text-white cursor-pointer"
                                title={pick("Confirmer", "Confirm")}
                              >
                                <Check className="w-2.5 h-2.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteDayKey(null)}
                                className="p-0.5 rounded bg-[#F3E9D8] dark:bg-[#3A2212] text-[#4C2812] dark:text-[#FAF7F2] cursor-pointer"
                                title={pick("Annuler", "Cancel")}
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="text-[10px] font-mono text-[#6E472B] dark:text-[#DECAB1] mt-1 tabular-nums truncate">
                        {day.totalPassengers} pax · {day.totalWeight.toLocaleString(locale)} kg
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {manifestImportState.isLoading && (
        <div className="fixed inset-0 z-50 bg-[#1F1209]/60 backdrop-blur-[2px] flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#1F1209] border-2 border-[#E89C1D] rounded-2xl p-7 shadow-2xl flex flex-col items-center text-center space-y-4">
            <div className="flex items-center justify-center w-16 h-16 rounded-2xl bg-[#4C2812] dark:bg-[#E89C1D]/15 border border-[#E89C1D]/40 shadow-sm">
              <Loader2 className="w-9 h-9 text-[#F7BA42] dark:text-[#E89C1D] animate-spin" />
            </div>

            <div className="space-y-1 w-full">
              <p className="text-sm font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                {manifestImportState.stageIndex === 0
                  ? pick(
                      "Lecture du fichier manifeste en cours...",
                      "Reading manifest file..."
                    )
                  : manifestImportState.stageIndex === 1
                  ? pick(
                      "Extraction des vols et passagers DCS...",
                      "Extracting DCS flights and passengers..."
                    )
                  : manifestImportState.stageIndex === 2
                  ? pick(
                      "Contrôle des bagages, franchises et EMD...",
                      "Auditing baggage, allowances and EMDs..."
                    )
                  : pick(
                      "Finalisation du manifeste...",
                      "Finalizing manifest..."
                    )}
              </p>
              <p className="text-xs font-mono text-[#6E472B] dark:text-[#DECAB1] truncate">
                {manifestImportState.fileNames} ·{" "}
                {formatManifestFileSize(manifestImportState.totalSizeBytes)}
              </p>
            </div>

            <div className="w-full space-y-1.5">
              <div className="w-full h-2.5 rounded-full bg-[#FAF7F2] dark:bg-[#140B05] border border-[#E6D7C3] dark:border-[#4C2812] p-0.5 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#4C2812] via-[#8C5214] to-[#E89C1D] dark:from-[#8C5214] dark:via-[#E89C1D] dark:to-[#F7BA42] transition-all duration-100 ease-out"
                  style={{ width: `${manifestImportState.progress}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] font-mono font-bold text-[#8C5214] dark:text-[#F7BA42]">
                <span>
                  {manifestImportState.filesCount}{" "}
                  {pick(
                    manifestImportState.filesCount > 1 ? "fichiers" : "fichier",
                    manifestImportState.filesCount > 1 ? "files" : "file"
                  )}
                </span>
                <span>{manifestImportState.progress}%</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {loadError && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200 text-xs font-medium flex items-center justify-between gap-2">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => setLoadError(null)}
            className="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-900/50 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Collapsible Saved Dates Selector with Enhanced Manifest, Add Files, Reset */}
      <CollapsiblePanel
        title={pick(
          `Sauvegardes par Dates (${quickSavedDays.length} j)`,
          `Saved Dates (${quickSavedDays.length} d)`
        )}
        subtitle={
          selectedBackupDates.length > 0
            ? selectedBackupDates.join(", ")
            : savedDbStatus ||
              (parsedResult?.manifestDate
                ? pick(
                    `Date affichée : ${parsedResult.manifestDate}`,
                    `Displayed date: ${parsedResult.manifestDate}`
                  )
                : pick(
                    "Afficher toutes les dates, 1 date ou une sélection",
                    "Load all dates, 1 date, or a selection"
                  ))
        }
        icon={<Database className="w-4 h-4 text-[#4C2812] dark:text-[#F7BA42]" />}
        defaultOpen={false}
        rightContent={
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                setModalConfig({
                  isOpen: true,
                  scope: "ALL",
                  flight: activeFlight,
                })
              }
              className="px-2.5 py-1 rounded-lg bg-[#4C2812] dark:bg-[#5C3016] hover:bg-[#321B0A] dark:hover:bg-[#6E3B1D] text-[#F7BA42] border border-transparent dark:border-[#E89C1D]/45 text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileText className="w-3.5 h-3.5 text-[#E89C1D]" />
              <span>Enhanced Manifest</span>
            </button>

            <label className="px-2.5 py-1 rounded-lg border border-[#E89C1D]/50 bg-[#FDF4E3] dark:bg-[#2E1A0D] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] text-[#4C2812] dark:text-[#F7BA42] text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0">
              <Plus className="w-3.5 h-3.5 text-[#8C5214] dark:text-[#E89C1D]" />
              <span>{pick("Ajouter fichier(s)", "Add file(s)")}</span>
              <input
                type="file"
                multiple
                accept=".txt,.pnl,.pgl,.prl,.csv,.dat,.log"
                onChange={(e) => handleFileUpload(e, true)}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={handleReset}
              className="px-2.5 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] hover:bg-[#FAF7F2] dark:hover:bg-[#351F11] text-[#6E472B] dark:text-[#DECAB1] text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{pick("Réinitialiser", "Reset")}</span>
            </button>
          </div>
        }
      >
        {quickSavedDays.length === 0 ? (
          <p className="text-xs text-[#6E472B] dark:text-[#DECAB1]">
            {pick(
              "Aucune date sauvegardée en base locale.",
              "No saved dates in local database."
            )}
          </p>
        ) : (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E6D7C3]/70 dark:border-[#4C2812]/70">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1">
                  <input
                    type="date"
                    value={
                      /^\d{2}[A-Z]{3}$/.test(backupDateSearch.trim().toUpperCase())
                        ? formatDcsDateToIso(backupDateSearch.trim().toUpperCase())
                        : ""
                    }
                    onChange={(e) => {
                      const dcs = formatIsoDateToDcs(e.target.value);
                      if (dcs) setBackupDateSearch(dcs);
                    }}
                    className="px-2 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[11px] font-semibold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D] tabular-nums"
                    title={pick("Sélectionner une date", "Select a date")}
                  />
                  <div className="relative">
                    <Search className="w-3 h-3 text-[#8C5214] dark:text-[#F7BA42] absolute left-2 top-2" />
                    <input
                      type="text"
                      value={backupDateSearch}
                      onChange={(e) => setBackupDateSearch(e.target.value.toUpperCase())}
                      placeholder={pick("Date (ex: 01DEC)", "Date (e.g. 01DEC)")}
                      className="w-28 pl-6 pr-2 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[11px] font-mono font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                    />
                  </div>
                  {backupDateSearch && (
                    <button
                      type="button"
                      onClick={() => setBackupDateSearch("")}
                      className="text-[11px] font-bold text-rose-700 dark:text-rose-400 hover:underline px-1 cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleLoadBackupDates("ALL")}
                  className="px-2.5 py-1 rounded-lg bg-[#4C2812] dark:bg-[#E89C1D] hover:bg-[#321B0A] dark:hover:bg-[#F7BA42] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Layers className="w-3.5 h-3.5" />
                  {pick(
                    `Toutes (${quickSavedDays.length})`,
                    `All (${quickSavedDays.length})`
                  )}
                </button>

                {selectedBackupDates.length > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleLoadBackupDates(selectedBackupDates)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      {pick(
                        `Afficher (${selectedBackupDates.length})`,
                        `Load (${selectedBackupDates.length})`
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedBackupDates([])}
                      className="px-2 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A] text-xs font-semibold cursor-pointer"
                    >
                      {pick("Tout décocher", "Uncheck")}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedBackupDates(quickSavedDays.map((d) => d.dateKey))
                    }
                    className="px-2 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[#4C2812] dark:text-[#FAF7F2] text-xs font-semibold cursor-pointer"
                  >
                    {pick("Tout cocher", "Select all")}
                  </button>
                )}
              </div>

              {!confirmClearAllBackups ? (
                <button
                  type="button"
                  onClick={() => setConfirmClearAllBackups(true)}
                  className="px-2 py-1 rounded-lg border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {pick("Tout nettoyer", "Clear all")}
                </button>
              ) : (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleClearAllSavedDays()}
                    className="px-2 py-1 rounded-lg bg-rose-700 text-white text-xs font-bold cursor-pointer"
                  >
                    {pick("Confirmer", "Confirm")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearAllBackups(false)}
                    className="px-2 py-1 rounded-lg bg-[#F3E9D8] dark:bg-[#3A2212] text-[#4C2812] dark:text-[#FAF7F2] text-xs font-semibold cursor-pointer"
                  >
                    {pick("Annuler", "Cancel")}
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 max-h-[118px] overflow-y-auto pr-1">
              {filteredQuickSavedDays.map((day) => {
                const isChecked = selectedBackupDates.includes(day.dateKey);
                const isConfirming = confirmDeleteDayKey === day.dateKey;
                return (
                  <div
                    key={day.dateKey}
                    className={`p-2 rounded-xl border transition ${
                      isChecked
                        ? "bg-[#FDF4E3] dark:bg-[#2E1A0D] border-[#E89C1D]"
                        : "border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => toggleBackupDateSelection(day.dateKey)}
                        className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
                      >
                        {isChecked ? (
                          <CheckSquare className="w-3.5 h-3.5 text-[#E89C1D]" />
                        ) : (
                          <Square className="w-3.5 h-3.5 text-[#8C5214] dark:text-[#DECAB1]" />
                        )}
                        <span>{day.dateKey}</span>
                      </button>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleOpenSavedDay(day.dateKey)}
                          className="px-1.5 py-0.5 rounded-md bg-[#4C2812] dark:bg-[#5C3016] hover:bg-[#321B0A] dark:hover:bg-[#6E3B1D] text-[#F7BA42] text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <FolderOpen className="w-2.5 h-2.5" />
                          {pick("Afficher", "Show")}
                        </button>

                        {!isConfirming ? (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteDayKey(day.dateKey)}
                            className="p-0.5 rounded-md border border-[#E6D7C3] dark:border-[#5C351B] hover:bg-rose-50 dark:hover:bg-rose-950/40 text-[#8C5214] dark:text-[#DECAB1] hover:text-rose-700 dark:hover:text-rose-400 cursor-pointer"
                            title={pick(
                              `Supprimer la sauvegarde du ${day.dateKey}`,
                              `Delete backup for ${day.dateKey}`
                            )}
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                          </button>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleDeleteSavedDay(day.dateKey)}
                              className="p-0.5 rounded bg-rose-700 text-white cursor-pointer"
                              title={pick("Confirmer suppression", "Confirm delete")}
                            >
                              <Check className="w-2.5 h-2.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteDayKey(null)}
                              className="p-0.5 rounded bg-[#F3E9D8] dark:bg-[#3A2212] text-[#4C2812] dark:text-[#FAF7F2] cursor-pointer"
                              title={pick("Annuler", "Cancel")}
                            >
                              <X className="w-2.5 h-2.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="text-[10px] font-mono text-[#6E472B] dark:text-[#DECAB1] mt-1 tabular-nums truncate">
                      {day.totalPassengers} pax · {day.totalWeight.toLocaleString(locale)} kg
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </CollapsiblePanel>

      {/* Multi-Page Navigation Tabs (Clean Separation Instead of One Giant Page) */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-1.5 grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-1.5">
        <button
          type="button"
          onClick={() => setActiveSubPage("OVERVIEW")}
          className={`px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
            activeSubPage === "OVERVIEW"
              ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
              : "text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#FAF7F2] dark:hover:bg-[#28170C] hover:text-[#321B0A] dark:hover:text-[#FAF7F2]"
          }`}
        >
          {isSubPageTransitioning && activeSubPage === "OVERVIEW" ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
          ) : (
            <LayoutDashboard className="w-4 h-4 shrink-0" />
          )}
          <span>{pick("1. Vue d'ensemble", "1. Overview")}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubPage("FLIGHT_DETAIL")}
          className={`px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
            activeSubPage === "FLIGHT_DETAIL"
              ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
              : "text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#FAF7F2] dark:hover:bg-[#28170C] hover:text-[#321B0A] dark:hover:text-[#FAF7F2]"
          }`}
        >
          {isSubPageTransitioning && activeSubPage === "FLIGHT_DETAIL" ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
          ) : (
            <Plane className="w-4 h-4 shrink-0" />
          )}
          <span>{pick(`2. Par Vol (${parsedResult.totalFlights})`, `2. By Flight (${parsedResult.totalFlights})`)}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubPage("ALL_PASSENGERS")}
          className={`px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
            activeSubPage === "ALL_PASSENGERS"
              ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
              : "text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#FAF7F2] dark:hover:bg-[#28170C] hover:text-[#321B0A] dark:hover:text-[#FAF7F2]"
          }`}
        >
          {isSubPageTransitioning && activeSubPage === "ALL_PASSENGERS" ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
          ) : (
            <Users className="w-4 h-4 shrink-0" />
          )}
          <span>{pick(`3. Passagers (${parsedResult.totalPassengers})`, `3. Passengers (${parsedResult.totalPassengers})`)}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubPage("AUDIT")}
          className={`px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
            activeSubPage === "AUDIT"
              ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
              : "text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#FAF7F2] dark:hover:bg-[#28170C] hover:text-[#321B0A] dark:hover:text-[#FAF7F2]"
          }`}
        >
          {isSubPageTransitioning && activeSubPage === "AUDIT" ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
          ) : (
            <ShieldAlert className={`w-4 h-4 shrink-0 ${activeSubPage !== "AUDIT" && (parsedResult.totalUncoveredDeviations > 0 || (parsedResult.totalMissingBaggageWeightCount || 0) > 0) ? "text-rose-600 dark:text-rose-400" : ""}`} />
          )}
          <span>
            {pick("4. Écarts & Audit", "4. Audit")}
            {parsedResult.totalUncoveredDeviations + (parsedResult.totalMissingBaggageWeightCount || 0) > 0
              ? ` (${parsedResult.totalUncoveredDeviations + (parsedResult.totalMissingBaggageWeightCount || 0)})`
              : ""}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubPage("RECONCILIATION")}
          className={`px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
            activeSubPage === "RECONCILIATION"
              ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
              : "text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#FAF7F2] dark:hover:bg-[#28170C] hover:text-[#321B0A] dark:hover:text-[#FAF7F2]"
          }`}
        >
          {isSubPageTransitioning && activeSubPage === "RECONCILIATION" ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
          ) : (
            <GitCompareArrows className="w-4 h-4 shrink-0" />
          )}
          <span>
            {pick("5. Rapprochement", "5. Match")}
            {reconciliationSummary
              ? ` (${reconciliationSummary.matchedCount}/${reconciliationSummary.totalKpScheduled})`
              : ""}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSubPage("CONNECTION_MATRIX")}
          className={`px-3 py-2.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
            activeSubPage === "CONNECTION_MATRIX"
              ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
              : "text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#FAF7F2] dark:hover:bg-[#28170C] hover:text-[#321B0A] dark:hover:text-[#FAF7F2]"
          }`}
        >
          {isSubPageTransitioning && activeSubPage === "CONNECTION_MATRIX" ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
          ) : (
            <ArrowRightLeft className="w-4 h-4 shrink-0" />
          )}
          <span className="truncate">
            {pick("6. Matrice de Connection", "6. Connection Matrix")}
          </span>
        </button>
      </div>

      {/* Transition Spinner while yielding a paint frame before mounting heavy submenu */}
      {isSubPageTransitioning && renderSubPageLoader(activeSubPage)}

      {/* Sub-Page 1: Vue d'ensemble */}
      {!isSubPageTransitioning && renderedSubPage === "OVERVIEW" && (
        <div className="space-y-4">
          {/* Collapsible Multi-Criteria Flight Filters Toolbar */}
          <CollapsiblePanel
            title={pick("Filtres des Vols", "Flight Filters")}
            subtitle={`${filteredOverviewFlights.length} / ${parsedResult.totalFlights}`}
            icon={<Search className="w-4 h-4 text-[#4C2812] dark:text-[#F7BA42]" />}
            defaultOpen={true}
          >
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-3.5 h-3.5 text-[#8C5214] dark:text-[#F7BA42] absolute left-3 top-2" />
                  <input
                    type="text"
                    value={overviewSearchTerm}
                    onChange={(e) => setOverviewSearchTerm(e.target.value)}
                    placeholder={pick("Vol, date, origine, immat...", "Flight, date, origin, reg...")}
                    className="w-full pl-8 pr-3 py-1.5 bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] rounded-lg text-xs font-medium text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                  />
                </div>

                {hasOverviewFilters && (
                  <button
                    type="button"
                    onClick={resetOverviewFilters}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/70 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                  >
                    <RotateCcw className="w-3 h-3" />
                    {pick("Réinitialiser", "Reset")}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-2">
                <FilterOptionField
                  value={overviewDateFilter}
                  onChange={setOverviewDateFilter}
                  allValue="ALL"
                  allLabel={pick(`Toutes (${overviewFilterMeta.dates.length})`, `All (${overviewFilterMeta.dates.length})`)}
                  prefixLabel="Date"
                  title={pick("Filtrer par date de départ", "Filter by departure date")}
                  options={overviewFilterMeta.dates.map((d, idx) => ({
                    value: d.date,
                    label:
                      idx === 0 && overviewFilterMeta.dates.length > 1
                        ? `${d.date} ★`
                        : d.date,
                    count: d.count,
                    keywords: d.date,
                  }))}
                />

                <FilterOptionField
                  value={overviewFlightNumFilter}
                  onChange={setOverviewFlightNumFilter}
                  allValue="ALL"
                  allLabel={pick("Tous", "All")}
                  prefixLabel={pick("N° Vol", "Flight #")}
                  title={pick("Filtrer par numéro de vol", "Filter by flight number")}
                  options={overviewFilterMeta.flightNumbers.map((fn) => ({
                    value: fn.num,
                    label: `KP ${fn.num}`,
                    count: fn.count,
                    keywords: `kp${fn.num} ${fn.num}`,
                  }))}
                />

                <FilterOptionField
                  value={overviewOriginFilter}
                  onChange={setOverviewOriginFilter}
                  allValue="ALL"
                  allLabel={pick("Toutes", "All")}
                  prefixLabel={pick("Origine", "Origin")}
                  title={pick("Filtrer par station de départ (origine)", "Filter by departure station (origin)")}
                  options={overviewFilterMeta.origins.map((orig) => ({
                    value: orig.code,
                    label: orig.code,
                    count: orig.count,
                  }))}
                />

                <FilterOptionField
                  value={overviewDestFilter}
                  onChange={setOverviewDestFilter}
                  allValue="ALL"
                  allLabel={pick("Toutes", "All")}
                  prefixLabel="Destination"
                  title={pick("Filtrer par destination", "Filter by destination")}
                  options={overviewFilterMeta.destinations.map((dst) => ({
                    value: dst.code,
                    label: dst.code,
                    count: dst.count,
                  }))}
                />

                <FilterOptionField
                  value={overviewAircraftFilter}
                  onChange={setOverviewAircraftFilter}
                  allValue="ALL"
                  allLabel={pick("Tous", "All")}
                  prefixLabel={pick("Appareil", "Aircraft")}
                  title={pick("Filtrer par type d'appareil ou cabine", "Filter by aircraft type or cabin")}
                  options={[
                    {
                      value: "PURE_ECO",
                      label: pick("Pure Éco (Yx)", "Pure Eco (Yx)"),
                      keywords: "pure eco economie yx",
                    },
                    ...overviewFilterMeta.aircrafts.map((ac) => ({
                      value: ac.code,
                      label: ac.code,
                      count: ac.count,
                    })),
                  ]}
                />

                <FilterOptionField
                  value={overviewRegistrationFilter}
                  onChange={setOverviewRegistrationFilter}
                  allValue="ALL"
                  allLabel={pick(`Toutes (${overviewFilterMeta.registrations.length})`, `All (${overviewFilterMeta.registrations.length})`)}
                  prefixLabel={pick("Immat.", "Reg.")}
                  title={pick("Filtrer par immatriculation appareil", "Filter by aircraft registration")}
                  options={[
                    ...overviewFilterMeta.registrations.map((r) => ({
                      value: r.reg,
                      label: r.reg,
                      count: r.count,
                    })),
                    ...(overviewFilterMeta.unassignedRegCount > 0
                      ? [
                          {
                            value: "UNASSIGNED",
                            label: pick("Sans immat.", "No reg."),
                            count: overviewFilterMeta.unassignedRegCount,
                            keywords: "sans immat unassigned no reg",
                          },
                        ]
                      : []),
                  ]}
                />

                <FilterOptionField
                  value={overviewAuditFilter}
                  onChange={setOverviewAuditFilter}
                  allValue="ALL"
                  allLabel={pick("Tous", "All")}
                  prefixLabel={pick("Audit", "Audit")}
                  title={pick("Filtrer par conformité bagages", "Filter by baggage compliance")}
                  options={[
                    {
                      value: "UNCOVERED",
                      label: pick("Écarts sans EMD", "Uncovered deviations"),
                      keywords: "ecarts sans emd uncovered",
                    },
                    {
                      value: "MISSING_WEIGHT",
                      label: pick("Poids manquant", "Missing bag weight"),
                      keywords: "poids manquant missing weight",
                    },
                    {
                      value: "COVERED",
                      label: pick("Couverts EMD", "EMD-covered"),
                      keywords: "couverts emd covered",
                    },
                    {
                      value: "CONFORME",
                      label: pick("100% Conformes", "100% Compliant"),
                      keywords: "conforme compliant",
                    },
                  ]}
                />

                <FilterOptionField
                  value={overviewConnDirectionFilter}
                  onChange={(v) =>
                    setOverviewConnDirectionFilter(
                      v as AirlineConnectionDirectionFilter
                    )
                  }
                  allValue="ALL"
                  allLabel={pick("Toutes", "All")}
                  prefixLabel={pick("Corresp. Cie", "Airline Conn.")}
                  placeholder={pick("Sens correspondance...", "Connection direction...")}
                  title={pick(
                    "Filtrer les vols contenant des passagers en correspondance depuis ou vers une autre compagnie",
                    "Filter flights carrying passengers connecting from or onward to another airline"
                  )}
                  options={[
                    {
                      value: "FROM_OAL",
                      label: pick("Vient d'une autre cie (IB ≠ KP)", "From other airline (IB ≠ KP)"),
                      count: overviewFilterMeta.connections.directionCounts.FROM_OAL,
                      keywords: "vient arrivee autre compagnie oal ib inbound from",
                    },
                    {
                      value: "TO_OAL",
                      label: pick("Part sur une autre cie (OB ≠ KP)", "Onward on other airline (OB ≠ KP)"),
                      count: overviewFilterMeta.connections.directionCounts.TO_OAL,
                      keywords: "part continuation autre compagnie oal ob outbound onward",
                    },
                    {
                      value: "ANY_OAL",
                      label: pick("Toute corresp. autre cie", "Any OAL connection"),
                      count: overviewFilterMeta.connections.directionCounts.ANY_OAL,
                      keywords: "toute correspondance autre compagnie oal ib ob",
                    },
                    {
                      value: "ANY_IB",
                      label: pick("Toute arrivée corresp. (IB)", "Any inbound conn. (IB)"),
                      count: overviewFilterMeta.connections.directionCounts.ANY_IB,
                      keywords: "arrivee inbound ib correspondance kp",
                    },
                    {
                      value: "ANY_OB",
                      label: pick("Toute continuation (OB)", "Any outbound conn. (OB)"),
                      count: overviewFilterMeta.connections.directionCounts.ANY_OB,
                      keywords: "continuation outbound ob correspondance kp",
                    },
                  ]}
                />

                <FilterOptionField
                  value={overviewConnAirlineFilter}
                  onChange={setOverviewConnAirlineFilter}
                  allValue="ALL"
                  allLabel={pick(
                    `Toutes (${filteredOverviewConnAirlines.length})`,
                    `All (${filteredOverviewConnAirlines.length})`
                  )}
                  prefixLabel={pick("Compagnie", "Airline")}
                  placeholder={pick("Cie (ET, AW, AF...)...", "Airline (ET, AW, AF...)...")}
                  title={pick(
                    "Filtrer les vols selon la compagnie de correspondance (ex: ET, AW, AF...)",
                    "Filter flights by connecting airline (e.g. ET, AW, AF...)"
                  )}
                  options={filteredOverviewConnAirlines.map((a) => ({
                    value: a.code,
                    label: a.label,
                    count: a.count,
                    keywords: `${a.code} ${a.label}`,
                  }))}
                />
              </div>
            </div>
          </CollapsiblePanel>

          {/* Collapsible Compact Global KPIs & Programme Comparison Banner */}
          <CollapsiblePanel
            title={pick("Indicateurs Globaux", "Global KPIs")}
            subtitle={`${filteredOverviewTotals.transported.totalPassengers} pax (C${filteredOverviewTotals.transported.business}Y${filteredOverviewTotals.transported.economy}) · ${filteredOverviewTotals.bags}/${filteredOverviewTotals.weight.toLocaleString(locale)} kg · ${filteredOverviewTotals.transported.webCheckin} WB · ${filteredOverviewTotals.emd} EMD · ${filteredOverviewTotals.noShow} NOSHOW`}
            icon={<LayoutDashboard className="w-4 h-4 text-[#4C2812] dark:text-[#F7BA42]" />}
            defaultOpen={true}
          >
            <div className="space-y-3">
              {/* Concise Programme Comparison Bar */}
              <div
                className={`rounded-xl border px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                  !reconciliationSummary
                    ? "bg-[#FAF7F2] dark:bg-[#28170C] border-[#E6D7C3] dark:border-[#4C2812] text-[#321B0A] dark:text-[#FAF7F2]"
                    : reconciliationSummary.allKpCovered
                    ? "bg-emerald-50/70 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-950 dark:text-emerald-200"
                    : "bg-[#FDF4E3] dark:bg-[#2E1A0D] border-[#E89C1D]/50 text-[#321B0A] dark:text-[#FAF7F2]"
                }`}
              >
                <div className="flex items-center gap-2 text-xs">
                  {!reconciliationSummary ? (
                    <GitCompareArrows className="w-3.5 h-3.5 text-[#4C2812] dark:text-[#F7BA42] shrink-0" />
                  ) : reconciliationSummary.allKpCovered ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3.5 h-3.5 text-[#8C5214] dark:text-[#F7BA42] shrink-0" />
                  )}
                  <div>
                    {!reconciliationSummary ? (
                      <span>
                        {pick(
                          "Aucun programme des vols chargé pour rapprochement.",
                          "No flight schedule loaded for reconciliation."
                        )}
                      </span>
                    ) : reconciliationSummary.allKpCovered ? (
                      <span>
                        <strong>{pick("Programme OK (100%) :", "Schedule OK (100%):")}</strong>{" "}
                        {reconciliationSummary.totalKpScheduled} {pick("tronçons KP", "KP legs")} ({reconciliationSummary.scheduleDate})
                      </span>
                    ) : (
                      <span>
                        <strong>{reconciliationSummary.scheduleDate} vs {reconciliationSummary.manifestDate} :</strong>{" "}
                        {reconciliationSummary.matchedCount}/{reconciliationSummary.totalKpScheduled} {pick("concordent", "matched")} ·{" "}
                        <strong className="text-rose-700 dark:text-rose-400">
                          {reconciliationSummary.missingCount} {pick("manquant(s)", "missing")}
                        </strong>
                      </span>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveSubPage("RECONCILIATION")}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] hover:bg-[#FAF7F2] dark:hover:bg-[#351F11] text-[#4C2812] dark:text-[#F7BA42] text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {reconciliationSummary
                    ? pick("Voir Rapprochement", "Open Match")
                    : pick("Comparer au Programme", "Compare Schedule")}
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>

              {/* 8 Compact Global KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {/* 1. Traveled Passengers */}
                <div className="bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] rounded-xl p-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1] truncate">
                      {pick("Passagers Voyagés", "Traveled Passengers")}
                    </div>
                    <div className="text-xl font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-1 font-mono tabular-nums leading-none">
                      {filteredOverviewTotals.transported.totalPassengers}
                    </div>
                    <div className="text-[11px] font-bold text-[#4C2812] dark:text-[#F7BA42] mt-1 font-mono tabular-nums">
                      C{filteredOverviewTotals.transported.business}Y{filteredOverviewTotals.transported.economy}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-[#EFE4D4] dark:bg-[#3A2212] shrink-0">
                    <Users className="w-5 h-5 text-[#4C2812] dark:text-[#F7BA42]" />
                  </div>
                </div>

                {/* 2. Baggage */}
                <div className="bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] rounded-xl p-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1] truncate">
                      {pick("Bagages", "Baggage")}
                    </div>
                    <div className="text-xl font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-1 font-mono tabular-nums leading-none">
                      {filteredOverviewTotals.bags}/{filteredOverviewTotals.weight.toLocaleString(locale)}{" "}
                      <span className="text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">kg</span>
                    </div>
                    <div className="text-[11px] text-[#6E472B] dark:text-[#DECAB1] mt-1 font-mono tabular-nums">
                      {pick("moy.", "avg.")}{" "}
                      {filteredOverviewTotals.bags > 0
                        ? (filteredOverviewTotals.weight / filteredOverviewTotals.bags).toFixed(1)
                        : "0"}{" "}
                      {pick("kg/sac", "kg/bag")}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-[#EFE4D4] dark:bg-[#3A2212] shrink-0">
                    <Luggage className="w-5 h-5 text-[#4C2812] dark:text-[#F7BA42]" />
                  </div>
                </div>

                {/* 3. Baggage Allowance Deviations */}
                <div
                  onClick={() => setActiveSubPage("AUDIT")}
                  className="bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] hover:border-rose-300 dark:hover:border-rose-600 rounded-xl p-3 cursor-pointer transition-colors flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1] truncate">
                      {pick("Écarts Franchises Bagages", "Baggage Allowance Deviations")}
                    </div>
                    <div className="text-xl font-bold text-rose-700 dark:text-rose-400 mt-1 font-mono tabular-nums leading-none">
                      {filteredOverviewTotals.uncoveredDeviations}{" "}
                      <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                        {pick("sans EMD", "without EMD")}
                      </span>
                    </div>
                    {filteredOverviewTotals.missingBagWeight > 0 && (
                      <div className="text-[11px] font-bold text-amber-700 dark:text-amber-400 mt-1 font-mono tabular-nums">
                        +{filteredOverviewTotals.missingBagWeight}{" "}
                        {pick("poids manq.", "missing wt")}
                      </div>
                    )}
                  </div>
                  <div className="p-2 rounded-lg bg-rose-100/80 dark:bg-rose-950/60 shrink-0">
                    <ShieldAlert className="w-5 h-5 text-rose-600 dark:text-rose-400" />
                  </div>
                </div>

                {/* 4. EMD */}
                <div className="bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] rounded-xl p-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                      EMD
                    </div>
                    <div className="text-xl font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-1 font-mono tabular-nums leading-none">
                      {filteredOverviewTotals.emd}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-[#FDF4E3] dark:bg-[#3A2212] shrink-0">
                    <CreditCard className="w-5 h-5 text-[#8C5214] dark:text-[#E89C1D]" />
                  </div>
                </div>

                {/* 5. Loyalty */}
                <div className="bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] rounded-xl p-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                      {pick("Fidélité", "Loyalty")}
                    </div>
                    <div className="text-xl font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-1 font-mono tabular-nums leading-none">
                      {filteredOverviewTotals.loyaltyTotal}
                    </div>
                    <div className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1] mt-1 font-mono tabular-nums">
                      {filteredOverviewTotals.ff}/{filteredOverviewTotals.fqtv} FF/FQTV
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-[#FDF4E3] dark:bg-[#3A2212] shrink-0">
                    <Award className="w-5 h-5 text-[#E89C1D]" />
                  </div>
                </div>

                {/* 6. NOSHOW */}
                <div className="bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] rounded-xl p-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                      NOSHOW
                    </div>
                    <div className="text-xl font-bold text-amber-800 dark:text-amber-300 mt-1 font-mono tabular-nums leading-none">
                      {filteredOverviewTotals.noShow}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-amber-100/80 dark:bg-amber-950/60 shrink-0">
                    <UserX className="w-5 h-5 text-amber-700 dark:text-amber-400" />
                  </div>
                </div>

                {/* 7. NO TICKET */}
                <div className="bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] rounded-xl p-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                      NO TICKET
                    </div>
                    <div className="text-xl font-bold text-rose-700 dark:text-rose-400 mt-1 font-mono tabular-nums leading-none">
                      {filteredOverviewTotals.noTicket}
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-rose-100/80 dark:bg-rose-950/60 shrink-0">
                    <TicketX className="w-5 h-5 text-rose-600 dark:text-rose-400" />
                  </div>
                </div>

                {/* 8. WEB CHECK IN */}
                <div className="bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] rounded-xl p-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                      WEB CHECK IN
                    </div>
                    <div className="text-xl font-bold text-sky-700 dark:text-sky-300 mt-1 font-mono tabular-nums leading-none flex items-baseline gap-1.5">
                      <span>{filteredOverviewTotals.transported.webCheckin}</span>
                      <span className="text-xs font-bold text-sky-600 dark:text-sky-400">
                        (
                        {filteredOverviewTotals.transported.localPassengers > 0
                          ? (
                              (filteredOverviewTotals.transported.webCheckin /
                                filteredOverviewTotals.transported.localPassengers) *
                              100
                            ).toFixed(1)
                          : "0"}
                        %)
                      </span>
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-sky-100/80 dark:bg-sky-950/60 shrink-0">
                    <Smartphone className="w-5 h-5 text-sky-600 dark:text-sky-400" />
                  </div>
                </div>
              </div>
            </div>
          </CollapsiblePanel>

          {/* Comparative Multi-Flight Summary Table Split by Date */}
          <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h4 className="text-sm font-bold text-[#321B0A] dark:text-[#FAF7F2] flex flex-wrap items-center gap-2">
                  <span>
                    {pick(
                      `Tableau des Vols (${filteredOverviewFlights.length} / ${parsedResult.totalFlights})`,
                      `Flights Table (${filteredOverviewFlights.length} / ${parsedResult.totalFlights})`
                    )}
                  </span>
                  {overviewFilterMeta.dates.length > 1 && (
                    <span className="px-2 py-0.5 rounded-md bg-[#FDF4E3] dark:bg-[#3A2212] border border-[#E89C1D]/50 text-[#4C2812] dark:text-[#F7BA42] font-mono text-[11px] font-semibold">
                      {overviewFilterMeta.dates.length} dates · {pick("Priorité", "Priority")} {overviewFilterMeta.dates[0].date}
                    </span>
                  )}
                </h4>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="text-xs font-mono tabular-nums text-[#6E472B] dark:text-[#DECAB1]">
                    <strong className="text-[#321B0A] dark:text-[#FAF7F2]">
                      {filteredOverviewTotals.transported.totalPassengers}
                    </strong>{" "}
                    {pick("transportés", "transported")} ·{" "}
                    {filteredOverviewTotals.bags} pcs ·{" "}
                    <strong className="text-[#321B0A] dark:text-[#F7BA42]">
                      {filteredOverviewTotals.weight.toLocaleString(locale)} kg
                    </strong>
                  </div>

                  {filteredOverviewFlights.length > 0 && (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          exportManifestOverviewReportToPDF(
                            overviewDateGroups,
                            filteredOverviewFlights,
                            language,
                            fullPriorLegPaxKeysMap
                          )
                        }
                        className="px-2.5 py-1 rounded-lg bg-[#4C2812] dark:bg-[#5C3016] hover:bg-[#321B0A] dark:hover:bg-[#6E3B1D] text-[#F7BA42] border border-transparent dark:border-[#E89C1D]/45 text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                        title={pick(
                          "Exporter le rapport statistique des vols en PDF",
                          "Export flights statistical report as PDF"
                        )}
                      >
                        <FileText className="w-3 h-3 text-[#E89C1D]" />
                        <span>PDF</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          exportManifestOverviewReportToExcel(
                            overviewDateGroups,
                            filteredOverviewFlights,
                            language,
                            fullPriorLegPaxKeysMap
                          )
                        }
                        className="px-2.5 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] hover:bg-[#FAF7F2] dark:hover:bg-[#351F11] text-[#4C2812] dark:text-[#FAF7F2] text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                        title={pick(
                          "Exporter le rapport statistique des vols en Excel",
                          "Export flights statistical report as Excel"
                        )}
                      >
                        <FileSpreadsheet className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                        <span>Excel</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {filteredOverviewFlights.length > 0 && (
                <div className="pt-2 border-t border-[#E6D7C3]/70 dark:border-[#4C2812]/70 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2]">
                    <span>
                      {pick("Éco (Y)", "Eco (Y)")}:{" "}
                      <strong>{filteredOverviewTotals.transported.economy}</strong>
                    </span>
                    <span className="text-[#D4BC9E] dark:text-[#5C351B]">|</span>
                    <span>
                      {pick("Business (C)", "Business (C)")}:{" "}
                      <strong className="dark:text-[#F7BA42]">{filteredOverviewTotals.transported.business}</strong>
                    </span>
                    <span className="text-[#D4BC9E] dark:text-[#5C351B]">|</span>
                    <span>
                      {pick("H", "M")}:{" "}
                      <strong>{filteredOverviewTotals.transported.male}</strong>
                    </span>
                    <span className="text-[#D4BC9E] dark:text-[#5C351B]">|</span>
                    <span>
                      {pick("F", "W")}:{" "}
                      <strong>{filteredOverviewTotals.transported.female}</strong>
                    </span>
                    <span className="text-[#D4BC9E] dark:text-[#5C351B]">|</span>
                    <span>
                      CHD:{" "}
                      <strong>{filteredOverviewTotals.transported.child}</strong>
                    </span>
                    <span className="text-[#D4BC9E] dark:text-[#5C351B]">|</span>
                    <span>
                      INF:{" "}
                      <strong className="dark:text-[#F7BA42]">{filteredOverviewTotals.transported.infant}</strong>
                    </span>
                    <span className="text-[#D4BC9E] dark:text-[#5C351B]">|</span>
                    <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-300 font-semibold">
                      <WebCheckinBadge />
                      <span>
                        WB:{" "}
                        <strong>{filteredOverviewTotals.transported.webCheckin}</strong>
                        {filteredOverviewTotals.transported.localPassengers > 0
                          ? ` (${((filteredOverviewTotals.transported.webCheckin / filteredOverviewTotals.transported.localPassengers) * 100).toFixed(0)}%)`
                          : ""}
                      </span>
                    </span>
                    {filteredOverviewTotals.transported.unknownGender > 0 && (
                      <>
                        <span className="text-[#D4BC9E] dark:text-[#5C351B]">|</span>
                        <span className="text-[#6E472B] dark:text-[#DECAB1]">
                          {pick("N/D", "N/A")}:{" "}
                          <strong>{filteredOverviewTotals.transported.unknownGender}</strong>
                        </span>
                      </>
                    )}
                </div>
              )}
            </div>

            {overviewDateGroups.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm text-[#6E472B] dark:text-[#DECAB1]">
                  {pick(
                    "Aucun vol ne correspond aux filtres sélectionnés.",
                    "No flights match the selected filters."
                  )}
                </p>
                {hasOverviewFilters && (
                  <button
                    type="button"
                    onClick={resetOverviewFilters}
                    className="px-3 py-1.5 rounded-lg bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] text-xs font-semibold cursor-pointer"
                  >
                    {pick("Afficher tous les vols", "Show all flights")}
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[11px] table-auto">
                  <thead>
                    <tr className="bg-[#4C2812] dark:bg-[#2E180A] text-[#F7BA42] border-b border-[#321B0A] dark:border-[#5C351B] text-[10px] uppercase tracking-wide font-semibold">
                      <th className="py-2.5 pl-3 pr-2">{pick("Date", "Date")}</th>
                      <th className="py-2.5 px-2">{pick("Vol / Origine", "Flight / Origin")}</th>
                      <th className="py-2.5 px-2">{pick("Destinations", "Destinations")}</th>
                      <th className="py-2.5 px-2">{pick("Heure / Avion", "Time / Aircraft")}</th>
                      <th className="py-2.5 px-2">{pick("Config", "Config")}</th>
                      <th className="py-2.5 px-2">
                        <span className="inline-flex items-center gap-1">
                          <span>{pick("Pax", "Pax")}</span>
                          <span className="text-sky-300 font-mono text-[9px]">
                            ({filteredOverviewTotals.transported.webCheckin} WB)
                          </span>
                        </span>
                      </th>
                      <th className="py-2.5 px-2">{pick("Bagages", "Bags")}</th>
                      <th className="py-2.5 px-2">{pick("Audit", "Audit")}</th>
                      <th className="py-2.5 px-2">EMD/FF</th>
                      <th className="py-2.5 pr-3 pl-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70">
                    {overviewDateGroups.map((group, groupIdx) => {
                      const isCollapsed = Boolean(collapsedDateGroups[group.date]);
                      const isNewestGroup =
                        groupIdx === 0 && overviewDateGroups.length > 1;

                      return (
                        <React.Fragment key={group.date}>
                          {/* Date Split Banner Row */}
                          <tr
                            onClick={() =>
                              setCollapsedDateGroups((prev) => ({
                                ...prev,
                                [group.date]: !prev[group.date],
                              }))
                            }
                            className="bg-[#321B0A] dark:bg-[#2C180B] text-white border-y border-[#6E472B] dark:border-[#5C351B] cursor-pointer hover:bg-[#4C2812] dark:hover:bg-[#3A2010] transition-colors"
                          >
                            <td colSpan={10} className="py-3 px-5">
                              <div className="space-y-2.5">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <div className="flex items-center gap-2.5 font-mono text-xs">
                                    {isCollapsed ? (
                                      <ChevronDown className="w-4 h-4 text-[#F7BA42] shrink-0" />
                                    ) : (
                                      <ChevronUp className="w-4 h-4 text-[#F7BA42] shrink-0" />
                                    )}
                                    <Calendar className="w-3.5 h-3.5 text-[#E89C1D] shrink-0" />
                                    <span className="font-bold tracking-wide text-white">
                                      {group.date}
                                    </span>
                                    {isNewestGroup && (
                                      <span className="px-2 py-0.5 rounded bg-[#E89C1D] text-[#321B0A] text-[10px] font-sans font-bold uppercase tracking-wider">
                                        {pick("Récent", "Latest")}
                                      </span>
                                    )}
                                    <span className="text-[#F3E9D8] font-semibold">
                                      · {group.flights.length}{" "}
                                      {pick(
                                        `vol${group.flights.length > 1 ? "s" : ""}`,
                                        `flight${group.flights.length > 1 ? "s" : ""}`
                                      )}
                                    </span>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums text-[#F3E9D8]">
                                    <span>
                                      <strong className="text-white">
                                        {group.transported.totalPassengers}
                                      </strong>{" "}
                                      {pick("transportés", "transported")}
                                    </span>
                                    <span className="text-[#8C5214] dark:text-[#E89C1D]">·</span>
                                    <span>
                                      {group.totalBags} pcs ·{" "}
                                      <strong className="text-[#F7BA42]">
                                        {group.totalWeight.toLocaleString(locale)} kg
                                      </strong>
                                    </span>
                                    {group.totalUncovered > 0 && (
                                      <>
                                        <span className="text-[#8C5214] dark:text-[#E89C1D]">·</span>
                                        <span className="text-rose-300 font-bold">
                                          {group.totalUncovered} {pick("écart(s) sans EMD", "deviation(s) without EMD")}
                                        </span>
                                      </>
                                    )}
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setPreselectedPaxDates([group.date]);
                                        setPreselectedPaxFlightNumbers([]);
                                        setActiveSubPage("ALL_PASSENGERS");
                                      }}
                                      className="px-2.5 py-1 rounded-lg bg-[#E89C1D] hover:bg-[#F7BA42] text-[#1F1209] font-sans text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer"
                                      title={pick(
                                        `Voir et filtrer tous les passagers du ${group.date}`,
                                        `View and filter all passengers on ${group.date}`
                                      )}
                                    >
                                      <Users className="w-3 h-3" />
                                      <span>{pick("Voir passagers", "View passengers")}</span>
                                    </button>
                                  </div>
                                </div>

                                {/* Complete Transported Passenger Report for this Departure Date */}
                                <div className="pt-2 border-t border-[#6E472B]/60 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#F3E9D8]">
                                    <span className="font-semibold text-[#F7BA42] uppercase tracking-wider text-[10px]">
                                      {pick("Transportés :", "Traveled:")}
                                    </span>
                                  </div>

                                  <div className="grid grid-cols-3 sm:grid-cols-6 lg:flex lg:flex-wrap items-center gap-2 sm:gap-3 font-mono tabular-nums">
                                    <div className="px-2 py-1 rounded bg-[#4C2812] dark:bg-[#1F1209] border border-[#6E472B]/80 flex items-center gap-1.5">
                                      <span className="text-[#E6D7C3] text-[10px] font-sans uppercase">
                                        {pick("Éco (Y)", "Eco (Y)")}
                                      </span>
                                      <strong className="text-white">
                                        {group.transported.economy}
                                      </strong>
                                    </div>
                                    <div className="px-2 py-1 rounded bg-[#4C2812] dark:bg-[#1F1209] border border-[#6E472B]/80 flex items-center gap-1.5">
                                      <span className="text-[#F7BA42] text-[10px] font-sans uppercase">
                                        {pick("Business (C)", "Business (C)")}
                                      </span>
                                      <strong className="text-[#F7BA42]">
                                        {group.transported.business}
                                      </strong>
                                    </div>
                                    <div className="px-2 py-1 rounded bg-[#4C2812] dark:bg-[#1F1209] border border-[#6E472B]/80 flex items-center gap-1.5">
                                      <span className="text-[#E6D7C3] text-[10px] font-sans uppercase">
                                        {pick("Hommes", "Men")}
                                      </span>
                                      <strong className="text-white">
                                        {group.transported.male}
                                      </strong>
                                    </div>
                                    <div className="px-2 py-1 rounded bg-[#4C2812] dark:bg-[#1F1209] border border-[#6E472B]/80 flex items-center gap-1.5">
                                      <span className="text-[#E6D7C3] text-[10px] font-sans uppercase">
                                        {pick("Femmes", "Women")}
                                      </span>
                                      <strong className="text-white">
                                        {group.transported.female}
                                      </strong>
                                    </div>
                                    <div className="px-2 py-1 rounded bg-[#4C2812] dark:bg-[#1F1209] border border-[#6E472B]/80 flex items-center gap-1.5">
                                      <span className="text-[#E6D7C3] text-[10px] font-sans uppercase">
                                        {pick("Enfants (CHD)", "Children (CHD)")}
                                      </span>
                                      <strong className="text-white">
                                        {group.transported.child}
                                      </strong>
                                    </div>
                                    <div className="px-2 py-1 rounded bg-[#4C2812] dark:bg-[#1F1209] border border-[#E89C1D]/60 flex items-center gap-1.5">
                                      <span className="text-[#F7BA42] text-[10px] font-sans uppercase">
                                        {pick("Bébés (INF)", "Infants (INF)")}
                                      </span>
                                      <strong className="text-[#F7BA42]">
                                        {group.transported.infant}
                                      </strong>
                                    </div>
                                    <div className="px-2 py-1 rounded bg-[#4C2812] dark:bg-[#1F1209] border border-sky-400/50 flex items-center gap-1.5">
                                      <WebCheckinBadge />
                                      <span className="text-sky-200 text-[10px] font-sans uppercase">
                                        WB
                                      </span>
                                      <strong className="text-sky-300">
                                        {group.transported.webCheckin}
                                      </strong>
                                    </div>
                                    {group.transported.unknownGender > 0 && (
                                      <div className="px-2 py-1 rounded bg-[#4C2812] dark:bg-[#1F1209] border border-[#6E472B]/80 flex items-center gap-1.5">
                                        <span className="text-[#E6D7C3] text-[10px] font-sans uppercase">
                                          {pick("N/D", "N/A")}
                                        </span>
                                        <strong className="text-[#F3E9D8]">
                                          {group.transported.unknownGender}
                                        </strong>
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>
                          </tr>

                          {!isCollapsed &&
                            group.flights.map((f, fIdx) => {
                              const destSummary =
                                f.destinationCounts && f.destinationCounts.length > 0
                                  ? f.destinationCounts
                                      .slice(0, 3)
                                      .map((d) => `${d.code} (${d.count})`)
                                      .join(", ") +
                                    (f.destinationCounts.length > 3
                                      ? ` +${f.destinationCounts.length - 3}`
                                      : "")
                                  : f.primaryDestination || "—";

                              const zebraClass =
                                fIdx % 2 === 0
                                  ? "bg-white dark:bg-[#1F1209] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                                  : "bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]";
                              const accentClass =
                                f.baggageUncoveredDeviationsCount > 0
                                  ? "shadow-[inset_3px_0_0_#f43f5e]"
                                  : (f.baggageMissingWeightCount || 0) > 0
                                  ? "shadow-[inset_3px_0_0_#f59e0b]"
                                  : "";

                              const statusRes = resolveFlightStatusDetail(
                                f.flightNumber,
                                f.date,
                                f.origin,
                                flightStatusDetails
                              );
                              const detail = statusRes.detail;
                              const acTypeDisplay =
                                detail?.aircraftType || f.aircraftType || "—";
                              const regDisplay = detail?.registration || "";
                              const capTotal =
                                detail && detail.totalCapacity > 0
                                  ? detail.totalCapacity
                                  : null;
                              const traveledCount = f.grandTotals.passengersCount;
                              const lfPct =
                                capTotal !== null && capTotal > 0
                                  ? Number(((traveledCount / capTotal) * 100).toFixed(1))
                                  : null;
                              const lfBarColor =
                                lfPct === null
                                  ? "bg-[#D8C3A5] dark:bg-[#4C2812]"
                                  : lfPct >= 85
                                  ? "bg-emerald-500"
                                  : lfPct >= 65
                                  ? "bg-sky-500"
                                  : lfPct >= 45
                                  ? "bg-amber-500"
                                  : "bg-rose-500";
                              const gateDisplay = detail?.gate || f.gate;

                              return (
                                <tr
                                  key={f.id}
                                  className={`transition-colors ${zebraClass} ${accentClass}`}
                                >
                                  <td className="py-2.5 pl-3 pr-2 whitespace-nowrap">
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-[#F3E9D8] dark:bg-[#3A2212] text-[#4C2812] dark:text-[#F7BA42] font-mono text-[10px] font-bold">
                                      {normalizeDcsFlightDate(f.date)}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-2 font-mono font-bold text-[#321B0A] dark:text-[#FAF7F2] whitespace-nowrap">
                                    {f.airline} {f.flightNumber} ·{" "}
                                    <span className="text-[#8C5214] dark:text-[#F7BA42]">{f.origin}</span>
                                  </td>
                                  <td className="py-2.5 px-2 font-mono text-[10px] text-[#6E472B] dark:text-[#DECAB1] max-w-[140px]">
                                    {destSummary}
                                  </td>
                                  <td className="py-2.5 px-2 font-mono text-[#6E472B] dark:text-[#DECAB1] tabular-nums">
                                    <div className="flex items-start justify-between gap-1.5">
                                      <div>
                                        <div className="font-semibold text-[#321B0A] dark:text-[#FAF7F2] whitespace-nowrap">
                                          {f.departureTimeFormatted} · {acTypeDisplay}
                                          {regDisplay ? (
                                            <span className="text-[#8C5214] dark:text-[#F7BA42] font-bold">
                                              /{regDisplay}
                                            </span>
                                          ) : null}
                                          {detail?.isManualOverride && (
                                            <span className="ml-1 text-[9px] font-sans font-semibold text-indigo-600 dark:text-amber-400">
                                              ({pick("Mod.", "Ed.")})
                                            </span>
                                          )}
                                        </div>
                                        <div className="text-[10px] text-[#6E472B] dark:text-[#DECAB1]">
                                          {capTotal !== null ? (
                                            <>
                                              {`${detail?.businessCapacity ?? 0}C/${detail?.economyCapacity ?? 0}Y (${capTotal})`}
                                              {gateDisplay ? ` · P.${gateDisplay}` : ""}
                                            </>
                                          ) : (
                                            <>
                                              <span className="italic opacity-75">
                                                {pick("PTRG* manq.", "PTRG* missing")}
                                              </span>
                                              {gateDisplay ? ` · P.${gateDisplay}` : ""}
                                            </>
                                          )}
                                        </div>
                                      </div>

                                      <button
                                        type="button"
                                        onClick={() => setEditingEquipmentFlight(f)}
                                        className="p-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#28170C] hover:border-[#E89C1D] text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A] dark:hover:text-[#F7BA42] transition cursor-pointer shrink-0"
                                        title={pick(
                                          "Modifier l'équipement (type, immatriculation, capacité)",
                                          "Edit equipment (type, registration, capacity)"
                                        )}
                                      >
                                        <Pencil className="w-3 h-3" />
                                      </button>
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-2 font-mono font-semibold text-[#4C2812] dark:text-[#FAF7F2] whitespace-nowrap">
                                    {f.isPureEconomy
                                      ? `Y${f.economyTotals.passengersCount}`
                                      : f.configRaw || "—"}
                                  </td>
                                  <td className="py-2.5 px-2 font-mono tabular-nums whitespace-nowrap">
                                    <div className="flex items-baseline gap-1">
                                      <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                        {traveledCount}
                                      </span>
                                      {capTotal !== null && lfPct !== null && (
                                        <span className="text-[10px] text-[#6E472B] dark:text-[#DECAB1]">
                                          /{capTotal}{" "}
                                          <span
                                            className={`font-bold ${
                                              lfPct >= 85
                                                ? "text-emerald-700 dark:text-emerald-400"
                                                : lfPct >= 65
                                                ? "text-sky-700 dark:text-sky-400"
                                                : lfPct >= 45
                                                ? "text-amber-700 dark:text-amber-400"
                                                : "text-rose-700 dark:text-rose-400"
                                            }`}
                                          >
                                            ({lfPct}%)
                                          </span>
                                        </span>
                                      )}
                                    </div>
                                    {/* Mini load factor progress bar */}
                                    <div
                                      className="mt-1 w-20 h-1.5 rounded-full bg-[#E6D7C3]/80 dark:bg-[#3A2212] overflow-hidden"
                                      title={
                                        lfPct !== null
                                          ? `${pick("Remplissage", "Load factor")}: ${lfPct}% (${traveledCount}/${capTotal})`
                                          : pick("Capacité non importée (Programme des Vols)", "Capacity not imported (Flight Schedule)")
                                      }
                                    >
                                      <div
                                        className={`h-full rounded-full transition-all ${lfBarColor}`}
                                        style={{
                                          width: `${lfPct !== null ? Math.min(100, Math.max(4, lfPct)) : 0}%`,
                                        }}
                                      />
                                    </div>
                                    {(() => {
                                      const wbStats = getFlightLocalWebCheckinStats(
                                        f,
                                        fullPriorLegPaxKeysMap.get(f.id)
                                      );
                                      const wbCount = wbStats.webCheckinCount;
                                      const unseated = f.passengers.length - f.grandTotals.passengersCount;
                                      const noShow = f.passengers.filter(isPassengerNoShow).length;
                                      return (
                                        <div className="mt-1 space-y-0.5">
                                          {wbCount > 0 && (
                                            <div className="inline-flex items-center gap-1 text-[10px] font-mono font-semibold text-sky-700 dark:text-sky-300">
                                              <WebCheckinBadge />
                                              <span>
                                                {wbCount} WB
                                                {wbStats.localSeatedCount > 0
                                                  ? ` (${wbStats.webCheckinRatePct.toFixed(0)}%)`
                                                  : ""}
                                              </span>
                                            </div>
                                          )}
                                          {unseated > 0 && (
                                            <div className="text-[10px] font-sans text-[#8C5214] dark:text-[#F7BA42]">
                                              +{unseated} {pick("sans siège", "unseated")}
                                              {noShow > 0 && (
                                                <span className="font-bold text-amber-700 dark:text-amber-400">
                                                  {" "}({noShow} NS)
                                                </span>
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })()}
                                  </td>
                                  <td className="py-2.5 px-2 font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2] whitespace-nowrap">
                                    <span className="font-bold">
                                      {f.grandTotals.bagsCount}/
                                      {f.grandTotals.totalWeight.toLocaleString(locale)}kg
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-2">
                                    <div className="flex flex-col gap-0.5">
                                      {(f.baggageMissingWeightCount || 0) > 0 && (
                                        <span className="text-amber-700 dark:text-amber-400 font-bold text-[10px]">
                                          {f.baggageMissingWeightCount} {pick("poids manq.", "missing wt")}
                                        </span>
                                      )}
                                      {f.baggageUncoveredDeviationsCount > 0 ? (
                                        <span className="text-rose-700 dark:text-rose-400 font-bold">
                                          {f.baggageUncoveredDeviationsCount} {pick("sans EMD", "no EMD")}
                                          {f.baggageCoveredDeviationsCount > 0
                                            ? ` · ${f.baggageCoveredDeviationsCount} ${pick("couv.", "cov.")}`
                                            : ""}
                                        </span>
                                      ) : f.baggageCoveredDeviationsCount > 0 ? (
                                        <span className="text-[#8C5214] dark:text-[#F7BA42] font-semibold">
                                          {f.baggageCoveredDeviationsCount} {pick("couv. EMD", "EMD cov.")}
                                        </span>
                                      ) : (f.baggageMissingWeightCount || 0) === 0 ? (
                                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                                          {pick("Conforme", "Compliant")}
                                        </span>
                                      ) : null}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-2 font-mono font-semibold text-[#6E472B] dark:text-[#DECAB1] tabular-nums whitespace-nowrap">
                                    {f.emdCount}/{f.ffCount + f.fqtvCount}
                                  </td>
                                  <td className="py-2.5 pr-3 pl-2 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          downloadTextFile(
                                            formatEnhancedManifestFilename(f),
                                            generateEnhancedManifestText(f, {
                                              excludeUnboarded: true,
                                              registration: regDisplay,
                                              flightStatusDetails,
                                              bagDetailsMap,
                                            })
                                          );
                                        }}
                                        className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A] dark:hover:text-[#F7BA42] inline-flex items-center gap-1 cursor-pointer"
                                        title={pick("Télécharger Enhanced Manifest", "Download Enhanced Manifest")}
                                      >
                                        <Download className="w-3 h-3" />
                                        Manif.
                                      </button>

                                      <button
                                        type="button"
                                        onClick={() => openFlightDetail(f.id)}
                                        className="text-[11px] font-semibold text-[#4C2812] dark:text-[#F7BA42] hover:text-[#E89C1D] inline-flex items-center gap-1 cursor-pointer transition-colors"
                                      >
                                        {pick("Explorer", "Explore")}
                                        <ArrowRight className="w-3 h-3" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Sub-Pages 2-6: Lazy-loaded with spinner and ErrorBoundary */}
      {!isSubPageTransitioning && renderedSubPage !== "OVERVIEW" && (
        <ErrorBoundary
          key={renderedSubPage}
          title={pick(
            `Erreur lors du chargement de ${getSubPageLabel(renderedSubPage)}`,
            `Failed to load ${getSubPageLabel(renderedSubPage)}`
          )}
          description={pick(
            "Une erreur est survenue pendant l'affichage de ce sous-menu. Vous pouvez réessayer sans perdre vos données.",
            "An unexpected error occurred while rendering this section. You can retry without losing your data."
          )}
          retryLabel={pick("Réessayer", "Retry")}
          resetLabel={pick("Retour à la vue d'ensemble", "Back to overview")}
          onReset={() => setActiveSubPage("OVERVIEW")}
        >
          <Suspense fallback={renderSubPageLoader(renderedSubPage)}>
            {renderedSubPage === "FLIGHT_DETAIL" && (
              <ManifestFlightDetailView
                parsedResult={parsedResult}
                selectedFlightId={selectedFlightId}
                onSelectFlight={setSelectedFlightId}
                flightStatusDetails={flightStatusDetails}
                emdDetailsMap={emdDetailsMap}
                onOpenEmdAudit={onOpenEmdAudit ? () => onOpenEmdAudit() : undefined}
                onEditEquipment={(flight) => setEditingEquipmentFlight(flight)}
                onOpenEnhancedManifest={(flight) =>
                  setModalConfig({ isOpen: true, scope: "SINGLE", flight })
                }
                onViewFlightEvolution={
                  onOpenAnalytics
                    ? (flightNumber, origin) => onOpenAnalytics(flightNumber, origin)
                    : undefined
                }
              />
            )}

            {renderedSubPage === "ALL_PASSENGERS" && (
              <MultiFlightPassengersView
                parsedResult={parsedResult}
                emdDetailsMap={emdDetailsMap}
                preselectedDates={preselectedPaxDates}
                preselectedFlightNumbers={preselectedPaxFlightNumbers}
                onPreselectionConsumed={() => {
                  setPreselectedPaxDates(null);
                  setPreselectedPaxFlightNumbers(null);
                }}
                onInspectFlight={openFlightDetail}
              />
            )}

            {renderedSubPage === "AUDIT" && (
              <ManifestAuditView
                parsedResult={parsedResult}
                emdDetailsMap={emdDetailsMap}
              />
            )}

            {renderedSubPage === "RECONCILIATION" && (
              <ManifestReconciliationView
                manifestData={parsedResult}
                scheduleData={scheduleData}
                storedScheduleSegments={storedScheduleSegments}
                onScheduleLoaded={setScheduleState}
                onInspectFlight={openFlightDetail}
              />
            )}

            {renderedSubPage === "CONNECTION_MATRIX" && (
              <HubConnectionsModule
                savedRecords={savedRecords}
                activeManifest={parsedResult}
                scheduleData={scheduleData ?? null}
                storedScheduleSegments={storedScheduleSegments}
                flightStatusDetails={flightStatusDetails}
                onGoToManifestUpload={() => setActiveSubPage("OVERVIEW")}
              />
            )}
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Enhanced Passenger Manifest Export Modal */}
      <EnhancedManifestModal
        isOpen={modalConfig.isOpen}
        onClose={() => setModalConfig((prev) => ({ ...prev, isOpen: false }))}
        flights={parsedResult.flights}
        selectedFlight={modalConfig.flight || activeFlight}
        initialScope={modalConfig.scope}
        flightStatusDetails={flightStatusDetails}
        bagDetailsMap={bagDetailsMap}
      />

      {/* Flight Equipment Edit Modal */}
      <FlightEquipmentEditModal
        isOpen={Boolean(editingEquipmentFlight)}
        onClose={() => setEditingEquipmentFlight(null)}
        flightContext={
          editingEquipmentFlight
            ? {
                airline: editingEquipmentFlight.airline,
                flightNumber: editingEquipmentFlight.flightNumber,
                date: editingEquipmentFlight.date,
                origin: editingEquipmentFlight.origin,
                destination: editingEquipmentFlight.primaryDestination,
                defaultAircraftType: editingEquipmentFlight.aircraftType,
                etdHeader: editingEquipmentFlight.departureTime,
                gate: editingEquipmentFlight.gate,
                boardedPaxCount: editingEquipmentFlight.grandTotals.passengersCount,
              }
            : null
        }
        existingDetail={
          editingEquipmentFlight
            ? resolveFlightStatusDetail(
                editingEquipmentFlight.flightNumber,
                editingEquipmentFlight.date,
                editingEquipmentFlight.origin,
                flightStatusDetails
              ).detail
            : null
        }
        allStatusDetails={flightStatusDetails}
        onSave={handleSaveFlightEquipment}
        onRemoveManual={handleRemoveFlightEquipment}
      />
    </div>
  );
};
