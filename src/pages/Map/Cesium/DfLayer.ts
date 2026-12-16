/**
 * 测向页的三维图层（船本身沿用海上态势页的图层）：
 * - 三个测向站：站点、站名、无线电视距圈（虚线，超出就收不到船上的 AIS）；
 * - 选中的船：每个站一条测得的方位线，交会点（十字）和 95% 误差椭圆，交会点到自报位置的连线；
 * - 所有「位置对不上」的船套一个红圈，一眼看出该查哪艘。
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
  const layer = new Cesium.CustomDataSource('df');
  viewer.dataSources.add(layer);
  const flags = viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection()) as Cesium.PointPrimitiveCollection;
  const outline = Cesium.Color.fromCssColorString('#08101c');

  stations.forEach((st, k) => {
    const color = Cesium.Color.fromCssColorString(STATION_COLORS[k]);
    layer.entities.add({
      position: Cesium.Cartesian3.fromDegrees(st.lon, st.lat, 4),
      point: {
        pixelSize: 11,
        color,
        outlineColor: outline,
        outlineWidth: 2,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
      label: {
        text: names[k],
        font,
        fillColor: color,
        outlineColor: outline,
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -10),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });
    layer.entities.add({
      polyline: {
        positions: circlePositions(st.lon, st.lat, horizonKm(st.heightM)),
        width: 1.5,
        material: new Cesium.PolylineDashMaterialProperty({ color: color.withAlpha(0.45), dashLength: 14 }),
      },
    });
  });

  // 选中船的叠加层：先建好，更新时只换位置
  const rays = stations.map((_, k) =>
    layer.entities.add({
      show: false,
      polyline: {
        positions: [],
        width: 2,
        material: new Cesium.PolylineGlowMaterialProperty({
          color: Cesium.Color.fromCssColorString(STATION_COLORS[k]),
          glowPower: 0.16,
        }),
      },
    }),
  );
  const ellipse = layer.entities.add({
    show: false,
    polygon: { hierarchy: new Cesium.PolygonHierarchy([]), material: Cesium.Color.WHITE.withAlpha(0.12), height: 0 },
    polyline: { positions: [], width: 2, material: Cesium.Color.WHITE },
  });
  const link = layer.entities.add({
    show: false,
    polyline: {
      positions: [],
      width: 2,
      material: new Cesium.PolylineDashMaterialProperty({ color: Cesium.Color.WHITE, dashLength: 8 }),
    },
  });
  const fix = layer.entities.add({
    show: false,
    position: Cesium.Cartesian3.ZERO,
    point: {
      pixelSize: 9,
      color: Cesium.Color.WHITE,
      outlineColor: outline,
      outlineWidth: 2,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
  });
  const reported = layer.entities.add({
    show: false,
    position: Cesium.Cartesian3.ZERO,
    point: {
      pixelSize: 18,
      color: Cesium.Color.TRANSPARENT,
      outlineColor: Cesium.Color.WHITE,
      outlineWidth: 2,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
  });

  return {
    setReading(reading) {
      const showAll = (on: boolean) => {
        [ellipse, link, fix, reported].forEach((e) => {
          e.show = on;
        });
      };
      if (!reading) {
        rays.forEach((r) => {
          r.show = false;
        });
        showAll(false);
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
        rays[b.station].polyline!.positions = new Cesium.ConstantProperty([
          Cesium.Cartesian3.fromDegrees(st.lon, st.lat, 4),
          offsetPoint(st.lon, st.lat, len * Math.sin(t), len * Math.cos(t)),
        ]);
      });
      reported.show = true;
      reported.position = new Cesium.ConstantPositionProperty(
        Cesium.Cartesian3.fromDegrees(reading.lon, reading.lat, 4),
      );
      const f = reading.fix;
      if (!f) {
        ellipse.show = false;
        link.show = false;
        fix.show = false;
        requestFrame(viewer);
        return;
      }
      const color = Cesium.Color.fromCssColorString(f.mismatch ? BAD : OK);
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
      ellipse.show = true;
      ellipse.polygon!.hierarchy = new Cesium.ConstantProperty(new Cesium.PolygonHierarchy(ring));
      ellipse.polygon!.material = new Cesium.ColorMaterialProperty(color.withAlpha(0.18));
      ellipse.polyline!.positions = new Cesium.ConstantProperty(ring);
      ellipse.polyline!.material = new Cesium.ColorMaterialProperty(color);
      const at = Cesium.Cartesian3.fromDegrees(f.lon, f.lat, 4);
      fix.show = true;
      fix.position = new Cesium.ConstantPositionProperty(at);
      fix.point!.color = new Cesium.ConstantProperty(color);
      link.show = true;
      link.polyline!.positions = new Cesium.ConstantProperty([
        at,
        Cesium.Cartesian3.fromDegrees(reading.lon, reading.lat, 4),
      ]);
      requestFrame(viewer);
    },
    setFlags(points) {
      flags.removeAll();
      const red = Cesium.Color.fromCssColorString(BAD);
      points.forEach(([lon, lat]) =>
        flags.add({
          position: Cesium.Cartesian3.fromDegrees(lon, lat, 4),
          pixelSize: 22,
          color: Cesium.Color.TRANSPARENT,
          outlineColor: red,
          outlineWidth: 2.5,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        }),
      );
      requestFrame(viewer);
    },
    destroy() {
      if (viewer.isDestroyed()) return;
      viewer.dataSources.remove(layer, true);
      viewer.scene.primitives.remove(flags);
      requestFrame(viewer);
    },
  };
};
