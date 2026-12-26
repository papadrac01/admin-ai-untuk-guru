/**
 * MejaGuru — Staged Assessment Generator API
 * File: api/generate-assessment.js
 * Runtime: Vercel Serverless Function (Node.js)
 * SDK: @google/genai
 *
 * Tahapan (stage):
 * - "kisi_kisi"   -> Menghasilkan Kisi-Kisi terstruktur terhubung ke tp_id
 * - "soal_kunci"  -> Menghasilkan Naskah Soal, Kunci Jawaban & Pedoman Penskoran (sinkron dengan kisi_kisi_ref + opsional batch_range)
 * - "lkpd_kktp"   -> Menghasilkan LKPD & Rubrik KKTP 4 level
 */

import { GoogleGenAI, Type } from "@google/genai";

const MAX_PAYLOAD_BYTES = 100 * 1024; // 100 KB
const VALID_STAGES = new Set(["kisi_kisi", "soal_kunci", "lkpd_kktp"]);
const VALID_QUALITY_MODES = new Set(["fast", "balanced", "deep"]);
const VALID_BENTUK_SOAL = new Set(["PG", "PGK_MCMA", "PGK_BS", "Isian", "Essay"]);
const FORBIDDEN_PII_KEYS = new Set([
  "students",
  "student",
  "nama_murid",
  "nama_siswa",
  "nisn",
  "student_id",
  "nilai_murid",
  "nilai_siswa",
  "daftar_nilai"
]);

const DEFAULT_ALLOWED_ORIGINS = [
  "https://mejaguru.vercel.app",
  "https://admin-ai-untuk-guru.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000"
];

/* ------------------------------------------------------------------ */
/* UTILITAS CORS, ERROR, & KEAMANAN                                    */
/* ------------------------------------------------------------------ */

function getAllowedOrigins() {
  const fromEnv = String(process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return fromEnv.length > 0 ? fromEnv : DEFAULT_ALLOWED_ORIGINS;
}

function applyCors(req, res) {
  const origin = String(req.headers?.origin || "").trim();
  const allowed = getAllowedOrigins();

  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (!origin) {
    // Request server-to-server atau same-origin tanpa header Origin
    return true;
  }

  const isVercelPreview = /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin);
  if (allowed.includes(origin) || isVercelPreview) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    return true;
  }
  return false;
}

function sendError(res, httpStatus, code, messageRamahGuru) {
  return res.status(httpStatus).json({
    success: false,
    error: {
      code,
      message_ramah_guru: messageRamahGuru
    }
  });
}

function containsForbiddenPiiKey(obj, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 8) return null;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const hit = containsForbiddenPiiKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const key of Object.keys(obj)) {
    const normalized = String(key).trim().toLowerCase();
    if (FORBIDDEN_PII_KEYS.has(normalized)) {
      return key;
    }
    const hit = containsForbiddenPiiKey(obj[key], depth + 1);
    if (hit) return hit;
  }
  return null;
}

function resolveModelName(qualityMode) {
  const fast = process.env.GEMINI_MODEL_FAST || "gemini-2.5-flash-lite";
  const balanced = process.env.GEMINI_MODEL_BALANCED || "gemini-2.5-flash";
  const deep = process.env.GEMINI_MODEL_DEEP || "gemini-2.5-pro";

  if (qualityMode === "fast") return { primary: fast, fallback: fast };
  if (qualityMode === "deep") return { primary: deep, fallback: fast };
  return { primary: balanced, fallback: fast };
}

function isRetryableOverloadError(err) {
  const status = Number(err?.status || err?.statusCode || err?.code);
  const msg = String(err?.message || "").toLowerCase();
  return (
    status === 429 ||
    status === 503 ||
    msg.includes("429") ||
    msg.includes("503") ||
    msg.includes("resource_exhausted") ||
    msg.includes("overloaded") ||
    msg.includes("unavailable")
  );
}

/* ------------------------------------------------------------------ */
/* VALIDASI PAYLOAD                                                    */
/* ------------------------------------------------------------------ */

function parseRawBody(req) {
  if (req.body && typeof req.body === "object") {
    const serialized = JSON.stringify(req.body);
    return {
      body: req.body,
      byteSize: Buffer.byteLength(serialized, "utf8")
    };
  }
  if (typeof req.body === "string") {
    const byteSize = Buffer.byteLength(req.body, "utf8");
    const body = JSON.parse(req.body);
    return { body, byteSize };
  }
  throw new Error("EMPTY_BODY");
}

function validateRequestPayload(body) {
  if (!body || typeof body !== "object") {
    return { ok: false, status: 400, code: "INVALID_BODY", msg: "Format permintaan tidak valid." };
  }

  // Deteksi key data pribadi murid (PII)
  const piiKey = containsForbiddenPiiKey(body);
  if (piiKey) {
    return {
      ok: false,
      status: 400,
      code: "PII_DETECTED",
      msg: `Permintaan ditolak demi privasi: kolom "${piiKey}" terdeteksi sebagai data pribadi murid. Hapus data nama/NISN/nilai murid sebelum meminta penyusunan asesmen.`
    };
  }

  const stage = String(body.stage || "").trim();
  if (!VALID_STAGES.has(stage)) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_STAGE",
      msg: 'Tahap pembuatan (stage) wajib berupa "kisi_kisi", "soal_kunci", atau "lkpd_kktp".'
    };
  }

  const qualityMode = VALID_QUALITY_MODES.has(body.quality_mode) ? body.quality_mode : "balanced";

  const ctx = body.context || {};
  if (!ctx.mata_pelajaran || !ctx.fase_kelas) {
    return {
      ok: false,
      status: 400,
      code: "INCOMPLETE_CONTEXT",
      msg: "Mata pelajaran dan Fase/Kelas wajib diisi sebelum menyusun asesmen."
    };
  }

  const tpList = Array.isArray(body.tujuan_pembelajaran) ? body.tujuan_pembelajaran : [];
  if (tpList.length === 0) {
    return {
      ok: false,
      status: 400,
      code: "MISSING_TP",
      msg: "Pilih minimal satu Tujuan Pembelajaran (TP) yang akan diujikan."
    };
  }

  const komposisi = body.komposisi_soal || {};
  const totalSoal =
    (Number(komposisi.PG?.jumlah) || 0) +
    (Number(komposisi.PGK_MCMA?.jumlah) || 0) +
    (Number(komposisi.PGK_BS?.jumlah) || 0) +
    (Number(komposisi.Isian?.jumlah) || 0) +
    (Number(komposisi.Essay?.jumlah) || 0);

  if (stage === "kisi_kisi" && totalSoal <= 0) {
    return {
      ok: false,
      status: 400,
      code: "EMPTY_COMPOSITION",
      msg: "Tentukan minimal 1 jumlah butir soal pada komposisi soal."
    };
  }

  if (stage === "soal_kunci") {
    const kisiRef = Array.isArray(body.kisi_kisi_ref) ? body.kisi_kisi_ref : [];
    if (kisiRef.length === 0) {
      return {
        ok: false,
        status: 400,
        code: "MISSING_KISI_REF",
        msg: "Referensi Kisi-Kisi (kisi_kisi_ref) wajib dikirim pada tahap pembuatan soal dan kunci."
      };
    }
  }

  return {
    ok: true,
    stage,
    qualityMode,
    context: {
      jenjang: String(ctx.jenjang || "").trim(),
      fase_kelas: String(ctx.fase_kelas || "").trim(),
      mata_pelajaran: String(ctx.mata_pelajaran || "").trim(),
      judul_asesmen: String(ctx.judul_asesmen || "Asesmen Sumatif").trim(),
      jenis_asesmen: String(ctx.jenis_asesmen || "Sumatif").trim()
    },
    tujuan_pembelajaran: tpList.map((tp) => ({
      tp_id: String(tp.tp_id || "").trim(),
      kode_tp: String(tp.kode_tp || "").trim(),
      deskripsi_tp: String(tp.deskripsi_tp || "").trim(),
      materi_pokok: String(tp.materi_pokok || "").trim()
    })),
    komposisi_soal: {
      PG: { jumlah: Math.max(0, Number(komposisi.PG?.jumlah) || 0), bobot: Math.max(0, Number(komposisi.PG?.bobot) || 1) },
      PGK_MCMA: { jumlah: Math.max(0, Number(komposisi.PGK_MCMA?.jumlah) || 0), bobot: Math.max(0, Number(komposisi.PGK_MCMA?.bobot) || 2) },
      PGK_BS: { jumlah: Math.max(0, Number(komposisi.PGK_BS?.jumlah) || 0), bobot: Math.max(0, Number(komposisi.PGK_BS?.bobot) || 2) },
      Isian: { jumlah: Math.max(0, Number(komposisi.Isian?.jumlah) || 0), bobot: Math.max(0, Number(komposisi.Isian?.bobot) || 2) },
      Essay: { jumlah: Math.max(0, Number(komposisi.Essay?.jumlah) || 0), bobot: Math.max(0, Number(komposisi.Essay?.bobot) || 4) }
    },
    kisi_kisi_ref: Array.isArray(body.kisi_kisi_ref) ? body.kisi_kisi_ref : [],
    batch_range: body.batch_range && typeof body.batch_range === "object"
      ? {
          start: Math.max(1, Number(body.batch_range.start) || 1),
          end: Math.max(1, Number(body.batch_range.end) || 10)
        }
      : null
  };
}

/* ------------------------------------------------------------------ */
/* RESPONSE SCHEMA (@google/genai Type)                                */
/* ------------------------------------------------------------------ */

function getSchemaForStage(stage) {
  if (stage === "kisi_kisi") {
    return {
      type: Type.OBJECT,
      properties: {
        kisi_kisi: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              nomor_soal: { type: Type.INTEGER },
              tp_id: { type: Type.STRING },
              kode_tp: { type: Type.STRING },
              indikator_soal: { type: Type.STRING },
              level_kognitif: { type: Type.STRING },
              bentuk_soal: { type: Type.STRING },
              bobot_skor: { type: Type.NUMBER }
            },
            required: ["nomor_soal", "tp_id", "kode_tp", "indikator_soal", "level_kognitif", "bentuk_soal", "bobot_skor"]
          }
        },
        review_notes: { type: Type.ARRAY, items: { type: Type.STRING } }
      },
      required: ["kisi_kisi", "review_notes"]
    };
  }

  if (stage === "soal_kunci") {
    return {
      type: Type.OBJECT,
      properties: {
        soal: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              nomor_soal: { type: Type.INTEGER },
              tp_id: { type: Type.STRING },
              bentuk_soal: { type: Type.STRING },
              stimulus_opsional: { type: Type.STRING },
              pertanyaan: { type: Type.STRING },
              opsi_pilihan: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    teks: { type: Type.STRING }
                  },
                  required: ["label", "teks"]
                }
              },
              pernyataan_bs: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    pernyataan: { type: Type.STRING },
                    kunci: { type: Type.STRING }
                  },
                  required: ["pernyataan", "kunci"]
                }
              },
              kunci_jawaban: { type: Type.STRING },
              pedoman_penskoran: { type: Type.STRING },
              bobot_skor: { type: Type.NUMBER }
            },
            required: ["nomor_soal", "tp_id", "bentuk_soal", "pertanyaan", "kunci_jawaban", "pedoman_penskoran", "bobot_skor"]
          }
        },
        review_notes: { type: Type.ARRAY, items: { type: Type.STRING } }
      },
      required: ["soal", "review_notes"]
    };
  }

  return {
    type: Type.OBJECT,
    properties: {
      lkpd: {
        type: Type.OBJECT,
        properties: {
          judul: { type: Type.STRING },
          tujuan: { type: Type.STRING },
          alat_bahan: { type: Type.ARRAY, items: { type: Type.STRING } },
          petunjuk: { type: Type.ARRAY, items: { type: Type.STRING } },
          langkah_kerja: { type: Type.ARRAY, items: { type: Type.STRING } },
          pertanyaan_diskusi: { type: Type.ARRAY, items: { type: Type.STRING } }
        },
        required: ["judul", "tujuan", "alat_bahan", "petunjuk", "langkah_kerja", "pertanyaan_diskusi"]
      },
      rubrik_kktp: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            kriteria: { type: Type.STRING },
            tp_id: { type: Type.STRING },
            perlu_bimbingan: { type: Type.STRING },
            cukup: { type: Type.STRING },
            baik: { type: Type.STRING },
            sangat_baik: { type: Type.STRING }
          },
          required: ["kriteria", "tp_id", "perlu_bimbingan", "cukup", "baik", "sangat_baik"]
        }
      },
      review_notes: { type: Type.ARRAY, items: { type: Type.STRING } }
    },
    required: ["lkpd", "rubrik_kktp", "review_notes"]
  };
}

/* ------------------------------------------------------------------ */
/* PROMPT BUILDER                                                      */
/* ------------------------------------------------------------------ */

const BASE_SYSTEM_INSTRUCTION = [
  "Anda adalah pakar asesmen Kurikulum Merdeka Kemendikdasmen untuk aplikasi MejaGuru.",
  "Gunakan Bahasa Indonesia yang baku, jelas, ramah murid, dan sesuai tingkat perkembangan kelas.",
  "DILARANG mengarang nama sekolah, NIP, tanggal ujian, atau URL eksternal.",
  "Kembalikan HANYA JSON valid sesuai skema yang ditetapkan tanpa markdown."
].join(" ");

function buildUserPrompt(payload) {
  const { stage, context, tujuan_pembelajaran, komposisi_soal, kisi_kisi_ref, batch_range } = payload;

  if (stage === "kisi_kisi") {
    return JSON.stringify({
      tugas: "Susun Kisi-Kisi Asesmen lengkap dan proporsional terhadap seluruh TP yang diberikan.",
      aturan: [
        "Nomor soal berurutan mulai dari 1 tanpa melompat.",
        "Gunakan bentuk_soal hanya dari: PG, PGK_MCMA, PGK_BS, Isian, Essay.",
        "Jumlah dan bobot tiap bentuk_soal wajib persis mengikuti komposisi_soal.",
        "Gunakan tp_id dan kode_tp persis seperti yang diberikan."
      ],
      context,
      tujuan_pembelajaran,
      komposisi_soal
    });
  }

  if (stage === "soal_kunci") {
    const filteredKisi = batch_range
      ? kisi_kisi_ref.filter(
          (k) => Number(k.nomor_soal) >= batch_range.start && Number(k.nomor_soal) <= batch_range.end
        )
      : kisi_kisi_ref;

    return JSON.stringify({
      tugas: "Susun Naskah Soal, Kunci Jawaban, dan Pedoman Penskoran yang sinkron 100% dengan kisi_kisi_ref.",
      aturan: [
        "nomor_soal, tp_id, bentuk_soal, dan bobot_skor WAJIB identik dengan kisi_kisi_ref.",
        "Untuk PG dan PGK_MCMA: isi opsi_pilihan dengan label A, B, C, D.",
        "Untuk PGK_BS: isi pernyataan_bs dengan kunci 'Benar' atau 'Salah'.",
        "Untuk Isian dan Essay: opsi_pilihan dan pernyataan_bs boleh array kosong []."
      ],
      context,
      tujuan_pembelajaran,
      kisi_kisi_ref: filteredKisi
    });
  }

  return JSON.stringify({
    tugas: "Susun LKPD kontekstual dan Rubrik KKTP 4 level (Perlu Bimbingan, Cukup, Baik, Sangat Baik) untuk seluruh TP.",
    context,
    tujuan_pembelajaran
  });
}

/* ------------------------------------------------------------------ */
/* VALIDASI OUTPUT JSON                                                */
/* ------------------------------------------------------------------ */

function validateStageOutput(stage, data) {
  if (!data || typeof data !== "object") {
    return "Output bukan objek JSON.";
  }
  if (stage === "kisi_kisi") {
    if (!Array.isArray(data.kisi_kisi) || data.kisi_kisi.length === 0) {
      return "Array kisi_kisi kosong atau tidak ditemukan.";
    }
    for (const row of data.kisi_kisi) {
      if (!VALID_BENTUK_SOAL.has(row.bentuk_soal)) {
        return `bentuk_soal tidak valid pada nomor ${row.nomor_soal}: ${row.bentuk_soal}`;
      }
    }
    return null;
  }
  if (stage === "soal_kunci") {
    if (!Array.isArray(data.soal) || data.soal.length === 0) {
      return "Array soal kosong atau tidak ditemukan.";
    }
    for (const s of data.soal) {
      if (!VALID_BENTUK_SOAL.has(s.bentuk_soal)) {
        return `bentuk_soal tidak valid pada soal nomor ${s.nomor_soal}`;
      }
    }
    return null;
  }
  if (!data.lkpd || typeof data.lkpd !== "object") {
    return "Objek lkpd tidak ditemukan.";
  }
  if (!Array.isArray(data.rubrik_kktp) || data.rubrik_kktp.length === 0) {
    return "Array rubrik_kktp kosong atau tidak ditemukan.";
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* PEMANGGILAN @google/genai (TANPA PARAMETER SAMPLING DEPRECATED)     */
/* ------------------------------------------------------------------ */

async function callGeminiStructured({ ai, modelName, stage, promptText }) {
  const response = await ai.models.generateContent({
    model: modelName,
    contents: promptText,
    config: {
      systemInstruction: BASE_SYSTEM_INSTRUCTION,
      responseMimeType: "application/json",
      responseSchema: getSchemaForStage(stage)
    }
  });
  const text = typeof response?.text === "function" ? response.text() : String(response?.text || "");
  return JSON.parse(text);
}

/* ------------------------------------------------------------------ */
/* HANDLER UTAMA VERCEL                                                */
/* ------------------------------------------------------------------ */

export default async function handler(req, res) {
  const corsAllowed = applyCors(req, res);

  if (req.method === "OPTIONS") {
    return res.status(corsAllowed ? 204 : 403).end();
  }

  if (!corsAllowed) {
    return sendError(res, 403, "FORBIDDEN_ORIGIN", "Permintaan dari domain ini tidak diizinkan.");
  }

  if (req.method !== "POST") {
    return sendError(res, 405, "METHOD_NOT_ALLOWED", "Gunakan metode POST untuk menyusun asesmen.");
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return sendError(
      res,
      500,
      "MISSING_API_KEY",
      "Layanan asisten cerdas belum dikonfigurasi di server. Hubungi pengelola aplikasi."
    );
  }

  let parsedBody;
  try {
    const { body, byteSize } = parseRawBody(req);
    if (byteSize > MAX_PAYLOAD_BYTES) {
      return sendError(
        res,
        413,
        "PAYLOAD_TOO_LARGE",
        "Ukuran data yang dikirim melebihi batas 100 KB. Kurangi teks yang tidak perlu lalu coba lagi."
      );
    }
    parsedBody = body;
  } catch {
    return sendError(res, 400, "INVALID_JSON", "Data permintaan tidak dapat dibaca sebagai JSON yang valid.");
  }

  const validation = validateRequestPayload(parsedBody);
  if (!validation.ok) {
    return sendError(res, validation.status, validation.code, validation.msg);
  }

  const ai = new GoogleGenAI({ apiKey });
  const { primary, fallback } = resolveModelName(validation.qualityMode);
  const promptText = buildUserPrompt(validation);

  let usedModel = primary;
  let resultJson = null;

  try {
    try {
      resultJson = await callGeminiStructured({
        ai,
        modelName: primary,
        stage: validation.stage,
        promptText
      });
    } catch (firstErr) {
      if (isRetryableOverloadError(firstErr) && fallback !== primary) {
        usedModel = fallback;
        resultJson = await callGeminiStructured({
          ai,
          modelName: fallback,
          stage: validation.stage,
          promptText
        });
      } else {
        throw firstErr;
      }
    }

    // Validasi skema + maksimal 1x repair attempt
    let schemaErr = validateStageOutput(validation.stage, resultJson);
    if (schemaErr) {
      const repairPrompt = `Perbaiki JSON berikut agar sesuai skema karena error: "${schemaErr}".\n\nJSON sebelumnya:\n${JSON.stringify(resultJson)}`;
      resultJson = await callGeminiStructured({
        ai,
        modelName: usedModel,
        stage: validation.stage,
        promptText: repairPrompt
      });
      schemaErr = validateStageOutput(validation.stage, resultJson);
      if (schemaErr) {
        return sendError(
          res,
          502,
          "SCHEMA_VALIDATION_FAILED",
          "Hasil penyusunan belum memenuhi format yang rapi. Silakan coba ulangi atau pilih mode yang lebih ringkas."
        );
      }
    }

    return res.status(200).json({
      success: true,
      stage: validation.stage,
      data: resultJson,
      metadata: {
        quality_mode: validation.qualityMode,
        model_used: usedModel,
        batch_range: validation.batch_range,
        generated_at: new Date().toISOString()
      }
    });
  } catch {
    return sendError(
      res,
      502,
      "AI_SERVICE_ERROR",
      "Asisten cerdas sedang sibuk atau mengalami gangguan sementara. Silakan tunggu beberapa detik lalu coba kembali."
    );
  }
}
