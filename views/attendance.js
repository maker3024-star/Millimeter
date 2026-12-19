/* =========================================================================
   화면: 출퇴근 (현장 선택 · GPS 인증 · 이동 동선 · 퇴근)
   ========================================================================= */

import * as data from "../lib/data.js";
import * as calc from "../lib/calc.js";
import * as ui from "../lib/ui.js";
import { getPosition, evaluatePosition } from "../lib/geo.js";
import { sitesForMember } from "../lib/proximity.js";
import { unseenNoticeCount } from "./notices.js";
import { badgeText } from "../lib/alerts.js";

const { el, esc, icons, toast } = ui;
const SITE_STORAGE_KEY = "mm-selected-site";

export async function renderAttendance(root, ctx) {
  const token = root.dataset.token;
  const alive = () => root.dataset.token === token && document.body.contains(root);

  root.replaceChildren(ui.loadingBlock("출퇴근 정보를 불러오는 중…"));

  const { profile } = ctx;
  const isAdmin = ctx.isAdmin;

  let records = [];
  let loadError = "";
  try {
    records = await data.listMyRecords(profile.uid);
  } catch (error) {
    loadError = data.errorMessage(error);
  }
  if (!alive()) return;

  const today = calc.dayKey(new Date());
  const todayRecord = records.find((r) => r.date === today) || null;
  const working = todayRecord && todayRecord.checkIn && !todayRecord.checkOut;
  const done = todayRecord && todayRecord.checkOut;

  const availableSites = sitesForMember(ctx.sites, profile.uid, isAdmin);
  const savedSiteId = localStorage.getItem(SITE_STORAGE_KEY);
  const selectedSite =
    availableSites.find((s) => s.id === (working ? todayRecord.siteId : savedSiteId)) || availableSites[0] || null;

  const fragment = document.createDocumentFragment();

  const staleOpen = records.find((r) => r.checkIn && !r.checkOut && r.date !== today);
  if (staleOpen) {
    fragment.append(
      el(
        "div",
        { class: "inline-warn" },
        `${calc.koDate(staleOpen.checkIn)} 기록에 퇴근 시간이 없습니다. 현장 팀장에게 기록 수정을 요청해 주세요.`
      )
    );
  }

  /* ---- 상태 카드 ---- */
  const statusCard = el("section", { class: "card status-card" });
  if (loadError) {
    statusCard.append(
      el("div", { class: "inline-error" }, el("strong", {}, "기록을 불러오지 못했습니다"), el("span", {}, loadError))
    );
  }
  if (working) {
    statusCard.classList.add("status-card--working");
    statusCard.append(
      el(
        "div",
        { class: "status-head" },
        el("span", { class: "pulse-dot" }),
        el(
          "div",
          {},
          el("p", { class: "status-kicker" }, "근무 중"),
          el("h2", { class: "status-time" }, `${calc.timeHM(todayRecord.checkIn)} 출근`),
          el("p", { class: "status-sub" }, `${todayRecord.siteName || "현장"} · 경과 ${calc.fmtElapsed(todayRecord.checkIn)}`)
        )
      ),
      el(
        "div",
        { class: "status-metrics" },
        metric("예상 공수", `${calc.fmtGongsu(calc.splitWork(todayRecord.checkIn, new Date()).gongsu)}공수`),
        metric("출근 거리", todayRecord.checkInCoords.distance != null ? calc.fmtDistance(todayRecord.checkInCoords.distance) : "-")
      )
    );
    // append(null)은 'null' 글자로 들어가므로 있을 때만 붙입니다.
    if (isBeforeWorkStart(today)) {
      statusCard.append(
        el("p", { class: "muted small" }, "08:00 이전 근무는 공수에 포함되지 않습니다. 08:00부터 1공수가 계산됩니다.")
      );
    }
  } else if (done) {
    statusCard.append(
      el(
        "div",
        { class: "status-head" },
        el("span", { class: "done-dot", html: icons.check }),
        el(
          "div",
          {},
          el("p", { class: "status-kicker" }, todayRecord.earlyLeave ? "조퇴로 마감" : "오늘 근무 완료"),
          el("h2", { class: "status-time" }, `${calc.timeHM(todayRecord.checkIn)} – ${calc.timeHM(todayRecord.checkOut)}`),
          el(
            "p",
            { class: "status-sub" },
            `${todayRecord.siteName || "현장"} · 공수 ${calc.fmtGongsu(todayRecord.gongsu)}${
              todayRecord.earlyLeave && todayRecord.earlyLeaveReason ? ` · 조퇴 (${todayRecord.earlyLeaveReason})` : ""
            }${todayRecord.offSite && todayRecord.checkOut ? ` · ${calc.offSiteCheckoutLabel(todayRecord.checkOut)}` : ""}`
          )
        )
      ),
      el(
        "div",
        { class: "status-metrics" },
        metric("공수", `${calc.fmtGongsu(todayRecord.gongsu)}공수`),
        metric("근무 시간", calc.fmtElapsed(todayRecord.checkIn, todayRecord.checkOut))
      )
    );
  } else {
    statusCard.append(
      el(
        "div",
        { class: "status-head" },
        el("span", { class: "idle-dot" }),
        el(
          "div",
          {},
          el("p", { class: "status-kicker" }, "출근 전"),
          el("h2", { class: "status-time" }, ui.$("#now-time")?.textContent || nowLabel()),
          el("p", { class: "status-sub" }, "현장에 도착하면 아래 버튼으로 출근을 기록하세요.")
        )
      )
    );
  }
  fragment.append(statusCard);

  /* ---- 현장 선택 + 출퇴근 버튼 ---- */
  const actionCard = el("section", { class: "card" });
  actionCard.append(el("h3", { class: "card__title" }, working || done ? "오늘 현장" : "현장 선택"));

  if (!availableSites.length) {
    actionCard.append(
      ui.emptyBlock(
        icons.pin,
        "배정된 현장이 없습니다",
        isAdmin ? "‘현장’ 탭에서 현장을 등록하고 근무자를 배정해 주세요." : "관리자에게 현장 배정을 요청하세요."
      )
    );
  } else if (working || done) {
    const site = ctx.sites.find((s) => s.id === todayRecord.siteId) || selectedSite;
    actionCard.append(
      el(
        "div",
        { class: "site-row" },
        el("div", { class: "site-row__main" }, el("strong", {}, todayRecord.siteName || site?.name || "현장"), el("span", { class: "muted small" }, site?.address || "")),
        site?.lat != null
          ? el("a", {
              class: "link-pill",
              href: calc.kakaoMapLink(site.lat, site.lng, site.name),
              target: "_blank",
              rel: "noopener",
            }, "지도")
          : null
      )
    );
  } else {
    const select = el(
      "select",
      { class: "field__input", id: "site-select", "aria-label": "현장 선택" },
      availableSites.map((site) =>
        el(
          "option",
          { value: site.id, selected: selectedSite && site.id === selectedSite.id ? "selected" : null },
          siteOptionLabel(site)
        )
      )
    );
    select.addEventListener("change", () => {
      localStorage.setItem(SITE_STORAGE_KEY, select.value);
      updateDistanceHint();
    });
    actionCard.append(
      el("label", { class: "field" }, el("span", { class: "field__label" }, "근무할 현장"), select),
      el("div", { class: "distance-hint", id: "distance-hint" }, "출근 버튼을 누르면 현재 위치와 현장 거리를 확인합니다.")
    );
  }
  fragment.append(actionCard);

  /* ---- 버튼 영역 ---- */
  const buttonCard = el("section", { class: "actions-card" });
  if (!working && !done) {
    const checkInBtn = el(
      "button",
      { class: "btn btn--primary btn--lg btn--checkin", type: "button", disabled: !availableSites.length },
      el("span", { class: "btn__icon", html: icons.pin }),
      "출근 기록 (위치 확인)"
    );
    checkInBtn.addEventListener("click", () =>
      handleCheckIn({ ctx, site: currentSite(), button: checkInBtn })
    );
    const locateBtn = el(
      "button",
      { class: "btn btn--ghost", type: "button", disabled: !availableSites.length },
      "현재 위치만 확인하기"
    );
    locateBtn.addEventListener("click", () => handleLocateOnly({ ctx, site: currentSite() }));
    buttonCard.append(checkInBtn, locateBtn, noticeEntryButton(ctx));
  } else if (working) {
    /* 정오 12:00 이전에는 일반 퇴근을 막고 조퇴만 허용합니다. */
    const checkoutLocked = calc.isCheckoutLocked(todayRecord.checkIn);
    const openLabel = calc.checkoutOpenLabel();

    const moveBtn = el(
      "button",
      { class: "btn btn--soft btn--lg", type: "button" },
      el("span", { class: "btn__icon", html: icons.route }),
      "이동 · 경유지 체크인"
    );
    moveBtn.addEventListener("click", () => openMoveModal({ ctx, record: todayRecord }));

    /* 가운데: 조퇴 */
    const earlyBtn = el(
      "button",
      { class: "btn btn--warn btn--lg", type: "button" },
      el("span", { class: "btn__icon", html: icons.walk }),
      "조퇴 기록 (위치 확인)"
    );
    earlyBtn.addEventListener("click", () => handleCheckOut({ ctx, record: todayRecord, button: earlyBtn, earlyLeave: true }));

    const outBtn = el(
      "button",
      {
        class: "btn btn--primary btn--lg",
        type: "button",
        disabled: checkoutLocked,
        "aria-describedby": checkoutLocked ? "checkout-lock" : null,
      },
      el("span", { class: "btn__icon", html: icons.walk }),
      checkoutLocked ? `퇴근 기록 · ${openLabel} 이후 가능` : "퇴근 기록 (위치 확인)"
    );
    outBtn.addEventListener("click", () => handleCheckOut({ ctx, record: todayRecord, button: outBtn }));

    buttonCard.append(moveBtn, earlyBtn, outBtn, noticeEntryButton(ctx));
    if (checkoutLocked) {
      buttonCard.append(
        el(
          "p",
          { class: "checkout-lock", id: "checkout-lock" },
          `지금은 ${calc.timeHM(new Date())}이라 퇴근 버튼이 잠겨 있습니다. ${openLabel} 이후에 누를 수 있고, 일찍 나가야 하면 ‘조퇴’를 눌러 주세요.`
        )
      );
    } else {
      /* 18:00 이후에는 현장 반경 200m 밖에서도 퇴근할 수 있습니다(거리 외 퇴근). */
      const offsiteOpen = calc.isOffsiteCheckoutOpen();
      buttonCard.append(
        el(
          "p",
          { class: `checkout-offsite ${offsiteOpen ? "checkout-offsite--open" : ""}`.trim(), id: "checkout-offsite-note", "data-open": offsiteOpen ? "1" : "0" },
          offsiteOpen
            ? "6시 이후에는 현장 밖에서도 퇴근할 수 있습니다. 거리 밖에서 누르면 ‘거리 외(6시 이후)’로 기록됩니다."
            : "퇴근은 현장 반경 200m 안에서만 할 수 있습니다. 6시 이후에는 현장 밖에서도 퇴근할 수 있습니다."
        )
      );
    }
  } else {
    /* 예전 달력 보기 버튼 자리 — 달력은 하단 ‘일정’ 탭에서 그대로 보므로 공지 진입 버튼으로 씁니다. */
    buttonCard.append(noticeEntryButton(ctx));
  }
  fragment.append(buttonCard);

  /* ---- 오늘 동선 ---- */
  if (todayRecord && (todayRecord.checkIn || todayRecord.checkOut)) {
    fragment.append(renderTimelineCard(todayRecord, ctx.sites));
  }

  /* ---- 최근 기록 ---- */
  const recent = records.filter((r) => r.date !== today).slice(0, 3);
  if (recent.length) {
    const recentCard = el("section", { class: "card" }, el("h3", { class: "card__title" }, "최근 기록"));
    recentCard.append(
      el(
        "ul",
        { class: "simple-list" },
        recent.map((r) =>
          el(
            "li",
            {},
            el("span", { class: "simple-list__date" }, calc.koDate(r.checkIn || r.date)),
            el("span", { class: "simple-list__main" }, `${calc.timeHM(r.checkIn)} – ${r.checkOut ? calc.timeHM(r.checkOut) : "진행 중"}`),
            el("span", { class: "badge" }, `${calc.fmtGongsu(r.gongsu)}공수`)
          )
        )
      )
    );
    fragment.append(recentCard);
  }

  const hint = el(
    "p",
    { class: "footnote" },
    `위치는 출퇴근 버튼을 누를 때와 앱을 열 때 한 번 확인합니다. 근무지 500m 안에 있으면 출근 확인창이, 근무 중인 현장에서 500m 벗어나면 퇴근 확인창이 뜹니다. 퇴근은 ${calc.checkoutOpenLabel()} 이후에 기록할 수 있고, 그 전에 나가야 하면 조퇴로 기록됩니다. 6시(${calc.offsiteCheckoutOpenLabel()}) 이후에는 현장 반경 200m 밖에서도 퇴근할 수 있고 ‘거리 외(6시 이후)’로 표시됩니다(출근은 현장 반경 안에서만 가능). 앱이 꺼져 있을 때의 위치를 계속 추적하지 않습니다.`
  );
  fragment.append(hint);

  root.replaceChildren(fragment);

  function currentSite() {
    const select = ui.$("#site-select", root);
    if (select) return availableSites.find((s) => s.id === select.value) || null;
    return selectedSite;
  }

  function updateDistanceHint() {
    const hintEl = ui.$("#distance-hint", root);
    if (hintEl) hintEl.textContent = "출근 버튼을 누르면 현재 위치와 현장 거리를 확인합니다.";
  }
}

/* ---------------- 공지 진입 버튼 ---------------- */

/**
 * 출퇴근 화면의 ‘공지’ 버튼 — 누르면 공지 목록 화면으로 이동합니다.
 * 아직 확인하지 않은 공지 개수를 작은 숫자 배지로 보여 줍니다(관리자·팀원 모두).
 */
function noticeEntryButton(ctx) {
  const count = unseenNoticeCount(ctx.state.notices);
  const btn = el(
    "button",
    {
      class: "btn btn--soft btn--lg notice-entry",
      type: "button",
      "data-role": "notice-entry",
      "aria-label": count > 0 ? `공지 — 읽지 않은 공지 ${count}건` : "공지",
      title: count > 0 ? `공지 (새 공지 ${count}건)` : "공지",
    },
    el("span", { class: "btn__icon", html: icons.notice }),
    "공지"
  );
  const badge = el("span", { class: "notice-entry__badge", "data-notice-badge": "", "aria-hidden": "true" }, badgeText(count));
  badge.hidden = count <= 0;
  btn.append(badge);
  btn.addEventListener("click", () => ctx.openNotices());
  return btn;
}

/* ---------------- 현장 필터 ---------------- */

function siteOptionLabel(site) {
  const bits = [site.name];
  if (site.radius) bits.push(`반경 ${site.radius}m`);
  return bits.join(" · ");
}

function metric(label, value) {
  return el("div", { class: "metric" }, el("span", { class: "metric__label" }, label), el("strong", { class: "metric__value" }, value));
}

function nowLabel() {
  return calc.timeHM(new Date());
}

/** 아직 08:00 전인가 (공수 계산 시작 전 안내용) */
function isBeforeWorkStart(today) {
  const start = calc.parseKst(today, "08:00");
  return start ? new Date() < start : false;
}

/* ---------------- 출근 ---------------- */

async function handleCheckIn({ ctx, site, button }) {
  if (!site) {
    toast("현장을 먼저 선택해 주세요.", "error");
    return;
  }
  if (site.lat == null || site.lng == null) {
    toast("이 현장에 좌표가 없습니다. 관리자에게 현장 좌표 등록을 요청하세요.", "error");
    return;
  }
  if (button) {
    button.disabled = true;
    button.dataset.original = button.innerHTML;
    button.innerHTML = `<span class="spinner spinner--light"></span> 위치 확인 중…`;
  }
  let position;
  try {
    position = await getPosition();
  } catch (error) {
    if (button) restoreButton(button);
    openLocationError(error.message);
    return;
  }
  if (button) restoreButton(button);

  const verdict = evaluatePosition({ position, site });
  openConfirmLocation({
    title: "출근 위치 확인",
    site,
    position,
    verdict,
    confirmLabel: "출근 기록하기",
    onConfirm: async () => {
      try {
        await data.createCheckIn({
          uid: ctx.profile.uid,
          memberName: ctx.profile.name,
          memberEmail: ctx.profile.email,
          site,
          coords: { lat: position.lat, lng: position.lng },
          distance: verdict.distance ?? 0,
        });
        toast(`${calc.timeHM(new Date())} 출근을 기록했습니다.`);
        ctx.refresh();
      } catch (error) {
        toast(data.errorMessage(error), "error");
        return false;
      }
      return true;
    },
  });
}

async function handleLocateOnly({ ctx, site }) {
  const modal = ui.openModal({
    title: "현재 위치 확인",
    body: ui.loadingBlock("위치를 확인하는 중…"),
    actions: [{ label: "닫기", kind: "ghost" }],
  });
  try {
    const position = await getPosition();
    const verdict = site ? evaluatePosition({ position, site }) : { distance: null, ok: false, reason: "현장이 선택되지 않았습니다." };
    modal.body.replaceChildren(locationResultBlock({ site, position, verdict }));
  } catch (error) {
    modal.body.replaceChildren(el("p", { class: "inline-error" }, error.message));
  }
}

function restoreButton(button) {
  button.disabled = false;
  if (button.dataset.original) button.innerHTML = button.dataset.original;
}

/* ---------------- 위치 확인 모달 ---------------- */

function locationResultBlock({ site, position, verdict, allowOffSite = false, mode = "checkin" }) {
  const wrap = el("div", { class: "geo-result" });
  const within = verdict.ok;
  const offSiteOk = !within && allowOffSite;
  wrap.append(
    el(
      "div",
      { class: `geo-badge ${within ? "geo-badge--ok" : offSiteOk ? "geo-badge--info" : "geo-badge--fail"}` },
      el("span", { class: "geo-badge__icon", html: within || offSiteOk ? icons.check : icons.warn }),
      el(
        "div",
        {},
        el("strong", {}, within ? "현장 반경 안입니다" : offSiteOk ? "6시 이후 · 현장 밖에서도 퇴근할 수 있습니다" : "현장 반경을 벗어났습니다"),
        el(
          "span",
          {},
          verdict.distance != null
            ? `현장까지 ${calc.fmtDistance(verdict.distance)} · 허용 ${site?.radius ?? 200}m${offSiteOk ? " · 지금은 6시 이후라 거리 무관" : ""}`
            : verdict.reason
        )
      )
    )
  );

  wrap.append(
    el(
      "dl",
      { class: "kv" },
      kvRow("현장", site?.name || "-"),
      kvRow("측정 정확도", position.accuracy ? `±${position.accuracy}m` : "-"),
      kvRow("측정 시각", calc.timeHM(position.at || new Date())),
      verdict.distance != null && !within ? kvRow("초과 거리", `${Math.round(verdict.distance - (site?.radius || 0))}m`) : null
    )
  );

  if (site?.lat != null) {
    wrap.append(
      el(
        "div",
        { class: "geo-links" },
        el(
          "a",
          { class: "link-pill", href: calc.kakaoMapLink(site.lat, site.lng, site.name), target: "_blank", rel: "noopener" },
          "현장 위치 지도"
        ),
        el(
          "a",
          {
            class: "link-pill",
            href: `https://www.google.com/maps/dir/?api=1&origin=${position.lat},${position.lng}&destination=${site.lat},${site.lng}`,
            target: "_blank",
            rel: "noopener",
          },
          "길찾기"
        )
      )
    );
  }

  if (!within) {
    if (offSiteOk) {
      wrap.append(
        el(
          "p",
          { class: "inline-info", id: "offsite-checkout-note" },
          `거리 외(6시 이후) 퇴근으로 기록됩니다. 기록 시각은 누른 시각 그대로 저장되고, 공수·정산은 보통 퇴근과 같은 기준으로 계산됩니다.`
        )
      );
    } else if (mode === "checkout") {
      wrap.append(
        el(
          "p",
          { class: "inline-warn" },
          "현장 반경 200m 안에서만 퇴근할 수 있습니다. 6시 이후에는 현장 밖에서도 퇴근할 수 있습니다."
        )
      );
    } else if (mode === "early") {
      wrap.append(
        el(
          "p",
          { class: "inline-warn" },
          "현장 반경 200m 안에서만 조퇴를 기록할 수 있습니다. 현장에 도착한 뒤 다시 시도해 주세요."
        )
      );
    } else {
      wrap.append(
        el(
          "p",
          { class: "inline-warn" },
          "현장에 도착한 뒤 다시 시도해 주세요. GPS 오차가 큰 경우(±50m 이상) 실외에서 한 번 더 측정해 보세요."
        )
      );
    }
  }
  return wrap;
}

function kvRow(label, value) {
  return el("div", { class: "kv__row" }, el("dt", {}, label), el("dd", {}, value));
}

function openConfirmLocation({ title, site, position, verdict, confirmLabel, onConfirm, allowOffSite = false, mode = "checkin" }) {
  const body = locationResultBlock({ site, position, verdict, allowOffSite, mode });
  ui.openModal({
    title,
    subtitle: verdict.ok
      ? "이 위치로 기록합니다."
      : allowOffSite
        ? "6시 이후라 현장 밖에서도 기록할 수 있습니다."
        : "기록할 수 없는 위치입니다.",
    body,
    actions: [
      { label: "닫기", kind: "ghost" },
      {
        label: confirmLabel,
        kind: "primary",
        onClick: async () => {
          if (!verdict.ok && !allowOffSite) {
            toast(
              mode === "checkout"
                ? "현장 반경 200m 안에서만 퇴근할 수 있습니다. 6시 이후에는 현장 밖에서도 퇴근할 수 있습니다."
                : mode === "early"
                  ? "현장 반경 200m 안에서만 조퇴를 기록할 수 있습니다."
                  : "현장 반경 밖에서는 기록할 수 없습니다.",
              "error"
            );
            return false;
          }
          return onConfirm();
        },
      },
    ],
  });
}

/**
 * 퇴근 위치 판정 결과로 지금 기록할 수 있는지 결정합니다.
 *  - 현장 반경 안: 통과 (거리 외 아님)
 *  - 현장 반경 밖: 한국 시간 18:00 이후이면서 일반 퇴근이면 ‘거리 외(6시 이후)’ 퇴근으로 허용
 *    (조퇴는 기존처럼 반경 200m 안에서만 허용)
 */
function checkoutAccess({ site, verdict, earlyLeave = false, now = new Date() }) {
  if (!site || verdict.ok) return { allowed: true, offSite: false, reason: "" };
  if (!earlyLeave && calc.isOffsiteCheckoutOpen(now)) return { allowed: true, offSite: true, reason: "" };
  return {
    allowed: false,
    offSite: false,
    reason: earlyLeave
      ? "현장 반경 200m 안에서만 조퇴를 기록할 수 있습니다."
      : "현장 반경 200m 안에서만 퇴근할 수 있습니다. 6시 이후에는 현장 밖에서도 퇴근할 수 있습니다.",
  };
}

function openLocationError(message) {
  ui.openModal({
    title: "위치를 확인할 수 없습니다",
    body: el(
      "div",
      {},
      el("p", { class: "modal__text" }, message),
      el(
        "ul",
        { class: "help-list" },
        el("li", {}, "iPhone(Safari): 설정 > 개인정보 보호 및 보안 > 위치 서비스 > Safari 웹사이트 > ‘앱을 사용하는 동안’"),
        el("li", {}, "Android(Chrome): 주소창 왼쪽 자물쇠/설정 아이콘 > 권한 > 위치 > 허용"),
        el("li", {}, "실외에서 다시 시도하고, GPS 오차가 큰 경우 잠시 후 재시도하세요.")
      )
    ),
    actions: [{ label: "확인", kind: "primary" }],
  });
}

/* ---------------- 퇴근 · 조퇴 ---------------- */

/* 조퇴 사유 빠른 선택 (자유 입력도 가능) */
const EARLY_LEAVE_REASONS = ["병원·관공서", "집안일", "개인 사정", "현장 정리"];

async function handleCheckOut({ ctx, record, button, earlyLeave = false }) {
  /* 12:00 이전에는 일반 퇴근을 기록하지 않습니다 (버튼이 잠겨 있어도 한 번 더 확인). */
  if (!earlyLeave && calc.isCheckoutLocked(record.checkIn)) {
    toast(`퇴근은 ${calc.checkoutOpenLabel()} 이후에 기록할 수 있습니다. 일찍 나가야 하면 ‘조퇴’를 눌러 주세요.`, "error");
    return;
  }
  const site = ctx.sites.find((s) => s.id === record.siteId) || null;
  if (button) {
    button.disabled = true;
    button.dataset.original = button.innerHTML;
    button.innerHTML = `<span class="spinner spinner--light"></span> 위치 확인 중…`;
  }
  let position;
  try {
    position = await getPosition();
  } catch (error) {
    if (button) restoreButton(button);
    openLocationError(error.message);
    return;
  }
  if (button) restoreButton(button);

  const verdict = site ? evaluatePosition({ position, site }) : { ok: true, distance: null, reason: "" };
  const now = new Date();
  /* 18:00 이후에는 현장 반경 밖에서도 퇴근을 기록할 수 있습니다(거리 외(6시 이후) 퇴근). */
  const access = checkoutAccess({ site, verdict, earlyLeave, now });
  const allowOffSite = access.allowed && access.offSite;
  const split = calc.splitWork(record.checkIn, now);
  const summary = el(
    "div",
    { class: "summary-box" },
    el("div", { class: "summary-box__row" }, el("span", {}, "출근"), el("strong", {}, calc.timeHM(record.checkIn))),
    el(
      "div",
      { class: "summary-box__row" },
      el("span", {}, earlyLeave ? "조퇴(예정)" : allowOffSite ? "퇴근(예정) · 거리 외" : "퇴근(예정)"),
      el("strong", {}, calc.timeHM(now))
    ),
    el("div", { class: "summary-box__row summary-box__row--total" }, el("span", {}, "공수"), el("strong", {}, `${calc.fmtGongsu(split.gongsu)}공수`)),
    el("p", { class: "muted small" }, `정규 ${Math.floor(split.regular / 60)}시간 ${split.regular % 60}분 · 연장 ${Math.floor(split.overtime / 60)}시간 ${split.overtime % 60}분`)
  );

  const body = el(
    "div",
    {},
    locationResultBlock({
      site: site || { name: record.siteName, radius: "-" },
      position,
      verdict: site ? verdict : { ok: true, distance: null },
      allowOffSite,
      mode: earlyLeave ? "early" : "checkout",
    }),
    summary
  );

  /* 조퇴는 사유를 남깁니다 (기록·정산 화면에서 함께 보입니다) */
  let reason = EARLY_LEAVE_REASONS[0];
  if (earlyLeave) {
    const chips = el(
      "div",
      { class: "chip-row" },
      EARLY_LEAVE_REASONS.map((label) =>
        el(
          "button",
          {
            type: "button",
            class: `chip ${label === reason ? "is-active" : ""}`,
            onclick: (event) => {
              reason = label;
              ui.$$(".chip", chips).forEach((c) => c.classList.toggle("is-active", c === event.currentTarget));
            },
          },
          label
        )
      )
    );
    body.append(
      el(
        "div",
        { class: "early-leave" },
        el("p", { class: "field__label" }, "조퇴 사유"),
        chips,
        el(
          "label",
          { class: "field" },
          el("span", { class: "field__label" }, "메모(선택)"),
          el("input", { class: "field__input", type: "text", id: "early-leave-note", placeholder: "예: 병원 진료 후 복귀" })
        ),
        el(
          "p",
          { class: "muted small" },
          `조퇴로 기록해도 공수는 실제 근무 시간(${calc.fmtGongsu(split.gongsu)}공수)으로 계산됩니다.`
        )
      )
    );
  }

  ui.openModal({
    title: earlyLeave ? "조퇴 기록" : "퇴근 기록",
    subtitle: earlyLeave
      ? "지금 시각으로 조퇴를 기록합니다. 오늘 근무는 여기서 마감됩니다."
      : site
        ? allowOffSite
          ? "6시 이후라 현장 밖에서도 퇴근할 수 있습니다. 지금 누른 시각 그대로 기록됩니다."
          : "퇴근 위치를 확인했습니다."
        : "현장 정보를 찾지 못해 위치 확인 없이 기록합니다.",
    body,
    actions: [
      { label: "취소", kind: "ghost" },
      {
        label: earlyLeave ? "조퇴 기록하기" : "퇴근 기록하기",
        kind: "primary",
        onClick: async (api) => {
          /* 누르는 순간의 시각으로 한 번 더 확인합니다 (18:00 을 넘겼으면 거리 외 퇴근으로 허용). */
          const at = new Date();
          const asEarlyLeave = earlyLeave || calc.isCheckoutLocked(record.checkIn);
          const finalAccess = checkoutAccess({ site, verdict, earlyLeave: asEarlyLeave, now: at });
          if (!finalAccess.allowed) {
            toast(finalAccess.reason, "error");
            return false;
          }
          const note = earlyLeave ? ui.$("#early-leave-note", api.body)?.value.trim() || reason : "";
          try {
            const actual = calc.splitWork(record.checkIn, at);
            await data.checkOutRecord(record, {
              coords: { lat: position.lat, lng: position.lng },
              distance: verdict.distance ?? 0,
              earlyLeave: asEarlyLeave,
              note,
              offSite: finalAccess.offSite,
            });
            toast(
              asEarlyLeave
                ? `${calc.timeHM(at)} 조퇴를 기록했습니다. 오늘 공수 ${calc.fmtGongsu(actual.gongsu)}`
                : finalAccess.offSite
                  ? `${calc.timeHM(at)} 거리 외(6시 이후) 퇴근을 기록했습니다. 오늘 공수 ${calc.fmtGongsu(actual.gongsu)}`
                  : `퇴근을 기록했습니다. 오늘 공수 ${calc.fmtGongsu(actual.gongsu)}`
            );
            ctx.refresh();
          } catch (error) {
            toast(data.errorMessage(error), "error");
            return false;
          }
          return true;
        },
      },
    ],
  });
}

/* ---------------- 이동 · 경유지 체크인 ---------------- */

const MOVE_PRESETS = ["자재 수령", "다른 현장 이동", "장비 반납", "현장 복귀", "은행·행정 업무"];

async function openMoveModal({ ctx, record }) {
  let selectedLabel = MOVE_PRESETS[0];
  const chips = el(
    "div",
    { class: "chip-row" },
    MOVE_PRESETS.map((label) =>
      el(
        "button",
        {
          type: "button",
          class: `chip ${label === selectedLabel ? "is-active" : ""}`,
          onclick: (event) => {
            selectedLabel = label;
            ui.$$(".chip", chips).forEach((c) => c.classList.toggle("is-active", c === event.currentTarget));
          },
        },
        label
      )
    )
  );
  const body = el(
    "div",
    {},
    el("p", { class: "modal__text" }, "지금 있는 위치를 근무 동선에 남깁니다. 퇴근 후 하루 이동 경로를 확인할 수 있습니다."),
    chips,
    el(
      "label",
      { class: "field" },
      el("span", { class: "field__label" }, "메모(선택)"),
      el("input", { class: "field__input", type: "text", id: "move-note", placeholder: "예: 목재 2단 적재 후 이동" })
    )
  );
  ui.openModal({
    title: "이동 · 경유지 체크인",
    body,
    actions: [
      { label: "취소", kind: "ghost" },
      {
        label: "현재 위치 기록",
        kind: "primary",
        onClick: async (api) => {
          const note = ui.$("#move-note", api.body)?.value.trim() || "";
          const site = ctx.sites.find((s) => s.id === record.siteId) || null;
          try {
            const position = await getPosition();
            const distance = site ? calc.distanceMeters(position.lat, position.lng, site.lat, site.lng) : null;
            await data.addMoveToRecord(record, {
              label: selectedLabel,
              coords: { lat: position.lat, lng: position.lng },
              distance: distance ?? 0,
              note,
            });
            toast(`‘${selectedLabel}’ 위치를 동선에 기록했습니다.`);
            ctx.refresh();
          } catch (error) {
            toast(error.message || data.errorMessage(error), "error");
            return false;
          }
          return true;
        },
      },
    ],
  });
}

/* ---------------- 오늘 동선 타임라인 ---------------- */

export function dayEvents(record) {
  const events = [];
  if (record.checkIn) {
    events.push({
      at: record.checkIn,
      label: "출근",
      sub: record.siteName || "",
      kind: "in",
      coords: record.checkInCoords,
      distance: record.checkInCoords?.distance,
    });
  }
  for (const move of record.moves || []) {
    if (!move.at) continue;
    events.push({
      at: move.at,
      label: move.label || "경유지",
      sub: move.note || "",
      kind: "move",
      coords: { lat: move.lat, lng: move.lng },
      distance: move.distance,
    });
  }
  if (record.checkOut) {
    events.push({
      at: record.checkOut,
      label: record.earlyLeave ? "조퇴" : "퇴근",
      sub: [
        record.siteName || "",
        record.earlyLeave && record.earlyLeaveReason ? record.earlyLeaveReason : "",
        record.offSite ? calc.offSiteCheckoutLabel(record.checkOut) : "",
      ]
        .filter(Boolean)
        .join(" · "),
      kind: "out",
      coords: record.checkOutCoords,
      distance: record.checkOutCoords?.distance,
    });
  }
  return events.sort((a, b) => a.at - b.at);
}

export function renderTimelineCard(record, sites = [], title = "오늘 이동 동선") {
  const events = dayEvents(record);
  const card = el("section", { class: "card" }, el("h3", { class: "card__title" }, title));
  if (!events.length) {
    card.append(el("p", { class: "muted" }, "기록이 없습니다."));
    return card;
  }

  card.append(
    el(
      "ol",
      { class: "timeline" },
      events.map((event) =>
        el(
          "li",
          { class: `timeline__item timeline__item--${event.kind}` },
          el("span", { class: "timeline__dot" }),
          el(
            "div",
            { class: "timeline__body" },
            el(
              "div",
              { class: "timeline__head" },
              el("strong", {}, event.label),
              el("span", { class: "timeline__time" }, calc.timeHM(event.at))
            ),
            event.sub ? el("p", { class: "timeline__sub" }, event.sub) : null,
            event.coords?.lat != null
              ? el(
                  "a",
                  {
                    class: "timeline__map",
                    href: calc.kakaoMapLink(event.coords.lat, event.coords.lng, event.label),
                    target: "_blank",
                    rel: "noopener",
                  },
                  "지도에서 보기 ↗"
                )
              : null
          )
        )
      )
    )
  );

  const first = events[0]?.coords;
  const last = events[events.length - 1]?.coords;
  const routeLinks = [];
  if (first?.lat != null && last?.lat != null && events.length > 1) {
    routeLinks.push(
      el(
        "a",
        { class: "link-pill", href: calc.kakaoRouteLink({ ...first, name: "출근" }, { ...last, name: "퇴근" }), target: "_blank", rel: "noopener" },
        "카카오맵 경로"
      ),
      el(
        "a",
        { class: "link-pill", href: calc.googleRouteLink(first, last), target: "_blank", rel: "noopener" },
        "구글맵 경로"
      )
    );
  }
  if (routeLinks.length) card.append(el("div", { class: "geo-links" }, routeLinks));

  if (record.memo) {
    card.append(el("p", { class: "memo-line" }, `메모: ${record.memo}`));
  }
  return card;
}
