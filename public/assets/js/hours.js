/* ============================================================
     أوقات العمل والإغلاق (بتوقيت سوريا — Asia/Damascus)

   يتحكّم بها المدير من قسم الإعدادات في لوحة الإدارة:
     • forceClosed      — إغلاق فوري يدوي (لحالات الطوارئ أو العطل)
     • scheduleEnabled  — تفعيل الإغلاق التلقائي اليومي حسب الوقت
     • openTime         — ساعة الفتح  ("HH:MM"، افتراضياً "11:00")
     • closeTime        — ساعة الإغلاق ("HH:MM"، افتراضياً "01:00")

   تُخزَّن في وثيقة settings/hours بـ Firestore وتُقرأ عبر REST
   الخفيف ثم استماع مباشر، وتُحفَظ نسخة في localStorage للسرعة.
   ============================================================ */

import { RESTAURANT_HOURS, firebaseConfig } from "./config.js";
import { formatPickupTime } from "./utils.js";

const CACHE_KEY = "dahab:hours";
const READ_TIMEOUT = 6000;
const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const DEFAULT_HOURS = Object.freeze({
  forceClosed: false,
  scheduleEnabled: false,
  openTime: "11:00",
  closeTime: "01:00",
});

export function normalizeHours(data) {
  return {
    forceClosed: data?.forceClosed === true,
    scheduleEnabled: data?.scheduleEnabled === true,
    openTime: HHMM_RE.test(data?.openTime) ? data.openTime : DEFAULT_HOURS.openTime,
    closeTime: HHMM_RE.test(data?.closeTime) ? data.closeTime : DEFAULT_HOURS.closeTime,
  };
}

export function parseHHMM(str) {
  const m = HHMM_RE.exec(String(str || ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** الوقت الحالي في سوريا بالدقائق من منتصف الليل (0..1439) */
export function syriaNowMinutes() {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Damascus",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const h = Number(parts.find((p) => p.type === "hour")?.value) % 24;
    const m = Number(parts.find((p) => p.type === "minute")?.value);
    return h * 60 + m;
  } catch (_) {
    // سوريا تعتمد UTC+3 ثابتاً
    const d = new Date(Date.now() + 3 * 3600000);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  }
}

/** نص الساعة الحالية في سوريا بصيغة عربية (مثلاً: ٤:١٥ مساءً) */
export function syriaNowLabel() {
  const m = syriaNowMinutes();
  const hh = String(Math.floor(m / 60)).padStart(2, "0");
  const mm = String(m % 60).padStart(2, "0");
  return formatPickupTime(hh + ":" + mm);
}

/** هل المطعم مغلق الآن؟ */
export function getClosedState(rawHours, nowMin = syriaNowMinutes()) {
  const hours = normalizeHours(rawHours);

  if (hours.forceClosed) {
    return { closed: true, reason: "manual", hours };
  }

  if (!hours.scheduleEnabled) {
    return { closed: false, reason: null, hours };
  }

  const openMin = parseHHMM(hours.openTime);
  const closeMin = parseHHMM(hours.closeTime);
  if (openMin === null || closeMin === null || openMin === closeMin) {
    return { closed: false, reason: null, hours };
  }

  const isOpen = openMin < closeMin
    ? nowMin >= openMin && nowMin < closeMin          // نفس اليوم (مثلاً 09:00 → 23:00)
    : nowMin >= openMin || nowMin < closeMin;         // يمتد لبعد منتصف الليل (مثلاً 11:00 → 01:00)

  return {
    closed: !isOpen,
    reason: isOpen ? null : "schedule",
    hours,
  };
}

/** الحد الأقصى الفعلي لموعد الاستلام المسبق ("HH:MM") */
export function getEffectiveCloseTime(rawHours) {
  const hours = normalizeHours(rawHours);
  return hours.scheduleEnabled ? hours.closeTime : "01:00";
}

/** توليد مواعيد الاستلام المسبق كل 15 دقيقة حتى وقت الإغلاق بتوقيت سوريا */
export function buildPickupSlots(rawHours, nowMin = syriaNowMinutes()) {
  const hours = normalizeHours(rawHours);
  const state = getClosedState(hours, nowMin);
  if (state.closed) return [];

  const LEAD = 15;
  const STEP = 15;
  let effectiveNow = nowMin;
  let effectiveClose;

  if (hours.scheduleEnabled) {
    const openMin = parseHHMM(hours.openTime);
    const closeMin = parseHHMM(hours.closeTime);
    if (openMin < closeMin) {
      effectiveClose = closeMin;
    } else if (openMin > closeMin) {
      effectiveClose = closeMin + 1440;
      if (nowMin < closeMin) effectiveNow = nowMin + 1440;
    } else {
      effectiveClose = 25 * 60;
      if (nowMin < 60) effectiveNow = nowMin + 1440;
    }
  } else {
    // دون جدول محدد: الحد الافتراضي 1:00 صباحاً بتوقيت سوريا
    const hour = Math.floor(nowMin / 60);
    if (hour >= 1 && hour < 6) return [];
    effectiveNow = hour < 1 ? nowMin + 1440 : nowMin;
    effectiveClose = 25 * 60;
  }

  const first = Math.ceil((effectiveNow + LEAD) / STEP) * STEP;
  const slots = [];
  for (let t = first; t <= effectiveClose; t += STEP) {
    const mod = t % 1440;
    const value =
      String(Math.floor(mod / 60)).padStart(2, "0") + ":" +
      String(mod % 60).padStart(2, "0");
    slots.push({ value, label: formatPickupTime(value) });
  }
  return slots;
}

/* ---------- التخزين المحلي ---------- */

export function readCachedHours() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? normalizeHours(JSON.parse(raw)) : null;
  } catch (_) {
    return null;
  }
}

export function cacheHours(hours) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(normalizeHours(hours)));
  } catch (_) {}
}

/* ---------- قراءة REST ---------- */

async function fetchHours() {
  const { projectId, apiKey } = firebaseConfig;
  const url =
    "https://firestore.googleapis.com/v1/projects/" + projectId +
    "/databases/(default)/documents/" +
    RESTAURANT_HOURS.collection + "/" + RESTAURANT_HOURS.doc +
    "?key=" + encodeURIComponent(apiKey);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), READ_TIMEOUT);

  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    if (res.status === 404) return { ...DEFAULT_HOURS };
    if (!res.ok) throw new Error("hours http " + res.status);

    const f = (await res.json()).fields || {};
    return normalizeHours({
      forceClosed: f.forceClosed?.booleanValue,
      scheduleEnabled: f.scheduleEnabled?.booleanValue,
      openTime: f.openTime?.stringValue,
      closeTime: f.closeTime?.stringValue,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function readHours() {
  try {
    const hours = await fetchHours();
    cacheHours(hours);
    return hours;
  } catch (err) {
    console.error("hours error:", err);
    return readCachedHours() || { ...DEFAULT_HOURS };
  }
}

export function subscribeHours(cb) {
  let stopped = false;
  let unsubscribe = () => {};
  let latest = readCachedHours();
  let delivered = false;

  const emit = (hours) => {
    if (stopped) return;
    latest = normalizeHours(hours);
    delivered = true;
    cacheHours(latest);
    cb(getClosedState(latest));
  };

  if (latest) {
    delivered = true;
    cb(getClosedState(latest));
  }

  fetchHours().then(emit).catch((err) => {
    console.error("hours error:", err);
    if (!delivered) emit(DEFAULT_HOURS);
  });

  import("./firebase.js").then(({ db, doc, onSnapshot }) => {
    if (stopped) return;
    unsubscribe = onSnapshot(
      doc(db, RESTAURANT_HOURS.collection, RESTAURANT_HOURS.doc),
      (snap) => emit(snap.exists() ? snap.data() : DEFAULT_HOURS),
      (err) => console.error("hours listen error:", err)
    );
  }).catch((err) => console.error("hours sdk error:", err));

  // إعادة الفحص كل 30 ثانية كي ينعكس دخول وقت الإغلاق أو الفتح تلقائياً
  const tick = setInterval(() => {
    if (!stopped && latest) cb(getClosedState(latest));
  }, 30000);

  return () => {
    stopped = true;
    clearInterval(tick);
    unsubscribe();
  };
}
