// 화면 색 고르기 — 발표자 화면·폰 리모컨 (이 기기에만 기억)
// <head>에서 미리 적용: <script>try{var t=localStorage.getItem('woori-studio:theme');if(t)document.documentElement.dataset.theme=t}catch(e){}</script>
const KEY = "woori-studio:theme";
export const THEMES = [
  { id: "night", name: "밤하늘 (지금 색)", sw: "linear-gradient(135deg,#0f1523 50%,#222c45 50%)" },
  { id: "charcoal", name: "숯 회색", sw: "linear-gradient(135deg,#17181b 50%,#2c2e33 50%)" },
  { id: "black", name: "검정 (어두운 방송석)", sw: "linear-gradient(135deg,#000 50%,#1a1a1a 50%)" },
  { id: "light", name: "밝은 흰색", sw: "linear-gradient(135deg,#f4f6fa 50%,#ffffff 50%)" },
  { id: "sky", name: "하늘색", sw: "linear-gradient(135deg,#eaf2fb 50%,#c3d4ea 50%)" },
  { id: "paper", name: "따뜻한 종이", sw: "linear-gradient(135deg,#f6f1e8 50%,#dccfba 50%)" },
];
export const currentTheme = () => { try { return localStorage.getItem(KEY) || "night"; } catch (e) { return "night"; } };
export function setTheme(id) {
  if (id === "night") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = id;
  try { localStorage.setItem(KEY, id); } catch (e) {}
}
/** [🎨 화면 색] 단추 + 고르기 메뉴 */
export function mountThemePicker(host, { short = false } = {}) {
  setTheme(currentTheme());
  const wrap = document.createElement("span");
  wrap.className = "theme-wrap";
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "btn theme-btn"; btn.id = "theme-btn";
  btn.textContent = short ? "🎨" : "🎨 화면 색";
  btn.title = "화면 색 고르기 (이 기기에만 적용 · 송출 화면은 그대로)";
  const menu = document.createElement("div");
  menu.className = "theme-menu"; menu.hidden = true;
  const paint = () => {
    menu.innerHTML = THEMES.map((t) => `<button type="button" data-t="${t.id}" class="${t.id === currentTheme() ? "on" : ""}"><span class="sw" style="background:${t.sw}"></span>${t.name}</button>`).join("");
  };
  btn.onclick = (e) => { e.stopPropagation(); paint(); menu.hidden = !menu.hidden; };
  menu.onclick = (e) => { const b = e.target.closest("[data-t]"); if (!b) return; setTheme(b.dataset.t); paint(); };
  document.addEventListener("click", (e) => { if (!wrap.contains(e.target)) menu.hidden = true; });
  wrap.append(btn, menu);
  host.appendChild(wrap);
}
