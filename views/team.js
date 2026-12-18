/* =========================================================================
   화면: 팀원 관리 + 가입 승인 (관리자)
   - 명단은 Firestore users 컬렉션에서 읽습니다. (코드에 이름을 고정하지 않음)
   - 상단 세그먼트: [팀원 N] [가입 승인 M] — 대기 건수는 배지로 표시
   - 가입 승인: 승인(일당 입력, 기본 300,000원) / 거절(사유 기록)
   - 계정 상태(승인·대기·비활성·거절)는 팀원 상세 시트에서 언제든 다시 변경
   - 일당은 관리자만 봅니다. (카드·수정 시트·가입 승인·일괄 등록·CSV 어디에도 비관리자에게는 그리지 않음)
   ========================================================================= */

import * as data from "../lib/data.js";
import * as calc from "../lib/calc.js";
import * as ui from "../lib/ui.js";
import { canToggleJobSeeking } from "../lib/permissions.js";
import { SEED_MEMBERS_CSV } from "../firebase-config.js";

const { el, esc, icons, toast } = ui;

const IMPORT_HEADER = ["이름", "이메일", "권한", "일당", "연락처", "생년월일", "지역", "은행명", "예금주", "계좌번호", "특이사항"];
const IMPORT_KEYS = ["name", "email", "role", "dailyWage", "phone", "birthDate", "region", "bankName", "accountHolder", "accountNumber", "notes"];

/* 붙여넣기 표의 머리글 이름 → 저장 항목 (영문·축약·예전 이름도 받아 줍니다) */
const HEADER_ALIASES = {
  이름: "name",
  성명: "name",
  name: "name",
  이메일: "email",
  "이메일(로그인id)": "email",
  email: "email",
  권한: "role",
  role: "role",
  일당: "dailyWage",
  "일당(원)": "dailyWage",
  dailywage: "dailyWage",
  연락처: "phone",
  전화번호: "phone",
  phone: "phone",
  생년월일: "birthDate",
  birthdate: "birthDate",
  지역: "region",
  region: "region",
  은행명: "bankName",
  은행: "bankName",
  bankname: "bankName",
  예금주: "accountHolder",
  accountholder: "accountHolder",
  계좌번호: "accountNumber",
  accountnumber: "accountNumber",
  특이사항: "notes",
  메모: "notes",
  notes: "notes",
};

const STATUS_PILL = {
  pending: { className: "pill--soon", label: "승인 대기" },
  approved: { className: "pill--member", label: "팀원" },
  rejected: { className: "pill--off", label: "가입 거절" },
  inactive: { className: "pill--off", label: "비활성" },
};

const STATUS_OPTIONS = [
  { id: "approved", label: "승인" },
  { id: "pending", label: "대기" },
  { id: "inactive", label: "비활성" },
  { id: "rejected", label: "거절" },
];

const STATUS_HINT = {
  approved: "앱을 바로 사용할 수 있습니다.",
  pending: "로그인하면 ‘승인 대기’ 안내만 보입니다.",
  inactive: "앱 기능을 쓸 수 없습니다. 기록은 그대로 남습니다.",
  rejected: "가입 거절로 표시됩니다. 나중에 다시 승인할 수 있습니다.",
};

const when = (value) => {
  const date = calc.toDate(value);
  return date ? `${calc.koDate(date)} ${calc.timeHM(date)}` : "-";
};

/* ---------------- 팀원 초대 링크 공유 ---------------- */

/** 초대 링크 — 열면 회원가입 화면이 바로 뜨는 주소 (?join=1) */
export function inviteUrl() {
  const url = new URL(location.href);
  url.hash = "";
  url.search = "";
  url.searchParams.set("join", "1");
  return url.toString();
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (error) {
    /* 아래 예전 방식으로 다시 시도합니다. */
  }
  try {
    const area = el("textarea", { readonly: "readonly", "aria-hidden": "true" });
    area.value = text;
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

/** 공유 시트(안드로이드 크롬·iOS)가 있으면 띄우고, 없으면 링크를 복사해 알려 줍니다. */
async function shareInviteLink() {
  const url = inviteUrl();
  const text = `[밀리미터 출석부] 팀원으로 가입해 주세요 → ${url}`;
  // 공유 시트는 탭한 직후에 바로 열어야 합니다(중간에 기다리는 동작을 넣지 않음).
  if (navigator.share) {
    try {
      await navigator.share({ title: "밀리미터 출석부 팀원 초대", text });
      return;
    } catch (error) {
      // 사용자가 공유 시트를 닫은 경우는 그대로 끝냅니다.
      if (error?.name === "AbortError") return;
      // 공유 시트를 열지 못한 기기에서만 복사로 대신합니다.
    }
  }
  if (await copyText(url)) toast("링크를 복사했어요.");
  else toast(`링크를 복사하지 못했습니다. 주소를 길게 눌러 복사해 주세요: ${url}`, "error");
}

/* ---------------- 계좌번호 복사 ---------------- */

/** 계좌번호만 복사합니다(은행 앱에 그대로 붙여넣을 수 있게). */
async function copyAccountNumber(member) {
  const value = String(member.accountNumber || "").trim();
  if (!value) {
    toast("계좌번호가 등록되어 있지 않습니다.", "error");
    return;
  }
  if (await copyText(value)) toast("계좌번호를 복사했어요.");
  else toast(`계좌번호를 복사하지 못했습니다. 길게 눌러 복사해 주세요: ${value}`, "error");
}

/** 계좌 정보 한 줄 + ‘복사’ 버튼 (계좌번호가 있을 때만) */
function accountLine(member) {
  if (!member.bankName && !member.accountNumber) return null;
  return el(
    "span",
    { class: "member-meta__account" },
    el(
      "span",
      { class: "member-meta__account-text" },
      `${member.bankName ? `${member.bankName} ` : ""}${member.accountNumber || "계좌번호 미등록"}`,
      member.accountHolder ? el("span", { class: "member-meta__holder" }, ` (${member.accountHolder})`) : null
    ),
    member.accountNumber
      ? el(
          "button",
          {
            class: "copy-btn",
            type: "button",
            title: "계좌번호를 복사합니다",
            "aria-label": `${member.name} 계좌번호 복사`,
            onclick: (event) => {
              // 카드 전체 클릭(수정 시트 등)으로 번지지 않게 막습니다.
              event.stopPropagation();
              event.preventDefault();
              copyAccountNumber(member);
            },
          },
          el("span", { class: "copy-btn__icon", html: icons.copy }),
          "복사"
        )
      : null
  );
}

export async function renderTeam(root, ctx) {
  const token = root.dataset.token;
  const alive = () => root.dataset.token === token && document.body.contains(root);
  /*
   * 일당은 관리자만 보고 고칠 수 있습니다.
   * (팀원이 이 화면을 열게 되더라도 카드·수정 시트·일괄 등록·CSV 어디에도 일당을 그리지 않습니다.)
   */
  const seesWage = () => ctx.profile?.role === "admin" || ctx.isAdmin === true;

  root.replaceChildren(ui.loadingBlock("팀원 목록을 불러오는 중…"));
  try {
    await ctx.reloadMembers();
  } catch (error) {
    if (!alive()) return;
    root.replaceChildren(el("div", { class: "inline-error" }, data.errorMessage(error)));
    return;
  }
  if (!alive()) return;

  const segment = () => (ctx.state.teamSegment === "requests" ? "requests" : "members");

  draw();

  function draw() {
    if (!alive()) return;
    const members = ctx.members || [];
    const pending = ctx.state.pendingUsers || [];
    const blocked = ctx.state.blockedUsers || [];
    const current = segment();

    const header = el(
      "div",
      { class: "section-head section-head--stack" },
      el(
        "div",
        { class: "section-head__text" },
        el("h2", { class: "screen-title" }, "팀원 관리"),
        el(
          "p",
          { class: "screen-sub" },
          seesWage() ? `팀원 ${members.length}명 · 승인 대기 ${pending.length}건` : `팀원 ${members.length}명`
        )
      ),
      el(
        "div",
        { class: "section-head__actions" },
        el(
          "button",
          {
            class: "btn btn--soft btn--sm btn--inline",
            type: "button",
            title: "팀원 초대 링크를 카카오톡·문자로 보냅니다",
            onclick: () => shareInviteLink(),
          },
          el("span", { class: "btn__icon", html: icons.share }),
          "링크 공유하기"
        ),
        seesWage()
          ? el(
              "button",
              { class: "btn btn--primary btn--sm btn--inline", type: "button", onclick: () => openMemberForm(null) },
              el("span", { class: "btn__icon", html: icons.plus }),
              "팀원 추가"
            )
          : null
      )
    );

    const segments = seesWage()
      ? el(
          "div",
          { class: "segmented", role: "tablist", "aria-label": "팀원 / 가입 승인" },
          segmentButton("members", `팀원 ${members.length}`, 0),
          segmentButton("requests", "가입 승인", pending.length)
        )
      : null;

    const content = seesWage() && current === "requests" ? requestsView(pending) : membersView(members, blocked);
    // replaceChildren 는 null 을 글자로 그리므로 빈 항목은 걸러 냅니다.
    root.replaceChildren(...[header, segments, content].filter(Boolean));
  }

  function segmentButton(id, label, count) {
    const active = segment() === id;
    return el(
      "button",
      {
        class: `segmented__item ${active ? "is-active" : ""}`,
        type: "button",
        role: "tab",
        "aria-selected": active ? "true" : "false",
        onclick: () => {
          if (segment() === id) return;
          ctx.state.teamSegment = id;
          draw();
        },
      },
      el("span", {}, label),
      count > 0
        ? el("span", { class: `segmented__count ${id === "requests" ? "segmented__count--alert" : ""}` }, String(count))
        : null
    );
  }

  /* ---------------- 가입 승인 ---------------- */

  function requestsView(pending) {
    const wrap = el("div", { class: "stack" });
    if (!pending.length) {
      wrap.append(
        ui.emptyBlock(
          icons.check,
          "승인 대기 중인 신청이 없습니다",
          "팀원이 앱 로그인 화면에서 ‘회원가입’으로 신청하면 이곳에 나타납니다."
        )
      );
      return wrap;
    }
    wrap.append(el("p", { class: "muted small" }, "신청한 순서대로 표시됩니다. ‘승인’을 누르면 일당을 정하고 바로 팀원이 됩니다."));
    for (const user of pending) {
      wrap.append(
        el(
          "article",
          { class: "card member-card" },
          el(
            "div",
            { class: "member-card__head" },
            el("span", { class: "avatar", "aria-hidden": "true" }, (user.name || "?").slice(0, 1)),
            el(
              "div",
              { class: "member-card__id" },
              el("strong", {}, user.name),
              el("span", { class: "muted small" }, user.email || "이메일 없음")
            ),
            el("span", { class: "pill pill--soon" }, "승인 대기")
          ),
          el(
            "div",
            { class: "member-meta" },
            user.phone ? el("span", {}, user.phone) : el("span", { class: "muted" }, "연락처 없음"),
            el("span", {}, `신청 ${when(user.createdAt)}`)
          ),
          el(
            "div",
            { class: "approve-row" },
            el("button", { class: "btn btn--primary btn--sm", type: "button", onclick: () => openApproveDialog(user) }, "승인"),
            el("button", { class: "btn btn--ghost btn--sm", type: "button", onclick: () => openRejectDialog(user) }, "거절")
          )
        )
      );
    }
    return wrap;
  }

  function openApproveDialog(user) {
    const body = el("div", { class: "field-grid" });
    body.innerHTML = `
      <p class="modal__text field--full">${esc(user.name)} (${esc(user.email || "이메일 없음")}) 님의 가입을 승인합니다.</p>
      ${
        seesWage()
          ? `<label class="field field--full">
              <span class="field__label">일당 (원)</span>
              <input class="field__input" name="dailyWage" type="number" inputmode="numeric" step="10000" min="0" value="${Number(user.dailyWage) || 300000}" />
             </label>`
          : ""
      }
      <p class="muted small field--full">승인하면 바로 팀원으로 등록되어 출퇴근·정산에 반영됩니다. 승인 후에도 상태를 다시 바꿀 수 있습니다.</p>
    `;
    ui.openModal({
      title: "가입 승인",
      subtitle: `${user.name} 님 · ${user.email || "이메일 없음"}`,
      body,
      actions: [
        { label: "취소", kind: "ghost" },
        {
          label: "승인",
          kind: "primary",
          onClick: async (api) => {
            const values = ui.formValues(api.body);
            const wage = seesWage() ? ui.num(values.dailyWage, 300000) : 300000;
            if (!wage || wage <= 0) {
              toast("일당을 확인해 주세요.", "error");
              return false;
            }
            try {
              await data.setUserStatus(user.uid, {
                status: "approved",
                dailyWage: wage,
                editor: ctx.profile.name,
              });
              toast(`${user.name} 님을 승인했습니다.`);
              ctx.refresh();
            } catch (error) {
              toast(data.errorMessage(error), "error");
              return false;
            }
          },
        },
      ],
    });
  }

  function openRejectDialog(user) {
    const body = el("div", { class: "field-grid" });
    body.innerHTML = `
      <p class="modal__text field--full">${esc(user.name)} 님의 가입 신청을 거절할까요?</p>
      <label class="field field--full">
        <span class="field__label">사유 (선택 — 본인 화면에 표시됩니다)</span>
        <textarea class="field__input field__input--area" name="note" rows="2" placeholder="예: 우리 팀 소속이 아님"></textarea>
      </label>
      <p class="muted small field--full">거절해도 신청 기록은 남습니다. 나중에 ‘비활성·거절 계정’에서 다시 승인할 수 있습니다.</p>
    `;
    ui.openModal({
      title: "가입 거절",
      subtitle: `${user.name} 님`,
      body,
      actions: [
        { label: "취소", kind: "ghost" },
        {
          label: "거절",
          kind: "danger",
          onClick: async (api) => {
            const values = ui.formValues(api.body);
            try {
              await data.setUserStatus(user.uid, {
                status: "rejected",
                note: values.note,
                editor: ctx.profile.name,
              });
              toast(`${user.name} 님의 가입을 거절했습니다.`);
              ctx.refresh();
            } catch (error) {
              toast(data.errorMessage(error), "error");
              return false;
            }
          },
        },
      ],
    });
  }

  /* ---------------- 팀원 목록 ---------------- */

  function membersView(members, blocked) {
    const wrap = el("div", { class: "stack" });

    if (seesWage()) {
      wrap.append(
        el(
          "div",
          { class: "tool-row" },
          el("button", { class: "btn btn--soft btn--sm", type: "button", onclick: openBulkImport }, "일괄 등록 (붙여넣기)"),
          el("button", { class: "btn btn--ghost btn--sm", type: "button", onclick: exportMembers }, "CSV 내려받기")
        )
      );
    }

    if (!members.length) {
      wrap.append(
        ui.emptyBlock(icons.users, "등록된 팀원이 없습니다", "‘팀원 추가’·‘일괄 등록’ 또는 팀원의 회원가입 승인으로 명단을 채워 주세요.")
      );
    }

    for (const member of members) wrap.append(memberCard(member));

    if (blocked.length) {
      const opened = Boolean(ctx.state.showBlockedUsers);
      wrap.append(
        el(
          "button",
          {
            class: "btn btn--ghost btn--sm",
            type: "button",
            onclick: () => {
              ctx.state.showBlockedUsers = !opened;
              draw();
            },
          },
          opened ? "비활성·거절 계정 숨기기" : `비활성·거절 계정 ${blocked.length}명 보기`
        )
      );
      if (opened) for (const user of blocked) wrap.append(memberCard(user));
    }

    wrap.append(
      ...[
        seesWage()
          ? el(
              "p",
              { class: "footnote" },
              "팀원이 로그인하려면 이메일 계정(비밀번호)이 함께 있어야 합니다. 계정 상태는 ‘수정’에서 언제든 다시 바꿀 수 있습니다."
            )
          : el(
              "p",
              { class: "footnote" },
              "연락처·계좌는 ‘복사’로 바로 쓸 수 있습니다. 내 정보는 ‘내 정보’에서 직접 고칠 수 있습니다."
            ),
        seesWage()
          ? el(
              "p",
              { class: "footnote" },
              "‘링크 공유하기’로 보낸 주소를 열면 회원가입 화면이 바로 뜹니다. 가입 신청이 오면 ‘가입 승인’에서 승인해 주세요."
            )
          : null,
      ].filter(Boolean)
    );
    return wrap;
  }

  function memberCard(member) {
    const isMe = member.uid === ctx.profile.uid;
    const statusPill = STATUS_PILL[member.status] || STATUS_PILL.approved;
    const showStatus = member.role !== "admin" && member.status !== "approved";
    return el(
      "article",
      { class: "card member-card" },
      el(
        "div",
        { class: "member-card__head" },
        el("span", { class: "avatar", "aria-hidden": "true" }, (member.name || "?").slice(0, 1)),
        el(
          "div",
          { class: "member-card__id" },
          el(
            "div",
            { class: "member-card__name-row" },
            el("strong", {}, member.name, isMe ? el("span", { class: "muted small" }, " (나)") : null),
            canToggleJobSeeking(ctx, member.uid) ? jobSeekingButton(member) : null
          ),
          el("span", { class: "muted small" }, member.email || "이메일 없음")
        ),
        el(
          "span",
          { class: "pill-group" },
          showStatus ? el("span", { class: `pill ${statusPill.className}` }, statusPill.label) : null,
          el(
            "span",
            { class: `pill ${member.role === "admin" ? "pill--admin" : "pill--member"}` },
            member.role === "admin" ? "관리자" : "팀원"
          )
        )
      ),
      el(
        "div",
        { class: "member-meta" },
        seesWage() ? el("span", { class: "member-meta__wage" }, `일당 ${calc.fmtWon(member.dailyWage)}`) : null,
        member.phone ? el("span", {}, member.phone) : null,
        member.birthDate ? el("span", {}, `생년월일 ${member.birthDate}`) : null,
        member.region ? el("span", {}, `지역 ${member.region}`) : null,
        accountLine(member)
      ),
      member.status === "rejected" && member.statusNote ? el("p", { class: "site-card__notes" }, `거절 사유: ${member.statusNote}`) : null,
      member.notes ? el("p", { class: "site-card__notes" }, member.notes) : null,
      seesWage()
        ? el(
            "div",
            { class: "member-card__actions" },
            el("button", { class: "text-btn", type: "button", onclick: () => openMemberForm(member) }, "수정"),
            el("button", { class: "text-btn", type: "button", onclick: () => sendReset(member) }, "비밀번호 재설정"),
            !isMe
              ? el("button", { class: "text-btn text-btn--danger", type: "button", onclick: () => removeMember(member) }, "삭제")
              : null
          )
        : null
    );
  }

  /* ---------------- 추가/수정 폼 ---------------- */

  /* 팀원 카드 이름 옆 ‘구직중’ 램프 토글 — 누르면 바로 Firestore(users.jobSeeking)에 저장합니다.
     권한: 본인과 관리자만 (관리자 화면인 ‘팀원’ 탭에서는 모든 팀원 카드에 표시). */
  function jobSeekingButton(member) {
    const on = member.jobSeeking === true;
    const allowed = canToggleJobSeeking(ctx, member.uid);
    const button = el(
      "button",
      {
        class: `lamp-toggle lamp-toggle--sm ${on ? "is-on" : ""} ${allowed ? "" : "is-locked"}`.trim(),
        type: "button",
        role: "switch",
        "aria-checked": on ? "true" : "false",
        "aria-disabled": allowed ? null : "true",
        "aria-label": `${member.name} 구직중 ${on ? "켜짐" : "꺼짐"}`,
        title: allowed
          ? on
            ? "구직중 — 누르면 끕니다"
            : "구직중 아님 — 누르면 빨간불을 켭니다"
          : "구직중 표시는 본인과 관리자만 바꿀 수 있습니다",
      },
      el("span", { class: "lamp-toggle__lamp", "aria-hidden": "true" }),
      "구직중"
    );
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      if (!canToggleJobSeeking(ctx, member.uid)) {
        toast("구직중 표시는 본인과 관리자만 바꿀 수 있습니다.", "error");
        return;
      }
      toggleJobSeeking(member, button);
    });
    return button;
  }

  function applyJobSeekingButton(button, member) {
    const on = member.jobSeeking === true;
    button.classList.toggle("is-on", on);
    button.setAttribute("aria-checked", on ? "true" : "false");
    button.setAttribute("aria-label", `${member.name} 구직중 ${on ? "켜짐" : "꺼짐"}`);
    button.title = on ? "구직중 — 누르면 끕니다" : "구직중 아님 — 누르면 빨간불을 켭니다";
  }

  async function toggleJobSeeking(member, button) {
    if (button.dataset.busy === "true") return;
    if (!canToggleJobSeeking(ctx, member.uid)) {
      toast("구직중 표시는 본인과 관리자만 바꿀 수 있습니다.", "error");
      return;
    }
    const before = member.jobSeeking === true;
    const next = !before;
    /* 화면에 먼저 반영하고, 저장이 실패하면 되돌립니다. */
    member.jobSeeking = next;
    applyJobSeekingButton(button, member);
    button.dataset.busy = "true";
    try {
      await data.setMemberJobSeeking(member.uid, next);
      toast(next ? `‘${member.name}’ 님을 구직중으로 표시했습니다.` : `‘${member.name}’ 님의 구직중 표시를 껐습니다.`);
    } catch (error) {
      member.jobSeeking = before;
      applyJobSeekingButton(button, member);
      toast(data.errorMessage(error), "error");
    } finally {
      delete button.dataset.busy;
    }
  }

  function openMemberForm(member) {
    const isEdit = Boolean(member);
    const canChangeStatus = isEdit && member.role !== "admin";
    const originalStatus = member?.status || "approved";
    let nextStatus = originalStatus;
    // 일당 입력칸은 관리자에게만 보입니다. (팀원이 열어도 일당은 보이지 않고, 저장할 때도 기존 값이 지워지지 않음)
    const wageField = seesWage()
      ? '<label class="field">\n        <span class="field__label">일당 (원)</span>\n        <input class="field__input" name="dailyWage" type="number" step="10000" min="0" value="' +
        (member?.dailyWage ?? 300000) +
        '" />\n      </label>'
      : "";

    const body = el("div", { class: "field-grid" });
    body.innerHTML = `
      ${isEdit ? `<div class="field field--full" id="status-block"></div>` : ""}
      <label class="field field--full">
        <span class="field__label">이름 *</span>
        <input class="field__input" name="name" type="text" value="${esc(member?.name || "")}" placeholder="예: 이호영" />
      </label>
      <label class="field field--full">
        <span class="field__label">이메일 (로그인 ID)</span>
        <input class="field__input" name="email" type="email" inputmode="email" value="${esc(member?.email || "")}" placeholder="name@example.com" />
      </label>
      <label class="switch field--full">
        <input type="checkbox" name="jobSeeking" ${member?.jobSeeking === true ? "checked" : ""} />
        <span>구직중 (이름 옆 빨간불 표시)</span>
      </label>
      ${
        isEdit
          ? ""
          : `<label class="field field--full">
              <span class="field__label">초기 비밀번호 (6자 이상)</span>
              <input class="field__input" name="password" type="text" value="" placeholder="팀원에게 알려줄 임시 비밀번호" />
             </label>
             <label class="switch field--full">
               <input type="checkbox" name="makeAccount" checked />
               <span>로그인 계정도 함께 만들기 (이메일 + 비밀번호 필요)</span>
             </label>`
      }
      <label class="field">
        <span class="field__label">권한</span>
        <select class="field__input" name="role">
          <option value="member" ${member?.role !== "admin" ? "selected" : ""}>일반 팀원</option>
          <option value="admin" ${member?.role === "admin" ? "selected" : ""}>관리자</option>
        </select>
      </label>
      ${wageField}
      <label class="field">
        <span class="field__label">연락처</span>
        <input class="field__input" name="phone" type="tel" inputmode="tel" value="${esc(member?.phone || "")}" placeholder="010-0000-0000" />
      </label>
      <label class="field">
        <span class="field__label">생년월일</span>
        <input class="field__input" name="birthDate" type="date" value="${esc(member?.birthDate || "")}" />
      </label>
      <label class="field field--full">
        <span class="field__label">지역</span>
        <input class="field__input" name="region" type="text" value="${esc(member?.region || "")}" placeholder="예: 남양주 와부읍 / 서울 성북구" />
      </label>
      <label class="field">
        <span class="field__label">은행명</span>
        <input class="field__input" name="bankName" type="text" value="${esc(member?.bankName || "")}" placeholder="예: 국민은행" />
      </label>
      <label class="field">
        <span class="field__label">예금주</span>
        <input class="field__input" name="accountHolder" type="text" value="${esc(member?.accountHolder || "")}" placeholder="예금주 이름" />
      </label>
      <label class="field field--full">
        <span class="field__label">계좌번호</span>
        <input class="field__input" name="accountNumber" type="text" inputmode="numeric" value="${esc(member?.accountNumber || "")}" placeholder="000-0000-0000" />
      </label>
      <label class="field field--full">
        <span class="field__label">개인별 특이사항</span>
        <textarea class="field__input field__input--area" name="notes" rows="3" placeholder="예: 장비 운전 가능, 오전 7시 출근 선호">${esc(member?.notes || "")}</textarea>
      </label>
    `;

    if (isEdit) {
      const block = body.querySelector("#status-block");
      if (canChangeStatus) {
        const hidden = el("input", { type: "hidden", name: "status", value: nextStatus });
        const hint = el("p", { class: "muted small" }, STATUS_HINT[nextStatus] || "");
        const buttons = new Map();
        const row = el("div", { class: "status-switch" });
        for (const option of STATUS_OPTIONS) {
          const btn = el(
            "button",
            {
              class: `status-switch__item ${nextStatus === option.id ? "is-active" : ""}`,
              type: "button",
              onclick: () => {
                nextStatus = option.id;
                hidden.value = option.id;
                buttons.forEach((node, key) => node.classList.toggle("is-active", key === option.id));
                hint.textContent = STATUS_HINT[option.id] || "";
              },
            },
            option.label
          );
          buttons.set(option.id, btn);
          row.append(btn);
        }
        block.append(
          el("span", { class: "field__label" }, "계정 상태"),
          hidden,
          row,
          hint,
          el("p", { class: "muted small" }, "‘저장’을 누르면 반영됩니다. 승인을 되돌리거나 비활성 계정을 다시 승인할 수 있습니다.")
        );
      } else {
        block.append(
          el(
            "p",
            { class: "muted small" },
            "관리자 계정은 이 화면에서 상태를 바꾸지 않습니다. (관리자 권한이 잠기지 않도록 보호)"
          )
        );
      }
    }

    ui.openModal({
      title: isEdit ? "팀원 수정" : "팀원 추가",
      subtitle: isEdit
        ? seesWage()
          ? "일당·개인정보·권한·계정 상태를 수정합니다."
          : "개인정보·계정 상태를 확인합니다."
        : "로그인 계정을 함께 만들 수 있습니다.",
      size: "wide",
      body,
      actions: [
        { label: "취소", kind: "ghost" },
        {
          label: isEdit ? "저장" : "추가",
          kind: "primary",
          onClick: async (api) => {
            const values = ui.formValues(api.body);
            if (!values.name) {
              toast("이름을 입력해 주세요.", "error");
              return false;
            }
            if (!isEdit && values.makeAccount) {
              if (!values.email) {
                toast("로그인 계정을 만들려면 이메일이 필요합니다.", "error");
                return false;
              }
              if (!values.password || values.password.length < 6) {
                toast("초기 비밀번호는 6자 이상이어야 합니다.", "error");
                return false;
              }
            }
            if (isEdit && values.role === "admin" && nextStatus !== "approved") {
              toast("관리자 계정은 ‘승인’ 상태로만 둘 수 있습니다.", "error");
              return false;
            }
            try {
              if (isEdit) {
                await data.saveMember(
                  {
                    ...values,
                    /* 일당칸이 없는 화면에서는 기존 일당을 그대로 넘겨, 저장할 때 300,000원으로 되돌아가지 않게 합니다. */
                    ...(seesWage() ? {} : { dailyWage: member.dailyWage }),
                    status: canChangeStatus ? nextStatus : originalStatus,
                    updatedBy: ctx.profile.name,
                  },
                  member.uid
                );
                const changed = canChangeStatus && nextStatus !== originalStatus;
                toast(
                  changed
                    ? `‘${member.name}’ 님의 상태를 ‘${STATUS_PILL[nextStatus]?.label || nextStatus}’(으)로 바꿨습니다.`
                    : "팀원 정보를 수정했습니다."
                );
              } else if (values.makeAccount) {
                await data.createMemberAccount({
                  email: values.email,
                  password: values.password,
                  profile: { ...values, updatedBy: ctx.profile.name },
                });
                toast(`${values.name} 팀원의 로그인 계정을 만들었습니다.`);
              } else {
                const ok = await ui.confirmDialog({
                  title: "로그인 계정 없이 추가",
                  message: "명단에는 추가되지만 로그인 계정(이메일+비밀번호)이 없어 실제로 앱을 쓸 수는 없습니다. 계속할까요?",
                  confirmLabel: "추가",
                });
                if (!ok) return false;
                await data.createMemberDoc({ ...values, updatedBy: ctx.profile.name });
                toast("명단에 추가했습니다. 로그인 계정은 나중에 만들 수 없으니 ‘수정’에서 확인하세요.");
              }
              ctx.refresh();
            } catch (error) {
              toast(data.errorMessage(error), "error");
              return false;
            }
          },
        },
      ],
    });
  }

  /* ---------------- 일괄 등록 ---------------- */

  function openBulkImport() {
    const body = el("div", {});
    body.innerHTML = `
      <p class="modal__text">엑셀/스프레드시트에서 복사해 붙여넣거나 CSV 파일을 선택하세요. 첫 줄은 머리글이어도 되고 아니어도 됩니다.</p>
      <p class="muted small">열 순서: ${IMPORT_HEADER.join(", ")}</p>
      <label class="field field--full">
        <span class="field__label">CSV 파일 선택 (선택 사항)</span>
        <input class="field__input" type="file" id="bulk-file" accept=".csv,text/csv,text/plain" />
      </label>
      <label class="field field--full">
        <span class="field__label">명단 붙여넣기</span>
        <textarea class="field__input field__input--area field__input--mono" name="bulk" rows="8" placeholder="${IMPORT_HEADER.join(",")}">${esc(SEED_MEMBERS_CSV)}</textarea>
      </label>
      <label class="field">
        <span class="field__label">공통 초기 비밀번호 (6자 이상)</span>
        <input class="field__input" name="password" type="text" placeholder="예: mm123456" />
      </label>
      <label class="switch">
        <input type="checkbox" name="makeAccounts" checked />
        <span>이메일이 있는 팀원은 로그인 계정도 함께 만들기</span>
      </label>
      <div id="bulk-preview" class="bulk-preview"></div>
    `;

    const textarea = body.querySelector('[name="bulk"]');
    const preview = body.querySelector("#bulk-preview");

    const refreshPreview = () => {
      const rows = parseBulk(textarea.value);
      if (!rows.length) {
        preview.replaceChildren(el("p", { class: "muted small" }, "붙여넣으면 미리보기가 표시됩니다."));
        return;
      }
      preview.replaceChildren(
        el("p", { class: "field__label" }, `미리보기 ${rows.length}명`),
        el(
          "div",
          { class: "bulk-table" },
          rows.slice(0, 12).map((row) =>
            el(
              "div",
              { class: "bulk-table__row" },
              el("strong", {}, row.name || "(이름 없음)"),
              el("span", { class: "muted small" }, row.email || "이메일 없음"),
              el("span", { class: "badge" }, row.role === "admin" ? "관리자" : "팀원"),
              seesWage() ? el("span", { class: "muted small" }, calc.fmtWon(row.dailyWage)) : null
            )
          ),
          rows.length > 12 ? el("p", { class: "muted small" }, `외 ${rows.length - 12}명`) : null
        )
      );
    };
    textarea.addEventListener("input", refreshPreview);
    refreshPreview();

    body.querySelector("#bulk-file").addEventListener("change", async (event) => {
      const file = event.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        textarea.value = text.replace(/^\ufeff/, "");
        refreshPreview();
        toast(`${file.name} 파일을 불러왔습니다.`);
      } catch (error) {
        toast("파일을 읽지 못했습니다. 파일을 직접 열어 내용을 붙여넣어 주세요.", "error");
      }
    });

    ui.openModal({
      title: "팀원 일괄 등록",
      subtitle: "여러 명을 한 번에 추가합니다.",
      size: "wide",
      body,
      actions: [
        { label: "취소", kind: "ghost" },
        {
          label: "등록",
          kind: "primary",
          keepOpen: true,
          onClick: async (api) => {
            const rows = parseBulk(api.body.querySelector('[name="bulk"]').value);
            const password = api.body.querySelector('[name="password"]').value.trim();
            const makeAccounts = api.body.querySelector('[name="makeAccounts"]').checked;
            if (!rows.length) {
              toast("등록할 명단이 없습니다.", "error");
              return false;
            }
            if (makeAccounts && rows.some((r) => r.email) && password.length < 6) {
              toast("계정을 함께 만들려면 공통 초기 비밀번호(6자 이상)를 입력해 주세요.", "error");
              return false;
            }
            const existing = new Set((ctx.state.allUsers || []).map((m) => (m.email || "").toLowerCase()).filter(Boolean));
            const duplicates = rows.filter((r) => r.email && existing.has(r.email.toLowerCase())).map((r) => r.name);
            if (duplicates.length) {
              const ok = await ui.confirmDialog({
                title: "이미 등록된 이메일",
                message: `${duplicates.join(", ")} 의 이메일이 이미 계정 목록에 있습니다. 그래도 진행하면 새 계정 생성은 실패로 표시됩니다. 계속할까요?`,
                confirmLabel: "계속",
              });
              if (!ok) return false;
            }

            const progress = el("div", { class: "bulk-progress" });
            api.body.querySelector("#bulk-preview").replaceChildren(progress);
            const results = [];
            for (let i = 0; i < rows.length; i += 1) {
              const row = rows[i];
              progress.replaceChildren(
                el("p", { class: "muted small" }, `${i + 1} / ${rows.length} — ${row.name} 처리 중…`),
                el("div", { class: "progress" }, el("span", { style: `width:${Math.round((i / rows.length) * 100)}%` }))
              );
              try {
                const profile = { ...row, updatedBy: ctx.profile.name };
                if (makeAccounts && row.email) {
                  await data.createMemberAccount({ email: row.email, password, profile });
                  results.push({ name: row.name, ok: true, note: "계정 생성" });
                } else {
                  await data.createMemberDoc(profile);
                  results.push({ name: row.name, ok: true, note: row.email ? "명단만" : "이메일 없음" });
                }
              } catch (error) {
                results.push({ name: row.name, ok: false, note: data.errorMessage(error) });
              }
            }
            progress.replaceChildren(
              el("p", { class: "field__label" }, "결과"),
              el(
                "ul",
                { class: "simple-list" },
                results.map((r) =>
                  el(
                    "li",
                    {},
                    el("span", { class: `pill ${r.ok ? "pill--on" : "pill--off"}` }, r.ok ? "완료" : "실패"),
                    el("span", { class: "simple-list__main" }, r.name),
                    el("span", { class: "muted small" }, r.note)
                  )
                )
              ),
              el("p", { class: "muted small" }, "팀원에게 이메일과 초기 비밀번호를 알려 주세요. 첫 로그인 후 ‘비밀번호 재설정’으로 바꾸게 하면 됩니다.")
            );
            ctx.refresh();
            return true;
          },
        },
      ],
    });
  }

  /* ---------------- 삭제 / 재설정 ---------------- */

  async function removeMember(member) {
    const ok = await ui.confirmDialog({
      title: "팀원 삭제",
      message: `‘${member.name}’ 님의 계정 문서를 삭제할까요? 출퇴근 기록은 남습니다. 로그인 계정은 Firebase 콘솔 > Authentication 에서 직접 삭제해야 합니다. (앱을 못 쓰게 하려면 삭제 대신 상태를 ‘비활성’으로 두는 편이 안전합니다.)`,
      confirmLabel: "삭제",
      danger: true,
    });
    if (!ok) return;
    try {
      await data.deleteMember(member.uid);
      toast("팀원을 삭제했습니다.");
      ctx.refresh();
    } catch (error) {
      toast(data.errorMessage(error), "error");
    }
  }

  async function sendReset(member) {
    if (!member.email) {
      toast("이메일이 등록되어 있지 않습니다.", "error");
      return;
    }
    const ok = await ui.confirmDialog({
      title: "비밀번호 재설정 메일",
      message: `${member.name} (${member.email}) 님에게 비밀번호 재설정 메일을 보낼까요?`,
      confirmLabel: "보내기",
    });
    if (!ok) return;
    try {
      await data.requestPasswordReset(member.email);
      toast("재설정 메일을 보냈습니다.");
    } catch (error) {
      toast(data.errorMessage(error), "error");
    }
  }

  function exportMembers() {
    const rows = [
      seesWage() ? [...IMPORT_HEADER, "상태"] : [...IMPORT_HEADER.filter((head) => head !== "일당"), "상태"],
      ...(ctx.state.allUsers || []).map((m) => {
        const line = [m.name, m.email, m.role, m.dailyWage, m.phone, m.birthDate, m.region, m.bankName, m.accountHolder, m.accountNumber, m.notes];
        /* 일당은 관리자만 내려받습니다. */
        if (!seesWage()) line.splice(3, 1);
        return [...line, STATUS_PILL[m.status]?.label || m.status];
      }),
    ];
    ui.downloadText("팀원명단.csv", ui.toCsv(rows));
    toast("CSV 파일을 내려받았습니다.");
  }
}

/* ---------------- 명단 파싱 ---------------- */

function parseBulk(text) {
  const table = ui.parseDelimited(text);
  if (!table.length) return [];
  const header = table[0].map((cell) => cell.replace(/\s/g, "").toLowerCase());
  const mapped = header.map((cell) => HEADER_ALIASES[cell] || "");
  const hasHeader = mapped.includes("name");
  const rows = hasHeader ? table.slice(1) : table;
  // 머리글이 있으면 이름으로 찾아 쓰고(열 순서·예전 열이 섞여도 안전), 없으면 정해진 순서로 읽습니다.
  const keys = hasHeader ? mapped : IMPORT_KEYS;
  return rows
    .map((cells) => {
      const row = {
        name: "",
        email: "",
        role: "member",
        dailyWage: 300000,
        phone: "",
        birthDate: "",
        region: "",
        bankName: "",
        accountHolder: "",
        accountNumber: "",
        notes: "",
      };
      cells.forEach((cell, index) => {
        const key = keys[index];
        if (!key || !(key in row)) return;
        row[key] = (cell || "").trim();
      });
      return {
        ...row,
        role: /admin|관리자/i.test(row.role || "") ? "admin" : "member",
        dailyWage: Number(String(row.dailyWage || "").replace(/[,\s원]/g, "")) || 300000,
        birthDate: data.normalizeBirthDate(row.birthDate),
      };
    })
    .filter((row) => row.name);
}
