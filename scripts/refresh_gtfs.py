"""Refresh the Hiroshima timetable from the operators' published GTFS archives."""
from argparse import ArgumentParser
from datetime import datetime, timedelta
import json
from pathlib import Path
from shutil import copyfileobj
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen
from zipfile import ZipFile
from zoneinfo import ZoneInfo

from build_data import build

ROOT = Path(__file__).resolve().parents[1]
FILE = ROOT / 'data/timetable.json'
SOURCES = {
    'current_data-hirobus.zip': 9,
    'current_data-hiroden.zip': 8,
    'current_data-hirokou.zip': 10,
    'current_data-jrchugoku.zip': 15,
}
REFERENCE_FROM = '20261108'
REFERENCE_TO = '20261114'


def update(data, directory, today):
    old = {}
    for index, feed in enumerate(data['feeds']):
        old.setdefault(feed['file'], []).append((feed, [
            trip for trip in data['trips'] if trip['feed'] == index
        ]))
    recent = (today - timedelta(days=45)).strftime('%Y%m%d')
    collected = []
    for name, operator in SOURCES.items():
        versions = {feed['info'][0]['feed_start_date']: (feed, trips)
                    for feed, trips in old[name]}
        try:
            folder = directory / str(operator)
            folder.mkdir()
            archive = folder / name
            url = f'https://ajt-mobusta-gtfs.mcapps.jp/static/{operator}/current_data.zip'
            request = Request(url, headers={'User-Agent': 'Busnavi/1.0 GTFS refresh'})
            with urlopen(request, timeout=45) as response, archive.open('wb') as target:
                copyfileobj(response, target)
            with ZipFile(archive) as source:
                assert {'stops.txt', 'routes.txt', 'stop_times.txt', 'trips.txt'} <= set(source.namelist())
            current = build(folder)
            feed, = current['feeds']
            info, *_ = feed['info']
            start, end = info['feed_start_date'], info['feed_end_date']
            if not current['trips'] or not start or start > end or end < today.strftime('%Y%m%d'):
                raise ValueError(f'usable timetable missing ({start}–{end})')
            if start >= max(versions):
                versions[start] = (feed, current['trips'])
            print(f'{name}: {start}–{end}')
        except Exception as error:
            print(f'::warning::{name}: {error}; retaining published data')
        starts = sorted(versions)
        for i, start in enumerate(starts):
            is_latest = i == len(starts) - 1
            covers_reference = start <= REFERENCE_TO and versions[start][0]['info'][0]['feed_end_date'] >= REFERENCE_FROM
            if is_latest or covers_reference or starts[i + 1] >= recent:
                collected.append(versions[start])
    feeds, trips = [], []
    for feed, departures in collected:
        trips.extend({**trip, 'feed': len(feeds)} for trip in departures)
        feeds.append(feed)
    return {**data, 'feeds': feeds, 'trips': trips}


def main():
    parser = ArgumentParser(description=__doc__)
    parser.parse_args()
    today = datetime.now(ZoneInfo('Asia/Tokyo')).date()
    prior = json.loads(FILE.read_text())
    with TemporaryDirectory() as folder:
        data = update(prior, Path(folder), today)
    if data != prior:
        pending = FILE.with_suffix('.tmp')
        pending.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')))
        pending.replace(FILE)


if __name__ == '__main__':
    main()
