/* =========================================================================
   화면: 일정 · 월별 달력 + 날짜별 세부 내역
   - 관리자: 팀 전체 기록 (모든 팀원), 팀원: 본인 기록만 (보안 규칙상 읽을 수 있는 범위)
   - 달력에서 날짜를 누르면 그날 누가·어디서·몇 시에 일했는지 아래에 바로 보여 줍니다.
   ========================================================================= */

import * as data from "../lib/data.js";
import * as calc from "../lib/calc.js";
import * as ui from "../lib/ui.js";
import { renderTimelineCard } from "./attendance.js";
import { openRecordEditor } from "./record-edit.js";
import { canEditRecord, ledSites } from "../lib/permissions.js";

const { el, icons, toast } = ui;
const DOW_LABEL = ["일", "월", "화", "수", "목", "금", "토"];

const byCheckIn = (a, b) => {
  const at = a.checkIn ? a.checkIn.getTime() : 0;
  const bt = b.checkIn ? b.checkIn.getTime() : 0;
  return at - bt || String(a.date || "").localeCompare(String(b.date || ""));
};

const fmtMinutes = (minutes) => {
  const mins = Math.max(0, Math.round(Number(minutes) || 0));
  return `${Math.floor(mins / 60)}시간 ${String(mins % 60).padStart(2, "0")}분`;
};

export async function renderRecords(root, ctx) {
  const token = root.dataset.token;
  const alive = () => root.dataset.token === token && document.body.contains(root);

  root.replaceChildren(ui.loadingBlock("일정을 불러오는 중…"));

  /* 현장 팀장(일반 팀원 포함)은 자신이 팀장인 현장의 기록도 함께 보고 고칠 수 있습니다. */
  if (!(ctx.sites || []).length) await ctx.reloadSites().catch(() => {});
  if (!alive()) return;
  const led = ledSites(ctx);
  const isSiteLeaderView = !ctx.isAdmin && led.length > 0;
  const teamView = Boolean(ctx.isAdmin) || isSiteLeaderView;

  let month = ctx.state.month || calc.thisMonthKey();
  let monthRecords = []; // 이 달 기록 (관리자: 팀 전체 / 현장 팀장: 내 기록 + 내가 팀장인 현장 기록)
  let selectedDate = "";
  let loadError = "";

  const cache = new Map(); // 'YYYY-MM' → 기록 배열
  let myAll = null; // 팀원: 본인 전체 기록(한 번만 읽음)
  let leaderAll = null; // 현장 팀장: 내가 팀장인 현장 전체 기록(한 번만 읽음)
  let leaderLoadError = "";

  /** 해당 월 기록 불러오기 — 관리자는 전체, 팀원은 본인 것, 현장 팀장은 본인 + 자기 현장 기록 */
  async function loadMonth(monthKey) {
    if (cache.has(monthKey)) return cache.get(monthKey);
    let list;
    if (ctx.isAdmin) {
      list = await data.listMonthRecords(monthKey);
    } else if (isSiteLeaderView) {
      if (!myAll) myAll = await data.listMyRecords(ctx.profile.uid);
      if (!leaderAll) {
        try {
          leaderAll = await data.listLeaderRecords(led.map((site) => site.id));
          leaderLoadError = "";
        } catch (error) {
          leaderAll = [];
          leaderLoadError = data.errorMessage(error);
        }
      }
      const byId = new Map();
      for (const record of [...myAll, ...leaderAll]) {
        if (record.id) byId.set(record.id, record);
      }
      list = [...byId.values()];
    } else {
      if (!myAll) myAll = await data.listMyRecords(ctx.profile.uid);
      list = myAll.filter((record) => (record.date || "").startsWith(monthKey));
    }
    list = list
      .filter((record) => (record.date || "").startsWith(monthKey))
      .filter((record) => record.checkIn || record.checkOut)
      .sort(byCheckIn);
    cache.set(monthKey, list);
    return list;
  }

  try {
    // 관리자는 팀원 이름을 users 문서에서 먼저 맞춰 둡니다(없으면 기록에 저장된 이름 사용).
    if (teamView) await ctx.reloadMembers().catch(() => {});
    monthRecords = await loadMonth(month);
  } catch (error) {
    loadError = data.errorMessage(error);
  }
  if (!alive()) return;
  if (leaderLoadError) {
    loadError = `${leaderLoadError} — 내가 팀장인 현장 기록을 불러오지 못해 내 기록만 보입니다.`;
  }

  selectedDate = defaultDate(monthRecords, month);

  const header = el(
    "div",
    { class: "section-head" },
    el(
      "div",
      {},
      el("h2", { class: "screen-title" }, "일정"),
      el(
        "p",
        { class: "screen-sub" },
        teamView
          ? ctx.isAdmin
            ? `팀 전체 일정 · ${ctx.profile.name} 관리자`
            : `${ctx.profile.name} 현장 팀장 · 팀장 현장 ${led.length}곳`
          : `${ctx.profile.name} · 일당 ${calc.fmtWon(ctx.profile.dailyWage)}`
      )
    ),
    el("button", { class: "icon-btn icon-btn--outline", type: "button", title: "새로고침", html: "⟳", onclick: () => ctx.refresh() })
  );

  const monthBar = el(
    "div",
    { class: "month-bar" },
    el("button", { class: "icon-btn icon-btn--outline month-step", type: "button", "aria-label": "이전 달", html: icons.chevronLeft, onclick: () => shift(-1) }),
    el("button", { class: "month-label", type: "button", onclick: () => pickMonth() }, calc.monthLabel(month)),
    el("button", { class: "icon-btn icon-btn--outline month-step", type: "button", "aria-label": "다음 달", html: icons.chevronRight, onclick: () => shift(1) })
  );

  const summary = el("section", { class: "card summary-card" });
  const calendarCard = el("section", { class: "card" });
  const detailCard = el("section", { class: "card" });
  const footerNote = el(
    "p",
    { class: "footnote" },
    teamView
      ? "칸의 숫자는 그날 일한 사람 수입니다. 날짜를 누르면 누가 어디서 일했는지 아래에 나옵니다."
      : "칸의 숫자는 그날의 공수입니다. 날짜를 누르면 그날 세부 내역이 아래에 나옵니다."
  );

  root.replaceChildren(header, monthBar, summary, calendarCard, detailCard, footerNote);
  if (loadError) root.prepend(el("div", { class: "inline-error" }, loadError));

  drawAll();

  /* ---------------- 달 이동 ---------------- */

  async function shift(delta) {
    month = calc.shiftMonth(month, delta);
    ctx.setMonth(month);
    monthBar.children[1].textContent = calc.monthLabel(month);
    calendarCard.replaceChildren(ui.loadingBlock("불러오는 중…"));
    detailCard.replaceChildren();
    try {
      monthRecords = await loadMonth(month);
      loadError = "";
    } catch (error) {
      monthRecords = [];
      loadError = data.errorMessage(error);
      toast(loadError, "error");
    }
    if (!alive()) return;
    selectedDate = defaultDate(monthRecords, month);
    drawAll();
  }

  function pickMonth() {
    const input = el("input", { type: "month", class: "field__input", value: month });
    ui.openModal({
      title: "월 선택",
      body: el("label", { class: "field" }, el("span", { class: "field__label" }, "조회할 월"), input),
      actions: [
        { label: "취소", kind: "ghost" },
        {
          label: "보기",
          kind: "primary",
          onClick: () => {
            if (!input.value || input.value === month) return undefined;
            const [ty, tm] = month.split("-").map(Number);
            const [ny, nm] = input.value.split("-").map(Number);
            const delta = (ny - ty) * 12 + (nm - tm);
            if (delta) shift(delta);
            return undefined;
          },
        },
      ],
    });
  }

  /* ---------------- 그리기 ---------------- */

  function drawAll() {
    drawSummary();
    drawCalendar();
    drawDetail();
  }

  function myMonthRecords() {
    return teamView ? monthRecords.filter((record) => record.uid === ctx.profile.uid) : monthRecords;
  }

  function drawSummary() {
    const teamGongsu = monthRecords.reduce((sum, record) => sum + (record.checkOut ? record.gongsu : 0), 0);
    const workDays = new Set(monthRecords.map((record) => record.date).filter(Boolean)).size;
    const people = new Set(monthRecords.map((record) => record.uid || record.memberName).filter(Boolean)).size;

    const mine = myMonthRecords();
    const myGongsu = mine.reduce((sum, record) => sum + (record.checkOut ? record.gongsu : 0), 0);
    const myOvertime = mine.reduce(
      (sum, record) => sum + (record.checkIn && record.checkOut ? calc.splitWork(record.checkIn, record.checkOut).overtime : 0),
      0
    );
    const expectedPay = Math.round(myGongsu * (ctx.profile.dailyWage || 300000));

    const items = [
      summaryItem("총 공수", calc.fmtGongsu(teamGongsu), "공수", "summary-grid__item--main"),
      summaryItem(
        teamView ? "출근한 날" : "출근 일수",
        String(teamView ? workDays : new Set(mine.filter((record) => record.checkIn).map((record) => record.date)).size),
        "일"
      ),
      teamView
        ? summaryItem("참여 인원", String(people), "명")
        : summaryItem("연장 시간", `${Math.floor(myOvertime / 60)}시간 ${myOvertime % 60}분`, "", "summary-grid__item--text"),
    ];

    summary.replaceChildren(
      el("div", { class: "summary-grid summary-grid--three" }, items),
      el(
        "div",
        { class: "summary-grid summary-grid--three" },
        el(
          "div",
          { class: "summary-grid__item summary-grid__item--pay" },
          el("span", { class: "summary-grid__label" }, `내 예상 급여 (내 ${calc.fmtGongsu(myGongsu)}공수)`),
          el(
            "div",
            { class: "summary-grid__value" },
            el("strong", {}, expectedPay.toLocaleString("ko-KR")),
            el("span", { class: "unit" }, "원")
          )
        )
      )
    );
  }

  function summaryItem(label, value, unit, extraClass = "") {
    return el(
      "div",
      { class: `summary-grid__item ${extraClass}`.trim() },
      el("span", { class: "summary-grid__label" }, label),
      el("div", { class: "summary-grid__value" }, el("strong", {}, value), unit ? el("span", { class: "unit" }, unit) : null)
    );
  }

  function drawCalendar() {
    const byDate = new Map();
    for (const record of monthRecords) {
      if (!record.date) continue;
      if (!byDate.has(record.date)) byDate.set(record.date, []);
      byDate.get(record.date).push(record);
    }

    const cells = calc.calendarCells(month);
    const grid = el(
      "div",
      { class: "calendar" },
      DOW_LABEL.map((dow, index) =>
        el("div", { class: `calendar__dow ${index === 0 ? "is-sun" : index === 6 ? "is-sat" : ""}` }, dow)
      ),
      cells.map((cell) => {
        if (!cell) return el("div", { class: "calendar__cell is-empty" });
        const dayRecords = byDate.get(cell.key) || [];
        const gongsu = dayRecords.reduce((sum, record) => sum + (record.checkOut ? record.gongsu : 0), 0);
        const people = new Set(dayRecords.map((record) => record.uid || record.memberName)).size;
        const working = dayRecords.some((record) => record.checkIn && !record.checkOut);
        const selected = cell.key === selectedDate;

        const classes = ["calendar__cell"];
        if (cell.dow === 0) classes.push("is-sun");
        if (cell.dow === 6) classes.push("is-sat");
        if (cell.isToday) classes.push("is-today");
        if (dayRecords.length) classes.push("has-record");
        if (selected) classes.push("is-selected");

        // 관리자: 그날 일한 사람 수 / 팀원: 그날 공수 (근무 중이면 표시를 바꿉니다)
        const badgeText = dayRecords.length
          ? teamView
            ? `${people}명`
            : working
              ? "근무중"
              : calc.fmtGongsu(gongsu)
          : "";
        const label = `${cell.day}일 ${DOW_LABEL[cell.dow]}요일${
          dayRecords.length ? `, ${teamView ? `${people}명 출근` : `공수 ${calc.fmtGongsu(gongsu)}`}` : ", 기록 없음"
        }`;

        return el(
          "button",
          {
            class: classes.join(" "),
            type: "button",
            "aria-label": label,
            "aria-pressed": selected ? "true" : "false",
            onclick: () => selectDate(cell.key),
          },
          el("span", { class: "calendar__day" }, String(cell.day)),
          badgeText
            ? el("span", { class: `calendar__badge ${working ? "calendar__badge--live" : ""}` }, badgeText)
            : dayRecords.length
              ? el("span", { class: "calendar__dot" })
              : null
        );
      })
    );

    calendarCard.replaceChildren(
      el(
        "div",
        { class: "card__head" },
        el("h3", { class: "card__title" }, teamView ? "팀 출근 달력" : "월별 출근 달력"),
        el("button", { class: "text-btn", type: "button", onclick: exportCsv }, "CSV")
      ),
      grid,
      el(
        "p",
        { class: "calendar-legend" },
        selectedDate
          ? `선택한 날: ${dateLabel(selectedDate)}`
          : ""
      )
    );
  }

  function selectDate(dateKey) {
    selectedDate = dateKey;
    drawCalendar();
    drawDetail();
  }

  function drawDetail() {
    const list = monthRecords.filter((record) => record.date === selectedDate).sort(byCheckIn);
    const total = list.reduce((sum, record) => sum + (record.checkOut ? record.gongsu : 0), 0);
    const people = new Set(list.map((record) => record.uid || record.memberName)).size;

    const head = el(
      "div",
      { class: "card__head" },
      el(
        "div",
        {},
        el("h3", { class: "card__title" }, `${dateLabel(selectedDate)} 세부 내역`),
        el(
          "p",
          { class: "screen-sub" },
          list.length ? `${teamView ? `${people}명 · ` : ""}합계 ${calc.fmtGongsu(total)}공수` : "기록 없음"
        )
      ),
      list.length ? el("span", { class: "badge" }, `${list.length}건`) : null
    );

    if (!list.length) {
      detailCard.replaceChildren(
        head,
        ui.emptyBlock(icons.calendar, "이 날은 출근 기록이 없어요", "달력에서 다른 날짜를 눌러 확인해 보세요.")
      );
      return;
    }

    detailCard.replaceChildren(head, el("div", { class: "day-list" }, list.map(dayItem)));
  }

  function dayItem(record) {
    const name = memberName(record);
    const isMe = Boolean(record.uid) && record.uid === ctx.profile.uid;
    const working = Boolean(record.checkIn) && !record.checkOut;
    const split = record.checkIn && record.checkOut ? calc.splitWork(record.checkIn, record.checkOut) : null;
    const moves = Array.isArray(record.moves) ? record.moves : [];

    return el(
      "article",
      { class: "day-item" },
      el(
        "div",
        { class: "day-item__head" },
        el("span", { class: "avatar avatar--sm", "aria-hidden": "true" }, (name || "?").slice(0, 1)),
        el(
          "div",
          { class: "day-item__id" },
          el("strong", {}, name, isMe ? el("span", { class: "muted small" }, " (나)") : null),
          el("span", { class: "day-item__site" }, record.siteName || "현장 미지정")
        ),
        el("span", { class: `badge ${working ? "badge--live" : ""}` }, working ? "근무 중" : `${calc.fmtGongsu(record.gongsu)}공수`)
      ),
      el(
        "dl",
        { class: "kv" },
        kvLine("출근", record.checkIn ? `${calc.timeHM(record.checkIn)}${distanceSuffix(record.checkInCoords)}` : "기록 없음"),
        kvLine("퇴근", record.checkOut ? `${calc.timeHM(record.checkOut)}${distanceSuffix(record.checkOutCoords)}${offSiteSuffix(record)}` : "기록 전"),
        working
          ? kvLine("근무", `${calc.fmtElapsed(record.checkIn)} (진행 중)`)
          : kvLine("근무", split ? fmtMinutes(split.totalMinutes) : "-"),
        moves.length ? kvLine("이동·경유지", `${moves.length}곳`) : null,
        record.earlyLeave && record.checkOut ? kvLine("조퇴", record.earlyLeaveReason || "조퇴") : null,
        record.memo ? kvLine("메모", record.memo) : null
      ),
      moves.length
        ? el(
            "p",
            { class: "day-item__moves" },
            moves
              .filter((move) => move.at)
              .map((move) => `${calc.timeHM(move.at)} ${move.label}`)
              .join(" · ")
          )
        : null,
      el(
        "div",
        { class: "day-item__actions" },
        canEditRecord(ctx, record)
          ? el("button", { class: "text-btn text-btn--edit", type: "button", onclick: () => openEditRecord(record) }, "기록 수정")
          : null,
        el("button", { class: "text-btn", type: "button", onclick: () => openRecordDetail(record) }, "동선 · 자세히")
      )
    );
  }

  function openRecordDetail(record) {
    const name = memberName(record);
    const body = el(
      "div",
      {},
      el(
        "div",
        { class: "detail-block" },
        el(
          "div",
          { class: "detail-block__head" },
          el("strong", {}, record.siteName || "현장 미지정"),
          el("span", { class: "badge" }, record.checkOut ? `${calc.fmtGongsu(record.gongsu)}공수` : "근무 중")
        ),
        el(
          "dl",
          { class: "kv" },
          kvLine("팀원", name),
          kvLine("출근", record.checkIn ? `${calc.timeHM(record.checkIn)}${distanceSuffix(record.checkInCoords)}` : "기록 없음"),
          kvLine("퇴근", record.checkOut ? `${calc.timeHM(record.checkOut)}${distanceSuffix(record.checkOutCoords)}${offSiteSuffix(record)}` : "기록 전"),
          record.offSite && record.checkOut ? kvLine("거리 외 퇴근", "6시 이후 현장 반경 밖에서 기록됨 · 공수·정산은 동일") : null,
          record.earlyLeave && record.checkOut ? kvLine("조퇴 사유", record.earlyLeaveReason || "조퇴") : null,
          record.editLog?.length ? kvLine("수정 이력", `${record.editLog.filter((log) => log.action === "edit").length}회`) : null,
          record.memo ? kvLine("메모", record.memo) : null
        )
      )
    );

    if (record.moves?.length) {
      body.append(
        el(
          "div",
          { class: "detail-block" },
          el("strong", {}, "경유지"),
          el(
            "ul",
            { class: "simple-list" },
            record.moves.map((move) =>
              el(
                "li",
                {},
                el("span", { class: "simple-list__date" }, calc.timeHM(move.at)),
                el("span", { class: "simple-list__main" }, `${move.label}${move.note ? ` · ${move.note}` : ""}`),
                move.lat != null
                  ? el(
                      "a",
                      { class: "text-btn", href: calc.kakaoMapLink(move.lat, move.lng, move.label), target: "_blank", rel: "noopener" },
                      "지도"
                    )
                  : null
              )
            )
          )
        )
      );
    }

    body.append(renderTimelineCard(record, ctx.sites, "이동 동선"));

    ui.openModal({
      title: `${name} · ${record.siteName || "현장 미지정"}`,
      subtitle: dateLabel(record.date || selectedDate),
      body,
      actions: [
        ...(canEditRecord(ctx, record)
          ? [{ label: "기록 수정", kind: "primary", onClick: (api) => { api.close(); openEditRecord(record); } }]
          : []),
        { label: "닫기", kind: "ghost" },
      ],
    });
  }

  /* 현장 팀장만: 기록 수정 시트 (저장 후 이 달 기록을 다시 불러와 달력·내역을 갱신) */
  function openEditRecord(record) {
    if (!canEditRecord(ctx, record)) {
      toast("이 현장의 팀장만 기록을 수정할 수 있습니다.", "error");
      return;
    }
    openRecordEditor({
      ctx,
      record,
      onSaved: async () => {
        cache.clear();
        myAll = null;
        leaderAll = null;
        try {
          monthRecords = await loadMonth(month);
          loadError = "";
        } catch (error) {
          loadError = data.errorMessage(error);
        }
        if (!alive()) return;
        drawAll();
      },
    });
  }

  function exportCsv() {
    const list = [...monthRecords].sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")) || byCheckIn(a, b));
    const head = teamView
      ? ["날짜", "요일", "이름", "현장", "출근", "퇴근", "공수", "메모"]
      : ["날짜", "요일", "현장", "출근", "퇴근", "공수", "메모"];
    const rows = [head];
    for (const record of list) {
      const base = [record.date || "", weekdayLabel(record.date), record.siteName || "", calc.timeHM(record.checkIn), record.checkOut ? calc.timeHM(record.checkOut) : "", calc.fmtGongsu(record.gongsu), record.memo || ""];
      rows.push(teamView ? [base[0], base[1], memberName(record), ...base.slice(2)] : base);
    }
    ui.downloadText(`일정_${teamView ? "팀" : ctx.profile.name}_${month}.csv`, ui.toCsv(rows));
    toast("CSV 파일을 내려받았습니다.");
  }

  /* ---------------- 도우미 ---------------- */

  function memberName(record) {
    const found = (ctx.members || []).find((member) => member.uid === record.uid);
    return found?.name || record.memberName || "(이름 없음)";
  }
}

/* ---------------- 순수 함수 ---------------- */

/** 처음 열었을 때 보여 줄 날짜: 이번 달이면 오늘, 아니면 가장 최근 기록이 있는 날 */
function defaultDate(list, monthKey) {
  const today = calc.dayKey(new Date());
  if (today.startsWith(monthKey)) return today;
  const dates = [...new Set(list.map((record) => record.date).filter(Boolean))].sort();
  if (dates.length) return dates[dates.length - 1];
  return `${monthKey}-01`;
}

function dateLabel(dateKey) {
  if (!dateKey) return "-";
  const [y, m, d] = String(dateKey).split("-").map(Number);
  if (!y || !m || !d) return String(dateKey);
  return `${m}월 ${d}일 (${weekdayLabel(dateKey)})`;
}

function weekdayLabel(dateKey) {
  if (!dateKey) return "";
  const [y, m, d] = String(dateKey).split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return DOW_LABEL[dow] || "";
}

function distanceSuffix(coords) {
  return coords?.distance != null ? ` · 현장에서 ${calc.fmtDistance(coords.distance)}` : "";
}

/** 거리 외(6시 이후) 퇴근 표시 — 퇴근 시각 뒤에 작게 붙입니다. */
function offSiteSuffix(record) {
  return record.offSite && record.checkOut ? ` · ${calc.offSiteCheckoutLabel(record.checkOut)}` : "";
}

function kvLine(label, value) {
  return el("div", { class: "kv__row" }, el("dt", {}, label), el("dd", {}, value));
}
