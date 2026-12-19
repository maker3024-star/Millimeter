/* =========================================================================
   현장 정산서 양식 — 업체·소비자 전달용 (미리보기 · 텍스트 복사/공유 · PDF/인쇄)
   -------------------------------------------------------------------------
   - 정산 → 현장 상세 상단의 ‘정산서 양식’ 버튼으로 열립니다(관리자 전용).
   - 지금 고른 기간(현장 상세의 기간 시작일~종료일)과 그 현장의 기록·지출을 기준으로 만듭니다.
   - 외부로 나가는 문서라 내부 정산 정보는 넣지 않습니다:
       · 팀원 계좌번호 · 개인별 일당 단가 · ‘반장 수당’ 같은 내부 정산 명목
       · 승인 대기·거절된 지출 (승인된 지출만 포함)
   - 입금 계좌(하단 ‘입금 안내’ 한 줄):
       · 정산서를 열면 그 현장 팀장(leaderUid)의 계좌를 불러와 ‘은행명 계좌번호 (예금주)’로 자동 채웁니다.
       · 그 현장 팀장이 아니어도 ‘내 계좌’(현재 로그인한 관리자 계좌) 버튼으로 바꿔 넣을 수 있습니다.
       · 직접 수정하거나 ‘정산서에 입금 계좌 포함’ 체크를 끄면 정산서에서 빠집니다.
       · 오직 이 ‘입금 계좌’ 칸의 값 한 줄만 문서(미리보기 · 복사/공유 텍스트 · 인쇄/PDF)에 표시됩니다.
         다른 팀원들의 계좌번호는 절대 넣지 않습니다.
   - 양식 모드 두 가지:
       · 소비자용 — 간편 요약: 목공 인건비 · 식비 및 이동경비 · 부자재 및 기타잡비 · 총 합계
       · 업체용   — 위 요약 + 날짜별 출역 인원·공수·금액 + 지출 세부 내역(날짜·내용·금액, 승인분)
                    (출역자 이름은 옵션으로 포함 여부를 고를 수 있습니다 — 기본 숨김)
   - 단가 기준 두 가지 (모달을 열 때마다 기본 ‘평균 단가 30만 원’):
       · 평균 단가 30만 원 — 목공 인건비 = 총 공수 × AVG_LABOR_RATE(300,000원). 소비자·업체 청구 기본값.
       · 실제 단가         — 팀원별 (공수 × 연차별 실제 일당) 합 + 반장 수당 (v33까지의 계산 그대로).
       어느 기준이든 개인별 일당 금액·이름별 단가·반장 수당 명목은 문서에 표시하지 않고,
       업체용 날짜별 행에도 그날 합산 금액만 보여 줍니다.
   - 전달 방법 두 가지:
       · 복사하기 / 공유하기 — 카톡·문자에 붙여넣기 좋은 정돈된 텍스트
       · PDF / 인쇄 — #statement-print-root 로 문서를 인쇄용으로 따로 옮기고
                       @media print 에서 앱 화면·모달을 모두 숨겨 A4 문서로 인쇄·PDF 저장
   - 보내기 전 확인 단계 (v35):
       복사하기 / 공유하기 / PDF·인쇄를 누르면 바로 내보내지 않고, 지금 정산서의 단가 기준
       (평균 단가 30만 원 기준 · 총 공수 × 300,000원 / 실제 단가 기준 · 팀원별 실제 일당 합산)과
       목공 인건비·총 합계를 큰 글씨로 다시 보여 주는 확인 다이얼로그를 먼저 띄웁니다.
       ‘이 기준으로 보내기’를 눌러야 진행되고 ‘취소’하면 아무것도 내보내지 않습니다.
       실제 단가 기준일 때는 평균 단가와 금액이 다르다는 경고를 함께 보여 줍니다.
       확인 창은 열 때마다 저장된 값이 아니라 현재 고른 단가 기준·금액으로 새로 계산합니다.
   ========================================================================= */

import * as calc from "../lib/calc.js";
import * as ui from "../lib/ui.js";

const { el, toast } = ui;

/** 일당이 등록되지 않은 팀원의 계산 기준 — settle.js 와 같은 기본 일당(내부 계산용, 문서에는 표시 안 함) */
const DEFAULT_WAGE = 300000;

/**
 * 소비자·업체에게 내보내는 정산서의 ‘평균 단가’ 기준 — 1공수 = 300,000원 (고정 상수).
 * 팀원마다 연차별 실제 일당(dailyWage)이 달라도 외부 청구용 정산서는 이 평균 단가로
 * ‘총 공수 × AVG_LABOR_RATE’ 한 금액만 계산합니다. (내부 정산 settle.js 는 실제 일당 그대로)
 * 나중에 평균 단가를 바꾸려면 이 값 한 곳만 고치면 됩니다. (화면 설정 UI 없음)
 */
export const AVG_LABOR_RATE = 300000;

/** 정산서 단가 기준 — average(평균 단가 30만 원, 기본) / actual(팀원별 실제 단가) */
const RATE_BASIS = {
  average: "평균 단가 30만 원",
  actual: "실제 단가",
};

/** 평균 단가 기준 목공 인건비 — 총 공수 × AVG_LABOR_RATE */
export function averageLaborPay(gongsu) {
  return Math.round((Number(gongsu) || 0) * AVG_LABOR_RATE);
}

const MODE = {
  consumer: "소비자용",
  company: "업체용",
};

/** 보내기 전 확인 단계 — 보내기 방식별 문구 */
const EXPORT_KIND = {
  copy: "복사할 내용",
  share: "공유할 정산서",
  print: "PDF로 만들 정산서",
};

/** 확인 다이얼로그에 큰 글씨로 보여 줄 단가 기준 설명 — RATE_BASIS 뒤에 괄호로 붙습니다. */
function rateBasisDetail(basis) {
  return basis === "actual"
    ? "(팀원별 실제 일당 합산)"
    : `(총 공수 × ${calc.fmtWon(AVG_LABOR_RATE)})`;
}

const EXPENSE_GROUPS = [
  { id: "meal_travel", label: "식비 및 이동경비" },
  { id: "materials_misc", label: "부자재 및 기타잡비" },
];

/* ---------------- 표시 도우미 ---------------- */

/** '2026-12-01' → '12월 1일 (월)' */
function dayLabel(dateKey) {
  const key = String(dateKey || "").slice(0, 10);
  if (!key) return "";
  const label = calc.koDate(`${key}T00:00:00+09:00`);
  return label === "-" ? key : label;
}

/** 정산 기간 표시 — '2026년 12월 1일 ~ 19일' / '2026년 12월 1일' */
export function periodLabel(start, end) {
  const parse = (key) => String(key || "").split("-").map(Number);
  const [y1, m1, d1] = parse(start);
  const [y2, m2, d2] = parse(end);
  if (!y1 || !y2) return `${start || ""} ~ ${end || ""}`;
  if (start === end) return `${y1}년 ${m1}월 ${d1}일`;
  if (y1 === y2 && m1 === m2) return `${y1}년 ${m1}월 ${d1}일 ~ ${d2}일`;
  if (y1 === y2) return `${y1}년 ${m1}월 ${d1}일 ~ ${m2}월 ${d2}일`;
  return `${y1}년 ${m1}월 ${d1}일 ~ ${y2}년 ${m2}월 ${d2}일`;
}

/* ---------------- 입금 계좌 문구 ---------------- */

/** 사용자 계좌 정보를 '은행명 계좌번호 (예금주)' 문구로 — 계좌번호가 없으면 빈 문자열 */
export function accountTextOf(user) {
  const number = String(user?.accountNumber || "").trim();
  if (!number) return "";
  const bank = String(user?.bankName || "").trim();
  const holder = String(user?.accountHolder || "").trim();
  const base = bank ? `${bank} ${number}` : number;
  return holder ? `${base} (${holder})` : base;
}

/** 현장 팀장(leaderUid)의 계좌 문구 — 팀장 계좌가 등록되어 있지 않으면 빈 문자열 */
export function leaderAccountText(ctx, site) {
  if (!site) return "";
  const members = Array.isArray(ctx?.members) ? ctx.members : [];
  const uid = String(site.leaderUid || "").trim();
  let leader = uid ? members.find((member) => member && member.uid === uid) : null;
  /* 예전 현장 문서에는 leaderUid 없이 leaderName 만 있는 경우가 있어 이름으로 한 번 더 찾습니다. */
  if (!leader && !uid && site.leaderName) {
    leader = members.find((member) => member && member.name === site.leaderName) || null;
  }
  return accountTextOf(leader);
}

/* ---------------- 정산서 자료 계산 ---------------- */

/**
 * 정산서에 들어갈 금액·내역을 계산합니다.
 *  - 인건비: 단가 기준(rateBasis)에 따라 둘 중 하나
 *      · average(기본) — 총 공수 × AVG_LABOR_RATE(300,000원). 소비자·업체 청구용 평균 단가.
 *      · actual        — 팀원별 (공수 × 연차별 실제 일당) 합 + 반장 수당 (v33까지의 계산 그대로).
 *    어느 기준이든 개인별 일당·반장 수당 같은 내부 명목은 문서에 따로 나누지 않습니다.
 *  - 지출: 기간 안의 ‘승인된(approved)’ 지출만. 승인 대기(pending)·거절(rejected)은 넣지 않습니다.
 */
export function buildStatementData({
  ctx,
  site = null,
  siteName = "",
  month = "",
  start = "",
  end = "",
  records = [],
  expenses = [],
  now = new Date(),
  rateBasis = "average",
} = {}) {
  const members = Array.isArray(ctx?.members) ? ctx.members : [];
  const from = start || "";
  const to = end || start || "";
  const inPeriod = (dateKey) => Boolean(dateKey) && dateKey >= from && dateKey <= to;
  const basis = rateBasis === "actual" ? "actual" : "average";

  const nameOf = (record) =>
    members.find((m) => m.uid === record.uid)?.name || record.memberName || "(이름 없음)";
  const dateOf = (record) => record.date || calc.dayKey(record.checkIn);
  /** 팀원의 실제 일당 — 등록되지 않았으면 기본 일당. 개인 금액은 문서에 따로 표시하지 않습니다. */
  const wageOf = (record) => {
    const member = members.find((m) => m.uid === record.uid) || null;
    return Number(member?.dailyWage) || DEFAULT_WAGE;
  };

  /* 이 기간의 기록 — 출근 기록이 있는 것만, 공수는 퇴근까지 마친 기록만 셉니다. */
  const periodRecords = (Array.isArray(records) ? records : []).filter(
    (record) => record && record.checkIn && inPeriod(dateOf(record))
  );
  const closed = periodRecords.filter((record) => record.checkOut);

  const byWorker = new Map();
  for (const record of closed) {
    const key = record.uid || record.memberName || "?";
    if (!byWorker.has(key)) byWorker.set(key, { uid: record.uid || "", gongsu: 0 });
    byWorker.get(key).gongsu += Number(record.gongsu) || 0;
  }
  const gongsu = closed.reduce((sum, record) => sum + (Number(record.gongsu) || 0), 0);
  const personDays = closed.length;

  /* 평균 단가 기준 — 총 공수 × 300,000원 */
  const laborPayAverage = averageLaborPay(gongsu);

  /* 실제 단가 기준 — v33까지의 계산 그대로: 팀원별 (공수 × 실제 일당) 합 + 반장 수당 */
  let actualBasicPay = 0;
  for (const worker of byWorker.values()) {
    const member = members.find((m) => m.uid === worker.uid) || null;
    actualBasicPay += Math.round(worker.gongsu * (Number(member?.dailyWage) || DEFAULT_WAGE));
  }
  const leaderDays = closed.filter((record) => record.leaderWork).length;
  const laborPayActual = calc.payWithAllowance(actualBasicPay, leaderDays).totalPay;
  const laborPay = basis === "actual" ? laborPayActual : laborPayAverage;

  /* 날짜별 출역 — 날짜 오름차순. 날짜별 금액도 고른 단가 기준의 합산 금액만 계산합니다. */
  const dates = [...new Set(closed.map(dateOf).filter(Boolean))].sort();
  const daily = dates.map((dateKey) => {
    const rows = closed.filter((record) => dateOf(record) === dateKey);
    const dayGongsu = rows.reduce((sum, record) => sum + (Number(record.gongsu) || 0), 0);
    const dayAverage = averageLaborPay(dayGongsu);
    const dayLeaderDays = rows.filter((record) => record.leaderWork).length;
    const dayActual = Math.round(
      rows.reduce((sum, record) => sum + (Number(record.gongsu) || 0) * wageOf(record), 0) +
        calc.leaderAllowanceAmount(dayLeaderDays)
    );
    return {
      date: dateKey,
      label: dayLabel(dateKey),
      count: rows.length,
      gongsu: dayGongsu,
      names: [...new Set(rows.map(nameOf))],
      amountAverage: dayAverage,
      amountActual: dayActual,
      amount: basis === "actual" ? dayActual : dayAverage,
    };
  });

  /* 지출 — 승인된 것만, 기간 안에서 날짜 순. 지출한 사람 이름은 문서에 넣지 않습니다. */
  const approved = (Array.isArray(expenses) ? expenses : []).filter(
    (item) => item && item.status === "approved" && inPeriod(item.date)
  );
  const sortItems = (list) =>
    [...list].sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")));
  const toPublicItem = (item) => ({
    date: item.date,
    label: dayLabel(item.date),
    memo: String(item.memo || "").trim(),
    amount: Math.max(0, Math.round(Number(item.amount) || 0)),
  });
  const sumOf = (list) => list.reduce((sum, item) => sum + item.amount, 0);

  const mealItems = sortItems(approved.filter((item) => item.category !== "materials_misc")).map(toPublicItem);
  const materialsItems = sortItems(approved.filter((item) => item.category === "materials_misc")).map(toPublicItem);
  const mealTotal = sumOf(mealItems);
  const materialsTotal = sumOf(materialsItems);

  return {
    siteName: site?.name || siteName || "현장 미지정",
    address: String(site?.address || "").trim(),
    month: month || calc.thisMonthKey(),
    start: from,
    end: to,
    periodLabel: periodLabel(from, to),
    writtenLabel: calc.koDateFull(now),
    gongsu,
    personDays,
    workerCount: byWorker.size,
    rateBasis: basis,
    rateBasisLabel: RATE_BASIS[basis],
    laborPay,
    laborPayAverage,
    laborPayActual,
    mealTotal,
    materialsTotal,
    grandTotal: laborPay + mealTotal + materialsTotal,
    daily,
    expenseGroups: [
      { id: EXPENSE_GROUPS[0].id, label: EXPENSE_GROUPS[0].label, items: mealItems, total: mealTotal },
      { id: EXPENSE_GROUPS[1].id, label: EXPENSE_GROUPS[1].label, items: materialsItems, total: materialsTotal },
    ],
  };
}

/* ---------------- 텍스트 (복사 · 공유용) ---------------- */

/** 카톡·문자에 붙여넣기 좋은 정돈된 정산서 텍스트 */
export function buildStatementText(data, { mode = "consumer", includeNames = false, memo = "", account = "" } = {}) {
  const lines = [];
  lines.push(`[현장 정산서] ${data.siteName}`);
  if (data.address) lines.push(`· 주소: ${data.address}`);
  lines.push(`· 정산 기간: ${data.periodLabel}`);
  lines.push(`· 작성일: ${data.writtenLabel}`);
  lines.push("");
  lines.push("■ 청구 내역");
  lines.push(
    `· 목공 인건비 (총 ${calc.fmtGongsu(data.gongsu)}공수 · 연인원 ${data.personDays}명): ${calc.fmtWon(data.laborPay)}`
  );
  lines.push(`· 식비 및 이동경비: ${calc.fmtWon(data.mealTotal)}`);
  lines.push(`· 부자재 및 기타잡비: ${calc.fmtWon(data.materialsTotal)}`);
  lines.push(`· 총 합계: ${calc.fmtWon(data.grandTotal)}`);

  if (mode === "company") {
    lines.push("");
    lines.push("■ 날짜별 출역 내역");
    if (data.daily.length) {
      lines.push(`· 단가 기준: ${data.rateBasisLabel}`);
      for (const row of data.daily) {
        const names = includeNames && row.names.length ? ` (${row.names.join(", ")})` : "";
        lines.push(
          `· ${row.label}: ${row.count}명 · ${calc.fmtGongsu(row.gongsu)}공수 · ${calc.fmtWon(row.amount)}${names}`
        );
      }
      lines.push(
        `· 합계: ${data.personDays}명 · ${calc.fmtGongsu(data.gongsu)}공수 · ${calc.fmtWon(data.laborPay)}`
      );
    } else {
      lines.push("· 출역 기록이 없습니다.");
    }

    lines.push("");
    lines.push("■ 지출 세부 내역 (승인분)");
    for (const group of data.expenseGroups) {
      lines.push(`[${group.label}]`);
      if (group.items.length) {
        for (const item of group.items) {
          lines.push(`· ${item.label} ${item.memo || "(내용 없음)"}: ${calc.fmtWon(item.amount)}`);
        }
        lines.push(`· 소계: ${calc.fmtWon(group.total)}`);
      } else {
        lines.push("· 승인된 내역이 없습니다.");
      }
    }
  }

  const note = String(memo || "").trim();
  if (note) {
    lines.push("");
    lines.push("■ 비고");
    lines.push(note);
  }

  /* 입금 안내 — ‘입금 계좌’ 칸에서 고르거나 입력한 계좌 한 줄만 넣습니다. */
  const accountLine = String(account || "").trim();
  if (accountLine) {
    lines.push("");
    lines.push("■ 입금 안내");
    lines.push(`· 입금 계좌: ${accountLine}`);
  }

  lines.push("");
  lines.push("— 밀리미터 출석부");
  return lines.join("\n");
}

/* ---------------- 정산서 문서 (화면 미리보기 · 인쇄 공용) ---------------- */

/** 정산서 문서 한 장을 DOM 으로 만듭니다. (미리보기와 인쇄용 복사본에 같은 모양으로 씁니다) */
export function statementSheetElement(data, { mode = "consumer", includeNames = false, memo = "", account = "" } = {}) {
  const head = el(
    "header",
    { class: "statement-sheet__head" },
    el("img", {
      class: "statement-sheet__logo",
      src: "./icons/logo-mark.png",
      alt: "밀리미터 로고",
      width: "42",
      height: "42",
      decoding: "async",
    }),
    el(
      "div",
      { class: "statement-sheet__heading" },
      el("p", { class: "statement-sheet__brand" }, "밀리미터"),
      el("h1", { class: "statement-sheet__title" }, "현장 정산서")
    )
  );

  const metaRow = (label, value) =>
    el("div", { class: "statement-meta__row" }, el("dt", {}, label), el("dd", {}, value || "-"));
  const meta = el(
    "dl",
    { class: "statement-meta" },
    metaRow("현장명", data.siteName),
    metaRow("주소", data.address || "주소 미등록"),
    metaRow("정산 기간", data.periodLabel),
    metaRow("작성일", data.writtenLabel)
  );

  const summary = el(
    "table",
    { class: "statement-table statement-table--summary" },
    el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "청구 내역"), el("th", { scope: "col" }, "금액"))),
    el(
      "tbody",
      {},
      el(
        "tr",
        {},
        el(
          "th",
          { scope: "row" },
          "목공 인건비",
          el("span", { class: "statement-sub" }, `총 ${calc.fmtGongsu(data.gongsu)}공수 · 연인원 ${data.personDays}명`)
        ),
        el("td", {}, calc.fmtWon(data.laborPay))
      ),
      el("tr", {}, el("th", { scope: "row" }, "식비 및 이동경비"), el("td", {}, calc.fmtWon(data.mealTotal))),
      el("tr", {}, el("th", { scope: "row" }, "부자재 및 기타잡비"), el("td", {}, calc.fmtWon(data.materialsTotal)))
    ),
    el("tfoot", {}, el("tr", {}, el("th", { scope: "row" }, "총 합계"), el("td", {}, calc.fmtWon(data.grandTotal))))
  );

  const children = [head, meta, summary];

  /* 업체용 — 날짜별 출역 인원·공수 + 지출 세부 내역(승인분) */
  if (mode === "company") {
    const dailyRows = data.daily.length
      ? data.daily.flatMap((row) => {
          const main = el(
            "tr",
            { class: "statement-daily__row" },
            el("td", { class: "statement-table__date" }, row.label),
            el("td", { class: "statement-table__num" }, `${row.count}명`),
            el("td", { class: "statement-table__num statement-table__strong" }, `${calc.fmtGongsu(row.gongsu)}공수`),
            el("td", { class: "statement-table__num statement-table__strong" }, calc.fmtWon(row.amount))
          );
          if (!includeNames || !row.names.length) return [main];
          return [
            main,
            el(
              "tr",
              { class: "statement-daily__names" },
              el("td", { colspan: "4" }, `출역: ${row.names.join(", ")}`)
            ),
          ];
        })
      : [el("tr", {}, el("td", { class: "statement-table__empty", colspan: "4" }, "이 기간에 출역 기록이 없습니다."))];

    const dailyTable = el(
      "table",
      { class: "statement-table statement-table--daily" },
      el(
        "thead",
        {},
        el(
          "tr",
          {},
          el("th", { scope: "col" }, "날짜"),
          el("th", { scope: "col", class: "statement-table__num" }, "인원"),
          el("th", { scope: "col", class: "statement-table__num" }, "공수"),
          el("th", { scope: "col", class: "statement-table__num" }, "금액")
        )
      ),
      el("tbody", {}, ...dailyRows),
      el(
        "tfoot",
        {},
        el(
          "tr",
          {},
          el("td", {}, "합계"),
          el("td", { class: "statement-table__num" }, `${data.personDays}명`),
          el("td", { class: "statement-table__num" }, `${calc.fmtGongsu(data.gongsu)}공수`),
          el("td", { class: "statement-table__num" }, calc.fmtWon(data.laborPay))
        )
      )
    );

    children.push(
      el(
        "section",
        { class: "statement-section statement-daily" },
        el(
          "h2",
          { class: "statement-section__title" },
          "날짜별 출역 내역",
          el("span", { class: "statement-section__note" }, `${data.rateBasisLabel} 기준 · 개인별 금액 없음`)
        ),
        dailyTable
      )
    );

    const expenseGroups = data.expenseGroups.map((group) => {
      const rows = group.items.length
        ? group.items.map((item) =>
            el(
              "tr",
              {},
              el("td", { class: "statement-table__date" }, item.label),
              el("td", { class: "statement-table__memo" }, item.memo || "(내용 없음)"),
              el("td", { class: "statement-table__num statement-table__strong" }, calc.fmtWon(item.amount))
            )
          )
        : [el("tr", {}, el("td", { class: "statement-table__empty", colspan: "3" }, "승인된 내역이 없습니다."))];

      return el(
        "div",
        { class: "statement-expgroup" },
        el(
          "div",
          { class: "statement-expgroup__head" },
          el("strong", {}, group.label),
          el("span", {}, calc.fmtWon(group.total))
        ),
        el(
          "table",
          { class: "statement-table statement-table--expense" },
          el(
            "thead",
            {},
            el(
              "tr",
              {},
              el("th", { scope: "col" }, "날짜"),
              el("th", { scope: "col" }, "내용"),
              el("th", { scope: "col", class: "statement-table__num" }, "금액")
            )
          ),
          el("tbody", {}, ...rows)
        )
      );
    });

    children.push(
      el(
        "section",
        { class: "statement-section statement-expenses" },
        el(
          "h2",
          { class: "statement-section__title" },
          "지출 세부 내역",
          el("span", { class: "statement-section__note" }, "승인분만 표시")
        ),
        ...expenseGroups
      )
    );
  }

  const note = String(memo || "").trim();
  if (note) {
    children.push(
      el(
        "section",
        { class: "statement-section statement-memo" },
        el("h2", { class: "statement-section__title" }, "비고"),
        el("p", { class: "statement-memo__text" }, note)
      )
    );
  }

  /* 입금 안내 — ‘입금 계좌’ 칸에서 고르거나 입력한 계좌 한 줄만 넣습니다. */
  const accountLine = String(account || "").trim();
  if (accountLine) {
    children.push(
      el(
        "section",
        { class: "statement-section statement-account" },
        el("h2", { class: "statement-section__title" }, "입금 안내"),
        el("p", { class: "statement-account__text" }, accountLine)
      )
    );
  }

  return el("article", { class: "statement-sheet" }, ...children);
}

/* ---------------- 클립보드 · 공유 · 인쇄 ---------------- */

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

/* ---------------- 정산서 모달 ---------------- */

/**
 * 업체·소비자용 정산서 모달을 엽니다. (관리자 전용 — 정산 화면에서만 열립니다)
 * @param {object} opts { ctx, site, siteName, month, start, end, records(그 현장 이 달 기록), expenses(그 현장 이 달 지출) }
 */
export function openStatementModal({
  ctx,
  site = null,
  siteName = "",
  month = "",
  start = "",
  end = "",
  records = [],
  expenses = [],
  now = new Date(),
} = {}) {
  /* 정산 화면은 관리자 전용 — 일반 팀원에게는 정산서 모달을 열지 않습니다. */
  const isAdmin = ctx?.profile?.role === "admin" || ctx?.isAdmin === true;
  if (!isAdmin) return null;

  const bounds = (() => {
    const key = month || calc.thisMonthKey();
    const [y, m] = key.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { first: `${key}-01`, last: `${key}-${String(last).padStart(2, "0")}` };
  })();
  const from = start || bounds.first;
  const to = end || bounds.last;

  const dataInput = { ctx, site, siteName, month, start: from, end: to, records, expenses, now };
  let data = buildStatementData({ ...dataInput, rateBasis: "average" });

  /* 입금 계좌 — 그 현장 팀장의 계좌(자동 연동)와 현재 로그인한 관리자(나)의 계좌.
     팀장 계좌가 있으면 기본으로 팀장 계좌를 채우고, 없으면 빈칸으로 두고 ‘내 계좌’ 버튼으로 고를 수 있습니다. */
  const leaderAccount = leaderAccountText(ctx, site);
  const myAccount = accountTextOf(ctx.profile);
  const sameAccount = Boolean(leaderAccount && myAccount && leaderAccount === myAccount);
  const state = {
    mode: "consumer",
    rateBasis: "average", /* 단가 기준 — 모달을 열 때마다 평균 단가 30만 원(기본)으로 시작합니다. */
    includeNames: false,
    memo: "",
    source: leaderAccount ? "leader" : "",
    account: leaderAccount || "",
    includeAccount: Boolean(leaderAccount),
  };
  /** 정산서에 실제로 넣을 입금 계좌 한 줄 — 체크가 꺼져 있거나 비어 있으면 빈 문자열 */
  const effectiveAccount = () => (state.includeAccount ? String(state.account || "").trim() : "");

  /* 인쇄용 문서 자리 — 화면에서는 숨겨 두고, @media print 에서 이 문서만 보입니다. */
  const printRoot = el("div", { id: "statement-print-root", "aria-hidden": "true" });
  document.body.append(printRoot);

  const sheetHost = el("div", { class: "statement-paper" });
  const modeDesc = el("p", { class: "statement-mode-desc" });
  const modeBar = el("div", {
    class: "segmented statement-modebar",
    role: "tablist",
    "aria-label": "정산서 양식 모드",
  });

  /* ---------- 단가 기준 (평균 단가 30만 원 ↔ 실제 단가) ---------- */
  const rateDesc = el("p", { class: "statement-mode-desc" });
  const rateBar = el("div", {
    class: "segmented statement-ratebar",
    role: "tablist",
    "aria-label": "정산서 단가 기준",
  });

  function rateButton(id) {
    const active = state.rateBasis === id;
    return el(
      "button",
      {
        class: `segmented__item ${active ? "is-active" : ""}`.trim(),
        type: "button",
        role: "tab",
        "aria-selected": active ? "true" : "false",
        dataset: { rate: id },
        onclick: () => {
          if (state.rateBasis === id) return;
          state.rateBasis = id;
          drawRateBar();
          redrawSheet();
        },
      },
      RATE_BASIS[id]
    );
  }

  function drawRateBar() {
    rateBar.replaceChildren(rateButton("average"), rateButton("actual"));
    rateDesc.textContent =
      state.rateBasis === "actual"
        ? "실제 단가 — 팀원별 연차별 실제 일당을 합산한 금액 · 개인별 금액은 표시되지 않습니다."
        : `평균 단가 30만 원 — 총 공수 × ${calc.fmtWon(AVG_LABOR_RATE)} · 소비자·업체 청구 기본값입니다.`;
  }

  const rateField = el(
    "div",
    { class: "statement-rate" },
    el("span", { class: "field__label statement-rate__label" }, "단가 기준"),
    rateBar,
    rateDesc
  );

  function modeButton(id) {
    const active = state.mode === id;
    return el(
      "button",
      {
        class: `segmented__item ${active ? "is-active" : ""}`.trim(),
        type: "button",
        role: "tab",
        "aria-selected": active ? "true" : "false",
        dataset: { mode: id },
        onclick: () => {
          if (state.mode === id) return;
          state.mode = id;
          drawModeBar();
          drawOptionRow();
          redrawSheet();
        },
      },
      MODE[id]
    );
  }

  function drawModeBar() {
    modeBar.replaceChildren(modeButton("consumer"), modeButton("company"));
    modeDesc.textContent =
      state.mode === "company"
        ? "세부 내역 포함 — 날짜별 출역·지출 내역 · 입금 계좌 외 계좌번호·일당은 빠집니다."
        : "간편 요약 — 합계 위주 · 입금 계좌 외 계좌번호·일당은 빠집니다.";
  }

  const nameCheck = el("input", {
    type: "checkbox",
    class: "statement-check__box",
    name: "statementIncludeNames",
  });
  nameCheck.addEventListener("change", () => {
    state.includeNames = nameCheck.checked;
    redrawSheet();
  });
  const nameOption = el(
    "label",
    { class: "statement-check" },
    nameCheck,
    el(
      "span",
      { class: "statement-check__text" },
      "출역자 이름 포함",
      el("span", { class: "statement-check__hint" }, "끄면 인원·공수만 표시됩니다. (기본 숨김)")
    )
  );
  const optionRow = el("div", { class: "statement-options" });
  function drawOptionRow() {
    optionRow.replaceChildren(...(state.mode === "company" ? [nameOption] : []));
    optionRow.hidden = state.mode !== "company";
  }

  /* ---------- 입금 계좌 (팀장 계좌 자동 연동 · 내 계좌 선택 · 직접 입력) ---------- */
  const accountInputId = `statement-account-input-${Date.now()}`;
  const accountInput = el("input", {
    id: accountInputId,
    class: "field__input statement-account-input",
    type: "text",
    name: "statementAccount",
    maxlength: "80",
    autocomplete: "off",
    placeholder: "예: 국민은행 123-456-7890 (이성연)",
    "aria-label": "입금 계좌",
  });
  accountInput.value = state.account;

  const accountHint = el(
    "p",
    { class: "statement-account-hint" },
    leaderAccount ? "팀장 계좌 자동 연동 · 수정하거나 체크를 풀어 뺄 수 있습니다" : "팀장 계좌 미등록 · 직접 입력 가능"
  );

  const accountCheck = el("input", {
    type: "checkbox",
    class: "statement-check__box",
    name: "statementAccountInclude",
  });
  accountCheck.checked = state.includeAccount;
  const accountCheckLabel = el(
    "label",
    { class: "statement-check statement-check--account" },
    accountCheck,
    el(
      "span",
      { class: "statement-check__text" },
      "정산서에 입금 계좌 포함",
      el("span", { class: "statement-check__hint" }, "끄면 정산서에 계좌가 표시되지 않습니다.")
    )
  );

  /* 팀장 계좌 ↔ 내 계좌를 탭 한 번으로 바꿉니다. 둘 다 같은 계좌(팀장 = 나)면 버튼 하나로 보입니다. */
  const sourceRow = el("div", {
    class: "statement-account-sources",
    role: "group",
    "aria-label": "입금 계좌 선택",
  });
  const sourceButtons = [];
  function addSourceButton(source, label, value) {
    const btn = el(
      "button",
      {
        class: "statement-source",
        type: "button",
        dataset: { source },
        "aria-pressed": "false",
        onclick: () => {
          state.source = source;
          state.account = value;
          state.includeAccount = true;
          accountInput.value = value;
          accountCheck.checked = true;
          drawSources();
          redrawSheet();
        },
      },
      label
    );
    sourceButtons.push({ source, btn });
    sourceRow.append(btn);
  }
  if (leaderAccount && myAccount && sameAccount) {
    addSourceButton("leader", "팀장 계좌 = 내 계좌", leaderAccount);
  } else {
    if (leaderAccount) addSourceButton("leader", "팀장 계좌", leaderAccount);
    if (myAccount) addSourceButton("mine", "내 계좌", myAccount);
  }
  function drawSources() {
    for (const { source, btn } of sourceButtons) {
      const active = state.source === source;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
    sourceRow.hidden = !sourceButtons.length;
  }

  accountInput.addEventListener("input", () => {
    state.account = accountInput.value;
    /* 직접 고쳐 쓰면 선택 버튼은 풀립니다. */
    state.source = "";
    /* 계좌를 새로 입력하면 포함 체크를 자동으로 켭니다(체크를 끄면 빠짐). */
    if (accountInput.value.trim() && !accountCheck.checked) {
      accountCheck.checked = true;
      state.includeAccount = true;
    }
    drawSources();
    redrawSheet();
  });
  accountCheck.addEventListener("change", () => {
    state.includeAccount = accountCheck.checked;
    redrawSheet();
  });

  const accountField = el(
    "div",
    { class: "statement-account-field" },
    el(
      "div",
      { class: "statement-account-head" },
      el("label", { class: "field__label statement-account-label", for: accountInputId }, "입금 계좌"),
      sourceRow
    ),
    accountInput,
    accountHint,
    accountCheckLabel
  );

  const memoInput = el("textarea", {
    class: "field__input field__input--area statement-memo-input",
    name: "statementMemo",
    rows: "2",
    maxlength: "200",
    placeholder: "예: 현장 특이사항, 추가 안내 (비워 두면 정산서에 표시되지 않습니다)",
    "aria-label": "비고 (선택)",
  });
  memoInput.addEventListener("input", () => {
    state.memo = memoInput.value;
    redrawSheet();
  });
  const memoField = el(
    "label",
    { class: "field statement-memo-field" },
    el("span", { class: "field__label" }, "비고 (선택)"),
    memoInput
  );

  const body = el(
    "div",
    { class: "statement-modal" },
    rateField,
    modeBar,
    modeDesc,
    optionRow,
    accountField,
    memoField,
    sheetHost
  );

  function redrawSheet() {
    /* 고른 단가 기준으로 금액·날짜별 내역을 다시 계산해 미리보기와 인쇄본을 함께 그립니다. */
    data = buildStatementData({ ...dataInput, rateBasis: state.rateBasis });
    const sheet = statementSheetElement(data, { ...state, account: effectiveAccount() });
    sheetHost.replaceChildren(sheet);
    printRoot.replaceChildren(sheet.cloneNode(true));
  }

  drawRateBar();
  drawModeBar();
  drawOptionRow();
  drawSources();
  redrawSheet();

  /* ---------- 보내기 전 단가 기준 확인 단계 (복사 · 공유 · PDF/인쇄 공통) ---------- */
  let confirmOverlay = null;
  let confirmKeyHandler = null;

  function closeConfirm({ restoreFocus = true } = {}) {
    if (!confirmOverlay) return;
    const { overlay, previousFocus } = confirmOverlay;
    confirmOverlay = null;
    if (confirmKeyHandler) {
      document.removeEventListener("keydown", confirmKeyHandler, true);
      confirmKeyHandler = null;
    }
    overlay.remove();
    /* 확인 창만 닫을 때는 정산서 모달의 배경 스크롤 잠금(body.modal-open)을 그대로 둡니다. */
    if (restoreFocus && previousFocus && document.contains(previousFocus)) {
      previousFocus.focus({ preventScroll: true });
    }
  }

  /**
   * 보내기 전 확인 다이얼로그를 엽니다.
   * 매번 지금 고른 단가 기준과 금액으로 새로 계산해 보여 줍니다(저장 없이 현재 상태 기준).
   * ‘이 기준으로 보내기’ → onProceed 실행 / ‘취소’·바깥 클릭·Esc → 아무것도 하지 않습니다.
   */
  function openConfirm(kind, onProceed) {
    if (confirmOverlay) return;
    const exportLabel = EXPORT_KIND[kind] || EXPORT_KIND.copy;
    const current = buildStatementData({ ...dataInput, rateBasis: state.rateBasis });
    const basis = current.rateBasis;
    const stamp = Date.now();
    const titleId = `statement-confirm-title-${stamp}`;
    const noticeId = `statement-confirm-notice-${stamp}`;
    const previousFocus = document.activeElement;

    const basisBlock = el(
      "div",
      { class: `statement-confirm__basis statement-confirm__basis--${basis}`, dataset: { basis } },
      el("p", { class: "statement-confirm__basis-label" }, "단가 기준"),
      el(
        "p",
        { class: "statement-confirm__basis-text" },
        el("span", { class: "statement-confirm__basis-main" }, `${current.rateBasisLabel} 기준`),
        " ",
        el("span", { class: "statement-confirm__basis-sub" }, rateBasisDetail(basis))
      )
    );

    const notice = el(
      "p",
      { class: `statement-confirm__notice statement-confirm__notice--${basis}`, id: noticeId },
      basis === "actual"
        ? "실제 단가(개인별 일당 기준)로 만든 정산서입니다. 평균 단가(30만 원)와 금액이 다르니 한 번 더 확인해 주세요."
        : "평균 단가 30만 원 기준으로 계산된 정산서입니다. 아래 금액을 한 번 확인해 주세요."
    );

    const amountRow = (label, value, sub = "", strong = false) =>
      el(
        "div",
        { class: `statement-confirm__amount${strong ? " statement-confirm__amount--total" : ""}` },
        el(
          "dt",
          {},
          label,
          sub ? el("span", { class: "statement-confirm__amount-sub" }, sub) : null
        ),
        el("dd", {}, value)
      );

    const amounts = el(
      "dl",
      { class: "statement-confirm__amounts" },
      amountRow(
        "목공 인건비",
        calc.fmtWon(current.laborPay),
        `총 ${calc.fmtGongsu(current.gongsu)}공수 · 연인원 ${current.personDays}명`
      ),
      amountRow("총 합계", calc.fmtWon(current.grandTotal), "", true)
    );

    const cancelBtn = el(
      "button",
      { type: "button", class: "btn btn--ghost statement-confirm__cancel", dataset: { action: "cancel" } },
      "취소"
    );
    const proceedBtn = el(
      "button",
      { type: "button", class: "btn btn--primary statement-confirm__proceed", dataset: { action: "proceed" } },
      "이 기준으로 보내기"
    );

    const dialog = el(
      "div",
      {
        class: "statement-confirm",
        role: "alertdialog",
        "aria-modal": "true",
        "aria-labelledby": titleId,
        "aria-describedby": noticeId,
        tabindex: "-1",
        dataset: { role: "statement-confirm", kind, rate: basis },
      },
      el("p", { class: "statement-confirm__kicker" }, exportLabel),
      el("h2", { class: "statement-confirm__title", id: titleId }, "이 기준으로 보내도 될까요?"),
      basisBlock,
      notice,
      amounts,
      el("div", { class: "statement-confirm__actions" }, cancelBtn, proceedBtn)
    );
    const overlay = el("div", { class: "statement-confirm-backdrop" }, dialog);

    const finish = (proceed) => {
      closeConfirm();
      if (proceed) onProceed();
    };
    cancelBtn.addEventListener("click", () => finish(false));
    proceedBtn.addEventListener("click", () => finish(true));
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) finish(false);
    });
    confirmKeyHandler = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
        return;
      }
      if (event.key === "Tab") {
        /* 두 버튼(취소 ↔ 이 기준으로 보내기) 안에서만 포커스가 돕니다. */
        const focusables = [cancelBtn, proceedBtn];
        const index = focusables.indexOf(document.activeElement);
        if (event.shiftKey) {
          if (index <= 0) {
            event.preventDefault();
            proceedBtn.focus();
          }
        } else if (index === focusables.length - 1) {
          event.preventDefault();
          cancelBtn.focus();
        }
      }
    };
    document.addEventListener("keydown", confirmKeyHandler, true);
    document.body.append(overlay);
    confirmOverlay = { overlay, previousFocus };
    dialog.focus({ preventScroll: true });
  }

  async function copyStatement() {
    const text = buildStatementText(data, { ...state, account: effectiveAccount() });
    if (await copyText(text)) {
      toast("정산서 텍스트를 복사했습니다. 카톡·문자에 붙여넣어 보내세요.");
      return true;
    }
    toast("정산서 텍스트를 복사하지 못했습니다. 화면에서 길게 눌러 복사해 주세요.", "error");
    return false;
  }

  async function shareStatement() {
    const text = buildStatementText(data, { ...state, account: effectiveAccount() });
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: `현장 정산서 · ${data.siteName}`, text });
        return true;
      } catch (error) {
        if (error?.name === "AbortError") return true; /* 사용자가 공유를 취소했습니다. */
        /* 공유가 막힌 환경이면 복사로 대체합니다. */
      }
    }
    if (await copyText(text)) {
      toast("공유를 지원하지 않아 정산서 텍스트를 복사했습니다. 붙여넣어 보내세요.");
    } else {
      toast("공유와 복사를 할 수 없습니다. 화면에서 길게 눌러 복사해 주세요.", "error");
    }
  }

  function printStatement() {
    /* 인쇄 직전에 최신 모드·비고가 인쇄용 문서에 반영되게 한 번 더 그립니다. */
    redrawSheet();
    try {
      window.print();
    } catch (error) {
      toast("인쇄 창을 열지 못했습니다.", "error");
    }
  }

  const api = ui.openModal({
    title: "현장 정산서",
    subtitle: `${data.siteName} · ${data.periodLabel}`,
    size: "wide",
    body,
    actions: [
      { label: "복사하기", kind: "ghost", onClick: () => { openConfirm("copy", copyStatement); return false; } },
      { label: "공유하기", kind: "ghost", onClick: () => { openConfirm("share", shareStatement); return false; } },
      { label: "PDF / 인쇄", kind: "primary", onClick: () => { openConfirm("print", printStatement); return false; } },
    ],
  });

  api.root.classList.add("modal--statement");
  api.root.querySelector(".modal__foot")?.classList.add("statement-foot");

  /* 모달이 닫히면 인쇄용 문서 자리와 열려 있던 확인 창도 함께 정리합니다. */
  const cleanup = () => {
    closeConfirm({ restoreFocus: false });
    printRoot.remove();
    observer.disconnect();
  };
  const observer = new MutationObserver(() => {
    if (!document.body.contains(api.root)) cleanup();
  });
  observer.observe(document.body, { childList: true });
  const originalClose = api.close;
  api.close = () => {
    cleanup();
    originalClose();
  };

  return api;
}
