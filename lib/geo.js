/* =========================================================================
   위치(GPS) 유틸
   ========================================================================= */

const MESSAGES = {
  1: "위치 권한이 꺼져 있습니다. 브라우저 주소창 옆 설정에서 ‘위치’ 접근을 허용한 뒤 다시 시도해 주세요.",
  2: "위치를 확인할 수 없습니다. 실내라면 창가나 건물 밖에서 다시 시도해 주세요.",
  3: "위치 확인 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.",
};

export function isSecureContextOk() {
  return window.isSecureContext || location.protocol === "https:" || ["localhost", "127.0.0.1"].includes(location.hostname);
}

export function getPosition({ timeout = 15000, maximumAge = 0, highAccuracy = true } = {}) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("이 브라우저는 위치 기능을 지원하지 않습니다."));
      return;
    }
    if (!isSecureContextOk()) {
      reject(new Error("위치 기능은 https 주소에서만 동작합니다. 관리자에게 https 배포를 요청해 주세요."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: Math.round(position.coords.accuracy || 0),
          at: new Date(),
        }),
      (error) => reject(new Error(MESSAGES[error.code] || "위치를 가져오지 못했습니다. 다시 시도해 주세요.")),
      { enableHighAccuracy: highAccuracy, timeout, maximumAge }
    );
  });
}

/** 출근/퇴근 판정: 현장 반경 안이면 통과 */
export function evaluatePosition({ position, site }) {
  if (!site || site.lat == null || site.lng == null) {
    return { ok: false, distance: null, reason: "현장 좌표가 등록되어 있지 않습니다. 관리자에게 현장 등록을 요청하세요." };
  }
  const distance = distanceBetween(position, site);
  const radius = Number(site.radius) || 200;
  if (distance == null) return { ok: false, distance: null, reason: "거리 계산에 실패했습니다." };
  if (distance > radius) {
    return {
      ok: false,
      distance,
      reason: `현장에서 ${Math.round(distance - radius)}m 벗어났습니다. (현재 ${Math.round(distance)}m / 허용 ${radius}m)`,
    };
  }
  return { ok: true, distance, reason: "" };
}

function distanceBetween(a, b) {
  const R = 6371000;
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(Number(b.lat) - Number(a.lat));
  const dLng = rad(Number(b.lng) - Number(a.lng));
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  const value = 2 * R * Math.asin(Math.sqrt(s));
  return Number.isFinite(value) ? Math.round(value) : null;
}
