// 설교자 화면(강단 태블릿)과 함께 쓰는 상태: 설교 타이머 · 목표 시간 · 무대 메시지
//   live/stage/timer = { start: 서버 기준 ms, goal: 분 }
//   live/stage/msg   = { text, at }
// 송출 상태(live/state)와 따로 두어, 슬라이드를 넘겨도 타이머·메시지가 지워지지 않음
import { rtdb, ref, onValue, set } from "./firebase.js";

const PATH = "live/stage";
export const QUICK_MESSAGES = ["5분 남았습니다", "마무리 부탁드립니다", "시간 여유 있습니다", "마이크 확인 부탁드립니다"];
export const GOALS = [20, 25, 30, 35, 40, 45, 50, 60];

/** fn({ timer, msg }) */
export function watchStage(fn) {
  return onValue(ref(rtdb, PATH), (snap) => {
    const v = snap.val() || {};
    fn({ timer: v.timer || null, msg: v.msg || null });
  }, () => fn({ timer: null, msg: null }));
}

export async function startTimer(now, goal) {
  await set(ref(rtdb, PATH + "/timer"), { start: Math.round(now), goal: +goal || 30 });
}
export async function setGoal(timer, goal, now) {
  await set(ref(rtdb, PATH + "/timer"), { start: Math.round((timer && timer.start) || now), goal: +goal || 30 });
}
export async function sendMessage(text, now) {
  const t = String(text || "").trim().slice(0, 80);
  await set(ref(rtdb, PATH + "/msg"), t ? { text: t, at: Math.round(now) } : null);
}

/** 경과·남은 시간 글자와 상태(ok/soon/over) */
export function timerView(timer, now) {
  if (!timer || !timer.start || now - timer.start > 6 * 3600 * 1000) return { elapsed: "00:00", remain: "", state: "idle" };   // 6시간 지난 타이머는 지난 예배 것
  const sec = Math.max(0, Math.floor((now - timer.start) / 1000));
  const goal = (+timer.goal || 30) * 60, left = goal - sec;
  const mmss = (s) => `${String(Math.floor(Math.abs(s) / 60)).padStart(2, "0")}:${String(Math.abs(s) % 60).padStart(2, "0")}`;
  return {
    elapsed: mmss(sec),
    remain: left >= 0 ? `남은 ${mmss(left)}` : `+${mmss(left)} 지남`,
    state: left < 0 ? "over" : left <= 300 ? "soon" : "ok",
  };
}
