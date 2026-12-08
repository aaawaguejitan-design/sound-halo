import { useEffect, useRef, useState, type ChangeEvent } from "react";
import * as Slider from "@radix-ui/react-slider";
import {
  ChevronDown,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Repeat,
  Upload,
  Volume2,
  VolumeX,
  type LucideIcon,
} from "lucide-react";
import {
  AudioEngine,
  INITIAL_SNAPSHOT,
  type EngineSnapshot,
  type SourceKind,
} from "@/lib/visualizer/audio-engine";
import { createRenderer } from "@/lib/visualizer/render";
import { MODES, THEMES, themeById, type Theme, type VizMode } from "@/lib/visualizer/themes";

const STORAGE_KEY = "aura-viz-prefs";

function cn(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function IconSwap({ on, OnIcon, OffIcon }: { on: boolean; OnIcon: LucideIcon; OffIcon: LucideIcon }) {
  const base =
    "col-start-1 row-start-1 size-5 transition-[opacity,filter,scale] duration-300 ease-[cubic-bezier(0.2,0,0,1)]";
  return (
    <span className="relative grid size-5 place-items-center">
      <OnIcon
        aria-hidden
        strokeWidth={2.2}
        className={cn(base, on ? "scale-100 opacity-100 blur-none" : "scale-[0.25] opacity-0 blur-[4px]")}
      />
      <OffIcon
        aria-hidden
        strokeWidth={2.2}
        className={cn(base, on ? "scale-[0.25] opacity-0 blur-[4px]" : "scale-100 opacity-100 blur-none")}
      />
    </span>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("flex max-w-full flex-wrap rounded-full bg-fg/10 p-1", className)}
    >
      {options.map((option) => {
        const active = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.id)}
            className={cn(
              "h-11 rounded-full px-3 text-sm font-medium transition-colors duration-200 active:scale-[0.96]",
              active ? "bg-fg text-bg" : "text-muted hover:text-fg",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function LabeledSlider({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  display: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex min-w-0 flex-1 items-center gap-3">
      <span className="w-12 shrink-0 text-sm text-muted">{label}</span>
      <Slider.Root
        className="relative flex h-11 min-w-24 flex-1 touch-none items-center select-none"
        min={min}
        max={max}
        step={step}
        value={[value]}
        onValueChange={([next]) => onChange(next ?? value)}
        aria-label={label}
      >
        <Slider.Track className="relative h-1 grow rounded-full bg-fg/15">
          <Slider.Range className="absolute h-full rounded-full bg-accent" />
        </Slider.Track>
        <Slider.Thumb className="block size-5 cursor-grab rounded-full border border-line bg-fg shadow-md" />
      </Slider.Root>
      <span className="w-10 shrink-0 text-right text-sm text-fg tabular-nums">{display}</span>
    </label>
  );
}

function sourceOptions(hasFile: boolean): { id: SourceKind; label: string }[] {
  return [
    { id: "demo", label: "演示" },
    { id: "mic", label: "麦克风" },
    { id: "file", label: hasFile ? "音轨" : "上传" },
  ];
}

function statusLine(snap: EngineSnapshot, mode: VizMode) {
  const modeLabel = MODES.find((item) => item.id === mode)?.label ?? "";
  if (!snap.started || snap.kind === "idle") return `等待开始 · ${modeLabel}`;
  if (snap.kind === "mic") return snap.playing ? `麦克风 · ${modeLabel}` : `麦克风已停止 · ${modeLabel}`;
  if (snap.kind === "file") return `${snap.fileName ?? "音轨"} · ${modeLabel}`;
  return snap.playing ? `演示 · ${modeLabel}` : `演示已暂停 · ${modeLabel}`;
}

export function VisualizerApp() {
  const shellRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<AudioEngine | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const modeRef = useRef<VizMode>("bars");
  const themeRef = useRef<Theme>(THEMES[0]);
  const sensRef = useRef(1.15);
  const reducedRef = useRef(false);
  const volumeRef = useRef(0.7);
  const startedRef = useRef(false);
  const openRef = useRef(true);
  const hideTimer = useRef<number | null>(null);
  const suppressUntil = useRef(0);
  const fsToggleRef = useRef<() => void>(() => {});

  const [snap, setSnap] = useState<EngineSnapshot>(INITIAL_SNAPSHOT);
  const [mode, setMode] = useState<VizMode>("bars");
  const [themeId, setThemeId] = useState(THEMES[0].id);
  const [sensitivity, setSensitivity] = useState(1.15);
  const [volume, setVolume] = useState(0.7);
  const [muted, setMuted] = useState(false);
  const [loop, setLoop] = useState(true);
  const [open, setOpen] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);

  const theme = themeById(themeId);
  modeRef.current = mode;
  themeRef.current = theme;
  sensRef.current = sensitivity;
  volumeRef.current = muted ? 0 : volume;
  startedRef.current = snap.started;
  openRef.current = open;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = createRenderer();
    const engine = new AudioEngine();
    engineRef.current = engine;
    engine.setVolume(volumeRef.current);
    engine.setLoop(true);
    let alive = true;
    const unsub = engine.subscribe((next) => {
      if (alive) setSnap(next);
    });
    let raf = 0;
    const loopFrame = (now: number) => {
      renderer.frame({
        canvas,
        engine,
        mode: modeRef.current,
        theme: themeRef.current,
        sensitivity: sensRef.current,
        reducedMotion: reducedRef.current,
        now,
      });
      raf = requestAnimationFrame(loopFrame);
    };
    raf = requestAnimationFrame(loopFrame);
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      unsub();
      engine.dispose();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setVolume(muted ? 0 : volume);
  }, [muted, volume]);

  useEffect(() => {
    engineRef.current?.setLoop(loop);
  }, [loop]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const prefs = JSON.parse(raw) as Partial<{
          mode: VizMode;
          themeId: string;
          sensitivity: number;
          volume: number;
          loop: boolean;
        }>;
        if (prefs.mode === "bars" || prefs.mode === "ring" || prefs.mode === "wave") setMode(prefs.mode);
        if (typeof prefs.themeId === "string" && THEMES.some((item) => item.id === prefs.themeId)) {
          setThemeId(prefs.themeId);
        }
        if (typeof prefs.sensitivity === "number") {
          setSensitivity(Math.min(2.2, Math.max(0.5, prefs.sensitivity)));
        }
        if (typeof prefs.volume === "number") setVolume(Math.min(1, Math.max(0, prefs.volume)));
        if (typeof prefs.loop === "boolean") setLoop(prefs.loop);
      }
    } catch {
      /* ignore broken prefs */
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ mode, themeId, sensitivity, volume, loop }),
    );
  }, [hydrated, mode, themeId, sensitivity, volume, loop]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const apply = () => {
      reducedRef.current = media.matches;
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    const fine = window.matchMedia("(pointer: fine)").matches;
    const reveal = () => {
      if (performance.now() < suppressUntil.current) return;
      if (!startedRef.current) {
        if (!openRef.current) {
          openRef.current = true;
          setOpen(true);
        }
        return;
      }
      if (!openRef.current) {
        openRef.current = true;
        setOpen(true);
      }
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      if (!fine) return;
      hideTimer.current = window.setTimeout(() => {
        openRef.current = false;
        setOpen(false);
      }, 4200);
    };
    reveal();
    window.addEventListener("pointerdown", reveal);
    window.addEventListener("pointermove", reveal);
    window.addEventListener("keydown", reveal);
    return () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      window.removeEventListener("pointerdown", reveal);
      window.removeEventListener("pointermove", reveal);
      window.removeEventListener("keydown", reveal);
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("button, input, textarea, a, [role='slider']")) return;
      if (event.code === "Space") {
        event.preventDefault();
        void engineRef.current?.toggle();
      } else if ((event.key === "f" || event.key === "F") && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        fsToggleRef.current();
      } else if (event.key === "m" || event.key === "M") {
        setMuted((value) => !value);
      } else if (event.key === "1") setMode("bars");
      else if (event.key === "2") setMode("ring");
      else if (event.key === "3") setMode("wave");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === shellRef.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(id);
  }, [notice]);

  async function toggleFullscreen() {
    const shell = shellRef.current;
    if (!shell) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await shell.requestFullscreen();
    } catch {
      setNotice("当前环境无法进入全屏。");
    }
  }
  fsToggleRef.current = () => {
    void toggleFullscreen();
  };

  function hideControls() {
    suppressUntil.current = performance.now() + 700;
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    openRef.current = false;
    setOpen(false);
  }

  async function chooseSource(next: SourceKind) {
    const engine = engineRef.current;
    if (!engine) return;
    if (next === "demo") await engine.useDemo();
    else if (next === "mic") await engine.useMic();
    else if (!snap.fileName) fileRef.current?.click();
    else await engine.resumeFile();
  }

  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    await engineRef.current?.loadFile(file);
  }

  const message = snap.error ?? notice;
  const showSeek = snap.kind === "file" && snap.duration > 0;

  return (
    <div ref={shellRef} className="relative h-dvh w-full overflow-hidden bg-bg text-fg select-none">
      <canvas
        ref={canvasRef}
        className="absolute inset-0 z-0 h-full w-full"
        aria-label="音乐可视化画面"
        role="img"
      />
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-28 bg-gradient-to-b from-bg/80 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-72 bg-gradient-to-t from-bg via-bg/80 to-transparent" />

      <header
        className={cn(
          "dock-motion absolute top-4 right-3 left-4 z-20 flex items-start justify-between gap-3 transition-opacity duration-300 sm:top-6 sm:right-6 sm:left-6",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-fg sm:text-3xl">声晕</h1>
          <p className="mt-1 flex items-center gap-2 text-sm text-muted">
            <span className={cn("size-1.5 shrink-0 rounded-full", snap.playing ? "bg-accent" : "bg-line")} />
            <span className="truncate">{statusLine(snap, mode)}</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            aria-label="隐藏控件"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={hideControls}
            className="flex size-11 items-center justify-center rounded-full text-muted transition-colors duration-200 hover:bg-fg/10 hover:text-fg"
          >
            <ChevronDown className="size-5" aria-hidden />
          </button>
          <button
            type="button"
            aria-label={fullscreen ? "退出全屏" : "全屏"}
            onClick={() => void toggleFullscreen()}
            className="flex size-11 items-center justify-center rounded-full text-muted transition-colors duration-200 hover:bg-fg/10 hover:text-fg"
          >
            <IconSwap on={fullscreen} OnIcon={Minimize2} OffIcon={Maximize2} />
          </button>
        </div>
      </header>

      {!snap.started && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center px-4 pb-48 sm:pb-40">
          <div className="glass-dock pointer-events-auto w-full max-w-md rounded-3xl p-5 sm:p-8">
            <p className="text-sm font-medium text-accent">音乐可视化</p>
            <h2 className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">先听一段演示</h2>
            <p className="mt-2 text-sm leading-6 text-muted">
              也可以改用麦克风，或上传自己的音轨。底部切换条形、环形、波形和配色。
            </p>
            <button
              type="button"
              onClick={() => void engineRef.current?.useDemo()}
              className="mt-4 h-12 w-full rounded-full bg-accent text-base font-medium text-accent-ink transition-transform duration-150 ease-out active:scale-[0.96] sm:mt-6"
            >
              播放演示
            </button>
          </div>
        </div>
      )}

      <div
        className={cn(
          "dock-motion absolute inset-x-0 bottom-0 z-40 px-3 pb-3 transition-[opacity,transform] duration-300 ease-out sm:px-5 sm:pb-5",
          open ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-3 opacity-0",
        )}
      >
        <div className="glass-dock mx-auto flex max-h-[48vh] w-full max-w-3xl flex-col gap-3 overflow-x-hidden overflow-y-auto rounded-3xl p-3 sm:p-4">
          {message && (
            <p role="status" className="px-1 text-sm text-accent">
              {message}
            </p>
          )}

          <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
            <button
              type="button"
              aria-label={snap.playing ? "暂停" : "播放"}
              onClick={() => void engineRef.current?.toggle()}
              className="flex size-12 shrink-0 items-center justify-center rounded-full bg-accent text-accent-ink transition-transform duration-150 ease-out active:scale-[0.96]"
            >
              <IconSwap on={snap.playing} OnIcon={Pause} OffIcon={Play} />
            </button>
            <Segmented
              label="音源"
              value={snap.kind === "idle" ? "demo" : snap.kind}
              options={sourceOptions(Boolean(snap.fileName))}
              onChange={(next) => void chooseSource(next)}
            />
            <button
              type="button"
              aria-label="上传音轨"
              onClick={() => fileRef.current?.click()}
              className={cn(
                "flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors duration-200 hover:bg-fg/10 hover:text-fg",
                !snap.fileName && "hidden",
              )}
            >
              <Upload className="size-5" aria-hidden />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label="画面"
              value={mode}
              options={MODES}
              onChange={setMode}
            />
            <div className="flex flex-wrap items-center" role="group" aria-label="配色">
              {THEMES.map((item) => {
                const active = item.id === themeId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={item.name}
                    aria-label={`配色 ${item.name}`}
                    aria-pressed={active}
                    onClick={() => setThemeId(item.id)}
                    className={cn(
                      "flex size-11 items-center justify-center rounded-full transition-transform duration-150 ease-out active:scale-[0.96]",
                      active && "bg-fg/10",
                    )}
                  >
                    <span
                      className={cn(
                        "size-4 rounded-full",
                        active && "outline-2 outline-offset-2 outline-fg",
                      )}
                      style={{ backgroundColor: `rgb(${item.mid[0]} ${item.mid[1]} ${item.mid[2]})` }}
                    />
                  </button>
                );
              })}
              <span className="pr-2 text-sm text-muted">{theme.name}</span>
            </div>
          </div>

          <div className="grid w-full grid-cols-1 gap-1 sm:grid-cols-2 sm:gap-x-4">
            <LabeledSlider
              label="灵敏度"
              min={0.5}
              max={2.2}
              step={0.01}
              value={sensitivity}
              display={sensitivity.toFixed(1)}
              onChange={setSensitivity}
            />
            {snap.kind === "mic" ? (
              <p className="text-sm leading-6 text-muted">麦克风只驱动画面，不会从扬声器播出。</p>
            ) : (
              <div className="flex min-w-0 items-center gap-1">
                <button
                  type="button"
                  aria-label={muted ? "取消静音" : "静音"}
                  aria-pressed={muted}
                  onClick={() => setMuted((value) => !value)}
                  className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors duration-200 hover:text-fg"
                >
                  <IconSwap on={muted} OnIcon={VolumeX} OffIcon={Volume2} />
                </button>
                <LabeledSlider
                  label="音量"
                  min={0}
                  max={1}
                  step={0.01}
                  value={volume}
                  display={muted ? "静音" : `${Math.round(volume * 100)}`}
                  onChange={(next) => {
                    setVolume(next);
                    if (next > 0) setMuted(false);
                  }}
                />
              </div>
            )}
            {snap.kind === "file" && (
              <button
                type="button"
                aria-label={loop ? "关闭循环" : "循环播放"}
                aria-pressed={loop}
                onClick={() => setLoop((value) => !value)}
                className={cn(
                  "flex size-11 items-center justify-center rounded-full transition-colors duration-200",
                  loop ? "text-accent" : "text-muted hover:text-fg",
                )}
              >
                <Repeat className="size-5" aria-hidden />
              </button>
            )}
          </div>

          {showSeek && (
            <div className="flex items-center gap-3 px-1">
              <span className="w-10 text-sm text-muted tabular-nums">{formatTime(snap.currentTime)}</span>
              <Slider.Root
                className="relative flex h-11 min-w-0 flex-1 touch-none items-center select-none"
                min={0}
                max={snap.duration}
                step={0.01}
                value={[Math.min(snap.currentTime, snap.duration)]}
                onValueChange={([next]) => engineRef.current?.seek(next ?? 0)}
                aria-label="播放进度"
              >
                <Slider.Track className="relative h-1 grow rounded-full bg-fg/15">
                  <Slider.Range className="absolute h-full rounded-full bg-accent" />
                </Slider.Track>
                <Slider.Thumb className="block size-5 cursor-grab rounded-full border border-line bg-fg shadow-md" />
              </Slider.Root>
              <span className="w-10 text-right text-sm text-muted tabular-nums">
                {formatTime(snap.duration)}
              </span>
            </div>
          )}
        </div>
      </div>

      {!open && (
        <button
          type="button"
          onClick={() => {
            openRef.current = true;
            setOpen(true);
          }}
          className="glass-dock absolute bottom-4 left-1/2 z-40 flex h-11 -translate-x-1/2 items-center rounded-full px-4 text-sm text-fg"
        >
          显示控件
        </button>
      )}

      <input
        ref={fileRef}
        type="file"
        accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.webm"
        className="sr-only"
        onChange={(event) => void onFile(event)}
      />
    </div>
  );
}
