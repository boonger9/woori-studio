// 예배 시간 기록: 예배 당일, 순서(구간)가 바뀔 때마다 시각을 적어 두고 구간별 걸린 시간을 보여 줌
// 발표자 화면이 열려 있으면 폰 리모컨으로 넘겨도 기록됩니다. 기록은 이 PC + Firestore timing/<날짜>에 보관.
import { db, doc, setDoc, getDoc } from "./firebase.js";

const KEY = (id) => "woori-studio:timing:" + id;
export const kstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const two = (n) => String(n).padStart(2, "0");
export const clock = (t) => { const d = new Date(t + 9 * 3600e3); return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`; };
export const dur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`; };

/** 기록 [{label, at}] → 구간 [{label, start, ms}] (같은 구간으로 돌아가면 합침, 30초 미만 스침은 버림) */
export function summarize(log, now) {
  const segs = [];
  for (let k = 0; k < log.length; k++) {
    const e = log[k], end = k + 1 < log.length ? log[k + 1].at : now;
    const ms = Math.max(0, end - e.at);
    const last = segs[segs.length - 1];
    if (last && last.label === e.label) { last.ms += ms; continue; }
    segs.push({ label: e.label, start: e.at, ms });
  }
  return segs.filter((s, i) => s.ms >= 30e3 || i === segs.length - 1);
}

export function createTiming(onChange) {
  let deckId = null, log = [], saveT = null;
  const load = (id) => { try { return JSON.parse(localStorage.getItem(KEY(id)) || "[]"); } catch (e) { return []; } };
  const persist = () => {
    try { localStorage.setItem(KEY(deckId), JSON.stringify(log)); } catch (e) {}
    clearTimeout(saveT);
    const id = deckId, data = log.slice();
    saveT = setTimeout(() => setDoc(doc(db, "timing", id), { date: id, log: data, updatedAt: Date.now() }).catch(() => {}), 20000);
  };
  return {
    /** 예배 날짜를 바꿈 (그 날 기록을 불러옴: 이 PC 것이 없으면 Firestore에서) */
    async use(id) {
      if (!id || id === deckId) return;
      deckId = id; log = load(id); onChange && onChange();
      if (!log.length) {
        try { const d = await getDoc(doc(db, "timing", id)); if (d.exists() && id === deckId && !log.length) { log = d.data().log || []; onChange && onChange(); } } catch (e) {}
      }
    },
    /** 구간 이름이 바뀌면 한 줄 적음. 예배 당일(그 날짜 = 오늘)에만 */
    mark(label, now) {
      if (!deckId || deckId !== kstToday() || !label) return;
      const last = log[log.length - 1];
      if (last && last.label === label) return;
      log.push({ label, at: now });
      if (log.length > 400) log = log.slice(-400);
      persist(); onChange && onChange();
    },
    clear() { log = []; if (deckId) { persist(); clearTimeout(saveT); setDoc(doc(db, "timing", deckId), { date: deckId, log: [], updatedAt: Date.now() }).catch(() => {}); } onChange && onChange(); },
    get log() { return log; },
    get deckId() { return deckId; },
  };
}
