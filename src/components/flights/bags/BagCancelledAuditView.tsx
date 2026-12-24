/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Check,
  Copy,
  Eye,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Trash2,
  Users,
} from "lucide-react";
import {
  BagItemAuditRow,
  exportCancelledBagsToExcel,
  exportCancelledBagsToPDF,
  normalizePnrCode,
} from "../../../utils/baggageAudit";
import { useLanguage } from "../../../context/LanguageContext";
import { useAgentDirectory } from "../../../utils/agentDirectory";
import { TablePagination } from "../../ui/TablePagination";

interface BagCancelledAuditViewProps {
  rows: BagItemAuditRow[];
  scopeLabel: string;
  onSelectBag: (id: string) => void;
}

export const BagCancelledAuditView: React.FC<BagCancelledAuditViewProps> = ({
  rows,
  scopeLabel,
  onSelectBag,
}) => {
  const { locale, pick } = useLanguage();
  const { resolveAgentName } = useAgentDirectory();

  const [stationFilter, setStationFilter] = useState<string>("ALL");
  const [recheckFilter, setRecheckFilter] = useState<"ALL" | "WITH_ACTIVE" | "NO_ACTIVE">("ALL");
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);
  const [copiedTag, setCopiedTag] = useState<string | null>(null);

  const cancelledRows = useMemo(
    () => rows.filter((r) => Boolean(r.bag.isCancelled)),
    [rows]
  );

  const stats = useMemo(() => {
    const paxSet = new Set<string>();
    const pnrSet = new Set<string>();
    const stationCounts = new Map<string, number>();
    let withActiveReplacement = 0;

    for (const r of cancelledRows) {
      paxSet.add(`${r.flightId}-${r.pax.id}`);
      const pnr = normalizePnrCode(r.pax.pnr);
      if (pnr.length >= 5) pnrSet.add(pnr);
      const st = r.bag.checkinStation || r.origin || "N/D";
      stationCounts.set(st, (stationCounts.get(st) || 0) + 1);
      if ((r.reconciled.activeBagsCount || 0) > 0) {
        withActiveReplacement++;
      }
    }

    const byStation = Array.from(stationCounts.entries())
      .map(([station, count]) => ({ station, count }))
      .sort((a, b) => b.count - a.count || a.station.localeCompare(b.station));

    return {
      totalCancelled: cancelledRows.length,
      paxCount: paxSet.size,
      pnrCount: pnrSet.size,
      stationsCount: stationCounts.size,
      withActiveReplacement,
      withoutActiveReplacement: cancelledRows.length - withActiveReplacement,
      byStation,
    };
  }, [cancelledRows]);

  const filtered = useMemo(() => {
    return cancelledRows
      .filter((r) => {
        const st = r.bag.checkinStation || r.origin || "N/D";
        if (stationFilter !== "ALL" && st !== stationFilter) return false;
        const hasActive = (r.reconciled.activeBagsCount || 0) > 0;
        if (recheckFilter === "WITH_ACTIVE" && !hasActive) return false;
        if (recheckFilter === "NO_ACTIVE" && hasActive) return false;
        return true;
      })
      .sort(
        (a, b) =>
          (b.bag.checkinTimestamp || 0) - (a.bag.checkinTimestamp || 0) ||
          a.bagTag.localeCompare(b.bagTag)
      );
  }, [cancelledRows, stationFilter, recheckFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginated = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, safePage, pageSize]);

  const handleCopyTag = async (tag: string) => {
    await navigator.clipboard.writeText(tag);
    setCopiedTag(tag);
    setTimeout(() => setCopiedTag(null), 1400);
  };

  return (
    <div className="space-y-4">
      {/* Audit Notice Banner */}
      <div className="bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-900/70 rounded-2xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-xs text-rose-900 dark:text-rose-200">
          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">
              {pick(
                "Audit des bagages supprimés (CXLD)",
                "Audit of Cancelled Bags (CXLD)"
              )}
            </div>
            <div className="text-[11px] opacity-90">
              {pick(
                "Ces bagages sont listés uniquement pour contrôle et sont exclus des calculs de poids, d'excédents et d'écarts sans EMD.",
                "These bags are listed strictly for audit and are excluded from weight, excess, and uncovered gap calculations."
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={() =>
              exportCancelledBagsToPDF({
                rows: filtered,
                scopeLabel,
                language: locale === "fr-FR" ? "fr" : "en",
              })
            }
            className="px-3 py-1.5 rounded-xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-[#1F1209] hover:bg-rose-100/70 dark:hover:bg-rose-950/60 text-rose-800 dark:text-rose-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 transition whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5 text-rose-600" />
            <span>{pick("Exporter PDF", "Export PDF")}</span>
          </button>
          <button
            type="button"
            disabled={filtered.length === 0}
            onClick={() =>
              exportCancelledBagsToExcel({
                rows: filtered,
                language: locale === "fr-FR" ? "fr" : "en",
              })
            }
            className="px-3 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 transition whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>{pick("Exporter Excel", "Export Excel")}</span>
          </button>
        </div>
      </div>

      {/* 4-Card KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Total CXLD", "Total CXLD")}</span>
            <Trash2 className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-rose-600 dark:text-rose-400">
            {stats.totalCancelled.toLocaleString(locale)}
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {pick("exclus des totaux", "excluded from totals")}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Passagers / PNR", "Passengers / PNRs")}</span>
            <Users className="w-4 h-4 text-[#E89C1D]" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2]">
            {stats.paxCount.toLocaleString(locale)}
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {stats.pnrCount} {pick("PNR distincts", "distinct PNRs")}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Stations concernées", "Impacted Stations")}</span>
            <Building2 className="w-4 h-4 text-indigo-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2]">
            {stats.stationsCount}
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {stats.byStation[0]
              ? `${pick("Top :", "Top:")} ${stats.byStation[0].station} (${stats.byStation[0].count})`
              : "—"}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 space-y-1">
          <div className="flex items-center justify-between text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            <span>{pick("Avec bagage actif", "With Active Bag")}</span>
            <RefreshCw className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-extrabold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {stats.withActiveReplacement}
          </div>
          <div className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {stats.withoutActiveReplacement}{" "}
            {pick("sans bagage actif", "with 0 active bags")}
          </div>
        </div>
      </div>

      {/* Filter Bar (Station breakdown chips + Recheck status) */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setRecheckFilter("ALL");
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                recheckFilter === "ALL"
                  ? "bg-rose-700 text-white border-rose-700"
                  : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#5C351B]"
              }`}
            >
              {pick("Tous", "All")} ({stats.totalCancelled})
            </button>
            <button
              type="button"
              onClick={() => {
                setRecheckFilter("WITH_ACTIVE");
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                recheckFilter === "WITH_ACTIVE"
                  ? "bg-emerald-700 text-white border-emerald-700"
                  : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#5C351B]"
              }`}
            >
              {pick("Réenregistrés", "Has Active Bag")} ({stats.withActiveReplacement})
            </button>
            <button
              type="button"
              onClick={() => {
                setRecheckFilter("NO_ACTIVE");
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                recheckFilter === "NO_ACTIVE"
                  ? "bg-amber-600 text-white border-amber-600"
                  : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#5C351B]"
              }`}
            >
              {pick("Sans bagage actif", "No Active Bag")} ({stats.withoutActiveReplacement})
            </button>
          </div>

          {stats.byStation.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setStationFilter("ALL");
                  setPage(1);
                }}
                className={`px-2 py-0.5 rounded-md text-[10.5px] font-mono font-bold cursor-pointer border ${
                  stationFilter === "ALL"
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] border-[#4C2812] dark:border-[#E89C1D]"
                    : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#5C351B]"
                }`}
              >
                {pick("Toutes stations", "All stations")}
              </button>
              {stats.byStation.slice(0, 10).map((s) => (
                <button
                  key={s.station}
                  type="button"
                  onClick={() => {
                    setStationFilter(stationFilter === s.station ? "ALL" : s.station);
                    setPage(1);
                  }}
                  className={`px-2 py-0.5 rounded-md text-[10.5px] font-mono font-bold cursor-pointer border ${
                    stationFilter === s.station
                      ? "bg-rose-600 text-white border-rose-600"
                      : "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-900"
                  }`}
                >
                  {s.station}: {s.count}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Cancelled Bags Table */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-xs">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Trash2 className="w-8 h-8 text-rose-300 dark:text-rose-800 mx-auto" />
            <div className="text-xs font-semibold text-[#6E472B] dark:text-[#DECAB1]">
              {pick(
                "Aucun bagage supprimé (CXLD) dans cette sélection.",
                "No cancelled (CXLD) bags in this selection."
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-rose-900 dark:bg-rose-950 text-rose-100 border-b border-rose-800 text-[11px] font-semibold uppercase tracking-wider">
                    <th className="py-3 pl-5 pr-3">{pick("N° Bagage", "Bag No.")}</th>
                    <th className="py-3 px-3">{pick("Poids", "Weight")}</th>
                    <th className="py-3 px-3">{pick("Origine", "Origin")}</th>
                    <th className="py-3 px-2.5 whitespace-nowrap">Pax Dest</th>
                    <th className="py-3 px-2.5 whitespace-nowrap">Bag Dest</th>
                    <th className="py-3 px-3">{pick("Passager / PNR", "Passenger / PNR")}</th>
                    <th className="py-3 px-3">{pick("Vol / Date", "Flight / Date")}</th>
                    <th className="py-3 px-3">{pick("Station / Agent / Heure", "Station / Agent / Time")}</th>
                    <th className="py-3 px-3">{pick("Dossier actif", "Active Dossier")}</th>
                    <th className="py-3 pr-5 pl-3 text-right">{pick("Détails", "Details")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]/70 font-mono">
                  {paginated.map((r, idx) => {
                    const b = r.bag;
                    const p = r.pax;
                    const activeCount = r.reconciled.activeBagsCount || 0;
                    const paxD = (r.paxDestination || r.destination || "").toUpperCase();
                    const bagD = (r.bagDestination || b.destination || r.destination || "").toUpperCase();
                    const isDestDiff = Boolean(paxD && bagD && paxD !== bagD);
                    return (
                      <tr
                        key={r.id}
                        onClick={() => onSelectBag(r.id)}
                        className={`cursor-pointer transition-colors ${
                          idx % 2 === 0
                            ? "bg-rose-50/40 dark:bg-rose-950/20 hover:bg-rose-100/60 dark:hover:bg-rose-950/40"
                            : "bg-white dark:bg-[#1F1209] hover:bg-rose-100/50 dark:hover:bg-rose-950/35"
                        }`}
                      >
                        <td className="py-3 pl-5 pr-3 font-bold whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span className="text-rose-700 dark:text-rose-300">
                              {b.carrier || "KP"} {b.tag}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCopyTag(b.tag);
                              }}
                              className="p-1 rounded hover:bg-rose-200/50 text-[#6E472B] dark:text-[#DECAB1] cursor-pointer"
                              title={pick("Copier N° bagage", "Copy bag number")}
                            >
                              {copiedTag === b.tag ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                          <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-rose-600 text-white font-sans font-black text-[9px] uppercase">
                            CXLD
                          </span>
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap font-bold text-rose-700 dark:text-rose-300">
                          {b.hasMissingWeight ? "N/D" : `${b.weight} kg`}
                        </td>

                        <td className="py-3 px-3 whitespace-nowrap font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                          {r.origin || "—"}
                        </td>

                        <td className="py-3 px-2.5 whitespace-nowrap font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                          {paxD || "—"}
                        </td>

                        <td className="py-3 px-2.5 whitespace-nowrap">
                          <span
                            className={
                              isDestDiff
                                ? "inline-flex items-center px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700 font-bold"
                                : "font-bold text-[#8C5214] dark:text-[#F7BA42]"
                            }
                          >
                            {bagD || "—"}
                          </span>
                        </td>

                        <td className="py-3 px-3 font-sans">
                          <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                            {p.fullNameDisplay}
                          </div>
                          <div className="font-mono text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                            {p.pnr ? (
                              <span className="font-black text-[#8C5214] dark:text-[#F7BA42]">
                                {p.pnr}
                              </span>
                            ) : (
                              "—"
                            )}{" "}
                            · {p.cabinClass}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-[11px] whitespace-nowrap">
                          <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                            {r.flightLabel}
                          </div>
                          <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42]">
                            {r.date}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-[11px] whitespace-nowrap">
                          {b.checkinAgent ? (
                            <div>
                              <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                {b.checkinStation || r.origin}{" "}
                                <span
                                  className="font-sans font-semibold text-[#6E472B] dark:text-[#DECAB1]"
                                  title={b.checkinAgent}
                                >
                                  ({resolveAgentName({
                                    compositeCode: b.checkinAgent,
                                    station: b.checkinStation || r.origin,
                                  })})
                                </span>
                              </div>
                              <div className="text-[10px] text-rose-700 dark:text-rose-300">
                                {b.checkinTime} · {b.checkinDate}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[#6E472B] dark:text-[#DECAB1]">
                              {r.origin || "—"}
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 font-sans whitespace-nowrap">
                          {activeCount > 0 ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 text-[10.5px] font-bold">
                              {activeCount} {pick("actif(s)", "active")}
                              {r.reconciled.activeTotalWeight > 0
                                ? ` · ${r.reconciled.activeTotalWeight} kg`
                                : ""}
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-[10.5px] font-bold">
                              {pick("Aucun actif", "None active")}
                            </span>
                          )}
                        </td>

                        <td className="py-3 pr-5 pl-3 text-right font-sans">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectBag(r.id);
                            }}
                            className="text-xs font-semibold text-rose-700 dark:text-rose-300 hover:underline inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{pick("Ouvrir", "View")}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <TablePagination
              currentPage={safePage}
              totalItems={filtered.length}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(sz) => {
                setPageSize(sz);
                setPage(1);
              }}
              itemLabel={pick("bagages CXLD", "CXLD bags")}
            />
          </>
        )}
      </div>
    </div>
  );
};
