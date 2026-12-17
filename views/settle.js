/* =========================================================================
   화면: 월 정산 · 기록 관리 (관리자)
   - 팀원별 월 공수/예상 급여
   - 출퇴근 기록 수정(시각·현장·메모) + 수정 로그
   - 누락 기록 추가, CSV 내려받기
   - 일당(과 일당으로 계산한 예상 급여)은 관리자만 봅니다.
   ========================================================================= */

import * as data from "../lib/data.js";
import * as calc from "../lib/calc.js";
import * as ui from "../lib/ui.js";

const { el, esc, icons, toast } = ui;
const DEFAULT_WAGE = 300000;

export async function renderSettle(root, ctx) {
  const token = root.dataset.token;
  const alive = () => root.dataset.token === token && document.body.contains(root);
  /* 일당과 일당으로 계산한 금액(예상 급여)은 관리자만 봅니다. */
  const seesWage = () => ctx.profile?.role === "admin" || ctx.isAdmin === true;

  root.replaceChildren(ui.loadingBlock("정산 자료를 불러오는 중…"));

  let month = ctx.state.month || calc.thisMonthKey();
  let records = [];
  let filterUid = "all";
  let showEmptyMembers = false;
  let loadError = "";

  try {
    await ctx.reloadMembers();
    records = await data.listMonthRecords(month);
  } catch (error) {
    loadError = data.errorMessage(error);
  }
  if (!alive()) return;

  const header = el(
    "div",
    { class: "section-head" },
    el(
      "div",
      {},
      el("h2", { class: "screen-title" }, "정산 · 기록 관리"),
      el("p", { class: "screen-sub" }, seesWage() ? "월별 공수와 예상 급여" : "월별 공수")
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
    el("button", { class: "icon-btn icon-btn--outline", type: "button", "aria-label": "이전 달", html: "‹", onclick: () => shift(-1) }),
    el("button", { class: "month-label", type: "button", onclick: () => toast("월 선택은 아래 목록 상단의 화살표로 이동합니다.") }, calc.monthLabel(month)),
    el("button", { class: "icon-btn icon-btn--outline", type: "button", "aria-label": "다음 달", html: "›", onclick: () => shift(1) })
  );

  const totalsCard = el("section", { class: "card summary-card" });
  const memberCard = el("section", { class: "card" });
  const recordCard = el("section", { class: "card" });
  root.replaceChildren(header, monthBar, totalsCard, memberCard, recordCard);
  if (loadError) root.prepend(el("div", { class: "inline-error" }, loadError));

  draw();

  async function shift(delta) {
    month = calc.shiftMonth(month, delta);
    ctx.setMonth(month);
    monthBar.children[1].textContent = calc.monthLabel(month);
    recordCard.replaceChildren(ui.loadingBlock("기록을 불러오는 중…"));
    memberCard.replaceChildren();
    try {
      records = await data.listMonthRecords(month);
      loadError = "";
    } catch (error) {
      loadError = data.errorMessage(error);
      toast(loadError, "error");
    }
    draw();
  }

  function memberRows() {
    const members = ctx.members;
    const rows = members.map((member) => {
      const own = records.filter((r) => r.uid === member.uid && r.checkIn);
      const totalGongsu = own.reduce((sum, r) => sum + (r.checkOut ? r.gongsu : 0), 0);
      return {
        member,
        records: own,
        days: own.filter((r) => r.checkOut).length,
        totalGongsu,
        pay: Math.round(totalGongsu * (member.dailyWage || DEFAULT_WAGE)),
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
        rows.push({
          member: { uid, name: own[0].memberName || "(이름 없음)", dailyWage: DEFAULT_WAGE, role: "member", email: own[0].memberEmail || "" },
          records: own,
          days: own.filter((r) => r.checkOut).length,
          totalGongsu,
          pay: Math.round(totalGongsu * DEFAULT_WAGE),
          open: false,
          orphan: true,
        });
      }
    }
    return rows;
  }

  function draw() {
    monthBar.children[1].textContent = calc.monthLabel(month);
    const rows = memberRows();
    const totalGongsu = rows.reduce((sum, r) => sum + r.totalGongsu, 0);
    const totalPay = rows.reduce((sum, r) => sum + r.pay, 0);
    const totalDays = rows.reduce((sum, r) => sum + r.days, 0);

    totalsCard.replaceChildren(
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
        ),
        seesWage()
          ? el(
              "div",
              { class: "summary-grid__item summary-grid__item--pay" },
              el("span", { class: "summary-grid__label" }, "예상 급여 합계"),
              el(
                "div",
                { class: "summary-grid__value" },
                el("strong", {}, totalPay.toLocaleString("ko-KR")),
                el("span", { class: "unit" }, "원")
              )
            )
          : null
      )
    );

    /* 팀원별 */
    const visibleRows = showEmptyMembers ? rows : rows.filter((row) => row.records.length);
    const emptyCount = rows.filter((row) => !row.records.length).length;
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
              el(
                "button",
                {
                  class: `settle-row ${filterUid === row.member.uid ? "is-active" : ""}`,
                  type: "button",
                  onclick: () => {
                    filterUid = filterUid === row.member.uid ? "all" : row.member.uid;
                    draw();
                  },
                },
                el(
                  "div",
                  { class: "settle-row__name" },
                  el("strong", {}, row.member.name),
                  row.member.role === "admin" ? el("span", { class: "pill pill--admin" }, "관리자") : null,
                  row.open ? el("span", { class: "pill pill--soon" }, "근무중") : null
                ),
                el(
                  "div",
                  { class: "settle-row__figures" },
                  el("span", { class: "settle-row__gongsu" }, `${calc.fmtGongsu(row.totalGongsu)}공수`),
                  el("span", { class: "settle-row__days" }, `${row.days}일`),
                  seesWage() ? el("strong", { class: "settle-row__pay" }, calc.fmtWon(row.pay)) : null
                ),
                seesWage()
                  ? el("span", { class: "settle-row__hint" }, `일당 ${calc.fmtWon(row.member.dailyWage || DEFAULT_WAGE)}`)
                  : null
              )
            ),
            el("p", { class: "muted small" }, "팀원을 누르면 아래 기록 목록이 그 팀원만 표시됩니다."),
            hiddenCountNote(emptyCount)
          )
        : ui.emptyBlock(icons.users, "팀원이 없습니다", "‘팀원’ 탭에서 먼저 명단을 등록하세요.")
    );

    /* 기록 목록 */
    const filtered = filterUid === "all" ? records : records.filter((r) => r.uid === filterUid);
    const memberName = (record) =>
      ctx.members.find((m) => m.uid === record.uid)?.name || record.memberName || "(이름 없음)";
    recordCard.replaceChildren(
      el(
        "div",
        { class: "card__head" },
        el("h3", { class: "card__title" }, filterUid === "all" ? "전체 기록" : `${memberName({ uid: filterUid })} 기록`),
        el("span", { class: "muted small" }, `${filtered.length}건`)
      ),
      filtered.length
        ? el(
            "div",
            { class: "record-list" },
            filtered.map((record) =>
              el(
                "div",
                { class: "record-row record-row--admin" },
                el(
                  "button",
                  { class: "record-row__tap", type: "button", onclick: () => openEditRecord(record) },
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
                    el("span", { class: "record-row__time" }, `${calc.timeHM(record.checkIn)} – ${record.checkOut ? calc.timeHM(record.checkOut) : "근무 중"}`)
                  ),
                  el("span", { class: "badge" }, `${calc.fmtGongsu(record.gongsu)}공수`)
                ),
                seesWage()
                  ? el("span", { class: "record-row__lock", title: "수정/삭제", onclick: () => openRecordMenu(record) }, "⋯")
                  : null
              )
            )
          )
        : ui.emptyBlock(icons.calendar, "이 달 기록이 없습니다")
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
    ui.openModal({
      title: "기록 관리",
      subtitle: `${calc.koDate(record.checkIn)} · ${record.siteName || "현장 미지정"}`,
      body: el("p", { class: "modal__text" }, "이 기록을 수정하거나 삭제할 수 있습니다."),
      actions: [
        { label: "닫기", kind: "ghost" },
        { label: "수정", kind: "primary", onClick: (api) => { api.close(); openEditRecord(record); } },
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
    const body = el("div", {});
    body.innerHTML = `
      <div class="field-grid">
        <label class="field">
          <span class="field__label">날짜</span>
          <input class="field__input" name="date" type="date" value="${record.date || calc.dayKey(record.checkIn)}" />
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
            <option value="">현장 미지정</option>
            ${ctx.sites
              .map((site) => `<option value="${esc(site.id)}" ${record.siteId === site.id ? "selected" : ""}>${esc(site.name)}</option>`)
              .join("")}
          </select>
        </label>
        <label class="field field--full">
          <span class="field__label">메모</span>
          <textarea class="field__input field__input--area" name="memo" rows="2">${esc(record.memo || "")}</textarea>
        </label>
      </div>
      <div class="preview-box" id="edit-preview"></div>
      <p class="muted small">퇴근 시각이 출근 시각보다 빠르면 다음 날로 처리합니다(철야). 수정 이력이 기록에 남습니다.</p>
    `;

    const updatePreview = () => {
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
        ${times.overnight ? '<p class="muted small">퇴근이 다음 날로 처리되었습니다.</p>' : ""}`;
    };
    body.querySelectorAll("input, select, textarea").forEach((field) => field.addEventListener("change", updatePreview));
    updatePreview();

    ui.openModal({
      title: "출퇴근 기록 수정",
      subtitle: "관리자 수정 — 수정 이력이 남습니다.",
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
            const site = ctx.sites.find((s) => s.id === values.siteId) || null;
            try {
              await data.updateRecord(
                record,
                {
                  checkIn: times.checkIn,
                  checkOut: times.checkOut,
                  date: values.date,
                  siteId: values.siteId || "",
                  siteName: site?.name || "",
                  memo: values.memo,
                },
                ctx.profile.name
              );
              toast("기록을 수정했습니다.");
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
      records = await data.listMonthRecords(month);
      draw();
    } catch (error) {
      toast(data.errorMessage(error), "error");
    }
  }

  function exportSettlement() {
    const wageColumns = seesWage();
    const rows = [
      wageColumns
        ? ["이름", "권한", "출근일수", "총공수", "일당", "예상급여", "비고"]
        : ["이름", "권한", "출근일수", "총공수", "비고"],
    ];
    for (const row of memberRows()) {
      const line = [
        row.member.name,
        row.member.role === "admin" ? "관리자" : "팀원",
        row.days,
        calc.fmtGongsu(row.totalGongsu),
      ];
      /* 일당·예상급여는 관리자만 내려받습니다. */
      if (wageColumns) line.push(row.member.dailyWage || DEFAULT_WAGE, row.pay);
      line.push(row.orphan ? "팀원 목록에 없는 기록" : "");
      rows.push(line);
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
