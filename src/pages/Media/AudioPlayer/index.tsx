import DemoPage from '@/components/DemoPage';
import { demoLyrics } from '@/demo/lyrics';
import { useIntl } from '@umijs/max';
import { Card, Grid, Segmented, Select, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import Player from 'xgplayer';
import MusicPreset, { Analyze, Lyric } from 'xgplayer-music';
import 'xgplayer-music/dist/index.min.css';
import 'xgplayer/dist/index.min.css';
import { enhancePlayerA11y } from '../playerA11y';
import '../xgplayer-brand.css';
import './AudioPlayer.css';
import { resumeAudioContextOnPlay } from './resumeAudioContext';

type SpectrumMode = 'waves' | 'bars' | 'lightning' | 'vertLines' | 'doubleLine' | 'doubleBars';
const MODES: SpectrumMode[] = ['waves', 'bars', 'lightning', 'vertLines', 'doubleLine', 'doubleBars'];

/** 各频谱样式的采样数与线宽 */
const MODE_OPTIONS: Record<SpectrumMode, { count: number; stroke: number }> = {
  waves: { count: 256, stroke: 3 },
  bars: { count: 256, stroke: 2 },
  lightning: { count: 512, stroke: 4 },
  vertLines: { count: 256, stroke: 2 },
  doubleLine: { count: 256, stroke: 2 },
  doubleBars: { count: 256, stroke: 2 },
};

type PlayerWithMode = Player & { mode: number };

export default function AudioPlayer() {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  const playerRef = useRef<HTMLDivElement>(null);
  // 播放器只随语言重建；无障碍文案经 ref 读最新的翻译函数，不把每次渲染都变的 t 放进依赖
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });
  const lyricsRef = useRef<HTMLDivElement>(null);
  const spectrumRef = useRef<HTMLCanvasElement>(null);
  const analyzeRef = useRef<InstanceType<typeof Analyze>>(undefined);
  const [mode, setMode] = useState<SpectrumMode>('waves');
  const [playing, setPlaying] = useState(false);
  const { md } = Grid.useBreakpoint();
  // 样式名本地化（此前直接显示 xgplayer-music 的内部标识 waves / bars …）
  const modeOptions = MODES.map((value) => ({ value, label: t(`audio.mode.${value}`) }));

  useEffect(() => {
    if (!playerRef.current || !spectrumRef.current || !lyricsRef.current) return undefined;
    const player = new Player({
      el: playerRef.current,
      // 项目自制的合成旋律（scripts/make-demo-audio.mjs；此前热链第三方 CDN 上的商业歌曲，已按演示媒体自制替换的约定移除）
      url: `${PUBLIC_PATH}audio/stereo.wav`,
      volume: 0.8,
      width: '100%',
      height: 50,
      mediaType: 'audio',
      presets: ['default', MusicPreset],
      // 只有一首曲目：上一首 / 下一首按钮点了没有反应，不显示
      ignores: ['playbackrate', 'musicprev', 'musicnext'],
      controls: { initShow: true, mode: 'flex' },
      marginControls: true,
      lang: intl.locale === 'en-US' ? 'en' : 'zh-cn',
    });

    const canvas = spectrumRef.current;
    const syncCanvasSize = () => {
      canvas.width = canvas.parentElement?.clientWidth || 800;
      canvas.height = 160;
    };
    syncCanvasSize();
    const observer = new ResizeObserver(syncCanvasSize);
    observer.observe(canvas.parentElement!);

    analyzeRef.current = new Analyze(player, canvas, { bgColor: 'rgba(0,0,0,0)', stroke: 3 });
    // Analyze 的 AudioContext 可能以 suspended 创建（自动播放策略），不 resume 就整条无声、进度不走
    const releaseResume = resumeAudioContextOnPlay(
      player,
      () => (analyzeRef.current as unknown as { _audioCtx?: AudioContext } | undefined)?._audioCtx,
    );
    const lyric = new Lyric([demoLyrics[intl.locale === 'en-US' ? 'en-US' : 'zh-CN']], lyricsRef.current);
    lyric.bind(player);
    // 歌词只渲染一次、播放前就可见（show() 每调用一次会追加一份歌词列表，不能放在 playing 事件里）
    lyric.show();
    player.on('playing', () => {
      (player as PlayerWithMode).mode = 2;
      setPlaying(true);
    });
    player.on('pause', () => setPlaying(false));
    player.on('ended', () => setPlaying(false));
    const releaseA11y = enhancePlayerA11y(player, playerRef.current, (id, values) => tRef.current(id, values));

    return () => {
      releaseA11y();
      releaseResume();
      observer.disconnect();
      // Analyze 有自调度的 rAF 渲染循环，只有它的 destroy()（内部 stop()）会取消；
      // player.destroy() 只关 AudioContext，不先销毁 Analyze 的话循环会在卸载后一直画
      analyzeRef.current?.destroy();
      analyzeRef.current = undefined;
      player.destroy();
    };
  }, [intl.locale]);

  useEffect(() => {
    const analyze = analyzeRef.current;
    if (!analyze) return;
    analyze.mode = mode;
    Object.assign(analyze.options, MODE_OPTIONS[mode]);
    // 依赖含 intl.locale：locale 重建 Analyze 后 mode 未变、[mode] 不触发，需借此重放当前模式
  }, [mode, intl.locale]);

  return (
    <DemoPage
      descriptionId="page.audioPlayer.desc"
      source="src/pages/Media/AudioPlayer/index.tsx"
      extra={
        <Space>
          <Typography.Text type="secondary">{t('audio.mode')}</Typography.Text>
          {/* 六个选项的分段控件约 430px 宽，手机上改用下拉，避免撑出横向滚动 */}
          {md ? (
            <Segmented<SpectrumMode> size="small" value={mode} onChange={setMode} options={modeOptions} />
          ) : (
            <Select<SpectrumMode> size="small" className="w-32" value={mode} onChange={setMode} options={modeOptions} />
          )}
        </Space>
      }
    >
      <Card styles={{ body: { padding: 0 } }}>
        <div className={`audio-player-demo${playing ? ' playing' : ''}`}>
          <div className="stage-left">
            <div className="album" />
            <div className="info">
              {t('audio.title')}
              <small>{t('audio.source')}</small>
            </div>
          </div>
          <div className="spectrum">
            <canvas ref={spectrumRef} />
          </div>
          <div className="lyrics-mask">
            <div ref={lyricsRef} className="lyrics" />
          </div>
          <div className="controls" ref={playerRef} />
        </div>
      </Card>
    </DemoPage>
  );
}
