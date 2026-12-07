/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from "react";
import {
  X,
  ChevronLeft,
  ChevronRight,
  Luggage,
  Receipt,
  Award,
  Plane,
  Ticket,
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  MessageSquareText,
  FileText,
} from "lucide-react";
import {
  EmdDocumentDetail,
  ManifestFlight,
  ManifestPassenger,
} from "../../types";
import {
  evaluateClassDiscrepancy,
  evaluateUpgradeCompliance,
  extractCmRemarksFromRawLines,
  extractInfantFromRawLines,
  extractPnrFromRawLines,
  formatDcsBirthDate,
  getDcsFlightDateSortOrder,
  getEditCodeLabel,
  getSectorUgDgBadges,
  isPassengerDowngrade,
  isPassengerPaperTicket,
  isPassengerUpgrade,
  isPassengerWebCheckin,
  isUpgradeAncillary,
  translateBaggageDeviation,
  translateMissingBaggageDetail,
  buildCleanStationChain,
  normalizeChainedJourneySegments,
} from "../../utils/manifestParser";
import {
  classifyEmdBaggagePieces,
  computeEmdTotalInCurrency,
  convertEmdDetailToCurrency,
  formatCurrencyAmount,
  formatEmdMonetaryValue,
  formatEmdRouteCouponLabel,
  formatFopMethodLabel,
  formatIssuingPointLabel,
  getEmdIssuanceInfo,
  getEmdRouteCouponPairs,
  loadDisplayCurrency,
  loadXofRates,
  normalizeCouponCode,
  normalizeEmdNumber,
} from "../../utils/emdAudit";
import { exportPassengerEmdAuditToPDF } from "../../utils/emdPdfExport";
import { useLanguage } from "../../context/LanguageContext";
import { BabyBottleIcon } from "./BabyBottleIcon";
import { WebCheckinBadge } from "../ui/WebCheckinBadge";
import { useAgentDirectory } from "../../utils/agentDirectory";
import { compareChronologicalPointsUtc } from "../../utils/airportTimezones";
import { resolveCodeshareEquivalence } from "../../utils/codeshareMapping";

interface PassengerDossierDrawerProps {
  passenger: ManifestPassenger | null;
  flight: ManifestFlight | null;
  allFlights?: ManifestFlight[];
  emdDetailsMap?: Record<string, EmdDocumentDetail>;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  hasPrev?: boolean;
  hasNext?: boolean;
}

interface JourneySegmentItem {
  key: string;
  kind: "INBOUND" | "MANIFEST" | "OUTBOUND";
  flightLabel: string;
  origin: string;
  destination: string;
  date: string;
  time?: string;
  timeAirport?: string;
  extractedYear?: string;
  bookingClass?: string;
  isCurrent?: boolean;
  isTransit?: boolean;
  sectorBadges: ("UG" | "DG")[];
  classDiff?: "UP" | "DG" | "ETO";
}



export const PassengerDossierDrawer: React.FC<PassengerDossierDrawerProps> = ({
  passenger,
  flight,
  allFlights = [],
  emdDetailsMap = {},
  onClose,
  onPrev,
  onNext,
  hasPrev = false,
  hasNext = false,
}) => {
  const [xofRates, setXofRates] = useState<Record<string, number>>(() => loadXofRates());
  const [displayCurrency, setDisplayCurrency] = useState<string>(() =>
    loadDisplayCurrency()
  );
  const { language, pick } = useLanguage();
  const { resolveAgentName } = useAgentDirectory();

  useEffect(() => {
    const syncRates = () => setXofRates(loadXofRates());
    const syncCur = () => setDisplayCurrency(loadDisplayCurrency());
    window.addEventListener("kp-xof-rates-updated", syncRates);
    window.addEventListener("kp-display-currency-updated", syncCur);
    return () => {
      window.removeEventListener("kp-xof-rates-updated", syncRates);
      window.removeEventListener("kp-display-currency-updated", syncCur);
    };
  }, []);

  if (!passenger || !flight) return null;

  const resolvedInfant =
    passenger.infant ||
    extractInfantFromRawLines(passenger.rawLines, {
      date: flight.date,
      bookingClass: passenger.bookingClass,
      route: `${flight.origin}${passenger.destination}`,
    });
  const hasInfant = passenger.hasInfant || Boolean(resolvedInfant);

  const resolvedPnr =
    passenger.pnr || extractPnrFromRawLines(passenger.rawLines) || "";

  const resolvedCmRemarks =
    passenger.cmRemarks && passenger.cmRemarks.length > 0
      ? passenger.cmRemarks
      : extractCmRemarksFromRawLines(passenger.rawLines);

  const resolvedClassDiff =
    passenger.classDiscrepancy ||
    evaluateClassDiscrepancy(
      passenger.bookingClass,
      passenger.ticket &&
        !(passenger.ticket.isPaperTicket && passenger.ticket.couponNumber === "PPR")
        ? passenger.ticket.bookingClass
        : undefined
    );

  // Gather all matching manifest flight legs for this passenger across allFlights
  const matchedManifestLegs = (() => {
    const sourceFlights = allFlights.length > 0 ? allFlights : [flight];
    const normLast = (passenger.lastName || "").trim().toUpperCase();
    const normFirst = (passenger.firstName || "").trim().toUpperCase();
    const tktNum = (
      passenger.ticket?.paperTicketNumber ||
      passenger.ticket?.ticketNumber ||
      ""
    )
      .trim()
      .toUpperCase();

    const matches: { f: ManifestFlight; p: ManifestPassenger }[] = [];
    const seenFlightIds = new Set<string>();

    for (const f of sourceFlights) {
      for (const p of f.passengers) {
        const pPnr = (p.pnr || "").trim().toUpperCase();
        const pTkt = (
          p.ticket?.paperTicketNumber ||
          p.ticket?.ticketNumber ||
          ""
        )
          .trim()
          .toUpperCase();
        const samePnr = Boolean(resolvedPnr && pPnr && resolvedPnr === pPnr);
        const sameTkt = Boolean(tktNum && pTkt && tktNum === pTkt);
        const sameName =
          (p.lastName || "").trim().toUpperCase() === normLast &&
          (p.firstName || "").trim().toUpperCase() === normFirst;

        if (samePnr || sameTkt || (f.id === flight.id && p.id === passenger.id) || (sameName && !resolvedPnr && !tktNum)) {
          if (!seenFlightIds.has(f.id)) {
            seenFlightIds.add(f.id);
            matches.push({ f, p });
          }
          break;
        }
      }
    }

    if (!seenFlightIds.has(flight.id)) {
      matches.push({ f: flight, p: passenger });
    }

    const dedupedMatches: { f: ManifestFlight; p: ManifestPassenger }[] = [];
    const seenFlightSignatures = new Set<string>();
    for (const m of matches) {
      const sig = `${m.f.airline}|${(m.f.flightNumber || "").replace(/^0+(?=\d)/, "")}|${m.f.date}|${(m.f.origin || "").toUpperCase()}|${(m.p.destination || "").toUpperCase()}`;
      if (!seenFlightSignatures.has(sig)) {
        seenFlightSignatures.add(sig);
        dedupedMatches.push(m);
      }
    }

    // Sort chronologically in UTC (date + local departure time converted via origin airport timezone -> chain -> transit stop)
    dedupedMatches.sort((a, b) => {
      const da = getDcsFlightDateSortOrder(a.f.date, a.f.extractedYear);
      const db = getDcsFlightDateSortOrder(b.f.date, b.f.extractedYear);
      const utcCmp = compareChronologicalPointsUtc(
        {
          date: a.f.date,
          dateSortOrder: da,
          time: a.f.departureTime,
          airportCode: a.f.origin,
          extractedYear: a.f.extractedYear,
        },
        {
          date: b.f.date,
          dateSortOrder: db,
          time: b.f.departureTime,
          airportCode: b.f.origin,
          extractedYear: b.f.extractedYear,
        }
      );
      if (utcCmp !== 0) return utcCmp;
      const aOrig = (a.f.origin || "").toUpperCase();
      const aDest = (a.p.destination || "").toUpperCase();
      const bOrig = (b.f.origin || "").toUpperCase();
      const bDest = (b.p.destination || "").toUpperCase();
      if (aDest && bOrig && aDest === bOrig && bDest !== aOrig) return -1;
      if (bDest && aOrig && bDest === aOrig && aDest !== bOrig) return 1;
      if (aDest && bDest && aDest === bDest && aOrig !== bOrig) {
        if (!a.p.isTransitMarker && b.p.isTransitMarker) return -1;
        if (a.p.isTransitMarker && !b.p.isTransitMarker) return 1;
      }
      return aOrig.localeCompare(bOrig);
    });

    return dedupedMatches;
  })();

  const allLegAncillaries = (() => {
    const list: (ManifestPassenger["ancillaries"][number] & {
      legDate?: string;
      legOrigin?: string;
    })[] = [];
    const seenKeys = new Set<string>();
    const pushAnc = (
      anc: ManifestPassenger["ancillaries"][number],
      legDate?: string,
      legOrigin?: string
    ) => {
      const key = [
        (anc.flightCode || "").trim().toUpperCase(),
        (anc.route || "").trim().toUpperCase(),
        (anc.serviceType || "").trim().toUpperCase(),
        normalizeEmdNumber(anc.emdNumber || ""),
        normalizeCouponCode(anc.emdCoupon || ""),
        (anc.rawHeader || "").trim().toUpperCase(),
      ].join("|");
      if (seenKeys.has(key)) return;
      seenKeys.add(key);
      list.push({ ...anc, legDate, legOrigin });
    };

    for (const anc of passenger.ancillaries || []) {
      pushAnc(anc, flight.date, flight.origin);
    }
    for (const { f, p } of matchedManifestLegs) {
      for (const anc of p.ancillaries || []) {
        pushAnc(anc, f.date, f.origin);
      }
    }
    return list;
  })();

  const uniqueEmdNumbers = Array.from(
    new Set(
      [
        ...(passenger.emdNumbers || []),
        ...matchedManifestLegs.flatMap(({ p }) => p.emdNumbers || []),
        ...allLegAncillaries
          .map((a) => a.emdNumber)
          .filter((v): v is string => Boolean(v)),
      ]
        .map((n) => normalizeEmdNumber(n))
        .filter(Boolean)
    )
  );
  const auditedEmdDetails = uniqueEmdNumbers
    .map((num) => emdDetailsMap[num])
    .filter((d): d is EmdDocumentDetail => Boolean(d));
  const manifestOnlyEmdNumbers = uniqueEmdNumbers.filter(
    (num) => !emdDetailsMap[num]
  );
  const standaloneAeWithoutEmd = allLegAncillaries.filter(
    (anc) => !anc.emdNumber || !normalizeEmdNumber(anc.emdNumber)
  );

  const upgradeEval = evaluateUpgradeCompliance({
    classDiscrepancy: resolvedClassDiff,
    cmSectorFlags: passenger.cmSectorFlags,
    ancillaries: allLegAncillaries,
    emdNumbers: uniqueEmdNumbers,
  });

  // Build complete passenger journey timeline (Inbound -> Manifest legs -> Outbound)
  const completeJourney: JourneySegmentItem[] = (() => {
    const rawItems: (JourneySegmentItem & { sourcePax: ManifestPassenger })[] = [];
    const firstLeg = matchedManifestLegs[0];
    const lastLeg = matchedManifestLegs[matchedManifestLegs.length - 1];
    const hasLegPair = (orig: string, dest: string) =>
      matchedManifestLegs.some(
        (m) =>
          (m.f.origin || "").toUpperCase() === orig.toUpperCase() &&
          (m.p.destination || "").toUpperCase() === dest.toUpperCase()
      );

    const inbound = firstLeg?.p.inboundFlight || passenger.inboundFlight;
    if (inbound && inbound.origin && firstLeg) {
      const inOrig = inbound.origin.toUpperCase();
      const inDest = (inbound.destination || firstLeg.f.origin || "").toUpperCase();
      if (inOrig && inDest && inOrig !== inDest && !hasLegPair(inOrig, inDest)) {
        const ibEq = resolveCodeshareEquivalence(inbound.carrier, inbound.flightNumber);
        const ibNum = inbound.flightNumber.replace(/^0+/, "") || inbound.flightNumber;
        rawItems.push({
          key: `in-${inbound.carrier}${inbound.flightNumber}-${inOrig}`,
          kind: "INBOUND",
          flightLabel: `${inbound.carrier} ${ibNum}${
            ibEq.operatedEntry ? ` (op. ${ibEq.operatedEntry.operated})` : ""
          }`,
          origin: inOrig,
          destination: inDest,
          date: inbound.date,
          time: inbound.time ? `${inbound.timeType} ${inbound.time}` : undefined,
          timeAirport: inDest, // ETA/SKD inbound time is in arrival station local time
          extractedYear: firstLeg.f.extractedYear,
          bookingClass: inbound.bookingClass,
          sectorBadges: getSectorUgDgBadges(passenger, inOrig, inDest),
          sourcePax: passenger,
        });
      }
    }

    for (const { f, p } of matchedManifestLegs) {
      const orig = (f.origin || "").toUpperCase();
      const dest = (p.destination || "").toUpperCase();
      const legClassDiff =
        p.classDiscrepancy ||
        evaluateClassDiscrepancy(
          p.bookingClass,
          p.ticket && !(p.ticket.isPaperTicket && p.ticket.couponNumber === "PPR")
            ? p.ticket.bookingClass
            : undefined
        );
      rawItems.push({
        key: `leg-${f.id}-${p.id}`,
        kind: "MANIFEST",
        flightLabel: `${f.airline} ${f.flightNumber}`,
        origin: orig,
        destination: dest,
        date: f.date,
        time: f.departureTimeFormatted || undefined,
        timeAirport: orig,
        extractedYear: f.extractedYear,
        bookingClass: p.bookingClass,
        isCurrent: f.id === flight.id,
        isTransit: Boolean(p.isTransitMarker),
        sectorBadges: getSectorUgDgBadges(p, orig, dest),
        classDiff: legClassDiff,
        sourcePax: p,
      });
    }

    const outbound = lastLeg?.p.outboundFlight || passenger.outboundFlight;
    if (outbound && outbound.destination && lastLeg) {
      const lastLegDest = (lastLeg.p.destination || "").toUpperCase();
      const lastLegOrig = (lastLeg.f.origin || "").toUpperCase();
      const rawOutOrig = (outbound.origin || lastLegDest || "").toUpperCase();
      const outOrig =
        rawOutOrig === lastLegOrig && lastLegDest && lastLegDest !== outbound.destination.toUpperCase()
          ? lastLegDest
          : rawOutOrig;
      const outDest = outbound.destination.toUpperCase();
      if (outOrig && outDest && outOrig !== outDest && !hasLegPair(outOrig, outDest)) {
        const obEq = resolveCodeshareEquivalence(outbound.carrier, outbound.flightNumber);
        const obNum = outbound.flightNumber.replace(/^0+/, "") || outbound.flightNumber;
        rawItems.push({
          key: `out-${outbound.carrier}${outbound.flightNumber}-${outDest}`,
          kind: "OUTBOUND",
          flightLabel: `${outbound.carrier} ${obNum}${
            obEq.operatedEntry ? ` (op. ${obEq.operatedEntry.operated})` : ""
          }`,
          origin: outOrig,
          destination: outDest,
          date: outbound.date,
          time: outbound.time ? `${outbound.timeType} ${outbound.time}` : undefined,
          timeAirport: outOrig, // ETD outbound time is in departure station local time
          extractedYear: lastLeg.f.extractedYear,
          bookingClass: outbound.bookingClass,
          sectorBadges: getSectorUgDgBadges(passenger, outOrig, outDest),
          sourcePax: passenger,
        });
      }
    }

    const chained = normalizeChainedJourneySegments(rawItems);
    return chained.map(({ sourcePax, ...seg }) => ({
      ...seg,
      sectorBadges: getSectorUgDgBadges(sourcePax, seg.origin, seg.destination),
    }));
  })();

  const journeyStationsChain = buildCleanStationChain(
    completeJourney.map((s) => ({
      origin: s.origin,
      destination: s.destination,
      flightLabel: s.flightLabel,
      date: s.date,
      time: s.time,
      timeAirport: s.timeAirport,
      extractedYear: s.extractedYear,
      isTransit: s.isTransit,
    }))
  );

  // allLegAncillaries already computed & deduplicated above

  // Collect exact EMD route + coupon pairs (e.g. "ABJLFW C01", "LFWNDJ C02")
  const getCompleteEmdRouteInfo = (emdNum: string, detail?: EmdDocumentDetail) => {
    const cleanEmd = normalizeEmdNumber(emdNum);
    const routeCouponPairs = getEmdRouteCouponPairs(detail, allLegAncillaries, cleanEmd);
    const formattedRoutePairs = routeCouponPairs.map((p) => p.label).join(" · ");

    const rawRoutes = routeCouponPairs
      .map((p) => p.route)
      .filter((r) => /^[A-Z]{6}$/.test(r));
    const fallbackRoute = `${flight.origin}${passenger.destination}`.toUpperCase();
    const routeSegments = (
      rawRoutes.length > 0
        ? rawRoutes
        : /^[A-Z]{6}$/.test(fallbackRoute)
        ? [fallbackRoute]
        : []
    ).map((r) => ({ origin: r.slice(0, 3), destination: r.slice(3, 6) }));
    const stations = buildCleanStationChain(routeSegments);

    return {
      stations,
      formattedChain: stations.join(" → "),
      routeCouponPairs,
      formattedRoutePairs,
    };
  };

  const actualBags = Math.max(
    passenger.bags.length,
    passenger.bagsDeclaredCount || 0,
    passenger.bagsTotalDeclaredLine?.count || 0
  );

  const currentSectorBadges = getSectorUgDgBadges(
    passenger,
    flight.origin,
    passenger.destination
  );

  return (
    <div className="fixed inset-0 z-50 bg-[#321B0A]/50 dark:bg-black/70 backdrop-blur-xs flex justify-end">
      <div className="bg-white dark:bg-[#1F1209] w-full max-w-xl h-full border-l border-[#E6D7C3] dark:border-[#4C2812] shadow-2xl flex flex-col overflow-hidden">
        {/* Top Drawer Header */}
        <div className="px-6 py-4 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center flex-wrap gap-2 text-xs font-mono text-[#6E472B] dark:text-[#DECAB1]">
              <span className="font-bold text-[#4C2812] dark:text-[#F7BA42]">
                {flight.airline} {flight.flightNumber} · {flight.origin} → {passenger.destination}
                {currentSectorBadges.length > 0 && (
                  <span className="ml-1.5 inline-flex items-center gap-1">
                    {currentSectorBadges.map((b) => (
                      <span
                        key={b}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          b === "UG"
                            ? "bg-emerald-600 text-white"
                            : "bg-rose-600 text-white"
                        }`}
                      >
                        {b}
                      </span>
                    ))}
                  </span>
                )}
              </span>
              <span>·</span>
              <span>
                {pick("Cabine", "Cabin")} {passenger.cabinClass} · {pick("Ordre", "Seq")} #{String(passenger.classSeq || passenger.seq).padStart(3, "0")}
                {passenger.isTransitMarker ? " (Transit #)" : ""}
              </span>
            </div>

            <div className="flex flex-wrap items-baseline justify-between gap-3 mt-1">
              <h3 className="text-lg font-bold text-[#321B0A] dark:text-[#FAF7F2] truncate flex items-center gap-2 min-w-0">
                {hasInfant && (
                  <BabyBottleIcon
                    className="w-5 h-5"
                    title={pick("Passager accompagné d'un bébé (INF)", "Passenger traveling with an infant (INF)")}
                  />
                )}
                <span className="truncate">
                  {passenger.lastName} {passenger.firstName}
                </span>
              </h3>

              {resolvedPnr && (
                <span
                  className="font-mono text-2xl sm:text-3xl font-black tracking-[0.18em] text-[#4C2812] dark:text-[#F7BA42] select-all shrink-0 leading-none"
                  title={resolvedPnr}
                >
                  {resolvedPnr}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onPrev}
              disabled={!hasPrev}
              className="p-2 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11] disabled:opacity-40 text-[#4C2812] dark:text-[#F7BA42] cursor-pointer disabled:cursor-default"
              title={pick("Passager précédent", "Previous passenger")}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onNext}
              disabled={!hasNext}
              className="p-2 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] hover:bg-[#FDF4E3] dark:hover:bg-[#351F11] disabled:opacity-40 text-[#4C2812] dark:text-[#F7BA42] cursor-pointer disabled:cursor-default"
              title={pick("Passager suivant", "Next passenger")}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-[#6E472B] dark:text-[#DECAB1] hover:text-[#321B0A] dark:hover:text-[#FAF7F2] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] ml-1 cursor-pointer"
              aria-label={pick("Fermer", "Close")}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 text-xs">
          {/* Upgrade (UP) EMD Compliance Alert */}
          {upgradeEval.upgradeCompliance === "NON_CONFORME" && (
            <div className="p-3.5 rounded-xl border-2 border-rose-400 dark:border-rose-700 bg-rose-50 dark:bg-rose-950/50 text-rose-950 dark:text-rose-100 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold text-xs uppercase tracking-wide">
                  {pick(
                    "Non-compliance : Upgrade (UP) sans EMD émis",
                    "Non-compliance: Upgrade (UP) without issued EMD"
                  )}
                </div>
                <div className="text-[11px] text-rose-800 dark:text-rose-200">
                  {upgradeEval.upgradeNonComplianceReason ||
                    pick(
                      "Le passager présente un surclassement (UP / UG) sans EMD justificatif émis pour l'upgrade.",
                      "Passenger has an upgrade (UP / UG) with no supporting EMD issued for the upgrade."
                    )}
                </div>
              </div>
            </div>
          )}
          {upgradeEval.upgradeCompliance === "COUVERT_EMD" && (
            <div className="p-3 rounded-xl border border-indigo-300 dark:border-indigo-700/70 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-950 dark:text-indigo-100 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-bold text-xs">
                  {pick(
                    "Upgrade (UP) conforme — Couvert par EMD",
                    "Upgrade (UP) compliant — Covered by EMD"
                  )}
                </div>
                <div className="font-mono text-[11px] text-indigo-800 dark:text-indigo-200">
                  EMD : {upgradeEval.upgradeEmdNumbers.join(", ")}
                </div>
              </div>
            </div>
          )}

          {/* Identity & Cabin Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#FAF7F2] dark:bg-[#28170C] border border-[#E6D7C3] dark:border-[#4C2812] rounded-xl p-3.5 font-mono tabular-nums">
            <div>
              <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                {pick("Cabine / Résa", "Cabin / Class")}
              </div>
              <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5 flex flex-wrap items-center gap-1.5">
                <span>
                  {passenger.cabinClass === "C" ? "Business (C)" : pick("Éco (Y)", "Eco (Y)")} · {passenger.bookingClass}
                </span>
                {resolvedClassDiff === "UP" && (
                  <span
                    className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold text-[10px]"
                    title={pick(
                      `Upgrade : Résa ${passenger.bookingClass} (Business) / Billet ${passenger.ticket?.bookingClass} (Éco)`,
                      `Upgrade: Res ${passenger.bookingClass} (Business) / Ticket ${passenger.ticket?.bookingClass} (Eco)`
                    )}
                  >
                    UP
                  </span>
                )}
                {resolvedClassDiff === "DG" && (
                  <span
                    className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold text-[10px]"
                    title={pick(
                      `Downgrade : Résa ${passenger.bookingClass} (Éco) / Billet ${passenger.ticket?.bookingClass} (Business)`,
                      `Downgrade: Res ${passenger.bookingClass} (Eco) / Ticket ${passenger.ticket?.bookingClass} (Business)`
                    )}
                  >
                    DG
                  </span>
                )}
                {resolvedClassDiff === "ETO" && (
                  <span
                    className="px-1.5 py-0.5 rounded bg-amber-500 text-[#1F1209] font-bold text-[10px]"
                    title={pick(
                      `ETO : Résa ${passenger.bookingClass} ≠ Billet ${passenger.ticket?.bookingClass} (même cabine)`,
                      `ETO: Res ${passenger.bookingClass} ≠ Ticket ${passenger.ticket?.bookingClass} (same cabin)`
                    )}
                  >
                    ETO
                  </span>
                )}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                {pick("Siège / Tarif", "Seat / Fare")}
              </div>
              <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5 flex flex-wrap items-center gap-1.5">
                {isPassengerWebCheckin(passenger) && <WebCheckinBadge />}
                <span>
                  {passenger.seat || pick("Sans siège", "No seat")}{" "}
                  {passenger.fareCode ? `(${passenger.fareCode})` : ""}
                </span>
                {(!passenger.seat || !passenger.seat.trim()) && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 font-bold text-[10px] uppercase">
                    No-Show
                  </span>
                )}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                {pick("Sexe / Type", "Gender / Type")}
              </div>
              <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                {passenger.isChild ? pick("Enfant (CHD)", "Child (CHD)") : passenger.gender || pick("N/D", "N/A")}
                {hasInfant ? " + INF" : ""}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                {pick("Groupe / Statut", "Party / Status")}
              </div>
              <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                {passenger.partyCode || "—"}
                {passenger.isCodeshare ? " · CS" : ""}
                {isPassengerWebCheckin(passenger) ? " · WB" : ""}
              </div>
            </div>
          </div>

          {/* Parcours Complet du Passager */}
          {completeJourney.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold text-[#321B0A] dark:text-[#FAF7F2] uppercase tracking-wider text-[11px]">
                  <Plane className="w-3.5 h-3.5 text-[#4C2812] dark:text-[#F7BA42]" />
                  {pick("Parcours Complet du Passager", "Complete Passenger Journey")}
                </div>
                {journeyStationsChain.length >= 2 && (
                  <span className="px-2 py-0.5 rounded bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] font-mono font-bold text-[11px]">
                    {journeyStationsChain.join(" → ")}
                  </span>
                )}
              </div>
              <div className="border border-[#E6D7C3] dark:border-[#4C2812] bg-white dark:bg-[#28170C] rounded-xl divide-y divide-[#E6D7C3]/60 dark:divide-[#4C2812]/70">
                {completeJourney.map((seg) => (
                  <div
                    key={seg.key}
                    className={`px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] ${
                      seg.isCurrent ? "bg-[#FDF4E3]/70 dark:bg-[#351F11]" : ""
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-sans font-bold uppercase ${
                          seg.kind === "INBOUND"
                            ? "bg-sky-100 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300"
                            : seg.kind === "OUTBOUND"
                            ? "bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300"
                            : "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]"
                        }`}
                      >
                        {seg.kind === "INBOUND"
                          ? pick("Entrant", "Inbound")
                          : seg.kind === "OUTBOUND"
                          ? pick("Suite", "Onward")
                          : pick("Vol", "Flight")}
                      </span>
                      <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                        {seg.flightLabel}
                      </span>
                      <span className="font-bold text-[#8C5214] dark:text-[#F7BA42]">
                        {seg.origin} → {seg.destination}
                      </span>
                      {seg.sectorBadges.map((b) => (
                        <span
                          key={b}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            b === "UG"
                              ? "bg-emerald-600 text-white"
                              : "bg-rose-600 text-white"
                          }`}
                        >
                          {b}
                        </span>
                      ))}
                      {seg.classDiff && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            seg.classDiff === "UP"
                              ? "bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-400"
                              : seg.classDiff === "DG"
                              ? "bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300 border border-rose-400"
                              : "bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-400"
                          }`}
                        >
                          {seg.classDiff}
                        </span>
                      )}
                    </div>
                    <div className="text-[#6E472B] dark:text-[#DECAB1] tabular-nums">
                      {[
                        seg.date,
                        seg.time,
                        seg.bookingClass ? `${pick("Cls", "Cls")} ${seg.bookingClass}` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Commentaires CM & Remarques (affichés directement dans le dossier) */}
          {(resolvedCmRemarks.length > 0 || passenger.othsRemarks.length > 0 || isPassengerUpgrade(passenger) || isPassengerDowngrade(passenger)) && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-bold text-[#321B0A] dark:text-[#FAF7F2] uppercase tracking-wider text-[11px]">
                  <MessageSquareText className="w-3.5 h-3.5 text-[#E89C1D]" />
                  {pick("Commentaires Agent (CM) & Remarques", "Agent Comments (CM) & Remarks")}
                  {resolvedCmRemarks.length > 0 && (
                    <span className="font-mono text-[#8C5214] dark:text-[#F7BA42]">
                      ({resolvedCmRemarks.length})
                    </span>
                  )}
                </div>
              </div>
              <div className="border border-[#E89C1D]/50 dark:border-[#5C351B] bg-[#FDF4E3]/60 dark:bg-[#28170C] rounded-xl p-3 font-mono text-[#321B0A] dark:text-[#FAF7F2] space-y-1.5">
                {resolvedCmRemarks.map((r, i) => {
                  const hasUg = /\b(?:UG|UPG|UPGRADE)\b/i.test(r);
                  const hasDg = /\b(?:DG|DOWNGRADE)\b/i.test(r);
                  return (
                    <div key={`c-${i}`} className="flex items-start justify-between gap-2">
                      <div className="break-words">{r}</div>
                      {(hasUg || hasDg) && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                            hasUg ? "bg-emerald-600 text-white" : "bg-rose-600 text-white"
                          }`}
                        >
                          {hasUg ? "UG" : "DG"}
                        </span>
                      )}
                    </div>
                  );
                })}
                {passenger.othsRemarks.map((r, i) => (
                  <div key={`o-${i}`} className="text-[#6E472B] dark:text-[#DECAB1]">
                    {r}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Section Bébé Accompagné (INF / IFET) */}
          {hasInfant && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-bold text-[#321B0A] dark:text-[#FAF7F2] uppercase tracking-wider text-[11px]">
                  <BabyBottleIcon className="w-4 h-4" title={pick("Bébé (INF / IFET)", "Infant (INF / IFET)")} />
                  {pick("Bébé Accompagné (INF / IFET)", "Accompanying Infant (INF / IFET)")}
                </div>
                {resolvedInfant?.ticket && (
                  <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209]">
                    IFET
                  </span>
                )}
              </div>

              {resolvedInfant ? (
                <div className="bg-[#FDF4E3] dark:bg-[#2E1A0D] border border-[#E89C1D]/60 dark:border-[#E89C1D]/50 rounded-xl p-4 space-y-3">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono tabular-nums">
                    <div>
                      <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                        {pick("Nom du bébé", "Infant Last Name")}
                      </div>
                      <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                        {resolvedInfant.lastName || "—"}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                        {pick("Prénom du bébé", "Infant First Name")}
                      </div>
                      <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                        {resolvedInfant.firstName || "—"}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                        {pick("Date de naissance", "Date of Birth")}
                      </div>
                      <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2] mt-0.5">
                        {resolvedInfant.birthDate
                          ? formatDcsBirthDate(resolvedInfant.birthDate, language)
                          : pick("Non renseignée", "Not provided")}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#8C5214] dark:text-[#F7BA42] font-sans uppercase font-semibold">
                        {pick("N° Billet Bébé (IFET)", "Infant Ticket No. (IFET)")}
                      </div>
                      <div className="font-bold text-[#4C2812] dark:text-[#F7BA42] mt-0.5 break-all">
                        {resolvedInfant.ticket?.ticketNumber || pick("Non renseigné", "Not provided")}
                      </div>
                    </div>
                  </div>

                  {resolvedInfant.ticket && (
                    <div className="pt-2.5 border-t border-[#E6D7C3] dark:border-[#4C2812] flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                      <div>
                        {resolvedInfant.ticket.couponNumber
                          ? `${pick("Coupon", "Coupon")} ${resolvedInfant.ticket.couponNumber}`
                          : pick("Coupon IFET", "IFET Coupon")}{" "}
                        · {resolvedInfant.ticket.date} · {pick("Classe", "Class")}{" "}
                        {resolvedInfant.ticket.bookingClass} · {pick("Parcours", "Route")}{" "}
                        {resolvedInfant.ticket.route}
                      </div>
                      <span
                        className={`font-bold px-2 py-0.5 rounded ${
                          resolvedInfant.ticket.status === "USED"
                            ? "bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300"
                            : "bg-white dark:bg-[#1F1209] text-[#4C2812] dark:text-[#F7BA42] border border-[#E6D7C3] dark:border-[#5C351B]"
                        }`}
                      >
                        {resolvedInfant.ticket.status}
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-[#FDF4E3] dark:bg-[#2E1A0D] border border-[#E89C1D]/50 rounded-xl p-3 text-[#6E472B] dark:text-[#DECAB1]">
                  {pick(
                    "Code INF présent (détails IFET non inclus dans l'extrait DCS).",
                    "INF code present (IFET details not included in DCS extract)."
                  )}
                </div>
              )}
            </div>
          )}

          {/* Section 1: Bagages & Franchise */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-bold text-[#321B0A] dark:text-[#FAF7F2] uppercase tracking-wider text-[11px]">
                <Luggage className="w-3.5 h-3.5 text-[#4C2812] dark:text-[#F7BA42]" />
                {pick("Bagages Enregistrés", "Checked Baggage")} ({actualBags} pcs ·{" "}
                {passenger.hasMissingBaggageWeight && passenger.totalBagWeight === 0
                  ? pick("Poids manquant", "Weight missing")
                  : `${passenger.totalBagWeight} kg`}
                )
              </div>
              <span className="text-[11px] font-mono text-[#6E472B] dark:text-[#DECAB1]">
                {pick("Franchise", "Allowance")} : {passenger.allowedBagsCount} pcs max · {passenger.allowedTotalWeight} kg {pick("cumulés", "total")}
                {isPassengerWebCheckin(passenger) ? pick(" (+1 sac / +5 kg WB)", " (+1 bag / +5 kg WB)") : ""}
              </span>
            </div>

            {passenger.hasMissingBaggageWeight && (
              <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-700/70 bg-amber-50/90 dark:bg-amber-950/40 text-amber-950 dark:text-amber-200 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-bold text-xs">
                    {pick(
                      "Poids bagage(s) non spécifié(s) dans le manifeste",
                      "Baggage weight(s) not specified in manifest"
                    )}
                  </div>
                  {(passenger.missingBaggageWeightDetails || []).map((detail, idx) => (
                    <div key={idx} className="text-[11px]">
                      · {translateMissingBaggageDetail(detail, language)}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div
              className={`p-3 rounded-xl border flex items-start gap-2.5 ${
                passenger.baggageCompliance === "CONFORME"
                  ? "bg-emerald-50/70 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-900 dark:text-emerald-200"
                  : passenger.baggageCompliance === "COUVERT_EMD"
                  ? "bg-[#FDF4E3] dark:bg-[#2E1A0D] border-[#E89C1D]/60 text-[#321B0A] dark:text-[#FAF7F2]"
                  : "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/70 text-rose-900 dark:text-rose-200"
              }`}
            >
              {passenger.baggageCompliance === "CONFORME" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
              ) : passenger.baggageCompliance === "COUVERT_EMD" ? (
                <CreditCard className="w-4 h-4 text-[#8C5214] dark:text-[#F7BA42] shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-700 dark:text-rose-400 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <div className="font-bold">
                  {passenger.baggageCompliance === "CONFORME"
                    ? pick("Conforme à la franchise KP", "Compliant with KP allowance")
                    : passenger.baggageCompliance === "COUVERT_EMD"
                    ? pick("Couvert par EMD / AE", "Covered by EMD / AE")
                    : pick("Écart franchise sans EMD", "Allowance excess without EMD")}
                </div>
                {passenger.baggageDeviations.map((dev, i) => (
                  <div key={i} className="text-[11px]">
                    · {translateBaggageDeviation(dev, language)}
                  </div>
                ))}
              </div>
            </div>

            {passenger.bags.length > 0 ? (
              <div className="border border-[#E6D7C3] dark:border-[#4C2812] bg-white dark:bg-[#28170C] rounded-xl divide-y divide-[#E6D7C3]/60 dark:divide-[#4C2812]/70">
                {passenger.bags.map((bag, i) => {
                  const isBagMissingWeight = bag.hasMissingWeight || bag.weight <= 0;
                  return (
                    <div
                      key={`${bag.tag}-${i}`}
                      className="px-3.5 py-2 flex items-center justify-between font-mono tabular-nums"
                    >
                      <div>
                        <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">{bag.tag}</span>
                        {bag.marker && (
                          <span className="ml-1.5 text-[10px] font-bold text-[#8C5214] dark:text-[#F7BA42]">
                            [{bag.marker}]
                          </span>
                        )}
                        <span className="ml-2 text-[#6E472B] dark:text-[#DECAB1]">
                          → {bag.carrier} {bag.destination}
                        </span>
                      </div>
                      {isBagMissingWeight ? (
                        <span className="px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700/70 text-[11px] font-sans font-bold">
                          {pick("Poids non spécifié", "Weight missing")}
                        </span>
                      ) : (
                        <span className="font-bold text-[#4C2812] dark:text-[#F7BA42]">
                          {bag.weight} kg
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : actualBags > 0 ? (
              <div className="text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 rounded-xl px-3.5 py-2 text-xs font-medium">
                {pick(
                  `${actualBags} bagage(s) déclaré(s) sans numéro de talon détaillé ni poids spécifié.`,
                  `${actualBags} bag(s) declared without detailed tag number or specified weight.`
                )}
              </div>
            ) : (
              <div className="text-[#6E472B] dark:text-[#DECAB1] italic px-1">
                {pick("Aucun bagage enregistré en soute (NB / 0).", "No checked baggage (NB / 0).")}
              </div>
            )}
          </div>

          {/* Section 2: Ancillaries AE & EMD */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-[#321B0A] dark:text-[#FAF7F2] uppercase tracking-wider text-[11px] flex-wrap">
                <Receipt className="w-3.5 h-3.5 text-[#E89C1D]" />
                <span>
                  {pick("Services (AE) & EMD", "Services (AE) & EMD")} ({uniqueEmdNumbers.length})
                </span>
                {auditedEmdDetails.length > 0 && (
                  <span className="font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 normal-case">
                    · {auditedEmdDetails.length}/{uniqueEmdNumbers.length} ·{" "}
                    {formatCurrencyAmount(
                      computeEmdTotalInCurrency(
                        auditedEmdDetails,
                        displayCurrency,
                        xofRates,
                        "totalValue"
                      ).total,
                      displayCurrency,
                      language === "fr" ? "fr-FR" : "en-US"
                    )}
                  </span>
                )}
              </div>

              {uniqueEmdNumbers.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    exportPassengerEmdAuditToPDF({
                      passenger,
                      flight,
                      emdDetailsMap,
                      xofRates,
                      targetCurrency: displayCurrency,
                      language,
                    })
                  }
                  className="px-2.5 py-1 rounded-lg bg-[#4C2812] dark:bg-[#E89C1D] hover:bg-[#321B0A] dark:hover:bg-[#F7BA42] text-[#F7BA42] dark:text-[#1F1209] text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer"
                  title={pick(
                    "Exporter l'audit EMD en PDF",
                    "Export EMD audit to PDF"
                  )}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>{pick("PDF Audit EMD", "EMD Audit PDF")}</span>
                </button>
              )}
            </div>

            {allLegAncillaries.length > 0 || uniqueEmdNumbers.length > 0 ? (
              <div className="space-y-2.5">
                {/* Structured Manifest EMD Cards (shown when WEMD* details are not imported) */}
                {manifestOnlyEmdNumbers.map((emdNum) => {
                  const emdRouteInfo = getCompleteEmdRouteInfo(emdNum);
                  const matchingAncs = allLegAncillaries.filter(
                    (a) => a.emdNumber && normalizeEmdNumber(a.emdNumber) === emdNum
                  );
                  const totalQty = matchingAncs.reduce(
                    (sum, a) => sum + (a.quantity && a.quantity > 0 ? a.quantity : 1),
                    0
                  );
                  const serviceCodes = Array.from(
                    new Set(
                      matchingAncs
                        .map((a) => (a.serviceType || "").trim().toUpperCase())
                        .filter(Boolean)
                    )
                  );
                  const hasUpgradeService = matchingAncs.some((a) =>
                    isUpgradeAncillary(a)
                  );
                  const weightHint = matchingAncs
                    .map((a) => a.description || "")
                    .join(" ");
                  const weightBadge = /32\s*KG|70\s*LB/i.test(weightHint)
                    ? "32kg"
                    : /23\s*KG|50\s*LB/i.test(weightHint)
                    ? "23kg"
                    : "";
                  const manifestDates = Array.from(
                    new Set(
                      matchingAncs
                        .map((a) => a.legDate)
                        .filter((v): v is string => Boolean(v))
                    )
                  );
                  const linkedTicket =
                    passenger.ticket?.paperTicketNumber ||
                    passenger.ticket?.ticketNumber;

                  return (
                    <div
                      key={`manifest-emd-${emdNum}`}
                      className="border border-[#E6D7C3] dark:border-[#5C351B] rounded-xl bg-white dark:bg-[#28170C] divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]"
                    >
                      {/* Manifest EMD Header */}
                      <div className="px-3.5 py-2.5 flex flex-wrap items-start justify-between gap-2 bg-[#FDF4E3]/70 dark:bg-[#2E1A0D]">
                        <div className="space-y-0.5 min-w-0">
                          <div className="font-mono font-bold text-[#4C2812] dark:text-[#F7BA42] flex flex-wrap items-center gap-1.5">
                            <span>EMD {emdNum}</span>
                            {emdRouteInfo.routeCouponPairs.length > 0 ? (
                              <span className="px-2 py-0.5 rounded bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] text-[10px] font-bold">
                                {pick("Parcours", "Routes")} :{" "}
                                {emdRouteInfo.formattedRoutePairs}
                              </span>
                            ) : emdRouteInfo.formattedChain ? (
                              <span className="px-2 py-0.5 rounded bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] text-[10px] font-bold">
                                {pick("Parcours", "Routes")} :{" "}
                                {emdRouteInfo.formattedChain}
                              </span>
                            ) : null}
                            {resolvedPnr && (
                              <span className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                                · {resolvedPnr}
                              </span>
                            )}
                            <span className="text-[11px] font-normal text-[#6E472B] dark:text-[#DECAB1]">
                              · {manifestDates.join(", ") || flight.date}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 font-semibold">
                              {pick(
                                "Détails du manifeste (WEMD* non importé)",
                                "Manifest details (WEMD* not imported)"
                              )}
                            </span>
                            {linkedTicket && (
                              <span className="font-mono text-[#6E472B] dark:text-[#DECAB1]">
                                · {pick("Billet", "Ticket")} {linkedTicket}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-mono font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                            {serviceCodes.length > 0
                              ? serviceCodes.join(" / ")
                              : "EMD"}
                          </div>
                          {matchingAncs.length > 0 && (
                            <div className="font-mono text-[10px] font-semibold text-[#8C5214] dark:text-[#F7BA42]">
                              {totalQty}×
                              {weightBadge
                                ? weightBadge
                                : hasUpgradeService
                                ? "Upgrade"
                                : pick("Service AE", "AE Service")}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Coupon / Segment details derived from manifest AE lines */}
                      {matchingAncs.length > 0 ? (
                        <div className="divide-y divide-[#F0E6D6] dark:divide-[#3A2212]">
                          {matchingAncs.map((anc, ancIdx) => {
                            const isUpAnc = isUpgradeAncillary(anc);
                            const routeLabel =
                              formatEmdRouteCouponLabel(
                                anc.route,
                                anc.emdCoupon
                              ) ||
                              anc.route ||
                              `${flight.origin}${passenger.destination}`;
                            const aeStatus =
                              anc.rawHeader.match(/\/([A-Z]{2})\/\d+/)?.[1] ||
                              "HI";
                            return (
                              <div
                                key={`${emdNum}-${ancIdx}`}
                                className="px-3.5 py-2 space-y-1 font-mono text-[11px]"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {isUpAnc && (
                                      <span className="px-1.5 py-0.5 rounded bg-indigo-600 text-white font-sans text-[10px] font-bold uppercase">
                                        UPGRADE
                                      </span>
                                    )}
                                    <span className="font-bold text-[#8C5214] dark:text-[#F7BA42]">
                                      {routeLabel}
                                    </span>
                                    <span className="text-[#6E472B] dark:text-[#DECAB1]">
                                      · {anc.flightCode || `${flight.airline} ${flight.flightNumber}`} ·{" "}
                                      {anc.serviceType}
                                      {` · Qté ${anc.quantity && anc.quantity > 0 ? anc.quantity : 1}`}
                                    </span>
                                  </div>
                                  <span className="px-1.5 py-0.5 rounded bg-[#F3E9D8] dark:bg-[#3A2212] text-[#4C2812] dark:text-[#F7BA42] font-bold text-[10px]">
                                    {aeStatus}
                                  </span>
                                </div>
                                {anc.description && (
                                  <div className="text-[#321B0A] dark:text-[#FAF7F2]">
                                    {anc.description}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                          <span>
                            {flight.airline} {flight.flightNumber} ·{" "}
                            {emdRouteInfo.formattedChain ||
                              `${flight.origin} → ${passenger.destination}`}
                          </span>
                          <span className="font-sans text-[10px] italic">
                            {pick(
                              "Importez WEMD* pour le détail complet des coupons et montants",
                              "Import WEMD* for full coupon & amount details"
                            )}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Standalone AE lines with NO EMD number (e.g. UPGRADE without EMD) */}
                {standaloneAeWithoutEmd.length > 0 && (
                  <div className="border border-[#E6D7C3] dark:border-[#4C2812] rounded-xl divide-y divide-[#E6D7C3]/60 dark:divide-[#4C2812]/70 bg-white dark:bg-[#28170C]">
                    {standaloneAeWithoutEmd.map((anc, idx) => {
                      const isUpAnc = isUpgradeAncillary(anc);
                      const formattedAncRoute = formatEmdRouteCouponLabel(
                        anc.route,
                        anc.emdCoupon
                      );
                      return (
                        <div
                          key={`no-emd-${idx}`}
                          className={`px-3.5 py-2.5 space-y-1 ${
                            isUpAnc ? "bg-rose-50/70 dark:bg-rose-950/30" : ""
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 font-mono font-semibold text-[#321B0A] dark:text-[#FAF7F2]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {isUpAnc && (
                                <span className="px-1.5 py-0.5 rounded font-sans text-[10px] font-bold uppercase bg-rose-600 text-white">
                                  UPGRADE ({anc.serviceType})
                                </span>
                              )}
                              <span>
                                {anc.flightCode} · {anc.serviceType}
                                {anc.quantity ? ` · Qté ${anc.quantity}` : ""}
                              </span>
                              {isUpAnc && (
                                <span className="ml-1 px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-700 font-sans text-[10px] font-bold">
                                  {pick("Non-compliance : Aucun EMD émis", "Non-compliant: No EMD issued")}
                                </span>
                              )}
                            </div>
                            {formattedAncRoute && (
                              <span className="px-2 py-0.5 rounded bg-[#F3E9D8] dark:bg-[#3A2212] text-[#4C2812] dark:text-[#F7BA42] text-[11px] font-bold">
                                {formattedAncRoute}
                              </span>
                            )}
                          </div>
                          {anc.description && (
                            <div className="text-[#6E472B] dark:text-[#DECAB1]">
                              {anc.description}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Audited WEMD* Cards (single flat elevation, zero duplicate EMD labels) */}
                {auditedEmdDetails.map((detail) => {
                  const iss = getEmdIssuanceInfo(detail);
                  const ptLabel = formatIssuingPointLabel(iss.issuingPointCode, language);
                  const cls = classifyEmdBaggagePieces(detail);
                  const emdRouteInfo = getCompleteEmdRouteInfo(detail.emdNumber, detail);
                  const pieceParts = [
                    cls.pieces32kg > 0 ? `${cls.pieces32kg}×32kg` : "",
                    cls.pieces23kg > 0 ? `${cls.pieces23kg}×23kg` : "",
                    cls.specialBagPieces > 0 ? `${cls.specialBagPieces}×Spéc.` : "",
                    cls.inFlightUpgradeCount > 0 ? `${cls.inFlightUpgradeCount}×Upgrade` : "",
                  ].filter(Boolean);
                  const isOriginStation =
                    iss.issuingStation && iss.issuingStation === flight.origin;
                  const linkedAeDesc = passenger.ancillaries
                    .filter(
                      (a) =>
                        a.emdNumber &&
                        normalizeEmdNumber(a.emdNumber) === detail.emdNumber &&
                        a.description
                    )
                    .map((a) => a.description)
                    .join(" · ");

                  return (
                    <div
                      key={detail.emdNumber}
                      className="border border-[#E89C1D]/60 dark:border-[#E89C1D]/50 rounded-xl bg-white dark:bg-[#28170C] divide-y divide-[#E6D7C3]/70 dark:divide-[#4C2812]"
                    >
                      {/* Header + Station/Agent/STA */}
                      <div className="px-3.5 py-2.5 flex flex-wrap items-start justify-between gap-2 bg-[#FDF4E3]/60 dark:bg-[#2E1A0D]">
                        <div className="space-y-0.5 min-w-0">
                          <div className="font-mono font-bold text-[#4C2812] dark:text-[#F7BA42] flex flex-wrap items-center gap-1.5">
                            <span>EMD {detail.emdNumber}</span>
                            {(emdRouteInfo.formattedRoutePairs || emdRouteInfo.formattedChain) && (
                              <span className="px-2 py-0.5 rounded bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] text-[10px] font-bold">
                                {pick("Parcours", "Routes")} : {emdRouteInfo.formattedRoutePairs || emdRouteInfo.formattedChain}
                              </span>
                            )}
                            {detail.pnr && (
                              <span className="text-[11px] font-semibold text-[#6E472B] dark:text-[#DECAB1]">
                                · {detail.pnr}
                              </span>
                            )}
                            {detail.dateOfIssue && (
                              <span className="text-[11px] font-normal text-[#6E472B] dark:text-[#DECAB1]">
                                · {detail.dateOfIssue}
                              </span>
                            )}
                          </div>
                          {(iss.issuingStation || iss.issuingAgent || iss.issuingStationNumber) && (
                            <div className="font-mono text-[11px] text-[#321B0A] dark:text-[#FAF7F2]">
                              {iss.issuingStation ? (
                                <span>
                                  {pick("Station", "Station")} <strong>{iss.issuingStation}</strong>
                                  {iss.issuingPointCode
                                    ? ` (${iss.issuingPointCode}${ptLabel ? ` - ${ptLabel}` : ""})`
                                    : ""}
                                </span>
                              ) : null}
                              {iss.issuingAgent ? (
                                <span title={iss.issuingAgent}>
                                  {" "}· Agent{" "}
                                  <strong>
                                    {resolveAgentName({
                                      compositeCode: iss.issuingAgent,
                                      station: iss.issuingStation,
                                      signIn: iss.issuingAgentSignIn,
                                    })}
                                  </strong>
                                </span>
                              ) : null}
                              {iss.issuingStationNumber ? (
                                <span> · STA-<strong>{iss.issuingStationNumber}</strong></span>
                              ) : null}
                              {iss.issuingStation && (
                                <span
                                  className={`ml-1.5 font-sans font-semibold ${
                                    isOriginStation
                                      ? "text-emerald-700 dark:text-emerald-400"
                                      : "text-amber-700 dark:text-amber-400"
                                  }`}
                                >
                                  ·{" "}
                                  {isOriginStation
                                    ? pick(`Station départ (${flight.origin})`, `Dep. station (${flight.origin})`)
                                    : pick(`Émis hors ${flight.origin}`, `Issued outside ${flight.origin}`)}
                                </span>
                              )}
                            </div>
                          )}
                          {(detail.issuedInConnectionWith || linkedAeDesc) && (
                            <div className="font-mono text-[10px] text-[#6E472B] dark:text-[#DECAB1] truncate">
                              {detail.issuedInConnectionWith
                                ? `${pick("Billet", "Ticket")} ${detail.issuedInConnectionWith}`
                                : ""}
                              {detail.issuedInConnectionWith && linkedAeDesc ? " · " : ""}
                              {linkedAeDesc}
                            </div>
                          )}
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-mono font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                            {detail.reasonForIssuance || "—"}
                          </div>
                          {pieceParts.length > 0 && (
                            <div className="font-mono text-[10px] font-semibold text-[#8C5214] dark:text-[#F7BA42]">
                              {pieceParts.join(" · ")}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Parcours & Reason par parcours (sans prix par parcours) */}
                      {detail.coupons.length > 0 && (
                        <div className="divide-y divide-[#F0E6D6] dark:divide-[#3A2212]">
                          {detail.coupons.map((cpn) => (
                            <div
                              key={cpn.couponNumber}
                              className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-[#8C5214] dark:text-[#F7BA42]">
                                  {formatEmdRouteCouponLabel(cpn.route, cpn.couponNumber)}
                                </span>
                                <span className="text-[#6E472B] dark:text-[#DECAB1]">
                                  · {cpn.airline} · {cpn.rfisc}
                                  {cpn.quantity !== undefined ? ` · Qté ${cpn.quantity}` : ""}
                                </span>
                                {cpn.reasonForIssuanceSubCode && (
                                  <span className="text-[#4C2812] dark:text-[#FAF7F2]">
                                    · {cpn.reasonForIssuanceSubCode}
                                  </span>
                                )}
                              </div>
                              <span
                                className={`font-bold text-[10px] ${
                                  cpn.status === "USED"
                                    ? "text-emerald-700 dark:text-emerald-400"
                                    : "text-[#6E472B] dark:text-[#DECAB1]"
                                }`}
                              >
                                {cpn.status || "—"}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Values + FOP */}
                      <div className="px-3.5 py-2.5 grid grid-cols-3 gap-3 font-mono tabular-nums">
                        <div>
                          <div className="text-[9px] font-sans uppercase font-bold text-[#8C5214] dark:text-[#F7BA42]">
                            BASE
                          </div>
                          <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                            {formatEmdMonetaryValue(
                              detail.baseValue,
                              language === "fr" ? "fr-FR" : "en-US"
                            )}
                          </div>
                        </div>
                        <div>
                          <div className="text-[9px] font-sans uppercase font-bold text-[#8C5214] dark:text-[#F7BA42]">
                            EQUIV
                          </div>
                          <div className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">
                            {detail.equivValue
                              ? formatEmdMonetaryValue(
                                  detail.equivValue,
                                  language === "fr" ? "fr-FR" : "en-US"
                                )
                              : "—"}
                          </div>
                        </div>
                        <div>
                          <div className="text-[9px] font-sans uppercase font-bold text-[#8C5214] dark:text-[#F7BA42]">
                            TOTAL
                          </div>
                          <div className="font-bold text-[#4C2812] dark:text-[#F7BA42]">
                            {formatEmdMonetaryValue(
                              detail.totalValue,
                              language === "fr" ? "fr-FR" : "en-US"
                            )}
                          </div>
                          {detail.totalValue &&
                            detail.totalValue.currency.trim().toUpperCase() !==
                              displayCurrency && (
                              <div className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400">
                                ≈{" "}
                                {formatCurrencyAmount(
                                  convertEmdDetailToCurrency(
                                    detail,
                                    displayCurrency,
                                    xofRates,
                                    "totalValue"
                                  ),
                                  displayCurrency,
                                  language === "fr" ? "fr-FR" : "en-US"
                                )}
                              </div>
                            )}
                        </div>
                      </div>

                      <div className="px-3.5 py-2 flex flex-wrap items-baseline justify-between gap-2 font-mono text-[11px]">
                        <div>
                          <span className="font-sans text-[9px] uppercase font-bold text-[#8C5214] dark:text-[#F7BA42] mr-1.5">
                            FOP
                          </span>
                          <span className="font-semibold text-[#321B0A] dark:text-[#FAF7F2] break-all">
                            {detail.fopEntries.length > 0
                              ? detail.fopEntries
                                  .map(
                                    (f) =>
                                      `${formatFopMethodLabel(f.methodCode, language)}${
                                        f.methodDetails !== f.methodCode ? ` (${f.methodDetails})` : ""
                                      }${f.amount ? ` · ${f.amount}` : ""}${
                                        f.approvalCode ? ` · APP ${f.approvalCode}` : ""
                                      }`
                                  )
                                  .join(" / ")
                              : detail.fopSummary || "—"}
                          </span>
                        </div>
                      </div>

                      {detail.endorsementsRestrictions && (
                        <div className="px-3.5 py-2 flex items-start gap-1.5 text-[11px] bg-amber-50/50 dark:bg-amber-950/20">
                          <MessageSquareText className="w-3.5 h-3.5 text-[#8C5214] dark:text-[#F7BA42] shrink-0 mt-0.5" />
                          <div className="font-mono text-[#321B0A] dark:text-[#FAF7F2]">
                            <span className="font-sans text-[9px] uppercase font-bold text-[#8C5214] dark:text-[#F7BA42] mr-1.5">
                              ENDORSEMENTS
                            </span>
                            {detail.endorsementsRestrictions}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-[#6E472B] dark:text-[#DECAB1] px-1">
                {pick("Aucun service AE ou EMD rattaché.", "No AE service or EMD attached.")}
              </div>
            )}
          </div>

          {/* Section 3: Billet, Fidélité & Correspondances */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-bold text-[#321B0A] dark:text-[#FAF7F2] uppercase tracking-wider text-[11px]">
                <Ticket className="w-3.5 h-3.5 text-[#4C2812] dark:text-[#F7BA42]" />
                {pick("Titre de Transport", "Travel Document / Ticket")}
              </div>
              <div className="border border-[#E6D7C3] dark:border-[#4C2812] bg-white dark:bg-[#28170C] rounded-xl p-3 font-mono space-y-1">
                {passenger.ticket ? (
                  <>
                    <div
                      className={`font-bold ${
                        isPassengerPaperTicket(passenger)
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-[#321B0A] dark:text-[#FAF7F2]"
                      }`}
                    >
                      {isPassengerPaperTicket(passenger)
                        ? `${pick("Billet Papier", "Paper Ticket")} : ${passenger.ticket.paperTicketNumber || passenger.ticket.ticketNumber}`
                        : passenger.ticket.ticketNumber}
                    </div>
                    <div className="text-[#6E472B] dark:text-[#DECAB1] flex flex-wrap items-center gap-1.5">
                      <span>
                        Coupon {passenger.ticket.couponNumber} · {passenger.ticket.date} · {pick("Classe", "Class")}{" "}
                        {passenger.ticket.bookingClass}
                      </span>
                      {resolvedClassDiff === "UP" && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold text-[10px]">
                          UP ({passenger.bookingClass}/{passenger.ticket.bookingClass})
                        </span>
                      )}
                      {resolvedClassDiff === "DG" && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold text-[10px]">
                          DG ({passenger.bookingClass}/{passenger.ticket.bookingClass})
                        </span>
                      )}
                      {resolvedClassDiff === "ETO" && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500 text-[#1F1209] font-bold text-[10px]">
                          ETO ({passenger.bookingClass}/{passenger.ticket.bookingClass})
                        </span>
                      )}
                    </div>
                    <div className="text-[#6E472B] dark:text-[#DECAB1]">
                      {pick("Parcours", "Route")} {passenger.ticket.route} ·{" "}
                      <span
                        className={`font-bold ${
                          passenger.editCodes.includes("ETO") || isPassengerPaperTicket(passenger)
                            ? "text-rose-700 dark:text-rose-400"
                            : "text-emerald-700 dark:text-emerald-400"
                        }`}
                      >
                        {passenger.ticket.status}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="text-[#8C5214]/70 dark:text-[#DECAB1]/70 font-sans">
                    {pick("Aucun billet électronique", "No electronic ticket")}
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-bold text-[#321B0A] dark:text-[#FAF7F2] uppercase tracking-wider text-[11px]">
                <Award className="w-3.5 h-3.5 text-[#E89C1D]" />
                {pick("Programme Fidélité", "Loyalty Program")}
              </div>
              <div className="border border-[#E6D7C3] dark:border-[#4C2812] bg-white dark:bg-[#28170C] rounded-xl p-3 font-mono space-y-1">
                {passenger.kpFrequentFlyer && (
                  <div className="text-[#4C2812] dark:text-[#F7BA42] font-semibold">
                    FF ASKY : {passenger.kpFrequentFlyer.number}
                    {passenger.kpFrequentFlyer.tier
                      ? ` (${passenger.kpFrequentFlyer.tier})`
                      : ""}
                  </div>
                )}
                {passenger.partnerFrequentFlyer && (
                  <div className="text-[#8C5214] dark:text-[#E89C1D] font-semibold">
                    FQTV {passenger.partnerFrequentFlyer.carrier} :{" "}
                    {passenger.partnerFrequentFlyer.number}
                  </div>
                )}
                {!passenger.kpFrequentFlyer && !passenger.partnerFrequentFlyer && (
                  <div className="text-[#8C5214]/70 dark:text-[#DECAB1]/70 font-sans">
                    {pick("Aucun numéro FF / FQTV", "No FF / FQTV number")}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Correspondances */}
          {(passenger.inboundFlight || passenger.outboundFlight) && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 font-bold text-[#321B0A] dark:text-[#FAF7F2] uppercase tracking-wider text-[11px]">
                <Plane className="w-3.5 h-3.5 text-[#4C2812] dark:text-[#F7BA42]" />
                {pick("Correspondances Aériennes", "Flight Connections")}
              </div>
              <div className="border border-[#E6D7C3] dark:border-[#4C2812] bg-white dark:bg-[#28170C] rounded-xl p-3 space-y-2 font-mono">
                {passenger.inboundFlight && (() => {
                  const ib = passenger.inboundFlight;
                  const ibOrig = (ib.origin || "").trim().toUpperCase();
                  const ibDest = (ib.destination || flight.origin || "").trim().toUpperCase();
                  const ibEq = resolveCodeshareEquivalence(ib.carrier, ib.flightNumber);
                  return (
                    <div className="text-[#6E472B] dark:text-[#DECAB1] space-y-0.5">
                      <div>
                        <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">{pick("Entrant (IB)", "Inbound (IB)")} :</span>{" "}
                        <span className="font-bold text-[#8C5214] dark:text-[#F7BA42]">
                          {ib.carrier}
                          {ib.flightNumber} · {ibOrig || "?"} → {ibDest || "?"}
                        </span>
                        {ibEq.operatedEntry && (
                          <span className="ml-1.5 text-sky-700 dark:text-sky-300 font-semibold">
                            (op. {ibEq.operatedEntry.operated})
                          </span>
                        )}
                        {ib.date && <span className="ml-1.5">· {ib.date}</span>}
                        {ib.time && <span className="ml-1.5">· {ib.timeType} {ib.time}</span>}
                      </div>
                      <div className="text-[10px] opacity-75">{ib.rawLine}</div>
                    </div>
                  );
                })()}
                {passenger.outboundFlight && (() => {
                  const ob = passenger.outboundFlight;
                  const obOrig = (ob.origin || passenger.destination || "").trim().toUpperCase();
                  const obDest = (ob.destination || "").trim().toUpperCase();
                  const obEq = resolveCodeshareEquivalence(ob.carrier, ob.flightNumber);
                  return (
                    <div className="text-[#6E472B] dark:text-[#DECAB1] space-y-0.5">
                      <div>
                        <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2]">{pick("Sortant (OB)", "Outbound (OB)")} :</span>{" "}
                        <span className="font-bold text-[#8C5214] dark:text-[#F7BA42]">
                          {ob.carrier}
                          {ob.flightNumber} · {obOrig || "?"} → {obDest || "?"}
                        </span>
                        {obEq.operatedEntry && (
                          <span className="ml-1.5 text-sky-700 dark:text-sky-300 font-semibold">
                            (op. {obEq.operatedEntry.operated})
                          </span>
                        )}
                        {ob.date && <span className="ml-1.5">· {ob.date}</span>}
                        {ob.time && <span className="ml-1.5">· {ob.timeType} {ob.time}</span>}
                      </div>
                      <div className="text-[10px] opacity-75">{ob.rawLine}</div>
                    </div>
                  );
                })()}
              </div>
            </div>
          )}

          {/* Edit Codes décodés */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-[#321B0A] dark:text-[#FAF7F2] uppercase tracking-wider text-[11px]">
                {pick("Edit Codes Décodés", "Decoded Edit Codes")} ({passenger.editCodes.length})
              </span>
            </div>

            <div className="border border-[#E6D7C3] dark:border-[#4C2812] bg-white dark:bg-[#28170C] rounded-xl p-3 space-y-1.5">
              {passenger.editCodes.map((code) => (
                <div key={code} className="flex items-start gap-2.5 text-[11px]">
                  <span className="font-mono font-bold text-[#4C2812] dark:text-[#F7BA42] w-10 shrink-0">
                    {code}
                  </span>
                  <span className="text-[#6E472B] dark:text-[#DECAB1]">
                    {getEditCodeLabel(code, language)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
