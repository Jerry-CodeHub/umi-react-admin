import { describe, expect, it } from 'vitest';
import { parseViewState, roundShareCenter, serializeViewState } from './viewState';

describe('viewState', () => {
  it('round-trips every field and keeps focus first', () => {
    const state = {
      focus: 'DEV-SCN-01',
      status: 'fault' as const,
      zoom: 9.5,
      center: [116.29, 39.86] as [number, number],
      basemap: 'osm' as const,
      heat: true,
    };
    const query = serializeViewState(state, 'light');
    expect(query.startsWith('?focus=DEV-SCN-01&')).toBe(true);
    expect(query).toContain('c=116.29,39.86');
    expect(parseViewState(query)).toEqual(state);
  });

  it('rounds the shared centre to about 1 km so it never carries an exact station position', () => {
    expect(serializeViewState({ center: [116.287123, 39.857945] }, 'light')).toBe('?c=116.29,39.86');
    expect(roundShareCenter([116.287123, 39.857945])).toEqual([116.29, 39.86]);
  });

  it('never carries a position or offset for a selected station', () => {
    const query = serializeViewState({ focus: 'DEV-SCN-01', zoom: 12 }, 'light');
    expect(query).toBe('?focus=DEV-SCN-01&z=12');
    // 旧链接里的 o 参数被忽略，不再参与还原
    expect(parseViewState('?focus=DEV-SCN-01&z=12&o=0.0123,-0.005')).toEqual({ focus: 'DEV-SCN-01', zoom: 12 });
  });

  it('omits defaults so the address stays short', () => {
    expect(serializeViewState({ basemap: 'dark' }, 'dark')).toBe('');
    expect(serializeViewState({ zoom: 4 }, 'light')).toBe('?z=4');
  });

  it('ignores malformed or out-of-range values', () => {
    expect(parseViewState('?status=broken&z=99&c=500,1&basemap=sat&heat=yes')).toEqual({});
    expect(parseViewState('?c=abc')).toEqual({});
    expect(parseViewState('?c=116,')).toEqual({});
    expect(parseViewState('?c=,39')).toEqual({});
    expect(parseViewState('?c=116,39,1')).toEqual({});
    expect(parseViewState('?c=116,0')).toEqual({ center: [116, 0] });
    expect(parseViewState('?c=0,85.02')).toEqual({ center: [0, 85.02] });
    expect(parseViewState('?c=0,85.06')).toEqual({});
  });

  it('accepts the legacy deep link shape from the device page', () => {
    expect(parseViewState('?focus=DEV-0001')).toEqual({ focus: 'DEV-0001' });
  });
});
