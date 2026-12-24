/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import {
  FlightSegment,
  FlightStatusDetail,
  ManifestFlight,
  ManifestPassenger,
  TransportedPassengerReport,
} from "../types";
import { FlightEvolutionPoint, FlightKeySummary } from "./manifestDb";
import {
  computeTransportedPassengerReport,
  evaluateClassDiscrepancy,
  getDcsFlightDateSortOrder,
  getFlightWebCheckinCount,
  getPassengerDepartureType,
  isPassengerNoShow,
  isPassengerNoTicket,
  isPassengerPaperTicket,
  isPassengerWebCheckin,
  isPassengerWithSeat,
  normalizeDcsFlightDate,
  PassengerDepartureType,
} from "./manifestParser";
import { resolveFlightStatusDetail } from "./flightStatusParser";
import { sanitizePdfText } from "./emdPdfExport";
import { formatCleanNumber } from "./emdAudit";

function sanitizeTableRow(row: unknown[]): unknown[] {
  return row.map((cell) => {
    if (typeof cell === "string") return sanitizePdfText(cell);
    if (cell && typeof cell === "object" && "content" in cell) {
      const c = cell as Record<string, unknown>;
      return {
        ...c,
        content:
          typeof c.content === "string" || typeof c.content === "number"
            ? sanitizePdfText(c.content)
            : c.content,
      };
    }
    return cell;
  });
}

function pdfAutoTable(doc: jsPDF, options: Parameters<typeof autoTable>[1]) {
  const sanitizedOptions = { ...options };
  if (Array.isArray(options.head)) {
    sanitizedOptions.head = options.head.map((row) =>
      Array.isArray(row) ? sanitizeTableRow(row) : row
    ) as typeof options.head;
  }
  if (Array.isArray(options.body)) {
    sanitizedOptions.body = options.body.map((row) =>
      Array.isArray(row) ? sanitizeTableRow(row) : row
    ) as typeof options.body;
  }
  if (Array.isArray(options.foot)) {
    sanitizedOptions.foot = options.foot.map((row) =>
      Array.isArray(row) ? sanitizeTableRow(row) : row
    ) as typeof options.foot;
  }
  const userDidParseCell = options.didParseCell;
  sanitizedOptions.didParseCell = (data) => {
    if (Array.isArray(data.cell.text)) {
      data.cell.text = data.cell.text.map((line) => sanitizePdfText(line));
    }
    userDidParseCell?.(data);
  };
  return autoTable(doc, sanitizedOptions);
}

export interface DailyOperationsStatRow {
  dateKey: string;
  flightsCount: number;
  totalPassengers: number;
  localPassengers?: number;
  rawPassengersCount: number;
  deduplicatedCount: number;
  economy: number;
  business: number;
  ecoShare: number;
  bizShare: number;
  male: number;
  female: number;
  child: number;
  infant: number;
  unknownGender: number;
  bagsCount: number;
  totalWeight: number;
  uncoveredDeviations: number;
  webCheckin?: number;
}

export interface ManifestOverviewDateGroupExport {
  date: string;
  flights: ManifestFlight[];
  totalPax: number;
  totalBags: number;
  totalWeight: number;
  totalUncovered: number;
  transported: TransportedPassengerReport;
}

const escapeCSV = (val: string | number | null | undefined): string => {
  if (val === null || val === undefined) return '""';
  const str = String(val).replace(/[\u202F\u00A0]/g, " ");
  if (/[",;\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

const downloadCSV = (rows: (string | number)[][], filename: string) => {
  const csvContent = rows
    .map((row) => row.map((cell) => escapeCSV(cell)).join(","))
    .join("\n");
  const blob = new Blob(["\uFEFF" + csvContent], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

const todayIso = () => new Date().toISOString().split("T")[0];

const fmtNum = (val: number, locale: string, maxDecimals = 2) =>
  formatCleanNumber(val, locale, 0, maxDecimals);

const fmtDateTime = (date: Date, locale: string) =>
  date.toLocaleString(locale).replace(/[\u202F\u00A0]/g, " ");

function drawAskyPdfHeader(
  doc: jsPDF,
  title: string,
  subtitle: string,
  generatedLabel: string
) {
  const pageWidth = doc.internal.pageSize.getWidth();
  // Dark chocolate ASKY banner
  doc.setFillColor(50, 27, 10); // #321B0A
  doc.rect(0, 0, pageWidth, 34, "F");

  // Gold accent bar
  doc.setFillColor(232, 156, 29); // #E89C1D
  doc.rect(0, 34, pageWidth, 2, "F");

  doc.setTextColor(247, 186, 66); // #F7BA42
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text("ASKY AIRLINES - OPERATIONS & MANIFESTES", 14, 14);

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text(sanitizePdfText(title), 14, 22);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(243, 233, 216); // #F3E9D8
  doc.text(sanitizePdfText(subtitle), 14, 29);
  doc.text(sanitizePdfText(generatedLabel), pageWidth - 14, 29, {
    align: "right",
  });
}

function addPdfPageFooters(doc: jsPDF, footerText: string) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(120, 90, 65);
    doc.text(
      sanitizePdfText(`${footerText} | Page ${i} / ${totalPages}`),
      pageWidth / 2,
      pageHeight - 8,
      { align: "center" }
    );
  }
}

/* -------------------------------------------------------------------------- */
/* 1. Daily Operations Cabin Volume & Passenger Stats (Chart / Daily View)    */
/* -------------------------------------------------------------------------- */

export function exportDailyOperationsStatsToCSV(
  days: DailyOperationsStatRow[],
  language: "fr" | "en" = "fr"
) {
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";

  const totals = days.reduce(
    (acc, d) => {
      acc.flights += d.flightsCount;
      acc.transported += d.totalPassengers;
      acc.localTransported += d.localPassengers ?? d.totalPassengers;
      acc.raw += d.rawPassengersCount;
      acc.dedup += d.deduplicatedCount;
      acc.eco += d.economy;
      acc.biz += d.business;
      acc.male += d.male;
      acc.female += d.female;
      acc.child += d.child;
      acc.infant += d.infant;
      acc.unknown += d.unknownGender;
      acc.bags += d.bagsCount;
      acc.weight += d.totalWeight;
      acc.uncovered += d.uncoveredDeviations;
      acc.webCheckin += d.webCheckin ?? 0;
      return acc;
    },
    {
      flights: 0,
      transported: 0,
      localTransported: 0,
      raw: 0,
      dedup: 0,
      eco: 0,
      biz: 0,
      male: 0,
      female: 0,
      child: 0,
      infant: 0,
      unknown: 0,
      bags: 0,
      weight: 0,
      uncovered: 0,
      webCheckin: 0,
    }
  );

  const totalCab = totals.eco + totals.biz;
  const totalEcoShare = totalCab > 0 ? ((totals.eco / totalCab) * 100).toFixed(1) : "0.0";
  const totalBizShare = totalCab > 0 ? ((totals.biz / totalCab) * 100).toFixed(1) : "0.0";
  const totalWbShare =
    totals.localTransported > 0
      ? ((totals.webCheckin / totals.localTransported) * 100).toFixed(1)
      : "0.0";

  const rows: (string | number)[][] = [
    [
      isEn
        ? "# ASKY DAILY FLIGHT OPERATIONS & PASSENGER STATISTICS REPORT"
        : "# ASKY - RAPPORT STATISTIQUES QUOTIDIENNES DES VOLS & PASSAGERS",
    ],
    [
      isEn
        ? `# Generated on: ${fmtDateTime(new Date(), locale)}`
        : `# Généré le : ${fmtDateTime(new Date(), locale)}`,
    ],
    [],
    isEn
      ? [
          "Date",
          "Segments/Flights",
          "Transported Pax",
          "Web Check-in (WB)",
          "WB %",
          "Eco (Y)",
          "Eco %",
          "Business (C)",
          "Business %",
          "Men (M)",
          "Women (F)",
          "Children (CHD)",
          "Infants (INF)",
          "Unknown Gender",
          "Baggage (pcs)",
          "Total Weight (kg)",
          "Uncovered Deviations",
        ]
      : [
          "Date",
          "Tronçons / Vols",
          "Passagers Transportés",
          "Check-in Web (WB)",
          "Taux WB (%)",
          "Éco (Y)",
          "Part Éco (%)",
          "Business (C)",
          "Part Business (%)",
          "Hommes (M)",
          "Femmes (F)",
          "Enfants (CHD)",
          "Bébés (INF)",
          "Genre N/D",
          "Bagages (pcs)",
          "Poids Total (kg)",
          "Écarts Sans EMD",
        ],
    ...days.map((d) => {
      const wb = d.webCheckin ?? 0;
      const localDenom = d.localPassengers ?? d.totalPassengers;
      const wbPct =
        localDenom > 0 ? ((wb / localDenom) * 100).toFixed(1) : "0.0";
      return [
        d.dateKey,
        d.flightsCount,
        d.totalPassengers,
        wb,
        `${wbPct}%`,
        d.economy,
        `${d.ecoShare}%`,
        d.business,
        `${d.bizShare}%`,
        d.male,
        d.female,
        d.child,
        d.infant,
        d.unknownGender,
        d.bagsCount,
        d.totalWeight,
        d.uncoveredDeviations,
      ];
    }),
    [],
    [
      isEn ? "TOTAL" : "TOTAL GÉNÉRAL",
      totals.flights,
      totals.transported,
      totals.webCheckin,
      `${totalWbShare}%`,
      totals.eco,
      `${totalEcoShare}%`,
      totals.biz,
      `${totalBizShare}%`,
      totals.male,
      totals.female,
      totals.child,
      totals.infant,
      totals.unknown,
      totals.bags,
      totals.weight,
      totals.uncovered,
    ],
  ];

  downloadCSV(
    rows,
    `${isEn ? "ASKY_Daily_Stats_Report" : "ASKY_Rapport_Stats_Quotidiennes"}_${todayIso()}.csv`
  );
}

export function exportDailyOperationsStatsToPDF(
  days: DailyOperationsStatRow[],
  language: "fr" | "en" = "fr"
) {
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  drawAskyPdfHeader(
    doc,
    isEn
      ? "Daily Flight Operations Statistics Report (Eco vs Business)"
      : "Rapport Quotidien des Statistiques de Vols (Eco vs Business)",
    isEn
      ? "Daily passenger volume breakdown by cabin and category"
      : "Répartition quotidienne des passagers transportés par cabine et catégorie",
    `${isEn ? "Generated" : "Généré le"}: ${fmtDateTime(new Date(), locale)}`
  );

  const totals = days.reduce(
    (acc, d) => {
      acc.flights += d.flightsCount;
      acc.transported += d.totalPassengers;
      acc.localTransported += d.localPassengers ?? d.totalPassengers;
      acc.raw += d.rawPassengersCount;
      acc.dedup += d.deduplicatedCount;
      acc.eco += d.economy;
      acc.biz += d.business;
      acc.male += d.male;
      acc.female += d.female;
      acc.child += d.child;
      acc.infant += d.infant;
      acc.bags += d.bagsCount;
      acc.weight += d.totalWeight;
      acc.uncovered += d.uncoveredDeviations;
      acc.webCheckin += d.webCheckin ?? 0;
      return acc;
    },
    {
      flights: 0,
      transported: 0,
      localTransported: 0,
      raw: 0,
      dedup: 0,
      eco: 0,
      biz: 0,
      male: 0,
      female: 0,
      child: 0,
      infant: 0,
      bags: 0,
      weight: 0,
      uncovered: 0,
      webCheckin: 0,
    }
  );

  const totalCab = totals.eco + totals.biz;
  const ecoPct = totalCab > 0 ? ((totals.eco / totalCab) * 100).toFixed(1) : "0.0";
  const bizPct = totalCab > 0 ? ((totals.biz / totalCab) * 100).toFixed(1) : "0.0";
  const wbPct =
    totals.localTransported > 0
      ? ((totals.webCheckin / totals.localTransported) * 100).toFixed(1)
      : "0.0";

  // KPI Summary table
  pdfAutoTable(doc, {
    startY: 42,
    head: [
      isEn
        ? [
            "Tracked Days",
            "Segments",
            "Transported Pax",
            "Web Check-in (WB)",
            "Eco (Y)",
            "Business (C)",
            "Men / Women",
            "CHD / INF",
            "Baggage / Weight",
          ]
        : [
            "Jours Suivis",
            "Tronçons",
            "Pax Transportés",
            "Check-in Web (WB)",
            "Éco (Y)",
            "Business (C)",
            "Hommes / Femmes",
            "CHD / INF",
            "Bagages / Poids",
          ],
    ],
    body: [
      [
        days.length.toString(),
        totals.flights.toString(),
        fmtNum(totals.transported, locale),
        `${fmtNum(totals.webCheckin, locale)} (${wbPct}%)`,
        `${fmtNum(totals.eco, locale)} (${ecoPct}%)`,
        `${fmtNum(totals.biz, locale)} (${bizPct}%)`,
        `${totals.male} M / ${totals.female} F`,
        `${totals.child} CHD / ${totals.infant} INF`,
        `${fmtNum(totals.bags, locale)} pcs | ${fmtNum(totals.weight, locale)} kg`,
      ],
    ],
    theme: "grid",
    headStyles: {
      fillColor: [76, 40, 18], // #4C2812
      textColor: [247, 186, 66], // #F7BA42
      fontStyle: "bold",
      fontSize: 8.5,
    },
    styles: { fontSize: 8.5, halign: "center" },
  });

  const lastY = (doc as unknown as { lastAutoTable?: { finalY: number } })
    .lastAutoTable?.finalY;

  pdfAutoTable(doc, {
    startY: (lastY || 62) + 6,
    head: [
      isEn
        ? [
            "Date",
            "Flights",
            "Transp.",
            "WB (Rate)",
            "Eco (Y)",
            "Eco %",
            "Biz (C)",
            "Biz %",
            "Men",
            "Women",
            "CHD",
            "INF",
            "Bags",
            "Weight (kg)",
            "Uncov.",
          ]
        : [
            "Date",
            "Vols",
            "Transp.",
            "WB (Taux)",
            "Éco (Y)",
            "Éco %",
            "Biz (C)",
            "Biz %",
            "Hommes",
            "Femmes",
            "CHD",
            "INF",
            "Bagages",
            "Poids (kg)",
            "Écarts",
          ],
    ],
    body: [
      ...days.map((d) => {
        const dWb = d.webCheckin ?? 0;
        const dLocalDenom = d.localPassengers ?? d.totalPassengers;
        const dWbPct =
          dLocalDenom > 0 ? ((dWb / dLocalDenom) * 100).toFixed(1) : "0.0";
        return [
          d.dateKey,
          d.flightsCount,
          d.totalPassengers,
          `${dWb} (${dWbPct}%)`,
          d.economy,
          `${d.ecoShare}%`,
          d.business,
          `${d.bizShare}%`,
          d.male,
          d.female,
          d.child,
          d.infant,
          d.bagsCount,
          fmtNum(d.totalWeight, locale),
          d.uncoveredDeviations,
        ];
      }),
      [
        "TOTAL",
        totals.flights,
        totals.transported,
        `${totals.webCheckin} (${wbPct}%)`,
        totals.eco,
        `${ecoPct}%`,
        totals.biz,
        `${bizPct}%`,
        totals.male,
        totals.female,
        totals.child,
        totals.infant,
        totals.bags,
        fmtNum(totals.weight, locale),
        totals.uncovered,
      ],
    ],
    theme: "striped",
    headStyles: {
      fillColor: [50, 27, 10],
      textColor: [247, 186, 66],
      fontStyle: "bold",
      fontSize: 8,
    },
    styles: { fontSize: 8, cellPadding: 2 },
    didParseCell: (data) => {
      if (data.row.index === days.length) {
        data.cell.styles.fontStyle = "bold";
        data.cell.styles.fillColor = [253, 244, 227]; // #FDF4E3
        data.cell.styles.textColor = [50, 27, 10];
      }
    },
  });

  addPdfPageFooters(
    doc,
    isEn
      ? "ASKY Daily Flight Operations Report"
      : "ASKY - Reporting Quotidien des Opérations de Vol"
  );

  doc.save(
    `${isEn ? "ASKY_Daily_Stats_Report" : "ASKY_Rapport_Stats_Quotidiennes"}_${todayIso()}.pdf`
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Manifest Overview Report (Date Groups + Filtered Flights Table)         */
/* -------------------------------------------------------------------------- */

export function exportManifestOverviewReportToCSV(
  dateGroups: ManifestOverviewDateGroupExport[],
  flights: ManifestFlight[],
  language: "fr" | "en" = "fr",
  priorLegPaxKeysMap?: Map<string, Set<string>>
) {
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";

  const rows: (string | number)[][] = [
    [
      isEn
        ? "# ASKY FLIGHT MANIFESTS STATISTICAL REPORT"
        : "# ASKY - RAPPORT STATISTIQUE DES MANIFESTES DE VOLS",
    ],
    [
      isEn
        ? `# Generated on: ${fmtDateTime(new Date(), locale)} | Scope: Traveled passengers only (with assigned seat)`
        : `# Généré le : ${fmtDateTime(new Date(), locale)} | Périmètre : Passagers ayant voyagé uniquement (avec siège attribué)`,
    ],
    [],
    [
      isEn
        ? "SECTION 1: DAILY TRANSPORTED PASSENGER SUMMARY"
        : "SECTION 1 : SYNTHÈSE QUOTIDIENNE DES PASSAGERS TRANSPORTÉS",
    ],
    isEn
      ? [
          "Departure Date",
          "Flights Count",
          "Transported Pax",
          "Web Check-in (WB)",
          "WB %",
          "Eco (Y)",
          "Business (C)",
          "Men (M)",
          "Women (F)",
          "Children (CHD)",
          "Infants (INF)",
          "Baggage (pcs)",
          "Weight (kg)",
          "Uncovered Deviations",
        ]
      : [
          "Date Départ",
          "Nb Vols",
          "Pax Transportés",
          "Check-in Web (WB)",
          "Taux WB (%)",
          "Éco (Y)",
          "Business (C)",
          "Hommes (M)",
          "Femmes (F)",
          "Enfants (CHD)",
          "Bébés (INF)",
          "Bagages (pcs)",
          "Poids (kg)",
          "Écarts Sans EMD",
        ],
    ...dateGroups.map((g) => {
      const wbPct =
        g.transported.localPassengers > 0
          ? ((g.transported.webCheckin / g.transported.localPassengers) * 100).toFixed(1)
          : "0.0";
      return [
        g.date,
        g.flights.length,
        g.transported.totalPassengers,
        g.transported.webCheckin,
        `${wbPct}%`,
        g.transported.economy,
        g.transported.business,
        g.transported.male,
        g.transported.female,
        g.transported.child,
        g.transported.infant,
        g.totalBags,
        g.totalWeight,
        g.totalUncovered,
      ];
    }),
    [],
    [
      isEn
        ? "SECTION 2: FLIGHT SEGMENT DETAILS"
        : "SECTION 2 : DÉTAIL PAR TRONÇON DE VOL",
    ],
    isEn
      ? [
          "Date",
          "Flight",
          "Origin",
          "Primary Dest.",
          "Dep. Time",
          "Aircraft",
          "Config",
          "Total Pax",
          "Web Check-in (WB)",
          "Business (C)",
          "Eco (Y)",
          "Men (M)",
          "Women (F)",
          "Children (CHD)",
          "Infants (INF)",
          "Bags (pcs)",
          "Weight (kg)",
          "Uncovered Dev.",
          "Covered Dev.",
          "EMD",
          "FF / FQTV",
        ]
      : [
          "Date",
          "Vol",
          "Origine",
          "Dest. Principale",
          "Heure Dép.",
          "Appareil",
          "Composition",
          "Total Pax",
          "Check-in Web (WB)",
          "Business (C)",
          "Éco (Y)",
          "Hommes (M)",
          "Femmes (F)",
          "Enfants (CHD)",
          "Bébés (INF)",
          "Bagages (pcs)",
          "Poids (kg)",
          "Écarts Sans EMD",
          "Écarts Couverts",
          "EMD",
          "FF / FQTV",
        ],
    ...flights.map((f) => [
      normalizeDcsFlightDate(f.date),
      `${f.airline} ${f.flightNumber}`,
      f.origin,
      f.primaryDestination,
      f.departureTimeFormatted,
      f.aircraftType,
      f.configRaw || "-",
      f.grandTotals.passengersCount,
      getFlightWebCheckinCount(f, priorLegPaxKeysMap?.get(f.id)),
      f.businessTotals.passengersCount,
      f.economyTotals.passengersCount,
      f.grandTotals.male,
      f.grandTotals.female,
      f.grandTotals.child,
      f.grandTotals.infant,
      f.grandTotals.bagsCount,
      f.grandTotals.totalWeight,
      f.baggageUncoveredDeviationsCount,
      f.baggageCoveredDeviationsCount,
      f.emdCount,
      f.ffCount + f.fqtvCount,
    ]),
  ];

  downloadCSV(
    rows,
    `${isEn ? "ASKY_Manifests_Stats_Report" : "ASKY_Rapport_Manifestes_Stats"}_${todayIso()}.csv`
  );
}

export function exportManifestOverviewReportToPDF(
  dateGroups: ManifestOverviewDateGroupExport[],
  flights: ManifestFlight[],
  language: "fr" | "en" = "fr",
  priorLegPaxKeysMap?: Map<string, Set<string>>
) {
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  drawAskyPdfHeader(
    doc,
    isEn
      ? "Flight Manifests Statistical Report"
      : "Rapport Statistique des Manifestes de Vols",
    isEn
      ? `${dateGroups.length} departure date(s) | ${flights.length} flight segment(s) | Seated / traveled pax`
      : `${dateGroups.length} date(s) de départ | ${flights.length} tronçon(s) | Passagers ayant voyagé (avec siège)`,
    `${isEn ? "Generated" : "Généré le"}: ${fmtDateTime(new Date(), locale)}`
  );

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(50, 27, 10);
  doc.text(
    sanitizePdfText(
      isEn
        ? "1. Daily Summary - Transported Passengers"
        : "1. Synthèse Quotidienne - Passagers Transportés"
    ),
    14,
    43
  );

  pdfAutoTable(doc, {
    startY: 46,
    head: [
      isEn
        ? [
            "Date",
            "Flights",
            "Transp.",
            "WB (Rate)",
            "Eco (Y)",
            "Biz (C)",
            "Men",
            "Women",
            "CHD",
            "INF",
            "Bags",
            "Weight (kg)",
            "Uncov.",
          ]
        : [
            "Date",
            "Vols",
            "Transp.",
            "WB (Taux)",
            "Éco (Y)",
            "Biz (C)",
            "Hommes",
            "Femmes",
            "CHD",
            "INF",
            "Bagages",
            "Poids (kg)",
            "Écarts",
          ],
    ],
    body: dateGroups.map((g) => {
      const wbPct =
        g.transported.localPassengers > 0
          ? ((g.transported.webCheckin / g.transported.localPassengers) * 100).toFixed(1)
          : "0.0";
      return [
        g.date,
        g.flights.length,
        g.transported.totalPassengers,
        `${g.transported.webCheckin} (${wbPct}%)`,
        g.transported.economy,
        g.transported.business,
        g.transported.male,
        g.transported.female,
        g.transported.child,
        g.transported.infant,
        g.totalBags,
        fmtNum(g.totalWeight, locale),
        g.totalUncovered,
      ];
    }),
    theme: "grid",
    headStyles: {
      fillColor: [76, 40, 18],
      textColor: [247, 186, 66],
      fontStyle: "bold",
      fontSize: 8,
    },
    styles: { fontSize: 8, cellPadding: 2 },
  });

  const lastY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
      ?.finalY || 90;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(50, 27, 10);
  doc.text(
    sanitizePdfText(isEn ? "2. Detailed Breakdown by Flight" : "2. Détail par Vol"),
    14,
    lastY + 9
  );

  pdfAutoTable(doc, {
    startY: lastY + 12,
    head: [
      isEn
        ? [
            "Date",
            "Flight",
            "Orig -> Dest",
            "Time / Acft",
            "Config",
            "Pax (C/Y)",
            "WB",
            "M / F / CHD / INF",
            "Bags / Weight",
            "Audit",
            "EMD / FF",
          ]
        : [
            "Date",
            "Vol",
            "Orig -> Dest",
            "Heure / Avion",
            "Comp.",
            "Pax (C/Y)",
            "WB",
            "H / F / CHD / INF",
            "Bag. / Poids",
            "Audit",
            "EMD / FF",
          ],
    ],
    body: flights.map((f) => [
      normalizeDcsFlightDate(f.date),
      `${f.airline} ${f.flightNumber}`,
      `${f.origin} -> ${f.primaryDestination}`,
      `${f.departureTimeFormatted} | ${f.aircraftType}`,
      f.configRaw || "-",
      `${f.grandTotals.passengersCount} (${f.businessTotals.passengersCount}C/${f.economyTotals.passengersCount}Y)`,
      getFlightWebCheckinCount(f, priorLegPaxKeysMap?.get(f.id)),
      `${f.grandTotals.male}/${f.grandTotals.female}/${f.grandTotals.child}/${f.grandTotals.infant}`,
      `${f.grandTotals.bagsCount} pcs | ${fmtNum(f.grandTotals.totalWeight, locale)} kg`,
      f.baggageUncoveredDeviationsCount > 0
        ? `${f.baggageUncoveredDeviationsCount} ${isEn ? "uncov." : "sans EMD"}`
        : "OK",
      `${f.emdCount} / ${f.ffCount + f.fqtvCount}`,
    ]),
    theme: "striped",
    headStyles: {
      fillColor: [50, 27, 10],
      textColor: [247, 186, 66],
      fontStyle: "bold",
      fontSize: 7.5,
    },
    styles: { fontSize: 7.5, cellPadding: 1.8 },
    didParseCell: (data) => {
      if (
        data.column.index === 9 &&
        typeof data.cell.text[0] === "string" &&
        data.cell.text[0] !== "OK"
      ) {
        data.cell.styles.textColor = [190, 18, 60];
        data.cell.styles.fontStyle = "bold";
      }
    },
  });

  addPdfPageFooters(
    doc,
    isEn
      ? "ASKY Flight Manifests Statistical Report"
      : "ASKY - Rapport Statistique des Manifestes de Vols"
  );

  doc.save(
    `${isEn ? "ASKY_Manifests_Stats_Report" : "ASKY_Rapport_Manifestes_Stats"}_${todayIso()}.pdf`
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Flight Evolution Trends Export (Archive Evolution Sub-View)             */
/* -------------------------------------------------------------------------- */

export function exportFlightEvolutionStatsToCSV(
  flightMeta: FlightKeySummary,
  points: FlightEvolutionPoint[],
  language: "fr" | "en" = "fr"
) {
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";

  const rows: (string | number)[][] = [
    [
      isEn
        ? `# ASKY FLIGHT EVOLUTION STATISTICS - ${flightMeta.airline} ${flightMeta.flightNumber} (DEP ${flightMeta.origin})`
        : `# ASKY - ÉVOLUTION STATISTIQUE DU VOL ${flightMeta.airline} ${flightMeta.flightNumber} (DÉPART ${flightMeta.origin})`,
    ],
    [
      isEn
        ? `# Generated on: ${fmtDateTime(new Date(), locale)}`
        : `# Généré le : ${fmtDateTime(new Date(), locale)}`,
    ],
    [],
    isEn
      ? [
          "Date",
          "Flight",
          "Origin",
          "Dep. Time",
          "Aircraft",
          "Config",
          "Total Pax",
          "Web Check-in (WB)",
          "Business (C)",
          "Economy (Y)",
          "Baggage (pcs)",
          "Total Weight (kg)",
          "Avg kg/pax",
          "Avg kg/bag",
          "Uncovered Deviations",
          "EMD",
          "FF Total",
        ]
      : [
          "Date",
          "Vol",
          "Origine",
          "Heure Dép.",
          "Appareil",
          "Composition",
          "Total Pax",
          "Check-in Web (WB)",
          "Business (C)",
          "Économie (Y)",
          "Bagages (pcs)",
          "Poids Total (kg)",
          "Moy. kg/pax",
          "Moy. kg/sac",
          "Écarts Sans EMD",
          "EMD",
          "FF Total",
        ],
    ...points.map((pt) => [
      pt.dateKey,
      `${pt.airline} ${pt.flightNumber}`,
      pt.origin,
      pt.departureTimeFormatted,
      pt.aircraftType,
      pt.configRaw || "-",
      pt.passengersTotal,
      pt.webCheckinCount ?? 0,
      pt.businessCount,
      pt.economyCount,
      pt.bagsCount,
      pt.totalWeight,
      pt.avgWeightPerPax,
      pt.avgWeightPerBag,
      pt.uncoveredDeviations,
      pt.emdCount,
      pt.ffTotal,
    ]),
  ];

  downloadCSV(
    rows,
    `ASKY_Evolution_${flightMeta.airline}${flightMeta.flightNumber}_${flightMeta.origin}_${todayIso()}.csv`
  );
}

export function exportFlightEvolutionStatsToPDF(
  flightMeta: FlightKeySummary,
  points: FlightEvolutionPoint[],
  language: "fr" | "en" = "fr"
) {
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  drawAskyPdfHeader(
    doc,
    isEn
      ? `Flight Evolution Statistics - ${flightMeta.airline} ${flightMeta.flightNumber} (Dep. ${flightMeta.origin})`
      : `Statistiques d'Évolution du Vol - ${flightMeta.airline} ${flightMeta.flightNumber} (Départ ${flightMeta.origin})`,
    isEn
      ? `${points.length} recorded day(s) | Avg. ${flightMeta.avgPassengers} pax | Avg. ${flightMeta.avgWeight} kg`
      : `${points.length} jour(s) archivé(s) | Moy. ${flightMeta.avgPassengers} pax | Moy. ${flightMeta.avgWeight} kg`,
    `${isEn ? "Generated" : "Généré le"}: ${fmtDateTime(new Date(), locale)}`
  );

  pdfAutoTable(doc, {
    startY: 42,
    head: [
      isEn
        ? [
            "Date",
            "Dep. Time",
            "Aircraft",
            "Config",
            "Total Pax",
            "WB",
            "Business (C)",
            "Eco (Y)",
            "Bags (pcs)",
            "Weight (kg)",
            "Avg kg/pax",
            "Uncov. Dev.",
            "EMD",
            "FF",
          ]
        : [
            "Date",
            "Heure",
            "Avion",
            "Comp.",
            "Total Pax",
            "WB",
            "Business (C)",
            "Éco (Y)",
            "Bagages",
            "Poids (kg)",
            "Moy. kg/pax",
            "Écarts",
            "EMD",
            "FF",
          ],
    ],
    body: points.map((pt) => [
      pt.dateKey,
      pt.departureTimeFormatted,
      pt.aircraftType,
      pt.configRaw || "-",
      pt.passengersTotal,
      pt.webCheckinCount ?? 0,
      pt.businessCount,
      pt.economyCount,
      pt.bagsCount,
      fmtNum(pt.totalWeight, locale),
      pt.avgWeightPerPax,
      pt.uncoveredDeviations,
      pt.emdCount,
      pt.ffTotal,
    ]),
    theme: "striped",
    headStyles: {
      fillColor: [50, 27, 10],
      textColor: [247, 186, 66],
      fontStyle: "bold",
      fontSize: 8,
    },
    styles: { fontSize: 8, cellPadding: 2 },
  });

  addPdfPageFooters(
    doc,
    isEn
      ? "ASKY Flight Evolution Report"
      : "ASKY - Rapport d'Évolution des Vols"
  );

  doc.save(
    `ASKY_Evolution_${flightMeta.airline}${flightMeta.flightNumber}_${flightMeta.origin}_${todayIso()}.pdf`
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Advanced Aviation Analytics & Capacity Report                           */
/* -------------------------------------------------------------------------- */

export interface AnalyticsFlightExportRow {
  flightLabel: string;
  origins: string;
  destinations: string;
  tailNbr: string;
  equipmentType: string;
  seatCapacity: number | null;
  segmentsCount: number;
  traveledTotal: number;
  traveledEco: number;
  traveledBiz: number;
  avgTraveled: number;
  loadFactorPct: number | null;
  ecoLfPct: number | null;
  bizLfPct: number | null;
  noShowTotal: number;
  noShowRatePct: number;
  totalWeight: number;
  avgWeightPerPax: number;
  uncoveredDeviations: number;
  emdCount: number;
  webCheckinCount?: number;
  webCheckinRatePct?: number;
}

export interface AnalyticsKpiExportSummary {
  scopeLabel: string;
  totalDays: number;
  totalSegments: number;
  assignedSegments: number;
  traveledTotal: number;
  traveledEco: number;
  traveledBiz: number;
  offeredTotalCapacity: number;
  globalLoadFactorPct: number | null;
  ecoLoadFactorPct: number | null;
  bizLoadFactorPct: number | null;
  noShowTotal: number;
  noShowRatePct: number;
  totalBags: number;
  totalWeight: number;
  avgWeightPerPax: number;
  uncoveredDeviations: number;
  emdCount: number;
  webCheckinTotal?: number;
  webCheckinRatePct?: number;
}

export function exportFlightAnalyticsReportToCSV(
  summary: AnalyticsKpiExportSummary,
  flightRows: AnalyticsFlightExportRow[],
  language: "fr" | "en" = "fr"
) {
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";

  const rows: (string | number)[][] = [
    [
      isEn
        ? "# ASKY AVIATION ANALYTICS, LOAD FACTOR & FLEET UTILIZATION REPORT"
        : "# ASKY - RAPPORT ANALYTIQUE AVANCÉ, LOAD FACTOR & FLOTTE",
    ],
    [
      isEn
        ? `# Generated on: ${fmtDateTime(new Date(), locale)} | Scope: ${summary.scopeLabel}`
        : `# Généré le : ${fmtDateTime(new Date(), locale)} | Périmètre : ${summary.scopeLabel}`,
    ],
    [],
    isEn
      ? [
          "Tracked Days",
          "Segments",
          "Assigned Acft Segments",
          "Traveled Pax",
          "Web Check-in (WB)",
          "WB %",
          "Eco (Y)",
          "Business (C)",
          "Offered Seats",
          "Global LF %",
          "Eco LF %",
          "Biz LF %",
          "No-Show Pax",
          "No-Show %",
          "Total Bags (pcs)",
          "Total Weight (kg)",
          "Avg kg/Pax",
          "Uncovered Dev.",
          "EMD",
        ]
      : [
          "Jours Analysés",
          "Tronçons",
          "Tronçons Affectés",
          "Pax Transportés",
          "Check-in Web (WB)",
          "Taux WB (%)",
          "Éco (Y)",
          "Business (C)",
          "Sièges Offerts",
          "LF Global %",
          "LF Éco %",
          "LF Business %",
          "No-Show",
          "Taux No-Show %",
          "Bagages (pcs)",
          "Poids Total (kg)",
          "Moy. kg/Pax",
          "Écarts Sans EMD",
          "EMD",
        ],
    [
      summary.totalDays,
      summary.totalSegments,
      summary.assignedSegments,
      summary.traveledTotal,
      summary.webCheckinTotal ?? 0,
      `${summary.webCheckinRatePct ?? 0}%`,
      summary.traveledEco,
      summary.traveledBiz,
      summary.offeredTotalCapacity,
      summary.globalLoadFactorPct !== null ? `${summary.globalLoadFactorPct}%` : "-",
      summary.ecoLoadFactorPct !== null ? `${summary.ecoLoadFactorPct}%` : "-",
      summary.bizLoadFactorPct !== null ? `${summary.bizLoadFactorPct}%` : "-",
      summary.noShowTotal,
      `${summary.noShowRatePct}%`,
      summary.totalBags,
      summary.totalWeight,
      summary.avgWeightPerPax,
      summary.uncoveredDeviations,
      summary.emdCount,
    ],
    [],
    isEn
      ? [
          "Flight",
          "Origins",
          "Destinations",
          "Tail Nbr",
          "Aircraft Type",
          "Seat Capacity",
          "Segments",
          "Traveled Pax",
          "Web Check-in (WB)",
          "WB %",
          "Eco (Y)",
          "Biz (C)",
          "Avg Pax/Seg",
          "Global LF %",
          "Eco LF %",
          "Biz LF %",
          "No-Show",
          "No-Show %",
          "Weight (kg)",
          "Avg kg/Pax",
          "Uncovered Dev.",
          "EMD",
        ]
      : [
          "Vol",
          "Origines",
          "Destinations",
          "Immatriculation",
          "Type Appareil",
          "Capacité Sièges",
          "Tronçons",
          "Pax Transportés",
          "Check-in Web (WB)",
          "Taux WB (%)",
          "Éco (Y)",
          "Biz (C)",
          "Moy. Pax/Vol",
          "LF Global %",
          "LF Éco %",
          "LF Biz %",
          "No-Show",
          "No-Show %",
          "Poids (kg)",
          "Moy. kg/Pax",
          "Écarts Sans EMD",
          "EMD",
        ],
    ...flightRows.map((r) => [
      r.flightLabel,
      r.origins,
      r.destinations,
      r.tailNbr || "-",
      r.equipmentType || "-",
      r.seatCapacity !== null ? r.seatCapacity : "-",
      r.segmentsCount,
      r.traveledTotal,
      r.webCheckinCount ?? 0,
      `${r.webCheckinRatePct ?? 0}%`,
      r.traveledEco,
      r.traveledBiz,
      r.avgTraveled,
      r.loadFactorPct !== null ? `${r.loadFactorPct}%` : "-",
      r.ecoLfPct !== null ? `${r.ecoLfPct}%` : "-",
      r.bizLfPct !== null ? `${r.bizLfPct}%` : "-",
      r.noShowTotal,
      `${r.noShowRatePct}%`,
      r.totalWeight,
      r.avgWeightPerPax,
      r.uncoveredDeviations,
      r.emdCount,
    ]),
  ];

  downloadCSV(
    rows,
    `${isEn ? "ASKY_Aviation_Analytics_Report" : "ASKY_Rapport_Statistique_Analyse"}_${todayIso()}.csv`
  );
}

export function exportFlightAnalyticsReportToPDF(
  summary: AnalyticsKpiExportSummary,
  flightRows: AnalyticsFlightExportRow[],
  language: "fr" | "en" = "fr"
) {
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  drawAskyPdfHeader(
    doc,
    isEn
      ? "Aviation Statistics, Load Factor & Fleet Performance"
      : "Statistiques & Analyse Avancée — Remplissage & Performance Flotte",
    `${summary.scopeLabel} | ${summary.totalDays} ${isEn ? "day(s)" : "jour(s)"} | ${summary.totalSegments} ${isEn ? "segments" : "tronçons"}`,
    `${isEn ? "Generated" : "Généré le"}: ${fmtDateTime(new Date(), locale)}`
  );

  pdfAutoTable(doc, {
    startY: 42,
    head: [
      isEn
        ? [
            "Traveled Pax",
            "Web Check-in (WB)",
            "Eco / Biz",
            "Offered Seats",
            "Global LF %",
            "Eco / Biz LF%",
            "No-Show",
            "Baggage / Weight",
            "Avg kg/Pax",
            "Uncov. / EMD",
          ]
        : [
            "Pax Transportés",
            "Check-in Web (WB)",
            "Éco / Biz",
            "Sièges Offerts",
            "LF Global %",
            "LF Éco / Biz",
            "No-Show",
            "Bagages / Poids",
            "Moy. kg/Pax",
            "Écarts / EMD",
          ],
    ],
    body: [
      [
        fmtNum(summary.traveledTotal, locale),
        `${fmtNum(summary.webCheckinTotal ?? 0, locale)} (${summary.webCheckinRatePct ?? 0}%)`,
        `${summary.traveledEco}Y / ${summary.traveledBiz}C`,
        summary.offeredTotalCapacity > 0
          ? fmtNum(summary.offeredTotalCapacity, locale)
          : "-",
        summary.globalLoadFactorPct !== null
          ? `${summary.globalLoadFactorPct}%`
          : "-",
        `${summary.ecoLoadFactorPct !== null ? `${summary.ecoLoadFactorPct}%` : "-"} / ${
          summary.bizLoadFactorPct !== null ? `${summary.bizLoadFactorPct}%` : "-"
        }`,
        `${summary.noShowTotal} (${summary.noShowRatePct}%)`,
        `${fmtNum(summary.totalBags, locale)} pcs | ${fmtNum(summary.totalWeight, locale)} kg`,
        `${summary.avgWeightPerPax} kg`,
        `${summary.uncoveredDeviations} / ${summary.emdCount}`,
      ],
    ],
    theme: "grid",
    headStyles: {
      fillColor: [30, 41, 59], // Slate 800
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8,
    },
    styles: { fontSize: 8.5, halign: "center" },
  });

  const lastY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
      ?.finalY || 64;

  pdfAutoTable(doc, {
    startY: lastY + 6,
    head: [
      isEn
        ? [
            "Flight",
            "Tail / Type (Cap.)",
            "Segs",
            "Traveled (C/Y)",
            "WB (%)",
            "Avg",
            "Global LF%",
            "Eco LF%",
            "Biz LF%",
            "No-Show",
            "Weight (kg)",
            "kg/Pax",
            "Uncov.",
          ]
        : [
            "Vol",
            "Immat. / Type (Cap.)",
            "Vols",
            "Transp. (C/Y)",
            "WB (%)",
            "Moy.",
            "LF Global",
            "LF Éco",
            "LF Biz",
            "No-Show",
            "Poids (kg)",
            "kg/Pax",
            "Écarts",
          ],
    ],
    body: flightRows.map((r) => [
      r.flightLabel,
      r.tailNbr
        ? `${r.tailNbr} (${r.equipmentType} · ${r.seatCapacity ?? "-"})`
        : isEn
        ? `${r.equipmentType || "—"} (No PTRG*)`
        : `${r.equipmentType || "—"} (Sans PTRG*)`,
      r.segmentsCount,
      `${r.traveledTotal} (${r.traveledBiz}C/${r.traveledEco}Y)`,
      `${r.webCheckinCount ?? 0} (${r.webCheckinRatePct ?? 0}%)`,
      r.avgTraveled,
      r.loadFactorPct !== null ? `${r.loadFactorPct}%` : "-",
      r.ecoLfPct !== null ? `${r.ecoLfPct}%` : "-",
      r.bizLfPct !== null ? `${r.bizLfPct}%` : "-",
      `${r.noShowTotal} (${r.noShowRatePct}%)`,
      fmtNum(r.totalWeight, locale),
      r.avgWeightPerPax,
      r.uncoveredDeviations,
    ]),
    theme: "striped",
    headStyles: {
      fillColor: [79, 70, 229], // Indigo 600
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 7.5,
    },
    styles: { fontSize: 7.5, cellPadding: 1.8 },
  });

  addPdfPageFooters(
    doc,
    isEn
      ? "ASKY Aviation Analytics & Fleet Decision Report"
      : "ASKY - Rapport Décisionnel Statistique & Flotte"
  );

  doc.save(
    `${isEn ? "ASKY_Aviation_Analytics_Report" : "ASKY_Rapport_Statistique_Analyse"}_${todayIso()}.pdf`
  );
}

/* -------------------------------------------------------------------------- */
/* 5. No-Show Detailed Report (CSV / Excel / PDF)                             */
/* -------------------------------------------------------------------------- */

export interface NoShowReportExportSummary {
  scopeLabel: string;
  totalNoShow: number;
  noShowEco: number;
  noShowBiz: number;
  listedTotal: number;
  traveledTotal: number;
  noShowRatePct: number;
  flightsAffectedCount: number;
  totalFlightsCount: number;
}

export interface NoShowFlightExportRow {
  dateKey: string;
  flightLabel: string;
  origin: string;
  destination: string;
  aircraftType: string;
  registration: string;
  capacityTotal: number | null;
  traveledTotal: number;
  noShowTotal: number;
  noShowEco: number;
  noShowBiz: number;
  listedTotal: number;
  noShowRatePct: number;
}

export interface NoShowPassengerExportRow {
  dateKey: string;
  flightLabel: string;
  origin: string;
  destination: string;
  seqLabel: string;
  cabinClass: string;
  bookingClass: string;
  fullNameDisplay: string;
  genderOrType: string;
  hasInfant: boolean;
  ticketNumber: string;
  ticketStatus: string;
  editCodes: string;
}

export function exportNoShowReportToCSV(
  summary: NoShowReportExportSummary,
  byFlight: NoShowFlightExportRow[],
  passengers: NoShowPassengerExportRow[],
  language: "fr" | "en" = "fr"
) {
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";

  const rows: (string | number)[][] = [
    [
      isEn
        ? "# ASKY NO-SHOW REPORT (UNSEATED MANIFEST PASSENGERS)"
        : "# ASKY - RAPPORT NO-SHOW (PASSAGERS SANS SIÈGE SUR LISTE)",
    ],
    [
      isEn
        ? `# Generated on: ${fmtDateTime(new Date(), locale)} | Scope: ${summary.scopeLabel}`
        : `# Généré le : ${fmtDateTime(new Date(), locale)} | Périmètre : ${summary.scopeLabel}`,
    ],
    [],
    isEn
      ? [
          "Total No-Show",
          "Eco (Y)",
          "Business (C)",
          "Traveled (Seated)",
          "Total Listed",
          "No-Show Rate %",
          "Affected Flights",
          "Total Flights",
        ]
      : [
          "Total No-Show",
          "Éco (Y)",
          "Business (C)",
          "Voyagés (Avec siège)",
          "Total en liste",
          "Taux No-Show %",
          "Vols touchés",
          "Total Vols",
        ],
    [
      summary.totalNoShow,
      summary.noShowEco,
      summary.noShowBiz,
      summary.traveledTotal,
      summary.listedTotal,
      `${summary.noShowRatePct}%`,
      summary.flightsAffectedCount,
      summary.totalFlightsCount,
    ],
    [],
    [isEn ? "# BREAKDOWN BY FLIGHT & DATE" : "# SYNTHÈSE PAR VOL & DATE"],
    isEn
      ? [
          "Date",
          "Flight",
          "Route",
          "Aircraft / Reg",
          "Capacity",
          "Traveled",
          "No-Show",
          "No-Show (Y/C)",
          "Listed",
          "No-Show %",
        ]
      : [
          "Date",
          "Vol",
          "Tronçon",
          "Appareil / Immat.",
          "Capacité",
          "Voyagés",
          "No-Show",
          "No-Show (Y/C)",
          "En liste",
          "Taux No-Show %",
        ],
    ...byFlight.map((f) => [
      f.dateKey,
      f.flightLabel,
      `${f.origin}->${f.destination}`,
      f.registration ? `${f.aircraftType}/${f.registration}` : f.aircraftType || "-",
      f.capacityTotal !== null ? f.capacityTotal : "-",
      f.traveledTotal,
      f.noShowTotal,
      `${f.noShowEco}Y / ${f.noShowBiz}C`,
      f.listedTotal,
      `${f.noShowRatePct}%`,
    ]),
    [],
    [isEn ? "# NO-SHOW PASSENGER LIST" : "# LISTE DES PASSAGERS NO-SHOW"],
    isEn
      ? [
          "Date",
          "Flight",
          "Route",
          "Seq",
          "Cabin",
          "Class",
          "Passenger",
          "Type",
          "INF",
          "Ticket No.",
          "Ticket Status",
          "Edit Codes",
        ]
      : [
          "Date",
          "Vol",
          "Tronçon",
          "Ordre",
          "Cabine",
          "Classe",
          "Passager",
          "Type",
          "INF",
          "N° Billet",
          "Statut Billet",
          "Edit Codes",
        ],
    ...passengers.map((p) => [
      p.dateKey,
      p.flightLabel,
      `${p.origin}->${p.destination}`,
      p.seqLabel,
      p.cabinClass,
      p.bookingClass,
      p.fullNameDisplay,
      p.genderOrType,
      p.hasInfant ? "INF" : "-",
      p.ticketNumber || "-",
      p.ticketStatus || "-",
      p.editCodes || "-",
    ]),
  ];

  downloadCSV(
    rows,
    `${isEn ? "ASKY_NoShow_Report" : "ASKY_Rapport_NoShow"}_${todayIso()}.csv`
  );
}

export function exportNoShowReportToExcel(
  summary: NoShowReportExportSummary,
  byFlight: NoShowFlightExportRow[],
  passengers: NoShowPassengerExportRow[],
  language: "fr" | "en" = "fr"
) {
  const isEn = language === "en";
  const wb = XLSX.utils.book_new();

  const summarySheetRows = byFlight.map((f) =>
    isEn
      ? {
          Date: f.dateKey,
          Flight: f.flightLabel,
          Origin: f.origin,
          Destination: f.destination,
          "Aircraft / Reg": f.registration
            ? `${f.aircraftType}/${f.registration}`
            : f.aircraftType || "-",
          Capacity: f.capacityTotal !== null ? f.capacityTotal : "-",
          "Traveled (Seated)": f.traveledTotal,
          "No-Show Total": f.noShowTotal,
          "No-Show Eco (Y)": f.noShowEco,
          "No-Show Biz (C)": f.noShowBiz,
          "Listed Total": f.listedTotal,
          "No-Show Rate (%)": f.noShowRatePct,
        }
      : {
          Date: f.dateKey,
          Vol: f.flightLabel,
          Origine: f.origin,
          Destination: f.destination,
          "Appareil / Immat.": f.registration
            ? `${f.aircraftType}/${f.registration}`
            : f.aircraftType || "-",
          Capacité: f.capacityTotal !== null ? f.capacityTotal : "-",
          "Voyagés (Avec siège)": f.traveledTotal,
          "Total No-Show": f.noShowTotal,
          "No-Show Éco (Y)": f.noShowEco,
          "No-Show Biz (C)": f.noShowBiz,
          "Total en liste": f.listedTotal,
          "Taux No-Show (%)": f.noShowRatePct,
        }
  );

  const paxSheetRows = passengers.map((p) =>
    isEn
      ? {
          Date: p.dateKey,
          Flight: p.flightLabel,
          Origin: p.origin,
          Destination: p.destination,
          Seq: p.seqLabel,
          Cabin: p.cabinClass,
          Class: p.bookingClass,
          Passenger: p.fullNameDisplay,
          "Gender / Type": p.genderOrType,
          Infant: p.hasInfant ? "INF" : "-",
          "Ticket No.": p.ticketNumber || "-",
          "Ticket Status": p.ticketStatus || "-",
          "Edit Codes": p.editCodes || "-",
        }
      : {
          Date: p.dateKey,
          Vol: p.flightLabel,
          Origine: p.origin,
          Destination: p.destination,
          Ordre: p.seqLabel,
          Cabine: p.cabinClass,
          Classe: p.bookingClass,
          Passager: p.fullNameDisplay,
          "Sexe / Type": p.genderOrType,
          Bébé: p.hasInfant ? "INF" : "-",
          "N° Billet": p.ticketNumber || "-",
          "Statut Billet": p.ticketStatus || "-",
          "Edit Codes": p.editCodes || "-",
        }
  );

  const overviewRows = [
    isEn
      ? {
          Scope: summary.scopeLabel,
          "Total No-Show": summary.totalNoShow,
          "Eco (Y)": summary.noShowEco,
          "Business (C)": summary.noShowBiz,
          "Traveled (Seated)": summary.traveledTotal,
          "Listed Total": summary.listedTotal,
          "No-Show Rate (%)": summary.noShowRatePct,
          "Affected Flights": `${summary.flightsAffectedCount}/${summary.totalFlightsCount}`,
        }
      : {
          Périmètre: summary.scopeLabel,
          "Total No-Show": summary.totalNoShow,
          "Éco (Y)": summary.noShowEco,
          "Business (C)": summary.noShowBiz,
          "Voyagés (Avec siège)": summary.traveledTotal,
          "Total en liste": summary.listedTotal,
          "Taux No-Show (%)": summary.noShowRatePct,
          "Vols touchés": `${summary.flightsAffectedCount}/${summary.totalFlightsCount}`,
        },
  ];

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(overviewRows),
    isEn ? "Summary" : "Résumé"
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      summarySheetRows.length > 0
        ? summarySheetRows
        : [{ Info: isEn ? "No No-Show flights" : "Aucun vol avec No-Show" }]
    ),
    isEn ? "No-Show by Flight" : "No-Show par Vol"
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      paxSheetRows.length > 0
        ? paxSheetRows
        : [{ Info: isEn ? "No No-Show passengers" : "Aucun passager No-Show" }]
    ),
    isEn ? "No-Show Passengers" : "Passagers No-Show"
  );

  XLSX.writeFile(
    wb,
    `${isEn ? "ASKY_NoShow_Report" : "ASKY_Rapport_NoShow"}_${todayIso()}.xlsx`
  );
}

export function exportNoShowReportToPDF(
  summary: NoShowReportExportSummary,
  byFlight: NoShowFlightExportRow[],
  passengers: NoShowPassengerExportRow[],
  language: "fr" | "en" = "fr"
) {
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  drawAskyPdfHeader(
    doc,
    isEn
      ? "No-Show Report — Unseated Manifest Passengers"
      : "Rapport No-Show — Passagers Sans Siège sur Liste",
    `${summary.scopeLabel} | ${summary.totalNoShow} No-Show (${summary.noShowRatePct}%)`,
    `${isEn ? "Generated" : "Généré le"}: ${fmtDateTime(new Date(), locale)}`
  );

  pdfAutoTable(doc, {
    startY: 42,
    head: [
      isEn
        ? [
            "Total No-Show",
            "Eco (Y) / Biz (C)",
            "Traveled (Seated)",
            "Total Listed",
            "No-Show Rate %",
            "Flights Affected",
          ]
        : [
            "Total No-Show",
            "Éco (Y) / Biz (C)",
            "Voyagés (Avec siège)",
            "Total en liste",
            "Taux No-Show %",
            "Vols touchés",
          ],
    ],
    body: [
      [
        fmtNum(summary.totalNoShow, locale),
        `${summary.noShowEco}Y / ${summary.noShowBiz}C`,
        fmtNum(summary.traveledTotal, locale),
        fmtNum(summary.listedTotal, locale),
        `${summary.noShowRatePct}%`,
        `${summary.flightsAffectedCount} / ${summary.totalFlightsCount}`,
      ],
    ],
    theme: "grid",
    headStyles: {
      fillColor: [190, 18, 60], // Rose 700
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 8.5,
    },
    styles: { fontSize: 9, halign: "center" },
  });

  let nextY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
      ?.finalY || 62) + 6;

  if (byFlight.length > 0) {
    pdfAutoTable(doc, {
      startY: nextY,
      head: [
        isEn
          ? [
              "Date",
              "Flight",
              "Sector",
              "Aircraft / Reg",
              "Cap.",
              "Traveled",
              "No-Show",
              "Y / C",
              "Listed",
              "Rate %",
            ]
          : [
              "Date",
              "Vol",
              "Tronçon",
              "Appareil / Immat.",
              "Cap.",
              "Voyagés",
              "No-Show",
              "Y / C",
              "En liste",
              "Taux %",
            ],
      ],
      body: byFlight.map((f) => [
        f.dateKey,
        f.flightLabel,
        `${f.origin} -> ${f.destination}`,
        f.registration ? `${f.aircraftType}/${f.registration}` : f.aircraftType || "-",
        f.capacityTotal !== null ? f.capacityTotal : "-",
        f.traveledTotal,
        f.noShowTotal,
        `${f.noShowEco}Y / ${f.noShowBiz}C`,
        f.listedTotal,
        `${f.noShowRatePct}%`,
      ]),
      theme: "striped",
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontStyle: "bold",
        fontSize: 8,
      },
      styles: { fontSize: 8, cellPadding: 1.8 },
    });

    nextY =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
        ?.finalY || nextY + 20) + 8;
  }

  if (passengers.length > 0) {
    pdfAutoTable(doc, {
      startY: nextY,
      head: [
        isEn
          ? [
              "Date",
              "Flight",
              "Sector",
              "Seq",
              "Cabin/Cls",
              "Passenger Name",
              "Type",
              "Ticket No.",
              "Status",
              "Codes",
            ]
          : [
              "Date",
              "Vol",
              "Tronçon",
              "Ordre",
              "Cab./Cls",
              "Nom & Prénom",
              "Type",
              "N° Billet",
              "Statut",
              "Codes",
            ],
      ],
      body: passengers.map((p) => [
        p.dateKey,
        p.flightLabel,
        `${p.origin} -> ${p.destination}`,
        p.seqLabel,
        `${p.cabinClass}/${p.bookingClass}`,
        p.fullNameDisplay,
        `${p.genderOrType}${p.hasInfant ? "+INF" : ""}`,
        p.ticketNumber || "-",
        p.ticketStatus || "-",
        p.editCodes || "-",
      ]),
      theme: "striped",
      headStyles: {
        fillColor: [225, 29, 72],
        textColor: [255, 255, 255],
        fontStyle: "bold",
        fontSize: 7.5,
      },
      styles: { fontSize: 7.5, cellPadding: 1.6 },
    });
  }

  addPdfPageFooters(
    doc,
    isEn ? "ASKY No-Show Report" : "ASKY - Rapport No-Show"
  );

  doc.save(
    `${isEn ? "ASKY_NoShow_Report" : "ASKY_Rapport_NoShow"}_${todayIso()}.pdf`
  );
}

export function exportScheduledFlightsToPdf(
  segments: FlightSegment[],
  scheduleDate: string,
  statusDetails: FlightStatusDetail[],
  options?: {
    totalSegmentsCount?: number;
    language?: "fr" | "en";
    filterSummary?: string;
  }
): void {
  const isEn = options?.language === "en";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  const totalText =
    options?.totalSegmentsCount !== undefined &&
    options.totalSegmentsCount !== segments.length
      ? `${segments.length} / ${options.totalSegmentsCount}`
      : `${segments.length}`;

  const subtitleParts = [
    isEn ? `${totalText} flight leg(s)` : `${totalText} tronçon(s)`,
    options?.filterSummary ? options.filterSummary : "",
  ].filter(Boolean);

  drawAskyPdfHeader(
    doc,
    isEn
      ? `FLIGHT SCHEDULE — ${scheduleDate}`
      : `PROGRAMME DES VOLS — ${scheduleDate}`,
    subtitleParts.join(" | "),
    `${isEn ? "Generated" : "Généré le"} ${fmtDateTime(
      new Date(),
      isEn ? "en-GB" : "fr-FR"
    )}`
  );

  const nonPdcRowIndices = new Set<number>();

  const rows = segments.map((seg, idx) => {
    const res = resolveFlightStatusDetail(
      seg.flightNumber,
      seg.date,
      seg.origin,
      statusDetails
    );
    const detail = res.detail;
    const depStatus = res.resolvedStatus;
    const normStatus = (depStatus || "").trim().toUpperCase();
    const isPdc = Boolean(detail && !detail.isManualOnly && normStatus === "PDC");
    const isNonPdc = Boolean(detail && !detail.isManualOnly && !isPdc);
    if (isNonPdc) nonPdcRowIndices.add(idx);

    const flightCode = /^KP/i.test(seg.flightNumber)
      ? seg.flightNumber.toUpperCase()
      : `KP${seg.flightNumber}`;

    const hasReg = Boolean((detail?.registration || "").trim());
    const aircraftText = detail
      ? `${detail.aircraftType || seg.gdAircraftType || "-"}${hasReg ? `/${detail.registration}` : ""}`
      : seg.gdAircraftType || "-";

    const capacityText = detail
      ? `C${detail.businessCapacity}/Y${detail.economyCapacity} (${detail.totalCapacity})`
      : seg.gdPaxBookedRaw
        ? `Pax ${seg.gdPaxBookedRaw}`
        : "-";

    const statusText =
      detail && !detail.isManualOnly
        ? depStatus || "NON-PDC"
        : detail?.isManualOnly
          ? isEn
            ? "Manual"
            : "Manuel"
          : seg.gdFlightStatus || "-";

    const schedText = `${seg.schedDepFormatted || "--:--"} / ${seg.schedArrFormatted || "--:--"}${seg.arrFromPtrg && seg.arrIsActualFromPtrg ? "*" : ""}`;

    return [
      flightCode,
      seg.origin,
      seg.destination,
      aircraftText,
      capacityText,
      statusText,
      schedText,
    ];
  });

  pdfAutoTable(doc, {
    startY: 40,
    head: [
      isEn
        ? [
            "Flight",
            "Origin",
            "Destination",
            "Aircraft / Reg.",
            "Capacity",
            "Status",
            "Sched.",
          ]
        : [
            "Vol",
            "Origine",
            "Destination",
            "Avion / Immat.",
            "Capacité",
            "Statut",
            "Estimé",
          ],
    ],
    body: rows,
    theme: "striped",
    margin: { left: 14, right: 14 },
    headStyles: {
      fillColor: [76, 40, 18],
      textColor: [247, 186, 66],
      fontStyle: "bold",
      fontSize: 8.5,
    },
    styles: {
      fontSize: 8,
      cellPadding: 2.2,
      textColor: [50, 27, 10],
    },
    alternateRowStyles: {
      fillColor: [250, 247, 242],
    },
    columnStyles: {
      0: { cellWidth: 28, fontStyle: "bold" },
      1: { cellWidth: 28, fontStyle: "bold" },
      2: { cellWidth: 32, fontStyle: "bold" },
      3: { cellWidth: 46 },
      4: { cellWidth: 42 },
      5: { cellWidth: 38 },
      6: { cellWidth: "auto" },
    },
    didParseCell: (data) => {
      if (data.section === "body" && nonPdcRowIndices.has(data.row.index)) {
        data.cell.styles.fillColor = [255, 241, 242];
        if (data.column.index === 5) {
          data.cell.styles.textColor = [190, 18, 60];
          data.cell.styles.fontStyle = "bold";
        }
      }
    },
  });

  addPdfPageFooters(
    doc,
    isEn
      ? `ASKY Flight Schedule — ${scheduleDate}`
      : `ASKY Programme des Vols — ${scheduleDate}`
  );

  const safeDate = (scheduleDate || todayIso()).replace(/[^A-Za-z0-9_-]/g, "_");
  doc.save(
    `${isEn ? "Flight_Schedule" : "Programme_Vols"}_${safeDate}.pdf`
  );
}

export function exportScheduledFlightsToExcel(
  segments: FlightSegment[],
  scheduleDate: string,
  statusDetails: FlightStatusDetail[],
  language: "fr" | "en" = "fr"
): void {
  const isEn = language === "en";
  const rows = segments.map((seg) => {
    const res = resolveFlightStatusDetail(
      seg.flightNumber,
      seg.date,
      seg.origin,
      statusDetails
    );
    const detail = res.detail;
    const depStatus = res.resolvedStatus;
    const flightCode = /^KP/i.test(seg.flightNumber)
      ? seg.flightNumber.toUpperCase()
      : `KP${seg.flightNumber}`;
    const hasReg = Boolean((detail?.registration || "").trim());
    const aircraftReg = detail
      ? `${detail.aircraftType || seg.gdAircraftType || ""}${hasReg ? `/${detail.registration}` : ""}`
      : seg.gdAircraftType || "";
    const capacity = detail
      ? `C${detail.businessCapacity}/Y${detail.economyCapacity} (${detail.totalCapacity})`
      : seg.gdPaxBookedRaw || "";
    const status =
      detail && !detail.isManualOnly
        ? depStatus || "NON-PDC"
        : detail?.isManualOnly
          ? isEn
            ? "Manual"
            : "Manuel"
          : seg.gdFlightStatus || "";
    const sched = `${seg.schedDepFormatted || "--:--"} / ${seg.schedArrFormatted || "--:--"}`;

    return isEn
      ? {
          "Flight": flightCode,
          "Origin": seg.origin,
          "Destination": seg.destination,
          "Aircraft / Reg.": aircraftReg,
          "Capacity": capacity,
          "Status": status,
          "Sched.": sched,
        }
      : {
          "Vol": flightCode,
          "Origine": seg.origin,
          "Destination": seg.destination,
          "Avion / Immat.": aircraftReg,
          "Capacité": capacity,
          "Statut": status,
          "Estimé": sched,
        };
  });

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet["!cols"] = [
    { wch: 12 },
    { wch: 10 },
    { wch: 13 },
    { wch: 18 },
    { wch: 18 },
    { wch: 14 },
    { wch: 18 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    worksheet,
    isEn ? "Schedule" : "Programme"
  );
  const safeDate = (scheduleDate || todayIso()).replace(/[^A-Za-z0-9_-]/g, "_");
  XLSX.writeFile(
    workbook,
    `${isEn ? "Flight_Schedule" : "Programme_Vols"}_${safeDate}.xlsx`
  );
}

/* -------------------------------------------------------------------------- */
/* 5. Manifest Overview Excel Export                                          */
/* -------------------------------------------------------------------------- */

export function exportManifestOverviewReportToExcel(
  dateGroups: ManifestOverviewDateGroupExport[],
  flights: ManifestFlight[],
  language: "fr" | "en" = "fr",
  priorLegPaxKeysMap?: Map<string, Set<string>>
): void {
  const isEn = language === "en";
  const wb = XLSX.utils.book_new();

  const summaryRows = dateGroups.map((g) => {
    const wbPct =
      g.transported.localPassengers > 0
        ? Number(
            (
              (g.transported.webCheckin / g.transported.localPassengers) *
              100
            ).toFixed(1)
          )
        : 0;
    return isEn
      ? {
          "Departure Date": g.date,
          "Flights Count": g.flights.length,
          "Transported Pax": g.transported.totalPassengers,
          "Web Check-in (WB)": g.transported.webCheckin,
          "WB %": `${wbPct}%`,
          "Eco (Y)": g.transported.economy,
          "Business (C)": g.transported.business,
          "Men (M)": g.transported.male,
          "Women (F)": g.transported.female,
          "Children (CHD)": g.transported.child,
          "Infants (INF)": g.transported.infant,
          "Baggage (pcs)": g.totalBags,
          "Weight (kg)": g.totalWeight,
          "Uncovered Deviations": g.totalUncovered,
        }
      : {
          "Date Départ": g.date,
          "Nb Vols": g.flights.length,
          "Pax Transportés": g.transported.totalPassengers,
          "Check-in Web (WB)": g.transported.webCheckin,
          "Taux WB (%)": `${wbPct}%`,
          "Éco (Y)": g.transported.economy,
          "Business (C)": g.transported.business,
          "Hommes (M)": g.transported.male,
          "Femmes (F)": g.transported.female,
          "Enfants (CHD)": g.transported.child,
          "Bébés (INF)": g.transported.infant,
          "Bagages (pcs)": g.totalBags,
          "Poids (kg)": g.totalWeight,
          "Écarts Sans EMD": g.totalUncovered,
        };
  });

  const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
  XLSX.utils.book_append_sheet(
    wb,
    wsSummary,
    isEn ? "Daily Summary" : "Synthèse Quotidienne"
  );

  const flightRows = flights.map((f) => {
    const noShowCount = f.passengers.filter(isPassengerNoShow).length;
    const noTicketCount = f.passengers.filter(isPassengerNoTicket).length;
    const wbCount = getFlightWebCheckinCount(f, priorLegPaxKeysMap?.get(f.id));
    return isEn
      ? {
          Date: normalizeDcsFlightDate(f.date),
          Flight: `${f.airline} ${f.flightNumber}`,
          Origin: f.origin,
          "Primary Dest.": f.primaryDestination,
          "Dep. Time": f.departureTimeFormatted,
          Aircraft: f.aircraftType,
          Config: f.configRaw || "-",
          "Traveled Pax": f.grandTotals.passengersCount,
          "Business (C)": f.businessTotals.passengersCount,
          "Eco (Y)": f.economyTotals.passengersCount,
          "Web Check-in (WB)": wbCount,
          NOSHOW: noShowCount,
          "NO TICKET": noTicketCount,
          "Men (M)": f.grandTotals.male,
          "Women (F)": f.grandTotals.female,
          "Children (CHD)": f.grandTotals.child,
          "Infants (INF)": f.grandTotals.infant,
          "Bags (pcs)": f.grandTotals.bagsCount,
          "Weight (kg)": f.grandTotals.totalWeight,
          "Uncovered Dev.": f.baggageUncoveredDeviationsCount,
          "Covered Dev.": f.baggageCoveredDeviationsCount,
          EMD: f.emdCount,
          "FF / FQTV": f.ffCount + f.fqtvCount,
        }
      : {
          Date: normalizeDcsFlightDate(f.date),
          Vol: `${f.airline} ${f.flightNumber}`,
          Origine: f.origin,
          "Dest. Principale": f.primaryDestination,
          "Heure Dép.": f.departureTimeFormatted,
          Appareil: f.aircraftType,
          Composition: f.configRaw || "-",
          "Pax Voyagés": f.grandTotals.passengersCount,
          "Business (C)": f.businessTotals.passengersCount,
          "Éco (Y)": f.economyTotals.passengersCount,
          "Check-in Web (WB)": wbCount,
          NOSHOW: noShowCount,
          "NO TICKET": noTicketCount,
          "Hommes (M)": f.grandTotals.male,
          "Femmes (F)": f.grandTotals.female,
          "Enfants (CHD)": f.grandTotals.child,
          "Bébés (INF)": f.grandTotals.infant,
          "Bagages (pcs)": f.grandTotals.bagsCount,
          "Poids (kg)": f.grandTotals.totalWeight,
          "Écarts Sans EMD": f.baggageUncoveredDeviationsCount,
          "Écarts Couverts": f.baggageCoveredDeviationsCount,
          EMD: f.emdCount,
          "FF / FQTV": f.ffCount + f.fqtvCount,
        };
  });

  const wsFlights = XLSX.utils.json_to_sheet(flightRows);
  XLSX.utils.book_append_sheet(
    wb,
    wsFlights,
    isEn ? "Flight Details" : "Détail des Vols"
  );

  XLSX.writeFile(
    wb,
    `${isEn ? "ASKY_Manifests_Overview" : "ASKY_Vue_Ensemble_Manifestes"}_${todayIso()}.xlsx`
  );
}

/* -------------------------------------------------------------------------- */
/* 6. By-Flight Filtered Report + Passenger List (PDF & Excel)                */
/* -------------------------------------------------------------------------- */

function getPaxEffectiveBags(p: ManifestPassenger): number {
  return Math.max(
    p.bags.length,
    p.bagsDeclaredCount || 0,
    p.bagsTotalDeclaredLine?.count || 0
  );
}

export function exportFlightDetailReportToPDF(params: {
  flight: ManifestFlight;
  passengers: ManifestPassenger[];
  flightStatusDetail?: FlightStatusDetail | null;
  priorLegPaxKeys?: Set<string>;
  activeFilterSummary?: string;
  language?: "fr" | "en";
}): void {
  const {
    flight,
    passengers,
    flightStatusDetail,
    priorLegPaxKeys,
    activeFilterSummary,
    language = "fr",
  } = params;
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  const normDate = normalizeDcsFlightDate(flight.date);
  const acInfo = `${flightStatusDetail?.aircraftType || flight.aircraftType}${flightStatusDetail?.registration ? `/${flightStatusDetail.registration}` : ""}`;
  drawAskyPdfHeader(
    doc,
    isEn
      ? `Flight Report & Passengers — ${flight.airline} ${flight.flightNumber} (${normDate})`
      : `Rapport Vol & Passagers — ${flight.airline} ${flight.flightNumber} (${normDate})`,
    `${isEn ? "Origin" : "Départ"}: ${flight.origin} | ${flight.departureTimeFormatted} | ${acInfo} | ${passengers.length}/${flight.passengers.length} pax${activeFilterSummary ? ` | ${activeFilterSummary}` : ""}`,
    `${isEn ? "Generated" : "Généré le"}: ${fmtDateTime(new Date(), locale)}`
  );

  // Filtered vs Flight KPIs
  const seated = passengers.filter(isPassengerWithSeat);
  const biz = seated.filter((p) => p.cabinClass === "C").length;
  const eco = seated.filter((p) => p.cabinClass === "Y").length;
  const bags = passengers.reduce((s, p) => s + getPaxEffectiveBags(p), 0);
  const weight = passengers.reduce((s, p) => s + (p.totalBagWeight || 0), 0);
  const uncovered = seated.filter((p) => p.baggageCompliance === "ECART_NON_COUVERT").length;
  const emdSet = new Set<string>();
  passengers.forEach((p) => p.emdNumbers.forEach((e) => emdSet.add(e)));
  const ffCount = passengers.filter((p) => Boolean(p.kpFrequentFlyer)).length;
  const fqtvCount = passengers.filter((p) => Boolean(p.partnerFrequentFlyer)).length;
  const noShowCount = passengers.filter(isPassengerNoShow).length;
  const noTicketCount = passengers.filter(isPassengerNoTicket).length;
  const paperTktCount = passengers.filter(isPassengerPaperTicket).length;
  const localSeated = seated.filter(
    (p) => getPassengerDepartureType(p, flight, priorLegPaxKeys) === "LOCAL"
  );
  const wbCount = localSeated.filter(isPassengerWebCheckin).length;
  const wbPct =
    localSeated.length > 0
      ? ((wbCount / localSeated.length) * 100).toFixed(1)
      : "0.0";

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(50, 27, 10);
  doc.text(
    sanitizePdfText(
      isEn
        ? "1. Flight Summary (Filtered Selection)"
        : "1. Rapport Général du Vol (Sélection affichée)"
    ),
    14,
    42
  );

  pdfAutoTable(doc, {
    startY: 45,
    head: [
      isEn
        ? [
            "Traveled Pax",
            "C / Y",
            "Baggage",
            "No-EMD Excess",
            "EMD",
            "Loyalty (FF/FQTV)",
            "NOSHOW",
            "NO ET",
            "TKT Paper",
            "WEB CHECK IN",
          ]
        : [
            "Pax Voyagés",
            "C / Y",
            "Bagages",
            "Écarts Sans EMD",
            "EMD",
            "Fidélité (FF/FQTV)",
            "NOSHOW",
            "NO ET",
            "TKT Papier",
            "WEB CHECK IN",
          ],
    ],
    body: [
      [
        seated.length,
        `C${biz}Y${eco}`,
        `${bags} / ${fmtNum(weight, locale)} kg`,
        uncovered,
        emdSet.size,
        `${ffCount + fqtvCount} (${ffCount}/${fqtvCount})`,
        noShowCount,
        noTicketCount,
        paperTktCount,
        `${wbCount} (${wbPct}%)`,
      ],
    ],
    theme: "grid",
    headStyles: {
      fillColor: [76, 40, 18],
      textColor: [247, 186, 66],
      fontStyle: "bold",
      fontSize: 7.5,
    },
    styles: { fontSize: 8, cellPadding: 2.2, halign: "center", fontStyle: "bold" },
  });

  const afterSummaryY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
      ?.finalY || 68;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(50, 27, 10);
  doc.text(
    sanitizePdfText(
      isEn
        ? `2. Passenger List (${passengers.length})`
        : `2. Liste des Passagers (${passengers.length})`
    ),
    14,
    afterSummaryY + 7
  );

  pdfAutoTable(doc, {
    startY: afterSummaryY + 10,
    head: [
      isEn
        ? [
            "#",
            "Passenger",
            "PNR",
            "Cab/Cls",
            "Seat",
            "Type",
            "Dest",
            "WB",
            "Bags / Wt",
            "Allow.",
            "Compliance",
            "EMD / FF",
            "Ticket",
          ]
        : [
            "#",
            "Passager",
            "PNR",
            "Cab/Cls",
            "Siège",
            "Provenance",
            "Dest",
            "WB",
            "Bag. / Poids",
            "Franch.",
            "Conformité",
            "EMD / FF",
            "Billet",
          ],
    ],
    body: passengers.map((p, idx) => {
      const depType = getPassengerDepartureType(p, flight, priorLegPaxKeys);
      const depLabel =
        depType === "TRANSIT"
          ? "Transit"
          : depType === "CONNECTION"
          ? isEn
            ? "Transfer"
            : "Corresp."
          : "Local";
      const complianceLabel =
        p.baggageCompliance === "ECART_NON_COUVERT"
          ? isEn
            ? "No EMD"
            : "Sans EMD"
          : p.baggageCompliance === "COUVERT_EMD"
          ? isEn
            ? "EMD Cov."
            : "Couvert"
          : "OK";
      const ticketText = isPassengerNoTicket(p)
        ? "NO ET"
        : isPassengerPaperTicket(p)
        ? `TKT ${p.ticket?.paperTicketNumber || p.ticket?.ticketNumber || ""}`.trim()
        : p.ticket?.ticketNumber || "-";
      const emdFf = [
        p.emdNumbers.join(","),
        p.kpFrequentFlyer?.number || p.partnerFrequentFlyer?.number || "",
      ]
        .filter(Boolean)
        .join(" | ");
      const clsAudit =
        p.classDiscrepancy ??
        evaluateClassDiscrepancy(p.bookingClass, p.ticket?.bookingClass);
      const cabClsText = clsAudit
        ? `${p.cabinClass}/${p.bookingClass} (${clsAudit})`
        : `${p.cabinClass}/${p.bookingClass}`;
      return [
        String(p.classSeq || idx + 1).padStart(3, "0"),
        p.fullNameDisplay,
        p.pnr || "-",
        cabClsText,
        p.seat || (isPassengerNoShow(p) ? "NOSHOW" : "-"),
        depLabel,
        p.destination,
        isPassengerWebCheckin(p) ? "WB" : "-",
        `${getPaxEffectiveBags(p)} / ${p.totalBagWeight}kg`,
        `${p.allowedTotalWeight}kg`,
        complianceLabel,
        emdFf || "-",
        ticketText,
      ];
    }),
    theme: "striped",
    headStyles: {
      fillColor: [50, 27, 10],
      textColor: [247, 186, 66],
      fontStyle: "bold",
      fontSize: 7,
    },
    styles: { fontSize: 6.6, cellPadding: 1.4 },
    didParseCell: (data) => {
      if (
        data.section === "body" &&
        data.column.index === 10 &&
        (data.cell.text[0] === "Sans EMD" || data.cell.text[0] === "No EMD")
      ) {
        data.cell.styles.textColor = [190, 18, 60];
        data.cell.styles.fontStyle = "bold";
      }
      if (
        data.section === "body" &&
        data.column.index === 12 &&
        /^TKT\b/i.test(data.cell.text[0] || "")
      ) {
        data.cell.styles.textColor = [220, 38, 38];
        data.cell.styles.fontStyle = "bold";
      }
    },
  });

  addPdfPageFooters(
    doc,
    `${flight.airline} ${flight.flightNumber} · ${normDate} · ${flight.origin}`
  );

  doc.save(
    `${isEn ? "ASKY_Flight" : "ASKY_Vol"}_${flight.airline}${flight.flightNumber}_${flight.origin}_${normDate}.pdf`
  );
}

export function exportFlightDetailReportToExcel(params: {
  flight: ManifestFlight;
  passengers: ManifestPassenger[];
  flightStatusDetail?: FlightStatusDetail | null;
  priorLegPaxKeys?: Set<string>;
  activeFilterSummary?: string;
  language?: "fr" | "en";
}): void {
  const {
    flight,
    passengers,
    flightStatusDetail,
    priorLegPaxKeys,
    activeFilterSummary,
    language = "fr",
  } = params;
  const isEn = language === "en";
  const normDate = normalizeDcsFlightDate(flight.date);
  const wb = XLSX.utils.book_new();

  const seated = passengers.filter(isPassengerWithSeat);
  const biz = seated.filter((p) => p.cabinClass === "C").length;
  const eco = seated.filter((p) => p.cabinClass === "Y").length;
  const bags = passengers.reduce((s, p) => s + getPaxEffectiveBags(p), 0);
  const weight = passengers.reduce((s, p) => s + (p.totalBagWeight || 0), 0);
  const uncovered = seated.filter((p) => p.baggageCompliance === "ECART_NON_COUVERT").length;
  const emdSet = new Set<string>();
  passengers.forEach((p) => p.emdNumbers.forEach((e) => emdSet.add(e)));
  const ffCount = passengers.filter((p) => Boolean(p.kpFrequentFlyer)).length;
  const fqtvCount = passengers.filter((p) => Boolean(p.partnerFrequentFlyer)).length;
  const noShowCount = passengers.filter(isPassengerNoShow).length;
  const noTicketCount = passengers.filter(isPassengerNoTicket).length;
  const paperTktCount = passengers.filter(isPassengerPaperTicket).length;
  const localSeated = seated.filter(
    (p) => getPassengerDepartureType(p, flight, priorLegPaxKeys) === "LOCAL"
  );
  const wbCount = localSeated.filter(isPassengerWebCheckin).length;
  const wbPct =
    localSeated.length > 0
      ? ((wbCount / localSeated.length) * 100).toFixed(1)
      : "0.0";

  const summaryRow = isEn
    ? {
        Flight: `${flight.airline} ${flight.flightNumber}`,
        Date: normDate,
        Origin: flight.origin,
        Aircraft: `${flightStatusDetail?.aircraftType || flight.aircraftType}${flightStatusDetail?.registration ? `/${flightStatusDetail.registration}` : ""}`,
        Filters: activeFilterSummary || "All passengers",
        "Listed Pax": passengers.length,
        "Traveled Pax": seated.length,
        "C / Y": `C${biz}Y${eco}`,
        "Baggage (pcs)": bags,
        "Weight (kg)": weight,
        "No-EMD Excess": uncovered,
        EMD: emdSet.size,
        "FF / FQTV": `${ffCount}/${fqtvCount}`,
        NOSHOW: noShowCount,
        "NO TICKET": noTicketCount,
        "TKT Paper": paperTktCount,
        "WEB CHECK IN": `${wbCount} (${wbPct}%)`,
      }
    : {
        Vol: `${flight.airline} ${flight.flightNumber}`,
        Date: normDate,
        Origine: flight.origin,
        Appareil: `${flightStatusDetail?.aircraftType || flight.aircraftType}${flightStatusDetail?.registration ? `/${flightStatusDetail.registration}` : ""}`,
        Filtres: activeFilterSummary || "Tous les passagers",
        "Pax Affichés": passengers.length,
        "Pax Voyagés": seated.length,
        "C / Y": `C${biz}Y${eco}`,
        "Bagages (pcs)": bags,
        "Poids (kg)": weight,
        "Écarts Sans EMD": uncovered,
        EMD: emdSet.size,
        "FF / FQTV": `${ffCount}/${fqtvCount}`,
        NOSHOW: noShowCount,
        "NO TICKET": noTicketCount,
        "TKT Papier": paperTktCount,
        "WEB CHECK IN": `${wbCount} (${wbPct}%)`,
      };

  const wsSummary = XLSX.utils.json_to_sheet([summaryRow]);
  XLSX.utils.book_append_sheet(
    wb,
    wsSummary,
    isEn ? "Flight Report" : "Rapport Vol"
  );

  const paxRows = passengers.map((p, idx) => {
    const depType = getPassengerDepartureType(p, flight, priorLegPaxKeys);
    const depLabel =
      depType === "TRANSIT"
        ? "Transit"
        : depType === "CONNECTION"
        ? isEn
          ? "Transfer"
          : "Correspondance"
        : "Local";
    const clsAudit =
      p.classDiscrepancy ??
      evaluateClassDiscrepancy(p.bookingClass, p.ticket?.bookingClass);
    return isEn
      ? {
          Seq: String(p.classSeq || idx + 1).padStart(3, "0"),
          "Last Name": p.lastName,
          "First Name": p.firstName,
          PNR: p.pnr || "-",
          Cabin: p.cabinClass,
          Class: p.bookingClass,
          "Ticket Class": p.ticket?.bookingClass || "",
          "Class Audit": clsAudit || "",
          Seat: p.seat || "NOSHOW",
          "Origin Type": depLabel,
          Dest: p.destination,
          "Web Check-in": isPassengerWebCheckin(p) ? "YES" : "NO",
          "Bags (pcs)": getPaxEffectiveBags(p),
          "Weight (kg)": p.totalBagWeight,
          "Allowance (kg)": p.allowedTotalWeight,
          Compliance: p.baggageCompliance,
          EMD: p.emdNumbers.join(", "),
          "FF / FQTV": p.kpFrequentFlyer?.number || p.partnerFrequentFlyer?.number || "",
          Ticket: isPassengerNoTicket(p)
            ? "NO ET"
            : p.ticket?.paperTicketNumber || p.ticket?.ticketNumber || "",
          "Ticket Type": isPassengerNoTicket(p)
            ? "NO ET"
            : isPassengerPaperTicket(p)
            ? "TKT (Paper)"
            : "ET",
          "Edit Codes": p.editCodes.join(" "),
          "CM Comments": (p.cmRemarks || []).join(" | "),
        }
      : {
          Ordre: String(p.classSeq || idx + 1).padStart(3, "0"),
          Nom: p.lastName,
          Prénom: p.firstName,
          PNR: p.pnr || "-",
          Cabine: p.cabinClass,
          Classe: p.bookingClass,
          "Classe Billet": p.ticket?.bookingClass || "",
          "Audit Classe": clsAudit || "",
          Siège: p.seat || "NOSHOW",
          Provenance: depLabel,
          Dest: p.destination,
          "Check-in Web": isPassengerWebCheckin(p) ? "OUI" : "NON",
          "Bagages (pcs)": getPaxEffectiveBags(p),
          "Poids (kg)": p.totalBagWeight,
          "Franchise (kg)": p.allowedTotalWeight,
          Conformité: p.baggageCompliance,
          EMD: p.emdNumbers.join(", "),
          "FF / FQTV": p.kpFrequentFlyer?.number || p.partnerFrequentFlyer?.number || "",
          Billet: isPassengerNoTicket(p)
            ? "NO ET"
            : p.ticket?.paperTicketNumber || p.ticket?.ticketNumber || "",
          "Type Billet": isPassengerNoTicket(p)
            ? "NO ET"
            : isPassengerPaperTicket(p)
            ? "TKT (Papier)"
            : "ET",
          "Edit Codes": p.editCodes.join(" "),
          "Commentaires CM": (p.cmRemarks || []).join(" | "),
        };
  });

  const wsPax = XLSX.utils.json_to_sheet(paxRows);
  XLSX.utils.book_append_sheet(
    wb,
    wsPax,
    isEn ? "Passengers" : "Passagers"
  );

  XLSX.writeFile(
    wb,
    `${isEn ? "ASKY_Flight" : "ASKY_Vol"}_${flight.airline}${flight.flightNumber}_${flight.origin}_${normDate}.xlsx`
  );
}

/* -------------------------------------------------------------------------- */
/* 7. Passengers Tab: Filtered PDF Report + Global Daily Station PDF Report   */
/* -------------------------------------------------------------------------- */

export interface FilteredPassengerPdfEntry {
  flight: ManifestFlight;
  passenger: ManifestPassenger;
  normDate: string;
  sectorLabel?: string;
  depType?: PassengerDepartureType;
  transitStops?: string[];
}

export function exportFilteredPassengersReportToPDF(params: {
  entries: FilteredPassengerPdfEntry[];
  flightsCount: number;
  scopeLabel: string;
  activeFilterSummary?: string;
  priorLegPaxKeysMap: Map<string, Set<string>>;
  language?: "fr" | "en";
}): void {
  const {
    entries,
    flightsCount,
    scopeLabel,
    activeFilterSummary,
    priorLegPaxKeysMap,
    language = "fr",
  } = params;
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  drawAskyPdfHeader(
    doc,
    isEn
      ? "Passengers Report (Filtered Selection)"
      : "Rapport Passagers (Sélection Filtrée)",
    `${scopeLabel}${activeFilterSummary ? ` | ${activeFilterSummary}` : ""}`,
    `${isEn ? "Generated" : "Généré le"}: ${fmtDateTime(new Date(), locale)}`
  );

  let business = 0;
  let economy = 0;
  let male = 0;
  let female = 0;
  let child = 0;
  let infant = 0;
  let bags = 0;
  let weight = 0;
  let wb = 0;
  let localSeated = 0;
  let noEt = 0;
  let tkt = 0;
  let noShow = 0;
  const emdSet = new Set<string>();

  for (const entry of entries) {
    const { flight, passenger: p } = entry;
    if (p.cabinClass === "C") business++;
    else economy++;
    if (!p.isChild && p.gender === "M") male++;
    else if (!p.isChild && p.gender === "F") female++;
    else if (p.isChild) child++;
    if (p.hasInfant) infant++;
    const depType =
      entry.depType ??
      getPassengerDepartureType(p, flight, priorLegPaxKeysMap.get(flight.id));
    if (isPassengerWithSeat(p) && depType === "LOCAL") {
      localSeated++;
      if (isPassengerWebCheckin(p)) wb++;
    }
    if (isPassengerNoTicket(p)) noEt++;
    if (isPassengerPaperTicket(p)) tkt++;
    if (isPassengerNoShow(p)) noShow++;
    p.emdNumbers.forEach((e) => emdSet.add(e));
    bags += getPaxEffectiveBags(p);
    weight += p.totalBagWeight || 0;
  }
  const wbPct = localSeated > 0 ? ((wb / localSeated) * 100).toFixed(1) : "0.0";

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(50, 27, 10);
  doc.text(
    sanitizePdfText(isEn ? "1. General Summary" : "1. Rapport Général"),
    14,
    42
  );

  pdfAutoTable(doc, {
    startY: 45,
    head: [
      isEn
        ? [
            "Pax",
            "Sectors",
            "C / Y",
            "M / F / CHD / INF",
            "WB (%)",
            "Bags / Wt",
            "NO ET",
            "TKT",
            "NOSHOW",
            "EMD",
          ]
        : [
            "Passagers",
            "Tronçons",
            "C / Y",
            "H / F / CHD / INF",
            "WB (%)",
            "Bag. / Poids",
            "NO ET",
            "TKT",
            "NOSHOW",
            "EMD",
          ],
    ],
    body: [
      [
        entries.length,
        flightsCount,
        `${business} / ${economy}`,
        `${male} / ${female} / ${child} / ${infant}`,
        `${wb} (${wbPct}%)`,
        `${bags} / ${fmtNum(weight, locale)} kg`,
        noEt,
        tkt,
        noShow,
        emdSet.size,
      ],
    ],
    theme: "grid",
    headStyles: {
      fillColor: [76, 40, 18],
      textColor: [247, 186, 66],
      fontStyle: "bold",
      fontSize: 7.5,
    },
    styles: { fontSize: 8, cellPadding: 2.2, halign: "center", fontStyle: "bold" },
  });

  const afterSummaryY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
      ?.finalY || 68;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(50, 27, 10);
  doc.text(
    sanitizePdfText(
      isEn
        ? `2. Filtered Passengers List (${entries.length})`
        : `2. Liste des Passagers Filtrés (${entries.length})`
    ),
    14,
    afterSummaryY + 7
  );

  pdfAutoTable(doc, {
    startY: afterSummaryY + 10,
    head: [
      isEn
        ? [
            "Date",
            "Flight",
            "Route",
            "Type",
            "Cab",
            "Passenger",
            "PNR",
            "Seat",
            "WB",
            "Bags/Wt",
            "Status",
            "EMD / FF",
            "Ticket",
          ]
        : [
            "Date",
            "Vol",
            "Trajet",
            "Prov.",
            "Cab",
            "Passager",
            "PNR",
            "Siège",
            "WB",
            "Bag/Poids",
            "Statut",
            "EMD / FF",
            "Billet",
          ],
    ],
    body: entries.map(({ flight, passenger: p, normDate, sectorLabel, depType: precomputedDepType, transitStops }) => {
      const depType =
        precomputedDepType ??
        getPassengerDepartureType(
          p,
          flight,
          priorLegPaxKeysMap.get(flight.id)
        );
      const baseDepLabel =
        depType === "TRANSIT"
          ? "Transit"
          : depType === "CONNECTION"
          ? isEn
            ? "Transf."
            : "Corresp."
          : "Local";
      const depLabel =
        transitStops && transitStops.length > 0 && depType !== "TRANSIT"
          ? `${baseDepLabel} + Tr(${transitStops.join("/")})`
          : baseDepLabel;
      const complianceLabel =
        p.baggageCompliance === "ECART_NON_COUVERT"
          ? isEn
            ? "No EMD"
            : "Sans EMD"
          : p.baggageCompliance === "COUVERT_EMD"
          ? isEn
            ? "EMD"
            : "Couvert"
          : "OK";
      const ticketText = isPassengerNoTicket(p)
        ? "NO ET"
        : isPassengerPaperTicket(p)
        ? `TKT ${p.ticket?.paperTicketNumber || p.ticket?.ticketNumber || ""}`.trim()
        : p.ticket?.ticketNumber || "-";
      const emdFf = [
        p.emdNumbers.join(","),
        p.kpFrequentFlyer?.number || p.partnerFrequentFlyer?.number || "",
      ]
        .filter(Boolean)
        .join(" | ");
      const clsAudit =
        p.classDiscrepancy ??
        evaluateClassDiscrepancy(p.bookingClass, p.ticket?.bookingClass);
      const cabClsText = clsAudit
        ? `${p.cabinClass}/${p.bookingClass} (${clsAudit})`
        : `${p.cabinClass}/${p.bookingClass}`;
      return [
        normDate,
        `${flight.airline}${flight.flightNumber}`,
        sectorLabel || `${flight.origin}->${p.destination}`,
        depLabel,
        cabClsText,
        p.fullNameDisplay,
        p.pnr || "-",
        p.seat || (isPassengerNoShow(p) ? "NOSHOW" : "-"),
        isPassengerWebCheckin(p) ? "WB" : "-",
        `${getPaxEffectiveBags(p)}/${p.totalBagWeight}kg`,
        complianceLabel,
        emdFf || "-",
        ticketText,
      ];
    }),
    theme: "striped",
    headStyles: {
      fillColor: [50, 27, 10],
      textColor: [247, 186, 66],
      fontStyle: "bold",
      fontSize: 7,
    },
    styles: { fontSize: 6.5, cellPadding: 1.35 },
    didParseCell: (data) => {
      if (
        data.section === "body" &&
        data.column.index === 10 &&
        (data.cell.text[0] === "Sans EMD" || data.cell.text[0] === "No EMD")
      ) {
        data.cell.styles.textColor = [190, 18, 60];
        data.cell.styles.fontStyle = "bold";
      }
      if (
        data.section === "body" &&
        data.column.index === 12 &&
        /^TKT\b/i.test(data.cell.text[0] || "")
      ) {
        data.cell.styles.textColor = [220, 38, 38];
        data.cell.styles.fontStyle = "bold";
      }
    },
  });

  addPdfPageFooters(
    doc,
    isEn
      ? `ASKY Filtered Passengers Report (${entries.length})`
      : `ASKY Rapport Passagers Filtrés (${entries.length})`
  );

  doc.save(
    `${isEn ? "ASKY_Passengers_Report" : "ASKY_Rapport_Passagers"}_${todayIso()}.pdf`
  );
}

export function exportGlobalStationDailyReportToPDF(params: {
  flights: ManifestFlight[];
  priorLegPaxKeysMap: Map<string, Set<string>>;
  language?: "fr" | "en";
}): void {
  const { flights, priorLegPaxKeysMap, language = "fr" } = params;
  if (flights.length === 0) return;

  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  // Group all flights by departure date (newest first), independent of any filters
  const dateMap = new Map<
    string,
    { date: string; sortOrder: number; flights: ManifestFlight[] }
  >();
  for (const f of flights) {
    const normDate = normalizeDcsFlightDate(f.date);
    const sortOrder = getDcsFlightDateSortOrder(normDate, f.extractedYear);
    const entry = dateMap.get(normDate) || {
      date: normDate,
      sortOrder,
      flights: [],
    };
    entry.flights.push(f);
    dateMap.set(normDate, entry);
  }
  const dateGroups = Array.from(dateMap.values()).sort(
    (a, b) => b.sortOrder - a.sortOrder
  );

  drawAskyPdfHeader(
    doc,
    isEn
      ? "Global Daily Operations Report by Station"
      : "Rapport Global Journalier par Station",
    isEn
      ? `All flights (${flights.length}) across ${dateGroups.length} day(s) — Unfiltered global scope (WB +1 bag / +5 kg allowance applied)`
      : `Tous les vols (${flights.length}) sur ${dateGroups.length} journée(s) — Périmètre global sans filtre (Franchise WB +1 sac / +5 kg appliquée)`,
    `${isEn ? "Generated" : "Généré le"}: ${fmtDateTime(new Date(), locale)}`
  );

  const buildStationRows = (targetFlights: ManifestFlight[]) => {
    const byStation = new Map<string, ManifestFlight[]>();
    for (const f of targetFlights) {
      const st = (f.origin || "N/A").toUpperCase();
      const arr = byStation.get(st) || [];
      arr.push(f);
      byStation.set(st, arr);
    }

    const stationEntries = Array.from(byStation.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    );

    const rows: (string | number)[][] = [];
    let totFlights = 0;
    let totPax = 0;
    const totEmdSet = new Set<string>();
    let totNoEmdExcess = 0;
    let totNoEt = 0;
    let totTkt = 0;
    let totNoShow = 0;
    let totLocal = 0;
    let totTransit = 0;
    let totTransfer = 0;
    let totFt = 0;
    let totWb = 0;

    for (const [station, stFlights] of stationEntries) {
      const transported = computeTransportedPassengerReport(
        stFlights,
        priorLegPaxKeysMap
      );
      const stationEmds = new Set<string>();
      let noEmdExcess = 0;
      let noEt = 0;
      let tkt = 0;
      let noShow = 0;
      let local = 0;
      let transit = 0;
      let transfer = 0;
      let ft = 0;
      let wb = 0;

      for (const f of stFlights) {
        const priorKeys = priorLegPaxKeysMap.get(f.id);
        for (const p of f.passengers) {
          if (isPassengerNoTicket(p)) noEt++;
          if (isPassengerPaperTicket(p)) tkt++;
          if (isPassengerNoShow(p)) {
            noShow++;
            continue;
          }
          // Seated / transported passenger metrics
          p.emdNumbers.forEach((e) => {
            stationEmds.add(e);
            totEmdSet.add(e);
          });
          if (p.baggageCompliance === "ECART_NON_COUVERT") noEmdExcess++;
          if (p.kpFrequentFlyer || p.partnerFrequentFlyer) ft++;

          const depType = getPassengerDepartureType(p, f, priorKeys);
          if (depType === "LOCAL") {
            local++;
            if (isPassengerWebCheckin(p)) wb++;
          } else if (depType === "TRANSIT") transit++;
          else transfer++;
        }
      }

      const paxCount = transported.totalPassengers;
      const wbPct = local > 0 ? ((wb / local) * 100).toFixed(1) : "0.0";

      rows.push([
        station,
        stFlights.length,
        paxCount,
        stationEmds.size,
        noEmdExcess,
        noEt,
        tkt,
        noShow,
        local,
        transit,
        transfer,
        ft,
        `${wb} (${wbPct}%)`,
      ]);

      totFlights += stFlights.length;
      totPax += paxCount;
      totNoEmdExcess += noEmdExcess;
      totNoEt += noEt;
      totTkt += tkt;
      totNoShow += noShow;
      totLocal += local;
      totTransit += transit;
      totTransfer += transfer;
      totFt += ft;
      totWb += wb;
    }

    const dayTransported = computeTransportedPassengerReport(
      targetFlights,
      priorLegPaxKeysMap
    );
    const dedupPax = dayTransported.totalPassengers;
    const totWbPct =
      totLocal > 0 ? ((totWb / totLocal) * 100).toFixed(1) : "0.0";

    const footRow: (string | number)[] = [
      "TOTAL",
      totFlights,
      dedupPax !== totPax ? `${dedupPax} (${totPax})` : totPax,
      totEmdSet.size,
      totNoEmdExcess,
      totNoEt,
      totTkt,
      totNoShow,
      totLocal,
      totTransit,
      totTransfer,
      totFt,
      `${totWb} (${totWbPct}%)`,
    ];

    return { rows, footRow };
  };

  let cursorY = 42;
  dateGroups.forEach((group, idx) => {
    if (idx > 0) {
      const pageHeight = doc.internal.pageSize.getHeight();
      if (cursorY > pageHeight - 48) {
        doc.addPage();
        cursorY = 18;
      }
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(50, 27, 10);
    doc.text(
      sanitizePdfText(
        isEn
          ? `Date: ${group.date} — ${group.flights.length} flight(s)`
          : `Journée : ${group.date} — ${group.flights.length} vol(s)`
      ),
      14,
      cursorY
    );

    const { rows, footRow } = buildStationRows(group.flights);
    pdfAutoTable(doc, {
      startY: cursorY + 3,
      head: [
        isEn
          ? [
              "Station",
              "Flights",
              "Pax Transp.",
              "EMDs",
              "No-EMD Exc.",
              "NO ET",
              "TKT",
              "NOSHOW",
              "Local",
              "Transit",
              "Transfer",
              "FT",
              "Web Check-in",
            ]
          : [
              "Station",
              "Vols",
              "Pax Transp.",
              "EMD Émis",
              "Franch. s/EMD",
              "NO ET",
              "TKT",
              "NOSHOW",
              "Locaux",
              "Transit",
              "Transfert",
              "FT",
              "Web Check-in",
            ],
      ],
      body: rows,
      foot: [footRow],
      theme: "grid",
      headStyles: {
        fillColor: [76, 40, 18],
        textColor: [247, 186, 66],
        fontStyle: "bold",
        fontSize: 7.2,
        halign: "center",
      },
      footStyles: {
        fillColor: [50, 27, 10],
        textColor: [247, 186, 66],
        fontStyle: "bold",
        fontSize: 7.5,
        halign: "center",
      },
      styles: { fontSize: 7.5, cellPadding: 2, halign: "center" },
      columnStyles: {
        0: { halign: "left", fontStyle: "bold" },
        12: { halign: "right" },
      },
      didParseCell: (data) => {
        if (
          data.section === "body" &&
          data.column.index === 4 &&
          Number(data.cell.raw) > 0
        ) {
          data.cell.styles.textColor = [190, 18, 60];
          data.cell.styles.fontStyle = "bold";
        }
      },
    });

    const finalY =
      (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable
        ?.finalY || cursorY + 30;
    cursorY = finalY + 10;
  });

  addPdfPageFooters(
    doc,
    isEn
      ? `ASKY Global Station Report — ${flights.length} flight(s)`
      : `ASKY Rapport Global par Station — ${flights.length} vol(s)`
  );

  doc.save(
    `${isEn ? "ASKY_Global_Station_Report" : "ASKY_Rapport_Global_Stations"}_${todayIso()}.pdf`
  );
}

/* -------------------------------------------------------------------------- */
/* 6. Analytics Tables Exports (Global Excel, BI Matrices, Web Check-in, Bag) */
/* -------------------------------------------------------------------------- */

export function exportFlightAnalyticsReportToExcel(
  summary: AnalyticsKpiExportSummary,
  flightRows: AnalyticsFlightExportRow[],
  language: "fr" | "en" = "fr"
) {
  const isEn = language === "en";
  const wb = XLSX.utils.book_new();

  const summaryRows = [
    isEn
      ? {
          Scope: summary.scopeLabel,
          "Tracked Days": summary.totalDays,
          Segments: summary.totalSegments,
          "Traveled Pax": summary.traveledTotal,
          "Eco (Y)": summary.traveledEco,
          "Business (C)": summary.traveledBiz,
          "Web Check-in (WB)": summary.webCheckinTotal ?? 0,
          "WB Rate (%)": summary.webCheckinRatePct ?? 0,
          "Offered Seats": summary.offeredTotalCapacity,
          "Global LF (%)": summary.globalLoadFactorPct ?? "-",
          "No-Show": summary.noShowTotal,
          "No-Show Rate (%)": summary.noShowRatePct,
          "Total Bags": summary.totalBags,
          "Total Weight (kg)": summary.totalWeight,
          "Avg kg/Pax": summary.avgWeightPerPax,
          "Uncovered Dev.": summary.uncoveredDeviations,
          EMD: summary.emdCount,
        }
      : {
          Périmètre: summary.scopeLabel,
          "Jours Analysés": summary.totalDays,
          Tronçons: summary.totalSegments,
          "Pax Transportés": summary.traveledTotal,
          "Éco (Y)": summary.traveledEco,
          "Business (C)": summary.traveledBiz,
          "Check-in Web (WB)": summary.webCheckinTotal ?? 0,
          "Taux WB (%)": summary.webCheckinRatePct ?? 0,
          "Sièges Offerts": summary.offeredTotalCapacity,
          "LF Global (%)": summary.globalLoadFactorPct ?? "-",
          "No-Show": summary.noShowTotal,
          "Taux No-Show (%)": summary.noShowRatePct,
          "Bagages (pcs)": summary.totalBags,
          "Poids Total (kg)": summary.totalWeight,
          "Moy. kg/Pax": summary.avgWeightPerPax,
          "Écarts Sans EMD": summary.uncoveredDeviations,
          EMD: summary.emdCount,
        },
  ];

  const flightSheet = flightRows.map((r) =>
    isEn
      ? {
          Flight: r.flightLabel,
          Origins: r.origins,
          Destinations: r.destinations,
          "Tail Nbr": r.tailNbr || "-",
          "Aircraft Type": r.equipmentType || "-",
          "Seat Capacity": r.seatCapacity ?? "-",
          Segments: r.segmentsCount,
          "Traveled Pax": r.traveledTotal,
          "Web Check-in (WB)": r.webCheckinCount ?? 0,
          "WB (%)": r.webCheckinRatePct ?? 0,
          "Eco (Y)": r.traveledEco,
          "Biz (C)": r.traveledBiz,
          "Avg Pax": r.avgTraveled,
          "Global LF (%)": r.loadFactorPct ?? "-",
          "Eco LF (%)": r.ecoLfPct ?? "-",
          "Biz LF (%)": r.bizLfPct ?? "-",
          "No-Show": r.noShowTotal,
          "No-Show (%)": r.noShowRatePct,
          "Weight (kg)": r.totalWeight,
          "Avg kg/Pax": r.avgWeightPerPax,
          "Uncovered Dev.": r.uncoveredDeviations,
          EMD: r.emdCount,
        }
      : {
          Vol: r.flightLabel,
          Origines: r.origins,
          Destinations: r.destinations,
          Immatriculation: r.tailNbr || "-",
          "Type Appareil": r.equipmentType || "-",
          Capacité: r.seatCapacity ?? "-",
          Vols: r.segmentsCount,
          "Pax Transportés": r.traveledTotal,
          "Check-in Web (WB)": r.webCheckinCount ?? 0,
          "Taux WB (%)": r.webCheckinRatePct ?? 0,
          "Éco (Y)": r.traveledEco,
          "Biz (C)": r.traveledBiz,
          "Moy. Pax": r.avgTraveled,
          "LF Global (%)": r.loadFactorPct ?? "-",
          "LF Éco (%)": r.ecoLfPct ?? "-",
          "LF Biz (%)": r.bizLfPct ?? "-",
          "No-Show": r.noShowTotal,
          "Taux No-Show (%)": r.noShowRatePct,
          "Poids (kg)": r.totalWeight,
          "Moy. kg/Pax": r.avgWeightPerPax,
          "Écarts Sans EMD": r.uncoveredDeviations,
          EMD: r.emdCount,
        }
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(summaryRows),
    isEn ? "KPI Summary" : "Résumé KPIs"
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(flightSheet.length > 0 ? flightSheet : [{ Info: "-" }]),
    isEn ? "By Flight" : "Par Vol"
  );
  XLSX.writeFile(
    wb,
    `${isEn ? "ASKY_Aviation_Analytics_Report" : "ASKY_Rapport_Statistique_Analyse"}_${todayIso()}.xlsx`
  );
}

export interface BiMatrixFlightExportRow {
  flightNumber: string;
  origins: string[];
  destinations: string[];
  segmentsCount: number;
  avgCapacity: number | null;
  avgTraveled: number;
  traveledTotal: number;
  loadFactorPct: number | null;
  ecoLfPct: number | null;
  bizLfPct: number | null;
  noShowTotal: number;
  noShowRatePct: number;
  avgWeightPerPax: number;
  emdCount: number;
}

export interface BiMatrixFleetExportRow {
  tailNbr: string;
  equipmentType: string;
  aircraftConfig: string;
  segmentsCount: number;
  offeredSeats: number;
  traveledTotal: number;
  emptySeats: number;
  loadFactorPct: number;
  flightTimeLabel: string;
  groundTimeLabel: string;
  utilizationRatePct: number;
}

export interface BiMatrixSectorExportRow {
  sector: string;
  segmentsCount: number;
  traveledTotal: number;
  avgTraveled: number;
  offeredSeats: number;
  loadFactorPct: number | null;
  noShowTotal: number;
  noShowRatePct: number;
  totalWeight: number;
}

export function exportBiMatrixToPDF(params: {
  mode: "FLIGHTS" | "FLEET" | "SECTORS";
  flightsRows?: BiMatrixFlightExportRow[];
  fleetRows?: BiMatrixFleetExportRow[];
  sectorRows?: BiMatrixSectorExportRow[];
  language?: "fr" | "en";
}) {
  const { mode, flightsRows = [], fleetRows = [], sectorRows = [], language = "fr" } = params;
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  const title =
    mode === "FLIGHTS"
      ? isEn ? "BI Matrix — Flight Numbers Performance" : "Matrice BI — Performance par N° de Vol"
      : mode === "FLEET"
      ? isEn ? "BI Matrix — Fleet & Aircraft Utilization" : "Matrice BI — Utilisation Flotte & Appareils"
      : isEn ? "BI Matrix — Physical Sectors Performance" : "Matrice BI — Performance par Tronçon";

  drawAskyPdfHeader(
    doc,
    title,
    `${
      mode === "FLIGHTS" ? flightsRows.length : mode === "FLEET" ? fleetRows.length : sectorRows.length
    } ${isEn ? "row(s)" : "ligne(s)"}`,
    `${isEn ? "Generated" : "Généré le"}: ${fmtDateTime(new Date(), locale)}`
  );

  if (mode === "FLIGHTS") {
    pdfAutoTable(doc, {
      startY: 40,
      head: [[
        isEn ? "Flight" : "N° Vol",
        isEn ? "Origins / Dest." : "Axes",
        isEn ? "Legs" : "Vols",
        isEn ? "Avg Cap." : "Cap. Moy.",
        isEn ? "Avg Pax" : "Moy. Pax",
        "Total Pax",
        "Load Factor",
        isEn ? "Eco LF" : "Éco LF",
        "Biz LF",
        "No-Show",
        "kg/pax",
        "EMD",
      ]],
      body: flightsRows.map((fg) => [
        `KP${fg.flightNumber}`,
        `${fg.origins.join("/")} -> ${fg.destinations.slice(0, 3).join("/")}`,
        fg.segmentsCount,
        fg.avgCapacity ?? "-",
        fg.avgTraveled,
        fmtNum(fg.traveledTotal, locale),
        fg.loadFactorPct !== null ? `${fg.loadFactorPct}%` : "-",
        fg.ecoLfPct !== null ? `${fg.ecoLfPct}%` : "-",
        fg.bizLfPct !== null ? `${fg.bizLfPct}%` : "-",
        `${fg.noShowRatePct}% (${fg.noShowTotal})`,
        fg.avgWeightPerPax,
        fg.emdCount,
      ]),
      theme: "striped",
      headStyles: { fillColor: [50, 27, 10], textColor: [247, 186, 66], fontStyle: "bold", fontSize: 8 },
      styles: { fontSize: 8, cellPadding: 2 },
    });
  } else if (mode === "FLEET") {
    pdfAutoTable(doc, {
      startY: 40,
      head: [[
        isEn ? "Tail No." : "Immat.",
        isEn ? "Type / Config" : "Type / Config",
        isEn ? "Legs" : "Vols",
        isEn ? "Offered" : "Offerts",
        isEn ? "Occupied" : "Occupés",
        isEn ? "Empty" : "Vides",
        "Load Factor",
        isEn ? "Flight Time" : "Temps Vol",
        isEn ? "Ground" : "Escales",
        "Util. /12h",
      ]],
      body: fleetRows.map((t) => [
        t.tailNbr,
        `${t.equipmentType} (${t.aircraftConfig})`,
        t.segmentsCount,
        fmtNum(t.offeredSeats, locale),
        fmtNum(t.traveledTotal, locale),
        fmtNum(t.emptySeats, locale),
        `${t.loadFactorPct}%`,
        t.flightTimeLabel,
        t.groundTimeLabel,
        t.utilizationRatePct > 0 ? `${t.utilizationRatePct}%` : "-",
      ]),
      theme: "striped",
      headStyles: { fillColor: [50, 27, 10], textColor: [247, 186, 66], fontStyle: "bold", fontSize: 8 },
      styles: { fontSize: 8, cellPadding: 2 },
    });
  } else {
    pdfAutoTable(doc, {
      startY: 40,
      head: [[
        isEn ? "Physical Sector" : "Tronçon Physique",
        isEn ? "Flights" : "Vols",
        "Total Pax",
        isEn ? "Avg Pax" : "Moy. Pax",
        isEn ? "Offered Seats" : "Sièges Offerts",
        "Load Factor",
        "No-Show",
        isEn ? "Bags (kg)" : "Bagages (kg)",
      ]],
      body: sectorRows.map((s) => [
        s.sector,
        s.segmentsCount,
        fmtNum(s.traveledTotal, locale),
        s.avgTraveled,
        s.offeredSeats > 0 ? fmtNum(s.offeredSeats, locale) : "-",
        s.loadFactorPct !== null ? `${s.loadFactorPct}%` : "-",
        `${s.noShowRatePct}% (${s.noShowTotal})`,
        `${fmtNum(s.totalWeight, locale)} kg`,
      ]),
      theme: "striped",
      headStyles: { fillColor: [50, 27, 10], textColor: [247, 186, 66], fontStyle: "bold", fontSize: 8 },
      styles: { fontSize: 8, cellPadding: 2 },
    });
  }

  addPdfPageFooters(doc, `ASKY Analytics · ${title}`);
  doc.save(`ASKY_BI_${mode}_${todayIso()}.pdf`);
}

export function exportBiMatrixToExcel(params: {
  mode: "FLIGHTS" | "FLEET" | "SECTORS";
  flightsRows?: BiMatrixFlightExportRow[];
  fleetRows?: BiMatrixFleetExportRow[];
  sectorRows?: BiMatrixSectorExportRow[];
  language?: "fr" | "en";
}) {
  const { mode, flightsRows = [], fleetRows = [], sectorRows = [], language = "fr" } = params;
  const isEn = language === "en";
  const wb = XLSX.utils.book_new();

  let sheetRows: Record<string, string | number>[] = [];
  if (mode === "FLIGHTS") {
    sheetRows = flightsRows.map((fg): Record<string, string | number> =>
      isEn
        ? {
            Flight: `KP${fg.flightNumber}`,
            "Origins / Dest.": `${fg.origins.join("/")} -> ${fg.destinations.slice(0, 3).join("/")}`,
            Legs: fg.segmentsCount,
            "Avg Cap.": fg.avgCapacity ?? "-",
            "Avg Pax": fg.avgTraveled,
            "Total Pax": fg.traveledTotal,
            "Load Factor (%)": fg.loadFactorPct ?? "-",
            "Eco LF (%)": fg.ecoLfPct ?? "-",
            "Biz LF (%)": fg.bizLfPct ?? "-",
            "No-Show": fg.noShowTotal,
            "No-Show (%)": fg.noShowRatePct,
            "kg/pax": fg.avgWeightPerPax,
            EMD: fg.emdCount,
          }
        : {
            "N° Vol": `KP${fg.flightNumber}`,
            Axes: `${fg.origins.join("/")} -> ${fg.destinations.slice(0, 3).join("/")}`,
            Vols: fg.segmentsCount,
            "Cap. Moy.": fg.avgCapacity ?? "-",
            "Moy. Pax": fg.avgTraveled,
            "Total Pax": fg.traveledTotal,
            "Load Factor (%)": fg.loadFactorPct ?? "-",
            "Éco LF (%)": fg.ecoLfPct ?? "-",
            "Biz LF (%)": fg.bizLfPct ?? "-",
            "No-Show": fg.noShowTotal,
            "No-Show (%)": fg.noShowRatePct,
            "kg/pax": fg.avgWeightPerPax,
            EMD: fg.emdCount,
          }
    );
  } else if (mode === "FLEET") {
    sheetRows = fleetRows.map((t): Record<string, string | number> =>
      isEn
        ? {
            "Tail No.": t.tailNbr,
            "Type / Config": `${t.equipmentType} (${t.aircraftConfig})`,
            Legs: t.segmentsCount,
            Offered: t.offeredSeats,
            Occupied: t.traveledTotal,
            Empty: t.emptySeats,
            "Load Factor (%)": t.loadFactorPct,
            "Flight Time": t.flightTimeLabel,
            Ground: t.groundTimeLabel,
            "Util. /12h (%)": t.utilizationRatePct,
          }
        : {
            Immatriculation: t.tailNbr,
            "Type / Config": `${t.equipmentType} (${t.aircraftConfig})`,
            Vols: t.segmentsCount,
            Offerts: t.offeredSeats,
            Occupés: t.traveledTotal,
            Vides: t.emptySeats,
            "Load Factor (%)": t.loadFactorPct,
            "Temps Vol": t.flightTimeLabel,
            Escales: t.groundTimeLabel,
            "Util. /12h (%)": t.utilizationRatePct,
          }
    );
  } else {
    sheetRows = sectorRows.map((s): Record<string, string | number> =>
      isEn
        ? {
            "Physical Sector": s.sector,
            Flights: s.segmentsCount,
            "Total Pax": s.traveledTotal,
            "Avg Pax": s.avgTraveled,
            "Offered Seats": s.offeredSeats,
            "Load Factor (%)": s.loadFactorPct ?? "-",
            "No-Show": s.noShowTotal,
            "No-Show (%)": s.noShowRatePct,
            "Bags (kg)": s.totalWeight,
          }
        : {
            "Tronçon Physique": s.sector,
            Vols: s.segmentsCount,
            "Total Pax": s.traveledTotal,
            "Moy. Pax": s.avgTraveled,
            "Sièges Offerts": s.offeredSeats,
            "Load Factor (%)": s.loadFactorPct ?? "-",
            "No-Show": s.noShowTotal,
            "No-Show (%)": s.noShowRatePct,
            "Bagages (kg)": s.totalWeight,
          }
    );
  }

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(sheetRows.length > 0 ? sheetRows : [{ Info: "-" }]),
    mode
  );
  XLSX.writeFile(wb, `ASKY_BI_${mode}_${todayIso()}.xlsx`);
}

export interface WebCheckinStationExportRow {
  origin: string;
  segmentsCount: number;
  traveledTotal: number;
  localTotal: number;
  webCheckinCount: number;
  airportCount: number;
  webCheckinRatePct: number;
  ecoWb: number;
  ecoRatePct: number;
  bizWb: number;
  bizRatePct: number;
  withBagsCount: number;
}

export interface WebCheckinFlightExportRow {
  flightLabel: string;
  origins: string;
  segmentsCount: number;
  traveledTotal: number;
  localTraveledTotal: number;
  webCheckinCount: number;
  airportCheckinCount: number;
  webCheckinRatePct: number;
}

export interface WebCheckinSegmentExportRow {
  dateKey: string;
  flightLabel: string;
  sector: string;
  traveledTotal: number;
  localSeatedTotal: number;
  webCheckinCount: number;
  airportCheckinCount: number;
  webCheckinRatePct: number;
  ecoWb: number;
  bizWb: number;
  withBagsCount: number;
}

export function exportWebCheckinTableToPDF(params: {
  mode: "BY_ORIGIN" | "BY_FLIGHT" | "BY_SEGMENT";
  scopeLabel: string;
  stations?: WebCheckinStationExportRow[];
  flights?: WebCheckinFlightExportRow[];
  segments?: WebCheckinSegmentExportRow[];
  language?: "fr" | "en";
}) {
  const { mode, scopeLabel, stations = [], flights = [], segments = [], language = "fr" } = params;
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  const subTitle =
    mode === "BY_ORIGIN"
      ? isEn ? "Web Check-in Breakdown by Station" : "Détail Check-in Web (WB) par Escale"
      : mode === "BY_FLIGHT"
      ? isEn ? "Web Check-in Breakdown by Flight" : "Détail Check-in Web (WB) par N° Vol"
      : isEn ? "Web Check-in Breakdown by Segment" : "Détail Check-in Web (WB) par Tronçon";

  drawAskyPdfHeader(
    doc,
    subTitle,
    scopeLabel,
    `${isEn ? "Generated" : "Généré le"}: ${fmtDateTime(new Date(), locale)}`
  );

  if (mode === "BY_ORIGIN") {
    pdfAutoTable(doc, {
      startY: 40,
      head: [[
        isEn ? "Station" : "Escale",
        isEn ? "Flights" : "Vols",
        isEn ? "Traveled Pax" : "Pax Transp.",
        isEn ? "Local" : "Locaux",
        "WB",
        isEn ? "Counter" : "Comptoir",
        isEn ? "WB Rate (%)" : "Taux WB (%)",
        isEn ? "Eco Y WB" : "Éco Y WB",
        "Biz C WB",
        isEn ? "w/ Bags" : "Avec Bag.",
      ]],
      body: stations.map((s) => [
        s.origin,
        s.segmentsCount,
        fmtNum(s.traveledTotal, locale),
        fmtNum(s.localTotal, locale),
        s.webCheckinCount,
        s.airportCount,
        `${s.webCheckinRatePct}%`,
        `${s.ecoWb} (${s.ecoRatePct}%)`,
        `${s.bizWb} (${s.bizRatePct}%)`,
        s.withBagsCount,
      ]),
      theme: "striped",
      headStyles: { fillColor: [37, 99, 235], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 8 },
      styles: { fontSize: 8, cellPadding: 2 },
    });
  } else if (mode === "BY_FLIGHT") {
    pdfAutoTable(doc, {
      startY: 40,
      head: [[
        isEn ? "Flight" : "Vol",
        isEn ? "Origins" : "Origines",
        isEn ? "Segs" : "Vols",
        isEn ? "Traveled Pax" : "Pax Transp.",
        isEn ? "Local" : "Locaux",
        "WB",
        isEn ? "Counter" : "Comptoir",
        isEn ? "WB Rate (%)" : "Taux WB (%)",
      ]],
      body: flights.map((f) => [
        f.flightLabel,
        f.origins,
        f.segmentsCount,
        fmtNum(f.traveledTotal, locale),
        fmtNum(f.localTraveledTotal, locale),
        f.webCheckinCount,
        f.airportCheckinCount,
        `${f.webCheckinRatePct}%`,
      ]),
      theme: "striped",
      headStyles: { fillColor: [37, 99, 235], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 8 },
      styles: { fontSize: 8, cellPadding: 2 },
    });
  } else {
    pdfAutoTable(doc, {
      startY: 40,
      head: [[
        "Date",
        isEn ? "Flight" : "Vol",
        isEn ? "Sector" : "Tronçon",
        "Pax",
        isEn ? "Local" : "Locaux",
        "WB",
        isEn ? "Counter" : "Comptoir",
        isEn ? "WB Rate (%)" : "Taux WB (%)",
        "Y / C WB",
        isEn ? "WB Bags" : "Bag. WB",
      ]],
      body: segments.map((s) => [
        s.dateKey,
        s.flightLabel,
        s.sector,
        s.traveledTotal,
        s.localSeatedTotal,
        s.webCheckinCount,
        s.airportCheckinCount,
        `${s.webCheckinRatePct}%`,
        `${s.ecoWb}Y / ${s.bizWb}C`,
        s.withBagsCount,
      ]),
      theme: "striped",
      headStyles: { fillColor: [37, 99, 235], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 8 },
      styles: { fontSize: 8, cellPadding: 2 },
    });
  }

  addPdfPageFooters(doc, `ASKY Analytics · ${subTitle}`);
  doc.save(`ASKY_WebCheckin_${mode}_${todayIso()}.pdf`);
}

export function exportWebCheckinTableToExcel(params: {
  mode: "BY_ORIGIN" | "BY_FLIGHT" | "BY_SEGMENT";
  stations?: WebCheckinStationExportRow[];
  flights?: WebCheckinFlightExportRow[];
  segments?: WebCheckinSegmentExportRow[];
  language?: "fr" | "en";
}) {
  const { mode, stations = [], flights = [], segments = [], language = "fr" } = params;
  const isEn = language === "en";
  const wb = XLSX.utils.book_new();

  let sheetRows: Record<string, string | number>[] = [];
  if (mode === "BY_ORIGIN") {
    sheetRows = stations.map((s): Record<string, string | number> =>
      isEn
        ? {
            Station: s.origin,
            Flights: s.segmentsCount,
            "Traveled Pax": s.traveledTotal,
            Local: s.localTotal,
            WB: s.webCheckinCount,
            Counter: s.airportCount,
            "WB Rate (%)": s.webCheckinRatePct,
            "Eco Y WB": s.ecoWb,
            "Eco Rate (%)": s.ecoRatePct,
            "Biz C WB": s.bizWb,
            "Biz Rate (%)": s.bizRatePct,
            "w/ Bags": s.withBagsCount,
          }
        : {
            Escale: s.origin,
            Vols: s.segmentsCount,
            "Pax Transportés": s.traveledTotal,
            Locaux: s.localTotal,
            WB: s.webCheckinCount,
            Comptoir: s.airportCount,
            "Taux WB (%)": s.webCheckinRatePct,
            "Éco Y WB": s.ecoWb,
            "Taux Y (%)": s.ecoRatePct,
            "Biz C WB": s.bizWb,
            "Taux C (%)": s.bizRatePct,
            "Avec Bag.": s.withBagsCount,
          }
    );
  } else if (mode === "BY_FLIGHT") {
    sheetRows = flights.map((f): Record<string, string | number> =>
      isEn
        ? {
            Flight: f.flightLabel,
            Origins: f.origins,
            Segs: f.segmentsCount,
            "Traveled Pax": f.traveledTotal,
            Local: f.localTraveledTotal,
            WB: f.webCheckinCount,
            Counter: f.airportCheckinCount,
            "WB Rate (%)": f.webCheckinRatePct,
          }
        : {
            Vol: f.flightLabel,
            Origines: f.origins,
            Vols: f.segmentsCount,
            "Pax Transportés": f.traveledTotal,
            Locaux: f.localTraveledTotal,
            WB: f.webCheckinCount,
            Comptoir: f.airportCheckinCount,
            "Taux WB (%)": f.webCheckinRatePct,
          }
    );
  } else {
    sheetRows = segments.map((s): Record<string, string | number> =>
      isEn
        ? {
            Date: s.dateKey,
            Flight: s.flightLabel,
            Sector: s.sector,
            Pax: s.traveledTotal,
            Local: s.localSeatedTotal,
            WB: s.webCheckinCount,
            Counter: s.airportCheckinCount,
            "WB Rate (%)": s.webCheckinRatePct,
            "Eco Y WB": s.ecoWb,
            "Biz C WB": s.bizWb,
            "WB Bags": s.withBagsCount,
          }
        : {
            Date: s.dateKey,
            Vol: s.flightLabel,
            Tronçon: s.sector,
            Pax: s.traveledTotal,
            Locaux: s.localSeatedTotal,
            WB: s.webCheckinCount,
            Comptoir: s.airportCheckinCount,
            "Taux WB (%)": s.webCheckinRatePct,
            "Éco Y WB": s.ecoWb,
            "Biz C WB": s.bizWb,
            "Bag. WB": s.withBagsCount,
          }
    );
  }

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(sheetRows.length > 0 ? sheetRows : [{ Info: "-" }]),
    mode
  );
  XLSX.writeFile(wb, `ASKY_WebCheckin_${mode}_${todayIso()}.xlsx`);
}

export interface BaggageAuditExportRow {
  dateKey: string;
  flightLabel: string;
  sector: string;
  traveledTotal: number;
  bagsCount: number;
  totalWeight: number;
  avgKgPerPax: number;
  emdCount: number;
  uncoveredDeviations: number;
  missingWeightCount: number;
}

export function exportBaggageAuditToPDF(params: {
  rows: BaggageAuditExportRow[];
  scopeLabel: string;
  language?: "fr" | "en";
}) {
  const { rows, scopeLabel, language = "fr" } = params;
  const isEn = language === "en";
  const locale = isEn ? "en-US" : "fr-FR";
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });

  drawAskyPdfHeader(
    doc,
    isEn ? "Baggage Audit by Flight" : "Audit Bagages par Vol",
    `${scopeLabel} · ${rows.length} ${isEn ? "flight(s)" : "vol(s)"}`,
    `${isEn ? "Generated" : "Généré le"}: ${fmtDateTime(new Date(), locale)}`
  );

  pdfAutoTable(doc, {
    startY: 40,
    head: [[
      "Date",
      isEn ? "Flight" : "Vol",
      isEn ? "Sector" : "Tronçon",
      "Pax",
      isEn ? "Bags" : "Bagages",
      isEn ? "Weight (kg)" : "Poids (kg)",
      isEn ? "Avg kg/pax" : "Moy. kg/pax",
      "EMD",
      isEn ? "Uncov. Dev." : "Écarts Non Couv.",
      isEn ? "Missing Wt" : "Poids Manq.",
    ]],
    body: rows.map((r) => [
      r.dateKey,
      r.flightLabel,
      r.sector,
      r.traveledTotal,
      r.bagsCount,
      fmtNum(Math.round(r.totalWeight), locale),
      r.avgKgPerPax,
      r.emdCount,
      r.uncoveredDeviations,
      r.missingWeightCount,
    ]),
    theme: "striped",
    headStyles: { fillColor: [217, 119, 6], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 8 },
    styles: { fontSize: 8, cellPadding: 2 },
  });

  addPdfPageFooters(
    doc,
    isEn ? "ASKY Airlines · Baggage Audit" : "ASKY Airlines · Audit Bagages"
  );
  doc.save(`ASKY_Audit_Bagages_${todayIso()}.pdf`);
}

export function exportBaggageAuditToExcel(params: {
  rows: BaggageAuditExportRow[];
  language?: "fr" | "en";
}) {
  const { rows, language = "fr" } = params;
  const isEn = language === "en";
  const wb = XLSX.utils.book_new();

  const sheetRows: Record<string, string | number>[] = rows.map(
    (r): Record<string, string | number> =>
    isEn
      ? {
          Date: r.dateKey,
          Flight: r.flightLabel,
          Sector: r.sector,
          Pax: r.traveledTotal,
          Bags: r.bagsCount,
          "Weight (kg)": Math.round(r.totalWeight),
          "Avg kg/pax": r.avgKgPerPax,
          EMD: r.emdCount,
          "Uncov. Dev.": r.uncoveredDeviations,
          "Missing Wt": r.missingWeightCount,
        }
      : {
          Date: r.dateKey,
          Vol: r.flightLabel,
          Tronçon: r.sector,
          Pax: r.traveledTotal,
          Bagages: r.bagsCount,
          "Poids (kg)": Math.round(r.totalWeight),
          "Moy. kg/pax": r.avgKgPerPax,
          EMD: r.emdCount,
          "Écarts Non Couv.": r.uncoveredDeviations,
          "Poids Manq.": r.missingWeightCount,
        }
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(sheetRows.length > 0 ? sheetRows : [{ Info: "-" }]),
    isEn ? "Baggage Audit" : "Audit Bagages"
  );
  XLSX.writeFile(wb, `ASKY_Audit_Bagages_${todayIso()}.xlsx`);
}




