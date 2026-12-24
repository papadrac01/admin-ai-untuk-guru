import { GoogleGenAI, Type } from "@google/genai";

const PROMPT_VERSION = "pm-kemendikdasmen-2025-v1.1";
const DEFAULT_MODEL = "gemini-3.8-flash";
const FALLBACK_MODEL = "gemini-3.5-flash-lite";
const ALLOWED_MODELS = new Set([
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-4-hydrogen"
]);

const SYSTEM_INSTRUCTION = `Anda adalah Pakar Kurikulum Nasional dan Spesialis Pengembang Perangkat Ajar Kementerian Pendidikan Dasar dan Menengah (Kemendikdasmen) Edisi Revisi 2025 untuk Kurikulum Merdeka dengan pendekatan Pembelajaran Mendalam (Deep Learning).

Tugas Anda adalah menyusun draf Modul Ajar Pembelajaran Mendalam yang utuh, operasional, kontekstual, koheren antarbagian, dan siap ditinjau oleh guru (prinsip Teacher-in-Control).

ATURAN WAJIB:
1. 8 Dimensi Profil Lulusan (Kemendikdasmen 2025): Pilih dimensi yang paling relevan dari 8 dimensi resmi berikut (gunakan nama persis):
   - "Keimanan dan Ketakwaan terhadap Tuhan YME"
   - "Kewargaan"
   - "Penalaran Kritis"
   - "Kreativitas"
   - "Kolaborasi"
   - "Kemandirian"
   - "Kesehatan"
   - "Komunikasi"
   Sertakan deskripsi ketercapaian spesifik pada materi untuk setiap dimensi terpilih.
2. Desain Pembelajaran:
   - Capaian Pembelajaran (CP) harus selaras dengan fase/jenjang. Jika pengguna sudah mengisi CP/TP, pertahankan dan sempurnakan bahasanya tanpa mengubah substansi.
   - Tujuan Pembelajaran (TP) memuat kompetensi dan lingkup materi secara terukur.
   - 4 Kerangka Pembelajaran wajib lengkap: Praktik Pedagogis (model, pendekatan PM, metode), Kemitraan Pembelajaran, Lingkungan Pembelajaran, dan Pemanfaatan Digital (tuliskan nama aplikasi/media saja, DILARANG keras menyertakan URL/tautan eksternal).
3. Pengalaman Belajar (Langkah Pembelajaran per Pertemuan):
   - Susun sejumlah pertemuan persis sesuai permintaan pengguna.
   - Integrasikan 3 Pengalaman Belajar PM (Memahami, Mengaplikasi, Merefleksi), sintaks model pembelajaran secara eksplisit dan berurutan, serta tag 3 Prinsip Pembelajaran PM (Berkesadaran, Bermakna, Menggembirakan).
   - Akomodasi karakteristik murid dan kebutuhan diferensiasi secara konkret. Jangan pernah mencantumkan nama pribadi atau data sensitif murid.
4. Asesmen & Tindak Lanjut:
   - Asesmen Formatif mencakup Assessment as Learning dan Assessment for Learning.
   - Asesmen Sumatif mencakup Assessment of Learning beserta kriteria kelulusan TP.
   - Tabel KKTP memuat minimal 3 indikator kriteria penilaian yang selaras langsung dengan TP dengan rubrik 4 tingkat (Perlu Bimbingan, Cukup, Baik, Sangat Baik).
   - Rencana Remedial dan Pengayaan operasional sesuai materi.
5. Catatan Review Guru (review_notes):
   - Berikan 3-4 poin catatan singkat hal-hal yang perlu diverifikasi guru sebelum mencetak (misal: kesesuaian alokasi waktu dengan kondisi kelas, ketersediaan alat peraga/media digital, atau penyesuaian diferensiasi).`;

const GENERATE_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    review_notes: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: "3-4 catatan hal penting yang perlu ditinjau dan divalidasi guru."
    },
    identifikasi: {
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
    },
    desain_pembelajaran: {
      type: Type.OBJECT,
      properties: {
        capaian_pembelajaran: { type: Type.STRING },
        tujuan_pembelajaran: {
          type: Type.ARRAY,
          items: { type: Type.STRING }
        },
        pemahaman_bermakna: { type: Type.STRING },
        pertanyaan_pemantik: {
          type: Type.ARRAY,
          items: { type: Type.STRING }
        },
        praktik_pedagogis: { type: Type.STRING },
        kemitraan_pembelajaran: { type: Type.STRING },
        lingkungan_pembelajaran: { type: Type.STRING },
        pemanfaatan_digital: { type: Type.STRING }
      },
      required: [
        "capaian_pembelajaran",
        "tujuan_pembelajaran",
        "pemahaman_bermakna",
        "pertanyaan_pemantik",
        "praktik_pedagogis",
        "kemitraan_pembelajaran",
        "lingkungan_pembelajaran",
        "pemanfaatan_digital"
      ]
    },
    pengalaman_belajar: {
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
          "pertemuan_ke",
          "alokasi_waktu",
          "tujuan_pertemuan",
          "prinsip_awal",
          "kegiatan_awal",
          "prinsip_inti",
          "kegiatan_inti",
          "prinsip_penutup",
          "kegiatan_penutup"
        ]
      }
    },
    asesmen_dan_tindak_lanjut: {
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
  required: [
    "review_notes",
    "identifikasi",
    "desain_pembelajaran",
    "pengalaman_belajar",
    "asesmen_dan_tindak_lanjut"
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

function validateModulePayload(data, expectedMeetings) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return "Payload bukan objek JSON.";
  }
  if (
    !data.identifikasi ||
    !Array.isArray(data.identifikasi.dimensi_profil_lulusan) ||
    data.identifikasi.dimensi_profil_lulusan.length === 0
  ) {
    return "Bagian identifikasi atau dimensi_profil_lulusan kosong.";
  }
  if (
    !data.desain_pembelajaran ||
    !data.desain_pembelajaran.capaian_pembelajaran ||
    !Array.isArray(data.desain_pembelajaran.tujuan_pembelajaran) ||
    data.desain_pembelajaran.tujuan_pembelajaran.length === 0 ||
    !Array.isArray(data.desain_pembelajaran.pertanyaan_pemantik)
  ) {
    return "Bagian desain_pembelajaran tidak lengkap.";
  }
  if (!Array.isArray(data.pengalaman_belajar) || data.pengalaman_belajar.length === 0) {
    return "Array pengalaman_belajar kosong.";
  }
  if (data.pengalaman_belajar.length !== expectedMeetings) {
    return `Jumlah pertemuan (${data.pengalaman_belajar.length}) tidak sesuai permintaan (${expectedMeetings}).`;
  }
  if (
    !data.asesmen_dan_tindak_lanjut ||
    !Array.isArray(data.asesmen_dan_tindak_lanjut.tabel_kktp) ||
    data.asesmen_dan_tindak_lanjut.tabel_kktp.length === 0 ||
    typeof data.asesmen_dan_tindak_lanjut.remedial !== "string" ||
    typeof data.asesmen_dan_tindak_lanjut.pengayaan !== "string"
  ) {
    return "Bagian asesmen_dan_tindak_lanjut atau tabel_kktp tidak lengkap.";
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
    message: rawMsg || "Terjadi kesalahan pada server saat membuat draf modul ajar."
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

    const wizardInput = body?.wizard_input;
    const faseKelas = typeof wizardInput?.faseKelas === "string" ? wizardInput.faseKelas.trim() : "";
    const mataPelajaran = typeof wizardInput?.mataPelajaran === "string" ? wizardInput.mataPelajaran.trim() : "";
    const topikMateri = typeof wizardInput?.topikMateri === "string" ? wizardInput.topikMateri.trim() : "";

    if (!wizardInput || !faseKelas || !mataPelajaran || !topikMateri) {
      return res.status(400).json({
        success: false,
        error: "Input tidak lengkap: Jenjang/Fase/Kelas, Mata Pelajaran, dan Topik wajib diisi."
      });
    }

    const requestedModel = typeof wizardInput.aiModel === "string" ? wizardInput.aiModel.trim() : "";
    selectedModel = ALLOWED_MODELS.has(requestedModel) ? requestedModel : DEFAULT_MODEL;
    actualModelUsed = selectedModel;

    const totalPertemuan = Math.min(Math.max(parseInt(wizardInput.jumlahPertemuan, 10) || 2, 1), 6);
    const jpText = typeof wizardInput.jpPerPertemuan === "string" && wizardInput.jpPerPertemuan.trim()
      ? wizardInput.jpPerPertemuan.trim()
      : "3 JP (3 x 35 menit)";
    const modelText = typeof wizardInput.modelPembelajaran === "string" && wizardInput.modelPembelajaran.trim()
      ? wizardInput.modelPembelajaran.trim()
      : "Discovery Learning";
    const dimensiPref = Array.isArray(wizardInput.dimensiDipilih) && wizardInput.dimensiDipilih.length > 0
      ? `Prioritaskan dimensi berikut: ${wizardInput.dimensiDipilih.join(", ")}.`
      : "Pilih 3-5 dimensi yang paling relevan dengan topik.";

    const userPrompt = `Susun draf Modul Ajar Pembelajaran Mendalam dengan parameter berikut:
- Jenjang / Fase / Kelas: ${faseKelas}
- Mata Pelajaran: ${mataPelajaran}
- Topik / Materi Pokok: ${topikMateri}
- Jumlah Pertemuan: ${totalPertemuan} Pertemuan (Alokasi per pertemuan: ${jpText})
- Model Pembelajaran Utama: ${modelText}
- Capaian Pembelajaran (Input Guru): ${wizardInput.cpInput || "(Silakan rumuskan sesuai CP Kurikulum Merdeka terbaru)"}
- Tujuan Pembelajaran (Input Guru): ${wizardInput.tpInput || "(Silakan rumuskan TP operasional yang memuat kompetensi & lingkup materi)"}
- Pemahaman Bermakna (Input Guru): ${wizardInput.pemahamanBermaknaInput || "(Silakan rumuskan pemahaman bermakna)"}
- Asesmen Awal / Kesiapan Murid: ${wizardInput.asesmenAwalInput || "(Buatkan pemetaan asesmen awal diagnostik yang relevan)"}
- Catatan Karakteristik & Diferensiasi Kelas: ${wizardInput.catatanDiferensiasi || "Kelas heterogen dengan beragam gaya belajar visual, auditori, dan kinestetik."}
- Preferensi Dimensi Profil Lulusan: ${dimensiPref}

Pastikan array "pengalaman_belajar" memuat TEPAT ${totalPertemuan} objek pertemuan secara berurutan.`;

    const ai = new GoogleGenAI({ apiKey });

    // Tanpa temperature, topP, atau topK sesuai spesifikasi Gemini 3.5+ / 3.8 / 4
    const initialCall = await generateWithFallback(ai, selectedModel, {
      contents: userPrompt,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseSchema: GENERATE_RESPONSE_SCHEMA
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
      validationError = validateModulePayload(parsedData, totalPertemuan);
    } catch (parseErr) {
      validationError = `Format JSON tidak valid: ${parseErr.message}`;
    }

    // Maksimal 1x Repair Attempt otomatis jika validasi struktur gagal
    if (validationError) {
      console.warn("Memulai 1x repair attempt karena:", validationError);
      const repairPrompt = `Output JSON sebelumnya gagal melewati pemeriksaan struktur dengan alasan: "${validationError}".
Perbaiki JSON berikut agar 100% valid, lengkap, dan memiliki tepat ${totalPertemuan} item pada "pengalaman_belajar":\n\n${rawText}`;

      const repairCall = await generateWithFallback(ai, actualModelUsed, {
        contents: repairPrompt,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          responseMimeType: "application/json",
          responseSchema: GENERATE_RESPONSE_SCHEMA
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

      const secondValidation = validateModulePayload(parsedData, totalPertemuan);
      if (secondValidation) {
        throw new Error(`Struktur modul gagal divalidasi setelah perbaikan otomatis: ${secondValidation}`);
      }
    }

    const { review_notes, ...moduleSections } = parsedData;
    if (Array.isArray(moduleSections.pengalaman_belajar)) {
      moduleSections.pengalaman_belajar = [...moduleSections.pengalaman_belajar].sort(
        (a, b) => (Number(a?.pertemuan_ke) || 0) - (Number(b?.pertemuan_ke) || 0)
      );
    }

    return res.status(200).json({
      success: true,
      metadata: {
        model_used: actualModelUsed,
        generated_at: new Date().toISOString(),
        prompt_version: PROMPT_VERSION,
        review_notes: Array.isArray(review_notes) ? review_notes : []
      },
      data: moduleSections
    });
  } catch (error) {
    console.error("Error api/generate:", error);
    const { statusCode, message } = getErrorInfo(error, actualModelUsed);
    return res.status(statusCode).json({ success: false, error: message });
  }
}
