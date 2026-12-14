/* =========================================================================
   화면: 내 기록 · 월별 달력 (본인 기록만)
   ========================================================================= */

import * as data from "../lib/data.js";
import * as calc from "../lib/calc.js";
import * as ui from "../lib/ui.js";
import { renderTimelineCard } from "./attendance.js";

const { el, icons, toast } = ui;

export async function renderRecords(root, ctx) {
  const token = root.dataset.token;
  const alive = () => root.dataset.token === token && document.body.contains(root);

  root.replaceChildren(ui.loadingBlock("기록을 불러오는 중…"));

  let records = [];
  let loadError = "";
  try {
    records = await data.listMyRecords(ctx.profile.uid);
  } catch (error) {
    loadError = data.errorMessage(error);
  }
  if (!alive()) return;

  let month = ctx.state.month || calc.thisMonthKey();

  const header = el(
    "div",
    { class: "section-head" },
    el("div", {}, el("h2", { class: "screen-title" }, "내 기록"), el("p", { class: "screen-sub" }, `${ctx.profile.name} · 일당 ${calc.fmtWon(ctx.profile.dailyWage)}`)),
    el("button", { class: "icon-btn icon-btn--outline", type: "button", title: "새로고침", html: "⟳", onclick: () => ctx.refresh() })
  );

  const monthBar = el(
    "div",
    { class: "month-bar" },
    el("button", { class: "icon-btn icon-btn--outline", type: "button", "aria-label": "이전 달", html: "‹", onclick: () => shift(-1) }),
    el("button", { class: "month-label", type: "button", onclick: () => pickMonth() }, calc.monthLabel(month)),
    el("button", { class: "icon-btn icon-btn--outline", type: "button", "aria-label": "다음 달", html: "›", onclick: () => shift(1) })
  );

  const summary = el("section", { class: "card summary-card" });
  const calendarCard = el("section", { class: "card" });
  const listCard = el("section", { class: "card" });
  const footerNote = el("p", { class: "footnote" }, "공수는 08:00~17:00(점심 12:00~13:00 제외) 1공수, 17:00 이후는 시간당 0.125공수로 계산됩니다.");

  root.replaceChildren(header, monthBar, summary, calendarCard, listCard, footerNote);
  if (loadError) root.prepend(el("div", { class: "inline-error" }, loadError));

  draw();

  function shift(delta) {
    month = calc.shiftMonth(month, delta);
    ctx.setMonth(month);
    draw();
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
            if (input.value) {
              month = input.value;
              ctx.setMonth(month);
              draw();
            }
          },
        },
      ],
    });
  }

  function monthRecords() {
    return records
      .filter((r) => (r.date || "").startsWith(month))
      .sort((a, b) => (a.checkIn?.getTime() || 0) - (b.checkIn?.getTime() || 0));
  }

  function draw() {
    monthBar.children[1].textContent = calc.monthLabel(month);
    const list = monthRecords();
    const totalGongsu = list.reduce((sum, r) => sum + (r.checkOut ? r.gongsu : 0), 0);
    const expectedPay = Math.round(totalGongsu * (ctx.profile.dailyWage || 300000));
    const workingDays = list.filter((r) => r.checkIn).length;
    const overtimeMin = list.reduce((sum, r) => sum + (r.checkIn && r.checkOut ? calc.splitWork(r.checkIn, r.checkOut).overtime : 0), 0);

    summary.replaceChildren(
      el(
        "div",
        { class: "summary-grid summary-grid--three" },
        el(
          "div",
          { class: "summary-grid__item summary-grid__item--main" },
          el("span", { class: "summary-grid__label" }, "총 공수"),
          el("div", { class: "summary-grid__value" }, el("strong", {}, calc.fmtGongsu(totalGongsu)), el("span", { class: "unit" }, "공수"))
        ),
        el(
          "div",
          { class: "summary-grid__item" },
          el("span", { class: "summary-grid__label" }, "출근 일수"),
          el("div", { class: "summary-grid__value" }, el("strong", {}, String(workingDays)), el("span", { class: "unit" }, "일"))
        ),
        el(
          "div",
          { class: "summary-grid__item" },
          el("span", { class: "summary-grid__label" }, "연장 시간"),
          el("div", { class: "summary-grid__value" }, el("strong", {}, `${Math.floor(overtimeMin / 60)}시간 ${overtimeMin % 60}분`))
        ),
        el(
          "div",
          { class: "summary-grid__item summary-grid__item--pay" },
          el("span", { class: "summary-grid__label" }, "예상 급여"),
          el(
            "div",
            { class: "summary-grid__value" },
            el("strong", {}, expectedPay.toLocaleString("ko-KR")),
            el("span", { class: "unit" }, "원")
          )
        )
      )
    );

    /* 달력 */
    const byDate = new Map();
    for (const record of list) {
      if (!byDate.has(record.date)) byDate.set(record.date, []);
      byDate.get(record.date).push(record);
    }
    const cells = calc.calendarCells(month);
    const grid = el(
      "div",
      { class: "calendar" },
      ["일", "월", "화", "수", "목", "금", "토"].map((dow, index) =>
        el("div", { class: `calendar__dow ${index === 0 ? "is-sun" : index === 6 ? "is-sat" : ""}` }, dow)
      ),
      cells.map((cell) => {
        if (!cell) return el("div", { class: "calendar__cell is-empty" });
        const dayRecords = byDate.get(cell.key) || [];
        const gongsu = dayRecords.reduce((sum, r) => sum + (r.checkOut ? r.gongsu : 0), 0);
        const working = dayRecords.some((r) => r.checkIn && !r.checkOut);
        const classes = ["calendar__cell"];
        if (cell.dow === 0) classes.push("is-sun");
        if (cell.dow === 6) classes.push("is-sat");
        if (cell.isToday) classes.push("is-today");
        if (dayRecords.length) classes.push("has-record");
        const button = el(
          "button",
          { class: classes.join(" "), type: "button", "aria-label": `${cell.day}일${dayRecords.length ? `, 공수 ${calc.fmtGongsu(gongsu)}` : ""}` },
          el("span", { class: "calendar__day" }, String(cell.day)),
          working
            ? el("span", { class: "calendar__badge calendar__badge--live" }, "근무중")
            : gongsu > 0
              ? el("span", { class: "calendar__badge" }, calc.fmtGongsu(gongsu))
              : dayRecords.length
                ? el("span", { class: "calendar__dot" })
                : null
        );
        if (dayRecords.length) button.addEventListener("click", () => openDayDetail(dayRecords, cell.key));
        return button;
      })
    );
    calendarCard.replaceChildren(el("h3", { class: "card__title" }, "월별 출근 달력"), grid, el("p", { class: "calendar-legend" }, "숫자는 그날의 공수입니다."));

    /* 목록 */
    if (!list.length) {
      listCard.replaceChildren(
        el("h3", { class: "card__title" }, "기록 목록"),
        ui.emptyBlock(icons.calendar, "이 달에는 기록이 없습니다", "출근하면 자동으로 쌓입니다.")
      );
      return;
    }
    const rows = [...list].reverse().map((record) =>
      el(
        "button",
        { class: "record-row", type: "button", onclick: () => openDayDetail([record], record.date) },
        el(
          "div",
          { class: "record-row__date" },
          el("strong", {}, `${Number(record.date.slice(8, 10))}일`),
          el("span", {}, weekdayLabel(record.date))
        ),
        el(
          "div",
          { class: "record-row__main" },
          el("span", { class: "record-row__site" }, record.siteName || "현장 미지정"),
          el("span", { class: "record-row__time" }, `${calc.timeHM(record.checkIn)} – ${record.checkOut ? calc.timeHM(record.checkOut) : "근무 중"}`)
        ),
        el("span", { class: "badge" }, `${calc.fmtGongsu(record.gongsu)}공수`)
      )
    );
    listCard.replaceChildren(
      el("div", { class: "card__head" }, el("h3", { class: "card__title" }, "기록 목록"), el("button", { class: "text-btn", type: "button", onclick: exportCsv }, "CSV")),
      el("div", { class: "record-list" }, rows)
    );
  }

  function openDayDetail(dayRecords, dateKey) {
    const body = el("div", {});
    let total = 0;
    for (const record of dayRecords) {
      total += record.checkOut ? record.gongsu : 0;
      body.append(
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
            kvLine("출근", `${calc.timeHM(record.checkIn)}${record.checkInCoords?.distance != null ? ` · 현장에서 ${calc.fmtDistance(record.checkInCoords.distance)}` : ""}`),
            kvLine("퇴근", record.checkOut ? `${calc.timeHM(record.checkOut)}${record.checkOutCoords?.distance != null ? ` · 현장에서 ${calc.fmtDistance(record.checkOutCoords.distance)}` : ""}` : "기록 전"),
            record.editLog?.length ? kvLine("수정 이력", `${record.editLog.filter((l) => l.action === "edit").length}회`) : null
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
                    ? el("a", { class: "text-btn", href: calc.kakaoMapLink(move.lat, move.lng, move.label), target: "_blank", rel: "noopener" }, "지도")
                    : null
                )
              )
            )
          )
        );
      }
      body.append(renderTimelineCard(record, ctx.sites, "이동 동선"));
    }
    ui.openModal({
      title: calc.koDate(dayRecords[0]?.checkIn || dateKey),
      subtitle: `합계 ${calc.fmtGongsu(total)}공수`,
      body,
      actions: [{ label: "닫기", kind: "ghost" }],
    });
  }

  function exportCsv() {
    const list = monthRecords();
    const rows = [["날짜", "요일", "현장", "출근", "퇴근", "공수", "메모"]];
    for (const r of list) {
      rows.push([
        r.date,
        weekdayLabel(r.date),
        r.siteName,
        calc.timeHM(r.checkIn),
        r.checkOut ? calc.timeHM(r.checkOut) : "",
        calc.fmtGongsu(r.gongsu),
        r.memo || "",
      ]);
    }
    ui.downloadText(`출석부_${ctx.profile.name}_${month}.csv`, ui.toCsv(rows));
    toast("CSV 파일을 내려받았습니다.");
  }
}

function kvLine(label, value) {
  return el("div", { class: "kv__row" }, el("dt", {}, label), el("dd", {}, value));
}

function weekdayLabel(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return ["일", "월", "화", "수", "목", "금", "토"][dow] || "";
}
