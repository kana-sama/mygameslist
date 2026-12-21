import { trace, chapter } from "./route.js";
import { styles, element, button } from "./map.js";

export function mount(root, api) {
  styles(root);
  const card = button("", () => api.page.open(), "preview");
  root.append(card);
  function paint({ value }) {
    const route = trace(value.run);
    const line = element("span", "line");
    const last = route.path.at(-1);
    line.append(element("strong", "display", route.number(route.current)),
      element("span", "", last ? chapter(last) : "Начало"), element("span", "go", "Открыть ↗"));
    const trail = element("span", "trail");
    for (const n of route.path.slice(-10)) trail.append(element("span", route.seen(n.id) ? "visited" : ""));
    if (!route.finished) trail.append(element("span", "unknown", "?"));
    const label = route.seen(route.current.id) ? route.current.title :
      last ? "Следующая точка скрыта" : "Подтверждай по ходу игры только то, что уже видел.";
    card.replaceChildren(line, trail, element("span", "caption", label));
  }
  paint(api.state.get());
  return api.state.subscribe(paint);
}
