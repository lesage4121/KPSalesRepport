/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  CreditCard,
  Luggage,
  Plane,
  Search,
  Ticket,
  Users,
  X,
} from "lucide-react";
import { ManifestFlight } from "../../types";
import { useLanguage } from "../../context/LanguageContext";

type TargetTab =
  | "analytics"
  | "schedule"
  | "manifest"
  | "emd-management"
  | "bag-excess"
  | "ticket-revenue"
  | "refund-protect"
  | "agents";

interface GlobalQuickSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  flights: ManifestFlight[];
  onNavigateTab: (tab: TargetTab) => void;
  onOpenManifestFlight: (flightId: string) => void;
  onOpenAnalyticsFlight: (flightNumber: string) => void;
}

interface FlightHit {
  id: string;
  code: string;
  flightNumber: string;
  date: string;
  route: string;
  paxCount: number;
}

interface PaxHit {
  key: string;
  flightId: string;
  flightLabel: string;
  name: string;
  pnr: string;
  seat: string;
  destination: string;
  bagDest: string;
}

interface BagHit {
  key: string;
  flightId: string;
  flightLabel: string;
  tag: string;
  weight: number;
  dest: string;
  paxName: string;
  pnr: string;
}

interface DocHit {
  key: string;
  kind: "EMD" | "TICKET";
  number: string;
  flightLabel: string;
  paxName: string;
  pnr: string;
}

const MAX_FLIGHTS = 8;
const MAX_PAX = 12;
const MAX_BAGS = 10;
const MAX_DOCS = 12;

export const GlobalQuickSearchModal: React.FC<GlobalQuickSearchModalProps> = ({
  isOpen,
  onClose,
  flights,
  onNavigateTab,
  onOpenManifestFlight,
  onOpenAnalyticsFlight,
}) => {
  const { pick } = useLanguage();
  const [query, setQuery] = useState("");
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery("");
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const trimmed = query.trim().toUpperCase();

  const results = useMemo(() => {
    const flightHits: FlightHit[] = [];
    const paxHits: PaxHit[] = [];
    const bagHits: BagHit[] = [];
    const docHits: DocHit[] = [];

    if (trimmed.length < 2) {
      return { flightHits, paxHits, bagHits, docHits };
    }

    const seenDocs = new Set<string>();

    for (const fl of flights) {
      const code = `${fl.airline || "KP"}${fl.flightNumber}`.toUpperCase();
      const flightLabel = `${fl.airline || "KP"} ${fl.flightNumber} · ${fl.date} · ${fl.origin}`;
      const route = `${fl.origin} → ${fl.primaryDestination || "-"}`;

      if (
        flightHits.length < MAX_FLIGHTS &&
        (code.includes(trimmed) ||
          fl.flightNumber.toUpperCase().includes(trimmed) ||
          `${fl.airline || "KP"} ${fl.flightNumber}`.toUpperCase().includes(trimmed) ||
          fl.origin.toUpperCase().includes(trimmed) ||
          (fl.primaryDestination || "").toUpperCase().includes(trimmed) ||
          fl.date.toUpperCase().includes(trimmed))
      ) {
        flightHits.push({
          id: fl.id,
          code: `${fl.airline || "KP"} ${fl.flightNumber}`,
          flightNumber: fl.flightNumber,
          date: fl.date,
          route,
          paxCount: fl.grandTotals?.passengersCount ?? fl.passengers.length,
        });
      }

      if (
        paxHits.length >= MAX_PAX &&
        bagHits.length >= MAX_BAGS &&
        docHits.length >= MAX_DOCS
      ) {
        continue;
      }

      for (const pax of fl.passengers) {
        const pnr = (pax.pnr || "").toUpperCase();
        const name = (pax.fullNameDisplay || `${pax.lastName} ${pax.firstName}`).trim();
        const nameUpper = name.toUpperCase();

        if (
          paxHits.length < MAX_PAX &&
          (nameUpper.includes(trimmed) || (pnr && pnr.includes(trimmed)))
        ) {
          paxHits.push({
            key: `${fl.id}-${pax.id}`,
            flightId: fl.id,
            flightLabel,
            name,
            pnr: pnr || "-",
            seat: pax.seat || "-",
            destination: pax.destination || "-",
            bagDest: pax.baggageDestination || "-",
          });
        }

        if (bagHits.length < MAX_BAGS && pax.bags && pax.bags.length > 0) {
          for (const bag of pax.bags) {
            if (bagHits.length >= MAX_BAGS) break;
            if (bag.tag && bag.tag.toUpperCase().includes(trimmed)) {
              bagHits.push({
                key: `${fl.id}-${pax.id}-${bag.tag}`,
                flightId: fl.id,
                flightLabel,
                tag: bag.tag,
                weight: bag.weight || 0,
                dest: bag.destination || pax.baggageDestination || "-",
                paxName: name,
                pnr: pnr || "-",
              });
            }
          }
        }

        if (docHits.length < MAX_DOCS) {
          const tkt = pax.ticket?.ticketNumber;
          if (tkt && tkt.toUpperCase().includes(trimmed)) {
            const dk = `TKT-${tkt}`;
            if (!seenDocs.has(dk)) {
              seenDocs.add(dk);
              docHits.push({
                key: dk,
                kind: "TICKET",
                number: tkt,
                flightLabel,
                paxName: name,
                pnr: pnr || "-",
              });
            }
          }
          if (pax.emdNumbers && pax.emdNumbers.length > 0) {
            for (const emd of pax.emdNumbers) {
              if (docHits.length >= MAX_DOCS) break;
              if (emd && emd.toUpperCase().includes(trimmed)) {
                const dk = `EMD-${emd}`;
                if (!seenDocs.has(dk)) {
                  seenDocs.add(dk);
                  docHits.push({
                    key: dk,
                    kind: "EMD",
                    number: emd,
                    flightLabel,
                    paxName: name,
                    pnr: pnr || "-",
                  });
                }
              }
            }
          }
        }
      }
    }

    return { flightHits, paxHits, bagHits, docHits };
  }, [flights, trimmed]);

  const totalHits =
    results.flightHits.length +
    results.paxHits.length +
    results.bagHits.length +
    results.docHits.length;

  const handleCopy = async (e: React.MouseEvent, value: string) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setCopiedValue(value);
      window.setTimeout(() => setCopiedValue(null), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center pt-[8vh] px-3 sm:px-6 bg-[#140B05]/65 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#5C351B] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[80vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C]">
          <Search className="w-4 h-4 text-[#8C5214] dark:text-[#F7BA42] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={pick(
              "Rechercher un PNR, passager, vol, étiquette bagage, billet ou EMD...",
              "Search PNR, passenger, flight, bag tag, ticket or EMD..."
            )}
            className="flex-1 bg-transparent text-sm font-medium text-[#321B0A] dark:text-[#FAF7F2] placeholder-[#8C6D4F] dark:placeholder-[#A68B6B] outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 text-[#6E472B] dark:text-[#DECAB1] cursor-pointer"
              title={pick("Effacer", "Clear")}
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-2 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] text-[10px] font-bold text-[#6E472B] dark:text-[#DECAB1] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] cursor-pointer"
          >
            Esc
          </button>
        </div>

        {/* Results Body */}
        <div className="overflow-y-auto p-3 space-y-4">
          {trimmed.length < 2 ? (
            <div className="py-10 px-4 text-center space-y-2">
              <p className="text-xs font-semibold text-[#4C2812] dark:text-[#F7BA42]">
                {pick(
                  "Saisissez au moins 2 caractères pour lancer la recherche globale",
                  "Type at least 2 characters to search across all loaded flights"
                )}
              </p>
              <p className="text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                {pick(
                  `${flights.length} vol(s) disponible(s) en mémoire · Recherche instantanée PNR, passagers, bagages, billets et EMD.`,
                  `${flights.length} flight(s) in memory · Instant search across PNRs, passengers, bags, tickets, and EMDs.`
                )}
              </p>
            </div>
          ) : totalHits === 0 ? (
            <div className="py-10 text-center text-xs text-[#6E472B] dark:text-[#DECAB1]">
              {pick(
                `Aucun résultat trouvé pour « ${query.trim()} ».`,
                `No results found for "${query.trim()}".`
              )}
            </div>
          ) : (
            <>
              {/* Flights */}
              {results.flightHits.length > 0 && (
                <section className="space-y-1.5">
                  <div className="px-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#8C5214] dark:text-[#F7BA42]">
                    <Plane className="w-3.5 h-3.5" />
                    <span>
                      {pick("Vols", "Flights")} ({results.flightHits.length})
                    </span>
                  </div>
                  <div className="space-y-1">
                    {results.flightHits.map((hit) => (
                      <div
                        key={hit.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] transition"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onOpenManifestFlight(hit.id);
                            onClose();
                          }}
                          className="flex-1 text-left cursor-pointer min-w-0"
                        >
                          <div className="text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2] flex items-center gap-2">
                            <span className="font-mono">{hit.code}</span>
                            <span className="text-[#8C5214] dark:text-[#F7BA42]">
                              {hit.date}
                            </span>
                            <span className="text-[#6E472B] dark:text-[#DECAB1] font-mono">
                              {hit.route}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
                            {hit.paxCount} {pick("passager(s)", "passenger(s)")} ·{" "}
                            {pick("Ouvrir dans le manifeste", "Open in manifest")}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onOpenAnalyticsFlight(hit.flightNumber);
                            onClose();
                          }}
                          className="px-2.5 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] hover:border-[#E89C1D] text-[10px] font-bold text-[#4C2812] dark:text-[#F7BA42] cursor-pointer shrink-0"
                        >
                          {pick("Analyse", "Analytics")}
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Passengers & PNRs */}
              {results.paxHits.length > 0 && (
                <section className="space-y-1.5">
                  <div className="px-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#8C5214] dark:text-[#F7BA42]">
                    <Users className="w-3.5 h-3.5" />
                    <span>
                      {pick("Passagers & PNR", "Passengers & PNRs")} (
                      {results.paxHits.length})
                    </span>
                  </div>
                  <div className="space-y-1">
                    {results.paxHits.map((hit) => (
                      <button
                        key={hit.key}
                        type="button"
                        onClick={() => {
                          onOpenManifestFlight(hit.flightId);
                          onClose();
                        }}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] transition text-left cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2] truncate">
                            {hit.name}
                          </div>
                          <div className="text-[11px] text-[#6E472B] dark:text-[#DECAB1] font-mono">
                            {hit.flightLabel} · {pick("Siège", "Seat")} {hit.seat} · Pax{" "}
                            {hit.destination} / Bag {hit.bagDest}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="px-2 py-0.5 rounded-md bg-[#4C2812] text-[#F7BA42] font-mono text-[11px] font-bold">
                            {hit.pnr}
                          </span>
                          {hit.pnr !== "-" && (
                            <span
                              role="button"
                              tabIndex={0}
                              onClick={(e) => handleCopy(e, hit.pnr)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.stopPropagation();
                                  navigator.clipboard.writeText(hit.pnr).catch(() => {});
                                }
                              }}
                              className="p-1 rounded-md hover:bg-black/10 dark:hover:bg-white/10 text-[#6E472B] dark:text-[#DECAB1]"
                              title={pick("Copier PNR", "Copy PNR")}
                            >
                              {copiedValue === hit.pnr ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </span>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Bags */}
              {results.bagHits.length > 0 && (
                <section className="space-y-1.5">
                  <div className="px-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#8C5214] dark:text-[#F7BA42]">
                    <Luggage className="w-3.5 h-3.5" />
                    <span>
                      {pick("Bagages", "Baggage")} ({results.bagHits.length})
                    </span>
                  </div>
                  <div className="space-y-1">
                    {results.bagHits.map((hit) => (
                      <button
                        key={hit.key}
                        type="button"
                        onClick={() => {
                          onNavigateTab("bag-excess");
                          onClose();
                        }}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] transition text-left cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2] flex items-center gap-2">
                            <span className="font-mono">{hit.tag}</span>
                            <span className="text-[#8C5214] dark:text-[#F7BA42] font-mono">
                              {hit.weight} kg · → {hit.dest}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#6E472B] dark:text-[#DECAB1] truncate">
                            {hit.paxName} ({hit.pnr}) · {hit.flightLabel}
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] text-[10px] font-bold text-[#4C2812] dark:text-[#F7BA42] shrink-0">
                          Bags
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Tickets & EMDs */}
              {results.docHits.length > 0 && (
                <section className="space-y-1.5">
                  <div className="px-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#8C5214] dark:text-[#F7BA42]">
                    <Ticket className="w-3.5 h-3.5" />
                    <span>
                      {pick("Billets & EMD", "Tickets & EMDs")} (
                      {results.docHits.length})
                    </span>
                  </div>
                  <div className="space-y-1">
                    {results.docHits.map((hit) => (
                      <button
                        key={hit.key}
                        type="button"
                        onClick={() => {
                          onNavigateTab(
                            hit.kind === "EMD" ? "emd-management" : "ticket-revenue"
                          );
                          onClose();
                        }}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#FAF7F2] dark:bg-[#28170C] hover:bg-[#F3E9D8] dark:hover:bg-[#3A2212] transition text-left cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2] flex items-center gap-2">
                            {hit.kind === "EMD" ? (
                              <CreditCard className="w-3.5 h-3.5 text-[#E89C1D]" />
                            ) : (
                              <Ticket className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            )}
                            <span className="font-mono">{hit.number}</span>
                          </div>
                          <div className="text-[11px] text-[#6E472B] dark:text-[#DECAB1] truncate">
                            {hit.paxName} ({hit.pnr}) · {hit.flightLabel}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="px-2 py-0.5 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] text-[10px] font-bold text-[#4C2812] dark:text-[#F7BA42]">
                            {hit.kind === "EMD"
                              ? pick("Ancilliaries", "Ancilliaries")
                              : pick("Billets", "Tickets")}
                          </span>
                          <span
                            role="button"
                            tabIndex={0}
                            onClick={(e) => handleCopy(e, hit.number)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.stopPropagation();
                                navigator.clipboard.writeText(hit.number).catch(() => {});
                              }
                            }}
                            className="p-1 rounded-md hover:bg-black/10 dark:hover:bg-white/10 text-[#6E472B] dark:text-[#DECAB1]"
                            title={pick("Copier numéro", "Copy number")}
                          >
                            {copiedValue === hit.number ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
