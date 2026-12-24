/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Menu, Search, X } from "lucide-react";
import {
  Agents3DIcon,
  BagExcess3DIcon,
  Dashboard3DIcon,
  EmdManagement3DIcon,
  MainMenu3DIcon,
  Manifest3DIcon,
  RefundProtect3DIcon,
  Schedule3DIcon,
  SidebarToggle3DIcon,
  TicketRevenue3DIcon,
} from "../components/ui/Sidebar3DIcons";
import { motion, AnimatePresence } from "motion/react";
import { PageWrapper } from "../components/layout/PageWrapper";
import { PageLoader } from "../components/ui/PageLoader";
import { ErrorBoundary } from "../components/ui/ErrorBoundary";
import type {
  ManifestFileMeta,
  ManifestPageTab,
} from "../components/flights/FlightManifestUploader";
import type { AgentsSubTab } from "../components/flights/AgentsModule";
import type { BiLens } from "../components/flights/FlightAnalyticsDashboardView";

const ScheduledFlightsViewer = lazy(() =>
  import("../components/flights/ScheduledFlightsViewer").then((m) => ({
    default: m.ScheduledFlightsViewer,
  }))
);
const FlightManifestUploader = lazy(() =>
  import("../components/flights/FlightManifestUploader").then((m) => ({
    default: m.FlightManifestUploader,
  }))
);
const FlightAnalyticsDashboardView = lazy(() =>
  import("../components/flights/FlightAnalyticsDashboardView").then((m) => ({
    default: m.FlightAnalyticsDashboardView,
  }))
);
const EmdManagementModule = lazy(() =>
  import("../components/flights/EmdManagementModule").then((m) => ({
    default: m.EmdManagementModule,
  }))
);
const BagExcessModule = lazy(() =>
  import("../components/flights/BagExcessModule").then((m) => ({
    default: m.BagExcessModule,
  }))
);
const TicketRevenueModule = lazy(() =>
  import("../components/flights/TicketRevenueModule").then((m) => ({
    default: m.TicketRevenueModule,
  }))
);
const RefundProtectModule = lazy(() =>
  import("../components/flights/RefundProtectModule").then((m) => ({
    default: m.RefundProtectModule,
  }))
);
const AgentsModule = lazy(() =>
  import("../components/flights/AgentsModule").then((m) => ({
    default: m.AgentsModule,
  }))
);
const GlobalQuickSearchModal = lazy(() =>
  import("../components/ui/GlobalQuickSearchModal").then((m) => ({
    default: m.GlobalQuickSearchModal,
  }))
);
import {
  EmdDocumentDetail,
  FlightScheduleParseResult,
  FlightSegment,
  FlightStatusDetail,
  ManifestFlight,
  ManifestParseResult,
  PnrBagCheckinRecord,
  TicketVcrDetail,
} from "../types";
import {
  buildScheduleFlightMatchKey,
  loadDeletedScheduleFlightKeys,
  loadStoredScheduleData,
  loadStoredScheduleSegments,
  normalizeDcsScheduleDate,
  removeSegmentFromSchedule,
  saveDeletedScheduleFlightKeys,
  saveStoredScheduleData,
} from "../utils/flightParser";
import { aggregateManifestFlights } from "../utils/manifestParser";
import { idbGetItem, idbSetItem } from "../utils/idbStorage";
import {
  enrichScheduleResultWithStatusDetails,
  enrichScheduleSegmentsWithStatusDetails,
  loadAllFlightStatusDetailsFromDb,
  loadStoredFlightStatusDetails,
  removeFlightStatusDetailById,
  saveStoredFlightStatusDetails,
  upsertFlightStatusDetail,
} from "../utils/flightStatusParser";
import {
  loadStoredEmdDetails,
  saveStoredEmdDetails,
  clearStoredEmdDetails,
  upsertEmdDetails,
} from "../utils/emdAudit";
import { useTktDocumentsEmdMap } from "../utils/useTktDocumentsEmdMap";
import { useTktDocumentsTicketMap } from "../utils/useTktDocumentsTicketMap";
import {
  loadStoredBagDetails,
  saveStoredBagDetails,
  clearStoredBagDetails,
  upsertBagDetails,
} from "../utils/baggageAudit";
import {
  clearStoredTicketDetails,
  loadStoredTicketDetails,
  saveStoredTicketDetails,
  upsertTicketDetails,
} from "../utils/ticketRevenue";
import {
  StoredFlightScheduleRecord,
  StoredManifestDayRecord,
  deleteFlightScheduleFromDb,
  getAllSavedFlightSchedules,
  getAllSavedManifestRecords,
  saveFlightScheduleToDb,
} from "../utils/manifestDb";
import { LanguageToggleButton, useLanguage } from "../context/LanguageContext";
import { ThemeToggleButton } from "../context/ThemeContext";

type OpsTab =
  | "analytics"
  | "schedule"
  | "manifest"
  | "emd-management"
  | "bag-excess"
  | "ticket-revenue"
  | "refund-protect"
  | "agents";

const SIDEBAR_COLLAPSE_STORAGE_KEY = "kp_ops_sidebar_collapsed_v1";

const VALID_AGENTS_SUBS: AgentsSubTab[] = ["LIST", "ANALYTICS", "CREATE", "OFFICE_CODES"];

const VALID_MANIFEST_SUBS: ManifestPageTab[] = [
  "OVERVIEW",
  "FLIGHT_DETAIL",
  "ALL_PASSENGERS",
  "AUDIT",
  "RECONCILIATION",
  "CONNECTION_MATRIX",
];

const VALID_BI_LENSES: BiLens[] = [
  "ALL",
  "TRAFFIC",
  "MAP",
  "FLEET",
  "CABIN_SEATS",
  "WEB_CHECKIN",
  "BAGGAGE",
  "EMD",
  "NOSHOW",
];

const EMPTY_ARCHIVE_FLIGHTS: ManifestFlight[] = [];

export const FlightOperationsPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { locale, pick } = useLanguage();

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return idbGetItem(SIDEBAR_COLLAPSE_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);

  const toggleSidebarCollapsed = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        idbSetItem(SIDEBAR_COLLAPSE_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
  };

  const rawTab = searchParams.get("tab");
  const activeTab: OpsTab =
    rawTab === "schedule"
      ? "schedule"
      : rawTab === "manifest" || rawTab === "hub-connections"
      ? "manifest"
      : rawTab === "emd-management"
      ? "emd-management"
      : rawTab === "bag-excess"
      ? "bag-excess"
      : rawTab === "ticket-revenue"
      ? "ticket-revenue"
      : rawTab === "refund-protect"
      ? "refund-protect"
      : rawTab === "agents"
      ? "agents"
      : "analytics";

  const rawSub = searchParams.get("sub");
  const manifestSubPage: ManifestPageTab =
    rawSub && VALID_MANIFEST_SUBS.includes(rawSub as ManifestPageTab)
      ? (rawSub as ManifestPageTab)
      : rawTab === "hub-connections"
      ? "CONNECTION_MATRIX"
      : "OVERVIEW";
  const agentsSubPage: AgentsSubTab =
    rawSub && VALID_AGENTS_SUBS.includes(rawSub as AgentsSubTab)
      ? (rawSub as AgentsSubTab)
      : "LIST";

  const manifestFlightId = searchParams.get("flight") || "";

  const rawLens = searchParams.get("lens") as BiLens | null;
  const analyticsLens: BiLens =
    rawLens && VALID_BI_LENSES.includes(rawLens) ? rawLens : "ALL";

  const [renderedTab, setRenderedTab] = useState<OpsTab>(activeTab);

  useEffect(() => {
    if (renderedTab === activeTab) return;
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setRenderedTab(activeTab);
      });
    });
    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [activeTab, renderedTab]);

  const updateNavParams = useCallback(
    (mutator: (next: URLSearchParams) => void, replace = false) => {
      const next = new URLSearchParams(searchParams);
      mutator(next);
      if (next.toString() === searchParams.toString()) return;
      setSearchParams(next, { replace });
    },
    [searchParams, setSearchParams]
  );

  const setActiveTab = useCallback(
    (nextTab: OpsTab) => {
      setIsMobileSidebarOpen(false);
      updateNavParams((next) => {
        if (nextTab === "analytics") {
          next.delete("tab");
          next.delete("sub");
          next.delete("flight");
          next.delete("mapfs");
          if (!next.get("lens")) next.set("lens", "ALL");
        } else if (nextTab === "schedule") {
          next.set("tab", "schedule");
          next.delete("sub");
          next.delete("flight");
          next.delete("lens");
          next.delete("mapfs");
        } else if (nextTab === "emd-management") {
          next.set("tab", "emd-management");
          next.delete("sub");
          next.delete("flight");
          next.delete("lens");
          next.delete("mapfs");
        } else if (nextTab === "bag-excess") {
          next.set("tab", "bag-excess");
          next.delete("sub");
          next.delete("flight");
          next.delete("lens");
          next.delete("mapfs");
        } else if (nextTab === "ticket-revenue") {
          next.set("tab", "ticket-revenue");
          next.delete("sub");
          next.delete("flight");
          next.delete("lens");
          next.delete("mapfs");
        } else if (nextTab === "refund-protect") {
          next.set("tab", "refund-protect");
          next.delete("sub");
          next.delete("flight");
          next.delete("lens");
          next.delete("mapfs");
        } else if (nextTab === "agents") {
          next.set("tab", "agents");
          next.delete("flight");
          next.delete("lens");
          next.delete("mapfs");
          if (!next.get("sub")) next.set("sub", "LIST");
        } else {
          next.set("tab", "manifest");
          next.delete("lens");
          next.delete("mapfs");
          if (!next.get("sub")) next.set("sub", "OVERVIEW");
        }
      });
    },
    [updateNavParams]
  );

  const handleChangeAgentsSubPage = useCallback(
    (sub: AgentsSubTab) => {
      updateNavParams((next) => {
        next.set("tab", "agents");
        next.delete("flight");
        next.delete("lens");
        next.delete("mapfs");
        next.set("sub", sub);
      });
    },
    [updateNavParams]
  );

  const handleChangeManifestSubPage = useCallback(
    (
      sub: ManifestPageTab,
      options?: { flightId?: string; replace?: boolean }
    ) => {
      updateNavParams((next) => {
        next.set("tab", "manifest");
        next.delete("lens");
        next.delete("mapfs");
        next.set("sub", sub);
        if (options?.flightId !== undefined) {
          if (options.flightId) next.set("flight", options.flightId);
          else next.delete("flight");
        } else if (sub !== "FLIGHT_DETAIL") {
          next.delete("flight");
        }
      }, Boolean(options?.replace));
    },
    [updateNavParams]
  );

  const handleChangeManifestFlightId = useCallback(
    (flightId: string, options?: { replace?: boolean }) => {
      updateNavParams((next) => {
        next.set("tab", "manifest");
        if (flightId) next.set("flight", flightId);
        else next.delete("flight");
      }, Boolean(options?.replace));
    },
    [updateNavParams]
  );

  const handleChangeAnalyticsLens = useCallback(
    (lens: BiLens) => {
      updateNavParams((next) => {
        next.delete("tab");
        next.delete("mapfs");
        next.set("lens", lens);
      });
    },
    [updateNavParams]
  );

  // Schedules State (hydrated asynchronously after first paint to avoid blocking UI)
  const [savedSchedules, setSavedSchedules] = useState<
    StoredFlightScheduleRecord[]
  >([]);
  const hasUserSelectedScheduleRef = useRef<boolean>(false);
  const [scheduleData, setScheduleData] =
    useState<FlightScheduleParseResult | null>(null);
  const [storedScheduleSegments, setStoredScheduleSegments] = useState<
    FlightSegment[]
  >([]);
  const [flightStatusDetails, setFlightStatusDetails] = useState<
    FlightStatusDetail[]
  >([]);
  const [deletedScheduleFlightKeys, setDeletedScheduleFlightKeys] = useState<
    string[]
  >(() => loadDeletedScheduleFlightKeys());
  const hasUserUpdatedFlightStatusRef = useRef<boolean>(false);
  const [isStorageHydrating, setIsStorageHydrating] = useState<boolean>(true);

  const mergeAllScheduleSegments = useCallback(
    (records: StoredFlightScheduleRecord[], fallbackSegs: FlightSegment[]) => {
      const seen = new Set<string>();
      const all: FlightSegment[] = [];
      const pushSeg = (s: FlightSegment) => {
        const key = `${normalizeDcsScheduleDate(s.date)}|${s.flightNumber}|${s.origin}|${s.destination}|${s.carrierType}`;
        if (seen.has(key)) return;
        seen.add(key);
        all.push(s);
      };
      for (const rec of records) {
        for (const seg of rec.data.segments) pushSeg(seg);
      }
      for (const seg of fallbackSegs) pushSeg(seg);
      return all;
    },
    []
  );

  const [isInitialSchedulesLoading, setIsInitialSchedulesLoading] =
    useState<boolean>(true);

  useEffect(() => {
    let active = true;

    const hydrateStoredCachesAndDb = async () => {
      // Wait for initial paint so the UI/PageLoader displays before heavy JSON.parse work
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => resolve());
      });
      if (!active) return;

      const localSched = loadStoredScheduleData();
      const localSegs = loadStoredScheduleSegments();
      if (!active) return;

      if (localSched && !hasUserSelectedScheduleRef.current) {
        setScheduleData((prev) => prev || localSched);
      }
      if (localSegs.length > 0) {
        setStoredScheduleSegments((prev) => (prev.length > 0 ? prev : localSegs));
      }

      if (active) setIsStorageHydrating(false);

      try {
        const [records, dbStatusDetails] = await Promise.all([
          getAllSavedFlightSchedules(),
          loadAllFlightStatusDetailsFromDb(),
        ]);
        if (!active) return;

        if (!hasUserUpdatedFlightStatusRef.current) {
          if (dbStatusDetails.length > 0) {
            setFlightStatusDetails(dbStatusDetails);
          } else {
            const localStatus = loadStoredFlightStatusDetails();
            if (localStatus.length > 0) {
              setFlightStatusDetails((prev) => (prev.length > 0 ? prev : localStatus));
            }
          }
        }

        setSavedSchedules(records);
        const mergedSegs = mergeAllScheduleSegments(records, localSegs);
        if (mergedSegs.length > 0) {
          setStoredScheduleSegments((prev) =>
            prev.length === mergedSegs.length && prev.length > 0 ? prev : mergedSegs
          );
        }
        if (records.length > 0 && !hasUserSelectedScheduleRef.current) {
          const latestSchedule = records[0].data;
          const isSameAsLocal =
            localSched &&
            localSched.date === latestSchedule.date &&
            localSched.segments.length === latestSchedule.segments.length;
          if (!isSameAsLocal) {
            setScheduleData(latestSchedule);
            saveStoredScheduleData(latestSchedule);
          }
        }
      } catch {
        // Fallback to cached flight status details if IndexedDB read fails
        if (active && !hasUserUpdatedFlightStatusRef.current) {
          const localStatus = loadStoredFlightStatusDetails();
          if (localStatus.length > 0) {
            setFlightStatusDetails((prev) => (prev.length > 0 ? prev : localStatus));
          }
        }
      } finally {
        if (active) setIsInitialSchedulesLoading(false);
      }
    };

    void hydrateStoredCachesAndDb();
    return () => {
      active = false;
    };
  }, [mergeAllScheduleSegments]);

  const enrichedScheduleData = useMemo(
    () => enrichScheduleResultWithStatusDetails(scheduleData, flightStatusDetails),
    [scheduleData, flightStatusDetails]
  );

  const enrichedStoredSegments = useMemo(
    () => enrichScheduleSegmentsWithStatusDetails(storedScheduleSegments, flightStatusDetails),
    [storedScheduleSegments, flightStatusDetails]
  );

  const handleScheduleLoaded = useCallback(
    (data: FlightScheduleParseResult | null) => {
      if (data && data.segments.length === 0) {
        return;
      }
      hasUserSelectedScheduleRef.current = true;
      setScheduleData(data);
      const nextAll = saveStoredScheduleData(data);
      setStoredScheduleSegments(nextAll);
      if (data && data.segments.length > 0) {
        const reloadedKeys = new Set(
          data.segments.map((s) =>
            buildScheduleFlightMatchKey(s.flightNumber, s.date, s.origin)
          )
        );
        setDeletedScheduleFlightKeys((prev) => {
          const next = prev.filter((k) => !reloadedKeys.has(k));
          if (next.length !== prev.length) saveDeletedScheduleFlightKeys(next);
          return next;
        });
        void saveFlightScheduleToDb(data)
          .then((records) => {
            setSavedSchedules(records);
            setStoredScheduleSegments(mergeAllScheduleSegments(records, nextAll));
          })
          .catch(() => {});
      }
    },
    [mergeAllScheduleSegments]
  );

  const handleSelectSavedScheduleDate = useCallback(
    (dateKey: string) => {
      const normKey = normalizeDcsScheduleDate(dateKey);
      const target = savedSchedules.find((s) => s.dateKey === normKey);
      if (!target) return;
      hasUserSelectedScheduleRef.current = true;
      setScheduleData(target.data);
      saveStoredScheduleData(target.data);
    },
    [savedSchedules]
  );

  const handleDeleteSavedScheduleDate = useCallback(
    (dateKey: string) => {
      const normKey = normalizeDcsScheduleDate(dateKey);
      void deleteFlightScheduleFromDb(normKey)
        .then((remaining) => {
          setSavedSchedules(remaining);
          setStoredScheduleSegments(
            mergeAllScheduleSegments(remaining, loadStoredScheduleSegments())
          );
          if (
            scheduleData &&
            normalizeDcsScheduleDate(scheduleData.date) === normKey
          ) {
            const nextDefault = remaining[0]?.data || null;
            setScheduleData(nextDefault);
            saveStoredScheduleData(nextDefault);
          }
        })
        .catch(() => {});
    },
    [mergeAllScheduleSegments, scheduleData]
  );

  const handleDeleteScheduleSegment = useCallback(
    (segment: FlightSegment) => {
      if (!scheduleData) return;
      const updated = removeSegmentFromSchedule(scheduleData, segment.id);
      const normKey = normalizeDcsScheduleDate(scheduleData.date);

      const deletedKey = buildScheduleFlightMatchKey(
        segment.flightNumber,
        segment.date,
        segment.origin
      );
      setDeletedScheduleFlightKeys((prev) => {
        if (prev.includes(deletedKey)) return prev;
        const next = [...prev, deletedKey];
        saveDeletedScheduleFlightKeys(next);
        return next;
      });

      const normFn = (fn: string) =>
        (fn || "").trim().toUpperCase().replace(/^KP/, "").replace(/^0+/, "") || "0";
      const targetFn = normFn(segment.flightNumber);
      const targetDate = normalizeDcsScheduleDate(segment.date);
      const targetOrigin = (segment.origin || "").trim().toUpperCase();

      const stillUsedByAnotherSegment = updated.segments.some(
        (s) =>
          normFn(s.flightNumber) === targetFn &&
          normalizeDcsScheduleDate(s.date) === targetDate &&
          (s.origin || "").trim().toUpperCase() === targetOrigin
      );

      if (!stillUsedByAnotherSegment) {
        setFlightStatusDetails((prev) => {
          const next = prev.filter(
            (d) =>
              !(
                normFn(d.flightNumber) === targetFn &&
                normalizeDcsScheduleDate(d.date) === targetDate &&
                (d.origin || "").trim().toUpperCase() === targetOrigin
              )
          );
          if (next.length !== prev.length) {
            saveStoredFlightStatusDetails(next);
          }
          return next;
        });
      }

      if (updated.segments.length === 0) {
        void deleteFlightScheduleFromDb(normKey)
          .then((remaining) => {
            setSavedSchedules(remaining);
            setStoredScheduleSegments(
              mergeAllScheduleSegments(remaining, loadStoredScheduleSegments())
            );
            const nextDefault = remaining[0]?.data || null;
            setScheduleData(nextDefault);
            saveStoredScheduleData(nextDefault);
          })
          .catch(() => {
            setScheduleData(null);
            saveStoredScheduleData(null);
          });
        return;
      }

      hasUserSelectedScheduleRef.current = true;
      setScheduleData(updated);
      const nextAll = saveStoredScheduleData(updated);
      setStoredScheduleSegments(
        mergeAllScheduleSegments(
          savedSchedules.map((rec) =>
            rec.dateKey === normKey ? { ...rec, data: updated } : rec
          ),
          nextAll
        )
      );
      void saveFlightScheduleToDb(updated)
        .then((records) => {
          setSavedSchedules(records);
          setStoredScheduleSegments(mergeAllScheduleSegments(records, nextAll));
        })
        .catch(() => {});
    },
    [mergeAllScheduleSegments, savedSchedules, scheduleData]
  );

  // Manifests State (defaults to the most recent manifest date available in DB)
  const [manifestData, setManifestData] =
    useState<ManifestParseResult | null>(null);
  const [manifestFileMeta, setManifestFileMeta] =
    useState<ManifestFileMeta | null>(null);
  const hasExplicitlyResetManifestRef = useRef<boolean>(false);

  const [requestedManifestFlightId, setRequestedManifestFlightId] = useState<
    string | null
  >(null);
  const [analyticsFlightNumber, setAnalyticsFlightNumber] = useState<string>("");
  const [archiveRefreshNonce, setArchiveRefreshNonce] = useState<number>(0);
  const [isInitialArchiveLoading, setIsInitialArchiveLoading] =
    useState<boolean>(true);
  const [savedRecords, setSavedRecords] = useState<StoredManifestDayRecord[]>([]);
  const savedDaysCount = savedRecords.length;
  const latestManifestDate = savedRecords[0]?.dateKey || "";

  const refreshArchiveCount = useCallback(() => {
    void getAllSavedManifestRecords()
      .then((records) => {
        setSavedRecords(records);
      })
      .catch(() => {})
      .finally(() => {
        setIsInitialArchiveLoading(false);
      });
  }, []);

  useEffect(() => {
    refreshArchiveCount();
  }, [refreshArchiveCount, archiveRefreshNonce]);

  useEffect(() => {
    if (
      savedRecords.length > 0 &&
      manifestData === null &&
      !hasExplicitlyResetManifestRef.current
    ) {
      const latest = savedRecords[0];
      setManifestData(latest.data);
      setManifestFileMeta({
        name: `${latest.sourceFileName} (Archive ${latest.dateKey})`,
        size: 0,
        uploadedAt: new Date(latest.savedAt).toLocaleString(locale),
        linesCount: latest.data.totalFlights,
      });
    }
  }, [savedRecords, manifestData, locale]);

  const handleManifestLoaded = useCallback(
    (data: ManifestParseResult | null, meta: ManifestFileMeta | null) => {
      if (data === null) {
        hasExplicitlyResetManifestRef.current = true;
      } else {
        hasExplicitlyResetManifestRef.current = false;
      }
      setManifestData(data);
      setManifestFileMeta(meta);
    },
    []
  );

  const handleSavedToDb = useCallback(() => {
    setArchiveRefreshNonce((n) => n + 1);
  }, []);

  const handleFlightStatusLoaded = useCallback((next: FlightStatusDetail[]) => {
    hasUserUpdatedFlightStatusRef.current = true;
    setFlightStatusDetails(next);
  }, []);

  const handleUpsertFlightStatusDetail = useCallback(
    (updated: FlightStatusDetail) => {
      hasUserUpdatedFlightStatusRef.current = true;
      setFlightStatusDetails((prev) => {
        const next = upsertFlightStatusDetail(prev, updated);
        saveStoredFlightStatusDetails(next);
        return next;
      });
    },
    []
  );

  const handleRemoveManualFlightStatusDetail = useCallback((id: string) => {
    hasUserUpdatedFlightStatusRef.current = true;
    setFlightStatusDetails((prev) => {
      const next = removeFlightStatusDetailById(prev, id);
      saveStoredFlightStatusDetails(next);
      return next;
    });
  }, []);

  const hasLoadedEmdRef = useRef<boolean>(false);
  const hasLoadedBagRef = useRef<boolean>(false);
  const hasLoadedTicketRef = useRef<boolean>(false);

  const needsEmdData =
    activeTab === "emd-management" ||
    activeTab === "bag-excess" ||
    activeTab === "ticket-revenue" ||
    activeTab === "analytics" ||
    renderedTab === "emd-management" ||
    renderedTab === "bag-excess" ||
    renderedTab === "ticket-revenue" ||
    renderedTab === "analytics";
  const needsBagData = activeTab === "bag-excess" || renderedTab === "bag-excess";
  const needsTicketData =
    activeTab === "ticket-revenue" || renderedTab === "ticket-revenue";

  const [emdDetailsMap, setEmdDetailsMap] = useState<
    Record<string, EmdDocumentDetail>
  >({});

  useEffect(() => {
    if (!needsEmdData || hasLoadedEmdRef.current) return;
    hasLoadedEmdRef.current = true;
    const localEmd = loadStoredEmdDetails();
    if (Object.keys(localEmd).length > 0) {
      setEmdDetailsMap((prev) => (Object.keys(prev).length > 0 ? prev : localEmd));
    }
  }, [needsEmdData]);

  const handleImportEmdDetails = useCallback((emds: EmdDocumentDetail[]) => {
    hasLoadedEmdRef.current = true;
    setEmdDetailsMap((prev) => {
      const next = upsertEmdDetails(prev, emds);
      saveStoredEmdDetails(next);
      return next;
    });
  }, []);

  const handleClearEmdDetails = useCallback(() => {
    hasLoadedEmdRef.current = true;
    clearStoredEmdDetails();
    setEmdDetailsMap({});
  }, []);

  const [bagDetailsMap, setBagDetailsMap] = useState<
    Record<string, PnrBagCheckinRecord>
  >({});

  useEffect(() => {
    if (!needsBagData || hasLoadedBagRef.current) return;
    hasLoadedBagRef.current = true;
    const localBag = loadStoredBagDetails();
    if (Object.keys(localBag).length > 0) {
      setBagDetailsMap((prev) => (Object.keys(prev).length > 0 ? prev : localBag));
    }
  }, [needsBagData]);

  const handleImportBagDetails = useCallback(
    (records: PnrBagCheckinRecord[]) => {
      hasLoadedBagRef.current = true;
      setBagDetailsMap((prev) => {
        const next = upsertBagDetails(prev, records);
        saveStoredBagDetails(next);
        return next;
      });
    },
    []
  );

  const handleClearBagDetails = useCallback(() => {
    hasLoadedBagRef.current = true;
    clearStoredBagDetails();
    setBagDetailsMap({});
  }, []);

  const [ticketDetailsMap, setTicketDetailsMap] = useState<
    Record<string, TicketVcrDetail>
  >({});

  useEffect(() => {
    if (!needsTicketData || hasLoadedTicketRef.current) return;
    hasLoadedTicketRef.current = true;
    const localTickets = loadStoredTicketDetails();
    if (Object.keys(localTickets).length > 0) {
      setTicketDetailsMap((prev) =>
        Object.keys(prev).length > 0 ? prev : localTickets
      );
    }
  }, [needsTicketData]);

  const handleImportTicketDetails = useCallback((tickets: TicketVcrDetail[]) => {
    hasLoadedTicketRef.current = true;
    setTicketDetailsMap((prev) => {
      const next = upsertTicketDetails(prev, tickets);
      saveStoredTicketDetails(next);
      return next;
    });
  }, []);

  const handleClearTicketDetails = useCallback(() => {
    hasLoadedTicketRef.current = true;
    clearStoredTicketDetails();
    setTicketDetailsMap({});
  }, []);

  const scheduleFilterIndex = useMemo(() => {
    const scheduleDates = new Set<string>();
    const scheduledFlightKeys = new Set<string>();
    const deletedKeys = new Set<string>(deletedScheduleFlightKeys);

    const activeDate = scheduleData?.date
      ? normalizeDcsScheduleDate(scheduleData.date)
      : "";
    if (activeDate && scheduleData && scheduleData.segments.length > 0) {
      scheduleDates.add(activeDate);
    }
    for (const rec of savedSchedules) {
      if (rec.data.segments.length > 0) {
        const dk = normalizeDcsScheduleDate(rec.dateKey);
        if (dk) scheduleDates.add(dk);
      }
    }
    for (const s of storedScheduleSegments) {
      const dk = normalizeDcsScheduleDate(s.date);
      if (dk) scheduleDates.add(dk);
      scheduledFlightKeys.add(
        buildScheduleFlightMatchKey(s.flightNumber, s.date, s.origin)
      );
    }
    if (scheduleData) {
      for (const s of scheduleData.segments) {
        const dk = normalizeDcsScheduleDate(s.date);
        if (dk) scheduleDates.add(dk);
        scheduledFlightKeys.add(
          buildScheduleFlightMatchKey(s.flightNumber, s.date, s.origin)
        );
      }
    }

    return { scheduleDates, scheduledFlightKeys, deletedKeys };
  }, [deletedScheduleFlightKeys, scheduleData, storedScheduleSegments, savedSchedules]);

  const isManifestFlightAllowedBySchedule = useCallback(
    (fl: ManifestFlight, fallbackDate?: string) => {
      const effectiveDate = normalizeDcsScheduleDate(fl.date || fallbackDate || "");
      const key = buildScheduleFlightMatchKey(
        fl.flightNumber,
        effectiveDate,
        fl.origin
      );
      if (scheduleFilterIndex.deletedKeys.has(key)) return false;
      if (
        effectiveDate &&
        scheduleFilterIndex.scheduleDates.has(effectiveDate) &&
        !scheduleFilterIndex.scheduledFlightKeys.has(key)
      ) {
        return false;
      }
      return true;
    },
    [scheduleFilterIndex]
  );

  const effectiveSavedRecords = useMemo<StoredManifestDayRecord[]>(() => {
    const out: StoredManifestDayRecord[] = [];
    for (const rec of savedRecords) {
      const filtered = rec.data.flights.filter((fl) =>
        isManifestFlightAllowedBySchedule(fl, rec.dateKey)
      );
      if (filtered.length === rec.data.flights.length) {
        out.push(rec);
      } else if (filtered.length > 0) {
        out.push({
          ...rec,
          data: {
            ...aggregateManifestFlights(filtered),
            manifestDate: rec.data.manifestDate || rec.dateKey,
          },
        });
      }
    }
    return out;
  }, [savedRecords, isManifestFlightAllowedBySchedule]);

  const effectiveManifestData = useMemo<ManifestParseResult | null>(() => {
    if (!manifestData) return null;
    const filtered = manifestData.flights.filter((fl) =>
      isManifestFlightAllowedBySchedule(fl, manifestData.manifestDate)
    );
    if (filtered.length === manifestData.flights.length) {
      return manifestData;
    }
    const aggregated = aggregateManifestFlights(filtered);
    return {
      ...aggregated,
      manifestDate: aggregated.manifestDate || manifestData.manifestDate,
    };
  }, [manifestData, isManifestFlightAllowedBySchedule]);

  const allArchiveFlights = useMemo<ManifestFlight[]>(() => {
    const byId = new Map<string, ManifestFlight>();
    for (const rec of effectiveSavedRecords) {
      for (const fl of rec.data.flights) {
        if (!byId.has(fl.id)) byId.set(fl.id, fl);
      }
    }
    if (effectiveManifestData) {
      for (const fl of effectiveManifestData.flights) {
        byId.set(fl.id, fl);
      }
    }
    return Array.from(byId.values());
  }, [effectiveSavedRecords, effectiveManifestData]);

  const { enrichedMap: enrichedEmdDetailsMap } = useTktDocumentsEmdMap(
    emdDetailsMap,
    needsEmdData ? allArchiveFlights : EMPTY_ARCHIVE_FLIGHTS
  );

  const {
    enrichedMap: enrichedTicketDetailsMap,
    isLoading: isLoadingTicketDetails,
  } = useTktDocumentsTicketMap(
    ticketDetailsMap,
    needsTicketData ? allArchiveFlights : EMPTY_ARCHIVE_FLIGHTS
  );

  const [isQuickSearchOpen, setIsQuickSearchOpen] = useState(false);

  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsQuickSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  const handleOpenAnalytics = useCallback(
    (flightNumber?: string) => {
      setAnalyticsFlightNumber(flightNumber || "");
      setActiveTab("analytics");
    },
    [setActiveTab]
  );

  const handleOpenManifestFlight = useCallback(
    (flightId: string) => {
      setRequestedManifestFlightId(flightId);
      setActiveTab("manifest");
    },
    [setActiveTab]
  );

  const navItems: Array<{
    id: OpsTab;
    label: string;
    subtitle: string;
    renderIcon: (isActive: boolean) => React.ReactNode;
  }> = useMemo(
    () => [
      {
        id: "analytics",
        label: "Dashboard",
        subtitle: latestManifestDate
          ? `${latestManifestDate} · ${pick("Statistiques", "Analytics")}`
          : pick("Statistiques & Analyses", "Statistics & Analytics"),
        renderIcon: (isActive) => (
          <Dashboard3DIcon active={isActive} className="w-8 h-8 shrink-0" />
        ),
      },
      {
        id: "schedule",
        label: "Flight Schedule",
        subtitle: scheduleData
          ? `${scheduleData.date} · ${scheduleData.kpOperatedSegmentsCount} KP`
          : pick("Programme des vols", "Flight Schedule"),
        renderIcon: (isActive) => (
          <Schedule3DIcon active={isActive} className="w-8 h-8 shrink-0" />
        ),
      },
      {
        id: "manifest",
        label: "Flights Manifest",
        subtitle: effectiveManifestData
          ? `${effectiveManifestData.manifestDate || latestManifestDate || "DCS"} · ${effectiveManifestData.totalFlights} ${pick("vols", "flt")}`
          : savedDaysCount > 0
          ? `${latestManifestDate} · ${savedDaysCount}j`
          : pick("Manifestes DCS", "All Manifests"),
        renderIcon: (isActive) => (
          <Manifest3DIcon active={isActive} className="w-8 h-8 shrink-0" />
        ),
      },
      {
        id: "emd-management",
        label: pick("Ancilliaries", "Ancilliaries"),
        subtitle: pick("Audit et Analyse financière des EMDs", "EMD Audit & Financial Study"),
        renderIcon: (isActive) => (
          <EmdManagement3DIcon active={isActive} className="w-8 h-8 shrink-0" />
        ),
      },
      {
        id: "bag-excess",
        label: "Bags",
        subtitle: pick("Audit Bagages & Excédents", "Baggage & Excess Audit"),
        renderIcon: (isActive) => (
          <BagExcess3DIcon active={isActive} className="w-8 h-8 shrink-0" />
        ),
      },
      {
        id: "ticket-revenue",
        label: "Ticket & Revenu",
        subtitle: pick("Revenus Billets & Taxes", "Ticket Revenue & Taxes"),
        renderIcon: (isActive) => (
          <TicketRevenue3DIcon active={isActive} className="w-8 h-8 shrink-0" />
        ),
      },
      {
        id: "refund-protect",
        label: pick("Refund Protect", "Refund Protect"),
        subtitle: pick("Assurance Annulation EMD", "EMD Cancellation Insurance"),
        renderIcon: (isActive) => (
          <RefundProtect3DIcon active={isActive} className="w-8 h-8 shrink-0" />
        ),
      },
      {
        id: "agents",
        label: "Agents",
        subtitle: pick("Répertoire EPR & Analytiques 3D", "EPR Agents & 3D Analytics"),
        renderIcon: (isActive) => (
          <Agents3DIcon active={isActive} className="w-8 h-8 shrink-0" />
        ),
      },
    ],
    [latestManifestDate, scheduleData, effectiveManifestData, savedDaysCount, pick]
  );

  const activeNavMeta =
    navItems.find((item) => item.id === activeTab) || navItems[0];

  const renderSidebarContent = (collapsed: boolean, isMobileDrawer = false) => (
    <div className="flex flex-col justify-between h-full">
      <div className="flex-1 flex flex-col min-h-0">
        {/* Sidebar Header: Brand + Aesthetic 3D Collapse / Close Toggle */}
        <div
          className={`border-b border-[#4C2812] flex items-center shrink-0 ${
            collapsed ? "flex-col gap-2 py-2.5 px-2" : "justify-between gap-2 px-3.5 py-2.5"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/assets/aistudio/image_logo_4528d090.png"
              alt="ASKY"
              className="h-9 w-auto object-contain bg-white rounded-lg p-1 shrink-0"
            />
            {!collapsed && (
              <span className="font-extrabold text-[#F7BA42] text-sm tracking-tight whitespace-nowrap truncate">
                ASKY Ops
              </span>
            )}
          </div>

          {isMobileDrawer ? (
            <button
              type="button"
              onClick={() => setIsMobileSidebarOpen(false)}
              className="p-1.5 rounded-xl bg-[#4C2812]/70 hover:bg-[#4C2812] text-[#F7BA42] cursor-pointer transition shrink-0"
              title={pick("Fermer le menu", "Close sidebar")}
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              className="p-1 rounded-xl hover:bg-[#4C2812]/70 cursor-pointer transition-transform hover:scale-105 shrink-0"
              title={
                collapsed
                  ? pick("Déplier le menu", "Expand sidebar")
                  : pick("Plier le menu", "Collapse sidebar")
              }
            >
              <SidebarToggle3DIcon collapsed={collapsed} className="w-6 h-6" />
            </button>
          )}
        </div>

        {/* Navigation Links (Tightened Spacing + Larger 3D Icons) */}
        <nav className="px-2.5 py-2 space-y-1 flex-1 overflow-y-auto" aria-label="ASKY Operations Navigation">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                title={`${item.label} — ${item.subtitle}`}
                className={`w-full rounded-xl transition-all cursor-pointer flex items-center ${
                  collapsed ? "justify-center px-2 py-1.5" : "gap-2.5 px-3 py-1.5 text-left"
                } ${
                  isActive
                    ? "bg-[#E89C1D] text-[#1F1209] shadow-sm font-bold"
                    : "text-[#F3E9D8] hover:bg-[#4C2812] hover:text-[#F7BA42]"
                }`}
              >
                <span className="shrink-0">{item.renderIcon(isActive)}</span>
                {!collapsed && (
                  <span className="text-xs font-semibold leading-tight whitespace-nowrap truncate">
                    {item.label}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom Main Menu Button (pinned at the end of the sidebar) */}
      <div className="mt-auto p-2 border-t border-[#4C2812] shrink-0">
        <button
          type="button"
          onClick={() => {
            setIsMobileSidebarOpen(false);
            navigate("/");
          }}
          title={collapsed ? pick("Menu Principal", "Main Menu") : undefined}
          className={`w-full rounded-xl py-2 transition-colors cursor-pointer flex items-center text-xs font-semibold text-[#DECAB1] hover:text-[#F7BA42] hover:bg-[#4C2812] group ${
            collapsed ? "justify-center px-2" : "gap-2.5 px-3"
          }`}
        >
          <MainMenu3DIcon className="w-6 h-6 shrink-0 group-hover:-translate-x-0.5 transition-transform" />
          {!collapsed && (
            <span className="whitespace-nowrap truncate">
              {pick("Menu Principal", "Main Menu")}
            </span>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <PageWrapper className="w-full flex-1 flex">
      {/* Mobile Slide-Over Drawer */}
      <AnimatePresence>
        {isMobileSidebarOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileSidebarOpen(false)}
              className="fixed inset-0 bg-[#140B05]/65 backdrop-blur-[2px]"
            />
            <motion.aside
              initial={{ x: -240 }}
              animate={{ x: 0 }}
              exit={{ x: -240 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="relative z-10 w-56 max-w-[78vw] h-full bg-[#321B0A] dark:bg-[#1F1209] border-r border-[#4C2812] rounded-tr-2xl shadow-2xl"
            >
              {renderSidebarContent(false, true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      <div className="flex w-full items-start">
        {/* Desktop Full-Height Flush-Left & Flush-Bottom Collapsible Sidebar (Rounded Right Corners) */}
        <aside
          className={`hidden md:flex flex-col shrink-0 sticky top-0 h-screen bg-[#321B0A] dark:bg-[#1F1209] border-r border-[#4C2812] rounded-tr-2xl rounded-br-none shadow-lg overflow-hidden transition-all duration-200 z-40 ${
            isSidebarCollapsed ? "w-[68px]" : "w-56"
          }`}
        >
          {renderSidebarContent(isSidebarCollapsed, false)}
        </aside>

        {/* Main Workspace Column */}
        <div className="flex-1 min-w-0 flex flex-col p-2.5 sm:p-4 pb-24 sm:pb-24 space-y-4">
          {/* Rounded Compact Top Navbar (Theme & Language toggles stay in place) */}
          <header className="bg-white/95 dark:bg-[#1F1209]/95 backdrop-blur-md border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl px-4 py-2.5 flex items-center justify-between gap-3 sticky top-2.5 z-30 shadow-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setIsMobileSidebarOpen(true)}
                className="md:hidden p-1.5 rounded-xl bg-[#FAF7F2] dark:bg-[#2A180D] border border-[#E6D7C3] dark:border-[#4C2812] text-[#4C2812] dark:text-[#F7BA42] cursor-pointer shrink-0"
                title={pick("Ouvrir le menu", "Open navigation menu")}
              >
                <Menu className="w-4 h-4" />
              </button>

              <span className="font-extrabold text-[#4C2812] dark:text-[#F7BA42] text-sm truncate whitespace-nowrap">
                {activeNavMeta.label}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsQuickSearchOpen(true)}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#FAF7F2] dark:bg-[#2A180D] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] border border-[#E6D7C3] dark:border-[#5C351B] text-[#6E472B] dark:text-[#DECAB1] text-xs font-semibold transition cursor-pointer"
                title={pick("Recherche rapide (Ctrl+K)", "Quick search (Ctrl+K)")}
              >
                <Search className="w-3.5 h-3.5 text-[#8C5214] dark:text-[#F7BA42]" />
                <span className="hidden sm:inline">
                  {pick("Rechercher...", "Search...")}
                </span>
                <kbd className="hidden md:inline-flex items-center px-1.5 py-0.5 rounded bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] text-[10px] font-mono text-[#8C5214] dark:text-[#F7BA42]">
                  Ctrl K
                </kbd>
              </button>
              <ThemeToggleButton />
              <LanguageToggleButton />
            </div>
          </header>

          {/* Main Tab Content */}
          <div className="flex-1">
            {(renderedTab !== activeTab ||
              isStorageHydrating ||
              (activeTab === "schedule"
                ? isInitialSchedulesLoading
                : isInitialArchiveLoading)) && (
              <PageLoader
                variant="fullscreen"
                className={isSidebarCollapsed ? "md:left-[68px]" : "md:left-56"}
                label={pick(
                  `Chargement de ${activeNavMeta.label}...`,
                  `Loading ${activeNavMeta.label}...`
                )}
              />
            )}

            {renderedTab === activeTab &&
              !isStorageHydrating &&
              !(activeTab === "schedule"
                ? isInitialSchedulesLoading
                : isInitialArchiveLoading) && (
                <ErrorBoundary
                  key={renderedTab}
                  title={pick(
                    `Erreur lors du chargement de ${activeNavMeta.label}`,
                    `Failed to load ${activeNavMeta.label}`
                  )}
                  description={pick(
                    "Une erreur est survenue pendant l'affichage de cette section. Vous pouvez réessayer sans perdre vos données.",
                    "An unexpected error occurred while rendering this section. You can retry without losing your data."
                  )}
                  retryLabel={pick("Réessayer", "Retry")}
                  resetLabel={pick("Retour au tableau de bord", "Back to dashboard")}
                  onReset={() => setActiveTab("analytics")}
                >
                  <Suspense
                    fallback={
                      <PageLoader
                        variant="fullscreen"
                        className={isSidebarCollapsed ? "md:left-[68px]" : "md:left-56"}
                        label={pick(
                          `Chargement de ${activeNavMeta.label}...`,
                          `Loading ${activeNavMeta.label}...`
                        )}
                      />
                    }
                  >
                  <motion.div
                    key={renderedTab}
                    initial={{ opacity: 0.96, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.16, ease: "easeOut" }}
                  >
                    {renderedTab === "analytics" ? (
                      <FlightAnalyticsDashboardView
                        savedRecords={effectiveSavedRecords}
                        activeManifest={effectiveManifestData}
                        flightStatusDetails={flightStatusDetails}
                        scheduleData={enrichedScheduleData}
                        storedScheduleSegments={enrichedStoredSegments}
                        focusedFlightNumber={analyticsFlightNumber}
                        onGoToManifestUpload={() => setActiveTab("manifest")}
                        onGoToSchedule={() => setActiveTab("schedule")}
                        activeLens={analyticsLens}
                        onChangeLens={handleChangeAnalyticsLens}
                      />
                    ) : renderedTab === "schedule" ? (
                      <ScheduledFlightsViewer
                        scheduleData={enrichedScheduleData}
                        onScheduleLoaded={handleScheduleLoaded}
                        flightStatusDetails={flightStatusDetails}
                        onFlightStatusLoaded={handleFlightStatusLoaded}
                        onUpsertFlightStatusDetail={handleUpsertFlightStatusDetail}
                        onRemoveManualFlightStatusDetail={handleRemoveManualFlightStatusDetail}
                        savedSchedules={savedSchedules}
                        onSelectSavedScheduleDate={handleSelectSavedScheduleDate}
                        onDeleteSavedScheduleDate={handleDeleteSavedScheduleDate}
                        onDeleteSegment={handleDeleteScheduleSegment}
                        manifestFlights={
                          allArchiveFlights.length > 0
                            ? allArchiveFlights
                            : effectiveManifestData?.flights || []
                        }
                      />
                    ) : renderedTab === "emd-management" ? (
                      <EmdManagementModule
                        parsedResult={effectiveManifestData}
                        allArchiveFlights={allArchiveFlights}
                        emdDetailsMap={enrichedEmdDetailsMap}
                        onImportEmdDetails={handleImportEmdDetails}
                        onClearEmdDetails={handleClearEmdDetails}
                      />
                    ) : renderedTab === "bag-excess" ? (
                      <BagExcessModule
                        savedRecords={effectiveSavedRecords}
                        activeManifest={effectiveManifestData}
                        allArchiveFlights={allArchiveFlights}
                        bagDetailsMap={bagDetailsMap}
                        onImportBagDetails={handleImportBagDetails}
                        onClearBagDetails={handleClearBagDetails}
                        emdDetailsMap={enrichedEmdDetailsMap}
                      />
                    ) : renderedTab === "ticket-revenue" ? (
                      <TicketRevenueModule
                        savedRecords={effectiveSavedRecords}
                        activeManifest={effectiveManifestData}
                        allArchiveFlights={allArchiveFlights}
                        ticketDetailsMap={enrichedTicketDetailsMap}
                        onImportTicketDetails={handleImportTicketDetails}
                        onClearTicketDetails={handleClearTicketDetails}
                        emdDetailsMap={enrichedEmdDetailsMap}
                        isLoadingTicketDetails={isLoadingTicketDetails}
                      />
                    ) : renderedTab === "refund-protect" ? (
                      <RefundProtectModule />
                    ) : renderedTab === "agents" ? (
                      <AgentsModule
                        activeSubPage={agentsSubPage}
                        onChangeSubPage={handleChangeAgentsSubPage}
                      />
                    ) : (
                      <FlightManifestUploader
                        scheduleData={enrichedScheduleData}
                        storedScheduleSegments={enrichedStoredSegments}
                        onScheduleLoaded={handleScheduleLoaded}
                        flightStatusDetails={flightStatusDetails}
                        onUpsertFlightStatusDetail={handleUpsertFlightStatusDetail}
                        onRemoveManualFlightStatusDetail={handleRemoveManualFlightStatusDetail}
                        manifestData={effectiveManifestData}
                        manifestFileMeta={manifestFileMeta}
                        onManifestLoaded={handleManifestLoaded}
                        requestedFlightId={requestedManifestFlightId}
                        onRequestedFlightConsumed={() =>
                          setRequestedManifestFlightId(null)
                        }
                        onOpenAnalytics={handleOpenAnalytics}
                        onSavedToDb={handleSavedToDb}
                        activeSubPage={manifestSubPage}
                        onChangeSubPage={handleChangeManifestSubPage}
                        selectedFlightId={manifestFlightId}
                        onChangeSelectedFlightId={handleChangeManifestFlightId}
                        onOpenEmdAudit={() => setActiveTab("emd-management")}
                        savedRecords={effectiveSavedRecords}
                      />
                    )}
                  </motion.div>
                </Suspense>
                </ErrorBoundary>
              )}
          </div>
        </div>
      </div>

      {/* Corporate Solid Fixed Footer starting right after the sidebar */}
      <footer
        id="app-footer"
        className={`fixed bottom-0 left-0 right-0 z-30 bg-[#321B0A]/95 dark:bg-[#0D0703]/95 backdrop-blur-md border-t border-[#4C2812] py-3 px-4 sm:px-6 text-center text-[#E6D7C3] shadow-[0_-4px_16px_rgba(50,27,10,0.2)] transition-all duration-200 ${
          isSidebarCollapsed ? "md:left-[68px]" : "md:left-56"
        }`}
      >
        <div className="w-full flex flex-col md:flex-row items-center justify-between text-xs gap-2 px-1">
          <p className="font-semibold text-[#F3E9D8]">© 2026 ASKY Airlines · Station Sales Audit & Flight Operations</p>
          <div className="flex items-center gap-4 text-[#DECAB1]">
            <span>Privacy</span>
            <span>·</span>
            <span>Audit Terms</span>
            <span>·</span>
            <span className="text-[#F7BA42] font-bold">v5.0</span>
          </div>
        </div>
      </footer>

      {isQuickSearchOpen && (
        <Suspense fallback={null}>
          <GlobalQuickSearchModal
            isOpen={isQuickSearchOpen}
            onClose={() => setIsQuickSearchOpen(false)}
            flights={allArchiveFlights}
            onNavigateTab={setActiveTab}
            onOpenManifestFlight={handleOpenManifestFlight}
            onOpenAnalyticsFlight={handleOpenAnalytics}
          />
        </Suspense>
      )}
    </PageWrapper>
  );
};
