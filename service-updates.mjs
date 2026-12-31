export const FRESH_SECONDS = 90;
export const REPLACEMENT = 5;
const EXTRA = new Set([1, REPLACEMENT, 6, 8]);

export function fresh(timestamp, now) {
  return Number.isFinite(timestamp) && now - timestamp <= FRESH_SECONDS && timestamp <= now + 30;
}

export function midnight(date) {
  return Date.parse(date + 'T00:00:00+09:00') / 1000;
}

export function updatesFor(feed, serviceDate, now, defaultDate = serviceDate) {
  if (!feed?.ok || !fresh(feed.timestamp, now)) return [];
  const key = serviceDate.replaceAll('-', '');
  return (feed.trips || []).filter(update => {
    const date = update.relationship === 6 ? update.newStartDate : update.startDate;
    return (date ? date === key : defaultDate === serviceDate && !EXTRA.has(update.relationship)) &&
      (update.timestamp == null || fresh(update.timestamp, now));
  });
}

export function stopUpdate(update, id, sequence) {
  return update?.stops.find(stop => {
    if (stop.assignedStopId) return stop.sequence === sequence;
    return (stop.sequence != null || stop.stopId) &&
      (stop.sequence == null || stop.sequence === sequence) && (!stop.stopId || stop.stopId === id);
  });
}

export function extraUpdates(updates) {
  return updates.filter(update => {
    if (!EXTRA.has(update.relationship) || (update.relationship === 6 && !update.newTripId)) return false;
    // A new/changed itinerary needs a complete, ordered list so the stops-between rule remains valid.
    const complete = update.relationship === REPLACEMENT || update.relationship === 8;
    return update.stops.length >= 2 && update.stops.every((stop, index, stops) =>
      (stop.assignedStopId || stop.stopId) && Number.isInteger(stop.sequence) &&
      (index === 0 || (complete ? stop.sequence > stops[index - 1].sequence :
        stop.sequence === stops[index - 1].sequence + 1)));
  });
}

export function usableStop(stop, event) {
  return (stop.relationship ?? 0) === 0 && ((event === 'departure' ? stop.pickup : stop.dropOff) ?? 0) === 0 &&
    Number.isFinite(stop[event]?.time);
}

const inRanges = (ranges, time) => !ranges.length || ranges.some(range =>
  (range.start == null || range.start <= time) && (range.end == null || time < range.end));

export function alertsFor(feed, scope, now) {
  if (!feed?.alertOk || !fresh(feed.fetchedAt, now)) return [];
  return (feed.alerts || []).filter(alert => inRanges(alert.periods, now) &&
    (!alert.selectors.length || alert.selectors.some(selector =>
      (selector.routeType == null || selector.routeType === 3) &&
      (!selector.routeId || scope.routes.has(selector.routeId)) &&
      (!selector.tripRouteId || scope.routes.has(selector.tripRouteId)) &&
      (!selector.tripId || scope.trips.has(selector.tripId)) &&
      (!selector.stopId || scope.stops.has(selector.stopId)))));
}

export function noService(alerts, ride, stopId, time) {
  return alerts.some(alert => alert.effect === 1 && inRanges(alert.impacts, time) &&
    alert.selectors.some(selector =>
      // A general notice can contain qualifications in its text. Require a precise selector for suppression.
      (selector.tripId || selector.routeId || selector.stopId || selector.tripRouteId) &&
      (selector.routeType == null || selector.routeType === 3) &&
      (!selector.agencyId || selector.agencyId === ride.agencyId) &&
      (!selector.tripId || selector.tripId === ride.tripId) &&
      (!selector.routeId || selector.routeId === ride.routeId) &&
      (!selector.tripRouteId || selector.tripRouteId === ride.routeId) &&
      (!selector.startDate || selector.startDate === ride.serviceDate.replaceAll('-', '')) &&
      (!selector.startTime || selector.startTime === ride.startTime) &&
      (selector.direction == null || selector.direction === ride.direction) &&
      (!selector.stopId || selector.stopId === stopId)));
}

const alertText = (values, lang) => {
  const locale = lang.toLowerCase();
  return (values.find(value => value.lang.toLowerCase() === locale) ||
    values.find(value => value.lang.toLowerCase() === locale.split('-')[0]) ||
    values.find(value => !value.lang) || values[0])?.text || '';
};
const labels = {
  ja: ['運休・運行変更を反映', '運行情報', '詳細', '臨時', '代替'],
  en: ['Cancellations and service changes applied', 'Service notices', 'Details', 'Extra', 'Replacement'],
  ko: ['운휴·무정차 반영', '운행 정보', '상세', '임시', '대체'],
  'zh-cn': ['已反映停运及跳站', '运营信息', '详情', '临时', '替代'],
  'zh-tw': ['已反映停駛及跳站', '營運資訊', '詳情', '臨時', '替代'],
};

export function extraLabel(relationship, lang) {
  return (labels[lang] || labels.ja)[relationship === REPLACEMENT ? 4 : 3];
}

export function renderNotices(container, notices, removed, lang = 'ja') {
  const [cancel, info, details] = labels[lang] || labels.ja;
  const signature = JSON.stringify([lang, [...removed], notices]);
  if (container.dataset.notices === signature) return;
  container.dataset.notices = signature;
  container.replaceChildren();
  if (removed.size) {
    const element = document.createElement('p');
    element.textContent = cancel + ' · ' + [...removed].slice(0, 5).join(' / ');
    container.append(element);
  }
  const seen = new Set();
  for (const {name, alert} of notices) {
    const description = alertText(alert.description, lang);
    const heading = alertText(alert.header, lang) || info;
    const key = JSON.stringify([name, heading, description]);
    if (seen.has(key)) continue;
    seen.add(key);
    const element = document.createElement('p');
    element.textContent = [name, heading, description].filter(Boolean).join(' · ');
    const url = alertText(alert.url, lang);
    if (/^https?:\/\//i.test(url)) {
      const link = document.createElement('a');
      link.href = url;
      link.textContent = details;
      element.append(' ', link);
    }
    container.append(element);
  }
  container.hidden = !container.childElementCount;
}
