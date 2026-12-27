// The background check's last step: old state and what the school's page said in; new state, news and
// the words for one notification out.
const PREP = /\b(exams?|midterms?|tests?|quiz(zes)?|past papers?)\b|\bfinal (review|practice)\b/i;
const shortCourse = c => String(c ?? "").replace(/ (lecture|lab|tutorial|seminar) \d+$/, "");
const some = (list, most) => list.length <= most ? list.join(", ") : `${list.slice(0, most).join(", ")} and ${list.length - most} more`;

function dueChanges(old, due, now) {
  if (!old.checked || !old.due) return []; // the first look is quiet
  const before = new Map(old.due.map(d => [d.id, d.when]));
  return due.filter(d => d.when > now && before.get(d.id) !== d.when).map(d => ({ ...d, moved: before.has(d.id) }));
}

function summary(fresh, dates, zone) {
  if (!fresh.length && !dates.length) return null;
  const day = s => new Date(s * 1000).toLocaleString("en-CA", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true, timeZone: zone });
  const dateLines = dates.slice(0, 5).map(d => `${d.title} ${d.moved ? "moved to" : "is due"} ${day(dueShown(d.when, zone))}`);
  const items = [...fresh].sort((a, b) => PREP.test(b.title) - PREP.test(a.title)), prep = items.filter(i => PREP.test(i.title));
  if (!items.length) return dates.length === 1
    ? { title: dates[0].moved ? "A due date moved" : "New due date", text: `${[shortCourse(dates[0].course), dateLines[0]].filter(Boolean).join(": ")}` }
    : { title: `${dates.length} due dates added or moved`, text: dateLines.join("\n") };
  const courses = [...new Set(items.map(i => shortCourse(i.course)))], [one] = courses;
  if (items.length === 1) return { title: [one, items[0].title].filter(Boolean).join(": "), text: [items[0].kind === "course" ? "Tap to look around" : `New ${items[0].kind}`, ...dateLines].join("\n") };
  const title = items.every(i => i.kind === "course") ? `${courses.length === 1 ? one : `${courses.length} courses`} just opened` : prep.length ? `Maybe test prep: ${prep[0].title}` : `${items.length} new things in ${courses.length === 1 && one ? one : "your courses"}`;
  const label = i => i.kind === "course" ? i.title.toLowerCase() : i.title;
  return { title, text: [...courses.map(c => `${c || "Other"}: ${some([...new Set(items.filter(i => shortCourse(i.course) === c).map(label))], 3)}`), ...dateLines].join("\n") };
}

function sweep(before, text, now) {
  const old = JSON.parse(before), found = JSON.parse(text);
  if (found.error) return JSON.stringify({ state: null, note: null });
  const { state, fresh } = update(old, found, now);
  return JSON.stringify({ state, fresh, note: summary(fresh, dueChanges(old, found.due ?? [], now)) });
}
if (typeof module !== "undefined") module.exports = { sweep, summary };
