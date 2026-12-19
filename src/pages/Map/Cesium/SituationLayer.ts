/**
 * 海上态势的三维图层：300 艘船用一个 BillboardCollection 画（不是 300 个 Entity），
 * 每帧只在回放时刻或筛选变化时重算位置；尾迹 2 次/秒刷新。这样 ×60 回放时整层更新不到 1ms。
 * 回放时每帧的开销压到最低：报告下标从上一帧往后找（不每帧二分）、状态写进复用的对象、
 * 船名标签只在显示时才挪（隐藏的标签每帧改位置会让整个标签集合重写顶点）、
 * 尾迹按颜色排好顺序（同色的折线合成一次绘制，三百多次 draw call 降到三十次以内）。
 *
 * 画法参考 MarineTraffic、VesselFinder 等船舶跟踪产品：航行中的船画成船体剪影（船头朝航向），
 * 停泊的画成圆点；大小按船长；颜色按船型；尾迹只画最近 30 分钟，由淡到浓。
 */
import * as Cesium from 'cesium';
import {
  CATEGORIES,
  CATEGORY_COLOR,
  isPresentAt,
  reportIndexAt,
  reportIndexFrom,
  vesselLabel,
  writeStateAt,
  type AisDataset,
  type Vessel,
  type VesselState,
} from '../Shared/aisData';

/** 尾迹长度（秒）。分三段画，越旧越淡，代替逐顶点渐变 */
export const TRAIL_SEC = 1800;
const TRAIL_ALPHA = [0.1, 0.3, 0.75];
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

const makeCanvasWH = (w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) => {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx);
  return canvas;
};

/**
 * 航行中的船：船体俯视剪影（尖船首、方船尾，中间一道浅色上层建筑），不再是通用箭头。
 * 白色图形 + 深色描边：billboard.color 会把白色染成船型色，描边仍是深色，在明暗底图上都清楚；
 * 上层建筑画成半透明白，染色后比船体浅一档，船头朝向一眼看得出
 */
const SHIP_W = 28;
const SHIP_H = 64;
const SHIP = () =>
  makeCanvasWH(SHIP_W, SHIP_H, (ctx) => {
    const hull = new Path2D();
    hull.moveTo(14, 3);
    hull.bezierCurveTo(22, 12, 24, 20, 24, 28);
    hull.lineTo(24, 56);
    hull.quadraticCurveTo(24, 61, 19, 61);
    hull.lineTo(9, 61);
    hull.quadraticCurveTo(4, 61, 4, 56);
    hull.lineTo(4, 28);
    hull.bezierCurveTo(4, 20, 6, 12, 14, 3);
    hull.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = 'rgba(8,14,24,0.92)';
    ctx.stroke(hull);
    ctx.fillStyle = '#fff';
    ctx.fill(hull);
    // 上层建筑（靠船尾）
    ctx.fillStyle = 'rgba(8,14,24,0.28)';
    ctx.beginPath();
    ctx.roundRect(8, 42, 12, 9, 2);
    ctx.fill();
  });

/** 停泊 / 锚泊：小圆点，外圈细描边，中心一个深点（像海图上的锚位标记） */
const DOT = () =>
  makeCanvas(32, (ctx) => {
    ctx.beginPath();
    ctx.arc(16, 16, 11, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(8,14,24,0.9)';
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(16, 16, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(8,14,24,0.45)';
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

/** 选中船外面一圈向外扩散、渐隐的波纹（雷达回波式提示），实圈之外再加一层动效 */
const PULSE = () =>
  makeCanvas(96, (ctx) => {
    ctx.beginPath();
    ctx.arc(48, 48, 44, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  });
const PULSE_MS = 1600;

/** 船体长度（像素），按船长缩放 */
const arrowSize = (v: Vessel) => (v.length ? Math.min(40, Math.max(16, 12 + v.length / 12)) : 16);
const dotSize = (v: Vessel) => (v.length ? Math.min(13, Math.max(7, 6 + v.length / 45)) : 7);

export interface AisLayerState {
  sec: number;
  /** 每艘船是否通过筛选（按 ds.vessels 下标） */
  visible: Uint8Array;
  selected?: number;
  hovered?: number;
  /** 选中一艘时把其余船压暗（测向页：只看正在核验的那艘） */
  dimOthers?: boolean;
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
  const arrow = SHIP();
  const pulseImage = PULSE();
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
  const pulse = marks.add({
    position: Cesium.Cartesian3.ZERO,
    image: pulseImage,
    show: false,
    width: 34,
    height: 34,
    disableDepthTestDistance: Number.POSITIVE_INFINITY,
  });
  const reducedMotion =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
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
  // 每艘移动过的船三段尾迹；整窗航迹只给选中的船画一条。
  // PolylineCollection 按「材质参数相同且相邻」合并绘制：按 透明度 → 船型 的顺序建，
  // 同色同透明度的尾迹排在一起，绘制次数从每条一次（三百多次）降到最多 30 次
  const trailLines: Cesium.Polyline[][] = ds.vessels.map(() => []);
  TRAIL_ALPHA.forEach((alpha, seg) => {
    CATEGORIES.forEach((category) => {
      ds.vessels.forEach((v, i) => {
        if (v.stationary || v.category !== category) return;
        trailLines[i][seg] = trails.add({
          show: false,
          width: seg === TRAIL_ALPHA.length - 1 ? 2.5 : 2,
          positions: [],
          material: Cesium.Material.fromType('Color', { color: colors[i].withAlpha(alpha) }),
        });
      });
    });
  });
  // 船型不在 CATEGORIES 里的（理论上没有）也补上，保证每艘移动的船都有三段
  ds.vessels.forEach((v, i) => {
    if (v.stationary) return;
    TRAIL_ALPHA.forEach((alpha, seg) => {
      trailLines[i][seg] ??= trails.add({
        show: false,
        width: 2,
        positions: [],
        material: Cesium.Material.fromType('Color', { color: colors[i].withAlpha(alpha) }),
      });
    });
  });
  // 报告点的世界坐标按船缓存，尾迹刷新时不再每次重算
  const reportPoints: (Cesium.Cartesian3[] | undefined)[] = new Array(n);
  const reportPoint = (i: number, k: number) => {
    let pts = reportPoints[i];
    if (!pts) {
      pts = [];
      reportPoints[i] = pts;
    }
    pts[k] ??= Cesium.Cartesian3.fromDegrees(ds.vessels[i].lon[k], ds.vessels[i].lat[k], 0);
    return pts[k];
  };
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
  /** 每艘船上一帧所在的报告下标，下一帧从这里往后找 */
  const cursor = new Int32Array(n);
  /** 上一帧算出的经纬度：没动的船（系泊船占多数）不重算世界坐标 */
  const lastLon = new Float64Array(n).fill(Number.NaN);
  const lastLat = new Float64Array(n).fill(Number.NaN);
  const scratchState: VesselState = { lon: 0, lat: 0, sog: 0, bearing: 0, cog: 0, heading: 0, underway: false };
  let dirty = true;
  let trailsDirty = true;
  let lastTrailWall = 0;
  let lastSelected: number | undefined;
  const cameraHeight = () => viewer.camera.positionCartographic?.height ?? Number.POSITIVE_INFINITY;
  /** 每艘船当前写进去的透明度：只在变化时改颜色（改 billboard 颜色要重写它的顶点） */
  const alphaOf = new Float32Array(n).fill(1);

  /** 常显船名的避让：已经放下的标签占的屏幕框（左、上、右、下），后来的和它们重叠就不显示 */
  const placed: number[] = [];
  const labelScratch = new Cesium.Cartesian2();
  const collides = (x: number, y: number, w: number) => {
    for (let k = 0; k < placed.length; k += 4) {
      if (x < placed[k + 2] && x + w > placed[k] && y - 9 < placed[k + 3] && y + 9 > placed[k + 1]) return true;
    }
    return false;
  };

  const layoutShips = () => {
    const sec = state.sec;
    const nearEnough = cameraHeight() < BIG_LABEL_RANGE_M;
    placed.length = 0;
    for (let i = 0; i < n; i += 1) {
      const v = ds.vessels[i];
      const b = bb[i];
      const l = lb[i];
      const report = state.visible[i] ? reportIndexFrom(v, sec, cursor[i]) : -1;
      if (report >= 0) cursor[i] = report;
      if (!isPresentAt(v, sec, report)) {
        positions[i] = undefined;
        b.show = false;
        l.show = false;
        continue;
      }
      const s = writeStateAt(v, sec, report, scratchState);
      let pos = positions[i];
      if (!pos || s.lon !== lastLon[i] || s.lat !== lastLat[i]) {
        pos = Cesium.Cartesian3.fromDegrees(s.lon, s.lat, 0, undefined, pos ?? new Cesium.Cartesian3());
        lastLon[i] = s.lon;
        lastLat[i] = s.lat;
      }
      positions[i] = pos;
      b.position = pos;
      b.show = true;
      const k = s.underway && !Number.isNaN(s.bearing) ? 1 : 0;
      if (k !== kind[i]) {
        kind[i] = k;
        b.image = k ? (arrow as unknown as string) : (dot as unknown as string);
        const size = k ? arrowSize(v) : dotSize(v);
        b.width = k ? size * (SHIP_W / SHIP_H) : size;
        b.height = size;
        if (!k) b.rotation = 0;
      }
      if (k) b.rotation = -Cesium.Math.toRadians(s.bearing);
      const focus = i === state.selected || i === state.hovered;
      b.scale = focus ? 1.35 : 1;
      const alpha = state.dimOthers && state.selected !== undefined && !focus ? 0.28 : 1;
      if (alpha !== alphaOf[i]) {
        alphaOf[i] = alpha;
        b.color = colors[i].withAlpha(alpha);
      }
      let showLabel = focus || (nearEnough && (v.length ?? 0) >= BIG_SHIP_M);
      // 港池里大船挨着停，船名会叠成一团（MarineTraffic 的做法：先到先得，挤不下的只显示图标）
      if (showLabel && !focus) {
        const at = Cesium.SceneTransforms.worldToWindowCoordinates(scene, pos, labelScratch);
        const w = vesselLabel(v).length * 7.5 + 16;
        if (!at || collides(at.x, at.y, w)) showLabel = false;
        else placed.push(at.x, at.y - 9, at.x + w, at.y + 9);
      }
      // 隐藏的标签不跟着挪：改位置会改它每个字形的 billboard，整个标签集合重写顶点
      if (showLabel) {
        l.position = pos;
        l.scale = focus ? 1 : 0.85;
      }
      l.show = showLabel;
    }
    const sel = state.selected;
    const selPos = sel === undefined ? undefined : positions[sel];
    ring.show = Boolean(selPos);
    pulse.show = Boolean(selPos) && !reducedMotion;
    if (selPos && sel !== undefined) {
      ring.position = selPos;
      ring.color = colors[sel];
      pulse.position = selPos;
    }
  };

  // 尾迹点（时刻、位置）的复用缓冲
  const ptsT: number[] = [];
  const ptsP: Cesium.Cartesian3[] = [];
  /** 藏起来的尾迹清空顶点：PolylineCollection 每帧给每条有顶点的折线算一次材质键，隐藏的也算 */
  const hideLine = (line: Cesium.Polyline) => {
    line.show = false;
    if (line.positions.length) line.positions = [];
  };

  const layoutTrails = () => {
    const sec = state.sec;
    for (let i = 0; i < n; i += 1) {
      const lines = trailLines[i];
      if (!lines.length) continue;
      const v = ds.vessels[i];
      const head = positions[i];
      if (!head) {
        lines.forEach(hideLine);
        continue;
      }
      const from = sec - TRAIL_SEC;
      const step = TRAIL_SEC / lines.length;
      ptsT.length = 0;
      ptsP.length = 0;
      // 从窗口起点二分定位，不再每次从第一条报告扫起
      const first = Math.max(0, reportIndexAt(v, from));
      for (let k = first; k < v.t.length && v.t[k] <= sec; k += 1) {
        if (v.t[k] >= from) {
          ptsT.push(v.t[k]);
          ptsP.push(reportPoint(i, k));
        }
      }
      // 船头每帧原地改写，尾迹存一份拷贝
      ptsT.push(sec);
      ptsP.push(Cesium.Cartesian3.clone(head));
      lines.forEach((line, seg) => {
        const lo = from + seg * step;
        const hi = lo + step;
        // 每段多带上一段的最后一个点，段与段首尾相接
        const segPts: Cesium.Cartesian3[] = [];
        for (let k = 0; k < ptsT.length; k += 1) {
          const inside = ptsT[k] >= lo && ptsT[k] <= hi;
          const bridge = !inside && ptsT[k] < lo && k + 1 < ptsT.length && ptsT[k + 1] >= lo;
          if (inside || bridge) segPts.push(ptsP[k]);
        }
        if (segPts.length >= 2) {
          line.positions = segPts;
          line.show = true;
        } else hideLine(line);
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
    if (pulse.show && state.selected !== undefined) {
      // 波纹：每 1.6 秒从实圈处扩到两倍大、同时淡出；只在出帧时推进（回放时每帧都出，暂停时停在原处）
      const phase = (performance.now() % PULSE_MS) / PULSE_MS;
      const size = 34 * (1 + phase);
      pulse.width = size;
      pulse.height = size;
      pulse.color = colors[state.selected].withAlpha(0.7 * (1 - phase));
    }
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
      // 暂停时时钟每帧照样派发 onTick：时刻没变就什么都不做，也不请求出帧（原来暂停时仍按 60 帧/秒重画）
      if (timeOnly && (patch.sec === undefined || patch.sec === state.sec)) return;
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
