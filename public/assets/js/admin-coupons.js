/* ============================================================
     إدارة الكوبونات والعروض التلقائية في لوحة الإدارة
   ============================================================ */

import {
  db, collection, doc, setDoc, addDoc, updateDoc, deleteDoc,
  onSnapshot, serverTimestamp,
} from "./firebase.js";
import { PROMOS, CURRENCY } from "./config.js";
import { escapeHtml } from "./utils.js";
import {
  ORDER_TYPES, ORDER_TYPE_LABELS, normalizeCode, isExpired, rewardLabel,
} from "./promos.js";
import { mountDatePicker } from "./date-picker.js";

const $ = (id) => document.getElementById(id);

function arabicNum(n) {
  return String(n).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[d]);
}

function randomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "DAHAB";
  for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export function mountCoupons(toast) {
  /* ---------- التبديل بين التبويبين الفرعيين ---------- */
  const promoTabs = $("promoTabs");
  const subCoupons = $("promoSubCoupons");
  const subAuto = $("promoSubAuto");

  promoTabs.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-ptab]");
    if (!btn) return;
    const isAuto = btn.dataset.ptab === "auto";
    for (const b of promoTabs.querySelectorAll("[data-ptab]")) {
      b.classList.toggle("is-on", b === btn);
    }
    subCoupons.hidden = isAuto;
    subAuto.hidden = !isAuto;
  });

  /* ---------- أدوات أزرار الاختيار المشتركة ---------- */
  function syncAppliesForReward(appliesWrap, rewardType) {
    for (const b of appliesWrap.querySelectorAll("[data-ap]")) {
      if (rewardType === "free_delivery") {
        const isDel = b.dataset.ap === "delivery";
        b.classList.toggle("is-on", isDel);
        b.disabled = !isDel;
      } else {
        b.disabled = false;
      }
    }
  }

  function readApplies(appliesWrap) {
    return [...appliesWrap.querySelectorAll("[data-ap].is-on")].map((b) => b.dataset.ap);
  }

  function setApplies(appliesWrap, list) {
    const set = new Set(Array.isArray(list) && list.length ? list : ORDER_TYPES);
    for (const b of appliesWrap.querySelectorAll("[data-ap]")) {
      b.classList.toggle("is-on", set.has(b.dataset.ap));
    }
  }

  function bindAppliesToggle(appliesWrap) {
    appliesWrap.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-ap]");
      if (!btn || btn.disabled) return;
      btn.classList.toggle("is-on");
    });
  }

  /* ============================================================
     1. كوبونات الخصم (بكود)
     ============================================================ */

  let coupons = [];
  let editingCode = null;
  let cpReward = "percent";

  const cpRewardPills = $("cpRewardPills");
  const cpAppliesPills = $("cpAppliesPills");
  const cpValueWrap = $("cpValueWrap");
  const cpValueLbl = $("cpValueLbl");
  const cpValue = $("cpValue");
  const cpErr = $("cpErr");
  const cpShowPublic = $("cpShowPublic");
  const cpExpiresDp = mountDatePicker($("cpExpires"), {
    placeholder: "بلا تاريخ انتهاء",
    optional: true,
  });

  function setCpReward(rw) {
    cpReward = rw;
    for (const b of cpRewardPills.querySelectorAll("[data-rw]")) {
      b.classList.toggle("is-on", b.dataset.rw === rw);
    }
    cpValueWrap.hidden = rw === "free_delivery";
    if (rw === "percent") {
      cpValueLbl.textContent = "نسبة الخصم (%)";
      cpValue.placeholder = "مثلاً: 15";
      cpValue.max = "100";
    } else if (rw === "fixed") {
      cpValueLbl.textContent = "قيمة الخصم (" + CURRENCY + ")";
      cpValue.placeholder = "مثلاً: 50";
      cpValue.removeAttribute("max");
    }
    syncAppliesForReward(cpAppliesPills, rw);
  }

  cpRewardPills.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-rw]");
    if (btn) setCpReward(btn.dataset.rw);
  });
  bindAppliesToggle(cpAppliesPills);

  $("cpGenBtn").addEventListener("click", () => {
    if ($("cpCode").disabled) return;
    $("cpCode").value = randomCode();
  });

  function resetCouponForm() {
    editingCode = null;
    $("cpFormHead").textContent = "إضافة كوبون خصم جديد";
    $("cpSaveBtn").textContent = "إضافة الكوبون";
    $("cpCancelBtn").hidden = true;
    $("cpCode").disabled = false;
    $("cpCode").value = "";
    cpValue.value = "";
    $("cpMinOrder").value = "";
    $("cpMaxUses").value = "";
    $("cpExpires").value = "";
    cpExpiresDp.sync();
    cpShowPublic.checked = true;
    cpErr.textContent = "";
    setCpReward("percent");
    setApplies(cpAppliesPills, ORDER_TYPES);
  }

  $("cpCancelBtn").addEventListener("click", resetCouponForm);

  $("couponForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    cpErr.textContent = "";

    const code = editingCode || normalizeCode($("cpCode").value);
    if (!code || code.length < 2) {
      cpErr.textContent = "اكتب كوداً من حرفين أو أرقام لاتينية على الأقل (مثل DAHAB10).";
      return;
    }

    const value = cpReward === "free_delivery" ? 0 : Number(cpValue.value);
    if (cpReward === "percent" && (!Number.isFinite(value) || value < 1 || value > 100)) {
      cpErr.textContent = "نسبة الخصم يجب أن تكون بين 1 و 100.";
      return;
    }
    if (cpReward === "fixed" && (!Number.isFinite(value) || value <= 0)) {
      cpErr.textContent = "أدخل قيمة خصم صحيحة أكبر من صفر.";
      return;
    }

    const appliesTo = cpReward === "free_delivery" ? ["delivery"] : readApplies(cpAppliesPills);
    if (!appliesTo.length) {
      cpErr.textContent = "اختر نوع طلب واحد على الأقل يشمله الكوبون.";
      return;
    }

    const minOrder = Math.max(0, Math.round(Number($("cpMinOrder").value) || 0));
    const maxUses = Math.max(0, Math.round(Number($("cpMaxUses").value) || 0));
    const expiresAt = $("cpExpires").value || "";
    const showPublic = cpShowPublic.checked;

    if (!editingCode && coupons.some((c) => c.id === code)) {
      cpErr.textContent = "هذا الكود موجود مسبقاً. يمكنك تعديله من القائمة أدناه.";
      return;
    }

    const btn = $("cpSaveBtn");
    btn.disabled = true;
    try {
      const existing = editingCode ? coupons.find((c) => c.id === editingCode) : null;
      await setDoc(doc(db, PROMOS.coupons, code), {
        code,
        rewardType: cpReward,
        value: Math.round(value),
        appliesTo,
        minOrder,
        maxUses,
        expiresAt,
        showPublic,
        active: existing ? existing.active !== false : true,
        usedCount: existing ? Number(existing.usedCount) || 0 : 0,
        updatedAt: serverTimestamp(),
      }, { merge: true });

      toast(editingCode ? "تم تحديث الكوبون" : "تمت إضافة الكوبون " + code);
      resetCouponForm();
    } catch (err) {
      console.error("save coupon error:", err);
      cpErr.textContent = "تعذّر حفظ الكوبون. تأكّد من نشر قواعد Firestore الجديدة.";
    } finally {
      btn.disabled = false;
    }
  });

  function couponStatus(c) {
    if (c.active !== true) return { cls: "", text: "متوقّف" };
    if (isExpired(c)) return { cls: "is-bad", text: "منتهي الصلاحية" };
    const max = Number(c.maxUses) || 0;
    const used = Number(c.usedCount) || 0;
    if (max > 0 && used >= max) return { cls: "is-bad", text: "اكتمل الحد" };
    return { cls: "is-live", text: "فعّال" };
  }

  function renderCoupons() {
    const listEl = $("couponsList");
    $("cpTabCount").textContent = arabicNum(coupons.length);

    if (!coupons.length) {
      listEl.innerHTML = '<p class="pane-note">لا توجد كوبونات خصم بعد. أضف أول كوبون من النموذج أعلاه.</p>';
      return;
    }

    listEl.innerHTML = coupons.map((c) => {
      const st = couponStatus(c);
      const applies = (Array.isArray(c.appliesTo) ? c.appliesTo : ORDER_TYPES)
        .map((t) => ORDER_TYPE_LABELS[t] || t)
        .join(" · ");
      const used = Number(c.usedCount) || 0;
      const max = Number(c.maxUses) || 0;
      const meta = [
        "يشمل: " + applies,
        c.showPublic === true ? "ظاهر للزبائن" : "كود سريّ",
        c.minOrder > 0 ? "الحد الأدنى: " + c.minOrder + " " + CURRENCY : "بلا حد أدنى",
        max > 0
          ? "الاستخدام: " + arabicNum(used) + " من " + arabicNum(max)
          : "الاستخدام: " + arabicNum(used) + " (غير محدود)",
        c.expiresAt ? "ينتهي: " + c.expiresAt : "بلا تاريخ انتهاء",
      ];

      return '<article class="promo-card' + (c.active === true ? "" : " is-off") + '" data-cp="' + escapeHtml(c.id) + '">' +
        '<div class="promo-card-top">' +
          '<div class="promo-card-title">' +
            '<span class="promo-code-badge" dir="ltr">' + escapeHtml(c.id) + "</span>" +
            '<span class="promo-reward-badge">' + escapeHtml(rewardLabel(c)) + "</span>" +
          "</div>" +
          '<span class="promo-state ' + st.cls + '">' + st.text + "</span>" +
        "</div>" +
        '<div class="promo-meta">' + meta.map((m) => "<span>" + escapeHtml(m) + "</span>").join("") + "</div>" +
        '<div class="promo-card-foot">' +
          '<label class="promo-switch-lbl">' +
            '<input type="checkbox" class="switch" data-cp-toggle="' + escapeHtml(c.id) + '"' +
              (c.active === true ? " checked" : "") + ">" +
            '<span class="switch-track" aria-hidden="true"></span>' +
            "<span>" + (c.active === true ? "مفعّل" : "متوقّف") + "</span>" +
          "</label>" +
          '<div class="promo-card-acts">' +
            '<button class="btn ghost small" type="button" data-cp-edit="' + escapeHtml(c.id) + '">تعديل</button>' +
            '<button class="btn ghost small qr-del" type="button" data-cp-del="' + escapeHtml(c.id) + '">حذف</button>' +
          "</div>" +
        "</div>" +
      "</article>";
    }).join("");
  }

  $("couponsList").addEventListener("change", async (e) => {
    const sw = e.target.closest("[data-cp-toggle]");
    if (!sw) return;
    const code = sw.dataset.cpToggle;
    const active = sw.checked;
    try {
      await updateDoc(doc(db, PROMOS.coupons, code), { active, updatedAt: serverTimestamp() });
      toast(active ? "تم تفعيل الكوبون" : "تم إيقاف الكوبون");
    } catch (err) {
      sw.checked = !active;
      toast("تعذّر تحديث الكوبون", true);
      console.error(err);
    }
  });

  $("couponsList").addEventListener("click", async (e) => {
    const editBtn = e.target.closest("[data-cp-edit]");
    if (editBtn) {
      const c = coupons.find((x) => x.id === editBtn.dataset.cpEdit);
      if (!c) return;
      editingCode = c.id;
      $("cpFormHead").textContent = "تعديل الكوبون " + c.id;
      $("cpSaveBtn").textContent = "حفظ التعديل";
      $("cpCancelBtn").hidden = false;
      $("cpCode").value = c.id;
      $("cpCode").disabled = true;
      setCpReward(c.rewardType || "percent");
      cpValue.value = c.value || "";
      setApplies(cpAppliesPills, c.appliesTo);
      syncAppliesForReward(cpAppliesPills, c.rewardType || "percent");
      $("cpMinOrder").value = c.minOrder || "";
      $("cpMaxUses").value = c.maxUses || "";
      $("cpExpires").value = c.expiresAt || "";
      cpExpiresDp.sync();
      cpShowPublic.checked = c.showPublic === true;
      cpErr.textContent = "";
      $("couponForm").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    const delBtn = e.target.closest("[data-cp-del]");
    if (delBtn) {
      const code = delBtn.dataset.cpDel;
      if (!confirm("حذف الكوبون " + code + " نهائياً؟")) return;
      try {
        await deleteDoc(doc(db, PROMOS.coupons, code));
        if (editingCode === code) resetCouponForm();
        toast("تم حذف الكوبون");
      } catch (err) {
        toast("تعذّر حذف الكوبون", true);
        console.error(err);
      }
    }
  });

  /* ============================================================
     2. العروض التلقائية (Auto-Triggers)
     ============================================================ */

  let autoOffers = [];
  let editingAutoId = null;
  let aoReward = "free_delivery";

  const aoRewardPills = $("aoRewardPills");
  const aoAppliesPills = $("aoAppliesPills");
  const aoValueWrap = $("aoValueWrap");
  const aoValueLbl = $("aoValueLbl");
  const aoValue = $("aoValue");
  const aoErr = $("aoErr");
  const aoExpiresDp = mountDatePicker($("aoExpires"), {
    placeholder: "بلا تاريخ انتهاء",
    optional: true,
  });

  function setAoReward(rw) {
    aoReward = rw;
    for (const b of aoRewardPills.querySelectorAll("[data-rw]")) {
      b.classList.toggle("is-on", b.dataset.rw === rw);
    }
    aoValueWrap.hidden = rw === "free_delivery";
    if (rw === "percent") {
      aoValueLbl.textContent = "نسبة الخصم (%)";
      aoValue.placeholder = "مثلاً: 10";
      aoValue.max = "100";
    } else if (rw === "fixed") {
      aoValueLbl.textContent = "قيمة الخصم (" + CURRENCY + ")";
      aoValue.placeholder = "مثلاً: 100";
      aoValue.removeAttribute("max");
    }
    syncAppliesForReward(aoAppliesPills, rw);
  }

  aoRewardPills.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-rw]");
    if (btn) setAoReward(btn.dataset.rw);
  });
  bindAppliesToggle(aoAppliesPills);

  function resetAutoForm() {
    editingAutoId = null;
    $("aoFormHead").textContent = "إضافة عرض تلقائي جديد";
    $("aoSaveBtn").textContent = "إضافة العرض التلقائي";
    $("aoCancelBtn").hidden = true;
    $("aoMinOrder").value = "";
    aoValue.value = "";
    $("aoTitle").value = "";
    $("aoExpires").value = "";
    aoExpiresDp.sync();
    aoErr.textContent = "";
    setAoReward("free_delivery");
  }

  $("aoCancelBtn").addEventListener("click", resetAutoForm);

  $("autoOfferForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    aoErr.textContent = "";

    const minOrder = Math.round(Number($("aoMinOrder").value) || 0);
    if (minOrder < 0) {
      aoErr.textContent = "أدخل مبلغ حدّ أدنى صحيح.";
      return;
    }

    const value = aoReward === "free_delivery" ? 0 : Number(aoValue.value);
    if (aoReward === "percent" && (!Number.isFinite(value) || value < 1 || value > 100)) {
      aoErr.textContent = "نسبة الخصم يجب أن تكون بين 1 و 100.";
      return;
    }
    if (aoReward === "fixed" && (!Number.isFinite(value) || value <= 0)) {
      aoErr.textContent = "أدخل قيمة خصم صحيحة أكبر من صفر.";
      return;
    }

    const appliesTo = aoReward === "free_delivery" ? ["delivery"] : readApplies(aoAppliesPills);
    if (!appliesTo.length) {
      aoErr.textContent = "اختر نوع طلب واحد على الأقل يشمله العرض.";
      return;
    }

    const expiresAt = $("aoExpires").value || "";
    const autoTitle =
      $("aoTitle").value.trim() ||
      (rewardLabel({ rewardType: aoReward, value: Math.round(value) }) +
        (minOrder > 0 ? " للطلبات فوق " + minOrder + " " + CURRENCY : ""));

    const btn = $("aoSaveBtn");
    btn.disabled = true;
    try {
      const existing = editingAutoId ? autoOffers.find((x) => x.id === editingAutoId) : null;
      const payload = {
        title: autoTitle,
        rewardType: aoReward,
        value: Math.round(value),
        minOrder,
        appliesTo,
        expiresAt,
        active: existing ? existing.active !== false : true,
        updatedAt: serverTimestamp(),
      };

      if (editingAutoId) {
        await setDoc(doc(db, PROMOS.autoOffers, editingAutoId), payload, { merge: true });
        toast("تم تحديث العرض التلقائي");
      } else {
        await addDoc(collection(db, PROMOS.autoOffers), payload);
        toast("تمت إضافة العرض التلقائي");
      }
      resetAutoForm();
    } catch (err) {
      console.error("save auto offer error:", err);
      aoErr.textContent = "تعذّر حفظ العرض. تأكّد من نشر قواعد Firestore الجديدة.";
    } finally {
      btn.disabled = false;
    }
  });

  function renderAutoOffers() {
    const listEl = $("autoOffersList");
    $("aoTabCount").textContent = arabicNum(autoOffers.length);

    if (!autoOffers.length) {
      listEl.innerHTML =
        '<p class="pane-note">لا توجد عروض تلقائية بعد. مثال: توصيل مجاني تلقائياً للطلبات فوق ١٠٠٠ ل.س.</p>';
      return;
    }

    listEl.innerHTML = autoOffers.map((o) => {
      const live = o.active === true && !isExpired(o);
      const stCls = o.active !== true ? "" : isExpired(o) ? "is-bad" : "is-live";
      const stTxt = o.active !== true ? "متوقّف" : isExpired(o) ? "منتهي الصلاحية" : "فعّال";
      const applies = (Array.isArray(o.appliesTo) ? o.appliesTo : ORDER_TYPES)
        .map((t) => ORDER_TYPE_LABELS[t] || t)
        .join(" · ");
      const meta = [
        o.minOrder > 0 ? "الشرط: الطلب ≥ " + o.minOrder + " " + CURRENCY : "ينطبق على أي مبلغ",
        "يشمل: " + applies,
        o.expiresAt ? "ينتهي: " + o.expiresAt : "بلا تاريخ انتهاء",
      ];

      return '<article class="promo-card' + (live ? "" : " is-off") + '">' +
        '<div class="promo-card-top">' +
          '<div class="promo-card-title">' +
            '<span class="promo-auto-title">' + escapeHtml(o.title || rewardLabel(o)) + "</span>" +
            '<span class="promo-reward-badge">' + escapeHtml(rewardLabel(o)) + "</span>" +
          "</div>" +
          '<span class="promo-state ' + stCls + '">' + stTxt + "</span>" +
        "</div>" +
        '<div class="promo-meta">' + meta.map((m) => "<span>" + escapeHtml(m) + "</span>").join("") + "</div>" +
        '<div class="promo-card-foot">' +
          '<label class="promo-switch-lbl">' +
            '<input type="checkbox" class="switch" data-ao-toggle="' + escapeHtml(o.id) + '"' +
              (o.active === true ? " checked" : "") + ">" +
            '<span class="switch-track" aria-hidden="true"></span>' +
            "<span>" + (o.active === true ? "مفعّل" : "متوقّف") + "</span>" +
          "</label>" +
          '<div class="promo-card-acts">' +
            '<button class="btn ghost small" type="button" data-ao-edit="' + escapeHtml(o.id) + '">تعديل</button>' +
            '<button class="btn ghost small qr-del" type="button" data-ao-del="' + escapeHtml(o.id) + '">حذف</button>' +
          "</div>" +
        "</div>" +
      "</article>";
    }).join("");
  }

  $("autoOffersList").addEventListener("change", async (e) => {
    const sw = e.target.closest("[data-ao-toggle]");
    if (!sw) return;
    const id = sw.dataset.aoToggle;
    const active = sw.checked;
    try {
      await updateDoc(doc(db, PROMOS.autoOffers, id), { active, updatedAt: serverTimestamp() });
      toast(active ? "تم تفعيل العرض" : "تم إيقاف العرض");
    } catch (err) {
      sw.checked = !active;
      toast("تعذّر تحديث العرض", true);
      console.error(err);
    }
  });

  $("autoOffersList").addEventListener("click", async (e) => {
    const editBtn = e.target.closest("[data-ao-edit]");
    if (editBtn) {
      const o = autoOffers.find((x) => x.id === editBtn.dataset.aoEdit);
      if (!o) return;
      editingAutoId = o.id;
      $("aoFormHead").textContent = "تعديل العرض التلقائي";
      $("aoSaveBtn").textContent = "حفظ التعديل";
      $("aoCancelBtn").hidden = false;
      $("aoMinOrder").value = o.minOrder || 0;
      setAoReward(o.rewardType || "free_delivery");
      aoValue.value = o.value || "";
      $("aoTitle").value = o.title || "";
      setApplies(aoAppliesPills, o.appliesTo);
      syncAppliesForReward(aoAppliesPills, o.rewardType || "free_delivery");
      $("aoExpires").value = o.expiresAt || "";
      aoExpiresDp.sync();
      aoErr.textContent = "";
      $("autoOfferForm").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    const delBtn = e.target.closest("[data-ao-del]");
    if (delBtn) {
      if (!confirm("حذف هذا العرض التلقائي نهائياً؟")) return;
      const id = delBtn.dataset.aoDel;
      try {
        await deleteDoc(doc(db, PROMOS.autoOffers, id));
        if (editingAutoId === id) resetAutoForm();
        toast("تم حذف العرض");
      } catch (err) {
        toast("تعذّر حذف العرض", true);
        console.error(err);
      }
    }
  });

  /* ---------- التهيئة والاستماع المباشر ---------- */

  resetCouponForm();
  resetAutoForm();

  onSnapshot(
    collection(db, PROMOS.coupons),
    (snap) => {
      coupons = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));
      renderCoupons();
    },
    (err) => {
      console.error("coupons watch error:", err);
      $("couponsList").innerHTML =
        '<p class="err-msg">تعذّرت قراءة الكوبونات. تأكّد من نشر قواعد Firestore.</p>';
    }
  );

  onSnapshot(
    collection(db, PROMOS.autoOffers),
    (snap) => {
      autoOffers = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (Number(a.minOrder) || 0) - (Number(b.minOrder) || 0));
      renderAutoOffers();
    },
    (err) => {
      console.error("auto offers watch error:", err);
      $("autoOffersList").innerHTML =
        '<p class="err-msg">تعذّرت قراءة العروض التلقائية. تأكّد من نشر قواعد Firestore.</p>';
    }
  );
}
