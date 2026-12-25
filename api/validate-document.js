/**
 * MejaGuru — Vercel Serverless Function: Validasi Dokumen (Fase 3)
 * File: api/validate-document.js
 *
 * Melakukan validasi pasca-generasi secara deterministik di sisi server:
 * - Cek struktur JSON & kelengkapan field dasar
 * - Cek kecocokan jumlah pertemuan & total JP
 * - Cek cakupan seluruh kode TP induk (parentTps)
 * - Deteksi placeholder / template kosong
 * - Cek kelengkapan 4 tingkat rubrik KKTP (PB, C, B, SB)
 */

const PLACEHOLDER_PATTERNS = [
  /\[isi\s+[^\]]*\]/i,
  /\[nama\s+[^\]]*\]/i,
  /\[tanggal\s*\]/i,
  /lorem\s+ipsum/i,
  /contoh\s*:\s*\.\.\./i,
  /\btbd\b/i,
  /todo:/i,
  /\{\{[^}]+\}\}/
];

const REQUIRED_KKTP_CODES = ["PB", "C", "B", "SB"];

function flattenStrings(value, out = []) {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) flattenStrings(item, out);
  } else if (value && typeof value === "object") {
    for (const val of Object.values(value)) flattenStrings(val, out);
  }
  return out;
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed. Gunakan POST." });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const doc = body.document;
    const expectations = body.expectations || {};

    const errors = [];
    const warnings = [];
    const checks = [];

    if (!doc || typeof doc !== "object") {
      return res.status(400).json({
        valid: false,
        score: 0,
        errors: ["Payload `document` wajib berupa objek JSON."],
        warnings: [],
        checks: [{ id: "json_structure", label: "Struktur JSON", passed: false }]
      });
    }

    const payload = doc.data && typeof doc.data === "object" ? doc.data : doc;
    checks.push({ id: "json_structure", label: "Struktur JSON valid", passed: true });

    // 1. Jumlah Pertemuan & Alokasi JP
    const expectedMeetings = Number(expectations.expectedMeetings || 0);
    const expectedJp = Number(expectations.expectedJp || 0);
    const meetings =
      payload.pertemuan ||
      payload.langkah_pembelajaran ||
      payload.meetings ||
      [];

    if (expectedMeetings > 0) {
      const actualMeetings = Array.isArray(meetings) ? meetings.length : 0;
      const ok = actualMeetings === expectedMeetings;
      checks.push({
        id: "meeting_count",
        label: `Jumlah pertemuan (${actualMeetings}/${expectedMeetings})`,
        passed: ok
      });
      if (!ok) {
        errors.push(`Jumlah pertemuan tidak sesuai: diharapkan ${expectedMeetings}, ditemukan ${actualMeetings}.`);
      }
    }

    if (expectedJp > 0 && Array.isArray(meetings) && meetings.length > 0) {
      const actualJp = meetings.reduce((sum, m) => sum + Number(m.jp || m.alokasi_jp || 0), 0);
      if (actualJp > 0) {
        const ok = actualJp === expectedJp;
        checks.push({
          id: "jp_total",
          label: `Total alokasi JP (${actualJp}/${expectedJp} JP)`,
          passed: ok
        });
        if (!ok) {
          warnings.push(`Total JP di rincian pertemuan (${actualJp} JP) berbeda dari target (${expectedJp} JP).`);
        }
      }
    }

    // 2. Cakupan TP Induk
    const parentTps = Array.isArray(expectations.parentTps) ? expectations.parentTps : [];
    const allStrings = flattenStrings(payload);
    const fullTextLower = allStrings.join(" ").toLowerCase();

    if (parentTps.length > 0) {
      const missingTps = [];
      for (const tp of parentTps) {
        const code = String(tp.code || tp).trim();
        if (!code) continue;
        if (!fullTextLower.includes(code.toLowerCase())) {
          missingTps.push(code);
        }
      }
      const ok = missingTps.length === 0;
      checks.push({
        id: "tp_coverage",
        label: `Cakupan TP induk (${parentTps.length - missingTps.length}/${parentTps.length})`,
        passed: ok
      });
      if (!ok) {
        errors.push(`TP induk belum tercakup: ${missingTps.join(", ")}.`);
      }
    }

    // 3. Deteksi Placeholder
    const foundPlaceholders = [];
    for (const text of allStrings) {
      for (const regex of PLACEHOLDER_PATTERNS) {
        const match = text.match(regex);
        if (match && !foundPlaceholders.includes(match[0])) {
          foundPlaceholders.push(match[0]);
        }
      }
    }
    const noPlaceholder = foundPlaceholders.length === 0;
    checks.push({
      id: "placeholders",
      label: noPlaceholder ? "Bebas placeholder kosong" : `Ditemukan ${foundPlaceholders.length} placeholder`,
      passed: noPlaceholder
    });
    if (!noPlaceholder) {
      warnings.push(`Terdeteksi placeholder yang perlu diperbaiki: ${foundPlaceholders.slice(0, 5).join(", ")}.`);
    }

    // 4. Kelengkapan 4 Tingkat KKTP (PB, C, B, SB)
    const kktpObj = payload.kktp || payload.rubrik_kktp || payload.asesmen?.kktp || null;
    if (kktpObj && typeof kktpObj === "object") {
      const keysUpper = Object.keys(kktpObj).map((k) => k.toUpperCase());
      const missingKktp = REQUIRED_KKTP_CODES.filter((code) => !keysUpper.includes(code));
      const ok = missingKktp.length === 0;
      checks.push({
        id: "kktp_levels",
        label: ok ? "Rubrik KKTP 4 tingkat lengkap" : `KKTP kurang: ${missingKktp.join(", ")}`,
        passed: ok
      });
      if (!ok) {
        errors.push(`Rubrik KKTP belum lengkap (kurang: ${missingKktp.join(", ")}).`);
      }
    } else if (expectations.requireKktp) {
      checks.push({ id: "kktp_levels", label: "Rubrik KKTP 4 tingkat", passed: false });
      errors.push("Rubrik KKTP 4 tingkat (PB/C/B/SB) tidak ditemukan.");
    }

    const totalChecks = checks.length;
    const passedChecks = checks.filter((c) => c.passed).length;
    const score = totalChecks > 0 ? Math.round((passedChecks / totalChecks) * 100) : 100;

    return res.status(200).json({
      valid: errors.length === 0,
      score,
      errors,
      warnings,
      checks,
      validated_at: new Date().toISOString()
    });
  } catch (err) {
    return res.status(500).json({
      valid: false,
      score: 0,
      errors: [`Gagal memvalidasi dokumen: ${err.message}`],
      warnings: [],
      checks: []
    });
  }
}
