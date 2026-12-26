/**
 * MejaGuru — Jurnal Mengajar Berbasis Konfirmasi Nyata & Pertemuan
 * File: journal.js
 * Global: window.MejaGuruJournal (alias: window.EduPlanJournal)
 *
 * Isolasi Penuh:
 * - Mount & delegasi event HANYA di dalam #jrn-view / #journalMount
 * - Namespace: awalan jrn- (`data-jrn-tab`, `data-jrn-action`)
 * - 100% berbasis ID tetap lewat window.AppStore & window.EventBus
 * - Tanpa akses langsung ke localStorage atau attendance.js
 * - ownerKey: "journal" pada EventBus.on(...)
 * - Lampiran foto terkompresi (canvas max lebar 1280px, JPEG 0.75) disimpan sebagai Blob
 * - Agregat H/S/I/A murni angka tanpa nama murid
 * - Tampilan cetak formal bebas watermark
 */
(function (global) {
  "use strict";

  const OWNER_KEY = "journal";
  const CONFIRM_STATUS = {
    belum_dikonfirmasi: {
      label: "Belum Dikonfirmasi",
      short: "Belum Dikonfirmasi",
      badgeClass: "bg-slate-100 text-slate-700 border-slate-300",
      btnActive: "bg-slate-700 text-white border-slate-800"
    },
    terlaksana_sesuai: {
      label: "Terlaksana Sesuai Rencana",
      short: "Sesuai Rencana",
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
      btnActive: "bg-emerald-600 text-white border-emerald-700"
    },
    terlaksana_sebagian: {
      label: "Terlaksana Sebagian / Diubah",
      short: "Sebagian / Diubah",
      badgeClass: "bg-amber-50 text-amber-700 border-amber-200",
      btnActive: "bg-amber-500 text-white border-amber-600"
    },
    ditunda: {
      label: "Ditunda",
      short: "Ditunda",
      badgeClass: "bg-orange-50 text-orange-700 border-orange-200",
      btnActive: "bg-orange-600 text-white border-orange-700"
    },
    libur_kosong: {
      label: "Libur / Jam Kosong",
      short: "Libur/Kosong",
      badgeClass: "bg-rose-50 text-rose-700 border-rose-200",
      btnActive: "bg-rose-600 text-white border-rose-700"
    }
  };

  const SPLIT_PRESETS = [
    { key: "2+3", label: "2+3 JP", parts: [2, 3] },
    { key: "3+3", label: "3+3 JP", parts: [3, 3] },
    { key: "2+2+2", label: "2+2+2 JP", parts: [2, 2, 2] }
  ];

  const MONTH_NAMES = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];
  const DAY_NAMES = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

  const state = {
    initialized: false,
    activeTab: "daily", // "daily" | "history"
    selectedDate: getTodayISO(),
    filterStatus: "ALL",
    context: {
      academic_year_id: "",
      semester_id: "",
      class_id: "",
      subject_id: ""
    },
    classInfo: null,
    subjectInfo: null,
    teacherProfile: null,
    schoolInfo: null,
    attendanceSummary: { H: 0, S: 0, I: 0, A: 0, total: 0 },
    weekPlan: null,
    linkedModule: null,
    meetingOptions: [], // [{ index, jp, label, activity_summary }]
    selectedMeetingIdx: 0,
    customSplitParts: null, // misal [2, 3] jika guru klik "Pecah Minggu Ini"
    entries: [], // seluruh journal_entries kelas/mapel aktif
    todayEntry: null, // entri tersimpan untuk tanggal aktif
    todayAttachments: [], // [{ id, file_name, objectUrl, size_bytes }]
    objectUrls: [],
    isPolishing: false
  };

  /* ------------------------------------------------------------------ */
  /* 1. UTILITAS DASAR                                                   */
  /* ------------------------------------------------------------------ */
  function getTodayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatDateID(iso) {
    if (!iso) return "-";
    const parts = String(iso).split("-");
    if (parts.length !== 3) return iso;
    const d = new Date(`${iso}T00:00:00`);
    const dayName = Number.isNaN(d.getTime()) ? "" : `${DAY_NAMES[d.getDay()]}, `;
    return `${dayName}${Number(parts[2])} ${MONTH_NAMES[Number(parts[1]) - 1] || ""} ${parts[0]}`;
  }

  function getWeekIndexInMonth(iso) {
    const day = Number(String(iso || getTodayISO()).slice(8, 10)) || 1;
    return Math.min(Math.max(Math.ceil(day / 7), 1), 5);
  }

  function getYearMonth(iso) {
    return String(iso || getTodayISO()).slice(0, 7);
  }

  function toast(msg, type = "info") {
    if (global.MejaGuruUI && typeof global.MejaGuruUI.toast === "function") {
      global.MejaGuruUI.toast(msg, type);
    } else {
      console.log(`[Jurnal][${type}]`, msg);
    }
  }

  async function confirmModal(opts) {
    if (global.MejaGuruUI && typeof global.MejaGuruUI.confirmModal === "function") {
      return global.MejaGuruUI.confirmModal(opts);
    }
    return false;
  }

  function getViewRoot() {
    return document.getElementById("jrn-view");
  }

  function getMount() {
    return document.getElementById("journalMount");
  }

  function revokeAllObjectUrls() {
    state.objectUrls.forEach((u) => {
      try { URL.revokeObjectURL(u); } catch {}
    });
    state.objectUrls = [];
  }

  function genId(prefix = "jrn") {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return `${prefix}_${global.crypto.randomUUID().slice(0, 8)}`;
    }
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  /* ------------------------------------------------------------------ */
  /* 2. KOMPRESI FOTO KE BLOB (MAX 1280px, JPEG 0.75)                    */
  /* ------------------------------------------------------------------ */
  async function compressImageToBlob(file, maxWidth = 1280, quality = 0.75) {
    return new Promise((resolve, reject) => {
      if (!file || !String(file.type || "").startsWith("image/")) {
        reject(new Error("File harus berupa gambar (JPG, PNG, atau WebP)."));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Gagal membaca file gambar."));
      reader.onload = (ev) => {
        const img = new Image();
        img.onerror = () => reject(new Error("Gambar tidak dapat dimuat."));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxWidth) {
            h = Math.round((h * maxWidth) / w);
            w = maxWidth;
          }
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                reject(new Error("Gagal mengompresi gambar."));
                return;
              }
              resolve({ blob, width: w, height: h, mimeType: "image/jpeg", sizeBytes: blob.size });
            },
            "image/jpeg",
            quality
          );
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  /* ------------------------------------------------------------------ */
  /* 3. PEMUATAN DATA BERBASIS ID VIA AppStore                           */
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
    state.classInfo = classes.find((c) => c.id === state.context.class_id) || null;
    if (!state.classInfo) {
      state.subjectInfo = null;
      return;
    }

    const subjects = await global.AppStore.getSubjectsByClass(state.classInfo.id);
    state.subjectInfo = subjects.find((s) => s.id === state.context.subject_id) || subjects[0] || null;
    if (state.subjectInfo && state.subjectInfo.id !== state.context.subject_id) {
      state.context.subject_id = state.subjectInfo.id;
    }

    // 1. Agregat H/S/I/A murni angka tanpa nama murid
    if (typeof global.AppStore.getAttendanceSummaryByDate === "function") {
      state.attendanceSummary = (await global.AppStore.getAttendanceSummaryByDate(state.classInfo.id, state.selectedDate)) || {
        H: 0, S: 0, I: 0, A: 0, total: 0
      };
    } else {
      state.attendanceSummary = { H: 0, S: 0, I: 0, A: 0, total: 0 };
    }

    // 2. Tarik daftar jurnal yang tersimpan
    if (typeof global.AppStore.getJournalEntries === "function") {
      const all = await global.AppStore.getJournalEntries({
        class_id: state.classInfo.id,
        subject_id: state.subjectInfo?.id || undefined
      });
      state.entries = Array.isArray(all) ? all : [];
    } else {
      state.entries = [];
    }

    state.todayEntry = state.entries.find(
      (e) => e.date === state.selectedDate && e.class_id === state.classInfo.id && (!state.subjectInfo || e.subject_id === state.subjectInfo.id)
    ) || null;

    // 3. Tarik rencana mingguan dari Kurikulum (window.MejaGuruCurriculum.getPlanByWeek)
    const ym = getYearMonth(state.selectedDate);
    const wIdx = getWeekIndexInMonth(state.selectedDate);
    if (state.subjectInfo && global.MejaGuruCurriculum && typeof global.MejaGuruCurriculum.getPlanByWeek === "function") {
      state.weekPlan = await global.MejaGuruCurriculum.getPlanByWeek(state.classInfo.id, state.subjectInfo.id, ym, wIdx);
    } else {
      state.weekPlan = null;
    }

    // 4. Tarik Modul Ajar tertaut berdasarkan tp_id
    const primaryTp = state.weekPlan?.plans?.[0] || null;
    if (primaryTp?.tp_id && typeof global.AppStore.getModuleByTP === "function") {
      state.linkedModule = await global.AppStore.getModuleByTP(primaryTp.tp_id);
    } else {
      state.linkedModule = null;
    }

    buildMeetingOptions(primaryTp);

    // 5. Muat lampiran foto untuk entri hari ini
    revokeAllObjectUrls();
    state.todayAttachments = [];
    if (state.todayEntry?.id && typeof global.AppStore.getAttachmentsByOwner === "function") {
      const atts = await global.AppStore.getAttachmentsByOwner("journal_entry", state.todayEntry.id);
      state.todayAttachments = (Array.isArray(atts) ? atts : []).map((a) => {
        let objectUrl = "";
        if (a.blob instanceof Blob) {
          objectUrl = URL.createObjectURL(a.blob);
          state.objectUrls.push(objectUrl);
        } else if (a.data_url) {
          objectUrl = a.data_url;
        }
        return { ...a, objectUrl };
      });
    }
  }

  function buildMeetingOptions(primaryTp) {
    const options = [];
    const meetingsFromModule = state.linkedModule?.data?.pengalaman_belajar;

    if (Array.isArray(meetingsFromModule) && meetingsFromModule.length > 0) {
      meetingsFromModule.forEach((m, i) => {
        const jpNum = parseInt(String(m.alokasi_waktu || "").match(/\d+/)?.[0] || "", 10) || 2;
        const summary = [m.kegiatan_awal, m.kegiatan_inti].filter(Boolean).join(" • ").slice(0, 140);
        options.push({
          index: i + 1,
          jp: jpNum,
          label: `Pertemuan ${m.pertemuan_ke || i + 1} (${jpNum} JP)`,
          activity_summary: summary || m.topik || primaryTp?.materi_pokok || "Kegiatan sesuai Modul Ajar"
        });
      });
    } else if (Array.isArray(state.customSplitParts) && state.customSplitParts.length > 0) {
      state.customSplitParts.forEach((jp, i) => {
        options.push({
          index: i + 1,
          jp,
          label: `Pertemuan ${i + 1} (${jp} JP)`,
          activity_summary: primaryTp?.materi_pokok
            ? `${primaryTp.materi_pokok} — bagian ${i + 1}`
            : `Pertemuan ke-${i + 1} (${jp} JP)`
        });
      });
    } else {
      const weekJp = Number(primaryTp?.jp_minggu_ini || state.subjectInfo?.jp_per_week) || 2;
      options.push({
        index: 1,
        jp: weekJp,
        label: `Pertemuan 1 (${weekJp} JP)`,
        activity_summary: primaryTp?.materi_pokok || "Kegiatan pembelajaran sesuai rencana"
      });
    }

    state.meetingOptions = options;
    if (state.todayEntry?.meeting_index) {
      state.selectedMeetingIdx = Math.max(0, Math.min(state.todayEntry.meeting_index - 1, options.length - 1));
    } else if (state.selectedMeetingIdx >= options.length) {
      state.selectedMeetingIdx = 0;
    }
  }

  function computeWeeklyProgress() {
    const ym = getYearMonth(state.selectedDate);
    const wIdx = getWeekIndexInMonth(state.selectedDate);
    const primaryTp = state.weekPlan?.plans?.[0] || null;
    const targetJp = Number(primaryTp?.jp_minggu_ini || state.subjectInfo?.jp_per_week) || 0;

    const doneJp = state.entries
      .filter((e) => {
        if (getYearMonth(e.date) !== ym) return false;
        if (getWeekIndexInMonth(e.date) !== wIdx) return false;
        return e.confirmation_status === "terlaksana_sesuai" || e.confirmation_status === "terlaksana_sebagian";
      })
      .reduce((sum, e) => sum + (Number(e.jp) || 0), 0);

    const remaining = Math.max(targetJp - doneJp, 0);
    return { targetJp, doneJp, remaining, weekIndex: wIdx };
  }

  /* ------------------------------------------------------------------ */
  /* 4. SIMPAN KONFIRMASI REALISASI & LAMPIRAN                           */
  /* ------------------------------------------------------------------ */
  async function saveConfirmation(status, notesText) {
    if (!global.AppStore || !state.classInfo) return;
    const opt = state.meetingOptions[state.selectedMeetingIdx] || { index: 1, jp: 2, activity_summary: "" };
    const primaryTp = state.weekPlan?.plans?.[0] || null;
    const now = new Date().toISOString();

    const record = {
      ...(state.todayEntry || {}),
      id: state.todayEntry?.id || genId("jrn"),
      date: state.selectedDate,
      academic_year_id: state.context.academic_year_id,
      semester_id: state.context.semester_id,
      class_id: state.classInfo.id,
      class_name: state.classInfo.name || "Kelas",
      subject_id: state.subjectInfo?.id || "",
      subject_name: state.subjectInfo?.name || "Mata Pelajaran",
      tp_id: primaryTp?.tp_id || state.todayEntry?.tp_id || "",
      tp_kode: primaryTp?.tp_kode || state.todayEntry?.tp_kode || "",
      module_id: state.linkedModule?.id || state.todayEntry?.module_id || "",
      meeting_index: opt.index,
      jp: Number(opt.jp) || 2,
      planned_material: state.todayEntry?.planned_material || opt.activity_summary || primaryTp?.materi_pokok || "",
      confirmation_status: status,
      realization_notes: String(notesText ?? state.todayEntry?.realization_notes ?? "").trim(),
      attendance_snapshot: {
        H: Number(state.attendanceSummary?.H) || 0,
        S: Number(state.attendanceSummary?.S) || 0,
        I: Number(state.attendanceSummary?.I) || 0,
        A: Number(state.attendanceSummary?.A) || 0
      },
      is_locked: status === "terlaksana_sesuai" || status === "terlaksana_sebagian",
      updated_at: now,
      created_at: state.todayEntry?.created_at || now
    };

    if (typeof global.AppStore.saveJournalEntry === "function") {
      await global.AppStore.saveJournalEntry(record);
    }
    state.todayEntry = record;
    await loadAllData();
    renderShell();
    toast(`Jurnal disimpan: ${CONFIRM_STATUS[status]?.label || status}.`, "success");
  }

  async function handlePhotoUpload(file) {
    if (!state.todayEntry?.id) {
      toast("Pilih status konfirmasi terlebih dahulu sebelum mengunggah foto.", "warning");
      return;
    }
    try {
      const comp = await compressImageToBlob(file, 1280, 0.75);
      if (typeof global.AppStore.saveAttachment === "function") {
        await global.AppStore.saveAttachment({
          id: genId("att"),
          owner_type: "journal_entry",
          owner_id: state.todayEntry.id,
          file_name: file.name || `foto_${Date.now()}.jpg`,
          mime_type: comp.mimeType,
          width: comp.width,
          height: comp.height,
          size_bytes: comp.sizeBytes,
          blob: comp.blob,
          created_at: new Date().toISOString()
        });
      }
      await loadAllData();
      renderShell();
      toast(`Foto terkompresi (${Math.round(comp.sizeBytes / 1024)} KB) berhasil dilampirkan.`, "success");
    } catch (err) {
      toast(err?.message || "Gagal memproses foto.", "error");
    }
  }

  async function polishNotesWithAI() {
    const ta = document.getElementById("jrn-notes-input");
    const raw = String(ta?.value || "").trim();
    if (!raw) {
      toast("Tuliskan catatan singkat terlebih dahulu sebelum dirapikan.", "warning");
      return;
    }

    let safeText = raw;
    if (global.MejaGuruUI?.piiCheckAndScrub) {
      const pii = await global.MejaGuruUI.piiCheckAndScrub(raw, state.classInfo?.id);
      if (!pii.proceed) return;
      safeText = pii.scrubbedText;
    }

    state.isPolishing = true;
    const btn = document.getElementById("jrn-btn-polish");
    if (btn) { btn.disabled = true; btn.textContent = "Merapikan..."; }

    try {
      const res = global.MejaGuruUI?.safeFetchJson
        ? await global.MejaGuruUI.safeFetchJson("/api/polish-journal", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              text: safeText,
              subject_name: state.subjectInfo?.name || "",
              class_name: state.classInfo?.name || ""
            })
          })
        : { ok: false, error: "Komponen jaringan belum siap." };

      if (!res.ok || !res.data?.success) {
        toast(res.error || "Gagal merapikan bahasa catatan.", "error");
        return;
      }

      const polished = String(res.data.polished_text || res.data.text || "").trim();
      if (polished && ta) {
        ta.value = polished;
        toast("Bahasa catatan berhasil dirapikan. Jangan lupa klik status untuk menyimpan.", "success");
      }
    } finally {
      state.isPolishing = false;
      if (btn) { btn.disabled = false; btn.textContent = "Rapikan Bahasa dengan AI"; }
    }
  }

  /* ------------------------------------------------------------------ */
  /* 5. RENDERING ANTARMUKA (#jrn-view)                                  */
  /* ------------------------------------------------------------------ */
  function renderSmartEmpty(mount) {
    mount.innerHTML = `
      <div class="text-center py-10 px-4 space-y-3 border border-dashed border-slate-300 rounded-2xl bg-white">
        <div class="text-3xl">📓</div>
        <h2 class="text-sm sm:text-base font-extrabold text-slate-900">Belum Ada Kelas Aktif</h2>
        <p class="text-xs text-slate-500 max-w-md mx-auto">Buat kelas dan mata pelajaran terlebih dahulu agar Anda dapat mencatat jurnal harian mengajar.</p>
        <button type="button" data-jrn-action="go-master" class="touch-target px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 transition">Buka Profil &amp; Kelas</button>
      </div>`;
  }

  function renderShell() {
    const mount = getMount();
    if (!mount) return;
    if (!state.classInfo) {
      renderSmartEmpty(mount);
      return;
    }

    const tabCls = (t) =>
      state.activeTab === t
        ? "touch-target px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white shadow-sm transition"
        : "touch-target px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition";

    mount.innerHTML = `
      <div id="jrn-container" class="space-y-4">
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3 no-print">
          <div>
            <div class="text-sm font-extrabold text-slate-900">${escapeHtml(state.subjectInfo?.name || "Semua Mapel")} <span class="text-xs font-semibold text-slate-500">• ${escapeHtml(state.classInfo.name)}</span></div>
            <div class="text-[11px] text-slate-500">Jurnal yang sudah dikonfirmasi terlaksana tidak berubah otomatis saat Modul Ajar diedit.</div>
          </div>
          <div class="flex flex-wrap gap-1.5" role="tablist">
            <button type="button" role="tab" data-jrn-tab="daily" class="${tabCls("daily")}">Jurnal Hari Ini</button>
            <button type="button" role="tab" data-jrn-tab="history" class="${tabCls("history")}">Riwayat &amp; Cetak</button>
          </div>
        </div>
        <div id="jrn-panel-content" class="space-y-4"></div>
      </div>`;

    if (state.activeTab === "daily") renderDailyPanel();
    else renderHistoryPanel();
  }

  function renderDailyPanel() {
    const panel = document.getElementById("jrn-panel-content");
    if (!panel) return;

    const entry = state.todayEntry;
    const statusKey = entry?.confirmation_status || "belum_dikonfirmasi";
    const stMeta = CONFIRM_STATUS[statusKey] || CONFIRM_STATUS.belum_dikonfirmasi;
    const progress = computeWeeklyProgress();
    const att = state.attendanceSummary || { H: 0, S: 0, I: 0, A: 0, total: 0 };
    const selectedOpt = state.meetingOptions[state.selectedMeetingIdx] || state.meetingOptions[0];
    const primaryTp = state.weekPlan?.plans?.[0] || null;

    const meetingSelectHtml = state.meetingOptions
      .map((o, i) => `<option value="${i}" ${i === state.selectedMeetingIdx ? "selected" : ""}>${escapeHtml(o.label)}</option>`)
      .join("");

    const splitBtnsHtml = !state.linkedModule
      ? `
        <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span class="text-slate-500 font-semibold">Pecah Minggu Ini:</span>
          ${SPLIT_PRESETS.map((p) => `<button type="button" data-jrn-action="apply-split" data-jrn-split="${p.key}" class="px-2.5 py-1 rounded-lg border border-slate-300 bg-slate-50 font-bold text-slate-700 hover:bg-indigo-50 hover:border-indigo-300">${p.label}</button>`).join("")}
        </div>`
      : "";

    panel.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <label for="jrn-date-input" class="text-xs font-bold text-slate-700">Tanggal:</label>
          <input id="jrn-date-input" type="date" value="${escapeHtml(state.selectedDate)}" class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold" />
        </div>
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <span class="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 font-bold text-emerald-800">H: ${att.H}</span>
          <span class="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 font-bold text-amber-800">S: ${att.S}</span>
          <span class="px-2.5 py-1 rounded-lg bg-sky-50 border border-sky-200 font-bold text-sky-800">I: ${att.I}</span>
          <span class="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 font-bold text-rose-800">A: ${att.A}</span>
        </div>
      </div>

      ${progress.targetJp > 0 ? `
      <div class="rounded-xl bg-indigo-50 border border-indigo-200 px-4 py-2.5 text-xs font-semibold text-indigo-800 flex flex-wrap items-center justify-between gap-2">
        <span>Progres Minggu ke-${progress.weekIndex}: <strong>${progress.doneJp} / ${progress.targetJp} JP</strong> sudah tercatat — sisa <strong>${progress.remaining} JP</strong></span>
        ${primaryTp?.tp_kode ? `<span class="px-2 py-0.5 rounded-full bg-white border border-indigo-200 text-[10px] font-bold">${escapeHtml(primaryTp.tp_kode)}</span>` : ""}
      </div>` : ""}

      <article class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div class="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${stMeta.badgeClass}">${escapeHtml(stMeta.label)}</span>
              ${entry?.is_locked ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">Terkunci dari edit otomatis</span>` : ""}
            </div>
            <h2 class="text-sm sm:text-base font-extrabold text-slate-900">${escapeHtml(formatDateID(state.selectedDate))}</h2>
          </div>
          <div class="flex items-center gap-2">
            <label for="jrn-meeting-select" class="text-xs font-bold text-slate-600">Pilih Pertemuan:</label>
            <select id="jrn-meeting-select" class="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-800">${meetingSelectHtml}</select>
          </div>
        </div>

        ${splitBtnsHtml}

        <div class="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 leading-relaxed">
          <div class="font-bold text-slate-900 mb-0.5">Rencana Kegiatan (${escapeHtml(selectedOpt?.label || "Pertemuan 1")}):</div>
          <div>${escapeHtml(entry?.planned_material || selectedOpt?.activity_summary || "Belum ada rencana TP pada minggu ini.")}</div>
        </div>

        <div class="space-y-2">
          <label for="jrn-notes-input" class="block text-xs font-bold text-slate-700">Catatan Realisasi, Kendala, atau Refleksi Guru</label>
          <textarea id="jrn-notes-input" rows="3" placeholder="Tuliskan kegiatan yang benar-benar terlaksana di kelas..." class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs leading-relaxed">${escapeHtml(entry?.realization_notes || "")}</textarea>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <button type="button" id="jrn-btn-polish" data-jrn-action="polish-ai" class="px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-xs font-bold text-indigo-700 hover:bg-indigo-100">Rapikan Bahasa dengan AI</button>
            <label class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer">
              <span>📷 Unggah Foto (max 1280px)</span>
              <input id="jrn-photo-input" type="file" accept="image/*" class="hidden" />
            </label>
          </div>
        </div>

        ${state.todayAttachments.length > 0 ? `
        <div class="flex flex-wrap gap-2 pt-1">
          ${state.todayAttachments.map((a) => `<img src="${escapeHtml(a.objectUrl)}" alt="${escapeHtml(a.file_name || "Foto")}" class="w-24 h-24 object-cover rounded-xl border border-slate-200" />`).join("")}
        </div>` : ""}

        <div class="space-y-2 pt-3 border-t border-slate-100">
          <div class="text-xs font-bold text-slate-700">Konfirmasi Realisasi Mengajar (Wajib Pilih Salah Satu):</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            <button type="button" data-jrn-action="confirm-status" data-jrn-status="terlaksana_sesuai" class="touch-target px-3 py-2 rounded-xl border text-xs font-bold transition ${statusKey === "terlaksana_sesuai" ? CONFIRM_STATUS.terlaksana_sesuai.btnActive : "bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100"}">Terlaksana Sesuai Rencana</button>
            <button type="button" data-jrn-action="confirm-status" data-jrn-status="terlaksana_sebagian" class="touch-target px-3 py-2 rounded-xl border text-xs font-bold transition ${statusKey === "terlaksana_sebagian" ? CONFIRM_STATUS.terlaksana_sebagian.btnActive : "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"}">Terlaksana Sebagian / Diubah</button>
            <button type="button" data-jrn-action="confirm-status" data-jrn-status="ditunda" class="touch-target px-3 py-2 rounded-xl border text-xs font-bold transition ${statusKey === "ditunda" ? CONFIRM_STATUS.ditunda.btnActive : "bg-orange-50 text-orange-800 border-orange-200 hover:bg-orange-100"}">Ditunda</button>
            <button type="button" data-jrn-action="confirm-status" data-jrn-status="libur_kosong" class="touch-target px-3 py-2 rounded-xl border text-xs font-bold transition ${statusKey === "libur_kosong" ? CONFIRM_STATUS.libur_kosong.btnActive : "bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100"}">Libur / Jam Kosong</button>
          </div>
        </div>
      </article>`;
  }

  function renderHistoryPanel() {
    const panel = document.getElementById("jrn-panel-content");
    if (!panel) return;
    const filtered = state.entries
      .filter((e) => state.filterStatus === "ALL" || e.confirmation_status === state.filterStatus)
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));

    const rowsHtml = filtered.length
      ? filtered.map((e) => {
          const st = CONFIRM_STATUS[e.confirmation_status] || CONFIRM_STATUS.belum_dikonfirmasi;
          const snap = e.attendance_snapshot || { H: 0, S: 0, I: 0, A: 0 };
          return `
            <tr class="border-b border-slate-100">
              <td class="px-3 py-2 text-xs whitespace-nowrap font-semibold">${escapeHtml(e.date)}</td>
              <td class="px-3 py-2 text-xs">${escapeHtml(e.subject_name || "-")} <span class="text-slate-400">• P${e.meeting_index || 1} (${e.jp || 2} JP)</span></td>
              <td class="px-3 py-2 text-xs text-slate-600">${escapeHtml(e.realization_notes || e.planned_material || "-")}</td>
              <td class="px-3 py-2 text-xs text-center whitespace-nowrap">H:${snap.H} S:${snap.S} I:${snap.I} A:${snap.A}</td>
              <td class="px-3 py-2 text-xs"><span class="px-2 py-0.5 rounded-full border text-[10px] font-bold ${st.badgeClass}">${escapeHtml(st.short)}</span></td>
              <td class="px-3 py-2 text-right no-print">
                <button type="button" data-jrn-action="delete-entry" data-jrn-id="${escapeHtml(e.id)}" class="px-2 py-1 rounded-lg border border-rose-200 text-[11px] font-bold text-rose-700 hover:bg-rose-50">Hapus</button>
              </td>
            </tr>`;
        }).join("")
      : `<tr><td colspan="6" class="px-4 py-8 text-center text-xs text-slate-400">Belum ada riwayat jurnal tersimpan.</td></tr>`;

    panel.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-2 no-print">
        <select id="jrn-filter-status" class="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold">
          <option value="ALL" ${state.filterStatus === "ALL" ? "selected" : ""}>Semua Status</option>
          ${Object.entries(CONFIRM_STATUS).map(([k, v]) => `<option value="${k}" ${state.filterStatus === k ? "selected" : ""}>${escapeHtml(v.label)}</option>`).join("")}
        </select>
        <button type="button" data-jrn-action="print-history" class="touch-target px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800">Cetak Jurnal Formal</button>
      </div>

      <section class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm print-break-avoid">
        <div class="text-center border-b-2 border-slate-900 pb-3 mb-4">
          <h2 class="text-sm sm:text-base font-extrabold uppercase text-slate-900">Jurnal Harian Mengajar</h2>
          <div class="text-xs text-slate-600">${escapeHtml(state.schoolInfo?.name || "")} • ${escapeHtml(state.classInfo?.name || "")}</div>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left border-collapse">
            <thead class="bg-slate-50 border-y border-slate-200 text-[11px] text-slate-600">
              <tr>
                <th class="px-3 py-2">Tanggal</th>
                <th class="px-3 py-2">Mapel &amp; Pertemuan</th>
                <th class="px-3 py-2">Kegiatan / Realisasi</th>
                <th class="px-3 py-2 text-center">Absensi</th>
                <th class="px-3 py-2">Status</th>
                <th class="px-3 py-2 text-right no-print">Aksi</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
        <div class="grid grid-cols-2 gap-8 text-center text-xs pt-8">
          <div><div>Mengetahui,</div><div class="font-semibold">Kepala Sekolah</div><div class="h-12"></div><div class="font-bold underline">${escapeHtml(state.schoolInfo?.principal_name || "")}</div></div>
          <div><div>${escapeHtml(state.schoolInfo?.city ? `${state.schoolInfo.city}, ` : "")}${escapeHtml(formatDateID(getTodayISO()))}</div><div class="font-semibold">Guru Kelas</div><div class="h-12"></div><div class="font-bold underline">${escapeHtml(state.teacherProfile?.name || "")}</div></div>
        </div>
      </section>`;
  }

  /* ------------------------------------------------------------------ */
  /* 6. DELEGASI EVENT TERISOLASI DI #jrn-view                           */
  /* ------------------------------------------------------------------ */
  function bindEventsOnce() {
    if (state.initialized) return;
    const root = getViewRoot();
    if (!root) return;
    state.initialized = true;

    root.addEventListener("click", async (e) => {
      const tabBtn = e.target.closest("[data-jrn-tab]");
      if (tabBtn) {
        const t = tabBtn.dataset.jrnTab;
        if (t === "daily" || t === "history") {
          state.activeTab = t;
          renderShell();
        }
        return;
      }

      const actBtn = e.target.closest("[data-jrn-action]");
      if (!actBtn) return;
      const act = actBtn.dataset.jrnAction;

      if (act === "go-master") {
        global.MejaGuruUI?.navigateTo?.("master-view", { returnTo: "jrn-view" });
      } else if (act === "apply-split") {
        const preset = SPLIT_PRESETS.find((p) => p.key === actBtn.dataset.jrnSplit);
        if (!preset) return;
        state.customSplitParts = [...preset.parts];
        state.selectedMeetingIdx = 0;
        buildMeetingOptions(state.weekPlan?.plans?.[0] || null);
        renderDailyPanel();
        toast(`Rencana minggu ini dipecah menjadi ${preset.label}.`, "success");
      } else if (act === "confirm-status") {
        const status = actBtn.dataset.jrnStatus;
        const notes = document.getElementById("jrn-notes-input")?.value || "";
        await saveConfirmation(status, notes);
      } else if (act === "polish-ai") {
        await polishNotesWithAI();
      } else if (act === "print-history") {
        global.print();
      } else if (act === "delete-entry") {
        const id = actBtn.dataset.jrnId;
        const ok = await confirmModal({
          title: "Hapus Entri Jurnal?",
          body: "Catatan jurnal ini akan dihapus permanen dari perangkat Anda.",
          confirmText: "Ya, Hapus",
          danger: true
        });
        if (ok && typeof global.AppStore.deleteJournalEntry === "function") {
          await global.AppStore.deleteJournalEntry(id);
          await loadAllData();
          renderShell();
          toast("Entri jurnal dihapus.", "success");
        }
      }
    });

    root.addEventListener("change", async (e) => {
      if (e.target.id === "jrn-date-input") {
        state.selectedDate = e.target.value || getTodayISO();
        state.customSplitParts = null;
        await loadAllData();
        renderShell();
      } else if (e.target.id === "jrn-meeting-select") {
        state.selectedMeetingIdx = parseInt(e.target.value, 10) || 0;
        renderDailyPanel();
      } else if (e.target.id === "jrn-filter-status") {
        state.filterStatus = e.target.value || "ALL";
        renderHistoryPanel();
      } else if (e.target.id === "jrn-photo-input") {
        const file = e.target.files?.[0];
        if (file) await handlePhotoUpload(file);
        e.target.value = "";
      }
    });

    if (global.EventBus && global.EventBus.EVENTS) {
      global.EventBus.on(
        global.EventBus.EVENTS.CONTEXT_CHANGED,
        async () => {
          state.customSplitParts = null;
          await loadAllData();
          if (!getViewRoot()?.classList.contains("hidden")) renderShell();
        },
        OWNER_KEY
      );
      global.EventBus.on(
        global.EventBus.EVENTS.DATA_UPDATED,
        async (payload) => {
          const relevant = ["classes", "subjects", "attendance_records", "curriculum_cp_tp", "documents", "schools", "teacher_profiles"];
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
  /* 7. API PUBLIK                                                       */
  /* ------------------------------------------------------------------ */
  async function open(dateStr) {
    if (dateStr) state.selectedDate = dateStr;
    bindEventsOnce();
    await loadAllData();
    renderShell();
  }

  global.MejaGuruJournal = Object.freeze({
    CONFIRM_STATUS,
    open,
    render: renderShell,
    compressImageToBlob
  });
  global.EduPlanJournal = Object.freeze({
    open
  });
})(typeof window !== "undefined" ? window : globalThis);
