/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Database,
  Download,
  Edit3,
  Plus,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { OfficeCodeRecord } from "../../types";
import {
  deleteOfficeCode,
  fetchOfficeCodes,
  importOfficeCodesFile,
  OfficeCodeInput,
  saveOfficeCode,
} from "../../utils/officeCodeApi";
import { getAllStationsFromDb } from "../../utils/manifestDb";
import { downloadAnsiFile } from "../../utils/flightParser";
import { useLanguage } from "../../context/LanguageContext";

const EMPTY_FORM: OfficeCodeInput = {
  city: "",
  officeCode: "",
  ac: "AP",
  oac: "ATO",
  oacFull: "",
  airline: "KP",
  vxcr: "KP",
  tkt: true,
  bill: true,
  ntkt: true,
  ndc: false,
  asr: true,
  isDefault: false,
};

function RightBadge({ value }: { value: boolean }) {
  return (
    <span
      className={`inline-flex items-center justify-center px-1.5 py-0.5 rounded font-mono text-[10px] font-bold ${
        value
          ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
          : "bg-slate-100 text-slate-500 dark:bg-slate-800/70 dark:text-slate-400"
      }`}
    >
      {value ? "YES" : "NO"}
    </span>
  );
}

interface OfficeCodesModuleProps {
  onOfficeCodesChange?: (records: OfficeCodeRecord[]) => void;
}

export const OfficeCodesModule: React.FC<OfficeCodesModuleProps> = ({
  onOfficeCodesChange,
}) => {
  const { pick } = useLanguage();
  const [records, setRecords] = useState<OfficeCodeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [searchTerm, setSearchTerm] = useState("");
  const [cityFilter, setCityFilter] = useState("ALL");
  const [importMode, setImportMode] = useState<"merge" | "replace">("merge");
  const [isImporting, setIsImporting] = useState(false);

  // Manual Add/Edit form state
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<OfficeCodeInput>(EMPTY_FORM);
  const [isSaving, setIsSaving] = useState(false);

  // PTRWJ commands preview modal
  const [isPtrModalOpen, setIsPtrModalOpen] = useState(false);
  const [ptrStations, setPtrStations] = useState<string[]>([]);
  const [ptrCopied, setPtrCopied] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadRecords = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const list = await fetchOfficeCodes();
      setRecords(list);
      onOfficeCodesChange?.(list);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : pick("Erreur de chargement des office codes.", "Failed to load office codes.")
      );
    } finally {
      setLoading(false);
    }
  }, [onOfficeCodesChange, pick]);

  useEffect(() => {
    loadRecords();
  }, [loadRecords]);

  useEffect(() => {
    if (!isPtrModalOpen) return;
    getAllStationsFromDb()
      .then((stations) => {
        const kpCodes = Array.from(
          new Set(
            stations
              .filter((s) => s.active && s.scope === "KP_OPERATED")
              .map((s) => s.code.trim().toUpperCase())
              .filter((c) => /^[A-Z0-9]{3}$/.test(c))
          )
        ).sort();
        setPtrStations(kpCodes);
      })
      .catch(() => setPtrStations([]));
  }, [isPtrModalOpen]);

  const cities = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of records) {
      counts.set(r.city, (counts.get(r.city) || 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [records]);

  const filteredRecords = useMemo(() => {
    const q = searchTerm.trim().toUpperCase();
    return records.filter((r) => {
      if (cityFilter !== "ALL" && r.city !== cityFilter) return false;
      if (q) {
        const hay = `${r.city} ${r.officeCode} ${r.officeCodeFormatted} ${r.ac} ${r.oac} ${r.oacFull} ${r.airline} ${r.vxcr}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [records, searchTerm, cityFilter]);

  const ptrCommandsText = useMemo(() => {
    if (ptrStations.length === 0) return "";
    return ptrStations.map((code) => `WINCMD("PTRWJ${code}")`).join("\r\n") + "\r\n";
  }, [ptrStations]);

  const handleOpenAdd = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setError("");
    setIsFormOpen(true);
  };

  const handleOpenEdit = (rec: OfficeCodeRecord) => {
    setEditingId(rec.id);
    setForm({
      city: rec.city,
      officeCode: rec.officeCode,
      ac: rec.ac,
      oac: rec.oac,
      oacFull: rec.oacFull,
      airline: rec.airline,
      vxcr: rec.vxcr,
      tkt: rec.tkt,
      bill: rec.bill,
      ntkt: rec.ntkt,
      ndc: rec.ndc,
      asr: rec.asr,
      isDefault: rec.isDefault,
    });
    setError("");
    setIsFormOpen(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setFeedback("");
    setIsSaving(true);
    try {
      const updated = await saveOfficeCode(form, editingId || undefined);
      setRecords(updated);
      onOfficeCodesChange?.(updated);
      setIsFormOpen(false);
      setEditingId(null);
      setFeedback(
        editingId
          ? pick("Office code mis à jour côté serveur.", "Office code updated on backend.")
          : pick("Office code ajouté côté serveur.", "Office code added on backend.")
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : pick("Erreur lors de l'enregistrement.", "Failed to save office code.")
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (rec: OfficeCodeRecord) => {
    setError("");
    setFeedback("");
    try {
      const updated = await deleteOfficeCode(rec.id);
      setRecords(updated);
      onOfficeCodesChange?.(updated);
      setFeedback(
        pick(
          `Office code ${rec.officeCodeFormatted} (${rec.city}${rec.ac}) supprimé.`,
          `Office code ${rec.officeCodeFormatted} (${rec.city}${rec.ac}) deleted.`
        )
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : pick("Erreur lors de la suppression.", "Delete failed.")
      );
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");
    setFeedback("");
    setIsImporting(true);
    try {
      const rawText = await file.text();
      const result = await importOfficeCodesFile(rawText, importMode);
      setRecords(result.records);
      onOfficeCodesChange?.(result.records);
      setFeedback(
        pick(
          `Import réussi (${file.name}) : ${result.importedCount} ligne(s) traitée(s) — ${result.createdCount} ajoutée(s), ${result.updatedCount} mise(s) à jour · Stations : ${result.stationsFound.join(", ")}.`,
          `Import successful (${file.name}): ${result.importedCount} row(s) processed — ${result.createdCount} added, ${result.updatedCount} updated · Stations: ${result.stationsFound.join(", ")}.`
        )
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : pick("Échec de l'import côté serveur.", "Server import failed.")
      );
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleDownloadPtrCommands = () => {
    if (!ptrCommandsText) return;
    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadAnsiFile(`WINCMD_PTRWJ_STATIONS_KP_${dateStamp}.txt`, ptrCommandsText);
  };

  const handleCopyPtr = () => {
    if (!ptrCommandsText) return;
    navigator.clipboard.writeText(ptrCommandsText);
    setPtrCopied(true);
    setTimeout(() => setPtrCopied(false), 2000);
  };

  return (
    <div className="space-y-4">
      {/* Top Action Bar */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-[#FDF4E3] dark:bg-[#2E1A0D] border border-[#E6D7C3] dark:border-[#5C351B]">
              <Database className="w-4 h-4 text-[#8C5214] dark:text-[#F7BA42]" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-[#4C2812] dark:text-[#F7BA42]">
                {pick("Table office_code (Backend)", "office_code Table (Backend)")}
              </h3>
              <p className="text-[11px] text-[#6E472B] dark:text-[#DECAB1] font-mono tabular-nums">
                {records.length} {pick("office code(s)", "office code(s)")} ·{" "}
                {cities.length} {pick("ville(s)", "cit(y/ies)")}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={importMode}
              onChange={(e) => setImportMode(e.target.value as "merge" | "replace")}
              className="min-h-[34px] px-2.5 py-1 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[11px] font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
              title={pick("Mode d'importation", "Import mode")}
            >
              <option value="merge">{pick("Fusionner / Mettre à jour", "Merge / Update")}</option>
              <option value="replace">{pick("Remplacer la table", "Replace table")}</option>
            </select>

            <button
              type="button"
              onClick={() => setIsPtrModalOpen(true)}
              className="px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] text-[#4C2812] dark:text-[#F7BA42] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>{pick("Extraire PTRWJ (.txt)", "Export PTRWJ (.txt)")}</span>
            </button>

            <label className="px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] text-[#321B0A] dark:text-[#FAF7F2] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
              <Upload className="w-3.5 h-3.5 text-[#E89C1D]" />
              <span>
                {isImporting
                  ? pick("Import...", "Importing...")
                  : pick("Importer fichier WJ (.txt)", "Import WJ file (.txt)")}
              </span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.log,.dat,.out"
                onChange={handleImportFile}
                disabled={isImporting}
                className="hidden"
              />
            </label>

            <button
              type="button"
              onClick={handleOpenAdd}
              className="px-3 py-1.5 rounded-xl bg-[#4C2812] hover:bg-[#321B0A] dark:bg-[#E89C1D] dark:hover:bg-[#F7BA42] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{pick("Nouvel Office Code", "Add Office Code")}</span>
            </button>

            <button
              type="button"
              onClick={loadRecords}
              className="p-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#FAF7F2] dark:hover:bg-[#28170C] cursor-pointer"
              title={pick("Actualiser", "Refresh")}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {(feedback || error) && (
          <div
            className={`text-xs font-semibold px-3 py-2 rounded-xl border ${
              error
                ? "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300"
                : "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300"
            }`}
          >
            {error || feedback}
          </div>
        )}

        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E6D7C3] dark:border-[#4C2812]">
          <div className="relative w-60">
            <Search className="w-3.5 h-3.5 text-[#8C5214] dark:text-[#F7BA42] absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={pick("Rechercher ville, OC, AC, OAC...", "Search city, OC, AC, OAC...")}
              className="w-full min-h-[34px] pl-8 pr-2.5 py-1 bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
            />
          </div>

          <select
            value={cityFilter}
            onChange={(e) => setCityFilter(e.target.value)}
            className="min-h-[34px] px-2.5 py-1 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
          >
            <option value="ALL">
              {pick(`Toutes les villes (${cities.length})`, `All cities (${cities.length})`)}
            </option>
            {cities.map(([c, cnt]) => (
              <option key={c} value={c}>
                {c} ({cnt})
              </option>
            ))}
          </select>

          <span className="ml-auto text-[11px] font-mono font-bold text-[#6E472B] dark:text-[#DECAB1] tabular-nums">
            {filteredRecords.length} / {records.length}
          </span>
        </div>
      </div>

      {/* Add / Edit Form */}
      {isFormOpen && (
        <form
          onSubmit={handleSaveForm}
          className="bg-white dark:bg-[#1F1209] border border-[#E89C1D]/60 dark:border-[#E89C1D]/40 rounded-2xl p-4 shadow-sm space-y-4"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#4C2812] dark:text-[#F7BA42]">
              {editingId
                ? pick("Modifier l'office code", "Edit office code")
                : pick("Ajouter un office code manuellement", "Add office code manually")}
            </h4>
            <button
              type="button"
              onClick={() => setIsFormOpen(false)}
              className="p-1 rounded-lg text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#FAF7F2] dark:hover:bg-[#28170C] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-[#4C2812] dark:text-[#F7BA42] mb-1">
                CITY (3 car.) *
              </label>
              <input
                type="text"
                maxLength={3}
                required
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value.toUpperCase() })}
                placeholder="ABJ"
                className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
              />
            </div>

            <div className="lg:col-span-2">
              <label className="block text-[11px] font-bold text-[#4C2812] dark:text-[#F7BA42] mb-1">
                STATION / OC (8 chiffres) *
              </label>
              <input
                type="text"
                required
                value={form.officeCode}
                onChange={(e) => setForm({ ...form, officeCode: e.target.value.replace(/[^\d\s]/g, "") })}
                placeholder="03222516"
                className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#4C2812] dark:text-[#F7BA42] mb-1">
                AC (Canal) *
              </label>
              <input
                type="text"
                maxLength={2}
                required
                value={form.ac}
                onChange={(e) => {
                  const ac = e.target.value.toUpperCase();
                  setForm({
                    ...form,
                    ac,
                    oac:
                      ac === "AP"
                        ? "ATO"
                        : ac === "CT"
                        ? "CTO"
                        : ac === "IB" || ac === "MB" || ac === "IC"
                        ? "WEB"
                        : form.oac,
                  });
                }}
                placeholder="AP / CT"
                className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#4C2812] dark:text-[#F7BA42] mb-1">
                OAC (Nom)
              </label>
              <input
                type="text"
                value={form.oac || ""}
                onChange={(e) => setForm({ ...form, oac: e.target.value.toUpperCase() })}
                placeholder="CTO / ATO / WEB"
                className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#4C2812] dark:text-[#F7BA42] mb-1">
                VXCR
              </label>
              <input
                type="text"
                maxLength={2}
                value={form.vxcr || "KP"}
                onChange={(e) => setForm({ ...form, vxcr: e.target.value.toUpperCase() })}
                placeholder="KP"
                className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[#E6D7C3]/70 dark:border-[#4C2812]/70">
            <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2]">
              <span className="text-[11px] text-[#6E472B] dark:text-[#DECAB1] uppercase">
                {pick("Droits :", "Rights:")}
              </span>
              {(
                [
                  ["tkt", "TKT"],
                  ["bill", "BILL"],
                  ["ntkt", "NTKT"],
                  ["ndc", "NDC"],
                  ["asr", "ASR"],
                  ["isDefault", "DEFAULT"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(form[key])}
                    onChange={(e) => setForm({ ...form, [key]: e.target.checked })}
                    className="accent-[#8C5214]"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1] cursor-pointer"
              >
                {pick("Annuler", "Cancel")}
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="px-4 py-1.5 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {isSaving
                  ? pick("Enregistrement...", "Saving...")
                  : editingId
                  ? pick("Mettre à jour", "Update")
                  : pick("Enregistrer", "Save")}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Main Table */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-[#FAF7F2] dark:bg-[#28170C] border-b border-[#E6D7C3] dark:border-[#4C2812] text-[#6E472B] dark:text-[#F7BA42] uppercase tracking-wider font-bold text-[10px]">
              <tr>
                <th className="py-3 pl-4 pr-2">CITY</th>
                <th className="py-3 px-2">STATION (OC)</th>
                <th className="py-3 px-2">AC</th>
                <th className="py-3 px-2">OAC</th>
                <th className="py-3 px-2 text-center">TKT</th>
                <th className="py-3 px-2 text-center">BILL</th>
                <th className="py-3 px-2 text-center">NTKT</th>
                <th className="py-3 px-2 text-center">NDC</th>
                <th className="py-3 px-2 text-center">ASR</th>
                <th className="py-3 px-2 text-center">DEFAULT</th>
                <th className="py-3 px-2 text-center">VXCR</th>
                <th className="py-3 pl-2 pr-4 text-right">{pick("Actions", "Actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70 font-mono tabular-nums">
              {loading ? (
                <tr>
                  <td colSpan={12} className="py-10 text-center font-sans text-xs text-[#6E472B] dark:text-[#DECAB1]">
                    {pick("Chargement de la table office_code...", "Loading office_code table...")}
                  </td>
                </tr>
              ) : filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-10 text-center font-sans text-xs text-[#6E472B] dark:text-[#DECAB1] space-y-2">
                    <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                      {pick("Aucun office code enregistré.", "No office codes stored yet.")}
                    </div>
                    <div>
                      {pick(
                        "Extrayez les commandes PTRWJ (.txt), exécutez-les dans Sabre puis importez le fichier résultat ici, ou ajoutez un office code manuellement.",
                        "Export PTRWJ (.txt) commands, run them in Sabre, then import the result file here, or add an office code manually."
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredRecords.map((rec) => (
                  <tr
                    key={rec.id}
                    className="hover:bg-[#FDF4E3]/70 dark:hover:bg-[#2E1A0D]/70 transition-colors"
                  >
                    <td className="py-2.5 pl-4 pr-2 font-bold text-[#4C2812] dark:text-[#F7BA42] whitespace-nowrap">
                      {rec.city}
                    </td>
                    <td className="py-2.5 px-2 whitespace-nowrap">
                      <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                        {rec.officeCodeFormatted}
                      </span>
                      <span className="ml-1.5 text-[10px] text-[#8C5214] dark:text-[#DECAB1]">
                        ({rec.officeCode})
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                      {rec.ac}
                    </td>
                    <td className="py-2.5 px-2 text-[#6E472B] dark:text-[#DECAB1] whitespace-nowrap">
                      {rec.oac || "—"}
                    </td>
                    <td className="py-2.5 px-2 text-center"><RightBadge value={rec.tkt} /></td>
                    <td className="py-2.5 px-2 text-center"><RightBadge value={rec.bill} /></td>
                    <td className="py-2.5 px-2 text-center"><RightBadge value={rec.ntkt} /></td>
                    <td className="py-2.5 px-2 text-center"><RightBadge value={rec.ndc} /></td>
                    <td className="py-2.5 px-2 text-center"><RightBadge value={rec.asr} /></td>
                    <td className="py-2.5 px-2 text-center"><RightBadge value={rec.isDefault} /></td>
                    <td className="py-2.5 px-2 text-center font-bold text-[#4C2812] dark:text-[#F7BA42]">
                      {rec.vxcr || rec.airline}
                    </td>
                    <td className="py-2.5 pl-2 pr-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(rec)}
                        className="p-1.5 rounded-lg text-[#6E472B] dark:text-[#DECAB1] hover:text-[#4C2812] dark:hover:text-[#F7BA42] hover:bg-[#FAF7F2] dark:hover:bg-[#28170C] cursor-pointer"
                        title={pick("Modifier", "Edit")}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(rec)}
                        className="p-1.5 rounded-lg text-[#6E472B] dark:text-[#DECAB1] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        title={pick("Supprimer", "Delete")}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* PTRWJ Commands Modal */}
      {isPtrModalOpen && (
        <div
          onClick={() => setIsPtrModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#1F1209]/65 dark:bg-black/80 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#1F1209] w-full max-w-2xl rounded-3xl shadow-2xl border border-[#E6D7C3] dark:border-[#5C351B] overflow-hidden flex flex-col max-h-[85vh]"
          >
            <div className="px-6 py-4 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex items-center justify-between gap-3">
              <div>
                <h4 className="text-base font-extrabold text-[#321B0A] dark:text-[#FAF7F2]">
                  {pick("Commandes PTRWJ pour les stations KP", "PTRWJ Commands for KP Stations")}
                </h4>
                <p className="text-xs text-[#6E472B] dark:text-[#DECAB1]">
                  {pick(
                    `Fichier ANSI (.txt) contenant ${ptrStations.length} commande(s) WINCMD("PTRWJXXX")`,
                    `ANSI (.txt) file with ${ptrStations.length} WINCMD("PTRWJXXX") command(s)`
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsPtrModalOpen(false)}
                className="p-2 rounded-xl text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 flex-1 overflow-auto bg-[#231206] font-mono text-xs text-[#FAF7F2] min-h-[220px]">
              <pre className="whitespace-pre select-all leading-relaxed">
                {ptrCommandsText || pick("Aucune station KP active trouvée.", "No active KP stations found.")}
              </pre>
            </div>

            <div className="px-6 py-4 border-t border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleCopyPtr}
                disabled={!ptrCommandsText}
                className="px-4 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-xs font-bold text-[#4C2812] dark:text-[#FAF7F2] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
              >
                {ptrCopied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                <span>{ptrCopied ? pick("Copié !", "Copied!") : pick("Copier", "Copy")}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadPtrCommands}
                disabled={!ptrCommandsText}
                className="px-4 py-2 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
              >
                <Download className="w-4 h-4" />
                <span>{pick("Télécharger (.txt ANSI)", "Download (.txt ANSI)")}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
