import type Player from 'xgplayer';

type Translate = (id: string, values?: Record<string, string | number>) => string;

/** 可被键盘操作的播放器控件：xgplayer 的控件是 <xg-icon> 自定义元素，没有角色、没有名称、不能 Tab 聚焦 */
type ButtonControl = {
  selector: string;
  label: (player: Player) => string;
  /** 开关型按钮（播放 / 静音 / 全屏）报告按下状态，读屏能区分「播放」按钮当前是否在播 */
  pressed?: (player: Player) => boolean;
};

const formatClock = (seconds: number) => {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const minutes = Math.floor(total / 60);
  return `${String(minutes).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};

/** 进度条键盘步长（秒）：与 YouTube / 系统播放器一致，←/→ 5 秒 */
const SEEK_STEP = 5;
/** xgplayer-music 前进 / 后退按钮的跳转秒数（其默认 timeScale） */
const MUSIC_SKIP = 15;

const buttonControls = (t: Translate): ButtonControl[] => [
  {
    selector: '.xgplayer-play',
    label: (player) => t(player.paused ? 'player.play' : 'player.pause'),
  },
  // 视频封面中央的大播放按钮
  { selector: '.xgplayer-start', label: (player) => t(player.paused ? 'player.play' : 'player.pause') },
  { selector: '.xgplayer-backward', label: () => t('player.backward', { seconds: MUSIC_SKIP }) },
  { selector: '.xgplayer-forward', label: () => t('player.forward', { seconds: MUSIC_SKIP }) },
  {
    selector: '.xgplayer-volume .xgplayer-icon',
    label: (player) => t(player.muted || player.volume === 0 ? 'player.unmute' : 'player.mute'),
    pressed: (player) => player.muted || player.volume === 0,
  },
  {
    selector: '.xgplayer-fullscreen',
    label: (player) => t(player.fullscreen ? 'player.exitFullscreen' : 'player.fullscreen'),
  },
  {
    selector: '.xgplayer-cssfullscreen',
    label: (player) => t(player.cssfullscreen ? 'player.exitCssFullscreen' : 'player.cssFullscreen'),
  },
  { selector: '.xgplayer-pip', label: () => t('player.pip') },
];

/**
 * 给 xgplayer 补无障碍语义（axe button-name / 键盘可达）：
 * - 控件加 role="button"、tabIndex、随状态变化的可访问名（播放 ↔ 暂停、静音 ↔ 取消静音、全屏 ↔ 退出全屏）
 * - Enter / 空格触发点击（xgplayer 只监听 click / touch）
 * - 进度条作为 slider：报告当前 / 总时长，←/→ 快退快进 5 秒、Home / End 跳到首尾
 * 返回清理函数。状态变化时整体重算一遍：控件很少，成本可以忽略，也不怕插件延迟挂载的控件漏掉
 */
export const enhancePlayerA11y = (player: Player, root: HTMLElement, t: Translate) => {
  const controls = buttonControls(t);

  const apply = () => {
    controls.forEach((control) => {
      root.querySelectorAll<HTMLElement>(control.selector).forEach((el) => {
        el.setAttribute('role', 'button');
        if (!el.hasAttribute('tabindex')) el.tabIndex = 0;
        el.setAttribute('aria-label', control.label(player));
        if (control.pressed) el.setAttribute('aria-pressed', String(control.pressed(player)));
        el.dataset.a11yButton = '';
      });
    });
    const progress = root.querySelector<HTMLElement>('.xgplayer-progress');
    if (progress) {
      const duration = Number.isFinite(player.duration) ? player.duration : 0;
      progress.setAttribute('role', 'slider');
      if (!progress.hasAttribute('tabindex')) progress.tabIndex = 0;
      progress.setAttribute('aria-label', t('player.progress'));
      progress.setAttribute('aria-valuemin', '0');
      progress.setAttribute('aria-valuemax', String(Math.round(duration)));
      progress.setAttribute('aria-valuenow', String(Math.round(player.currentTime || 0)));
      progress.setAttribute('aria-valuetext', `${formatClock(player.currentTime)} / ${formatClock(duration)}`);
    }
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (target.matches('[data-a11y-button]') && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      event.stopPropagation();
      target.click();
      return;
    }
    if (target.matches('.xgplayer-progress')) {
      const { duration } = player;
      // 元数据没加载完（时长为 0 / NaN）时不处理定位：否则 ← 会写入负数时间，→ 会越过报告的最大值
      if (!Number.isFinite(duration) || duration <= 0) return;
      const next = {
        ArrowLeft: player.currentTime - SEEK_STEP,
        ArrowDown: player.currentTime - SEEK_STEP,
        ArrowRight: player.currentTime + SEEK_STEP,
        ArrowUp: player.currentTime + SEEK_STEP,
        Home: 0,
        End: Math.max(0, duration - 0.1),
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      player.currentTime = Math.min(Math.max(0, next), duration);
      apply();
    }
  };

  const events = [
    'ready',
    'play',
    'pause',
    'ended',
    'volumechange',
    'durationchange',
    'timeupdate',
    'fullscreen_change',
    'cssFullscreen_change',
  ];
  // 键盘焦点在控件上时控制栏不自动隐藏：xgplayer 播放中 3 秒无操作会把控制栏设为 visibility: hidden，
  // 聚焦中的进度条随之从 Tab 顺序里消失。焦点离开播放器后恢复自动隐藏
  const onFocusIn = () => player.focus({ autoHide: false });
  const onFocusOut = (event: FocusEvent) => {
    if (event.relatedTarget instanceof Node && root.contains(event.relatedTarget)) return;
    player.focus();
  };

  events.forEach((name) => player.on(name, apply));
  root.addEventListener('keydown', onKeyDown, true);
  root.addEventListener('focusin', onFocusIn);
  root.addEventListener('focusout', onFocusOut);
  apply();
  return () => {
    events.forEach((name) => player.off(name, apply));
    root.removeEventListener('keydown', onKeyDown, true);
    root.removeEventListener('focusin', onFocusIn);
    root.removeEventListener('focusout', onFocusOut);
  };
};
