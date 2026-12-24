/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  Luggage,
  X,
} from "lucide-react";
import { EmdDocumentDetail } from "../../../types";
import {
  BagItemAuditRow,
  computePassengerDynamicCompliance,
} from "../../../utils/baggageAudit";
import {
  classifyEmdBaggagePieces,
  formatEmdMonetaryValue,
  formatEmdRouteCouponLabel,
  formatFopMethodLabel,
  getEmdIssuanceInfo,
  getEmdStatusBadge,
  normalizeEmdNumber,
  parseBaggageUnitWeightKg,
  summarizeBaggageAncillariesForEmd,
} from "../../../utils/emdAudit";
import { useLanguage } from "../../../context/LanguageContext";
import { useAgentDirectory } from "../../../utils/agentDirectory";
import { BabyBottleIcon } from "../BabyBottleIcon";

interface BagDetailDrawerProps {
  activeSelectedRow: BagItemAuditRow;
  scopedBagRows: BagItemAuditRow[];
  emdDetailsMap: Record<string, EmdDocumentDetail>;
  copiedBagTag: string | null;
  onCopyBagTag: (tag: string) => void;
  onSelectBag: (id: string) => void;
  onClose: () => void;
}

export const BagDetailDrawer: React.FC<BagDetailDrawerProps> = ({
  activeSelectedRow,
  scopedBagRows,
  emdDetailsMap,
  copiedBagTag,
  onCopyBagTag,
  onSelectBag,
  onClose,
}) => {
  const { locale, pick } = useLanguage();
  const { resolveAgentName } = useAgentDirectory();

  const pax = activeSelectedRow.pax;
  const bag = activeSelectedRow.bag;
  const rec = activeSelectedRow.reconciled;

  const paxDest = (
    activeSelectedRow.paxDestination ||
    activeSelectedRow.destination ||
    ""
  ).toUpperCase();
  const bagDest = (
    activeSelectedRow.bagDestination ||
    bag.destination ||
    activeSelectedRow.destination ||
    ""
  ).toUpperCase();
  const isDestMismatch = Boolean(paxDest && bagDest && paxDest !== bagDest);

  const dynamicInfo = useMemo(
    () => computePassengerDynamicCompliance(pax, rec, emdDetailsMap),
    [pax, rec, emdDetailsMap]
  );

  const dossierEmds = dynamicInfo.emdNumbers;

  const emdItemsWithQty = useMemo(() => {
    return dossierEmds.map((cleanEmd) => {
      const detail = emdDetailsMap[cleanEmd];
      const matchingAnc = (pax.ancillaries || []).filter(
        (a) => normalizeEmdNumber(a.emdNumber) === cleanEmd
      );
      const ancSummary = summarizeBaggageAncillariesForEmd(matchingAnc);

      let purchasedExcessQty = 0;
      let paidWeightKg = 0;
      let unitWeightsKg: number[] = [];
      let segmentsCount = ancSummary.segmentsCount;
      let journeyLabel = ancSummary.journeyLabel;

      if (detail) {
        const cls = classifyEmdBaggagePieces(detail);
        if (cls.isExcessBaggage) {
          const detailQty = cls.pieces32kg + cls.pieces23kg + cls.specialBagPieces;
          const useAncQty = (detail.coupons || []).length === 0 && ancSummary.qty > 0;
          purchasedExcessQty = useAncQty ? ancSummary.qty : detailQty;
          paidWeightKg =
            cls.excessWeightKg > 0 ? cls.excessWeightKg : ancSummary.paidWeightKg;
          unitWeightsKg =
            cls.unitWeightsKg.length > 0
              ? cls.unitWeightsKg
              : ancSummary.unitWeightsKg;
          segmentsCount = cls.segmentsCount || ancSummary.segmentsCount;
          journeyLabel = cls.journeyLabel || ancSummary.journeyLabel;
        }
      } else if (ancSummary.qty > 0) {
        purchasedExcessQty = ancSummary.qty;
        paidWeightKg = ancSummary.paidWeightKg;
        unitWeightsKg = ancSummary.unitWeightsKg;
      }

      return {
        cleanEmd,
        detail,
        matchingAnc,
        purchasedExcessQty,
        paidWeightKg,
        unitWeightsKg,
        segmentsCount,
        journeyLabel,
      };
    });
  }, [dossierEmds, emdDetailsMap, pax.ancillaries]);

  const totalEmdExcessQty = dynamicInfo.emdExcessQty;
  const totalEmdExcessWeightKg = dynamicInfo.emdExcessWeightKg;
  const excessRequired = dynamicInfo.excessRequired;
  const hasDiscrepancy = dynamicInfo.hasEmdDiscrepancy;
  const isCoveredMatch =
    excessRequired > 0 && totalEmdExcessQty >= excessRequired && !hasDiscrepancy;

  return (
    <div className="fixed inset-0 z-50 bg-[#321B0A]/50 dark:bg-black/70 backdrop-blur-xs flex justify-end animate-in fade-in duration-200">
      <div className="bg-white dark:bg-[#1F1209] w-full max-w-2xl h-full border-l border-[#E6D7C3] dark:border-[#4C2812] shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-right duration-300">
        {/* Drawer Header */}
        <div className="px-6 py-4 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center flex-wrap gap-2 text-xs font-mono text-[#6E472B] dark:text-[#DECAB1]">
              <span className="font-bold text-[#4C2812] dark:text-[#F7BA42] inline-flex items-center gap-1.5">
                <Luggage className="w-4 h-4 text-[#E89C1D]" />
                {activeSelectedRow.flightLabel} · {activeSelectedRow.origin} →{" "}
                {paxDest || activeSelectedRow.destination} ({activeSelectedRow.date})
              </span>
              {pax.pnr && (
                <span className="px-2 py-0.5 rounded bg-[#F7BA42] text-[#1F1209] font-black text-[11px]">
                  PNR: {pax.pnr}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 mt-1.5">
              <h3
                className={`text-lg font-extrabold font-mono ${
                  bag.isCancelled
                    ? "text-rose-700 dark:text-rose-300"
                    : "text-[#321B0A] dark:text-[#FAF7F2]"
                }`}
              >
                {bag.carrier || "KP"} {activeSelectedRow.bagTag}
              </h3>

              <button
                type="button"
                onClick={() => onCopyBagTag(activeSelectedRow.bagTag)}
                className="p-1 rounded-md hover:bg-[#E89C1D]/20 text-[#6E472B] dark:text-[#DECAB1] cursor-pointer"
              >
                {copiedBagTag === activeSelectedRow.bagTag ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>

              {bag.isCancelled && (
                <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-black text-[10px]">
                  CXLD
                </span>
              )}
              {bag.isVolSep && (
                <span className="px-2 py-0.5 rounded bg-amber-500 text-[#1F1209] font-black text-[10px]">
                  VOLSEP
                </span>
              )}
              {bag.isPriority && (
                <span className="px-2 py-0.5 rounded bg-sky-600 text-white font-black text-[10px]">
                  PRIORITY
                </span>
              )}
              {bag.isExcessMarked && !bag.isCancelled && (
                <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-black text-[10px]">
                  {pick("EXCÈS", "EXCESS")}
                </span>
              )}
              {isDestMismatch && (
                <span className="px-2 py-0.5 rounded bg-amber-500 text-[#1F1209] font-black text-[10px]">
                  {pick("ÉCART DEST.", "DEST MISMATCH")}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#E89C1D]/20 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs font-mono">
          {/* Destination Mismatch Alert Banner */}
          {isDestMismatch && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 font-sans flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <div className="text-xs">
                <strong className="font-bold">
                  {pick(
                    "Écart de destination détecté",
                    "Destination mismatch detected"
                  )}
                </strong>{" "}
                —{" "}
                {pick(
                  `Le passager va vers ${paxDest}, mais ce bagage est étiqueté vers ${bagDest}.`,
                  `Passenger travels to ${paxDest}, but this bag is tagged to ${bagDest}.`
                )}
              </div>
            </div>
          )}

          {/* 1. Cohesive Bag & Passenger Details */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 bg-[#FAF7F2] dark:bg-[#28170C] p-4 rounded-xl border border-[#E6D7C3] dark:border-[#4C2812]">
            <div className="col-span-2 sm:col-span-3">
              <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                {pick("Passager", "Passenger")}
              </div>
              <div className="font-sans font-bold text-sm text-[#321B0A] dark:text-[#FAF7F2] mt-0.5 flex flex-wrap items-center gap-1.5">
                <span>{pax.fullNameDisplay}</span>
                {pax.hasInfant && (
                  <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 font-mono text-[10px] font-bold inline-flex items-center gap-1">
                    <BabyBottleIcon className="w-3.5 h-3.5" variant="blue" />
                    INF
                  </span>
                )}
                {pax.isWebCheckin && (
                  <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 font-mono text-[10px] font-bold">
                    WB
                  </span>
                )}
              </div>
            </div>

            <div>
              <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                {pick("Siège / Cabine", "Seat / Cabin")}
              </div>
              <div className="font-bold text-sm text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                {pax.seat || "—"} · {pax.cabinClass}
              </div>
            </div>

            <div>
              <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                {pick("Poids Bagage", "Bag Weight")}
              </div>
              <div
                className={`font-bold text-sm mt-0.5 ${
                  bag.isCancelled
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-[#321B0A] dark:text-[#FAF7F2]"
                }`}
              >
                {bag.hasMissingWeight ? "N/D" : `${bag.weight} kg`}
              </div>
            </div>

            <div>
              <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                Pax Dest
              </div>
              <div className="font-bold text-sm text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                {paxDest || "—"}
              </div>
            </div>

            <div>
              <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                Bag Dest
              </div>
              <div
                className={`font-bold text-sm mt-0.5 ${
                  isDestMismatch
                    ? "text-amber-700 dark:text-amber-300"
                    : "text-[#8C5214] dark:text-[#F7BA42]"
                }`}
              >
                {bagDest || "—"}
              </div>
            </div>

            <div>
              <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                {pick("Actifs / Franchise", "Active / Allowance")}
              </div>
              <div className="font-bold text-sm text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                {rec.activeBagsCount}/{pax.allowedBagsCount} pcs ·{" "}
                {rec.activeTotalWeight}/{pax.allowedTotalWeight} kg
              </div>
            </div>

            <div className="col-span-2 sm:col-span-4 pt-2 border-t border-[#E6D7C3]/70 dark:border-[#4C2812]">
              <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                {pick("Routing complet", "Complete Routing")}
              </div>
              <div className="font-bold text-xs text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                {activeSelectedRow.fullRouting ||
                  `${activeSelectedRow.origin} → ${bagDest || paxDest}`}
              </div>
            </div>

            <div className="col-span-2 sm:col-span-4 pt-2 border-t border-[#E6D7C3]/70 dark:border-[#4C2812] flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                  {pick("Enregistrement", "Check-in")}
                </div>
                <div
                  className="font-bold text-xs text-[#321B0A] dark:text-[#FAF7F2] mt-0.5"
                  title={bag.checkinAgent || ""}
                >
                  {bag.checkinAgent
                    ? `${bag.checkinStation || activeSelectedRow.origin} (${resolveAgentName({
                        compositeCode: bag.checkinAgent,
                        station: bag.checkinStation || activeSelectedRow.origin,
                      })}) · ${bag.checkinTime || ""} ${bag.checkinDate || ""}`.trim()
                    : `${activeSelectedRow.origin} · ${pick("Manifeste DCS", "DCS Manifest")}`}
                </div>
              </div>

              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-sans font-bold text-[11px] ${
                  bag.isCancelled
                    ? "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                    : dynamicInfo.compliance === "ECART_NON_COUVERT"
                    ? "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                    : dynamicInfo.compliance === "COUVERT_EMD"
                    ? "bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300"
                    : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                }`}
              >
                {bag.isCancelled
                  ? pick(
                      "Supprimé (exclu des calculs)",
                      "Cancelled (excluded from totals)"
                    )
                  : dynamicInfo.compliance === "ECART_NON_COUVERT"
                  ? pick("Écart sans EMD", "Uncovered Excess")
                  : dynamicInfo.compliance === "COUVERT_EMD"
                  ? pick("Couvert EMD", "EMD Covered")
                  : pick("Conforme Franchise", "Compliant")}
              </span>
            </div>

            {bag.excessReason && !bag.isCancelled && (
              <div className="col-span-2 sm:col-span-4 pt-2 border-t border-[#E6D7C3]/70 dark:border-[#4C2812] text-rose-700 dark:text-rose-300 font-sans font-bold">
                {bag.excessReason}
              </div>
            )}
          </div>

          {/* 2. All Bags on Same Dossier with Excess Count */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-sans font-bold text-xs text-[#4C2812] dark:text-[#F7BA42] uppercase tracking-wider flex items-center gap-1.5">
                <Luggage className="w-3.5 h-3.5" />
                <span>
                  {pick(
                    `Bagages du dossier (${rec.bags.length})`,
                    `Bags on Dossier (${rec.bags.length})`
                  )}
                </span>
              </div>

              <span
                className={`px-2.5 py-0.5 rounded font-sans font-bold text-[11px] ${
                  rec.excessMarkedCount > 0
                    ? "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-300 dark:border-rose-800"
                    : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                }`}
              >
                {rec.excessMarkedCount}{" "}
                {pick(
                  rec.excessMarkedCount > 1 ? "excédents" : "excédent",
                  rec.excessMarkedCount > 1 ? "excess bags" : "excess bag"
                )}
                {rec.excessMarkedWeight > 0
                  ? ` (${rec.excessMarkedWeight} kg)`
                  : ""}
              </span>
            </div>

            <div className="space-y-2">
              {rec.bags.map((b, i) => {
                const isCurrent = b.tag === activeSelectedRow.bagTag;
                const matchRow = scopedBagRows.find(
                  (r) =>
                    r.flightId === activeSelectedRow.flightId &&
                    r.pax.id === pax.id &&
                    r.bagTag === b.tag
                );
                const itemBagDest = (b.destination || "").toUpperCase();
                const itemDiff = Boolean(paxDest && itemBagDest && paxDest !== itemBagDest);
                return (
                  <div
                    key={`${b.tag}-${i}`}
                    onClick={() => {
                      if (matchRow) onSelectBag(matchRow.id);
                    }}
                    className={`p-3 rounded-xl border space-y-1.5 transition ${
                      matchRow ? "cursor-pointer" : ""
                    } ${isCurrent ? "ring-2 ring-[#E89C1D]" : ""} ${
                      b.isCancelled
                        ? "bg-rose-50 dark:bg-rose-950/40 border-rose-500 text-rose-800 dark:text-rose-200"
                        : b.isExcessMarked
                        ? "bg-amber-50 dark:bg-amber-950/30 border-amber-400"
                        : "bg-[#FAF7F2] dark:bg-[#28170C] border-[#E6D7C3] dark:border-[#4C2812]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`font-bold text-sm ${
                            b.isCancelled
                              ? "text-rose-700 dark:text-rose-300"
                              : "text-[#321B0A] dark:text-[#FAF7F2]"
                          }`}
                        >
                          {b.carrier || "KP"} {b.tag}
                        </span>
                        <span
                          className={`font-bold ${
                            b.isCancelled
                              ? "text-rose-700 dark:text-rose-300"
                              : "text-[#4C2812] dark:text-[#F7BA42]"
                          }`}
                        >
                          {b.hasMissingWeight ? "N/D" : `${b.weight} KG`}
                        </span>
                        {b.destination && (
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                              itemDiff
                                ? "bg-amber-100 text-amber-900 dark:bg-amber-950/70 dark:text-amber-300 border-amber-400"
                                : "bg-white/80 dark:bg-[#1F1209] border-[#E6D7C3] dark:border-[#4C2812]"
                            }`}
                          >
                            → {b.destination}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {b.isCancelled && (
                          <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-black text-[10px]">
                            CXLD
                          </span>
                        )}
                        {b.isVolSep && (
                          <span className="px-2 py-0.5 rounded bg-amber-500 text-[#1F1209] font-black text-[10px]">
                            VOLSEP
                          </span>
                        )}
                        {b.isPriority && (
                          <span className="px-2 py-0.5 rounded bg-sky-600 text-white font-black text-[10px]">
                            PRIORITY
                          </span>
                        )}
                        {b.isExcessMarked && !b.isCancelled && (
                          <span className="px-2 py-0.5 rounded bg-rose-600 text-white font-black text-[10px]">
                            {pick("EXCÈS", "EXCESS")}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] opacity-90">
                      <div>
                        {b.checkinAgent ? (
                          <span title={b.checkinAgent}>
                            BY{" "}
                            <strong>
                              {resolveAgentName({
                                compositeCode: b.checkinAgent,
                                station: b.checkinStation || activeSelectedRow.origin,
                              })}
                            </strong>{" "}
                            ({b.checkinStation}) · {b.checkinTime} / {b.checkinDate}
                          </span>
                        ) : (
                          <span>{pick("Manifeste DCS", "DCS Manifest")}</span>
                        )}
                      </div>
                      {b.excessReason && !b.isCancelled && (
                        <span className="font-sans font-bold text-rose-700 dark:text-rose-300">
                          {b.excessReason}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. EMD Details Issued on This Dossier + Excess QTY & Franchise Discrepancy Check */}
          {(dossierEmds.length > 0 || excessRequired > 0) && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-sans font-bold text-xs text-[#4C2812] dark:text-[#F7BA42] uppercase tracking-wider flex items-center gap-1.5">
                  <CreditCard className="w-3.5 h-3.5" />
                  <span>
                    {pick(
                      `EMDs émis dans le dossier (${dossierEmds.length})`,
                      `EMDs Issued on Dossier (${dossierEmds.length})`
                    )}
                  </span>
                </div>

                {dossierEmds.length > 0 && (
                  <span className="px-2.5 py-0.5 rounded bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-mono font-black text-[11px]">
                    {pick("Total QTY Excédent EMD:", "Total EMD Excess QTY:")}{" "}
                    {totalEmdExcessQty}
                    {totalEmdExcessWeightKg > 0
                      ? ` · ${totalEmdExcessWeightKg} kg ${pick("payés", "paid")}`
                      : ""}
                  </span>
                )}
              </div>

              {/* Franchise vs EMD QTY Discrepancy Comparison Banner */}
              <div
                className={`p-3 rounded-xl border font-sans flex flex-wrap items-center justify-between gap-2 text-xs ${
                  hasDiscrepancy
                    ? "bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-200"
                    : isCoveredMatch
                    ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
                    : "bg-[#FAF7F2] dark:bg-[#28170C] border-[#E6D7C3] dark:border-[#4C2812] text-[#321B0A] dark:text-[#FAF7F2]"
                }`}
              >
                <div className="flex items-center gap-2 font-bold">
                  {hasDiscrepancy ? (
                    <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  )}
                  <span>
                    {hasDiscrepancy
                      ? pick(
                          "Écart détecté (Excédents actifs vs QTY EMD)",
                          "Discrepancy detected (Active excess vs EMD QTY)"
                        )
                      : isCoveredMatch
                      ? pick(
                          "Conforme : QTY EMD couvre l'excédent actif",
                          "Compliant: EMD QTY covers active excess"
                        )
                      : pick(
                          "Aucun excédent bagage requis",
                          "No excess bag required"
                        )}
                  </span>
                </div>
                <div className="font-mono font-bold text-[11px]">
                  {pick("Excédents:", "Excess:")} {excessRequired}
                  {dynamicInfo.excessWeightKg > 0
                    ? ` (${dynamicInfo.excessWeightKg} kg)`
                    : ""}{" "}
                  · {pick("QTY EMD:", "EMD QTY:")} {totalEmdExcessQty}
                  {totalEmdExcessWeightKg > 0
                    ? ` (${totalEmdExcessWeightKg} kg ${pick("payés", "paid")})`
                    : ""}
                </div>
              </div>

              {emdItemsWithQty.length > 0 && (
                <div className="space-y-3">
                  {emdItemsWithQty.map(
                    ({
                      cleanEmd,
                      detail,
                      matchingAnc,
                      purchasedExcessQty,
                      paidWeightKg,
                      unitWeightsKg,
                      segmentsCount,
                      journeyLabel,
                    }) => {
                      const statusBadge = getEmdStatusBadge(detail);
                      const issuance = getEmdIssuanceInfo(detail);
                      const langCode = locale === "fr-FR" ? "fr" : "en";

                      return (
                        <div
                          key={cleanEmd}
                          className="p-4 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6D7C3]/70 dark:border-[#4C2812] pb-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-extrabold text-sm text-[#4C2812] dark:text-[#F7BA42]">
                                EMD {cleanEmd}
                              </span>
                              {detail && (
                                <span
                                  className={`px-2 py-0.5 rounded font-black text-[10px] ${
                                    statusBadge.isUsed
                                      ? "bg-emerald-600 text-white"
                                      : "bg-amber-500 text-[#1F1209]"
                                  }`}
                                >
                                  {statusBadge.code}
                                </span>
                              )}
                              <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-900 dark:bg-sky-950/70 dark:text-sky-200 font-black text-[10px]">
                                QTY {purchasedExcessQty}
                              </span>
                              {paidWeightKg > 0 && (
                                <span
                                  className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200 font-black text-[10px]"
                                  title={
                                    unitWeightsKg.length === 1 && purchasedExcessQty > 1
                                      ? `${purchasedExcessQty} × ${unitWeightsKg[0]} kg = ${paidWeightKg} kg`
                                      : `${paidWeightKg} kg`
                                  }
                                >
                                  {unitWeightsKg.length === 1 && purchasedExcessQty > 1
                                    ? `${paidWeightKg} kg ${pick("payés", "paid")} (${purchasedExcessQty}×${unitWeightsKg[0]} kg)`
                                    : `${paidWeightKg} kg ${pick("payés", "paid")}`}
                                </span>
                              )}
                              {segmentsCount > 1 && (
                                <span
                                  className="px-2 py-0.5 rounded bg-[#E6D7C3]/80 dark:bg-[#3A2212] text-[#4C2812] dark:text-[#F7BA42] font-bold text-[10px]"
                                  title={pick(
                                    `${segmentsCount} segments d'un même parcours comptés une seule fois`,
                                    `${segmentsCount} segments of a single journey counted once`
                                  )}
                                >
                                  {journeyLabel
                                    ? `${journeyLabel} · ${pick("1 parcours", "1 journey")}`
                                    : `${segmentsCount} ${pick("segments · 1 parcours", "segments · 1 journey")}`}
                                </span>
                              )}
                            </div>
                            {detail?.totalValue && (
                              <span className="font-extrabold text-sm text-emerald-700 dark:text-emerald-400">
                                {formatEmdMonetaryValue(detail.totalValue, locale)}
                              </span>
                            )}
                          </div>

                          {detail ? (
                            <div className="space-y-2.5">
                              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-[11px]">
                                <div>
                                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                                    {pick("Raison d'émission", "Reason for Issuance")}
                                  </div>
                                  <div className="font-sans font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                    {detail.reasonForIssuance || "—"}
                                  </div>
                                </div>

                                <div>
                                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                                    {pick("Date d'émission", "Issue Date")}
                                  </div>
                                  <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                    {detail.dateOfIssue || "—"}
                                  </div>
                                </div>

                                <div>
                                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                                    {pick("Billet associé", "Connected Ticket")}
                                  </div>
                                  <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                    {detail.issuedInConnectionWith || "—"}
                                  </div>
                                </div>

                                <div>
                                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                                    {pick("Montant de base", "Base Amount")}
                                  </div>
                                  <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                    {formatEmdMonetaryValue(detail.baseValue, locale)}
                                  </div>
                                </div>

                                <div>
                                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                                    {pick("Paiement (FOP)", "Form of Payment")}
                                  </div>
                                  <div className="font-sans font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                                    {detail.fopSummary ||
                                      detail.fopEntries
                                        .map((f) =>
                                          formatFopMethodLabel(f.methodCode, langCode)
                                        )
                                        .join(", ") ||
                                      "—"}
                                  </div>
                                </div>

                                <div>
                                  <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                                    {pick("Émetteur / Station", "Issuer / Station")}
                                  </div>
                                  <div
                                    className="font-bold text-[#321B0A] dark:text-[#FAF7F2]"
                                    title={issuance.issuingAgent || ""}
                                  >
                                    {[
                                      issuance.issuingStation,
                                      issuance.issuingAgent
                                        ? resolveAgentName({
                                            compositeCode: issuance.issuingAgent,
                                            station: issuance.issuingStation,
                                            signIn: issuance.issuingAgentSignIn,
                                          })
                                        : "",
                                      issuance.issuingStationNumber
                                        ? `STA-${issuance.issuingStationNumber}`
                                        : "",
                                    ]
                                      .filter(Boolean)
                                      .join(" · ") ||
                                      detail.issuedAt ||
                                      "—"}
                                  </div>
                                </div>
                              </div>

                              {detail.coupons.length > 0 && (
                                <div className="pt-2 border-t border-[#E6D7C3]/70 dark:border-[#4C2812] space-y-1">
                                  {detail.coupons.map((cpn, cIdx) => (
                                    <div
                                      key={`${cpn.couponNumber}-${cIdx}`}
                                      className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#1F1209] border border-[#E6D7C3]/60 dark:border-[#4C2812] text-[11px]"
                                    >
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-bold text-[#8C5214] dark:text-[#F7BA42]">
                                          {formatEmdRouteCouponLabel(
                                            cpn.route,
                                            cpn.couponNumber
                                          )}
                                        </span>
                                        {cpn.rfisc && (
                                          <span className="text-[10px] opacity-80">
                                            {cpn.rfisc}
                                            {cpn.reasonForIssuanceSubCode
                                              ? ` · ${cpn.reasonForIssuanceSubCode}`
                                              : ""}
                                          </span>
                                        )}
                                      </div>
                                      <span className="font-bold text-[10px] uppercase">
                                        {cpn.status}
                                        {cpn.quantity !== undefined
                                          ? ` · QTY ${cpn.quantity}`
                                          : ""}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="text-[11px] font-sans text-[#6E472B] dark:text-[#DECAB1] space-y-1">
                              {matchingAnc.length > 0 ? (
                                matchingAnc.map((anc, aIdx) => {
                                  const pair = formatEmdRouteCouponLabel(
                                    anc.route,
                                    anc.emdCoupon
                                  );
                                  const unitKg = parseBaggageUnitWeightKg(
                                    `${anc.description || ""} ${anc.rawHeader || ""}`
                                  );
                                  const qVal =
                                    anc.quantity && anc.quantity > 0 ? anc.quantity : 1;
                                  return (
                                    <div
                                      key={aIdx}
                                      className="flex flex-wrap items-center gap-1.5"
                                    >
                                      <strong className="font-mono">
                                        {anc.serviceType || anc.flightCode}
                                      </strong>
                                      {pair && (
                                        <span className="px-1.5 py-0.5 rounded bg-[#E6D7C3]/70 dark:bg-[#3A2212] text-[#4C2812] dark:text-[#F7BA42] font-mono font-bold text-[10px]">
                                          {pair}
                                        </span>
                                      )}
                                      {anc.description ? (
                                        <span>· {anc.description}</span>
                                      ) : null}
                                      {anc.quantity ? (
                                        <span>(QTY {anc.quantity})</span>
                                      ) : null}
                                      {unitKg !== null && (
                                        <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200 font-mono font-bold text-[10px]">
                                          {qVal > 1
                                            ? `${unitKg} kg/u · ${qVal * unitKg} kg`
                                            : `${unitKg} kg ${pick("excédent", "excess")}`}
                                        </span>
                                      )}
                                    </div>
                                  );
                                })
                              ) : (
                                <div>
                                  {pick(
                                    "Détails EMD non encore importés dans Ancilliaries.",
                                    "EMD details not yet imported in Ancilliaries."
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    }
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Drawer Footer */}
        <div className="px-6 py-4 bg-[#FAF7F2] dark:bg-[#28170C] border-t border-[#E6D7C3] dark:border-[#4C2812] flex items-center justify-between shrink-0">
          <span className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
            {bag.carrier || "KP"} {activeSelectedRow.bagTag} ·{" "}
            {pax.pnr || pax.fullNameDisplay}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-[#4C2812] text-[#F7BA42] font-bold text-xs cursor-pointer hover:bg-[#321B0A]"
          >
            {pick("Fermer", "Close")}
          </button>
        </div>
      </div>
    </div>
  );
};
