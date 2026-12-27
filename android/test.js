// node --test android/test.js
"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
const CORE = read("../browser/core.js");
const PAGE = 'var M={};M.cfg={"wwwroot":"https:\\/\\/moodle.test","sesskey":"abc","userId":56};';

async function collect(answers, { want = {}, script = PAGE, origin = "https://moodle.test", links = ["https://moodle.test/login/logout.php?sesskey=abc"] } = {}) {
  const asked = [];
  const c = vm.createContext({ syllabellWant: want, document: { scripts: [{ text: script }], links: links.map(href => ({ href })) }, location: { origin }, URL, Date, JSON,
    fetch: async (url, o) => { const { methodname } = JSON.parse(o.body)[0]; asked.push(url); return { json: async () => [answers[methodname]] }; } });
  vm.runInContext(CORE + "\n" + read("assets/collect.js"), c);
  await new Promise(r => setTimeout(r, 30));
  return { result: c.syllabellResult, asked };
}
const good = {
  core_course_get_enrolled_courses_by_timeline_classification: { data: { courses: [{ id: 7, shortname: "EECS &amp; more" }] } },
  core_courseformat_get_state: { data: JSON.stringify({ cm: [{ id: 1, name: "Lab 1", module: "assign", url: "https://moodle.test/mod/assign/view.php?id=1" }] }) },
  core_calendar_get_action_events_by_timesort: { data: { events: [{ id: 9, name: "Lab 1 due", timesort: 2e9, url: "https://evil.test/x", course: { shortname: "EECS" } }] } },
};
test("reads courses and due dates, and keeps links on the school's site", async () => {
  const { result, asked } = await collect(good), r = JSON.parse(result);
  assert.equal(r.groups.c7[0].title, "Lab 1"); assert.equal(r.groups.c7[0].course, "EECS & more");
  assert.equal(r.due[0].url, "https://moodle.test"); assert.equal(r.problem, ""); assert.equal(r.courses[0].items, 1);
  assert.ok(asked.every(u => u.startsWith("https://moodle.test/lib/ajax/service.php")));
});
test("says when you're signed out", async () => {
  const no = { error: true, exception: { errorcode: "servicerequireslogin", message: "x" } };
  assert.equal((await collect({ core_course_get_enrolled_courses_by_timeline_classification: no })).result, "signedOut");
});
test("one closed course doesn't look like being signed out", async () => {
  const closed = { error: true, exception: { errorcode: "requireloginerror", message: "Course or activity not accessible." } };
  const r = JSON.parse((await collect({ ...good, core_courseformat_get_state: closed })).result);
  assert.equal(r.closed[0].name, "EECS & more"); assert.match(r.problem, /any current courses/); assert.equal(r.due.length, 1); assert.equal(Object.keys(r.groups).length, 0);
});
test("a guest is not 'all clear'", async () => {
  for (const o of [{ script: PAGE.replace("56", "1") }, { script: PAGE.replace("56", "0") }, { script: PAGE.replace(',"userId":56', ""), links: ["https://moodle.test/login/index.php"] }]) {
    const r = await collect(good, o); assert.equal(r.result, "signedOut"); assert.equal(r.asked.length, 0);
  }
});
test("no courses is said out loud", async () => {
  const r = await collect({ ...good, core_course_get_enrolled_courses_by_timeline_classification: { data: { courses: [] } } });
  assert.match(JSON.parse(r.result).problem, /any current courses/);
});
test("does nothing on a page that isn't the school's Moodle", async () => {
  for (const o of [{ script: "" }, { origin: "https://other.test" }]) { const r = await collect(good, o); assert.equal(r.result, "signedOut"); assert.equal(r.asked.length, 0); }
});
test("background check: quiet first time, then only what's new, and keeps the school", () => {
  const c = vm.createContext({ URL }); vm.runInContext(CORE + "\n" + read("assets/sweep.js"), c);
  const item = id => ({ id, title: id, kind: "file", course: "A", url: "https://moodle.test" });
  const run = (s, found) => JSON.parse(c.sweep(JSON.stringify(s), JSON.stringify(found), 100));
  const one = run({ root: "https://moodle.test", name: "T" }, { groups: { c1: [item("m1")] }, due: [] });
  assert.equal(one.fresh.length, 0); assert.equal(one.state.root, "https://moodle.test"); assert.equal(one.state.name, "T");
  const two = run(one.state, { groups: { c1: [item("m1"), item("m2")] }, due: [] });
  assert.deepEqual(two.fresh.map(f => f.id), ["m2"]); assert.deepEqual({ ...two.note }, { title: "A: m2", text: "New file" }); assert.equal(one.note, null);
  const d = when => [{ id: 5, title: "Lab 9", course: "A", when, url: "https://moodle.test" }], g = { c1: [item("m1"), item("m2")] };
  const three = run(two.state, { groups: g, due: d(9e8) }); assert.equal(three.note.title, "New due date");
  assert.equal(run(three.state, { groups: g, due: d(9e8) }).note, null);
  assert.equal(run(three.state, { groups: g, due: d(9.1e8) }).note.title, "A due date moved");
  assert.equal(run(two.state, { groups: { c1: [item("m1"), item("m2")] }, due: [] }).fresh.length, 0);
  assert.equal(run(two.state, { error: "x" }).state, null);
});

test("one notification sums it up, test prep first", () => {
  const c = vm.createContext({ URL }); vm.runInContext(CORE + "\n" + read("assets/sweep.js"), c);
  const i = (title, course, kind = "file") => ({ title, course, kind }), a = "EECS 2021 lecture 1", say = (f, d = []) => ({ ...c.summary(f, d, "America/Toronto") });
  assert.deepEqual(say([i("Final exam practice", a)]), { title: "EECS 2021: Final exam practice", text: "New file" });
  assert.deepEqual(say([i("Week 9", a), i("Midterm review", a)]), { title: "Maybe test prep: Midterm review", text: "EECS 2021: Midterm review, Week 9" });
  assert.equal(say([i("Latest notes", a), i("Lab 2", a)]).title, "2 new things in EECS 2021");
  assert.equal(say([1, 2, 3, 4, 5].map(n => i(`W${n}`, a)).concat(i("X", "EECS 2030 lab 1"))).text, "EECS 2021: W1, W2, W3 and 2 more\nEECS 2030: X");
  const text = say([], [{ title: "Lab 9", course: a, when: 1799470740, moved: false }]).text; assert.match(text, /^EECS 2021: Lab 9 is due Fri.*Jan.* 8.*11:59/);
  assert.match(say([], [{ title: "Lab 9", course: a, when: 1799470800, moved: false }]).text, /is due Fri.*Jan.* 8.*11:59/); // 12:00 AM on Saturday
});

test("courses that open at the start of term are one notification", () => {
  const c = vm.createContext({ URL }); vm.runInContext(CORE + "\n" + read("assets/sweep.js"), c);
  const root = "https://moodle.test", f = (id, course, title = "Week 1") => ({ id, title, kind: "file", course, url: root }), a = "EECS 2031 lecture 1", b = "EECS 3482 lecture 1", lab = "EECS 2031 lab 1";
  const old = { root, checked: 5, due: [], seen: { c1: ["m1"] }, closed: [{ id: 2 }, { id: 3 }, { id: 4 }] };
  const go = groups => JSON.parse(c.sweep(JSON.stringify(old), JSON.stringify({ root, groups, due: [] }), 100)).note;
  assert.deepEqual(go({ c2: [f("m2", a, "Course outline"), f("m3", a)] }), { title: "EECS 2031: Now open, 2 things inside, with the outline", text: "Tap to look around" });
  assert.deepEqual(go({ c2: [f("m2", a)], c3: [f("m4", b), f("m5", b)], c4: [f("m6", lab)] }), { title: "2 courses just opened", text: "EECS 2031: now open, 1 thing inside\nEECS 3482: now open, 2 things inside" });
  assert.equal(go({ c2: [f("m2", a)], c4: [f("m6", lab)] }).title, "EECS 2031 just opened"); // lecture and lab pages of one course
  assert.equal(go({ c1: [f("m1", a), f("m7", a, "Quiz 1 practice")], c3: [f("m4", b)] }).title, "Maybe test prep: Quiz 1 practice");
});

test("a hidden course isn't read, and neither are its due dates", async () => {
  const more = { ...good, core_calendar_get_action_events_by_timesort: { data: { events: [{ id: 9, name: "x", timesort: 2e9, url: "", course: { id: 7, shortname: "EECS" } }] } } };
  const r = JSON.parse((await collect(more, { want: { 7: "hide" } })).result);
  assert.equal(r.courses.length, 0); assert.equal(r.older[0].id, 7); assert.equal(r.due.length, 0); assert.equal(r.problem, "");
});
