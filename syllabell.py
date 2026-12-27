#!/usr/bin/env python3
"""Syllabell: tells you what is new on your school's Moodle.

New files, assignments, quizzes, announcements and due dates end up on one page,
in a calendar file and in a desktop notification. Read-only, never asks for your
password, and has no dependencies beyond Python 3.9.
"""
from __future__ import annotations

import argparse, base64, binascii, hashlib, html, http.client, json, os, platform, re, secrets, shutil
import subprocess, sys, tempfile, time, urllib.error, urllib.parse, urllib.request, webbrowser
from pathlib import Path

VERSION = "0.3.2"
USER_AGENT = f"syllabell/{VERSION}"
ADDON = "If your school blocks this app, use the browser add-on: https://github.com/GLINNT/syllabell#browser-add-on"
MAX_FILE = 100 * 1024 * 1024
KEEP_NEWS = 200
KINDS = {"assign": "assignment", "quiz": "quiz", "file": "file", "announcement": "announcement", "date": "date"}


class Problem(Exception):
    """Something the person can understand and act on. Shown without a traceback."""


class Offline(Problem):
    """No connection right now. The next run catches up."""


# ---------- where things live ----------

def config_dir() -> Path:
    if os.environ.get("SYLLABELL_CONFIG"):
        return Path(os.environ["SYLLABELL_CONFIG"])
    if os.name == "nt":
        return Path(os.environ.get("APPDATA", Path.home())) / "syllabell"
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support/syllabell"
    return Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "syllabell"


def write(path: Path, text: str, private: bool = False) -> None:
    """Write through a temp file, so a crash never leaves half a file behind."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.unlink(missing_ok=True)
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600 if private else 0o644)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, path)


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return default
    except ValueError:
        raise Problem(f"{path} is damaged. Delete it and run this again.")


# ---------- talking to Moodle ----------

def flatten(value, prefix: str = "") -> dict:
    """{'a': [1, {'b': 2}]} -> {'a[0]': 1, 'a[1][b]': 2}, the way Moodle wants it."""
    if isinstance(value, dict):
        pairs = value.items()
    elif isinstance(value, (list, tuple)):
        pairs = enumerate(value)
    else:
        return {prefix: value}
    out = {}
    for k, v in pairs:
        out.update(flatten(v, f"{prefix}[{k}]" if prefix else str(k)))
    return out


def fetch(url: str, data: bytes | None = None, headers: dict | None = None, timeout: int = 60):
    req = urllib.request.Request(url, data=data, headers={"User-Agent": USER_AGENT, **(headers or {})})
    try:
        return urllib.request.urlopen(req, timeout=timeout)
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise Problem(f"The site refused this program (error {e.code}). {ADDON}")
        if e.code >= 500:
            raise Offline(f"The site is having trouble (error {e.code}).")
        raise Problem(f"The site answered with error {e.code}.")
    except (OSError, http.client.HTTPException) as e:
        raise Offline(f"Can't reach the site: {getattr(e, 'reason', e)}")


def read(reply, size: int | None = None) -> bytes:
    try:
        return reply.read(size)
    except (OSError, http.client.HTTPException) as e:
        raise Offline(f"The connection dropped: {e}")


def parse(body: bytes, status: int):
    if not body.strip():
        raise Problem(f"The site sent back an empty page (code {status}). That usually means your school's "
                      f"firewall only lets browsers in. {ADDON}")
    try:
        return json.loads(body)
    except ValueError:
        raise Problem(f"The site sent back a web page instead of data. Check the address. {ADDON}")


class Moodle:
    def __init__(self, site: str, token: str):
        self.site, self.token = site.rstrip("/"), token

    def call(self, function: str, **params):
        data = {"wstoken": self.token, "wsfunction": function, "moodlewsrestformat": "json", **flatten(params)}
        with fetch(f"{self.site}/webservice/rest/server.php", urllib.parse.urlencode(data).encode()) as r:
            out = parse(read(r), r.status)
        if isinstance(out, dict) and "exception" in out:
            if out.get("errorcode") in ("invalidtoken", "accessexception_token", "invalidtimedtoken"):
                raise Problem("Your key stopped working. Run setup again to get a new one.")
            raise LookupError(f"{function}: {out.get('message', 'unknown error')}")
        return out

    def download(self, url: str, dest: Path) -> None:
        # The key is only ever sent to the school's own address.
        if not url.startswith(self.site + "/"):
            raise Problem("the file is on another website")
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_name(dest.name + ".part")
        try:
            with fetch(url, urllib.parse.urlencode({"token": self.token}).encode()) as r, tmp.open("wb") as f:
                if "json" in r.headers.get("Content-Type", ""):
                    raise Problem("the site refused to send it")
                size = 0
                while chunk := read(r, 65536):
                    size += len(chunk)
                    if size > MAX_FILE:
                        raise Problem("the file is over 100 MB")
                    f.write(chunk)
                if size < int(r.headers.get("Content-Length") or 0):
                    raise Offline("The connection dropped halfway through a file.")
            os.replace(tmp, dest)
        finally:
            tmp.unlink(missing_ok=True)


def public_config(site: str) -> dict:
    """What the site says about itself before anyone signs in."""
    body = json.dumps([{"index": 0, "methodname": "tool_mobile_get_public_config", "args": {}}]).encode()
    with fetch(f"{site}/lib/ajax/service-nologin.php", body, {"Content-Type": "application/json"}, 20) as r:
        out = parse(read(r), r.status)
    if not isinstance(out, list) or not out or out[0].get("error"):
        raise Problem("That address doesn't look like a Moodle site.")
    return out[0]["data"]


# ---------- reading courses ----------

def text_of(markup: str) -> str:
    t = re.sub(r"<(script|style)\b.*?</\1>", "", markup or "", flags=re.I | re.S)
    t = html.unescape(re.sub(r"<[^>]+>", "", re.sub(r"<br\s*/?>|</p>|</li>|</div>", "\n", t, flags=re.I)))
    return "\n".join(line.strip() for line in t.splitlines() if line.strip())


def safe_name(name: str) -> str:
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", name)[:150].strip(" .")
    if re.fullmatch(r"(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?", name, re.I):
        name = "_" + name
    return name or "file"


def courses(m: Moodle) -> list[dict]:
    me = m.call("core_webservice_get_site_info")["userid"]
    now = time.time()
    return [{"id": c["id"], "name": html.unescape(c["shortname"])}
            for c in m.call("core_enrol_get_users_courses", userid=me)
            if not c.get("enddate") or c["enddate"] > now]


def read_items(m: Moodle, course: dict):
    """Everything visible in one course: files, assignments, quizzes, announcements."""
    for section in m.call("core_course_get_contents", courseid=course["id"]):
        for mod in section.get("modules", []):
            link = mod.get("url") or f"{m.site}/course/view.php?id={course['id']}"
            base = {"course": course["name"], "link": link}
            if mod["modname"] in ("assign", "quiz"):
                yield {**base, "key": f"mod:{mod['id']}", "kind": mod["modname"], "title": html.unescape(mod["name"])}
            for f in mod.get("contents") or []:
                if f.get("type") == "file" and mod["modname"] in ("resource", "folder"):
                    yield {**base, "key": f"file:{mod['id']}:{f['filename']}:{f.get('timemodified', 0)}",
                           "kind": "file", "title": f["filename"], "url": f["fileurl"]}
    try:
        forums = m.call("mod_forum_get_forums_by_courses", courseids=[course["id"]])
        for forum in (f for f in forums if f.get("type") == "news"):
            for d in m.call("mod_forum_get_forum_discussions", forumid=forum["id"]).get("discussions", []):
                yield {"course": course["name"], "key": f"post:{d['discussion']}", "kind": "announcement",
                       "title": html.unescape(d["name"]), "text": text_of(d.get("message", ""))[:1500],
                       "link": f"{m.site}/mod/forum/discuss.php?d={d['discussion']}"}
    except LookupError:
        pass  # this school has announcements switched off for apps


def read_dates(m: Moodle, cs: list[dict], old: dict) -> dict:
    """Every upcoming date. If one source fails, its old dates are kept so nothing looks new later."""
    names, now, out = {c["id"]: c["name"] for c in cs}, time.time(), {}

    def assignments():
        for c in m.call("mod_assign_get_assignments", courseids=list(names))["courses"]:
            for a in c["assignments"]:
                yield f"assign:{a['id']}", c["id"], a["name"], a.get("duedate"), f"/mod/assign/view.php?id={a['cmid']}"

    def quizzes():
        for q in m.call("mod_quiz_get_quizzes_by_courses", courseids=list(names))["quizzes"]:
            yield f"quiz:{q['id']}", q["course"], q["name"], q.get("timeclose"), f"/mod/quiz/view.php?id={q['coursemodule']}"

    def events():
        got = m.call("core_calendar_get_calendar_events", events={"courseids": list(names)},
                     options={"userevents": 0, "siteevents": 0, "timestart": int(now)})
        for e in got["events"]:
            if e.get("eventtype") == "course":
                yield f"event:{e['id']}", e["courseid"], e["name"], e["timestart"], f"/calendar/view.php?view=day&time={e['timestart']}"

    for prefix, source in (("assign:", assignments), ("quiz:", quizzes), ("event:", events)):
        try:
            for key, cid, title, ts, path in source():
                if ts and ts > now and cid in names:
                    out[key] = {"course": names[cid], "title": html.unescape(title), "time": ts, "link": m.site + path}
        except LookupError:
            out.update({k: v for k, v in old.items() if k.startswith(prefix) and v["time"] > now})
    return out


# ---------- one check ----------

def nice_time(ts: float) -> str:
    t = time.localtime(ts)
    if t.tm_hour == t.tm_min == 0:  # due at 12:00 AM means the night before
        t = time.localtime(ts - 60)
    return f"{time.strftime('%a %b', t)} {t.tm_mday}, {t.tm_hour % 12 or 12}:{t.tm_min:02d} {'AM' if t.tm_hour < 12 else 'PM'}"


def check(m: Moodle, conf: dict, state: dict) -> list[dict]:
    """Look once. Updates state in place and returns what is new."""
    first = "seen" not in state
    known = set(state.get("courses", []))  # a course you just joined isn't 200 new files
    seen, news, now = set(state.get("seen", [])), [], time.time()
    folder, types = Path(conf["folder"]), tuple(conf.get("download", [".pdf"]))
    waiting = state.get("waiting", [])
    cs, read_ok = courses(m), set()
    for c in cs:
        try:
            for item in read_items(m, c):
                if item["key"] in seen:
                    continue
                seen.add(item["key"])
                url = item.pop("url", None)
                if c["id"] not in known:
                    continue
                item["found"] = now
                news.append(item)
                if url and item["title"].lower().endswith(types):
                    waiting.append({"url": url, "key": item["key"], "tries": 0,
                                    "path": f"{safe_name(c['name'])}/{safe_name(item['title'])}"})
            read_ok.add(c["id"])
        except LookupError as e:
            print(f"Skipped {c['name']}: {e}", file=sys.stderr)

    saved, still = {}, []
    for w in waiting:
        try:
            m.download(w["url"], folder / "files" / w["path"])
            saved[w["key"]] = "files/" + w["path"]
        except Offline:
            still.append(w)
        except (Problem, OSError) as e:
            w["tries"] += 1
            if w["tries"] < 5:
                still.append(w)
            print(f"Couldn't download {w['path']}: {e}", file=sys.stderr)

    old = state.get("dates", {})
    dates = read_dates(m, cs, old)
    for key, d in dates.items():
        was = old.get(key)
        if first or (was and was["time"] == d["time"]):
            continue
        news.append({"key": key, "kind": "date", "course": d["course"], "link": d["link"], "found": now, "when": d["time"],
                     "title": d["title"], "was": was["time"] if was else None})

    history = news + state.get("news", [])
    for n in history:
        if n["key"] in saved:
            n["file"] = saved[n["key"]]
    state.update(seen=sorted(seen), courses=sorted(known | read_ok), dates=dates, news=history[:KEEP_NEWS], waiting=still, checked=now, site=m.site)
    return news


# ---------- what people see ----------

CSS = """
:root{color-scheme:light dark;--bg:#fff;--ink:#14213d;--mute:#56607a;--soft:#f1f4f9;--go:#0b57d0;--late:#b3261e}
@media(prefers-color-scheme:dark){:root{--bg:#10141c;--ink:#e9edf5;--mute:#a5b0c5;--soft:#1a202c;--go:#8ab4f8;--late:#ff8a80}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.45 -apple-system,"Segoe UI",Inter,"Fira Sans",Roboto,"Noto Sans",system-ui,sans-serif}
main{max-width:1080px;margin:auto;padding:48px 32px 72px}h1{font-size:40px;line-height:1.1;letter-spacing:-.02em;margin:0 0 6px}
h2{font-size:20px;line-height:1.2;margin:0 0 12px}p{margin:0;color:var(--mute)}.cols{display:grid;grid-template-columns:1fr 1fr;gap:32px;margin-top:36px;align-items:start}
ul{list-style:none;margin:0;padding:8px;background:var(--soft);border-radius:12px}li{padding:12px;overflow-wrap:anywhere;color:var(--mute)}
a{color:var(--ink);font-weight:600;text-decoration:none}a:hover{text-decoration:underline}a:focus-visible,summary:focus-visible{outline:3px solid var(--go);outline-offset:2px;border-radius:4px}
li>a:first-child,.due a{display:block;font-size:17px}.more a,summary{color:var(--go);font-weight:600}
.due{display:grid;grid-template-columns:1fr auto;gap:16px;align-items:start}.due b{color:var(--ink);font-size:17px;white-space:nowrap}.soon b{color:var(--late)}
details,.more{margin-top:6px}summary{cursor:pointer}pre{white-space:pre-wrap;font:inherit;color:var(--ink);margin:6px 0 0}
@media(max-width:760px){main{padding:28px 16px 48px}h1{font-size:32px}.cols{grid-template-columns:1fr;margin-top:24px}}
"""


def link(url: str, label: str) -> str:
    ok = re.match(r"https?://", url)
    return f'<a href="{html.escape(url)}">{html.escape(label)}</a>' if ok else f"<div>{html.escape(label)}</div>"


def left(ts: float, now: float) -> str:
    hours = (ts - now) / 3600
    return f"{max(1, round(hours))} h left" if hours < 48 else f"{round(hours / 24)} days left"


def page(state: dict, now: float | None = None) -> str:
    now, e = now or time.time(), html.escape
    due = sorted((d for d in state.get("dates", {}).values() if d["time"] > now), key=lambda d: d["time"])
    rows = [f'<li class="due{" soon" if d["time"] - now < 172800 else ""}"><span>{link(d["link"], d["title"])}'
            f'{e(d["course"])}, {nice_time(d["time"])}</span><b>{left(d["time"], now)}</b></li>' for d in due]
    news = []
    for n in state.get("news", []):
        extra = ""
        if n["kind"] == "date":
            extra = f"<br>{'Moved to' if n.get('was') else 'Due'} {nice_time(n['when'])}"
            extra += f", was {nice_time(n['was'])}" if n.get("was") else ""
        if n.get("file"):
            extra += f'<div class="more"><a href="{e(urllib.parse.quote(n["file"]))}">Open the saved copy</a></div>'
        if n.get("text"):
            extra += f"<details><summary>Read it</summary><pre>{e(n['text'])}</pre></details>"
        news.append(f'<li>{link(n["link"], n["title"])}{e(n["course"])}, '
                    f'{"date change" if n.get("was") else KINDS[n["kind"]]}, {nice_time(n["found"])}{extra}</li>')
    host = urllib.parse.urlsplit(state.get("site", "")).hostname or "Moodle"
    return (f'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
            f'<title>Syllabell</title><style>{CSS}</style><main><h1>{f"{len(due)} coming up" if due else "Nothing due"}</h1>'
            f'<p>{e(host)}, checked {nice_time(state.get("checked", now))}</p>'
            f'<div class="cols"><section><h2>Due next</h2>{"<ul>" + "".join(rows) + "</ul>" if rows else "<p>No upcoming dates on Moodle. Your syllabus may still have some.</p>"}</section>'
            f'<section><h2>What&#39;s new</h2>{"<ul>" + "".join(news) + "</ul>" if news else "<p>Nothing new since you set this up.</p>"}</section></div></main></html>')


def calendar(dates: dict) -> str:
    def esc(s):
        return s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r", "").replace("\n", "\\n")

    def fold(line):  # calendar lines may hold 75 bytes at most
        out, cur = [], ""
        for ch in line:
            if len((cur + ch).encode()) > 73:
                out.append(cur)
                cur = ""
            cur += ch
        return "\r\n ".join(out + [cur])

    def stamp(ts):
        return time.strftime("%Y%m%dT%H%M%SZ", time.gmtime(ts))

    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", f"PRODID:-//syllabell//{VERSION}//EN", "X-WR-CALNAME:Moodle"]
    for key, d in sorted(dates.items()):
        uid = hashlib.sha256((d["link"] + key).encode()).hexdigest()[:24]
        lines += ["BEGIN:VEVENT", f"UID:{uid}@syllabell", f"DTSTAMP:{stamp(time.time())}", f"DTSTART:{stamp(d['time'] - 1800)}",
                  f"DTEND:{stamp(d['time'])}", f"SUMMARY:{esc(d['course'] + ': ' + d['title'])}", f"URL:{d['link']}",
                  "BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:Due tomorrow", "TRIGGER:-P1D", "END:VALARM", "END:VEVENT"]
    return "\r\n".join(map(fold, lines + ["END:VCALENDAR"])) + "\r\n"


def notify(title: str, body: str) -> None:
    """Desktop popup. Text goes in as data, never as part of a command."""
    system, env = platform.system(), None
    if system == "Darwin":
        cmd = ["osascript", "-e", "on run a", "-e", "display notification (item 2 of a) with title (item 1 of a)", "-e", "end run", title, body]
    elif system == "Windows":
        env = {**os.environ, "MW_T": title, "MW_B": body}
        cmd = ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command",
               "Add-Type -AssemblyName System.Windows.Forms,System.Drawing;$n=New-Object Windows.Forms.NotifyIcon;"
               "$n.Icon=[Drawing.SystemIcons]::Information;$n.Visible=$true;"
               "$n.ShowBalloonTip(9000,$env:MW_T,$env:MW_B,'Info');Start-Sleep 10;$n.Dispose()"]
    else:
        cmd = ["notify-send", "--app-name=Syllabell", "--", title, body]
    try:
        subprocess.run(cmd, env=env, capture_output=True, timeout=30, check=False)
    except (OSError, subprocess.TimeoutExpired):
        pass


def save_outputs(folder: Path, state: dict) -> Path:
    write(folder / "moodle.ics", calendar(state.get("dates", {})))
    write(folder / "moodle.html", page(state))
    return folder / "moodle.html"


# ---------- setup ----------

def clean_site(raw: str) -> str:
    raw = raw.strip()
    p = urllib.parse.urlsplit(raw if "://" in raw else "https://" + raw)
    if not re.fullmatch(r"[\w.-]+(:\d+)?", p.netloc) or (p.scheme != "https" and p.hostname not in ("localhost", "127.0.0.1")):
        raise Problem("Type the address you use for Moodle, like https://moodle.myschool.edu")
    path = re.split(r"/(?:my|login|course|mod|user|index\.php)(?:/|$)", p.path + "/")[0].rstrip("/")
    return f"{p.scheme}://{p.netloc}{path}"


def read_key(pasted: str, site: str, passport: str) -> str:
    """Accept a plain key, or the moodlemobile:// link Moodle makes for its own app."""
    pasted = pasted.strip().strip('"')
    if re.fullmatch(r"[0-9a-f]{32}", pasted, re.I):
        return pasted
    found = re.search(r"token=([A-Za-z0-9+/=_%-]+)", pasted)
    if not found:
        raise Problem("That isn't a key. It should be 32 letters and numbers, or a link starting with moodlemobile://")
    try:
        raw = urllib.parse.unquote(found[1])
        parts = base64.b64decode(raw + "=" * (-len(raw) % 4)).decode().split(":::")
    except (binascii.Error, UnicodeDecodeError):
        raise Problem("That link was cut off. Copy the whole thing.")
    if len(parts) < 2 or parts[0].lower() != hashlib.md5((site + passport).encode()).hexdigest():
        raise Problem("That link is from a different sign-in. Open the new page and copy the new link.")
    return parts[1]


def ask(question: str) -> str:
    try:
        return input(question).strip()
    except EOFError:
        raise Problem("Setup needs someone at the keyboard.")


def setup() -> None:
    print("\nSyllabell setup. It takes about two minutes, and it never asks for your password.\n")
    while True:
        try:
            site = clean_site(ask("Your school's Moodle address: "))
            info = public_config(site)
            break
        except Problem as e:
            print(f"  {e}\n")
    site = info.get("wwwroot", site).rstrip("/")
    print(f"\nFound {text_of(info.get('sitename', site))}.")
    if not info.get("enablemobilewebservice", 1):
        raise Problem("This school has turned off app access, so Syllabell can't work here.")
    passport = str(secrets.randbelow(10**8))
    keys = f"{site}/user/managetoken.php"
    app = f"{site}/admin/tool/mobile/launch.php?" + urllib.parse.urlencode(
        {"service": "moodle_mobile_app", "passport": passport, "urlscheme": "moodlemobile"})
    print(f"\nNow you need a key. Your browser will open a page called Security keys:\n  {keys}\n"
          "Sign in, then copy the key next to \"Moodle mobile web service\".\n"
          "No key there? Type  link  and press Enter to try the other way.\n")
    webbrowser.open(keys)
    while True:
        pasted = ask("Paste the key: ")
        if pasted.lower() == "link":
            print(f"\nSign in on this page. Your browser will try to open the Moodle app:\n  {app}\n"
                  "Copy the link that starts with moodlemobile:// and paste it here.\n")
            webbrowser.open(app)
            continue
        try:
            token = read_key(pasted, site, passport)
            m = Moodle(site, token)
            cs = courses(m)
            break
        except Problem as e:
            print(f"  {e}\n")
        except LookupError as e:
            print(f"  Moodle didn't accept that key ({e}).\n")
    default = Path.home() / "Syllabell"
    folder = Path(ask(f"\nIt works. You have {len(cs)} current courses.\nWhere should files go? [{default}] ") or default).expanduser().absolute()
    write(config_dir() / "config.json", json.dumps({"site": site, "token": token, "folder": str(folder), "download": [".pdf"]}, indent=1), True)
    (config_dir() / "state.json").unlink(missing_ok=True)
    if ask("Check by itself every hour while the computer is on? [Y/n] ").lower() in ("", "y", "yes"):
        schedule("on")
    print()


# ---------- running every hour ----------

def me() -> list[str]:
    if getattr(sys, "frozen", False):
        return [sys.executable]
    return [sys.executable, str(Path(sys.argv[0]).resolve())]


def schedule(action: str) -> None:
    system, cmd = platform.system(), me() + ["check", "--quiet"]

    def run(*c):
        r = subprocess.run(c, capture_output=True, text=True)
        return r.returncode == 0, (r.stderr or r.stdout).strip()

    if system == "Windows":
        if action == "on":
            ok, why = run("schtasks", "/Create", "/F", "/SC", "HOURLY", "/TN", "Syllabell", "/TR", subprocess.list2cmdline(cmd))
        else:
            ok, why = run("schtasks", "/Delete", "/F", "/TN", "Syllabell")
    elif system == "Darwin":
        import plistlib
        plist = Path.home() / "Library/LaunchAgents/io.github.syllabell.plist"
        if action == "on":
            plist.parent.mkdir(parents=True, exist_ok=True)
            plist.write_bytes(plistlib.dumps({"Label": "io.github.syllabell", "ProgramArguments": cmd, "StartInterval": 3600, "RunAtLoad": True}))
            run("launchctl", "unload", str(plist))
            ok, why = run("launchctl", "load", str(plist))
        else:
            ok, why = run("launchctl", "unload", str(plist))
            plist.unlink(missing_ok=True)
    else:
        units = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "systemd/user"
        if not shutil.which("systemctl"):
            raise Problem("This Linux has no systemd. Add this line with crontab -e instead:\n  0 * * * * " + " ".join(map(repr, cmd)))
        if action == "on":
            line = " ".join('"' + c.replace("\\", "\\\\").replace('"', '\\"').replace("%", "%%").replace("$", "$$") + '"' for c in cmd)
            write(units / "syllabell.service", f"[Unit]\nDescription=Syllabell\n\n[Service]\nType=oneshot\nExecStart={line}\n")
            write(units / "syllabell.timer", "[Unit]\nDescription=Syllabell, hourly\n\n[Timer]\nOnCalendar=hourly\n"
                  "RandomizedDelaySec=300\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n")
            run("systemctl", "--user", "daemon-reload")
            ok, why = run("systemctl", "--user", "enable", "--now", "syllabell.timer")
        else:
            ok, why = run("systemctl", "--user", "disable", "--now", "syllabell.timer")
            for unit in ("syllabell.service", "syllabell.timer"):
                (units / unit).unlink(missing_ok=True)
    if not ok:
        raise Problem(f"Couldn't turn the hourly check {action}: {why}")
    print(f"Hourly check is {action}.")


# ---------- commands ----------

def run_check(quiet: bool = False) -> Path:
    conf = load_json(config_dir() / "config.json", None)
    if not conf:
        raise Problem("Not set up yet. Run: syllabell setup")
    path = config_dir() / "state.json"
    state = load_json(path, {})
    first = "seen" not in state
    try:
        news = check(Moodle(conf["site"], conf["token"]), conf, state)
    except Offline:
        raise
    except (Problem, LookupError) as e:
        if quiet and time.time() - state.get("warned", 0) > 86400:  # say it once a day, not every hour
            state["warned"] = time.time()
            write(path, json.dumps(state), True)
            notify("Syllabell needs you", str(e))
        raise
    out = save_outputs(Path(conf["folder"]), state)
    write(path, json.dumps(state), True)
    if first:
        print(f"Remembered {len(state['seen'])} things already on Moodle, with {len(state['dates'])} upcoming dates.\n"
              "From now on you'll hear about anything new.")
    else:
        print(f"{len(news)} new.")
        for n in news:
            print(f"  {n['course']}: {n['title']} ({KINDS[n['kind']]})")
    if news:
        notify(f"Moodle: {len(news)} new", "\n".join(f"{n['course']}: {n['title']}" for n in news[:4]))
    return out


def demo() -> Path:
    """Made-up courses, so people can see the page before setting anything up."""
    now, site = time.time(), "https://moodle.example.edu"
    day = lambda n, hour=23, minute=59: time.mktime((*time.localtime(now + n * 86400)[:3], hour, minute, 0, 0, 0, -1))
    d = lambda c, t, when: {"course": c, "title": t, "time": when, "link": site}
    n = lambda c, k, t, h, **x: {"key": t, "course": c, "kind": k, "title": t, "found": now - h * 3600, "link": site, **x}
    state = {"site": site, "checked": now, "dates": {
        "a": d("CS 101", "Lab 4: Linked lists", day(1)), "b": d("MATH 210", "Problem set 6", day(3)), "c": d("CS 101", "Midterm 2", day(9, 13, 30))},
        "news": [n("CS 101", "file", "Week 7 slides.pdf", 1),
                 n("MATH 210", "announcement", "Room change for Thursday", 3, text="Thursday's class is in Room 204 this week."),
                 n("MATH 210", "date", "Problem set 6", 5, when=day(3), was=day(2)),
                 n("CS 101", "assign", "Lab 4: Linked lists", 26)]}
    return save_outputs(Path(tempfile.mkdtemp(prefix="syllabell-demo-")), state)


def show(path: Path) -> None:
    print(f"\nYour page: {path}")
    webbrowser.open(path.as_uri())


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="syllabell", description="Tells you what is new on your school's Moodle.")
    ap.add_argument("--version", action="version", version=VERSION)
    sub = ap.add_subparsers(dest="cmd", metavar="command")
    sub.add_parser("setup", help="connect to your school (do this first)")
    sub.add_parser("check", help="look for new things now").add_argument("--quiet", action="store_true", help=argparse.SUPPRESS)
    sub.add_parser("open", help="open your page")
    sub.add_parser("schedule", help="turn the hourly check on or off").add_argument("action", choices=["on", "off"])
    sub.add_parser("demo", help="see the page with made-up courses")
    sub.add_parser("forget", help="delete the saved key and turn everything off")
    a = ap.parse_args(argv)
    ready = (config_dir() / "config.json").exists()
    try:
        if a.cmd == "setup" or (a.cmd is None and not ready):
            setup()
            show(run_check())
        elif a.cmd is None:
            show(run_check())
        elif a.cmd == "check":
            run_check(a.quiet)
        elif a.cmd == "open":
            conf = load_json(config_dir() / "config.json", None)
            out = Path(conf["folder"]) / "moodle.html" if conf else None
            if not out or not out.exists():
                raise Problem("Nothing to open yet. Run: syllabell")
            show(out)
        elif a.cmd == "schedule":
            schedule(a.action)
        elif a.cmd == "demo":
            show(demo())
        elif a.cmd == "forget":
            try:
                schedule("off")
            except Problem:
                pass  # it was never on
            for f in ("config.json", "state.json"):
                (config_dir() / f).unlink(missing_ok=True)
            print("Your key is deleted from this computer. Files you downloaded are still there.")
        code = 0
    except Offline as e:
        print(f"{e}\nI'll catch up next time.", file=sys.stderr)
        code = 0 if getattr(a, "quiet", False) else 1
    except (Problem, LookupError) as e:
        print(f"\n{e}", file=sys.stderr)
        code = 1
    except KeyboardInterrupt:
        print("\nStopped.")
        code = 130
    if getattr(sys, "frozen", False) and a.cmd is None:
        try:
            input("\nPress Enter to close.")  # double-clicked window would vanish
        except EOFError:
            pass
    return code


if __name__ == "__main__":
    sys.exit(main())
