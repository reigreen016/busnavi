import {extraLabel, REPLACEMENT} from './service-updates.mjs?v=3';
import {strings, arrivalTime} from './i18n.js?v=17';
const changeText = {
  ja: {
    canceled:'運休', boardingSkipped:'広島駅に停車なし', destinationsSkipped:'対象停留所に停車なし',
    platformUnknown:'変更後ののりば未確認', replacementUnknown:'代替便の詳細未確認',
    platformChanged:'のりば変更', headsignChanged:'行き先変更', headsignUnknown:'変更後の行き先未確認', stopSkipped:'停車取りやめ',
  },
  en: {
    canceled:'Canceled', boardingSkipped:'Skips Hiroshima Sta.', destinationsSkipped:'Skips destination stops',
    platformUnknown:'New platform unconfirmed', replacementUnknown:'Replacement unconfirmed',
    platformChanged:'Platform change', headsignChanged:'Destination change', headsignUnknown:'New destination unconfirmed', stopSkipped:'Stop skipped',
  },
  ko: {
    canceled:'운휴', boardingSkipped:'히로시마역 미정차', destinationsSkipped:'안내 정류장 미정차',
    platformUnknown:'변경 승차장 미확인', replacementUnknown:'대체편 미확인',
    platformChanged:'승차장 변경', headsignChanged:'행선지 변경', headsignUnknown:'변경 행선지 미확인', stopSkipped:'미정차',
  },
  'zh-cn': {
    canceled:'停运', boardingSkipped:'不停广岛站', destinationsSkipped:'不停目的地站点',
    platformUnknown:'变更后站台待确认', replacementUnknown:'替代班次待确认',
    platformChanged:'站台变更', headsignChanged:'终点变更', headsignUnknown:'变更后终点待确认', stopSkipped:'不停此站',
  },
  'zh-tw': {
    canceled:'停駛', boardingSkipped:'不停廣島站', destinationsSkipped:'不停目的地站點',
    platformUnknown:'變更後月台待確認', replacementUnknown:'替代班次待確認',
    platformChanged:'月台變更', headsignChanged:'終點變更', headsignUnknown:'變更後終點待確認', stopSkipped:'不停此站',
  },
};
export const escapeText = value => String(value).replace(/[&<>"']/g, c =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const serviceLabel = (key, lang) => (changeText[lang] || changeText.ja)[key];
export const time = seconds => `${String(Math.floor(seconds / 3600) % 24).padStart(2, '0')}:${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}`;
export function departureMarkup(trip, lang) {
  const text = strings[lang];
  const original = trip.change?.oldDeparture ?? trip.scheduledDeparture;
  const extra = trip.extra ? `<small class="prediction-label extra-trip-label${trip.extra === REPLACEMENT ? ' service-change-text' : ''}">${extraLabel(trip.extra, lang)}</small>` : '';
  const priorTime = value => `<s class="scheduled-time" aria-label="${text.scheduledShort}">${time(value)}</s>`;
  if (trip.unavailable) return `<span class="service-change-text service-change-status">${serviceLabel(trip.unavailable, lang)}</span>${priorTime(trip.departure)}`;

  const replacementTime = Number.isFinite(trip.change?.oldDeparture);
  const changed = (trip.predictedDeparture && trip.departure !== original) ||
    (replacementTime && time(trip.departure) !== time(original));
  const description = trip.change && Object.hasOwn(trip.change, 'oldPlatform') ?
    serviceLabel('platformChanged', lang) : trip.change && Object.hasOwn(trip.change, 'oldHeadsign') ?
    serviceLabel('headsignChanged', lang) : '';
  if (changed) {
    const delay = trip.departure - original;
    const offset = delay > 0 ? '+' + Math.ceil(delay / 60) : '−' + Math.ceil(-delay / 60);
    const subline = replacementTime ? '' :
      `<span class="delay-minutes">${offset} ${text.min}</span>`;
    return `<span class="effective-time effective-time--delayed">${time(trip.departure)}</span><small class="departure-subline">${priorTime(original)}${subline}</small>${extra}`;
  }
  if (description) return `<span class="effective-time">${time(trip.departure)}</span><small class="prediction-label service-change-text">${description}</small>${extra}`;
  if (extra) return `<span class="effective-time">${time(trip.departure)}</span>${extra}`;
  const onTime = trip.predictedDeparture && trip.departure === trip.scheduledDeparture;
  return `<span class="effective-time">${time(trip.departure)}</span><small class="prediction-label${onTime ? ' prediction-label--ontime' : ''}">${onTime ? text.onTime : trip.predictedDeparture ? text.predicted : text.scheduledShort}</small>`;
}

export function platformMarkup(trip) {
  const platform = escapeText(trip.platform || '—');
  if (trip.unavailable) return `<s class="service-previous">${platform}</s>`;
  const original = trip.change?.oldPlatform;
  if (!trip.change || !Object.hasOwn(trip.change, 'oldPlatform') || original === trip.platform) return platform;
  return `<s class="platform-previous service-previous">${escapeText(original || '—')}</s><span class="service-change-text">${platform}</span>`;
}

export function arrivalsMarkup(trip, stops, lang, translateStop) {
  const prior = trip.change?.oldDestinations || {};
  return stops.filter(stop => stop in trip.destinations || stop in prior).map(stop => {
    const name = escapeText(translateStop(stop));
    const fmt = value => escapeText(arrivalTime(time(value), lang));
    const now = trip.destinations[stop];
    const original = prior[stop];
    let timing;
    if (trip.unavailable) {
      const value = original ?? now;
      timing = `<s class="service-previous">${fmt(value)}</s>`;
      if (trip.unavailable === 'destinationsSkipped') timing += ` <span class="service-change-text">${serviceLabel('stopSkipped', lang)}</span>`;
    } else if (now == null) {
      timing = `<s class="service-previous">${fmt(original)}</s> <span class="service-change-text">${serviceLabel('stopSkipped', lang)}</span>`;
    } else if (original != null && fmt(original) !== fmt(now)) {
      timing = `<s class="service-previous">${fmt(original)}</s> <span class="service-change-text">${fmt(now)}</span>`;
    } else {
      timing = fmt(now);
    }
    return `<span class="chip chip-${stop==='紙屋町'?'kami':'hachi'}" data-arrival-type="${trip.arrivalSources?.[stop]||'scheduled'}">${name} ${timing}</span>`;
  }).join('');
}

export function destinationLabel(value,lang){
 if(!value)return '';
 if(lang==='ja')return /行(?:き)?$/.test(value)?value:value+' 行';
 if(lang==='en')return 'To '+value;
 if(lang==='ko')return value+' 방면';
 return (lang==='zh-cn'?'开往':'往')+value;
}
