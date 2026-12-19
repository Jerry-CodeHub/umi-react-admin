/**
 * 监测录音回放（音频波形）：值班员回放告警时监测站录下的解调音频，听判有没有干扰、打标、导出结论。
 *
 * 版式参考音频质检 / 标注工具（Audacity 的标签轨、Descript、各家语音标注平台）：
 * - 左侧录音列表：站点、频率、解调方式、采集时间、听判结论，可搜索；
 * - 中间波形 + 声谱图共用一条时间轴，缩放、拖动定位、悬停读时间；干扰在声谱图上是一眼能认出的纹理；
 * - 标注片段画在波形上（颜色 = 类型），可拖边调整、在波形上拖一段新建；下方表格逐段播放、循环、改类型、删除；
 * - 走带：播放 / 暂停、前后跳 5 秒、单段循环、倍速（保持音高）、缩放、音量，空格 / ← → / L 快捷键；
 * - 电平：整段与当前片段的峰值、RMS（dBFS）。
 * 音频在浏览器里按固定种子现算（recordings.ts），标注与波形特征一一对应。
 */
import DemoPage from '@/components/DemoPage';
import { useChartTheme } from '@/hooks/useChartTheme';
import {
  CaretRightOutlined,
  DeleteOutlined,
  DownloadOutlined,
  FastBackwardOutlined,
  FastForwardOutlined,
  PauseOutlined,
  PlusOutlined,
  RetweetOutlined,
  SearchOutlined,
  SoundOutlined,
  ZoomInOutlined,
} from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Button, Card, Empty, Input, Segmented, Select, Slider, Table, Tag, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import Hover from 'wavesurfer.js/plugins/hover';
import RegionsPlugin, { type Region } from 'wavesurfer.js/plugins/regions';
import Spectrogram from 'wavesurfer.js/plugins/spectrogram';
import Timeline from 'wavesurfer.js/plugins/timeline';
import {
  encodeWav,
  formatClock,
  levels,
  RECORDINGS,
  SAMPLE_RATE,
  synthesize,
  type Recording,
  type Segment,
  type SegmentKind,
} from './recordings';

const KINDS: SegmentKind[] = ['interference', 'voice', 'carrier', 'noise', 'note'];
/** 标注类型配色：干扰红、话音蓝、载波绿、噪声灰、待定紫 */
const KIND_RGB: Record<SegmentKind, string> = {
  interference: '229, 72, 77',
  voice: '59, 130, 246',
  carrier: '34, 160, 107',
  noise: '130, 130, 140',
  note: '139, 92, 246',
};
const VERDICT_COLOR = { interference: 'error', normal: 'success', review: 'warning' } as const;
const RATES = [0.5, 1, 1.5, 2];

const regionLabel = (text: string, rgb: string) => {
  const el = document.createElement('div');
  el.textContent = text;
  el.style.cssText = `margin:4px 0 0 4px;padding:0 6px;border-radius:4px;font:500 11px/18px system-ui,sans-serif;color:#fff;background:rgba(${rgb},0.9);width:max-content;max-width:calc(100% - 8px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;pointer-events:none`;
  return el;
};

const dbfs = (value: number) => (Number.isFinite(value) ? `${value.toFixed(1)} dBFS` : '—');
const freq = (r: Recording) => (r.freqMHz >= 1000 ? `${(r.freqMHz / 1000).toFixed(3)} GHz` : `${r.freqMHz} MHz`);

export default function AudioWaveform() {
  const intl = useIntl();
  const t = useCallback(
    (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values),
    [intl],
  );
  const chart = useChartTheme();
  const waveRef = useRef<HTMLDivElement>(null);
  const [recId, setRecId] = useState(RECORDINGS[0].id);
  const [query, setQuery] = useState('');
  const [segments, setSegments] = useState<Record<string, Segment[]>>(() =>
    Object.fromEntries(RECORDINGS.map((r) => [r.id, r.segments])),
  );
  const [surfer, setSurfer] = useState<WaveSurfer>();
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [rate, setRate] = useState(1);
  const [zoom, setZoom] = useState(0);
  const [volume, setVolume] = useState(0.8);
  const [selected, setSelected] = useState<string>();
  const [loop, setLoop] = useState(false);
  const regionsRef = useRef<ReturnType<typeof RegionsPlugin.create>>(undefined);
  const regionById = useRef(new Map<string, Region>());
  const loopRef = useRef<string | undefined>(undefined);
  loopRef.current = loop ? selected : undefined;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;

  const rec = RECORDINGS.find((r) => r.id === recId)!;
  const recSegments = segments[recId];
  const samples = useMemo(() => synthesize(rec), [rec]);
  const kindLabel = useCallback((kind: SegmentKind) => t(`audioWb.kind.${kind}`), [t]);

  // 每段录音 / 主题切换时重建播放器（波形、声谱图颜色取当前主题）
  useEffect(() => {
    if (!waveRef.current) return undefined;
    const regions = RegionsPlugin.create();
    regionsRef.current = regions;
    const ws = WaveSurfer.create({
      container: waveRef.current,
      height: 112,
      normalize: true,
      waveColor: chart.token.colorTextTertiary,
      progressColor: chart.token.colorPrimary,
      cursorColor: chart.token.colorPrimary,
      cursorWidth: 2,
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      autoCenter: true,
      plugins: [
        regions,
        Timeline.create({
          timeInterval: 0.5,
          primaryLabelInterval: 1,
          secondaryLabelOpacity: 0.6,
          formatTimeCallback: (seconds) => `${seconds}s`,
          style: { color: chart.textSecondary, fontSize: '11px' },
        }),
        Hover.create({
          lineColor: chart.token.colorText,
          lineWidth: 1,
          labelBackground: chart.token.colorText,
          labelColor: chart.token.colorBgContainer,
          labelSize: 11,
          formatTimeCallback: formatClock,
        }),
        Spectrogram.create({
          labels: true,
          height: 150,
          fftSamples: 512,
          frequencyMax: SAMPLE_RATE / 2,
          labelsBackground: 'rgba(0,0,0,0.45)',
          labelsColor: '#fff',
          labelsHzColor: '#fff',
          colorMap: 'roseus',
        }),
      ],
    });
    ws.setVolume(volumeRef.current);
    void ws.loadBlob(encodeWav(samples));
    regionById.current = new Map();
    const subs = [
      ws.on('ready', () => setReady(true)),
      ws.on('timeupdate', (value) => setTime(value)),
      ws.on('play', () => setPlaying(true)),
      ws.on('pause', () => setPlaying(false)),
      ws.on('finish', () => setPlaying(false)),
    ];
    setSurfer(ws);
    setReady(false);
    setPlaying(false);
    setTime(0);
    return () => {
      subs.forEach((off) => off());
      ws.destroy();
      regionsRef.current = undefined;
    };
  }, [samples, chart]);

  // 把标注画成波形上的区域；在波形上拖一段 = 新建「待定」标注
  useEffect(() => {
    const regions = regionsRef.current;
    if (!surfer || !ready || !regions) return undefined;
    regions.clearRegions();
    regionById.current = new Map();
    recSegments.forEach((s) => {
      const rgb = KIND_RGB[s.kind];
      const region = regions.addRegion({
        id: s.id,
        start: s.start,
        end: s.end,
        color: `rgba(${rgb}, ${s.id === selected ? 0.32 : 0.14})`,
        content: regionLabel(kindLabel(s.kind), rgb),
        drag: false,
        resize: true,
        minLength: 0.1,
      });
      regionById.current.set(s.id, region);
    });
    const disableDrag = regions.enableDragSelection({ color: `rgba(${KIND_RGB.note}, 0.2)` }, 4);
    const subs = [
      regions.on('region-created', (region) => {
        if (regionById.current.has(region.id)) return;
        // 拖出来的新区域：转成标注写进状态，随后按状态重画（带上类型标签）
        const id = `u-${Date.now().toString(36)}`;
        const { start, end } = region;
        region.remove();
        setSegments((all) => ({
          ...all,
          [recId]: [...all[recId], { id, kind: 'note' as const, start, end }].sort((a, b) => a.start - b.start),
        }));
        setSelected(id);
      }),
      regions.on('region-updated', (region) => {
        setSegments((all) => ({
          ...all,
          [recId]: all[recId].map((s) => (s.id === region.id ? { ...s, start: region.start, end: region.end } : s)),
        }));
      }),
      regions.on('region-clicked', (region, event) => {
        event.stopPropagation();
        setSelected(region.id);
        region.play(true);
      }),
      regions.on('region-out', (region) => {
        if (loopRef.current === region.id) region.play();
      }),
    ];
    return () => {
      disableDrag();
      subs.forEach((off) => off());
    };
  }, [surfer, ready, recSegments, selected, recId, kindLabel]);

  useEffect(() => {
    surfer?.setPlaybackRate(rate, true);
  }, [surfer, rate]);
  useEffect(() => {
    surfer?.setVolume(volume);
  }, [surfer, volume]);
  useEffect(() => {
    if (surfer && ready) surfer.zoom(zoom);
  }, [surfer, ready, zoom]);

  // 换录音：清掉选中、循环
  useEffect(() => {
    setSelected(undefined);
    setLoop(false);
  }, [recId]);

  const seek = useCallback(
    (delta: number) => {
      if (!surfer) return;
      surfer.setTime(Math.min(Math.max(0, surfer.getCurrentTime() + delta), surfer.getDuration()));
    },
    [surfer],
  );
  const playSegment = (id: string) => {
    setSelected(id);
    regionById.current.get(id)?.play(true);
  };

  // 快捷键：空格播放 / 暂停，← → 跳 1 秒（Shift 5 秒），L 单段循环；输入框、按钮、表格里不抢
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (!surfer || event.metaKey || event.ctrlKey || event.altKey) return;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target.tagName))) return;
      if (target?.closest('[role="combobox"],.ant-table,.ant-slider')) return;
      if (event.key === ' ') {
        event.preventDefault();
        void surfer.playPause();
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        seek((event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 5 : 1));
      } else if (event.key.toLowerCase() === 'l') {
        setLoop((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [surfer, seek]);

  const whole = useMemo(() => levels(samples), [samples]);
  const current = recSegments.find((s) => s.id === selected);
  const rowLevels = useMemo(
    () =>
      new Map(
        recSegments.map((s) => [
          s.id,
          levels(samples, Math.floor(s.start * SAMPLE_RATE), Math.min(samples.length, Math.ceil(s.end * SAMPLE_RATE))),
        ]),
      ),
    [recSegments, samples],
  );
  const interferenceSec = recSegments
    .filter((s) => s.kind === 'interference')
    .reduce((sum, s) => sum + (s.end - s.start), 0);

  const q = query.trim().toLowerCase();
  const filtered = RECORDINGS.filter(
    (r) => !q || [t(`audioWb.rec.${r.id}`), r.station, freq(r), r.alarm ?? ''].join(' ').toLowerCase().includes(q),
  );

  // 整段都已被标注覆盖时没法在波形上拖出新区域：在播放头处加一段 1 秒的待定标注
  const addAtPlayhead = () => {
    const start = Math.min(time, rec.duration - 1);
    const id = `u-${Date.now().toString(36)}`;
    setSegments((all) => ({
      ...all,
      [recId]: [...all[recId], { id, kind: 'note' as const, start, end: start + 1 }].sort((a, b) => a.start - b.start),
    }));
    setSelected(id);
  };

  const exportJson = () => {
    const payload = {
      recording: rec.id,
      station: rec.station,
      freqMHz: rec.freqMHz,
      capturedAt: rec.capturedAt,
      segments: recSegments.map(({ kind, start, end }) => ({ kind, start: +start.toFixed(2), end: +end.toFixed(2) })),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${rec.id}-segments.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  const muted = { color: chart.token.colorTextSecondary };
  const faint = { color: chart.token.colorTextTertiary };

  return (
    <DemoPage descriptionId="page.audioWaveform.desc" source="src/pages/Media/AudioWaveform/index.tsx">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
        <Card
          size="small"
          title={t('audioWb.list', { count: RECORDINGS.length })}
          styles={{ body: { padding: 8 } }}
          className="self-start"
        >
          <Input
            allowClear
            prefix={<SearchOutlined className="opacity-50" />}
            placeholder={t('audioWb.search')}
            aria-label={t('audioWb.search')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="mb-2"
          />
          {filtered.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('audioWb.noMatch')} />
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label={t('audioWb.listLabel')}>
              {filtered.map((r) => {
                const active = r.id === recId;
                const hits = segments[r.id].filter((s) => s.kind === 'interference').length;
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      aria-current={active ? 'true' : undefined}
                      onClick={() => setRecId(r.id)}
                      className="w-full cursor-pointer rounded-lg border border-solid px-3 py-2 text-left transition-colors"
                      style={{
                        borderColor: active ? chart.token.colorPrimaryBorder : 'transparent',
                        background: active ? chart.token.colorPrimaryBg : 'transparent',
                        color: chart.token.colorText,
                      }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">{t(`audioWb.rec.${r.id}`)}</span>
                        <Tag color={VERDICT_COLOR[r.verdict]} className="m-0 shrink-0">
                          {t(`audioWb.verdict.${r.verdict}`)}
                        </Tag>
                      </div>
                      <div className="mt-1 text-xs tabular-nums" style={muted}>
                        {r.station} · {freq(r)} · {r.demod} · {r.duration}s
                      </div>
                      <div className="mt-0.5 flex justify-between text-xs tabular-nums" style={faint}>
                        <span>{r.capturedAt.slice(5, 16)}</span>
                        {hits > 0 && <span>{t('audioWb.hits', { count: hits })}</span>}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <Card size="small">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Typography.Title level={2} className="!m-0 !text-base">
                    {t(`audioWb.rec.${rec.id}`)}
                  </Typography.Title>
                  <Tag color={VERDICT_COLOR[rec.verdict]} className="m-0">
                    {t(`audioWb.verdict.${rec.verdict}`)}
                  </Tag>
                </div>
                <div className="mt-0.5 text-xs tabular-nums" style={muted}>
                  {rec.station} · {freq(rec)} · {rec.demod} · {rec.capturedAt}
                  {rec.alarm ? ` · ${rec.alarm}` : ''}
                </div>
              </div>
              <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-1 text-xs tabular-nums sm:grid-cols-4">
                {[
                  [t('audioWb.stat.format'), `${SAMPLE_RATE / 1000} kHz · ${t('audioWb.mono')}`],
                  [t('audioWb.stat.peak'), dbfs(whole.peak)],
                  [t('audioWb.stat.rms'), dbfs(whole.rms)],
                  [
                    t('audioWb.stat.interference'),
                    `${interferenceSec.toFixed(1)}s · ${Math.round((interferenceSec / rec.duration) * 100)}%`,
                  ],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt style={faint}>{label}</dt>
                    <dd className="m-0 font-medium" style={{ color: chart.token.colorText }}>
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </Card>

          <Card size="small" styles={{ body: { paddingTop: 10 } }}>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Tooltip title={t('audioWb.back')}>
                <Button
                  aria-label={t('audioWb.back')}
                  icon={<FastBackwardOutlined />}
                  onClick={() => seek(-5)}
                  disabled={!ready}
                />
              </Tooltip>
              <Button
                type="primary"
                icon={playing ? <PauseOutlined /> : <CaretRightOutlined />}
                onClick={() => surfer?.playPause()}
                disabled={!ready}
                className="min-w-[88px]"
              >
                {t(playing ? 'audio.pause' : 'audio.play')}
              </Button>
              <Tooltip title={t('audioWb.forward')}>
                <Button
                  aria-label={t('audioWb.forward')}
                  icon={<FastForwardOutlined />}
                  onClick={() => seek(5)}
                  disabled={!ready}
                />
              </Tooltip>
              <Tooltip title={t(current ? 'audioWb.loopHint' : 'audioWb.loopNeedsSegment')}>
                <Button
                  aria-pressed={loop}
                  type={loop ? 'primary' : 'default'}
                  ghost={loop}
                  icon={<RetweetOutlined />}
                  onClick={() => setLoop((v) => !v)}
                  disabled={!current}
                >
                  {t('audioWb.loop')}
                </Button>
              </Tooltip>
              <span className="mx-1 font-mono text-sm tabular-nums">
                {formatClock(time)} <span style={faint}>/ {formatClock(rec.duration)}</span>
              </span>
              <div className="ml-auto flex flex-wrap items-center gap-3">
                <Segmented
                  size="small"
                  aria-label={t('audioWb.rate')}
                  value={rate}
                  onChange={(value) => setRate(value as number)}
                  options={RATES.map((value) => ({ value, label: `${value}×` }))}
                />
                <span className="flex items-center gap-1.5" style={muted}>
                  <ZoomInOutlined aria-hidden />
                  <Slider
                    aria-label={t('audioWb.zoom')}
                    className="!m-0 w-24"
                    min={0}
                    max={400}
                    step={20}
                    value={zoom}
                    onChange={setZoom}
                    tooltip={{ formatter: (v) => (v ? `${v} px/s` : t('audioWb.fit')) }}
                  />
                </span>
                <span className="flex items-center gap-1.5" style={muted}>
                  <SoundOutlined aria-hidden />
                  <Slider
                    aria-label={t('audioWb.volume')}
                    className="!m-0 w-20"
                    min={0}
                    max={1}
                    step={0.05}
                    value={volume}
                    onChange={setVolume}
                    tooltip={{ formatter: (v) => `${Math.round((v ?? 0) * 100)}%` }}
                  />
                </span>
              </div>
            </div>
            <div
              ref={waveRef}
              className="min-h-[300px] overflow-hidden rounded-md"
              role="slider"
              tabIndex={ready ? 0 : -1}
              aria-label={t('audio.waveform')}
              aria-keyshortcuts="Space ArrowLeft ArrowRight L"
              aria-valuemin={0}
              aria-valuemax={rec.duration}
              aria-valuenow={Math.round(time * 10) / 10}
              aria-valuetext={`${formatClock(time)} / ${formatClock(rec.duration)}`}
              onKeyDown={(event) => {
                if (event.key === 'Home' || event.key === 'End') {
                  event.preventDefault();
                  surfer?.setTime(event.key === 'Home' ? 0 : rec.duration);
                }
              }}
            />
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
              {KINDS.map((kind) => (
                <span key={kind} className="inline-flex items-center gap-1.5">
                  <i
                    aria-hidden
                    className="inline-block h-2.5 w-2.5 rounded-sm"
                    style={{ background: `rgb(${KIND_RGB[kind]})` }}
                  />
                  {kindLabel(kind)}
                </span>
              ))}
              <span className="ml-auto" style={faint}>
                {t('audioWb.hint')}
              </span>
            </div>
          </Card>

          <Card
            size="small"
            title={t('audioWb.segments', { count: recSegments.length })}
            extra={
              <span className="inline-flex gap-2">
                <Button size="small" icon={<PlusOutlined />} onClick={addAtPlayhead} disabled={!ready}>
                  {t('audioWb.addAtPlayhead')}
                </Button>
                <Button size="small" icon={<DownloadOutlined />} onClick={exportJson}>
                  {t('audioWb.export')}
                </Button>
              </span>
            }
          >
            <Table<Segment>
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={recSegments}
              onRow={(row) => ({ onClick: () => playSegment(row.id), style: { cursor: 'pointer' } })}
              rowClassName={(row) => (row.id === selected ? 'ant-table-row-selected' : '')}
              columns={[
                {
                  title: '#',
                  width: 44,
                  render: (_v, _row, index) => <span className="tabular-nums">{index + 1}</span>,
                },
                {
                  title: t('audioWb.col.kind'),
                  width: 150,
                  render: (_v, row) => (
                    <Select<SegmentKind>
                      size="small"
                      variant="borderless"
                      className="w-[124px]"
                      aria-label={t('audioWb.col.kind')}
                      value={row.kind}
                      onClick={(event) => event.stopPropagation()}
                      onChange={(kind) =>
                        setSegments((all) => ({
                          ...all,
                          [recId]: all[recId].map((s) => (s.id === row.id ? { ...s, kind } : s)),
                        }))
                      }
                      options={KINDS.map((kind) => ({
                        value: kind,
                        label: (
                          <span className="inline-flex items-center gap-1.5">
                            <i
                              aria-hidden
                              className="inline-block h-2 w-2 rounded-full"
                              style={{ background: `rgb(${KIND_RGB[kind]})` }}
                            />
                            {kindLabel(kind)}
                          </span>
                        ),
                      }))}
                    />
                  ),
                },
                {
                  title: t('audioWb.col.range'),
                  render: (_v, row) => (
                    <span className="font-mono text-xs tabular-nums">
                      {formatClock(row.start)} – {formatClock(row.end)}
                    </span>
                  ),
                },
                {
                  title: t('audioWb.col.length'),
                  width: 80,
                  render: (_v, row) => <span className="tabular-nums">{(row.end - row.start).toFixed(1)}s</span>,
                },
                {
                  title: t('audioWb.col.level'),
                  width: 120,
                  responsive: ['md'],
                  render: (_v, row) => <span className="text-xs tabular-nums">{dbfs(rowLevels.get(row.id)!.rms)}</span>,
                },
                {
                  title: t('audioWb.col.note'),
                  responsive: ['lg'],
                  render: (_v, row) => (
                    <Typography.Text type="secondary" className="text-xs">
                      {row.noteId ? t(row.noteId) : t('audioWb.note.user')}
                    </Typography.Text>
                  ),
                },
                {
                  title: '',
                  width: 84,
                  align: 'right',
                  render: (_v, row) => (
                    <span className="inline-flex gap-1">
                      <Tooltip title={t('audioWb.playSegment')}>
                        <Button
                          size="small"
                          type="text"
                          aria-label={t('audioWb.playSegment')}
                          icon={<CaretRightOutlined />}
                          onClick={(event) => {
                            event.stopPropagation();
                            playSegment(row.id);
                          }}
                        />
                      </Tooltip>
                      <Tooltip title={t('common.delete')}>
                        <Button
                          size="small"
                          type="text"
                          danger
                          aria-label={t('common.delete')}
                          icon={<DeleteOutlined />}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (selected === row.id) setSelected(undefined);
                            setSegments((all) => ({ ...all, [recId]: all[recId].filter((s) => s.id !== row.id) }));
                          }}
                        />
                      </Tooltip>
                    </span>
                  ),
                },
              ]}
            />
            {current && (
              <div className="mt-2 text-xs tabular-nums" style={muted}>
                {t('audioWb.selected', {
                  kind: kindLabel(current.kind),
                  range: `${formatClock(current.start)} – ${formatClock(current.end)}`,
                  peak: dbfs(rowLevels.get(current.id)!.peak),
                  rms: dbfs(rowLevels.get(current.id)!.rms),
                })}
              </div>
            )}
          </Card>
        </div>
      </div>
    </DemoPage>
  );
}
