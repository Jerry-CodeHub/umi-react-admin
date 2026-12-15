import { history, useIntl, useLocation } from '@umijs/max';
import { Button, Space } from 'antd';
import { useEffect, useRef, useState } from 'react';
import {
  getPerfState,
  mapRenderRate,
  markRouteStart,
  SAMPLE_COLUMN_KEYS,
  samplesToCsv,
  samplesToTsv,
  subscribePerf,
  summarizeFrameIntervals,
  type PerfSample,
} from './perfStore';

const ROWS_KEY = 'map:perf:rows';
const WINDOW_MS = 10_000;

const loadRows = (): PerfSample[] => {
  try {
    return JSON.parse(sessionStorage.getItem(ROWS_KEY) ?? '[]') as PerfSample[];
  } catch {
    return [];
  }
};

type Live = {
  fpsMedian: number;
  fpsLow5: number;
  mapFps: number;
  longTasks: number;
  longestTaskMs: number;
  heapMb: number | null;
};

const heapMb = () => {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return memory ? memory.usedJSHeapSize / 1048576 : null;
};

const num = (value: number | null, digits = 0) =>
  value === null || !Number.isFinite(value) ? '—' : value.toFixed(digits);

/**
 * ?perf=1 时右下角的测量面板：实时显示首帧、帧率（中位 / 最低 5%）、地图出帧、长任务、JS 堆，
 * 「记一行」把最近 10 秒的读数存进表（跨页面保留），可复制成表格或下载 CSV，贴进基线对比。
 */
export default function MapPerfPanel() {
  const { pathname } = useLocation();
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string | number>) =>
    intl.formatMessage({ id: `mapPerf.${id}` }, values);
  const header = SAMPLE_COLUMN_KEYS.map((key) => t(`col.${key}`));
  const frames = useRef<number[]>([]);
  const tasks = useRef<{ at: number; ms: number }[]>([]);
  const [live, setLive] = useState<Live>();
  const [rows, setRows] = useState<PerfSample[]>(loadRows);
  const [, force] = useState(0);
  const [collapsed, setCollapsed] = useState(false);

  // 冷启动：首帧从导航起点算；之后每次路由切换重新起算
  useEffect(() => {
    markRouteStart(window.location.pathname, 0);
    return history.listen(({ location }) => {
      markRouteStart(location.pathname);
      tasks.current = [];
    });
  }, []);

  useEffect(() => subscribePerf(() => force((n) => n + 1)), []);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (now: number) => {
      frames.current.push(now - last);
      last = now;
      if (frames.current.length > 1200) frames.current.splice(0, frames.current.length - 1200);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    let observer: PerformanceObserver | undefined;
    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.startTime >= getPerfState().routeStart) {
            tasks.current.push({ at: entry.startTime, ms: entry.duration });
          }
        }
      });
      observer.observe({ type: 'longtask', buffered: true });
    } catch {
      /* Safari / Firefox 没有 longtask，长任务一栏留空 */
    }
    const timer = window.setInterval(() => {
      // 只看最近 10 秒的帧间隔
      let total = 0;
      let start = frames.current.length;
      while (start > 0 && total < WINDOW_MS) {
        start -= 1;
        total += frames.current[start];
      }
      const { median, low5 } = summarizeFrameIntervals(frames.current.slice(start));
      setLive({
        fpsMedian: median,
        fpsLow5: low5,
        mapFps: mapRenderRate(),
        longTasks: tasks.current.length,
        longestTaskMs: tasks.current.reduce((max, task) => Math.max(max, task.ms), 0),
        heapMb: heapMb(),
      });
    }, 500);
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      window.clearInterval(timer);
    };
  }, []);

  const persist = (next: PerfSample[]) => {
    setRows(next);
    try {
      sessionStorage.setItem(ROWS_KEY, JSON.stringify(next));
    } catch {
      /* 存不下就只留在内存里 */
    }
  };

  const firstFrame = getPerfState().firstFrame;
  const record = () => {
    if (!live) return;
    persist([
      ...rows,
      {
        path: pathname,
        firstFrameMs: firstFrame?.ms ?? null,
        ...live,
        takenAt: new Date().toLocaleTimeString(intl.locale, { hour12: false }),
      },
    ]);
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([`﻿${samplesToCsv(rows, header)}`], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `map-perf-${Date.now()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const line = (label: string, value: string) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16 }}>
      <span style={{ opacity: 0.7 }}>{label}</span>
      <span>{value}</span>
    </div>
  );

  return (
    <div
      data-testid="map-perf-panel"
      style={{
        position: 'fixed',
        right: 16,
        bottom: 16,
        zIndex: 2000,
        width: collapsed ? 'auto' : 248,
        padding: '10px 12px',
        borderRadius: 8,
        background: 'rgba(15, 18, 24, 0.88)',
        color: '#e6edf3',
        font: '12px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace',
        boxShadow: '0 4px 16px rgba(0,0,0,.35)',
        backdropFilter: 'blur(6px)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: collapsed ? 0 : 6 }}>
        <strong>{t('title')}</strong>
        <button
          type="button"
          style={{ color: '#8ab4f8', background: 'none', border: 0, padding: 0, cursor: 'pointer', font: 'inherit' }}
          onClick={() => setCollapsed((v) => !v)}
        >
          {t(collapsed ? 'expand' : 'collapse')}
        </button>
      </div>
      {!collapsed && (
        <>
          {line(t('firstFrame'), firstFrame ? `${num(firstFrame.ms)} ms · ${firstFrame.engine}` : t('waiting'))}
          {line(t('fps'), `${num(live?.fpsMedian ?? NaN, 1)} / ${num(live?.fpsLow5 ?? NaN, 1)}`)}
          {line(t('mapFps'), num(live?.mapFps ?? NaN, 1))}
          {line(
            t('longTasks'),
            live ? t('longTasksValue', { count: live.longTasks, ms: num(live.longestTaskMs) }) : '—',
          )}
          {line(t('heap'), live?.heapMb === null || live?.heapMb === undefined ? '—' : `${num(live.heapMb, 1)} MB`)}
          <Space size={4} style={{ marginTop: 8 }} wrap>
            <Button size="small" type="primary" onClick={record}>
              {t('record')}
            </Button>
            <Button
              size="small"
              disabled={!rows.length}
              onClick={() => navigator.clipboard?.writeText(samplesToTsv(rows, header))}
            >
              {t('copy', { count: rows.length })}
            </Button>
            <Button size="small" disabled={!rows.length} onClick={download}>
              CSV
            </Button>
            <Button
              size="small"
              type="text"
              disabled={!rows.length}
              onClick={() => persist([])}
              style={{ color: '#9aa4b2' }}
            >
              {t('clear')}
            </Button>
          </Space>
        </>
      )}
    </div>
  );
}
