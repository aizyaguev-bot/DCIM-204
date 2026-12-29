// Where things are on the site, once for all cases: the pages, the bar with its menus, the account and the questions.
// A page or a button that moves or gets another name is changed here.
import assert from 'node:assert/strict';
import { waitFor } from './common.mjs';
import { PREVIEW_PASSWORD } from './preview.mjs';

// search   the page's address
// h1       its heading
// source   the file that is the page's own part of the build (vite manifest)
// ready    on the screen once the page shows what it read
// bar      its link in the bar, or [the bar's menu, the entry's data-item]; on a phone the same entry of the one menu
export const PAGES = {
  lab: { search: '?tab=lab', h1: 'Lab 204', source: 'src/map/LabPage.jsx', ready: '[data-map] [data-focus]', bar: 'Lab' },
  inventory: { search: '?tab=inventory', h1: /^(All equipment|Servers) \d+\b/, source: 'src/equipment/EquipmentPage.jsx', ready: '[data-uid]', bar: ['Equipment', 'server'] },
  power: { search: '?tab=power', h1: 'Power', source: 'src/pages/PowerPage.jsx', ready: '[data-pdus] [data-o]', bar: 'Power' },
  consoles: { search: '?tab=consoles', h1: 'Consoles', source: 'src/pages/ConsolesPage.jsx', ready: '[data-kvm] [data-row]', bar: ['Equipment', 'consoles'] },
  scan: { search: '?tab=scan', h1: 'Scan & Track', source: 'src/pages/ScanView.jsx', ready: '[data-page="scan"] .sc-side button', bar: ['Equipment', 'scan'] },
  monitoring: { search: '?tab=monitoring', h1: 'Ping monitor', source: 'src/pages/MonitoringView.jsx', ready: '.pm-list [data-row]', bar: ['Equipment', 'monitoring'] },
  pxe: { search: '?tab=pxe', h1: 'Remote install', source: 'src/pages/RemoteInstallView.jsx', ready: '[data-page="pxe"] h2', bar: ['Equipment', 'pxe'] },
  users: { search: '?tab=admin&section=users', h1: 'Users', source: 'src/pages/AccountPages.jsx', ready: '[data-page="users"] tbody tr', bar: ['Admin', 'users'] },
  engineers: { search: '?tab=admin&section=engineers', h1: 'Engineers', source: 'src/pages/EngineersView.jsx', ready: '[data-page="engineers"] tbody tr', bar: ['Admin', 'engineers'] },
  ssh: { search: '?tab=admin&section=ssh', h1: 'SSH settings', source: 'src/pages/SshAdmin.jsx', ready: '[data-page="ssh-settings"] h2', bar: ['Admin', 'ssh'] },
  assistant: { search: '?tab=assistant', h1: 'AI assistant', source: 'src/pages/AssistantKeyView.jsx', ready: '[data-page="assistant"] h2', bar: ['Admin', 'assistant'] },
  help: { search: '?tab=admin&section=help', h1: 'Help & About', source: 'src/pages/HelpPage.jsx', ready: '[data-page="help"] h2', bar: ['Admin', 'help'] },
  changelog: { search: '?tab=changelog', h1: 'What’s new', source: 'src/pages/ChangelogPage.jsx', ready: '[data-page="changelog"] ol h2', bar: ['Admin', 'changelog'] },
  account: { search: '?tab=account', h1: 'Account settings', source: 'src/pages/AccountPages.jsx', ready: '[data-page="account"] h2', bar: ['Account', 'account'] },
};

// Beside the pages: the table, the details bands of the Lab page, every window and the other parts of the SSH settings.
export const VIEWS = {
  table: { search: '?tab=lab&view=table', ready: '.lab-table [data-row]' },
  'server band': { search: '?tab=lab&srv=opt11', ready: '.dock[data-dock="server"] [data-action="console"]' },
  'free floor band': { search: '?tab=lab&open=floor:Rack-06.4', ready: '.dock[data-dock="free"] [data-action="create-server"]' },
  'PDU band': { search: '?tab=lab&open=dev:pdu1', ready: '.dock[data-dock="pdu"] [data-n]' },
  'rack band': { search: '?tab=lab&open=rack:Rack-01', ready: '.dock[data-dock="rack"] .d-row' },
  'server window': { search: '?tab=inventory&srv=opt11', ready: '[data-window="server"] [data-section]' },
  'PDU window': { search: '?tab=inventory&open=dev:pdu1', ready: '[data-window="pdu"] li[data-n]' },
  'KVM window': { search: '?tab=inventory&open=dev:kvm1', ready: '[data-window="kvm"] li[data-n]' },
  'rack window': { search: '?tab=inventory&open=rack:Rack-01', ready: '[data-window="rack"] [data-section]' },
  'unit window': { search: '?tab=inventory&open=unit:u-tray53', ready: '[data-window="unit"] [data-unit-form]' },
  'SSH use': { search: '?tab=admin&section=ssh&show=use', ready: '[data-part="use"] [data-option]' },
  'sign-in keys': { search: '?tab=admin&section=ssh&show=keys', ready: '[data-part="keys"] .ss-two' },
  'allowed networks': { search: '?tab=admin&section=ssh&show=networks', ready: '[data-part="networks"] .ss-text' },
  'host keys': { search: '?tab=admin&section=ssh&show=host-keys', ready: '[data-part="host-keys"] .ss-text' },
  'SSH log': { search: '?tab=admin&section=ssh&show=log', ready: '[data-part="log"] :is(table, .ss-rows, div.ss-none)' },
};

const PHONE = 1000;      // shell.css: up to this width the bar is the logo, the search and one menu
const narrow = page => page.viewportSize().width <= PHONE;
export const bar = page => page.getByRole('navigation', { name: 'Main', exact: true });
export const account = page => page.getByRole('button', { name: /^Account: / });
export const heading = (page, key) => page.getByRole('heading', { level: 1, name: PAGES[key].h1, exact: true });

/** The page is on the screen and shows what it read. */
export async function shown(page, key) {
  await heading(page, key).waitFor();
  await page.locator(PAGES[key].ready).first().waitFor();
}

/** Opens the menu of a button (a locator, or its name) and chooses an entry by its data-item. */
export async function choose(page, button, item) {
  await (typeof button === 'string' ? page.getByRole('button', { name: button, exact: true }) : button).click();
  const entry = page.locator(`.k-pop[role="menu"] [data-item="${item}"]`);
  await entry.waitFor();
  assert.notEqual(await entry.getAttribute('aria-disabled'), 'true', `${item} cannot be chosen: ${await entry.innerText()}`);
  await entry.click();
}

/** To a page the way a person goes there. It does not wait for the page: shown() does. */
export async function goTo(page, key) {
  const { bar: at } = PAGES[key], [menu, item] = Array.isArray(at) ? at : [null, key];
  if (narrow(page)) return choose(page, 'Menu', item);
  if (menu === 'Account') return choose(page, account(page), item);
  return menu ? choose(page, bar(page).getByRole('button', { name: menu, exact: true }), item) : bar(page).getByRole('link', { name: at, exact: true }).click();
}

export async function signIn(page, username, password = PREVIEW_PASSWORD) {
  await page.locator('input[name="username"]').fill(username);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
export const signOut = page => choose(page, narrow(page) ? 'Menu' : account(page), 'sign-out');

/**
 * Turns the SSH use on, as an Admin does, and waits for its first round. login: the answer of the sign-in.
 * The preview needs DCIM_TEST_SERVER_USE=1: made-up servers answer, no SSH command runs.
 */
export async function turnOnSshUse(request, origin, login) {
  const use = `${origin}/api/ssh/use`, { csrf_token: csrf } = await login.json();
  const answer = await request.put(use, { data: { enabled: true }, headers: { origin, 'x-dcim-csrf': csrf } });
  assert.equal(answer.status(), 200, await answer.text());
  await waitFor(async () => { const now = await (await request.get(use)).json(); return now.checked_at && !now.checking; }, 60_000, 'the first round of the SSH use did not end');
}
