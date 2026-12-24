/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { idbGetItem, idbRemoveItem, idbSetItem } from "./idbStorage";
import {
  AgentEprParseResult,
  AgentEprRecord,
  AgentEprStationSummary,
  AgentStatusCode,
} from "../types";

const STORAGE_KEY = "kp_epr_agents_v2";
const LEGACY_STORAGE_KEYS = ["kp_epr_agents_v1", "kp_epr_agents_cleared_v1"];
export const AGENT_DIRECTORY_UPDATED_EVENT = "kp-agents-updated";

export interface AgentLookupIndex {
  byComposite: Map<string, AgentEprRecord>;
  byAgentIdFull: Map<string, AgentEprRecord>;
  byAgentIdNumeric: Map<string, AgentEprRecord>;
  totalAgents: number;
}

const EMPTY_RESULT: AgentEprParseResult = {
  agents: [],
  stations: [],
  totalCount: 0,
  duplicatesRemoved: 0,
  extractedDateSummary: "",
  importedAt: "",
};

let cachedDirectory: AgentEprParseResult | null = null;
let cachedIndex: AgentLookupIndex | null = null;

function notifyDirectoryUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AGENT_DIRECTORY_UPDATED_EVENT));
  }
}

export function buildAgentLookupIndex(
  agents: AgentEprRecord[]
): AgentLookupIndex {
  const byComposite = new Map<string, AgentEprRecord>();
  const byAgentIdFull = new Map<string, AgentEprRecord>();
  const byAgentIdNumeric = new Map<string, AgentEprRecord>();

  for (const agent of agents) {
    const compKey = `${agent.station}${agent.signIn}`.toUpperCase();
    const prevComp = byComposite.get(compKey);
    // Prefer Active ('A') if same (station, signIn) exists
    if (!prevComp || (prevComp.status !== "A" && agent.status === "A")) {
      byComposite.set(compKey, agent);
    }

    const fullKey = agent.agentIdFull.toUpperCase();
    const prevFull = byAgentIdFull.get(fullKey);
    if (!prevFull || (prevFull.status !== "A" && agent.status === "A")) {
      byAgentIdFull.set(fullKey, agent);
    }

    const numKey = agent.agentIdNumeric.toUpperCase();
    const prevNum = byAgentIdNumeric.get(numKey);
    if (!prevNum || (prevNum.status !== "A" && agent.status === "A")) {
      byAgentIdNumeric.set(numKey, agent);
    }
  }

  return {
    byComposite,
    byAgentIdFull,
    byAgentIdNumeric,
    totalAgents: agents.length,
  };
}

function splitDutyTokens(dutyCodes: string): string[] {
  const clean = dutyCodes.trim();
  if (!clean) return [];
  return Array.from(new Set(clean.split("").filter((ch) => ch.trim() !== "")));
}

/**
 * Parses Sabre H*CST<STATION> EPR list file into structured AgentEprRecord entries.
 * Handles 17-char agent names adjacent to column 30 ('A'|'I') without spaces.
 */
export function parseEprListFile(
  rawText: string,
  sourceFileName?: string
): AgentEprParseResult {
  const lines = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");

  let currentStation = "";
  let currentDate = "";
  let currentTime = "";
  let currentTz = "CST";
  let currentStationSummary: AgentEprStationSummary | null = null;

  const stationSummaries: AgentEprStationSummary[] = [];
  const dedupedAgentsMap = new Map<string, AgentEprRecord>();
  const seenStationBlocks = new Set<string>();
  let duplicatesRemoved = 0;

  for (const rawLine of lines) {
    if (!rawLine || !rawLine.trim()) continue;
    const trimmed = rawLine.trim();

    // Command line e.g. H*CSTHDQ
    const cmdMatch = trimmed.match(/^H\*CST([A-Z0-9]{3})$/i);
    if (cmdMatch) {
      currentStation = cmdMatch[1].toUpperCase();
      continue;
    }

    // Station header line e.g. HDQ    12OCT26 0958A CST
    const headerMatch = trimmed.match(
      /^([A-Z0-9]{3})\s+(\d{2}[A-Z]{3}\d{2})\s+(\d{4}[AP]?)\s+([A-Z]{2,5})$/i
    );
    if (headerMatch) {
      currentStation = headerMatch[1].toUpperCase();
      currentDate = headerMatch[2].toUpperCase();
      currentTime = headerMatch[3].toUpperCase();
      currentTz = headerMatch[4].toUpperCase();

      if (!seenStationBlocks.has(currentStation)) {
        seenStationBlocks.add(currentStation);
        currentStationSummary = {
          station: currentStation,
          extractedDate: currentDate,
          extractedTime: currentTime,
          extractedTz: currentTz,
          declaredTotalCount: 0,
          parsedCount: 0,
        };
        stationSummaries.push(currentStationSummary);
      } else {
        currentStationSummary =
          stationSummaries.find((s) => s.station === currentStation) || null;
      }
      continue;
    }

    // Column header
    if (/^AGENT\s+ID\s+NAME/i.test(trimmed)) {
      continue;
    }

    // Footer e.g. TOTAL CNT - 0532
    const totalMatch = trimmed.match(/^TOTAL\s+CNT\s*-\s*(\d+)$/i);
    if (totalMatch) {
      if (currentStationSummary) {
        currentStationSummary.declaredTotalCount = parseInt(totalMatch[1], 10);
      }
      continue;
    }

    if (!currentStation) continue;

    // Agent data row:
    // Fixed column alignment check: index 30 is ST ('A' | 'I')
    let agentIdNumeric = "";
    let agencyCode = "";
    let initialMarker = "";
    let name = "";
    let status: AgentStatusCode | null = null;
    let signIn = "";
    let gr = "";
    let ofc = "";
    let areaFlag = "";
    let scr = "";
    let dutyCodes = "";

    const hasFixedStatusCol =
      rawLine.length >= 34 &&
      (rawLine[30] === "A" || rawLine[30] === "I") &&
      /^\s*\d+[A-Z]+/.test(rawLine.slice(0, 14));

    if (hasFixedStatusCol) {
      const leftPart = rawLine.slice(0, 30);
      const leftMatch = leftPart.match(
        /^\s*(\d+)([A-Z]+)\s+([A-Z0-9]{1,4})\s+(.+?)\s*$/i
      );
      const rightPart = rawLine.slice(31);
      const rightMatch = rightPart.match(
        /^\s+([A-Z0-9]{1,5})\s+(\d+)\s+(\d{4})\s([A-Z ])\s(\d{3})\s*(.*)$/i
      );

      if (leftMatch && rightMatch) {
        agentIdNumeric = leftMatch[1];
        agencyCode = leftMatch[2].toUpperCase();
        initialMarker = leftMatch[3].toUpperCase();
        name = leftMatch[4].trim().replace(/\s+/g, " ");
        status = rawLine[30] as AgentStatusCode;
        signIn = rightMatch[1].toUpperCase();
        gr = rightMatch[2];
        ofc = rightMatch[3];
        areaFlag = rightMatch[4].trim().toUpperCase();
        scr = rightMatch[5];
        dutyCodes = (rightMatch[6] || "").trim();
      }
    }

    // Flexible regex fallback if fixed column spacing differs
    if (!status) {
      const flexMatch = rawLine.match(
        /^\s*(\d+)([A-Z]+)\s+([A-Z0-9]{1,4})\s+(.+?)\s+([AI])\s+([A-Z0-9]{1,5})\s+(\d+)\s+(\d{4})\s+(?:([A-Z])\s+)?(\d{3})\s*(.*)$/i
      );
      if (flexMatch) {
        agentIdNumeric = flexMatch[1];
        agencyCode = flexMatch[2].toUpperCase();
        initialMarker = flexMatch[3].toUpperCase();
        name = flexMatch[4].trim().replace(/\s+/g, " ");
        status = flexMatch[5].toUpperCase() as AgentStatusCode;
        signIn = flexMatch[6].toUpperCase();
        gr = flexMatch[7];
        ofc = flexMatch[8];
        areaFlag = (flexMatch[9] || "").trim().toUpperCase();
        scr = flexMatch[10];
        dutyCodes = (flexMatch[11] || "").trim();
      }
    }

    if (!status || !agentIdNumeric || !signIn) continue;

    const agentIdFull = `${agentIdNumeric}${agencyCode}`;
    const uniqueId = `${currentStation}|${agentIdFull}|${signIn}`;

    if (dedupedAgentsMap.has(uniqueId)) {
      duplicatesRemoved++;
      continue;
    }

    const record: AgentEprRecord = {
      id: uniqueId,
      station: currentStation,
      extractedDate: currentDate,
      extractedTime: currentTime,
      extractedTz: currentTz,
      agentIdFull,
      agentIdNumeric,
      agencyCode,
      isExternalAgency: agencyCode !== "KP",
      initialMarker,
      name,
      status,
      signIn,
      compositeSignIn: `${currentStation}${signIn}`,
      gr,
      ofc,
      areaFlag,
      scr,
      dutyCodes,
      dutyCodeTokens: splitDutyTokens(dutyCodes),
    };

    dedupedAgentsMap.set(uniqueId, record);
    if (currentStationSummary) {
      currentStationSummary.parsedCount += 1;
    }
  }

  const agents = Array.from(dedupedAgentsMap.values());
  const dateSet = Array.from(
    new Set(
      stationSummaries
        .map((s) =>
          [s.extractedDate, s.extractedTime, s.extractedTz]
            .filter(Boolean)
            .join(" ")
        )
        .filter(Boolean)
    )
  );

  return {
    agents,
    stations: stationSummaries,
    totalCount: agents.length,
    duplicatesRemoved,
    extractedDateSummary: dateSet.join(" · "),
    sourceFileName,
    importedAt: new Date().toISOString(),
  };
}

export function loadStoredAgentDirectory(): AgentEprParseResult {
  if (cachedDirectory) return cachedDirectory;
  if (typeof window === "undefined") return EMPTY_RESULT;

  try {
    for (const legacyKey of LEGACY_STORAGE_KEYS) {
      idbRemoveItem(legacyKey);
    }

    const raw = idbGetItem(STORAGE_KEY);
    if (!raw) {
      cachedDirectory = EMPTY_RESULT;
      cachedIndex = buildAgentLookupIndex([]);
      return cachedDirectory;
    }
    const parsed = JSON.parse(raw) as AgentEprParseResult;
    if (!parsed || !Array.isArray(parsed.agents)) {
      cachedDirectory = EMPTY_RESULT;
      cachedIndex = buildAgentLookupIndex([]);
      return cachedDirectory;
    }
    cachedDirectory = parsed;
    cachedIndex = buildAgentLookupIndex(parsed.agents);
    return parsed;
  } catch {
    cachedDirectory = EMPTY_RESULT;
    cachedIndex = buildAgentLookupIndex([]);
    return EMPTY_RESULT;
  }
}

export function getAgentLookupIndex(): AgentLookupIndex {
  if (cachedIndex) return cachedIndex;
  const dir = loadStoredAgentDirectory();
  cachedIndex = buildAgentLookupIndex(dir.agents);
  return cachedIndex;
}

export function saveStoredAgentDirectory(
  result: AgentEprParseResult
): AgentEprParseResult {
  cachedDirectory = result;
  cachedIndex = buildAgentLookupIndex(result.agents);
  if (typeof window !== "undefined") {
    try {
      idbSetItem(STORAGE_KEY, JSON.stringify(result));
    } catch {
      // Ignore storage quota overflow gracefully (memory cache remains populated)
    }
  }
  notifyDirectoryUpdated();
  return result;
}

export function mergeAgentDirectory(
  existing: AgentEprParseResult,
  incoming: AgentEprParseResult
): AgentEprParseResult {
  const byId = new Map<string, AgentEprRecord>();
  for (const ag of existing.agents) byId.set(ag.id, ag);
  for (const ag of incoming.agents) byId.set(ag.id, ag);

  const stationsMap = new Map<string, AgentEprStationSummary>();
  for (const st of existing.stations) stationsMap.set(st.station, { ...st });
  for (const st of incoming.stations) stationsMap.set(st.station, { ...st });

  const mergedAgents = Array.from(byId.values());
  const dateSet = Array.from(
    new Set(
      Array.from(stationsMap.values())
        .map((s) =>
          [s.extractedDate, s.extractedTime, s.extractedTz]
            .filter(Boolean)
            .join(" ")
        )
        .filter(Boolean)
    )
  );

  return {
    agents: mergedAgents,
    stations: Array.from(stationsMap.values()),
    totalCount: mergedAgents.length,
    duplicatesRemoved: existing.duplicatesRemoved + incoming.duplicatesRemoved,
    extractedDateSummary: dateSet.join(" · "),
    sourceFileName: incoming.sourceFileName || existing.sourceFileName,
    importedAt: new Date().toISOString(),
  };
}

export function clearStoredAgentDirectory(): void {
  cachedDirectory = EMPTY_RESULT;
  cachedIndex = buildAgentLookupIndex([]);
  if (typeof window !== "undefined") {
    try {
      idbRemoveItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  notifyDirectoryUpdated();
}

export interface AgentResolveQuery {
  compositeCode?: string; // e.g. HDQMOB, JNB61P, ABJZ8R, AGNT-ABJZ8R
  station?: string; // e.g. HDQ, JNB, ABJ
  signIn?: string; // e.g. MOB, 61P, Z8R (or composite)
  agentId?: string; // e.g. 7777KP or 7777
}

/**
 * Resolves an AgentEprRecord strictly matching (station, signIn) or Agent ID.
 * Never guesses across different stations when a station is specified or prefixed.
 */
export function resolveAgentRecord(
  query: AgentResolveQuery,
  customIndex?: AgentLookupIndex
): AgentEprRecord | undefined {
  const idx = customIndex || getAgentLookupIndex();
  if (idx.totalAgents === 0) return undefined;

  const cleanStation = (query.station || "").trim().toUpperCase().slice(0, 3);
  const rawComposite = (query.compositeCode || "")
    .trim()
    .toUpperCase()
    .replace(/^AGNT-/, "");
  const rawSignIn = (query.signIn || "")
    .trim()
    .toUpperCase()
    .replace(/^AGNT-/, "");
  const rawAgentId = (query.agentId || "").trim().toUpperCase();

  // 1. Direct Agent ID lookup if explicitly passed
  if (rawAgentId) {
    const byFull = idx.byAgentIdFull.get(rawAgentId);
    if (byFull) return byFull;
    if (/^\d+$/.test(rawAgentId)) {
      const byNum = idx.byAgentIdNumeric.get(rawAgentId);
      if (byNum) return byNum;
    }
  }

  // 2. Explicit station + signIn
  if (cleanStation && /^[A-Z]{3}$/.test(cleanStation)) {
    const candidateSign = rawSignIn || rawComposite;
    if (candidateSign) {
      const stripped =
        candidateSign.startsWith(cleanStation) && candidateSign.length > 3
          ? candidateSign.slice(3)
          : candidateSign;
      const found = idx.byComposite.get(`${cleanStation}${stripped}`);
      if (found) return found;
    }
  }

  // 3. Composite code (e.g. HDQMOB -> station=HDQ, signIn=MOB)
  if (rawComposite) {
    if (/^[A-Z]{3}[A-Z0-9]{2,5}$/.test(rawComposite)) {
      const direct = idx.byComposite.get(rawComposite);
      if (direct) return direct;
    }
    if (/^\d+[A-Z]+$/.test(rawComposite)) {
      const byFull = idx.byAgentIdFull.get(rawComposite);
      if (byFull) return byFull;
    }
  }

  // 4. Composite embedded inside signIn field (e.g. JNB61P)
  if (rawSignIn && /^[A-Z]{3}[A-Z0-9]{2,5}$/.test(rawSignIn)) {
    const direct = idx.byComposite.get(rawSignIn);
    if (direct) return direct;
  }

  return undefined;
}

export function resolveAgentDisplayName(
  query: AgentResolveQuery & { fallback?: string },
  customIndex?: AgentLookupIndex
): string {
  const matched = resolveAgentRecord(query, customIndex);
  if (matched?.name) return matched.name;
  return (
    query.fallback ||
    query.compositeCode ||
    query.signIn ||
    query.agentId ||
    "—"
  );
}

export function formatAgentTooltip(
  query: AgentResolveQuery,
  customIndex?: AgentLookupIndex
): string | undefined {
  const matched = resolveAgentRecord(query, customIndex);
  if (!matched) return undefined;
  return `${matched.name} · ${matched.compositeSignIn} · ID ${matched.agentIdFull} (${
    matched.status === "A" ? "Actif" : "Inactif"
  })`;
}

export function useAgentDirectory() {
  const [directory, setDirectory] = useState<AgentEprParseResult>(() =>
    loadStoredAgentDirectory()
  );

  useEffect(() => {
    let active = true;
    const sync = () => {
      if (!active) return;
      setDirectory({ ...loadStoredAgentDirectory() });
    };
    window.addEventListener(AGENT_DIRECTORY_UPDATED_EVENT, sync);

    return () => {
      active = false;
      window.removeEventListener(AGENT_DIRECTORY_UPDATED_EVENT, sync);
    };
  }, []);

  const index = useMemo(
    () => buildAgentLookupIndex(directory.agents),
    [directory]
  );

  const importEprText = useCallback(
    (rawText: string, options?: { fileName?: string; merge?: boolean }) => {
      const parsed = parseEprListFile(rawText, options?.fileName);
      if (parsed.agents.length === 0) {
        return parsed;
      }
      const next = options?.merge
        ? mergeAgentDirectory(loadStoredAgentDirectory(), parsed)
        : parsed;
      saveStoredAgentDirectory(next);
      return next;
    },
    []
  );

  const clearAll = useCallback(() => {
    clearStoredAgentDirectory();
  }, []);

  const resolveAgent = useCallback(
    (query: AgentResolveQuery) => resolveAgentRecord(query, index),
    [index]
  );

  const resolveAgentName = useCallback(
    (query: AgentResolveQuery & { fallback?: string }) =>
      resolveAgentDisplayName(query, index),
    [index]
  );

  return {
    directory,
    index,
    importEprText,
    clearAll,
    resolveAgent,
    resolveAgentName,
  };
}

export function exportAgentsDirectoryToExcel(
  agents: AgentEprRecord[],
  language: "fr" | "en" = "fr"
) {
  const isEn = language === "en";
  const wb = XLSX.utils.book_new();

  const rows = agents.map((a) => ({
    Station: a.station,
    "Agent ID": a.agentIdFull,
    [isEn ? "Numeric ID" : "ID Numérique"]: a.agentIdNumeric,
    [isEn ? "Agency / Entity" : "Entité / Agence"]: a.agencyCode,
    [isEn ? "Initial" : "Initiale"]: a.initialMarker,
    [isEn ? "Agent Name" : "Nom Agent"]: a.name,
    [isEn ? "Status" : "Statut"]:
      a.status === "A" ? (isEn ? "Active (A)" : "Actif (A)") : isEn ? "Inactive (I)" : "Inactif (I)",
    "A/S (Sign-In)": a.signIn,
    [isEn ? "Composite Key" : "Clé Station+S/I"]: a.compositeSignIn,
    GR: a.gr,
    OFC: a.ofc,
    A: a.areaFlag,
    SCR: a.scr,
    "Duty Codes": a.dutyCodes,
    [isEn ? "Extracted Date" : "Date Extraction"]: `${a.extractedDate} ${a.extractedTime} ${a.extractedTz}`.trim(),
  }));

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Info: "-" }]),
    isEn ? "Agents EPR" : "Agents EPR"
  );
  XLSX.writeFile(
    wb,
    `ASKY_Agents_EPR_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}
