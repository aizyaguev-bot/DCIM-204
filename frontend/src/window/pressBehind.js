// A click on the page beside an open window closes the window and then does what it was aimed at, so the next server is
// one click away. The page is inert while a window is open, so this waits until the window is gone. A window that was
// opened from another one leaves that one on the screen: then nothing is pressed.
const TARGETS = "a[href], button, input, select, textarea, summary, [tabindex]";

export function pressBehind({ x, y }, { doc = document, later = setTimeout, tries = 40 } = {}) {
  if (doc.querySelector(".lab-window-layer")) {
    if (tries > 0) later(() => pressBehind({ x, y }, { doc, later, tries: tries - 1 }), 25);
    return;
  }
  const hit = doc.elementFromPoint(x, y);
  if (!hit) return;
  hit.closest(TARGETS)?.focus?.({ preventScroll: true });
  hit.dispatchEvent(new (doc.defaultView.MouseEvent)("click", { bubbles: true, cancelable: true, view: doc.defaultView, clientX: x, clientY: y, detail: 1 }));
}
