import {test} from 'node:test';
import assert from 'node:assert/strict';
import {applyRealtime,createRealtimePoller} from '../realtime.js';
import {selectTrips} from '../schedule.js';
const date='2026-11-06',midnight=Date.parse(date+'T00:00:00+09:00')/1000,now=midnight+36000;
const data={feeds:[{file:'current_data-hirobus.zip',calendar:[{service_id:'s',start_date:'20261101',end_date:'20261130',friday:'1'}],exceptions:[]}],trips:[{feed:0,id:'t',service:'s',origin:'広島駅',platform:'3',originArrival:35880,departure:35940,stopId:'station',originSequence:2,destinations:{'紙屋町':36540,'八丁堀':36600},evidence:{'紙屋町':{stopId:'kami',sequence:4},'八丁堀':{stopId:'hachi',sequence:5}}}]};
const update={tripId:'t',startDate:'20261106',relationship:0,stops:[{stopId:'station',sequence:2,relationship:0,departure:{delay:180}},{stopId:'kami',sequence:4,relationship:0,departure:{delay:200}}]};
const snapshot=u=>({version:2,feeds:[{id:'hirobus',ok:true,timestamp:now,trips:[u]}]});
const select=(u,stamp=now)=>selectTrips(data,{stops:['紙屋町','八丁堀']},date,36000,t=>applyRealtime(t,data,snapshot(u),date,stamp));
test('delayed bus survives scheduled departure; destination departure is never mislabeled as arrival',()=>{
 const [t]=select(update);assert.equal(t.departure,36120);assert.equal(t.predictedDeparture,true);assert.equal(t.destinations['紙屋町'],36540);assert.equal(t.arrivalPredictions['紙屋町'],false);
 const explicit=structuredClone(update);explicit.stops[1].arrival={time:midnight+36700};assert.equal(select(explicit)[0].destinations['紙屋町'],36700);
});
test('stale data, wrong day, ambiguous instances and inconsistent stop identity are ignored',()=>{
 assert.equal(select(update,now+91).length,0);
 for(const changed of [{...update,startDate:'20261105'},{...update,timestamp:now-91},{...update,stops:[{...update.stops[0],sequence:99}]}])assert.equal(select(changed).length,0);
 const s=snapshot(update);s.feeds[0].trips.push(update);assert.equal(applyRealtime({...data.trips[0],serviceDate:date},data,s,date,now).predictedDeparture,undefined);
});
test('canceled trips and skipped origin/destination are excluded',()=>{
 assert.equal(select({...update,relationship:3}).length,0);
 const skipped=structuredClone(update);skipped.stops[0].relationship=1;assert.equal(select(skipped).length,0);
 const dest=structuredClone(update);dest.stops[1].relationship=1;const [t]=select(dest);assert.equal('紙屋町' in t.destinations,false);assert.equal('八丁堀' in t.destinations,true);
});
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('30-second polling pauses while hidden, resumes immediately and ignores a late response',async()=>{
 const timers=new Map();let timerId=0,calls=0,updates=0,clock=0;
 const poller=createRealtimePoller({endpoint:'https://example/api/realtime',now:()=>clock,schedule:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId;},cancel:id=>timers.delete(id),fetcher:async()=>{calls++;return new Response(JSON.stringify({version:2,feeds:[]}));},onUpdate:()=>updates++});
 poller.setEnabled(true);await flush();assert.equal(calls,1);assert.equal(updates,1);assert.equal([...timers.values()][0].ms,30000);
 const timer=[...timers.values()][0];timers.clear();clock=30000;timer.fn();await flush();assert.equal(calls,2);poller.setEnabled(false);assert.equal(timers.size,0);poller.setEnabled(true);await flush();assert.equal(calls,3);poller.setEnabled(false);
 let resolve;const late=createRealtimePoller({endpoint:'x',fetcher:()=>new Promise(r=>resolve=r),onUpdate:()=>assert.fail('hidden request must not update'),schedule:()=>1,cancel:()=>{}});late.setEnabled(true);late.setEnabled(false);resolve(new Response(JSON.stringify({version:2,feeds:[]})));await flush();
});
import {arrivalsMarkup, departureMarkup, platformMarkup} from '../presentation.js';
import {upcomingGuidance} from '../guidance.js';
test('delayed departures are reordered before upcoming platform selection',()=>{
 const earlier={...data.trips[0],id:'other',departure:36060,platform:'9'};
 const fixture={...data,trips:[{...data.trips[0],platform:'1'},earlier]};
 const trips=selectTrips(fixture,{stops:['紙屋町']},date,36000,t=>applyRealtime(t,fixture,snapshot(update),date,now));
 assert.deepEqual(trips.map(t=>[t.id,t.departure]),[['other',36060],['t',36120]]);
 assert.equal(trips[1].scheduledDeparture,35940);
 const html=departureMarkup(trips[1],'ja');assert.match(html,/<s[^>]*>09:59<\/s>/);assert.match(html,/effective-time--delayed">10:02/);assert.match(html,/\+3 分/);
 const normal=departureMarkup(trips[0],'ja');assert.doesNotMatch(normal,/<s\b|effective-time--delayed/);
});

test('destination arrivals prefer their prediction, otherwise use the station arrival delay',()=>{
 const u=structuredClone(update);u.stops[0].arrival={delay:120};
 let t=select(u)[0];assert.equal(t.destinations['紙屋町'],36660);assert.equal(t.destinations['八丁堀'],36720);assert.equal(t.arrivalSources['紙屋町'],'station-delay');
 u.stops[1].arrival={delay:240};t=select(u)[0];assert.equal(t.destinations['紙屋町'],36780);assert.equal(t.arrivalSources['紙屋町'],'realtime');assert.equal(t.destinations['八丁堀'],36720);
 // Arrival and departure differ because of the dwell time; never subtract the departure schedule.
 u.stops[0].arrival={time:midnight+36060,delay:999};t=select(u)[0];assert.equal(t.destinations['八丁堀'],36780);
 u.stops[0].arrival={delay:-60};t=select(u)[0];assert.equal(t.destinations['八丁堀'],36540);
 // Stale and wrong-day station delays are ignored along with the rest of the update.
 const scheduled={...data.trips[0],serviceDate:date};
 assert.equal(applyRealtime(scheduled,data,snapshot(u),date,now+91).destinations['八丁堀'],36600);
 assert.equal(applyRealtime(scheduled,data,snapshot({...u,startDate:'20261105'}),date,now).destinations['八丁堀'],36600);
});
test('station arrival delay across midnight uses the correct service-day offset',()=>{
 const next='2026-11-07',nextMidnight=midnight+86400;
 const source={...data.trips[0],departure:86460,originArrival:86400,destinations:{'紙屋町':87000},evidence:{'紙屋町':{stopId:'kami',sequence:4}}};
 const fixture={...data,trips:[source]},u={...update,stops:[{...update.stops[0],arrival:{time:nextMidnight+120},departure:{delay:180}}]};
 const snap=snapshot(u);snap.feeds[0].timestamp=nextMidnight+120;
 const [t]=selectTrips(fixture,{stops:['紙屋町']},next,120,t=>applyRealtime(t,fixture,snap,next,nextMidnight+120));
 assert.equal(t.destinations['紙屋町'],720);assert.equal(t.originArrival,0);
});

import {legacyService} from '../legacy-service.mjs';

const target = {stops: ['紙屋町', '八丁堀']};
const sourceFixture = {
 feeds: [{
  ...data.feeds[0],
  serviceStops: {station: ['広島駅', '3'], moved: ['広島駅', '21'], kami: ['紙屋町', ''], hachi: ['八丁堀', '']},
  serviceRoutes: {route: ['26', '旭町線', 'operator', '広島バス']},
 }],
 trips: [{...data.trips[0], departure: 36060, routeId: 'route', route: '26', agencyId: 'operator'}],
};

function serviceSearch(updates, fields = {}) {
 const feed = {id: 'hirobus', ok: true, timestamp: now, fetchedAt: now, trips: updates, ...fields};
 const value = {version: 2, feeds: [feed]};
 const service = legacyService(sourceFixture, target, date, value, 36000, now, new Set(target.stops));
 const trips = selectTrips(sourceFixture, target, date, 36000,
  trip => service.apply(trip, (original, report) => applyRealtime(original, sourceFixture, value, date, now, report)), service.additions);
 return {trips, service};
}

test('a canceled departure remains identified in the list without contributing to boarding guidance', () => {
 const {trips, service} = serviceSearch([{...update, relationship: 3}]);
 assert.equal(trips.length, 0);
 const [row] = service.changes;
 assert.equal(row.route, '26');
 assert.equal(row.platform, '3');
 assert.match(departureMarkup(row, 'ja'), /運休<\/span><s[^>]*>10:01<\/s>/);
 assert.match(platformMarkup(row), /^<s[^>]*>3<\/s>$/);
 assert.deepEqual(upcomingGuidance(trips, target.stops).groups.map(group => group.platforms), [[], []]);
 assert.equal(serviceSearch([{...update, relationship: 3}], {timestamp: now - 91}).trips.length, 1);
});

test('trip, route and stop scope controls an alert that suspends service', () => {
 const alert = {effect: 1, periods: [], impacts: [], selectors: [{routeId: 'route', stopId: 'kami'}]};
 const {trips, service} = serviceSearch([], {alertOk: true, alerts: [alert]});
 assert.equal(service.notices.length, 1);
 assert.deepEqual(Object.keys(trips[0].destinations), ['八丁堀']);
 assert.match(arrivalsMarkup(trips[0], target.stops, 'ja', stop => stop), /紙屋町 .*<s[^>]*>10:09着<\/s> .*停車取りやめ/);
 assert.deepEqual(upcomingGuidance(trips, target.stops).groups.map(group => group.platforms), [[], ['3']]);
 const wrongTime = {...alert, impacts: [{start: now + 800}]};
 assert.equal(Object.keys(serviceSearch([], {alertOk: true, alerts: [wrongTime]}).trips[0].destinations).length, 2);
});

test('new and replacement trips need usable stop times and honor the four-stop limit', () => {
 const stop = (stopId, sequence, at) => ({stopId, sequence, relationship: 0, arrival: {time: midnight + at}, departure: {time: midnight + at}});
 const stops = [stop('station', 10, 36120), stop('kami', 30, 36400)];
 const extra = {...update, routeId: 'route', tripId: 'extra', relationship: 8, stops};
 assert.deepEqual(serviceSearch([extra]).trips.map(trip => trip.id), ['t', 'extra']);
 const [added] = serviceSearch([extra]).trips.filter(trip => trip.id === 'extra');
 assert.match(departureMarkup(added, 'ja'), /10:02<\/span><small[^>]*>臨時便<\/small>/);
 for (const relationship of [1, 6]) {
  assert.match(departureMarkup({...added, extra: relationship}, 'ja'), /臨時便/);
 }
 const replacement = {...extra, tripId: 't', relationship: 5};
 const replaced = serviceSearch([replacement]);
 assert.deepEqual(replaced.trips.map(trip => [trip.id, trip.extra]), [['t', 5]]);
 assert.equal(replaced.trips[0].change.oldDeparture, 36060);
 assert.equal(replaced.service.changes.length, 0);
 assert.match(departureMarkup(replaced.trips[0], 'ja'), /class="prediction-label extra-trip-label service-change-text">代替便/);
 assert.match(departureMarkup(replaced.trips[0], 'ja'), /10:02<\/span>.*<s[^>]*>10:01<\/s>/);
 const long = [stops[0], ...[11, 12, 13, 14].map(i => stop('intermediate', i, 36200)), stops[1]];
 assert.deepEqual(serviceSearch([{...extra, stops: long}]).trips.map(trip => trip.id), ['t']);
 assert.deepEqual(serviceSearch([{...extra, stops: [stops[0], {...stops[1], dropOff: 1}]}]).trips.map(trip => trip.id), ['t']);
 const shifted = {...update, stops: [{assignedStopId: 'moved', sequence: 2, relationship: 2}]};
 const [moved] = serviceSearch([shifted]).trips;
 assert.equal(moved.platform, '21');
 assert.match(platformMarkup(moved), /<s[^>]*>3<\/s><span[^>]*>21<\/span>/);
 assert.match(departureMarkup(moved, 'ja'), /のりば変更/);
 const incomplete = serviceSearch([{...replacement, stops: []}]);
 assert.equal(incomplete.trips.length, 0);
 assert.equal(incomplete.service.changes[0].unavailable, 'replacementUnknown');
});

test('skipping the origin or both destinations keeps a distinct unavailable row', () => {
 const atOrigin = {...update, stops: [{...update.stops[0], relationship: 1}]};
 const origin = serviceSearch([atOrigin]);
 assert.equal(origin.trips.length, 0);
 assert.equal(origin.service.changes[0].unavailable, 'boardingSkipped');
 const atDestinations = {...update, stops: [
  {...update.stops[1], relationship: 1}, {stopId: 'hachi', sequence: 5, relationship: 1},
 ]};
 const destinations = serviceSearch([atDestinations]);
 assert.equal(destinations.trips.length, 0);
 assert.equal(destinations.service.changes[0].unavailable, 'destinationsSkipped');
 assert.match(arrivalsMarkup(destinations.service.changes[0], target.stops, 'ja', stop => stop), /八丁堀 .*停車取りやめ/);
});
