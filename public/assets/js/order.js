/* ============================================================
     صفحة الطلب الخارجي — توصيل (دليفري) أو استلام من المطعم

   الطلب مفتوح للجميع بلا تسجيل. يختار الزبون طريقة الاستلام
   (توصيل إلى عنوانه أو استلام من المطعم)، يتصفّح ويملأ سلته ثم
   يؤكّد الطلب.

   في الاستلام من المطعم لا يُطلب العنوان ولا يوجد حدّ أدنى،
   ويُختار موعد الاستلام: «فور جاهزيته» افتراضياً أو وقت محدد
   بحد أقصى الساعة ١:٠٠ صباحاً بتوقيت سوريا.
   ============================================================ */

import { mountOrderPage } from "./order-core.js";
import { normalizePhone, formatPhoneTyping, formatPickupTime } from "./utils.js";
import { MIN_DELIVERY_TOTAL, CURRENCY } from "./config.js";
import { DEFAULT_HOURS, buildPickupSlots, getEffectiveCloseTime } from "./hours.js";

const $ = (id) => document.getElementById(id);

const BAD_PHONE =
  "رقم الهاتف غير صحيح. الجوال مثل 0912 345 678، والأرضي مثل 033 4567 890.";

let mode = new URLSearchParams(location.search).get("mode") === "pickup" ? "pickup" : "delivery";
let pickupKind = "asap"; // "asap" (افتراضي) | "scheduled"
let availableSlots = [];
let selectedSlot = "";
let currentHours = { ...DEFAULT_HOURS };
let syncPromos = () => {};

/* ============================================================
   مواعيد الاستلام بتوقيت سوريا (مربوطة بساعة إغلاق المطعم)
   ============================================================ */

function setTimePanelOpen(open) {
  const panel = $("pickupTimePanel");
  const trigger = $("pickupTimeTrigger");
  panel.hidden = !open;
  trigger.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) {
    panel.querySelector(".time-slot.is-on")?.scrollIntoView({ block: "nearest" });
  }
}

function selectPickupSlot(value, closePanel = false) {
  selectedSlot = value;
  const slot = availableSlots.find((s) => s.value === value);
  $("pickupTimeVal").textContent = slot ? slot.label : "—";

  for (const btn of $("pickupTimeGrid").querySelectorAll(".time-slot")) {
    const on = btn.dataset.val === value;
    btn.classList.toggle("is-on", on);
    btn.setAttribute("aria-selected", on ? "true" : "false");
  }
  if (closePanel) setTimePanelOpen(false);
}

function refreshPickupSlots() {
  const picker = $("pickupTimePicker");
  const grid = $("pickupTimeGrid");
  const hint = $("pickupHint");
  const closeLbl = formatPickupTime(getEffectiveCloseTime(currentHours));

  availableSlots = buildPickupSlots(currentHours);

  if (availableSlots.length) {
    picker.hidden = false;
    if (!availableSlots.some((s) => s.value === selectedSlot)) {
      selectedSlot = availableSlots[0].value;
    }

    grid.innerHTML = availableSlots
      .map((s) =>
        '<button class="time-slot' + (s.value === selectedSlot ? " is-on" : "") +
          '" type="button" role="option" aria-selected="' +
          (s.value === selectedSlot ? "true" : "false") +
          '" data-val="' + s.value + '">' + s.label + "</button>"
      )
      .join("");

    const active = availableSlots.find((s) => s.value === selectedSlot);
    $("pickupTimeVal").textContent = active ? active.label : "—";
    hint.classList.remove("is-warn");
    hint.textContent = "الحد الأقصى للاستلام الساعة " + closeLbl;
  } else {
    selectedSlot = "";
    picker.hidden = true;
    setTimePanelOpen(false);
    grid.innerHTML = "";
    hint.classList.add("is-warn");
    hint.textContent =
      "انتهت مواعيد الحجز المسبق لهذا اليوم (الحد الأقصى " + closeLbl +
      ") — يُرجى اختيار «فور جاهزيته».";
  }
}

/* ============================================================
   التبديل بين التوصيل والاستلام من المطعم
   ============================================================ */

function applyPickupKind(kind) {
  pickupKind = kind === "scheduled" ? "scheduled" : "asap";
  for (const btn of $("pickupOpts").querySelectorAll("[data-pt]")) {
    const on = btn.dataset.pt === pickupKind;
    btn.classList.toggle("is-on", on);
    btn.setAttribute("aria-checked", on ? "true" : "false");
  }
  const wrap = $("pickupTimeWrap");
  wrap.hidden = pickupKind !== "scheduled";
  if (pickupKind === "scheduled") {
    refreshPickupSlots();
    if (availableSlots.length) setTimePanelOpen(true);
  } else {
    setTimePanelOpen(false);
  }
}

function applyMode(nextMode, syncUrl = true) {
  mode = nextMode === "pickup" ? "pickup" : "delivery";
  const isPickup = mode === "pickup";

  document.title = isPickup ? "دهب | استلام من المطعم" : "دهب | طلب توصيل";
  $("orderTitle").textContent = isPickup ? "استلام من المطعم" : "طلب توصيل";
  $("orderSub").textContent = isPickup
    ? "اختر ما تريده واستلمه جاهزاً من المطعم"
    : "اختر ما تريده ونحن نوصّله إليك";

  for (const sw of [$("modeSwitch"), $("coModeSwitch")]) {
    for (const btn of sw.querySelectorAll("[data-mode]")) {
      const on = btn.dataset.mode === mode;
      btn.classList.toggle("is-on", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    }
  }

  $("deliveryFields").hidden = isPickup;
  $("coAddress").required = !isPickup;
  $("pickupFields").hidden = !isPickup;
  $("coMinNote").hidden = isPickup;
  $("coNote").placeholder = isPickup
    ? "مثال: بدون بصل، كثر توم"
    : "مثال: بدون بصل، الجرس معطّل";
  $("coErr").textContent = "";

  if (isPickup) refreshPickupSlots();
  syncPromos();

  if (syncUrl) {
    try {
      const u = new URL(location.href);
      u.searchParams.set("mode", mode);
      history.replaceState(null, "", u.pathname + u.search + u.hash);
    } catch (_) {}
  }
}

for (const sw of [$("modeSwitch"), $("coModeSwitch")]) {
  sw.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-mode]");
    if (btn) applyMode(btn.dataset.mode);
  });
}

$("pickupOpts").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-pt]");
  if (btn) applyPickupKind(btn.dataset.pt);
});

$("pickupTimeTrigger").addEventListener("click", () => {
  const isOpen = $("pickupTimeTrigger").getAttribute("aria-expanded") === "true";
  setTimePanelOpen(!isOpen);
});

$("pickupTimeGrid").addEventListener("click", (e) => {
  const btn = e.target.closest(".time-slot");
  if (btn) selectPickupSlot(btn.dataset.val, true);
});

// المسافات تُوضَع تلقائياً أثناء الكتابة: جوال 4-3-3، وأرضي 3-4-3
$("coPhone").addEventListener("input", (e) => {
  e.target.value = formatPhoneTyping(e.target.value);
});

applyMode(mode, false);
applyPickupKind("asap");

const mounted = await mountOrderPage({
  feature: "delivery",
  getOrderType: () => mode,

  onHoursChange(hours) {
    currentHours = hours;
    if (mode === "pickup") refreshPickupSlots();
  },

  onOpenCheckout() {
    if (mode === "pickup") refreshPickupSlots();
  },

  onSubmitted(order) {
    const sub = $("doneSub");
    if (order.type === "pickup") {
      sub.textContent = order.pickupTime === "asap"
        ? "سنتصل بك على الرقم الذي كتبته لتأكيد الطلب، وسنجهّزه لك بأسرع وقت للاستلام من المطعم."
        : "سنتصل بك على الرقم الذي كتبته لتأكيد الطلب، وسيكون جاهزاً للاستلام الساعة " +
            formatPickupTime(order.pickupTime) + ".";
    } else {
      sub.textContent = "سنتصل بك على الرقم الذي كتبته لتأكيد الطلب وموعد التسليم.";
    }
  },

  buildOrder({ items, total }) {
    // الاسم والرقم شرط الطلب في الحالتين
    const name = $("coName").value.trim();
    if (!name) return { error: "يُرجى كتابة الاسم." };

    const phone = normalizePhone($("coPhone").value);
    if (!phone) return { error: BAD_PHONE };

    if (mode === "pickup") {
      let pickupTime = "asap";
      if (pickupKind === "scheduled") {
        if (!availableSlots.length || !availableSlots.some((s) => s.value === selectedSlot)) {
          const closeLbl = formatPickupTime(getEffectiveCloseTime(currentHours));
          return {
            error:
              "لا توجد مواعيد متاحة حالياً (الحد الأقصى " + closeLbl +
              "). يُرجى اختيار «فور جاهزيته».",
          };
        }
        pickupTime = selectedSlot;
      }

      return {
        order: {
          type: "pickup",
          pickupTime,
          items,
          total,
          customer: { name, phone },
        },
      };
    }

    if (total < MIN_DELIVERY_TOTAL) {
      return {
        error: "الحد الأدنى لطلب التوصيل " + MIN_DELIVERY_TOTAL + " " + CURRENCY +
          "، ومجموع طلبك " + total + " " + CURRENCY + ". يُرجى إضافة أصناف أخرى.",
      };
    }

    const address = $("coAddress").value.trim();
    if (address.length < 5) {
      return { error: "يُرجى كتابة عنوان واضح ليتسنّى لنا التوصيل." };
    }

      return {
      order: {
        type: "delivery",
        items,
        total,
        customer: { name, phone, address },
      },
    };
  },
});

if (mounted && mounted.refreshPromos) {
  syncPromos = mounted.refreshPromos;
  syncPromos();
}
