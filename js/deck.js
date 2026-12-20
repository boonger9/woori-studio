// 예배 슬라이드 묶음(덱) 데이터: 불러오기, 저장, 자동 분할, 샘플
import { applySlideTheme } from "./themes.js";
import { db, doc, getDoc, setDoc, onSnapshot, serverTimestamp } from "./firebase.js";
import { hymnPages, responsivePages, gospelPages, hymnMeta, gospelLyrics } from "./media.js";
import { APOSTLES_CREED, CLOSING_HYMN } from "./fixed.js";

/*
 덱 구조 (Firestore: decks/{YYYY-MM-DD})
 {
   date: "2026-11-29", title: "주일 낮 예배",
   items: [                       // 사람이 편집하는 '예배 순서' 단위
     { section: "찬송", type: "hymn", no: 54, title: "주여 복을 구하오니", note: "1절만" },
     { section: "광고", type: "text", title: "교회 소식", body: "여러 줄...\n..." },
     ...
   ]
 }
 화면에 띄우는 slides는 items를 expandItems()로 펼친 결과입니다.
 긴 본문은 화면에 들어가는 분량만큼 자동으로 여러 장으로 나뉘므로 장수 제한이 없습니다.
*/

const CACHE_KEY = (id) => `woori-studio:deck:${id}`;

// 한 장에 들어갈 분량 (16:9, 큰 글씨 기준)
const MAX_LINES = 6;
const MAX_CHARS_PER_LINE = 28;

function lineCost(line) {
  return Math.max(1, Math.ceil([...line].length / MAX_CHARS_PER_LINE));
}

/** 긴 본문을 화면 분량 단위로 나눔. 빈 줄은 문단 경계로 우선 사용.
 *  '---' 줄이 있으면 그 자리에서만 나눔 (사도신경처럼 넘기는 위치가 정해진 고정 문구) */
export function paginateBody(body) {
  const text = String(body || "").replace(/\r/g, "");
  if (/^---$/m.test(text)) return text.split(/^---$/m).map((p) => p.trim()).filter(Boolean);
  const lines = text.split("\n");
  const pages = [];
  let cur = [], cost = 0;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line === "") { // 문단 경계: 지금 장이 절반 이상 찼으면 넘김
      if (cost >= MAX_LINES / 2) { pages.push(cur); cur = []; cost = 0; }
      else if (cur.length) { cur.push(""); }
      continue;
    }
    const c = lineCost(line);
    if (cost + c > MAX_LINES && cur.length) { pages.push(cur); cur = []; cost = 0; }
    cur.push(line); cost += c;
  }
  if (cur.some((l) => l !== "")) pages.push(cur);
  return pages.map((p) => p.join("\n").trim()).filter(Boolean);
}

/** 가사 → 화면별 글 (빈 줄 = 화면 나눔, 한 화면 4줄까지) */
export function lyricPages(text, max = 4) {
  const blocks = String(text || "").replace(/\r/g, "").split(/\n\s*\n/).map((b) => b.split("\n").map((l) => l.trim()).filter(Boolean)).filter((b) => b.length);
  const out = [];
  for (const b of blocks) for (let i = 0; i < b.length; i += max) out.push(b.slice(i, i + max).join("\n"));
  return out.length ? out : [""];
}

const isFirstVerseOnly = (it) => it.firstVerseOnly === true || /1절만/.test(it.note || "");

/** items → slides (자동 분할 포함). manifest: 이번 주 악보 PPT 그림 목록 */
export function expandItems(items = [], manifest = { hymns: {}, responsive: {} }) {
  const slides = [];
  items.forEach((it, i) => {
    const base = { section: it.section || "", itemIndex: i, ...(it.sermon ? { sermon: true } : {}) };
    if (it.type === "text" && it.body) {
      const pages = paginateBody(it.body);
      pages.forEach((body, p) =>
        slides.push({ ...base, type: "text", title: it.title || "", body, lines: !!it.lines, align: it.align || "",
          page: pages.length > 1 ? `${p + 1}/${pages.length}` : "" }));
      return;
    }
    if (it.type === "hymn") {
      const pages = hymnPages(manifest, it.no, isFirstVerseOnly(it), it.upTo || 0);
      if (!pages.length) {
        slides.push({ ...base, type: "missing", no: it.no, title: it.title || "",
          message: it.added ? `${it.no}장 악보를 그림으로 만드는 중입니다 (3~5분, 다 되면 저절로 나옵니다)` : `${it.no}장 악보 PPT가 아직 준비되지 않았습니다` });
        return;
      }
      const meta = hymnMeta(manifest, it.no);
      pages.forEach((image, p) => {
        const mt = meta && meta[p];
        slides.push({ ...base, type: "hymn", no: it.no, title: it.title || "", note: it.note || "", image,
          page: `${p + 1}/${pages.length}`,
          ...(mt ? { verse: mt.verse, refrain: mt.refrain, vstart: p === 0 || meta[p - 1].verse !== mt.verse } : {}) });
      });
      return;
    }
    if (it.type === "gospel") {
      const pages = gospelPages(manifest, it.id);
      if (!pages.length) {
        slides.push({ ...base, type: "missing", title: it.title || "",
          message: `복음송가 '${it.title || ""}' 악보가 아직 준비되지 않았습니다` });
        return;
      }
      const lyr = gospelLyrics(manifest, it.id);
      pages.forEach((image, p) => slides.push({ ...base, type: "gospel", id: it.id, title: it.title || "",
        image, page: `${p + 1}/${pages.length}`, ...(lyr[p] ? { lyric: lyr[p] } : {}) }));
      return;
    }
    if (it.type === "art") {   // 설교 그림 (원고 그림·설교그림 폴더 파일)
      const pages = gospelPages(manifest, it.id);
      if (!pages.length) {
        slides.push({ ...base, type: "missing", title: it.title || "",
          message: it.added ? `'${it.title || "그림·PPT"}'을 그림으로 바꾸는 중입니다 (3~5분, 다 되면 저절로 나옵니다)` : `'${it.title || "설교 그림"}'이 아직 준비되지 않았습니다` });
        return;
      }
      pages.forEach((image, p) => slides.push({ ...base, type: "image", id: it.id, title: it.title || "",
        image, page: pages.length > 1 ? `${p + 1}/${pages.length}` : "" }));
      return;
    }
    if (it.type === "responsive") {
      const pages = responsivePages(manifest, it.no);
      if (!pages.length) {
        slides.push({ ...base, type: "missing", no: it.no, title: it.title || "",
          message: `교독문 ${it.no}번이 아직 준비되지 않았습니다` });
        return;
      }
      pages.forEach((image, p) => slides.push({ ...base, type: "responsive", no: it.no, title: it.title || "",
        image, page: `${p + 1}/${pages.length}` }));
      return;
    }
    if (it.type === "lyrics") {   // 가사로 만든 찬양: 빈 줄마다 한 화면, 한 화면은 4줄까지
      const pages = lyricPages(it.body);
      pages.forEach((body, p) => slides.push({ ...base, type: "lyric", id: it.id, title: it.title || "", body,
        page: `${p + 1}/${pages.length}` }));
      return;
    }
    slides.push({ ...base, ...it });
  });
  return slides;
}

export function sectionsOf(slides) {
  const out = [];
  slides.forEach((s, i) => {
    if (s.section && (!out.length || out[out.length - 1].label !== s.section)) out.push({ label: s.section, index: i });
  });
  return out;
}

function cacheSave(id, deck) {
  try { localStorage.setItem(CACHE_KEY(id), JSON.stringify(deck)); } catch (e) { /* 저장공간 부족 등은 무시 */ }
}
function cacheLoad(id) {
  try { const s = localStorage.getItem(CACHE_KEY(id)); return s ? JSON.parse(s) : null; } catch (e) { return null; }
}

/** 덱 실시간 구독. 인터넷이 끊겨도 마지막으로 받은 덱(캐시)을 먼저 보여 줌 */
export function watchDeck(id, onDeck0, onError) {
  // 덱에 저장된 화면 색을 이 화면(송출·발표자·리모컨·무대)에 바로 적용
  const onDeck = (deck, src) => { applySlideTheme(deck && deck.theme); onDeck0(deck, src); };
  const cached = cacheLoad(id);
  if (cached) onDeck(cached, "cache");
  return onSnapshot(doc(db, "decks", id),
    (snap) => {
      if (!snap.exists()) { onDeck(null, "missing"); return; }
      const deck = snap.data();
      delete deck.updatedAt;
      cacheSave(id, deck);
      onDeck(deck, "cloud");
    },
    (err) => onError && onError(err));
}

export async function loadDeck(id) {
  const snap = await getDoc(doc(db, "decks", id));
  return snap.exists() ? snap.data() : null;
}

export async function saveDeck(id, deck) {
  await setDoc(doc(db, "decks", id), { ...deck, updatedAt: serverTimestamp() });
  cacheSave(id, deck);
}

/** 오늘 날짜 YYYY-MM-DD (한국 시간) */
export const todayKST = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
/** 지난 예배인가? (오늘 예배·앞으로 있을 예배는 지난 것이 아님. 수요일·성탄절 같은 다른 날 예배도 그날까지는 그대로) */
export const isPastDeck = (id) => /^\d{4}-\d{2}-\d{2}$/.test(String(id || "")) && id < todayKST();
/** 주일인가? */
export const isSunday = (date) => /^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) && new Date(date + "T00:00:00Z").getUTCDay() === 0;
/** 다른 날 예배 날짜 표시: 2026년 12월 25일 (금) */
export function dayLabel(date) {
  const [y, m, d] = String(date).split("-").map(Number);
  const w = "일월화수목금토"[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${y}년 ${m}월 ${d}일 (${w})`;
}

/** 다음(또는 오늘) 주일 날짜 YYYY-MM-DD (한국 시간 기준) */
export function nextSunday(from = new Date()) {
  const kst = new Date(from.getTime() + (9 * 60 + from.getTimezoneOffset()) * 60000);
  const d = new Date(kst.getFullYear(), kst.getMonth(), kst.getDate());
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 준비할 주일: 주일 저녁 6시가 지나면 다음 주일 */
export const upcomingSunday = () => nextSunday(new Date(Date.now() + 6 * 3600e3));

/** 1단계 시험용 샘플 예배 (2단계에서는 주간 준비 화면이 이 자리를 채움) */
export function sampleDeck(date) {
  return {
    date, title: "주일 낮 예배 (시험용 샘플)",
    items: [
      { section: "예배 전", type: "cover", title: "주일 낮 예배", subtitle: date },
      { section: "예배 전 찬양", type: "hymn", no: 257, title: "마음에 가득한 의심을 깨치고" },
      { section: "예배 전 찬양", type: "hymn", no: 259, title: "예수 십자가에 흘린 피로써" },
      { section: "묵도기원", type: "title", title: "묵도기원" },
      { section: "찬송", type: "hymn", no: 4, title: "성부 성자와 성령", note: "1절만" },
      { section: "성시교독", type: "responsive", no: 115, title: "구주 강림(1)" },
      { section: "신앙고백", type: "title", title: "신앙고백", subtitle: "사도신경" },
      { section: "신앙고백", type: "text", title: "사도신경", body: APOSTLES_CREED, lines: true, align: "center" },
      { section: "설교 전 찬송", type: "hymn", no: 258, title: "샘물과 같은 보혈은" },
      { section: "대표기도", type: "title", title: "대표기도", subtitle: "○○○ 장로" },
      { section: "말씀", type: "title", title: "괜찮은 척하느라 얼마나 힘드셨습니까?", subtitle: "고린도후서 1:3~7 · 이상후 목사" },
      { section: "말씀", type: "text", title: "오늘의 말씀 요점",
        body: "하나님의 위로는 고난이 끝난 뒤에만 오지 않습니다.\n고난 한가운데서 먼저 찾아오십니다.\n\n받은 위로는 흘려보내라고 주신 위로입니다.\n오늘 내 곁의 한 사람에게 그 위로를 나눕시다." },
      { section: "봉헌", type: "hymn", no: 268, title: "죄에서 자유를 얻게 함은" },
      { section: "교회 소식", type: "title", title: "교회 소식" },
      { section: "폐회 찬송", type: "hymn", ...CLOSING_HYMN },
      { section: "축도", type: "title", title: "축도", subtitle: "이상후 목사" },
      { section: "예배 후", type: "logo" },
    ],
  };
}

/** 장수 제한이 없는지 확인하는 시험용 덱 (120장) */
export function stressDeck(date, count = 120) {
  const items = [{ section: "시작", type: "cover", title: "120장 시험", subtitle: date }];
  for (let i = 1; i <= count; i++) {
    items.push({ section: `구간 ${Math.ceil(i / 20)}`, type: "text", title: `시험 슬라이드 ${i}`, body: `${i}번째 장입니다.\n장수 제한 없이 넘어가는지 확인합니다.` });
  }
  return { date, title: "장수 제한 시험", items };
}

/** i번째 화면이 속한 곡(같은 항목)의 장 번호 범위. 곡이 아니면 바로 다음 곡 */
export function songRange(slides, i) {
  const isSong = (s) => s && ["hymn", "gospel", "responsive", "image"].includes(s.type);
  let k = i;
  if (!isSong(slides[k])) {
    k = slides.findIndex((s, j) => j > i && isSong(s));
    if (k < 0) return null;
  }
  const item = slides[k].itemIndex;
  let a = k, b = k;
  while (a > 0 && slides[a - 1].itemIndex === item) a--;
  while (b < slides.length - 1 && slides[b + 1].itemIndex === item) b++;
  return { from: a, to: b, current: i >= a && i <= b };
}

/** 찬송 n절 첫 장 / 지금 절의 후렴 첫 장 */
export function verseTarget(slides, i, verse) {
  const r = songRange(slides, i); if (!r) return -1;
  for (let j = r.from; j <= r.to; j++) if (slides[j].verse === verse) return j;
  return -1;
}
export function refrainTarget(slides, i) {
  const r = songRange(slides, i); if (!r) return -1;
  const v = r.current && slides[i].verse ? slides[i].verse : 1;
  for (let j = r.from; j <= r.to; j++) if (slides[j].verse === v && slides[j].refrain) return j;
  return -1;
}

/** 미리보기 칸 아래 글: 1절 / 1절 후렴 / 가사 첫 줄 / 쪽 */
export function pageCaption(s) {
  if (s.verse) return `${s.verse}절${s.refrain ? " 후렴" : ""}`;
  if (s.lyric) return s.lyric;
  return s.page || "";
}
