import { describe, expect, it, vi } from 'vitest';
import { resumeAudioContextOnPlay } from './resumeAudioContext';

const createPlayer = () => {
  const handlers = new Map<string, Set<() => void>>();
  return {
    on: (event: string, handler: () => void) => {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)!.add(handler);
    },
    off: (event: string, handler: () => void) => handlers.get(event)?.delete(handler),
    emit: (event: string) => handlers.get(event)?.forEach((handler) => handler()),
  };
};

describe('resumeAudioContextOnPlay', () => {
  it('resumes a suspended context when playback starts', () => {
    const player = createPlayer();
    const context = { state: 'suspended', resume: vi.fn(() => Promise.resolve()) } as unknown as AudioContext;
    resumeAudioContextOnPlay(player, () => context);
    player.emit('play');
    expect(context.resume).toHaveBeenCalledTimes(1);
  });

  it('leaves a running context alone and stops listening after release', () => {
    const player = createPlayer();
    const context = { state: 'running', resume: vi.fn(() => Promise.resolve()) } as unknown as AudioContext;
    const release = resumeAudioContextOnPlay(player, () => context);
    player.emit('play');
    expect(context.resume).not.toHaveBeenCalled();

    (context as { state: string }).state = 'suspended';
    release();
    player.emit('play');
    expect(context.resume).not.toHaveBeenCalled();
  });

  it('copes with no context (Web Audio unavailable)', () => {
    const player = createPlayer();
    resumeAudioContextOnPlay(player, () => undefined);
    expect(() => player.emit('play')).not.toThrow();
  });
});
