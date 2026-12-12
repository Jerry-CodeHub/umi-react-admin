// 全局类型声明（与 config.ts / config.github.ts 的 define 块一一对应）

// Cesium Ion Token（可选：未配置时用 HTTPS OSM，不使用共享 token）
declare const CESIUM_ION_TOKEN: string | undefined;
declare const CESIUM_BASE_URL: string;

// 站点资源根路径（主产线 '/'，GitHub Pages '/umi-react-admin/'）
declare const PUBLIC_PATH: string;
/** pdf.js cmaps / standard_fonts 的 CDN 根地址；空串表示自托管（config/staticCdn.ts） */
declare const PDF_ASSET_BASE: string;

// 显式演示模式；真实模式使用同源 HttpOnly Cookie，会话凭证不进入 JS 存储
declare const UMI_APP_DEMO_MODE: boolean;
// 真实后端同源路径前缀（如 '/' 或 '/backend'）
declare const UMI_APP_API_BASE: string | undefined;

// 高德 Web 端 Key 与安全密钥（可选，见 config.ts define 注释）
declare const AMAP_KEY: string | undefined;
declare const AMAP_SECURITY_CODE: string | undefined;

interface Window {
  Cesium?: typeof import('cesium');
  /** AMap JS API 2.0 的安全密钥配置（必须在 JS API 脚本加载前设置） */
  _AMapSecurityConfig?: { securityJsCode: string };
}

// 构建信息（config/buildInfo.ts）
declare const BUILD_INFO: { sha: string; time: string; target: string };
