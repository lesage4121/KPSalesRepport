/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from "react";
import { ManifestFlight, TicketVcrDetail, TktDocumentRow } from "../types";
import {
  collectUniqueTicketNumbersFromFlights,
  enrichTicketDetailsMapWithTktDocuments,
} from "./ticketRevenue";
import {
  TKT_DOCUMENTS_UPDATED_EVENT,
  lookupTktDocumentsByPrimaryNbrs,
} from "./tktDocumentsDb";

/**
 * React hook that automatically enriches `ticketDetailsMap` and manifest tickets
 * using matching rows stored in IndexedDB `TktDocuments` when manual PTRVCR*
 * data is absent or incomplete.
 */
export function useTktDocumentsTicketMap(
  baseMap: Record<string, TicketVcrDetail>,
  flights: ManifestFlight[]
): {
  enrichedMap: Record<string, TicketVcrDetail>;
  tktDocsByPrimaryNbr: Map<string, TktDocumentRow>;
  isLoading: boolean;
} {
  const [tktDocsByPrimaryNbr, setTktDocsByPrimaryNbr] = useState<
    Map<string, TktDocumentRow>
  >(() => new Map());
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const ticketNumbersKey = useMemo(() => {
    const nums = collectUniqueTicketNumbersFromFlights(flights, baseMap).sort();
    return nums.join(",");
  }, [flights, baseMap]);

  useEffect(() => {
    let active = true;
    const nums = ticketNumbersKey ? ticketNumbersKey.split(",") : [];

    const runLookup = async () => {
      if (nums.length === 0) {
        if (active) {
          setTktDocsByPrimaryNbr(new Map());
          setIsLoading(false);
        }
        return;
      }
      if (active) setIsLoading(true);
      try {
        const map = await lookupTktDocumentsByPrimaryNbrs(nums);
        if (active) setTktDocsByPrimaryNbr(map);
      } catch (err) {
        console.error("Error looking up TktDocuments for tickets:", err);
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void runLookup();
    const onUpdated = () => {
      void runLookup();
    };
    window.addEventListener(TKT_DOCUMENTS_UPDATED_EVENT, onUpdated);
    return () => {
      active = false;
      window.removeEventListener(TKT_DOCUMENTS_UPDATED_EVENT, onUpdated);
    };
  }, [ticketNumbersKey]);

  const enrichedMap = useMemo(
    () => enrichTicketDetailsMapWithTktDocuments(baseMap, tktDocsByPrimaryNbr, flights),
    [baseMap, tktDocsByPrimaryNbr, flights]
  );

  return { enrichedMap, tktDocsByPrimaryNbr, isLoading };
}
