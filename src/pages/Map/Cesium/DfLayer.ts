/**
 * 测向页的三维图层（船本身沿用海上态势页的图层）：
 * - 三个测向站：站点、站名、无线电视距圈（虚线，超出就收不到船上的 AIS）；
 * - 选中的船：每个站一条测得的方位线，交会点（十字）和 95% 误差椭圆，交会点到自报位置的连线；
 * - 所有「位置对不上」的船套一个红圈，一眼看出该查哪艘。
 *
 * 全部用 Primitive 集合画（点、标签、折线各一个集合），不建 Entity：回放时读数每 250ms 变一次，
 * Entity 每次换属性都要走 GeometryUpdater 重建批次（椭圆面还要送 Web Worker 三角化）；
 * 这里折线、点只改位置，椭圆面换成同步建好的一个小 Primitive。
 */
import { requestFrame } from '@/components/CesiumViewer';
import * as Cesium from 'cesium';
import { horizonKm, type DfReading, type DfStation } from '../Shared/dfModel';

const KM_PER_DEG_LAT = 110.574;
const kmPerDegLon = (lat: number) => 111.32 * Math.cos((lat * Math.PI) / 180);
/** 方位线画到船后面再多出这么多，交会处看得清 */
const RAY_OVERSHOOT = 1.3;

export const STATION_COLORS = ['#69b1ff', '#ffd666', '#ff9c6e'];
const OK = '#52c41a';
const BAD = '#ff4d4f';

const offsetPoint = (lon: number, lat: number, eastKm: number, northKm: number) =>
  Cesium.Cartesian3.fromDegrees(lon + eastKm / kmPerDegLon(lat), lat + northKm / KM_PER_DEG_LAT, 4);

/**
 * 方位线加密成固定点数：只连两个端点时，几十公里的弦中段会沉到海面下（原来 Entity 按测地线细分）。
 * 点数固定，换位置时折线集合只改顶点、不重建；最长约 130 公里，每段不到 3 公里，弦下沉不到 0.2 米
 */
const RAY_STEPS = 48;
const densify = (lon0: number, lat0: number, lon1: number, lat1: number) => {
  const steps = RAY_STEPS;
  return Array.from({ length: steps + 1 }, (_, i) =>
    Cesium.Cartesian3.fromDegrees(lon0 + ((lon1 - lon0) * i) / steps, lat0 + ((lat1 - lat0) * i) / steps, 4),
  );
};

/** 地面上的圆（视距圈） */
const circlePositions = (lon: number, lat: number, km: number) =>
  Array.from({ length: 121 }, (_, i) => {
    const a = (i / 120) * Math.PI * 2;
    return offsetPoint(lon, lat, km * Math.sin(a), km * Math.cos(a));
  });

export interface DfLayer {
  setReading(reading: DfReading | undefined): void;
  setFlags(points: [number, number][]): void;
  destroy(): void;
}

export const createDfLayer = (viewer: Cesium.Viewer, stations: DfStation[], names: string[], font: string): DfLayer => {
  const { scene } = viewer;
  const lines = scene.primitives.add(new Cesium.PolylineCollection()) as Cesium.PolylineCollection;
  const points = scene.primitives.add(new Cesium.PointPrimitiveCollection()) as Cesium.PointPrimitiveCollection;
  const labels = scene.primitives.add(new Cesium.LabelCollection({ scene })) as Cesium.LabelCollection;
  const flags = scene.primitives.add(new Cesium.PointPrimitiveCollection()) as Cesium.PointPrimitiveCollection;
  const outline = Cesium.Color.fromCssColorString('#08101c');
  const red = Cesium.Color.fromCssColorString(BAD);
  const okColor = Cesium.Color.fromCssColorString(OK);

  stations.forEach((st, k) => {
    const color = Cesium.Color.fromCssColorString(STATION_COLORS[k]);
    const position = Cesium.Cartesian3.fromDegrees(st.lon, st.lat, 4);
    points.add({
      position,
      pixelSize: 11,
      color,
      outlineColor: outline,
      outlineWidth: 2,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    });
    labels.add({
      position,
      text: `▲ ${names[k]}`,
      font,
      // 深色胶囊底 + 站色文字：站名压在船群上也读得清（原来的描边字和船的颜色搅在一起）
      fillColor: color,
      showBackground: true,
      backgroundColor: Cesium.Color.fromCssColorString('rgba(8, 16, 28, 0.85)'),
      backgroundPadding: new Cesium.Cartesian2(7, 4),
      style: Cesium.LabelStyle.FILL,
      // Entity 标签默认水平居中，标签集合默认靠左：显式写上，站名位置不变
      horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
      verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
      pixelOffset: new Cesium.Cartesian2(0, -12),
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    });
    lines.add({
      positions: circlePositions(st.lon, st.lat, horizonKm(st.heightM)),
      width: 1.5,
      material: Cesium.Material.fromType('PolylineDash', { color: color.withAlpha(0.45), dashLength: 14 }),
    });
  });

  // 选中船的叠加层：先建好，更新时只换位置
  const rays = stations.map((_, k) =>
    lines.add({
      show: false,
      positions: [],
      width: 2,
      material: Cesium.Material.fromType('PolylineGlow', {
        color: Cesium.Color.fromCssColorString(STATION_COLORS[k]),
        glowPower: 0.16,
      }),
    }),
  );
  // 椭圆边线两种颜色各备一条，切换时只换显隐，不换材质（换材质会让整个折线集合重建）
  const edges = {
    ok: lines.add({
      show: false,
      positions: [],
      width: 2,
      material: Cesium.Material.fromType('Color', { color: okColor }),
    }),
    bad: lines.add({
      show: false,
      positions: [],
      width: 2,
      material: Cesium.Material.fromType('Color', { color: red }),
    }),
  };
  const link = lines.add({
    show: false,
    positions: [],
    width: 2,
    material: Cesium.Material.fromType('PolylineDash', { color: Cesium.Color.WHITE, dashLength: 8 }),
  });
  const fix = points.add({
    show: false,
    position: Cesium.Cartesian3.ZERO,
    pixelSize: 9,
    color: Cesium.Color.WHITE,
    outlineColor: outline,
    outlineWidth: 2,
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
  });
  const reported = points.add({
    show: false,
    position: Cesium.Cartesian3.ZERO,
    pixelSize: 18,
    color: Cesium.Color.TRANSPARENT,
    outlineColor: Cesium.Color.WHITE,
    outlineWidth: 2,
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
  });

  // 误差椭圆的半透明面：每次读数变了同步建一个小 Primitive（72 个顶点，三角化不到 1 毫秒），建好再换掉旧的
  let fill: Cesium.Primitive | undefined;
  const removeFill = () => {
    if (fill && !scene.isDestroyed()) scene.primitives.remove(fill);
    fill = undefined;
  };
  const setFill = (ring: Cesium.Cartesian3[], color: Cesium.Color) => {
    removeFill();
    // 几何在这里同步算好：退化的椭圆（面积太小、三角化失败）直接不画面，而不是在渲染循环里抛错
    let geometry: Cesium.Geometry | undefined;
    try {
      geometry = Cesium.PolygonGeometry.createGeometry(
        new Cesium.PolygonGeometry({
          polygonHierarchy: new Cesium.PolygonHierarchy(ring),
          height: 0,
          vertexFormat: Cesium.PerInstanceColorAppearance.FLAT_VERTEX_FORMAT,
        }),
      );
    } catch {
      geometry = undefined;
    }
    if (!geometry) return;
    fill = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: new Cesium.GeometryInstance({
          geometry,
          attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(color.withAlpha(0.18)) },
        }),
        appearance: new Cesium.PerInstanceColorAppearance({ flat: true, translucent: true }),
        // 已经是算好的几何，只能同步建；同一帧就能画出来，不闪
        asynchronous: false,
      }),
    ) as Cesium.Primitive;
  };

  const hideFix = () => {
    edges.ok.show = false;
    edges.bad.show = false;
    link.show = false;
    fix.show = false;
    removeFill();
  };

  return {
    setReading(reading) {
      if (!reading) {
        rays.forEach((r) => {
          r.show = false;
        });
        reported.show = false;
        hideFix();
        requestFrame(viewer);
        return;
      }
      const used = new Set(reading.bearings.map((b) => b.station));
      rays.forEach((r, k) => {
        r.show = used.has(k);
      });
      reading.bearings.forEach((b) => {
        const st = stations[b.station];
        const t = (b.measured * Math.PI) / 180;
        const len = b.rangeKm * RAY_OVERSHOOT;
        // 终点与原来的 offsetPoint 同一算法
        const endLon = st.lon + (len * Math.sin(t)) / kmPerDegLon(st.lat);
        const endLat = st.lat + (len * Math.cos(t)) / KM_PER_DEG_LAT;
        rays[b.station].positions = densify(st.lon, st.lat, endLon, endLat);
      });
      const reportedAt = Cesium.Cartesian3.fromDegrees(reading.lon, reading.lat, 4);
      reported.show = true;
      reported.position = reportedAt;
      const f = reading.fix;
      if (!f) {
        hideFix();
        requestFrame(viewer);
        return;
      }
      const color = f.mismatch ? red : okColor;
      const o = (f.orientationDeg * Math.PI) / 180;
      const a = f.semiMajorM / 1000;
      const b = f.semiMinorM / 1000;
      const ring = Array.from({ length: 73 }, (_, i) => {
        const th = (i / 72) * Math.PI * 2;
        const u = a * Math.cos(th);
        const v = b * Math.sin(th);
        // 长轴方向 (sin o, cos o)，短轴 (cos o, -sin o)
        return offsetPoint(f.lon, f.lat, u * Math.sin(o) + v * Math.cos(o), u * Math.cos(o) - v * Math.sin(o));
      });
      const edge = f.mismatch ? edges.bad : edges.ok;
      const other = f.mismatch ? edges.ok : edges.bad;
      edge.positions = ring;
      edge.show = true;
      other.show = false;
      setFill(ring.slice(0, -1), color);
      const at = Cesium.Cartesian3.fromDegrees(f.lon, f.lat, 4);
      fix.show = true;
      fix.position = at;
      fix.color = color;
      link.show = true;
      link.positions = [at, reportedAt];
      requestFrame(viewer);
    },
    setFlags(list) {
      // 原地复用红圈：多了才加、少了藏起来，不每次清空重建
      const existing = flags.length;
      list.forEach(([lon, lat], i) => {
        const position = Cesium.Cartesian3.fromDegrees(lon, lat, 4);
        if (i < existing) {
          const p = flags.get(i);
          p.position = position;
          p.show = true;
          return;
        }
        flags.add({
          position,
          pixelSize: 22,
          color: Cesium.Color.TRANSPARENT,
          outlineColor: red,
          outlineWidth: 2.5,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        });
      });
      for (let i = list.length; i < existing; i += 1) flags.get(i).show = false;
      requestFrame(viewer);
    },
    destroy() {
      if (viewer.isDestroyed()) return;
      removeFill();
      [lines, points, labels, flags].forEach((c) => scene.primitives.remove(c));
      requestFrame(viewer);
    },
  };
};
