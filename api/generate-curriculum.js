import { Type } from "@google/genai";
import {
  applySecurityHeaders,
  parseAndValidateBody,
  cleanJsonText,
  generateStructuredJSON,
  formatPublicError
} from "./_lib/gemini.js";

const PROMPT_VERSION = "curriculum-km-2025-v1.1";
const DEFAULT_TAHUN_AJARAN = "2026/2027";
const DEFAULT_EFFECTIVE_WEEKS_PER_SEMESTER = 18;

const SYSTEM_INSTRUCTION = `Anda adalah Pakar Perancangan Kurikulum Nasional Indonesia untuk Kurikulum Merdeka dengan pendekatan Pembelajaran Mendalam (Deep Learning).

Tugas Anda adalah menyusun rancangan perencanaan kurikulum tahunan yang terstruktur, berurutan, operasional, dan siap ditinjau oleh guru (prinsip Teacher-in-Control): mulai dari Capaian Pembelajaran (CP), Tujuan Pembelajaran (TP), Alur Tujuan Pembelajaran (ATP), hingga alokasi JP dan minggu efektif per semester.

ATURAN WAJIB:
1. Kejujuran Regulasi & Teks CP:
   - Jika guru sudah memberikan teks CP, pertahankan substansi aslinya dan susun ulang secara rapi per elemen jika diperlukan.
   - Jika teks CP dikosongkan, rumuskan deskripsi Capaian Pembelajaran secara umum per elemen yang sesuai jenjang, fase/kelas, dan mata pelajaran.
   - DILARANG keras mengarang, menebak, atau mencantumkan nomor peraturan, nomor SK, nomor BSKAP, maupun tautan/URL eksternal.
2. Penyusunan TP & ATP (daftar_tp_atp):
   - Urutkan secara logis dari konsep dasar/prasyarat ke konsep kompleks.
   - Gunakan format kode berurutan per semester: "TP 1.1", "TP 1.2", dst. untuk Semester 1; dan "TP 2.1", "TP 2.2", dst. untuk Semester 2.
   - Field "semester" wajib berupa angka bulat 1 atau 2 saja.
3. Keseimbangan Alokasi JP & Minggu Efektif:
   - Sesuaikan jumlah JP seluruh TP Semester 1 dan Semester 2 agar mendekati target tanpa melebihi batas.
   - Pastikan "alokasi_total_jp_tahunan" sama dengan jumlah seluruh "alokasi_jp" di "daftar_tp_atp".
4. Privasi & Catatan Verifikasi Guru (review_notes):
   - Jangan mencantumkan nama pribadi atau data sensitif murid.
   - Berikan 3-5 poin "review_notes" singkat dan praktis untuk diverifikasi guru.`;

const CURRICULUM_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    capaian_pembelajaran: { type: Type.STRING },
    alokasi_total_jp_tahunan: { type: Type.INTEGER },
    daftar_tp_atp: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          kode_tp: { type: Type.STRING },
          elemen: { type: Type.STRING },
          semester: { type: Type.INTEGER },
          tujuan_pembelajaran: { type: Type.STRING },
          materi_pokok: { type: Type.STRING },
          alokasi_jp: { type: Type.INTEGER },
          alokasi_minggu: { type: Type.NUMBER }
        },
        required: [
          "kode_tp", "elemen", "semester", "tujuan_pembelajaran",
          "materi_pokok", "alokasi_jp", "alokasi_minggu"
        ]
      }
    },
    review_notes: { type: Type.ARRAY, items: { type: Type.STRING } }
  },
  required: ["capaian_pembelajaran", "alokasi_total_jp_tahunan", "daftar_tp_atp", "review_notes"]
};

function parsePositiveNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function parseOptionalEffectiveWeeks(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const num = parseInt(value, 10);
  return Number.isInteger(num) && num >= 1 && num <= 26 ? num : fallback;
}

function validateCurriculumPayload(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return "Payload bukan objek JSON.";
  }
  if (typeof data.capaian_pembelajaran !== "string" || !data.capaian_pembelajaran.trim()) {
    return "Field capaian_pembelajaran kosong atau bukan teks.";
  }
  if (!Array.isArray(data.daftar_tp_atp) || data.daftar_tp_atp.length === 0) {
    return "Array daftar_tp_atp kosong.";
  }
  let hasSem1 = false;
  let hasSem2 = false;
  for (const item of data.daftar_tp_atp) {
    const sem = Number(item?.semester);
    if (sem === 1) hasSem1 = true;
    if (sem === 2) hasSem2 = true;
    if (parsePositiveNumber(item?.alokasi_jp) === null) {
      return "Terdapat alokasi_jp tidak valid.";
    }
  }
  if (!hasSem1 || !hasSem2) {
    return "daftar_tp_atp wajib memuat TP untuk Semester 1 dan Semester 2.";
  }
  return null;
}

function normalizeCurriculumPayload(rawData, jpPerMinggu) {
  const indexed = rawData.daftar_tp_atp.map((item, idx) => ({
    idx,
    semester: Number(item.semester) === 2 ? 2 : 1,
    kode_tp: String(item.kode_tp || "").trim(),
    elemen: String(item.elemen || "").trim(),
    tujuan_pembelajaran: String(item.tujuan_pembelajaran || "").trim(),
    materi_pokok: String(item.materi_pokok || "").trim(),
    alokasi_jp: Math.max(1, Math.round(Number(item.alokasi_jp))),
    alokasi_minggu: Math.max(0.5, Math.round(Number(item.alokasi_minggu) * 10) / 10)
  }));

  indexed.sort((a, b) => (a.semester !== b.semester ? a.semester - b.semester : a.idx - b.idx));

  const cleanedList = indexed.map(({ idx, ...rest }) => ({
    kode_tp: rest.kode_tp,
    elemen: rest.elemen,
    semester: rest.semester,
    tujuan_pembelajaran: rest.tujuan_pembelajaran,
    materi_pokok: rest.materi_pokok,
    alokasi_jp: rest.alokasi_jp,
    alokasi_minggu:
      rest.alokasi_minggu > 0
        ? rest.alokasi_minggu
        : Math.max(0.5, Math.round((rest.alokasi_jp / jpPerMinggu) * 10) / 10)
  }));

  const totalJpSem1 = cleanedList.filter((i) => i.semester === 1).reduce((s, i) => s + i.alokasi_jp, 0);
  const totalJpSem2 = cleanedList.filter((i) => i.semester === 2).reduce((s, i) => s + i.alokasi_jp, 0);

  return {
    data: {
      capaian_pembelajaran: rawData.capaian_pembelajaran.trim(),
      alokasi_total_jp_tahunan: totalJpSem1 + totalJpSem2,
      daftar_tp_atp: cleanedList,
      review_notes: Array.isArray(rawData.review_notes)
        ? rawData.review_notes.map((n) => String(n || "").trim()).filter(Boolean)
        : []
    },
    stats: {
      total_jp_sem1: totalJpSem1,
      total_jp_sem2: totalJpSem2,
      total_jp_tahunan: totalJpSem1 + totalJpSem2,
      reported_jp_by_model: Math.round(Number(rawData.alokasi_total_jp_tahunan || 0))
    }
  };
}

export default async function handler(req, res) {
  const corsCheck = applySecurityHeaders(req, res);
  if (!corsCheck.allowed) {
    return res.status(403).json({ success: false, error: "Origin tidak diizinkan." });
  }

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Metode tidak diizinkan. Gunakan POST." });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({
      success: false,
      error: "Konfigurasi server belum lengkap: GEMINI_API_KEY belum dipasang di Vercel."
    });
  }

  try {
    const { body, error: bodyError, status: bodyStatus } = parseAndValidateBody(req);
    if (bodyError) {
      return res.status(bodyStatus).json({ success: false, error: bodyError });
    }

    const jenjang = typeof body?.jenjang === "string" ? body.jenjang.trim() : "";
    const faseKelas = typeof body?.fase_kelas === "string" ? body.fase_kelas.trim() : "";
    const mataPelajaran = typeof body?.mata_pelajaran === "string" ? body.mata_pelajaran.trim() : "";
    const tahunAjaran =
      typeof body?.tahun_ajaran === "string" && body.tahun_ajaran.trim()
        ? body.tahun_ajaran.trim()
        : DEFAULT_TAHUN_AJARAN;
    const teksCp = typeof body?.teks_cp === "string" ? body.teks_cp.trim() : "";
    const rawJpPerMinggu = parsePositiveNumber(body?.alokasi_jp_per_minggu);

    if (!jenjang || !faseKelas || !mataPelajaran || rawJpPerMinggu === null) {
      return res.status(400).json({
        success: false,
        error: "Input tidak lengkap: jenjang, fase_kelas, mata_pelajaran, dan alokasi_jp_per_minggu wajib diisi."
      });
    }

    const jpPerMinggu = Math.min(Math.max(Math.round(rawJpPerMinggu), 1), 40);
    const mingguSem1 = parseOptionalEffectiveWeeks(body?.minggu_efektif_sem1, DEFAULT_EFFECTIVE_WEEKS_PER_SEMESTER);
    const mingguSem2 = parseOptionalEffectiveWeeks(body?.minggu_efektif_sem2, DEFAULT_EFFECTIVE_WEEKS_PER_SEMESTER);
    const targetJpSem1 = mingguSem1 * jpPerMinggu;
    const targetJpSem2 = mingguSem2 * jpPerMinggu;
    const targetJpTahunan = targetJpSem1 + targetJpSem2;
    const modeInput = body?.ai_mode || body?.ai_model || "balanced";

    const cpInstruction = teksCp
      ? `TEKS CP DARI GURU:\n"""\n${teksCp}\n"""`
      : `TEKS CP DARI GURU: (Kosong — rumuskan Capaian Pembelajaran umum per elemen tanpa mengarang nomor regulasi/SK).`;

    const userPrompt = `Susun rancangan CP, TP, dan ATP lengkap untuk 1 tahun ajaran:
- Jenjang: ${jenjang}
- Fase / Kelas: ${faseKelas}
- Mata Pelajaran: ${mataPelajaran}
- Tahun Ajaran: ${tahunAjaran}
- Alokasi JP per Minggu: ${jpPerMinggu} JP/minggu
- Estimasi Minggu Efektif Semester 1: ${mingguSem1} minggu (±${targetJpSem1} JP)
- Estimasi Minggu Efektif Semester 2: ${mingguSem2} minggu (±${targetJpSem2} JP)
- Target Total JP Tahunan: ±${targetJpTahunan} JP

${cpInstruction}`;

    const initialCall = await generateStructuredJSON({
      apiKey,
      modeInput,
      contents: userPrompt,
      systemInstruction: SYSTEM_INSTRUCTION,
      responseSchema: CURRICULUM_RESPONSE_SCHEMA
    });

    let actualModelUsed = initialCall.modelUsed;
    let modeUsed = initialCall.modeUsed;
    let rawText = initialCall.response?.text || "";
    if (!rawText.trim()) throw new Error("Respons kosong dari layanan AI.");

    let parsedData = null;
    let validationError = null;
    try {
      parsedData = JSON.parse(cleanJsonText(rawText));
      validationError = validateCurriculumPayload(parsedData);
    } catch {
      validationError = "Format JSON tidak valid.";
    }

    if (validationError) {
      const repairCall = await generateStructuredJSON({
        apiKey,
        modeInput: actualModelUsed,
        contents: `Perbaiki JSON berikut agar valid sesuai skema (${validationError}):\n\n${rawText}`,
        systemInstruction: SYSTEM_INSTRUCTION,
        responseSchema: CURRICULUM_RESPONSE_SCHEMA,
        maxRetries: 0
      });
      actualModelUsed = repairCall.modelUsed;
      parsedData = JSON.parse(cleanJsonText(repairCall.response?.text || ""));
      const secondError = validateCurriculumPayload(parsedData);
      if (secondError) {
        return res.status(502).json({ success: false, error: secondError });
      }
    }

    const { data, stats } = normalizeCurriculumPayload(parsedData, jpPerMinggu);
    return res.status(200).json({
      success: true,
      metadata: {
        mode_used: modeUsed,
        model_used: actualModelUsed,
        generated_at: new Date().toISOString(),
        prompt_version: PROMPT_VERSION,
        target_minggu_sem1: mingguSem1,
        target_minggu_sem2: mingguSem2,
        target_jp_sem1: targetJpSem1,
        target_jp_sem2: targetJpSem2,
        target_jp_tahunan: targetJpTahunan,
        stats
      },
      data
    });
  } catch (error) {
    console.error("[api/generate-curriculum] Error:", error?.message || "Unknown error");
    const { statusCode, message } = formatPublicError(
      error,
      "Terjadi kesalahan pada server saat menyusun CP, TP, dan ATP."
    );
    return res.status(statusCode).json({ success: false, error: message });
  }
}
