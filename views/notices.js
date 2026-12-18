/* =========================================================================
   화면: 공지 (업데이트 · 현장 · 긴급)
   - 팀원: 목록 읽기 · 카테고리 필터 · 본문 접기/펼치기
   - 관리자: 공지 작성 · 수정 · 삭제 (isAdminUser / canManageNotices)
   - 첫 화면 팝업(가장 최근 공지 1건)도 이 파일의 maybeShowNoticePopup 이 띄웁니다.
     닫으면 그 공지 id 를 localStorage(mm:noticeSeen:<id>)에 기록해 다시 뜨지 않고,
     새 공지가 올라오면 다시 뜹니다.
   ========================================================================= */

import * as data from "../lib/data.js";
import * as ui from "../lib/ui.js";
import { canManageNotices } from "../lib/permissions.js";

const { el, icons, toast } = ui;

const SEEN_PREFIX = "mm:noticeSeen:";
const FILTERS = [
  { id: "all", label: "전체" },
  { id: "update", label: "업데이트" },
  { id: "site", label: "현장" },
  { id: "urgent", label: "긴급" },
];

/* ---------------- 날짜 · 뱃지 도우미 ---------------- */

export function noticeTime(value) {
  if (!value) return 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value.toDate === "function") return value.toDate().getTime();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}

export function noticeDateText(value) {
  const ms = noticeTime(value);
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
}

export function categoryLabel(category) {
  return (data.NOTICE_CATEGORIES.find((c) => c.id === category) || data.NOTICE_CATEGORIES[0]).label;
}

export function noticeCategoryBadge(category) {
  const id = data.NOTICE_CATEGORIES.some((c) => c.id === category) ? category : "update";
  return el("span", { class: `notice-badge notice-badge--${id}` }, categoryLabel(id));
}

/* ---------------- 본 적 표시 (첫 화면 팝업) ---------------- */

export function noticeSeenKey(id) {
  return `${SEEN_PREFIX}${id}`;
}

export function isNoticeSeen(id) {
  if (!id) return true;
  try {
    return localStorage.getItem(noticeSeenKey(id)) != null;
  } catch (error) {
    return false;
  }
}

export function markNoticeSeen(id) {
  if (!id) return;
  try {
    localStorage.setItem(noticeSeenKey(id), new Date().toISOString());
  } catch (error) {
    /* 저장소를 못 쓰면 다음에 다시 뜹니다 */
  }
}

/** 가장 최근 공지 — 상단 고정 여부와 상관없이 올라온 시각(createdAt) 기준 */
export function latestNotice(notices = []) {
  return (
    [...(Array.isArray(notices) ? notices : [])]
      .filter((n) => n && n.id)
      .sort((a, b) => noticeTime(b.createdAt) - noticeTime(a.createdAt))[0] || null
  );
}

/** 아직 확인하지 않은 공지 수 (출퇴근 화면 ‘공지’ 버튼의 숫자 배지 — 관리자·팀원 모두) */
export function unseenNoticeCount(notices = []) {
  return (Array.isArray(notices) ? notices : []).filter((n) => n && n.id && !isNoticeSeen(n.id)).length;
}

/** 공지 목록을 열었을 때 불러온 공지들을 모두 ‘본 것’으로 기록합니다. */
export function markAllNoticesSeen(notices = []) {
  for (const notice of Array.isArray(notices) ? notices : []) {
    if (notice && notice.id && !isNoticeSeen(notice.id)) markNoticeSeen(notice.id);
  }
}

/** 공지 목록으로 이동 — 어디서 왔는지(prevTab)를 기억해 뒤로 가기에 씁니다. */
export function openNotices(ctx) {
  if (typeof ctx?.openNotices === "function") ctx.openNotices();
  else ctx?.go?.("notices");
}

/* ---------------- 첫 화면 공지 팝업 ---------------- */

/**
 * 앱을 열었을 때 출퇴근 화면(첫 화면)에 가장 최근 공지 1건을 모달로 띄웁니다.
 * 닫기(X·배경 클릭 포함)하면 그 공지 id 를 localStorage 에 기록해 다시 뜨지 않습니다.
 * @returns {boolean} 팝업을 띄웠는지
 */
export function maybeShowNoticePopup(ctx) {
  const latest = latestNotice(ctx?.state?.notices);
  if (!latest) return false;
  if (isNoticeSeen(latest.id)) return false;
  // 첫 화면은 출퇴근 탭 — 다른 탭 주소(#/team 등)로 바로 들어온 경우에는 띄우지 않습니다.
  if (ctx.state?.tab !== "attendance") return false;

  const body = el(
    "div",
    { class: "notice-popup", "data-role": "notice-popup" },
    el(
      "div",
      { class: "notice-popup__meta" },
      noticeCategoryBadge(latest.category),
      latest.pinned ? el("span", { class: "notice-pin" }, "고정") : null,
      el("span", { class: "notice-popup__date" }, noticeDateText(latest.createdAt))
    ),
    el("h3", { class: "notice-popup__title" }, latest.title),
    el("p", { class: "notice-popup__body" }, latest.body)
  );

  let seenRecorded = false;
  const recordSeen = () => {
    if (seenRecorded) return;
    seenRecorded = true;
    markNoticeSeen(latest.id);
    ctx.updateNoticeBadge?.();
  };

  const modal = ui.openModal({
    title: "공지사항",
    body,
    actions: [
      {
        label: "닫기",
        kind: "ghost",
        onClick: () => {
          recordSeen();
        },
      },
      {
        label: "공지 전체 보기",
        kind: "primary",
        onClick: () => {
          recordSeen();
          openNotices(ctx);
        },
      },
    ],
  });

  // X 버튼 · 배경 클릭으로 닫아도 본 것으로 기록합니다.
  const observer = new MutationObserver(() => {
    if (!document.body.contains(modal.root)) {
      observer.disconnect();
      recordSeen();
    }
  });
  observer.observe(document.body, { childList: true });
  return true;
}

/* ---------------- 공지 목록 화면 ---------------- */

function backTab(ctx) {
  const prev = ctx.state?.prevTab;
  return prev && prev !== "notices" ? prev : "attendance";
}

export async function renderNotices(root, ctx) {
  const token = root.dataset.token;
  const alive = () => root.dataset.token === token && document.body.contains(root);
  root.replaceChildren(ui.loadingBlock("공지를 불러오는 중…"));

  let loadError = "";
  try {
    await ctx.reloadNotices();
  } catch (error) {
    loadError = data.errorMessage(error);
  }
  if (!alive()) return;

  /* 공지 목록 화면을 열었으니 불러온 공지들은 ‘본 것’으로 기록합니다 → 공지 버튼 배지 감소/해제 */
  if (!loadError) {
    markAllNoticesSeen(ctx.state.notices || []);
    ctx.refreshBadges?.();
  }

  const admin = canManageNotices(ctx);
  let filter = "all";
  const expanded = new Set();

  const header = el(
    "div",
    { class: "section-head section-head--stack notice-head" },
    el(
      "div",
      { class: "section-head__text" },
      el(
        "button",
        {
          class: "btn btn--ghost btn--sm btn--inline notice-back",
          type: "button",
          "data-role": "notice-back",
          onclick: () => ctx.go(backTab(ctx)),
        },
        el("span", { class: "btn__icon", html: icons.chevronLeft }),
        "뒤로"
      ),
      el("h2", { class: "screen-title" }, "공지"),
      el("p", { class: "screen-sub" }, "업데이트 · 현장 · 긴급 소식을 확인하세요.")
    ),
    admin
      ? el(
          "div",
          { class: "section-head__actions" },
          el(
            "button",
            {
              class: "btn btn--primary btn--sm btn--inline",
              type: "button",
              "data-role": "notice-add",
              onclick: () => openEditor(null),
            },
            el("span", { class: "btn__icon", html: icons.plus }),
            "공지 작성"
          )
        )
      : null
  );

  const filterRow = el("div", { class: "chip-row notice-filters", role: "tablist", "aria-label": "공지 카테고리" });
  const list = el("div", { class: "notice-list", "data-role": "notice-list" });

  const renderFilters = () => {
    const notices = ctx.state.notices || [];
    filterRow.replaceChildren(
      ...FILTERS.map((item) => {
        const count = item.id === "all" ? notices.length : notices.filter((n) => n.category === item.id).length;
        return el(
          "button",
          {
            class: `chip notice-filter ${filter === item.id ? "is-active" : ""}`.trim(),
            type: "button",
            role: "tab",
            "aria-selected": filter === item.id ? "true" : "false",
            "data-filter": item.id,
            onclick: () => {
              filter = item.id;
              renderFilters();
              renderList();
            },
          },
          `${item.label} ${count}`
        );
      })
    );
  };

  const renderList = () => {
    const all = ctx.state.notices || [];
    const items = all.filter((n) => filter === "all" || n.category === filter);
    if (!items.length) {
      list.replaceChildren(
        ui.emptyBlock(
          icons.notice,
          filter === "all" ? "등록된 공지가 없습니다" : `${categoryLabel(filter)} 공지가 없습니다`,
          admin ? "‘공지 작성’으로 첫 공지를 올려 보세요." : "새 공지가 올라오면 여기에 표시됩니다."
        )
      );
      return;
    }
    list.replaceChildren(...items.map(renderCard));
  };

  const renderCard = (notice) => {
    const isOpen = expanded.has(notice.id);
    const bodyId = `notice-body-${notice.id}`;
    const toggle = () => {
      if (expanded.has(notice.id)) expanded.delete(notice.id);
      else expanded.add(notice.id);
      renderList();
    };
    return el(
      "article",
      {
        class: `card notice-card notice-card--${notice.category}${notice.pinned ? " is-pinned" : ""}`,
        "data-notice-id": notice.id,
        "data-category": notice.category,
      },
      el(
        "div",
        { class: "notice-card__head" },
        noticeCategoryBadge(notice.category),
        notice.pinned ? el("span", { class: "notice-pin" }, "고정") : null,
        el("span", { class: "notice-card__date" }, noticeDateText(notice.createdAt))
      ),
      el(
        "button",
        {
          class: "notice-card__title-btn",
          type: "button",
          "aria-expanded": isOpen ? "true" : "false",
          "aria-controls": bodyId,
          onclick: toggle,
        },
        el("span", { class: "notice-card__title" }, notice.title)
      ),
      el("p", { class: `notice-card__body ${isOpen ? "is-open" : "is-collapsed"}`.trim(), id: bodyId }, notice.body),
      el(
        "button",
        {
          class: "notice-card__more",
          type: "button",
          "aria-expanded": isOpen ? "true" : "false",
          "aria-controls": bodyId,
          "data-role": "notice-toggle",
          onclick: toggle,
        },
        el("span", { class: "notice-card__more-icon", html: icons.chevronRight }),
        isOpen ? "접기" : "본문 더 보기"
      ),
      admin
        ? el(
            "div",
            { class: "notice-card__actions" },
            el(
              "button",
              { class: "btn btn--soft btn--sm btn--inline", type: "button", "data-role": "notice-edit", onclick: () => openEditor(notice) },
              "수정"
            ),
            el(
              "button",
              { class: "btn btn--sm btn--inline notice-delete", type: "button", "data-role": "notice-delete", onclick: () => removeNotice(notice) },
              "삭제"
            )
          )
        : null
    );
  };

  async function removeNotice(notice) {
    if (!canManageNotices(ctx)) {
      toast("공지 삭제는 관리자만 할 수 있습니다.", "error");
      return;
    }
    const ok = await ui.confirmDialog({
      title: "공지 삭제",
      message: `‘${notice.title}’ 공지를 삭제할까요? 삭제하면 되돌릴 수 없습니다.`,
      confirmLabel: "삭제",
      danger: true,
    });
    if (!ok) return;
    try {
      await data.deleteNotice(notice.id);
      toast("공지를 삭제했습니다.");
      await ctx.refresh();
    } catch (error) {
      toast(data.errorMessage(error), "error");
    }
  }

  function openEditor(notice) {
    if (!canManageNotices(ctx)) {
      toast("공지 작성·수정은 관리자만 할 수 있습니다.", "error");
      return;
    }
    const editing = Boolean(notice);
    let category = notice?.category || "update";
    const form = el("form", { class: "notice-form" });
    form.innerHTML = `
      <label class="field">
        <span class="field__label">제목</span>
        <input class="field__input" name="title" type="text" maxlength="80" placeholder="예: 12월 19일 현장 이동 안내" value="${ui.esc(notice?.title || "")}" required />
      </label>
      <div class="field">
        <span class="field__label">카테고리</span>
        <div class="notice-form__cats" role="radiogroup" aria-label="공지 카테고리"></div>
      </div>
      <label class="field">
        <span class="field__label">본문</span>
        <textarea class="field__input field__input--area" name="body" rows="7" placeholder="공지 내용을 입력하세요" required>${ui.esc(notice?.body || "")}</textarea>
      </label>
      <label class="notice-form__pin">
        <input type="checkbox" name="pinned"${notice?.pinned ? " checked" : ""} />
        <span>상단에 고정</span>
      </label>
    `;
    const catWrap = form.querySelector(".notice-form__cats");
    const renderCats = () => {
      catWrap.replaceChildren(
        ...data.NOTICE_CATEGORIES.map((cat) =>
          el(
            "button",
            {
              class: `chip notice-form__cat ${category === cat.id ? "is-active" : ""}`.trim(),
              type: "button",
              role: "radio",
              "aria-checked": category === cat.id ? "true" : "false",
              "data-category-option": cat.id,
              onclick: () => {
                category = cat.id;
                renderCats();
              },
            },
            cat.label
          )
        )
      );
    };
    renderCats();

    ui.openModal({
      title: editing ? "공지 수정" : "공지 작성",
      subtitle: editing ? "내용을 고치면 팀원 화면의 공지도 바로 바뀝니다." : "올리면 팀원 앱 첫 화면에 공지 팝업이 뜹니다.",
      body: form,
      actions: [
        { label: "취소", kind: "ghost" },
        {
          label: editing ? "수정" : "올리기",
          kind: "primary",
          onClick: async () => {
            if (!canManageNotices(ctx)) {
              toast("공지 작성·수정은 관리자만 할 수 있습니다.", "error");
              return false;
            }
            const values = ui.formValues(form);
            const title = String(values.title || "").trim();
            const body = String(values.body || "").trim();
            if (!title) throw new Error("공지 제목을 입력해 주세요.");
            if (!body) throw new Error("공지 내용을 입력해 주세요.");
            await data.saveNotice(
              { title, body, category, pinned: values.pinned === true },
              { id: notice?.id || "", uid: ctx.profile.uid, name: ctx.profile.name }
            );
            toast(editing ? "공지를 수정했습니다." : "공지를 올렸습니다.");
            ctx.updateNoticeBadge?.();
            await ctx.refresh();
          },
        },
      ],
    });
  }

  if (loadError) {
    root.replaceChildren(
      header,
      el(
        "div",
        { class: "card" },
        el("div", { class: "inline-error" }, el("strong", {}, "공지를 불러오지 못했습니다"), el("span", {}, loadError)),
        el("button", { class: "btn btn--primary", type: "button", onclick: () => ctx.refresh() }, "다시 시도")
      )
    );
    return;
  }

  renderFilters();
  renderList();
  root.replaceChildren(header, filterRow, list);
}
