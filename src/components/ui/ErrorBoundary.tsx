/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface ErrorBoundaryProps {
  children: React.ReactNode;
  title?: string;
  description?: string;
  retryLabel?: string;
  onReset?: () => void;
  resetLabel?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "",
    };
  }

  componentDidCatch(error: Error): void {
    console.error("UI ErrorBoundary caught an error:", error);
  }

  private handleRetry = () => {
    this.setState({ hasError: false, message: "" });
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const {
      title = "Impossible d'afficher cette section",
      description = "Une erreur inattendue est survenue pendant le chargement de cette vue. Vous pouvez réessayer sans perdre vos données.",
      retryLabel = "Réessayer",
      onReset,
      resetLabel = "Retour à la vue d'ensemble",
    } = this.props;

    return (
      <div className="min-h-[260px] w-full flex items-center justify-center p-6 rounded-2xl bg-white dark:bg-[#1F1209] border border-rose-200 dark:border-rose-900/60 shadow-xs">
        <div className="max-w-md text-center space-y-3">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h4 className="text-sm font-extrabold text-[#321B0A] dark:text-[#FAF7F2]">
            {title}
          </h4>
          <p className="text-xs text-[#6E472B] dark:text-[#DECAB1] leading-relaxed">
            {description}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleRetry}
              className="px-3.5 py-2 rounded-xl bg-[#4C2812] hover:bg-[#321B0A] dark:bg-[#E89C1D] dark:hover:bg-[#d98e14] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{retryLabel}</span>
            </button>
            {onReset && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, message: "" });
                  onReset();
                }}
                className="px-3.5 py-2 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[#4C2812] dark:text-[#F7BA42] text-xs font-semibold cursor-pointer transition hover:bg-[#E89C1D]/15"
              >
                {resetLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
