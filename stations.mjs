const fixed = [
  { id: "8501008", name: "Genève-Cornavin", members: ["8501008", "8587057"] },
  {
    id: "8516155",
    name: "Lancy-Pont-Rouge",
    members: ["8516155", "8589098", "8592679"],
  },
];
const byId = new Map();
function register(s) {
  for (const member of s.members) byId.set(member, s);
}
fixed.forEach(register);
export function restore(groups) {
  for (const g of groups) register(g);
}
export const hub = (s) => byId.get(String(s?.id)) || s;
export const shared = (k) => byId.get(k)?.id || k;
export function distinct(list) {
  return [
    ...new Map(
      list.filter((s) => s?.id).map((s) => [shared(s.id), hub(s)]),
    ).values(),
  ];
}
// Only combine an exact place name and its station stop, never by proximity alone.
export function discover(list) {
  const found = [];
  for (const stop of list) {
    const base = stop.name?.replace(
      /,\s*(gare|bahnhof|stazione|station)$/i,
      "",
    );
    if (!stop.id || !base || base === stop.name || byId.has(stop.id)) continue;
    const rail = list.find((s) => s.id && s.name === base && !byId.has(s.id));
    const a = stop.coordinate,
      b = rail?.coordinate;
    if (!a || !b) continue;
    const distance =
      111320 *
      Math.hypot(a.x - b.x, (a.y - b.y) * Math.cos((a.x * Math.PI) / 180));
    if (!(distance <= 300)) continue;
    const g = { id: rail.id, name: rail.name, members: [rail.id, stop.id] };
    register(g);
    found.push(g);
  }
  return found;
}
export function shortcuts(usage, memory, defaults) {
  const counts = new Map();
  function count(k, n, at, name) {
    const key = shared(k);
    const old = counts.get(key) || { id: key, count: 0, at: 0 };
    old.count += n;
    old.at = Math.max(old.at, at);
    old.name = byId.get(key)?.name || name || old.name;
    counts.set(key, old);
  }
  for (const item of usage) count(item.id, item.count, item.at, item.name);
  for (const m of memory) if (m.visit) count(m.target, 1, m.at, m.name);
  const sorted = [...counts.values()]
    .filter((s) => s.name)
    .sort((a, b) => b.count - a.count || b.at - a.at);
  return distinct([...sorted, ...defaults]).slice(0, 5);
}
