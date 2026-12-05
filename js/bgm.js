// 배경음악(BGM): 발표자·폰 리모컨에서 켜고 끄면, 송출 화면(예배당 PC)이 서서히 켜고 서서히 끔
//   live/bgm = { id, title, playing, vol(0~100), at, by }
//   같은 PC 안에서는 인터넷이 끊겨도 BroadcastChannel로 바로 전달
import { rtdb, ref, onValue, set } from "./firebase.js";

const PATH = "live/bgm";
const bc = "BroadcastChannel" in self ? new BroadcastChannel("woori-bgm") : null;
const FADE_IN = 3000, FADE_OUT = 4000, FADE_SWAP = 1500, FADE_VOL = 800;
export const DEFAULT_VOL = 40;

let last = null;
const listeners = new Set();
function emit(v) {
  if (v && last && (v.at || 0) < (last.at || 0)) return;   // 늦게 온 옛 상태는 무시
  if (v && last && v.at === last.at && v.by === last.by && v.playing === last.playing && v.vol === last.vol && v.id === last.id) return;   // 같은 소식이 두 길로 옴
  last = v || null;
  listeners.forEach((fn) => fn(last));
}
if (bc) bc.onmessage = (e) => emit(e.data);
let unsub = null;

/** fn(상태) — 처음 한 번 + 바뀔 때마다 */
export function watchBgm(fn) {
  listeners.add(fn);
  if (!unsub) unsub = onValue(ref(rtdb, PATH), (snap) => emit(snap.val()), () => {});
  if (last) fn(last);
  return () => listeners.delete(fn);
}

/** 상태 바꾸기 (now: 서버 기준 시각) */
export function setBgm(patch, now, who = "") {
  const next = { id: "", title: "", playing: false, vol: DEFAULT_VOL, ...(last || {}), ...patch, at: Math.round(now || Date.now()), by: who.slice(0, 40) };
  emit(next);
  if (bc) bc.postMessage(next);
  return set(ref(rtdb, PATH), next);   // 인터넷이 끊겨 있으면 다시 연결될 때 보내짐
}

/* ---------- 송출 화면: 실제로 소리 내기 ---------- */
export function createBgmPlayer({ srcOf, onBlocked = () => {}, onError = () => {} }) {
  const audio = new Audio();
  audio.loop = true; audio.preload = "auto"; audio.volume = 0;
  const blobs = new Map();
  let curId = null, fade = null, token = 0, pending = null;
  const retry = new Map();

  const ramp = (to, ms) => new Promise((done) => {
    clearInterval(fade);
    const from = audio.volume, t0 = performance.now();
    if (ms <= 0 || Math.abs(to - from) < 0.005) { audio.volume = to; return done(); }
    fade = setInterval(() => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      audio.volume = Math.max(0, Math.min(1, from + (to - from) * k));
      if (k >= 1) { clearInterval(fade); done(); }
    }, 40);
  });

  /** 파일을 통째로 받아 두기 (예배 중 인터넷이 끊겨도 계속 나오게) */
  async function load(id) {
    if (blobs.has(id)) return blobs.get(id);
    const url = await srcOf(id);
    if (!url) return null;
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error("HTTP " + r.status);
      const u = URL.createObjectURL(await r.blob());
      blobs.set(id, u); return u;
    } catch (e) { return url; }
  }

  async function apply(st) {
    const my = ++token;
    if (!st || !st.id || !st.playing) {          // 끄기: 서서히 줄이고 멈춤 (다시 켜면 이어서)
      pending = null;
      if (!audio.paused) { await ramp(0, FADE_OUT); if (my === token) audio.pause(); }
      return;
    }
    const vol = Math.max(0, Math.min(1, (st.vol ?? DEFAULT_VOL) / 100));
    if (curId !== st.id) {                       // 다른 곡: 지금 곡을 줄이고 새 곡을 처음부터
      if (!audio.paused) { await ramp(0, FADE_SWAP); if (my !== token) return; audio.pause(); }
      const src = await load(st.id);
      if (my !== token) return;
      if (!src) {   // 확정 직후라 아직 준비 중: 20초마다 다시 보고, 준비되면 (그때도 켜기 상태면) 저절로 시작
        const tries = (retry.get(st.at) || 0) + 1; retry.set(st.at, tries);
        onError(`'${st.title || "배경음악"}'을 준비하는 중입니다 (확정하고 3~4분). ${tries <= 18 ? "준비되면 저절로 시작합니다." : "확정을 다시 눌러 주세요."}`);
        if (tries <= 18) setTimeout(() => { if (my === token) apply(st); }, 20000);
        return;
      }
      audio.src = src; curId = st.id; audio.volume = 0;
    }
    if (audio.paused) {
      audio.volume = 0;
      try { await audio.play(); onBlocked(false); }
      catch (e) {
        if (e && e.name === "NotAllowedError") { pending = st; onBlocked(true); }
        else onError("배경음악을 재생하지 못했습니다: " + (e && e.message || e));
        return;
      }
      if (my !== token) return;
      await ramp(vol, FADE_IN);
    } else await ramp(vol, FADE_VOL);
  }

  return {
    apply,
    preload: (ids) => ids.forEach((id) => load(id)),
    /** 화면을 한 번 누른 뒤 (브라우저의 자동 재생 막힘 풀기) */
    unlock() { if (pending) { const p = pending; pending = null; apply(p); } },
  };
}

/* ---------- 발표자·리모컨: 🎵 단추 ---------- */
/**
 * el 안에 [곡 고르기] [▶ 서서히 켜기 / ⏸ 서서히 끄기] [－] 40% [＋] 를 그림
 * tracks(): 이번 주 곡 목록 [{id, title}] · now(): 서버 기준 시각
 */
export function mountBgmControls(el, { tracks, now, who, onError = () => {} }) {
  el.innerHTML = `<div class="bgm-empty">🎵 배경음악 — 이번 주에 고른 곡이 없습니다. 주간 준비 4번 칸 <b>🎵 배경음악</b>에서 곡을 체크하고 [확정하기]를 누르세요.</div><div class="bgm-top"><span class="bgm-ic">🎵</span><select class="bgm-sel" aria-label="배경음악 고르기"></select></div>
    <div class="bgm-row"><button type="button" class="btn bgm-play">▶ 서서히 켜기</button>
    <button type="button" class="btn bgm-dn" aria-label="소리 작게">－</button><span class="bgm-vol">40%</span><button type="button" class="btn bgm-up" aria-label="소리 크게">＋</button></div>`;
  const q = (c) => el.querySelector(c);
  let st = null;
  const send = (patch) => setBgm(patch, now(), who).catch((e) => onError("배경음악 단추가 전달되지 않았습니다: " + (e && e.message || e)));
  function render() {
    const list = tracks() || [];
    el.hidden = false;
    el.classList.toggle("empty", !list.length);
    const cur = q(".bgm-sel").value;
    q(".bgm-sel").innerHTML = list.map((t) => `<option value="${t.id}">${String(t.title || "").replace(/</g, "&lt;")}</option>`).join("");
    const want = st && list.some((t) => t.id === st.id) ? st.id : cur && list.some((t) => t.id === cur) ? cur : (list[0] || {}).id;
    if (want) q(".bgm-sel").value = want;
    const playing = !!(st && st.playing);
    q(".bgm-play").textContent = playing ? "⏸ 서서히 끄기" : "▶ 서서히 켜기";
    q(".bgm-play").classList.toggle("on", playing);
    q(".bgm-vol").textContent = `${st ? st.vol ?? DEFAULT_VOL : DEFAULT_VOL}%`;
  }
  const pick = () => (tracks() || []).find((t) => t.id === q(".bgm-sel").value) || (tracks() || [])[0];
  q(".bgm-play").onclick = () => {
    const t = pick(); if (!t) return;
    if (st && st.playing) send({ playing: false });
    else send({ id: t.id, title: t.title || "", playing: true });
  };
  q(".bgm-sel").onchange = () => { const t = pick(); if (t && st && st.playing) send({ id: t.id, title: t.title || "", playing: true }); };
  const vol = (d) => send({ vol: Math.max(0, Math.min(100, ((st && st.vol) ?? DEFAULT_VOL) + d)) });
  q(".bgm-dn").onclick = () => vol(-10);
  q(".bgm-up").onclick = () => vol(10);
  watchBgm((s) => { st = s; render(); });
  render();
  return { render };
}
