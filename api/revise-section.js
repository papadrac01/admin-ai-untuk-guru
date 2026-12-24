import { GoogleGenAI, Type } from "@google/genai";

const DEFAULT_REVISE_MODEL = "gemini-3.8-flash";
const FALLBACK_MODEL = "gemini-3.5-flash-lite";
const ALLOWED_MODELS = new Set([
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-4-hydrogen"
]);

const SECTION_SCHEMAS = {
  identitas: {
    type: Type.OBJECT,
    properties: {
      revision_summary: { type: Type.STRING, description: "Ringkasan singkat perubahan yang dilakukan." },
      data: {
        type: Type.OBJECT,
        properties: {
          satuan_pendidikan: { type: Type.STRING },
          mata_pelajaran: { type: Type.STRING },
          fase_kelas: { type: Type.STRING },
          topik_materi: { type: Type.STRING },
          alokasi_waktu: { type: Type.STRING },
          tahun_ajaran: { type: Type.STRING },
          nama_penyusun: { type: Type.STRING },
          nip_penyusun: { type: Type.STRING },
          nama_kepsek: { type: Type.STRING },
          nip_kepsek: { type: Type.STRING },
          tempat_tanggal: { type: Type.STRING }
        },
        required: [
          "satuan_pendidikan", "mata_pelajaran", "fase_kelas", "topik_materi",
          "alokasi_waktu", "tahun_ajaran", "nama_penyusun", "nip_penyusun",
          "nama_kepsek", "nip_kepsek", "tempat_tanggal"
        ]
      }
    },
    required: ["revision_summary", "data"]
  },

  identifikasi: {
    type: Type.OBJECT,
    properties: {
      revision_summary: { type: Type.STRING, description: "Ringkasan singkat perubahan yang dilakukan." },
      data: {
        type: Type.OBJECT,
        properties: {
          asesmen_awal: { type: Type.STRING },
          dimensi_profil_lulusan: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                dimensi: {
                  type: Type.STRING,
                  enum: [
                    "Keimanan dan Ketakwaan terhadap Tuhan YME",
                    "Kewargaan",
                    "Penalaran Kritis",
                    "Kreativitas",
                    "Kolaborasi",
                    "Kemandirian",
                    "Kesehatan",
                    "Komunikasi"
                  ]
                },
                deskripsi_ketercapaian: { type: Type.STRING }
              },
              required: ["dimensi", "deskripsi_ketercapaian"]
            }
          }
        },
        required: ["asesmen_awal", "dimensi_profil_lulusan"]
      }
    },
    required: ["revision_summary", "data"]
  },

  desain_pembelajaran: {
    type: Type.OBJECT,
    properties: {
      revision_summary: { type: Type.STRING, description: "Ringkasan singkat perubahan yang dilakukan." },
      data: {
        type: Type.OBJECT,
        properties: {
          capaian_pembelajaran: { type: Type.STRING },
          tujuan_pembelajaran: { type: Type.ARRAY, items: { type: Type.STRING } },
          pemahaman_bermakna: { type: Type.STRING },
          pertanyaan_pemantik: { type: Type.ARRAY, items: { type: Type.STRING } },
          praktik_pedagogis: { type: Type.STRING },
          kemitraan_pembelajaran: { type: Type.STRING },
          lingkungan_pembelajaran: { type: Type.STRING },
          pemanfaatan_digital: { type: Type.STRING }
        },
        required: [
          "capaian_pembelajaran", "tujuan_pembelajaran", "pemahaman_bermakna",
          "pertanyaan_pemantik", "praktik_pedagogis", "kemitraan_pembelajaran",
          "lingkungan_pembelajaran", "pemanfaatan_digital"
        ]
      }
    },
    required: ["revision_summary", "data"]
  },

  pengalaman_belajar: {
    type: Type.OBJECT,
    properties: {
      revision_summary: { type: Type.STRING, description: "Ringkasan singkat perubahan yang dilakukan." },
      data: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            pertemuan_ke: { type: Type.INTEGER },
            alokasi_waktu: { type: Type.STRING },
            tujuan_pertemuan: { type: Type.STRING },
            prinsip_awal: {
              type: Type.ARRAY,
              items: { type: Type.STRING, enum: ["Berkesadaran", "Bermakna", "Menggembirakan"] }
            },
            kegiatan_awal: { type: Type.STRING },
            prinsip_inti: {
              type: Type.ARRAY,
              items: { type: Type.STRING, enum: ["Berkesadaran", "Bermakna", "Menggembirakan"] }
            },
            kegiatan_inti: { type: Type.STRING },
            prinsip_penutup: {
              type: Type.ARRAY,
              items: { type: Type.STRING, enum: ["Berkesadaran", "Bermakna", "Menggembirakan"] }
            },
            kegiatan_penutup: { type: Type.STRING }
          },
          required: [
            "pertemuan_ke", "alokasi_waktu", "tujuan_pertemuan",
            "prinsip_awal", "kegiatan_awal", "prinsip_inti",
            "kegiatan_inti", "prinsip_penutup", "kegiatan_penutup"
          ]
        }
      }
    },
    required: ["revision_summary", "data"]
  },

  asesmen_dan_tindak_lanjut: {
    type: Type.OBJECT,
    properties: {
      revision_summary: { type: Type.STRING, description: "Ringkasan singkat perubahan yang dilakukan." },
      data: {
        type: Type.OBJECT,
        properties: {
          asesmen_formatif: { type: Type.STRING },
          asesmen_sumatif: { type: Type.STRING },
          tabel_kktp: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                kriteria: { type: Type.STRING },
                perlu_bimbingan: { type: Type.STRING },
                cukup: { type: Type.STRING },
                baik: { type: Type.STRING },
                sangat_baik: { type: Type.STRING }
              },
              required: ["kriteria", "perlu_bimbingan", "cukup", "baik", "sangat_baik"]
            }
          },
          remedial: { type: Type.STRING },
          pengayaan: { type: Type.STRING }
        },
        required: ["asesmen_formatif", "asesmen_sumatif", "tabel_kktp", "remedial", "pengayaan"]
      }
    },
    required: ["revision_summary", "data"]
  },

  tindak_lanjut: {
    type: Type.OBJECT,
    properties: {
      revision_summary: { type: Type.STRING, description: "Ringkasan singkat perubahan yang dilakukan." },
      data: {
        type: Type.OBJECT,
        properties: {
          remedial: { type: Type.STRING },
          pengayaan: { type: Type.STRING }
        },
        required: ["remedial", "pengayaan"]
      }
    },
    required: ["revision_summary", "data"]
  }
};

const SYSTEM_INSTRUCTION = `Anda adalah Asisten Editor Perangkat Ajar Kurikulum Merdeka & Pembelajaran Mendalam (Kemendikdasmen 2025).
Tugas Anda adalah merevisi HANYA bagian (section) dokumen yang diberikan sesuai instruksi guru.

ATURAN REVISI TERARAH:
1. Pertahankan elemen yang sudah baik dari data saat ini; ubah dan tingkatkan hanya bagian yang diminta guru.
2. Jaga konsistensi penuh dengan ringkasan konteks modul (mata pelajaran, fase/kelas, topik, alokasi waktu).
3. Tetap patuhi standar Pembelajaran Mendalam Kemendikdasmen 2025 (3 Pengalaman Belajar: Memahami-Mengaplikasi-Merefleksi, 3 Prinsip: Berkesadaran-Bermakna-Menggembirakan, 8 Dimensi Profil Lulusan, tanpa menyisipkan URL eksternal, dan tanpa nama pribadi murid).
4. Tuliskan "revision_summary" dalam 1-2 kalimat bahasa Indonesia yang menjelaskan secara spesifik apa saja yang diperbarui.`;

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

function validateSectionPayload(sectionKey, data) {
  if (sectionKey === "pengalaman_belajar") {
    if (!Array.isArray(data) || data.length === 0) {
      return "Data hasil revisi pengalaman_belajar harus berupa array tidak kosong.";
    }
    const invalidItem = data.some((item) => !item || typeof item !== "object" || Array.isArray(item));
    return invalidItem ? "Item dalam pengalaman_belajar tidak valid." : null;
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return `Data hasil revisi untuk section "${sectionKey}" bukan objek JSON valid.`;
  }

  if (sectionKey === "identitas") {
    const requiredFields = [
      "satuan_pendidikan", "mata_pelajaran", "fase_kelas", "topik_materi",
      "alokasi_waktu", "tahun_ajaran", "nama_penyusun", "nip_penyusun",
      "nama_kepsek", "nip_kepsek", "tempat_tanggal"
    ];
    const missing = requiredFields.find((key) => typeof data[key] !== "string");
    return missing ? `Field identitas "${missing}" hilang atau bukan teks.` : null;
  }

  if (sectionKey === "identifikasi") {
    if (typeof data.asesmen_awal !== "string" || !Array.isArray(data.dimensi_profil_lulusan)) {
      return "Bagian identifikasi hasil revisi tidak lengkap.";
    }
    return null;
  }

  if (sectionKey === "desain_pembelajaran") {
    if (
      typeof data.capaian_pembelajaran !== "string" ||
      !Array.isArray(data.tujuan_pembelajaran) ||
      !Array.isArray(data.pertanyaan_pemantik)
    ) {
      return "Bagian desain_pembelajaran hasil revisi tidak lengkap.";
    }
    return null;
  }

  if (sectionKey === "asesmen_dan_tindak_lanjut") {
    if (
      typeof data.asesmen_formatif !== "string" ||
      typeof data.asesmen_sumatif !== "string" ||
      !Array.isArray(data.tabel_kktp) ||
      typeof data.remedial !== "string" ||
      typeof data.pengayaan !== "string"
    ) {
      return "Bagian asesmen_dan_tindak_lanjut hasil revisi tidak lengkap.";
    }
    return null;
  }

  if (sectionKey === "tindak_lanjut") {
    if (typeof data.remedial !== "string" || typeof data.pengayaan !== "string") {
      return "Bagian tindak_lanjut hasil revisi tidak lengkap.";
    }
    return null;
  }

  return null;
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
      message: "Kuota permintaan Gemini API penuh (429). Silakan tunggu 15-30 detik lalu coba lagi."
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
    message: rawMsg || "Gagal memproses revisi section."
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
      error: "Konfigurasi server belum lengkap: GEMINI_API_KEY tidak ditemukan."
    });
  }

  let selectedModel = DEFAULT_REVISE_MODEL;
  let actualModelUsed = DEFAULT_REVISE_MODEL;

  try {
    const { body, error: bodyError } = parseRequestBody(req);
    if (bodyError) {
      return res.status(400).json({ success: false, error: bodyError });
    }

    const {
      section_key,
      current_section_data,
      user_instruction,
      lesson_context_summary,
      ai_model
    } = body || {};

    const sectionKey = typeof section_key === "string" ? section_key.trim() : "";
    if (!sectionKey || !Object.prototype.hasOwnProperty.call(SECTION_SCHEMAS, sectionKey)) {
      return res.status(400).json({
        success: false,
        error: `section_key tidak valid: "${sectionKey}".`
      });
    }

    if (
      current_section_data === undefined ||
      current_section_data === null ||
      typeof current_section_data !== "object"
    ) {
      return res.status(400).json({
        success: false,
        error: "current_section_data wajib dikirim dalam bentuk objek atau array JSON."
      });
    }

    const instructionText = typeof user_instruction === "string" ? user_instruction.trim() : "";
    if (!instructionText) {
      return res.status(400).json({
        success: false,
        error: "Instruksi revisi tidak boleh kosong."
      });
    }

    const contextSummary =
      typeof lesson_context_summary === "string" && lesson_context_summary.trim()
        ? lesson_context_summary.trim()
        : "-";

    const requestedModel = typeof ai_model === "string" ? ai_model.trim() : "";
    selectedModel = ALLOWED_MODELS.has(requestedModel) ? requestedModel : DEFAULT_REVISE_MODEL;
    actualModelUsed = selectedModel;

    const prompt = `KONTEKS MODUL AJAR:
${contextSummary}

BAGIAN YANG DIREVISI: ${sectionKey}

DATA SAAT INI (JSON):
${JSON.stringify(current_section_data, null, 2)}

INSTRUKSI REVISI DARI GURU:
"${instructionText}"

Silakan hasilkan data revisi yang sudah disempurnakan sesuai skema JSON yang ditentukan.`;

    const ai = new GoogleGenAI({ apiKey });

    // Tanpa temperature, topP, atau topK sesuai spesifikasi Gemini 3.5+ / 3.8 / 4
    const callResult = await generateWithFallback(ai, selectedModel, {
      contents: prompt,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseSchema: SECTION_SCHEMAS[sectionKey]
      }
    });

    const response = callResult.response;
    actualModelUsed = callResult.modelUsed;

    const rawText = response.text;
    if (!rawText || !rawText.trim()) {
      throw new Error(`Respons kosong dari model ${actualModelUsed} saat merevisi section.`);
    }

    let parsed = null;
    try {
      parsed = JSON.parse(cleanJsonText(rawText));
    } catch (parseErr) {
      throw new Error(`Format JSON hasil revisi tidak valid: ${parseErr.message}`);
    }

    const validationError = validateSectionPayload(sectionKey, parsed?.data);
    if (validationError) {
      throw new Error(validationError);
    }

    const revisedData =
      sectionKey === "pengalaman_belajar"
        ? [...parsed.data].sort((a, b) => (Number(a?.pertemuan_ke) || 0) - (Number(b?.pertemuan_ke) || 0))
        : parsed.data;

    const revisionSummary =
      typeof parsed.revision_summary === "string" && parsed.revision_summary.trim()
        ? parsed.revision_summary.trim()
        : "Perubahan berhasil disusun.";

    return res.status(200).json({
      success: true,
      model_used: actualModelUsed,
      section_key: sectionKey,
      revision_summary: revisionSummary,
      revised_data: revisedData
    });
  } catch (error) {
    console.error("Error api/revise-section:", error);
    const { statusCode, message } = getErrorInfo(error, actualModelUsed);
    return res.status(statusCode).json({ success: false, error: message });
  }
}
