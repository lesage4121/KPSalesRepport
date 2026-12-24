/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from "react";
import {
  Check,
  Edit3,
  FileSpreadsheet,
  Plus,
  RotateCcw,
  Search,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import { useLanguage } from "../../../context/LanguageContext";
import { TablePagination } from "../../ui/TablePagination";
import {
  convertAmountBetweenCurrencies,
  formatCurrencyAmount,
} from "../../../utils/emdAudit";
import {
  EmdTariffRule,
  RFISC_SERVICE_CATALOG,
  buildTariffRuleId,
  exportEmdTariffGridToExcel,
  getDefaultSeedRuleById,
  getRfiscCatalogInfo,
} from "../../../utils/emdTariffGrid";

export interface TariffRuleDraftPrefill {
  origin: string;
  destination: string;
  via?: string;
  rfisc: string;
  unitAmount?: number;
  currency?: string;
  notes?: string;
}

interface EmdTariffGridViewProps {
  rules: EmdTariffRule[];
  xofRates: Record<string, number>;
  displayCurrency: string;
  onSaveRule: (input: {
    origin: string;
    destination: string;
    via?: string;
    rfisc: string;
    serviceLabel?: string;
    unitAmount: number;
    currency: string;
    notes?: string;
  }) => void;
  onDeleteRule: (ruleId: string) => void;
  onResetSingleRule: (ruleId: string) => void;
  onResetAllRules: () => void;
  prefillDraft?: TariffRuleDraftPrefill | null;
  focusRuleId?: string | null;
  onConsumePrefill?: () => void;
}

const CURRENCY_CHOICES = ["XOF", "XAF", "USD", "EUR", "NGN", "GHS", "GMD", "AOA", "ZAR"];

export const EmdTariffGridView: React.FC<EmdTariffGridViewProps> = ({
  rules,
  xofRates,
  displayCurrency,
  onSaveRule,
  onDeleteRule,
  onResetSingleRule,
  onResetAllRules,
  prefillDraft,
  focusRuleId,
  onConsumePrefill,
}) => {
  const { language, locale, pick } = useLanguage();

  const [search, setSearch] = useState("");
  const [rfiscFilter, setRfiscFilter] = useState("ALL");
  const [currencyFilter, setCurrencyFilter] = useState("ALL");
  const [sourceFilter, setSourceFilter] = useState("ALL");
  const [originFilter, setOriginFilter] = useState("ALL");

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // Inline row editing state
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [editAmount, setEditAmount] = useState("");
  const [editCurrency, setEditCurrency] = useState("XOF");
  const [editVia, setEditVia] = useState("");
  const [editNotes, setEditNotes] = useState("");

  // New rule form state
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [newOrigin, setNewOrigin] = useState("");
  const [newDestination, setNewDestination] = useState("");
  const [newVia, setNewVia] = useState("");
  const [newRfisc, setNewRfisc] = useState("0C3");
  const [newCustomRfisc, setNewCustomRfisc] = useState("");
  const [newAmount, setNewAmount] = useState("");
  const [newCurrency, setNewCurrency] = useState("XOF");
  const [newNotes, setNewNotes] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  // Two-step inline reset confirmation
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Handle deep-link prefill / focus from Audit or Drawer
  useEffect(() => {
    if (prefillDraft) {
      setIsAddOpen(true);
      setNewOrigin(prefillDraft.origin.toUpperCase().slice(0, 3));
      setNewDestination(prefillDraft.destination.toUpperCase().slice(0, 3));
      setNewVia((prefillDraft.via || "").toUpperCase());
      const rf = prefillDraft.rfisc.toUpperCase();
      if (RFISC_SERVICE_CATALOG[rf]) {
        setNewRfisc(rf);
        setNewCustomRfisc("");
      } else {
        setNewRfisc("__CUSTOM__");
        setNewCustomRfisc(rf);
      }
      setNewAmount(
        prefillDraft.unitAmount !== undefined && prefillDraft.unitAmount > 0
          ? String(prefillDraft.unitAmount)
          : ""
      );
      setNewCurrency((prefillDraft.currency || "XOF").toUpperCase());
      setNewNotes(prefillDraft.notes || "");
      setFormError(null);
      onConsumePrefill?.();
    }
  }, [prefillDraft, onConsumePrefill]);

  useEffect(() => {
    if (!focusRuleId) return;
    const rule = rules.find((r) => r.id === focusRuleId);
    if (rule) {
      setSearch(`${rule.origin}-${rule.destination}`);
      setRfiscFilter("ALL");
      setCurrencyFilter("ALL");
      setSourceFilter("ALL");
      setOriginFilter("ALL");
      setEditingRuleId(rule.id);
      setEditAmount(String(rule.unitAmount));
      setEditCurrency(rule.currency);
      setEditVia(rule.via);
      setEditNotes(rule.notes || "");
    }
    onConsumePrefill?.();
  }, [focusRuleId, rules, onConsumePrefill]);

  const rfiscOptions = useMemo(
    () =>
      Array.from(new Set(rules.map((r) => r.rfisc)))
        .filter(Boolean)
        .sort(),
    [rules]
  );

  const currencyOptions = useMemo(
    () =>
      Array.from(new Set(rules.map((r) => r.currency)))
        .filter(Boolean)
        .sort(),
    [rules]
  );

  const originOptions = useMemo(
    () =>
      Array.from(new Set(rules.map((r) => r.origin)))
        .filter(Boolean)
        .sort(),
    [rules]
  );

  const stats = useMemo(() => {
    let sjpmCount = 0;
    let editedCount = 0;
    let customCount = 0;
    const bag23 = rules.filter((r) => r.rfisc === "0C3").length;
    const bag32 = rules.filter((r) => r.rfisc === "0C6").length;
    for (const r of rules) {
      if (r.source === "SEED_SJPM") sjpmCount++;
      else if (r.source === "EDITED") editedCount++;
      else customCount++;
    }
    return { sjpmCount, editedCount, customCount, bag23, bag32 };
  }, [rules]);

  const filteredRules = useMemo(() => {
    const q = search.trim().toUpperCase();
    return rules.filter((r) => {
      if (rfiscFilter !== "ALL" && r.rfisc !== rfiscFilter) return false;
      if (currencyFilter !== "ALL" && r.currency !== currencyFilter) return false;
      if (sourceFilter !== "ALL" && r.source !== sourceFilter) return false;
      if (originFilter !== "ALL" && r.origin !== originFilter) return false;
      if (q) {
        const hay = `${r.origin}-${r.destination} ${r.origin}${r.destination} ${r.via} ${r.rfisc} ${r.serviceLabel} ${r.currency} ${r.notes || ""}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rules, rfiscFilter, currencyFilter, sourceFilter, originFilter, search]);

  useEffect(() => {
    setCurrentPage(1);
  }, [rfiscFilter, currencyFilter, sourceFilter, originFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredRules.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRules = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRules.slice(start, start + pageSize);
  }, [filteredRules, safePage, pageSize]);

  const startEdit = (rule: EmdTariffRule) => {
    setEditingRuleId(rule.id);
    setEditAmount(String(rule.unitAmount));
    setEditCurrency(rule.currency);
    setEditVia(rule.via || "");
    setEditNotes(rule.notes || "");
  };

  const cancelEdit = () => {
    setEditingRuleId(null);
  };

  const saveEdit = (rule: EmdTariffRule) => {
    const parsedAmt = parseFloat(editAmount.replace(/\s+/g, "").replace(",", "."));
    if (!Number.isFinite(parsedAmt) || parsedAmt < 0) return;
    const cleanCur = editCurrency.trim().toUpperCase().slice(0, 3) || rule.currency;
    onSaveRule({
      origin: rule.origin,
      destination: rule.destination,
      via: editVia.trim().toUpperCase(),
      rfisc: rule.rfisc,
      serviceLabel: rule.serviceLabel,
      unitAmount: parsedAmt,
      currency: cleanCur,
      notes: editNotes.trim() || undefined,
    });
    setEditingRuleId(null);
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const o = newOrigin.trim().toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
    const d = newDestination.trim().toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);
    const rf =
      newRfisc === "__CUSTOM__"
        ? newCustomRfisc.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 4)
        : newRfisc.trim().toUpperCase();
    const amt = parseFloat(newAmount.replace(/\s+/g, "").replace(",", "."));
    const cur = newCurrency.trim().toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3);

    if (o.length !== 3 || d.length !== 3) {
      setFormError(
        pick(
          "Renseignez les codes IATA à 3 lettres (Origine et Destination).",
          "Enter 3-letter IATA codes for Origin and Destination."
        )
      );
      return;
    }
    if (!rf) {
      setFormError(pick("Renseignez le code RFISC.", "Enter an RFISC code."));
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setFormError(
        pick("Saisissez un montant unitaire positif.", "Enter a positive unit amount.")
      );
      return;
    }
    if (cur.length !== 3) {
      setFormError(
        pick("Saisissez une devise valide (3 lettres).", "Enter a valid 3-letter currency.")
      );
      return;
    }

    const info = getRfiscCatalogInfo(rf);
    onSaveRule({
      origin: o,
      destination: d,
      via: newVia.trim().toUpperCase(),
      rfisc: rf,
      serviceLabel: language === "en" ? info.labelEn : info.labelFr,
      unitAmount: amt,
      currency: cur,
      notes: newNotes.trim() || undefined,
    });
    setIsAddOpen(false);
    setNewOrigin("");
    setNewDestination("");
    setNewVia("");
    setNewAmount("");
    setNewNotes("");
    setFormError(null);
  };

  return (
    <div className="space-y-4">
      {/* Header Banner + KPI Strip */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="p-2 rounded-xl bg-[#FDF4E3] dark:bg-[#2E1A0D] text-[#8C5214] dark:text-[#F7BA42]">
                <Table2 className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-black text-[#321B0A] dark:text-[#FAF7F2]">
                  {pick(
                    "Grille Tarifaire des Excédents & Services par Tronçon",
                    "Company Excess & Service Tariff Grid by Route"
                  )}
                </h3>
                <p className="text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                  {pick(
                    "Initialisée automatiquement à partir des tarifs observés (fichier SJPM). Cliquez sur le montant ou Modifier pour ajuster un tarif officiel.",
                    "Pre-populated from observed SJPM reference tariffs. Click any amount or Edit to adjust the official tariff."
                  )}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setIsAddOpen((v) => !v);
                setFormError(null);
              }}
              className="px-3 py-1.5 h-[34px] rounded-xl bg-[#E89C1D] hover:bg-[#F7BA42] text-[#1F1209] text-xs font-black inline-flex items-center gap-1.5 transition cursor-pointer shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{pick("Ajouter un tronçon", "Add Route Tariff")}</span>
            </button>

            <button
              type="button"
              onClick={() => exportEmdTariffGridToExcel(filteredRules, language)}
              className="px-3 py-1.5 h-[34px] rounded-xl bg-white dark:bg-[#28170C] hover:bg-[#FAF7F2] dark:hover:bg-[#351F11] text-[#4C2812] dark:text-[#FAF7F2] border border-[#E6D7C3] dark:border-[#5C351B] text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-500" />
              <span>Excel</span>
            </button>

            {confirmResetAll ? (
              <div className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 rounded-xl px-2 py-1">
                <span className="text-[11px] font-bold text-rose-700 dark:text-rose-300 px-1">
                  {pick("Rétablir SJPM ?", "Reset to SJPM?")}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onResetAllRules();
                    setConfirmResetAll(false);
                    setEditingRuleId(null);
                  }}
                  className="px-2 py-0.5 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer hover:bg-rose-700"
                >
                  {pick("Confirmer", "Confirm")}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmResetAll(false)}
                  className="p-0.5 text-rose-700 dark:text-rose-300 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmResetAll(true)}
                className="px-3 py-1.5 h-[34px] rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#F3E9D8] dark:hover:bg-[#351F11] text-[#6E472B] dark:text-[#DECAB1] border border-[#E6D7C3] dark:border-[#5C351B] text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                title={pick(
                  "Réinitialiser toute la grille aux valeurs initiales SJPM",
                  "Reset entire grid to initial SJPM values"
                )}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{pick("Rétablir défauts", "Reset defaults")}</span>
              </button>
            )}
          </div>
        </div>

        {/* Summary Counters */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <div className="p-3 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3]/80 dark:border-[#4C2812]">
            <div className="text-[10px] font-semibold uppercase text-[#6E472B] dark:text-[#DECAB1]">
              {pick("Total Tronçons", "Total Routes")}
            </div>
            <div className="text-lg font-black font-mono text-[#321B0A] dark:text-[#FAF7F2]">
              {rules.length}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3]/80 dark:border-[#4C2812]">
            <div className="text-[10px] font-semibold uppercase text-[#6E472B] dark:text-[#DECAB1]">
              {pick("Bagages 23 kg (0C3)", "23 kg Bags (0C3)")}
            </div>
            <div className="text-lg font-black font-mono text-sky-700 dark:text-sky-400">
              {stats.bag23}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3]/80 dark:border-[#4C2812]">
            <div className="text-[10px] font-semibold uppercase text-[#6E472B] dark:text-[#DECAB1]">
              {pick("Bagages 32 kg (0C6)", "32 kg Bags (0C6)")}
            </div>
            <div className="text-lg font-black font-mono text-emerald-700 dark:text-emerald-400">
              {stats.bag32}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3]/80 dark:border-[#4C2812]">
            <div className="text-[10px] font-semibold uppercase text-[#6E472B] dark:text-[#DECAB1]">
              {pick("Tarifs modifiés", "Edited Tariffs")}
            </div>
            <div className="text-lg font-black font-mono text-amber-700 dark:text-amber-400">
              {stats.editedCount}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3]/80 dark:border-[#4C2812]">
            <div className="text-[10px] font-semibold uppercase text-[#6E472B] dark:text-[#DECAB1]">
              {pick("Ajouts manuels", "Custom Added")}
            </div>
            <div className="text-lg font-black font-mono text-indigo-700 dark:text-indigo-400">
              {stats.customCount}
            </div>
          </div>
        </div>

        {/* Add New Route Tariff Panel */}
        {isAddOpen && (
          <form
            onSubmit={handleAddSubmit}
            className="p-4 rounded-xl bg-[#FDF4E3] dark:bg-[#2E1A0D] border border-[#E89C1D]/50 space-y-3"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-[#4C2812] dark:text-[#F7BA42] uppercase tracking-wider">
                {pick(
                  "Nouveau Tarif / Mise à jour par Tronçon",
                  "New / Update Route Tariff"
                )}
              </span>
              <button
                type="button"
                onClick={() => setIsAddOpen(false)}
                className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[#6E472B] dark:text-[#DECAB1] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="text-xs font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-3 py-2 rounded-lg">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#DECAB1] mb-1">
                  {pick("Origine", "Origin")} *
                </label>
                <input
                  type="text"
                  maxLength={3}
                  value={newOrigin}
                  onChange={(e) => setNewOrigin(e.target.value.toUpperCase())}
                  placeholder="DSS"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] text-xs font-mono font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#DECAB1] mb-1">
                  {pick("Destination", "Destination")} *
                </label>
                <input
                  type="text"
                  maxLength={3}
                  value={newDestination}
                  onChange={(e) => setNewDestination(e.target.value.toUpperCase())}
                  placeholder="BGF"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] text-xs font-mono font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#DECAB1] mb-1">
                  Via
                </label>
                <input
                  type="text"
                  maxLength={12}
                  value={newVia}
                  onChange={(e) => setNewVia(e.target.value.toUpperCase())}
                  placeholder="LFW"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] text-xs font-mono uppercase text-[#321B0A] dark:text-[#FAF7F2]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#DECAB1] mb-1">
                  RFISC *
                </label>
                <select
                  value={newRfisc}
                  onChange={(e) => setNewRfisc(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] text-xs font-mono font-bold text-[#321B0A] dark:text-[#FAF7F2]"
                >
                  <option value="0C3">0C3 (23 kg)</option>
                  <option value="0C6">0C6 (32 kg)</option>
                  <option value="086">086 (TV 55-65")</option>
                  <option value="0F2">0F2 (Instr. Musique)</option>
                  <option value="OBT">OBT (Animal ≤7kg)</option>
                  <option value="02W">02W (Meet & Assist)</option>
                  <option value="0BJ">0BJ (Upgrade)</option>
                  <option value="__CUSTOM__">{pick("Autre code...", "Other code...")}</option>
                </select>
              </div>
              {newRfisc === "__CUSTOM__" && (
                <div>
                  <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#DECAB1] mb-1">
                    {pick("Code RFISC", "RFISC Code")} *
                  </label>
                  <input
                    type="text"
                    maxLength={4}
                    value={newCustomRfisc}
                    onChange={(e) => setNewCustomRfisc(e.target.value.toUpperCase())}
                    placeholder="0HQ"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] text-xs font-mono font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2]"
                  />
                </div>
              )}
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#DECAB1] mb-1">
                  {pick("Montant Unitaire", "Unit Amount")} *
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={newAmount}
                  onChange={(e) => setNewAmount(e.target.value)}
                  placeholder="94000"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] text-xs font-mono font-bold text-[#321B0A] dark:text-[#FAF7F2]"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#DECAB1] mb-1">
                  {pick("Devise", "Currency")} *
                </label>
                <select
                  value={newCurrency}
                  onChange={(e) => setNewCurrency(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] text-xs font-mono font-bold text-[#321B0A] dark:text-[#FAF7F2]"
                >
                  {CURRENCY_CHOICES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
              <input
                type="text"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder={pick(
                  "Note / référence grille (optionnel)...",
                  "Optional note / tariff reference..."
                )}
                className="flex-1 px-3 py-1.5 rounded-lg bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] text-xs text-[#321B0A] dark:text-[#FAF7F2]"
              />
              <button
                type="submit"
                className="px-4 py-1.5 rounded-xl bg-[#4C2812] hover:bg-[#321B0A] text-[#F7BA42] text-xs font-black inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{pick("Enregistrer dans la grille", "Save to Grid")}</span>
              </button>
            </div>
          </form>
        )}

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-[#8C5214] dark:text-[#F7BA42] absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={pick(
                "Rechercher tronçon (ex: DSS-BGF), escale, RFISC...",
                "Search route (e.g. DSS-BGF), via, RFISC..."
              )}
              className="w-full min-h-[36px] pl-9 pr-3 py-1 bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-medium text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
            />
          </div>

          <select
            value={originFilter}
            onChange={(e) => setOriginFilter(e.target.value)}
            className="min-h-[36px] px-3 py-1 bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
          >
            <option value="ALL">{pick("Origines : Toutes", "Origins: All")}</option>
            {originOptions.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>

          <select
            value={rfiscFilter}
            onChange={(e) => setRfiscFilter(e.target.value)}
            className="min-h-[36px] px-3 py-1 bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
          >
            <option value="ALL">{pick("Prestations : Toutes", "Services: All")}</option>
            {rfiscOptions.map((r) => (
              <option key={r} value={r}>
                {r} · {language === "en" ? getRfiscCatalogInfo(r).labelEn : getRfiscCatalogInfo(r).labelFr}
              </option>
            ))}
          </select>

          <select
            value={currencyFilter}
            onChange={(e) => setCurrencyFilter(e.target.value)}
            className="min-h-[36px] px-3 py-1 bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
          >
            <option value="ALL">{pick("Devises : Toutes", "Currencies: All")}</option>
            {currencyOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="min-h-[36px] px-3 py-1 bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
          >
            <option value="ALL">{pick("Sources : Toutes", "Sources: All")}</option>
            <option value="SEED_SJPM">{pick("Référence SJPM", "SJPM Reference")}</option>
            <option value="EDITED">{pick("Modifiés manuellement", "Edited")}</option>
            <option value="CUSTOM">{pick("Ajouts manuels", "Custom")}</option>
          </select>
        </div>
      </div>

      {/* Tariff Table */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[#4C2812] dark:bg-[#2E180A] text-[#F7BA42] border-b border-[#321B0A] dark:border-[#5C351B] text-[11px] font-semibold uppercase tracking-wider">
                <th className="py-3 pl-5 pr-3">{pick("Tronçon (O&D)", "Route (O&D)")}</th>
                <th className="py-3 px-3">Via</th>
                <th className="py-3 px-3">{pick("RFISC / Prestation", "RFISC / Service")}</th>
                <th className="py-3 px-3 text-right">{pick("Tarif Unitaire", "Unit Tariff")}</th>
                <th className="py-3 px-3">{pick("Remarque", "Notes")}</th>
                <th className="py-3 pr-5 pl-3 text-right">{pick("Actions", "Actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70 font-mono">
              {paginatedRules.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-10 text-center font-sans text-xs text-[#6E472B] dark:text-[#DECAB1] italic"
                  >
                    {pick(
                      "Aucun tarif ne correspond aux filtres sélectionnés.",
                      "No tariff rule matches the selected filters."
                    )}
                  </td>
                </tr>
              ) : (
                paginatedRules.map((rule, idx) => {
                  const isEditing = editingRuleId === rule.id;
                  const seedRule = getDefaultSeedRuleById(
                    buildTariffRuleId(rule.origin, rule.destination, rule.rfisc)
                  );
                  const convertedDisp =
                    rule.currency !== displayCurrency
                      ? convertAmountBetweenCurrencies(
                          rule.unitAmount,
                          rule.currency,
                          displayCurrency,
                          xofRates
                        )
                      : null;

                  return (
                    <tr
                      key={rule.id}
                      className={`transition-colors ${
                        isEditing
                          ? "bg-[#FDF4E3] dark:bg-[#351F11]"
                          : idx % 2 === 0
                          ? "bg-white dark:bg-[#1F1209] hover:bg-[#FDF4E3]/70 dark:hover:bg-[#2E1A0D]"
                          : "bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#FDF4E3]/70 dark:hover:bg-[#2E1A0D]"
                      }`}
                    >
                      {/* O&D */}
                      <td className="py-2.5 pl-5 pr-3 whitespace-nowrap font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                        <span className="px-2 py-0.5 rounded-md bg-[#F3E9D8] dark:bg-[#3A2212] text-[#4C2812] dark:text-[#F7BA42]">
                          {rule.origin} → {rule.destination}
                        </span>
                      </td>

                      {/* Via */}
                      <td className="py-2.5 px-3 text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editVia}
                            onChange={(e) => setEditVia(e.target.value.toUpperCase())}
                            placeholder="LFW"
                            className="w-16 px-2 py-1 rounded bg-white dark:bg-[#1F1209] border border-[#E89C1D] text-xs font-mono uppercase"
                          />
                        ) : rule.via ? (
                          <span>via {rule.via}</span>
                        ) : (
                          <span className="opacity-45 font-sans">Direct</span>
                        )}
                      </td>

                      {/* RFISC + Label */}
                      <td className="py-2.5 px-3 font-sans">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-black px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-[10.5px]">
                            {rule.rfisc}
                          </span>
                          <span className="text-[11px] font-semibold text-[#321B0A] dark:text-[#FAF7F2]">
                            {language === "en"
                              ? getRfiscCatalogInfo(rule.rfisc).labelEn
                              : rule.serviceLabel}
                          </span>
                        </div>
                      </td>

                      {/* Unit Amount + Currency (Editable!) */}
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1 justify-end">
                            <input
                              type="number"
                              step="any"
                              min="0"
                              autoFocus
                              value={editAmount}
                              onChange={(e) => setEditAmount(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  saveEdit(rule);
                                } else if (e.key === "Escape") {
                                  cancelEdit();
                                }
                              }}
                              className="w-24 px-2 py-1 rounded bg-white dark:bg-[#1F1209] border border-[#E89C1D] text-xs font-mono font-bold text-right text-[#321B0A] dark:text-[#FAF7F2]"
                            />
                            <select
                              value={editCurrency}
                              onChange={(e) => setEditCurrency(e.target.value)}
                              className="px-1.5 py-1 rounded bg-white dark:bg-[#1F1209] border border-[#E89C1D] text-xs font-mono font-bold text-[#321B0A] dark:text-[#FAF7F2]"
                            >
                              {Array.from(
                                new Set([...CURRENCY_CHOICES, rule.currency])
                              ).map((c) => (
                                <option key={c} value={c}>
                                  {c}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => startEdit(rule)}
                            className="text-right group cursor-pointer hover:underline"
                            title={pick(
                              "Cliquer pour modifier ce tarif",
                              "Click to edit this tariff"
                            )}
                          >
                            <div className="font-black text-[#321B0A] dark:text-[#FAF7F2] inline-flex items-center gap-1">
                              <span>
                                {formatCurrencyAmount(
                                  rule.unitAmount,
                                  rule.currency,
                                  locale
                                )}
                              </span>
                              <Edit3 className="w-3 h-3 text-[#E89C1D] opacity-0 group-hover:opacity-100 transition-opacity" />
                            </div>
                            {convertedDisp !== null && (
                              <div className="text-[10px] text-[#6E472B] dark:text-[#DECAB1]">
                                ≈ {formatCurrencyAmount(convertedDisp, displayCurrency, locale)}
                              </div>
                            )}
                          </button>
                        )}
                      </td>

                      {/* Notes */}
                      <td className="py-2.5 px-3 font-sans text-[11px] text-[#6E472B] dark:text-[#DECAB1] max-w-[200px]">
                        {isEditing ? (
                          <input
                            type="text"
                            value={editNotes}
                            onChange={(e) => setEditNotes(e.target.value)}
                            placeholder={pick("Note...", "Note...")}
                            className="w-full px-2 py-1 rounded bg-white dark:bg-[#1F1209] border border-[#E89C1D] text-xs"
                          />
                        ) : (
                          <span className="truncate block">
                            {rule.notes || "—"}
                          </span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-2.5 pr-5 pl-3 text-right whitespace-nowrap font-sans">
                        {isEditing ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => saveEdit(rule)}
                              className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              <span>{pick("OK", "Save")}</span>
                            </button>
                            <button
                              type="button"
                              onClick={cancelEdit}
                              className="px-2 py-1 rounded-lg bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] text-[#6E472B] dark:text-[#DECAB1] text-[11px] font-semibold cursor-pointer"
                            >
                              {pick("Annuler", "Cancel")}
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => startEdit(rule)}
                              className="px-2 py-1 rounded-lg bg-[#FDF4E3] dark:bg-[#2E1A0D] hover:bg-[#F3E9D8] text-[#4C2812] dark:text-[#F7BA42] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                              title={pick("Modifier le montant", "Edit amount")}
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>{pick("Modifier", "Edit")}</span>
                            </button>
                            {rule.source === "EDITED" && seedRule && (
                              <button
                                type="button"
                                onClick={() => onResetSingleRule(rule.id)}
                                className="p-1 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-950/60 text-amber-700 dark:text-amber-400 cursor-pointer"
                                title={pick(
                                  `Rétablir tarif SJPM (${formatCurrencyAmount(seedRule.unitAmount, seedRule.currency, locale)})`,
                                  `Reset to SJPM (${formatCurrencyAmount(seedRule.unitAmount, seedRule.currency, locale)})`
                                )}
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {confirmDeleteId === rule.id ? (
                              <div className="inline-flex items-center gap-1 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 rounded-lg px-1.5 py-0.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onDeleteRule(rule.id);
                                    setConfirmDeleteId(null);
                                  }}
                                  className="text-[10px] font-bold text-rose-700 dark:text-rose-300 cursor-pointer hover:underline"
                                >
                                  {pick("Suppr.", "Del")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="text-rose-600 cursor-pointer"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(rule.id)}
                                className="p-1 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/60 text-rose-600 dark:text-rose-400 cursor-pointer"
                                title={pick("Supprimer cette règle", "Delete this rule")}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filteredRules.length > 0 && (
          <TablePagination
            currentPage={safePage}
            totalItems={filteredRules.length}
            pageSize={pageSize}
            onPageChange={setCurrentPage}
            onPageSizeChange={setPageSize}
            itemLabel={pick("tarifs", "tariffs")}
          />
        )}
      </div>
    </div>
  );
};
