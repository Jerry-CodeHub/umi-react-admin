// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type Player from 'xgplayer';
import { enhancePlayerA11y } from './playerA11y';

const t = (id: string, values?: Record<string, string | number>) =>
  values ? `${id}(${Object.values(values).join(',')})` : id;

const setup = () => {
  const root = document.createElement('div');
  root.innerHTML = `
    <xg-icon class="xgplayer-play"><div class="xgplayer-icon"></div></xg-icon>
    <xg-icon class="xgplayer-backward"></xg-icon>
    <xg-icon class="xgplayer-volume"><div class="xgplayer-icon"></div></xg-icon>
    <xg-icon class="xgplayer-fullscreen"></xg-icon>
    <xg-outer class="xgplayer-progress"></xg-outer>`;
  document.body.appendChild(root);
  const handlers = new Map<string, () => void>();
  const player = {
    paused: true,
    muted: false,
    volume: 0.8,
    fullscreen: false,
    cssfullscreen: false,
    currentTime: 30,
    duration: 125,
    focus: vi.fn(),
    on: vi.fn((name: string, handler: () => void) => handlers.set(name, handler)),
    off: vi.fn((name: string) => handlers.delete(name)),
  };
  const release = enhancePlayerA11y(player as unknown as Player, root, t);
  const emit = (name: string) => handlers.get(name)?.();
  return { root, player, release, emit, handlers };
};

describe('播放器无障碍', () => {
  it('控件变成有名字、可聚焦的按钮，名字随状态变化', () => {
    const { root, player, emit } = setup();
    const play = root.querySelector<HTMLElement>('.xgplayer-play')!;
    const volume = root.querySelector<HTMLElement>('.xgplayer-volume .xgplayer-icon')!;
    expect(play.getAttribute('role')).toBe('button');
    expect(play.tabIndex).toBe(0);
    expect(play.getAttribute('aria-label')).toBe('player.play');
    expect(root.querySelector('.xgplayer-backward')?.getAttribute('aria-label')).toBe('player.backward(15)');
    expect(volume.getAttribute('aria-label')).toBe('player.mute');
    expect(volume.getAttribute('aria-pressed')).toBe('false');

    player.paused = false;
    player.muted = true;
    emit('play');
    expect(play.getAttribute('aria-label')).toBe('player.pause');
    expect(volume.getAttribute('aria-label')).toBe('player.unmute');
    expect(volume.getAttribute('aria-pressed')).toBe('true');
  });

  it('Enter / 空格触发按钮点击', () => {
    const { root } = setup();
    const play = root.querySelector<HTMLElement>('.xgplayer-play')!;
    const onClick = vi.fn();
    play.addEventListener('click', onClick);
    play.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    play.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('进度条是 slider：报告时长，方向键快退快进，Home / End 到首尾', () => {
    const { root, player } = setup();
    const progress = root.querySelector<HTMLElement>('.xgplayer-progress')!;
    expect(progress.getAttribute('role')).toBe('slider');
    expect(progress.getAttribute('aria-valuemax')).toBe('125');
    expect(progress.getAttribute('aria-valuetext')).toBe('00:30 / 02:05');
    progress.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(player.currentTime).toBe(35);
    progress.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(player.currentTime).toBe(30);
    progress.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    expect(player.currentTime).toBe(0);
    progress.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(player.currentTime).toBe(0);
    progress.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    expect(player.currentTime).toBeCloseTo(124.9);
  });

  it('时长未知（元数据没加载完）时方向键不定位，不写入负数时间', () => {
    const { root, player } = setup();
    player.duration = 0;
    player.currentTime = 0;
    const progress = root.querySelector<HTMLElement>('.xgplayer-progress')!;
    progress.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(player.currentTime).toBe(0);
    progress.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(player.currentTime).toBe(0);
  });

  it('焦点在控件上时控制栏不自动隐藏，焦点离开播放器后恢复', () => {
    const { root, player } = setup();
    const play = root.querySelector<HTMLElement>('.xgplayer-play')!;
    const progress = root.querySelector<HTMLElement>('.xgplayer-progress')!;
    play.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(player.focus).toHaveBeenLastCalledWith({ autoHide: false });
    // 在播放器内部换焦点：不恢复自动隐藏
    play.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: progress }));
    expect(player.focus).toHaveBeenCalledTimes(1);
    progress.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body }));
    expect(player.focus).toHaveBeenLastCalledWith();
  });

  it('清理时解绑事件', () => {
    const { release, handlers, player } = setup();
    release();
    expect(handlers.size).toBe(0);
    expect(player.off).toHaveBeenCalled();
  });
});
