// 슬라이드 그리기: 1920×1080 무대를 그려서 담는 칸 크기에 맞게 확대/축소
import { CHURCH } from "./config.js";

const W = 1920, H = 1080;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nl = (s) => esc(s).replace(/\n/g, "<br>");

function slideHTML(s) {
  if (!s) return `<div class="sl sl-black"></div>`;
  switch (s.type) {
    case "black":
      return `<div class="sl sl-black"></div>`;
    case "logo":
      return `<div class="sl sl-logo"><img src="${CHURCH.logo}" alt="${esc(CHURCH.name)}"></div>`;
    case "cover":
      return `<div class="sl sl-cover">
        <img class="cover-logo logo-w" src="${CHURCH.logo}" alt="">
        <div class="rule"><i></i></div>
        <div class="cover-title fit" data-max="120" data-min="60">${esc(s.title)}</div>
        <div class="cover-sub">${esc(s.subtitle || "")}</div></div>`;
    case "title":
      return `<div class="sl sl-title">
        ${s.section && s.section !== s.title ? `<div class="t-section">${esc(s.section)}</div>` : ""}
        <div class="t-main fit" data-max="140" data-min="64">${esc(s.title)}</div>
        ${s.subtitle ? `<div class="t-sub">${esc(s.subtitle)}</div>` : ""}
        ${s.note ? `<div class="t-note">${esc(s.note)}</div>` : ""}
        <img class="t-sign logo-w" src="${CHURCH.logo}" alt=""></div>`;
    case "text":
      return `<div class="sl sl-text">
        <div class="x-head"><span>${esc(s.title || s.section || "")}</span><span class="x-page">${esc(s.page || "")}</span></div>
        ${s.lines
          // 줄 위치가 정해진 고정 문구(사도신경 등): 한 줄이 꺾이지 않도록 글자 크기를 맞춤
          ? `<div class="x-body x-lines fit${s.align === "center" ? " x-center" : ""}" data-max="66" data-min="34">${
              String(s.body || "").split("\n").map((l) => `<div>${esc(l) || "&nbsp;"}</div>`).join("")}</div>`
          : `<div class="x-body fit" data-max="76" data-min="40">${nl(s.body)}</div>`}</div>`;
    case "hymn":
    case "responsive":
    case "gospel":
      // 악보 PPT·교독문 PPT 그림 (4:3)을 검은 바탕 가운데에
      return `<div class="sl sl-image"><img src="${esc(s.image)}" alt="${esc(slideLabel(s))}"></div>`;
    case "missing":
      return `<div class="sl sl-title">
        <div class="t-section">${esc(s.section || "")}</div>
        <div class="t-main fit" data-max="110" data-min="56">${esc(s.title || "")}</div>
        <div class="t-note">⚠ ${esc(s.message)}</div></div>`;
    case "image":
      return `<div class="sl sl-image"><img src="${esc(s.image)}" alt=""></div>`;
    case "lyric":
      return `<div class="sl sl-lyric">
        <div class="ly-head"><span>${esc(s.title || "")}</span><span>${esc(s.page || "")}</span></div>
        <div class="ly-body fit" data-max="96" data-min="48">${String(s.body || "").split("\n").map((l) => `<div>${esc(l)}</div>`).join("")}</div></div>`;
    case "external":
      // 강의·발표 PPT를 파워포인트로 직접 띄우는 차례: 프로젝터에는 교회 로고, 발표자·리모컨에는 안내
      return `<div class="sl sl-logo sl-external"><img src="${CHURCH.logo}" alt="">
        <div class="ext-note">🖥 <b>${esc(s.title || "강의 PPT")}</b><br>파워포인트에서 <b>F5</b>로 시작 → 끝나면 <b>Esc</b> → 여기서 [다음]</div></div>`;
    case "video": {
      // 발표자·리모컨 미리보기는 대표 그림만, 송출 화면은 .v-host 안에 실제 재생기를 붙임
      const poster = s.yt ? `https://i.ytimg.com/vi/${encodeURIComponent(s.yt)}/hqdefault.jpg`
        : s.fileId ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(s.fileId)}&sz=w1280` : "";
      return `<div class="sl sl-video">
        <div class="v-poster">${poster ? `<img src="${esc(poster)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}
          <div class="v-badge">▶ ${esc(s.title || "영상")}</div></div>
        <div class="v-host"></div></div>`;
    }
    default:
      return `<div class="sl sl-title"><div class="t-main">${esc(s.title || "")}</div></div>`;
  }
}

/** 글자가 칸을 넘치면 최소 크기까지 줄임. 최소 크기에서도 넘치면 data-overflow 표시 */
function fitAll(stage) {
  stage.querySelectorAll(".fit").forEach((el) => {
    const max = +el.dataset.max || 80, min = +el.dataset.min || 36;
    let size = max;
    el.style.fontSize = size + "px";
    const box = el.parentElement;
    const tooBig = () => el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2 || box.scrollHeight > box.clientHeight + 2;
    while (size > min && tooBig()) { size -= 2; el.style.fontSize = size + "px"; }
    el.toggleAttribute("data-overflow", tooBig());
  });
}

/**
 * container 안에 슬라이드를 그림. 같은 container에 다시 부르면 내용만 바뀜.
 * 반환값: 다시 그리기 함수
 */
export function mountStage(container) {
  container.classList.add("stage-wrap");
  const stage = document.createElement("div");
  stage.className = "stage";
  stage.style.width = W + "px";
  stage.style.height = H + "px";
  container.innerHTML = "";
  container.appendChild(stage);

  const scale = () => {
    const r = container.getBoundingClientRect();
    const k = Math.min(r.width / W, r.height / H) || 0.1;
    stage.style.transform = `translate(-50%, -50%) scale(${k})`;
  };
  new ResizeObserver(scale).observe(container);
  scale();

  return function draw(slide) {
    stage.innerHTML = slideHTML(slide);
    // 웹폰트가 늦게 오면 크기가 바뀌므로 폰트 준비 후 한 번 더 맞춤
    fitAll(stage);
    if (document.fonts && document.fonts.status !== "loaded") document.fonts.ready.then(() => fitAll(stage));
  };
}

/** 다음에 올 이미지들을 미리 받아 둠 (송출 중 끊김 방지) */
const preloaded = new Set();
export function preloadSlides(slides) {
  slides.forEach((s) => {
    const url = s && (s.image || (s.type === "logo" || s.type === "cover" ? CHURCH.logo : null));
    if (url && !preloaded.has(url)) { preloaded.add(url); const im = new Image(); im.src = url; }
  });
}

export function slideLabel(s) {
  if (!s) return "";
  if (s.type === "hymn") return `${s.no ? s.no + "장 " : ""}${s.title || ""}${s.verse ? ` · ${s.verse}절${s.refrain ? " 후렴" : ""}` : ""}${s.page ? " (" + s.page + ")" : ""}`;
  if (s.type === "gospel") return `찬양 ${s.title || ""}${s.lyric ? ` · “${s.lyric}”` : ""}${s.page ? " (" + s.page + ")" : ""}`;
  if (s.type === "responsive") return `교독문 ${s.no}번 ${s.title || ""}${s.page ? " (" + s.page + ")" : ""}`;
  if (s.type === "missing") return `⚠ ${s.message}`;
  if (s.type === "video") return `🎬 영상 ${s.title || ""}`;
  if (s.type === "lyric") return `찬양 ${s.title || ""} · “${String(s.body || "").split("\n")[0].slice(0, 24)}”${s.page ? " (" + s.page + ")" : ""}`;
  if (s.type === "external") return `🖥 파워포인트 ${s.title || ""}`;
  if (s.type === "logo") return "교회 로고";
  if (s.type === "black") return "검은 화면";
  return `${s.title || s.section || ""}${s.page ? " (" + s.page + ")" : ""}`;
}
