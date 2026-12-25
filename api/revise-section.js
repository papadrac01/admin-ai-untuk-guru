import { Type } from "@google/genai";
import {
  applySecurityHeaders,
  parseAndValidateBody,
  cleanJsonText,
  generateStructuredJSON,
  formatPublicError
} from "./_lib/gemini.js";

const SECTION_SCHEMAS = {
  identitas: {
    type: Type.OBJECT,
    properties: {
      revision_summary: { type: Type.STRING },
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
      revision_summary: { type: Type.STRING },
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
      revision_summary: { type: Type.STRING },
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
      revision_summary: { type: Type.STRING },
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
      revision_summary: { type: Type.STRING },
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
      revision_summary: { type: Type.STRING },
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
3. Tetap patuhi standar Pembelajaran Mendalam Kemendikdasmen 2025 (3 Pengalaman Belajar, 3 Prinsip, 8 Dimensi Profil Lulusan, tanpa URL eksternal, tanpa nama pribadi murid).
4. Tuliskan "revision_summary" dalam 1-2 kalimat bahasa Indonesia yang menjelaskan perubahan secara spesifik.`;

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
  return null;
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
      error: "Konfigurasi server belum lengkap: GEMINI_API_KEY tidak ditemukan."
    });
  }

  try {
    const { body, error: bodyError, status: bodyStatus } = parseAndValidateBody(req);
    if (bodyError) {
      return res.status(bodyStatus).json({ success: false, error: bodyError });
    }

    const sectionKey = typeof body?.section_key === "string" ? body.section_key.trim() : "";
    if (!sectionKey || !Object.prototype.hasOwnProperty.call(SECTION_SCHEMAS, sectionKey)) {
      return res.status(400).json({ success: false, error: `section_key tidak valid: "${sectionKey}".` });
    }

    if (
      body?.current_section_data === undefined ||
      body?.current_section_data === null ||
      typeof body?.current_section_data !== "object"
    ) {
      return res.status(400).json({
        success: false,
        error: "current_section_data wajib dikirim dalam bentuk objek atau array JSON."
      });
    }

    const instructionText = typeof body?.user_instruction === "string" ? body.user_instruction.trim() : "";
    if (!instructionText) {
      return res.status(400).json({ success: false, error: "Instruksi revisi tidak boleh kosong." });
    }

    const contextSummary =
      typeof body?.lesson_context_summary === "string" && body.lesson_context_summary.trim()
        ? body.lesson_context_summary.trim()
        : "-";

    const modeInput = body?.ai_mode || body?.ai_model || "balanced";

    const prompt = `KONTEKS MODUL AJAR:
${contextSummary}

BAGIAN YANG DIREVISI: ${sectionKey}

DATA SAAT INI (JSON):
${JSON.stringify(body.current_section_data, null, 2)}

INSTRUKSI REVISI DARI GURU:
"${instructionText}"

Silakan hasilkan data revisi yang sudah disempurnakan sesuai skema JSON yang ditentukan.`;

    const callResult = await generateStructuredJSON({
      apiKey,
      modeInput,
      contents: prompt,
      systemInstruction: SYSTEM_INSTRUCTION,
      responseSchema: SECTION_SCHEMAS[sectionKey]
    });

    const rawText = callResult.response?.text || "";
    if (!rawText.trim()) {
      throw new Error("Respons kosong dari layanan AI saat merevisi section.");
    }

    const parsed = JSON.parse(cleanJsonText(rawText));
    const validationError = validateSectionPayload(sectionKey, parsed?.data);
    if (validationError) {
      return res.status(502).json({ success: false, error: validationError });
    }

    const revisedData =
      sectionKey === "pengalaman_belajar"
        ? [...parsed.data].sort((a, b) => (Number(a?.pertemuan_ke) || 0) - (Number(b?.pertemuan_ke) || 0))
        : parsed.data;

    return res.status(200).json({
      success: true,
      mode_used: callResult.modeUsed,
      model_used: callResult.modelUsed,
      section_key: sectionKey,
      revision_summary:
        typeof parsed.revision_summary === "string" && parsed.revision_summary.trim()
          ? parsed.revision_summary.trim()
          : "Perubahan berhasil disusun.",
      revised_data: revisedData
    });
  } catch (error) {
    console.error("[api/revise-section] Error:", error?.message || "Unknown error");
    const { statusCode, message } = formatPublicError(error, "Gagal memproses revisi section.");
    return res.status(statusCode).json({ success: false, error: message });
  }
}
