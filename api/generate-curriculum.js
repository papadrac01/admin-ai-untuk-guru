import { GoogleGenAI, Type } from "@google/genai";

const PROMPT_VERSION = "curriculum-km-2025-v1.0";
const DEFAULT_MODEL = "gemini-3.8-flash";
const FALLBACK_MODEL = "gemini-3.5-flash-lite";
const ALLOWED_MODELS = new Set([
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-4-hydrogen"
]);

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
   - Urutkan secara logis dari konsep dasar/prasyarat ke konsep kompleks (prinsip Alur Tujuan Pembelajaran).
   - Gunakan format kode berurutan per semester: "TP 1.1", "TP 1.2", dst. untuk Semester 1; dan "TP 2.1", "TP 2.2", dst. untuk Semester 2.
   - Setiap "tujuan_pembelajaran" wajib memuat kompetensi yang terukur (kata kerja operasional yang jelas) dan lingkup materi spesifik.
   - Setiap "elemen" harus konsisten dengan elemen pada "capaian_pembelajaran".
   - Field "semester" wajib berupa angka bulat 1 atau 2 saja.
   - Pastikan kedua semester (Semester 1 dan Semester 2) terisi secara proporsional.
3. Keseimbangan Alokasi JP & Minggu Efektif:
   - Sesuaikan jumlah JP seluruh TP Semester 1 agar mendekati (tidak melebihi) target JP efektif Semester 1.
   - Sesuaikan jumlah JP seluruh TP Semester 2 agar mendekati (tidak melebihi) target JP efektif Semester 2.
   - Pastikan "alokasi_minggu" realistis terhadap perbandingan "alokasi_jp" dibagi JP per minggu (gunakan kelipatan 0.5 atau bilangan bulat >= 1).
   - Pastikan "alokasi_total_jp_tahunan" sama dengan jumlah seluruh "alokasi_jp" di "daftar_tp_atp".
4. Privasi & Catatan Verifikasi Guru (review_notes):
   - Jangan mencantumkan nama pribadi atau data sensitif murid.
   - Berikan 3-5 poin "review_notes" singkat dan praktis untuk diverifikasi guru (termasuk pengingat untuk mencocokkan teks CP dengan dokumen CP resmi yang sedang berlaku di satuan pendidikan serta menyesuaikan minggu efektif terhadap kalender pendidikan daerah).`;

const CURRICULUM_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    capaian_pembelajaran: {
      type: Type.STRING,
      description: "Teks Capaian Pembelajaran (CP) lengkap yang dikelompokkan rapi per elemen tanpa mengarang nomor regulasi."
    },
    alokasi_total_jp_tahunan: {
      type: Type.INTEGER,
      description: "Total estimasi jam pelajaran (JP) setahun penuh (jumlah seluruh alokasi_jp pada daftar_tp_atp)."
    },
    daftar_tp_atp: {
      type: Type.ARRAY,
      description: "Daftar berurutan TP dan ATP untuk Semester 1 dan Semester 2.",
      items: {
        type: Type.OBJECT,
        properties: {
          kode_tp: {
            type: Type.STRING,
            description: "Kode urut TP, mis. TP 1.1, TP 1.2 untuk Semester 1 atau TP 2.1, TP 2.2 untuk Semester 2."
          },
          elemen: {
            type: Type.STRING,
            description: "Nama elemen mata pelajaran yang selaras dengan CP."
          },
          semester: {
            type: Type.INTEGER,
            description: "Wajib berupa angka bulat 1 (Semester Ganjil) atau 2 (Semester Genap)."
          },
          tujuan_pembelajaran: {
            type: Type.STRING,
            description: "Rumusan Tujuan Pembelajaran terukur yang memuat kompetensi dan lingkup materi."
          },
          materi_pokok: {
            type: Type.STRING,
            description: "Topik atau materi pokok ringkas yang dipelajari pada TP ini."
          },
          alokasi_jp: {
            type: Type.INTEGER,
            description: "Estimasi alokasi jam pelajaran (JP) bilangan bulat positif untuk TP ini."
          },
          alokasi_minggu: {
            type: Type.NUMBER,
            description: "Estimasi jumlah minggu efektif (bilangan positif, mis. 1, 2, atau 1.5)."
          }
        },
        required: [
          "kode_tp",
          "elemen",
          "semester",
          "tujuan_pembelajaran",
          "materi_pokok",
          "alokasi_jp",
          "alokasi_minggu"
        ]
      }
    },
    review_notes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: "3-5 catatan singkat hal penting yang perlu diverifikasi dan disesuaikan oleh guru."
    }
  },
  required: [
    "capaian_pembelajaran",
    "alokasi_total_jp_tahunan",
    "daftar_tp_atp",
    "review_notes"
  ]
};

function isRetryableError(error) {
  const status = error?.status || error?.code || error?.response?.status;
  const message = String(error?.message || "").toLowerCase();

  return (
    status === 503 ||
    status === 429 ||
    message.includes("503") ||
    message.includes("429") ||
    message.includes("unavailable") ||
    message.includes("high demand")
  );
}

async function generateWithFallback(ai, primaryModel, requestPayload) {
  try {
    const response = await ai.models.generateContent({
      ...requestPayload,
      model: primaryModel
    });
    return { response, modelUsed: primaryModel };
  } catch (error) {
    if (isRetryableError(error) && primaryModel !== FALLBACK_MODEL) {
      console.warn(
        `[Auto-Fallback] Model utama (${primaryModel}) gagal (${error?.message}). Mencoba ulang dengan ${FALLBACK_MODEL}...`
      );
      const fallbackResponse = await ai.models.generateContent({
        ...requestPayload,
        model: FALLBACK_MODEL
      });
      return { response: fallbackResponse, modelUsed: FALLBACK_MODEL };
    }
    throw error;
  }
}

function parseRequestBody(req) {
  if (!req?.body) return { body: {}, error: null };
  if (typeof req.body === "string") {
    try {
      const parsed = JSON.parse(req.body);
      return { body: parsed && typeof parsed === "object" ? parsed : {}, error: null };
    } catch {
      return { body: null, error: "Format body permintaan bukan JSON yang valid." };
    }
  }
  if (typeof req.body === "object") {
    return { body: req.body, error: null };
  }
  return { body: null, error: "Format body permintaan tidak didukung." };
}

function cleanJsonText(rawText) {
  return String(rawText || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function parsePositiveNumber(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

function parseOptionalEffectiveWeeks(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  const num = parseInt(value, 10);
  if (!Number.isInteger(num) || num < 1 || num > 26) return fallback;
  return num;
}

function validateCurriculumPayload(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return "Payload bukan objek JSON.";
  }

  if (typeof data.capaian_pembelajaran !== "string" || !data.capaian_pembelajaran.trim()) {
    return "Field capaian_pembelajaran kosong atau bukan teks.";
  }

  const totalAnnual = parsePositiveNumber(data.alokasi_total_jp_tahunan);
  if (totalAnnual === null) {
    return "Field alokasi_total_jp_tahunan harus berupa angka positif.";
  }

  if (!Array.isArray(data.daftar_tp_atp) || data.daftar_tp_atp.length === 0) {
    return "Array daftar_tp_atp kosong.";
  }

  let hasSem1 = false;
  let hasSem2 = false;

  for (let i = 0; i < data.daftar_tp_atp.length; i += 1) {
    const item = data.daftar_tp_atp[i];
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return `Item daftar_tp_atp indeks ${i} bukan objek valid.`;
    }
    if (typeof item.kode_tp !== "string" || !item.kode_tp.trim()) {
      return `Field kode_tp kosong pada daftar_tp_atp indeks ${i}.`;
    }
    if (typeof item.elemen !== "string" || !item.elemen.trim()) {
      return `Field elemen kosong pada ${item.kode_tp}.`;
    }
    const sem = Number(item.semester);
    if (sem !== 1 && sem !== 2) {
      return `Field semester pada ${item.kode_tp} harus bernilai 1 atau 2.`;
    }
    if (sem === 1) hasSem1 = true;
    if (sem === 2) hasSem2 = true;

    if (typeof item.tujuan_pembelajaran !== "string" || !item.tujuan_pembelajaran.trim()) {
      return `Field tujuan_pembelajaran kosong pada ${item.kode_tp}.`;
    }
    if (typeof item.materi_pokok !== "string" || !item.materi_pokok.trim()) {
      return `Field materi_pokok kosong pada ${item.kode_tp}.`;
    }
    if (parsePositiveNumber(item.alokasi_jp) === null) {
      return `Field alokasi_jp pada ${item.kode_tp} harus berupa angka positif.`;
    }
    if (parsePositiveNumber(item.alokasi_minggu) === null) {
      return `Field alokasi_minggu pada ${item.kode_tp} harus berupa angka positif.`;
    }
  }

  if (!hasSem1 || !hasSem2) {
    return "daftar_tp_atp wajib memuat TP untuk Semester 1 dan Semester 2 secara seimbang.";
  }

  if (!Array.isArray(data.review_notes)) {
    return "Field review_notes harus berupa array string.";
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

  // Urutkan stabil: Semester 1 dulu, lalu Semester 2
  indexed.sort((a, b) => (a.semester !== b.semester ? a.semester - b.semester : a.idx - b.idx));

  const cleanedList = indexed.map(({ idx, ...rest }) => {
    const computedWeeks = rest.alokasi_minggu > 0
      ? rest.alokasi_minggu
      : Math.max(0.5, Math.round((rest.alokasi_jp / jpPerMinggu) * 10) / 10);
    return {
      kode_tp: rest.kode_tp,
      elemen: rest.elemen,
      semester: rest.semester,
      tujuan_pembelajaran: rest.tujuan_pembelajaran,
      materi_pokok: rest.materi_pokok,
      alokasi_jp: rest.alokasi_jp,
      alokasi_minggu: computedWeeks
    };
  });

  const totalJpSem1 = cleanedList
    .filter((item) => item.semester === 1)
    .reduce((sum, item) => sum + item.alokasi_jp, 0);
  const totalJpSem2 = cleanedList
    .filter((item) => item.semester === 2)
    .reduce((sum, item) => sum + item.alokasi_jp, 0);
  const computedTotalJp = totalJpSem1 + totalJpSem2;

  const cleanedNotes = rawData.review_notes
    .map((n) => String(n || "").trim())
    .filter(Boolean);

  return {
    data: {
      capaian_pembelajaran: rawData.capaian_pembelajaran.trim(),
      alokasi_total_jp_tahunan: computedTotalJp,
      daftar_tp_atp: cleanedList,
      review_notes: cleanedNotes
    },
    stats: {
      total_jp_sem1: totalJpSem1,
      total_jp_sem2: totalJpSem2,
      total_jp_tahunan: computedTotalJp,
      reported_jp_by_model: Math.round(Number(rawData.alokasi_total_jp_tahunan))
    }
  };
}

function getErrorInfo(error, selectedModel) {
  const rawStatus = Number.isInteger(error?.status)
    ? error.status
    : Number.isInteger(error?.code)
    ? error.code
    : 500;
  const statusCode = rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;
  const rawMsg = String(error?.message || "");

  if (statusCode === 429 || /429|RESOURCE_EXHAUSTED|quota/i.test(rawMsg)) {
    return {
      statusCode: 429,
      message: "Batas kuota permintaan Gemini API sementara tercapai (429). Tunggu 15-30 detik lalu coba lagi."
    };
  }
  if (statusCode === 404 || /NOT_FOUND/i.test(rawMsg)) {
    return {
      statusCode: 404,
      message: `Model AI "${selectedModel}" tidak tersedia atau tidak ditemukan (404). Pilih model lain lalu coba kembali.`
    };
  }
  return {
    statusCode,
    message: rawMsg || "Terjadi kesalahan pada server saat menyusun CP, TP, dan ATP."
  };
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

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

  let selectedModel = DEFAULT_MODEL;
  let actualModelUsed = DEFAULT_MODEL;

  try {
    const { body, error: bodyError } = parseRequestBody(req);
    if (bodyError) {
      return res.status(400).json({ success: false, error: bodyError });
    }

    const jenjang = typeof body?.jenjang === "string" ? body.jenjang.trim() : "";
    const faseKelas = typeof body?.fase_kelas === "string" ? body.fase_kelas.trim() : "";
    const mataPelajaran = typeof body?.mata_pelajaran === "string" ? body.mata_pelajaran.trim() : "";
    const tahunAjaran = typeof body?.tahun_ajaran === "string" && body.tahun_ajaran.trim()
      ? body.tahun_ajaran.trim()
      : DEFAULT_TAHUN_AJARAN;
    const teksCp = typeof body?.teks_cp === "string" ? body.teks_cp.trim() : "";

    const rawJpPerMinggu = parsePositiveNumber(body?.alokasi_jp_per_minggu);
    if (!jenjang || !faseKelas || !mataPelajaran || rawJpPerMinggu === null) {
      return res.status(400).json({
        success: false,
        error: "Input tidak lengkap: jenjang, fase_kelas, mata_pelajaran, dan alokasi_jp_per_minggu (angka > 0) wajib diisi."
      });
    }

    const jpPerMinggu = Math.min(Math.max(Math.round(rawJpPerMinggu), 1), 40);
    const mingguSem1 = parseOptionalEffectiveWeeks(body?.minggu_efektif_sem1, DEFAULT_EFFECTIVE_WEEKS_PER_SEMESTER);
    const mingguSem2 = parseOptionalEffectiveWeeks(body?.minggu_efektif_sem2, DEFAULT_EFFECTIVE_WEEKS_PER_SEMESTER);
    const targetJpSem1 = mingguSem1 * jpPerMinggu;
    const targetJpSem2 = mingguSem2 * jpPerMinggu;
    const targetJpTahunan = targetJpSem1 + targetJpSem2;

    const requestedModel = typeof body?.ai_model === "string" ? body.ai_model.trim() : "";
    selectedModel = ALLOWED_MODELS.has(requestedModel) ? requestedModel : DEFAULT_MODEL;
    actualModelUsed = selectedModel;

    const cpInstruction = teksCp
      ? `TEKS CP DARI GURU (pertahankan substansi & rapikan per elemen):\n"""\n${teksCp}\n"""`
      : `TEKS CP DARI GURU: (Kosong — rumuskan Capaian Pembelajaran umum per elemen sesuai jenjang, fase/kelas, dan mata pelajaran di atas TANPA mengarang atau mencantumkan nomor regulasi/SK).`;

    const userPrompt = `Susun rancangan CP, TP, dan ATP lengkap untuk 1 tahun ajaran dengan parameter berikut:
- Jenjang: ${jenjang}
- Fase / Kelas: ${faseKelas}
- Mata Pelajaran: ${mataPelajaran}
- Tahun Ajaran: ${tahunAjaran}
- Alokasi JP per Minggu: ${jpPerMinggu} JP/minggu
- Estimasi Minggu Efektif Semester 1 (Juli–Desember): ${mingguSem1} minggu (target maksimal ±${targetJpSem1} JP)
- Estimasi Minggu Efektif Semester 2 (Januari–Juni): ${mingguSem2} minggu (target maksimal ±${targetJpSem2} JP)
- Target Total JP Tahunan: ±${targetJpTahunan} JP

${cpInstruction}

PANDUAN KUANTITAS:
- Buat daftar TP yang realistis dan padat (sekitar 4–8 TP untuk Semester 1 dan 4–8 TP untuk Semester 2, sesuaikan dengan alokasi JP per minggu).
- Pastikan penjumlahan "alokasi_jp" TP Semester 1 mendekati ${targetJpSem1} JP dan Semester 2 mendekati ${targetJpSem2} JP tanpa melebihi batas tersebut.
- Beri kode "TP 1.1", "TP 1.2", dst. untuk Semester 1 dan "TP 2.1", "TP 2.2", dst. untuk Semester 2.
- Berikan "review_notes" yang membantu guru memverifikasi keselarasan CP, alokasi waktu, dan kedalaman materi.`;

    const ai = new GoogleGenAI({ apiKey });

    // Tanpa temperature, topP, atau topK sesuai spesifikasi Gemini 3.8 Flash
    const initialCall = await generateWithFallback(ai, selectedModel, {
      contents: userPrompt,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseSchema: CURRICULUM_RESPONSE_SCHEMA
      }
    });

    const response = initialCall.response;
    actualModelUsed = initialCall.modelUsed;

    const rawText = response.text;
    if (!rawText || !rawText.trim()) {
      throw new Error(`Respons kosong dari model ${actualModelUsed}.`);
    }

    let parsedData = null;
    let validationError = null;

    try {
      parsedData = JSON.parse(cleanJsonText(rawText));
      validationError = validateCurriculumPayload(parsedData);
    } catch (parseErr) {
      validationError = `Format JSON tidak valid: ${parseErr.message}`;
    }

    // Maksimal 1x Repair Attempt otomatis jika validasi struktur gagal
    if (validationError) {
      console.warn("Memulai 1x repair attempt generate-curriculum karena:", validationError);
      const repairPrompt = `Output JSON sebelumnya gagal melewati pemeriksaan struktur dengan alasan: "${validationError}".
Perbaiki JSON berikut agar 100% valid sesuai skema, memuat kedua semester (1 dan 2), dan memastikan setiap angka JP serta minggu efektif bernilai positif:\n\n${rawText}`;

      const repairCall = await generateWithFallback(ai, actualModelUsed, {
        contents: repairPrompt,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          responseMimeType: "application/json",
          responseSchema: CURRICULUM_RESPONSE_SCHEMA
        }
      });

      const repairResponse = repairCall.response;
      actualModelUsed = repairCall.modelUsed;

      const repairedText = repairResponse.text;
      if (!repairedText || !repairedText.trim()) {
        throw new Error(`Respons perbaikan kosong dari model ${actualModelUsed}.`);
      }

      try {
        parsedData = JSON.parse(cleanJsonText(repairedText));
      } catch (repairParseErr) {
        throw new Error(`Format JSON perbaikan tidak valid: ${repairParseErr.message}`);
      }

      const secondValidation = validateCurriculumPayload(parsedData);
      if (secondValidation) {
        throw new Error(`Struktur CP/TP/ATP gagal divalidasi setelah perbaikan otomatis: ${secondValidation}`);
      }
    }

    const { data, stats } = normalizeCurriculumPayload(parsedData, jpPerMinggu);

    return res.status(200).json({
      success: true,
      metadata: {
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
    console.error("Error api/generate-curriculum:", error);
    const { statusCode, message } = getErrorInfo(error, actualModelUsed);
    return res.status(statusCode).json({ success: false, error: message });
  }
}
