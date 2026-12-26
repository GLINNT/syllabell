"""Runs the whole program against a small pretend Moodle on this computer."""
import base64, contextlib, hashlib, io, json, os, sys, tempfile, threading, time, unittest, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import moodle_watch as mw

KEY = "0123456789abcdef0123456789abcdef"


class Fake(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a): pass

    def do_POST(self):
        w, body = self.server.world, self.rfile.read(int(self.headers["Content-Length"])).decode()
        w["agents"].add(self.headers["User-Agent"])
        if w.get("mode") == "firewall":
            return self.reply(b"", 202)
        if w.get("mode") == "down":
            return self.reply(b"oops", 503)
        if self.path.startswith("/lib/ajax"):
            return self.reply([{"error": False, "data": {"wwwroot": w["site"], "sitename": "Test U", "enablemobilewebservice": 1}}])
        q = dict(urllib.parse.parse_qsl(body))
        if self.path.startswith("/pluginfile"):
            if w.get("mode") == "nofiles" or q.get("token") != KEY:
                return self.reply(b"no", 404)
            if w.get("mode") == "cut":  # promise more than arrives
                self.send_response(200)
                self.send_header("Content-Length", "99999")
                self.end_headers()
                self.wfile.write(b"%PDF")
                self.close_connection = True
                return
            return self.reply(b"%PDF-1.4 test", ctype="application/pdf")
        if q["wstoken"] != KEY:
            return self.reply({"exception": "x", "errorcode": "invalidtoken", "message": "Invalid token"})
        f = q["wsfunction"]
        if f in w["broken"]:
            return self.reply({"exception": "x", "errorcode": "nope", "message": "not available"})
        self.reply({"core_webservice_get_site_info": {"userid": 7},
                    "core_enrol_get_users_courses": w.get("more", []) + [{"id": 1, "shortname": "CS 101 &amp; Lab", "enddate": 0}, {"id": 2, "shortname": "OLD", "enddate": 5}],
                    "core_course_get_contents": [{"modules": w["mods"]}],
                    "mod_forum_get_forums_by_courses": [{"id": 3, "type": "news"}, {"id": 4, "type": "general"}],
                    "mod_forum_get_forum_discussions": {"discussions": w["posts"]},
                    "mod_assign_get_assignments": {"courses": [{"id": 1, "assignments": w["assign"]}]},
                    "mod_quiz_get_quizzes_by_courses": {"quizzes": []},
                    "core_calendar_get_calendar_events": {"events": []}}[f])

    def reply(self, data, code=200, ctype="application/json"):
        data = data if isinstance(data, bytes) else json.dumps(data).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        if ctype == "application/json" and data:  # in pieces, the way real Moodle sites do it
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            for i in range(0, len(data), 40):
                part = data[i:i + 40]
                self.wfile.write(b"%x\r\n%s\r\n" % (len(part), part))
            self.wfile.write(b"0\r\n\r\n")
            return
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


class Base(unittest.TestCase):
    def setUp(self):
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
        self.site = f"http://127.0.0.1:{self.srv.server_port}"
        self.w = self.srv.world = {"site": self.site, "mods": [], "posts": [], "assign": [], "broken": set(), "agents": set()}
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.popups = []
        for p in (mock.patch.dict(os.environ, MOODLE_WATCH_CONFIG=str(self.dir / "conf")),
                  mock.patch.object(mw, "notify", lambda *a: self.popups.append(a)), mock.patch.object(mw.webbrowser, "open")):
            p.start()
            self.addCleanup(p.stop)

    def tearDown(self):
        self.srv.shutdown()
        self.srv.server_close()
        self.tmp.cleanup()

    def configure(self, key=KEY):
        mw.write(mw.config_dir() / "config.json", json.dumps({"site": self.site, "token": key, "folder": str(self.dir / "out"), "download": [".pdf"]}), True)

    def run_cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = mw.main(list(args))
        return code, out.getvalue()

    def add_file(self, name="Week 1.pdf", mid=10, url=None):
        self.w["mods"].append({"id": mid, "modname": "resource", "name": name, "url": self.site + "/mod/1", "contents": [
            {"type": "file", "filename": name, "fileurl": url or self.site + "/pluginfile.php/1", "timemodified": 1}]})


class TestChecks(Base):
    def setUp(self):
        super().setUp()
        self.configure()

    def test_first_run_is_silent_then_reports_new(self):
        self.add_file()
        code, out = self.run_cli("check")
        self.assertEqual(code, 0, out)
        self.assertEqual(self.popups, [])
        self.add_file("Week 2.pdf", 11)
        self.w["posts"].append({"discussion": 5, "name": "Room <b>change</b>", "message": "<p>Room 204</p><script>x</script>"})
        code, out = self.run_cli("check")
        self.assertIn("2 new", out)
        self.assertEqual((self.dir / "out/files/CS 101 & Lab/Week 2.pdf").read_bytes(), b"%PDF-1.4 test")
        self.assertFalse((self.dir / "out/files/CS 101 & Lab/Week 1.pdf").exists())
        page = (self.dir / "out/moodle.html").read_text()
        self.assertIn("Room 204", page)
        self.assertNotIn("<b>change", page)
        self.assertIn("0 new", self.run_cli("check")[1])

    def test_new_and_moved_dates(self):
        self.run_cli("check")
        due = int(time.time()) + 90000
        self.w["assign"] = [{"id": 1, "cmid": 2, "name": "Lab 1", "duedate": due}]
        self.assertIn("1 new", self.run_cli("check")[1])
        self.w["assign"][0]["duedate"] = due + 86400
        self.assertIn("1 new", self.run_cli("check")[1])
        self.assertIn("Moved to", (self.dir / "out/moodle.html").read_text())
        ics = (self.dir / "out/moodle.ics").read_bytes().decode()
        self.assertEqual(ics.count("BEGIN:VEVENT"), 1)
        self.assertIn(time.strftime("DTEND:%Y%m%dT%H%M%SZ", time.gmtime(due + 86400)), ics)

    def test_broken_date_source_does_not_repeat_old_dates(self):
        self.w["assign"] = [{"id": 1, "cmid": 2, "name": "Lab 1", "duedate": int(time.time()) + 90000}]
        self.run_cli("check")
        self.w["broken"] = {"mod_assign_get_assignments", "mod_forum_get_forums_by_courses"}
        self.assertIn("0 new", self.run_cli("check")[1])
        self.w["broken"] = set()
        self.assertIn("0 new", self.run_cli("check")[1])

    def test_failed_download_is_retried(self):
        self.run_cli("check")
        self.add_file()
        self.w["mode"] = "nofiles"
        self.assertIn("1 new", self.run_cli("check")[1])
        self.w["mode"] = None
        self.assertIn("0 new", self.run_cli("check")[1])
        self.assertTrue((self.dir / "out/files/CS 101 & Lab/Week 1.pdf").exists())
        self.assertIn("Open the saved copy", (self.dir / "out/moodle.html").read_text())

    def test_dropped_connection_leaves_no_half_file(self):
        self.run_cli("check")
        self.add_file()
        self.w["mode"] = "cut"
        self.assertEqual(self.run_cli("check")[0], 0)
        self.assertEqual([p for p in (self.dir / "out/files").rglob("*") if p.is_file()], [])
        self.w["mode"] = None
        self.run_cli("check")
        self.assertEqual(len(list((self.dir / "out/files").rglob("*.pdf"))), 1)

    def test_joining_a_course_later_is_quiet(self):
        self.run_cli("check")
        self.w["more"] = [{"id": 9, "shortname": "ART 1", "enddate": 0}]
        self.w["mods"] = [{"id": 90, "modname": "quiz", "name": "Quiz 1"}]
        self.w["broken"] = {"mod_forum_get_forums_by_courses"}
        self.assertIn("0 new", self.run_cli("check")[1])

    def test_key_is_never_sent_elsewhere_and_names_stay_in_folder(self):
        self.run_cli("check")
        self.add_file("../../../evil.pdf")
        self.add_file("other.pdf", 12, "https://example.com/other.pdf")
        self.run_cli("check")
        saved = [p.relative_to(self.dir).as_posix() for p in self.dir.rglob("*.pdf")]
        self.assertEqual(saved, ["out/files/CS 101 & Lab/_.._.._evil.pdf"])

    def test_firewall_bad_key_and_offline_messages(self):
        self.w["mode"] = "firewall"
        code, out = self.run_cli("check", "--quiet")
        self.assertEqual(code, 1)
        self.assertIn("firewall", out)
        self.run_cli("check", "--quiet")
        self.assertEqual(len(self.popups), 1)  # once a day, not every hour
        self.w["mode"] = "down"
        self.assertEqual(self.run_cli("check", "--quiet")[0], 0)
        self.w["mode"] = None
        self.configure("f" * 32)
        self.assertIn("key stopped working", self.run_cli("check")[1])

    def test_says_who_it_is(self):
        self.run_cli("check")
        self.assertEqual(self.w["agents"], {mw.USER_AGENT})


class TestSetup(Base):
    def test_setup_from_start_to_finish(self):
        answers = iter(["not a site", self.site + "/my/", "garbage", "f" * 32, KEY, str(self.dir / "out"), "n"])
        with mock.patch("builtins.input", lambda *_: next(answers)):
            code, out = self.run_cli()
        self.assertEqual(code, 0, out)
        self.assertIn("Found Test U", out)
        self.assertTrue((self.dir / "out/moodle.html").exists())
        if os.name != "nt":
            self.assertEqual((mw.config_dir() / "config.json").stat().st_mode & 0o777, 0o600)

    def test_app_link(self):
        sig = hashlib.md5(b"https://m.edu42").hexdigest()
        good = "moodlemobile://token=" + base64.b64encode(f"{sig}:::{KEY}:::private".encode()).decode()
        self.assertEqual(mw.read_key(good, "https://m.edu", "42"), KEY)
        for bad in (good[:40], "hello"):
            with self.assertRaises(mw.Problem):
                mw.read_key(bad, "https://m.edu", "42")
        with self.assertRaises(mw.Problem):
            mw.read_key(good, "https://m.edu", "43")

    def test_addresses(self):
        for raw in ("moodle.x.edu", "https://moodle.x.edu/my/", "https://moodle.x.edu/login/index.php"):
            self.assertEqual(mw.clean_site(raw), "https://moodle.x.edu")
        self.assertEqual(mw.clean_site("https://x.edu/moodle/course/view.php?id=3"), "https://x.edu/moodle")
        with self.assertRaises(mw.Problem):
            mw.clean_site("http://moodle.x.edu")


class TestOutput(unittest.TestCase):
    def test_calendar_lines_are_short_and_escaped(self):
        ics = mw.calendar({"a": {"course": "CS", "title": "Lab; one, " + "é" * 90, "time": 2e9, "link": "https://m.edu/1"}})
        self.assertTrue(all(len(line.encode()) <= 75 for line in ics.split("\r\n")))
        self.assertIn("Lab\\; one\\, ", ics)

    def test_page_ignores_strange_links(self):
        self.assertNotIn("href", mw.link("javascript:alert(1)", "x"))


if __name__ == "__main__":
    unittest.main()
