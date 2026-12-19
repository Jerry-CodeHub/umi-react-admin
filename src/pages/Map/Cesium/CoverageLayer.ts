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
  const sites = scene.primitives.add(new Cesium.PointPrimitiveCollection()) as Cesium.PointPrimitiveCollection;
  // 读数线、标签和落点直接用 Primitive 集合：点一下当帧就画出来，不像实体那样要等 Worker 重新合批
  const probeLines = scene.primitives.add(new Cesium.PolylineCollection()) as Cesium.PolylineCollection;
  const probeLabels = scene.primitives.add(new Cesium.LabelCollection()) as Cesium.LabelCollection;
  const probePoints = scene.primitives.add(new Cesium.PointPrimitiveCollection()) as Cesium.PointPrimitiveCollection;
  let current: CoverageResult | undefined;
  const outline = Cesium.Color.fromCssColorString('#0b1220');

  // 预测栅格：一块贴地矩形，图片做材质。几何只建一次（盆地范围固定），换运营商 / 制式 / 着色只换贴图，
  // 不用像实体那样整块重建、重新合批（和 ImageMaterialProperty + transparent 的实体画出来一样）
  let raster: Cesium.Primitive | undefined;
  let rasterBounds = '';
  const rasterMaterial = Cesium.Material.fromType('Image', {
    image: Cesium.Material.DefaultImageId,
    repeat: new Cesium.Cartesian2(1, 1),
    // ImageMaterialProperty 的 transparent: true 就是把颜色 alpha 压到 0.99，材质按半透明画
    color: new Cesium.Color(1, 1, 1, 0.99),
  });
  /** 画好的图按 结果 + 着色 缓存（只留当前结果的几种着色），来回切着色不重画 */
  let paintedFor: CoverageResult | undefined;
  const painted = new Map<CoverageMode, HTMLCanvasElement>();

  return {
    set(result, mode) {
      const { west, south, east, north } = result.grid;
      const bounds = `${west},${south},${east},${north}`;
      if (!raster || rasterBounds !== bounds) {
        if (raster) scene.primitives.remove(raster);
        rasterBounds = bounds;
        raster = scene.primitives.add(
          new Cesium.Primitive({
            geometryInstances: new Cesium.GeometryInstance({
              geometry: new Cesium.RectangleGeometry({
                rectangle: Cesium.Rectangle.fromDegrees(west, south, east, north),
                height: 0,
                // 默认按 1° 切三角形：盆地中央的弦面比椭球面低两百多米，推近到街区级时整块栅格
                // 被地球挡住、凭空消失。按约 1 公里切，弦高只剩厘米级
                granularity: Cesium.Math.toRadians(0.01),
                vertexFormat: Cesium.MaterialAppearance.MaterialSupport.TEXTURED.vertexFormat,
              }),
            }),
            appearance: new Cesium.MaterialAppearance({
              material: rasterMaterial,
              translucent: true,
              closed: false,
            }),
            asynchronous: true,
          }),
        ) as Cesium.Primitive;
      }
      if (paintedFor !== result) {
        paintedFor = result;
        painted.clear();
      }
      let image = painted.get(mode);
      if (!image) {
        image = paintCoverage(result, mode);
        painted.set(mode, image);
      }
      rasterMaterial.uniforms.image = image;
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
      probeLines.removeAll();
      probeLabels.removeAll();
      probePoints.removeAll();
      if (reading && current) {
        const at = Cesium.Cartesian3.fromDegrees(reading.lon, reading.lat, 2);
        reading.servers.forEach((s, k) => {
          const site = current!.sites[s.site];
          const color = Cesium.Color.fromCssColorString(RANK_COLORS[k] ?? RANK_COLORS[2]);
          const base = Cesium.Cartesian3.fromDegrees(site.lon, site.lat, 0);
          const top = Cesium.Cartesian3.fromDegrees(site.lon, site.lat, MAST_M);
          probeLines.add({
            positions: [base, top],
            width: 3,
            material: Cesium.Material.fromType('Color', { color }),
          });
          probeLines.add({
            positions: [top, at],
            width: k === 0 ? 3 : 2,
            material: Cesium.Material.fromType('PolylineGlow', { color, glowPower: 0.18 }),
          });
          probeLabels.add({
            position: top,
            text: labels[k] ?? '',
            font: labelFont,
            fillColor: color,
            outlineColor: outline,
            outlineWidth: 3,
            style: Cesium.LabelStyle.FILL_AND_OUTLINE,
            verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            pixelOffset: new Cesium.Cartesian2(0, -6 - 16 * k),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          });
        });
        probePoints.add({
          position: at,
          pixelSize: 12,
          color: Cesium.Color.WHITE,
          outlineColor: Cesium.Color.fromCssColorString(RANK_COLORS[0]),
          outlineWidth: 3,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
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
      if (raster) scene.primitives.remove(raster);
      scene.primitives.remove(sites);
      scene.primitives.remove(probeLines);
      scene.primitives.remove(probeLabels);
      scene.primitives.remove(probePoints);
      requestFrame(viewer);
    },
  };
};
