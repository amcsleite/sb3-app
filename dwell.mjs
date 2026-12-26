// Two or more nearby fixes must span three minutes. Allow short app closures,
// but never connect observations hours apart. Store station IDs, not GPS tracks.
const minute = 60000;
export function observe(previous, nearby, now) {
  if (!nearby.length) return null;
  const continuing =
    previous &&
    now >= previous.last &&
    now - previous.last <= 10 * minute &&
    nearby.includes(previous.stop);
  const first = continuing ? previous.first : now;
  return {
    stop: continuing ? previous.stop : nearby[0],
    first,
    last: now,
    confirmed: now - first >= 3 * minute,
  };
}
