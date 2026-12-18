/* =========================================================================
   화면: 내 정보 (본인)
   - 이름/권한/일당은 관리자만 수정 (읽기 전용)
   - 연락처·생년월일·지역·계좌는 본인이 수정 가능
   ========================================================================= */

import * as data from "../lib/data.js";
import * as calc from "../lib/calc.js";
import * as ui from "../lib/ui.js";
import { canToggleJobSeeking } from "../lib/permissions.js";

const { el, esc, icons, toast } = ui;

export async function renderProfile(root, ctx) {
  const token = root.dataset.token;
  const alive = () => root.dataset.token === token && document.body.contains(root);
  root.replaceChildren(ui.loadingBlock());

  let profile = ctx.profile;
  try {
    profile = (await data.getUserProfile(ctx.profile.uid)) || ctx.profile;
  } catch (error) {
    /* 오프라인 등: 기존 정보로 표시 */
  }
  if (!alive()) return;
  ctx.state.profile = profile;

  const header = el(
    "div",
    { class: "section-head" },
    el("div", {}, el("h2", { class: "screen-title" }, "내 정보"), el("p", { class: "screen-sub" }, "연락처·생년월일·지역·계좌를 직접 수정할 수 있습니다.")),
    ctx.isAdmin
      ? el("button", { class: "btn btn--soft btn--sm btn--inline", type: "button", onclick: () => ctx.go("team") }, "팀원 관리")
      : null
  );

  /* 본인 ‘구직중’ 토글 — 본인과 관리자만 켜고 끌 수 있습니다 (users/{myUid}.jobSeeking). */
  let jobSeeking = profile.jobSeeking === true;
  const jobSeekingAllowed = canToggleJobSeeking(ctx, profile.uid);
  const jobSeekingButton = el(
    "button",
    {
      class: `lamp-toggle ${jobSeeking ? "is-on" : ""} ${jobSeekingAllowed ? "" : "is-locked"}`.trim(),
      type: "button",
      role: "switch",
      "aria-checked": jobSeeking ? "true" : "false",
      "aria-disabled": jobSeekingAllowed ? null : "true",
      "aria-label": `내 구직중 ${jobSeeking ? "켜짐" : "꺼짐"}`,
      title: jobSeeking ? "구직중 — 누르면 끕니다" : "구직중 아님 — 누르면 빨간불을 켭니다",
      "data-role": "my-jobseeking",
    },
    el("span", { class: "lamp-toggle__lamp", "aria-hidden": "true" }),
    "구직중"
  );

  const applyJobSeekingButton = () => {
    jobSeekingButton.classList.toggle("is-on", jobSeeking);
    jobSeekingButton.setAttribute("aria-checked", jobSeeking ? "true" : "false");
    jobSeekingButton.setAttribute("aria-label", `내 구직중 ${jobSeeking ? "켜짐" : "꺼짐"}`);
    jobSeekingButton.title = jobSeeking ? "구직중 — 누르면 끕니다" : "구직중 아님 — 누르면 빨간불을 켭니다";
  };

  jobSeekingButton.addEventListener("click", async () => {
    if (jobSeekingButton.dataset.busy === "true") return;
    if (!canToggleJobSeeking(ctx, profile.uid)) {
      toast("구직중 표시는 본인과 관리자만 바꿀 수 있습니다.", "error");
      return;
    }
    const before = jobSeeking;
    const next = !before;
    /* 화면에 먼저 반영하고, 저장이 실패하면 되돌립니다. */
    jobSeeking = next;
    applyJobSeekingButton();
    ctx.patchProfile?.({ jobSeeking: next });
    jobSeekingButton.dataset.busy = "true";
    try {
      await data.setMemberJobSeeking(profile.uid, next);
      toast(next ? "구직중으로 표시했습니다. 팀원 카드에 빨간불이 켜집니다." : "구직중 표시를 껐습니다.");
      ctx.refreshBadges?.();
    } catch (error) {
      jobSeeking = before;
      applyJobSeekingButton();
      ctx.patchProfile?.({ jobSeeking: before });
      toast(data.errorMessage(error), "error");
    } finally {
      delete jobSeekingButton.dataset.busy;
    }
  });

  const summaryCard = el(
    "section",
    { class: "card profile-card" },
    el("span", { class: "avatar avatar--lg" }, profile.name.slice(0, 1)),
    el(
      "div",
      { class: "profile-card__id" },
      el("h3", {}, profile.name),
      el("p", { class: "muted" }, profile.email || "이메일 없음"),
      el("span", { class: `pill ${profile.role === "admin" ? "pill--admin" : "pill--member"}` }, profile.role === "admin" ? "관리자" : "일반 팀원")
    ),
    el("dl", { class: "kv kv--plain" }, kv("일당", calc.fmtWon(profile.dailyWage)), kv("권한", profile.role === "admin" ? "전체 관리" : "본인 기록만")),
    el(
      "div",
      { class: "profile-jobseeking" },
      el(
        "div",
        { class: "profile-jobseeking__text" },
        el("span", { class: "field__label" }, "구직중 표시"),
        el("span", { class: "muted small" }, "켜면 팀원 카드 이름 옆에 빨간불이 표시됩니다.")
      ),
      jobSeekingButton
    )
  );

  const form = el("form", { class: "card" });
  form.innerHTML = `
    <h3 class="card__title">연락처 · 기본 정보 · 계좌</h3>
    <div class="field-grid">
      <label class="field">
        <span class="field__label">연락처</span>
        <input class="field__input" name="phone" type="tel" inputmode="tel" value="${esc(profile.phone)}" placeholder="010-0000-0000" />
      </label>
      <label class="field">
        <span class="field__label">생년월일</span>
        <input class="field__input" name="birthDate" type="date" value="${esc(profile.birthDate)}" max="${calc.dayKey(new Date())}" />
      </label>
      <label class="field field--full">
        <span class="field__label">지역</span>
        <input class="field__input" name="region" type="text" value="${esc(profile.region)}" placeholder="예: 남양주 와부읍 / 서울 성북구" />
      </label>
      <label class="field">
        <span class="field__label">은행명</span>
        <input class="field__input" name="bankName" type="text" value="${esc(profile.bankName)}" placeholder="예: 국민은행" />
      </label>
      <label class="field">
        <span class="field__label">예금주</span>
        <input class="field__input" name="accountHolder" type="text" value="${esc(profile.accountHolder)}" placeholder="예금주 이름" />
      </label>
      <label class="field field--full">
        <span class="field__label">계좌번호</span>
        <input class="field__input" name="accountNumber" type="text" inputmode="numeric" value="${esc(profile.accountNumber)}" placeholder="000-0000-0000" />
      </label>
    </div>
    ${profile.notes ? `<p class="muted small">관리자 메모: ${esc(profile.notes)}</p>` : ""}
    <button class="btn btn--primary" type="submit">저장</button>
  `;
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const saved = await data.saveMyProfile(profile.uid, ui.formValues(form));
      // 저장한 값을 바로 화면 상태에 반영합니다 — ‘팀원’ 탭을 열면 방금 고친 값이 그대로 보입니다.
      ctx.patchProfile?.(saved);
      toast("내 정보를 저장했습니다.");
      ctx.refresh();
    } catch (error) {
      toast(data.errorMessage(error), "error");
    } finally {
      button.disabled = false;
    }
  });

  const helpCard = el(
    "section",
    { class: "card" },
    el("h3", { class: "card__title" }, "사용 안내"),
    el(
      "ul",
      { class: "help-list" },
      el("li", {}, "홈 화면에 추가: iPhone은 Safari 공유 버튼 → ‘홈 화면에 추가’, Android는 Chrome 메뉴(⋮) → ‘홈 화면에 추가’."),
      el("li", {}, "출근/퇴근은 현장 반경 안에서만 기록됩니다. 위치 권한을 ‘허용’으로 두세요."),
      el("li", {}, "근무 중 이동이 있으면 ‘이동 · 경유지 체크인’으로 위치를 남기면 퇴근 후 동선을 볼 수 있습니다."),
      el("li", {}, "공수: 출근 시각과 관계없이 17:00 이후(17:00 포함) 퇴근이면 1공수(예: 08:00~17:00, 09:00~17:00 모두 1공수). 19:00부터 꽉 찬 1시간마다 0.2공수 추가(남은 분 버림). 17:00 이전 조퇴는 실제 근무 시간(점심 12:00~13:00 제외)을 8시간 기준으로 비례해 0.2 단위로 계산.")
    )
  );

  const appCard = el(
    "section",
    { class: "card" },
    el("h3", { class: "card__title" }, "앱 정보"),
    el(
      "dl",
      { class: "kv" },
      kv("버전", "1.0.0 (테스트 버전)"),
      kv("저장 위치", "Firebase Firestore · attendance 컬렉션"),
      kv("설치", "브라우저 메뉴에서 ‘홈 화면에 추가’")
    ),
    el(
      "button",
      {
        class: "btn btn--soft",
        type: "button",
        onclick: async () => {
          if (!profile.email) {
            toast("등록된 이메일이 없습니다. 관리자에게 문의하세요.", "error");
            return;
          }
          const ok = await ui.confirmDialog({
            title: "비밀번호 재설정",
            message: `${profile.email} 로 비밀번호 재설정 메일을 보낼까요?`,
            confirmLabel: "메일 보내기",
          });
          if (!ok) return;
          try {
            await data.requestPasswordReset(profile.email);
            toast("재설정 메일을 보냈습니다. 메일함을 확인해 주세요.");
          } catch (error) {
            toast(data.errorMessage(error), "error");
          }
        },
      },
      "비밀번호 재설정 메일 받기"
    ),
    el(
      "button",
      {
        class: "btn btn--ghost",
        type: "button",
        onclick: async () => {
          const ok = await ui.confirmDialog({
            title: "로그아웃",
            message: "이 기기에서 로그아웃할까요?",
            confirmLabel: "로그아웃",
          });
          if (ok) await data.logout();
        },
      },
      "로그아웃"
    )
  );

  root.replaceChildren(header, summaryCard, form, helpCard, appCard);
}

function kv(label, value) {
  return el("div", { class: "kv__row" }, el("dt", {}, label), el("dd", {}, value));
}
