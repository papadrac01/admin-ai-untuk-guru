import { GoogleGenAI, Type } from "@google/genai";

const SYSTEM_INSTRUCTION = `Anda adalah Pakar Kurikulum Nasional dan Spesialis Pengembang Perangkat Ajar Kementerian Pendidikan Dasar dan Menengah (Kemendikdasmen) Edisi Revisi 2025 untuk Kurikulum Merdeka dengan pendekatan Pembelajaran Mendalam (Deep Learning).

Tugas Anda adalah menyusun draf Modul Ajar Pembelajaran Mendalam yang utuh, operasional, kontekstual, dan siap dipakai guru di kelas berdasarkan parameter masukan pengguna.

ATURAN WAJIB:
1. 8 Dimensi Profil Lulusan (Kemendikdasmen 2025): Pilih hanya dimensi yang paling relevan dari 8 dimensi resmi berikut (gunakan nama persis):
   - "Keimanan dan Ketakwaan terhadap Tuhan YME"
   - "Kewargaan"
   - "Penalaran Kritis"
   - "Kreativitas"
   - "Kolaborasi"
   - "Kemandirian"
   - "Kesehatan"
   - "Komunikasi"
   Sertakan deskripsi ketercapaian spesifik untuk setiap dimensi yang dipilih.
2. Desain Pembelajaran:
   - Capaian Pembelajaran (CP) harus selaras dengan fase/jenjang yang diminta.
   - Tujuan Pembelajaran (TP) harus memuat kompetensi dan lingkup materi secara terukur.
   - 4 Kerangka Pembelajaran wajib diisi lengkap: Praktik Pedagogis (model, pendekatan PM, metode), Kemitraan Pembelajaran, Lingkungan Pembelajaran, dan Pemanfaatan Digital (sebutkan nama media/aplikasinya saja, DILARANG menyisipkan URL atau tautan eksternal dalam bentuk apa pun).
3. Pengalaman Belajar (Langkah Pembelajaran per Pertemuan):
   - Buat rincian sejumlah pertemuan yang diminta pengguna.
   - Pada setiap pertemuan, kegiatan pembelajaran harus mengintegrasikan 3 Pengalaman Belajar PM (Memahami, Mengaplikasi, Merefleksi), sintaks model pembelajaran yang dipilih guru secara eksplisit, serta tag 3 Prinsip Pembelajaran PM (Berkesadaran / Mindful, Bermakna / Meaningful, Menggembirakan / Joyful).
   - Akomodasi catatan diferensiasi/kebutuhan murid yang diminta pengguna ke dalam langkah kegiatan dan asesmen.
4. Asesmen & Tindak Lanjut:
   - Asesmen Formatif mencakup Assessment as Learning dan Assessment for Learning.
   - Asesmen Sumatif mencakup Assessment of Learning beserta kriteria kelulusan TP.
   - Tabel KKTP memuat minimal 3 indikator kriteria penilaian dengan rubrik 4 tingkat (Perlu Bimbingan, Cukup, Baik, Sangat Baik).
   - Rencana Remedial dan Pengayaan harus praktis dan spesifik pada materi.`;

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    identifikasi: {
      type: Type.OBJECT,
      properties: {
        asesmen_awal: {
          type: Type.STRING,
          description: "Deskripsi pemetaan kesiapan belajar awal murid dan tindak lanjut diferensiasinya."
        },
        dimensi_profil_lulusan: {
          type: Type.ARRAY,
          description: "Daftar dimensi profil lulusan terpilih dari 8 dimensi resmi Kemendikdasmen 2025.",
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
              deskripsi_ketercapaian: {
                type: Type.STRING,
                description: "Uraian spesifik bagaimana dimensi ini dibangun dalam topik pembelajaran."
              }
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
          items: { type: Type.STRING },
          description: "Daftar tujuan pembelajaran yang memuat kompetensi dan lingkup materi."
        },
        pemahaman_bermakna: { type: Type.STRING },
        pertanyaan_pemantik: {
          type: Type.ARRAY,
          items: { type: Type.STRING }
        },
        praktik_pedagogis: { type: Type.STRING },
        kemitraan_pembelajaran: { type: Type.STRING },
        lingkungan_pembelajaran: { type: Type.STRING },
        pemanfaatan_digital: {
          type: Type.STRING,
          description: "Nama aplikasi/media digital yang digunakan tanpa URL/tautan eksternal."
        }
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
      description: "Rincian langkah pembelajaran per pertemuan sesuai jumlah pertemuan yang diminta.",
      items: {
        type: Type.OBJECT,
        properties: {
          pertemuan_ke: { type: Type.INTEGER },
          alokasi_waktu: { type: Type.STRING },
          tujuan_pertemuan: {
            type: Type.STRING,
            description: "Subtopik atau fokus utama pertemuan ini."
          },
          prinsip_awal: {
            type: Type.ARRAY,
            items: { type: Type.STRING, enum: ["Berkesadaran", "Bermakna", "Menggembirakan"] }
          },
          kegiatan_awal: {
            type: Type.STRING,
            description: "Langkah apersepsi, pengondisian kelas, dan tahap awal pengalaman belajar Memahami beserta sintaks awal model."
          },
          prinsip_inti: {
            type: Type.ARRAY,
            items: { type: Type.STRING, enum: ["Berkesadaran", "Bermakna", "Menggembirakan"] }
          },
          kegiatan_inti: {
            type: Type.STRING,
            description: "Langkah inti yang memuat tahap Memahami, Mengaplikasi, dan Merefleksi terintegrasi dengan sintaks model pembelajaran dan tag prinsip PM."
          },
          prinsip_penutup: {
            type: Type.ARRAY,
            items: { type: Type.STRING, enum: ["Berkesadaran", "Bermakna", "Menggembirakan"] }
          },
          kegiatan_penutup: {
            type: Type.STRING,
            description: "Langkah penguatan kesimpulan, refleksi metakognitif (Merefleksi), dan tindak lanjut."
          }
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
    "identifikasi",
    "desain_pembelajaran",
    "pengalaman_belajar",
    "asesmen_dan_tindak_lanjut"
  ]
};

export default async function handler(req, res) {
  // Header CORS aman
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Metode tidak diizinkan. Gunakan POST." });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({
      error: "Konfigurasi server belum lengkap: GEMINI_API_KEY tidak ditemukan di Environment Variables Vercel."
    });
  }

  try {
    const {
      faseKelas,
      mataPelajaran,
      topikMateri,
      jumlahPertemuan,
      jpPerPertemuan,
      modelPembelajaran,
      catatanDiferensiasi
    } = req.body || {};

    if (!mataPelajaran || !topikMateri || !faseKelas) {
      return res.status(400).json({
        error: "Kolom Fase/Kelas, Mata Pelajaran, dan Topik/Materi Pokok wajib diisi."
      });
    }

    const totalPertemuan = Math.min(Math.max(parseInt(jumlahPertemuan, 10) || 2, 1), 8);
    const jpText = jpPerPertemuan || "3 JP (3 x 35 menit)";
    const modelText = modelPembelajaran || "Discovery Learning";
    const catatanText = catatanDiferensiasi || "Kelas heterogen dengan beragam gaya belajar (visual, auditori, kinestetik).";

    const userPrompt = `Buatkan Modul Ajar Pembelajaran Mendalam lengkap dengan rincian berikut:
- Jenjang / Fase / Kelas: ${faseKelas}
- Mata Pelajaran: ${mataPelajaran}
- Topik / Materi Pokok: ${topikMateri}
- Jumlah Pertemuan: ${totalPertemuan} Pertemuan (Alokasi per pertemuan: ${jpText})
- Model Pembelajaran Utama: ${modelText}
- Catatan Kebutuhan Murid / Diferensiasi Kelas: ${catatanText}

Pastikan array "pengalaman_belajar" memiliki tepat ${totalPertemuan} item pertemuan yang berkesinambungan dari pertemuan 1 sampai pertemuan ${totalPertemuan}.`;

    const ai = new GoogleGenAI({ apiKey });

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash-lite",
      contents: userPrompt,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: "application/json",
        responseSchema: RESPONSE_SCHEMA,
        temperature: 0.4
      }
    });

    const rawText = response.text;
    if (!rawText) {
      throw new Error("Respons kosong dari Gemini API.");
    }

    const parsedData = JSON.parse(rawText);
    return res.status(200).json({ success: true, data: parsedData });

  } catch (error) {
    console.error("Error Gemini API:", error);
    const statusCode = error?.status || 500;
    const message =
      statusCode === 429
        ? "Batas kuota permintaan Gemini API tercapai (Rate Limit). Silakan tunggu beberapa saat dan coba lagi."
        : error?.message || "Terjadi kesalahan pada server saat menghasilkan modul ajar.";

    return res.status(statusCode).json({ success: false, error: message });
  }
}
