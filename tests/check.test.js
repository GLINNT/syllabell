// The add-on's checker, against made-up answers from Moodle. node --test tests/check.test.js
"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const read = f => fs.readFileSync(path.join(__dirname, "../browser", f), "utf8");
const PAGE = 'var M={};M.cfg={"wwwroot":"https:\\/\\/moodle.test","sesskey":"abc","userId":56};';

async function run(reply, saved = {}) {
  const store = { ...saved };
  const c = vm.createContext({ document: { scripts: [{ text: PAGE }], links: [{ href: "https://moodle.test/login/logout.php?sesskey=abc" }] }, location: { origin: "https://moodle.test" }, URL, Date, JSON,
    navigator: { locks: { request: (_, f) => f() } },
    browser: { storage: { local: { get: async k => ({ [k]: store[k] }), set: async o => { Object.assign(store, JSON.parse(JSON.stringify(o))); } } }, runtime: { sendMessage: async () => {}, onMessage: { addListener() {} } } },
    fetch: async (_, o) => { const [{ methodname, args }] = JSON.parse(o.body); return { json: async () => [reply(methodname, args)] }; } });
  vm.runInContext(read("core.js") + "\n" + read("check.js"), c);
  await new Promise(r => setTimeout(r, 60));
  return store["site:https://moodle.test"];
}
const no = errorcode => ({ error: true, exception: { errorcode, message: "Moodle said this" } });
const courses = [{ id: 7, shortname: "Open one" }, { id: 8, shortname: "Shut one" }, { id: 9, shortname: "2020_LE_EECS_F_1000__3_A_EN_A_LECT_01" }];
const moodle = ({ shut = [8], list } = {}) => (method, args) => {
  if (/timeline_classification/.test(method)) return list ?? { data: { courses } };
  if (/get_state/.test(method)) { if (args.courseid === 9) throw new Error("asked about a past course"); return shut.includes(args.courseid) ? no("requireloginerror") : { data: JSON.stringify({ cm: [{ id: 1, name: "Lab 1", module: "assign", url: "https://moodle.test/mod/assign/view.php?id=1" }] }) }; }
  if (/action_events/.test(method)) return { data: { events: [{ id: 1, name: "Lab 1", timesort: 2e9, url: "", course: { id: 7, shortname: "Open one" } }, { id: 2, name: "Old", timesort: 2e9, url: "", course: { id: 9, shortname: "x" } }] } };
  return { data: { notifications: [] } };
};
test("a closed course is skipped, and the rest is still read", async () => {
  const s = await run(moodle()); assert.equal(s.problem, ""); assert.ok(s.checked); assert.ok(s.seen.c7); assert.equal(s.due.length, 1); assert.equal(s.due[0].title, "Lab 1");
});
test("if every course is closed, it says so instead of saying all clear", async () => {
  assert.match((await run(moodle({ shut: [7, 8] }))).problem, /any current courses/);
});
test("when every course was closed and one opens, you hear about it", async () => {
  const slot = "site:https://moodle.test", before = await run(moodle({ shut: [7, 8] }));
  assert.deepEqual(before.news, []);
  const after = await run(moodle(), { [slot]: { ...before, checked: before.checked - 3600 } });
  assert.deepEqual(after.news.map(n => [n.id, n.course]), [["o7", "Open one"]]); assert.equal(after.problem, "");
  assert.equal((await run(moodle(), { [slot]: { ...after, checked: after.checked - 3600 } })).news.length, 1); // said once
});
test("a real sign-out still asks you to sign in, and keeps what it had", async () => {
  const s = await run(moodle({ list: no("servicerequireslogin") }), { "site:https://moodle.test": { checked: 5, due: [{ id: 3 }], seen: {} } });
  assert.match(s.problem, /Sign in/); assert.equal(s.checked, 5); assert.equal(s.due.length, 1);
});

// Things that happen while a check is still waiting for Moodle.
async function during(saved, act) {
  const slot = "site:https://moodle.test", store = { ...saved };
  const local = { get: async k => k === null ? { ...store } : { [k]: store[k] }, set: async o => { Object.assign(store, JSON.parse(JSON.stringify(o))); }, remove: async ks => { for (const k of [ks].flat()) delete store[k]; } };
  const answer = moodle(); let acted;
  const c = vm.createContext({ document: { scripts: [{ text: PAGE }], links: [{ href: "https://moodle.test/login/logout.php?sesskey=abc" }] }, location: { origin: "https://moodle.test" }, URL, Date, JSON,
    navigator: { locks: { request: (_, f) => f() } }, browser: { storage: { local }, runtime: { sendMessage: async () => {}, onMessage: { addListener() {} } } },
    fetch: async (_, o) => { await (acted ??= act(local, slot)); const [{ methodname, args }] = JSON.parse(o.body); return { json: async () => [answer(methodname, args)] }; } });
  vm.runInContext(read("core.js") + "\n" + read("check.js"), c);
  await new Promise(r => setTimeout(r, 60));
  return store[slot];
}
// The popup's own button, so the test follows whatever it really does.
async function pressForget(local, slot) {
  const src = read("popup.js"), made = [];
  const c = vm.createContext({ Date, Object, Promise, setTimeout: () => {}, document: { getElementById: () => ({ replaceChildren() {} }), createElement: () => { const e = { append() {}, style: {} }; made.push(e); return e; } }, URL,
    browser: { storage: { local }, permissions: { getAll: async () => ({ origins: [] }), contains: async () => false }, tabs: { query: async () => [{}] } } });
  vm.runInContext(src + "\nglobalThis.press = s => forget(s).onclick();", c);
  await c.press([slot]);
}
test("Stop and forget during a check stays forgotten", async () => {
  assert.equal(await during({ "site:https://moodle.test": { checked: 5, seen: {} } }, pressForget), undefined);
});
test("Stop and forget during the very first check stays forgotten", async () => assert.equal(await during({}, pressForget), undefined));
test("checking again after forgetting works", async () => {
  const store = {}; await pressForget({ get: async () => ({}), set: async o => Object.assign(store, o), remove: async () => {} }, "site:https://moodle.test");
  for (const k in store) store[k] -= 1000; // a second ago
  assert.ok((await run(moodle(), store)).checked);
});
test("a reminder doesn't undo a check that finished meanwhile", async () => {
  const slot = "site:https://moodle.test", when = Math.floor(Date.now() / 1000) + 3600, due = [{ id: 1, when, title: "Lab 1", course: "", url: "https://moodle.test/x" }], store = { [slot]: { due, news: [] } };
  const on = { addListener() {} }; let ring;
  const c = vm.createContext({ Date, Object, Math, importScripts() {}, browser: { storage: { local: { get: async k => JSON.parse(JSON.stringify(k === null ? store : { [k]: store[k] })), set: async o => { Object.assign(store, JSON.parse(JSON.stringify(o))); } } },
    notifications: { create: async () => { store[slot] = { due, news: [{ id: 9 }] }; }, onClicked: on }, permissions: { onAdded: on, onRemoved: on }, runtime: { onInstalled: on, onStartup: on, onMessage: on }, alarms: { onAlarm: { addListener: f => { ring = f; } } } } });
  vm.runInContext(read("core.js") + "\n" + read("background.js"), c); await ring();
  assert.equal(store[slot].news.length, 1); assert.deepEqual(store[slot].told, [`1@${when}`]);
});
