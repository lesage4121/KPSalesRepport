/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { createPortal } from "react-dom";
import { Plane } from "lucide-react";
import { useLanguage } from "../../context/LanguageContext";

interface PageLoaderProps {
  variant?: "fullscreen" | "contained" | "compact";
  label?: string;
  sublabel?: string;
  className?: string;
}

export const PageLoader: React.FC<PageLoaderProps> = ({
  variant = "contained",
  label,
  sublabel,
  className = "",
}) => {
  const { pick } = useLanguage();

  const resolvedLabel =
    label || pick("Chargement de la page...", "Loading page...");
  const resolvedSublabel =
    sublabel ||
    pick("Préparation des composants et données", "Preparing components and data");

  const containerClasses =
    variant === "fullscreen"
      ? "fixed inset-y-0 right-0 left-0 z-[35] flex items-center justify-center p-6 bg-[#FAF7F2]/92 dark:bg-[#140B05]/92 backdrop-blur-sm"
      : variant === "compact"
      ? "min-h-[240px] w-full flex items-center justify-center p-6 rounded-2xl bg-white/75 dark:bg-[#1F1209]/75 border border-[#E6D7C3] dark:border-[#4C2812]"
      : "min-h-[55vh] w-full flex items-center justify-center p-6 rounded-3xl bg-white/70 dark:bg-[#1F1209]/70 border border-[#E6D7C3]/80 dark:border-[#4C2812]/80 backdrop-blur-xs";

  const content = (
    <div
      role="status"
      aria-live="polite"
      aria-label={resolvedLabel}
      className={`${containerClasses} ${className}`}
    >
      <div className="flex flex-col items-center text-center gap-4">
        <div className="relative w-16 h-16 flex items-center justify-center">
          {/* Soft ambient glow */}
          <div className="absolute inset-0 rounded-full bg-[#E89C1D]/20 dark:bg-[#F7BA42]/15 blur-md animate-pulse" />

          {/* Outer ASKY primary spinner ring */}
          <div className="absolute inset-0 rounded-full border-[3px] border-[#E6D7C3] dark:border-[#4C2812] border-t-[#E89C1D] border-r-[#4C2812] dark:border-t-[#F7BA42] dark:border-r-[#E89C1D] animate-spin" />

          {/* Inner counter-rotating gold accent ring */}
          <div
            className="absolute inset-2 rounded-full border-[2.5px] border-transparent border-b-[#E89C1D] dark:border-b-[#F7BA42] border-l-[#8C5214] dark:border-l-[#DECAB1]/70 animate-spin"
            style={{ animationDirection: "reverse", animationDuration: "0.95s" }}
          />

          {/* Centered brand emblem */}
          <div className="w-8 h-8 rounded-full bg-[#321B0A] dark:bg-[#2A180D] border border-[#4C2812] dark:border-[#5C351B] flex items-center justify-center shadow-xs">
            <Plane className="w-4 h-4 text-[#F7BA42]" />
          </div>
        </div>

        <div className="space-y-1">
          <p className="text-sm font-extrabold text-[#321B0A] dark:text-[#FAF7F2] tracking-tight">
            {resolvedLabel}
          </p>
          {variant !== "compact" && (
            <p className="text-xs font-medium text-[#6E472B] dark:text-[#DECAB1]">
              {resolvedSublabel}
            </p>
          )}
        </div>
      </div>
    </div>
  );

  if (variant === "fullscreen" && typeof document !== "undefined") {
    return createPortal(content, document.body);
  }

  return content;
};
