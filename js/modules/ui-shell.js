/**
 * MejaGuru — UI Shell (Fase 2 + Routing Fase 3 & Fase 4)
 * - Navigasi 7 Menu Utama (Sidebar Desktop 240px collapsible, Drawer Tablet, Bottom Nav <768px)
 * - Top Context Bar tetap (Tahun Ajaran | Semester | Kelas/Mapel | Status Simpan)
 * - Sistem Toast Terpadu (menggantikan #appToast & #attToast terpisah)
 * - Modal Konfirmasi Kustom Aksesibel (Esc & Focus-Trap, menggantikan window.confirm)
 * - Dashboard Kelengkapan Administrasi dinamis berdasarkan peran guru & required_doc_types
 */
(() => {
  "use strict";

  const MENU_ITEMS = [
    { id: "beranda", label: "Beranda", icon: "🏠", shortLabel: "Beranda", mobile: true },
    { id: "data_saya", label: "Data Saya", icon: "🗂️", shortLabel: "Data", mobile: true },
    { id: "perencanaan", label: "Perencanaan", icon: "📅", shortLabel: "Rencana", mobile: true },
    { id: "pelaksanaan", label: "Pelaksanaan", icon: "📓", shortLabel: "Jurnal", mobile: true },
    { id: "penilaian", label: "Penilaian", icon: "📊", shortLabel: "Nilai", mobile: false },
    { id: "e_portofolio", label: "E-Portofolio", icon: "📁", shortLabel: "Portofolio", mobile: false },
    { id: "pengaturan", label: "Pengaturan", icon: "⚙️", shortLabel: "Atur", mobile: false }
  ];

  const REQUIRED_DOCS_BY_ROLE = {
    guru_kelas: [
      { key: "kalender_akademik", label: "Kalender Akademik" },
      { key: "cp_tp_atp", label: "CP, TP & ATP" },
      { key: "prota_promes", label: "Prota & Promes" },
      { key: "modul_ajar", label: "Modul Ajar" },
      { key: "jurnal_harian", label: "Jurnal Harian Guru" },
      { key: "absensi", label: "Rekap Absensi Murid" },
      { key: "asesmen", label: "Instrumen Asesmen & KKTP" }
    ],
    guru_mapel: [
      { key: "cp_tp_atp", label: "CP, TP & ATP" },
      { key: "prota_promes", label: "Prota & Promes" },
      { key: "modul_ajar", label: "Modul Ajar" },
      { key: "jurnal_harian", label: "Jurnal Mengajar" },
      { key: "asesmen", label: "Instrumen Asesmen & Nilai" }
    ],
    wali_kelas: [
      { key: "kalender_akademik", label: "Kalender Akademik" },
      { key: "absensi", label: "Rekap Absensi Kelas" },
      { key: "jurnal_harian", label: "Jurnal Kelas" },
      { key: "e_portofolio", label: "E-Portofolio & Catatan Murid" }
    ]
  };

  let shellState = {
    activeMenu: "beranda",
    sidebarCollapsed: false,
    mobileDrawerOpen: false,
    saveStatus: "saved", // "saved" | "saving" | "error"
    context: {
      academicYearLabel: "2026/2027",
      semesterLabel: "Ganjil",
      classLabel: "Belum dipilih",
      subjectLabel: "Semua Mapel",
      role: "guru_kelas"
    }
  };

  let toastTimer = null;
  let confirmResolver = null;
  let lastFocusedElement = null;

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /**
   * 1. SISTEM TOAST TERPADU
   * Menyatukan #appToast dan #attToast ke satu elemen notifikasi elegan.
   */
  function showToast(message, type = "info", durationMs = 3200) {
    let el = document.getElementById("mgUnifiedToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "mgUnifiedToast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }

    const colorClass =
      type === "error"
        ? "bg-rose-700 text-white border-rose-800"
        : type === "success"
        ? "bg-emerald-700 text-white border-emerald-800"
        : type === "warning"
        ? "bg-amber-600 text-white border-amber-700"
        : "bg-slate-900 text-white border-slate-800";

    const icon =
      type === "error" ? "✕" : type === "success" ? "✓" : type === "warning" ? "!" : "i";

    el.className = `no-print fixed bottom-20 md:bottom-5 right-4 left-4 sm:left-auto z-[90] flex items-center gap-2.5 px-4 py-3 rounded-xl border text-xs sm:text-sm font-semibold shadow-xl transition-all duration-200 ${colorClass}`;
    el.innerHTML = `
      <span class="inline-flex items-center justify-center w-5 h-5 rounded-full bg-white/20 text-[11px] font-bold shrink-0">${icon}</span>
      <span class="flex-1">${escapeHtml(message)}</span>
    `;
    el.classList.remove("hidden", "opacity-0");

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add("opacity-0");
      setTimeout(() => el.classList.add("hidden"), 200);
    }, durationMs);
  }

  /**
   * 2. MODAL KONFIRMASI KUSTOM AKSESIBEL (Esc & Focus-Trap)
   * Menggantikan window.confirm() dengan Promise<boolean>.
   */
  function ensureConfirmModal() {
    let modal = document.getElementById("mgConfirmModal");
    if (modal) return modal;

    modal = document.createElement("div");
    modal.id = "mgConfirmModal";
    modal.className =
      "no-print hidden fixed inset-0 z-[100] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4";
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-labelledby", "mgConfirmTitle");
    modal.setAttribute("aria-describedby", "mgConfirmMessage");

    modal.innerHTML = `
      <div class="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden">
        <div class="px-5 py-4 border-b border-slate-100">
          <h3 id="mgConfirmTitle" class="text-base font-bold text-slate-900">Konfirmasi Tindakan</h3>
        </div>
        <div class="px-5 py-4">
          <p id="mgConfirmMessage" class="text-xs sm:text-sm text-slate-600 leading-relaxed"></p>
        </div>
        <div class="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
          <button type="button" id="mgConfirmCancelBtn" class="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition">
            Batal
          </button>
          <button type="button" id="mgConfirmOkBtn" class="min-h-[44px] px-4 py-2 rounded-xl bg-rose-600 text-white text-xs sm:text-sm font-bold hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-500 transition">
            Ya, Lanjutkan
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    const finish = (result) => {
      modal.classList.add("hidden");
      if (lastFocusedElement && typeof lastFocusedElement.focus === "function") {
        lastFocusedElement.focus();
      }
      if (confirmResolver) {
        const resolve = confirmResolver;
        confirmResolver = null;
        resolve(result);
      }
    };

    modal.querySelector("#mgConfirmCancelBtn").addEventListener("click", () => finish(false));
    modal.querySelector("#mgConfirmOkBtn").addEventListener("click", () => finish(true));
    modal.addEventListener("click", (e) => {
      if (e.target === modal) finish(false);
    });

    modal.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        finish(false);
        return;
      }
      if (e.key === "Tab") {
        const focusables = modal.querySelectorAll("button:not([disabled])");
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    });

    return modal;
  }

  function confirmDialog({
    title = "Konfirmasi Tindakan",
    message = "Apakah Anda yakin ingin melanjutkan?",
    confirmLabel = "Ya, Lanjutkan",
    cancelLabel = "Batal",
    variant = "danger" // "danger" | "primary"
  } = {}) {
    const modal = ensureConfirmModal();
    lastFocusedElement = document.activeElement;

    modal.querySelector("#mgConfirmTitle").textContent = title;
    modal.querySelector("#mgConfirmMessage").textContent = message;
    const okBtn = modal.querySelector("#mgConfirmOkBtn");
    const cancelBtn = modal.querySelector("#mgConfirmCancelBtn");

    okBtn.textContent = confirmLabel;
    cancelBtn.textContent = cancelLabel;
    okBtn.className =
      variant === "primary"
        ? "min-h-[44px] px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs sm:text-sm font-bold hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 transition"
        : "min-h-[44px] px-4 py-2 rounded-xl bg-rose-600 text-white text-xs sm:text-sm font-bold hover:bg-rose-700 focus:outline-none focus:ring-2 focus:ring-rose-500 transition";

    modal.classList.remove("hidden");
    setTimeout(() => cancelBtn.focus(), 10);

    return new Promise((resolve) => {
      confirmResolver = resolve;
    });
  }

  /**
   * 3. RENDER SHELL (SIDEBAR, TOP CONTEXT BAR, BOTTOM NAV)
   */
  function updateSaveStatus(status = "saved", text = "") {
    shellState.saveStatus = status;
    const el = document.getElementById("mgSaveStatusBadge");
    if (!el) return;

    if (status === "saving") {
      el.className =
        "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200";
      el.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span><span>${escapeHtml(text || "Menyimpan...")}</span>`;
    } else if (status === "error") {
      el.className =
        "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200";
      el.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span><span>${escapeHtml(text || "Gagal simpan")}</span>`;
    } else {
      el.className =
        "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200";
      el.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span><span>${escapeHtml(text || "Tersimpan lokal")}</span>`;
    }
  }

  function updateContextBar(partial = {}) {
    shellState.context = { ...shellState.context, ...partial };
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    set("mgCtxAy", shellState.context.academicYearLabel || "2026/2027");
    set("mgCtxSem", shellState.context.semesterLabel || "Ganjil");
    set("mgCtxClass", shellState.context.classLabel || "Belum dipilih");
    set("mgCtxSubject", shellState.context.subjectLabel || "Semua Mapel");
  }

  function toggleSidebarCollapse() {
    shellState.sidebarCollapsed = !shellState.sidebarCollapsed;
    const sidebar = document.getElementById("mgSidebar");
    const mainWrap = document.getElementById("mgMainOffset");
    if (sidebar) {
      sidebar.classList.toggle("w-[240px]", !shellState.sidebarCollapsed);
      sidebar.classList.toggle("w-[76px]", shellState.sidebarCollapsed);
      sidebar.querySelectorAll(".mg-nav-label").forEach((el) => {
        el.classList.toggle("hidden", shellState.sidebarCollapsed);
      });
    }
    if (mainWrap) {
      mainWrap.classList.toggle("lg:pl-[240px]", !shellState.sidebarCollapsed);
      mainWrap.classList.toggle("lg:pl-[76px]", shellState.sidebarCollapsed);
    }
  }

  function toggleMobileDrawer(open) {
    shellState.mobileDrawerOpen = typeof open === "boolean" ? open : !shellState.mobileDrawerOpen;
    const drawer = document.getElementById("mgMobileDrawer");
    const backdrop = document.getElementById("mgDrawerBackdrop");
    if (drawer) drawer.classList.toggle("-translate-x-full", !shellState.mobileDrawerOpen);
    if (backdrop) backdrop.classList.toggle("hidden", !shellState.mobileDrawerOpen);
  }

  function highlightActiveMenu(menuId) {
    shellState.activeMenu = menuId;
    document.querySelectorAll("[data-mg-menu]").forEach((btn) => {
      const active = btn.dataset.mgMenu === menuId;
      btn.setAttribute("aria-current", active ? "page" : "false");
      if (btn.classList.contains("mg-bottom-btn")) {
        btn.className = `mg-bottom-btn flex flex-col items-center justify-center min-h-[52px] min-w-[44px] flex-1 gap-0.5 text-[10px] font-bold transition ${
          active ? "text-indigo-700" : "text-slate-500 hover:text-slate-800"
        }`;
      } else {
        btn.className = `mg-nav-btn w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition ${
          active
            ? "bg-indigo-600 text-white shadow-sm"
            : "text-slate-700 hover:bg-slate-100"
        }`;
      }
    });
  }

  /**
   * 4. ROUTING 7 MENU UTAMA
   */
  function navigate(menuId) {
    highlightActiveMenu(menuId);
    toggleMobileDrawer(false);

    if (menuId === "beranda") {
      if (typeof window.showView === "function") window.showView("dashboard");
      refreshAdminCompletenessDashboard();
    } else if (menuId === "data_saya") {
      if (window.MejaGuruMasterData && typeof window.MejaGuruMasterData.open === "function") {
        window.MejaGuruMasterData.open();
      } else if (typeof window.openProfileModal === "function") {
        window.openProfileModal();
      }
    } else if (menuId === "perencanaan") {
      if (typeof window.switchTopModule === "function") window.switchTopModule("curriculum");
    } else if (menuId === "pelaksanaan") {
      if (typeof window.switchTopModule === "function") window.switchTopModule("journal");
    } else if (menuId === "penilaian") {
      if (typeof window.switchTopModule === "function") {
        window.switchTopModule("assessment");
      } else if (window.MejaGuruAssessment && typeof window.MejaGuruAssessment.open === "function") {
        window.MejaGuruAssessment.open();
      }
    } else if (menuId === "e_portofolio") {
      if (typeof window.switchTopModule === "function") {
        window.switchTopModule("portfolio");
      } else if (window.MejaGuruPortfolio && typeof window.MejaGuruPortfolio.open === "function") {
        window.MejaGuruPortfolio.open();
      } else if (window.MejaGuruDocumentCenter && typeof window.MejaGuruDocumentCenter.open === "function") {
        window.MejaGuruDocumentCenter.open();
      } else {
        showToast("E-Portofolio & Export Suite siap digunakan.", "info");
      }
    } else if (menuId === "pengaturan") {
      if (window.MejaGuruMasterData && typeof window.MejaGuruMasterData.openSettings === "function") {
        window.MejaGuruMasterData.openSettings();
      } else {
        showToast("Pengaturan aplikasi & migrasi data lokal.", "info");
      }
    }
  }

  /**
   * 5. DASHBOARD KELENGKAPAN ADMINISTRASI (DINAMIS PER PERAN)
   */
  async function refreshAdminCompletenessDashboard() {
    const container = document.getElementById("mgAdminCompleteness");
    if (!container || !window.MejaGuruStorage) return;

    const storage = window.MejaGuruStorage;
    const stats = await storage.getStats();
    const profiles = await storage.getAll("teacher_profiles");
    const activeProfile = profiles.find((p) => p.is_active) || profiles[0];
    const role = activeProfile?.role || "guru_kelas";
    const requiredList = REQUIRED_DOCS_BY_ROLE[role] || REQUIRED_DOCS_BY_ROLE.guru_kelas;

    // Auto-collapse Welcome Guide jika Master Data sudah terisi
    const hasMasterData = stats.teacher_profiles > 0 || stats.classes > 0;
    if (hasMasterData) {
      const welcomeEl = document.getElementById("welcomeGuideSection");
      if (welcomeEl && !welcomeEl.dataset.userToggled) {
        welcomeEl.classList.add("hidden");
        const icon = document.getElementById("btnToggleWelcomeIcon");
        const text = document.getElementById("btnToggleWelcomeText");
        if (icon) icon.textContent = "▼";
        if (text) text.textContent = "Tampilkan Panduan";
      }
    }

    const doneMap = {
      kalender_akademik: stats.academic_calendar_events > 0,
      cp_tp_atp: stats.curriculum_cp_tp > 0,
      prota_promes: stats.curriculum_cp_tp > 0,
      modul_ajar: stats.documents > 0,
      jurnal_harian: stats.journal_entries > 0,
      absensi: stats.students > 0 || stats.attendance_records > 0,
      asesmen: stats.assessment_scores > 0 || stats.documents > 0,
      e_portofolio: stats.attachments > 0 || stats.documents > 0
    };

    const doneCount = requiredList.filter((item) => doneMap[item.key]).length;
    const pct = requiredList.length > 0 ? Math.round((doneCount / requiredList.length) * 100) : 0;

    const roleLabel =
      role === "guru_mapel"
        ? "Guru Mata Pelajaran"
        : role === "wali_kelas"
        ? "Wali Kelas"
        : "Guru Kelas";

    container.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 class="text-sm sm:text-base font-bold text-slate-900">Kelengkapan Administrasi (${escapeHtml(roleLabel)})</h3>
            <p class="text-xs text-slate-500">${doneCount} dari ${requiredList.length} komponen utama telah tersedia di perangkat Anda.</p>
          </div>
          <span class="inline-flex items-center px-3 py-1 rounded-full text-xs font-extrabold ${
            pct === 100
              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
              : "bg-indigo-50 text-indigo-700 border border-indigo-200"
          }">${pct}% Lengkap</span>
        </div>
        <div class="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
          <div class="h-full bg-indigo-600 rounded-full transition-all duration-300" style="width:${pct}%"></div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          ${requiredList
            .map((item) => {
              const ok = Boolean(doneMap[item.key]);
              return `
                <div class="rounded-xl border px-3 py-2.5 flex items-center gap-2.5 text-xs ${
                  ok
                    ? "bg-emerald-50/70 border-emerald-200 text-emerald-900"
                    : "bg-slate-50 border-slate-200 text-slate-600"
                }">
                  <span class="w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${
                    ok ? "bg-emerald-600 text-white" : "bg-slate-300 text-white"
                  }">${ok ? "✓" : "•"}</span>
                  <span class="font-semibold truncate">${escapeHtml(item.label)}</span>
                </div>`;
            })
            .join("")}
        </div>
      </div>
    `;
  }

  /**
   * 6. MOUNT CHROME (SIDEBAR + TOP CONTEXT BAR + BOTTOM NAV)
   */
  function mountShell() {
    if (document.getElementById("mgSidebar")) return;

    const navButtonsHtml = MENU_ITEMS.map(
      (item) => `
        <button type="button" data-mg-menu="${item.id}" class="mg-nav-btn w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-100 transition">
          <span class="text-base shrink-0">${item.icon}</span>
          <span class="mg-nav-label truncate">${escapeHtml(item.label)}</span>
        </button>`
    ).join("");

    const bottomButtonsHtml = MENU_ITEMS.filter((i) => i.mobile)
      .map(
        (item) => `
          <button type="button" data-mg-menu="${item.id}" class="mg-bottom-btn flex flex-col items-center justify-center min-h-[52px] min-w-[44px] flex-1 gap-0.5 text-[10px] font-bold text-slate-500 transition">
            <span class="text-base leading-none">${item.icon}</span>
            <span>${escapeHtml(item.shortLabel)}</span>
          </button>`
      )
      .join("");

    const shellFragment = document.createElement("div");
    shellFragment.id = "mgShellChrome";
    shellFragment.className = "no-print";
    shellFragment.innerHTML = `
      <!-- Backdrop Drawer Mobile -->
      <div id="mgDrawerBackdrop" class="hidden fixed inset-0 z-40 bg-slate-900/40 backdrop-blur-xs lg:hidden"></div>

      <!-- Sidebar Desktop (240px collapsible) -->
      <aside id="mgSidebar" aria-label="Navigasi Utama MejaGuru" class="hidden lg:flex flex-col fixed top-0 left-0 bottom-0 z-30 w-[240px] bg-white border-r border-slate-200 transition-all duration-200">
        <div class="h-16 px-4 flex items-center justify-between border-b border-slate-100">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center font-extrabold text-xs shrink-0">MG</div>
            <span class="mg-nav-label font-extrabold text-slate-900 text-base truncate">MejaGuru</span>
          </div>
          <button type="button" id="mgCollapseSidebarBtn" title="Ciutkan / Lebarkan Sidebar" aria-label="Ciutkan atau lebarkan sidebar" class="min-w-[36px] min-h-[36px] rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100 flex items-center justify-center text-xs">
            ⇄
          </button>
        </div>
        <nav class="flex-1 p-3 space-y-1 overflow-y-auto">${navButtonsHtml}</nav>
        <div class="p-3 border-t border-slate-100">
          <button type="button" onclick="window.openAboutModal && window.openAboutModal()" class="w-full min-h-[40px] px-3 rounded-xl text-xs font-semibold text-slate-500 hover:bg-slate-100 flex items-center gap-2.5">
            <span>ℹ️</span>
            <span class="mg-nav-label">Tentang MejaGuru</span>
          </button>
        </div>
      </aside>

      <!-- Drawer Tablet & Mobile -->
      <aside id="mgMobileDrawer" aria-label="Menu Samping MejaGuru" class="fixed top-0 left-0 bottom-0 z-50 w-[260px] bg-white border-r border-slate-200 shadow-2xl transform -translate-x-full transition-transform duration-200 flex flex-col lg:hidden">
        <div class="h-16 px-4 flex items-center justify-between border-b border-slate-100">
          <div class="flex items-center gap-2.5">
            <div class="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 text-white flex items-center justify-center font-extrabold text-xs">MG</div>
            <span class="font-extrabold text-slate-900 text-base">MejaGuru</span>
          </div>
          <button type="button" id="mgCloseDrawerBtn" aria-label="Tutup menu" class="min-w-[44px] min-h-[44px] rounded-xl text-slate-500 hover:bg-slate-100 text-xl">×</button>
        </div>
        <nav class="flex-1 p-3 space-y-1 overflow-y-auto">${navButtonsHtml}</nav>
      </aside>

      <!-- Top Context Bar Tetap -->
      <div id="mgTopContextBar" class="sticky top-0 z-20 lg:pl-[240px] bg-white/95 backdrop-blur border-b border-slate-200 transition-all duration-200">
        <div class="px-4 sm:px-6 h-12 flex items-center justify-between gap-3 text-xs">
          <div class="flex items-center gap-2 min-w-0">
            <button type="button" id="mgOpenDrawerBtn" aria-label="Buka menu navigasi" class="lg:hidden min-w-[40px] min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 text-slate-700 font-bold flex items-center justify-center">
              ☰
            </button>
            <div class="flex items-center gap-1.5 sm:gap-2 truncate text-slate-600 font-semibold">
              <span class="px-2 py-0.5 rounded-md bg-slate-100 text-slate-800" id="mgCtxAy">2026/2027</span>
              <span class="text-slate-300">|</span>
              <span class="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700" id="mgCtxSem">Ganjil</span>
              <span class="text-slate-300 hidden sm:inline">|</span>
              <span class="hidden sm:inline truncate" id="mgCtxClass">Belum dipilih</span>
              <span class="text-slate-300 hidden md:inline">|</span>
              <span class="hidden md:inline truncate text-slate-500" id="mgCtxSubject">Semua Mapel</span>
            </div>
          </div>
          <div id="mgSaveStatusBadge" class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
            <span>Tersimpan lokal</span>
          </div>
        </div>
      </div>

      <!-- Bottom Navigation Mobile (<768px) — 4 item, min 44px -->
      <nav id="mgBottomNav" aria-label="Navigasi Bawah" class="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-slate-200 flex items-center justify-around px-1 pb-safe shadow-lg">
        ${bottomButtonsHtml}
      </nav>
    `;

    document.body.prepend(shellFragment);

    // Event bindings
    shellFragment.querySelectorAll("[data-mg-menu]").forEach((btn) => {
      btn.addEventListener("click", () => navigate(btn.dataset.mgMenu));
    });
    document.getElementById("mgCollapseSidebarBtn")?.addEventListener("click", toggleSidebarCollapse);
    document.getElementById("mgOpenDrawerBtn")?.addEventListener("click", () => toggleMobileDrawer(true));
    document.getElementById("mgCloseDrawerBtn")?.addEventListener("click", () => toggleMobileDrawer(false));
    document.getElementById("mgDrawerBackdrop")?.addEventListener("click", () => toggleMobileDrawer(false));

    highlightActiveMenu(shellState.activeMenu);
  }

  window.MejaGuruShell = {
    MENU_ITEMS,
    mount: mountShell,
    navigate,
    showToast,
    confirm: confirmDialog,
    updateContextBar,
    updateSaveStatus,
    refreshAdminCompletenessDashboard,
    toggleSidebarCollapse,
    toggleMobileDrawer
  };
})();
