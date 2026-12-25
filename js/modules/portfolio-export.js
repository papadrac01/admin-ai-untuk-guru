(() => {
  "use strict";

  const VIEW_ID = "viewPortfolioExport";
  const GROUP_ORDER = [
    { key: "data", label: "01. Data & Jadwal", folder: "01_Data_dan_Jadwal", desc: "Profil sekolah, daftar rombel, kalender pendidikan, dan rekap absensi." },
    { key: "perencanaan", label: "02. Perencanaan Pembelajaran", folder: "02_Perencanaan_Pembelajaran", desc: "CP, TP, ATP, Prota, Promes, dan Modul Ajar Pembelajaran Mendalam." },
    { key: "pelaksanaan", label: "03. Pelaksanaan Pembelajaran", folder: "03_Pelaksanaan_Pembelajaran", desc: "Jurnal mengajar harian dan konfirmasi realisasi tatap muka." },
    { key: "penilaian", label: "04. Penilaian & Evaluasi", folder: "04_Penilaian_dan_Evaluasi", desc: "Kisi-kisi TP, rubrik KKTP, rekap nilai, dan analisis butir soal." },
    { key: "lampiran", label: "05. Lampiran & Dokumentasi", folder: "05_Metadata_Backup", desc: "Foto dokumentasi kegiatan terkompresi dan cadangan metadata JSON." }
  ];

  const DEFAULT_STATUSES = ["Disetujui", "Diterbitkan", "Generated", "Edited"];

  const state = {
    mounted: false,
    cancelled: false,
    exporting: false,
    filters: {
      tahunAjaran: "ALL",
      semester: "ALL",
      statusScope: "approved" // approved | all
    },
    items: [], // Daftar dokumen hasil pemindaian IndexedDB & LocalStorage
    selectedIds: new Set(),
    orderMap: new Map(),
    customCover: {
      judul: "PORTOFOLIO ADMINISTRASI GURU",
      subjudul: "Dokumen Terpadu Kurikulum Merdeka & Pembelajaran Mendalam",
      kota: "Jakarta",
      tanggal: ""
    }
  };

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeName(str, fallback = "Dokumen") {
    return String(str || fallback)
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[\\/:*?"<>|\x00-\x1f]+/g, "")
      .replace(/\s+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^[_.-]+|[_.-]+$/g, "")
      .slice(0, 64) || fallback;
  }

  function getTodayIndonesian() {
    const months = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
    const d = new Date();
    return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
  }

  function safeReadLS(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function toast(msg, type = "info") {
    const el = document.getElementById("appToast");
    if (!el) return;
    el.textContent = String(msg || "");
    el.className = "fixed bottom-5 left-5 z-50 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold shadow-lg " +
      (type === "error" ? "bg-rose-700 text-white" : type === "success" ? "bg-emerald-700 text-white" : "bg-slate-900 text-white");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.add("hidden"), 3500);
  }

  function yieldUI() {
    return new Promise((resolve) => setTimeout(resolve, 16));
  }

  function getActiveProfile() {
    const profiles = safeReadLS("eduplan_profile", []);
    const activeId = (() => {
      try { return localStorage.getItem("eduplan_active_profile_id") || ""; } catch { return ""; }
    })();
    if (Array.isArray(profiles) && profiles.length > 0) {
      return profiles.find((p) => p && p.id === activeId) || profiles[0];
    }
    if (profiles && typeof profiles === "object") return profiles;
    return {
      satuan_pendidikan: "Satuan Pendidikan",
      nama_kelas: "-",
      tahun_ajaran: "2026/2027",
      kota: "Jakarta",
      nama_penyusun: "Guru Kelas",
      nip_penyusun: "-",
      nama_kepsek: "Kepala Sekolah",
      nip_kepsek: "-"
    };
  }

  async function readIDBAll(storeName) {
    try {
      if (window.MejaGuruStorage && typeof window.MejaGuruStorage.getAll === "function") {
        const res = await window.MejaGuruStorage.getAll(storeName);
        return Array.isArray(res) ? res : [];
      }
    } catch {}
    return [];
  }

  function estimateBytes(obj) {
    try {
      return new Blob([JSON.stringify(obj)]).size;
    } catch {
      return 2048;
    }
  }

  function formatSize(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  async function collectPortfolioItems() {
    const profile = getActiveProfile();
    const defaultTA = profile.tahun_ajaran || "2026/2027";
    const items = [];

    // 1. Data Profil & Kelas
    const profiles = safeReadLS("eduplan_profile", []);
    const classes = safeReadLS("eduplan_classes", []);
    items.push({
      id: "data_profil_sekolah",
      group: "data",
      typeLabel: "Profil Sekolah & Guru",
      title: `Identitas ${profile.satuan_pendidikan || "Sekolah"} (${profile.nama_kelas || "Kelas"})`,
      tahunAjaran: defaultTA,
      semester: "Semester 1 & 2",
      status: "Disetujui",
      orientation: "portrait",
      estPages: 1,
      estBytes: estimateBytes({ profiles, classes }),
      source: "localStorage",
      payload: { profile, profiles, classes }
    });

    // 2. Rekap Absensi (jika ada di localStorage)
    const attendanceRaw = safeReadLS("eduplan_attendance", null);
    if (attendanceRaw && typeof attendanceRaw === "object") {
      items.push({
        id: "data_rekap_absensi",
        group: "data",
        typeLabel: "Rekap Absensi",
        title: `Data & Rekap Kehadiran Murid (${profile.nama_kelas || "Kelas"})`,
        tahunAjaran: defaultTA,
        semester: "Semester 1",
        status: "Disetujui",
        orientation: "landscape",
        estPages: 2,
        estBytes: estimateBytes(attendanceRaw),
        source: "localStorage",
        payload: attendanceRaw
      });
    }

    // 3. Modul Ajar dari localStorage (eduplan_documents)
    const modulDocs = safeReadLS("eduplan_documents", []);
    if (Array.isArray(modulDocs)) {
      modulDocs.forEach((doc, idx) => {
        const iden = doc?.data?.identitas || {};
        const meetings = Array.isArray(doc?.data?.pengalaman_belajar) ? doc.data.pengalaman_belajar : [];
        const estPages = Math.max(3, 2 + meetings.length);
        items.push({
          id: `modul_${doc.id || idx}`,
          group: "perencanaan",
          typeLabel: "Modul Ajar PM",
          title: iden.topik_materi || doc.title || `Modul Ajar ${idx + 1}`,
          mapel: iden.mata_pelajaran || "-",
          tahunAjaran: iden.tahun_ajaran || defaultTA,
          semester: doc.semester || "Semester 1",
          status: doc.status || "Generated",
          orientation: "portrait",
          estPages,
          estBytes: estimateBytes(doc),
          source: "localStorage",
          payload: doc
        });
      });
    }

    // 4. Kurikulum (CP/TP/ATP/Prota/Promes) dari IndexedDB atau localStorage
    const curriculumDocs = await readIDBAll("curriculum");
    if (curriculumDocs.length > 0) {
      curriculumDocs.forEach((cur, idx) => {
        items.push({
          id: `cur_${cur.id || idx}`,
          group: "perencanaan",
          typeLabel: cur.type || "Dokumen Kurikulum",
          title: cur.title || `${cur.type || "ATP/Promes"} ${cur.mapel || ""}`.trim(),
          mapel: cur.mapel || "-",
          tahunAjaran: cur.tahunAjaran || defaultTA,
          semester: cur.semester || "Semester 1",
          status: cur.status || "Disetujui",
          orientation: "landscape",
          estPages: 2,
          estBytes: estimateBytes(cur),
          source: "indexedDB",
          payload: cur
        });
      });
    } else {
      const curLS = safeReadLS("eduplan_curriculum", null);
      if (curLS) {
        items.push({
          id: "cur_ls_main",
          group: "perencanaan",
          typeLabel: "CP / TP / ATP / Prota / Promes",
          title: `Perangkat Kurikulum (${profile.nama_kelas || "Kelas"})`,
          tahunAjaran: defaultTA,
          semester: "Semester 1 & 2",
          status: "Disetujui",
          orientation: "landscape",
          estPages: 3,
          estBytes: estimateBytes(curLS),
          source: "localStorage",
          payload: curLS
        });
      }
    }

    // 5. Jurnal Harian dari IndexedDB atau localStorage
    const journalDocs = await readIDBAll("journals");
    if (journalDocs.length > 0) {
      items.push({
        id: "journal_rekap_idb",
        group: "pelaksanaan",
        typeLabel: "Jurnal Harian Guru",
        title: `Rekap Jurnal Mengajar (${journalDocs.length} entri)`,
        tahunAjaran: defaultTA,
        semester: "Semester 1",
        status: "Disetujui",
        orientation: "landscape",
        estPages: Math.max(1, Math.ceil(journalDocs.length / 8)),
        estBytes: estimateBytes(journalDocs),
        source: "indexedDB",
        payload: journalDocs
      });

      // Lampiran foto dokumentasi dari jurnal jika ada
      const photoEntries = journalDocs.filter((j) => j && j.photoDataUrl);
      if (photoEntries.length > 0) {
        items.push({
          id: "lampiran_foto_jurnal",
          group: "lampiran",
          typeLabel: "Lampiran Foto",
          title: `Dokumentasi Kegiatan Mengajar (${photoEntries.length} foto)`,
          tahunAjaran: defaultTA,
          semester: "Semester 1",
          status: "Disetujui",
          orientation: "portrait",
          estPages: Math.max(1, Math.ceil(photoEntries.length / 2)),
          estBytes: estimateBytes(photoEntries.map((p) => p.photoDataUrl)),
          source: "indexedDB",
          payload: photoEntries
        });
      }
    }

    // 6. Penilaian & Evaluasi dari IndexedDB
    const assessmentDocs = await readIDBAll("assessments");
    if (assessmentDocs.length > 0) {
      assessmentDocs.forEach((as, idx) => {
        items.push({
          id: `assessment_${as.id || idx}`,
          group: "penilaian",
          typeLabel: as.type || "Analisis Penilaian",
          title: as.title || `Penilaian ${as.mapel || ""} ${idx + 1}`.trim(),
          mapel: as.mapel || "-",
          tahunAjaran: as.tahunAjaran || defaultTA,
          semester: as.semester || "Semester 1",
          status: as.status || "Disetujui",
          orientation: "landscape",
          estPages: 2,
          estBytes: estimateBytes(as),
          source: "indexedDB",
          payload: as
        });
      });
    }

    state.items = items;
    if (state.selectedIds.size === 0) {
      items.forEach((it, i) => {
        if (matchesStatusFilter(it.status, state.filters.statusScope)) {
          state.selectedIds.add(it.id);
        }
        if (!state.orderMap.has(it.id)) state.orderMap.set(it.id, i + 1);
      });
    }
    return items;
  }

  function matchesStatusFilter(status, scope) {
    if (scope === "all") return true;
    const s = String(status || "").toLowerCase();
    return DEFAULT_STATUSES.some((d) => d.toLowerCase() === s);
  }

  function getFilteredItems() {
    return state.items
      .filter((it) => {
        const matchTA = state.filters.tahunAjaran === "ALL" || it.tahunAjaran === state.filters.tahunAjaran;
        const matchSem = state.filters.semester === "ALL" || it.semester === state.filters.semester;
        const matchSt = matchesStatusFilter(it.status, state.filters.statusScope);
        return matchTA && matchSem && matchSt;
      })
      .sort((a, b) => (state.orderMap.get(a.id) || 999) - (state.orderMap.get(b.id) || 999));
  }

  function getSelectedOrderedItems() {
    return getFilteredItems().filter((it) => state.selectedIds.has(it.id));
  }

  function buildContainerHtml() {
    const profile = getActiveProfile();
    const taOptions = ["ALL", ...new Set(state.items.map((i) => i.tahunAjaran).filter(Boolean))];
    const semOptions = ["ALL", ...new Set(state.items.map((i) => i.semester).filter(Boolean))];

    return `
      <header class="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div class="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-10 h-10 rounded-xl bg-gradient-to-br from-slate-800 to-indigo-700 text-white flex items-center justify-center font-extrabold text-sm shadow-sm shrink-0">PF</div>
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <h1 class="text-lg font-extrabold text-slate-900 truncate">E-Portofolio &amp; Export Suite</h1>
                <span class="bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-bold px-2 py-0.5 rounded-full">FASE 4</span>
              </div>
              <p class="text-xs text-slate-500 truncate">PDF Gabungan Vektor (pdfmake) &amp; Bundler ZIP Arsip Lengkap &bull; 100% Lokal &amp; 0 Watermark</p>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" onclick="window.switchTopModule?.('modul')" class="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition">
              &larr; Kembali ke Beranda
            </button>
          </div>
        </div>
      </header>

      <main class="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 flex-1 space-y-5">
        <!-- Ringkasan & Filter Hierarki -->
        <section class="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div class="lg:col-span-3">
            <label class="block text-[11px] font-bold text-slate-500 mb-1">Tahun Ajaran</label>
            <select id="pfFilterTA" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-semibold">
              ${taOptions.map((ta) => `<option value="${escapeHtml(ta)}" ${state.filters.tahunAjaran === ta ? "selected" : ""}>${ta === "ALL" ? "Semua Tahun Ajaran" : escapeHtml(ta)}</option>`).join("")}
            </select>
          </div>
          <div class="lg:col-span-3">
            <label class="block text-[11px] font-bold text-slate-500 mb-1">Semester</label>
            <select id="pfFilterSem" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-semibold">
              ${semOptions.map((s) => `<option value="${escapeHtml(s)}" ${state.filters.semester === s ? "selected" : ""}>${s === "ALL" ? "Semua Semester" : escapeHtml(s)}</option>`).join("")}
            </select>
          </div>
          <div class="lg:col-span-3">
            <label class="block text-[11px] font-bold text-slate-500 mb-1">Filter Status Dokumen</label>
            <select id="pfFilterStatus" class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-semibold">
              <option value="approved" ${state.filters.statusScope === "approved" ? "selected" : ""}>Disetujui / Diterbitkan (Default)</option>
              <option value="all" ${state.filters.statusScope === "all" ? "selected" : ""}>Semua Status (Termasuk Draft)</option>
            </select>
          </div>
          <div class="lg:col-span-3 flex items-center gap-2">
            <button type="button" id="pfBtnRefresh" class="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-700 hover:bg-slate-100 transition">Muat Ulang Data</button>
            <button type="button" id="pfBtnSelectAll" class="px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50 text-xs font-bold text-indigo-700 hover:bg-indigo-100 transition">Pilih Semua</button>
          </div>
        </section>

        <!-- Pengaturan Sampul & Pengesahan -->
        <section class="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-sm space-y-3">
          <h2 class="text-sm font-bold text-slate-900">Pengaturan Sampul &amp; Pengesahan Resmi</h2>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div class="sm:col-span-2">
              <label class="block text-[11px] font-bold text-slate-500 mb-1">Judul Sampul Portofolio</label>
              <input type="text" id="pfCoverTitle" value="${escapeHtml(state.customCover.judul)}" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm font-semibold" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-500 mb-1">Kota Tanda Tangan</label>
              <input type="text" id="pfCoverCity" value="${escapeHtml(profile.kota || state.customCover.kota)}" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm" />
            </div>
            <div>
              <label class="block text-[11px] font-bold text-slate-500 mb-1">Tanggal Pengesahan</label>
              <input type="text" id="pfCoverDate" value="${escapeHtml(state.customCover.tanggal || getTodayIndonesian())}" class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm" />
            </div>
          </div>
        </section>

        <!-- Estimasi & Tombol Ekspor Utama -->
        <section class="bg-gradient-to-br from-slate-900 to-indigo-900 text-white rounded-2xl p-5 shadow-md flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div class="grid grid-cols-3 gap-4 text-center sm:text-left">
            <div>
              <div class="text-[11px] text-indigo-200 font-semibold">Dokumen Terpilih</div>
              <div id="pfStatCount" class="text-xl font-extrabold">0</div>
            </div>
            <div>
              <div class="text-[11px] text-indigo-200 font-semibold">Estimasi Halaman</div>
              <div id="pfStatPages" class="text-xl font-extrabold">0 hal</div>
            </div>
            <div>
              <div class="text-[11px] text-indigo-200 font-semibold">Estimasi Ukuran</div>
              <div id="pfStatSize" class="text-xl font-extrabold">0 KB</div>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2.5">
            <button type="button" id="pfBtnExportPDF" class="px-4 py-2.5 rounded-xl bg-white text-indigo-900 text-xs sm:text-sm font-extrabold hover:bg-indigo-50 shadow-sm transition disabled:opacity-50">
              Unduh PDF Gabungan (.pdf)
            </button>
            <button type="button" id="pfBtnExportZIP" class="px-4 py-2.5 rounded-xl bg-emerald-500 text-white text-xs sm:text-sm font-extrabold hover:bg-emerald-600 shadow-sm transition disabled:opacity-50">
              Unduh Arsip Lengkap (.zip)
            </button>
          </div>
        </section>

        <!-- Progress Bar & Preflight Status -->
        <section id="pfProgressCard" class="hidden bg-white rounded-2xl border border-indigo-200 p-4 shadow-sm space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <div>
              <div id="pfProgressTitle" class="text-xs sm:text-sm font-bold text-indigo-900">Memproses dokumen...</div>
              <div id="pfProgressSub" class="text-[11px] text-slate-500">Mohon tunggu, seluruh proses berjalan lokal di browser Anda.</div>
            </div>
            <button type="button" id="pfBtnCancelExport" class="px-3 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-xs font-bold text-rose-700 hover:bg-rose-100 transition">
              Batalkan
            </button>
          </div>
          <div class="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div id="pfProgressBar" class="h-full bg-indigo-600 transition-all duration-200" style="width: 0%"></div>
          </div>
        </section>

        <!-- Checklist Arsip Hierarkis -->
        <section id="pfHierarchyList" class="space-y-4"></section>
      </main>
    `;
  }

  function renderHierarchy() {
    const listEl = document.getElementById("pfHierarchyList");
    if (!listEl) return;

    const filtered = getFilteredItems();
    const groupsHtml = GROUP_ORDER.map((g) => {
      const groupItems = filtered.filter((it) => it.group === g.key);
      return `
        <div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div class="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-sm font-bold text-slate-900">${escapeHtml(g.label)}</h3>
              <p class="text-[11px] text-slate-500">${escapeHtml(g.desc)}</p>
            </div>
            <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700">${groupItems.length} item</span>
          </div>
          ${groupItems.length === 0
            ? `<div class="p-4 text-xs text-slate-400 italic">Tidak ada dokumen pada kelompok ini sesuai filter aktif.</div>`
            : `<div class="divide-y divide-slate-100">
                ${groupItems.map((it) => {
                  const checked = state.selectedIds.has(it.id);
                  const orderVal = state.orderMap.get(it.id) || 1;
                  return `
                    <label class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 hover:bg-indigo-50/30 cursor-pointer transition">
                      <div class="flex items-start gap-3 min-w-0">
                        <input type="checkbox" data-pf-check="${escapeHtml(it.id)}" ${checked ? "checked" : ""} class="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500" />
                        <div class="min-w-0">
                          <div class="flex flex-wrap items-center gap-1.5">
                            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">${escapeHtml(it.typeLabel)}</span>
                            <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">${escapeHtml(it.status)}</span>
                            <span class="text-[10px] text-slate-400 uppercase">${escapeHtml(it.orientation)}</span>
                          </div>
                          <div class="text-xs sm:text-sm font-bold text-slate-900 mt-1 truncate">${escapeHtml(it.title)}</div>
                          <div class="text-[11px] text-slate-500">${escapeHtml(it.tahunAjaran)} &bull; ${escapeHtml(it.semester)} &bull; ~${it.estPages} hal (${formatSize(it.estBytes)})</div>
                        </div>
                      </div>
                      <div class="flex items-center gap-2 shrink-0 pl-7 sm:pl-0">
                        <span class="text-[11px] text-slate-400 font-semibold">Urutan:</span>
                        <input type="number" min="1" max="999" value="${orderVal}" data-pf-order="${escapeHtml(it.id)}" class="w-16 rounded-lg border border-slate-300 px-2 py-1 text-xs font-bold text-center" />
                      </div>
                    </label>`;
                }).join("")}
              </div>`
          }
        </div>`;
    }).join("");

    listEl.innerHTML = groupsHtml;
    updateEstimates();
  }

  function updateEstimates() {
    const selected = getSelectedOrderedItems();
    const coverAndTocPages = selected.length > 0 ? 3 : 0; // Sampul + Pengesahan + Daftar Isi
    const dividerPages = new Set(selected.map((i) => i.group)).size;
    const totalPages = coverAndTocPages + dividerPages + selected.reduce((sum, i) => sum + (i.estPages || 1), 0);
    const totalBytes = selected.reduce((sum, i) => sum + (i.estBytes || 1024), 0) + (selected.length > 0 ? 45000 : 0);

    const cEl = document.getElementById("pfStatCount");
    const pEl = document.getElementById("pfStatPages");
    const sEl = document.getElementById("pfStatSize");
    if (cEl) cEl.textContent = String(selected.length);
    if (pEl) pEl.textContent = `${totalPages} hal`;
    if (sEl) sEl.textContent = formatSize(totalBytes);
  }

  function setProgress(pct, title, sub = "") {
    const card = document.getElementById("pfProgressCard");
    const bar = document.getElementById("pfProgressBar");
    const tEl = document.getElementById("pfProgressTitle");
    const sEl = document.getElementById("pfProgressSub");
    card?.classList.remove("hidden");
    if (bar) bar.style.width = `${Math.min(Math.max(pct, 0), 100)}%`;
    if (tEl && title) tEl.textContent = title;
    if (sEl && sub) sEl.textContent = sub;
  }

  function hideProgress() {
    document.getElementById("pfProgressCard")?.classList.add("hidden");
  }

  function runPreflightCheck(mode) {
    const selected = getSelectedOrderedItems();
    if (selected.length === 0) {
      toast("Pilih minimal 1 dokumen pada checklist sebelum mengekspor.", "error");
      return false;
    }
    if (mode === "pdf" && typeof window.pdfMake === "undefined") {
      toast("Library pdfmake belum termuat. Tambahkan CDN pdfmake di index.html.", "error");
      return false;
    }
    if (mode === "zip" && typeof window.JSZip === "undefined") {
      toast("Library JSZip belum termuat. Tambahkan CDN JSZip di index.html.", "error");
      return false;
    }
    return true;
  }

  function buildPdfContentForItem(item) {
    const blocks = [];
    blocks.push({
      text: item.title,
      style: "docTitle",
      pageOrientation: item.orientation === "landscape" ? "landscape" : "portrait",
      margin: [0, 0, 0, 6]
    });
    blocks.push({
      text: `${item.typeLabel}  |  ${item.tahunAjaran}  |  ${item.semester}`,
      style: "docMeta",
      margin: [0, 0, 0, 10]
    });

    if (item.id === "data_profil_sekolah") {
      const p = item.payload?.profile || {};
      blocks.push({
        table: {
          widths: [160, "*"],
          body: [
            [{ text: "Satuan Pendidikan", bold: true, fillColor: "#F1F5F9" }, p.satuan_pendidikan || "-"],
            [{ text: "Kelas / Fase", bold: true, fillColor: "#F1F5F9" }, `${p.nama_kelas || "-"} / ${p.fase || "-"}`],
            [{ text: "Tahun Ajaran", bold: true, fillColor: "#F1F5F9" }, p.tahun_ajaran || "-"],
            [{ text: "Guru / Penyusun", bold: true, fillColor: "#F1F5F9" }, `${p.nama_penyusun || "-"} (NIP. ${p.nip_penyusun || "-"})`],
            [{ text: "Kepala Sekolah", bold: true, fillColor: "#F1F5F9" }, `${p.nama_kepsek || "-"} (NIP. ${p.nip_kepsek || "-"})`]
          ]
        },
        layout: "lightHorizontalLines"
      });
    } else if (item.typeLabel === "Modul Ajar PM" && item.payload?.data) {
      const d = item.payload.data;
      blocks.push({
        table: {
          widths: [150, "*"],
          body: [
            [{ text: "Mata Pelajaran", bold: true, fillColor: "#F1F5F9" }, d.identitas?.mata_pelajaran || "-"],
            [{ text: "Fase / Kelas", bold: true, fillColor: "#F1F5F9" }, d.identitas?.fase_kelas || "-"],
            [{ text: "Alokasi Waktu", bold: true, fillColor: "#F1F5F9" }, d.identitas?.alokasi_waktu || "-"],
            [{ text: "Capaian Pembelajaran", bold: true, fillColor: "#F1F5F9" }, d.desain_pembelajaran?.capaian_pembelajaran || "-"],
            [{ text: "Tujuan Pembelajaran", bold: true, fillColor: "#F1F5F9" }, (d.desain_pembelajaran?.tujuan_pembelajaran || []).filter(Boolean).join("\n") || "-"]
          ]
        },
        margin: [0, 0, 0, 10]
      });
      const meetings = Array.isArray(d.pengalaman_belajar) ? d.pengalaman_belajar : [];
      meetings.forEach((m) => {
        blocks.push({ text: `Pertemuan ke-${m.pertemuan_ke} (${m.alokasi_waktu || "-"})`, bold: true, color: "#1E3A8A", margin: [0, 8, 0, 4] });
        blocks.push({
          table: {
            widths: [110, "*"],
            body: [
              [{ text: "Kegiatan Awal", bold: true, fillColor: "#F8FAFC" }, m.kegiatan_awal || "-"],
              [{ text: "Kegiatan Inti", bold: true, fillColor: "#F8FAFC" }, m.kegiatan_inti || "-"],
              [{ text: "Kegiatan Penutup", bold: true, fillColor: "#F8FAFC" }, m.kegiatan_penutup || "-"]
            ]
          },
          margin: [0, 0, 0, 6]
        });
      });
    } else if (item.id === "lampiran_foto_jurnal" && Array.isArray(item.payload)) {
      item.payload.forEach((entry, idx) => {
        blocks.push({ text: `Foto #${idx + 1} — ${entry.date || ""} ${entry.mapel || ""}`, bold: true, margin: [0, 6, 0, 4] });
        if (typeof entry.photoDataUrl === "string" && entry.photoDataUrl.startsWith("data:image/")) {
          blocks.push({ image: entry.photoDataUrl, fit: [420, 260], margin: [0, 0, 0, 10] });
        }
      });
    } else {
      const previewText = JSON.stringify(item.payload || {}, null, 2).slice(0, 6000);
      blocks.push({ text: previewText, fontSize: 8, color: "#334155" });
    }

    return blocks;
  }

  async function buildCombinedPdfDocDefinition(selected) {
    const profile = getActiveProfile();
    const coverTitle = document.getElementById("pfCoverTitle")?.value.trim() || state.customCover.judul;
    const coverCity = document.getElementById("pfCoverCity")?.value.trim() || profile.kota || "Jakarta";
    const coverDate = document.getElementById("pfCoverDate")?.value.trim() || getTodayIndonesian();

    const content = [
      // 1. SAMPUL PORTOFOLIO
      { text: "DOKUMEN RESMI ADMINISTRASI GURU", alignment: "center", fontSize: 11, bold: true, color: "#4338CA", margin: [0, 120, 0, 12] },
      { text: coverTitle.toUpperCase(), alignment: "center", fontSize: 24, bold: true, color: "#0F172A", margin: [0, 0, 0, 10] },
      { text: state.customCover.subjudul, alignment: "center", fontSize: 12, color: "#475569", margin: [0, 0, 0, 30] },
      { text: profile.satuan_pendidikan || "Satuan Pendidikan", alignment: "center", fontSize: 15, bold: true, color: "#1E293B", margin: [0, 0, 0, 6] },
      { text: `${profile.nama_kelas || ""}  •  Tahun Ajaran ${profile.tahun_ajaran || "2026/2027"}`, alignment: "center", fontSize: 11, color: "#334155", margin: [0, 0, 0, 120] },
      { text: `Disusun oleh:\n${profile.nama_penyusun || "Guru Kelas"}\nNIP. ${profile.nip_penyusun || "-"}`, alignment: "center", fontSize: 11, color: "#0F172A", pageBreak: "after" },

      // 2. HALAMAN PENGESAHAN
      { text: "HALAMAN PENGESAHAN", style: "sectionBanner", alignment: "center", margin: [0, 20, 0, 24] },
      {
        text: `Portofolio Administrasi Guru untuk ${profile.nama_kelas || "Kelas"} Tahun Ajaran ${profile.tahun_ajaran || "2026/2027"} pada ${profile.satuan_pendidikan || "Satuan Pendidikan"} ini telah diperiksa dan disahkan untuk digunakan sebagai dokumentasi resmi pelaksanaan pembelajaran.`,
        fontSize: 11,
        lineHeight: 1.5,
        margin: [0, 0, 0, 40]
      },
      {
        columns: [
          {
            width: "50%",
            alignment: "center",
            stack: [
              { text: "Mengetahui,\nKepala Sekolah\n\n\n\n\n", fontSize: 10 },
              { text: profile.nama_kepsek || "Kepala Sekolah", bold: true, decoration: "underline", fontSize: 10 },
              { text: `NIP. ${profile.nip_kepsek || "-"}`, fontSize: 10 }
            ]
          },
          {
            width: "50%",
            alignment: "center",
            stack: [
              { text: `${coverCity}, ${coverDate}\nGuru / Penyusun\n\n\n\n\n`, fontSize: 10 },
              { text: profile.nama_penyusun || "Guru Kelas", bold: true, decoration: "underline", fontSize: 10 },
              { text: `NIP. ${profile.nip_penyusun || "-"}`, fontSize: 10 }
            ]
          }
        ],
        pageBreak: "after"
      },

      // 3. DAFTAR ISI OTOMATIS
      { toc: { title: { text: "DAFTAR ISI", style: "sectionBanner", margin: [0, 0, 0, 12] } }, pageBreak: "after" }
    ];

    // 4. PEMBATAS KELOMPOK & ISI DOKUMEN
    let lastGroup = "";
    for (let i = 0; i < selected.length; i++) {
      if (state.cancelled) throw new Error("CANCELLED");
      const item = selected[i];
      const pct = 10 + Math.round(((i + 1) / selected.length) * 75);
      setProgress(pct, `Menyusun PDF (${i + 1}/${selected.length})...`, item.title);
      await yieldUI();

      if (item.group !== lastGroup) {
        const gMeta = GROUP_ORDER.find((g) => g.key === item.group);
        lastGroup = item.group;
        content.push({
          text: gMeta ? gMeta.label.toUpperCase() : item.group.toUpperCase(),
          tocItem: true,
          fontSize: 20,
          bold: true,
          color: "#1E3A8A",
          alignment: "center",
          margin: [0, 180, 0, 10],
          pageBreak: i === 0 ? undefined : "before"
        });
        content.push({
          text: gMeta ? gMeta.desc : "",
          fontSize: 11,
          color: "#475569",
          alignment: "center",
          pageBreak: "after"
        });
      }

      content.push({
        text: item.title,
        tocItem: true,
        style: "tocEntryHiddenHeader",
        pageBreak: "before"
      });
      content.push(...buildPdfContentForItem(item));
    }

    return {
      info: {
        title: coverTitle,
        author: profile.nama_penyusun || "MejaGuru",
        subject: "E-Portofolio Administrasi Guru"
      },
      pageSize: "A4",
      pageMargins: [40, 48, 40, 44],
      footer: (currentPage, pageCount) => {
        if (currentPage === 1) return null; // Sembunyikan nomor halaman pada sampul
        return {
          text: `Halaman ${currentPage} dari ${pageCount}`,
          alignment: "center",
          fontSize: 8,
          color: "#64748B",
          margin: [0, 12, 0, 0]
        };
      },
      content,
      styles: {
        sectionBanner: { fontSize: 15, bold: true, color: "#1E3A8A" },
        docTitle: { fontSize: 13, bold: true, color: "#0F172A" },
        docMeta: { fontSize: 9, color: "#475569" },
        tocEntryHiddenHeader: { fontSize: 0.1, color: "#FFFFFF", margin: [0, 0, 0, 0] }
      },
      defaultStyle: { fontSize: 9, color: "#1E293B" }
    };
  }

  async function exportCombinedPDF() {
    if (state.exporting || !runPreflightCheck("pdf")) return;
    state.exporting = true;
    state.cancelled = false;
    try {
      const selected = getSelectedOrderedItems();
      setProgress(5, "Menyiapkan struktur dokumen PDF...", "Memeriksa data lokal & font...");
      const docDef = await buildCombinedPdfDocDefinition(selected);
      if (state.cancelled) throw new Error("CANCELLED");

      setProgress(90, "Merender PDF vektor (pdfmake)...", "Menyusun nomor halaman otomatis...");
      await yieldUI();

      const profile = getActiveProfile();
      const filename = `Portofolio_${sanitizeName(profile.nama_kelas, "Kelas")}_${sanitizeName(profile.tahun_ajaran, "TA")}.pdf`;
      window.pdfMake.createPdf(docDef).download(filename);
      setProgress(100, "Selesai!", `File ${filename} siap disimpan.`);
      toast(`Berhasil mengunduh ${filename}`, "success");
    } catch (err) {
      if (err?.message === "CANCELLED") toast("Ekspor PDF dibatalkan dengan aman.", "info");
      else {
        console.error("Gagal ekspor PDF Portofolio:", err);
        toast("Gagal membuat PDF gabungan.", "error");
      }
    } finally {
      state.exporting = false;
      setTimeout(hideProgress, 1800);
    }
  }

  async function exportFullZIP() {
    if (state.exporting || !runPreflightCheck("zip")) return;
    state.exporting = true;
    state.cancelled = false;
    try {
      const selected = getSelectedOrderedItems();
      const profile = getActiveProfile();
      const zip = new window.JSZip();

      // 1. Buat folder standar lintas OS
      const folders = {
        data: zip.folder("01_Data_dan_Jadwal"),
        perencanaan: zip.folder("02_Perencanaan_Pembelajaran"),
        pelaksanaan: zip.folder("03_Pelaksanaan_Pembelajaran"),
        penilaian: zip.folder("04_Penilaian_dan_Evaluasi"),
        lampiran: zip.folder("05_Metadata_Backup")
      };

      // 2. Masukkan PDF Gabungan jika pdfmake tersedia
      if (typeof window.pdfMake !== "undefined") {
        setProgress(10, "Membuat 00_Portofolio_Lengkap.pdf...", "Proses vektor client-side...");
        const docDef = await buildCombinedPdfDocDefinition(selected);
        if (state.cancelled) throw new Error("CANCELLED");
        const pdfBlob = await new Promise((resolve) => window.pdfMake.createPdf(docDef).getBlob(resolve));
        zip.file("00_Portofolio_Lengkap.pdf", pdfBlob);
      }

      // 3. Masukkan arsip JSON terstruktur per folder
      for (let i = 0; i < selected.length; i++) {
        if (state.cancelled) throw new Error("CANCELLED");
        const item = selected[i];
        setProgress(40 + Math.round(((i + 1) / selected.length) * 40), `Mengarsipkan (${i + 1}/${selected.length})...`, item.title);
        await yieldUI();
        const targetFolder = folders[item.group] || folders.lampiran;
        targetFolder.file(`${String(i + 1).padStart(2, "0")}_${sanitizeName(item.title)}.json`, JSON.stringify(item.payload, null, 2));
      }

      // 4. Metadata Backup
      folders.lampiran.file("manifest_portofolio.json", JSON.stringify({
        exportedAt: new Date().toISOString(),
        app: "MejaGuru Fase 4",
        profile,
        totalItems: selected.length,
        items: selected.map((x) => ({ id: x.id, group: x.group, title: x.title, status: x.status }))
      }, null, 2));

      setProgress(90, "Mengompresi arsip ZIP...", "Hampir selesai...");
      const zipBlob = await zip.generateAsync({ type: "blob" });
      if (state.cancelled) throw new Error("CANCELLED");

      const filename = `Arsip_MejaGuru_${sanitizeName(profile.nama_kelas, "Kelas")}_${sanitizeName(profile.tahun_ajaran, "TA")}.zip`;
      if (typeof window.saveAs === "function") {
        window.saveAs(zipBlob, filename);
      } else {
        const url = URL.createObjectURL(zipBlob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }

      setProgress(100, "Arsip ZIP selesai dibuat!", filename);
      toast(`Berhasil mengunduh ${filename}`, "success");
    } catch (err) {
      if (err?.message === "CANCELLED") toast("Ekspor ZIP dibatalkan dengan aman.", "info");
      else {
        console.error("Gagal ekspor ZIP:", err);
        toast("Gagal membuat arsip ZIP.", "error");
      }
    } finally {
      state.exporting = false;
      setTimeout(hideProgress, 1800);
    }
  }

  function bindEvents(root) {
    if (!root || root.dataset.pfBound === "1") return;
    root.dataset.pfBound = "1";

    root.addEventListener("change", (e) => {
      const t = e.target;
      if (t.id === "pfFilterTA") { state.filters.tahunAjaran = t.value; renderHierarchy(); }
      else if (t.id === "pfFilterSem") { state.filters.semester = t.value; renderHierarchy(); }
      else if (t.id === "pfFilterStatus") { state.filters.statusScope = t.value; renderHierarchy(); }
      else if (t.dataset.pfCheck) {
        if (t.checked) state.selectedIds.add(t.dataset.pfCheck);
        else state.selectedIds.delete(t.dataset.pfCheck);
        updateEstimates();
      } else if (t.dataset.pfOrder) {
        state.orderMap.set(t.dataset.pfOrder, Math.max(1, parseInt(t.value, 10) || 1));
        renderHierarchy();
      }
    });

    root.addEventListener("click", async (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      if (btn.id === "pfBtnRefresh") {
        await collectPortfolioItems();
        renderHierarchy();
        toast("Daftar dokumen portofolio diperbarui.", "info");
      } else if (btn.id === "pfBtnSelectAll") {
        const filtered = getFilteredItems();
        const allSelected = filtered.length > 0 && filtered.every((it) => state.selectedIds.has(it.id));
        filtered.forEach((it) => { if (allSelected) state.selectedIds.delete(it.id); else state.selectedIds.add(it.id); });
        renderHierarchy();
      } else if (btn.id === "pfBtnExportPDF") {
        await exportCombinedPDF();
      } else if (btn.id === "pfBtnExportZIP") {
        await exportFullZIP();
      } else if (btn.id === "pfBtnCancelExport") {
        state.cancelled = true;
      }
    });
  }

  async function open() {
    let root = document.getElementById(VIEW_ID);
    if (!root) {
      root = document.createElement("div");
      root.id = VIEW_ID;
      root.className = "hidden min-h-screen flex-col bg-slate-100 lg:pl-[240px] pb-20 md:pb-8";
      document.body.appendChild(root);
    }
    await collectPortfolioItems();
    root.innerHTML = buildContainerHtml();
    bindEvents(root);
    renderHierarchy();
    state.mounted = true;
  }

  window.MejaGuruPortfolio = {
    open,
    refresh: async () => { await collectPortfolioItems(); renderHierarchy(); },
    exportCombinedPDF,
    exportFullZIP
  };
})();
