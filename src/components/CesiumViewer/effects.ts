/**
 * 演示特效工具库：六页复用的「弹药」——扫描圈、流光材质、目标图标。
 * 动画一律只改着色器 uniform 或颜色，不改几何：几何属性用 CallbackProperty 会让 Cesium 每帧重建图元。
 */
import * as Cesium from 'cesium';

export interface ScanRingOptions {
  /** 扫描中心（度） */
  lon: number;
  lat: number;
  color?: string;
  /** 最大扫描半径（米） */
  maxRadius?: number;
  /** 一圈扫完的时长（秒） */
  duration?: number;
  /** 环心高度（米），跟随飞行目标时给目标高度 */
  height?: number;
}

/* ------------------------------ GPU 着色器材质 ------------------------------ */

/**
 * 着色器材质属性：动画只改 uniform（相位、角度），几何只建一次。
 * 早先扫描圈用 CallbackProperty 驱动半径、波束每 100ms 换一张画布纹理——前者让 Cesium 每帧
 * 重新三角化一个 28 万米的贴地椭圆，后者每拍重建整个贴地图元，是三维页掉帧的大头。
 */
class ShaderMaterialProperty {
  readonly definitionChanged = new Cesium.Event();
  readonly isConstant = false;
  constructor(
    private readonly type: string,
    private readonly uniformsAt: (time: Cesium.JulianDate | undefined) => Record<string, unknown>,
  ) {}
  getType() {
    return this.type;
  }
  getValue(time: Cesium.JulianDate | undefined, result: Record<string, unknown> = {}) {
    return Object.assign(result, this.uniformsAt(time));
  }
  equals(other: unknown) {
    return this === other;
  }
}

type MaterialCache = { addMaterial: (type: string, template: object) => void; getMaterial: (type: string) => unknown };
const materialCache = () => (Cesium.Material as unknown as { _materialCache: MaterialCache })._materialCache;

/** 注册一次自定义 fabric 材质（Cesium 官方 Sandcastle 的自定义材质同一做法） */
const registerMaterial = (type: string, uniforms: Record<string, unknown>, source: string) => {
  const cache = materialCache();
  if (cache.getMaterial(type)) return;
  cache.addMaterial(type, {
    fabric: { type, uniforms, source },
    translucent: () => true,
  });
};

const SCAN_RING = 'DemoScanRing';
const RADAR_SWEEP = 'DemoRadarSweep';

/* 扩张波前：两道错相位的细亮环向外推、随半径渐隐，外缘留一圈淡淡的作用距离线 */
const SCAN_RING_GLSL = `
float demoWave(float d, float front) {
  float edge = smoothstep(front - 0.05, front, d) * (1.0 - smoothstep(front, front + 0.008, d));
  float wake = smoothstep(front - 0.30, front, d) * step(d, front) * 0.22;
  return (edge + wake) * (1.0 - front);
}
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);
  float d = length(materialInput.st - vec2(0.5)) * 2.0;
  float waves = demoWave(d, phase) + demoWave(d, fract(phase + 0.5));
  float rim = (1.0 - smoothstep(0.0, 0.012, abs(d - 0.985))) * 0.35;
  material.diffuse = color.rgb;
  material.emission = color.rgb * 0.25 * waves;
  material.alpha = color.a * clamp(waves + rim, 0.0, 1.0) * step(d, 1.0);
  return material;
}`;

/* 雷达波束：前沿一条亮线 + 身后按角度衰减的余辉；三道距离环。angle 自正北顺时针（弧度） */
const RADAR_SWEEP_GLSL = `
czm_material czm_getMaterial(czm_materialInput materialInput) {
  czm_material material = czm_getDefaultMaterial(materialInput);
  vec2 p = materialInput.st - vec2(0.5);
  float d = length(p) * 2.0;
  float a = atan(p.x, p.y);
  float behind = mod(angle - a, 6.2831853);
  float tail = pow(1.0 - smoothstep(0.0, trail, behind), 1.6);
  float beam = 1.0 - smoothstep(0.0, 0.018, behind);
  float ringPos = abs(fract(d * 3.0 + 0.5) - 0.5) / 3.0;
  float rings = (1.0 - smoothstep(0.0, 0.004, ringPos)) * 0.22;
  float inside = 1.0 - smoothstep(0.99, 1.0, d);
  material.diffuse = mix(color.rgb, vec3(0.75, 0.88, 1.0), beam);
  material.emission = color.rgb * 0.3 * beam;
  material.alpha = clamp(tail * 0.34 + beam * 0.85 + rings, 0.0, 1.0) * inside;
  return material;
}`;

/** 相位 0..1：取自 Cesium 时钟（暂停即冻结、倍速即加速）；同一帧内多次求值结果一致 */
const clockPhase = (time: Cesium.JulianDate | undefined, period: number) => {
  const seconds = time ? time.dayNumber * 86_400 + time.secondsOfDay : performance.now() / 1000;
  return (seconds % period) / period;
};

/** 扫描圈材质：配固定半径（作用距离）的椭圆使用 */
export const scanRingMaterial = (css: string, period = 3) => {
  registerMaterial(SCAN_RING, { color: Cesium.Color.WHITE, phase: 0 }, SCAN_RING_GLSL);
  const color = Cesium.Color.fromCssColorString(css).withAlpha(0.55);
  return new ShaderMaterialProperty(SCAN_RING, (time) => ({
    color,
    phase: clockPhase(time, period),
  })) as unknown as Cesium.MaterialProperty;
};

/**
 * 雷达扫描圈：作用距离内两道波前循环外扩。椭圆几何固定为最大半径，只有着色器相位在变。
 */
export const addScanRing = (
  viewer: Cesium.Viewer,
  { lon, lat, color = '#1677ff', maxRadius = 60_000, duration = 3, height }: ScanRingOptions,
) =>
  viewer.entities.add({
    position: Cesium.Cartesian3.fromDegrees(lon, lat, height ?? 0),
    ellipse: {
      semiMajorAxis: maxRadius,
      semiMinorAxis: maxRadius,
      ...(height === undefined ? {} : { height }),
      material: scanRingMaterial(color, duration),
    },
  });

/** 雷达波束材质：angleAt 给出当前波束方位（弧度，自正北顺时针），trail 为余辉张角（弧度） */
export const radarSweepMaterial = (
  css: string,
  angleAt: (time: Cesium.JulianDate | undefined) => number,
  trail = (100 * Math.PI) / 180,
) => {
  registerMaterial(RADAR_SWEEP, { color: Cesium.Color.WHITE, angle: 0, trail: 1 }, RADAR_SWEEP_GLSL);
  const color = Cesium.Color.fromCssColorString(css);
  return new ShaderMaterialProperty(RADAR_SWEEP, (time) => ({
    color,
    angle: angleAt(time),
    trail,
  })) as unknown as Cesium.MaterialProperty;
};

/**
 * 双缓冲画布贴图：每次 paint 画进后台画布再翻面，材质经 CallbackProperty 读当前前台画布。
 * Cesium 只在画布对象变化时重传纹理，图元本身不重建（此前每拍 new ImageMaterialProperty，
 * 贴地矩形整块重建，期间闪一下）。
 */
export const createCanvasFlipbook = (width: number, height: number) => {
  const make = () => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  };
  const pages = [make(), make()];
  let front = 0;
  return {
    material: new Cesium.ImageMaterialProperty({
      image: new Cesium.CallbackProperty(() => pages[front], false),
      transparent: true,
    }),
    /** 在后台画布上作画，完成后翻到前台；返回刚画好的画布 */
    paint: (draw: (canvas: HTMLCanvasElement) => void) => {
      const back = pages[1 - front];
      draw(back);
      front = 1 - front;
      return back;
    },
  };
};

/** 流光 polyline 材质：比纯色/虚线更有「能量在线路里流动」的观感 */
export const glowMaterial = (css: string, alpha = 0.9) =>
  new Cesium.PolylineGlowMaterialProperty({
    glowPower: 0.28,
    taperPower: 0.6,
    color: Cesium.Color.fromCssColorString(css).withAlpha(alpha),
  });

/** 用 canvas 画目标图标（billboard 用），避免依赖外部图片资源 */
const drawIcon = (kind: 'ship' | 'aircraft', css: string) => {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = css;
  if (kind === 'aircraft') {
    // 纸飞机：朝正上，billboard rotation 转航向
    ctx.beginPath();
    ctx.moveTo(32, 4);
    ctx.lineTo(58, 56);
    ctx.lineTo(32, 42);
    ctx.lineTo(6, 56);
    ctx.closePath();
    ctx.fill();
  } else {
    // 船体 + 航向桅杆
    ctx.beginPath();
    ctx.moveTo(10, 38);
    ctx.lineTo(54, 38);
    ctx.lineTo(46, 54);
    ctx.lineTo(18, 54);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(30, 8, 4, 30);
    ctx.beginPath();
    ctx.moveTo(34, 10);
    ctx.lineTo(52, 32);
    ctx.lineTo(34, 32);
    ctx.closePath();
    ctx.fill();
  }
  return canvas.toDataURL();
};

let iconCache: Record<string, string> = {};

/** 目标图标（dataURL，按 kind+颜色缓存）：船/飞机的剪影，配 billboard 使用 */
export const targetIcon = (kind: 'ship' | 'aircraft', css: string) => {
  const key = `${kind}:${css}`;
  iconCache[key] ??= drawIcon(kind, css);
  return iconCache[key];
};

/* ------------------------------ 态势特效（重构新增） ------------------------------ */

/** 呼吸围栏材质：墙体透明度随时间正弦起伏（电子围栏的「警戒呼吸」） */
export const breathingWall = (css: string, peakAlpha = 0.35, period = 3.2) => {
  const base = Cesium.Color.fromCssColorString(css);
  const epoch = performance.now();
  return new Cesium.ColorMaterialProperty(
    new Cesium.CallbackProperty((time?: Cesium.JulianDate) => {
      const ms = time ? Cesium.JulianDate.toDate(time).getTime() : performance.now();
      const phase = (((ms - epoch) / 1000) % period) / period;
      return base.withAlpha(peakAlpha * (0.35 + 0.65 * Math.sin(phase * Math.PI * 2) ** 2));
    }, false),
  );
};

/** 选中脉冲圈：固定半径、透明度脉冲（选中站点/目标的高亮，与扩张扫描圈区分） */
export const pulseRing = (css: string, radius: number, period = 1.6) => {
  const base = Cesium.Color.fromCssColorString(css);
  const epoch = performance.now();
  const phaseOf = (time?: Cesium.JulianDate) => {
    const ms = time ? Cesium.JulianDate.toDate(time).getTime() : performance.now();
    return (((ms - epoch) / 1000) % period) / period;
  };
  return {
    semiMajorAxis: radius,
    semiMinorAxis: radius,
    material: new Cesium.ColorMaterialProperty(
      new Cesium.CallbackProperty((time?: Cesium.JulianDate) => base.withAlpha(0.5 * (1 - phaseOf(time))), false),
    ),
  };
};

/** 泛光后处理（发光业务图层的「能量感」）：中端机型可关，返回是否支持 */
export const setBloom = (viewer: Cesium.Viewer, enabled: boolean, strength = 0.35) => {
  const bloom = viewer.scene.postProcessStages.bloom;
  if (!bloom) return false;
  bloom.enabled = enabled;
  bloom.uniforms.glowOnly = false;
  bloom.uniforms.delta = 0.9;
  bloom.uniforms.sigma = 3.78;
  bloom.uniforms.stepSize = 5;
  // strength 挂在 uniforms.brightness（0..1 映射到 0.05..0.6，避免过曝）
  bloom.uniforms.brightness = 0.05 + strength * 0.55;
  return true;
};

/** 统一标签样式：六场景的 entity label 一套口径（字号/衬底/描边），避免各页各配 */
export const tagLabel = (
  options: {
    font?: string;
    offset?: [number, number];
    fillCss?: string;
    background?: string;
  } = {},
) => ({
  font: options.font ?? "500 12px system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif",
  pixelOffset: new Cesium.Cartesian2(...(options.offset ?? [0, -22])),
  fillColor: Cesium.Color.fromCssColorString(options.fillCss ?? '#ffffff'),
  showBackground: true,
  backgroundColor: Cesium.Color.fromCssColorString(options.background ?? 'rgba(6,16,27,0.72)'),
  backgroundPadding: new Cesium.Cartesian2(5, 3),
  distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 1_200_000),
});

/** 由位置属性求航向（弧度，顺时针自北）→ billboard rotation（逆时针）：图标始终指着前进方向 */
export const headingRotation = (viewer: Cesium.Viewer, position: Cesium.PositionProperty, sampleSeconds = 180) =>
  new Cesium.CallbackProperty(() => {
    const now = viewer.clock.currentTime;
    const p1 = position.getValue(now);
    const p2 = position.getValue(Cesium.JulianDate.addSeconds(now, sampleSeconds, new Cesium.JulianDate()));
    if (!p1 || !p2) return 0;
    const c1 = viewer.scene.globe.ellipsoid.cartesianToCartographic(p1);
    const c2 = viewer.scene.globe.ellipsoid.cartesianToCartographic(p2);
    const heading = Math.atan2(
      (c2.longitude - c1.longitude) * Math.cos((c1.latitude + c2.latitude) / 2),
      c2.latitude - c1.latitude,
    );
    return -heading;
  }, false);
