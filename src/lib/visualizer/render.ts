import type { AudioEngine } from "@/lib/visualizer/audio-engine";
import { ANALYSER_BANDS, ANALYSER_WAVE } from "@/lib/visualizer/audio-engine";
import type { RGB, Theme, VizMode } from "@/lib/visualizer/themes";

type Frame = {
  canvas: HTMLCanvasElement;
  engine: AudioEngine;
  mode: VizMode;
  theme: Theme;
  sensitivity: number;
  reducedMotion: boolean;
  now: number;
};

type Weights = Record<VizMode, number>;

function rgba(c: RGB, a = 1) {
  return `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function lerpRgb(out: RGB, to: RGB, t: number) {
  out[0] += (to[0] - out[0]) * t;
  out[1] += (to[1] - out[1]) * t;
  out[2] += (to[2] - out[2]) * t;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, Math.max(0, w), Math.max(0, h), radius);
  else ctx.rect(x, y, Math.max(0, w), Math.max(0, h));
}

function idleLevel(i: number, count: number, t: number) {
  const x = i / Math.max(1, count - 1);
  const beat = (t * 1.7) % 1;
  const kick = Math.exp(-beat * 5.2) * Math.exp(-x * 7.2);
  const bass = (0.3 + 0.12 * Math.sin(t * 1.25)) * Math.exp(-((x * 2.15) ** 2));
  const mid = 0.24 * Math.abs(Math.sin(t * 2.35 + x * 9.5)) * Math.sin(Math.PI * x);
  const high = 0.15 * (0.5 + 0.5 * Math.sin(t * 8.2 + x * 26)) * x ** 1.15;
  return Math.min(1, kick * 1.2 + bass + mid + high);
}

function shape(value: number, sensitivity: number) {
  const gated = Math.max(0, value - 0.04) / 0.96;
  return Math.min(1.45, gated ** 0.76 * sensitivity);
}

export function createRenderer() {
  const rawBands = new Float32Array(ANALYSER_BANDS);
  const smooth = new Float32Array(ANALYSER_BANDS);
  const peaks = new Float32Array(ANALYSER_BANDS);
  const waveTarget = new Float32Array(ANALYSER_WAVE);
  const waveSmooth = new Float32Array(ANALYSER_WAVE).fill(0.5);
  const weights: Weights = { bars: 1, ring: 0, wave: 0 };
  let paint: Theme | null = null;
  let last = 0;

  function frame(input: Frame) {
    const { canvas, engine, mode, theme, sensitivity, reducedMotion, now } = input;
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    if (cssW < 2 || cssH < 2) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const pw = Math.round(cssW * dpr);
    const ph = Math.round(cssH * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;
    const t = now / 1000;
    const ease = 1 - Math.exp(-dt * 8);

    if (!paint) {
      paint = {
        id: theme.id,
        name: theme.name,
        hi: [...theme.hi],
        mid: [...theme.mid],
        lo: [...theme.lo],
        bg: [...theme.bg],
      };
      weights.bars = mode === "bars" ? 1 : 0;
      weights.ring = mode === "ring" ? 1 : 0;
      weights.wave = mode === "wave" ? 1 : 0;
    } else {
      lerpRgb(paint.hi, theme.hi, ease);
      lerpRgb(paint.mid, theme.mid, ease);
      lerpRgb(paint.lo, theme.lo, ease);
      lerpRgb(paint.bg, theme.bg, ease);
      const rate = 1 - Math.exp(-dt * (reducedMotion ? 18 : 7));
      (Object.keys(weights) as VizMode[]).forEach((key) => {
        const goal = key === mode ? 1 : 0;
        weights[key] += (goal - weights[key]) * rate;
      });
    }

    const live = engine.fillBands(rawBands);
    const liveWave = engine.fillWave(waveTarget);
    const sens = Math.min(2.4, Math.max(0.35, sensitivity));
    for (let i = 0; i < smooth.length; i++) {
      const target = live
        ? shape(rawBands[i], sens)
        : idleLevel(i, smooth.length, t) * (0.72 + Math.min(sens, 2) * 0.22);
      const rate = target > smooth[i] ? 16 : 6.5;
      smooth[i] += (target - smooth[i]) * (1 - Math.exp(-dt * rate));
      if (smooth[i] > peaks[i]) peaks[i] = smooth[i];
      else peaks[i] += (smooth[i] - peaks[i]) * (1 - Math.exp(-dt * 2.2));
    }
    if (!liveWave) {
      for (let i = 0; i < waveTarget.length; i++) {
        const x = i / (waveTarget.length - 1);
        waveTarget[i] =
          0.5 +
          0.17 * Math.sin(x * 7.2 + t * 1.55) * Math.sin(Math.PI * x) +
          0.07 * Math.sin(x * 18 - t * 2.6) +
          0.05 * Math.sin(t * 3.1) * Math.sin(x * 3.5);
      }
    }
    const waveRate = 1 - Math.exp(-dt * (liveWave ? 18 : 8));
    for (let i = 0; i < waveSmooth.length; i++) {
      waveSmooth[i] += (waveTarget[i] - waveSmooth[i]) * waveRate;
    }

    let energy = 0;
    for (let i = 0; i < 8; i++) energy += smooth[i];
    energy /= 8;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = rgba(paint.bg);
    ctx.fillRect(0, 0, cssW, cssH);

    const glow = ctx.createRadialGradient(
      cssW * 0.5,
      cssH * 0.58,
      0,
      cssW * 0.5,
      cssH * 0.58,
      Math.max(cssW, cssH) * (0.42 + energy * 0.12),
    );
    glow.addColorStop(0, rgba(paint.mid, 0.07 + energy * 0.16));
    glow.addColorStop(0.5, rgba(paint.lo, 0.04));
    glow.addColorStop(1, rgba(paint.bg, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, cssW, cssH);

    const top = 72;
    const bottom = Math.min(240, Math.max(148, cssH * 0.3));

    if (weights.bars > 0.015) {
      ctx.save();
      ctx.globalAlpha = weights.bars;
      drawBars(ctx, cssW, cssH, smooth, peaks, paint, top, bottom);
      ctx.restore();
    }
    if (weights.ring > 0.015) {
      ctx.save();
      ctx.globalAlpha = weights.ring;
      drawRing(ctx, cssW, cssH, smooth, paint, t, reducedMotion, top, bottom, energy);
      ctx.restore();
    }
    if (weights.wave > 0.015) {
      ctx.save();
      ctx.globalAlpha = weights.wave;
      drawWave(ctx, cssW, cssH, waveSmooth, paint, top, bottom, energy);
      ctx.restore();
    }

    const vignette = ctx.createRadialGradient(
      cssW / 2,
      cssH / 2,
      Math.min(cssW, cssH) * 0.28,
      cssW / 2,
      cssH / 2,
      Math.max(cssW, cssH) * 0.72,
    );
    vignette.addColorStop(0, "rgba(0,0,0,0)");
    vignette.addColorStop(1, "rgba(0,0,0,0.5)");
    ctx.globalAlpha = 1;
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, cssW, cssH);
  }

  return { frame };
}

function drawBars(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  levels: Float32Array,
  peaks: Float32Array,
  theme: Theme,
  top: number,
  bottom: number,
) {
  const count = w < 560 ? 48 : 72;
  const margin = Math.max(18, w * 0.05);
  const gap = w < 560 ? 2 : 3;
  const bw = (w - margin * 2 - gap * (count - 1)) / count;
  const base = h - bottom * 0.38;
  const maxH = Math.max(80, Math.min(h * 0.52, base - top - 8));

  const paint = (caps: boolean, alphaScale: number) => {
    ctx.save();
    ctx.globalAlpha *= alphaScale;
    for (let i = 0; i < count; i++) {
      const idx = Math.round((i / (count - 1)) * (levels.length - 1));
      const v = levels[idx] ?? 0;
      const bh = Math.max(3, Math.min(maxH, v * maxH));
      const x = margin + i * (bw + gap);
      const tone = mix(theme.lo, theme.hi, i / (count - 1));
      const grad = ctx.createLinearGradient(0, base, 0, base - bh);
      grad.addColorStop(0, rgba(theme.lo, 0.95));
      grad.addColorStop(0.45, rgba(theme.mid, 1));
      grad.addColorStop(1, rgba(tone, 1));
      ctx.fillStyle = grad;
      roundRect(ctx, x, base - bh, bw, bh, Math.min(bw / 2, 5));
      ctx.fill();
      if (caps) {
        const py = base - Math.max(bh, (peaks[idx] ?? v) * maxH) - 4;
        ctx.fillStyle = rgba(theme.hi, 0.9);
        roundRect(ctx, x, py, bw, 2, 1);
        ctx.fill();
      }
    }
    ctx.restore();
  };

  paint(true, 1);
  ctx.save();
  ctx.translate(0, base);
  ctx.transform(1, 0, 0, -0.34, 0, 0);
  ctx.translate(0, -base);
  paint(false, 0.28);
  ctx.restore();

  ctx.strokeStyle = rgba(theme.hi, 0.28);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(margin, base + 0.5);
  ctx.lineTo(w - margin, base + 0.5);
  ctx.stroke();
}

function drawRing(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  levels: Float32Array,
  theme: Theme,
  t: number,
  reduced: boolean,
  top: number,
  bottom: number,
  energy: number,
) {
  const availH = Math.max(120, h - top - bottom);
  const availW = w * 0.9;
  const reach = Math.min(availW, availH) * 0.48;
  const radius = reach * 0.42;
  const maxLen = reach * 0.58;
  const cx = w / 2;
  const cy = top + availH * 0.48;
  const count = levels.length;
  const spin = reduced ? 0 : t * 0.16;
  const thick = Math.max(2, ((Math.PI * 2 * radius) / count) * 0.58);

  ctx.save();
  ctx.translate(cx, cy);

  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.92, 0, Math.PI * 2);
  ctx.strokeStyle = rgba(theme.hi, 0.18);
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.rotate(spin);
  for (let i = 0; i < count; i++) {
    const v = levels[i] ?? 0;
    const len = 8 + v * maxLen;
    const tone = mix(theme.lo, theme.hi, 0.2 + 0.8 * (i / count));
    ctx.save();
    ctx.rotate((i / count) * Math.PI * 2);
    const grad = ctx.createLinearGradient(radius, 0, radius + len, 0);
    grad.addColorStop(0, rgba(theme.lo, 0.15));
    grad.addColorStop(0.2, rgba(theme.mid, 0.95));
    grad.addColorStop(1, rgba(tone, 1));
    ctx.fillStyle = grad;
    roundRect(ctx, radius, -thick / 2, len, thick, thick / 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.rotate(-spin * 2.15);
  ctx.globalAlpha *= 0.55;
  const inner = radius * 0.62;
  const thick2 = thick * 0.72;
  for (let i = 0; i < count; i += 2) {
    const v = levels[(i * 3) % count] ?? 0;
    const len = 5 + v * maxLen * 0.38;
    ctx.save();
    ctx.rotate((i / count) * Math.PI * 2);
    ctx.fillStyle = rgba(theme.hi, 0.85);
    roundRect(ctx, inner, -thick2 / 2, len, thick2, thick2 / 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  ctx.save();
  ctx.translate(cx, cy);
  const coreR = radius * (0.28 + energy * 0.2);
  const core = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR * 1.6);
  core.addColorStop(0, rgba(theme.hi, 0.95));
  core.addColorStop(0.55, rgba(theme.mid, 0.45));
  core.addColorStop(1, rgba(theme.lo, 0));
  ctx.fillStyle = core;
  ctx.shadowColor = rgba(theme.mid, 0.9);
  ctx.shadowBlur = reduced ? 0 : 28;
  ctx.beginPath();
  ctx.arc(0, 0, coreR, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  const pulse = Math.max(0, energy - 0.2);
  ctx.beginPath();
  ctx.arc(0, 0, radius * (0.78 + pulse * 0.85), 0, Math.PI * 2);
  ctx.strokeStyle = rgba(theme.hi, 0.08 + pulse * 0.35);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

function drawWave(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  wave: Float32Array,
  theme: Theme,
  top: number,
  bottom: number,
  energy: number,
) {
  const n = 180;
  const mid = top + (h - top - bottom) * 0.52;
  const amp = Math.min(h * 0.28, (h - top - bottom) * 0.34) * (0.45 + Math.min(1, energy) * 0.7);
  const sample = (i: number) => {
    const idx = Math.round((i / (n - 1)) * (wave.length - 1));
    return wave[idx] ?? 0.5;
  };

  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * w;
    const y = mid - (sample(i) - 0.5) * 2 * amp;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  for (let i = n - 1; i >= 0; i--) {
    const x = (i / (n - 1)) * w;
    const y = mid + (sample(i) - 0.5) * 2 * amp;
    ctx.lineTo(x, y);
  }
  ctx.closePath();
  const fill = ctx.createLinearGradient(0, mid - amp, 0, mid + amp);
  fill.addColorStop(0, rgba(theme.hi, 0.05));
  fill.addColorStop(0.5, rgba(theme.mid, 0.2));
  fill.addColorStop(1, rgba(theme.lo, 0.05));
  ctx.fillStyle = fill;
  ctx.fill();

  const strokeLine = (sign: number, color: RGB, alpha: number, width: number) => {
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * w;
      const y = mid + sign * (sample(i) - 0.5) * 2 * amp;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, rgba(color, 0));
    grad.addColorStop(0.12, rgba(color, alpha));
    grad.addColorStop(0.5, rgba(theme.hi, alpha));
    grad.addColorStop(0.88, rgba(color, alpha));
    grad.addColorStop(1, rgba(color, 0));
    ctx.strokeStyle = grad;
    ctx.lineWidth = width;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
  };

  strokeLine(-1, theme.mid, 0.95, 2.4);
  strokeLine(1, theme.lo, 0.55, 1.6);

  ctx.strokeStyle = rgba(theme.hi, 0.16);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(w * 0.06, mid);
  ctx.lineTo(w * 0.94, mid);
  ctx.stroke();
}
