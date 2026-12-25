/**
 * MejaGuru — Document Dependency Engine (Fase 3)
 * File: js/core/dependency.js
 *
 * Fitur utama:
 * 1. Mencatat relasi induk-anak pada store `document_dependencies`:
 *    Master Data → Kalender → Prota → Promes → ATP → Modul Ajar → Kisi-kisi → Instrumen/Rubrik → Jurnal & Analisis Nilai
 * 2. Saat data sumber berubah:
 *    - Dokumen berstatus `draft` / `dalam_peninjauan`: ditandai `is_stale = true`,
 *      menyimpan `stale_reason` & `stale_diff`, serta menyediakan sinkronisasi 1-klik.
 *    - Dokumen berstatus `disetujui` / `diterbitkan`: snapshot lama DIKUNCI (tidak ditimpa),
 *      lalu menampilkan dialog konfirmasi untuk membuat versi revisi baru (v+1).
 * 3. Jurnal yang sudah dikonfirmasi terlaksana tidak pernah ditimpa otomatis.
 */
(() => {
  "use strict";

  /**
   * Urutan rantai ketergantungan baku (Master Data hingga Jurnal & Analisis Nilai)
   */
  const DEPENDENCY_CHAIN = [
    "master_data",
    "kalender_akademik",
    "prota",
    "promes",
    "atp",
    "modul_ajar",
    "kisi_kisi",
    "instrumen_rubrik",
    "jurnal",
    "analisis_nilai"
  ];

  const TYPE_LABELS = {
    master_data: "Master Data",
    kalender_akademik: "Kalender Akademik",
    prota: "Prota",
    promes: "Promes",
    atp: "ATP",
    modul_ajar: "Modul Ajar",
    kisi_kisi: "Kisi-kisi",
    instrumen_rubrik: "Instrumen & Rubrik",
    jurnal: "Jurnal Mengajar",
    analisis_nilai: "Analisis Nilai"
  };

  const DRAFT_STATUSES = new Set(["belum_dibuat", "draft", "dalam_peninjauan"]);
  const LOCKED_STATUSES = new Set(["disetujui", "diterbitkan"]);

  function storage() {
    if (!window.MejaGuruStorage) {
      throw new Error("MejaGuruStorage (js/core/storage.js) belum dimuat.");
    }
    return window.MejaGuruStorage;
  }

  function shell() {
    return window.MejaGuruShell || null;
  }

  function docCenter() {
    return window.MejaGuruDocumentCenter || null;
  }

  function toast(msg, type = "info") {
    if (shell() && typeof shell().showToast === "function") {
      shell().showToast(msg, type);
    } else {
      console.log(`[MejaGuruDependency:${type}] ${msg}`);
    }
  }

  async function askConfirm(options) {
    if (shell() && typeof shell().confirm === "function") {
      return shell().confirm(options);
    }
    return window.confirm(options.message || "Lanjutkan tindakan ini?");
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeSummaryValue(val) {
    if (val === null || val === undefined) return "(kosong)";
    if (typeof val === "object") return JSON.stringify(val).slice(0, 120);
    return String(val).slice(0, 120);
  }

  /**
   * Menghitung ringkasan diff sederhana antara snapshot lama & data sumber baru
   */
  function buildDiffEntries(prevSnapshot = {}, nextSnapshot = {}) {
    const diffs = [];
    const keys = new Set([
      ...Object.keys(prevSnapshot || {}),
      ...Object.keys(nextSnapshot || {})
    ]);

    for (const key of keys) {
      if (["updated_at", "created_at", "version", "is_stale"].includes(key)) continue;
      const before = normalizeSummaryValue(prevSnapshot?.[key]);
      const after = normalizeSummaryValue(nextSnapshot?.[key]);
      if (before !== after) {
        diffs.push({ field: key, before, after });
      }
    }
    return diffs;
  }

  /**
   * 1. MENCATAT / MEMPERBARUI RELASI INDUK -> ANAK
   */
  async function link({
    sourceId,
    sourceType,
    targetId,
    targetType,
    relationType = "derives_from",
    meta = {}
  }) {
    if (!sourceId || !targetId) {
      throw new Error("sourceId dan targetId wajib diisi untuk mencatat dependensi.");
    }

    const existing = await storage().getByIndex("document_dependencies", "by_source", sourceId);
    const duplicate = existing.find(
      (dep) => dep.target_id === targetId && dep.relation_type === relationType
    );

    const record = {
      id: duplicate ? duplicate.id : storage().generateId("dep"),
      source_id: String(sourceId),
      source_type: String(sourceType || "unknown"),
      target_id: String(targetId),
      target_type: String(targetType || "unknown"),
      relation_type: String(relationType),
      meta: { ...(duplicate?.meta || {}), ...meta },
      created_at: duplicate?.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    await storage().put("document_dependencies", record);
    return record;
  }

  /**
   * Menghapus relasi dependensi tertentu
   */
  async function unlink(sourceId, targetId) {
    const existing = await storage().getByIndex("document_dependencies", "by_source", sourceId);
    const matches = existing.filter((dep) => dep.target_id === targetId);
    for (const dep of matches) {
      await storage().delete("document_dependencies", dep.id);
    }
    return matches.length;
  }

  /**
   * Mengambil anak langsung dari sebuah source_id
   */
  async function getChildren(sourceId) {
    return storage().getByIndex("document_dependencies", "by_source", sourceId);
  }

  /**
   * Mengambil induk langsung dari sebuah target_id
   */
  async function getParents(targetId) {
    return storage().getByIndex("document_dependencies", "by_target", targetId);
  }

  /**
   * Menelusuri seluruh dokumen turunan (BFS) agar aman dari siklus melingkar
   */
  async function getAllDescendants(rootSourceId) {
    const visited = new Set([String(rootSourceId)]);
    const queue = [{ id: String(rootSourceId), depth: 0 }];
    const result = [];

    while (queue.length > 0) {
      const current = queue.shift();
      const children = await getChildren(current.id);
      for (const edge of children) {
        const tid = String(edge.target_id);
        if (visited.has(tid)) continue;
        visited.add(tid);
        result.push({ ...edge, depth: current.depth + 1 });
        queue.push({ id: tid, depth: current.depth + 1 });
      }
    }
    return result;
  }

  /**
   * 2. PROPAGASI PERUBAHAN SUMBER (STALE MARKING & LOCKED SNAPSHOT)
   */
  async function notifySourceChanged({
    sourceId,
    sourceType,
    sourceLabel = "",
    prevSnapshot = {},
    nextSnapshot = {},
    changeSummary = "Data sumber diperbarui"
  }) {
    const descendants = await getAllDescendants(sourceId);
    if (descendants.length === 0) {
      return { markedStale: [], lockedCandidates: [], skippedJournals: [] };
    }

    const diff = buildDiffEntries(prevSnapshot, nextSnapshot);
    const now = new Date().toISOString();

    const markedStale = [];
    const lockedCandidates = [];
    const skippedJournals = [];

    for (const edge of descendants) {
      // Lindungi jurnal yang sudah dikonfirmasi terlaksana
      if (edge.target_type === "jurnal") {
        const journalRec = await storage().get("journal_entries", edge.target_id);
        if (journalRec && journalRec.confirmation_status && journalRec.confirmation_status !== "belum_dikonfirmasi") {
          skippedJournals.push({ id: journalRec.id, reason: "Sudah dikonfirmasi terlaksana" });
          continue;
        }
      }

      const doc = await storage().get("documents", edge.target_id);
      if (!doc) continue;

      const status = String(doc.status || "draft").toLowerCase();

      if (DRAFT_STATUSES.has(status)) {
        const updatedDoc = {
          ...doc,
          is_stale: true,
          stale_since: now,
          stale_source_id: sourceId,
          stale_source_type: sourceType || edge.source_type,
          stale_reason: changeSummary,
          stale_source_label: sourceLabel || TYPE_LABELS[sourceType] || sourceType || "Data Induk",
          stale_diff: diff,
          updated_at: now
        };
        await storage().put("documents", updatedDoc);
        markedStale.push(updatedDoc);
      } else if (LOCKED_STATUSES.has(status)) {
        lockedCandidates.push({
          doc,
          sourceId,
          sourceType: sourceType || edge.source_type,
          sourceLabel: sourceLabel || TYPE_LABELS[sourceType] || sourceType || "Data Induk",
          changeSummary,
          diff
        });
      }
    }

    // Jika ada dokumen terkunci (disetujui / diterbitkan), tawarkan revisi versi baru (v+1)
    if (lockedCandidates.length > 0) {
      await promptRevisionForLockedDocs(lockedCandidates);
    }

    if (markedStale.length > 0) {
      toast(
        `${markedStale.length} dokumen draft ditandai perlu sinkronisasi karena perubahan ${sourceLabel || TYPE_LABELS[sourceType] || "sumber"}.`,
        "warning"
      );
    }

    return { markedStale, lockedCandidates, skippedJournals };
  }

  /**
   * 3. MEMBUAT VERSI REVISI BARU (v+1) TANPA MENIMPA SNAPSHOT LAMA
   */
  async function createRevisionVersion(doc, { sourceLabel = "Data Induk", changeSummary = "Perubahan sumber", diff = [] } = {}) {
    if (!doc || !doc.id) return null;

    // Kunci snapshot versi lama terlebih dahulu
    if (docCenter() && typeof docCenter().saveSnapshot === "function") {
      await docCenter().saveSnapshot(
        doc,
        `Snapshot terkunci v${Number(doc.version) || 1} sebelum revisi (${changeSummary})`
      );
    } else {
      await storage().put("document_snapshots", {
        id: storage().generateId("snap"),
        document_id: doc.id,
        version: Number(doc.version) || 1,
        status: doc.status,
        locked: true,
        note: `Snapshot terkunci v${Number(doc.version) || 1} (${changeSummary})`,
        payload: JSON.parse(JSON.stringify(doc)),
        created_at: new Date().toISOString()
      });
    }

    const nextVersion = (Number(doc.version) || 1) + 1;
    const now = new Date().toISOString();
    const newDocId = storage().generateId("doc");

    const revisionDoc = {
      ...JSON.parse(JSON.stringify(doc)),
      id: newVersion ? newDocId : doc.id,
      parent_document_id: doc.id,
      version: nextVersion,
      status: "draft",
      is_stale: true,
      stale_since: now,
      stale_source_label: sourceLabel,
      stale_reason: changeSummary,
      stale_diff: diff,
      title: String(doc.title || "Dokumen").replace(/\s*\(Revisi v\d+\)$/i, "") + ` (Revisi v${nextVersion})`,
      created_at: now,
      updated_at: now
    };

    await storage().put("documents", revisionDoc);

    // Salin relasi induk -> revisi baru
    const parents = await getParents(doc.id);
    for (const p of parents) {
      await link({
        sourceId: p.source_id,
        sourceType: p.source_type,
        targetId: revisionDoc.id,
        targetType: revisionDoc.doc_type || p.target_type,
        relationType: "revision_of_linked"
      });
    }

    return revisionDoc;
  }

  /**
   * Dialog konfirmasi ketika dokumen yang sudah disetujui/diterbitkan terdampak perubahan induk
   */
  async function promptRevisionForLockedDocs(lockedCandidates) {
    const names = lockedCandidates
      .slice(0, 3)
      .map((c) => `"${c.doc.title || "Dokumen"}" (v${Number(c.doc.version) || 1})`)
      .join(", ");
    const extra = lockedCandidates.length > 3 ? ` dan ${lockedCandidates.length - 3} dokumen lainnya` : "";

    const ok = await askConfirm({
      title: "Dokumen Terkunci Terdampak Perubahan",
      message: `${names}${extra} sudah berstatus Disetujui/Diterbitkan sehingga tidak boleh ditimpa langsung. Apakah Anda ingin mengunci snapshot lama dan membuat versi revisi baru (v+1) berstatus Draft?`,
      confirmLabel: "Buat Revisi Baru (v+1)",
      cancelLabel: "Biarkan Tetap Terkunci",
      variant: "primary"
    });

    if (!ok) return [];

    const created = [];
    for (const item of lockedCandidates) {
      const rev = await createRevisionVersion(item.doc, {
        sourceLabel: item.sourceLabel,
        changeSummary: item.changeSummary,
        diff: item.diff
      });
      if (rev) created.push(rev);
    }

    if (created.length > 0) {
      toast(`${created.length} versi revisi baru (Draft) berhasil dibuat. Snapshot lama tetap aman.`, "success");
    }
    return created;
  }

  /**
   * 4. SINKRONISASI 1-KLIK UNTUK DOKUMEN STALE
   */
  async function syncStaleDocument(docId, patchCallback = null) {
    const doc = await storage().get("documents", docId);
    if (!doc) return null;

    let mergedData = doc.data ? JSON.parse(JSON.stringify(doc.data)) : {};
    if (typeof patchCallback === "function") {
      mergedData = (await patchCallback(doc, mergedData)) || mergedData;
    }

    const updated = {
      ...doc,
      data: mergedData,
      is_stale: false,
      stale_since: null,
      stale_reason: "",
      stale_diff: [],
      last_synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    await storage().put("documents", updated);
    toast(`"${doc.title || "Dokumen"}" berhasil disinkronkan.`, "success");
    return updated;
  }

  /**
   * Mengambil seluruh dokumen yang saat ini ditandai is_stale = true
   */
  async function getStaleDocuments() {
    const all = await storage().getAll("documents");
    return all.filter((d) => Boolean(d.is_stale));
  }

  /**
   * 5. KOMPONEN BANNER DIFF & TOMBOL SINKRONISASI 1-KLIK
   */
  function renderStaleBanner(doc) {
    if (!doc || !doc.is_stale) return "";
    const diffRows = Array.isArray(doc.stale_diff) && doc.stale_diff.length > 0
      ? doc.stale_diff
          .map(
            (d) => `
          <div class="text-[11px] bg-white/80 rounded-lg border border-amber-200 px-2.5 py-1.5 flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
            <span class="font-bold text-slate-800">${escapeHtml(d.field)}:</span>
            <span class="text-rose-600 line-through">${escapeHtml(d.before)}</span>
            <span class="text-slate-400">→</span>
            <span class="text-emerald-700 font-semibold">${escapeHtml(d.after)}</span>
          </div>`
          )
          .join("")
      : `<div class="text-[11px] text-amber-800">${escapeHtml(doc.stale_reason || "Data sumber telah diperbarui.")}</div>`;

    return `
      <div class="rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2.5" data-stale-banner="${escapeHtml(doc.id)}">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <div class="text-xs font-extrabold text-amber-900">Perlu Sinkronisasi — Sumber "${escapeHtml(doc.stale_source_label || "Induk")}" Berubah</div>
            <div class="text-[11px] text-amber-700">Tinjau perubahan di bawah lalu tekan sinkronisasi 1-klik untuk memperbarui dokumen ini.</div>
          </div>
          <button type="button" data-dep-sync="${escapeHtml(doc.id)}" class="shrink-0 px-3.5 py-2 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 transition">
            Sinkronkan Sekarang
          </button>
        </div>
        <div class="space-y-1">${diffRows}</div>
      </div>
    `;
  }

  window.MejaGuruDependency = {
    DEPENDENCY_CHAIN,
    TYPE_LABELS,
    link,
    unlink,
    getChildren,
    getParents,
    getAllDescendants,
    buildDiffEntries,
    notifySourceChanged,
    createRevisionVersion,
    syncStaleDocument,
    getStaleDocuments,
    renderStaleBanner
  };
})();
