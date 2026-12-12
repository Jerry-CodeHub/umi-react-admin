import { readFileSync } from 'fs';
import { createRequire } from 'module';
import path from 'path';

/**
 * 体积最大的两组静态资源改由公共 npm CDN 提供（只影响 GitHub Pages 产线，dist 约少 9.6MB）：
 * - Cesium 运行时目录（Workers / ThirdParty / Assets / Widgets，约 7.7MB）：经 CESIUM_BASE_URL 指过去；
 *   跨域的 worker 由 Cesium 自己包一层同源 blob（`import "<cdn>/Workers/x.js"`），所以 CSP 要放行 CDN 主机。
 * - pdf.js 的 cmaps / standard_fonts（约 2.5MB）：只在打开 PDF 页、遇到对应字体时按需拉取。
 *
 * 版本号从已安装的包读取，升级依赖后 CDN 路径自动跟着变，不会出现「代码是新版、资源是旧版」。
 *
 * 只给 GitHub Pages 产线开（公开演示站，本来就要外网）：Docker 内网部署与 Vercel 继续自托管，
 * 断网环境照样能用。开关：
 * - UMI_STATIC_CDN=none：任何产线都自托管；
 * - UMI_STATIC_CDN=<基址>：任何产线都走该 CDN，例如国内访问可换成 npmmirror 的 npm 文件地址；
 *   基址按 `<基址>/<包名>@<版本>/<路径>` 拼接，与 jsDelivr 的 /npm 路径同构。
 *   注意：这里只把 CDN 源加进 meta CSP。Vercel / Cloudflare Pages / nginx 另以响应头下发 CSP，
 *   浏览器同时执行两份策略，在这些平台显式启用 CDN 时要把该源手动加进 vercel.json、public/_headers、
 *   nginx/security-headers.conf（csp-consistency 测试仍按不含 CDN 的 buildCsp() 比对）。
 */
export const DEFAULT_CDN_BASE = 'https://cdn.jsdelivr.net/npm';

const requireFromRoot = createRequire(path.join(__dirname, '../package.json'));

const installedVersion = (pkg: string) => {
  const pkgJson = requireFromRoot.resolve(`${pkg}/package.json`);
  return (JSON.parse(readFileSync(pkgJson, 'utf8')) as { version: string }).version;
};

export type StaticCdn = {
  /** CDN 主机（https://host），用于 CSP 放行 */
  origin: string;
  cesiumBaseUrl: string;
  pdfAssetBase: string;
};

export const resolveStaticCdn = (
  env: Record<string, string | undefined> = process.env,
  version: (pkg: string) => string = installedVersion,
): StaticCdn | null => {
  const flag = env.UMI_STATIC_CDN?.trim();
  if (flag === 'none') return null;
  if (!flag && env.UMI_ENV !== 'github') return null;
  const base = (flag || DEFAULT_CDN_BASE).replace(/\/+$/, '');
  const url = new URL(base);
  if (url.protocol !== 'https:') throw new Error(`UMI_STATIC_CDN must be an https URL, got ${base}`);
  return {
    origin: url.origin,
    cesiumBaseUrl: `${base}/cesium@${version('cesium')}/Build/Cesium/`,
    pdfAssetBase: `${base}/pdfjs-dist@${version('pdfjs-dist')}/`,
  };
};

/** 自托管时 config.ts 拷贝进 dist 的目录；走 CDN 时只保留 Cesium 的 LICENSE */
export const staticCopies = (cdn: StaticCdn | null) => [
  { from: 'node_modules/cesium/LICENSE.md', to: 'dist/Cesium/LICENSE.md' },
  ...(cdn
    ? []
    : [
        { from: 'node_modules/pdfjs-dist/cmaps', to: 'dist/cmaps' },
        { from: 'node_modules/pdfjs-dist/standard_fonts', to: 'dist/standard_fonts' },
        { from: 'node_modules/cesium/Build/Cesium/Workers', to: 'dist/Cesium/Workers' },
        { from: 'node_modules/cesium/Build/Cesium/ThirdParty', to: 'dist/Cesium/ThirdParty' },
        { from: 'node_modules/cesium/Build/Cesium/Assets', to: 'dist/Cesium/Assets' },
        { from: 'node_modules/cesium/Build/Cesium/Widgets', to: 'dist/Cesium/Widgets' },
      ]),
];
