import { available, coveredNodes, nodes, trace } from "./route.js";

const byId = new Map(nodes.map(n => [n.id, n]));

function migrate(run, legacy) {
  // Both timer choices led to the same event. Keep the Steam mark independent.
  const timer = run.steps.find(([id]) => id === "a02")?.[1] === 2;
  // Two replies used to share one inbox entry. The earlier choice identifies it.
  const split = legacy && run.steps.some(([id, answer]) => id === "b77" && answer === 1);
  if (!timer && !split) return run;
  const rename = id => split && id === "b79" ? "b791" : id;
  const steps = run.steps.map(([id, answer]) => [rename(id), id === "a02" && timer ? 1 : answer]);
  return { ...run, steps, open: rename(run.open) };
}

// Array order numbers the remaining discoveries. An empty target list records
// an answer whose continuation the player has not encountered yet.
export function remember(state) {
  const history = new Map((state.knowledge ? structuredClone(state.knowledge) : []).map(e => [e.id, e]));
  const timer = history.get("a02")?.tried;
  if (timer?.[2]) {
    timer[1] = [...new Set([...(timer[1] ?? []), ...timer[2]])];
    delete timer[2];
  }
  const normalize = run => migrate(run, !state.knowledge);
  const saves = state.saves.map(s => ({ ...s, run: normalize(s.run) }));
  state = { ...state, saves, run: normalize(state.run) };
  if (state.prefixes) state.prefixes = state.prefixes.map(normalize);
  const runs = [];
  if (!state.knowledge) {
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
  const knowledge = [...history.values()];
  const hidden = knowledge.filter(e => e.hidden);
  for (const e of knowledge) delete e.hidden;
  const next = { ...state, knowledge };
  return hidden.length ? prune(next, new Set(hidden.map(e => e.id))) : next;
}

// After two routes merge, only answers still used by a later condition
// distinguish them. Probe both arms of short-circuit conditions as needed.
function dependencies(history, order) {
  const last = new Map(order);
  for (const [i, node] of nodes.entries()) {
    if (!node.when) continue;
    function probe(values) {
      let key;
      node.when(new Proxy(values, { get(obj, id) {
        if (!(id in obj)) key ??= id;
        return obj[id];
      } }));
      if (!key) return;
      last.set(key, i);
      for (const value of [undefined, ...Object.keys(history.get(key)?.tried ?? {}).map(Number)]) {
        probe({ ...values, [key]: value });
      }
    }
    probe({});
  }
  return last;
}

function walk(history, removed, choice, paths) {
  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const last = dependencies(history, order);
  const options = new Map([...history].map(([id, e]) => [id, Object.entries(e.tried)]));
  const kept = new Map(), checked = new Set(), answers = {};
  function visit(id, first, flags) {
    if (removed?.has(id) || !history.has(id)) return;
    // Include out-of-order mail from the current group, but not old flags.
    const live = flags.filter(k => last.get(k) >= first).sort();
    let key = first + ":" + id;
    for (const k of live) key += "/" + k + "=" + answers[k];
    if (checked.has(key)) return;
    checked.add(key);
    live.push(id);
    const event = history.get(id);
    if (!kept.has(id)) {
      kept.set(id, { ...event, tried: {} });
      const n = byId.get(id);
      if (n.kind === "mail" || n.choices?.length > 1) paths?.set(id, Object.entries(answers));
    }
    const { tried } = kept.get(id);
    // If no later condition reads this answer, all options have the same frontier.
    let shared;
    for (const [answer, targets] of options.get(id)) {
      if (choice?.id === id && choice.answer === Number(answer)) continue;
      if (targets?.length === 0) {
        tried[answer] = [];
        continue;
      }
      answers[id] = Number(answer);
      const ready = shared ?? available(answers, first);
      if (last.get(id) === order.get(id)) shared = ready;
      for (const n of ready) {
        if ((targets && !targets.includes(n.id)) || removed?.has(n.id)) continue;
        const links = tried[answer] ??= [];
        if (!links.includes(n.id)) links.push(n.id);
        visit(n.id, order.get(ready[0].id), live);
      }
      delete answers[id];
    }
  }
  visit(nodes[0].id, 0, []);
  return kept;
}

function edgesFor(known, history) {
  const edges = [];
  for (const from of known) {
    for (const [choice, targets] of Object.entries(history.get(from.id).tried)) {
      for (const id of targets) edges.push({ from, answer: Number(choice), to: byId.get(id) });
    }
  }
  return edges;
}

let geometry;
export function fullEdges() {
  if (geometry) return geometry;
  const all = new Map();
  for (const n of nodes) {
    const tried = {};
    if (n.kind !== "end") {
      // null permits every legal next event, including parallel inbox orders.
      for (let a = n.kind === "mail" ? 0 : 1; a <= (n.choices?.length || 1); a++) tried[a] = null;
    }
    all.set(n.id, { id: n.id, tried });
  }
  geometry = edgesFor(nodes, walk(all));
  return geometry;
}

function prune(state, removed, choice) {
  const history = new Map(state.knowledge.map(e => [e.id, e]));
  const paths = new Map();
  const kept = walk(history, removed, choice, paths);

  // Undoing a skip must not open the message. Keep the preceding answer,
  // but leave its destination unknown until the player reaches it again.
  const knowledge = state.knowledge.map(e => kept.get(e.id))
    .filter(e => e && (e.opened || Object.keys(e.tried).length));
  const known = new Set(knowledge.map(e => e.id));
  function trim(run) {
    const index = run.steps.findIndex(([id, answer], i) => {
      const links = kept.get(id)?.tried[answer];
      const next = run.steps[i + 1]?.[0] ?? run.open;
      return !links || (next && !links.includes(next));
    });
    if (index < 0 && (!run.open || known.has(run.open))) return run;
    const steps = index < 0 ? run.steps : run.steps.slice(0, index);
    const [id, answer] = run.steps[index] ?? [];
    const open = answer && known.has(id) ? id : null;
    const phones = run.phones.filter(k => k === open || steps.some(([key]) => key === k));
    return { steps, open, phones };
  }
  const marks = state.marks.filter(key => {
    const id = key.startsWith("e") ? key.slice(1) : key.split(".")[0];
    return !history.has(id) || known.has(id);
  });
  const saves = state.saves.map(s => ({ ...s, run: trim(s.run) }));
  const next = { ...state, knowledge, marks, saves, run: trim(state.run) };
  if (state.prefixes) next.prefixes = state.prefixes.map(trim);
  for (const e of knowledge) {
    for (const [k, targets] of Object.entries(e.tried)) {
      e.tried[k] = history.get(e.id).tried[k].filter(id => targets.includes(id) && known.has(id));
    }
  }
  // A shared continuation may have lost its only saved prefix. Preserve
  // a legal route made entirely of observed transitions for a later revisit.
  const covered = coveredNodes(next);
  for (const [open, steps] of [...paths].reverse()) {
    if (covered.has(open) || !known.has(open)) continue;
    const phones = [];
    for (const [id, answer] of steps) {
      covered.add(id);
      const { wait } = byId.get(id);
      if (wait && answer !== wait) phones.push(id);
    }
    (next.prefixes ??= []).push({ steps, open, phones });
  }
  return next;
}

export function undoVisit(state, node, answer = null) {
  return answer === null ? prune(state, new Set([node.id])) : prune(state, new Set(), { id: node.id, answer });
}

export function explore(state) {
  if (!state.knowledge || state.knowledge.some(e => e.hidden)) state = remember(state);
  const history = new Map(state.knowledge.map((e, index) => [e.id, { ...e, index }]));
  const known = nodes.filter(n => history.has(n.id));
  const edges = edgesFor(known, history);
  const seen = id => !!history.get(id)?.opened;
  const folded = n => !!n.wait && !history.get(n.id)?.phone;
  const number = n => String((history.get(n.id)?.index ?? history.size) + 1).padStart(3, "0");
  const tried = (id, answer) => !!history.get(id)?.tried[answer];
  const answered = id => seen(id) && Object.keys(history.get(id).tried).some(key => Number(key) > 0);
  return { ...trace(state.run), known, edges, seen, folded, number, tried, answered };
}
