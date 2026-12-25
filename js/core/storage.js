/**
 * MejaGuru — Core Storage Adapter (IndexedDB: mejaguru_db_v2)
 * Menyediakan antarmuka asinkron relasional untuk seluruh modul MejaGuru.
 * 100% lokal di perangkat pengguna (tanpa mengirim data murid ke server).
 */
(() => {
  "use strict";

  const DB_NAME = "mejaguru_db_v2";
  const DB_VERSION = 1;

  /**
   * Skema Object Store & Index untuk mejaguru_db_v2
   * keyPath: primary key masing-masing tabel
   */
  const STORE_SCHEMAS = {
    settings: { keyPath: "key", indexes: [] },
    teacher_profiles: {
      keyPath: "id",
      indexes: [
        { name: "by_role", keyPath: "role", unique: false },
        { name: "by_school", keyPath: "school_id", unique: false }
      ]
    },
    schools: {
      keyPath: "id",
      indexes: [{ name: "by_name", keyPath: "name", unique: false }]
    },
    academic_years: {
      keyPath: "id",
      indexes: [{ name: "by_active", keyPath: "is_active", unique: false }]
    },
    semesters: {
      keyPath: "id",
      indexes: [
        { name: "by_academic_year", keyPath: "academic_year_id", unique: false },
        { name: "by_active", keyPath: "is_active", unique: false }
      ]
    },
    classes: {
      keyPath: "id",
      indexes: [
        { name: "by_academic_year", keyPath: "academic_year_id", unique: false },
        { name: "by_name", keyPath: "name", unique: false }
      ]
    },
    subjects: {
      keyPath: "id",
      indexes: [
        { name: "by_code", keyPath: "code", unique: false },
        { name: "by_name", keyPath: "name", unique: false }
      ]
    },
    students: {
      keyPath: "id",
      indexes: [
        { name: "by_class", keyPath: "class_id", unique: false },
        { name: "by_active", keyPath: "is_active", unique: false },
        { name: "by_name", keyPath: "name", unique: false }
      ]
    },
    academic_calendar_events: {
      keyPath: "id",
      indexes: [
        { name: "by_academic_year", keyPath: "academic_year_id", unique: false },
        { name: "by_semester", keyPath: "semester_id", unique: false },
        { name: "by_date", keyPath: "start_date", unique: false }
      ]
    },
    schedules: {
      keyPath: "id",
      indexes: [
        { name: "by_class", keyPath: "class_id", unique: false },
        { name: "by_subject", keyPath: "subject_id", unique: false },
        { name: "by_day", keyPath: "day_of_week", unique: false }
      ]
    },
    curriculum_cp_tp: {
      keyPath: "id",
      indexes: [
        { name: "by_subject", keyPath: "subject_id", unique: false },
        { name: "by_class", keyPath: "class_id", unique: false },
        { name: "by_semester", keyPath: "semester_id", unique: false },
        { name: "by_code", keyPath: "code", unique: false }
      ]
    },
    documents: {
      keyPath: "id",
      indexes: [
        { name: "by_type", keyPath: "doc_type", unique: false },
        { name: "by_status", keyPath: "status", unique: false },
        { name: "by_class", keyPath: "class_id", unique: false },
        { name: "by_subject", keyPath: "subject_id", unique: false },
        { name: "by_updated_at", keyPath: "updated_at", unique: false }
      ]
    },
    document_snapshots: {
      keyPath: "id",
      indexes: [
        { name: "by_document", keyPath: "document_id", unique: false },
        { name: "by_created_at", keyPath: "created_at", unique: false }
      ]
    },
    document_dependencies: {
      keyPath: "id",
      indexes: [
        { name: "by_source", keyPath: "source_id", unique: false },
        { name: "by_target", keyPath: "target_id", unique: false },
        { name: "by_type", keyPath: "relation_type", unique: false }
      ]
    },
    journal_entries: {
      keyPath: "id",
      indexes: [
        { name: "by_date", keyPath: "date", unique: false },
        { name: "by_class", keyPath: "class_id", unique: false },
        { name: "by_subject", keyPath: "subject_id", unique: false },
        { name: "by_tp", keyPath: "tp_id", unique: false }
      ]
    },
    attendance_records: {
      keyPath: "id",
      indexes: [
        { name: "by_class_date", keyPath: ["class_id", "date"], unique: false },
        { name: "by_student", keyPath: "student_id", unique: false },
        { name: "by_date", keyPath: "date", unique: false }
      ]
    },
    assessment_scores: {
      keyPath: "id",
      indexes: [
        { name: "by_class", keyPath: "class_id", unique: false },
        { name: "by_subject", keyPath: "subject_id", unique: false },
        { name: "by_student", keyPath: "student_id", unique: false },
        { name: "by_document", keyPath: "document_id", unique: false }
      ]
    },
    attachments: {
      keyPath: "id",
      indexes: [
        { name: "by_owner", keyPath: ["owner_type", "owner_id"], unique: false },
        { name: "by_created_at", keyPath: "created_at", unique: false }
      ]
    }
  };

  const STORE_NAMES = Object.keys(STORE_SCHEMAS);

  let dbInstance = null;
  let openPromise = null;

  function ensureStoreExists(storeName) {
    if (!STORE_SCHEMAS[storeName]) {
      throw new Error(`Object store tidak dikenal: "${storeName}"`);
    }
  }

  function generateId(prefix = "rec") {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return `${prefix}_${window.crypto.randomUUID().slice(0, 12)}`;
    }
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  }

  /**
   * Membuka koneksi IndexedDB mejaguru_db_v2 (singleton promise)
   */
  function openDB() {
    if (dbInstance) return Promise.resolve(dbInstance);
    if (openPromise) return openPromise;

    openPromise = new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        reject(new Error("Browser ini tidak mendukung IndexedDB."));
        return;
      }

      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        const tx = event.target.transaction;

        for (const [storeName, schema] of Object.entries(STORE_SCHEMAS)) {
          let store;
          if (!db.objectStoreNames.contains(storeName)) {
            store = db.createObjectStore(storeName, { keyPath: schema.keyPath });
          } else {
            store = tx.objectStore(storeName);
          }

          for (const idx of schema.indexes || []) {
            if (!store.indexNames.contains(idx.name)) {
              store.createIndex(idx.name, idx.keyPath, { unique: Boolean(idx.unique) });
            }
          }
        }
      };

      request.onsuccess = (event) => {
        dbInstance = event.target.result;
        dbInstance.onversionchange = () => {
          dbInstance.close();
          dbInstance = null;
          openPromise = null;
        };
        resolve(dbInstance);
      };

      request.onerror = (event) => {
        openPromise = null;
        reject(event.target.error || new Error("Gagal membuka IndexedDB mejaguru_db_v2."));
      };

      request.onblocked = () => {
        console.warn("IndexedDB mejaguru_db_v2 sedang diblokir tab lain.");
      };
    });

    return openPromise;
  }

  function wrapRequest(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("Operasi IndexedDB gagal."));
    });
  }

  function waitTransaction(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error("Transaksi IndexedDB gagal."));
      tx.onabort = () => reject(tx.error || new Error("Transaksi IndexedDB dibatalkan."));
    });
  }

  /**
   * Operasi CRUD Standar
   */
  async function get(storeName, key) {
    ensureStoreExists(storeName);
    const db = await openDB();
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    return wrapRequest(store.get(key));
  }

  async function getAll(storeName) {
    ensureStoreExists(storeName);
    const db = await openDB();
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    return (await wrapRequest(store.getAll())) || [];
  }

  async function getByIndex(storeName, indexName, query) {
    ensureStoreExists(storeName);
    const db = await openDB();
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    const index = store.index(indexName);
    return (await wrapRequest(index.getAll(query))) || [];
  }

  async function put(storeName, record) {
    ensureStoreExists(storeName);
    if (!record || typeof record !== "object") {
      throw new Error(`Record untuk "${storeName}" harus berupa objek.`);
    }
    const keyPath = STORE_SCHEMAS[storeName].keyPath;
    const payload = { ...record };
    if (keyPath === "id" && !payload.id) {
      payload.id = generateId(storeName.slice(0, 4));
    }
    const now = new Date().toISOString();
    if (!payload.created_at && keyPath === "id") {
      payload.created_at = now;
    }
    if (keyPath === "id") {
      payload.updated_at = now;
    }

    const db = await openDB();
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    const key = await wrapRequest(store.put(payload));
    await waitTransaction(tx);
    return { key, record: payload };
  }

  async function bulkPut(storeName, records) {
    ensureStoreExists(storeName);
    if (!Array.isArray(records) || records.length === 0) return 0;

    const keyPath = STORE_SCHEMAS[storeName].keyPath;
    const now = new Date().toISOString();
    const db = await openDB();
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);

    let count = 0;
    for (const raw of records) {
      if (!raw || typeof raw !== "object") continue;
      const payload = { ...raw };
      if (keyPath === "id" && !payload.id) {
        payload.id = generateId(storeName.slice(0, 4));
      }
      if (keyPath === "id" && !payload.created_at) {
        payload.created_at = now;
      }
      if (keyPath === "id" && !payload.updated_at) {
        payload.updated_at = now;
      }
      store.put(payload);
      count += 1;
    }

    await waitTransaction(tx);
    return count;
  }

  async function remove(storeName, key) {
    ensureStoreExists(storeName);
    const db = await openDB();
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    await wrapRequest(store.delete(key));
    await waitTransaction(tx);
    return true;
  }

  async function clear(storeName) {
    ensureStoreExists(storeName);
    const db = await openDB();
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    await wrapRequest(store.clear());
    await waitTransaction(tx);
    return true;
  }

  async function count(storeName) {
    ensureStoreExists(storeName);
    const db = await openDB();
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    return (await wrapRequest(store.count())) || 0;
  }

  /**
   * Helper khusus store `settings` (key-value)
   */
  async function getSetting(key, fallback = null) {
    const rec = await get("settings", key);
    return rec && rec.value !== undefined ? rec.value : fallback;
  }

  async function setSetting(key, value) {
    return put("settings", {
      key: String(key),
      value,
      updated_at: new Date().toISOString()
    });
  }

  /**
   * Statistik jumlah record di seluruh tabel
   */
  async function getStats() {
    const stats = {};
    for (const storeName of STORE_NAMES) {
      stats[storeName] = await count(storeName);
    }
    return stats;
  }

  /**
   * Ekspor seluruh isi IndexedDB ke objek JSON terstruktur
   */
  async function exportBackup() {
    const data = {};
    for (const storeName of STORE_NAMES) {
      data[storeName] = await getAll(storeName);
    }
    return {
      schema: DB_NAME,
      version: DB_VERSION,
      exported_at: new Date().toISOString(),
      data
    };
  }

  /**
   * Impor backup JSON ke IndexedDB (opsional: overwrite/clear terlebih dahulu)
   */
  async function importBackup(backupPayload, { replaceExisting = false } = {}) {
    if (!backupPayload || typeof backupPayload !== "object" || !backupPayload.data) {
      throw new Error("Format file backup tidak valid.");
    }
    const summary = {};
    for (const storeName of STORE_NAMES) {
      const rows = backupPayload.data[storeName];
      if (!Array.isArray(rows)) continue;
      if (replaceExisting) {
        await clear(storeName);
      }
      summary[storeName] = await bulkPut(storeName, rows);
    }
    return summary;
  }

  window.MejaGuruStorage = {
    DB_NAME,
    DB_VERSION,
    STORE_NAMES,
    generateId,
    openDB,
    get,
    getAll,
    getByIndex,
    put,
    bulkPut,
    delete: remove,
    clear,
    count,
    getSetting,
    setSetting,
    getStats,
    exportBackup,
    importBackup
  };
})();
