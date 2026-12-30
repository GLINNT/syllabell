// The logic with no browser parts in it, so it can be tested on its own.
"use strict";

const DAY = 86400;
const KINDS = { assign: "assignment", quiz: "quiz", resource: "file", folder: "folder", url: "link", page: "page", forum: "forum" };

// Moodle writes its address and this session's key into every page.
function readConfig(text) {
  const root = /"wwwroot":"((?:[^"\\]|\\.)+)"/.exec(text);
  const key = /"sesskey":"(\w+)"/.exec(text);
  return root && key ? { root: JSON.parse(`"${root[1]}"`), key: key[1] } : null;
}

// Some schools let visitors look around as a guest, who has no courses and nothing due.
// That must never be mistaken for "all clear". user is Moodle's number for you: 0 is nobody, 1 is the guest.
function visitor(text, links) {
  const user = /"userId":"?(\d+)/.exec(text);
  if (user) return Number(user[1]) <= 1; // some schools have their own sign-out link, so the number decides
  const has = part => links.some(l => l.includes(part));
  return has("/login/index.php") && !has("/login/logout.php");
}

function plain(text) {
  return String(text ?? "").replace(/<[^>]*>/g, "").replace(/&(amp|lt|gt|quot|#0?39|nbsp);/g,
    (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " })[e] ?? "'").trim();
}

// York's course codes are long: 2026_LE_EECS_F_2001__3_C_EN_A_LECT_01 is the EECS 2001 lecture page.
const PARTS = { LECT: "lecture", LAB: "lab", TUTR: "tutorial", SEMR: "seminar" };
function courseName(text) {
  const name = plain(text), m = /^\d{4}_[A-Z]{2}_([A-Z]+)_[A-Z]\w?_(\d{4})_+[\d.]+_[A-Z]+(?:_MERGED)?_[A-Z]{2}_[A-Z]_([A-Z]+)_(\d+)/.exec(name);
  return m ? `${m[1]} ${m[2]} ${PARTS[m[3]] ?? m[3].toLowerCase()} ${Number(m[4])}` : name;
}

// Is this course on now, coming up, or over? York writes the school year and term in the code:
// F is fall, W winter, Y both, S summer. Winter belongs to the school year that began in the fall,
// but if Moodle's own start date is closer to the other January, that one wins.
function whenIs(text, start, now, fallback) {
  const m = /^(\d{4})_[A-Z]{2}_[A-Z]+_([FWYS])\w?_\d{4}_/.exec(plain(text));
  if (!m) return fallback;
  const y = Number(m[1]), at = (year, month, day) => Date.UTC(year, month - 1, day) / 1000;
  const january = start && Math.abs(start - at(y, 1, 4)) < Math.abs(start - at(y + 1, 1, 4)) ? y : y + 1;
  const [from, to] = { F: [at(y, 8, 25), at(y + 1, 1, 1)], W: [at(january - 1, 12, 15), at(january, 5, 5)], Y: [at(y, 8, 25), at(y + 1, 5, 5)], S: [at(y, 4, 25), at(y, 9, 1)] }[m[2]];
  return now < from ? "soon" : now < to ? "now" : "past";
}

// Only keep links that go to the school's own Moodle.
function ownLink(url, root) {
  try {
    const u = new URL(plain(url), root);
    return u.origin === new URL(root).origin ? u.href : root;
  } catch { return root; }
}

function courseItems(course, state, root) {
  return (state.cm ?? []).filter(m => m.name && !["label", "subsection"].includes(m.module ?? m.plugin?.replace("mod_", ""))).map(m => {
    const kind = m.module ?? m.plugin?.replace("mod_", "") ?? "";
    return { id: `m${m.id}`, title: plain(m.name), kind: KINDS[kind] ?? "item", course: course.name,
      url: ownLink(m.url || `${root}/course/view.php?id=${course.id}`, root) };
  });
}

// Moodle hands out at most 50 due dates at a time, and a full term can have more. Without the rest,
// number 51 would look like a new due date every time an earlier one passed.
async function dueEvents(ask, now) {
  const all = new Map();
  for (let page = 0, after = 0; page < 6; page++) {
    const { events } = await ask("core_calendar_get_action_events_by_timesort", { limitnum: 50, timesortfrom: now, ...(after ? { aftereventid: after } : {}) });
    const before = all.size;
    for (const e of events) all.set(e.id, e);
    if (events.length < 50 || all.size === before) break;
    after = events[events.length - 1].id;
  }
  return [...all.values()];
}

// A course that opened since the last check gets one line, not one for everything in it. Quiet if you
// asked for the course yourself, or if the last check had trouble and may just have missed it.
function opened(old, group, items, root, now) {
  const id = group.slice(1), wasShut = (old.closed ?? []).some(c => String(c.id) === id);
  if (!old.checked || group === "messages" || !items.length || old.want?.[id] === "show" || (old.problem && !wasShut)) return [];
  const outline = items.some(i => /\b(outline|syllabus)\b/i.test(i.title));
  return [{ id: `o${id}`, title: `Now open, ${items.length} thing${items.length === 1 ? "" : "s"} inside${outline ? ", with the outline" : ""}`,
    kind: "course", course: items[0].course, url: root ? ownLink(`${root}/course/view.php?id=${id}`, root) : items[0].url, found: now }];
}

// Compare what Moodle has with what was there last time. On the very first check
// everything is remembered quietly, so nobody gets 200 "new" things on day one.
function update(old, found, now) {
  const seen = { ...(old.seen ?? {}) }, fresh = [];
  for (const [group, items] of Object.entries(found.groups)) {
    const before = seen[group] && new Set(seen[group]);
    if (before) for (const i of items) if (!before.has(i.id)) fresh.push({ ...i, found: now });
    if (!before) fresh.push(...opened(old, group, items, found.root, now));
    seen[group] = [...new Set([...(before ?? []), ...items.map(i => i.id)])];
  }
  return { state: { ...old, seen, due: found.due ?? old.due ?? [], news: [...fresh, ...(old.news ?? [])].slice(0, 100),
    checked: now, problem: found.problem ?? "", ...(found.closed ? { closed: found.closed } : {}), ...(found.courses ? { courses: found.courses, closed: found.closed ?? [], older: found.older ?? [] } : {}) }, fresh };
}

// Due in the next day and not mentioned yet. A moved date is mentioned again.
function reminders(state, now) {
  const told = new Set(state.told ?? []);
  return (state.due ?? []).filter(d => d.when > now && d.when - now <= DAY && !told.has(`${d.id}@${d.when}`));
}

// Due at exactly 12:00 AM is shown as 11:59 PM, so nobody reads it as the end of the wrong day.
function dueShown(s, zone) { return /^(00|24):00$/.test(new Date(s * 1000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: zone })) ? s - 60 : s; }

// What a file covers, from its own slide titles and headings, plus lines about marks, tests and dates.
function outline(text) {
  const pages = text.split("\u0001").map(p => p.split("\n").map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean)).filter(p => p.length), all = pages.flat();
  const seenOn = new Map(); for (const p of pages) for (const l of new Set(p)) seenOn.set(l, (seenOn.get(l) ?? 0) + 1);
  const dull = /^((table of )?contents|objectives|outline|agenda|overview|today|questions\??|thank you.*|references|instructor|address|contact.*|deadline|copyright.*|[A-Z]{2,5}[ -]?\d{3,4}\w?( .{0,12})?|lecture \d+|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w* \d+.*)$/i;
  const title = l => l.length > 2 && l.length < 75 && /\p{L}{3}/u.test(l) && !/[.,;:…]$|\.{4}|https?:|[@©{};=<>]|\/\/|^(page|slide) \d/i.test(l) && !dull.test(l) && !/^(\w{1,2})\1{2,}/.test(l) && !(pages.length > 3 && seenOn.get(l) > pages.length / 3);
  const words = pages.map(p => p.join(" ").split(" ").length).sort((a, b) => a - b), slides = pages.length > 3 && words[words.length >> 1] < 150;
  const heads = slides ? pages.map(p => p.filter(l => !(seenOn.get(l) > pages.length / 3) && /\p{L}{2}/u.test(l)).slice(0, 3).find(title)) : all.filter(l => title(l) && l.split(" ").length < 10 && (/^\d+(\.\d+)*[.)]? \p{Lu}\p{L}/u.test(l) || /^(chapter|part|section|question|exercise|week|unit) ?\d/i.test(l) || /^[\p{Lu}\d &,'-]{6,}$/u.test(l)));
  const topics = []; for (const h of heads) { const t = h?.replace(/^(\d+(\.\d+)*[.)]?|[^\p{L}\p{N}("]+)\s*/u, "").replace(/\s*\((cont\S*( ?d)?|\d+( ?(of|\/) ?\d+)?)\)$/i, ""); if (t && !topics.some(x => x.toLowerCase() === t.toLowerCase())) topics.push(t); }
  if (topics.length < (slides ? 2 : 4) && pages.length > 1) topics.length = 0; // too few to be the real headings
  const watch = [...new Set(all.filter(l => l.length > 12 && l.length < 200 && !/\.{4}/.test(l) && /\b(due|deadline|midterm|mid-term|final exam|quiz|test \d|exam|worth|marks?|weight\w*)\b/i.test(l) && /\d/.test(l)))].slice(0, 3);
  return { topics, watch };
}

if (typeof module !== "undefined") module.exports = { readConfig, visitor, plain, courseName, whenIs, outline, ownLink, courseItems, dueEvents, update, reminders, dueShown };
