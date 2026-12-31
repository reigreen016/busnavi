import {REPLACEMENT, stopUpdate} from './service-updates.mjs?v=2';
// Prefer fresh destination arrivals; otherwise carry forward the station arrival delay.
export const REFRESH_MS = 30000;
export const FRESH_SECONDS = 90;
export function fresh(timestamp, nowSeconds) {
  return Number.isFinite(timestamp) && nowSeconds - timestamp <= FRESH_SECONDS && timestamp <= nowSeconds + 30;
}
export function applyRealtime(trip, data, snapshot, date, nowSeconds, onUnavailable = () => {}) {
  const file = data.feeds[trip.feed].file;
  const id = file.replace('current_data-', '').replace('.zip', '');
  const feed = snapshot?.feeds?.find(f => f.id === id);
  if (!feed?.ok || !fresh(feed.timestamp, nowSeconds)) return trip;
  const candidates = feed.trips.filter(t => t.tripId === trip.id &&
    (t.startDate ? t.startDate === trip.serviceDate.replaceAll('-', '') : trip.serviceDate === date));
  if (candidates.length !== 1) return trip;
  const update = candidates[0];
  if (update.timestamp != null && !fresh(update.timestamp, nowSeconds)) return trip;
  if ([3, 7, REPLACEMENT].includes(update.relationship)) {
    onUnavailable(update.relationship === REPLACEMENT ? 'replacementUnknown' : 'canceled');
    return null;
  }
  if (update.relationship !== 0) return trip;

  const match = (stopId, sequence) => stopUpdate(update, stopId, sequence);
  const origin = match(trip.stopId, trip.originSequence);
  if (origin?.relationship === 1 || (origin?.pickup ?? 0) !== 0) {
    onUnavailable('boardingSkipped');
    return null;
  }
  const assigned = data.feeds[trip.feed].serviceStops?.[origin?.assignedStopId];
  if (origin?.assignedStopId && (assigned?.[0] !== '広島駅' || !assigned[1])) {
    onUnavailable('platformUnknown');
    return null;
  }
  const boarding = assigned ? {platform: assigned[1], stopId: origin.assignedStopId} : {};
  const evidence = {...trip.evidence};
  const midnight = new Date(date + 'T00:00:00+09:00').getTime() / 1000;
  const predicted = (event, scheduled) => {
    if (Number.isFinite(event?.time)) return event.time - midnight;
    if (Number.isFinite(event?.delay)) return scheduled + event.delay;
    return null;
  };
  const departure = origin?.relationship === 0 ? predicted(origin.departure, trip.departure) : null;
  const stationArrival = origin?.relationship === 0 ? origin.arrival : null;
  const stationDelay = Number.isFinite(stationArrival?.time) && Number.isFinite(trip.originArrival)
    ? stationArrival.time - midnight - trip.originArrival
    : Number.isFinite(stationArrival?.delay) ? stationArrival.delay : null;
  const destinations = {}, arrivalPredictions = {}, arrivalSources = {};
  for (const [name, scheduled] of Object.entries(trip.destinations)) {
    const original = trip.evidence[name];
    const stop = match(original.stopId, original.sequence);
    if (stop?.relationship === 1 || (stop?.dropOff ?? 0) !== 0) continue;
    if (stop?.assignedStopId) {
      if (data.feeds[trip.feed].serviceStops?.[stop.assignedStopId]?.[0] !== name) continue;
      const scheduledStop = evidence[name];
      evidence[name] = {...scheduledStop, stopId: stop.assignedStopId};
    }
    const arrival = stop?.relationship === 0 ? predicted(stop.arrival, scheduled) : null;
    destinations[name] = arrival ?? (stationDelay != null ? scheduled + stationDelay : scheduled);
    arrivalPredictions[name] = arrival != null || stationDelay != null;
    arrivalSources[name] = arrival != null ? 'realtime' : stationDelay != null ? 'station-delay' : 'scheduled';
  }
  return { ...trip, ...boarding, headsign: origin?.headsign || update.headsign || trip.headsign, evidence, destinations, arrivalPredictions, arrivalSources, departure: departure ?? trip.departure,
    scheduledDeparture: trip.departure, predictedDeparture: departure != null };
}

// Stop both requests and timers while hidden or while a historical time is selected.
export function createRealtimePoller({ endpoint, onUpdate, fetcher = fetch, schedule = setTimeout, cancel = clearTimeout, now = Date.now }) {
  let enabled = false, generation = 0, timer, controller;
  async function poll(token) {
    const started = now();
    controller = new AbortController();
    const requestController = controller;
    const timeout = schedule(() => requestController.abort(), 15000);
    try {
      const response = await fetcher(endpoint, { cache: 'no-store', signal: requestController.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const snapshot = await response.json();
      if (snapshot.version !== 2 || !Array.isArray(snapshot.feeds)) throw new Error('Invalid realtime response');
      if (enabled && token === generation) onUpdate(snapshot);
    } catch (error) {
      if (enabled && token === generation) onUpdate(null);
    } finally {
      cancel(timeout);
      if (enabled && token === generation) timer = schedule(() => poll(token), Math.max(0, REFRESH_MS - (now() - started)));
    }
  }
  return {
    setEnabled(value) {
      if (enabled === value) return;
      enabled = value;
      generation++;
      cancel(timer);
      controller?.abort();
      if (enabled) void poll(generation);
    },
  };
}
