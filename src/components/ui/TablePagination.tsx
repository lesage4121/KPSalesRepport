/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import { useLanguage } from "../../context/LanguageContext";

interface TablePaginationProps {
  currentPage: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  itemLabel?: string;
  pageSizeOptions?: number[];
}

export const TablePagination: React.FC<TablePaginationProps> = ({
  currentPage,
  totalItems,
  pageSize,
  onPageChange,
  onPageSizeChange,
  itemLabel,
  pageSizeOptions = [25, 50, 100, 200],
}) => {
  const { locale, pick } = useLanguage();

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = totalItems === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const endIdx = Math.min(totalItems, safePage * pageSize);

  const pageNumbers = React.useMemo<(number | "ellipsis")[]>(() => {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const pages: (number | "ellipsis")[] = [1];
    const left = Math.max(2, safePage - 1);
    const right = Math.min(totalPages - 1, safePage + 1);

    if (left > 2) pages.push("ellipsis");
    for (let p = left; p <= right; p++) {
      pages.push(p);
    }
    if (right < totalPages - 1) pages.push("ellipsis");
    pages.push(totalPages);
    return pages;
  }, [totalPages, safePage]);

  if (totalItems === 0) return null;

  return (
    <div className="px-4 py-3 border-t border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
      <div className="flex flex-wrap items-center gap-3 text-[#6E472B] dark:text-[#DECAB1] font-mono">
        <span>
          <strong className="text-[#321B0A] dark:text-[#FAF7F2]">
            {startIdx.toLocaleString(locale)}–{endIdx.toLocaleString(locale)}
          </strong>{" "}
          / {totalItems.toLocaleString(locale)}
          {itemLabel ? ` ${itemLabel}` : ""}
        </span>

        <label className="inline-flex items-center gap-1.5 font-sans">
          <span>{pick("Par page :", "Per page:")}</span>
          <select
            value={pageSize}
            onChange={(e) => {
              onPageSizeChange(Number(e.target.value));
              onPageChange(1);
            }}
            className="px-2 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] font-mono font-bold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer"
          >
            {pageSizeOptions.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </label>
      </div>

      {totalPages > 1 && (
        <div className="flex flex-wrap items-center gap-1 font-mono">
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(1)}
            className="p-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-[#4C2812] dark:text-[#F7BA42] hover:bg-[#E89C1D]/15 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
            title={pick("Première page", "First page")}
          >
            <ChevronsLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            className="p-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-[#4C2812] dark:text-[#F7BA42] hover:bg-[#E89C1D]/15 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
            title={pick("Page précédente", "Previous page")}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          {pageNumbers.map((item, idx) =>
            item === "ellipsis" ? (
              <span
                key={`el-${idx}`}
                className="px-1.5 text-[#8C5214] dark:text-[#DECAB1]"
              >
                …
              </span>
            ) : (
              <button
                key={item}
                type="button"
                onClick={() => onPageChange(item)}
                className={`min-w-[28px] h-7 px-2 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  item === safePage
                    ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] shadow-xs"
                    : "border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-[#4C2812] dark:text-[#DECAB1] hover:bg-[#E89C1D]/15"
                }`}
              >
                {item}
              </button>
            )
          )}

          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            className="p-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-[#4C2812] dark:text-[#F7BA42] hover:bg-[#E89C1D]/15 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
            title={pick("Page suivante", "Next page")}
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(totalPages)}
            className="p-1.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-[#4C2812] dark:text-[#F7BA42] hover:bg-[#E89C1D]/15 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
            title={pick("Dernière page", "Last page")}
          >
            <ChevronsRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
