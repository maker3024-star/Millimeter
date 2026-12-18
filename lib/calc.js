/* =========================================================================
   공수 계산 · 날짜/시간 유틸 (모든 시간은 Asia/Seoul 기준으로 표시)
   -------------------------------------------------------------------------
   규칙 (기존 시제품과 동일)
     - 08:00 ~ 12:00, 13:00 ~ 17:00 = 1공수 (점심 12:00~13:00 제외, 총 480분)
     - 17:00 이후 연장 = 1시간마다 +0.2공수 (300분 = 1공수, 분 단위 비례)
     - 공수는 소수 첫째 자리까지 반올림 (예: 1.24 → 1.2, 1.25 → 1.3)
     - 자정을 넘기는 근무(철야)도 17:00 이후를 연장으로 이어서 계산
     - 08:00 이전 근무는 공수에 포함하지 않음 (기존 시제품과 동일)
   ========================================================================= */

export const KST_TZ = "Asia/Seoul";
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

const dayKeyFmt = new Intl.DateTimeFormat("sv-SE", { timeZone: KST_TZ });
const hmFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: KST_TZ,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const koDateFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: KST_TZ,
  month: "long",
  day: "numeric",
  weekday: "short",
});
const koDateFullFmt = new Intl.DateTimeFormat("ko-KR", {
  timeZone: KST_TZ,
  year: "numeric",
  month: "long",
  day: "numeric",
  weekday: "short",
});

/** Firestore Timestamp / Date / ISO 문자열 / {seconds} 를 Date 로 변환 */
export function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value?.toDate === "function") {
    try {
      return value.toDate();
    } catch (e) {
      return null;
    }
  }
  if (typeof value === "object" && typeof value.seconds === "number") {
    return new Date(value.seconds * 1000);
  }
  if (typeof value === "number") return new Date(value);
  if (typeof value === "string") {
    const d = new Date(value.includes("T") ? value : value.replace(" ", "T") + "+09:00");
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** KST 기준 날짜 키: 'YYYY-MM-DD' */
export function dayKey(value) {
  const d = toDate(value);
  return d ? dayKeyFmt.format(d) : "";
}

/** KST 기준 시각: 'HH:MM' */
export function timeHM(value) {
  const d = toDate(value);
  return d ? hmFmt.format(d) : "--:--";
}

/** 'YYYY-MM-DD' + 'HH:MM' → KST 시각의 Date */
export function parseKst(dateKeyStr, hm) {
  if (!dateKeyStr || !hm) return null;
  const [y, m, d] = dateKeyStr.split("-").map(Number);
  const [hh, mm] = String(hm).split(":").map(Number);
  if ([y, m, d, hh, mm].some((n) => Number.isNaN(n))) return null;
  return new Date(Date.UTC(y, m - 1, d, hh - 9, mm, 0, 0));
}

/** 'YYYY-MM' 월의 첫날 / 다음달 첫날 (문자열 비교용) */
export function monthRange(monthKey) {
  const [y, m] = monthKey.split("-").map(Number);
  const start = `${y}-${String(m).padStart(2, "0")}-01`;
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const end = `${ny}-${String(nm).padStart(2, "0")}-01`;
  return { start, end };
}

export function thisMonthKey() {
  return dayKey(new Date()).slice(0, 7);
}

export function shiftMonth(monthKey, delta) {
  const [y, m] = monthKey.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(monthKey) {
  const [y, m] = monthKey.split("-").map(Number);
  return `${y}년 ${m}월`;
}

/** 달력 셀 계산: 월요일 시작 주 6줄 (일요일 시작이 익숙하므로 일요일 시작) */
export function calendarCells(monthKey) {
  const [y, m] = monthKey.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const startDow = first.getUTCDay(); // 0=일
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [];
  for (let i = 0; i < startDow; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push({
      day: d,
      key: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      dow: new Date(Date.UTC(y, m - 1, d)).getUTCDay(),
      isToday: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` === dayKey(new Date()),
    });
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

/* ---------------- 공수 계산 ---------------- */

const at = (dayStartMs, minutes) => dayStartMs + minutes * MIN;

function overlapMs(aStart, aEnd, bStart, bEnd) {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

/** KST 날짜의 00:00 에 해당하는 UTC ms */
function kstDayStartMs(date) {
  const [y, m, d] = dayKey(date).split("-").map(Number);
  return Date.UTC(y, m - 1, d, -9, 0, 0, 0);
}

/**
 * 근무 시간(분)을 정규/연장으로 나누고 공수를 계산합니다.
 *  - 08:00~17:00(점심 12:00~13:00 제외) = 1공수 (정규는 480분 기준으로 비례)
 *  - 17:00 이후 1시간마다 +0.2공수 (연장은 300분 기준으로 비례)
 *  - 소수 첫째 자리까지 반올림 (Math.round(공수 × 10) / 10)
 *  - 예: 08:00~17:00 = 1 / 08:00~18:00 = 1.2 / 08:00~19:30 = 1.5
 * @returns {{regular:number, overtime:number, lunch:number, gongsu:number, overnight:boolean, totalMinutes:number}}
 */
export function splitWork(startValue, endValue) {
  const start = toDate(startValue);
  const end = toDate(endValue);
  const empty = { regular: 0, overtime: 0, lunch: 0, gongsu: 0, overnight: false, totalMinutes: 0 };
  if (!start || !end) return empty;
  if (end.getTime() <= start.getTime()) return empty;

  // 비정상적으로 긴 기록(7일 초과)은 7일까지만 계산해 화면이 깨지지 않게 보호
  const hardEnd = Math.min(end.getTime(), start.getTime() + 7 * DAY);

  let regular = 0;
  let overtime = 0;
  let lunch = 0;
  let cursor = kstDayStartMs(start);
  let guard = 0;

  while (cursor <= hardEnd && guard < 9) {
    guard += 1;
    // 08:00~12:00 정규
    regular += overlapMs(start.getTime(), hardEnd, at(cursor, 8 * 60), at(cursor, 12 * 60)) / MIN;
    // 12:00~13:00 점심(공수 제외, 참고용 기록)
    lunch += overlapMs(start.getTime(), hardEnd, at(cursor, 12 * 60), at(cursor, 13 * 60)) / MIN;
    // 13:00~17:00 정규
    regular += overlapMs(start.getTime(), hardEnd, at(cursor, 13 * 60), at(cursor, 17 * 60)) / MIN;
    // 17:00 ~ 다음날 08:00 연장 (자정을 넘겨도 이어서 연장으로 계산)
    overtime += overlapMs(start.getTime(), hardEnd, at(cursor, 17 * 60), at(cursor, 24 * 60 + 8 * 60)) / MIN;
    cursor += DAY;
  }

  const totalMinutes = (hardEnd - start.getTime()) / MIN;
  const overnight = dayKey(start) !== dayKey(hardEnd);
  // 정규 480분 = 1공수, 연장 60분 = 0.2공수 (300분 = 1공수) → 소수 첫째 자리까지 반올림
  const gongsuValue = Math.round((regular / 480 + overtime / 300) * 10) / 10;
  return {
    regular: Math.round(regular),
    overtime: Math.round(overtime),
    lunch: Math.round(lunch),
    gongsu: gongsuValue,
    overnight,
    totalMinutes: Math.round(totalMinutes),
  };
}

/* ---------------- 퇴근 가능 시각 (정오 12:00) ---------------- */

/** 일반 퇴근 버튼이 열리는 시각 (KST 정오 12:00). 이 전에는 ‘조퇴’로만 나갈 수 있습니다. */
export const CHECKOUT_OPEN_HOUR = 12;

/** 화면 표기용 ‘12:00’ */
export function checkoutOpenLabel() {
  return `${String(CHECKOUT_OPEN_HOUR).padStart(2, "0")}:00`;
}

/**
 * 지금이 정오 12:00 이전인가 (KST 기준).
 * 이 시간대에는 일반 퇴근 대신 조퇴로만 기록합니다.
 */
export function isBeforeCheckoutOpen(value = new Date()) {
  const d = toDate(value);
  if (!d) return false;
  const open = parseKst(dayKey(d), checkoutOpenLabel());
  return open ? d.getTime() < open.getTime() : false;
}

/**
 * 이 기록의 일반 퇴근이 지금 잠겨 있는가.
 *  - 당일 근무면 12:00 이전에 잠깁니다.
 *  - 전날 시작한 철야는 날짜가 다르므로 잠그지 않고 일반 퇴근으로 기록합니다.
 */
export function isCheckoutLocked(checkInValue, nowValue = new Date()) {
  const now = toDate(nowValue);
  if (!now) return false;
  const checkIn = toDate(checkInValue);
  if (checkIn && dayKey(checkIn) !== dayKey(now)) return false;
  return isBeforeCheckoutOpen(now);
}

/** 공수 숫자만 */
export function gongsu(startValue, endValue) {
  return splitWork(startValue, endValue).gongsu;
}

/** 화면 표시용 공수 (소수 첫째 자리까지 반올림, 정수면 소수점 없이 표시) */
export function fmtGongsu(n) {
  const num = Number(n) || 0;
  const rounded = Math.round(num * 10) / 10;
  return rounded.toLocaleString("ko-KR", { maximumFractionDigits: 1 });
}

export function fmtWon(n) {
  return `${Math.round(Number(n) || 0).toLocaleString("ko-KR")}원`;
}

/* ---------------- 반장(현장 팀장) 수당 ---------------- */

/** 현장 팀장(반장) 수당 — 어느 현장이든 팀장으로 지정된 사람이 근무한 하루마다 120,000원 */
export const LEADER_ALLOWANCE = 120000;

/**
 * 이 기록이 반장 수당 대상인지
 *  - 기록한 사람(uid)이 현장 목록(sites) 가운데 한 곳 이상에서 팀장(leaderUid)으로 지정되어 있음
 *    → 자신이 팀장인 현장이 아닌 다른 현장에서 일한 날에도 붙습니다.
 *  - 출근·퇴근이 모두 기록된 근무일
 * 팀장으로 지정된 현장이 없는 사람의 기록에는 붙지 않습니다.
 */
export function isLeaderWorkRecord(record, sites) {
  if (!record || !record.checkIn || !record.checkOut) return false;
  if (!record.uid) return false;
  const list = Array.isArray(sites) ? sites : [];
  return list.some((item) => Boolean(item && item.leaderUid && item.leaderUid === record.uid));
}

/** 반장 수당 일수 — 반장 수당 대상 기록의 수 */
export function leaderAllowanceDays(records, sites) {
  return (Array.isArray(records) ? records : []).filter((record) => isLeaderWorkRecord(record, sites)).length;
}

/** 반장 수당 금액 = 일수 × 120,000원 */
export function leaderAllowanceAmount(days) {
  return Math.max(0, Math.round(Number(days) || 0)) * LEADER_ALLOWANCE;
}

/** 기본 인건비 + 반장 수당 = 총 합산 */
export function payWithAllowance(basicPay, leaderDays) {
  const basic = Math.round(Number(basicPay) || 0);
  const days = Math.max(0, Math.round(Number(leaderDays) || 0));
  const allowance = leaderAllowanceAmount(days);
  return { basicPay: basic, leaderDays: days, allowance, totalPay: basic + allowance };
}

/** 두 좌표 사이 거리(m) — Haversine */
export function distanceMeters(lat1, lng1, lat2, lng2) {
  const raw = [lat1, lng1, lat2, lng2];
  if (raw.some((v) => v === null || v === undefined || v === "")) return null;
  const vals = raw.map(Number);
  if (vals.some((v) => Number.isNaN(v))) return null;
  const [la1, lo1, la2, lo2] = vals;
  const R = 6371000;
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(la2 - la1);
  const dLng = rad(lo2 - lo1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(la1)) * Math.cos(rad(la2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

export function fmtDistance(m) {
  if (m == null || Number.isNaN(m)) return "-";
  if (m < 1000) return `${Math.round(m)}m`;
  return `${(m / 1000).toFixed(1)}km`;
}

/** 근무 경과 시간 표시 (예: 3시간 12분) */
export function fmtElapsed(fromValue, toValue = new Date()) {
  const from = toDate(fromValue);
  const to = toDate(toValue);
  if (!from || !to) return "-";
  const mins = Math.max(0, Math.round((to.getTime() - from.getTime()) / MIN));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h <= 0) return `${m}분`;
  return `${h}시간 ${String(m).padStart(2, "0")}분`;
}

export function koDate(value) {
  const d = toDate(value);
  return d ? koDateFmt.format(d) : "-";
}

export function koDateFull(value) {
  const d = toDate(value);
  return d ? koDateFullFmt.format(d) : "-";
}

/** 카카오맵 링크 */
export function kakaoMapLink(lat, lng, name = "위치") {
  if (lat == null || lng == null) return "";
  return `https://map.kakao.com/link/map/${encodeURIComponent(name)},${lat},${lng}`;
}

export function kakaoRouteLink(from, to) {
  if (!from?.lat || !to?.lat) return "";
  return `https://map.kakao.com/link/from/${encodeURIComponent(from.name || "출발")},${from.lat},${from.lng}/to/${encodeURIComponent(to.name || "도착")},${to.lat},${to.lng}`;
}

export function googleRouteLink(from, to) {
  if (!from?.lat || !to?.lat) return "";
  return `https://www.google.com/maps/dir/?api=1&origin=${from.lat},${from.lng}&destination=${to.lat},${to.lng}&travelmode=driving`;
}
