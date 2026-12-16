import { GoogleGenAI, Type } from "@google/genai";

const DEFAULT_REVISE_MODEL = "gemini-3.8-flash";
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

  try {
    const {
      section_key,
      current_section_data,
      user_instruction,
      lesson_context_summary,
      ai_model
    } = req.body || {};

    if (!section_key || !SECTION_SCHEMAS[section_key]) {
      return res.status(400).json({
        success: false,
        error: `section_key tidak valid: "${section_key}".`
      });
    }

    if (!user_instruction || !user_instruction.trim()) {
      return res.status(400).json({
        success: false,
        error: "Instruksi revisi tidak boleh kosong."
      });
    }

    const requestedModel = (ai_model || "").trim();
    const selectedModel = ALLOWED_MODELS.has(requestedModel) ? requestedModel : DEFAULT_REVISE_MODEL;

    const prompt = `KONTEKS MODUL AJAR:
${lesson_context_summary || "-"}

BAGIAN YANG DIREVISI: ${section_key}

DATA SAAT INI (JSON):
${JSON.stringify(current_section_data, null, 2)}

INSTRUKSI REVISI DARI GURU:
"${user_instruction.trim()}"

Silakan hasilkan data revisi yang sudah disempurnakan sesuai skema JSON yang ditentukan.`;

    const ai = new GoogleGenAI({ apiKey });

    // Tanpa temperature, topP, atau topK sesuai spesifikasi Gemini 3.5+ / 3.8 / 4
    const response = await ai.models.generateContent({
      model: selectedModel,
      contents: prompt,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseSchema: SECTION_SCHEMAS[section_key]
      }
    });

    const rawText = response.text;
    if (!rawText) {
      throw new Error(`Respons kosong dari model ${selectedModel} saat merevisi section.`);
    }

    const parsed = JSON.parse(rawText);

    return res.status(200).json({
      success: true,
      model_used: selectedModel,
      section_key,
      revision_summary: parsed.revision_summary || "Perubahan berhasil disusun.",
      revised_data: parsed.data
    });

  } catch (error) {
    console.error("Error api/revise-section:", error);
    const statusCode = Number.isInteger(error?.status) ? error.status : 500;
    const message =
      statusCode === 429
        ? "Kuota permintaan Gemini API penuh (429). Silakan tunggu 15-30 detik lalu coba lagi."
        : error?.message || "Gagal memproses revisi section.";

    return res.status(statusCode).json({ success: false, error: message });
  }
}
