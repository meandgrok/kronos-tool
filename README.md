![KRONOS](header.png)

# KRONOS · kronos.abj

**Early-stage production — runs.**

KRONOS is a local paper day book and planner, originally built as ABUJO (the pocket code stays `kronos.abj`, and the book file keeps its `abujo.json` name). It keeps daily and global lists, a calendar, and a monthly goal tracker, laid out like a paper bullet journal.

A local day book by Dani and Grok · ALICE_BOX ([alicebox.io](https://alicebox.io), [dani@alicebox.io](mailto:dani@alicebox.io)), shared as part of [me & grok](https://github.com/meandgrok).

Port: **43350** (loopback only, `127.0.0.1`).

![KRONOS day view with the demo book](screenshot.png)


> *"You intend, but often something changes. Agents want to help you plan, but without a history of what happened, knowing how to help tomorrow be easier is lost. KRONOS and its quizlets help your agents know you over time, so they can be better companions for your future."*
## What it does

- **Day, week, month, and year views:** move through the calendar with the arrows or jump back to Today.
- **Daily and global lists:** tasks can belong to a day or sit on a global list such as the Inbox. Each task can carry a priority, categories (tags with their own colours), and an optional briefing note.
- **Repeats:** a task with a repeat rule (daily, weekly, monthly, yearly) shows up on each of its days, and each day can be ticked off on its own.
- **Trackers:** monthly goal trackers with one mark per day, such as water or a walk.
- **Lists, categories, and trackers tabs:** see everything grouped by list, by category, or by tracker.
- **Skins:** the shared Pocket ROM skin loader picks up DEX skins, with the bundled copies used when nothing else is installed.

## Quick start

Python 3.9 or newer. Everything uses the Python standard library, so nothing needs to be installed.

From the repository root:

```
python run-standalone.py
```

This starts the server and opens [http://127.0.0.1:43350/](http://127.0.0.1:43350/) in your browser. Use `python run-standalone.py --no-open` to start it without opening a browser, and press Ctrl+C to stop it. On Windows, `run.bat` does the same thing when ROM DECK is not beside it.

You can also start the server directly:

```
python server.py
```

Set `ABUJO_PORT` to use a port other than 43350.

## Where data lives

The book is saved in `book/abujo.json` (schema `kronos-abujo.v1`). This repository ships a small generic demo book so the first boot shows a filled day; clear it or write over it as you go. The chosen look is saved in `look.json`, beside the book and never inside it.

## With ROM DECK

KRONOS is a Pocket ROM. Inside a Pocket ROM collection it opens in the [ROM DECK](https://github.com/meandgrok/rom-deck-surface) Deck Host window through `run-in-deck-host.py`, and it uses the collection's shared skins and colour picker when they are present. A standalone clone needs neither: it falls back to the bundled `vendor/skins` and `vendor/colorpick` copies, and it never creates a `.mypi/` folder.

## Companion quizlets (planned)

KRONOS is planned to pair with [kronos-quizlets-tool](https://github.com/meandgrok/kronos-quizlets-tool), two gentle timed check-ins:

- **Mom** checks how you are doing, and whether you have eaten or taken care of yourself.
- **Dad** reminds you what you are supposed to be doing and asks what you are doing right now.

The answers are meant to build a local memory bank that a companion assistant can learn from, to plan your days better over time. The quizlets are not part of this repository yet.

## Tests

```
python -m unittest discover -s tests -v
```
