/**
 * MejaGuru — Modul Absensi Harian, Master Roster & Rekap Bulanan
 * File: attendance.js
 * Global: window.EduPlanAttendance
 *
 * Isolasi Penuh:
 * - Mount dan delegasi event HANYA di dalam #att-view / #attendanceMount
 * - Namespace: awalan att- (`data-att-tab`, `data-att-action`)
 * - 100% lokal (tanpa AI), membaca/menulis murni via window.AppStore
 * - Sinkronisasi lintas modul via window.EventBus dengan ownerKey "attendance"
 * - Notifikasi & konfirmasi murni via window.MejaGuruUI.toast / confirmModal
 */
(function (global) {
  "use strict";

  const OWNER_KEY = "attendance";
  const STATUS_CYCLE = ["H", "S", "I", "A"];
  const STATUS_META = {
    H: { label: "Hadir", short: "H", badgeCls: "bg-emerald-100 text-emerald-800 border-emerald-300", btnActive: "bg-emerald-600 text-white border-emerald-700" },
    S: { label: "Sakit", short: "S", badgeCls: "bg-amber-100 text-amber-800 border-amber-300", btnActive: "bg-amber-500 text-white border-amber-600" },
    I: { label: "Izin", short: "I", badgeCls: "bg-sky-100 text-sky-800 border-sky-300", btnActive: "bg-sky-600 text-white border-sky-700" },
    A: { label: "Alpha", short: "A", badgeCls: "bg-rose-100 text-rose-800 border-rose-300", btnActive: "bg-rose-600 text-white border-rose-700" }
  };

  const MONTH_NAMES = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];

  const state = {
    initialized: false,
    activeTab: "daily", // "daily" | "roster" | "recap"
    selectedDate: getTodayISO(),
    selectedMonth: getTodayISO().slice(0, 7),
    classId: "",
    classInfo: null,
    students: [],
    dailyMap: {}, // student_id -> { status, note }
    monthlyRecords: [],
    chartInstance: null,
    editingStudentId: null,
    savingKeys: new Set()
  };

  /* ------------------------------------------------------------------ */
  /* UTILITAS DASAR                                                      */
  /* ------------------------------------------------------------------ */

  function getTodayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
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
    const y = Number(parts[0]);
    const m = Number(parts[1]) - 1;
    const d = Number(parts[2]);
    return `${d} ${MONTH_NAMES[m] || ""} ${y}`;
  }

  function formatMonthID(yearMonth) {
    if (!yearMonth) return "-";
    const parts = String(yearMonth).split("-");
    if (parts.length < 2) return yearMonth;
    const y = Number(parts[0]);
    const m = Number(parts[1]) - 1;
    return `${MONTH_NAMES[m] || ""} ${y}`;
  }

  function getDaysInMonth(yearMonth) {
    const parts = String(yearMonth || getTodayISO().slice(0, 7)).split("-");
    const year = Number(parts[0]) || new Date().getFullYear();
    const month = Number(parts[1]) || (new Date().getMonth() + 1);
    return new Date(year, month, 0).getDate();
  }

  function sanitizeFilename(str) {
    return String(str || "Absensi")
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[\\/:*?"<>|\x00-\x1f]+/g, "")
      .replace(/\s+/g, "_")
      .slice(0, 60) || "Absensi";
  }

  function toast(msg, type = "info") {
    if (global.MejaGuruUI && typeof global.MejaGuruUI.toast === "function") {
      global.MejaGuruUI.toast(msg, type);
    } else {
      console.log(`[Absensi][${type}]`, msg);
    }
  }

  async function confirmModal(opts) {
    if (global.MejaGuruUI && typeof global.MejaGuruUI.confirmModal === "function") {
      return global.MejaGuruUI.confirmModal(opts);
    }
    return false;
  }

  function getMount() {
    return document.getElementById("attendanceMount");
  }

  function getViewRoot() {
    return document.getElementById("att-view");
  }

  /* ------------------------------------------------------------------ */
  /* PEMUATAN DATA DARI AppStore                                         */
  /* ------------------------------------------------------------------ */

  async function loadContextAndData() {
    if (!global.AppStore) return;
    const ctx = await global.AppStore.getActiveContext();
    state.classId = ctx.class_id || "";

    const classes = await global.AppStore.getClasses();
    if (!state.classId && classes.length > 0) {
      state.classId = classes[0].id;
    }
    state.classInfo = classes.find((c) => c.id === state.classId) || null;

    if (!state.classId) {
      state.students = [];
      state.dailyMap = {};
      state.monthlyRecords = [];
      return;
    }

    state.students = await global.AppStore.getStudentsByClass(state.classId);

    // Muat absensi harian
    const dailyRows = await global.AppStore.getAttendanceByClassDate(state.classId, state.selectedDate);
    const map = {};
    dailyRows.forEach((r) => {
      map[r.student_id] = {
        status: STATUS_CYCLE.includes(r.status) ? r.status : "H",
        note: String(r.note || "")
      };
    });
    state.dailyMap = map;

    // Muat absensi bulanan jika sedang di tab recap
    if (state.activeTab === "recap") {
      state.monthlyRecords = await global.AppStore.getAttendanceByClassMonth(state.classId, state.selectedMonth);
    }
  }

  /* ------------------------------------------------------------------ */
  /* RENDER UTAMA                                                        */
  /* ------------------------------------------------------------------ */

  function renderEmptyNoClass(mount) {
    mount.innerHTML = `
      <div class="text-center py-10 px-4 space-y-3">
        <div class="text-3xl">🏫</div>
        <h2 class="text-sm sm:text-base font-extrabold text-slate-900">Belum Ada Kelas Aktif</h2>
        <p class="text-xs text-slate-500 max-w-md mx-auto">Buat kelas dan tambahkan daftar murid terlebih dahulu agar Anda bisa mulai mencatat kehadiran harian.</p>
        <button type="button" data-att-action="go-master" class="touch-target px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 transition">Buka Profil &amp; Kelas</button>
      </div>`;
  }

  function renderEmptyNoStudents(mount, allowSwitchTab = true) {
    const switchHtml = allowSwitchTab
      ? `<button type="button" data-att-tab="roster" class="touch-target px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 transition">Tambah / Impor Murid</button>`
      : "";
    return `
      <div class="text-center py-10 px-4 space-y-3 border border-dashed border-slate-300 rounded-2xl bg-slate-50/50">
        <div class="text-3xl">🧑‍🎓</div>
        <h3 class="text-sm font-extrabold text-slate-900">Belum Ada Daftar Murid di ${escapeHtml(state.classInfo?.name || "Kelas Ini")}</h3>
        <p class="text-xs text-slate-500 max-w-md mx-auto">Tambahkan nama murid secara manual atau tempel langsung dari Excel/WhatsApp.</p>
        <div class="flex flex-wrap justify-center gap-2">
          ${switchHtml}
          <button type="button" data-att-action="go-master" class="touch-target px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 transition">Kelola di Profil &amp; Kelas</button>
        </div>
      </div>`;
  }

  function renderShell() {
    const mount = getMount();
    if (!mount) return;

    if (!state.classId || !state.classInfo) {
      destroyChart();
      renderEmptyNoClass(mount);
      return;
    }

    const tabBtnCls = (tab) =>
      state.activeTab === tab
        ? "touch-target px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white shadow-sm transition"
        : "touch-target px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 text-slate-700 hover:bg-slate-200 transition";

    const activeCount = state.students.filter((s) => s.is_active !== false).length;

    mount.innerHTML = `
      <div id="att-container" class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <div class="text-sm font-extrabold text-slate-900">${escapeHtml(state.classInfo.name || "Kelas")}${state.classInfo.fase ? ` <span class="text-xs font-semibold text-slate-500">(${escapeHtml(state.classInfo.fase)})</span>` : ""}</div>
            <div class="text-[11px] text-slate-500">${activeCount} murid aktif • Data tersimpan aman di perangkat ini</div>
          </div>
          <div class="flex flex-wrap gap-1.5" role="tablist" aria-label="Menu Absensi">
            <button type="button" role="tab" data-att-tab="daily" class="${tabBtnCls("daily")}">Absensi Harian</button>
            <button type="button" role="tab" data-att-tab="roster" class="${tabBtnCls("roster")}">Daftar Murid</button>
            <button type="button" role="tab" data-att-tab="recap" class="${tabBtnCls("recap")}">Rekap Bulanan</button>
          </div>
        </div>
        <div id="att-panel-content"></div>
      </div>`;

    if (state.activeTab === "daily") renderDailyPanel();
    else if (state.activeTab === "roster") renderRosterPanel();
    else if (state.activeTab === "recap") renderRecapPanel();
  }

  /* ------------------------------------------------------------------ */
  /* TAB 1: ABSENSI HARIAN CEPAT                                         */
  /* ------------------------------------------------------------------ */

  function computeDailyStats(activeStudents) {
    const stats = { H: 0, S: 0, I: 0, A: 0, total: activeStudents.length, pct: 0 };
    activeStudents.forEach((s) => {
      const st = state.dailyMap[s.id]?.status || "H";
      if (st === "H") stats.H += 1;
      else if (st === "S") stats.S += 1;
      else if (st === "I") stats.I += 1;
      else if (st === "A") stats.A += 1;
    });
    stats.pct = stats.total > 0 ? Math.round((stats.H / stats.total) * 100) : 0;
    return stats;
  }

  function updateDailyCountersDOM() {
    const activeStudents = state.students.filter((s) => s.is_active !== false);
    const stats = computeDailyStats(activeStudents);
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };
    set("att-stat-h", stats.H);
    set("att-stat-s", stats.S);
    set("att-stat-i", stats.I);
    set("att-stat-a", stats.A);
    set("att-stat-pct", `${stats.pct}%`);
  }

  function renderDailyPanel() {
    const panel = document.getElementById("att-panel-content");
    if (!panel) return;
    destroyChart();

    const activeStudents = state.students.filter((s) => s.is_active !== false);
    if (activeStudents.length === 0) {
      panel.innerHTML = renderEmptyNoStudents(panel, true);
      return;
    }

    const stats = computeDailyStats(activeStudents);

    panel.innerHTML = `
      <div class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <label for="att-date-input" class="text-xs font-bold text-slate-700">Tanggal:</label>
            <input id="att-date-input" type="date" value="${escapeHtml(state.selectedDate)}" class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <div class="flex flex-wrap gap-2">
            <button type="button" data-att-action="mark-all-present" class="touch-target px-3.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-700 hover:bg-emerald-100 transition">Tandai Semua Hadir</button>
            <button type="button" data-att-action="save-daily-batch" class="touch-target px-3.5 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 transition">Simpan Absensi</button>
          </div>
        </div>

        <!-- Live Counter -->
        <div class="grid grid-cols-5 gap-2 text-center">
          <div class="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5">
            <div class="text-[10px] font-bold text-emerald-700 uppercase">Hadir</div>
            <div id="att-stat-h" class="text-base sm:text-lg font-extrabold text-emerald-800">${stats.H}</div>
          </div>
          <div class="rounded-xl bg-amber-50 border border-amber-200 p-2.5">
            <div class="text-[10px] font-bold text-amber-700 uppercase">Sakit</div>
            <div id="att-stat-s" class="text-base sm:text-lg font-extrabold text-amber-800">${stats.S}</div>
          </div>
          <div class="rounded-xl bg-sky-50 border border-sky-200 p-2.5">
            <div class="text-[10px] font-bold text-sky-700 uppercase">Izin</div>
            <div id="att-stat-i" class="text-base sm:text-lg font-extrabold text-sky-800">${stats.I}</div>
          </div>
          <div class="rounded-xl bg-rose-50 border border-rose-200 p-2.5">
            <div class="text-[10px] font-bold text-rose-700 uppercase">Alpha</div>
            <div id="att-stat-a" class="text-base sm:text-lg font-extrabold text-rose-800">${stats.A}</div>
          </div>
          <div class="rounded-xl bg-indigo-50 border border-indigo-200 p-2.5">
            <div class="text-[10px] font-bold text-indigo-700 uppercase">% Hadir</div>
            <div id="att-stat-pct" class="text-base sm:text-lg font-extrabold text-indigo-800">${stats.pct}%</div>
          </div>
        </div>

        <!-- Daftar Input Cepat -->
        <div class="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden bg-white">
          ${activeStudents
            .map((stu, idx) => {
              const cur = state.dailyMap[stu.id] || { status: "H", note: "" };
              const buttons = STATUS_CYCLE.map((code) => {
                const isActive = cur.status === code;
                const cls = isActive
                  ? STATUS_META[code].btnActive
                  : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100";
                return `<button type="button" data-att-action="set-status" data-att-student-id="${escapeHtml(stu.id)}" data-att-status="${code}" class="touch-target min-w-[40px] px-2.5 py-1.5 rounded-lg border text-xs font-extrabold transition ${cls}" title="${STATUS_META[code].label}">${code}</button>`;
              }).join("");

              return `
                <div class="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 hover:bg-slate-50/70 transition">
                  <div class="flex items-center gap-2.5 min-w-0 flex-1">
                    <span class="w-7 h-7 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-bold flex items-center justify-center shrink-0">${stu.absen_no || idx + 1}</span>
                    <div class="min-w-0">
                      <div class="text-xs sm:text-sm font-bold text-slate-900 truncate">${escapeHtml(stu.name)}</div>
                      ${stu.gender ? `<div class="text-[10px] text-slate-400">${stu.gender === "L" ? "Laki-laki" : "Perempuan"}</div>` : ""}
                    </div>
                  </div>
                  <div class="flex flex-wrap items-center gap-1.5">
                    ${buttons}
                    <input type="text" data-att-note-for="${escapeHtml(stu.id)}" value="${escapeHtml(cur.note)}" placeholder="Catatan..." class="w-full sm:w-36 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500" />
                  </div>
                </div>`;
            })
            .join("")}
        </div>
      </div>`;
  }

  async function saveSingleAttendance(studentId, status, note) {
    if (!state.classId || !state.selectedDate || !studentId) return;
    state.dailyMap[studentId] = { status, note: String(note || "") };
    updateDailyCountersDOM();
    if (global.MejaGuruUI?.setSaveStatus) {
      global.MejaGuruUI.setSaveStatus("saving", "Menyimpan absensi...");
    }
    try {
      await global.AppStore.saveAttendanceRecord({
        class_id: state.classId,
        date: state.selectedDate,
        student_id: studentId,
        status,
        note: String(note || "")
      });
      if (global.MejaGuruUI?.setSaveStatus) {
        global.MejaGuruUI.setSaveStatus("saved", "Tersimpan aman di perangkat ini");
      }
    } catch {
      toast("Gagal menyimpan absensi murid.", "error");
    }
  }

  async function markAllPresent() {
    const activeStudents = state.students.filter((s) => s.is_active !== false);
    if (!activeStudents.length) return;
    for (const stu of activeStudents) {
      const note = state.dailyMap[stu.id]?.note || "";
      state.dailyMap[stu.id] = { status: "H", note };
      await global.AppStore.saveAttendanceRecord({
        class_id: state.classId,
        date: state.selectedDate,
        student_id: stu.id,
        status: "H",
        note
      });
    }
    renderDailyPanel();
    toast("Semua murid ditandai Hadir dan tersimpan.", "success");
  }

  async function saveDailyBatch() {
    const activeStudents = state.students.filter((s) => s.is_active !== false);
    if (!activeStudents.length) return;
    for (const stu of activeStudents) {
      const cur = state.dailyMap[stu.id] || { status: "H", note: "" };
      await global.AppStore.saveAttendanceRecord({
        class_id: state.classId,
        date: state.selectedDate,
        student_id: stu.id,
        status: cur.status,
        note: cur.note
      });
    }
    toast(`Absensi tanggal ${formatDateID(state.selectedDate)} tersimpan.`, "success");
  }

  /* ------------------------------------------------------------------ */
  /* TAB 2: MASTER ROSTER MURID                                          */
  /* ------------------------------------------------------------------ */

  function renderRosterPanel() {
    const panel = document.getElementById("att-panel-content");
    if (!panel) return;
    destroyChart();

    panel.innerHTML = `
      <div class="space-y-4">
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <!-- Tambah / Edit Manual -->
          <form id="att-student-form" class="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div class="text-xs font-extrabold text-slate-900">${state.editingStudentId ? "Edit Data Murid" : "Tambah Murid Baru"}</div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <input id="att-stu-no" type="number" min="1" placeholder="No. Absen" class="rounded-xl border border-slate-300 bg-white px-3 py-2" />
              <input id="att-stu-name" type="text" placeholder="Nama lengkap murid" required class="sm:col-span-2 rounded-xl border border-slate-300 bg-white px-3 py-2" />
            </div>
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <select id="att-stu-gender" class="rounded-xl border border-slate-300 bg-white px-3 py-2">
                <option value="">Jenis Kelamin (opsional)</option>
                <option value="L">Laki-laki (L)</option>
                <option value="P">Perempuan (P)</option>
              </select>
              <select id="att-stu-active" class="rounded-xl border border-slate-300 bg-white px-3 py-2">
                <option value="1">Aktif</option>
                <option value="0">Pindah / Nonaktif</option>
              </select>
              <button type="submit" class="touch-target px-4 py-2 rounded-xl bg-indigo-600 text-white font-bold hover:bg-indigo-700">${state.editingStudentId ? "Simpan Perubahan" : "+ Tambah"}</button>
              ${state.editingStudentId ? `<button type="button" data-att-action="cancel-edit-student" class="touch-target px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-600">Batal</button>` : ""}
            </div>
          </form>

          <!-- Impor Copy-Paste Excel/WA -->
          <div class="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
            <div class="text-xs font-extrabold text-slate-900">Impor Cepat dari Excel / WhatsApp</div>
            <textarea id="att-bulk-paste" rows="3" placeholder="Tempel satu nama per baris. Contoh:&#10;Adi Pratama&#10;Aisyah Rahma&#10;Bima Saputra" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs"></textarea>
            <button type="button" data-att-action="bulk-import" class="touch-target px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800">Impor Daftar Nama</button>
          </div>
        </div>

        <!-- Tabel Roster -->
        ${state.students.length === 0
          ? renderEmptyNoStudents(panel, false)
          : `
          <div class="overflow-x-auto border border-slate-200 rounded-2xl bg-white">
            <table class="w-full text-left border-collapse text-xs">
              <thead class="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px]">
                <tr>
                  <th class="px-3 py-2.5 w-14 text-center">No</th>
                  <th class="px-3 py-2.5">Nama Murid</th>
                  <th class="px-3 py-2.5 w-20 text-center">L/P</th>
                  <th class="px-3 py-2.5 w-28 text-center">Status</th>
                  <th class="px-3 py-2.5 w-36 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-100">
                ${state.students
                  .map((s, idx) => {
                    const isActive = s.is_active !== false;
                    return `
                      <tr class="hover:bg-slate-50/70">
                        <td class="px-3 py-2 text-center font-bold text-slate-500">${s.absen_no || idx + 1}</td>
                        <td class="px-3 py-2 font-bold text-slate-900">${escapeHtml(s.name)}</td>
                        <td class="px-3 py-2 text-center text-slate-600">${escapeHtml(s.gender || "-")}</td>
                        <td class="px-3 py-2 text-center">
                          <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${isActive ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-slate-100 text-slate-500 border border-slate-200"}">${isActive ? "Aktif" : "Pindah"}</span>
                        </td>
                        <td class="px-3 py-2 text-right space-x-1 whitespace-nowrap">
                          <button type="button" data-att-action="edit-student" data-att-student-id="${escapeHtml(s.id)}" class="px-2 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-100">Edit</button>
                          <button type="button" data-att-action="toggle-student-status" data-att-student-id="${escapeHtml(s.id)}" class="px-2 py-1 rounded-lg border border-amber-200 text-[11px] font-semibold text-amber-700 hover:bg-amber-50">${isActive ? "Pindah" : "Aktifkan"}</button>
                          <button type="button" data-att-action="delete-student" data-att-student-id="${escapeHtml(s.id)}" class="px-2 py-1 rounded-lg border border-rose-200 text-[11px] font-semibold text-rose-700 hover:bg-rose-50">Hapus</button>
                        </td>
                      </tr>`;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>`}
      </div>`;
  }

  /* ------------------------------------------------------------------ */
  /* TAB 3: REKAP BULANAN, CHART.JS & EKSPOR EXCEL (.XLSX)               */
  /* ------------------------------------------------------------------ */

  function destroyChart() {
    if (state.chartInstance) {
      state.chartInstance.destroy();
      state.chartInstance = null;
    }
  }

  function buildMonthlyMatrix() {
    const days = getDaysInMonth(state.selectedMonth);
    const activeStudents = state.students.filter((s) => s.is_active !== false);
    const lookup = {};
    state.monthlyRecords.forEach((r) => {
      const dayNum = Number(String(r.date || "").slice(8, 10));
      if (!dayNum) return;
      if (!lookup[r.student_id]) lookup[r.student_id] = {};
      lookup[r.student_id][dayNum] = r.status;
    });

    const totals = { H: 0, S: 0, I: 0, A: 0 };
    const rows = activeStudents.map((stu, idx) => {
      const perDay = {};
      const count = { H: 0, S: 0, I: 0, A: 0 };
      for (let d = 1; d <= days; d += 1) {
        const st = lookup[stu.id]?.[d] || "";
        perDay[d] = st;
        if (st && count[st] !== undefined) {
          count[st] += 1;
          totals[st] += 1;
        }
      }
      const recorded = count.H + count.S + count.I + count.A;
      const pct = recorded > 0 ? Math.round((count.H / recorded) * 100) : 0;
      return { student: stu, no: stu.absen_no || idx + 1, perDay, count, recorded, pct };
    });

    return { days, rows, totals };
  }

  function renderRecapPanel() {
    const panel = document.getElementById("att-panel-content");
    if (!panel) return;
    destroyChart();

    const activeStudents = state.students.filter((s) => s.is_active !== false);
    if (activeStudents.length === 0) {
      panel.innerHTML = renderEmptyNoStudents(panel, true);
      return;
    }

    const { days, rows, totals } = buildMonthlyMatrix();
    const dayHeaders = Array.from({ length: days }, (_, i) => `<th class="px-1 py-2 text-center border-l border-slate-200 min-w-[26px]">${i + 1}</th>`).join("");

    panel.innerHTML = `
      <div class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <label for="att-month-input" class="text-xs font-bold text-slate-700">Bulan:</label>
            <input id="att-month-input" type="month" value="${escapeHtml(state.selectedMonth)}" class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500" />
          </div>
          <button type="button" data-att-action="export-excel" class="touch-target px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 transition">Unduh Rekap Excel (.xlsx)</button>
        </div>

        <!-- Grafik Kehadiran Chart.js -->
        <div class="rounded-2xl border border-slate-200 bg-white p-4">
          <div class="text-xs font-extrabold text-slate-800 mb-2">Grafik Rekapitulasi — ${escapeHtml(formatMonthID(state.selectedMonth))}</div>
          <div class="h-48 relative">
            <canvas id="att-recap-chart"></canvas>
          </div>
        </div>

        <!-- Tabel Matriks Bulanan -->
        <div class="overflow-x-auto border border-slate-200 rounded-2xl bg-white">
          <table class="w-full text-left border-collapse text-[11px]">
            <thead class="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
              <tr>
                <th class="px-2 py-2 text-center sticky left-0 bg-slate-50 z-10 border-r border-slate-200">No</th>
                <th class="px-3 py-2 sticky left-8 bg-slate-50 z-10 min-w-[160px] border-r border-slate-200">Nama Murid</th>
                ${dayHeaders}
                <th class="px-2 py-2 text-center bg-emerald-50 text-emerald-800 border-l border-slate-200">H</th>
                <th class="px-2 py-2 text-center bg-amber-50 text-amber-800 border-l border-slate-200">S</th>
                <th class="px-2 py-2 text-center bg-sky-50 text-sky-800 border-l border-slate-200">I</th>
                <th class="px-2 py-2 text-center bg-rose-50 text-rose-800 border-l border-slate-200">A</th>
                <th class="px-2 py-2 text-center bg-indigo-50 text-indigo-800 border-l border-slate-200">%</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-100">
              ${rows
                .map((r) => {
                  const cells = Array.from({ length: days }, (_, i) => {
                    const st = r.perDay[i + 1] || "";
                    const colorCls =
                      st === "H" ? "text-emerald-700 font-bold" :
                      st === "S" ? "text-amber-700 font-bold bg-amber-50/50" :
                      st === "I" ? "text-sky-700 font-bold bg-sky-50/50" :
                      st === "A" ? "text-rose-700 font-bold bg-rose-50/50" : "text-slate-300";
                    return `<td class="px-1 py-1.5 text-center border-l border-slate-100 ${colorCls}">${st || "·"}</td>`;
                  }).join("");
                  return `
                    <tr>
                      <td class="px-2 py-1.5 text-center font-bold text-slate-500 sticky left-0 bg-white border-r border-slate-100">${r.no}</td>
                      <td class="px-3 py-1.5 font-semibold text-slate-900 sticky left-8 bg-white border-r border-slate-100 truncate max-w-[180px]">${escapeHtml(r.student.name)}</td>
                      ${cells}
                      <td class="px-2 py-1.5 text-center font-bold text-emerald-700 bg-emerald-50/30 border-l border-slate-200">${r.count.H}</td>
                      <td class="px-2 py-1.5 text-center font-bold text-amber-700 bg-amber-50/30 border-l border-slate-200">${r.count.S}</td>
                      <td class="px-2 py-1.5 text-center font-bold text-sky-700 bg-sky-50/30 border-l border-slate-200">${r.count.I}</td>
                      <td class="px-2 py-1.5 text-center font-bold text-rose-700 bg-rose-50/30 border-l border-slate-200">${r.count.A}</td>
                      <td class="px-2 py-1.5 text-center font-extrabold text-indigo-700 bg-indigo-50/30 border-l border-slate-200">${r.recorded > 0 ? `${r.pct}%` : "-"}</td>
                    </tr>`;
                })
                .join("")}
            </tbody>
          </table>
        </div>
      </div>`;

    const canvas = document.getElementById("att-recap-chart");
    if (canvas && global.Chart) {
      state.chartInstance = new global.Chart(canvas.getContext("2d"), {
        type: "bar",
        data: {
          labels: ["Hadir", "Sakit", "Izin", "Alpha"],
          datasets: [{
            label: "Total Kehadiran",
            data: [totals.H, totals.S, totals.I, totals.A],
            backgroundColor: ["#10b981", "#f59e0b", "#0ea5e9", "#f43f5e"],
            borderRadius: 8
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }
        }
      });
    }
  }

  async function exportMonthlyExcel() {
    if (!global.ExcelJS || typeof global.saveAs !== "function") {
      toast("Komponen ekspor Excel belum siap. Pastikan koneksi internet aktif.", "error");
      return;
    }

    const { days, rows } = buildMonthlyMatrix();
    if (rows.length === 0) {
      toast("Belum ada data murid untuk diekspor.", "warning");
      return;
    }

    const teacher = await global.AppStore.getTeacherProfile();
    const school = await global.AppStore.getSchool();

    const wb = new global.ExcelJS.Workbook();
    wb.creator = "";
    wb.created = new Date();
    const ws = wb.addWorksheet(`Rekap ${formatMonthID(state.selectedMonth)}`);

    // Freeze panes (Header + No & Nama)
    ws.views = [{ state: "frozen", xSplit: 2, ySplit: 5 }];

    const lastDayCol = 2 + days;
    const colH = lastDayCol + 1;
    const colS = lastDayCol + 2;
    const colI = lastDayCol + 3;
    const colA = lastDayCol + 4;
    const colPct = lastDayCol + 5;

    ws.mergeCells(1, 1, 1, colPct);
    const titleCell = ws.getCell(1, 1);
    titleCell.value = `REKAPITULASI ABSENSI BULANAN — ${String(state.classInfo?.name || "").toUpperCase()}`;
    titleCell.font = { bold: true, size: 14 };
    titleCell.alignment = { horizontal: "center", vertical: "middle" };

    ws.mergeCells(2, 1, 2, colPct);
    const subCell = ws.getCell(2, 1);
    subCell.value = `${school?.name ? `${school.name} • ` : ""}Periode: ${formatMonthID(state.selectedMonth)}`;
    subCell.font = { size: 11, italic: true };
    subCell.alignment = { horizontal: "center" };

    ws.getRow(4).height = 10;

    // Header Tabel
    const headerRow = ws.getRow(5);
    headerRow.getCell(1).value = "No";
    headerRow.getCell(2).value = "Nama Murid";
    for (let d = 1; d <= days; d += 1) {
      headerRow.getCell(2 + d).value = d;
    }
    headerRow.getCell(colH).value = "H";
    headerRow.getCell(colS).value = "S";
    headerRow.getCell(colI).value = "I";
    headerRow.getCell(colA).value = "A";
    headerRow.getCell(colPct).value = "% Hadir";

    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 10 };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF312E81" } };
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = {
        top: { style: "thin" }, bottom: { style: "thin" },
        left: { style: "thin" }, right: { style: "thin" }
      };
    });

    ws.getColumn(1).width = 6;
    ws.getColumn(2).width = 28;
    for (let d = 1; d <= days; d += 1) ws.getColumn(2 + d).width = 3.6;
    ws.getColumn(colH).width = 6;
    ws.getColumn(colS).width = 6;
    ws.getColumn(colI).width = 6;
    ws.getColumn(colA).width = 6;
    ws.getColumn(colPct).width = 10;

    const colLetter = (colIdx) => ws.getColumn(colIdx).letter;
    const firstDayL = colLetter(3);
    const lastDayL = colLetter(lastDayCol);
    const hL = colLetter(colH);
    const sL = colLetter(colS);
    const iL = colLetter(colI);
    const aL = colLetter(colA);

    // Data Murid dengan Rumus Dinamis
    const startDataRow = 6;
    rows.forEach((r, idx) => {
      const rowNum = startDataRow + idx;
      const row = ws.getRow(rowNum);
      row.getCell(1).value = r.no;
      row.getCell(2).value = r.student.name;
      for (let d = 1; d <= days; d += 1) {
        row.getCell(2 + d).value = r.perDay[d] || "";
      }
      const range = `${firstDayL}${rowNum}:${lastDayL}${rowNum}`;
      row.getCell(colH).value = { formula: `COUNTIF(${range},"H")` };
      row.getCell(colS).value = { formula: `COUNTIF(${range},"S")` };
      row.getCell(colI).value = { formula: `COUNTIF(${range},"I")` };
      row.getCell(colA).value = { formula: `COUNTIF(${range},"A")` };
      row.getCell(colPct).value = {
        formula: `IF(SUM(${hL}${rowNum}:${aL}${rowNum})>0,${hL}${rowNum}/SUM(${hL}${rowNum}:${aL}${rowNum}),0)`
      };
      row.getCell(colPct).numFmt = "0%";

      row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        if (colNumber > colPct) return;
        cell.border = {
          top: { style: "thin", color: { argb: "FFCBD5E1" } },
          bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
          left: { style: "thin", color: { argb: "FFCBD5E1" } },
          right: { style: "thin", color: { argb: "FFCBD5E1" } }
        };
        cell.alignment = { horizontal: colNumber === 2 ? "left" : "center", vertical: "middle" };
      });
    });

    // Baris Total
    const totalRowNum = startDataRow + rows.length;
    const totalRow = ws.getRow(totalRowNum);
    ws.mergeCells(totalRowNum, 1, totalRowNum, lastDayCol);
    totalRow.getCell(1).value = "TOTAL";
    totalRow.getCell(1).font = { bold: true };
    totalRow.getCell(1).alignment = { horizontal: "right", vertical: "middle" };
    totalRow.getCell(colH).value = { formula: `SUM(${hL}${startDataRow}:${hL}${totalRowNum - 1})` };
    totalRow.getCell(colS).value = { formula: `SUM(${sL}${startDataRow}:${sL}${totalRowNum - 1})` };
    totalRow.getCell(colI).value = { formula: `SUM(${iL}${startDataRow}:${iL}${totalRowNum - 1})` };
    totalRow.getCell(colA).value = { formula: `SUM(${aL}${startDataRow}:${aL}${totalRowNum - 1})` };
    totalRow.getCell(colPct).value = {
      formula: `IF(SUM(${hL}${totalRowNum}:${aL}${totalRowNum})>0,${hL}${totalRowNum}/SUM(${hL}${totalRowNum}:${aL}${totalRowNum}),0)`
    };
    totalRow.getCell(colPct).numFmt = "0%";
    totalRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      if (colNumber > colPct) return;
      cell.font = { bold: true };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
      cell.border = {
        top: { style: "thin" }, bottom: { style: "thin" },
        left: { style: "thin" }, right: { style: "thin" }
      };
    });

    // Tanda Tangan dari AppStore (tanpa placeholder palsu)
    const sigRow = totalRowNum + 3;
    ws.getCell(sigRow, 2).value = "Mengetahui,";
    ws.getCell(sigRow + 1, 2).value = "Kepala Sekolah";
    ws.getCell(sigRow + 5, 2).value = school?.principal_name || "";
    ws.getCell(sigRow + 5, 2).font = { bold: true, underline: true };
    ws.getCell(sigRow + 6, 2).value = school?.principal_nip ? `NIP. ${school.principal_nip}` : "";

    const rightSigCol = Math.max(colH - 3, 5);
    ws.getCell(sigRow, rightSigCol).value = school?.city ? `${school.city}, ${formatDateID(getTodayISO())}` : formatDateID(getTodayISO());
    ws.getCell(sigRow + 1, rightSigCol).value = "Guru Kelas";
    ws.getCell(sigRow + 5, rightSigCol).value = teacher?.name || "";
    ws.getCell(sigRow + 5, rightSigCol).font = { bold: true, underline: true };
    ws.getCell(sigRow + 6, rightSigCol).value = teacher?.nip ? `NIP. ${teacher.nip}` : "";

    // Sematkan Gambar Grafik Chart.js jika tersedia
    const chartCanvas = document.getElementById("att-recap-chart");
    if (chartCanvas) {
      try {
        const imgData = chartCanvas.toDataURL("image/png");
        const imgId = wb.addImage({ base64: imgData, extension: "png" });
        ws.addImage(imgId, {
          tl: { col: 1, row: sigRow + 8 },
          ext: { width: 460, height: 220 }
        });
      } catch {}
    }

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    global.saveAs(blob, `Rekap_Absensi_${sanitizeFilename(state.classInfo?.name)}_${state.selectedMonth}.xlsx`);
    toast("Rekap Excel berhasil diunduh.", "success");
  }

  /* ------------------------------------------------------------------ */
  /* DELEGASI EVENT TERISOLASI DI #att-view                              */
  /* ------------------------------------------------------------------ */

  function bindEventsOnce() {
    if (state.initialized) return;
    const root = getViewRoot();
    if (!root) return;
    state.initialized = true;

    root.addEventListener("click", async (e) => {
      const tabBtn = e.target.closest("[data-att-tab]");
      if (tabBtn) {
        const tab = tabBtn.dataset.attTab;
        if (tab === "daily" || tab === "roster" || tab === "recap") {
          state.activeTab = tab;
          if (tab === "recap") {
            state.monthlyRecords = await global.AppStore.getAttendanceByClassMonth(state.classId, state.selectedMonth);
          }
          renderShell();
        }
        return;
      }

      const actBtn = e.target.closest("[data-att-action]");
      if (!actBtn) return;
      const action = actBtn.dataset.attAction;

      if (action === "go-master") {
        global.MejaGuruUI?.navigateTo?.("master-view", { returnTo: "att-view" });
      } else if (action === "set-status") {
        const stuId = actBtn.dataset.attStudentId;
        const st = actBtn.dataset.attStatus;
        const note = state.dailyMap[stuId]?.note || "";
        await saveSingleAttendance(stuId, st, note);
        renderDailyPanel();
      } else if (action === "mark-all-present") {
        await markAllPresent();
      } else if (action === "save-daily-batch") {
        await saveDailyBatch();
      } else if (action === "bulk-import") {
        const ta = document.getElementById("att-bulk-paste");
        const raw = String(ta?.value || "").trim();
        const rows = raw
          .split(/\r?\n/)
          .map((line) => line.replace(/^\d+[\.\)\-\s]+/, "").trim())
          .filter(Boolean)
          .map((name) => ({ name }));
        if (!rows.length) {
          toast("Tempel minimal satu nama murid terlebih dahulu.", "warning");
          return;
        }
        await global.AppStore.bulkImportStudents(state.classId, rows);
        if (ta) ta.value = "";
        await loadContextAndData();
        renderShell();
        toast(`${rows.length} nama murid berhasil diimpor.`, "success");
      } else if (action === "edit-student") {
        const stu = state.students.find((s) => s.id === actBtn.dataset.attStudentId);
        if (!stu) return;
        state.editingStudentId = stu.id;
        renderRosterPanel();
        document.getElementById("att-stu-no").value = stu.absen_no || "";
        document.getElementById("att-stu-name").value = stu.name || "";
        document.getElementById("att-stu-gender").value = stu.gender || "";
        document.getElementById("att-stu-active").value = stu.is_active === false ? "0" : "1";
      } else if (action === "cancel-edit-student") {
        state.editingStudentId = null;
        renderRosterPanel();
      } else if (action === "toggle-student-status") {
        const stu = state.students.find((s) => s.id === actBtn.dataset.attStudentId);
        if (!stu) return;
        await global.AppStore.saveStudent({ ...stu, is_active: stu.is_active === false });
        await loadContextAndData();
        renderShell();
        toast("Status murid diperbarui.", "success");
      } else if (action === "delete-student") {
        const stu = state.students.find((s) => s.id === actBtn.dataset.attStudentId);
        if (!stu) return;
        const ok = await confirmModal({
          title: "Hapus Data Murid?",
          body: `Data "${stu.name}" akan dihapus dari daftar murid kelas ini.`,
          confirmText: "Ya, Hapus",
          danger: true
        });
        if (ok) {
          await global.AppStore.deleteStudent(stu.id);
          await loadContextAndData();
          renderShell();
          toast("Data murid dihapus.", "success");
        }
      } else if (action === "export-excel") {
        await exportMonthlyExcel();
      }
    });

    root.addEventListener("change", async (e) => {
      if (e.target.id === "att-date-input") {
        state.selectedDate = e.target.value || getTodayISO();
        await loadContextAndData();
        renderDailyPanel();
      } else if (e.target.id === "att-month-input") {
        state.selectedMonth = e.target.value || getTodayISO().slice(0, 7);
        state.monthlyRecords = await global.AppStore.getAttendanceByClassMonth(state.classId, state.selectedMonth);
        renderRecapPanel();
      }
    });

    root.addEventListener("input", async (e) => {
      const noteFor = e.target.dataset?.attNoteFor;
      if (noteFor) {
        const curStatus = state.dailyMap[noteFor]?.status || "H";
        await saveSingleAttendance(noteFor, curStatus, e.target.value);
      }
    });

    root.addEventListener("submit", async (e) => {
      if (e.target.id !== "att-student-form") return;
      e.preventDefault();
      const name = document.getElementById("att-stu-name")?.value.trim() || "";
      if (!name) return;
      const payload = {
        class_id: state.classId,
        absen_no: Number(document.getElementById("att-stu-no")?.value) || 0,
        name,
        gender: document.getElementById("att-stu-gender")?.value || "",
        is_active: document.getElementById("att-stu-active")?.value !== "0"
      };
      if (state.editingStudentId) payload.id = state.editingStudentId;
      await global.AppStore.saveStudent(payload);
      state.editingStudentId = null;
      await loadContextAndData();
      renderShell();
      toast("Data murid tersimpan.", "success");
    });

    // Daftarkan ke EventBus dengan ownerKey "attendance"
    if (global.EventBus && global.EventBus.EVENTS) {
      global.EventBus.on(
        global.EventBus.EVENTS.CONTEXT_CHANGED,
        async () => {
          await loadContextAndData();
          if (!getViewRoot()?.classList.contains("hidden")) renderShell();
        },
        OWNER_KEY
      );

      global.EventBus.on(
        global.EventBus.EVENTS.DATA_UPDATED,
        async (payload) => {
          const relevant = ["classes", "students", "teacher_profiles", "schools"];
          if (payload && relevant.includes(payload.entity)) {
            await loadContextAndData();
            if (!getViewRoot()?.classList.contains("hidden")) renderShell();
          }
        },
        OWNER_KEY
      );
    }
  }

  /* ------------------------------------------------------------------ */
  /* PUBLIC API                                                          */
  /* ------------------------------------------------------------------ */

  async function open() {
    bindEventsOnce();
    await loadContextAndData();
    renderShell();
  }

  global.EduPlanAttendance = Object.freeze({
    open,
    syncClasses: open
  });
})(typeof window !== "undefined" ? window : globalThis);
