import { describe, expect, it } from 'vitest';
import { encodeWav, formatClock, levels, RECORDINGS, SAMPLE_RATE, synthesize } from './recordings';

describe('监测录音（合成）', () => {
  it('每段标注都落在录音时长之内，且起点早于终点', () => {
    RECORDINGS.forEach((rec) => {
      rec.segments.forEach((s) => {
        expect(s.start).toBeGreaterThanOrEqual(0);
        expect(s.end).toBeLessThanOrEqual(rec.duration);
        expect(s.end).toBeGreaterThan(s.start);
      });
    });
  });

  it('同一段录音每次生成的采样点完全相同，且不削顶', () => {
    const rec = RECORDINGS[0];
    const a = synthesize(rec);
    const b = synthesize(rec);
    expect(a.length).toBe(rec.duration * SAMPLE_RATE);
    expect(a).toEqual(b);
    expect(levels(a).peak).toBeLessThan(0);
  });

  it('标成干扰的片段比相邻的正常节目更响（标注与波形特征对得上）', () => {
    const rec = RECORDINGS.find((r) => r.id === 'fm')!;
    const samples = synthesize(rec);
    const rms = (from: number, to: number) => levels(samples, from * SAMPLE_RATE, to * SAMPLE_RATE).rms;
    const buzz = rec.segments.find((s) => s.kind === 'interference')!;
    const program = rec.segments.find((s) => s.kind === 'carrier')!;
    expect(rms(buzz.start + 0.1, buzz.end - 0.1)).toBeGreaterThan(rms(program.start, program.end) + 2);
  });

  it('WAV 头与长度正确，时间格式化为 mm:ss.s', async () => {
    const blob = encodeWav(new Float32Array(800));
    expect(blob.size).toBe(44 + 1600);
    const head = new Uint8Array(await blob.arrayBuffer()).slice(0, 4);
    expect(String.fromCharCode(...head)).toBe('RIFF');
    expect(formatClock(65.25)).toBe('01:05.3');
  });
});
