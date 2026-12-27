// Turns the checker on for the sites you allow, and shows notifications.
// Reminders come from what was saved at the last check. Nothing here goes online.
"use strict";
if (typeof importScripts === "function") importScripts("core.js");
const api = globalThis.browser ?? globalThis.chrome;
const FILES = ["core.js", "check.js"];

async function sync() {
  const { origins = [] } = await api.permissions.getAll();
  const matches = origins.filter(o => o.startsWith("https://") && !o.startsWith("https://*/"));
  await api.scripting.unregisterContentScripts({ ids: ["check"] }).catch(() => {});
  if (matches.length) await api.scripting.registerContentScripts([{ id: "check", js: FILES, matches, runAt: "document_idle" }]);
  return matches;
}

function notify(id, title, message) {
  return api.notifications.create(id, { type: "basic", iconUrl: "icon.png", title, message });
}

async function remind() {
  const now = Math.floor(Date.now() / 1000);
  for (const [slot, state] of Object.entries(await api.storage.local.get(null))) {
    if (!slot.startsWith("site:")) continue;
    const soon = reminders(state, now);
    if (!soon.length) continue;
    for (const d of soon) await notify(`${d.url}#due${d.id}`, `Due ${new Date(dueShown(d.when) * 1000).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}`, `${d.title}\n${d.course}`);
    const latest = (await api.storage.local.get(slot))[slot]; // a check may have finished, or been forgotten, meanwhile
    if (!latest) continue;
    const live = (latest.due ?? []).map(d => `${d.id}@${d.when}`);
    const told = [...(latest.told ?? []), ...soon.map(d => `${d.id}@${d.when}`)].filter(t => live.includes(t));
    await api.storage.local.set({ [slot]: { ...latest, told } });
  }
}

api.permissions.onAdded.addListener(async () => {
  const matches = await sync();
  if (matches.length) for (const tab of await api.tabs.query({ url: matches }))
    await api.scripting.executeScript({ target: { tabId: tab.id }, files: FILES }).catch(() => {});
});
api.permissions.onRemoved.addListener(sync);
api.runtime.onInstalled.addListener(() => { sync(); api.alarms.create("remind", { periodInMinutes: 30 }); });
api.runtime.onStartup.addListener(() => { sync(); api.alarms.create("remind", { periodInMinutes: 30 }); });
api.alarms.onAlarm.addListener(remind);
api.runtime.onMessage.addListener(m => {
  if (m.type !== "news") return;
  const [one] = m.items;
  if (m.items.length === 1 && one.kind === "course") notify(one.url, one.course, one.title);
  else if (m.items.length === 1) notify(one.url, one.title, `New ${one.kind}${one.course ? ` in ${one.course}` : ""}`);
  else notify(`${m.root}/my/`, `${m.items.length} new things on Moodle`, m.items.slice(0, 4).map(i => i.kind === "course" ? `${i.course}: ${i.title}` : i.title).join("\n"));
});
api.notifications.onClicked.addListener(id => { if (id.startsWith("https://")) api.tabs.create({ url: id }); });
