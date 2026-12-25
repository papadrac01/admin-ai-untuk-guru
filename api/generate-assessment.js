import { GoogleGenAI, Type } from "@google/genai";

const PRIMARY_MODEL = "gemini-3.8-flash";
const FALLBACK_MODEL = "gemini-3.5-flash-lite";

function getStatusCode(err) {
  if (!err) return 0;
  if (typeof err.status === "number") return err.status;
  if (typeof err.statusCode === "number") return err.statusCode;
  if (typeof err.code === "number") return err.code;
  const msg = String(err.message || "");
  if (msg.includes("503") || msg.toLowerCase().includes("unavailable") || msg.toLowerCase().includes("overloaded")) {
    return 503;
  }
  if (msg.includes("429") || msg.toLowerCase().includes("resource_exhausted") || msg.toLowerCase().includes("rate limit")) {
    return 429;
  }
  return 0;
}

const ASSESSMENT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    asesmen_diagnostik: {
      type: Type.OBJECT,
      properties: {
        tujuan: { type: Type.STRING },
        pertanyaan_pemantik_atau_tes_awal: {
          type: Type.ARRAY,
          items: { type: Type.STRING }
        },
        tindak_lanjut: { type: Type.STRING }
      },
      required: ["tujuan", "pertanyaan_pemantik_atau_tes_awal", "tindak_lanjut"]
    },
    lkpd_formatif: {
      type: Type.OBJECT,
      properties: {
        judul_lkpd: { type: Type.STRING },
        tujuan_kegiatan: { type: Type.STRING },
        petunjuk_umum: { type: Type.STRING },
        langkah_kerja: {
          type: Type.ARRAY,
          items: { type: Type.STRING }
        },
        pertanyaan_diskusi: {
          type: Type.ARRAY,
          items: { type: Type.STRING }
        }
      },
      required: ["judul_lkpd", "tujuan_kegiatan", "petunjuk_umum", "langkah_kerja", "pertanyaan_diskusi"]
    },
    asesmen_sumatif: {
      type: Type.OBJECT,
      properties: {
        petunjuk_pengerjaan: { type: Type.STRING },
        daftar_soal: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              nomor: { type: Type.INTEGER },
              bentuk_soal: { type: Type.STRING },
              pertanyaan: { type: Type.STRING },
              opsi_pilihan: {
                type: Type.ARRAY,
                items: { type: Type.STRING }
              },
              kunci_jawaban: { type: Type.STRING },
              pedoman_penskoran: { type: Type.STRING }
            },
            required: ["nomor", "bentuk_soal", "pertanyaan", "kunci_jawaban", "pedoman_penskoran"]
          }
        },
        catatan_penilaian: { type: Type.STRING }
      },
      required: ["petunjuk_pengerjaan", "daftar_soal", "catatan_penilaian"]
    },
    rubrik_kktp: {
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
    }
  },
  required: ["asesmen_diagnostik", "lkpd_formatif", "asesmen_sumatif", "rubrik_kktp"]
};

function buildPrompt({
  mata_pelajaran,
  fase_kelas,
  topik,
  capaian_pembelajaran,
  tujuan_pembelajaran,
  ringkasan_pertemuan,
  pilihan_instrumen,
  jumlah_soal
}) {
  const selected = new Set(Array.isArray(pilihan_instrumen) ? pilihan_instrumen : []);
  const wantDiag = selected.has("diagnostik");
  const wantLkpd = selected.has("formatif_lkpd");
  const wantSumatif = selected.has("sumatif_soal");
  const wantKktp = selected.has("rubrik_kktp");
  const targetSoal = Math.min(Math.max(parseInt(jumlah_soal, 10) || 5, 3), 15);

  return `Anda adalah pakar evaluasi dan asesmen Kurikulum Merdeka & Pembelajaran Mendalam (Kemendikdasmen 2025) di Indonesia.
Susun instrumen asesmen yang siap pakai, akurat, dan sesuai tingkat perkembangan peserta didik.

KONTEKS MODUL AJAR:
- Mata Pelajaran: ${mata_pelajaran}
- Jenjang / Fase / Kelas: ${fase_kelas}
- Topik / Materi Pokok: ${topik}
- Capaian Pembelajaran (CP): ${capaian_pembelajaran || "(rumuskan selaras dengan topik dan fase)"}
- Tujuan Pembelajaran (TP): ${Array.isArray(tujuan_pembelajaran) ? tujuan_pembelajaran.join("; ") : (tujuan_pembelajaran || "(selaraskan dengan topik)")}
- Ringkasan Pertemuan: ${ringkasan_pertemuan || "(sesuai urutan pembelajaran kontekstual)"}

INSTRUMEN YANG DIMINTA GURU:
1. Asesmen Diagnostik (diagnostik): ${wantDiag ? "YA — buat 3–5 pertanyaan pemantik/tes awal singkat beserta tujuan dan tindak lanjut diferensiasi." : "TIDAK — isi array kosong dan string ringkas '-'."}
2. LKPD Formatif (formatif_lkpd): ${wantLkpd ? "YA — buat judul LKPD menarik, tujuan kegiatan, petunjuk umum, 4–6 langkah kerja aktif (kelompok/individu), dan 3–4 pertanyaan diskusi reflektif." : "TIDAK — isi array kosong dan string ringkas '-'."}
3. Asesmen Sumatif + Kunci (sumatif_soal): ${wantSumatif ? `YA — buat TEPAT ${targetSoal} soal bervariasi (gabungan Pilihan Ganda, Isian Singkat, dan Uraian singkat sesuai Fase/Kelas). Untuk Pilihan Ganda sertakan 4 opsi di opsi_pilihan (A, B, C, D). Untuk Isian/Uraian kosongkan opsi_pilihan. Wajib sertakan kunci_jawaban dan pedoman_penskoran yang jelas.` : "TIDAK — isi daftar_soal dengan array kosong [] dan string ringkas '-'."}
4. Rubrik KKTP 4 Tingkat (rubrik_kktp): ${wantKktp ? "YA — buat 3–4 kriteria/indikator ketercapaian TP dengan deskriptor terukur pada 4 tingkat: Perlu Bimbingan, Cukup, Baik, dan Sangat Baik." : "TIDAK — isi array kosong []."}

ATURAN KETAT:
- Gunakan Bahasa Indonesia yang baku, ramah guru, dan operasional.
- Jangan menuliskan tautan/URL fiktif.
- Sesuaikan kompleksitas soal dan bahasa dengan jenjang/fase: ${fase_kelas}.
- Kembalikan HANYA JSON valid sesuai responseSchema.`;
}

async function callGemini(ai, model, prompt) {
  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: ASSESSMENT_SCHEMA
    }
  });

  const text = typeof response.text === "string" ? response.text.trim() : "";
  if (!text) {
    throw new Error(`Respons kosong dari model ${model}.`);
  }
  return JSON.parse(text);
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ success: false, error: "Method not allowed. Gunakan POST." });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({
      success: false,
      error: "GEMINI_API_KEY belum dikonfigurasi pada environment variables Vercel."
    });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const {
      mata_pelajaran = "",
      fase_kelas = "",
      topik = "",
      capaian_pembelajaran = "",
      tujuan_pembelajaran = [],
      ringkasan_pertemuan = "",
      pilihan_instrumen = [],
      jumlah_soal = 5
    } = body;

    if (!String(mata_pelajaran).trim() || !String(topik).trim()) {
      return res.status(400).json({
        success: false,
        error: "mata_pelajaran dan topik wajib diisi untuk membuat instrumen asesmen."
      });
    }

    if (!Array.isArray(pilihan_instrumen) || pilihan_instrumen.length === 0) {
      return res.status(400).json({
        success: false,
        error: "Pilih minimal satu instrumen asesmen."
      });
    }

    const ai = new GoogleGenAI({ apiKey });
    const prompt = buildPrompt({
      mata_pelajaran: String(mata_pelajaran).trim(),
      fase_kelas: String(fase_kelas).trim() || "Umum",
      topik: String(topik).trim(),
      capaian_pembelajaran: String(capaian_pembelajaran || "").trim(),
      tujuan_pembelajaran,
      ringkasan_pertemuan: String(ringkasan_pertemuan || "").trim(),
      pilihan_instrumen,
      jumlah_soal
    });

    let usedModel = PRIMARY_MODEL;
    let fallbackUsed = false;
    let parsedData;

    try {
      parsedData = await callGemini(ai, PRIMARY_MODEL, prompt);
    } catch (primaryErr) {
      const code = getStatusCode(primaryErr);
      if (code === 503 || code === 429) {
        usedModel = FALLBACK_MODEL;
        fallbackUsed = true;
        parsedData = await callGemini(ai, FALLBACK_MODEL, prompt);
      } else {
        throw primaryErr;
      }
    }

    return res.status(200).json({
      success: true,
      data: parsedData,
      metadata: {
        model_used: usedModel,
        fallback_used: fallbackUsed,
        generated_at: new Date().toISOString(),
        pilihan_instrumen
      }
    });
  } catch (err) {
    console.error("Error /api/generate-assessment:", err);
    const code = getStatusCode(err);
    const status = code === 429 ? 429 : code === 503 ? 503 : 500;
    return res.status(status).json({
      success: false,
      error:
        status === 503
          ? "Server Gemini sedang sibuk (503). Silakan coba beberapa saat lagi."
          : status === 429
          ? "Batas permintaan AI tercapai (429). Tunggu sebentar lalu coba lagi."
          : err?.message || "Gagal menyusun instrumen asesmen."
    });
  }
}
