// 영상 화면: 유튜브 주소 또는 드라이브 영상 파일(.mp4 등)을 예배 순서 안에서 재생
// - 재생 상태는 실시간 상태(live.state.video)에 "몇 초 위치에서 · 언제부터 · 재생/멈춤"으로만 저장
//   { key: "덱ID:슬라이드번호", playing, pos(초), at(서버 기준 ms) }
// - 송출 화면은 그 값으로 "지금 몇 초여야 하는지" 계산해 스스로 맞춤 → 늦게 켜도 같은 장면
// - 발표자·폰 리모컨은 재생/멈춤/처음부터 버튼으로 이 값만 바꿈

/** 유튜브 주소 → 영상 ID (11자). 아니면 "" */
export function ytId(url) {
  const s = String(url || "").trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  const m = s.match(/(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/))([\w-]{11})/);
  return m ? m[1] : "";
}
/** 유튜브 주소의 시작 시각(t=90, t=1m30s) → 초 */
export function ytStart(url) {
  const m = String(url || "").match(/[?&#](?:t|start)=(\d+h)?(\d+m)?(\d+)s?/);
  if (!m) return 0;
  return (parseInt(m[1]) || 0) * 3600 + (parseInt(m[2]) || 0) * 60 + (parseInt(m[3]) || 0);
}
export const ytThumb = (id) => `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`;
export const driveThumb = (id) => `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w1280`;
/** 드라이브 영상 파일 직접 재생 주소 (파일이 '링크가 있는 사용자 보기'로 공유되어 있어야 함) */
export const driveVideoUrl = (id) => `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`;

/** 상태 → 지금 있어야 할 재생 위치(초) */
export function videoPos(v, now) {
  if (!v) return 0;
  return Math.max(0, (+v.pos || 0) + (v.playing ? (now - (+v.at || now)) / 1000 : 0));
}
export const fmtTime = (sec) => { const s = Math.floor(sec); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/* ---------- 발표자·리모컨: 버튼으로 상태 바꾸기 ---------- */
export function videoControls(live, getSlide, go) {
  const key = () => `${live.state.deckId}:${live.state.index || 0}`;
  const cur = () => {
    const v = live.state.video;
    if (v && v.key === key()) return v;
    const s = getSlide();
    return { key: key(), playing: false, pos: (s && s.start) || 0, at: live.now() };
  };
  const pos = () => videoPos(cur(), live.now());
  const volOf = () => { const v = cur().vol; return v == null ? null : v; };
  const set = (playing, p, vol = volOf()) => go({ video: { key: key(), playing, pos: Math.max(0, p), at: live.now(), ...(vol == null ? {} : { vol: Math.round(vol) }) } });
  return {
    isVideo: () => { const s = getSlide(); return !!(s && s.type === "video" && live.state.mode === "slide"); },
    playing: () => !!cur().playing,
    pos,
    play: () => set(true, pos()),
    pause: () => set(false, pos()),
    toggle: () => set(!cur().playing, pos()),
    restart: () => set(cur().playing, (getSlide() && getSlide().start) || 0),
    back10: () => set(cur().playing, pos() - 10),
    fwd10: () => set(cur().playing, pos() + 10),
    seek: (p) => set(cur().playing, p),
    vol: () => { const v = volOf(); return v == null ? 100 : v; },
    setVol: (v) => set(cur().playing, pos(), Math.max(0, Math.min(100, v))),
    dur: () => { const s = getSlide(); return (s && s.dur) || 0; },
  };
}

/* ---------- 송출 화면: 실제 재생기 ---------- */
let ytApi = null;
export function loadYT() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (!ytApi) ytApi = new Promise((res, rej) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { try { prev && prev(); } catch (e) {} res(); };
    const sc = document.createElement("script");
    sc.src = "https://www.youtube.com/iframe_api";
    sc.onerror = () => { ytApi = null; rej(new Error("유튜브 재생기를 불러오지 못했습니다 (인터넷 확인)")); };
    document.head.appendChild(sc);
  });
  return ytApi;
}

/**
 * now(): 서버 기준 현재 시각(ms)
 * onSound(blocked): 브라우저가 소리를 막으면 true (화면을 한 번 클릭해야 함), 풀리면 false
 * onError(msg): 영상을 열 수 없을 때
 */
export function createVideoPlayer({ now, onSound = () => {}, onError = () => {}, muted = () => false }) {
  // muted(): true면 소리 없이만 재생 (성도 폰 화면의 기본값 — 🔊를 눌러야 소리)
  let cur = null;   // { key, slide, host, yt, video, ready, state }

  function destroy() {
    if (!cur) return;
    try { cur.yt && cur.yt.destroy(); } catch (e) {}
    try { if (cur.video) { cur.video.pause(); cur.video.removeAttribute("src"); cur.video.load(); } } catch (e) {}
    cur = null; onSound(false);
  }

  async function mount(host, slide, key) {
    destroy();
    const me = cur = { key, slide, host, ready: false, state: null };
    if (!host) return;
    if (slide.yt) {
      const div = document.createElement("div");
      div.className = "v-frame";
      host.appendChild(div);
      try { await loadYT(); } catch (e) { onError(e.message); return; }
      if (cur !== me) return;
      me.yt = new window.YT.Player(div, {
        videoId: slide.yt, width: "100%", height: "100%",
        playerVars: { autoplay: 0, controls: 0, rel: 0, modestbranding: 1, playsinline: 1, disablekb: 1, fs: 0, iv_load_policy: 3, start: Math.floor(slide.start || 0) },
        events: {
          onReady: () => { me.ready = true; apply(me.state); },
          onError: () => onError("유튜브 영상을 열 수 없습니다 (비공개이거나 퍼가기가 막힌 영상)"),
        },
      });
    } else if (slide.fileId) {
      const v = document.createElement("video");
      v.className = "v-frame";
      v.preload = "auto"; v.playsInline = true;
      v.addEventListener("loadedmetadata", () => { me.ready = true; apply(me.state); }, { once: true });
      v.addEventListener("error", () => onError("드라이브 영상을 열 수 없습니다. 파일이 크면 유튜브 '일부 공개'로 올려 주세요."));
      v.src = driveVideoUrl(slide.fileId);
      host.appendChild(v);
      me.video = v;
    }
  }

  function apply(state) {
    if (!cur) return;
    cur.state = state || { playing: false, pos: (cur.slide && cur.slide.start) || 0, at: now() };
    if (!cur.ready) return;
    const st = cur.state, want = videoPos(st, now()), playing = !!st.playing;
    const vol = st.vol == null ? 100 : st.vol;
    if (cur.yt) {
      const p = cur.yt;
      try { p.setVolume(vol); } catch (e) {}
      const t = (p.getCurrentTime && p.getCurrentTime()) || 0;
      if (Math.abs(t - want) > 1.5) p.seekTo(want, true);
      if (playing && muted()) { p.mute(); p.playVideo(); onSound(false); }
      else if (playing) {
        p.unMute(); p.playVideo();
        setTimeout(() => {   // 소리 때문에 재생이 막혔으면 소리 없이라도 재생 + 알림
          if (!cur || cur.yt !== p || !cur.state.playing) return;
          const s = p.getPlayerState();
          if (s !== 1 && s !== 3) { p.mute(); p.playVideo(); onSound(true); }
          else if (p.isMuted && !p.isMuted()) onSound(false);
        }, 1500);
      } else p.pauseVideo();
    } else if (cur.video) {
      const v = cur.video;
      v.volume = Math.max(0, Math.min(1, vol / 100));
      if (Math.abs(v.currentTime - want) > 1.5) { try { v.currentTime = want; } catch (e) {} }
      if (playing && muted()) { v.muted = true; v.play().catch(() => {}); onSound(false); }
      else if (playing) {
        v.muted = false;
        const pr = v.play();
        if (pr) pr.then(() => onSound(false)).catch((e) => {
          if (e.name === "NotAllowedError") { v.muted = true; v.play().catch(() => {}); onSound(true); }
        });
      } else v.pause();
    }
  }

  function unmute() {
    if (!cur) return;
    try { if (cur.yt) { cur.yt.unMute(); if (cur.state && cur.state.playing) cur.yt.playVideo(); } } catch (e) {}
    try { if (cur.video) { cur.video.muted = false; if (cur.state && cur.state.playing) cur.video.play().catch(() => {}); } } catch (e) {}
    onSound(false);
  }

  /** 소리 켜기/끄기 상태가 바뀐 뒤 다시 맞춤 */
  function refresh() {
    if (!cur) return;
    if (muted()) { try { cur.yt && cur.yt.mute(); } catch (e) {} try { if (cur.video) cur.video.muted = true; } catch (e) {} }
    else unmute();
  }

  return { get key() { return cur ? cur.key : null; }, mount, apply, destroy, unmute, refresh };
}
