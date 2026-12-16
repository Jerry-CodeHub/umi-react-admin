import { describe, expect, it } from 'vitest';
import {
  getPerfState,
  mapRenderRate,
  markMapRender,
  markRouteStart,
  samplesToCsv,
  samplesToTsv,
  summarizeFrameIntervals,
} from './perfStore';

const HEADER = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];

describe('perfStore', () => {
  it('summarizes frame intervals into median and low-5% fps', () => {
    const intervals = [...Array(90).fill(1000 / 60), ...Array(10).fill(100)];
    const { median, low5, frames } = summarizeFrameIntervals(intervals);
    expect(frames).toBe(100);
    expect(median).toBeCloseTo(60, 5);
    expect(low5).toBeCloseTo(10, 5);
    expect(summarizeFrameIntervals([]).frames).toBe(0);
  });

  it('records the first map frame relative to the route start, once', () => {
    markRouteStart('/map/openlayers', 1000);
    markMapRender('openlayers', 1350);
    markMapRender('openlayers', 1400);
    expect(getPerfState().firstFrame).toEqual({ engine: 'openlayers', ms: 350 });
    markRouteStart('/map/amap', 5000);
    expect(getPerfState().firstFrame).toBeUndefined();
  });

  it('counts engine renders per second over a sliding window', () => {
    markRouteStart('/map/cesium/geohash', 0);
    for (let t = 0; t <= 2000; t += 100) markMapRender('cesium', t);
    expect(mapRenderRate(2000, 1000)).toBe(11);
    markMapRender('cesium', 20_000);
    expect(getPerfState().renders).toEqual([20_000]);
  });

  it('exports samples as TSV and CSV with a header row', () => {
    const sample = {
      path: '/map/amap',
      firstFrameMs: 812.4,
      fpsMedian: 59.94,
      fpsLow5: 31.2,
      mapFps: 0,
      longTasks: 2,
      longestTaskMs: 120,
      heapMb: null,
      takenAt: '10:00:00',
    };
    expect(samplesToTsv([sample], HEADER).split('\n')[1]).toBe('/map/amap\t812\t59.9\t31.2\t0.0\t2\t120\t\t10:00:00');
    expect(samplesToCsv([sample], HEADER).split('\n')).toHaveLength(2);
  });
});
