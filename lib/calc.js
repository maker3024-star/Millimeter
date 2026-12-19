/* =========================================================================
   공수 계산 · 날짜/시간 유틸 (모든 시간은 Asia/Seoul 기준으로 표시)
   -------------------------------------------------------------------------
   규칙
     - 출근 시각과 관계없이 그날 17:00 이후(17:00 포함)에 퇴근하면 1공수
       (08:00 출근이든 09:00 출근이든 동일 — 예: 09:00~17:00 → 1, 10:30~17:20 → 1)
     - 17:00~19:00 연장은 기본 1공수에 포함. 19:00부터 꽉 찬 1시간마다 +0.2공수 (남은 분 버림)
       예: 17:00 → 1 / 18:59 → 1 / 19:00 → 1.2 / 19:59 → 1.2 / 20:00 → 1.4 / 21:30 → 1.6
     - 17:00 이전 퇴근(조퇴)은 실제 근무 시간(점심 12:00~13:00 겹치는 구간 제외)을
       8시간(480분) 기준으로 비례해 0.2 단위로 맞춤
       예: 09:00~15:00 → 0.6 / 08:00~12:00 → 0.4 / 09:00~16:00 → 0.8
     - 공수는 항상 0.2의 배수 — 0.1·0.15 같은 자투리는 나오지 않음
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

/** 0.2 단위로 맞추되, 정확히 중간(예: 0.5공수 = 4시간)은 아래 0.2 쪽으로 맞춘다 (08:00~12:00 → 0.4) */
function snapGongsuEarlyLeave(value) {
  return snapGongsu(value - 1e-9);
}

/**
 * 근무 시간(분)을 정규/연장으로 나누고 공수를 계산합니다.
 *  - 출근 시각과 관계없이 그날 17:00 이후(17:00 포함)에 퇴근하면 정규 1공수
 *  - 17:00~19:00 연장은 기본 1공수에 포함 → 19:00부터 꽉 찬 1시간마다 +0.2공수, 남은 분은 버림
 *  - 17:00 이전 퇴근(조퇴)은 실제 근무 시간(점심 12:00~13:00 제외)을 480분 기준으로 비례해 0.2 단위로 맞춤
 *  - 결과는 항상 0.2의 배수 (0.1·0.15 같은 자투리 없음)
 *  - 예: 09:00~17:00 = 1 / 08:00~18:59 = 1 / 08:00~19:00 = 1.2 / 08:00~20:00 = 1.4 / 09:00~15:00 = 0.6
 * @returns {{regular:number, overtime:number, lunch:number, gongsu:number, overnight:boolean, totalMinutes:number}}
 */
export function splitWork(startValue, endValue) {
  const start = toDate(startValue);
  const end = toDate(endValue);
  const empty = { regular: 0, overtime: 0, lunch: 0, gongsu: 0, overnight: false, totalMinutes: 0 };
  if (!start || !end) return empty;
  if (end.getTime() <= start.getTime()) return empty;

  const startMs = start.getTime();
  // 비정상적으로 긴 기록(7일 초과)은 7일까지만 계산해 화면이 깨지지 않게 보호
  const hardEnd = Math.min(end.getTime(), startMs + 7 * DAY);
  const startDayStart = kstDayStartMs(start);
  const endDayStart = kstDayStartMs(new Date(hardEnd));
  const startMinuteOfDay = (startMs - startDayStart) / MIN;
  const endMinuteOfDay = (hardEnd - endDayStart) / MIN;

  /*
   * 17:00 이후(17:00 포함) 퇴근 판정은 출근 시각이 아니라 퇴근 시각 기준.
   *  - 같은 날 퇴근: 퇴근 시각이 17:00 이상이면 1공수 (10:30 출근~17:20 퇴근도 1)
   *  - 자정을 넘긴 철야: 17:00 이전에 출근해 17:00를 지나 이어서 일했으면 1공수
   *  - 17:00 이후에 출근해 밤새 일한 야간 근무는 기존처럼 19:00 기준 연장만 계산
   */
  const passed17 =
    endDayStart === startDayStart
      ? endMinuteOfDay >= 17 * 60
      : startMinuteOfDay <= 17 * 60;

  let regular = 0; // 정규 시간대 실제 근무 분 (표시용)
  let overtime = 0; // 17:00 이후 연장 분
  let lunch = 0; // 점심 12:00~13:00 겹침 분 (참고용)
  let regularGongsu = 0;
  let cursor = startDayStart;
  let guard = 0;

  while (cursor <= hardEnd && guard < 9) {
    guard += 1;
    const day8 = at(cursor, 8 * 60);
    const day12 = at(cursor, 12 * 60);
    const day13 = at(cursor, 13 * 60);
    const day17 = at(cursor, 17 * 60);
    lunch += overlapMs(startMs, hardEnd, day12, day13) / MIN;
    // 17:00 ~ 다음날 08:00 연장 (자정을 넘겨도 이어서 연장으로 계산)
    overtime += overlapMs(startMs, hardEnd, day17, at(cursor, 24 * 60 + 8 * 60)) / MIN;

    if (passed17) {
      if (hardEnd >= day17 && startMs <= day17) {
        // 이 날 17:00까지 일했으면 정규 1.0 (출근 시각과 무관)
        regularGongsu += 1;
        const segStart = Math.max(startMs, day8);
        const segEnd = Math.min(hardEnd, day17);
        regular += (segEnd - segStart) / MIN - overlapMs(segStart, segEnd, day12, day13) / MIN;
      } else {
        // 철야가 다음 날 오전으로 이어진 경우 등 — 그날 일한 만큼만 비례
        const segStart = Math.max(startMs, day8);
        const segEnd = Math.min(hardEnd, day17);
        if (segEnd > segStart) {
          const mins = (segEnd - segStart) / MIN - overlapMs(segStart, segEnd, day12, day13) / MIN;
          if (mins > 0) {
            regularGongsu += snapGongsuEarlyLeave(mins / 480);
            regular += mins;
          }
        }
      }
    } else if (hardEnd < day17) {
      // 17:00 이전 퇴근(조퇴) 또는 17:00 이후 출근한 야간 근무 — 실제 근무 시간 비례 (08:00 이전은 제외)
      const segStart = Math.max(startMs, day8);
      const segEnd = hardEnd;
      if (segEnd > segStart) {
        const mins = (segEnd - segStart) / MIN - overlapMs(segStart, segEnd, day12, day13) / MIN;
        regular += mins;
        if (mins > 0) regularGongsu += snapGongsuEarlyLeave(mins / 480);
      }
    }
    cursor += DAY;
  }

  const totalMinutes = (hardEnd - startMs) / MIN;
  const overnight = dayKey(start) !== dayKey(hardEnd);
  // 연장: 17:00~19:00(연장 120분)은 기본 1공수에 포함된 것으로 보고,
  // 19:00부터 꽉 찬 1시간마다 0.2공수. 남은 분은 버린다.
  //   18:59(119분) → 0시간 → 0 / 19:00(120분) → 1시간 → 0.2 / 19:59(179분) → 1시간 → 0.2 / 20:00(180분) → 2시간 → 0.4
  const overtimeHours = Math.max(0, Math.floor(overtime / 60) - 1);
  const gongsuValue = Math.round((regularGongsu + overtimeHours * 0.2) * 5) / 5;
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

/* ---------------- 6시 이후 거리 무관 퇴근 (거리 외 퇴근) ---------------- */

/**
 * 18:00(한국 시간)부터는 현장 반경 밖에서도 퇴근을 기록할 수 있습니다.
 * 깜빡하고 퇴근을 못 누른 채 현장에서 멀리 떨어졌을 때 그날 퇴근 기록이
 * 누락되지 않도록 하기 위한 완화이며, 출근(체크인)에는 적용되지 않습니다.
 */
export const OFFSITE_CHECKOUT_OPEN_HOUR = 18;

/** 화면 표기용 ‘18:00’ */
export function offsiteCheckoutOpenLabel() {
  return `${String(OFFSITE_CHECKOUT_OPEN_HOUR).padStart(2, "0")}:00`;
}

/** 지금이 한국 시간 18:00 이후인가 — 현장 반경 밖 퇴근(거리 외 퇴근) 허용 시간 */
export function isOffsiteCheckoutOpen(value = new Date()) {
  const d = toDate(value);
  if (!d) return false;
  const open = parseKst(dayKey(d), offsiteCheckoutOpenLabel());
  return open ? d.getTime() >= open.getTime() : false;
}

/**
 * 기록에 붙이는 ‘거리 외’ 라벨.
 *  - 18:00 이후에 기록된 거리 외 퇴근이면 ‘거리 외(6시 이후)’
 *  - 그 밖의 거리 외 퇴근(예: 500m 근접 확인창으로 기록된 경우)은 ‘거리 외’
 */
export function offSiteCheckoutLabel(checkOutValue) {
  return isOffsiteCheckoutOpen(checkOutValue) ? "거리 외(6시 이후)" : "거리 외";
}

/** 공수 숫자만 */
export function gongsu(startValue, endValue) {
  return splitWork(startValue, endValue).gongsu;
}

/** 공수를 0.2 단위로 맞춥니다 (0.1·0.15 같은 자투리 제거 — 저장값·합산 표시용) */
export function snapGongsu(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 5) / 5;
}

/** 화면 표시용 공수 (0.2 단위로 맞춰 자투리 없이 표시, 정수면 소수점 없이) */
export function fmtGongsu(n) {
  const snapped = snapGongsu(n);
  return snapped.toLocaleString("ko-KR", { maximumFractionDigits: 1 });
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
