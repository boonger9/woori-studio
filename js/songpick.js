// 찬양 고르기 창: 드라이브 폴더별로 곡을 찾아 고름 (설교 전·후 찬양, 경배와 찬양, 오후 찬양에서 함께 씀)
//  - 📽 찬양/악보ppt : 화면용으로 만든 PPT (글씨가 큼)
//  - 🖼 찬양/악보/…  : 악보 그림 (찬양 악보 · 많은물소리 · 찬미2000 …). 화면에는 악보 한 쪽이 통째로 나옴
//  - ✍ 가사로 만든 찬양
const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const nfc = (s) => String(s || "").normalize("NFC");
const flat = (s) => nfc(s).replace(/[^가-힣ㄱ-ㅎa-zA-Z0-9]/g, "").toLowerCase();
const EXT = /\.(jpe?g|png|webp|gif)$/i;
const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ", ROW = "ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ";
const PLAIN = { "ㄲ": "ㄱ", "ㄸ": "ㄷ", "ㅃ": "ㅂ", "ㅆ": "ㅅ", "ㅉ": "ㅈ" };
export const PPT = "📽 화면용 PPT", LYR = "✍ 가사", SCORES = "🖼 악보 그림";

/** 첫 글자의 초성 (된소리는 예사소리로), 한글이 아니면 "" */
export function chosung(title) {
  const c = flat(title).charCodeAt(0) - 0xac00;
  if (!(c >= 0 && c < 11172)) return "";
  const x = CHO[Math.floor(c / 588)];
  return PLAIN[x] || x;
}
/** 드라이브에서 내려받을 때 붙은 '-20261126T110235Z-1-001'을 떼고, 같은 이름이 겹친 폴더는 하나로 */
export function cleanFolder(path) {
  const parts = nfc(path).split("/").map((p) => p.replace(/-\d{8}T\d{6}Z(-\d+)*$/, "").trim()).filter(Boolean);
  return parts.filter((p, i) => p !== parts[i - 1]);
}
/** "주님의 선하심 (A)"·"주님의 선하심_A" → { title: "주님의 선하심", key: "A" } — 주보·화면에는 코드 없이 제목만 */
export function splitKey(name) {
  const m = name.match(/^(.*[가-힣\s).!?,_-])\(?\s*([A-G][#b♭♯]?m?)\s*\)?$/);
  const title = m && m[1].replace(/[\s(_-]+$/, "");
  return title ? { title, key: m[2] } : { title: name, key: "" };
}

/** 악보 그림 파일 목록 → 곡 목록. 같은 폴더의 '제목_1, 제목_2…'(1부터 이어질 때만)는 한 곡으로 묶음 */
export function scoreSongs(scores) {
  const groups = new Map(), out = [];
  const make = (files, base) => {
    const { title, key } = splitKey(base);
    const dirs = cleanFolder(files[0].folder);
    out.push({ id: files[0].id, title, key, group: dirs[0] ? "🖼 " + dirs[0] : SCORES, sub: dirs.slice(1).join(" / "),
      score: true, parts: files.slice(1).map((f) => f.id) });
  };
  for (const f of scores || []) {
    const base = nfc(f.name).replace(EXT, "").trim();
    const m = base.match(/^(.+?)[_\-\s]+(\d{1,2})$/);
    if (!m) { make([f], base); continue; }
    const k = (f.folder || "") + "|" + m[1];
    if (!groups.has(k)) groups.set(k, { base: m[1].trim(), list: [] });
    groups.get(k).list.push({ f, n: +m[2], full: base });
  }
  groups.forEach(({ base, list }) => {
    list.sort((a, b) => a.n - b.n);
    if (list.length > 1 && list.every((x, i) => x.n === i + 1)) make(list.map((x) => x.f), base);
    else list.forEach((x) => make([x.f], x.full));   // '시편 23'처럼 제목에 든 숫자는 그대로
  });
  return out;
}

/** 모든 곡을 한 목록으로 */
export function allSongs(pptSongs, lyricSongs, scores) {
  const ppt = (pptSongs || []).map((s) => ({ id: s.id, title: nfc(s.title), group: PPT, sub: cleanFolder(s.folder).join(" / ") }));
  const lyr = (lyricSongs || []).map((s) => ({ id: s.id, title: nfc(s.title), group: LYR, sub: "", lyrics: s.lyrics }));
  return [...ppt, ...lyr, ...scoreSongs(scores)].sort((a, b) => a.title.localeCompare(b.title, "ko"));
}
export function filterSongs(songs, { group = "", cho = "", q = "" } = {}) {
  const k = flat(q);
  return songs.filter((s) => (!group || s.group === group) && (!cho || chosung(s.title) === cho) && (!k || flat(s.title + s.key).includes(k)));
}

/**
 * 악보로 고른 곡에 맞는 예배 화면: 화면용 PPT·가사 → 찬송가 PPT. 없으면 null (악보 그림이 나옴)
 *  ① 제목이 똑같은 PPT·가사 (띄어쓰기·괄호 속 다른 제목은 봐 줌)
 *  ② 찬송가 제목과 똑같으면 그 장
 *  ③ 첫 소절을 이름으로 쓴 PPT ("주 품에" → "주 품에 품으소서 …"). 서로 다른 곡이 걸리면 고르지 않음
 *  hymns: { 번호: 제목 }
 */
export function screenFor(title, songs, hymns = {}) {
  const names = (t) => { const s = nfc(t); return [flat(s), flat(s.replace(/\([^)]*\)/g, "")), ...[...s.matchAll(/\(([^)]+)\)/g)].map((m) => flat(m[1]))].filter((x) => x.length >= 2); };
  const want = names(title), list = songs || [];
  const best = (hit) => hit.find((s) => !s.lyrics) || hit[0];
  const same = list.filter((s) => names(s.title).some((x) => want.includes(x)));
  if (same.length) return best(same);
  const no = Object.keys(hymns).find((n) => want.includes(flat(hymns[n])));
  if (no) return { hymn: +no, title: `찬송가 ${no}장` };
  const w = want.find((x) => x.length >= 3); if (!w) return null;
  const near = list.filter((s) => flat(s.title).startsWith(w));
  const head = near.length && flat(near[0].title).slice(0, w.length + 3);
  return near.length && near.every((s) => flat(s.title).startsWith(head)) ? best(near) : null;
}

let last = { group: "", cho: "" };   // 창을 다시 열어도 보던 폴더 그대로

/**
 * 창 열기
 *  title: 창 제목 · multi: 여러 곡(누른 순서대로) · selected(): 지금 고른 곡 [{id,title}]
 *  scoresOnly: 악보 폴더만 보여 줌 (찾는 악보가 없을 때만 PPT·가사까지 넓혀 찾는 단추가 나옴)
 *  load(fresh) → Promise<{ songs, notes: [알림 글] }>
 *  screensOnly: 화면용 PPT·가사만 보여 줌
 *  onMove(i, j): 담은 곡 순서 바꾸기 (i번째를 j번째 자리로)
 *  onPick(song): 고를 때마다. multi가 아니면 고르자마자 창이 닫힘
 */
export function openSongPicker({ title, multi = false, scoresOnly = false, screensOnly = false, selected = () => [], load, onPick, onMove }) {
  document.querySelector(".sp-dlg")?.remove();
  const back = document.activeElement;
  const dlg = document.createElement("div");
  dlg.className = "ak-dlg sp-dlg"; dlg.setAttribute("role", "dialog"); dlg.setAttribute("aria-modal", "true"); dlg.setAttribute("aria-label", title);
  dlg.innerHTML = `<div class="ak-box">
    <div class="ak-head"><b>${esc(title)}</b><button type="button" class="btn" data-x>${multi ? "✔ 다 골랐습니다" : "✕ 닫기"}</button></div>
    <div class="ak-row" style="flex-wrap:nowrap"><input type="search" data-q placeholder="곡 제목 찾기 (띄어쓰기는 상관없음)" aria-label="곡 제목 찾기" style="flex:1"><button type="button" class="btn" data-re title="드라이브에 새로 넣은 악보까지 다시 읽기">🔄 새로 읽기</button></div>
    <div class="sp-chips" data-g aria-label="폴더"></div>
    <div class="sp-chips sp-cho" data-c aria-label="첫 글자"></div>
    <div class="sp-chips sp-bag" data-bag aria-label="담은 곡"></div>
    <div class="ak-msg" data-msg role="status"></div>
    <div class="ak-list sp-list" data-list></div>
  </div>`;
  document.body.appendChild(dlg);
  const $ = (s) => dlg.querySelector(s);
  let every = [], songs = [], notes = [], shown = 100, wide = !scoresOnly;
  const close = () => { dlg.remove(); document.removeEventListener("keydown", onKey, true); if (back && back.focus) back.focus(); };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  document.addEventListener("keydown", onKey, true);
  $("[data-x]").onclick = close;
  dlg.addEventListener("click", (e) => { if (e.target === dlg) close(); });
  function draw() {
    songs = screensOnly ? every.filter((s) => !s.score) : wide ? every : every.filter((s) => s.score);
    const names = [...new Set(songs.map((s) => s.group))].sort((a, b) => (b === PPT) - (a === PPT) || (a === LYR) - (b === LYR) || a.localeCompare(b, "ko"));
    if (last.group && songs.length && !names.includes(last.group)) last.group = "";
    const q = $("[data-q]").value;
    const chip = (on, attr, v, t) => `<button type="button" class="sp-chip${on ? " on" : ""}" aria-pressed="${on}" ${attr}="${esc(v)}">${esc(t)}</button>`;
    $("[data-g]").innerHTML = songs.length ? chip(!last.group, "data-grp", "", `전체 ${songs.length}`) + names.map((n) => chip(last.group === n, "data-grp", n, `${n} ${songs.filter((s) => s.group === n).length}`)).join("") : "";
    $("[data-c]").innerHTML = songs.length ? chip(!last.cho, "data-cho", "", "모두") + [...ROW].map((c) => chip(last.cho === c, "data-cho", c, c)).join("") : "";
    const hit = filterSongs(songs, { ...last, q }), sel = selected().map((x) => x.id);
    const bag = $("[data-bag]"), top = bag.scrollTop;
    bag.innerHTML = multi && sel.length ? `<b>담은 곡 ${sel.length}</b><small>◀ ▶ 순서 바꾸기 · ✕ 빼기</small>` + selected().map((s, i) => `<span class="sp-pill">
      ${onMove ? `<button type="button" data-step="-1" data-at="${i}" aria-label="${esc(s.title)} 앞으로" ${i ? "" : "disabled"}>◀</button>` : ""}<b>${i + 1}. ${esc(s.title)}</b>${onMove ? `<button type="button" data-step="1" data-at="${i}" aria-label="${esc(s.title)} 뒤로" ${i < sel.length - 1 ? "" : "disabled"}>▶</button>` : ""}<button type="button" data-out="${esc(s.id)}" aria-label="${esc(s.title)} 빼기">✕</button></span>`).join("") : "";
    bag.scrollTop = top;
    $("[data-msg]").textContent = songs.length ? `${hit.length}곡${notes.length ? " · " + notes.join(" · ") : ""}` : notes.join(" · ");
    $("[data-list]").innerHTML = hit.slice(0, shown).map((s) => {
      const k = sel.indexOf(s.id);
      return `<div class="sp-row"><button type="button" class="ak-pick${k >= 0 ? " on" : ""}" data-id="${esc(s.id)}">${k >= 0 ? `<b>${multi ? k + 1 : "✔"}</b> ` : ""}${esc(s.title)}${s.key ? ` <b class="sp-key">${esc(s.key)}</b>` : ""}
        <small>${esc([s.group, s.sub, s.parts && s.parts.length ? `${s.parts.length + 1}쪽` : ""].filter(Boolean).join(" · "))}</small></button>
        ${s.lyrics ? "" : `<a class="btn" href="https://drive.google.com/file/d/${encodeURIComponent(s.id)}/view" target="_blank" rel="noopener" aria-label="${esc(s.title)} 악보 보기">👁 보기</a>`}</div>`;
    }).join("") + (hit.length > shown ? `<button type="button" class="btn" data-more>더 보기 (${hit.length - shown}곡 남음)</button>` : "")
      || (songs.length || !wide ? `<p class="hint">찾는 곡이 없습니다. ${last.group || last.cho ? "폴더를 '전체', 첫 글자를 '모두'로 바꿔 보세요." : "제목 일부만 적어 보세요."}</p>${wide ? "" : `<button type="button" class="btn" data-wide>악보가 없는 곡(화면용 PPT·가사)에서도 찾기</button>`}` : "");
  }
  async function read(fresh) {
    const re = $("[data-re]"); re.disabled = true;
    $("[data-msg]").classList.remove("bad");
    if (!songs.length || fresh) $("[data-msg]").textContent = "드라이브 악보 폴더를 읽는 중입니다… (처음에는 1분쯤 걸릴 수 있습니다)";
    try { const r = await load(fresh); every = r.songs; notes = r.notes || []; if (dlg.isConnected) draw(); }
    catch (e) { $("[data-msg]").textContent = "⚠ " + e.message; $("[data-msg]").classList.add("bad"); }
    finally { re.disabled = false; }
  }
  const redraw = () => { shown = 100; draw(); $("[data-list]").scrollTop = 0; };
  $("[data-q]").oninput = redraw;
  $("[data-re]").onclick = () => read(true);
  $("[data-g]").onclick = (e) => { const b = e.target.closest("[data-grp]"); if (b) { last.group = b.dataset.grp; redraw(); } };
  $("[data-c]").onclick = (e) => { const b = e.target.closest("[data-cho]"); if (b) { last.cho = b.dataset.cho; redraw(); } };
  $("[data-list]").onclick = (e) => {
    if (e.target.closest("[data-wide]")) { wide = true; last.group = last.cho = ""; redraw(); return; }
    if (e.target.closest("[data-more]")) { shown += 200; draw(); return; }
    const b = e.target.closest("[data-id]"); if (!b) return;
    onPick(songs.find((s) => s.id === b.dataset.id));
    if (!multi) return close();
    // 이어서 다음 곡을 바로 찾을 수 있게 찾기 칸을 비움
    if ($("[data-q]").value) { $("[data-q]").value = ""; redraw(); if (innerWidth > 700) $("[data-q]").focus(); } else draw();
  };
  $("[data-bag]").onclick = (e) => {
    const m = e.target.closest("[data-step]");
    if (m) {   // 옮긴 뒤에도 같은 곡의 단추에 머물러 연달아 누를 수 있게
      const i = +m.dataset.at, j = i + +m.dataset.step; onMove(i, j); draw();
      const again = $(`[data-step="${m.dataset.step}"][data-at="${j}"]`); if (again && !again.disabled) again.focus();
      return;
    }
    const b = e.target.closest("[data-out]"); if (!b) return; const s = every.find((x) => x.id === b.dataset.out) || selected().find((x) => x.id === b.dataset.out); if (s) { onPick(s); draw(); } };
  last.cho = "";
  if (innerWidth > 700) $("[data-q]").focus();
  read(false);
  return { close };
}
