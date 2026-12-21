import { early } from "./early.js";
import { late } from "./late.js";

export const nodes = [...early, ...late];
const num = i => String(i + 1).padStart(3, "0");
export const chapter = n => n.ch ? "Глава " + n.ch : "Пролог";

function nearby(a, b) {
  if (!a || !b || a.slice(0, 5) !== b.slice(0, 5)) return false;
  const minutes = t => Number(t.slice(8, 10)) * 60 + Number(t.slice(11, 13));
  return Math.abs(minutes(a) - minutes(b)) <= 15;
}

function available(answers) {
  const ready = [];
  for (const n of nodes) {
    if (answers[n.id] !== undefined || (n.when && !n.when(answers))) continue;
    // Independent mail may arrive in a different order within a scene.
    if (ready.length && (n.kind !== "mail" || n.ch !== ready[0].ch || !nearby(ready[0].time, n.time))) break;
    ready.push(n);
    if (n.kind !== "mail") break;
  }
  return ready;
}

function check(ok) {
  if (!ok) throw new Error("Не удалось сверить маршрут с картой");
}

export function trace(run) {
  const answers = Object.create(null);
  const path = [];
  let ready = available(answers), last;
  for (const [id, answer] of run.steps) {
    last = ready.find(n => n.id === id);
    check(last && Number.isInteger(answer) && answer >= (last.kind === "mail" ? 0 : 1)
      && answer <= (last.choices?.length || 1));
    answers[id] = answer;
    path.push(last);
    ready = last.kind === "end" ? [] : available(answers);
  }
  if (run.open) {
    const active = ready.find(n => n.id === run.open);
    check(active);
    path.push(active);
    ready = [active];
  }
  const seen = id => answers[id] > 0 || run.open === id;
  const number = n => num(ready.includes(n) ? run.steps.length : path.indexOf(n));
  const folded = n => n.wait && !run.phones.includes(n.id);
  return { path, ready, answers, seen, number, folded, current: ready[0] ?? last, finished: !ready.length };
}

export function reveal(state, node) {
  check(!state.run.open && trace(state.run).ready.includes(node));
  return { ...state, run: { ...state.run, open: node.id } };
}

export function record(state, node, answer) {
  check(state.run.open === node.id || (answer === 0 && !state.run.open));
  check(!node.wait || node.wait === answer || state.run.phones.includes(node.id));
  const run = { ...state.run, steps: [...state.run.steps, [node.id, answer]], open: null };
  trace(run);
  return { ...state, run };
}

export function toggle(state, key) {
  return { ...state, marks: state.marks.includes(key)
    ? state.marks.filter(item => item !== key) : [...state.marks, key] };
}

export function bookmark(state) {
  const { run, saves } = state;
  if (saves.some(save => JSON.stringify(save.run) === JSON.stringify(run))) return state;
  const slot = (saves[0]?.slot ?? 0) + 1;
  return { ...state, saves: [{ slot, run }, ...saves] };
}

export function restore(state, run) {
  trace(run);
  return { ...bookmark(state), run };
}

export function rewind(state, node) {
  const index = state.run.steps.findIndex(([id]) => id === node.id);
  check(index >= 0);
  const steps = state.run.steps.slice(0, index);
  const phones = state.run.phones.filter(id => id === node.id || steps.some(([key]) => key === id));
  return restore(state, { steps, open: state.run.steps[index][1] ? node.id : null, phones });
}
