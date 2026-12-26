"""Turns SCHOOLS.md into the app's school list, so there is only one list to keep right."""
import json, re
from pathlib import Path
rows = re.findall(r"^\| (?!School|--)(.+?) \| (\S+?) \| .*\|$", (Path(__file__).resolve().parent.parent / "SCHOOLS.md").read_text(), re.M)
assert len(rows) > 40 and any(n == "York University" for n, _ in rows)
rows.sort(key=lambda r: (r[0] != "York University", r[0].casefold()))
print("const SCHOOLS = " + json.dumps([[n, "https://" + a] for n, a in rows], ensure_ascii=False) + ";")
