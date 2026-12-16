/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Database,
  Download,
  Plus,
  Terminal,
  Trash2,
  UserPlus,
} from "lucide-react";
import { AgentEprRecord, OfficeCodeRecord, SabreUserDraft } from "../../types";
import { fetchOfficeCodes } from "../../utils/officeCodeApi";
import {
  AVAILABLE_DUTY_CODES,
  buildBatchSabreScript,
  createDraftId,
  getNextAvailableId,
  getNextAvailableSignIn,
  normalizeDigits,
  validateSabreUserDrafts,
} from "../../utils/sabreUserCommands";
import { downloadAnsiFile } from "../../utils/flightParser";
import { useLanguage } from "../../context/LanguageContext";

interface SabreUserCreatorModuleProps {
  existingAgents: AgentEprRecord[];
  onGoToOfficeCodes?: () => void;
}

function createEmptyDraft(city = ""): SabreUserDraft {
  return {
    localId: createDraftId(),
    city,
    agentId: "",
    signIn: "",
    name: "",
    aso: "063",
    dutyCodes: ["1"],
    ac: "AP",
    oc: "",
    isDefaultOac: true,
    password: "",
    scr: "025",
    creatorSignIn: "HEA",
  };
}

export const SabreUserCreatorModule: React.FC<SabreUserCreatorModuleProps> = ({
  existingAgents,
  onGoToOfficeCodes,
}) => {
  const { pick, language } = useLanguage();
  const isEn = language === "en";

  const [officeCodes, setOfficeCodes] = useState<OfficeCodeRecord[]>([]);
  const [drafts, setDrafts] = useState<SabreUserDraft[]>(() => [createEmptyDraft("")]);
  const [customDutyInput, setCustomDutyInput] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetchOfficeCodes()
      .then((list) => setOfficeCodes(list))
      .catch(() => setOfficeCodes([]));
  }, []);

  const availableCities = useMemo(() => {
    const set = new Set<string>();
    for (const oc of officeCodes) set.add(oc.city.toUpperCase());
    for (const ag of existingAgents) set.add(ag.station.toUpperCase());
    return Array.from(set).filter(Boolean).sort();
  }, [officeCodes, existingAgents]);

  const officeCodesByCity = useMemo(() => {
    const map = new Map<string, OfficeCodeRecord[]>();
    for (const oc of officeCodes) {
      const city = oc.city.toUpperCase();
      const list = map.get(city) || [];
      list.push(oc);
      map.set(city, list);
    }
    return map;
  }, [officeCodes]);

  const validationIssues = useMemo(
    () => validateSabreUserDrafts(drafts, existingAgents),
    [drafts, existingAgents]
  );

  const totalErrors = useMemo(() => {
    let count = 0;
    validationIssues.forEach((list) => {
      count += list.length;
    });
    return count;
  }, [validationIssues]);

  const scriptText = useMemo(() => buildBatchSabreScript(drafts), [drafts]);

  const updateDraft = (localId: string, patch: Partial<SabreUserDraft>) => {
    setDrafts((prev) =>
      prev.map((d) => (d.localId === localId ? { ...d, ...patch } : d))
    );
  };

  const handleCityChange = (localId: string, rawCity: string) => {
    const city = rawCity.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3);
    const matches = officeCodesByCity.get(city) || [];
    if (matches.length > 0) {
      const preferred =
        matches.find((m) => m.isDefault) ||
        matches.find((m) => m.ac === "AP") ||
        matches[0];
      updateDraft(localId, {
        city,
        oc: preferred.officeCode,
        ac: preferred.ac,
      });
    } else {
      updateDraft(localId, { city });
    }
  };

  const handleSelectOfficeCode = (localId: string, recordId: string) => {
    const found = officeCodes.find((r) => r.id === recordId);
    if (!found) return;
    updateDraft(localId, {
      city: found.city,
      oc: found.officeCode,
      ac: found.ac,
    });
  };

  const handleToggleDuty = (localId: string, code: string) => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.localId !== localId) return d;
        const exists = d.dutyCodes.includes(code);
        const next = exists
          ? d.dutyCodes.filter((c) => c !== code)
          : [...d.dutyCodes, code];
        return { ...d, dutyCodes: next };
      })
    );
  };

  const handleAddCustomDuty = (localId: string) => {
    const val = (customDutyInput[localId] || "").trim().toUpperCase().slice(0, 1);
    if (!val) return;
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.localId !== localId) return d;
        if (d.dutyCodes.includes(val)) return d;
        return { ...d, dutyCodes: [...d.dutyCodes, val] };
      })
    );
    setCustomDutyInput((prev) => ({ ...prev, [localId]: "" }));
  };

  const handleAddUser = () => {
    const ref = drafts[drafts.length - 1] || drafts[0] || createEmptyDraft("");

    // Collect all used IDs (existing EPR + current batch)
    const usedIds = new Set<string>();
    for (const ag of existingAgents) {
      if (ag.agentIdNumeric) usedIds.add(ag.agentIdNumeric.toUpperCase());
      if (ag.agentIdFull) usedIds.add(ag.agentIdFull.toUpperCase());
    }
    for (const d of drafts) {
      if (d.agentId.trim()) usedIds.add(d.agentId.trim().toUpperCase());
    }

    // Collect all used Sign-Ins for ref.city (existing EPR + current batch)
    const targetCity = ref.city.trim().toUpperCase();
    const usedCitySignIns = new Set<string>();
    if (targetCity) {
      for (const ag of existingAgents) {
        if (ag.station.toUpperCase() === targetCity && ag.signIn) {
          usedCitySignIns.add(ag.signIn.toUpperCase());
        }
      }
      for (const d of drafts) {
        if (d.city.trim().toUpperCase() === targetCity && d.signIn.trim()) {
          usedCitySignIns.add(d.signIn.trim().toUpperCase());
        }
      }
    }

    const nextId = ref.agentId.trim()
      ? getNextAvailableId(ref.agentId, usedIds)
      : "";
    const nextSignIn = ref.signIn.trim()
      ? getNextAvailableSignIn(ref.signIn, usedCitySignIns)
      : "";

    const nextDraft: SabreUserDraft = {
      localId: createDraftId(),
      city: ref.city,
      agentId: nextId,
      signIn: nextSignIn,
      name: "",
      aso: ref.aso,
      dutyCodes: [...ref.dutyCodes],
      ac: ref.ac,
      oc: ref.oc,
      isDefaultOac: ref.isDefaultOac,
      password: ref.password,
      scr: ref.scr,
      creatorSignIn: ref.creatorSignIn,
    };

    setDrafts((prev) => [...prev, nextDraft]);
  };

  const handleRemoveUser = (localId: string) => {
    setDrafts((prev) => (prev.length <= 1 ? prev : prev.filter((d) => d.localId !== localId)));
  };

  const handleCopy = () => {
    if (!scriptText) return;
    navigator.clipboard.writeText(scriptText);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownloadAnsi = () => {
    if (!scriptText || totalErrors > 0) return;
    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadAnsiFile(
      `WINCMD_CREATION_UTILISATEURS_${drafts.length}_${dateStamp}.txt`,
      scriptText
    );
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-[#FDF4E3] dark:bg-[#2E1A0D] border border-[#E6D7C3] dark:border-[#5C351B]">
            <UserPlus className="w-4 h-4 text-[#8C5214] dark:text-[#F7BA42]" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-[#4C2812] dark:text-[#F7BA42]">
              {pick("Créer des utilisateurs", "Create users")}
            </h3>
            <p className="text-[11px] text-[#6E472B] dark:text-[#DECAB1]">
              {pick(
                `${officeCodes.length} office code(s) disponibles`,
                `${officeCodes.length} office code(s) available`
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onGoToOfficeCodes && (
            <button
              type="button"
              onClick={onGoToOfficeCodes}
              className="px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-[#4C2812] dark:text-[#F7BA42] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Database className="w-3.5 h-3.5" />
              <span>{pick("Office Codes", "Office Codes")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleAddUser}
            className="px-3 py-1.5 rounded-xl bg-[#4C2812] hover:bg-[#321B0A] dark:bg-[#E89C1D] dark:hover:bg-[#F7BA42] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{pick("Ajouter", "Add")}</span>
          </button>
        </div>
      </div>

      {/* Main Split: Draft Cards + Command Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left: User Draft Forms */}
        <div className="xl:col-span-7 space-y-3">
          {drafts.map((draft, idx) => {
            const issues = validationIssues.get(draft.localId) || [];
            const cityMatches = officeCodesByCity.get(draft.city.toUpperCase()) || [];
            const selectedOcObj = cityMatches.find(
              (m) => m.officeCode === normalizeDigits(draft.oc) && m.ac === draft.ac.toUpperCase()
            );

            return (
              <div
                key={draft.localId}
                className={`bg-white dark:bg-[#1F1209] rounded-2xl border p-4 shadow-xs space-y-3 ${
                  issues.length > 0
                    ? "border-rose-300 dark:border-rose-800/80"
                    : "border-[#E6D7C3] dark:border-[#4C2812]"
                }`}
              >
                <div className="flex items-center justify-between border-b border-[#E6D7C3]/70 dark:border-[#4C2812]/70 pb-2">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-lg bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] text-xs font-extrabold inline-flex items-center justify-center font-mono">
                      {idx + 1}
                    </span>
                    <span className="text-xs font-extrabold text-[#321B0A] dark:text-[#FAF7F2]">
                      {draft.name.trim() || pick("Nouvel utilisateur Sabre", "New Sabre user")}
                    </span>
                    {draft.city && draft.agentId && (
                      <span className="text-[11px] font-mono font-bold text-[#8C5214] dark:text-[#F7BA42]">
                        ({draft.city} · {draft.agentId}/{draft.signIn || "?"})
                      </span>
                    )}
                  </div>

                  {drafts.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveUser(draft.localId)}
                      className="p-1.5 rounded-lg text-[#6E472B] dark:text-[#DECAB1] hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                      title={pick("Retirer", "Remove")}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                  {/* City */}
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#F7BA42] mb-1">
                      Station / City *
                    </label>
                    <input
                      type="text"
                      list="kp-cities-datalist"
                      maxLength={3}
                      value={draft.city}
                      onChange={(e) => handleCityChange(draft.localId, e.target.value)}
                      placeholder="BJL"
                      className="w-full px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                    />
                  </div>

                  {/* Agent ID */}
                  <div className="sm:col-span-4">
                    <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#F7BA42] mb-1">
                      Agent ID *
                    </label>
                    <input
                      type="text"
                      value={draft.agentId}
                      onChange={(e) =>
                        updateDraft(draft.localId, {
                          agentId: e.target.value.toUpperCase().trim(),
                        })
                      }
                      placeholder="925555"
                      className="w-full px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                    />
                  </div>

                  {/* Sign-In */}
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#F7BA42] mb-1">
                      Sign-In (S/I) *
                    </label>
                    <input
                      type="text"
                      maxLength={5}
                      value={draft.signIn}
                      onChange={(e) =>
                        updateDraft(draft.localId, {
                          signIn: e.target.value.toUpperCase().trim(),
                        })
                      }
                      placeholder="28N"
                      className="w-full px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                    />
                  </div>

                  {/* SCR */}
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#F7BA42] mb-1">
                      SCR *
                    </label>
                    <input
                      type="text"
                      maxLength={3}
                      value={draft.scr}
                      onChange={(e) =>
                        updateDraft(draft.localId, {
                          scr: e.target.value.replace(/\D/g, "").slice(0, 3),
                        })
                      }
                      placeholder="025"
                      className="w-full px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                    />
                  </div>

                  {/* Full Name */}
                  <div className="sm:col-span-5">
                    <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#F7BA42] mb-1">
                      {pick("Nom complet (H/NAM.../A) *", "Full name (H/NAM.../A) *")}
                    </label>
                    <input
                      type="text"
                      value={draft.name}
                      onChange={(e) =>
                        updateDraft(draft.localId, { name: e.target.value.toUpperCase() })
                      }
                      placeholder="AAAA BBBBB"
                      className="w-full px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                    />
                  </div>

                  {/* Default Password */}
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#F7BA42] mb-1">
                      {pick("Mot de passe *", "Password *")}
                    </label>
                    <input
                      type="text"
                      maxLength={8}
                      value={draft.password}
                      onChange={(e) =>
                        updateDraft(draft.localId, {
                          password: e.target.value
                            .toUpperCase()
                            .replace(/[^A-Z0-9]/g, "")
                            .slice(0, 8),
                        })
                      }
                      placeholder="ABCD1234"
                      className="w-full px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                    />
                  </div>

                  {/* Creator Sign-In (H/AUT...) */}
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#F7BA42] mb-1">
                      {pick("S/I créateur *", "Creator S/I *")}
                    </label>
                    <input
                      type="text"
                      maxLength={5}
                      value={draft.creatorSignIn}
                      onChange={(e) =>
                        updateDraft(draft.localId, {
                          creatorSignIn: e.target.value
                            .toUpperCase()
                            .replace(/[^A-Z0-9]/g, "")
                            .slice(0, 5),
                        })
                      }
                      placeholder="HEA"
                      className="w-full px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                    />
                  </div>

                  {/* ASO */}
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#F7BA42] mb-1">
                      ASO
                    </label>
                    <input
                      type="text"
                      maxLength={4}
                      value={draft.aso}
                      onChange={(e) =>
                        updateDraft(draft.localId, { aso: e.target.value.toUpperCase().trim() })
                      }
                      placeholder="063"
                      className="w-full px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                    />
                  </div>

                  {/* Office Code Selector from Backend */}
                  {cityMatches.length > 0 && (
                    <div className="sm:col-span-12">
                      <label className="block text-[10px] font-bold uppercase text-[#8C5214] dark:text-[#F7BA42] mb-1">
                        {pick(
                          `Choisir depuis la table office_code (${draft.city})`,
                          `Pick from office_code table (${draft.city})`
                        )}
                      </label>
                      <select
                        value={selectedOcObj?.id || ""}
                        onChange={(e) => handleSelectOfficeCode(draft.localId, e.target.value)}
                        className="w-full px-3 py-1.5 rounded-xl border border-[#E89C1D]/60 bg-[#FDF4E3] dark:bg-[#2E1A0D] font-mono text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2] cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                      >
                        <option value="">
                          {pick("-- Sélectionner un office_code --", "-- Select an office_code --")}
                        </option>
                        {cityMatches.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.officeCodeFormatted} · AC: {m.ac} · OAC: {m.oac || "—"} | TKT:
                            {m.tkt ? "Y" : "N"} BILL:{m.bill ? "Y" : "N"} NTKT:
                            {m.ntkt ? "Y" : "N"} NDC:{m.ndc ? "Y" : "N"} ASR:{m.asr ? "Y" : "N"}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* OC (8 digits) */}
                  <div className="sm:col-span-5">
                    <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#F7BA42] mb-1">
                      Office Code (OC, 8 chiffres) *
                    </label>
                    <input
                      type="text"
                      value={draft.oc}
                      onChange={(e) =>
                        updateDraft(draft.localId, {
                          oc: normalizeDigits(e.target.value).slice(0, 8),
                        })
                      }
                      placeholder="03222004"
                      className="w-full px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                    />
                  </div>

                  {/* AC */}
                  <div className="sm:col-span-4">
                    <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#F7BA42] mb-1">
                      {pick("Canal (AC) *", "Channel (AC) *")}
                    </label>
                    <input
                      type="text"
                      maxLength={2}
                      value={draft.ac}
                      onChange={(e) =>
                        updateDraft(draft.localId, { ac: e.target.value.toUpperCase().trim() })
                      }
                      placeholder="AP / CT"
                      className="w-full px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs font-bold uppercase text-[#321B0A] dark:text-[#FAF7F2] focus:outline-none focus:ring-2 focus:ring-[#E89C1D]"
                    />
                  </div>

                  {/* DEF-Y */}
                  <div className="sm:col-span-3 flex items-end">
                    <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] text-xs font-bold text-[#321B0A] dark:text-[#FAF7F2] w-full cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.isDefaultOac}
                        onChange={(e) =>
                          updateDraft(draft.localId, { isDefaultOac: e.target.checked })
                        }
                        className="accent-[#8C5214]"
                      />
                      <span>DEF-{draft.isDefaultOac ? "Y" : "N"}</span>
                    </label>
                  </div>

                  {/* Duty Codes */}
                  <div className="sm:col-span-12">
                    <label className="block text-[10px] font-bold uppercase text-[#6E472B] dark:text-[#F7BA42] mb-1.5">
                      {pick(
                        "Duty Codes (1 ligne WINCMD(\"H/DTYx\") par code) *",
                        "Duty Codes (1 WINCMD(\"H/DTYx\") line per code) *"
                      )}
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {Array.from(
                        new Set([...AVAILABLE_DUTY_CODES, ...draft.dutyCodes])
                      ).map((code) => {
                        const active = draft.dutyCodes.includes(code);
                        return (
                          <button
                            key={code}
                            type="button"
                            onClick={() => handleToggleDuty(draft.localId, code)}
                            className={`px-2.5 py-1 rounded-lg font-mono text-xs font-bold border transition cursor-pointer ${
                              active
                                ? "bg-[#4C2812] dark:bg-[#E89C1D] text-[#F7BA42] dark:text-[#1F1209] border-[#4C2812] dark:border-[#E89C1D]"
                                : "bg-[#FAF7F2] dark:bg-[#28170C] text-[#6E472B] dark:text-[#DECAB1] border-[#E6D7C3] dark:border-[#5C351B]"
                            }`}
                          >
                            {code}
                          </button>
                        );
                      })}
                      <div className="inline-flex items-center gap-1 ml-1">
                        <input
                          type="text"
                          maxLength={1}
                          value={customDutyInput[draft.localId] || ""}
                          onChange={(e) =>
                            setCustomDutyInput((prev) => ({
                              ...prev,
                              [draft.localId]: e.target.value.toUpperCase(),
                            }))
                          }
                          placeholder="+"
                          className="w-8 px-1.5 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] bg-[#FAF7F2] dark:bg-[#28170C] font-mono text-xs text-center text-[#321B0A] dark:text-[#FAF7F2]"
                        />
                        <button
                          type="button"
                          onClick={() => handleAddCustomDuty(draft.localId)}
                          className="px-2 py-1 rounded-lg border border-[#E6D7C3] dark:border-[#5C351B] text-[10px] font-bold text-[#4C2812] dark:text-[#F7BA42] cursor-pointer"
                        >
                          {pick("Ajouter", "Add")}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Validation Messages */}
                {issues.length > 0 && (
                  <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-xl px-3 py-2 space-y-0.5">
                    {issues.map((issue, i) => (
                      <div
                        key={i}
                        className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-1.5"
                      >
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>{isEn ? issue.messageEn : issue.messageFr}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={handleAddUser}
            className="w-full py-2.5 rounded-2xl border-2 border-dashed border-[#E6D7C3] dark:border-[#5C351B] hover:border-[#E89C1D] text-xs font-bold text-[#4C2812] dark:text-[#F7BA42] inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{pick("Ajouter un utilisateur", "Add a user")}</span>
          </button>

          <datalist id="kp-cities-datalist">
            {availableCities.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>

        {/* Right: Sabre WINCMD Preview & Export */}
        <div className="xl:col-span-5 xl:sticky xl:top-4 bg-white dark:bg-[#1F1209] border border-[#E6D7C3] dark:border-[#4C2812] rounded-2xl overflow-hidden shadow-xs flex flex-col">
          <div className="px-4 py-3 border-b border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-[#8C5214] dark:text-[#F7BA42]" />
              <span className="text-xs font-extrabold text-[#321B0A] dark:text-[#FAF7F2]">
                {pick(
                  `Aperçu commandes (${drafts.length} utilisateur${drafts.length > 1 ? "s" : ""})`,
                  `Commands preview (${drafts.length} user${drafts.length > 1 ? "s" : ""})`
                )}
              </span>
            </div>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                totalErrors > 0
                  ? "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                  : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
              }`}
            >
              {totalErrors > 0
                ? pick(`${totalErrors} erreur(s)`, `${totalErrors} error(s)`)
                : pick("Prêt à exporter", "Ready to export")}
            </span>
          </div>

          <div className="p-4 bg-[#231206] font-mono text-[11px] text-[#FAF7F2] overflow-auto max-h-[520px] min-h-[280px]">
            <pre className="whitespace-pre select-all leading-relaxed">{scriptText}</pre>
          </div>

          <div className="px-4 py-3 border-t border-[#E6D7C3] dark:border-[#4C2812] bg-[#FAF7F2] dark:bg-[#28170C] flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleCopy}
              disabled={!scriptText}
              className="px-3 py-1.5 rounded-xl border border-[#E6D7C3] dark:border-[#5C351B] bg-white dark:bg-[#1F1209] text-xs font-bold text-[#4C2812] dark:text-[#FAF7F2] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? pick("Copié !", "Copied!") : pick("Copier", "Copy")}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadAnsi}
              disabled={!scriptText || totalErrors > 0}
              className="px-3.5 py-1.5 rounded-xl bg-[#4C2812] dark:bg-[#E89C1D] hover:bg-[#321B0A] dark:hover:bg-[#d48b13] text-[#F7BA42] dark:text-[#1F1209] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{pick("Exporter", "Export")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
