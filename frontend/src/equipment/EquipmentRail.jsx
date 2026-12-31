// The lists of the Equipment page: at the left on a wide screen, behind the page's title on a phone. Every entry is a link
// with its own address and carries the rack and the search along; its number is what it shows with them.
import { Icon, Mark, MenuBtn } from "../ui/kit.jsx";
import { TWIN_ENABLED } from "../twinLinks.js";
import { CHECKS, DELETED, listHref, TYPES } from "./equipmentModel.js";

const same = (view, search) => (search.show ? view.show === search.show : !view.show && (search.type ? view.types.includes(search.type) : !view.types.length));

// [[heading, [{ id, label, n, search, bad }]]]: the kinds of records, what to check, what was deleted. counts: null while
// the lab is still being read; a list has no number then, instead of a 0 that is not true.
export function railGroups(counts, { operate = false } = {}) {
  const n = (group, key) => (counts ? counts[group][key] : null);
  return [
    ["", [{ id: "all", label: "All", n: counts ? counts.all : null, search: {} }, ...TYPES.filter(t => t.type !== "other" || TWIN_ENABLED).map(t => ({ id: t.type, label: t.label, n: n("types", t.type), search: { type: t.type } }))]],
    ["To check", CHECKS.map(c => ({ id: c.show, label: c.label, n: n("checks", c.show), search: { show: c.show }, bad: c.show === "unreachable" && n("checks", c.show) > 0 }))],
    ...(operate ? [["-", [{ id: DELETED.show, label: DELETED.label, n: null, search: { show: DELETED.show } }]]] : []),
  ];
}

// go(params): the app's own navigation. A click with Ctrl, Shift or the middle button is left to the browser.
export function Rail({ groups, view, keep, go }) {
  return <nav className="eq-rail" aria-label="Lists">
    {groups.map(([heading, items]) => <div key={heading || "types"}>
      {heading === "-" ? <hr/> : heading && <h2>{heading}</h2>}
      <ul>{items.map(item => {
        const params = { ...item.search, ...keep };
        return <li key={item.id}><a href={listHref(params)} data-chip={item.id} data-none={item.n === 0 ? "" : undefined} aria-current={same(view, item.search) ? "page" : undefined}
          onClick={e => { if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); go(params); }}>{item.label}
          {item.n != null && <em className={item.bad ? "k-bad" : undefined}>{item.bad && <Mark kind="down"/>}{item.n}</em>}</a></li>;
      })}</ul>
    </div>)}
  </nav>;
}

// The phone's title: the list that is shown (title: the words in it), and all the others in its menu.
export function ListMenu({ groups, view, keep, go, title, children }) {
  const items = () => groups.flatMap(([heading, list]) => [heading, ...list.map(item => {
    const params = { ...item.search, ...keep };
    return { id: item.id, label: item.label, hint: item.n, checked: same(view, item.search), href: listHref(params), onSelect: () => go(params) };
  })]).filter(Boolean);
  return <MenuBtn kind="quiet" className="eq-lists" items={items} menuLabel="Lists" caret={false} data-action="lists" aria-label={`${title}. Choose another list`}>{children}<Icon name="down" size={18}/></MenuBtn>;
}
