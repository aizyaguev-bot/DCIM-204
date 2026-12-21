import test from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { pollWhileVisible } from "../api/visiblePolling.js";

function fakePage(t) {
  const timers = new Map();
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  globalThis.window = new EventTarget();
  t.after(() => { delete globalThis.document; delete globalThis.window; });
  t.mock.method(globalThis, "setInterval", (fn, ms) => {
    const id = Symbol();
    timers.set(id, { fn, ms });
    return id;
  });
  t.mock.method(globalThis, "clearInterval", id => timers.delete(id));
  return {
    tick() { for (const { fn } of [...timers.values()]) fn(); },
    hide() { document.hidden = true; document.dispatchEvent(new Event("visibilitychange")); },
    show() {
      document.hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    },
    registrations() {
      return [
        [...timers.values()].map(timer => timer.ms),
        getEventListeners(document, "visibilitychange").length,
        getEventListeners(window, "focus").length,
      ];
    },
  };
}

test("visible polling: one timer, independent readers and one catch-up per hidden period", async t => {
  const page = fakePage(t);
  let slow = 0, fast = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const stop = pollWhileVisible([() => { slow++; return gate; }, () => { fast++; }], 5000);
  await Promise.resolve();
  assert.deepEqual([slow, fast], [1, 1]);
  page.hide();
  page.tick(); page.tick(); page.tick();
  assert.deepEqual([slow, fast], [1, 1]);
  page.show();
  await Promise.resolve();
  window.dispatchEvent(new Event("focus"));
  assert.deepEqual([slow, fast], [1, 2]);
  page.tick();
  assert.deepEqual([slow, fast], [1, 3]);
  release();
  await gate;
  assert.deepEqual([slow, fast], [2, 3]);
  assert.deepEqual(page.registrations(), [[5000], 1, 1]);
  stop();
  assert.deepEqual(page.registrations(), [[], 0, 0]);
});

test("visible polling: cleanup aborts the pending read and cancels its queued return", async t => {
  const page = fakePage(t);
  const signals = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const stop = pollWhileVisible(signal => { signals.push(signal); return gate; }, 15000);
  page.hide();
  page.show();
  stop();
  assert.equal(signals[0].aborted, true);
  release();
  await gate;
  page.hide(); page.show(); page.tick();
  assert.equal(signals.length, 1);
  assert.deepEqual(page.registrations(), [[], 0, 0]);
});
