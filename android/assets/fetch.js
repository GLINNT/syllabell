// Runs in the school's page when you tap "What's in it?". Gets that one file, as you, and leaves it
// for the app. This opens it on the school's site, so it counts as viewed there.
async function syllabellFetch(url) {
  const most = 10 * 1024 * 1024, ask = u => fetch(u, { credentials: "same-origin" });
  globalThis.syllabellFile = "";
  const say = o => { globalThis.syllabellFile = JSON.stringify(o); };
  try {
    const page = new URL(url); if (page.origin !== location.origin) return say({ error: "That isn't on your school's site." });
    if (page.pathname.includes("/mod/resource/")) page.searchParams.set("redirect", "1");
    let r = await ask(page.href);
    if (new URL(r.url).pathname.includes("/login/")) return say({ error: "signedOut" });
    if (/text\/html/.test(r.headers.get("content-type") ?? "")) {
      const doc = new DOMParser().parseFromString(await r.text(), "text/html"), main = doc.querySelector("[role=main]") ?? doc.body;
      const link = page.pathname.includes("/mod/resource/") && [...main.querySelectorAll("a[href],object[data],iframe[src],embed[src]")]
        .map(e => e.getAttribute("href") ?? e.getAttribute("data") ?? e.getAttribute("src")).map(u => { try { return new URL(u, r.url); } catch { return null; } })
        .find(u => u && u.origin === location.origin && u.pathname.includes("/pluginfile.php/"));
      if (!link) {
        main.querySelectorAll("script,style,nav,form,button,table.generaltable").forEach(e => e.remove());
        return say({ text: main.textContent.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim().slice(0, 60000) });
      }
      r = await ask(link.href);
    }
    if (!r.ok) return say({ error: "Your school's site didn't hand over the file." });
    if (Number(r.headers.get("content-length")) > most) return say({ error: "That file is too big to read here." });
    const blob = await r.blob(); if (blob.size > most) return say({ error: "That file is too big to read here." });
    const reader = new FileReader(); reader.onload = () => say({ data: String(reader.result).split(",")[1] ?? "" }); reader.onerror = () => say({ error: "Couldn't read the file." });
    reader.readAsDataURL(blob);
  } catch { say({ error: "signedOut" }); } // a jump to the sign-in site ends up here
}
