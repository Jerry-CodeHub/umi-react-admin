/**
 * 全美密度页的三维图层：每个 GeoHash 格子一根柱子（kepler.gl 的 Grid / Hexagon 3D 做法），
 * 全部柱子合进一个 Primitive 一次绘制，几千根也只有一次绘制调用；柱子有光照明暗，侧面和顶面分得清。
 * 悬停和选中只改那根柱子的实例颜色，不重建几何。
 * 最密的几个格子在柱顶挂城市名，其余靠悬停卡片和左栏排行。
 */
import { requestFrame } from '@/components/CesiumViewer';
import * as Cesium from 'cesium';
import type { HashCell } from '../Shared/usGridData';

export interface DensityColumn {
  cell: HashCell;
  /** 柱高（米） */
  height: number;
  /** css 颜色 */
  color: string;
}

export interface DensityLabel {
  index: number;
  text: string;
}

export interface DensityLayer {
  set(columns: DensityColumn[], labels: DensityLabel[]): void;
  /** 悬停与选中（列下标） */
  highlight(hovered: number | undefined, selected: number | undefined): void;
  pick(position: Cesium.Cartesian2): number | undefined;
  destroy(): void;
}

/** 柱子占格子边长的比例：留出缝，一眼数得清格子 */
const COVERAGE = 0.86;
const HOVER_MIX = 0.45;
const SELECTED_CSS = '#ffd666';

export const createDensityLayer = (viewer: Cesium.Viewer, labelFont: string): DensityLayer => {
  let primitive: Cesium.Primitive | undefined;
  let columns: DensityColumn[] = [];
  let colors: Cesium.Color[] = [];
  let lit: number[] = [];
  const labels = viewer.scene.primitives.add(new Cesium.LabelCollection()) as Cesium.LabelCollection;
  const scratch = new Cesium.Color();

  const paint = (index: number, color: Cesium.Color) => {
    if (!primitive?.ready || index < 0 || index >= columns.length) return;
    const attrs = primitive.getGeometryInstanceAttributes(index);
    if (attrs) attrs.color = Cesium.ColorGeometryInstanceAttribute.toValue(color, attrs.color);
  };

  let wanted: [number | undefined, number | undefined] = [undefined, undefined];
  const applyHighlight = () => {
    lit.forEach((i) => paint(i, colors[i]));
    lit = [];
    const [hovered, selected] = wanted;
    if (selected !== undefined && colors[selected]) {
      paint(selected, Cesium.Color.fromCssColorString(SELECTED_CSS));
      lit.push(selected);
    }
    if (hovered !== undefined && hovered !== selected && colors[hovered]) {
      paint(hovered, Cesium.Color.lerp(colors[hovered], Cesium.Color.WHITE, HOVER_MIX, scratch));
      lit.push(hovered);
    }
    requestFrame(viewer);
  };

  return {
    set(next, nextLabels) {
      if (primitive) viewer.scene.primitives.remove(primitive);
      columns = next;
      colors = next.map((c) => Cesium.Color.fromCssColorString(c.color));
      lit = [];
      const instances = next.map((col, index) => {
        const { cell } = col;
        const width = (cell.east - cell.west) * 111_320 * Math.cos((cell.lat * Math.PI) / 180) * COVERAGE;
        const depth = (cell.north - cell.south) * 110_570 * COVERAGE;
        const base = Cesium.Transforms.eastNorthUpToFixedFrame(Cesium.Cartesian3.fromDegrees(cell.lon, cell.lat, 0));
        const modelMatrix = Cesium.Matrix4.multiplyByTranslation(
          base,
          new Cesium.Cartesian3(0, 0, col.height / 2),
          new Cesium.Matrix4(),
        );
        return new Cesium.GeometryInstance({
          id: index,
          geometry: Cesium.BoxGeometry.fromDimensions({
            dimensions: new Cesium.Cartesian3(width, depth, col.height),
            vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
          }),
          modelMatrix,
          attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(colors[index]) },
        });
      });
      primitive = viewer.scene.primitives.add(
        new Cesium.Primitive({
          geometryInstances: instances,
          appearance: new Cesium.PerInstanceColorAppearance({ translucent: false, closed: true }),
          // 几千根柱子在 Worker 里合批；合好之前页面照常可操作
          asynchronous: true,
        }),
      ) as Cesium.Primitive;
      // 合批完成后补上合批期间发生的悬停 / 选中
      const pending = primitive;
      const removeListener = viewer.scene.postRender.addEventListener(() => {
        if (pending !== primitive) {
          removeListener();
          return;
        }
        if (!pending.ready) {
          requestFrame(viewer);
          return;
        }
        removeListener();
        applyHighlight();
      });

      labels.removeAll();
      nextLabels.forEach(({ index, text }) => {
        const { cell, height } = next[index];
        labels.add({
          position: Cesium.Cartesian3.fromDegrees(cell.lon, cell.lat, height),
          text,
          font: labelFont,
          fillColor: Cesium.Color.WHITE,
          outlineColor: Cesium.Color.fromCssColorString('#0b1220'),
          outlineWidth: 3,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
          pixelOffset: new Cesium.Cartesian2(0, -6),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          // 拉远看全国时标签不叠成一团：远于 9000 公里不显示
          distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 9_000_000),
        });
      });
      requestFrame(viewer);
    },
    highlight(hovered, selected) {
      wanted = [hovered, selected];
      applyHighlight();
    },
    pick(position) {
      const picked = viewer.scene.pick(position) as { id?: unknown; primitive?: unknown } | undefined;
      return picked && picked.primitive === primitive && typeof picked.id === 'number' ? picked.id : undefined;
    },
    destroy() {
      if (viewer.isDestroyed()) return;
      if (primitive) viewer.scene.primitives.remove(primitive);
      viewer.scene.primitives.remove(labels);
      requestFrame(viewer);
    },
  };
};
