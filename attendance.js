/**
 * attendance.js — Modul Data Murid, Absensi Harian, Grafik & Ekspor Excel (.xlsx)
 * 100% Client-Side (localStorage only). Tidak pernah mengirim data murid ke API/server AI.
 */
(() => {
  "use strict";

  // =========================================================================
  // 1. KONFIGURASI PENYIMPANAN & ADAPTER PROFIL EKSISTING
  // =========================================================================
  const STORAGE_KEYS = {
    students: "eduplan_students",
    attendance: "eduplan_attendance",
    holidays: "eduplan_attendance_holidays",
    fallbackClasses: "eduplan_attendance_classes",
    lastClassId: "eduplan_attendance_last_class"
  };

  // Kandidat key Profil Guru & Profil Kelas di localStorage aplikasi utama.
  // Akan diverifikasi ulang saat index.html asli dikirimkan.
  const ADAPTER_KEYS = {
    profile: ["eduplan_profile"],
    classes: ["eduplan_classes"]
  };

  const MONTH_NAMES_ID = [
    "Januari", "Februari", "Maret", "April", "Mei", "Juni",
    "Juli", "Agustus", "September", "Oktober", "November", "Desember"
  ];
  const DAY_SHORT_ID = ["Mg", "Sn", "Sl", "Rb", "Km", "Jm", "Sb"];
  const DAY_FULL_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

  const state = {
    activeTab: "daily", // "roster" | "daily" | "recap"
    activeClassId: "",
    selectedDate: getLocalTodayISO(),
    recapMonth: new Date().getMonth(), // 0-11
    recapYear: new Date().getFullYear(),
    rosterSearch: "",
    dailySearch: "",
    summaryChart: null,
    trendChart: null,
    noteDebounceTimers: {},
    toastTimer: null,
    eventsBound: false
  };

  // =========================================================================
  // 2. UTILITAS UMUM & KEAMANAN (LOCAL TIME, ESCAPE HTML, STORAGE)
  // =========================================================================
  function getLocalTodayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function formatDateID(isoDate) {
    const [y, m, d] = String(isoDate || "").split("-").map(Number);
    if (!y || !m || !d) return "-";
    return `${d} ${MONTH_NAMES_ID[m - 1]} ${y}`;
  }

  function formatPercentID(decimal0to1) {
    const val = (Number(decimal0to1) || 0) * 100;
    return `${val.toFixed(1).replace(".", ",")}%`;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function generateId(prefix = "id") {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return `${prefix}_${window.crypto.randomUUID().slice(0, 8)}`;
    }
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      showToast("Gagal menyimpan ke penyimpanan browser (kuota penuh).", "error");
      console.error("localStorage write error:", err);
      return false;
    }
  }

  function showToast(message, type = "info") {
    const el = document.getElementById("attToast");
    if (!el) return;
    el.textContent = message;
    el.className =
      "fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-semibold shadow-lg transition-opacity duration-200 " +
      (type === "error"
        ? "bg-rose-700 text-white"
        : type === "success"
        ? "bg-emerald-700 text-white"
        : "bg-slate-900 text-white");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      el.classList.add("hidden");
    }, 2800);
  }

  function colLetter(n) {
    let s = "";
    let num = n;
    while (num > 0) {
      const rem = (num - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      num = Math.floor((num - 1) / 26);
    }
    return s;
  }

  function getMonthKey(year, monthIdx) {
    return `${year}-${String(monthIdx + 1).padStart(2, "0")}`;
  }

  function getDaysInMonth(year, monthIdx) {
    return new Date(year, monthIdx + 1, 0).getDate();
  }

  function normalizeGender(raw) {
    if (!raw) return "";
    const g = String(raw).trim().toUpperCase();
    if (["L", "LK", "LAKI", "LAKI-LAKI", "PRIA", "M"].includes(g)) return "L";
    if (["P", "PR", "PEREMPUAN", "WANITA", "W", "F"].includes(g)) return "P";
    return "";
  }

  // =========================================================================
  // 3. ADAPTER PROFIL GURU & PROFIL KELAS (READ-ONLY DARI APP UTAMA)
  // =========================================================================
  function getActiveTeacherProfile() {
    let found = null;

    // Prioritas 1: Baca profil aktif langsung dari window.appState (jika tersedia)
    if (window.appState && Array.isArray(window.appState.profiles) && window.appState.profiles.length > 0) {
      const activeId = window.appState.activeProfileId;
      found = window.appState.profiles.find((p) => p && p.id === activeId) || window.appState.profiles[0];
    }

    // Prioritas 2: Baca dari kandidat key localStorage
    if (!found) {
      for (const key of ADAPTER_KEYS.profile) {
        const data = readJSON(key, null);
        if (data && typeof data === "object") {
          found = Array.isArray(data) ? data[0] : data;
          if (found) break;
        }
      }
    }

    // Normalisasi beragam kemungkinan nama properti di Profil Guru
    return {
      satuan_pendidikan: found?.satuan_pendidikan || found?.namaSekolah || found?.schoolName || "Satuan Pendidikan",
      nama_penyusun: found?.nama_penyusun || found?.namaGuru || found?.teacherName || "Wali Kelas",
      nip_penyusun: found?.nip_penyusun || found?.nipGuru || found?.teacherNip || "-",
      nama_kepsek: found?.nama_kepsek || found?.namaKepsek || found?.principalName || "Kepala Sekolah",
      nip_kepsek: found?.nip_kepsek || found?.nipKepsek || found?.principalNip || "-",
      kota: found?.kota || found?.tempat || (found?.tempat_tanggal ? String(found.tempat_tanggal).split(",")[0].trim() : "Jakarta")
    };
  }

  function getAvailableClasses() {
    const normalized = [];
    const seen = new Set();

    const pushClass = (item, requireExplicitLabel = false) => {
      if (!item || typeof item !== "object") return;
      const id = String(item.id || item.class_id || "").trim();
      const explicitLabel = String(
        item.name || item.nama_kelas || item.namaKelas || item.kelas || item.fase_kelas || item.label || ""
      ).trim();
      const label = explicitLabel || (requireExplicitLabel ? "" : id);
      if (!id || !label || seen.has(id)) return;
      seen.add(id);
      normalized.push({
        id,
        name: label,
        fase: String(item.fase || item.fase_kelas || "").trim()
      });
    };

    // Baca dari Profil Kelas aplikasi utama di localStorage
    for (const key of ADAPTER_KEYS.classes) {
      const raw = readJSON(key, null);
      if (Array.isArray(raw)) raw.forEach((item) => pushClass(item, false));
    }

    // Baca kelas dari window.appState.profiles (hanya jika memiliki label kelas eksplisit)
    if (window.appState && Array.isArray(window.appState.profiles)) {
      window.appState.profiles.forEach((item) => pushClass(item, true));
    }

    // Gabungkan dengan kelas tambahan yang dibuat langsung di modul absensi
    const localClasses = readJSON(STORAGE_KEYS.fallbackClasses, []);
    if (Array.isArray(localClasses)) localClasses.forEach((item) => pushClass(item, false));

    // Jika belum ada kelas sama sekali, buat satu kelas default agar langsung siap pakai
    if (normalized.length === 0) {
      const defClass = { id: "kelas_default", name: "Kelas Default", fase: "" };
      writeJSON(STORAGE_KEYS.fallbackClasses, [defClass]);
      return [defClass];
    }
    return normalized;
  }

  // =========================================================================
  // 4. LAPISAN DATA MURID, ABSENSI & LIBUR (LOCALSTORAGE)
  // =========================================================================
  function getAllStudents() {
    const list = readJSON(STORAGE_KEYS.students, []);
    return Array.isArray(list) ? list : [];
  }

  function saveAllStudents(students) {
    return writeJSON(STORAGE_KEYS.students, students);
  }

  function getStudentsByClass(classId, includeInactive = false) {
    return getAllStudents()
      .filter((s) => s.class_id === classId && (includeInactive || s.active !== false))
      .sort((a, b) => {
        const na = Number(a.absen_no) || 99999;
        const nb = Number(b.absen_no) || 99999;
        if (na !== nb) return na - nb;
        return String(a.name || "").localeCompare(String(b.name || ""), "id");
      });
  }

  function getAllAttendance() {
    const obj = readJSON(STORAGE_KEYS.attendance, {});
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
  }

  function saveAllAttendance(att) {
    return writeJSON(STORAGE_KEYS.attendance, att);
  }

  function getHolidaysMap() {
    const obj = readJSON(STORAGE_KEYS.holidays, {});
    return obj && typeof obj === "object" ? obj : {};
  }

  function getHolidaysForMonth(year, monthIdx) {
    const mKey = getMonthKey(year, monthIdx);
    const arr = getHolidaysMap()[mKey];
    return new Set(Array.isArray(arr) ? arr.map(Number).filter((n) => n >= 1 && n <= 31) : []);
  }

  function saveHolidaysForMonth(year, monthIdx, rawText) {
    const mKey = getMonthKey(year, monthIdx);
    const nums = String(rawText || "")
      .split(/[\s,;]+/)
      .map((x) => parseInt(x, 10))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 31);
    const unique = [...new Set(nums)].sort((a, b) => a - b);
    const map = getHolidaysMap();
    map[mKey] = unique;
    writeJSON(STORAGE_KEYS.holidays, map);
    return unique;
  }

  // Pastikan seluruh murid aktif tercatat "H" saat tanggal baru pertama kali diubah
  function ensureDayMap(allAtt, classId, dateStr) {
    if (!allAtt[classId]) allAtt[classId] = {};
    if (!allAtt[classId][dateStr]) {
      allAtt[classId][dateStr] = {};
      const activeStudents = getStudentsByClass(classId, false);
      activeStudents.forEach((st) => {
        allAtt[classId][dateStr][st.id] = { status: "H", note: "" };
      });
    }
    return allAtt[classId][dateStr];
  }

  // =========================================================================
  // 5. FUNGSI HELPER GLOBAL (SIAP DIPANGGIL JURNAL HARIAN GURU)
  // =========================================================================
  function getAttendanceSummaryByDate(classId, dateStr) {
    const activeStudents = getStudentsByClass(classId, false);
    const classAtt = getAllAttendance()[classId] || {};
    const dayMap = classAtt[dateStr] || null;

    let H = 0, S = 0, I = 0, A = 0;
    const absentDetails = [];

    activeStudents.forEach((st) => {
      const rec = dayMap ? dayMap[st.id] : null;
      const status = rec?.status || "H"; // Default Hadir jika belum ada perubahan
      const note = rec?.note || "";
      if (status === "H") H++;
      else if (status === "S") S++;
      else if (status === "I") I++;
      else if (status === "A") A++;

      if (status !== "H") {
        absentDetails.push({
          student_id: st.id,
          absen_no: st.absen_no,
          name: st.name,
          gender: st.gender || "",
          status,
          note
        });
      }
    });

    const totalActive = activeStudents.length;
    const ratio = totalActive > 0 ? H / totalActive : 0;

    return {
      classId,
      date: dateStr,
      recorded: Boolean(dayMap),
      totalActive,
      H, S, I, A,
      percentage: Number((ratio * 100).toFixed(1)),
      percentageFormatted: formatPercentID(ratio),
      absentDetails
    };
  }

  function getMonthlyAttendanceStats(classId, year, monthIdx) {
    const daysInMonth = getDaysInMonth(year, monthIdx);
    const monthPrefix = getMonthKey(year, monthIdx);
    const classAtt = getAllAttendance()[classId] || {};
    const holidaySet = getHolidaysForMonth(year, monthIdx);

    // Sertakan murid aktif + murid nonaktif yang pernah tercatat pada bulan tersebut
    const allClassStudents = getStudentsByClass(classId, true);
    const recordedDays = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${monthPrefix}-${String(d).padStart(2, "0")}`;
      if (classAtt[iso] && Object.keys(classAtt[iso]).length > 0) {
        recordedDays.push(d);
      }
    }

    const students = allClassStudents.filter((st) => {
      if (st.active !== false) return true;
      return recordedDays.some((d) => {
        const iso = `${monthPrefix}-${String(d).padStart(2, "0")}`;
        return Boolean(classAtt[iso]?.[st.id]);
      });
    });

    let totalH = 0, totalS = 0, totalI = 0, totalA = 0;
    const dailyStats = [];

    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${monthPrefix}-${String(d).padStart(2, "0")}`;
      const weekday = new Date(year, monthIdx, d).getDay();
      const isWeekend = weekday === 0 || weekday === 6;
      const isHoliday = isWeekend || holidaySet.has(d);
      const dayMap = classAtt[iso] || null;
      let dH = 0, dS = 0, dI = 0, dA = 0;

      if (dayMap) {
        students.forEach((st) => {
          const stCode = dayMap[st.id]?.status;
          if (stCode === "H") dH++;
          else if (stCode === "S") dS++;
          else if (stCode === "I") dI++;
          else if (stCode === "A") dA++;
        });
      }
      const dTotal = dH + dS + dI + dA;
      dailyStats.push({
        day: d,
        iso,
        weekday,
        dayShort: DAY_SHORT_ID[weekday],
        isWeekend,
        isHoliday,
        recorded: dTotal > 0,
        H: dH, S: dS, I: dI, A: dA,
        total: dTotal,
        pct: dTotal > 0 ? dH / dTotal : 0
      });
    }

    const studentRows = students.map((st, idx) => {
      let sH = 0, sS = 0, sI = 0, sA = 0;
      const days = {};
      for (let d = 1; d <= daysInMonth; d++) {
        const iso = `${monthPrefix}-${String(d).padStart(2, "0")}`;
        const code = classAtt[iso]?.[st.id]?.status || "";
        days[d] = code;
        if (code === "H") sH++;
        else if (code === "S") sS++;
        else if (code === "I") sI++;
        else if (code === "A") sA++;
      }
      const denom = sH + sS + sI + sA;
      totalH += sH; totalS += sS; totalI += sI; totalA += sA;
      return {
        order: idx + 1,
        student: st,
        days,
        H: sH, S: sS, I: sI, A: sA,
        totalRecorded: denom,
        pct: denom > 0 ? sH / denom : 0
      };
    });

    const grandTotal = totalH + totalS + totalI + totalA;
    const countL = students.filter((s) => s.active !== false && s.gender === "L").length;
    const countP = students.filter((s) => s.active !== false && s.gender === "P").length;

    return {
      year,
      monthIdx,
      monthName: MONTH_NAMES_ID[monthIdx],
      daysInMonth,
      effectiveDays: dailyStats.filter((d) => d.recorded).length,
      totalStudentsActive: students.filter((s) => s.active !== false).length,
      countL,
      countP,
      studentRows,
      dailyStats,
      totals: {
        H: totalH, S: totalS, I: totalI, A: totalA,
        grand: grandTotal,
        pct: grandTotal > 0 ? totalH / grandTotal : 0
      }
    };
  }

  // =========================================================================
  // 6. PARSER COPY-PASTE DAFTAR MURID (EXCEL / WHATSAPP)
  // =========================================================================
  function parsePastedRoster(rawText) {
    const lines = String(rawText || "").split(/\r?\n/);
    const results = [];

    lines.forEach((rawLine) => {
      let line = rawLine.trim();
      if (!line) return;

      // Lewati baris header umum jika guru ikut menyalin judul kolom Excel
      if (/^(no\.?\s*[\t,;])?\s*(nama(\s+lengkap|\s+murid|\s+siswa)?|daftar\s+nama)(\s*[\t,;]\s*(l\/p|jk|jenis\s+kelamin))?$/i.test(line)) {
        return;
      }

      let absenNo = null;
      let gender = "";
      let name = "";

      // Pola 1: Berbasis Tab / Titik Koma / Koma (salinan langsung Excel / CSV)
      const sepMatch = line.includes("\t") ? "\t" : line.includes(";") ? ";" : line.includes(",") ? "," : null;
      if (sepMatch) {
        const parts = line.split(sepMatch).map((p) => p.trim()).filter(Boolean);
        if (parts.length >= 2 && /^\d{1,3}\.?$/.test(parts[0])) {
          absenNo = parseInt(parts[0], 10);
          name = parts[1];
          if (parts[2]) gender = normalizeGender(parts[2]);
        } else {
          // Tangani pola gabungan seperti "1. Budi Santoso\tL"
          const leadNum = parts[0].match(/^(\d{1,3})\s*[.\-)\]]\s*(.+)$/);
          if (leadNum) {
            absenNo = parseInt(leadNum[1], 10);
            name = leadNum[2].trim();
          } else {
            name = parts[0];
          }
          if (parts[1]) gender = normalizeGender(parts[1]);
          if (!gender && parts[2]) gender = normalizeGender(parts[2]);
        }
        // Cek gender dalam tanda kurung di akhir kolom nama jika kolom L/P tidak terdeteksi
        if (!gender && name) {
          const parenInCol = name.match(/\(\s*(L|P|Laki-laki|Perempuan|Lk|Pr)\s*\)\s*$/i);
          if (parenInCol) {
            gender = normalizeGender(parenInCol[1]);
            name = name.slice(0, parenInCol.index).trim();
          }
        }
      } else {
        // Pola 2: Daftar WhatsApp (mis. "1. Budi Santoso (L)" atau "2 - Siti Aminah - P")
        const numMatch = line.match(/^(\d{1,3})\s*[.\-)\]]\s*(.+)$/);
        if (numMatch) {
          absenNo = parseInt(numMatch[1], 10);
          line = numMatch[2].trim();
        }
        // Cek gender dalam tanda kurung di akhir: "(L)", "(P)", "(Laki-laki)"
        const parenGender = line.match(/\(\s*(L|P|Laki-laki|Perempuan|Lk|Pr)\s*\)\s*$/i);
        if (parenGender) {
          gender = normalizeGender(parenGender[1]);
          line = line.slice(0, parenGender.index).trim();
        } else {
          // Cek gender setelah tanda strip/spasi di akhir: "Budi - L"
          const trailGender = line.match(/\s[-–|]\s*(L|P|Laki-laki|Perempuan|Lk|Pr)\s*$/i);
          if (trailGender) {
            gender = normalizeGender(trailGender[1]);
            line = line.slice(0, trailGender.index).trim();
          }
        }
        name = line;
      }

      // Bersihkan sisa simbol pembuka/penutup
      name = String(name || "").replace(/\s+/g, " ").replace(/^[-•*\s]+/, "").trim();
      if (!name || name.length < 2) return;

      results.push({ absen_no: absenNo, name, gender });
    });

    return results;
  }

  // =========================================================================
  // 7. RENDERING UI (NAV, TAB 1 ROSTER, TAB 2 DAILY, TAB 3 REKAP)
  // =========================================================================
  function syncClassDropdown() {
    const select = document.getElementById("attClassSelect");
    if (!select) return;
    const classes = getAvailableClasses();
    const savedLast = localStorage.getItem(STORAGE_KEYS.lastClassId);

    if (!state.activeClassId || !classes.some((c) => c.id === state.activeClassId)) {
      state.activeClassId = classes.some((c) => c.id === savedLast) ? savedLast : classes[0].id;
    }

    select.innerHTML = classes
      .map((c) => {
        const label = c.fase && !c.name.includes(c.fase) ? `${c.name} (${c.fase})` : c.name;
        return `<option value="${escapeHtml(c.id)}" ${c.id === state.activeClassId ? "selected" : ""}>${escapeHtml(label)}</option>`;
      })
      .join("");
    localStorage.setItem(STORAGE_KEYS.lastClassId, state.activeClassId);
  }

  function switchTab(tabKey) {
    state.activeTab = tabKey;
    document.querySelectorAll(".att-tab-btn").forEach((btn) => {
      const isActive = btn.dataset.attTab === tabKey;
      btn.className =
        "att-tab-btn px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition " +
        (isActive
          ? "bg-indigo-600 text-white shadow-sm"
          : "bg-slate-100 text-slate-700 hover:bg-slate-200");
      btn.setAttribute("aria-selected", String(isActive));
    });

    document.getElementById("attPanelRoster")?.classList.toggle("hidden", tabKey !== "roster");
    document.getElementById("attPanelDaily")?.classList.toggle("hidden", tabKey !== "daily");
    document.getElementById("attPanelRecap")?.classList.toggle("hidden", tabKey !== "recap");

    renderActiveTab();
  }

  function renderActiveTab() {
    if (state.activeTab === "roster") renderRosterTab();
    else if (state.activeTab === "daily") renderDailyTab();
    else if (state.activeTab === "recap") renderRecapTab();
  }

  // --- TAB 1: RENDER DATA INDUK MURID ---
  function renderRosterTab() {
    const tbody = document.getElementById("attRosterTbody");
    const badge = document.getElementById("attRosterStatsBadge");
    if (!tbody) return;

    const allInClass = getStudentsByClass(state.activeClassId, true);
    const activeCount = allInClass.filter((s) => s.active !== false).length;
    const countL = allInClass.filter((s) => s.active !== false && s.gender === "L").length;
    const countP = allInClass.filter((s) => s.active !== false && s.gender === "P").length;

    if (badge) {
      badge.textContent = `${activeCount} Aktif (L: ${countL} | P: ${countP})` +
        (allInClass.length - activeCount > 0 ? ` · ${allInClass.length - activeCount} Pindah` : "");
    }

    const q = state.rosterSearch.trim().toLowerCase();
    const filtered = allInClass.filter((s) => !q || s.name.toLowerCase().includes(q) || String(s.absen_no || "").includes(q));

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" class="px-4 py-10 text-center text-sm text-slate-500">
            ${allInClass.length === 0
              ? "Belum ada data murid di kelas ini. Gunakan kotak <strong>Impor Cepat Copy-Paste</strong> di atas atau tombol <strong>+ Tambah Murid Manual</strong>."
              : "Tidak ada murid yang cocok dengan pencarian."}
          </td>
        </tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((s) => {
        const isActive = s.active !== false;
        return `
          <tr class="${isActive ? "hover:bg-slate-50" : "bg-slate-50/70 opacity-70"}">
            <td class="px-3 py-2.5 text-center font-semibold text-slate-700">${escapeHtml(s.absen_no ?? "-")}</td>
            <td class="px-4 py-2.5 font-medium text-slate-900">${escapeHtml(s.name)}</td>
            <td class="px-3 py-2.5 text-center">
              ${s.gender
                ? `<span class="inline-flex px-2 py-0.5 rounded-full text-xs font-bold ${s.gender === "L" ? "bg-sky-50 text-sky-700" : "bg-pink-50 text-pink-700"}">${s.gender}</span>`
                : `<span class="text-xs text-slate-400">-</span>`}
            </td>
            <td class="px-3 py-2.5 text-center">
              <button
                type="button"
                data-action="toggle-status"
                data-id="${escapeHtml(s.id)}"
                class="px-2.5 py-0.5 rounded-full text-xs font-semibold border transition ${
                  isActive
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                    : "bg-slate-200 text-slate-600 border-slate-300 hover:bg-slate-300"
                }"
                title="Klik untuk ubah status Aktif/Pindah"
              >
                ${isActive ? "Aktif" : "Pindah"}
              </button>
            </td>
            <td class="px-4 py-2.5 text-right whitespace-nowrap space-x-1.5">
              <button type="button" data-action="edit-student" data-id="${escapeHtml(s.id)}" class="px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                Edit
              </button>
              <button type="button" data-action="delete-student" data-id="${escapeHtml(s.id)}" class="px-2.5 py-1 rounded-lg border border-rose-200 text-xs font-semibold text-rose-700 hover:bg-rose-50">
                Hapus
              </button>
            </td>
          </tr>`;
      })
      .join("");
  }

  // --- TAB 2: RENDER ABSENSI HARIAN ---
  function updateDailyCountersUI(summary, savedAtLabel = null) {
    const elH = document.getElementById("attCountH");
    const elS = document.getElementById("attCountS");
    const elI = document.getElementById("attCountI");
    const elA = document.getElementById("attCountA");
    const elPct = document.getElementById("attCountPct");
    if (elH) elH.textContent = String(summary.H);
    if (elS) elS.textContent = String(summary.S);
    if (elI) elI.textContent = String(summary.I);
    if (elA) elA.textContent = String(summary.A);
    if (elPct) elPct.textContent = summary.percentageFormatted;

    const badge = document.getElementById("attDailySaveBadge");
    if (!badge) return;
    if (summary.recorded) {
      const timeStr = savedAtLabel || new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
      badge.className = "inline-flex items-center gap-1.5 mt-0.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200";
      badge.textContent = savedAtLabel ? `Tersimpan otomatis (${timeStr})` : "Data tanggal ini tersimpan";
    } else {
      badge.className = "inline-flex items-center gap-1.5 mt-0.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200";
      badge.textContent = "Belum disimpan (Default Hadir)";
    }
  }

  function renderDailyTab() {
    const listEl = document.getElementById("attDailyList");
    const dateInput = document.getElementById("attDailyDate");
    const dayLabel = document.getElementById("attDailyDayLabel");
    if (!listEl || !dateInput) return;

    dateInput.value = state.selectedDate;
    const [y, m, d] = state.selectedDate.split("-").map(Number);
    const weekday = new Date(y, m - 1, d).getDay();
    const isWeekend = weekday === 0 || weekday === 6;
    if (dayLabel) {
      dayLabel.textContent = `${DAY_FULL_ID[weekday]}, ${formatDateID(state.selectedDate)}` + (isWeekend ? " (Akhir Pekan)" : "");
    }

    const summary = getAttendanceSummaryByDate(state.activeClassId, state.selectedDate);
    updateDailyCountersUI(summary, null);

    const activeStudents = getStudentsByClass(state.activeClassId, false);
    if (activeStudents.length === 0) {
      listEl.innerHTML = `
        <div class="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
          Belum ada murid aktif di kelas ini. Buka tab <strong>1. Data Induk Murid</strong> terlebih dahulu untuk mengimpor daftar murid.
        </div>`;
      return;
    }

    const dayMap = (getAllAttendance()[state.activeClassId] || {})[state.selectedDate] || null;
    const q = state.dailySearch.trim().toLowerCase();
    const filtered = activeStudents.filter((s) => !q || s.name.toLowerCase().includes(q) || String(s.absen_no || "").includes(q));

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="bg-white border border-slate-200 rounded-2xl p-6 text-center text-sm text-slate-500">Tidak ada murid cocok dengan pencarian.</div>`;
      return;
    }

    const btnCfg = [
      { code: "H", label: "H", title: "Hadir", on: "bg-emerald-600 text-white border-emerald-700 shadow-sm", off: "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100" },
      { code: "S", label: "S", title: "Sakit", on: "bg-amber-500 text-white border-amber-600 shadow-sm", off: "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100" },
      { code: "I", label: "I", title: "Izin", on: "bg-sky-600 text-white border-sky-700 shadow-sm", off: "bg-sky-50 text-sky-700 border-sky-200 hover:bg-sky-100" },
      { code: "A", label: "A", title: "Alfa", on: "bg-rose-600 text-white border-rose-700 shadow-sm", off: "bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100" }
    ];

    listEl.innerHTML = filtered
      .map((s) => {
        const entry = dayMap?.[s.id];
        const status = entry?.status || "H";
        const note = entry?.note || "";
        const cardBorder =
          status === "S" ? "border-amber-300 bg-amber-50/30"
          : status === "I" ? "border-sky-300 bg-sky-50/30"
          : status === "A" ? "border-rose-300 bg-rose-50/30"
          : "border-slate-200 bg-white";

        const statusButtons = btnCfg
          .map((b) => `
            <button
              type="button"
              data-action="set-status"
              data-id="${escapeHtml(s.id)}"
              data-status="${b.code}"
              title="${b.title}"
              class="w-10 h-10 rounded-xl border text-sm font-extrabold transition active:scale-95 ${status === b.code ? b.on : b.off}"
            >${b.label}</button>
          `).join("");

        return `
          <div class="border ${cardBorder} rounded-2xl p-3 sm:px-4 sm:py-3 shadow-sm transition" data-student-card="${escapeHtml(s.id)}">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div class="flex items-center gap-3 min-w-0">
                <span class="w-8 h-8 shrink-0 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold flex items-center justify-center">
                  ${escapeHtml(s.absen_no ?? "-")}
                </span>
                <div class="min-w-0">
                  <div class="font-semibold text-sm text-slate-900 truncate">${escapeHtml(s.name)}</div>
                  ${s.gender ? `<span class="text-[11px] font-medium text-slate-500">${s.gender === "L" ? "Laki-laki" : "Perempuan"}</span>` : ""}
                </div>
              </div>

              <div class="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
                <div class="flex items-center gap-1.5" role="group" aria-label="Status kehadiran ${escapeHtml(s.name)}">
                  ${statusButtons}
                </div>
                <input
                  type="text"
                  data-action="note-input"
                  data-id="${escapeHtml(s.id)}"
                  value="${escapeHtml(note)}"
                  placeholder="Catatan singkat (opsional)"
                  class="w-full sm:w-44 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                >
              </div>
            </div>
          </div>`;
      })
      .join("");
  }

  // --- TAB 3: RENDER REKAP BULANAN & GRAFIK ---
  function initMonthSelect() {
    const sel = document.getElementById("attRecapMonth");
    if (!sel || sel.options.length > 0) return;
    sel.innerHTML = MONTH_NAMES_ID.map((m, idx) => `<option value="${idx}">${m}</option>`).join("");
  }

  function renderRecapTab() {
    initMonthSelect();
    const mSel = document.getElementById("attRecapMonth");
    const yInp = document.getElementById("attRecapYear");
    const hInp = document.getElementById("attHolidayDates");
    const container = document.getElementById("attMatrixContainer");
    if (!mSel || !yInp || !container) return;

    mSel.value = String(state.recapMonth);
    yInp.value = String(state.recapYear);
    if (hInp) {
      hInp.value = [...getHolidaysForMonth(state.recapYear, state.recapMonth)].sort((a, b) => a - b).join(", ");
    }

    const stats = getMonthlyAttendanceStats(state.activeClassId, state.recapYear, state.recapMonth);

    if (stats.studentRows.length === 0) {
      container.innerHTML = `<div class="p-8 text-center text-sm text-slate-500">Belum ada data murid di kelas ini. Tambahkan murid di tab <strong>1. Data Induk Murid</strong>.</div>`;
      renderAttendanceCharts(stats, false);
      return;
    }

    const dayHeaders = stats.dailyStats
      .map((d) => {
        const bg = d.isHoliday ? "bg-slate-200 text-slate-500" : d.recorded ? "bg-indigo-50 text-indigo-800" : "bg-slate-50 text-slate-600";
        return `
          <th class="px-1 py-2 text-center border-l border-slate-200 min-w-[30px] ${bg}">
            <button type="button" data-action="jump-date" data-date="${d.iso}" class="flex flex-col items-center leading-tight mx-auto hover:underline" title="Buka absensi ${formatDateID(d.iso)}">
              <span class="text-[11px] font-bold">${d.day}</span>
              <span class="text-[9px] font-medium">${d.dayShort}</span>
            </button>
          </th>`;
      })
      .join("");

    const bodyRows = stats.studentRows
      .map((row) => {
        const dayCells = stats.dailyStats
          .map((d) => {
            const val = row.days[d.day] || "";
            let cls = d.isHoliday ? "bg-slate-100 text-slate-400" : "text-slate-700";
            if (val === "S") cls = "bg-amber-100 text-amber-900 font-bold";
            else if (val === "I") cls = "bg-sky-100 text-sky-900 font-bold";
            else if (val === "A") cls = "bg-rose-100 text-rose-900 font-bold";
            else if (val === "H") cls = d.isHoliday ? "bg-slate-200 text-emerald-700 font-semibold" : "text-emerald-700 font-medium";
            return `<td class="px-0.5 py-1.5 text-center text-[11px] border-l border-slate-100 ${cls}">${val}</td>`;
          })
          .join("");

        return `
          <tr class="hover:bg-slate-50 border-t border-slate-100">
            <td class="sticky left-0 z-10 bg-white px-2 py-1.5 text-center text-xs font-semibold text-slate-600 border-r border-slate-200 w-10 min-w-[40px]">
              ${escapeHtml(row.student.absen_no ?? row.order)}
            </td>
            <td class="sticky left-10 z-10 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 border-r border-slate-200 whitespace-nowrap min-w-[160px] max-w-[220px] truncate">
              ${escapeHtml(row.student.name)}${row.student.active === false ? ' <span class="text-[10px] text-slate-400">(Pindah)</span>' : ""}
            </td>
            <td class="px-1.5 py-1.5 text-center text-[11px] text-slate-600 border-r border-slate-200">${escapeHtml(row.student.gender || "-")}</td>
            ${dayCells}
            <td class="px-2 py-1.5 text-center text-xs font-bold text-emerald-700 bg-emerald-50/40 border-l border-slate-300">${row.H}</td>
            <td class="px-2 py-1.5 text-center text-xs font-bold text-amber-800 bg-amber-50/40 border-l border-slate-200">${row.S}</td>
            <td class="px-2 py-1.5 text-center text-xs font-bold text-sky-800 bg-sky-50/40 border-l border-slate-200">${row.I}</td>
            <td class="px-2 py-1.5 text-center text-xs font-bold text-rose-800 bg-rose-50/40 border-l border-slate-200">${row.A}</td>
            <td class="px-2 py-1.5 text-center text-xs font-bold text-indigo-800 bg-indigo-50/50 border-l border-slate-200 whitespace-nowrap">${formatPercentID(row.pct)}</td>
          </tr>`;
      })
      .join("");

    const footerHCells = stats.dailyStats
      .map((d) => `<td class="px-0.5 py-1.5 text-center text-[11px] font-bold border-l border-slate-200 ${d.isHoliday ? "bg-slate-200 text-slate-500" : "bg-slate-100 text-slate-700"}">${d.recorded ? d.H : ""}</td>`)
      .join("");

    container.innerHTML = `
      <table class="min-w-max w-full border-collapse">
        <thead>
          <tr class="bg-slate-100 text-slate-700 border-b border-slate-200">
            <th class="sticky left-0 z-20 bg-slate-100 px-2 py-2 text-center text-xs font-bold border-r border-slate-200 w-10 min-w-[40px]">No</th>
            <th class="sticky left-10 z-20 bg-slate-100 px-2.5 py-2 text-left text-xs font-bold border-r border-slate-200 min-w-[160px]">Nama Murid</th>
            <th class="px-1.5 py-2 text-center text-xs font-bold border-r border-slate-200">L/P</th>
            ${dayHeaders}
            <th class="px-2 py-2 text-center text-xs font-bold text-emerald-800 bg-emerald-50 border-l border-slate-300">H</th>
            <th class="px-2 py-2 text-center text-xs font-bold text-amber-800 bg-amber-50 border-l border-slate-200">S</th>
            <th class="px-2 py-2 text-center text-xs font-bold text-sky-800 bg-sky-50 border-l border-slate-200">I</th>
            <th class="px-2 py-2 text-center text-xs font-bold text-rose-800 bg-rose-50 border-l border-slate-200">A</th>
            <th class="px-2 py-2 text-center text-xs font-bold text-indigo-800 bg-indigo-50 border-l border-slate-200">%</th>
          </tr>
        </thead>
        <tbody>${bodyRows}</tbody>
        <tfoot>
          <tr class="border-t-2 border-slate-300 bg-slate-100">
            <td colspan="3" class="sticky left-0 z-10 bg-slate-100 px-3 py-2 text-right text-xs font-extrabold text-slate-800 border-r border-slate-200">Total Hadir / Akumulasi</td>
            ${footerHCells}
            <td class="px-2 py-2 text-center text-xs font-extrabold text-emerald-800 bg-emerald-100/70 border-l border-slate-300">${stats.totals.H}</td>
            <td class="px-2 py-2 text-center text-xs font-extrabold text-amber-900 bg-amber-100/70 border-l border-slate-200">${stats.totals.S}</td>
            <td class="px-2 py-2 text-center text-xs font-extrabold text-sky-900 bg-sky-100/70 border-l border-slate-200">${stats.totals.I}</td>
            <td class="px-2 py-2 text-center text-xs font-extrabold text-rose-900 bg-rose-100/70 border-l border-slate-200">${stats.totals.A}</td>
            <td class="px-2 py-2 text-center text-xs font-extrabold text-indigo-900 bg-indigo-100/80 border-l border-slate-200">${formatPercentID(stats.totals.pct)}</td>
          </tr>
        </tfoot>
      </table>`;

    renderAttendanceCharts(stats, false);
  }

  // =========================================================================
  // 8. GRAFIK INTERAKTIF CHART.JS (BACKGROUND PUTIH SIAP EKSPOR PNG)
  // =========================================================================
  const whiteBgPlugin = {
    id: "whiteBgPlugin",
    beforeDraw(chart) {
      const { ctx, width, height } = chart;
      ctx.save();
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  };

  const barValueLabelPlugin = {
    id: "barValueLabelPlugin",
    afterDatasetsDraw(chart) {
      const { ctx } = chart;
      const meta = chart.getDatasetMeta(0);
      if (!meta || !meta.data) return;
      ctx.save();
      ctx.font = "bold 12px sans-serif";
      ctx.fillStyle = "#1E293B";
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";
      meta.data.forEach((bar, i) => {
        const val = chart.data.datasets[0].data[i];
        ctx.fillText(String(val), bar.x, bar.y - 4);
      });
      ctx.restore();
    }
  };

  function renderAttendanceCharts(stats, disableAnimation = false) {
    if (typeof window.Chart === "undefined") {
      console.warn("Chart.js belum selesai dimuat.");
      return;
    }

    const summaryCanvas = document.getElementById("attSummaryChart");
    const trendCanvas = document.getElementById("attTrendChart");
    if (!summaryCanvas || !trendCanvas) return;

    if (state.summaryChart) state.summaryChart.destroy();
    if (state.trendChart) state.trendChart.destroy();

    const animOption = disableAnimation ? false : { duration: 350 };

    // Grafik 1: Perbandingan Total Hadir, Sakit, Izin, Alfa
    state.summaryChart = new window.Chart(summaryCanvas, {
      type: "bar",
      data: {
        labels: ["Hadir (H)", "Sakit (S)", "Izin (I)", "Alfa (A)"],
        datasets: [{
          label: `Total (${stats.monthName} ${stats.year})`,
          data: [stats.totals.H, stats.totals.S, stats.totals.I, stats.totals.A],
          backgroundColor: ["#10B981", "#F59E0B", "#0EA5E9", "#F43F5E"],
          borderRadius: 8,
          maxBarThickness: 56
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: animOption,
        layout: { padding: { top: 20 } },
        plugins: {
          legend: { display: false },
          title: {
            display: disableAnimation,
            text: `Rekap Status Kehadiran — ${stats.monthName} ${stats.year}`,
            font: { size: 14, weight: "bold" },
            color: "#0F172A"
          }
        },
        scales: {
          y: { beginAtZero: true, ticks: { precision: 0 } },
          x: { grid: { display: false } }
        }
      },
      plugins: [whiteBgPlugin, barValueLabelPlugin]
    });

    // Grafik 2: Tren % Kehadiran per Hari Efektif
    const effDays = stats.dailyStats.filter((d) => d.recorded);
    const trendLabels = effDays.length > 0 ? effDays.map((d) => `${d.day} ${stats.monthName.slice(0, 3)}`) : ["Belum ada data"];
    const trendValues = effDays.length > 0 ? effDays.map((d) => Number((d.pct * 100).toFixed(1))) : [0];

    state.trendChart = new window.Chart(trendCanvas, {
      type: "line",
      data: {
        labels: trendLabels,
        datasets: [{
          label: "% Kehadiran Harian",
          data: trendValues,
          borderColor: "#4F46E5",
          backgroundColor: "rgba(79, 70, 229, 0.12)",
          fill: true,
          tension: 0.28,
          pointRadius: 4,
          pointBackgroundColor: "#4F46E5"
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: animOption,
        plugins: {
          legend: { display: false },
          title: {
            display: disableAnimation,
            text: `Tren Persentase Kehadiran Harian (%) — ${stats.monthName} ${stats.year}`,
            font: { size: 14, weight: "bold" },
            color: "#0F172A"
          },
          tooltip: {
            callbacks: {
              label: (ctx) => `${String(ctx.parsed.y).replace(".", ",")}% hadir`
            }
          }
        },
        scales: {
          y: {
            min: 0,
            max: 100,
            ticks: { callback: (v) => `${v}%` }
          }
        }
      },
      plugins: [whiteBgPlugin]
    });
  }

  // =========================================================================
  // 9. EKSPOR EXCEL DINAMIS DENGAN EXCELJS (2 SHEET + RUMUS + GRAFIK PNG)
  // =========================================================================
  const THIN_BORDER = {
    top: { style: "thin", color: { argb: "FFCBD5E1" } },
    left: { style: "thin", color: { argb: "FFCBD5E1" } },
    bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
    right: { style: "thin", color: { argb: "FFCBD5E1" } }
  };

  function applyBorderToRange(sheet, r1, c1, r2, c2, border = THIN_BORDER) {
    for (let r = r1; r <= r2; r++) {
      for (let c = c1; c <= c2; c++) {
        sheet.getCell(r, c).border = border;
      }
    }
  }

  async function exportAttendanceToExcel() {
    if (typeof window.ExcelJS === "undefined") {
      showToast("Library ExcelJS belum termuat. Periksa koneksi internet Anda lalu muat ulang halaman.", "error");
      return;
    }

    const stats = getMonthlyAttendanceStats(state.activeClassId, state.recapYear, state.recapMonth);
    if (stats.studentRows.length === 0) {
      showToast("Tidak ada data murid untuk diekspor.", "error");
      return;
    }

    const btn = document.getElementById("attExportExcelBtn");
    const origText = btn ? btn.innerHTML : "";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Menyusun File Excel...";
    }

    try {
      // Pastikan tab rekap & grafik terlihat saat capture PNG agar tidak 0x0
      if (state.activeTab !== "recap") {
        switchTab("recap");
      }

      // Render ulang grafik tanpa animasi agar PNG dijamin lengkap & tajam
      renderAttendanceCharts(stats, true);
      await new Promise((r) => setTimeout(r, 80));

      const summaryPng = document.getElementById("attSummaryChart")?.toDataURL("image/png") || null;
      const trendPng = document.getElementById("attTrendChart")?.toDataURL("image/png") || null;

      const profile = getActiveTeacherProfile();
      const clsObj = getAvailableClasses().find((c) => c.id === state.activeClassId) || { name: "Kelas", fase: "" };
      const classLabel = clsObj.fase && !clsObj.name.includes(clsObj.fase) ? `${clsObj.name} / ${clsObj.fase}` : clsObj.name;

      const workbook = new window.ExcelJS.Workbook();
      workbook.creator = profile.nama_penyusun;
      workbook.created = new Date();

      // -------------------------------------------------------------------
      // SHEET 1: Absensi [Nama Bulan] [Tahun]
      // -------------------------------------------------------------------
      const sheet1Name = `Absensi ${stats.monthName} ${stats.year}`.slice(0, 31);
      const sheet1Ref = `'${sheet1Name.replace(/'/g, "''")}'`;
      const ws1 = workbook.addWorksheet(sheet1Name, {
        pageSetup: {
          paperSize: 9, // A4
          orientation: "landscape",
          fitToPage: true,
          fitToWidth: 1,
          fitToHeight: 0,
          margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 }
        }
      });

      const daysInMonth = stats.daysInMonth;
      const lastDayColIdx = 3 + daysInMonth; // 31 hari => 34 => AH
      const lastDayCol = colLetter(lastDayColIdx);
      const colHIdx = lastDayColIdx + 1;
      const colSIdx = lastDayColIdx + 2;
      const colIIdx = lastDayColIdx + 3;
      const colAIdx = lastDayColIdx + 4;
      const colPctIdx = lastDayColIdx + 5;
      const colH = colLetter(colHIdx);
      const colS = colLetter(colSIdx);
      const colI = colLetter(colIIdx);
      const colA = colLetter(colAIdx);
      const colPct = colLetter(colPctIdx);
      const lastColIdx = colPctIdx;
      const lastCol = colPct;

      // Freeze kolom No, Nama, L/P & baris header 1-7
      ws1.views = [{ state: "frozen", xSplit: 3, ySplit: 7, topLeftCell: "D8", activeCell: "D8" }];

      // Atur lebar kolom
      const maxNameLen = Math.max(22, ...stats.studentRows.map((r) => r.student.name.length));
      ws1.getColumn(1).width = 5;
      ws1.getColumn(2).width = Math.min(40, maxNameLen + 4);
      ws1.getColumn(3).width = 5;
      for (let d = 1; d <= daysInMonth; d++) ws1.getColumn(3 + d).width = 4.2;
      ws1.getColumn(colHIdx).width = 5.2;
      ws1.getColumn(colSIdx).width = 5.2;
      ws1.getColumn(colIIdx).width = 5.2;
      ws1.getColumn(colAIdx).width = 5.2;
      ws1.getColumn(colPctIdx).width = 9;

      // Kop / Header Resmi (Baris 1-4)
      ws1.mergeCells(`A1:${lastCol}1`);
      const cTitle = ws1.getCell("A1");
      cTitle.value = "DAFTAR HADIR MURID";
      cTitle.font = { name: "Calibri", size: 14, bold: true, color: { argb: "FF0F172A" } };
      cTitle.alignment = { horizontal: "center", vertical: "middle" };
      ws1.getRow(1).height = 24;

      ws1.mergeCells(`A2:${lastCol}2`);
      const cSchool = ws1.getCell("A2");
      cSchool.value = profile.satuan_pendidikan.toUpperCase();
      cSchool.font = { name: "Calibri", size: 12, bold: true, color: { argb: "FF1E3A8A" } };
      cSchool.alignment = { horizontal: "center", vertical: "middle" };
      ws1.getRow(2).height = 20;

      const midColIdx = Math.floor(lastColIdx / 2);
      const midCol = colLetter(midColIdx);
      const midNextCol = colLetter(midColIdx + 1);

      ws1.mergeCells(`A3:${midCol}3`);
      ws1.getCell("A3").value = `Kelas / Fase : ${classLabel}`;
      ws1.getCell("A3").font = { name: "Calibri", size: 10, bold: true };
      ws1.mergeCells(`${midNextCol}3:${lastCol}3`);
      ws1.getCell(`${midNextCol}3`).value = `Bulan / Tahun : ${stats.monthName} ${stats.year}`;
      ws1.getCell(`${midNextCol}3`).font = { name: "Calibri", size: 10, bold: true };
      ws1.getCell(`${midNextCol}3`).alignment = { horizontal: "right", vertical: "middle" };

      ws1.mergeCells(`A4:${midCol}4`);
      ws1.getCell("A4").value = `Wali Kelas : ${profile.nama_penyusun}  |  NIP. ${profile.nip_penyusun}`;
      ws1.getCell("A4").font = { name: "Calibri", size: 10 };
      ws1.mergeCells(`${midNextCol}4:${lastCol}4`);
      ws1.getCell(`${midNextCol}4`).value = `Jumlah Murid Aktif : ${stats.totalStudentsActive} (L: ${stats.countL} | P: ${stats.countP})`;
      ws1.getCell(`${midNextCol}4`).font = { name: "Calibri", size: 10 };
      ws1.getCell(`${midNextCol}4`).alignment = { horizontal: "right", vertical: "middle" };
      ws1.getRow(5).height = 8;

      // Header Tabel (Baris 6-7)
      const headFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A8A" } };
      const headFont = { name: "Calibri", size: 9.5, bold: true, color: { argb: "FFFFFFFF" } };
      const subHeadFill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF334155" } };

      ws1.mergeCells("A6:A7");
      ws1.mergeCells("B6:B7");
      ws1.mergeCells("C6:C7");
      ws1.mergeCells(`D6:${lastDayCol}6`);
      ws1.mergeCells(`${colH}6:${colPct}6`);

      ws1.getCell("A6").value = "No";
      ws1.getCell("B6").value = "Nama Lengkap Murid";
      ws1.getCell("C6").value = "L/P";
      ws1.getCell("D6").value = "TANGGAL";
      ws1.getCell(`${colH}6`).value = "REKAPITULASI";

      for (let c = 1; c <= lastColIdx; c++) {
        const cell6 = ws1.getCell(6, c);
        cell6.fill = headFill;
        cell6.font = headFont;
        cell6.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      }

      stats.dailyStats.forEach((d, idx) => {
        const cell = ws1.getCell(7, 4 + idx);
        cell.value = d.day;
        cell.fill = d.isHoliday
          ? { type: "pattern", pattern: "solid", fgColor: { argb: "FFCBD5E1" } }
          : subHeadFill;
        cell.font = {
          name: "Calibri",
          size: 9,
          bold: true,
          color: { argb: d.isHoliday ? "FF334155" : "FFFFFFFF" }
        };
        cell.alignment = { horizontal: "center", vertical: "middle" };
      });

      [
        { col: colHIdx, text: "H", bg: "FF166534" },
        { col: colSIdx, text: "S", bg: "FFB45309" },
        { col: colIIdx, text: "I", bg: "FF0369A1" },
        { col: colAIdx, text: "A", bg: "FFBE123C" },
        { col: colPctIdx, text: "% Kehadiran", bg: "FF312E81" }
      ].forEach((h) => {
        const cell = ws1.getCell(7, h.col);
        cell.value = h.text;
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: h.bg } };
        cell.font = { name: "Calibri", size: 9, bold: true, color: { argb: "FFFFFFFF" } };
        cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      });

      ws1.getRow(6).height = 20;
      ws1.getRow(7).height = 22;
      applyBorderToRange(ws1, 6, 1, 7, lastColIdx);

      // Baris Data Murid (mulai tepat di Baris 8)
      const firstDataRow = 8;
      stats.studentRows.forEach((row, idx) => {
        const r = firstDataRow + idx;
        ws1.getRow(r).height = 19;

        const cNo = ws1.getCell(r, 1);
        cNo.value = Number(row.student.absen_no) || row.order;
        cNo.alignment = { horizontal: "center", vertical: "middle" };
        cNo.font = { name: "Calibri", size: 9.5 };

        const cName = ws1.getCell(r, 2);
        cName.value = row.student.active === false ? `${row.student.name} (Pindah)` : row.student.name;
        cName.alignment = { horizontal: "left", vertical: "middle", indent: 1 };
        cName.font = { name: "Calibri", size: 9.5 };

        const cGender = ws1.getCell(r, 3);
        cGender.value = row.student.gender || "";
        cGender.alignment = { horizontal: "center", vertical: "middle" };
        cGender.font = { name: "Calibri", size: 9.5 };

        // Isi sel harian (1..akhir bulan)
        stats.dailyStats.forEach((d, dIdx) => {
          const val = row.days[d.day] || "";
          const cell = ws1.getCell(r, 4 + dIdx);
          cell.value = val;
          cell.alignment = { horizontal: "center", vertical: "middle" };
          cell.font = { name: "Calibri", size: 9 };

          if (d.isHoliday) {
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
          }
          if (val === "S") {
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF9C3" } };
            cell.font = { name: "Calibri", size: 9, bold: true, color: { argb: "FF854D0E" } };
          } else if (val === "I") {
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDBEAFE" } };
            cell.font = { name: "Calibri", size: 9, bold: true, color: { argb: "FF1E40AF" } };
          } else if (val === "A") {
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEE2E2" } };
            cell.font = { name: "Calibri", size: 9, bold: true, color: { argb: "FF991B1B" } };
          } else if (val === "H") {
            cell.font = { name: "Calibri", size: 9, color: { argb: "FF166534" } };
          }
        });

        // RUMUS DINAMIS PER MURID (H, S, I, A, %)
        const dayRange = `D${r}:${lastDayCol}${r}`;
        const fH = ws1.getCell(r, colHIdx);
        fH.value = { formula: `COUNTIF(${dayRange},"H")`, result: row.H };
        fH.alignment = { horizontal: "center", vertical: "middle" };
        fH.font = { name: "Calibri", size: 9.5, bold: true, color: { argb: "FF166534" } };

        const fS = ws1.getCell(r, colSIdx);
        fS.value = { formula: `COUNTIF(${dayRange},"S")`, result: row.S };
        fS.alignment = { horizontal: "center", vertical: "middle" };
        fS.font = { name: "Calibri", size: 9.5, bold: true, color: { argb: "FFB45309" } };

        const fI = ws1.getCell(r, colIIdx);
        fI.value = { formula: `COUNTIF(${dayRange},"I")`, result: row.I };
        fI.alignment = { horizontal: "center", vertical: "middle" };
        fI.font = { name: "Calibri", size: 9.5, bold: true, color: { argb: "FF0369A1" } };

        const fA = ws1.getCell(r, colAIdx);
        fA.value = { formula: `COUNTIF(${dayRange},"A")`, result: row.A };
        fA.alignment = { horizontal: "center", vertical: "middle" };
        fA.font = { name: "Calibri", size: 9.5, bold: true, color: { argb: "FFBE123C" } };

        const fPct = ws1.getCell(r, colPctIdx);
        const sumRef = `${colH}${r}+${colS}${r}+${colI}${r}+${colA}${r}`;
        fPct.value = { formula: `IF((${sumRef})=0,0,${colH}${r}/(${sumRef}))`, result: row.pct };
        fPct.numFmt = "0.0%";
        fPct.alignment = { horizontal: "center", vertical: "middle" };
        fPct.font = { name: "Calibri", size: 9.5, bold: true, color: { argb: "FF1E3A8A" } };
      });

      const lastDataRow = firstDataRow + stats.studentRows.length - 1;
      applyBorderToRange(ws1, firstDataRow, 1, lastDataRow, lastColIdx);

      // Conditional Formatting dinamis (aktif jika guru mengedit langsung di Excel)
      ws1.addConditionalFormatting({
        ref: `D${firstDataRow}:${lastDayCol}${lastDataRow}`,
        rules: [
          {
            type: "cellIs", operator: "equal", formulae: ['"S"'], priority: 1,
            style: {
              fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF9C3" }, bgColor: { argb: "FFFEF9C3" } },
              font: { color: { argb: "FF854D0E" }, bold: true }
            }
          },
          {
            type: "cellIs", operator: "equal", formulae: ['"I"'], priority: 2,
            style: {
              fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFDBEAFE" }, bgColor: { argb: "FFDBEAFE" } },
              font: { color: { argb: "FF1E40AF" }, bold: true }
            }
          },
          {
            type: "cellIs", operator: "equal", formulae: ['"A"'], priority: 3,
            style: {
              fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEE2E2" }, bgColor: { argb: "FFFEE2E2" } },
              font: { color: { argb: "FF991B1B" }, bold: true }
            }
          }
        ]
      });

      // Baris Ringkasan Harian & Total Bawah (Rumus COUNTIF + SUM)
      const rowTotH = lastDataRow + 1;
      const rowTotS = lastDataRow + 2;
      const rowTotI = lastDataRow + 3;
      const rowTotA = lastDataRow + 4;
      const rowGrand = lastDataRow + 5;

      const summaryDefs = [
        { row: rowTotH, label: "Total Hadir (H)", code: "H", bg: "FFECFDF5", text: "FF166534", totalCol: colHIdx },
        { row: rowTotS, label: "Total Sakit (S)", code: "S", bg: "FFFFFBEB", text: "FF92400E", totalCol: colSIdx },
        { row: rowTotI, label: "Total Izin (I)", code: "I", bg: "FFF0F9FF", text: "FF075985", totalCol: colIIdx },
        { row: rowTotA, label: "Total Alfa (A)", code: "A", bg: "FFFFF1F2", text: "FF9F1239", totalCol: colAIdx }
      ];

      summaryDefs.forEach((def) => {
        ws1.mergeCells(`A${def.row}:C${def.row}`);
        const lbl = ws1.getCell(`A${def.row}`);
        lbl.value = def.label;
        lbl.font = { name: "Calibri", size: 9, bold: true, color: { argb: def.text } };
        lbl.alignment = { horizontal: "right", vertical: "middle" };
        lbl.fill = { type: "pattern", pattern: "solid", fgColor: { argb: def.bg } };

        stats.dailyStats.forEach((d, dIdx) => {
          const cCol = colLetter(4 + dIdx);
          const cell = ws1.getCell(def.row, 4 + dIdx);
          cell.value = { formula: `COUNTIF(${cCol}${firstDataRow}:${cCol}${lastDataRow},"${def.code}")`, result: d[def.code] };
          cell.alignment = { horizontal: "center", vertical: "middle" };
          cell.font = { name: "Calibri", size: 8.5, bold: true, color: { argb: def.text } };
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: d.isHoliday ? "FFE2E8F0" : def.bg } };
        });

        for (let c = colHIdx; c <= colPctIdx; c++) {
          const cell = ws1.getCell(def.row, c);
          cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: def.bg } };
        }
        const sumCell = ws1.getCell(def.row, def.totalCol);
        sumCell.value = { formula: `SUM(D${def.row}:${lastDayCol}${def.row})`, result: stats.totals[def.code] };
        sumCell.alignment = { horizontal: "center", vertical: "middle" };
        sumCell.font = { name: "Calibri", size: 9.5, bold: true, color: { argb: def.text } };
        ws1.getRow(def.row).height = 17;
      });

      // Baris Grand Total (SUM vertikal & horizontal)
      ws1.mergeCells(`A${rowGrand}:C${rowGrand}`);
      const gLbl = ws1.getCell(`A${rowGrand}`);
      gLbl.value = "TOTAL TERCATAT / AKUMULASI KELAS";
      gLbl.font = { name: "Calibri", size: 9.5, bold: true, color: { argb: "FF0F172A" } };
      gLbl.alignment = { horizontal: "right", vertical: "middle" };
      gLbl.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE0E7FF" } };

      stats.dailyStats.forEach((d, dIdx) => {
        const cCol = colLetter(4 + dIdx);
        const cell = ws1.getCell(rowGrand, 4 + dIdx);
        cell.value = { formula: `SUM(${cCol}${rowTotH}:${cCol}${rowTotA})`, result: d.total };
        cell.alignment = { horizontal: "center", vertical: "middle" };
        cell.font = { name: "Calibri", size: 8.5, bold: true };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: d.isHoliday ? "FFCBD5E1" : "FFE0E7FF" } };
      });

      [
        { c: colHIdx, ltr: colH, val: stats.totals.H },
        { c: colSIdx, ltr: colS, val: stats.totals.S },
        { c: colIIdx, ltr: colI, val: stats.totals.I },
        { c: colAIdx, ltr: colA, val: stats.totals.A }
      ].forEach((x) => {
        const cell = ws1.getCell(rowGrand, x.c);
        cell.value = { formula: `SUM(${x.ltr}${firstDataRow}:${x.ltr}${lastDataRow})`, result: x.val };
        cell.alignment = { horizontal: "center", vertical: "middle" };
        cell.font = { name: "Calibri", size: 9.5, bold: true, color: { argb: "FF0F172A" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFC7D2FE" } };
      });

      const gPct = ws1.getCell(rowGrand, colPctIdx);
      const gSumRef = `${colH}${rowGrand}+${colS}${rowGrand}+${colI}${rowGrand}+${colA}${rowGrand}`;
      gPct.value = { formula: `IF((${gSumRef})=0,0,${colH}${rowGrand}/(${gSumRef}))`, result: stats.totals.pct };
      gPct.numFmt = "0.0%";
      gPct.alignment = { horizontal: "center", vertical: "middle" };
      gPct.font = { name: "Calibri", size: 9.5, bold: true, color: { argb: "FF1E3A8A" } };
      gPct.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFC7D2FE" } };
      ws1.getRow(rowGrand).height = 20;

      applyBorderToRange(ws1, rowTotH, 1, rowGrand, lastColIdx);

      // Keterangan warna
      const legendRow = rowGrand + 1;
      ws1.mergeCells(`A${legendRow}:${lastCol}${legendRow}`);
      const cLegend = ws1.getCell(`A${legendRow}`);
      cLegend.value = "Keterangan: H = Hadir  |  S = Sakit (kuning)  |  I = Izin (biru)  |  A = Alfa (merah)  |  Kolom abu-abu = Akhir pekan / Hari libur nasional";
      cLegend.font = { name: "Calibri", size: 8.5, italic: true, color: { argb: "FF475569" } };
      cLegend.alignment = { horizontal: "left", vertical: "middle" };

      // Blok Tanda Tangan (Mengetahui Kepala Sekolah & Wali Kelas)
      const sigStart = legendRow + 2;
      const rightSigStart = Math.max(colHIdx - 6, midColIdx + 4);
      const rSigCol1 = colLetter(rightSigStart);
      const lastDayStr = `${daysInMonth} ${stats.monthName} ${stats.year}`;

      ws1.mergeCells(`B${sigStart}:K${sigStart}`);
      ws1.getCell(`B${sigStart}`).value = "Mengetahui,";
      ws1.mergeCells(`B${sigStart + 1}:K${sigStart + 1}`);
      ws1.getCell(`B${sigStart + 1}`).value = "Kepala Sekolah";
      ws1.mergeCells(`B${sigStart + 5}:K${sigStart + 5}`);
      ws1.getCell(`B${sigStart + 5}`).value = profile.nama_kepsek;
      ws1.getCell(`B${sigStart + 5}`).font = { name: "Calibri", size: 10, bold: true, underline: true };
      ws1.mergeCells(`B${sigStart + 6}:K${sigStart + 6}`);
      ws1.getCell(`B${sigStart + 6}`).value = `NIP. ${profile.nip_kepsek}`;

      ws1.mergeCells(`${rSigCol1}${sigStart}:${lastCol}${sigStart}`);
      ws1.getCell(`${rSigCol1}${sigStart}`).value = `${profile.kota}, ${lastDayStr}`;
      ws1.mergeCells(`${rSigCol1}${sigStart + 1}:${lastCol}${sigStart + 1}`);
      ws1.getCell(`${rSigCol1}${sigStart + 1}`).value = "Wali Kelas / Guru Kelas";
      ws1.mergeCells(`${rSigCol1}${sigStart + 5}:${lastCol}${sigStart + 5}`);
      ws1.getCell(`${rSigCol1}${sigStart + 5}`).value = profile.nama_penyusun;
      ws1.getCell(`${rSigCol1}${sigStart + 5}`).font = { name: "Calibri", size: 10, bold: true, underline: true };
      ws1.mergeCells(`${rSigCol1}${sigStart + 6}:${lastCol}${sigStart + 6}`);
      ws1.getCell(`${rSigCol1}${sigStart + 6}`).value = `NIP. ${profile.nip_penyusun}`;

      [0, 1, 5, 6].forEach((offset) => {
        ws1.getCell(`B${sigStart + offset}`).alignment = { horizontal: "center", vertical: "middle" };
        ws1.getCell(`${rSigCol1}${sigStart + offset}`).alignment = { horizontal: "center", vertical: "middle" };
      });

      // -------------------------------------------------------------------
      // SHEET 2: Ringkasan & Grafik
      // -------------------------------------------------------------------
      const ws2 = workbook.addWorksheet("Ringkasan & Grafik", {
        views: [{ showGridLines: false }],
        pageSetup: {
          paperSize: 9,
          orientation: "landscape",
          fitToPage: true,
          fitToWidth: 1,
          fitToHeight: 0
        }
      });

      [6, 12, 30, 7, 9, 9, 9, 12, 28].forEach((w, i) => {
        ws2.getColumn(i + 1).width = w;
      });

      ws2.mergeCells("A1:I1");
      ws2.getCell("A1").value = `RINGKASAN KEHADIRAN & ANALISIS — ${classLabel.toUpperCase()}`;
      ws2.getCell("A1").font = { name: "Calibri", size: 14, bold: true, color: { argb: "FF0F172A" } };
      ws2.getCell("A1").alignment = { horizontal: "center", vertical: "middle" };
      ws2.getRow(1).height = 24;

      ws2.mergeCells("A2:I2");
      ws2.getCell("A2").value = `${profile.satuan_pendidikan}  |  Periode: ${stats.monthName} ${stats.year}`;
      ws2.getCell("A2").font = { name: "Calibri", size: 11, color: { argb: "FF475569" } };
      ws2.getCell("A2").alignment = { horizontal: "center", vertical: "middle" };

      // Tabel Statistik Kelas (referensi langsung ke Sheet 1)
      ws2.mergeCells("A4:C4");
      ws2.getCell("A4").value = "A. STATISTIK KEHADIRAN KELAS";
      ws2.getCell("A4").font = { name: "Calibri", size: 10.5, bold: true, color: { argb: "FFFFFFFF" } };
      ws2.getCell("A4").fill = headFill;
      ws2.getCell("A4").alignment = { horizontal: "left", vertical: "middle", indent: 1 };
      ws2.getRow(4).height = 22;

      const statRows = [
        [
          "Total Murid Aktif",
          {
            formula: `COUNTIFS(${sheet1Ref}!B${firstDataRow}:B${lastDataRow},"<>",${sheet1Ref}!B${firstDataRow}:B${lastDataRow},"<>* (Pindah)")`,
            result: stats.totalStudentsActive
          },
          "0"
        ],
        ["Murid Laki-laki (L)", { formula: `COUNTIF(${sheet1Ref}!C${firstDataRow}:C${lastDataRow},"L")`, result: stats.countL }, "0"],
        ["Murid Perempuan (P)", { formula: `COUNTIF(${sheet1Ref}!C${firstDataRow}:C${lastDataRow},"P")`, result: stats.countP }, "0"],
        ["Total Hari Efektif (Tercatat)", { formula: `COUNTIF(${sheet1Ref}!D${rowGrand}:${lastDayCol}${rowGrand},">0")`, result: stats.effectiveDays }, "0"],
        ["Total Hadir (H)", { formula: `${sheet1Ref}!${colH}${rowGrand}`, result: stats.totals.H }, "#,##0"],
        ["Total Sakit (S)", { formula: `${sheet1Ref}!${colS}${rowGrand}`, result: stats.totals.S }, "#,##0"],
        ["Total Izin (I)", { formula: `${sheet1Ref}!${colI}${rowGrand}`, result: stats.totals.I }, "#,##0"],
        ["Total Alfa (A)", { formula: `${sheet1Ref}!${colA}${rowGrand}`, result: stats.totals.A }, "#,##0"],
        ["Rata-rata % Kehadiran Kelas", { formula: `${sheet1Ref}!${colPct}${rowGrand}`, result: stats.totals.pct }, "0.0%"]
      ];

      statRows.forEach(([label, val, fmt], i) => {
        const r = 5 + i;
        ws2.mergeCells(`A${r}:B${r}`);
        const lCell = ws2.getCell(`A${r}`);
        lCell.value = label;
        lCell.font = { name: "Calibri", size: 10, bold: i === statRows.length - 1 };
        lCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: i === statRows.length - 1 ? "FFE0E7FF" : i % 2 === 0 ? "FFF8FAFC" : "FFFFFFFF" } };
        lCell.alignment = { horizontal: "left", vertical: "middle", indent: 1 };

        const vCell = ws2.getCell(`C${r}`);
        vCell.value = val;
        vCell.numFmt = fmt;
        vCell.font = { name: "Calibri", size: 10, bold: true, color: { argb: i === statRows.length - 1 ? "FF1E3A8A" : "FF0F172A" } };
        vCell.alignment = { horizontal: "center", vertical: "middle" };
        vCell.fill = lCell.fill;
        ws2.getRow(r).height = 20;
      });
      applyBorderToRange(ws2, 4, 1, 13, 3);

      // Tabel Perhatian Khusus (Alfa / Sakit Terbanyak)
      const attHeaderRow = 15;
      ws2.mergeCells(`A${attHeaderRow}:I${attHeaderRow}`);
      ws2.getCell(`A${attHeaderRow}`).value = "B. DAFTAR PERHATIAN KHUSUS (MURID DENGAN ALFA / SAKIT TERBANYAK)";
      ws2.getCell(`A${attHeaderRow}`).font = { name: "Calibri", size: 10.5, bold: true, color: { argb: "FFFFFFFF" } };
      ws2.getCell(`A${attHeaderRow}`).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFBE123C" } };
      ws2.getCell(`A${attHeaderRow}`).alignment = { horizontal: "left", vertical: "middle", indent: 1 };
      ws2.getRow(attHeaderRow).height = 22;

      const attCols = ["Rank", "No. Absen", "Nama Lengkap Murid", "L/P", "Alfa (A)", "Sakit (S)", "Izin (I)", "% Hadir", "Rekomendasi Tindak Lanjut"];
      attCols.forEach((h, i) => {
        const cell = ws2.getCell(attHeaderRow + 1, i + 1);
        cell.value = h;
        cell.font = { name: "Calibri", size: 9.5, bold: true, color: { argb: "FF0F172A" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEE2E2" } };
        cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      });
      ws2.getRow(attHeaderRow + 1).height = 22;

      const flagged = stats.studentRows
        .filter((s) => s.A > 0 || s.S > 0)
        .sort((a, b) => (b.A - a.A) || (b.S - a.S) || (b.I - a.I))
        .slice(0, 10);

      let attEndRow = attHeaderRow + 2;
      if (flagged.length === 0) {
        ws2.mergeCells(`A${attEndRow}:I${attEndRow}`);
        const cNone = ws2.getCell(`A${attEndRow}`);
        cNone.value = "Tidak ada murid dengan catatan Alfa atau Sakit pada bulan ini.";
        cNone.font = { name: "Calibri", size: 9.5, italic: true, color: { argb: "FF475569" } };
        cNone.alignment = { horizontal: "center", vertical: "middle" };
        ws2.getRow(attEndRow).height = 20;
      } else {
        flagged.forEach((item, idx) => {
          const r = attHeaderRow + 2 + idx;
          const note =
            item.A >= 3 ? "Perlu pemanggilan / komunikasi orang tua"
            : item.A >= 1 ? "Pantau kehadiran minggu berikutnya"
            : item.S >= 3 ? "Cek kondisi kesehatan bersama wali murid"
            : "Pemantauan rutin";

          ws2.getCell(r, 1).value = idx + 1;
          ws2.getCell(r, 2).value = Number(item.student.absen_no) || item.order;
          ws2.getCell(r, 3).value = item.student.name;
          ws2.getCell(r, 4).value = item.student.gender || "-";
          ws2.getCell(r, 5).value = item.A;
          ws2.getCell(r, 6).value = item.S;
          ws2.getCell(r, 7).value = item.I;
          ws2.getCell(r, 8).value = item.pct;
          ws2.getCell(r, 8).numFmt = "0.0%";
          ws2.getCell(r, 9).value = note;

          for (let c = 1; c <= 9; c++) {
            const cell = ws2.getCell(r, c);
            cell.font = { name: "Calibri", size: 9.5, bold: c === 5 && item.A > 0 };
            cell.alignment = { horizontal: c === 3 || c === 9 ? "left" : "center", vertical: "middle", indent: c === 3 || c === 9 ? 1 : 0 };
          }
          ws2.getRow(r).height = 19;
          attEndRow = r;
        });
      }
      applyBorderToRange(ws2, attHeaderRow, 1, attEndRow, 9);

      // Sematkan gambar grafik dari Chart.js (jarak antar-grafik bebas tumpuk)
      const chartTitleRow = attEndRow + 2;
      ws2.mergeCells(`A${chartTitleRow}:I${chartTitleRow}`);
      ws2.getCell(`A${chartTitleRow}`).value = "C. VISUALISASI GRAFIK KEHADIRAN";
      ws2.getCell(`A${chartTitleRow}`).font = { name: "Calibri", size: 10.5, bold: true, color: { argb: "FFFFFFFF" } };
      ws2.getCell(`A${chartTitleRow}`).fill = headFill;
      ws2.getCell(`A${chartTitleRow}`).alignment = { horizontal: "left", vertical: "middle", indent: 1 };
      ws2.getRow(chartTitleRow).height = 22;

      const imgRow0Based = chartTitleRow + 0.5;
      if (summaryPng) {
        const img1Id = workbook.addImage({ base64: summaryPng, extension: "png" });
        ws2.addImage(img1Id, {
          tl: { col: 0, row: imgRow0Based },
          ext: { width: 430, height: 260 }
        });
      }
      if (trendPng) {
        const img2Id = workbook.addImage({ base64: trendPng, extension: "png" });
        ws2.addImage(img2Id, {
          tl: { col: 5, row: imgRow0Based },
          ext: { width: 430, height: 260 }
        });
      }

      // Unduh file .xlsx
      const buffer = await workbook.xlsx.writeBuffer();
      const blob = new Blob([buffer], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      });
      const safeClass = clsObj.name.replace(/[^a-zA-Z0-9_-]/g, "_");
      const filename = `Rekap_Absensi_${safeClass}_${stats.monthName}_${stats.year}.xlsx`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      showToast(`Berhasil mengunduh ${filename}`, "success");
    } catch (err) {
      console.error("Gagal ekspor Excel:", err);
      showToast("Terjadi kesalahan saat membuat file Excel.", "error");
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origText;
      }
      // Kembalikan grafik mode interaktif normal
      renderAttendanceCharts(getMonthlyAttendanceStats(state.activeClassId, state.recapYear, state.recapMonth), false);
    }
  }

  // =========================================================================
  // 10. MODAL TAMBAH/EDIT MURID & EVENT LISTENERS
  // =========================================================================
  function openStudentModal(student = null) {
    const modal = document.getElementById("attStudentModal");
    if (!modal) return;
    document.getElementById("attStudentModalTitle").textContent = student ? "Edit Data Murid" : "Tambah Murid Manual";
    document.getElementById("attFormStudentId").value = student ? student.id : "";
    document.getElementById("attFormAbsenNo").value = student ? (student.absen_no ?? "") : "";
    document.getElementById("attFormGender").value = student ? (student.gender || "") : "";
    document.getElementById("attFormName").value = student ? student.name : "";
    document.getElementById("attFormActive").value = student ? String(student.active !== false) : "true";
    modal.classList.remove("hidden");
    document.getElementById("attFormName").focus();
  }

  function closeStudentModal() {
    document.getElementById("attStudentModal")?.classList.add("hidden");
  }

  function bindEvents() {
    if (state.eventsBound) return;
    state.eventsBound = true;

    // Pergantian kelas aktif
    document.getElementById("attClassSelect")?.addEventListener("change", (e) => {
      state.activeClassId = e.target.value;
      localStorage.setItem(STORAGE_KEYS.lastClassId, state.activeClassId);
      renderActiveTab();
    });

    // Tambah kelas lokal cepat
    document.getElementById("attAddClassBtn")?.addEventListener("click", () => {
      const name = prompt("Masukkan nama kelas baru (contoh: Kelas VB):");
      if (!name || !name.trim()) return;
      const fase = prompt("Masukkan fase (opsional, contoh: Fase C):") || "";
      const list = readJSON(STORAGE_KEYS.fallbackClasses, []);
      const newCls = { id: generateId("cls"), name: name.trim(), fase: fase.trim() };
      list.push(newCls);
      writeJSON(STORAGE_KEYS.fallbackClasses, list);
      state.activeClassId = newCls.id;
      syncClassDropdown();
      renderActiveTab();
      showToast(`Kelas "${newCls.name}" ditambahkan.`, "success");
    });

    // Navigasi 3 Tab
    document.querySelectorAll(".att-tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.attTab));
    });

    // --- TAB 1 EVENTS ---
    document.getElementById("attOpenAddStudentBtn")?.addEventListener("click", () => openStudentModal(null));
    document.getElementById("attCloseModalBtn")?.addEventListener("click", closeStudentModal);
    document.getElementById("attCancelModalBtn")?.addEventListener("click", closeStudentModal);

    document.getElementById("attStudentForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const id = document.getElementById("attFormStudentId").value;
      const name = document.getElementById("attFormName").value.trim();
      const absenVal = parseInt(document.getElementById("attFormAbsenNo").value, 10);
      const gender = document.getElementById("attFormGender").value;
      const active = document.getElementById("attFormActive").value === "true";

      if (!name) return;

      const all = getAllStudents();
      if (id) {
        const idx = all.findIndex((s) => s.id === id);
        if (idx >= 0) {
          all[idx] = {
            ...all[idx],
            name,
            absen_no: Number.isInteger(absenVal) ? absenVal : all[idx].absen_no,
            gender,
            active
          };
        }
        saveAllStudents(all);
        showToast("Data murid diperbarui.", "success");
      } else {
        const maxNo = getStudentsByClass(state.activeClassId, true).reduce((m, s) => Math.max(m, Number(s.absen_no) || 0), 0);
        all.push({
          id: generateId("stu"),
          class_id: state.activeClassId,
          absen_no: Number.isInteger(absenVal) ? absenVal : maxNo + 1,
          name,
          gender,
          active
        });
        saveAllStudents(all);
        showToast("Murid baru ditambahkan.", "success");
      }
      closeStudentModal();
      renderRosterTab();
    });

    document.getElementById("attBulkClearBtn")?.addEventListener("click", () => {
      document.getElementById("attBulkInput").value = "";
    });

    document.getElementById("attBulkImportBtn")?.addEventListener("click", () => {
      const raw = document.getElementById("attBulkInput").value;
      const skipDup = document.getElementById("attBulkSkipDuplicates").checked;
      const parsed = parsePastedRoster(raw);
      if (parsed.length === 0) {
        showToast("Tidak ada nama murid valid yang terdeteksi.", "error");
        return;
      }

      const all = getAllStudents();
      const existingNames = new Set(
        all.filter((s) => s.class_id === state.activeClassId).map((s) => s.name.trim().toLowerCase())
      );
      let nextNo = all
        .filter((s) => s.class_id === state.activeClassId)
        .reduce((m, s) => Math.max(m, Number(s.absen_no) || 0), 0) + 1;

      let added = 0;
      let skipped = 0;
      parsed.forEach((p) => {
        const key = p.name.toLowerCase();
        if (skipDup && existingNames.has(key)) {
          skipped++;
          return;
        }
        all.push({
          id: generateId("stu"),
          class_id: state.activeClassId,
          absen_no: p.absen_no ?? nextNo++,
          name: p.name,
          gender: p.gender || "",
          active: true
        });
        if (p.absen_no && p.absen_no >= nextNo) nextNo = p.absen_no + 1;
        existingNames.add(key);
        added++;
      });

      saveAllStudents(all);
      document.getElementById("attBulkInput").value = "";
      renderRosterTab();
      showToast(`Berhasil mengimpor ${added} murid${skipped ? ` (${skipped} duplikat dilewati)` : ""}.`, "success");
    });

    document.getElementById("attRosterSearch")?.addEventListener("input", (e) => {
      state.rosterSearch = e.target.value;
      renderRosterTab();
    });

    document.getElementById("attRenumberBtn")?.addEventListener("click", () => {
      const all = getAllStudents();
      const inClass = all
        .filter((s) => s.class_id === state.activeClassId && s.active !== false)
        .sort((a, b) => a.name.localeCompare(b.name, "id"));
      if (inClass.length === 0) return;
      inClass.forEach((st, idx) => { st.absen_no = idx + 1; });
      saveAllStudents(all);
      renderRosterTab();
      showToast("Nomor absen diurutkan berdasarkan abjad.", "success");
    });

    document.getElementById("attRosterTbody")?.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-action]");
      if (!btn) return;
      const { action, id } = btn.dataset;
      const all = getAllStudents();
      const target = all.find((s) => s.id === id);
      if (!target) return;

      if (action === "edit-student") {
        openStudentModal(target);
      } else if (action === "toggle-status") {
        target.active = target.active === false;
        saveAllStudents(all);
        renderRosterTab();
        showToast(`Status ${target.name} diubah ke ${target.active ? "Aktif" : "Pindah"}.`);
      } else if (action === "delete-student") {
        if (!confirm(`Hapus murid "${target.name}" dari daftar? Data absensi lama tetap tersimpan secara aman di riwayat.`)) return;
        saveAllStudents(all.filter((s) => s.id !== id));
        renderRosterTab();
        showToast("Murid dihapus dari daftar induk.", "success");
      }
    });

    // --- TAB 2 EVENTS (AUTOSAVE) ---
    document.getElementById("attDailyDate")?.addEventListener("change", (e) => {
      if (!e.target.value) return;
      state.selectedDate = e.target.value;
      renderDailyTab();
    });

    document.getElementById("attDailySearch")?.addEventListener("input", (e) => {
      state.dailySearch = e.target.value;
      renderDailyTab();
    });

    document.getElementById("attMarkAllPresentBtn")?.addEventListener("click", () => {
      const activeStudents = getStudentsByClass(state.activeClassId, false);
      if (activeStudents.length === 0) {
        showToast("Belum ada murid aktif di kelas ini.", "error");
        return;
      }
      const allAtt = getAllAttendance();
      if (!allAtt[state.activeClassId]) allAtt[state.activeClassId] = {};
      allAtt[state.activeClassId][state.selectedDate] = {};
      activeStudents.forEach((st) => {
        allAtt[state.activeClassId][state.selectedDate][st.id] = { status: "H", note: "" };
      });
      saveAllAttendance(allAtt);
      renderDailyTab();
      showToast("Semua murid ditandai Hadir (H) & tersimpan.", "success");
    });

    document.getElementById("attClearDayBtn")?.addEventListener("click", () => {
      const allAtt = getAllAttendance();
      if (!allAtt[state.activeClassId]?.[state.selectedDate]) {
        showToast("Belum ada catatan tersimpan pada tanggal ini.");
        return;
      }
      if (!confirm(`Hapus seluruh catatan absensi tanggal ${formatDateID(state.selectedDate)}?`)) return;
      delete allAtt[state.activeClassId][state.selectedDate];
      saveAllAttendance(allAtt);
      renderDailyTab();
      showToast("Catatan tanggal dihapus.", "success");
    });

    document.getElementById("attDailyList")?.addEventListener("click", (e) => {
      const btn = e.target.closest('button[data-action="set-status"]');
      if (!btn) return;
      const { id, status } = btn.dataset;
      const allAtt = getAllAttendance();
      const dayMap = ensureDayMap(allAtt, state.activeClassId, state.selectedDate);
      const prevNote = dayMap[id]?.note || "";
      dayMap[id] = { status, note: prevNote };
      saveAllAttendance(allAtt);

      const timeStr = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
      renderDailyTab();
      updateDailyCountersUI(getAttendanceSummaryByDate(state.activeClassId, state.selectedDate), timeStr);
    });

    // Debounce per murid + mengunci kelas & tanggal asal saat input dimulai
    document.getElementById("attDailyList")?.addEventListener("input", (e) => {
      const inp = e.target.closest('input[data-action="note-input"]');
      if (!inp) return;
      const id = inp.dataset.id;
      const note = inp.value;
      const targetClassId = state.activeClassId;
      const targetDate = state.selectedDate;
      const timerKey = `${targetClassId}|${targetDate}|${id}`;

      clearTimeout(state.noteDebounceTimers[timerKey]);
      state.noteDebounceTimers[timerKey] = setTimeout(() => {
        delete state.noteDebounceTimers[timerKey];
        const allAtt = getAllAttendance();
        const dayMap = ensureDayMap(allAtt, targetClassId, targetDate);
        dayMap[id] = { status: dayMap[id]?.status || "H", note };
        saveAllAttendance(allAtt);
        if (state.activeClassId === targetClassId && state.selectedDate === targetDate) {
          const timeStr = new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
          updateDailyCountersUI(getAttendanceSummaryByDate(targetClassId, targetDate), timeStr);
        }
      }, 280);
    });

    // --- TAB 3 EVENTS ---
    document.getElementById("attRecapMonth")?.addEventListener("change", (e) => {
      state.recapMonth = parseInt(e.target.value, 10);
      renderRecapTab();
    });

    document.getElementById("attRecapYear")?.addEventListener("change", (e) => {
      const y = parseInt(e.target.value, 10);
      if (y >= 2020 && y <= 2040) {
        state.recapYear = y;
        renderRecapTab();
      }
    });

    document.getElementById("attHolidayDates")?.addEventListener("change", (e) => {
      saveHolidaysForMonth(state.recapYear, state.recapMonth, e.target.value);
      renderRecapTab();
      showToast("Tanggal libur nasional diperbarui.", "success");
    });

    document.getElementById("attMatrixContainer")?.addEventListener("click", (e) => {
      const btn = e.target.closest('button[data-action="jump-date"]');
      if (!btn) return;
      state.selectedDate = btn.dataset.date;
      switchTab("daily");
    });

    document.getElementById("attExportExcelBtn")?.addEventListener("click", exportAttendanceToExcel);

    // Tutup modal dengan Escape
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeStudentModal();
    });
  }

  // =========================================================================
  // 11. INISIALISASI & PUBLIC API
  // =========================================================================
  function init() {
    syncClassDropdown();
    bindEvents();
    renderActiveTab();
  }

  // Ekspor helper global agar mudah ditarik oleh fitur Jurnal Harian Guru
  window.getAttendanceSummaryByDate = getAttendanceSummaryByDate;
  window.getStudentsByClass = getStudentsByClass;
  window.getMonthlyAttendanceStats = getMonthlyAttendanceStats;

  window.EduPlanAttendance = {
    open() {
      syncClassDropdown();
      bindEvents();
      renderActiveTab();
    },
    syncClasses() {
      syncClassDropdown();
      renderActiveTab();
    },
    switchTab,
    getAttendanceSummaryByDate,
    getStudentsByClass,
    getMonthlyAttendanceStats,
    exportExcel: exportAttendanceToExcel
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
