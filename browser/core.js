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

// Compare what Moodle has with what was there last time. The first look at a
// course is remembered quietly, so nobody gets 200 "new" things on day one.
function update(old, found, now) {
  const seen = { ...(old.seen ?? {}) }, fresh = [];
  for (const [group, items] of Object.entries(found.groups)) {
    const before = seen[group] && new Set(seen[group]);
    if (before) for (const i of items) if (!before.has(i.id)) fresh.push({ ...i, found: now });
    seen[group] = [...new Set([...(before ?? []), ...items.map(i => i.id)])];
  }
  return { state: { ...old, seen, due: found.due ?? old.due ?? [], news: [...fresh, ...(old.news ?? [])].slice(0, 100),
    checked: now, problem: found.problem ?? "", ...(found.courses ? { courses: found.courses, closed: found.closed ?? [], older: found.older ?? [] } : {}) }, fresh };
}

// Due in the next day and not mentioned yet. A moved date is mentioned again.
function reminders(state, now) {
  const told = new Set(state.told ?? []);
  return (state.due ?? []).filter(d => d.when > now && d.when - now <= DAY && !told.has(`${d.id}@${d.when}`));
}

if (typeof module !== "undefined") module.exports = { readConfig, visitor, plain, courseName, whenIs, ownLink, courseItems, update, reminders };
