import { execSync } from "node:child_process"; import fs from "node:fs"; import assert from "node:assert";
const SITE = "https://school.moodledemo.net", PKG = "io.github.glinnt.syllabell";
const sleep = ms => new Promise(r => setTimeout(r, ms)), adb = c => execSync("adb " + c, { maxBuffer: 5e7 });
const shot = n => fs.writeFileSync(`shots/${n}.png`, adb("exec-out screencap -p"));
const pages = async () => (await fetch("http://127.0.0.1:9222/json/list")).json();
async function run(match, expression, method = "Runtime.evaluate") {
  const page = (await pages()).find(p => match(p.url)); if (!page) return undefined;
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  const got = new Promise(r => { ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id === 1) r(m); }; });
  ws.send(JSON.stringify({ id: 1, method, params: method !== "Runtime.evaluate" ? {} : { expression, returnByValue: true, awaitPromise: true } }));
  const m = await got; ws.close();
  if (m.result?.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails).slice(0, 400));
  return m.result?.result?.value;
}
const home = (x, m) => run(u => u.startsWith("file:"), x, m), school = x => run(u => u.startsWith(SITE), x);
async function until(what, fn, seconds = 60) { for (let i = 0; i < seconds; i++) { const v = await fn().catch(() => 0); if (v) return v; await sleep(1000); } shot("failed"); throw new Error("Gave up waiting for " + what); }

// Only waits. Whether the app really gets through is decided by the steps after it.
async function online() {
  let said = ""; for (let i = 0; i < 30; i++) { said = adb('shell "ping -c1 -W1 school.moodledemo.net 2>&1; true"').toString().trim(); if (/^PING .*\(/.test(said)) return; await sleep(1000); }
  console.log("internet check never passed, going on anyway:", said.slice(0, 200));
}
console.log("web view:", (await (await fetch("http://127.0.0.1:9222/json/version")).json())["User-Agent"]);
await online();
shot("1-pick");
await home(`choose("Practice school", "${SITE}")`); await sleep(500); shot("2-welcome");
await home(`document.querySelector(".key").click()`);
await until("the sign-in page", () => school(`!!document.querySelector("#username")`)); await sleep(1500); shot("3-signin");
assert.equal(await home(`!!state.checked`), false, "a guest must not count as signed in");
assert.equal(await school(`typeof phone`), "undefined", "the school's page must not reach the app");
await school(`document.querySelector("#username").value="student";document.querySelector("#password").value="moodle26";document.querySelector("#loginbtn").click()`);
await until("the first check", () => home(`!!state.checked`), 90); await sleep(1500); shot("4-first-check");
const seen = await home(`JSON.stringify({ problem: state.problem, courses: Object.keys(state.seen).length, items: Object.values(state.seen).flat().length, due: state.due.length })`);
console.log("first check:", seen); assert.ok(JSON.parse(seen).items > 5);
adb(`shell pm grant ${PKG} android.permission.POST_NOTIFICATIONS`); await sleep(500);
adb("shell input keyevent BACK"); await sleep(1000); adb(`shell am start -W -n ${PKG}/.MainActivity`); await sleep(1500);

// Forget one item, close the app, and let the background check find it again.
const removed = await home(`(() => { const g = Object.keys(state.seen).find(k => k[0] === "c" && state.seen[k].length > 1); const id = state.seen[g].pop(); save(); phone.sweep(true); return id; })()`);
adb("shell input keyevent HOME"); await sleep(3000);
const jobs = adb(`shell dumpsys jobscheduler ${PKG}`).toString(); assert.match(jobs, /PERIODIC: interval=\+6h/); console.log("job: every 6 h");
console.log(adb(`shell cmd jobscheduler run -f ${PKG} 6`).toString().trim());
const note = () => adb("shell dumpsys notification --noredact").toString().split("NotificationRecord(").filter(x => /^0x\w+: pkg=(\S+)/.exec(x)?.[1] === PKG).join("\n");
const said = await until("the news notification", async () => note().match(/android\.title=String \((.+)\)/)?.[1], 90);
console.log("background check, with", removed, "forgotten, said:", said);
adb("shell cmd statusbar expand-notifications"); await sleep(4000); shot("5-notification"); adb("shell cmd statusbar collapse");
adb(`shell am start -W -n ${PKG}/.MainActivity`); await sleep(3000); shot("6-news");
assert.equal(await home(`state.news.length`), 1);

// Calendar: adds a due date once, moves it when it moves, and leaves other events alone.
for (const p of ["READ_CALENDAR", "WRITE_CALENDAR"]) adb(`shell pm grant ${PKG} android.permission.${p}`);
const CAL = "content://com.android.calendar", AS = "?caller_is_syncadapter=true\\&account_name=t\\&account_type=LOCAL";
adb(`shell "content insert --uri ${CAL}/calendars${AS} --bind account_name:s:t --bind account_type:s:LOCAL --bind name:s:Mine --bind calendar_displayName:s:Mine --bind calendar_access_level:i:700 --bind ownerAccount:s:t --bind visible:i:1 --bind sync_events:i:1"`);
const events = () => adb(`shell "content query --uri ${CAL}/events --projection title:dtend"`).toString().trim().split("\n").filter(l => l.startsWith("Row"));
await home(`settings = true; phone.askCalendars()`); const using = await until("the calendar to be picked", () => home(`phone.calendar()`), 20); assert.equal(using, "Mine");
await sleep(500); shot("6c-calendar"); await home(`settings = false; draw()`);
const first = Math.floor(Date.now() / 1000) + 5 * 86400;
const own = events().length; adb(`shell "content insert --uri ${CAL}/events --bind calendar_id:i:1 --bind title:s:Dentist --bind dtstart:l:${first}000 --bind dtend:l:${first}000 --bind eventTimezone:s:UTC"`);
await home(`globalThis.keep = JSON.stringify(state.due); state.due = [{ id: 77, title: "Lab 9", course: "TEST", when: ${first}, url: state.root }]; save(); save()`); await sleep(1000);
let rows = events(); assert.equal(rows.filter(r => r.includes("Due: Lab 9 (TEST)")).length, 1); assert.ok(rows.some(r => r.includes(`${first}000`) && r.includes("Lab 9")));
await home(`state.due[0].when = ${first + 86400}; save()`); await sleep(1000); rows = events();
assert.equal(rows.filter(r => r.includes("Lab 9")).length, 1); assert.ok(rows.some(r => r.includes("Lab 9") && r.includes(`${first + 86400}000`)), "the event didn't move");
assert.ok(rows.some(r => r.includes("Dentist") && r.includes(`${first}000`)), "someone else's event changed"); assert.equal(rows.length, own + 2);
await home(`phone.useCalendar("", ""); state.due = JSON.parse(keep); save(); draw()`); console.log("calendar check: added once, moved once, left the other event alone");

// "What's in it?": gets a file through the school's page and reads it on the phone.
await home(`state.offered = true; check(false)`); await until("a fresh check", () => home(`!busy && state.courses?.some(c => c.list?.length)`), 90);
const files = JSON.parse(await home(`JSON.stringify(state.courses.flatMap(c => c.list.map(i => ({ ...i, course: c.name }))).filter(i => i.kind === "file" || i.kind === "page").sort((a, b) => a.kind < b.kind ? -1 : 1).slice(0, 6))`));
console.log("check files:", files.map(f => `${f.kind} ${f.title}`).join(" | ")); let readOne = 0;
for (const f of files) {
  await home(`phone.about(${JSON.stringify(f.id)}, ${JSON.stringify(f.url)})`);
  const got = JSON.parse(await until(`"${f.title}" to be read`, () => home(`state.about?.[${JSON.stringify(f.id)}] && JSON.stringify(state.about[${JSON.stringify(f.id)}])`), 110));
  console.log("check read:", f.kind, f.title, "|", got.error ?? `${got.how}, ${got.pages} pages, ${(got.about || JSON.stringify(got.outline)).slice(0, 160).replace(/\n/g, " / ")}`); assert.notEqual(got.error, "signedOut"); if (got.about || got.outline) { readOne++; await home(`inside = ${JSON.stringify(f.course)}; draw()`); }
}
await sleep(800); shot("6d-course"); assert.ok(readOne, "no file could be read"); await home(`inside = ""; draw()`);

// A site that never answers must not look like a sign-out either. Holds every request until the connection is closed.
async function hang() {
  const page = (await pages()).find(p => p.url.startsWith(SITE)), ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  let held = 0; const on = new Promise(r => { ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id === 1) r(); if (m.method === "Fetch.requestPaused") held++; }; });
  ws.send(JSON.stringify({ id: 1, method: "Fetch.enable", params: {} })); await on; return { held: () => held, stop: () => ws.close() };
}
const stuck = await hang(); await home(`check(false)`); await until("the site took too long message", () => home(`!busy && (signIn || /in time/.test(notice))`), 70);
assert.ok(stuck.held() > 0, "nothing was held back"); assert.equal(await home(`signIn`), false, "a site that hangs was taken for a sign-out"); stuck.stop(); await sleep(1500);
await home(`check(false)`); await until("a check after the hang", () => home(`!busy && !notice && !signIn`), 90); console.log("site hangs: check said so, no false sign-out, and recovered");

// No internet must not look like a sign-out, in the app or in the background.
const kept = await home(`JSON.stringify([state.checked, state.due.length])`);
adb("shell cmd connectivity airplane-mode enable"); await sleep(4000);
await home(`check(false)`); await until("the no internet message", () => home(`/reach your school/.test(notice)`), 90);
assert.equal(await home(`signIn`), false); assert.equal(await home(`JSON.stringify([state.checked, state.due.length])`), kept); await sleep(800); shot("6a-offline");
adb("shell input keyevent HOME"); await sleep(3000); adb(`shell cmd jobscheduler run -f ${PKG} 6`); await sleep(12000);
assert.ok(!note().includes("Sign in to keep checking"), "no internet was taken for a sign-out");
adb("shell cmd connectivity airplane-mode disable");
await online();
adb(`shell am start -W -n ${PKG}/.MainActivity`); await sleep(1500); await home(`check(false)`);
await until("a normal check after that", () => home(`!busy && !notice && state.checked > ${JSON.parse(kept)[0]}`), 90); console.log("no internet: said so, kept the deadlines, no false sign-out, and recovered");

// Signed out: ask once, not twice.
await home(`phone.sweep(true)`); 
await home(`true`, "Network.clearBrowserCookies"); await sleep(1000);
adb("shell input keyevent HOME"); await sleep(3000); adb(`shell cmd jobscheduler run -f ${PKG} 6`);
await until("the sign-in notification", async () => note().includes("Sign in to keep checking"), 90); console.log("signed out: asked to sign in");
adb("shell cmd statusbar expand-notifications"); await sleep(4000); shot("6b-signed-out"); adb("shell cmd statusbar collapse");
adb(`shell am start -W -n ${PKG}/.MainActivity`); await sleep(1500);
// Reminders: two made-up deadlines that cross the one-day and three-hour marks in 45 seconds.
adb("shell cmd notification cancel_all || true");
const at = Math.floor(Date.now() / 1000) + 45;
await home(`state.due = [{ id: 1, title: "Reminder test A", course: "TEST1", when: ${at + 86400}, url: state.root }, { id: 2, title: "Reminder test B", course: "TEST2", when: ${at + 10800}, url: state.root }]; save(); draw()`);
await sleep(1500); shot("8-deadlines"); assert.ok(!note().includes("Reminder test"), "a reminder came too early");
adb("shell input keyevent HOME");
for (const [title, text] of [["Reminder test A", "Due in 24 hours, TEST1"], ["Reminder test B", "Due in 3 hours, TEST2"]]) {
  await until(`"${text}"`, async () => note().includes(title) && note().includes(text), 150); console.log("reminder:", title, "|", text, "|", Math.round(Date.now() / 1000 - at), "s after its time");
}
adb("shell cmd statusbar expand-notifications"); await sleep(4000); shot("9-reminders"); adb("shell cmd statusbar collapse");
const alarmLines = () => adb("shell dumpsys alarm").toString().split("\n").filter(l => l.includes(PKG)), alarms = () => alarmLines().filter(l => /tag=.*Reminders/.test(l)).length;
adb(`shell am start -W -n ${PKG}/.MainActivity`); await sleep(1500);
const past = JSON.parse(await home(`phone.history()`)); console.log("check history:", past.map(p => p[1]).join(", ")); assert.ok(past.length >= 3 && past.some(p => p[1] === "news") && past.some(p => p[1] === "net" || p[1] === "cut") && past.some(p => p[1] === "out"), "the check history is missing something");
await home(`settings = true; draw(); document.querySelector(".past").open = true`); await sleep(800); shot("7-settings");
await home(`forget()`); await sleep(2000); assert.equal(await home(`phone.load()`), "{}"); assert.equal(await home(`phone.sweeping()`), false);
console.log("forget: everything gone");

// A restart wipes a phone's alarms. They have to come back without opening the app.
await home(`state = { root: "${SITE}", name: "T", checked: 1, seen: {}, due: [{ id: 3, title: "Later", course: "T", when: ${Math.floor(Date.now() / 1000) + 9 * 86400}, url: "${SITE}" }] }; save()`); await sleep(1500);
const before = alarms(); console.log("before the restart:", before, "alarm lines"); if (!before) console.log(alarmLines().slice(0, 12).join("\n")); assert.ok(before > 0); adb("shell input keyevent HOME"); await sleep(1500);
adb("reboot"); await sleep(8000); adb("wait-for-device");
await until("the phone to restart", async () => adb("shell getprop sys.boot_completed").toString().trim() === "1", 150);
await until("the reminders to come back", async () => alarms() > 0, 150).catch(e => {
  console.log("check alarms:", alarmLines().slice(0, 8).join(" / ")); console.log("check saved:", adb(`shell run-as ${PKG} cat shared_prefs/syllabell.xml`).toString().slice(0, 300));
  console.log("check boot:", adb(`shell "dumpsys activity broadcasts | grep -A3 BOOT_COMPLETED | grep ${PKG} | head -5"`).toString()); throw e; }); console.log("after a restart:", alarms(), "alarms, one per reminder");
console.log("all good"); process.exit(0);
