import { remember, explore, hide, show } from "./discoveries.js";
import { chapter, nodes, reveal, record, rewind, restore, bookmark, toggle } from "./route.js";
import { button, options, styles, chart, element as el } from "./map.js";
import { awards } from "./awards.js";

const cues = {
  chapter: "Начало главы", action: "Действие", scene: "Сцена", call: "Звонок",
  mail: "Письмо", end: "Сцена",
};
const endings = nodes.filter(n => n.kind === "end");
const clock = n => n.time?.split(" · ")[1];

function visible(award, route, state) {
  if (award.at) return [award.at].flat().some(route.answered);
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
  error.setAttribute("role", "alert");
  content.tabIndex = -1;
  panel.append(error, content);
  map.append(strip, canvas);
  main.append(map, panel);
  page.append(nav, main);
  root.append(page);
  const graph = chart(canvas, select, decide, phone);
  let snapshot, state, route, selected, pending, tab = "Маршрут";
  let follow = true;

  // Persist against the exact route that was visible when the player clicked.
  function write(next, move = false) {
    if (pending) return;
    if (move) { follow = true; tab = "Маршрут"; }
    error.textContent = "";
    pending = api.state.set(remember(next), { expectedRevision: snapshot.revision });
    pending.catch(() => {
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

  function phone(n) {
    const run = { ...state.run, open: n.id, phones: [...state.run.phones, n.id] };
    write({ ...state, run }, true);
  }

  function decide(n, answer) {
    // A previously seen point can be reached again without a second reveal.
    const active = state.run.open ? state : reveal(state, n);
    const run = active.run;
    const confirmed = n.wait && answer !== n.wait && !run.phones.includes(n.id)
      ? { ...active, run: { ...run, phones: [...run.phones, n.id] } } : active;
    const next = record(confirmed, n, answer);
    const end = "e" + n.id;
    write(n.kind === "end" && !next.marks.includes(end) ? toggle(next, end) : next, true);
  }

  function skipMail(n) {
    content.append(button("Оставил непрочитанным", () => {
      const closed = { ...state, run: { ...state.run, open: null } };
      write(record(closed, n, 0), true);
    }, "subtle"));
    const other = route.ready.filter(m => m !== n && clock(m));
    if (other.length) {
      content.append(el("h3", "", "Сначала пришло другое письмо?"));
      for (const m of other) content.append(button(clock(m), () => select(m), "alternate"));
    }
  }

  function step() {
    const n = selected;
    const here = route.ready.includes(n), opened = route.seen(n.id);
    const active = route.answers[n.id] !== undefined;
    if (route.hidden(n.id)) {
      content.append(el("h2", "", "Точка скрыта"),
        button("Показать снова", () => write(show(state, n)), "secondary"));
      if (here && n.kind === "mail") skipMail(n);
      return;
    }
    const headline = el("div", "line");
    const beginning = n === nodes[0];
    const cue = opened ? chapter(n) + (n.kind === "chapter" ? "" : " · " + cues[n.kind])
      : beginning ? "Пролог" : cues[n.kind];
    headline.append(el("strong", "display", route.number(n)), el("span", "kicker", cue));
    content.append(headline);
    // Future dates may themselves give away events. Match inbox times without showing the day.
    const time = opened ? n.time : here && n.kind === "mail" && clock(n);
    if (time) content.append(el("div", "time", time));
    if (opened) {
      content.append(el("h2", "", n.title));
      if (n.hint) content.append(el("p", "", n.hint));
      items(n);
      if (here) {
        const list = el("div", "choices");
        if (n.choices?.length > 1) {
          list.append(el("h3", "", "Твой выбор"));
          for (const [answer, label] of options(route, n)) {
            if (answer === null) {
              list.append(button("Я открыл телефон", () => phone(n), "choice phone"));
              continue;
            }
            const option = button(label, () => decide(n, answer), "choice");
            if (route.tried(n.id, answer)) option.append(el("small", "tried", "Уже выбирал"));
            list.append(option);
          }
        } else {
          const label = n.kind === "end" ? "Завершить путь" : n.kind === "mail" ? "Прочитано" : "Дальше";
          list.append(button(label, () => decide(n, 1), "primary"));
        }
        content.append(list);
        if (n.kind === "mail") skipMail(n);
      } else if (!active) {
        content.append(el("p", "caption", "Открыто в другом прохождении."));
      } else if (!route.answers[n.id]) {
        content.append(el("p", "caption", "На этом пути письмо пропущено."));
      } else {
        const answer = n.choices?.[route.answers[n.id] - 1];
        content.append(el("p", "answer", answer || (n.kind === "end" ? "Путь завершён" : "Пройдено")));
      }
      content.append(button("Скрыть обратно", () => write(hide(state, n)), "subtle"));
      achievements(a => a.at && [a.at].flat().includes(n.id));
    } else if (here) {
      content.append(el("h2", "", beginning ? "Начало пути" : "Точка скрыта"));
      const guide = beginning ? "Запусти игру и подтверждай только те моменты, до которых уже дошёл. Заметка запомнит твои ответы." :
        n.kind === "mail" ? (time ? "Сверь время на телефоне. " : "") + "Подтверди, когда откроешь это письмо в игре." :
        n.kind === "chapter" ? "Дождись заставки с номером главы." :
        n.kind === "call" ? "Подтверди, когда зазвонит телефон." :
        n.kind === "action" ? "Подтверди, когда в игре можно будет воспользоваться телефоном." :
        "Сначала дочитай сцену в игре. Если пошли титры, дождись их окончания.";
      content.append(el("p", "", guide),
        button(beginning ? "Я в прологе" : n.kind === "mail" ? "Читаю письмо" : "Я здесь", () => write(reveal(state, n), true), "primary"));
      if (n.kind === "mail") skipMail(n);
    } else {
      content.append(el("h2", "", "Письмо пропущено"));
    }
    if (active) {
      content.append(button("Вернуться к этой точке", () => write(rewind(state, n), true), "secondary"));
      content.append(el("p", "caption", "Текущий путь останется в сохранениях."));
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
      el("p", "", "Здесь хранятся пути по карте. В самой игре сохраняйся отдельно. При возврате текущий путь запоминается автоматически."));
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
        remove.textContent = "Точно удалить?";
        remove.onclick = () => write({ ...state, saves: state.saves.filter(s => s.slot !== slot) });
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
