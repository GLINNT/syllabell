"use strict";
const app = document.getElementById("app");
const COLOURS = ["#8fd8ff", "#ffb3c7", "#cdbcff", "#ffc48a", "#b6e88f", "#a9c1ff", "#f3b0f5", "#ffe07a"];
let state = JSON.parse(phone.load() || "{}"), busy = false, notice = "", signIn = false, settings = false, sure = false, calendars = null, calendarNote = "", inside = "", reading = "", showOld = false;

function el(tag, props = {}, ...kids) { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; }
const button = (text, onclick, className = "key") => el("button", { textContent: text, onclick, className });
const show = (s, o) => new Date(s * 1000).toLocaleString([], o);
const ago = s => { const m = Math.round((Date.now() / 1000 - s) / 60); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : m < 2880 ? "yesterday" : `${Math.round(m / 1440)} days ago`; };
const midnight = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d; };
const daysAway = s => Math.round((midnight(dueShown(s) * 1000) - midnight(Date.now())) / 864e5);
const count = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
function left(s) { const m = (s - Date.now() / 1000) / 60; return m < 60 ? count(Math.max(1, Math.floor(m)), "min") : m < 2880 ? count(Math.floor(m / 60), "hour") : count(Math.floor(m / 1440), "day"); }
function whenText(s) { const n = daysAway(s), at = dueShown(s), t = show(at, { hour: "numeric", minute: "2-digit" }); return n === 0 ? `Today, ${t}` : n === 1 ? `Tomorrow, ${t}` : `${show(at, { weekday: "short", month: "short", day: "numeric" })}, ${t}`; }
// Each course keeps one colour everywhere, in the order the app first met it.
function colour(course) { const all = [...new Set([...(state.due ?? []), ...(state.news ?? []), ...(state.courses ?? []).map(c => ({ course: c.name }))].map(i => i.course).filter(Boolean))].sort(); return COLOURS[Math.max(0, all.indexOf(course)) % COLOURS.length]; }
function tint(e, course) { e.style.setProperty("--c", colour(course)); return e; }
const save = () => phone.save(JSON.stringify(state));

function check(visible) { busy = true; signIn = false; notice = ""; draw(); phone.check(state.root, visible); }
function choose(name, root) { state = { name, root }; save(); phone.site(root); notice = ""; draw(); scrollTo(0, 0); }

function picker() {
  const list = el("ul"), box = el("input", { id: "find", className: "search", type: "search", placeholder: "York, UCL, Concordia", autocomplete: "off" });
  const fill = () => {
    const q = box.value.trim().toLowerCase(), hits = SCHOOLS.filter(([n, r]) => !q || `${n} ${r}`.toLowerCase().includes(q));
    const row = (name, sub, go) => el("li", {}, el("button", { className: "school", onclick: go }, el("strong", { textContent: name }), el("span", { textContent: sub })));
    const rows = hits.map(([n, r]) => row(n, new URL(r).host, () => choose(n, r)));
    let typed; try { typed = new URL(/^https?:/.test(q) ? q : `https://${q}`); } catch { /* not an address */ }
    if (!hits.length && typed?.hostname.includes(".")) rows.push(row(`Use ${typed.host}`, "It has to be a Moodle site", () => choose(typed.host, `https://${typed.host}${typed.pathname.replace(/\/(my|login)?\/?(index\.php)?$/, "")}`)));
    else if (!hits.length) rows.push(el("li", { textContent: "Not on the list. If your school uses Moodle, type its web address, like moodle.school.ca." }));
    list.replaceChildren(...rows);
  };
  box.oninput = fill; fill();
  return [el("header", { className: "field welcome" }, el("div", { className: "top" }, el("strong", { textContent: "Syllabell" })), el("h1", { textContent: "Know what's due next" }),
    el("p", { textContent: "Your deadlines and new course files in one place, with a reminder before they're due." }), el("label", { className: "for", htmlFor: "find", textContent: "Find your school" }), box),
    el("section", {}, el("h2", { textContent: "Schools" }), list)];
}

function welcome() {
  const fact = (a, b) => el("p", {}, el("strong", { textContent: a }), el("span", { className: "soft", textContent: b }));
  return [el("header", { className: "field welcome" }, el("div", { className: "top" }, el("strong", { textContent: "Syllabell" }), button("Change school", forget, "")), el("h1", { textContent: state.name }),
    el("p", { textContent: `Sign in once on ${new URL(state.root).host}. We'll bring your deadlines back here.` }), button(busy ? "Opening" : "Sign in", () => check(true))),
    ...(notice ? [el("p", { className: "note", textContent: notice })] : []),
    el("div", { className: "facts" }, fact("Your password stays with your school", "You type it on your school's own page. The app doesn't read or save it."),
      fact("It only looks", "A check never hands in, changes or deletes anything."), fact("Your courses stay on this phone", "There's no Syllabell account and no Syllabell server.")),
    el("p", { className: "soft facts", textContent: "Unofficial. Not made or approved by any school, or by Moodle." })];
}

function forget() { state = {}; inside = reading = ""; settings = sure = false; notice = ""; busy = false; signIn = false; phone.forget(); draw(); scrollTo(0, 0); }

// "What's in it?" for one file. The answer stays on this phone, in state.about.
const READABLE = ["file", "page", "assignment"];
function whatsInIt(i) {
  const got = state.about?.[i.id], ask = () => { reading = i.id; draw(); phone.about(i.id, i.url); };
  if (!READABLE.includes(i.kind)) return [];
  if (reading === i.id) return [el("p", { className: "about soft", textContent: "Reading it. The first time can take a few minutes." })];
  if (!got) return [button("What's in it?", ask, "ask")];
  if (got.error) return [el("p", { className: "about", textContent: got.error === "signedOut" ? "Your school signed you out. Tap Check now to sign in, then try again." : got.error }), button("Try again", ask, "ask")];
  const o = got.outline, start = !o?.topics.length && !o?.watch.length, line = (label, text) => el("p", { className: "about" }, el("strong", { textContent: label }), text);
  const facts = [got.pages ? count(got.pages, "page") : "", got.how === "ai" ? "Written by the AI on your phone, so check anything important" : start ? "The first lines" : "Taken from its own headings", got.part ? "covers the first part only" : ""].filter(Boolean).join(". ");
  return [...(got.about ? [el("p", { className: "about", textContent: got.about })] : []),
    ...(o?.topics.length ? [line("Covers: ", o.topics.slice(0, 8).join(", ") + (o.topics.length > 8 ? `, and ${o.topics.length - 8} more` : ""))] : []),
    ...(o?.watch ?? []).map(w => line("Look at: ", w)),
    el("p", { className: "about soft small", textContent: `${facts}.` })];
}
function fromFile(id, got) { // called by the app
  if (reading === id) reading = "";
  if (got.how === "start") { // the text itself: keep only a short outline of it
    const o = outline(got.about), clean = got.about.replace(/\u0001/g, "").trim();
    if (o.topics.length < 2) o.topics = [];
    got = { ...got, outline: o, about: o.topics.length || o.watch.length ? "" : clean.length > 400 ? `${clean.slice(0, 400).trim()}\u2026` : clean };
  }
  const all = Object.entries({ ...(state.about ?? {}), [id]: got }).slice(-60);
  state.about = Object.fromEntries(all); save(); draw();
}
function itemCard(i, course, side) {
  return el("li", { className: "item" }, tint(el("button", { className: "row new", onclick: () => phone.open(i.url) }, el("i"), el("span", {}, el("strong", { textContent: i.title }),
    el("span", { textContent: [side ? course : "", i.kind].filter(Boolean).join(", ") })), el("span", { className: "soft", textContent: side ?? "" })), course), ...whatsInIt(i));
}
// Hidden courses aren't checked at all. Showing one again starts fresh, so it doesn't call everything new.
function choice(c, what) {
  state.want = { ...(state.want ?? {}), [c.id]: what };
  if (what === "hide") {
    state.courses = state.courses.filter(x => x.id !== c.id); state.older = [...(state.older ?? []), { id: c.id, name: c.name, when: c.when }];
    state.news = (state.news ?? []).filter(n => n.course !== c.name); state.due = (state.due ?? []).filter(d => d.course !== c.name);
  } else { delete state.seen?.[`c${c.id}`]; state.older = state.older.filter(x => x.id !== c.id); }
  inside = ""; save(); scrollTo(0, 0); if (what === "show") check(false); else draw();
}
function coursePage(c) {
  return [el("header", { className: "field welcome" }, el("div", { className: "top" }, el("strong", { textContent: "Syllabell" }), button("Back", () => { inside = ""; draw(); scrollTo(0, 0); }, "")), el("h1", { textContent: c.name }),
    el("p", { textContent: "Asking what's in a file opens it on your school's site, so it counts as viewed." }), button("Open the course", () => phone.open(c.url))),
    el("section", {}, el("ul", {}, ...[...(c.list ?? [])].reverse().map(i => itemCard(i, c.name))), ...(c.id ? [button("Hide this course", () => choice(c, "hide"), "quiet")] : []))];
}

function gotCalendars(list) { // called by the app
  calendars = null; calendarNote = "";
  if (!list) calendarNote = "Syllabell isn't allowed to use your calendar. You can change that in your phone's settings, under Apps.";
  else if (!list.length) calendarNote = "No calendar found on this phone. Add one in your calendar app first.";
  else if (list.length === 1) phone.useCalendar(String(list[0].id), list[0].name);
  else calendars = list;
  draw();
}
function calendarPart() {
  const on = phone.calendar(), box = el("input", { type: "checkbox", id: "calendar", checked: !!on || !!calendars, onchange: () => {
    if (box.checked) return phone.askCalendars();
    calendars = null; phone.useCalendar("", ""); draw(); } });
  box.setAttribute("role", "switch");
  const pick = c => button(c.name === c.account ? c.name : `${c.name} (${c.account})`, () => { phone.useCalendar(String(c.id), c.name); calendars = null; draw(); }, "quiet pick");
  return el("section", {}, el("h2", { textContent: "Calendar" }), el("label", { className: "switch", htmlFor: "calendar" }, el("span", {}, el("strong", { textContent: "Add due dates to my calendar" }),
    el("span", { textContent: on ? `Going into ${on}. If a date moves, the event moves too.` : "You pick which calendar." })), box),
    ...(calendars ? [el("p", { className: "soft", style: "margin:12px 0", textContent: "Which calendar?" }), ...calendars.map(pick)] : []),
    ...(calendarNote ? [el("p", { className: "note", textContent: calendarNote })] : []));
}
function sweepOn(on) { phone.sweep(on); if (on) phone.allowNotifications(); }

function settingsPage() {
  const box = el("input", { type: "checkbox", id: "sweep", checked: phone.sweeping(), onchange: () => sweepOn(box.checked) });
  box.setAttribute("role", "switch");
  return [el("header", { className: "field welcome" }, el("div", { className: "top" }, el("strong", { textContent: "Syllabell" }), button("Done", () => { settings = sure = false; draw(); }, "")), el("h1", { textContent: "Settings" })),
    el("section", {}, el("h2", { textContent: "Background check" }), el("label", { className: "switch", htmlFor: "sweep" }, el("span", {}, el("strong", { textContent: "Check every 6 hours" }), el("span", { textContent: "Your phone picks the exact time. You'll hear about new files, assignments and messages." })), box),
      el("p", { className: "soft", style: "margin-top:12px", textContent: "If your school signs you out, you'll get one notification asking you to sign in again." }), pastChecks()),
    calendarPart(),
    el("section", {}, el("h2", { textContent: state.name }), el("p", { className: "soft", textContent: sure ? "This deletes your saved deadlines from this phone and signs you out here." : new URL(state.root).host }),
      button(sure ? "Yes, forget everything" : "Change school", () => { if (sure) return forget(); sure = true; draw(); }, sure ? "quiet sure" : "quiet"))];
}

const HOW = { ok: "Nothing new", news: "Found something new", part: "Couldn't read everything", out: "Your school had signed you out", net: "No connection to your school", slow: "Your school's site took too long", cut: "Your phone stopped it early" };
function pastChecks() {
  let past = []; try { past = JSON.parse(phone.history()); } catch { /* an older copy of the app */ }
  if (!past.length) return el("p", { className: "soft", textContent: phone.sweeping() ? "No background checks yet. The first one can take a few hours." : "" });
  return el("details", { className: "past" }, el("summary", { textContent: `Last checks (${past.length})` }), el("ul", {}, ...past.map(([at, how]) =>
    el("li", {}, el("span", { textContent: new Date(at * 1000).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) }), el("span", { className: "soft", textContent: HOW[how] ?? "" })))));
}
function strip(due) {
  const box = el("div", { className: "strip" }), first = midnight(Date.now());
  box.setAttribute("role", "img");
  const soon = due.filter(d => daysAway(d.when) < 14);
  box.setAttribute("aria-label", `Next two weeks: ${soon.length ? soon.map(d => `${d.title}, ${whenText(d.when)}`).join("; ") : "nothing due"}`);
  for (let n = 0; n < 14; n++) {
    const d = new Date(first); d.setDate(d.getDate() + n);
    const bar = el("i"); for (let k = due.filter(x => daysAway(x.when) === n).length; k-- > 0 && bar.children.length < 3;) bar.append(tint(el("s"), "")), bar.lastChild.style.setProperty("--c", "var(--key)");
    box.append(el("div", {}, bar, el("span", { textContent: n && d.getDate() !== 1 ? d.getDate() : n ? d.toLocaleString([], { month: "short" }) : "Now" })));
  }
  return box;
}

function main() {
  const now = Date.now() / 1000, due = (state.due ?? []).filter(d => d.when > now), news = (state.news ?? []).slice(0, 20), [next] = due;
  const out = [el("header", { className: "field" }, el("div", { className: "top" }, el("strong", { textContent: "Syllabell" }), button("Settings", () => { settings = true; draw(); scrollTo(0, 0); }, "")),
    ...(next ? [el("h1", { textContent: "Due in" }), el("p", { className: "huge", textContent: left(next.when) }), el("p", { className: "what", textContent: next.title }), el("p", { textContent: [whenText(next.when), next.course].filter(Boolean).join(", ") })]
      : [el("h1", { className: "huge", textContent: "All clear" }), el("p", { textContent: "Your school's site isn't showing anything due." })]),
    strip(due), ...(next ? [button("Open it", () => phone.open(next.url))] : []))];
  if (signIn) out.push(el("div", { className: "note" }, el("strong", { textContent: "Your school signed you out" }), el("p", { textContent: "These are the deadlines from your last check." }), button("Sign in again", () => check(true))));
  if (notice || state.problem) out.push(el("p", { className: "note", textContent: notice || state.problem }));
  if (!phone.sweeping() && !state.offered) out.push(el("div", { className: "note" }, el("strong", { textContent: "Want to know when something's uploaded?" }),
    el("p", { textContent: "Syllabell can check about every 6 hours and tell you what's new." }),
    button("Turn it on", () => { state.offered = true; save(); sweepOn(true); draw(); }), button("Not now", () => { state.offered = true; save(); draw(); }, "quiet")));
  if (due.length > 1) out.push(el("section", {}, el("h2", { textContent: "After that" }), el("ul", {}, ...due.slice(1).map(d => el("li", {}, tint(el("button", { className: "row", onclick: () => phone.open(d.url) },
    el("span", { className: "date" }, show(dueShown(d.when), { month: "short" }), el("b", { textContent: new Date(dueShown(d.when) * 1000).getDate() })), el("span", {}, el("strong", { textContent: d.title }), el("span", { textContent: [d.course, show(dueShown(d.when), { weekday: "short", hour: "numeric", minute: "2-digit" }).replace(/[ \u202f](?=[AP]M)/i, "\u00a0")].filter(Boolean).join(", ") })),
    el("b", { textContent: left(d.when), className: d.when - now < 172800 ? "late" : "" })), d.course))))));
  out.push(el("section", {}, el("h2", { textContent: "New in your courses" }), news.length ? el("ul", {}, ...news.map(n => itemCard(n, n.course, ago(n.found))))
    : el("p", { className: "soft", textContent: "Nothing yet. New files, assignments and messages will show up here." })));
  const mine = state.courses ?? [], shut = state.closed ?? [], old = state.older ?? [], isSoon = c => c.when === "soon";
  const cards = list => el("ul", {}, ...list.map(c => el("li", {}, tint(el("button", { className: "row new", onclick: () => { inside = c.name; draw(); scrollTo(0, 0); } }, el("i"), el("span", {}, el("strong", { textContent: c.name }), el("span", { textContent: count(c.items, "item") }))), c.name))));
  const on = mine.filter(c => !isSoon(c)), soon = mine.filter(isSoon), notYet = shut.filter(isSoon);
  if (on.length) out.push(el("section", {}, el("h2", { textContent: "Your courses" }), cards(on)));
  if (soon.length || notYet.length) out.push(el("section", {}, el("h2", { textContent: "Coming up" }), cards(soon),
    ...(notYet.length ? [el("p", { className: "soft", textContent: `Not open yet: ${notYet.map(c => c.name).join(", ")}.` })] : [])));
  const away = [...old, ...shut.filter(c => c.when && !isSoon(c)).map(c => ({ ...c, shut: true }))];
  if (away.length) out.push(el("section", {}, button(showOld ? "Hide the old ones" : `Older, hidden or closed (${away.length})`, () => { showOld = !showOld; draw(); }, "quiet"),
    ...(showOld ? [el("ul", { style: "margin-top:12px" }, ...away.map(c => el("li", { className: "away" }, el("span", { textContent: c.name }), c.shut ? el("span", { className: "soft", textContent: "Closed by your school" }) : button("Show", () => choice(c, "show"), "ask"))))] : [])));
  out.push(el("section", {}, el("p", { className: "soft", textContent: busy ? "Checking your courses now" : `Checked ${ago(state.checked)}` }), ...(busy || signIn ? [] : [button("Check now", () => check(false), "quiet")])));
  return out;
}

function draw() { app.replaceChildren(...(!state.root ? picker() : settings ? settingsPage() : state.courses?.some(c => c.name === inside) ? coursePage(state.courses.find(c => c.name === inside)) : state.checked ? main() : welcome())); }

// Called by the app.
function fromSchool(text) {
  busy = false;
  let found; try { found = JSON.parse(text); } catch { found = { error: "Couldn't read the answer." }; }
  if (found.error) { notice = found.error; return draw(); }
  const first = !state.checked;
  state = { ...update(state, found, Math.floor(Date.now() / 1000)).state, name: state.name, root: state.root };
  save(); draw();
  if (first) phone.allowNotifications();
}
function reload() { if (busy || !state.root) return; state = JSON.parse(phone.load() || "{}"); draw(); }
function fromPhone(kind, text) { busy = false; if (kind === "signin" && state.checked) signIn = true; else notice = text || "Sign in to finish."; draw(); }

if (state.root) phone.site(state.root);
draw();
if (state.checked && Date.now() / 1000 - state.checked > 900) check(false);
