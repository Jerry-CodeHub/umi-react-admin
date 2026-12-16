/**
 * 场景状态栏的读数格式（纯函数，不依赖 Cesium，便于单测）。
 * 口径参照专业 GIS 桌面软件的状态栏：纬经度带半球字母、航向三位补零、高度带千分位与单位。
 */

/** 31.2304° N  121.4737° E（纬度在前，与 MGRS/航海惯例一致） */
export const formatLatLon = (lat: number, lng: number, digits = 4) => {
  const ns = lat >= 0 ? 'N' : 'S';
  // 经度规整到 (-180, 180]，跨日界线拖动时不出现 190° E 这类读数
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  const normalized = wrapped === -180 ? 180 : wrapped;
  const ew = normalized >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(digits)}° ${ns}  ${Math.abs(normalized).toFixed(digits)}° ${ew}`;
};

const groupThousands = (n: number) => Math.round(n).toLocaleString('en-US');

/** 相机/视点高度：≥ 10 km 用 km，否则用 m */
export const formatAltitude = (meters: number) =>
  Math.abs(meters) >= 10_000 ? `${groupThousands(meters / 1000)} km` : `${groupThousands(meters)} m`;

/** 航向 0..359，三位补零：045° */
export const formatHeading = (degrees: number) => {
  const d = Math.round(((degrees % 360) + 360) % 360) % 360;
  return `${String(d).padStart(3, '0')}°`;
};

/** 俯仰带符号（Unicode 减号，等宽字体下与加号同宽）：−35° / +00° */
export const formatPitch = (degrees: number) => {
  const d = Math.round(degrees);
  const sign = d < 0 ? '−' : '+';
  return `${sign}${String(Math.abs(d)).padStart(2, '0')}°`;
};

const NICE_STEPS = [1, 2, 5];

/**
 * 比例尺：给定每像素米数与最大像素宽度，取 1/2/5×10ⁿ 的「整」距离，
 * 返回其像素宽度与标签（≥ 1 km 用 km，< 1 m 用 cm）。米/像素非法时返回 undefined（例如视线没落在地球上）。
 */
export const niceScale = (metersPerPixel: number, maxWidthPx = 96) => {
  if (!Number.isFinite(metersPerPixel) || metersPerPixel <= 0) return undefined;
  const maxMeters = metersPerPixel * maxWidthPx;
  const magnitude = 10 ** Math.floor(Math.log10(maxMeters));
  let meters = magnitude;
  for (const step of NICE_STEPS) {
    if (step * magnitude <= maxMeters) meters = step * magnitude;
  }
  const px = meters / metersPerPixel;
  let label: string;
  if (meters >= 1000) label = `${groupThousands(meters / 1000)} km`;
  else if (meters >= 1) label = `${groupThousands(meters)} m`;
  // 贴地近看（Cesium 默认最近 1 m）时比例尺不足 1 m：改用 cm，避免 0.2 m 被四舍五入成「0 m」
  else label = `${Number((meters * 100).toPrecision(3))} cm`;
  return { meters, px, label };
};
