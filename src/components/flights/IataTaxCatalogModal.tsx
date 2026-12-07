/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Check,
  Edit3,
  Landmark,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
  AlertCircle,
} from "lucide-react";
import {
  CatalogIataTaxEntry,
  IATA_TAXES_DICTIONARY,
  IATA_TAXES_UPDATED_EVENT,
  IATA_TAX_CATEGORIES,
  IataTaxCategory,
  deleteOrResetIataTaxDefinition,
  getAllIataTaxDefinitions,
  getIataTaxDefinition,
  hasExactCatalogTaxDefinition,
  normalizeTaxCode,
  upsertIataTaxDefinition,
} from "../../iata_taxes";
import { useLanguage } from "../../context/LanguageContext";

interface IataTaxCatalogModalProps {
  isOpen: boolean;
  onClose: () => void;
  observedTaxCodes?: string[];
  initialFocusCode?: string | null;
  onCatalogUpdated?: () => void;
}

type CatalogScopeFilter = "ALL" | "OBSERVED" | "CUSTOM_OR_MODIFIED";

interface TaxEditorState {
  mode: "ADD" | "EDIT";
  originalCode?: string;
  code: string;
  name: string;
  category: IataTaxCategory;
  description: string;
}

export const IataTaxCatalogModal: React.FC<IataTaxCatalogModalProps> = ({
  isOpen,
  onClose,
  observedTaxCodes = [],
  initialFocusCode = null,
  onCatalogUpdated,
}) => {
  const { locale, pick } = useLanguage();
  const isEn = locale !== "fr-FR";

  const [catalogVersion, setCatalogVersion] = useState(0);
  const [searchTerm, setSearchTerm] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<"ALL" | IataTaxCategory>("ALL");
  const [scopeFilter, setScopeFilter] = useState<CatalogScopeFilter>("ALL");
  const [editor, setEditor] = useState<TaxEditorState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [bannerFeedback, setBannerFeedback] = useState<string | null>(null);
  const [pendingDeleteCode, setPendingDeleteCode] = useState<string | null>(null);

  useEffect(() => {
    const handleUpdate = () => setCatalogVersion((v) => v + 1);
    window.addEventListener(IATA_TAXES_UPDATED_EVENT, handleUpdate);
    return () => window.removeEventListener(IATA_TAXES_UPDATED_EVENT, handleUpdate);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setEditor(null);
      setFormError(null);
      setBannerFeedback(null);
      setPendingDeleteCode(null);
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (editor) {
          setEditor(null);
          setFormError(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, editor, onClose]);

  const observedSet = useMemo<Set<string>>(() => {
    const s = new Set<string>();
    for (const c of observedTaxCodes) {
      const clean = normalizeTaxCode(c);
      if (clean) s.add(clean);
    }
    return s;
  }, [observedTaxCodes]);

  const catalogEntries = useMemo<CatalogIataTaxEntry[]>(() => {
    void catalogVersion;
    return getAllIataTaxDefinitions();
  }, [catalogVersion]);

  const uncataloguedObservedCodes = useMemo<string[]>(() => {
    void catalogVersion;
    return Array.from<string>(observedSet)
      .filter((code: string) => !hasExactCatalogTaxDefinition(code))
      .sort();
  }, [observedSet, catalogVersion]);

  useEffect(() => {
    if (!isOpen || !initialFocusCode) return;
    const clean = normalizeTaxCode(initialFocusCode);
    if (!clean) return;
    setSearchTerm(clean);
    setCategoryFilter("ALL");
    setScopeFilter("ALL");
    const existing = catalogEntries.find((e) => e.code === clean);
    if (existing) {
      setEditor({
        mode: "EDIT",
        originalCode: existing.code,
        code: existing.code,
        name: existing.name,
        category: existing.category,
        description: existing.description,
      });
    } else {
      const fallback = getIataTaxDefinition(clean);
      setEditor({
        mode: "ADD",
        code: clean,
        name: fallback.name,
        category: fallback.category,
        description: fallback.description,
      });
    }
    setFormError(null);
  }, [isOpen, initialFocusCode]); // eslint-disable-line react-hooks/exhaustive-deps

  const filteredEntries = useMemo(() => {
    const q = searchTerm.trim().toUpperCase();
    return catalogEntries.filter((entry) => {
      if (categoryFilter !== "ALL" && entry.category !== categoryFilter) {
        return false;
      }
      if (scopeFilter === "OBSERVED" && !observedSet.has(entry.code)) {
        return false;
      }
      if (
        scopeFilter === "CUSTOM_OR_MODIFIED" &&
        !entry.isCustom &&
        !entry.isModified
      ) {
        return false;
      }
      if (q) {
        const hay = `${entry.code} ${entry.name} ${entry.description}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catalogEntries, categoryFilter, scopeFilter, observedSet, searchTerm]);

  const customOrModifiedCount = useMemo(
    () => catalogEntries.filter((e) => e.isCustom || e.isModified).length,
    [catalogEntries]
  );

  if (!isOpen) return null;

  const getCategoryLabel = (cat: IataTaxCategory): string => {
    const found = IATA_TAX_CATEGORIES.find((c) => c.value === cat);
    if (!found) return cat;
    return isEn ? found.labelEn : found.labelFr;
  };

  const getCategoryBadgeClass = (category: IataTaxCategory): string => {
    switch (category) {
      case "Security":
        return "bg-rose-100/90 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-900";
      case "Airport/Passenger":
        return "bg-sky-100/90 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-900";
      case "Government/Solidarity":
        return "bg-emerald-100/90 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-900";
      case "Airlines Surcharge":
        return "bg-amber-100/90 text-amber-900 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800";
      case "Infrastructure":
        return "bg-indigo-100/90 text-indigo-800 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-900";
      default:
        return "bg-stone-100 text-stone-700 border-stone-200 dark:bg-stone-900 dark:text-stone-300 dark:border-stone-700";
    }
  };

  const openAddForm = (prefillCode = "") => {
    const clean = normalizeTaxCode(prefillCode);
    const existing = clean
      ? catalogEntries.find((e) => e.code === clean)
      : undefined;
    if (existing) {
      openEditForm(existing);
      return;
    }
    const suggestion = clean ? getIataTaxDefinition(clean) : null;
    setEditor({
      mode: "ADD",
      code: clean,
      name: suggestion ? suggestion.name : "",
      category: suggestion ? suggestion.category : "Airport/Passenger",
      description: suggestion ? suggestion.description : "",
    });
    setFormError(null);
    setBannerFeedback(null);
  };

  const openEditForm = (entry: CatalogIataTaxEntry) => {
    setEditor({
      mode: "EDIT",
      originalCode: entry.code,
      code: entry.code,
      name: entry.name,
      category: entry.category,
      description: entry.description,
    });
    setFormError(null);
    setBannerFeedback(null);
  };

  const handleSaveEditor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor) return;

    const cleanCode = normalizeTaxCode(editor.code);
    const cleanName = editor.name.trim();
    const cleanDesc = editor.description.trim();

    if (!cleanCode) {
      setFormError(
        pick("Veuillez saisir un code taxe IATA (ex : YQ, CI3, BF).", "Please enter an IATA tax code.")
      );
      return;
    }
    if (!/^[A-Z0-9]{2,6}$/.test(cleanCode)) {
      setFormError(
        pick(
          "Le code taxe doit contenir entre 2 et 6 caractères alphanumériques (ex : YQ, W52).",
          "Tax code must be 2 to 6 alphanumeric characters (e.g. YQ, W52)."
        )
      );
      return;
    }
    if (!cleanName) {
      setFormError(
        pick("Veuillez saisir l'intitulé de la taxe.", "Please enter a tax title / designation.")
      );
      return;
    }
    if (!cleanDesc) {
      setFormError(
        pick(
          "Veuillez saisir une explication détaillée de la taxe.",
          "Please enter a detailed explanation for this tax."
        )
      );
      return;
    }

    const saved = upsertIataTaxDefinition({
      code: cleanCode,
      name: cleanName,
      category: editor.category,
      description: cleanDesc,
    });

    setCatalogVersion((v) => v + 1);
    onCatalogUpdated?.();
    setBannerFeedback(
      editor.mode === "ADD"
        ? pick(
            `Taxe ${saved.code} ajoutée au référentiel.`,
            `Tax ${saved.code} added to catalog.`
          )
        : pick(
            `Taxe ${saved.code} mise à jour.`,
            `Tax ${saved.code} updated.`
          )
    );
    setEditor(null);
    setFormError(null);
  };

  const handleResetOrDelete = (code: string) => {
    const isBuiltIn = Boolean(IATA_TAXES_DICTIONARY[code]);
    deleteOrResetIataTaxDefinition(code);
    setCatalogVersion((v) => v + 1);
    onCatalogUpdated?.();
    setPendingDeleteCode(null);
    if (editor && editor.code === code) {
      setEditor(null);
    }
    setBannerFeedback(
      isBuiltIn
        ? pick(
            `Taxe ${code} rétablie à sa définition par défaut.`,
            `Tax ${code} restored to default definition.`
          )
        : pick(
            `Taxe personnalisée ${code} supprimée.`,
            `Custom tax ${code} deleted.`
          )
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[90vh] bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(ev) => ev.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 bg-[#4C2812] dark:bg-[#28170C] border-b border-[#5C351B] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#E89C1D] text-[#1F1209] flex items-center justify-center shadow-xs shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-[#F7BA42] flex items-center gap-2">
                <span>
                  {pick(
                    "Référentiel des Taxes IATA & Explications",
                    "IATA Tax Directory & Explanations"
                  )}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-white/10 text-[#FAF7F2] text-[11px] font-mono">
                  {catalogEntries.length}
                </span>
              </h3>
              <p className="text-xs text-[#DECAB1]">
                {pick(
                  `Consulter, modifier ou enrichir la base des taxes (${customOrModifiedCount} personnalisée${customOrModifiedCount > 1 ? "s" : ""}/modifiée${customOrModifiedCount > 1 ? "s" : ""}).`,
                  `Browse, edit or add IATA tax explanations (${customOrModifiedCount} custom/modified).`
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openAddForm("")}
              className="px-3.5 py-2 rounded-xl bg-[#E89C1D] hover:bg-[#d98e14] text-[#1F1209] font-extrabold text-xs inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{pick("Ajouter une taxe", "Add Tax")}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label={pick("Fermer", "Close")}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-[#FAF7F2] transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Feedback / Uncatalogued Codes Alert */}
        {(bannerFeedback || uncataloguedObservedCodes.length > 0) && (
          <div className="px-5 pt-3 space-y-2 shrink-0">
            {bannerFeedback && (
              <div className="px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Check className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{bannerFeedback}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setBannerFeedback(null)}
                  className="opacity-70 hover:opacity-100 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {uncataloguedObservedCodes.length > 0 && (
              <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/70 text-amber-950 dark:text-amber-200 text-xs flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#E89C1D] shrink-0" />
                  <span>
                    {pick(
                      `${uncataloguedObservedCodes.length} code(s) taxe(s) présent(s) dans vos billets VCR* sans fiche dédiée :`,
                      `${uncataloguedObservedCodes.length} tax code(s) found in your VCR* tickets without a catalog entry:`
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {uncataloguedObservedCodes.map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => openAddForm(code)}
                      className="px-2.5 py-1 rounded-lg bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-mono font-bold text-[11px] inline-flex items-center gap-1 hover:opacity-90 transition cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>{code}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Inline Add / Edit Form */}
        {editor && (
          <form
            onSubmit={handleSaveEditor}
            className="mx-5 mt-3 p-4 rounded-2xl bg-[#FAF7F2] dark:bg-[#28170C] border-2 border-[#E89C1D]/60 space-y-3 shrink-0"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Landmark className="w-4 h-4 text-[#E89C1D]" />
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#4C2812] dark:text-[#F7BA42]">
                  {editor.mode === "ADD"
                    ? pick("Nouvelle Taxe IATA", "New IATA Tax")
                    : pick(
                        `Modifier la taxe ${editor.code}`,
                        `Edit Tax ${editor.code}`
                      )}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditor(null);
                  setFormError(null);
                }}
                className="text-xs text-[#6E472B] dark:text-[#DECAB1] hover:text-[#4C2812] cursor-pointer flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5" />
                <span>{pick("Annuler", "Cancel")}</span>
              </button>
            </div>

            {formError && (
              <div className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-3">
                <label className="block text-[11px] font-bold text-[#6E472B] dark:text-[#DECAB1] mb-1">
                  {pick("Code IATA *", "IATA Code *")}
                </label>
                <input
                  type="text"
                  value={editor.code}
                  disabled={editor.mode === "EDIT"}
                  maxLength={6}
                  placeholder="ex: YQ, CI3, LF1"
                  onChange={(e) =>
                    setEditor({
                      ...editor,
                      code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""),
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#FAF7F2] font-mono font-black text-sm uppercase disabled:opacity-65 focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                />
              </div>

              <div className="sm:col-span-4">
                <label className="block text-[11px] font-bold text-[#6E472B] dark:text-[#DECAB1] mb-1">
                  {pick("Catégorie *", "Category *")}
                </label>
                <select
                  value={editor.category}
                  onChange={(e) =>
                    setEditor({
                      ...editor,
                      category: e.target.value as IataTaxCategory,
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#FAF7F2] text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                >
                  {IATA_TAX_CATEGORIES.map((cat) => (
                    <option key={cat.value} value={cat.value}>
                      {isEn ? cat.labelEn : cat.labelFr}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-5">
                <label className="block text-[11px] font-bold text-[#6E472B] dark:text-[#DECAB1] mb-1">
                  {pick("Intitulé / Désignation *", "Title / Designation *")}
                </label>
                <input
                  type="text"
                  value={editor.name}
                  placeholder={pick(
                    "ex: Taxe de Sûreté Aéroportuaire (Lomé)",
                    "e.g. Airport Security Charge"
                  )}
                  onChange={(e) =>
                    setEditor({ ...editor, name: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#FAF7F2] text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                />
              </div>

              <div className="sm:col-span-12">
                <label className="block text-[11px] font-bold text-[#6E472B] dark:text-[#DECAB1] mb-1">
                  {pick("Explication détaillée *", "Detailed Explanation *")}
                </label>
                <textarea
                  rows={2}
                  value={editor.description}
                  placeholder={pick(
                    "Décrivez l'objet de la taxe, l'autorité bénéficiaire et son champ d'application...",
                    "Describe the purpose of the tax, collecting authority, and scope..."
                  )}
                  onChange={(e) =>
                    setEditor({ ...editor, description: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-[#321B0A] dark:text-[#FAF7F2] text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div>
                {editor.mode === "EDIT" &&
                  catalogEntries.find((x) => x.code === editor.code)
                    ?.isModified && (
                    <button
                      type="button"
                      onClick={() => handleResetOrDelete(editor.code)}
                      className="px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 hover:bg-amber-100/60 dark:hover:bg-amber-950/40 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>
                        {pick("Rétablir par défaut", "Restore Default")}
                      </span>
                    </button>
                  )}
                {editor.mode === "EDIT" &&
                  catalogEntries.find((x) => x.code === editor.code)
                    ?.isCustom && (
                    <button
                      type="button"
                      onClick={() => handleResetOrDelete(editor.code)}
                      className="px-3 py-1.5 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{pick("Supprimer cette taxe", "Delete Tax")}</span>
                    </button>
                  )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditor(null);
                    setFormError(null);
                  }}
                  className="px-3.5 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-[#6E472B] dark:text-[#DECAB1] text-xs font-bold cursor-pointer hover:bg-[#FAF7F2]"
                >
                  {pick("Annuler", "Cancel")}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#4C2812] hover:bg-[#321B0A] dark:bg-[#E89C1D] dark:hover:bg-[#d98e14] text-[#F7BA42] dark:text-[#1F1209] text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{pick("Enregistrer", "Save")}</span>
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Search & Filter Toolbar */}
        <div className="px-5 py-3 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2]/70 dark:bg-[#28170C]/50 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 shrink-0">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[#8C5214] dark:text-[#E89C1D] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={pick(
                "Rechercher par code (ex : YQ, CI3, BF), nom ou explication...",
                "Search by code (e.g. YQ, CI3), title or explanation..."
              )}
              className="w-full pl-9 pr-8 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-xs text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6E472B] hover:text-[#4C2812] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={categoryFilter}
              onChange={(e) =>
                setCategoryFilter(e.target.value as "ALL" | IataTaxCategory)
              }
              className="px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
            >
              <option value="ALL">
                {pick("Toutes les catégories", "All Categories")}
              </option>
              {IATA_TAX_CATEGORIES.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {isEn ? cat.labelEn : cat.labelFr}
                </option>
              ))}
            </select>

            <div className="inline-flex bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] p-0.5 rounded-xl">
              <button
                type="button"
                onClick={() => setScopeFilter("ALL")}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                  scopeFilter === "ALL"
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                    : "text-[#6E472B] dark:text-[#DECAB1]"
                }`}
              >
                {pick("Toutes", "All")} ({catalogEntries.length})
              </button>
              {observedSet.size > 0 && (
                <button
                  type="button"
                  onClick={() => setScopeFilter("OBSERVED")}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                    scopeFilter === "OBSERVED"
                      ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                      : "text-[#6E472B] dark:text-[#DECAB1]"
                  }`}
                >
                  {pick("Sur billets", "On Tickets")} ({observedSet.size})
                </button>
              )}
              <button
                type="button"
                onClick={() => setScopeFilter("CUSTOM_OR_MODIFIED")}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition ${
                  scopeFilter === "CUSTOM_OR_MODIFIED"
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                    : "text-[#6E472B] dark:text-[#DECAB1]"
                }`}
              >
                {pick("Personnalisées", "Custom")} ({customOrModifiedCount})
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Tax List */}
        <div className="flex-1 overflow-y-auto p-5 space-y-2.5">
          {filteredEntries.length === 0 ? (
            <div className="py-12 text-center space-y-3">
              <p className="text-xs text-[#6E472B] dark:text-[#DECAB1]">
                {pick(
                  "Aucune taxe ne correspond à votre recherche.",
                  "No tax matches your current filters."
                )}
              </p>
              {searchTerm.trim() && (
                <button
                  type="button"
                  onClick={() => openAddForm(searchTerm.trim())}
                  className="px-3.5 py-2 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>
                    {pick(
                      `Créer la taxe "${normalizeTaxCode(searchTerm)}"`,
                      `Create Tax "${normalizeTaxCode(searchTerm)}"`
                    )}
                  </span>
                </button>
              )}
            </div>
          ) : (
            filteredEntries.map((entry) => {
              const isObserved = observedSet.has(entry.code);
              const isEditingThis =
                editor?.mode === "EDIT" && editor.code === entry.code;

              return (
                <div
                  key={entry.code}
                  className={`p-3.5 rounded-2xl border transition-all ${
                    isEditingThis
                      ? "bg-amber-50/70 dark:bg-amber-950/20 border-[#E89C1D]"
                      : "bg-[#FAF7F2]/60 dark:bg-[#28170C]/65 border-[#E6D7C3] dark:border-[#4C2812] hover:border-[#C7A67B] dark:hover:border-[#8C5214]"
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-lg bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-mono font-black text-xs tracking-wide">
                          {entry.code}
                        </span>

                        <span
                          className={`px-2.5 py-0.5 rounded-md border text-[10px] font-bold ${getCategoryBadgeClass(
                            entry.category
                          )}`}
                        >
                          {getCategoryLabel(entry.category)}
                        </span>

                        {entry.isCustom && (
                          <span className="px-2 py-0.5 rounded-md bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300 text-[10px] font-bold">
                            {pick("Ajoutée", "Added")}
                          </span>
                        )}

                        {entry.isModified && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-[10px] font-bold">
                            {pick("Modifiée", "Modified")}
                          </span>
                        )}

                        {isObserved && (
                          <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 text-[10px] font-bold">
                            {pick("Présente sur billets", "In Loaded Tickets")}
                          </span>
                        )}
                      </div>

                      <h4 className="text-xs sm:text-sm font-extrabold text-[#321B0A] dark:text-[#FAF7F2]">
                        {entry.name}
                      </h4>

                      <p className="text-xs text-[#6E472B] dark:text-[#DECAB1] leading-relaxed">
                        {entry.description}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 self-start">
                      <button
                        type="button"
                        onClick={() => openEditForm(entry)}
                        className="px-2.5 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-[#4C2812] dark:text-[#F7BA42] hover:bg-[#E89C1D]/15 text-[11px] font-bold inline-flex items-center gap-1 transition cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>{pick("Éditer", "Edit")}</span>
                      </button>

                      {entry.isModified && (
                        <button
                          type="button"
                          onClick={() => handleResetOrDelete(entry.code)}
                          title={pick(
                            "Rétablir la définition d'origine",
                            "Restore default definition"
                          )}
                          className="p-1.5 rounded-xl border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {entry.isCustom &&
                        (pendingDeleteCode === entry.code ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleResetOrDelete(entry.code)}
                              className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-bold cursor-pointer"
                            >
                              {pick("Confirmer", "Confirm")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDeleteCode(null)}
                              className="px-2 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] text-[10px] font-bold text-[#6E472B] dark:text-[#DECAB1] cursor-pointer"
                            >
                              {pick("Non", "No")}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setPendingDeleteCode(entry.code)}
                            title={pick(
                              "Supprimer cette taxe",
                              "Delete this custom tax"
                            )}
                            className="p-1.5 rounded-xl border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ))}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 bg-[#FAF7F2] dark:bg-[#28170C] border-t border-[#E6D7C3] dark:border-[#4C2812] flex flex-wrap items-center justify-between gap-2 shrink-0 text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
          <span>
            {pick(
              `Affichage : ${filteredEntries.length} sur ${catalogEntries.length} taxe(s) répertoriée(s)`,
              `Showing ${filteredEntries.length} of ${catalogEntries.length} catalogued tax(es)`
            )}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-bold text-xs cursor-pointer hover:opacity-90"
          >
            {pick("Fermer", "Close")}
          </button>
        </div>
      </div>
    </div>
  );
};
