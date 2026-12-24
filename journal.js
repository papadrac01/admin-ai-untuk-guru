/* ==========================================================================
 * journal.js — Tahap 3: Modul Jurnal Harian Guru (100% Lokal / Client-Side)
 * Terintegrasi dengan:
 * - attendance.js (window.getAttendanceSummaryByDate)
 * - curriculum.js (window.getCurriculumPlanByWeek & eduplan_curriculum_v1)
 * - Profil Guru/Kelas & Dokumen Modul Ajar (eduplan_documents, per pertemuan)
 * Tersimpan di localStorage key: eduplan_journal_v1
 * ========================================================================== */
(() => {
  "use strict";

  // =========================================================================
  // 1. KONSTANTA & KONFIGURASI
  // =========================================================================
  const STORAGE_KEY = "eduplan_journal_v1";
  const PROFILE_STORAGE_KEY = "eduplan_profile";
  const CLASSES_STORAGE_KEY = "eduplan_classes";
  const ACTIVE_PROFILE_KEY = "eduplan_active_profile_id";
  const ATT_FALLBACK_CLASSES_KEY = "eduplan_attendance_classes";
  const ATT_LAST_CLASS_KEY = "eduplan_attendance_last_class";
  const CURRICULUM_STORAGE_KEY = "eduplan_curriculum_v1";
  const DOC_CANDIDATE_KEYS = ["eduplan_documents", "eduplan_modul_ajar", "eduplan_docs"];

  const DEFAULT_TAHUN_AJARAN = "2026/2027";
  const DEFAULT_CLASS_ID = "kelas_default";

  const MONTH_NAMES_ID = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];
  const DAY_FULL_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

  const DAY_TYPE_OPTIONS = [
    { value: "kbm", label: "KBM Normal", badgeCls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
    { value: "pts", label: "PTS / STS", badgeCls: "bg-amber-50 text-amber-900 border-amber-300" },
    { value: "pas", label: "PAS / SAS", badgeCls: "bg-orange-50 text-orange-900 border-orange-300" },
    { value: "kegiatan", label: "Kegiatan Sekolah / Non-KBM", badgeCls: "bg-sky-50 text-sky-800 border-sky-200" },
    { value: "libur", label: "Libur / Tanggal Merah", badgeCls: "bg-rose-50 text-rose-800 border-rose-200" }
  ];

  const ACHIEVEMENT_META = {
    tercapai: {
      label: "Tercapai",
      badgeCls: "bg-emerald-50 text-emerald-800 border-emerald-200",
      excelBg: "FFD1FAE5",
      excelText: "FF065F46"
    },
    sebagian: {
      label: "Sebagian",
      badgeCls: "bg-amber-50 text-amber-900 border-amber-300",
      excelBg: "FFFEF3C7",
      excelText: "FF92400E"
    },
    perlu_tindak_lanjut: {
      label: "Perlu Tindak Lanjut",
      badgeCls: "bg-rose-50 text-rose-800 border-rose-200",
      excelBg: "FFFEE2E2",
      excelText: "FF991B1B"
    }
  };

  const CALENDAR_STATUS_BADGE = {
    efektif: { label: "Efektif", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
    pts: { label: "PTS / STS", cls: "bg-amber-50 text-amber-900 border-amber-300" },
    pas: { label: "PAS / SAS", cls: "bg-orange-50 text-orange-900 border-orange-300" },
    libur: { label: "Libur / MPLS / Kegiatan", cls: "bg-rose-50 text-rose-800 border-rose-200" }
  };

  const QUICK_SPLIT_PATTERNS = {
    "2+3": [2, 3],
    "3+2": [3, 2],
    "3+3": [3, 3],
    "2+2": [2, 2],
    "2+2+2": [2, 2, 2],
    "2+2+1": [2, 2, 1]
  };

  const nowDate = new Date();
  const uiState = {
    initialized: false,
    activeTab: "input", // input | history | recap
    selectedDate: getLocalTodayISO(),
    showLocalAbsentDetails: false,
    histSemester: "all",
    histMonth: "all",
    histSubject: "all",
    histStatus: "all",
    histSearch: "",
    recapMode: "month",
    recapMonth: nowDate.getMonth(),
    recapYear: nowDate.getFullYear(),
    recapSemester: nowDate.getMonth() >= 6 ? 1 : 2,
    recapTahunAjaran: inferTahunAjaranFromDate(nowDate),
    recapSubject: "all",
    saveTimer: null,
    toastTimer: null
  };

  // =========================================================================
  // 2. UTILITAS UMUM, TANGGAL LOKAL & PENYIMPANAN
  // =========================================================================
  function getLocalTodayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function inferTahunAjaranFromDate(dateObj) {
    const y = dateObj.getFullYear();
    const m = dateObj.getMonth() + 1;
    return m >= 7 ? `${y}/${y + 1}` : `${y - 1}/${y}`;
  }

  function parseISODateLocal(isoDate) {
    const match = String(isoDate || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    const y = parseInt(match[1], 10);
    const m = parseInt(match[2], 10);
    const d = parseInt(match[3], 10);
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    return { y, m, d, dt };
  }

  function shiftISODate(isoDate, deltaDays) {
    const parsed = parseISODateLocal(isoDate);
    const dt = parsed ? new Date(parsed.y, parsed.m - 1, parsed.d + deltaDays) : new Date();
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, "0");
    const d = String(dt.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function formatDateID(isoDate, includeDay = false) {
    const parsed = parseISODateLocal(isoDate);
    if (!parsed) return "-";
    const base = `${parsed.d} ${MONTH_NAMES_ID[parsed.m - 1]} ${parsed.y}`;
    return includeDay ? `${DAY_FULL_ID[parsed.dt.getDay()]}, ${base}` : base;
  }

  function formatShortDateID(isoDate) {
    const parsed = parseISODateLocal(isoDate);
    if (!parsed) return "-";
    return `${String(parsed.d).padStart(2, "0")}/${String(parsed.m).padStart(2, "0")}/${parsed.y}`;
  }

  function getDayNameID(isoDate) {
    const parsed = parseISODateLocal(isoDate);
    return parsed ? DAY_FULL_ID[parsed.dt.getDay()] : "-";
  }

  function getTodayIndonesian() {
    const d = new Date();
    return `${d.getDate()} ${MONTH_NAMES_ID[d.getMonth()]} ${d.getFullYear()}`;
  }

  function formatPercentID(val0to100) {
    const n = Number(val0to100);
    if (!Number.isFinite(n)) return "0,0%";
    return `${n.toFixed(1).replace(".", ",")}%`;
  }

  function parseStartYear(tahunAjaran) {
    const match = String(tahunAjaran || DEFAULT_TAHUN_AJARAN).match(/(\d{4})/);
    const yr = match ? parseInt(match[1], 10) : nowDate.getFullYear();
    return Number.isFinite(yr) && yr >= 2020 && yr <= 2045 ? yr : nowDate.getFullYear();
  }

  function parseJpNumber(text, fallback = 2) {
    const m = String(text ?? "").match(/(\d+)\s*jp/i) || String(text ?? "").match(/^(\d+)/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > 0 && n <= 20) return n;
    }
    return fallback;
  }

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
      console.error("journal.js gagal menulis localStorage:", err);
      showToast("Gagal menyimpan ke penyimpanan lokal browser (kuota penuh).", "error");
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

  function genId(prefix = "jrn") {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return `${prefix}_${window.crypto.randomUUID().slice(0, 8)}`;
    }
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function sanitizeFilename(str) {
    return String(str || "Jurnal")
      .replace(/[\\/:*?"<>|]+/g, "")
      .replace(/\s+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 65) || "Jurnal";
  }

  function safeSheetName(str, fallback = "Sheet1") {
    const cleaned = String(str || fallback)
      .replace(/[\\/:*?[\]]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 31);
    return cleaned || fallback;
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

  function estimateExcelRowHeight(textsAndWidths, minHeight = 20, lineHeight = 13.5) {
    let maxLines = 1;
    textsAndWidths.forEach(([txt, widthChars]) => {
      const s = String(txt ?? "");
      if (!s) return;
      const effectiveCols = Math.max(8, widthChars - 2);
      let totalLines = 0;
      s.split(/\r?\n/).forEach((para) => {
        totalLines += Math.max(1, Math.ceil(para.length / effectiveCols));
      });
      if (totalLines > maxLines) maxLines = totalLines;
    });
    return Math.min(260, Math.max(minHeight, Math.ceil(maxLines * lineHeight + 8)));
  }

  function showToast(message, type = "info") {
    let el = document.getElementById("jrnToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "jrnToast";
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
    clearTimeout(uiState.toastTimer);
    uiState.toastTimer = setTimeout(() => {
      el.classList.add("hidden");
    }, 3200);
  }

  function ensurePrintStyles() {
    if (document.getElementById("eduplanJournalPrintStyles")) return;
    const style = document.createElement("style");
    style.id = "eduplanJournalPrintStyles";
    style.textContent = `
      @media print {
        body.printing-journal > *:not(#viewJournal) {
          display: none !important;
        }
        body.printing-journal #viewJournal {
          display: block !important;
          background: #ffffff !important;
          min-height: auto !important;
        }
        body.printing-journal .jrn-no-print {
          display: none !important;
        }
        body.printing-journal #jrnPrintArea {
          border: none !important;
          box-shadow: none !important;
          padding: 0 !important;
          margin: 0 !important;
        }
        body.printing-journal table {
          font-size: 9.5px !important;
          border-collapse: collapse !important;
          width: 100% !important;
        }
        body.printing-journal th,
        body.printing-journal td {
          border: 1px solid #475569 !important;
          padding: 4px 5px !important;
        }
        @page {
          size: A4 landscape;
          margin: 10mm;
        }
      }
    `;
    document.head.appendChild(style);
  }

  // =========================================================================
  // 3. ADAPTER PROFIL GURU, KELAS, KURIKULUM, ABSENSI & MODUL AJAR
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
    const list = [];
    const seen = new Set();

    const pushItem = (obj) => {
      if (!obj || !obj.id || seen.has(obj.id)) return;
      seen.add(obj.id);
      list.push(obj);
    };

    getProfiles().forEach((p) => {
      if (!p.id) return;
      const shortName = String(p.nama_kelas || p.namaKelas || p.kelas || "Kelas").trim();
      const school = String(p.satuan_pendidikan || p.namaSekolah || "").trim();
      pushItem({
        id: String(p.id).trim(),
        name: school && !shortName.includes(school) ? `${shortName} — ${school}` : shortName,
        shortName,
        fase: String(p.fase || p.fase_kelas || "").trim(),
        tahun_ajaran: String(p.tahun_ajaran || DEFAULT_TAHUN_AJARAN).trim(),
        profile: p
      });
    });

    const storedClasses = safeReadJSON(CLASSES_STORAGE_KEY, []);
    if (Array.isArray(storedClasses)) {
      storedClasses.forEach((c) => {
        if (!c || !c.id) return;
        const label = String(c.name || c.nama_kelas || c.id).trim();
        pushItem({
          id: String(c.id).trim(),
          name: label,
          shortName: label,
          fase: String(c.fase || c.fase_kelas || "").trim(),
          tahun_ajaran: String(c.tahun_ajaran || DEFAULT_TAHUN_AJARAN).trim(),
          profile: null
        });
      });
    }

    const attFallbackClasses = safeReadJSON(ATT_FALLBACK_CLASSES_KEY, []);
    if (Array.isArray(attFallbackClasses)) {
      attFallbackClasses.forEach((c) => {
        if (!c || !c.id) return;
        const label = String(c.name || c.id).trim();
        pushItem({
          id: String(c.id).trim(),
          name: label,
          shortName: label,
          fase: String(c.fase || "").trim(),
          tahun_ajaran: DEFAULT_TAHUN_AJARAN,
          profile: null
        });
      });
    }

    if (list.length === 0) {
      list.push({
        id: DEFAULT_CLASS_ID,
        name: "Kelas Default",
        shortName: "Kelas Default",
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
    const profiles = getProfiles();
    const activeId = window.appState?.activeProfileId || localStorage.getItem(ACTIVE_PROFILE_KEY) || "";
    const p = found?.profile || profiles.find((x) => x.id === activeId) || profiles[0] || {};
    return {
      id: p.id || "",
      satuan_pendidikan: p.satuan_pendidikan || p.namaSekolah || p.schoolName || "Satuan Pendidikan",
      nama_kelas: p.nama_kelas || p.namaKelas || found?.shortName || "Kelas",
      fase: p.fase || p.fase_kelas || found?.fase || "",
      tahun_ajaran: p.tahun_ajaran || found?.tahun_ajaran || DEFAULT_TAHUN_AJARAN,
      kota: p.kota || p.tempat || (p.tempat_tanggal ? String(p.tempat_tanggal).split(",")[0].trim() : "Jakarta"),
      nama_penyusun: p.nama_penyusun || p.namaGuru || p.teacherName || "Guru / Wali Kelas",
      nip_penyusun: p.nip_penyusun || p.nipGuru || p.teacherNip || "-",
      nama_kepsek: p.nama_kepsek || p.namaKepsek || p.principalName || "Kepala Sekolah",
      nip_kepsek: p.nip_kepsek || p.nipKepsek || p.principalNip || "-"
    };
  }

  function getCurriculumStore() {
    const fromApi = window.EduPlanCurriculum?.getState?.();
    if (fromApi && typeof fromApi === "object" && (fromApi.calendars || fromApi.plans)) {
      return fromApi;
    }
    const raw = safeReadJSON(CURRICULUM_STORAGE_KEY, null);
    return raw && typeof raw === "object" ? raw : { calendars: {}, plans: {} };
  }

  function getCurriculumSubjects(classId) {
    const curr = getCurriculumStore();
    const direct = curr.plans?.[classId];
    if (Array.isArray(direct) && direct.length > 0) return direct;
    const keys = Object.keys(curr.plans || {});
    if (keys.length === 1 && Array.isArray(curr.plans[keys[0]])) {
      return curr.plans[keys[0]];
    }
    return [];
  }

  function getCurriculumMonthWeekCount(classId, monthNum) {
    const curr = getCurriculumStore();
    const cal = curr.calendars?.[classId];
    const m = cal?.months?.[String(monthNum)];
    if (m && Array.isArray(m.weeks) && m.weeks.length > 0) {
      return m.weeks.length;
    }
    const parsed = parseISODateLocal(uiState.selectedDate);
    const yr = parsed ? parsed.y : nowDate.getFullYear();
    const days = new Date(yr, monthNum, 0).getDate();
    let mondays = 0;
    for (let d = 1; d <= days; d += 1) {
      if (new Date(yr, monthNum - 1, d).getDay() === 1) mondays += 1;
    }
    return mondays >= 5 ? 5 : 4;
  }

  function estimateWeekIndexForDate(isoDate, classId) {
    const parsed = parseISODateLocal(isoDate);
    if (!parsed) return 1;
    const maxWeeks = getCurriculumMonthWeekCount(classId, parsed.m);
    const firstDow = new Date(parsed.y, parsed.m - 1, 1).getDay();
    const mondayOffset = firstDow === 0 ? 6 : firstDow - 1;
    const rawWeek = Math.floor((parsed.d - 1 + mondayOffset) / 7) + 1;
    return Math.min(Math.max(rawWeek, 1), maxWeeks);
  }

  function fetchCurriculumPlan(classId, isoDate, weekOverride = null) {
    const parsed = parseISODateLocal(isoDate);
    if (!parsed) {
      return {
        available: false,
        ok: false,
        week_index: 1,
        max_weeks: 4,
        year_month: "",
        calendar_status: null,
        calendar_status_label: "Tanggal tidak valid",
        is_effective: false,
        plans: [],
        summary_text: ""
      };
    }

    const yearMonth = `${parsed.y}-${String(parsed.m).padStart(2, "0")}`;
    const maxWeeks = getCurriculumMonthWeekCount(classId, parsed.m);
    const weekIdx = Number.isInteger(weekOverride) && weekOverride >= 1 && weekOverride <= 5
      ? Math.min(weekOverride, maxWeeks)
      : estimateWeekIndexForDate(isoDate, classId);

    const fn = window.getCurriculumPlanByWeek || window.EduPlanCurriculum?.getCurriculumPlanByWeek;
    if (typeof fn !== "function") {
      return {
        available: false,
        ok: false,
        week_index: weekIdx,
        max_weeks: maxWeeks,
        year_month: yearMonth,
        calendar_status: null,
        calendar_status_label: "Modul Kurikulum belum dimuat",
        is_effective: true,
        plans: [],
        summary_text: "Aktifkan curriculum.js untuk menarik rencana minggu otomatis."
      };
    }

    const res = fn(classId, yearMonth, weekIdx);
    return {
      available: true,
      ...res,
      week_index: weekIdx,
      max_weeks: maxWeeks
    };
  }

  function fetchAttendanceLive(classId, isoDate) {
    const fn = window.getAttendanceSummaryByDate || window.EduPlanAttendance?.getAttendanceSummaryByDate;
    if (typeof fn !== "function") {
      return { available: false, recorded: false, totalActive: 0, H: 0, S: 0, I: 0, A: 0, percentage: 0, absentDetails: [] };
    }
    try {
      const res = fn(classId, isoDate);
      if (!res || typeof res !== "object") {
        return { available: true, recorded: false, totalActive: 0, H: 0, S: 0, I: 0, A: 0, percentage: 0, absentDetails: [] };
      }
      return {
        available: true,
        recorded: Boolean(res.recorded),
        totalActive: Number(res.totalActive) || 0,
        H: Number(res.H) || 0,
        S: Number(res.S) || 0,
        I: Number(res.I) || 0,
        A: Number(res.A) || 0,
        percentage: Number(res.percentage) || 0,
        percentageFormatted: res.percentageFormatted || formatPercentID(res.percentage || 0),
        absentDetails: Array.isArray(res.absentDetails) ? res.absentDetails : []
      };
    } catch (err) {
      console.warn("Gagal membaca ringkasan absensi:", err);
      return { available: false, recorded: false, totalActive: 0, H: 0, S: 0, I: 0, A: 0, percentage: 0, absentDetails: [] };
    }
  }

  function getSavedModulDocs() {
    let rawDocs = [];
    if (Array.isArray(window.appState?.documents) && window.appState.documents.length > 0) {
      rawDocs = window.appState.documents;
    } else {
      for (const k of DOC_CANDIDATE_KEYS) {
        const val = safeReadJSON(k, null);
        if (Array.isArray(val) && val.length > 0) {
          rawDocs = val;
          break;
        }
      }
    }

    return rawDocs
      .filter((d) => d && typeof d === "object")
      .map((d) => {
        const id = String(d.id || d.doc_id || "").trim();
        const ident = d.data?.identitas || d.identitas || d.meta || d;
        const mapel = String(ident.mata_pelajaran || d.mata_pelajaran || d.mapel || "").trim();
        const topik = String(ident.topik_materi || ident.materi_pokok || ident.topik || d.topik || d.materi || "").trim();
        const judul = String(d.title || d.judul || (mapel && topik ? `${mapel} — ${topik}` : topik || mapel || "Modul Ajar")).trim();
        const tpId = String(d.tp_id || d.metadata?.tp_id || ident.tp_id || "").trim();
        const tpKode = String(d.tp_kode || d.kode_tp || d.metadata?.tp_kode || ident.tp_kode || "").trim();
        const meetings = Array.isArray(d.data?.pengalaman_belajar) ? d.data.pengalaman_belajar : [];
        return { id, label: judul, mapel, topik, tp_id: tpId, tp_kode: tpKode, meetings };
      })
      .filter((d) => d.id);
  }

  function findMatchingModulDoc(modulDocs, { modul_doc_id = "", tp_id = "", kode_tp = "", mata_pelajaran = "", materi_pokok = "" }) {
    if (modul_doc_id) {
      const byId = modulDocs.find((d) => d.id === modul_doc_id);
      if (byId) return byId;
    }
    if (tp_id) {
      const byTpId = modulDocs.find((d) => d.tp_id && d.tp_id === tp_id);
      if (byTpId) return byTpId;
    }
    if (kode_tp) {
      const normKode = kode_tp.trim().toLowerCase();
      const normMapel = String(mata_pelajaran || "").trim().toLowerCase();
      const byKode = modulDocs.find((d) => {
        const dKode = String(d.tp_kode || "").trim().toLowerCase();
        const dMapel = String(d.mapel || "").trim().toLowerCase();
        if (!dKode || dKode !== normKode) return false;
        return !normMapel || !dMapel || dMapel === normMapel;
      });
      if (byKode) return byKode;
    }
    if (mata_pelajaran && materi_pokok) {
      const normMapel = mata_pelajaran.trim().toLowerCase();
      const normMateri = materi_pokok.trim().toLowerCase();
      const byTitle = modulDocs.find((d) => {
        return d.mapel.toLowerCase() === normMapel && d.topik.toLowerCase() === normMateri;
      });
      if (byTitle) return byTitle;
    }
    return null;
  }

  function formatMeetingActivityText(meeting) {
    if (!meeting) return "";
    const parts = [];
    if (meeting.tujuan_pertemuan && meeting.tujuan_pertemuan.trim()) {
      parts.push(`Tujuan: ${meeting.tujuan_pertemuan.trim()}`);
    }
    if (meeting.kegiatan_awal && meeting.kegiatan_awal.trim()) {
      parts.push(`Awal: ${meeting.kegiatan_awal.trim()}`);
    }
    if (meeting.kegiatan_inti && meeting.kegiatan_inti.trim()) {
      parts.push(`Inti (Memahami–Mengaplikasi–Merefleksi): ${meeting.kegiatan_inti.trim()}`);
    }
    if (meeting.kegiatan_penutup && meeting.kegiatan_penutup.trim()) {
      parts.push(`Penutup: ${meeting.kegiatan_penutup.trim()}`);
    }
    return parts.join("\n\n");
  }

  // =========================================================================
  // 4. STORE JURNAL HARIAN (localStorage: eduplan_journal_v1)
  // =========================================================================
  function loadStore() {
    const raw = safeReadJSON(STORAGE_KEY, null);
    if (!raw || typeof raw !== "object") {
      return {
        version: 1,
        activeClassId: "",
        weeklySplits: {},
        entries: {}
      };
    }
    return {
      version: 1,
      activeClassId: String(raw.activeClassId || ""),
      weeklySplits: raw.weeklySplits && typeof raw.weeklySplits === "object" ? raw.weeklySplits : {},
      entries: raw.entries && typeof raw.entries === "object" ? raw.entries : {}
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

  function getActiveClassId() {
    const classes = getClasses();
    const preferredProfile = window.appState?.activeProfileId || localStorage.getItem(ACTIVE_PROFILE_KEY) || "";
    const attLast = localStorage.getItem(ATT_LAST_CLASS_KEY) || "";

    if (store.activeClassId && classes.some((c) => c.id === store.activeClassId)) {
      return store.activeClassId;
    }
    if (preferredProfile && classes.some((c) => c.id === preferredProfile)) {
      store.activeClassId = preferredProfile;
      return preferredProfile;
    }
    if (attLast && classes.some((c) => c.id === attLast)) {
      store.activeClassId = attLast;
      return attLast;
    }
    store.activeClassId = classes[0].id;
    return store.activeClassId;
  }

  function getSplitKey(classId, yearMonth, weekIdx, subjectName, kodeTp) {
    const s = String(subjectName || "").trim().toLowerCase();
    const k = String(kodeTp || "").trim().toLowerCase();
    return `${classId}__${yearMonth}__W${weekIdx}__${s}__${k}`;
  }

  function getWeeklySplitPattern(classId, yearMonth, weekIdx, subjectName, kodeTp) {
    const key = getSplitKey(classId, yearMonth, weekIdx, subjectName, kodeTp);
    const arr = store.weeklySplits?.[key];
    return Array.isArray(arr) && arr.length > 0 ? arr : null;
  }

  function setWeeklySplitPattern(classId, yearMonth, weekIdx, subjectName, kodeTp, jpArray) {
    if (!store.weeklySplits || typeof store.weeklySplits !== "object") store.weeklySplits = {};
    const key = getSplitKey(classId, yearMonth, weekIdx, subjectName, kodeTp);
    store.weeklySplits[key] = jpArray;
    saveStoreNow();
  }

  function getWeeklyProgressForTp(classId, yearMonth, weekIdx, subjectName, kodeTp) {
    const targetSubj = String(subjectName || "").trim().toLowerCase();
    const targetKode = String(kodeTp || "").trim().toLowerCase();
    const map = store.entries?.[classId] || {};
    let recordedJp = 0;
    const completedMeetings = new Set();

    Object.values(map).forEach((e) => {
      if (!e || !e.date) return;
      const eYm = String(e.date).slice(0, 7);
      const eWeek = e.week_override || estimateWeekIndexForDate(e.date, classId);
      if (eYm !== yearMonth || Number(eWeek) !== Number(weekIdx)) return;

      (e.sessions || []).forEach((s) => {
        const sSubj = String(s.mata_pelajaran || "").trim().toLowerCase();
        const sKode = String(s.kode_tp || "").trim().toLowerCase();
        if (targetSubj && sSubj !== targetSubj) return;
        if (targetKode && sKode !== targetKode) return;
        recordedJp += Math.max(0, Number(s.alokasi_jp) || 0);
        if (Number(s.pertemuan_ke) > 0) completedMeetings.add(Number(s.pertemuan_ke));
      });
    });

    return { recordedJp, completedMeetings: [...completedMeetings].sort((a, b) => a - b) };
  }

  function createEmptySession(prefill = {}) {
    return {
      id: genId("ses"),
      jam_ke: String(prefill.jam_ke || "").trim(),
      pertemuan_ke: Number(prefill.pertemuan_ke) || 1,
      alokasi_jp: Math.max(0, Number(prefill.alokasi_jp) || 2),
      subject_id: String(prefill.subject_id || "").trim(),
      mata_pelajaran: String(prefill.mata_pelajaran || "").trim(),
      tp_id: String(prefill.tp_id || "").trim(),
      kode_tp: String(prefill.kode_tp || "").trim(),
      materi_pokok: String(prefill.materi_pokok || "").trim(),
      tujuan_pembelajaran: String(prefill.tujuan_pembelajaran || "").trim(),
      modul_doc_id: String(prefill.modul_doc_id || "").trim(),
      kegiatan: String(prefill.kegiatan || "").trim(),
      media_sumber: String(prefill.media_sumber || "").trim(),
      ketercapaian: ACHIEVEMENT_META[prefill.ketercapaian] ? prefill.ketercapaian : "tercapai",
      refleksi: String(prefill.refleksi || "").trim(),
      tindak_lanjut: String(prefill.tindak_lanjut || "").trim()
    };
  }

  function createEmptyEntry(isoDate, classId) {
    const plan = fetchCurriculumPlan(classId, isoDate, null);
    const defaultDayType =
      plan.calendar_status === "pts" ? "pts"
      : plan.calendar_status === "pas" ? "pas"
      : plan.calendar_status === "libur" ? "libur"
      : "kbm";

    const liveAtt = fetchAttendanceLive(classId, isoDate);
    const initialSnapshot = liveAtt.recorded
      ? {
          H: liveAtt.H,
          S: liveAtt.S,
          I: liveAtt.I,
          A: liveAtt.A,
          total: liveAtt.totalActive,
          percentage: liveAtt.percentage,
          recorded: true,
          source: "attendance",
          synced_at: new Date().toISOString()
        }
      : {
          H: 0,
          S: 0,
          I: 0,
          A: 0,
          total: 0,
          percentage: 0,
          recorded: false,
          source: "manual",
          synced_at: ""
        };

    return {
      date: isoDate,
      week_override: plan.week_index,
      calendar_status: plan.calendar_status || "efektif",
      day_type: defaultDayType,
      attendance_snapshot: initialSnapshot,
      general_note: "",
      sessions: [],
      updated_at: new Date().toISOString()
    };
  }

  function getStoredEntry(classId, isoDate) {
    return store.entries?.[classId]?.[isoDate] || null;
  }

  function ensureEntryForEdit(classId, isoDate) {
    if (!store.entries[classId]) store.entries[classId] = {};
    if (!store.entries[classId][isoDate]) {
      store.entries[classId][isoDate] = createEmptyEntry(isoDate, classId);
    }
    const entry = store.entries[classId][isoDate];
    if (!Array.isArray(entry.sessions)) entry.sessions = [];
    if (!entry.attendance_snapshot || typeof entry.attendance_snapshot !== "object") {
      entry.attendance_snapshot = { H: 0, S: 0, I: 0, A: 0, total: 0, percentage: 0, recorded: false, source: "manual", synced_at: "" };
    }
    return entry;
  }

  function getEntriesByClass(classId = getActiveClassId()) {
    const map = store.entries?.[classId] || {};
    return Object.values(map)
      .filter((e) => e && e.date)
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  }

  function getEntryTotalJp(entry) {
    return (entry?.sessions || []).reduce((sum, s) => sum + (Number(s.alokasi_jp) || 0), 0);
  }

  function calcAttendanceSnapshotPct(snap) {
    const H = Math.max(0, Number(snap?.H) || 0);
    const S = Math.max(0, Number(snap?.S) || 0);
    const I = Math.max(0, Number(snap?.I) || 0);
    const A = Math.max(0, Number(snap?.A) || 0);
    const total = H + S + I + A;
    const pct = total > 0 ? Number(((H / total) * 100).toFixed(1)) : 0;
    return { H, S, I, A, total, percentage: pct };
  }

  function getRealizedJpBySubject(classId, semesterFilter = null, monthFilter = null, tahunAjaran = null) {
    const map = {};
    const entries = getEntriesByClass(classId);

    let startYear = null;
    if (tahunAjaran) startYear = parseStartYear(tahunAjaran);

    entries.forEach((entry) => {
      const parsed = parseISODateLocal(entry.date);
      if (!parsed) return;
      const sem = parsed.m >= 7 ? 1 : 2;
      const ym = `${parsed.y}-${String(parsed.m).padStart(2, "0")}`;

      if (monthFilter && monthFilter !== "all" && ym !== monthFilter) return;
      if (semesterFilter && semesterFilter !== "all" && sem !== Number(semesterFilter)) return;
      if (startYear) {
        const expectedYear = sem === 1 ? startYear : startYear + 1;
        if (parsed.y !== expectedYear) return;
      }

      (entry.sessions || []).forEach((ses) => {
        const name = String(ses.mata_pelajaran || "").trim();
        if (!name) return;
        const key = name.toLowerCase();
        if (!map[key]) {
          map[key] = { mata_pelajaran: name, jp: 0, sessions: 0 };
        }
        map[key].jp += Math.max(0, Number(ses.alokasi_jp) || 0);
        map[key].sessions += 1;
      });
    });

    return map;
  }

  function buildProgressComparisonRows(classId, semesterFilter = "all", monthFilter = "all", tahunAjaran = null) {
    const subjects = getCurriculumSubjects(classId);
    const realizedMap = getRealizedJpBySubject(classId, semesterFilter, monthFilter, tahunAjaran);
    const rows = [];
    const seen = new Set();

    subjects.forEach((subj) => {
      const name = String(subj.mata_pelajaran || "").trim();
      if (!name) return;
      const key = name.toLowerCase();
      seen.add(key);

      const tpList = Array.isArray(subj.daftar_tp_atp) ? subj.daftar_tp_atp : [];
      const targetJp = tpList
        .filter((tp) => semesterFilter === "all" || Number(tp.semester) === Number(semesterFilter))
        .reduce((sum, tp) => sum + (Number(tp.alokasi_jp) || 0), 0);

      const real = realizedMap[key] || { jp: 0, sessions: 0 };
      const pct = targetJp > 0 ? Number(((real.jp / targetJp) * 100).toFixed(1)) : 0;
      rows.push({
        mata_pelajaran: name,
        target_jp: targetJp,
        realized_jp: real.jp,
        sessions: real.sessions,
        remaining_jp: targetJp - real.jp,
        pct
      });
    });

    Object.entries(realizedMap).forEach(([key, val]) => {
      if (seen.has(key)) return;
      rows.push({
        mata_pelajaran: val.mata_pelajaran,
        target_jp: 0,
        realized_jp: val.jp,
        sessions: val.sessions,
        remaining_jp: -val.jp,
        pct: 0
      });
    });

    return rows.sort((a, b) => a.mata_pelajaran.localeCompare(b.mata_pelajaran, "id"));
  }

  function updateSaveStatusLabel(text) {
    const el = document.getElementById("jrnSaveStatus");
    if (!el) return;
    el.textContent = text;
  }

  function touchEntrySaved(entry) {
    entry.updated_at = new Date().toISOString();
    const t = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
    updateSaveStatusLabel(`Tersimpan otomatis (${t})`);
  }

  // =========================================================================
  // 5. RENDERING ANTARMUKA UTAMA (#viewJournal)
  // =========================================================================
  function getMountContainer() {
    let el = document.getElementById("viewJournal");
    if (!el) {
      el = document.createElement("div");
      el.id = "viewJournal";
      el.className = "hidden min-h-screen flex-col bg-slate-100";
      document.body.appendChild(el);
    }
    return el;
  }

  function renderShell() {
    ensurePrintStyles();
    const container = getMountContainer();
    const classes = getClasses();
    const classId = getActiveClassId();
    const hasCurriculum = Boolean(document.getElementById("viewCurriculum")) || Boolean(window.EduPlanCurriculum);
    const hasAttendance = Boolean(document.getElementById("viewAttendance")) || Boolean(window.EduPlanAttendance);

    const tabBtnClass = (key) =>
      uiState.activeTab === key
        ? "px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold bg-amber-600 text-white shadow-sm transition"
        : "px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition";

    container.innerHTML = `
      <header class="jrn-no-print bg-white border-b border-slate-200 sticky top-0 z-20">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <div class="flex items-center gap-2">
              <span class="bg-amber-600 text-white text-[11px] font-bold px-2.5 py-0.5 rounded-full">TAHAP 3</span>
              <span class="text-xs font-medium text-slate-500">Sinkron Promes, Modul Ajar (Per Pertemuan) &amp; Rekap Absensi</span>
            </div>
            <h1 class="text-xl font-bold text-slate-900 mt-0.5">Jurnal Harian Guru</h1>
          </div>

          <div class="flex flex-wrap items-center gap-2.5">
            <nav aria-label="Navigasi Utama Modul" class="flex flex-wrap items-center bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button type="button" data-jrn-nav="modul" class="px-3 py-1.5 text-xs font-semibold rounded-lg text-slate-600 hover:text-slate-900 transition">
                📘 Modul Ajar
              </button>
              ${hasCurriculum ? `
              <button type="button" data-jrn-nav="curriculum" class="px-3 py-1.5 text-xs font-semibold rounded-lg text-slate-600 hover:text-slate-900 transition">
                📅 Kurikulum
              </button>` : ""}
              <button type="button" data-jrn-nav="journal" class="px-3 py-1.5 text-xs font-bold rounded-lg bg-white text-amber-700 shadow-sm transition">
                📓 Jurnal
              </button>
              ${hasAttendance ? `
              <button type="button" data-jrn-nav="attendance" class="px-3 py-1.5 text-xs font-semibold rounded-lg text-slate-600 hover:text-slate-900 transition">
                📊 Rekap Absensi
              </button>` : ""}
            </nav>
            <button type="button" data-jrn-nav="modul" class="px-3.5 py-2 text-xs font-semibold bg-slate-100 text-slate-700 rounded-xl hover:bg-slate-200 transition">
              &larr; Dashboard
            </button>
          </div>
        </div>
      </header>

      <main class="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex-1 space-y-5">
        <section class="jrn-no-print bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div class="flex flex-wrap items-center gap-2.5">
            <label for="jrnClassSelect" class="text-xs font-bold text-slate-600">Kelas Aktif:</label>
            <select id="jrnClassSelect" class="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs sm:text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500">
              ${classes.map((c) => `<option value="${escapeHtml(c.id)}" ${c.id === classId ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("")}
            </select>
            <span id="jrnSaveStatus" class="text-[11px] font-semibold text-slate-500 px-2.5 py-1 rounded-full bg-slate-100">Siap mencatat</span>
          </div>

          <div role="tablist" aria-label="Sub-tab Jurnal Harian" class="flex flex-wrap items-center gap-1.5">
            <button type="button" role="tab" data-jrn-tab="input" class="${tabBtnClass("input")}">1. Input Harian</button>
            <button type="button" role="tab" data-jrn-tab="history" class="${tabBtnClass("history")}">2. Riwayat &amp; Progres</button>
            <button type="button" role="tab" data-jrn-tab="recap" class="${tabBtnClass("recap")}">3. Rekap &amp; Ekspor</button>
          </div>
        </section>

        <div id="jrnTabContent" class="space-y-5"></div>
      </main>
    `;

    bindShellEvents(container);
    renderActiveSubTab();
  }

  function bindShellEvents(container) {
    container.querySelectorAll("[data-jrn-nav]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.jrnNav;
        if (target === "journal") return;
        if (typeof window.switchTopModule === "function") {
          window.switchTopModule(target);
        } else if (typeof window.showView === "function") {
          window.showView(target === "modul" ? "dashboard" : target);
        }
      });
    });

    container.querySelectorAll("[data-jrn-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        uiState.activeTab = btn.dataset.jrnTab;
        renderShell();
      });
    });

    container.querySelector("#jrnClassSelect")?.addEventListener("change", (e) => {
      store.activeClassId = e.target.value;
      uiState.showLocalAbsentDetails = false;
      saveStoreNow();
      renderShell();
    });
  }

  function renderActiveSubTab() {
    const content = document.getElementById("jrnTabContent");
    if (!content) return;
    if (uiState.activeTab === "input") renderInputTab(content);
    else if (uiState.activeTab === "history") renderHistoryTab(content);
    else if (uiState.activeTab === "recap") renderRecapTab(content);
  }

  // =========================================================================
  // 6. SUB-TAB 1: INPUT JURNAL HARIAN (PER PERTEMUAN + PELACAKAN SISA JP)
  // =========================================================================
  function renderInputTab(root) {
    const classId = getActiveClassId();
    const dateStr = uiState.selectedDate;
    const storedEntry = getStoredEntry(classId, dateStr);
    const entry = storedEntry || createEmptyEntry(dateStr, classId);
    const plan = fetchCurriculumPlan(classId, dateStr, entry.week_override);
    const liveAtt = fetchAttendanceLive(classId, dateStr);
    const subjects = getCurriculumSubjects(classId);
    const modulDocs = getSavedModulDocs();

    const snap = entry.attendance_snapshot || { H: 0, S: 0, I: 0, A: 0, total: 0, percentage: 0, recorded: false, source: "manual" };
    const snapCalc = calcAttendanceSnapshotPct(snap);

    const calBadge = plan.calendar_status && CALENDAR_STATUS_BADGE[plan.calendar_status]
      ? CALENDAR_STATUS_BADGE[plan.calendar_status]
      : { label: plan.calendar_status_label || "Belum diatur", cls: "bg-slate-100 text-slate-700 border-slate-200" };

    const attStatusBadge = (() => {
      if (!liveAtt.available) {
        return `<span class="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">Modul Absensi tidak aktif (input manual)</span>`;
      }
      if (snap.source === "attendance" && snap.recorded) {
        return `<span class="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">✓ Tersinkron dari Rekap Absensi</span>`;
      }
      if (liveAtt.recorded) {
        return `<span class="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200">Data Rekap Absensi tersedia — klik Tarik</span>`;
      }
      if (liveAtt.totalActive > 0) {
        return `<span class="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">Belum diabsen di Rekap Absensi (default ${liveAtt.totalActive} hadir)</span>`;
      }
      return `<span class="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">Daftar murid kosong — input manual</span>`;
    })();

    const weekOptions = [1, 2, 3, 4, 5].map((w) => {
      const disabled = w > (plan.max_weeks || 5);
      return `<option value="${w}" ${plan.week_index === w ? "selected" : ""} ${disabled ? "disabled" : ""}>Minggu ke-${w}${disabled ? " (di luar kalender)" : ""}</option>`;
    }).join("");

    const plansHtml = (() => {
      if (!plan.available) {
        return `<div class="text-xs text-slate-500">Modul Kurikulum belum aktif. Anda tetap bisa mengisi sesi secara manual.</div>`;
      }
      if (plan.calendar_status && plan.calendar_status !== "efektif") {
        return `
          <div class="rounded-xl border p-3 text-xs ${calBadge.cls}">
            <strong>Pengingat Kalender Akademik (${escapeHtml(plan.month_name)} Minggu ke-${plan.week_index}):</strong>
            Minggu ini ditandai <strong>${escapeHtml(plan.calendar_status_label)}</strong>. Anda tetap bisa mencatat jurnal kegiatan ujian, MPLS, atau kegiatan non-KBM di bawah.
          </div>`;
      }
      if (!Array.isArray(plan.plans) || plan.plans.length === 0) {
        return `<div class="text-xs text-slate-500">Minggu efektif, namun belum ada jadwal TP di Promes untuk <strong>${escapeHtml(plan.month_name || "")} Minggu ke-${plan.week_index}</strong>. Isi manual atau pilih TP dari daftar.</div>`;
      }
      return `
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          ${plan.plans.map((p, i) => {
            const matchedDoc = findMatchingModulDoc(modulDocs, {
              tp_id: p.tp_id,
              kode_tp: p.kode_tp,
              mata_pelajaran: p.mata_pelajaran,
              materi_pokok: p.materi_pokok
            });
            const prog = getWeeklyProgressForTp(classId, plan.year_month, plan.week_index, p.mata_pelajaran, p.kode_tp);
            const totalWeekJp = Math.max(0, Number(p.jp_minggu_ini) || 0);
            const sisaJp = Math.max(0, totalWeekJp - prog.recordedJp);
            const pct = totalWeekJp > 0 ? Math.min(100, Math.round((prog.recordedJp / totalWeekJp) * 100)) : 0;
            const splitPattern = getWeeklySplitPattern(classId, plan.year_month, plan.week_index, p.mata_pelajaran, p.kode_tp);

            return `
              <div class="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 flex flex-col justify-between gap-2.5">
                <div class="space-y-1">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[11px] font-extrabold text-indigo-800">${escapeHtml(p.mata_pelajaran)}</span>
                    <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-indigo-200 text-indigo-700">${escapeHtml(p.kode_tp)} &bull; ${totalWeekJp} JP/mgg</span>
                  </div>
                  <div class="text-xs font-semibold text-slate-900">${escapeHtml(p.materi_pokok)}</div>
                  <div class="text-[11px] text-slate-600 line-clamp-2">${escapeHtml(p.tujuan_pembelajaran)}</div>

                  <!-- Status Modul Ajar & Progres Sisa JP Mingguan -->
                  <div class="pt-1.5 space-y-1">
                    <div class="flex items-center justify-between text-[10px] font-semibold">
                      <span class="${matchedDoc ? "text-emerald-700" : "text-amber-700"}">
                        ${matchedDoc ? `✓ Modul: ${matchedDoc.meetings.length} Pertemuan` : "⚠ Modul Ajar belum dibuat"}
                      </span>
                      <span class="${sisaJp === 0 && totalWeekJp > 0 ? "text-emerald-700 font-bold" : "text-indigo-800 font-bold"}">
                        ${prog.recordedJp} / ${totalWeekJp} JP (Sisa ${sisaJp} JP)
                      </span>
                    </div>
                    <div class="w-full h-1.5 rounded-full bg-white border border-indigo-100 overflow-hidden">
                      <div class="h-full ${sisaJp === 0 && totalWeekJp > 0 ? "bg-emerald-500" : "bg-indigo-600"}" style="width: ${pct}%"></div>
                    </div>
                    ${splitPattern && !matchedDoc ? `<div class="text-[10px] text-slate-500">Pola minggu ini: <strong>${splitPattern.map((jp, idx) => `P${idx + 1} (${jp} JP)`).join(" + ")}</strong></div>` : ""}
                  </div>
                </div>

                <div class="space-y-1.5">
                  ${!matchedDoc ? `
                  <div class="flex flex-wrap items-center gap-1">
                    <span class="text-[10px] font-bold text-slate-500 mr-0.5">Pecah:</span>
                    ${Object.keys(QUICK_SPLIT_PATTERNS).map((key) => `
                      <button type="button" data-jrn-split-plan="${i}" data-split-key="${key}" class="px-1.5 py-0.5 rounded bg-white border border-slate-300 text-[10px] font-bold text-slate-700 hover:bg-amber-50 hover:border-amber-400 transition">
                        ${key}
                      </button>`).join("")}
                  </div>` : ""}
                  <button type="button" data-jrn-add-plan="${i}" class="w-full py-1.5 px-2.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold hover:bg-indigo-700 transition">
                    + Masukkan Pertemuan ke Sesi
                  </button>
                </div>
              </div>`;
          }).join("")}
        </div>`;
    })();

    const localAbsentPanel = (() => {
      if (!uiState.showLocalAbsentDetails || !liveAtt.recorded || liveAtt.absentDetails.length === 0) return "";
      return `
        <div class="mt-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
          <div class="flex items-center justify-between gap-2 mb-1.5">
            <span class="text-[11px] font-bold text-amber-900">Pratinjau Lokal Murid Tidak Hadir (${liveAtt.absentDetails.length} murid — tidak disimpan di jurnal)</span>
            <button type="button" id="jrnCloseAbsentPreview" class="text-[11px] font-bold text-amber-800 hover:underline">Tutup</button>
          </div>
          <div class="flex flex-wrap gap-1.5">
            ${liveAtt.absentDetails.map((d) => {
              const cls = d.status === "S" ? "bg-amber-100 text-amber-900" : d.status === "I" ? "bg-sky-100 text-sky-900" : "bg-rose-100 text-rose-900";
              return `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-md ${cls}">${escapeHtml(d.absen_no ? `${d.absen_no}. ` : "")}${escapeHtml(d.name)} (${escapeHtml(d.status)})${d.note ? ` — ${escapeHtml(d.note)}` : ""}</span>`;
            }).join("")}
          </div>
        </div>`;
    })();

    const allTpChoices = [];
    subjects.forEach((subj) => {
      (subj.daftar_tp_atp || []).forEach((tp) => {
        allTpChoices.push({
          subject_id: subj.id,
          mata_pelajaran: subj.mata_pelajaran,
          tp_id: tp.id || "",
          kode_tp: tp.kode_tp,
          materi_pokok: tp.materi_pokok,
          tujuan_pembelajaran: tp.tujuan_pembelajaran,
          alokasi_jp: tp.alokasi_jp,
          semester: tp.semester
        });
      });
    });

    const subjectDatalist = subjects.map((s) => `<option value="${escapeHtml(s.mata_pelajaran)}"></option>`).join("");

    const sessionsHtml = entry.sessions.length > 0
      ? entry.sessions.map((ses, idx) => {
          const achMeta = ACHIEVEMENT_META[ses.ketercapaian] || ACHIEVEMENT_META.tercapai;
          const matchedDoc = findMatchingModulDoc(modulDocs, {
            modul_doc_id: ses.modul_doc_id,
            tp_id: ses.tp_id,
            kode_tp: ses.kode_tp,
            mata_pelajaran: ses.mata_pelajaran,
            materi_pokok: ses.materi_pokok
          });
          const canOpenModul = Boolean((ses.modul_doc_id || matchedDoc?.id) && (typeof window.openDocumentInEditor === "function" || typeof window.openEditor === "function" || typeof window.editDocument === "function"));

          // Cari rencana Promes minggu ini untuk indikator sisa JP
          const matchedWeekPlan = (plan.plans || []).find((p) => {
            const sameSubj = String(p.mata_pelajaran || "").trim().toLowerCase() === String(ses.mata_pelajaran || "").trim().toLowerCase();
            const sameKode = !ses.kode_tp || String(p.kode_tp || "").trim().toLowerCase() === String(ses.kode_tp || "").trim().toLowerCase();
            return sameSubj && sameKode;
          });
          const splitPattern = getWeeklySplitPattern(classId, plan.year_month, plan.week_index, ses.mata_pelajaran, ses.kode_tp);
          const weeklyProg = ses.mata_pelajaran
            ? getWeeklyProgressForTp(classId, plan.year_month, plan.week_index, ses.mata_pelajaran, ses.kode_tp)
            : null;
          const weekTotalJp = matchedWeekPlan ? Number(matchedWeekPlan.jp_minggu_ini) || 0 : 0;

          // Susun opsi dropdown Pilih Pertemuan
          let meetingOptionsHtml = "";
          if (matchedDoc && matchedDoc.meetings.length > 0) {
            meetingOptionsHtml = matchedDoc.meetings.map((m, mi) => {
              const pNo = Number(m.pertemuan_ke) || (mi + 1);
              const mJp = parseJpNumber(m.alokasi_waktu, 2);
              const done = weeklyProg?.completedMeetings?.includes(pNo);
              return `<option value="${pNo}" ${Number(ses.pertemuan_ke) === pNo ? "selected" : ""}>Pertemuan ${pNo} (${mJp} JP)${done ? " ✓" : ""}</option>`;
            }).join("");
          } else if (splitPattern && splitPattern.length > 0) {
            meetingOptionsHtml = splitPattern.map((jpVal, mi) => {
              const pNo = mi + 1;
              const done = weeklyProg?.completedMeetings?.includes(pNo);
              return `<option value="${pNo}" ${Number(ses.pertemuan_ke) === pNo ? "selected" : ""}>Pertemuan ${pNo} (${jpVal} JP)${done ? " ✓" : ""}</option>`;
            }).join("");
          } else {
            meetingOptionsHtml = [1, 2, 3, 4, 5, 6].map((pNo) => {
              const done = weeklyProg?.completedMeetings?.includes(pNo);
              return `<option value="${pNo}" ${Number(ses.pertemuan_ke) === pNo ? "selected" : ""}>Pertemuan ${pNo}${done ? " ✓" : ""}</option>`;
            }).join("");
          }

          return `
            <article class="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3" data-ses-card="${idx}">
              <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-extrabold">Sesi ${idx + 1}</span>
                  <span class="text-xs font-bold px-2 py-0.5 rounded-full border ${achMeta.badgeCls}" data-ses-badge="${idx}">${escapeHtml(achMeta.label)}</span>
                  ${weekTotalJp > 0 && weeklyProg ? `
                    <span class="text-[11px] font-semibold px-2 py-0.5 rounded-full border ${weeklyProg.recordedJp >= weekTotalJp ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-indigo-50 text-indigo-800 border-indigo-200"}">
                      Progres minggu ini: ${weeklyProg.recordedJp} / ${weekTotalJp} JP (Sisa ${Math.max(0, weekTotalJp - weeklyProg.recordedJp)} JP)
                    </span>` : ""}
                </div>
                <div class="flex flex-wrap items-center gap-1.5">
                  <button type="button" data-ses-action="up" data-idx="${idx}" ${idx === 0 ? "disabled" : ""} class="px-2 py-1 rounded-lg border border-slate-300 text-[11px] font-bold hover:bg-slate-100 disabled:opacity-40">&uarr;</button>
                  <button type="button" data-ses-action="down" data-idx="${idx}" ${idx === entry.sessions.length - 1 ? "disabled" : ""} class="px-2 py-1 rounded-lg border border-slate-300 text-[11px] font-bold hover:bg-slate-100 disabled:opacity-40">&darr;</button>
                  <button type="button" data-ses-action="dup" data-idx="${idx}" class="px-2.5 py-1 rounded-lg border border-slate-300 text-[11px] font-semibold text-slate-700 hover:bg-slate-100">Duplikat</button>
                  <button type="button" data-ses-action="del" data-idx="${idx}" class="px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 text-[11px] font-semibold text-rose-700 hover:bg-rose-100">Hapus</button>
                </div>
              </div>

              ${allTpChoices.length > 0 ? `
              <div class="flex flex-col sm:flex-row sm:items-center gap-2 bg-slate-50 rounded-xl px-3 py-2 border border-slate-200">
                <label class="text-[11px] font-bold text-slate-600 whitespace-nowrap">Pilih Cepat dari TP/ATP:</label>
                <select data-ses-pick-tp="${idx}" class="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500">
                  <option value="">-- Pilih TP untuk mengisi otomatis --</option>
                  ${allTpChoices.map((tp, ti) => `<option value="${ti}">[Sem ${tp.semester}] ${escapeHtml(tp.mata_pelajaran)} · ${escapeHtml(tp.kode_tp)} — ${escapeHtml(tp.materi_pokok)}</option>`).join("")}
                </select>
              </div>` : ""}

              <!-- BARIS KONTROL PERTEMUAN & ALOKASI JP HARI INI + FALLBACK PECAH MINGGU -->
              <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 bg-indigo-50/50 border border-indigo-100 rounded-xl px-3 py-2.5">
                <div class="flex flex-wrap items-center gap-2.5">
                  <div class="flex items-center gap-1.5">
                    <label class="text-[11px] font-bold text-indigo-900 whitespace-nowrap">Pilih Pertemuan:</label>
                    <select data-ses-idx="${idx}" data-ses-field="pertemuan_ke" class="rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-xs font-bold text-indigo-900 focus:outline-none focus:ring-2 focus:ring-indigo-500">
                      ${meetingOptionsHtml}
                    </select>
                  </div>
                  <div class="flex items-center gap-1.5">
                    <label class="text-[11px] font-bold text-indigo-900 whitespace-nowrap">Alokasi JP Hari Ini:</label>
                    <input type="number" min="1" max="12" data-ses-idx="${idx}" data-ses-field="alokasi_jp" value="${escapeHtml(ses.alokasi_jp)}" class="w-16 rounded-lg border border-indigo-300 bg-white px-2 py-1 text-xs font-extrabold text-center text-indigo-900 focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                    <span class="text-[11px] font-bold text-indigo-800">JP</span>
                  </div>
                </div>

                <div class="flex flex-wrap items-center gap-1.5">
                  ${matchedDoc
                    ? `<span class="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">Tersambung Modul: ${escapeHtml(matchedDoc.meetings.length)} pertemuan</span>`
                    : `
                      <span class="text-[10px] font-bold text-amber-800">Pecah Minggu Ini:</span>
                      <button type="button" data-ses-split="${idx}" data-split-key="2+3" class="px-2 py-0.5 rounded bg-white border border-amber-300 text-[10px] font-bold text-amber-900 hover:bg-amber-50">2+3 JP</button>
                      <button type="button" data-ses-split="${idx}" data-split-key="3+3" class="px-2 py-0.5 rounded bg-white border border-amber-300 text-[10px] font-bold text-amber-900 hover:bg-amber-50">3+3 JP</button>
                      <button type="button" data-ses-split="${idx}" data-split-key="2+2+2" class="px-2 py-0.5 rounded bg-white border border-amber-300 text-[10px] font-bold text-amber-900 hover:bg-amber-50">2+2+2 JP</button>
                    `}
                </div>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">Jam Ke- / Waktu</label>
                  <input type="text" data-ses-idx="${idx}" data-ses-field="jam_ke" value="${escapeHtml(ses.jam_ke)}" placeholder="mis. 1-2 (07.00-08.10)" class="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500" />
                </div>
                <div class="lg:col-span-2">
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">Mata Pelajaran</label>
                  <input type="text" list="jrnSubjectDatalist" data-ses-idx="${idx}" data-ses-field="mata_pelajaran" value="${escapeHtml(ses.mata_pelajaran)}" placeholder="Contoh: IPAS / Matematika" class="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-amber-500" />
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">Kode TP</label>
                  <input type="text" data-ses-idx="${idx}" data-ses-field="kode_tp" value="${escapeHtml(ses.kode_tp)}" placeholder="mis. TP 1.1" class="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-bold text-indigo-800 focus:outline-none focus:ring-2 focus:ring-amber-500" />
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">Ketercapaian</label>
                  <select data-ses-idx="${idx}" data-ses-field="ketercapaian" class="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-amber-500">
                    <option value="tercapai" ${ses.ketercapaian === "tercapai" ? "selected" : ""}>Tercapai</option>
                    <option value="sebagian" ${ses.ketercapaian === "sebagian" ? "selected" : ""}>Sebagian</option>
                    <option value="perlu_tindak_lanjut" ${ses.ketercapaian === "perlu_tindak_lanjut" ? "selected" : ""}>Perlu Tindak Lanjut</option>
                  </select>
                </div>
              </div>

              <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">Materi Pokok / Topik</label>
                  <input type="text" data-ses-idx="${idx}" data-ses-field="materi_pokok" value="${escapeHtml(ses.materi_pokok)}" placeholder="Tuliskan materi pokok hari ini..." class="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-amber-500" />
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">Media / Sumber Belajar</label>
                  <input type="text" data-ses-idx="${idx}" data-ses-field="media_sumber" value="${escapeHtml(ses.media_sumber)}" placeholder="mis. Buku paket, LKPD, proyektor, alat peraga" class="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500" />
                </div>
              </div>

              ${modulDocs.length > 0 ? `
              <div class="flex flex-col sm:flex-row sm:items-center gap-2">
                <label class="text-[11px] font-bold text-slate-600 whitespace-nowrap">Tautkan Modul Ajar:</label>
                <select data-ses-idx="${idx}" data-ses-field="modul_doc_id" class="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500">
                  <option value="">-- Otomatis / Tidak ditautkan --</option>
                  ${modulDocs.map((d) => `<option value="${escapeHtml(d.id)}" ${(ses.modul_doc_id || matchedDoc?.id) === d.id ? "selected" : ""}>${escapeHtml(d.label)}${d.tp_kode ? ` [${escapeHtml(d.tp_kode)}]` : ""}</option>`).join("")}
                </select>
                ${canOpenModul ? `<button type="button" data-ses-action="open-modul" data-doc-id="${escapeHtml(ses.modul_doc_id || matchedDoc?.id || "")}" class="px-3 py-1.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-bold hover:bg-indigo-100">Buka Modul &rarr;</button>` : ""}
              </div>` : ""}

              <div>
                <div class="flex items-center justify-between mb-1">
                  <label class="block text-[11px] font-bold text-slate-600">Ringkasan Kegiatan Pembelajaran (Awal, Inti &amp; Penutup)</label>
                  ${matchedDoc ? `<button type="button" data-ses-action="sync-meeting" data-idx="${idx}" class="text-[11px] font-bold text-indigo-700 hover:underline">↻ Tarik Ulang dari Pertemuan ${escapeHtml(ses.pertemuan_ke)}</button>` : ""}
                </div>
                <textarea data-ses-idx="${idx}" data-ses-field="kegiatan" rows="4" placeholder="Otomatis terisi saat memilih Pertemuan dari Modul Ajar (Awal, Inti: Memahami–Mengaplikasi–Merefleksi, & Penutup)..." class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-amber-500">${escapeHtml(ses.kegiatan)}</textarea>
              </div>

              <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">Refleksi Guru / Catatan Kelas</label>
                  <textarea data-ses-idx="${idx}" data-ses-field="refleksi" rows="2" placeholder="Apa yang berjalan baik, kendala waktu/pemahaman..." class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-amber-500">${escapeHtml(ses.refleksi)}</textarea>
                </div>
                <div>
                  <label class="block text-[11px] font-bold text-slate-600 mb-1">Rencana Tindak Lanjut</label>
                  <textarea data-ses-idx="${idx}" data-ses-field="tindak_lanjut" rows="2" placeholder="Remedial, pengayaan, atau penyesuaian pertemuan berikutnya..." class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-amber-500">${escapeHtml(ses.tindak_lanjut)}</textarea>
                </div>
              </div>
            </article>`;
        }).join("")
      : `
        <div class="bg-white rounded-2xl border border-dashed border-slate-300 p-8 text-center space-y-2">
          <div class="text-sm font-bold text-slate-700">Belum ada sesi mengajar pada ${escapeHtml(formatDateID(dateStr, true))}</div>
          <p class="text-xs text-slate-500">Klik <strong>+ Masukkan Pertemuan ke Sesi</strong> pada kartu Saran Promes di atas, atau klik tombol <strong>+ Tambah Sesi Manual</strong> di bawah.</p>
        </div>`;

    root.innerHTML = `
      <datalist id="jrnSubjectDatalist">${subjectDatalist}</datalist>

      <section class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-4">
        <div class="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
          <div class="flex flex-wrap items-end gap-2.5">
            <div>
              <label for="jrnDateInput" class="block text-[11px] font-bold text-slate-500 mb-1">Tanggal Mengajar</label>
              <div class="flex items-center gap-1.5">
                <button type="button" id="jrnPrevDayBtn" title="Hari sebelumnya" class="px-2.5 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold hover:bg-slate-100">&larr;</button>
                <input type="date" id="jrnDateInput" value="${escapeHtml(dateStr)}" class="rounded-xl border border-slate-300 px-3 py-1.5 text-xs sm:text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500" />
                <button type="button" id="jrnNextDayBtn" title="Hari berikutnya" class="px-2.5 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold hover:bg-slate-100">&rarr;</button>
                <button type="button" id="jrnTodayBtn" class="px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50">Hari Ini</button>
              </div>
              <div class="text-[11px] font-semibold text-slate-500 mt-1">${escapeHtml(formatDateID(dateStr, true))}</div>
            </div>

            <div>
              <label for="jrnWeekSelect" class="block text-[11px] font-bold text-slate-500 mb-1">Minggu Kalender</label>
              <select id="jrnWeekSelect" class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500">
                ${weekOptions}
              </select>
              <div class="mt-1">
                <span class="inline-flex text-[10px] font-bold px-2 py-0.5 rounded-full border ${calBadge.cls}">Kalender: ${escapeHtml(calBadge.label)}</span>
              </div>
            </div>

            <div>
              <label for="jrnDayTypeSelect" class="block text-[11px] font-bold text-slate-500 mb-1">Jenis Hari</label>
              <select id="jrnDayTypeSelect" class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-amber-500">
                ${DAY_TYPE_OPTIONS.map((o) => `<option value="${o.value}" ${entry.day_type === o.value ? "selected" : ""}>${escapeHtml(o.label)}</option>`).join("")}
              </select>
              <div class="text-[11px] text-slate-400 mt-1">${storedEntry ? "Jurnal tanggal ini sudah ada" : "Draf baru"}</div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <span class="text-xs font-bold px-3 py-1.5 rounded-xl bg-amber-50 text-amber-900 border border-amber-200">
              ${entry.sessions.length} Sesi &bull; ${getEntryTotalJp(entry)} JP
            </span>
            <button type="button" id="jrnSaveNowBtn" class="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 shadow-sm transition">
              Simpan Jurnal
            </button>
            ${storedEntry ? `<button type="button" id="jrnDeleteDayBtn" class="px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold hover:bg-rose-100 transition">Hapus Tanggal</button>` : ""}
          </div>
        </div>
      </section>

      <section class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="text-sm font-bold text-slate-900">Rekap Kehadiran Hari Ini</h2>
              ${attStatusBadge}
            </div>
            <p class="text-[11px] text-slate-500">Hanya angka agregat H/S/I/A yang disimpan di jurnal. Data nama murid tidak disalin ke penyimpanan jurnal.</p>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button type="button" id="jrnPullAttBtn" class="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold hover:bg-emerald-100 transition">
              &#8635; Tarik dari Rekap Absensi
            </button>
            ${liveAtt.recorded && liveAtt.absentDetails.length > 0 ? `
            <button type="button" id="jrnToggleAbsentPreviewBtn" class="px-3 py-1.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs font-semibold hover:bg-amber-100 transition">
              ${uiState.showLocalAbsentDetails ? "Sembunyikan Detail" : `Detail S/I/A Lokal (${liveAtt.absentDetails.length})`}
            </button>` : ""}
            <button type="button" id="jrnOpenAttTabBtn" class="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 transition">
              Buka Absensi &rarr;
            </button>
          </div>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
          <label class="bg-emerald-50/70 border border-emerald-200 rounded-xl p-2.5 flex flex-col">
            <span class="text-[10px] font-bold uppercase text-emerald-700">Hadir (H)</span>
            <input type="number" min="0" data-att-input="H" value="${escapeHtml(snapCalc.H)}" class="mt-0.5 bg-transparent text-lg font-extrabold text-emerald-900 focus:outline-none w-full" />
          </label>
          <label class="bg-amber-50/70 border border-amber-200 rounded-xl p-2.5 flex flex-col">
            <span class="text-[10px] font-bold uppercase text-amber-800">Sakit (S)</span>
            <input type="number" min="0" data-att-input="S" value="${escapeHtml(snapCalc.S)}" class="mt-0.5 bg-transparent text-lg font-extrabold text-amber-900 focus:outline-none w-full" />
          </label>
          <label class="bg-sky-50/70 border border-sky-200 rounded-xl p-2.5 flex flex-col">
            <span class="text-[10px] font-bold uppercase text-sky-700">Izin (I)</span>
            <input type="number" min="0" data-att-input="I" value="${escapeHtml(snapCalc.I)}" class="mt-0.5 bg-transparent text-lg font-extrabold text-sky-900 focus:outline-none w-full" />
          </label>
          <label class="bg-rose-50/70 border border-rose-200 rounded-xl p-2.5 flex flex-col">
            <span class="text-[10px] font-bold uppercase text-rose-700">Alfa (A)</span>
            <input type="number" min="0" data-att-input="A" value="${escapeHtml(snapCalc.A)}" class="mt-0.5 bg-transparent text-lg font-extrabold text-rose-900 focus:outline-none w-full" />
          </label>
          <div class="bg-slate-50 border border-slate-200 rounded-xl p-2.5 flex flex-col justify-center">
            <span class="text-[10px] font-bold uppercase text-slate-500">Total Tercatat</span>
            <span id="jrnAttTotalVal" class="text-lg font-extrabold text-slate-900">${snapCalc.total}</span>
          </div>
          <div class="bg-indigo-50 border border-indigo-200 rounded-xl p-2.5 flex flex-col justify-center">
            <span class="text-[10px] font-bold uppercase text-indigo-700">% Kehadiran</span>
            <span id="jrnAttPctVal" class="text-lg font-extrabold text-indigo-900">${formatPercentID(snapCalc.percentage)}</span>
          </div>
        </div>

        ${localAbsentPanel}
      </section>

      <section class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-sm font-bold text-slate-900">Saran Rencana Minggu Ini (${escapeHtml(plan.month_name || "")} · Minggu ke-${plan.week_index})</h2>
            <p class="text-[11px] text-slate-500">Ditarik dari Promes Kurikulum &amp; dipecah otomatis per pertemuan sesuai Modul Ajar atau tombol <strong>Pecah</strong>.</p>
          </div>
          ${plan.is_effective && Array.isArray(plan.plans) && plan.plans.length > 0 ? `
          <button type="button" id="jrnAddAllPlansBtn" class="px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 transition">
            ⚡ Tarik Semua (${plan.plans.length} Mapel)
          </button>` : ""}
        </div>
        ${plansHtml}
      </section>

      <section class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-base font-bold text-slate-900">Sesi Mengajar &amp; Catatan Pelaksanaan</h2>
          <button type="button" id="jrnAddSessionBtn" class="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition">
            + Tambah Sesi Manual
          </button>
        </div>

        <div id="jrnSessionsContainer" class="space-y-3">
          ${sessionsHtml}
        </div>
      </section>

      <section class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2">
        <label for="jrnGeneralNote" class="block text-xs font-bold text-slate-700">Catatan Umum Hari Ini (Opsional — mis. pembiasaan, upacara, agenda wali murid, atau kondisi kelas)</label>
        <textarea id="jrnGeneralNote" rows="2" placeholder="Tambahkan catatan umum non-mapel jika diperlukan..." class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-amber-500">${escapeHtml(entry.general_note)}</textarea>
      </section>
    `;

    const changeDate = (newIso) => {
      if (!parseISODateLocal(newIso)) return;
      uiState.selectedDate = newIso;
      uiState.showLocalAbsentDetails = false;
      renderInputTab(root);
    };

    const addPlanSession = (p) => {
      if (!p) return;
      const ed = ensureEntryForEdit(classId, dateStr);
      const matchedDoc = findMatchingModulDoc(modulDocs, {
        tp_id: p.tp_id,
        kode_tp: p.kode_tp,
        mata_pelajaran: p.mata_pelajaran,
        materi_pokok: p.materi_pokok
      });
      const prog = getWeeklyProgressForTp(classId, plan.year_month, plan.week_index, p.mata_pelajaran, p.kode_tp);
      const splitPattern = getWeeklySplitPattern(classId, plan.year_month, plan.week_index, p.mata_pelajaran, p.kode_tp);

      let nextPertemuan = 1;
      let jpHariIni = Math.min(Number(p.jp_minggu_ini) || 2, 3);
      let kegiatanText = "";

      if (matchedDoc && matchedDoc.meetings.length > 0) {
        const nextMeeting = matchedDoc.meetings.find((m, mi) => {
          const pNo = Number(m.pertemuan_ke) || (mi + 1);
          return !prog.completedMeetings.includes(pNo);
        }) || matchedDoc.meetings[0];

        nextPertemuan = Number(nextMeeting.pertemuan_ke) || 1;
        jpHariIni = parseJpNumber(nextMeeting.alokasi_waktu, jpHariIni);
        kegiatanText = formatMeetingActivityText(nextMeeting);
      } else if (splitPattern && splitPattern.length > 0) {
        const idx = splitPattern.findIndex((_, mi) => !prog.completedMeetings.includes(mi + 1));
        const chosenIdx = idx >= 0 ? idx : 0;
        nextPertemuan = chosenIdx + 1;
        jpHariIni = Number(splitPattern[chosenIdx]) || jpHariIni;
      }

      ed.sessions.push(createEmptySession({
        subject_id: p.subject_id,
        mata_pelajaran: p.mata_pelajaran,
        tp_id: p.tp_id || "",
        kode_tp: p.kode_tp,
        materi_pokok: p.materi_pokok,
        tujuan_pembelajaran: p.tujuan_pembelajaran,
        modul_doc_id: matchedDoc ? matchedDoc.id : "",
        pertemuan_ke: nextPertemuan,
        alokasi_jp: jpHariIni,
        kegiatan: kegiatanText
      }));
      touchEntrySaved(ed);
      saveStoreNow();
      showToast(
        `${p.mata_pelajaran} (${p.kode_tp}) — Pertemuan ${nextPertemuan} (${jpHariIni} JP) ditambahkan.`,
        "success"
      );
    };

    root.querySelector("#jrnDateInput")?.addEventListener("change", (e) => changeDate(e.target.value));
    root.querySelector("#jrnPrevDayBtn")?.addEventListener("click", () => changeDate(shiftISODate(dateStr, -1)));
    root.querySelector("#jrnNextDayBtn")?.addEventListener("click", () => changeDate(shiftISODate(dateStr, 1)));
    root.querySelector("#jrnTodayBtn")?.addEventListener("click", () => changeDate(getLocalTodayISO()));

    root.querySelector("#jrnWeekSelect")?.addEventListener("change", (e) => {
      const ed = ensureEntryForEdit(classId, dateStr);
      ed.week_override = parseInt(e.target.value, 10) || 1;
      const newPlan = fetchCurriculumPlan(classId, dateStr, ed.week_override);
      ed.calendar_status = newPlan.calendar_status || "efektif";
      touchEntrySaved(ed);
      saveStoreNow();
      renderInputTab(root);
    });

    root.querySelector("#jrnDayTypeSelect")?.addEventListener("change", (e) => {
      const ed = ensureEntryForEdit(classId, dateStr);
      ed.day_type = e.target.value;
      touchEntrySaved(ed);
      saveStoreNow();
    });

    root.querySelector("#jrnSaveNowBtn")?.addEventListener("click", () => {
      const ed = ensureEntryForEdit(classId, dateStr);
      touchEntrySaved(ed);
      saveStoreNow();
      showToast(`Jurnal tanggal ${formatDateID(dateStr)} berhasil disimpan.`, "success");
      renderInputTab(root);
    });

    root.querySelector("#jrnDeleteDayBtn")?.addEventListener("click", () => {
      if (!confirm(`Hapus seluruh catatan jurnal tanggal ${formatDateID(dateStr)}?`)) return;
      if (store.entries[classId]) delete store.entries[classId][dateStr];
      saveStoreNow();
      showToast("Catatan jurnal tanggal tersebut dihapus.", "success");
      renderInputTab(root);
    });

    root.querySelector("#jrnPullAttBtn")?.addEventListener("click", () => {
      const fresh = fetchAttendanceLive(classId, dateStr);
      if (!fresh.available) {
        showToast("Modul Rekap Absensi tidak tersedia. Silakan isi H/S/I/A manual.", "error");
        return;
      }
      if (!fresh.recorded) {
        if (fresh.totalActive === 0) {
          showToast("Belum ada daftar murid aktif di kelas ini pada Rekap Absensi.", "error");
          return;
        }
        const ok = confirm(`Tanggal ${formatDateID(dateStr)} belum disimpan di Rekap Absensi. Tetap tarik angka default Hadir (${fresh.totalActive} murid)?`);
        if (!ok) return;
      }
      const ed = ensureEntryForEdit(classId, dateStr);
      ed.attendance_snapshot = {
        H: fresh.H,
        S: fresh.S,
        I: fresh.I,
        A: fresh.A,
        total: fresh.totalActive,
        percentage: fresh.percentage,
        recorded: fresh.recorded,
        source: fresh.recorded ? "attendance" : "attendance_default",
        synced_at: new Date().toISOString()
      };
      touchEntrySaved(ed);
      saveStoreNow();
      showToast(
        fresh.recorded
          ? `Kehadiran tersinkron: H ${fresh.H}, S ${fresh.S}, I ${fresh.I}, A ${fresh.A}.`
          : `Default hadir (${fresh.H} murid) ditarik. Jangan lupa simpan absensi di tab Rekap Absensi.`,
        "success"
      );
      renderInputTab(root);
    });

    root.querySelector("#jrnToggleAbsentPreviewBtn")?.addEventListener("click", () => {
      uiState.showLocalAbsentDetails = !uiState.showLocalAbsentDetails;
      renderInputTab(root);
    });
    root.querySelector("#jrnCloseAbsentPreview")?.addEventListener("click", () => {
      uiState.showLocalAbsentDetails = false;
      renderInputTab(root);
    });
    root.querySelector("#jrnOpenAttTabBtn")?.addEventListener("click", () => {
      if (typeof window.switchTopModule === "function") window.switchTopModule("attendance");
      else if (typeof window.showView === "function") window.showView("attendance");
    });

    root.querySelectorAll("[data-att-input]").forEach((inp) => {
      inp.addEventListener("input", () => {
        const key = inp.dataset.attInput;
        const val = Math.max(0, parseInt(inp.value, 10) || 0);
        const ed = ensureEntryForEdit(classId, dateStr);
        ed.attendance_snapshot[key] = val;
        const recalculated = calcAttendanceSnapshotPct(ed.attendance_snapshot);
        ed.attendance_snapshot.total = recalculated.total;
        ed.attendance_snapshot.percentage = recalculated.percentage;
        ed.attendance_snapshot.source = "manual";
        ed.attendance_snapshot.recorded = recalculated.total > 0;
        const totEl = root.querySelector("#jrnAttTotalVal");
        const pctEl = root.querySelector("#jrnAttPctVal");
        if (totEl) totEl.textContent = String(recalculated.total);
        if (pctEl) pctEl.textContent = formatPercentID(recalculated.percentage);
        touchEntrySaved(ed);
        saveStoreDebounced();
      });
    });

    root.querySelectorAll("[data-jrn-split-plan]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.dataset.jrnSplitPlan, 10);
        const splitKey = btn.dataset.splitKey;
        const p = plan.plans?.[idx];
        const arr = QUICK_SPLIT_PATTERNS[splitKey];
        if (!p || !arr) return;
        setWeeklySplitPattern(classId, plan.year_month, plan.week_index, p.mata_pelajaran, p.kode_tp, arr);
        showToast(`Pola minggu ${p.mata_pelajaran} disetel: ${arr.join(" + ")} JP.`, "success");
        renderInputTab(root);
      });
    });

    root.querySelectorAll("[data-jrn-add-plan]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.dataset.jrnAddPlan, 10);
        addPlanSession(plan.plans?.[idx]);
        renderInputTab(root);
      });
    });

    root.querySelector("#jrnAddAllPlansBtn")?.addEventListener("click", () => {
      (plan.plans || []).forEach((p) => addPlanSession(p));
      renderInputTab(root);
    });

    root.querySelector("#jrnAddSessionBtn")?.addEventListener("click", () => {
      const ed = ensureEntryForEdit(classId, dateStr);
      ed.sessions.push(createEmptySession({
        mata_pelajaran: subjects[0]?.mata_pelajaran || "",
        pertemuan_ke: 1,
        alokasi_jp: 2
      }));
      touchEntrySaved(ed);
      saveStoreNow();
      renderInputTab(root);
    });

    root.querySelector("#jrnGeneralNote")?.addEventListener("input", (e) => {
      const ed = ensureEntryForEdit(classId, dateStr);
      ed.general_note = e.target.value;
      touchEntrySaved(ed);
      saveStoreDebounced();
    });

    const sesContainer = root.querySelector("#jrnSessionsContainer");
    if (sesContainer) {
      sesContainer.addEventListener("input", (e) => {
        const el = e.target;
        const idx = el.dataset.sesIdx !== undefined ? parseInt(el.dataset.sesIdx, 10) : -1;
        const field = el.dataset.sesField;
        if (idx < 0 || !field) return;
        const ed = ensureEntryForEdit(classId, dateStr);
        if (!ed.sessions[idx]) return;
        if (field === "alokasi_jp") {
          ed.sessions[idx].alokasi_jp = Math.max(0, parseInt(el.value, 10) || 0);
        } else if (field === "pertemuan_ke") {
          return;
        } else {
          ed.sessions[idx][field] = el.value;
        }
        touchEntrySaved(ed);
        saveStoreDebounced();
      });

      sesContainer.addEventListener("change", (e) => {
        const el = e.target;
        if (el.dataset.sesPickTp !== undefined) {
          const sesIdx = parseInt(el.dataset.sesPickTp, 10);
          const tpIdx = parseInt(el.value, 10);
          const tp = allTpChoices[tpIdx];
          if (!tp) return;
          const ed = ensureEntryForEdit(classId, dateStr);
          if (!ed.sessions[sesIdx]) return;
          const matchedDoc = findMatchingModulDoc(modulDocs, {
            tp_id: tp.tp_id,
            kode_tp: tp.kode_tp,
            mata_pelajaran: tp.mata_pelajaran,
            materi_pokok: tp.materi_pokok
          });
          ed.sessions[sesIdx].subject_id = tp.subject_id;
          ed.sessions[sesIdx].mata_pelajaran = tp.mata_pelajaran;
          ed.sessions[sesIdx].tp_id = tp.tp_id || "";
          ed.sessions[sesIdx].kode_tp = tp.kode_tp;
          ed.sessions[sesIdx].materi_pokok = tp.materi_pokok;
          ed.sessions[sesIdx].tujuan_pembelajaran = tp.tujuan_pembelajaran;
          ed.sessions[sesIdx].modul_doc_id = matchedDoc ? matchedDoc.id : "";
          if (matchedDoc && matchedDoc.meetings.length > 0) {
            const firstM = matchedDoc.meetings[0];
            ed.sessions[sesIdx].pertemuan_ke = Number(firstM.pertemuan_ke) || 1;
            ed.sessions[sesIdx].alokasi_jp = parseJpNumber(firstM.alokasi_waktu, 2);
            ed.sessions[sesIdx].kegiatan = formatMeetingActivityText(firstM);
          }
          touchEntrySaved(ed);
          saveStoreNow();
          renderInputTab(root);
          return;
        }

        const idx = el.dataset.sesIdx !== undefined ? parseInt(el.dataset.sesIdx, 10) : -1;
        const field = el.dataset.sesField;
        if (idx < 0 || !field) return;
        const ed = ensureEntryForEdit(classId, dateStr);
        const ses = ed.sessions[idx];
        if (!ses) return;

        if (field === "pertemuan_ke") {
          const pNo = parseInt(el.value, 10) || 1;
          ses.pertemuan_ke = pNo;
          const matchedDoc = findMatchingModulDoc(modulDocs, {
            modul_doc_id: ses.modul_doc_id,
            tp_id: ses.tp_id,
            kode_tp: ses.kode_tp,
            mata_pelajaran: ses.mata_pelajaran,
            materi_pokok: ses.materi_pokok
          });
          if (matchedDoc && matchedDoc.meetings.length > 0) {
            const m = matchedDoc.meetings.find((item, mi) => (Number(item.pertemuan_ke) || mi + 1) === pNo);
            if (m) {
              ses.alokasi_jp = parseJpNumber(m.alokasi_waktu, ses.alokasi_jp || 2);
              ses.kegiatan = formatMeetingActivityText(m);
              if (m.tujuan_pertemuan) ses.tujuan_pembelajaran = m.tujuan_pertemuan;
              showToast(`Kegiatan Pertemuan ${pNo} (${ses.alokasi_jp} JP) ditarik dari Modul Ajar.`, "success");
            }
          } else {
            const splitPattern = getWeeklySplitPattern(classId, plan.year_month, plan.week_index, ses.mata_pelajaran, ses.kode_tp);
            if (splitPattern && splitPattern[pNo - 1]) {
              ses.alokasi_jp = Number(splitPattern[pNo - 1]);
            }
          }
          touchEntrySaved(ed);
          saveStoreNow();
          renderInputTab(root);
        } else if (field === "ketercapaian") {
          ses.ketercapaian = el.value;
          const badge = root.querySelector(`[data-ses-badge="${idx}"]`);
          const meta = ACHIEVEMENT_META[el.value] || ACHIEVEMENT_META.tercapai;
          if (badge) {
            badge.textContent = meta.label;
            badge.className = `text-xs font-bold px-2 py-0.5 rounded-full border ${meta.badgeCls}`;
          }
          touchEntrySaved(ed);
          saveStoreNow();
        } else if (field === "modul_doc_id") {
          ses.modul_doc_id = el.value;
          const matchedDoc = modulDocs.find((d) => d.id === el.value);
          if (matchedDoc && matchedDoc.meetings.length > 0) {
            const pNo = Number(ses.pertemuan_ke) || 1;
            const m = matchedDoc.meetings.find((item, mi) => (Number(item.pertemuan_ke) || mi + 1) === pNo) || matchedDoc.meetings[0];
            ses.pertemuan_ke = Number(m.pertemuan_ke) || 1;
            ses.alokasi_jp = parseJpNumber(m.alokasi_waktu, ses.alokasi_jp || 2);
            ses.kegiatan = formatMeetingActivityText(m);
          }
          touchEntrySaved(ed);
          saveStoreNow();
          renderInputTab(root);
        }
      });

      sesContainer.addEventListener("click", (e) => {
        const splitBtn = e.target.closest("button[data-ses-split]");
        if (splitBtn) {
          const idx = parseInt(splitBtn.dataset.sesSplit, 10);
          const splitKey = splitBtn.dataset.splitKey;
          const arr = QUICK_SPLIT_PATTERNS[splitKey];
          const ed = ensureEntryForEdit(classId, dateStr);
          const ses = ed.sessions[idx];
          if (!ses || !arr) return;
          setWeeklySplitPattern(classId, plan.year_month, plan.week_index, ses.mata_pelajaran, ses.kode_tp, arr);
          ses.pertemuan_ke = 1;
          ses.alokasi_jp = arr[0];
          touchEntrySaved(ed);
          saveStoreNow();
          showToast(`Minggu ini dipecah: ${arr.join(" + ")} JP.`, "success");
          renderInputTab(root);
          return;
        }

        const btn = e.target.closest("button[data-ses-action]");
        if (!btn) return;
        const action = btn.dataset.sesAction;
        if (action === "open-modul") {
          const docId = btn.dataset.docId;
          if (!docId) return;
          if (typeof window.openDocumentInEditor === "function") window.openDocumentInEditor(docId);
          else if (typeof window.openEditor === "function") window.openEditor(docId);
          else if (typeof window.editDocument === "function") window.editDocument(docId);
          return;
        }

        const idx = parseInt(btn.dataset.idx, 10);
        const ed = ensureEntryForEdit(classId, dateStr);
        if (Number.isNaN(idx) || !ed.sessions[idx]) return;

        if (action === "sync-meeting") {
          const ses = ed.sessions[idx];
          const matchedDoc = findMatchingModulDoc(modulDocs, {
            modul_doc_id: ses.modul_doc_id,
            tp_id: ses.tp_id,
            kode_tp: ses.kode_tp,
            mata_pelajaran: ses.mata_pelajaran,
            materi_pokok: ses.materi_pokok
          });
          if (!matchedDoc) return;
          const pNo = Number(ses.pertemuan_ke) || 1;
          const m = matchedDoc.meetings.find((item, mi) => (Number(item.pertemuan_ke) || mi + 1) === pNo) || matchedDoc.meetings[0];
          if (m) {
            ses.alokasi_jp = parseJpNumber(m.alokasi_waktu, ses.alokasi_jp || 2);
            ses.kegiatan = formatMeetingActivityText(m);
            showToast(`Ringkasan Pertemuan ${pNo} berhasil ditarik ulang.`, "success");
          }
        } else if (action === "up" && idx > 0) {
          const tmp = ed.sessions[idx - 1];
          ed.sessions[idx - 1] = ed.sessions[idx];
          ed.sessions[idx] = tmp;
        } else if (action === "down" && idx < ed.sessions.length - 1) {
          const tmp = ed.sessions[idx + 1];
          ed.sessions[idx + 1] = ed.sessions[idx];
          ed.sessions[idx] = tmp;
        } else if (action === "dup") {
          const src = ed.sessions[idx];
          ed.sessions.splice(idx + 1, 0, createEmptySession({ ...src }));
        } else if (action === "del") {
          if (!confirm(`Hapus Sesi ${idx + 1}${ed.sessions[idx].mata_pelajaran ? ` (${ed.sessions[idx].mata_pelajaran})` : ""}?`)) return;
          ed.sessions.splice(idx, 1);
        }
        touchEntrySaved(ed);
        saveStoreNow();
        renderInputTab(root);
      });
    }
  }

  // =========================================================================
  // 7. SUB-TAB 2: RIWAYAT, PENCARIAN & PROGRES VS PROTA
  // =========================================================================
  function renderHistoryTab(root) {
    const classId = getActiveClassId();
    const allEntries = getEntriesByClass(classId);

    const monthSet = new Set();
    const subjSet = new Set();
    allEntries.forEach((e) => {
      const ym = String(e.date).slice(0, 7);
      if (ym.length === 7) monthSet.add(ym);
      (e.sessions || []).forEach((s) => {
        if (s.mata_pelajaran && s.mata_pelajaran.trim()) subjSet.add(s.mata_pelajaran.trim());
      });
    });
    const monthOpts = [...monthSet].sort().reverse();
    const subjOpts = [...subjSet].sort((a, b) => a.localeCompare(b, "id"));

    const q = uiState.histSearch.trim().toLowerCase();
    const filtered = allEntries.filter((e) => {
      const parsed = parseISODateLocal(e.date);
      if (!parsed) return false;
      const sem = parsed.m >= 7 ? 1 : 2;
      const ym = e.date.slice(0, 7);
      if (uiState.histSemester !== "all" && sem !== Number(uiState.histSemester)) return false;
      if (uiState.histMonth !== "all" && ym !== uiState.histMonth) return false;

      if (uiState.histSubject !== "all") {
        const hasSubj = (e.sessions || []).some((s) => String(s.mata_pelajaran || "").trim().toLowerCase() === uiState.histSubject.toLowerCase());
        if (!hasSubj) return false;
      }
      if (uiState.histStatus !== "all") {
        const hasStatus = (e.sessions || []).some((s) => s.ketercapaian === uiState.histStatus);
        if (!hasStatus) return false;
      }
      if (q) {
        const hay = [
          e.date,
          e.general_note || "",
          ...(e.sessions || []).map((s) => `${s.mata_pelajaran} ${s.kode_tp} ${s.materi_pokok} ${s.kegiatan} ${s.refleksi} ${s.tindak_lanjut}`)
        ].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    let totalSessions = 0;
    let totalJp = 0;
    let pctSum = 0;
    let pctCount = 0;
    filtered.forEach((e) => {
      totalSessions += (e.sessions || []).length;
      totalJp += getEntryTotalJp(e);
      const c = calcAttendanceSnapshotPct(e.attendance_snapshot);
      if (c.total > 0) {
        pctSum += c.percentage;
        pctCount += 1;
      }
    });
    const avgPct = pctCount > 0 ? pctSum / pctCount : 0;

    const progressRows = buildProgressComparisonRows(classId, uiState.histSemester, uiState.histMonth, null);

    root.innerHTML = `
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div class="text-[11px] font-bold uppercase text-slate-500">Hari Tercatat</div>
          <div class="text-2xl font-extrabold text-slate-900 mt-1">${filtered.length}</div>
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div class="text-[11px] font-bold uppercase text-slate-500">Total Sesi Mengajar</div>
          <div class="text-2xl font-extrabold text-indigo-700 mt-1">${totalSessions}</div>
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div class="text-[11px] font-bold uppercase text-slate-500">Total JP Terealisasi</div>
          <div class="text-2xl font-extrabold text-amber-700 mt-1">${totalJp} JP</div>
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div class="text-[11px] font-bold uppercase text-slate-500">Rata-rata % Kehadiran</div>
          <div class="text-2xl font-extrabold text-emerald-700 mt-1">${pctCount > 0 ? formatPercentID(avgPct) : "-"}</div>
        </div>
      </div>

      <section class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label class="block text-[11px] font-bold text-slate-500 mb-1">Semester</label>
            <select id="jrnHistSem" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold">
              <option value="all" ${uiState.histSemester === "all" ? "selected" : ""}>Semua Semester</option>
              <option value="1" ${uiState.histSemester === "1" ? "selected" : ""}>Semester 1 (Jul–Des)</option>
              <option value="2" ${uiState.histSemester === "2" ? "selected" : ""}>Semester 2 (Jan–Jun)</option>
            </select>
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-500 mb-1">Bulan</label>
            <select id="jrnHistMonth" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold">
              <option value="all" ${uiState.histMonth === "all" ? "selected" : ""}>Semua Bulan</option>
              ${monthOpts.map((ym) => {
                const [y, m] = ym.split("-").map(Number);
                return `<option value="${ym}" ${uiState.histMonth === ym ? "selected" : ""}>${MONTH_NAMES_ID[m - 1]} ${y}</option>`;
              }).join("")}
            </select>
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-500 mb-1">Mata Pelajaran</label>
            <select id="jrnHistSubj" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold">
              <option value="all" ${uiState.histSubject === "all" ? "selected" : ""}>Semua Mapel</option>
              ${subjOpts.map((s) => `<option value="${escapeHtml(s)}" ${uiState.histSubject === s ? "selected" : ""}>${escapeHtml(s)}</option>`).join("")}
            </select>
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-500 mb-1">Ketercapaian</label>
            <select id="jrnHistStatus" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold">
              <option value="all" ${uiState.histStatus === "all" ? "selected" : ""}>Semua Status</option>
              <option value="tercapai" ${uiState.histStatus === "tercapai" ? "selected" : ""}>Tercapai</option>
              <option value="sebagian" ${uiState.histStatus === "sebagian" ? "selected" : ""}>Sebagian</option>
              <option value="perlu_tindak_lanjut" ${uiState.histStatus === "perlu_tindak_lanjut" ? "selected" : ""}>Perlu Tindak Lanjut</option>
            </select>
          </div>
          <div>
            <label class="block text-[11px] font-bold text-slate-500 mb-1">Cari Kata Kunci</label>
            <input type="text" id="jrnHistSearch" value="${escapeHtml(uiState.histSearch)}" placeholder="Materi, TP, refleksi..." class="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500" />
          </div>
        </div>
      </section>

      ${progressRows.length > 0 ? `
      <section class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div>
          <h3 class="text-sm font-bold text-slate-900">Progres Realisasi JP Jurnal vs Target Prota</h3>
          <p class="text-[11px] text-slate-500">Dihitung otomatis dari sesi jurnal dibandingkan target alokasi JP di Kurikulum (Prota).</p>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          ${progressRows.map((r) => {
            const clamped = Math.min(100, Math.max(0, r.pct));
            const barCls = r.pct >= 100 ? "bg-emerald-500" : r.pct >= 50 ? "bg-indigo-500" : "bg-amber-500";
            return `
              <div class="rounded-xl border border-slate-200 p-3 space-y-1.5">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-bold text-slate-900 truncate">${escapeHtml(r.mata_pelajaran)}</span>
                  <span class="text-[11px] font-extrabold text-indigo-700">${r.realized_jp} / ${r.target_jp > 0 ? `${r.target_jp} JP` : "—"}</span>
                </div>
                <div class="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div class="h-full ${barCls}" style="width: ${r.target_jp > 0 ? clamped : 0}%"></div>
                </div>
                <div class="text-[10px] text-slate-500 flex justify-between">
                  <span>${r.sessions} sesi tercatat</span>
                  <span>${r.target_jp > 0 ? `${formatPercentID(r.pct)} terealisasi` : "Belum ada target Prota"}</span>
                </div>
              </div>`;
          }).join("")}
        </div>
      </section>` : ""}

      <section class="space-y-2.5" id="jrnHistoryList">
        ${filtered.length > 0
          ? filtered.map((e) => {
              const dtObj = DAY_TYPE_OPTIONS.find((d) => d.value === e.day_type) || DAY_TYPE_OPTIONS[0];
              const att = calcAttendanceSnapshotPct(e.attendance_snapshot);
              const totalJpDay = getEntryTotalJp(e);
              return `
                <article class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-2.5">
                  <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="text-sm font-extrabold text-slate-900">${escapeHtml(formatDateID(e.date, true))}</span>
                      <span class="text-[10px] font-bold px-2 py-0.5 rounded-full border ${dtObj.badgeCls}">${escapeHtml(dtObj.label)}</span>
                      <span class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">${(e.sessions || []).length} sesi &bull; ${totalJpDay} JP</span>
                      ${att.total > 0 ? `<span class="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200">H:${att.H} S:${att.S} I:${att.I} A:${att.A} (${formatPercentID(att.percentage)})</span>` : ""}
                    </div>
                    <div class="flex items-center gap-1.5">
                      <button type="button" data-hist-action="edit" data-date="${escapeHtml(e.date)}" class="px-3 py-1 rounded-lg bg-amber-600 text-white text-xs font-bold hover:bg-amber-700">Edit</button>
                      <button type="button" data-hist-action="dup" data-date="${escapeHtml(e.date)}" class="px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100">Duplikat</button>
                      <button type="button" data-hist-action="del" data-date="${escapeHtml(e.date)}" class="px-2.5 py-1 rounded-lg border border-rose-200 text-xs font-semibold text-rose-700 hover:bg-rose-50">Hapus</button>
                    </div>
                  </div>
                  ${(e.sessions || []).length > 0 ? `
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
                    ${e.sessions.map((s) => {
                      const am = ACHIEVEMENT_META[s.ketercapaian] || ACHIEVEMENT_META.tercapai;
                      return `
                        <div class="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
                          <div class="flex items-center justify-between gap-2">
                            <span class="font-bold text-slate-900">${escapeHtml(s.mata_pelajaran || "Mapel")}${s.kode_tp ? ` · ${escapeHtml(s.kode_tp)}` : ""}${s.pertemuan_ke ? ` · P${escapeHtml(s.pertemuan_ke)}` : ""}</span>
                            <span class="text-[10px] font-bold px-1.5 py-0.5 rounded border ${am.badgeCls}">${escapeHtml(am.label)}</span>
                          </div>
                          <div class="text-slate-700 mt-0.5">${escapeHtml(s.materi_pokok || "-")} (${escapeHtml(s.alokasi_jp)} JP)</div>
                        </div>`;
                    }).join("")}
                  </div>` : ""}
                  ${e.general_note ? `<div class="text-xs text-slate-600 italic">Catatan: ${escapeHtml(e.general_note)}</div>` : ""}
                </article>`;
            }).join("")
          : `<div class="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs text-slate-500">Belum ada riwayat jurnal yang cocok dengan filter saat ini.</div>`}
      </section>
    `;

    root.querySelector("#jrnHistSem")?.addEventListener("change", (e) => {
      uiState.histSemester = e.target.value;
      renderHistoryTab(root);
    });
    root.querySelector("#jrnHistMonth")?.addEventListener("change", (e) => {
      uiState.histMonth = e.target.value;
      renderHistoryTab(root);
    });
    root.querySelector("#jrnHistSubj")?.addEventListener("change", (e) => {
      uiState.histSubject = e.target.value;
      renderHistoryTab(root);
    });
    root.querySelector("#jrnHistStatus")?.addEventListener("change", (e) => {
      uiState.histStatus = e.target.value;
      renderHistoryTab(root);
    });
    root.querySelector("#jrnHistSearch")?.addEventListener("input", (e) => {
      uiState.histSearch = e.target.value;
      renderHistoryTab(root);
    });

    root.querySelector("#jrnHistoryList")?.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-hist-action]");
      if (!btn) return;
      const { histAction, date } = btn.dataset;
      if (histAction === "edit") {
        uiState.selectedDate = date;
        uiState.activeTab = "input";
        uiState.showLocalAbsentDetails = false;
        renderShell();
      } else if (histAction === "dup") {
        const targetDate = prompt(`Duplikat jurnal ${formatDateID(date)} ke tanggal (format YYYY-MM-DD):`, getLocalTodayISO());
        if (!targetDate) return;
        const trimmed = targetDate.trim();
        if (!parseISODateLocal(trimmed)) {
          showToast("Format tanggal tidak valid. Gunakan YYYY-MM-DD (contoh: 2026-08-10).", "error");
          return;
        }
        if (store.entries[classId]?.[trimmed]) {
          if (!confirm(`Tanggal ${formatDateID(trimmed)} sudah memiliki jurnal. Timpa isinya?`)) return;
        }
        const src = getStoredEntry(classId, date);
        if (!src) return;
        if (!store.entries[classId]) store.entries[classId] = {};
        const planNew = fetchCurriculumPlan(classId, trimmed, null);
        store.entries[classId][trimmed] = {
          ...src,
          date: trimmed,
          week_override: planNew.week_index,
          calendar_status: planNew.calendar_status || "efektif",
          attendance_snapshot: { H: 0, S: 0, I: 0, A: 0, total: 0, percentage: 0, recorded: false, source: "manual", synced_at: "" },
          sessions: (src.sessions || []).map((s) => createEmptySession({ ...s })),
          updated_at: new Date().toISOString()
        };
        saveStoreNow();
        showToast(`Jurnal diduplikat ke ${formatDateID(trimmed)} (kehadiran direset agar disesuaikan).`, "success");
        uiState.selectedDate = trimmed;
        uiState.activeTab = "input";
        renderShell();
      } else if (histAction === "del") {
        if (!confirm(`Hapus jurnal tanggal ${formatDateID(date)}?`)) return;
        if (store.entries[classId]) delete store.entries[classId][date];
        saveStoreNow();
        showToast("Jurnal dihapus.", "success");
        renderHistoryTab(root);
      }
    });
  }

  // =========================================================================
  // 8. SUB-TAB 3: REKAP BULANAN / SEMESTER & EKSPOR RESMI (.xlsx / .docx / PDF)
  // =========================================================================
  function getRecapRows(classId) {
    const entries = getEntriesByClass(classId).sort((a, b) => (a.date > b.date ? 1 : a.date < b.date ? -1 : 0));
    const startYear = parseStartYear(uiState.recapTahunAjaran);

    const periodEntries = entries.filter((e) => {
      const parsed = parseISODateLocal(e.date);
      if (!parsed) return false;
      if (uiState.recapMode === "month") {
        return parsed.y === uiState.recapYear && parsed.m === uiState.recapMonth + 1;
      }
      const sem = parsed.m >= 7 ? 1 : 2;
      const expectedY = sem === 1 ? startYear : startYear + 1;
      return sem === Number(uiState.recapSemester) && parsed.y === expectedY;
    });

    const rows = [];
    const subjFilter = uiState.recapSubject !== "all" ? uiState.recapSubject.toLowerCase() : null;

    periodEntries.forEach((e) => {
      const dayName = getDayNameID(e.date);
      const att = calcAttendanceSnapshotPct(e.attendance_snapshot);
      const dtObj = DAY_TYPE_OPTIONS.find((o) => o.value === e.day_type) || DAY_TYPE_OPTIONS[0];
      const sessions = Array.isArray(e.sessions) ? e.sessions : [];

      if (sessions.length === 0) {
        if (subjFilter) return;
        rows.push({
          date: e.date,
          dayName,
          dayTypeLabel: dtObj.label,
          jam_ke: "-",
          pertemuan_ke: "-",
          alokasi_jp: 0,
          mata_pelajaran: dtObj.label,
          kode_tp: "-",
          materi_pokok: e.general_note || `(${dtObj.label})`,
          kegiatan: e.general_note || "-",
          media_sumber: "-",
          ketercapaian: "tercapai",
          ketercapaian_label: "-",
          H: att.H,
          S: att.S,
          I: att.I,
          A: att.A,
          total_att: att.total,
          pct_att: att.percentage,
          refleksi: "",
          tindak_lanjut: ""
        });
        return;
      }

      sessions.forEach((s) => {
        if (subjFilter && String(s.mata_pelajaran || "").trim().toLowerCase() !== subjFilter) return;
        const am = ACHIEVEMENT_META[s.ketercapaian] || ACHIEVEMENT_META.tercapai;
        rows.push({
          date: e.date,
          dayName,
          dayTypeLabel: dtObj.label,
          jam_ke: s.jam_ke || "-",
          pertemuan_ke: s.pertemuan_ke || "-",
          alokasi_jp: Number(s.alokasi_jp) || 0,
          mata_pelajaran: s.mata_pelajaran || "-",
          kode_tp: s.kode_tp || "-",
          materi_pokok: s.materi_pokok || "-",
          kegiatan: s.kegiatan || "-",
          media_sumber: s.media_sumber || "-",
          ketercapaian: s.ketercapaian || "tercapai",
          ketercapaian_label: am.label,
          H: att.H,
          S: att.S,
          I: att.I,
          A: att.A,
          total_att: att.total,
          pct_att: att.percentage,
          refleksi: s.refleksi || "",
          tindak_lanjut: s.tindak_lanjut || ""
        });
      });
    });

    const uniqueDays = new Set(rows.map((r) => r.date)).size;
    const totalJp = rows.reduce((s, r) => s + r.alokasi_jp, 0);
    const achievedCount = rows.filter((r) => r.ketercapaian_label === "Tercapai").length;
    const kbmCount = rows.filter((r) => r.ketercapaian_label !== "-").length;
    const periodLabel = uiState.recapMode === "month"
      ? `${MONTH_NAMES_ID[uiState.recapMonth]} ${uiState.recapYear}`
      : `Semester ${uiState.recapSemester} (${uiState.recapSemester === 1 ? "Juli–Desember" : "Januari–Juni"}) TA ${uiState.recapTahunAjaran}`;

    const dayPctArr = [];
    const seenDates = new Set();
    rows.forEach((r) => {
      if (seenDates.has(r.date) || r.total_att <= 0) return;
      seenDates.add(r.date);
      dayPctArr.push(r.pct_att);
    });
    const avgAttPct = dayPctArr.length > 0 ? dayPctArr.reduce((a, b) => a + b, 0) / dayPctArr.length : 0;

    return {
      periodLabel,
      rows,
      stats: {
        uniqueDays,
        totalRows: rows.length,
        totalJp,
        kbmCount,
        achievedCount,
        achievedPct: kbmCount > 0 ? (achievedCount / kbmCount) * 100 : 0,
        avgAttPct,
        hasAtt: dayPctArr.length > 0
      }
    };
  }

  function renderRecapTab(root) {
    const classId = getActiveClassId();
    const profile = getActiveProfile(classId);
    const allEntries = getEntriesByClass(classId);
    const subjSet = new Set();
    allEntries.forEach((e) => (e.sessions || []).forEach((s) => {
      if (s.mata_pelajaran && s.mata_pelajaran.trim()) subjSet.add(s.mata_pelajaran.trim());
    }));
    const subjOpts = [...subjSet].sort((a, b) => a.localeCompare(b, "id"));

    const recap = getRecapRows(classId);

    root.innerHTML = `
      <section class="jrn-no-print bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-4">
        <div class="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
          <div class="flex flex-wrap items-end gap-3">
            <div>
              <label class="block text-[11px] font-bold text-slate-500 mb-1">Mode Periode</label>
              <select id="jrnRecapMode" class="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold">
                <option value="month" ${uiState.recapMode === "month" ? "selected" : ""}>Per Bulan</option>
                <option value="semester" ${uiState.recapMode === "semester" ? "selected" : ""}>Per Semester</option>
              </select>
            </div>

            ${uiState.recapMode === "month" ? `
            <div>
              <label class="block text-[11px] font-bold text-slate-500 mb-1">Bulan</label>
              <select id="jrnRecapMonth" class="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold">
                ${MONTH_NAMES_ID.map((m, idx) => `<option value="${idx}" ${uiState.recapMonth === idx ? "selected" : ""}>${m}</option>`).join("")}
              </select>
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-500 mb-1">Tahun</label>
              <input type="number" id="jrnRecapYear" min="2020" max="2045" value="${uiState.recapYear}" class="w-24 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-bold" />
            </div>` : `
            <div>
              <label class="block text-[11px] font-bold text-slate-500 mb-1">Semester</label>
              <select id="jrnRecapSem" class="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold">
                <option value="1" ${uiState.recapSemester === 1 ? "selected" : ""}>Semester 1 (Jul–Des)</option>
                <option value="2" ${uiState.recapSemester === 2 ? "selected" : ""}>Semester 2 (Jan–Jun)</option>
              </select>
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-500 mb-1">Tahun Ajaran</label>
              <input type="text" id="jrnRecapTA" value="${escapeHtml(uiState.recapTahunAjaran)}" placeholder="2026/2027" class="w-28 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-bold" />
            </div>`}

            <div>
              <label class="block text-[11px] font-bold text-slate-500 mb-1">Filter Mapel</label>
              <select id="jrnRecapSubj" class="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold">
                <option value="all" ${uiState.recapSubject === "all" ? "selected" : ""}>Semua Mapel</option>
                ${subjOpts.map((s) => `<option value="${escapeHtml(s)}" ${uiState.recapSubject === s ? "selected" : ""}>${escapeHtml(s)}</option>`).join("")}
              </select>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <button type="button" id="jrnExportXlsxBtn" class="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 shadow-sm transition">
              Unduh Excel (.xlsx)
            </button>
            <button type="button" id="jrnExportDocxBtn" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 shadow-sm transition">
              Unduh Word (.docx)
            </button>
            <button type="button" id="jrnPrintBtn" class="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold hover:bg-slate-50 transition">
              Cetak / PDF
            </button>
          </div>
        </div>
      </section>

      <div class="jrn-no-print grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div class="text-[11px] font-bold uppercase text-slate-500">Hari Tercatat</div>
          <div class="text-2xl font-extrabold text-slate-900 mt-1">${recap.stats.uniqueDays} hari</div>
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div class="text-[11px] font-bold uppercase text-slate-500">Total Sesi / JP</div>
          <div class="text-2xl font-extrabold text-amber-700 mt-1">${recap.stats.totalRows} &bull; ${recap.stats.totalJp} JP</div>
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div class="text-[11px] font-bold uppercase text-slate-500">TP Tercapai Penuh</div>
          <div class="text-2xl font-extrabold text-emerald-700 mt-1">${recap.stats.kbmCount > 0 ? formatPercentID(recap.stats.achievedPct) : "-"}</div>
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
          <div class="text-[11px] font-bold uppercase text-slate-500">Rata-rata Kehadiran</div>
          <div class="text-2xl font-extrabold text-indigo-700 mt-1">${recap.stats.hasAtt ? formatPercentID(recap.stats.avgAttPct) : "-"}</div>
        </div>
      </div>

      <section id="jrnPrintArea" class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div class="text-center border-b border-slate-200 pb-3">
          <div class="text-base font-extrabold text-slate-900 uppercase">JURNAL HARIAN MENGAJAR GURU</div>
          <div class="text-sm font-bold text-slate-700">${escapeHtml(profile.satuan_pendidikan)}</div>
          <div class="text-xs text-slate-600 mt-0.5">
            Kelas / Fase: <strong>${escapeHtml(profile.nama_kelas)}${profile.fase ? ` (${escapeHtml(profile.fase)})` : ""}</strong>
            &bull; Periode: <strong>${escapeHtml(recap.periodLabel)}</strong>
            ${uiState.recapSubject !== "all" ? ` &bull; Mapel: <strong>${escapeHtml(uiState.recapSubject)}</strong>` : ""}
          </div>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full border-collapse text-[11px]">
            <thead>
              <tr class="bg-slate-800 text-white">
                <th class="px-2 py-2 border border-slate-400 text-center w-8">No</th>
                <th class="px-2 py-2 border border-slate-400 text-center w-24">Tanggal / Hari</th>
                <th class="px-2 py-2 border border-slate-400 text-center w-20">Jam / JP</th>
                <th class="px-2 py-2 border border-slate-400 text-left w-28">Mapel &amp; TP</th>
                <th class="px-2 py-2 border border-slate-400 text-left w-40">Materi Pokok</th>
                <th class="px-2 py-2 border border-slate-400 text-left">Kegiatan &amp; Media</th>
                <th class="px-2 py-2 border border-slate-400 text-center w-20">Status TP</th>
                <th class="px-2 py-2 border border-slate-400 text-center w-24">H / S / I / A</th>
                <th class="px-2 py-2 border border-slate-400 text-left w-40">Refleksi &amp; Tindak Lanjut</th>
              </tr>
            </thead>
            <tbody>
              ${recap.rows.length > 0
                ? recap.rows.map((r, i) => `
                    <tr class="align-top ${i % 2 === 1 ? "bg-slate-50/70" : "bg-white"}">
                      <td class="px-2 py-1.5 border border-slate-300 text-center">${i + 1}</td>
                      <td class="px-2 py-1.5 border border-slate-300 text-center whitespace-nowrap">
                        <div class="font-bold">${escapeHtml(formatShortDateID(r.date))}</div>
                        <div class="text-[10px] text-slate-500">${escapeHtml(r.dayName)}</div>
                      </td>
                      <td class="px-2 py-1.5 border border-slate-300 text-center">
                        <div>${escapeHtml(r.jam_ke)}</div>
                        <div class="font-bold">${r.alokasi_jp > 0 ? `P${r.pertemuan_ke} · ${r.alokasi_jp} JP` : "-"}</div>
                      </td>
                      <td class="px-2 py-1.5 border border-slate-300">
                        <div class="font-bold text-slate-900">${escapeHtml(r.mata_pelajaran)}</div>
                        <div class="text-[10px] font-bold text-indigo-800">${escapeHtml(r.kode_tp)}</div>
                      </td>
                      <td class="px-2 py-1.5 border border-slate-300 font-medium">${escapeHtml(r.materi_pokok)}</td>
                      <td class="px-2 py-1.5 border border-slate-300 leading-snug">
                        <div class="whitespace-pre-line">${escapeHtml(r.kegiatan)}</div>
                        ${r.media_sumber && r.media_sumber !== "-" ? `<div class="text-[10px] text-slate-500 mt-0.5">Media: ${escapeHtml(r.media_sumber)}</div>` : ""}
                      </td>
                      <td class="px-2 py-1.5 border border-slate-300 text-center font-semibold">${escapeHtml(r.ketercapaian_label)}</td>
                      <td class="px-2 py-1.5 border border-slate-300 text-center whitespace-nowrap">
                        ${r.total_att > 0
                          ? `<div>${r.H}/${r.S}/${r.I}/${r.A}</div><div class="text-[10px] font-bold text-emerald-700">${formatPercentID(r.pct_att)}</div>`
                          : "-"}
                      </td>
                      <td class="px-2 py-1.5 border border-slate-300 leading-snug">
                        ${r.refleksi ? `<div><strong>Ref:</strong> ${escapeHtml(r.refleksi)}</div>` : ""}
                        ${r.tindak_lanjut ? `<div><strong>TL:</strong> ${escapeHtml(r.tindak_lanjut)}</div>` : ""}
                        ${!r.refleksi && !r.tindak_lanjut ? "-" : ""}
                      </td>
                    </tr>`).join("")
                : `<tr><td colspan="9" class="px-4 py-8 border border-slate-300 text-center text-slate-400">Belum ada data jurnal pada periode ini.</td></tr>`}
            </tbody>
          </table>
        </div>

        <div class="grid grid-cols-2 gap-8 pt-6 text-xs text-slate-800">
          <div class="text-center space-y-12">
            <div>
              <div>Mengetahui,</div>
              <div class="font-bold">Kepala Sekolah</div>
            </div>
            <div>
              <div class="font-bold underline">${escapeHtml(profile.nama_kepsek)}</div>
              <div>NIP. ${escapeHtml(profile.nip_kepsek)}</div>
            </div>
          </div>
          <div class="text-center space-y-12">
            <div>
              <div>${escapeHtml(profile.kota)}, ${escapeHtml(getTodayIndonesian())}</div>
              <div class="font-bold">Guru / Wali Kelas</div>
            </div>
            <div>
              <div class="font-bold underline">${escapeHtml(profile.nama_penyusun)}</div>
              <div>NIP. ${escapeHtml(profile.nip_penyusun)}</div>
            </div>
          </div>
        </div>
      </section>
    `;

    root.querySelector("#jrnRecapMode")?.addEventListener("change", (e) => {
      uiState.recapMode = e.target.value;
      renderRecapTab(root);
    });
    root.querySelector("#jrnRecapMonth")?.addEventListener("change", (e) => {
      uiState.recapMonth = parseInt(e.target.value, 10);
      renderRecapTab(root);
    });
    root.querySelector("#jrnRecapYear")?.addEventListener("change", (e) => {
      const y = parseInt(e.target.value, 10);
      if (y >= 2020 && y <= 2045) {
        uiState.recapYear = y;
        renderRecapTab(root);
      }
    });
    root.querySelector("#jrnRecapSem")?.addEventListener("change", (e) => {
      uiState.recapSemester = parseInt(e.target.value, 10) === 2 ? 2 : 1;
      renderRecapTab(root);
    });
    root.querySelector("#jrnRecapTA")?.addEventListener("change", (e) => {
      uiState.recapTahunAjaran = e.target.value.trim() || DEFAULT_TAHUN_AJARAN;
      renderRecapTab(root);
    });
    root.querySelector("#jrnRecapSubj")?.addEventListener("change", (e) => {
      uiState.recapSubject = e.target.value;
      renderRecapTab(root);
    });

    root.querySelector("#jrnExportXlsxBtn")?.addEventListener("click", exportJournalToExcel);
    root.querySelector("#jrnExportDocxBtn")?.addEventListener("click", exportJournalToDocx);
    root.querySelector("#jrnPrintBtn")?.addEventListener("click", () => {
      document.body.classList.add("printing-journal");
      const cleanup = () => document.body.classList.remove("printing-journal");
      window.addEventListener("afterprint", cleanup, { once: true });
      window.print();
      setTimeout(cleanup, 1500);
    });
  }

  // =========================================================================
  // 9. EKSPOR EXCEL (.xlsx via ExcelJS) — 2 SHEET + RUMUS + TANDA TANGAN
  // =========================================================================
  async function exportJournalToExcel() {
    if (!window.ExcelJS) {
      showToast("Library ExcelJS belum termuat. Periksa koneksi internet.", "error");
      return;
    }

    const classId = getActiveClassId();
    const profile = getActiveProfile(classId);
    const recap = getRecapRows(classId);

    if (recap.rows.length === 0) {
      showToast("Tidak ada data jurnal pada periode ini untuk diekspor.", "error");
      return;
    }

    const wb = new window.ExcelJS.Workbook();
    wb.creator = profile.nama_penyusun;
    wb.created = new Date();

    const thinBorder = {
      top: { style: "thin", color: { argb: "FF64748B" } },
      bottom: { style: "thin", color: { argb: "FF64748B" } },
      left: { style: "thin", color: { argb: "FF64748B" } },
      right: { style: "thin", color: { argb: "FF64748B" } }
    };

    const ws = wb.addWorksheet(safeSheetName("Jurnal Harian"), {
      pageSetup: {
        paperSize: 9,
        orientation: "landscape",
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 }
      }
    });

    const colWidths = [5, 11, 9, 10, 5.5, 16, 9, 24, 34, 18, 13, 4.5, 4.5, 4.5, 4.5, 8.5, 28];
    ws.columns = colWidths.map((w) => ({ width: w }));
    const totalCols = colWidths.length;

    ws.mergeCells(1, 1, 1, totalCols);
    ws.getCell(1, 1).value = "JURNAL HARIAN MENGAJAR GURU";
    ws.getCell(1, 1).font = { name: "Calibri", size: 14, bold: true, color: { argb: "FF0F172A" } };
    ws.getCell(1, 1).alignment = { horizontal: "center", vertical: "middle" };
    ws.getRow(1).height = 24;

    ws.mergeCells(2, 1, 2, totalCols);
    ws.getCell(2, 1).value = `${profile.satuan_pendidikan.toUpperCase()}  |  KELAS / FASE: ${profile.nama_kelas}${profile.fase ? ` (${profile.fase})` : ""}  |  PERIODE: ${recap.periodLabel.toUpperCase()}`;
    ws.getCell(2, 1).font = { name: "Calibri", size: 10, bold: true, color: { argb: "FF1E3A8A" } };
    ws.getCell(2, 1).alignment = { horizontal: "center", vertical: "middle" };
    ws.getRow(2).height = 19;

    ws.mergeCells(3, 1, 3, 9);
    ws.getCell(3, 1).value = `Guru / Wali Kelas : ${profile.nama_penyusun} (NIP. ${profile.nip_penyusun})`;
    ws.getCell(3, 1).font = { name: "Calibri", size: 9.5 };
    ws.mergeCells(3, 10, 3, totalCols);
    ws.getCell(3, 10).value = uiState.recapSubject !== "all" ? `Mata Pelajaran : ${uiState.recapSubject}` : "Mata Pelajaran : Semua Mata Pelajaran";
    ws.getCell(3, 10).font = { name: "Calibri", size: 9.5, bold: true };
    ws.getCell(3, 10).alignment = { horizontal: "right" };

    const headers = [
      "No", "Tanggal", "Hari", "Jam Ke-", "JP", "Mata Pelajaran", "Kode TP",
      "Materi Pokok", "Ringkasan Kegiatan", "Media / Sumber", "Ketercapaian",
      "H", "S", "I", "A", "% Hadir", "Refleksi & Tindak Lanjut"
    ];

    const rHdr = 5;
    headers.forEach((h, i) => {
      const c = ws.getCell(rHdr, i + 1);
      c.value = h;
      c.font = { name: "Calibri", size: 9, bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A8A" } };
      c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      c.border = thinBorder;
    });
    ws.getRow(rHdr).height = 24;
    ws.views = [{ state: "frozen", ySplit: rHdr }];

    const firstDataRow = 6;
    recap.rows.forEach((r, idx) => {
      const rowNum = firstDataRow + idx;
      const refTL = [
        r.refleksi ? `Refleksi: ${r.refleksi}` : "",
        r.tindak_lanjut ? `Tindak Lanjut: ${r.tindak_lanjut}` : ""
      ].filter(Boolean).join("\n") || "-";

      const vals = [
        idx + 1, formatShortDateID(r.date), r.dayName, r.jam_ke, r.alokasi_jp,
        r.mata_pelajaran, r.kode_tp, r.materi_pokok, r.kegiatan, r.media_sumber,
        r.ketercapaian_label,
        r.total_att > 0 ? r.H : "",
        r.total_att > 0 ? r.S : "",
        r.total_att > 0 ? r.I : "",
        r.total_att > 0 ? r.A : "",
        r.total_att > 0 ? { formula: `IF(SUM(L${rowNum}:O${rowNum})=0,0,L${rowNum}/SUM(L${rowNum}:O${rowNum}))`, result: r.pct_att / 100 } : "",
        refTL
      ];

      vals.forEach((v, ci) => {
        const cell = ws.getCell(rowNum, ci + 1);
        cell.value = v;
        cell.border = thinBorder;
        cell.font = { name: "Calibri", size: 8.5, bold: ci === 4 || ci === 6 };
        cell.alignment = {
          vertical: "top",
          wrapText: true,
          horizontal: [0, 1, 2, 3, 4, 6, 10, 11, 12, 13, 14, 15].includes(ci) ? "center" : "left"
        };
        if (ci === 15 && r.total_att > 0) cell.numFmt = "0.0%";
        if (ci === 10 && r.ketercapaian_label !== "-") {
          const meta = ACHIEVEMENT_META[r.ketercapaian] || ACHIEVEMENT_META.tercapai;
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: meta.excelBg } };
          cell.font = { name: "Calibri", size: 8.5, bold: true, color: { argb: meta.excelText } };
        }
      });

      ws.getRow(rowNum).height = estimateExcelRowHeight([
        [r.materi_pokok, colWidths[7]],
        [r.kegiatan, colWidths[8]],
        [r.media_sumber, colWidths[9]],
        [refTL, colWidths[16]]
      ], 20, 12.5);
    });

    const lastDataRow = firstDataRow + recap.rows.length - 1;
    const sumRow = lastDataRow + 1;
    ws.mergeCells(sumRow, 1, sumRow, 4);
    ws.getCell(sumRow, 1).value = `TOTAL (${recap.stats.uniqueDays} Hari / ${recap.stats.totalRows} Baris)`;
    ws.getCell(sumRow, 1).font = { name: "Calibri", size: 9, bold: true };
    ws.getCell(sumRow, 1).alignment = { horizontal: "right", vertical: "middle" };
    ws.getCell(sumRow, 5).value = { formula: `SUM(E${firstDataRow}:E${lastDataRow})`, result: recap.stats.totalJp };
    ws.getCell(sumRow, 5).font = { name: "Calibri", size: 9, bold: true };
    ws.getCell(sumRow, 5).alignment = { horizontal: "center", vertical: "middle" };

    ws.mergeCells(sumRow, 6, sumRow, 15);
    ws.getCell(sumRow, 6).value = `TP Tercapai: ${recap.stats.achievedCount} / ${recap.stats.kbmCount} sesi KBM (${formatPercentID(recap.stats.achievedPct)})`;
    ws.getCell(sumRow, 6).font = { name: "Calibri", size: 9, bold: true };
    ws.getCell(sumRow, 6).alignment = { horizontal: "right", vertical: "middle" };

    if (recap.stats.hasAtt) {
      ws.getCell(sumRow, 16).value = {
        formula: `IFERROR(AVERAGE(P${firstDataRow}:P${lastDataRow}),0)`,
        result: recap.stats.avgAttPct / 100
      };
      ws.getCell(sumRow, 16).numFmt = "0.0%";
      ws.getCell(sumRow, 16).font = { name: "Calibri", size: 9, bold: true, color: { argb: "FF065F46" } };
      ws.getCell(sumRow, 16).alignment = { horizontal: "center", vertical: "middle" };
    }
    for (let c = 1; c <= totalCols; c += 1) {
      ws.getCell(sumRow, c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
      ws.getCell(sumRow, c).border = thinBorder;
    }
    ws.getRow(sumRow).height = 21;

    const sigStart = sumRow + 2;
    ws.mergeCells(sigStart, 2, sigStart, 7);
    ws.getCell(sigStart, 2).value = "Mengetahui,";
    ws.getCell(sigStart, 2).alignment = { horizontal: "center" };
    ws.mergeCells(sigStart, 11, sigStart, totalCols);
    ws.getCell(sigStart, 11).value = `${profile.kota}, ${getTodayIndonesian()}`;
    ws.getCell(sigStart, 11).alignment = { horizontal: "center" };

    ws.mergeCells(sigStart + 1, 2, sigStart + 1, 7);
    ws.getCell(sigStart + 1, 2).value = "Kepala Sekolah";
    ws.getCell(sigStart + 1, 2).font = { bold: true };
    ws.getCell(sigStart + 1, 2).alignment = { horizontal: "center" };
    ws.mergeCells(sigStart + 1, 11, sigStart + 1, totalCols);
    ws.getCell(sigStart + 1, 11).value = "Guru / Wali Kelas";
    ws.getCell(sigStart + 1, 11).font = { bold: true };
    ws.getCell(sigStart + 1, 11).alignment = { horizontal: "center" };

    ws.mergeCells(sigStart + 5, 2, sigStart + 5, 7);
    ws.getCell(sigStart + 5, 2).value = profile.nama_kepsek;
    ws.getCell(sigStart + 5, 2).font = { bold: true, underline: true };
    ws.getCell(sigStart + 5, 2).alignment = { horizontal: "center" };
    ws.mergeCells(sigStart + 5, 11, sigStart + 5, totalCols);
    ws.getCell(sigStart + 5, 11).value = profile.nama_penyusun;
    ws.getCell(sigStart + 5, 11).font = { bold: true, underline: true };
    ws.getCell(sigStart + 5, 11).alignment = { horizontal: "center" };

    ws.mergeCells(sigStart + 6, 2, sigStart + 6, 7);
    ws.getCell(sigStart + 6, 2).value = `NIP. ${profile.nip_kepsek}`;
    ws.getCell(sigStart + 6, 2).alignment = { horizontal: "center" };
    ws.mergeCells(sigStart + 6, 11, sigStart + 6, totalCols);
    ws.getCell(sigStart + 6, 11).value = `NIP. ${profile.nip_penyusun}`;
    ws.getCell(sigStart + 6, 11).alignment = { horizontal: "center" };

    const ws2 = wb.addWorksheet(safeSheetName("Progres JP vs Prota"), {
      pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
    });
    ws2.columns = [
      { width: 6 }, { width: 28 }, { width: 15 }, { width: 15 }, { width: 14 }, { width: 14 }, { width: 14 }
    ];
    ws2.mergeCells("A1:G1");
    ws2.getCell("A1").value = "PROGRES REALISASI JP JURNAL VS TARGET PROTA";
    ws2.getCell("A1").font = { name: "Calibri", size: 13, bold: true };
    ws2.getCell("A1").alignment = { horizontal: "center" };
    ws2.mergeCells("A2:G2");
    ws2.getCell("A2").value = `${profile.satuan_pendidikan} — ${profile.nama_kelas} (${recap.periodLabel})`;
    ws2.getCell("A2").font = { name: "Calibri", size: 10, color: { argb: "FF334155" } };
    ws2.getCell("A2").alignment = { horizontal: "center" };

    const pHeaders = ["No", "Mata Pelajaran", "Target Prota (JP)", "Realisasi Jurnal (JP)", "Sesi", "Sisa (JP)", "% Realisasi"];
    pHeaders.forEach((h, i) => {
      const c = ws2.getCell(4, i + 1);
      c.value = h;
      c.font = { bold: true, size: 9.5, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF334155" } };
      c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      c.border = thinBorder;
    });
    ws2.getRow(4).height = 22;

    const semArg = uiState.recapMode === "semester" ? uiState.recapSemester : (uiState.recapMonth >= 6 ? 1 : 2);
    const monthArg = uiState.recapMode === "month"
      ? `${uiState.recapYear}-${String(uiState.recapMonth + 1).padStart(2, "0")}`
      : "all";
    const taArg = uiState.recapMode === "semester" ? uiState.recapTahunAjaran : null;
    const progRows = buildProgressComparisonRows(classId, semArg, monthArg, taArg);

    progRows.forEach((pr, idx) => {
      const rn = 5 + idx;
      ws2.getCell(rn, 1).value = idx + 1;
      ws2.getCell(rn, 2).value = pr.mata_pelajaran;
      ws2.getCell(rn, 3).value = pr.target_jp;
      ws2.getCell(rn, 4).value = pr.realized_jp;
      ws2.getCell(rn, 5).value = pr.sessions;
      ws2.getCell(rn, 6).value = { formula: `C${rn}-D${rn}`, result: pr.remaining_jp };
      ws2.getCell(rn, 7).value = { formula: `IF(C${rn}=0,0,D${rn}/C${rn})`, result: pr.target_jp > 0 ? pr.realized_jp / pr.target_jp : 0 };
      ws2.getCell(rn, 7).numFmt = "0.0%";
      for (let c = 1; c <= 7; c += 1) {
        const cell = ws2.getCell(rn, c);
        cell.border = thinBorder;
        cell.font = { size: 9.5, bold: c === 2 || c === 4 };
        cell.alignment = { horizontal: c === 2 ? "left" : "center", vertical: "middle" };
      }
    });

    const buffer = await wb.xlsx.writeBuffer();
    const fname = `Jurnal_Harian_${sanitizeFilename(profile.nama_kelas)}_${sanitizeFilename(recap.periodLabel)}.xlsx`;
    downloadBlob(
      new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
      fname
    );
    showToast(`Berhasil mengunduh ${fname}`, "success");
  }

  // =========================================================================
  // 10. EKSPOR WORD (.docx via docx.js) — LANDSCAPE A4 + TANDA TANGAN
  // =========================================================================
  async function exportJournalToDocx() {
    if (!window.docx) {
      showToast("Library docx.js belum termuat. Periksa koneksi internet.", "error");
      return;
    }

    const classId = getActiveClassId();
    const profile = getActiveProfile(classId);
    const recap = getRecapRows(classId);
    if (recap.rows.length === 0) {
      showToast("Tidak ada data jurnal pada periode ini untuk diekspor.", "error");
      return;
    }

    const {
      Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
      WidthType, AlignmentType, BorderStyle, ShadingType, VerticalAlign, PageOrientation
    } = window.docx;

    const FONT = "Calibri";
    const W = 15398;
    const cols = [520, 1280, 960, 1650, 2150, 3250, 1180, 1300, 3108];

    const THIN = {
      top: { style: BorderStyle.SINGLE, size: 4, color: "64748B" },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: "64748B" },
      left: { style: BorderStyle.SINGLE, size: 4, color: "64748B" },
      right: { style: BorderStyle.SINGLE, size: 4, color: "64748B" }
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
      verticalAlign: opts.vAlign || VerticalAlign.TOP,
      columnSpan: opts.colSpan,
      margins: { top: 60, bottom: 60, left: 75, right: 75 },
      children: String(text ?? "").split(/\r?\n/).map((line) => new Paragraph({
        alignment: opts.alignment || AlignmentType.LEFT,
        spacing: { before: 10, after: 10 },
        children: [new TextRun({
          text: line || " ",
          font: FONT,
          size: opts.size || 16,
          bold: Boolean(opts.bold),
          underline: opts.underline ? {} : undefined,
          color: opts.color || "0F172A"
        })]
      }))
    });

    const dataRows = recap.rows.map((r, i) => {
      const refTL = [
        r.refleksi ? `Ref: ${r.refleksi}` : "",
        r.tindak_lanjut ? `TL: ${r.tindak_lanjut}` : ""
      ].filter(Boolean).join("\n") || "-";
      const kegText = r.media_sumber && r.media_sumber !== "-"
        ? `${r.kegiatan}\nMedia: ${r.media_sumber}`
        : r.kegiatan;
      const attText = r.total_att > 0
        ? `H:${r.H} S:${r.S}\nI:${r.I} A:${r.A}\n(${formatPercentID(r.pct_att)})`
        : "-";

      return new TableRow({
        children: [
          mkCell(String(i + 1), cols[0], { alignment: AlignmentType.CENTER }),
          mkCell(`${formatShortDateID(r.date)}\n${r.dayName}`, cols[1], { alignment: AlignmentType.CENTER }),
          mkCell(`${r.jam_ke}\n${r.alokasi_jp > 0 ? `P${r.pertemuan_ke} · ${r.alokasi_jp} JP` : "-"}`, cols[2], { alignment: AlignmentType.CENTER }),
          mkCell(`${r.mata_pelajaran}\n${r.kode_tp}`, cols[3], { bold: true }),
          mkCell(r.materi_pokok, cols[4]),
          mkCell(kegText, cols[5]),
          mkCell(r.ketercapaian_label, cols[6], { alignment: AlignmentType.CENTER }),
          mkCell(attText, cols[7], { alignment: AlignmentType.CENTER }),
          mkCell(refTL, cols[8])
        ]
      });
    });

    const doc = new Document({
      creator: profile.nama_penyusun,
      title: `Jurnal Harian - ${profile.nama_kelas} - ${recap.periodLabel}`,
      sections: [{
        properties: {
          page: {
            size: { width: 11906, height: 16838, orientation: PageOrientation.LANDSCAPE },
            margin: { top: 720, right: 720, bottom: 720, left: 720 }
          }
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 30 },
            children: [new TextRun({ text: "JURNAL HARIAN MENGAJAR GURU", font: FONT, size: 28, bold: true, color: "0F172A" })]
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 40 },
            children: [new TextRun({ text: profile.satuan_pendidikan.toUpperCase(), font: FONT, size: 22, bold: true, color: "1E3A8A" })]
          }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 140 },
            children: [new TextRun({
              text: `Kelas / Fase: ${profile.nama_kelas}${profile.fase ? ` (${profile.fase})` : ""}   |   Periode: ${recap.periodLabel}   |   Total: ${recap.stats.uniqueDays} hari / ${recap.stats.totalJp} JP`,
              font: FONT,
              size: 18,
              color: "334155"
            })]
          }),
          new Table({
            width: { size: W, type: WidthType.DXA },
            columnWidths: cols,
            rows: [
              new TableRow({
                tableHeader: true,
                children: [
                  mkCell("No", cols[0], { bold: true, fill: "1E3A8A", color: "FFFFFF", alignment: AlignmentType.CENTER, vAlign: VerticalAlign.CENTER }),
                  mkCell("Tanggal / Hari", cols[1], { bold: true, fill: "1E3A8A", color: "FFFFFF", alignment: AlignmentType.CENTER, vAlign: VerticalAlign.CENTER }),
                  mkCell("Jam / JP", cols[2], { bold: true, fill: "1E3A8A", color: "FFFFFF", alignment: AlignmentType.CENTER, vAlign: VerticalAlign.CENTER }),
                  mkCell("Mapel & TP", cols[3], { bold: true, fill: "1E3A8A", color: "FFFFFF", alignment: AlignmentType.CENTER, vAlign: VerticalAlign.CENTER }),
                  mkCell("Materi Pokok", cols[4], { bold: true, fill: "1E3A8A", color: "FFFFFF", alignment: AlignmentType.CENTER, vAlign: VerticalAlign.CENTER }),
                  mkCell("Kegiatan & Media", cols[5], { bold: true, fill: "1E3A8A", color: "FFFFFF", alignment: AlignmentType.CENTER, vAlign: VerticalAlign.CENTER }),
                  mkCell("Status TP", cols[6], { bold: true, fill: "1E3A8A", color: "FFFFFF", alignment: AlignmentType.CENTER, vAlign: VerticalAlign.CENTER }),
                  mkCell("H / S / I / A", cols[7], { bold: true, fill: "1E3A8A", color: "FFFFFF", alignment: AlignmentType.CENTER, vAlign: VerticalAlign.CENTER }),
                  mkCell("Refleksi & Tindak Lanjut", cols[8], { bold: true, fill: "1E3A8A", color: "FFFFFF", alignment: AlignmentType.CENTER, vAlign: VerticalAlign.CENTER })
                ]
              }),
              ...dataRows
            ]
          }),
          new Paragraph({ spacing: { before: 240, after: 0 } }),
          new Table({
            width: { size: W, type: WidthType.DXA },
            columnWidths: [W / 2, W / 2],
            rows: [
              new TableRow({
                children: [
                  mkCell("Mengetahui,\nKepala Sekolah\n\n\n", W / 2, { borders: NONE, alignment: AlignmentType.CENTER, size: 18 }),
                  mkCell(`${profile.kota}, ${getTodayIndonesian()}\nGuru / Wali Kelas\n\n\n`, W / 2, { borders: NONE, alignment: AlignmentType.CENTER, size: 18 })
                ]
              }),
              new TableRow({
                children: [
                  mkCell(`${profile.nama_kepsek}\nNIP. ${profile.nip_kepsek}`, W / 2, { borders: NONE, alignment: AlignmentType.CENTER, bold: true, size: 18 }),
                  mkCell(`${profile.nama_penyusun}\nNIP. ${profile.nip_penyusun}`, W / 2, { borders: NONE, alignment: AlignmentType.CENTER, bold: true, size: 18 })
                ]
              })
            ]
          })
        ]
      }]
    });

    const blob = await Packer.toBlob(doc);
    const fname = `Jurnal_Harian_${sanitizeFilename(profile.nama_kelas)}_${sanitizeFilename(recap.periodLabel)}.docx`;
    downloadBlob(blob, fname);
    showToast(`Berhasil mengunduh ${fname}`, "success");
  }

  // =========================================================================
  // 11. API PUBLIK & EKSPOR GLOBAL
  // =========================================================================
  function open() {
    store = loadStore();
    uiState.initialized = true;
    renderShell();
  }

  function syncClasses() {
    store = loadStore();
    if (uiState.initialized) {
      const el = document.getElementById("viewJournal");
      if (el && !el.classList.contains("hidden")) {
        renderShell();
      }
    }
  }

  window.getJournalEntriesByDate = (classId, dateStr) => {
    const cid = classId || getActiveClassId();
    if (!uiState.initialized) store = loadStore();
    return getStoredEntry(cid, dateStr);
  };

  window.EduPlanJournal = {
    open,
    syncClasses,
    getState: () => store,
    getEntriesByClass,
    getRealizedJpBySubject,
    getWeeklyProgressForTp
  };
})();
