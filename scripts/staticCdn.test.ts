import { describe, expect, it } from 'vitest';
import { buildCsp } from '../config/csp';
import { DEFAULT_CDN_BASE, resolveStaticCdn, staticCopies } from '../config/staticCdn';

const versions = (pkg: string) => ({ cesium: '1.146.0', 'pdfjs-dist': '6.3.289' })[pkg] ?? '0.0.0';

describe('static asset CDN', () => {
  it('is on for GitHub Pages only by default', () => {
    expect(resolveStaticCdn({}, versions)).toBeNull();
    expect(resolveStaticCdn({ UMI_ENV: 'docker' }, versions)).toBeNull();
    expect(resolveStaticCdn({ UMI_ENV: 'github' }, versions)).toEqual({
      origin: 'https://cdn.jsdelivr.net',
      cesiumBaseUrl: `${DEFAULT_CDN_BASE}/cesium@1.146.0/Build/Cesium/`,
      pdfAssetBase: `${DEFAULT_CDN_BASE}/pdfjs-dist@6.3.289/`,
    });
  });

  it('can be turned off or pointed at another npm CDN', () => {
    expect(resolveStaticCdn({ UMI_ENV: 'github', UMI_STATIC_CDN: 'none' }, versions)).toBeNull();
    expect(resolveStaticCdn({ UMI_STATIC_CDN: 'https://cdn.example.com/npm/' }, versions)).toEqual({
      origin: 'https://cdn.example.com',
      cesiumBaseUrl: 'https://cdn.example.com/npm/cesium@1.146.0/Build/Cesium/',
      pdfAssetBase: 'https://cdn.example.com/npm/pdfjs-dist@6.3.289/',
    });
    expect(() => resolveStaticCdn({ UMI_STATIC_CDN: 'http://cdn.example.com/npm' }, versions)).toThrow(/https/);
  });

  it('uses the installed package versions', () => {
    const cdn = resolveStaticCdn({ UMI_ENV: 'github' });
    expect(cdn?.cesiumBaseUrl).toMatch(/\/cesium@\d+\.\d+\.\d+\/Build\/Cesium\/$/);
    expect(cdn?.pdfAssetBase).toMatch(/\/pdfjs-dist@\d+\.\d+\.\d+\/$/);
  });

  it('copies the heavy folders into dist only when self-hosting', () => {
    const selfHosted = staticCopies(null).map((entry) => entry.to);
    expect(selfHosted).toEqual(expect.arrayContaining(['dist/cmaps', 'dist/standard_fonts', 'dist/Cesium/Workers']));
    const viaCdn = staticCopies(resolveStaticCdn({ UMI_ENV: 'github' }, versions)).map((entry) => entry.to);
    expect(viaCdn).toEqual(['dist/Cesium/LICENSE.md']);
  });

  it('adds the CDN origin only to the directives that load from it', () => {
    const directives = new Map(
      buildCsp({ meta: true, cdnOrigin: 'https://cdn.jsdelivr.net' })
        .split('; ')
        .map((part) => [part.split(' ')[0], part.split(' ').slice(1)] as const),
    );
    for (const name of ['script-src', 'style-src', 'img-src', 'connect-src']) {
      expect(directives.get(name)).toContain('https://cdn.jsdelivr.net');
    }
    for (const name of ['default-src', 'font-src', 'media-src', 'worker-src', 'frame-src']) {
      expect(directives.get(name)).not.toContain('https://cdn.jsdelivr.net');
    }
    expect(buildCsp({ meta: true })).not.toContain('jsdelivr');
  });
});
