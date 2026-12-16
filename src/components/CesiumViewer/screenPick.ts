/**
 * 不走 GPU 的悬停拾取：在屏幕坐标里找鼠标附近的点。
 *
 * scene.pick 每次要把整个场景再画一遍到拾取缓冲，测量里悬停时每秒要花 360–530 毫秒主线程；
 * 点状数据（基站、船）改成「经纬度网格索引先筛候选，再算几个候选的屏幕坐标」后，每次不到 0.1 毫秒。
 * 只在三维模式下用；二维、哥伦布视图仍回落到 scene.pick。
 */
import * as Cesium from 'cesium';

/** 经纬度网格索引：按 cellDeg 见方分桶，查询某点周围半径内的候选下标 */
export interface LonLatIndex {
  near(lon: number, lat: number, radiusDeg: number): number[];
}

export const buildLonLatIndex = (lon: ArrayLike<number>, lat: ArrayLike<number>, cellDeg = 0.01): LonLatIndex => {
  const buckets = new Map<number, number[]>();
  const keyOf = (ix: number, iy: number) => ix * 40_000 + iy;
  const cellX = (x: number) => Math.floor((x + 180) / cellDeg);
  const cellY = (y: number) => Math.floor((y + 90) / cellDeg);
  for (let i = 0; i < lon.length; i += 1) {
    const key = keyOf(cellX(lon[i]), cellY(lat[i]));
    const bucket = buckets.get(key);
    if (bucket) bucket.push(i);
    else buckets.set(key, [i]);
  }
  return {
    near(x, y, radiusDeg) {
      const out: number[] = [];
      // 半径太大（拉得很远）时最多扫 41×41 个桶，防止一次查询扫遍全国
      const span = Math.min(20, Math.ceil(radiusDeg / cellDeg));
      const cx = cellX(x);
      const cy = cellY(y);
      for (let ix = cx - span; ix <= cx + span; ix += 1) {
        for (let iy = cy - span; iy <= cy + span; iy += 1) {
          const bucket = buckets.get(keyOf(ix, iy));
          if (bucket) for (const i of bucket) out.push(i);
        }
      }
      return out;
    },
  };
};

/** 某个地面点上，一个 CSS 像素大约是多少米 */
export const metersPerPixel = (viewer: Cesium.Viewer, at: Cesium.Cartesian3) => {
  const frustum = viewer.camera.frustum as Cesium.PerspectiveFrustum;
  const fovy = frustum.fovy ?? Cesium.Math.toRadians(60);
  const height = (viewer.scene.canvas as HTMLCanvasElement).clientHeight || 1;
  return (2 * Cesium.Cartesian3.distance(viewer.camera.positionWC, at) * Math.tan(fovy / 2)) / height;
};

/** 屏幕上点到线段的距离（像素） */
export const distanceToSegment = (p: Cesium.Cartesian2, a: Cesium.Cartesian2, b: Cesium.Cartesian2) => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};

export const is3d = (viewer: Cesium.Viewer) => viewer.scene.mode === Cesium.SceneMode.SCENE3D;
