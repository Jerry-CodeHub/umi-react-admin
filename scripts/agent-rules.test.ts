/**
 * 原 .claude/CLAUDE.md 里「能机械判定」的约定，逐条改写成断言（2026-12 代理文档审计）。
 * 每条用例的名字就是规则本身；失败信息里给出违规文件，不需要再去读散文说明。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LEGACY_REDIRECTS, routes } from '../config/routes';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/constants/permissions';
import { generateDataset } from '../src/demo/generate';
import { LEGACY_KEYS, STORE_KEY, STORE_VERSION } from '../src/demo/store';

const root = new URL('..', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, root), 'utf8');
const tracked = () =>
  execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .filter((file) => existsSync(new URL(file, root)));
const stripComments = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
const srcCode = () =>
  tracked().filter(
    (f) => /^src\/.*\.[cm]?[jt]sx?$/.test(f) && !/\.test\.[jt]sx?$/.test(f) && !f.startsWith('src/.umi'),
  );

describe('命名', () => {
  it('src/components 与 src/pages 下的目录是 PascalCase（umi 约定的 components 目录除外），.tsx 文件是 PascalCase 或 index', () => {
    const offenders = tracked()
      .filter((f) => /^src\/(components|pages)\//.test(f))
      .flatMap((f) => {
        const parts = f.split('/').slice(2);
        const file = parts.pop()!;
        const badDirs = parts.filter((dir) => !/^[A-Z][A-Za-z0-9]*$/.test(dir) && dir !== 'components');
        const badFile =
          file.endsWith('.tsx') && !/\.test\.tsx$/.test(file) && !/^(index|[A-Z][A-Za-z0-9]*|\d{3})\.tsx$/.test(file);
        return [...badDirs.map(() => f), ...(badFile ? [f] : [])];
      });
    expect([...new Set(offenders)]).toEqual([]);
  });

  it('src/utils 与 src/hooks 的 .ts 文件是 camelCase（导出同名 class 的文件可用 PascalCase），hooks 以 use 开头', () => {
    const offenders = tracked()
      .filter((f) => /^src\/(utils|hooks)\/[^/]+\.ts$/.test(f) && !f.endsWith('.test.ts') && !f.endsWith('.d.ts'))
      .filter((f) => {
        const stem = f.split('/').pop()!.replace(/\.ts$/, '');
        if (f.startsWith('src/hooks/')) return !/^use[A-Z]/.test(stem);
        return !/^[a-z][A-Za-z0-9]*$/.test(stem) && !new RegExp(`class ${stem}\\b`).test(read(f));
      });
    expect(offenders).toEqual([]);
  });
});

describe('umi 约定的坑', () => {
  it('全局加载占位只放 src/loading.tsx（放在 src/pages 下不生效）', () => {
    expect(existsSync(new URL('src/loading.tsx', root))).toBe(true);
    expect(tracked().filter((f) => /^src\/pages\/loading\.[jt]sx?$/i.test(f))).toEqual([]);
  });

  it('pages 下没有名为 model 的文件（umi model 插件会把它当数据模型，大小写不敏感）', () => {
    expect(tracked().filter((f) => /^src\/pages\/(.*\/)?model\.[jt]sx?$/i.test(f))).toEqual([]);
  });

  it('不用 umi mock 与 Service Worker：演示接口只由 src/demo 响应', () => {
    expect(existsSync(new URL('mock', root))).toBe(false);
    expect(read('config/config.ts')).toMatch(/\bmock:\s*false\b/);
    expect(srcCode().filter((f) => /\bserviceWorker\b/.test(stripComments(read(f))))).toEqual([]);
  });

  it('全局 polyfill 只引 core-js/stable，GitHub 产线不另配', () => {
    expect(read('config/config.ts')).toMatch(/polyfill:\s*\{\s*imports:\s*\['core-js\/stable'\],?\s*\}/);
    expect(stripComments(read('config/config.github.ts'))).not.toMatch(/\bpolyfill\s*:/);
  });

  it('pdfjsPolyfills.mjs 是无 import 的纯 ESM，两份产线配置都跳过它的 babel，且不用 pdfjs-dist 的 legacy 构建', () => {
    const polyfills = stripComments(read('src/pages/Document/Pdf/pdfjsPolyfills.mjs'));
    expect(polyfills).not.toMatch(/^\s*import\b|\bimport\s*\(|^\s*export\s[^;]*\bfrom\b/m);
    const configs = ['config/config.ts', 'config/config.github.ts'];
    expect(configs.filter((config) => !/keepUrlAssetsVerbatim\(config\)/.test(stripComments(read(config))))).toEqual(
      [],
    );
    expect(srcCode().filter((f) => /['"]pdfjs-dist\/legacy/.test(read(f)))).toEqual([]);
  });
});

describe('部署子路径', () => {
  it('src 里引用 public 资源都经 PUBLIC_PATH 拼接（GitHub Pages 部署在子路径），不写死 /xxx/ 绝对路径', () => {
    const publicDirs = readdirSync(new URL('public', root), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
    const pattern = new RegExp(`['"\`]/(?:${publicDirs.join('|')})/`);
    expect(srcCode().filter((f) => pattern.test(stripComments(read(f))))).toEqual([]);
  });
});

describe('Cesium', () => {
  it('只有 components/CesiumViewer 创建 Viewer（新页面用 useCesiumViewer / CesiumStage）', () => {
    const offenders = srcCode().filter(
      (f) => !f.startsWith('src/components/CesiumViewer/') && /new\s+(?:Cesium\.)?Viewer\s*\(/.test(read(f)),
    );
    expect(offenders).toEqual([]);
  });

  it('不隐藏署名区（Cesium ion 条款要求显示 credit）', () => {
    const code = srcCode().filter((f) => /creditContainer|cesium-(?:widget-)?credit/.test(stripComments(read(f))));
    const css = tracked()
      .filter((f) => /^(src\/.*\.css|tailwind\.css)$/.test(f))
      .filter((f) => /\.cesium-(?:widget-)?credit[^{]*\{[^}]*(?:display:\s*none|visibility:\s*hidden)/.test(read(f)));
    expect([...code, ...css]).toEqual([]);
  });
});

describe('截图区域（html2canvas 1.x 解析不了 oklch）', () => {
  it('会被 html2canvas 截取的页面目录里不用 Tailwind 调色板颜色类或 [#hex] 任意色', () => {
    const dirs = [
      ...new Set(
        srcCode()
          .filter((f) => /from\s+['"]html2canvas['"]|import\(\s*['"]html2canvas['"]/.test(read(f)))
          .map((f) => f.split('/').slice(0, -1).join('/')),
      ),
    ];
    const palette =
      'red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone';
    const colorClass = new RegExp(
      `(?<![\\w-])(?:[a-z]+:)*(?:text|bg|border|ring|outline|fill|stroke|from|via|to|divide|shadow|decoration|accent|caret|placeholder)-(?:(?:${palette})-\\d{2,3}|\\[#[0-9a-fA-F]{3,8}\\])`,
    );
    const offenders = srcCode().filter(
      (f) => dirs.some((dir) => f.startsWith(`${dir}/`)) && colorClass.test(stripComments(read(f))),
    );
    expect(dirs.length).toBeGreaterThan(0);
    expect(offenders).toEqual([]);
  });
});

describe('路由', () => {
  type Route = (typeof routes)[number];
  const flatten = (list: Route[]): Route[] => list.flatMap((r) => [r, ...flatten(r.routes ?? [])]);
  const pagePaths = flatten(routes)
    .filter((r) => r.component && r.path && r.path !== '*')
    .map((r) => r.path!);
  const published: string[] = JSON.parse(read('config/published-paths.json'));

  it('发布过的页面路径永不失效：仍是页面，或已登记在 LEGACY_REDIRECTS', () => {
    const lost = published.filter((p) => !pagePaths.includes(p) && !(p in LEGACY_REDIRECTS));
    expect(lost).toEqual([]);
  });

  it('新页面路径已加入 config/published-paths.json（改名时旧路径因此必须登记重定向）', () => {
    expect(pagePaths.filter((p) => !published.includes(p))).toEqual([]);
  });
});

describe('演示数据', () => {
  /**
   * 生成器输出（固定时刻）的指纹与 STORE_VERSION 绑定：生成规则或数据结构一变，指纹就变，
   * 必须同时把 src/demo/store.ts 的 STORE_VERSION 加一并更新 src/demo/dataset-fingerprint.json，
   * 否则老访客浏览器里的补丁会叠在新数据上。
   */
  it('生成器输出变化时 STORE_VERSION 随之升级', () => {
    const recorded: { storeVersion: number; sha256: string } = JSON.parse(read('src/demo/dataset-fingerprint.json'));
    // 生成器按本地日历播种：固定时区，指纹才与运行机器无关
    const tz = process.env.TZ;
    let dataset: string;
    try {
      process.env.TZ = 'Asia/Shanghai';
      dataset = JSON.stringify(generateDataset({ now: new Date(Date.UTC(2026, 8, 23, 12, 15)) }));
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
    const sha256 = createHash('sha256').update(dataset).digest('hex');
    const hint = `生成器输出已变：把 STORE_VERSION 加一（在 src/demo/store.ts 头注释里补一段 v<新版本> 说明改了什么），并把 dataset-fingerprint.json 改成 { "storeVersion": ${STORE_VERSION + (recorded.storeVersion === STORE_VERSION ? 1 : 0)}, "sha256": "${sha256}" }`;
    if (recorded.storeVersion !== STORE_VERSION || recorded.sha256 !== sha256) throw new Error(hint);
  });

  it('升级 STORE_VERSION 时清理全部旧版本存储键，并在 store.ts 头注释记一段当前版本说明', () => {
    const legacy = Array.from({ length: STORE_VERSION - 1 }, (_, i) => `umi-react-admin:demo-store:v${i + 1}`);
    expect(legacy.filter((key) => !LEGACY_KEYS.includes(key))).toEqual([]);
    expect(LEGACY_KEYS).not.toContain(STORE_KEY);
    expect(read('src/demo/store.ts')).toMatch(new RegExp(`^ \\* v${STORE_VERSION}（`, 'm'));
  });

  it('docs/demo/role-matrix.md 的矩阵与 DEFAULT_ROLE_PERMISSIONS 逐项一致', () => {
    const roles = ['admin', 'lead', 'operator', 'analyst', 'viewer'] as const;
    const rows = read('docs/demo/role-matrix.md')
      .split('\n')
      .filter((line) => /^\|\s*`[a-z.]+`\s*\|/.test(line))
      .map((line) => line.split('|').map((cell) => cell.trim()));
    const fromDoc = Object.fromEntries(
      roles.map((role, i) => [
        role,
        rows.filter((cells) => cells[3 + i] === '✓').map((cells) => cells[1].replace(/`/g, '')),
      ]),
    );
    const fromCode = Object.fromEntries(roles.map((role) => [role, [...DEFAULT_ROLE_PERMISSIONS[role]]]));
    const sort = (map: Record<string, string[]>) =>
      Object.fromEntries(Object.entries(map).map(([k, v]) => [k, [...v].sort()]));
    expect(sort(fromDoc)).toEqual(sort(fromCode));
  });
});

describe('样式与文档', () => {
  it('不用 Less / CSS Modules（样式只用 antd token、Tailwind 和根类名隔离的普通 CSS）', () => {
    expect(tracked().filter((f) => /\.less$|\.module\.css$/.test(f))).toEqual([]);
  });

  it('Markdown 里的相对链接都指向存在的文件', () => {
    const broken = tracked()
      .filter((f) => f.endsWith('.md') && !f.startsWith('CHANGELOG'))
      .flatMap((f) =>
        [...read(f).matchAll(/\]\(((?!https?:|mailto:|#)[^)\s]+)\)/g)]
          .map((m) => m[1].split('#')[0])
          .filter(Boolean)
          .filter((target) => !existsSync(new URL(target, new URL(f, root))))
          .map((target) => `${f} → ${target}`),
      );
    expect(broken).toEqual([]);
  });
});
