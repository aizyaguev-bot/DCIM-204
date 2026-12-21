// Coalesce per source: one slow device must not stall reads of other devices or maintenance.
function reader(load, signal) {
  let pending = false, resume = false;
  return async function run(returning) {
    if (pending) {
      if (returning) resume = true;
      return;
    }
    pending = true;
    try { await load(signal); }
    finally {
      pending = false;
      if (resume) {
        resume = false;
        if (!signal.aborted && !document.hidden) run();
      }
    }
  };
}

// Initial loads (including data-driven effect restarts) still run. Skip hidden or busy timer
// ticks; a real return to the page gets one fresh read, even if the previous one is still busy.
// Like the change feed, listen for both events, but consume each hidden period only once.
export function pollWhileVisible(load, ms) {
  const controller = new AbortController();
  const readers = (Array.isArray(load) ? load : [load]).map(fn => reader(fn, controller.signal));
  let hidden = document.hidden;
  const tick = () => { if (!document.hidden) readers.forEach(run => run()); };
  let timer = setInterval(tick, ms);
  function visibility() {
    if (document.hidden === hidden) return;
    hidden = document.hidden;
    if (hidden) return;
    // Start the next full interval here, not at a possibly overdue background tick.
    clearInterval(timer);
    timer = setInterval(tick, ms);
    readers.forEach(run => run(true));
  }
  document.addEventListener("visibilitychange", visibility);
  window.addEventListener("focus", visibility);
  readers.forEach(run => run());
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", visibility);
    window.removeEventListener("focus", visibility);
    controller.abort();
  };
}
