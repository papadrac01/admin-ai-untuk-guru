/**
 * MejaGuru — Document Center Terpadu (Fase 2)
 * Mengelola seluruh jenis dokumen dalam satu antarmuka berbasis IndexedDB (mejaguru_db_v2):
 * - 5 Status: belum_dibuat, draft, dalam_peninjauan, disetujui, diterbitkan
 * - Penomoran versi otomatis (v1, v2, ...) & riwayat snapshot (document_snapshots)
 * - Pencarian & filter berdasarkan jenis dokumen dan status
 * - Pratinjau cepat, duplikasi, ubah status (dengan snapshot otomatis), dan hapus berkonfirmasi
 */
(() => {
  "use strict";

  const STATUS_META = {
    belum_dibuat: {
      label: "Belum Dibuat",
      badgeClass: "bg-slate-100 text-slate-600 border-slate-200"
    },
    draft: {
      label: "Draft",
      badgeClass: "bg-amber-50 text-amber-700 border-amber-200"
    },
    dalam_peninjauan: {
      label: "Dalam Peninjauan",
      badgeClass: "bg-sky-50 text-sky-700 border-sky-200"
    },
    disetujui: {
      label: "Disetujui",
      badgeClass: "bg-indigo-50 text-indigo-700 border-indigo-200"
    },
    diterbitkan: {
      label: "Diterbitkan",
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200"
    }
  };

  const DOC_TYPES = [
    { value: "all", label: "Semua Jenis" },
    { value: "modul_ajar", label: "Modul Ajar" },
    { value: "prota_promes", label: "Prota & Promes" },
    { value: "cp_tp_atp", label: "CP / TP / ATP" },
    { value: "jurnal", label: "Jurnal Harian" },
    { value: "asesmen", label: "Asesmen & KKTP" },
    { value: "portofolio", label: "E-Portofolio" }
  ];

  let state = {
    search: "",
    filterType: "all",
    filterStatus: "all",
    previewDocId: null,
    snapshotDocId: null
  };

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

  function formatDate(iso) {
    if (!iso) return "-";
    try {
      return new Date(iso).toLocaleString("id-ID", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch {
      return iso;
    }
  }

  function ensureContainer() {
    if (containerEl) return containerEl;
    containerEl = document.getElementById("viewDocumentCenter");
    if (!containerEl) {
      containerEl = document.createElement("div");
      containerEl.id = "viewDocumentCenter";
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
      "viewMasterData"
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.classList.add("hidden");
        el.classList.remove("flex");
      }
    });
  }

  async function open() {
    hideOtherViews();
    const el = ensureContainer();
    el.classList.remove("hidden");
    el.classList.add("flex");
    await render();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  async function saveSnapshot(doc, note = "Snapshot otomatis") {
    if (!doc || !doc.id) return;
    await storage().put("document_snapshots", {
      id: storage().generateId("snap"),
      document_id: doc.id,
      version: Number(doc.version) || 1,
      status: doc.status || "draft",
      note,
      payload: JSON.parse(JSON.stringify(doc)),
      created_at: new Date().toISOString()
    });
  }

  async function updateStatus(docId, newStatus) {
    const doc = await storage().get("documents", docId);
    if (!doc) return;
    if (!STATUS_META[newStatus]) return;

    const oldStatus = doc.status || "draft";
    if (oldStatus === newStatus) return;

    // Simpan snapshot sebelum status naik / berubah
    await saveSnapshot(doc, `Sebelum ubah status: ${STATUS_META[oldStatus]?.label || oldStatus} → ${STATUS_META[newStatus].label}`);

    const updated = {
      ...doc,
      status: newStatus,
      version: (Number(doc.version) || 1) + (newStatus === "diterbitkan" ? 1 : 0),
      updated_at: new Date().toISOString()
    };
    await storage().put("documents", updated);
    toast(`Status diubah menjadi "${STATUS_META[newStatus].label}".`, "success");
    await render();
  }

  async function duplicateDocument(docId) {
    const doc = await storage().get("documents", docId);
    if (!doc) return;
    const copy = {
      ...JSON.parse(JSON.stringify(doc)),
      id: storage().generateId("doc"),
      title: `${doc.title || "Dokumen"} (Salinan)`,
      status: "draft",
      version: 1,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    await storage().put("documents", copy);
    await saveSnapshot(copy, "Salinan awal dibuat");
    toast("Dokumen berhasil diduplikasi.", "success");
    await render();
  }

  async function deleteDocument(docId) {
    const doc = await storage().get("documents", docId);
    if (!doc) return;
    const ok = await askConfirm({
      title: "Hapus Dokumen?",
      message: `Dokumen "${doc.title || "Tanpa Judul"}" beserta riwayat snapshot-nya akan dihapus secara permanen dari IndexedDB.`,
      confirmLabel: "Ya, Hapus",
      variant: "danger"
    });
    if (!ok) return;

    await storage().delete("documents", docId);
    const snaps = await storage().getByIndex("document_snapshots", "by_document", docId);
    for (const s of snaps) {
      await storage().delete("document_snapshots", s.id);
    }
    if (state.previewDocId === docId) state.previewDocId = null;
    if (state.snapshotDocId === docId) state.snapshotDocId = null;
    toast("Dokumen berhasil dihapus.", "success");
    await render();
  }

  async function createQuickDocument() {
    const title = `Dokumen Baru ${new Date().toLocaleDateString("id-ID")}`;
    const doc = {
      id: storage().generateId("doc"),
      doc_type: state.filterType !== "all" ? state.filterType : "modul_ajar",
      title,
      subject_name: "",
      class_name: "",
      status: "draft",
      version: 1,
      data: { catatan: "" },
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    await storage().put("documents", doc);
    await saveSnapshot(doc, "Dokumen awal dibuat");
    toast("Dokumen baru ditambahkan ke Document Center.", "success");
    await render();
  }

  async function render() {
    const el = ensureContainer();
    const allDocs = await storage().getAll("documents");

    const sorted = [...allDocs].sort(
      (a, b) => new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime()
    );

    const q = state.search.trim().toLowerCase();
    const filtered = sorted.filter((d) => {
      if (state.filterType !== "all" && (d.doc_type || "modul_ajar") !== state.filterType) {
        return false;
      }
      if (state.filterStatus !== "all" && (d.status || "draft") !== state.filterStatus) {
        return false;
      }
      if (q) {
        const hay = `${d.title || ""} ${d.subject_name || ""} ${d.class_name || ""} ${d.doc_type || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const cardsHtml = filtered
      .map((doc) => {
        const st = STATUS_META[doc.status] || STATUS_META.draft;
        const ver = Number(doc.version) || 1;
        return `
          <article class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col gap-3">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-1.5 flex-wrap mb-1">
                  <span class="text-[10px] font-bold px-2 py-0.5 rounded-full border ${st.badgeClass}">${escapeHtml(st.label)}</span>
                  <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">v${ver}</span>
                  <span class="text-[10px] font-semibold text-slate-500 uppercase">${escapeHtml((doc.doc_type || "modul_ajar").replace(/_/g, " "))}</span>
                </div>
                <h3 class="text-sm font-bold text-slate-900 truncate">${escapeHtml(doc.title || "Dokumen Tanpa Judul")}</h3>
                <p class="text-[11px] text-slate-500 truncate">${escapeHtml(doc.subject_name || "-")} &bull; ${escapeHtml(doc.class_name || "-")} &bull; ${formatDate(doc.updated_at)}</p>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
              <select data-dc-status="${escapeHtml(doc.id)}" aria-label="Ubah status dokumen" class="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700">
                ${Object.entries(STATUS_META)
                  .map(
                    ([k, meta]) =>
                      `<option value="${k}" ${(doc.status || "draft") === k ? "selected" : ""}>${escapeHtml(meta.label)}</option>`
                  )
                  .join("")}
              </select>
              <button type="button" data-dc-action="preview" data-id="${escapeHtml(doc.id)}" class="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50">Pratinjau</button>
              <button type="button" data-dc-action="snapshots" data-id="${escapeHtml(doc.id)}" class="px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">Riwayat</button>
              <button type="button" data-dc-action="duplicate" data-id="${escapeHtml(doc.id)}" class="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50">Duplikasi</button>
              <button type="button" data-dc-action="delete" data-id="${escapeHtml(doc.id)}" class="ml-auto px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-700 hover:bg-rose-100">Hapus</button>
            </div>
          </article>`;
      })
      .join("");

    let modalHtml = "";
    if (state.previewDocId) {
      const doc = allDocs.find((d) => d.id === state.previewDocId);
      if (doc) {
        modalHtml = `
          <div id="dcModalOverlay" class="fixed inset-0 z-[95] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
            <div class="w-full max-w-2xl max-h-[85vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
              <div class="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
                <h3 class="text-sm font-bold text-slate-900 truncate">Pratinjau: ${escapeHtml(doc.title || "Dokumen")} (v${Number(doc.version) || 1})</h3>
                <button type="button" id="dcCloseModalBtn" class="w-9 h-9 rounded-lg hover:bg-slate-100 text-lg text-slate-500">×</button>
              </div>
              <div class="p-5 overflow-y-auto text-xs text-slate-700 space-y-2">
                <pre class="bg-slate-50 border border-slate-200 rounded-xl p-3 overflow-x-auto whitespace-pre-wrap">${escapeHtml(JSON.stringify(doc.data || doc, null, 2))}</pre>
              </div>
            </div>
          </div>`;
      }
    } else if (state.snapshotDocId) {
      const doc = allDocs.find((d) => d.id === state.snapshotDocId);
      const snaps = await storage().getByIndex("document_snapshots", "by_document", state.snapshotDocId);
      const snapRows = snaps
        .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
        .map(
          (s) => `
          <div class="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
            <div>
              <div class="text-xs font-bold text-slate-900">v${Number(s.version) || 1} &bull; ${escapeHtml(STATUS_META[s.status]?.label || s.status)}</div>
              <div class="text-[11px] text-slate-500">${escapeHtml(s.note || "Snapshot")} &bull; ${formatDate(s.created_at)}</div>
            </div>
          </div>`
        )
        .join("");

      modalHtml = `
        <div id="dcModalOverlay" class="fixed inset-0 z-[95] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div class="w-full max-w-lg max-h-[80vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
            <div class="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
              <h3 class="text-sm font-bold text-slate-900 truncate">Riwayat Snapshot: ${escapeHtml(doc?.title || "Dokumen")}</h3>
              <button type="button" id="dcCloseModalBtn" class="w-9 h-9 rounded-lg hover:bg-slate-100 text-lg text-slate-500">×</button>
            </div>
            <div class="p-5 overflow-y-auto space-y-2">
              ${snapRows || '<p class="text-xs text-slate-400">Belum ada riwayat snapshot untuk dokumen ini.</p>'}
            </div>
          </div>
        </div>`;
    }

    el.innerHTML = `
      <main class="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-5 flex-1">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 class="text-xl font-extrabold text-slate-900">E-Portofolio &amp; Document Center</h1>
            <p class="text-xs text-slate-500">Kelola versi, status persetujuan, dan riwayat snapshot seluruh dokumen MejaGuru.</p>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" id="dcCreateBtn" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">+ Dokumen Baru</button>
            <button type="button" onclick="window.MejaGuruShell && window.MejaGuruShell.navigate('beranda')" class="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50">&larr; Beranda</button>
          </div>
        </div>

        <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center gap-2.5">
          <input type="search" id="dcSearchInput" value="${escapeHtml(state.search)}" placeholder="Cari judul, mapel, atau kelas..." class="flex-1 min-w-[200px] rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm" />
          <select id="dcFilterType" class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-semibold">
            ${DOC_TYPES.map((t) => `<option value="${t.value}" ${state.filterType === t.value ? "selected" : ""}>${escapeHtml(t.label)}</option>`).join("")}
          </select>
          <select id="dcFilterStatus" class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-semibold">
            <option value="all" ${state.filterStatus === "all" ? "selected" : ""}>Semua Status</option>
            ${Object.entries(STATUS_META)
              .map(([k, m]) => `<option value="${k}" ${state.filterStatus === k ? "selected" : ""}>${escapeHtml(m.label)}</option>`)
              .join("")}
          </select>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          ${cardsHtml || '<div class="md:col-span-2 bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center text-xs text-slate-400">Tidak ada dokumen yang sesuai filter saat ini.</div>'}
        </div>
      </main>
      ${modalHtml}
    `;

    // Event bindings
    el.querySelector("#dcCreateBtn")?.addEventListener("click", createQuickDocument);
    el.querySelector("#dcSearchInput")?.addEventListener("input", (e) => {
      state.search = e.target.value;
      render();
    });
    el.querySelector("#dcFilterType")?.addEventListener("change", (e) => {
      state.filterType = e.target.value;
      render();
    });
    el.querySelector("#dcFilterStatus")?.addEventListener("change", (e) => {
      state.filterStatus = e.target.value;
      render();
    });

    el.querySelectorAll("[data-dc-status]").forEach((sel) => {
      sel.addEventListener("change", (e) => updateStatus(sel.dataset.dcStatus, e.target.value));
    });

    el.querySelectorAll("[data-dc-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const action = btn.dataset.dcAction;
        const id = btn.dataset.id;
        if (action === "preview") {
          state.previewDocId = id;
          state.snapshotDocId = null;
          render();
        } else if (action === "snapshots") {
          state.snapshotDocId = id;
          state.previewDocId = null;
          render();
        } else if (action === "duplicate") {
          duplicateDocument(id);
        } else if (action === "delete") {
          deleteDocument(id);
        }
      });
    });

    el.querySelector("#dcCloseModalBtn")?.addEventListener("click", () => {
      state.previewDocId = null;
      state.snapshotDocId = null;
      render();
    });
    el.querySelector("#dcModalOverlay")?.addEventListener("click", (e) => {
      if (e.target.id === "dcModalOverlay") {
        state.previewDocId = null;
        state.snapshotDocId = null;
        render();
      }
    });
  }

  window.MejaGuruDocumentCenter = {
    STATUS_META,
    open,
    render,
    saveSnapshot,
    updateStatus,
    duplicateDocument,
    deleteDocument
  };
})();
