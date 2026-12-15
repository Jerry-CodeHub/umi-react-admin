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

  it('carries a selected-station view as an offset from the station, never as a position', () => {
    const query = serializeViewState({ focus: 'DEV-SCN-01', zoom: 12, offset: [0.01234, -0.005] }, 'light');
    expect(query).toBe('?focus=DEV-SCN-01&z=12&o=0.0123,-0.0050');
    expect(parseViewState(query)).toEqual({ focus: 'DEV-SCN-01', zoom: 12, offset: [0.0123, -0.005] });
    expect(serializeViewState({ offset: [0.1, 0.1] }, 'light')).toBe('');
    expect(parseViewState('?o=0.1,0.1')).toEqual({});
    expect(parseViewState('?focus=DEV-1&o=50,0')).toEqual({ focus: 'DEV-1' });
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
