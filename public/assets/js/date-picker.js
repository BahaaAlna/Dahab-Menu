/* ============================================================
     منتقي التاريخ المخصّص بهوية دهب

   بديل كامل وموحّد لحقل <input type="date"> الافتراضي في المتصفح:
   يُخفي الحقل الأصلي ويضع مكانه زرّاً ذهبياً بأيقونة تقويم يفتح
   لوحة تقويم عربية بتصميم دهب (أسود وذهبي).
   ============================================================ */

const MONTHS_AR = [
  "كانون الثاني", "شباط", "آذار", "نيسان", "أيار", "حزيران",
  "تموز", "آب", "أيلول", "تشرين الأول", "تشرين الثاني", "كانون الأول",
];

// يبدأ الأسبوع بالسبت (ترتيب التقويم العربي المألوف)
const DAYS_AR = ["س", "ح", "ن", "ث", "ر", "خ", "ج"];

const openPanels = new Set();

function ar(s) {
  return String(s).replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[d]);
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function toYmd(y, m, d) {
  return y + "-" + pad(m + 1) + "-" + pad(d);
}

function parseYmd(str) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || ""));
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) };
}

function formatDateLabel(str) {
  const p = parseYmd(str);
  if (!p) return "";
  return ar(p.d) + " " + MONTHS_AR[p.m] + " " + ar(p.y);
}

function todayYmd() {
  const d = new Date();
  return toYmd(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * يحوّل <input id="..."> إلى منتقي تاريخ مخصّص بهوية دهب.
 * يُبقي قيمة YYYY-MM-DD داخل الـ input الأصلي (type="hidden")
 * ويُعيد { sync } لتحديث العرض عند تغيير القيمة برمجياً.
 */
export function mountDatePicker(input, { placeholder = "اختر التاريخ", optional = false } = {}) {
  if (!input || input.dataset.dpMounted) return { sync() {} };
  input.dataset.dpMounted = "1";
  input.type = "hidden";

  const wrap = document.createElement("div");
  wrap.className = "dp-wrap";
  input.parentNode.insertBefore(wrap, input.nextSibling);

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "dp-trigger";
  trigger.setAttribute("aria-expanded", "false");
  trigger.innerHTML =
    '<span class="dp-ic"><svg class="ic" aria-hidden="true"><use href="assets/img/icons.svg#calendar"></use></svg></span>' +
    '<span class="dp-val"></span>' +
    '<svg class="ic dp-chev" aria-hidden="true"><use href="assets/img/icons.svg#chevron"></use></svg>';

  const panel = document.createElement("div");
  panel.className = "dp-panel";
  panel.hidden = true;

  wrap.append(trigger, panel);

  const valEl = trigger.querySelector(".dp-val");
  let viewYear = new Date().getFullYear();
  let viewMonth = new Date().getMonth();

  function closeSelf() {
    panel.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    openPanels.delete(closeSelf);
  }

  function openSelf() {
    for (const fn of [...openPanels]) fn();
    const cur = parseYmd(input.value);
    if (cur) {
      viewYear = cur.y;
      viewMonth = cur.m;
    } else {
      const now = new Date();
      viewYear = now.getFullYear();
      viewMonth = now.getMonth();
    }
    renderPanel();
    panel.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    openPanels.add(closeSelf);
  }

  function setVal(ymd) {
    input.value = ymd || "";
    sync();
    input.dispatchEvent(new Event("change", { bubbles: true }));
    closeSelf();
  }

  function sync() {
    const label = formatDateLabel(input.value);
    valEl.textContent = label || placeholder;
    valEl.classList.toggle("is-empty", !label);
  }

  function renderPanel() {
    const firstDay = new Date(viewYear, viewMonth, 1);
    // تحويل getDay() (0=الأحد..6=السبت) بحيث 0=السبت..6=الجمعة
    const offset = (firstDay.getDay() + 1) % 7;
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const sel = input.value;
    const today = todayYmd();

    let cells = "";
    for (let i = 0; i < offset; i++) cells += '<span class="dp-pad"></span>';
    for (let d = 1; d <= daysInMonth; d++) {
      const ymd = toYmd(viewYear, viewMonth, d);
      const cls =
        "dp-day" +
        (ymd === sel ? " is-on" : "") +
        (ymd === today ? " is-today" : "");
      cells += '<button class="' + cls + '" type="button" data-d="' + ymd + '">' + ar(d) + "</button>";
    }

    panel.innerHTML =
      '<div class="dp-head">' +
        '<button class="dp-nav" type="button" data-step="-1" aria-label="الشهر السابق">→</button>' +
        '<b class="dp-month">' + MONTHS_AR[viewMonth] + " " + ar(viewYear) + "</b>" +
        '<button class="dp-nav" type="button" data-step="1" aria-label="الشهر التالي">←</button>' +
      "</div>" +
      '<div class="dp-dow">' + DAYS_AR.map((w) => "<span>" + w + "</span>").join("") + "</div>" +
      '<div class="dp-grid">' + cells + "</div>" +
      '<div class="dp-foot">' +
        '<button class="dp-act" type="button" data-act="today">اليوم</button>' +
        (optional ? '<button class="dp-act is-clear" type="button" data-act="clear">بلا تاريخ</button>' : "") +
      "</div>";
  }

  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    if (panel.hidden) openSelf();
    else closeSelf();
  });

  panel.addEventListener("click", (e) => {
    e.stopPropagation();
    const nav = e.target.closest("[data-step]");
    if (nav) {
      viewMonth += Number(nav.dataset.step);
      if (viewMonth < 0) { viewMonth = 11; viewYear--; }
      else if (viewMonth > 11) { viewMonth = 0; viewYear++; }
      renderPanel();
      return;
    }

    const day = e.target.closest("[data-d]");
    if (day) {
      setVal(day.dataset.d);
      return;
    }

    const act = e.target.closest("[data-act]");
    if (act) {
      setVal(act.dataset.act === "today" ? todayYmd() : "");
    }
  });

  sync();
  return { sync };
}

document.addEventListener("click", () => {
  for (const fn of [...openPanels]) fn();
});
