/**
 * MejaGuru — Modul Penilaian & Evaluasi Terpadu (Assessment)
 * File: js/modules/assessment.js
 * Global: window.MejaGuruAssessment
 *
 * Isolasi Penuh:
 * - Mount & delegasi event HANYA di dalam #asm-view / #assessmentMount
 * - Namespace: awalan asm- (`data-asm-tab`, `data-asm-action`)
 * - 100% berbasis ID tetap lewat window.AppStore & window.EventBus
 * - ownerKey: "assessment" pada EventBus.on(...)
 * - Nol ketergantungan dengan attendance.js
 * - Zero student names sent to AI (piiCheckAndScrub pada teks bebas)
 */
(function (global) {
  "use strict";

  const OWNER_KEY = "assessment";
  const DOC_TYPE = "instrumen_asesmen";
  const MAX_SNAPSHOTS = 10;

  const ITEM_TYPES = [
    { value: "PG", label: "Pilihan Ganda (PG)", defaultWeight: 1 },
    { value: "PGK_MCMA", label: "PGK MCMA", defaultWeight: 2 },
    { value: "PGK_BS", label: "PGK Benar-Salah", defaultWeight: 2 },
    { value: "ISIAN", label: "Isian Singkat", defaultWeight: 2 },
    { value: "ESSAY", label: "Uraian / Essay", defaultWeight: 4 }
  ];

  const KKTP_LEVELS = [
    { code: "PB", label: "Perlu Bimbingan", min: 0, max: 60, badge: "bg-rose-50 text-rose-700 border-rose-200" },
    { code: "C", label: "Cukup", min: 61, max: 74, badge: "bg-amber-50 text-amber-700 border-amber-200" },
    { code: "B", label: "Baik", min: 75, max: 89, badge: "bg-sky-50 text-sky-700 border-sky-200" },
    { code: "SB", label: "Sangat Baik", min: 90, max: 100, badge: "bg-emerald-50 text-emerald-700 border-emerald-200" }
  ];

  const MODE_TO_API_QUALITY = {
    cepat: "fast",
    seimbang: "balanced",
    mendalam: "deep"
  };

  const state = {
    initialized: false,
    mode: "wizard", // "wizard" | "editor"
    wizardStep: 1, // 1 | 2 | 3
    activeTab: "kisi", // "kisi" | "soal" | "kunci" | "nilai" | "tindaklanjut"
    context: {
      academic_year_id: "",
      semester_id: "",
      class_id: "",
      subject_id: ""
    },
    classInfo: null,
    subjects: [],
    subjectInfo: null,
    teacherProfile: null,
    schoolInfo: null,
    students: [],
    tpList: [],
    // Konfigurasi Wizard Langkah 2
    selectedSubjectId: "",
    selectedTpIds: [],
    config: {
      title: "Asesmen Sumatif Lingkup Materi",
      jenis: "Sumatif",
      kktp: 75,
      ai_mode: "seimbang",
      include_kisi: true,
      include_soal: true,
      include_kunci: true,
      include_lkpd: true,
      include_kktp: true,
      counts: { PG: 5, PGK_MCMA: 2, PGK_BS: 2, ISIAN: 2, ESSAY: 2 },
      weights: { PG: 1, PGK_MCMA: 2, PGK_BS: 2, ISIAN: 2, ESSAY: 4 }
    },
    // State Generate Bertahap (Langkah 3)
    targetDocId: "",
    abortController: null,
    isGenerating: false,
    progressText: "",
    progressPct: 0,
    failedStage: null,
    stagedDraft: {
      kisi_kisi: [],
      soal_kunci: [],
      lkpd: "",
      kktp_rubric: null
    },
    showPreviewModal: false,
    // Dokumen Aktif (5 Sub-Tab)
    docId: "",
    docData: {
      kisi_kisi: [],
      soal: [],
      lkpd: "",
      kktp_rubric: {
        PB: "Belum mampu menjelaskan konsep dasar dan memerlukan bimbingan penuh.",
        C: "Mampu menjelaskan sebagian konsep dasar dengan bantuan minimal.",
        B: "Mampu menjelaskan konsep dengan tepat pada konteks sederhana.",
        SB: "Mampu menganalisis dan menerapkan konsep secara mandiri serta memberi contoh nyata."
      },
      remedial_draft: ""
    },
    scoreMatrix: {}, // { [studentId]: { [itemId]: number|"" } }
    snapshots: [],
    chartInstance: null,
    saveTimer: null
  };

  /* ------------------------------------------------------------------ */
  /* 1. UTILITAS UMUM                                                    */
  /* ------------------------------------------------------------------ */
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function genId(prefix = "asm") {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return `${prefix}_${global.crypto.randomUUID().slice(0, 8)}`;
    }
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function toast(msg, type = "info") {
    if (global.MejaGuruUI && typeof global.MejaGuruUI.toast === "function") {
      global.MejaGuruUI.toast(msg, type);
    } else {
      console.log(`[Asesmen][${type}]`, msg);
    }
  }

  function getViewRoot() {
    return document.getElementById("asm-view");
  }

  function getMount() {
    return document.getElementById("assessmentMount");
  }

  function getTotalConfiguredItems() {
    return Object.values(state.config.counts).reduce((s, n) => s + Math.max(0, Number(n) || 0), 0);
  }

  function getTodayIndonesian() {
    const months = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    const d = new Date();
    return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
  }

  function sanitizeFilename(str) {
    return String(str || "Asesmen")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[\\/:*?"<>|\x00-\x1f]+/g, "")
      .replace(/\s+/g, "_")
      .slice(0, 60) || "Asesmen";
  }

  function downloadBlob(blob, filename) {
    if (typeof global.saveAs === "function") {
      global.saveAs(blob, filename);
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function deriveJenjangFromClass(cls) {
    if (!cls) return "SD";
    if (cls.jenjang) return String(cls.jenjang).trim();
    const fase = String(cls.fase || "").toUpperCase();
    if (fase.includes("FASE A") || fase.includes("FASE B") || fase.includes("FASE C")) return "SD";
    if (fase.includes("FASE D")) return "SMP";
    if (fase.includes("FASE E") || fase.includes("FASE F")) return "SMA";
    const grade = parseInt(String(cls.grade_level || ""), 10);
    if (!Number.isNaN(grade)) {
      if (grade <= 6) return "SD";
      if (grade <= 9) return "SMP";
      return "SMA";
    }
    return "SD";
  }

  function normalizeTpForUI(tp) {
    return {
      ...tp,
      id: tp.id,
      kode_tp: tp.kode_tp || tp.code || "",
      tujuan_pembelajaran: tp.tujuan_pembelajaran || tp.description || tp.title || "",
      materi_pokok: tp.materi_pokok || tp.title || tp.description || ""
    };
  }

  /* ------------------------------------------------------------------ */
  /* 2. PEMUATAN & PENYIMPANAN VIA AppStore                              */
  /* ------------------------------------------------------------------ */
  async function loadAllData() {
    if (!global.AppStore) return;
    const ctx = await global.AppStore.getActiveContext();
    state.context = {
      academic_year_id: ctx.academic_year_id || "",
      semester_id: ctx.semester_id || "",
      class_id: ctx.class_id || "",
      subject_id: ctx.subject_id || ""
    };

    state.teacherProfile = await global.AppStore.getTeacherProfile();
    state.schoolInfo = await global.AppStore.getSchool();

    const classes = await global.AppStore.getClasses();
    state.classInfo = classes.find((c) => c.id === state.context.class_id) || classes[0] || null;

    if (!state.classInfo) {
      state.subjects = [];
      state.subjectInfo = null;
      state.students = [];
      state.tpList = [];
      return;
    }

    state.context.class_id = state.classInfo.id;
    state.subjects = (await global.AppStore.getSubjectsByClass(state.classInfo.id)) || [];

    const domSubjectEl = document.getElementById("asm-wiz-subject");
    const domSubjectVal = domSubjectEl ? String(domSubjectEl.value || "").trim() : "";

    if (domSubjectVal && state.subjects.some((s) => s.id === domSubjectVal)) {
      state.selectedSubjectId = domSubjectVal;
    } else if (!state.selectedSubjectId || !state.subjects.some((s) => s.id === state.selectedSubjectId)) {
      state.selectedSubjectId =
        state.context.subject_id && state.subjects.some((s) => s.id === state.context.subject_id)
          ? state.context.subject_id
          : state.subjects[0]?.id || "";
    }

    state.subjectInfo = state.subjects.find((s) => s.id === state.selectedSubjectId) || null;
    if (state.subjectInfo) {
      state.context.subject_id = state.subjectInfo.id;
    }

    state.students = (await global.AppStore.getStudentsByClass(state.classInfo.id)) || [];

    if (state.subjectInfo && typeof global.AppStore.getTPsBySubject === "function") {
      const rawTps = (await global.AppStore.getTPsBySubject(state.subjectInfo.id, state.context.semester_id)) || [];
      state.tpList = rawTps.map(normalizeTpForUI);
    } else {
      state.tpList = [];
    }

    // Muat skor tersimpan jika ada docId
    if (state.docId && typeof global.AppStore.getAssessmentScores === "function") {
      const saved = await global.AppStore.getAssessmentScores(state.docId);
      if (Array.isArray(saved)) {
        const matrix = {};
        saved.forEach((rec) => {
          if (rec && rec.student_id && rec.item_scores && typeof rec.item_scores === "object") {
            matrix[rec.student_id] = { ...rec.item_scores };
          }
        });
        if (Object.keys(matrix).length > 0) state.scoreMatrix = matrix;
      }
    }
  }

  async function resolveDefinitiveContext() {
    if (global.AppStore) {
      const activeCtx = await global.AppStore.getActiveContext();
      const classes = (await global.AppStore.getClasses()) || [];
      const cls =
        classes.find((c) => c.id === (state.context.class_id || activeCtx.class_id)) ||
        classes[0] ||
        state.classInfo ||
        null;

      let subjects = cls ? (await global.AppStore.getSubjectsByClass(cls.id)) || [] : [];
      if (!subjects.length && state.subjects.length) subjects = state.subjects;

      const domSubjectEl = document.getElementById("asm-wiz-subject");
      const domSubjectId = domSubjectEl ? String(domSubjectEl.value || "").trim() : "";

      const resolvedSubjId =
        state.selectedSubjectId ||
        domSubjectId ||
        activeCtx.subject_id ||
        state.context.subject_id ||
        subjects[0]?.id ||
        "";

      const subj = subjects.find((s) => s.id === resolvedSubjId) || subjects[0] || state.subjectInfo || null;

      if (cls) {
        state.classInfo = cls;
        state.context.class_id = cls.id;
      }
      if (subj) {
        state.subjects = subjects;
        state.selectedSubjectId = subj.id;
        state.subjectInfo = subj;
        state.context.subject_id = subj.id;
      }
      state.context.academic_year_id = activeCtx.academic_year_id || state.context.academic_year_id || "";
      state.context.semester_id = activeCtx.semester_id || state.context.semester_id || "";

      const fase = String(cls?.fase || "").trim();
      const kelas = String(cls?.name || "").trim();
      const faseKelas = [fase, kelas].filter(Boolean).join(" / ");
      const mataPelajaran = String(subj?.name || "").trim();
      const jenjang = deriveJenjangFromClass(cls);

      const missing = [];
      if (!fase) missing.push("Fase");
      if (!kelas) missing.push("Kelas");
      if (!mataPelajaran) missing.push("Mata Pelajaran");

      return {
        ok: missing.length === 0,
        missing,
        contextPayload: {
          jenjang,
          fase_kelas: faseKelas,
          mata_pelajaran: mataPelajaran,
          judul_asesmen: String(state.config.title || "Asesmen Sumatif").trim(),
          jenis_asesmen: String(state.config.jenis || "Sumatif").trim()
        }
      };
    }

    const fase = String(state.classInfo?.fase || "").trim();
    const kelas = String(state.classInfo?.name || "").trim();
    const mataPelajaran = String(state.subjectInfo?.name || "").trim();
    const missing = [];
    if (!fase) missing.push("Fase");
    if (!kelas) missing.push("Kelas");
    if (!mataPelajaran) missing.push("Mata Pelajaran");

    return {
      ok: missing.length === 0,
      missing,
      contextPayload: {
        jenjang: deriveJenjangFromClass(state.classInfo),
        fase_kelas: [fase, kelas].filter(Boolean).join(" / "),
        mata_pelajaran: mataPelajaran,
        judul_asesmen: String(state.config.title || "Asesmen Sumatif").trim(),
        jenis_asesmen: String(state.config.jenis || "Sumatif").trim()
      }
    };
  }

  function pushSnapshot() {
    state.snapshots.unshift({
      saved_at: new Date().toISOString(),
      data: JSON.parse(JSON.stringify(state.docData))
    });
    if (state.snapshots.length > MAX_SNAPSHOTS) state.snapshots.length = MAX_SNAPSHOTS;
  }

  async function persistDocumentNow() {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    if (!global.AppStore || !state.classInfo || !state.subjectInfo) return;
    if (!state.docId) state.docId = genId("doc_asm");

    const record = {
      id: state.docId,
      doc_type: DOC_TYPE,
      title: state.config.title || "Instrumen Asesmen",
      academic_year_id: state.context.academic_year_id,
      semester_id: state.context.semester_id,
      class_id: state.classInfo.id,
      subject_id: state.subjectInfo.id,
      tp_ids: [...state.selectedTpIds],
      kktp_threshold: Number(state.config.kktp) || 75,
      data: state.docData,
      updated_at: new Date().toISOString()
    };

    if (typeof global.AppStore.saveDocument === "function") {
      await global.AppStore.saveDocument(record);
    }
    if (typeof global.AppStore.saveAssessmentScores === "function") {
      const analytics = computeAnalytics();
      const scoreRows = state.students.map((stu) => {
        const row = analytics.studentRows.find((r) => r.id === stu.id);
        return {
          student_id: stu.id,
          raw_score: row ? row.rawTotal : 0,
          max_score: analytics.totalMaxScore || 100,
          final_score: row ? row.finalScore : 0,
          item_scores: state.scoreMatrix[stu.id] || {}
        };
      });
      await global.AppStore.saveAssessmentScores(state.docId, scoreRows);
    }
    if (global.MejaGuruUI?.setSaveStatus) {
      global.MejaGuruUI.setSaveStatus("saved", "Asesmen tersimpan aman di perangkat");
    }
  }

  function persistDocumentDebounced() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => {
      persistDocumentNow();
    }, 400);
  }

  /* ------------------------------------------------------------------ */
  /* 3. KALKULASI DETERMINISTIK (100% JS MURNI, TANPA AI)                */
  /* ------------------------------------------------------------------ */
  function classifyLevel(score100) {
    if (score100 >= 90) return "SB";
    if (score100 >= Number(state.config.kktp || 75)) return "B";
    if (score100 >= 61) return "C";
    return "PB";
  }

  function classifyDifficulty(pIndex) {
    if (pIndex > 0.7) return { label: "Mudah", badge: "bg-emerald-50 text-emerald-700 border-emerald-200" };
    if (pIndex >= 0.3) return { label: "Sedang", badge: "bg-amber-50 text-amber-700 border-amber-200" };
    return { label: "Sukar", badge: "bg-rose-50 text-rose-700 border-rose-200" };
  }

  function computeAnalytics() {
    const items = state.docData.soal || [];
    const totalMaxScore = items.reduce((s, it) => s + Math.max(1, Number(it.bobot) || 1), 0);
    const levelCounts = { PB: 0, C: 0, B: 0, SB: 0 };

    const studentRows = state.students.map((stu) => {
      const sObj = state.scoreMatrix[stu.id] || {};
      let rawTotal = 0;
      items.forEach((it) => {
        const maxS = Math.max(1, Number(it.bobot) || 1);
        const v = Number(sObj[it.id]);
        if (!Number.isNaN(v) && sObj[it.id] !== "" && sObj[it.id] !== undefined) {
          rawTotal += Math.max(0, Math.min(maxS, v));
        }
      });
      const finalScore = totalMaxScore > 0 ? Math.round((rawTotal / totalMaxScore) * 100) : 0;
      const level = classifyLevel(finalScore);
      const passed = finalScore >= Number(state.config.kktp || 75);
      levelCounts[level] += 1;
      return { id: stu.id, name: stu.name, rawTotal, finalScore, level, passed };
    });

    const totalStudents = studentRows.length;
    const passedCount = studentRows.filter((r) => r.passed).length;
    const classicalMasteryPct = totalStudents > 0 ? Math.round((passedCount / totalStudents) * 100) : 0;
    const averageScore = totalStudents > 0 ? Math.round(studentRows.reduce((s, r) => s + r.finalScore, 0) / totalStudents) : 0;

    const itemStats = items.map((it) => {
      const maxS = Math.max(1, Number(it.bobot) || 1);
      let sum = 0;
      let count = 0;
      state.students.forEach((stu) => {
        const raw = state.scoreMatrix[stu.id]?.[it.id];
        if (raw !== "" && raw !== undefined && !Number.isNaN(Number(raw))) {
          sum += Math.max(0, Math.min(maxS, Number(raw)));
          count += 1;
        }
      });
      const mean = count > 0 ? sum / count : 0;
      const pIndex = maxS > 0 ? mean / maxS : 0;
      return {
        ...it,
        mean: Number(mean.toFixed(2)),
        pIndex: Number(pIndex.toFixed(2)),
        difficulty: classifyDifficulty(pIndex)
      };
    });

    const tpMap = new Map();
    itemStats.forEach((ist) => {
      const tpKey = String(ist.tp_kode || ist.tp_id || "UMUM").trim();
      if (!tpMap.has(tpKey)) tpMap.set(tpKey, { tp_kode: tpKey, indikator: ist.indikator || "", count: 0, sumP: 0 });
      const entry = tpMap.get(tpKey);
      entry.count += 1;
      entry.sumP += ist.pIndex;
    });
    const tpStats = [...tpMap.values()].map((t) => {
      const pct = t.count > 0 ? Math.round((t.sumP / t.count) * 100) : 0;
      return { ...t, avgMasteryPct: pct, isWeak: pct < Number(state.config.kktp || 75) };
    });

    return { totalMaxScore, totalStudents, passedCount, classicalMasteryPct, averageScore, levelCounts, studentRows, itemStats, tpStats };
  }

  /* ------------------------------------------------------------------ */
  /* 4. GENERATE BERTAHAP ANTI-TIMEOUT (LANGKAH 3)                       */
  /* ------------------------------------------------------------------ */
  async function runStagedGeneration(retryStage = null) {
    if (state.isGenerating) return;

    const resolved = await resolveDefinitiveContext();
    if (!resolved.ok) {
      console.warn("[Asesmen] Validasi konteks gagal:", resolved.contextPayload, "Field kosong:", resolved.missing);
      toast(`Mohon lengkapi terlebih dahulu: ${resolved.missing.join(", ")}.`, "warning");
      return;
    }

    if (state.selectedTpIds.length === 0) {
      toast("Pilih minimal satu Tujuan Pembelajaran (TP) pada Langkah 2 terlebih dahulu.", "warning");
      return;
    }

    const lockedDocId = state.docId || genId("doc_asm");
    state.targetDocId = lockedDocId;
    state.docId = lockedDocId;

    const selectedTps = state.tpList.filter((t) => state.selectedTpIds.includes(t.id));
    let safeTitle = resolved.contextPayload.judul_asesmen;
    if (global.MejaGuruUI?.piiCheckAndScrub) {
      const pii = await global.MejaGuruUI.piiCheckAndScrub(safeTitle, state.classInfo?.id);
      if (!pii.proceed) return;
      safeTitle = pii.scrubbedText;
    }

    const totalItems = getTotalConfiguredItems();
    const abortCtrl = new AbortController();
    state.abortController = abortCtrl;
    state.isGenerating = true;
    state.failedStage = null;
    if (!retryStage) {
      state.stagedDraft = { kisi_kisi: [], soal_kunci: [], lkpd: "", kktp_rubric: null };
    }
    renderShell();

    const basePayload = {
      quality_mode: MODE_TO_API_QUALITY[state.config.ai_mode] || "balanced",
      context: {
        ...resolved.contextPayload,
        judul_asesmen: safeTitle
      },
      tujuan_pembelajaran: selectedTps.map((t) => ({
        tp_id: t.id,
        kode_tp: t.kode_tp || t.code || "",
        deskripsi_tp: t.tujuan_pembelajaran || t.description || t.title || "",
        materi_pokok: t.materi_pokok || t.title || ""
      })),
      komposisi_soal: {
        PG: { jumlah: Math.max(0, Number(state.config.counts.PG) || 0), bobot: Math.max(0, Number(state.config.weights.PG) || 1) },
        PGK_MCMA: { jumlah: Math.max(0, Number(state.config.counts.PGK_MCMA) || 0), bobot: Math.max(0, Number(state.config.weights.PGK_MCMA) || 2) },
        PGK_BS: { jumlah: Math.max(0, Number(state.config.counts.PGK_BS) || 0), bobot: Math.max(0, Number(state.config.weights.PGK_BS) || 2) },
        Isian: { jumlah: Math.max(0, Number(state.config.counts.ISIAN) || 0), bobot: Math.max(0, Number(state.config.weights.ISIAN) || 2) },
        Essay: { jumlah: Math.max(0, Number(state.config.counts.ESSAY) || 0), bobot: Math.max(0, Number(state.config.weights.ESSAY) || 4) }
      }
    };

    const callStage = async (stage, extra = {}) => {
      const res = await global.MejaGuruUI.safeFetchJson(
        "/api/generate-assessment",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...basePayload, stage, ...extra }),
          signal: abortCtrl.signal
        },
        55000
      );
      if (!res.ok || !res.data?.success) {
        throw new Error(res.data?.error?.message_ramah_guru || res.error || `Gagal pada tahap ${stage}.`);
      }
      return res.data.data || {};
    };

    try {
      // Tahap 1: Kisi-Kisi
      if (!retryStage || retryStage === "kisi_kisi") {
        state.progressText = "Tahap 1/3: Menyusun Kisi-Kisi...";
        state.progressPct = 20;
        renderWizardStep3();
        const data1 = await callStage("kisi_kisi");
        state.stagedDraft.kisi_kisi = Array.isArray(data1.kisi_kisi) ? data1.kisi_kisi : [];
      }

      // Tahap 2: Soal & Kunci (batch per 10 jika >= 15)
      if (!retryStage || retryStage === "kisi_kisi" || retryStage === "soal_kunci") {
        const kisiRef = state.stagedDraft.kisi_kisi;
        const needBatch = totalItems >= 15;
        state.stagedDraft.soal_kunci = [];
        if (needBatch) {
          const batches = Math.ceil(totalItems / 10);
          for (let b = 0; b < batches; b += 1) {
            const start = b * 10 + 1;
            const end = Math.min(totalItems, (b + 1) * 10);
            state.progressText = `Tahap 2/3: Menyusun Soal & Kunci (batch ${b + 1}/${batches})...`;
            state.progressPct = 40 + Math.round(((b + 1) / batches) * 30);
            renderWizardStep3();
            const dBatch = await callStage("soal_kunci", {
              kisi_kisi_ref: kisiRef,
              batch_range: { start, end }
            });
            if (Array.isArray(dBatch.soal)) state.stagedDraft.soal_kunci.push(...dBatch.soal);
          }
        } else {
          state.progressText = "Tahap 2/3: Menyusun Naskah Soal & Kunci...";
          state.progressPct = 60;
          renderWizardStep3();
          const d2 = await callStage("soal_kunci", { kisi_kisi_ref: kisiRef });
          state.stagedDraft.soal_kunci = Array.isArray(d2.soal) ? d2.soal : [];
        }
      }

      // Tahap 3: LKPD & Rubrik KKTP
      if (state.config.include_lkpd || state.config.include_kktp) {
        if (!retryStage || retryStage === "kisi_kisi" || retryStage === "soal_kunci" || retryStage === "lkpd_kktp") {
          state.progressText = "Tahap 3/3: Menyusun LKPD & Rubrik KKTP...";
          state.progressPct = 85;
          renderWizardStep3();
          const d3 = await callStage("lkpd_kktp");
          if (d3.lkpd && typeof d3.lkpd === "object") {
            const lines = [];
            if (d3.lkpd.judul) lines.push(d3.lkpd.judul);
            if (d3.lkpd.tujuan) lines.push(`Tujuan: ${d3.lkpd.tujuan}`);
            if (Array.isArray(d3.lkpd.alat_bahan) && d3.lkpd.alat_bahan.length) lines.push(`Alat & Bahan:\n- ${d3.lkpd.alat_bahan.join("\n- ")}`);
            if (Array.isArray(d3.lkpd.petunjuk) && d3.lkpd.petunjuk.length) lines.push(`Petunjuk:\n- ${d3.lkpd.petunjuk.join("\n- ")}`);
            if (Array.isArray(d3.lkpd.langkah_kerja) && d3.lkpd.langkah_kerja.length) lines.push(`Langkah Kerja:\n${d3.lkpd.langkah_kerja.map((l, i) => `${i + 1}. ${l}`).join("\n")}`);
            if (Array.isArray(d3.lkpd.pertanyaan_diskusi) && d3.lkpd.pertanyaan_diskusi.length) lines.push(`Pertanyaan Diskusi:\n${d3.lkpd.pertanyaan_diskusi.map((q, i) => `${i + 1}. ${q}`).join("\n")}`);
            state.stagedDraft.lkpd = lines.join("\n\n");
          } else {
            state.stagedDraft.lkpd = String(d3.lkpd || "");
          }
          if (Array.isArray(d3.rubrik_kktp) && d3.rubrik_kktp.length > 0) {
            const r = d3.rubrik_kktp[0];
            state.stagedDraft.kktp_rubric = {
              PB: r.perlu_bimbingan || "",
              C: r.cukup || "",
              B: r.baik || "",
              SB: r.sangat_baik || ""
            };
          } else {
            state.stagedDraft.kktp_rubric = d3.kktp_rubric || null;
          }
        }
      }

      state.progressText = "Selesai! Meninjau usulan sebelum diterapkan...";
      state.progressPct = 100;
      state.showPreviewModal = true;
    } catch (err) {
      if (err.name === "AbortError") {
        toast("Proses generate dibatalkan.", "warning");
      } else {
        state.failedStage = retryStage || (state.progressPct < 35 ? "kisi_kisi" : state.progressPct < 75 ? "soal_kunci" : "lkpd_kktp");
        toast(err.message || "Terjadi kendala saat menyusun asesmen.", "error");
      }
    } finally {
      state.isGenerating = false;
      state.abortController = null;
      renderShell();
    }
  }

  async function applyStagedDraft() {
    if (state.targetDocId !== state.docId) {
      toast("Dokumen aktif berubah. Dibatalkan demi keamanan data.", "warning");
      return;
    }
    pushSnapshot();
    state.docData.kisi_kisi = (state.stagedDraft.kisi_kisi || []).map((k, idx) => ({
      id: k.id || genId("kisi"),
      no: k.nomor_soal || k.no || idx + 1,
      tp_id: k.tp_id || state.selectedTpIds[0] || "",
      tp_kode: k.kode_tp || k.tp_kode || "",
      indikator: k.indikator_soal || k.indikator || "",
      level: k.level_kognitif || k.level || "L2",
      tipe: k.bentuk_soal || k.tipe || "PG",
      bobot: Number(k.bobot_skor || k.bobot) || 1
    }));
    state.docData.soal = (state.stagedDraft.soal_kunci || []).map((s, idx) => ({
      id: s.id || genId("q"),
      no: s.nomor_soal || s.no || idx + 1,
      tipe: s.bentuk_soal || s.tipe || "PG",
      tp_kode: s.tp_kode || "",
      indikator: s.indikator || "",
      stimulus: s.stimulus_opsional || s.stimulus || "",
      pertanyaan: s.pertanyaan || "",
      opsi: Array.isArray(s.opsi_pilihan)
        ? s.opsi_pilihan.map((o) => (typeof o === "object" ? o.teks || "" : String(o)))
        : Array.isArray(s.opsi)
        ? s.opsi
        : ["", "", "", ""],
      kunci: s.kunci_jawaban || s.kunci || "",
      pedoman: s.pedoman_penskoran || s.pedoman || "",
      bobot: Math.max(1, Number(s.bobot_skor || s.bobot) || state.config.weights[String(s.bentuk_soal || s.tipe || "PG").toUpperCase()] || 1)
    }));
    if (state.stagedDraft.lkpd) state.docData.lkpd = state.stagedDraft.lkpd;
    if (state.stagedDraft.kktp_rubric) state.docData.kktp_rubric = { ...state.docData.kktp_rubric, ...state.stagedDraft.kktp_rubric };

    state.showPreviewModal = false;
    state.mode = "editor";
    state.activeTab = "kisi";
    await persistDocumentNow();
    renderShell();
    toast("Usulan AI berhasil diterapkan ke 5 Sub-Tab Asesmen.", "success");
  }

  /* ------------------------------------------------------------------ */
  /* 5. EKSPOR EXCELJS (RUMUS DINAMIS) & DOCX MANDIRI (0 WATERMARK)      */
  /* ------------------------------------------------------------------ */
  async function exportAnalysisExcel() {
    if (!global.ExcelJS) {
      toast("Komponen ExcelJS belum siap.", "error");
      return;
    }
    const analytics = computeAnalytics();
    const items = state.docData.soal || [];
    const wb = new global.ExcelJS.Workbook();
    wb.creator = "";
    const ws = wb.addWorksheet("Analisis Nilai");

    ws.mergeCells(1, 1, 1, 5 + items.length);
    ws.getCell(1, 1).value = `ANALISIS NILAI & BUTIR SOAL — ${String(state.config.title || "").toUpperCase()}`;
    ws.getCell(1, 1).font = { bold: true, size: 13 };
    ws.getCell(1, 1).alignment = { horizontal: "center" };

    const hdr = ["No", "Nama Murid", ...items.map((it, i) => `S${i + 1} (${it.bobot})`), "Skor Total", "Nilai Akhir", "Status"];
    ws.getRow(3).values = hdr;
    ws.getRow(3).font = { bold: true };

    const maxScore = Math.max(1, analytics.totalMaxScore);
    const startColIdx = 3;
    const endColIdx = 2 + items.length;

    state.students.forEach((stu, rIdx) => {
      const rowNum = 4 + rIdx;
      const vals = [rIdx + 1, stu.name];
      items.forEach((it) => {
        const v = state.scoreMatrix[stu.id]?.[it.id];
        vals.push(v === "" || v === undefined ? 0 : Number(v));
      });
      const r = ws.addRow(vals);
      if (items.length > 0) {
        const startCol = ws.getColumn(startColIdx).letter;
        const endCol = ws.getColumn(endColIdx).letter;
        const totalCol = ws.getColumn(endColIdx + 1).letter;
        const finalCol = ws.getColumn(endColIdx + 2).letter;
        r.getCell(endColIdx + 1).value = { formula: `SUM(${startCol}${rowNum}:${endCol}${rowNum})` };
        r.getCell(endColIdx + 2).value = { formula: `ROUND((${totalCol}${rowNum}/${maxScore})*100,0)` };
        r.getCell(endColIdx + 3).value = { formula: `IF(${finalCol}${rowNum}>=${Number(state.config.kktp || 75)},"Tuntas","Remedial")` };
      }
    });

    if (state.students.length > 0 && items.length > 0) {
      const lastDataRow = 3 + state.students.length;
      const avgRow = ws.addRow(["", "Rata-Rata"]);
      for (let c = startColIdx; c <= endColIdx + 2; c += 1) {
        const ltr = ws.getColumn(c).letter;
        avgRow.getCell(c).value = { formula: `ROUND(AVERAGE(${ltr}4:${ltr}${lastDataRow}),2)` };
      }
      avgRow.font = { bold: true };
    }

    const buf = await wb.xlsx.writeBuffer();
    downloadBlob(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `Analisis_${sanitizeFilename(state.config.title)}.xlsx`);
    toast("File Excel Analisis Nilai berhasil diunduh.", "success");
  }

  async function exportAssessmentToDocx() {
    if (!global.docx || typeof global.saveAs !== "function") {
      toast("Komponen ekspor Word (docx.js) belum siap.", "error");
      return;
    }
    const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, HeadingLevel, PageBreak, Footer, PageNumber } = global.docx;

    const children = [
      new Paragraph({
        text: String(state.config.title || "INSTRUMEN ASESMEN").toUpperCase(),
        heading: HeadingLevel.HEADING_1,
        alignment: AlignmentType.CENTER,
        keepNext: true
      }),
      new Paragraph({
        text: `${state.schoolInfo?.name || ""} • ${state.subjectInfo?.name || ""} • ${state.classInfo?.name || ""}`,
        alignment: AlignmentType.CENTER,
        spacing: { after: 200 }
      })
    ];

    children.push(new Paragraph({ text: "A. NASKAH SOAL", heading: HeadingLevel.HEADING_2, keepNext: true, spacing: { before: 160, after: 100 } }));
    (state.docData.soal || []).forEach((s, i) => {
      children.push(
        new Paragraph({
          children: [
            new TextRun({ text: `${i + 1}. [${s.tipe}] `, bold: true }),
            new TextRun({ text: s.stimulus ? `${s.stimulus}\n` : "" }),
            new TextRun({ text: s.pertanyaan || "" })
          ],
          spacing: { after: 80 }
        })
      );
      if (Array.isArray(s.opsi) && (s.tipe === "PG" || s.tipe === "PGK_MCMA")) {
        s.opsi.forEach((opt, oi) => {
          if (opt) children.push(new Paragraph({ text: `   ${String.fromCharCode(65 + oi)}. ${opt}`, spacing: { after: 40 } }));
        });
      }
    });

    children.push(new Paragraph({ children: [new PageBreak()] }));
    children.push(new Paragraph({ text: "B. KUNCI JAWABAN & PEDOMAN PENSKORAN", heading: HeadingLevel.HEADING_2, keepNext: true, spacing: { after: 100 } }));

    const keyRows = [
      new TableRow({
        cantSplit: true,
        children: ["No", "Tipe", "Kunci Jawaban", "Pedoman Penskoran", "Bobot"].map(
          (t) => new TableCell({ children: [new Paragraph({ children: [new TextRun({ text: t, bold: true })] })] })
        )
      }),
      ...(state.docData.soal || []).map(
        (s, i) =>
          new TableRow({
            cantSplit: true,
            children: [String(i + 1), s.tipe, s.kunci || "-", s.pedoman || "-", String(s.bobot || 1)].map(
              (val) => new TableCell({ children: [new Paragraph({ text: val })] })
            )
          })
      )
    ];
    children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: keyRows }));

    children.push(new Paragraph({ text: "", spacing: { before: 300 } }));
    children.push(new Paragraph({ text: `${state.schoolInfo?.city ? `${state.schoolInfo.city}, ` : ""}${getTodayIndonesian()}`, alignment: AlignmentType.RIGHT, keepNext: true }));
    children.push(new Paragraph({ text: "Guru Kelas,", alignment: AlignmentType.RIGHT, keepNext: true, spacing: { after: 600 } }));
    children.push(new Paragraph({ children: [new TextRun({ text: state.teacherProfile?.name || "", bold: true, underline: {} })], alignment: AlignmentType.RIGHT }));

    const doc = new Document({
      sections: [
        {
          footers: {
            default: new Footer({
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [new TextRun("Halaman "), new TextRun({ children: [PageNumber.CURRENT] }), new TextRun(" dari "), new TextRun({ children: [PageNumber.TOTAL_PAGES] })]
                })
              ]
            })
          },
          children
        }
      ]
    });

    const blob = await Packer.toBlob(doc);
    downloadBlob(blob, `Asesmen_${sanitizeFilename(state.config.title)}.docx`);
    toast("Dokumen Word Asesmen (0 watermark) berhasil diunduh.", "success");
  }

  /* ------------------------------------------------------------------ */
  /* 6. RENDERING ANTARMUKA (#asm-view)                                  */
  /* ------------------------------------------------------------------ */
  function renderShell() {
    const mount = getMount();
    if (!mount) return;

    if (!state.classInfo) {
      mount.innerHTML = `
        <div class="text-center py-10 px-4 space-y-3 border border-dashed border-slate-300 rounded-2xl bg-white">
          <div class="text-3xl">📝</div>
          <h2 class="text-sm sm:text-base font-extrabold text-slate-900">Belum Ada Kelas Aktif</h2>
          <p class="text-xs text-slate-500 max-w-md mx-auto">Tambahkan kelas dan mata pelajaran terlebih dahulu agar Anda dapat menyusun asesmen dan menginput nilai.</p>
          <button type="button" data-asm-action="go-master" class="touch-target px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">Buka Profil &amp; Kelas</button>
        </div>`;
      return;
    }

    const modeCls = (m) =>
      state.mode === m
        ? "touch-target px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white shadow-sm"
        : "touch-target px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200";

    mount.innerHTML = `
      <div id="asm-container" class="space-y-4">
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="text-sm font-extrabold text-slate-900">${escapeHtml(state.config.title)}</div>
            <div class="text-[11px] text-slate-500">${escapeHtml(state.classInfo.name)} • ${escapeHtml(state.classInfo.fase || "Fase C")} • ${escapeHtml(state.subjectInfo?.name || "Pilih Mapel")}</div>
          </div>
          <div class="flex flex-wrap gap-1.5">
            <button type="button" data-asm-action="set-mode" data-asm-mode="wizard" class="${modeCls("wizard")}">Wizard Buat Asesmen</button>
            <button type="button" data-asm-action="set-mode" data-asm-mode="editor" class="${modeCls("editor")}">5 Sub-Tab Hasil &amp; Nilai</button>
            <button type="button" data-asm-action="export-docx" class="touch-target px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800">Unduh Word (.docx)</button>
          </div>
        </div>
        <div id="asm-panel-content" class="space-y-4"></div>
      </div>
      ${state.showPreviewModal ? renderPreviewModalHtml() : ""}`;

    if (state.mode === "wizard") {
      if (state.wizardStep === 1) renderWizardStep1();
      else if (state.wizardStep === 2) renderWizardStep2();
      else renderWizardStep3();
    } else {
      renderEditorTabs();
    }
  }

  function renderPreviewModalHtml() {
    return `
      <div class="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
        <div class="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full p-5 shadow-xl space-y-4 max-h-[85vh] overflow-y-auto">
          <h3 class="text-base font-extrabold text-slate-900">Preview Persetujuan Usulan AI</h3>
          <div class="grid grid-cols-2 gap-3 text-xs">
            <div class="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div class="font-bold text-slate-700 mb-1">Isi Saat Ini</div>
              <div>Kisi-Kisi: ${state.docData.kisi_kisi.length} baris</div>
              <div>Soal: ${state.docData.soal.length} butir</div>
            </div>
            <div class="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
              <div class="font-bold text-emerald-800 mb-1">Usulan AI Baru</div>
              <div>Kisi-Kisi: ${state.stagedDraft.kisi_kisi.length} baris</div>
              <div>Soal: ${state.stagedDraft.soal_kunci.length} butir</div>
            </div>
          </div>
          <div class="flex justify-end gap-2">
            <button type="button" data-asm-action="cancel-preview" class="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold">Tutup</button>
            <button type="button" data-asm-action="apply-preview" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">Terapkan ke Asesmen</button>
          </div>
        </div>
      </div>`;
  }

  function renderWizardStep1() {
    const panel = document.getElementById("asm-panel-content");
    if (!panel) return;
    if (!state.subjects.length) {
      panel.innerHTML = `
        <div class="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center space-y-3">
          <h3 class="text-sm font-extrabold text-slate-900">Belum Ada Mata Pelajaran</h3>
          <p class="text-xs text-slate-500">Tambahkan mata pelajaran untuk kelas ${escapeHtml(state.classInfo?.name)} terlebih dahulu.</p>
          <button type="button" data-asm-action="go-master" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold">Ke Profil &amp; Kelas</button>
        </div>`;
      return;
    }
    panel.innerHTML = `
      <section class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div class="text-xs font-bold text-indigo-700">LANGKAH 1 DARI 3 — PILIH MATA PELAJARAN</div>
        <div class="flex flex-wrap gap-2 text-xs">
          <span class="px-3 py-1 rounded-full bg-slate-100 font-semibold">${escapeHtml(state.classInfo.fase || "Fase C")}</span>
          <span class="px-3 py-1 rounded-full bg-slate-100 font-semibold">${escapeHtml(state.classInfo.name)}</span>
        </div>
        <select id="asm-wiz-subject" class="w-full max-w-md rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold">
          ${state.subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === state.selectedSubjectId ? "selected" : ""}>${escapeHtml(s.name)}</option>`).join("")}
        </select>
        <div>
          <button type="button" data-asm-action="wiz-next" class="touch-target px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">Lanjut ke Langkah 2 &rarr;</button>
        </div>
      </section>`;
  }

  function renderWizardStep2() {
    const panel = document.getElementById("asm-panel-content");
    if (!panel) return;
    const tpItems = state.tpList.length
      ? state.tpList.map((tp) => {
          const checked = state.selectedTpIds.includes(tp.id);
          return `
            <label class="flex items-start gap-2 p-2.5 rounded-xl border cursor-pointer ${checked ? "border-indigo-400 bg-indigo-50" : "border-slate-200 bg-slate-50"}">
              <input type="checkbox" data-asm-tp-check="${escapeHtml(tp.id)}" ${checked ? "checked" : ""} class="mt-0.5" />
              <div class="text-xs"><span class="font-bold text-indigo-800">${escapeHtml(tp.kode_tp || tp.code)}</span> — ${escapeHtml(tp.tujuan_pembelajaran || tp.description || tp.materi_pokok || tp.title)}</div>
            </label>`;
        }).join("")
      : `<div class="text-xs text-slate-400 italic">Belum ada TP tersimpan. Klik "+ Tambah TP Baru" di bawah.</div>`;

    panel.innerHTML = `
      <section class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-xs font-bold text-indigo-700">LANGKAH 2 DARI 3 — PILIH TP &amp; ATUR PAKET</div>
          <button type="button" data-asm-action="wiz-prev" class="text-xs font-semibold text-slate-600 hover:underline">&larr; Kembali</button>
        </div>
        <div class="space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-slate-800">Pilih Tujuan Pembelajaran (TP):</span>
            <button type="button" data-asm-action="add-new-tp" class="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold">+ Tambah TP Baru</button>
          </div>
          <div class="space-y-1.5 max-h-48 overflow-y-auto">${tpItems}</div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div><label class="font-bold block mb-1">Judul Asesmen</label><input id="asm-cfg-title" type="text" value="${escapeHtml(state.config.title)}" class="w-full rounded-xl border border-slate-300 px-3 py-2" /></div>
          <div><label class="font-bold block mb-1">Jenis</label><select id="asm-cfg-jenis" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2"><option value="Sumatif" ${state.config.jenis === "Sumatif" ? "selected" : ""}>Sumatif</option><option value="Formatif" ${state.config.jenis === "Formatif" ? "selected" : ""}>Formatif</option></select></div>
          <div><label class="font-bold block mb-1">Mode Kualitas AI</label><select id="asm-cfg-mode" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2"><option value="cepat" ${state.config.ai_mode === "cepat" ? "selected" : ""}>Cepat</option><option value="seimbang" ${state.config.ai_mode === "seimbang" ? "selected" : ""}>Seimbang</option><option value="mendalam" ${state.config.ai_mode === "mendalam" ? "selected" : ""}>Mendalam</option></select></div>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
          ${ITEM_TYPES.map((t) => `
            <div class="p-2 rounded-xl border border-slate-200 bg-slate-50">
              <div class="font-bold text-slate-700">${t.value}</div>
              <input type="number" min="0" max="30" data-asm-count="${t.value}" value="${state.config.counts[t.value] || 0}" class="w-full mt-1 rounded border border-slate-300 px-2 py-1 text-center font-bold" />
            </div>`).join("")}
        </div>
        <div class="flex flex-wrap gap-3 text-xs">
          <label><input type="checkbox" id="asm-chk-lkpd" ${state.config.include_lkpd ? "checked" : ""} /> LKPD</label>
          <label><input type="checkbox" id="asm-chk-kktp" ${state.config.include_kktp ? "checked" : ""} /> Rubrik KKTP 4 Tingkat</label>
        </div>
        <button type="button" data-asm-action="wiz-next" class="touch-target px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">Lanjut ke Generate (${getTotalConfiguredItems()} soal) &rarr;</button>
      </section>`;
  }

  function renderWizardStep3() {
    const panel = document.getElementById("asm-panel-content");
    if (!panel) return;
    panel.innerHTML = `
      <section class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div class="flex items-center justify-between">
          <div class="text-xs font-bold text-indigo-700">LANGKAH 3 DARI 3 — GENERATE BERTAHAP ANTI-TIMEOUT</div>
          <button type="button" data-asm-action="wiz-prev" ${state.isGenerating ? "disabled" : ""} class="text-xs font-semibold text-slate-600 hover:underline disabled:opacity-40">&larr; Kembali</button>
        </div>
        <div class="w-full bg-slate-100 rounded-full h-3 overflow-hidden">
          <div class="bg-indigo-600 h-3 transition-all duration-300" style="width:${state.progressPct}%"></div>
        </div>
        <div class="text-xs font-semibold text-slate-700">${escapeHtml(state.progressText || "Siap menyusun kisi-kisi, soal & kunci, serta LKPD/KKTP secara bertahap.")}</div>
        <div class="flex flex-wrap gap-2">
          ${!state.isGenerating
            ? `<button type="button" data-asm-action="start-generate" class="touch-target px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">Mulai Generate Bertahap</button>`
            : `<button type="button" data-asm-action="abort-generate" class="touch-target px-5 py-2.5 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700">Batal</button>`}
          ${state.failedStage ? `<button type="button" data-asm-action="retry-stage" class="touch-target px-4 py-2.5 rounded-xl bg-amber-500 text-white text-xs font-bold hover:bg-amber-600">Ulangi Tahap Ini (${escapeHtml(state.failedStage)})</button>` : ""}
        </div>
      </section>`;
  }

  function renderEditorTabs() {
    const panel = document.getElementById("asm-panel-content");
    if (!panel) return;
    const tabs = [
      { id: "kisi", label: "asm-tab-kisi · Kisi-Kisi" },
      { id: "soal", label: "asm-tab-soal · Soal & LKPD" },
      { id: "kunci", label: "asm-tab-kunci · Kunci & KKTP" },
      { id: "nilai", label: "asm-tab-nilai · Nilai & Analisis" },
      { id: "tindaklanjut", label: "asm-tab-tindaklanjut · Tindak Lanjut" }
    ];
    const analytics = computeAnalytics();
    let body = "";

    if (state.activeTab === "kisi") {
      body = `
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
          <div class="flex justify-between items-center">
            <h3 class="text-sm font-bold text-slate-900">Kisi-Kisi Terhubung TP (${state.docData.kisi_kisi.length} baris)</h3>
            <button type="button" data-asm-action="add-kisi" class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold">+ Tambah Baris</button>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-xs border-collapse">
              <thead class="bg-slate-50 border-y"><tr><th class="p-2">No</th><th class="p-2">Kode TP</th><th class="p-2">Indikator</th><th class="p-2">Tipe</th><th class="p-2">Bobot</th><th class="p-2"></th></tr></thead>
              <tbody>
                ${state.docData.kisi_kisi.map((k, i) => `
                  <tr class="border-b">
                    <td class="p-2 text-center">${i + 1}</td>
                    <td class="p-2"><input data-asm-kisi-idx="${i}" data-asm-field="tp_kode" value="${escapeHtml(k.tp_kode)}" class="w-20 border rounded px-1.5 py-1" /></td>
                    <td class="p-2"><input data-asm-kisi-idx="${i}" data-asm-field="indikator" value="${escapeHtml(k.indikator)}" class="w-full min-w-[200px] border rounded px-1.5 py-1" /></td>
                    <td class="p-2"><input data-asm-kisi-idx="${i}" data-asm-field="tipe" value="${escapeHtml(k.tipe)}" class="w-20 border rounded px-1.5 py-1" /></td>
                    <td class="p-2"><input type="number" data-asm-kisi-idx="${i}" data-asm-field="bobot" value="${Number(k.bobot) || 1}" class="w-12 border rounded px-1 py-1 text-center" /></td>
                    <td class="p-2 text-right"><button type="button" data-asm-action="del-kisi" data-asm-idx="${i}" class="text-rose-600 font-bold">×</button></td>
                  </tr>`).join("") || `<tr><td colspan="6" class="p-6 text-center text-slate-400">Belum ada kisi-kisi.</td></tr>`}
              </tbody>
            </table>
          </div>
        </div>`;
    } else if (state.activeTab === "soal") {
      body = `
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
          <div class="flex justify-between items-center">
            <h3 class="text-sm font-bold text-slate-900">Editor Butir Soal (${state.docData.soal.length} butir)</h3>
            <button type="button" data-asm-action="add-soal" class="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-bold">+ Tambah Soal</button>
          </div>
          ${state.docData.soal.map((s, i) => `
            <div class="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2 text-xs">
              <div class="flex justify-between items-center">
                <span class="font-extrabold">Soal #${i + 1} (${escapeHtml(s.tipe)})</span>
                <button type="button" data-asm-action="del-soal" data-asm-idx="${i}" class="text-rose-600 font-bold">Hapus</button>
              </div>
              <textarea data-asm-soal-idx="${i}" data-asm-field="pertanyaan" rows="2" placeholder="Pertanyaan..." class="w-full border rounded-lg px-2.5 py-1.5">${escapeHtml(s.pertanyaan)}</textarea>
            </div>`).join("") || `<div class="text-xs text-slate-400 text-center py-6">Belum ada butir soal.</div>`}
          <div class="pt-3 border-t space-y-1">
            <label class="text-xs font-bold text-slate-700">LKPD (Lembar Kerja Peserta Didik)</label>
            <textarea id="asm-lkpd-input" rows="4" class="w-full border rounded-xl px-3 py-2 text-xs">${escapeHtml(state.docData.lkpd || "")}</textarea>
          </div>
        </div>`;
    } else if (state.activeTab === "kunci") {
      body = `
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-4">
          <h3 class="text-sm font-bold text-slate-900">Kunci Jawaban, Pedoman &amp; Rubrik KKTP 4 Tingkat</h3>
          <div class="overflow-x-auto">
            <table class="w-full text-xs border-collapse">
              <thead class="bg-slate-50 border-y"><tr><th class="p-2">No</th><th class="p-2">Kunci</th><th class="p-2">Pedoman Penskoran</th><th class="p-2">Bobot</th></tr></thead>
              <tbody>
                ${state.docData.soal.map((s, i) => `
                  <tr class="border-b">
                    <td class="p-2 text-center font-bold">${i + 1}</td>
                    <td class="p-2"><input data-asm-soal-idx="${i}" data-asm-field="kunci" value="${escapeHtml(s.kunci)}" class="w-24 border rounded px-1.5 py-1" /></td>
                    <td class="p-2"><input data-asm-soal-idx="${i}" data-asm-field="pedoman" value="${escapeHtml(s.pedoman)}" class="w-full border rounded px-1.5 py-1" /></td>
                    <td class="p-2"><input type="number" data-asm-soal-idx="${i}" data-asm-field="bobot" value="${Number(s.bobot) || 1}" class="w-12 border rounded px-1 py-1 text-center" /></td>
                  </tr>`).join("")}
              </tbody>
            </table>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            ${KKTP_LEVELS.map((lv) => `
              <div class="p-3 rounded-xl border ${lv.badge} space-y-1">
                <div class="text-xs font-extrabold">${lv.code} — ${lv.label}</div>
                <textarea data-asm-kktp="${lv.code}" rows="2" class="w-full rounded border bg-white/90 text-slate-800 px-2 py-1 text-xs">${escapeHtml(state.docData.kktp_rubric[lv.code] || "")}</textarea>
              </div>`).join("")}
          </div>
        </div>`;
    } else if (state.activeTab === "nilai") {
      body = `
        <div class="space-y-4">
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div class="bg-white rounded-2xl border p-4"><div class="text-slate-500">Rata-Rata</div><div class="text-2xl font-extrabold">${analytics.averageScore}</div></div>
            <div class="bg-white rounded-2xl border p-4"><div class="text-slate-500">Ketuntasan Klasikal</div><div class="text-2xl font-extrabold text-emerald-700">${analytics.classicalMasteryPct}%</div></div>
            <div class="bg-white rounded-2xl border p-4"><div class="text-slate-500">PB / C</div><div class="text-2xl font-extrabold text-amber-600">${analytics.levelCounts.PB + analytics.levelCounts.C}</div></div>
            <div class="bg-white rounded-2xl border p-4"><div class="text-slate-500">B / SB</div><div class="text-2xl font-extrabold text-indigo-700">${analytics.levelCounts.B + analytics.levelCounts.SB}</div></div>
          </div>
          <div class="bg-white rounded-2xl border p-4 shadow-sm space-y-3">
            <div class="flex flex-wrap justify-between items-center gap-2">
              <h3 class="text-sm font-bold">Daftar Nilai Lokal (${state.students.length} murid)</h3>
              <button type="button" data-asm-action="export-xlsx" class="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700">Unduh Analisis Excel (.xlsx)</button>
            </div>
            <div class="overflow-x-auto">
              <table class="w-full text-xs border-collapse">
                <thead class="bg-slate-50 border-y">
                  <tr>
                    <th class="p-2 text-left">Nama Murid</th>
                    ${state.docData.soal.map((it, i) => `<th class="p-1.5 text-center">#${i + 1}</th>`).join("")}
                    <th class="p-2 text-center">Nilai</th>
                    <th class="p-2 text-center">Kat</th>
                  </tr>
                </thead>
                <tbody>
                  ${state.students.map((stu) => {
                    const row = analytics.studentRows.find((r) => r.id === stu.id);
                    return `
                      <tr class="border-b">
                        <td class="p-2 font-semibold">${escapeHtml(stu.name)}</td>
                        ${state.docData.soal.map((it) => `<td class="p-1 text-center"><input type="number" min="0" max="${it.bobot}" data-asm-score-stu="${escapeHtml(stu.id)}" data-asm-score-item="${escapeHtml(it.id)}" value="${escapeHtml(state.scoreMatrix[stu.id]?.[it.id] ?? "")}" class="w-11 border rounded text-center py-0.5" /></td>`).join("")}
                        <td class="p-2 text-center font-extrabold">${row ? row.finalScore : 0}</td>
                        <td class="p-2 text-center font-bold">${row ? row.level : "PB"}</td>
                      </tr>`;
                  }).join("") || `<tr><td colspan="${state.docData.soal.length + 3}" class="p-6 text-center text-slate-400">Belum ada murid di kelas ini.</td></tr>`}
                </tbody>
              </table>
            </div>
          </div>
          <div class="bg-white rounded-2xl border p-4 shadow-sm">
            <canvas id="asm-difficulty-chart" height="90"></canvas>
          </div>
        </div>`;
    } else if (state.activeTab === "tindaklanjut") {
      body = `
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
          <div class="flex flex-wrap justify-between items-center gap-2">
            <div>
              <h3 class="text-sm font-bold text-slate-900">Tindak Lanjut (Remedial &amp; Pengayaan)</h3>
              <p class="text-[11px] text-slate-500">Hanya mengirim jumlah murid per kategori (PB:${analytics.levelCounts.PB}, C:${analytics.levelCounts.C}, B:${analytics.levelCounts.B}, SB:${analytics.levelCounts.SB}) &amp; indikator TP lemah.</p>
            </div>
            <button type="button" data-asm-action="ai-remedial" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">Buat Saran Strategi dengan AI</button>
          </div>
          <textarea id="asm-remedial-area" rows="8" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs">${escapeHtml(state.docData.remedial_draft || "")}</textarea>
        </div>`;
    }

    panel.innerHTML = `
      <div class="flex gap-1.5 overflow-x-auto pb-1">
        ${tabs.map((t) => `<button type="button" data-asm-tab="${t.id}" class="shrink-0 px-3 py-2 rounded-xl text-xs font-bold ${state.activeTab === t.id ? "bg-indigo-600 text-white" : "bg-white border border-slate-200 text-slate-700"}">${escapeHtml(t.label)}</button>`).join("")}
      </div>
      ${body}`;

    if (state.activeTab === "nilai") renderChart(analytics);
  }

  function renderChart(analytics) {
    const canvas = document.getElementById("asm-difficulty-chart");
    if (!canvas || !global.Chart) return;
    if (state.chartInstance) {
      state.chartInstance.destroy();
      state.chartInstance = null;
    }
    state.chartInstance = new global.Chart(canvas, {
      type: "bar",
      data: {
        labels: analytics.itemStats.map((_, i) => `S${i + 1}`),
        datasets: [{
          label: "Indeks Kesukaran (p)",
          data: analytics.itemStats.map((it) => it.pIndex),
          backgroundColor: analytics.itemStats.map((it) => (it.pIndex > 0.7 ? "#10b981" : it.pIndex >= 0.3 ? "#f59e0b" : "#ef4444"))
        }]
      },
      options: { responsive: true, scales: { y: { min: 0, max: 1 } } }
    });
  }

  /* ------------------------------------------------------------------ */
  /* 7. DELEGASI EVENT TERISOLASI DI #asm-view                           */
  /* ------------------------------------------------------------------ */
  function bindEventsOnce() {
    if (state.initialized) return;
    const root = getViewRoot();
    if (!root) return;
    state.initialized = true;

    root.addEventListener("click", async (e) => {
      const tabBtn = e.target.closest("[data-asm-tab]");
      if (tabBtn) {
        state.activeTab = tabBtn.dataset.asmTab;
        renderEditorTabs();
        return;
      }

      const actBtn = e.target.closest("[data-asm-action]");
      if (!actBtn) return;
      const act = actBtn.dataset.asmAction;

      if (act === "go-master") {
        global.MejaGuruUI?.navigateTo?.("master-view", { returnTo: "asm-view" });
      } else if (act === "set-mode") {
        state.mode = actBtn.dataset.asmMode || "wizard";
        renderShell();
      } else if (act === "wiz-next") {
        if (state.wizardStep === 1) {
          const domSubj = document.getElementById("asm-wiz-subject");
          if (domSubj && domSubj.value) {
            state.selectedSubjectId = domSubj.value;
            state.context.subject_id = domSubj.value;
            await loadAllData();
          }
          const resolved = await resolveDefinitiveContext();
          if (!resolved.ok) {
            console.warn("[Asesmen] Validasi Langkah 1 gagal:", resolved.contextPayload, "Field kosong:", resolved.missing);
            toast(`Mohon lengkapi terlebih dahulu: ${resolved.missing.join(", ")}.`, "warning");
            return;
          }
        }
        state.wizardStep = Math.min(3, state.wizardStep + 1);
        renderShell();
      } else if (act === "wiz-prev") {
        state.wizardStep = Math.max(1, state.wizardStep - 1);
        renderShell();
      } else if (act === "add-new-tp") {
        const newTp = {
          id: genId("tp"),
          subject_id: state.selectedSubjectId,
          semester_id: state.context.semester_id,
          code: `TP ${state.tpList.length + 1}`,
          title: "Materi pokok",
          description: "Tujuan pembelajaran baru"
        };
        if (typeof global.AppStore.saveTP === "function") await global.AppStore.saveTP(newTp);
        state.tpList.push(normalizeTpForUI(newTp));
        state.selectedTpIds.push(newTp.id);
        renderWizardStep2();
        toast("TP baru ditambahkan & disinkronkan.", "success");
      } else if (act === "start-generate") {
        await runStagedGeneration(null);
      } else if (act === "abort-generate") {
        if (state.abortController) state.abortController.abort();
      } else if (act === "retry-stage") {
        await runStagedGeneration(state.failedStage);
      } else if (act === "cancel-preview") {
        state.showPreviewModal = false;
        renderShell();
      } else if (act === "apply-preview") {
        await applyStagedDraft();
      } else if (act === "add-kisi") {
        state.docData.kisi_kisi.push({ id: genId("kisi"), no: state.docData.kisi_kisi.length + 1, tp_kode: "TP 1", indikator: "", tipe: "PG", bobot: 1 });
        persistDocumentDebounced();
        renderEditorTabs();
      } else if (act === "del-kisi") {
        state.docData.kisi_kisi.splice(Number(actBtn.dataset.asmIdx), 1);
        persistDocumentDebounced();
        renderEditorTabs();
      } else if (act === "add-soal") {
        state.docData.soal.push({ id: genId("q"), no: state.docData.soal.length + 1, tipe: "PG", pertanyaan: "", opsi: ["", "", "", ""], kunci: "A", pedoman: "", bobot: 1 });
        persistDocumentDebounced();
        renderEditorTabs();
      } else if (act === "del-soal") {
        state.docData.soal.splice(Number(actBtn.dataset.asmIdx), 1);
        persistDocumentDebounced();
        renderEditorTabs();
      } else if (act === "export-xlsx") {
        await exportAnalysisExcel();
      } else if (act === "export-docx") {
        await exportAssessmentToDocx();
      } else if (act === "ai-remedial") {
        const analytics = computeAnalytics();
        const weakTps = analytics.tpStats.filter((t) => t.isWeak).map((t) => `${t.tp_kode} (${t.avgMasteryPct}%)`).join(", ");
        state.docData.remedial_draft = `PROGRAM REMEDIAL & PENGAYAAN — ${state.config.title}\n\n1. Remedial (PB: ${analytics.levelCounts.PB}, C: ${analytics.levelCounts.C} murid)\nFokus TP: ${weakTps || "Penguatan konsep inti"}\n\n2. Pengayaan (B: ${analytics.levelCounts.B}, SB: ${analytics.levelCounts.SB} murid)\nStrategi: Soal HOTS dan proyek mini.`;
        await persistDocumentNow();
        renderEditorTabs();
        toast("Saran strategi anonim berhasil dibuat.", "success");
      }
    });

    root.addEventListener("change", async (e) => {
      if (e.target.id === "asm-wiz-subject") {
        state.selectedSubjectId = e.target.value;
        state.context.subject_id = e.target.value;
        state.selectedTpIds = [];
        await loadAllData();
        renderShell();
      } else if (e.target.dataset?.asmTpCheck) {
        const id = e.target.dataset.asmTpCheck;
        if (e.target.checked) {
          if (!state.selectedTpIds.includes(id)) state.selectedTpIds.push(id);
        } else {
          state.selectedTpIds = state.selectedTpIds.filter((x) => x !== id);
        }
      } else if (e.target.dataset?.asmCount) {
        state.config.counts[e.target.dataset.asmCount] = Math.max(0, parseInt(e.target.value, 10) || 0);
        renderWizardStep2();
      } else if (e.target.id === "asm-cfg-title") {
        state.config.title = e.target.value;
      } else if (e.target.id === "asm-cfg-jenis") {
        state.config.jenis = e.target.value;
      } else if (e.target.id === "asm-cfg-mode") {
        state.config.ai_mode = e.target.value;
      } else if (e.target.id === "asm-chk-lkpd") {
        state.config.include_lkpd = e.target.checked;
      } else if (e.target.id === "asm-chk-kktp") {
        state.config.include_kktp = e.target.checked;
      } else if (e.target.dataset?.asmScoreStu && e.target.dataset?.asmScoreItem) {
        const stuId = e.target.dataset.asmScoreStu;
        const itemId = e.target.dataset.asmScoreItem;
        if (!state.scoreMatrix[stuId]) state.scoreMatrix[stuId] = {};
        state.scoreMatrix[stuId][itemId] = e.target.value === "" ? "" : Number(e.target.value);
        persistDocumentDebounced();
        renderEditorTabs();
      }
    });

    root.addEventListener("input", (e) => {
      if (e.target.dataset?.asmKisiIdx !== undefined && e.target.dataset?.asmField) {
        const idx = Number(e.target.dataset.asmKisiIdx);
        const f = e.target.dataset.asmField;
        if (state.docData.kisi_kisi[idx]) {
          state.docData.kisi_kisi[idx][f] = f === "bobot" ? Number(e.target.value) || 1 : e.target.value;
          persistDocumentDebounced();
        }
      } else if (e.target.dataset?.asmSoalIdx !== undefined && e.target.dataset?.asmField) {
        const idx = Number(e.target.dataset.asmSoalIdx);
        const f = e.target.dataset.asmField;
        if (state.docData.soal[idx]) {
          state.docData.soal[idx][f] = f === "bobot" ? Number(e.target.value) || 1 : e.target.value;
          persistDocumentDebounced();
        }
      } else if (e.target.dataset?.asmKktp) {
        state.docData.kktp_rubric[e.target.dataset.asmKktp] = e.target.value;
        persistDocumentDebounced();
      } else if (e.target.id === "asm-lkpd-input") {
        state.docData.lkpd = e.target.value;
        persistDocumentDebounced();
      } else if (e.target.id === "asm-remedial-area") {
        state.docData.remedial_draft = e.target.value;
        persistDocumentDebounced();
      }
    });

    if (global.EventBus && global.EventBus.EVENTS) {
      global.EventBus.on(
        global.EventBus.EVENTS.CONTEXT_CHANGED,
        async () => {
          await loadAllData();
          if (!getViewRoot()?.classList.contains("hidden")) renderShell();
        },
        OWNER_KEY
      );
      global.EventBus.on(
        global.EventBus.EVENTS.DATA_UPDATED,
        async (payload) => {
          const relevant = ["subjects", "curriculum_cp_tp", "students", "classes"];
          if (payload && relevant.includes(payload.entity)) {
            await loadAllData();
            if (!getViewRoot()?.classList.contains("hidden")) renderShell();
          }
        },
        OWNER_KEY
      );
    }
  }

  /* ------------------------------------------------------------------ */
  /* 8. API PUBLIK                                                       */
  /* ------------------------------------------------------------------ */
  async function open() {
    bindEventsOnce();
    await loadAllData();
    renderShell();
  }

  global.MejaGuruAssessment = Object.freeze({
    ITEM_TYPES,
    KKTP_LEVELS,
    open,
    render: renderShell,
    computeAnalytics,
    exportAnalysisExcel,
    exportAssessmentToDocx
  });
})(typeof window !== "undefined" ? window : globalThis);
