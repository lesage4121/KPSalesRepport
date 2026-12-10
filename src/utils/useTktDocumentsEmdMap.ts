/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from "react";
import { EmdDocumentDetail, ManifestFlight, TktDocumentRow } from "../types";
import {
  collectUniqueEmdNumbersFromFlights,
  enrichEmdDetailsMapWithTktDocuments,
} from "./emdAudit";
import {
  TKT_DOCUMENTS_UPDATED_EVENT,
  lookupTktDocumentsByPrimaryNbrs,
} from "./tktDocumentsDb";

/**
 * React hook that automatically enriches any `emdDetailsMap` and flight EMDs
 * using matching rows stored in IndexedDB `TktDocuments`.
 */
export function useTktDocumentsEmdMap(
  baseMap: Record<string, EmdDocumentDetail>,
  flights: ManifestFlight[]
): {
  enrichedMap: Record<string, EmdDocumentDetail>;
  tktDocsByPrimaryNbr: Map<string, TktDocumentRow>;
  isLoading: boolean;
} {
  const [tktDocsByPrimaryNbr, setTktDocsByPrimaryNbr] = useState<
    Map<string, TktDocumentRow>
  >(() => new Map());
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const emdNumbersKey = useMemo(() => {
    const nums = collectUniqueEmdNumbersFromFlights(flights, baseMap).sort();
    return nums.join(",");
  }, [flights, baseMap]);

  useEffect(() => {
    let active = true;
    const nums = emdNumbersKey ? emdNumbersKey.split(",") : [];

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
        console.error("Error looking up TktDocuments for EMDs:", err);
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
  }, [emdNumbersKey]);

  const enrichedMap = useMemo(
    () => enrichEmdDetailsMapWithTktDocuments(baseMap, tktDocsByPrimaryNbr, flights),
    [baseMap, tktDocsByPrimaryNbr, flights]
  );

  return { enrichedMap, tktDocsByPrimaryNbr, isLoading };
}
