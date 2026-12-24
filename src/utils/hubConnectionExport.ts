/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import jsPDF from "jspdf";
import autoTable, { CellDef, Styles } from "jspdf-autotable";
import * as XLSXStyleModule from "xlsx-js-style";
import type { CellObject, WorkSheet } from "xlsx-js-style";
import { HubConnectionMatrixData } from "./hubConnectionMatrix";
import { sanitizePdfText } from "./emdPdfExport";

const XLSXStyle =
  (XLSXStyleModule as unknown as { default?: typeof XLSXStyleModule }).default ||
  XLSXStyleModule;

export interface HubConnectionExportOptions {
  preparedBy?: string;
  crossCheckedBy?: string;
}

const THIN_BORDER = {
  top: { style: "thin", color: { rgb: "B8A99A" } },
  bottom: { style: "thin", color: { rgb: "B8A99A" } },
  left: { style: "thin", color: { rgb: "B8A99A" } },
  right: { style: "thin", color: { rgb: "B8A99A" } },
};

const DARK_THIN_BORDER = {
  top: { style: "thin", color: { rgb: "4A2C0A" } },
  bottom: { style: "thin", color: { rgb: "4A2C0A" } },
  left: { style: "thin", color: { rgb: "4A2C0A" } },
  right: { style: "thin", color: { rgb: "4A2C0A" } },
};

function makeStyle(opts: {
  bg?: string;
  fg?: string;
  bold?: boolean;
  sz?: number;
  align?: "left" | "center" | "right";
  vAlign?: "top" | "center" | "bottom";
  wrapText?: boolean;
  border?: typeof THIN_BORDER;
}) {
  const s: Record<string, unknown> = {
    font: {
      name: "Calibri",
      sz: opts.sz ?? 9,
      bold: Boolean(opts.bold),
      color: { rgb: opts.fg ?? "1F1209" },
    },
    alignment: {
      horizontal: opts.align ?? "center",
      vertical: opts.vAlign ?? "center",
      wrapText: Boolean(opts.wrapText),
    },
    border: opts.border ?? THIN_BORDER,
  };
  if (opts.bg) {
    s.fill = { patternType: "solid", fgColor: { rgb: opts.bg } };
  }
  return s;
}

function setWsCell(
  ws: WorkSheet,
  r: number,
  c: number,
  cell: Partial<CellObject> & { s?: unknown }
) {
  const addr = XLSXStyle.utils.encode_cell({ r, c });
  ws[addr] = cell as CellObject;
}

/**
 * Exports the Station Connection Matrix to a styled Excel (.xlsx) workbook
 * replicating the ASKY HUB Daily Connection Matrix template.
 */
export function exportHubConnectionMatrixToExcel(
  matrix: HubConnectionMatrixData,
  options: HubConnectionExportOptions = {}
): void {
  const ws: WorkSheet = {};
  const outboundCols = matrix.outboundColumns;
  const kpOutboundCount = outboundCols.filter((c) => c.isKpOperated).length;
  const firstOutCol = 11; // L
  const lastKpOutCol =
    kpOutboundCount > 0 ? firstOutCol + kpOutboundCount - 1 : firstOutCol;
  const lastOutCol =
    outboundCols.length > 0 ? firstOutCol + outboundCols.length - 1 : firstOutCol;
  const lclCol = firstOutCol + Math.max(outboundCols.length, 1);

  const kpInboundCount = matrix.inboundRows.filter((r) => r.isKpOperated).length;
  const firstInRow = 10; // Excel Row 11 (0-based 10)
  const lastKpInRow =
    kpInboundCount > 0 ? firstInRow + kpInboundCount - 1 : firstInRow;
  const lastInRow =
    matrix.inboundRows.length > 0
      ? firstInRow + matrix.inboundRows.length - 1
      : firstInRow;
  const localRowIdx =
    matrix.inboundRows.length > 0 ? lastInRow + 1 : firstInRow + 1;
  const localRowExcel = localRowIdx + 1;

  const colLtr = (idx: number) => XLSXStyle.utils.encode_col(idx);

  // Merges matching template: B2:J2 and B3:C3
  ws["!merges"] = [
    { s: { r: 1, c: 1 }, e: { r: 1, c: 9 } },
    { s: { r: 2, c: 1 }, e: { r: 2, c: 2 } },
  ];

  const hasOffDateOutbound = outboundCols.some(
    (c) => !c.isKpOperated && Boolean(c.dateLabel)
  );

  // Column widths
  const cols: Array<{ wch: number }> = [
    { wch: 3.5 }, // A
    { wch: 11.5 }, // B FLT#
    { wch: 14.5 }, // C FROM:
    { wch: 6.2 }, // D STA
    { wch: 6.2 }, // E ETA
    { wch: 8.2 }, // F A/C
    { wch: 6.2 }, // G CAP
    { wch: 6.2 }, // H CNX
    { wch: 6.2 }, // I PAX
    { wch: 6.2 }, // J SF%
    { wch: 7.2 }, // K PARK / vertical labels
  ];
  for (let i = 0; i < Math.max(outboundCols.length, 1); i++) {
    cols.push({ wch: hasOffDateOutbound ? 8.4 : 6.4 });
  }
  cols.push({ wch: 6.4 }); // LCL
  ws["!cols"] = cols;

  // Row heights
  const rowsMeta: Array<{ hpt?: number }> = [];
  rowsMeta[0] = { hpt: 10 };
  rowsMeta[1] = { hpt: hasOffDateOutbound ? 28 : 22 }; // Row 2 FLT# + Title
  rowsMeta[2] = { hpt: 32 }; // Row 3 TO: (wrapped multi-stations)
  for (let r = 3; r <= 8; r++) rowsMeta[r] = { hpt: 17 };
  rowsMeta[9] = { hpt: 19 }; // Row 10 Inbound Headers
  ws["!rows"] = rowsMeta;

  // -------------------------------------------------------------------------
  // 1. Title & Cream Top-Left Block (Rows 2-9, Cols B-J)
  // -------------------------------------------------------------------------
  const modeLabel = matrix.mode === "FORECAST" ? "Prévisionnel" : "Réel";
  for (let c = 1; c <= 9; c++) {
    setWsCell(ws, 1, c, {
      t: "s",
      v:
        c === 1
          ? `ASKY AIRLINES:  Daily Connection Matrix at HUB ${matrix.station} (${modeLabel})`
          : "",
      s: makeStyle({
        bg: "FAF6F0",
        fg: "4A2C0A",
        bold: true,
        sz: 12,
        align: "left",
        border: DARK_THIN_BORDER,
      }),
    });
  }

  for (let r = 2; r <= 8; r++) {
    for (let c = 1; c <= 9; c++) {
      setWsCell(ws, r, c, {
        t: "s",
        v: "",
        s: makeStyle({ bg: "FAF6F0", sz: 9 }),
      });
    }
  }

  // B3:C3 Date
  setWsCell(ws, 2, 1, {
    t: "s",
    v: matrix.dateFormatted,
    s: makeStyle({
      bg: "FFFFCC",
      fg: "1F1209",
      bold: true,
      sz: 10,
      align: "center",
    }),
  });
  setWsCell(ws, 2, 2, {
    t: "s",
    v: "",
    s: makeStyle({ bg: "FFFFCC" }),
  });

  // Prepared by / Cross-Checked by
  setWsCell(ws, 4, 2, {
    t: "s",
    v: "Prepared by:",
    s: makeStyle({ bg: "FAF6F0", bold: true, align: "left", sz: 8.5 }),
  });
  setWsCell(ws, 5, 2, {
    t: "s",
    v: (options.preparedBy || "").trim(),
    s: makeStyle({ bg: "FFFFCC", align: "left", sz: 9 }),
  });
  setWsCell(ws, 6, 2, {
    t: "s",
    v: "Cross-Checked by:",
    s: makeStyle({ bg: "FAF6F0", bold: true, align: "left", sz: 8.5 }),
  });
  setWsCell(ws, 7, 2, {
    t: "s",
    v: (options.crossCheckedBy || "").trim(),
    s: makeStyle({ bg: "FFFFCC", align: "left", sz: 9 }),
  });

  // Top KPI mini table: G4=IN, H4=OUT, I4=TTL
  setWsCell(ws, 3, 6, {
    t: "s",
    v: "IN",
    s: makeStyle({ bg: "FAF6F0", bold: true }),
  });
  setWsCell(ws, 3, 7, {
    t: "s",
    v: "OUT",
    s: makeStyle({ bg: "FAF6F0", bold: true }),
  });
  setWsCell(ws, 3, 8, {
    t: "s",
    v: "TTL",
    s: makeStyle({ bg: "FAF6F0", bold: true }),
  });

  // Labels in F5..F8
  setWsCell(ws, 4, 5, {
    t: "s",
    v: "AC",
    s: makeStyle({ bg: "FAF6F0", bold: true, align: "right" }),
  });
  setWsCell(ws, 5, 5, {
    t: "s",
    v: "seats",
    s: makeStyle({ bg: "FAF6F0", bold: true, align: "right" }),
  });
  setWsCell(ws, 6, 5, {
    t: "s",
    v: "pax",
    s: makeStyle({ bg: "FAF6F0", bold: true, align: "right" }),
  });
  setWsCell(ws, 7, 5, {
    t: "s",
    v: "SF%",
    s: makeStyle({ bg: "FAF6F0", bold: true, align: "right" }),
  });

  // KPI Values & Formulas
  setWsCell(ws, 4, 6, {
    t: "n",
    v: matrix.summary.inAc,
    z: "#,##0",
    s: makeStyle({ bg: "FAF6F0", bold: true }),
  });
  setWsCell(ws, 4, 7, {
    t: "n",
    v: matrix.summary.outAc,
    z: "#,##0",
    s: makeStyle({ bg: "FAF6F0", bold: true }),
  });
  setWsCell(ws, 4, 8, {
    t: "n",
    v: matrix.summary.ttlAc,
    f: "=(G5+H5)/2",
    z: "0.0",
    s: makeStyle({ bg: "FAF6F0", bold: true }),
  });

  setWsCell(ws, 5, 6, {
    t: "n",
    v: matrix.summary.inSeats,
    f: kpInboundCount > 0 ? `SUM(G11:G${lastKpInRow + 1})` : undefined,
    z: "#,##0",
    s: makeStyle({ bg: "FAF6F0", bold: true }),
  });
  setWsCell(ws, 5, 7, {
    t: "n",
    v: matrix.summary.outSeats,
    f:
      kpOutboundCount > 0
        ? `SUM(${colLtr(firstOutCol)}6:${colLtr(lastKpOutCol)}6)`
        : undefined,
    z: "#,##0",
    s: makeStyle({ bg: "FAF6F0", bold: true }),
  });
  setWsCell(ws, 5, 8, {
    t: "n",
    v: matrix.summary.ttlSeats,
    f: "=G6+H6",
    z: "#,##0",
    s: makeStyle({ bg: "FAF6F0", bold: true }),
  });

  setWsCell(ws, 6, 6, {
    t: "n",
    v: matrix.summary.inPax,
    f: kpInboundCount > 0 ? `SUM(I11:I${lastKpInRow + 1})` : undefined,
    z: "#,##0",
    s: makeStyle({ bg: "FAF6F0", bold: true }),
  });
  setWsCell(ws, 6, 7, {
    t: "n",
    v: matrix.summary.outPax,
    f:
      kpOutboundCount > 0
        ? `SUM(${colLtr(firstOutCol)}8:${colLtr(lastKpOutCol)}8)`
        : undefined,
    z: "#,##0",
    s: makeStyle({ bg: "FAF6F0", bold: true }),
  });
  setWsCell(ws, 6, 8, {
    t: "n",
    v: matrix.summary.ttlPax,
    f: "=G7+H7",
    z: "#,##0",
    s: makeStyle({ bg: "FAF6F0", bold: true }),
  });

  setWsCell(ws, 7, 6, {
    t: "n",
    v: matrix.summary.inSf ?? 0,
    f: "=IF(G6>0,G7/G6,0)",
    z: "0%",
    s: makeStyle({ bg: "FAF6F0", bold: true }),
  });
  setWsCell(ws, 7, 7, {
    t: "n",
    v: matrix.summary.outSf ?? 0,
    f: "=IF(H6>0,H7/H6,0)",
    z: "0%",
    s: makeStyle({ bg: "FAF6F0", bold: true }),
  });
  setWsCell(ws, 7, 8, {
    t: "n",
    v: matrix.summary.ttlSf ?? 0,
    f: "=IF(I6>0,I7/I6,0)",
    z: "0.0%",
    s: makeStyle({ bg: "000000", fg: "FFFFFF", bold: true }),
  });

  // -------------------------------------------------------------------------
  // 2. Column K Vertical Outbound Labels (K2..K9)
  // -------------------------------------------------------------------------
  const kLabels: Array<{ r: number; label: string; bg: string }> = [
    { r: 1, label: "FLT #", bg: "4A2C0A" },
    { r: 2, label: "TO:", bg: "000000" },
    { r: 3, label: "STD", bg: "4A2C0A" },
    { r: 4, label: "A/C", bg: "4A2C0A" },
    { r: 5, label: "CAP", bg: "4A2C0A" },
    { r: 6, label: "CNX", bg: "4A2C0A" },
    { r: 7, label: "PAX", bg: "4A2C0A" },
    { r: 8, label: "SF%", bg: "4A2C0A" },
  ];
  for (const item of kLabels) {
    setWsCell(ws, item.r, 10, {
      t: "s",
      v: item.label,
      s: makeStyle({
        bg: item.bg,
        fg: "FFFFFF",
        bold: true,
        sz: 9,
        border: DARK_THIN_BORDER,
      }),
    });
  }

  // -------------------------------------------------------------------------
  // 3. Outbound Columns Header Grid (L..lastOutCol + LCL)
  // -------------------------------------------------------------------------
  outboundCols.forEach((col, i) => {
    const c = firstOutCol + i;
    const ltr = colLtr(c);
    const isPartner = !col.isKpOperated;

    // Row 2: FLT#
    setWsCell(ws, 1, c, {
      t: "s",
      v:
        isPartner && col.dateLabel
          ? `${col.flightCode}\nDép. ${col.dateLabel}`
          : col.flightCode,
      s: makeStyle({
        bg: isPartner ? "DEFFDE" : "FFFFFF",
        bold: true,
        sz: isPartner && col.dateLabel ? 8 : 9,
        wrapText: true,
      }),
    });
    // Row 3: TO:
    setWsCell(ws, 2, c, {
      t: "s",
      v: col.toStations,
      s: makeStyle({
        bg: isPartner ? "F0FFF0" : "FFFFFF",
        bold: true,
        sz: 8,
        wrapText: true,
      }),
    });
    // Row 4: STD
    setWsCell(ws, 3, c, {
      t: "s",
      v: col.std,
      s: makeStyle({
        bg: isPartner ? "FFFFCC" : "FFFFFF",
        sz: 8.5,
      }),
    });
    // Row 5: A/C
    setWsCell(ws, 4, c, {
      t: "s",
      v: col.aircraftReg,
      s: makeStyle({
        bg: "FFFFCC",
        bold: Boolean(col.aircraftReg),
        sz: 8.5,
      }),
    });
    // Row 6: CAP
    if (col.cap !== null) {
      setWsCell(ws, 5, c, {
        t: "n",
        v: col.cap,
        z: "#,##0",
        s: makeStyle({ bg: "FFFFFF", sz: 9 }),
      });
    } else {
      setWsCell(ws, 5, c, {
        t: "s",
        v: "",
        s: makeStyle({ bg: "FFFFFF", sz: 9 }),
      });
    }
    // Row 7: CNX (SUM down inbound rows)
    setWsCell(ws, 6, c, {
      t: "n",
      v: col.cnx,
      f:
        matrix.inboundRows.length > 0
          ? `SUM(${ltr}11:${ltr}${lastInRow + 1})`
          : undefined,
      z: "0;;",
      s: makeStyle({
        bg: isPartner ? "DEFFDE" : "FFFFFF",
        bold: true,
        sz: 9,
      }),
    });
    // Row 8: PAX (= CNX + LOCAL for KP)
    if (col.isKpOperated && col.pax !== null) {
      setWsCell(ws, 7, c, {
        t: "n",
        v: col.pax,
        f: `${ltr}7+${ltr}${localRowExcel}`,
        z: "#,##0",
        s: makeStyle({ bg: "FFFFFF", bold: true, sz: 9 }),
      });
    } else {
      setWsCell(ws, 7, c, {
        t: "s",
        v: "",
        s: makeStyle({ bg: "FFFFFF", sz: 9 }),
      });
    }
    // Row 9: SF%
    if (col.isKpOperated && col.cap && col.cap > 0 && col.pax !== null) {
      setWsCell(ws, 8, c, {
        t: "n",
        v: col.sf ?? 0,
        f: `=IF(${ltr}6>0,${ltr}8/${ltr}6,0)`,
        z: "0%",
        s: makeStyle({ bg: "FFFFFF", bold: true, sz: 8.5 }),
      });
    } else {
      setWsCell(ws, 8, c, {
        t: "s",
        v: "",
        s: makeStyle({ bg: "FFFFFF", sz: 8.5 }),
      });
    }
    // Row 10: Yellow divider strip across L10..AD10
    setWsCell(ws, 9, c, {
      t: "s",
      v: "",
      s: makeStyle({ bg: "FFFFCC" }),
    });
  });

  // LCL Header Column
  setWsCell(ws, 2, lclCol, {
    t: "s",
    v: "LCL",
    s: makeStyle({ bg: "FFFFFF", bold: true, sz: 9 }),
  });
  setWsCell(ws, 6, lclCol, {
    t: "n",
    v: matrix.summary.totalLocalInbound,
    f:
      kpInboundCount > 0
        ? `SUM(${colLtr(lclCol)}11:${colLtr(lclCol)}${lastKpInRow + 1})`
        : undefined,
    z: "#,##0",
    s: makeStyle({ bg: "FFFFFF", bold: true, sz: 9 }),
  });

  // -------------------------------------------------------------------------
  // 4. Row 10 Inbound Headers (B10..K10)
  // -------------------------------------------------------------------------
  const row10Headers: Array<{ c: number; label: string; bg?: string }> = [
    { c: 1, label: "FLT#" },
    { c: 2, label: "FROM:", bg: "000000" },
    { c: 3, label: "STA" },
    { c: 4, label: "ETA" },
    { c: 5, label: "A/C" },
    { c: 6, label: "CAP" },
    { c: 7, label: "CNX" },
    { c: 8, label: "PAX" },
    { c: 9, label: "SF%" },
    { c: 10, label: "PARK" },
  ];
  for (const h of row10Headers) {
    setWsCell(ws, 9, h.c, {
      t: "s",
      v: h.label,
      s: makeStyle({
        bg: h.bg ?? "4A2C0A",
        fg: "FFFFFF",
        bold: true,
        sz: 9,
        border: DARK_THIN_BORDER,
      }),
    });
  }

  // -------------------------------------------------------------------------
  // 5. Inbound Body Rows (Rows 11+)
  // -------------------------------------------------------------------------
  matrix.inboundRows.forEach((row, idx) => {
    const r = firstInRow + idx;
    const excelRow = r + 1;
    const isPartner = !row.isKpOperated;
    const altYellow = idx % 2 === 0 ? "FFFFF0" : "FFFFCC";
    const partnerGreen = idx % 2 === 0 ? "DEFFDE" : "F0FFF0";
    const rowBaseBg = isPartner ? partnerGreen : "FFFFFF";

    const hasOffDateIn = isPartner && Boolean(row.dateLabel);
    if (hasOffDateIn) {
      rowsMeta[r] = { hpt: 25 };
    }

    // B: FLT#
    setWsCell(ws, r, 1, {
      t: "s",
      v: hasOffDateIn ? `${row.flightCode}\nArr. ${row.dateLabel}` : row.flightCode,
      s: makeStyle({
        bg: rowBaseBg,
        bold: true,
        sz: hasOffDateIn ? 8 : 9,
        wrapText: true,
      }),
    });
    // C: FROM:
    setWsCell(ws, r, 2, {
      t: "s",
      v: row.fromStations,
      s: makeStyle({ bg: rowBaseBg, align: "left", sz: 8.5 }),
    });
    // D: STA
    setWsCell(ws, r, 3, {
      t: "s",
      v: row.sta,
      s: makeStyle({ bg: isPartner ? altYellow : "FFFFFF", sz: 8.5 }),
    });
    // E: ETA
    setWsCell(ws, r, 4, {
      t: "s",
      v: row.eta,
      s: makeStyle({ bg: altYellow, sz: 8.5 }),
    });
    // F: A/C
    setWsCell(ws, r, 5, {
      t: "s",
      v: row.aircraftReg,
      s: makeStyle({ bg: altYellow, bold: Boolean(row.aircraftReg), sz: 8.5 }),
    });
    // G: CAP
    if (row.isKpOperated && row.cap !== null) {
      setWsCell(ws, r, 6, {
        t: "n",
        v: row.cap,
        z: "#,##0",
        s: makeStyle({ bg: "FFFFFF", sz: 9 }),
      });
    } else {
      setWsCell(ws, r, 6, {
        t: "s",
        v: "",
        s: makeStyle({ bg: "FFFFFF", sz: 9 }),
      });
    }
    // H: CNX
    setWsCell(ws, r, 7, {
      t: "n",
      v: row.cnx,
      f:
        outboundCols.length > 0
          ? `SUM(${colLtr(firstOutCol)}${excelRow}:${colLtr(lastOutCol)}${excelRow})`
          : undefined,
      z: "0;;",
      s: makeStyle({ bg: rowBaseBg, bold: true, sz: 9 }),
    });
    // I: PAX
    if (row.isKpOperated && row.pax !== null) {
      setWsCell(ws, r, 8, {
        t: "n",
        v: row.pax,
        z: "#,##0",
        s: makeStyle({ bg: "FFFFFF", bold: true, sz: 9 }),
      });
    } else {
      setWsCell(ws, r, 8, {
        t: "s",
        v: "",
        s: makeStyle({ bg: "FFFFFF", sz: 9 }),
      });
    }
    // J: SF%
    if (row.isKpOperated && row.cap && row.cap > 0 && row.pax !== null) {
      setWsCell(ws, r, 9, {
        t: "n",
        v: row.sf ?? 0,
        f: `=IF(G${excelRow}>0,I${excelRow}/G${excelRow},0)`,
        z: "0%",
        s: makeStyle({ bg: "FFFFFF", bold: true, sz: 8.5 }),
      });
    } else {
      setWsCell(ws, r, 9, {
        t: "s",
        v: "",
        s: makeStyle({ bg: "FFFFFF", sz: 8.5 }),
      });
    }
    // K: PARK
    setWsCell(ws, r, 10, {
      t: "s",
      v: row.park,
      s: makeStyle({ bg: altYellow, sz: 8.5 }),
    });

    // Matrix intersection cells
    outboundCols.forEach((col, j) => {
      const c = firstOutCol + j;
      const cellEntries = matrix.cells[`${row.key}::${col.key}`] || [];
      const count = cellEntries.length;
      const colIsPartner = !col.isKpOperated;
      const cellBg = isPartner
        ? partnerGreen
        : colIsPartner
        ? idx % 2 === 0
          ? "F5FFF5"
          : "DEFFDE"
        : "FFFFFF";

      setWsCell(ws, r, c, {
        t: "n",
        v: count,
        z: "0;;",
        s: makeStyle({
          bg: cellBg,
          bold: count > 0,
          sz: 9,
        }),
      });
    });

    // LCL column for KP inbound rows (= I{r} - H{r})
    if (row.isKpOperated && row.lclPax !== null) {
      setWsCell(ws, r, lclCol, {
        t: "n",
        v: row.lclPax,
        f: `I${excelRow}-H${excelRow}`,
        z: "0;;",
        s: makeStyle({ bg: "FFFFFF", bold: true, sz: 9 }),
      });
    } else {
      setWsCell(ws, r, lclCol, {
        t: "s",
        v: "",
        s: makeStyle({ bg: "FFFFFF", sz: 9 }),
      });
    }
  });

  // -------------------------------------------------------------------------
  // 6. LOCAL Row (Final Row)
  // -------------------------------------------------------------------------
  setWsCell(ws, localRowIdx, 2, {
    t: "s",
    v: "LOCAL",
    s: makeStyle({ bg: "FAF6F0", bold: true, align: "left", sz: 9 }),
  });
  setWsCell(ws, localRowIdx, 7, {
    t: "n",
    v: matrix.summary.totalLocalOutbound,
    f:
      kpOutboundCount > 0
        ? `SUM(${colLtr(firstOutCol)}${localRowExcel}:${colLtr(lastKpOutCol)}${localRowExcel})`
        : undefined,
    z: "#,##0",
    s: makeStyle({ bg: "FAF6F0", bold: true, sz: 9 }),
  });

  outboundCols.forEach((col, j) => {
    const c = firstOutCol + j;
    if (col.isKpOperated) {
      setWsCell(ws, localRowIdx, c, {
        t: "n",
        v: col.localPax,
        z: "0;;",
        s: makeStyle({ bg: "FAF6F0", bold: true, sz: 9 }),
      });
    } else {
      setWsCell(ws, localRowIdx, c, {
        t: "s",
        v: "",
        s: makeStyle({ bg: "FAF6F0", sz: 9 }),
      });
    }
  });

  ws["!ref"] = XLSXStyle.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: localRowIdx, c: lclCol },
  });

  const wb = XLSXStyle.utils.book_new();
  XLSXStyle.utils.book_append_sheet(wb, ws, `HUB_${matrix.station}`);
  const modeFileTag = matrix.mode === "FORECAST" ? "PREVISIONNEL" : "REEL";
  const fileName = `ASKY_Connection_Matrix_${matrix.station}_${matrix.dateKey}_${modeFileTag}.xlsx`;
  XLSXStyle.writeFile(wb, fileName);
}

/**
 * Exports the Station Connection Matrix to a crisp Landscape A3 Vector PDF
 * matching the visual design, colors, and structure of the ASKY HUB template.
 */
export function exportHubConnectionMatrixToPDF(
  matrix: HubConnectionMatrixData,
  options: HubConnectionExportOptions = {}
): void {
  const outboundCols = matrix.outboundColumns;
  const totalMatrixCols = 10 + Math.max(outboundCols.length, 1) + 1; // B..K (10) + Outbound + LCL
  const orientation = "landscape" as const;
  const format = totalMatrixCols > 20 ? "a3" : "a4";

  const doc = new jsPDF({
    orientation,
    unit: "mm",
    format,
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 8;
  const usableWidth = pageWidth - margin * 2;

  // Helpers for RGB colors matching Excel template
  const C_BROWN: [number, number, number] = [74, 44, 10]; // #4A2C0A
  const C_BLACK: [number, number, number] = [0, 0, 0];
  const C_CREAM: [number, number, number] = [250, 246, 240]; // #FAF6F0
  const C_YELLOW: [number, number, number] = [255, 255, 204]; // #FFFFCC
  const C_YELLOW_LIGHT: [number, number, number] = [255, 255, 240]; // #FFFFF0
  const C_GREEN_DARK: [number, number, number] = [222, 255, 222]; // #DEFFDE
  const C_GREEN_LIGHT: [number, number, number] = [240, 255, 240]; // #F0FFF0
  const C_GREEN_PALE: [number, number, number] = [245, 255, 245]; // #F5FFF5
  const C_WHITE: [number, number, number] = [255, 255, 255];
  const C_TEXT: [number, number, number] = [31, 18, 9];

  const baseFontSize = totalMatrixCols > 28 ? 6.2 : totalMatrixCols > 20 ? 6.8 : 7.5;

  // Build unified grid table matching rows 2..localRow so top summary block & outbound headers
  // align pixel-for-pixel across every column just like Classeur2!
  const bodyRows: CellDef[][] = [];

  const pctStr = (v: number | null, digits = 0) =>
    v === null ? "" : `${(v * 100).toFixed(digits)}%`;
  const numStr = (v: number | null, hideZero = false) => {
    if (v === null) return "";
    if (hideZero && v === 0) return "";
    return String(v);
  };

  // --- Row 2: Title Banner (Cols 0..8) + FLT# (Col 9) + Outbound Flight Codes ---
  const pdfModeLabel = matrix.mode === "FORECAST" ? "Prévisionnel" : "Réel";
  const row2: CellDef[] = [
    {
      content: sanitizePdfText(
        `ASKY AIRLINES:  Daily Connection Matrix at HUB ${matrix.station} (${pdfModeLabel})`
      ),
      colSpan: 9,
      styles: {
        fillColor: C_CREAM,
        textColor: C_BROWN,
        fontStyle: "bold",
        fontSize: Math.min(11, baseFontSize + 3),
        halign: "left",
        valign: "middle",
      },
    },
    {
      content: "FLT #",
      styles: {
        fillColor: C_BROWN,
        textColor: C_WHITE,
        fontStyle: "bold",
        halign: "center",
      },
    },
  ];
  for (const col of outboundCols) {
    const hasOffDate = !col.isKpOperated && Boolean(col.dateLabel);
    row2.push({
      content: sanitizePdfText(
        hasOffDate ? `${col.flightCode}\nDep. ${col.dateLabel}` : col.flightCode
      ),
      styles: {
        fillColor: col.isKpOperated ? C_WHITE : C_GREEN_DARK,
        textColor: C_TEXT,
        fontStyle: "bold",
        halign: "center",
        fontSize: hasOffDate ? Math.max(4.8, baseFontSize - 1.2) : undefined,
      },
    });
  }
  if (outboundCols.length === 0) {
    row2.push({ content: "", styles: { fillColor: C_WHITE } });
  }
  row2.push({ content: "", styles: { fillColor: C_WHITE } }); // LCL
  bodyRows.push(row2);

  // --- Row 3: Date (Col 0..1) + Cream Spacer (2..8) + TO: (9) + Destinations + LCL ---
  const row3: CellDef[] = [
    {
      content: sanitizePdfText(matrix.dateFormatted),
      colSpan: 2,
      styles: {
        fillColor: C_YELLOW,
        textColor: C_TEXT,
        fontStyle: "bold",
        halign: "center",
      },
    },
    {
      content: "",
      colSpan: 7,
      styles: { fillColor: C_CREAM },
    },
    {
      content: "TO:",
      styles: {
        fillColor: C_BLACK,
        textColor: C_WHITE,
        fontStyle: "bold",
        halign: "center",
      },
    },
  ];
  for (const col of outboundCols) {
    row3.push({
      content: sanitizePdfText(col.toStations),
      styles: {
        fillColor: col.isKpOperated ? C_WHITE : C_GREEN_LIGHT,
        textColor: C_TEXT,
        fontStyle: "bold",
        fontSize: Math.max(5.2, baseFontSize - 0.8),
        halign: "center",
        valign: "middle",
      },
    });
  }
  if (outboundCols.length === 0) {
    row3.push({ content: "", styles: { fillColor: C_WHITE } });
  }
  row3.push({
    content: "LCL",
    styles: {
      fillColor: C_WHITE,
      textColor: C_TEXT,
      fontStyle: "bold",
      halign: "center",
    },
  });
  bodyRows.push(row3);

  // --- Row 4: Cream + IN/OUT/TTL headers + STD ---
  const row4: CellDef[] = [
    { content: "", colSpan: 5, styles: { fillColor: C_CREAM } },
    { content: "IN", styles: { fillColor: C_CREAM, fontStyle: "bold" } },
    { content: "OUT", styles: { fillColor: C_CREAM, fontStyle: "bold" } },
    { content: "TTL", styles: { fillColor: C_CREAM, fontStyle: "bold" } },
    { content: "", styles: { fillColor: C_CREAM } },
    {
      content: "STD",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
  ];
  for (const col of outboundCols) {
    row4.push({
      content: col.std,
      styles: {
        fillColor: col.isKpOperated ? C_WHITE : C_YELLOW,
        textColor: C_TEXT,
      },
    });
  }
  if (outboundCols.length === 0) row4.push({ content: "" });
  row4.push({ content: "" });
  bodyRows.push(row4);

  // --- Row 5: Prepared by + AC KPIs + A/C ---
  const row5: CellDef[] = [
    { content: "", styles: { fillColor: C_CREAM } },
    {
      content: "Prepared by:",
      colSpan: 3,
      styles: { fillColor: C_CREAM, fontStyle: "bold", halign: "left" },
    },
    {
      content: "AC",
      styles: { fillColor: C_CREAM, fontStyle: "bold", halign: "right" },
    },
    {
      content: String(matrix.summary.inAc),
      styles: { fillColor: C_CREAM, fontStyle: "bold" },
    },
    {
      content: String(matrix.summary.outAc),
      styles: { fillColor: C_CREAM, fontStyle: "bold" },
    },
    {
      content: matrix.summary.ttlAc.toFixed(1),
      styles: { fillColor: C_CREAM, fontStyle: "bold" },
    },
    { content: "", styles: { fillColor: C_CREAM } },
    {
      content: "A/C",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
  ];
  for (const col of outboundCols) {
    row5.push({
      content: sanitizePdfText(col.aircraftReg),
      styles: {
        fillColor: C_YELLOW,
        textColor: C_TEXT,
        fontStyle: col.aircraftReg ? "bold" : "normal",
        fontSize: Math.max(5.0, baseFontSize - 1),
      },
    });
  }
  if (outboundCols.length === 0) row5.push({ content: "" });
  row5.push({ content: "" });
  bodyRows.push(row5);

  // --- Row 6: PreparedBy Input + seats KPIs + CAP ---
  const row6: CellDef[] = [
    { content: "", styles: { fillColor: C_CREAM } },
    {
      content: sanitizePdfText(options.preparedBy || ""),
      colSpan: 3,
      styles: { fillColor: C_YELLOW, textColor: C_TEXT, halign: "left" },
    },
    {
      content: "seats",
      styles: { fillColor: C_CREAM, fontStyle: "bold", halign: "right" },
    },
    {
      content: String(matrix.summary.inSeats),
      styles: { fillColor: C_CREAM, fontStyle: "bold" },
    },
    {
      content: String(matrix.summary.outSeats),
      styles: { fillColor: C_CREAM, fontStyle: "bold" },
    },
    {
      content: String(matrix.summary.ttlSeats),
      styles: { fillColor: C_CREAM, fontStyle: "bold" },
    },
    { content: "", styles: { fillColor: C_CREAM } },
    {
      content: "CAP",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
  ];
  for (const col of outboundCols) {
    row6.push({
      content: col.cap !== null ? String(col.cap) : "",
      styles: { fillColor: C_WHITE, textColor: C_TEXT },
    });
  }
  if (outboundCols.length === 0) row6.push({ content: "" });
  row6.push({ content: "" });
  bodyRows.push(row6);

  // --- Row 7: Cross-Checked by + pax KPIs + CNX + LCL total ---
  const row7: CellDef[] = [
    { content: "", styles: { fillColor: C_CREAM } },
    {
      content: "Cross-Checked by:",
      colSpan: 3,
      styles: { fillColor: C_CREAM, fontStyle: "bold", halign: "left" },
    },
    {
      content: "pax",
      styles: { fillColor: C_CREAM, fontStyle: "bold", halign: "right" },
    },
    {
      content: String(matrix.summary.inPax),
      styles: { fillColor: C_CREAM, fontStyle: "bold" },
    },
    {
      content: String(matrix.summary.outPax),
      styles: { fillColor: C_CREAM, fontStyle: "bold" },
    },
    {
      content: String(matrix.summary.ttlPax),
      styles: { fillColor: C_CREAM, fontStyle: "bold" },
    },
    { content: "", styles: { fillColor: C_CREAM } },
    {
      content: "CNX",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
  ];
  for (const col of outboundCols) {
    row7.push({
      content: numStr(col.cnx, true),
      styles: {
        fillColor: col.isKpOperated ? C_WHITE : C_GREEN_DARK,
        textColor: C_TEXT,
        fontStyle: "bold",
      },
    });
  }
  if (outboundCols.length === 0) row7.push({ content: "" });
  row7.push({
    content: String(matrix.summary.totalLocalInbound),
    styles: { fillColor: C_WHITE, textColor: C_TEXT, fontStyle: "bold" },
  });
  bodyRows.push(row7);

  // --- Row 8: CrossChecked Input + SF% KPIs + PAX ---
  const row8: CellDef[] = [
    { content: "", styles: { fillColor: C_CREAM } },
    {
      content: sanitizePdfText(options.crossCheckedBy || ""),
      colSpan: 3,
      styles: { fillColor: C_YELLOW, textColor: C_TEXT, halign: "left" },
    },
    {
      content: "SF%",
      styles: { fillColor: C_CREAM, fontStyle: "bold", halign: "right" },
    },
    {
      content: pctStr(matrix.summary.inSf, 0),
      styles: { fillColor: C_CREAM, fontStyle: "bold" },
    },
    {
      content: pctStr(matrix.summary.outSf, 0),
      styles: { fillColor: C_CREAM, fontStyle: "bold" },
    },
    {
      content: pctStr(matrix.summary.ttlSf, 1),
      styles: { fillColor: C_BLACK, textColor: C_WHITE, fontStyle: "bold" },
    },
    { content: "", styles: { fillColor: C_CREAM } },
    {
      content: "PAX",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
  ];
  for (const col of outboundCols) {
    row8.push({
      content: col.isKpOperated ? numStr(col.pax, false) : "",
      styles: { fillColor: C_WHITE, textColor: C_TEXT, fontStyle: "bold" },
    });
  }
  if (outboundCols.length === 0) row8.push({ content: "" });
  row8.push({ content: "" });
  bodyRows.push(row8);

  // --- Row 9: Bottom cream border + SF% ---
  const row9: CellDef[] = [
    { content: "", colSpan: 9, styles: { fillColor: C_CREAM } },
    {
      content: "SF%",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
  ];
  for (const col of outboundCols) {
    row9.push({
      content: col.isKpOperated ? pctStr(col.sf, 0) : "",
      styles: { fillColor: C_WHITE, textColor: C_TEXT, fontStyle: "bold" },
    });
  }
  if (outboundCols.length === 0) row9.push({ content: "" });
  row9.push({ content: "" });
  bodyRows.push(row9);

  // --- Row 10: Inbound Column Headers + Yellow Matrix Bar ---
  const row10: CellDef[] = [
    {
      content: "FLT#",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
    {
      content: "FROM:",
      styles: {
        fillColor: C_BLACK,
        textColor: C_WHITE,
        fontStyle: "bold",
        halign: "left",
      },
    },
    {
      content: "STA",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
    {
      content: "ETA",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
    {
      content: "A/C",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
    {
      content: "CAP",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
    {
      content: "CNX",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
    {
      content: "PAX",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
    {
      content: "SF%",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
    {
      content: "PARK",
      styles: { fillColor: C_BROWN, textColor: C_WHITE, fontStyle: "bold" },
    },
  ];
  for (let i = 0; i < Math.max(outboundCols.length, 1); i++) {
    row10.push({ content: "", styles: { fillColor: C_YELLOW } });
  }
  row10.push({ content: "", styles: { fillColor: C_WHITE } });
  bodyRows.push(row10);

  // --- Inbound Matrix Data Rows ---
  matrix.inboundRows.forEach((row, idx) => {
    const isPartner = !row.isKpOperated;
    const altYellow = idx % 2 === 0 ? C_YELLOW_LIGHT : C_YELLOW;
    const partnerGreen = idx % 2 === 0 ? C_GREEN_DARK : C_GREEN_LIGHT;
    const rowBaseBg = isPartner ? partnerGreen : C_WHITE;

    const hasOffDateIn = isPartner && Boolean(row.dateLabel);
    const rCells: CellDef[] = [
      {
        content: sanitizePdfText(
          hasOffDateIn ? `${row.flightCode}\nArr. ${row.dateLabel}` : row.flightCode
        ),
        styles: {
          fillColor: rowBaseBg,
          fontStyle: "bold",
          fontSize: hasOffDateIn ? Math.max(4.8, baseFontSize - 1.2) : undefined,
        },
      },
      {
        content: sanitizePdfText(row.fromStations),
        styles: { fillColor: rowBaseBg, halign: "left" },
      },
      {
        content: row.sta,
        styles: { fillColor: isPartner ? altYellow : C_WHITE },
      },
      {
        content: row.eta,
        styles: { fillColor: altYellow },
      },
      {
        content: sanitizePdfText(row.aircraftReg),
        styles: {
          fillColor: altYellow,
          fontStyle: row.aircraftReg ? "bold" : "normal",
          fontSize: Math.max(5.0, baseFontSize - 1),
        },
      },
      {
        content: row.isKpOperated && row.cap !== null ? String(row.cap) : "",
        styles: { fillColor: C_WHITE },
      },
      {
        content: numStr(row.cnx, true),
        styles: { fillColor: rowBaseBg, fontStyle: "bold" },
      },
      {
        content: row.isKpOperated ? numStr(row.pax, false) : "",
        styles: { fillColor: C_WHITE, fontStyle: "bold" },
      },
      {
        content: row.isKpOperated ? pctStr(row.sf, 0) : "",
        styles: { fillColor: C_WHITE, fontStyle: "bold" },
      },
      {
        content: sanitizePdfText(row.park),
        styles: { fillColor: altYellow },
      },
    ];

    for (const col of outboundCols) {
      const cnt = (matrix.cells[`${row.key}::${col.key}`] || []).length;
      const cellBg = isPartner
        ? partnerGreen
        : !col.isKpOperated
        ? idx % 2 === 0
          ? C_GREEN_PALE
          : C_GREEN_DARK
        : C_WHITE;
      rCells.push({
        content: cnt > 0 ? String(cnt) : "",
        styles: {
          fillColor: cellBg,
          fontStyle: cnt > 0 ? "bold" : "normal",
        },
      });
    }
    if (outboundCols.length === 0) rCells.push({ content: "" });

    rCells.push({
      content:
        row.isKpOperated && row.lclPax !== null
          ? numStr(row.lclPax, true)
          : "",
      styles: { fillColor: C_WHITE, fontStyle: "bold" },
    });

    bodyRows.push(rCells);
  });

  // --- Final LOCAL Row ---
  const localCells: CellDef[] = [
    { content: "", styles: { fillColor: C_CREAM } },
    {
      content: "LOCAL",
      styles: { fillColor: C_CREAM, fontStyle: "bold", halign: "left" },
    },
    { content: "", styles: { fillColor: C_CREAM } },
    { content: "", styles: { fillColor: C_CREAM } },
    { content: "", styles: { fillColor: C_CREAM } },
    { content: "", styles: { fillColor: C_CREAM } },
    {
      content: String(matrix.summary.totalLocalOutbound),
      styles: { fillColor: C_CREAM, fontStyle: "bold" },
    },
    { content: "", styles: { fillColor: C_CREAM } },
    { content: "", styles: { fillColor: C_CREAM } },
    { content: "", styles: { fillColor: C_CREAM } },
  ];
  for (const col of outboundCols) {
    localCells.push({
      content: col.isKpOperated ? numStr(col.localPax, true) : "",
      styles: { fillColor: C_CREAM, fontStyle: "bold" },
    });
  }
  if (outboundCols.length === 0) {
    localCells.push({ content: "", styles: { fillColor: C_CREAM } });
  }
  localCells.push({ content: "", styles: { fillColor: C_CREAM } });
  bodyRows.push(localCells);

  // Proportional column widths across usableWidth
  const outCount = Math.max(outboundCols.length, 1);
  const fltColW = 15.5;
  const fromColW = 24;
  const staW = 9.5;
  const etaW = 9.5;
  const acW = 13;
  const smallNumW = 9;
  const parkW = 11;
  const lclW = 9.5;
  const fixedSum =
    fltColW + fromColW + staW + etaW + acW + smallNumW * 4 + parkW + lclW;
  const outColW = Math.max(7.5, (usableWidth - fixedSum) / outCount);

  const columnStyles: Record<number, Partial<Styles>> = {
    0: { cellWidth: fltColW },
    1: { cellWidth: fromColW },
    2: { cellWidth: staW },
    3: { cellWidth: etaW },
    4: { cellWidth: acW },
    5: { cellWidth: smallNumW },
    6: { cellWidth: smallNumW },
    7: { cellWidth: smallNumW },
    8: { cellWidth: smallNumW },
    9: { cellWidth: parkW },
  };
  for (let i = 0; i < outCount; i++) {
    columnStyles[10 + i] = { cellWidth: outColW };
  }
  columnStyles[10 + outCount] = { cellWidth: lclW };

  autoTable(doc, {
    startY: 8,
    margin: { left: margin, right: margin, top: 8, bottom: 10 },
    body: bodyRows,
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: baseFontSize,
      textColor: C_TEXT,
      cellPadding: { top: 1.1, right: 0.9, bottom: 1.1, left: 0.9 },
      lineColor: [184, 169, 154],
      lineWidth: 0.15,
      halign: "center",
      valign: "middle",
    },
    columnStyles,
    didParseCell: (data) => {
      if (Array.isArray(data.cell.text)) {
        data.cell.text = data.cell.text.map((line) => sanitizePdfText(line));
      }
    },
  });

  const pdfModeTag = matrix.mode === "FORECAST" ? "PREVISIONNEL" : "REEL";
  doc.save(`ASKY_Connection_Matrix_${matrix.station}_${matrix.dateKey}_${pdfModeTag}.pdf`);
}
