/**
 * 监测站录音（演示数据）：告警触发时监测站把解调后的音频录下来，值班员回放、听判、打标。
 *
 * 音频不放在仓库里，而是按固定种子在浏览器里现算成 WAV（8 kHz 单声道）：
 * 每段录音里「哪一秒有干扰」是合成时就确定的，预置标注与波形、声谱图上看到的特征一一对得上。
 * 全部是程序生成的信号（音调、噪声、脉冲、扫频），不含任何真实通话或受版权保护的内容。
 */

export type SegmentKind = 'interference' | 'voice' | 'carrier' | 'noise' | 'note';
export type Verdict = 'interference' | 'normal' | 'review';

export interface Segment {
  id: string;
  kind: SegmentKind;
  start: number;
  end: number;
  /** i18n 键：预置标注的说明；用户新加的标注为空 */
  noteId?: string;
}

export interface Recording {
  id: string;
  /** i18n 键前缀：标题 audioWb.rec.<id>.title */
  station: string;
  freqMHz: number;
  /** 解调方式 */
  demod: 'FM' | 'AM' | 'USB' | 'IQ';
  capturedAt: string;
  duration: number;
  verdict: Verdict;
  /** 关联告警编号（演示） */
  alarm?: string;
  segments: Segment[];
}

export const SAMPLE_RATE = 8000;

/** 固定种子的伪随机数（mulberry32）：每次生成的录音逐采样点相同 */
const rng = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const seg = (id: string, kind: SegmentKind, start: number, end: number, noteId?: string): Segment => ({
  id,
  kind,
  start,
  end,
  noteId,
});

export const RECORDINGS: Recording[] = [
  {
    id: 'fm',
    station: 'BJ-03',
    freqMHz: 98.5,
    demod: 'FM',
    capturedAt: '2026-12-19 09:42:17',
    duration: 16,
    verdict: 'interference',
    alarm: 'ALM-20261219-0042',
    segments: [
      seg('fm-1', 'carrier', 0, 4.2, 'audioWb.note.fmProgram'),
      seg('fm-2', 'interference', 4.2, 5.8, 'audioWb.note.buzz'),
      seg('fm-3', 'carrier', 5.8, 10.9, 'audioWb.note.fmProgram'),
      seg('fm-4', 'interference', 10.9, 12.6, 'audioWb.note.buzz'),
      seg('fm-5', 'carrier', 12.6, 16, 'audioWb.note.fmProgram'),
    ],
  },
  {
    id: 'air',
    station: 'BJ-01',
    freqMHz: 121.5,
    demod: 'AM',
    capturedAt: '2026-12-19 08:15:03',
    duration: 14,
    verdict: 'normal',
    segments: [
      seg('air-1', 'voice', 0.6, 3.4, 'audioWb.note.tx'),
      seg('air-2', 'noise', 3.4, 3.7, 'audioWb.note.squelch'),
      seg('air-3', 'voice', 5.1, 8.6, 'audioWb.note.tx'),
      seg('air-4', 'noise', 8.6, 8.9, 'audioWb.note.squelch'),
      seg('air-5', 'voice', 10.2, 13.2, 'audioWb.note.tx'),
    ],
  },
  {
    id: 'hop',
    station: 'SH-07',
    freqMHz: 2441,
    demod: 'IQ',
    capturedAt: '2026-12-18 22:03:51',
    duration: 12,
    verdict: 'review',
    alarm: 'ALM-20261218-0311',
    segments: [
      seg('hop-1', 'noise', 0, 2, 'audioWb.note.floor'),
      seg('hop-2', 'interference', 2, 9.5, 'audioWb.note.hopping'),
      seg('hop-3', 'noise', 9.5, 12, 'audioWb.note.floor'),
    ],
  },
  {
    id: 'nr',
    station: 'GZ-02',
    freqMHz: 3500,
    demod: 'USB',
    capturedAt: '2026-12-18 16:27:40',
    duration: 15,
    verdict: 'interference',
    alarm: 'ALM-20261218-0208',
    segments: [
      seg('nr-1', 'carrier', 0, 15, 'audioWb.note.beat'),
      seg('nr-2', 'interference', 6, 11.5, 'audioWb.note.sweep'),
    ],
  },
];

/** 窗口内的包络：两端各 ramp 秒线性过渡，避免方波边沿的咔哒声 */
const envelope = (t: number, start: number, end: number, ramp = 0.04) => {
  if (t < start || t > end) return 0;
  return Math.min(1, (t - start) / ramp, (end - t) / ramp);
};

/** 逐段生成采样点（-1 ~ 1） */
export const synthesize = (rec: Recording): Float32Array => {
  const n = Math.round(rec.duration * SAMPLE_RATE);
  const out = new Float32Array(n);
  const rand = rng(rec.id.split('').reduce((h, c) => h * 31 + c.charCodeAt(0), 7));
  const noise = () => rand() * 2 - 1;
  const TAU = Math.PI * 2;
  // 简单一阶低通，让噪声听起来不那么刺耳
  let lp = 0;

  for (let i = 0; i < n; i += 1) {
    const t = i / SAMPLE_RATE;
    let v = 0;
    lp += 0.25 * (noise() - lp);
    if (rec.id === 'fm') {
      // 节目：三音和弦缓慢换和声 + 底噪
      const step = Math.floor(t / 2) % 4;
      const roots = [220, 196, 174.6, 196][step];
      v +=
        0.22 * Math.sin(TAU * roots * t) +
        0.15 * Math.sin(TAU * roots * 1.26 * t) +
        0.12 * Math.sin(TAU * roots * 1.5 * t);
      v *= 0.85 + 0.15 * Math.sin(TAU * 0.5 * t);
      v += 0.05 * lp;
      // 干扰：217 Hz 脉冲嗡声（GSM 类 TDMA 突发），盖在节目上
      for (const s of rec.segments) {
        if (s.kind !== 'interference') continue;
        const e = envelope(t, s.start, s.end);
        if (e > 0) {
          const gate = (t * 217) % 1 < 0.28 ? 1 : 0;
          v = v * 0.35 + e * (0.75 * gate * (0.6 + 0.4 * Math.sin(TAU * 1733 * t)) + 0.2 * noise());
        }
      }
    } else if (rec.id === 'air') {
      // 话音：基频随音节起伏的谐波串，按音节包络开合；发射之间静噪关闭，只剩极小底噪
      let on = 0;
      for (const s of rec.segments) {
        if (s.kind === 'voice') on = Math.max(on, envelope(t, s.start, s.end, 0.08));
        if (s.kind === 'noise' && t >= s.start && t <= s.end) v += 0.5 * noise() * envelope(t, s.start, s.end, 0.02);
      }
      if (on > 0) {
        const syll = Math.abs(Math.sin(TAU * 2.3 * t + Math.sin(TAU * 0.7 * t)));
        const f0 = 140 + 30 * Math.sin(TAU * 1.1 * t) + 20 * Math.sin(TAU * 3.1 * t);
        let h = 0;
        for (let k = 1; k <= 9; k += 1) {
          // 两个共振峰（约 600 Hz、1300 Hz）附近的谐波更响
          const f = f0 * k;
          const formant = Math.exp(-(((f - 600) / 250) ** 2)) + 0.7 * Math.exp(-(((f - 1300) / 300) ** 2));
          h += ((0.25 + formant) * Math.sin(TAU * f * t)) / k;
        }
        v += on * syll ** 1.5 * 0.55 * h + on * 0.08 * lp;
      }
      v += 0.01 * lp;
    } else if (rec.id === 'hop') {
      v += 0.06 * lp;
      const s = rec.segments.find((x) => x.kind === 'interference')!;
      if (t >= s.start && t <= s.end) {
        // 跳频猝发：每 0.35 秒一次、每次 70 毫秒，落在不同的音调上
        const slot = Math.floor((t - s.start) / 0.35);
        const into = (t - s.start) % 0.35;
        if (into < 0.07) {
          const f = 500 + ((slot * 7919) % 11) * 230;
          v += 0.7 * Math.sin(TAU * f * t) * Math.min(1, into / 0.005, (0.07 - into) / 0.005);
        }
      }
    } else {
      // 互调：两路载波差拍（440 / 452 Hz，12 Hz 拍频）+ 一段 300 → 2800 Hz 上扫的啸叫
      v += 0.3 * Math.sin(TAU * 440 * t) + 0.3 * Math.sin(TAU * 452 * t) + 0.04 * lp;
      const s = rec.segments.find((x) => x.kind === 'interference')!;
      const e = envelope(t, s.start, s.end, 0.3);
      if (e > 0) {
        const span = s.end - s.start;
        const x = (t - s.start) / span;
        // 线性扫频的相位 = 2π (f0 t + k t² / 2)
        const tt = t - s.start;
        const phase = TAU * (300 * tt + ((2800 - 300) / span) * tt * tt * 0.5);
        v += e * (0.45 + 0.2 * x) * Math.sin(phase);
      }
    }
    // 整体压到约 -3 dBFS，留出余量，不让峰值顶到满刻度
    out[i] = Math.max(-1, Math.min(1, v)) * 0.7;
  }
  return out;
};

/** 16 位 PCM 单声道 WAV */
export const encodeWav = (samples: Float32Array, rate = SAMPLE_RATE): Blob => {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset: number, s: string) => [...s].forEach((c, k) => view.setUint8(offset + k, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i += 1) view.setInt16(44 + i * 2, Math.round(samples[i] * 0x7fff), true);
  return new Blob([buffer], { type: 'audio/wav' });
};

/** 电平统计（dBFS）：峰值、RMS；空区间返回 -Infinity */
export const levels = (samples: Float32Array, from = 0, to = samples.length) => {
  let peak = 0;
  let sum = 0;
  for (let i = from; i < to; i += 1) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
    sum += samples[i] * samples[i];
  }
  const count = Math.max(0, to - from);
  const db = (x: number) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
  return { peak: db(peak), rms: count ? db(Math.sqrt(sum / count)) : -Infinity };
};

export const formatClock = (seconds: number) => {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
};
