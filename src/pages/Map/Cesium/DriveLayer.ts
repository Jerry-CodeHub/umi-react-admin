/**
 * 路测回放的三维图层，画法参考 TEMS、Nemo 等路测分析软件的地图视图：
 * - 路线按每秒样本的 RSRP 分档上色（深色描边垫底），数据缺口画成灰色；
 * - 车画成指向行驶方向的箭头，车与服务基站之间拉一条连线（路测软件里的「服务小区连线」）；
 * - 这家运营商这种制式在路线附近的基站画成小点，当过服务站的稍大，当前服务站加白圈并标出基站号；
 * - 每次切换在路线上打一个白点。
 * 全部用 Primitive 集合，不建 Entity；回放时每帧只挪车、连线和服务站高亮。
 * 路线各段按颜色排序后加入折线集合：同色相邻的段合成一次绘制（几百次 draw call → 最多 6 次）；
 * 悬停拾取先用经纬度网格筛出光标附近的样本，再算这几个的屏幕坐标，不再每次投影整条路线。
 */
import { buildLonLatIndex, is3d, metersPerPixel, type LonLatIndex } from '@/components/CesiumViewer/screenPick';
import * as Cesium from 'cesium';
import { OPERATOR_COLOR } from '../Shared/cellData';
import { positionAt, RSRP_BINS, rsrpBin, smoothSeries, type DriveAnalysis, type DriveRoute } from '../Shared/driveData';

const ROUTE_HEIGHT_M = 4;
/** 天线挂高：连线连到站点上空，看起来像连到铁塔顶上 */
const ANTENNA_HEIGHT_M = 35;
const GAP_COLOR = '#6b7280';

const makeCanvas = (size: number, draw: (ctx: CanvasRenderingContext2D) => void) => {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx);
  return canvas;
};

const CAR = () =>
  makeCanvas(48, (ctx) => {
    ctx.beginPath();
    ctx.moveTo(24, 4);
    ctx.lineTo(38, 42);
    ctx.lineTo(24, 34);
    ctx.lineTo(10, 42);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(8,14,24,0.95)';
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  });

const at = (lon: number, lat: number, h = ROUTE_HEIGHT_M) => Cesium.Cartesian3.fromDegrees(lon, lat, h);
/** 悬停时离路线多少像素以内算命中 */
const PICK_PX = 14;

export interface DriveLayer {
  setAnalysis: (a: DriveAnalysis) => void;
  update: (sec: number) => void;
  /** 车当前位置（跟车镜头用） */
  carPosition: () => Cesium.Cartesian3 | undefined;
  /** 屏幕坐标附近的样本下标（悬停、点击跳转用），离路线太远时返回 undefined */
  pickSample: (windowPos: Cesium.Cartesian2) => number | undefined;
  destroy: () => void;
}

export const createDriveLayer = (viewer: Cesium.Viewer, route: DriveRoute, labelFont: string): DriveLayer => {
  const { scene } = viewer;
  const casing = scene.primitives.add(new Cesium.PolylineCollection());
  const lines = scene.primitives.add(new Cesium.PolylineCollection());
  const link = scene.primitives.add(new Cesium.PolylineCollection());
  const points = scene.primitives.add(new Cesium.PointPrimitiveCollection());
  const billboards = scene.primitives.add(new Cesium.BillboardCollection({ scene }));
  const labels = scene.primitives.add(new Cesium.LabelCollection({ scene }));

  const car = billboards.add({
    position: Cesium.Cartesian3.ZERO,
    image: CAR(),
    width: 26,
    height: 26,
    alignedAxis: Cesium.Cartesian3.UNIT_Z,
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
  });
  const linkLine = link.add({
    positions: [Cesium.Cartesian3.ZERO, Cesium.Cartesian3.UNIT_X],
    width: 2,
    material: Cesium.Material.fromType('Color', { color: Cesium.Color.WHITE.withAlpha(0.9) }),
    show: false,
  });
  const servingMark = points.add({
    position: Cesium.Cartesian3.ZERO,
    pixelSize: 13,
    color: Cesium.Color.WHITE,
    outlineColor: Cesium.Color.fromCssColorString('#0b1220'),
    outlineWidth: 3,
    show: false,
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
  });
  const servingLabel = labels.add({
    position: Cesium.Cartesian3.ZERO,
    text: '',
    font: labelFont,
    fillColor: Cesium.Color.WHITE,
    outlineColor: Cesium.Color.fromCssColorString('#0b1220'),
    outlineWidth: 4,
    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
    pixelOffset: new Cesium.Cartesian2(12, -12),
    horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
    show: false,
  });

  // 路线描边一次画好：路线不随运营商变
  casing.add({
    positions: Array.from(route.lon, (lon, i) => at(lon, route.lat[i])),
    width: 11,
    material: Cesium.Material.fromType('Color', { color: Cesium.Color.fromCssColorString('#05080f').withAlpha(0.75) }),
  });

  let analysis: DriveAnalysis | undefined;
  let samplePositions: Cesium.Cartesian3[] = [];
  let sampleIndex: LonLatIndex | undefined;
  let everyOther: number[] = [];
  let siteMarks: Cesium.PointPrimitive[] = [];
  let lastServing = -2;
  let lastSec = Number.NaN;

  const setAnalysis = (a: DriveAnalysis) => {
    analysis = a;
    lines.removeAll();
    siteMarks.forEach((p) => points.remove(p));
    samplePositions = Array.from(a.lon, (lon, k) => at(lon, a.lat[k]));
    sampleIndex = buildLonLatIndex(a.lon, a.lat);
    everyOther = Array.from({ length: Math.ceil(samplePositions.length / 2) }, (_, i) => i * 2);

    // 同一档颜色连成一段，段与段共用交界点，路线不断开；按 17 秒（约 400 米）滑动平均上色，路线上看得出成段的好坏
    const smooth = smoothSeries(a.rsrp, a.gap, 8);
    const colorKey = (k: number) => (a.gap[k] ? -1 : rsrpBin(smooth[k]));
    const segments: { key: number; from: number; to: number }[] = [];
    let start = 0;
    for (let k = 1; k <= samplePositions.length; k += 1) {
      if (k < samplePositions.length && colorKey(k) === colorKey(start)) continue;
      segments.push({ key: colorKey(start), from: start, to: Math.min(k + 1, samplePositions.length) });
      start = k;
    }
    // 按颜色排好再加：折线集合只合并「材质相同且相邻」的折线，同色排在一起才能一次画完
    segments
      .sort((x, y) => x.key - y.key || x.from - y.from)
      .forEach(({ key, from, to }) => {
        const css = key < 0 ? GAP_COLOR : RSRP_BINS[key].color;
        lines.add({
          positions: samplePositions.slice(from, to),
          width: 7,
          material: Cesium.Material.fromType('Color', { color: Cesium.Color.fromCssColorString(css) }),
        });
      });

    const brand = Cesium.Color.fromCssColorString(OPERATOR_COLOR[a.operator]);
    const used = new Set(a.usedSites);
    siteMarks = a.sites.map((site, i) =>
      points.add({
        position: at(site.lon, site.lat, 0),
        // 没当过服务站的只是背景：压小压淡，不和路线抢眼
        pixelSize: used.has(i) ? 7 : 3,
        color: brand.withAlpha(used.has(i) ? 0.95 : 0.22),
        outlineColor: Cesium.Color.fromCssColorString('#0b1220').withAlpha(0.8),
        outlineWidth: used.has(i) ? 1.5 : 0,
      }),
    );
    a.handovers.forEach((h) => {
      siteMarks.push(
        points.add({
          position: samplePositions[h.sec],
          // 切换点是路线上的小刻度，不和信号颜色抢：小白点、细描边
          pixelSize: 4,
          color: Cesium.Color.WHITE.withAlpha(0.9),
          outlineColor: Cesium.Color.fromCssColorString('#0b1220'),
          outlineWidth: 1,
          disableDepthTestDistance: 5000,
        }),
      );
    });
    lastServing = -2;
    lastSec = Number.NaN;
    scene.requestRender();
  };

  let carPos: Cesium.Cartesian3 | undefined;
  /** 服务站天线顶（连线终点），换服务站时才重算 */
  let servingTop: Cesium.Cartesian3 | undefined;

  const update = (sec: number) => {
    // 暂停时时钟每帧照样派发 onTick：时刻没变就什么都不改
    if (sec === lastSec) return;
    lastSec = sec;
    const p = positionAt(route, sec);
    carPos = Cesium.Cartesian3.fromDegrees(
      p.lon,
      p.lat,
      ROUTE_HEIGHT_M + 2,
      undefined,
      carPos ?? new Cesium.Cartesian3(),
    );
    car.position = carPos;
    car.rotation = -Cesium.Math.toRadians(p.heading);
    if (!analysis) return;
    const k = Math.min(analysis.serving.length - 1, Math.max(0, Math.round(sec)));
    const s = analysis.serving[k];
    const site = s >= 0 ? analysis.sites[s] : undefined;
    linkLine.show = !!site;
    servingMark.show = !!site;
    servingLabel.show = !!site;
    if (!site) return;
    if (s !== lastServing || !servingTop) {
      lastServing = s;
      servingTop = at(site.lon, site.lat, ANTENNA_HEIGHT_M);
      servingMark.position = at(site.lon, site.lat, 0);
      servingLabel.position = at(site.lon, site.lat, 0);
      servingLabel.text = `#${analysis.sites[s].node}`;
    }
    // 折线保存的是顶点数组的引用：每次给新数组、顶点拷贝一份，点数不变时集合只改这条线的顶点
    linkLine.positions = [Cesium.Cartesian3.clone(carPos), servingTop];
  };

  const scratch = new Cesium.Cartesian2();
  const scratchGround = new Cesium.Cartesian3();
  const scratchCarto = new Cesium.Cartographic();
  const nearestOf = (windowPos: Cesium.Cartesian2, candidates: ArrayLike<number>) => {
    let best: number | undefined;
    let bestD = PICK_PX * PICK_PX;
    for (let c = 0; c < candidates.length; c += 1) {
      const k = candidates[c];
      const screen = Cesium.SceneTransforms.worldToWindowCoordinates(scene, samplePositions[k], scratch);
      if (!screen) continue;
      const d = (screen.x - windowPos.x) ** 2 + (screen.y - windowPos.y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    return best;
  };
  const pickSample = (windowPos: Cesium.Cartesian2) => {
    if (!samplePositions.length) return undefined;
    // 二维、哥伦布视图下退回逐点投影（隔一个点取一个）
    if (!is3d(viewer) || !sampleIndex) return nearestOf(windowPos, everyOther);
    // 光标处的地面点 → 经纬度网格里取附近的样本；斜视时屏幕纵向一个像素对应的地面更长，半径放宽 3 倍
    const ground = viewer.camera.pickEllipsoid(windowPos, scene.globe.ellipsoid, scratchGround);
    if (!ground) return undefined;
    const carto = Cesium.Cartographic.fromCartesian(ground, scene.globe.ellipsoid, scratchCarto);
    if (!carto) return undefined;
    const lat = Cesium.Math.toDegrees(carto.latitude);
    const radiusM = (PICK_PX + 4) * metersPerPixel(viewer, ground) * 3;
    const radiusDeg = radiusM / (111_320 * Math.max(0.2, Math.cos(carto.latitude)));
    return nearestOf(windowPos, sampleIndex.near(Cesium.Math.toDegrees(carto.longitude), lat, radiusDeg));
  };

  return {
    setAnalysis,
    update,
    carPosition: () => carPos,
    pickSample,
    destroy: () => {
      [casing, lines, link, points, billboards, labels].forEach((c) => {
        if (!scene.isDestroyed()) scene.primitives.remove(c);
      });
    },
  };
};
