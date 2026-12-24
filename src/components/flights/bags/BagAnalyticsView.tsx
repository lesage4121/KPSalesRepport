/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import {
  AlertTriangle,
  Building2,
  PieChart as PieChartIcon,
  Plane,
  Trash2,
  TrendingUp,
} from "lucide-react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useLanguage } from "../../../context/LanguageContext";
import { useTheme } from "../../../context/ThemeContext";
import { Bar3DProps, IsometricBar3DShape } from "../../ui/Bar3DShapes";
import { Donut3DChart } from "../../ui/Donut3DChart";
import { ExpandableChartCard } from "../../ui/ExpandableChartCard";

export type BagPieDimension = "STATUS" | "COMPLIANCE";

export interface BagAnalyticsSummary {
  stationChart: {
    station: string;
    activeBags: number;
    excessPieces: number;
    cancelledBags: number;
    volSepBags: number;
    totalWeightKg: number;
  }[];
  cancelledByStationChart: {
    station: string;
    cancelledBags: number;
    totalBags: number;
  }[];
  destMismatchByStationChart: {
    station: string;
    mismatchCount: number;
  }[];
  destMismatchCount: number;
  cancelledBags: number;
  flightChart: {
    flight: string;
    activeBags: number;
    totalWeightKg: number;
    excessPieces: number;
    excessWeightKg: number;
    cancelledBags: number;
  }[];
  dailyChart: {
    dateKey: string;
    sortOrder: number;
    activeBags: number;
    totalWeightKg: number;
    excessPieces: number;
    cancelledBags: number;
  }[];
  statusPie: { name: string; value: number; color: string }[];
  compliancePie: { name: string; value: number; color: string }[];
}

interface BagAnalyticsViewProps {
  summary: BagAnalyticsSummary;
  pieDimension: BagPieDimension;
  onPieDimensionChange: (dim: BagPieDimension) => void;
  isMultiDateSelected: boolean;
}

export const BagAnalyticsView: React.FC<BagAnalyticsViewProps> = ({
  summary,
  pieDimension,
  onPieDimensionChange,
  isMultiDateSelected,
}) => {
  const { pick } = useLanguage();
  const { isDark } = useTheme();

  const axisTickColor = isDark ? "#DECAB1" : "#4C2812";
  const gridStroke = isDark
    ? "rgba(222,202,177,0.14)"
    : "rgba(76,40,18,0.09)";
  const tooltipStyle = {
    backgroundColor: isDark ? "#1F1209" : "#FFFFFF",
    borderColor: isDark ? "#5C351B" : "#E6D7C3",
    borderRadius: "12px",
    color: isDark ? "#FAF7F2" : "#321B0A",
    fontSize: "12px",
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Chart 1: Bags & Excess by Station */}
        <ExpandableChartCard
          variant="asky"
          icon={<Building2 className="w-4 h-4 text-[#E89C1D]" />}
          title={pick(
            "Stations : Bagages, Excédents & CXLD",
            "Stations: Bags, Excess & CXLD"
          )}
          subtitle={`${summary.stationChart.length} stations`}
          expandLabel={pick("Agrandir", "Expand")}
          closeLabel={pick("Fermer", "Close")}
        >
          {(isExpanded) => {
            const stData = isExpanded
              ? summary.stationChart
              : summary.stationChart.slice(0, 12);
            if (stData.length === 0) {
              return (
                <div className="h-72 flex items-center justify-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
                  {pick("Aucune donnée.", "No data.")}
                </div>
              );
            }
            return (
              <div className={isExpanded ? "h-full w-full" : "h-72 w-full"}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={stData}
                    margin={{ top: 16, right: 16, left: 2, bottom: 16 }}
                  >
                    <defs>
                      <linearGradient id="bagStActive" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#34D399" />
                        <stop offset="100%" stopColor="#059669" />
                      </linearGradient>
                      <linearGradient id="bagStEx" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#FBBF24" />
                        <stop offset="100%" stopColor="#D97706" />
                      </linearGradient>
                      <linearGradient id="bagStCxl" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#FB7185" />
                        <stop offset="100%" stopColor="#E11D48" />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke={gridStroke}
                      vertical={false}
                    />
                    <XAxis
                      dataKey="station"
                      interval={isExpanded ? 0 : "preserveStartEnd"}
                      angle={stData.length > 8 ? -30 : 0}
                      textAnchor={stData.length > 8 ? "end" : "middle"}
                      tick={{
                        fill: axisTickColor,
                        fontSize: 10.5,
                        fontFamily: "monospace",
                        fontWeight: 700,
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      yAxisId="cnt"
                      allowDecimals={false}
                      tick={{
                        fill: axisTickColor,
                        fontSize: 10.5,
                        fontFamily: "monospace",
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      yAxisId="wt"
                      orientation="right"
                      tick={{
                        fill: "#4F46E5",
                        fontSize: 10.5,
                        fontFamily: "monospace",
                        fontWeight: 700,
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: "10.5px" }} />
                    <Bar
                      yAxisId="cnt"
                      dataKey="activeBags"
                      stackId="bags"
                      name={pick("Bagages Actifs", "Active Bags")}
                      fill="#10B981"
                      maxBarSize={32}
                      shape={(props: unknown) => (
                        <IsometricBar3DShape
                          {...(props as Bar3DProps)}
                          gradId="bagStActive"
                          sideColor="#065F46"
                          topColor="#6EE7B7"
                          showShadow
                        />
                      )}
                    />
                    <Bar
                      yAxisId="cnt"
                      dataKey="excessPieces"
                      stackId="bags"
                      name={pick("Pièces Excédent", "Excess Pcs")}
                      fill="#F59E0B"
                      maxBarSize={32}
                      shape={(props: unknown) => (
                        <IsometricBar3DShape
                          {...(props as Bar3DProps)}
                          gradId="bagStEx"
                          sideColor="#92400E"
                          topColor="#FCD34D"
                        />
                      )}
                    />
                    <Bar
                      yAxisId="cnt"
                      dataKey="cancelledBags"
                      stackId="bags"
                      name="CXLD"
                      fill="#E11D48"
                      maxBarSize={32}
                      shape={(props: unknown) => (
                        <IsometricBar3DShape
                          {...(props as Bar3DProps)}
                          gradId="bagStCxl"
                          sideColor="#9F1239"
                          topColor="#FDA4AF"
                        />
                      )}
                    />
                    <Line
                      yAxisId="wt"
                      type="monotone"
                      dataKey="totalWeightKg"
                      name={pick("Poids Total (kg)", "Total Weight (kg)")}
                      stroke="#4F46E5"
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: "#4F46E5" }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            );
          }}
        </ExpandableChartCard>

        {/* Chart 2: Top Flights by Baggage Weight & Excess */}
        <ExpandableChartCard
          variant="asky"
          icon={<Plane className="w-4 h-4 text-[#E89C1D]" />}
          title={pick(
            "Vols : Poids Bagages (kg) & Excédents",
            "Flights: Baggage Weight (kg) & Excess"
          )}
          subtitle={`${summary.flightChart.length} ${pick("vols", "flights")}`}
          expandLabel={pick("Agrandir", "Expand")}
          closeLabel={pick("Fermer", "Close")}
        >
          {(isExpanded) => {
            const flData = isExpanded
              ? summary.flightChart
              : summary.flightChart.slice(0, 10);
            if (flData.length === 0) {
              return (
                <div className="h-72 flex items-center justify-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
                  {pick("Aucune donnée.", "No data.")}
                </div>
              );
            }
            return (
              <div className={isExpanded ? "h-full w-full" : "h-72 w-full"}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={flData}
                    margin={{
                      top: 16,
                      right: 16,
                      left: 2,
                      bottom: isExpanded ? 42 : 28,
                    }}
                  >
                    <defs>
                      <linearGradient id="bagFlWt" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#38BDF8" />
                        <stop offset="100%" stopColor="#0284C7" />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke={gridStroke}
                      vertical={false}
                    />
                    <XAxis
                      dataKey="flight"
                      interval={0}
                      angle={-28}
                      textAnchor="end"
                      tick={{
                        fill: axisTickColor,
                        fontSize: 9.5,
                        fontFamily: "monospace",
                        fontWeight: 700,
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      yAxisId="wt"
                      tick={{
                        fill: axisTickColor,
                        fontSize: 10.5,
                        fontFamily: "monospace",
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      yAxisId="ex"
                      orientation="right"
                      allowDecimals={false}
                      tick={{
                        fill: "#E11D48",
                        fontSize: 10.5,
                        fontFamily: "monospace",
                        fontWeight: 700,
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: "10.5px" }} />
                    <Bar
                      yAxisId="wt"
                      dataKey="totalWeightKg"
                      name={pick("Poids Total (kg)", "Total Weight (kg)")}
                      fill="#0EA5E9"
                      maxBarSize={30}
                      shape={(props: unknown) => (
                        <IsometricBar3DShape
                          {...(props as Bar3DProps)}
                          gradId="bagFlWt"
                          sideColor="#0369A1"
                          topColor="#7DD3FC"
                          showShadow
                        />
                      )}
                    />
                    <Line
                      yAxisId="ex"
                      type="monotone"
                      dataKey="excessPieces"
                      name={pick("Pièces Excédent", "Excess Pcs")}
                      stroke="#E11D48"
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: "#E11D48" }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            );
          }}
        </ExpandableChartCard>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Chart 3: Bag Statuses & Compliance 3D Pie */}
        <ExpandableChartCard
          variant="asky"
          icon={<PieChartIcon className="w-4 h-4 text-[#E89C1D]" />}
          title={pick(
            "Répartition Statuts & Conformité",
            "Status & Compliance Distribution"
          )}
          expandLabel={pick("Agrandir", "Expand")}
          closeLabel={pick("Fermer", "Close")}
          headerRight={
            <div className="inline-flex bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#5C351B] p-0.5 rounded-lg text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => onPieDimensionChange("STATUS")}
                className={`px-2.5 py-0.5 rounded-md cursor-pointer transition ${
                  pieDimension === "STATUS"
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                    : "text-[#6E472B] dark:text-[#DECAB1]"
                }`}
              >
                {pick("Statuts Bagages", "Bag Statuses")}
              </button>
              <button
                type="button"
                onClick={() => onPieDimensionChange("COMPLIANCE")}
                className={`px-2.5 py-0.5 rounded-md cursor-pointer transition ${
                  pieDimension === "COMPLIANCE"
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                    : "text-[#6E472B] dark:text-[#DECAB1]"
                }`}
              >
                {pick("Conformité", "Compliance")}
              </button>
            </div>
          }
        >
          {(isExpanded) => (
            <Donut3DChart
              data={
                pieDimension === "STATUS"
                  ? summary.statusPie
                  : summary.compliancePie
              }
              variant="pie"
              heightClass={isExpanded ? "h-full" : "h-56"}
              legendLayout="right"
            />
          )}
        </ExpandableChartCard>

        {/* Chart 4: Pax Dest vs Bag Dest Mismatches by Station */}
        <ExpandableChartCard
          variant="asky"
          icon={<AlertTriangle className="w-4 h-4 text-amber-500" />}
          title={pick(
            "Écarts Pax Dest / Bag Dest par station",
            "Pax Dest vs Bag Dest Mismatches by Station"
          )}
          subtitle={`${summary.destMismatchCount} ${pick("écart(s)", "mismatch(es)")} · ${summary.destMismatchByStationChart.length} station(s)`}
          expandLabel={pick("Agrandir", "Expand")}
          closeLabel={pick("Fermer", "Close")}
        >
          {(isExpanded) => {
            const mmData = isExpanded
              ? summary.destMismatchByStationChart
              : summary.destMismatchByStationChart.slice(0, 12);
            if (mmData.length === 0) {
              return (
                <div className="h-56 flex items-center justify-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
                  {pick(
                    "Aucun écart Pax Dest / Bag Dest dans cette sélection.",
                    "No Pax Dest / Bag Dest mismatches in this selection."
                  )}
                </div>
              );
            }
            return (
              <div className={isExpanded ? "h-full w-full" : "h-56 w-full"}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={mmData}
                    margin={{ top: 16, right: 16, left: 2, bottom: 16 }}
                  >
                    <defs>
                      <linearGradient id="bagMmSt" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#FBBF24" />
                        <stop offset="100%" stopColor="#D97706" />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke={gridStroke}
                      vertical={false}
                    />
                    <XAxis
                      dataKey="station"
                      interval={isExpanded ? 0 : "preserveStartEnd"}
                      angle={mmData.length > 8 ? -30 : 0}
                      textAnchor={mmData.length > 8 ? "end" : "middle"}
                      tick={{
                        fill: axisTickColor,
                        fontSize: 10.5,
                        fontFamily: "monospace",
                        fontWeight: 700,
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{
                        fill: axisTickColor,
                        fontSize: 10.5,
                        fontFamily: "monospace",
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: "10.5px" }} />
                    <Bar
                      dataKey="mismatchCount"
                      name={pick("Écarts Pax / Bag Dest", "Dest Mismatches")}
                      fill="#F59E0B"
                      maxBarSize={34}
                      shape={(props: unknown) => (
                        <IsometricBar3DShape
                          {...(props as Bar3DProps)}
                          gradId="bagMmSt"
                          sideColor="#92400E"
                          topColor="#FDE68A"
                          showShadow
                        />
                      )}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            );
          }}
        </ExpandableChartCard>

        {/* Chart 5: Daily Baggage Weight & Excess Evolution */}
        {isMultiDateSelected && summary.dailyChart.length > 0 && (
          <ExpandableChartCard
            variant="asky"
            icon={<TrendingUp className="w-4 h-4 text-indigo-500" />}
            title={pick(
              "Évolution Journalière Poids (kg) & Excédents",
              "Daily Weight (kg) & Excess Evolution"
            )}
            subtitle={`${summary.dailyChart.length} ${pick("jours", "days")}`}
            expandLabel={pick("Agrandir", "Expand")}
            closeLabel={pick("Fermer", "Close")}
          >
            {(isExpanded) => (
              <div className={isExpanded ? "h-full w-full" : "h-56 w-full"}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={summary.dailyChart}
                    margin={{ top: 14, right: 16, left: 2, bottom: 4 }}
                  >
                    <defs>
                      <linearGradient id="bagDailyWt" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#818CF8" />
                        <stop offset="100%" stopColor="#3730A3" />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke={gridStroke}
                      vertical={false}
                    />
                    <XAxis
                      dataKey="dateKey"
                      tick={{
                        fill: axisTickColor,
                        fontSize: 10.5,
                        fontFamily: "monospace",
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      yAxisId="wt"
                      tick={{
                        fill: axisTickColor,
                        fontSize: 10.5,
                        fontFamily: "monospace",
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      yAxisId="ex"
                      orientation="right"
                      allowDecimals={false}
                      tick={{
                        fill: "#E11D48",
                        fontSize: 10.5,
                        fontFamily: "monospace",
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: "10.5px" }} />
                    <Bar
                      yAxisId="wt"
                      dataKey="totalWeightKg"
                      name={pick("Poids (kg)", "Weight (kg)")}
                      fill="#4F46E5"
                      maxBarSize={34}
                      shape={(props: unknown) => (
                        <IsometricBar3DShape
                          {...(props as Bar3DProps)}
                          gradId="bagDailyWt"
                          sideColor="#312E81"
                          topColor="#A5B4FC"
                          showShadow
                        />
                      )}
                    />
                    <Line
                      yAxisId="ex"
                      type="monotone"
                      dataKey="excessPieces"
                      name={pick("Excédents (pcs)", "Excess (pcs)")}
                      stroke="#E11D48"
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: "#E11D48" }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            )}
          </ExpandableChartCard>
        )}

        {/* Chart 6: Cancelled Bags (CXLD) by Station */}
        <ExpandableChartCard
          variant="asky"
          icon={<Trash2 className="w-4 h-4 text-rose-500" />}
          title={pick(
            "Bagages supprimés (CXLD) par station",
            "Cancelled Bags (CXLD) by Station"
          )}
          subtitle={`${summary.cancelledBags} CXLD · ${summary.cancelledByStationChart.length} station(s)`}
          expandLabel={pick("Agrandir", "Expand")}
          closeLabel={pick("Fermer", "Close")}
        >
          {(isExpanded) => {
            const cxldData = isExpanded
              ? summary.cancelledByStationChart
              : summary.cancelledByStationChart.slice(0, 12);
            if (cxldData.length === 0) {
              return (
                <div className="h-56 flex items-center justify-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
                  {pick(
                    "Aucun bagage supprimé (CXLD) dans cette sélection.",
                    "No cancelled (CXLD) bags in this selection."
                  )}
                </div>
              );
            }
            return (
              <div className={isExpanded ? "h-full w-full" : "h-56 w-full"}>
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={cxldData}
                    margin={{ top: 16, right: 16, left: 2, bottom: 16 }}
                  >
                    <defs>
                      <linearGradient id="bagCxldSt" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#FB7185" />
                        <stop offset="100%" stopColor="#E11D48" />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke={gridStroke}
                      vertical={false}
                    />
                    <XAxis
                      dataKey="station"
                      interval={isExpanded ? 0 : "preserveStartEnd"}
                      angle={cxldData.length > 8 ? -30 : 0}
                      textAnchor={cxldData.length > 8 ? "end" : "middle"}
                      tick={{
                        fill: axisTickColor,
                        fontSize: 10.5,
                        fontFamily: "monospace",
                        fontWeight: 700,
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{
                        fill: axisTickColor,
                        fontSize: 10.5,
                        fontFamily: "monospace",
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Legend wrapperStyle={{ fontSize: "10.5px" }} />
                    <Bar
                      dataKey="cancelledBags"
                      name={pick("Bagages CXLD", "CXLD Bags")}
                      fill="#E11D48"
                      maxBarSize={34}
                      shape={(props: unknown) => (
                        <IsometricBar3DShape
                          {...(props as Bar3DProps)}
                          gradId="bagCxldSt"
                          sideColor="#9F1239"
                          topColor="#FDA4AF"
                          showShadow
                        />
                      )}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            );
          }}
        </ExpandableChartCard>
      </div>
    </div>
  );
};
