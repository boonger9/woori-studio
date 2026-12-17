// ＋ 화면 넣기: 발표자 화면·다른 날 예배(순서 편집)에서 함께 쓰는 "예배 순서에 화면 끼워 넣기"
//  - 그림·PPT·PDF·영상 파일 올리기, 설교그림 폴더, 찬송·교독문·복음송가·가사, 성경, 제목·글, 유튜브, 파워포인트로 직접, 사도신경, 로고·검은 화면
//  - 넣은 화면에는 added:true와 anchor(바로 앞 항목의 열쇠)를 적어 둠 → 주간 준비에서 다시 [확정하기] 해도 그 자리에 남음
import { callGas } from "./backend.js";
import { loadCatalog, hymnTitle, responsiveTitle, mediaNeeds } from "./worship.js";
import { quickVerseItems, parseQuickRef, refLabel } from "./sermon.js";
import { ytId, ytStart } from "./video.js";
import { APOSTLES_CREED } from "./fixed.js";

const esc = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/** 항목 한 줄 이름 (순서 목록·자리 고르기용) */
export function itemLabel(it) {
  if (!it) return "";
  const t = it.title || "";
  switch (it.type) {
    case "cover": return `표지 · ${t}`;
    case "hymn": return `🎵 찬송 ${it.no}장 ${t}${it.note ? ` (${it.note})` : ""}`;
    case "responsive": return `📜 교독문 ${it.no}번 ${t}`;
    case "gospel": return `🎶 찬양 ${t}`;
    case "lyrics": return `✍ 찬양(가사) ${t}`;
    case "art": return `🖼 ${t || "그림·PPT"}`;
    case "image": return `🖼 ${t || "그림"}`;
    case "video": return `🎬 ${t || "영상"}`;
    case "external": return `🖥 파워포인트 ${t}`;
    case "logo": return "교회 로고";
    case "black": return "검은 화면";
    case "text": return `📝 ${t}${it.body ? " · " + String(it.body).split("\n")[0].slice(0, 18) : ""}`;
    default: return `${t || it.section || it.type}${it.subtitle ? " · " + it.subtitle : ""}`;
  }
}

/** 항목을 알아보는 열쇠 (다시 확정해도 같은 자리를 찾기 위함) */
export const itemKey = (it) => it ? [it.type, it.section || "", it.no || it.id || it.title || ""].join("|") : "";

/** 끼워 넣을 항목에 표시 달기: 바로 앞(추가가 아닌) 항목의 열쇠 */
export function markAdded(items, list, afterIndex) {
  let k = afterIndex;
  while (k >= 0 && list[k] && list[k].added) k--;
  const anchor = k >= 0 ? itemKey(list[k]) : "^";
  return items.map((x) => ({ ...x, added: true, anchor }));
}

/** 자리를 옮긴 뒤: 넣은 화면마다 바로 앞(넣지 않은) 항목의 열쇠를 다시 적음 */
export function reanchor(list) {
  let last = "^";
  return list.map((it) => { if (!it.added) { last = itemKey(it); return it; } return { ...it, anchor: last }; });
}

/**
 * 주간 준비에서 다시 확정할 때: 예전 덱에서 '넣은 화면(added)'을 새 순서의 같은 자리에 다시 끼움
 * 같은 열쇠의 항목을 못 찾으면 예전과 같은 번째 자리(넘치면 맨 끝 로고 앞)
 */
export function keepAddedItems(oldItems = [], newItems = []) {
  const extras = [];
  oldItems.forEach((it, i) => { if (it && it.added) extras.push({ it, i }); });
  if (!extras.length) return { items: newItems, kept: 0 };
  const out = newItems.filter((x) => !x.added);
  // 같은 anchor끼리는 예전 순서대로 한 덩어리
  const groups = [];
  for (const e of extras) {
    const g = groups[groups.length - 1];
    if (g && g.anchor === e.it.anchor && g.last === e.i - 1) { g.list.push(e.it); g.last = e.i; }
    else groups.push({ anchor: e.it.anchor, list: [e.it], last: e.i, first: e.i });
  }
  for (const g of groups) {
    let at;
    if (g.anchor === "^") at = 0;
    else {
      const k = out.findIndex((x) => !x.added && itemKey(x) === g.anchor);
      if (k >= 0) { at = k + 1; while (at < out.length && out[at].added) at++; }
      else {
        at = Math.min(g.first, out.length);
        while (at > 0 && out[at - 1] && out[at - 1].type === "logo" && at === out.length) at--;
      }
    }
    out.splice(at, 0, ...g.list);
  }
  return { items: out, kept: extras.length };
}

/**
 * 악보·그림이 필요한 항목이면 GitHub에 '이번 주 만들 목록'에 더해 달라고 부탁 (3~5분 뒤 그림이 생김)
 * 반환: 새로 부탁한 것이 있으면 true
 */
export async function requestMedia(date, items, manifest = null) {
  const need = mediaNeeds(items);
  const m = manifest || {};
  need.hymns = need.hymns.filter((n) => !(m.hymns || {})[String(n)]);
  need.responsive = need.responsive.filter((n) => !(m.responsive || {})[String(n)]);
  need.gospel = need.gospel.filter((g) => !(m.gospel || {})[g.id]);
  need.art = need.art.filter((g) => !(m.gospel || {})[g.id]);
  if (!need.hymns.length && !need.responsive.length && !need.gospel.length && !need.art.length) return false;
  try {
    await callGas("addWeekly", { add: { date, ...need } });
  } catch (e) {
    if (!/알 수 없는 요청/.test(String(e && e.message))) throw e;
    // Apps Script가 옛 버전: 웹사이트의 weekly.json에 더해서 저장 (몇 분 안에 두 번 넣으면 앞의 것이 빠질 수 있음)
    let w = {};
    try { w = await fetch("weekly.json", { cache: "no-cache" }).then((r) => r.json()); } catch (e2) {}
    const uniq = (l) => l.filter((g, i) => g && l.findIndex((x) => x && x.id === g.id) === i);
    await callGas("updateWeekly", { weekly: { ...w,
      dates: [...new Set([...(w.dates || []), date])].sort(),
      hymns: [...new Set([...(w.hymns || []), ...need.hymns])],
      responsive: [...new Set([...(w.responsive || []), ...need.responsive])],
      gospel: uniq([...(w.gospel || []), ...need.gospel]), art: uniq([...(w.art || []), ...need.art]) } });
  }
  return true;
}

/* ---------- ＋ 화면 넣기 창 ---------- */
const KINDS = [
  ["file", "📎", "그림·PPT·PDF·영상 파일"],
  ["folder", "🗂", "설교그림 폴더에서"],
  ["hymn", "🎵", "찬송"],
  ["responsive", "📜", "교독문"],
  ["gospel", "🎶", "복음송가 (악보 PPT)"],
  ["lyrics", "✍", "가사로 찬양"],
  ["verse", "📖", "성경 구절"],
  ["title", "🏷", "제목 화면"],
  ["text", "📝", "글 화면"],
  ["video", "🎬", "유튜브 영상"],
  ["external", "🖥", "파워포인트로 직접"],
  ["creed", "🙏", "사도신경"],
  ["logo", "⛪", "교회 로고"],
  ["black", "⬛", "검은 화면"],
];
const MAX_UP = 30 * 1024 * 1024;
const fileB64 = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] || ""); r.onerror = () => no(new Error("파일을 읽지 못했습니다: " + f.name)); r.readAsDataURL(f); });
let gospelCache = null;

/**
 * 창 열기
 *  opts.date: 예배 날짜 (파일을 올릴 설교그림/날짜 폴더)
 *  opts.items: 지금 예배 순서 항목들
 *  opts.after: 처음에 고를 자리 (이 번호 항목 뒤에, -1 = 맨 앞)
 *  opts.onAdd(newItems, after) → Promise (저장까지 끝나면 resolve)
 *  opts.title: 창 제목
 */
export function openAddDialog(opts) {
  const { date, items = [], onAdd } = opts;
  document.querySelector(".ak-dlg")?.remove();
  const dlg = document.createElement("div");
  dlg.className = "ak-dlg"; dlg.setAttribute("role", "dialog"); dlg.setAttribute("aria-label", "화면 넣기");
  const posOpts = `<option value="-1">맨 앞에</option>` + items.map((it, i) => `<option value="${i}">${i + 1}. ${esc(itemLabel(it))} — 뒤에</option>`).join("");
  dlg.innerHTML = `<div class="ak-box">
    <div class="ak-head"><b>${esc(opts.title || "＋ 화면 넣기")}</b><button type="button" class="btn ak-x" aria-label="닫기">✕</button></div>
    <label class="ak-pos">넣을 자리 <select data-pos>${posOpts}</select></label>
    <div class="ak-kinds">${KINDS.map(([k, ic, t]) => `<button type="button" class="ak-k" data-k="${k}"><span>${ic}</span>${t}</button>`).join("")}</div>
    <div class="ak-form" data-form><p class="hint">위에서 넣을 것을 고르세요.</p></div>
    <div class="ak-msg" data-msg role="status"></div>
    <div class="ak-mine" data-mine></div>
  </div>`;
  document.body.appendChild(dlg);
  const $ = (s) => dlg.querySelector(s);
  const pos = $("[data-pos]");
  pos.value = String(Math.max(-1, Math.min(items.length - 1, opts.after ?? items.length - 1)));
  const close = () => { dlg.remove(); document.removeEventListener("keydown", onKey, true); };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  document.addEventListener("keydown", onKey, true);
  $(".ak-x").onclick = close;
  dlg.addEventListener("click", (e) => { if (e.target === dlg) close(); });
  const say = (t, bad) => { const m = $("[data-msg]"); m.textContent = t; m.classList.toggle("bad", !!bad); };
  const sectionAt = () => { const i = +pos.value; return (items[i] && items[i].section) || (items[i + 1] && items[i + 1].section) || "추가"; };
  let busy = false;
  async function add(list, doneMsg) {
    if (!list || !list.length || busy) return;
    busy = true;
    try {
      const after = +pos.value;
      const sec = sectionAt();
      const ready = markAdded(list.map((x) => ({ section: sec, ...x })), items, after);
      await onAdd(ready, after);
      say(doneMsg || `✔ ${ready.length}개를 넣었습니다.`);
      // 같은 자리에 또 넣으면 방금 넣은 것 뒤로
      items.splice(after + 1, 0, ...ready);
      refreshPos();
      pos.value = String(after + ready.length);
    } catch (e) { say("⚠ " + (e && e.message || e), true); }
    finally { busy = false; }
  }
  const form = $("[data-form]");
  const row = (inner) => `<div class="ak-row">${inner}</div>`;
  const goBtn = (t = "넣기") => `<button type="submit" class="btn primary">${t}</button>`;
  const forms = {
    file: () => {
      form.innerHTML = `<p class="hint">PPT·PDF는 장마다 그림으로 바뀌어 순서대로 나옵니다 (<b>3~5분</b> 걸림, 다 되면 저절로 보임). 그림·GIF는 한 장, 영상은 재생 화면이 됩니다. 여러 개를 한 번에 골라도 됩니다.</p>
        ${row(`<input type="file" data-file multiple accept="image/*,.gif,.ppt,.pptx,.pdf,video/*">`)}`;
      form.querySelector("[data-file]").onchange = async (e) => {
        const list = [...e.target.files]; e.target.value = "";
        const out = [], bad = [];
        for (const [k, f] of list.entries()) {
          if (f.size > MAX_UP) { bad.push(`${f.name}: 30MB가 넘습니다 (큰 영상은 유튜브 '일부 공개' 주소로 넣어 주세요)`); continue; }
          say(`올리는 중 ${k + 1}/${list.length}: ${f.name} …`);
          try {
            const r = await callGas("uploadSermonArt", { date, name: f.name, mimeType: f.type, base64: await fileB64(f) });
            const x = r.file;
            out.push(/^video\//.test(x.mimeType || "") ? { type: "video", fileId: x.id, title: x.title } : { type: "art", id: x.id, title: x.title });
          } catch (er) { bad.push(`${f.name}: ${er.message}`); }
        }
        if (out.length) await add(out, `✔ ${out.length}개를 넣었습니다.` + (out.some((x) => x.type === "art") ? " 그림으로 바꾸는 중입니다 (3~5분, 다 되면 저절로 나옵니다)." : ""));
        if (bad.length) say("⚠ " + bad.join(" / "), true);
      };
    },
    folder: async () => {
      form.innerHTML = `<p class="hint">드라이브 설교그림/${esc(date)} 폴더를 읽는 중…</p>`;
      try {
        const r = await callGas("listSermonArt", { date });
        if (!r.files.length) { form.innerHTML = `<p class="hint">${esc(date)} 폴더가 비어 있습니다. <a href="${esc(r.folderUrl)}" target="_blank" rel="noopener">폴더 열기</a> · 또는 [📎 파일]로 바로 올리세요.</p>`; return; }
        form.innerHTML = `<form class="ak-f"><div class="ak-checks">${r.files.map((f, i) => `<label><input type="checkbox" value="${i}" checked> ${esc(f.name)}</label>`).join("")}</div>${row(goBtn("고른 것 넣기"))}</form>`;
        form.querySelector("form").onsubmit = (e) => {
          e.preventDefault();
          const pick = [...form.querySelectorAll("input:checked")].map((c) => r.files[+c.value]);
          add(pick.map((f) => /^video\//.test(f.mimeType || "") ? { type: "video", fileId: f.id, title: f.title } : { type: "art", id: f.id, title: f.title }));
        };
      } catch (e) { form.innerHTML = `<p class="hint bad">${esc(e.message)}</p>`; }
    },
    hymn: async () => {
      await loadCatalog().catch(() => {});
      form.innerHTML = `<form class="ak-f">${row(`<input type="number" min="1" max="645" data-no placeholder="찬송 번호" style="width:120px" required><span data-t class="hint"></span>`)}
        ${row(`<label><input type="checkbox" data-v1> 1절만</label>${goBtn()}`)}</form>`;
      const no = form.querySelector("[data-no]"); no.focus();
      no.oninput = () => { form.querySelector("[data-t]").textContent = hymnTitle(no.value) || ""; };
      form.querySelector("form").onsubmit = (e) => {
        e.preventDefault(); const n = parseInt(no.value, 10); if (!(n >= 1 && n <= 645)) return say("1~645 사이 번호를 넣어 주세요.", true);
        const v1 = form.querySelector("[data-v1]").checked;
        add([{ type: "hymn", no: n, title: hymnTitle(n), ...(v1 ? { note: "1절만", firstVerseOnly: true } : {}) }], `✔ 찬송 ${n}장을 넣었습니다. 악보가 아직 없으면 3~5분 뒤 저절로 나옵니다.`);
      };
    },
    responsive: async () => {
      await loadCatalog().catch(() => {});
      form.innerHTML = `<form class="ak-f">${row(`<input type="number" min="1" max="137" data-no placeholder="교독문 번호" style="width:120px" required><span data-t class="hint"></span>${goBtn()}`)}</form>`;
      const no = form.querySelector("[data-no]"); no.focus();
      no.oninput = () => { form.querySelector("[data-t]").textContent = responsiveTitle(no.value) || ""; };
      form.querySelector("form").onsubmit = (e) => {
        e.preventDefault(); const n = parseInt(no.value, 10); if (!(n >= 1 && n <= 137)) return say("1~137 사이 번호를 넣어 주세요.", true);
        add([{ type: "responsive", no: n, title: responsiveTitle(n) }]);
      };
    },
    gospel: async () => {
      form.innerHTML = `<p class="hint">찬양/악보ppt 폴더를 읽는 중…</p>`;
      try {
        if (!gospelCache) gospelCache = (await callGas("listGospel")).songs || [];
        form.innerHTML = `<form class="ak-f">${row(`<input data-q placeholder="곡 제목 찾기" style="flex:1">`)}<div class="ak-list" data-list></div></form>`;
        const q = form.querySelector("[data-q]"), box = form.querySelector("[data-list]");
        const draw = () => {
          const k = q.value.replace(/\s/g, "");
          const list = gospelCache.filter((s) => !k || s.title.replace(/\s/g, "").includes(k)).slice(0, 40);
          box.innerHTML = list.map((s) => `<button type="button" class="ak-pick" data-id="${esc(s.id)}">${esc(s.title)}</button>`).join("") || `<p class="hint">없습니다</p>`;
        };
        q.oninput = draw; draw(); q.focus();
        box.onclick = (e) => { const b = e.target.closest("[data-id]"); if (!b) return; const s = gospelCache.find((x) => x.id === b.dataset.id); add([{ type: "gospel", id: s.id, title: s.title }], `✔ '${s.title}'을 넣었습니다. 악보가 아직 없으면 3~5분 뒤 저절로 나옵니다.`); };
      } catch (e) { form.innerHTML = `<p class="hint bad">${esc(e.message)}</p>`; }
    },
    lyrics: () => {
      form.innerHTML = `<form class="ak-f">${row(`<input data-t placeholder="곡 제목" style="flex:1" required>`)}
        <textarea data-b rows="7" placeholder="가사 — 빈 줄마다 한 화면 (한 화면 4줄까지)" required></textarea>${row(goBtn())}</form>`;
      form.querySelector("form").onsubmit = (e) => { e.preventDefault(); add([{ type: "lyrics", id: "ly-" + Date.now().toString(36), title: form.querySelector("[data-t]").value.trim(), body: form.querySelector("[data-b]").value }]); };
    },
    verse: () => {
      form.innerHTML = `<form class="ak-f">${row(`<input data-r placeholder="예) 요 3:16 · 롬 8:28-30 · 시 23" style="flex:1" required>${goBtn()}`)}<p class="hint" data-h>한 절에 한 화면 (30절까지)</p></form>`;
      const r = form.querySelector("[data-r]"); r.focus();
      r.oninput = () => { const q = parseQuickRef(r.value); form.querySelector("[data-h]").textContent = q ? "→ " + (q.whole ? refLabel({ ...q, v2: q.v1 }).replace(/:1$/, "장 전체") : refLabel(q)) : "한 절에 한 화면 (30절까지)"; };
      form.querySelector("form").onsubmit = async (e) => {
        e.preventDefault();
        try { const { items: vs, label } = await quickVerseItems(r.value, { section: sectionAt() }); await add(vs.map(({ sermon, ...x }) => x), `✔ ${label} (${vs.length}장)을 넣었습니다.`); r.value = ""; }
        catch (er) { say("⚠ " + er.message, true); }
      };
    },
    title: () => {
      form.innerHTML = `<form class="ak-f">${row(`<input data-t placeholder="큰 제목 (예: 성탄 축하 찬양)" style="flex:1" required>`)}${row(`<input data-s placeholder="작은 글 (없어도 됨)" style="flex:1">${goBtn()}`)}</form>`;
      form.querySelector("[data-t]").focus();
      form.querySelector("form").onsubmit = (e) => { e.preventDefault(); add([{ type: "title", title: form.querySelector("[data-t]").value.trim(), subtitle: form.querySelector("[data-s]").value.trim() }]); };
    },
    text: () => {
      form.innerHTML = `<form class="ak-f">${row(`<input data-t placeholder="위 작은 제목 (예: 교회 소식)" style="flex:1">`)}
        <textarea data-b rows="7" placeholder="화면에 띄울 글 — 길면 저절로 여러 장으로 나뉩니다" required></textarea>${row(goBtn())}</form>`;
      form.querySelector("form").onsubmit = (e) => { e.preventDefault(); add([{ type: "text", title: form.querySelector("[data-t]").value.trim(), body: form.querySelector("[data-b]").value }]); };
    },
    video: () => {
      form.innerHTML = `<form class="ak-f">${row(`<input data-u placeholder="유튜브 주소 (https://youtu.be/…)" style="flex:1" required>`)}${row(`<input data-t placeholder="이름 (없어도 됨)" style="flex:1">${goBtn()}`)}</form>`;
      form.querySelector("form").onsubmit = (e) => {
        e.preventDefault(); const u = form.querySelector("[data-u]").value, id = ytId(u);
        if (!id) return say("유튜브 주소를 알아듣지 못했습니다.", true);
        add([{ type: "video", yt: id, start: ytStart(u), title: form.querySelector("[data-t]").value.trim() || "영상" }]);
      };
    },
    external: () => {
      form.innerHTML = `<p class="hint">애니메이션·영상이 든 PPT는 예배당 PC의 파워포인트로 직접 띄웁니다. 이 차례에 프로젝터에는 교회 로고가 나오고, 발표자 화면에 "F5로 시작 → Esc → [다음]" 안내가 뜹니다.</p>
        <form class="ak-f">${row(`<input data-t placeholder="이름 (예: 성탄 영상 PPT)" style="flex:1">${goBtn()}`)}</form>`;
      form.querySelector("form").onsubmit = (e) => { e.preventDefault(); add([{ type: "external", title: form.querySelector("[data-t]").value.trim() || "강의 PPT" }]); };
    },
    creed: () => add([{ type: "title", title: "신앙고백", subtitle: "사도신경" }, { type: "text", title: "사도신경", body: APOSTLES_CREED, lines: true, align: "center" }]),
    logo: () => add([{ type: "logo" }]),
    black: () => add([{ type: "black" }]),
  };
  // 내가 넣은 화면: 지우기 (opts.onRemove가 있을 때)
  function drawMine() {
    const box = $("[data-mine]");
    if (!opts.onRemove) { box.innerHTML = ""; return; }
    const mine = items.map((it, i) => ({ it, i })).filter((x) => x.it && x.it.added);
    box.innerHTML = mine.length ? `<div class="hint" style="margin-top:10px"><b>내가 넣은 화면</b> (✕로 빼기)</div>` + mine.map(({ it, i }) =>
      `<div class="ak-row ak-mrow"><span style="flex:1">${i + 1}. ${esc(itemLabel(it))}</span><button type="button" class="btn" data-rm="${i}">✕ 빼기</button></div>`).join("") : "";
  }
  $("[data-mine]").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-rm]"); if (!b || busy) return;
    const i = +b.dataset.rm, it = items[i];
    if (!confirm(`'${itemLabel(it)}'을 예배 순서에서 뺄까요?`)) return;
    busy = true;
    try { await opts.onRemove(i); items.splice(i, 1); say("✔ 뺐습니다."); refreshPos(); }
    catch (er) { say("⚠ " + (er && er.message || er), true); }
    finally { busy = false; }
  });
  function refreshPos() {
    const v = +pos.value;
    pos.innerHTML = `<option value="-1">맨 앞에</option>` + items.map((it, i) => `<option value="${i}">${i + 1}. ${esc(itemLabel(it))} — 뒤에</option>`).join("");
    pos.value = String(Math.min(v, items.length - 1));
    drawMine();
  }
  drawMine();
  $(".ak-kinds").onclick = (e) => {
    const b = e.target.closest("[data-k]"); if (!b) return;
    dlg.querySelectorAll(".ak-k").forEach((x) => x.classList.toggle("on", x === b));
    say("");
    forms[b.dataset.k]();
  };
  if (opts.kind && forms[opts.kind]) dlg.querySelector(`[data-k="${opts.kind}"]`).click();
  return { close };
}
