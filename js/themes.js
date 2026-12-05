// 예배 화면(프로젝터) 색. 실제 색은 css/studio.css의 [data-sltheme="…"]에 있음.
export const SLIDE_THEMES = [
  { id: "navy", name: "남색", desc: "차분 · 기본", sw: "#0e1c3a" },
  { id: "purple", name: "진보라", desc: "대림절 · 사순절 · 찬양예배", sw: "#24123f" },
  { id: "green", name: "짙은 초록", desc: "성탄 · 평안 · 여름", sw: "#0f2e25" },
  { id: "wine", name: "와인", desc: "고난주간 · 성찬 · 성령강림", sw: "#3b1020" },
  { id: "amber", name: "호박색", desc: "감사절 · 따뜻함", sw: "#33200f" },
  { id: "charcoal", name: "먹색", desc: "깔끔 · 그림·영상 많은 날", sw: "#1d1f24" },
  { id: "ivory", name: "아이보리", desc: "밝은 예배당 (밝은 바탕)", sw: "#f2eadb" },
];
const IDS = new Set(SLIDE_THEMES.map((t) => t.id));

// 주보 색 → 어울리는 화면 색 (주보 색을 "자동"으로 따라갈 때)
const BY_BULLETIN = {
  "#217fac": "navy", "#2b4c8c": "navy", "#6c4fa3": "purple", "#5b2a86": "purple",
  "#2e7d4f": "green", "#4f9f92": "green", "#b03a32": "wine", "#b23a48": "wine",
  "#c0682a": "amber", "#a8822a": "ivory",
};

function hue(hex) {
  const m = String(hex || "").match(/^#?([0-9a-f]{6})$/i);
  if (!m) return null;
  const n = parseInt(m[1], 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  if (d < 0.08) return -1;   // 회색
  let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

/** 주보 색(#rrggbb) → 화면 색 id */
export function themeForBulletin(color) {
  const c = String(color || "").toLowerCase();
  if (BY_BULLETIN[c]) return BY_BULLETIN[c];
  const h = hue(c);
  if (h == null) return "navy";
  if (h < 0) return "charcoal";
  if (h < 15 || h >= 330) return "wine";
  if (h < 50) return "amber";
  if (h < 190) return "green";
  if (h < 255) return "navy";
  return "purple";
}

/** 고른 값("" = 자동) → 실제 화면 색 id */
export function resolveSlideTheme(choice, bulletinColor) {
  return IDS.has(choice) ? choice : themeForBulletin(bulletinColor);
}

/** 화면 색 적용 (기본: 문서 전체) */
export function applySlideTheme(id, el = document.documentElement) {
  el.dataset.sltheme = IDS.has(id) ? id : "navy";
}
