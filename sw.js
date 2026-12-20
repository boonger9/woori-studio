// 예배 스튜디오 · 인터넷이 끊겨도 버티기 (서비스 워커)
// - 화면 코드(HTML·JS·CSS)는 '먼저 인터넷, 안 되면 저장본' → 평소에는 늘 최신, 끊기면 마지막 저장본
// - 찬송·교독·설교 그림(media/*.webp)은 '저장본 먼저, 뒤에서 새로 받기' → 예배 중 빠르고, 끊겨도 나옴
// - Firebase 프로그램·글꼴(다른 사이트)도 저장해 둠
// - 로그인·데이터베이스·Apps Script·유튜브·드라이브 요청은 건드리지 않음
const VERSION = "woori-sw-37";
const SHELL = [
  "./", "index.html", "presenter.html", "display.html", "live.html", "remote.html", "stage.html", "overlay.html",
  "css/studio.css", "manifest.webmanifest",
  "assets/logo.png", "assets/icon-180.png", "assets/icon-192.png",
  "js/config.js", "js/firebase.js", "js/live.js", "js/deck.js", "js/render.js", "js/media.js",
  "js/video.js", "js/stage.js", "js/fixed.js", "js/themes.js", "js/bgm.js", "js/update.js", "js/timing.js", "js/printkit.js", "js/viewers.js", "js/vendor/qrcode.mjs", "js/theme.js", "service.html", "js/itemkit.js",
];

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: "reload" })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

const SKIP = /(firestore\.googleapis|firebasedatabase\.app|firebaseio\.com|identitytoolkit|securetoken|googleapis\.com\/(?!css)|script\.google|youtube|ytimg|drive\.google|usercontent\.google|raw\.githubusercontent|accounts\.google)/;

async function networkFirst(req, ms = 4000) {
  const c = await caches.open(VERSION);
  try {
    // 브라우저 임시 저장(10분)을 건너뛰고 늘 서버에 확인 → 새 버전 배포 직후 화면(HTML)과 코드(JS)가 서로 다른 버전으로 섞이지 않게
    let f;
    try { f = fetch(req, { cache: "no-cache" }); } catch (er) { f = fetch(req); }
    const res = await Promise.race([f, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
    if (res && res.ok) c.put(req, res.clone()).catch(() => {});
    return res;
  } catch (e) {
    const hit = await c.match(req, { ignoreSearch: true });
    if (hit) return hit;
    throw e;
  }
}

async function cacheFirstRefresh(req) {
  const c = await caches.open(VERSION);
  const hit = await c.match(req);
  const update = fetch(req).then((res) => { if (res && (res.ok || res.type === "opaque")) c.put(req, res.clone()).catch(() => {}); return res; });
  if (hit) { update.catch(() => {}); return hit; }
  return update;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (SKIP.test(url.href)) return;
  const same = url.origin === self.location.origin;
  if (same && /\/media\/.+\.webp$/.test(url.pathname)) { e.respondWith(cacheFirstRefresh(req)); return; }
  if (same && /\/media\/bgm-/.test(url.pathname)) {   // 배경음악: 파일 이름이 곡마다 고정 → 한 번 받으면 저장본 (부분 요청은 그대로 통과)
    if (req.headers.has("range")) return;
    e.respondWith(caches.open(VERSION).then(async (c) => (await c.match(req)) || fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()).catch(() => {}); return res; })));
    return;
  }
  if (same) { e.respondWith(networkFirst(req)); return; }
  if (/gstatic\.com\/firebasejs|cdn\.jsdelivr\.net|fonts\.(googleapis|gstatic)\.com/.test(url.href)) {
    e.respondWith(cacheFirstRefresh(req)); return;
  }
});
