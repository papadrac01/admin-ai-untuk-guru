import { Type } from "@google/genai";
import {
  applySecurityHeaders,
  parseAndValidateBody,
  cleanJsonText,
  generateStructuredJSON,
  formatPublicError
} from "./_lib/gemini.js";

const PROMPT_VERSION = "pm-kemendikdasmen-2025-v1.2";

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
   - Berikan 3-4 poin catatan singkat hal-hal yang perlu diverifikasi guru sebelum mencetak.`;

const GENERATE_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    review_notes: {
      type: Type.ARRAY,
      items: { type: Type.STRING }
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
        tujuan_pembelajaran: { type: Type.ARRAY, items: { type: Type.STRING } },
        pemahaman_bermakna: { type: Type.STRING },
        pertanyaan_pemantik: { type: Type.ARRAY, items: { type: Type.STRING } },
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
  if (!Array.isArray(data.pengalaman_belajar) || data.pengalaman_belajar.length !== expectedMeetings) {
    return `Jumlah pertemuan tidak sesuai permintaan (${expectedMeetings}).`;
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

    const modeInput = wizardInput.aiMode || wizardInput.aiModel || "balanced";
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

    const initialCall = await generateStructuredJSON({
      apiKey,
      modeInput,
      contents: userPrompt,
      systemInstruction: SYSTEM_INSTRUCTION,
      responseSchema: GENERATE_RESPONSE_SCHEMA
    });

    let actualModelUsed = initialCall.modelUsed;
    let modeUsed = initialCall.modeUsed;
    let rawText = initialCall.response?.text || "";
    if (!rawText.trim()) {
      throw new Error("Respons kosong dari layanan AI.");
    }

    let parsedData = null;
    let validationError = null;
    try {
      parsedData = JSON.parse(cleanJsonText(rawText));
      validationError = validateModulePayload(parsedData, totalPertemuan);
    } catch {
      validationError = "Format JSON tidak valid.";
    }

    if (validationError) {
      const repairPrompt = `Output JSON sebelumnya gagal melewati pemeriksaan struktur dengan alasan: "${validationError}".
Perbaiki JSON berikut agar 100% valid, lengkap, dan memiliki tepat ${totalPertemuan} item pada "pengalaman_belajar":\n\n${rawText}`;

      const repairCall = await generateStructuredJSON({
        apiKey,
        modeInput: actualModelUsed,
        contents: repairPrompt,
        systemInstruction: SYSTEM_INSTRUCTION,
        responseSchema: GENERATE_RESPONSE_SCHEMA,
        maxRetries: 0
      });
      actualModelUsed = repairCall.modelUsed;
      const repairedText = repairCall.response?.text || "";
      parsedData = JSON.parse(cleanJsonText(repairedText));
      const secondValidation = validateModulePayload(parsedData, totalPertemuan);
      if (secondValidation) {
        return res.status(502).json({
          success: false,
          error: `Struktur modul gagal divalidasi: ${secondValidation}`
        });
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
        mode_used: modeUsed,
        model_used: actualModelUsed,
        generated_at: new Date().toISOString(),
        prompt_version: PROMPT_VERSION,
        review_notes: Array.isArray(review_notes) ? review_notes : []
      },
      data: moduleSections
    });
  } catch (error) {
    console.error("[api/generate] Error:", error?.message || "Unknown error");
    const { statusCode, message } = formatPublicError(
      error,
      "Terjadi kesalahan pada server saat membuat draf modul ajar."
    );
    return res.status(statusCode).json({ success: false, error: message });
  }
}
