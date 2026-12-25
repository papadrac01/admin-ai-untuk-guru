/**
 * MejaGuru — Core Migration Script (eduplan_* localStorage -> IndexedDB mejaguru_db_v2)
 * Bersifat NON-DESTRUCTIVE:
 * 1. Membuat backup penuh dari seluruh kunci eduplan_* ke localStorage & unduhan opsional.
 * 2. Memigrasikan data ke mejaguru_db_v2 secara idempotent (aman dijalankan ulang).
 * 3. Memverifikasi jumlah record antara sumber (localStorage) dan target (IndexedDB).
 * 4. TIDAK menghapus kunci eduplan_* lama sebelum pengguna mengonfirmasi melalui clearLegacyKeys().
 */
(() => {
  "use strict";

  const BACKUP_KEY = "mejaguru_migration_backup_v1";
  const MIGRATION_FLAG_KEY = "migration_eduplan_v1_done";
  const MIGRATION_REPORT_KEY = "migration_eduplan_v1_report";

  const LEGACY_KEYS = {
    profiles: "eduplan_profile",
    classes: "eduplan_classes",
    activeProfileId: "eduplan_active_profile_id",
    documents: "eduplan_documents",
    hideWelcome: "eduplan_hide_welcome_banner",
    students: "eduplan_students",
    attendance: "eduplan_attendance",
    curriculumCalendar: "eduplan_curriculum_calendar",
    curriculumTp: "eduplan_curriculum_tp",
    curriculumProta: "eduplan_curriculum_prota",
    curriculumPromes: "eduplan_curriculum_promes",
    journal: "eduplan_journal",
    journals: "eduplan_journals"
  };

  function safeReadRaw(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  function safeParseJSON(raw, fallback) {
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw);
      return parsed !== null && parsed !== undefined ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function collectAllLegacyEntries() {
    const entries = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith("eduplan_")) {
          entries[key] = localStorage.getItem(key);
        }
      }
    } catch (err) {
      console.error("Gagal membaca localStorage:", err);
    }
    return entries;
  }

  /**
   * Membuat backup otomatis dari seluruh kunci eduplan_* sebelum migrasi
   */
  function createBackup(legacyEntries) {
    const backupPayload = {
      created_at: new Date().toISOString(),
      source: "localStorage (eduplan_*)",
      key_count: Object.keys(legacyEntries).length,
      entries: legacyEntries
    };
    try {
      localStorage.setItem(BACKUP_KEY, JSON.stringify(backupPayload));
    } catch (err) {
      console.warn("Gagal menyimpan backup ke localStorage (mungkin kuota penuh):", err);
    }
    return backupPayload;
  }

  function getSavedBackup() {
    const raw = safeReadRaw(BACKUP_KEY);
    return safeParseJSON(raw, null);
  }

  function downloadBackupJSON() {
    const backup = getSavedBackup() || createBackup(collectAllLegacyEntries());
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `MejaGuru_Backup_Legacy_${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function normalizeDocStatus(legacyStatus) {
    const s = String(legacyStatus || "").toLowerCase().trim();
    if (s === "diterbitkan" || s === "published") return "diterbitkan";
    if (s === "disetujui" || s === "approved") return "disetujui";
    if (s === "dalam_peninjauan" || s === "generated" || s === "edited" || s === "review") return "draft";
    if (s === "belum_dibuat" || s === "empty") return "belum_dibuat";
    return "draft";
  }

  /**
   * Menjalankan migrasi satu kali dari eduplan_* -> mejaguru_db_v2
   */
  async function run({ force = false } = {}) {
    const storage = window.MejaGuruStorage;
    if (!storage) {
      throw new Error("MejaGuruStorage (js/core/storage.js) belum dimuat.");
    }

    await storage.openDB();

    if (!force) {
      const alreadyDone = await storage.getSetting(MIGRATION_FLAG_KEY, false);
      if (alreadyDone) {
        const existingReport = await storage.getSetting(MIGRATION_REPORT_KEY, null);
        return { skipped: true, report: existingReport };
      }
    }

    const legacyEntries = collectAllLegacyEntries();
    const legacyKeysFound = Object.keys(legacyEntries);
    if (legacyKeysFound.length === 0) {
      const emptyReport = {
        migrated_at: new Date().toISOString(),
        legacy_keys_found: 0,
        verified: true,
        counts: { source: {}, target: {} },
        notes: ["Tidak ada data eduplan_* lama yang perlu dimigrasikan."]
      };
      await storage.setSetting(MIGRATION_FLAG_KEY, true);
      await storage.setSetting(MIGRATION_REPORT_KEY, emptyReport);
      return { skipped: false, report: emptyReport };
    }

    // 1. Backup otomatis terlebih dahulu (non-destructive)
    createBackup(legacyEntries);

    const sourceCounts = {};
    const targetCounts = {};
    const notes = [];
    const now = new Date().toISOString();

    // 2. Migrasi Profiles, Schools, Academic Years, Semesters, Classes
    const rawProfiles = safeParseJSON(legacyEntries[LEGACY_KEYS.profiles], []);
    const profilesArr = Array.isArray(rawProfiles)
      ? rawProfiles.filter((p) => p && typeof p === "object")
      : rawProfiles && typeof rawProfiles === "object"
      ? [rawProfiles]
      : [];
    sourceCounts.teacher_profiles = profilesArr.length;

    const schoolMap = new Map();
    const ayMap = new Map();
    const teacherRecords = [];
    const classMap = new Map();

    for (const p of profilesArr) {
      const schoolName = String(p.satuan_pendidikan || "Satuan Pendidikan").trim();
      let schoolId = schoolMap.get(schoolName.toLowerCase());
      if (!schoolId) {
        schoolId = storage.generateId("sch");
        schoolMap.set(schoolName.toLowerCase(), schoolId);
        await storage.put("schools", {
          id: schoolId,
          name: schoolName,
          city: String(p.kota || "Jakarta").trim(),
          principal_name: String(p.nama_kepsek || "Kepala Sekolah").trim(),
          principal_nip: String(p.nip_kepsek || "-").trim()
        });
      }

      const yearLabel = String(p.tahun_ajaran || "2026/2027").trim();
      let ayId = ayMap.get(yearLabel);
      if (!ayId) {
        ayId = storage.generateId("ay");
        ayMap.set(yearLabel, ayId);
        await storage.put("academic_years", {
          id: ayId,
          label: yearLabel,
          is_active: ayMap.size === 1
        });
        await storage.put("semesters", {
          id: storage.generateId("sem"),
          academic_year_id: ayId,
          name: "Ganjil",
          is_active: true
        });
        await storage.put("semesters", {
          id: storage.generateId("sem"),
          academic_year_id: ayId,
          name: "Genap",
          is_active: false
        });
      }

      const profId = String(p.id || storage.generateId("prof"));
      teacherRecords.push({
        id: profId,
        school_id: schoolId,
        name: String(p.nama_penyusun || "Guru").trim(),
        nip: String(p.nip_penyusun || "-").trim(),
        role: String(p.role || "guru_kelas"),
        city: String(p.kota || "Jakarta").trim(),
        principal_name: String(p.nama_kepsek || "Kepala Sekolah").trim(),
        principal_nip: String(p.nip_kepsek || "-").trim(),
        academic_year: yearLabel,
        class_name: String(p.nama_kelas || "").trim(),
        fase: String(p.fase || "").trim(),
        is_active: profId === legacyEntries[LEGACY_KEYS.activeProfileId]
      });

      if (p.nama_kelas && String(p.nama_kelas).trim() !== "") {
        classMap.set(profId, {
          id: profId,
          academic_year_id: ayId,
          school_id: schoolId,
          name: String(p.nama_kelas).trim(),
          fase: String(p.fase || "").trim(),
          homeroom_teacher_id: profId
        });
      }
    }

    targetCounts.teacher_profiles = await storage.bulkPut("teacher_profiles", teacherRecords);
    targetCounts.schools = schoolMap.size;
    targetCounts.academic_years = ayMap.size;

    // 3. Migrasi Classes (gabungkan dengan eduplan_classes tanpa menimpa)
    const rawClasses = safeParseJSON(legacyEntries[LEGACY_KEYS.classes], []);
    const classesArr = Array.isArray(rawClasses) ? rawClasses : [];
    for (const c of classesArr) {
      if (!c || typeof c !== "object") continue;
      const cid = String(c.id || storage.generateId("cls"));
      if (!classMap.has(cid)) {
        const firstAyId = [...ayMap.values()][0] || "";
        classMap.set(cid, {
          id: cid,
          academic_year_id: firstAyId,
          school_id: [...schoolMap.values()][0] || "",
          name: String(c.name || c.nama_kelas || "Kelas").trim(),
          fase: String(c.fase || "").trim(),
          homeroom_teacher_id: cid
        });
      }
    }
    const mergedClasses = [...classMap.values()];
    sourceCounts.classes = Math.max(classesArr.length, mergedClasses.length);
    targetCounts.classes = await storage.bulkPut("classes", mergedClasses);

    // 4. Migrasi Documents (Modul Ajar)
    const rawDocs = safeParseJSON(legacyEntries[LEGACY_KEYS.documents], []);
    const docsArr = Array.isArray(rawDocs) ? rawDocs : [];
    sourceCounts.documents = docsArr.length;
    const docRecords = docsArr.map((doc) => ({
      ...doc,
      id: String(doc.id || storage.generateId("doc")),
      doc_type: doc.doc_type || "modul_ajar",
      title: String(doc.data?.identitas?.topik_materi || doc.title || "Modul Ajar"),
      subject_name: String(doc.data?.identitas?.mata_pelajaran || doc.mapel || ""),
      class_name: String(doc.data?.identitas?.fase_kelas || doc.kelas || ""),
      status: normalizeDocStatus(doc.status),
      legacy_status: doc.status || "Draft",
      version: Number(doc.version) || 1,
      updated_at: doc.updated_at || now,
      created_at: doc.created_at || now
    }));
    targetCounts.documents = await storage.bulkPut("documents", docRecords);

    // 5. Migrasi Students (murni lokal)
    const rawStudents = safeParseJSON(legacyEntries[LEGACY_KEYS.students], []);
    const studentRecords = [];
    if (Array.isArray(rawStudents)) {
      for (const s of rawStudents) {
        if (!s || typeof s !== "object") continue;
        studentRecords.push({
          id: String(s.id || storage.generateId("stu")),
          class_id: String(s.classId || s.class_id || ""),
          absen_no: Number(s.absenNo || s.absen_no) || 0,
          name: String(s.name || "").trim(),
          gender: String(s.gender || "").trim(),
          is_active: s.active !== false && s.is_active !== false
        });
      }
    } else if (rawStudents && typeof rawStudents === "object") {
      for (const [classId, list] of Object.entries(rawStudents)) {
        if (!Array.isArray(list)) continue;
        for (const s of list) {
          if (!s || typeof s !== "object") continue;
          studentRecords.push({
            id: String(s.id || storage.generateId("stu")),
            class_id: String(s.classId || classId),
            absen_no: Number(s.absenNo || s.absen_no) || 0,
            name: String(s.name || "").trim(),
            gender: String(s.gender || "").trim(),
            is_active: s.active !== false && s.is_active !== false
          });
        }
      }
    }
    sourceCounts.students = studentRecords.length;
    targetCounts.students = await storage.bulkPut("students", studentRecords);

    // 6. Migrasi Journal Entries
    const rawJournal =
      safeParseJSON(legacyEntries[LEGACY_KEYS.journals], null) ??
      safeParseJSON(legacyEntries[LEGACY_KEYS.journal], []);
    const journalArr = Array.isArray(rawJournal) ? rawJournal : [];
    sourceCounts.journal_entries = journalArr.length;
    const journalRecords = journalArr.map((j) => ({
      ...j,
      id: String(j.id || storage.generateId("jrn")),
      date: String(j.date || j.tanggal || now.slice(0, 10)),
      class_id: String(j.class_id || j.classId || ""),
      subject_id: String(j.subject_id || j.subjectId || ""),
      tp_id: String(j.tp_id || j.tpId || "")
    }));
    targetCounts.journal_entries = await storage.bulkPut("journal_entries", journalRecords);

    // 7. Migrasi Settings & Preferensi
    const activeProfileId = legacyEntries[LEGACY_KEYS.activeProfileId] || teacherRecords[0]?.id || "";
    const hideWelcome = legacyEntries[LEGACY_KEYS.hideWelcome] === "1";
    await storage.setSetting("active_profile_id", activeProfileId);
    await storage.setSetting("active_class_id", mergedClasses[0]?.id || "");
    await storage.setSetting("active_academic_year_id", [...ayMap.values()][0] || "");
    await storage.setSetting("hide_welcome_banner", hideWelcome);

    // 8. Verifikasi Jumlah Record
    const mismatches = [];
    for (const key of ["teacher_profiles", "documents", "students", "journal_entries"]) {
      const sCount = sourceCounts[key] || 0;
      const tCount = targetCounts[key] || 0;
      if (sCount !== tCount) {
        mismatches.push(`${key}: sumber=${sCount}, target=${tCount}`);
      }
    }

    const verified = mismatches.length === 0;
    const report = {
      migrated_at: now,
      legacy_keys_found: legacyKeysFound.length,
      backup_saved: Boolean(getSavedBackup()),
      verified,
      mismatches,
      counts: { source: sourceCounts, target: targetCounts },
      notes: verified
        ? ["Migrasi selesai dan seluruh jumlah record terverifikasi cocok. Kunci eduplan_* lama tetap dipertahankan sampai Anda mengonfirmasi penghapusan."]
        : ["Peringatan: ditemukan perbedaan jumlah record.", ...mismatches]
    };

    await storage.setSetting(MIGRATION_FLAG_KEY, true);
    await storage.setSetting(MIGRATION_REPORT_KEY, report);

    return { skipped: false, report };
  }

  /**
   * Menghapus kunci eduplan_* lama dari localStorage HANYA setelah pengguna mengonfirmasi data utuh
   */
  function clearLegacyKeys() {
    const removed = [];
    try {
      const toDelete = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith("eduplan_")) {
          toDelete.push(key);
        }
      }
      for (const key of toDelete) {
        localStorage.removeItem(key);
        removed.push(key);
      }
    } catch (err) {
      console.error("Gagal menghapus kunci legacy:", err);
    }
    return removed;
  }

  window.MejaGuruMigration = {
    BACKUP_KEY,
    LEGACY_KEYS,
    collectAllLegacyEntries,
    getSavedBackup,
    downloadBackupJSON,
    run,
    clearLegacyKeys
  };
})();
