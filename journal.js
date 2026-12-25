/**
 * MejaGuru — Jurnal Mengajar Berbasis Konfirmasi Nyata (Fase 3)
 * File: journal.js
 *
 * Fitur utama:
 * 1. Kartu "Rencana Hari Ini" otomatis dari Jadwal + Promes/CP-TP + Modul Ajar
 *    dengan status awal `belum_dikonfirmasi`.
 * 2. Konfirmasi realisasi nyata wajib dipilih guru:
 *    - terlaksana_sesuai ("Terlaksana Sesuai Rencana")
 *    - terlaksana_sebagian ("Terlaksana Sebagian / Diubah")
 *    - ditunda ("Ditunda / Jam Kosong / Libur")
 * 3. Jurnal yang sudah dikonfirmasi terlaksana terlindungi dari perubahan otomatis Modul Ajar.
 * 4. Unggah lampiran foto kegiatan terkompresi (max lebar 1280px, JPEG 0.75) ke IndexedDB `attachments`.
 */
(() => {
  "use strict";

  const CONFIRM_STATUS = {
    belum_dikonfirmasi: {
      label: "Belum Dikonfirmasi",
      badgeClass: "bg-slate-100 text-slate-700 border-slate-300"
    },
    terlaksana_sesuai: {
      label: "Terlaksana Sesuai Rencana",
      badgeClass: "bg-emerald-50 text-emerald-700 border-emerald-200"
    },
    terlaksana_sebagian: {
      label: "Terlaksana Sebagian / Diubah",
      badgeClass: "bg-amber-50 text-amber-700 border-amber-200"
    },
    ditunda: {
      label: "Ditunda / Jam Kosong / Libur",
      badgeClass: "bg-rose-50 text-rose-700 border-rose-200"
    }
  };

  let state = {
    selectedDate: new Date().toISOString().slice(0, 10),
    activeJournalId: null,
    filterStatus: "all"
  };

  let containerEl = null;

  function storage() {
    if (!window.MejaGuruStorage) {
      throw new Error("MejaGuruStorage (js/core/storage.js) belum dimuat.");
    }
    return window.MejaGuruStorage;
  }

  function shell() {
    return window.MejaGuruShell || null;
  }

  function toast(msg, type = "info") {
    if (shell() && typeof shell().showToast === "function") {
      shell().showToast(msg, type);
    } else {
      console.log(`[MejaGuruJournal:${type}] ${msg}`);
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

  function getDayNameId(isoDate) {
    const days = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
    const d = new Date(`${isoDate}T00:00:00`);
    return Number.isNaN(d.getTime()) ? "Senin" : days[d.getDay()];
  }

  /**
   * Kompresi gambar di sisi klien (Canvas API)
   * Max lebar: 1280px, format: image/jpeg, kualitas: 0.75
   */
  async function compressImageFile(file, maxWidth = 1280, quality = 0.75) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith("image/")) {
        reject(new Error("File harus berupa gambar (JPG/PNG/WebP)."));
        return;
      }

      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Gagal membaca file gambar."));
      reader.onload = (ev) => {
        const img = new Image();
        img.onerror = () => reject(new Error("Gambar tidak dapat dimuat."));
        img.onload = () => {
          let width = img.naturalWidth || img.width;
          let height = img.naturalHeight || img.height;

          if (width > maxWidth) {
            height = Math.round((height * maxWidth) / width);
            width = maxWidth;
          }

          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, width, height);

          const dataUrl = canvas.toDataURL("image/jpeg", quality);
          const approxBytes = Math.round((dataUrl.length * 3) / 4);
          resolve({
            dataUrl,
            width,
            height,
            mimeType: "image/jpeg",
            sizeBytes: approxBytes
          });
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function ensureContainer() {
    if (containerEl) return containerEl;
    containerEl = document.getElementById("viewJournal");
    if (!containerEl) {
      containerEl = document.createElement("div");
      containerEl.id = "viewJournal";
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
      "viewWizard",
      "viewEditor",
      "viewMasterData",
      "viewDocumentCenter"
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.classList.add("hidden");
        el.classList.remove("flex");
      }
    });
  }

  async function open(dateStr) {
    if (dateStr) state.selectedDate = dateStr;
    hideOtherViews();
    const el = ensureContainer();
    el.classList.remove("hidden");
    el.classList.add("flex");
    await render();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  /**
   * Membangun draf kartu "Rencana Hari Ini" dari Jadwal + Promes/CP-TP + Modul Ajar
   */
  async function loadTodayPlanCards(dateIso) {
    const dayName = getDayNameId(dateIso);
    const schedules = await storage().getAll("schedules");
    const docs = await storage().getAll("documents");
    const classes = await storage().getAll("classes");
    const subjects = await storage().getAll("subjects");
    const cpTpList = await storage().getAll("curriculum_cp_tp");
    const existingJournals = await storage().getByIndex("journal_entries", "by_date", dateIso);

    const todaySchedules = schedules.filter(
      (s) => String(s.day_of_week || "").toLowerCase() === dayName.toLowerCase()
    );

    const cards = [];

    for (const sch of todaySchedules) {
      const existing = existingJournals.find(
        (j) => j.schedule_id === sch.id || (j.class_id === sch.class_id && j.subject_id === sch.subject_id)
      );
      if (existing) {
        cards.push(existing);
        continue;
      }

      const cls = classes.find((c) => c.id === sch.class_id);
      const subj = subjects.find((s) => s.id === sch.subject_id);
      const relatedDoc = docs.find(
        (d) =>
          (d.doc_type || "modul_ajar") === "modul_ajar" &&
          (d.subject_id === sch.subject_id || (subj && String(d.subject_name || "").toLowerCase() === subj.name.toLowerCase()))
      );
      const relatedTp = cpTpList.find((t) => t.subject_id === sch.subject_id);

      cards.push({
        id: null, // belum disimpan sampai guru konfirmasi
        is_virtual_plan: true,
        schedule_id: sch.id,
        date: dateIso,
        class_id: sch.class_id || "",
        class_name: cls?.name || sch.class_name || "Kelas",
        subject_id: sch.subject_id || "",
        subject_name: subj?.name || sch.subject_name || "Mata Pelajaran",
        jp: Number(sch.jp) || 2,
        module_id: relatedDoc?.id || "",
        module_title: relatedDoc?.title || "Modul Ajar belum tertaut",
        tp_id: relatedTp?.id || "",
        tp_code: relatedTp?.code || "",
        planned_material: relatedDoc?.title || relatedTp?.description || "Materi sesuai jadwal",
        confirmation_status: "belum_dikonfirmasi",
        realization_notes: "",
        reflection: "",
        follow_up: ""
      });
    }

    // Tambahkan jurnal manual/non-jadwal yang sudah tersimpan di tanggal ini
    for (const j of existingJournals) {
      if (!cards.some((c) => c.id === j.id)) {
        cards.push(j);
      }
    }

    return cards;
  }

  /**
   * Menyimpan konfirmasi realisasi nyata ke IndexedDB `journal_entries`
   */
  async function saveConfirmation(payload) {
    const now = new Date().toISOString();
    const id = payload.id || storage().generateId("jrn");
    const existing = payload.id ? await storage().get("journal_entries", payload.id) : null;

    const record = {
      ...(existing || {}),
      id,
      date: payload.date || state.selectedDate,
      schedule_id: payload.schedule_id || existing?.schedule_id || "",
      class_id: payload.class_id || existing?.class_id || "",
      class_name: payload.class_name || existing?.class_name || "Kelas",
      subject_id: payload.subject_id || existing?.subject_id || "",
      subject_name: payload.subject_name || existing?.subject_name || "Mata Pelajaran",
      jp: Number(payload.jp || existing?.jp) || 2,
      module_id: payload.module_id || existing?.module_id || "",
      module_title: payload.module_title || existing?.module_title || "",
      tp_id: payload.tp_id || existing?.tp_id || "",
      planned_material: payload.planned_material || existing?.planned_material || "",
      confirmation_status: payload.confirmation_status,
      realization_notes: String(payload.realization_notes || "").trim(),
      reflection: String(payload.reflection || "").trim(),
      follow_up: String(payload.follow_up || "").trim(),
      confirmed_at: now,
      updated_at: now,
      created_at: existing?.created_at || now
    };

    await storage().put("journal_entries", record);

    // Catat dependensi ke Modul Ajar jika ada (tapi jurnal yang sudah dikonfirmasi tidak akan ditimpa otomatis)
    if (record.module_id && window.MejaGuruDependency) {
      await window.MejaGuruDependency.link({
        sourceId: record.module_id,
        sourceType: "modul_ajar",
        targetId: record.id,
        targetType: "jurnal",
        relationType: "realizes"
      });
    }

    toast(`Jurnal dikonfirmasi: ${CONFIRM_STATUS[record.confirmation_status]?.label || record.confirmation_status}.`, "success");
    return record;
  }

  /**
   * Menyimpan lampiran foto kegiatan terkompresi ke store `attachments`
   */
  async function attachPhoto(journalId, file) {
    if (!journalId) {
      toast("Simpan konfirmasi jurnal terlebih dahulu sebelum mengunggah foto.", "warning");
      return null;
    }
    try {
      const compressed = await compressImageFile(file, 1280, 0.75);
      const attachment = {
        id: storage().generateId("att"),
        owner_type: "journal_entry",
        owner_id: journalId,
        file_name: file.name || `foto_${Date.now()}.jpg`,
        mime_type: compressed.mimeType,
        width: compressed.width,
        height: compressed.height,
        size_bytes: compressed.sizeBytes,
        data_url: compressed.dataUrl,
        created_at: new Date().toISOString()
      };
      await storage().put("attachments", attachment);
      toast(`Foto terkompresi (${Math.round(compressed.sizeBytes / 1024)} KB) berhasil dilampirkan.`, "success");
      return attachment;
    } catch (err) {
      toast(`Gagal memproses foto: ${err.message}`, "error");
      return null;
    }
  }

  async function render() {
    const el = ensureContainer();
    const allJournals = await storage().getAll("journal_entries");
    const todayCards = await loadTodayPlanCards(state.selectedDate);
    const allAttachments = await storage().getAll("attachments");
    const classes = await storage().getAll("classes");
    const subjects = await storage().getAll("subjects");

    const dayLabel = getDayNameId(state.selectedDate);

    const planCardsHtml = todayCards
      .map((card, idx) => {
        const st = CONFIRM_STATUS[card.confirmation_status] || CONFIRM_STATUS.belum_dikonfirmasi;
        const photos = card.id
          ? allAttachments.filter((a) => a.owner_type === "journal_entry" && a.owner_id === card.id)
          : [];
        const cardKey = card.id || `plan_${idx}`;

        return `
          <article class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm space-y-3" data-jrn-card="${escapeHtml(cardKey)}">
            <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
              <div>
                <div class="flex items-center gap-1.5 flex-wrap mb-1">
                  <span class="text-[10px] font-bold px-2 py-0.5 rounded-full border ${st.badgeClass}">${escapeHtml(st.label)}</span>
                  <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">${escapeHtml(card.class_name)} &bull; ${Number(card.jp) || 2} JP</span>
                </div>
                <h3 class="text-sm font-bold text-slate-900">${escapeHtml(card.subject_name)}</h3>
                <p class="text-xs text-slate-600 mt-0.5">Rencana: ${escapeHtml(card.planned_material || "-")}</p>
              </div>
            </div>

            <div class="space-y-2 pt-2 border-t border-slate-100">
              <div class="text-[11px] font-bold text-slate-700">Konfirmasi Realisasi Mengajar:</div>
              <div class="flex flex-wrap gap-2">
                <button type="button" data-jrn-confirm="terlaksana_sesuai" data-idx="${idx}" class="min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-bold transition ${
                  card.confirmation_status === "terlaksana_sesuai"
                    ? "bg-emerald-600 text-white border-emerald-600"
                    : "bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100"
                }">✓ Terlaksana Sesuai Rencana</button>
                <button type="button" data-jrn-confirm="terlaksana_sebagian" data-idx="${idx}" class="min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-bold transition ${
                  card.confirmation_status === "terlaksana_sebagian"
                    ? "bg-amber-600 text-white border-amber-600"
                    : "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"
                }">~ Terlaksana Sebagian / Diubah</button>
                <button type="button" data-jrn-confirm="ditunda" data-idx="${idx}" class="min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-bold transition ${
                  card.confirmation_status === "ditunda"
                    ? "bg-rose-600 text-white border-rose-600"
                    : "bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100"
                }">✕ Ditunda / Jam Kosong / Libur</button>
              </div>

              <textarea data-jrn-notes="${idx}" rows="2" placeholder="Catatan realisasi, kendala, atau penyesuaian di kelas..." class="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs">${escapeHtml(card.realization_notes || "")}</textarea>

              <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer">
                  <span>📷 Lampirkan Foto (max 1280px)</span>
                  <input type="file" accept="image/*" data-jrn-photo="${escapeHtml(card.id || "")}" class="hidden" ${card.id ? "" : "disabled"} />
                </label>
                ${!card.id ? '<span class="text-[11px] text-slate-400">Konfirmasi status dulu untuk mengunggah foto.</span>' : `<span class="text-[11px] text-slate-500">${photos.length} foto terlampir</span>`}
              </div>

              ${photos.length > 0 ? `<div class="flex flex-wrap gap-2 pt-1">${photos.map((p) => `<img src="${p.data_url}" alt="${escapeHtml(p.file_name)}" class="w-20 h-20 object-cover rounded-lg border border-slate-200" />`).join("")}</div>` : ""}
            </div>
          </article>`;
      })
      .join("");

    const historySorted = [...allJournals]
      .filter((j) => state.filterStatus === "all" || j.confirmation_status === state.filterStatus)
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));

    const historyRows = historySorted
      .map((j) => {
        const st = CONFIRM_STATUS[j.confirmation_status] || CONFIRM_STATUS.belum_dikonfirmasi;
        return `
          <tr class="border-b border-slate-100">
            <td class="px-3 py-2.5 text-xs whitespace-nowrap">${escapeHtml(j.date)}</td>
            <td class="px-3 py-2.5 text-xs font-bold text-slate-900">${escapeHtml(j.class_name)}</td>
            <td class="px-3 py-2.5 text-xs text-slate-700">${escapeHtml(j.subject_name)} (${Number(j.jp) || 2} JP)</td>
            <td class="px-3 py-2.5 text-xs"><span class="px-2 py-0.5 rounded-full border text-[10px] font-bold ${st.badgeClass}">${escapeHtml(st.label)}</span></td>
            <td class="px-3 py-2.5 text-right">
              <button type="button" data-jrn-delete="${escapeHtml(j.id)}" class="px-2 py-1 rounded-lg border border-rose-200 text-[11px] font-semibold text-rose-700 hover:bg-rose-50">Hapus</button>
            </td>
          </tr>`;
      })
      .join("");

    el.innerHTML = `
      <main class="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 flex-1">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 class="text-xl font-extrabold text-slate-900">Jurnal Mengajar (Konfirmasi Nyata)</h1>
            <p class="text-xs text-slate-500">Jurnal yang sudah dikonfirmasi terlaksana terlindungi dari perubahan otomatis Modul Ajar.</p>
          </div>
          <div class="flex items-center gap-2">
            <input type="date" id="jrnDatePicker" value="${escapeHtml(state.selectedDate)}" class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold" />
            <button type="button" onclick="window.MejaGuruShell && window.MejaGuruShell.navigate('beranda')" class="px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50">&larr; Beranda</button>
          </div>
        </div>

        <section class="space-y-3">
          <div class="flex items-center justify-between">
            <h2 class="text-sm sm:text-base font-bold text-slate-900">Rencana Hari Ini (${escapeHtml(dayLabel)}, ${escapeHtml(state.selectedDate)})</h2>
            <span class="text-xs text-slate-500">${todayCards.length} sesi</span>
          </div>
          ${planCardsHtml || '<div class="bg-white rounded-2xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-400">Tidak ada jadwal tersimpan untuk hari ini. Tambahkan jurnal manual di bawah jika diperlukan.</div>'}
        </section>

        <section class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <h2 class="text-sm font-bold text-slate-900">+ Catat Jurnal Manual (Di Luar Jadwal / Pengganti)</h2>
          <form id="jrnManualForm" class="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <select name="class_id" class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs">
              ${classes.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join("") || '<option value="">Kelas</option>'}
            </select>
            <select name="subject_id" class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs">
              ${subjects.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join("") || '<option value="">Mata Pelajaran</option>'}
            </select>
            <input type="text" name="planned_material" required placeholder="Materi / kegiatan" class="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
            <button type="submit" class="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700">+ Tambah &amp; Konfirmasi</button>
          </form>
        </section>

        <section class="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-sm font-bold text-slate-900">Riwayat Jurnal Mengajar</h2>
            <select id="jrnFilterStatus" class="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold">
              <option value="all" ${state.filterStatus === "all" ? "selected" : ""}>Semua Status</option>
              ${Object.entries(CONFIRM_STATUS).map(([k, m]) => `<option value="${k}" ${state.filterStatus === k ? "selected" : ""}>${escapeHtml(m.label)}</option>`).join("")}
            </select>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse">
              <thead class="bg-slate-50 border-y border-slate-200 text-slate-600 text-[11px]">
                <tr><th class="px-3 py-2">Tanggal</th><th class="px-3 py-2">Kelas</th><th class="px-3 py-2">Mapel</th><th class="px-3 py-2">Status</th><th class="px-3 py-2 text-right">Aksi</th></tr>
              </thead>
              <tbody>${historyRows || '<tr><td colspan="5" class="px-3 py-6 text-center text-xs text-slate-400">Belum ada riwayat jurnal.</td></tr>'}</tbody>
            </table>
          </div>
        </section>
      </main>
    `;

    // Bind events
    el.querySelector("#jrnDatePicker")?.addEventListener("change", (e) => {
      state.selectedDate = e.target.value;
      render();
    });

    el.querySelector("#jrnFilterStatus")?.addEventListener("change", (e) => {
      state.filterStatus = e.target.value;
      render();
    });

    el.querySelectorAll("[data-jrn-confirm]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = Number(btn.dataset.idx);
        const status = btn.dataset.jrnConfirm;
        const card = todayCards[idx];
        if (!card) return;
        const notesEl = el.querySelector(`[data-jrn-notes="${idx}"]`);
        await saveConfirmation({
          ...card,
          confirmation_status: status,
          realization_notes: notesEl ? notesEl.value : card.realization_notes
        });
        await render();
      });
    });

    el.querySelectorAll("[data-jrn-photo]").forEach((input) => {
      input.addEventListener("change", async (e) => {
        const jId = input.dataset.jrnPhoto;
        const file = e.target.files?.[0];
        if (!file || !jId) return;
        await attachPhoto(jId, file);
        await render();
      });
    });

    el.querySelector("#jrnManualForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const clsId = String(fd.get("class_id") || "");
      const subId = String(fd.get("subject_id") || "");
      const cls = classes.find((c) => c.id === clsId);
      const sub = subjects.find((s) => s.id === subId);

      await saveConfirmation({
        date: state.selectedDate,
        class_id: clsId,
        class_name: cls?.name || "Kelas",
        subject_id: subId,
        subject_name: sub?.name || "Mata Pelajaran",
        planned_material: String(fd.get("planned_material") || "").trim(),
        confirmation_status: "terlaksana_sesuai",
        realization_notes: ""
      });
      await render();
    });

    el.querySelectorAll("[data-jrn-delete]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.jrnDelete;
        const ok = await askConfirm({
          title: "Hapus Entri Jurnal?",
          message: "Catatan jurnal ini akan dihapus dari IndexedDB.",
          confirmLabel: "Ya, Hapus",
          variant: "danger"
        });
        if (!ok) return;
        await storage().delete("journal_entries", id);
        toast("Entri jurnal dihapus.", "success");
        await render();
      });
    });
  }

  window.MejaGuruJournal = {
    CONFIRM_STATUS,
    open,
    render,
    saveConfirmation,
    attachPhoto,
    compressImageFile
  };
})();
