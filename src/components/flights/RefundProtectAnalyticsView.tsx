/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from "react";
import {
  BarChart3,
  Calendar,
  Coins,
  MapPin,
  PieChart as PieChartIcon,
  Share2,
  TrendingUp,
} from "lucide-react";
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  RefundProtectRecord,
  RefundProtectShares,
} from "../../utils/refundProtectParser";
import {
  convertAmountBetweenCurrencies,
  formatCurrencyAmount,
} from "../../utils/emdAudit";
import { useLanguage } from "../../context/LanguageContext";
import { useTheme } from "../../context/ThemeContext";
import { Bar3DProps, IsometricBar3DShape } from "../ui/Bar3DShapes";
import { Donut3DChart, Donut3DSlice } from "../ui/Donut3DChart";
import { ExpandableChartCard } from "../ui/ExpandableChartCard";

interface RefundProtectAnalyticsViewProps {
  records: RefundProtectRecord[];
  displayCurrency: string;
  xofRates: Record<string, number>;
  shares: RefundProtectShares;
  scopeLabel: string;
  onGoToImport: () => void;
}

type TimeGranularity = "DAY" | "WEEK" | "MONTH" | "YEAR";

const CURRENCY_PALETTE = [
  "#E89C1D",
  "#16A34A",
  "#4C2812",
  "#0EA5E9",
  "#D97706",
  "#8B5CF6",
  "#EC4899",
];

function formatCompactAxis(val: number): string {
  if (!Number.isFinite(val)) return "0";
  const abs = Math.abs(val);
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${Math.round(val / 1_000)}k`;
  if (abs >= 10) return String(Math.round(val));
  return val.toFixed(0);
}

function parseTooltipNum(val: unknown): number {
  const raw = Array.isArray(val) ? val[0] : val;
  return typeof raw === "number" ? raw : Number(raw) || 0;
}

/**
 * Normalize a record's emission date into YYYY-MM-DD when possible.
 */
function normalizeIssueDate(r: RefundProtectRecord): string | null {
  if (r.emdCreateDate && /^\d{4}-\d{2}-\d{2}$/.test(r.emdCreateDate)) {
    return r.emdCreateDate;
  }
  if (r.fileDate && /^\d{8}$/.test(r.fileDate)) {
    return `${r.fileDate.slice(0, 4)}-${r.fileDate.slice(4, 6)}-${r.fileDate.slice(6, 8)}`;
  }
  return null;
}

/**
 * Compute ISO-8601 week number and week-year for YYYY-MM-DD.
 */
function getIsoWeekAndYear(isoDate: string): { week: number; year: number } {
  const [y, m, d] = isoDate.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { week, year: utc.getUTCFullYear() };
}

function getBucketInfo(
  isoDate: string,
  granularity: TimeGranularity
): { sortKey: string; label: string; shortLabel: string } {
  if (granularity === "YEAR") {
    const yr = isoDate.slice(0, 4);
    return { sortKey: yr, label: yr, shortLabel: yr };
  }
  if (granularity === "MONTH") {
    const yr = isoDate.slice(0, 4);
    const mo = isoDate.slice(5, 7);
    const label = `${mo}/${yr}`; // e.g. 01/2026, 02/2026
    return { sortKey: `${yr}-${mo}`, label, shortLabel: label };
  }
  if (granularity === "WEEK") {
    const { week, year } = getIsoWeekAndYear(isoDate);
    const ww = String(week).padStart(2, "0");
    const label = `${ww}-${year}`; // e.g. 01-2026, 06-2026
    return { sortKey: `${year}-W${ww}`, label, shortLabel: label };
  }
  // DAY
  return {
    sortKey: isoDate,
    label: isoDate,
    shortLabel: `${isoDate.slice(8, 10)}/${isoDate.slice(5, 7)}`,
  };
}

export const RefundProtectAnalyticsView: React.FC<RefundProtectAnalyticsViewProps> = ({
  records,
  displayCurrency,
  xofRates,
  shares,
  scopeLabel,
  onGoToImport,
}) => {
  const { locale, pick } = useLanguage();
  const { isDark } = useTheme();
  const [granularity, setGranularity] = useState<TimeGranularity>("DAY");
  const [pieMetric, setPieMetric] = useState<"COUNT" | "AMOUNT">("COUNT");

  const toTarget = (amount: number, fromCur: string): number => {
    const conv = convertAmountBetweenCurrencies(
      amount,
      fromCur || "XOF",
      displayCurrency,
      xofRates
    );
    return conv !== null ? conv : amount;
  };

  // Summary metrics
  const summary = useMemo(() => {
    let gross = 0;
    for (const r of records) {
      gross += toTarget(r.chargeAmount, r.currency);
    }
    const asky = gross * shares.askySharePct;
    const refundProtect = gross * shares.refundProtectSharePct;
    const avgTicket = records.length > 0 ? gross / records.length : 0;
    return {
      count: records.length,
      gross,
      asky,
      refundProtect,
      avgTicket,
    };
  }, [records, displayCurrency, xofRates, shares]);

  // Period evolution series grouped by DAY / WEEK / MONTH / YEAR
  const periodSeries = useMemo(() => {
    const map = new Map<
      string,
      {
        sortKey: string;
        label: string;
        shortLabel: string;
        gross: number;
        asky: number;
        refundProtect: number;
        count: number;
      }
    >();

    for (const r of records) {
      const isoDate = normalizeIssueDate(r);
      if (!isoDate) continue;
      const bucket = getBucketInfo(isoDate, granularity);
      const converted = toTarget(r.chargeAmount, r.currency);
      const curr = map.get(bucket.sortKey) || {
        sortKey: bucket.sortKey,
        label: bucket.label,
        shortLabel: bucket.shortLabel,
        gross: 0,
        asky: 0,
        refundProtect: 0,
        count: 0,
      };
      curr.count += 1;
      curr.gross += converted;
      curr.asky += converted * shares.askySharePct;
      curr.refundProtect += converted * shares.refundProtectSharePct;
      map.set(bucket.sortKey, curr);
    }

    let cumGross = 0;
    let cumAsky = 0;
    let cumRefundProtect = 0;
    return Array.from(map.values())
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
      .map((item) => {
        cumGross += item.gross;
        cumAsky += item.asky;
        cumRefundProtect += item.refundProtect;
        return {
          ...item,
          gross: Number(item.gross.toFixed(2)),
          asky: Number(item.asky.toFixed(2)),
          refundProtect: Number(item.refundProtect.toFixed(2)),
          cumGross: Number(cumGross.toFixed(2)),
          cumAsky: Number(cumAsky.toFixed(2)),
          cumRefundProtect: Number(cumRefundProtect.toFixed(2)),
        };
      });
  }, [records, granularity, displayCurrency, xofRates, shares]);

  // Profit split Donut data (no percentage display)
  const profitSplitSlices = useMemo<Donut3DSlice[]>(() => {
    if (summary.gross <= 0) return [];
    return [
      {
        name: pick("Part ASKY", "ASKY Share"),
        value: Number(summary.asky.toFixed(2)),
        color: "#16A34A",
        detail: `${summary.count} EMD(s)`,
      },
      {
        name: pick("Part Refund Protect", "Refund Protect Share"),
        value: Number(summary.refundProtect.toFixed(2)),
        color: "#E89C1D",
        detail: `${summary.count} EMD(s)`,
      },
    ];
  }, [summary, pick]);

  // Currency distribution Pie data
  const currencyPieSlices = useMemo<Donut3DSlice[]>(() => {
    const map = new Map<string, { raw: number; converted: number; count: number }>();
    for (const r of records) {
      const cur = r.currency || "XOF";
      const existing = map.get(cur) || { raw: 0, converted: 0, count: 0 };
      existing.raw += r.chargeAmount;
      existing.converted += toTarget(r.chargeAmount, cur);
      existing.count += 1;
      map.set(cur, existing);
    }

    return Array.from(map.entries())
      .sort((a, b) => b[1].converted - a[1].converted)
      .map(([cur, stats], idx) => ({
        name: cur,
        value: Number(stats.converted.toFixed(2)),
        color: CURRENCY_PALETTE[idx % CURRENCY_PALETTE.length],
        detail: `${stats.count} EMD(s) · ${stats.raw.toLocaleString("en-US", {
          maximumFractionDigits: 2,
        })} ${cur}`,
      }));
  }, [records, displayCurrency, xofRates]);

  // Helper to aggregate emissions by dimension (Channel / Issue City)
  const buildDimensionAnalytics = (
    extractor: (r: RefundProtectRecord) => string | undefined
  ) => {
    const unspecifiedLabel = pick("Non renseigné", "Unspecified");
    const map = new Map<
      string,
      { label: string; count: number; gross: number; asky: number; refundProtect: number }
    >();

    for (const r of records) {
      const raw = (extractor(r) || "").trim();
      const label = raw && raw !== "—" ? raw : unspecifiedLabel;
      const converted = toTarget(r.chargeAmount, r.currency);
      const curr = map.get(label) || {
        label,
        count: 0,
        gross: 0,
        asky: 0,
        refundProtect: 0,
      };
      curr.count += 1;
      curr.gross += converted;
      curr.asky += converted * shares.askySharePct;
      curr.refundProtect += converted * shares.refundProtectSharePct;
      map.set(label, curr);
    }

    const sortedRows = Array.from(map.values()).sort((a, b) =>
      pieMetric === "COUNT" ? b.count - a.count || b.gross - a.gross : b.gross - a.gross || b.count - a.count
    );

    const maxVisibleSlices = 7;
    const topRows = sortedRows.slice(0, maxVisibleSlices);
    const tailRows = sortedRows.slice(maxVisibleSlices);

    const chartRows = [...topRows];
    if (tailRows.length > 0) {
      chartRows.push({
        label: pick(`Autres (${tailRows.length})`, `Others (${tailRows.length})`),
        count: tailRows.reduce((acc, x) => acc + x.count, 0),
        gross: tailRows.reduce((acc, x) => acc + x.gross, 0),
        asky: tailRows.reduce((acc, x) => acc + x.asky, 0),
        refundProtect: tailRows.reduce((acc, x) => acc + x.refundProtect, 0),
      });
    }

    const slices: Donut3DSlice[] = chartRows.map((row, idx) => ({
      name: row.label,
      value: pieMetric === "COUNT" ? row.count : Number(row.gross.toFixed(2)),
      color: CURRENCY_PALETTE[idx % CURRENCY_PALETTE.length],
      detail:
        pieMetric === "COUNT"
          ? formatCurrencyAmount(row.gross, displayCurrency, locale)
          : `${row.count} EMD(s)`,
    }));

    return { rows: sortedRows, slices };
  };

  const channelAnalytics = useMemo(
    () => buildDimensionAnalytics((r) => r.channel),
    [records, pieMetric, displayCurrency, xofRates, shares, locale, pick]
  );

  const issueCityAnalytics = useMemo(
    () => buildDimensionAnalytics((r) => r.issueCity),
    [records, pieMetric, displayCurrency, xofRates, shares, locale, pick]
  );

  const granularityLabel = useMemo(() => {
    switch (granularity) {
      case "WEEK":
        return pick("Semaine", "Week");
      case "MONTH":
        return pick("Mois", "Month");
      case "YEAR":
        return pick("Année", "Year");
      default:
        return pick("Jour", "Day");
    }
  }, [granularity, pick]);

  const axisTickColor = isDark ? "#DECAB1" : "#6E472B";
  const gridStroke = isDark ? "rgba(232,156,29,0.12)" : "rgba(76,40,18,0.08)";
  const tooltipStyle = {
    backgroundColor: isDark ? "#1F1209" : "#FFFFFF",
    borderColor: isDark ? "#5C351B" : "#E6D7C3",
    borderRadius: "12px",
    color: isDark ? "#FAF7F2" : "#321B0A",
    fontSize: "12px",
    boxShadow: "0 10px 25px -5px rgba(0, 0, 0, 0.25)",
  };

  const granularitySelector = (
    <div className="flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B]">
      {(
        [
          { id: "DAY", label: pick("Jour", "Day") },
          { id: "WEEK", label: pick("Semaine", "Week") },
          { id: "MONTH", label: pick("Mois", "Month") },
          { id: "YEAR", label: pick("Année", "Year") },
        ] as Array<{ id: TimeGranularity; label: string }>
      ).map((opt) => (
        <button
          key={opt.id}
          type="button"
          onClick={() => setGranularity(opt.id)}
          className={`px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition ${
            granularity === opt.id
              ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
              : "text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A] dark:hover:text-[#FAF7F2]"
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );

  if (records.length === 0) {
    return (
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-12 text-center space-y-3 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] mx-auto flex items-center justify-center">
          <BarChart3 className="w-6 h-6 text-[#E89C1D]" />
        </div>
        <h3 className="text-sm font-extrabold text-[#321B0A] dark:text-[#FAF7F2]">
          {pick(
            "Aucune donnée disponible pour l'analytique",
            "No data available for Analytics"
          )}
        </h3>
        <p className="text-xs text-[#6E472B] dark:text-[#DECAB1] max-w-md mx-auto">
          {pick(
            "Importez vos fichiers TktMSR_ ou élargissez l'intervalle de DATE D'EMISSION pour visualiser les graphiques des ventes et bénéfices.",
            "Import your TktMSR_ files or widen the ISSUE DATE range to visualize sales and profit charts."
          )}
        </p>
        <button
          type="button"
          onClick={onGoToImport}
          className="px-4 py-2 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-bold text-xs cursor-pointer"
        >
          {pick("Importer des fichiers TktMSR_", "Import TktMSR_ Files")}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Executive KPIs Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-[#6E472B] dark:text-[#DECAB1]">
            {pick("Volume Ventes RPT", "RPT Sales Volume")}
          </div>
          <div className="mt-1.5 text-2xl font-black font-mono tabular-nums text-[#321B0A] dark:text-[#FAF7F2]">
            {summary.count.toLocaleString(locale)} EMD(s)
          </div>
          <div className="mt-1 text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
            {pick("Période :", "Period:")} {scopeLabel}
          </div>
        </div>

        <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-[#6E472B] dark:text-[#DECAB1]">
            {pick("Chiffre d'Affaires Brut", "Gross Sales Revenue")}
          </div>
          <div className="mt-1.5 text-2xl font-black font-mono tabular-nums text-[#4C2812] dark:text-[#F7BA42]">
            {formatCurrencyAmount(summary.gross, displayCurrency, locale)}
          </div>
          <div className="mt-1 text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
            {pick("Panier moyen :", "Avg ticket:")}{" "}
            {formatCurrencyAmount(summary.avgTicket, displayCurrency, locale)}
          </div>
        </div>

        <div className="bg-gradient-to-br from-[#14532D] to-[#064E3B] text-white border border-emerald-700/50 rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-emerald-200">
            {pick("Part ASKY", "ASKY Share")}
          </div>
          <div className="mt-1.5 text-2xl font-black font-mono tabular-nums text-white">
            {formatCurrencyAmount(summary.asky, displayCurrency, locale)}
          </div>
          <div className="mt-1 text-[11px] text-emerald-200">
            {pick("Marge nette conservée", "Retained net profit")}
          </div>
        </div>

        <div className="bg-gradient-to-br from-[#4C2812] to-[#321B0A] text-white border border-[#5C351B] rounded-2xl p-4 shadow-xs">
          <div className="text-[11px] font-bold uppercase text-[#F7BA42]">
            {pick("Part Refund Protect", "Refund Protect Share")}
          </div>
          <div className="mt-1.5 text-2xl font-black font-mono tabular-nums text-[#F7BA42]">
            {formatCurrencyAmount(summary.refundProtect, displayCurrency, locale)}
          </div>
          <div className="mt-1 text-[11px] text-[#DECAB1]">
            {pick("Reversement assurance", "Insurance remittance")}
          </div>
        </div>
      </div>

      {/* Row 1: Profit Split Donut + Currency Distribution Pie */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <ExpandableChartCard
          variant="asky"
          title={pick(
            "Répartition des Bénéfices (Part ASKY vs Part Refund Protect)",
            "Profit Distribution (ASKY Share vs Refund Protect Share)"
          )}
          icon={<PieChartIcon className="w-4 h-4 text-[#E89C1D]" />}
          headerRight={
            <span className="text-[11px] font-mono font-bold text-[#6E472B] dark:text-[#DECAB1]">
              {displayCurrency}
            </span>
          }
        >
          {(isExpanded) => (
            <Donut3DChart
              data={profitSplitSlices}
              variant="donut"
              isExpanded={isExpanded}
              legendLayout="right"
              hidePercentages
              centerLabel={pick("Brut Total", "Total Gross")}
              centerValue={formatCompactAxis(summary.gross)}
              valueFormatter={(v) => formatCurrencyAmount(v, displayCurrency, locale)}
            />
          )}
        </ExpandableChartCard>

        <ExpandableChartCard
          variant="asky"
          title={pick(
            "Ventilation des Ventes par Devise d'Émission",
            "Sales Breakdown by Issuing Currency"
          )}
          icon={<Coins className="w-4 h-4 text-[#E89C1D]" />}
          headerRight={
            <span className="text-[11px] font-mono font-bold text-[#6E472B] dark:text-[#DECAB1]">
              {currencyPieSlices.length} {pick("devises", "currencies")}
            </span>
          }
        >
          {(isExpanded) => (
            <Donut3DChart
              data={currencyPieSlices}
              variant="pie"
              isExpanded={isExpanded}
              legendLayout="right"
              valueFormatter={(v) => formatCurrencyAmount(v, displayCurrency, locale)}
            />
          )}
        </ExpandableChartCard>
      </div>

      {/* Row 1b: Circular Diagrams for Emissions by Channel & Point of Sale */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <ExpandableChartCard
          variant="asky"
          title={pick(
            "Émissions par Canal",
            "Emissions by Channel"
          )}
          icon={<Share2 className="w-4 h-4 text-[#E89C1D]" />}
          headerRight={
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B]">
              <button
                type="button"
                onClick={() => setPieMetric("COUNT")}
                className={`px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer transition ${
                  pieMetric === "COUNT"
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                    : "text-[#6E472B] dark:text-[#DECAB1]"
                }`}
              >
                EMDs
              </button>
              <button
                type="button"
                onClick={() => setPieMetric("AMOUNT")}
                className={`px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer transition ${
                  pieMetric === "AMOUNT"
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                    : "text-[#6E472B] dark:text-[#DECAB1]"
                }`}
              >
                {displayCurrency}
              </button>
            </div>
          }
          expandedDetails={
            <div className="overflow-x-auto max-h-60 rounded-xl border border-[#E6D7C3] dark:border-[#4C2812]">
              <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                <thead>
                  <tr className="bg-[#4C2812] text-[#F7BA42] text-[11px] uppercase">
                    <th className="py-2 px-3">CANAL</th>
                    <th className="py-2 px-3 text-right">EMDs</th>
                    <th className="py-2 px-3 text-right">{pick("Montant", "Amount")}</th>
                    <th className="py-2 px-3 text-right">{pick("Part ASKY", "ASKY Share")}</th>
                    <th className="py-2 px-3 text-right">{pick("Part Refund Protect", "Refund Protect")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6D7C3]/60 dark:divide-[#4C2812]/60">
                  {channelAnalytics.rows.map((row) => (
                    <tr key={row.label} className="hover:bg-[#FAF7F2] dark:hover:bg-[#28170C]">
                      <td className="py-2 px-3 font-bold">{row.label}</td>
                      <td className="py-2 px-3 text-right">{row.count}</td>
                      <td className="py-2 px-3 text-right font-bold">
                        {formatCurrencyAmount(row.gross, displayCurrency, locale)}
                      </td>
                      <td className="py-2 px-3 text-right text-emerald-700 dark:text-emerald-400">
                        {formatCurrencyAmount(row.asky, displayCurrency, locale)}
                      </td>
                      <td className="py-2 px-3 text-right text-amber-700 dark:text-amber-300">
                        {formatCurrencyAmount(row.refundProtect, displayCurrency, locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          }
        >
          {(isExpanded) => (
            <Donut3DChart
              data={channelAnalytics.slices}
              variant="pie"
              isExpanded={isExpanded}
              legendLayout="right"
              valueFormatter={(v) =>
                pieMetric === "COUNT"
                  ? `${v.toLocaleString(locale)} EMD(s)`
                  : formatCurrencyAmount(v, displayCurrency, locale)
              }
            />
          )}
        </ExpandableChartCard>

        <ExpandableChartCard
          variant="asky"
          title={pick(
            "Émissions par Lieu de Vente",
            "Emissions by Point of Sale"
          )}
          icon={<MapPin className="w-4 h-4 text-[#E89C1D]" />}
          headerRight={
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B]">
              <button
                type="button"
                onClick={() => setPieMetric("COUNT")}
                className={`px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer transition ${
                  pieMetric === "COUNT"
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                    : "text-[#6E472B] dark:text-[#DECAB1]"
                }`}
              >
                EMDs
              </button>
              <button
                type="button"
                onClick={() => setPieMetric("AMOUNT")}
                className={`px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer transition ${
                  pieMetric === "AMOUNT"
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                    : "text-[#6E472B] dark:text-[#DECAB1]"
                }`}
              >
                {displayCurrency}
              </button>
            </div>
          }
          expandedDetails={
            <div className="overflow-x-auto max-h-60 rounded-xl border border-[#E6D7C3] dark:border-[#4C2812]">
              <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                <thead>
                  <tr className="bg-[#4C2812] text-[#F7BA42] text-[11px] uppercase">
                    <th className="py-2 px-3">{pick("LIEU DE VENTE", "POINT OF SALE")}</th>
                    <th className="py-2 px-3 text-right">EMDs</th>
                    <th className="py-2 px-3 text-right">{pick("Montant", "Amount")}</th>
                    <th className="py-2 px-3 text-right">{pick("Part ASKY", "ASKY Share")}</th>
                    <th className="py-2 px-3 text-right">{pick("Part Refund Protect", "Refund Protect")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E6D7C3]/60 dark:divide-[#4C2812]/60">
                  {issueCityAnalytics.rows.map((row) => (
                    <tr key={row.label} className="hover:bg-[#FAF7F2] dark:hover:bg-[#28170C]">
                      <td className="py-2 px-3 font-bold">{row.label}</td>
                      <td className="py-2 px-3 text-right">{row.count}</td>
                      <td className="py-2 px-3 text-right font-bold">
                        {formatCurrencyAmount(row.gross, displayCurrency, locale)}
                      </td>
                      <td className="py-2 px-3 text-right text-emerald-700 dark:text-emerald-400">
                        {formatCurrencyAmount(row.asky, displayCurrency, locale)}
                      </td>
                      <td className="py-2 px-3 text-right text-amber-700 dark:text-amber-300">
                        {formatCurrencyAmount(row.refundProtect, displayCurrency, locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          }
        >
          {(isExpanded) => (
            <Donut3DChart
              data={issueCityAnalytics.slices}
              variant="pie"
              isExpanded={isExpanded}
              legendLayout="right"
              valueFormatter={(v) =>
                pieMetric === "COUNT"
                  ? `${v.toLocaleString(locale)} EMD(s)`
                  : formatCurrencyAmount(v, displayCurrency, locale)
              }
            />
          )}
        </ExpandableChartCard>
      </div>

      {/* Period Granularity Toolbar for Evolution Charts */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl px-4 py-3 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-extrabold text-[#4C2812] dark:text-[#F7BA42]">
          <Calendar className="w-4 h-4 text-[#E89C1D]" />
          <span>
            {pick(
              "Regroupement temporel des évolutions :",
              "Evolution Time Grouping:"
            )}
          </span>
          <span className="text-[11px] font-mono font-semibold text-[#6E472B] dark:text-[#DECAB1]">
            ({periodSeries.length} {granularityLabel.toLowerCase()})
          </span>
        </div>
        {granularitySelector}
      </div>

      {/* Row 2: Stacked Cumulative Bar Chart (Full bar = Global Sales, segmented by Part ASKY & Part Refund Protect) */}
      <ExpandableChartCard
        variant="asky"
        title={pick(
          `Diagramme Cumulé des Ventes & Parts par ${granularityLabel}`,
          `Stacked Sales & Shares Breakdown by ${granularityLabel}`
        )}
        icon={<BarChart3 className="w-4 h-4 text-[#E89C1D]" />}
        headerRight={granularitySelector}
        expandedDetails={
          <div className="overflow-x-auto max-h-64 rounded-xl border border-[#E6D7C3] dark:border-[#4C2812]">
            <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
              <thead>
                <tr className="bg-[#4C2812] text-[#F7BA42] text-[11px] uppercase">
                  <th className="py-2 px-3">{granularityLabel}</th>
                  <th className="py-2 px-3 text-right">EMDs</th>
                  <th className="py-2 px-3 text-right">{pick("Ventes Globales", "Global Sales")}</th>
                  <th className="py-2 px-3 text-right">{pick("Part ASKY", "ASKY Share")}</th>
                  <th className="py-2 px-3 text-right">
                    {pick("Part Refund Protect", "Refund Protect Share")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6D7C3]/60 dark:divide-[#4C2812]/60">
                {periodSeries.map((d) => (
                  <tr key={d.sortKey} className="hover:bg-[#FAF7F2] dark:hover:bg-[#28170C]">
                    <td className="py-2 px-3 font-bold">{d.label}</td>
                    <td className="py-2 px-3 text-right">{d.count}</td>
                    <td className="py-2 px-3 text-right font-bold">
                      {formatCurrencyAmount(d.gross, displayCurrency, locale)}
                    </td>
                    <td className="py-2 px-3 text-right font-bold text-emerald-700 dark:text-emerald-400">
                      {formatCurrencyAmount(d.asky, displayCurrency, locale)}
                    </td>
                    <td className="py-2 px-3 text-right text-amber-700 dark:text-amber-300">
                      {formatCurrencyAmount(d.refundProtect, displayCurrency, locale)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-[#4C2812] text-[#F7BA42] font-bold">
                  <td className="py-2 px-3">{pick("TOTAUX", "TOTALS")}</td>
                  <td className="py-2 px-3 text-right">{summary.count}</td>
                  <td className="py-2 px-3 text-right">
                    {formatCurrencyAmount(summary.gross, displayCurrency, locale)}
                  </td>
                  <td className="py-2 px-3 text-right text-emerald-300">
                    {formatCurrencyAmount(summary.asky, displayCurrency, locale)}
                  </td>
                  <td className="py-2 px-3 text-right text-amber-200">
                    {formatCurrencyAmount(summary.refundProtect, displayCurrency, locale)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        }
      >
        {(isExpanded) => (
          <div className={isExpanded ? "w-full h-full flex flex-col gap-2" : "w-full space-y-2"}>
            <div className="flex flex-wrap items-center justify-end gap-4 text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
                {pick("Part ASKY", "ASKY Share")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#E89C1D] inline-block" />
                {pick("Part Refund Protect", "Refund Protect Share")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-4 h-0.5 bg-[#4C2812] dark:bg-[#F7BA42] inline-block" />
                {pick("Volume EMDs", "EMDs Volume")}
              </span>
            </div>
            <div className={isExpanded ? "w-full flex-1 min-h-[280px]" : "w-full h-72 sm:h-80"}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={periodSeries}
                  margin={{ top: 18, right: 20, left: 10, bottom: 10 }}
                >
                  <defs>
                    <linearGradient id="gradStackedRpAsky" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#22C55E" />
                      <stop offset="100%" stopColor="#15803D" />
                    </linearGradient>
                    <linearGradient id="gradStackedRpPartner" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#F7BA42" />
                      <stop offset="100%" stopColor="#B45309" />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                  <XAxis
                    dataKey="shortLabel"
                    tick={{ fill: axisTickColor, fontSize: 11, fontFamily: "monospace" }}
                    axisLine={{ stroke: gridStroke }}
                  />
                  <YAxis
                    yAxisId="left"
                    tickFormatter={formatCompactAxis}
                    tick={{ fill: axisTickColor, fontSize: 11, fontFamily: "monospace" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    allowDecimals={false}
                    tick={{ fill: isDark ? "#F7BA42" : "#8C5214", fontSize: 11, fontFamily: "monospace" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={tooltipStyle}
                    formatter={(value: unknown, name: unknown) => {
                      const num = parseTooltipNum(value);
                      const key = String(name ?? "");
                      if (key === "count") {
                        return [`${num} EMD(s)`, pick("Volume EMDs", "EMDs Volume")];
                      }
                      const label =
                        key === "asky"
                          ? pick("Part ASKY", "ASKY Share")
                          : pick("Part Refund Protect", "Refund Protect Share");
                      return [formatCurrencyAmount(num, displayCurrency, locale), label];
                    }}
                    labelFormatter={(label, payload) => {
                      const row = payload?.[0]?.payload as { label?: string; gross?: number } | undefined;
                      const periodTxt = row?.label || String(label ?? "");
                      const grossTxt =
                        row?.gross !== undefined
                          ? ` · ${pick("Total :", "Total:")} ${formatCurrencyAmount(
                              row.gross,
                              displayCurrency,
                              locale
                            )}`
                          : "";
                      return `${granularityLabel} : ${periodTxt}${grossTxt}`;
                    }}
                  />
                  <Bar
                    yAxisId="left"
                    stackId="rpTotal"
                    dataKey="asky"
                    name="asky"
                    barSize={isExpanded ? 32 : 24}
                    shape={(props: unknown) => (
                      <IsometricBar3DShape
                        {...(props as Bar3DProps)}
                        gradId="gradStackedRpAsky"
                        sideColor="#166534"
                        topColor="#4ADE80"
                        showShadow
                      />
                    )}
                  />
                  <Bar
                    yAxisId="left"
                    stackId="rpTotal"
                    dataKey="refundProtect"
                    name="refundProtect"
                    barSize={isExpanded ? 32 : 24}
                    shape={(props: unknown) => (
                      <IsometricBar3DShape
                        {...(props as Bar3DProps)}
                        gradId="gradStackedRpPartner"
                        sideColor="#92400E"
                        topColor="#FDE047"
                      />
                    )}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="count"
                    name="count"
                    stroke={isDark ? "#F7BA42" : "#4C2812"}
                    strokeWidth={2.4}
                    dot={{
                      r: 3.5,
                      fill: "#E89C1D",
                      stroke: isDark ? "#1F1209" : "#4C2812",
                      strokeWidth: 1.5,
                    }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </ExpandableChartCard>

      {/* Row 3: Evolutions of Global Sales, Part ASKY, and Part Refund Protect */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <ExpandableChartCard
          variant="asky"
          title={pick(
            `Évolution des Ventes Globales, Part ASKY & Part Refund Protect (${granularityLabel})`,
            `Global Sales, ASKY Share & Refund Protect Evolution (${granularityLabel})`
          )}
          icon={<TrendingUp className="w-4 h-4 text-[#E89C1D]" />}
          headerRight={granularitySelector}
        >
          {(isExpanded) => (
            <div className={isExpanded ? "w-full h-full flex flex-col gap-2" : "w-full space-y-2"}>
              <div className="flex flex-wrap items-center justify-end gap-4 text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#4C2812] dark:bg-[#DECAB1] inline-block" />
                  {pick("Ventes Globales", "Global Sales")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-4 h-0.5 bg-emerald-600 inline-block" />
                  {pick("Part ASKY", "ASKY Share")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-4 h-0.5 bg-[#E89C1D] inline-block" />
                  {pick("Part Refund Protect", "Refund Protect Share")}
                </span>
              </div>
              <div className={isExpanded ? "w-full flex-1 min-h-[280px]" : "w-full h-72"}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={periodSeries}
                    margin={{ top: 18, right: 18, left: 10, bottom: 10 }}
                  >
                    <defs>
                      <linearGradient id="gradEvolGross" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#8C5214" />
                        <stop offset="100%" stopColor="#4C2812" />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis
                      dataKey="shortLabel"
                      tick={{ fill: axisTickColor, fontSize: 11, fontFamily: "monospace" }}
                      axisLine={{ stroke: gridStroke }}
                    />
                    <YAxis
                      tickFormatter={formatCompactAxis}
                      tick={{ fill: axisTickColor, fontSize: 11, fontFamily: "monospace" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(value: unknown, name: unknown) => {
                        const num = parseTooltipNum(value);
                        const key = String(name ?? "");
                        const label =
                          key === "gross"
                            ? pick("Ventes Globales", "Global Sales")
                            : key === "asky"
                            ? pick("Part ASKY", "ASKY Share")
                            : pick("Part Refund Protect", "Refund Protect Share");
                        return [formatCurrencyAmount(num, displayCurrency, locale), label];
                      }}
                      labelFormatter={(label, payload) => {
                        const row = payload?.[0]?.payload as { label?: string } | undefined;
                        return `${granularityLabel} : ${row?.label || String(label ?? "")}`;
                      }}
                    />
                    <Bar
                      dataKey="gross"
                      name="gross"
                      barSize={isExpanded ? 26 : 18}
                      shape={(props: unknown) => (
                        <IsometricBar3DShape
                          {...(props as Bar3DProps)}
                          gradId="gradEvolGross"
                          sideColor="#321B0A"
                          topColor="#C68B45"
                          showShadow
                          opacity={0.9}
                        />
                      )}
                    />
                    <Line
                      type="monotone"
                      dataKey="refundProtect"
                      name="refundProtect"
                      stroke="#E89C1D"
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: "#E89C1D", stroke: "#4C2812", strokeWidth: 1.5 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="asky"
                      name="asky"
                      stroke="#16A34A"
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: "#16A34A", stroke: "#064E3B", strokeWidth: 1.5 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </ExpandableChartCard>

        <ExpandableChartCard
          variant="asky"
          title={pick(
            `Croissance Cumulée : Ventes Globales, Part ASKY & Part Refund Protect`,
            `Cumulative Growth: Global Sales, ASKY Share & Refund Protect`
          )}
          icon={<TrendingUp className="w-4 h-4 text-[#E89C1D]" />}
          headerRight={
            <span className="text-[11px] font-mono font-bold text-[#6E472B] dark:text-[#DECAB1]">
              {displayCurrency}
            </span>
          }
        >
          {(isExpanded) => (
            <div className={isExpanded ? "w-full h-full flex flex-col gap-2" : "w-full space-y-2"}>
              <div className="flex flex-wrap items-center justify-end gap-4 text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-2 rounded-xs bg-[#4C2812] dark:bg-[#F7BA42] inline-block" />
                  {pick("Ventes Globales Cumulées", "Cumulative Global Sales")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-2 rounded-xs bg-[#E89C1D] inline-block" />
                  {pick("Part Refund Protect Cumulée", "Cumulative Refund Protect")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-2 rounded-xs bg-emerald-600 inline-block" />
                  {pick("Part ASKY Cumulée", "Cumulative ASKY")}
                </span>
              </div>
              <div className={isExpanded ? "w-full flex-1 min-h-[280px]" : "w-full h-72"}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={periodSeries}
                    margin={{ top: 18, right: 18, left: 10, bottom: 10 }}
                  >
                    <defs>
                      <linearGradient id="gradAreaCumGross" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={isDark ? "#F7BA42" : "#4C2812"} stopOpacity={0.25} />
                        <stop offset="100%" stopColor={isDark ? "#F7BA42" : "#4C2812"} stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="gradAreaCumRef" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#E89C1D" stopOpacity={0.28} />
                        <stop offset="100%" stopColor="#E89C1D" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="gradAreaCumAsky" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#16A34A" stopOpacity={0.32} />
                        <stop offset="100%" stopColor="#16A34A" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis
                      dataKey="shortLabel"
                      tick={{ fill: axisTickColor, fontSize: 11, fontFamily: "monospace" }}
                      axisLine={{ stroke: gridStroke }}
                    />
                    <YAxis
                      tickFormatter={formatCompactAxis}
                      tick={{ fill: axisTickColor, fontSize: 11, fontFamily: "monospace" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(value: unknown, name: unknown) => {
                        const num = parseTooltipNum(value);
                        const key = String(name ?? "");
                        const label =
                          key === "cumGross"
                            ? pick("Ventes Globales Cumulées", "Cumulative Global Sales")
                            : key === "cumAsky"
                            ? pick("Part ASKY Cumulée", "Cumulative ASKY Share")
                            : pick("Part Refund Protect Cumulée", "Cumulative Refund Protect Share");
                        return [formatCurrencyAmount(num, displayCurrency, locale), label];
                      }}
                      labelFormatter={(label, payload) => {
                        const row = payload?.[0]?.payload as { label?: string } | undefined;
                        return `${granularityLabel} : ${row?.label || String(label ?? "")}`;
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="cumGross"
                      name="cumGross"
                      stroke={isDark ? "#F7BA42" : "#4C2812"}
                      strokeWidth={2.4}
                      fill="url(#gradAreaCumGross)"
                    />
                    <Area
                      type="monotone"
                      dataKey="cumRefundProtect"
                      name="cumRefundProtect"
                      stroke="#E89C1D"
                      strokeWidth={2.2}
                      fill="url(#gradAreaCumRef)"
                    />
                    <Area
                      type="monotone"
                      dataKey="cumAsky"
                      name="cumAsky"
                      stroke="#16A34A"
                      strokeWidth={2.4}
                      fill="url(#gradAreaCumAsky)"
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </ExpandableChartCard>
      </div>
    </div>
  );
};
