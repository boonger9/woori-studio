// 성도 폰 화면 (live.html) — 접속한 폰 세기, 교회 유튜브 채널 설정, QR
// - live/viewers/<폰 번호> = { at, home }  : 폰이 화면을 닫거나 인터넷이 끊기면 저절로 지워짐
// - live/config = { yt, ytTitle, delay, at } : 누구나 읽기, 목사님 계정만 쓰기
import { rtdb, ref, onValue, set, onDisconnect } from "./firebase.js";
import qrcode from "./vendor/qrcode.mjs";

/** Firebase 무료 요금제(Spark)는 동시에 100대까지 — 프로젝터·리모컨 몫을 남기고 80명부터 경고 */
export const VIEWER_WARN = 80;

/** 성도 폰 화면 주소 (지금 사이트 기준) */
export const liveUrl = () => new URL("live.html", location.href).href.replace(/[?#].*$/, "");

/** 이 폰을 '보는 중'으로 알림. setHome(true/false)로 집/예배당 바꿈 */
export function announceViewer({ home = false } = {}) {
  let id = "";
  try { id = sessionStorage.getItem("woori-studio:viewer") || ""; } catch (e) {}
  if (!id) {
    id = "v" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    try { sessionStorage.setItem("woori-studio:viewer", id); } catch (e) {}
  }
  const r = ref(rtdb, "live/viewers/" + id);
  let isHome = !!home, on = false;
  const write = () => set(r, { at: Date.now(), home: isHome }).catch(() => {});
  onValue(ref(rtdb, ".info/connected"), (snap) => {
    on = snap.val() === true;
    if (!on) return;
    onDisconnect(r).remove().then(write).catch(() => {});
  });
  return { setHome(h) { isHome = !!h; if (on) write(); } };
}

/** 지금 보는 폰 수 → fn({ total, home }) */
export function watchViewers(fn) {
  return onValue(ref(rtdb, "live/viewers"), (snap) => {
    let total = 0, home = 0;
    Object.values(snap.val() || {}).forEach((v) => { total++; if (v && v.home) home++; });
    fn({ total, home });
  }, () => fn(null));
}

export function watchLiveConfig(fn) {
  return onValue(ref(rtdb, "live/config"), (snap) => fn(snap.val() || {}), () => fn({}));
}

export async function saveLiveConfig(cfg) {
  try { await set(ref(rtdb, "live/config"), { ...cfg, at: Date.now() }); }
  catch (e) {
    if (/permission/i.test(String(e && (e.code || e.message)))) throw new Error("저장 권한이 없습니다. Firebase 실시간 규칙을 새로 게시했는지 확인해 주세요 (주간 준비 → 🩺 점검).");
    throw e;
  }
}

/** 붙여 넣은 글에서 채널 ID(UC…) 꺼내기 — 없으면 "" (@이름은 Apps Script로 찾아야 함) */
export const ytChannelOf = (text) => ((String(text || "").match(/(UC[\w-]{22})/) || [])[1] || "");

/** QR 그림 (SVG 글자) */
export function qrSvg(text, cell = 8) {
  const q = qrcode(0, "M");
  q.addData(text); q.make();
  return q.createSvgTag({ cellSize: cell, margin: cell * 4, scalable: true });
}
export function qrDataUrl(text, cell = 12) {
  const q = qrcode(0, "M");
  q.addData(text); q.make();
  return q.createDataURL(cell, cell * 4);
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/**
 * 발표자·리모컨 위쪽에 [📱 성도 폰 0명] 단추를 붙이고, 누르면 QR·설정 창을 엶
 * canEdit: 유튜브 채널 설정까지 보이기 (로그인한 화면)
 * resolveYt(url): @이름 → 채널 ID (Apps Script) — 없으면 UC… 직접 붙여 넣기만
 */
export function mountViewerButton(host, { canEdit = true, resolveYt = null, short = false } = {}) {
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "btn viewers-btn"; btn.id = "viewers-btn";
  btn.title = "성도들이 폰으로 예배 화면 보기 — QR 띄우기 · 지금 보는 사람 수";
  btn.textContent = "📱 성도 폰";
  host.appendChild(btn);

  let count = null, cfg = {};
  const paint = () => {
    const n = count ? count.total : 0;
    btn.textContent = short ? `📱${n}` : `📱 성도 폰 ${n}명`;
    btn.classList.toggle("warn", n >= VIEWER_WARN);
    const box = document.getElementById("vw-count");
    if (box) box.innerHTML = !count ? "접속 수를 읽지 못했습니다 (실시간 규칙 게시 필요)"
      : `지금 <b>${count.total}명</b>이 보고 있습니다${count.home ? ` (집에서 ${count.home}명)` : ""}` +
        (count.total >= VIEWER_WARN ? `<div class="vw-warn">⚠ 무료 요금제는 동시에 100대까지입니다. 더 늘어나면 폰 리모컨이 연결되지 않을 수 있으니, 리모컨 대신 발표자 PC로 넘기세요.</div>` : "");
  };
  watchViewers((c) => { count = c; paint(); });
  watchLiveConfig((c) => { cfg = c || {}; fill(); });

  const dlg = document.createElement("dialog");
  dlg.className = "vw-dlg";
  const url = liveUrl();
  dlg.innerHTML = `<form method="dialog" class="vw-close"><button class="btn" aria-label="닫기">✕ 닫기</button></form>
    <h2>📱 성도 폰으로 예배 화면 보기</h2>
    <div class="vw-grid">
      <div class="vw-qr">${qrSvg(url)}</div>
      <div class="vw-side">
        <p class="vw-step"><b>①</b> 성도들이 폰 카메라로 이 QR을 찍으면 예배 화면이 열립니다. (로그인 없음)</p>
        <p class="vw-step"><b>②</b> 폰을 <b>가로로 눕히면</b> 글자가 크게 보입니다. 목사님이 넘기면 폰도 같이 넘어갑니다.</p>
        <p class="vw-step"><b>③</b> 예배당에서는 소리 없이, 집에서는 <b>🏠 집에서 보기</b>를 누르면 유튜브 생중계 소리와 함께 봅니다.</p>
        <div class="vw-url"><input readonly value="${esc(url)}" aria-label="성도 폰 화면 주소"><button type="button" class="btn" data-copy>주소 복사</button></div>
        <div class="vw-row"><a class="btn" download="성도폰화면-QR.png" href="${qrDataUrl(url)}">⬇ QR 그림 저장 (주보·단체방용)</a><button type="button" class="btn" data-print>🖨 QR 인쇄</button><a class="btn" href="${esc(url)}" target="_blank" rel="noopener">👀 미리 보기</a></div>
        <div class="vw-count" id="vw-count"></div>
      </div>
    </div>
    ${canEdit ? `<details class="vw-set"><summary>⚙ 집에서 보기 설정 (교회 유튜브 채널)</summary>
      <p class="vw-hint">OBS로 생중계하는 <b>교회 유튜브 채널 주소</b>를 붙여 넣으세요. 예) https://www.youtube.com/@교회이름 또는 UC로 시작하는 채널 ID<br>
      생중계 중일 때 성도 폰의 [🏠 집에서 보기]에 그 방송이 작은 창으로 나옵니다. 방송을 켜지 않았으면 "방송 전"으로 보입니다.</p>
      <div class="vw-row"><input type="text" id="vw-yt" placeholder="유튜브 채널 주소 붙여 넣기"><button type="button" class="btn primary" id="vw-save">저장</button></div>
      <div class="vw-row"><label>가사 늦추기 기본값 <input type="number" id="vw-delay" min="0" max="60" step="1" style="width:5em"> 초</label>
      <span class="vw-hint">유튜브는 실제보다 몇 초 늦게 나옵니다. 그만큼 성도 폰의 가사도 늦게 넘겨 소리와 맞춥니다. (보통 지연 15초 · 짧은 지연 8초 · 아주 짧은 지연 4초 — 유튜브 스튜디오의 '지연 시간' 설정에 맞추세요. 성도가 폰에서 직접 조절할 수도 있습니다.)</span></div>
      <div class="vw-msg" id="vw-msg"></div>
    </details>` : ""}`;
  document.body.appendChild(dlg);
  const q = (s) => dlg.querySelector(s);

  function fill() {
    if (!canEdit) return;
    const yt = q("#vw-yt"), dl = q("#vw-delay");
    if (document.activeElement !== yt) yt.value = cfg.yt ? `${cfg.ytTitle ? cfg.ytTitle + " · " : ""}${cfg.yt}` : "";
    if (document.activeElement !== dl) dl.value = String(cfg.delay ?? 15);
  }

  btn.onclick = () => { paint(); fill(); dlg.showModal(); };
  q("[data-copy]").onclick = async (e) => {
    try { await navigator.clipboard.writeText(url); e.target.textContent = "✔ 복사됨"; }
    catch (er) { q(".vw-url input").select(); e.target.textContent = "Ctrl+C로 복사"; }
    setTimeout(() => { e.target.textContent = "주소 복사"; }, 2500);
  };
  q("[data-print]").onclick = () => {
    const w = window.open("", "_blank");
    if (!w) return alert("새 창이 막혔습니다. 주소창 오른쪽의 팝업 허용을 눌러 주세요.");
    w.document.write(`<!doctype html><meta charset="utf-8"><title>성도 폰 화면 QR</title>
      <style>body{font-family:'Noto Sans KR',sans-serif;text-align:center;padding:40px}svg{width:9cm;height:9cm}h1{font-size:28pt;margin:0 0 10px}p{font-size:15pt;line-height:1.6}small{color:#666}</style>
      <h1>📱 폰으로 예배 화면 보기</h1>${qrSvg(url)}<p>폰 카메라로 QR을 찍어 주세요.<br>폰을 <b>가로로 눕히면</b> 글자가 크게 보입니다.<br>예배당에서는 폰 소리를 꺼 주세요.</p><small>${esc(url)}</small>
      <script>setTimeout(()=>print(),300)<\/script>`);
    w.document.close();
  };
  if (canEdit) {
    const msg = (t, bad) => { const m = q("#vw-msg"); m.textContent = t; m.className = "vw-msg" + (bad ? " bad" : ""); };
    q("#vw-save").onclick = async () => {
      const raw = q("#vw-yt").value.trim();
      const delay = Math.max(0, Math.min(60, Math.round(+q("#vw-delay").value || 0)));
      try {
        let id = ytChannelOf(raw), title = id && cfg.yt === id ? (cfg.ytTitle || "") : "";
        if (raw && !id) {
          if (!resolveYt) throw new Error("UC로 시작하는 채널 ID를 붙여 넣어 주세요.");
          msg("유튜브에서 채널을 찾는 중…");
          const r = await resolveYt(raw);
          id = r.id; title = r.title || "";
        }
        await saveLiveConfig({ yt: id || "", ytTitle: title.slice(0, 100), delay });
        msg(id ? `✔ 저장했습니다${title ? ` (${title})` : ""}. 성도 폰에 바로 적용됩니다.` : "✔ 저장했습니다 (유튜브 채널 없음).");
      } catch (e) { msg("⚠ " + (e && e.message || e), true); }
    };
  }
  return { open: () => btn.click() };
}
