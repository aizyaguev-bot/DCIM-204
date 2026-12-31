// A side panel beside a long list. What is opened in it starts with its head in sight, however far the page is scrolled,
// and it needs no scroller of its own: taller than the window, it moves with the page from there until its lower edge is
// in sight. The style (monitor.css): .pm-beside, the box around the panel, has a space of --at above it, and the panel
// sticks between "its head is under the bar" and "its lower edge is at the window's" (--tall is its height).
import { useCallback, useEffect, useRef } from "react";

const GAP = 16;

function hold(el) {
  const box = el.parentElement;
  let at = 0, last = window.scrollY;
  const space = scroll => Math.max(0, Math.round(scroll + (parseFloat(getComputedStyle(box).getPropertyValue("--bar")) || 0) + GAP - window.scrollY - box.getBoundingClientRect().top));
  const headAt = scroll => { at = space(scroll); box.style.setProperty("--at", `${at}px`); };
  // Scrolled up, less space is needed: it goes, so the page does not stay longer than what is on it. Nothing moves in sight.
  const onScroll = () => { const now = window.scrollY; if (at && now < last && space(now) < at) headAt(now); last = now; };
  const measure = () => box.style.setProperty("--tall", `${el.offsetHeight}px`);
  const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
  measure();
  watch?.observe(el);
  window.addEventListener("scroll", onScroll, { passive: true });
  return { el, headAt, stop: () => { watch?.disconnect(); window.removeEventListener("scroll", onScroll); } };
}

// Returns headAt(scroll): the head stands under the bar when the page is scrolled that far.
export function useStick(ref, on = true) {
  const held = useRef(null);
  // After every render: the panel may have gone and come back as another element.
  useEffect(() => {
    const el = on ? ref.current : null;
    if (held.current?.el === el) return;
    held.current?.stop();
    held.current = el && hold(el);
  });
  useEffect(() => () => { held.current?.stop(); held.current = null; }, []);
  return useCallback(scroll => held.current?.headAt(scroll), []);
}
