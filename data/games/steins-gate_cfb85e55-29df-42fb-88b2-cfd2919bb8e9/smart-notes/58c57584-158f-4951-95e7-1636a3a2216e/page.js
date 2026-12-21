import { remember, explore, undoVisit } from "./discoveries.js";
import { chapter, nodes, reveal, record, revisit, restore, bookmark, removeSave, toggle } from "./route.js";
import { button, choiceButton, options, styles, chart, element as el } from "./map.js";
import { awards } from "./awards.js";

const cues = {
  chapter: "Начало главы", action: "Действие", scene: "Сцена", call: "Звонок",
  mail: "Письмо", end: "Сцена",
};
const endings = nodes.filter(n => n.kind === "end");
const clock = n => n.time?.split(" · ")[1];

function visible(award, route, state) {
  if (award.at) return [award.at].flat().some(award.onOpen ? route.seen : route.answered);
  if (award.cg) return state.cg >= award.cg;
  if (award.allEnds) return endings.every(n => state.marks.includes("e" + n.id));
  if (award.allAwards) return awards.every((a, i) => a.allAwards || state.marks.includes("t" + i));
  return route.known.some(n => n.ch === award.ch && route.seen(n.id));
}

export function mount(root, api) {
  styles(root);
  const page = el("div", "page");
  const nav = el("nav"), tabs = el("div", "tabs");
  const focus = button("К текущей точке", () => select(route.current), "locate");
  focus.setAttribute("aria-label", focus.textContent);
  nav.append(tabs, focus);
  const main = el("div", "main"), map = el("div", "map"), strip = el("div");
  const canvas = el("div", "canvas"), panel = el("div", "panel");
  const content = el("section"), error = el("div", "error");
  const notice = el("div", "notice");
  notice.setAttribute("role", "status");
  error.setAttribute("role", "alert");
  content.tabIndex = -1;
  panel.append(error, notice, content);
  map.append(strip, canvas);
  main.append(map, panel);
  page.append(nav, main);
  root.append(page);
  const graph = chart(canvas, select, decide);
  let snapshot, state, route, selected, pending, tab = "Маршрут";
  let follow = true;

  // Persist against the exact route that was visible when the player clicked.
  function write(next, move = false, undoMessage) {
    if (pending) return;
    if (move) { follow = true; tab = "Маршрут"; }
    error.textContent = "";
    const previous = state;
    pending = api.state.set(remember(next), { expectedRevision: snapshot.revision });
    pending.then(() => {
      if (!undoMessage || api.signal.aborted) return;
      // Keep the recovery copy only in this window, until the next change.
      notice.replaceChildren(el("span", "", undoMessage), button("Вернуть", () => write(previous, true)));
      panel.scrollTop = 0;
    }, () => {
      if (api.signal.aborted) return;
      follow = false;
      refresh(api.state.get());
      error.textContent = "Не удалось сохранить. Проверь локальные правки и повтори действие.";
    }).finally(() => { pending = null; });
  }

  function select(n, scroll = true) {
    selected = n;
    tab = "Маршрут";
    paintPanel();
    graph.paint(route, selected);
    panel.scrollTop = 0;
    if (scroll) graph.jump(n);
  }

  function check(parent, key, title, hint) {
    const row = el("label", "check");
    const box = el("input");
    box.type = "checkbox";
    box.checked = state.marks.includes(key);
    box.dataset.key = key;
    box.onchange = () => write(toggle(state, key));
    const text = el("span", "", title);
    if (hint) text.append(el("small", "", hint));
    row.append(box, text);
    parent.append(row);
  }

  function items(n) {
    n.items?.forEach((item, i) => check(content, n.id + "." + i, item));
  }

  function achievements(filter) {
    let count = 0;
    awards.forEach((award, i) => {
      if (!visible(award, route, state) || !filter(award)) return;
      if (!count++) content.append(el("h3", "", "Достижения Steam"));
      check(content, "t" + i, award.title, award.hint);
    });
  }

  function decide(n, answer) {
    if (route.answers[n.id] === answer) return;
    // Bookmark the old path and apply the new choice in a single state write.
    const base = route.ready.includes(n) ? state : revisit(state, n);
    if (!base) {
      error.textContent = "Путь к этой точке не сохранился. Выбери ответ на предыдущей развилке.";
      return;
    }
    const active = answer === 0 || base.run.open ? base : reveal(base, n);
    const run = active.run;
    const confirmed = n.wait && answer !== n.wait && !run.phones.includes(n.id)
      ? { ...active, run: { ...run, phones: [...run.phones, n.id] } } : active;
    // Opening the inbox or phone only reveals the available actions.
    if (answer === null) return write(confirmed, true);
    const next = record(confirmed, n, answer);
    const end = "e" + n.id;
    write(n.kind === "end" && !next.marks.includes(end) ? toggle(next, end) : next, true);
  }

  function choices(n, here) {
    const list = el("div", "choices");
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", "Варианты выбора");
    for (const [answer, label] of options(route, n)) {
      const text = answer === null && n.kind !== "mail" ? "Я открыл телефон" : label;
      list.append(choiceButton(route, n, answer, text, () => decide(n, answer), "choice"));
    }
    content.append(list);
    if (!here || n.kind !== "mail") return;
    const other = route.ready.filter(m => m !== n && clock(m));
    if (other.length) {
      content.append(el("h3", "", "Сначала пришло другое письмо?"));
      for (const m of other) content.append(button(clock(m), () => select(m), "alternate"));
    }
  }

  function controls(point) {
    // At an unopened continuation the last answer can be undone right here.
    const prior = !route.known.includes(point);
    const n = prior ? route.path.at(-1) : point;
    if (!n) return;
    const tried = n.kind === "mail" || n.choices?.length > 1
      ? options(route, n).filter(([a]) => a !== null && (prior ? route.answers[n.id] === a : route.tried(n.id, a))) : [];
    if (prior && !tried.length) return;
    const tools = el("div", "controls");
    const entry = button("Отменить вход", () => confirm(entry));
    const answer = button(prior ? "Отменить предыдущий выбор" : "Отменить выбор", () => confirm(answer, tried));
    function actions() {
      tools.onkeydown = null;
      tools.replaceChildren();
      if (tried.length) tools.append(answer);
      if (!prior) tools.append(entry);
    }
    function confirm(trigger, replies) {
      const multiple = replies?.length > 1;
      const question = !replies ? "Отменить вход в точку " + route.number(n) + "?"
        : multiple ? "Какой выбор отменить?" : "Отменить выбор «" + replies[0][1] + "»?";
      const prompt = el("div", "confirm");
      prompt.append(el("strong", "", question));
      const list = el("select");
      if (multiple) {
        list.setAttribute("aria-label", question);
        for (const [value, label] of replies) {
          list.add(new Option(label, value, false, route.answers[n.id] === value));
        }
        prompt.append(list);
      }
      const back = button("Оставить", () => { actions(); trigger.focus(); });
      const apply = button("Подтвердить", () => {
        const choice = multiple ? Number(list.value) : replies?.[0][0];
        write(undoVisit(state, n, choice), prior || !replies, replies ? "Выбор отменён" : "Вход отменён");
      });
      prompt.append(el("small", "", "Продолжения, доступные только отсюда, снова закроются. Затронутые сохранения вернутся к развилке."));
      tools.replaceChildren(prompt, back, apply);
      tools.onkeydown = e => {
        if (e.key === "Escape") { e.stopPropagation(); back.click(); }
      };
      (multiple ? list : back).focus({ preventScroll: true });
      tools.scrollIntoView({ block: "nearest" });
    }
    actions();
    content.append(tools);
  }

  function step() {
    const n = selected;
    const here = route.ready.includes(n), opened = route.seen(n.id);
    const beginning = n === nodes[0];
    const headline = el("div", "line");
    headline.append(el("strong", "display", route.number(n)));
    // Before confirmation, use the inbox clock without giving away the date.
    const time = opened ? n.time : n.kind === "mail" && clock(n);
    if (opened && n.kind === "chapter") {
      headline.append(el("h2", "", n.title));
    } else {
      const cue = opened ? chapter(n) + " · " + cues[n.kind] : beginning ? "Пролог" : cues[n.kind];
      const details = el("div", "kicker", cue);
      if (time) details.append(el("div", "time", time));
      headline.append(details);
    }
    content.append(headline);

    if (opened) {
      if (n.kind !== "chapter") content.append(el("h2", "", n.title));
      if (n.hint) content.append(el("p", "", n.hint));
    } else if (n.kind === "mail") {
      if (here) content.append(el("p", "", (time ? "Сверь время на телефоне. " : "") +
        "Открой письмо на карте, когда прочитаешь его в игре."));
    } else {
      content.append(el("h2", "", beginning ? "Начало пути" : "Точка скрыта"));
      const guide = beginning ? "Запусти игру и подтверждай только те моменты, до которых уже дошёл. Заметка запомнит твои ответы." :
        n.kind === "chapter" ? "Дождись заставки с номером главы." :
        n.kind === "call" ? "Подтверди, когда зазвонит телефон." :
        n.kind === "action" ? "Подтверди, когда в игре можно будет воспользоваться телефоном." :
        "Сначала дочитай сцену в игре. Если пошли титры, дождись их окончания.";
      content.append(el("p", "", guide),
        button(beginning ? "Я в прологе" : "Я здесь", () => write(reveal(state, n), true), "primary"));
      controls(n);
      return;
    }
    if (n.kind === "mail" || n.choices?.length > 1) {
      choices(n, here);
    } else if (here) {
      content.append(button(n.kind === "end" ? "Завершить путь" : "Дальше", () => decide(n, 1), "primary"));
    }
    controls(n);
    if (opened) {
      items(n);
      achievements(a => a.at && [a.at].flat().includes(n.id));
    }
  }

  function counter(key, title, max) {
    const label = el("label", "counter", title);
    const input = el("input");
    input.type = "number";
    input.min = 0;
    input.max = max;
    if (key === "cg") input.step = "any";
    input.value = state[key];
    input.dataset.key = key;
    input.onchange = () => {
      if (input.value && input.validity.valid) write({ ...state, [key]: input.valueAsNumber });
      else input.value = state[key];
    };
    input.onkeydown = e => { if (e.key === "Enter") input.blur(); };
    label.append(input, el("span", "", "/ " + max));
    content.append(label);
  }

  function collection() {
    const trophies = state.marks.filter(key => key.startsWith("t")).length;
    content.append(el("h2", "", "Достижения · " + trophies + " / " + awards.length),
      el("p", "caption", "Отметки общие для всех путей. Здесь собраны все открытые описания."),
      el("h3", "", "По данным из игры"));
    counter("cg", "Альбом CG, %", 100);
    counter("tips", "Термины TIPS", 189);
    const known = route.known.filter(n => route.seen(n.id) && n.items?.length);
    if (known.length) content.append(el("h3", "", "Открытые точки"));
    for (const n of known) {
      content.append(button(route.number(n) + "  ·  " + n.title, () => select(n), "link"));
      items(n);
    }
    achievements(() => true);
  }

  function saves() {
    content.append(el("h2", "", "Сохранения"),
      el("p", "", "Когда ты меняешь ответ или загружаешь другой путь, карта сохраняет текущий путь здесь. В игре сохраняйся отдельно."));
    const save = button("Сохранить текущий путь", () => write(bookmark(state)), "primary");
    content.append(save);
    for (const { slot, run } of state.saves) {
      const current = JSON.stringify(run) === JSON.stringify(state.run);
      if (current) { save.disabled = true; save.textContent = "Текущий путь сохранён"; }
      const row = el("div", "slot");
      const load = button("№ " + slot + "  ·  Шаг " + (run.steps.length + Number(!!run.open)),
        () => write(restore(state, run), true), "choice");
      load.disabled = current;
      const remove = button("Удалить", () => {
        remove.textContent = "Удалить сохранение?";
        remove.onclick = () => write(removeSave(state, slot));
      }, "subtle");
      row.append(load, remove);
      content.append(row);
    }
  }

  const panels = { Маршрут: step, Коллекция: collection, Сохранения: saves };
  for (const name of Object.keys(panels)) tabs.append(button(name, () => {
    tab = name;
    paintPanel();
    panel.scrollTop = 0;
  }));

  function paintPanel() {
    for (const btn of tabs.children) btn.setAttribute("aria-pressed", String(btn.textContent === tab));
    const key = root.getRootNode().activeElement?.dataset.key;
    content.replaceChildren();
    panels[tab]();
    if (key) content.querySelector(`[data-key="${key}"]`)?.focus({ preventScroll: true });
  }

  function refresh(next) {
    if (snapshot?.revision !== next.revision) notice.replaceChildren();
    snapshot = next;
    state = remember(next.value);
    route = explore(state);
    const jump = follow || !(route.ready.includes(selected) || route.known.includes(selected));
    if (jump) selected = route.current;
    follow = false;
    strip.replaceChildren(graph.chapters(route));
    graph.paint(route, selected);
    const refocus = content.contains(root.getRootNode().activeElement);
    paintPanel();
    if (refocus && !content.contains(root.getRootNode().activeElement)) content.focus({ preventScroll: true });
    if (jump) {
      // The host waits for our stylesheet before making the page visible.
      graph.jump(selected);
      panel.scrollTop = 0;
    }
  }
  refresh(api.state.get());
  root.querySelector("link").addEventListener("load", () => graph.jump(selected), { once: true, signal: api.signal });
  const unsubscribe = api.state.subscribe(refresh);
  const stop = api.page.beforeClose(() => pending);
  return () => { stop(); unsubscribe(); graph.dispose(); };
}
