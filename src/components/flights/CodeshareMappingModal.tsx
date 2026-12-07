/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  Plane,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  AIRLINE_PARTNER_NAMES,
  CODESHARE_MAPPINGS_UPDATED_EVENT,
  CodeshareMappingEntry,
  getAllCodeshareMappings,
  removeCustomCodesharePair,
  saveCustomCodesharePair,
} from "../../utils/codeshareMapping";
import { useLanguage } from "../../context/LanguageContext";

interface CodeshareMappingModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type DirectionFilter = "ALL" | "KP_OPERATED" | "PARTNER_OPERATED";

export const CodeshareMappingModal: React.FC<CodeshareMappingModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { pick } = useLanguage();
  const [mappings, setMappings] = useState<CodeshareMappingEntry[]>(() =>
    getAllCodeshareMappings()
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [directionFilter, setDirectionFilter] = useState<DirectionFilter>("ALL");
  const [carrierFilter, setCarrierFilter] = useState<string>("ALL");

  const [marketedInput, setMarketedInput] = useState("");
  const [operatedInput, setOperatedInput] = useState("");
  const [formFeedback, setFormFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setMappings(getAllCodeshareMappings());
  }, [isOpen]);

  useEffect(() => {
    const sync = () => setMappings(getAllCodeshareMappings());
    window.addEventListener(CODESHARE_MAPPINGS_UPDATED_EVENT, sync);
    return () => window.removeEventListener(CODESHARE_MAPPINGS_UPDATED_EVENT, sync);
  }, []);

  const summary = useMemo(() => {
    let kpOperated = 0;
    let partnerOperated = 0;
    let customCount = 0;
    const carrierCounts = new Map<string, number>();

    for (const m of mappings) {
      if (m.operatedCarrier === "KP") kpOperated += 1;
      else partnerOperated += 1;
      if (m.isCustom) customCount += 1;
      const partner = m.marketedCarrier === "KP" ? m.operatedCarrier : m.marketedCarrier;
      carrierCounts.set(partner, (carrierCounts.get(partner) || 0) + 1);
    }

    return {
      total: mappings.length,
      kpOperated,
      partnerOperated,
      customCount,
      carriers: Array.from(carrierCounts.entries()).sort((a, b) => b[1] - a[1]),
    };
  }, [mappings]);

  const filteredMappings = useMemo(() => {
    const q = searchQuery.trim().toUpperCase().replace(/\s+/g, "");
    return mappings.filter((m) => {
      if (directionFilter === "KP_OPERATED" && m.operatedCarrier !== "KP") {
        return false;
      }
      if (directionFilter === "PARTNER_OPERATED" && m.operatedCarrier === "KP") {
        return false;
      }
      if (
        carrierFilter !== "ALL" &&
        m.marketedCarrier !== carrierFilter &&
        m.operatedCarrier !== carrierFilter
      ) {
        return false;
      }
      if (!q) return true;
      const tokens = [
        m.marketed,
        `${m.marketedCarrier}${m.marketedNumber}`,
        m.operated,
        `${m.operatedCarrier}${m.operatedNumber}`,
        AIRLINE_PARTNER_NAMES[m.marketedCarrier] || "",
        AIRLINE_PARTNER_NAMES[m.operatedCarrier] || "",
      ]
        .join(" ")
        .toUpperCase()
        .replace(/\s+/g, "");
      return tokens.includes(q);
    });
  }, [mappings, searchQuery, directionFilter, carrierFilter]);

  if (!isOpen) return null;

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const saved = saveCustomCodesharePair(marketedInput, operatedInput);
      setMarketedInput("");
      setOperatedInput("");
      setFormFeedback({
        type: "success",
        message: pick(
          `Correspondance ajoutée : ${saved.marketed} ↔ ${saved.operated}.`,
          `Mapping added: ${saved.marketed} ↔ ${saved.operated}.`
        ),
      });
    } catch (err) {
      setFormFeedback({
        type: "error",
        message:
          err instanceof Error
            ? err.message
            : pick(
                "Format invalide (ex: ET1051 et KP051).",
                "Invalid flight format (e.g. ET1051 and KP051)."
              ),
      });
    }
  };

  const handleRemoveCustom = (marketed: string) => {
    removeCustomCodesharePair(marketed);
    setFormFeedback({
      type: "success",
      message: pick(
        `Correspondance personnalisée ${marketed} supprimée.`,
        `Custom mapping ${marketed} removed.`
      ),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] flex flex-col bg-white dark:bg-[#1F1209] rounded-3xl border border-[#E6D7C3] dark:border-[#4C2812] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 bg-[#4C2812] dark:bg-[#2E180A] border-b border-[#321B0A] dark:border-[#5C351B] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-[#E89C1D]/20 text-[#F7BA42] shrink-0">
              <ArrowLeftRight className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-extrabold text-[#FAF7F2] truncate">
                {pick(
                  "Table de Correspondance Codeshare (KP ↔ Partenaires)",
                  "Codeshare Flight Mapping Table (KP ↔ Partners)"
                )}
              </h3>
              <p className="text-xs text-[#DECAB1] font-mono tabular-nums truncate">
                {summary.total} {pick("correspondances", "mappings")} ·{" "}
                {summary.kpOperated} {pick("opérés KP", "KP-operated")} ·{" "}
                {summary.partnerOperated} {pick("opérés partenaires", "partner-operated")}
                {summary.customCount > 0
                  ? ` · ${summary.customCount} ${pick("personnalisée(s)", "custom")}`
                  : ""}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-[#FAF7F2] transition cursor-pointer shrink-0"
            aria-label={pick("Fermer", "Close")}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filters & Add Form */}
        <div className="px-6 py-4 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                {
                  id: "ALL" as const,
                  label: pick(`Toutes (${summary.total})`, `All (${summary.total})`),
                },
                {
                  id: "KP_OPERATED" as const,
                  label: pick(
                    `Opérés KP (${summary.kpOperated})`,
                    `KP Operated (${summary.kpOperated})`
                  ),
                },
                {
                  id: "PARTNER_OPERATED" as const,
                  label: pick(
                    `Opérés Partenaires (${summary.partnerOperated})`,
                    `Partner Operated (${summary.partnerOperated})`
                  ),
                },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDirectionFilter(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer tabular-nums ${
                    directionFilter === tab.id
                      ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] border-[#4C2812] dark:border-[#E89C1D]"
                      : "bg-white dark:bg-[#1F1209] text-[#4C2812] dark:text-[#FAF7F2] border-[#E6D7C3] dark:border-[#5C351B] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <select
                value={carrierFilter}
                onChange={(e) => setCarrierFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-xs font-semibold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
              >
                <option value="ALL">
                  {pick("Tous partenaires", "All carriers")}
                </option>
                {summary.carriers.map(([code, count]) => (
                  <option key={code} value={code}>
                    {code} ({AIRLINE_PARTNER_NAMES[code] || code}) · {count}
                  </option>
                ))}
              </select>

              <div className="relative w-52">
                <Search className="w-3.5 h-3.5 text-[#8C5214] dark:text-[#F7BA42] absolute left-2.5 top-2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={pick("ET1051, KP051, HC...", "ET1051, KP051, HC...")}
                  className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-xs font-mono font-semibold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                />
              </div>
            </div>
          </div>

          {/* Add custom mapping inline form */}
          <form
            onSubmit={handleAddCustom}
            className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#E6D7C3]/70 dark:border-[#4C2812]/70"
          >
            <span className="text-[11px] font-bold text-[#6E472B] dark:text-[#DECAB1]">
              {pick("Ajouter / ajuster :", "Add / override:")}
            </span>
            <input
              type="text"
              value={marketedInput}
              onChange={(e) => setMarketedInput(e.target.value.toUpperCase())}
              placeholder={pick("Marketed (ex: ET1051)", "Marketed (e.g. ET1051)")}
              className="w-40 px-2.5 py-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-xs font-mono font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
            />
            <ArrowLeftRight className="w-3.5 h-3.5 text-[#8C5214] dark:text-[#F7BA42] shrink-0" />
            <input
              type="text"
              value={operatedInput}
              onChange={(e) => setOperatedInput(e.target.value.toUpperCase())}
              placeholder={pick("Operated (ex: KP051)", "Operated (e.g. KP051)")}
              className="w-40 px-2.5 py-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-xs font-mono font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
            />
            <button
              type="submit"
              disabled={!marketedInput.trim() || !operatedInput.trim()}
              className="px-3 py-1.5 rounded-lg bg-[#E89C1D] hover:bg-[#d48b13] disabled:opacity-45 text-[#1F1209] text-xs font-extrabold inline-flex items-center gap-1 transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{pick("Enregistrer", "Save")}</span>
            </button>

            {formFeedback && (
              <span
                className={`text-xs font-semibold ml-1 ${
                  formFeedback.type === "success"
                    ? "text-emerald-700 dark:text-emerald-400"
                    : "text-rose-700 dark:text-rose-400"
                }`}
              >
                {formFeedback.message}
              </span>
            )}
          </form>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-y-auto">
          {filteredMappings.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
              {pick(
                "Aucune correspondance ne correspond à ce filtre.",
                "No codeshare mapping matches this filter."
              )}
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-[#F3E9D8] dark:bg-[#2E180A] text-[#4C2812] dark:text-[#F7BA42] border-b border-[#E6D7C3] dark:border-[#5C351B] text-[11px] font-bold uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 pl-6 pr-3 w-12 text-center">#</th>
                  <th className="py-2.5 px-3">
                    {pick("Vol Commercialisé (Marketed)", "Marketed Flight")}
                  </th>
                  <th className="py-2.5 px-3">
                    {pick("Vol Opéré (Operated)", "Operated Flight")}
                  </th>
                  <th className="py-2.5 px-3">
                    {pick("Partenaire / Exploitation", "Partner / Operation")}
                  </th>
                  <th className="py-2.5 pr-6 pl-3 text-right">
                    {pick("Statut", "Source")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70">
                {filteredMappings.map((entry, idx) => {
                  const isKpOperated = entry.operatedCarrier === "KP";
                  const marketedName =
                    AIRLINE_PARTNER_NAMES[entry.marketedCarrier] ||
                    entry.marketedCarrier;
                  const operatedName =
                    AIRLINE_PARTNER_NAMES[entry.operatedCarrier] ||
                    entry.operatedCarrier;

                  return (
                    <tr
                      key={`${entry.marketed}-${entry.operated}`}
                      className={
                        idx % 2 === 0
                          ? "bg-white dark:bg-[#1F1209] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                          : "bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11]"
                      }
                    >
                      <td className="py-2.5 pl-6 pr-3 text-center font-mono text-[11px] text-[#6E472B] dark:text-[#DECAB1] tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-[#321B0A] dark:text-[#FAF7F2] whitespace-nowrap">
                        <span className="inline-flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-[#F3E9D8] dark:bg-[#3A2212] text-[#4C2812] dark:text-[#F7BA42] tabular-nums">
                            {entry.marketed}
                          </span>
                          <span className="font-sans text-[11px] font-medium text-[#6E472B] dark:text-[#DECAB1]">
                            {marketedName}
                          </span>
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-extrabold whitespace-nowrap">
                        <span className="inline-flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded tabular-nums ${
                              isKpOperated
                                ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                                : "bg-sky-100 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200 border border-sky-200 dark:border-sky-800/70"
                            }`}
                          >
                            {entry.operated}
                          </span>
                          <span className="font-sans text-[11px] font-medium text-[#6E472B] dark:text-[#DECAB1]">
                            {operatedName}
                          </span>
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                        {isKpOperated ? (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-[#4C2812] dark:text-[#F7BA42]">
                            <Plane className="w-3 h-3 text-[#E89C1D] shrink-0" />
                            {pick(
                              `Vendu par ${entry.marketedCarrier} · Opéré par ASKY (${entry.operated})`,
                              `Marketed by ${entry.marketedCarrier} · Operated by ASKY (${entry.operated})`
                            )}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 font-semibold text-sky-800 dark:text-sky-300">
                            <Plane className="w-3 h-3 shrink-0" />
                            {pick(
                              `Vendu par KP (${entry.marketed}) · Opéré par ${entry.operatedCarrier} (${entry.operated})`,
                              `Marketed by KP (${entry.marketed}) · Operated by ${entry.operatedCarrier} (${entry.operated})`
                            )}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-6 pl-3 text-right whitespace-nowrap">
                        {entry.isCustom ? (
                          <div className="inline-flex items-center gap-2">
                            <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                              {pick("Personnalisée", "Custom")}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveCustom(entry.marketed)}
                              className="p-1 rounded-lg border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                              title={pick(
                                "Supprimer cette correspondance personnalisée",
                                "Remove custom mapping"
                              )}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] font-medium text-[#6E472B]/80 dark:text-[#DECAB1]/80">
                            {pick("Officielle", "Standard")}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
