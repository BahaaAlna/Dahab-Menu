/* ============================================================
     محرّك صفحة الطلب — مشترك بين الدليفري والطاولة

   الصفحتان واحدة في كل ما يراه الزبون تقريباً: القائمة نفسها،
   وأزرار الكمية نفسها، والسلة نفسها، وزرّ السلة العائم، ونافذة
   التأكيد بسطورها القابلة للتعديل. والفرق محصور في موضعين:

     • أيّ مفتاح ميزة يحرس الصفحة (delivery أو table).
     • ما يُضاف إلى الطلب قبل إرساله: الدليفري يحتاج اسماً ورقماً
       وعنواناً، والطاولة يكفيها رقم الطاولة.

   فبقي المشترك هنا، ولكل صفحة ملف صغير يمرّر هذين الفرقين.
   ولولا ذلك لتكرّرت أربعمئة سطر مرّتين، ولوجب إصلاح كل عيب
   في موضعين — وهذا أصل أن يُصلَح في أحدهما ويُنسى الآخر.

   تتوقّع هذه الوحدة أن تحمل الصفحة المعرّفات نفسها:
   orderMenu و cartBtn و cartBadge و cartNote و coLines و
   coTotal و coNote و coErr و confirmBtn و checkoutDialog
   و doneDialog. وما عدا ذلك فللصفحة.
   ============================================================ */

import { CURRENCY, PUSH } from "./config.js";
import { subscribeMenu } from "./menu-data.js";
import { loadCart, saveCart } from "./cart-store.js";
import { byOrder, groupBySection, escapeHtml } from "./utils.js";
import { readFeatures, readCachedFeatures } from "./features.js";
import { readHours, readCachedHours, subscribeHours, getClosedState } from "./hours.js";
import { LINK_SUFFIX } from "./dev-mode.js";
import {
  subscribeAutoOffers, subscribePublicCoupons, lookupCoupon, validateCoupon, computePricing,
  rewardLabel, recordCouponUse, normalizeCode, appliesToType,
} from "./promos.js";

const $ = (id) => document.getElementById(id);

/** أرقام عربية للأعداد: عدّاد الزرّ وكميّات الصنف في الموضعين.
 *  أما الأسعار فتبقى بالأرقام اللاتينية كما هي في الموقع كلّه،
 *  والقاعدة: ما يُعَدّ بالعربية وما يُدفَع باللاتينية. */
export function arabicNum(n) {
  return String(n).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[d]);
}

/** يُبلّغ عامل الإشعارات بأن طلباً وصل، فيُرسل Push إلى أجهزة
 *  الموظفين. لا يُنتظر ولا يُعرَض فشله: الطلب حُفظ، واللوحة المفتوحة
 *  تراه على كل حال. والعامل لا يثق بالمعرّف، بل يقرأ الطلب بنفسه.
 *  نصّ عادي و no-cors: طلب بسيط بلا مصافحة CORS تؤخّره.
 *  و keepalive: يكتمل حتى لو أُغلقت الصفحة فوراً. */
function pingPush(id) {
  if (!PUSH.endpoint) return;
  try {
    fetch(PUSH.endpoint, {
      method: "POST",
      mode: "no-cors",
      keepalive: true,
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ id }),
    }).catch(() => {});
  } catch (_) {}
}

/**
 * يُشغّل صفحة الطلب كاملةً.
 *
 * @param {object}   opts
 * @param {string}   opts.feature   مفتاح الميزة الذي يحرس الصفحة
 * @param {Function} opts.buildOrder
 *        تُنادى عند الضغط على «تأكيد وإرسال» ومعها ‎{ items, total }‎.
 *        تُرجع ‎{ error }‎ فتُعرَض الرسالة ويتوقّف الإرسال،
 *        أو ‎{ order }‎ فيُرسَل بعد أن تُضاف إليه الحالة والوقت.
 * @returns {Promise<boolean>} false إن كانت الميزة موقوفة
 */
export async function mountOrderPage({
  feature, buildOrder, onOpenCheckout, onSubmitted, onHoursChange, getOrderType,
}) {
  /* ---------- بوابة الميزة + أوقات العمل (غير حاجبة للرسم) ----------
     نفحص الكاش فوراً: إن علمنا مسبقاً أن الميزة مطفأة أو المطعم مغلق
     نحوّل مباشرة. وإلا نرسم القائمة فوراً من الكاش/REST بينما نتحقّق
     من الخادم بالتوازي، ونحوّل فوراً إن عاد الخادم بالإغلاق أو الإيقاف. */
  const cachedFlags = readCachedFeatures();
  const cachedHours = readCachedHours();
  if (cachedFlags && !cachedFlags[feature]) {
    location.replace("./" + LINK_SUFFIX);
    return false;
  }
  if (cachedHours && getClosedState(cachedHours).closed) {
    location.replace("closed" + LINK_SUFFIX);
    return false;
  }
  if (cachedHours && onHoursChange) onHoursChange(cachedHours);

  // تحقق حيّ بالتوازي مع رسم القائمة دون تأخير ظهور الأصناف
  Promise.all([readFeatures(), readHours()]).then(([flags, hours]) => {
    if (!flags[feature]) {
      location.replace("./" + LINK_SUFFIX);
      return;
    }
    if (getClosedState(hours).closed) {
      location.replace("closed" + LINK_SUFFIX);
      return;
    }
    if (onHoursChange) onHoursChange(hours);
  }).catch(() => {});

  // إن أُغلق المطعم أثناء تصفّح الزبون للصفحة، ينتقل مباشرة إلى صفحة الإغلاق
  subscribeHours(({ closed, hours: nextHours }) => {
    if (closed) {
      location.replace("closed" + LINK_SUFFIX);
      return;
    }
    if (onHoursChange) onHoursChange(nextHours);
  });

  const orderMenu = $("orderMenu");
  const coErr = $("coErr");
  const checkoutDialog = $("checkoutDialog");
  const doneDialog = $("doneDialog");

  /** السلة: معرّف الصنف → الكمية.
   *  تُستعاد من تخزين المتصفح، فلا يُفرغها تحديث الصفحة.
   *  والمحفوظ معرّفات وكميات فقط، أما الأسعار والأسماء فتأتي من
   *  Firestore عند وصول القائمة، وتُطابَق في draw(). */
  const cart = loadCart(feature);
  /** كل الأصناف المعروضة: معرّف → بيانات الصنف */
  const itemsById = new Map();

  /** العروض التلقائية والكوبونات الظاهرة والكوبون المطبَّق حالياً */
  let autoOffers = [];
  let publicCoupons = [];
  let appliedCoupon = null;

  const currentType = () => (getOrderType ? getOrderType() : feature);

  function currentPricing() {
    return computePricing({
      subtotal: cartTotal(),
      orderType: currentType(),
      autoOffers,
      coupon: appliedCoupon,
    });
  }

  function offerIconId(offer) {
    return offer?.rewardType === "free_delivery" ? "scooter" : "tag";
  }

  function offerHeadline(offer) {
    if (!offer) return "";
    if (offer.rewardType === "free_delivery") return "توصيل مجاني!";
    return rewardLabel(offer) + " تلقائياً!";
  }

  function offerSubHtml(offer) {
    if (!offer) return "";
    const rw = escapeHtml(rewardLabel(offer));
    const min = Number(offer.minOrder) || 0;
    if (min > 0) {
      return rw + " للطلبات فوق <b>" + min + " " + CURRENCY + "</b> — يُطبَّق تلقائياً عند التأكيد.";
    }
    return rw + " على طلبك — يُطبَّق تلقائياً عند التأكيد.";
  }

  /** إظهار نافذة العرض الفاخرة مرّة واحدة لكل وضع/جلسة عند وجود عرض تلقائي */
  function maybeShowOfferModal() {
    const dlg = $("offerDialog");
    if (!dlg || dlg.open || checkoutDialog.open || doneDialog.open) return;

    const p = currentPricing();
    const orderType = currentType();
    const candidates = p.auto.applied.length
      ? p.auto.applied
      : p.auto.next
        ? [p.auto.next]
        : [];
    if (!candidates.length) return;

    const primary = candidates.find((o) => o.rewardType === "free_delivery") || candidates[0];
    const seenKey = "dahab:offer-seen:" + orderType + ":" + primary.id;
    try {
      if (sessionStorage.getItem(seenKey) === "1") return;
      sessionStorage.setItem(seenKey, "1");
    } catch (_) {}

    const ic = offerIconId(primary);
    $("offerModalEmblem").innerHTML =
      '<svg class="ic"><use href="assets/img/icons.svg#' + ic + '"></use></svg>';
    $("offerModalTitle").textContent = offerHeadline(primary);
    $("offerModalSub").innerHTML = offerSubHtml(primary);

    const others = candidates.filter((o) => o !== primary);
    const extraEl = $("offerModalExtra");
    if (others.length) {
      extraEl.innerHTML = others
        .map((o) => "• " + escapeHtml(o.title || rewardLabel(o)))
        .join("<br>");
      extraEl.hidden = false;
    } else {
      extraEl.hidden = true;
    }

    dlg.showModal();
  }

  if ($("offerDialog")) {
    const offerDlg = $("offerDialog");
    $("offerModalBtn").addEventListener("click", () => offerDlg.close());
    offerDlg.addEventListener("click", (e) => {
      if (e.target === offerDlg) offerDlg.close();
    });
  }

  if ($("offerDockGo")) {
    $("offerDockGo").addEventListener("click", openCheckout);
  }

  function eligiblePublicCoupons() {
    const orderType = currentType();
    return publicCoupons.filter((c) => appliesToType(c, orderType));
  }

  function renderPublicCoupons() {
    const wrap = $("coPublicCoupons");
    if (!wrap) return;
    const list = eligiblePublicCoupons();
    if (!list.length) {
      wrap.hidden = true;
      wrap.innerHTML = "";
      return;
    }

    wrap.innerHTML = list.map((c) => {
      const used = appliedCoupon && appliedCoupon.code === c.code;
      const min = Number(c.minOrder) || 0;
      return '<button class="pub-chip' + (used ? " is-used" : "") + '" type="button" data-pub-code="' +
        escapeHtml(c.code) + '">' +
        '<b dir="ltr">' + escapeHtml(c.code) + "</b>" +
        "<span>" + escapeHtml(rewardLabel(c)) + (min > 0 ? " · فوق " + min + " " + CURRENCY : "") + "</span>" +
      "</button>";
    }).join("");
    wrap.hidden = false;
  }

  function buildOfferProgressState(p) {
    const { applied, next, remaining } = p.auto;
    if (applied.length) {
      const primary = applied.find((o) => o.rewardType === "free_delivery") || applied[0];
      const labels = applied.map((o) => escapeHtml(o.title || rewardLabel(o))).join(" + ");
      return {
        show: true,
        unlocked: true,
        pct: 100,
        icon: offerIconId(primary),
        html: "مبروك! حصلت على <b>" + labels + "</b>",
      };
    }
    if (next) {
      const min = Number(next.minOrder) || 0;
      const rw = escapeHtml(rewardLabel(next));
      const pct = min > 0 ? Math.min(100, Math.round((p.subtotal / min) * 100)) : 0;
      const html = p.subtotal > 0 && remaining > 0
        ? "أضف <b>" + remaining + " " + CURRENCY + "</b> لتحصل على <b>" + rw + "</b>"
        : rw + " للطلبات فوق <b>" + min + " " + CURRENCY + "</b>";
      return {
        show: true,
        unlocked: false,
        pct,
        icon: offerIconId(next),
        html,
      };
    }
    // إن لم يوجد عرض تلقائي لكن وُجد كوبون ظاهر للزبائن: نعرضه بشريط أنيق
    const pub = eligiblePublicCoupons();
    if (pub.length) {
      const first = pub[0];
      const isApplied = appliedCoupon && appliedCoupon.code === first.code;
      return {
        show: true,
        unlocked: !!isApplied,
        pct: isApplied ? 100 : 0,
        icon: "tag",
        html: isApplied
          ? "تم تطبيق الكوبون <b dir=\"ltr\">" + escapeHtml(first.code) + "</b> — " + escapeHtml(rewardLabel(first))
          : "كوبون خصم متاح: <b dir=\"ltr\">" + escapeHtml(first.code) + "</b> (" + escapeHtml(rewardLabel(first)) + ")",
      };
    }
    return { show: false };
  }

  function renderOfferBanner() {
    const dock = $("offerDock");
    const p = currentPricing();
    const st = buildOfferProgressState(p);

    if (dock) {
      if (!st.show) {
        dock.hidden = true;
      } else {
        $("offerDockIc").innerHTML =
          '<svg class="ic" aria-hidden="true"><use href="assets/img/icons.svg#' + st.icon + '"></use></svg>';
        $("offerDockTxt").innerHTML = st.html;
        $("offerDockFill").style.width = st.pct + "%";
        dock.classList.toggle("is-unlocked", st.unlocked);
        $("offerDockGo").hidden = !(st.unlocked && cart.size > 0);
        dock.hidden = false;
      }
    }

    const coOffer = $("coOffer");
    if (coOffer) {
      if (!st.show) {
        coOffer.hidden = true;
      } else {
        $("coOfferTxt").innerHTML = st.html;
        $("coOfferFill").style.width = st.pct + "%";
        coOffer.classList.toggle("is-unlocked", st.unlocked);
        coOffer.hidden = false;
      }
    }
  }

  function setCouponMsg(text, ok) {
    const el = $("coCouponMsg");
    if (!el) return;
    if (!text) {
      el.hidden = true;
      el.textContent = "";
      el.className = "coupon-msg";
      return;
    }
    el.hidden = false;
    el.textContent = text;
    el.className = "coupon-msg " + (ok ? "is-ok" : "is-err");
  }

  function syncCouponButton() {
    const btn = $("coCouponBtn");
    const input = $("coCouponIn");
    if (!btn || !input) return;
    if (appliedCoupon) {
      btn.textContent = "إزالة";
      input.value = appliedCoupon.code;
      input.readOnly = true;
    } else {
      btn.textContent = "تطبيق";
      input.readOnly = false;
    }
  }

  function renderPricingSummary() {
    const subtotal = cartTotal();
    const orderType = currentType();

    // التحقق من بقاء الكوبون صالحاً بعد تعديل السلة أو تبديل نوع الطلب
    if (appliedCoupon) {
      const check = validateCoupon(appliedCoupon, { orderType, subtotal });
      if (!check.ok) {
        setCouponMsg(check.error, false);
      } else {
        setCouponMsg("تم تطبيق الكوبون " + appliedCoupon.code + " — " + rewardLabel(appliedCoupon), true);
      }
    }

    const p = currentPricing();
    $("coTotal").textContent = p.finalTotal;

    const sumEl = $("coSummary");
    if (!sumEl) return;

    const rows = [];
    const hasPromo = p.totalDiscount > 0 || p.freeDelivery || p.coupon || p.auto.applied.length > 0;
    if (!hasPromo) {
      sumEl.hidden = true;
      sumEl.innerHTML = "";
      return;
    }

    rows.push(
      '<div class="co-sum-row"><span>المجموع الفرعي</span><span>' +
        p.subtotal + " " + CURRENCY + "</span></div>"
    );

    for (const o of p.auto.applied) {
      const val = o.rewardType === "free_delivery"
        ? "توصيل مجاني"
        : "−" + p.autoDiscount + " " + CURRENCY;
      rows.push(
        '<div class="co-sum-row is-disc"><span>عرض تلقائي (' +
          escapeHtml(o.title || rewardLabel(o)) + ")</span><span>" + val + "</span></div>"
      );
    }

    if (p.coupon) {
      const val = p.coupon.rewardType === "free_delivery"
        ? "توصيل مجاني"
        : "−" + p.couponDiscount + " " + CURRENCY;
      rows.push(
        '<div class="co-sum-row is-gold"><span>كوبون (' +
          escapeHtml(p.coupon.code) + ")</span><span>" + val + "</span></div>"
      );
    }

    sumEl.innerHTML = rows.join("");
    sumEl.hidden = false;
  }

  function refreshPromos() {
    renderOfferBanner();
    maybeShowOfferModal();
    renderPublicCoupons();
    if (checkoutDialog.open) renderPricingSummary();
  }

  subscribeAutoOffers((list) => {
    autoOffers = list;
    refreshPromos();
  });

  subscribePublicCoupons((list) => {
    publicCoupons = list;
    refreshPromos();
  });

  if ($("coPublicCoupons")) {
    $("coPublicCoupons").addEventListener("click", (e) => {
      const chip = e.target.closest("[data-pub-code]");
      if (!chip) return;
      const code = chip.dataset.pubCode;
      if (appliedCoupon && appliedCoupon.code === code) {
        appliedCoupon = null;
        $("coCouponIn").value = "";
        syncCouponButton();
        setCouponMsg("", false);
        renderPublicCoupons();
        renderPricingSummary();
        renderOfferBanner();
        return;
      }
      const found = publicCoupons.find((c) => c.code === code);
      if (!found) return;
      const check = validateCoupon(found, {
        orderType: currentType(),
        subtotal: cartTotal(),
      });
      if (!check.ok) {
        setCouponMsg(check.error, false);
        return;
      }
      appliedCoupon = found;
      syncCouponButton();
      setCouponMsg("تم تطبيق الكوبون " + found.code + " — " + rewardLabel(found), true);
      renderPublicCoupons();
      renderPricingSummary();
      renderOfferBanner();
    });
  }

  if ($("coCouponBtn")) {
    const applyOrClear = async () => {
      if (appliedCoupon) {
        appliedCoupon = null;
        $("coCouponIn").value = "";
        syncCouponButton();
        setCouponMsg("", false);
        renderPublicCoupons();
        renderPricingSummary();
        renderOfferBanner();
        return;
      }

      const raw = normalizeCode($("coCouponIn").value);
      if (!raw) {
        setCouponMsg("أدخل كود الكوبون أولاً.", false);
        return;
      }

      const btn = $("coCouponBtn");
      btn.disabled = true;
      btn.textContent = "...";
      try {
        const found = await lookupCoupon(raw);
        const check = validateCoupon(found, {
          orderType: currentType(),
          subtotal: cartTotal(),
        });
        if (!check.ok) {
          setCouponMsg(check.error, false);
          return;
        }
        appliedCoupon = found;
        syncCouponButton();
        setCouponMsg("تم تطبيق الكوبون " + found.code + " — " + rewardLabel(found), true);
        renderPublicCoupons();
        renderPricingSummary();
        renderOfferBanner();
      } catch (err) {
        console.error("coupon lookup error:", err);
        setCouponMsg("تعذّر التحقق من الكوبون حالياً.", false);
      } finally {
        btn.disabled = false;
        syncCouponButton();
      }
    };

    $("coCouponBtn").addEventListener("click", applyOrClear);
    $("coCouponIn").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        applyOrClear();
      }
    });
  }

  /* ============================================================
     أدوات صغيرة
     ============================================================ */

  /** صيغة جمع عربية صحيحة: «صنف واحد / صنفان / ٣ أصناف / ١٥ صنفاً» */
  function countLabel(n) {
    if (n === 1) return "صنف واحد";
    if (n === 2) return "صنفان";
    if (n <= 10) return arabicNum(n) + " أصناف";
    return arabicNum(n) + " صنفاً";
  }

  function cartTotal() {
    let sum = 0;
    for (const [id, qty] of cart) {
      sum += (Number(itemsById.get(id)?.price) || 0) * qty;
    }
    return sum;
  }

  function setBusy(btn, busy, labelWhenIdle) {
    btn.disabled = busy;
    btn.textContent = busy ? "يُرجى الانتظار..." : labelWhenIdle;
  }

  /* ============================================================
     زرّ السلة العائم

     هو وحده باب إتمام الطلب، فيحمل عدد الأصناف ويفتح نافذة التأكيد.
     ============================================================ */

  const cartBtn = $("cartBtn");
  const cartBadge = $("cartBadge");

  /* ============================================================
     رسم قائمة الطعام مع أزرار الكمية
     ============================================================ */

  function controlsHtml(item, qty) {
    if (item.available === false) return "";

    if (qty === 0) {
      return '<button class="qty-add" type="button" data-add="' + item.id +
        '" aria-label="أضف ' + escapeHtml(item.name) + '">+</button>';
    }

    return '<span class="qty">' +
      '<button class="qty-btn" type="button" data-dec="' + item.id + '" aria-label="إنقاص الكمية">−</button>' +
      '<b class="qty-num">' + arabicNum(qty) + '</b>' +
      '<button class="qty-btn" type="button" data-add="' + item.id + '" aria-label="زيادة الكمية">+</button>' +
      '</span>';
  }

  function itemHtml(item) {
    const out = item.available === false;
    const qty = cart.get(item.id) || 0;
    const cls = "item" + (out ? " unavailable" : "") + (qty ? " in-cart" : "");

    return '<div class="' + cls + '" data-row="' + item.id + '">' +
      '<span class="item-name">' + escapeHtml(item.name) + '</span>' +
      '<span class="item-dots"></span>' +
      '<span class="item-price">' + escapeHtml(item.price) + '<small>' + CURRENCY + '</small></span>' +
      controlsHtml(item, qty) +
      '</div>';
  }

  function sectionHtml(section, list) {
    return '<section class="section">' +
      '<div class="section-head">' +
        '<span class="line"></span>' +
        '<span class="section-gem" aria-hidden="true"></span>' +
        '<span class="section-title">' + escapeHtml(section.name) + '</span>' +
        '<span class="section-gem" aria-hidden="true"></span>' +
        '<span class="line"></span>' +
      '</div>' +
      '<div class="items">' + list.map(itemHtml).join("") + '</div>' +
      '</section>';
  }

  let lastSections = [];
  let lastItems = [];

  function draw(sections, items) {
    lastSections = sections;
    lastItems = items;

    itemsById.clear();
    for (const it of items) itemsById.set(it.id, it);

    /* مطابقة السلة مع القائمة الحالية.
       قد تكون السلة مستعادة من تخزين المتصفح منذ قليل أو منذ يوم،
       وقد تكون القائمة تغيّرت: صنف حُذف، أو لم يعد متوفراً. تُحذف
       هذه الأصناف ويُخبَر الزبون، فذلك أفضل من أن ينقص المجموع
       من تلقاء نفسه دون أن يعرف السبب. */
    const goneNames = [];
    let goneUnknown = 0;

    for (const id of [...cart.keys()]) {
      const it = itemsById.get(id);
      if (!it) {
        cart.delete(id);
        goneUnknown += 1;
      } else if (it.available === false) {
        cart.delete(id);
        goneNames.push(it.name);
      }
    }

    if (goneNames.length || goneUnknown) {
      saveCart(feature, cart);
      showCartNote(goneNames, goneUnknown);
    }

    const bySection = groupBySection(items);
    const html = [...sections]
      .sort(byOrder)
      .map((sec) => [sec, bySection[sec.id] || []])
      .filter(([, list]) => list.length > 0)
      .map(([sec, list]) => sectionHtml(sec, list))
      .join("");

    orderMenu.innerHTML =
      html || '<div class="loading"><p>لا توجد أصناف حالياً</p></div>';

    drawCart();
  }

  /** إعادة رسم سطر واحد — أرخص من إعادة رسم القائمة كلها */
  function updateRow(id) {
    const row = orderMenu.querySelector('[data-row="' + id + '"]');
    const item = itemsById.get(id);
    if (row && item) row.outerHTML = itemHtml(item);
    drawCart();
  }

  /* ============================================================
     تنبيه حذف صنف من السلة
     ============================================================ */

  const cartNote = $("cartNote");
  let noteTimer = 0;

  function hideCartNote() {
    clearTimeout(noteTimer);
    cartNote.hidden = true;
  }

  function showCartNote(names, unknownCount) {
    const total = names.length + unknownCount;
    let text;

    if (total === 1 && names.length === 1) {
      text = "«" + names[0] + "» لم يعد متوفراً، وقد حُذف من سلتك.";
    } else if (total === 1) {
      text = "أحد الأصناف لم يعد متوفراً، وقد حُذف من سلتك.";
    } else {
      text = "حُذفت " + total + " أصناف من سلتك لأنها لم تعد متوفرة.";
    }

    // تُستعمل textContent لا innerHTML، لأن الأسماء واردة من قاعدة البيانات
    $("cartNoteText").textContent = text;
    cartNote.hidden = false;

    clearTimeout(noteTimer);
    noteTimer = setTimeout(hideCartNote, 9000);
  }

  $("cartNoteClose").addEventListener("click", hideCartNote);

  function drawCart() {
    const count = [...cart.values()].reduce((a, b) => a + b, 0);

    // السلة الفارغة لا زرّ لها: الزرّ يفتح نافذة التأكيد، ونافذة
    // تأكيد بلا أصناف عبث. وأول صنف يُضاف يُظهره.
    cartBtn.hidden = count === 0;
    cartBadge.textContent = arabicNum(count);
    cartBtn.setAttribute(
      "aria-label",
      "سلة الطلب: " + countLabel(count) + "، المجموع " + cartTotal() + " " + CURRENCY
    );
    renderOfferBanner();
  }

  cartBtn.addEventListener("click", openCheckout);

  orderMenu.addEventListener("click", (e) => {
    const add = e.target.closest("[data-add]");
    const dec = e.target.closest("[data-dec]");
    if (!add && !dec) return;

    const id = add ? add.dataset.add : dec.dataset.dec;
    const qty = cart.get(id) || 0;

    /* هنا ينزل النقصان إلى الصفر فيُحذف الصنف، بخلاف نافذة
       التأكيد: لا زرّ حذف في هذه القائمة، فلو توقّف النقصان عند
       واحد لتعذّر إخراج الصنف من السلة أصلاً. */
    if (add) cart.set(id, Math.min(qty + 1, 99));
    else if (qty <= 1) cart.delete(id);
    else cart.set(id, qty - 1);

    saveCart(feature, cart);
    updateRow(id);
  });

  subscribeMenu(draw, () => {
    orderMenu.innerHTML =
      '<div class="loading" style="color:#f87171;">تعذّر تحميل القائمة. يُرجى التحقق من الاتصال بالإنترنت.</div>';
  });

  /* ============================================================
     التأكيد والإرسال
     ============================================================ */

  function cartLines() {
    return [...cart].map(([id, qty]) => {
      const it = itemsById.get(id);
      return { id, name: it.name, price: Number(it.price) || 0, qty };
    });
  }

  /* ---------- سطور الطلب داخل النافذة ----------
     تُعدَّل من هنا مباشرة: زيادة ونقصان وحذف. فمن فتح النافذة ثم
     بدا له أن يُنقص صنفاً لا يُطالَب بإغلاقها والبحث عن الصنف في
     القائمة خلفها. والتعديل يسري على السلة نفسها، فتُحدَّث معه
     القائمة خلف النافذة وعدّاد الزرّ والمجموع. */

  const coLines = $("coLines");

  /** الصنف الذي ضُغط زرّ حذفه وينتظر جواب «نعم» أو «تراجع».
   *  واحد لا أكثر: سؤالان معاً يربكان. */
  let pendingDelete = null;

  /* سؤال التأكيد يحلّ محلّ السطر نفسه لا فوقه، فلا نافذة ثانية
     فوق نافذة التأكيد، ويرى الزبون أيّ صنف يُسأل عنه في مكانه. */
  function askHtml(l) {
    const id = escapeHtml(l.id);
    return '<div class="co-line is-asking">' +
      '<span class="co-line-name">حذف «' + escapeHtml(l.name) + '» من الطلب؟</span>' +
      '<span class="co-ask">' +
        '<button class="btn-ask is-yes" type="button" data-co-yes="' + id + '">نعم، احذف</button>' +
        '<button class="btn-ask" type="button" data-co-no="' + id + '">تراجع</button>' +
      '</span>' +
    '</div>';
  }

  function lineHtml(l) {
    if (l.id === pendingDelete) return askHtml(l);

    const name = escapeHtml(l.name);
    const id = escapeHtml(l.id);

    /* الكمية واحد: زرّ النقصان معطَّل. فلو حذف عندها لاختفى الصنف
       بضغطة متتابعة لم يقصد صاحبها آخرها، والحذف قرار يُسأل عنه. */
    const atOne = l.qty === 1;

    return '<div class="co-line">' +
      '<span class="co-line-name">' + name + '</span>' +
      '<span class="qty co-line-qty">' +
        '<button class="qty-btn" type="button" data-co-dec="' + id + '"' +
          (atOne ? ' disabled title="لحذف الصنف استعمل زرّ ×"' : '') +
          ' aria-label="إنقاص كمية ' + name + '">−</button>' +
        '<b class="qty-num">' + arabicNum(l.qty) + '</b>' +
        '<button class="qty-btn" type="button" data-co-add="' + id +
          '" aria-label="زيادة كمية ' + name + '">+</button>' +
      '</span>' +
      '<span class="co-line-sum">' + (l.price * l.qty) + ' ' + CURRENCY + '</span>' +
      '<button class="co-line-x" type="button" data-co-del="' + id +
        '" aria-label="حذف ' + name + ' من الطلب">×</button>' +
    '</div>';
  }

  function drawCheckoutLines() {
    coLines.innerHTML = cartLines().map(lineHtml).join("");
    renderOfferBanner();
    renderPricingSummary();

    // الجواب الآمن هو المُركَّز، فلا يحذف ضغطُ مفتاح الإدخال شيئاً
    coLines.querySelector("[data-co-no]")?.focus();
  }

  coLines.addEventListener("click", (e) => {
    const btn = e.target.closest(
      "[data-co-add], [data-co-dec], [data-co-del], [data-co-yes], [data-co-no]"
    );
    if (!btn || btn.disabled) return;

    const { coAdd, coDec, coDel, coYes, coNo } = btn.dataset;
    const id = coAdd || coDec || coDel || coYes || coNo;

    // فتح السؤال وإغلاقه لا يمسّان السلة
    if (coDel || coNo) {
      pendingDelete = coDel ? id : null;
      drawCheckoutLines();
      return;
    }

    const qty = cart.get(id) || 0;

    if (coYes) cart.delete(id);
    else if (coAdd) cart.set(id, Math.min(qty + 1, 99));
    // النقصان لا يحذف أبداً: الحذف طريقه زرّ × وسؤاله وحدهما
    else if (qty > 1) cart.set(id, qty - 1);

    pendingDelete = null;
    saveCart(feature, cart);
    updateRow(id);          // القائمة خلف النافذة وعدّاد الزرّ
    drawCheckoutLines();

    // أُفرغت السلة، فلم يبقَ في النافذة ما يُؤكَّد
    if (cart.size === 0) checkoutDialog.close();
  });

  function openCheckout() {
    coErr.textContent = "";
    pendingDelete = null;   // سؤال مُعلَّق من فتحة سابقة لا معنى له
    drawCheckoutLines();
    if (onOpenCheckout) onOpenCheckout();
    checkoutDialog.showModal();
  }

  $("cancelBtn").addEventListener("click", () => checkoutDialog.close());
  if ($("coCloseX")) $("coCloseX").addEventListener("click", () => checkoutDialog.close());

  checkoutDialog.addEventListener("click", (e) => {
    if (e.target === checkoutDialog) checkoutDialog.close();
  });

  $("confirmBtn").addEventListener("click", async () => {
    coErr.textContent = "";

    const lines = cartLines();
    if (lines.length === 0) {
      coErr.textContent = "السلة فارغة.";
      return;
    }

    const pricing = currentPricing();

    // ما يخصّ كل صفحة: الدليفري يتحقّق من الاسم والرقم والعنوان،
    // والطاولة من رقم الطاولة. والرسالة تأتي من هناك لا من هنا.
    const built = buildOrder({
      // المعرّف أداة الواجهة لا حاجة للمطبخ به، فيبقى شكل الطلب
      // المحفوظ كما هو: اسم وسعر وكمية
      items: lines.map(({ name, price, qty }) => ({ name, price, qty })),
      total: pricing.subtotal,
      finalTotal: pricing.finalTotal,
    });

    if (built.error) {
      coErr.textContent = built.error;
      return;
    }

    const note = $("coNote").value.trim();
    const order = {
      ...built.order,
      total: pricing.finalTotal,
      status: "new",
    };
    if (pricing.totalDiscount > 0 || pricing.freeDelivery || pricing.coupon || pricing.auto.applied.length) {
      order.subtotal = pricing.subtotal;
      order.discount = pricing.totalDiscount;
    }
    if (pricing.freeDelivery) order.freeDelivery = true;
    if (pricing.coupon) {
      order.coupon = {
        code: pricing.coupon.code,
        label: rewardLabel(pricing.coupon),
        discount: pricing.couponDiscount,
      };
    }
    if (pricing.auto.applied.length) {
      order.autoOffer = {
        title: pricing.auto.applied.map((o) => o.title || rewardLabel(o)).join(" + "),
        discount: pricing.autoDiscount,
      };
    }
    if (note) order.note = note;

    const btn = $("confirmBtn");
    setBusy(btn, true);

    try {
      const { db, collection, addDoc, serverTimestamp } = await import("./firebase.js");
      order.createdAt = serverTimestamp();
      const ref = await addDoc(collection(db, "orders"), order);
      if (pricing.coupon) recordCouponUse(pricing.coupon.code);
      pingPush(ref.id);

      // أُفرغت السلة بالكامل، فالرسم الكامل هنا في محلّه
      cart.clear();
      appliedCoupon = null;
      if ($("coCouponIn")) $("coCouponIn").value = "";
      syncCouponButton();
      setCouponMsg("", false);
      saveCart(feature, cart);
      hideCartNote();
      draw(lastSections, lastItems);
      checkoutDialog.close();
      if (onSubmitted) onSubmitted(order);
      doneDialog.showModal();
    } catch (err) {
      // يبقى السبب التقني في الكونسول، فالزبون يحتاج أن يعرف ما يفعل
      // لا ما حدث
      console.error("order error:", err);
      coErr.textContent =
        err?.code === "permission-denied"
          ? (feature === "table"
              ? "هذا الرمز لم يعد صالحاً. يُرجى مسح الرمز الحالي على طاولتك أو مناداة النادل."
              : "تعذّر استقبال الطلب حالياً. يُرجى الاتصال بنا وسنسجّله لك.")
          : "لم يصل الطلب. يُرجى التحقق من الإنترنت وإعادة المحاولة.";
    } finally {
      setBusy(btn, false, "تأكيد وإرسال");
    }
  });

  $("doneBtn").addEventListener("click", () => doneDialog.close());

  return { ok: true, refreshPromos };
}
