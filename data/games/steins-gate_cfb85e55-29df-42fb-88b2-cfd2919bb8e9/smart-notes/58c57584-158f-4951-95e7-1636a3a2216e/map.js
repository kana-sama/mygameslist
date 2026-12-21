import { chapter } from "./route.js";

export function element(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function styles(root) {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL("./style.css", import.meta.url).href;
  root.append(link);
}

export function button(text, fn, cls = "") {
  const b = element("button", cls, text);
  b.onclick = fn;
  return b;
}

export function options(route, n) {
  if (route.folded(n)) return [[n.wait, n.choices[n.wait - 1]], [null, "?"]];
  return (n.choices ?? ["Прочитано"]).map((name, i) => [i + 1, name]);
}

// Each event is drawn once. Only observed transitions contribute to its row.
// People can read simultaneous messages in either order, so a return edge
// can point back to an earlier row.
function layers(known, edges) {
  const incoming = new Map(known.map(n => [n, []]));
  for (const { from, to } of edges) incoming.get(to).push(from);
  const ranks = new Map(), visiting = new Set(), rows = [];
  function rank(n) {
    if (ranks.has(n)) return ranks.get(n);
    visiting.add(n);
    let r = 0;
    for (const parent of incoming.get(n)) {
      if (!visiting.has(parent)) r = Math.max(r, rank(parent) + 1);
    }
    visiting.delete(n);
    ranks.set(n, r);
    return r;
  }
  for (const n of known) (rows[rank(n)] ??= []).push(n);
  return rows;
}

export function chart(container, choose, decide, phone) {
  const area = element("div", "area");
  const svg = tag => document.createElementNS("http://www.w3.org/2000/svg", tag);
  const lines = svg("svg");
  lines.setAttribute("aria-hidden", "true");
  container.append(area);
  const points = new Map(), outlets = new Map();
  let wires = [];

  function draw() {
    // All coordinates are relative to the scrollable sheet, not the viewport.
    const box = area.getBoundingClientRect();
    const sheet = document.createDocumentFragment();
    for (const { source, target, active } of wires) {
      const start = source.getBoundingClientRect(), end = target.getBoundingClientRect();
      const a = source.closest(".layer"), b = target.closest(".layer");
      const x = start.left + start.width / 2 - box.left, y = start.bottom - box.top;
      const u = end.left + end.width / 2 - box.left, v = end.top - box.top;
      // Earlier choices can change what follows the same action. Branch off
      // before the current question mark so no old line appears to leave it.
      let d = `M${x} ${y}`;
      if (source.nextElementSibling?.classList.contains("next")) {
        d += ` v8 h${u > x ? 24 : -24}`;
      }
      if (a.nextElementSibling === b) {
        d += ` V${v - 20} H${u} V${v}`;
      } else {
        const side = x < box.width / 2 ? 6 : box.width - 6;
        d += ` V${a.getBoundingClientRect().bottom - box.top + 10} H${side} V${v - 10} H${u} V${v}`;
      }
      const path = svg("path");
      path.setAttribute("d", d);
      if (active) path.classList.add("active");
      sheet.append(path);
    }
    lines.replaceChildren(sheet);
  }
  const observer = new ResizeObserver(draw);
  observer.observe(area);

  function unknown(current) {
    const mark = current ? button("?", () => choose(current), "unknown next") : element("span", "unknown", "?");
    mark.setAttribute("aria-label", current ? "Текущая точка" : "Продолжение скрыто");
    if (current) points.set(current, mark);
    return mark;
  }

  function fork(route, n, edges, next) {
    const choices = options(route, n);
    if (route.tried(n.id, 0)) choices.push([0, "Не прочитано"]);
    const group = element("div", "fork");
    group.style.setProperty("--inset", (50 / choices.length) + "%");
    for (const [answer, label] of choices) {
      const chosen = route.answers[n.id] === answer;
      const arm = element("div", "arm" + (chosen ? " chosen" : ""));
      const option = button(label, () => {
        if (!route.ready.includes(n)) choose(n, false);
        else if (answer === null) phone(n);
        else decide(n, answer);
      }, "branch");
      if (answer === null) {
        option.classList.add("more");
        option.setAttribute("aria-label", route.ready.includes(n) ? "Я открыл телефон" : "Скрытые действия");
      }
      arm.append(option);
      outlets.set(n.id + "." + answer, option);
      if (answer !== null) {
        const linked = edges.some(e => e.answer === answer);
        if (!linked || (chosen && next)) arm.append(unknown(chosen && next));
        else arm.classList.add("linked");
      }
      group.append(arm);
    }
    return group;
  }

  function paint(route, selected) {
    const sheet = document.createDocumentFragment();
    points.clear();
    outlets.clear();
    sheet.append(lines, element("div", "start", "Начало"));
    const rows = layers(route.known, route.edges);
    const active = new Map(route.path.map((n, i) => [n, route.path[i + 1] ?? route.ready[0]]));
    const pending = !route.known.includes(route.current) && route.current;
    let width = 0;
    for (const row of rows) {
      const layer = element("div", "layer");
      for (const n of row) {
        const block = element("div", "block" + (selected === n ? " selected" : ""));
        const edges = route.edges.filter(e => e.from === n);
        const next = route.path.at(-1) === n && pending;
        const event = button("", () => choose(n, false), "event");
        event.setAttribute("aria-pressed", String(selected === n));
        if (route.hidden(n.id)) {
          event.classList.add("unknown");
          event.setAttribute("aria-label", "Скрытая точка");
          event.textContent = "?";
        } else {
          event.append(element("span", "index", route.number(n)), element("span", "",
            route.seen(n.id) ? n.title : "Письмо пропущено"));
        }
        block.append(event);
        if (route.seen(n.id) && (n.choices?.length > 1 || route.tried(n.id, 0))) {
          block.append(fork(route, n, edges, next));
        } else if (next || (!edges.length && !route.hidden(n.id) && n.kind !== "end")) {
          block.append(unknown(next));
        }
        points.set(n, event);
        layer.append(block);
      }
      width = Math.max(width, row.length * 176);
      sheet.append(layer);
    }
    if (!rows.length) sheet.append(unknown(route.current));
    area.style.minWidth = width + "px";
    area.replaceChildren(sheet);
    wires = route.edges.filter(e => !route.hidden(e.from.id)).map(({ from, answer, to }) => ({
      source: outlets.get(from.id + "." + answer) ?? points.get(from),
      target: points.get(to),
      active: active.get(from) === to && route.answers[from.id] === answer,
    })).sort((a, b) => Number(a.active) - Number(b.active));
    draw();
  }

  function jump(node) {
    const target = points.get(node);
    if (!target) return;
    const rect = (target.closest(".block") ?? target).getBoundingClientRect();
    const view = container.getBoundingClientRect();
    container.scrollTop += rect.top - view.top - Math.max(12, (view.height - rect.height) / 2);
    container.scrollLeft += rect.left - view.left - (view.width - rect.width) / 2;
  }

  function chapters(route) {
    const links = element("div", "chapters");
    for (const n of route.known) {
      if (n.kind === "chapter" && route.seen(n.id)) links.append(button(chapter(n), () => jump(n)));
    }
    return links;
  }
  return { paint, jump, chapters, dispose: () => observer.disconnect() };
}
