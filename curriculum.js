/* ==========================================================================
 * curriculum.js — Tahap 2: Perencanaan Kurikulum Terintegrasi
 * Kalender Akademik (12 Bulan) -> CP, TP & ATP (AI) -> Prota & Promes
 * 100% tersimpan lokal di localStorage & sinkron dengan Profil Guru/Kelas.
 * ========================================================================== */
(() => {
  "use strict";

  // =========================================================================
  // 1. KONSTANTA & KONFIGURASI
  // =========================================================================
  const STORAGE_KEY = "eduplan_curriculum_v1";
  const PROFILE_STORAGE_KEY = "eduplan_profile";
  const CLASSES_STORAGE_KEY = "eduplan_classes";
  const ACTIVE_PROFILE_KEY = "eduplan_active_profile_id";
  const HANDOFF_SESSION_KEY = "eduplan_pending_curriculum_handoff";

  const DEFAULT_TAHUN_AJARAN = "2026/2027";
  const DEFAULT_AI_MODEL = "gemini-3.8-flash";
  const DEFAULT_CLASS_ID = "default_class";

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

  // State UI lokal modul
  const uiState = {
    initialized: false,
    activeTab: "calendar", // calendar | generator | prota | promes
    calendarBrush: "cycle", // cycle | efektif | pts | pas | libur
    promesSemester: 1, // 1 | 2
    isGenerating: false,
    saveTimer: null
  };

  // =========================================================================
  // 2. UTILITAS UMUM & STORAGE
  // =========================================================================
  function safeReadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function safeWriteJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      console.error("curriculum.js gagal menulis localStorage:", err);
      showToast("Gagal menyimpan ke penyimpanan lokal browser.", "error");
      return false;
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

  function genId(prefix = "curr") {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return `${prefix}_${window.crypto.randomUUID().slice(0, 8)}`;
    }
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function sanitizeFilename(str) {
    return String(str || "Kurikulum")
      .replace(/[\\/:*?"<>|]+/g, "")
      .replace(/\s+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 65) || "Kurikulum";
  }

  function getTodayIndonesian() {
    const d = new Date();
    return `${d.getDate()} ${MONTH_NAMES_ID[d.getMonth()]} ${d.getFullYear()}`;
  }

  function downloadBlob(blob, filename) {
    if (typeof window.saveAs === "function") {
      window.saveAs(blob, filename);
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

  let toastTimer = null;
  function showToast(message, type = "info") {
    let el = document.getElementById("currToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "currToast";
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.className =
      "fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold shadow-lg transition-opacity " +
      (type === "error"
        ? "bg-rose-700 text-white"
        : type === "success"
        ? "bg-emerald-700 text-white"
        : "bg-slate-900 text-white");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add("hidden");
    }, 3400);
  }

  // =========================================================================
  // 3. INTEGRASI PROFIL GURU & KELAS
  // =========================================================================
  function getProfiles() {
    const fromState = window.appState?.profiles;
    if (Array.isArray(fromState) && fromState.length > 0) return fromState;
    const raw = safeReadJSON(PROFILE_STORAGE_KEY, []);
    if (Array.isArray(raw)) return raw.filter((p) => p && typeof p === "object");
    if (raw && typeof raw === "object") return [raw];
    return [];
  }

  function getClasses() {
    const profiles = getProfiles();
    const list = [];
    const seen = new Set();

    profiles.forEach((p) => {
      if (!p || !p.id) return;
      const name = String(p.nama_kelas || p.satuan_pendidikan || "Kelas").trim();
      list.push({
        id: p.id,
        name: p.nama_kelas ? `${p.nama_kelas}${p.satuan_pendidikan ? ` — ${p.satuan_pendidikan}` : ""}` : name,
        shortName: String(p.nama_kelas || "Kelas").trim(),
        fase: String(p.fase || "").trim(),
        tahun_ajaran: String(p.tahun_ajaran || DEFAULT_TAHUN_AJARAN).trim(),
        profile: p
      });
      seen.add(p.id);
    });

    const storedClasses = safeReadJSON(CLASSES_STORAGE_KEY, []);
    if (Array.isArray(storedClasses)) {
      storedClasses.forEach((c) => {
        if (!c || !c.id || seen.has(c.id)) return;
        list.push({
          id: c.id,
          name: String(c.name || c.id).trim(),
          shortName: String(c.name || c.id).trim(),
          fase: String(c.fase || "").trim(),
          tahun_ajaran: DEFAULT_TAHUN_AJARAN,
          profile: null
        });
        seen.add(c.id);
      });
    }

    if (list.length === 0) {
      list.push({
        id: DEFAULT_CLASS_ID,
        name: "Kelas Umum (Belum ada Profil Guru)",
        shortName: "Kelas Umum",
        fase: "",
        tahun_ajaran: DEFAULT_TAHUN_AJARAN,
        profile: null
      });
    }

    return list;
  }

  function getActiveProfile(classId) {
    const classes = getClasses();
    const found = classes.find((c) => c.id === classId);
    if (found?.profile) return found.profile;
    const profiles = getProfiles();
    const activeId = window.appState?.activeProfileId || localStorage.getItem(ACTIVE_PROFILE_KEY) || "";
    return profiles.find((p) => p.id === activeId) || profiles[0] || {
      satuan_pendidikan: "Satuan Pendidikan",
      nama_kelas: found?.shortName || "Kelas",
      fase: found?.fase || "",
      tahun_ajaran: DEFAULT_TAHUN_AJARAN,
      kota: "Jakarta",
      nama_penyusun: "Guru / Wali Kelas",
      nip_penyusun: "-",
      nama_kepsek: "Kepala Sekolah",
      nip_kepsek: "-"
    };
  }

  // =========================================================================
  // 4. STRUKTUR & DEFAULT STORE KURIKULUM (localStorage)
  // =========================================================================
  function parseStartYear(tahunAjaran) {
    const match = String(tahunAjaran || DEFAULT_TAHUN_AJARAN).match(/(\d{4})/);
    const yr = match ? parseInt(match[1], 10) : 2026;
    return Number.isFinite(yr) && yr >= 2020 && yr <= 2045 ? yr : 2026;
  }

  function getDefaultWeekCount(monthNum, tahunAjaran) {
    const startYear = parseStartYear(tahunAjaran);
    const year = monthNum >= 7 ? startYear : startYear + 1;
    // Hitung jumlah hari Senin dalam bulan tersebut (hasil realistis 4 atau 5 minggu)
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
    return {
      tahun_ajaran: tahunAjaran,
      months
    };
  }

  function createDefaultSubjectPlan(profile, mapelName = "IPAS") {
    const rawFase = String(profile?.fase || "Fase C").trim();
    const rawKelas = String(profile?.nama_kelas || "Kelas V").trim();
    const faseKelas = rawFase && rawKelas && !rawKelas.toLowerCase().includes(rawFase.toLowerCase())
      ? `${rawFase} / ${rawKelas}`
      : rawKelas || rawFase;

    return {
      id: genId("subj"),
      jenjang: inferJenjang(rawFase),
      fase_kelas: faseKelas,
      mata_pelajaran: mapelName,
      tahun_ajaran: String(profile?.tahun_ajaran || DEFAULT_TAHUN_AJARAN),
      alokasi_jp_per_minggu: 4,
      ai_model: DEFAULT_AI_MODEL,
      capaian_pembelajaran: "",
      review_notes: [],
      updated_at: new Date().toISOString(),
      daftar_tp_atp: []
    };
  }

  function inferJenjang(faseText) {
    const t = String(faseText || "").toLowerCase();
    if (t.includes("paud") || t.includes("fondasi")) return "PAUD";
    if (t.includes("fase d")) return "SMP / MTs";
    if (t.includes("fase e") || t.includes("fase f")) return "SMA / MA";
    return "SD / MI";
  }

  function inferMinutesPerJp(jenjang) {
    const j = String(jenjang || "").toLowerCase();
    if (j.includes("smp")) return 40;
    if (j.includes("sma") || j.includes("smk")) return 45;
    if (j.includes("paud")) return 30;
    return 35;
  }

  function loadStore() {
    const raw = safeReadJSON(STORAGE_KEY, null);
    if (!raw || typeof raw !== "object") {
      return {
        version: 1,
        activeClassId: "",
        activeSubjectByClass: {},
        calendars: {},
        plans: {}
      };
    }
    return {
      version: 1,
      activeClassId: String(raw.activeClassId || ""),
      activeSubjectByClass: raw.activeSubjectByClass && typeof raw.activeSubjectByClass === "object" ? raw.activeSubjectByClass : {},
      calendars: raw.calendars && typeof raw.calendars === "object" ? raw.calendars : {},
      plans: raw.plans && typeof raw.plans === "object" ? raw.plans : {}
    };
  }

  let store = loadStore();

  function saveStoreNow() {
    clearTimeout(uiState.saveTimer);
    uiState.saveTimer = null;
    safeWriteJSON(STORAGE_KEY, store);
  }

  function saveStoreDebounced() {
    clearTimeout(uiState.saveTimer);
    uiState.saveTimer = setTimeout(() => {
      safeWriteJSON(STORAGE_KEY, store);
      uiState.saveTimer = null;
    }, 300);
  }

  function ensureClassData(classId) {
    const classes = getClasses();
    const targetClass = classes.find((c) => c.id === classId) || classes[0];
    const resolvedId = targetClass.id;
    const profile = getActiveProfile(resolvedId);

    if (!store.calendars[resolvedId] || !store.calendars[resolvedId].months) {
      store.calendars[resolvedId] = createDefaultCalendar(profile.tahun_ajaran || DEFAULT_TAHUN_AJARAN);
    } else {
      ALL_MONTHS.forEach((m) => {
        const key = String(m.num);
        const calM = store.calendars[resolvedId].months[key];
        if (!calM || !Array.isArray(calM.weeks) || calM.weeks.length === 0) {
          const wc = getDefaultWeekCount(m.num, store.calendars[resolvedId].tahun_ajaran);
          store.calendars[resolvedId].months[key] = {
            weekCount: wc,
            weeks: Array.from({ length: wc }, () => "efektif")
          };
        } else {
          calM.weekCount = calM.weeks.length;
        }
      });
    }

    if (!Array.isArray(store.plans[resolvedId]) || store.plans[resolvedId].length === 0) {
      store.plans[resolvedId] = [createDefaultSubjectPlan(profile, "IPAS")];
    }

    const activeSubjId = store.activeSubjectByClass[resolvedId];
    if (!activeSubjId || !store.plans[resolvedId].some((s) => s.id === activeSubjId)) {
      store.activeSubjectByClass[resolvedId] = store.plans[resolvedId][0].id;
    }

    return resolvedId;
  }

  function getActiveClassId() {
    const classes = getClasses();
    const preferredProfileId = window.appState?.activeProfileId || localStorage.getItem(ACTIVE_PROFILE_KEY) || "";
    if (store.activeClassId && classes.some((c) => c.id === store.activeClassId)) {
      return ensureClassData(store.activeClassId);
    }
    if (preferredProfileId && classes.some((c) => c.id === preferredProfileId)) {
      store.activeClassId = preferredProfileId;
      return ensureClassData(preferredProfileId);
    }
    store.activeClassId = classes[0].id;
    return ensureClassData(store.activeClassId);
  }

  function getCurrentCalendar(classId = getActiveClassId()) {
    const resolved = ensureClassData(classId);
    return store.calendars[resolved];
  }

  function getCurrentSubjects(classId = getActiveClassId()) {
    const resolved = ensureClassData(classId);
    return store.plans[resolved];
  }

  function getCurrentSubject(classId = getActiveClassId()) {
    const resolved = ensureClassData(classId);
    const list = store.plans[resolved];
    const id = store.activeSubjectByClass[resolved];
    return list.find((s) => s.id === id) || list[0];
  }

  // =========================================================================
  // 5. KALKULASI MINGGU EFEKTIF & JP EFEKTIF
  // =========================================================================
  function getCalendarStats(calendar, jpPerMinggu) {
    const jp = Math.max(1, Number(jpPerMinggu) || 1);
    const calcForMonths = (monthsMeta) => {
      let totalWeeks = 0;
      let effective = 0;
      let pts = 0;
      let pas = 0;
      let libur = 0;
      monthsMeta.forEach((m) => {
        const cm = calendar.months[String(m.num)];
        if (!cm) return;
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

    const sem1 = calcForMonths(SEM1_MONTHS);
    const sem2 = calcForMonths(SEM2_MONTHS);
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
    const validMonths = semester === 1
      ? new Set([7, 8, 9, 10, 11, 12])
      : semester === 2
      ? new Set([1, 2, 3, 4, 5, 6])
      : null;

    return Object.entries(promes).reduce((sum, [key, val]) => {
      const [mStr] = key.split("-");
      const mNum = Number(mStr);
      if (validMonths && !validMonths.has(mNum)) return sum;
      const num = Number(val);
      return sum + (Number.isFinite(num) && num > 0 ? num : 0);
    }, 0);
  }

  function getProtaTotals(subject) {
    const list = Array.isArray(subject?.daftar_tp_atp) ? subject.daftar_tp_atp : [];
    const sem1 = list.filter((t) => Number(t.semester) === 1).reduce((s, t) => s + (Number(t.alokasi_jp) || 0), 0);
    const sem2 = list.filter((t) => Number(t.semester) === 2).reduce((s, t) => s + (Number(t.alokasi_jp) || 0), 0);
    return { sem1, sem2, total: sem1 + sem2 };
  }

  // =========================================================================
  // 6. HELPER GLOBAL UNTUK TAHAP 3 (JURNAL HARIAN GURU)
  // =========================================================================
  function getCurriculumPlanByWeek(classId, yearMonth, weekIndex) {
    // Selalu baca ulang dari localStorage bila modul belum di-open di tab ini
    if (!uiState.initialized) {
      store = loadStore();
    }

    const classes = getClasses();
    const resolvedClassId =
      classId && store.calendars[classId]
        ? classId
        : classId && classes.some((c) => c.id === classId)
        ? classId
        : getActiveClassId();

    const ymRaw = String(yearMonth || "").trim();
    let monthNum = null;
    let yearNum = null;

    const ymMatch = ymRaw.match(/^(\d{4})[-/](\d{1,2})/);
    if (ymMatch) {
      yearNum = parseInt(ymMatch[1], 10);
      monthNum = parseInt(ymMatch[2], 10);
    } else {
      const mOnly = parseInt(ymRaw, 10);
      if (Number.isInteger(mOnly) && mOnly >= 1 && mOnly <= 12) {
        monthNum = mOnly;
      }
    }

    const wIdx = parseInt(weekIndex, 10);
    if (!Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12 || !Number.isInteger(wIdx) || wIdx < 1 || wIdx > 5) {
      return {
        ok: false,
        error: "Parameter yearMonth ('YYYY-MM') atau weekIndex (1..5) tidak valid.",
        class_id: resolvedClassId,
        year_month: ymRaw,
        week_index: wIdx,
        calendar_status: null,
        calendar_status_label: "-",
        is_effective: false,
        plans: [],
        summary_text: "Parameter minggu tidak valid."
      };
    }

    const semester = monthNum >= 7 ? 1 : 2;
    const monthMeta = ALL_MONTHS.find((m) => m.num === monthNum);
    const cal = store.calendars[resolvedClassId] || createDefaultCalendar(DEFAULT_TAHUN_AJARAN);
    const calMonth = cal.months?.[String(monthNum)];
    const rawStatus = calMonth && Array.isArray(calMonth.weeks) ? calMonth.weeks[wIdx - 1] : null;
    const statusKey = rawStatus && WEEK_STATUS_META[rawStatus] ? rawStatus : null;
    const statusMeta = statusKey ? WEEK_STATUS_META[statusKey] : null;
    const isEffective = statusKey === "efektif";
    const keyStr = `${monthNum}-${wIdx}`;

    const subjectPlans = Array.isArray(store.plans[resolvedClassId]) ? store.plans[resolvedClassId] : [];
    const matchedPlans = [];

    subjectPlans.forEach((subj) => {
      const tpList = Array.isArray(subj?.daftar_tp_atp) ? subj.daftar_tp_atp : [];
      tpList.forEach((tp) => {
        const jpWeek = Number(tp?.promes?.[keyStr] || 0);
        if (jpWeek > 0) {
          matchedPlans.push({
            subject_id: subj.id,
            mata_pelajaran: subj.mata_pelajaran,
            jenjang: subj.jenjang,
            fase_kelas: subj.fase_kelas,
            kode_tp: tp.kode_tp,
            elemen: tp.elemen,
            semester: Number(tp.semester),
            tujuan_pembelajaran: tp.tujuan_pembelajaran,
            materi_pokok: tp.materi_pokok,
            jp_minggu_ini: jpWeek,
            total_jp_tp: Number(tp.alokasi_jp) || 0
          });
        }
      });
    });

    let summaryText = "";
    if (!statusKey) {
      summaryText = `Minggu ke-${wIdx} ${monthMeta?.name || ""} di luar rentang minggu kalender.`;
    } else if (!isEffective) {
      summaryText = `Kalender Akademik: ${statusMeta.label}.`;
    } else if (matchedPlans.length === 0) {
      summaryText = `Minggu efektif, belum ada jadwal TP di Promes untuk ${monthMeta?.name || ""} Minggu ke-${wIdx}.`;
    } else {
      summaryText = matchedPlans
        .map((p) => `${p.mata_pelajaran} (${p.kode_tp} — ${p.materi_pokok}, ${p.jp_minggu_ini} JP)`)
        .join("; ");
    }

    return {
      ok: true,
      class_id: resolvedClassId,
      tahun_ajaran: cal.tahun_ajaran || DEFAULT_TAHUN_AJARAN,
      year_month: ymRaw || (yearNum ? `${yearNum}-${String(monthNum).padStart(2, "0")}` : String(monthNum)),
      month_num: monthNum,
      month_name: monthMeta?.name || MONTH_NAMES_ID[monthNum - 1],
      semester,
      week_index: wIdx,
      calendar_status: statusKey,
      calendar_status_label: statusMeta?.label || "Di luar rentang",
      is_effective: isEffective,
      plans: matchedPlans,
      summary_text: summaryText
    };
  }

  // =========================================================================
  // 7. INTEGRASI HANDOFF KE WIZARD MODUL AJAR ("Buat Modul Ajar ->")
  // =========================================================================
  function openModuleWizardFromTp(tpId) {
    const classId = getActiveClassId();
    const subject = getCurrentSubject(classId);
    const profile = getActiveProfile(classId);
    const tp = subject.daftar_tp_atp.find((item) => item.id === tpId);
    if (!tp) {
      showToast("Baris TP tidak ditemukan.", "error");
      return;
    }

    const minsPerJp = inferMinutesPerJp(subject.jenjang);
    const jpPerMinggu = Math.max(1, Number(subject.alokasi_jp_per_minggu) || 3);
    const totalJpTp = Math.max(1, Number(tp.alokasi_jp) || jpPerMinggu);
    const estPertemuan = Math.min(Math.max(Math.round(totalJpTp / jpPerMinggu) || 1, 1), 6);
    const jpPerPertemuan = Math.max(1, Math.round(totalJpTp / estPertemuan));

    const jenjangClean = String(subject.jenjang || "").split("/")[0].trim();
    const faseKelasCombined = subject.fase_kelas.toLowerCase().includes(jenjangClean.toLowerCase())
      ? subject.fase_kelas
      : [jenjangClean, subject.fase_kelas].filter(Boolean).join(" / ");

    const snapshot = {
      source: "curriculum",
      class_id: classId,
      subject_id: subject.id,
      tp_id: tp.id,
      kode_tp: tp.kode_tp,
      elemen: tp.elemen,
      semester: tp.semester,
      jenjang: subject.jenjang,
      fase_kelas: faseKelasCombined,
      mata_pelajaran: subject.mata_pelajaran,
      tahun_ajaran: subject.tahun_ajaran || getCurrentCalendar(classId).tahun_ajaran,
      materi_pokok: tp.materi_pokok,
      capaian_pembelajaran: subject.capaian_pembelajaran,
      tujuan_pembelajaran: `${tp.kode_tp}: ${tp.tujuan_pembelajaran}`,
      alokasi_jp: totalJpTp,
      jumlah_pertemuan: estPertemuan,
      jp_per_pertemuan_text: `${jpPerPertemuan} JP (${jpPerPertemuan} x ${minsPerJp} menit)`,
      profile
    };

    window.appState = window.appState || {};
    window.appState.pendingCurriculumHandoff = snapshot;
    try {
      sessionStorage.setItem(HANDOFF_SESSION_KEY, JSON.stringify(snapshot));
    } catch {
      // Abaikan jika sessionStorage dibatasi
    }

    if (typeof window.startNewWizard !== "function") {
      showToast("Snapshot CP/TP tersimpan. Buka Wizard Modul Ajar untuk melanjutkan.", "info");
      return;
    }

    // Buka Wizard Modul Ajar lalu timpa field dari snapshot TP/ATP
    window.startNewWizard();

    setTimeout(() => {
      const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el && val !== undefined && val !== null) el.value = String(val);
      };

      const profSel = document.getElementById("wizProfileSelect");
      if (profSel && profile?.id && [...profSel.options].some((o) => o.value === profile.id)) {
        profSel.value = profile.id;
        if (typeof window.applyProfileToWizard === "function") {
          window.applyProfileToWizard(profile.id);
        }
      }

      if (profile?.satuan_pendidikan) setVal("wizSchool", profile.satuan_pendidikan);
      if (profile?.nama_penyusun) setVal("wizTeacherName", profile.nama_penyusun);
      if (profile?.nip_penyusun) setVal("wizTeacherNip", profile.nip_penyusun);
      if (profile?.nama_kepsek) setVal("wizPrincipalName", profile.nama_kepsek);
      if (profile?.nip_kepsek) setVal("wizPrincipalNip", profile.nip_kepsek);

      setVal("wizTahunAjaran", snapshot.tahun_ajaran);
      setVal("wizMapel", snapshot.mata_pelajaran);
      setVal("wizFaseKelas", snapshot.fase_kelas);
      setVal("wizTopik", snapshot.materi_pokok);
      setVal("wizJumlahPertemuan", String(snapshot.jumlah_pertemuan));
      setVal("wizJpPerPertemuan", snapshot.jp_per_pertemuan_text);
      setVal("wizCpInput", snapshot.capaian_pembelajaran);
      setVal("wizTpInput", snapshot.tujuan_pembelajaran);

      if (typeof window.goToWizardStep === "function") {
        window.goToWizardStep(1);
      }
      showToast(`CP, TP (${tp.kode_tp}), & Materi otomatis diisikan ke Wizard Modul Ajar!`, "success");
    }, 30);
  }

  // =========================================================================
  // 8. RENDERING ANTARMUKA UTAMA (#viewCurriculum)
  // =========================================================================
  function getMountContainer() {
    let el = document.getElementById("viewCurriculum");
    if (!el) {
      el = document.createElement("div");
      el.id = "viewCurriculum";
      el.className = "hidden min-h-screen flex-col bg-slate-100";
      document.body.appendChild(el);
    }
    return el;
  }

  function renderShell() {
    const container = getMountContainer();
    const classes = getClasses();
    const classId = getActiveClassId();
    const subjects = getCurrentSubjects(classId);
    const activeSubj = getCurrentSubject(classId);

    const hasAttendance = Boolean(document.getElementById("viewAttendance"));
    const tabBtnClass = (key) =>
      uiState.activeTab === key
        ? "px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold bg-indigo-600 text-white shadow-sm transition"
        : "px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition";

    container.innerHTML = `
      <header class="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <div class="flex items-center gap-2">
              <span class="bg-violet-600 text-white text-[11px] font-bold px-2.5 py-0.5 rounded-full">TAHAP 2</span>
              <span class="text-xs font-medium text-slate-500">Kalender Akademik &bull; CP, TP &amp; ATP &bull; Prota &amp; Promes</span>
            </div>
            <h1 class="text-xl font-bold text-slate-900 mt-0.5">Perencanaan Kurikulum Terintegrasi</h1>
          </div>

          <div class="flex flex-wrap items-center gap-2.5">
            <nav aria-label="Navigasi Utama Modul" class="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button type="button" data-curr-nav="modul" class="px-3 py-1.5 text-xs font-semibold rounded-lg text-slate-600 hover:text-slate-900 transition">
                📘 Modul Ajar
              </button>
              <button type="button" data-curr-nav="curriculum" class="px-3 py-1.5 text-xs font-bold rounded-lg bg-white text-violet-700 shadow-sm transition">
                📅 Kurikulum
              </button>
              ${hasAttendance ? `
              <button type="button" data-curr-nav="attendance" class="px-3 py-1.5 text-xs font-semibold rounded-lg text-slate-600 hover:text-slate-900 transition">
                📊 Rekap Absensi
              </button>` : ""}
            </nav>
            <button type="button" data-curr-nav="modul" class="px-3.5 py-2 text-xs font-semibold bg-slate-100 text-slate-700 rounded-xl hover:bg-slate-200 transition">
              &larr; Dashboard
            </button>
          </div>
        </div>
      </header>

      <main class="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex-1 space-y-5">
        <!-- BAR PEMILIH KELAS, MAPEL & 4 SUB-TAB -->
        <section class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-4">
          <div class="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div class="flex flex-wrap items-center gap-2.5">
              <div class="flex items-center gap-1.5">
                <label for="currClassSelect" class="text-xs font-bold text-slate-600">Kelas:</label>
                <select id="currClassSelect" class="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs sm:text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500">
                  ${classes.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === classId ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("")}
                </select>
              </div>
              <div class="flex items-center gap-1.5">
                <label for="currSubjectSelect" class="text-xs font-bold text-slate-600">Mapel:</label>
                <select id="currSubjectSelect" class="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs sm:text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500">
                  ${subjects.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === activeSubj.id ? "selected" : ""}>${escapeHtml(s.mata_pelajaran)} (${escapeHtml(s.alokasi_jp_per_minggu)} JP/mgg)</option>`).join("")}
                </select>
                <button type="button" id="currAddSubjectBtn" class="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition">+ Mapel</button>
                ${subjects.length > 1 ? `<button type="button" id="currDelSubjectBtn" title="Hapus mata pelajaran ini" class="px-2.5 py-1.5 rounded-xl border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition">Hapus</button>` : ""}
              </div>
            </div>

            <div role="tablist" aria-label="Sub-tab Kurikulum" class="flex flex-wrap items-center gap-1.5">
              <button type="button" role="tab" data-curr-tab="calendar" class="${tabBtnClass("calendar")}">1. Kalender Akademik</button>
              <button type="button" role="tab" data-curr-tab="generator" class="${tabBtnClass("generator")}">2. CP, TP &amp; ATP</button>
              <button type="button" role="tab" data-curr-tab="prota" class="${tabBtnClass("prota")}">3. Prota</button>
              <button type="button" role="tab" data-curr-tab="promes" class="${tabBtnClass("promes")}">4. Promes</button>
            </div>
          </div>
        </section>

        <!-- KONTEN SUB-TAB AKTIF -->
        <div id="currTabContent" class="space-y-5"></div>
      </main>
    `;

    bindShellEvents(container);
    renderActiveSubTab();
  }

  function bindShellEvents(container) {
    container.querySelectorAll("[data-curr-nav]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.currNav;
        if (target === "curriculum") return;
        if (typeof window.switchTopModule === "function") {
          window.switchTopModule(target);
        } else if (typeof window.showView === "function") {
          window.showView(target === "attendance" ? "attendance" : "dashboard");
        }
      });
    });

    container.querySelectorAll("[data-curr-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.activeTab = btn.dataset.currTab;
        renderShell();
      });
    });

    const classSel = container.querySelector("#currClassSelect");
    if (classSel) {
      classSel.addEventListener("change", () => {
        store.activeClassId = classSel.value;
        ensureClassData(store.activeClassId);
        saveStoreNow();
        renderShell();
      });
    }

    const subjSel = container.querySelector("#currSubjectSelect");
    if (subjSel) {
      subjSel.addEventListener("change", () => {
        const cid = getActiveClassId();
        store.activeSubjectByClass[cid] = subjSel.value;
        saveStoreNow();
        renderShell();
      });
    }

    const addSubjBtn = container.querySelector("#currAddSubjectBtn");
    if (addSubjBtn) {
      addSubjBtn.addEventListener("click", () => {
        const name = prompt("Masukkan nama Mata Pelajaran baru (contoh: Matematika, Bahasa Indonesia, Pendidikan Pancasila):");
        if (!name || !name.trim()) return;
        const cid = getActiveClassId();
        const profile = getActiveProfile(cid);
        const newSubj = createDefaultSubjectPlan(profile, name.trim());
        newSubj.tahun_ajaran = getCurrentCalendar(cid).tahun_ajaran || newSubj.tahun_ajaran;
        store.plans[cid].push(newSubj);
        store.activeSubjectByClass[cid] = newSubj.id;
        saveStoreNow();
        showToast(`Mata pelajaran "${newSubj.mata_pelajaran}" ditambahkan.`, "success");
        renderShell();
      });
    }

    const delSubjBtn = container.querySelector("#currDelSubjectBtn");
    if (delSubjBtn) {
      delSubjBtn.addEventListener("click", () => {
        const cid = getActiveClassId();
        const list = getCurrentSubjects(cid);
        if (list.length <= 1) return;
        const active = getCurrentSubject(cid);
        if (!confirm(`Hapus rencana kurikulum untuk "${active.mata_pelajaran}" beserta seluruh TP dan Promesnya?`)) return;
        store.plans[cid] = list.filter((s) => s.id !== active.id);
        store.activeSubjectByClass[cid] = store.plans[cid][0].id;
        saveStoreNow();
        showToast(`Mata pelajaran "${active.mata_pelajaran}" dihapus.`, "success");
        renderShell();
      });
    }
  }

  function renderActiveSubTab() {
    const content = document.getElementById("currTabContent");
    if (!content) return;
    if (uiState.activeTab === "calendar") renderCalendarTab(content);
    else if (uiState.activeTab === "generator") renderGeneratorTab(content);
    else if (uiState.activeTab === "prota") renderProtaTab(content);
    else if (uiState.activeTab === "promes") renderPromesTab(content);
  }

  // =========================================================================
  // 9. SUB-TAB 1: KALENDER AKADEMIK (12 BULAN)
  // =========================================================================
  function renderCalendarTab(root) {
    const classId = getActiveClassId();
    const cal = getCurrentCalendar(classId);
    const subj = getCurrentSubject(classId);
    const jpPerMinggu = Math.max(1, Number(subj.alokasi_jp_per_minggu) || 4);
    const stats = getCalendarStats(cal, jpPerMinggu);

    const brushBtn = (key, label, activeCls) => {
      const active = uiState.calendarBrush === key;
      return `<button type="button" data-cal-brush="${key}" class="px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition ${active ? `${activeCls} ring-2 ring-offset-1 ring-slate-400` : "bg-white text-slate-600 border-slate-300 hover:bg-slate-50"}">${escapeHtml(label)}</button>`;
    };

    const renderMonthMatrix = (monthsMeta, title, semStats, accentCls) => `
      <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div class="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 ${accentCls}">
          <div>
            <h3 class="text-sm font-bold text-slate-900">${escapeHtml(title)}</h3>
            <p class="text-[11px] text-slate-600">Efektif: <strong>${semStats.effective} minggu</strong> &bull; PTS/STS: ${semStats.pts} &bull; PAS/SAS: ${semStats.pas} &bull; Libur: ${semStats.libur}</p>
          </div>
          <span class="text-xs font-extrabold px-3 py-1 rounded-full bg-white border border-slate-200 text-slate-900">
            Total JP Efektif: ${semStats.effectiveJp} JP
          </span>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-xs">
            <thead>
              <tr class="bg-slate-50 text-slate-600 border-b border-slate-200">
                <th class="px-3 py-2 text-left font-bold w-32">Bulan</th>
                <th class="px-2 py-2 text-center font-bold w-24">Jml Minggu</th>
                <th class="px-2 py-2 text-center font-bold">Minggu 1</th>
                <th class="px-2 py-2 text-center font-bold">Minggu 2</th>
                <th class="px-2 py-2 text-center font-bold">Minggu 3</th>
                <th class="px-2 py-2 text-center font-bold">Minggu 4</th>
                <th class="px-2 py-2 text-center font-bold">Minggu 5</th>
                <th class="px-3 py-2 text-center font-bold w-20">Efektif</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${monthsMeta.map((m) => {
                const cm = cal.months[String(m.num)];
                const efCount = cm.weeks.filter((w) => w === "efektif").length;
                const weekCells = [0, 1, 2, 3, 4].map((idx) => {
                  if (idx >= cm.weeks.length) {
                    return `<td class="px-1.5 py-2 text-center bg-slate-50 text-slate-300 select-none">—</td>`;
                  }
                  const st = cm.weeks[idx];
                  const meta = WEEK_STATUS_META[st] || WEEK_STATUS_META.efektif;
                  return `
                    <td class="px-1.5 py-2 text-center">
                      <button type="button" data-cal-month="${m.num}" data-cal-week="${idx}" title="${escapeHtml(m.name)} Minggu ${idx + 1}: ${escapeHtml(meta.label)} (klik untuk ubah)" class="w-full min-w-[74px] py-1.5 px-2 rounded-lg border text-[11px] font-bold transition ${meta.btnClass}">
                        ${escapeHtml(meta.short)}
                      </button>
                    </td>`;
                }).join("");

                return `
                  <tr>
                    <td class="px-3 py-2 font-bold text-slate-800 whitespace-nowrap">${escapeHtml(m.name)}</td>
                    <td class="px-2 py-2 text-center whitespace-nowrap">
                      <div class="inline-flex items-center rounded-lg border border-slate-200 overflow-hidden bg-slate-50">
                        <button type="button" data-cal-wc="${m.num}" data-wc-val="4" class="px-2 py-1 text-[11px] font-bold ${cm.weeks.length === 4 ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-200"}">4</button>
                        <button type="button" data-cal-wc="${m.num}" data-wc-val="5" class="px-2 py-1 text-[11px] font-bold ${cm.weeks.length === 5 ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-200"}">5</button>
                      </div>
                    </td>
                    ${weekCells}
                    <td class="px-3 py-2 text-center font-extrabold text-emerald-700">${efCount} mgg</td>
                  </tr>`;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>`;

    root.innerHTML = `
      <!-- KPI RINGKASAN KALENDER -->
      <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div class="bg-white rounded-2xl border border-emerald-200 p-4 shadow-sm">
          <div class="text-[11px] font-bold uppercase text-emerald-700">Semester 1 (Juli–Desember)</div>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="text-2xl font-extrabold text-slate-900">${stats.sem1.effective}</span>
            <span class="text-xs font-semibold text-slate-500">minggu efektif</span>
          </div>
          <div class="text-xs font-bold text-emerald-700 mt-1">= ${stats.sem1.effectiveJp} JP (${jpPerMinggu} JP/mgg)</div>
        </div>
        <div class="bg-white rounded-2xl border border-sky-200 p-4 shadow-sm">
          <div class="text-[11px] font-bold uppercase text-sky-700">Semester 2 (Januari–Juni)</div>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="text-2xl font-extrabold text-slate-900">${stats.sem2.effective}</span>
            <span class="text-xs font-semibold text-slate-500">minggu efektif</span>
          </div>
          <div class="text-xs font-bold text-sky-700 mt-1">= ${stats.sem2.effectiveJp} JP (${jpPerMinggu} JP/mgg)</div>
        </div>
        <div class="bg-white rounded-2xl border border-indigo-200 p-4 shadow-sm">
          <div class="text-[11px] font-bold uppercase text-indigo-700">Total 1 Tahun Ajaran</div>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="text-2xl font-extrabold text-slate-900">${stats.total.effective}</span>
            <span class="text-xs font-semibold text-slate-500">minggu efektif dari ${stats.total.totalWeeks} mgg</span>
          </div>
          <div class="text-xs font-bold text-indigo-700 mt-1">= ${stats.total.effectiveJp} JP Efektif Tahunan</div>
        </div>
      </div>

      <!-- KONTROL TAHUN AJARAN, JP/MINGGU & KUAS STATUS -->
      <section class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div class="flex flex-wrap items-end gap-3">
          <div>
            <label for="currCalYearInput" class="block text-[11px] font-bold text-slate-500 mb-1">Tahun Ajaran</label>
            <input type="text" id="currCalYearInput" value="${escapeHtml(cal.tahun_ajaran)}" placeholder="2026/2027" class="w-36 rounded-xl border border-slate-300 px-3 py-1.5 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <div>
            <label for="currCalJpInput" class="block text-[11px] font-bold text-slate-500 mb-1">JP/Minggu (${escapeHtml(subj.mata_pelajaran)})</label>
            <input type="number" id="currCalJpInput" min="1" max="40" value="${escapeHtml(jpPerMinggu)}" class="w-24 rounded-xl border border-slate-300 px-3 py-1.5 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <button type="button" id="currResetCalBtn" class="px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition">
            Reset Pola Standar
          </button>
        </div>

        <div class="space-y-1">
          <div class="text-[11px] font-bold text-slate-500">Mode Klik Sel Minggu:</div>
          <div class="flex flex-wrap gap-1.5">
            ${brushBtn("cycle", "Siklus Otomatis", "bg-slate-800 text-white border-slate-900")}
            ${brushBtn("efektif", "EF · Efektif", WEEK_STATUS_META.efektif.btnClass)}
            ${brushBtn("pts", "PTS/STS", WEEK_STATUS_META.pts.btnClass)}
            ${brushBtn("pas", "PAS/SAS", WEEK_STATUS_META.pas.btnClass)}
            ${brushBtn("libur", "LBR · Libur/MPLS", WEEK_STATUS_META.libur.btnClass)}
          </div>
        </div>
      </section>

      ${renderMonthMatrix(SEM1_MONTHS, `Semester 1 — Ganjil (Juli–Desember ${parseStartYear(cal.tahun_ajaran)})`, stats.sem1, "bg-emerald-50/70")}
      ${renderMonthMatrix(SEM2_MONTHS, `Semester 2 — Genap (Januari–Juni ${parseStartYear(cal.tahun_ajaran) + 1})`, stats.sem2, "bg-sky-50/70")}
    `;

    root.querySelector("#currCalYearInput")?.addEventListener("change", (e) => {
      cal.tahun_ajaran = e.target.value.trim() || DEFAULT_TAHUN_AJARAN;
      subj.tahun_ajaran = cal.tahun_ajaran;
      saveStoreNow();
      renderCalendarTab(root);
      showToast("Tahun ajaran diperbarui.", "success");
    });

    root.querySelector("#currCalJpInput")?.addEventListener("change", (e) => {
      const val = Math.min(Math.max(parseInt(e.target.value, 10) || 4, 1), 40);
      subj.alokasi_jp_per_minggu = val;
      subj.updated_at = new Date().toISOString();
      saveStoreNow();
      renderShell();
    });

    root.querySelector("#currResetCalBtn")?.addEventListener("click", () => {
      if (!confirm("Kembalikan pola seluruh 12 bulan kalender ke bawaan standar (4/5 minggu otomatis)?")) return;
      store.calendars[classId] = createDefaultCalendar(cal.tahun_ajaran);
      saveStoreNow();
      renderCalendarTab(root);
      showToast("Kalender akademik dikembalikan ke pola standar.", "success");
    });

    root.querySelectorAll("[data-cal-brush]").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.calendarBrush = btn.dataset.calBrush;
        renderCalendarTab(root);
      });
    });

    root.querySelectorAll("[data-cal-wc]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mNum = String(btn.dataset.calWc);
        const targetLen = parseInt(btn.dataset.wcVal, 10);
        const cm = cal.months[mNum];
        if (!cm || cm.weeks.length === targetLen) return;
        if (targetLen === 5) cm.weeks.push("efektif");
        else cm.weeks = cm.weeks.slice(0, 4);
        cm.weekCount = cm.weeks.length;
        saveStoreNow();
        renderCalendarTab(root);
      });
    });

    root.querySelectorAll("[data-cal-month]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mNum = String(btn.dataset.calMonth);
        const wIdx = parseInt(btn.dataset.calWeek, 10);
        const cm = cal.months[mNum];
        if (!cm || !cm.weeks[wIdx]) return;

        if (uiState.calendarBrush === "cycle") {
          const curIdx = WEEK_STATUS_ORDER.indexOf(cm.weeks[wIdx]);
          cm.weeks[wIdx] = WEEK_STATUS_ORDER[(curIdx + 1) % WEEK_STATUS_ORDER.length];
        } else {
          cm.weeks[wIdx] = uiState.calendarBrush;
        }
        saveStoreNow();
        renderCalendarTab(root);
      });
    });
  }

  // =========================================================================
  // 10. SUB-TAB 2: GENERATOR CP, TP & ATP (AI + TABEL DINAMIS)
  // =========================================================================
  function renderGeneratorTab(root) {
    const classId = getActiveClassId();
    const cal = getCurrentCalendar(classId);
    const subj = getCurrentSubject(classId);
    const calStats = getCalendarStats(cal, subj.alokasi_jp_per_minggu);
    const tpTotals = getProtaTotals(subj);
    const tpList = subj.daftar_tp_atp || [];

    const notesHtml = Array.isArray(subj.review_notes) && subj.review_notes.length > 0
      ? `
        <div class="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-1.5">
          <div class="text-xs font-bold text-amber-900">Catatan Verifikasi Guru</div>
          <ul class="list-disc pl-5 text-xs text-amber-800 space-y-1 leading-relaxed">
            ${subj.review_notes.map((n) => `<li>${escapeHtml(n)}</li>`).join("")}
          </ul>
        </div>`
      : "";

    const rowsHtml = tpList.length > 0
      ? tpList.map((tp, idx) => `
          <tr class="align-top hover:bg-slate-50/70">
            <td class="px-2 py-2.5 text-center text-[11px] font-bold text-slate-400">${idx + 1}</td>
            <td class="px-2 py-2">
              <input type="text" data-tp-idx="${idx}" data-tp-field="kode_tp" value="${escapeHtml(tp.kode_tp)}" class="w-20 rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold text-indigo-800 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            </td>
            <td class="px-2 py-2">
              <input type="text" data-tp-idx="${idx}" data-tp-field="elemen" value="${escapeHtml(tp.elemen)}" class="w-28 rounded-lg border border-slate-300 px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            </td>
            <td class="px-2 py-2">
              <select data-tp-idx="${idx}" data-tp-field="semester" class="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-bold ${Number(tp.semester) === 1 ? "text-emerald-700" : "text-sky-700"}">
                <option value="1" ${Number(tp.semester) === 1 ? "selected" : ""}>Sem 1</option>
                <option value="2" ${Number(tp.semester) === 2 ? "selected" : ""}>Sem 2</option>
              </select>
            </td>
            <td class="px-2 py-2">
              <textarea data-tp-idx="${idx}" data-tp-field="tujuan_pembelajaran" rows="3" class="w-64 min-w-[210px] rounded-lg border border-slate-300 px-2 py-1 text-xs leading-snug focus:outline-none focus:ring-2 focus:ring-indigo-500">${escapeHtml(tp.tujuan_pembelajaran)}</textarea>
            </td>
            <td class="px-2 py-2">
              <input type="text" data-tp-idx="${idx}" data-tp-field="materi_pokok" value="${escapeHtml(tp.materi_pokok)}" class="w-40 rounded-lg border border-slate-300 px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            </td>
            <td class="px-2 py-2">
              <input type="number" min="1" data-tp-idx="${idx}" data-tp-field="alokasi_jp" value="${escapeHtml(tp.alokasi_jp)}" class="w-16 rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold text-center focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            </td>
            <td class="px-2 py-2">
              <input type="number" min="0.5" step="0.5" data-tp-idx="${idx}" data-tp-field="alokasi_minggu" value="${escapeHtml(tp.alokasi_minggu)}" class="w-16 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center focus:outline-none focus:ring-2 focus:ring-indigo-500" />
            </td>
            <td class="px-2 py-2 whitespace-nowrap">
              <div class="flex flex-col gap-1.5 items-end">
                <button type="button" data-tp-action="to-modul" data-tp-id="${escapeHtml(tp.id)}" class="px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold hover:bg-indigo-700 shadow-sm transition">
                  Buat Modul Ajar &rarr;
                </button>
                <div class="flex items-center gap-1">
                  <button type="button" data-tp-action="up" data-idx="${idx}" title="Geser naik" ${idx === 0 ? "disabled" : ""} class="px-1.5 py-0.5 rounded border border-slate-300 text-[11px] hover:bg-slate-100 disabled:opacity-40">&uarr;</button>
                  <button type="button" data-tp-action="down" data-idx="${idx}" title="Geser turun" ${idx === tpList.length - 1 ? "disabled" : ""} class="px-1.5 py-0.5 rounded border border-slate-300 text-[11px] hover:bg-slate-100 disabled:opacity-40">&darr;</button>
                  <button type="button" data-tp-action="del" data-idx="${idx}" title="Hapus baris" class="px-1.5 py-0.5 rounded border border-rose-200 text-rose-700 text-[11px] hover:bg-rose-50">Hapus</button>
                </div>
              </div>
            </td>
          </tr>`).join("")
      : `<tr><td colspan="9" class="px-4 py-8 text-center text-xs text-slate-400">Belum ada baris TP &amp; ATP. Isi parameter di atas lalu klik <strong>Generate CP, TP &amp; ATP dengan AI</strong> atau tambahkan baris manual.</td></tr>`;

    root.innerHTML = `
      <!-- FORM GENERATOR AI -->
      <section class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div>
            <h2 class="text-base font-bold text-slate-900">Generator CP, TP &amp; ATP Otomatis</h2>
            <p class="text-xs text-slate-500">Target dari Kalender Akademik: Sem 1 = <strong>${calStats.sem1.effective} mgg (${calStats.sem1.effectiveJp} JP)</strong> &bull; Sem 2 = <strong>${calStats.sem2.effective} mgg (${calStats.sem2.effectiveJp} JP)</strong></p>
          </div>
          <select id="currGenModel" class="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500">
            <option value="gemini-3.8-flash" ${subj.ai_model === "gemini-3.8-flash" ? "selected" : ""}>gemini-3.8-flash (Default)</option>
            <option value="gemini-3.5-flash-lite" ${subj.ai_model === "gemini-3.5-flash-lite" ? "selected" : ""}>gemini-3.5-flash-lite (Cepat)</option>
            <option value="gemini-4-hydrogen" ${subj.ai_model === "gemini-4-hydrogen" ? "selected" : ""}>gemini-4-hydrogen (Mendalam)</option>
          </select>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label for="currGenJenjang" class="block text-xs font-bold text-slate-700 mb-1">Jenjang</label>
            <select id="currGenJenjang" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500">
              ${JENJANG_OPTIONS.map((j) => `<option value="${escapeHtml(j)}" ${subj.jenjang === j ? "selected" : ""}>${escapeHtml(j)}</option>`).join("")}
            </select>
          </div>
          <div>
            <label for="currGenFase" class="block text-xs font-bold text-slate-700 mb-1">Fase / Kelas</label>
            <input type="text" id="currGenFase" value="${escapeHtml(subj.fase_kelas)}" placeholder="Contoh: Fase C / Kelas V" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <div>
            <label for="currGenMapel" class="block text-xs font-bold text-slate-700 mb-1">Mata Pelajaran</label>
            <input type="text" id="currGenMapel" value="${escapeHtml(subj.mata_pelajaran)}" placeholder="Contoh: IPAS" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <div>
            <label for="currGenTahun" class="block text-xs font-bold text-slate-700 mb-1">Tahun Ajaran</label>
            <input type="text" id="currGenTahun" value="${escapeHtml(subj.tahun_ajaran || cal.tahun_ajaran)}" placeholder="2026/2027" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <div>
            <label for="currGenJp" class="block text-xs font-bold text-slate-700 mb-1">JP per Minggu</label>
            <input type="number" id="currGenJp" min="1" max="40" value="${escapeHtml(subj.alokasi_jp_per_minggu)}" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
        </div>

        <div>
          <label for="currGenCp" class="block text-xs font-bold text-slate-700 mb-1">Teks Capaian Pembelajaran / CP (Opsional — jika kosong AI merumuskan per elemen tanpa mengarang nomor regulasi)</label>
          <textarea id="currGenCp" rows="4" placeholder="Tempel teks CP resmi di sini, atau biarkan kosong untuk dirumuskan AI sesuai elemen mata pelajaran..." class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500">${escapeHtml(subj.capaian_pembelajaran)}</textarea>
        </div>

        <div id="currGenError" class="hidden rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800"></div>

        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div id="currGenSummary" class="text-xs text-slate-500">
            Total TP saat ini: <strong>${tpList.length} baris</strong> &bull; Total JP: <strong>${tpTotals.total} JP</strong> (Sem 1: ${tpTotals.sem1} JP | Sem 2: ${tpTotals.sem2} JP)
          </div>
          <button type="button" id="currBtnGenerate" ${uiState.isGenerating ? "disabled" : ""} class="px-5 py-2.5 rounded-xl bg-violet-600 text-white text-xs sm:text-sm font-bold hover:bg-violet-700 shadow-sm transition inline-flex items-center gap-2 disabled:opacity-60">
            <span id="currGenSpinner" class="${uiState.isGenerating ? "" : "hidden"} w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
            <span id="currGenBtnLabel">${uiState.isGenerating ? "Menyusun CP, TP & ATP..." : "✨ Generate CP, TP & ATP dengan AI"}</span>
          </button>
        </div>
      </section>

      ${notesHtml}

      <!-- TABEL DINAMIS TP & ATP -->
      <section class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div class="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-sm sm:text-base font-bold text-slate-900">Tabel Alur Tujuan Pembelajaran (TP &amp; ATP)</h3>
            <p class="text-[11px] text-slate-500">Semua kolom dapat diedit langsung. Klik <strong>Buat Modul Ajar &rarr;</strong> pada baris TP untuk mengisi Wizard Modul Ajar otomatis.</p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" id="currAddTpBtn" class="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition">+ Tambah Baris TP</button>
            ${tpList.length > 0 ? `<button type="button" id="currRenumberTpBtn" class="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition">Rapikan Kode TP</button>` : ""}
          </div>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-left text-xs">
            <thead class="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th class="px-2 py-2.5 text-center w-10">No</th>
                <th class="px-2 py-2.5 w-24">Kode</th>
                <th class="px-2 py-2.5 w-32">Elemen</th>
                <th class="px-2 py-2.5 w-24">Sem</th>
                <th class="px-2 py-2.5">Tujuan Pembelajaran (Kompetensi + Materi)</th>
                <th class="px-2 py-2.5 w-44">Materi Pokok</th>
                <th class="px-2 py-2.5 text-center w-16">JP</th>
                <th class="px-2 py-2.5 text-center w-16">Mgg</th>
                <th class="px-2 py-2.5 text-right w-40">Aksi &amp; Integrasi</th>
              </tr>
            </thead>
            <tbody id="currTpTbody" class="divide-y divide-slate-100">${rowsHtml}</tbody>
          </table>
        </div>
      </section>
    `;

    // Sinkronisasi input form generator ke store
    const bindInput = (id, key, isNum = false) => {
      const el = root.querySelector(`#${id}`);
      if (!el) return;
      const evt = el.tagName === "SELECT" ? "change" : "input";
      el.addEventListener(evt, () => {
        if (isNum) {
          const n = Math.min(Math.max(parseInt(el.value, 10) || 1, 1), 40);
          subj[key] = n;
        } else {
          subj[key] = el.value;
        }
        subj.updated_at = new Date().toISOString();
        saveStoreDebounced();
      });
    };

    bindInput("currGenJenjang", "jenjang");
    bindInput("currGenFase", "fase_kelas");
    bindInput("currGenMapel", "mata_pelajaran");
    bindInput("currGenTahun", "tahun_ajaran");
    bindInput("currGenJp", "alokasi_jp_per_minggu", true);
    bindInput("currGenCp", "capaian_pembelajaran");
    bindInput("currGenModel", "ai_model");

    root.querySelector("#currGenMapel")?.addEventListener("change", () => {
      const sel = document.getElementById("currSubjectSelect");
      if (sel) {
        const opt = [...sel.options].find((o) => o.value === subj.id);
        if (opt) opt.textContent = `${subj.mata_pelajaran} (${subj.alokasi_jp_per_minggu} JP/mgg)`;
      }
    });

    root.querySelector("#currBtnGenerate")?.addEventListener("click", () => generateCurriculumWithAI(root));

    root.querySelector("#currAddTpBtn")?.addEventListener("click", () => {
      const nextNum = tpList.filter((t) => Number(t.semester) === 1).length + 1;
      subj.daftar_tp_atp.push({
        id: genId("tp"),
        kode_tp: `TP 1.${nextNum}`,
        elemen: "",
        semester: 1,
        tujuan_pembelajaran: "",
        materi_pokok: "",
        alokasi_jp: Math.max(1, Number(subj.alokasi_jp_per_minggu) || 4),
        alokasi_minggu: 1,
        promes: {}
      });
      subj.updated_at = new Date().toISOString();
      saveStoreNow();
      renderGeneratorTab(root);
    });

    root.querySelector("#currRenumberTpBtn")?.addEventListener("click", () => {
      let c1 = 0;
      let c2 = 0;
      subj.daftar_tp_atp.forEach((tp) => {
        if (Number(tp.semester) === 2) {
          c2 += 1;
          tp.kode_tp = `TP 2.${c2}`;
        } else {
          c1 += 1;
          tp.kode_tp = `TP 1.${c1}`;
        }
      });
      saveStoreNow();
      renderGeneratorTab(root);
      showToast("Kode TP dirapikan berurutan per semester.", "success");
    });

    const tbody = root.querySelector("#currTpTbody");
    if (tbody) {
      tbody.addEventListener("input", (e) => {
        const el = e.target;
        const idx = el.dataset.tpIdx !== undefined ? parseInt(el.dataset.tpIdx, 10) : -1;
        const field = el.dataset.tpField;
        if (idx < 0 || !field || !subj.daftar_tp_atp[idx]) return;
        const row = subj.daftar_tp_atp[idx];
        if (field === "alokasi_jp") row.alokasi_jp = Math.max(0, parseInt(el.value, 10) || 0);
        else if (field === "alokasi_minggu") row.alokasi_minggu = Math.max(0, parseFloat(el.value) || 0);
        else if (field === "semester") row.semester = Number(el.value) === 2 ? 2 : 1;
        else row[field] = el.value;
        subj.updated_at = new Date().toISOString();
        saveStoreDebounced();
        const t = getProtaTotals(subj);
        const sumEl = root.querySelector("#currGenSummary");
        if (sumEl) {
          sumEl.innerHTML = `Total TP saat ini: <strong>${subj.daftar_tp_atp.length} baris</strong> &bull; Total JP: <strong>${t.total} JP</strong> (Sem 1: ${t.sem1} JP | Sem 2: ${t.sem2} JP)`;
        }
      });

      tbody.addEventListener("change", (e) => {
        const el = e.target;
        if (el.dataset.tpField === "semester") {
          const idx = parseInt(el.dataset.tpIdx, 10);
          if (subj.daftar_tp_atp[idx]) {
            subj.daftar_tp_atp[idx].semester = Number(el.value) === 2 ? 2 : 1;
            saveStoreNow();
            renderGeneratorTab(root);
          }
        }
      });

      tbody.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-tp-action]");
        if (!btn) return;
        const action = btn.dataset.tpAction;
        if (action === "to-modul") {
          openModuleWizardFromTp(btn.dataset.tpId);
          return;
        }
        const idx = parseInt(btn.dataset.idx, 10);
        if (Number.isNaN(idx)) return;
        if (action === "up" && idx > 0) {
          const tmp = subj.daftar_tp_atp[idx - 1];
          subj.daftar_tp_atp[idx - 1] = subj.daftar_tp_atp[idx];
          subj.daftar_tp_atp[idx] = tmp;
        } else if (action === "down" && idx < subj.daftar_tp_atp.length - 1) {
          const tmp = subj.daftar_tp_atp[idx + 1];
          subj.daftar_tp_atp[idx + 1] = subj.daftar_tp_atp[idx];
          subj.daftar_tp_atp[idx] = tmp;
        } else if (action === "del") {
          if (!confirm(`Hapus baris "${subj.daftar_tp_atp[idx].kode_tp}"?`)) return;
          subj.daftar_tp_atp.splice(idx, 1);
        }
        subj.updated_at = new Date().toISOString();
        saveStoreNow();
        renderGeneratorTab(root);
      });
    }
  }

  async function generateCurriculumWithAI(root) {
    const classId = getActiveClassId();
    const cal = getCurrentCalendar(classId);
    const subj = getCurrentSubject(classId);
    const errBox = root.querySelector("#currGenError");
    const hideErr = () => errBox?.classList.add("hidden");
    const showErr = (m) => {
      if (!errBox) return;
      errBox.textContent = m;
      errBox.classList.remove("hidden");
    };

    hideErr();
    const jenjang = subj.jenjang.trim();
    const faseKelas = subj.fase_kelas.trim();
    const mapel = subj.mata_pelajaran.trim();
    const tahunAjaran = (subj.tahun_ajaran || cal.tahun_ajaran || DEFAULT_TAHUN_AJARAN).trim();
    const jpPerMinggu = Math.max(1, parseInt(subj.alokasi_jp_per_minggu, 10) || 4);

    if (!jenjang || !faseKelas || !mapel) {
      showErr("Jenjang, Fase/Kelas, dan Mata Pelajaran wajib diisi.");
      return;
    }

    if (subj.daftar_tp_atp.length > 0) {
      if (!confirm("Generate ulang dengan AI akan mengganti tabel TP/ATP saat ini (termasuk centang Promes mapel ini). Lanjutkan?")) {
        return;
      }
    }

    const calStats = getCalendarStats(cal, jpPerMinggu);
    uiState.isGenerating = true;
    const btn = root.querySelector("#currBtnGenerate");
    const spinner = root.querySelector("#currGenSpinner");
    const label = root.querySelector("#currGenBtnLabel");
    if (btn) btn.disabled = true;
    spinner?.classList.remove("hidden");
    if (label) label.textContent = `Menyusun CP, TP & ATP (${subj.ai_model || DEFAULT_AI_MODEL})...`;

    try {
      const res = await fetch("/api/generate-curriculum", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jenjang,
          fase_kelas: faseKelas,
          mata_pelajaran: mapel,
          tahun_ajaran: tahunAjaran,
          alokasi_jp_per_minggu: jpPerMinggu,
          teks_cp: subj.capaian_pembelajaran.trim(),
          minggu_efektif_sem1: calStats.sem1.effective,
          minggu_efektif_sem2: calStats.sem2.effective,
          ai_model: subj.ai_model || DEFAULT_AI_MODEL
        })
      });

      const rawText = await res.text();
      let json = null;
      try { json = JSON.parse(rawText); } catch { json = null; }

      if (!res.ok || !json || !json.success) {
        throw new Error(
          json?.error ||
          (res.status === 404
            ? "Endpoint /api/generate-curriculum tidak ditemukan (404). Pastikan file berada di api/generate-curriculum.js."
            : res.status === 504
            ? "Waktu proses habis (504). Coba model gemini-3.5-flash-lite atau ulangi."
            : `Gagal menyusun CP/TP/ATP (HTTP ${res.status}).`)
        );
      }

      subj.capaian_pembelajaran = String(json.data?.capaian_pembelajaran || "");
      subj.review_notes = Array.isArray(json.data?.review_notes) ? json.data.review_notes : [];
      subj.daftar_tp_atp = (Array.isArray(json.data?.daftar_tp_atp) ? json.data.daftar_tp_atp : []).map((row) => ({
        id: genId("tp"),
        kode_tp: String(row.kode_tp || "").trim(),
        elemen: String(row.elemen || "").trim(),
        semester: Number(row.semester) === 2 ? 2 : 1,
        tujuan_pembelajaran: String(row.tujuan_pembelajaran || "").trim(),
        materi_pokok: String(row.materi_pokok || "").trim(),
        alokasi_jp: Math.max(1, Math.round(Number(row.alokasi_jp) || jpPerMinggu)),
        alokasi_minggu: Math.max(0.5, Number(row.alokasi_minggu) || 1),
        promes: {}
      }));
      subj.updated_at = new Date().toISOString();
      saveStoreNow();
      showToast(`Berhasil menyusun ${subj.daftar_tp_atp.length} TP/ATP!`, "success");
    } catch (err) {
      console.error("curriculum.js error generate:", err);
      showErr(err?.message || "Gagal menghubungi server AI.");
      uiState.isGenerating = false;
      if (btn) btn.disabled = false;
      spinner?.classList.add("hidden");
      if (label) label.textContent = "✨ Generate CP, TP & ATP dengan AI";
      return;
    }

    uiState.isGenerating = false;
    renderShell();
  }

  // =========================================================================
  // 11. SUB-TAB 3: PROGRAM TAHUNAN (PROTA) + EKSPOR DOCX & EXCEL
  // =========================================================================
  function renderProtaTab(root) {
    const classId = getActiveClassId();
    const cal = getCurrentCalendar(classId);
    const subj = getCurrentSubject(classId);
    const calStats = getCalendarStats(cal, subj.alokasi_jp_per_minggu);
    const tpTotals = getProtaTotals(subj);

    const sem1List = subj.daftar_tp_atp.filter((t) => Number(t.semester) === 1);
    const sem2List = subj.daftar_tp_atp.filter((t) => Number(t.semester) === 2);

    const warnCard = (label, used, avail) => {
      const over = used > avail;
      const diff = used - avail;
      return `
        <div class="rounded-2xl border p-4 shadow-sm ${over ? "bg-rose-50 border-rose-300" : "bg-white border-slate-200"}">
          <div class="text-[11px] font-bold uppercase ${over ? "text-rose-700" : "text-slate-500"}">${escapeHtml(label)}</div>
          <div class="mt-1 flex items-baseline gap-2">
            <span class="text-xl font-extrabold ${over ? "text-rose-800" : "text-slate-900"}">${used} JP</span>
            <span class="text-xs font-medium ${over ? "text-rose-700" : "text-slate-500"}">/ ${avail} JP efektif</span>
          </div>
          <div class="text-[11px] font-bold mt-1 ${over ? "text-rose-700" : "text-emerald-700"}">
            ${over ? `⚠ Kelebihan ${diff} JP — kurangi alokasi TP atau tambah minggu efektif` : `✓ Sisa cadangan ${avail - used} JP`}
          </div>
        </div>`;
    };

    const renderSemTable = (title, items, subtotal, availJp, hdrCls) => `
      <section class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div class="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 ${hdrCls}">
          <h3 class="text-sm font-bold text-slate-900">${escapeHtml(title)}</h3>
          <span class="text-xs font-bold px-2.5 py-0.5 rounded-full border ${subtotal > availJp ? "bg-rose-100 text-rose-800 border-rose-300" : "bg-white text-slate-800 border-slate-200"}">
            ${subtotal} / ${availJp} JP
          </span>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-xs">
            <thead class="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th class="px-3 py-2 text-center w-12">No</th>
                <th class="px-3 py-2 text-left w-24">Kode TP</th>
                <th class="px-3 py-2 text-left w-36">Elemen</th>
                <th class="px-3 py-2 text-left">Tujuan Pembelajaran &amp; Materi Pokok</th>
                <th class="px-3 py-2 text-center w-24">Alokasi JP</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${items.length > 0
                ? items.map((tp, idx) => `
                    <tr>
                      <td class="px-3 py-2 text-center text-slate-500">${idx + 1}</td>
                      <td class="px-3 py-2 font-bold text-indigo-800">${escapeHtml(tp.kode_tp)}</td>
                      <td class="px-3 py-2 text-slate-700">${escapeHtml(tp.elemen || "-")}</td>
                      <td class="px-3 py-2 text-slate-800 leading-relaxed">
                        <div class="font-semibold">${escapeHtml(tp.materi_pokok)}</div>
                        <div class="text-slate-600 mt-0.5">${escapeHtml(tp.tujuan_pembelajaran)}</div>
                      </td>
                      <td class="px-3 py-2 text-center font-bold text-slate-900">${escapeHtml(tp.alokasi_jp)} JP</td>
                    </tr>`).join("")
                : `<tr><td colspan="5" class="px-4 py-6 text-center text-slate-400">Belum ada TP untuk semester ini.</td></tr>`}
            </tbody>
            <tfoot class="bg-slate-50 border-t border-slate-200 font-bold">
              <tr>
                <td colspan="4" class="px-3 py-2 text-right text-slate-700">Jumlah Alokasi JP ${escapeHtml(title)}</td>
                <td class="px-3 py-2 text-center ${subtotal > availJp ? "text-rose-700" : "text-slate-900"}">${subtotal} JP</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>`;

    root.innerHTML = `
      <section class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 class="text-base font-bold text-slate-900">Program Tahunan (Prota) — ${escapeHtml(subj.mata_pelajaran)}</h2>
          <p class="text-xs text-slate-500">${escapeHtml(subj.fase_kelas)} &bull; Tahun Ajaran ${escapeHtml(cal.tahun_ajaran)} &bull; Tersusun otomatis dari daftar TP/ATP.</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" id="currExportProtaDocx" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs sm:text-sm font-bold hover:bg-indigo-700 shadow-sm transition">
            Unduh Prota (.docx)
          </button>
          <button type="button" id="currExportProtaXlsx" class="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-bold hover:bg-emerald-700 shadow-sm transition">
            Unduh Prota (Excel .xlsx)
          </button>
        </div>
      </section>

      <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
        ${warnCard("Semester 1 (Ganjil)", tpTotals.sem1, calStats.sem1.effectiveJp)}
        ${warnCard("Semester 2 (Genap)", tpTotals.sem2, calStats.sem2.effectiveJp)}
        ${warnCard("Total 1 Tahun Ajaran", tpTotals.total, calStats.total.effectiveJp)}
      </div>

      ${renderSemTable("Semester 1 (Ganjil)", sem1List, tpTotals.sem1, calStats.sem1.effectiveJp, "bg-emerald-50/70")}
      ${renderSemTable("Semester 2 (Genap)", sem2List, tpTotals.sem2, calStats.sem2.effectiveJp, "bg-sky-50/70")}
    `;

    root.querySelector("#currExportProtaDocx")?.addEventListener("click", exportProtaToDocx);
    root.querySelector("#currExportProtaXlsx")?.addEventListener("click", exportProtaToExcel);
  }

  async function exportProtaToDocx() {
    if (!window.docx) {
      showToast("Library docx.js belum termuat. Periksa koneksi internet.", "error");
      return;
    }
    const classId = getActiveClassId();
    const cal = getCurrentCalendar(classId);
    const subj = getCurrentSubject(classId);
    const profile = getActiveProfile(classId);
    const calStats = getCalendarStats(cal, subj.alokasi_jp_per_minggu);
    const tpTotals = getProtaTotals(subj);
    const sem1List = subj.daftar_tp_atp.filter((t) => Number(t.semester) === 1);
    const sem2List = subj.daftar_tp_atp.filter((t) => Number(t.semester) === 2);

    const {
      Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
      WidthType, AlignmentType, BorderStyle, ShadingType, VerticalAlign
    } = window.docx;

    const FONT = "Calibri";
    const W = 10106; // A4 portrait (11906) - 2 x margin 900
    const THIN = {
      top: { style: BorderStyle.SINGLE, size: 4, color: "94A3B8" },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: "94A3B8" },
      left: { style: BorderStyle.SINGLE, size: 4, color: "94A3B8" },
      right: { style: BorderStyle.SINGLE, size: 4, color: "94A3B8" }
    };
    const NONE = {
      top: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
      bottom: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
      left: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" },
      right: { style: BorderStyle.NONE, size: 0, color: "FFFFFF" }
    };

    const mkCell = (text, width, opts = {}) => new TableCell({
      width: { size: width, type: WidthType.DXA },
      borders: opts.borders || THIN,
      shading: opts.fill ? { type: ShadingType.CLEAR, fill: opts.fill, color: "auto" } : undefined,
      verticalAlign: VerticalAlign.TOP,
      columnSpan: opts.colSpan,
      margins: { top: 70, bottom: 70, left: 90, right: 90 },
      children: String(text ?? "").split(/\r?\n/).map((line) => new Paragraph({
        alignment: opts.alignment || AlignmentType.LEFT,
        spacing: { before: 15, after: 15 },
        children: [new TextRun({
          text: line || " ",
          font: FONT,
          size: opts.size || 19,
          bold: Boolean(opts.bold),
          underline: opts.underline ? {} : undefined,
          color: opts.color || "0F172A"
        })]
      }))
    });

    const cols = [520, 1000, 1500, 3986, 2100, 1000];
    const buildSemTable = (items, subtotal, semLabel) => new Table({
      width: { size: W, type: WidthType.DXA },
      columnWidths: cols,
      rows: [
        new TableRow({
          tableHeader: true,
          children: [
            mkCell("No", cols[0], { bold: true, fill: "E2E8F0", alignment: AlignmentType.CENTER }),
            mkCell("Kode TP", cols[1], { bold: true, fill: "E2E8F0" }),
            mkCell("Elemen", cols[2], { bold: true, fill: "E2E8F0" }),
            mkCell("Tujuan Pembelajaran", cols[3], { bold: true, fill: "E2E8F0" }),
            mkCell("Materi Pokok", cols[4], { bold: true, fill: "E2E8F0" }),
            mkCell("JP", cols[5], { bold: true, fill: "E2E8F0", alignment: AlignmentType.CENTER })
          ]
        }),
        ...(items.length > 0
          ? items.map((tp, i) => new TableRow({
              children: [
                mkCell(String(i + 1), cols[0], { alignment: AlignmentType.CENTER }),
                mkCell(tp.kode_tp, cols[1], { bold: true }),
                mkCell(tp.elemen || "-", cols[2]),
                mkCell(tp.tujuan_pembelajaran, cols[3]),
                mkCell(tp.materi_pokok, cols[4]),
                mkCell(`${tp.alokasi_jp} JP`, cols[5], { alignment: AlignmentType.CENTER, bold: true })
              ]
            }))
          : [new TableRow({ children: [mkCell("Belum ada data TP", W, { colSpan: 6, alignment: AlignmentType.CENTER })] })]),
        new TableRow({
          children: [
            mkCell(`Total ${semLabel}`, W - cols[5], { colSpan: 5, bold: true, fill: "F1F5F9", alignment: AlignmentType.RIGHT }),
            mkCell(`${subtotal} JP`, cols[5], { bold: true, fill: "F1F5F9", alignment: AlignmentType.CENTER })
          ]
        })
      ]
    });

    const kota = profile.kota || "Jakarta";
    const doc = new Document({
      creator: profile.nama_penyusun || "Guru",
      title: `Program Tahunan - ${subj.mata_pelajaran}`,
      sections: [{
        properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 900, right: 900, bottom: 900, left: 900 } } },
        children: [
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 30 }, children: [new TextRun({ text: "PROGRAM TAHUNAN (PROTA)", font: FONT, size: 28, bold: true, color: "0F172A" })] }),
          new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 140 }, children: [new TextRun({ text: `Tahun Ajaran ${cal.tahun_ajaran}`, font: FONT, size: 20, bold: true, color: "334155" })] }),
          new Table({
            width: { size: W, type: WidthType.DXA },
            columnWidths: [2700, W - 2700],
            rows: [
              new TableRow({ children: [mkCell("Satuan Pendidikan", 2700, { bold: true, fill: "F1F5F9" }), mkCell(profile.satuan_pendidikan || "-", W - 2700)] }),
              new TableRow({ children: [mkCell("Mata Pelajaran", 2700, { bold: true, fill: "F1F5F9" }), mkCell(subj.mata_pelajaran, W - 2700)] }),
              new TableRow({ children: [mkCell("Jenjang / Fase / Kelas", 2700, { bold: true, fill: "F1F5F9" }), mkCell(`${subj.jenjang} / ${subj.fase_kelas}`, W - 2700)] }),
              new TableRow({ children: [mkCell("Alokasi per Minggu", 2700, { bold: true, fill: "F1F5F9" }), mkCell(`${subj.alokasi_jp_per_minggu} JP / minggu`, W - 2700)] }),
              new TableRow({ children: [mkCell("Total JP Efektif (Kalender)", 2700, { bold: true, fill: "F1F5F9" }), mkCell(`Sem 1: ${calStats.sem1.effectiveJp} JP (${calStats.sem1.effective} mgg) | Sem 2: ${calStats.sem2.effectiveJp} JP (${calStats.sem2.effective} mgg) | Total: ${calStats.total.effectiveJp} JP`, W - 2700)] })
            ]
          }),
          new Paragraph({ spacing: { before: 180, after: 60 }, children: [new TextRun({ text: "A. SEMESTER 1 (GANJIL)", font: FONT, size: 21, bold: true, color: "065F46" })] }),
          buildSemTable(sem1List, tpTotals.sem1, "Semester 1"),
          new Paragraph({ spacing: { before: 180, after: 60 }, children: [new TextRun({ text: "B. SEMESTER 2 (GENAP)", font: FONT, size: 21, bold: true, color: "0369A1" })] }),
          buildSemTable(sem2List, tpTotals.sem2, "Semester 2"),
          new Paragraph({ spacing: { before: 160, after: 20 }, children: [new TextRun({ text: `Total Alokasi Tahunan: ${tpTotals.total} JP dari ${calStats.total.effectiveJp} JP Efektif Kalender.`, font: FONT, size: 20, bold: true })] }),
          new Paragraph({ spacing: { before: 260, after: 0 } }),
          new Table({
            width: { size: W, type: WidthType.DXA },
            columnWidths: [W / 2, W / 2],
            rows: [
              new TableRow({
                children: [
                  mkCell("Mengetahui,\nKepala Sekolah\n\n\n", W / 2, { borders: NONE, alignment: AlignmentType.CENTER }),
                  mkCell(`${kota}, ${getTodayIndonesian()}\nGuru / Wali Kelas\n\n\n`, W / 2, { borders: NONE, alignment: AlignmentType.CENTER })
                ]
              }),
              new TableRow({
                children: [
                  mkCell(`${profile.nama_kepsek || "Kepala Sekolah"}\nNIP. ${profile.nip_kepsek || "-"}`, W / 2, { borders: NONE, alignment: AlignmentType.CENTER, bold: true }),
                  mkCell(`${profile.nama_penyusun || "Guru / Wali Kelas"}\nNIP. ${profile.nip_penyusun || "-"}`, W / 2, { borders: NONE, alignment: AlignmentType.CENTER, bold: true })
                ]
              })
            ]
          })
        ]
      }]
    });

    const blob = await Packer.toBlob(doc);
    downloadBlob(blob, `Prota_${sanitizeFilename(subj.mata_pelajaran)}_${sanitizeFilename(cal.tahun_ajaran)}.docx`);
    showToast("Berhasil mengunduh Prota (.docx).", "success");
  }

  async function exportProtaToExcel() {
    if (!window.ExcelJS) {
      showToast("Library ExcelJS belum termuat. Periksa koneksi internet.", "error");
      return;
    }
    const classId = getActiveClassId();
    const cal = getCurrentCalendar(classId);
    const subj = getCurrentSubject(classId);
    const profile = getActiveProfile(classId);
    const calStats = getCalendarStats(cal, subj.alokasi_jp_per_minggu);
    const tpTotals = getProtaTotals(subj);

    const wb = new window.ExcelJS.Workbook();
    wb.creator = profile.nama_penyusun || "Guru";
    const ws = wb.addWorksheet("PROTA", {
      pageSetup: { orientation: "portrait", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    });

    ws.columns = [
      { width: 6 }, { width: 12 }, { width: 20 }, { width: 48 }, { width: 26 }, { width: 12 }, { width: 12 }
    ];

    const thinBorder = {
      top: { style: "thin", color: { argb: "FF94A3B8" } },
      bottom: { style: "thin", color: { argb: "FF94A3B8" } },
      left: { style: "thin", color: { argb: "FF94A3B8" } },
      right: { style: "thin", color: { argb: "FF94A3B8" } }
    };

    ws.mergeCells("A1:G1");
    ws.getCell("A1").value = "PROGRAM TAHUNAN (PROTA)";
    ws.getCell("A1").font = { name: "Calibri", size: 14, bold: true };
    ws.getCell("A1").alignment = { horizontal: "center", vertical: "middle" };

    ws.mergeCells("A2:G2");
    ws.getCell("A2").value = `${profile.satuan_pendidikan || "Satuan Pendidikan"} — Tahun Ajaran ${cal.tahun_ajaran}`;
    ws.getCell("A2").font = { name: "Calibri", size: 11, bold: true, color: { argb: "FF334155" } };
    ws.getCell("A2").alignment = { horizontal: "center" };

    const metaRows = [
      ["Mata Pelajaran", subj.mata_pelajaran, "JP per Minggu", `${subj.alokasi_jp_per_minggu} JP`],
      ["Jenjang / Fase / Kelas", `${subj.jenjang} / ${subj.fase_kelas}`, "JP Efektif Kalender", `Sem 1: ${calStats.sem1.effectiveJp} JP | Sem 2: ${calStats.sem2.effectiveJp} JP`]
    ];
    metaRows.forEach((mr, i) => {
      const r = 4 + i;
      ws.mergeCells(`A${r}:B${r}`);
      ws.getCell(`A${r}`).value = mr[0];
      ws.getCell(`A${r}`).font = { bold: true };
      ws.mergeCells(`C${r}:D${r}`);
      ws.getCell(`C${r}`).value = mr[1];
      ws.getCell(`E${r}`).value = mr[2];
      ws.getCell(`E${r}`).font = { bold: true };
      ws.mergeCells(`F${r}:G${r}`);
      ws.getCell(`F${r}`).value = mr[3];
    });

    let rowIdx = 7;
    const hdr = ["No", "Kode TP", "Elemen", "Tujuan Pembelajaran", "Materi Pokok", "Sem", "JP"];
    hdr.forEach((h, i) => {
      const cell = ws.getCell(rowIdx, i + 1);
      cell.value = h;
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A8A" } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.border = thinBorder;
    });
    ws.getRow(rowIdx).height = 24;
    rowIdx += 1;

    const sorted = [...subj.daftar_tp_atp].sort((a, b) => Number(a.semester) - Number(b.semester));
    sorted.forEach((tp, idx) => {
      const vals = [idx + 1, tp.kode_tp, tp.elemen, tp.tujuan_pembelajaran, tp.materi_pokok, Number(tp.semester), Number(tp.alokasi_jp)];
      vals.forEach((v, ci) => {
        const c = ws.getCell(rowIdx, ci + 1);
        c.value = v;
        c.border = thinBorder;
        c.alignment = { vertical: "top", wrapText: true, horizontal: [0, 5, 6].includes(ci) ? "center" : "left" };
        if (ci === 1) c.font = { bold: true, color: { argb: "FF3730A3" } };
        if (ci === 6) c.font = { bold: true };
      });
      rowIdx += 1;
    });

    ws.mergeCells(rowIdx, 1, rowIdx, 6);
    ws.getCell(rowIdx, 1).value = `TOTAL ALOKASI JP TAHUNAN (Target Efektif Kalender: ${calStats.total.effectiveJp} JP)`;
    ws.getCell(rowIdx, 1).font = { bold: true };
    ws.getCell(rowIdx, 1).alignment = { horizontal: "right" };
    ws.getCell(rowIdx, 7).value = tpTotals.total;
    ws.getCell(rowIdx, 7).font = { bold: true, color: { argb: tpTotals.total > calStats.total.effectiveJp ? "FFB91C1C" : "FF065F46" } };
    ws.getCell(rowIdx, 7).alignment = { horizontal: "center" };
    for (let col = 1; col <= 7; col += 1) {
      ws.getCell(rowIdx, col).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
      ws.getCell(rowIdx, col).border = thinBorder;
    }

    rowIdx += 3;
    const kota = profile.kota || "Jakarta";
    ws.mergeCells(rowIdx, 1, rowIdx, 3);
    ws.getCell(rowIdx, 1).value = "Mengetahui,";
    ws.getCell(rowIdx, 1).alignment = { horizontal: "center" };
    ws.mergeCells(rowIdx, 5, rowIdx, 7);
    ws.getCell(rowIdx, 5).value = `${kota}, ${getTodayIndonesian()}`;
    ws.getCell(rowIdx, 5).alignment = { horizontal: "center" };

    rowIdx += 1;
    ws.mergeCells(rowIdx, 1, rowIdx, 3);
    ws.getCell(rowIdx, 1).value = "Kepala Sekolah";
    ws.getCell(rowIdx, 1).font = { bold: true };
    ws.getCell(rowIdx, 1).alignment = { horizontal: "center" };
    ws.mergeCells(rowIdx, 5, rowIdx, 7);
    ws.getCell(rowIdx, 5).value = "Guru / Wali Kelas";
    ws.getCell(rowIdx, 5).font = { bold: true };
    ws.getCell(rowIdx, 5).alignment = { horizontal: "center" };

    rowIdx += 4;
    ws.mergeCells(rowIdx, 1, rowIdx, 3);
    ws.getCell(rowIdx, 1).value = profile.nama_kepsek || "Kepala Sekolah";
    ws.getCell(rowIdx, 1).font = { bold: true, underline: true };
    ws.getCell(rowIdx, 1).alignment = { horizontal: "center" };
    ws.mergeCells(rowIdx, 5, rowIdx, 7);
    ws.getCell(rowIdx, 5).value = profile.nama_penyusun || "Guru / Wali Kelas";
    ws.getCell(rowIdx, 5).font = { bold: true, underline: true };
    ws.getCell(rowIdx, 5).alignment = { horizontal: "center" };

    rowIdx += 1;
    ws.mergeCells(rowIdx, 1, rowIdx, 3);
    ws.getCell(rowIdx, 1).value = `NIP. ${profile.nip_kepsek || "-"}`;
    ws.getCell(rowIdx, 1).alignment = { horizontal: "center" };
    ws.mergeCells(rowIdx, 5, rowIdx, 7);
    ws.getCell(rowIdx, 5).value = `NIP. ${profile.nip_penyusun || "-"}`;
    ws.getCell(rowIdx, 5).alignment = { horizontal: "center" };

    const buffer = await wb.xlsx.writeBuffer();
    downloadBlob(
      new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
      `Prota_${sanitizeFilename(subj.mata_pelajaran)}_${sanitizeFilename(cal.tahun_ajaran)}.xlsx`
    );
    showToast("Berhasil mengunduh Prota (.xlsx).", "success");
  }

  // =========================================================================
  // 12. SUB-TAB 4: PROGRAM SEMESTER (PROMES) + EKSPOR EXCELJS
  // =========================================================================
  function getSemesterColumns(cal, sem) {
    const monthsMeta = sem === 1 ? SEM1_MONTHS : SEM2_MONTHS;
    const cols = [];
    monthsMeta.forEach((m) => {
      const cm = cal.months[String(m.num)];
      const weeks = cm ? cm.weeks : [];
      weeks.forEach((status, idx) => {
        cols.push({
          monthNum: m.num,
          monthName: m.name,
          monthShort: m.short,
          weekNum: idx + 1,
          key: `${m.num}-${idx + 1}`,
          status
        });
      });
    });
    return { monthsMeta, cols };
  }

  function renderPromesTab(root) {
    const classId = getActiveClassId();
    const cal = getCurrentCalendar(classId);
    const subj = getCurrentSubject(classId);
    const sem = uiState.promesSemester;
    const jpPerMinggu = Math.max(1, Number(subj.alokasi_jp_per_minggu) || 4);
    const { monthsMeta, cols } = getSemesterColumns(cal, sem);
    const tpList = subj.daftar_tp_atp.filter((t) => Number(t.semester) === sem);

    const colTotals = {};
    cols.forEach((c) => {
      colTotals[c.key] = tpList.reduce((s, tp) => s + (Number(tp.promes?.[c.key]) || 0), 0);
    });

    const monthHeaderCells = monthsMeta.map((m) => {
      const count = cols.filter((c) => c.monthNum === m.num).length;
      return `<th colspan="${count}" class="px-2 py-1.5 border border-slate-300 text-center font-bold bg-slate-100 text-slate-800">${escapeHtml(m.name)}</th>`;
    }).join("");

    const weekHeaderCells = cols.map((c) => {
      const meta = WEEK_STATUS_META[c.status] || WEEK_STATUS_META.efektif;
      const bg = c.status === "efektif" ? "bg-slate-50 text-slate-700" : meta.blockBgClass;
      return `<th title="${escapeHtml(c.monthName)} M${c.weekNum}: ${escapeHtml(meta.label)}" class="px-1 py-1 border border-slate-300 text-center text-[10px] font-bold min-w-[38px] ${bg}">${c.weekNum}</th>`;
    }).join("");

    const bodyRows = tpList.length > 0
      ? tpList.map((tp, idx) => {
          const scheduled = getTpScheduledJp(tp, sem);
          const diff = (Number(tp.alokasi_jp) || 0) - scheduled;
          const cells = cols.map((c) => {
            const meta = WEEK_STATUS_META[c.status] || WEEK_STATUS_META.efektif;
            if (c.status !== "efektif") {
              return `<td title="${escapeHtml(meta.label)}" class="border border-slate-300 text-center text-[9px] font-bold select-none ${meta.blockBgClass}">${escapeHtml(meta.short)}</td>`;
            }
            const val = Number(tp.promes?.[c.key]) || 0;
            return `
              <td class="border border-slate-300 p-0 text-center ${val > 0 ? "bg-indigo-50" : "bg-white"}">
                <input type="number" min="0" max="40" value="${val > 0 ? val : ""}" data-promes-tp="${escapeHtml(tp.id)}" data-promes-key="${escapeHtml(c.key)}" placeholder="·" class="w-9 h-8 text-center text-xs font-bold text-indigo-900 bg-transparent focus:outline-none focus:bg-indigo-100" />
              </td>`;
          }).join("");

          return `
            <tr class="hover:bg-slate-50/70">
              <td class="px-2 py-1.5 border border-slate-300 text-center text-slate-500">${idx + 1}</td>
              <td class="px-2 py-1.5 border border-slate-300 font-bold text-indigo-800 whitespace-nowrap">${escapeHtml(tp.kode_tp)}</td>
              <td class="px-2.5 py-1.5 border border-slate-300 min-w-[180px] text-slate-800 leading-tight">
                <div class="font-semibold">${escapeHtml(tp.materi_pokok)}</div>
              </td>
              <td class="px-2 py-1.5 border border-slate-300 text-center font-bold">${escapeHtml(tp.alokasi_jp)}</td>
              <td class="px-2 py-1.5 border border-slate-300 text-center font-bold ${diff === 0 ? "text-emerald-700" : diff < 0 ? "text-rose-700" : "text-amber-700"}" data-row-sched="${escapeHtml(tp.id)}">${scheduled}</td>
              <td class="px-2 py-1.5 border border-slate-300 text-center font-bold ${diff < 0 ? "text-rose-700" : "text-slate-600"}" data-row-rem="${escapeHtml(tp.id)}">${diff}</td>
              ${cells}
            </tr>`;
        }).join("")
      : `<tr><td colspan="${6 + cols.length}" class="px-4 py-8 border border-slate-300 text-center text-slate-400 text-xs">Belum ada TP untuk Semester ${sem}. Tambahkan atau Generate TP di Sub-Tab 2.</td></tr>`;

    const totalRowCells = cols.map((c) => {
      if (c.status !== "efektif") {
        const meta = WEEK_STATUS_META[c.status] || WEEK_STATUS_META.libur;
        return `<td class="border border-slate-300 text-center text-[9px] font-bold ${meta.blockBgClass}">-</td>`;
      }
      const tot = colTotals[c.key] || 0;
      const over = tot > jpPerMinggu;
      return `<td data-col-tot="${escapeHtml(c.key)}" class="border border-slate-300 text-center text-xs font-extrabold ${over ? "bg-rose-100 text-rose-800" : "bg-slate-50 text-slate-800"}">${tot}</td>`;
    }).join("");

    root.innerHTML = `
      <section class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" data-promes-sem="1" class="px-4 py-2 rounded-xl text-xs font-bold transition ${sem === 1 ? "bg-emerald-600 text-white shadow-sm" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}">
            Semester 1 (Jul–Des)
          </button>
          <button type="button" data-promes-sem="2" class="px-4 py-2 rounded-xl text-xs font-bold transition ${sem === 2 ? "bg-sky-600 text-white shadow-sm" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}">
            Semester 2 (Jan–Jun)
          </button>
          <span class="text-xs text-slate-500 ml-1">Batas efektif: <strong>${jpPerMinggu} JP / minggu</strong></span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button type="button" id="currAutoFillPromesBtn" class="px-3.5 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-xs font-bold hover:bg-indigo-100 transition">
            ⚡ Distribusi Otomatis JP
          </button>
          <button type="button" id="currClearPromesBtn" class="px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100 transition">
            Kosongkan Sem ${sem}
          </button>
          <button type="button" id="currExportPromesXlsx" class="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-bold hover:bg-emerald-700 shadow-sm transition">
            Unduh Promes (Excel .xlsx)
          </button>
        </div>
      </section>

      <div class="flex flex-wrap items-center gap-2 text-[11px]">
        <span class="font-bold text-slate-500">Keterangan Blok:</span>
        <span class="px-2 py-0.5 rounded border ${WEEK_STATUS_META.efektif.chipClass}">Kosong/Angka JP = Efektif</span>
        <span class="px-2 py-0.5 rounded border ${WEEK_STATUS_META.pts.chipClass}">PTS = PTS/STS (Terkunci)</span>
        <span class="px-2 py-0.5 rounded border ${WEEK_STATUS_META.pas.chipClass}">PAS = PAS/SAS (Terkunci)</span>
        <span class="px-2 py-0.5 rounded border ${WEEK_STATUS_META.libur.chipClass}">LBR = Libur/MPLS/Kegiatan (Terkunci)</span>
      </div>

      <section class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-xs">
            <thead>
              <tr>
                <th rowspan="2" class="px-2 py-2 border border-slate-300 bg-slate-100 text-center w-9">No</th>
                <th rowspan="2" class="px-2 py-2 border border-slate-300 bg-slate-100 text-left w-20">Kode</th>
                <th rowspan="2" class="px-2.5 py-2 border border-slate-300 bg-slate-100 text-left min-w-[180px]">Materi Pokok</th>
                <th rowspan="2" class="px-2 py-2 border border-slate-300 bg-slate-100 text-center w-12">JP</th>
                <th rowspan="2" class="px-2 py-2 border border-slate-300 bg-slate-100 text-center w-12">Isi</th>
                <th rowspan="2" class="px-2 py-2 border border-slate-300 bg-slate-100 text-center w-12">Sisa</th>
                ${monthHeaderCells}
              </tr>
              <tr>${weekHeaderCells}</tr>
            </thead>
            <tbody id="currPromesTbody">${bodyRows}</tbody>
            <tfoot>
              <tr class="bg-slate-50 font-bold">
                <td colspan="6" class="px-3 py-2 border border-slate-300 text-right text-slate-700">Total JP Terjadwal / Minggu (maks ${jpPerMinggu})</td>
                ${totalRowCells}
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    `;

    root.querySelectorAll("[data-promes-sem]").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.promesSemester = Number(btn.dataset.promesSem) === 2 ? 2 : 1;
        renderPromesTab(root);
      });
    });

    root.querySelector("#currAutoFillPromesBtn")?.addEventListener("click", () => {
      if (tpList.length === 0) {
        showToast("Belum ada TP pada semester ini.", "error");
        return;
      }
      const effCols = cols.filter((c) => c.status === "efektif");
      if (effCols.length === 0) {
        showToast("Tidak ada minggu efektif pada Kalender Akademik semester ini.", "error");
        return;
      }
      // Bersihkan dulu minggu pada semester ini
      tpList.forEach((tp) => {
        tp.promes = tp.promes && typeof tp.promes === "object" ? tp.promes : {};
        cols.forEach((c) => { delete tp.promes[c.key]; });
      });

      let wCursor = 0;
      let usedInWeek = 0;
      tpList.forEach((tp) => {
        let need = Math.max(0, Number(tp.alokasi_jp) || 0);
        while (need > 0 && wCursor < effCols.length) {
          const capLeft = jpPerMinggu - usedInWeek;
          if (capLeft <= 0) {
            wCursor += 1;
            usedInWeek = 0;
            continue;
          }
          const put = Math.min(need, capLeft);
          const colKey = effCols[wCursor].key;
          tp.promes[colKey] = (Number(tp.promes[colKey]) || 0) + put;
          need -= put;
          usedInWeek += put;
          if (usedInWeek >= jpPerMinggu) {
            wCursor += 1;
            usedInWeek = 0;
          }
        }
      });

      subj.updated_at = new Date().toISOString();
      saveStoreNow();
      renderPromesTab(root);
      showToast(`Distribusi otomatis Semester ${sem} selesai.`, "success");
    });

    root.querySelector("#currClearPromesBtn")?.addEventListener("click", () => {
      if (!confirm(`Kosongkan semua angka JP Promes untuk Semester ${sem}?`)) return;
      tpList.forEach((tp) => {
        if (!tp.promes) return;
        cols.forEach((c) => { delete tp.promes[c.key]; });
      });
      saveStoreNow();
      renderPromesTab(root);
      showToast(`Promes Semester ${sem} dikosongkan.`, "success");
    });

    root.querySelector("#currExportPromesXlsx")?.addEventListener("click", exportPromesToExcel);

    const tbody = root.querySelector("#currPromesTbody");
    if (tbody) {
      tbody.addEventListener("input", (e) => {
        const el = e.target;
        const tpId = el.dataset.promesTp;
        const colKey = el.dataset.promesKey;
        if (!tpId || !colKey) return;
        const tp = subj.daftar_tp_atp.find((t) => t.id === tpId);
        if (!tp) return;
        tp.promes = tp.promes && typeof tp.promes === "object" ? tp.promes : {};
        const val = parseInt(el.value, 10);
        if (Number.isFinite(val) && val > 0) tp.promes[colKey] = val;
        else delete tp.promes[colKey];

        // Perbarui highlight sel, total baris & total kolom tanpa kehilangan fokus
        const td = el.closest("td");
        if (td) {
          td.classList.toggle("bg-indigo-50", val > 0);
          td.classList.toggle("bg-white", !(val > 0));
        }

        const sched = getTpScheduledJp(tp, sem);
        const rem = (Number(tp.alokasi_jp) || 0) - sched;
        const schedEl = root.querySelector(`[data-row-sched="${tpId}"]`);
        const remEl = root.querySelector(`[data-row-rem="${tpId}"]`);
        if (schedEl) {
          schedEl.textContent = String(sched);
          schedEl.className = `px-2 py-1.5 border border-slate-300 text-center font-bold ${rem === 0 ? "text-emerald-700" : rem < 0 ? "text-rose-700" : "text-amber-700"}`;
        }
        if (remEl) {
          remEl.textContent = String(rem);
          remEl.className = `px-2 py-1.5 border border-slate-300 text-center font-bold ${rem < 0 ? "text-rose-700" : "text-slate-600"}`;
        }

        const colTot = tpList.reduce((s, item) => s + (Number(item.promes?.[colKey]) || 0), 0);
        const colEl = root.querySelector(`[data-col-tot="${colKey}"]`);
        if (colEl) {
          colEl.textContent = String(colTot);
          const over = colTot > jpPerMinggu;
          colEl.className = `border border-slate-300 text-center text-xs font-extrabold ${over ? "bg-rose-100 text-rose-800" : "bg-slate-50 text-slate-800"}`;
        }
        saveStoreDebounced();
      });
    }
  }

  async function exportPromesToExcel() {
    if (!window.ExcelJS) {
      showToast("Library ExcelJS belum termuat. Periksa koneksi internet.", "error");
      return;
    }

    const classId = getActiveClassId();
    const cal = getCurrentCalendar(classId);
    const subj = getCurrentSubject(classId);
    const profile = getActiveProfile(classId);
    const sem = uiState.promesSemester;
    const jpPerMinggu = Math.max(1, Number(subj.alokasi_jp_per_minggu) || 4);
    const { monthsMeta, cols } = getSemesterColumns(cal, sem);
    const tpList = subj.daftar_tp_atp.filter((t) => Number(t.semester) === sem);

    const wb = new window.ExcelJS.Workbook();
    wb.creator = profile.nama_penyusun || "Guru";
    const ws = wb.addWorksheet(`PROMES SEM ${sem}`, {
      pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    });

    const fixedCols = 5; // No, Kode, Materi Pokok, JP, Terjadwal
    const totalCols = fixedCols + cols.length;

    const colDefs = [
      { width: 5 },
      { width: 10 },
      { width: 32 },
      { width: 6 },
      { width: 8 }
    ];
    cols.forEach(() => colDefs.push({ width: 4.5 }));
    ws.columns = colDefs;

    const thinBorder = {
      top: { style: "thin", color: { argb: "FF64748B" } },
      bottom: { style: "thin", color: { argb: "FF64748B" } },
      left: { style: "thin", color: { argb: "FF64748B" } },
      right: { style: "thin", color: { argb: "FF64748B" } }
    };

    // Kop Judul
    ws.mergeCells(1, 1, 1, totalCols);
    ws.getCell(1, 1).value = `PROGRAM SEMESTER (PROMES) — SEMESTER ${sem} (${sem === 1 ? "GANJIL" : "GENAP"})`;
    ws.getCell(1, 1).font = { name: "Calibri", size: 13, bold: true };
    ws.getCell(1, 1).alignment = { horizontal: "center", vertical: "middle" };

    ws.mergeCells(2, 1, 2, totalCols);
    ws.getCell(2, 1).value = `${profile.satuan_pendidikan || "Satuan Pendidikan"} | ${subj.mata_pelajaran} | ${subj.jenjang} (${subj.fase_kelas}) | Tahun Ajaran ${cal.tahun_ajaran} | ${jpPerMinggu} JP/minggu`;
    ws.getCell(2, 1).font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF334155" } };
    ws.getCell(2, 1).alignment = { horizontal: "center" };

    // Header 2 baris (Bulan + Minggu)
    const rHdr1 = 4;
    const rHdr2 = 5;
    const fixedLabels = ["No", "Kode TP", "Materi Pokok / TP", "JP", "Isi"];
    fixedLabels.forEach((lbl, idx) => {
      const col = idx + 1;
      ws.mergeCells(rHdr1, col, rHdr2, col);
      const cell = ws.getCell(rHdr1, col);
      cell.value = lbl;
      cell.font = { bold: true, size: 9, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A8A" } };
      cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      cell.border = thinBorder;
      ws.getCell(rHdr2, col).border = thinBorder;
    });

    let cCursor = fixedCols + 1;
    monthsMeta.forEach((m) => {
      const mCols = cols.filter((c) => c.monthNum === m.num);
      const startCol = cCursor;
      const endCol = cCursor + mCols.length - 1;
      ws.mergeCells(rHdr1, startCol, rHdr1, endCol);
      const mhCell = ws.getCell(rHdr1, startCol);
      mhCell.value = m.name.toUpperCase();
      mhCell.font = { bold: true, size: 9, color: { argb: "FFFFFFFF" } };
      mhCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF334155" } };
      mhCell.alignment = { horizontal: "center", vertical: "middle" };
      for (let cc = startCol; cc <= endCol; cc += 1) {
        ws.getCell(rHdr1, cc).border = thinBorder;
      }

      mCols.forEach((mc) => {
        const meta = WEEK_STATUS_META[mc.status] || WEEK_STATUS_META.efektif;
        const wcCell = ws.getCell(rHdr2, cCursor);
        wcCell.value = mc.weekNum;
        wcCell.font = { bold: true, size: 9, color: { argb: mc.status === "efektif" ? "FF0F172A" : meta.excelTextArgb } };
        wcCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: mc.status === "efektif" ? "FFE2E8F0" : meta.excelArgb } };
        wcCell.alignment = { horizontal: "center", vertical: "middle" };
        wcCell.border = thinBorder;
        cCursor += 1;
      });
    });

    ws.getRow(rHdr1).height = 20;
    ws.getRow(rHdr2).height = 18;

    // Isi Baris TP
    let curRow = 6;
    tpList.forEach((tp, idx) => {
      const scheduled = getTpScheduledJp(tp, sem);
      const rVals = [idx + 1, tp.kode_tp, tp.materi_pokok, Number(tp.alokasi_jp), scheduled];
      rVals.forEach((v, i) => {
        const cell = ws.getCell(curRow, i + 1);
        cell.value = v;
        cell.border = thinBorder;
        cell.font = { size: 9, bold: i === 1 || i === 3 };
        cell.alignment = { horizontal: i === 2 ? "left" : "center", vertical: "middle", wrapText: true };
      });

      cols.forEach((mc, i) => {
        const cell = ws.getCell(curRow, fixedCols + 1 + i);
        const meta = WEEK_STATUS_META[mc.status] || WEEK_STATUS_META.efektif;
        cell.border = thinBorder;
        cell.alignment = { horizontal: "center", vertical: "middle" };

        if (mc.status !== "efektif") {
          cell.value = meta.short;
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: meta.excelArgb } };
          cell.font = { size: 7, bold: true, color: { argb: meta.excelTextArgb } };
        } else {
          const val = Number(tp.promes?.[mc.key]) || 0;
          if (val > 0) {
            cell.value = val;
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE0E7FF" } };
            cell.font = { size: 9, bold: true, color: { argb: "FF312E81" } };
          }
        }
      });
      curRow += 1;
    });

    // Baris Total JP per Minggu
    ws.mergeCells(curRow, 1, curRow, 3);
    ws.getCell(curRow, 1).value = "TOTAL JP TERJADWAL PER MINGGU";
    ws.getCell(curRow, 1).font = { bold: true, size: 9 };
    ws.getCell(curRow, 1).alignment = { horizontal: "right", vertical: "middle" };
    ws.getCell(curRow, 4).value = tpList.reduce((s, tp) => s + (Number(tp.alokasi_jp) || 0), 0);
    ws.getCell(curRow, 4).font = { bold: true, size: 9 };
    ws.getCell(curRow, 4).alignment = { horizontal: "center", vertical: "middle" };
    ws.getCell(curRow, 5).value = tpList.reduce((s, tp) => s + getTpScheduledJp(tp, sem), 0);
    ws.getCell(curRow, 5).font = { bold: true, size: 9 };
    ws.getCell(curRow, 5).alignment = { horizontal: "center", vertical: "middle" };

    for (let c = 1; c <= 5; c += 1) {
      ws.getCell(curRow, c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
      ws.getCell(curRow, c).border = thinBorder;
    }

    cols.forEach((mc, i) => {
      const cell = ws.getCell(curRow, fixedCols + 1 + i);
      const meta = WEEK_STATUS_META[mc.status] || WEEK_STATUS_META.efektif;
      cell.border = thinBorder;
      cell.alignment = { horizontal: "center", vertical: "middle" };
      if (mc.status !== "efektif") {
        cell.value = "-";
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: meta.excelArgb } };
        cell.font = { size: 8, bold: true, color: { argb: meta.excelTextArgb } };
      } else {
        const tot = tpList.reduce((s, tp) => s + (Number(tp.promes?.[mc.key]) || 0), 0);
        cell.value = tot;
        cell.font = { bold: true, size: 9, color: { argb: tot > jpPerMinggu ? "FF991B1B" : "FF0F172A" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: tot > jpPerMinggu ? "FFFEE2E2" : "FFF1F5F9" } };
      }
    });

    // Keterangan / Legenda
    curRow += 2;
    ws.mergeCells(curRow, 1, curRow, 3);
    ws.getCell(curRow, 1).value = "Keterangan Warna Blok:";
    ws.getCell(curRow, 1).font = { bold: true, size: 9 };
    curRow += 1;

    [["pts", "PTS = Penilaian / Sumatif Tengah Semester"], ["pas", "PAS = Penilaian / Sumatif Akhir Semester"], ["libur", "LBR = Libur Sekolah / MPLS / Kegiatan"]].forEach(([k, txt]) => {
      const meta = WEEK_STATUS_META[k];
      ws.getCell(curRow, 1).value = meta.short;
      ws.getCell(curRow, 1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: meta.excelArgb } };
      ws.getCell(curRow, 1).font = { bold: true, size: 8, color: { argb: meta.excelTextArgb } };
      ws.getCell(curRow, 1).alignment = { horizontal: "center" };
      ws.getCell(curRow, 1).border = thinBorder;
      ws.mergeCells(curRow, 2, curRow, 5);
      ws.getCell(curRow, 2).value = txt;
      ws.getCell(curRow, 2).font = { size: 9 };
      curRow += 1;
    });

    // Blok Tanda Tangan Kepala Sekolah + Guru
    const sigRow = curRow + 1;
    const rightStart = Math.max(8, totalCols - 8);
    const kota = profile.kota || "Jakarta";

    ws.mergeCells(sigRow, 1, sigRow, 5);
    ws.getCell(sigRow, 1).value = "Mengetahui,";
    ws.getCell(sigRow, 1).alignment = { horizontal: "center" };
    ws.mergeCells(sigRow, rightStart, sigRow, totalCols);
    ws.getCell(sigRow, rightStart).value = `${kota}, ${getTodayIndonesian()}`;
    ws.getCell(sigRow, rightStart).alignment = { horizontal: "center" };

    ws.mergeCells(sigRow + 1, 1, sigRow + 1, 5);
    ws.getCell(sigRow + 1, 1).value = "Kepala Sekolah";
    ws.getCell(sigRow + 1, 1).font = { bold: true };
    ws.getCell(sigRow + 1, 1).alignment = { horizontal: "center" };
    ws.mergeCells(sigRow + 1, rightStart, sigRow + 1, totalCols);
    ws.getCell(sigRow + 1, rightStart).value = "Guru / Wali Kelas";
    ws.getCell(sigRow + 1, rightStart).font = { bold: true };
    ws.getCell(sigRow + 1, rightStart).alignment = { horizontal: "center" };

    ws.mergeCells(sigRow + 5, 1, sigRow + 5, 5);
    ws.getCell(sigRow + 5, 1).value = profile.nama_kepsek || "Kepala Sekolah";
    ws.getCell(sigRow + 5, 1).font = { bold: true, underline: true };
    ws.getCell(sigRow + 5, 1).alignment = { horizontal: "center" };
    ws.mergeCells(sigRow + 5, rightStart, sigRow + 5, totalCols);
    ws.getCell(sigRow + 5, rightStart).value = profile.nama_penyusun || "Guru / Wali Kelas";
    ws.getCell(sigRow + 5, rightStart).font = { bold: true, underline: true };
    ws.getCell(sigRow + 5, rightStart).alignment = { horizontal: "center" };

    ws.mergeCells(sigRow + 6, 1, sigRow + 6, 5);
    ws.getCell(sigRow + 6, 1).value = `NIP. ${profile.nip_kepsek || "-"}`;
    ws.getCell(sigRow + 6, 1).alignment = { horizontal: "center" };
    ws.mergeCells(sigRow + 6, rightStart, sigRow + 6, totalCols);
    ws.getCell(sigRow + 6, rightStart).value = `NIP. ${profile.nip_penyusun || "-"}`;
    ws.getCell(sigRow + 6, rightStart).alignment = { horizontal: "center" };

    const buffer = await wb.xlsx.writeBuffer();
    downloadBlob(
      new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
      `Promes_Sem${sem}_${sanitizeFilename(subj.mata_pelajaran)}_${sanitizeFilename(cal.tahun_ajaran)}.xlsx`
    );
    showToast(`Berhasil mengunduh Promes Semester ${sem} (.xlsx).`, "success");
  }

  // =========================================================================
  // 13. API PUBLIK & INISIALISASI
  // =========================================================================
  function open() {
    store = loadStore();
    uiState.initialized = true;
    renderShell();
  }

  function syncClasses() {
    store = loadStore();
    if (uiState.initialized) {
      const container = document.getElementById("viewCurriculum");
      if (container && !container.classList.contains("hidden")) {
        renderShell();
      }
    }
  }

  window.getCurriculumPlanByWeek = getCurriculumPlanByWeek;
  window.EduPlanCurriculum = {
    open,
    syncClasses,
    getCurriculumPlanByWeek,
    getState: () => store,
    openModuleWizardFromTp
  };
})();
