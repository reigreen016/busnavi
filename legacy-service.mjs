import {alertsFor, extraUpdates, midnight, noService, REPLACEMENT, updatesFor, usableStop} from './service-updates.mjs';
import {feedsForDay} from './schedule.js';

const operatorId = feed => feed.file?.replace('current_data-', '').replace('.zip', '');

export function legacyService(data, venue, date, snapshot, seconds, now, limitedStops) {
  const additions = [], notices = [], removed = new Set();
  const live = new Map();
  if (!snapshot) return {additions, notices, removed, apply: trip => trip};
  const baseTime = midnight(date);
  const prior = new Date((baseTime - 86400 + 9 * 3600) * 1000).toISOString().slice(0, 10);
  for (const day of [prior, date]) {
    for (const index of feedsForDay(data.feeds, day).values()) {
      const feed = data.feeds[index];
      const realtime = snapshot.feeds.find(source => source.id === operatorId(feed));
      if (!realtime || !feed.serviceStops) continue;
      const needed = new Set(['広島駅', ...venue.stops]);
      const staticTrips = data.trips.filter(trip => trip.feed === index);
      const relevant = staticTrips.filter(trip => venue.stops.some(stop => stop in trip.destinations));
      const scope = {
        routes: new Set(relevant.map(trip => trip.routeId)),
        trips: new Set(relevant.map(trip => trip.id)),
        stops: new Set(Object.entries(feed.serviceStops).filter(([, [name]]) => needed.has(name)).map(([id]) => id)),
      };
      const alerts = alertsFor(realtime, scope, now);
      live.set(index + '/' + day, alerts);
      if (day === date) notices.push(...alerts.map(alert => ({name: realtime.name, alert})));
      for (const update of extraUpdates(updatesFor(realtime, day, now, date))) {
        const original = staticTrips.find(trip => trip.id === update.tripId);
        const routeId = update.routeId || original?.routeId;
        const route = feed.serviceRoutes[routeId];
        if (!route) continue;
        for (const [i, board] of update.stops.entries()) {
          const stopId = board.assignedStopId || board.stopId;
          const point = feed.serviceStops[stopId];
          if (point?.[0] !== '広島駅' || !point[1] || !usableStop(board, 'departure')) continue;
          const departure = board.departure.time - baseTime;
          if (departure < seconds || departure >= 86400) continue;
          const item = {
            feed: index, id: update.newTripId || update.tripId, tripId: update.newTripId || update.tripId,
            serviceDate: day, departure, routeId, route: route[0], routeName: route[1], agencyId: route[2],
            agency: route[3], headsign: board.headsign || update.headsign || '',
            platform: point[1], stopId, originSequence: board.sequence, origin: point[0],
            destinations: {}, evidence: {}, extra: update.relationship, direction: original?.direction,
          };
          if (noService(alerts, item, stopId, board.departure.time)) continue;
          let count = 0;
          for (const alight of update.stops.slice(i + 1)) {
            if (alight.relationship === 1) continue;
            count++;
            const stop = alight.assignedStopId || alight.stopId;
            const name = feed.serviceStops[stop]?.[0];
            if (!venue.stops.includes(name) || (limitedStops.has(name) && count > 4) ||
                Object.hasOwn(item.destinations, name) || !usableStop(alight, 'arrival') ||
                alight.arrival.time < board.departure.time || noService(alerts, item, stop, alight.arrival.time)) continue;
            item.destinations[name] = alight.arrival.time - baseTime;
            item.evidence[name] = {stopId: stop, sequence: alight.sequence};
          }
          if (Object.keys(item.destinations).length) additions.push(item);
        }
      }
    }
  }
  function apply(trip, transform) {
    const wanted = venue.stops.filter(stop => Object.hasOwn(trip.destinations, stop));
    if (trip.departure >= 86400 || !wanted.length) return trip;
    const feed = data.feeds[trip.feed];
    const realtime = snapshot.feeds.find(source => source.id === operatorId(feed));
    const updated = transform(trip);
    const relevant = trip.departure >= seconds;
    const time = new Date((baseTime + trip.departure + 9 * 3600) * 1000).toISOString().slice(11, 16);
    const notice = () => { if (relevant) removed.add([time, trip.route].filter(Boolean).join(' ')); };
    if (!updated) {
      const match = updatesFor(realtime, trip.serviceDate, now, date).find(update => update.tripId === trip.id);
      if (match?.relationship !== REPLACEMENT || !additions.some(extra =>
          extra.feed === trip.feed && extra.serviceDate === trip.serviceDate && extra.id === trip.id)) notice();
      return null;
    }
    const alerts = live.get(trip.feed + '/' + trip.serviceDate) || [];
    const identity = {...trip, tripId: trip.id};
    if (noService(alerts, identity, updated.stopId, baseTime + updated.departure)) {
      notice();
      return null;
    }
    const destinations = {...updated.destinations};
    for (const stop of wanted) {
      if (destinations[stop] == null ||
          noService(alerts, identity, updated.evidence[stop]?.stopId, baseTime + destinations[stop])) {
        delete destinations[stop];
        notice();
      }
    }
    return {...updated, destinations};
  }
  const unique = new Map(additions.map(trip => [JSON.stringify([trip.feed, trip.id, trip.departure, trip.stopId]), trip]));
  return {additions: [...unique.values()], notices, removed, apply};
}
