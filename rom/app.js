const WD = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const PRIORITIES = ["none", "low", "medium", "high"];
/* skinunify 20261119: the fallback palette is CSS tokens (--abj-tag-1..8), so skins recolor it.
   Saved book.tag_colors (your own picks) always win and are used exactly as stored. */
const PALETTE = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `var(--abj-tag-${i})`);
const REPEAT_EVERY = [["day", "daily"], ["week", "weekly"], ["month", "monthly"], ["year", "yearly"]];

let book = null;
let cursor = todayISO();
let view = "day";
let listId = "inbox";
let category = "";
let openId = "";
let editGen = 0;
let timer = 0;
let composerOpen = false;
let dirty = false;
let retryT = 0;
let openCtx = { day: null, manage: false };
let composerOpts = { listId: "today", date: "", categories: "" };

const stage = document.getElementById("stage");
const whenLabel = document.getElementById("when-label");
const statusEl = document.getElementById("status");

function todayISO() {
  return iso(new Date());
}

function iso(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseISO(s) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function nid() {
  return Math.random().toString(16).slice(2, 10);
}

function splitTags(raw) {
  const out = [];
  for (const part of String(raw || "").split(",")) {
    const t = part.trim().slice(0, 40);
    if (t && !out.includes(t)) out.push(t);
    if (out.length === 12) break;
  }
  return out;
}

function status(text) {
  statusEl.textContent = text;
}

function listById(id) {
  return book.lists.find((l) => l.id === id) || book.lists[0];
}

function wearsRepeat(task) {
  return (task.categories || []).some((tag) => tag.toLowerCase() === "repeat") || !!task.repeat;
}

function tagColor(name) {
  const set = book.tag_colors || {};
  if (set[name]) return set[name];
  let hash = 0;
  for (const ch of name) hash = (hash * 33 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}

function occurrenceDone(task, day) {
  if (task.repeat && day) return (task.repeat.done_on || []).includes(day);
  return !!task.done;
}

function occursOn(task, day) {
  if (!task.repeat || !task.date) return task.date === day;
  const rule = task.repeat;
  if (day < task.date) return false;
  if (rule.until && day > rule.until) return false;
  const start = parseISO(task.date);
  const cur = parseISO(day);
  const interval = rule.interval || 1;
  if (rule.every === "day") {
    const diff = Math.round((cur - start) / 86400000);
    return diff >= 0 && diff % interval === 0;
  }
  if (rule.every === "week") {
    const diff = Math.round((cur - start) / 86400000);
    return diff >= 0 && diff % (7 * interval) === 0;
  }
  if (rule.every === "month") {
    const months = (cur.getFullYear() - start.getFullYear()) * 12 + (cur.getMonth() - start.getMonth());
    if (months < 0 || months % interval !== 0) return false;
    const last = new Date(cur.getFullYear(), cur.getMonth() + 1, 0).getDate();
    return cur.getDate() === Math.min(start.getDate(), last);
  }
  if (rule.every === "year") {
    const years = cur.getFullYear() - start.getFullYear();
    if (years < 0 || years % interval !== 0) return false;
    const last = new Date(cur.getFullYear(), cur.getMonth() + 1, 0).getDate();
    return cur.getMonth() === start.getMonth() && cur.getDate() === Math.min(start.getDate(), last);
  }
  return false;
}

function sortTasks(list, day) {
  const rank = { high: 0, medium: 1, low: 2, none: 3 };
  return [...list].sort((a, b) => {
    const ad = occurrenceDone(a, day);
    const bd = occurrenceDone(b, day);
    if (ad !== bd) return ad ? 1 : -1;
    const pr = (rank[a.priority] ?? 3) - (rank[b.priority] ?? 3);
    if (pr) return pr;
    return a.title.localeCompare(b.title);
  });
}

function tasksOnDate(day) {
  return sortTasks(book.tasks.filter((t) => occursOn(t, day)), day);
}


function seriesKey(task) {
  const cats = [...(task.categories || [])].map((tag) => tag.toLowerCase()).sort().join("\0");
  return `${task.title}\0${task.list_id || ""}\0${task.priority || "none"}\0${cats}`;
}

function addDays(day, n) {
  const d = parseISO(day);
  d.setDate(d.getDate() + n);
  return iso(d);
}

function addMonths(day, n) {
  const d = parseISO(day);
  const startDate = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(startDate, last));
  return iso(d);
}

function stepOccurrence(task, day) {
  const interval = (task.repeat && task.repeat.interval) || 1;
  const every = task.repeat && task.repeat.every;
  if (every === "day") return addDays(day, interval);
  if (every === "week") return addDays(day, 7 * interval);
  if (every === "month") return addMonths(day, interval);
  if (every === "year") return addMonths(day, 12 * interval);
  return null;
}

/* Next instance of a repeating series, display only:
   the earliest not-done occurrence. If any past/today instance is still
   open, that overdue (or today) date is shown; otherwise the next date
   on or after today. If every known instance is done, the latest one
   is shown so the series does not vanish. */
function nextOccurrence(task, today) {
  if (!task.repeat || !task.date) return task.date || null;
  const until = task.repeat.until || addMonths(today, 24);
  let day = task.date;
  let last = null;
  let guard = 0;
  while (day && guard++ < 800) {
    if (day > until) break;
    last = day;
    if (!occurrenceDone(task, day)) return day;
    const nxt = stepOccurrence(task, day);
    if (!nxt || nxt <= day) break;
    day = nxt;
  }
  return last;
}

function pickSeriesTask(group) {
  const open = group.filter((t) => !t.done);
  const byDate = (a, b) => (a.date || "\uffff") < (b.date || "\uffff") ? -1 : (a.date || "\uffff") > (b.date || "\uffff") ? 1 : 0;
  const datedOpen = open.filter((t) => t.date).sort(byDate);
  if (datedOpen.length) return { task: datedOpen[0], occurDay: datedOpen[0].date };
  if (open.length) return { task: open[0], occurDay: open[0].date || null };
  const dated = group.filter((t) => t.date).sort(byDate);
  if (dated.length) {
    const last = dated[dated.length - 1];
    return { task: last, occurDay: last.date };
  }
  return { task: group[0], occurDay: group[0].date || null };
}

function collapseRepeats(tasks, today) {
  today = today || todayISO();
  const groups = new Map();
  for (const task of tasks) {
    if (!wearsRepeat(task) || task.repeat) continue;
    const key = seriesKey(task);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(task);
  }
  const used = new Set();
  const out = [];
  for (const task of tasks) {
    if (task.repeat) {
      out.push({ task, occurDay: nextOccurrence(task, today) });
      continue;
    }
    if (!wearsRepeat(task)) {
      out.push({ task, occurDay: null });
      continue;
    }
    const key = seriesKey(task);
    if (used.has(key)) continue;
    used.add(key);
    out.push(pickSeriesTask(groups.get(key)));
  }
  return out;
}

function sortCollapsed(items, day) {
  const rank = { high: 0, medium: 1, low: 2, none: 3 };
  return [...items].sort((a, b) => {
    const ad = occurrenceDone(a.task, a.occurDay || day);
    const bd = occurrenceDone(b.task, b.occurDay || day);
    if (ad !== bd) return ad ? 1 : -1;
    const pr = (rank[a.task.priority] ?? 3) - (rank[b.task.priority] ?? 3);
    if (pr) return pr;
    return a.task.title.localeCompare(b.task.title);
  });
}


function monthStats(key) {
  const [y, m] = key.split("-").map(Number);
  const count = new Date(y, m, 0).getDate();
  let open = 0;
  let done = 0;
  const tags = [];
  const seen = new Set();
  for (let n = 1; n <= count; n++) {
    const day = `${key}-${String(n).padStart(2, "0")}`;
    for (const task of book.tasks) {
      if (!occursOn(task, day)) continue;
      if (occurrenceDone(task, day)) done += 1;
      else open += 1;
      for (const tag of task.categories || []) {
        if (tag.toLowerCase() === "repeat" || seen.has(tag)) continue;
        seen.add(tag);
        tags.push(tag);
      }
    }
  }
  return { open, done, tags };
}

function accent(task) {
  const name = (task.categories || []).find((tag) => tag.toLowerCase() !== "repeat");
  if (name) return tagColor(name);
  if (task.priority === "high") return "var(--abj-pri-high)";
  if (task.priority === "medium") return "var(--abj-pri-medium)";
  if (task.priority === "low") return "var(--abj-pri-low)";
  return "var(--abj-pri-none)";
}

/* color inputs need a plain #rrggbb; resolve a token color through the live skin */
function hexOf(color) {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  const probe = document.createElement("i");
  probe.style.color = color;
  probe.style.display = "none";
  document.body.append(probe);
  const m = getComputedStyle(probe).color.match(/[\d.]+/g) || [0, 0, 0];
  probe.remove();
  return "#" + m.slice(0, 3).map((v) => Math.round(+v).toString(16).padStart(2, "0")).join("");
}

function tintOf(color) {
  // saved hex colors keep their exact old tint; token colors get the same 20% wash
  if (color.startsWith("#") && color.length === 7) return `${color}33`;
  if (color.startsWith("var(")) return `color-mix(in srgb, ${color} 20%, transparent)`;
  return "transparent";
}

function shortDate(day) {
  if (!day) return "";
  const d = parseISO(day);
  return `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}`;
}

function tagMarks(task) {
  const wrap = el("span", "tag-marks");
  for (const name of task.categories || []) {
    if (name.toLowerCase() === "repeat") continue;
    const dot = el("i", "dot");
    dot.title = name;
    dot.style.background = tagColor(name);
    wrap.append(dot);
  }
  if (wearsRepeat(task)) {
    const wheel = el("span", "wheel");
    wheel.title = task.repeat
      ? `Repeats every ${task.repeat.interval || 1} ${task.repeat.every}`
      : "Repeats";
    wheel.textContent = "↻";
    if ((book.tag_colors || {}).repeat) wheel.style.color = book.tag_colors.repeat;
    wrap.append(wheel);
  }
  return wrap;
}

function miniLine(task, day) {
  const line = el("p", "mini" + (occurrenceDone(task, day) ? " done" : ""));
  const color = accent(task);
  line.style.borderLeftColor = color;
  line.style.background = tintOf(color);
  line.append(tagMarks(task));
  const title = el("span", "mini-title");
  title.textContent = task.title;
  line.append(title);
  return line;
}

/* SKIN_HOOKS 20261112, skinunify 20261119: display only. Never changes a task's text, tags or id.
   data-tags / data-pri let a skin style tagged entries. The DOM is the same under every skin
   (the skin is CSS only), so switching skins never leaves stale pieces behind. */

function skinTags(task) {
  return (task.categories || []).map((tag) => String(tag).toLowerCase().replace(/\s+/g, "-")).join(" ");
}

try { localStorage.removeItem("abujo.skin"); } catch (e) {} // skinunify: old Look key retired

const CASE_RE = /^(The Case of\b.*?)\s*\(([^()]*)\)\s*$/i;

function caseTitle(node, text) {
  const m = CASE_RE.exec(text || "");
  if (!m) {
    node.textContent = text;
    return;
  }
  node.classList.add("is-case");
  node.title = text;
  const name = el("span", "case-name");
  name.textContent = m[1];
  const act = el("span", "case-act");
  act.textContent = `(${m[2]})`;
  node.append(name, document.createTextNode(" "), act);
}

/* Case of the day: shown under every skin. It holds the optional morning exhibit picture
   (read-only, /api/exhibit?date=). The card hides itself when there is no picture for that
   day. app.css caps the photo at --abj-exhibit-w, so it never outgrows the page. */
function caseOfDayCard(day) {
  const box = el("section", "box case-of-day");
  box.dataset.day = day;
  box.append(boxLabel("Case of the day", ""));
  const fig = el("figure", "case-exhibit");
  const img = document.createElement("img");
  img.alt = `Exhibit, ${day}`;
  img.loading = "lazy";
  img.decoding = "async";
  img.addEventListener("error", () => box.remove());
  img.src = `/api/exhibit?date=${encodeURIComponent(day)}`;
  const cap = el("figcaption", "case-slot");
  cap.textContent = `Exhibit ${day}`;
  fig.append(img, cap);
  box.append(fig);
  return box;
}

function taskFace(task, occurDay, opts) {
  const day = task.repeat ? (occurDay || task.date) : null;
  const done = task.repeat ? occurrenceDone(task, day) : !!task.done;
  const li = el("li", `face${done ? " done" : ""}`);
  li.dataset.task = task.id;
  li.style.borderLeftColor = accent(task);
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.checked = done;
  cb.dataset.act = "done";
  cb.title = task.repeat && day ? `Done on ${day}` : "Done";
  if (task.repeat && day) cb.dataset.day = day;
  const title = el("button", "face-title");
  title.type = "button";
  title.dataset.act = "edit";
  caseTitle(title, task.title);
  const meta = el("span", "face-meta");
  const tags = (task.categories || []).filter((tag) => tag.toLowerCase() !== "repeat");
  li.dataset.tags = skinTags(task);
  li.dataset.pri = task.priority || "none";
  for (const name of tags.slice(0, 3)) {
    const pill = el("span", "pill");
    pill.textContent = name;
    pill.style.background = tintOf(tagColor(name));
    pill.style.borderColor = tagColor(name);
    meta.append(pill);
  }
  if (tags.length > 3) {
    const more = el("span", "pill more");
    more.textContent = `+${tags.length - 3}`;
    meta.append(more);
  }
  if (wearsRepeat(task)) {
    const wheel = el("span", "wheel");
    wheel.title = "Repeats";
    wheel.textContent = "↻";
    meta.append(wheel);
  }
  if (task.priority && task.priority !== "none") {
    const pri = el("span", `pri-word pri-${task.priority}`);
    pri.textContent = task.priority;
    meta.append(pri);
  }
  const stampDay = (opts && opts.showDate) ? (occurDay || task.date) : (!occurDay ? task.date : "");
  const when = stampDay ? shortDate(stampDay) : "";
  if (when) {
    const stamp = el("span", "face-date");
    stamp.textContent = when;
    meta.append(stamp);
  }
  li.append(cb, title, meta);
  return li;
}

function startOfWeek(day) {
  const d = parseISO(day);
  const weekday = d.getDay();
  const diff = weekday === 0 ? -6 : 1 - weekday;
  d.setDate(d.getDate() + diff);
  return d;
}

function monthCells(day) {
  const d = parseISO(day);
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const pad = (first.getDay() + 6) % 7;
  const count = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const cells = [];
  for (let i = 0; i < pad; i++) cells.push(null);
  for (let n = 1; n <= count; n++) {
    cells.push(iso(new Date(d.getFullYear(), d.getMonth(), n)));
  }
  while (cells.length % 7) cells.push(null);
  return cells;
}

function formatLong(day) {
  return parseISO(day).toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function shift(dir) {
  const d = parseISO(cursor);
  if (view === "week") d.setDate(d.getDate() + 7 * dir);
  else if (view === "month" || view === "trackers") d.setMonth(d.getMonth() + dir);
  else if (view === "year") d.setFullYear(d.getFullYear() + dir);
  else d.setDate(d.getDate() + dir);
  cursor = iso(d);
  render();
}

function whenText() {
  const d = parseISO(cursor);
  if (view === "week") {
    const start = startOfWeek(cursor);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    const a = `${MONTHS[start.getMonth()].slice(0, 3)} ${start.getDate()}`;
    const b = start.getMonth() === end.getMonth() ? String(end.getDate()) : `${MONTHS[end.getMonth()].slice(0, 3)} ${end.getDate()}`;
    return `${a} – ${b}, ${end.getFullYear()}`;
  }
  if (view === "month" || view === "trackers") {
    return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }
  if (view === "year") return String(d.getFullYear());
  return formatLong(cursor);
}

async function load() {
  status("Opening");
  const r = await fetch("/api/book");
  if (!r.ok) {
    status("Book missing");
    return;
  }
  book = await r.json();
  if (!book.lists.some((l) => l.id === listId)) listId = book.lists[0].id;
  status("");
  render();
}

/* SAVE_FIX 20261015: a failed or dropped save is never silent. It marks the page unsaved,
   retries, and warns before the window reloads with changes still pending. */
async function persist() {
  const gen = editGen;
  const snapshot = JSON.parse(JSON.stringify(book));
  let r = null;
  try {
    r = await fetch("/api/book", {
      method: "PUT",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(snapshot),
    });
  } catch (e) {
    r = null;
  }
  if (!r || !r.ok) {
    saveFailed();
    return false;
  }
  const doc = await r.json();
  if (gen === editGen) {
    book = doc;
    dirty = false;
    document.body.classList.remove("unsaved");
  }
  status(dirty ? "Saving" : "Saved");
  return true;
}

function saveFailed() {
  dirty = true;
  document.body.classList.add("unsaved");
  status("Not saved · retrying");
  clearTimeout(retryT);
  retryT = setTimeout(() => { persist(); }, 2000);
}

function touch() {
  editGen += 1;
  dirty = true;
  clearTimeout(timer);
  timer = setTimeout(() => { persist(); }, 250);
}

async function commit() {
  clearTimeout(timer);
  editGen += 1;
  dirty = true;
  await persist();
  render();
}

/* skinunify: every ABUJO class also gets its abj- twin (state words such as done / on /
   today and is-* stay bare). app.css and skin files style the abj- names; the bare names stay
   for skin files that have not moved yet (POCKET_WWW). */
const ABJ_KEEP = new Set(["done", "on", "today", "more", "wide", "blank", "lite", "unsaved", "in-week", "weekend", "danger", "small", "close", "deck-host-integrated"]);
function abjClass(list) {
  const out = [];
  for (const c of String(list || "").split(/\s+/)) {
    if (!c) continue;
    out.push(c);
    if (!(ABJ_KEEP.has(c) || /^(is-|abj-|cp|dh-)/.test(c) || /-swatch$/.test(c) || c.startsWith("chip-color"))) out.push(c === "mark" ? "abj-trk-mark" : `abj-${c}`);
  }
  return out.join(" ");
}

function el(tag, className) {
  const n = document.createElement(tag);
  if (className) n.className = abjClass(className);
  return n;
}

function option(value, label, selected) {
  const n = document.createElement("option");
  n.value = value;
  n.textContent = label;
  if (selected) n.selected = true;
  return n;
}

function listSelect(selected) {
  const sel = document.createElement("select");
  sel.dataset.field = "list_id";
  for (const list of book.lists) {
    sel.append(option(list.id, list.name, list.id === selected));
  }
  return sel;
}

function prioritySelect(selected) {
  const sel = document.createElement("select");
  sel.dataset.field = "priority";
  for (const p of PRIORITIES) {
    sel.append(option(p, p, p === selected));
  }
  return sel;
}

function repeatSelect(task) {
  const sel = document.createElement("select");
  sel.dataset.field = "repeat-every";
  sel.title = "Repeat rule, stored on the task";
  const current = (task.repeat && task.repeat.every) || "";
  sel.append(option("", "once", current === ""));
  for (const [value, label] of REPEAT_EVERY) {
    sel.append(option(value, label, current === value));
  }
  return sel;
}

function field(label, node, wide) {
  const w = el("label", "fld" + (wide ? " wide" : ""));
  const s = el("span", "fld-label");
  s.textContent = label;
  w.append(s, node);
  return w;
}

function sizeBriefing(node) {
  const filled = !!(node.value || "").trim();
  node.classList.toggle("is-filled", filled);
  node.style.height = "auto";
  const floor = filled ? 136 : 44;
  node.style.height = `${Math.max(node.scrollHeight, floor)}px`;
}

/* Edit panel: same fields and data-* hooks as the old inline row, laid out as a side drawer. */
function taskRow(task, occurDay, manage) {
  const day = task.repeat ? (occurDay || task.date) : null;
  const done = task.repeat ? occurrenceDone(task, day) : !!task.done;
  const wrap = el("div", "drawer-wrap");
  wrap.dataset.task = task.id;
  const scrim = el("button", "drawer-scrim");
  scrim.type = "button";
  scrim.dataset.act = "edit";
  scrim.setAttribute("aria-label", "Close");
  const li = el("aside", `drawer pri-${task.priority}${done ? " done" : ""}`);
  li.setAttribute("aria-label", "Edit task");
  li.style.setProperty("--abj-accent", accent(task));
  const head = el("header", "drawer-head");
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.checked = done;
  cb.dataset.act = "done";
  cb.title = task.repeat && day ? `Done on ${day}` : "Done";
  if (task.repeat && day) cb.dataset.day = day;
  const kicker = el("p", "kicker");
  kicker.textContent = task.repeat && day ? `Edit task · ${shortDate(day)}` : "Edit task";
  const x = el("button", "drawer-x");
  x.type = "button";
  x.dataset.act = "edit";
  x.setAttribute("aria-label", "Close");
  x.textContent = "×";
  head.append(cb, kicker, x);
  const title = document.createElement("input");
  title.className = abjClass("drawer-title");
  title.dataset.field = "title";
  title.value = task.title;
  title.maxLength = 200;
  const date = document.createElement("input");
  date.type = "date";
  date.dataset.field = "date";
  date.value = task.date || "";
  const cats = document.createElement("input");
  cats.dataset.field = "categories";
  cats.value = (task.categories || []).join(", ");
  cats.placeholder = "comma, separated";
  const grid = el("div", "fld-grid");
  grid.append(
    field("List", listSelect(task.list_id)),
    field("Date", date),
    field("Priority", prioritySelect(task.priority)),
    field("Categories", cats, true),
  );
  if (manage) {
    grid.append(field("Repeat", repeatSelect(task)));
    if (task.repeat) {
      const interval = document.createElement("input");
      interval.type = "number";
      interval.min = "1";
      interval.max = "99";
      interval.className = abjClass("interval");
      interval.dataset.field = "repeat-interval";
      interval.value = String(task.repeat.interval || 1);
      interval.title = "Every N";
      const until = document.createElement("input");
      until.type = "date";
      until.dataset.field = "repeat-until";
      until.value = task.repeat.until || "";
      until.title = "Repeat until";
      grid.append(field("Every", interval), field("Until", until));
    }
  }
  const foot = el("footer", "drawer-foot");
  const del = el("button", "ghost danger");
  del.type = "button";
  del.dataset.act = "delete-task";
  del.textContent = "Delete";
  const close = el("button", "solid");
  close.type = "button";
  close.dataset.act = "edit";
  close.textContent = "Close";
  foot.append(del, close);
  const briefing = document.createElement("textarea");
  briefing.className = abjClass("briefing" + ((task.briefing || "").trim() ? " is-filled" : ""));
  briefing.dataset.field = "briefing";
  briefing.value = task.briefing || "";
  briefing.maxLength = 4000;
  briefing.rows = (task.briefing || "").trim() ? 8 : 2;
  briefing.placeholder = "Add a briefing";
  briefing.setAttribute("aria-label", "Briefing");
  briefing.spellcheck = true;
  const briefField = field("Briefing", briefing, true);
  briefField.className = abjClass("fld wide briefing-field");
  li.append(head, title, tagMarks(task), grid, briefField, foot);
  wrap.append(scrim, li);
  queueMicrotask(() => sizeBriefing(briefing));
  return wrap;
}

function taskList(tasks, occurDay, manage, showDate) {
  const ul = document.createElement("ul");
  ul.className = abjClass("tasks");
  for (const item of tasks) {
    const task = item && item.task ? item.task : item;
    const day = item && item.task ? item.occurDay : occurDay;
    const face = taskFace(task, day, { showDate: !!showDate });
    if (openId === task.id) {
      face.classList.add("is-open");
      openCtx = { day, manage };
    }
    ul.append(face);
  }
  return ul;
}

function addSideButton(opts) {
  const b = el("button", "add-side");
  b.type = "button";
  b.dataset.act = "open-composer";
  b.dataset.listId = opts.listId || "";
  b.dataset.date = opts.date || cursor;
  b.dataset.categories = opts.categories || "";
  b.title = "Add a task";
  b.setAttribute("aria-label", "Add a task");
  const plus = el("span", "plus");
  plus.textContent = "+";
  const lab = el("span", "add-side-label");
  lab.textContent = "Add";
  b.append(plus, lab);
  return b;
}

function withSideAdd(inner, opts) {
  const shell = el("div", "stage-with-add");
  const main = el("div", "stage-main");
  main.append(inner);
  shell.append(main, addSideButton(opts));
  return shell;
}

function composerModal() {
  const opts = composerOpts || {};
  const wrap = el("div", "composer-modal");
  const scrim = el("button", "drawer-scrim");
  scrim.type = "button";
  scrim.dataset.act = "close-composer";
  scrim.setAttribute("aria-label", "Close");
  const form = el("form", "composer");
  form.id = "composer";
  form.setAttribute("role", "dialog");
  form.setAttribute("aria-modal", "true");
  form.setAttribute("aria-label", "Add a task");
  const kicker = el("p", "kicker");
  kicker.textContent = "New task";
  const title = document.createElement("input");
  title.name = "title";
  title.placeholder = "What needs doing?";
  title.maxLength = 200;
  title.required = true;
  title.className = abjClass("composer-title");
  title.setAttribute("aria-label", "Task");
  const lists = document.createElement("select");
  lists.name = "list_id";
  lists.setAttribute("aria-label", "List");
  const preferred = opts.listId || listId;
  for (const list of book.lists) {
    lists.append(option(list.id, list.name, list.id === preferred));
  }
  const date = document.createElement("input");
  date.type = "date";
  date.name = "date";
  date.value = opts.date || cursor;
  date.setAttribute("aria-label", "Date");
  const pri = document.createElement("select");
  pri.name = "priority";
  pri.setAttribute("aria-label", "Priority");
  for (const p of PRIORITIES) pri.append(option(p, p, p === "none"));
  const cats = document.createElement("input");
  cats.name = "categories";
  cats.placeholder = "comma, separated";
  cats.value = opts.categories || "";
  cats.setAttribute("aria-label", "Categories");
  const repeat = document.createElement("select");
  repeat.name = "repeat";
  repeat.title = "Repeat rule";
  repeat.setAttribute("aria-label", "Repeat");
  repeat.append(option("", "once", true));
  for (const [value, label] of REPEAT_EVERY) repeat.append(option(value, label, false));
  const grid = el("div", "fld-grid");
  grid.append(
    field("List", lists),
    field("Date", date),
    field("Priority", pri),
    field("Repeat", repeat),
    field("Categories", cats, true),
  );
  const foot = el("div", "composer-foot");
  const cancel = el("button", "ghost");
  cancel.type = "button";
  cancel.dataset.act = "close-composer";
  cancel.textContent = "Cancel";
  const add = el("button", "solid");
  add.type = "submit";
  add.textContent = "Add";
  foot.append(cancel, add);
  form.append(kicker, title, grid, foot);
  wrap.append(scrim, form);
  return wrap;
}

function trackerMiniBoxes(day) {
  const wrap = el("div", "track-minis");
  const month = day.slice(0, 7);
  const mine = book.trackers.filter((t) => t.month === month);
  if (!mine.length) {
    const box = el("section", "box track-mini");
    box.append(boxLabel("Trackers", WASH[1]));
    const p = el("p", "box-note");
    p.textContent = "no trackers this month";
    box.append(p);
    wrap.append(box);
    return wrap;
  }
  const days = weekDays();
  for (const tr of mine) {
    const box = el("section", "box track-mini");
    box.dataset.tracker = tr.id;
    const head = el("div", "track-mini-head");
    const nm = el("p", "track-mini-name");
    nm.textContent = tr.name;
    nm.title = tr.goal || tr.name;
    const marks = tr.marks || [];
    const count = el("p", "track-mini-count");
    count.textContent = String(marks.length);
    if (tr.goal) count.title = tr.goal;
    head.append(nm, count);
    box.append(head);
    const row = el("div", "track-mini-week");
    for (const d of days) {
      if (!d.startsWith(month)) {
        row.append(el("span", "hb-cell"));
        continue;
      }
      const on = marks.includes(d);
      const viewed = d === day;
      const b = el("button", "hb-cell hb-dot" + (on ? " on" : "") + (viewed ? " is-viewed" : "") + (d === todayISO() ? " is-today" : ""));
      b.type = "button";
      b.dataset.act = "toggle-mark";
      b.dataset.day = d;
      b.title = `${tr.name} · ${shortDate(d)}`;
      b.setAttribute("aria-label", `${tr.name} ${shortDate(d)}${on ? ", logged" : ""}`);
      row.append(b);
    }
    box.append(row);
    wrap.append(box);
  }
  return wrap;
}

function emptyNote(text) {
  const p = el("p", "empty");
  p.textContent = text;
  return p;
}

function weekdayRow() {
  const row = el("div", "week");
  for (const name of WD) {
    const h = el("div", "wd");
    h.textContent = name;
    row.append(h);
  }
  return row;
}

const WASH = [1, 2, 3, 4, 5, 6, 7].map((i) => `var(--abj-wash-${i})`); // skinunify: tokens in app.css
const WD_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function wdIndex(day) {
  return (parseISO(day).getDay() + 6) % 7;
}

/* Mini month calendar (bujo corner). Days jump to the Day page; the cursor week is banded. */
function miniCal(day) {
  const box = el("div", "minical");
  const d = parseISO(day);
  const head = el("div", "mc-row mc-head");
  for (const w of "MTWTFSS") {
    const c = el("span");
    c.textContent = w;
    head.append(c);
  }
  box.append(head);
  const wk0 = iso(startOfWeek(cursor));
  const wk = new Set();
  for (let i = 0; i < 7; i++) {
    const x = parseISO(wk0);
    x.setDate(x.getDate() + i);
    wk.add(iso(x));
  }
  const cells = monthCells(day);
  for (let r = 0; r < cells.length; r += 7) {
    const row = el("div", "mc-row");
    for (const c of cells.slice(r, r + 7)) {
      if (!c) {
        row.append(el("span"));
        continue;
      }
      const b = el("button", "mc-day" + (c === todayISO() ? " is-today" : "") + (wk.has(c) ? " in-week" : "") + (c === cursor ? " is-cursor" : ""));
      b.type = "button";
      b.dataset.gotoDay = c;
      b.textContent = String(parseISO(c).getDate());
      row.append(b);
    }
    box.append(row);
  }
  return box;
}

function lite(task, day) {
  const li = taskFace(task, day);
  li.classList.add("lite");
  if (openId === task.id) {
    li.classList.add("is-open");
    openCtx = { day, manage: false };
  }
  return li;
}

function lines(tasks, day, cap) {
  const ul = el("ul", "lines");
  const show = cap ? tasks.slice(0, cap) : tasks;
  for (const task of show) ul.append(lite(task, day));
  if (cap && tasks.length > cap) {
    const more = el("li", "line-more");
    if (day) {
      const b = el("button", "day-jump");
      b.type = "button";
      b.dataset.gotoDay = day;
      b.textContent = `+ ${tasks.length - cap} more`;
      more.append(b);
    } else {
      more.textContent = `+ ${tasks.length - cap} more in Lists`;
    }
    ul.append(more);
  }
  return ul;
}

function boxLabel(text, wash) {
  const h = el("h3", "box-label");
  const s = el("span", "label-text");
  s.textContent = text;
  if (wash) s.style.setProperty("--abj-wash", wash);
  h.append(s);
  return h;
}

function dayBox(day, cls) {
  const i = wdIndex(day);
  const box = el("section", "box daybox" + (cls ? " " + cls : "") + (day === todayISO() ? " is-today" : ""));
  const head = el("header", "daybox-head");
  const jump = el("button", "day-jump");
  jump.type = "button";
  jump.dataset.gotoDay = day;
  const lab = el("span", "label-text");
  lab.textContent = WD[i];
  lab.style.setProperty("--abj-wash", WASH[i]);
  const num = el("span", "daynum");
  num.textContent = String(parseISO(day).getDate());
  jump.append(lab, num);
  head.append(jump);
  box.append(head);
  const tasks = tasksOnDate(day);
  box.append(tasks.length ? lines(tasks, day) : el("div", "box-blank"));
  return box;
}

function weekDays() {
  const start = startOfWeek(cursor);
  const out = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    out.push(iso(d));
  }
  return out;
}

function weekNo(day) {
  const d = parseISO(day);
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const n = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - n);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - y0) / 86400000 + 1) / 7);
}

function titleBlock(big, sub, day) {
  const box = el("div", "title-block");
  const left = el("div", "title-words");
  const h = el("p", "script-title");
  h.textContent = big;
  const s = el("p", "title-sub");
  s.textContent = sub;
  left.append(h, s);
  box.append(left, miniCal(day));
  return box;
}

function habitsBox(days) {
  const box = el("section", "box habits");
  box.append(boxLabel("Trackers", WASH[1]));
  const month = cursor.slice(0, 7);
  const mine = book.trackers.filter((t) => t.month === month);
  if (!mine.length) {
    const p = el("p", "box-note");
    p.textContent = "no trackers this month";
    box.append(p);
    return box;
  }
  const head = el("div", "hb-row hb-head");
  head.append(el("span", "hb-name"));
  for (const d of days) {
    const c = el("span", "hb-cell");
    c.textContent = WD[wdIndex(d)].charAt(0);
    head.append(c);
  }
  box.append(head);
  for (const tr of mine) {
    const row = el("div", "hb-row");
    row.dataset.tracker = tr.id;
    const nm = el("span", "hb-name");
    nm.textContent = tr.name;
    nm.title = tr.goal || tr.name;
    row.append(nm);
    for (const d of days) {
      if (!d.startsWith(month)) {
        row.append(el("span", "hb-cell"));
        continue;
      }
      const on = (tr.marks || []).includes(d);
      const b = el("button", "hb-cell hb-dot" + (on ? " on" : "") + (d === todayISO() ? " is-today" : ""));
      b.type = "button";
      b.dataset.act = "toggle-mark";
      b.dataset.day = d;
      b.title = `${tr.name} · ${shortDate(d)}`;
      row.append(b);
    }
    box.append(row);
  }
  return box;
}

function renderDay() {
  const frag = document.createDocumentFragment();
  const d = parseISO(cursor);
  const tasks = tasksOnDate(cursor);
  const doneCount = tasks.filter((t) => occurrenceDone(t, cursor)).length;
  const spread = el("div", "bujo spread-day");
  const left = el("div", "page page-left");
  left.append(titleBlock(
    WD_LONG[wdIndex(cursor)],
    `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}` + (cursor === todayISO() ? "  ·  today" : ""),
    cursor,
  ));
  const tally = el("section", "box tally");
  tally.append(boxLabel("Done", WASH[1]));
  const big = el("p", "tally-num");
  big.textContent = tasks.length ? `${doneCount} / ${tasks.length}` : "—";
  tally.append(big);
  if (tasks.length) {
    const dots = el("p", "tally-dots");
    dots.textContent = "●".repeat(doneCount) + "○".repeat(tasks.length - doneCount);
    tally.append(dots);
  }
  left.append(tally);
  left.append(trackerMiniBoxes(cursor));
  const caseCard = caseOfDayCard(cursor);
  if (caseCard) left.append(caseCard);
  const right = el("div", "page page-right");
  if (!tasks.length) {
    const b = el("section", "box");
    b.append(boxLabel(book.lists[0].name, WASH[0]));
    const p = el("p", "box-note");
    p.textContent = "a clear page. nothing filed on this day.";
    b.append(p);
    right.append(b);
  }
  let k = 0;
  for (const list of book.lists) {
    const mine = tasks.filter((t) => t.list_id === list.id);
    if (!mine.length) continue;
    const b = el("section", "box");
    b.append(boxLabel(`${list.name}  ·  ${mine.length}`, WASH[k++ % WASH.length]));
    b.append(lines(mine, cursor));
    right.append(b);
  }
  spread.append(left, right);
  frag.append(withSideAdd(spread, { listId: "today", date: cursor }));
  return frag;
}

function renderWeek() {
  const frag = document.createDocumentFragment();
  const days = weekDays();
  const s = parseISO(days[0]);
  const e = parseISO(days[6]);
  const spread = el("div", "bujo spread-week");
  const left = el("div", "page page-left");
  const right = el("div", "page page-right");
  const range = s.getMonth() === e.getMonth()
    ? `${MONTHS[s.getMonth()].slice(0, 3)} ${s.getDate()} – ${e.getDate()}`
    : `${MONTHS[s.getMonth()].slice(0, 3)} ${s.getDate()} – ${MONTHS[e.getMonth()].slice(0, 3)} ${e.getDate()}`;
  left.append(titleBlock(MONTHS[parseISO(cursor).getMonth()], `week ${weekNo(days[0])}  ·  ${range}`, cursor));

  const pri = el("section", "box pri-box");
  pri.append(boxLabel("Priorities", WASH[0]));
  const seen = new Set();
  const top = [];
  for (const day of days) {
    for (const t of tasksOnDate(day)) {
      if (t.priority !== "high" || seen.has(t.id) || occurrenceDone(t, day)) continue;
      seen.add(t.id);
      top.push([t, day]);
    }
  }
  if (top.length) {
    const ul = el("ul", "lines");
    for (const [t, day] of top.slice(0, 6)) ul.append(lite(t, day));
    pri.append(ul);
  } else {
    const p = el("p", "box-note");
    p.textContent = "nothing high this week";
    pri.append(p);
  }

  const lg = el("div", "box-grid");
  lg.append(dayBox(days[0]), dayBox(days[1]), dayBox(days[2]), pri);
  left.append(lg);

  const todo = el("section", "box todo-box");
  todo.append(boxLabel("To do", WASH[3]));
  const undated = sortTasks(book.tasks.filter((t) => !t.date && !t.repeat && !t.done));
  if (undated.length) todo.append(lines(undated, null, 8));
  else {
    const p = el("p", "box-note");
    p.textContent = "no undated tasks";
    todo.append(p);
  }

  const wk = el("section", "box daybox weekend" + (days.slice(5).includes(todayISO()) ? " is-today" : ""));
  const wh = el("header", "daybox-head");
  const wl = el("span", "label-text");
  wl.textContent = "Weekend";
  wl.style.setProperty("--abj-wash", WASH[4]);
  wh.append(wl);
  wk.append(wh);
  for (const day of days.slice(5)) {
    const half = el("div", "wk-half" + (day === todayISO() ? " is-today" : ""));
    const j = el("button", "day-jump wk-day");
    j.type = "button";
    j.dataset.gotoDay = day;
    const a = el("span", "wk-wd");
    a.textContent = WD[wdIndex(day)];
    const n = el("span", "daynum");
    n.textContent = String(parseISO(day).getDate());
    j.append(a, n);
    half.append(j);
    const ts = tasksOnDate(day);
    half.append(ts.length ? lines(ts, day) : el("div", "box-blank small"));
    wk.append(half);
  }

  const rg = el("div", "box-grid");
  rg.append(dayBox(days[3]), dayBox(days[4]), wk, todo);
  right.append(rg, habitsBox(days));
  spread.append(left, right);
  frag.append(spread);
  return frag;
}

function renderMonth() {
  const frag = document.createDocumentFragment();
  const d = parseISO(cursor);
  const wrap = el("div", "bujo page month-page");
  const head = el("div", "month-head");
  const h = el("p", "script-title");
  h.textContent = MONTHS[d.getMonth()];
  const y = el("p", "title-sub");
  y.textContent = String(d.getFullYear());
  head.append(h, y);
  wrap.append(head);
  const wdr = el("div", "week month-wd");
  WD.forEach((name, i) => {
    const c = el("div", "wd");
    const s = el("span", "label-text");
    s.textContent = name;
    if (i >= 5) s.style.setProperty("--abj-wash", WASH[4]);
    c.append(s);
    wdr.append(c);
  });
  wrap.append(wdr);
  const grid = el("div", "cal");
  for (const day of monthCells(cursor)) {
    const cell = el("div", "cell");
    if (!day) {
      cell.classList.add("blank");
      grid.append(cell);
      continue;
    }
    if (day === todayISO()) cell.classList.add("today");
    const btn = el("button", "day-jump num");
    btn.type = "button";
    btn.dataset.gotoDay = day;
    btn.textContent = String(parseISO(day).getDate());
    cell.append(btn);
    const tasks = tasksOnDate(day);
    const ul = el("ul", "mlines");
    for (const task of tasks.slice(0, 3)) {
      const li = el("li", "mline" + (occurrenceDone(task, day) ? " done" : ""));
      li.dataset.tags = skinTags(task);
      const b = el("i", "bullet");
      b.style.borderColor = accent(task);
      li.append(b, document.createTextNode(task.title));
      ul.append(li);
    }
    cell.append(ul);
    if (tasks.length > 3) {
      const more = el("p", "more-count");
      more.textContent = `+${tasks.length - 3}`;
      cell.append(more);
    }
    grid.append(cell);
  }
  wrap.append(grid);
  frag.append(wrap);
  return frag;
}

function renderYear() {
  const year = parseISO(cursor).getFullYear();
  const grid = el("div", "year");
  for (let m = 1; m <= 12; m++) {
    const key = `${year}-${String(m).padStart(2, "0")}`;
    const stats = monthStats(key);
    const card = el("button", "month-card");
    card.type = "button";
    card.dataset.gotoMonth = `${key}-01`;
    const name = document.createElement("strong");
    name.textContent = MONTHS[m - 1];
    const counts = document.createElement("span");
    counts.textContent = `${stats.open} open · ${stats.done} done`;
    const dots = el("span", "tag-marks");
    for (const tag of stats.tags.slice(0, 8)) {
      const dot = el("i", "dot");
      dot.title = tag;
      dot.style.background = tagColor(tag);
      dots.append(dot);
    }
    card.append(name, counts, dots);
    grid.append(card);
  }
  return grid;
}

function renderLists() {
  const frag = document.createDocumentFragment();
  const picks = el("div", "list-picks");
  for (const list of book.lists) {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.pickList = list.id;
    b.setAttribute("aria-pressed", list.id === listId ? "true" : "false");
    const n = book.tasks.filter((t) => t.list_id === list.id).length;
    b.textContent = `${list.name} · ${list.scope} · ${n}`;
    picks.append(b);
  }
  frag.append(picks);
  const list = listById(listId);
  listId = list.id;
  const tools = el("div", "list-tools");
  tools.dataset.list = list.id;
  const name = document.createElement("input");
  name.dataset.field = "list-name";
  name.value = list.name;
  name.maxLength = 64;
  const scope = document.createElement("select");
  scope.dataset.field = "list-scope";
  scope.append(option("global", "global", list.scope === "global"));
  scope.append(option("daily", "daily", list.scope === "daily"));
  const del = el("button", "ghost");
  del.type = "button";
  del.dataset.act = "delete-list";
  del.textContent = "Delete list";
  tools.append(name, scope, del);
  frag.append(tools);

  const add = el("form", "row-form");
  add.id = "add-list";
  const addName = document.createElement("input");
  addName.name = "name";
  addName.placeholder = "New list";
  addName.maxLength = 64;
  addName.required = true;
  const addScope = document.createElement("select");
  addScope.name = "scope";
  addScope.append(option("global", "global", true));
  addScope.append(option("daily", "daily", false));
  const addBtn = document.createElement("button");
  addBtn.type = "submit";
  addBtn.textContent = "Add list";
  add.append(addName, addScope, addBtn);
  frag.append(add);

  const mine = book.tasks.filter((t) => t.list_id === list.id);
  if (list.scope === "global") {
    const shown = sortCollapsed(collapseRepeats(mine, todayISO()));
    frag.append(shown.length ? taskList(shown, null, true, true) : emptyNote("This list is empty."));
  } else {
    const dated = sortTasks(mine.filter((t) => occursOn(t, cursor)), cursor);
    const undated = sortTasks(mine.filter((t) => !t.date && !t.repeat));
    const h = document.createElement("h2");
    h.textContent = formatLong(cursor);
    frag.append(h);
    frag.append(dated.length ? taskList(dated, cursor, true, true) : emptyNote("Nothing on this list for this day."));
    if (undated.length) {
      const uh = document.createElement("h2");
      uh.textContent = "No date";
      frag.append(uh, taskList(undated, null, true, true));
    }
  }
  const inner = document.createDocumentFragment();
  while (frag.firstChild) inner.append(frag.firstChild);
  frag.append(withSideAdd(inner, { listId: list.id, date: cursor }));
  return frag;
}

function allCategories() {
  const set = new Set();
  for (const task of book.tasks) {
    for (const tag of task.categories || []) set.add(tag);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
}

function renderCategories() {
  const frag = document.createDocumentFragment();
  const tags = allCategories();
  if (!tags.length) frag.append(emptyNote("No categories yet. Add some on a task."));
  const chips = el("div", "chips");
  for (const tag of tags) {
    const pair = el("span", "chip-pair");
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.pickCat = tag;
    b.setAttribute("aria-pressed", tag === category ? "true" : "false");
    if (tag.toLowerCase() === "repeat") {
      const wheel = el("span", "wheel");
      wheel.textContent = "↻ ";
      b.append(wheel);
    } else {
      b.style.boxShadow = `inset var(--abj-tag-strip) 0 0 ${tagColor(tag)}`;
    }
    b.append(document.createTextNode(tag));
    const color = document.createElement("input");
    color.type = "color";
    color.className = abjClass("chip-color-value cp-native-color");
    color.dataset.tagColor = tag;
    color.value = hexOf(tagColor(tag));
    color.title = `Color for ${tag}`;
    const swatch = document.createElement("button");
    swatch.type = "button";
    swatch.className = abjClass("chip-color");
    swatch.title = `Color for ${tag}`;
    swatch.setAttribute("aria-haspopup", "dialog");
    swatch.setAttribute("aria-label", `Color for ${tag}`);
    pair.append(b, swatch, color);
    if (window.ColorPick) {
      ColorPick.wireInput(swatch, color, { fallback: hexOf(tagColor(tag)), commit: "change", commitWait: 400 });
    }
    chips.append(pair);
  }
  frag.append(chips);
  const filtered = category
    ? book.tasks.filter((t) => (t.categories || []).includes(category))
    : book.tasks.filter((t) => (t.categories || []).length);
  const shown = sortCollapsed(collapseRepeats(filtered, todayISO()));
  if (!shown.length) {
    frag.append(emptyNote(category ? "No tasks with this category." : "Tasks with a category show up here."));
  } else {
    frag.append(taskList(shown, null, true, true));
  }
  const inner = document.createDocumentFragment();
  while (frag.firstChild) inner.append(frag.firstChild);
  frag.append(withSideAdd(inner, { listId, date: cursor, categories: category }));
  return frag;
}

function renderTrackers() {
  const frag = document.createDocumentFragment();
  const month = cursor.slice(0, 7);
  const form = el("form", "row-form");
  form.id = "add-tracker";
  const name = document.createElement("input");
  name.name = "name";
  name.placeholder = "Goal name";
  name.maxLength = 64;
  name.required = true;
  const goal = document.createElement("input");
  goal.name = "goal";
  goal.placeholder = "What done looks like";
  goal.maxLength = 240;
  const btn = document.createElement("button");
  btn.type = "submit";
  btn.textContent = "Add tracker";
  form.append(name, goal, btn);
  frag.append(form);

  const mine = book.trackers.filter((t) => t.month === month);
  if (!mine.length) frag.append(emptyNote("No tracker for this month."));
  for (const tracker of mine) {
    const card = el("section", "tracker");
    card.dataset.tracker = tracker.id;
    const head = el("div", "tracker-head");
    const nm = document.createElement("input");
    nm.dataset.field = "tracker-name";
    nm.value = tracker.name;
    nm.maxLength = 64;
    const gl = document.createElement("input");
    gl.dataset.field = "tracker-goal";
    gl.value = tracker.goal || "";
    gl.placeholder = "Goal";
    gl.maxLength = 240;
    const del = el("button", "ghost");
    del.type = "button";
    del.dataset.act = "delete-tracker";
    del.textContent = "Delete";
    head.append(nm, gl, del);
    card.append(head);
    card.append(weekdayRow());
    const grid = el("div", "marks");
    for (const day of monthCells(cursor)) {
      if (!day) {
        const blank = document.createElement("button");
        blank.type = "button";
        blank.className = abjClass("mark");
        blank.disabled = true;
        grid.append(blank);
        continue;
      }
      const on = (tracker.marks || []).includes(day);
      const mark = document.createElement("button");
      mark.type = "button";
      mark.className = abjClass("mark" + (on ? " on" : "") + (day === todayISO() ? " today" : ""));
      mark.dataset.act = "toggle-mark";
      mark.dataset.day = day;
      const num = el("div", "num");
      num.textContent = String(parseISO(day).getDate());
      mark.append(num);
      grid.append(mark);
    }
    card.append(grid);
    frag.append(card);
  }
  return frag;
}

function render() {
  if (!book) return;
  for (const button of document.querySelectorAll("#views button")) {
    if (button.dataset.view === view) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
  whenLabel.textContent = whenText();
  stage.replaceChildren();
  openCtx = { day: null, manage: false };
  const body = {
    day: renderDay,
    week: renderWeek,
    month: renderMonth,
    year: renderYear,
    lists: renderLists,
    categories: renderCategories,
    trackers: renderTrackers,
  }[view]();
  stage.append(body);
  document.body.dataset.view = view;
  const open = openId && book.tasks.find((t) => t.id === openId);
  if (open) {
    stage.append(taskRow(open, openCtx.day, openCtx.manage));
  } else {
    openId = "";
  }
  if (composerOpen && !open) {
    stage.append(composerModal());
    const t = stage.querySelector(".composer-modal .composer-title");
    if (t) t.focus();
  } else if (!open) {
    composerOpen = false;
  }
}

function taskFrom(node) {
  const id = node.closest("[data-task]")?.dataset.task;
  return book.tasks.find((t) => t.id === id) || null;
}

function applyField(task, field, value) {
  if (field === "title") task.title = value;
  else if (field === "date") {
    task.date = value || null;
    if (!task.date) task.repeat = null;
  } else if (field === "categories") task.categories = splitTags(value);
  else if (field === "briefing") {
    const text = String(value || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    if (text.trim()) task.briefing = text.slice(0, 4000);
    else delete task.briefing;
  } else if (field === "repeat-interval" && task.repeat) {
    task.repeat.interval = Math.max(1, Math.min(99, parseInt(value, 10) || 1));
  } else if (field === "repeat-until" && task.repeat) task.repeat.until = value || null;
  else if (field === "list_id") task.list_id = value;
  else if (field === "priority") task.priority = value;
}

stage.addEventListener("input", (event) => {
  const t = event.target;
  if (!(t instanceof HTMLElement) || !t.dataset.field) return;
  const field = t.dataset.field;
  if (field === "list-name" || field === "tracker-name" || field === "tracker-goal") {
    const listNode = t.closest("[data-list]");
    const trackerNode = t.closest("[data-tracker]");
    if (field === "list-name" && listNode) {
      const list = book.lists.find((l) => l.id === listNode.dataset.list);
      if (list) list.name = t.value;
    }
    if (trackerNode) {
      const tracker = book.trackers.find((tr) => tr.id === trackerNode.dataset.tracker);
      if (tracker && field === "tracker-name") tracker.name = t.value;
      if (tracker && field === "tracker-goal") tracker.goal = t.value;
    }
    touch();
    return;
  }
  const task = taskFrom(t);
  if (!task) return;
  applyField(task, field, t.value);
  if (field === "briefing" && t instanceof HTMLTextAreaElement) sizeBriefing(t);
  touch();
});

stage.addEventListener("change", (event) => {
  const t = event.target;
  if (!(t instanceof HTMLElement)) return;
  if (t.dataset.tagColor) {
    if (!book.tag_colors) book.tag_colors = {};
    book.tag_colors[t.dataset.tagColor] = t.value.toUpperCase();
    commit();
    return;
  }
  if (t.dataset.field === "repeat-every") {
    const task = taskFrom(t);
    if (!task) return;
    if (!t.value) {
      task.repeat = null;
    } else {
      if (!task.date) task.date = todayISO();
      const prev = task.repeat || {};
      task.repeat = {
        every: t.value,
        interval: prev.interval || 1,
        until: prev.until || null,
        done_on: prev.done_on || [],
      };
      if (!wearsRepeat(task)) task.categories = [...(task.categories || []), "repeat"];
    }
    commit();
    return;
  }
  if (t.dataset.field === "list-scope") {
    const listNode = t.closest("[data-list]");
    const list = book.lists.find((l) => l.id === listNode?.dataset.list);
    if (!list) return;
    list.scope = t.value === "daily" ? "daily" : "global";
    commit();
    return;
  }
  if (t.dataset.field === "list_id" || t.dataset.field === "priority") {
    const task = taskFrom(t);
    if (!task) return;
    applyField(task, t.dataset.field, t.value);
    commit();
  }
});

stage.addEventListener("click", (event) => {
  const t = event.target.closest("[data-goto-day], [data-goto-month], [data-pick-list], [data-pick-cat], [data-act]");
  if (!t) return;
  if (t.dataset.act === "done") {
    toggleDone(t);
    return;
  }
  if (t.dataset.gotoDay) {
    cursor = t.dataset.gotoDay;
    view = "day";
    render();
    return;
  }
  if (t.dataset.gotoMonth) {
    cursor = t.dataset.gotoMonth;
    view = "month";
    render();
    return;
  }
  if (t.dataset.pickList) {
    listId = t.dataset.pickList;
    render();
    return;
  }
  if (t.dataset.pickCat) {
    category = category === t.dataset.pickCat ? "" : t.dataset.pickCat;
    render();
    return;
  }
  if (t.dataset.act === "open-composer") {
    composerOpts = {
      listId: t.dataset.listId || listId,
      date: t.dataset.date || cursor,
      categories: t.dataset.categories || "",
    };
    openId = "";
    composerOpen = true;
    render();
    return;
  }
  if (t.dataset.act === "close-composer") {
    composerOpen = false;
    render();
    return;
  }
  if (t.dataset.act === "edit") {
    const task = taskFrom(t);
    if (!task) return;
    openId = openId === task.id ? "" : task.id;
    composerOpen = false;
    render();
    return;
  }
  if (t.dataset.act === "delete-task") {
    const task = taskFrom(t);
    if (!task) return;
    book.tasks = book.tasks.filter((item) => item.id !== task.id);
    if (openId === task.id) openId = "";
    commit();
    return;
  }
  if (t.dataset.act === "delete-list") {
    if (book.lists.length <= 1) return;
    const id = t.closest("[data-list]")?.dataset.list;
    const fallback = book.lists.find((l) => l.id !== id);
    if (!fallback) return;
    for (const task of book.tasks) {
      if (task.list_id === id) task.list_id = fallback.id;
    }
    book.lists = book.lists.filter((l) => l.id !== id);
    listId = fallback.id;
    commit();
    return;
  }
  if (t.dataset.act === "delete-tracker") {
    const id = t.closest("[data-tracker]")?.dataset.tracker;
    book.trackers = book.trackers.filter((tr) => tr.id !== id);
    commit();
    return;
  }
  if (t.dataset.act === "toggle-mark") {
    const id = t.closest("[data-tracker]")?.dataset.tracker;
    const tracker = book.trackers.find((tr) => tr.id === id);
    if (!tracker) return;
    const day = t.dataset.day;
    const marks = new Set(tracker.marks || []);
    if (marks.has(day)) marks.delete(day);
    else marks.add(day);
    tracker.marks = [...marks].sort();
    commit();
  }
});

function toggleDone(t) {
  const task = taskFrom(t);
  if (!task) return;
  const on = !!t.checked;
  if (task.repeat && t.dataset.day) {
    const marks = new Set(task.repeat.done_on || []);
    if (on) marks.add(t.dataset.day);
    else marks.delete(t.dataset.day);
    task.repeat.done_on = [...marks].sort();
  } else {
    task.done = on;
    task.done_on = on ? todayISO() : null;
    if (on && !task.date) task.date = task.done_on;
  }
  commit();
}

window.addEventListener("beforeunload", (event) => {
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = "";
});

stage.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  const data = new FormData(form);
  if (form.id === "composer") {
    const title = String(data.get("title") || "").trim();
    if (!title) return;
    const categories = splitTags(data.get("categories"));
    const every = String(data.get("repeat") || "");
    const date = String(data.get("date") || "") || null;
    const task = {
      id: nid(),
      title,
      list_id: String(data.get("list_id") || book.lists[0].id),
      date: every && !date ? todayISO() : date,
      priority: String(data.get("priority") || "none"),
      categories,
      done: false,
      done_on: null,
      created: todayISO(),
    };
    if (every && task.date) {
      task.repeat = { every, interval: 1, until: null, done_on: [] };
      if (!wearsRepeat(task)) task.categories.push("repeat");
    }
    book.tasks.push(task);
    composerOpen = false;
    commit();
    return;
  }
  if (form.id === "add-list") {
    const name = String(data.get("name") || "").trim();
    if (!name) return;
    const id = nid();
    book.lists.push({
      id,
      name,
      scope: data.get("scope") === "daily" ? "daily" : "global",
    });
    listId = id;
    commit();
    return;
  }
  if (form.id === "add-tracker") {
    const name = String(data.get("name") || "").trim();
    if (!name) return;
    book.trackers.push({
      id: nid(),
      name,
      goal: String(data.get("goal") || "").trim(),
      month: cursor.slice(0, 7),
      marks: [],
    });
    commit();
  }
});

document.getElementById("views").addEventListener("click", (event) => {
  const button = event.target.closest("[data-view]");
  if (!button) return;
  view = button.dataset.view;
  openId = "";
  composerOpen = false;
  render();
});
document.getElementById("prev").addEventListener("click", () => shift(-1));
document.getElementById("next").addEventListener("click", () => shift(1));
document.getElementById("today").addEventListener("click", () => {
  cursor = todayISO();
  render();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (openId) {
    openId = "";
    render();
  } else if (composerOpen) {
    composerOpen = false;
    render();
  }
});

load();

