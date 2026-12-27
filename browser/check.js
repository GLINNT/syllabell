// Runs on the pages of the one Moodle site you turned it on for. It asks Moodle
// the same questions Moodle's own dashboard asks, as you, and only reads.
"use strict";

if (!globalThis.syllabellReady) {
  globalThis.syllabellReady = true;
  const api = globalThis.browser ?? globalThis.chrome;
  const WAIT = 15 * 60;
  const text = [...document.scripts].map(s => s.text).join("\n");
  const config = readConfig(text), guest = visitor(text, [...document.links].map(a => a.href));

  async function ask(method, args) {
    const r = await fetch(`${config.root}/lib/ajax/service.php?sesskey=${config.key}&info=${method}`, {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
      body: JSON.stringify([{ index: 0, methodname: method, args }]),
    });
    let data;
    try { data = await r.json(); } catch { throw new Error("Moodle didn't answer. Reload the page and try again."); }
    const first = Array.isArray(data) ? data[0] : data;
    if (first?.error) {
      const code = first.exception?.errorcode ?? first.errorcode ?? "";
      throw Object.assign(new Error(first.exception?.message ?? "Moodle said no."), { signedOut: /login|sesskey/i.test(code),
        closed: code === "requireloginerror" }); // on a single course this means "you can't open this one", not "signed out"
    }
    return first.data;
  }

  async function collect(now) {
    const groups = {}, missed = [], closed = [];
    const list = await ask("core_course_get_enrolled_courses_by_timeline_classification",
      { offset: 0, limit: 0, classification: "inprogress", sort: "fullname" });
    const over = list.courses.filter(c => whenIs(c.shortname, c.startdate, now, "now") === "past"), on = list.courses.filter(c => !over.includes(c));
    for (const c of on.slice(0, 40)) {
      const course = { id: c.id, name: courseName(c.shortname || c.fullname) };
      try {
        const state = JSON.parse(await ask("core_courseformat_get_state", { courseid: c.id }));
        groups[`c${c.id}`] = courseItems(course, state, config.root);
      } catch (e) {
        if (e.signedOut && !e.closed) throw e;
        (e.closed ? closed : missed).push(course.name);
      }
    }
    if (closed.length && closed.length === on.length) missed.push("any current courses"); // one or two closed ones are normal
    let due;
    try {
      const r = await ask("core_calendar_get_action_events_by_timesort", { limitnum: 50, timesortfrom: now });
      due = r.events.filter(e => !over.some(c => c.id === e.course?.id)).map(e => ({ id: e.id, title: plain(e.activityname || e.name), course: courseName(e.course?.shortname),
        when: e.timesort, url: ownLink(e.url, config.root) }));
    } catch (e) { if (e.signedOut && !e.closed) throw e; missed.push("due dates"); }
    try {
      const r = await ask("message_popup_get_popup_notifications", { useridto: 0, newestfirst: true, limit: 20, offset: 0 });
      groups.messages = r.notifications.map(n => ({ id: `n${n.id}`, title: plain(n.subject), kind: "message", course: "",
        url: ownLink(n.contexturl || config.root, config.root) }));
    } catch (e) { if (e.signedOut && !e.closed) throw e; } // some schools turn this off
    return { groups, due, problem: missed.length ? `Couldn't read: ${missed.join(", ")}` : "" };
  }

  // One check at a time, even with several Moodle tabs open.
  const check = force => navigator.locks.request("syllabell", async () => {
    const began = Date.now(), now = Math.floor(began / 1000), slot = `site:${config.root}`;
    // "Stop and forget" pressed during a check wins over that check.
    const keep = async state => {
      if (((await api.storage.local.get("forgot")).forgot ?? 0) >= began) return false;
      await api.storage.local.set({ [slot]: state });
      return true;
    };
    const old = (await api.storage.local.get(slot))[slot] ?? {};
    if (!force && now - (old.checked ?? 0) < WAIT) return;
    try {
      if (guest) throw Object.assign(new Error("Not signed in."), { signedOut: true });
      const { state, fresh } = update(old, await collect(now), now);
      if (await keep(state) && fresh.length) await api.runtime.sendMessage({ type: "news", root: config.root, items: fresh });
    } catch (e) {
      await keep({ ...old, problem: e.signedOut ? "Sign in to Moodle, then check again." : e.message });
    }
  });

  if (config) {
    api.runtime.onMessage.addListener((m, _, reply) => {
      if (m.type !== "check") return;
      check(true).then(() => reply(true), () => reply(false));
      return true;
    });
    check(false);
  }
}
