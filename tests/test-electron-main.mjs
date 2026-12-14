// Tests electron/main.cjs under Node, with a fake "electron" module (Electron is not needed):
// the server starts INSIDE the app, the window opens the lab window page, the mic is granted only to it,
// the menus exist, and quitting closes the server.
//   node tests/test-electron-main.mjs
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { ROOT, check, summary, until, sleep } from './helpers.mjs';

// require('electron') always gets the stub, even when app/node_modules has the real package
// (which, outside Electron, only exports the path to the Electron binary).
const require = createRequire(import.meta.url);
const { Module } = require('node:module');
const ELECTRON_STUB = join(ROOT, 'tests', 'electron-stub', 'electron', 'index.js');
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return resolveFilename.call(this, request === 'electron' ? ELECTRON_STUB : request, ...rest);
};
process.argv.push('--mock');
// a home of its own: the VIK folder test moves "the models" (<home>/.qvac/models), never the user's
const fakeHome = mkdtempSync(join(tmpdir(), 'vik-home-'));
mkdirSync(join(fakeHome, '.qvac', 'models'), { recursive: true });
writeFileSync(join(fakeHome, '.qvac', 'models', 'whisper-test.bin'), 'w'.repeat(4096));
process.env.USERPROFILE = fakeHome; process.env.HOME = fakeHome;
// the settings folder of the earlier "Voice Lab" app: personas (one with a knowledge file) and a config.json
{
  const old = join(require(ELECTRON_STUB).app.getPath('appData'), 'Voice Lab');
  mkdirSync(join(old, 'personas'), { recursive: true });
  writeFileSync(join(old, 'personas', 'shop.json'), JSON.stringify({ title: 'Bike shop', name: 'Bo', persona: 'You sell bikes.', knowledge: 'shop.md', endSilenceMs: 700 }));
  writeFileSync(join(old, 'personas', 'shop.md'), 'Opening hours: 9 to 18.\n');
  writeFileSync(join(old, 'secret.txt'), 'TOP SECRET');
  writeFileSync(join(old, 'personas', 'sneaky.json'), JSON.stringify({ title: 'Sneaky', persona: 'Hi.', knowledge: '../secret.txt' }));
  writeFileSync(join(old, 'config.json'), JSON.stringify({ defaults: { language: 'fr' } }));
}
const { handleSquirrelEvent } = require(join(ROOT, 'app', 'electron', 'main.cjs'));
const st = globalThis.__electronStub;

// the Windows installer (Squirrel): shortcuts then immediate exit, with no server and no window
{
  const calls = [];
  let quits = 0;
  const fakeSpawn = (exe, args) => { calls.push({ exe, args }); return { on() { return this; }, unref() {} }; };
  const sq = (argv, platform = 'win32') => handleSquirrelEvent({
    argv: ['VoiceLab.exe', ...argv], platform, execPath: 'C:\\Users\\e\\AppData\\Local\\voice_lab\\app-1.0.0\\VoiceLab.exe',
    spawn: fakeSpawn, quit: () => { quits++; },
  });
  check(sq(['--squirrel-install', '1.0.0']) === true && calls[0] && /voice_lab\\Update\.exe$/.test(calls[0].exe) && calls[0].args[0] === '--createShortcut=VoiceLab.exe',
    'Squirrel: on install, creates the shortcuts through Update.exe and quits', calls[0]);
  check(sq(['--squirrel-updated', '1.0.1']) === true && calls[1].args[0] === '--createShortcut=VoiceLab.exe', 'Squirrel: on update, same');
  check(sq(['--squirrel-uninstall', '1.0.0']) === true && calls[2].args[0] === '--removeShortcut=VoiceLab.exe', 'Squirrel: on uninstall, removes the shortcuts');
  check(sq(['--squirrel-obsolete']) === true && calls.length === 3, 'Squirrel: an obsolete version quits without launching anything');
  check(sq(['--squirrel-firstrun']) === false && sq([]) === false && sq(['--squirrel-install'], 'darwin') === false,
    'Squirrel: first run, normal launch and Mac start the app');
  await sleep(1100);
  check(quits === 4, 'Squirrel: quits after each install event', quits);
}

const win = await until(() => st.windows[0] && st.windows[0].url && st.windows[0], 10000);
check(!!win, 'a window opens', st.errors);
check(win && /^http:\/\/127\.0\.0\.1:\d+\/$/.test(win.url), 'it shows the lab window page served by the app', win && win.url);
check(win && win.opts.webPreferences.contextIsolation === true && win.opts.webPreferences.nodeIntegration === false, 'the page has no access to Node (isolation)');
check(win && /simulated engine/.test(win.opts.title), 'the title says "simulated engine" with --mock', win && win.opts.title);
const base = win.url.replace(/\/$/, '');
const health = await until(async () => { try { const h = await (await fetch(base + '/health')).json(); return h.models === 'ready' && h; } catch { return false; } }, 8000);
check(health && health.engine === 'mock' && /^ws:\/\/localhost:\d+\/events$/.test(health.wsUrl), 'the voice server runs inside the app (address for the clients: /events)', health);
const core = await (await fetch(base + '/voice-core.js')).text();
check(/const VoiceCore/.test(core), 'the shared core is served');

// the agents: in the settings folder, the examples copied there, the earlier "Voice Lab" personas imported
{
  const userData = require('electron').app.getPath('userData');
  const list = await (await fetch(base + '/api/agents')).json();
  const ids = list.map((a) => a.id);
  check(['chef', 'gardener', 'museum-guide', 'station-kiosk'].every((id) => ids.includes(id)) && existsSync(join(userData, 'agents', 'museum-guide', 'persona.md')),
    'the example agents are copied into the settings folder (agents/), where they can be edited', ids);
  const shop = await (await fetch(base + '/api/agents/bike-shop')).json();
  check(shop.settings && shop.settings.name === 'Bo' && shop.settings.endSilenceMs === 700 && shop.body === 'You sell bikes.\n\n## What you know\n\nOpening hours: 9 to 18.',
    'a persona of the earlier "Voice Lab" app becomes an agent, its knowledge file in its text', shop);
  const sneaky = await (await fetch(base + '/api/agents/sneaky')).json();
  check(sneaky.body === 'Hi.', '"knowledge" never reads outside the old personas folder (the persona still comes)', sneaky.body);
  check(JSON.parse(readFileSync(join(userData, 'config.json'), 'utf8')).defaults.language === 'fr', 'the earlier app\'s config.json is kept');
  const logText = existsSync(join(userData, 'logs', 'vik.log')) ? readFileSync(join(userData, 'logs', 'vik.log'), 'utf8') : '';
  check(/^VIK [\d.]+, \w+ \w+, \d{4}-/.test(logText) && /▸ engine: SIMULATED/.test(logText) && /settings of the earlier "Voice Lab" app kept/.test(logText),
    'the log is written to a file too (logs/vik.log), from the first line of the launch: it can be sent after VIK has closed', logText.slice(0, 300));
  const cross = await fetch(base + '/api/agents', { headers: { 'sec-fetch-site': 'cross-site' } });
  check(cross.status === 403, 'another website cannot read the agents', cross.status);
}

// the microphone
const ask = (url, perm = 'media') => new Promise((r) => st.permissionRequest({ getURL: () => url }, perm, r, { requestingUrl: url }));
check(await ask(base + '/'), 'mic granted to the lab window page');
check(await ask(base.replace('127.0.0.1', 'localhost') + '/'), 'mic also granted through localhost');
check(!(await ask('https://example.com/')), 'mic refused to any other page');
check(!(await ask(base + '/', 'geolocation')), 'other permissions refused');
check(st.permissionCheck(null, 'media', base) === true && st.permissionCheck(null, 'media', 'https://example.com') === false, 'consistent permission check');
check(await ask(base + '/', 'clipboard-sanitized-write') && !(await ask('https://example.com/', 'clipboard-sanitized-write')),
  'the clipboard (Settings → Clients → Copy): granted to the studio only');

// the menus
const labels = JSON.stringify(st.menu || []);
check(/Engine/.test(labels) && /Simulated/.test(labels) && /models folder/.test(labels) && /agents folder/.test(labels) && /Copy address for clients/.test(labels), 'menus: engine, folders (agents, models), clients address');
const edit = (st.menu || []).findIndex((m) => m.role === 'editMenu');
check(edit > 0 && (st.menu[edit + 1] || {}).label === 'View', 'menus: an Edit menu (copy, paste…: on macOS, Cmd+C and Cmd+V only work through it), before View', (st.menu || []).map((m) => m.label || m.role));
{
  const electron = require('electron');
  const item = st.menu.find((m) => m.label === 'Files').submenu.find((i) => i.label === 'Check for updates…');
  if (item) item.click();
  await sleep(50);
  const upd = await (await fetch(`${base}/api/updates`)).json();
  check(item && win.scripts.some((js) => /window\.vikUpdates\(true\)/.test(js)) && electron.autoUpdater.feed === null,
    "Files → Check for updates…: the studio's Updates window opens and checks (window.vikUpdates); from the source code, no updater", win.scripts);
  check(upd.version === '3.1.0' && upd.status === 'source' && upd.mode === 'none', 'the Updates window gets this version from the server (GET /api/updates): run from the source code', upd);
}
{
  const save = st.menu.find((m) => m.label === 'Files').submenu[0];
  save.click();
  check(save.label === 'Save' && save.accelerator === 'CmdOrCtrl+S' && win.scripts.some((js) => /window\.vikSave\(\)/.test(js)),
    'Files → Save (Ctrl+S): the page saves the agent now (window.vikSave)', { label: save.label, scripts: win.scripts });
}
const engineMenu = st.menu.find((m) => m.label === 'Engine');
engineMenu.submenu.find((i) => /Copy address/.test(i.label || '')).click();
check(st.clipboard === health.wsUrl, '"Copy address for clients" copies the clients\' WebSocket address', st.clipboard);
engineMenu.submenu.find((i) => /QVAC/.test(i.label || '')).click();
check(st.relaunched && !st.relaunched.args.includes('--mock') && st.exited === 0, 'switching to the QVAC engine relaunches the app without --mock', st.relaunched);

// external links open in the browser
check(win.openHandler({ url: 'https://cables.gl' }).action === 'deny', 'external links do not open inside the app');
{
  // the window never leaves the studio: a link followed, a file dropped on it
  const electron = require('electron');
  const opened = [];
  const open = electron.shell.openExternal;
  electron.shell.openExternal = (u) => { opened.push(u); return Promise.resolve(); };
  const go = (url) => { const e = { url, prevented: false, preventDefault() { this.prevented = true; } }; win.wcEvents['will-navigate'](e, url); return e.prevented; };
  const away = go('https://example.com/page');
  const file = go('file:///C:/Users/e/agent.vik.json');
  const own = go(base + '/');
  electron.shell.openExternal = open;
  check(away && file && !own && opened.join() === 'https://example.com/page', 'the window stays on the studio: a web link opens in the browser, a dropped file goes nowhere', { away, file, own, opened });
  // closing the window: the studio saves the edits typed a moment ago, then the window closes
  const before = win.scripts.length;
  win.close();
  await until(() => win.destroyed, 2000);
  check(win.scripts.slice(before).some((js) => /vikSaveBeforeClose/.test(js)) && win.destroyed, 'closing the window saves the edits first (window.vikSaveBeforeClose), then it closes', win.scripts.slice(before));
}

// Settings → VIK folder: where things are, then a move (copied, chosen, VIK restarts there)
{
  const userData = require('electron').app.getPath('userData');
  const where = await (await fetch(`${base}/api/folder`)).json();
  check(where.movable && where.dir === '' && where.agents === join(userData, 'agents') && where.models === join(fakeHome, '.qvac', 'models') && where.holds.agents > 0 && where.holds.models === 4096,
    'VIK folder: the usual places (agents in the settings folder, models in <home>/.qvac/models), and what they hold', where);
  const D = mkdtempSync(join(tmpdir(), 'vik-moved-'));
  st.relaunched = null;
  const r = await fetch(`${base}/api/folder/move`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dir: D }) });
  check(r.status === 200, 'VIK folder: a move starts', await r.clone().text());
  check(await until(() => st.relaunched, 5000) && existsSync(join(D, 'agents', 'station-kiosk', 'persona.md')) && existsSync(join(D, '.qvac', 'models', 'whisper-test.bin')),
    'VIK folder: the agents and the models are copied, then VIK restarts', st.relaunched);
  const pointer = JSON.parse(readFileSync(join(userData, 'folder.json'), 'utf8'));
  check(pointer.dir === D && pointer.previous === '' && existsSync(join(fakeHome, '.qvac', 'models', 'whisper-test.bin')),
    'VIK folder: folder.json names the new folder and the one left (its copies go at the next launch, not before)', pointer);
}

// quitting closes the server
const { app } = (await import('node:module')).createRequire(import.meta.url)('electron');
app.quit();
await sleep(600);
let closed = false;
try { await fetch(base + '/health'); } catch { closed = true; }
check(closed, 'quitting stops the server');
check(st.errors.length === 0, 'no error box', st.errors);
process.exit(summary() ? 1 : 0);
