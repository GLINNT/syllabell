# Syllabell

Syllabell checks your school's Moodle and tells you what's new: files, assignments, quizzes, announcements and due dates. It used to be called Moodle Watch.

**[Website](https://glinnt.github.io/syllabell/)** · **[Download](../../releases)** · **[Why Moodle doesn't always tell you about new files](https://glinnt.github.io/syllabell/new-files.html)**

In standard Moodle, students only get a notification about a new file if the teacher ticks a box when saving it. Syllabell looks at the course itself, so it can find files nobody announced.

![The Syllabell page: upcoming due dates, then what's new](docs/page.png)

**There are two versions: a browser add-on and an app.** Both show:

- **One page** with what's due next and what changed
- **A notification** when something new shows up

The app also saves new PDFs into a folder for each course, makes a calendar file (`moodle.ics`) and tells you when a date moves.

It only reads. It never submits, posts or changes anything on Moodle, and it never asks for your password.

## Which one do I need?

| | Browser add-on | App |
|---|---|---|
| Works at | Should work at most schools with Moodle 4 or newer, including ones that block apps, like York | Schools that let the official Moodle app connect |
| Setup | One click while signed in | Paste a key from Moodle |
| Checks | When you open Moodle, or press **Check now** | Every hour while your computer is on |
| Saves PDFs and makes a calendar file | No | Yes |

[See the schools that were checked](SCHOOLS.md). Check your school's rules too, since some don't allow tools like this.

## Browser add-on

![The add-on: what's due next, then what's new](docs/addon.png)

Download `syllabell-addon.zip` from [Releases](../../releases) and unzip it.

**Chrome, Edge or Brave**
1. Open `chrome://extensions` and turn on **Developer mode**
2. Press **Load unpacked** and pick the unzipped folder

**Firefox**
1. Open `about:debugging#/runtime/this-firefox`
2. Press **Load Temporary Add-on** and pick `manifest.json`. Firefox removes it when you close the browser, until it's in Firefox's add-on store.

Then open your school's Moodle, sign in, click the Syllabell button and press **Yes, watch this site**.

It runs inside your own signed-in browser, only on the site you pick, and only when you open Moodle or press the button. It asks Moodle the same questions Moodle's own dashboard does. Reminders for due dates use what it saved last time, so it isn't checking in the background.

## App

Download it from [Releases](../../releases), or run it with [Python 3.9 or newer](https://www.python.org/downloads/):

```
python3 syllabell.py demo
python3 syllabell.py
```

The first line shows made-up courses. The second sets it up: it asks for your school's Moodle address, helps you get a key, and offers to check every hour. On Windows, type `python` instead of `python3`.

| Command | What it does |
|---|---|
| `check` | Look for new things now |
| `open` | Open your page |
| `schedule on` / `schedule off` | Turn the hourly check on or off |
| `forget` | Delete your key and turn everything off |

The app always says what it is. If a school's firewall blocks it, it stops and points you to the add-on.

## Privacy

Syllabell collects nothing. The add-on keeps course names, due dates and what it has seen inside your browser, and **Stop and forget** deletes them.

The app's key works like a password for your Moodle account, so treat it like one.

- It's saved only on your computer, in a file other users can't read (on Windows, inside your own user folder).
- It's sent only to your school's Moodle.
- To cancel a key, reset it on Moodle's **Security keys** page.

## What's been tested

The tests run the whole program against a pretend Moodle. On Linux, the app and the add-on (in Firefox and Chrome) were also tried on Moodle's public demo site. The add-on hasn't been tried signed in at York or any other school yet. The Windows and Mac notifications and hourly checks are written but haven't been tried on real computers yet. If something breaks, please [open an issue](../../issues).

```
python3 -m unittest discover tests
node --test tests/core.test.js tests/check.test.js
```

## License

Copyright 2026 GLINNT. Free to use and change under the [Apache License 2.0](LICENSE), as long as the copyright notice stays. Moodle™ is a trademark of Moodle Pty Ltd. Syllabell is not connected to or endorsed by Moodle or any school.
