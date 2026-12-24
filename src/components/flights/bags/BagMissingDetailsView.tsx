/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import {
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileWarning,
  Terminal,
} from "lucide-react";
import { useLanguage } from "../../../context/LanguageContext";
import { TablePagination } from "../../ui/TablePagination";

export type MissingBtFilterMode =
  | "ALL"
  | "PNR_ABSENT"
  | "TAG_PARTIAL"
  | "NO_MANIFEST_BAG"
  | "MISSING_WEIGHT"
  | "EXCESS_ONLY";

export interface MissingBtAuditRow {
  key: string;
  pnr: string;
  isValidPnr: boolean;
  status: "PNR_ABSENT" | "TAG_PARTIAL";
  hasManifestBags: boolean;
  passengers: string[];
  flights: string[];
  dates: string[];
  origins: string[];
  destinations: string[];
  tags: string[];
  missingBagsCount: number;
  totalBagsCount: number;
  missingWeightCount: number;
  knownWeightKg: number;
  hasExcess: boolean;
}

export interface MissingBtSummary {
  totalScopedBags: number;
  importedScopedBags: number;
  missingScopedBags: number;
  coveragePct: number;
  totalDistinctPnrs: number;
  importedDistinctPnrs: number;
  pnrCoveragePct: number;
  validMissingPnrsCount: number;
  pnrAbsentCount: number;
  tagPartialCount: number;
  noManifestBagsPnrsCount: number;
  missingWeightPnrsCount: number;
  excessPnrsCount: number;
  impactedOriginsCount: number;
  impactedFlightsCount: number;
}

interface BagMissingDetailsViewProps {
  rows: MissingBtAuditRow[];
  filteredRows: MissingBtAuditRow[];
  paginatedRows: MissingBtAuditRow[];
  summary: MissingBtSummary;
  filterMode: MissingBtFilterMode;
  onFilterModeChange: (mode: MissingBtFilterMode) => void;
  selectedPnrs: Set<string>;
  onClearSelectedPnrs: () => void;
  onTogglePnr: (pnr: string) => void;
  onToggleSelectAll: () => void;
  allFilteredValidSelected: boolean;
  filteredValidMissingPnrsCount: number;
  targetPnrsCount: number;
  showPreview: boolean;
  onTogglePreview: () => void;
  previewText: string;
  copiedMissing: boolean;
  copiedSinglePnr: string | null;
  onCopyMissing: () => void;
  onDownloadMissing: () => void;
  onCopySinglePnr: (pnr: string) => void;
  page: number;
  pageSize: number;
  onPageChange: (p: number) => void;
  onPageSizeChange: (sz: number) => void;
}

export const BagMissingDetailsView: React.FC<BagMissingDetailsViewProps> = ({
  rows,
  filteredRows,
  paginatedRows,
  summary,
  filterMode,
  onFilterModeChange,
  selectedPnrs,
  onClearSelectedPnrs,
  onTogglePnr,
  onToggleSelectAll,
  allFilteredValidSelected,
  filteredValidMissingPnrsCount,
  targetPnrsCount,
  showPreview,
  onTogglePreview,
  previewText,
  copiedMissing,
  copiedSinglePnr,
  onCopyMissing,
  onDownloadMissing,
  onCopySinglePnr,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
}) => {
  const { locale, pick } = useLanguage();

  return (
    <div className="space-y-4">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Couverture PNR", "PNR Coverage")}</span>
            <span className="font-mono font-extrabold text-[#321B0A] dark:text-[#FAF7F2]">
              {summary.pnrCoveragePct}%
            </span>
          </div>
          <div className="w-full h-2.5 bg-[#FAF7F2] dark:bg-[#28170C] rounded-full overflow-hidden border border-[#E6D7C3]/70 dark:border-[#5C351B]">
            <div
              className={`h-full rounded-full transition-all ${
                summary.pnrCoveragePct >= 95
                  ? "bg-emerald-500"
                  : summary.pnrCoveragePct >= 70
                  ? "bg-amber-500"
                  : "bg-rose-500"
              }`}
              style={{
                width: `${Math.min(100, Math.max(0, summary.pnrCoveragePct))}%`,
              }}
            />
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {summary.importedDistinctPnrs.toLocaleString(locale)} /{" "}
            {summary.totalDistinctPnrs.toLocaleString(locale)} PNR ·{" "}
            {summary.importedScopedBags.toLocaleString(locale)} /{" "}
            {summary.totalScopedBags.toLocaleString(locale)} {pick("bag.", "bags")}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("PNR Manquants (Valides)", "Missing PNRs (Valid)")}</span>
            <Terminal className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-rose-600 dark:text-rose-400">
            {summary.validMissingPnrsCount.toLocaleString(locale)}
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {summary.pnrAbsentCount} {pick("absents", "absent")} ·{" "}
            {summary.tagPartialCount} {pick("partiels", "partial")} ·{" "}
            {summary.noManifestBagsPnrsCount} {pick("(0 bag.)", "(0 bag)")}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Bagages sans Détails", "Bags Missing Details")}</span>
            <FileWarning className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-amber-600 dark:text-amber-400">
            {summary.missingScopedBags.toLocaleString(locale)}
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {summary.missingWeightPnrsCount}{" "}
            {pick("PNR avec poids manquant", "PNRs w/ missing weight")}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Stations & Vols Impactés", "Impacted Stations & Flights")}</span>
            <Building2 className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2]">
            {summary.impactedOriginsCount}{" "}
            <span className="text-sm font-bold text-[#8C5214]">
              {pick("esc.", "stns")}
            </span>
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {summary.impactedFlightsCount}{" "}
            {pick("vols concernés", "flights affected")}
          </div>
        </div>
      </div>

      {/* Filter & Request Export Panel */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-3 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                {
                  id: "ALL" as MissingBtFilterMode,
                  label: `${pick("Tous", "All")} (${rows.length})`,
                },
                {
                  id: "PNR_ABSENT" as MissingBtFilterMode,
                  label: `${pick("Détails absents", "Details missing")} (${summary.pnrAbsentCount})`,
                },
                {
                  id: "NO_MANIFEST_BAG" as MissingBtFilterMode,
                  label: `${pick("0 bag. manifeste", "No manifest bag")} (${summary.noManifestBagsPnrsCount})`,
                },
                {
                  id: "TAG_PARTIAL" as MissingBtFilterMode,
                  label: `${pick("Tag non trouvé", "Tag Missing")} (${summary.tagPartialCount})`,
                },
                {
                  id: "MISSING_WEIGHT" as MissingBtFilterMode,
                  label: `${pick("Poids manquant", "Missing Weight")} (${summary.missingWeightPnrsCount})`,
                },
                {
                  id: "EXCESS_ONLY" as MissingBtFilterMode,
                  label: `${pick("Excédent", "Excess")} (${summary.excessPnrsCount})`,
                },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => onFilterModeChange(pill.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer border ${
                  filterMode === pill.id
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] border-[#4C2812] dark:border-[#E89C1D] shadow-xs"
                    : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#5C351B] hover:border-[#E89C1D]"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedPnrs.size > 0 && (
              <button
                type="button"
                onClick={onClearSelectedPnrs}
                className="px-2.5 py-2 rounded-xl text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
              >
                {pick(
                  `Désélectionner (${selectedPnrs.size})`,
                  `Clear (${selectedPnrs.size})`
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onTogglePreview}
              disabled={targetPnrsCount === 0}
              className="px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[#4C2812] dark:text-[#F7BA42] font-semibold text-xs inline-flex items-center gap-1.5 hover:bg-[#E89C1D]/15 transition cursor-pointer disabled:opacity-45"
            >
              {showPreview ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
              <span>{pick("Aperçu", "Preview")}</span>
            </button>

            <button
              type="button"
              onClick={onCopyMissing}
              disabled={targetPnrsCount === 0}
              className="px-3 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[#4C2812] dark:text-[#F7BA42] font-semibold text-xs inline-flex items-center gap-1.5 hover:bg-[#E89C1D]/15 transition cursor-pointer disabled:opacity-45"
            >
              {copiedMissing ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>
                {pick("Copier", "Copy")} ({targetPnrsCount})
              </span>
            </button>

            <button
              type="button"
              onClick={onDownloadMissing}
              disabled={targetPnrsCount === 0}
              className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs inline-flex items-center gap-1.5 shadow-xs transition cursor-pointer disabled:opacity-45"
            >
              <Terminal className="w-3.5 h-3.5" />
              <span>
                {selectedPnrs.size > 0
                  ? pick(
                      `Exporter sélection (${targetPnrsCount})`,
                      `Export Selected (${targetPnrsCount})`
                    )
                  : pick(
                      `Exporter manquants (${targetPnrsCount})`,
                      `Export Missing (${targetPnrsCount})`
                    )}
              </span>
            </button>
          </div>
        </div>

        {showPreview && targetPnrsCount > 0 && (
          <div className="rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-slate-950 text-amber-300 p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-300">
              <span>
                {pick(
                  `${targetPnrsCount} requête(s) prête(s) — export .txt (max 1300/fichier)`,
                  `${targetPnrsCount} request(s) ready — .txt export (max 1300/file)`
                )}
              </span>
            </div>
            <pre className="max-h-48 overflow-y-auto text-xs font-mono leading-relaxed whitespace-pre-wrap select-all">
              {previewText}
            </pre>
          </div>
        )}
      </div>

      {/* Audit Table */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-xs">
        {filteredRows.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
            <div className="text-sm font-bold text-[#321B0A] dark:text-[#FAF7F2]">
              {rows.length === 0
                ? pick(
                    "Tous les dossiers de cette période disposent de leurs détails bagages.",
                    "All records in this period have imported baggage details."
                  )
                : pick(
                    "Aucun PNR ne correspond à ce filtre.",
                    "No PNRs match this filter."
                  )}
            </div>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-[#FAF7F2] dark:bg-[#28170C] border-b border-[#E6D7C3] dark:border-[#4C2812] text-[10px] uppercase tracking-wider font-bold text-[#6E472B] dark:text-[#DECAB1]">
                  <tr>
                    <th className="py-3 px-3 w-10 text-center">
                      <input
                        type="checkbox"
                        checked={allFilteredValidSelected}
                        onChange={onToggleSelectAll}
                        disabled={filteredValidMissingPnrsCount === 0}
                        className="rounded border-[#E6D7C3] accent-[#4C2812] dark:accent-[#E89C1D] cursor-pointer"
                        title={pick(
                          "Tout sélectionner / désélectionner",
                          "Select / deselect all"
                        )}
                      />
                    </th>
                    <th className="py-3 px-3">PNR</th>
                    <th className="py-3 px-3">{pick("Diagnostic", "Status")}</th>
                    <th className="py-3 px-3">{pick("Passager(s)", "Passenger(s)")}</th>
                    <th className="py-3 px-3">{pick("Vols / Dates", "Flights / Dates")}</th>
                    <th className="py-3 px-3">{pick("Trajet", "Route")}</th>
                    <th className="py-3 px-3 text-right">{pick("Bag. Manq.", "Missing")}</th>
                    <th className="py-3 px-3">{pick("Étiquettes (Tags)", "Bag Tags")}</th>
                    <th className="py-3 px-3 text-right">{pick("Poids connu", "Known Wt")}</th>
                    <th className="py-3 px-3 text-right">{pick("Action", "Action")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6D7C3]/60 dark:divide-[#4C2812]">
                  {paginatedRows.map((row) => {
                    const isChecked = row.isValidPnr && selectedPnrs.has(row.pnr);
                    return (
                      <tr
                        key={row.key}
                        className={`hover:bg-[#FAF7F2]/80 dark:hover:bg-[#28170C]/60 transition ${
                          isChecked ? "bg-amber-50/60 dark:bg-amber-950/20" : ""
                        }`}
                      >
                        <td className="py-2.5 px-3 text-center">
                          {row.isValidPnr ? (
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => onTogglePnr(row.pnr)}
                              className="rounded border-[#E6D7C3] accent-[#4C2812] dark:accent-[#E89C1D] cursor-pointer"
                            />
                          ) : (
                            <span className="text-[10px] text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-extrabold text-[#321B0A] dark:text-[#FAF7F2] whitespace-nowrap">
                          {row.isValidPnr ? (
                            row.pnr
                          ) : (
                            <span className="text-rose-600 dark:text-rose-400 font-semibold text-[11px]">
                              {pick("PNR absent", "No PNR")}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {row.status === "PNR_ABSENT" ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
                              {pick("Détails absents", "Details missing")}
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                              {pick("Tag non trouvé", "Tag missing")}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-[#321B0A] dark:text-[#FAF7F2] max-w-[210px] truncate">
                          {row.passengers.join(", ") || "—"}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap">
                          <div className="font-bold text-[#4C2812] dark:text-[#F7BA42]">
                            {row.flights.join(", ") || "—"}
                          </div>
                          <div className="text-[10px] text-[#6E472B] dark:text-[#DECAB1]">
                            {row.dates.join(", ")}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] whitespace-nowrap text-[#321B0A] dark:text-[#FAF7F2]">
                          {row.origins.join("/")} → {row.destinations.join("/")}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <span className="font-extrabold text-rose-600 dark:text-rose-400">
                            {row.missingBagsCount}
                          </span>
                          {row.totalBagsCount > row.missingBagsCount && (
                            <span className="text-[10px] text-[#6E472B] dark:text-[#DECAB1]">
                              {" "}
                              / {row.totalBagsCount}
                            </span>
                          )}
                          {row.hasExcess && (
                            <span className="ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-200/70 text-amber-900 dark:bg-amber-900/50 dark:text-amber-200">
                              EXC
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[10.5px] text-[#6E472B] dark:text-[#DECAB1] max-w-[220px]">
                          {row.tags.length > 0 ? (
                            <span className="break-all">
                              {row.tags.slice(0, 4).join(", ")}
                              {row.tags.length > 4
                                ? ` +${row.tags.length - 4}`
                                : ""}
                            </span>
                          ) : (
                            <span className="italic">
                              {row.hasManifestBags
                                ? pick("Déclaré sans tag", "Declared, no tag")
                                : pick(
                                    "0 bag. manifeste (vérifier annulés)",
                                    "0 manifest bags (check cancelled)"
                                  )}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {row.knownWeightKg > 0 ? (
                            <span>{row.knownWeightKg} kg</span>
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 font-bold">
                              —
                            </span>
                          )}
                          {row.missingWeightCount > 0 && (
                            <div className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold">
                              {row.missingWeightCount} {pick("sans poids", "no wt")}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {row.isValidPnr ? (
                            <button
                              type="button"
                              onClick={() => onCopySinglePnr(row.pnr)}
                              className="px-2 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#E89C1D]/20 text-[#4C2812] dark:text-[#F7BA42] text-[10.5px] font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                              title={pick(
                                `Copier la requête pour ${row.pnr}`,
                                `Copy request for ${row.pnr}`
                              )}
                            >
                              {copiedSinglePnr === row.pnr ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-600" />
                                  <span>{pick("Copié", "Copied")}</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>{pick("Copier", "Copy")}</span>
                                </>
                              )}
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-400">N/A</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <TablePagination
              currentPage={page}
              totalItems={filteredRows.length}
              pageSize={pageSize}
              onPageChange={onPageChange}
              onPageSizeChange={(size) => {
                onPageSizeChange(size);
                onPageChange(1);
              }}
              itemLabel={pick("PNR", "PNRs")}
            />
          </>
        )}
      </div>
    </div>
  );
};
