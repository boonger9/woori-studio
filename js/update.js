// 새 버전 알림: 사이트가 새로 올라가면 화면 위에 "새 버전이 있습니다 — 눌러서 새로 고침" 띠를 띄움
//   예배 중에 저절로 새로 고치지는 않음 (목사님이 눌러야 바뀜)
const URL_V = "version.json";
let first = null, shown = false;

async function fetchV() {
  try {
    const r = await fetch(URL_V + "?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) return null;
    return (await r.json()).v || null;
  } catch (e) { return null; }
}

function banner() {
  if (shown) return; shown = true;
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = "🔄 새 버전이 있습니다 — 눌러서 새로 고침";
  b.style.cssText = "position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:99999;padding:10px 18px;border-radius:99px;border:0;background:#1a6fd6;color:#fff;font:700 15px/1.3 'Pretendard Variable',Pretendard,system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.3);cursor:pointer";
  b.onclick = async () => {
    b.textContent = "새로 고치는 중…";
    try { const regs = await navigator.serviceWorker?.getRegistrations?.(); await Promise.all((regs || []).map((r) => r.update().catch(() => {}))); } catch (e) {}
    location.reload();
  };
  document.body.appendChild(b);
}

async function check() {
  const v = await fetchV();
  if (!v) return;
  if (first == null) { first = v; return; }
  if (v !== first) banner();
}

/** 화면이 열릴 때 한 번 + 3분마다 + 폰에서 다시 앱으로 돌아올 때 */
export function watchUpdates() {
  check();
  setInterval(check, 3 * 60 * 1000);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
}
