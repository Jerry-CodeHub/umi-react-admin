/**
 * 海上态势的三维图层：300 艘船用一个 BillboardCollection 画（不是 300 个 Entity），
 * 每帧只在回放时刻或筛选变化时重算位置；尾迹 2 次/秒刷新。这样 ×60 回放时整层更新不到 1ms。
 *
 * 画法参考 MarineTraffic、VesselFinder 等船舶跟踪产品：航行中的船画成指向船头的箭头，
 * 停泊的画成圆点；大小按船长；颜色按船型；尾迹只画最近 30 分钟，由淡到浓。
 */
import * as Cesium from 'cesium';
import { CATEGORY_COLOR, stateAt, vesselLabel, type AisDataset, type Vessel } from '../Shared/aisData';

/** 尾迹长度（秒）。分三段画，越旧越淡，代替逐顶点渐变 */
export const TRAIL_SEC = 1800;
const TRAIL_ALPHA = [0.12, 0.3, 0.62];
const TRAIL_REFRESH_MS = 500;
/** 大船（≥180 米）在近处常显船名，其余只在悬停、选中时显示 */
const BIG_SHIP_M = 180;
const BIG_LABEL_RANGE_M = 12_000;

const makeCanvas = (size: number, draw: (ctx: CanvasRenderingContext2D) => void) => {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx);
  return canvas;
};

/** 白色图形 + 深色描边：billboard.color 会把白色染成船型色，描边仍是深色，在明暗底图上都清楚 */
const ARROW = () =>
  makeCanvas(48, (ctx) => {
    ctx.beginPath();
    ctx.moveTo(24, 3);
    ctx.lineTo(39, 43);
    ctx.lineTo(24, 35);
    ctx.lineTo(9, 43);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(8,14,24,0.9)';
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.fill();
  });

const DOT = () =>
  makeCanvas(32, (ctx) => {
    ctx.beginPath();
    ctx.arc(16, 16, 11, 0, Math.PI * 2);
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(8,14,24,0.9)';
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.fill();
  });

const RING = () =>
  makeCanvas(64, (ctx) => {
    ctx.beginPath();
    ctx.arc(32, 32, 27, 0, Math.PI * 2);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  });

const arrowSize = (v: Vessel) => (v.length ? Math.min(34, Math.max(14, 12 + v.length / 16)) : 14);
const dotSize = (v: Vessel) => (v.length ? Math.min(14, Math.max(7, 6 + v.length / 40)) : 7);

export interface AisLayerState {
  sec: number;
  /** 每艘船是否通过筛选（按 ds.vessels 下标） */
  visible: Uint8Array;
  selected?: number;
  hovered?: number;
}

export interface AisLayer {
  update: (patch: Partial<AisLayerState>) => void;
  /** 当前时刻该船的位置（选中跟随、定位用） */
  positionOf: (index: number) => Cesium.Cartesian3 | undefined;
  pick: (windowPos: Cesium.Cartesian2) => number | undefined;
  destroy: () => void;
}

export function createAisLayer(viewer: Cesium.Viewer, ds: AisDataset, labelFont: string): AisLayer {
  const { scene } = viewer;
  const arrow = ARROW();
  const dot = DOT();
  const billboards = scene.primitives.add(new Cesium.BillboardCollection({ scene })) as Cesium.BillboardCollection;
  const marks = scene.primitives.add(new Cesium.BillboardCollection({ scene })) as Cesium.BillboardCollection;
  const labels = scene.primitives.add(new Cesium.LabelCollection({ scene })) as Cesium.LabelCollection;
  const trails = scene.primitives.add(new Cesium.PolylineCollection()) as Cesium.PolylineCollection;
  const tracks = scene.primitives.add(new Cesium.PolylineCollection()) as Cesium.PolylineCollection;

  const n = ds.vessels.length;
  const colors = ds.vessels.map((v) => Cesium.Color.fromCssColorString(CATEGORY_COLOR[v.category]));
  const kind = new Int8Array(n).fill(-1); // -1 未定，0 圆点，1 箭头
  const bb = ds.vessels.map((v, i) =>
    billboards.add({
      id: i,
      position: Cesium.Cartesian3.ZERO,
      image: dot,
      show: false,
      color: colors[i],
      width: dotSize(v),
      height: dotSize(v),
      alignedAxis: Cesium.Cartesian3.UNIT_Z,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    }),
  );
  const pickScratch = new Cesium.Cartesian2();
  const ring = marks.add({
    position: Cesium.Cartesian3.ZERO,
    image: RING(),
    show: false,
    width: 34,
    height: 34,
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
  });
  const lb = ds.vessels.map((v) =>
    labels.add({
      position: Cesium.Cartesian3.ZERO,
      text: vesselLabel(v),
      font: labelFont,
      show: false,
      fillColor: Cesium.Color.WHITE,
      outlineColor: Cesium.Color.fromCssColorString('#08101c'),
      outlineWidth: 3,
      style: Cesium.LabelStyle.FILL_AND_OUTLINE,
      pixelOffset: new Cesium.Cartesian2(14, -2),
      horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
      verticalOrigin: Cesium.VerticalOrigin.CENTER,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    }),
  );
  // 每艘移动过的船三段尾迹；整窗航迹只给选中的船画一条
  const trailLines = ds.vessels.map((v, i) =>
    v.stationary
      ? []
      : TRAIL_ALPHA.map((alpha) =>
          trails.add({
            show: false,
            width: 2,
            positions: [],
            material: Cesium.Material.fromType('Color', { color: colors[i].withAlpha(alpha) }),
          }),
        ),
  );
  const track = tracks.add({
    show: false,
    width: 2,
    positions: [],
    material: Cesium.Material.fromType('PolylineDash', {
      color: Cesium.Color.WHITE.withAlpha(0.75),
      gapColor: Cesium.Color.TRANSPARENT,
      dashLength: 12,
    }),
  });

  const state: AisLayerState = { sec: 0, visible: new Uint8Array(n).fill(1) };
  const positions: (Cesium.Cartesian3 | undefined)[] = new Array(n);
  let dirty = true;
  let trailsDirty = true;
  let lastTrailWall = 0;
  let lastSelected: number | undefined;
  const cameraHeight = () => viewer.camera.positionCartographic?.height ?? Number.POSITIVE_INFINITY;

  const layoutShips = () => {
    const sec = state.sec;
    const nearEnough = cameraHeight() < BIG_LABEL_RANGE_M;
    for (let i = 0; i < n; i += 1) {
      const v = ds.vessels[i];
      const s = state.visible[i] ? stateAt(v, sec) : undefined;
      const b = bb[i];
      const l = lb[i];
      if (!s) {
        positions[i] = undefined;
        b.show = false;
        l.show = false;
        continue;
      }
      const pos = Cesium.Cartesian3.fromDegrees(s.lon, s.lat, 0, undefined, positions[i] ?? new Cesium.Cartesian3());
      positions[i] = pos;
      b.position = pos;
      b.show = true;
      const k = s.underway && !Number.isNaN(s.bearing) ? 1 : 0;
      if (k !== kind[i]) {
        kind[i] = k;
        b.image = k ? (arrow as unknown as string) : (dot as unknown as string);
        const size = k ? arrowSize(v) : dotSize(v);
        b.width = size;
        b.height = size;
        if (!k) b.rotation = 0;
      }
      if (k) b.rotation = -Cesium.Math.toRadians(s.bearing);
      const focus = i === state.selected || i === state.hovered;
      b.scale = focus ? 1.35 : 1;
      l.position = pos;
      l.show = focus || (nearEnough && (v.length ?? 0) >= BIG_SHIP_M);
      l.scale = focus ? 1 : 0.85;
    }
    const sel = state.selected;
    const selPos = sel === undefined ? undefined : positions[sel];
    ring.show = Boolean(selPos);
    if (selPos && sel !== undefined) {
      ring.position = selPos;
      ring.color = colors[sel];
    }
  };

  const layoutTrails = () => {
    const sec = state.sec;
    for (let i = 0; i < n; i += 1) {
      const lines = trailLines[i];
      if (!lines.length) continue;
      const v = ds.vessels[i];
      const head = positions[i];
      if (!head) {
        lines.forEach((line) => (line.show = false));
        continue;
      }
      const from = sec - TRAIL_SEC;
      const step = TRAIL_SEC / lines.length;
      const pts: { t: number; p: Cesium.Cartesian3 }[] = [];
      for (let k = 0; k < v.t.length && v.t[k] <= sec; k += 1) {
        if (v.t[k] >= from) pts.push({ t: v.t[k], p: Cesium.Cartesian3.fromDegrees(v.lon[k], v.lat[k], 0) });
      }
      pts.push({ t: sec, p: head });
      lines.forEach((line, seg) => {
        const lo = from + seg * step;
        const hi = lo + step;
        // 每段多带上一段的最后一个点，段与段首尾相接
        const segPts: Cesium.Cartesian3[] = [];
        for (let k = 0; k < pts.length; k += 1) {
          const inside = pts[k].t >= lo && pts[k].t <= hi;
          const bridge = !inside && pts[k].t < lo && k + 1 < pts.length && pts[k + 1].t >= lo;
          if (inside || bridge) segPts.push(pts[k].p);
        }
        line.show = segPts.length >= 2;
        if (line.show) line.positions = segPts;
      });
    }
  };

  const layoutTrack = () => {
    const sel = state.selected;
    if (sel === lastSelected) return;
    lastSelected = sel;
    if (sel === undefined || ds.vessels[sel].stationary) {
      track.show = false;
      return;
    }
    const v = ds.vessels[sel];
    const pts: number[] = [];
    for (let k = 0; k < v.t.length; k += 1) pts.push(v.lon[k], v.lat[k]);
    track.positions = Cesium.Cartesian3.fromDegreesArray(pts);
    track.show = true;
  };

  const onPreRender = () => {
    if (dirty) {
      dirty = false;
      layoutShips();
      layoutTrack();
    }
    const wall = performance.now();
    if (trailsDirty && wall - lastTrailWall >= TRAIL_REFRESH_MS) {
      trailsDirty = false;
      lastTrailWall = wall;
      layoutTrails();
    }
  };
  const removePreRender = scene.preRender.addEventListener(onPreRender);
  // 镜头远近决定大船船名显不显示
  const removeCameraChanged = viewer.camera.changed.addEventListener(() => {
    dirty = true;
  });

  return {
    update: (patch) => {
      const timeOnly = Object.keys(patch).every((key) => key === 'sec');
      Object.assign(state, patch);
      dirty = true;
      trailsDirty = true;
      // 时间以外的变化（筛选、选中）立刻重画尾迹，不等节流
      if (!timeOnly) lastTrailWall = 0;
      scene.requestRender();
    },
    positionOf: (index) => positions[index],
    // 在屏幕坐标里直接找最近的船（Mapbox 的做法），不走 scene.pick：
    // GPU 拾取每次要把整个场景再画一遍，悬停时占了主线程一半；300 艘船算屏幕坐标不到 0.1 毫秒
    pick: (windowPos) => {
      if (scene.mode !== Cesium.SceneMode.SCENE3D) {
        const picked = scene.pick(windowPos) as { collection?: unknown; id?: unknown } | undefined;
        return picked?.collection === billboards && typeof picked.id === 'number' ? picked.id : undefined;
      }
      const occluder = new Cesium.EllipsoidalOccluder(scene.globe.ellipsoid, viewer.camera.positionWC);
      let best: number | undefined;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let i = 0; i < n; i += 1) {
        const pos = positions[i];
        if (!pos || !bb[i].show || !occluder.isPointVisible(pos)) continue;
        const at = Cesium.SceneTransforms.worldToWindowCoordinates(scene, pos, pickScratch);
        if (!at) continue;
        const distance = Math.hypot(at.x - windowPos.x, at.y - windowPos.y);
        // 图标半径再放宽 4 像素，小船也好点
        if (distance <= ((bb[i].width ?? 14) * bb[i].scale) / 2 + 4 && distance < bestDistance) {
          best = i;
          bestDistance = distance;
        }
      }
      return best;
    },
    destroy: () => {
      removePreRender();
      removeCameraChanged();
      if (viewer.isDestroyed()) return;
      [billboards, marks, labels, trails, tracks].forEach((p) => scene.primitives.remove(p));
    },
  };
}
