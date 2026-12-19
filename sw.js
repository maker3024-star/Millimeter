/* 밀리미터 출석부 — 서비스 워커 (홈 화면 추가·빠른 재실행용)
   - 같은 출처의 정적 파일만 캐시합니다. Firebase 통신(firestore 등)은 캐시하지 않습니다.
   - 네트워크 우선: 온라인일 때는 항상 최신 파일을 받고, 오프라인일 때만 캐시를 사용합니다. */

const CACHE = "mm-attendance-v32";
const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./firebase-config.js",
  "./manifest.webmanifest",
  "./lib/calc.js",
  "./lib/permissions.js",
  "./lib/alerts.js",
  "./lib/data.js",
  "./lib/geo.js",
  "./lib/proximity.js",
  "./lib/ui.js",
  "./views/attendance.js",
  "./views/records.js",
  "./views/record-edit.js",
  "./views/sites.js",
  "./views/team.js",
  "./views/settle.js",
  "./views/site-expenses.js",
  "./views/statement.js",
  "./views/profile.js",
  "./views/notices.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-32.png",
  "./icons/logo-mark.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => undefined);
        }
        return response;
      })
      .catch(() => caches.match(request).then((cached) => cached || caches.match("./index.html")))
  );
});
