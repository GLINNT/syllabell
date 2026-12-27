const { test } = require("node:test"), assert = require("node:assert");
const c = require("../browser/core.js");
const root = "https://m.example.edu/moodle";
test("reads Moodle's address and session key", () => {
  assert.deepEqual(c.readConfig('M.cfg = {"wwwroot":"https:\\/\\/m.example.edu\\/moodle","sesskey":"aB3"};'), { root, key: "aB3" });
  assert.equal(c.readConfig("just a page"), null);
});
test("links can only go to the school", () => {
  assert.equal(c.ownLink("https://evil.example/x", root), root);
  assert.equal(c.ownLink("javascript:alert(1)", root), root);
  assert.equal(c.ownLink(root + "/mod/quiz/view.php?id=1&amp;a=2", root), root + "/mod/quiz/view.php?id=1&a=2");
});
test("skips labels and names the kinds", () => {
  const got = c.courseItems({ id: 1, name: "CS" }, { cm: [{ id: 1, name: "Hi", module: "label" }, { id: 2, name: "A &amp; B", module: "assign", url: root + "/a" }] }, root);
  assert.deepEqual(got.map(g => [g.id, g.title, g.kind]), [["m2", "A & B", "assignment"]]);
});
test("first look is quiet, then only new things count", () => {
  const a = { id: "m1" }, b = { id: "m2" };
  const one = c.update({}, { groups: { c1: [a] } }, 10);
  assert.equal(one.fresh.length, 0);
  const two = c.update(one.state, { groups: { c1: [a, b], c2: [{ id: "m9" }] } }, 20);
  assert.deepEqual(two.fresh.map(f => f.id), ["m2", "o2"]); // and one line for the course that just opened
  assert.equal(c.update(two.state, { groups: { c1: [a, b] } }, 30).fresh.length, 0);
});
test("a course that couldn't be read isn't forgotten", () => {
  const one = c.update({}, { groups: { c1: [{ id: "m1" }] }, due: [{ id: 5 }] }, 1);
  const two = c.update(one.state, { groups: {} }, 2);
  assert.deepEqual([two.state.seen, two.state.due], [{ c1: ["m1"] }, [{ id: 5 }]]);
});
test("a course that opens later gets one line, once, and only when it really just opened", () => {
  const i = (id, title) => ({ id, title, course: "EECS 2031 lecture 1", kind: "file", url: root }), groups = { c1: [i("m1", "A")], c2: [i("m8", "Course Outline"), i("m9", "Week 1")] };
  const old = { checked: 5, seen: { c1: ["m1"] }, closed: [{ id: 2 }] }, two = c.update(old, { root, groups }, 20);
  assert.deepEqual(two.fresh, [{ id: "o2", title: "Now open, 2 things inside, with the outline", kind: "course", course: "EECS 2031 lecture 1", url: `${root}/course/view.php?id=2`, found: 20 }]);
  assert.equal(c.update(two.state, { root, groups }, 30).fresh.length, 0);
  const quiet = o => assert.equal(c.update({ ...old, closed: [], ...o }, { root, groups }, 20).fresh.length, 0);
  quiet({ checked: undefined }); quiet({ want: { 2: "show" } }); quiet({ problem: "Couldn't read: EECS 2031 lecture 1" });
  assert.equal(c.update({ ...old, problem: "Couldn't read: due dates" }, { root, groups }, 20).fresh.length, 1); // it was shut last time, so this is real
  assert.equal(c.update(old, { root, groups: { ...groups, c2: [] } }, 20).fresh.length, 0); // open but empty: wait for the first file
  assert.equal(c.update({ checked: 5, seen: {} }, { root, groups: { messages: [i("n1", "Hi")] } }, 20).fresh.length, 0);
});
test("reads past Moodle's limit of 50 due dates", async () => {
  const all = Array.from({ length: 120 }, (_, n) => ({ id: 500 - n, timesort: 100 + n })), asked = [];
  const ask = (_, a) => { asked.push(a); const from = a.aftereventid ? all.findIndex(e => e.id === a.aftereventid) + 1 : 0; return { events: all.slice(from, from + a.limitnum) }; };
  assert.deepEqual((await c.dueEvents(ask, 1)).map(e => e.id), all.map(e => e.id)); assert.equal(asked.length, 3);
  let stuck = 0; assert.equal((await c.dueEvents(() => { stuck++; return { events: all.slice(0, 50) }; }, 1)).length, 50); assert.equal(stuck, 2); // a site that ignores "after"
  let few = 0; assert.equal((await c.dueEvents(() => { few++; return { events: [] }; }, 1)).length, 0); assert.equal(few, 1);
});
test("reminds once per date", () => {
  const s = { due: [{ id: 1, when: 1000 }, { id: 2, when: 999999 }] };
  assert.equal(c.reminders(s, 500).length, 1);
  assert.equal(c.reminders({ ...s, told: ["1@1000"] }, 500).length, 0);
  assert.equal(c.reminders({ ...s, told: ["1@900"] }, 500).length, 1);
});

test("a guest or signed-out page is a visitor, a signed-in one isn't", () => {
  const { visitor } = require("../browser/core.js"), out = ["https://m.test/login/logout.php?sesskey=a"], login = ["https://m.test/login/index.php"];
  assert.equal(visitor('"userId":1,', login), true); assert.equal(visitor('"userId":0,', []), true); assert.equal(visitor("", login), true);
  assert.equal(visitor('"userId":56,', out), false); assert.equal(visitor('"userId":56,', login), false); assert.equal(visitor("", out), false); assert.equal(visitor("", []), false);
});

test("York's long course codes become short names, others stay as they are", () => {
  const { courseName } = require("../browser/core.js");
  assert.equal(courseName("2026_LE_EECS_F_2001__3_C_EN_A_LECT_01"), "EECS 2001 lecture 1");
  assert.equal(courseName("2026_LE_EECS_F_2021__4_A_EN_A_LAB_01"), "EECS 2021 lab 1");
  assert.equal(courseName("2026_LE_EECS_F_2001__3_C_EN_A_TUTR_01"), "EECS 2001 tutorial 1");
  assert.equal(courseName("2026_LE_EECS_F_2001__3_BC_MERGED_EN_A_LECT_01"), "EECS 2001 lecture 1");
  assert.equal(courseName("BIO &amp; me"), "BIO & me"); assert.equal(courseName(undefined), "");
});

test("York's terms: over, on now, or coming up", () => {
  const { whenIs } = require("../browser/core.js"), at = d => Date.parse(d) / 1000, c = (y, t) => `${y}_LE_EECS_${t}_2031__3_A_EN_A_LECT_01`;
  const is = (code, day, start = 0) => whenIs(code, start, at(day), "other");
  assert.equal(is(c(2026, "F"), "2026-12-26"), "now"); assert.equal(is(c(2026, "F"), "2027-01-05"), "past");
  assert.equal(is(c(2026, "W"), "2026-11-20"), "soon"); assert.equal(is(c(2026, "W"), "2026-12-26"), "now"); assert.equal(is(c(2026, "W"), "2027-05-10"), "past");
  assert.equal(is(c(2025, "W"), "2026-12-26"), "past"); assert.equal(is(c(2025, "F"), "2026-12-26"), "past");
  assert.equal(is(c(2027, "W"), "2026-12-26", at("2027-01-04")), "now"); // if York names winter by its own year
  assert.equal(is(c(2026, "Y"), "2027-02-01"), "now"); assert.equal(is(c(2026, "S1"), "2026-12-26"), "past"); assert.equal(is("BIO 101", "2026-12-26"), "other");
});

test("what a file covers comes from its own headings", () => {
  const { outline } = require("../browser/core.js"), slide = (h, ...l) => ["EECS 2021 slides", h, ...l].join("\n");
  const o = outline([slide("Memory Hierarchy", "fast and small"), slide("Cache Memory", "a"), slide("Cache Memory (cont'd)", "b"), slide("Contents"), slide("int x = 5;"), slide("• Virtual Memory", "The quiz on Oct 22 is worth 10%")].join("\n\u0001"));
  assert.deepEqual([...o.topics], ["Memory Hierarchy", "Cache Memory", "Virtual Memory"]); assert.deepEqual([...o.watch], ["The quiz on Oct 22 is worth 10%"]);
  const doc = outline(`1. Course Description\n${"words and more words here. ".repeat(20)}\n2.1 Grading Scheme\nlower case line\nContents ........ 4`);
  assert.deepEqual([...doc.topics], ["Course Description", "Grading Scheme"]);
  assert.deepEqual([...outline("just a note").topics], []);
});

test("a 12:00 AM deadline is shown as 11:59 PM the night before", () => {
  const { dueShown } = require("../browser/core.js"), at = iso => Date.parse(iso) / 1000, T = "America/Toronto";
  assert.equal(dueShown(at("2027-01-23T05:00:00Z"), T), at("2027-01-23T04:59:00Z"));
  for (const t of ["2027-01-23T04:59:00Z", "2027-01-23T05:01:00Z", "2027-01-23T17:00:00Z", "2027-01-23T00:00:00Z"]) assert.equal(dueShown(at(t), T), at(t), t);
});
