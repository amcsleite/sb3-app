const minute = 60000,
  day = 1440 * minute;
export const id = (s) =>
  String(s?.id || s?.name || "").replace(/^0+(?=\d)/, "");
export const grace = 90_000;
// Ask for a short overlap even on the first load at a new station.
export function feedStart(now) {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Zurich",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now - 3 * minute);
  const {
    year,
    month,
    day,
    hour,
    minute: mm,
  } = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return year + "-" + month + "-" + day + " " + hour + ":" + mm;
}
const departure = (e) =>
  Date.parse(e.stop?.prognosis?.departure || e.stop?.departure);
const tripKey = (e) =>
  JSON.stringify([
    id(e.stop.station),
    e.category,
    e.number,
    e.to,
    e.stop.departure,
  ]);
// A refresh may omit an imminent trip. A new prediction replaces the old one.
export function refreshEntries(previous, fresh, now) {
  const seen = new Set(fresh.map(tripKey));
  return fresh.concat(
    previous.filter((e) => {
      const at = departure(e);
      return at > now - grace && at < now + minute && !seen.has(tripKey(e));
    }),
  );
}
export function group(entries, now) {
  const map = new Map();
  for (const [index, e] of entries.entries()) {
    const at = departure(e);
    if (!(at > now - grace)) continue;
    const stops = (e.passList || []).filter((p) => p.station);
    while (
      stops.length &&
      (id(stops[0].station) === id(e.stop.station) ||
        (stops[0].station.name &&
          stops[0].station.name === e.stop.station?.name))
    )
      stops.shift();
    const next = id(stops[0]?.station);
    const number = String(e.number || "").trim();
    const line = [e.category, number].filter(Boolean).join(" ") || e.name;
    const key = JSON.stringify([number || line, next || "unknown-" + index]);
    if (!map.has(key)) map.set(key, { key, line, next, rides: [] });
    map.get(key).rides.push({
      at,
      to: e.to,
      stops,
      platform: e.stop.prognosis?.platform || e.stop.platform,
    });
  }
  return [...map.values()].map((r) => ({
    ...r,
    rides: r.rides.sort((a, b) => a.at - b.at),
  }));
}
function context(a, b) {
  const time = (t) => t.getHours() * 60 + t.getMinutes();
  const weekend = (t) => [0, 6].includes(t.getDay());
  const d = Math.abs(time(a) - time(b));
  return (
    Math.exp(-Math.min(d, 1440 - d) / 100) *
    (weekend(a) === weekend(b) ? 1 : 0.65)
  );
}
export function rank(rows, origin, memory, now) {
  const date = new Date(now);
  for (const r of rows) {
    const targets = new Set(
      r.rides.flatMap((x) => x.stops.map((p) => id(p.station))),
    );
    let local = 0,
      familiar = 0;
    r.star = false;
    for (const m of memory) {
      const age = (now - m.at) / day;
      const same = m.origin === origin;
      const direct = same && m.key === r.key;
      const reaches = m.target && targets.has(m.target);
      if (m.star && direct) r.star = true;
      if (same && (direct || reaches)) {
        const weight = context(date, new Date(m.at));
        local +=
          (m.star ? 12 : 1) *
          weight *
          (direct ? 1 : 0.85) *
          Math.exp(-age / (m.star ? 365 : 16));
      }
      if (reaches && (!m.visit || age >= 1)) familiar += Math.exp(-age / 200);
    }
    r.score = Math.min(15, local) + Math.min(0.65, familiar * 0.065);
    if (r.score < 0.025) r.score = 0;
  }
  // Explicit choices define the preferred group when present.
  const hasStars = rows.some((r) => r.star);
  const preferred = (r) => (hasStars ? r.star : r.score > 0);
  return rows.sort(
    (a, b) =>
      Number(preferred(b)) - Number(preferred(a)) ||
      a.rides[0].at - b.rides[0].at,
  );
}
// Save only departures a rider could catch shortly after leaving the board.
export function snapshot(rows, origin, at) {
  const trips = [];
  for (const r of rows)
    for (const ride of r.rides) {
      if (ride.at < at - minute || ride.at > at + 15 * minute) continue;
      trips.push({
        key: r.key,
        stops: ride.stops.map((p) => [
          id(p.station),
          Date.parse(p.prognosis?.arrival || p.arrival || p.departure),
        ]),
      });
    }
  return { origin, at, trips };
}
export function infer(last, near, now) {
  if (
    !last ||
    now - last.at < 2 * minute ||
    now - last.at > 4 * 60 * minute ||
    near.includes(last.origin)
  )
    return;
  const matches = new Map();
  for (const trip of last.trips)
    for (const [target, arrival] of trip.stops) {
      if (
        near.includes(target) &&
        arrival > last.at &&
        now >= arrival - 2 * minute &&
        now <= arrival + 12 * minute
      )
        matches.set(trip.key, target);
    }
  if (matches.size !== 1) return;
  const [[key, target]] = matches;
  return { origin: last.origin, at: last.at, key, target };
}
