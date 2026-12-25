/**
 * MejaGuru — Modul Data Saya & Pengaturan (Fase 2)
 * Satu sumber kebenaran (Single Source of Truth) berbasis IndexedDB (mejaguru_db_v2):
 * - Profil Guru (peran: guru_kelas | guru_mapel | wali_kelas)
 * - Sekolah & Kepala Sekolah
 * - Tahun Ajaran & Semester Aktif
 * - Kelas Tunggal (menggantikan duplikasi syncClassesFromProfiles)
 * - Mata Pelajaran
 * - Murid Lokal (100% tersimpan di browser, tidak dikirim ke AI)
 * - Kalender Akademik, Jadwal Mengajar & Bank CP/TP
 * - Pengaturan: Status Migrasi, Backup/Restore JSON, dan Konfirmasi Hapus Kunci eduplan_*
 */
(() => {
  "use strict";

  const MASTER_TABS = [
    { id: "profil", label: "Profil & Sekolah" },
    { id: "tahun", label: "Tahun & Semester" },
    { id: "kelas", label: "Kelas (Tunggal)" },
    { id: "mapel", label: "Mata Pelajaran" },
    { id: "murid", label: "Murid Lokal" },
    { id: "kalender", label: "Kalender & Jadwal" },
    { id: "cptp", label: "Bank CP/TP" },
    { id: "pengaturan", label: "Pengaturan & Backup" }
  ];

  let activeTab = "profil";
  let activeClassId = "";
  let containerEl = null;

  function storage() {
    return window.MejaGuruStorage;
  }

  function shell() {
    return window.MejaGuruShell;
  }

  function toast(msg, type = "info") {
    if (shell() && typeof shell().showToast === "function") {
      shell().showToast(msg, type);
    } else {
      console.log(`[${type}] ${msg}`);
    }
  }

  async function askConfirm(opts) {
    if (shell() && typeof shell().confirm === "function") {
      return shell().confirm(opts);
    }
    return window.confirm(opts.message || "Lanjutkan?");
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
    containerEl = document.getElementById("viewMasterData");
    if (!containerEl) {
      containerEl = document.createElement("div");
      containerEl.id = "viewMasterData";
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
      "viewDocumentCenter"
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.classList.add("hidden");
        el.classList.remove("flex");
      }
    });
  }

  async function syncTopContext() {
    if (!storage() || !shell()) return;
    const years = await storage().getAll("academic_years");
    const sems = await storage().getAll("semesters");
    const classes = await storage().getAll("classes");
    const profiles = await storage().getAll("teacher_profiles");

    const activeAy = years.find((y) => y.is_active) || years[0];
    const activeSem = sems.find((s) => s.is_active) || sems[0];
    const savedClassId = await storage().getSetting("active_class_id", "");
    const activeCls = classes.find((c) => c.id === savedClassId) || classes[0];
    const activeProf = profiles.find((p) => p.is_active) || profiles[0];

    activeClassId = activeCls?.id || "";

    shell().updateContextBar({
      academicYearLabel: activeAy?.label || "2026/2027",
      semesterLabel: activeSem?.name || "Ganjil",
      classLabel: activeCls?.name || "Belum dipilih",
      role: activeProf?.role || "guru_kelas"
    });
  }

  async function open(tabId = "profil") {
    activeTab = tabId;
    hideOtherViews();
    const el = ensureContainer();
    el.classList.remove("hidden");
    el.classList.add("flex");
    await syncTopContext();
    await render();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  async function openSettings() {
    await open("pengaturan");
  }

  async function render() {
    const el = ensureContainer();
    const tabsHtml = MASTER_TABS.map((t) => {
      const isAct = t.id === activeTab;
      return `
        <button type="button" data-md-tab="${t.id}" class="shrink-0 min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition ${
          isAct
            ? "bg-indigo-600 text-white shadow-sm"
            : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
        }">${escapeHtml(t.label)}</button>`;
    }).join("");

    let bodyHtml = "";
    if (activeTab === "profil") bodyHtml = await renderProfilTab();
    else if (activeTab === "tahun") bodyHtml = await renderTahunTab();
    else if (activeTab === "kelas") bodyHtml = await renderKelasTab();
    else if (activeTab === "mapel") bodyHtml = await renderMapelTab();
    else if (activeTab === "murid") bodyHtml = await renderMuridTab();
    else if (activeTab === "kalender") bodyHtml = await renderKalenderTab();
    else if (activeTab === "cptp") bodyHtml = await renderCpTpTab();
    else if (activeTab === "pengaturan") bodyHtml = await renderPengaturanTab();

    el.innerHTML = `
      <main class="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-5 flex-1">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 class="text-xl font-extrabold text-slate-900">Data Saya &amp; Master Data</h1>
            <p class="text-xs text-slate-500">Satu sumber kebenaran untuk seluruh modul MejaGuru. 100% tersimpan lokal di IndexedDB.</p>
          </div>
          <button type="button" onclick="window.MejaGuruShell && window.MejaGuruShell.navigate('beranda')" class="self-start sm:self-auto px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50">
            &larr; Kembali ke Beranda
          </button>
        </div>

        <div class="flex items-center gap-2 overflow-x-auto pb-1">${tabsHtml}</div>
        <div id="mdTabBody" class="space-y-4">${bodyHtml}</div>
      </main>
    `;

    el.querySelectorAll("[data-md-tab]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        activeTab = btn.dataset.mdTab;
        await render();
      });
    });

    bindTabEvents();
  }

  // ===================================================================
  // TAB 1: PROFIL GURU & SEKOLAH
  // ===================================================================
  async function renderProfilTab() {
    const profiles = await storage().getAll("teacher_profiles");
    const schools = await storage().getAll("schools");
    const activeProf = profiles.find((p) => p.is_active) || profiles[0] || {};
    const activeSchool = schools.find((s) => s.id === activeProf.school_id) || schools[0] || {};

    return `
      <form id="mdProfileForm" class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <h2 class="text-sm sm:text-base font-bold text-slate-900">Identitas Guru &amp; Satuan Pendidikan</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div class="sm:col-span-2">
            <label class="block text-xs font-bold text-slate-700 mb-1">Nama Sekolah / Satuan Pendidikan</label>
            <input type="text" name="school_name" required value="${escapeHtml(activeSchool.name || "")}" placeholder="Contoh: SDN Rawamangun 05 Pagi" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Nama Guru</label>
            <input type="text" name="teacher_name" required value="${escapeHtml(activeProf.name || "")}" placeholder="Nama lengkap & gelar" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">NIP Guru</label>
            <input type="text" name="teacher_nip" value="${escapeHtml(activeProf.nip || "-")}" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Peran Utama</label>
            <select name="role" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold">
              <option value="guru_kelas" ${activeProf.role === "guru_kelas" ? "selected" : ""}>Guru Kelas</option>
              <option value="guru_mapel" ${activeProf.role === "guru_mapel" ? "selected" : ""}>Guru Mata Pelajaran</option>
              <option value="wali_kelas" ${activeProf.role === "wali_kelas" ? "selected" : ""}>Wali Kelas</option>
            </select>
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Kota Tanda Tangan</label>
            <input type="text" name="city" value="${escapeHtml(activeProf.city || activeSchool.city || "Jakarta")}" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">Nama Kepala Sekolah</label>
            <input type="text" name="principal_name" value="${escapeHtml(activeSchool.principal_name || activeProf.principal_name || "")}" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1">NIP Kepala Sekolah</label>
            <input type="text" name="principal_nip" value="${escapeHtml(activeSchool.principal_nip || activeProf.principal_nip || "-")}" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
        </div>
        <div class="flex justify-end pt-2">
          <button type="submit" class="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-xs sm:text-sm font-bold hover:bg-indigo-700 shadow-sm">Simpan Profil &amp; Sekolah</button>
        </div>
      </form>
    `;
  }

  // ===================================================================
  // TAB 2: TAHUN AJARAN & SEMESTER
  // ===================================================================
  async function renderTahunTab() {
    const years = await storage().getAll("academic_years");
    const sems = await storage().getAll("semesters");

    const yearRows = years
      .map(
        (y) => `
      <div class="flex items-center justify-between gap-2 p-3 rounded-xl border ${y.is_active ? "bg-indigo-50 border-indigo-300" : "bg-slate-50 border-slate-200"}">
        <span class="text-sm font-bold text-slate-900">${escapeHtml(y.label)}</span>
        <div class="flex items-center gap-2">
          ${y.is_active ? '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-600 text-white">Aktif</span>' : `<button type="button" data-md-action="activate-ay" data-id="${escapeHtml(y.id)}" class="px-3 py-1 rounded-lg border border-indigo-200 bg-white text-xs font-semibold text-indigo-700 hover:bg-indigo-50">Jadikan Aktif</button>`}
        </div>
      </div>`
      )
      .join("");

    const semRows = sems
      .map(
        (s) => `
      <div class="flex items-center justify-between gap-2 p-3 rounded-xl border ${s.is_active ? "bg-emerald-50 border-emerald-300" : "bg-slate-50 border-slate-200"}">
        <span class="text-sm font-bold text-slate-900">Semester ${escapeHtml(s.name)}</span>
        ${s.is_active ? '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-600 text-white">Aktif</span>' : `<button type="button" data-md-action="activate-sem" data-id="${escapeHtml(s.id)}" class="px-3 py-1 rounded-lg border border-emerald-200 bg-white text-xs font-semibold text-emerald-700 hover:bg-emerald-50">Aktifkan</button>`}
      </div>`
      )
      .join("");

    return `
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <h2 class="text-sm font-bold text-slate-900">Tahun Ajaran</h2>
          <form id="mdAddAyForm" class="flex gap-2">
            <input type="text" name="label" required placeholder="Contoh: 2026/2027" class="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm" />
            <button type="submit" class="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800">+ Tambah</button>
          </form>
          <div class="space-y-2">${yearRows || '<p class="text-xs text-slate-400">Belum ada tahun ajaran.</p>'}</div>
        </div>
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <h2 class="text-sm font-bold text-slate-900">Semester Aktif</h2>
          <div class="space-y-2">${semRows || '<p class="text-xs text-slate-400">Tambahkan tahun ajaran terlebih dahulu.</p>'}</div>
        </div>
      </div>
    `;
  }

  // ===================================================================
  // TAB 3: KELAS TUNGGAL (SINGLE SOURCE OF TRUTH)
  // ===================================================================
  async function renderKelasTab() {
    const classes = await storage().getAll("classes");
    const savedClassId = await storage().getSetting("active_class_id", "");

    const rows = classes
      .map(
        (c) => `
      <tr class="border-b border-slate-100">
        <td class="px-4 py-2.5 font-bold text-slate-900">${escapeHtml(c.name)}</td>
        <td class="px-4 py-2.5 text-slate-600">${escapeHtml(c.fase || "-")}</td>
        <td class="px-4 py-2.5 text-center">${c.id === savedClassId ? '<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-600 text-white">Aktif</span>' : `<button type="button" data-md-action="select-class" data-id="${escapeHtml(c.id)}" class="px-2.5 py-1 rounded-lg border border-indigo-200 text-xs font-semibold text-indigo-700 hover:bg-indigo-50">Pilih</button>`}</td>
        <td class="px-4 py-2.5 text-right">
          <button type="button" data-md-action="delete-class" data-id="${escapeHtml(c.id)}" class="px-2.5 py-1 rounded-lg border border-rose-200 text-xs font-semibold text-rose-700 hover:bg-rose-50">Hapus</button>
        </td>
      </tr>`
      )
      .join("");

    return `
      <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div>
          <h2 class="text-sm sm:text-base font-bold text-slate-900">Daftar Kelas (Satu Sumber Kebenaran)</h2>
          <p class="text-xs text-slate-500">Perubahan di sini langsung dipakai oleh Modul Ajar, Kurikulum, Jurnal, dan Absensi tanpa saling menimpa.</p>
        </div>
        <form id="mdAddClassForm" class="flex flex-wrap gap-2">
          <input type="text" name="name" required placeholder="Nama Kelas (mis: Kelas VB)" class="flex-1 min-w-[180px] rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm" />
          <select name="fase" class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm">
            <option value="">- Fase -</option>
            <option value="Fase A">Fase A</option>
            <option value="Fase B">Fase B</option>
            <option value="Fase C">Fase C</option>
            <option value="Fase D">Fase D</option>
            <option value="Fase E">Fase E</option>
            <option value="Fase F">Fase F</option>
          </select>
          <button type="submit" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">+ Tambah Kelas</button>
        </form>
        <div class="overflow-x-auto">
          <table class="w-full text-left text-xs sm:text-sm border-collapse">
            <thead class="bg-slate-50 border-y border-slate-200 text-slate-600 text-xs">
              <tr>
                <th class="px-4 py-2.5">Nama Kelas</th>
                <th class="px-4 py-2.5">Fase</th>
                <th class="px-4 py-2.5 text-center">Status</th>
                <th class="px-4 py-2.5 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody>${rows || '<tr><td colspan="4" class="px-4 py-6 text-center text-slate-400">Belum ada kelas terdaftar.</td></tr>'}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ===================================================================
  // TAB 4: MATA PELAJARAN
  // ===================================================================
  async function renderMapelTab() {
    const subjects = await storage().getAll("subjects");
    const rows = subjects
      .map(
        (s) => `
      <tr class="border-b border-slate-100">
        <td class="px-4 py-2.5 font-mono text-xs text-slate-500">${escapeHtml(s.code || "-")}</td>
        <td class="px-4 py-2.5 font-bold text-slate-900">${escapeHtml(s.name)}</td>
        <td class="px-4 py-2.5 text-center">${escapeHtml(s.jp_per_week || "-")} JP</td>
        <td class="px-4 py-2.5 text-right">
          <button type="button" data-md-action="delete-subject" data-id="${escapeHtml(s.id)}" class="px-2.5 py-1 rounded-lg border border-rose-200 text-xs font-semibold text-rose-700 hover:bg-rose-50">Hapus</button>
        </td>
      </tr>`
      )
      .join("");

    return `
      <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <h2 class="text-sm sm:text-base font-bold text-slate-900">Mata Pelajaran</h2>
        <form id="mdAddSubjectForm" class="flex flex-wrap gap-2">
          <input type="text" name="code" placeholder="Kode (mis: IPAS)" class="w-28 rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm" />
          <input type="text" name="name" required placeholder="Nama Mata Pelajaran" class="flex-1 min-w-[180px] rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm" />
          <input type="number" name="jp_per_week" min="1" max="20" value="4" placeholder="JP/Mgg" class="w-24 rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm" />
          <button type="submit" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">+ Tambah Mapel</button>
        </form>
        <div class="overflow-x-auto">
          <table class="w-full text-left text-xs sm:text-sm border-collapse">
            <thead class="bg-slate-50 border-y border-slate-200 text-slate-600 text-xs">
              <tr><th class="px-4 py-2">Kode</th><th class="px-4 py-2">Nama Mapel</th><th class="px-4 py-2 text-center">JP/Minggu</th><th class="px-4 py-2 text-right">Aksi</th></tr>
            </thead>
            <tbody>${rows || '<tr><td colspan="4" class="px-4 py-6 text-center text-slate-400">Belum ada mata pelajaran.</td></tr>'}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ===================================================================
  // TAB 5: MURID LOKAL (RINGKAS)
  // ===================================================================
  async function renderMuridTab() {
    const students = await storage().getAll("students");
    const classes = await storage().getAll("classes");
    const activeCls = classes.find((c) => c.id === activeClassId) || classes[0];
    const filtered = activeCls ? students.filter((s) => s.class_id === activeCls.id) : students;

    return `
      <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-sm sm:text-base font-bold text-slate-900">Data Murid Lokal (${filtered.length} murid)</h2>
            <p class="text-xs text-slate-500">Data nama murid disimpan 100% lokal di IndexedDB dan tidak pernah dikirim ke server AI.</p>
          </div>
          <button type="button" onclick="window.MejaGuruShell && window.MejaGuruShell.navigate('penilaian')" class="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700">
            Kelola Lengkap di Modul Absensi &rarr;
          </button>
        </div>
      </div>
    `;
  }

  // ===================================================================
  // TAB 6: KALENDER & JADWAL
  // ===================================================================
  async function renderKalenderTab() {
    const events = await storage().getAll("academic_calendar_events");
    const rows = events
      .map(
        (ev) => `
      <div class="flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 bg-slate-50">
        <div>
          <div class="text-xs font-bold text-slate-900">${escapeHtml(ev.title)}</div>
          <div class="text-[11px] text-slate-500">${escapeHtml(ev.start_date || "-")} &bull; ${escapeHtml(ev.type || "kegiatan")}</div>
        </div>
        <button type="button" data-md-action="delete-event" data-id="${escapeHtml(ev.id)}" class="px-2.5 py-1 rounded-lg border border-rose-200 text-xs font-semibold text-rose-700 hover:bg-rose-50">Hapus</button>
      </div>`
      )
      .join("");

    return `
      <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <h2 class="text-sm sm:text-base font-bold text-slate-900">Kalender Akademik</h2>
        <form id="mdAddEventForm" class="flex flex-wrap gap-2">
          <input type="text" name="title" required placeholder="Nama kegiatan / libur" class="flex-1 min-w-[200px] rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm" />
          <input type="date" name="start_date" required class="rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm" />
          <button type="submit" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">+ Tambah Agenda</button>
        </form>
        <div class="space-y-2">${rows || '<p class="text-xs text-slate-400">Belum ada agenda kalender.</p>'}</div>
      </div>
    `;
  }

  // ===================================================================
  // TAB 7: BANK CP/TP
  // ===================================================================
  async function renderCpTpTab() {
    const items = await storage().getAll("curriculum_cp_tp");
    const rows = items
      .map(
        (it) => `
      <div class="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-start justify-between gap-2">
        <div>
          <span class="inline-block text-[10px] font-bold px-2 py-0.5 rounded bg-violet-100 text-violet-800">${escapeHtml(it.code || "TP")}</span>
          <p class="text-xs text-slate-800 mt-1">${escapeHtml(it.description || "-")}</p>
        </div>
        <button type="button" data-md-action="delete-cptp" data-id="${escapeHtml(it.id)}" class="px-2 py-1 rounded-lg border border-rose-200 text-xs font-semibold text-rose-700 hover:bg-rose-50">Hapus</button>
      </div>`
      )
      .join("");

    return `
      <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <h2 class="text-sm sm:text-base font-bold text-slate-900">Bank CP / TP</h2>
        <form id="mdAddCpTpForm" class="space-y-2">
          <div class="flex flex-wrap gap-2">
            <input type="text" name="code" required placeholder="Kode (mis: IPAS.5.1)" class="w-40 rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm" />
            <input type="text" name="description" required placeholder="Rumusan CP / Tujuan Pembelajaran..." class="flex-1 min-w-[200px] rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm" />
            <button type="submit" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">+ Simpan</button>
          </div>
        </form>
        <div class="space-y-2">${rows || '<p class="text-xs text-slate-400">Belum ada CP/TP tersimpan.</p>'}</div>
      </div>
    `;
  }

  // ===================================================================
  // TAB 8: PENGATURAN, BACKUP & KONFIRMASI MIGRASI
  // ===================================================================
  async function renderPengaturanTab() {
    const stats = await storage().getStats();
    const report = await storage().getSetting("migration_eduplan_v1_report", null);
    const legacyEntries = window.MejaGuruMigration ? window.MejaGuruMigration.collectAllLegacyEntries() : {};
    const legacyCount = Object.keys(legacyEntries).length;

    return `
      <div class="space-y-4">
        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <h2 class="text-sm sm:text-base font-bold text-slate-900">Backup &amp; Restore Database Lokal (IndexedDB)</h2>
          <p class="text-xs text-slate-500">Unduh seluruh data MejaGuru dalam format JSON untuk cadangan atau pemindahan perangkat.</p>
          <div class="flex flex-wrap gap-2">
            <button type="button" id="mdExportBackupBtn" class="px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">Unduh Backup JSON</button>
            <label class="px-4 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer">
              Impor Backup JSON
              <input type="file" id="mdImportBackupInput" accept="application/json" class="hidden" />
            </label>
          </div>
          <div class="text-[11px] text-slate-500 pt-1">
            Statistik saat ini: <strong>${stats.documents}</strong> dokumen, <strong>${stats.classes}</strong> kelas, <strong>${stats.students}</strong> murid, <strong>${stats.journal_entries}</strong> jurnal.
          </div>
        </div>

        <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <h2 class="text-sm sm:text-base font-bold text-slate-900">Status Migrasi Data Lama (eduplan_*)</h2>
          <p class="text-xs text-slate-600">
            Ditemukan <strong>${legacyCount}</strong> kunci lama di <code>localStorage</code>.
            ${report?.verified ? "Verifikasi migrasi terakhir: <strong>COCOK &amp; UTUH</strong>." : "Silakan periksa seluruh data Anda sebelum menghapus kunci lama."}
          </p>
          <div class="flex flex-wrap gap-2">
            <button type="button" id="mdRunMigrationBtn" class="px-4 py-2 rounded-xl border border-indigo-200 bg-indigo-50 text-xs font-bold text-indigo-700 hover:bg-indigo-100">Jalankan Ulang Migrasi</button>
            <button type="button" id="mdDownloadLegacyBtn" class="px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50">Unduh Backup Kunci Lama</button>
            ${legacyCount > 0 ? `<button type="button" id="mdClearLegacyBtn" class="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700">Hapus Kunci eduplan_* Lama</button>` : ""}
          </div>
        </div>
      </div>
    `;
  }

  // ===================================================================
  // EVENT BINDINGS
  // ===================================================================
  function bindTabEvents() {
    const body = document.getElementById("mdTabBody");
    if (!body) return;

    // Submit Profile & School
    body.querySelector("#mdProfileForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const profiles = await storage().getAll("teacher_profiles");
      const schools = await storage().getAll("schools");
      const existingProf = profiles.find((p) => p.is_active) || profiles[0];
      const existingSchool = schools.find((s) => s.id === existingProf?.school_id) || schools[0];

      const schoolId = existingSchool?.id || storage().generateId("sch");
      await storage().put("schools", {
        id: schoolId,
        name: String(fd.get("school_name") || "").trim(),
        city: String(fd.get("city") || "Jakarta").trim(),
        principal_name: String(fd.get("principal_name") || "").trim(),
        principal_nip: String(fd.get("principal_nip") || "-").trim()
      });

      const profId = existingProf?.id || storage().generateId("prof");
      await storage().put("teacher_profiles", {
        id: profId,
        school_id: schoolId,
        name: String(fd.get("teacher_name") || "").trim(),
        nip: String(fd.get("teacher_nip") || "-").trim(),
        role: String(fd.get("role") || "guru_kelas"),
        city: String(fd.get("city") || "Jakarta").trim(),
        principal_name: String(fd.get("principal_name") || "").trim(),
        principal_nip: String(fd.get("principal_nip") || "-").trim(),
        is_active: true
      });

      await storage().setSetting("active_profile_id", profId);
      await syncTopContext();
      toast("Profil & Sekolah berhasil disimpan ke IndexedDB.", "success");
    });

    // Add Academic Year
    body.querySelector("#mdAddAyForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const label = String(fd.get("label") || "").trim();
      if (!label) return;
      const ayId = storage().generateId("ay");
      await storage().put("academic_years", { id: ayId, label, is_active: true });
      await storage().put("semesters", { id: storage().generateId("sem"), academic_year_id: ayId, name: "Ganjil", is_active: true });
      await storage().put("semesters", { id: storage().generateId("sem"), academic_year_id: ayId, name: "Genap", is_active: false });
      toast(`Tahun ajaran ${label} ditambahkan.`, "success");
      await render();
    });

    // Add Class
    body.querySelector("#mdAddClassForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const name = String(fd.get("name") || "").trim();
      if (!name) return;
      const cid = storage().generateId("cls");
      await storage().put("classes", { id: cid, name, fase: String(fd.get("fase") || "").trim() });
      await storage().setSetting("active_class_id", cid);
      await syncTopContext();
      toast(`Kelas "${name}" ditambahkan.`, "success");
      await render();
    });

    // Add Subject
    body.querySelector("#mdAddSubjectForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await storage().put("subjects", {
        code: String(fd.get("code") || "").trim().toUpperCase(),
        name: String(fd.get("name") || "").trim(),
        jp_per_week: Number(fd.get("jp_per_week")) || 4
      });
      toast("Mata pelajaran ditambahkan.", "success");
      await render();
    });

    // Add Calendar Event
    body.querySelector("#mdAddEventForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await storage().put("academic_calendar_events", {
        title: String(fd.get("title") || "").trim(),
        start_date: String(fd.get("start_date") || ""),
        type: "kegiatan"
      });
      toast("Agenda kalender ditambahkan.", "success");
      await render();
    });

    // Add CP/TP
    body.querySelector("#mdAddCpTpForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await storage().put("curriculum_cp_tp", {
        code: String(fd.get("code") || "").trim(),
        description: String(fd.get("description") || "").trim()
      });
      toast("CP/TP berhasil disimpan.", "success");
      await render();
    });

    // Backup Export
    body.querySelector("#mdExportBackupBtn")?.addEventListener("click", async () => {
      const payload = await storage().exportBackup();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `MejaGuru_Backup_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Backup JSON berhasil diunduh.", "success");
    });

    // Backup Import
    body.querySelector("#mdImportBackupInput")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const json = JSON.parse(text);
        await storage().importBackup(json, { replaceExisting: false });
        toast("Backup JSON berhasil dipulihkan.", "success");
        await render();
      } catch (err) {
        toast(`Gagal mengimpor backup: ${err.message}`, "error");
      }
    });

    // Migration buttons
    body.querySelector("#mdRunMigrationBtn")?.addEventListener("click", async () => {
      if (!window.MejaGuruMigration) return;
      const res = await window.MejaGuruMigration.run({ force: true });
      toast(res.report?.verified ? "Migrasi ulang selesai & terverifikasi." : "Migrasi selesai dengan catatan.", res.report?.verified ? "success" : "warning");
      await render();
    });

    body.querySelector("#mdDownloadLegacyBtn")?.addEventListener("click", () => {
      window.MejaGuruMigration?.downloadBackupJSON();
    });

    body.querySelector("#mdClearLegacyBtn")?.addEventListener("click", async () => {
      const ok = await askConfirm({
        title: "Hapus Kunci Lama eduplan_*?",
        message: "Pastikan seluruh data Anda di IndexedDB sudah lengkap dan backup sudah diunduh. Tindakan ini akan menghapus kunci eduplan_* dari localStorage.",
        confirmLabel: "Ya, Hapus Kunci Lama",
        variant: "danger"
      });
      if (!ok) return;
      const removed = window.MejaGuruMigration?.clearLegacyKeys() || [];
      toast(`${removed.length} kunci lama berhasil dibersihkan.`, "success");
      await render();
    });

    // Delegated row actions
    body.querySelectorAll("[data-md-action]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const action = btn.dataset.mdAction;
        const id = btn.dataset.id;
        if (action === "activate-ay") {
          const all = await storage().getAll("academic_years");
          for (const y of all) {
            await storage().put("academic_years", { ...y, is_active: y.id === id });
          }
          await syncTopContext();
          await render();
        } else if (action === "activate-sem") {
          const all = await storage().getAll("semesters");
          for (const s of all) {
            await storage().put("semesters", { ...s, is_active: s.id === id });
          }
          await syncTopContext();
          await render();
        } else if (action === "select-class") {
          await storage().setSetting("active_class_id", id);
          await syncTopContext();
          await render();
        } else if (action === "delete-class") {
          const ok = await askConfirm({ title: "Hapus Kelas", message: "Hapus kelas ini dari Master Data?", confirmLabel: "Hapus" });
          if (ok) {
            await storage().delete("classes", id);
            await syncTopContext();
            await render();
          }
        } else if (action === "delete-subject") {
          await storage().delete("subjects", id);
          await render();
        } else if (action === "delete-event") {
          await storage().delete("academic_calendar_events", id);
          await render();
        } else if (action === "delete-cptp") {
          await storage().delete("curriculum_cp_tp", id);
          await render();
        }
      });
    });
  }

  window.MejaGuruMasterData = {
    open,
    openSettings,
    syncTopContext,
    render
  };
})();
