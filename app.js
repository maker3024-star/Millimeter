/* =========================================================================
   밀리미터 출석부 — 앱 셸 (로그인, 화면 전환, 공통 상태)
   ========================================================================= */

import * as data from "./lib/data.js";
import * as calc from "./lib/calc.js";
import * as ui from "./lib/ui.js";
import { renderAttendance } from "./views/attendance.js";
import { renderRecords } from "./views/records.js";
import { renderSites } from "./views/sites.js";
import { renderTeam } from "./views/team.js";
import { renderSettle } from "./views/settle.js";
import { renderProfile } from "./views/profile.js";

const { $, el, icons, toast } = ui;

/* ---------------- 앱 상태 ---------------- */

export const state = {
  booted: false,
  authUser: null,
  profile: null,
  members: [],
  sites: [],
  tab: "attendance",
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
};

const TABS = [
  { id: "attendance", label: "출퇴근", icon: "clock", roles: ["admin", "member"] },
  { id: "records", label: "내 기록", icon: "calendar", roles: ["admin", "member"] },
  { id: "sites", label: "현장", icon: "pin", roles: ["admin"] },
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
  return ids;
}

/* ---------------- 공통 데이터 로딩 ---------------- */

export async function reloadMembers() {
  if (!isAdmin()) return state.members;
  state.members = await data.listUsers();
  return state.members;
}

export async function reloadSites() {
  state.sites = await data.listSites();
  return state.sites;
}

export async function reloadAll() {
  await Promise.all([reloadMembers().catch(() => {}), reloadSites().catch(() => {})]);
}

export function context() {
  return {
    state,
    data,
    calc,
    ui,
    profile: state.profile,
    isAdmin: isAdmin(),
    members: state.members,
    sites: state.sites,
    reloadMembers,
    reloadSites,
    reloadAll,
    go,
    refresh: () => renderCurrentTab({ force: true }),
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
  updateNav();
  if (location.hash !== `#/${tab}`) history.replaceState(null, "", `#/${tab}`);
  renderCurrentTab();
}

function updateNav() {
  ui.$$("[data-tab]").forEach((btn) => {
    const active = btn.dataset.tab === state.tab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-current", active ? "page" : "false");
  });
}

async function renderCurrentTab({ force = false } = {}) {
  const root = $("#view");
  if (!root || !state.profile) return;
  // 권한이 바뀌었거나 주소(#/team 등)로 직접 들어온 경우 허용된 화면으로 되돌립니다.
  if (!allowedTabIds().includes(state.tab)) {
    state.tab = "attendance";
    updateNav();
  }
  const token = (renderToken += 1);
  root.dataset.token = String(token);
  const view = VIEWS[state.tab] || renderAttendance;
  try {
    await view(root, { ...context(), force });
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
      el("span", { class: "brand-mark", html: brandMarkSvg() }),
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

function brandMarkSvg() {
  return `<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="2" y="9" width="28" height="14" rx="4" fill="currentColor"/><path d="M8 9v5M12 9v3M16 9v5M20 9v3M24 9v5" stroke="#eef1f4" stroke-width="1.6" stroke-linecap="round"/></svg>`;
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
  updateNav();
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
        el("span", { class: "brand-mark brand-mark--lg", html: brandMarkSvg() }),
        el("h1", { class: "login-title" }, "밀리미터 출석부"),
        el("p", { class: "login-sub" }, "목수팀 출퇴근 · 공수 기록")
      ),
      el("div", { class: "card" }, form),
      el(
        "p",
        { class: "login-help" },
        "계정은 관리자가 등록합니다. 로그인이 안 되면 팀 관리자에게 문의하세요."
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

/* ---------------- 프로필 없음 (첫 로그인) ---------------- */

function renderMissingProfile() {
  const app = appRoot();
  const email = state.authUser?.email || "";
  const form = el(
    "form",
    { class: "login-form" },
    el("p", { class: "modal__text" }, "로그인은 되었지만 팀원 정보가 아직 없습니다. 이름을 입력하면 팀원으로 등록됩니다."),
    el(
      "label",
      { class: "field" },
      el("span", { class: "field__label" }, "이름"),
      el("input", { class: "field__input", type: "text", name: "name", placeholder: "예: 이성연", required: "required" })
    ),
    el("p", { class: "muted small" }, `이메일: ${email}`),
    el("p", { class: "form-error", role: "alert" }, ""),
    el("button", { class: "btn btn--primary btn--lg", type: "submit" }, "등록하고 시작하기")
  );
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const name = form.elements.name.value.trim();
    if (!name) return;
    const submit = form.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const profile = await data.createOwnProfile(state.authUser.uid, { name, email });
      state.profile = profile;
      await bootAfterLogin();
    } catch (error) {
      form.querySelector(".form-error").textContent = data.errorMessage(error);
      submit.disabled = false;
    }
  });
  app.replaceChildren(
    el(
      "div",
      { class: "app app--center app--login" },
      el("div", { class: "login-hero" }, el("h1", { class: "login-title" }, "팀원 정보 등록")),
      el("div", { class: "card" }, form),
      el(
        "button",
        { class: "btn btn--ghost", type: "button", onclick: () => data.logout() },
        "다른 계정으로 로그인"
      )
    )
  );
}

/* ---------------- 부트 ---------------- */

async function bootAfterLogin() {
  try {
    await reloadAll();
  } catch (error) {
    console.warn("[boot] 데이터 로딩 일부 실패", error);
    state.dataError = data.errorMessage(error);
  }
  renderShell();
}

function routeAfterAuth(user) {
  state.authUser = user;
  if (!user) {
    state.profile = null;
    state.members = [];
    state.sites = [];
    renderLogin();
    return;
  }
  data
    .getUserProfile(user.uid)
    .then((profile) => {
      if (profile) {
        state.profile = profile;
        bootAfterLogin();
      } else {
        renderMissingProfile();
      }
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
