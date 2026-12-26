// node --test android/test.js
"use strict";
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), vm = require("node:vm"), path = require("node:path");
const read = f => fs.readFileSync(path.join(__dirname, f), "utf8");
const CORE = read("../browser/core.js");
const PAGE = 'var M={};M.cfg={"wwwroot":"https:\\/\\/moodle.test","sesskey":"abc"};';

async function collect(answers, { script = PAGE, origin = "https://moodle.test" } = {}) {
  const asked = [];
  const c = vm.createContext({ document: { scripts: [{ text: script }] }, location: { origin }, URL, Date, JSON,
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
  assert.equal(r.due[0].url, "https://moodle.test"); assert.equal(r.problem, "");
  assert.ok(asked.every(u => u.startsWith("https://moodle.test/lib/ajax/service.php")));
});
test("says when you're signed out", async () => {
  const no = { error: true, exception: { errorcode: "servicerequireslogin", message: "x" } };
  assert.equal((await collect({ core_course_get_enrolled_courses_by_timeline_classification: no })).result, "signedOut");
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
  assert.deepEqual(two.fresh.map(f => f.id), ["m2"]);
  assert.equal(run(two.state, { groups: { c1: [item("m1"), item("m2")] }, due: [] }).fresh.length, 0);
  assert.equal(run(two.state, { error: "x" }).state, null);
});
