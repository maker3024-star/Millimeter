/* =========================================================================
   화면: 월 정산 · 기록 관리 (관리자)
   - 팀원별 월 공수/예상 급여
   - 출퇴근 기록 수정(시각·현장·메모) + 수정 로그
   - 누락 기록 추가, CSV 내려받기
   - 현장 상세의 ‘지출 내역’(식비 및 이동경비 / 부자재 및 기타잡비)
     · 그 현장의 팀장: 추가(즉시 승인)·승인·거절·수정·삭제 모두
     · 그 현장의 근무자: 추가(승인 대기)와 본인 승인 대기 건 수정·삭제만
     · 그 외(관리자 포함): 조회만
   - 일당(과 일당으로 계산한 예상 급여)은 관리자만 봅니다.
   ========================================================================= */

import * as data from "../lib/data.js";
import * as calc from "../lib/calc.js";
import * as ui from "../lib/ui.js";
import { openRecordEditor } from "./record-edit.js";
import { canEditRecord, findSite, canManageSiteExpenses, canAddSiteExpense, isSiteWorker } from "../lib/permissions.js";
import {
  expenseTotals,
  expenseSummaryBlock,
  expenseItemRow,
  expenseErrorBlock,
  expenseRowActions,
  expenseStatusMeta,
  openExpenseEditor,
  deleteExpenseWithConfirm,
  reviewExpenseWithConfirm,
} from "./site-expenses.js";
import { openStatementModal } from "./statement.js";

const { el, esc, icons, toast } = ui;
const DEFAULT_WAGE = 300000;
const DOW_LABEL = ["일", "월", "화", "수", "목", "금", "토"];
const expenseStatusLabel = (status) => expenseStatusMeta(status).label;

/** 텍스트를 클립보드에 복사합니다. 클립보드 API가 막힌 환경에서는 예전 방식으로 한 번 더 시도합니다. */
async function copyToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (error) {
    /* 아래 예전 방식으로 다시 시도합니다. */
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "readonly");
    area.setAttribute("aria-hidden", "true");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch (error) {
    return false;
  }
}

export async function renderSettle(root, ctx) {
  const token = root.dataset.token;
  const alive = () => root.dataset.token === token && document.body.contains(root);
  /* 일당과 일당으로 계산한 금액(예상 급여)은 관리자만 봅니다. */
  const seesWage = () => ctx.profile?.role === "admin" || ctx.isAdmin === true;
  /* 기록 수정·저장 권한: 관리자 역할이 아니라 ‘그 기록이 속한 현장의 팀장’만 (서버 규칙과 같은 기준).
     관리자라도 그 현장의 팀장이 아니면 수정할 수 없고, 일반 팀원이라도 그 현장 팀장이면 수정할 수 있습니다. */
  const canEdit = (record) => canEditRecord(ctx, record);
  const leaderTextOf = (siteId) => {
    const site = findSite(ctx.sites, siteId);
    if (!site || !site.leaderUid) return "미지정";
    return site.leaderName || ctx.members.find((m) => m.uid === site.leaderUid)?.name || "지정됨";
  };

  /* 기록마다 반장(현장 팀장) 수당 대상 여부를 붙입니다 — 어느 한 현장이든 팀장으로 지정된 사람 기준. */
  const withAllowance = (list) => {
    if (typeof data.annotateLeaderAllowance === "function") return data.annotateLeaderAllowance(list, ctx.sites);
    return (list || []).map((record) => {
      const leaderWork = calc.isLeaderWorkRecord(record, ctx.sites);
      return { ...record, leaderWork, leaderAllowance: leaderWork ? calc.LEADER_ALLOWANCE : 0 };
    });
  };

  /* 반장 수당 내역 문구 — 이 현장에서 반장 수당이 붙은 사람과 일수.
     해당 현장 팀장뿐 아니라 다른 현장 팀장이 와서 일한 날도 있어 이름별로 나눠 보여 줍니다. */
  const leaderSubText = (siteKey, entries, leaderDays) => {
    const withDays = (entries || []).filter((item) => item && item.days > 0);
    if (!withDays.length) return `${leaderTextOf(siteKey)} · 0일 × 12만 원`;
    if (withDays.length === 1) return `${withDays[0].name} · ${withDays[0].days}일 × 12만 원`;
    return `${withDays.map((item) => `${item.name} ${item.days}일`).join(" · ")} · 총 ${leaderDays}일 × 12만 원`;
  };

  /* 정산 금액 한 줄 (관리자만) */
  const payRow = (label, sub, amount, extraClass = "") =>
    el(
      "div",
      { class: `settle-pay__row ${extraClass}`.trim() },
      el(
        "span",
        { class: "settle-pay__label" },
        label,
        sub ? el("span", { class: "settle-pay__sub" }, sub) : null
      ),
      el("strong", { class: "settle-pay__value" }, calc.fmtWon(amount))
    );

  /** 기본 인건비 · 반장 수당 · 지출 내역 · 총 합산 내역 (관리자만 보입니다)
   *  - expense 를 넘기면 ‘지출 내역’ 줄을 넣고, 총 합산에는 지출까지 더한 금액을 받습니다.
   *  - 지출이 0원이어도 줄을 그대로 보여 레이아웃이 흔들리지 않게 합니다(expense: null 이면 줄 숨김). */
  const payBreakdownBlock = ({ basicPay, allowance, expense = null, expenseSub = "", totalPay, leaderLabel = "반장 수당", leaderSub = "", totalLabel = "총 합산 인건비", extraClass = "" }) => {
    if (!seesWage()) return null;
    return el(
      "div",
      { class: `settle-pay ${extraClass}`.trim() },
      payRow("기본 인건비", "", basicPay),
      payRow(leaderLabel, leaderSub, allowance),
      expense == null ? null : payRow("지출 내역", expenseSub, expense, "settle-pay__row--expense"),
      payRow(totalLabel, "", totalPay, "settle-pay__row--total")
    );
  };

  root.replaceChildren(ui.loadingBlock("정산 자료를 불러오는 중…"));

  let month = ctx.state.month || calc.thisMonthKey();
  let records = [];
  let filterUid = "all";
  let showEmptyMembers = false;
  let loadError = "";
  /* 정산 보기: 현장별(누가 어느 현장에 몇 일·몇 공수 들어갔는지) ↔ 팀원별(기존)
     - 처음 열 때는 현장별, 사용자가 팀원별을 고르면 그 화면에서는 계속 팀원별 */
  let groupBy = ctx.state.settleGroupBy === "member" ? "member" : "site";
  /* 현장 상세 페이지 — 값이 있으면 그 현장의 1일~말일 기록만 한 페이지로 보여 줍니다. */
  let openSiteKey = null;
  /* 현장 상세 달력에서 마지막으로 누른 날짜(선택 표시용) */
  let pickedDay = "";
  let calGrid = null;
  /* 현장 상세 '기간별 기록' 범위 — 이 달 안에서만 고를 수 있습니다. */
  let rangeStart = "";
  let rangeEnd = "";
  /* 기간 카드에서 다시 그릴 요소들 */
  let rangeRefs = null;
  /* 이 달 전체 현장 지출 내역 (siteExpenses) — 실패해도 정산 화면은 그대로 열립니다. */
  let expenses = [];
  let expenseError = "";
  /* 정산 목록의 ‘전체 기록’ 카드 — 기본은 접힘(한 줄 요약), 펼치면 기간별로 조회합니다. */
  let recordsOpen = false;
  let listRangeStart = "";
  let listRangeEnd = "";

  /** 이 달 지출 내역 불러오기 — 실패(규칙 미게시 등)는 expenseError 에 담고 계속 진행합니다. */
  async function loadExpenses() {
    if (typeof data.listMonthExpenses !== "function") {
      expenses = [];
      expenseError = "";
      return;
    }
    try {
      expenses = (await data.listMonthExpenses(month)) || [];
      expenseError = "";
    } catch (error) {
      expenses = [];
      expenseError = data.errorMessage(error);
    }
  }

  /** 현장 하나의 이 달 지출 목록 */
  function expensesForSite(siteKey) {
    if (!siteKey) return [];
    return expenses.filter((item) => item.siteId === siteKey);
  }

  /** 합산 줄의 지출 내역 부제 — 승인 N건 · 승인 대기 N건 (승인분만 금액에 더합니다) */
  function expenseSubText(approvedCount = 0, pendingCount = 0) {
    return [approvedCount ? `승인 ${approvedCount}건` : "", pendingCount ? `승인 대기 ${pendingCount}건` : ""]
      .filter(Boolean)
      .join(" · ");
  }

  try {
    await ctx.reloadMembers();
    /* 반장 수당은 현장 문서의 leaderUid 로 정해지므로 현장 목록도 새로 읽습니다. */
    if (typeof ctx.reloadSites === "function") await ctx.reloadSites().catch(() => {});
    records = withAllowance(await data.listMonthRecords(month));
  } catch (error) {
    loadError = data.errorMessage(error);
  }
  /* 지출 내역은 따로 불러옵니다 — 보안 규칙이 아직 게시되지 않아도 정산 화면은 열려야 합니다. */
  await loadExpenses();
  if (!alive()) return;

  const header = el(
    "div",
    { class: "section-head" },
    el(
      "div",
      {},
      el("h2", { class: "screen-title" }, "정산 · 기록 관리"),
      el("p", { class: "screen-sub" }, seesWage() ? "월별 공수와 인건비 합산" : "월별 공수")
    ),
    seesWage()
      ? el(
          "button",
          { class: "btn btn--soft btn--sm btn--inline", type: "button", onclick: () => openAddRecord() },
          el("span", { class: "btn__icon", html: icons.plus }),
          "기록 추가"
        )
      : null
  );

  const monthBar = el(
    "div",
    { class: "month-bar" },
    el("button", { class: "icon-btn icon-btn--outline month-step", type: "button", "aria-label": "이전 달", html: icons.chevronLeft, onclick: () => shift(-1) }),
    el("button", { class: "month-label", type: "button", onclick: () => toast("월 선택은 아래 목록 상단의 화살표로 이동합니다.") }, calc.monthLabel(month)),
    el("button", { class: "icon-btn icon-btn--outline month-step", type: "button", "aria-label": "다음 달", html: icons.chevronRight, onclick: () => shift(1) })
  );

  const totalsCard = el("section", { class: "card summary-card" });
  const memberCard = el("section", { class: "card" });
  const siteWrap = el("div", { class: "stack" });
  const modeBar = el(
    "div",
    { class: "segmented", role: "tablist", "aria-label": "현장별 / 팀원별 정산" },
    modeButton("site", "현장별"),
    modeButton("member", "팀원별")
  );
  const recordCard = el("section", { class: "card" });
  const detailWrap = el("div", { class: "stack" });
  detailWrap.style.display = "none";
  root.replaceChildren(header, monthBar, modeBar, totalsCard, memberCard, siteWrap, recordCard, detailWrap);
  if (loadError) root.prepend(el("div", { class: "inline-error" }, loadError));

  /* 안드로이드 뒤로가기(제스처)로도 정산 목록으로 돌아오게 합니다. */
  const onPopState = () => {
    if (!alive()) {
      window.removeEventListener("popstate", onPopState);
      return;
    }
    if (openSiteKey) {
      openSiteKey = null;
      pickedDay = "";
      rangeStart = "";
      rangeEnd = "";
      rangeRefs = null;
      draw();
    }
  };
  window.addEventListener("popstate", onPopState);

  draw();

  function modeButton(id, label) {
    const active = groupBy === id;
    return el(
      "button",
      {
        class: `segmented__item ${active ? "is-active" : ""}`,
        type: "button",
        role: "tab",
        "aria-selected": active ? "true" : "false",
        onclick: () => {
          if (groupBy === id) return;
          groupBy = id;
          ctx.state.settleGroupBy = id;
          modeBar.replaceChildren(modeButton("site", "현장별"), modeButton("member", "팀원별"));
          draw();
        },
      },
      label
    );
  }

  async function shift(delta) {
    month = calc.shiftMonth(month, delta);
    ctx.setMonth(month);
    pickedDay = "";
    /* 달을 바꾸면 기간도 그 달 기본값(1일~오늘)으로 다시 맞춥니다. */
    rangeStart = "";
    rangeEnd = "";
    monthBar.children[1].textContent = calc.monthLabel(month);
    recordCard.replaceChildren(ui.loadingBlock("기록을 불러오는 중…"));
    detailWrap.replaceChildren(ui.loadingBlock("기록을 불러오는 중…"));
    memberCard.replaceChildren();
    siteWrap.replaceChildren();
    listRangeStart = "";
    listRangeEnd = "";
    try {
      records = withAllowance(await data.listMonthRecords(month));
      loadError = "";
    } catch (error) {
      loadError = data.errorMessage(error);
      toast(loadError, "error");
    }
    await loadExpenses();
    draw();
  }

  /** 반장 수당 대상 일수 (그 사람 기록 가운데 팀장으로 지정된 사람이 출퇴근을 마친 근무일) */
  function leaderDaysOf(own) {
    return own.filter((r) => r.leaderWork).length;
  }

  function memberRows() {
    const members = ctx.members;
    const rows = members.map((member) => {
      const own = records.filter((r) => r.uid === member.uid && r.checkIn);
      const totalGongsu = own.reduce((sum, r) => sum + (r.checkOut ? r.gongsu : 0), 0);
      const basic = Math.round(totalGongsu * (member.dailyWage || DEFAULT_WAGE));
      return {
        member,
        records: own,
        days: own.filter((r) => r.checkOut).length,
        totalGongsu,
        ...calc.payWithAllowance(basic, leaderDaysOf(own)),
        open: own.some((r) => r.checkIn && !r.checkOut),
      };
    });
    // users 문서에 없는 기록(예전 데이터)도 놓치지 않도록 별도 표시
    const known = new Set(members.map((m) => m.uid));
    const orphans = records.filter((r) => r.uid && !known.has(r.uid) && r.checkIn);
    if (orphans.length) {
      const grouped = new Map();
      for (const record of orphans) {
        if (!grouped.has(record.uid)) grouped.set(record.uid, []);
        grouped.get(record.uid).push(record);
      }
      for (const [uid, own] of grouped) {
        const totalGongsu = own.reduce((sum, r) => sum + (r.checkOut ? r.gongsu : 0), 0);
        const basic = Math.round(totalGongsu * DEFAULT_WAGE);
        rows.push({
          member: { uid, name: own[0].memberName || "(이름 없음)", dailyWage: DEFAULT_WAGE, role: "member", email: own[0].memberEmail || "" },
          records: own,
          days: own.filter((r) => r.checkOut).length,
          totalGongsu,
          ...calc.payWithAllowance(basic, leaderDaysOf(own)),
          open: false,
          orphan: true,
        });
      }
    }
    return rows;
  }

  /* ---------------- 팀원 정보 모달 · 계좌 표시 (관리자 전용) ---------------- */

  /** 팀원 계좌 표시 문구 — 은행명 + 계좌번호 (계좌번호가 없으면 빈 문자열) */
  function accountTextOf(member) {
    const number = String(member?.accountNumber || "").trim();
    if (!number) return "";
    const bank = String(member?.bankName || "").trim();
    return bank ? `${bank} ${number}` : number;
  }

  /** 계좌번호만(숫자·하이픈) 복사 — 은행명·예금주는 넣지 않습니다. */
  async function copyMemberAccount(member) {
    const number = String(member?.accountNumber || "").trim();
    if (!number) {
      toast("계좌번호가 등록되어 있지 않습니다.", "error");
      return;
    }
    if (await copyToClipboard(number)) {
      toast("계좌번호를 복사했습니다");
    } else {
      toast(`계좌번호를 복사하지 못했습니다. 길게 눌러 복사해 주세요: ${number}`, "error");
    }
  }

  function accountCopyButton(member, extraClass = "") {
    return el(
      "button",
      {
        class: `copy-btn settle-copy-btn ${extraClass}`.trim(),
        type: "button",
        title: "계좌번호를 복사합니다",
        "aria-label": `${member.name} 계좌번호 복사`,
        onclick: (event) => {
          event.stopPropagation();
          event.preventDefault();
          copyMemberAccount(member);
        },
      },
      el("span", { class: "copy-btn__icon", "aria-hidden": "true", html: icons.copy }),
      "복사"
    );
  }

  /** 팀원의 권한·직책 표시 (관리자 / 현장 팀장 / 일반 팀원) */
  function memberRoleInfo(member) {
    if (!member) return { label: "일반 팀원", pill: "pill--member", sites: [] };
    if (member.role === "admin") return { label: "관리자", pill: "pill--admin", sites: [] };
    const led = (ctx.sites || []).filter(
      (site) =>
        site &&
        ((site.leaderUid && site.leaderUid === member.uid) ||
          (!site.leaderUid && site.leaderName && site.leaderName === member.name))
    );
    if (led.length) {
      return {
        label: "현장 팀장",
        pill: "pill--leader",
        sites: led.map((site) => site.name).filter(Boolean),
      };
    }
    return { label: "일반 팀원", pill: "pill--member", sites: [] };
  }

  function memberInfoButton(member, opts = {}) {
    if (!member || !member.uid) return null;
    return el(
      "button",
      {
        class: "settle-info-btn",
        type: "button",
        title: "팀원 정보 보기",
        "aria-label": `${member.name} 팀원 정보 보기`,
        onclick: (event) => {
          event.stopPropagation();
          event.preventDefault();
          openMemberInfo(member, opts);
        },
      },
      el("span", { class: "settle-info-btn__icon", "aria-hidden": "true" }, "ⓘ"),
      "정보"
    );
  }

  /** 팀원 정보 모달 (관리자 전용) — 팀원 정보 + 이번 달 정산 + 그 현장 근무 요약 */
  function openMemberInfo(member, opts = {}) {
    /* 정산 화면은 관리자 전용 — 일반 팀원에게는 모달을 열지 않습니다. */
    if (!seesWage()) return;
    if (!member || !member.uid) return;
    /* 계좌·연락처 등은 언제나 지금 앱에 들어 있는 최신 팀원 정보에서 읽습니다. */
    const current = ctx.members.find((m) => m.uid === member.uid) || member;
    const monthRow = memberRows().find((row) => row.member.uid === current.uid) || null;
    const role = memberRoleInfo(current);
    const wage = current.dailyWage || DEFAULT_WAGE;
    const days = monthRow ? monthRow.days : 0;
    const totalGongsu = monthRow ? monthRow.totalGongsu : 0;
    const basicPay = monthRow ? monthRow.basicPay : 0;
    const leaderDays = monthRow ? monthRow.leaderDays : 0;
    const allowance = monthRow ? monthRow.allowance : 0;
    const totalPay = monthRow ? monthRow.totalPay : 0;
    const accountNumber = String(current.accountNumber || "").trim();
    const bankName = String(current.bankName || "").trim();
    const holder = String(current.accountHolder || "").trim();

    const infoRow = (label, value, extra = null, rowClass = "") =>
      el(
        "div",
        { class: `member-info__row ${rowClass}`.trim() },
        el("span", { class: "member-info__label" }, label),
        el("span", { class: "member-info__value" }, value, extra)
      );

    const siteInfo = opts.siteInfo || null;
    const body = el(
      "div",
      { class: "member-info" },
      el(
        "div",
        { class: "member-info__tags" },
        el("span", { class: `pill ${role.pill}` }, role.label),
        current.role !== "admin" && role.sites.length
          ? el("span", { class: "member-info__role-sites" }, `팀장 현장: ${role.sites.join(", ")}`)
          : null,
        current.jobSeeking === true
          ? el("span", { class: "pill pill--soon" }, "구직중")
          : el("span", { class: "pill pill--off" }, "구직중 아님")
      ),
      el(
        "section",
        { class: "member-info__section" },
        el("h3", { class: "member-info__title" }, "기본 정보"),
        infoRow("연락처", current.phone || "미등록"),
        infoRow("생년월일", current.birthDate || "미등록"),
        infoRow("지역", current.region || "미등록")
      ),
      el(
        "section",
        { class: "member-info__section" },
        el("h3", { class: "member-info__title" }, "계좌 정보"),
        infoRow("은행명", bankName || "미등록"),
        infoRow("예금주", holder || "미등록"),
        infoRow("계좌번호", accountNumber || "미등록", accountNumber ? accountCopyButton(current) : null)
      ),
      el(
        "section",
        { class: "member-info__section" },
        el("h3", { class: "member-info__title" }, `${calc.monthLabel(month)} 정산`),
        infoRow("일당", calc.fmtWon(wage)),
        infoRow("근무 일수", `${days}일`),
        infoRow("공수 합계", `${calc.fmtGongsu(totalGongsu)}공수`),
        infoRow("기본 인건비", calc.fmtWon(basicPay)),
        leaderDays > 0
          ? infoRow("반장 수당", calc.fmtWon(allowance), el("span", { class: "member-info__sub" }, `(${leaderDays}일)`))
          : null,
        infoRow("총 합산 금액", calc.fmtWon(totalPay), null, "member-info__row--total")
      ),
      siteInfo
        ? el(
            "section",
            { class: "member-info__section" },
            el("h3", { class: "member-info__title" }, `${siteInfo.name} 근무 내역`),
            infoRow("근무 일수", `${siteInfo.days}일`),
            infoRow("공수", `${calc.fmtGongsu(siteInfo.totalGongsu)}공수`),
            infoRow("이 현장 합산", calc.fmtWon(siteInfo.totalPay))
          )
        : null
    );

    ui.openModal({
      title: current.name,
      subtitle: role.sites.length ? `${role.label} · ${role.sites.join(", ")}` : role.label,
      body,
      actions: [
        { label: "닫기", kind: "ghost" },
        {
          label: "출퇴근 기록 보기",
          kind: "primary",
          onClick: (api) => {
            api.close();
            if (openSiteKey) {
              detailWrap.querySelector(".site-detail__records")?.scrollIntoView({ behavior: "smooth", block: "start" });
              return;
            }
            filterUid = current.uid;
            draw();
            recordCard.scrollIntoView({ behavior: "smooth", block: "start" });
          },
        },
      ],
    });
  }

  /** 정산 화면의 팀원 행 하나 (현장별 카드 · 팀원별 카드 · 현장 상세 팀원 요약에서 함께 사용)
   *  - onSelect 가 있으면 이름·공수·일수·합산 부분을 누르면 그 동작(기존: 그 사람 기록만 보기)을 그대로 합니다.
   *  - 관리자에게는 ‘일당 · 계좌번호 [복사] [ⓘ 정보]’ 줄을 덧붙입니다. 이름 클릭 동작은 바꾸지 않습니다. */
  function memberSettleRow(opts) {
    const {
      member,
      name,
      days,
      totalGongsu,
      wage,
      basicPay,
      leaderDays,
      allowance,
      totalPay,
      open,
      adminBadge = false,
      active = false,
      onSelect = null,
      selectTitle = "",
      siteInfo = null,
    } = opts;

    const mainInner = [
      el(
        "div",
        { class: "settle-row__name" },
        el("strong", {}, name),
        adminBadge ? el("span", { class: "pill pill--admin" }, "관리자") : null,
        seesWage() && leaderDays > 0 ? el("span", { class: "pill pill--leader" }, "반장") : null,
        open ? el("span", { class: "pill pill--soon" }, "근무중") : null
      ),
      el(
        "div",
        { class: "settle-row__figures" },
        el("span", { class: "settle-row__gongsu" }, `${calc.fmtGongsu(totalGongsu)}공수`),
        el("span", { class: "settle-row__days" }, `${days}일`),
        seesWage() ? el("strong", { class: "settle-row__pay" }, calc.fmtWon(totalPay)) : null
      ),
    ];
    const main = onSelect
      ? el(
          "button",
          { class: "settle-row__main", type: "button", title: selectTitle || undefined, onclick: onSelect },
          mainInner
        )
      : el("div", { class: "settle-row__main settle-row__main--static" }, mainInner);

    const calcLine =
      seesWage() && leaderDays > 0
        ? el(
            "span",
            { class: "settle-row__hint settle-row__calc" },
            `기본 급여 ${calc.fmtWon(basicPay)} + 반장 수당(${leaderDays}일) ${calc.fmtWon(allowance)} = 합산 ${calc.fmtWon(totalPay)}`
          )
        : null;

    let meta = null;
    if (seesWage()) {
      const acctText = accountTextOf(member);
      meta = el(
        "div",
        { class: "settle-row__meta" },
        el("span", { class: "settle-row__hint settle-row__wage" }, `일당 ${calc.fmtWon(wage)}`),
        el("span", { class: "settle-row__sep", "aria-hidden": "true" }, "·"),
        el(
          "span",
          { class: `settle-row__account ${acctText ? "" : "is-empty"}`.trim() },
          acctText || "계좌 미등록"
        ),
        el(
          "span",
          { class: "settle-row__actions" },
          acctText && member ? accountCopyButton(member) : null,
          memberInfoButton(member, { siteInfo })
        )
      );
    }

    return el(
      "div",
      { class: `settle-row ${active ? "is-active" : ""}`.trim() },
      main,
      calcLine,
      meta
    );
  }

  /* ---------------- 현장별 집계 ---------------- */

  function memberNameOf(record) {
    return ctx.members.find((m) => m.uid === record.uid)?.name || record.memberName || "(이름 없음)";
  }

  /** 이 달 기록을 현장별로 나누고, 현장 안에서 사람별 일수·공수를 모읍니다. */
  function siteGroups() {
    const groups = new Map();
    for (const record of records) {
      if (!record.checkIn) continue;
      const key = record.siteId || "_none";
      if (!groups.has(key)) {
        groups.set(key, { key, name: record.siteName || "현장 미지정", records: [] });
      }
      groups.get(key).records.push(record);
    }

    const result = [];
    for (const group of groups.values()) {
      const byWorker = new Map();
      for (const record of group.records) {
        const key = record.uid || record.memberName || "?";
        if (!byWorker.has(key)) byWorker.set(key, { uid: record.uid || "", name: memberNameOf(record), records: [] });
        byWorker.get(key).records.push(record);
      }
      const workers = [...byWorker.values()]
        .map((worker) => {
          const member = ctx.members.find((m) => m.uid === worker.uid) || null;
          const totalGongsu = worker.records.reduce((sum, r) => sum + (r.checkOut ? r.gongsu : 0), 0);
          const wage = member?.dailyWage || DEFAULT_WAGE;
          const basic = Math.round(totalGongsu * wage);
          return {
            uid: worker.uid,
            name: worker.name,
            member,
            days: worker.records.filter((r) => r.checkOut).length,
            totalGongsu,
            wage,
            ...calc.payWithAllowance(basic, leaderDaysOf(worker.records)),
            open: worker.records.some((r) => r.checkIn && !r.checkOut),
          };
        })
        .sort((a, b) => b.totalGongsu - a.totalGongsu || a.name.localeCompare(b.name, "ko"));
      const basicPay = workers.reduce((sum, w) => sum + w.basicPay, 0);
      const leaderDays = workers.reduce((sum, w) => sum + w.leaderDays, 0);
      const allowance = workers.reduce((sum, w) => sum + w.allowance, 0);
      const laborPay = basicPay + allowance;
      const exp = expenseTotals(expensesForSite(group.key));
      result.push({
        key: group.key,
        name: group.name,
        leaderName: leaderTextOf(group.key),
        workers,
        people: workers.length,
        days: workers.reduce((sum, w) => sum + w.days, 0),
        gongsu: workers.reduce((sum, w) => sum + w.totalGongsu, 0),
        basicPay,
        leaderDays,
        allowance,
        laborPay,
        expense: exp.total,
        expenseMeal: exp.meal,
        expenseMaterials: exp.materials,
        expenseApproved: exp.approvedCount,
        expensePending: exp.pendingCount,
        totalPay: laborPay + exp.total,
      });
    }
    return result.sort((a, b) => b.gongsu - a.gongsu || a.name.localeCompare(b.name, "ko"));
  }

  /** 현장 카드 하나 — 현장명·요약(인원·일수·공수·› 버튼)과 합산 내역(기본 인건비·반장 수당·현장 총 합산)만 보여 줍니다.
   *  사람별 세부내역(일당·계좌·복사·ⓘ 정보)은 카드(제목·› 버튼·합산 내역)를 눌러 들어간 현장 상세 페이지에 있습니다. */
  function siteCard(group) {
    const open = () => openSiteDetail(group.key);
    const payBlock = payBreakdownBlock({
      basicPay: group.basicPay,
      allowance: group.allowance,
      expense: expenseError ? null : group.expense,
      expenseSub: expenseSubText(group.expenseApproved, group.expensePending),
      totalPay: group.totalPay,
      leaderSub: leaderSubText(
        group.key,
        group.workers.map((worker) => ({ name: worker.name, days: worker.leaderDays })),
        group.leaderDays
      ),
      totalLabel: "현장 총 합산",
      extraClass: "settle-pay--site",
    });
    if (payBlock) {
      payBlock.classList.add("settle-pay--tap");
      payBlock.setAttribute("role", "button");
      payBlock.setAttribute("tabindex", "0");
      payBlock.setAttribute("aria-label", `${group.name} 상세 보기`);
      payBlock.addEventListener("click", open);
      payBlock.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          open();
        }
      });
    }
    return el(
      "section",
      { class: "card" },
      el(
        "button",
        {
          class: "site-open",
          type: "button",
          "aria-label": `${group.name} 상세 보기`,
          onclick: open,
        },
        el(
          "span",
          { class: "site-open__text" },
          el("strong", { class: "site-open__title" }, group.name),
          el(
            "span",
            { class: "site-open__meta" },
            `${group.people}명 · ${group.days}일 · ${calc.fmtGongsu(group.gongsu)}공수`
          )
        ),
        el("span", { class: "site-open__chev", "aria-hidden": "true", html: icons.chevronRight })
      ),
      payBlock,
      expenseError ? el("p", { class: "settle-pay__note" }, "지출 내역을 불러오지 못해 지출을 뺀 합산입니다.") : null
    );
  }

  /* ---------------- 현장 상세 페이지 (그 현장 1일~말일 기록 한 페이지) ---------------- */

  /** 그 현장의 이 달 기록 — 날짜 오름차순(1일 → 말일), 같은 날은 출근 시각 순 */
  function siteRecords(key) {
    return records
      .filter((record) => (record.siteId || "_none") === key)
      .sort((a, b) => {
        const byDate = String(a.date || "").localeCompare(String(b.date || ""));
        if (byDate) return byDate;
        return (a.checkIn ? a.checkIn.getTime() : 0) - (b.checkIn ? b.checkIn.getTime() : 0);
      });
  }

  function siteNameOf(key, list = []) {
    const site = ctx.sites.find((s) => s.id === key);
    if (site) return site.name;
    const named = list.find((record) => record.siteName);
    if (named) return named.siteName;
    return key === "_none" ? "현장 미지정" : "이름 없는 현장";
  }

  /** '2026년 12월 1일 ~ 12월 31일' */
  function monthSpanLabel(monthKey) {
    const [y, m] = monthKey.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${y}년 ${m}월 1일 ~ ${m}월 ${last}일`;
  }

  /** 상세 페이지 요약 — 현장별 카드와 같은 셈법(사람별 합계를 한 번만 반올림) */
  function siteSummary(list) {
    const withIn = list.filter((record) => record.checkIn);
    const people = new Set(withIn.map((record) => record.uid || record.memberName || "?")).size;
    const closed = withIn.filter((record) => record.checkOut);
    const gongsu = closed.reduce((sum, record) => sum + (record.gongsu || 0), 0);
    const byWorker = new Map();
    for (const record of closed) {
      const key = record.uid || record.memberName || "?";
      if (!byWorker.has(key)) byWorker.set(key, { uid: record.uid || "", gongsu: 0 });
      byWorker.get(key).gongsu += record.gongsu || 0;
    }
    let basicPay = 0;
    for (const worker of byWorker.values()) {
      const member = ctx.members.find((m) => m.uid === worker.uid) || null;
      basicPay += Math.round(worker.gongsu * (member?.dailyWage || DEFAULT_WAGE));
    }
    const leaderByWorker = new Map();
    for (const record of closed) {
      if (!record.leaderWork) continue;
      const key = record.uid || record.memberName || "?";
      if (!leaderByWorker.has(key)) leaderByWorker.set(key, { name: memberNameOf(record), days: 0 });
      leaderByWorker.get(key).days += 1;
    }
    const leaderEntries = [...leaderByWorker.values()].sort(
      (a, b) => b.days - a.days || a.name.localeCompare(b.name, "ko")
    );
    const leaderDays = leaderEntries.reduce((sum, entry) => sum + entry.days, 0);
    const pay = calc.payWithAllowance(basicPay, leaderDays);
    const exp = expenseTotals(expensesForSite(openSiteKey));
    return {
      people,
      days: closed.length,
      gongsu,
      leaderName: leaderTextOf(openSiteKey),
      leaderEntries,
      ...pay,
      /* 지출 내역을 더한 현장 총 합산이 totalPay 입니다(인건비 합계는 laborPay). */
      laborPay: pay.totalPay,
      expense: exp.total,
      expenseMeal: exp.meal,
      expenseMaterials: exp.materials,
      expenseApproved: exp.approvedCount,
      expensePending: exp.pendingCount,
      totalPay: pay.totalPay + exp.total,
    };
  }

  /** 날짜별 묶음 (기록이 없는 날은 빈 행을 만들지 않습니다) */
  function byDateGroups(list) {
    const groups = [];
    let current = null;
    for (const record of list) {
      const key = record.date || calc.dayKey(record.checkIn) || "";
      if (!current || current.key !== key) {
        current = { key, records: [] };
        groups.push(current);
      }
      current.records.push(record);
    }
    return groups;
  }

  function dayLabel(dateKey) {
    if (!dateKey) return "날짜 없음";
    const label = calc.koDate(`${dateKey}T00:00:00+09:00`);
    return label === "-" ? dateKey : label;
  }

  /** 기록 목록에는 그날 들어간 사람 이름만 보여 줍니다(시각·공수·메모는 이 목록에서 뺐습니다). */
  function dayName(record) {
    const name = memberNameOf(record);
    const offSite = record.offSite && record.checkOut ? offSiteTag(record) : null;
    if (!canEdit(record)) {
      return el("span", { class: "dayname dayname--static", title: "이 현장의 팀장만 기록을 수정할 수 있습니다." }, name, offSite);
    }
    return el(
      "button",
      {
        class: "dayname",
        type: "button",
        "aria-label": `${name} ${dayLabel(record.date)} 기록 수정`,
        onclick: () => openEditRecord(record),
      },
      name,
      offSite
    );
  }

  /** 현장 상세 달력 — 기록이 있는 날은 그날 인원수를 함께 보여 줍니다. 날짜를 누르면 그날로 이동합니다. */
  function siteCalendar(list) {
    const byDate = new Map();
    for (const record of list) {
      if (!record.date) continue;
      if (!byDate.has(record.date)) byDate.set(record.date, new Set());
      byDate.get(record.date).add(record.uid || record.memberName || "?");
    }

    const grid = el("div", {
      class: "site-cal",
      role: "group",
      "aria-label": `${calc.monthLabel(month)} 현장 출근 달력`,
    });
    grid.append(
      ...DOW_LABEL.map((dow, index) =>
        el("div", { class: `site-cal__dow ${index === 0 ? "is-sun" : index === 6 ? "is-sat" : ""}` }, dow)
      )
    );
    for (const cell of calc.calendarCells(month)) {
      if (!cell) {
        grid.append(el("div", { class: "site-cal__cell is-empty", "aria-hidden": "true" }));
        continue;
      }
      const people = byDate.get(cell.key)?.size || 0;
      const classes = ["site-cal__cell"];
      if (cell.dow === 0) classes.push("is-sun");
      if (cell.dow === 6) classes.push("is-sat");
      if (cell.isToday) classes.push("is-today");
      if (people) classes.push("has-record");
      if (cell.key === pickedDay) classes.push("is-selected");
      if (rangeStart && rangeEnd && cell.key >= rangeStart && cell.key <= rangeEnd) classes.push("is-in-range");
      grid.append(
        el(
          "button",
          {
            class: classes.join(" "),
            type: "button",
            dataset: { day: cell.key },
            "aria-pressed": cell.key === pickedDay ? "true" : "false",
            "aria-label": `${cell.day}일 ${DOW_LABEL[cell.dow]}요일${people ? `, ${people}명` : ", 기록 없음"}`,
            onclick: () => selectDay(cell.key),
          },
          el("span", { class: "site-cal__day" }, String(cell.day)),
          people ? el("span", { class: "site-cal__count" }, String(people)) : null
        )
      );
    }
    calGrid = grid;
    return grid;
  }

  /** 달력에서 날짜를 누르면 그날 하루만 기간으로 잡아 아래 목록에 그날 사람만 보여 줍니다. */
  function selectDay(dateKey) {
    const has = siteRecords(openSiteKey).some(
      (record) => (record.date || calc.dayKey(record.checkIn)) === dateKey
    );
    if (!has) {
      toast(`${dayLabel(dateKey)}에는 기록이 없습니다.`);
      return;
    }
    pickedDay = dateKey;
    rangeStart = dateKey;
    rangeEnd = dateKey;
    syncSiteDetail();
  }

  /* ---------------- 기간 선택 도우미 ---------------- */

  /** 이 달의 첫날·말일 */
  function monthBounds(monthKey) {
    const [y, m] = monthKey.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return {
      first: `${monthKey}-01`,
      last: `${monthKey}-${String(last).padStart(2, "0")}`,
      days: last,
    };
  }

  /** dateKey에 일수를 더한 날짜 키 */
  function addDays(dateKey, delta) {
    const [y, m, d] = dateKey.split("-").map(Number);
    const date = new Date(Date.UTC(y, m - 1, d + delta));
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
  }

  /** 기간 기본값 — 이번 달이면 1일~오늘, 아니면 1일~말일 */
  function defaultRange(monthKey) {
    const bounds = monthBounds(monthKey);
    const today = calc.dayKey(new Date());
    if (today >= bounds.first && today <= bounds.last) return { start: bounds.first, end: today };
    return { start: bounds.first, end: bounds.last };
  }

  /** 최근 N일 (그 달 안에서) */
  function lastDaysRange(monthKey, days) {
    const bounds = monthBounds(monthKey);
    const today = calc.dayKey(new Date());
    const end = today >= bounds.first && today <= bounds.last ? today : bounds.last;
    const start = addDays(end, -(days - 1));
    return { start: start < bounds.first ? bounds.first : start, end };
  }

  /** '12월 1일 ~ 17일' */
  function rangeLabel(start, end) {
    const dayOf = (key) => Number(key.slice(8, 10));
    if (start === end) return `${Number(start.slice(5, 7))}월 ${dayOf(start)}일`;
    const sameMonth = start.slice(0, 7) === end.slice(0, 7);
    return `${Number(start.slice(5, 7))}월 ${dayOf(start)}일 ~ ${sameMonth ? `${dayOf(end)}일` : rangeLabel(end, end)}`;
  }

  /** 선택 기간 안의 기록만 (이 달 기록에서 걸러 냅니다) */
  function rangeRecords() {
    return siteRecords(openSiteKey).filter((record) => {
      const key = record.date || calc.dayKey(record.checkIn);
      return key && key >= rangeStart && key <= rangeEnd;
    });
  }

  /** 기간 목록 요약 — 기록이 있는 날 수와 사람 수 */
  function rangeSummaryOf(list) {
    const days = new Set();
    const people = new Set();
    for (const record of list) {
      const key = record.date || calc.dayKey(record.checkIn);
      if (key) days.add(key);
      if (record.checkIn) people.add(record.uid || record.memberName || "?");
    }
    return { days: days.size, people: people.size };
  }

  /** 날짜 머리글 `12월 16일 (수) · 3명` + 이름 알약만 (시각·공수·메모는 수정 시트에서) */
  function dayGroupCard(group) {
    return el(
      "div",
      { class: "daygroup", dataset: { day: group.key } },
      el(
        "div",
        { class: "daygroup__head" },
        el("strong", { class: "daygroup__date" }, `${dayLabel(group.key)} · ${group.records.length}명`)
      ),
      el(
        "div",
        { class: "daynames" },
        group.records.map((record) => dayName(record))
      )
    );
  }

  function drawSiteDetail() {
    /* 목록 쪽 요소를 잠시 감추고 상세 페이지만 보여 줍니다. */
    header.style.display = "none";
    modeBar.style.display = "none";
    totalsCard.style.display = "none";
    memberCard.style.display = "none";
    siteWrap.style.display = "none";
    recordCard.style.display = "none";
    detailWrap.style.display = "";
    monthBar.children[1].textContent = calc.monthLabel(month);

    const list = siteRecords(openSiteKey);
    const name = siteNameOf(openSiteKey, list);
    const summary = siteSummary(list);

    /* 기간이 없으면 그 달 기본값(1일~오늘)으로 잡습니다. */
    if (!rangeStart || !rangeEnd) {
      const base = defaultRange(month);
      rangeStart = base.start;
      rangeEnd = base.end;
    }

    const csvButton = el(
      "button",
      { class: "text-btn", type: "button", onclick: () => exportSiteSettlement(openSiteKey, name) },
      "CSV"
    );

    /* 업체·소비자 전달용 정산서 양식 — 관리자만(정산 화면은 관리자 전용) 보입니다.
       지금 고른 기간(rangeStart~rangeEnd)의 이 현장 기록·지출로 정산서를 만듭니다. */
    const statementBlock = seesWage()
      ? el(
          "div",
          { class: "site-statement" },
          el(
            "button",
            {
              class: "btn btn--primary site-statement__btn",
              type: "button",
              onclick: () => openStatementForSite(openSiteKey, name),
            },
            el("span", { class: "btn__icon", "aria-hidden": "true", html: icons.doc }),
            "정산서 양식"
          ),
          el("p", { class: "site-statement__hint" }, "업체·소비자에게 전달할 정산서 · 입금 계좌 외 계좌번호·개인 일당은 빠집니다")
        )
      : null;

    const head = el(
      "section",
      { class: "card site-detail__head" },
      el(
        "div",
        { class: "site-detail__id" },
        el("h2", { class: "site-detail__title" }, name),
        el(
          "div",
          { class: "site-detail__chips" },
          el("span", { class: "site-detail__chips-label" }, "이 달 전체"),
          el("span", { class: "site-detail__chip" }, `${summary.people}명`),
          el("span", { class: "site-detail__chip" }, `${summary.days}일`),
          el("span", { class: "site-detail__chip site-detail__chip--main" }, `${calc.fmtGongsu(summary.gongsu)}공수`),
          seesWage()
            ? el("span", { class: "site-detail__chip site-detail__chip--pay" }, `총 합산 ${calc.fmtWon(summary.totalPay)}`)
            : null
        ),
        el(
          "p",
          { class: "muted small site-detail__leader" },
          `팀장 ${leaderTextOf(openSiteKey)} · 기록 수정은 이 현장의 팀장만 할 수 있습니다.`
        ),
        payBreakdownBlock({
          basicPay: summary.basicPay,
          allowance: summary.allowance,
          expense: expenseError ? null : summary.expense,
          expenseSub: expenseSubText(summary.expenseApproved, summary.expensePending),
          totalPay: summary.totalPay,
          leaderSub: leaderSubText(openSiteKey, summary.leaderEntries, summary.leaderDays),
          totalLabel: "현장 총 합산",
          extraClass: "settle-pay--detail",
        }),
        expenseError ? el("p", { class: "settle-pay__note" }, "지출 내역을 불러오지 못해 지출을 뺀 합산입니다.") : null
      ),
      statementBlock,
      el(
        "div",
        { class: "site-cal-block" },
        siteCalendar(list)
      )
    );

    /* ---- 기간별 기록 카드: 기간을 직접 정하고 그 안의 이름만 봅니다 ---- */
    const bounds = monthBounds(month);
    const presets = el("div", { class: "range-presets", role: "group", "aria-label": "기간 빠른 선택" });

    const startInput = el("input", {
      class: "range-date__input",
      type: "date",
      name: "rangeStart",
      value: rangeStart,
      min: bounds.first,
      max: bounds.last,
      "aria-label": "기간 시작일",
    });
    const endInput = el("input", {
      class: "range-date__input",
      type: "date",
      name: "rangeEnd",
      value: rangeEnd,
      min: bounds.first,
      max: bounds.last,
      "aria-label": "기간 종료일",
    });
    startInput.addEventListener("change", () => applyRange(startInput.value, endInput.value));
    endInput.addEventListener("change", () => applyRange(startInput.value, endInput.value));

    const countEl = el("span", { class: "range-head-sum" }, "");
    const listHost = el("div", { class: "daygroups" });

    /* 다시 그릴 때 쓰는 참조들 */
    rangeRefs = { presets, startInput, endInput, countEl, listHost };

    for (const preset of [
      { label: "이번 달", range: defaultRange(month) },
      { label: "최근 7일", range: lastDaysRange(month, 7) },
      { label: "월 전체", range: { start: bounds.first, end: bounds.last } },
    ]) {
      presets.append(
        el(
          "button",
          {
            class: "range-preset",
            type: "button",
            dataset: { start: preset.range.start, end: preset.range.end },
            onclick: () => applyRange(preset.range.start, preset.range.end),
          },
          preset.label
        )
      );
    }

    const recordsCard = el(
      "section",
      { class: "card site-detail__records" },
      el(
        "div",
        { class: "card__head site-detail__range-head" },
        el("h3", { class: "card__title" }, "선택 기간 기록"),
        countEl
      ),
      el(
        "div",
        { class: "range-dates" },
        el(
          "label",
          { class: "range-date" },
          el("span", { class: "range-date__label" }, "시작"),
          startInput
        ),
        el("span", { class: "range-tilde", "aria-hidden": "true" }, "~"),
        el(
          "label",
          { class: "range-date" },
          el("span", { class: "range-date__label" }, "종료"),
          endInput
        )
      ),
      presets,
      listHost,
      list.length
        ? el(
            "p",
            { class: "muted small range-edit-hint" },
            canEdit(list[0])
              ? "달력 날짜를 누르면 그날만, 이름을 누르면 그 기록을 고칠 수 있습니다. (기록 수정은 이 현장 팀장만)"
              : `달력 날짜를 누르면 그날 기록만 보입니다. 기록 수정은 이 현장의 팀장만 할 수 있습니다. (현재 팀장: ${leaderTextOf(openSiteKey)})`
          )
        : null
    );

    /* ---- 이 현장 팀원별: 이 달 그 현장에서 일한 사람의 일수·공수·합산 + 일당·계좌·정보(ⓘ) ---- */
    const detailGroup = siteGroups().find((group) => group.key === openSiteKey) || null;
    const membersCard =
      detailGroup && detailGroup.workers.length
        ? el(
            "section",
            { class: "card site-detail__members" },
            el(
              "div",
              { class: "card__head" },
              el("h3", { class: "card__title" }, "이 현장 팀원별"),
              el("span", { class: "muted small" }, `${detailGroup.workers.length}명 · 이 달 전체`)
            ),
            el(
              "div",
              { class: "stack stack--tight" },
              detailGroup.workers.map((worker) =>
                memberSettleRow({
                  member: worker.member,
                  name: worker.name,
                  days: worker.days,
                  totalGongsu: worker.totalGongsu,
                  wage: worker.wage,
                  basicPay: worker.basicPay,
                  leaderDays: worker.leaderDays,
                  allowance: worker.allowance,
                  totalPay: worker.totalPay,
                  open: worker.open,
                  siteInfo: { name, days: worker.days, totalGongsu: worker.totalGongsu, totalPay: worker.totalPay },
                })
              ),
              seesWage()
                ? el("p", { class: "muted small" }, "일당 옆 ‘정보’를 누르면 팀원 정보가 열리고, ‘복사’를 누르면 계좌번호를 복사합니다.")
                : null
            )
          )
        : null;

    detailWrap.replaceChildren(
      el(
        "div",
        { class: "site-detail__top" },
        el(
          "button",
          { class: "btn btn--soft btn--sm btn--inline", type: "button", onclick: () => closeSiteDetail() },
          el("span", {
            class: "back-chev",
            "aria-hidden": "true",
            html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 5.5 8 12l6.5 6.5"/></svg>',
          }),
          "정산 목록"
        ),
        csvButton
      ),
      head,
      membersCard,
      /* ‘지출 내역’ 카드는 ‘이 현장 팀원별’ 바로 아래, ‘선택 기간 기록’ 바로 위에 놓입니다. */
      expenseCardOfSite(openSiteKey, name),
      recordsCard
    );

    syncSiteDetail();
  }

  /** 업체·소비자 전달용 정산서 모달 — 지금 고른 기간과 이 현장의 기록·지출을 넘깁니다. */
  function openStatementForSite(siteKey, siteName) {
    /* 지출 내역을 불러오지 못한 상태라면 금액이 틀어질 수 있어 정산서를 만들지 않습니다. */
    if (expenseError) {
      toast("지출 내역을 불러오지 못해 정산서를 만들 수 없습니다. 지출 내역 카드에서 ‘다시 시도’를 눌러 주세요.", "error");
      return;
    }
    const site = findSite(ctx.sites, siteKey) || null;
    const bounds = monthBounds(month);
    const start = rangeStart || bounds.first;
    const end = rangeEnd || bounds.last;
    openStatementModal({
      ctx,
      site,
      siteName,
      month,
      start,
      end,
      records: siteRecords(siteKey),
      expenses: expensesForSite(siteKey),
    });
  }

  /* ---------------- 지출 내역 카드 (현장 상세, 관리자 화면) ----------------
     · 승인된 지출만 합계에 넣고, 승인 대기·거절됨 건은 상태 배지로 구분해 보여 줍니다.
     · 권한 (2026-12-19 — “그 현장의 팀장과 근무자에게만 일부 권한”):
         - 그 현장의 팀장: ‘+ 지출 추가’(바로 승인), 승인·거절, 수정·삭제 모두.
         - 그 현장의 근무자(팀장 아님): ‘+ 지출 추가’(승인 대기로 등록)와 본인 승인 대기 건 수정·삭제만.
         - 그 현장의 팀장도 근무자도 아니면(관리자 포함): 조회만 — ‘+ 지출 추가’ 버튼 없음, 승인·수정·삭제 버튼 없음.
     · 불러오기 실패(보안 규칙 미게시 등)에는 안내와 ‘다시 시도’ 버튼을 보여 줍니다. */

  function expenseCardOfSite(siteKey, siteName) {
    const site = findSite(ctx.sites, siteKey) || null;
    const isRealSite = Boolean(site) && siteKey !== "_none";
    const isLeader = isRealSite && canManageSiteExpenses(ctx, site);
    const isWorker = isRealSite && isSiteWorker(ctx, site);
    const canAdd = isRealSite && canAddSiteExpense(ctx, site);
    const list = expensesForSite(siteKey);

    const head = el(
      "div",
      { class: "card__head site-expenses__head" },
      el("h3", { class: "card__title" }, "지출 내역"),
      canAdd
        ? el(
            "button",
            { class: "btn btn--soft btn--sm btn--inline site-expenses__add", type: "button", onclick: () => openSiteExpenseEditor(null) },
            el("span", { class: "btn__icon", html: icons.plus }),
            "지출 추가"
          )
        : null
    );

    const children = [head];
    if (!isRealSite) {
      children.push(el("p", { class: "muted small site-expenses__guide" }, "현장이 지정되지 않은 기록에는 지출 내역을 추가할 수 없습니다."));
    } else {
      children.push(
        el(
          "p",
          { class: "muted small site-expenses__guide" },
          isLeader
            ? `현재 팀장: ${leaderTextOf(siteKey)} · 여기서 추가한 지출은 바로 승인됩니다.`
            : isWorker
              ? `현재 팀장: ${leaderTextOf(siteKey)} · 지출 추가는 가능하지만 승인·수정은 현장 팀장만 할 수 있습니다.`
              : `현재 팀장: ${leaderTextOf(siteKey)} · 지출 추가는 현장 근무자, 승인·수정은 현장 팀장만 할 수 있습니다.`
        )
      );
    }

    if (expenseError) {
      children.push(expenseErrorBlock(expenseError, () => retryExpenses()));
    } else {
      children.push(expenseSummaryBlock(list));
      children.push(
        list.length
          ? el(
              "div",
              { class: "expense-list" },
              list.map((item) =>
                expenseItemRow(item, {
                  ...expenseRowActions(ctx, site, item),
                  onApprove: (expense) =>
                    reviewExpenseWithConfirm({ ctx, site, expense, action: "approve", onDone: () => refreshExpenses() }),
                  onReject: (expense) =>
                    reviewExpenseWithConfirm({ ctx, site, expense, action: "reject", onDone: () => refreshExpenses() }),
                  onEdit: (expense) => openSiteExpenseEditor(expense),
                  onDelete: (expense) =>
                    deleteExpenseWithConfirm({
                      ctx,
                      site,
                      expense,
                      onDeleted: () => refreshExpenses(),
                    }),
                })
              )
            )
          : el("p", { class: "expense-empty" }, "이 달에 기록된 지출이 없습니다.")
      );
    }

    return el("section", { class: "card site-detail__expenses site-expenses" }, ...children);
  }

  function openSiteExpenseEditor(expense) {
    const site = findSite(ctx.sites, openSiteKey) || null;
    if (!site) {
      toast("현장 정보를 찾지 못했습니다.", "error");
      return;
    }
    openExpenseEditor({
      ctx,
      site,
      month,
      expense: expense || null,
      onSaved: () => refreshExpenses(),
    });
  }

  /** 지출 내역 다시 불러오기 → 화면을 다시 그립니다. */
  async function refreshExpenses() {
    await loadExpenses();
    if (!alive()) return;
    draw();
  }

  /** ‘다시 시도’ — 실패 안내를 유지한 채 다시 불러옵니다. */
  async function retryExpenses() {
    await refreshExpenses();
    if (!expenseError) toast("지출 내역을 불러왔습니다.");
  }

  /** 기간 적용 — 이 달 밖으로 나가면 그 달 안으로 맞추고, 시작>종료는 서로 바꿉니다. */
  function applyRange(start, end) {
    const bounds = monthBounds(month);
    let s = start && start >= bounds.first && start <= bounds.last ? start : bounds.first;
    let e = end && end >= bounds.first && end <= bounds.last ? end : bounds.last;
    if (s > e) {
      const swap = s;
      s = e;
      e = swap;
    }
    rangeStart = s;
    rangeEnd = e;
    pickedDay = s === e ? s : "";
    syncSiteDetail();
  }

  /** 기간 목록·요약·달력 표시를 지금 기간에 맞춥니다. */
  function syncSiteDetail() {
    if (!rangeRefs) return;
    const { presets, startInput, endInput, countEl, listHost } = rangeRefs;

    if (startInput.value !== rangeStart) startInput.value = rangeStart;
    if (endInput.value !== rangeEnd) endInput.value = rangeEnd;
    let presetMarked = false;
    for (const btn of presets.querySelectorAll("button")) {
      const hit = !presetMarked && btn.dataset.start === rangeStart && btn.dataset.end === rangeEnd;
      btn.classList.toggle("is-active", hit);
      if (hit) presetMarked = true;
    }

    const list = rangeRecords();
    const groups = byDateGroups(list);
    const rangeSum = rangeSummaryOf(list);
    const monthListCount = siteRecords(openSiteKey).length;

    countEl.textContent = `${rangeLabel(rangeStart, rangeEnd)} · 기록 ${rangeSum.days}일 · ${rangeSum.people}명`;

    listHost.replaceChildren(
      ...(groups.length
        ? groups.map((group) => dayGroupCard(group))
        : [
            monthListCount
              ? ui.emptyBlock(icons.calendar, "이 기간에는 기록이 없습니다", "기간을 넓히거나 다른 날짜를 눌러 보세요.")
              : ui.emptyBlock(icons.calendar, "이 달 현장 기록이 없습니다", "월을 바꾸거나 다른 현장을 확인해 보세요."),
          ])
    );

    /* 달력 표시 — 선택한 날은 진하게, 기간이 달 전체가 아닐 때만 기간 안 날짜를 옅게 */
    if (calGrid) {
      const bounds = monthBounds(month);
      const whole = rangeStart === bounds.first && rangeEnd === bounds.last;
      for (const cell of calGrid.querySelectorAll(".site-cal__cell")) {
        const day = cell.dataset.day;
        if (!day) continue;
        cell.classList.toggle("is-in-range", !whole && day >= rangeStart && day <= rangeEnd);
        const on = day === pickedDay;
        cell.classList.toggle("is-selected", on);
        cell.setAttribute("aria-pressed", on ? "true" : "false");
      }
    }
  }

  function openSiteDetail(key) {
    if (!key) return;
    openSiteKey = key;
    pickedDay = "";
    rangeStart = "";
    rangeEnd = "";
    rangeRefs = null;
    /* 휴대폰 뒤로가기(제스처)로도 목록으로 돌아올 수 있게 한 칸 쌓아 둡니다. */
    try {
      history.pushState({ ...(history.state || {}), settleSite: key }, "");
    } catch (error) {
      /* pushState를 막는 환경이면 화면 안의 버튼만 씁니다. */
    }
    draw();
    window.scrollTo({ top: 0 });
  }

  function closeSiteDetail() {
    if (!openSiteKey) return;
    openSiteKey = null;
    pickedDay = "";
    rangeStart = "";
    rangeEnd = "";
    rangeRefs = null;
    draw();
    if (history.state?.settleSite) {
      history.back();
      return;
    }
  }

  /** 현장 하나의 이 달 기록을 CSV로 (일당·기본 인건비·반장 수당·지출 내역·합산은 관리자만) */
  function exportSiteSettlement(key, name) {
    const list = siteRecords(key);
    const summary = siteSummary(list);
    const siteExpenseList = expensesForSite(key);
    const exp = expenseTotals(siteExpenseList);
    const wageColumns = seesWage();
    const rows = [
      ["현장", name],
      ["기간", monthSpanLabel(month)],
      ["인원", `${summary.people}명`],
      ["일수", `${summary.days}일`],
      ["총공수", calc.fmtGongsu(summary.gongsu)],
    ];
    if (wageColumns) {
      rows.push(["기본 인건비", summary.basicPay]);
      rows.push([`반장 수당 (${leaderSubText(key, summary.leaderEntries, summary.leaderDays)})`, summary.allowance]);
      rows.push(["지출 내역 (승인)", exp.total]);
      rows.push(["  식비 및 이동경비", exp.meal]);
      rows.push(["  부자재 및 기타잡비", exp.materials]);
      rows.push(["현장 총 합산", summary.totalPay]);
    }
    rows.push(
      [],
      ["상세 기록"],
      wageColumns
        ? ["날짜", "이름", "출근", "퇴근", "공수", "반장 수당", "메모"]
        : ["날짜", "이름", "출근", "퇴근", "공수", "메모"]
    );
    for (const record of list) {
      const line = [
        record.date || calc.dayKey(record.checkIn),
        memberNameOf(record),
        record.checkIn ? calc.timeHM(record.checkIn) : "",
        record.checkOut ? calc.timeHM(record.checkOut) : "",
        calc.fmtGongsu(record.gongsu),
      ];
      if (wageColumns) line.push(record.leaderWork ? calc.LEADER_ALLOWANCE : 0);
      line.push(record.memo || "");
      rows.push(line);
    }
    rows.push([], ["지출 내역 상세"], ["날짜", "종류", "내용", "지출한 팀원", "상태", "금액"]);
    if (siteExpenseList.length) {
      for (const item of siteExpenseList) {
        rows.push([
          item.date,
          data.expenseCategoryLabel(item.category),
          item.memo,
          item.userName || "",
          expenseStatusLabel(item.status),
          item.amount,
        ]);
      }
    }
    rows.push(["승인 지출 합계", "", "", "", "", exp.total]);
    const safeName = String(name).replace(/[\\/:*?"<>|]/g, "_").trim() || "현장";
    ui.downloadText(`정산_현장_${safeName}_${month}.csv`, ui.toCsv(rows));
    toast("현장 기록 CSV를 내려받았습니다.");
  }

  function draw() {
    monthBar.children[1].textContent = calc.monthLabel(month);
    if (openSiteKey) {
      drawSiteDetail();
      return;
    }
    /* 목록으로 돌아올 때 상세 페이지가 남지 않게 정리합니다. */
    detailWrap.style.display = "none";
    detailWrap.replaceChildren();
    rangeRefs = null;
    header.style.display = "";
    modeBar.style.display = "";
    totalsCard.style.display = "";
    recordCard.style.display = "";
    const rows = memberRows();
    const totalGongsu = rows.reduce((sum, r) => sum + r.totalGongsu, 0);
    const totalDays = rows.reduce((sum, r) => sum + r.days, 0);
    const totalBasic = rows.reduce((sum, r) => sum + r.basicPay, 0);
    const totalLeaderDays = rows.reduce((sum, r) => sum + r.leaderDays, 0);
    const totalAllowance = rows.reduce((sum, r) => sum + r.allowance, 0);
    const totalLabor = totalBasic + totalAllowance;
    /* 승인된 지출만 합산합니다 — 승인 대기·거절됨 건은 건수만 따로 보여 줍니다. */
    const monthExpenseTotals = expenseTotals(expenses);
    const totalExpense = monthExpenseTotals.total;
    const totalPay = totalLabor + (expenseError ? 0 : totalExpense);

    const totalsChildren = [
      el(
        "div",
        { class: "summary-grid" },
        el(
          "div",
          { class: "summary-grid__item summary-grid__item--main" },
          el("span", { class: "summary-grid__label" }, "전체 공수"),
          el("div", { class: "summary-grid__value" }, el("strong", {}, calc.fmtGongsu(totalGongsu)), el("span", { class: "unit" }, "공수"))
        ),
        el(
          "div",
          { class: "summary-grid__item" },
          el("span", { class: "summary-grid__label" }, "연인원"),
          el("div", { class: "summary-grid__value" }, el("strong", {}, String(totalDays)), el("span", { class: "unit" }, "일"))
        )
      ),
      /* 상단 전체 합산 내역 — 기본 인건비 + 반장 수당 + 지출 내역(승인분) = 전체 총 합산 (관리자만) */
      payBreakdownBlock({
        basicPay: totalBasic,
        allowance: totalAllowance,
        expense: expenseError ? null : totalExpense,
        expenseSub: expenseSubText(monthExpenseTotals.approvedCount, monthExpenseTotals.pendingCount),
        totalPay,
        leaderLabel: `반장 수당 (총 ${totalLeaderDays}건)`,
        leaderSub: `12만 원 × ${totalLeaderDays}일`,
        totalLabel: "전체 총 합산",
        extraClass: "settle-pay--total",
      }),
    ];
    if (expenseError) {
      totalsChildren.push(
        el("p", { class: "settle-pay__note" }, "지출 내역을 불러오지 못해 지출을 뺀 합산입니다. 현장 상세의 ‘지출 내역’ 카드에서 다시 시도할 수 있습니다.")
      );
    }
    totalsCard.replaceChildren(...totalsChildren.filter(Boolean));

    /* 팀원별 */
    const visibleRows = showEmptyMembers ? rows : rows.filter((row) => row.records.length);
    const emptyCount = rows.filter((row) => !row.records.length).length;

    if (groupBy === "site") {
      /* 현장별: 현장마다 누가 몇 일·몇 공수 들어갔는지 */
      const groups = siteGroups();
      memberCard.style.display = "none";
      siteWrap.style.display = "";
      memberCard.replaceChildren();
      siteWrap.replaceChildren(
        el(
          "section",
          { class: "card" },
          el(
            "div",
            { class: "card__head" },
            el("h3", { class: "card__title" }, `현장별 정산 · ${groups.length}곳`),
            seesWage() ? el("button", { class: "text-btn", type: "button", onclick: exportSettlement }, "CSV") : null
          ),
          groups.length
            ? el(
                "p",
                { class: "muted small settle-guide" },
                seesWage()
                  ? "현장을 누르면 달력·기간별 출석부와 팀원별 세부내역(일당·계좌·정보)이 열립니다."
                  : "현장을 누르면 달력·기간별 출석부와 팀원별 세부내역이 열립니다."
              )
            : null
        ),
        ...(groups.length
          ? groups.map((group) => siteCard(group))
          : [ui.emptyBlock(icons.calendar, "이 달 현장 기록이 없습니다", "출퇴근 기록에 현장이 지정되면 현장별로 나뉘어 보입니다.")])
      );
    } else {
      memberCard.style.display = "";
      siteWrap.style.display = "none";
      siteWrap.replaceChildren();
      memberCard.replaceChildren(
      el(
        "div",
        { class: "card__head" },
        el("h3", { class: "card__title" }, "팀원별 정산"),
        seesWage() ? el("button", { class: "text-btn", type: "button", onclick: exportSettlement }, "CSV") : null
      ),
      rows.length
        ? el(
            "div",
            { class: "stack stack--tight" },
            visibleRows.map((row) =>
              memberSettleRow({
                member: row.orphan ? null : row.member,
                name: row.member.name,
                days: row.days,
                totalGongsu: row.totalGongsu,
                wage: row.member.dailyWage || DEFAULT_WAGE,
                basicPay: row.basicPay,
                leaderDays: row.leaderDays,
                allowance: row.allowance,
                totalPay: row.totalPay,
                open: row.open,
                adminBadge: row.member.role === "admin",
                active: filterUid === row.member.uid,
                selectTitle: `${row.member.name} 기록만 보기`,
                onSelect: () => {
                  filterUid = filterUid === row.member.uid ? "all" : row.member.uid;
                  draw();
                },
              })
            ),
            el("p", { class: "muted small" }, "팀원을 누르면 아래 기록 목록이 그 팀원만 표시됩니다."),
            hiddenCountNote(emptyCount)
          )
        : ui.emptyBlock(icons.users, "팀원이 없습니다", "‘팀원’ 탭에서 먼저 명단을 등록하세요.")
      );
    }

    /* 기록 목록 — 기본은 접힌 한 줄 요약, 펼치면 기간별로 조회 */
    drawRecordCard();
  }

  /** 정산 목록의 ‘전체 기록’ 카드 — 기본은 접힘(전체 기록 · N건 [펼치기 ▾]).
   *  펼치면 기간 선택(시작일·종료일·이번 달/최근 7일/월 전체)과 기간 안의 기록만 보여 줍니다. */
  function drawRecordCard() {
    const bounds = monthBounds(month);
    if (!listRangeStart || listRangeStart < bounds.first || listRangeStart > bounds.last) listRangeStart = bounds.first;
    if (!listRangeEnd || listRangeEnd < bounds.first || listRangeEnd > bounds.last) listRangeEnd = bounds.last;
    if (listRangeStart > listRangeEnd) {
      const swap = listRangeStart;
      listRangeStart = listRangeEnd;
      listRangeEnd = swap;
    }

    const memberName = (record) =>
      ctx.members.find((m) => m.uid === record.uid)?.name || record.memberName || "(이름 없음)";
    const baseList = filterUid === "all" ? records : records.filter((r) => r.uid === filterUid);
    const filtered = baseList.filter((record) => {
      const key = record.date || calc.dayKey(record.checkIn) || "";
      return key && key >= listRangeStart && key <= listRangeEnd;
    });
    const title = filterUid === "all" ? "전체 기록" : `${memberName({ uid: filterUid })} 기록`;

    const toggle = el(
      "button",
      {
        class: "record-toggle",
        type: "button",
        "aria-expanded": recordsOpen ? "true" : "false",
        "aria-controls": "record-list-body",
        onclick: () => {
          recordsOpen = !recordsOpen;
          drawRecordCard();
        },
      },
      el(
        "span",
        { class: "record-toggle__text" },
        el("span", { class: "card__title" }, title),
        el("span", { class: "record-toggle__count" }, `· ${filtered.length}건`)
      ),
      el(
        "span",
        { class: "record-toggle__action" },
        recordsOpen ? "접기" : "펼치기",
        el("span", { class: "record-toggle__chev", "aria-hidden": "true", html: recordsOpen ? "▴" : "▾" })
      )
    );

    const head = el("div", { class: "card__head record-card__head" }, toggle);
    if (!recordsOpen) {
      recordCard.replaceChildren(head);
      return;
    }

    const startInput = el("input", {
      class: "range-date__input",
      type: "date",
      name: "recordRangeStart",
      value: listRangeStart,
      min: bounds.first,
      max: bounds.last,
      "aria-label": "기록 조회 시작일",
    });
    const endInput = el("input", {
      class: "range-date__input",
      type: "date",
      name: "recordRangeEnd",
      value: listRangeEnd,
      min: bounds.first,
      max: bounds.last,
      "aria-label": "기록 조회 종료일",
    });
    startInput.addEventListener("change", () => applyRecordRange(startInput.value, endInput.value));
    endInput.addEventListener("change", () => applyRecordRange(startInput.value, endInput.value));

    const presets = el("div", { class: "range-presets", role: "group", "aria-label": "기록 조회 기간 빠른 선택" });
    for (const preset of [
      { label: "이번 달", range: defaultRange(month) },
      { label: "최근 7일", range: lastDaysRange(month, 7) },
      { label: "월 전체", range: { start: bounds.first, end: bounds.last } },
    ]) {
      presets.append(
        el(
          "button",
          {
            class: `range-preset ${preset.range.start === listRangeStart && preset.range.end === listRangeEnd ? "is-active" : ""}`.trim(),
            type: "button",
            onclick: () => applyRecordRange(preset.range.start, preset.range.end),
          },
          preset.label
        )
      );
    }

    const rangeBlock = el(
      "div",
      { class: "record-range" },
      el(
        "div",
        { class: "range-dates" },
        el("label", { class: "range-date" }, el("span", { class: "range-date__label" }, "시작"), startInput),
        el("span", { class: "range-tilde", "aria-hidden": "true" }, "~"),
        el("label", { class: "range-date" }, el("span", { class: "range-date__label" }, "종료"), endInput)
      ),
      presets
    );

    const listEl = filtered.length
      ? el("div", { class: "record-list" }, filtered.map((record) => recordRow(record, memberName)))
      : baseList.length
        ? ui.emptyBlock(icons.calendar, "이 기간에는 기록이 없습니다", "기간을 넓히거나 다른 날짜를 확인해 보세요.")
        : ui.emptyBlock(icons.calendar, "이 달 기록이 없습니다");

    recordCard.replaceChildren(head, el("div", { class: "record-body", id: "record-list-body" }, rangeBlock, listEl));
  }

  /** ‘전체 기록’ 카드의 기간 적용 — 이 달 안으로 맞추고, 시작>종료면 서로 바꿉니다. */
  function applyRecordRange(start, end) {
    const bounds = monthBounds(month);
    let s = start && start >= bounds.first && start <= bounds.last ? start : bounds.first;
    let e = end && end >= bounds.first && end <= bounds.last ? end : bounds.last;
    if (s > e) {
      const swap = s;
      s = e;
      e = swap;
    }
    listRangeStart = s;
    listRangeEnd = e;
    drawRecordCard();
  }

  /** 기록 한 줄 — 누르면 그 기록을 고치거나(팀장) 관리 메뉴(관리자)를 엽니다. */
  function recordRow(record, memberName) {
    const inner = [
      el(
        "div",
        { class: "record-row__date" },
        el("strong", {}, `${Number((record.date || "").slice(8, 10)) || "-"}일`),
        el("span", {}, memberName(record))
      ),
      el(
        "div",
        { class: "record-row__main" },
        el("span", { class: "record-row__site" }, record.siteName || "현장 미지정"),
        el(
          "span",
          { class: "record-row__time" },
          `${calc.timeHM(record.checkIn)} – ${record.checkOut ? calc.timeHM(record.checkOut) : "근무 중"}`,
          record.offSite && record.checkOut ? offSiteTag(record) : null
        )
      ),
      el("span", { class: "badge" }, `${calc.fmtGongsu(record.gongsu)}공수`)
    ];
    const editable = canEdit(record);
    return el(
      "div",
      { class: "record-row record-row--admin" },
      editable
        ? el("button", { class: "record-row__tap", type: "button", onclick: () => openEditRecord(record) }, ...inner)
        : el(
            "div",
            { class: "record-row__tap record-row__tap--readonly", title: "이 현장의 팀장만 기록을 수정할 수 있습니다.", onclick: () => openEditRecord(record) },
            ...inner
          ),
      seesWage()
        ? el("span", { class: "record-row__lock", title: "기록 관리", onclick: () => openRecordMenu(record) }, "⋯")
        : null
    );
  }

  /** 거리 외(6시 이후) 퇴근 기록에 붙이는 작은 표시 */
  function offSiteTag(record) {
    return el(
      "span",
      { class: "offsite-tag", title: "6시 이후 현장 반경 밖에서 누른 퇴근 — 기록 시각 그대로, 공수·정산은 보통 퇴근과 동일" },
      calc.offSiteCheckoutLabel(record.checkOut)
    );
  }

  function hiddenCountNote(emptyCount) {
    if (!emptyCount) return null;
    return el(
      "button",
      {
        class: "text-btn",
        type: "button",
        onclick: () => {
          showEmptyMembers = !showEmptyMembers;
          draw();
        },
      },
      showEmptyMembers ? "기록 있는 팀원만 보기" : `이 달 기록이 없는 팀원 ${emptyCount}명 보기`
    );
  }

  /* ---------------- 기록 수정 ---------------- */

  function openRecordMenu(record) {
    const editable = canEdit(record);
    const leaderLabel = leaderTextOf(record.siteId);
    ui.openModal({
      title: "기록 관리",
      subtitle: `${calc.koDate(record.checkIn)} · ${record.siteName || "현장 미지정"}`,
      body: el(
        "p",
        { class: "modal__text" },
        editable
          ? "이 기록을 수정하거나 삭제할 수 있습니다."
          : `기록 수정은 이 현장의 팀장만 할 수 있습니다. (현재 팀장: ${leaderLabel})${seesWage() ? " 관리자는 삭제만 할 수 있습니다." : ""}`
      ),
      actions: [
        { label: "닫기", kind: "ghost" },
        ...(editable ? [{ label: "수정", kind: "primary", onClick: (api) => { api.close(); openEditRecord(record); } }] : []),
        {
          label: "삭제",
          kind: "danger",
          onClick: async (api) => {
            api.close();
            const ok = await ui.confirmDialog({
              title: "기록 삭제",
              message: "이 출퇴근 기록을 삭제할까요? 되돌릴 수 없습니다.",
              confirmLabel: "삭제",
              danger: true,
            });
            if (!ok) return;
            try {
              await data.deleteRecord(record.id);
              toast("기록을 삭제했습니다.");
              await refreshRecords();
            } catch (error) {
              toast(data.errorMessage(error), "error");
            }
          },
        },
      ],
    });
  }

  function openEditRecord(record) {
    /* 핸들러 차단: 그 현장의 팀장이 아니면 시트를 열지 않고 안내합니다. */
    if (!canEdit(record)) {
      toast(`이 현장의 팀장만 기록을 수정할 수 있습니다. (현재 팀장: ${leaderTextOf(record.siteId)})`, "error");
      return;
    }
    openRecordEditor({
      ctx,
      record,
      onSaved: async ({ siteId }) => {
        if (openSiteKey && (siteId || "_none") !== openSiteKey) {
          toast("현장이 바뀌어 이 현장 목록에서는 빠졌습니다.");
        }
        await refreshRecords();
      },
    });
  }

  /* ---------------- 기록 추가 ---------------- */

  function openAddRecord() {
    const body = el("div", {});
    body.innerHTML = `
      <div class="field-grid">
        <label class="field field--full">
          <span class="field__label">팀원</span>
          <select class="field__input" name="uid">
            ${ctx.members.map((m) => `<option value="${esc(m.uid)}">${esc(m.name)}</option>`).join("")}
          </select>
        </label>
        <label class="field">
          <span class="field__label">날짜</span>
          <input class="field__input" name="date" type="date" value="${calc.dayKey(new Date())}" />
        </label>
        <label class="field">
          <span class="field__label">현장</span>
          <select class="field__input" name="siteId">
            <option value="">현장 미지정</option>
            ${ctx.sites.map((site) => `<option value="${esc(site.id)}">${esc(site.name)}</option>`).join("")}
          </select>
        </label>
        <label class="field">
          <span class="field__label">출근 시각</span>
          <input class="field__input" name="checkIn" type="time" value="08:00" />
        </label>
        <label class="field">
          <span class="field__label">퇴근 시각</span>
          <input class="field__input" name="checkOut" type="time" value="17:00" />
        </label>
        <label class="field field--full">
          <span class="field__label">메모</span>
          <input class="field__input" name="memo" type="text" placeholder="예: 출근 기록 누락 보정" />
        </label>
      </div>
      <div class="preview-box" id="add-preview"></div>
    `;
    const updatePreview = () => {
      const values = ui.formValues(body);
      const times = computeTimes(values.date, values.checkIn, values.checkOut);
      const preview = body.querySelector("#add-preview");
      if (!times.checkIn) {
        preview.textContent = "시각을 입력하세요.";
        return;
      }
      const split = times.checkOut ? calc.splitWork(times.checkIn, times.checkOut) : { gongsu: 0 };
      preview.innerHTML = `<div><span>공수</span><strong>${calc.fmtGongsu(split.gongsu)}</strong></div>`;
    };
    body.querySelectorAll("input, select").forEach((field) => field.addEventListener("change", updatePreview));
    updatePreview();

    ui.openModal({
      title: "기록 추가",
      subtitle: "출근 기록이 누락된 경우 관리자가 직접 추가합니다.",
      size: "wide",
      body,
      actions: [
        { label: "취소", kind: "ghost" },
        {
          label: "추가",
          kind: "primary",
          onClick: async (api) => {
            const values = ui.formValues(api.body);
            const times = computeTimes(values.date, values.checkIn, values.checkOut);
            const member = ctx.members.find((m) => m.uid === values.uid);
            if (!member || !times.checkIn) {
              toast("팀원과 출근 시각을 확인해 주세요.", "error");
              return false;
            }
            const site = ctx.sites.find((s) => s.id === values.siteId) || null;
            try {
              await data.createManualRecord({
                uid: member.uid,
                memberName: member.name,
                memberEmail: member.email,
                checkIn: times.checkIn,
                checkOut: times.checkOut,
                site,
                memo: values.memo,
                editor: ctx.profile.name,
              });
              toast("기록을 추가했습니다.");
              await refreshRecords();
            } catch (error) {
              toast(data.errorMessage(error), "error");
              return false;
            }
          },
        },
      ],
    });
  }

  async function refreshRecords() {
    try {
      records = withAllowance(await data.listMonthRecords(month));
      draw();
    } catch (error) {
      toast(data.errorMessage(error), "error");
    }
  }

  function exportSettlement() {
    const wageColumns = seesWage();
    /* 승인된 지출만 합산합니다. 승인 대기·거절됨 건은 상세 목록에 상태와 함께만 남깁니다. */
    const monthExpense = expenseTotals(expenses);
    const monthExpenseTotal = monthExpense.total;
    const expenseLines = () => {
      const lines = [[], ["지출 내역 상세"], ["현장", "날짜", "종류", "내용", "지출한 팀원", "상태", "금액"]];
      for (const item of expenses) {
        const siteName = findSite(ctx.sites, item.siteId)?.name || item.siteName || "현장 미지정";
        lines.push([
          siteName,
          item.date,
          data.expenseCategoryLabel(item.category),
          item.memo,
          item.userName || "",
          expenseStatusLabel(item.status),
          item.amount,
        ]);
      }
      lines.push(["승인 지출 합계", "", "", "", "", "", monthExpenseTotal]);
      return lines;
    };
    if (groupBy === "site") {
      /* 현장별: 현장 → 사람 순서로 일수·공수(관리자는 일당·기본 인건비·반장 수당·지출 내역·합산 금액도) */
      const groups = siteGroups();
      const rows = [
        wageColumns
          ? ["현장", "이름", "출근일수", "총공수", "일당", "기본 인건비", "반장 일수", "반장 수당", "지출 내역", "합산 금액"]
          : ["현장", "이름", "출근일수", "총공수"],
      ];
      for (const group of groups) {
        for (const worker of group.workers) {
          const line = [group.name, worker.name, worker.days, calc.fmtGongsu(worker.totalGongsu)];
          if (wageColumns) {
            line.push(worker.wage, worker.basicPay, worker.leaderDays, worker.allowance, "", worker.totalPay);
          }
          rows.push(line);
        }
        const total = ["소계", `${group.people}명`, group.days, calc.fmtGongsu(group.gongsu)];
        if (wageColumns) {
          total.push("", group.basicPay, group.leaderDays, group.allowance, group.expense, group.totalPay);
        }
        rows.push(total);
      }
      if (wageColumns) {
        const grandBasic = groups.reduce((sum, g) => sum + g.basicPay, 0);
        const grandLeaderDays = groups.reduce((sum, g) => sum + g.leaderDays, 0);
        const grandAllowance = groups.reduce((sum, g) => sum + g.allowance, 0);
        const grandExpense = groups.reduce((sum, g) => sum + g.expense, 0);
        const grandTotal = groups.reduce((sum, g) => sum + g.totalPay, 0);
        rows.push([]);
        rows.push(["총 합산", "", "", "", "", grandBasic, grandLeaderDays, grandAllowance, grandExpense, grandTotal]);
      }
      rows.push(...expenseLines());
      ui.downloadText(`정산_현장별_${month}.csv`, ui.toCsv(rows));
      toast("현장별 정산 CSV를 내려받았습니다.");
      return;
    }
    const memberList = memberRows();
    const rows = [
      wageColumns
        ? ["이름", "권한", "출근일수", "총공수", "일당", "기본 급여", "반장 일수", "반장 수당", "합산 금액", "비고"]
        : ["이름", "권한", "출근일수", "총공수", "비고"],
    ];
    for (const row of memberList) {
      const line = [
        row.member.name,
        row.member.role === "admin" ? "관리자" : "팀원",
        row.days,
        calc.fmtGongsu(row.totalGongsu),
      ];
      /* 일당·기본 급여·반장 수당·합산 금액은 관리자만 내려받습니다. */
      if (wageColumns) {
        line.push(row.member.dailyWage || DEFAULT_WAGE, row.basicPay, row.leaderDays, row.allowance, row.totalPay);
      }
      line.push(row.orphan ? "팀원 목록에 없는 기록" : "");
      rows.push(line);
    }
    if (wageColumns) {
      const memberBasic = memberList.reduce((sum, r) => sum + r.basicPay, 0);
      const memberLeaderDays = memberList.reduce((sum, r) => sum + r.leaderDays, 0);
      const memberAllowance = memberList.reduce((sum, r) => sum + r.allowance, 0);
      const memberLabor = memberList.reduce((sum, r) => sum + r.totalPay, 0);
      rows.push([
        "총 합산 인건비",
        "",
        memberList.reduce((sum, r) => sum + r.days, 0),
        calc.fmtGongsu(memberList.reduce((sum, r) => sum + r.totalGongsu, 0)),
        "",
        memberBasic,
        memberLeaderDays,
        memberAllowance,
        memberLabor,
        "",
      ]);
      rows.push(["지출 내역 (승인)", "", "", "", "", "", "", "", monthExpenseTotal, ""]);
      rows.push(["전체 총 합산", "", "", "", "", "", "", "", memberLabor + monthExpenseTotal, ""]);
    }
    rows.push([]);
    rows.push(["상세 기록"]);
    rows.push(["날짜", "이름", "현장", "출근", "퇴근", "공수", "메모"]);
    for (const record of records) {
      const name = ctx.members.find((m) => m.uid === record.uid)?.name || record.memberName || "";
      rows.push([
        record.date,
        name,
        record.siteName || "",
        calc.timeHM(record.checkIn),
        record.checkOut ? calc.timeHM(record.checkOut) : "",
        calc.fmtGongsu(record.gongsu),
        record.memo || "",
      ]);
    }
    rows.push(...expenseLines());
    ui.downloadText(`정산_${month}.csv`, ui.toCsv(rows));
    toast("정산 CSV를 내려받았습니다.");
  }
}

/** 날짜 + 시각 → Date (퇴근이 출근보다 이르면 다음 날) */
function computeTimes(dateKey, checkInHM, checkOutHM) {
  const checkIn = dateKey && checkInHM ? calc.parseKst(dateKey, checkInHM) : null;
  let checkOut = dateKey && checkOutHM ? calc.parseKst(dateKey, checkOutHM) : null;
  let overnight = false;
  if (checkIn && checkOut && checkOut.getTime() <= checkIn.getTime()) {
    checkOut = new Date(checkOut.getTime() + 24 * 60 * 60 * 1000);
    overnight = true;
  }
  return { checkIn, checkOut, overnight };
}
