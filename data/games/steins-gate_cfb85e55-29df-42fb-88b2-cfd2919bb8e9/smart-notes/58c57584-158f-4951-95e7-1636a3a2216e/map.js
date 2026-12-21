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
  const mail = n.kind === "mail";
  const choices = mail && !route.seen(n.id)
    ? [[null, "Открыть письмо"]]
    : (n.choices ?? ["Прочитать"]).map((name, i) => [i + 1, name]);
  if (mail) choices.push([0, "Не читать"]);
  return choices;
}

export function choiceButton(route, n, answer, label, fn, cls) {
  const option = button(label, fn, cls);
  const chosen = route.answers[n.id] === answer;
  if (answer !== null && route.tried(n.id, answer)) option.classList.add("visited");
  if (chosen) option.classList.add("on-path");
  option.setAttribute("aria-pressed", String(chosen));
  return option;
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

export function chart(container, choose, decide) {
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
    const group = element("div", "fork");
    group.style.setProperty("--choices", choices.length);
    group.style.setProperty("--inset", (50 / choices.length) + "%");
    // The top wire spans the outer arm centres. Mark the stretch from its
    // midpoint to each visited answer, even if the player has since rewound.
    const visited = [50], active = [50];
    for (const [i, [answer, label]] of choices.entries()) {
      const arm = element("div", "arm");
      const more = answer === null && n.kind !== "mail";
      const option = choiceButton(route, n, answer, label, () => {
        if (!route.ready.includes(n)) choose(n, false);
        else decide(n, answer);
      }, "branch");
      const chosen = option.classList.contains("on-path");
      const position = i * 100 / (choices.length - 1);
      if (option.classList.contains("visited")) {
        visited.push(position);
        arm.classList.add("visited");
      }
      if (chosen) {
        active.push(position);
        arm.classList.add("chosen");
      }
      if (more) {
        option.classList.add("more");
        option.setAttribute("aria-label", route.ready.includes(n) ? "Я открыл телефон" : "Скрытые действия");
      }
      arm.append(option);
      outlets.set(n.id + "." + answer, option);
      if (!more) {
        const linked = edges.some(e => e.answer === answer);
        if (!linked || (chosen && next)) arm.append(unknown(chosen && next));
        else arm.classList.add("linked");
      }
      group.append(arm);
    }
    group.style.setProperty("--visited-start", Math.min(...visited) + "%");
    group.style.setProperty("--visited-end", Math.max(...visited) + "%");
    group.style.setProperty("--active-start", Math.min(...active) + "%");
    group.style.setProperty("--active-end", Math.max(...active) + "%");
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
          event.classList.add("visited");
          if (active.has(n) || n === route.current) event.classList.add("on-path");
          event.append(element("span", "index", route.number(n)), element("span", "",
            route.seen(n.id) ? n.title : "Письмо"));
        }
        block.append(event);
        if (!route.hidden(n.id) && (n.choices?.length > 1 || n.kind === "mail")) {
          block.append(fork(route, n, edges, next));
        } else if (next || (!edges.length && !route.hidden(n.id) && n.kind !== "end")) {
          block.append(unknown(next));
        }
        points.set(n, event);
        layer.append(block);
      }
      sheet.append(layer);
    }
    if (!rows.length) sheet.append(unknown(route.current));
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
    const fork = target.closest(".fork")?.getBoundingClientRect();
    const point = fork && fork.width <= view.width ? fork : target.getBoundingClientRect();
    container.scrollLeft += point.left - view.left - (view.width - point.width) / 2;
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
