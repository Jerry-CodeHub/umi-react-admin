/**
 * 范围统计页的三维图层：
 * - 全部 23,596 个小区画成一层点（PointPrimitiveCollection，一次绘制），按运营商品牌色；
 *   有范围时范围外的点压暗，范围内的一眼跳出来（Esri 选择集的做法）；
 * - 范围内的每个基站（eNB / gNB）立一根圆柱，柱高是它的小区数，同样一个 Primitive 合批；
 * - 范围边界画成半透明的围墙，斜着看也知道统计的是哪一块；
 * - 画范围和测距时的橡皮筋预览、测距每段的读数。
 */
import { requestFrame } from '@/components/CesiumViewer';
import { buildLonLatIndex, distanceToSegment, is3d, metersPerPixel } from '@/components/CesiumViewer/screenPick';
import * as Cesium from 'cesium';
import { shapeRing, type AreaShape, type LonLat, type NodeColumn } from '../Shared/areaQuery';
import { OPERATOR_COLOR, type CellDataset } from '../Shared/cellData';

/** 每个小区柱高（米）；最高 12 个小区的站约 840 米，斜看 10 公里外仍分得清 */
export const METERS_PER_CELL = 70;
const NODE_RADIUS = 42;
/** 小区点的悬停命中半径（像素）：点本身 4–10 像素，再放宽一点好点中 */
const CELL_HIT_PX = 8;
const WALL_HEIGHT = 450;
/** 建小区点时每帧最多花的毫秒数、每批加多少个 */
const ADD_BUDGET_MS = 12;
const ADD_CHUNK = 2_000;
const ACCENT = '#ffd666';
const OUTLINE = Cesium.Color.fromCssColorString('#0b1220');

export interface AreaLayer {
  setShape(shape: AreaShape | undefined, inside: ReadonlySet<number> | undefined): void;
  setNodes(nodes: NodeColumn[]): void;
  highlight(cell: number | undefined, node: number | undefined): void;
  /** 画图预览（橡皮筋）：范围或测距折线；undefined 清空 */
  preview(shape: AreaShape | undefined, path?: LonLat[]): void;
  /** 测距结果：折线 + 每段读数 + 终点合计 */
  measure(path: LonLat[], labels: string[], total: string | undefined): void;
  pick(position: Cesium.Cartesian2): { cell?: number; node?: number } | undefined;
  /** 屏幕点 → 地面经纬度 */
  ground(position: Cesium.Cartesian2): LonLat | undefined;
  destroy(): void;
}

const lonLatsToCartesians = (points: readonly LonLat[], height = 0) =>
  Cesium.Cartesian3.fromDegreesArrayHeights(points.flatMap(([lon, lat]) => [lon, lat, height]));

export const createAreaLayer = (viewer: Cesium.Viewer, ds: CellDataset, labelFont: string): AreaLayer => {
  const { scene } = viewer;
  const brand = ds.operators.map((key) => Cesium.Color.fromCssColorString(OPERATOR_COLOR[key]));
  const dim = brand.map((c) => c.withAlpha(0.16));

  const points = scene.primitives.add(new Cesium.PointPrimitiveCollection()) as Cesium.PointPrimitiveCollection;
  const scale = new Cesium.NearFarScalar(1_500, 2.4, 120_000, 0.7);
  /** 每个小区现在该不该亮（在范围内或没有范围）；改范围时只改亮暗变了的点 */
  const bright = new Uint8Array(ds.count).fill(1);
  // 两万多个点分几帧加：每帧最多用 ADD_BUDGET_MS，不让一次长任务卡住页面（加的顺序和下标一致）
  let added = 0;
  let addRaf = 0;
  const addSome = () => {
    addRaf = 0;
    if (viewer.isDestroyed()) return;
    const deadline = performance.now() + ADD_BUDGET_MS;
    const scratch = new Cesium.Cartesian3();
    while (added < ds.count) {
      const end = Math.min(ds.count, added + ADD_CHUNK);
      for (let i = added; i < end; i += 1) {
        const op = ds.op[i];
        points.add({
          id: i,
          position: Cesium.Cartesian3.fromDegrees(ds.lon[i], ds.lat[i], 2, undefined, scratch),
          pixelSize: 4,
          color: bright[i] ? brand[op] : dim[op],
          scaleByDistance: scale,
        });
      }
      added = end;
      if (performance.now() > deadline) break;
    }
    requestFrame(viewer);
    if (added < ds.count) addRaf = requestAnimationFrame(addSome);
  };
  addSome();

  // 高亮用单独的一个点：不改两万多个点里的那一个，撤销时也不用记旧值
  const focus = scene.primitives.add(new Cesium.PointPrimitiveCollection()) as Cesium.PointPrimitiveCollection;
  const focusPoint = focus.add({
    show: false,
    pixelSize: 11,
    color: Cesium.Color.WHITE,
    outlineColor: Cesium.Color.fromCssColorString(ACCENT),
    outlineWidth: 3,
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
  });

  const entities = new Cesium.CustomDataSource('area');
  viewer.dataSources.add(entities);
  const previewEntities = new Cesium.CustomDataSource('area-preview');
  viewer.dataSources.add(previewEntities);
  // 画图预览（橡皮筋）跟着鼠标每帧变：建一次三个实体，坐标走 CallbackProperty，
  // 鼠标移动只换坐标、按需出一帧，不再每帧删掉重建实体（重建要进 Worker 重新三角化，又慢又拖影）
  const accentColor = Cesium.Color.fromCssColorString(ACCENT);
  let previewHierarchy: Cesium.PolygonHierarchy | undefined;
  let previewOutline: Cesium.Cartesian3[] | undefined;
  let previewPath: Cesium.Cartesian3[] | undefined;
  const previewFill = previewEntities.entities.add({
    show: false,
    polygon: {
      hierarchy: new Cesium.CallbackProperty(() => previewHierarchy, false),
      material: accentColor.withAlpha(0.12),
      height: 0,
    },
  });
  const previewEdge = previewEntities.entities.add({
    show: false,
    polyline: {
      positions: new Cesium.CallbackProperty(() => previewOutline, false),
      width: 2.5,
      material: accentColor,
    },
  });
  const previewLine = previewEntities.entities.add({
    show: false,
    polyline: {
      positions: new Cesium.CallbackProperty(() => previewPath, false),
      width: 2,
      material: new Cesium.PolylineDashMaterialProperty({ color: accentColor }),
    },
  });

  let nodePrimitive: Cesium.Primitive | undefined;
  /** 等新柱子合好再撤下的旧柱子 */
  const retiring: Cesium.Primitive[] = [];
  const retireOld = () => {
    retiring.splice(0).forEach((p) => scene.primitives.remove(p));
  };
  let nodes: NodeColumn[] = [];
  let litNode: number | undefined;

  const paintNode = (index: number, color: Cesium.Color) => {
    if (!nodePrimitive?.ready) return;
    const attrs = nodePrimitive.getGeometryInstanceAttributes(index);
    if (attrs) attrs.color = Cesium.ColorGeometryInstanceAttribute.toValue(color, attrs.color);
  };
  let wantedNode: number | undefined;
  const applyNode = () => {
    if (litNode !== undefined && nodes[litNode]) paintNode(litNode, brand[nodes[litNode].op]);
    litNode = undefined;
    if (wantedNode !== undefined && nodes[wantedNode]) {
      paintNode(wantedNode, Cesium.Color.fromCssColorString(ACCENT));
      litNode = wantedNode;
    }
  };

  const drawShape = (layer: Cesium.CustomDataSource, shape: AreaShape, preview: boolean) => {
    const ring = shapeRing(shape);
    const closed = [...ring, ring[0]];
    const accent = Cesium.Color.fromCssColorString(ACCENT);
    layer.entities.add({
      polygon: {
        hierarchy: new Cesium.PolygonHierarchy(lonLatsToCartesians(ring)),
        material: accent.withAlpha(preview ? 0.12 : 0.06),
        height: 0,
      },
    });
    layer.entities.add({
      polyline: { positions: lonLatsToCartesians(closed, 3), width: 2.5, material: accent },
    });
    if (!preview)
      layer.entities.add({
        wall: {
          positions: lonLatsToCartesians(closed),
          maximumHeights: closed.map(() => WALL_HEIGHT),
          minimumHeights: closed.map(() => 0),
          material: new Cesium.StripeMaterialProperty({
            evenColor: accent.withAlpha(0.16),
            oddColor: accent.withAlpha(0.02),
            orientation: Cesium.StripeOrientation.HORIZONTAL,
            repeat: 6,
          }),
        },
      });
  };

  const label = (layer: Cesium.CustomDataSource, at: LonLat, text: string, strong = false) =>
    layer.entities.add({
      position: Cesium.Cartesian3.fromDegrees(at[0], at[1], 4),
      label: {
        text,
        font: strong ? `700 ${labelFont}` : labelFont,
        fillColor: Cesium.Color.WHITE,
        outlineColor: OUTLINE,
        outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        showBackground: strong,
        backgroundColor: OUTLINE.withAlpha(0.78),
        pixelOffset: new Cesium.Cartesian2(0, -10),
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
      },
    });

  const measureLayer = new Cesium.CustomDataSource('area-measure');
  viewer.dataSources.add(measureLayer);

  // 悬停拾取用的经纬度索引，以及二维模式下回落的 GPU 拾取
  const cellIndex = buildLonLatIndex(ds.lon, ds.lat);
  const scratchCartesian = new Cesium.Cartesian3();
  const scratchWindow = new Cesium.Cartesian2();
  const groundPoint = (position: Cesium.Cartesian2) => {
    const ray = viewer.camera.getPickRay(position);
    const hit = ray ? scene.globe.pick(ray, scene) : undefined;
    return hit ?? viewer.camera.pickEllipsoid(position, scene.globe.ellipsoid) ?? undefined;
  };
  const gpuPick = (position: Cesium.Cartesian2): { cell?: number; node?: number } | undefined => {
    const picked = scene.pick(position) as { id?: unknown; primitive?: unknown; collection?: unknown } | undefined;
    if (!picked || typeof picked.id !== 'number') return undefined;
    if (picked.primitive === nodePrimitive) return { node: picked.id };
    if (picked.collection === points) return { cell: picked.id };
    return undefined;
  };

  return {
    setShape(shape, inside) {
      entities.entities.removeAll();
      const next = new Uint8Array(ds.count);
      if (!inside) next.fill(1);
      else
        inside.forEach((i) => {
          next[i] = 1;
        });
      // 只改亮暗变了的点（还没加进来的点，加的时候按 bright 上色）
      for (let i = 0; i < added; i += 1) {
        if (next[i] === bright[i]) continue;
        const op = ds.op[i];
        points.get(i).color = next[i] ? brand[op] : dim[op];
      }
      bright.set(next);
      if (shape) drawShape(entities, shape, false);
      requestFrame(viewer);
    },
    setNodes(next) {
      // 旧柱子先留在画面上，新柱子合好那一帧再撤，换范围时柱子不闪没
      if (nodePrimitive) retiring.push(nodePrimitive);
      nodePrimitive = undefined;
      nodes = next;
      litNode = undefined;
      if (next.length === 0) {
        retireOld();
        requestFrame(viewer);
        return;
      }
      const instances = next.map((node, index) => {
        const height = node.cells.length * METERS_PER_CELL;
        const base = Cesium.Transforms.eastNorthUpToFixedFrame(Cesium.Cartesian3.fromDegrees(node.lon, node.lat, 0));
        return new Cesium.GeometryInstance({
          id: index,
          geometry: new Cesium.CylinderGeometry({
            length: height,
            topRadius: NODE_RADIUS,
            bottomRadius: NODE_RADIUS,
            slices: 12,
            vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
          }),
          modelMatrix: Cesium.Matrix4.multiplyByTranslation(
            base,
            new Cesium.Cartesian3(0, 0, height / 2),
            new Cesium.Matrix4(),
          ),
          attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(brand[node.op]) },
        });
      });
      const pending = scene.primitives.add(
        new Cesium.Primitive({
          geometryInstances: instances,
          appearance: new Cesium.PerInstanceColorAppearance({ translucent: false, closed: true }),
          asynchronous: true,
        }),
      ) as Cesium.Primitive;
      nodePrimitive = pending;
      const remove = scene.postRender.addEventListener(() => {
        if (pending !== nodePrimitive) {
          remove();
          return;
        }
        if (!pending.ready) {
          requestFrame(viewer);
          return;
        }
        remove();
        retireOld();
        applyNode();
        requestFrame(viewer);
      });
      requestFrame(viewer);
    },
    highlight(cell, node) {
      if (cell === undefined) focusPoint.show = false;
      else {
        focusPoint.show = true;
        focusPoint.position = Cesium.Cartesian3.fromDegrees(ds.lon[cell], ds.lat[cell], 4);
      }
      wantedNode = node;
      applyNode();
      requestFrame(viewer);
    },
    preview(shape, path) {
      if (shape) {
        const ring = shapeRing(shape);
        previewHierarchy = new Cesium.PolygonHierarchy(lonLatsToCartesians(ring));
        previewOutline = lonLatsToCartesians([...ring, ring[0]], 3);
      } else {
        previewHierarchy = undefined;
        previewOutline = undefined;
      }
      previewPath = path && path.length >= 2 ? lonLatsToCartesians(path, 3) : undefined;
      // show 只在变化时改：改 show 会触发实体集合的变化事件
      if (previewFill.show !== !!shape) previewFill.show = !!shape;
      if (previewEdge.show !== !!shape) previewEdge.show = !!shape;
      if (previewLine.show !== !!previewPath) previewLine.show = !!previewPath;
      requestFrame(viewer);
    },
    measure(path, labels, total) {
      measureLayer.entities.removeAll();
      if (path.length >= 1) {
        measureLayer.entities.add({
          polyline: {
            positions: lonLatsToCartesians(path, 3),
            width: 3,
            material: new Cesium.PolylineOutlineMaterialProperty({
              color: Cesium.Color.WHITE,
              outlineColor: OUTLINE,
              outlineWidth: 1.5,
            }),
          },
        });
        path.forEach(([lon, lat]) =>
          measureLayer.entities.add({
            position: Cesium.Cartesian3.fromDegrees(lon, lat, 3),
            point: {
              pixelSize: 7,
              color: Cesium.Color.WHITE,
              outlineColor: OUTLINE,
              outlineWidth: 2,
              disableDepthTestDistance: Number.POSITIVE_INFINITY,
            },
          }),
        );
        labels.forEach((text, k) => {
          const a = path[k];
          const b = path[k + 1];
          if (b) label(measureLayer, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], text);
        });
        if (total) label(measureLayer, path[path.length - 1], total, true);
      }
      requestFrame(viewer);
    },
    // 三维模式下在屏幕坐标里找（见 screenPick.ts）：先看站点柱子，再看鼠标附近的小区点
    pick(position) {
      if (!is3d(viewer)) return gpuPick(position);
      const ground = groundPoint(position);
      if (!ground) return undefined;
      const mpp = metersPerPixel(viewer, ground);
      let node: number | undefined;
      let nodeDistance = Number.POSITIVE_INFINITY;
      nodes.forEach((col, k) => {
        const top = col.cells.length * METERS_PER_CELL;
        const a = Cesium.SceneTransforms.worldToWindowCoordinates(
          scene,
          Cesium.Cartesian3.fromDegrees(col.lon, col.lat, 0),
          new Cesium.Cartesian2(),
        );
        const b = Cesium.SceneTransforms.worldToWindowCoordinates(
          scene,
          Cesium.Cartesian3.fromDegrees(col.lon, col.lat, top),
          new Cesium.Cartesian2(),
        );
        if (!a || !b) return;
        const d = distanceToSegment(position, a, b);
        if (d <= Math.max(5, NODE_RADIUS / mpp) + 2 && d < nodeDistance) {
          node = k;
          nodeDistance = d;
        }
      });
      if (node !== undefined) return { node };
      const c = Cesium.Cartographic.fromCartesian(ground);
      const lon = Cesium.Math.toDegrees(c.longitude);
      const lat = Cesium.Math.toDegrees(c.latitude);
      const radiusDeg = (CELL_HIT_PX * mpp) / (111_320 * Math.max(0.2, Math.cos(c.latitude)));
      let cell: number | undefined;
      let cellDistance = Number.POSITIVE_INFINITY;
      for (const i of cellIndex.near(lon, lat, radiusDeg)) {
        const at = Cesium.SceneTransforms.worldToWindowCoordinates(
          scene,
          Cesium.Cartesian3.fromDegrees(ds.lon[i], ds.lat[i], 2, undefined, scratchCartesian),
          scratchWindow,
        );
        if (!at) continue;
        const d = Math.hypot(at.x - position.x, at.y - position.y);
        if (d <= CELL_HIT_PX && d < cellDistance) {
          cell = i;
          cellDistance = d;
        }
      }
      return cell === undefined ? undefined : { cell };
    },
    ground(position) {
      const cartesian = groundPoint(position);
      if (!cartesian) return undefined;
      const c = Cesium.Cartographic.fromCartesian(cartesian);
      return [Cesium.Math.toDegrees(c.longitude), Cesium.Math.toDegrees(c.latitude)];
    },
    destroy() {
      cancelAnimationFrame(addRaf);
      if (viewer.isDestroyed()) return;
      scene.primitives.remove(points);
      scene.primitives.remove(focus);
      if (nodePrimitive) scene.primitives.remove(nodePrimitive);
      retireOld();
      viewer.dataSources.remove(entities, true);
      viewer.dataSources.remove(previewEntities, true);
      viewer.dataSources.remove(measureLayer, true);
      requestFrame(viewer);
    },
  };
};
