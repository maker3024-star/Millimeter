/* =========================================================================
   화면 조각: 현장 지출 내역 (식비 및 이동경비 / 부자재 및 기타잡비)
   -------------------------------------------------------------------------
   - 정산 → 현장 상세의 ‘지출 내역’ 카드(관리자 화면)와
     현장 탭(현장 현황)의 ‘지출 내역’ 모달(팀원·현장 팀장)에서 함께 씁니다.
   - 등록 → 승인 구조:
       · 그 현장의 팀장이 등록하면 ‘승인됨(approved)’, 그 현장의 근무자(팀장 아님)가 등록하면 ‘승인 대기(pending)’.
       · 승인 대기 건을 ‘승인’ 또는 ‘거절’ 처리할 수 있는 사람은 그 현장의 팀장(leaderUid === 내 uid)만.
         (관리자라도 그 현장의 팀장이 아니면 승인·거절·수정·삭제·추가를 할 수 없습니다)
       · 그 현장의 근무자(팀장 아님)는 지출 추가와 본인이 올린 ‘승인 대기’ 건의 수정·삭제만 가능.
       · 그 현장의 팀장도 근무자도 아니면(관리자 포함) 조회만 할 수 있습니다.
   - 정산 합계에는 ‘승인됨(approved)’ 지출만 더합니다.
   - 일당·급여 정보는 이 화면에 넣지 않습니다.
   ========================================================================= */

import * as data from "../lib/data.js";
import * as calc from "../lib/calc.js";
import * as ui from "../lib/ui.js";
import { canManageSiteExpenses, canReviewSiteExpenses, isSiteWorker, canAddSiteExpense, isAdminUser } from "../lib/permissions.js";

const { el, esc, toast } = ui;

/** 분류별 배지 색 */
const CATEGORY_BADGE = {
  meal_travel: "expense-badge--meal",
  materials_misc: "expense-badge--materials",
};

export function expenseCategoryBadgeClass(category) {
  return CATEGORY_BADGE[category] || CATEGORY_BADGE.meal_travel;
}

/** 상태 표시 — 승인 대기 / 승인됨 / 거절됨 */
export function expenseStatusMeta(status) {
  if (status === "approved") return { id: "approved", label: "승인됨", badge: "expense-status--approved" };
  if (status === "rejected") return { id: "rejected", label: "거절됨", badge: "expense-status--rejected" };
  return { id: "pending", label: "승인 대기", badge: "expense-status--pending" };
}

function statusOf(expense) {
  return expense?.status === "approved" || expense?.status === "rejected" ? expense.status : "pending";
}

/**
 * 지출 목록 합계 — ‘승인됨(approved)’ 지출만 더합니다.
 * 승인 대기·거절됨 건은 건수만 세고 금액 합산에서는 뺍니다.
 */
export function expenseTotals(list = []) {
  let meal = 0;
  let materials = 0;
  let approvedCount = 0;
  let pendingCount = 0;
  let rejectedCount = 0;
  for (const item of Array.isArray(list) ? list : []) {
    if (!item) continue;
    const status = statusOf(item);
    if (status === "pending") {
      pendingCount += 1;
      continue;
    }
    if (status === "rejected") {
      rejectedCount += 1;
      continue;
    }
    approvedCount += 1;
    if (item.category === "materials_misc") materials += Number(item.amount) || 0;
    else meal += Number(item.amount) || 0;
  }
  return {
    meal,
    materials,
    total: meal + materials,
    approvedCount,
    pendingCount,
    rejectedCount,
    count: approvedCount,
  };
}

/** 지출 날짜 표시 — 12월 18일 (금) */
export function expenseDateLabel(dateKey) {
  if (!dateKey) return "날짜 없음";
  const label = calc.koDate(`${dateKey}T00:00:00+09:00`);
  return label === "-" ? dateKey : label;
}

/** 이 달의 첫날·말일 (YYYY-MM-DD) */
export function monthDayBounds(monthKey) {
  const [y, m] = String(monthKey || calc.thisMonthKey()).split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    first: `${monthKey}-01`,
    last: `${monthKey}-${String(last).padStart(2, "0")}`,
    days: last,
  };
}

/** 두 분류 소계(승인분) + 승인 지출 합계 + 승인 대기 N건 */
export function expenseSummaryBlock(list = []) {
  const sum = expenseTotals(list);
  return el(
    "div",
    { class: "expense-summary" },
    el(
      "div",
      { class: "expense-summary__grid" },
      el(
        "div",
        { class: "expense-summary__cell" },
        el("span", { class: "expense-summary__label" }, "식비 및 이동경비"),
        el("strong", { class: "expense-summary__value expense-summary__value--meal" }, calc.fmtWon(sum.meal))
      ),
      el(
        "div",
        { class: "expense-summary__cell" },
        el("span", { class: "expense-summary__label" }, "부자재 및 기타잡비"),
        el("strong", { class: "expense-summary__value expense-summary__value--materials" }, calc.fmtWon(sum.materials))
      )
    ),
    el(
      "div",
      { class: "expense-summary__total" },
      el(
        "span",
        { class: "expense-summary__total-label" },
        "승인 지출 합계",
        sum.pendingCount
          ? el("span", { class: "expense-summary__pending" }, `승인 대기 ${sum.pendingCount}건`)
          : null
      ),
      el("strong", { class: "expense-summary__total-value" }, calc.fmtWon(sum.total))
    )
  );
}

/** 지금 화면 사용자가 이 지출 한 건에 할 수 있는 동작
 *  - 그 현장의 팀장: 승인·거절·수정·삭제 모두
 *  - 그 외: 본인이 올린 ‘승인 대기’ 건만 수정·삭제 (근무자도 승인·거절 불가) */
export function expenseRowActions(ctx, site, expense) {
  const uid = ctx?.profile?.uid || "";
  if (canReviewSiteExpenses(ctx, site)) {
    return { canReview: statusOf(expense) === "pending", canEdit: true, canDelete: true };
  }
  const ownPending = Boolean(uid) && expense?.uid === uid && statusOf(expense) === "pending";
  return { canReview: false, canEdit: ownPending, canDelete: ownPending };
}

/** 이 현장에 새 지출을 등록할 수 있는지 — 그 현장의 팀장(바로 승인) 또는 그 현장의 근무자(승인 대기)만.
 *  관리자라도 그 현장의 팀장도 근무자도 아니면 추가할 수 없습니다(조회만). */
export function canAddExpenseFor(ctx, site) {
  if (!ctx?.profile?.uid) return false;
  return canAddSiteExpense(ctx, site);
}

/** 지출 한 줄 — 분류 배지 · 상태 배지 · 금액 · 내용 · 지출한 팀원/날짜 · [승인/거절/수정/삭제] */
export function expenseItemRow(expense, opts = {}) {
  const {
    canReview = false,
    canEdit = false,
    canDelete = false,
    onApprove = null,
    onReject = null,
    onEdit = null,
    onDelete = null,
  } = opts;
  const badgeClass = expenseCategoryBadgeClass(expense.category);
  const status = expenseStatusMeta(statusOf(expense));
  const userName = expense.userName || "이름 없음";

  const actions = [];
  if (canReview && status.id === "pending") {
    actions.push(
      el(
        "button",
        { class: "expense-action expense-action--approve", type: "button", onclick: () => onApprove && onApprove(expense) },
        "승인"
      ),
      el(
        "button",
        { class: "expense-action expense-action--reject", type: "button", onclick: () => onReject && onReject(expense) },
        "거절"
      )
    );
  }
  if (canEdit) {
    actions.push(
      el("button", { class: "text-btn expense-item__edit", type: "button", onclick: () => onEdit && onEdit(expense) }, "수정")
    );
  }
  if (canDelete) {
    actions.push(
      el(
        "button",
        { class: "text-btn text-btn--danger expense-item__delete", type: "button", onclick: () => onDelete && onDelete(expense) },
        "삭제"
      )
    );
  }

  return el(
    "div",
    { class: `expense-item expense-item--${status.id}`, dataset: { expenseId: expense.id || "", status: status.id } },
    el(
      "div",
      { class: "expense-item__head" },
      el("span", { class: `expense-badge ${badgeClass}` }, data.expenseCategoryLabel(expense.category)),
      el("span", { class: `expense-status ${status.badge}` }, status.label),
      el("strong", { class: "expense-item__amount" }, calc.fmtWon(expense.amount))
    ),
    el("p", { class: "expense-item__memo" }, expense.memo || "(내용 없음)"),
    el(
      "div",
      { class: "expense-item__foot" },
      el("span", { class: "expense-item__who" }, `${userName} · ${expenseDateLabel(expense.date)}`),
      actions.length ? el("span", { class: "expense-item__actions" }, ...actions) : null
    )
  );
}

/** 불러오기 실패 안내 + ‘다시 시도’ 버튼 */
export function expenseErrorBlock(message, onRetry) {
  const text = String(message || "");
  const detail = text.includes("권한")
    ? "권한이 없습니다. 새 지출 컬렉션(siteExpenses)의 Firestore 보안 규칙이 아직 게시되지 않았을 수 있습니다. 규칙을 게시한 뒤 ‘다시 시도’를 눌러 주세요."
    : `${text || "지출 내역을 불러오지 못했습니다."} 잠시 후 ‘다시 시도’를 눌러 주세요.`;
  return el(
    "div",
    { class: "expense-error", role: "alert" },
    el("p", { class: "expense-error__title" }, "지출 내역을 불러오지 못했습니다"),
    el("p", { class: "expense-error__text" }, detail),
    el(
      "button",
      { class: "btn btn--soft btn--sm btn--inline expense-error__retry", type: "button", onclick: () => onRetry && onRetry() },
      "다시 시도"
    )
  );
}

/**
 * 지출 추가/수정 모달.
 *  - 추가: 현장 팀장(바로 승인) 또는 일반 팀원(승인 대기)이 열 수 있습니다.
 *  - 수정: 현장 팀장(모든 건) 또는 본인이 올린 승인 대기 건만.
 *  - 날짜는 그 달(month) 안에서 고르게 합니다.
 */
export function openExpenseEditor({ ctx, site, month, expense = null, onSaved = null }) {
  const isEdit = Boolean(expense && expense.id);
  const myUid = ctx?.profile?.uid || "";
  const myName = ctx?.profile?.name || "";
  const isLeader = canManageSiteExpenses(ctx, site);
  /* 승인·거절·수정·삭제는 그 현장의 팀장만. 근무자(팀장 아님)는 추가와 본인 승인 대기 건 수정만 합니다. */
  const isManager = canReviewSiteExpenses(ctx, site);
  const ownPending = Boolean(expense) && expense.uid === myUid && statusOf(expense) === "pending";
  const allowed = isEdit ? isManager || ownPending : canAddExpenseFor(ctx, site);
  if (!allowed) {
    toast(
      isEdit
        ? "승인 대기 중인 본인 지출만 수정할 수 있습니다."
        : "현장 지출은 그 현장의 근무자나 팀장만 추가할 수 있습니다.",
      "error"
    );
    return null;
  }

  const viewMonth = month || (expense && expense.month) || calc.thisMonthKey();
  const bounds = monthDayBounds(viewMonth);
  const today = calc.dayKey(new Date());
  const defaultDate = today >= bounds.first && today <= bounds.last ? today : bounds.first;
  const current = {
    category: expense && CATEGORY_BADGE[expense.category] ? expense.category : "meal_travel",
    date: expense && expense.date >= bounds.first && expense.date <= bounds.last ? expense.date : defaultDate,
    memo: (expense && expense.memo) || "",
    amount: expense && expense.amount ? String(expense.amount) : "",
  };

  const body = el("div", { class: "field-grid expense-form" });
  body.innerHTML = `
    <label class="field field--full">
      <span class="field__label">지출 종류</span>
      <select class="field__input" name="category">
        ${data.EXPENSE_CATEGORIES.map(
          (c) => `<option value="${esc(c.id)}"${c.id === current.category ? " selected" : ""}>${esc(c.label)}</option>`
        ).join("")}
      </select>
    </label>
    <label class="field">
      <span class="field__label">날짜</span>
      <input class="field__input" name="date" type="date" value="${esc(current.date)}" min="${bounds.first}" max="${bounds.last}" />
    </label>
    <label class="field">
      <span class="field__label">금액 (원)</span>
      <input class="field__input" name="amount" type="number" inputmode="numeric" min="0" step="100" placeholder="예: 25000" value="${esc(current.amount)}" />
    </label>
    <label class="field field--full">
      <span class="field__label">내용</span>
      <input class="field__input" name="memo" type="text" placeholder="예: 점심 식대, 목재·피스" value="${esc(current.memo)}" maxlength="60" />
    </label>
  `;

  const subtitle = isLeader
    ? `${site.name} · ${calc.monthLabel(viewMonth)} · 팀장 등록은 바로 승인됩니다.`
    : `${site.name} · ${calc.monthLabel(viewMonth)} · 팀장 승인 후 정산에 반영됩니다.`;

  return ui.openModal({
    title: isEdit ? "지출 수정" : "지출 추가",
    subtitle,
    size: "wide",
    body,
    actions: [
      { label: "취소", kind: "ghost" },
      {
        label: isEdit ? "수정 저장" : isLeader ? "추가" : "승인 요청",
        kind: "primary",
        onClick: async (api) => {
          const values = ui.formValues(api.body);
          const category = values.category;
          const date = values.date;
          const memo = values.memo;
          const amount = Math.round(ui.num(values.amount, 0));
          if (!data.EXPENSE_CATEGORIES.some((c) => c.id === category)) {
            toast("지출 종류를 골라 주세요.", "error");
            return false;
          }
          if (!date || date < bounds.first || date > bounds.last) {
            toast(`날짜는 ${calc.monthLabel(viewMonth)} 안에서 골라 주세요.`, "error");
            return false;
          }
          if (!memo) {
            toast("지출 내용을 입력해 주세요.", "error");
            return false;
          }
          if (!(amount > 0)) {
            toast("금액을 0보다 크게 입력해 주세요.", "error");
            return false;
          }
          try {
            await data.saveSiteExpense(
              {
                siteId: site.id,
                siteName: site.name,
                userName: isEdit ? expense.userName : myName,
                date,
                category,
                memo,
                amount,
              },
              {
                id: isEdit ? expense.id : "",
                uid: myUid,
                name: myName,
                asLeader: isLeader,
                selfEdit: isEdit && !isManager,
              }
            );
            if (isEdit) toast("지출 내역을 수정했습니다.");
            else if (isLeader) toast("지출 내역을 추가했습니다.");
            else toast("지출을 등록했습니다. 팀장 승인 후 정산에 반영됩니다.");
            if (typeof onSaved === "function") await onSaved();
            /* 등록·수정으로 승인 대기 건수가 바뀌면 탭 배지에도 바로 반영합니다. */
            await Promise.resolve(ctx?.refreshAlertBadges?.()).catch(() => {});
            return true;
          } catch (error) {
            toast(data.errorMessage(error), "error");
            return false;
          }
        },
      },
    ],
  });
}

/** 현장 팀장: 승인 대기 지출을 승인/거절 (거절은 확인창) */
export async function reviewExpenseWithConfirm({ ctx, site, expense, action, onDone = null }) {
  if (!canReviewSiteExpenses(ctx, site)) {
    toast("현장 지출 승인·거절은 그 현장의 팀장만 할 수 있습니다.", "error");
    return false;
  }
  if (!expense || statusOf(expense) !== "pending") return false;
  const rejecting = action === "reject";
  if (rejecting) {
    const ok = await ui.confirmDialog({
      title: "지출 거절",
      message: `‘${expense.memo || "지출"}’ ${calc.fmtWon(expense.amount)} 지출을 거절할까요?`,
      confirmLabel: "거절",
      danger: true,
    });
    if (!ok) return false;
  }
  try {
    await data.reviewSiteExpense(expense.id, rejecting ? "rejected" : "approved", {
      uid: ctx?.profile?.uid || "",
      name: ctx?.profile?.name || "",
    });
    toast(rejecting ? "지출을 거절했습니다." : "지출을 승인했습니다. 정산 합계에 반영됩니다.");
    if (typeof onDone === "function") await onDone();
    /* 승인·거절로 승인 대기 건수가 줄면 탭 배지에도 바로 반영합니다. */
    await Promise.resolve(ctx?.refreshAlertBadges?.()).catch(() => {});
    return true;
  } catch (error) {
    toast(data.errorMessage(error), "error");
    return false;
  }
}

/** 삭제 확인 후 지출 삭제 — 그 현장의 팀장, 또는 본인이 올린 승인 대기 건만 */
export async function deleteExpenseWithConfirm({ ctx, site, expense, onDeleted = null }) {
  const uid = ctx?.profile?.uid || "";
  const isLeader = canReviewSiteExpenses(ctx, site);
  const ownPending = Boolean(uid) && expense.uid === uid && statusOf(expense) === "pending";
  if (!isLeader && !ownPending) {
    toast("현장 지출 삭제는 그 현장의 팀장만 할 수 있습니다(본인은 승인 대기 건만).", "error");
    return false;
  }
  const ok = await ui.confirmDialog({
    title: "지출 삭제",
    message: `${expense.memo ? `‘${expense.memo}’ ` : ""}${calc.fmtWon(expense.amount)} 지출을 삭제할까요? 되돌릴 수 없습니다.`,
    confirmLabel: "삭제",
    danger: true,
  });
  if (!ok) return false;
  try {
    await data.deleteSiteExpense(expense.id);
    toast("지출 내역을 삭제했습니다.");
    if (typeof onDeleted === "function") await onDeleted();
    await Promise.resolve(ctx?.refreshAlertBadges?.()).catch(() => {});
    return true;
  } catch (error) {
    toast(data.errorMessage(error), "error");
    return false;
  }
}

/**
 * 현장 탭의 ‘지출 내역’ 모달.
 *  - 현장 팀장: 그 현장의 모든 지출(팀원 이름·상태) — 승인/거절, 바로 등록(+ 승인), 수정·삭제
 *  - 그 현장 근무자(팀장 아님): 본인이 올린 지출만 — 등록(승인 대기), 승인 대기 건만 수정·삭제
 *  - 관리자(팀장 아님): 조회만 (관리자는 보통 ‘정산 → 현장 상세’ 카드에서 봅니다)
 *  - 그 현장 근무자도 팀장도 아니면: 본인 지출만 조회, 추가 불가
 *  - 일당·급여는 보여 주지 않습니다.
 */
export function openSiteExpensesModal(ctx, site) {
  if (!site) return null;
  const isLeader = canManageSiteExpenses(ctx, site);
  const admin = isAdminUser(ctx);
  const uid = ctx?.profile?.uid || "";
  const viewAll = isLeader || admin;
  const canAdd = canAddExpenseFor(ctx, site);
  const worker = isSiteWorker(ctx, site);

  let month = calc.thisMonthKey();
  let list = [];
  let loadError = "";

  const host = el("div", { class: "site-expenses-modal" });
  const subtitle = isLeader
    ? "팀원 지출을 승인·거절할 수 있습니다 · 여기서 바로 등록한 지출은 승인됩니다."
    : admin
      ? `현재 팀장: ${site.leaderName || "미지정"} · 관리자는 조회만 할 수 있습니다.`
      : worker
        ? "내가 올린 지출만 보입니다 · 팀장 승인 후 정산에 반영됩니다."
        : `현재 팀장: ${site.leaderName || "미지정"} · 지출 추가는 현장 근무자만 할 수 있습니다.`;

  const api = ui.openModal({
    title: `${site.name} 지출 내역`,
    subtitle,
    size: "wide",
    body: host,
    actions: [{ label: "닫기", kind: "ghost" }],
  });

  async function load() {
    loadError = "";
    try {
      const fetched = viewAll ? await data.listSiteExpenses(site.id) : await data.listMyExpenses(uid);
      list = viewAll ? fetched : (fetched || []).filter((item) => item.siteId === site.id);
    } catch (error) {
      list = [];
      loadError = data.errorMessage(error);
    }
    if (!document.body.contains(host)) return;
    render();
    /* 모달을 열어 불러온 지금의 승인 대기 건수를 탭 배지에 반영합니다. */
    Promise.resolve(ctx?.refreshAlertBadges?.()).catch(() => {});
  }

  function render() {
    const monthBar = el(
      "div",
      { class: "expense-monthbar" },
      el("button", {
        class: "icon-btn icon-btn--outline month-step",
        type: "button",
        "aria-label": "이전 달",
        html: ui.icons.chevronLeft,
        onclick: () => {
          month = calc.shiftMonth(month, -1);
          render();
        },
      }),
      el("strong", { class: "expense-monthbar__label" }, calc.monthLabel(month)),
      el("button", {
        class: "icon-btn icon-btn--outline month-step",
        type: "button",
        "aria-label": "다음 달",
        html: ui.icons.chevronRight,
        onclick: () => {
          month = calc.shiftMonth(month, 1);
          render();
        },
      })
    );

    if (loadError) {
      host.replaceChildren(monthBar, expenseErrorBlock(loadError, load));
      return;
    }

    const inMonth = list.filter((item) => (item.month || (item.date || "").slice(0, 7)) === month);
    const children = [monthBar, expenseSummaryBlock(inMonth)];

    children.push(
      el(
        "div",
        { class: "expense-list__head" },
        el("span", { class: "muted small" }, `${inMonth.length}건`),
        canAdd
          ? el(
              "button",
              {
                class: "btn btn--soft btn--sm btn--inline expense-add-btn",
                type: "button",
                onclick: () =>
                  openExpenseEditor({
                    ctx,
                    site,
                    month,
                    onSaved: load,
                  }),
              },
              el("span", { class: "btn__icon", html: ui.icons.plus }),
              "지출 추가"
            )
          : null
      )
    );

    children.push(
      inMonth.length
        ? el(
            "div",
            { class: "expense-list" },
            inMonth.map((item) =>
              expenseItemRow(item, {
                ...expenseRowActions(ctx, site, item),
                onApprove: (expense) => reviewExpenseWithConfirm({ ctx, site, expense, action: "approve", onDone: load }),
                onReject: (expense) => reviewExpenseWithConfirm({ ctx, site, expense, action: "reject", onDone: load }),
                onEdit: (expense) => openExpenseEditor({ ctx, site, month, expense, onSaved: load }),
                onDelete: (expense) => deleteExpenseWithConfirm({ ctx, site, expense, onDeleted: load }),
              })
            )
          )
        : el("p", { class: "expense-empty" }, "이 달에 기록된 지출이 없습니다.")
    );

    host.replaceChildren(...children);
  }

  host.replaceChildren(ui.loadingBlock("지출 내역을 불러오는 중…"));
  load();
  return api;
}
