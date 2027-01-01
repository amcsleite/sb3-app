import {
  hub,
  shared,
  restore,
  discover,
  distinct,
  shortcuts,
} from "./stations.mjs";
import { observe } from "./dwell.mjs";
import {
  grace,
  feedStart,
  upgradeRoutes,
  refreshEntries,
  group,
  id,
  rank,
  snapshot,
  infer,
} from "./board.mjs?v=7";
const $ = (s) => document.querySelector(s);
const main = $("main"),
  nav = $("nav"),
  modal = $("dialog"),
  section = $("section");
function read(k, f) {
  try {
    return JSON.parse(localStorage.getItem("sb3." + k)) ?? f;
  } catch {
    return f;
  }
}
function save(k, v) {
  try {
    localStorage.setItem("sb3." + k, JSON.stringify(v));
  } catch {}
}
const fallback = { id: "8503000", name: "Zürich HB" };
let station = read("last", null),
  memory = read("memory", []),
  clock = read("clock", false);
let entries = [],
  rows = [],
  updated = 0,
  auto = true,
  dwell = read("dwell", null),
  located = false,
  sequence = 0,
  gps = 0,
  pages = 1,
  pending = read("pending", null);
const complexes = read("complexes", []);
restore(complexes);
const usage = read("usage", []);
function normalizeHistory() {
  for (const m of memory) {
    if (m.origin) m.origin = shared(m.origin);
    if (m.target) m.target = shared(m.target);
  }
  if (dwell) dwell.stop = shared(dwell.stop);
  if (pending) pending.origin = shared(pending.origin);
}
normalizeHistory();
function learnStations(list) {
  const found = discover(list);
  if (found.length) {
    complexes.push(...found);
    save("complexes", complexes);
    normalizeHistory();
  }
}
function select(s) {
  const key = id(s);
  let item = usage.find((x) => x.id === key);
  if (!item) {
    item = { id: key, name: s.name, count: 0 };
    usage.push(item);
  }
  item.count++;
  item.at = Date.now();
  save("usage", usage);
}
const hh = (t) =>
  new Date(t).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
function add(parent, tag, text, action) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (action) e.onclick = action;
  parent.append(e);
  return e;
}
function remember() {
  memory = memory
    .filter((m) => m.star || Date.now() - m.at < 365 * 86400000)
    .slice(-2000);
  save("memory", memory);
}
function toggle(r) {
  const origin = id(station);
  if (r.star)
    memory = memory.filter(
      (m) => !(m.star && m.origin === origin && m.key === r.key),
    );
  else
    memory.push({
      star: true,
      origin,
      key: r.key,
      route: r.route,
      at: Date.now(),
      target: shared(id(r.rides[0].stops.at(-1)?.station)),
    });
  remember();
  main.scrollLeft = 0;
  render();
}
function dialog(title) {
  $("strong").textContent = title;
  section.replaceChildren();
  modal.showModal();
}
function details(r) {
  dialog(r.line);
  for (const x of r.rides) {
    const block = add(section, "div");
    add(block, "strong", x.to);
    for (const call of x.calls) {
      add(
        block,
        "div",
        hh(call.at) +
          " · " +
          (call.name || station.name) +
          (call.platform
            ? " · " + (x.train ? "Track " : "Platform ") + call.platform
            : ""),
      );
    }
  }
}
function page() {
  return Math.round(main.scrollLeft / main.clientWidth);
}
function indicator() {
  const n = page();
  $("nav span").textContent = n + 1 + " / " + pages;
  $("#prev").disabled = n <= 0;
  $("#next").disabled = n >= pages - 1;
}
main.onscroll = indicator;
for (const [key, d] of [
  ["prev", -1],
  ["next", 1],
])
  $("#" + key).onclick = () =>
    main.scrollBy({ left: d * main.clientWidth, behavior: "smooth" });
// Measure once across the board so sparse rows reserve the same slots.
function alignTimes() {
  const groups = [...main.querySelectorAll(".times")];
  const widths = [];
  for (const t of groups)
    Array.from(t.children).forEach((chip, i) => {
      widths[i] = Math.max(
        widths[i] || 0,
        Math.ceil(chip.getBoundingClientRect().width),
      );
    });
  while (
    widths.length > 1 &&
    widths.reduce((sum, w) => sum + w + 4, -4) > main.clientWidth * 0.5
  )
    widths.pop();
  for (const t of groups) {
    while (t.children.length > widths.length) t.lastChild.remove();
    t.style.gridTemplateColumns = widths.map((w) => w + "px").join(" ");
  }
}
let expiry;
function render() {
  const now = Date.now(),
    old = page();
  $("#mode").textContent = clock ? "HH:MM" : "min";
  main.className = clock ? "clock" : "";
  const grouped = group(entries, now);
  if (upgradeRoutes(grouped, id(station), memory)) save("memory", memory);
  rows = rank(grouped, id(station), memory, now);
  const h = Math.max(
    50,
    Math.ceil(parseFloat(getComputedStyle(main).fontSize) * 2.95),
  );
  main.style.setProperty("--h", h + "px");
  nav.hidden = true;
  nav.hidden = rows.length <= Math.floor(main.clientHeight / (h + 5));
  const count = Math.max(1, Math.floor(main.clientHeight / (h + 5)));
  pages = Math.max(1, Math.ceil(rows.length / count));
  const fragment = document.createDocumentFragment();
  let sheet;
  rows.forEach((r, n) => {
    if (n % count === 0) sheet = add(fragment, "article");
    const row = add(sheet, "div");
    row.className = r.rides[0].train ? "row train" : "row";
    const star = add(row, "button", r.star ? "★" : "☆", () => toggle(r));
    star.className = "star";
    star.setAttribute("aria-pressed", r.star);
    star.setAttribute(
      "aria-label",
      "Favourite " +
        r.line +
        " via " +
        (r.rides[0].stops[0]?.station.name || r.rides[0].to),
    );
    const info = add(row, "button", null, () => details(r));
    info.className = "info";
    const badge = add(info, "b", r.line);
    if (r.route) {
      const [operator, mode, number] = JSON.parse(r.route);
      if (operator === "TPG" && (mode === "B" || mode === "T"))
        badge.dataset.tpg = number;
    }
    const mixed = r.rides.some((x) => x.to !== r.rides[0].to);
    add(info, "label", r.rides[0].to + (mixed ? " +" : ""));
    const times = add(info, "span");
    times.className = "times";
    for (const x of r.rides.slice(0, 4)) {
      const chip = add(
        times,
        "i",
        clock ? hh(x.at) : Math.max(0, Math.floor((x.at - now) / 60000)),
      );
      chip.title = x.to;
      chip.dataset.at = x.at;
    }
  });
  main.replaceChildren(fragment);
  alignTimes();
  clearTimeout(expiry);
  if (rows.length) {
    const end = Math.min(...rows.map((r) => r.rides[0].at)) + grace;
    expiry = setTimeout(render, Math.max(1, end - Date.now()));
  }
  main.scrollLeft = Math.min(old, pages - 1) * main.clientWidth;
  indicator();
}
$("#mode").onclick = () => {
  clock = !clock;
  save("clock", clock);
  render();
};
window.onresize = render;
// Tick only the visible numbers, without rebuilding the board or fetching.
function countdown() {
  if (document.hidden || clock) return;
  const now = Date.now();
  for (const chip of main.querySelectorAll("i[data-at]")) {
    const value = String(
      Math.max(0, Math.floor((Number(chip.dataset.at) - now) / 60000)),
    );
    if (chip.textContent !== value) chip.textContent = value;
  }
}
async function api(path, params, signal = AbortSignal.timeout(6000)) {
  const res = await fetch(
    "https://transport.opendata.ch/v1/" +
      path +
      "?" +
      new URLSearchParams(params),
    { signal, cache: "no-store" },
  );
  if (!res.ok) throw Error(res.status);
  return res.json();
}
const period = 15000;
let boardTimer, activeRequest, locationTimer;
// Schedule from the intended start, never from the end of network or rendering.
function poll(s, due = performance.now()) {
  clearTimeout(boardTimer);
  if (document.hidden) return;
  const now = performance.now();
  const next = due + period * (1 + Math.floor(Math.max(0, now - due) / period));
  boardTimer = setTimeout(() => poll(station, next), next - now);
  load(hub(s));
}
async function load(s) {
  activeRequest?.abort();
  const controller = new AbortController();
  activeRequest = controller;
  // Leave three seconds for processing before the next scheduled fetch.
  const deadline = setTimeout(() => controller.abort(), 12000);
  const req = ++sequence;
  if (!station || id(s) !== id(station)) {
    entries = [];
    updated = 0;
    main.scrollLeft = 0;
    render();
  }
  station = { id: s.id, name: s.name };
  $("#station").textContent = s.name;
  if (!updated) $("#status").textContent = "Loading departures…";
  try {
    const members = s.members || [s.id],
      datetime = feedStart(Date.now());
    const boards = await Promise.allSettled(
      members.map(async (member) => {
        const data = await api(
          "stationboard",
          { id: member, limit: 200, datetime },
          controller.signal,
        );
        if (!Array.isArray(data.stationboard)) throw Error();
        return data.stationboard;
      }),
    );
    if (req !== sequence) return;
    const ok = boards.filter((b) => b.status === "fulfilled");
    if (!ok.length) throw Error();
    entries = refreshEntries(
      entries,
      ok.flatMap((b) => b.value),
      Date.now(),
    );
    updated = Date.now();
    save("last", station);
    render();
    $("#status").textContent =
      ok.length < members.length
        ? "Partial board · retrying"
        : rows.length
          ? "Updated " + new Date(updated).toLocaleTimeString("en-GB")
          : "No upcoming departures";
  } catch {
    if (req === sequence)
      $("#status").textContent = updated
        ? "Refresh failed · showing " +
          new Date(updated).toLocaleTimeString("en-GB")
        : "No connection · retrying";
  } finally {
    clearTimeout(deadline);
    if (activeRequest === controller) activeRequest = null;
  }
}
function locate() {
  const token = ++gps;
  const fail = () => {
    if (token === gps && auto) {
      located = false;
      if (!station) poll(fallback);
    }
  };
  if (!navigator.geolocation) return fail();
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      try {
        const { latitude: x, longitude: y, accuracy } = pos.coords;
        const { stations } = await api("locations", { x, y });
        if (!auto || gps !== token) return;
        const near = stations.filter((s) => s.id);
        if (!near.length) return fail();
        learnStations(near);
        const nearest = hub(near[0]);
        const now = Date.now();
        const nearby = near
          .filter((s) => Number.isFinite(s.distance) && s.distance <= 200)
          .map((s) => shared(id(s)));
        located = false;
        if (accuracy <= 150) {
          dwell = observe(dwell, nearby, now);
          save("dwell", dwell);
          if (dwell?.confirmed) {
            located = dwell.stop === id(nearest);
            if (
              !memory.some(
                (m) =>
                  m.visit &&
                  m.target === dwell.stop &&
                  new Date(m.at).toDateString() ===
                    new Date(now).toDateString(),
              )
            ) {
              memory.push({
                visit: true,
                target: dwell.stop,
                name: hub(near.find((s) => shared(id(s)) === dwell.stop))?.name,
                at: now,
              });
              remember();
            }
            // Use the first sighting for timetable matching, before the wait.
            if (pending && !nearby.includes(pending.origin)) {
              const match = infer(pending, nearby, dwell.first);
              if (match) {
                memory.push(match);
                remember();
              }
              pending = null;
              save("pending", null);
            }
          }
        }
        if (!station || id(nearest) !== id(station)) poll(nearest);
      } catch {
        fail();
      }
    },
    fail,
    { timeout: 6500, enableHighAccuracy: true },
  );
}
$("#station").onclick = () => {
  dialog("Select station");
  add(section, "button", "◎ Use current location", () => {
    modal.close();
    auto = true;
    locate();
  });
  const input = add(section, "input");
  input.placeholder = "Search Swiss station…";
  input.focus();
  const list = add(section, "div");
  function results(stations) {
    list.replaceChildren();
    learnStations(stations);
    for (const s of distinct(stations))
      add(list, "button", s.name, () => {
        auto = false;
        located = false;
        gps++;
        modal.close();
        select(s);
        poll(s);
      });
  }
  const presets = shortcuts(usage, memory, [
    ...(station ? [station] : []),
    fallback,
    { id: "8501008", name: "Genève" },
    { id: "8507000", name: "Bern" },
    { id: "8500010", name: "Basel SBB" },
    { id: "8501120", name: "Lausanne" },
  ]);
  results(presets);
  let timer;
  input.oninput = () => {
    clearTimeout(timer);
    const query = input.value.trim();
    if (!query) return results(presets);
    timer = setTimeout(async () => {
      try {
        const data = await api("locations", { query, type: "station" });
        if (input.value.trim() === query) {
          results(data.stations);
          if (!list.children.length) list.textContent = "No stations found";
        }
      } catch {
        if (input.value.trim() === query)
          list.textContent = "Search unavailable";
      }
    }, 300);
  };
};
function resume() {
  if (document.hidden) return;
  countdown();
  if (station) poll(station);
  if (auto) locate();
  clearInterval(locationTimer);
  locationTimer = setInterval(() => {
    if (auto) locate();
  }, period);
}
function leave() {
  clearTimeout(boardTimer);
  clearInterval(locationTimer);
  gps++;
  sequence++;
  activeRequest?.abort();
  if (
    auto &&
    located &&
    dwell?.confirmed &&
    dwell.stop === id(station) &&
    Date.now() - dwell.last < 60000 &&
    updated &&
    Date.now() - updated < 90000
  ) {
    pending = snapshot(rows, id(station), Date.now());
    save("pending", pending);
  }
}
document.addEventListener("visibilitychange", () =>
  document.hidden ? leave() : resume(),
);
window.addEventListener("pagehide", leave);
setInterval(countdown, 1000);
render();
resume();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js");
