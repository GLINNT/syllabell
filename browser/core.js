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

function plain(text) {
  return String(text ?? "").replace(/<[^>]*>/g, "").replace(/&(amp|lt|gt|quot|#0?39|nbsp);/g,
    (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " })[e] ?? "'").trim();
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
    checked: now, problem: found.problem ?? "" }, fresh };
}

// Due in the next day and not mentioned yet. A moved date is mentioned again.
function reminders(state, now) {
  const told = new Set(state.told ?? []);
  return (state.due ?? []).filter(d => d.when > now && d.when - now <= DAY && !told.has(`${d.id}@${d.when}`));
}

if (typeof module !== "undefined") module.exports = { readConfig, plain, ownLink, courseItems, update, reminders };
