// 인쇄 공통 도구: 드라이브 PDF 받기 → (고른 쪽만) 그림으로 그려 → 인쇄
// 인쇄방(print.html)과 인쇄 대기 PC(print-station.html)가 함께 씀
import { db, doc, setDoc } from "./firebase.js";
import { callGas } from "./backend.js";

/** 인쇄 원본 종류
 *  { kind: "bulletin", date }            — 확정(검토) 주보 PDF
 *  { kind: "conti", date }               — 콘티 PDF (찬양/콘티 폴더)
 *  { kind: "workbook", folderId, fileId } — 워크북 원고(구글 문서·PDF) */
export async function fetchPdf(source) {
  const r = await callGas("printPdf", source);
  const bin = atob(r.base64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, name: r.name || "", url: r.url || "" };
}

/** "전체" · "" → 모든 쪽, "1-3, 5" → [1,2,3,5] (없는 쪽은 뺌) */
export function parsePages(spec, total) {
  const s = String(spec || "").replace(/\s/g, "").replace(/[~–—]/g, "-");
  if (!s || /^(전체|all|모두)$/i.test(s)) return Array.from({ length: total }, (_, i) => i + 1);
  const out = [];
  for (const part of s.split(/[,，.]/)) {
    if (!part) continue;
    const m = part.match(/^(\d+)(?:-(\d*))?$/);
    if (!m) throw new Error(`쪽 번호를 알아보지 못했습니다: "${part}" (예: 전체, 3, 1-4, 2,5-6)`);
    const a = +m[1], b = m[2] === undefined ? a : m[2] === "" ? total : +m[2];
    for (let p = Math.min(a, b); p <= Math.max(a, b); p++) if (p >= 1 && p <= total && !out.includes(p)) out.push(p);
  }
  if (!out.length) throw new Error(`고른 쪽이 없습니다 (이 PDF는 ${total}쪽)`);
  return out;
}

let pdfjsP = null;
function loadPdfjs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (!pdfjsP) pdfjsP = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = new URL("./vendor/pdf.min.js", import.meta.url).href;
    s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.min.js", import.meta.url).href; res(window.pdfjsLib); };
    s.onerror = () => { pdfjsP = null; rej(new Error("PDF 도구를 불러오지 못했습니다")); };
    document.head.appendChild(s);
  });
  return pdfjsP;
}

/** PDF 쪽 수 */
export async function pageCount(bytes) {
  const lib = await loadPdfjs();
  const pdf = await lib.getDocument({ data: bytes.slice() }).promise;
  const n = pdf.numPages; pdf.destroy(); return n;
}

/** PDF의 고른 쪽을 그림으로 → [{ url, wMm, hMm }] (약 170dpi) */
export async function renderPages(bytes, pagesSpec, onProgress = () => {}) {
  const lib = await loadPdfjs();
  const pdf = await lib.getDocument({ data: bytes.slice() }).promise;
  const pages = parsePages(pagesSpec, pdf.numPages);
  const out = [];
  for (const [k, p] of pages.entries()) {
    onProgress(k + 1, pages.length);
    const page = await pdf.getPage(p);
    const v1 = page.getViewport({ scale: 1 });
    const scale = 170 / 72;
    const vp = page.getViewport({ scale });
    const c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.92));
    out.push({ url: URL.createObjectURL(blob), wMm: v1.width / 72 * 25.4, hMm: v1.height / 72 * 25.4 });
    page.cleanup();
  }
  pdf.destroy();
  return { images: out, total: pages.length };
}

/** 그린 쪽들을 이 문서에서 인쇄 (copies부: 한 부씩 따로 인쇄 창/자동 인쇄) */
export async function printImages(images, { copies = 1, oneJob = false } = {}) {
  if (!images.length) throw new Error("인쇄할 쪽이 없습니다");
  const first = images[0];
  const land = first.wMm > first.hMm;
  document.querySelectorAll("#pk-print-area, #pk-print-style").forEach((el) => el.remove());   // 앞 인쇄가 남아 섞이지 않게
  const area = document.createElement("div");
  area.id = "pk-print-area";
  const style = document.createElement("style");
  style.id = "pk-print-style";
  style.textContent = `@media screen { #pk-print-area { position: fixed; left: -99999px; top: 0; } }
@media print { @page { size: ${first.wMm.toFixed(1)}mm ${first.hMm.toFixed(1)}mm; margin: 0; }
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
  body > *:not(#pk-print-area) { display: none !important; }
  #pk-print-area { display: block !important; }
  #pk-print-area .pk { width: ${first.wMm.toFixed(1)}mm; height: ${first.hMm.toFixed(1)}mm; page-break-after: always; break-after: page; display: flex; align-items: center; justify-content: center; overflow: hidden; }
  #pk-print-area .pk:last-child { page-break-after: auto; break-after: auto; }
  #pk-print-area img { width: 100%; height: 100%; object-fit: contain; } }`;
  // 한 번에 여러 부(이 기기 인쇄): 쪽을 부수만큼 반복. 홀수 쪽이면 양면 인쇄가 어긋나지 않게 빈 쪽을 끼움
  const seq = [];
  const n = oneJob ? copies : 1;
  for (let c = 0; c < n; c++) {
    images.forEach((im) => seq.push(im.url));
    if (oneJob && n > 1 && images.length % 2 === 1 && c < n - 1) seq.push("");
  }
  area.innerHTML = seq.map((u) => `<div class="pk">${u ? `<img src="${u}" alt="">` : ""}</div>`).join("");
  document.head.appendChild(style); document.body.appendChild(area);
  await Promise.all([...area.querySelectorAll("img")].map((im) => im.decode ? im.decode().catch(() => {}) : null));
  try {
    const times = oneJob ? 1 : copies;
    for (let i = 0; i < times; i++) { window.focus(); window.print(); await new Promise((r) => setTimeout(r, 1200)); }
  } finally {
    await new Promise((r) => setTimeout(r, 800));
    area.remove(); style.remove();
  }
  return { land };
}

/** 원본 → 받아서 → 고른 쪽 → 인쇄 (한 번에) */
export async function printSource(source, { pages = "", copies = 1, oneJob = false, onStep = () => {} } = {}) {
  onStep("PDF 받는 중…");
  const { bytes, name } = await fetchPdf(source);
  onStep("쪽을 그리는 중…");
  const { images } = await renderPages(bytes, pages, (k, n) => onStep(`쪽을 그리는 중… ${k}/${n}`));
  onStep("인쇄 창을 여는 중…");
  await printImages(images, { copies, oneJob });
  setTimeout(() => images.forEach((im) => URL.revokeObjectURL(im.url)), 60e3);
  return { name, pages: images.length };
}

/** 원본 PDF를 새 탭에서 보기 (팝업 막힘을 피하려고 창을 먼저 열어 둠) */
export async function openSource(source) {
  const win = window.open("", "_blank");
  try {
    const { bytes, name } = await fetchPdf(source);
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    if (win) win.location.href = url; else window.open(url, "_blank");
    return name;
  } catch (e) { if (win) win.close(); throw e; }
}

/* ---------- 인쇄 대기 PC로 보내기 (요청마다 문서 하나 → 겹쳐도 사라지지 않음) ---------- */
export async function sendJob(stationId, job) {
  const id = "pj-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const j = { ...job, id, station: stationId, status: "pending", at: Date.now() };
  await setDoc(doc(db, "printQueue", id), j);
  await setDoc(doc(db, "printKick", stationId), { at: Date.now(), id });   // 대기 PC를 바로 깨움
  return j;
}
