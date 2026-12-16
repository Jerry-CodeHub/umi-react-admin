/**
 * 覆盖预测页的三维图层：
 * - 整片盆地的预测栅格贴在地面上（一张纹理，一次绘制），三种着色：信号强度分档、主服务站、重叠覆盖数；
 *   数据缺口留空，不画成「信号差」；
 * - 基站画成小白点，拉远时自动变淡；
 * - 点一下地图：落点打一个标记，到最强的三个站各拉一条线，线尾标出信号和距离。
 */
import { requestFrame } from '@/components/CesiumViewer';
import * as Cesium from 'cesium';
import type { CoverageResult, PointReading } from '../Shared/coverageModel';
import { RSRP_BINS, rsrpBin } from '../Shared/driveData';

export type CoverageMode = 'rsrp' | 'server' | 'overlap';

/** 主服务站的色板：相邻的站尽量不同色（Atoll 最佳服务小区图的做法），边界再描一圈深色 */
export const SERVER_PALETTE = [
  '#4e79a7',
  '#f28e2b',
  '#59a14f',
  '#e15759',
  '#76b7b2',
  '#edc948',
  '#b07aa1',
  '#ff9da7',
  '#9c755f',
  '#bab0ac',
];
export const OVERLAP_COLORS = ['#5b6472', '#2b83ba', '#abdda4', '#fdae61', '#d7191c'];
/** 读数线：最强、第二、第三 */
export const RANK_COLORS = ['#ffd666', '#ffffff', '#bfbfbf'];
const MAST_M = 120;
const UPSCALE = 2;

const hex = (css: string) => {
  const v = parseInt(css.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255] as const;
};
const BIN_RGB = RSRP_BINS.map((b) => hex(b.color));
const SERVER_RGB = SERVER_PALETTE.map(hex);
const OVERLAP_RGB = OVERLAP_COLORS.map(hex);

/** 站号打散后取色：下标相邻的站多半也在地图上相邻，直接取模会挨着同色 */
export const serverColor = (site: number) => (Math.imul(site + 1, 2654435761) >>> 0) % SERVER_PALETTE.length;

/** 把预测栅格画成一张图（放大 2 倍、不插值，主服务站的边界才是硬边） */
export const paintCoverage = (result: CoverageResult, mode: CoverageMode) => {
  const { cols, rows, best, server, overlap, gap } = result.grid;
  const small = document.createElement('canvas');
  small.width = cols;
  small.height = rows;
  const ctx = small.getContext('2d')!;
  const image = ctx.createImageData(cols, rows);
  const px = image.data;
  for (let i = 0; i < cols * rows; i += 1) {
    const o = i * 4;
    if (gap[i] || server[i] < 0) {
      px[o + 3] = 0;
      continue;
    }
    let rgb: readonly number[];
    let alpha = 150;
    if (mode === 'rsrp') rgb = BIN_RGB[rsrpBin(best[i])];
    else if (mode === 'server') {
      rgb = SERVER_RGB[serverColor(server[i])];
      // 右边或下边换了站：这一格是边界，压暗
      const c = i % cols;
      const edge =
        (c + 1 < cols && server[i + 1] !== server[i]) || (i + cols < server.length && server[i + cols] !== server[i]);
      if (edge) {
        rgb = rgb.map((v) => v * 0.45);
        alpha = 210;
      }
    } else rgb = OVERLAP_RGB[Math.min(4, overlap[i])];
    px[o] = rgb[0];
    px[o + 1] = rgb[1];
    px[o + 2] = rgb[2];
    px[o + 3] = alpha;
  }
  ctx.putImageData(image, 0, 0);
  const big = document.createElement('canvas');
  big.width = cols * UPSCALE;
  big.height = rows * UPSCALE;
  const bctx = big.getContext('2d')!;
  bctx.imageSmoothingEnabled = mode === 'rsrp';
  bctx.drawImage(small, 0, 0, big.width, big.height);
  return big;
};

export interface CoverageLayer {
  set(result: CoverageResult, mode: CoverageMode): void;
  probe(reading: PointReading | undefined, labels: string[]): void;
  ground(position: Cesium.Cartesian2): [number, number] | undefined;
  destroy(): void;
}

export const createCoverageLayer = (viewer: Cesium.Viewer, labelFont: string): CoverageLayer => {
  const { scene } = viewer;
  const layer = new Cesium.CustomDataSource('coverage');
  viewer.dataSources.add(layer);
  const probeLayer = new Cesium.CustomDataSource('coverage-probe');
  viewer.dataSources.add(probeLayer);
  const sites = scene.primitives.add(new Cesium.PointPrimitiveCollection()) as Cesium.PointPrimitiveCollection;
  let current: CoverageResult | undefined;
  const outline = Cesium.Color.fromCssColorString('#0b1220');

  return {
    set(result, mode) {
      layer.entities.removeAll();
      const { west, south, east, north } = result.grid;
      layer.entities.add({
        rectangle: {
          coordinates: Cesium.Rectangle.fromDegrees(west, south, east, north),
          material: new Cesium.ImageMaterialProperty({ image: paintCoverage(result, mode), transparent: true }),
          height: 0,
        },
      });
      if (current !== result) {
        current = result;
        sites.removeAll();
        // 全盆地视角下三千多个站点会糊成一片：拉远时淡出，拉近到街区级才清楚显示
        const fade = new Cesium.NearFarScalar(6_000, 1, 45_000, 0);
        result.sites.forEach((site) =>
          sites.add({
            position: Cesium.Cartesian3.fromDegrees(site.lon, site.lat, 3),
            pixelSize: 3.5,
            color: Cesium.Color.WHITE,
            outlineColor: outline,
            outlineWidth: 1,
            translucencyByDistance: fade,
          }),
        );
      }
      requestFrame(viewer);
    },
    probe(reading, labels) {
      probeLayer.entities.removeAll();
      if (reading && current) {
        const at = Cesium.Cartesian3.fromDegrees(reading.lon, reading.lat, 2);
        reading.servers.forEach((s, k) => {
          const site = current!.sites[s.site];
          const color = Cesium.Color.fromCssColorString(RANK_COLORS[k] ?? RANK_COLORS[2]);
          const base = Cesium.Cartesian3.fromDegrees(site.lon, site.lat, 0);
          const top = Cesium.Cartesian3.fromDegrees(site.lon, site.lat, MAST_M);
          probeLayer.entities.add({ polyline: { positions: [base, top], width: 3, material: color } });
          probeLayer.entities.add({
            polyline: {
              positions: [top, at],
              width: k === 0 ? 3 : 2,
              material: new Cesium.PolylineGlowMaterialProperty({ color, glowPower: 0.18 }),
            },
          });
          probeLayer.entities.add({
            position: top,
            label: {
              text: labels[k] ?? '',
              font: labelFont,
              fillColor: color,
              outlineColor: outline,
              outlineWidth: 3,
              style: Cesium.LabelStyle.FILL_AND_OUTLINE,
              verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
              pixelOffset: new Cesium.Cartesian2(0, -6 - 16 * k),
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          });
        });
        probeLayer.entities.add({
          position: at,
          point: {
            pixelSize: 12,
            color: Cesium.Color.WHITE,
            outlineColor: Cesium.Color.fromCssColorString(RANK_COLORS[0]),
            outlineWidth: 3,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
      }
      requestFrame(viewer);
    },
    ground(position) {
      const ray = viewer.camera.getPickRay(position);
      const hit = (ray && scene.globe.pick(ray, scene)) || viewer.camera.pickEllipsoid(position, scene.globe.ellipsoid);
      if (!hit) return undefined;
      const c = Cesium.Cartographic.fromCartesian(hit);
      return [Cesium.Math.toDegrees(c.longitude), Cesium.Math.toDegrees(c.latitude)];
    },
    destroy() {
      if (viewer.isDestroyed()) return;
      viewer.dataSources.remove(layer, true);
      viewer.dataSources.remove(probeLayer, true);
      scene.primitives.remove(sites);
      requestFrame(viewer);
    },
  };
};
