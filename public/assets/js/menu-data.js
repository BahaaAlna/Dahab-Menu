/* ============================================================
     تحميل قائمة الطعام — مصدر واحد لصفحة القائمة وصفحة الطلب

   السرعة أولاً (مثل مفاتيح الميزات):
     ١. آخر نسخة محفوظة في تخزين المتصفح (dahab:menu) — تُرسَم فوراً (0ms).
     ٢. قراءة REST خفيفة لوثيقة menu_public/current دون انتظار مكتبة Firebase.
     ٣. استماع مباشر عبر مكتبة Firebase يُحمَّل في الخلفية بعد رسم القائمة،
        فتصل أي تعديلات في الأسعار أو التوفّر لحظياً دون تحديث الصفحة.

   وإذا غابت الوثيقة المجمّعة (menu_public/current) يُرجَع تلقائياً إلى
   المجموعات الأصلية (menu_sections + menu_items) كمسار طوارئ.
   ============================================================ */

import { COLLECTIONS, PUBLIC_MENU, firebaseConfig } from "./config.js";

const CACHE_KEY = "dahab:menu";
const READ_TIMEOUT = 8000;

/** حارس المعرّفات: يضمن وجود id ثابت لكل صنف لحفظ السلة بشكل سليم */
function withIds(items) {
  return items.map((it) =>
    it && it.id
      ? it
      : { ...it, id: (it?.sectionId || "?") + ":" + (it?.name || "?") }
  );
}

/** فكّ ترميز قيم Firestore REST JSON إلى قيم JavaScript عادية */
function fromFsValue(v) {
  if (!v || typeof v !== "object") return null;
  if ("stringValue" in v) return v.stringValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("nullValue" in v) return null;
  if ("arrayValue" in v) {
    return Array.isArray(v.arrayValue.values)
      ? v.arrayValue.values.map(fromFsValue)
      : [];
  }
  if ("mapValue" in v) {
    const out = {};
    const fields = v.mapValue.fields || {};
    for (const [k, val] of Object.entries(fields)) out[k] = fromFsValue(val);
    return out;
  }
  return null;
}

function normalizeMenu(data) {
  if (!data || !Array.isArray(data.sections) || !Array.isArray(data.items)) {
    return null;
  }
  return {
    sections: data.sections,
    items: withIds(data.items),
    updatedAt: Number(data.updatedAt) || 0,
  };
}

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? normalizeMenu(JSON.parse(raw)) : null;
  } catch (_) {
    return null;
  }
}

function writeCache(menu) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(menu));
  } catch (_) {}
}

/** قراءة سريعة عبر REST لوثيقة القائمة المجمّعة (بلا مكتبة Firebase) */
async function fetchMenuRest() {
  const { projectId, apiKey } = firebaseConfig;
  const url =
    "https://firestore.googleapis.com/v1/projects/" + projectId +
    "/databases/(default)/documents/" +
    PUBLIC_MENU.collection + "/" + PUBLIC_MENU.doc +
    "?key=" + encodeURIComponent(apiKey);

  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), READ_TIMEOUT) : null;

  try {
    const res = await fetch(url, {
      signal: ctrl ? ctrl.signal : undefined,
      cache: "no-store",
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error("menu http " + res.status);

    const body = await res.json();
    const fields = body?.fields || {};
    return normalizeMenu({
      sections: fromFsValue(fields.sections),
      items: fromFsValue(fields.items),
      updatedAt: fromFsValue(fields.updatedAt),
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** جلب صامت للقائمة في الخلفية (تستدعيه صفحة الترحيب ليصبح فتح القائمة والطلب فورياً) */
export function prefetchMenu() {
  fetchMenuRest()
    .then((menu) => {
      if (menu) writeCache(menu);
    })
    .catch(() => {});
}

/**
 * يراقب قائمة الطعام ويعيد التحديثات مباشرة:
 *   ١. الكاش المحلي فوراً (0ms)
 *   ٢. قراءة REST السريعة (أو الطلب المبكّر من <head>)
 *   ٣. استماع مباشر عبر Firebase SDK في الخلفية
 */
export function subscribeMenu(onData, onError) {
  let lastSig = "";
  let delivered = false;
  let fellBack = false;

  const deliver = (menu) => {
    if (!menu) return;
    const sig = menu.updatedAt
      ? "u:" + menu.updatedAt + ":" + menu.items.length
      : JSON.stringify(menu.items.length) + ":" + JSON.stringify(menu.sections.length) + ":" +
          menu.items.map((i) => i.id + "=" + i.price + (i.available === false ? "0" : "1")).join("|");
    if (delivered && sig === lastSig) return;
    lastSig = sig;
    delivered = true;
    writeCache(menu);
    onData(menu.sections, menu.items);
  };

  // ١. الكاش المحلي: رسم فوري في الإطار الأول
  const cached = readCache();
  if (cached) deliver(cached);

  // ٢. قراءة REST السريعة (بإعادة استعمال الطلب المبكّر من <head> إن وُجد)
  const early = window.__dahabMenu;
  if (early) delete window.__dahabMenu;

  const restRead = early
    ? early.then((body) => {
        if (!body || !body.fields) return null;
        return normalizeMenu({
          sections: fromFsValue(body.fields.sections),
          items: fromFsValue(body.fields.items),
          updatedAt: fromFsValue(body.fields.updatedAt),
        });
      })
    : fetchMenuRest();

  restRead
    .then((menu) => {
      if (menu) deliver(menu);
    })
    .catch((err) => {
      console.error("menu REST error:", err);
    });

  // ٣. الاستماع المباشر عبر مكتبة Firebase (يُحمَّل كسولاً في الخلفية بعد الرسم)
  import("./firebase.js")
    .then(({ db, doc, collection, onSnapshot, query, orderBy }) => {
      const useFallback = () => {
        if (fellBack) return;
        fellBack = true;
        console.warn("menu_public غير متوفرة — جرى الرجوع إلى المجموعات الأصلية.");

        let sections = [];
        let items = [];
        let sectionsLoaded = false;
        let itemsLoaded = false;

        const redraw = () => {
          if (sectionsLoaded && itemsLoaded) {
            deliver(normalizeMenu({ sections, items, updatedAt: 0 }));
          }
        };

        onSnapshot(
          query(collection(db, COLLECTIONS.sections), orderBy("order")),
          (snap) => {
            sections = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
            sectionsLoaded = true;
            redraw();
          },
          (err) => {
            console.error("sections error:", err);
            if (!delivered) onError?.(err);
          }
        );

        onSnapshot(
          collection(db, COLLECTIONS.items),
          (snap) => {
            items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
            itemsLoaded = true;
            redraw();
          },
          (err) => {
            console.error("items error:", err);
            if (!delivered) onError?.(err);
          }
        );
      };

      onSnapshot(
        doc(db, PUBLIC_MENU.collection, PUBLIC_MENU.doc),
        (snap) => {
          const menu = snap.exists() ? normalizeMenu(snap.data()) : null;
          if (menu) deliver(menu);
          else useFallback();
        },
        (err) => {
          console.error("menu_public error:", err);
          useFallback();
        }
      );
    })
    .catch((err) => {
      console.error("menu sdk error:", err);
      if (!delivered) onError?.(err);
    });
}
