// Runs inside the school's Moodle page, as you, and only reads. It asks the same questions
// Moodle's own dashboard asks and leaves the answer in syllabellResult for the app.
"use strict";
(async () => {
  if (globalThis.syllabellBusy) return;
  globalThis.syllabellBusy = true;
  globalThis.syllabellResult = "";
  const text = [...document.scripts].map(s => s.text).join("\n"), config = readConfig(text);
  // Why we think nobody is signed in. Only a short reason, nothing about you.
  const why = !config ? "no Moodle settings on this page" : visitor(text, [...document.links].map(a => a.href)) ? "the page says visitor"
    : new URL(config.root).origin !== location.origin ? "different address" : "";
  globalThis.syllabellWhy = why;
  if (why) { globalThis.syllabellResult = "signedOut"; return; }

  async function ask(method, args) {
    const r = await fetch(`${config.root}/lib/ajax/service.php?sesskey=${config.key}&info=${method}`, {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify([{ index: 0, methodname: method, args }]) });
    let data;
    try { data = await r.json(); } catch { throw new Error("The school's site didn't answer. Try again later."); }
    const first = Array.isArray(data) ? data[0] : data;
    if (first?.error) {
      const code = first.exception?.errorcode ?? first.errorcode ?? "";
      if (/login|sesskey/i.test(code)) globalThis.syllabellWhy = `Moodle said ${code}`;
      throw Object.assign(new Error(first.exception?.message ?? "Moodle said no."), { signedOut: /login|sesskey/i.test(code),
        closed: code === "requireloginerror" }); // on a single course this means "you can't open this one", not "signed out"
    }
    return first.data;
  }

  const groups = {}, missed = [], closed = [], courses = [], older = [], now = Math.floor(Date.now() / 1000);
  const want = globalThis.syllabellWant ?? {}; // what you chose to hide or show, by course number
  try {
    const found = new Map();
    for (const [classification, when] of [["inprogress", "now"], ["future", "soon"]]) {
      const list = await ask("core_course_get_enrolled_courses_by_timeline_classification", { offset: 0, limit: 0, classification, sort: "fullname" });
      for (const c of list.courses) if (!found.has(c.id)) found.set(c.id, { id: c.id, name: courseName(c.shortname || c.fullname), when: whenIs(c.shortname, c.startdate, now, when) });
    }
    const all = [...found.values()], skip = c => want[c.id] ? want[c.id] === "hide" : c.when === "past";
    older.push(...all.filter(skip));
    for (const c of all.filter(c => !skip(c)).slice(0, 40)) {
      try {
        const items = groups[`c${c.id}`] = courseItems(c, JSON.parse(await ask("core_courseformat_get_state", { courseid: c.id })), config.root);
        courses.push({ ...c, items: items.length, list: items.slice(-150).map(i => ({ id: i.id, title: i.title, kind: i.kind, url: i.url })), url: ownLink(`${config.root}/course/view.php?id=${c.id}`, config.root) });
      }
      catch (e) { if (e.signedOut && !e.closed) throw e; if (e.closed) closed.push(c); else missed.push(c.name); }
    }
    if (!courses.length && !older.length) missed.push("any current courses");
    let due;
    try {
      const r = await ask("core_calendar_get_action_events_by_timesort", { limitnum: 50, timesortfrom: now });
      due = r.events.filter(e => !older.some(c => c.id === e.course?.id)).map(e => ({ id: e.id, title: plain(e.activityname || e.name), course: courseName(e.course?.shortname),
        when: e.timesort, url: ownLink(e.url, config.root) }));
    } catch (e) { if (e.signedOut && !e.closed) throw e; missed.push("due dates"); }
    globalThis.syllabellResult = JSON.stringify({ root: config.root, groups, due, courses, closed, older, problem: missed.length ? `Couldn't read: ${missed.join(", ")}` : "" });
  } catch (e) {
    globalThis.syllabellResult = e.signedOut ? "signedOut" : JSON.stringify({ error: e.message });
  }
})();
