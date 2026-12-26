/**
 * MejaGuru — Fondasi Penyimpanan Tunggal (IndexedDB)
 * File: js/core/storage.js
 * Global: window.AppStore
 * Database: mejaguru_db_v2 (version 2)
 *
 * Arsitektur v2:
 * - academic_years & semesters bersifat GLOBAL dengan ID deterministik (anti-duplikat).
 * - 2 mode profil: "guru_kelas" & "guru_mapel" di atas 1 sumber data relasional tunggal.
 * - Relasi kelas <-> mata pelajaran WAJIB melalui object store teaching_assignments.
 * - Store students HANYA memiliki kunci induk class_id (tidak pernah subject_id / profile_id).
 * - Tidak menyimpan teks placeholder palsu; kolom kosong disimpan sebagai "".
 */
(function (global) {
  "use strict";

  const DB_NAME = "mejaguru_db_v2";
  const DB_VERSION = 2;
  const LEGACY_BACKUP_KEY = "eduplan_legacy_backup_v1";
  const MIGRATION_FLAG_KEY = "mejaguru_v2_migrated";
  const DEDUP_FLAG_KEY = "mejaguru_master_dedup_v2";
  const DEDUP_BACKUP_KEY = "mejaguru_dedup_backup_v2";
  const ACTIVE_CONTEXT_SETTING_KEY = "active_context";
  const MAX_WORKING_SNAPSHOTS = 10;

  const STORES = Object.freeze({
    settings: "settings",
    teacher_profiles: "teacher_profiles",
    schools: "schools",
    academic_years: "academic_years",
    semesters: "semesters",
    classes: "classes",
    subjects: "subjects",
    teaching_assignments: "teaching_assignments",
    students: "students",
    academic_calendar_events: "academic_calendar_events",
    schedules: "schedules",
    curriculum_cp_tp: "curriculum_cp_tp",
    documents: "documents",
    document_snapshots: "document_snapshots",
    document_dependencies: "document_dependencies",
    journal_entries: "journal_entries",
    attendance_records: "attendance_records",
    assessment_scores: "assessment_scores",
    attachments: "attachments"
  });

  const FAKE_PLACEHOLDERS = new Set([
    "satuan pendidikan",
    "guru penyusun",
    "kepala sekolah",
    "nama sekolah",
    "nama guru",
    "nama kepala sekolah",
    "belum diisi"
  ]);

  const LOCKED_DOC_STATUSES = new Set(["disetujui", "diterbitkan"]);
  const STALE_ELIGIBLE_STATUSES = new Set(["draft", "dalam_peninjauan"]);

  let dbInstance = null;
  let initPromise = null;
  let memoryDedupBackup = null;

  /* ------------------------------------------------------------------ */
  /* HELPER DETERMINISTIK & UTILITAS DASAR                               */
  /* ------------------------------------------------------------------ */

  function nowISO() {
    return new Date().toISOString();
  }

  function generateId(prefix = "id") {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return `${prefix}_${global.crypto.randomUUID().slice(0, 12)}`;
    }
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  function deepClone(obj) {
    if (obj === null || obj === undefined) return obj;
    try {
      if (typeof global.structuredClone === "function") {
        return global.structuredClone(obj);
      }
    } catch {}
    return JSON.parse(JSON.stringify(obj));
  }

  function cleanText(value) {
    const str = String(value ?? "").trim();
    if (!str) return "";
    if (FAKE_PLACEHOLDERS.has(str.toLowerCase())) return "";
    return str;
  }

  function normalizeYearLabel(label) {
    const raw = String(label ?? "").trim();
    if (!raw) return "2026/2027";
    const match = raw.match(/(\d{4})\s*[-/–—]\s*(\d{4})/);
    if (match) return `${match[1]}/${match[2]}`;
    const single = raw.match(/(\d{4})/);
    if (single) {
      const y1 = Number(single[1]);
      return `${y1}/${y1 + 1}`;
    }
    return raw.replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ");
  }

  function buildYearId(label) {
    const normalized = normalizeYearLabel(label);
    const key = normalized.replace(/[^0-9]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
    return `ay_${key || "2026_2027"}`;
  }

  function normalizeTermNumber(term) {
    if (term === 2 || term === "2") return 2;
    const s = String(term ?? "").trim().toLowerCase();
    if (s.includes("genap") || s.includes("2") || s.includes("ii")) return 2;
    return 1;
  }

  function buildSemesterId(yearLabel, term) {
    const normalized = normalizeYearLabel(yearLabel);
    const key = normalized.replace(/[^0-9]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
    const termNum = normalizeTermNumber(term);
    return `sem_${key || "2026_2027"}_${termNum}`;
  }

  function buildAssignmentId(semesterId, classId, subjectId) {
    return `ta_${String(semesterId || "global")}_${String(classId || "")}_${String(subjectId || "")}`;
  }

  function normalizeClassName(name) {
    return String(name ?? "")
      .trim()
      .toLowerCase()
      .replace(/^kelas\s+/i, "")
      .replace(/\s+/g, " ");
  }

  function normalizeStudentName(name) {
    return String(name ?? "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  }

  function normalizeDocStatus(rawStatus) {
    const s = String(rawStatus ?? "").trim().toLowerCase();
    if (s === "disetujui" || s === "approved") return "disetujui";
    if (s === "diterbitkan" || s === "published") return "diterbitkan";
    if (s === "dalam_peninjauan" || s === "generated" || s === "review") return "dalam_peninjauan";
    return "draft";
  }

  function emitEvent(eventName, payload) {
    if (global.EventBus && typeof global.EventBus.emit === "function") {
      global.EventBus.emit(eventName, payload);
    }
  }

  function emitDataUpdated(entity, id, action) {
    const evName = global.EventBus?.EVENTS?.DATA_UPDATED || "mejaguru:data-updated";
    emitEvent(evName, { entity, id: id || null, action });
  }

  function emitContextChanged(ctx) {
    const evName = global.EventBus?.EVENTS?.CONTEXT_CHANGED || "mejaguru:context-changed";
    emitEvent(evName, {
      active_profile_id: ctx.active_profile_id || "",
      academic_year_id: ctx.academic_year_id || "",
      semester_id: ctx.semester_id || "",
      class_id: ctx.class_id || "",
      subject_id: ctx.subject_id || ""
    });
  }

  function emitDocStatusChanged(docId, docType, status) {
    const evName = global.EventBus?.EVENTS?.DOC_STATUS_CHANGED || "mejaguru:doc-status-changed";
    emitEvent(evName, { docId, docType, status });
  }

  /* ------------------------------------------------------------------ */
  /* LAYER INDEXEDDB                                                     */
  /* ------------------------------------------------------------------ */

  function openDatabase() {
    if (dbInstance) return Promise.resolve(dbInstance);

    return new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error("IndexedDB tidak didukung pada peramban ini."));
        return;
      }

      const request = global.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;

        if (!db.objectStoreNames.contains(STORES.settings)) {
          db.createObjectStore(STORES.settings, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(STORES.teacher_profiles)) {
          db.createObjectStore(STORES.teacher_profiles, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORES.schools)) {
          db.createObjectStore(STORES.schools, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORES.academic_years)) {
          db.createObjectStore(STORES.academic_years, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORES.semesters)) {
          const st = db.createObjectStore(STORES.semesters, { keyPath: "id" });
          st.createIndex("by_academic_year", "academic_year_id", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.classes)) {
          const st = db.createObjectStore(STORES.classes, { keyPath: "id" });
          st.createIndex("by_academic_year", "academic_year_id", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.subjects)) {
          const st = db.createObjectStore(STORES.subjects, { keyPath: "id" });
          st.createIndex("by_class", "class_id", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.teaching_assignments)) {
          const st = db.createObjectStore(STORES.teaching_assignments, { keyPath: "id" });
          st.createIndex("by_semester", "semester_id", { unique: false });
          st.createIndex("by_profile", "profile_id", { unique: false });
          st.createIndex("by_class", "class_id", { unique: false });
          st.createIndex("by_subject", "subject_id", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.students)) {
          const st = db.createObjectStore(STORES.students, { keyPath: "id" });
          st.createIndex("by_class", "class_id", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.academic_calendar_events)) {
          const st = db.createObjectStore(STORES.academic_calendar_events, { keyPath: "id" });
          st.createIndex("by_semester", "semester_id", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.schedules)) {
          const st = db.createObjectStore(STORES.schedules, { keyPath: "id" });
          st.createIndex("by_class", "class_id", { unique: false });
          st.createIndex("by_subject", "subject_id", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.curriculum_cp_tp)) {
          const st = db.createObjectStore(STORES.curriculum_cp_tp, { keyPath: "id" });
          st.createIndex("by_subject", "subject_id", { unique: false });
          st.createIndex("by_semester", "semester_id", { unique: false });
          st.createIndex("by_type", "item_type", { unique: false });
          st.createIndex("by_cp", "cp_id", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.documents)) {
          const st = db.createObjectStore(STORES.documents, { keyPath: "id" });
          st.createIndex("by_type", "doc_type", { unique: false });
          st.createIndex("by_class", "class_id", { unique: false });
          st.createIndex("by_subject", "subject_id", { unique: false });
          st.createIndex("by_tp", "tp_id", { unique: false });
          st.createIndex("by_status", "status", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.document_snapshots)) {
          const st = db.createObjectStore(STORES.document_snapshots, { keyPath: "id" });
          st.createIndex("by_doc", "doc_id", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.document_dependencies)) {
          const st = db.createObjectStore(STORES.document_dependencies, { keyPath: "id" });
          st.createIndex("by_parent", ["parent_type", "parent_id"], { unique: false });
          st.createIndex("by_child", "child_doc_id", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.journal_entries)) {
          const st = db.createObjectStore(STORES.journal_entries, { keyPath: "id" });
          st.createIndex("by_class", "class_id", { unique: false });
          st.createIndex("by_subject", "subject_id", { unique: false });
          st.createIndex("by_date", "date", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.attendance_records)) {
          const st = db.createObjectStore(STORES.attendance_records, { keyPath: "id" });
          st.createIndex("by_class_date", ["class_id", "date"], { unique: false });
          st.createIndex("by_class", "class_id", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.assessment_scores)) {
          const st = db.createObjectStore(STORES.assessment_scores, { keyPath: "id" });
          st.createIndex("by_assessment", "assessment_id", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORES.attachments)) {
          const st = db.createObjectStore(STORES.attachments, { keyPath: "id" });
          st.createIndex("by_owner", ["owner_type", "owner_id"], { unique: false });
        }
      };

      request.onsuccess = () => {
        dbInstance = request.result;
        dbInstance.onversionchange = () => {
          dbInstance.close();
          dbInstance = null;
        };
        resolve(dbInstance);
      };

      request.onerror = () => {
        reject(request.error || new Error("Gagal membuka database IndexedDB."));
      };
    });
  }

  function idbGet(storeName, key) {
    return new Promise((resolve, reject) => {
      const tx = dbInstance.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  function idbGetAll(storeName) {
    return new Promise((resolve, reject) => {
      const tx = dbInstance.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error);
    });
  }

  function idbPut(storeName, value) {
    return new Promise((resolve, reject) => {
      const tx = dbInstance.transaction(storeName, "readwrite");
      const req = tx.objectStore(storeName).put(value);
      req.onsuccess = () => resolve(value);
      req.onerror = () => reject(req.error);
    });
  }

  function idbPutMany(storeName, values) {
    if (!Array.isArray(values) || values.length === 0) return Promise.resolve([]);
    return new Promise((resolve, reject) => {
      const tx = dbInstance.transaction(storeName, "readwrite");
      const store = tx.objectStore(storeName);
      values.forEach((v) => store.put(v));
      tx.oncomplete = () => resolve(values);
      tx.onerror = () => reject(tx.error);
    });
  }

  function idbDelete(storeName, key) {
    return new Promise((resolve, reject) => {
      const tx = dbInstance.transaction(storeName, "readwrite");
      const req = tx.objectStore(storeName).delete(key);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  function idbClear(storeName) {
    return new Promise((resolve, reject) => {
      const tx = dbInstance.transaction(storeName, "readwrite");
      const req = tx.objectStore(storeName).clear();
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  /* ------------------------------------------------------------------ */
  /* MIGRASI NON-DESTRUCTIVE DARI eduplan_*                              */
  /* ------------------------------------------------------------------ */

  function collectLegacyEduplanData() {
    const legacy = {};
    let count = 0;
    try {
      for (let i = 0; i < global.localStorage.length; i += 1) {
        const key = global.localStorage.key(i);
        if (key && key.startsWith("eduplan_") && key !== LEGACY_BACKUP_KEY) {
          const raw = global.localStorage.getItem(key);
          legacy[key] = raw;
          count += 1;
        }
      }
    } catch (err) {
      console.warn("[AppStore] Tidak dapat membaca localStorage legacy:", err);
    }
    return { legacy, count };
  }

  function parseSafeJSON(raw, fallback) {
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw);
      return parsed !== null && parsed !== undefined ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  async function runLegacyMigrationIfNeeded() {
    const alreadyMigrated = await idbGet(STORES.settings, MIGRATION_FLAG_KEY);
    if (alreadyMigrated && alreadyMigrated.value === true) {
      return;
    }

    const { legacy, count } = collectLegacyEduplanData();
    const migrationReport = {
      migrated_at: nowISO(),
      legacy_keys_found: count,
      counts: {}
    };

    if (count > 0) {
      try {
        if (!global.localStorage.getItem(LEGACY_BACKUP_KEY)) {
          global.localStorage.setItem(
            LEGACY_BACKUP_KEY,
            JSON.stringify({
              backed_up_at: nowISO(),
              key_count: count,
              data: legacy
            })
          );
        }
      } catch (err) {
        console.warn("[AppStore] Gagal menulis eduplan_legacy_backup_v1:", err);
      }
    }

    const rawProfiles = parseSafeJSON(legacy.eduplan_profile, []);
    const profilesArr = Array.isArray(rawProfiles)
      ? rawProfiles
      : rawProfiles && typeof rawProfiles === "object"
      ? [rawProfiles]
      : [];

    const activeLegacyProfId = String(legacy.eduplan_active_profile_id || "").trim();
    const primaryProf =
      profilesArr.find((p) => p && p.id === activeLegacyProfId) || profilesArr[0] || null;

    let migratedProfileId = "";
    if (primaryProf) {
      const schoolId = `sch_${primaryProf.id || "primary"}`;
      const teacherId = `prof_${primaryProf.id || "primary"}`;
      migratedProfileId = teacherId;
      await idbPut(STORES.schools, {
        id: schoolId,
        name: cleanText(primaryProf.satuan_pendidikan),
        city: cleanText(primaryProf.kota),
        principal_name: cleanText(primaryProf.nama_kepsek),
        principal_nip: cleanText(primaryProf.nip_kepsek),
        updated_at: nowISO()
      });
      await idbPut(STORES.teacher_profiles, {
        id: teacherId,
        school_id: schoolId,
        name: cleanText(primaryProf.nama_penyusun),
        nip: cleanText(primaryProf.nip_penyusun),
        teaching_mode: "guru_kelas",
        homeroom_class_id: "",
        is_active: true,
        updated_at: nowISO()
      });
      migrationReport.counts.teacher_profiles = 1;
      migrationReport.counts.schools = 1;
    }

    const rawClasses = parseSafeJSON(legacy.eduplan_classes, []);
    const classesArr = Array.isArray(rawClasses) ? rawClasses : [];
    const defaultYearLabel = normalizeYearLabel("2026/2027");
    const defaultYearId = buildYearId(defaultYearLabel);
    const defaultSemId = buildSemesterId(defaultYearLabel, 1);

    if (classesArr.length > 0) {
      await idbPut(STORES.academic_years, {
        id: defaultYearId,
        label: defaultYearLabel,
        is_active: true,
        created_at: nowISO(),
        updated_at: nowISO()
      });
      await idbPut(STORES.semesters, {
        id: defaultSemId,
        academic_year_id: defaultYearId,
        label: "Ganjil",
        semester_number: 1,
        is_active: true,
        created_at: nowISO(),
        updated_at: nowISO()
      });

      const classRecords = classesArr
        .filter((c) => c && c.id)
        .map((c) => ({
          id: String(c.id),
          academic_year_id: defaultYearId,
          school_id: "",
          name: cleanText(c.name || c.nama_kelas),
          fase: cleanText(c.fase),
          created_at: nowISO(),
          updated_at: nowISO()
        }));
      await idbPutMany(STORES.classes, classRecords);
      migrationReport.counts.classes = classRecords.length;
    }

    const rawDocs = parseSafeJSON(legacy.eduplan_documents, []);
    const docsArr = Array.isArray(rawDocs) ? rawDocs : [];
    let migratedDocs = 0;
    let migratedSnapshots = 0;

    for (const d of docsArr) {
      if (!d || typeof d !== "object") continue;
      const docId = String(d.id || generateId("doc"));
      const iden = d.data?.identitas || {};
      const status = normalizeDocStatus(d.status);
      const record = {
        id: docId,
        doc_type: "modul_ajar",
        title: cleanText(iden.topik_materi || d.title),
        status,
        is_stale: false,
        stale_reason: "",
        academic_year_id: defaultYearId,
        semester_id: defaultSemId,
        class_id: cleanText(d.class_id || (classesArr[0] && classesArr[0].id)),
        subject_id: cleanText(d.subject_id),
        cp_id: cleanText(d.cp_id),
        tp_id: cleanText(d.metadata?.tp_id || d.tp_id),
        modul_id: docId,
        assessment_id: "",
        metadata: {
          mode_used: d.metadata?.mode_used || "seimbang",
          model_used: d.metadata?.model_used || "",
          generated_at: d.metadata?.generated_at || "",
          tp_kode: cleanText(d.metadata?.tp_kode),
          split_pattern: cleanText(d.metadata?.split_pattern),
          review_notes: Array.isArray(d.metadata?.review_notes) ? d.metadata.review_notes : []
        },
        data: deepClone(d.data || {}),
        created_at: d.created_at || nowISO(),
        updated_at: d.updated_at || nowISO()
      };
      await idbPut(STORES.documents, record);
      migratedDocs += 1;

      const revs = Array.isArray(d.revision_history) ? d.revision_history.slice(0, MAX_WORKING_SNAPSHOTS) : [];
      for (const r of revs) {
        await idbPut(STORES.document_snapshots, {
          id: String(r.id || generateId("snap")),
          doc_id: docId,
          snapshot_type: "working",
          section_key: r.section_key || "",
          summary: String(r.summary || ""),
          data: deepClone(r.previous_data ?? {}),
          created_at: r.created_at || nowISO()
        });
        migratedSnapshots += 1;
      }
    }

    migrationReport.counts.documents = migratedDocs;
    migrationReport.counts.document_snapshots = migratedSnapshots;

    const existingCtx = await idbGet(STORES.settings, ACTIVE_CONTEXT_SETTING_KEY);
    if (!existingCtx) {
      await idbPut(STORES.settings, {
        key: ACTIVE_CONTEXT_SETTING_KEY,
        value: {
          active_profile_id: migratedProfileId,
          academic_year_id: classesArr.length > 0 ? defaultYearId : "",
          semester_id: classesArr.length > 0 ? defaultSemId : "",
          class_id: (classesArr[0] && classesArr[0].id) || "",
          subject_id: ""
        },
        updated_at: nowISO()
      });
    }

    await idbPut(STORES.settings, {
      key: MIGRATION_FLAG_KEY,
      value: true,
      report: migrationReport,
      updated_at: nowISO()
    });
  }

  /* ------------------------------------------------------------------ */
  /* DEDUPLIKASI MASTER DATA (BERJALAN AMAN 1x SAAT INIT)                */
  /* ------------------------------------------------------------------ */

  async function deduplicateMasterData() {
    const flag = await idbGet(STORES.settings, DEDUP_FLAG_KEY);
    if (flag && flag.value === true) {
      return { skipped: true };
    }

    // 1. Backup snapshot sebelum merge (memori + localStorage bila muat)
    const snapshot = {};
    for (const storeName of Object.values(STORES)) {
      snapshot[storeName] = await idbGetAll(storeName);
    }
    memoryDedupBackup = deepClone(snapshot);
    try {
      global.localStorage.setItem(
        DEDUP_BACKUP_KEY,
        JSON.stringify({ backed_up_at: nowISO(), data: snapshot })
      );
    } catch {
      // Abaikan bila quota localStorage penuh; backup tetap ada di memori
    }

    const report = {
      executed_at: nowISO(),
      years_merged: 0,
      semesters_merged: 0,
      classes_merged: 0,
      students_deduped: 0,
      assignments_backfilled: 0
    };

    const yearIdMap = new Map();
    const semIdMap = new Map();
    const classIdMap = new Map();

    // 2. Gabungkan academic_years berlabel ternormalisasi sama
    const years = snapshot.academic_years;
    const canonicalYears = new Map();
    const yearsToDelete = [];

    for (const y of years) {
      if (!y || !y.id) continue;
      const normLabel = normalizeYearLabel(y.label);
      const canonId = buildYearId(normLabel);
      yearIdMap.set(y.id, canonId);

      const existing = canonicalYears.get(canonId);
      if (!existing) {
        canonicalYears.set(canonId, {
          ...y,
          id: canonId,
          label: normLabel,
          is_active: Boolean(y.is_active),
          updated_at: nowISO()
        });
      } else {
        existing.is_active = Boolean(existing.is_active || y.is_active);
        if (y.created_at && (!existing.created_at || y.created_at < existing.created_at)) {
          existing.created_at = y.created_at;
        }
        report.years_merged += 1;
      }

      if (y.id !== canonId) {
        yearsToDelete.push(y.id);
      }
    }

    if (canonicalYears.size > 0) {
      await idbPutMany(STORES.academic_years, [...canonicalYears.values()]);
    }

    // 3. Gabungkan semesters duplikat pada tahun & term sama
    const semesters = snapshot.semesters;
    const canonicalSemesters = new Map();
    const semsToDelete = [];

    for (const s of semesters) {
      if (!s || !s.id) continue;
      const mappedYearId = yearIdMap.get(s.academic_year_id) || buildYearId("2026/2027");
      const yearObj = canonicalYears.get(mappedYearId);
      const yearLabel = yearObj ? yearObj.label : normalizeYearLabel(mappedYearId.replace(/^ay_/, "").replace(/_/g, "/"));
      const termNum = normalizeTermNumber(s.semester_number || s.label);
      const canonSemId = buildSemesterId(yearLabel, termNum);
      semIdMap.set(s.id, canonSemId);

      const existing = canonicalSemesters.get(canonSemId);
      if (!existing) {
        canonicalSemesters.set(canonSemId, {
          ...s,
          id: canonSemId,
          academic_year_id: mappedYearId,
          label: termNum === 2 ? "Genap" : "Ganjil",
          semester_number: termNum,
          is_active: Boolean(s.is_active),
          updated_at: nowISO()
        });
      } else {
        existing.is_active = Boolean(existing.is_active || s.is_active);
        existing.start_date = existing.start_date || s.start_date || "";
        existing.end_date = existing.end_date || s.end_date || "";
        report.semesters_merged += 1;
      }

      if (s.id !== canonSemId) {
        semsToDelete.push(s.id);
      }
    }

    if (canonicalSemesters.size > 0) {
      await idbPutMany(STORES.semesters, [...canonicalSemesters.values()]);
    }

    // 4. Gabungkan classes duplikat dalam 1 tahun ajaran & sekolah dengan nama ternormalisasi sama
    const classes = snapshot.classes;
    const classGroupMap = new Map();
    const classesToDelete = [];
    const classesToPut = [];

    for (const c of classes) {
      if (!c || !c.id) continue;
      const mappedYearId = yearIdMap.get(c.academic_year_id) || c.academic_year_id || "";
      const normName = normalizeClassName(c.name);
      const groupKey = `${mappedYearId}__${c.school_id || ""}__${normName}`;

      if (!classGroupMap.has(groupKey)) {
        const updated = {
          ...c,
          academic_year_id: mappedYearId,
          updated_at: nowISO()
        };
        classGroupMap.set(groupKey, updated);
        classIdMap.set(c.id, c.id);
        classesToPut.push(updated);
      } else {
        const master = classGroupMap.get(groupKey);
        classIdMap.set(c.id, master.id);
        master.fase = master.fase || c.fase || "";
        master.grade_level = master.grade_level || c.grade_level || "";
        if (c.id !== master.id) {
          classesToDelete.push(c.id);
          report.classes_merged += 1;
        }
      }
    }

    if (classesToPut.length > 0) {
      await idbPutMany(STORES.classes, classesToPut);
    }

    // 5. Gabungkan & dedup students dalam masing-masing class_id
    const students = snapshot.students;
    const studentsByClassAndName = new Map();
    const studentsToPut = [];
    const studentsToDelete = [];

    for (const st of students) {
      if (!st || !st.id) continue;
      const mappedClassId = classIdMap.get(st.class_id) || st.class_id || "";
      const normName = normalizeStudentName(st.name);
      const key = `${mappedClassId}__${normName}`;

      if (!studentsByClassAndName.has(key)) {
        const cleanRec = {
          id: st.id,
          class_id: mappedClassId,
          absen_no: Number(st.absen_no) || 0,
          name: cleanText(st.name),
          gender: st.gender === "L" || st.gender === "P" ? st.gender : "",
          is_active: st.is_active !== false,
          is_sample: Boolean(st.is_sample),
          created_at: st.created_at || nowISO(),
          updated_at: nowISO()
        };
        studentsByClassAndName.set(key, cleanRec);
        studentsToPut.push(cleanRec);
      } else {
        const master = studentsByClassAndName.get(key);
        master.gender = master.gender || st.gender || "";
        if (!master.absen_no && st.absen_no) master.absen_no = Number(st.absen_no);
        studentsToDelete.push(st.id);
        report.students_deduped += 1;
      }
    }

    if (studentsToPut.length > 0) {
      await idbPutMany(STORES.students, studentsToPut);
    }

    // 6. Remap foreign key di seluruh store terkait
    const remapRecord = (rec) => {
      let changed = false;
      const next = { ...rec };
      if (next.academic_year_id && yearIdMap.has(next.academic_year_id) && yearIdMap.get(next.academic_year_id) !== next.academic_year_id) {
        next.academic_year_id = yearIdMap.get(next.academic_year_id);
        changed = true;
      }
      if (next.semester_id && semIdMap.has(next.semester_id) && semIdMap.get(next.semester_id) !== next.semester_id) {
        next.semester_id = semIdMap.get(next.semester_id);
        changed = true;
      }
      if (next.class_id && classIdMap.has(next.class_id) && classIdMap.get(next.class_id) !== next.class_id) {
        next.class_id = classIdMap.get(next.class_id);
        changed = true;
      }
      return { next, changed };
    };

    const fkStores = [
      STORES.teaching_assignments,
      STORES.academic_calendar_events,
      STORES.schedules,
      STORES.curriculum_cp_tp,
      STORES.documents,
      STORES.journal_entries,
      STORES.attendance_records,
      STORES.assessment_scores
    ];

    for (const storeName of fkStores) {
      const rows = snapshot[storeName] || [];
      const updates = [];
      for (const row of rows) {
        const { next, changed } = remapRecord(row);
        if (changed) updates.push(next);
      }
      if (updates.length > 0) {
        await idbPutMany(storeName, updates);
      }
    }

    // Backfill teaching_assignments dari subjects.class_id lama bila belum ada
    const profiles = snapshot.teacher_profiles || [];
    const defaultProfileId = profiles[0]?.id || "";
    const defaultSemId =
      [...canonicalSemesters.values()].find((s) => s.is_active)?.id ||
      [...canonicalSemesters.values()][0]?.id ||
      buildSemesterId("2026/2027", 1);

    const existingAssignments = new Set((snapshot.teaching_assignments || []).map((a) => a.id));
    const backfilledAssignments = [];

    for (const subj of snapshot.subjects || []) {
      if (!subj || !subj.id || !subj.class_id) continue;
      const mappedClassId = classIdMap.get(subj.class_id) || subj.class_id;
      const clsObj = classesToPut.find((c) => c.id === mappedClassId);
      const yrId = clsObj?.academic_year_id || buildYearId("2026/2027");
      const semObj = [...canonicalSemesters.values()].find((s) => s.academic_year_id === yrId);
      const targetSemId = semObj?.id || defaultSemId;
      const taId = buildAssignmentId(targetSemId, mappedClassId, subj.id);

      if (!existingAssignments.has(taId)) {
        existingAssignments.add(taId);
        backfilledAssignments.push({
          id: taId,
          academic_year_id: yrId,
          semester_id: targetSemId,
          profile_id: defaultProfileId,
          class_id: mappedClassId,
          subject_id: subj.id,
          jp_per_week: Number(subj.jp_per_week) || 4,
          is_sample: Boolean(subj.is_sample),
          updated_at: nowISO()
        });
        report.assignments_backfilled += 1;
      }
    }

    if (backfilledAssignments.length > 0) {
      await idbPutMany(STORES.teaching_assignments, backfilledAssignments);
    }

    // Remap active_context di settings
    const ctxSetting = await idbGet(STORES.settings, ACTIVE_CONTEXT_SETTING_KEY);
    if (ctxSetting && ctxSetting.value) {
      const val = { ...ctxSetting.value };
      if (val.academic_year_id && yearIdMap.has(val.academic_year_id)) {
        val.academic_year_id = yearIdMap.get(val.academic_year_id);
      }
      if (val.semester_id && semIdMap.has(val.semester_id)) {
        val.semester_id = semIdMap.get(val.semester_id);
      }
      if (val.class_id && classIdMap.has(val.class_id)) {
        val.class_id = classIdMap.get(val.class_id);
      }
      await idbPut(STORES.settings, {
        key: ACTIVE_CONTEXT_SETTING_KEY,
        value: val,
        updated_at: nowISO()
      });
    }

    // 7. Pastikan semua teacher_profiles memiliki field teaching_mode & homeroom_class_id
    if (profiles.length > 0) {
      const updatedProfiles = profiles.map((p, idx) => ({
        ...p,
        teaching_mode: p.teaching_mode === "guru_mapel" ? "guru_mapel" : "guru_kelas",
        homeroom_class_id: p.homeroom_class_id ? classIdMap.get(p.homeroom_class_id) || p.homeroom_class_id : "",
        is_active: p.is_active !== undefined ? Boolean(p.is_active) : idx === 0,
        updated_at: nowISO()
      }));
      await idbPutMany(STORES.teacher_profiles, updatedProfiles);
    }

    // 8. Hapus duplikat SETELAH seluruh FK berhasil di-remap
    for (const id of studentsToDelete) await idbDelete(STORES.students, id);
    for (const id of classesToDelete) await idbDelete(STORES.classes, id);
    for (const id of semsToDelete) await idbDelete(STORES.semesters, id);
    for (const id of yearsToDelete) await idbDelete(STORES.academic_years, id);

    await idbPut(STORES.settings, {
      key: DEDUP_FLAG_KEY,
      value: true,
      report,
      updated_at: nowISO()
    });

    return report;
  }

  /* ------------------------------------------------------------------ */
  /* INIT & KONTEKS AKTIF                                                */
  /* ------------------------------------------------------------------ */

  async function init() {
    if (!initPromise) {
      initPromise = (async () => {
        await openDatabase();
        await runLegacyMigrationIfNeeded();
        await deduplicateMasterData();
        emitEvent(global.EventBus?.EVENTS?.READY || "mejaguru:ready", {
          dbName: DB_NAME,
          version: DB_VERSION
        });
        return true;
      })().catch((err) => {
        initPromise = null;
        throw err;
      });
    }
    return initPromise;
  }

  async function ensureReady() {
    if (!dbInstance) {
      await init();
    }
  }

  async function getActiveContext() {
    await ensureReady();
    const rec = await idbGet(STORES.settings, ACTIVE_CONTEXT_SETTING_KEY);
    const val = rec && rec.value && typeof rec.value === "object" ? rec.value : {};
    return {
      active_profile_id: String(val.active_profile_id || ""),
      academic_year_id: String(val.academic_year_id || ""),
      semester_id: String(val.semester_id || ""),
      class_id: String(val.class_id || ""),
      subject_id: String(val.subject_id || "")
    };
  }

  async function setActiveContext(partial = {}) {
    await ensureReady();
    const current = await getActiveContext();
    const next = {
      active_profile_id:
        partial.active_profile_id !== undefined ? String(partial.active_profile_id || "") : current.active_profile_id,
      academic_year_id:
        partial.academic_year_id !== undefined ? String(partial.academic_year_id || "") : current.academic_year_id,
      semester_id: partial.semester_id !== undefined ? String(partial.semester_id || "") : current.semester_id,
      class_id: partial.class_id !== undefined ? String(partial.class_id || "") : current.class_id,
      subject_id: partial.subject_id !== undefined ? String(partial.subject_id || "") : current.subject_id
    };
    await idbPut(STORES.settings, {
      key: ACTIVE_CONTEXT_SETTING_KEY,
      value: next,
      updated_at: nowISO()
    });
    emitContextChanged(next);
    return next;
  }

  async function getValidActiveContext() {
    await ensureReady();
    const ctx = await getActiveContext();
    const next = { ...ctx };
    let changed = false;

    const profiles = await getProfiles();
    if (profiles.length > 0 && !profiles.some((p) => p.id === next.active_profile_id)) {
      const activeProf = profiles.find((p) => p.is_active) || profiles[0];
      next.active_profile_id = activeProf.id;
      changed = true;
    }

    const years = await getAcademicYears();
    if (years.length > 0 && !years.some((y) => y.id === next.academic_year_id)) {
      const activeYear = years.find((y) => y.is_active) || years[0];
      next.academic_year_id = activeYear.id;
      changed = true;
    }

    const semesters = await getSemesters(next.academic_year_id || undefined);
    if (semesters.length > 0 && !semesters.some((s) => s.id === next.semester_id)) {
      const activeSem = semesters.find((s) => s.is_active) || semesters[0];
      next.semester_id = activeSem.id;
      changed = true;
    }

    const assignments = await getAssignments({
      semester_id: next.semester_id || undefined,
      profile_id: next.active_profile_id || undefined
    });

    const isPairValid = assignments.some(
      (a) => a.class_id === next.class_id && a.subject_id === next.subject_id
    );

    if (assignments.length > 0 && !isPairValid) {
      const matchClass = assignments.find((a) => a.class_id === next.class_id);
      const matchSubj = assignments.find((a) => a.subject_id === next.subject_id);
      const picked = matchClass || matchSubj || assignments[0];
      next.class_id = picked.class_id;
      next.subject_id = picked.subject_id;
      changed = true;
    } else if (assignments.length === 0) {
      const classes = await getClasses(
        next.academic_year_id ? { academic_year_id: next.academic_year_id } : {}
      );
      if (classes.length > 0 && !classes.some((c) => c.id === next.class_id)) {
        next.class_id = classes[0].id;
        changed = true;
      }
    }

    if (changed) {
      await setActiveContext(next);
    }
    return next;
  }

  /* ------------------------------------------------------------------ */
  /* PROFIL GURU (MULTI-PROFIL: guru_kelas & guru_mapel) & SEKOLAH       */
  /* ------------------------------------------------------------------ */

  async function getProfiles() {
    await ensureReady();
    const list = await idbGetAll(STORES.teacher_profiles);
    return list.sort((a, b) => {
      if (Boolean(b.is_active) !== Boolean(a.is_active)) return b.is_active ? 1 : -1;
      return String(a.name || "").localeCompare(String(b.name || ""), "id");
    });
  }

  async function getTeacherProfile() {
    await ensureReady();
    const ctx = await getActiveContext();
    const list = await getProfiles();
    if (ctx.active_profile_id) {
      const found = list.find((p) => p.id === ctx.active_profile_id);
      if (found) return found;
    }
    return list.find((p) => p.is_active) || list[0] || null;
  }

  async function saveProfile(profile = {}) {
    await ensureReady();
    const id = String(profile.id || generateId("prof"));
    const existing = await idbGet(STORES.teacher_profiles, id);
    const mode = profile.teaching_mode === "guru_mapel" ? "guru_mapel" : existing?.teaching_mode === "guru_mapel" && !profile.teaching_mode ? "guru_mapel" : "guru_kelas";

    const record = {
      ...existing,
      id,
      school_id: String(profile.school_id ?? existing?.school_id ?? ""),
      name: cleanText(profile.name ?? existing?.name),
      nip: cleanText(profile.nip ?? existing?.nip),
      role: cleanText(profile.role ?? existing?.role),
      email: cleanText(profile.email ?? existing?.email),
      teaching_mode: mode,
      homeroom_class_id: mode === "guru_kelas" ? String(profile.homeroom_class_id ?? existing?.homeroom_class_id ?? "") : "",
      is_active: profile.is_active !== undefined ? Boolean(profile.is_active) : Boolean(existing?.is_active),
      updated_at: nowISO()
    };

    await idbPut(STORES.teacher_profiles, record);
    emitDataUpdated("teacher_profiles", id, existing ? "update" : "create");
    return record;
  }

  async function setActiveProfile(profileId) {
    await ensureReady();
    const profiles = await getProfiles();
    const target = profiles.find((p) => p.id === profileId);
    if (!target) return null;

    const updates = profiles.map((p) => ({
      ...p,
      is_active: p.id === profileId,
      updated_at: nowISO()
    }));
    await idbPutMany(STORES.teacher_profiles, updates);
    await setActiveContext({ active_profile_id: profileId });
    emitDataUpdated("teacher_profiles", profileId, "update");
    return getValidActiveContext();
  }

  async function getSchool() {
    await ensureReady();
    const list = await idbGetAll(STORES.schools);
    return list[0] || null;
  }

  async function saveProfileAndSchool(profile = {}, school = {}) {
    await ensureReady();
    const existingSchool = await getSchool();
    const existingProfile = profile.id
      ? await idbGet(STORES.teacher_profiles, profile.id)
      : await getTeacherProfile();

    const schoolId = String(school.id || existingSchool?.id || generateId("sch"));

    const schoolRecord = {
      id: schoolId,
      name: cleanText(school.name ?? existingSchool?.name),
      npsn: cleanText(school.npsn ?? existingSchool?.npsn),
      address: cleanText(school.address ?? existingSchool?.address),
      city: cleanText(school.city ?? existingSchool?.city),
      principal_name: cleanText(school.principal_name ?? existingSchool?.principal_name),
      principal_nip: cleanText(school.principal_nip ?? existingSchool?.principal_nip),
      updated_at: nowISO()
    };

    await idbPut(STORES.schools, schoolRecord);
    const profileRecord = await saveProfile({
      ...profile,
      id: existingProfile?.id || profile.id || generateId("prof"),
      school_id: schoolId,
      is_active: true
    });

    emitDataUpdated("schools", schoolId, existingSchool ? "update" : "create");
    return { profile: profileRecord, school: schoolRecord };
  }

  /* ------------------------------------------------------------------ */
  /* TAHUN AJARAN & SEMESTER (GLOBAL & IDEMPOTENT)                       */
  /* ------------------------------------------------------------------ */

  async function getAcademicYears() {
    await ensureReady();
    const list = await idbGetAll(STORES.academic_years);
    return list.sort((a, b) => String(b.label || "").localeCompare(String(a.label || "")));
  }

  async function saveAcademicYear(year = {}) {
    await ensureReady();
    const normLabel = normalizeYearLabel(year.label || "2026/2027");
    const id = buildYearId(normLabel);
    const existing = await idbGet(STORES.academic_years, id);
    const record = {
      ...existing,
      id,
      label: normLabel,
      is_active: year.is_active !== undefined ? Boolean(year.is_active) : Boolean(existing?.is_active ?? true),
      created_at: existing?.created_at || nowISO(),
      updated_at: nowISO()
    };
    await idbPut(STORES.academic_years, record);
    emitDataUpdated("academic_years", id, existing ? "update" : "create");
    return record;
  }

  async function getSemesters(yearId) {
    await ensureReady();
    const list = await idbGetAll(STORES.semesters);
    const filtered = yearId ? list.filter((s) => s.academic_year_id === yearId) : list;
    return filtered.sort((a, b) => (Number(a.semester_number) || 0) - (Number(b.semester_number) || 0));
  }

  async function saveSemester(semester = {}) {
    await ensureReady();
    let yearLabel = "2026/2027";
    let yearId = String(semester.academic_year_id || "");
    if (yearId) {
      const yearObj = await idbGet(STORES.academic_years, yearId);
      if (yearObj?.label) yearLabel = normalizeYearLabel(yearObj.label);
      else if (yearId.startsWith("ay_")) yearLabel = normalizeYearLabel(yearId.replace(/^ay_/, "").replace(/_/g, "/"));
    } else if (semester.year_label) {
      yearLabel = normalizeYearLabel(semester.year_label);
      yearId = buildYearId(yearLabel);
    }
    if (!yearId) yearId = buildYearId(yearLabel);

    const termNum = normalizeTermNumber(semester.semester_number || semester.label);
    const id = buildSemesterId(yearLabel, termNum);
    const existing = await idbGet(STORES.semesters, id);
    const record = {
      ...existing,
      id,
      academic_year_id: yearId,
      label: termNum === 2 ? "Genap" : "Ganjil",
      semester_number: termNum,
      start_date: cleanText(semester.start_date ?? existing?.start_date),
      end_date: cleanText(semester.end_date ?? existing?.end_date),
      is_active: semester.is_active !== undefined ? Boolean(semester.is_active) : Boolean(existing?.is_active ?? true),
      created_at: existing?.created_at || nowISO(),
      updated_at: nowISO()
    };
    await idbPut(STORES.semesters, record);
    emitDataUpdated("semesters", id, existing ? "update" : "create");
    return record;
  }

  /* ------------------------------------------------------------------ */
  /* TEACHING ASSIGNMENTS (RELASI TUNGGAL KELAS <-> MATA PELAJARAN)      */
  /* ------------------------------------------------------------------ */

  async function getAssignments(filter = {}) {
    await ensureReady();
    const list = await idbGetAll(STORES.teaching_assignments);
    return list.filter((a) => {
      if (filter.profile_id && a.profile_id && a.profile_id !== filter.profile_id) return false;
      if (filter.academic_year_id && a.academic_year_id !== filter.academic_year_id) return false;
      if (filter.semester_id && a.semester_id !== filter.semester_id) return false;
      if (filter.class_id && a.class_id !== filter.class_id) return false;
      if (filter.subject_id && a.subject_id !== filter.subject_id) return false;
      return true;
    });
  }

  async function upsertAssignment(data = {}) {
    await ensureReady();
    const semId = String(data.semester_id || "");
    const classId = String(data.class_id || "");
    const subjectId = String(data.subject_id || "");
    if (!classId || !subjectId) return null;

    const id = buildAssignmentId(semId, classId, subjectId);
    const existing = await idbGet(STORES.teaching_assignments, id);
    const record = {
      ...existing,
      id,
      academic_year_id: String(data.academic_year_id || existing?.academic_year_id || ""),
      semester_id: semId || existing?.semester_id || "",
      profile_id: String(data.profile_id || existing?.profile_id || ""),
      class_id: classId,
      subject_id: subjectId,
      jp_per_week: Number(data.jp_per_week ?? existing?.jp_per_week) || 4,
      is_sample: Boolean(data.is_sample ?? existing?.is_sample),
      updated_at: nowISO()
    };
    await idbPut(STORES.teaching_assignments, record);
    emitDataUpdated("teaching_assignments", id, existing ? "update" : "create");
    return record;
  }

  /* ------------------------------------------------------------------ */
  /* KELAS                                                               */
  /* ------------------------------------------------------------------ */

  async function getClasses(filter = {}) {
    await ensureReady();
    const list = await idbGetAll(STORES.classes);
    return list
      .filter((c) => {
        if (filter.academic_year_id && c.academic_year_id !== filter.academic_year_id) return false;
        if (filter.fase && c.fase !== filter.fase) return false;
        return true;
      })
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "id"));
  }

  async function saveClass(cls = {}) {
    await ensureReady();
    const id = String(cls.id || generateId("cls"));
    const existing = await idbGet(STORES.classes, id);
    const record = {
      ...existing,
      id,
      academic_year_id: String(cls.academic_year_id || existing?.academic_year_id || ""),
      school_id: String(cls.school_id || existing?.school_id || ""),
      name: cleanText(cls.name),
      fase: cleanText(cls.fase),
      grade_level: cleanText(cls.grade_level),
      is_sample: Boolean(cls.is_sample ?? existing?.is_sample),
      created_at: existing?.created_at || nowISO(),
      updated_at: nowISO()
    };
    await idbPut(STORES.classes, record);
    emitDataUpdated("classes", id, existing ? "update" : "create");
    if (existing) {
      await markDependentDocumentsStale("class", id, "Data kelas diperbarui.");
    }
    return record;
  }

  async function saveClassWithSubjects(classData = {}, subjectIds = [], yearId = "", semesterId = "", profileId = "") {
    await ensureReady();
    const savedClass = await saveClass({
      ...classData,
      academic_year_id: yearId || classData.academic_year_id || ""
    });

    const uniqueSubjIds = [...new Set((subjectIds || []).filter(Boolean))];
    const assignments = [];
    for (const sId of uniqueSubjIds) {
      const ta = await upsertAssignment({
        academic_year_id: yearId || savedClass.academic_year_id,
        semester_id: semesterId,
        profile_id: profileId,
        class_id: savedClass.id,
        subject_id: sId
      });
      if (ta) assignments.push(ta);
    }

    if (profileId) {
      const prof = await idbGet(STORES.teacher_profiles, profileId);
      if (prof && prof.teaching_mode === "guru_kelas") {
        await saveProfile({ ...prof, homeroom_class_id: savedClass.id });
      }
    }

    return { class: savedClass, assignments };
  }

  async function deleteClass(id) {
    await ensureReady();
    await idbDelete(STORES.classes, id);
    const assignments = await getAssignments({ class_id: id });
    for (const a of assignments) {
      await idbDelete(STORES.teaching_assignments, a.id);
    }
    emitDataUpdated("classes", id, "delete");
    await markDependentDocumentsStale("class", id, "Kelas dihapus.");
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* MATA PELAJARAN                                                      */
  /* ------------------------------------------------------------------ */

  async function getSubjects() {
    await ensureReady();
    const list = await idbGetAll(STORES.subjects);
    return list.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "id"));
  }

  async function getSubjectsByClass(classId, opts = {}) {
    await ensureReady();
    if (!classId) return [];
    const assignments = await getAssignments({
      class_id: classId,
      semester_id: opts.semester_id || undefined,
      profile_id: opts.profile_id || undefined
    });
    const subjectIds = new Set(assignments.map((a) => a.subject_id));
    if (subjectIds.size === 0) return [];
    const allSubjects = await idbGetAll(STORES.subjects);
    return allSubjects
      .filter((s) => subjectIds.has(s.id))
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "id"));
  }

  async function getClassesBySubject(subjectId, opts = {}) {
    await ensureReady();
    if (!subjectId) return [];
    const assignments = await getAssignments({
      subject_id: subjectId,
      semester_id: opts.semester_id || undefined,
      profile_id: opts.profile_id || undefined
    });
    const classIds = new Set(assignments.map((a) => a.class_id));
    if (classIds.size === 0) return [];
    const allClasses = await idbGetAll(STORES.classes);
    return allClasses
      .filter((c) => classIds.has(c.id))
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "id"));
  }

  async function saveSubject(subj = {}) {
    await ensureReady();
    const id = String(subj.id || generateId("subj"));
    const existing = await idbGet(STORES.subjects, id);
    const record = {
      ...existing,
      id,
      class_id: String(subj.class_id ?? existing?.class_id ?? ""),
      code: cleanText(subj.code ?? existing?.code),
      name: cleanText(subj.name ?? existing?.name),
      jp_per_week: Number(subj.jp_per_week ?? existing?.jp_per_week) || 4,
      is_sample: Boolean(subj.is_sample ?? existing?.is_sample),
      created_at: existing?.created_at || nowISO(),
      updated_at: nowISO()
    };
    await idbPut(STORES.subjects, record);

    if (record.class_id) {
      const ctx = await getActiveContext();
      await upsertAssignment({
        academic_year_id: ctx.academic_year_id || "",
        semester_id: ctx.semester_id || "",
        profile_id: ctx.active_profile_id || "",
        class_id: record.class_id,
        subject_id: record.id,
        jp_per_week: record.jp_per_week,
        is_sample: record.is_sample
      });
    }

    emitDataUpdated("subjects", id, existing ? "update" : "create");
    if (existing) {
      await markDependentDocumentsStale("subject", id, "Data mata pelajaran diperbarui.");
    }
    return record;
  }

  async function saveSubjectWithClasses(subjectData = {}, classIds = [], yearId = "", semesterId = "", profileId = "") {
    await ensureReady();
    const savedSubj = await saveSubject({ ...subjectData, class_id: "" });
    const uniqueClassIds = [...new Set((classIds || []).filter(Boolean))];
    const assignments = [];
    for (const cId of uniqueClassIds) {
      const ta = await upsertAssignment({
        academic_year_id: yearId,
        semester_id: semesterId,
        profile_id: profileId,
        class_id: cId,
        subject_id: savedSubj.id,
        jp_per_week: savedSubj.jp_per_week
      });
      if (ta) assignments.push(ta);
    }
    return { subject: savedSubj, assignments };
  }

  async function deleteSubject(id) {
    await ensureReady();
    await idbDelete(STORES.subjects, id);
    const assignments = await getAssignments({ subject_id: id });
    for (const a of assignments) {
      await idbDelete(STORES.teaching_assignments, a.id);
    }
    emitDataUpdated("subjects", id, "delete");
    await markDependentDocumentsStale("subject", id, "Mata pelajaran dihapus.");
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* MURID (100% LOKAL — HANYA TERIKAT KE class_id)                      */
  /* ------------------------------------------------------------------ */

  function sanitizeStudentRecord(raw, existing = null) {
    return {
      id: String(raw.id || existing?.id || generateId("stu")),
      class_id: String(raw.class_id || existing?.class_id || ""),
      absen_no: Number(raw.absen_no) || 0,
      name: cleanText(raw.name),
      gender: raw.gender === "L" || raw.gender === "P" ? raw.gender : "",
      is_active: raw.is_active !== undefined ? Boolean(raw.is_active) : existing ? existing.is_active !== false : true,
      is_sample: Boolean(raw.is_sample ?? existing?.is_sample),
      created_at: existing?.created_at || nowISO(),
      updated_at: nowISO()
    };
  }

  async function getStudentsByClass(classId, opts = {}) {
    await ensureReady();
    if (!classId) return [];
    const list = await idbGetAll(STORES.students);
    return list
      .filter((s) => {
        if (s.class_id !== classId) return false;
        if (opts.activeOnly && s.is_active === false) return false;
        return true;
      })
      .sort((a, b) => {
        const numDiff = (Number(a.absen_no) || 9999) - (Number(b.absen_no) || 9999);
        if (numDiff !== 0) return numDiff;
        return String(a.name || "").localeCompare(String(b.name || ""), "id");
      });
  }

  async function saveStudent(stu = {}) {
    await ensureReady();
    const id = String(stu.id || generateId("stu"));
    const existing = await idbGet(STORES.students, id);
    const record = sanitizeStudentRecord({ ...stu, id }, existing);
    await idbPut(STORES.students, record);
    emitDataUpdated("students", id, existing ? "update" : "create");
    return record;
  }

  async function bulkImportStudents(classId, rows = []) {
    await ensureReady();
    if (!classId || !Array.isArray(rows) || rows.length === 0) return [];
    const existing = await getStudentsByClass(classId);
    const existingNames = new Set(existing.map((s) => normalizeStudentName(s.name)));
    let nextNo = existing.reduce((max, s) => Math.max(max, Number(s.absen_no) || 0), 0) + 1;

    const toSave = [];
    for (const r of rows) {
      if (!r) continue;
      const cleanedName = cleanText(r.name);
      const normName = normalizeStudentName(cleanedName);
      if (!cleanedName || existingNames.has(normName)) continue;
      existingNames.add(normName);
      toSave.push(
        sanitizeStudentRecord({
          id: r.id || generateId("stu"),
          class_id: classId,
          absen_no: Number(r.absen_no) || nextNo++,
          name: cleanedName,
          gender: r.gender,
          is_active: r.is_active !== false,
          is_sample: Boolean(r.is_sample)
        })
      );
    }

    if (toSave.length > 0) {
      await idbPutMany(STORES.students, toSave);
      emitDataUpdated("students", classId, "create");
    }
    return toSave;
  }

  async function deleteStudent(id) {
    await ensureReady();
    await idbDelete(STORES.students, id);
    emitDataUpdated("students", id, "delete");
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* KALENDER AKADEMIK                                                   */
  /* ------------------------------------------------------------------ */

  async function getCalendarEvents(semesterId) {
    await ensureReady();
    const list = await idbGetAll(STORES.academic_calendar_events);
    const filtered = semesterId ? list.filter((e) => e.semester_id === semesterId) : list;
    return filtered.sort((a, b) => String(a.start_date || "").localeCompare(String(b.start_date || "")));
  }

  async function saveCalendarEvent(ev = {}) {
    await ensureReady();
    const id = String(ev.id || generateId("cal"));
    const existing = await idbGet(STORES.academic_calendar_events, id);
    const record = {
      ...existing,
      id,
      semester_id: String(ev.semester_id || existing?.semester_id || ""),
      title: cleanText(ev.title),
      event_type: cleanText(ev.event_type || "kegiatan"),
      start_date: cleanText(ev.start_date),
      end_date: cleanText(ev.end_date || ev.start_date),
      is_holiday: Boolean(ev.is_holiday),
      created_at: existing?.created_at || nowISO(),
      updated_at: nowISO()
    };
    await idbPut(STORES.academic_calendar_events, record);
    emitDataUpdated("academic_calendar_events", id, existing ? "update" : "create");
    if (existing) {
      await markDependentDocumentsStale("calendar_event", id, "Kalender akademik diperbarui.");
    }
    return record;
  }

  async function deleteCalendarEvent(id) {
    await ensureReady();
    await idbDelete(STORES.academic_calendar_events, id);
    emitDataUpdated("academic_calendar_events", id, "delete");
    await markDependentDocumentsStale("calendar_event", id, "Agenda kalender akademik dihapus.");
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* JADWAL PELAJARAN                                                    */
  /* ------------------------------------------------------------------ */

  async function getSchedules(filter = {}) {
    await ensureReady();
    const list = await idbGetAll(STORES.schedules);
    return list.filter((s) => {
      if (filter.class_id && s.class_id !== filter.class_id) return false;
      if (filter.subject_id && s.subject_id !== filter.subject_id) return false;
      if (filter.semester_id && s.semester_id !== filter.semester_id) return false;
      return true;
    });
  }

  async function saveSchedule(sch = {}) {
    await ensureReady();
    const id = String(sch.id || generateId("schd"));
    const existing = await idbGet(STORES.schedules, id);
    const record = {
      ...existing,
      id,
      semester_id: String(sch.semester_id || existing?.semester_id || ""),
      class_id: String(sch.class_id || existing?.class_id || ""),
      subject_id: String(sch.subject_id || existing?.subject_id || ""),
      day_of_week: Number(sch.day_of_week) || 1,
      start_time: cleanText(sch.start_time),
      end_time: cleanText(sch.end_time),
      jp_count: Number(sch.jp_count) || 1,
      created_at: existing?.created_at || nowISO(),
      updated_at: nowISO()
    };
    await idbPut(STORES.schedules, record);
    emitDataUpdated("schedules", id, existing ? "update" : "create");
    return record;
  }

  async function deleteSchedule(id) {
    await ensureReady();
    await idbDelete(STORES.schedules, id);
    emitDataUpdated("schedules", id, "delete");
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* KURIKULUM CP & TP                                                   */
  /* ------------------------------------------------------------------ */

  async function getCPsBySubject(subjectId, semesterId) {
    await ensureReady();
    const list = await idbGetAll(STORES.curriculum_cp_tp);
    return list.filter((item) => {
      if (item.item_type !== "cp") return false;
      if (subjectId && item.subject_id !== subjectId) return false;
      if (semesterId && item.semester_id && item.semester_id !== semesterId) return false;
      return true;
    });
  }

  async function getTPsBySubject(subjectId, semesterId) {
    await ensureReady();
    const list = await idbGetAll(STORES.curriculum_cp_tp);
    return list
      .filter((item) => {
        if (item.item_type !== "tp") return false;
        if (subjectId && item.subject_id !== subjectId) return false;
        if (semesterId && item.semester_id && item.semester_id !== semesterId) return false;
        return true;
      })
      .sort((a, b) => String(a.code || "").localeCompare(String(b.code || ""), "id"));
  }

  async function saveCP(cp = {}) {
    await ensureReady();
    const id = String(cp.id || generateId("cp"));
    const existing = await idbGet(STORES.curriculum_cp_tp, id);
    const record = {
      ...existing,
      id,
      item_type: "cp",
      subject_id: String(cp.subject_id || existing?.subject_id || ""),
      semester_id: String(cp.semester_id || existing?.semester_id || ""),
      code: cleanText(cp.code),
      element: cleanText(cp.element),
      description: cleanText(cp.description),
      is_sample: Boolean(cp.is_sample ?? existing?.is_sample),
      created_at: existing?.created_at || nowISO(),
      updated_at: nowISO()
    };
    await idbPut(STORES.curriculum_cp_tp, record);
    emitDataUpdated("curriculum_cp_tp", id, existing ? "update" : "create");
    if (existing) {
      await markDependentDocumentsStale("cp", id, "Capaian Pembelajaran (CP) diperbarui.");
    }
    return record;
  }

  async function saveTP(tp = {}) {
    await ensureReady();
    const id = String(tp.id || generateId("tp"));
    const existing = await idbGet(STORES.curriculum_cp_tp, id);
    const record = {
      ...existing,
      id,
      item_type: "tp",
      cp_id: String(tp.cp_id || existing?.cp_id || ""),
      subject_id: String(tp.subject_id || existing?.subject_id || ""),
      semester_id: String(tp.semester_id || existing?.semester_id || ""),
      code: cleanText(tp.code),
      title: cleanText(tp.title),
      description: cleanText(tp.description),
      jp_allocation: Number(tp.jp_allocation) || 0,
      order_index: Number(tp.order_index) || 0,
      is_sample: Boolean(tp.is_sample ?? existing?.is_sample),
      created_at: existing?.created_at || nowISO(),
      updated_at: nowISO()
    };
    await idbPut(STORES.curriculum_cp_tp, record);
    emitDataUpdated("curriculum_cp_tp", id, existing ? "update" : "create");
    if (existing) {
      await markDependentDocumentsStale("tp", id, "Tujuan Pembelajaran (TP) diperbarui.");
    }
    return record;
  }

  async function deleteCurriculumItem(id) {
    await ensureReady();
    const existing = await idbGet(STORES.curriculum_cp_tp, id);
    await idbDelete(STORES.curriculum_cp_tp, id);
    emitDataUpdated("curriculum_cp_tp", id, "delete");
    if (existing) {
      await markDependentDocumentsStale(existing.item_type || "tp", id, "Item kurikulum dihapus.");
    }
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* DOKUMEN & SNAPSHOT (MAKS 10 KERJA + 1 PERMANEN LOCKED)              */
  /* ------------------------------------------------------------------ */

  async function getDocuments(filter = {}) {
    await ensureReady();
    const list = await idbGetAll(STORES.documents);
    return list
      .filter((d) => {
        if (filter.doc_type && d.doc_type !== filter.doc_type) return false;
        if (filter.class_id && d.class_id !== filter.class_id) return false;
        if (filter.subject_id && d.subject_id !== filter.subject_id) return false;
        if (filter.semester_id && d.semester_id !== filter.semester_id) return false;
        if (filter.tp_id && d.tp_id !== filter.tp_id) return false;
        if (filter.status && d.status !== filter.status) return false;
        if (filter.is_stale !== undefined && Boolean(d.is_stale) !== Boolean(filter.is_stale)) return false;
        return true;
      })
      .sort((a, b) => new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime());
  }

  async function getDocumentById(id) {
    await ensureReady();
    if (!id) return null;
    return idbGet(STORES.documents, id);
  }

  async function getModuleByTP(tpId) {
    await ensureReady();
    if (!tpId) return null;
    const docs = await getDocuments({ doc_type: "modul_ajar", tp_id: tpId });
    return docs[0] || null;
  }

  async function getDocumentSnapshots(docId) {
    await ensureReady();
    if (!docId) return [];
    const list = await idbGetAll(STORES.document_snapshots);
    return list
      .filter((s) => s.doc_id === docId)
      .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
  }

  async function pruneSnapshots(docId) {
    const snaps = await getDocumentSnapshots(docId);
    const working = snaps.filter((s) => s.snapshot_type !== "permanent");
    const permanent = snaps.filter((s) => s.snapshot_type === "permanent");

    if (working.length > MAX_WORKING_SNAPSHOTS) {
      const toDelete = working.slice(MAX_WORKING_SNAPSHOTS);
      for (const s of toDelete) {
        await idbDelete(STORES.document_snapshots, s.id);
      }
    }
    if (permanent.length > 1) {
      const toDelete = permanent.slice(1);
      for (const s of toDelete) {
        await idbDelete(STORES.document_snapshots, s.id);
      }
    }
  }

  async function saveDocument(doc = {}, snapshotMeta = null) {
    await ensureReady();
    const id = String(doc.id || generateId("doc"));
    const existing = await idbGet(STORES.documents, id);
    const prevStatus = existing ? normalizeDocStatus(existing.status) : null;
    const nextStatus = normalizeDocStatus(doc.status || existing?.status || "draft");

    const record = {
      ...existing,
      id,
      doc_type: String(doc.doc_type || existing?.doc_type || "modul_ajar"),
      title: cleanText(doc.title ?? existing?.title),
      status: nextStatus,
      is_stale: doc.is_stale !== undefined ? Boolean(doc.is_stale) : Boolean(existing?.is_stale),
      stale_reason: doc.stale_reason !== undefined ? cleanText(doc.stale_reason) : cleanText(existing?.stale_reason),
      academic_year_id: String(doc.academic_year_id ?? existing?.academic_year_id ?? ""),
      semester_id: String(doc.semester_id ?? existing?.semester_id ?? ""),
      class_id: String(doc.class_id ?? existing?.class_id ?? ""),
      subject_id: String(doc.subject_id ?? existing?.subject_id ?? ""),
      cp_id: String(doc.cp_id ?? existing?.cp_id ?? ""),
      tp_id: String(doc.tp_id ?? existing?.tp_id ?? ""),
      modul_id: String(doc.modul_id ?? existing?.modul_id ?? (doc.doc_type === "modul_ajar" ? id : "")),
      assessment_id: String(doc.assessment_id ?? existing?.assessment_id ?? (doc.doc_type === "asesmen" ? id : "")),
      metadata: deepClone(doc.metadata ?? existing?.metadata ?? {}),
      data: deepClone(doc.data ?? existing?.data ?? {}),
      created_at: existing?.created_at || nowISO(),
      updated_at: nowISO()
    };

    await idbPut(STORES.documents, record);

    if (snapshotMeta && typeof snapshotMeta === "object") {
      await idbPut(STORES.document_snapshots, {
        id: generateId("snap"),
        doc_id: id,
        snapshot_type: LOCKED_DOC_STATUSES.has(nextStatus) ? "permanent" : "working",
        section_key: String(snapshotMeta.section_key || ""),
        summary: String(snapshotMeta.summary || "Perubahan disimpan"),
        data: deepClone(snapshotMeta.data !== undefined ? snapshotMeta.data : record.data),
        created_at: nowISO()
      });
      await pruneSnapshots(id);
    } else if (LOCKED_DOC_STATUSES.has(nextStatus) && prevStatus !== nextStatus) {
      await idbPut(STORES.document_snapshots, {
        id: generateId("snap"),
        doc_id: id,
        snapshot_type: "permanent",
        section_key: "full_document",
        summary: `Snapshot permanen saat status ${nextStatus}`,
        data: deepClone(record.data),
        created_at: nowISO()
      });
      await pruneSnapshots(id);
    }

    emitDataUpdated("documents", id, existing ? "update" : "create");
    if (prevStatus !== nextStatus) {
      emitDocStatusChanged(id, record.doc_type, nextStatus);
    }
    return record;
  }

  async function deleteDocument(id) {
    await ensureReady();
    const existing = await idbGet(STORES.documents, id);
    await idbDelete(STORES.documents, id);
    const snaps = await getDocumentSnapshots(id);
    for (const s of snaps) {
      await idbDelete(STORES.document_snapshots, s.id);
    }
    emitDataUpdated("documents", id, "delete");
    if (existing) {
      await markDependentDocumentsStale(existing.doc_type || "document", id, "Dokumen induk dihapus.");
    }
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* STALE TRACKING & DEPENDENCY                                         */
  /* ------------------------------------------------------------------ */

  async function markDependentDocumentsStale(parentType, parentId, reason = "") {
    await ensureReady();
    if (!parentType || !parentId) return [];

    const allDocs = await idbGetAll(STORES.documents);
    const allDeps = await idbGetAll(STORES.document_dependencies);
    const linkedIds = new Set(
      allDeps
        .filter((d) => d.parent_type === parentType && d.parent_id === parentId)
        .map((d) => d.child_doc_id)
    );

    const affected = [];
    for (const doc of allDocs) {
      const status = normalizeDocStatus(doc.status);
      if (LOCKED_DOC_STATUSES.has(status)) continue;
      if (!STALE_ELIGIBLE_STATUSES.has(status)) continue;

      const directMatch =
        (parentType === "class" && doc.class_id === parentId) ||
        (parentType === "subject" && doc.subject_id === parentId) ||
        (parentType === "cp" && doc.cp_id === parentId) ||
        (parentType === "tp" && doc.tp_id === parentId) ||
        (parentType === "modul_ajar" && doc.modul_id === parentId && doc.id !== parentId) ||
        linkedIds.has(doc.id);

      if (directMatch && !doc.is_stale) {
        doc.is_stale = true;
        doc.stale_reason = cleanText(reason || `Perubahan pada ${parentType}`);
        doc.updated_at = nowISO();
        await idbPut(STORES.documents, doc);
        affected.push(doc.id);
        emitDataUpdated("documents", doc.id, "update");
      }
    }
    return affected;
  }

  /* ------------------------------------------------------------------ */
  /* ABSENSI (RINGKASAN TANPA NAMA MURID)                                */
  /* ------------------------------------------------------------------ */

  async function getAttendanceByClassDate(classId, date) {
    await ensureReady();
    if (!classId || !date) return [];
    const list = await idbGetAll(STORES.attendance_records);
    return list.filter((r) => r.class_id === classId && r.date === date);
  }

  async function getAttendanceByClassMonth(classId, yearMonth) {
    await ensureReady();
    if (!classId || !yearMonth) return [];
    const prefix = String(yearMonth).slice(0, 7);
    const list = await idbGetAll(STORES.attendance_records);
    return list.filter((r) => r.class_id === classId && String(r.date || "").startsWith(prefix));
  }

  async function saveAttendanceRecord(rec = {}) {
    await ensureReady();
    const classId = String(rec.class_id || "");
    const date = String(rec.date || "");
    const studentId = String(rec.student_id || "");
    const id = String(rec.id || `att_${classId}_${date}_${studentId}`);
    const existing = await idbGet(STORES.attendance_records, id);
    const status = ["H", "S", "I", "A"].includes(rec.status) ? rec.status : "H";

    const record = {
      ...existing,
      id,
      class_id: classId,
      date,
      student_id: studentId,
      status,
      note: cleanText(rec.note),
      updated_at: nowISO()
    };
    await idbPut(STORES.attendance_records, record);
    emitDataUpdated("attendance_records", id, existing ? "update" : "create");
    return record;
  }

  async function getAttendanceSummaryByDate(classId, date) {
    const records = await getAttendanceByClassDate(classId, date);
    const summary = { H: 0, S: 0, I: 0, A: 0, total: 0 };
    for (const r of records) {
      if (r.status === "H") summary.H += 1;
      else if (r.status === "S") summary.S += 1;
      else if (r.status === "I") summary.I += 1;
      else if (r.status === "A") summary.A += 1;
    }
    summary.total = summary.H + summary.S + summary.I + summary.A;
    return summary;
  }

  /* ------------------------------------------------------------------ */
  /* JURNAL HARIAN                                                       */
  /* ------------------------------------------------------------------ */

  async function getJournalEntries(filter = {}) {
    await ensureReady();
    const list = await idbGetAll(STORES.journal_entries);
    return list
      .filter((e) => {
        if (filter.class_id && e.class_id !== filter.class_id) return false;
        if (filter.subject_id && e.subject_id !== filter.subject_id) return false;
        if (filter.date && e.date !== filter.date) return false;
        if (filter.tp_id && e.tp_id !== filter.tp_id) return false;
        return true;
      })
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  }

  async function saveJournalEntry(entry = {}) {
    await ensureReady();
    const id = String(entry.id || generateId("jrn"));
    const existing = await idbGet(STORES.journal_entries, id);
    const record = {
      ...existing,
      id,
      class_id: String(entry.class_id || existing?.class_id || ""),
      subject_id: String(entry.subject_id || existing?.subject_id || ""),
      tp_id: String(entry.tp_id || existing?.tp_id || ""),
      modul_id: String(entry.modul_id || existing?.modul_id || ""),
      date: cleanText(entry.date),
      topic: cleanText(entry.topic),
      activities: cleanText(entry.activities),
      reflection: cleanText(entry.reflection),
      follow_up: cleanText(entry.follow_up),
      status: entry.status === "confirmed" ? "confirmed" : "draft",
      attendance_summary: entry.attendance_summary || existing?.attendance_summary || null,
      attachment_ids: Array.isArray(entry.attachment_ids) ? entry.attachment_ids : existing?.attachment_ids || [],
      created_at: existing?.created_at || nowISO(),
      updated_at: nowISO()
    };
    await idbPut(STORES.journal_entries, record);
    emitDataUpdated("journal_entries", id, existing ? "update" : "create");
    return record;
  }

  async function deleteJournalEntry(id) {
    await ensureReady();
    await idbDelete(STORES.journal_entries, id);
    emitDataUpdated("journal_entries", id, "delete");
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* NILAI ASESMEN                                                       */
  /* ------------------------------------------------------------------ */

  async function getAssessmentScores(assessmentDocId) {
    await ensureReady();
    if (!assessmentDocId) return [];
    const list = await idbGetAll(STORES.assessment_scores);
    return list.filter((s) => s.assessment_id === assessmentDocId);
  }

  async function saveAssessmentScores(assessmentDocId, records = []) {
    await ensureReady();
    if (!assessmentDocId || !Array.isArray(records)) return [];
    const toSave = records.map((r) => ({
      id: String(r.id || `scr_${assessmentDocId}_${r.student_id || generateId("s")}`),
      assessment_id: String(assessmentDocId),
      student_id: String(r.student_id || ""),
      raw_score: Number(r.raw_score) || 0,
      max_score: Number(r.max_score) || 100,
      final_score: Number(r.final_score) || 0,
      item_scores: deepClone(r.item_scores || {}),
      note: cleanText(r.note),
      updated_at: nowISO()
    }));
    await idbPutMany(STORES.assessment_scores, toSave);
    emitDataUpdated("assessment_scores", assessmentDocId, "update");
    return toSave;
  }

  /* ------------------------------------------------------------------ */
  /* LAMPIRAN (FOTO TERKOMPRESI / FILE)                                  */
  /* ------------------------------------------------------------------ */

  async function saveAttachment(att = {}) {
    await ensureReady();
    const id = String(att.id || generateId("att"));
    const record = {
      id,
      owner_type: cleanText(att.owner_type),
      owner_id: cleanText(att.owner_id),
      mime_type: cleanText(att.mime_type || "image/jpeg"),
      filename: cleanText(att.filename),
      data_url: String(att.data_url || ""),
      size_bytes: Number(att.size_bytes) || 0,
      created_at: nowISO()
    };
    await idbPut(STORES.attachments, record);
    emitDataUpdated("attachments", id, "create");
    return record;
  }

  async function getAttachment(id) {
    await ensureReady();
    if (!id) return null;
    return idbGet(STORES.attachments, id);
  }

  async function deleteAttachment(id) {
    await ensureReady();
    await idbDelete(STORES.attachments, id);
    emitDataUpdated("attachments", id, "delete");
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* DATA CONTOH (1 TAHUN AJARAN KANONIK, 1 PROFIL GURU KELAS, 10 MURID) */
  /* ------------------------------------------------------------------ */

  async function loadSampleData() {
    await ensureReady();
    const yearLabel = normalizeYearLabel("2026/2027");
    const year = await saveAcademicYear({ label: yearLabel, is_active: true });
    const sem = await saveSemester({
      academic_year_id: year.id,
      label: "Ganjil",
      semester_number: 1,
      is_active: true
    });

    const classId = "cls_sample_5a";
    const sampleProfileId = "prof_sample_guru_kelas";

    await saveProfile({
      id: sampleProfileId,
      name: "Guru Contoh",
      teaching_mode: "guru_kelas",
      homeroom_class_id: classId,
      is_active: true
    });

    const subjectRecords = [
      { id: "subj_sample_ipas", class_id: "", code: "IPAS", name: "IPAS", jp_per_week: 5, is_sample: true },
      { id: "subj_sample_mtk", class_id: "", code: "MTK", name: "Matematika", jp_per_week: 5, is_sample: true },
      { id: "subj_sample_bind", class_id: "", code: "BIN", name: "Bahasa Indonesia", jp_per_week: 6, is_sample: true }
    ];
    for (const s of subjectRecords) {
      await saveSubject(s);
    }

    await saveClassWithSubjects(
      {
        id: classId,
        academic_year_id: year.id,
        name: "Kelas Contoh 5A",
        fase: "Fase C",
        grade_level: "5",
        is_sample: true
      },
      subjectRecords.map((s) => s.id),
      year.id,
      sem.id,
      sampleProfileId
    );

    const cpIpas = await saveCP({
      id: "cp_sample_ipas_1",
      subject_id: "subj_sample_ipas",
      semester_id: sem.id,
      code: "CP-IPAS-C",
      element: "Pemahaman IPAS",
      description: "Peserta didik melakukan simulasi dengan menggunakan gambar/bagan/alat/media sederhana tentang sistem organ tubuh manusia.",
      is_sample: true
    });

    const tps = [
      { id: "tp_sample_1", cp_id: cpIpas.id, subject_id: "subj_sample_ipas", semester_id: sem.id, code: "TP.IPAS.1", title: "Organ Pernapasan Manusia", description: "Mengidentifikasi organ pernapasan manusia dan fungsinya.", jp_allocation: 3, is_sample: true },
      { id: "tp_sample_2", cp_id: cpIpas.id, subject_id: "subj_sample_ipas", semester_id: sem.id, code: "TP.IPAS.2", title: "Menjaga Kesehatan Paru-paru", description: "Menjelaskan gangguan pernapasan dan cara pencegahannya.", jp_allocation: 3, is_sample: true },
      { id: "tp_sample_3", cp_id: "", subject_id: "subj_sample_mtk", semester_id: sem.id, code: "TP.MTK.1", title: "Pecahan Senilai", description: "Menentukan pecahan senilai menggunakan model visual.", jp_allocation: 4, is_sample: true },
      { id: "tp_sample_4", cp_id: "", subject_id: "subj_sample_mtk", semester_id: sem.id, code: "TP.MTK.2", title: "Operasi Penjumlahan Pecahan", description: "Menyelesaikan penjumlahan pecahan berpenyebut berbeda.", jp_allocation: 4, is_sample: true },
      { id: "tp_sample_5", cp_id: "", subject_id: "subj_sample_bind", semester_id: sem.id, code: "TP.BIN.1", title: "Ide Pokok Teks Eksplanasi", description: "Menemukan ide pokok dan informasi penting dari teks bacaan.", jp_allocation: 4, is_sample: true }
    ];
    for (const tp of tps) await saveTP(tp);

    const sampleNames = [
      ["Adi Pratama", "L"],
      ["Aisyah Rahma", "P"],
      ["Bima Saputra", "L"],
      ["Citra Lestari", "P"],
      ["Damar Wijaya", "L"],
      ["Farel Nugroho", "L"],
      ["Gita Maharani", "P"],
      ["Hana Salsabila", "P"],
      ["Raka Kurniawan", "L"],
      ["Sinta Dewi", "P"]
    ];
    await bulkImportStudents(
      classId,
      sampleNames.map(([name, gender], idx) => ({
        id: `stu_sample_${idx + 1}`,
        absen_no: idx + 1,
        name,
        gender,
        is_active: true,
        is_sample: true
      }))
    );

    await setActiveProfile(sampleProfileId);
    await setActiveContext({
      active_profile_id: sampleProfileId,
      academic_year_id: year.id,
      semester_id: sem.id,
      class_id: classId,
      subject_id: "subj_sample_ipas"
    });

    return { class_id: classId, subjects_count: 3, tps_count: 5, students_count: 10 };
  }

  async function clearSampleData() {
    await ensureReady();
    const targetStores = [
      STORES.teaching_assignments,
      STORES.classes,
      STORES.subjects,
      STORES.curriculum_cp_tp,
      STORES.students
    ];
    for (const storeName of targetStores) {
      const list = await idbGetAll(storeName);
      for (const item of list) {
        if (item && item.is_sample === true) {
          await idbDelete(storeName, item.id);
        }
      }
    }
    const sampleProf = await idbGet(STORES.teacher_profiles, "prof_sample_guru_kelas");
    if (sampleProf) await idbDelete(STORES.teacher_profiles, "prof_sample_guru_kelas");
    await getValidActiveContext();
    emitDataUpdated("sample_data", null, "delete");
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* EKSPOR & IMPOR BACKUP PENUH                                         */
  /* ------------------------------------------------------------------ */

  async function exportAllBackup() {
    await ensureReady();
    const payload = {
      app: "MejaGuru",
      db_name: DB_NAME,
      db_version: DB_VERSION,
      exported_at: nowISO(),
      stores: {}
    };
    for (const storeName of Object.values(STORES)) {
      payload.stores[storeName] = await idbGetAll(storeName);
    }
    return payload;
  }

  async function importAllBackup(jsonObj) {
    await ensureReady();
    if (!jsonObj || typeof jsonObj !== "object" || !jsonObj.stores || typeof jsonObj.stores !== "object") {
      throw new Error("Format backup tidak valid.");
    }
    for (const storeName of Object.values(STORES)) {
      const rows = jsonObj.stores[storeName];
      if (!Array.isArray(rows)) continue;
      await idbClear(storeName);
      await idbPutMany(storeName, rows);
    }
    await idbDelete(STORES.settings, DEDUP_FLAG_KEY);
    await deduplicateMasterData();
    const ctx = await getValidActiveContext();
    emitDataUpdated("all", null, "update");
    emitContextChanged(ctx);
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* EKSPOS GLOBAL                                                       */
  /* ------------------------------------------------------------------ */

  global.AppStore = Object.freeze({
    DB_NAME,
    DB_VERSION,
    STORES,
    normalizeYearLabel,
    buildYearId,
    buildSemesterId,
    init,
    deduplicateMasterData,
    getActiveContext,
    setActiveContext,
    getValidActiveContext,
    getProfiles,
    saveProfile,
    setActiveProfile,
    getTeacherProfile,
    getSchool,
    saveProfileAndSchool,
    getAcademicYears,
    getSemesters,
    saveAcademicYear,
    saveSemester,
    getAssignments,
    upsertAssignment,
    getClasses,
    saveClass,
    saveClassWithSubjects,
    deleteClass,
    getSubjects,
    getSubjectsByClass,
    getClassesBySubject,
    saveSubject,
    saveSubjectWithClasses,
    deleteSubject,
    getStudentsByClass,
    saveStudent,
    bulkImportStudents,
    deleteStudent,
    getCalendarEvents,
    saveCalendarEvent,
    deleteCalendarEvent,
    getSchedules,
    saveSchedule,
    deleteSchedule,
    getCPsBySubject,
    getTPsBySubject,
    saveCP,
    saveTP,
    deleteCurriculumItem,
    getDocuments,
    getDocumentById,
    saveDocument,
    deleteDocument,
    getModuleByTP,
    getDocumentSnapshots,
    getAttendanceByClassDate,
    getAttendanceByClassMonth,
    saveAttendanceRecord,
    getAttendanceSummaryByDate,
    getJournalEntries,
    saveJournalEntry,
    deleteJournalEntry,
    getAssessmentScores,
    saveAssessmentScores,
    saveAttachment,
    getAttachment,
    deleteAttachment,
    markDependentDocumentsStale,
    loadSampleData,
    clearSampleData,
    exportAllBackup,
    importAllBackup
  });
})(typeof window !== "undefined" ? window : globalThis);
