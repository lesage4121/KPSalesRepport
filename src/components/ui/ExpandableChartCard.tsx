/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileDown, FileSpreadsheet, Maximize2, X } from "lucide-react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { sanitizePdfText } from "../../utils/emdPdfExport";

interface ExpandableChartCardProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  headerRight?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  expandedHeightClassName?: string;
  modalMaxWidthClassName?: string;
  variant?: "asky" | "slate";
  expandLabel?: string;
  closeLabel?: string;
  expandedDetails?: React.ReactNode;
  children: (isExpanded: boolean) => React.ReactNode;
}

function sanitizeExportSlug(raw: string): string {
  const cleaned = (raw || "tableau")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
  return cleaned || "tableau";
}

function cloneAndSanitizeTableForPdf(tbl: HTMLTableElement): HTMLTableElement {
  const cloned = tbl.cloneNode(true) as HTMLTableElement;
  const walker = document.createTreeWalker(cloned, NodeFilter.SHOW_TEXT);
  let node: Node | null = walker.nextNode();
  while (node) {
    if (node.nodeValue) {
      node.nodeValue = sanitizePdfText(node.nodeValue);
    }
    node = walker.nextNode();
  }
  return cloned;
}

function sanitizeWorksheetUnicodeSpaces(ws: XLSX.WorkSheet): void {
  Object.keys(ws).forEach((key) => {
    if (key.startsWith("!")) return;
    const cell = ws[key] as XLSX.CellObject | undefined;
    if (!cell || cell.t !== "s" || typeof cell.v !== "string") return;
    cell.v = cell.v.replace(/[\u202F\u00A0]/g, " ");
    if (typeof cell.w === "string") {
      cell.w = cell.w.replace(/[\u202F\u00A0]/g, " ");
    }
  });
}

/**
 * Wraps any chart card with a lightweight inline preview and a lazy portal modal
 * when clicked/expanded so full untruncated labels, legends, and tables appear cleanly.
 */
export const ExpandableChartCard: React.FC<ExpandableChartCardProps> = ({
  title,
  icon,
  headerRight,
  footer,
  className,
  bodyClassName = "",
  expandedHeightClassName,
  modalMaxWidthClassName = "max-w-[96vw] xl:max-w-[1440px]",
  variant = "slate",
  expandLabel = "Agrandir",
  closeLabel = "Fermer",
  expandedDetails,
  children,
}) => {
  const [isExpanded, setIsExpanded] = useState(false);
  const [hasTables, setHasTables] = useState(false);
  const modalBodyRef = useRef<HTMLDivElement | null>(null);
  const modalTitleRef = useRef<HTMLHeadingElement | null>(null);

  const resolvedExpandedHeightClass =
    expandedHeightClassName ||
    (expandedDetails
      ? "h-[48vh] min-h-[360px]"
      : "h-[70vh] min-h-[440px]");

  useEffect(() => {
    if (!isExpanded) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsExpanded(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isExpanded]);

  useEffect(() => {
    if (!isExpanded) {
      setHasTables(false);
      return;
    }
    const container = modalBodyRef.current;
    if (!container) return;

    const checkTables = () => {
      setHasTables(container.querySelectorAll("table").length > 0);
    };
    checkTables();

    const observer = new MutationObserver(checkTables);
    observer.observe(container, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [isExpanded, expandedDetails]);

  const handleExportExcel = () => {
    const container = modalBodyRef.current;
    if (!container) return;
    const tables = Array.from(container.querySelectorAll("table")) as HTMLTableElement[];
    if (tables.length === 0) return;

    const wb = XLSX.utils.book_new();
    tables.forEach((tbl, idx) => {
      const sanitizedTbl = cloneAndSanitizeTableForPdf(tbl);
      const ws = XLSX.utils.table_to_sheet(sanitizedTbl);
      sanitizeWorksheetUnicodeSpaces(ws);
      const sheetName = `Tableau ${idx + 1}`.slice(0, 31);
      XLSX.utils.book_append_sheet(wb, ws, sheetName);
    });
    const baseTitle = modalTitleRef.current?.textContent || "dashboard_export";
    XLSX.writeFile(wb, `${sanitizeExportSlug(baseTitle)}.xlsx`);
  };

  const handleExportPdf = () => {
    const container = modalBodyRef.current;
    if (!container) return;
    const tables = Array.from(container.querySelectorAll("table")) as HTMLTableElement[];
    if (tables.length === 0) return;

    const baseTitle = (modalTitleRef.current?.textContent || "ASKY Operations").trim();
    const doc = new jsPDF({
      orientation: "landscape",
      unit: "mm",
      format: "a4",
    });

    doc.setFontSize(13);
    doc.setTextColor(76, 40, 18);
    doc.text(sanitizePdfText(baseTitle), 14, 14);

    tables.forEach((tbl, idx) => {
      const prevFinalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY;
      const startY = idx === 0 ? 20 : (prevFinalY ? prevFinalY + 10 : 20);
      const sanitizedTbl = cloneAndSanitizeTableForPdf(tbl);
      autoTable(doc, {
        html: sanitizedTbl,
        startY,
        theme: "grid",
        styles: {
          fontSize: 7.5,
          cellPadding: 2,
          overflow: "linebreak",
        },
        headStyles: {
          fillColor: [76, 40, 18],
          textColor: [247, 186, 66],
          fontStyle: "bold",
        },
        alternateRowStyles: {
          fillColor: [250, 247, 242],
        },
        didParseCell: (data) => {
          if (Array.isArray(data.cell.text)) {
            data.cell.text = data.cell.text.map((line) => sanitizePdfText(line));
          }
        },
      });
    });

    doc.save(`${sanitizeExportSlug(baseTitle)}.pdf`);
  };

  const isAsky = variant === "asky";
  const defaultCardClass = isAsky
    ? "bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-5 shadow-xs flex flex-col gap-3"
    : "bg-white dark:bg-[#1F1209] rounded-2xl border border-slate-200 dark:border-[#4C2812] shadow-sm p-5 flex flex-col gap-3";

  const titleClass = isAsky
    ? "text-sm font-extrabold text-[#4C2812] dark:text-[#F7BA42]"
    : "text-sm font-bold text-slate-900 dark:text-[#FAF7F2]";

  const btnClass = isAsky
    ? "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#2A180D] text-[#4C2812] dark:text-[#F7BA42] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2112] transition-colors cursor-pointer whitespace-nowrap shrink-0"
    : "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-slate-200 dark:border-[#4C2812] bg-slate-50 dark:bg-[#2A180D] text-slate-600 dark:text-[#DECAB1] hover:bg-slate-100 dark:hover:bg-[#3A2112] hover:text-slate-900 dark:hover:text-[#F7BA42] transition-colors cursor-pointer whitespace-nowrap shrink-0";

  const handlePreviewClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, select, input")) return;
    setIsExpanded(true);
  };

  return (
    <>
      <div className={className || defaultCardClass}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {icon && <div className="shrink-0">{icon}</div>}
            <div className="min-w-0">
              <div className={titleClass}>{title}</div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {headerRight}
            <button
              type="button"
              onClick={() => setIsExpanded(true)}
              className={btnClass}
              title={expandLabel}
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span>{expandLabel}</span>
            </button>
          </div>
        </div>

        <div
          onClick={handlePreviewClick}
          title={expandLabel}
          className={`group relative cursor-zoom-in rounded-xl transition-colors ${bodyClassName}`}
        >
          {children(false)}
        </div>

        {footer && <div className="pt-1">{footer}</div>}
      </div>

      {isExpanded &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[95] flex items-center justify-center p-2 sm:p-5 bg-black/65 backdrop-blur-xs"
            onClick={() => setIsExpanded(false)}
          >
            <div
              className={`w-full ${modalMaxWidthClassName} max-h-[95vh] overflow-y-auto rounded-2xl border shadow-2xl p-5 sm:p-6 flex flex-col gap-4 ${
                isAsky
                  ? "bg-white dark:bg-[#1F1209] border-[#E6D7C3] dark:border-[#4C2812]"
                  : "bg-white dark:bg-[#1F1209] border-slate-200 dark:border-[#4C2812]"
              }`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-[#4C2812]">
                <div className="flex items-center gap-2.5 min-w-0">
                  {icon && <div className="shrink-0">{icon}</div>}
                  <div className="min-w-0">
                    <h3
                      ref={modalTitleRef}
                      className={`text-base sm:text-lg font-extrabold ${
                        isAsky
                          ? "text-[#4C2812] dark:text-[#F7BA42]"
                          : "text-slate-900 dark:text-[#FAF7F2]"
                      }`}
                    >
                      {title}
                    </h3>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {headerRight}
                  {hasTables && (
                    <>
                      <button
                        type="button"
                        onClick={handleExportExcel}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border border-emerald-600/30 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors cursor-pointer whitespace-nowrap"
                        title="Télécharger les tableaux en Excel (.xlsx)"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>Excel</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleExportPdf}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold border border-rose-600/30 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors cursor-pointer whitespace-nowrap"
                        title="Télécharger les tableaux en PDF (.pdf)"
                      >
                        <FileDown className="w-3.5 h-3.5" />
                        <span>PDF</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsExpanded(false)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
                      isAsky
                        ? "bg-[#4C2812] text-[#F7BA42] border-[#4C2812] hover:bg-[#321B0A]"
                        : "bg-slate-900 dark:bg-[#E89C1D] text-white dark:text-[#1F1209] border-slate-900 dark:border-[#E89C1D] hover:opacity-90"
                    }`}
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>{closeLabel}</span>
                  </button>
                </div>
              </div>

              <div ref={modalBodyRef} className="flex flex-col gap-4">
                <div className={`w-full ${resolvedExpandedHeightClass}`}>
                  {children(true)}
                </div>

                {expandedDetails && (
                  <div className="pt-3 border-t border-slate-200 dark:border-[#4C2812]">
                    {expandedDetails}
                  </div>
                )}
              </div>

              {footer && (
                <div className="pt-2 border-t border-slate-100 dark:border-[#321B0A]">
                  {footer}
                </div>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
