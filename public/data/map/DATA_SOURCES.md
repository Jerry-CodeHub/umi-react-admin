# 地图演示数据：来源与许可

本目录的文件都由公开、可再分发的数据加工而来，不需要任何账号或 token。

- 下载：`.github/workflows/map-data.yml` 在 GitHub Actions 里运行 `scripts/map-data/fetch_raw.py`，把裁剪后的原始抽取推到孤立分支 `map-data-staging`（含 `manifest.json`：下载地址、字节数、SHA-256）。
- 加工：`node scripts/map-data/build.mjs --staging <map-data-staging 的文件目录>`，不联网、确定性输出。

## la-cells.json：洛杉矶盆地基站

- 来源：[OpenCelliD](https://opencellid.org/) 的 cell_towers 全量导出，取自 Hugging Face 公开镜像 `yuiseki/opencellid` 的 2026-10-06 快照（镜像逐字节保存官方导出）。
- 许可：**CC BY-SA 4.0**，署名「OpenCelliD Project」。本文件是该数据的衍生作品，按相同许可再分发。
- 范围：经度 -118.70 至 -117.70，纬度 33.60 至 34.40（洛杉矶、长滩、圣莫尼卡、帕萨迪纳）。
- 加工：丢弃坐标缺失或制式不明的记录；按 PLMN（mcc-mnc）归到 T-Mobile（含已并入的 Sprint 网号）、AT&T（含 FirstNet）、Verizon、Boost Mobile。坐标是 OpenCelliD 用众包测量估算的小区位置，不是铁塔的精确位置；`range` 是它估算的覆盖半径。

## us-cell-grid.json：全美基站密度

- 来源与许可同上（mcc 310 至 316 的全部记录），**CC BY-SA 4.0**。
- 加工：按 0.05° 网格计数，分 5G NR、LTE、2G/3G 三类。
- 清洗：比周围 8 个格子的最大值高 8 倍以上、且超过 500 个的格子视为单台设备批量误报，整格剔除。本次剔除 3 格，列在文件的 `meta.droppedAnomalies` 里（圣迭戈拉霍亚 16,430 个、密西西比州南部 1,900 个、南达科他州西部 1,582 个）。

## lalb-ais.json：洛杉矶港 / 长滩港船舶航迹

- 来源：NOAA Office for Coastal Management 与美国海岸警卫队发布的 Nationwide AIS 2024，当日文件 `ais-2024-06-12.csv.zst`（NOAA InPort 元数据 73064 列出的下载地址）。
- 许可：美国政府作品，**CC0 1.0 / 公有领域**。署名「NOAA Office for Coastal Management」。
- 范围：2024-06-12 15:00 至 18:00 UTC（当地上午 8 点至 11 点），经度 -118.40 至 -117.95，纬度 33.50 至 33.80（圣佩德罗湾、两港和进出港航道）。300 艘船，19,584 个点，约 1 分钟一个点。
- 加工：同一秒重复上报只留一条；航速 102.3、航向 360、艏向 511 是 AIS 规定的「不可用」，置为 null；IMO 号格式不对（如 IMO0000000）或校验位不符的置为 null；船型码按 ITU-R M.1371 归为货船、油轮、客船、拖轮等大类。
- 说明：NOAA 的 ERDDAP 服务 AIS2024_AIS 也能按范围查询，但那份数据经过抽稀（同一窗口只有 37 艘各一个点），画不出航迹，只作取数兜底；加工脚本遇到兜底数据会直接报错。

## la-drive.json：路测路线

- 来源：OSRM 公开演示服务（router.project-osrm.org）按 OpenStreetMap 道路算出的驾车路线，起点圣佩德罗 Harbor Blvd 世界邮轮中心（-118.2775, 33.7475），终点市中心 Figueroa St / 11th St（-118.2673, 34.0430）。经 CA-47 和 I-110 港湾高速（含一段 Harbor Transitway 快车道），全长 35.6 公里，OSRM 估算车程 28 分 50 秒。
- 许可：路线几何来自 OpenStreetMap，**ODbL 1.0**，署名「© OpenStreetMap contributors」。
- 加工：保留整条折线（569 个点）和逐段用时，累计成到达各点的车程；按 OSRM 的转向步骤记下道路编号和路名，没有路名的步骤是匝道。
- 说明：路测页上的信号不是这份数据的一部分，是页面按 COST-231 Hata 模型对 la-cells.json 的基站实时算的估计值，界面上有标注。

## us-places.json：美国主要居民点

- 来源：Natural Earth 1:10m 居民点 `ne_10m_populated_places.geojson`（GitHub nvkelso/natural-earth-vector 主分支）。
- 许可：**公有领域**，署名「Made with Natural Earth」（自愿）。
- 加工：只留美国、都市区人口（`POP_MAX`）10 万以上的 281 个点，保留英文名、中文名、州名、人口和坐标（4 位小数）。
- 用途：给全美密度格子配最近的城市名，人口只作排序参考，不参与任何统计。

## 文件格式

前四个 JSON 都是列式整数数组，经纬度、时间做了差分编码（第 i 项 = 原值 i − 原值 i−1），比直接写原值小约四成；各文件 `meta.encoding` 写明了每一列的含义。页面在浏览器里还原，不需要额外的库。
