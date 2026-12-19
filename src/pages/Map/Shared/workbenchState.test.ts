import { describe, expect, it } from 'vitest';
import { parseWorkbenchState, serializeWorkbenchState } from './workbenchState';

describe('workbenchState', () => {
  it('round-trips a full view', () => {
    const query = serializeWorkbenchState(
      {
        cell: '310-260-15170-22666753',
        zoom: 12.5,
        center: [-118.2437, 34.0522],
        operators: ['att', 'tmobile'],
        radios: ['NR'],
        freshness: 'stale',
        colorBy: 'radio',
        basemap: 'osm',
        table: true,
      },
      'light',
    );
    expect(query).toBe(
      '?cell=310-260-15170-22666753&z=12.5&c=-118.24,34.05&op=tmobile,att&rat=NR&fresh=stale&color=radio&basemap=osm&table=1',
    );
    expect(parseWorkbenchState(query)).toEqual({
      cell: '310-260-15170-22666753',
      zoom: 12.5,
      center: [-118.24, 34.05],
      operators: ['tmobile', 'att'],
      radios: ['NR'],
      freshness: 'stale',
      colorBy: 'radio',
      basemap: 'osm',
      table: true,
    });
    expect(parseWorkbenchState('?table=0')).toEqual({ table: false });
    expect(serializeWorkbenchState({ table: false }, 'light')).toBe('');
  });

  it('omits defaults', () => {
    expect(
      serializeWorkbenchState(
        { operators: ['tmobile', 'att', 'verizon', 'boost', 'other'], freshness: 'all', basemap: 'dark' },
        'dark',
      ),
    ).toBe('');
  });

  it('ignores junk', () => {
    expect(parseWorkbenchState('?z=99&c=1,&op=foo&cell=<x>&fresh=never')).toEqual({ operators: [] });
  });
});
