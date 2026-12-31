export function active(feed, service, date) {
 const key=date.replaceAll('-','');
 const exception=feed.exceptions.find(r=>r.service_id===service&&r.date===key);
 if(exception)return exception.exception_type==='1';
 const day=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'][new Date(date+'T12:00:00+09:00').getUTCDay()];
 return feed.calendar.some(r=>r.service_id===service&&r.start_date<=key&&key<=r.end_date&&r[day]==='1');
}

function dateKey(date) {
 return date.replaceAll('-', '');
}

export function feedsForDay(feeds, date) {
 const key = dateKey(date);
 const newest = new Map();
 feeds.forEach((feed, index) => {
  const group = feed.file || index;
  const info = feed.info?.[0];
  if (info?.feed_start_date && info.feed_start_date > key) return;
  const current = newest.get(group);
  if (!current || (current.info?.feed_start_date || '') <= (info?.feed_start_date || '')) {
   newest.set(group, {index, info});
  }
 });
 return new Map([...newest].filter(([, {info}]) => !info?.feed_end_date || key <= info.feed_end_date)
  .map(([group, {index}]) => [group, index]));
}

export function selectTrips(data, venue, date, seconds, transform = t => t, additions = []) {
 const previous = new Date(date + 'T00:00:00Z');
 previous.setUTCDate(previous.getUTCDate() - 1);
 // Include departures after midnight from the previous service day.
 return [[date, 0], [previous.toISOString().slice(0, 10), -86400]].flatMap(([serviceDate, offset]) => {
  const dates = new Map([...feedsForDay(data.feeds, serviceDate).values()].map(index => [index, serviceDate]));
  return data.trips.filter(t => dates.has(t.feed) && active(data.feeds[t.feed], t.service, dates.get(t.feed)))
   .map(t => ({
    ...t, serviceDate: dates.get(t.feed), originArrival: Number.isFinite(t.originArrival) ? t.originArrival + offset : null,
    departure: t.departure + offset,
    destinations: Object.fromEntries(Object.entries(t.destinations).map(([stop, time]) => [stop, time + offset]))
   }));
 }).map(transform).filter(Boolean).concat(additions)
  .filter(t => String(t.platform ?? '').trim() && (t.origin === undefined || t.origin === '広島駅') &&
    t.departure >= seconds && t.departure < 86400 && venue.stops.some(stop => stop in t.destinations))
  .map(t => ({...t, arrival: Object.entries(t.destinations).filter(([stop]) => venue.stops.includes(stop))
   .sort((a, b) => a[1] - b[1])[0]}))
  .sort((a, b) => a.departure - b.departure || a.arrival[1] - b.arrival[1]);
}
