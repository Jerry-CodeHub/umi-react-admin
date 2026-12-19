import { theme } from 'antd';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAntdTheme, neutralTokens, readPreferences, type Preferences } from './appTheme';

const prefs = (patch: Partial<Preferences> = {}): Preferences => ({
  density: 'default',
  contentWidth: 'Fluid',
  motion: true,
  ...patch,
});

afterEach(() => vi.unstubAllGlobals());

describe('appTheme', () => {
  it('light and dark neutrals cover the same keys (setAntdConfig deep-merges, a missing key would stick)', () => {
    expect(Object.keys(neutralTokens('realDark')).sort()).toEqual(Object.keys(neutralTokens('light')).sort());
  });

  it('algorithm is always [mode, density] so a merge never leaves a stale entry behind', () => {
    for (const mode of ['light', 'realDark'] as const) {
      for (const density of ['default', 'compact'] as const) {
        const algorithm = buildAntdTheme(mode, prefs({ density })).algorithm as unknown[];
        expect(algorithm).toHaveLength(2);
        expect(algorithm[0]).toBe(mode === 'realDark' ? theme.darkAlgorithm : theme.defaultAlgorithm);
        expect(algorithm[1] === theme.compactAlgorithm).toBe(density === 'compact');
      }
    }
  });

  it('compact density makes controls shorter; standard density leaves the size untouched', () => {
    const height = (density: Preferences['density']) =>
      theme.getDesignToken(buildAntdTheme('light', prefs({ density }))).controlHeight;
    expect(height('default')).toBe(32);
    expect(height('compact')).toBeLessThan(32);
  });

  it('dark mode uses the Slate dark neutrals, not near-black', () => {
    const token = theme.getDesignToken(buildAntdTheme('realDark', prefs()));
    expect(token.colorBgContainer).toBe('#18191b');
    expect(token.colorBgLayout).toBe('#111113');
  });

  it('motion preference reaches the antd token', () => {
    expect(buildAntdTheme('light', prefs({ motion: false })).token?.motion).toBe(false);
  });

  it('reads saved preferences and ignores bad values', () => {
    const store: Record<string, string> = {
      umi_prefs: JSON.stringify({ density: 'compact', contentWidth: 'weird', motion: false }),
    };
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('localStorage', { getItem: (key: string) => store[key] ?? null });
    expect(readPreferences()).toEqual({ density: 'compact', contentWidth: 'Fluid', motion: false });
  });
});
