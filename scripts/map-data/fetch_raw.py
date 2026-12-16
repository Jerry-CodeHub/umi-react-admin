"""下载地图演示用的美国公开原始数据，裁剪成小文件（只在 CI 的 map-data 工作流里跑，见 .github/workflows/map-data.yml）。

不需要任何账号或 token：
- OpenCelliD 基站（CC BY-SA 4.0）：Hugging Face 公开镜像 yuiseki/opencellid 的 2026-10-06 快照，
  镜像逐字节保存 OpenCelliD 官方导出，并把同样的行转成 GeoParquet（来源见其 provenance.yaml）。
- NOAA 全国 AIS 2024（CC0 1.0）：MarineCadastre 发布的当日文件 csv2/csv2024/ais-YYYY-MM-DD.csv.zst
  （NOAA 元数据 InPort 73064 列出的下载地址，原始约 1 分钟一个点）；取不到时退回 NOAA PMEL 的 ERDDAP 服务 AIS2024_AIS。实测 ERDDAP 那份是抽稀过的
  （2024-06-12 三小时港区只有 37 艘各 1 个点），画不出航迹，所以只作兜底，并在 manifest 里标出。

- 路测路线（ODbL，© OpenStreetMap 贡献者）：OSRM 公开演示服务按 OSM 道路算出的驾车路线，
  洛杉矶港世界邮轮中心 → I-110 港湾高速 → 洛杉矶市中心，带逐段距离、用时和路名；主服务取不到时换 FOSSGIS 的 OSRM。

产物写到 --out 目录：cells_us_grid.csv.gz、cells_la.csv.gz、ais_lalb.csv.gz、route_i110.json.gz、manifest.json。
--only 只重取一项时，其余文件保持目录里原有的那份，manifest 在原有基础上更新。
用法：python -I scripts/map-data/fetch_raw.py --out <目录>
"""

import argparse
import datetime as dt
import gzip
import hashlib
import json
import os
import shutil
import tempfile
import urllib.parse
import urllib.request

import duckdb

CELLS_URL = (
    'https://huggingface.co/datasets/yuiseki/opencellid/resolve/main/'
    'parquet/2026-10-06/cell_towers.parquet'
)
# 洛杉矶盆地（含长滩、圣莫尼卡、帕萨迪纳）
LA_BBOX = (-118.70, 33.60, -117.70, 34.40)
# 洛杉矶港与长滩港（圣佩德罗湾）及进出港航道
PORT_BBOX = (-118.40, 33.50, -117.95, 33.80)
# 2024-06-12（周三）08:00—11:00 太平洋夏令时
AIS_START = '2024-06-12T15:00:00Z'
AIS_END = '2024-06-12T18:00:00Z'
AIS_DAY = '2024-06-12'
AIS_DAILY = f'https://noaaocm.blob.core.windows.net/ais/csv2/csv2024/ais-{AIS_DAY}.csv.zst'
ERDDAP = 'https://data.pmel.noaa.gov/pmel/erddap/tabledap/AIS2024_AIS.csv0'
AIS_COLUMNS = [
    'MMSI', 'time', 'Lat', 'Lon', 'SOG', 'COG', 'Heading', 'VesselName', 'IMO', 'CallSign',
    'VesselType', 'Status', 'Length', 'Width', 'Draft', 'Cargo', 'TransceiverClass',
]
# 起点：圣佩德罗 Harbor Blvd 世界邮轮中心；终点：市中心 Figueroa St / 11th St
ROUTE_POINTS = [(-118.2775, 33.7475), (-118.2673, 34.0430)]
OSRM_HOSTS = [
    'https://router.project-osrm.org/route/v1/driving/',
    'https://routing.openstreetmap.de/routed-car/route/v1/driving/',
]
UA = {'User-Agent': 'umi-react-admin-map-data/1.0'}
# Natural Earth 1:10m 居民点（公有领域），只留美国的，给密度格子和范围统计配城市名
PLACES_URL = (
    'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/'
    'ne_10m_populated_places.geojson'
)
PLACE_FIELDS = ['NAME', 'NAME_ZH', 'ADM1NAME', 'POP_MAX', 'LATITUDE', 'LONGITUDE', 'NE_ID']


def sql_str(value):
    """把路径写成 SQL 字符串字面量：单引号要双写，否则路径里带引号就会拼坏语句"""
    return "'" + str(value).replace("'", "''") + "'"


def download(url, path):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=600) as res, open(path, 'wb') as out:
        shutil.copyfileobj(res, out, 1 << 20)
    digest = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            digest.update(chunk)
    return {'url': url, 'bytes': os.path.getsize(path), 'sha256': digest.hexdigest()}


def gzip_file(src, dst):
    with open(src, 'rb') as f, open(dst, 'wb') as raw, gzip.GzipFile(fileobj=raw, mode='wb', compresslevel=9, mtime=0) as g:
        shutil.copyfileobj(f, g)
    os.remove(src)


def cells(con, work, out, manifest):
    parquet = os.path.join(work, 'cell_towers.parquet')
    manifest['cells_source'] = download(CELLS_URL, parquet)
    con.execute(f"CREATE VIEW c AS SELECT * FROM read_parquet({sql_str(parquet)}) WHERE mcc BETWEEN 310 AND 316")
    # 全美：按 0.05° 格汇总（只为算六边形密度，不保留单个基站）
    grid = os.path.join(out, 'cells_us_grid.csv')
    con.execute(
        f"""COPY (
          SELECT round(round(lon / 0.05) * 0.05, 2) AS lon, round(round(lat / 0.05) * 0.05, 2) AS lat,
                 count(*) AS cells,
                 count(*) FILTER (WHERE radio = 'NR') AS nr,
                 count(*) FILTER (WHERE radio = 'LTE') AS lte,
                 count(*) FILTER (WHERE radio IN ('UMTS', 'GSM', 'CDMA')) AS legacy
          FROM c WHERE lon BETWEEN -180 AND -60 AND lat BETWEEN 15 AND 72
          GROUP BY 1, 2 ORDER BY 2, 1
        ) TO {sql_str(grid)} (HEADER)"""
    )
    w, s, e, n = LA_BBOX
    la = os.path.join(out, 'cells_la.csv')
    con.execute(
        f"""COPY (
          SELECT radio, mcc, net, area, cell, unit, round(lon, 6) AS lon, round(lat, 6) AS lat,
                 range, samples, created, updated
          FROM c WHERE lon BETWEEN {w} AND {e} AND lat BETWEEN {s} AND {n}
          ORDER BY mcc, net, area, cell
        ) TO {sql_str(la)} (HEADER)"""
    )
    manifest['cells_us_grid_rows'] = con.execute(f"SELECT count(*) FROM read_csv({sql_str(grid)})").fetchone()[0]
    manifest['cells_la_rows'] = con.execute(f"SELECT count(*) FROM read_csv({sql_str(la)})").fetchone()[0]
    manifest['cells_us_total'] = con.execute('SELECT count(*) FROM c').fetchone()[0]
    gzip_file(grid, grid + '.gz')
    gzip_file(la, la + '.gz')
    os.remove(parquet)


def ais_erddap(work):
    w, s, e, n = PORT_BBOX
    query = ','.join(AIS_COLUMNS) + '&' + '&'.join(
        urllib.parse.quote(c, safe='=')
        for c in [
            f'time>={AIS_START}', f'time<{AIS_END}',
            f'Lat>={s}', f'Lat<={n}', f'Lon>={w}', f'Lon<={e}',
        ]
    )
    path = os.path.join(work, 'ais.csv')
    info = download(f'{ERDDAP}?{query}', path)
    return path, info


def ais_daily_file(work):
    # DuckDB 按扩展名自动解 zstd
    path = os.path.join(work, f'ais-{AIS_DAY}.csv.zst')
    return path, download(AIS_DAILY, path)


# 当日文件（csv2）与 ERDDAP 的列名写法不同：按候选名不分大小写匹配，缺列时报出实际表头
AIS_FIELDS = {
    'mmsi': ['mmsi'],
    'time': ['base_date_time', 'basedatetime', 'time'],
    'lat': ['latitude', 'lat'],
    'lon': ['longitude', 'lon'],
    'sog': ['sog'],
    'cog': ['cog'],
    'heading': ['heading'],
    'name': ['vessel_name', 'vesselname'],
    'imo': ['imo'],
    'callsign': ['call_sign', 'callsign'],
    'vessel_type': ['vessel_type', 'vesseltype'],
    'status': ['status'],
    'length': ['length'],
    'width': ['width'],
    'draft': ['draft'],
    'class': ['transceiver', 'transceiver_class', 'transceiverclass'],
}


def pick_columns(header):
    lower = {h.lower(): h for h in header}
    picked = {}
    for field, names in AIS_FIELDS.items():
        found = next((lower[n] for n in names if n in lower), None)
        if found is None:
            raise KeyError(f'AIS column {field!r} not in header {header!r}')
        picked[field] = '"' + found.replace('"', '""') + '"'
    return picked


def ais(con, work, out, manifest):
    try:
        path, info = ais_daily_file(work)
        manifest['ais_source'] = info | {'via': 'daily-file'}
        src = f"read_csv({sql_str(path)}, header=true, all_varchar=true)"
    except Exception as err:  # 当日文件取不到时退回 ERDDAP（抽稀数据，只够兜底）
        # 抽稀数据画不出航迹，build.mjs 也会拒收；默认直接失败，免得工作流把暂存分支上的好数据覆盖掉
        if os.environ.get('MAP_DATA_ALLOW_DECIMATED') != '1':
            raise RuntimeError('AIS daily file unavailable; set MAP_DATA_ALLOW_DECIMATED=1 to fall back to ERDDAP') from err
        manifest['ais_daily_error'] = repr(err)[:300]
        path, info = ais_erddap(work)
        manifest['ais_source'] = info | {'via': 'erddap', 'note': 'decimated, not enough for tracks'}
        src = f"read_csv({sql_str(path)}, header=false, names={AIS_COLUMNS!r}, all_varchar=true)"
    header = [row[0] for row in con.execute(f'DESCRIBE SELECT * FROM {src}').fetchall()]
    manifest['ais_header'] = header
    c = pick_columns(header)
    t = f"CAST({c['time']} AS TIMESTAMP)"
    lat, lon = f"TRY_CAST({c['lat']} AS DOUBLE)", f"TRY_CAST({c['lon']} AS DOUBLE)"
    w, s, e, n = PORT_BBOX
    dst = os.path.join(out, 'ais_lalb.csv')
    con.execute(
        f"""COPY (
          SELECT {c['mmsi']} AS mmsi, strftime({t}, '%Y-%m-%dT%H:%M:%SZ') AS time,
                 {lat} AS lat, {lon} AS lon,
                 TRY_CAST({c['sog']} AS DOUBLE) AS sog, TRY_CAST({c['cog']} AS DOUBLE) AS cog,
                 TRY_CAST({c['heading']} AS DOUBLE) AS heading, {c['name']} AS name, {c['imo']} AS imo,
                 {c['callsign']} AS callsign, TRY_CAST({c['vessel_type']} AS INTEGER) AS vessel_type,
                 TRY_CAST({c['status']} AS INTEGER) AS status, TRY_CAST({c['length']} AS DOUBLE) AS length,
                 TRY_CAST({c['width']} AS DOUBLE) AS width, TRY_CAST({c['draft']} AS DOUBLE) AS draft,
                 {c['class']} AS class
          FROM {src}
          WHERE {t} >= TIMESTAMP '{AIS_START[:-1]}' AND {t} < TIMESTAMP '{AIS_END[:-1]}'
            AND {lat} BETWEEN {s} AND {n} AND {lon} BETWEEN {w} AND {e}
          ORDER BY mmsi, time
        ) TO {sql_str(dst)} (HEADER)"""
    )
    manifest['ais_rows'] = con.execute(f"SELECT count(*) FROM read_csv({sql_str(dst)})").fetchone()[0]
    manifest['ais_vessels'] = con.execute(f"SELECT count(DISTINCT mmsi) FROM read_csv({sql_str(dst)})").fetchone()[0]
    gzip_file(dst, dst + '.gz')
    os.remove(path)


def route(out, manifest):
    coords = ';'.join(f'{lon},{lat}' for lon, lat in ROUTE_POINTS)
    query = '?overview=full&geometries=geojson&steps=true&annotations=distance,duration,speed'
    errors = []
    for host in OSRM_HOSTS:
        url = host + coords + query
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=120) as res:
                body = res.read()
            data = json.loads(body)
            if data.get('code') != 'Ok':
                raise ValueError(data.get('code'))
            break
        except Exception as err:  # 换下一个 OSRM 服务
            errors.append(f'{host}: {err!r}'[:300])
    else:
        manifest['route_errors'] = errors
        raise RuntimeError('no OSRM host answered')
    r = data['routes'][0]
    names = []
    for leg in r['legs']:
        for step in leg['steps']:
            label = step.get('ref') or step.get('name') or ''
            if label and (not names or names[-1] != label):
                names.append(label)
    manifest['route_source'] = {
        'url': url, 'bytes': len(body), 'sha256': hashlib.sha256(body).hexdigest(),
        'distance_m': r['distance'], 'duration_s': r['duration'], 'roads': names,
        'points': len(r['geometry']['coordinates']), 'data_version': data.get('data_version'),
    }
    if errors:
        manifest['route_errors'] = errors
    with gzip.open(os.path.join(out, 'route_i110.json.gz'), 'wb', compresslevel=9) as g:
        g.write(body)


def places(work, out, manifest):
    path = os.path.join(work, 'places.geojson')
    download(PLACES_URL, path)
    with open(path, 'rb') as f:
        body = f.read()
    data = json.loads(body)
    rows = [{k: feat['properties'].get(k) for k in PLACE_FIELDS}
            for feat in data['features'] if feat['properties'].get('ADM0_A3') == 'USA']
    manifest['places_source'] = {
        'url': PLACES_URL, 'bytes': len(body), 'sha256': hashlib.sha256(body).hexdigest(), 'us_places': len(rows),
    }
    with gzip.open(os.path.join(out, 'places_us.json.gz'), 'wb', compresslevel=9) as g:
        g.write(json.dumps(rows, ensure_ascii=False).encode('utf-8'))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--out', required=True)
    parser.add_argument('--only', choices=['cells', 'ais', 'route', 'places'])
    args = parser.parse_args()
    out = os.path.abspath(args.out)
    os.makedirs(out, exist_ok=True)
    # 每次一个新的临时目录：上次中断留下的半截下载不会被误用
    work = tempfile.mkdtemp(prefix='.work-', dir=out)
    old = os.path.join(out, 'manifest.json')
    manifest = {}
    if args.only and os.path.exists(old):
        with open(old) as f:
            manifest = json.load(f)
    manifest |= {'fetched_at': dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),
                'la_bbox': LA_BBOX, 'port_bbox': PORT_BBOX, 'ais_window': [AIS_START, AIS_END]}
    con = duckdb.connect()
    if args.only in (None, 'cells'):
        cells(con, work, out, manifest)
    if args.only in (None, 'ais'):
        ais(con, work, out, manifest)
    if args.only in (None, 'route'):
        route(out, manifest)
    if args.only in (None, 'places'):
        places(work, out, manifest)
    shutil.rmtree(work)
    with open(os.path.join(out, 'manifest.json'), 'w') as f:
        json.dump(manifest, f, indent=2)
    print(json.dumps(manifest, indent=2))


if __name__ == '__main__':
    main()
