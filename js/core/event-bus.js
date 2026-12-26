/**
 * MejaGuru — Event Bus Ringan Berbasis CustomEvent
 * File: js/core/event-bus.js
 * Global: window.EventBus
 *
 * Pub/sub tanpa library eksternal dengan dukungan `ownerKey` untuk mencegah
 * duplikasi listener saat komponen UI dirender ulang.
 */
(function (global) {
  "use strict";

  const EVENTS = Object.freeze({
    READY: "mejaguru:ready",
    CONTEXT_CHANGED: "mejaguru:context-changed",
    DATA_UPDATED: "mejaguru:data-updated",
    DOC_STATUS_CHANGED: "mejaguru:doc-status-changed"
  });

  // Target DOM internal untuk dispatch CustomEvent tanpa mengotori listener global
  const target = new EventTarget();

  /**
   * Registry listener internal:
   * Map<eventName, Array<{ handler: Function, wrapped: Function, ownerKey: string | null }>>
   */
  const registry = new Map();

  function getBucket(eventName) {
    if (!registry.has(eventName)) {
      registry.set(eventName, []);
    }
    return registry.get(eventName);
  }

  /**
   * Mendaftarkan listener event.
   * Jika `ownerKey` diberikan dan sudah ada listener dengan `ownerKey` yang sama
   * pada `eventName` tersebut, listener lama akan otomatis dilepas dan diganti.
   *
   * @param {string} eventName - Nama event (disarankan dari EventBus.EVENTS)
   * @param {Function} handler - Callback `(payload, event) => void`
   * @param {string} [ownerKey] - Identitas unik pemilik listener (mis. "ui-shell:nav")
   * @returns {Function} Fungsi unsubscribe
   */
  function on(eventName, handler, ownerKey = null) {
    if (typeof eventName !== "string" || !eventName.trim()) {
      throw new TypeError("EventBus.on: eventName harus berupa string tidak kosong.");
    }
    if (typeof handler !== "function") {
      throw new TypeError("EventBus.on: handler harus berupa fungsi.");
    }

    const bucket = getBucket(eventName);

    // Ganti listener lama bila ownerKey sama agar tidak terjadi duplikasi saat re-render
    if (ownerKey !== null && ownerKey !== undefined && String(ownerKey).trim() !== "") {
      off(eventName, String(ownerKey));
    }

    const normalizedOwner =
      ownerKey !== null && ownerKey !== undefined && String(ownerKey).trim() !== ""
        ? String(ownerKey)
        : null;

    const wrapped = (evt) => {
      try {
        handler(evt && evt.detail !== undefined ? evt.detail : null, evt);
      } catch (err) {
        console.error(`[EventBus] Error pada handler event "${eventName}"${normalizedOwner ? ` (owner: ${normalizedOwner})` : ""}:`, err);
      }
    };

    const entry = {
      handler,
      wrapped,
      ownerKey: normalizedOwner
    };

    bucket.push(entry);
    target.addEventListener(eventName, wrapped);

    return () => {
      off(eventName, normalizedOwner || handler);
    };
  }

  /**
   * Melepas listener berdasarkan fungsi `handler` atau string `ownerKey`.
   *
   * @param {string} eventName - Nama event
   * @param {Function|string} handlerOrOwnerKey - Referensi fungsi handler atau ownerKey
   * @returns {number} Jumlah listener yang dilepas
   */
  function off(eventName, handlerOrOwnerKey) {
    if (!registry.has(eventName)) return 0;
    const bucket = registry.get(eventName);
    let removed = 0;

    for (let i = bucket.length - 1; i >= 0; i -= 1) {
      const entry = bucket[i];
      const matchHandler = typeof handlerOrOwnerKey === "function" && entry.handler === handlerOrOwnerKey;
      const matchOwner = typeof handlerOrOwnerKey === "string" && entry.ownerKey === handlerOrOwnerKey;

      if (matchHandler || matchOwner) {
        target.removeEventListener(eventName, entry.wrapped);
        bucket.splice(i, 1);
        removed += 1;
      }
    }

    if (bucket.length === 0) {
      registry.delete(eventName);
    }

    return removed;
  }

  /**
   * Memancarkan event berbasis CustomEvent.
   *
   * @param {string} eventName - Nama event
   * @param {any} [payload] - Data detail event
   */
  function emit(eventName, payload = null) {
    if (typeof eventName !== "string" || !eventName.trim()) {
      throw new TypeError("EventBus.emit: eventName harus berupa string tidak kosong.");
    }
    const event = new CustomEvent(eventName, {
      detail: payload,
      bubbles: false,
      cancelable: false
    });
    target.dispatchEvent(event);
  }

  /**
   * Utilitas diagnostik: melihat jumlah listener aktif per event.
   * @param {string} [eventName]
   * @returns {number|Record<string, number>}
   */
  function listenerCount(eventName) {
    if (eventName) {
      return registry.has(eventName) ? registry.get(eventName).length : 0;
    }
    const summary = {};
    registry.forEach((bucket, name) => {
      summary[name] = bucket.length;
    });
    return summary;
  }

  global.EventBus = Object.freeze({
    EVENTS,
    on,
    off,
    emit,
    listenerCount
  });
})(typeof window !== "undefined" ? window : globalThis);
