/**
 * MejaGuru — AI Validation Layer (Fase 3)
 * File: js/core/validator.js
 *
 * Fitur utama:
 * 1. Validasi pasca-generasi secara deterministik (tanpa biaya token):
 *    - Cek struktur JSON & field wajib
 *    - Cek kecocokan jumlah pertemuan & total JP
 *    - Cek cakupan seluruh kode TP induk (parent_tps)
 *    - Deteksi placeholder / template kosong / indikasi fakta palsu
 *    - Cek kelengkapan 4 tingkat rubrik KKTP (PB, C, B, SB)
 * 2. Helper opsional callServerValidator() untuk memanggil api/validate-document.js.
 * 3. Komponen renderValidationBadge() & renderValidationReport().
 */
(() => {
  "use strict";

  const PLACEHOLDER_PATTERNS = [
    /\[isi\s+[^\]]*\]/i,
    /\[nama\s+[^\]]*\]/i,
    /\[tanggal\s*\]/i,
    /lorem\s+ipsum/i,
    /contoh\s*:\s*\.\.\./i,
    /tbd/i,
    /todo:/i,
    /\{\{[^}]+\}\}/
  ];

  const REQUIRED_KKTP_CODES = ["PB", "C", "B", "SB"];

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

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

  /**
   * Menjalankan seluruh pemeriksaan validasi lokal secara deterministik
   * @param {Object} doc - Dokumen hasil generasi AI (atau data di dalam doc.data)
   * @param {Object} expectations - Ekspektasi dari Master Data / Induk
   */
  function validateLocal(doc, expectations = {}) {
    const errors = [];
    const warnings = [];
    const checks = [];

    // 1. Cek Struktur JSON Dasar
    if (!doc || typeof doc !== "object") {
      return {
        valid: false,
        score: 0,
        errors: ["Dokumen bukan objek JSON yang valid."],
        warnings: [],
        checks: [{ id: "json_structure", label: "Struktur JSON", passed: false }]
      };
    }

    const payload = doc.data && typeof doc.data === "object" ? doc.data : doc;
    checks.push({ id: "json_structure", label: "Struktur JSON valid", passed: true });

    // 2. Cek Kecocokan Jumlah Pertemuan & Total JP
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
      const actualJp = meetings.reduce((sum, m) => sum + (Number(m.jp || m.alokasi_jp || 0)), 0);
      if (actualJp > 0) {
        const ok = actualJp === expectedJp;
        checks.push({
          id: "jp_total",
          label: `Total alokasi JP (${actualJp}/${expectedJp} JP)`,
          passed: ok
        });
        if (!ok) {
          warnings.push(`Total JP di rincian pertemuan (${actualJp} JP) berbeda dengan target (${expectedJp} JP).`);
        }
      }
    }

    // 3. Cek Cakupan Seluruh TP Induk
    const parentTps = Array.isArray(expectations.parentTps) ? expectations.parentTps : [];
    const fullTextLower = flattenStrings(payload).join(" ").toLowerCase();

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
        errors.push(`TP induk belum tercakup di dokumen: ${missingTps.join(", ")}.`);
      }
    }

    // 4. Deteksi Placeholder / Template Belum Terisi
    const allStrings = flattenStrings(payload);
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
      warnings.push(`Terdeteksi teks placeholder yang perlu diperbaiki: ${foundPlaceholders.slice(0, 5).join(", ")}.`);
    }

    // 5. Cek Kelengkapan 4 Tingkat KKTP (PB, C, B, SB)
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
        errors.push(`Rubrik KKTP belum lengkap (kurang tingkat: ${missingKktp.join(", ")}).`);
      }
    } else if (expectations.requireKktp) {
      checks.push({ id: "kktp_levels", label: "Rubrik KKTP 4 tingkat", passed: false });
      errors.push("Rubrik KKTP 4 tingkat (PB/C/B/SB) tidak ditemukan pada dokumen.");
    }

    const totalChecks = checks.length;
    const passedChecks = checks.filter((c) => c.passed).length;
    const score = totalChecks > 0 ? Math.round((passedChecks / totalChecks) * 100) : 100;

    return {
      valid: errors.length === 0,
      score,
      errors,
      warnings,
      checks,
      validated_at: new Date().toISOString()
    };
  }

  /**
   * Memanggil endpoint server api/validate-document.js jika tersedia
   */
  async function validateWithServer(doc, expectations = {}) {
    const localResult = validateLocal(doc, expectations);
    try {
      const res = await fetch("/api/validate-document", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ document: doc, expectations })
      });
      if (!res.ok) return localResult;
      const serverData = await res.json();
      return {
        ...localResult,
        ...serverData,
        source: "hybrid_local_and_server"
      };
    } catch {
      return { ...localResult, source: "local_only" };
    }
  }

  function renderValidationBadge(result) {
    if (!result) return "";
    if (result.valid && (result.warnings?.length || 0) === 0) {
      return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">✓ Valid (${result.score}%)</span>`;
    }
    if (result.valid) {
      return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">! Perlu Tinjau (${result.score}%)</span>`;
    }
    return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">✕ Belum Valid (${result.score}%)</span>`;
  }

  function renderValidationReport(result) {
    if (!result) return "";
    return `
      <div class="rounded-xl border ${result.valid ? "border-emerald-200 bg-emerald-50/50" : "border-rose-200 bg-rose-50/50"} p-4 space-y-2.5 text-xs">
        <div class="flex items-center justify-between">
          <span class="font-bold text-slate-900">Laporan Validasi Dokumen</span>
          ${renderValidationBadge(result)}
        </div>
        <div class="flex flex-wrap gap-1.5">
          ${(result.checks || [])
            .map(
              (c) =>
                `<span class="px-2 py-0.5 rounded-md border text-[10px] font-semibold ${
                  c.passed
                    ? "bg-white text-emerald-700 border-emerald-200"
                    : "bg-white text-rose-700 border-rose-200"
                }">${c.passed ? "✓" : "✕"} ${escapeHtml(c.label)}</span>`
            )
            .join("")}
        </div>
        ${result.errors?.length ? `<ul class="list-disc pl-5 text-rose-700 space-y-0.5">${result.errors.map((e) => `<li>${escapeHtml(e)}</li>`).join("")}</ul>` : ""}
        ${result.warnings?.length ? `<ul class="list-disc pl-5 text-amber-800 space-y-0.5">${result.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join("")}</ul>` : ""}
      </div>
    `;
  }

  window.MejaGuruValidator = {
    validateLocal,
    validateWithServer,
    renderValidationBadge,
    renderValidationReport
  };
})();
