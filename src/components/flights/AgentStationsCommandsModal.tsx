/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { idbGetItem, idbSetItem } from "../../utils/idbStorage";
import {
  Check,
  Copy,
  Database,
  Download,
  Globe,
  Plus,
  RotateCcw,
  Search,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import {
  AirportStationRecord,
  StationScope,
  deleteStationFromDb,
  getAllStationsFromDb,
  resetStationsInDb,
  upsertStationInDb,
} from "../../utils/manifestDb";
import { downloadAnsiFile } from "../../utils/flightParser";
import { useLanguage } from "../../context/LanguageContext";

interface AgentStationsCommandsModalProps {
  isOpen: boolean;
  onClose: () => void;
  loadedEprStations?: string[];
}

type ModalTab = "commands" | "stations";
type ScopeFilter = "KP_OPERATED" | "ALL";

const TEMPLATE_STORAGE_KEY = "kp_epr_station_cmd_template_v1";
const DEFAULT_TEMPLATE = 'WINCMD("H*CST{STATION}")';

const PRESET_TEMPLATES = [
  {
    id: "wincmd_hcst",
    label: 'WINCMD("H*CST{STATION}")',
    value: 'WINCMD("H*CST{STATION}")',
  },
  {
    id: "wincmd_ptr_hcst",
    label: 'WINCMD("PTRH*CST{STATION}")',
    value: 'WINCMD("PTRH*CST{STATION}")',
  },
  {
    id: "raw_hcst",
    label: "H*CST{STATION}",
    value: "H*CST{STATION}",
  },
];

function buildStationCommand(template: string, stationCode: string): string {
  const cleanCode = (stationCode || "").trim().toUpperCase();
  const base = (template || DEFAULT_TEMPLATE).trim() || DEFAULT_TEMPLATE;
  if (/\{STATION\}/i.test(base)) {
    return base.replace(/\{STATION\}/gi, cleanCode);
  }
  return `${base}${cleanCode}`;
}

export const AgentStationsCommandsModal: React.FC<
  AgentStationsCommandsModalProps
> = ({ isOpen, onClose, loadedEprStations = [] }) => {
  const { pick } = useLanguage();
  const [activeTab, setActiveTab] = useState<ModalTab>("commands");
  const [stations, setStations] = useState<AirportStationRecord[]>([]);
  const [isLoadingStations, setIsLoadingStations] = useState(false);

  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>("KP_OPERATED");
  const [commandTemplate, setCommandTemplate] = useState<string>(() => {
    if (typeof window === "undefined") return DEFAULT_TEMPLATE;
    try {
      return idbGetItem(TEMPLATE_STORAGE_KEY) || DEFAULT_TEMPLATE;
    } catch {
      return DEFAULT_TEMPLATE;
    }
  });
  const [copied, setCopied] = useState(false);

  // Station management state
  const [dbSearch, setDbSearch] = useState("");
  const [dbError, setDbError] = useState<string | null>(null);
  const [dbMessage, setDbMessage] = useState<string | null>(null);
  const [newCode, setNewCode] = useState("");
  const [newCity, setNewCity] = useState("");
  const [newCountry, setNewCountry] = useState("");
  const [newScope, setNewScope] = useState<StationScope>("KP_OPERATED");
  const [isSavingStation, setIsSavingStation] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setIsLoadingStations(true);
    getAllStationsFromDb()
      .then((list) => {
        if (active) setStations(list);
      })
      .finally(() => {
        if (active) setIsLoadingStations(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const handleTemplateChange = (next: string) => {
    setCommandTemplate(next);
    if (typeof window !== "undefined") {
      try {
        idbSetItem(TEMPLATE_STORAGE_KEY, next);
      } catch {
        // ignore storage quota
      }
    }
  };

  const kpActiveStations = useMemo(
    () => stations.filter((s) => s.active && s.scope === "KP_OPERATED"),
    [stations]
  );
  const allActiveStations = useMemo(
    () => stations.filter((s) => s.active),
    [stations]
  );

  const targetStations = useMemo(() => {
    return scopeFilter === "KP_OPERATED" ? kpActiveStations : allActiveStations;
  }, [scopeFilter, kpActiveStations, allActiveStations]);

  const targetCodes = useMemo(
    () => targetStations.map((s) => s.code),
    [targetStations]
  );

  const { commands, text } = useMemo(() => {
    const seen = new Set<string>();
    const cmds: string[] = [];
    for (const raw of targetCodes) {
      const code = (raw || "").trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(code) || seen.has(code)) continue;
      seen.add(code);
      cmds.push(buildStationCommand(commandTemplate, code));
    }
    return {
      commands: cmds,
      text: cmds.length > 0 ? cmds.join("\r\n") + "\r\n" : "",
    };
  }, [targetCodes, commandTemplate]);

  const existingCodesSet = useMemo(
    () => new Set(stations.map((s) => s.code.toUpperCase())),
    [stations]
  );

  const missingLoadedEprStations = useMemo(
    () =>
      loadedEprStations
        .map((c) => c.trim().toUpperCase())
        .filter((c) => /^[A-Z]{3}$/.test(c) && !existingCodesSet.has(c)),
    [loadedEprStations, existingCodesSet]
  );

  const filteredDbStations = useMemo(() => {
    const q = dbSearch.trim().toLowerCase();
    if (!q) return stations;
    return stations.filter(
      (s) =>
        s.code.toLowerCase().includes(q) ||
        s.city.toLowerCase().includes(q) ||
        s.country.toLowerCase().includes(q)
    );
  }, [stations, dbSearch]);

  const handleCopy = () => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadTxt = () => {
    if (!text || commands.length === 0) return;
    const dateStamp = new Date().toISOString().slice(0, 10);
    const scopeSuffix =
      scopeFilter === "KP_OPERATED" ? "STATIONS_KP" : "TOUTES_STATIONS";
    const isWincmd = /WINCMD/i.test(commandTemplate);
    const prefix = isWincmd ? "WINCMD_AGENTS_EPR" : "COMMANDES_AGENTS_EPR";
    downloadAnsiFile(`${prefix}_${scopeSuffix}_${dateStamp}.txt`, text);
  };

  const handleToggleStationActive = async (station: AirportStationRecord) => {
    setDbError(null);
    setDbMessage(null);
    try {
      const updated = await upsertStationInDb({
        ...station,
        active: !station.active,
      });
      setStations(updated);
    } catch (err) {
      setDbError(
        err instanceof Error
          ? err.message
          : pick("Erreur lors de la mise à jour.", "Update failed.")
      );
    }
  };

  const handleToggleStationScope = async (station: AirportStationRecord) => {
    setDbError(null);
    setDbMessage(null);
    try {
      const updated = await upsertStationInDb({
        ...station,
        scope: station.scope === "KP_OPERATED" ? "CODESHARE" : "KP_OPERATED",
      });
      setStations(updated);
    } catch (err) {
      setDbError(
        err instanceof Error
          ? err.message
          : pick("Erreur lors de la mise à jour.", "Update failed.")
      );
    }
  };

  const handleAddStation = async (e: React.FormEvent) => {
    e.preventDefault();
    setDbError(null);
    setDbMessage(null);
    const cleanCode = newCode.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(cleanCode)) {
      setDbError(
        pick(
          "Le code IATA de la station doit comporter exactement 3 lettres (ex : LFW, HDQ).",
          "Station code must be exactly 3 letters (e.g. LFW, HDQ)."
        )
      );
      return;
    }
    setIsSavingStation(true);
    try {
      const updated = await upsertStationInDb({
        code: cleanCode,
        city: newCity.trim() || cleanCode,
        country: newCountry.trim() || "—",
        isHub: cleanCode === "LFW",
        scope: newScope,
        active: true,
        source: "MANUAL",
      });
      setStations(updated);
      setNewCode("");
      setNewCity("");
      setNewCountry("");
      setDbMessage(
        pick(
          `Station ${cleanCode} ajoutée aux commandes.`,
          `Station ${cleanCode} added to commands.`
        )
      );
    } catch (err) {
      setDbError(
        err instanceof Error
          ? err.message
          : pick("Erreur lors de l'ajout.", "Failed to add station.")
      );
    } finally {
      setIsSavingStation(false);
    }
  };

  const handleImportMissingEprStations = async () => {
    if (missingLoadedEprStations.length === 0) return;
    setDbError(null);
    setDbMessage(null);
    setIsSavingStation(true);
    try {
      let updated = stations;
      for (const code of missingLoadedEprStations) {
        updated = await upsertStationInDb({
          code,
          city: code,
          country: "—",
          isHub: code === "LFW",
          scope: "KP_OPERATED",
          active: true,
          source: "DISCOVERED",
        });
      }
      setStations(updated);
      setDbMessage(
        pick(
          `${missingLoadedEprStations.length} station(s) ajoutée(s) depuis l'EPR chargé (${missingLoadedEprStations.join(", ")}).`,
          `${missingLoadedEprStations.length} station(s) added from loaded EPR (${missingLoadedEprStations.join(", ")}).`
        )
      );
    } catch (err) {
      setDbError(
        err instanceof Error
          ? err.message
          : pick("Erreur lors de l'ajout.", "Failed to add stations.")
      );
    } finally {
      setIsSavingStation(false);
    }
  };

  const handleDeleteStation = async (code: string) => {
    setDbError(null);
    setDbMessage(null);
    try {
      const updated = await deleteStationFromDb(code);
      setStations(updated);
      setDbMessage(
        pick(`Station ${code} supprimée.`, `Station ${code} deleted.`)
      );
    } catch (err) {
      setDbError(
        err instanceof Error
          ? err.message
          : pick("Erreur de suppression.", "Delete failed.")
      );
    }
  };

  const handleResetStations = async () => {
    setDbError(null);
    setDbMessage(null);
    try {
      const updated = await resetStationsInDb();
      setStations(updated);
      setDbMessage(
        pick(
          `Liste réinitialisée avec les ${updated.length} stations de référence.`,
          `List reset with ${updated.length} default stations.`
        )
      );
    } catch (err) {
      setDbError(
        err instanceof Error
          ? err.message
          : pick("Erreur de réinitialisation.", "Reset failed.")
      );
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="agent-stations-cmd-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-[#1F1209]/65 dark:bg-black/80 backdrop-blur-sm"
        >
          <motion.div
            key="agent-stations-cmd-panel"
            initial={{ opacity: 0, scale: 0.95, y: 18 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 12 }}
            transition={{
              type: "spring",
              stiffness: 360,
              damping: 28,
              mass: 0.85,
            }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#1F1209] w-full max-w-5xl rounded-3xl shadow-2xl shadow-black/40 border border-[#E6D7C3] dark:border-[#5C351B] overflow-hidden flex flex-col max-h-[92vh]"
          >
            {/* Top accent bar */}
            <div className="h-1 w-full bg-gradient-to-r from-[#4C2812] via-[#E89C1D] to-[#4C2812] shrink-0" />

            {/* Header */}
            <div className="px-6 py-5 border-b border-[#E6D7C3] dark:border-[#4C2812] flex flex-wrap items-center justify-between gap-4 bg-[#FAF7F2] dark:bg-[#28170C]">
              <div className="flex items-center gap-3">
                <div className="bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] p-2.5 rounded-2xl shadow-sm shrink-0">
                  <Terminal className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-bold text-[#321B0A] dark:text-[#FAF7F2] leading-snug">
                    {pick(
                      "Commandes Liste Utilisateurs EPR par Station",
                      "Station EPR Users List Commands"
                    )}
                  </h3>
                  <p className="text-xs text-[#6E472B] dark:text-[#DECAB1] mt-0.5">
                    {pick(
                      "Générez le fichier texte des commandes pour toutes les stations opérées par KP · ",
                      "Generate text command file for all KP-operated stations · "
                    )}
                    <code className="font-mono font-bold text-[#4C2812] dark:text-[#F7BA42]">
                      {buildStationCommand(commandTemplate, "LFW")}
                    </code>
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {/* Tab switcher */}
                <div className="inline-flex bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] p-1 rounded-xl text-xs">
                  <button
                    type="button"
                    onClick={() => setActiveTab("commands")}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                      activeTab === "commands"
                        ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                        : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A] dark:hover:text-[#FAF7F2]"
                    }`}
                  >
                    <Terminal className="w-3.5 h-3.5" />
                    <span>{pick("Commandes (.txt)", "Commands (.txt)")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("stations")}
                    className={`px-3 py-1.5 rounded-lg font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                      activeTab === "stations"
                        ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                        : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A] dark:hover:text-[#FAF7F2]"
                    }`}
                  >
                    <Database className="w-3.5 h-3.5" />
                    <span className="tabular-nums">
                      {pick(
                        `Gérer Stations (${stations.length})`,
                        `Manage Stations (${stations.length})`
                      )}
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onClose}
                  aria-label={pick("Fermer", "Close")}
                  className="text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A] dark:hover:text-[#FAF7F2] p-2 rounded-xl hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {activeTab === "commands" ? (
              <>
                {/* Controls Bar */}
                <div className="p-6 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-white dark:bg-[#1F1209] space-y-4">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
                    {/* Command Format Input + Presets */}
                    <div className="lg:col-span-7 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-xs font-bold text-[#4C2812] dark:text-[#F7BA42]">
                          {pick(
                            "Modèle de commande ({STATION})",
                            "Command template ({STATION})"
                          )}
                        </label>
                        <div className="flex flex-wrap items-center gap-1">
                          {PRESET_TEMPLATES.map((preset) => (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => handleTemplateChange(preset.value)}
                              className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-bold border transition cursor-pointer ${
                                commandTemplate.trim() === preset.value
                                  ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] border-[#4C2812] dark:border-[#E89C1D]"
                                  : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#5C351B] hover:border-[#E89C1D]"
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <input
                        type="text"
                        value={commandTemplate}
                        onChange={(e) => handleTemplateChange(e.target.value)}
                        placeholder='WINCMD("H*CST{STATION}")'
                        className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                      />
                    </div>

                    {/* Scope Switcher */}
                    <div className="lg:col-span-5">
                      <span className="block text-xs font-bold text-[#4C2812] dark:text-[#F7BA42] mb-1.5">
                        {pick("Périmètre des stations", "Stations Scope")}
                      </span>
                      <div className="inline-flex w-full bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] p-1 rounded-xl text-xs">
                        <button
                          type="button"
                          onClick={() => setScopeFilter("KP_OPERATED")}
                          className={`flex-1 px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                            scopeFilter === "KP_OPERATED"
                              ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-bold"
                              : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A] dark:hover:text-[#F7BA42] font-medium"
                          }`}
                        >
                          {pick(
                            `Stations KP (${kpActiveStations.length})`,
                            `KP Stations (${kpActiveStations.length})`
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => setScopeFilter("ALL")}
                          className={`flex-1 px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                            scopeFilter === "ALL"
                              ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-bold"
                              : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A] dark:hover:text-[#F7BA42] font-medium"
                          }`}
                        >
                          {pick(
                            `Toutes (${allActiveStations.length})`,
                            `All (${allActiveStations.length})`
                          )}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Metadata & Direct link to add/delete stations */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6E472B] dark:text-[#DECAB1] pt-1">
                    <div className="flex flex-wrap items-center gap-2 tabular-nums">
                      <span className="font-semibold text-[#321B0A] dark:text-[#FAF7F2]">
                        {commands.length}{" "}
                        {pick("commandes générées", "commands generated")}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {pick("Encodage ANSI (.txt)", "ANSI encoding (.txt)")}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab("stations")}
                      className="text-xs font-bold text-[#8C5214] dark:text-[#F7BA42] hover:underline cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {pick(
                        "Ajouter ou supprimer une station →",
                        "Add or delete a station →"
                      )}
                    </button>
                  </div>
                </div>

                {/* Terminal Preview */}
                <div className="p-6 flex-1 overflow-auto bg-[#231206] font-mono text-xs text-[#FAF7F2] min-h-[240px]">
                  <div className="flex items-center justify-between pb-3 mb-3 border-b border-[#4C2812] text-[#F3E9D8]">
                    <div className="flex items-center gap-2">
                      <span className="text-white font-bold">
                        {pick(
                          "Aperçu du fichier texte généré",
                          "Generated text file preview"
                        )}
                      </span>
                      <span className="text-[#F7BA42] tabular-nums">
                        · {commands.length} {pick("ligne(s)", "line(s)")}
                      </span>
                    </div>
                    <span className="text-[#DECAB1]">
                      {scopeFilter === "KP_OPERATED"
                        ? pick("Réseau opéré KP", "KP Operated Network")
                        : pick("Toutes stations actives", "All active stations")}
                    </span>
                  </div>
                  {isLoadingStations ? (
                    <div className="py-10 text-center text-[#DECAB1]">
                      {pick(
                        "Chargement des stations...",
                        "Loading stations..."
                      )}
                    </div>
                  ) : commands.length === 0 ? (
                    <div className="py-10 text-center text-[#DECAB1]">
                      {pick(
                        "Aucune station active sélectionnée. Ajoutez ou activez une station dans l'onglet Gérer Stations.",
                        "No active stations selected. Add or enable a station in Manage Stations."
                      )}
                    </div>
                  ) : (
                    <pre className="whitespace-pre overflow-x-auto leading-relaxed select-all">
                      {text}
                    </pre>
                  )}
                </div>

                {/* Modal Footer */}
                <div className="px-6 py-4 border-t border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-[#6E472B] dark:text-[#DECAB1] tabular-nums">
                    {targetCodes.length > 0 && (
                      <span>
                        {pick("Stations incluses :", "Included stations:")}{" "}
                        <strong className="text-[#321B0A] dark:text-[#FAF7F2] font-mono">
                          {targetCodes.slice(0, 10).join(", ")}
                          {targetCodes.length > 10
                            ? ` +${targetCodes.length - 10}`
                            : ""}
                        </strong>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleCopy}
                      disabled={!text}
                      className="px-4 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11] disabled:opacity-45 text-[#4C2812] dark:text-[#FAF7F2] text-xs font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copied ? (
                        <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                      <span>
                        {copied ? pick("Copié !", "Copied!") : pick("Copier", "Copy")}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={handleDownloadTxt}
                      disabled={commands.length === 0}
                      className="px-4 py-2 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] hover:bg-[#321B0A] dark:hover:bg-[#d48b13] disabled:opacity-45 text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold transition flex items-center gap-2 cursor-pointer shadow-sm whitespace-nowrap shrink-0"
                    >
                      <Download className="w-4 h-4" />
                      <span>
                        {pick(
                          "Extraire le fichier texte (.txt)",
                          "Export commands file (.txt)"
                        )}
                      </span>
                    </button>
                  </div>
                </div>
              </>
            ) : (
              /* Stations Management Tab (Add / Delete / Toggle) */
              <div className="flex-1 flex flex-col overflow-hidden bg-white dark:bg-[#1F1209]">
                <div className="p-6 border-b border-[#E6D7C3] dark:border-[#4C2812] space-y-4">
                  <form
                    onSubmit={handleAddStation}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
                  >
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-bold text-[#4C2812] dark:text-[#F7BA42] mb-1">
                        {pick("Code Station", "Station Code")}
                      </label>
                      <input
                        type="text"
                        maxLength={3}
                        value={newCode}
                        onChange={(e) =>
                          setNewCode(e.target.value.toUpperCase())
                        }
                        placeholder="LFW"
                        className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-bold text-[#4C2812] dark:text-[#F7BA42] mb-1">
                        {pick("Ville / Escale", "City")}
                      </label>
                      <input
                        type="text"
                        value={newCity}
                        onChange={(e) => setNewCity(e.target.value)}
                        placeholder={pick("ex : Lomé", "e.g. Lomé")}
                        className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-[11px] font-bold text-[#4C2812] dark:text-[#F7BA42] mb-1">
                        {pick("Pays", "Country")}
                      </label>
                      <input
                        type="text"
                        value={newCountry}
                        onChange={(e) => setNewCountry(e.target.value)}
                        placeholder={pick("ex : Togo", "e.g. Togo")}
                        className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-bold text-[#4C2812] dark:text-[#F7BA42] mb-1">
                        {pick("Réseau", "Network")}
                      </label>
                      <select
                        value={newScope}
                        onChange={(e) =>
                          setNewScope(e.target.value as StationScope)
                        }
                        className="w-full px-2.5 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D] cursor-pointer"
                      >
                        <option value="KP_OPERATED">
                          {pick("Réseau KP", "KP Operated")}
                        </option>
                        <option value="CODESHARE">
                          {pick("Partenaire", "Partner")}
                        </option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <button
                        type="submit"
                        disabled={isSavingStation}
                        className="w-full px-3 py-2 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] hover:bg-[#321B0A] dark:hover:bg-[#d48b13] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{pick("Ajouter", "Add")}</span>
                      </button>
                    </div>
                  </form>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="relative flex-1 min-w-[220px] max-w-sm">
                      <Search className="w-3.5 h-3.5 text-[#8C5214] dark:text-[#F7BA42] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={dbSearch}
                        onChange={(e) => setDbSearch(e.target.value)}
                        placeholder={pick(
                          "Rechercher code, ville ou pays...",
                          "Search code, city or country..."
                        )}
                        className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 text-xs">
                      {missingLoadedEprStations.length > 0 && (
                        <button
                          type="button"
                          onClick={handleImportMissingEprStations}
                          disabled={isSavingStation}
                          className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-300 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>
                            {pick(
                              `Importer depuis EPR (${missingLoadedEprStations.join(", ")})`,
                              `Add from EPR (${missingLoadedEprStations.join(", ")})`
                            )}
                          </span>
                        </button>
                      )}
                      <span className="text-[#6E472B] dark:text-[#DECAB1] tabular-nums">
                        {kpActiveStations.length}{" "}
                        {pick("stations KP actives", "active KP stations")}
                      </span>
                      <button
                        type="button"
                        onClick={handleResetStations}
                        className="px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#F3E9D8] dark:hover:bg-[#351F11] text-[#4C2812] dark:text-[#FAF7F2] text-xs font-semibold transition flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{pick("Réinitialiser", "Reset Defaults")}</span>
                      </button>
                    </div>
                  </div>

                  {dbError && (
                    <div className="text-xs font-medium text-rose-700 dark:text-rose-300">
                      {dbError}
                    </div>
                  )}
                  {dbMessage && (
                    <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      {dbMessage}
                    </div>
                  )}
                </div>

                {/* Stations Table */}
                <div className="flex-1 overflow-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[#FAF7F2] dark:bg-[#28170C] border-b border-[#E6D7C3] dark:border-[#4C2812] text-[#4C2812] dark:text-[#F7BA42] z-10">
                      <tr>
                        <th className="py-2.5 px-4 font-bold">
                          {pick("Code", "Code")}
                        </th>
                        <th className="py-2.5 px-4 font-bold">
                          {pick("Ville", "City")}
                        </th>
                        <th className="py-2.5 px-4 font-bold">
                          {pick("Pays", "Country")}
                        </th>
                        <th className="py-2.5 px-4 font-bold">
                          {pick("Réseau", "Network")}
                        </th>
                        <th className="py-2.5 px-4 font-bold">
                          {pick("Commande", "Command")}
                        </th>
                        <th className="py-2.5 px-4 font-bold text-center">
                          {pick("Inclus", "Included")}
                        </th>
                        <th className="py-2.5 px-4 font-bold text-right">
                          {pick("Supprimer", "Delete")}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70">
                      {filteredDbStations.map((st) => (
                        <tr
                          key={st.code}
                          className={`hover:bg-[#FAF7F2]/70 dark:hover:bg-[#28170C]/60 transition-colors ${
                            !st.active ? "opacity-55" : ""
                          }`}
                        >
                          <td className="py-2.5 px-4 font-mono font-bold text-[#321B0A] dark:text-[#FAF7F2] whitespace-nowrap">
                            {st.code}
                            {st.isHub && (
                              <span className="ml-1.5 text-[11px] font-sans font-semibold text-[#8C5214] dark:text-[#F7BA42]">
                                (Hub)
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-[#321B0A] dark:text-[#FAF7F2] font-medium">
                            {st.city}
                          </td>
                          <td className="py-2.5 px-4 text-[#6E472B] dark:text-[#DECAB1]">
                            {st.country}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleToggleStationScope(st)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[#4C2812] dark:text-[#F7BA42] hover:underline cursor-pointer"
                              title={pick(
                                "Cliquer pour basculer KP / Partenaire",
                                "Click to toggle KP / Partner"
                              )}
                            >
                              <Globe className="w-3 h-3" />
                              <span>
                                {st.scope === "KP_OPERATED"
                                  ? pick("Réseau KP", "KP Network")
                                  : pick("Partenaire", "Partner")}
                              </span>
                            </button>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[11px] text-[#6E472B] dark:text-[#DECAB1] whitespace-nowrap">
                            {buildStationCommand(commandTemplate, st.code)}
                          </td>
                          <td className="py-2.5 px-4 text-center whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleToggleStationActive(st)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                                st.active
                                  ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800"
                                  : "bg-neutral-100 dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400 border-neutral-300 dark:border-neutral-700"
                              }`}
                            >
                              {st.active
                                ? pick("Actif", "Active")
                                : pick("Exclu", "Excluded")}
                            </button>
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleDeleteStation(st.code)}
                              aria-label={pick(
                                `Supprimer ${st.code}`,
                                `Delete ${st.code}`
                              )}
                              className="p-1.5 rounded-lg text-[#6E472B] dark:text-[#DECAB1] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Footer in Stations tab */}
                <div className="px-6 py-4 border-t border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex items-center justify-between gap-3">
                  <span className="text-xs text-[#6E472B] dark:text-[#DECAB1]">
                    {pick(
                      "Les modifications (ajouts et suppressions) sont sauvegardées dans IndexedDB.",
                      "Additions and deletions are automatically saved in IndexedDB."
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab("commands")}
                    className="px-4 py-2 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {pick(
                      "Voir et extraire les commandes",
                      "View and export commands"
                    )}
                  </button>
                </div>
              </div>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
