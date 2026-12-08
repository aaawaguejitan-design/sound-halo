export type SourceKind = "idle" | "demo" | "mic" | "file";

export type EngineSnapshot = {
  kind: SourceKind;
  playing: boolean;
  started: boolean;
  fileName: string | null;
  error: string | null;
  currentTime: number;
  duration: number;
  loop: boolean;
};

export const INITIAL_SNAPSHOT: EngineSnapshot = {
  kind: "idle",
  playing: false,
  started: false,
  fileName: null,
  error: null,
  currentTime: 0,
  duration: 0,
  loop: true,
};

const BANDS = 96;
const WAVE = 256;

type Listener = (snapshot: EngineSnapshot) => void;

function micMessage(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === "NotAllowedError" || err.name === "SecurityError") {
      return "没有麦克风权限。允许后重试，或改用音轨。";
    }
    if (err.name === "NotFoundError") {
      return "没有找到麦克风。可以改为播放音轨。";
    }
  }
  return "麦克风暂时不可用。可以改为播放音轨。";
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private master: GainNode | null = null;
  private demoBus: GainNode | null = null;
  private freq: Uint8Array | null = null;
  private time: Uint8Array | null = null;
  private noise: AudioBuffer | null = null;
  private fileNode: MediaElementAudioSourceNode | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micStream: MediaStream | null = null;
  private audio = new Audio();
  private fileUrl: string | null = null;
  private listeners = new Set<Listener>();
  private last: EngineSnapshot | null = null;
  private kind: SourceKind = "idle";
  private started = false;
  private demoOn = false;
  private demoTimer: number | null = null;
  private nextNote = 0;
  private step = 0;
  private volume = 0.7;
  private loop = true;
  private error: string | null = null;
  private fileName: string | null = null;
  private disposed = false;

  constructor() {
    this.audio.preload = "auto";
    this.audio.loop = true;
    this.audio.setAttribute("playsinline", "true");
    this.audio.tabIndex = -1;
    this.audio.ariaHidden = "true";
    this.audio.style.cssText =
      "position:fixed;width:0;height:0;opacity:0;pointer-events:none";
    document.body.appendChild(this.audio);
    this.audio.addEventListener("play", this.onAudio);
    this.audio.addEventListener("pause", this.onAudio);
    this.audio.addEventListener("ended", this.onAudio);
    this.audio.addEventListener("durationchange", this.onAudio);
    this.audio.addEventListener("timeupdate", this.onAudio);
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.makeSnapshot());
    return () => this.listeners.delete(fn);
  }

  setVolume(value: number) {
    this.volume = Math.min(1, Math.max(0, value));
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(this.volume, now, 0.03);
  }

  setLoop(loop: boolean) {
    this.loop = loop;
    this.audio.loop = loop;
    this.emit(true);
  }

  seek(time: number) {
    if (this.kind !== "file" || !Number.isFinite(this.audio.duration)) return;
    const next = Math.min(this.audio.duration, Math.max(0, time));
    if (Math.abs(this.audio.currentTime - next) > 0.05) this.audio.currentTime = next;
    this.emit(true);
  }

  async toggle() {
    if (!this.started || this.kind === "idle") {
      await this.useDemo();
      return;
    }
    if (this.isPlaying()) this.pause();
    else await this.resume();
  }

  async useDemo() {
    if (!(await this.prepare())) return;
    this.stopMic();
    this.audio.pause();
    this.kind = "demo";
    this.startDemo();
    this.emit(true);
  }

  async useMic() {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.setError("当前环境不能使用麦克风，请改用音轨或演示。");
      return;
    }
    if (!(await this.prepare())) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (this.disposed) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stopDemo();
      this.audio.pause();
      this.stopMic();
      this.micStream = stream;
      this.micSource = this.ctx!.createMediaStreamSource(stream);
      this.micSource.connect(this.analyser!);
      this.kind = "mic";
      this.setError(null);
      this.emit(true);
    } catch (err) {
      this.setError(micMessage(err));
    }
  }

  async loadFile(file: File) {
    if (!(await this.prepare())) return;
    this.stopMic();
    this.stopDemo();
    this.audio.pause();
    if (this.fileUrl) URL.revokeObjectURL(this.fileUrl);
    const url = URL.createObjectURL(file);
    this.fileUrl = url;
    this.fileName = file.name;
    this.kind = "file";
    this.ensureFileNode();
    this.audio.src = url;
    this.audio.loop = this.loop;
    try {
      await this.audio.play();
      this.setError(null);
    } catch {
      this.setError("无法播放这个音轨，请换一个音频文件。");
    }
    this.emit(true);
  }

  async resumeFile() {
    if (this.kind !== "file" || !this.fileUrl) return;
    if (!(await this.prepare())) return;
    this.stopMic();
    this.stopDemo();
    this.ensureFileNode();
    try {
      await this.audio.play();
      this.setError(null);
    } catch {
      this.setError("请再点一次播放。");
    }
    this.emit(true);
  }

  pause() {
    if (this.kind === "demo") this.stopDemo();
    else if (this.kind === "mic") this.stopMic();
    else this.audio.pause();
    this.emit(true);
  }

  fillBands(out: Float32Array): boolean {
    if (!this.analyser || !this.freq || !this.ctx || this.ctx.state !== "running" || !this.started) {
      return false;
    }
    this.analyser.getByteFrequencyData(this.freq as Uint8Array<ArrayBuffer>);
    const bins = this.freq;
    const binCount = bins.length;
    const n = out.length;
    for (let i = 0; i < n; i++) {
      const t0 = i / n;
      const t1 = (i + 1) / n;
      const a = Math.max(1, Math.min(binCount - 1, Math.floor(binCount ** t0)));
      const b = Math.max(a + 1, Math.min(binCount, Math.floor(binCount ** t1)));
      let sum = 0;
      for (let k = a; k < b; k++) sum += bins[k];
      const avg = sum / (b - a);
      out[i] = avg / 255;
    }
    return true;
  }

  fillWave(out: Float32Array): boolean {
    if (!this.analyser || !this.time || !this.ctx || this.ctx.state !== "running" || !this.started) {
      return false;
    }
    this.analyser.getByteTimeDomainData(this.time as Uint8Array<ArrayBuffer>);
    const src = this.time;
    const n = out.length;
    for (let i = 0; i < n; i++) {
      const start = Math.floor((i / n) * src.length);
      const end = Math.max(start + 1, Math.floor(((i + 1) / n) * src.length));
      let sum = 0;
      for (let k = start; k < end; k++) sum += src[k];
      out[i] = sum / (end - start) / 255;
    }
    return true;
  }

  dispose() {
    this.disposed = true;
    this.stopDemo();
    this.stopMic();
    this.audio.pause();
    this.audio.removeEventListener("play", this.onAudio);
    this.audio.removeEventListener("pause", this.onAudio);
    this.audio.removeEventListener("ended", this.onAudio);
    this.audio.removeEventListener("durationchange", this.onAudio);
    this.audio.removeEventListener("timeupdate", this.onAudio);
    this.audio.remove();
    if (this.fileUrl) URL.revokeObjectURL(this.fileUrl);
    void this.ctx?.close();
    this.listeners.clear();
  }

  private onAudio = () => {
    if (!this.disposed) this.emit(false);
  };

  private isPlaying() {
    if (this.kind === "demo") return this.demoOn;
    if (this.kind === "mic") return Boolean(this.micStream);
    if (this.kind === "file") return Boolean(this.fileUrl) && !this.audio.paused;
    return false;
  }

  private async resume() {
    if (this.kind === "demo") await this.useDemo();
    else if (this.kind === "mic") await this.useMic();
    else if (this.kind === "file") await this.resumeFile();
  }

  private async prepare(): Promise<boolean> {
    if (this.disposed) return false;
    try {
      this.ensureGraph();
    } catch {
      this.setError("这个浏览器不支持音频分析。");
      return false;
    }
    if (!this.ctx) return false;
    if (this.ctx.state === "suspended") {
      try {
        await this.ctx.resume();
      } catch {
        this.setError("请再点一次，以允许播放音频。");
        return false;
      }
    }
    this.started = true;
    this.setError(null);
    return true;
  }

  private ensureGraph() {
    if (this.ctx) return;
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.78;
    analyser.minDecibels = -90;
    analyser.maxDecibels = -22;

    const master = ctx.createGain();
    master.gain.value = this.volume;
    const demoBus = ctx.createGain();
    const silent = ctx.createGain();
    silent.gain.value = 0;

    master.connect(ctx.destination);
    master.connect(analyser);
    demoBus.connect(master);
    analyser.connect(silent);
    silent.connect(ctx.destination);

    const noiseLen = Math.floor(ctx.sampleRate * 0.5);
    const noise = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < noiseLen; i++) data[i] = Math.random() * 2 - 1;

    this.ctx = ctx;
    this.analyser = analyser;
    this.master = master;
    this.demoBus = demoBus;
    this.noise = noise;
    this.freq = new Uint8Array(analyser.frequencyBinCount);
    this.time = new Uint8Array(analyser.fftSize);
  }

  private ensureFileNode() {
    if (this.fileNode || !this.ctx || !this.master) return;
    this.fileNode = this.ctx.createMediaElementSource(this.audio);
    this.fileNode.connect(this.master);
  }

  private stopMic() {
    this.micSource?.disconnect();
    this.micSource = null;
    this.micStream?.getTracks().forEach((track) => track.stop());
    this.micStream = null;
  }

  private startDemo() {
    if (!this.ctx || !this.demoBus) return;
    const now = this.ctx.currentTime;
    this.demoBus.gain.cancelScheduledValues(now);
    this.demoBus.gain.setValueAtTime(1, now);
    if (this.demoOn) return;
    this.demoOn = true;
    this.nextNote = now + 0.05;
    this.step = 0;
    this.scheduleDemo();
  }

  private stopDemo() {
    this.demoOn = false;
    if (this.demoTimer !== null) {
      window.clearTimeout(this.demoTimer);
      this.demoTimer = null;
    }
    if (this.ctx && this.demoBus) {
      const now = this.ctx.currentTime;
      const current = this.demoBus.gain.value;
      this.demoBus.gain.cancelScheduledValues(now);
      this.demoBus.gain.setValueAtTime(current, now);
      this.demoBus.gain.linearRampToValueAtTime(0.0001, now + 0.04);
    }
  }

  private scheduleDemo = () => {
    if (!this.demoOn || !this.ctx) return;
    const ctx = this.ctx;
    const stepDur = 60 / 102 / 4;
    if (this.nextNote < ctx.currentTime - 0.08) this.nextNote = ctx.currentTime + 0.02;
    let guard = 0;
    while (this.nextNote < ctx.currentTime + 0.18 && guard < 8) {
      try {
        this.playStep(this.step, this.nextNote);
      } catch {
        /* keep the clock if a ramp rejects */
      }
      this.step = (this.step + 1) % 32;
      this.nextNote += stepDur;
      guard += 1;
    }
    this.demoTimer = window.setTimeout(this.scheduleDemo, 25);
  };

  private playStep(step: number, when: number) {
    const s = step % 32;
    if (s % 8 === 0) this.kick(when, 0.9);
    if (s === 14 || s === 30) this.kick(when, 0.35);
    if (s % 8 === 4) this.snare(when);
    this.hat(when, s % 2 === 0);
    if (s % 4 === 0) {
      const notes = [55, 55, 65.41, 65.41, 82.41, 73.42, 65.41, 49];
      this.bass(when, notes[s / 4] ?? 55, stepDurSafe());
    }
    if (s === 8 || s === 24) this.stab(when, [220, 261.63, 329.63]);
    if (s === 0) this.stab(when, [174.61, 220, 261.63]);
  }

  private envGain(when: number, peak: number, dur: number) {
    const ctx = this.ctx!;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(peak, 0.0001), when);
    gain.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    gain.connect(this.demoBus!);
    return gain;
  }

  private kick(when: number, amount: number) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(156, when);
    osc.frequency.exponentialRampToValueAtTime(46, when + 0.09);
    const gain = this.envGain(when, 0.82 * amount, 0.28);
    osc.connect(gain);
    osc.start(when);
    osc.stop(when + 0.3);
  }

  private snare(when: number) {
    const ctx = this.ctx!;
    const noise = ctx.createBufferSource();
    noise.buffer = this.noise!;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = 1900;
    filter.Q.value = 0.7;
    const gain = this.envGain(when, 0.38, 0.16);
    noise.connect(filter);
    filter.connect(gain);
    noise.start(when);
    noise.stop(when + 0.18);

    const body = ctx.createOscillator();
    body.type = "triangle";
    body.frequency.setValueAtTime(188, when);
    body.frequency.exponentialRampToValueAtTime(120, when + 0.08);
    const bodyGain = this.envGain(when, 0.16, 0.12);
    body.connect(bodyGain);
    body.start(when);
    body.stop(when + 0.14);
  }

  private hat(when: number, open: boolean) {
    const noise = this.ctx!.createBufferSource();
    noise.buffer = this.noise!;
    const filter = this.ctx!.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 7000;
    const gain = this.envGain(when, open ? 0.11 : 0.045, open ? 0.05 : 0.025);
    noise.connect(filter);
    filter.connect(gain);
    noise.start(when);
    noise.stop(when + 0.06);
  }

  private bass(when: number, freq: number, dur: number) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const sine = ctx.createOscillator();
    osc.type = "sawtooth";
    sine.type = "sine";
    osc.frequency.setValueAtTime(freq, when);
    sine.frequency.setValueAtTime(freq, when);
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 7;
    filter.frequency.setValueAtTime(240, when);
    filter.frequency.exponentialRampToValueAtTime(880, when + 0.05);
    filter.frequency.exponentialRampToValueAtTime(200, when + Math.max(0.12, dur));
    const gain = this.envGain(when, 0.2, dur);
    osc.connect(filter);
    filter.connect(gain);
    sine.connect(gain);
    osc.start(when);
    sine.start(when);
    osc.stop(when + dur + 0.02);
    sine.stop(when + dur + 0.02);
  }

  private stab(when: number, freqs: number[]) {
    for (const freq of freqs) {
      const osc = this.ctx!.createOscillator();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, when);
      const gain = this.envGain(when, 0.045, 0.2);
      osc.connect(gain);
      osc.start(when);
      osc.stop(when + 0.22);
    }
  }

  private setError(message: string | null) {
    this.error = message;
    this.emit(true);
  }

  private makeSnapshot(): EngineSnapshot {
    const duration =
      this.kind === "file" && Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
    return {
      kind: this.kind,
      playing: this.isPlaying(),
      started: this.started,
      fileName: this.fileName,
      error: this.error,
      currentTime: this.kind === "file" ? this.audio.currentTime || 0 : 0,
      duration,
      loop: this.loop,
    };
  }

  private emit(force: boolean) {
    const snap = this.makeSnapshot();
    if (!force && this.last && sameSnap(this.last, snap)) return;
    this.last = snap;
    for (const fn of this.listeners) fn(snap);
  }
}

function stepDurSafe() {
  return 0.42;
}

function sameSnap(a: EngineSnapshot, b: EngineSnapshot) {
  return (
    a.kind === b.kind &&
    a.playing === b.playing &&
    a.started === b.started &&
    a.fileName === b.fileName &&
    a.error === b.error &&
    a.loop === b.loop &&
    Math.abs(a.duration - b.duration) < 0.05 &&
    Math.abs(a.currentTime - b.currentTime) < 0.25
  );
}

export const ANALYSER_BANDS = BANDS;
export const ANALYSER_WAVE = WAVE;
