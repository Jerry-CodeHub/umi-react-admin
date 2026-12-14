type PlayerLike = {
  on: (event: string, handler: () => void) => void;
  off: (event: string, handler: () => void) => void;
};

/**
 * xgplayer-music 的 Analyze 在页面挂载时就创建 AudioContext，并把 <audio> 整条接进去（createMediaElementSource）。
 * 直接打开本页（没有先在站内点过东西）时，Chrome 的自动播放策略会让这个 AudioContext 以 suspended 状态创建，
 * 且 Analyze 从不 resume：声音全被挂起，按播放后进度停在 00:00、没有声音。
 * 按下播放是用户手势，在 play 事件里 resume 即可恢复；返回解绑函数
 */
export function resumeAudioContextOnPlay(player: PlayerLike, getContext: () => AudioContext | undefined) {
  const resume = () => {
    const context = getContext();
    if (context?.state === 'suspended') void context.resume();
  };
  player.on('play', resume);
  return () => player.off('play', resume);
}
