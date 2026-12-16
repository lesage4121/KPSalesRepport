/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AgentEprRecord, SabreUserDraft } from "../types";

export const AVAILABLE_DUTY_CODES = ["0", "1", "2", "4", "5", "6", "7", "8", "9"];

export function createDraftId(): string {
  return `usr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function normalizeDigits(value: string): string {
  return value.replace(/\D/g, "");
}

export function buildUserSabreCommands(draft: SabreUserDraft): string[] {
  const city = (draft.city || "").trim().toUpperCase();
  const agentId = (draft.agentId || "").trim().toUpperCase();
  const signIn = (draft.signIn || "").trim().toUpperCase();
  const name = (draft.name || "").trim().toUpperCase().replace(/\s+/g, " ");
  const aso = (draft.aso || "063").trim().toUpperCase();
  const ac = (draft.ac || "AP").trim().toUpperCase();
  const oc = normalizeDigits(draft.oc || "");
  const defFlag = draft.isDefaultOac ? "Y" : "N";
  const password = (draft.password || "").trim().toUpperCase();
  const scr = (draft.scr || "025").trim().toUpperCase();
  const creatorSignIn = (draft.creatorSignIn || "HEA").trim().toUpperCase();

  const duties = Array.from(
    new Set(
      (draft.dutyCodes.length > 0 ? draft.dutyCodes : ["1"])
        .map((d) => d.trim().toUpperCase())
        .filter(Boolean)
    )
  );

  const lines: string[] = [
    'WINCMD("I")',
    `WINCMD("AAA${city}")`,
    `WINCMD("HB${agentId}/${signIn}")`,
    `WINCMD("H/NAM${name}/A")`,
    `WINCMD("H/ASO${aso}")`,
  ];

  for (const duty of duties) {
    lines.push(`WINCMD("H/DTY${duty}")`);
  }

  lines.push(
    `WINCMD("H/OAC-A/CT-${city}/AC-${ac}/OC-${oc}/DEF-${defFlag}")`,
    `WINCMD("H/PASS${password}")`,
    `WINCMD("H/AUT${creatorSignIn}")`,
    `WINCMD("H/SCR${scr}")`,
    'WINCMD("HE")',
    `WINCMD("HK${agentId}")`,
    `WINCMD("H/AUTH${creatorSignIn}")`,
    'WINCMD("HXACTIVE")',
    `WINCMD("HB${agentId}")`,
    `WINCMD("H/AUT${creatorSignIn}")`
  );

  return lines;
}

export function buildBatchSabreScript(drafts: SabreUserDraft[]): string {
  const blocks = drafts.map((d) => buildUserSabreCommands(d).join("\r\n"));
  return blocks.length > 0 ? blocks.join("\r\n") + "\r\n" : "";
}

/**
 * Increment a numeric agent ID preserving zero padding when present.
 */
function stepNumericId(rawId: string): string {
  const clean = rawId.trim();
  if (!clean) return "100001";
  if (/^\d+$/.test(clean)) {
    const next = BigInt(clean) + 1n;
    const str = next.toString();
    return str.length < clean.length ? str.padStart(clean.length, "0") : str;
  }
  const m = clean.match(/^(.*?)(\d+)$/);
  if (m) {
    const next = BigInt(m[2]) + 1n;
    const padded = next.toString().padStart(m[2].length, "0");
    return `${m[1]}${padded}`;
  }
  return `${clean}1`;
}

/**
 * Increment a Sabre Sign-In (S/I) preserving pattern like 28N -> 29N -> 30N,
 * or 99N -> 00O, or A01 -> A02.
 */
function stepSignIn(rawSignIn: string): string {
  const s = rawSignIn.trim().toUpperCase();
  if (!s) return "01A";

  // Pattern: leading digits + trailing letters (e.g. 28N -> 29N, 99N -> 00O)
  const digitsFirst = s.match(/^(\d+)([A-Z]+)$/);
  if (digitsFirst) {
    const numStr = digitsFirst[1];
    const letters = digitsFirst[2];
    const max = Math.pow(10, numStr.length) - 1;
    const num = parseInt(numStr, 10);
    if (num < max) {
      return `${String(num + 1).padStart(numStr.length, "0")}${letters}`;
    }
    return `${"0".repeat(numStr.length)}${incrementLetters(letters)}`;
  }

  // Pattern: leading letters + trailing digits (e.g. A01 -> A02)
  const lettersFirst = s.match(/^([A-Z]+)(\d+)$/);
  if (lettersFirst) {
    const letters = lettersFirst[1];
    const numStr = lettersFirst[2];
    const max = Math.pow(10, numStr.length) - 1;
    const num = parseInt(numStr, 10);
    if (num < max) {
      return `${letters}${String(num + 1).padStart(numStr.length, "0")}`;
    }
    return `${incrementLetters(letters)}${"0".repeat(numStr.length)}`;
  }

  // Pure letters or pure digits
  if (/^\d+$/.test(s)) {
    const next = parseInt(s, 10) + 1;
    return String(next).padStart(s.length, "0");
  }
  if (/^[A-Z]+$/.test(s)) {
    return incrementLetters(s);
  }

  return incrementLetters(s.replace(/[^A-Z]/g, "") || "A");
}

function incrementLetters(input: string): string {
  const chars = input.toUpperCase().split("");
  for (let i = chars.length - 1; i >= 0; i--) {
    const code = chars[i].charCodeAt(0);
    if (code >= 65 && code < 90) {
      chars[i] = String.fromCharCode(code + 1);
      return chars.join("");
    }
    chars[i] = "A";
  }
  return `A${chars.join("")}`;
}

export function getNextAvailableId(
  baseId: string,
  usedIds: Set<string>
): string {
  let candidate = stepNumericId(baseId);
  let guard = 0;
  while (usedIds.has(candidate.toUpperCase()) && guard < 10000) {
    candidate = stepNumericId(candidate);
    guard++;
  }
  return candidate;
}

export function getNextAvailableSignIn(
  baseSignIn: string,
  usedCitySignIns: Set<string>
): string {
  let candidate = stepSignIn(baseSignIn);
  let guard = 0;
  while (usedCitySignIns.has(candidate.toUpperCase()) && guard < 10000) {
    candidate = stepSignIn(candidate);
    guard++;
  }
  return candidate;
}

export interface DraftValidationIssue {
  field: keyof SabreUserDraft;
  messageFr: string;
  messageEn: string;
}

export function validateSabreUserDrafts(
  drafts: SabreUserDraft[],
  existingAgents: AgentEprRecord[]
): Map<string, DraftValidationIssue[]> {
  const issues = new Map<string, DraftValidationIssue[]>();

  const existingIdSet = new Set<string>();
  const existingCitySignInSet = new Set<string>();
  for (const ag of existingAgents) {
    if (ag.agentIdNumeric) existingIdSet.add(ag.agentIdNumeric.toUpperCase());
    if (ag.agentIdFull) existingIdSet.add(ag.agentIdFull.toUpperCase());
    if (ag.station && ag.signIn) {
      existingCitySignInSet.add(`${ag.station.toUpperCase()}|${ag.signIn.toUpperCase()}`);
    }
  }

  const batchIdCounts = new Map<string, number>();
  const batchCitySignInCounts = new Map<string, number>();

  for (const d of drafts) {
    const idKey = d.agentId.trim().toUpperCase();
    if (idKey) batchIdCounts.set(idKey, (batchIdCounts.get(idKey) || 0) + 1);

    const cityKey = d.city.trim().toUpperCase();
    const siKey = d.signIn.trim().toUpperCase();
    if (cityKey && siKey) {
      const comp = `${cityKey}|${siKey}`;
      batchCitySignInCounts.set(comp, (batchCitySignInCounts.get(comp) || 0) + 1);
    }
  }

  for (const d of drafts) {
    const list: DraftValidationIssue[] = [];
    const city = d.city.trim().toUpperCase();
    const id = d.agentId.trim().toUpperCase();
    const si = d.signIn.trim().toUpperCase();
    const oc = normalizeDigits(d.oc);

    if (!/^[A-Z0-9]{3}$/.test(city)) {
      list.push({
        field: "city",
        messageFr: "Station / City requis (3 caractères).",
        messageEn: "City / Station required (3 chars).",
      });
    }
    if (!id) {
      list.push({
        field: "agentId",
        messageFr: "ID agent requis.",
        messageEn: "Agent ID required.",
      });
    } else if ((batchIdCounts.get(id) || 0) > 1) {
      list.push({
        field: "agentId",
        messageFr: `ID "${id}" en doublon dans la liste.`,
        messageEn: `Duplicate ID "${id}" in this batch.`,
      });
    } else if (existingIdSet.has(id)) {
      list.push({
        field: "agentId",
        messageFr: `ID "${id}" existe déjà dans l'EPR chargé.`,
        messageEn: `ID "${id}" already exists in loaded EPR.`,
      });
    }

    if (!si) {
      list.push({
        field: "signIn",
        messageFr: "Sign-In (S/I) requis.",
        messageEn: "Sign-In (S/I) required.",
      });
    } else if (city) {
      const comp = `${city}|${si}`;
      if ((batchCitySignInCounts.get(comp) || 0) > 1) {
        list.push({
          field: "signIn",
          messageFr: `S/I "${si}" en doublon pour ${city}.`,
          messageEn: `Duplicate S/I "${si}" in ${city}.`,
        });
      } else if (existingCitySignInSet.has(comp)) {
        list.push({
          field: "signIn",
          messageFr: `S/I "${si}" existe déjà à ${city} (EPR).`,
          messageEn: `S/I "${si}" already exists in ${city} (EPR).`,
        });
      }
    }

    if (!d.name.trim()) {
      list.push({
        field: "name",
        messageFr: "Nom complet requis.",
        messageEn: "Full name required.",
      });
    }
    if (!/^\d{8}$/.test(oc)) {
      list.push({
        field: "oc",
        messageFr: "Office Code (OC) requis (8 chiffres).",
        messageEn: "Office Code (OC) required (8 digits).",
      });
    }
    if (!/^[A-Z0-9]{2}$/i.test(d.ac.trim())) {
      list.push({
        field: "ac",
        messageFr: "Canal (AC) requis (2 caractères, ex: AP, CT).",
        messageEn: "Channel (AC) required (2 chars, e.g. AP, CT).",
      });
    }
    const pwd = d.password.trim();
    if (!pwd) {
      list.push({
        field: "password",
        messageFr: "Mot de passe par défaut requis.",
        messageEn: "Default password required.",
      });
    } else if (
      pwd.length !== 8 ||
      !/^[A-Z0-9]{8}$/i.test(pwd) ||
      !/[A-Z]/i.test(pwd) ||
      !/\d/.test(pwd)
    ) {
      list.push({
        field: "password",
        messageFr:
          "Le mot de passe doit contenir exactement 8 caractères (lettres et chiffres uniquement, sans caractère spécial).",
        messageEn:
          "Password must be exactly 8 characters (letters and digits only, no special characters).",
      });
    }
    if (!/^\d{3}$/.test(d.scr.trim())) {
      list.push({
        field: "scr",
        messageFr: "SCR requis (3 chiffres, ex: 025).",
        messageEn: "SCR required (3 digits, e.g. 025).",
      });
    }
    if (!d.creatorSignIn.trim()) {
      list.push({
        field: "creatorSignIn",
        messageFr: "Sign-In créateur (H/AUT) requis.",
        messageEn: "Creator Sign-In (H/AUT) required.",
      });
    }
    if (d.dutyCodes.length === 0) {
      list.push({
        field: "dutyCodes",
        messageFr: "Sélectionnez au moins un Duty Code.",
        messageEn: "Select at least one Duty Code.",
      });
    }

    if (list.length > 0) {
      issues.set(d.localId, list);
    }
  }

  return issues;
}
