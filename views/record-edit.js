/* =========================================================================
   공용 시트: 출퇴근 기록 수정 (현장 팀장 전용)
   -------------------------------------------------------------------------
   - 정산 현장 상세(settle.js)와 일정(records.js)에서 함께 씁니다.
   - 출근·퇴근 시각, 날짜, 현장(내가 팀장인 현장), 조퇴 여부·사유, 메모를 고칩니다.
   - 저장 전에 지금도 그 현장의 팀장인지 한 번 더 확인합니다(핸들러 차단).
   ========================================================================= */

import * as data from "../lib/data.js";
import * as calc from "../lib/calc.js";
import * as ui from "../lib/ui.js";
import { canEditRecord, ledSites } from "../lib/permissions.js";

const { el, esc, toast } = ui;

/* 조퇴 사유 빠른 선택 (출퇴근 화면의 조퇴 기록과 같은 목록) */
export const EARLY_LEAVE_REASONS = ["병원·관공서", "집안일", "개인 사정", "현장 정리"];

/** 날짜 + 시각 → Date (퇴근이 출근보다 이르면 다음 날) */
export function computeTimes(dateKey, checkInHM, checkOutHM) {
  const checkIn = dateKey && checkInHM ? calc.parseKst(dateKey, checkInHM) : null;
  let checkOut = dateKey && checkOutHM ? calc.parseKst(dateKey, checkOutHM) : null;
  let overnight = false;
  if (checkIn && checkOut && checkOut.getTime() <= checkIn.getTime()) {
    checkOut = new Date(checkOut.getTime() + 24 * 60 * 60 * 1000);
    overnight = true;
  }
  return { checkIn, checkOut, overnight };
}

/**
 * 기록 수정 시트 열기.
 * @param {{ctx:object, record:object, onSaved?:Function}} options
 *   onSaved({ siteId }) — 저장이 끝난 뒤 화면을 다시 그릴 때 호출
 * @returns 모달 api 또는 null(권한 없음)
 */
export function openRecordEditor({ ctx, record, onSaved } = {}) {
  if (!record) return null;
  if (!canEditRecord(ctx, record)) {
    toast("이 현장의 팀장만 기록을 수정할 수 있습니다.", "error");
    return null;
  }

  const editableSites = ledSites(ctx);
  /* 혹시 목록에 없더라도 이 기록의 현장이 내가 팀장인 곳이면 선택지에 넣습니다. */
  const currentSite = (ctx.sites || []).find((site) => site && site.id === record.siteId);
  if (currentSite && !editableSites.some((site) => site.id === currentSite.id)) editableSites.push(currentSite);

  const wasEarly = Boolean(record.earlyLeave && record.checkOut);
  const reasonValue = record.earlyLeaveReason || "";
  const memberLabel = record.memberName || "팀원";

  const body = el("div", {});
  body.innerHTML = `
    <div class="field-grid">
      <label class="field">
        <span class="field__label">날짜</span>
        <input class="field__input" name="date" type="date" value="${esc(record.date || calc.dayKey(record.checkIn))}" />
      </label>
      <label class="field">
        <span class="field__label">출근 시각</span>
        <input class="field__input" name="checkIn" type="time" value="${record.checkIn ? calc.timeHM(record.checkIn) : ""}" />
      </label>
      <label class="field">
        <span class="field__label">퇴근 시각</span>
        <input class="field__input" name="checkOut" type="time" value="${record.checkOut ? calc.timeHM(record.checkOut) : ""}" />
      </label>
      <label class="field">
        <span class="field__label">현장</span>
        <select class="field__input" name="siteId">
          ${editableSites
            .map((site) => `<option value="${esc(site.id)}" ${record.siteId === site.id ? "selected" : ""}>${esc(site.name)}</option>`)
            .join("")}
        </select>
      </label>
      <label class="switch field--full">
        <input type="checkbox" name="earlyLeave" ${wasEarly ? "checked" : ""} />
        <span>조퇴로 기록 (사유를 함께 남깁니다)</span>
      </label>
      <div class="field field--full early-leave" id="edit-early-block" ${wasEarly ? "" : "hidden"}>
        <span class="field__label">조퇴 사유</span>
        <div class="chip-row" id="edit-early-chips">
          ${EARLY_LEAVE_REASONS.map((label) => `<button type="button" class="chip ${label === reasonValue ? "is-active" : ""}" data-reason="${esc(label)}">${esc(label)}</button>`).join("")}
        </div>
        <input class="field__input" name="earlyLeaveReason" type="text" value="${esc(reasonValue)}" placeholder="예: 아이 병원, 병원·관공서" />
      </div>
      <label class="field field--full">
        <span class="field__label">메모</span>
        <textarea class="field__input field__input--area" name="memo" rows="2">${esc(record.memo || "")}</textarea>
      </label>
    </div>
    ${record.offSite
      ? `<p class="inline-info" id="edit-offsite-note">6시 이후 현장 반경 밖에서 누른 ‘거리 외’ 퇴근 기록입니다. 퇴근 시각을 고치면 공수가 다시 계산되고, 수정 이력(누가·언제)이 기록에 남습니다.</p>`
      : ""}
    <div class="preview-box" id="edit-preview"></div>
    <p class="muted small">퇴근 시각이 출근 시각보다 빠르면 다음 날로 처리합니다(철야). 수정 이력이 기록에 남습니다.</p>
  `;

  const earlyCheck = body.querySelector('[name="earlyLeave"]');
  const earlyBlock = body.querySelector("#edit-early-block");
  const reasonInput = body.querySelector('[name="earlyLeaveReason"]');
  const chips = body.querySelector("#edit-early-chips");

  const syncEarlyBlock = () => {
    earlyBlock.hidden = !earlyCheck.checked;
  };
  earlyCheck.addEventListener("change", () => {
    syncEarlyBlock();
    updatePreview();
  });
  chips.querySelectorAll(".chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      reasonInput.value = chip.dataset.reason || "";
      chips.querySelectorAll(".chip").forEach((c) => c.classList.toggle("is-active", c === chip));
      updatePreview();
    });
  });
  reasonInput.addEventListener("input", () => {
    chips.querySelectorAll(".chip").forEach((c) => c.classList.toggle("is-active", c.dataset.reason === reasonInput.value.trim()));
  });

  function updatePreview() {
    const values = ui.formValues(body);
    const times = computeTimes(values.date, values.checkIn, values.checkOut);
    const preview = body.querySelector("#edit-preview");
    if (!times.checkIn) {
      preview.textContent = "출근 시각을 입력하면 공수가 계산됩니다.";
      return;
    }
    const split = times.checkOut ? calc.splitWork(times.checkIn, times.checkOut) : { gongsu: 0 };
    preview.innerHTML = `<div><span>공수</span><strong>${calc.fmtGongsu(split.gongsu)}</strong></div>
      <div><span>근무 시간</span><strong>${times.checkOut ? calc.fmtElapsed(times.checkIn, times.checkOut) : "-"}</strong></div>
      ${values.earlyLeave ? '<div><span>조퇴</span><strong>기록됨</strong></div>' : ""}
      ${record.offSite ? '<div><span>거리 외</span><strong>유지</strong></div>' : ""}
      ${times.overnight ? '<p class="muted small">퇴근이 다음 날로 처리되었습니다.</p>' : ""}`;
  }
  body.querySelectorAll("input, select, textarea").forEach((field) => field.addEventListener("change", updatePreview));
  syncEarlyBlock();
  updatePreview();

  return ui.openModal({
    title: "출퇴근 기록 수정",
    subtitle: `${memberLabel} · ${currentSite?.name || record.siteName || "현장"} — 현장 팀장 수정, 수정 이력이 남습니다.`,
    size: "wide",
    body,
    actions: [
      { label: "취소", kind: "ghost" },
      {
        label: "저장",
        kind: "primary",
        onClick: async (api) => {
          const values = ui.formValues(api.body);
          const times = computeTimes(values.date, values.checkIn, values.checkOut);
          if (!times.checkIn) {
            toast("출근 시각을 입력해 주세요.", "error");
            return false;
          }
          if (values.earlyLeave && !times.checkOut) {
            toast("조퇴는 퇴근 시각까지 입력해야 합니다.", "error");
            return false;
          }
          /* 저장 직전에도 권한을 다시 확인합니다. */
          const site = (ctx.sites || []).find((s) => s && s.id === values.siteId) || null;
          if (!site || !site.leaderUid || site.leaderUid !== ctx.profile?.uid) {
            toast("이 현장의 팀장만 기록을 수정할 수 있습니다.", "error");
            return false;
          }
          const earlyLeave = Boolean(values.earlyLeave);
          try {
            await data.updateRecord(
              record,
              {
                checkIn: times.checkIn,
                checkOut: times.checkOut,
                date: values.date,
                siteId: site.id,
                siteName: site.name,
                memo: values.memo,
                earlyLeave,
                earlyLeaveReason: earlyLeave ? values.earlyLeaveReason || "조퇴" : "",
              },
              ctx.profile?.name || ""
            );
            toast("기록을 수정했습니다.");
            if (typeof onSaved === "function") await onSaved({ siteId: site.id });
          } catch (error) {
            toast(data.errorMessage(error), "error");
            return false;
          }
          return undefined;
        },
      },
    ],
  });
}
