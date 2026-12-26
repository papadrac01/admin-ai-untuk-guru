/* ==========================================================================
 * curriculum.js — Perencanaan Kurikulum Terintegrasi (MejaGuru)
 * Kalender Akademik (12 Bulan) -> CP, TP & ATP (AI) -> Prota & Promes
 *
 * Isolasi Penuh:
 * - Mount & delegasi event HANYA di dalam #cur-view / #curriculumMount
 * - Namespace: awalan cur- (`data-cur-tab`, `data-cur-action`)
 * - 100% berbasis ID tetap lewat window.AppStore & window.EventBus
 * - Tanpa akses langsung ke localStorage
 * - ownerKey: "curriculum" pada EventBus.on(...)
 * - Ekspor Prota/Promes via ExcelJS & DOCX bebas watermark
 * ========================================================================== */
(function (global) {
  "use strict";

  const OWNER_KEY = "curriculum";
  const DEFAULT_TAHUN_AJARAN = "2026/2027";
  const MODE_TO_MODEL = {
    cepat: "gemini-3.5-flash-lite",
    seimbang: "gemini-3.8-flash",
    mendalam: "gemini-4-hydrogen"
  };
  const MODE_LABELS = {
    cepat: "Cepat",
    seimbang: "Seimbang",
    mendalam: "Mendalam"
  };

  const SEM1_MONTHS = [
    { num: 7, name: "Juli", short: "Jul" },
    { num: 8, name: "Agustus", short: "Agu" },
    { num: 9, name: "September", short: "Sep" },
    { num: 10, name: "Oktober", short: "Okt" },
    { num: 11, name: "November", short: "Nov" },
    { num: 12, name: "Desember", short: "Des" }
  ];

  const SEM2_MONTHS = [
    { num: 1, name: "Januari", short: "Jan" },
    { num: 2, name: "Februari", short: "Feb" },
    { num: 3, name: "Maret", short: "Mar" },
    { num: 4, name: "April", short: "Apr" },
    { num: 5, name: "Mei", short: "Mei" },
    { num: 6, name: "Juni", short: "Jun" }
  ];

  const ALL_MONTHS = [...SEM1_MONTHS, ...SEM2_MONTHS];
  const WEEK_STATUS_ORDER = ["efektif", "pts", "pas", "libur"];
  const WEEK_STATUS_META = {
    efektif: {
      label: "Efektif",
      short: "EF",
      btnClass: "bg-emerald-500 text-white border-emerald-600 hover:bg-emerald-600",
      chipClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
      blockBgClass: "bg-emerald-50 text-emerald-700",
      excelArgb: "FFD1FAE5",
      excelTextArgb: "FF065F46"
    },
    pts: {
      label: "PTS/STS",
      short: "PTS",
      btnClass: "bg-amber-400 text-amber-950 border-amber-500 hover:bg-amber-500",
      chipClass: "bg-amber-50 text-amber-900 border-amber-300",
      blockBgClass: "bg-amber-100 text-amber-900",
      excelArgb: "FFFEF3C7",
      excelTextArgb: "FF92400E"
    },
    pas: {
      label: "PAS/SAS",
      short: "PAS",
      btnClass: "bg-orange-500 text-white border-orange-600 hover:bg-orange-600",
      chipClass: "bg-orange-50 text-orange-900 border-orange-300",
      blockBgClass: "bg-orange-100 text-orange-900",
      excelArgb: "FFFFEDD5",
      excelTextArgb: "FF9A3412"
    },
    libur: {
      label: "Libur / MPLS / Kegiatan",
      short: "LBR",
      btnClass: "bg-rose-500 text-white border-rose-600 hover:bg-rose-600",
      chipClass: "bg-rose-50 text-rose-800 border-rose-300",
      blockBgClass: "bg-rose-100 text-rose-800",
      excelArgb: "FFFEE2E2",
      excelTextArgb: "FF991B1B"
    }
  };

  const JENJANG_OPTIONS = ["PAUD", "SD / MI", "SMP / MTs", "SMA / MA", "SMK"];
  const MONTH_NAMES_ID = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];

  const state = {
    initialized: false,
    activeTab: "calendar", // calendar | generator | prota | promes
    calendarBrush: "cycle",
    promesSemester: 1,
    isGenerating: false,
    saveTimer: null,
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
    academicYearLabel: DEFAULT_TAHUN_AJARAN,
    calendar: null, // { tahun_ajaran, months: { '7': { weekCount, weeks: [] } } }
    cpRecord: null, // { id, text, review_notes, jenjang, fase_kelas, ai_mode }
    tpList: [] // array of TP records with fixed id, cp_id, promes: { '7-1': 3 }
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

  function genId(prefix = "cur") {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return `${prefix}_${global.crypto.randomUUID().slice(0, 8)}`;
    }
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function sanitizeFilename(str) {
    return String(str || "Kurikulum")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[\\/:*?"<>|\x00-\x1f]+/g, "")
      .replace(/\s+/g, "_")
      .slice(0, 65) || "Kurikulum";
  }

  function getTodayIndonesian() {
    const d = new Date();
    return `${d.getDate()} ${MONTH_NAMES_ID[d.getMonth()]} ${d.getFullYear()}`;
  }

  function toast(msg, type = "info") {
    if (global.MejaGuruUI && typeof global.MejaGuruUI.toast === "function") {
      global.MejaGuruUI.toast(msg, type);
    } else {
      console.log(`[Kurikulum][${type}]`, msg);
    }
  }

  async function confirmModal(opts) {
    if (global.MejaGuruUI && typeof global.MejaGuruUI.confirmModal === "function") {
      return global.MejaGuruUI.confirmModal(opts);
    }
    return false;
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

  function getViewRoot() {
    return document.getElementById("cur-view");
  }

  function getMount() {
    return document.getElementById("curriculumMount");
  }

  function parseStartYear(tahunAjaran) {
    const match = String(tahunAjaran || DEFAULT_TAHUN_AJARAN).match(/(\d{4})/);
    const yr = match ? parseInt(match[1], 10) : 2026;
    return Number.isFinite(yr) && yr >= 2020 && yr <= 2045 ? yr : 2026;
  }

  function inferJenjang(faseText) {
    const t = String(faseText || "").toLowerCase();
    if (t.includes("paud") || t.includes("fondasi")) return "PAUD";
    if (t.includes("fase d")) return "SMP / MTs";
    if (t.includes("fase e") || t.includes("fase f")) return "SMA / MA";
    return "SD / MI";
  }

  function getDefaultWeekCount(monthNum, tahunAjaran) {
    const startYear = parseStartYear(tahunAjaran);
    const year = monthNum >= 7 ? startYear : startYear + 1;
    const daysInMonth = new Date(year, monthNum, 0).getDate();
    let mondays = 0;
    for (let d = 1; d <= daysInMonth; d += 1) {
      if (new Date(year, monthNum - 1, d).getDay() === 1) mondays += 1;
    }
    return mondays >= 5 ? 5 : 4;
  }

  function createDefaultCalendar(tahunAjaran = DEFAULT_TAHUN_AJARAN) {
    const months = {};
    ALL_MONTHS.forEach((m) => {
      const weekCount = getDefaultWeekCount(m.num, tahunAjaran);
      const weeks = Array.from({ length: weekCount }, (_, idx) => {
        const w = idx + 1;
        if (m.num === 7 && w <= 2) return "libur";
        if (m.num === 9 && w === 4) return "pts";
        if (m.num === 12 && w <= 2) return "pas";
        if (m.num === 12 && w > 2) return "libur";
        if (m.num === 3 && w === 3) return "pts";
        if (m.num === 6 && w <= 2) return "pas";
        if (m.num === 6 && w > 2) return "libur";
        return "efektif";
      });
      months[String(m.num)] = { weekCount, weeks };
    });
    return { tahun_ajaran: tahunAjaran, months };
  }

  /**
   * Menghitung pola split JP yang ramah guru.
   * Contoh: 5 JP dengan 3 JP/minggu -> [3, 2], 6 JP -> [3, 3], 4 JP -> [2, 2].
   */
  function computeSplitPattern(totalJp, jpPerWeek) {
    const total = Math.max(1, Number(totalJp) || 1);
    const perW = Math.max(1, Number(jpPerWeek) || 3);
    if (total <= perW) return [total];
    if (total === 5) return [2, 3];
    if (total === 6 && perW === 3) return [3, 3];
    if (total === 4 && perW === 2) return [2, 2];
    const parts = [];
    let rem = total;
    while (rem > 0) {
      const take = Math.min(rem, perW);
      parts.push(take);
      rem -= take;
    }
    return parts;
  }

  /* ------------------------------------------------------------------ */
  /* 2. BACA & SIMPAN DATA BERBASIS ID TETAP VIA AppStore                */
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

    const years = await global.AppStore.getAcademicYears();
    const yrObj = years.find((y) => y.id === state.context.academic_year_id) || years[0];
    state.academicYearLabel = yrObj?.label || DEFAULT_TAHUN_AJARAN;

    state.teacherProfile = await global.AppStore.getTeacherProfile();
    state.schoolInfo = await global.AppStore.getSchool();

    const classes = await global.AppStore.getClasses();
    state.classInfo = classes.find((c) => c.id === state.context.class_id) || null;

    if (!state.classInfo) {
      state.subjectInfo = null;
      state.calendar = null;
      state.cpRecord = null;
      state.tpList = [];
      return;
    }

    const subjects = await global.AppStore.getSubjectsByClass(state.classInfo.id);
    state.subjectInfo = subjects.find((s) => s.id === state.context.subject_id) || subjects[0] || null;
    if (state.subjectInfo && state.subjectInfo.id !== state.context.subject_id) {
      state.context.subject_id = state.subjectInfo.id;
    }

    // Muat Kalender Akademik dari AppStore
    if (typeof global.AppStore.getAcademicCalendar === "function") {
      const calStored = await global.AppStore.getAcademicCalendar(state.context.academic_year_id, state.classInfo.id);
      state.calendar = calStored?.months ? calStored : createDefaultCalendar(state.academicYearLabel);
    } else {
      state.calendar = createDefaultCalendar(state.academicYearLabel);
    }

    if (!state.subjectInfo) {
      state.cpRecord = null;
      state.tpList = [];
      return;
    }

    // Muat CP / TP / ATP dari AppStore
    if (typeof global.AppStore.getCurriculumBySubject === "function") {
      const curData = await global.AppStore.getCurriculumBySubject(state.classInfo.id, state.subjectInfo.id);
      state.cpRecord = curData?.cp || {
        id: genId("cp"),
        class_id: state.classInfo.id,
        subject_id: state.subjectInfo.id,
        academic_year_id: state.context.academic_year_id,
        jenjang: inferJenjang(state.classInfo.fase),
        fase_kelas: `${state.classInfo.fase || "Fase C"} / ${state.classInfo.name || ""}`,
        ai_mode: "seimbang",
        text: "",
        review_notes: []
      };
      state.tpList = Array.isArray(curData?.tp_list) ? curData.tp_list : [];
    } else {
      state.cpRecord = {
        id: genId("cp"),
        class_id: state.classInfo.id,
        subject_id: state.subjectInfo.id,
        academic_year_id: state.context.academic_year_id,
        jenjang: inferJenjang(state.classInfo.fase),
        fase_kelas: `${state.classInfo.fase || "Fase C"} / ${state.classInfo.name || ""}`,
        ai_mode: "seimbang",
        text: "",
        review_notes: []
      };
      state.tpList = [];
    }
  }

  async function persistCalendar() {
    if (!global.AppStore || !state.classInfo || !state.calendar) return;
    if (typeof global.AppStore.saveAcademicCalendar === "function") {
      await global.AppStore.saveAcademicCalendar(
        state.context.academic_year_id,
        state.classInfo.id,
        state.calendar
      );
    }
  }

  async function persistCurriculumNow() {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    if (!global.AppStore || !state.classInfo || !state.subjectInfo) return;
    if (global.MejaGuruUI?.setSaveStatus) {
      global.MejaGuruUI.setSaveStatus("saving", "Menyimpan kurikulum...");
    }
    if (typeof global.AppStore.saveCurriculumBySubject === "function") {
      await global.AppStore.saveCurriculumBySubject(state.classInfo.id, state.subjectInfo.id, {
        academic_year_id: state.context.academic_year_id,
        semester_id: state.context.semester_id,
        cp: state.cpRecord,
        tp_list: state.tpList
      });
    }
    if (global.MejaGuruUI?.setSaveStatus) {
      global.MejaGuruUI.setSaveStatus("saved", "Tersimpan aman di perangkat ini");
    }
  }

  function persistCurriculumDebounced() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => {
      persistCurriculumNow();
    }, 350);
  }

  /* ------------------------------------------------------------------ */
  /* 3. KALKULASI MINGGU & JP EFEKTIF                                    */
  /* ------------------------------------------------------------------ */
  function getCalendarStats(cal, jpPerWeek) {
    const jp = Math.max(1, Number(jpPerWeek) || 4);
    const calc = (monthsMeta) => {
      let totalWeeks = 0;
      let effective = 0;
      let pts = 0;
      let pas = 0;
      let libur = 0;
      monthsMeta.forEach((m) => {
        const cm = cal?.months?.[String(m.num)];
        if (!cm || !Array.isArray(cm.weeks)) return;
        cm.weeks.forEach((st) => {
          totalWeeks += 1;
          if (st === "efektif") effective += 1;
          else if (st === "pts") pts += 1;
          else if (st === "pas") pas += 1;
          else libur += 1;
        });
      });
      return { totalWeeks, effective, pts, pas, libur, effectiveJp: effective * jp };
    };
    const sem1 = calc(SEM1_MONTHS);
    const sem2 = calc(SEM2_MONTHS);
    return {
      sem1,
      sem2,
      total: {
        totalWeeks: sem1.totalWeeks + sem2.totalWeeks,
        effective: sem1.effective + sem2.effective,
        pts: sem1.pts + sem2.pts,
        pas: sem1.pas + sem2.pas,
        libur: sem1.libur + sem2.libur,
        effectiveJp: sem1.effectiveJp + sem2.effectiveJp
      }
    };
  }

  function getTpScheduledJp(tp, semester = null) {
    const promes = tp?.promes && typeof tp.promes === "object" ? tp.promes : {};
    const validMonths =
      semester === 1 ? new Set([7, 8, 9, 10, 11, 12]) :
      semester === 2 ? new Set([1, 2, 3, 4, 5, 6]) : null;
    return Object.entries(promes).reduce((sum, [key, val]) => {
      const mNum = Number(String(key).split("-")[0]);
      if (validMonths && !validMonths.has(mNum)) return sum;
      const n = Number(val);
      return sum + (Number.isFinite(n) && n > 0 ? n : 0);
    }, 0);
  }

  function getProtaTotals() {
    const sem1 = state.tpList.filter((t) => Number(t.semester) === 1).reduce((s, t) => s + (Number(t.alokasi_jp) || 0), 0);
    const sem2 = state.tpList.filter((t) => Number(t.semester) === 2).reduce((s, t) => s + (Number(t.alokasi_jp) || 0), 0);
    return { sem1, sem2, total: sem1 + sem2 };
  }

  function getSemesterColumns(cal, sem) {
    const monthsMeta = sem === 1 ? SEM1_MONTHS : SEM2_MONTHS;
    const cols = [];
    monthsMeta.forEach((m) => {
      const cm = cal?.months?.[String(m.num)];
      const weeks = Array.isArray(cm?.weeks) ? cm.weeks : [];
      weeks.forEach((status, idx) => {
        cols.push({
          monthNum: m.num,
          monthName: m.name,
          weekNum: idx + 1,
          key: `${m.num}-${idx + 1}`,
          status
        });
      });
    });
    return { monthsMeta, cols };
  }

  /* ------------------------------------------------------------------ */
  /* 4. HANDOFF KE MODUL AJAR ("Buat Modul Ajar ->")                     */
  /* ------------------------------------------------------------------ */
  function openWizardFromTp(tpId) {
    const tp = state.tpList.find((item) => item.id === tpId);
    if (!tp || !state.classInfo || !state.subjectInfo) {
      toast("Baris TP tidak ditemukan.", "error");
      return;
    }

    const jpPerWeek = Math.max(1, Number(state.subjectInfo.jp_per_week) || 4);
    const totalJp = Math.max(1, Number(tp.alokasi_jp) || jpPerWeek);
    const splitPattern = computeSplitPattern(totalJp, jpPerWeek);

    const payload = {
      subject_id: state.subjectInfo.id,
      class_id: state.classInfo.id,
      semester_id: state.context.semester_id,
      cp_id: tp.cp_id || state.cpRecord?.id || "",
      tp_id: tp.id,
      tp_kode: tp.kode_tp || "",
      kode_tp: tp.kode_tp || "",
      mata_pelajaran: state.subjectInfo.name || "",
      fase_kelas: state.cpRecord?.fase_kelas || `${state.classInfo.fase || ""} / ${state.classInfo.name || ""}`,
      materi_pokok: tp.materi_pokok || "",
      topik: tp.materi_pokok || "",
      deskripsi_tp: `${tp.kode_tp ? `${tp.kode_tp}: ` : ""}${tp.tujuan_pembelajaran || ""}`,
      total_jp: totalJp,
      split_pattern: splitPattern
    };

    if (global.MejaGuruUI && typeof global.MejaGuruUI.openWizardFromCurriculum === "function") {
      global.MejaGuruUI.openWizardFromCurriculum(payload);
    } else {
      toast("Antarmuka Modul Ajar belum siap.", "warning");
    }
  }

  /* ------------------------------------------------------------------ */
  /* 5. API PUBLIK UNTUK journal.js (BERBASIS ID TETAP)                  */
  /* ------------------------------------------------------------------ */
  async function getPlanByWeek(classId, subjectId, yearMonth, weekIndex) {
    const ymRaw = String(yearMonth || "").trim();
    const ymMatch = ymRaw.match(/^(\d{4})[-/](\d{1,2})/);
    const monthNum = ymMatch ? parseInt(ymMatch[2], 10) : parseInt(ymRaw, 10);
    const wIdx = parseInt(weekIndex, 10);

    if (!Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12 || !Number.isInteger(wIdx) || wIdx < 1 || wIdx > 5) {
      return {
        ok: false,
        class_id: classId || "",
        subject_id: subjectId || "",
        is_effective: false,
        calendar_status: null,
        calendar_status_label: "-",
        plans: [],
        summary_text: "Parameter minggu tidak valid."
      };
    }

    const cal = global.AppStore?.getAcademicCalendar
      ? (await global.AppStore.getAcademicCalendar(state.context.academic_year_id, classId)) || createDefaultCalendar(state.academicYearLabel)
      : state.calendar || createDefaultCalendar(state.academicYearLabel);

    const calMonth = cal?.months?.[String(monthNum)];
    const rawStatus = Array.isArray(calMonth?.weeks) ? calMonth.weeks[wIdx - 1] : null;
    const statusKey = rawStatus && WEEK_STATUS_META[rawStatus] ? rawStatus : null;
    const statusMeta = statusKey ? WEEK_STATUS_META[statusKey] : null;
    const isEffective = statusKey === "efektif";
    const keyStr = `${monthNum}-${wIdx}`;

    const curData = global.AppStore?.getCurriculumBySubject && classId && subjectId
      ? await global.AppStore.getCurriculumBySubject(classId, subjectId)
      : { tp_list: state.tpList };

    const matchedPlans = (Array.isArray(curData?.tp_list) ? curData.tp_list : [])
      .filter((tp) => Number(tp?.promes?.[keyStr] || 0) > 0)
      .map((tp) => ({
        class_id: classId,
        subject_id: subjectId,
        cp_id: tp.cp_id || "",
        tp_id: tp.id,
        tp_kode: tp.kode_tp || "",
        materi_pokok: tp.materi_pokok || "",
        tujuan_pembelajaran: tp.tujuan_pembelajaran || "",
        jp_minggu_ini: Number(tp.promes[keyStr]),
        total_jp_tp: Number(tp.alokasi_jp) || 0
      }));

    return {
      ok: true,
      class_id: classId,
      subject_id: subjectId,
      year_month: ymRaw,
      week_index: wIdx,
      calendar_status: statusKey,
      calendar_status_label: statusMeta?.label || "Di luar rentang",
      is_effective: isEffective,
      plans: matchedPlans,
      summary_text: matchedPlans.length
        ? matchedPlans.map((p) => `${p.tp_kode} — ${p.materi_pokok} (${p.jp_minggu_ini} JP)`).join("; ")
        : (isEffective ? "Belum ada jadwal TP di Promes untuk minggu ini." : `Kalender Akademik: ${statusMeta?.label || "-"}`)
    };
  }

  /* ------------------------------------------------------------------ */
  /* 6. RENDERING ANTARMUKA UTAMA (#cur-view)                            */
  /* ------------------------------------------------------------------ */
  function renderSmartEmpty(mount, title, body) {
    mount.innerHTML = `
      <div class="text-center py-10 px-4 space-y-3 border border-dashed border-slate-300 rounded-2xl bg-white">
        <div class="text-3xl">📅</div>
        <h2 class="text-sm sm:text-base font-extrabold text-slate-900">${escapeHtml(title)}</h2>
        <p class="text-xs text-slate-500 max-w-md mx-auto">${escapeHtml(body)}</p>
        <button type="button" data-cur-action="go-master" class="touch-target px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 transition">Buka Profil &amp; Kelas</button>
      </div>`;
  }

  function renderShell() {
    const mount = getMount();
    if (!mount) return;

    if (!state.classInfo) {
      renderSmartEmpty(mount, "Belum Ada Kelas Aktif", "Buat kelas dan mata pelajaran terlebih dahulu agar Anda dapat menyusun Kalender Akademik, CP/TP/ATP, Prota, dan Promes.");
      return;
    }
    if (!state.subjectInfo) {
      renderSmartEmpty(mount, `Belum Ada Mata Pelajaran di ${state.classInfo.name || "Kelas Ini"}`, "Tambahkan mata pelajaran pada menu Profil & Kelas untuk mulai menyusun perangkat kurikulum.");
      return;
    }

    const tabCls = (t) =>
      state.activeTab === t
        ? "touch-target px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white shadow-sm transition"
        : "touch-target px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition";

    mount.innerHTML = `
      <div id="cur-container" class="space-y-4">
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <div class="text-sm font-extrabold text-slate-900">${escapeHtml(state.subjectInfo.name)} <span class="text-xs font-semibold text-slate-500">• ${escapeHtml(state.classInfo.name)} (${escapeHtml(state.subjectInfo.jp_per_week || 4)} JP/mgg)</span></div>
            <div class="text-[11px] text-slate-500">Tahun Ajaran ${escapeHtml(state.academicYearLabel)} • Terhubung otomatis ke Modul Ajar &amp; Jurnal</div>
          </div>
          <div class="flex flex-wrap gap-1.5" role="tablist" aria-label="Menu Kurikulum">
            <button type="button" role="tab" data-cur-tab="calendar" class="${tabCls("calendar")}">1. Kalender</button>
            <button type="button" role="tab" data-cur-tab="generator" class="${tabCls("generator")}">2. CP, TP &amp; ATP</button>
            <button type="button" role="tab" data-cur-tab="prota" class="${tabCls("prota")}">3. Prota</button>
            <button type="button" role="tab" data-cur-tab="promes" class="${tabCls("promes")}">4. Promes</button>
          </div>
        </div>
        <div id="cur-panel-content" class="space-y-4"></div>
      </div>`;

    if (state.activeTab === "calendar") renderCalendarPanel();
    else if (state.activeTab === "generator") renderGeneratorPanel();
    else if (state.activeTab === "prota") renderProtaPanel();
    else if (state.activeTab === "promes") renderPromesPanel();
  }

  /* ------------------------------------------------------------------ */
  /* SUB-TAB 1: KALENDER AKADEMIK                                        */
  /* ------------------------------------------------------------------ */
  function renderCalendarPanel() {
    const panel = document.getElementById("cur-panel-content");
    if (!panel) return;
    const jpPerWeek = Math.max(1, Number(state.subjectInfo.jp_per_week) || 4);
    const stats = getCalendarStats(state.calendar, jpPerWeek);

    const brushBtn = (key, label, activeCls) => {
      const active = state.calendarBrush === key;
      return `<button type="button" data-cur-action="set-brush" data-cur-brush="${key}" class="px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition ${active ? `${activeCls} ring-2 ring-offset-1 ring-slate-400` : "bg-white text-slate-600 border-slate-300 hover:bg-slate-50"}">${escapeHtml(label)}</button>`;
    };

    const renderSem = (monthsMeta, title, sStats, hdrCls) => `
      <section class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div class="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 ${hdrCls}">
          <div>
            <h3 class="text-sm font-bold text-slate-900">${escapeHtml(title)}</h3>
            <p class="text-[11px] text-slate-600">Efektif: <strong>${sStats.effective} mgg</strong> • PTS: ${sStats.pts} • PAS: ${sStats.pas} • Libur: ${sStats.libur}</p>
          </div>
          <span class="text-xs font-extrabold px-3 py-1 rounded-full bg-white border border-slate-200">Total: ${sStats.effectiveJp} JP</span>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-xs">
            <thead>
              <tr class="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th class="px-3 py-2 text-left w-28">Bulan</th>
                <th class="px-2 py-2 text-center w-20">Mgg</th>
                <th class="px-1.5 py-2 text-center">M1</th>
                <th class="px-1.5 py-2 text-center">M2</th>
                <th class="px-1.5 py-2 text-center">M3</th>
                <th class="px-1.5 py-2 text-center">M4</th>
                <th class="px-1.5 py-2 text-center">M5</th>
                <th class="px-3 py-2 text-center w-16">EF</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${monthsMeta.map((m) => {
                const cm = state.calendar.months[String(m.num)];
                const ef = cm.weeks.filter((w) => w === "efektif").length;
                const cells = [0, 1, 2, 3, 4].map((idx) => {
                  if (idx >= cm.weeks.length) return `<td class="px-1 py-2 text-center bg-slate-50 text-slate-300">—</td>`;
                  const st = cm.weeks[idx];
                  const meta = WEEK_STATUS_META[st] || WEEK_STATUS_META.efektif;
                  return `<td class="px-1 py-2 text-center"><button type="button" data-cur-action="toggle-cal-week" data-cur-month="${m.num}" data-cur-week="${idx}" class="w-full min-w-[54px] py-1.5 px-2 rounded-lg border text-[11px] font-bold transition ${meta.btnClass}">${meta.short}</button></td>`;
                }).join("");
                return `
                  <tr>
                    <td class="px-3 py-2 font-bold text-slate-800">${escapeHtml(m.name)}</td>
                    <td class="px-2 py-2 text-center">
                      <div class="inline-flex rounded-lg border border-slate-200 overflow-hidden bg-slate-50">
                        <button type="button" data-cur-action="set-wc" data-cur-month="${m.num}" data-cur-wc="4" class="px-2 py-0.5 text-[11px] font-bold ${cm.weeks.length === 4 ? "bg-slate-800 text-white" : "text-slate-600"}">4</button>
                        <button type="button" data-cur-action="set-wc" data-cur-month="${m.num}" data-cur-wc="5" class="px-2 py-0.5 text-[11px] font-bold ${cm.weeks.length === 5 ? "bg-slate-800 text-white" : "text-slate-600"}">5</button>
                      </div>
                    </td>
                    ${cells}
                    <td class="px-3 py-2 text-center font-extrabold text-emerald-700">${ef}</td>
                  </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </section>`;

    panel.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap gap-1.5">
          ${brushBtn("cycle", "Siklus Otomatis", "bg-slate-800 text-white border-slate-900")}
          ${brushBtn("efektif", "EF · Efektif", WEEK_STATUS_META.efektif.btnClass)}
          ${brushBtn("pts", "PTS/STS", WEEK_STATUS_META.pts.btnClass)}
          ${brushBtn("pas", "PAS/SAS", WEEK_STATUS_META.pas.btnClass)}
          ${brushBtn("libur", "LBR · Libur", WEEK_STATUS_META.libur.btnClass)}
        </div>
        <button type="button" data-cur-action="reset-cal" class="px-3 py-1.5 rounded-xl border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100">Reset Pola Standar</button>
      </div>
      ${renderSem(SEM1_MONTHS, "Semester 1 — Ganjil (Juli–Desember)", stats.sem1, "bg-emerald-50/70")}
      ${renderSem(SEM2_MONTHS, "Semester 2 — Genap (Januari–Juni)", stats.sem2, "bg-sky-50/70")}
    `;
  }

  /* ------------------------------------------------------------------ */
  /* SUB-TAB 2: GENERATOR CP, TP & ATP                                   */
  /* ------------------------------------------------------------------ */
  function renderGeneratorPanel() {
    const panel = document.getElementById("cur-panel-content");
    if (!panel) return;
    const jpPerWeek = Math.max(1, Number(state.subjectInfo.jp_per_week) || 4);
    const calStats = getCalendarStats(state.calendar, jpPerWeek);
    const totals = getProtaTotals();
    const mode = state.cpRecord?.ai_mode || "seimbang";

    const rowsHtml = state.tpList.length
      ? state.tpList.map((tp, idx) => `
          <tr class="align-top hover:bg-slate-50/70">
            <td class="px-2 py-2 text-center text-[11px] font-bold text-slate-400">${idx + 1}</td>
            <td class="px-2 py-2"><input type="text" data-cur-tp-idx="${idx}" data-cur-tp-field="kode_tp" value="${escapeHtml(tp.kode_tp)}" class="w-20 rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold text-indigo-800" /></td>
            <td class="px-2 py-2"><input type="text" data-cur-tp-idx="${idx}" data-cur-tp-field="elemen" value="${escapeHtml(tp.elemen)}" class="w-28 rounded-lg border border-slate-300 px-2 py-1 text-xs" /></td>
            <td class="px-2 py-2">
              <select data-cur-tp-idx="${idx}" data-cur-tp-field="semester" class="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-bold">
                <option value="1" ${Number(tp.semester) === 1 ? "selected" : ""}>Sem 1</option>
                <option value="2" ${Number(tp.semester) === 2 ? "selected" : ""}>Sem 2</option>
              </select>
            </td>
            <td class="px-2 py-2"><textarea rows="2" data-cur-tp-idx="${idx}" data-cur-tp-field="tujuan_pembelajaran" class="w-60 rounded-lg border border-slate-300 px-2 py-1 text-xs">${escapeHtml(tp.tujuan_pembelajaran)}</textarea></td>
            <td class="px-2 py-2"><input type="text" data-cur-tp-idx="${idx}" data-cur-tp-field="materi_pokok" value="${escapeHtml(tp.materi_pokok)}" class="w-36 rounded-lg border border-slate-300 px-2 py-1 text-xs" /></td>
            <td class="px-2 py-2"><input type="number" min="1" data-cur-tp-idx="${idx}" data-cur-tp-field="alokasi_jp" value="${escapeHtml(tp.alokasi_jp)}" class="w-14 rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold text-center" /></td>
            <td class="px-2 py-2 text-right whitespace-nowrap space-y-1">
              <button type="button" data-cur-action="to-modul" data-cur-tp-id="${escapeHtml(tp.id)}" class="block w-full px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold hover:bg-indigo-700">Buat Modul Ajar &rarr;</button>
              <button type="button" data-cur-action="del-tp" data-cur-tp-idx="${idx}" class="px-2 py-0.5 rounded border border-rose-200 text-rose-700 text-[11px] hover:bg-rose-50">Hapus</button>
            </td>
          </tr>`).join("")
      : `<tr><td colspan="8" class="px-4 py-8 text-center text-xs text-slate-400">Belum ada baris TP &amp; ATP. Susun otomatis di atas atau klik "+ Tambah Baris TP".</td></tr>`;

    panel.innerHTML = `
      <section class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-sm font-extrabold text-slate-900">Penyusunan CP, TP &amp; ATP</h2>
            <p class="text-[11px] text-slate-500">Target Kalender: Sem 1 = <strong>${calStats.sem1.effectiveJp} JP</strong> • Sem 2 = <strong>${calStats.sem2.effectiveJp} JP</strong></p>
          </div>
          <select id="cur-gen-mode" class="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700">
            <option value="cepat" ${mode === "cepat" ? "selected" : ""}>Mode Cepat</option>
            <option value="seimbang" ${mode === "seimbang" ? "selected" : ""}>Mode Seimbang (Disarankan)</option>
            <option value="mendalam" ${mode === "mendalam" ? "selected" : ""}>Mode Mendalam</option>
          </select>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label class="block font-bold text-slate-700 mb-1">Jenjang</label>
            <select id="cur-gen-jenjang" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2">
              ${JENJANG_OPTIONS.map((j) => `<option value="${escapeHtml(j)}" ${state.cpRecord?.jenjang === j ? "selected" : ""}>${escapeHtml(j)}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="block font-bold text-slate-700 mb-1">Fase / Kelas</label>
            <input type="text" id="cur-gen-fase" value="${escapeHtml(state.cpRecord?.fase_kelas || "")}" class="w-full rounded-xl border border-slate-300 px-3 py-2" />
          </div>
        </div>
        <div>
          <label class="block text-xs font-bold text-slate-700 mb-1">Capaian Pembelajaran / CP (Opsional)</label>
          <textarea id="cur-gen-cp" rows="3" placeholder="Tempel teks CP resmi atau biarkan kosong untuk dirumuskan otomatis..." class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs">${escapeHtml(state.cpRecord?.text || "")}</textarea>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="text-xs text-slate-500">Total TP: <strong>${state.tpList.length}</strong> • Total JP: <strong>${totals.total} JP</strong></div>
          <button type="button" data-cur-action="generate-ai" ${state.isGenerating ? "disabled" : ""} class="touch-target px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-60">
            ${state.isGenerating ? `Menyusun (${MODE_LABELS[mode]})...` : "Susun CP, TP & ATP Otomatis"}
          </button>
        </div>
      </section>

      <section class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div class="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
          <h3 class="text-sm font-bold text-slate-900">Daftar Tujuan Pembelajaran (TP &amp; ATP)</h3>
          <button type="button" data-cur-action="add-tp" class="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800">+ Tambah Baris TP</button>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-left text-xs">
            <thead class="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th class="px-2 py-2 text-center w-9">No</th>
                <th class="px-2 py-2 w-24">Kode</th>
                <th class="px-2 py-2 w-28">Elemen</th>
                <th class="px-2 py-2 w-20">Sem</th>
                <th class="px-2 py-2">Tujuan Pembelajaran</th>
                <th class="px-2 py-2 w-40">Materi Pokok</th>
                <th class="px-2 py-2 text-center w-16">JP</th>
                <th class="px-2 py-2 text-right w-36">Aksi</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">${rowsHtml}</tbody>
          </table>
        </div>
      </section>`;
  }

  async function generateWithAI() {
    if (!state.classInfo || !state.subjectInfo || state.isGenerating) return;
    const mode = document.getElementById("cur-gen-mode")?.value || "seimbang";
    const jenjang = document.getElementById("cur-gen-jenjang")?.value || "SD / MI";
    const faseKelas = document.getElementById("cur-gen-fase")?.value.trim() || state.classInfo.fase || "";
    const cpTextRaw = document.getElementById("cur-gen-cp")?.value.trim() || "";

    if (state.tpList.length > 0) {
      const ok = await confirmModal({
        title: "Susun Ulang TP & ATP?",
        body: "Menyusun ulang akan mengganti daftar TP/ATP dan jadwal Promes untuk mata pelajaran ini. Lanjutkan?",
        confirmText: "Ya, Susun Ulang",
        danger: true
      });
      if (!ok) return;
    }

    let safeCp = cpTextRaw;
    if (global.MejaGuruUI?.piiCheckAndScrub && cpTextRaw) {
      const pii = await global.MejaGuruUI.piiCheckAndScrub(cpTextRaw, state.classInfo.id);
      if (!pii.proceed) return;
      safeCp = pii.scrubbedText;
    }

    const jpPerWeek = Math.max(1, Number(state.subjectInfo.jp_per_week) || 4);
    const calStats = getCalendarStats(state.calendar, jpPerWeek);

    state.isGenerating = true;
    renderGeneratorPanel();

    try {
      const fetchFn = global.MejaGuruUI?.safeFetchJson;
      const bodyPayload = {
        jenjang,
        fase_kelas: faseKelas,
        mata_pelajaran: state.subjectInfo.name,
        tahun_ajaran: state.academicYearLabel,
        alokasi_jp_per_minggu: jpPerWeek,
        teks_cp: safeCp,
        minggu_efektif_sem1: calStats.sem1.effective,
        minggu_efektif_sem2: calStats.sem2.effective,
        ai_model: MODE_TO_MODEL[mode],
        mode
      };

      const res = fetchFn
        ? await fetchFn("/api/generate-curriculum", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(bodyPayload)
          })
        : { ok: false, error: "Komponen jaringan belum siap." };

      if (!res.ok || !res.data?.success) {
        toast(res.error || "Gagal menyusun CP, TP & ATP otomatis.", "error");
        return;
      }

      const cpId = state.cpRecord?.id || genId("cp");
      state.cpRecord = {
        ...state.cpRecord,
        id: cpId,
        jenjang,
        fase_kelas: faseKelas,
        ai_mode: mode,
        text: String(res.data.data?.capaian_pembelajaran || safeCp),
        review_notes: Array.isArray(res.data.data?.review_notes) ? res.data.data.review_notes : []
      };

      state.tpList = (Array.isArray(res.data.data?.daftar_tp_atp) ? res.data.data.daftar_tp_atp : []).map((row) => ({
        id: genId("tp"),
        cp_id: cpId,
        kode_tp: String(row.kode_tp || "").trim(),
        elemen: String(row.elemen || "").trim(),
        semester: Number(row.semester) === 2 ? 2 : 1,
        tujuan_pembelajaran: String(row.tujuan_pembelajaran || "").trim(),
        materi_pokok: String(row.materi_pokok || "").trim(),
        alokasi_jp: Math.max(1, Math.round(Number(row.alokasi_jp) || jpPerWeek)),
        promes: {}
      }));

      await persistCurriculumNow();
      toast(`Berhasil menyusun ${state.tpList.length} TP/ATP.`, "success");
    } finally {
      state.isGenerating = false;
      renderGeneratorPanel();
    }
  }

  /* ------------------------------------------------------------------ */
  /* SUB-TAB 3: PROGRAM TAHUNAN (PROTA)                                  */
  /* ------------------------------------------------------------------ */
  function renderProtaPanel() {
    const panel = document.getElementById("cur-panel-content");
    if (!panel) return;
    const jpPerWeek = Math.max(1, Number(state.subjectInfo.jp_per_week) || 4);
    const calStats = getCalendarStats(state.calendar, jpPerWeek);
    const totals = getProtaTotals();

    const renderTable = (title, semNum, availJp) => {
      const items = state.tpList.filter((t) => Number(t.semester) === semNum);
      const sub = items.reduce((s, t) => s + (Number(t.alokasi_jp) || 0), 0);
      return `
        <section class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
            <h3 class="text-sm font-bold text-slate-900">${escapeHtml(title)}</h3>
            <span class="text-xs font-bold ${sub > availJp ? "text-rose-700" : "text-emerald-700"}">${sub} / ${availJp} JP</span>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full border-collapse text-xs">
              <thead class="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th class="px-3 py-2 text-center w-10">No</th>
                  <th class="px-3 py-2 text-left w-24">Kode</th>
                  <th class="px-3 py-2 text-left">Materi Pokok &amp; Tujuan Pembelajaran</th>
                  <th class="px-3 py-2 text-center w-20">JP</th>
                  <th class="px-3 py-2 text-right w-36">Modul Ajar</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                ${items.length
                  ? items.map((tp, idx) => `
                      <tr>
                        <td class="px-3 py-2 text-center text-slate-500">${idx + 1}</td>
                        <td class="px-3 py-2 font-bold text-indigo-800">${escapeHtml(tp.kode_tp)}</td>
                        <td class="px-3 py-2"><div class="font-semibold text-slate-900">${escapeHtml(tp.materi_pokok)}</div><div class="text-slate-500">${escapeHtml(tp.tujuan_pembelajaran)}</div></td>
                        <td class="px-3 py-2 text-center font-bold">${escapeHtml(tp.alokasi_jp)} JP</td>
                        <td class="px-3 py-2 text-right"><button type="button" data-cur-action="to-modul" data-cur-tp-id="${escapeHtml(tp.id)}" class="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold hover:bg-indigo-700">Buat Modul Ajar &rarr;</button></td>
                      </tr>`).join("")
                  : `<tr><td colspan="5" class="px-4 py-6 text-center text-slate-400">Belum ada TP di semester ini.</td></tr>`}
              </tbody>
            </table>
          </div>
        </section>`;
    };

    panel.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-2">
        <div class="text-xs font-bold text-slate-700">Total Alokasi Tahunan: <span class="text-indigo-700">${totals.total} JP</span> dari ${calStats.total.effectiveJp} JP efektif</div>
        <button type="button" data-cur-action="export-prota-xlsx" class="touch-target px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700">Unduh Prota (.xlsx)</button>
      </div>
      ${renderTable("Semester 1 (Ganjil)", 1, calStats.sem1.effectiveJp)}
      ${renderTable("Semester 2 (Genap)", 2, calStats.sem2.effectiveJp)}
    `;
  }

  /* ------------------------------------------------------------------ */
  /* SUB-TAB 4: PROGRAM SEMESTER (PROMES)                                */
  /* ------------------------------------------------------------------ */
  function renderPromesPanel() {
    const panel = document.getElementById("cur-panel-content");
    if (!panel) return;
    const sem = state.promesSemester;
    const jpPerWeek = Math.max(1, Number(state.subjectInfo.jp_per_week) || 4);
    const { monthsMeta, cols } = getSemesterColumns(state.calendar, sem);
    const tpList = state.tpList.filter((t) => Number(t.semester) === sem);

    const monthHeaders = monthsMeta.map((m) => {
      const count = cols.filter((c) => c.monthNum === m.num).length;
      return `<th colspan="${count}" class="px-2 py-1.5 border border-slate-300 text-center font-bold bg-slate-100">${escapeHtml(m.name)}</th>`;
    }).join("");

    const weekHeaders = cols.map((c) => {
      const meta = WEEK_STATUS_META[c.status] || WEEK_STATUS_META.efektif;
      return `<th class="px-1 py-1 border border-slate-300 text-center text-[10px] font-bold min-w-[34px] ${c.status === "efektif" ? "bg-slate-50" : meta.blockBgClass}">${c.weekNum}</th>`;
    }).join("");

    const bodyRows = tpList.length
      ? tpList.map((tp, idx) => {
          const sched = getTpScheduledJp(tp, sem);
          const cells = cols.map((c) => {
            if (c.status !== "efektif") {
              const meta = WEEK_STATUS_META[c.status] || WEEK_STATUS_META.libur;
              return `<td class="border border-slate-300 text-center text-[9px] font-bold ${meta.blockBgClass}">${meta.short}</td>`;
            }
            const val = Number(tp.promes?.[c.key]) || 0;
            return `<td class="border border-slate-300 p-0 text-center ${val > 0 ? "bg-indigo-50" : "bg-white"}"><input type="number" min="0" max="40" value="${val > 0 ? val : ""}" data-cur-promes-tp="${escapeHtml(tp.id)}" data-cur-promes-key="${escapeHtml(c.key)}" placeholder="·" class="w-8 h-8 text-center text-xs font-bold text-indigo-900 bg-transparent focus:outline-none focus:bg-indigo-100" /></td>`;
          }).join("");
          return `
            <tr>
              <td class="px-2 py-1.5 border border-slate-300 text-center">${idx + 1}</td>
              <td class="px-2 py-1.5 border border-slate-300 font-bold text-indigo-800 whitespace-nowrap">${escapeHtml(tp.kode_tp)}</td>
              <td class="px-2 py-1.5 border border-slate-300 min-w-[160px]">
                <div class="font-semibold text-slate-900">${escapeHtml(tp.materi_pokok)}</div>
                <button type="button" data-cur-action="to-modul" data-cur-tp-id="${escapeHtml(tp.id)}" class="text-[10px] font-bold text-indigo-600 hover:underline mt-0.5">Buat Modul Ajar &rarr;</button>
              </td>
              <td class="px-2 py-1.5 border border-slate-300 text-center font-bold">${escapeHtml(tp.alokasi_jp)}</td>
              <td class="px-2 py-1.5 border border-slate-300 text-center font-bold ${sched === Number(tp.alokasi_jp) ? "text-emerald-700" : "text-amber-700"}">${sched}</td>
              ${cells}
            </tr>`;
        }).join("")
      : `<tr><td colspan="${5 + cols.length}" class="px-4 py-8 border border-slate-300 text-center text-slate-400">Belum ada TP untuk Semester ${sem}.</td></tr>`;

    panel.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap gap-1.5">
          <button type="button" data-cur-action="promes-sem" data-cur-sem="1" class="px-3.5 py-2 rounded-xl text-xs font-bold ${sem === 1 ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-700"}">Sem 1 (Jul–Des)</button>
          <button type="button" data-cur-action="promes-sem" data-cur-sem="2" class="px-3.5 py-2 rounded-xl text-xs font-bold ${sem === 2 ? "bg-sky-600 text-white" : "bg-slate-100 text-slate-700"}">Sem 2 (Jan–Jun)</button>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" data-cur-action="autofill-promes" class="px-3.5 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs font-bold hover:bg-indigo-100">Distribusi Otomatis JP</button>
          <button type="button" data-cur-action="export-promes-xlsx" class="touch-target px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700">Unduh Promes (.xlsx)</button>
        </div>
      </div>
      <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-xs">
            <thead>
              <tr>
                <th rowspan="2" class="px-2 py-2 border border-slate-300 bg-slate-100 w-9">No</th>
                <th rowspan="2" class="px-2 py-2 border border-slate-300 bg-slate-100 w-20">Kode</th>
                <th rowspan="2" class="px-2 py-2 border border-slate-300 bg-slate-100 min-w-[160px]">Materi Pokok</th>
                <th rowspan="2" class="px-2 py-2 border border-slate-300 bg-slate-100 w-12">JP</th>
                <th rowspan="2" class="px-2 py-2 border border-slate-300 bg-slate-100 w-12">Isi</th>
                ${monthHeaders}
              </tr>
              <tr>${weekHeaders}</tr>
            </thead>
            <tbody>${bodyRows}</tbody>
          </table>
        </div>
      </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* 7. EKSPOR EXCELJS BEBAS WATERMARK (PROTA & PROMES)                  */
  /* ------------------------------------------------------------------ */
  async function exportProtaExcel() {
    if (!global.ExcelJS) {
      toast("Komponen ekspor Excel belum siap.", "error");
      return;
    }
    const wb = new global.ExcelJS.Workbook();
    wb.creator = "";
    const ws = wb.addWorksheet("PROTA");
    ws.columns = [{ width: 6 }, { width: 12 }, { width: 20 }, { width: 46 }, { width: 26 }, { width: 10 }, { width: 10 }];
    ws.mergeCells("A1:G1");
    ws.getCell("A1").value = `PROGRAM TAHUNAN (PROTA) — ${String(state.subjectInfo?.name || "").toUpperCase()}`;
    ws.getCell("A1").font = { bold: true, size: 13 };
    ws.getCell("A1").alignment = { horizontal: "center" };

    ws.getRow(3).values = ["No", "Kode TP", "Elemen", "Tujuan Pembelajaran", "Materi Pokok", "Sem", "JP"];
    ws.getRow(3).font = { bold: true };
    state.tpList.forEach((tp, idx) => {
      ws.addRow([idx + 1, tp.kode_tp, tp.elemen, tp.tujuan_pembelajaran, tp.materi_pokok, Number(tp.semester), Number(tp.alokasi_jp)]);
    });

    const sigRow = ws.rowCount + 3;
    ws.getCell(sigRow, 2).value = "Mengetahui, Kepala Sekolah";
    ws.getCell(sigRow + 4, 2).value = state.schoolInfo?.principal_name || "";
    ws.getCell(sigRow, 5).value = `${state.schoolInfo?.city ? `${state.schoolInfo.city}, ` : ""}${getTodayIndonesian()}`;
    ws.getCell(sigRow + 4, 5).value = state.teacherProfile?.name || "";

    const buf = await wb.xlsx.writeBuffer();
    downloadBlob(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `Prota_${sanitizeFilename(state.subjectInfo?.name)}.xlsx`);
    toast("Prota Excel berhasil diunduh.", "success");
  }

  async function exportPromesExcel() {
    if (!global.ExcelJS) {
      toast("Komponen ekspor Excel belum siap.", "error");
      return;
    }
    const sem = state.promesSemester;
    const { cols } = getSemesterColumns(state.calendar, sem);
    const tpList = state.tpList.filter((t) => Number(t.semester) === sem);

    const wb = new global.ExcelJS.Workbook();
    wb.creator = "";
    const ws = wb.addWorksheet(`PROMES SEM ${sem}`);
    ws.views = [{ state: "frozen", xSplit: 3, ySplit: 3 }];

    const header = ["No", "Kode TP", "Materi Pokok", "JP", ...cols.map((c) => `${c.monthName.slice(0, 3)} M${c.weekNum}`)];
    ws.mergeCells(1, 1, 1, header.length);
    ws.getCell(1, 1).value = `PROGRAM SEMESTER ${sem} — ${String(state.subjectInfo?.name || "").toUpperCase()}`;
    ws.getCell(1, 1).font = { bold: true, size: 13 };
    ws.getCell(1, 1).alignment = { horizontal: "center" };

    ws.getRow(3).values = header;
    ws.getRow(3).font = { bold: true };
    tpList.forEach((tp, idx) => {
      const vals = [idx + 1, tp.kode_tp, tp.materi_pokok, Number(tp.alokasi_jp)];
      cols.forEach((c) => {
        vals.push(c.status !== "efektif" ? WEEK_STATUS_META[c.status]?.short || "-" : (Number(tp.promes?.[c.key]) || ""));
      });
      ws.addRow(vals);
    });

    const buf = await wb.xlsx.writeBuffer();
    downloadBlob(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `Promes_Sem${sem}_${sanitizeFilename(state.subjectInfo?.name)}.xlsx`);
    toast(`Promes Semester ${sem} berhasil diunduh.`, "success");
  }

  /* ------------------------------------------------------------------ */
  /* 8. DELEGASI EVENT TERISOLASI DI #cur-view                           */
  /* ------------------------------------------------------------------ */
  function bindEventsOnce() {
    if (state.initialized) return;
    const root = getViewRoot();
    if (!root) return;
    state.initialized = true;

    root.addEventListener("click", async (e) => {
      const tabBtn = e.target.closest("[data-cur-tab]");
      if (tabBtn) {
        const t = tabBtn.dataset.curTab;
        if (["calendar", "generator", "prota", "promes"].includes(t)) {
          state.activeTab = t;
          renderShell();
        }
        return;
      }

      const actBtn = e.target.closest("[data-cur-action]");
      if (!actBtn) return;
      const act = actBtn.dataset.curAction;

      if (act === "go-master") {
        global.MejaGuruUI?.navigateTo?.("master-view", { returnTo: "cur-view" });
      } else if (act === "set-brush") {
        state.calendarBrush = actBtn.dataset.curBrush || "cycle";
        renderCalendarPanel();
      } else if (act === "toggle-cal-week") {
        const mNum = String(actBtn.dataset.curMonth);
        const wIdx = parseInt(actBtn.dataset.curWeek, 10);
        const cm = state.calendar?.months?.[mNum];
        if (!cm || !cm.weeks[wIdx]) return;
        if (state.calendarBrush === "cycle") {
          const i = WEEK_STATUS_ORDER.indexOf(cm.weeks[wIdx]);
          cm.weeks[wIdx] = WEEK_STATUS_ORDER[(i + 1) % WEEK_STATUS_ORDER.length];
        } else {
          cm.weeks[wIdx] = state.calendarBrush;
        }
        await persistCalendar();
        renderCalendarPanel();
      } else if (act === "set-wc") {
        const mNum = String(actBtn.dataset.curMonth);
        const targetLen = parseInt(actBtn.dataset.curWc, 10);
        const cm = state.calendar?.months?.[mNum];
        if (!cm || cm.weeks.length === targetLen) return;
        if (targetLen === 5) cm.weeks.push("efektif");
        else cm.weeks = cm.weeks.slice(0, 4);
        cm.weekCount = cm.weeks.length;
        await persistCalendar();
        renderCalendarPanel();
      } else if (act === "reset-cal") {
        const ok = await confirmModal({
          title: "Reset Kalender Akademik?",
          body: "Seluruh 12 bulan akan dikembalikan ke pola efektif standar.",
          confirmText: "Ya, Reset",
          danger: true
        });
        if (ok) {
          state.calendar = createDefaultCalendar(state.academicYearLabel);
          await persistCalendar();
          renderCalendarPanel();
          toast("Kalender dikembalikan ke pola standar.", "success");
        }
      } else if (act === "generate-ai") {
        await generateWithAI();
      } else if (act === "add-tp") {
        const cpId = state.cpRecord?.id || genId("cp");
        state.tpList.push({
          id: genId("tp"),
          cp_id: cpId,
          kode_tp: `TP 1.${state.tpList.length + 1}`,
          elemen: "",
          semester: 1,
          tujuan_pembelajaran: "",
          materi_pokok: "",
          alokasi_jp: Math.max(1, Number(state.subjectInfo?.jp_per_week) || 4),
          promes: {}
        });
        await persistCurriculumNow();
        renderGeneratorPanel();
      } else if (act === "del-tp") {
        const idx = parseInt(actBtn.dataset.curTpIdx, 10);
        if (Number.isNaN(idx) || !state.tpList[idx]) return;
        const ok = await confirmModal({
          title: "Hapus Baris TP?",
          body: `Baris "${state.tpList[idx].kode_tp || "TP"}" akan dihapus.`,
          confirmText: "Hapus",
          danger: true
        });
        if (ok) {
          state.tpList.splice(idx, 1);
          await persistCurriculumNow();
          renderGeneratorPanel();
        }
      } else if (act === "to-modul") {
        openWizardFromTp(actBtn.dataset.curTpId);
      } else if (act === "promes-sem") {
        state.promesSemester = Number(actBtn.dataset.curSem) === 2 ? 2 : 1;
        renderPromesPanel();
      } else if (act === "autofill-promes") {
        const sem = state.promesSemester;
        const jpPerWeek = Math.max(1, Number(state.subjectInfo?.jp_per_week) || 4);
        const { cols } = getSemesterColumns(state.calendar, sem);
        const effCols = cols.filter((c) => c.status === "efektif");
        const tpItems = state.tpList.filter((t) => Number(t.semester) === sem);
        if (!tpItems.length || !effCols.length) {
          toast("Pastikan ada TP dan minggu efektif pada semester ini.", "warning");
          return;
        }
        tpItems.forEach((tp) => {
          tp.promes = tp.promes && typeof tp.promes === "object" ? tp.promes : {};
          cols.forEach((c) => { delete tp.promes[c.key]; });
        });
        let wc = 0;
        let used = 0;
        tpItems.forEach((tp) => {
          let need = Math.max(0, Number(tp.alokasi_jp) || 0);
          while (need > 0 && wc < effCols.length) {
            const left = jpPerWeek - used;
            if (left <= 0) { wc += 1; used = 0; continue; }
            const put = Math.min(need, left);
            tp.promes[effCols[wc].key] = (Number(tp.promes[effCols[wc].key]) || 0) + put;
            need -= put;
            used += put;
            if (used >= jpPerWeek) { wc += 1; used = 0; }
          }
        });
        await persistCurriculumNow();
        renderPromesPanel();
        toast(`Distribusi otomatis Semester ${sem} selesai.`, "success");
      } else if (act === "export-prota-xlsx") {
        await exportProtaExcel();
      } else if (act === "export-promes-xlsx") {
        await exportPromesExcel();
      }
    });

    root.addEventListener("input", (e) => {
      const idxAttr = e.target.dataset?.curTpIdx;
      const field = e.target.dataset?.curTpField;
      if (idxAttr !== undefined && field) {
        const idx = parseInt(idxAttr, 10);
        if (!state.tpList[idx]) return;
        if (field === "alokasi_jp") state.tpList[idx][field] = Math.max(1, parseInt(e.target.value, 10) || 1);
        else if (field === "semester") state.tpList[idx][field] = Number(e.target.value) === 2 ? 2 : 1;
        else state.tpList[idx][field] = e.target.value;
        persistCurriculumDebounced();
        return;
      }

      const promesTp = e.target.dataset?.curPromesTp;
      const promesKey = e.target.dataset?.curPromesKey;
      if (promesTp && promesKey) {
        const tp = state.tpList.find((t) => t.id === promesTp);
        if (!tp) return;
        tp.promes = tp.promes && typeof tp.promes === "object" ? tp.promes : {};
        const val = parseInt(e.target.value, 10);
        if (Number.isFinite(val) && val > 0) tp.promes[promesKey] = val;
        else delete tp.promes[promesKey];
        persistCurriculumDebounced();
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
          const relevant = ["subjects", "classes", "curriculum_cp_tp", "academic_calendar_events", "schools", "teacher_profiles"];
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
  /* 9. API PUBLIK                                                       */
  /* ------------------------------------------------------------------ */
  async function open() {
    bindEventsOnce();
    await loadAllData();
    renderShell();
  }

  global.MejaGuruCurriculum = Object.freeze({
    open,
    getPlanByWeek
  });
  global.EduPlanCurriculum = Object.freeze({
    open,
    syncClasses: open,
    getCurriculumPlanByWeek: getPlanByWeek
  });
})(typeof window !== "undefined" ? window : globalThis);
