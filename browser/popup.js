"use strict";
const api = globalThis.browser ?? globalThis.chrome;
const app = document.getElementById("app");

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
const ago = s => { const m = Math.round((Date.now() / 1000 - s) / 60); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : m < 2160 ? "yesterday" : `${Math.round(m / 1440)} days ago`; };
const day = s => new Date(s * 1000).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const left = s => { const h = (s - Date.now() / 1000) / 3600; return h < 48 ? `${Math.max(1, Math.round(h))} h` : `${Math.round(h / 24)} days`; };
const link = (i, note, side = "", late = false) => el("li", {}, el("a", { href: i.url, target: "_blank", rel: "noopener" }, el("strong", { textContent: i.title }), el("b", { textContent: side, className: late ? "late" : "" }), el("span", { className: "soft", textContent: note })));

async function sites() {
  return Object.entries(await api.storage.local.get(null)).filter(([k]) => k.startsWith("site:"));
}

async function draw() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  let origin = "";
  try { const u = new URL(tab.url); if (u.protocol === "https:") origin = u.origin; } catch { /* no page */ }
  const known = await sites(), allowed = origin && await api.permissions.contains({ origins: [`${origin}/*`] });
  const out = [];
  if (!known.length && !allowed) {
    out.push(el("h1", { textContent: "Watch your school's Moodle" }));
    if (origin) {
      out.push(el("p", { textContent: `Is ${new URL(origin).host} your school's Moodle, and are you signed in?` }));
      out.push(el("button", { textContent: "Yes, watch this site", onclick: () => api.permissions.request({ origins: [`${origin}/*`] }).then(ok => { if (ok) setTimeout(draw, 1500); }) }));
    } else out.push(el("p", { textContent: "Open your school's Moodle in this tab and sign in. Then click this button again." }));
    out.push(el("p", { className: "soft", style: "margin-top:16px", textContent: "It only reads. It never sees your password, and nothing leaves your browser." }));
  } else if (!known.length) {
    out.push(el("h1", { textContent: "Taking a first look" }), el("p", { textContent: "Reload the Moodle page if this doesn't change in a few seconds. Make sure you're signed in." }), forget([]));
  }
  for (const [slot, s] of known) {
    const root = slot.slice(5), now = Date.now() / 1000;
    out.push(el("h1", { textContent: new URL(root).host }), el("p", { className: "soft", textContent: s.checked ? `Checked ${ago(s.checked)}` : "Not checked yet" }));
    if (s.problem) out.push(el("p", { className: "warn", textContent: s.problem }));
    const due = (s.due ?? []).filter(d => d.when > now).slice(0, 8), news = (s.news ?? []).slice(0, 15);
    if (s.checked) { // never say "Nothing due" before a check has worked
      out.push(el("h2", { textContent: "Due next" }), due.length ? el("ul", {}, ...due.map(d => link(d, [d.course, day(dueShown(d.when))].filter(Boolean).join(", "), left(d.when), d.when - now < 172800))) : el("p", { textContent: "Nothing due." }));
      out.push(el("h2", { textContent: "New" }), news.length ? el("ul", {}, ...news.map(n => link(n, [n.course, n.kind, ago(n.found)].filter(Boolean).join(", ")))) : el("p", { textContent: "Nothing new since you turned it on." }));
    }
    const go = el("button", { textContent: "Check now" });
    go.onclick = async () => {
      go.disabled = true; go.textContent = "Checking";
      const tabs = await api.tabs.query({ url: `${new URL(root).origin}/*` });
      for (const t of tabs) if (await api.tabs.sendMessage(t.id, { type: "check" }).catch(() => false)) return draw();
      api.tabs.create({ url: `${root}/my/` }); // opening Moodle runs a check
    };
    out.push(el("div", { className: "row" }, go, forget([slot])));
  }
  app.replaceChildren(...out);
}

function forget(slots) {
  return el("button", { className: "plain", textContent: "Stop and forget", onclick: async () => {
    const { origins = [] } = await api.permissions.getAll();
    if (origins.length) await api.permissions.remove({ origins }).catch(() => {}); // still delete what's saved
    await api.storage.local.set({ forgot: Date.now() }); // a check that is still running must not save it again
    await api.storage.local.remove(slots);
    draw();
  } });
}
draw();
