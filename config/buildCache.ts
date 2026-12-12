import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';

type WebpackChainConfig = {
  cache: (options: Record<string, unknown>) => unknown;
  snapshot: (options: Record<string, unknown>) => unknown;
};

const ROOT = path.resolve(__dirname, '..');

/** 会改变构建结果、但 webpack 自己追踪不到的环境变量（alias 与产线取决于它们；define 的值 webpack 会按模块追踪） */
const CACHE_ENV_KEYS = ['UMI_ENV', 'UMI_APP_DEMO_MODE', 'UMI_APP_API_BASE'] as const;

/** 构建配置与依赖的全部来源：任何一个变了，缓存整体作废 */
const CACHE_INPUT_DIRS = ['config', 'patches'];
const CACHE_INPUT_FILES = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json'];

const listFiles = (dir: string) =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .sort()
        .map((file) => path.join(dir, file))
        .filter((file) => fs.statSync(file).isFile())
    : [];

/**
 * 缓存版本号 = 环境变量 + 构建输入文件内容的哈希。
 *
 * 不用 webpack 的 buildDependencies 追踪 config 文件：它会顺着 config.ts → @umijs/max 的 require 图
 * 解析每个包 package.json 里声明的依赖，而 node-libs-browser 的 crypto-browserify 被本仓库有意剔除
 * （pnpm-workspace.yaml overrides + patches），解析失败会让缓存整包写不进去。直接对输入文件取哈希更直接，
 * 锁文件与补丁也一并覆盖（依赖升级或补丁变化都会让缓存失效）。
 */
const cacheVersion = (env: Record<string, string>) => {
  const hash = createHash('sha256').update(JSON.stringify(env));
  const files = [
    ...CACHE_INPUT_DIRS.flatMap((dir) => listFiles(path.join(ROOT, dir))),
    ...CACHE_INPUT_FILES.map((file) => path.join(ROOT, file)).filter((file) => fs.existsSync(file)),
  ];
  for (const file of files) {
    hash.update(path.relative(ROOT, file)).update('\0').update(fs.readFileSync(file)).update('\0');
  }
  return hash.digest('hex').slice(0, 16);
};

/**
 * 生产构建的 webpack 持久化缓存。
 *
 * umi 只在 dev 打开 webpack filesystem cache，`max build` 每次都从零编译、从零跑 terser
 * （实测冷构建与二次构建都在 85~95 秒）。打开后 babel 转译、模块图与 terser 压缩结果都会复用，
 * 源码没变的二次构建只剩产物写盘与 copy。
 *
 * - 缓存按产线分开（name）：演示/真实模式的 alias 不同、GitHub Pages 产线的 publicPath 不同，互不复用；
 * - 版本号覆盖 config/、patches/、package.json、锁文件与 workspace 配置：构建配置或依赖一变，缓存整体失效；
 * - 源码改动由 webpack 自己按文件时间戳与内容哈希失效；define 的值（BUILD_INFO 的构建时间、PUBLIC_PATH 等）
 *   webpack 按模块追踪，引用它的模块才会重编；
 * - 缓存目录在 node_modules/.cache 下，不进 dist、不进 git。需要绝对干净的构建时删掉该目录，
 *   或设 UMI_BUILD_CACHE=none（0、false、off、no、空值同样视为关闭；认不出的值按默认处理）。
 * - CI（环境变量 CI 为真）默认不开：CI 每次都是全新环境，缓存只会多花写盘时间（实测冷构建 +15 秒左右），
 *   且发布产线保持与以前完全相同的构建路径。要在 CI 里启用（例如配合 actions/cache）设 UMI_BUILD_CACHE=1。
 */
const CACHE_ON_VALUES = new Set(['1', 'true', 'on', 'yes']);
const CACHE_OFF_VALUES = new Set(['', '0', 'false', 'none', 'off', 'no']);

/** 显式开（1/true/on/yes）、显式关（0/false/none/off/no/空）；未设置或认不出的值按默认：本地开、CI 关 */
export const buildCacheEnabled = (env: Record<string, string | undefined> = process.env) => {
  const flag = env.UMI_BUILD_CACHE?.trim().toLowerCase();
  if (flag !== undefined && CACHE_ON_VALUES.has(flag)) return true;
  if (flag !== undefined && CACHE_OFF_VALUES.has(flag)) return false;
  return !env.CI;
};

export const addBuildCache = (
  config: WebpackChainConfig,
  processEnv: Record<string, string | undefined> = process.env,
) => {
  if (!buildCacheEnabled(processEnv)) return;
  const env = Object.fromEntries(CACHE_ENV_KEYS.map((key) => [key, processEnv[key] ?? '']));
  config.cache({
    type: 'filesystem',
    cacheDirectory: path.join(ROOT, 'node_modules/.cache/webpack-build'),
    name: [env.UMI_ENV || 'default', env.UMI_APP_DEMO_MODE === 'true' ? 'demo' : 'real'].join('-'),
    version: cacheVersion(env),
    // 关掉 webpack 默认的 defaultWebpack 构建依赖追踪：它从 umi 内置的 webpack 顺着各包 package.json 的
    // dependencies 逐个解析，走到 node-libs-browser 时会因被有意剔除的 crypto-browserify 失败，缓存整包写不进去。
    // webpack 与 umi 的版本变化已由版本号里的锁文件哈希覆盖。
    buildDependencies: { defaultWebpack: [] },
  });
  /**
   * 依赖目录按「不可变」处理，不按 webpack 默认的「受管」处理：受管路径要逐个解析包 package.json 里
   * 声明的依赖来做快照，遇到被有意剔除的 crypto-browserify 就整包写缓存失败。pnpm 的 .pnpm 目录名带版本
   * 与补丁哈希，内容随目录名唯一确定；依赖变化由上面的版本号（锁文件 + 补丁）兜底。
   */
  config.snapshot({
    managedPaths: [],
    immutablePaths: [path.join(ROOT, 'node_modules/.pnpm')],
  });
};
