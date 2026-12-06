/* ============================================================
     الكوبونات والعروض التلقائية — منطق مشترك بين الزبون واللوحة

   نوعان من العروض:
     ١. كوبون بكود (coupons/{CODE}): يكتبه الزبون عند تأكيد الطلب.
        القراءة بـ getDoc للكود المكتوب وحده (لا كشف لقائمة الكوبونات).
     ٢. عرض تلقائي (auto_offers/{id}): يُطبَّق تلقائياً فور بلوغ
        الحد الأدنى للطلب (مثل: توصيل مجاني فوق 1000 ل.س، أو خصم %).

   كل عرض يحمل:
     • rewardType: "percent" | "fixed" | "free_delivery"
     • value:      النسبة (1..100) أو المبلغ بالليرة (0 للتوصيل المجاني)
     • appliesTo:  ["delivery", "pickup", "table"] (يحدّدها المدير)
     • minOrder:   الحد الأدنى للمجموع (0 = بلا حد)
     • expiresAt:  "YYYY-MM-DD" اختياري (تاريخ الانتهاء بتوقيت سوريا)
     • active:     boolean
     • (للكوبون):  code, maxUses (0 = غير محدود), usedCount
     • (للتلقائي): title
   ============================================================ */

import { PROMOS, CURRENCY } from "./config.js";

let fbPromise = null;
const loadFb = () => (fbPromise ||= import("./firebase.js"));

export const ORDER_TYPES = ["delivery", "pickup", "table"];

export const ORDER_TYPE_LABELS = {
  delivery: "توصيل",
  pickup: "استلام",
  table: "طاولة",
};

/** توحيد كود الكوبون: أحرف لاتينية وأرقام وشرطة، كبيرة بلا فراغات */
export function normalizeCode(raw) {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, "");
}

/** تاريخ اليوم بتوقيت سوريا بصيغة YYYY-MM-DD لمقارنة تاريخ الانتهاء */
export function syriaTodayYmd() {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Damascus",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const get = (t) => parts.find((p) => p.type === t)?.value || "";
    return get("year") + "-" + get("month") + "-" + get("day");
  } catch (_) {
    const d = new Date(Date.now() + 3 * 3600000);
    const p = (x) => String(x).padStart(2, "0");
    return d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate());
  }
}

export function isExpired(promo) {
  if (!promo?.expiresAt) return false;
  return syriaTodayYmd() > String(promo.expiresAt);
}

/** نص قصير يصف المكافأة: «خصم ١٥٪» أو «خصم ٥٠ ل.س» أو «توصيل مجاني» */
export function rewardLabel(promo) {
  if (!promo) return "";
  if (promo.rewardType === "free_delivery") return "توصيل مجاني";
  const v = Number(promo.value) || 0;
  if (promo.rewardType === "percent") return "خصم " + v + "%";
  return "خصم " + v + " " + CURRENCY;
}

/** حساب قيمة الخصم بالليرة على مجموع فرعي معطى */
export function calcDiscount(promo, subtotal) {
  if (!promo || subtotal <= 0) return 0;
  if (promo.rewardType === "free_delivery") return 0;
  const v = Number(promo.value) || 0;
  if (v <= 0) return 0;
  if (promo.rewardType === "percent") {
    return Math.min(subtotal, Math.round((subtotal * Math.min(v, 100)) / 100));
  }
  return Math.min(subtotal, Math.round(v));
}

/** هل ينطبق العرض على نوع الطلب الحالي؟ */
export function appliesToType(promo, orderType) {
  if (!promo) return false;
  if (promo.rewardType === "free_delivery" && orderType !== "delivery") return false;
  const list = Array.isArray(promo.appliesTo) ? promo.appliesTo : ORDER_TYPES;
  return list.includes(orderType);
}

/** التحقق من صلاحية كوبون للطلب الحالي — يُعيد { ok, error, discount, freeDelivery } */
export function validateCoupon(coupon, { orderType, subtotal }) {
  if (!coupon) return { ok: false, error: "كود الكوبون غير صحيح." };
  if (coupon.active !== true) return { ok: false, error: "هذا الكوبون متوقّف حالياً." };
  if (isExpired(coupon)) return { ok: false, error: "انتهت صلاحية هذا الكوبون." };

  const maxUses = Number(coupon.maxUses) || 0;
  const usedCount = Number(coupon.usedCount) || 0;
  if (maxUses > 0 && usedCount >= maxUses) {
    return { ok: false, error: "وصل هذا الكوبون إلى الحد الأقصى للاستخدام." };
  }

  if (!appliesToType(coupon, orderType)) {
    const allowed = (Array.isArray(coupon.appliesTo) ? coupon.appliesTo : [])
      .map((t) => ORDER_TYPE_LABELS[t] || t)
      .join(" أو ");
    return {
      ok: false,
      error: allowed
        ? "هذا الكوبون مخصّص لطلبات: " + allowed + " فقط."
        : "هذا الكوبون غير متاح لهذا النوع من الطلبات.",
    };
  }

  const min = Number(coupon.minOrder) || 0;
  if (min > 0 && subtotal < min) {
    return {
      ok: false,
      error: "الحد الأدنى لاستخدام هذا الكوبون " + min + " " + CURRENCY + ".",
    };
  }

  return {
    ok: true,
    discount: calcDiscount(coupon, subtotal),
    freeDelivery: coupon.rewardType === "free_delivery",
  };
}

/** جلب كوبون واحد من Firestore بالكود الذي كتبه الزبون */
export async function lookupCoupon(rawCode) {
  const code = normalizeCode(rawCode);
  if (!code || code.length < 2 || code.length > 32) return null;

  const { db, doc, getDoc } = await loadFb();
  const snap = await getDoc(doc(db, PROMOS.coupons, code));
  if (!snap.exists()) return null;
  return { id: snap.id, code: snap.id, ...snap.data() };
}

/** زيادة عدّاد استخدام الكوبون بمقدار 1 بعد نجاح إرسال الطلب */
export function recordCouponUse(code) {
  if (!code) return;
  loadFb()
    .then(({ db, doc, updateDoc, increment }) =>
      updateDoc(doc(db, PROMOS.coupons, code), { usedCount: increment(1) })
    )
    .catch((err) => {
      console.error("coupon increment error:", err);
    });
}

/** الاستماع للكوبونات الظاهرة للزبائن (showPublic == true) */
export function subscribePublicCoupons(cb) {
  let stopped = false;
  let unsub = () => {};

  loadFb()
    .then(({ db, collection, onSnapshot, query, where }) => {
      if (stopped) return;
      unsub = onSnapshot(
        query(
          collection(db, PROMOS.coupons),
          where("showPublic", "==", true)
        ),
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, code: d.id, ...d.data() }))
            .filter((c) => {
              if (c.active !== true || isExpired(c)) return false;
              const max = Number(c.maxUses) || 0;
              const used = Number(c.usedCount) || 0;
              return !(max > 0 && used >= max);
            });
          cb(list);
        },
        (err) => {
          console.error("public coupons error:", err);
          cb([]);
        }
      );
    })
    .catch((err) => {
      console.error("public coupons sdk error:", err);
      cb([]);
    });

  return () => {
    stopped = true;
    unsub();
  };
}

/** الاستماع للعروض التلقائية الفعّالة */
export function subscribeAutoOffers(cb) {
  let stopped = false;
  let unsub = () => {};

  loadFb()
    .then(({ db, collection, onSnapshot }) => {
      if (stopped) return;
      unsub = onSnapshot(
        collection(db, PROMOS.autoOffers),
        (snap) => {
          const list = snap.docs
            .map((d) => ({ id: d.id, ...d.data() }))
            .filter((o) => o.active === true && !isExpired(o));
          cb(list);
        },
        (err) => {
          console.error("auto_offers error:", err);
          cb([]);
        }
      );
    })
    .catch((err) => {
      console.error("auto_offers sdk error:", err);
      cb([]);
    });

  return () => {
    stopped = true;
    unsub();
  };
}

/**
 * تقييم العروض التلقائية لنوع الطلب والمجموع الحالي:
 *   • active: قائمة العروض المتحقّقة فعلاً (نختار أفضل خصم مالي + توصيل مجاني إن وُجد)
 *   • next:   أقرب عرض لم يتحقّق بعد لعرض شريط تشجيعي («أضف X ل.س لتحصل على...»)
 */
export function evaluateAutoOffers(offers, { orderType, subtotal }) {
  const eligible = (offers || []).filter(
    (o) => o.active === true && !isExpired(o) && appliesToType(o, orderType)
  );

  const unlocked = eligible.filter((o) => subtotal >= (Number(o.minOrder) || 0));
  const locked = eligible
    .filter((o) => subtotal < (Number(o.minOrder) || 0))
    .sort((a, b) => (Number(a.minOrder) || 0) - (Number(b.minOrder) || 0));

  // توصيل مجاني: أول عرض يفعّله
  const freeDelOffer = unlocked.find((o) => o.rewardType === "free_delivery") || null;

  // أفضل خصم مالي بين العروض المتحقّقة
  let bestMoneyOffer = null;
  let bestMoneyDiscount = 0;
  for (const o of unlocked) {
    const d = calcDiscount(o, subtotal);
    if (d > bestMoneyDiscount) {
      bestMoneyDiscount = d;
      bestMoneyOffer = o;
    }
  }

  const applied = [];
  if (bestMoneyOffer) applied.push(bestMoneyOffer);
  if (freeDelOffer && freeDelOffer !== bestMoneyOffer) applied.push(freeDelOffer);

  return {
    applied,
    discount: bestMoneyDiscount,
    freeDelivery: !!freeDelOffer,
    next: locked[0] || null,
    remaining: locked[0] ? Math.max(0, (Number(locked[0].minOrder) || 0) - subtotal) : 0,
  };
}

/** حساب الإجمالي النهائي مع دمج العرض التلقائي والكوبون */
export function computePricing({ subtotal, orderType, autoOffers, coupon }) {
  const auto = evaluateAutoOffers(autoOffers, { orderType, subtotal });

  let couponValid = null;
  let couponDiscount = 0;
  let couponFreeDelivery = false;

  if (coupon) {
    const check = validateCoupon(coupon, { orderType, subtotal });
    if (check.ok) {
      couponValid = coupon;
      couponDiscount = check.discount;
      couponFreeDelivery = check.freeDelivery;
    }
  }

  const totalDiscount = Math.min(subtotal, auto.discount + couponDiscount);
  const finalTotal = Math.max(0, subtotal - totalDiscount);

  return {
    subtotal,
    auto,
    coupon: couponValid,
    couponDiscount,
    autoDiscount: auto.discount,
    totalDiscount,
    freeDelivery: auto.freeDelivery || couponFreeDelivery,
    finalTotal,
  };
}
