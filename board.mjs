import { shared } from "./stations.mjs";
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
// One countdown per vehicle. Require an actual onward call at the second
// boarding stop, as operators sometimes reuse line names as trip identifiers.
function boardings(entries, now) {
  const trips = new Map(),
    result = [];
  for (const e of entries) {
    if (!(departure(e) > now - grace)) continue;
    const k = JSON.stringify([e.operator, e.category, e.number, e.name, e.to]);
    const list = trips.get(k) || [];
    const call = {
      at: departure(e),
      name: e.stop.station?.name,
      platform: e.stop.prognosis?.platform || e.stop.platform,
    };
    const same =
      e.name &&
      list.find((x) => {
        const a = x.entry,
          b = e;
        if (id(a.stop.station) === id(b.stop.station)) return false;
        const [first, last] =
          Date.parse(a.stop.departure) < Date.parse(b.stop.departure)
            ? [a, b]
            : [b, a];
        return first.passList?.some(
          (p) =>
            id(p.station) === id(last.stop.station) &&
            p.departure &&
            Date.parse(p.departure) === Date.parse(last.stop.departure),
        );
      });
    if (same) {
      same.calls.push(call);
      same.calls.sort((a, b) => a.at - b.at);
      if (call.at < departure(same.entry)) same.entry = e;
    } else {
      const item = { entry: e, calls: [call] };
      list.push(item);
      trips.set(k, list);
      result.push(item);
    }
  }
  return result;
}
export function group(entries, now) {
  const map = new Map();
  for (const [index, { entry: e, calls }] of boardings(
    entries,
    now,
  ).entries()) {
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
    // Both platforms can serve the same vehicle. The earlier platform's
    // board may end hours before the later one's, or expire mid-transfer.
    const origin = shared(id(e.stop.station));
    const immediate = id(stops[0]?.station);
    const next =
      id(stops.find((p) => shared(id(p.station)) !== origin)?.station) ||
      immediate;
    const number = String(e.number || "").trim();
    const line = [e.category, number].filter(Boolean).join(" ") || e.name;
    const key = JSON.stringify([number || line, next || "unknown-" + index]);
    const route =
      e.operator && e.category && number
        ? JSON.stringify([e.operator, e.category, number])
        : null;
    if (!map.has(key))
      map.set(key, {
        key,
        line,
        next,
        route,
        rides: [],
        legacyKeys: new Set(),
      });
    if (immediate && immediate !== next)
      map.get(key).legacyKeys.add(JSON.stringify([number || line, immediate]));
    // Don't transfer preferences across networks from an ambiguous grouped row.
    if (map.get(key).route !== route) map.get(key).route = null;
    map.get(key).rides.push({
      calls,
      train:
        [0, 1, 2, 3, 4].includes(e.categoryCode) ||
        /^(S|R|RE|IR|IC|ICE|EC|TGV|TER|RJX?|EN|NJ|PE)$/.test(e.category),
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
// Older records only identify the boarding stop, line and next stop.
export function upgradeRoutes(rows, origin, memory) {
  const routes = new Map(
    rows.filter((r) => r.next && r.route).map((r) => [r.key, r.route]),
  );
  // Carry old stars across only when the internal stop identifies one direction.
  const aliases = new Map();
  for (const row of rows)
    for (const old of row.legacyKeys || []) {
      aliases.set(old, aliases.has(old) ? null : row.key);
    }
  let changed = false;
  for (const m of memory) {
    if (
      m.origin === origin &&
      aliases.get(m.key) &&
      !rows.some((r) => r.key === m.key)
    ) {
      m.key = aliases.get(m.key);
      changed = true;
    }
    if (m.origin === origin && !m.route && routes.has(m.key)) {
      m.route = routes.get(m.key);
      changed = true;
    }
  }
  return changed;
}
export function rank(rows, origin, memory, now) {
  const date = new Date(now);
  const localChoices = [],
    routes = new Set(),
    destinations = new Map();
  // Index travel history once per board instead of scanning it for each row.
  for (const m of memory) {
    const age = (now - m.at) / day;
    if (m.origin === origin) localChoices.push(m);
    if (m.route && (m.star || Math.exp(-age / 200) * 0.065 >= 0.025))
      routes.add(m.route);
    if (m.target && (!m.visit || age >= 1)) {
      destinations.set(
        m.target,
        (destinations.get(m.target) || 0) + Math.exp(-age / 200),
      );
    }
  }
  for (const r of rows) {
    const targets = new Set(
      r.rides
        .flatMap((x) => x.stops.map((p) => shared(id(p.station))))
        .filter((k) => k !== origin),
    );
    let local = 0,
      familiar = 0;
    r.star = false;
    for (const m of localChoices) {
      const age = (now - m.at) / day;
      const direct = m.key === r.key;
      const reaches = m.target && targets.has(m.target);
      if (m.star && direct) r.star = true;
      if (direct || reaches) {
        const weight = context(date, new Date(m.at));
        local +=
          (m.star ? 12 : 1) *
          weight *
          (direct ? 1 : 0.85) *
          Math.exp(-age / (m.star ? 365 : 16));
      }
    }
    for (const target of targets) familiar += destinations.get(target) || 0;
    r.score = Math.min(15, local) + Math.min(0.65, familiar * 0.065);
    if (r.score < 0.025) r.score = 0;
  }
  // Explicit choices define the preferred group when present.
  const hasStars = rows.some((r) => r.star);
  // Respect local ordering wherever the user has established preferences.
  function preferred(r) {
    if (hasStars) return Number(r.star);
    if (localChoices.length) return Number(r.score > 0);
    return (r.score > 0 ? 2 : 0) + Number(routes.has(r.route));
  }
  return rows.sort(
    (a, b) => preferred(b) - preferred(a) || a.rides[0].at - b.rides[0].at,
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
        route: r.route,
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
        near.includes(shared(target)) &&
        arrival > last.at &&
        now >= arrival - 2 * minute &&
        now <= arrival + 12 * minute
      )
        matches.set(trip.key, { target: shared(target), route: trip.route });
    }
  if (matches.size !== 1) return;
  const [[key, { target, route }]] = matches;
  return { origin: last.origin, at: last.at, key, target, route };
}
