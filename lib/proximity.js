/* =========================================================================
   근접 자동 출퇴근 확인 (현장 500m)
   - 앱을 열거나 다시 화면에 올렸을 때 현재 위치를 딱 한 번 확인합니다.
   - 현장 500m 안이면 ‘출근할까요?’, 근무 중인 현장에서 500m 벗어나면 ‘퇴근할까요?’를 물어봅니다.
   - 기록은 사용자가 확인 버튼을 눌렀을 때만 합니다. 출근/퇴근 버튼은 기존 그대로 쓸 수 있습니다.
   - 위치 권한이 없거나 확인에 실패하면 조용히 넘어갑니다(수동 버튼에 영향 없음).
   ========================================================================= */

import * as data from "./data.js";
import * as calc from "./calc.js";
import { getPosition } from "./geo.js";
import { el, icons, openModal, toast } from "./ui.js";

/** 자동 확인 반경 (m) */
export const AUTO_RADIUS_M = 500;
/** 자동 확인 최소 간격 — 화면을 자주 껐다 켜도 GPS를 계속 부르지 않게 */
const CHECK_GAP_MS = 30 * 1000;
/** ‘나중에’를 누른 뒤 같은 상태를 다시 물어보기까지 */
const DISMISS_MS = 30 * 60 * 1000;
/** 자동 확인용 위치 요청 시간 제한 */
const GEO_TIMEOUT_MS = 6000;

let lastCheckAt = 0;
let checking = false;
/** 위치 권한이 아직 ‘묻기 전’일 때 브라우저 권한창을 한 번만 띄웁니다. */
let permissionAsked = false;
/** 닫은 확인창 기록 — key(상태)별 시각 */
const dismissedAt = new Map();

/** 오늘 근무할 수 있는 현장 (출퇴근 화면과 같은 기준: 활성·기간·배정) */
export function sitesForMember(sites, uid, isAdmin) {
  const today = calc.dayKey(new Date());
  return (sites || []).filter((site) => {
    if (!site.active) return false;
    if (site.endDate && site.endDate < today) return false;
    if (isAdmin) return true;
    if (!site.memberUids || !site.memberUids.length) return true; // 배정이 없으면 전체 공개
    return site.memberUids.includes(uid);
  });
}

/**
 * 앱을 열거나 앞으로 가져왔을 때 호출합니다.
 * 실제로 물어볼 상황일 때만 확인창을 띄우고, 그 밖에는 조용히 끝납니다.
 * @returns {Promise<{ok:boolean, reason:string}>} 테스트·디버그용 결과
 */
export async function maybeCheckProximity({ state, refresh }) {
  const profile = state?.profile;
  if (!profile || (profile.role !== "admin" && profile.status !== "approved")) {
    return { ok: false, reason: "not-ready" };
  }
  if (checking) return { ok: false, reason: "busy" };
  if (typeof document === "undefined" || document.visibilityState !== "visible") {
    return { ok: false, reason: "hidden" };
  }
  // 열려 있는 창(모달·시트)을 가로채지 않습니다.
  if (document.querySelector(".modal-backdrop")) return { ok: false, reason: "dialog" };
  if (Date.now() - lastCheckAt < CHECK_GAP_MS) return { ok: false, reason: "throttled" };

  const permission = await geolocationPermission();
  if (permission === "denied") return { ok: false, reason: "denied" };
  if (permission === "prompt" && permissionAsked) return { ok: false, reason: "permission-pending" };

  lastCheckAt = Date.now();
  if (permission === "prompt") permissionAsked = true;
  checking = true;
  try {
    let position;
    try {
      position = await getPosition({ timeout: GEO_TIMEOUT_MS, maximumAge: 30000, highAccuracy: true });
    } catch (error) {
      // 권한 거부·실내·시간 초과 — 조용히 넘어갑니다. 수동 버튼은 그대로 동작합니다.
      return { ok: false, reason: "geo" };
    }

    const today = calc.dayKey(new Date());
    let record = null;
    try {
      const records = await data.listMyRecords(profile.uid);
      record = records.find((r) => r.date === today) || null;
    } catch (error) {
      return { ok: false, reason: "records" };
    }
    if (document.querySelector(".modal-backdrop")) return { ok: false, reason: "dialog" };

    const openRecord = record && record.checkIn && !record.checkOut ? record : null;

    /* ---- 근무 중: 현장에서 500m 벗어났으면 퇴근 확인 ---- */
    if (openRecord) {
      const reference = openRecordReference(openRecord, state.sites);
      if (!reference) return { ok: false, reason: "no-site" };
      const distance = calc.distanceMeters(position.lat, position.lng, reference.lat, reference.lng);
      if (distance == null || distance <= AUTO_RADIUS_M) return { ok: false, reason: "near-site" };
      const key = `out:${openRecord.id}`;
      if (isDismissed(key)) return { ok: false, reason: "dismissed" };
      dismissedAt.set(key, Date.now());
      promptClockOut({ profile, refresh, record: openRecord, reference, distance, position });
      return { ok: true, reason: "prompt-out", distance };
    }

    /* ---- 출근 전: 현장 500m 안이면 출근 확인 ---- */
    if (!record || !record.checkIn) {
      const sites = sitesForMember(state.sites, profile.uid, profile.role === "admin").filter(
        (site) => site.lat != null && site.lng != null
      );
      let nearest = null;
      for (const site of sites) {
        const distance = calc.distanceMeters(position.lat, position.lng, site.lat, site.lng);
        if (distance == null) continue;
        if (!nearest || distance < nearest.distance) nearest = { site, distance };
      }
      if (!nearest || nearest.distance > AUTO_RADIUS_M) return { ok: false, reason: "far-from-sites" };
      const key = `in:${today}`;
      if (isDismissed(key)) return { ok: false, reason: "dismissed" };
      dismissedAt.set(key, Date.now());
      promptClockIn({ profile, refresh, site: nearest.site, distance: nearest.distance, position });
      return { ok: true, reason: "prompt-in", distance: nearest.distance };
    }

    return { ok: false, reason: "done" };
  } finally {
    checking = false;
  }
}

/** 확인창을 닫았던 같은 상황인지 (30분 지나면 다시 물어봅니다) */
function isDismissed(key) {
  const at = dismissedAt.get(key);
  if (!at) return false;
  if (Date.now() - at > DISMISS_MS) {
    dismissedAt.delete(key);
    return false;
  }
  return true;
}

/**
 * 근무 중인 기록의 기준 위치 — 현장 좌표를 우선 쓰고,
 * 현장 정보를 못 읽었으면 출근할 때 찍은 위치를 기준으로 삼습니다.
 */
function openRecordReference(record, sites) {
  const site = (sites || []).find((s) => s.id === record.siteId) || null;
  if (site && site.lat != null && site.lng != null) {
    return { lat: Number(site.lat), lng: Number(site.lng), name: site.name || record.siteName || "현장", radius: Number(site.radius) || 200, site };
  }
  const coords = record.checkInCoords || {};
  if (coords.lat != null && coords.lng != null) {
    return {
      lat: Number(coords.lat),
      lng: Number(coords.lng),
      name: record.siteName || site?.name || "현장",
      radius: Number(site?.radius) || 200,
      site,
      fromCheckIn: true,
    };
  }
  return null;
}

async function geolocationPermission() {
  try {
    if (!navigator.permissions?.query) return "unknown";
    const status = await navigator.permissions.query({ name: "geolocation" });
    return status?.state || "unknown";
  } catch (error) {
    return "unknown";
  }
}

function kvRow(label, value) {
  return el("div", { class: "kv__row" }, el("dt", {}, label), el("dd", {}, value));
}

/* ---------------- 출근 확인창 ---------------- */

function promptClockIn({ profile, refresh, site, distance, position }) {
  const at = new Date();
  const radius = Number(site.radius) || 200;
  const body = el(
    "div",
    { class: "geo-result" },
    el(
      "div",
      { class: "geo-badge geo-badge--ok" },
      el("span", { class: "geo-badge__icon", html: icons.pin }),
      el("div", {}, el("strong", {}, "현장 500m 이내"), el("span", {}, `현장까지 약 ${calc.fmtDistance(distance)}`))
    ),
    el(
      "dl",
      { class: "kv" },
      kvRow("현장", site.name),
      kvRow("기록 시각", calc.timeHM(at))
    ),
    distance > radius
      ? el("p", { class: "inline-warn" }, `현장 반경(${radius}m)보다 조금 멀지만 500m 이내라 근접 확인으로 기록합니다.`)
      : null
  );

  openModal({
    title: `📍 ${site.name} 근처예요`,
    subtitle: `약 ${calc.fmtDistance(distance)} · 지금 출근 처리할까요?`,
    body,
    actions: [
      { label: "나중에", kind: "ghost" },
      {
        label: "출근하기",
        kind: "primary",
        onClick: async () => {
          try {
            await data.createCheckIn({
              uid: profile.uid,
              memberName: profile.name,
              memberEmail: profile.email,
              site,
              coords: { lat: position.lat, lng: position.lng },
              distance,
            });
            toast(`${calc.timeHM(new Date())} 출근을 기록했습니다.`);
            refresh();
          } catch (error) {
            toast(data.errorMessage(error), "error");
            return false;
          }
          return true;
        },
      },
    ],
  });
}

/* ---------------- 퇴근 확인창 ---------------- */

function promptClockOut({ refresh, record, reference, distance, position }) {
  /* 12:00 이전에는 일반 퇴근 대신 조퇴로만 기록합니다. */
  const earlyLeave = calc.isCheckoutLocked(record.checkIn);
  const now = new Date();
  /* 현장 반경 밖에서 누르는 퇴근은 ‘거리 외’ 퇴근으로 표시합니다 (공수·정산은 그대로). */
  const radius = Number(reference.radius) || 200;
  const offSite = !earlyLeave && distance != null && distance > radius;
  const offSiteLabel = calc.offSiteCheckoutLabel(now);
  const split = calc.splitWork(record.checkIn, now);
  const body = el(
    "div",
    { class: "geo-result" },
    el(
      "div",
      { class: "geo-badge geo-badge--info" },
      el("span", { class: "geo-badge__icon", html: icons.walk }),
      el(
        "div",
        {},
        el("strong", {}, `현장 ${AUTO_RADIUS_M}m 밖`),
        el("span", {}, reference.fromCheckIn ? `출근 위치에서 약 ${calc.fmtDistance(distance)}` : `현장까지 약 ${calc.fmtDistance(distance)}`)
      )
    ),
    el(
      "dl",
      { class: "kv" },
      kvRow("현장", reference.name),
      kvRow("출근", calc.timeHM(record.checkIn)),
      kvRow("근무 시간", calc.fmtElapsed(record.checkIn, now)),
      kvRow(earlyLeave ? "지금 조퇴하면" : "지금 퇴근하면", `${calc.fmtGongsu(split.gongsu)}공수`)
    ),
    earlyLeave
      ? el(
          "p",
          { class: "inline-warn" },
          `${calc.checkoutOpenLabel()} 이전이라 일반 퇴근 대신 ‘조퇴’로 기록됩니다.`
        )
      : el(
          "p",
          { class: offSite ? "inline-info" : "muted small" },
          offSite
            ? `현장 반경(${radius}m) 밖에서 누르는 퇴근이라 ‘${offSiteLabel}’로 기록됩니다. 기록 시각은 누른 시각 그대로 남고, 공수·정산은 보통 퇴근과 같이 계산됩니다. 아직 현장에 있다면 ‘계속 근무’를 눌러 주세요.`
            : "퇴근하기를 누르면 지금 시각으로 기록됩니다. 아직 현장에 있다면 ‘계속 근무’를 눌러 주세요."
        )
  );

  openModal({
    title: "👋 현장에서 벗어났어요",
    subtitle: earlyLeave
      ? `${reference.name} · 약 ${calc.fmtDistance(distance)} · ${calc.checkoutOpenLabel()} 이전이라 조퇴로 처리합니다`
      : `${reference.name} · 약 ${calc.fmtDistance(distance)} · 지금 퇴근 처리할까요?`,
    body,
    actions: [
      { label: "계속 근무", kind: "ghost" },
      {
        label: earlyLeave ? "조퇴 기록하기" : "퇴근하기",
        kind: "primary",
        onClick: async () => {
          try {
            const at = new Date();
            const actual = calc.splitWork(record.checkIn, at);
            const asEarlyLeave = earlyLeave || calc.isCheckoutLocked(record.checkIn);
            const markOffSite = !asEarlyLeave && distance != null && distance > radius;
            await data.checkOutRecord(record, {
              coords: { lat: position.lat, lng: position.lng },
              distance,
              earlyLeave: asEarlyLeave,
              offSite: markOffSite,
            });
            toast(
              asEarlyLeave
                ? `조퇴를 기록했습니다. 오늘 공수 ${calc.fmtGongsu(actual.gongsu)}`
                : markOffSite
                  ? `${calc.offSiteCheckoutLabel(at)} 퇴근을 기록했습니다. 오늘 공수 ${calc.fmtGongsu(actual.gongsu)}`
                  : `퇴근을 기록했습니다. 오늘 공수 ${calc.fmtGongsu(actual.gongsu)}`
            );
            refresh();
          } catch (error) {
            toast(data.errorMessage(error), "error");
            return false;
          }
          return true;
        },
      },
    ],
  });
}
