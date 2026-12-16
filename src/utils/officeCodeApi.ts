/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { OfficeCodeImportResult, OfficeCodeRecord } from "../types";

export interface OfficeCodeInput {
  city: string;
  officeCode: string;
  ac: string;
  oac?: string;
  oacFull?: string;
  airline?: string;
  vxcr?: string;
  tkt: boolean;
  bill: boolean;
  ntkt: boolean;
  ndc: boolean;
  asr: boolean;
  isDefault: boolean;
}

export async function fetchOfficeCodes(city?: string): Promise<OfficeCodeRecord[]> {
  const qs = city ? `?city=${encodeURIComponent(city.trim().toUpperCase())}` : "";
  const res = await fetch(`/api/office-codes${qs}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error || "Erreur lors du chargement des office codes.");
  }
  const data = (await res.json()) as { records?: OfficeCodeRecord[] };
  return Array.isArray(data.records) ? data.records : [];
}

export async function saveOfficeCode(
  input: OfficeCodeInput,
  existingId?: string
): Promise<OfficeCodeRecord[]> {
  const url = existingId
    ? `/api/office-codes/${encodeURIComponent(existingId)}`
    : "/api/office-codes";
  const method = existingId ? "PUT" : "POST";

  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Impossible d'enregistrer l'office code.");
  }
  return Array.isArray(data.records) ? data.records : [];
}

export async function deleteOfficeCode(id: string): Promise<OfficeCodeRecord[]> {
  const res = await fetch(`/api/office-codes/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Impossible de supprimer l'office code.");
  }
  return Array.isArray(data.records) ? data.records : [];
}

export async function importOfficeCodesFile(
  rawText: string,
  mode: "merge" | "replace" = "merge"
): Promise<OfficeCodeImportResult> {
  const res = await fetch("/api/office-codes/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rawText, mode }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || "Erreur lors de l'import du fichier office_code.");
  }
  return data as OfficeCodeImportResult;
}
