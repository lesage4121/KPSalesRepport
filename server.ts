import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const HOST = "0.0.0.0";
const DATA_DIR = path.join(__dirname, "data");
const OFFICE_CODES_FILE = path.join(DATA_DIR, "office_codes.json");

interface OfficeCodeRecord {
  id: string;
  officeCode: string;
  officeCodeFormatted: string;
  airline: string;
  city: string;
  ac: string;
  oac: string;
  oacFull: string;
  tkt: boolean;
  bill: boolean;
  ntkt: boolean;
  ndc: boolean;
  asr: boolean;
  isDefault: boolean;
  vxcr: string;
  source: "IMPORT" | "MANUAL";
  updatedAt: string;
}

function formatOfficeCode(digits: string): string {
  const clean = digits.replace(/\D/g, "");
  if (clean.length !== 8) return clean;
  return `${clean.slice(0, 3)} ${clean.slice(3, 5)} ${clean.slice(5, 7)} ${clean.slice(7, 8)}`;
}

function buildRecordId(city: string, ac: string, officeCode: string): string {
  return `${city.toUpperCase()}_${ac.toUpperCase()}_${officeCode.replace(/\D/g, "")}`;
}

function ensureStorageReady(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(OFFICE_CODES_FILE)) {
    fs.writeFileSync(OFFICE_CODES_FILE, JSON.stringify([], null, 2), "utf-8");
  }
}

function readOfficeCodes(): OfficeCodeRecord[] {
  ensureStorageReady();
  try {
    const raw = fs.readFileSync(OFFICE_CODES_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfficeCodeRecord[]) : [];
  } catch {
    return [];
  }
}

function writeOfficeCodes(records: OfficeCodeRecord[]): void {
  ensureStorageReady();
  const sorted = [...records].sort((a, b) => {
    const cityCmp = a.city.localeCompare(b.city);
    if (cityCmp !== 0) return cityCmp;
    const acCmp = a.ac.localeCompare(b.ac);
    if (acCmp !== 0) return acCmp;
    return a.officeCode.localeCompare(b.officeCode);
  });
  const tmpFile = `${OFFICE_CODES_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(sorted, null, 2), "utf-8");
  fs.renameSync(tmpFile, OFFICE_CODES_FILE);
}

function parseBoolFlag(token: string | undefined): boolean {
  if (!token) return false;
  const up = token.trim().toUpperCase();
  return up === "YES" || up === "Y" || up === "TRUE" || up === "1";
}

function parseOfficeCodesFile(rawText: string): {
  records: OfficeCodeRecord[];
  stationsFound: string[];
} {
  const normalized = rawText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  const nowIso = new Date().toISOString();

  const byKey = new Map<string, OfficeCodeRecord>();
  const byOfficeCode = new Map<string, OfficeCodeRecord>();
  const stationsSet = new Set<string>();

  let currentCity = "";

  for (const rawLine of lines) {
    // Strip leading form-feed characters (\f) often emitted by Sabre before WJ<CITY>
    const cleaned = rawLine.replace(/\f+/g, "").trim();
    if (!cleaned) continue;

    // Station header line: e.g. WJABJ or PTRWJABJ
    const headerMatch = cleaned.match(/^(?:PTR)?WJ([A-Z0-9]{3})$/i);
    if (headerMatch) {
      currentCity = headerMatch[1].toUpperCase();
      stationsSet.add(currentCity);
      continue;
    }

    // Ignore separator / table header / totals / footer lines
    if (
      /^[-=_]{3,}$/.test(cleaned) ||
      /^STATION\s+OFFICE\s+ACCOUNT/i.test(cleaned) ||
      /^STATION\s+CITY\s+TKT/i.test(cleaned) ||
      /^TOTALS\b/i.test(cleaned) ||
      /^[A-Z0-9]{3}\.[A-Z0-9]+\s+\d{4}\s+\d{2}-[A-Z]{3}-\d{4}/i.test(cleaned) ||
      /^WINCMD\(/i.test(cleaned)
    ) {
      continue;
    }

    // Table 1 row:
    // 032 22 51 6 KP ABJ CT 0322251 CTO
    const mainMatch = cleaned.match(
      /^(\d{3})\s+(\d{2})\s+(\d{2})\s+(\d)\s+([A-Z0-9]{2})\s+([A-Z]{3})\s+([A-Z0-9]{2})\s*(.*)$/i
    );
    if (mainMatch) {
      const officeCode = `${mainMatch[1]}${mainMatch[2]}${mainMatch[3]}${mainMatch[4]}`;
      const airline = mainMatch[5].toUpperCase();
      const city = mainMatch[6].toUpperCase();
      const ac = mainMatch[7].toUpperCase();
      const oacFull = (mainMatch[8] || "").trim().replace(/\s+/g, " ");
      const oacParts = oacFull.split(" ").filter(Boolean);
      const oac =
        oacParts.length >= 2
          ? oacParts.slice(1).join(" ").toUpperCase()
          : (oacParts[0] || "").toUpperCase();

      stationsSet.add(city);
      currentCity = city;

      const id = buildRecordId(city, ac, officeCode);
      const existing = byKey.get(id);
      const record: OfficeCodeRecord = existing
        ? {
            ...existing,
            officeCode,
            officeCodeFormatted: formatOfficeCode(officeCode),
            airline,
            city,
            ac,
            oac,
            oacFull,
            source: "IMPORT",
            updatedAt: nowIso,
          }
        : {
            id,
            officeCode,
            officeCodeFormatted: formatOfficeCode(officeCode),
            airline,
            city,
            ac,
            oac,
            oacFull,
            tkt: false,
            bill: false,
            ntkt: false,
            ndc: false,
            asr: false,
            isDefault: false,
            vxcr: airline,
            source: "IMPORT",
            updatedAt: nowIso,
          };

      byKey.set(id, record);
      byOfficeCode.set(`${city}_${officeCode}`, record);
      continue;
    }

    // Table 2 row (rights):
    // 032 22 51 6 ABJCT YES YES YES NO YES KP
    // or with explicit DEFAULT column (6 YES/NO tokens):
    // 032 22 51 6 ABJCT YES YES YES NO YES NO KP
    const rightsMatch = cleaned.match(
      /^(\d{3})\s+(\d{2})\s+(\d{2})\s+(\d)\s+([A-Z]{3})([A-Z0-9]{2})\s+(.+)$/i
    );
    if (rightsMatch) {
      const officeCode = `${rightsMatch[1]}${rightsMatch[2]}${rightsMatch[3]}${rightsMatch[4]}`;
      const city = rightsMatch[5].toUpperCase();
      const ac = rightsMatch[6].toUpperCase();
      const restTokens = rightsMatch[7].trim().split(/\s+/).filter(Boolean);

      const boolTokens: string[] = [];
      let vxcr = "";
      for (const tok of restTokens) {
        const up = tok.toUpperCase();
        if (up === "YES" || up === "NO" || up === "Y" || up === "N") {
          boolTokens.push(up);
        } else {
          vxcr = up;
        }
      }

      const tkt = parseBoolFlag(boolTokens[0]);
      const bill = parseBoolFlag(boolTokens[1]);
      const ntkt = parseBoolFlag(boolTokens[2]);
      const ndc = parseBoolFlag(boolTokens[3]);
      const asr = parseBoolFlag(boolTokens[4]);
      const isDefault = boolTokens.length >= 6 ? parseBoolFlag(boolTokens[5]) : false;

      const id = buildRecordId(city, ac, officeCode);
      const target = byKey.get(id) || byOfficeCode.get(`${city}_${officeCode}`);

      if (target) {
        target.tkt = tkt;
        target.bill = bill;
        target.ntkt = ntkt;
        target.ndc = ndc;
        target.asr = asr;
        target.isDefault = isDefault;
        if (vxcr) target.vxcr = vxcr;
        target.updatedAt = nowIso;
      } else {
        stationsSet.add(city || currentCity);
        const newRec: OfficeCodeRecord = {
          id,
          officeCode,
          officeCodeFormatted: formatOfficeCode(officeCode),
          airline: vxcr || "KP",
          city,
          ac,
          oac: ac === "AP" ? "ATO" : ac === "CT" ? "CTO" : "WEB",
          oacFull: "",
          tkt,
          bill,
          ntkt,
          ndc,
          asr,
          isDefault,
          vxcr: vxcr || "KP",
          source: "IMPORT",
          updatedAt: nowIso,
        };
        byKey.set(id, newRec);
        byOfficeCode.set(`${city}_${officeCode}`, newRec);
      }
    }
  }

  return {
    records: Array.from(byKey.values()),
    stationsFound: Array.from(stationsSet).filter(Boolean).sort(),
  };
}

function validateManualPayload(body: unknown): {
  error?: string;
  record?: OfficeCodeRecord;
} {
  if (!body || typeof body !== "object") {
    return { error: "Payload invalide." };
  }
  const input = body as Record<string, unknown>;
  const rawCity = String(input.city ?? "").trim().toUpperCase();
  const rawOc = String(input.officeCode ?? "").replace(/\D/g, "");
  const rawAc = String(input.ac ?? "").trim().toUpperCase();
  const rawOac = String(input.oac ?? "").trim().toUpperCase();
  const rawAirline = String(input.airline ?? "KP").trim().toUpperCase() || "KP";
  const rawVxcr = String(input.vxcr ?? rawAirline).trim().toUpperCase() || rawAirline;

  if (!/^[A-Z0-9]{3}$/.test(rawCity)) {
    return { error: "Le code ville (CITY) doit contenir exactement 3 caractères." };
  }
  if (!/^\d{8}$/.test(rawOc)) {
    return { error: "L'office code (OC) doit contenir exactement 8 chiffres." };
  }
  if (!/^[A-Z0-9]{2}$/.test(rawAc)) {
    return { error: "Le code canal (AC) doit contenir exactement 2 caractères (ex: AP, CT)." };
  }

  const oacFull = String(input.oacFull ?? "").trim() || `${rawOc.slice(0, 7)} ${rawOac || rawAc}`.trim();
  const record: OfficeCodeRecord = {
    id: buildRecordId(rawCity, rawAc, rawOc),
    officeCode: rawOc,
    officeCodeFormatted: formatOfficeCode(rawOc),
    airline: rawAirline.slice(0, 2),
    city: rawCity,
    ac: rawAc,
    oac: rawOac || (rawAc === "AP" ? "ATO" : rawAc === "CT" ? "CTO" : "WEB"),
    oacFull,
    tkt: Boolean(input.tkt),
    bill: Boolean(input.bill),
    ntkt: Boolean(input.ntkt),
    ndc: Boolean(input.ndc),
    asr: Boolean(input.asr),
    isDefault: Boolean(input.isDefault),
    vxcr: rawVxcr.slice(0, 2),
    source: "MANUAL",
    updatedAt: new Date().toISOString(),
  };

  return { record };
}

async function startServer() {
  ensureStorageReady();

  const app = express();
  app.use(express.json({ limit: "15mb" }));

  // --- Office Codes API ---
  app.get("/api/office-codes", (req, res) => {
    try {
      const cityFilter = typeof req.query.city === "string"
        ? req.query.city.trim().toUpperCase()
        : "";
      const all = readOfficeCodes();
      const filtered = cityFilter
        ? all.filter((r) => r.city === cityFilter)
        : all;
      res.json({ records: filtered, total: all.length });
    } catch (err) {
      console.error("GET /api/office-codes error:", err);
      res.status(500).json({ error: "Impossible de lire la table office_code." });
    }
  });

  app.post("/api/office-codes", (req, res) => {
    try {
      const { error, record } = validateManualPayload(req.body);
      if (error || !record) {
        return res.status(400).json({ error: error || "Données invalides." });
      }
      const existing = readOfficeCodes();
      const idx = existing.findIndex((r) => r.id === record.id);
      if (idx >= 0) {
        existing[idx] = record;
      } else {
        existing.push(record);
      }
      writeOfficeCodes(existing);
      return res.status(idx >= 0 ? 200 : 201).json({ record, records: readOfficeCodes() });
    } catch (err) {
      console.error("POST /api/office-codes error:", err);
      return res.status(500).json({ error: "Erreur lors de l'enregistrement de l'office_code." });
    }
  });

  app.put("/api/office-codes/:id", (req, res) => {
    try {
      const targetId = String(req.params.id || "").trim();
      const { error, record } = validateManualPayload(req.body);
      if (error || !record) {
        return res.status(400).json({ error: error || "Données invalides." });
      }
      const existing = readOfficeCodes();
      const withoutOld = existing.filter((r) => r.id !== targetId && r.id !== record.id);
      withoutOld.push(record);
      writeOfficeCodes(withoutOld);
      return res.json({ record, records: readOfficeCodes() });
    } catch (err) {
      console.error("PUT /api/office-codes/:id error:", err);
      return res.status(500).json({ error: "Erreur lors de la mise à jour de l'office_code." });
    }
  });

  app.delete("/api/office-codes/:id", (req, res) => {
    try {
      const targetId = String(req.params.id || "").trim();
      const existing = readOfficeCodes();
      const next = existing.filter((r) => r.id !== targetId);
      if (next.length === existing.length) {
        return res.status(404).json({ error: "Office code introuvable." });
      }
      writeOfficeCodes(next);
      return res.json({ records: readOfficeCodes() });
    } catch (err) {
      console.error("DELETE /api/office-codes/:id error:", err);
      return res.status(500).json({ error: "Erreur lors de la suppression." });
    }
  });

  app.post("/api/office-codes/import", (req, res) => {
    try {
      const body = req.body as { rawText?: unknown; mode?: unknown };
      const rawText = typeof body?.rawText === "string" ? body.rawText : "";
      const mode = body?.mode === "replace" ? "replace" : "merge";

      if (!rawText.trim()) {
        return res.status(400).json({ error: "Le contenu du fichier est vide." });
      }

      const { records: parsedRecords, stationsFound } = parseOfficeCodesFile(rawText);
      if (parsedRecords.length === 0) {
        return res.status(400).json({
          error: "Aucun bloc WJ / office_code valide n'a été détecté dans ce fichier.",
        });
      }

      const existing = mode === "replace" ? [] : readOfficeCodes();
      const map = new Map<string, OfficeCodeRecord>();
      for (const rec of existing) {
        map.set(rec.id, rec);
      }

      let createdCount = 0;
      let updatedCount = 0;
      for (const rec of parsedRecords) {
        if (map.has(rec.id)) {
          updatedCount++;
        } else {
          createdCount++;
        }
        map.set(rec.id, rec);
      }

      const finalList = Array.from(map.values());
      writeOfficeCodes(finalList);

      return res.json({
        records: readOfficeCodes(),
        importedCount: parsedRecords.length,
        createdCount,
        updatedCount,
        stationsFound,
      });
    } catch (err) {
      console.error("POST /api/office-codes/import error:", err);
      return res.status(500).json({ error: "Erreur serveur lors de l'import du fichier office_code." });
    }
  });

  // --- Frontend serving ---
  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`Server running on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
