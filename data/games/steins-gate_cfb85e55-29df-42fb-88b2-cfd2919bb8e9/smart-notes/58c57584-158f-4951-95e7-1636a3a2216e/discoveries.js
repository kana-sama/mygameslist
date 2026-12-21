import { nodes, trace } from "./route.js";

const byId = new Map(nodes.map(n => [n.id, n]));

// Two replies used to share one inbox entry. The earlier choice identifies it.
function migrate(run) {
  if (!run.steps.some(([id, answer]) => id === "b77" && answer === 1)) return run;
  const rename = id => id === "b79" ? "b791" : id;
  return { ...run, steps: run.steps.map(([id, answer]) => [rename(id), answer]), open: rename(run.open) };
}

// Array order is the permanent discovery number. An empty target list records
// an answer whose continuation the player has not encountered yet.
export function remember(state) {
  const history = new Map((state.knowledge ? structuredClone(state.knowledge) : []).map(e => [e.id, e]));
  const runs = [];
  if (!state.knowledge) {
    const saves = state.saves.map(s => ({ ...s, run: migrate(s.run) }));
    state = { ...state, saves, run: migrate(state.run) };
    for (const { run } of [...saves].reverse()) runs.push(trace(run));
  }
  runs.push(trace(state.run));
  for (const { path, answers, folded } of runs) {
    for (const n of path) {
      if (!history.has(n.id)) history.set(n.id, { id: n.id, tried: {} });
      const event = history.get(n.id);
      if (answers[n.id] !== 0) event.opened = true;
      if (n.wait && !folded(n)) event.phone = true;
    }
  }
  for (const { path, answers, ready } of runs) {
    for (const [i, n] of path.entries()) {
      const answer = answers[n.id];
      if (answer === undefined) continue;
      const targets = history.get(n.id).tried[answer] ??= [];
      // Rejoining a known event is observable immediately. Parallel mail
      // requires an actual visit to establish which message came first.
      const next = path[i + 1] ?? (ready.length === 1 ? ready[0] : null);
      if (next && history.has(next.id) && !targets.includes(next.id)) targets.push(next.id);
    }
  }
  return { ...state, knowledge: [...history.values()] };
}

function mask(state, node, hidden) {
  const current = state.knowledge ? state : remember(state);
  const knowledge = current.knowledge.map(e => e.id === node.id ? { ...e, hidden } : e);
  return { ...current, knowledge };
}

export const hide = (state, node) => mask(state, node, true);
export const show = (state, node) => mask(state, node, false);

export function explore(state) {
  if (!state.knowledge) state = remember(state);
  const history = new Map(state.knowledge.map((e, index) => [e.id, { ...e, index }]));
  const known = nodes.filter(n => history.has(n.id));
  const edges = [];
  for (const from of known) {
    for (const [choice, targets] of Object.entries(history.get(from.id).tried)) {
      for (const id of targets) edges.push({ from, answer: Number(choice), to: byId.get(id) });
    }
  }
  const hidden = id => !!history.get(id)?.hidden;
  const seen = id => !hidden(id) && !!history.get(id)?.opened;
  const folded = n => !!n.wait && (hidden(n.id) || !history.get(n.id)?.phone);
  const number = n => String((history.get(n.id)?.index ?? history.size) + 1).padStart(3, "0");
  const tried = (id, answer) => !!history.get(id)?.tried[answer];
  const answered = id => seen(id) && Object.keys(history.get(id).tried).some(key => Number(key) > 0);
  return { ...trace(state.run), known, edges, hidden, seen, folded, number, tried, answered };
}
