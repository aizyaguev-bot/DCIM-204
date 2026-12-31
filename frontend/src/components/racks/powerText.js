// The words of the power question (PowerConfirmDialog.jsx): which outlet, what it is now and what happens to it, and what
// one feed of several leaves. The rules are serverPower.js. Pure, so node --test imports it (__tests__/power-text.test.js).
import { rackLabel } from "./floors.js";
import { otherFeeds } from "./serverPower.js";

const text = value => (value == null ? "" : String(value).trim());
const listWords = names => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names.join(""));

// "PDU-Rack-04 outlet 18", for a feed or for the result of its switch.
export const outletName = feed => `${text(feed?.pduName) || "PDU"} outlet ${feed?.outlet}`;

// How one feed of several is called: by its own label, or by its outlet when the label is just the server's name.
const ownLabel = (feed, server) => { const label = text(feed?.label); return label && label.toLowerCase() !== text(server).toLowerCase() ? label : ""; };
export const feedName = (feed, server) => ownLabel(feed, server) || outletName(feed);
export const feedTitle = (verb, feed, server) => (ownLabel(feed, server) ? `${verb} feed ${ownLabel(feed, server)} of ${server}?` : `${verb} one feed of ${server}?`);

// What stands under the outlet: its own name when it is not just the server's, and the rack of its PDU when the PDU's
// name does not say it. "" when both are plain.
export function outletNote(feed, server) {
  const rack = text(feed?.rack);
  return [ownLabel(feed, server), rack && !text(feed?.pduName).toLowerCase().includes(rack.toLowerCase()) ? `in ${rackLabel(rack)}` : ""].filter(Boolean).join(", ");
}

const NOW = { on: "On", off: "Off", cycling: "Cycling" };
export const stateWord = state => NOW[state] || "No reading";
const THEN = { on: "goes on", off: "goes off", cycle: "goes off and on again" };
// "On, goes off"; "Off, goes on"; "No reading, goes off".
export const feedChange = (feed, action) => `${stateWord(feed?.state)}, ${THEN[action]}`;
// A feed the request leaves alone, because it is in that state already.
export const feedStays = feed => `${stateWord(feed?.state)} already, stays`;

export const CONSEQUENCE = {
  off: server => `${server} loses power at once. Unsaved work on it is lost.`,
  cycle: server => `${server} is switched off and on again. Unsaved work on it is lost.`,
};

// Whom it cuts off, in one line: somebody has its console open, and whose server it is (its feeds may name two owners).
// "" when neither is known. The mark on a console port does not say who is there, so nobody is named for it.
export function noticeWords({ inUse = false, owners = [] } = {}) {
  const whose = owners.length ? `owner${owners.length > 1 ? "s are" : " is"} ${listWords(owners)}` : "";
  if (inUse) return `Its console is in use now${whose ? `, and its ${whose}` : ": someone may be working on it"}.`;
  return whose && `Its ${whose}.`;
}

// What a request for one feed of several leaves: { text, last } or null. last: it is the last feed with power.
export function scopeNote(server, group, feedId, action) {
  const { others, powered, unpowered } = otherFeeds(group, feedId);
  if (!others.length) return null;
  const names = feeds => listWords(feeds.map(outletName));
  if (action === "on") return unpowered.length ? { text: `Only this feed is switched on. ${names(unpowered)} ${unpowered.length === 1 ? "stays" : "stay"} off.`, last: false } : null;
  if (!powered.length) return action === "off" ? { text: "This is the last feed with power.", last: true } : null;
  return { text: `${server} keeps its power from ${names(powered)}${action === "cycle" ? ", so it does not restart" : ""}.`, last: false };
}

// The outlets of a request against a reading taken when it was confirmed ({ [pduId]: status }): why nothing may be
// switched (another name, another state or no reading since the question was asked), or null when each is as it was shown.
export function changedMeanwhile(targets, statuses) {
  for (const feed of targets || []) {
    const status = statuses?.[feed.pduId], now = (status?.reachable ? status.outlets || [] : []).find(o => Number(o.number) === Number(feed.outlet));
    if (!now) return `${outletName(feed)} gives no reading now, so it is not switched. Try again when the PDU answers.`;
    if (text(now.label) !== text(feed.label)) return `${outletName(feed)} is ${text(now.label) || "without a name"} now, not ${text(feed.label)}: somebody changed it while this question was open.`;
    if (now.state !== feed.state) return `${outletName(feed)} is ${{ on: "on", off: "off", cycling: "being power-cycled" }[now.state] || "without a reading"} now: it changed while this question was open.`;
  }
  return null;
}

// After a switch that did not work everywhere: the title, and what happened to each outlet.
export function resultTitle({ results = [], error = "" } = {}) {
  if (results.some(r => r.ok)) return "Some outlets were not switched";
  if (error || !results.length) return "Not switched";
  return results.length > 1 ? "The outlets were not switched" : "The outlet was not switched";
}
export const resultWords = r => (r?.ok ? "Switched" : r?.notAttempted ? "Not tried, because an outlet before it failed" : text(r?.error) || "It failed");
