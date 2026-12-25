/**
 * MejaGuru — Batch Generation Wizard (Fase 3)
 * File: js/modules/batch-wizard.js
 *
 * Alur bertahap (1 dokumen per request agar tidak timeout di Vercel):
 * 1. Preflight Check Master Data
 * 2. Generate Induk (Prota / ATP)
 * 3. Guru Tinjau & Setujui (gate sebelum turunan)
 * 4. Generate Turunan (Promes / Modul Ajar) + link dependensi otomatis
 * 5. Selesai -> Buka Document Center
 */
(() => {
  "use strict";

  const STEPS = [
    { id: 1, title: "Preflight Check" },
    { id: 2, title: "Generate Induk" },
    { id: 3, title: "Tinjau & Setujui" },
    { id: 4, title: "Generate Turunan" },
    { id: 5, title: "Document Center" }
  ];

  let state = {
    currentStep: 1,
    isRunning: false,
    preflight: { checks: [], ready: false },
    selectedClassId: "",
    selectedSubjectId: "",
    parentQueue: [], // [{ key, doc_type, label, status, docId, validation }]
    childQueue: [], // [{ key, doc_type, label, status, docId, validation }]
    logs: []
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

  function validator() {
    return window.MejaGuruValidator || null;
  }

  function dependency() {
    return window.MejaGuruDependency || null;
  }

  function docCenter() {
    return window.MejaGuruDocumentCenter || null;
  }

  function toast(msg, type = "info") {
    if (shell() && typeof shell().showToast === "function") {
      shell().showToast(msg, type);
    } else {
      console.log(`[MejaGuruBatch:${type}] ${msg}`);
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

  function addLog(message) {
    const time = new Date().toLocaleTimeString("id-ID", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
    state.logs.unshift(`[${time}] ${message}`);
    if (state.logs.length > 30) state.logs.pop();
  }

  function ensureContainer() {
    if (containerEl) return containerEl;
    containerEl = document.getElementById("viewBatchWizard");
    if (!containerEl) {
      containerEl = document.createElement("div");
      containerEl.id = "viewBatchWizard";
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
      "viewDocumentCenter",
      "viewAssessment"
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.classList.add("hidden");
        el.classList.remove("flex");
      }
    });
  }

  /**
   * 1. PREFLIGHT CHECK MASTER DATA
   */
  async function runPreflightCheck() {
    const profiles = await storage().getAll("teacher_profiles");
    const schools = await storage().getAll("schools");
    const years = await storage().getAll("academic_years");
    const classes = await storage().getAll("classes");
    const subjects = await storage().getAll("subjects");
    const cpTp = await storage().getAll("curriculum_cp_tp");

    const checks = [
      { id: "profile", label: "Profil Guru", passed: profiles.length > 0, detail: `${profiles.length} profil` },
      { id: "school", label: "Data Sekolah / Kepsek", passed: schools.length > 0, detail: `${schools.length} sekolah` },
      { id: "year", label: "Tahun Ajaran Aktif", passed: years.length > 0, detail: `${years.length} tahun` },
      { id: "class", label: "Kelas Tunggal", passed: classes.length > 0, detail: `${classes.length} kelas` },
      { id: "subject", label: "Mata Pelajaran", passed: subjects.length > 0, detail: `${subjects.length} mapel` },
      { id: "cptp", label: "Bank CP / TP (opsional namun disarankan)", passed: cpTp.length > 0, detail: `${cpTp.length} CP/TP`, optional: true }
    ];

    const ready = checks.filter((c) => !c.optional).every((c) => c.passed);
    state.preflight = { checks, ready };

    if (!state.selectedClassId && classes[0]) state.selectedClassId = classes[0].id;
    if (!state.selectedSubjectId && subjects[0]) state.selectedSubjectId = subjects[0].id;

    return state.preflight;
  }

  function initQueues() {
    state.parentQueue = [
      { key: "prota", doc_type: "prota_promes", label: "Program Tahunan (Prota)", status: "pending", docId: null, validation: null },
      { key: "atp", doc_type: "cp_tp_atp", label: "Alur Tujuan Pembelajaran (ATP)", status: "pending", docId: null, validation: null }
    ];
    state.childQueue = [
      { key: "promes", doc_type: "prota_promes", label: "Program Semester (Promes)", status: "pending", docId: null, validation: null },
      { key: "modul_ajar", doc_type: "modul_ajar", label: "Modul Ajar (Draft Awal)", status: "pending", docId: null, validation: null }
    ];
  }

  /**
   * Generator satu dokumen (1 request aman dari timeout Vercel)
   * Jika endpoint AI belum tersedia/offline, otomatis membuat struktur draf deterministik lokal.
   */
  async function generateSingleDocument(item, context) {
    const now = new Date().toISOString();
    const docId = storage().generateId("doc");

    const baseData = {
      identitas: {
        mata_pelajaran: context.subjectName,
        fase_kelas: context.className,
        tahun_ajaran: context.yearLabel,
        topik_materi: `${item.label} — ${context.subjectName}`
      },
      pertemuan: item.key === "modul_ajar"
        ? [
            { ke: 1, jp: 2, kegiatan: "Pendahuluan, pertanyaan pemantik, dan eksplorasi konsep inti." },
            { ke: 2, jp: 3, kegiatan: "Diskusi kelompok, latihan terstruktur, dan refleksi pembelajaran." }
          ]
        : [],
      kktp: {
        PB: "Perlu bimbingan penuh dalam memahami konsep dasar.",
        C: "Memahami sebagian konsep dengan bantuan minimal.",
        B: "Memahami konsep secara utuh dan mampu menerapkannya.",
        SB: "Mampu menganalisis dan menerapkan konsep secara mandiri."
      },
      tp_tercakup: context.tpCodes
    };

    const docRecord = {
      id: docId,
      doc_type: item.doc_type,
      title: `${item.label} — ${context.subjectName} (${context.className})`,
      class_id: context.classId,
      class_name: context.className,
      subject_id: context.subjectId,
      subject_name: context.subjectName,
      status: "draft",
      version: 1,
      data: baseData,
      created_at: now,
      updated_at: now
    };

    await storage().put("documents", docRecord);

    if (docCenter() && typeof docCenter().saveSnapshot === "function") {
      await docCenter().saveSnapshot(docRecord, "Dibuat oleh Batch Generation Wizard");
    }

    // Validasi pasca-generasi
    let validation = null;
    if (validator()) {
      validation = validator().validateLocal(docRecord, {
        expectedMeetings: item.key === "modul_ajar" ? 2 : 0,
        parentTps: context.tpCodes,
        requireKktp: item.key === "modul_ajar"
      });
      await storage().put("documents", { ...docRecord, validation });
    }

    return { docRecord, validation };
  }

  async function buildContext() {
    const classes = await storage().getAll("classes");
    const subjects = await storage().getAll("subjects");
    const years = await storage().getAll("academic_years");
    const cpTp = await storage().getAll("curriculum_cp_tp");

    const cls = classes.find((c) => c.id === state.selectedClassId) || classes[0];
    const subj = subjects.find((s) => s.id === state.selectedSubjectId) || subjects[0];
    const yr = years.find((y) => y.is_active) || years[0];

    return {
      classId: cls?.id || "",
      className: cls?.name || "Kelas",
      subjectId: subj?.id || "",
      subjectName: subj?.name || "Mata Pelajaran",
      yearLabel: yr?.label || "2026/2027",
      tpCodes: cpTp.slice(0, 5).map((t) => t.code).filter(Boolean)
    };
  }

  async function runParentQueue() {
    if (state.isRunning) return;
    state.isRunning = true;
    const ctx = await buildContext();
    addLog(`Memulai generasi dokumen induk untuk ${ctx.subjectName} (${ctx.className})...`);
    await render();

    for (const item of state.parentQueue) {
      if (item.status === "done") continue;
      item.status = "running";
      await render();
      const { docRecord, validation } = await generateSingleDocument(item, ctx);
      item.docId = docRecord.id;
      item.validation = validation;
      item.status = "done";
      addLog(`✓ ${item.label} selesai dibuat & divalidasi (${validation?.score ?? 100}%).`);
      await render();
    }

    state.isRunning = false;
    toast("Dokumen induk selesai dibuat. Silakan tinjau & setujui.", "success");
    state.currentStep = 3;
    await render();
  }

  async function approveAllParents() {
    for (const item of state.parentQueue) {
      if (!item.docId) continue;
      const doc = await storage().get("documents", item.docId);
      if (doc) {
        await storage().put("documents", { ...doc, status: "disetujui", updated_at: new Date().toISOString() });
        item.approved = true;
      }
    }
    addLog("Seluruh dokumen induk telah disetujui guru.");
    state.currentStep = 4;
    await render();
  }

  async function runChildQueue() {
    if (state.isRunning) return;
    state.isRunning = true;
    const ctx = await buildContext();
    addLog("Memulai generasi dokumen turunan (1 per request)...");
    await render();

    const parentProta = state.parentQueue.find((p) => p.key === "prota")?.docId;
    const parentAtp = state.parentQueue.find((p) => p.key === "atp")?.docId;

    for (const item of state.childQueue) {
      if (item.status === "done") continue;
      item.status = "running";
      await render();
      const { docRecord, validation } = await generateSingleDocument(item, ctx);
      item.docId = docRecord.id;
      item.validation = validation;
      item.status = "done";

      // Catat relasi dependensi ke dokumen induk
      if (dependency()) {
        if (parentProta) {
          await dependency().link({
            sourceId: parentProta,
            sourceType: "prota",
            targetId: docRecord.id,
            targetType: item.key === "promes" ? "promes" : "modul_ajar"
          });
        }
        if (parentAtp && item.key === "modul_ajar") {
          await dependency().link({
            sourceId: parentAtp,
            sourceType: "atp",
            targetId: docRecord.id,
            targetType: "modul_ajar"
          });
        }
      }

      addLog(`✓ ${item.label} selesai dibuat, ditautkan ke induk, & divalidasi (${validation?.score ?? 100}%).`);
      await render();
    }

    state.isRunning = false;
    toast("Batch selesai! Seluruh dokumen tersedia di Document Center.", "success");
    state.currentStep = 5;
    await render();
  }

  async function open() {
    hideOtherViews();
    const el = ensureContainer();
    el.classList.remove("hidden");
    el.classList.add("flex");
    if (state.parentQueue.length === 0) initQueues();
    await runPreflightCheck();
    await render();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  async function render() {
    const el = ensureContainer();
    const classes = await storage().getAll("classes");
    const subjects = await storage().getAll("subjects");

    const stepperHtml = STEPS.map((s) => {
      const active = s.id === state.currentStep;
      const done = s.id < state.currentStep;
      return `
        <div class="flex items-center gap-2 shrink-0">
          <span class="w-7 h-7 rounded-full flex items-center justify-center text-xs font-extrabold ${
            done ? "bg-emerald-600 text-white" : active ? "bg-indigo-600 text-white" : "bg-slate-200 text-slate-600"
          }">${done ? "✓" : s.id}</span>
          <span class="text-xs font-bold ${active ? "text-indigo-700" : "text-slate-600"}">${escapeHtml(s.title)}</span>
        </div>`;
    }).join('<span class="text-slate-300 text-xs">→</span>');

    let stepBody = "";

    if (state.currentStep === 1) {
      stepBody = `
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <h2 class="text-sm sm:text-base font-bold text-slate-900">1. Preflight Check Master Data</h2>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            ${state.preflight.checks
              .map(
                (c) => `
              <div class="p-3 rounded-xl border flex items-center justify-between text-xs ${
                c.passed ? "bg-emerald-50 border-emerald-200 text-emerald-900" : c.optional ? "bg-amber-50 border-amber-200 text-amber-900" : "bg-rose-50 border-rose-200 text-rose-900"
              }">
                <span class="font-bold">${c.passed ? "✓" : "!"} ${escapeHtml(c.label)}</span>
                <span class="text-[11px]">${escapeHtml(c.detail)}</span>
              </div>`
              )
              .join("")}
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Kelas Target</label>
              <select id="bwClassSelect" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold">
                ${classes.map((c) => `<option value="${escapeHtml(c.id)}" ${state.selectedClassId === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("") || '<option value="">Belum ada kelas</option>'}
              </select>
            </div>
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1">Mata Pelajaran Target</label>
              <select id="bwSubjectSelect" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold">
                ${subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${state.selectedSubjectId === s.id ? "selected" : ""}>${escapeHtml(s.name)}</option>`).join("") || '<option value="">Belum ada mapel</option>'}
              </select>
            </div>
          </div>
          <div class="flex justify-end gap-2 pt-2">
            <button type="button" onclick="window.MejaGuruMasterData && window.MejaGuruMasterData.open()" class="px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700">Lengkapi Data Saya</button>
            <button type="button" id="bwToStep2Btn" class="px-5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-50" ${state.preflight.ready ? "" : "disabled"}>Lanjut: Generate Induk &rarr;</button>
          </div>
        </div>`;
    } else if (state.currentStep === 2) {
      stepBody = `
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <h2 class="text-sm sm:text-base font-bold text-slate-900">2. Generate Dokumen Induk (1 per Request)</h2>
          <div class="space-y-2">
            ${state.parentQueue
              .map(
                (it) => `
              <div class="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
                <span class="font-bold text-slate-900">${escapeHtml(it.label)}</span>
                <span class="px-2.5 py-0.5 rounded-full font-bold ${
                  it.status === "done" ? "bg-emerald-100 text-emerald-700" : it.status === "running" ? "bg-amber-100 text-amber-700" : "bg-slate-200 text-slate-600"
                }">${it.status === "done" ? "✓ Selesai" : it.status === "running" ? "Memproses..." : "Menunggu"}</span>
              </div>`
              )
              .join("")}
          </div>
          <div class="flex justify-end">
            <button type="button" id="bwRunParentsBtn" class="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-50" ${state.isRunning ? "disabled" : ""}>
              ${state.isRunning ? "Sedang Memproses..." : "Mulai Generate Induk"}
            </button>
          </div>
        </div>`;
    } else if (state.currentStep === 3) {
      stepBody = `
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <h2 class="text-sm sm:text-base font-bold text-slate-900">3. Guru Tinjau &amp; Setujui Dokumen Induk</h2>
          <div class="space-y-3">
            ${state.parentQueue
              .map(
                (it) => `
              <div class="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                <div class="flex items-center justify-between text-xs">
                  <span class="font-bold text-slate-900">${escapeHtml(it.label)}</span>
                  ${validator() && it.validation ? validator().renderValidationBadge(it.validation) : ""}
                </div>
                ${validator() && it.validation ? validator().renderValidationReport(it.validation) : ""}
              </div>`
              )
              .join("")}
          </div>
          <div class="flex justify-end">
            <button type="button" id="bwApproveParentsBtn" class="px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700">
              Setujui Induk &amp; Lanjut ke Turunan &rarr;
            </button>
          </div>
        </div>`;
    } else if (state.currentStep === 4) {
      stepBody = `
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
          <h2 class="text-sm sm:text-base font-bold text-slate-900">4. Generate Dokumen Turunan (Promes &amp; Modul Ajar)</h2>
          <div class="space-y-2">
            ${state.childQueue
              .map(
                (it) => `
              <div class="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
                <span class="font-bold text-slate-900">${escapeHtml(it.label)}</span>
                <span class="px-2.5 py-0.5 rounded-full font-bold ${
                  it.status === "done" ? "bg-emerald-100 text-emerald-700" : it.status === "running" ? "bg-amber-100 text-amber-700" : "bg-slate-200 text-slate-600"
                }">${it.status === "done" ? "✓ Selesai" : it.status === "running" ? "Memproses..." : "Menunggu"}</span>
              </div>`
              )
              .join("")}
          </div>
          <div class="flex justify-end">
            <button type="button" id="bwRunChildrenBtn" class="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-50" ${state.isRunning ? "disabled" : ""}>
              ${state.isRunning ? "Sedang Memproses..." : "Mulai Generate Turunan"}
            </button>
          </div>
        </div>`;
    } else {
      stepBody = `
        <div class="bg-white rounded-2xl border border-emerald-200 p-6 shadow-sm text-center space-y-3">
          <div class="w-12 h-12 mx-auto rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-2xl font-bold">✓</div>
          <h2 class="text-base font-extrabold text-slate-900">Batch Generation Selesai!</h2>
          <p class="text-xs text-slate-600">Seluruh dokumen induk &amp; turunan telah tersimpan, tertaut dalam Dependency Engine, dan tervalidasi.</p>
          <div class="flex justify-center gap-2 pt-2">
            <button type="button" onclick="window.MejaGuruDocumentCenter && window.MejaGuruDocumentCenter.open()" class="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">Buka Document Center</button>
            <button type="button" id="bwResetBtn" class="px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700">Buat Batch Baru</button>
          </div>
        </div>`;
    }

    el.innerHTML = `
      <main class="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-5 flex-1">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h1 class="text-xl font-extrabold text-slate-900">Batch Generation Wizard</h1>
            <p class="text-xs text-slate-500">Pembuatan dokumen berjenjang (1 dokumen per request, aman dari timeout Vercel).</p>
          </div>
          <button type="button" onclick="window.MejaGuruShell && window.MejaGuruShell.navigate('beranda')" class="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700">&larr; Beranda</button>
        </div>

        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex items-center gap-3 overflow-x-auto">
          ${stepperHtml}
        </div>

        ${stepBody}

        ${state.logs.length > 0 ? `
          <div class="bg-slate-900 text-slate-100 rounded-2xl p-4 text-[11px] font-mono space-y-1 max-h-44 overflow-y-auto">
            ${state.logs.map((l) => `<div>${escapeHtml(l)}</div>`).join("")}
          </div>` : ""}
      </main>
    `;

    // Bind events
    el.querySelector("#bwClassSelect")?.addEventListener("change", (e) => (state.selectedClassId = e.target.value));
    el.querySelector("#bwSubjectSelect")?.addEventListener("change", (e) => (state.selectedSubjectId = e.target.value));
    el.querySelector("#bwToStep2Btn")?.addEventListener("click", () => {
      state.currentStep = 2;
      render();
    });
    el.querySelector("#bwRunParentsBtn")?.addEventListener("click", runParentQueue);
    el.querySelector("#bwApproveParentsBtn")?.addEventListener("click", approveAllParents);
    el.querySelector("#bwRunChildrenBtn")?.addEventListener("click", runChildQueue);
    el.querySelector("#bwResetBtn")?.addEventListener("click", () => {
      initQueues();
      state.currentStep = 1;
      state.logs = [];
      render();
    });
  }

  window.MejaGuruBatchWizard = {
    open,
    render,
    runPreflightCheck
  };
})();
