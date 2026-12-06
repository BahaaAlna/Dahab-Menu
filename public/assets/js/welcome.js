/* ============================================================
     صفحة الترحيب

   الصفحة كلها روابط عادية عدا خيار «طلب من الطاولة»، فهو
   يفتح نافذة تشرح للزبون كيف يمسح كود طاولته. وتُستعمل هنا
   نافذة <dialog> الأصلية في المتصفح: تأتي جاهزة بالإغلاق عبر
   Esc وبحصر التركيز داخلها، دون أي مكتبة خارجية.

   خيارا الطلب مخفيان في HTML افتراضياً، ولا يظهران إلا إذا
   فعّلتهما لوحة الإدارة. وهكذا لا يلمح الزبون ميزة غير جاهزة
   في اللحظات الأولى قبل وصول ردّ Firestore.
   ============================================================ */

import { subscribeFeatures } from "./features.js";
import { subscribeHours } from "./hours.js";
import { prefetchMenu } from "./menu-data.js";
import { LINK_SUFFIX } from "./dev-mode.js";

const root = document.documentElement;
const dialog = document.getElementById("scanDialog");
const openBtn = document.getElementById("tableBtn");
const closeBtn = document.getElementById("scanCloseBtn");

const orderBtn = document.getElementById("deliveryChoice");
const orderDialog = document.getElementById("orderModeDialog");
const orderCloseBtn = document.getElementById("orderModeCloseBtn");
const closedBadge = document.getElementById("welcomeClosedBadge");

let restaurantClosed = false;

if (LINK_SUFFIX) {
  const extra = "&" + LINK_SUFFIX.slice(1);
  document.getElementById("goDelivery").href += extra;
  document.getElementById("goPickup").href += extra;
}

openBtn.addEventListener("click", () => {
  if (restaurantClosed) {
    location.href = "/closed" + LINK_SUFFIX;
    return;
  }
  dialog.showModal();
});
closeBtn.addEventListener("click", () => dialog.close());

orderBtn.addEventListener("click", () => {
  if (restaurantClosed) {
    location.href = "/closed" + LINK_SUFFIX;
    return;
  }
  orderDialog.showModal();
});
orderCloseBtn.addEventListener("click", () => orderDialog.close());

/* الضغط على الخلفية السوداء خارج الصندوق يُغلق النافذة */
dialog.addEventListener("click", (e) => {
  if (e.target === dialog) dialog.close();
});
orderDialog.addEventListener("click", (e) => {
  if (e.target === orderDialog) orderDialog.close();
});

/* ---------- مفاتيح الميزات ---------- */

subscribeFeatures((flags) => {
  root.dataset.fDelivery = flags.delivery ? "1" : "0";
  root.dataset.fTable = flags.table ? "1" : "0";
  root.dataset.flags = "ready";

  // إغلاق النوافذ إذا أُوقفت الميزة والنافذة مفتوحة
  if (!flags.delivery && orderDialog.open) orderDialog.close();
  if (!flags.table && dialog.open) dialog.close();
});

/* ---------- أوقات العمل والإغلاق ---------- */

subscribeHours(({ closed }) => {
  restaurantClosed = closed;
  closedBadge.hidden = !closed;
  if (closed) {
    if (orderDialog.open) orderDialog.close();
    if (dialog.open) dialog.close();
  }
});

/* تهيئة قائمة الطعام بالخلفية أثناء وجود الزبون على صفحة الترحيب
   كي تفتح صفحة القائمة أو الطلب فوراً بلا أي شاشة انتظار */
prefetchMenu();
