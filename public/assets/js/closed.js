/* ============================================================
     صفحة «المطعم مغلق حالياً»
   ============================================================ */

import { subscribeHours } from "./hours.js";
import { formatPickupTime } from "./utils.js";
import { LINK_SUFFIX } from "./dev-mode.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const isPreview = params.get("preview") === "1";

if (isPreview) $("previewTag").hidden = false;

if (LINK_SUFFIX) {
  $("closedMenuLink").href += LINK_SUFFIX;
  $("closedHomeLink").href += LINK_SUFFIX;
}

subscribeHours(({ closed, reason, hours }) => {
  // إن فُتح المطعم مجدداً أثناء وجود الزبون هنا (وليس في وضع المعاينة) يعود للرئيسية
  if (!closed && !isPreview) {
    location.replace("./" + LINK_SUFFIX);
    return;
  }

  const openLbl = formatPickupTime(hours.openTime);
  const closeLbl = formatPickupTime(hours.closeTime);
  const box = $("closedHoursBox");

  if (hours.scheduleEnabled || isPreview) {
    box.hidden = false;
    $("closedHoursRange").textContent = "من " + openLbl + " حتى " + closeLbl;
    $("closedNextOpen").textContent =
      reason === "manual"
        ? "نعتذر عن الإغلاق المؤقت الآن، وسنعود لاستقبال طلباتكم قريباً."
        : "نستقبلكم مجدداً عند الساعة " + openLbl + ".";
  } else {
    box.hidden = true;
  }

  $("closedMsg").textContent =
    reason === "manual"
      ? "توقّف استقبال الطلبات مؤقتاً في الوقت الحالي. يمكنك تصفّح قائمة الطعام والأسعار ريثما نعود للعمل."
      : "توقّف استقبال الطلبات لانتهاء ساعات العمل اليومية. يمكنك تصفّح قائمة الطعام والأسعار ريثما نعود لاستقبالكم.";
});
