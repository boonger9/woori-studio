// 배경음악(BGM): 발표자·폰 리모컨에서 켜고 끄면, 송출 화면(예배당 PC)이 서서히 켜고 서서히 끔
//   live/bgm = { id, title, playing, vol(0~100), pos(초), at, by }
//   지금 위치 = pos + (켜져 있으면 at 이후 흐른 시간)  ← 송출 화면과 발표자 화면이 같은 셈을 함
//   id가 "yt-…"이면 유튜브 영상(소리만), 아니면 드라이브 BGM 폴더의 음악 파일
//   같은 PC 안에서는 인터넷이 끊겨도 BroadcastChannel로 바로 전달
import { rtdb, ref, onValue, set, db, doc, onSnapshot, getDoc, setDoc } from "./firebase.js";
import { loadYT } from "./video.js";

const PATH = "live/bgm";
const bc = "BroadcastChannel" in self ? new BroadcastChannel("woori-bgm") : null;
const FADE_IN = 150, FADE_OUT = 4000, FADE_SWAP = 1500, FADE_VOL = 300;   // 켤 때는 바로(딸깍 소리만 없게 0.15초), 끌 때만 서서히
const STALE = 3 * 3600 * 1000;   // 3시간 넘게 지난 '켜기'는 지난 예배 것 → 꺼진 것으로 봄
export const DEFAULT_VOL = 40;
export const ytOf = (id) => (/^yt-/.test(String(id || "")) ? String(id).slice(3) : "");
export const fmt = (sec) => { const s = Math.max(0, Math.floor(sec || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

const isOn = (st, nowMs) => !!(st && st.id && st.playing && nowMs - (st.at || 0) < STALE);
/** 지금 몇 초 지점인가 (dur를 알면 반복 재생을 감안) */
export function bgmPos(st, nowMs, dur) {
  if (!st) return 0;
  let p = (+st.pos || 0) + (isOn(st, nowMs) ? Math.max(0, (nowMs - (st.at || 0)) / 1000) : 0);
  if (dur > 0) p %= dur;
  return p;
}

let last = null;
const listeners = new Set();
function emit(v) {
  if (v && last && (v.at || 0) < (last.at || 0)) return;   // 늦게 온 옛 상태는 무시
  if (v && last && v.at === last.at && v.by === last.by) return;   // 같은 소식이 두 길(같은 PC·인터넷)로 옴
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

let oldRules = false;   // Firebase 규칙이 옛것이면 위치(pos) 없이 보냄
/** 상태 바꾸기 (now: 서버 기준 시각) */
export async function setBgm(patch, now, who = "") {
  const t = Math.round(now || Date.now());
  const keep = !("pos" in patch) && last && isOn(last, t) && (!("id" in patch) || patch.id === last.id)
    ? { pos: bgmPos(last, t, 0) } : {};   // 소리 크기만 바꿀 때: 지금 위치 그대로 (처음으로 돌아가지 않게)
  const next = { id: "", title: "", playing: false, vol: DEFAULT_VOL, pos: 0, ...(last || {}), ...keep, ...patch, at: t, by: who.slice(0, 40) };
  next.pos = Math.max(0, Math.round((+next.pos || 0) * 10) / 10);
  emit(next);
  if (bc) bc.postMessage(next);
  const send = (v) => set(ref(rtdb, PATH), v);   // 인터넷이 끊겨 있으면 다시 연결될 때 보내짐
  const { pos, ...noPos } = next;
  if (oldRules) return send(noPos);
  try { await send(next); }
  catch (e) {
    if (!/permission/i.test(String(e && (e.code || e.message)))) throw e;
    oldRules = true;
    await send(noPos);
    throw new Error("Firebase 규칙을 새로 게시해야 폰 리모컨에서 '곡 위치 옮기기'가 됩니다 (켜기·끄기는 됩니다)");
  }
}

/** 영상이 재생될 때: 배경음악이 켜져 있으면 서서히 끄기 (끈 자리 기억) */
export function stopBgmForVideo(now, who) {
  const t = Math.round(now || Date.now());
  if (!isOn(last, t)) return Promise.resolve();
  return setBgm({ playing: false, pos: bgmPos(last, t, 0) + FADE_OUT / 1000 }, t, who).catch(() => {});
}

/* ---------- BGM 곡 목록 (확정하지 않아도 발표자·리모컨에서 바로 고름) : Firestore config/bgm ---------- */
export const driveAudioUrl = (id) => `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;
/** fn(목록, 숨긴 id 목록) */
export function watchLibrary(fn) {
  return onSnapshot(doc(db, "config", "bgm"), (s) => { const d = (s.exists() && s.data()) || {}; fn(d.tracks || [], d.hidden || []); }, () => fn([], []));
}
export async function getLibrary() {
  const d = (await getDoc(doc(db, "config", "bgm"))).data() || {};
  return { tracks: d.tracks || [], hidden: d.hidden || [] };
}
/** 목록에서 빼기 (드라이브 파일은 지우지 않음 · 다시 불러와도 안 나오게 숨김 목록에 둠) */
export async function removeFromLibrary(id) {
  const ref0 = doc(db, "config", "bgm");
  const d = (await getDoc(ref0)).data() || {};
  const hidden = [...new Set([...(d.hidden || []), id])].slice(-300);
  await setDoc(ref0, { tracks: (d.tracks || []).filter((t) => t.id !== id), hidden, updatedAt: Date.now() });
}
/** 곡 넣기·고치기 (같은 id는 새 것으로) */
export async function addToLibrary(items) {
  const ref0 = doc(db, "config", "bgm");
  const d = (await getDoc(ref0)).data() || {};
  const hidden = new Set(d.hidden || []);
  const map = new Map((d.tracks || []).map((t) => [t.id, t]));
  for (const t of items) if (t && t.id) { map.set(t.id, { ...(map.get(t.id) || {}), id: t.id, title: String(t.title || "배경음악").slice(0, 80), ...(t.dur ? { dur: Math.round(t.dur) } : {}) }); hidden.delete(t.id); }
  await setDoc(ref0, { tracks: [...map.values()].slice(-100), hidden: [...hidden], updatedAt: Date.now() });
}
/** 유튜브 영상의 제목·길이 (화면 밖 작은 재생기로, 소리 없이) */
export async function ytInfo(v) {
  await loadYT();
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-9999px;top:0;width:200px;height:113px";
  document.body.appendChild(host);
  const d = document.createElement("div"); host.appendChild(d);
  try {
    return await new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error("유튜브에서 답이 없습니다")), 15000);
      const pl = new window.YT.Player(d, { width: 200, height: 113, videoId: v, playerVars: { controls: 0 },
        events: {
          onReady: () => {
            pl.mute(); pl.playVideo();
            const t0 = Date.now();
            const iv = setInterval(() => {
              const dur = pl.getDuration ? pl.getDuration() : 0;
              const title = (pl.getVideoData && pl.getVideoData().title) || "";
              if ((dur > 0 && title) || Date.now() - t0 > 12000) { clearInterval(iv); clearTimeout(to); pl.stopVideo(); res({ dur: Math.round(dur), title }); }
            }, 300);
          },
          onError: (e) => { clearTimeout(to); rej(new Error(e.data === 101 || e.data === 150 ? "이 영상은 다른 사이트에서 재생할 수 없게 막혀 있습니다. 다른 영상을 골라 주세요." : "영상을 열 수 없습니다 (주소 확인)")); },
        } });
    });
  } finally { setTimeout(() => host.remove(), 500); }
}

/* ---------- 송출 화면: 실제로 소리 내기 ---------- */
const wait = (test, ms) => new Promise((res) => {
  const t0 = performance.now();
  const tick = () => { let ok = false; try { ok = test(); } catch (e) {} if (ok) return res(true); if (performance.now() - t0 > ms) return res(false); setTimeout(tick, 100); };
  tick();
});

/** 음악 파일 재생기 */
function fileEngine() {
  const a = new Audio();
  a.loop = true; a.preload = "auto"; a.volume = 0;
  let on = false;
  return {
    async load(src) { on = false; a.src = src; await wait(() => a.readyState >= 1 && a.duration > 0, 8000); },
    async play() { on = true; try { await a.play(); } catch (e) { on = false; throw e; } },
    pause() { on = false; a.pause(); },
    playing: () => on,
    get vol() { return a.volume; }, set vol(x) { a.volume = Math.max(0, Math.min(1, x)); },
    time: () => a.currentTime || 0,
    seek(t) { try { a.currentTime = t; } catch (e) {} },
    dur: () => (isFinite(a.duration) ? a.duration : 0),
  };
}

/** 유튜브 재생기 (화면에는 안 보이고 소리만) */
function ytEngine(host, onErr) {
  let p = null, made = null, v = 0, on = false;
  const make = () => made || (made = loadYT().then(() => new Promise((res) => {
    const d = document.createElement("div"); host.appendChild(d);
    p = new window.YT.Player(d, {
      width: 200, height: 113,
      playerVars: { controls: 0, disablekb: 1, playsinline: 1, rel: 0, fs: 0, iv_load_policy: 3 },
      events: {
        onReady: () => { p.setVolume(0); res(); },
        onStateChange: (e) => { if (e.data === 0 && on) { p.seekTo(0, true); p.playVideo(); } },   // 끝나면 처음부터 다시
        onError: (e) => onErr(e.data === 101 || e.data === 150 ? "이 유튜브 영상은 다른 곳에서 재생하는 것을 막아 두었습니다. 다른 영상을 쓰세요." : "유튜브 영상을 열지 못했습니다 (주소 확인)"),
      },
    });
  })));
  return {
    async load(id) { await make(); on = false; p.cueVideoById(id); await wait(() => p.getDuration() > 0, 8000); },
    async play() {
      on = true; p.setVolume(Math.round(v * 100)); p.playVideo();
      if (!(await wait(() => p.getPlayerState() === 1, 6000))) { on = false; p.pauseVideo(); const e = new Error("유튜브 재생이 시작되지 않았습니다"); e.name = "NotAllowedError"; throw e; }
    },
    pause() { on = false; if (p) p.pauseVideo(); },
    playing: () => on,
    get vol() { return v; }, set vol(x) { v = Math.max(0, Math.min(1, x)); if (p) p.setVolume(Math.round(v * 100)); },
    time: () => (p && p.getCurrentTime ? p.getCurrentTime() || 0 : 0),
    seek(t) { if (p) p.seekTo(t, true); },
    dur: () => (p && p.getDuration ? p.getDuration() || 0 : 0),
  };
}

/**
 * srcOf(id): 음악 파일 주소 (없으면 null) · now(): 서버 기준 시각
 * onBlocked(true): 브라우저가 소리를 막음 (화면을 한 번 눌러야 함)
 */
export function createBgmPlayer({ srcOf, now = () => Date.now(), onBlocked = () => {}, onError = () => {}, muted = () => false }) {
  // muted(): true면 곡은 흐름대로 따라가되 소리만 0 (성도 폰 화면 — 🔊를 눌러야 들림)
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:0;bottom:0;width:200px;height:113px;opacity:0;pointer-events:none;z-index:-1;overflow:hidden";
  document.body.appendChild(host);
  const fileEng = fileEngine();
  let ytEng = null;
  const yt = () => ytEng || (ytEng = ytEngine(host, onError));
  const blobs = new Map(), retry = new Map();
  let eng = null, curId = null, fade = null, token = 0, pending = null, last = null;

  const ramp = (to, ms) => new Promise((done) => {
    clearInterval(fade);
    const e = eng; if (!e) return done();
    const from = e.vol, t0 = performance.now();
    if (ms <= 0 || Math.abs(to - from) < 0.005) { e.vol = to; return done(); }
    fade = setInterval(() => {
      const k = Math.min(1, (performance.now() - t0) / ms);
      e.vol = from + (to - from) * k;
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
    if (!isOn(st, now())) {                       // 끄기: 서서히 줄이고 멈춤 (다시 켜면 그 자리부터)
      pending = null;
      if (eng && eng.playing()) { await ramp(0, FADE_OUT); if (my === token) eng.pause(); }
      return;
    }
    const vol = muted() ? 0 : Math.max(0, Math.min(1, (st.vol ?? DEFAULT_VOL) / 100));
    last = st;
    if (curId !== st.id) {                        // 다른 곡: 지금 곡을 줄이고 바꿈
      if (eng && eng.playing()) { await ramp(0, FADE_SWAP); if (my !== token) return; eng.pause(); }
      const v = ytOf(st.id);
      try {
        if (v) { await yt().load(v); if (my !== token) return; eng = yt(); }
        else {
          const src = await load(st.id);
          if (my !== token) return;
          if (!src) {   // 확정 직후라 아직 준비 중: 20초마다 다시 보고, 준비되면 (그때도 켜기 상태면) 저절로 시작
            const tries = (retry.get(st.at) || 0) + 1; retry.set(st.at, tries);
            onError(`'${st.title || "배경음악"}'을 준비하는 중입니다 (확정하고 3~4분). ${tries <= 18 ? "준비되면 저절로 시작합니다." : "확정을 다시 눌러 주세요."}`);
            if (tries <= 18) setTimeout(() => { if (my === token) apply(st); }, 20000);
            return;
          }
          await fileEng.load(src); if (my !== token) return; eng = fileEng;
        }
      } catch (e) { onError("배경음악을 열지 못했습니다: " + (e && e.message || e)); return; }
      curId = st.id; eng.vol = 0;
    }
    if (!eng.playing()) {
      eng.vol = 0;
      const target = bgmPos(st, now(), eng.dur());
      if (Math.abs(eng.time() - target) > 1) eng.seek(target);
      try { await eng.play(); onBlocked(false); }
      catch (e) {
        if (e && e.name === "NotAllowedError") { pending = st; onBlocked(true); }
        else onError("배경음악을 재생하지 못했습니다: " + (e && e.message || e));
        return;
      }
      if (my !== token) return;
      await ramp(vol, FADE_IN);
    } else {
      const target = bgmPos(st, now(), eng.dur());
      if (Math.abs(eng.time() - target) > 2) {   // 위치 옮기기: 잠깐 줄였다가 옮기고 다시 키움
        await ramp(0, 300); if (my !== token) return;
        eng.seek(bgmPos(st, now(), eng.dur()));
        await ramp(vol, 200);
      } else await ramp(vol, FADE_VOL);
    }
  }

  return {
    apply,
    preload: (ids) => ids.filter((id) => !ytOf(id)).forEach((id) => load(id)),
    /** 화면을 한 번 누른 뒤 (브라우저의 자동 재생 막힘 풀기) */
    unlock() { if (pending) { const p = pending; pending = null; apply(p); } },
    /** 소리 켜기/끄기가 바뀐 뒤 다시 맞춤 */
    refresh() { const p = pending || last; pending = null; if (p) apply(p); },
  };
}

/* ---------- 발표자·리모컨: 🎵 단추 ---------- */
/**
 * el 안에 [곡 고르기] [▶ 서서히 켜기 / ⏸ 서서히 끄기] [－] 40% [＋] 와 [⏮] 0:41 ━━●━━ 2:49 를 그림
 * tracks(): 이번 주 곡 목록 [{id, title, dur?}] · now(): 서버 기준 시각 · srcOf(id): 음악 파일 주소 (길이 알아내기용)
 */
export function mountBgmControls(el, { tracks, now, who, srcOf = () => null, onError = () => {} }) {
  el.innerHTML = `<div class="bgm-empty">🎵 배경음악 — 이번 주에 고른 곡이 없습니다. 주간 준비 4번 칸 <b>🎵 배경음악</b>에서 곡을 체크하고 [확정하기]를 누르세요.</div><div class="bgm-top"><span class="bgm-ic">🎵</span><select class="bgm-sel" aria-label="배경음악 고르기"></select></div>
    <div class="bgm-row"><button type="button" class="btn bgm-play">▶ 켜기</button>
    <span class="bgm-vic">🔈</span><input type="range" class="bgm-volr" min="0" max="100" step="1" value="40" aria-label="소리 크기 (끌어서 조절)"><span class="bgm-vol">40</span></div>
    <div class="bgm-prog"><button type="button" class="btn bgm-rew" title="처음부터">⏮</button><span class="bgm-t">0:00</span>
    <input type="range" class="bgm-seek" min="0" max="100" step="1" value="0" aria-label="곡 위치 (끌어서 옮기기)"><span class="bgm-d">-:--</span></div>
    <details class="bgm-add"><summary>＋ 곡 추가 · 빼기</summary><div class="bgm-addrow"><input type="url" class="bgm-yt" placeholder="유튜브 주소 붙여넣기"><button type="button" class="btn bgm-ytadd">추가</button></div>
    <div class="bgm-addrow"><button type="button" class="btn bgm-rm">✕ 지금 고른 곡을 목록에서 빼기</button></div><div class="bgm-addmsg"></div></details>`;
  const q = (c) => el.querySelector(c);
  let st = null, dragging = false, volDrag = false, volTimer = null;
  const durs = new Map();   // 곡 id → 길이(초)
  const send = (patch) => setBgm(patch, now(), who).catch((e) => onError(e && e.message ? e.message : "배경음악 단추가 전달되지 않았습니다"));
  let lib = [], hid = new Set();   // 확정 없이 넣은 곡들 (config/bgm) · 주간 준비에서 뺀 곡
  const list = () => { const a = (tracks() || []).filter((t) => !hid.has(t.id) || (st && st.id === t.id)); return [...a, ...lib.filter((t) => !a.some((x) => x.id === t.id))]; };
  const selId = () => q(".bgm-sel").value;
  const curTrack = () => list().find((t) => t.id === selId()) || list()[0];
  const durOf = (id) => durs.get(id) || (list().find((t) => t.id === id) || {}).dur || 0;

  /** 음악 파일 길이 알아내기 (소리는 안 냄) */
  async function probe(t) {
    if (!t || durs.has(t.id) || t.dur || ytOf(t.id)) return;
    durs.set(t.id, 0);
    try {
      const url = (await srcOf(t.id)) || driveAudioUrl(t.id);
      const a = new Audio(); a.preload = "metadata"; a.muted = true;
      a.onloadedmetadata = () => { if (isFinite(a.duration)) { durs.set(t.id, a.duration); tick(); } a.removeAttribute("src"); a.load(); };
      a.onerror = () => durs.delete(t.id);
      a.src = url;
    } catch (e) { durs.delete(t.id); }
  }

  function render() {
    const ts = list();
    el.hidden = false;
    el.classList.toggle("empty", !ts.length);
    const cur = selId();
    q(".bgm-sel").innerHTML = ts.map((t) => `<option value="${t.id}">${ytOf(t.id) ? "▶ " : ""}${String(t.title || "").replace(/</g, "&lt;")}</option>`).join("");
    const want = st && ts.some((t) => t.id === st.id) ? st.id : cur && ts.some((t) => t.id === cur) ? cur : (ts[0] || {}).id;
    if (want) q(".bgm-sel").value = want;
    const playing = isOn(st, now());
    q(".bgm-play").textContent = playing ? "⏸ 서서히 끄기" : "▶ 켜기";
    q(".bgm-play").classList.toggle("on", playing);
    el.classList.toggle("playing", playing);
    el.dataset.title = playing ? ((ts.find((t) => t.id === st.id) || {}).title || "") : "";
    if (!volDrag) { const v = st ? st.vol ?? DEFAULT_VOL : DEFAULT_VOL; q(".bgm-volr").value = String(v); q(".bgm-vol").textContent = String(v); }
    probe(curTrack());
    tick();
  }
  /** 0:41 ━━●━━ 2:49 */
  function tick() {
    const t = curTrack(); if (!t) return;
    const d = durOf(t.id);
    const p = st && st.id === t.id ? bgmPos(st, now(), d) : 0;
    q(".bgm-d").textContent = d ? fmt(d) : "-:--";
    q(".bgm-seek").max = String(Math.max(1, Math.floor(d || 600)));
    if (!dragging) { q(".bgm-seek").value = String(Math.floor(p)); q(".bgm-t").textContent = fmt(p); }
    q(".bgm-seek").style.setProperty("--p", `${d ? Math.min(100, (p / d) * 100) : 0}%`);
  }
  const timer = setInterval(() => { if (!el.isConnected) return clearInterval(timer); tick(); }, 500);

  q(".bgm-play").onclick = () => {
    const t = curTrack(); if (!t) return;
    if (isOn(st, now())) {   // 끈 자리를 기억 (서서히 줄어드는 4초 뒤 자리부터 다시 이어지게)
      const d = durOf(st.id), p = bgmPos(st, now(), d) + FADE_OUT / 1000;
      send({ playing: false, pos: d > 0 ? p % d : p });
    }
    else if (!st || st.id !== t.id) send({ id: t.id, title: t.title || "", playing: true, pos: 0 });
    else send({ playing: true, pos: +st.pos || 0 });   // 끈 자리부터 이어서
  };
  q(".bgm-sel").onchange = () => {
    const t = curTrack(); if (!t) return;
    send({ id: t.id, title: t.title || "", pos: 0, playing: isOn(st, now()) });   // 켜져 있으면 새 곡을 처음부터
  };
  q(".bgm-rew").onclick = () => { const t = curTrack(); if (t) send({ id: t.id, title: t.title || "", pos: 0, playing: isOn(st, now()) }); };
  const seek = q(".bgm-seek");
  seek.addEventListener("pointerdown", () => { dragging = true; });
  seek.addEventListener("input", () => { dragging = true; q(".bgm-t").textContent = fmt(+seek.value); });
  seek.addEventListener("change", () => {
    dragging = false;
    const t = curTrack(); if (!t) return;
    send({ id: t.id, title: t.title || "", pos: +seek.value, playing: isOn(st, now()) && st.id === t.id });
  });
  // 소리 크기: 끌면서 0.25초마다 바로 반영, 손을 떼면 마지막 값
  const vr = q(".bgm-volr");
  const sendVol = () => send({ vol: +vr.value });
  vr.addEventListener("pointerdown", () => { volDrag = true; });
  vr.addEventListener("input", () => { volDrag = true; q(".bgm-vol").textContent = vr.value; if (!volTimer) volTimer = setTimeout(() => { volTimer = null; sendVol(); }, 250); });
  vr.addEventListener("change", () => { clearTimeout(volTimer); volTimer = null; sendVol(); setTimeout(() => { volDrag = false; }, 400); });
  q(".bgm-rm").onclick = async () => {
    const t = curTrack(); if (!t) return;
    if (isOn(st, now()) && st.id === t.id) { q(".bgm-addmsg").textContent = "지금 나오는 곡은 먼저 끈 뒤에 빼세요."; return; }
    if (!confirm(`'${t.title}'을(를) 배경음악 목록에서 뺄까요?\n(드라이브 파일은 지우지 않습니다)`)) return;
    try { await removeFromLibrary(t.id); q(".bgm-addmsg").textContent = "✔ 뺐습니다: " + t.title; }
    catch (e) { q(".bgm-addmsg").textContent = "⚠ " + (e && e.message || e); }
  };
  q(".bgm-ytadd").onclick = async () => {
    const m = q(".bgm-yt").value.trim().match(/(?:youtu\.be\/|v=|\/shorts\/|\/live\/|\/embed\/)([\w-]{11})/) || q(".bgm-yt").value.trim().match(/^([\w-]{11})$/);
    if (!m) { q(".bgm-addmsg").textContent = "유튜브 주소를 알아보지 못했습니다."; return; }
    q(".bgm-addmsg").textContent = "확인하는 중…"; q(".bgm-ytadd").disabled = true;
    try {
      const info = await ytInfo(m[1]);
      const t = { id: "yt-" + m[1], title: info.title || "유튜브 " + m[1], dur: info.dur };
      await addToLibrary([t]);
      q(".bgm-yt").value = ""; q(".bgm-addmsg").textContent = "✔ 추가했습니다: " + t.title;
      setTimeout(() => { q(".bgm-sel").value = t.id; tick(); }, 300);
    } catch (e) { q(".bgm-addmsg").textContent = "⚠ " + (e && e.message || e); }
    finally { q(".bgm-ytadd").disabled = false; }
  };

  watchBgm((s) => { st = s; render(); });
  watchLibrary((l, h) => { lib = l; hid = new Set(h); render(); });
  render();
  return { render };
}
