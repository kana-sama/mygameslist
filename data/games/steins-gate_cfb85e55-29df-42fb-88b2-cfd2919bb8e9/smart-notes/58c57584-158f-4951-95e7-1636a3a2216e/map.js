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
  return n.choices.map((name, i) => [i + 1, name]);
}

// This view only receives the played path. Every unvisited arm ends in the same mark.
export function chart(container, choose, decide, phone) {
  const area = element("div", "area");
  container.append(area);
  const points = new Map();

  function unknown(current) {
    const mark = current ? button("?", () => choose(current), "unknown next") : element("span", "unknown", "?");
    mark.setAttribute("aria-label", current ? "Текущая точка" : "Продолжение скрыто");
    if (current) points.set(current, mark);
    return mark;
  }

  function fork(route, n, continues) {
    const choices = options(route, n);
    const group = element("div", "fork");
    const count = choices.length;
    const picked = route.answers[n.id];
    group.style.setProperty("--inset", (50 / count) + "%");
    for (const [i, [answer, label]] of choices.entries()) {
      const chosen = picked === answer;
      const arm = element("div", "arm" + (chosen ? " chosen" : ""));
      const option = button(label, () => {
        if (picked) choose(n, false);
        else if (answer === null) phone(n);
        else decide(n, answer);
      }, "branch");
      if (answer === null) {
        option.classList.add("more");
        option.setAttribute("aria-label", picked ? "Скрытые действия" : "Я открыл телефон");
      }
      arm.append(option);
      if (chosen && continues) {
        const join = element("span", "join");
        const offset = (i + .5 - count / 2) * 100;
        join.style.left = (50 - Math.max(offset, 0)) + "%";
        join.style.width = Math.abs(offset) + "%";
        arm.append(join);
      } else if (answer !== null) {
        arm.append(unknown(chosen ? route.current : null));
      }
      group.append(arm);
    }
    return group;
  }

  function paint(route, selected) {
    const sheet = document.createDocumentFragment();
    points.clear();
    const start = element("div", "start", "Начало");
    sheet.append(start);
    for (const [index, n] of route.path.entries()) {
      const block = element("div", "block" + (selected === n ? " selected" : ""));
      const known = route.seen(n.id);
      const event = button("", () => choose(n, false), "event");
      event.append(element("span", "index", route.number(n)), element("span", "", known ? n.title : "Письмо пропущено"));
      event.setAttribute("aria-pressed", String(selected === n));
      block.append(event);
      const continues = index < route.path.length - 1;
      if (known && n.choices?.length > 1) block.append(fork(route, n, continues));
      else if (!continues && !route.finished) block.append(unknown(known && !route.answers[n.id] ? null : route.current));
      points.set(n, block);
      sheet.append(block);
    }
    if (!route.path.length) sheet.append(unknown(route.current));
    area.replaceChildren(sheet);
  }

  function jump(node) {
    const target = points.get(node);
    if (!target) return;
    const rect = target.getBoundingClientRect();
    const view = container.getBoundingClientRect();
    container.scrollTop += rect.top - view.top - Math.max(12, (view.height - rect.height) / 2);
  }

  function chapters(route) {
    const links = element("div", "chapters");
    for (const n of route.path) {
      if (n.kind === "chapter") links.append(button(chapter(n), () => jump(n)));
    }
    return links;
  }
  return { paint, jump, chapters };
}
