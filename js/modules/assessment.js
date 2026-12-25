/**
 * MejaGuru — Modul Penilaian & Evaluasi Terpadu (Fase 3)
 * File: js/modules/assessment.js
 *
 * Fitur utama:
 * 1. Kisi-kisi & Editor Butir Soal terstruktur per item (terkoneksi ke TP, mendukung PG, PGK MCMA,
 *    PGK Benar-Salah, Isian Singkat, dan Essay).
 * 2. Rubrik KKTP 4 Tingkat (PB: Perlu Bimbingan, C: Cukup, B: Baik, SB: Sangat Baik).
 * 3. Daftar Nilai Lokal (input manual / tempel massal dari Excel/Sheets) yang tersimpan di IndexedDB.
 * 4. Kalkulasi statistik 100% JavaScript deterministik (tanpa AI):
 *    - Skor total & nilai akhir skala 0-100
 *    - Ketuntasan klasikal (jumlah & persentase murid >= KKM/KKTP)
 *    - Tingkat kesukaran butir soal (p = rata-rata skor / skor maks) -> Mudah / Sedang / Sukar
 *    - Rekap ketercapaian per TP
 *    - Pengelompokan kategori murid (PB / C / B / SB)
 * 5. Draf Program Remedial & Pengayaan (privasi terjaga: HANYA mengirim agregat jumlah murid & indikator TP lemah, TANPA nama asli murid).
 */
(() => {
  "use strict";

  const ITEM_TYPES = [
    { value: "pg", label: "Pilihan Ganda (PG)", defaultMax: 1 },
    { value: "pgk_mcma", label: "PGK MCMA", defaultMax: 2 },
    { value: "pgk_bs", label: "PGK Benar-Salah", defaultMax: 2 },
    { value: "isian", label: "Isian Singkat", defaultMax: 2 },
    { value: "essay", label: "Uraian / Essay", defaultMax: 4 }
  ];

  const KKTP_LEVELS = [
    { code: "PB", label: "Perlu Bimbingan", min: 0, max: 60, badge: "bg-rose-50 text-rose-700 border-rose-200" },
    { code: "C", label: "Cukup", min: 61, max: 74, badge: "bg-amber-50 text-amber-700 border-amber-200" },
    { code: "B", label: "Baik", min: 75, max: 89, badge: "bg-sky-50 text-sky-700 border-sky-200" },
    { code: "SB", label: "Sangat Baik", min: 90, max: 100, badge: "bg-emerald-50 text-emerald-700 border-emerald-200" }
  ];

  let state = {
    activeTab: "kisi", // "kisi" | "kktp" | "nilai" | "analisis" | "tindak_lanjut"
    classId: "",
    subjectId: "",
    assessmentTitle: "Asesmen Sumatif",
    kktpThreshold: 75,
    items: [
      { id: "q1", number: 1, type: "pg", tp_code: "TP.1", indicator: "", max_score: 1, key_answer: "A" },
      { id: "q2", number: 2, type: "pg", tp_code: "TP.1", indicator: "", max_score: 1, key_answer: "B" }
    ],
    rubric: {
      PB: "Belum mampu menjelaskan konsep dasar dan masih memerlukan bimbingan penuh.",
      C: "Mampu menjelaskan sebagian konsep dasar dengan bantuan minimal.",
      B: "Mampu menjelaskan konsep dengan tepat dan menerapkannya pada konteks sederhana.",
      SB: "Mampu menganalisis, menerapkan konsep secara mandiri, dan memberikan contoh nyata."
    },
    scoreMatrix: {}, // { [studentId]: { [itemId]: number } }
    remedialDraft: ""
  };

  let containerEl = null;

  function storage() {
    if (!window.MejaGuruStorage) {
      throw new Error("MejaGuruStorage (js/core/storage.js) belum dimuat.");
    }
    return window.MejaGuruStorage;
  }

  function shell() {
    return window.MejaGuruShell || null;
  }

  function toast(msg, type = "info") {
    if (shell() && typeof shell().showToast === "function") {
      shell().showToast(msg, type);
    } else {
      console.log(`[MejaGuruAssessment:${type}] ${msg}`);
    }
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function ensureContainer() {
    if (containerEl) return containerEl;
    containerEl = document.getElementById("viewAssessment");
    if (!containerEl) {
      containerEl = document.createElement("div");
      containerEl.id = "viewAssessment";
      containerEl.className = "hidden min-h-screen flex-col bg-slate-100 lg:pl-[240px] pb-20 md:pb-8";
      document.body.appendChild(containerEl);
    }
    return containerEl;
  }

  function hideOtherViews() {
    [
      "viewDashboard",
      "viewAttendance",
      "viewCurriculum",
      "viewJournal",
      "viewWizard",
      "viewEditor",
      "viewMasterData",
      "viewDocumentCenter"
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.classList.add("hidden");
        el.classList.remove("flex");
      }
    });
  }

  // ===================================================================
  // KALKULASI DETERMINISTIK (100% JS MURNI, TANPA AI)
  // ===================================================================
  function classifyLevel(score100) {
    if (score100 >= 90) return "SB";
    if (score100 >= 75) return "B";
    if (score100 >= 61) return "C";
    return "PB";
  }

  function classifyDifficulty(pIndex) {
    if (pIndex > 0.7) return { label: "Mudah", badge: "bg-emerald-50 text-emerald-700 border-emerald-200" };
    if (pIndex >= 0.3) return { label: "Sedang", badge: "bg-amber-50 text-amber-700 border-amber-200" };
    return { label: "Sukar", badge: "bg-rose-50 text-rose-700 border-rose-200" };
  }

  function computeAnalytics(students) {
    const totalMaxScore = state.items.reduce((sum, it) => sum + (Number(it.max_score) || 0), 0);
    const studentRows = [];
    const levelCounts = { PB: 0, C: 0, B: 0, SB: 0 };

    for (const stu of students) {
      const scoresObj = state.scoreMatrix[stu.id] || {};
      let rawTotal = 0;
      for (const it of state.items) {
        const val = Number(scoresObj[it.id]);
        if (!Number.isNaN(val)) {
          rawTotal += Math.max(0, Math.min(Number(it.max_score) || 0, val));
        }
      }
      const finalScore = totalMaxScore > 0 ? Math.round((rawTotal / totalMaxScore) * 100) : 0;
      const level = classifyLevel(finalScore);
      const passed = finalScore >= Number(state.kktpThreshold || 75);
      levelCounts[level] += 1;
      studentRows.push({
        id: stu.id,
        name: stu.name,
        rawTotal,
        finalScore,
        level,
        passed
      });
    }

    const totalStudents = studentRows.length;
    const passedCount = studentRows.filter((r) => r.passed).length;
    const classicalMasteryPct = totalStudents > 0 ? Math.round((passedCount / totalStudents) * 100) : 0;
    const averageScore =
      totalStudents > 0
        ? Math.round(studentRows.reduce((s, r) => s + r.finalScore, 0) / totalStudents)
        : 0;

    // Tingkat kesukaran per butir soal (p = rata-rata skor / skor maks)
    const itemStats = state.items.map((it) => {
      const maxS = Number(it.max_score) || 1;
      let sumItem = 0;
      let countFilled = 0;
      for (const stu of students) {
        const v = Number(state.scoreMatrix[stu.id]?.[it.id]);
        if (!Number.isNaN(v)) {
          sumItem += Math.max(0, Math.min(maxS, v));
          countFilled += 1;
        }
      }
      const mean = countFilled > 0 ? sumItem / countFilled : 0;
      const pIndex = maxS > 0 ? mean / maxS : 0;
      return {
        ...it,
        mean: Number(mean.toFixed(2)),
        pIndex: Number(pIndex.toFixed(2)),
        difficulty: classifyDifficulty(pIndex)
      };
    });

    // Rekap ketercapaian per TP
    const tpMap = new Map();
    for (const ist of itemStats) {
      const tpKey = String(ist.tp_code || "UMUM").trim().toUpperCase();
      if (!tpMap.has(tpKey)) {
        tpMap.set(tpKey, { tp_code: tpKey, itemCount: 0, sumP: 0, indicator: ist.indicator || "" });
      }
      const entry = tpMap.get(tpKey);
      entry.itemCount += 1;
      entry.sumP += ist.pIndex;
      if (!entry.indicator && ist.indicator) entry.indicator = ist.indicator;
    }

    const tpStats = [...tpMap.values()].map((t) => {
      const avgMastery = t.itemCount > 0 ? Math.round((t.sumP / t.itemCount) * 100) : 0;
      return {
        ...t,
        avgMasteryPct: avgMastery,
        isWeak: avgMastery < Number(state.kktpThreshold || 75)
      };
    });

    return {
      totalMaxScore,
      totalStudents,
      passedCount,
      failedCount: totalStudents - passedCount,
      classicalMasteryPct,
      averageScore,
      levelCounts,
      studentRows,
      itemStats,
      tpStats
    };
  }

  /**
   * Membangun payload anonim (TANPA nama asli murid) untuk draf Remedial & Pengayaan
   */
  function buildAnonymousRemedialPayload(analytics) {
    const weakTps = analytics.tpStats
      .filter((t) => t.isWeak)
      .map((t) => ({
        kode_tp: t.tp_code,
        ketercapaian_persen: t.avgMasteryPct,
        indikator: t.indicator || "-"
      }));

    return {
      judul_asesmen: state.assessmentTitle,
      kktp: state.kktpThreshold,
      ringkasan_anonim: {
        total_murid: analytics.totalStudents,
        jumlah_pb: analytics.levelCounts.PB,
        jumlah_c: analytics.levelCounts.C,
        jumlah_b: analytics.levelCounts.B,
        jumlah_sb: analytics.levelCounts.SB,
        ketuntasan_klasikal_persen: analytics.classicalMasteryPct
      },
      tp_lemah: weakTps
    };
  }

  function generateDeterministicRemedialDraft(analytics) {
    const weakTps = analytics.tpStats.filter((t) => t.isWeak);
    const needRemedial = analytics.levelCounts.PB + analytics.levelCounts.C;
    const needEnrichment = analytics.levelCounts.SB;

    const tpLines = weakTps.length > 0
      ? weakTps.map((t) => `- ${t.tp_code} (ketercapaian ${t.avgMasteryPct}%): ${t.indicator || "Penguatan konsep inti"}`).join("\n")
      : "- Tidak ada TP di bawah ambang KKTP; lakukan penguatan terarah bagi murid kategori PB/C.";

    return [
      `PROGRAM REMEDIAL & PENGAYAAN — ${state.assessmentTitle}`,
      `Ketuntasan Klasikal: ${analytics.classicalMasteryPct}% (${analytics.passedCount}/${analytics.totalStudents} murid mencapai KKTP ${state.kktpThreshold})`,
      ``,
      `1. PROGRAM REMEDIAL (Sasaran: ${needRemedial} murid — Kategori PB: ${analytics.levelCounts.PB}, C: ${analytics.levelCounts.C})`,
      `Fokus TP yang perlu diperkuat:`,
      tpLines,
      `Strategi: Bimbingan kelompok kecil dengan media konkret/visual, latihan bertahap dari tingkat dasar, dan asesmen ulang terbatas pada indikator belum tuntas.`,
      ``,
      `2. PROGRAM PENGAYAAN (Sasaran: ${needEnrichment} murid — Kategori SB: ${analytics.levelCounts.SB})`,
      `Strategi: Tantangan proyek mini, pemecahan masalah tingkat lanjut (HOTS), dan peran tutor sebaya.`
    ].join("\n");
  }

  async function saveScoresToIndexedDB(students) {
    if (!state.classId) {
      toast("Pilih kelas terlebih dahulu.", "warning");
      return;
    }
    const batch = [];
    for (const stu of students) {
      const scores = state.scoreMatrix[stu.id] || {};
      batch.push({
        id: `asc_${state.classId}_${state.subjectId || "umum"}_${stu.id}`,
        class_id: state.classId,
        subject_id: state.subjectId || "umum",
        student_id: stu.id,
        document_id: state.assessmentTitle,
        scores,
        updated_at: new Date().toISOString()
      });
    }
    await storage().bulkPut("assessment_scores", batch);
    toast("Daftar nilai lokal berhasil disimpan ke IndexedDB.", "success");
  }

  async function loadScoresForClass() {
    if (!state.classId) return;
    const rows = await storage().getByIndex("assessment_scores", "by_class", state.classId);
    const matrix = {};
    for (const r of rows) {
      if (state.subjectId && r.subject_id && r.subject_id !== state.subjectId) continue;
      matrix[r.student_id] = r.scores || {};
    }
    state.scoreMatrix = matrix;
  }

  async function open() {
    hideOtherViews();
    const el = ensureContainer();
    el.classList.remove("hidden");
    el.classList.add("flex");

    const classes = await storage().getAll("classes");
    const savedClassId = await storage().getSetting("active_class_id", "");
    state.classId = state.classId || savedClassId || classes[0]?.id || "";
    await loadScoresForClass();
    await render();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  async function render() {
    const el = ensureContainer();
    const classes = await storage().getAll("classes");
    const subjects = await storage().getAll("subjects");
    const allStudents = await storage().getAll("students");
    const students = state.classId
      ? allStudents.filter((s) => s.class_id === state.classId && s.is_active !== false)
      : allStudents;

    const analytics = computeAnalytics(students);

    const tabs = [
      { id: "kisi", label: "1. Kisi-kisi & Butir Soal" },
      { id: "kktp", label: "2. Rubrik KKTP" },
      { id: "nilai", label: "3. Daftar Nilai Lokal" },
      { id: "analisis", label: "4. Analisis Statistik" },
      { id: "tindak_lanjut", label: "5. Remedial & Pengayaan" }
    ];

    let tabBody = "";

    if (state.activeTab === "kisi") {
      tabBody = `
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 class="text-sm font-bold text-slate-900">Editor Kisi-kisi &amp; Butir Soal (${state.items.length} soal &bull; Total Skor Maks: ${analytics.totalMaxScore})</h2>
              <p class="text-xs text-slate-500">Setiap butir terstruktur dengan tipe soal, kode TP, indikator, skor maksimal, dan kunci.</p>
            </div>
            <button type="button" id="assAddItemBtn" class="px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">+ Tambah Butir Soal</button>
          </div>
          <div class="space-y-2.5">
            ${state.items
              .map(
                (it, idx) => `
              <div class="grid grid-cols-1 md:grid-cols-12 gap-2 p-3 rounded-xl border border-slate-200 bg-slate-50 items-center">
                <div class="md:col-span-1 text-xs font-extrabold text-slate-700">#${idx + 1}</div>
                <select data-ass-item-field="type" data-idx="${idx}" class="md:col-span-3 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs">
                  ${ITEM_TYPES.map((t) => `<option value="${t.value}" ${it.type === t.value ? "selected" : ""}>${escapeHtml(t.label)}</option>`).join("")}
                </select>
                <input type="text" data-ass-item-field="tp_code" data-idx="${idx}" value="${escapeHtml(it.tp_code)}" placeholder="Kode TP" class="md:col-span-2 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
                <input type="text" data-ass-item-field="indicator" data-idx="${idx}" value="${escapeHtml(it.indicator)}" placeholder="Indikator soal..." class="md:col-span-3 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs" />
                <input type="number" min="1" max="20" data-ass-item-field="max_score" data-idx="${idx}" value="${Number(it.max_score) || 1}" title="Skor Maksimal" class="md:col-span-1 rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-center font-bold" />
                <input type="text" data-ass-item-field="key_answer" data-idx="${idx}" value="${escapeHtml(it.key_answer)}" placeholder="Kunci" class="md:col-span-1 rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-center" />
                <button type="button" data-ass-del-item="${idx}" class="md:col-span-1 px-2 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-xs font-bold hover:bg-rose-100">×</button>
              </div>`
              )
              .join("")}
          </div>
        </div>`;
    } else if (state.activeTab === "kktp") {
      tabBody = `
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-sm font-bold text-slate-900">Rubrik KKTP 4 Tingkat</h2>
            <div class="flex items-center gap-2 text-xs">
              <label class="font-semibold text-slate-600">Ambang Tuntas (KKTP):</label>
              <input type="number" id="assKktpInput" min="0" max="100" value="${Number(state.kktpThreshold)}" class="w-20 rounded-lg border border-slate-300 px-2.5 py-1 font-bold text-center" />
            </div>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            ${KKTP_LEVELS.map(
              (lv) => `
              <div class="rounded-xl border p-3.5 space-y-2 ${lv.badge}">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-extrabold">${lv.code} — ${lv.label}</span>
                  <span class="text-[11px] font-semibold">Rentang ${lv.min}–${lv.max}</span>
                </div>
                <textarea data-ass-rubric="${lv.code}" rows="2" class="w-full rounded-lg border border-white/70 bg-white/90 text-slate-800 px-2.5 py-1.5 text-xs">${escapeHtml(state.rubric[lv.code] || "")}</textarea>
              </div>`
            ).join("")}
          </div>
        </div>`;
    } else if (state.activeTab === "nilai") {
      tabBody = `
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 class="text-sm font-bold text-slate-900">Daftar Nilai Lokal (${students.length} murid)</h2>
              <p class="text-xs text-slate-500">Data nama murid 100% tersimpan lokal di IndexedDB. Tidak pernah dikirim ke AI.</p>
            </div>
            <button type="button" id="assSaveScoresBtn" class="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700">Simpan Nilai Lokal</button>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse text-xs">
              <thead class="bg-slate-50 border-y border-slate-200 text-slate-600">
                <tr>
                  <th class="px-3 py-2 sticky left-0 bg-slate-50">Nama Murid</th>
                  ${state.items.map((it, i) => `<th class="px-2 py-2 text-center">#${i + 1}<br><span class="text-[10px] font-normal">/${it.max_score}</span></th>`).join("")}
                  <th class="px-3 py-2 text-center">Nilai</th>
                  <th class="px-3 py-2 text-center">Kategori</th>
                </tr>
              </thead>
              <tbody>
                ${
                  students.length > 0
                    ? students
                        .map((stu) => {
                          const rowStat = analytics.studentRows.find((r) => r.id === stu.id);
                          const lvMeta = KKTP_LEVELS.find((l) => l.code === rowStat?.level) || KKTP_LEVELS[0];
                          return `
                          <tr class="border-b border-slate-100">
                            <td class="px-3 py-2 font-semibold text-slate-900 sticky left-0 bg-white">${escapeHtml(stu.name)}</td>
                            ${state.items
                              .map((it) => {
                                const val = state.scoreMatrix[stu.id]?.[it.id] ?? "";
                                return `<td class="px-1.5 py-1.5 text-center"><input type="number" min="0" max="${it.max_score}" data-ass-score="${escapeHtml(stu.id)}" data-item="${escapeHtml(it.id)}" value="${escapeHtml(val)}" class="w-12 rounded-lg border border-slate-300 px-1 py-1 text-center text-xs" /></td>`;
                              })
                              .join("")}
                            <td class="px-3 py-2 text-center font-extrabold text-slate-900">${rowStat ? rowStat.finalScore : 0}</td>
                            <td class="px-3 py-2 text-center"><span class="px-2 py-0.5 rounded-full border text-[10px] font-bold ${lvMeta.badge}">${lvMeta.code}</span></td>
                          </tr>`;
                        })
                        .join("")
                    : `<tr><td colspan="${state.items.length + 3}" class="px-4 py-6 text-center text-slate-400">Belum ada murid pada kelas ini. Tambahkan melalui modul Absensi atau Data Saya.</td></tr>`
                }
              </tbody>
            </table>
          </div>
        </div>`;
    } else if (state.activeTab === "analisis") {
      tabBody = `
        <div class="space-y-4">
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
              <div class="text-[11px] font-semibold text-slate-500">Rata-rata Kelas</div>
              <div class="text-2xl font-extrabold text-slate-900 mt-1">${analytics.averageScore}</div>
            </div>
            <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
              <div class="text-[11px] font-semibold text-slate-500">Ketuntasan Klasikal</div>
              <div class="text-2xl font-extrabold text-emerald-700 mt-1">${analytics.classicalMasteryPct}%</div>
              <div class="text-[11px] text-slate-500">${analytics.passedCount}/${analytics.totalStudents} murid tuntas</div>
            </div>
            <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
              <div class="text-[11px] font-semibold text-slate-500">PB / C (Perlu Remedial)</div>
              <div class="text-2xl font-extrabold text-amber-600 mt-1">${analytics.levelCounts.PB + analytics.levelCounts.C}</div>
              <div class="text-[11px] text-slate-500">PB: ${analytics.levelCounts.PB} &bull; C: ${analytics.levelCounts.C}</div>
            </div>
            <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
              <div class="text-[11px] font-semibold text-slate-500">B / SB (Tuntas &amp; Pengayaan)</div>
              <div class="text-2xl font-extrabold text-indigo-700 mt-1">${analytics.levelCounts.B + analytics.levelCounts.SB}</div>
              <div class="text-[11px] text-slate-500">B: ${analytics.levelCounts.B} &bull; SB: ${analytics.levelCounts.SB}</div>
            </div>
          </div>

          <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h3 class="text-sm font-bold text-slate-900">Tingkat Kesukaran Butir Soal (Deterministik)</h3>
            <div class="overflow-x-auto">
              <table class="w-full text-left border-collapse text-xs">
                <thead class="bg-slate-50 border-y border-slate-200 text-slate-600">
                  <tr><th class="px-3 py-2">No</th><th class="px-3 py-2">Tipe</th><th class="px-3 py-2">TP</th><th class="px-3 py-2 text-center">Rata-rata</th><th class="px-3 py-2 text-center">Indeks (p)</th><th class="px-3 py-2 text-center">Kategori</th></tr>
                </thead>
                <tbody>
                  ${analytics.itemStats
                    .map(
                      (ist, i) => `
                    <tr class="border-b border-slate-100">
                      <td class="px-3 py-2 font-bold">#${i + 1}</td>
                      <td class="px-3 py-2">${escapeHtml(ist.type.toUpperCase())}</td>
                      <td class="px-3 py-2 font-mono">${escapeHtml(ist.tp_code)}</td>
                      <td class="px-3 py-2 text-center">${ist.mean} / ${ist.max_score}</td>
                      <td class="px-3 py-2 text-center font-bold">${ist.pIndex}</td>
                      <td class="px-3 py-2 text-center"><span class="px-2 py-0.5 rounded-full border text-[10px] font-bold ${ist.difficulty.badge}">${ist.difficulty.label}</span></td>
                    </tr>`
                    )
                    .join("")}
                </tbody>
              </table>
            </div>
          </div>

          <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h3 class="text-sm font-bold text-slate-900">Rekap Ketercapaian per TP</h3>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              ${analytics.tpStats
                .map(
                  (t) => `
                <div class="p-3 rounded-xl border ${t.isWeak ? "bg-rose-50 border-rose-200" : "bg-emerald-50 border-emerald-200"}">
                  <div class="flex items-center justify-between text-xs font-bold">
                    <span>${escapeHtml(t.tp_code)}</span>
                    <span>${t.avgMasteryPct}%</span>
                  </div>
                  <div class="text-[11px] text-slate-600 mt-1">${escapeHtml(t.indicator || `${t.itemCount} butir soal`)}</div>
                </div>`
                )
                .join("")}
            </div>
          </div>
        </div>`;
    } else if (state.activeTab === "tindak_lanjut") {
      const anonPayload = buildAnonymousRemedialPayload(analytics);
      tabBody = `
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 class="text-sm font-bold text-slate-900">Draf Program Remedial &amp; Pengayaan (Privasi Terjaga)</h2>
              <p class="text-xs text-slate-500">Hanya menggunakan agregat jumlah murid &amp; indikator TP lemah — <strong>tanpa nama asli murid</strong>.</p>
            </div>
            <button type="button" id="assGenRemedialBtn" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">Buat Draf Otomatis</button>
          </div>
          <div class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-600">
            <strong>Payload Anonim yang Digunakan:</strong>
            <pre class="mt-1 overflow-x-auto whitespace-pre-wrap">${escapeHtml(JSON.stringify(anonPayload, null, 2))}</pre>
          </div>
          <textarea id="assRemedialDraftArea" rows="10" placeholder="Tekan 'Buat Draf Otomatis' atau ketik rencana remedial & pengayaan..." class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs leading-relaxed">${escapeHtml(state.remedialDraft || "")}</textarea>
        </div>`;
    }

    el.innerHTML = `
      <main class="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-5 flex-1">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 class="text-xl font-extrabold text-slate-900">Penilaian &amp; Evaluasi Terpadu</h1>
            <p class="text-xs text-slate-500">Kalkulasi nilai, kesukaran soal, dan ketercapaian TP 100% deterministik (JavaScript lokal).</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <select id="assClassSelect" class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold">
              ${classes.map((c) => `<option value="${escapeHtml(c.id)}" ${state.classId === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("") || '<option value="">Pilih Kelas</option>'}
            </select>
            <select id="assSubjectSelect" class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold">
              <option value="">Semua Mapel</option>
              ${subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${state.subjectId === s.id ? "selected" : ""}>${escapeHtml(s.name)}</option>`).join("")}
            </select>
            <button type="button" onclick="window.MejaGuruShell && window.MejaGuruShell.navigate('beranda')" class="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50">&larr; Beranda</button>
          </div>
        </div>

        <div class="flex items-center gap-2 overflow-x-auto pb-1">
          ${tabs
            .map(
              (t) => `<button type="button" data-ass-tab="${t.id}" class="shrink-0 min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition ${state.activeTab === t.id ? "bg-indigo-600 text-white shadow-sm" : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"}">${t.label}</button>`
            )
            .join("")}
        </div>

        ${tabBody}
      </main>
    `;

    // Events
    el.querySelectorAll("[data-ass-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeTab = btn.dataset.assTab;
        render();
      });
    });

    el.querySelector("#assClassSelect")?.addEventListener("change", async (e) => {
      state.classId = e.target.value;
      await loadScoresForClass();
      render();
    });

    el.querySelector("#assSubjectSelect")?.addEventListener("change", async (e) => {
      state.subjectId = e.target.value;
      await loadScoresForClass();
      render();
    });

    el.querySelector("#assAddItemBtn")?.addEventListener("click", () => {
      const nextNum = state.items.length + 1;
      state.items.push({
        id: `q${Date.now().toString(36)}`,
        number: nextNum,
        type: "pg",
        tp_code: "TP.1",
        indicator: "",
        max_score: 1,
        key_answer: ""
      });
      render();
    });

    el.querySelectorAll("[data-ass-item-field]").forEach((inp) => {
      inp.addEventListener("change", (e) => {
        const idx = Number(inp.dataset.idx);
        const field = inp.dataset.assItemField;
        if (!state.items[idx]) return;
        state.items[idx][field] = field === "max_score" ? Number(e.target.value) || 1 : e.target.value;
        if (field === "type") {
          const meta = ITEM_TYPES.find((t) => t.value === e.target.value);
          if (meta) state.items[idx].max_score = meta.defaultMax;
        }
        render();
      });
    });

    el.querySelectorAll("[data-ass-del-item]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.assDelItem);
        state.items.splice(idx, 1);
        render();
      });
    });

    el.querySelector("#assKktpInput")?.addEventListener("change", (e) => {
      state.kktpThreshold = Number(e.target.value) || 75;
    });

    el.querySelectorAll("[data-ass-rubric]").forEach((ta) => {
      ta.addEventListener("input", (e) => {
        state.rubric[ta.dataset.assRubric] = e.target.value;
      });
    });

    el.querySelectorAll("[data-ass-score]").forEach((inp) => {
      inp.addEventListener("change", (e) => {
        const stuId = inp.dataset.assScore;
        const itemId = inp.dataset.item;
        if (!state.scoreMatrix[stuId]) state.scoreMatrix[stuId] = {};
        state.scoreMatrix[stuId][itemId] = e.target.value === "" ? "" : Number(e.target.value);
        render();
      });
    });

    el.querySelector("#assSaveScoresBtn")?.addEventListener("click", () => saveScoresToIndexedDB(students));

    el.querySelector("#assGenRemedialBtn")?.addEventListener("click", () => {
      state.remedialDraft = generateDeterministicRemedialDraft(analytics);
      const area = el.querySelector("#assRemedialDraftArea");
      if (area) area.value = state.remedialDraft;
      toast("Draf Remedial & Pengayaan anonim berhasil dibuat.", "success");
    });

    el.querySelector("#assRemedialDraftArea")?.addEventListener("input", (e) => {
      state.remedialDraft = e.target.value;
    });
  }

  window.MejaGuruAssessment = {
    ITEM_TYPES,
    KKTP_LEVELS,
    open,
    render,
    computeAnalytics,
    buildAnonymousRemedialPayload
  };
})();
