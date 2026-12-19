/* =========================================================================
   밀리미터 출석부 — 앱 셸 (로그인, 화면 전환, 공통 상태)
   ========================================================================= */

import * as data from "./lib/data.js";
import * as calc from "./lib/calc.js";
import * as ui from "./lib/ui.js";
import { renderAttendance } from "./views/attendance.js";
import { maybeCheckProximity } from "./lib/proximity.js";
import { renderRecords } from "./views/records.js";
import { renderSites } from "./views/sites.js";
import { renderTeam } from "./views/team.js";
import { renderSettle } from "./views/settle.js";
import { renderProfile } from "./views/profile.js";
import { renderNotices, maybeShowNoticePopup, unseenNoticeCount, markAllNoticesSeen } from "./views/notices.js";
import * as alerts from "./lib/alerts.js";

const { $, el, icons, toast } = ui;

/* ---------------- 앱 상태 ---------------- */

export const state = {
  booted: false,
  authUser: null,
  profile: null,
  members: [],
  allUsers: [],
  pendingUsers: [],
  blockedUsers: [],
  sites: [],
  notices: [],
  /* 알림 숫자 배지 계산에 쓰는 지출 자료 (내 지출 · 팀장 승인 대기 · 관리자 전체 대기) */
  alertData: { myExpenses: [], leaderPending: [], pendingExpensesAll: [] },
  badgeCounts: null,
  alertsReady: false,
  tab: "attendance",
  prevTab: "attendance",
  teamSegment: "members",
  settleGroupBy: "site",
  month: calc.thisMonthKey(),
  dataError: "",
};

const VIEWS = {
  attendance: renderAttendance,
  records: renderRecords,
  sites: renderSites,
  team: renderTeam,
  settle: renderSettle,
  profile: renderProfile,
  notices: renderNotices,
};

const TABS = [
  { id: "attendance", label: "출퇴근", icon: "clock", roles: ["admin", "member"] },
  { id: "records", label: "일정", icon: "calendar", roles: ["admin", "member"] },
  { id: "sites", label: "현장", icon: "pin", roles: ["admin", "member"] },
  { id: "team", label: "팀원", icon: "users", roles: ["admin"] },
  { id: "settle", label: "정산", icon: "wallet", roles: ["admin"] },
  { id: "profile", label: "내 정보", icon: "user", roles: ["member"] },
];

export const isAdmin = () => state.profile?.role === "admin";

function visibleTabs() {
  return TABS.filter((tab) => tab.roles.includes(state.profile?.role || "member"));
}

/** 현재 역할이 열 수 있는 화면 id 목록 (관리자는 하단 탭에 없는 ‘내 정보’도 열 수 있음) */
function allowedTabIds() {
  const ids = visibleTabs().map((tab) => tab.id);
  if (isAdmin() && !ids.includes("profile")) ids.push("profile");
  // 공지 화면은 하단 탭이 아니라 출퇴근 화면의 ‘공지’ 버튼으로 들어갑니다(팀원·관리자 모두).
  if (!ids.includes("notices")) ids.push("notices");
  return ids;
}

/* ---------------- 공통 데이터 로딩 ---------------- */

export async function reloadMembers() {
  if (!isAdmin()) return state.members;
  const all = await data.listUsers();
  state.allUsers = all;
  state.members = all.filter((user) => user.status === "approved");
  state.pendingUsers = all
    .filter((user) => user.status === "pending")
    .sort((a, b) => timeOf(a.createdAt) - timeOf(b.createdAt));
  state.blockedUsers = all.filter(
    (user) => user.status !== "approved" && user.status !== "pending"
  );
  refreshBadgesSafe();
  return state.members;
}

function timeOf(value) {
  if (!value) return 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value.toDate === "function") return value.toDate().getTime();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}

export async function reloadSites() {
  state.sites = await data.listSites();
  refreshBadgesSafe();
  return state.sites;
}

/** 공지 목록을 불러와 상태에 담습니다. 실패(규칙 미게시 등)는 부르는 쪽에서 처리합니다. */
export async function reloadNotices() {
  const list = await data.listNotices();
  state.notices = list;
  refreshBadgesSafe();
  return list;
}

/** 출퇴근 화면의 ‘공지’ 버튼 · 팝업의 ‘공지 전체 보기’가 공지 화면을 엽니다. */
export function openNotices() {
  if (state.tab !== "notices") state.prevTab = state.tab;
  go("notices");
}

/* ---------------- 알림 숫자 배지 ---------------- */

function safeCall(task, label) {
  return Promise.resolve()
    .then(task)
    .catch((error) => {
      console.warn(label, error);
      return null;
    });
}

/** 내가 팀장인 현장 목록의 승인 대기 지출 */
function leaderPendingOf(uid) {
  const data_ = state.alertData || {};
  if (Array.isArray(data_.leaderPending)) return data_.leaderPending;
  return [];
}

/**
 * 지출 자료를 새로 읽어 옵니다. (알림 배지 계산용)
 *  - 내가 올린 지출: 승인/거절 결과 반응 확인
 *  - 내가 팀장인 현장의 승인 대기 지출(leaderPending):
 *      · 관리자: 내가 팀장인 현장의 pending 만 ‘정산’ 탭 배지로 셉니다.
 *        (관리자라도 팀장이 아닌 현장의 pending 지출은 승인할 수 없으므로 세지 않습니다)
 *      · 일반 팀원이 현장 팀장이면: 내가 팀장인 현장의 승인 대기 지출(현장 현황의 ‘지출 내역’ 모달에서 처리)
 */
export async function reloadAlerts() {
  const profile = state.profile;
  if (!profile?.uid) return state.alertData;
  const uid = profile.uid;
  const admin = isAdmin();

  const myExpensesTask = typeof data.listMyExpenses === "function" ? safeCall(() => data.listMyExpenses(uid), "[alerts] 내 지출") : Promise.resolve([]);
  const allPendingTask =
    admin && typeof data.listPendingExpenses === "function"
      ? safeCall(() => data.listPendingExpenses(), "[alerts] 승인 대기 지출")
      : Promise.resolve(null);

  const [myExpensesRaw, allPendingRaw] = await Promise.all([myExpensesTask, allPendingTask]);
  const myExpenses = Array.isArray(myExpensesRaw) ? myExpensesRaw : [];
  const allPending = Array.isArray(allPendingRaw) ? allPendingRaw : null;

  const ledSiteIds = (state.sites || [])
    .filter((site) => site && site.id && site.leaderUid === uid)
    .map((site) => site.id);

  let leaderPending = [];
  if (admin && allPending) {
    /* 관리자: 전체 pending 중 ‘내가 팀장인 현장’의 것만 승인할 수 있습니다. */
    const ledSet = new Set(ledSiteIds);
    leaderPending = allPending.filter((item) => item && item.siteId && ledSet.has(item.siteId) && item.status === "pending");
  } else if (!admin && ledSiteIds.length && typeof data.listSiteExpenses === "function") {
    const lists = await Promise.all(ledSiteIds.map((siteId) => safeCall(() => data.listSiteExpenses(siteId), "[alerts] 현장 지출")));
    const seen = new Map();
    for (const list of lists) {
      for (const item of Array.isArray(list) ? list : []) {
        if (item && item.id && item.status === "pending") seen.set(item.id, item);
      }
    }
    leaderPending = [...seen.values()];
  }

  state.alertData = {
    myExpenses,
    leaderPending,
    pendingExpensesAll: admin && allPending ? allPending.filter((item) => item && item.status === "pending") : [],
  };
  return state.alertData;
}

/** 지금 화면 상태로 배지 숫자를 계산합니다. */
function computeBadgeCounts() {
  const uid = state.profile?.uid || "";
  if (!uid) return null;
  return alerts.computeAlertCounts({
    uid,
    isAdmin: isAdmin(),
    sites: state.sites,
    members: state.members,
    pendingUsers: state.pendingUsers,
    unseenNotices: unseenNoticeCount(state.notices),
    myExpenses: state.alertData?.myExpenses || [],
    leaderPending: leaderPendingOf(uid),
  });
}

/** 지금 보고 있는 화면에서 확인한 알림을 ‘본 것’으로 처리합니다. */
function acknowledgeCurrentTab() {
  const uid = state.profile?.uid;
  if (!uid) return;
  if (state.tab === "sites") {
    alerts.acknowledgeAlerts(uid, "sites", { sites: state.sites, myExpenses: state.alertData?.myExpenses || [] });
  } else if (state.tab === "team" && isAdmin()) {
    alerts.acknowledgeAlerts(uid, "team", { members: state.members });
  } else if (state.tab === "settle" && isAdmin()) {
    /* 관리자는 지출 승인/거절 결과(내 지출 반응)를 정산 탭에서 확인하므로, 정산 탭을 열면 확인한 것으로 처리합니다. */
    alerts.acknowledgeAlerts(uid, "settle", { myExpenses: state.alertData?.myExpenses || [] });
  }
}

/**
 * 탭·공지 버튼·폰 앱 아이콘 배지를 한꺼번에 맞춥니다.
 * 상태가 바뀔 때마다(데이터 로딩, 화면 이동, 지출 처리 등) 부릅니다.
 *  - acknowledge: 지금 보고 있는 탭에서 확인한 알림을 ‘본 것’으로 처리할지 (기본 true).
 *    화면을 다시 그리지 않는 백그라운드 최신화에서는 false 로 부릅니다.
 */
export function refreshBadges({ acknowledge = true } = {}) {
  if (!state.profile || !state.alertsReady) {
    updateNav();
    return state.badgeCounts;
  }
  if (acknowledge) acknowledgeCurrentTab();
  const counts = computeBadgeCounts();
  state.badgeCounts = counts;
  updateNav(counts);
  updateNoticeBadge(counts?.notices || 0);
  alerts.syncAppBadge(counts?.total || 0);
  return counts;
}

/** 부트(기준선 설정) 전이면 탭 활성 표시만 맞춥니다. */
function refreshBadgesSafe() {
  return refreshBadges();
}

/** 지출 처리·삭제 뒤: 지출 자료를 다시 읽고 배지를 맞춥니다. */
export async function refreshAlertBadges() {
  await reloadAlerts().catch(() => {});
  return refreshBadges();
}

/** 출퇴근 화면 ‘공지’ 버튼의 새 공지 배지 (관리자·팀원 모두) */
function updateNoticeBadge(count = unseenNoticeCount(state.notices)) {
  const btn = $('[data-role="notice-entry"]');
  if (!btn) return;
  const badge = btn.querySelector("[data-notice-badge]");
  if (badge) {
    if (count > 0) {
      badge.textContent = alerts.badgeText(count);
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }
  btn.setAttribute("aria-label", count > 0 ? `공지 — 읽지 않은 공지 ${count}건` : "공지");
  btn.title = count > 0 ? `공지 (새 공지 ${count}건)` : "공지";
}

export async function reloadAll() {
  await Promise.all([reloadMembers().catch(() => {}), reloadSites().catch(() => {})]);
  await reloadAlerts().catch(() => {});
}

/**
 * ‘내 정보’에서 저장한 값을 화면 상태에 바로 반영합니다.
 * 같은 사람의 팀원 카드(승인·대기·비활성 목록 포함)도 함께 맞춰서,
 * 탭을 옮겼을 때 다시 불러오기를 기다리지 않고 고친 값이 보이게 합니다.
 */
export function patchProfile(patch = {}) {
  if (!state.profile) return;
  state.profile = { ...state.profile, ...patch };
  const uid = state.profile.uid;
  const lists = [state.members, state.allUsers, state.pendingUsers, state.blockedUsers];
  for (const list of lists) {
    for (const item of list || []) {
      if (item && item.uid === uid) Object.assign(item, patch);
    }
  }
}

export function context() {
  return {
    state,
    data,
    calc,
    ui,
    /* 화면이 다시 불러온 목록을 바로 쓰도록 상태를 그때그때 읽습니다(복사본을 넘기지 않음). */
    get profile() {
      return state.profile;
    },
    get members() {
      return state.members;
    },
    get sites() {
      return state.sites;
    },
    get notices() {
      return state.notices;
    },
    isAdmin: isAdmin(),
    reloadMembers,
    reloadSites,
    reloadNotices,
    reloadAlerts,
    refreshBadges,
    refreshAlertBadges,
    openNotices,
    updateNoticeBadge: refreshBadges,
    reloadAll,
    patchProfile,
    go,
    refresh: () => {
      refreshBadges();
      return renderCurrentTab({ force: true });
    },
    setMonth: (month) => {
      state.month = month;
    },
  };
}

/* ---------------- 라우팅 ---------------- */

let renderToken = 0;

export function go(tab) {
  if (!VIEWS[tab]) tab = "attendance";
  // 관리자는 하단 탭에 없지만 '내 정보' 화면도 열 수 있습니다.
  if (!allowedTabIds().includes(tab)) tab = "attendance";
  state.tab = tab;
  /* 그 탭을 여는 순간 새 현장·모집중·지출 결과 반응·구직중 알림은 확인한 것으로 처리합니다. */
  refreshBadges();
  if (location.hash !== `#/${tab}`) history.replaceState(null, "", `#/${tab}`);
  renderCurrentTab();
}

function updateNav(counts = state.badgeCounts) {
  ui.$$("[data-tab]").forEach((btn) => {
    const active = btn.dataset.tab === state.tab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-current", active ? "page" : "false");
    const count = counts?.tabs?.[btn.dataset.tab] || 0;
    setTabBadge(btn, count);
  });
}

/** 하단 탭 아이콘 우측 상단의 빨간 숫자 배지 (99+ 상한) */
function setTabBadge(btn, count) {
  const icon = btn.querySelector(".tabbar__icon") || btn;
  let badge = icon.querySelector(".tabbar__badge");
  const label = btn.querySelector(".tabbar__label")?.textContent || btn.dataset.tab || "";
  if (count > 0) {
    if (!badge) {
      badge = el("span", { class: "tabbar__badge", "aria-hidden": "true" });
      icon.append(badge);
    }
    badge.textContent = alerts.badgeText(count);
    btn.title = `${label} — 새 알림 ${count}건`;
    btn.setAttribute("aria-label", `${label} — 새 알림 ${count}건`);
  } else {
    if (badge) badge.remove();
    const plain = btn.querySelector(".tabbar__label")?.textContent || btn.dataset.tab || "";
    btn.removeAttribute("title");
    btn.setAttribute("aria-label", plain);
  }
}

async function renderCurrentTab({ force = false } = {}) {
  const root = $("#view");
  if (!root || !state.profile) return;
  // 권한이 바뀌었거나 주소(#/team 등)로 직접 들어온 경우 허용된 화면으로 되돌립니다.
  if (!allowedTabIds().includes(state.tab)) {
    state.tab = "attendance";
    refreshBadges();
  }
  const token = (renderToken += 1);
  root.dataset.token = String(token);
  const view = VIEWS[state.tab] || renderAttendance;
  try {
    // 펼쳐 담으면 getter 가 그 순간 값으로 굳어, 화면이 다시 불러온 목록을 놓칩니다.
    const ctx = context();
    ctx.force = force;
    await view(root, ctx);
  } catch (error) {
    if (token !== renderToken) return;
    console.error(`[view:${state.tab}]`, error);
    root.replaceChildren(
      el(
        "div",
        { class: "card" },
        el("h2", { class: "card__title" }, "화면을 불러오지 못했습니다"),
        el("p", { class: "muted" }, data.errorMessage(error)),
        el(
          "button",
          { class: "btn btn--primary", type: "button", onclick: () => renderCurrentTab({ force: true }) },
          "다시 시도"
        )
      )
    );
  }
}

/* ---------------- 초대 링크 (?join=1) ---------------- */

/**
 * 팀원 초대 링크로 들어왔는지 — 로그인 전이면 회원가입 화면을 바로 열고,
 * 주소창에서는 ?join=1 을 지워서 새로고침해도 다시 가로채지 않게 합니다.
 */
let joinInvitePending = new URLSearchParams(location.search).get("join") === "1";

function clearJoinParam() {
  const url = new URL(location.href);
  if (!url.searchParams.has("join")) return;
  url.searchParams.delete("join");
  history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

function consumeJoinInvite() {
  const invited = joinInvitePending;
  joinInvitePending = false;
  clearJoinParam();
  return invited;
}

/* ---------------- 셸 ---------------- */

function appRoot() {
  let app = $("#app");
  if (!app) {
    app = el("div", { id: "app" });
    document.body.append(app);
  }
  return app;
}

function renderHeader() {
  const profile = state.profile;
  return el(
    "header",
    { class: "app-header" },
    el(
      "div",
      { class: "app-header__brand" },
      brandMark(),
      el(
        "div",
        { class: "brand-text" },
        el("strong", { class: "brand-title" }, "밀리미터 출석부"),
        el("span", { class: "brand-sub" }, `${profile.name} · ${profile.role === "admin" ? "관리자" : "팀원"}`)
      )
    ),
    el(
      "div",
      { class: "app-header__actions" },
      el("button", {
        class: "icon-btn",
        type: "button",
        title: "내 정보",
        "aria-label": "내 정보",
        html: icons.user,
        onclick: () => go("profile"),
      }),
      el("button", {
        class: "icon-btn",
        type: "button",
        title: "로그아웃",
        "aria-label": "로그아웃",
        html: icons.logout,
        onclick: async () => {
          const ok = await ui.confirmDialog({
            title: "로그아웃",
            message: "이 기기에서 로그아웃할까요? 출퇴근 기록은 그대로 저장되어 있습니다.",
            confirmLabel: "로그아웃",
          });
          if (ok) {
            await data.logout();
            toast("로그아웃했습니다.");
          }
        },
      })
    )
  );
}

/** 앱 로고 (millimeter 마크) — icons/logo-mark.png */
function brandMark({ large = false } = {}) {
  return el("img", {
    class: large ? "brand-mark brand-mark--lg" : "brand-mark",
    src: "./icons/logo-mark.png",
    alt: "",
    width: large ? "56" : "34",
    height: large ? "56" : "34",
    decoding: "async",
  });
}

function renderTabbar() {
  const tabs = visibleTabs();
  return el(
    "nav",
    { class: "tabbar", "aria-label": "주요 화면" },
    tabs.map((tab) =>
      el(
        "button",
        {
          class: `tabbar__item ${state.tab === tab.id ? "is-active" : ""}`,
          type: "button",
          "data-tab": tab.id,
          onclick: () => go(tab.id),
        },
        el("span", { class: "tabbar__icon", html: icons[tab.icon] }),
        el("span", { class: "tabbar__label" }, tab.label)
      )
    )
  );
}

function renderShell() {
  const app = appRoot();
  app.replaceChildren(
    el("div", { class: "app" }, renderHeader(), el("main", { id: "view", class: "view" }), renderTabbar())
  );
  document.body.classList.add("is-ready");
  const fromHash = (location.hash || "").replace("#/", "");
  state.tab = VIEWS[fromHash] && allowedTabIds().includes(fromHash) ? fromHash : "attendance";
  refreshBadges();
  renderCurrentTab();
}

/* ---------------- 설정 필요 화면 ---------------- */

function renderSetupNeeded() {
  const app = appRoot();
  app.replaceChildren(
    el(
      "div",
      { class: "app app--center" },
      el(
        "div",
        { class: "card setup-card" },
        el("div", { class: "setup-card__icon", html: icons.warn }),
        el("h1", { class: "setup-card__title" }, "Firebase 설정 필요"),
        el(
          "p",
          { class: "setup-card__text" },
          "앱은 정상적으로 열렸지만, 로그인과 기록 저장을 위해 Firebase 연결 정보가 필요합니다. ",
          el("code", {}, "public/firebase-config.js"),
          " 파일의 ",
          el("code", {}, "PASTE_..."),
          " 값을 실제 값으로 바꿔 주세요."
        ),
        el(
          "ol",
          { class: "setup-list" },
          el("li", {}, "Firebase 콘솔 > 프로젝트 설정 > 일반 > 내 앱 > 웹 앱 > SDK 설정 및 구성"),
          el("li", {}, "표시된 apiKey, authDomain, projectId, appId 값을 복사"),
          el("li", {}, "public/firebase-config.js 에 붙여넣고 저장 후 새로고침")
        ),
        el(
          "div",
          { class: "setup-card__meta" },
          el("span", {}, `프로젝트: ${data.isConfigured ? "-" : "millimeter-attendance"}`),
          el("span", {}, "리전: asia-northeast3 (서울)")
        ),
        el("p", { class: "muted small" }, "자세한 순서는 millimeter-attendance/사용안내.md 의 ‘관리자용’ 항목을 참고하세요.")
      )
    )
  );
}

/* ---------------- 로그인 ---------------- */

function renderLogin({ notice = "" } = {}) {
  const app = appRoot();
  const form = el(
    "form",
    { class: "login-form", autocomplete: "on" },
    el(
      "label",
      { class: "field" },
      el("span", { class: "field__label" }, "이메일"),
      el("input", {
        class: "field__input",
        type: "email",
        name: "email",
        inputmode: "email",
        autocomplete: "username",
        placeholder: "name@example.com",
        required: "required",
      })
    ),
    el(
      "label",
      { class: "field" },
      el("span", { class: "field__label" }, "비밀번호"),
      el("input", {
        class: "field__input",
        type: "password",
        name: "password",
        autocomplete: "current-password",
        placeholder: "비밀번호",
        required: "required",
      })
    ),
    el("p", { class: "form-error", id: "login-error", role: "alert" }, notice),
    el("button", { class: "btn btn--primary btn--lg", type: "submit" }, "로그인"),
    el(
      "button",
      { class: "btn btn--soft", type: "button", onclick: () => renderSignup() },
      "회원가입"
    ),
    el(
      "button",
      {
        class: "btn btn--ghost",
        type: "button",
        onclick: () => openResetPassword(),
      },
      "비밀번호를 잊으셨나요?"
    )
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const errorEl = $("#login-error", form);
    const submit = form.querySelector('button[type="submit"]');
    const email = form.elements.email.value.trim();
    const password = form.elements.password.value;
    if (!email || !password) {
      errorEl.textContent = "이메일과 비밀번호를 입력해 주세요.";
      return;
    }
    submit.disabled = true;
    submit.textContent = "로그인 중…";
    errorEl.textContent = "";
    try {
      await data.login(email, password);
    } catch (error) {
      errorEl.textContent = data.errorMessage(error);
    } finally {
      submit.disabled = false;
      submit.textContent = "로그인";
    }
  });

  app.replaceChildren(
    el(
      "div",
      { class: "app app--center app--login" },
      el(
        "div",
        { class: "login-hero" },
        brandMark({ large: true }),
        el("h1", { class: "login-title" }, "밀리미터 출석부"),
        el("p", { class: "login-sub" }, "목수팀 출퇴근 · 공수 기록")
      ),
      el("div", { class: "card" }, form),
      el(
        "p",
        { class: "login-help" },
        "회원가입 후 팀 관리자가 승인하면 사용할 수 있습니다. 로그인이 안 되면 팀 관리자에게 문의하세요."
      )
    )
  );
}

function openResetPassword() {
  const body = el(
    "div",
    {},
    el("p", { class: "modal__text" }, "가입한 이메일로 비밀번호 재설정 링크를 보내 드립니다."),
    el(
      "label",
      { class: "field" },
      el("span", { class: "field__label" }, "이메일"),
      el("input", { class: "field__input", type: "email", id: "reset-email", placeholder: "name@example.com" })
    )
  );
  ui.openModal({
    title: "비밀번호 재설정",
    body,
    actions: [
      { label: "닫기", kind: "ghost" },
      {
        label: "메일 보내기",
        kind: "primary",
        onClick: async (api) => {
          const email = $("#reset-email", api.body).value.trim();
          if (!email) {
            toast("이메일을 입력해 주세요.", "error");
            return false;
          }
          try {
            await data.requestPasswordReset(email);
            toast("재설정 메일을 보냈습니다. 메일함(스팸함 포함)을 확인해 주세요.");
          } catch (error) {
            toast(data.errorMessage(error), "error");
            return false;
          }
        },
      },
    ],
  });
}

/* ---------------- 회원가입 ---------------- */

let profileWatcher = null;
/** 가입 신청 처리 중인지 — 이때는 onAuth 콜백이 화면을 가로채지 않습니다. */
let signingUp = false;

function stopProfileWatcher() {
  if (!profileWatcher) return;
  try {
    profileWatcher();
  } catch (error) {
    /* 이미 종료된 구독 */
  }
  profileWatcher = null;
}

/** 승인 대기 화면에서 본인 상태를 실시간으로 지켜봅니다. */
function ensureProfileWatcher() {
  const uid = state.authUser?.uid;
  if (!uid || profileWatcher) return;
  profileWatcher = data.watchProfile(uid, (profile) => {
    if (!profile) return;
    state.profile = profile;
    if (profile.role === "admin" || profile.status === "approved") {
      stopProfileWatcher();
      toast("가입이 승인되었습니다. 지금부터 사용할 수 있습니다.");
      bootAfterLogin();
      return;
    }
    renderStatusGate(profile);
  });
}

function formatWhen(value) {
  const date =
    value instanceof Date
      ? value
      : value && typeof value.toDate === "function"
        ? value.toDate()
        : value
          ? new Date(value)
          : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getMonth() + 1}월 ${date.getDate()}일 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function renderSignup({ prefill = {}, notice = "" } = {}) {
  const app = appRoot();
  const form = el(
    "form",
    { class: "login-form", autocomplete: "on" },
    el(
      "label",
      { class: "field" },
      el("span", { class: "field__label" }, "이름"),
      el("input", {
        class: "field__input",
        type: "text",
        name: "name",
        autocomplete: "name",
        placeholder: "예: 이호영",
        value: prefill.name || "",
        required: "required",
      })
    ),
    el(
      "label",
      { class: "field" },
      el("span", { class: "field__label" }, "이메일 (로그인 ID)"),
      el("input", {
        class: "field__input",
        type: "email",
        name: "email",
        inputmode: "email",
        autocomplete: "username",
        placeholder: "name@example.com",
        value: prefill.email || "",
        required: "required",
      })
    ),
    el(
      "label",
      { class: "field" },
      el("span", { class: "field__label" }, "비밀번호 (6자 이상)"),
      el("input", {
        class: "field__input",
        type: "password",
        name: "password",
        autocomplete: "new-password",
        placeholder: "6자 이상",
        required: "required",
      })
    ),
    el(
      "label",
      { class: "field" },
      el("span", { class: "field__label" }, "비밀번호 확인"),
      el("input", {
        class: "field__input",
        type: "password",
        name: "password2",
        autocomplete: "new-password",
        placeholder: "한 번 더 입력",
        required: "required",
      })
    ),
    el(
      "label",
      { class: "field" },
      el("span", { class: "field__label" }, "연락처 (선택)"),
      el("input", {
        class: "field__input",
        type: "tel",
        name: "phone",
        inputmode: "tel",
        autocomplete: "tel",
        placeholder: "010-0000-0000",
        value: prefill.phone || "",
      })
    ),
    el("p", { class: "form-error", role: "alert" }, notice),
    el("button", { class: "btn btn--primary btn--lg", type: "submit" }, "가입 신청")
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const errorEl = form.querySelector(".form-error");
    const submit = form.querySelector('button[type="submit"]');
    const values = {
      name: form.elements.name.value.trim(),
      email: form.elements.email.value.trim(),
      password: form.elements.password.value,
      password2: form.elements.password2.value,
      phone: form.elements.phone.value.trim(),
    };
    errorEl.textContent = "";
    if (!values.name) {
      errorEl.textContent = "이름을 입력해 주세요.";
      return;
    }
    if (!values.email) {
      errorEl.textContent = "이메일을 입력해 주세요.";
      return;
    }
    if (values.password.length < 6) {
      errorEl.textContent = "비밀번호는 6자 이상이어야 합니다.";
      return;
    }
    if (values.password !== values.password2) {
      errorEl.textContent = "비밀번호 확인이 일치하지 않습니다.";
      return;
    }
    submit.disabled = true;
    submit.textContent = "신청 중…";
    signingUp = true;
    try {
      const { user, profile } = await data.signUp(values);
      signingUp = false;
      state.authUser = user;
      state.profile = profile;
      renderStatusGate(profile);
    } catch (error) {
      signingUp = false;
      const current = data.authInstance()?.currentUser;
      if (current) {
        // 로그인 계정은 만들어졌는데 신청 문서 저장만 실패한 경우
        state.authUser = current;
        state.profile = null;
        renderCompleteSignup({
          prefill: values,
          notice: `가입 신청을 마저 저장하지 못했습니다. ${data.errorMessage(error)}`,
        });
        return;
      }
      errorEl.textContent = data.errorMessage(error);
      submit.disabled = false;
      submit.textContent = "가입 신청";
    }
  });

  app.replaceChildren(
    el(
      "div",
      { class: "app app--center app--login" },
      el(
        "div",
        { class: "login-hero" },
        brandMark({ large: true }),
        el("h1", { class: "login-title" }, "회원가입"),
        el("p", { class: "login-sub" }, "관리자 승인 후 사용할 수 있습니다")
      ),
      el("div", { class: "card" }, form),
      el(
        "button",
        { class: "btn btn--ghost", type: "button", onclick: () => renderLogin() },
        "로그인으로 돌아가기"
      )
    )
  );
}

/* ---------------- 로그인 계정만 있고 신청 문서가 없을 때 (가입 마무리) ---------------- */

function renderCompleteSignup({ prefill = {}, notice = "" } = {}) {
  const app = appRoot();
  const email = state.authUser?.email || prefill.email || "";
  const form = el(
    "form",
    { class: "login-form" },
    el(
      "p",
      { class: "modal__text" },
      "로그인은 되었지만 가입 신청 정보가 아직 저장되지 않았습니다. 이름을 확인해 주세요."
    ),
    el(
      "label",
      { class: "field" },
      el("span", { class: "field__label" }, "이름"),
      el("input", {
        class: "field__input",
        type: "text",
        name: "name",
        placeholder: "예: 이성연",
        value: prefill.name || "",
        required: "required",
      })
    ),
    el(
      "label",
      { class: "field" },
      el("span", { class: "field__label" }, "연락처 (선택)"),
      el("input", {
        class: "field__input",
        type: "tel",
        name: "phone",
        inputmode: "tel",
        placeholder: "010-0000-0000",
        value: prefill.phone || "",
      })
    ),
    el("p", { class: "muted small" }, `이메일: ${email}`),
    el("p", { class: "form-error", role: "alert" }, notice),
    el("button", { class: "btn btn--primary btn--lg", type: "submit" }, "가입 신청 저장")
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = form.elements.name.value.trim();
    const phone = form.elements.phone.value.trim();
    if (!name) return;
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const profile = await data.createPendingProfile(state.authUser.uid, { name, email, phone });
      state.profile = profile;
      renderStatusGate(profile);
    } catch (error) {
      form.querySelector(".form-error").textContent = data.errorMessage(error);
      submit.disabled = false;
    }
  });

  app.replaceChildren(
    el(
      "div",
      { class: "app app--center app--login" },
      el("div", { class: "login-hero" }, el("h1", { class: "login-title" }, "가입 신청 마무리")),
      el("div", { class: "card" }, form),
      el(
        "button",
        {
          class: "btn btn--ghost",
          type: "button",
          onclick: async () => {
            stopProfileWatcher();
            await data.logout();
          },
        },
        "다른 계정으로 로그인"
      )
    )
  );
}

/* ---------------- 승인 대기 / 거절 / 비활성 안내 화면 ---------------- */

const GATE_COPY = {
  pending: {
    icon: "clock",
    title: "가입 승인 대기 중",
    text: "가입 신청이 접수되었습니다. 팀 관리자가 승인하면 바로 사용할 수 있습니다.",
    hint: "승인되면 이 화면이 자동으로 넘어갑니다. 오래 기다리면 관리자에게 알려 주세요.",
  },
  rejected: {
    icon: "warn",
    title: "가입이 거절되었습니다",
    text: "가입 신청이 승인되지 않았습니다.",
    hint: "다시 사용하려면 팀 관리자에게 상태 변경을 요청해 주세요.",
  },
  inactive: {
    icon: "warn",
    title: "사용이 중지된 계정입니다",
    text: "현재 이 계정으로는 출퇴근 기록을 사용할 수 없습니다.",
    hint: "팀 관리자에게 문의해 주세요.",
  },
};

function renderStatusGate(profile) {
  state.profile = profile;
  const app = appRoot();
  const copy = GATE_COPY[profile.status] || GATE_COPY.pending;
  const applied = formatWhen(profile.createdAt);

  app.replaceChildren(
    el(
      "div",
      { class: "app app--center app--login" },
      el(
        "div",
        { class: "login-hero" },
        brandMark({ large: true }),
        el("h1", { class: "login-title" }, "밀리미터 출석부"),
        el("p", { class: "login-sub" }, `${profile.name} · ${profile.email || state.authUser?.email || ""}`)
      ),
      el(
        "div",
        { class: "card status-gate" },
        el("span", { class: `status-gate__icon status-gate__icon--${profile.status}`, html: icons[copy.icon] || icons.clock }),
        el("h2", { class: "status-gate__title" }, copy.title),
        el("p", { class: "status-gate__text" }, copy.text),
        profile.statusNote ? el("p", { class: "status-gate__note" }, `사유: ${profile.statusNote}`) : null,
        el("p", { class: "status-gate__hint" }, copy.hint),
        applied ? el("p", { class: "muted small" }, `신청 시각 ${applied}`) : null,
        el(
          "div",
          { class: "status-gate__actions" },
          el("button", { class: "btn btn--soft", type: "button", onclick: checkMyStatus }, "상태 다시 확인"),
          el(
            "button",
            {
              class: "btn btn--ghost",
              type: "button",
              onclick: async () => {
                stopProfileWatcher();
                await data.logout();
              },
            },
            "로그아웃"
          )
        )
      ),
      el("p", { class: "login-help" }, "문의: 팀 관리자")
    )
  );
  ensureProfileWatcher();
}

async function checkMyStatus() {
  const uid = state.authUser?.uid;
  if (!uid) {
    renderLogin();
    return;
  }
  try {
    const profile = await data.getUserProfile(uid);
    if (!profile) {
      renderCompleteSignup();
      return;
    }
    state.profile = profile;
    if (profile.role === "admin" || profile.status === "approved") {
      stopProfileWatcher();
      await bootAfterLogin();
      return;
    }
    renderStatusGate(profile);
    toast(profile.status === "pending" ? "아직 승인 대기 중입니다." : "상태가 바뀌지 않았습니다.");
  } catch (error) {
    toast(data.errorMessage(error), "error");
  }
}

/* ---------------- 부트 ---------------- */

/* 근접 자동 출퇴근 확인 (현장 500m)
   앱을 열 때와 화면에 다시 올릴 때 한 번씩만 확인합니다.
   확인창은 사용자가 ‘출근하기 / 퇴근하기’를 눌렀을 때만 기록하고,
   권한이 없거나 위치를 못 잡으면 조용히 넘어갑니다. */
let proximityTimer = null;

function scheduleProximityCheck(delay = 800) {
  if (!state.profile) return;
  clearTimeout(proximityTimer);
  proximityTimer = setTimeout(() => {
    Promise.resolve(maybeCheckProximity({ state, refresh: context().refresh })).catch((error) =>
      console.warn("[proximity]", error)
    );
  }, delay);
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    scheduleProximityCheck(600);
    scheduleBadgeRefresh(600);
  }
});
window.addEventListener("focus", () => {
  scheduleProximityCheck(600);
  scheduleBadgeRefresh(600);
});

/* 알림 숫자 배지 최신화 — 앱이 다시 보일 때와 앱이 켜져 있는 동안(2분마다)
   공지·현장·팀원·지출 자료를 조용히 다시 읽어 배지를 맞춥니다. */
let badgeRefreshAt = 0;
let badgeRefreshBusy = false;
let badgeRefreshTimer = null;
let badgeWatchStarted = false;

async function refreshBadgeData({ force = false } = {}) {
  if (!state.profile || !state.alertsReady || badgeRefreshBusy) return;
  const now = Date.now();
  if (!force && now - badgeRefreshAt < 8000) return;
  badgeRefreshAt = now;
  badgeRefreshBusy = true;
  try {
    await Promise.all([
      reloadNotices().catch(() => {}),
      reloadSites().catch(() => {}),
      reloadMembers().catch(() => {}),
    ]);
    await reloadAlerts().catch(() => {});
    /* 화면을 다시 그리지 않으므로 ‘확인 처리’는 하지 않고 숫자만 맞춥니다. */
    refreshBadges({ acknowledge: false });
  } finally {
    badgeRefreshBusy = false;
  }
}

function scheduleBadgeRefresh(delay = 500) {
  if (!state.profile) return;
  clearTimeout(badgeRefreshTimer);
  badgeRefreshTimer = setTimeout(() => {
    refreshBadgeData().catch((error) => console.warn("[badges]", error));
  }, delay);
}

function startBadgeWatch() {
  if (badgeWatchStarted) return;
  badgeWatchStarted = true;
  setInterval(() => {
    if (document.visibilityState !== "visible") return;
    refreshBadgeData().catch(() => {});
  }, 120000);
}

async function bootAfterLogin() {
  state.alertsReady = false;
  state.badgeCounts = null;
  try {
    await reloadAll();
  } catch (error) {
    console.warn("[boot] 데이터 로딩 일부 실패", error);
    state.dataError = data.errorMessage(error);
  }
  /* 공지 — 아직 Firestore 규칙(notices)을 게시하지 않았어도 앱은 그대로 열려야 합니다. */
  await reloadNotices().catch((error) => {
    console.warn("[notices] 목록을 불러오지 못했습니다", error);
    state.notices = [];
  });
  /* 알림 숫자 배지 기준선 — 이 기기에서 처음 쓰는 사용자라면 지금 있는 현장·모집중·
     구직중·이미 처리된 지출을 ‘이미 본 것’으로 잡아 옛 데이터가 한꺼번에 뜨지 않게 합니다.
     (지금 pending 가입·pending 지출·안 본 공지는 기준선과 상관없이 바로 표시됩니다) */
  try {
    alerts.ensureAlertBaseline(state.profile?.uid, {
      sites: state.sites,
      members: state.members,
      myExpenses: state.alertData?.myExpenses || [],
    });
  } catch (error) {
    console.warn("[alerts] 기준선을 잡지 못했습니다", error);
  }
  state.alertsReady = true;
  renderShell();
  scheduleProximityCheck(1200);
  startBadgeWatch();
  /* 첫 화면(출퇴근)에 가장 최근 공지 1건을 팝업으로 — 본 적 있으면 뜨지 않습니다. */
  setTimeout(() => {
    try {
      maybeShowNoticePopup(context());
    } catch (error) {
      console.warn("[notices] 팝업을 띄우지 못했습니다", error);
    }
  }, 450);
  /* 현장 팀장이 자기 현장 기록을 조회할 수 있게, 계정 문서의 leaderSiteIds 를 현장 문서와 맞춰 둡니다(관리자만). */
  if (isAdmin()) data.repairLeaderSiteIds(state.sites).catch(() => {});
  // 관리자에게 승인 대기 건수를 한 번 더 알려 줍니다(탭 배지와 함께).
  const pendingCount = state.pendingUsers?.length || 0;
  if (isAdmin() && pendingCount > 0) {
    toast(`가입 승인 대기 ${pendingCount}건이 있습니다. ‘팀원’ 탭에서 확인하세요.`);
  }
}

function routeAfterAuth(user) {
  const previousUid = state.authUser?.uid;
  state.authUser = user;
  if (!user) {
    stopProfileWatcher();
    state.profile = null;
    state.members = [];
    state.pendingUsers = [];
    state.blockedUsers = [];
    state.allUsers = [];
    state.sites = [];
    state.notices = [];
    state.alertData = { myExpenses: [], leaderPending: [], pendingExpensesAll: [] };
    state.badgeCounts = null;
    state.alertsReady = false;
    // 팀원 초대 링크(?join=1)로 들어왔으면 로그인 대신 회원가입 화면을 보여 줍니다.
    if (consumeJoinInvite()) renderSignup();
    else renderLogin();
    return;
  }
  // 이미 로그인된 상태로 초대 링크를 열었다면 주소만 정리합니다.
  if (joinInvitePending) consumeJoinInvite();
  if (previousUid && previousUid !== user.uid) stopProfileWatcher();
  // 회원가입 처리 중에는 가입 흐름이 화면을 넘깁니다.
  if (signingUp) return;
  data
    .getUserProfile(user.uid)
    .then((profile) => {
      if (profile) {
        state.profile = profile;
        if (profile.role === "admin" || profile.status === "approved") {
          stopProfileWatcher();
          bootAfterLogin();
          return;
        }
        renderStatusGate(profile);
        return;
      }
      renderCompleteSignup();
    })
    .catch((error) => {
      console.error("[profile]", error);
      state.authUser = null;
      renderLogin({ notice: `${data.errorMessage(error)} (보안 규칙에서 users 읽기가 허용되어야 합니다.)` });
      data.logout().catch(() => {});
    });
}

export function boot() {
  state.booted = true;
  if (!data.isConfigured) {
    renderSetupNeeded();
    return;
  }
  const init = data.init();
  if (!init.ok) {
    renderSetupNeeded();
    return;
  }
  data.onAuth(routeAfterAuth);
}

/* 서비스 워커 등록 (홈 화면 추가·오프라인 최소 지원) */
if ("serviceWorker" in navigator && location.protocol === "https:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => undefined);
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
