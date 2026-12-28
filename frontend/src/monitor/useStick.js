// A side panel that stays in sight while the page beside it scrolls, also when it is taller than the window: it then
// stops with its lower edge at the window's (instead of hiding its lower part), so it needs no scroller of its own.
// Its height goes to the panel as --tall; the style is: top: min(<under the bar>, calc(100vh - var(--tall) - 16px)).
import { useEffect, useRef } from "react";

export function useStick(ref, on = true) {
  const watched = useRef(null);
  // After every render: the panel may have gone and come back as another element.
  useEffect(() => {
    const el = on ? ref.current : null;
    if (watched.current?.el === el) return;
    watched.current?.stop();
    watched.current = null;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => el.style.setProperty("--tall", `${el.offsetHeight}px`);
    const watch = new ResizeObserver(measure);
    measure();
    watch.observe(el);
    watched.current = { el, stop: () => watch.disconnect() };
  });
  useEffect(() => () => { watched.current?.stop(); watched.current = null; }, []);
}
