/**
 * 全美密度页的三维图层：每个 GeoHash 格子一根柱子（kepler.gl 的 Grid / Hexagon 3D 做法），
 * 全部柱子合进一个 Primitive 一次绘制，几千根也只有一次绘制调用；柱子有光照明暗，侧面和顶面分得清。
 * 悬停和选中只改那根柱子的实例颜色，不重建几何。
 * 最密的几个格子在柱顶挂城市名，其余靠悬停卡片和左栏排行。
 *
 * 速度：
 * - 柱子的几何按 key（精度）缓存：切回看过的精度直接显示，不再进 Worker 重新合批；
 * - 只换颜色（切指标）时不重建几何，逐根改实例颜色，而且只改颜色真的变了的那些；
 * - 换成没建过的精度时，旧柱子留在画面上，新柱子合好那一帧再换下来，中间不闪空白。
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
  /** key 标识几何（同一个 key 的柱子位置和高度相同，只有颜色可能不同），用来复用已经合好的柱子 */
  set(columns: DensityColumn[], labels: DensityLabel[], key?: string): void;
  /** 悬停与选中（列下标） */
  highlight(hovered: number | undefined, selected: number | undefined): void;
  pick(position: Cesium.Cartesian2): number | undefined;
  destroy(): void;
}

/** 柱子占格子边长的比例：留出缝，一眼数得清格子 */
const COVERAGE = 0.72;
const HOVER_MIX = 0.45;
const SELECTED_CSS = '#ffd666';
/** 最多缓存几套柱子（每个精度一套） */
const MAX_CACHED = 3;

interface Built {
  key: string | undefined;
  primitive: Cesium.Primitive;
  /** 合批时用的柱子（位置、高度），用来判断同 key 的几何是否真的相同 */
  heights: Float64Array;
  hashes: string[];
  /** 当前写在实例属性里的颜色（合批前是建几何时给的颜色） */
  painted: Cesium.Color[];
  /** 不算悬停 / 选中时每根柱子的底色 */
  base: Cesium.Color[];
}

const sameGeometry = (built: Built, columns: readonly DensityColumn[]) => {
  if (built.heights.length !== columns.length) return false;
  for (let i = 0; i < columns.length; i += 1) {
    if (built.heights[i] !== columns[i].height || built.hashes[i] !== columns[i].cell.hash) return false;
  }
  return true;
};

export const createDensityLayer = (viewer: Cesium.Viewer, labelFont: string): DensityLayer => {
  const { primitives } = viewer.scene;
  /** 已建的几套柱子，最近用的在最后 */
  const cache: Built[] = [];
  /** 画面上正显示的一套（新的还没合好时，仍是旧的那套） */
  let shown: Built | undefined;
  /** 当前数据对应的一套（可能还在合批） */
  let current: Built | undefined;
  let colors: Cesium.Color[] = [];
  let lit = new Set<number>();
  const labels = primitives.add(new Cesium.LabelCollection()) as Cesium.LabelCollection;
  const scratch = new Cesium.Color();
  const selectedColor = Cesium.Color.fromCssColorString(SELECTED_CSS);
  let wanted: [number | undefined, number | undefined] = [undefined, undefined];

  /** 把实例 index 的颜色改成 color；和已经写进去的一样就不动 */
  const paint = (built: Built, index: number, color: Cesium.Color) => {
    if (Cesium.Color.equals(built.painted[index], color)) return;
    const attrs = built.primitive.getGeometryInstanceAttributes(index);
    if (!attrs) return;
    attrs.color = Cesium.ColorGeometryInstanceAttribute.toValue(color, attrs.color);
    built.painted[index] = Cesium.Color.clone(color, built.painted[index]);
  };

  /** 合好的柱子：底色对齐当前数据，再叠上悬停 / 选中 */
  const sync = () => {
    const built = current;
    if (!built?.primitive.ready) return;
    const [hovered, selected] = wanted;
    const next = new Set<number>();
    if (selected !== undefined && colors[selected]) next.add(selected);
    if (hovered !== undefined && colors[hovered]) next.add(hovered);
    // 顺序访问实例属性：Primitive 内部按上一次的位置往后找，顺序改最快
    for (let i = 0; i < colors.length; i += 1) {
      if (next.has(i)) continue;
      paint(built, i, colors[i]);
    }
    if (selected !== undefined && colors[selected]) paint(built, selected, selectedColor);
    if (hovered !== undefined && hovered !== selected && colors[hovered])
      paint(built, hovered, Cesium.Color.lerp(colors[hovered], Cesium.Color.WHITE, HOVER_MIX, scratch));
    built.base = colors;
    lit = next;
    requestFrame(viewer);
  };

  /** 只动上一次和这一次高亮过的那几根 */
  const applyHighlight = () => {
    const built = current;
    if (!built?.primitive.ready) return;
    const [hovered, selected] = wanted;
    lit.forEach((i) => {
      if (colors[i]) paint(built, i, colors[i]);
    });
    lit = new Set();
    if (selected !== undefined && colors[selected]) {
      paint(built, selected, selectedColor);
      lit.add(selected);
    }
    if (hovered !== undefined && hovered !== selected && colors[hovered]) {
      paint(built, hovered, Cesium.Color.lerp(colors[hovered], Cesium.Color.WHITE, HOVER_MIX, scratch));
      lit.add(hovered);
    }
    requestFrame(viewer);
  };

  /** 柱顶标签跟柱子一起换：新柱子合好之前，旧标签留着对齐旧柱子 */
  let pendingLabels: (() => void) | undefined;
  const writeLabels = (next: DensityColumn[], nextLabels: DensityLabel[]) => {
    labels.removeAll();
    nextLabels.forEach(({ index, text }) => {
      const { cell, height } = next[index];
      labels.add({
        position: Cesium.Cartesian3.fromDegrees(cell.lon, cell.lat, height),
        text,
        font: labelFont,
        // 深色胶囊底的标签（地图产品的 POI 标注样式）：比描边字干净，叠在亮色柱子上也读得清
        fillColor: Cesium.Color.WHITE,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString('rgba(14, 18, 30, 0.82)'),
        backgroundPadding: new Cesium.Cartesian2(7, 4),
        style: Cesium.LabelStyle.FILL,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
        pixelOffset: new Cesium.Cartesian2(0, -10),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        // 拉远看全国时标签不叠成一团：远于 9000 公里不显示
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 9_000_000),
      });
    });
  };

  const show = (built: Built) => {
    cache.forEach((b) => {
      b.primitive.show = b === built;
    });
    shown = built;
    pendingLabels?.();
    pendingLabels = undefined;
  };

  const build = (columns: DensityColumn[], key: string | undefined): Built => {
    const painted = columns.map((_, i) => Cesium.Color.clone(colors[i]));
    const instances = columns.map((col, index) => {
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
        attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(painted[index]) },
      });
    });
    const primitive = primitives.add(
      new Cesium.Primitive({
        geometryInstances: instances,
        appearance: new Cesium.PerInstanceColorAppearance({ translucent: false, closed: true }),
        // 几千根柱子在 Worker 里合批；合好之前页面照常可操作
        asynchronous: true,
        // 合好之前不显示：旧的那套先留在画面上
        show: false,
      }),
    ) as Cesium.Primitive;
    return {
      key,
      primitive,
      heights: Float64Array.from(columns, (c) => c.height),
      hashes: columns.map((c) => c.cell.hash),
      painted,
      base: colors,
    };
  };

  const evict = () => {
    // 最久没用的在最前；正在用和正在显示的不撤
    const keep = new Set([current, shown]);
    const spare = cache.filter((b) => !keep.has(b));
    for (let k = 0; cache.length > MAX_CACHED && k < spare.length; k += 1) {
      cache.splice(cache.indexOf(spare[k]), 1);
      primitives.remove(spare[k].primitive);
    }
  };

  /** 等 current 合好：合好那一帧换上它，并补上合批期间的颜色变化和悬停 / 选中 */
  let removeListener: (() => void) | undefined;
  const whenReady = () => {
    removeListener?.();
    removeListener = viewer.scene.postRender.addEventListener(() => {
      const built = current;
      if (!built) {
        removeListener?.();
        removeListener = undefined;
        return;
      }
      if (!built.primitive.ready) {
        requestFrame(viewer);
        return;
      }
      removeListener?.();
      removeListener = undefined;
      lit = new Set();
      sync();
      show(built);
      requestFrame(viewer);
    });
  };

  return {
    set(next, nextLabels, key) {
      // 画面上那套先撤掉悬停 / 选中的高亮（新数据的下标对不上旧柱子）
      if (shown?.primitive.ready) {
        const old = shown;
        lit.forEach((i) => {
          if (old.base[i]) paint(old, i, old.base[i]);
        });
      }
      lit = new Set();
      colors = next.map((c) => Cesium.Color.fromCssColorString(c.color));
      pendingLabels = () => writeLabels(next, nextLabels);
      const hit = cache.find((b) => b.key !== undefined && b.key === key && sameGeometry(b, next));
      if (hit) {
        cache.splice(cache.indexOf(hit), 1);
        cache.push(hit);
        current = hit;
        if (hit.primitive.ready) {
          removeListener?.();
          removeListener = undefined;
          // 已经合好的柱子：只把颜色对齐，立即显示
          lit = new Set();
          sync();
          show(hit);
        } else whenReady();
      } else {
        current = build(next, key);
        cache.push(current);
        whenReady();
      }
      evict();

      requestFrame(viewer);
    },
    highlight(hovered, selected) {
      wanted = [hovered, selected];
      applyHighlight();
    },
    pick(position) {
      const picked = viewer.scene.pick(position) as { id?: unknown; primitive?: unknown } | undefined;
      // 只认当前数据那套柱子（新的还在合批时，画面上的旧柱子不能拾取，免得下标对不上）
      return picked && current && picked.primitive === current.primitive && typeof picked.id === 'number'
        ? picked.id
        : undefined;
    },
    destroy() {
      removeListener?.();
      if (viewer.isDestroyed()) return;
      cache.forEach((b) => primitives.remove(b.primitive));
      cache.length = 0;
      primitives.remove(labels);
      requestFrame(viewer);
    },
  };
};
