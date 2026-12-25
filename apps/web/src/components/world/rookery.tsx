"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Activity,
  ArrowLeft,
  AudioLines,
  CircleDot,
  Compass,
  Film,
  Loader2,
  Moon,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { CopyButton } from "@/components/ui/copy-button";
import { cn } from "@/lib/utils";
import { RookeryScene, TIMELINE_SECONDS, type Quality } from "./scene";
import type { SceneStats, WorldState } from "./types";

type Selection = { kind: "settlement" | "island"; id: string } | null;

declare global {
  interface Window {
    __rookery?: {
      getStats: () => SceneStats | null;
      select: (id: string | null) => void;
      setTimeline: (t: number | null) => void;
      getState: () => WorldState | null;
      getScene: () => RookeryScene | null;
    };
  }
}

function usd(micros: number): string {
  return `$${(micros / 1_000_000).toFixed(4)}`;
}

function timeAgo(iso: string): string {
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  if (diff < 60_000) return `${Math.max(1, Math.round(diff / 1000))}s ago`;
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)}m ago`;
  return `${Math.round(diff / 3_600_000)}h ago`;
}

export function RookeryWorld() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<RookeryScene | null>(null);
  const stateRef = useRef<WorldState | null>(null);
  const audioRef = useRef<{ context: AudioContext; gain: GainNode; source: AudioBufferSourceNode; lfo: OscillatorNode } | null>(null);
  const timelineRef = useRef(0);
  const recordingMetaRef = useRef<{ recorder: MediaRecorder; chunks: Blob[]; format: "16:9" | "9:16"; finish: () => void } | null>(null);

  const [state, setState] = useState<WorldState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [overlays, setOverlays] = useState({ lineage: true, flows: true, labels: true });
  const [quality, setQuality] = useState<Quality>("high");
  const [night, setNight] = useState(false);
  const [autoDay, setAutoDay] = useState(true);
  const [sound, setSound] = useState(false);
  const [query, setQuery] = useState("");
  const [stats, setStats] = useState<SceneStats | null>(null);
  const [cinematic, setCinematic] = useState(false);
  const [cinemaProgress, setCinemaProgress] = useState(0);
  const [cinemaStage, setCinemaStage] = useState("open water");
  const [recordingFormat, setRecordingFormat] = useState<"16:9" | "9:16" | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [webglError, setWebglError] = useState(false);
  const reduce = useReducedMotion();

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/world/state", { cache: "no-store" });
      if (!response.ok) throw new Error(`could not load world state (${response.status})`);
      const next = (await response.json()) as WorldState;
      stateRef.current = next;
      setState(next);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "could not load world state");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") void refresh();
    }, 20_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const settlementsById = useMemo(() => new Map((state?.world.settlements ?? []).map((item) => [item.id, item])), [state]);
  const islandById = useMemo(() => new Map((state?.world.islands ?? []).map((item) => [item.id, item])), [state]);
  // structural signature: the 3D scene is only rebuilt when islands or settlements change,
  // so periodic state refreshes update the inspector/activity without resetting the camera.
  const structureKey = useMemo(
    () =>
      !state
        ? ""
        : `${state.world.islands.map((item) => `${item.id}:${item.seed}:${item.models.length}:${item.agents.length}`).join("|")}#${state.world.settlements.map((item) => item.id).join(",")}`,
    [state],
  );

  // create / recreate the scene when the world structure changes
  useEffect(() => {
    const currentState = stateRef.current;
    if (!currentState || !canvasRef.current || currentState.world.islands.length === 0) return;
    let scene: RookeryScene | null = null;
    try {
      scene = new RookeryScene(canvasRef.current, currentState, {
        onSelect: (next) => {
          setSelection(next);
          if (next?.kind === "settlement") {
            sceneRef.current?.setSelection(next.id);
            sceneRef.current?.flyToSettlement(next.id);
          } else if (next?.kind === "island") {
            sceneRef.current?.setSelection(null);
            sceneRef.current?.flyToSettlement(next.id);
          }
        },
        onStats: (next) => setStats(next),
        onTimeline: (progress, stage) => {
          setCinemaProgress(progress);
          setCinemaStage(stage);
          if (recordingMetaRef.current && progress >= 0.999) recordingMetaRef.current.finish();
        },
      });
      sceneRef.current = scene;
      scene.setOverlays(overlays);
      scene.setQuality(quality);
      scene.setAutoDaylight(true);
      window.__rookery = {
        getStats: () => sceneRef.current?.getStats() ?? null,
        select: (id) => {
          if (!id) {
            setSelection(null);
            sceneRef.current?.setSelection(null);
            return;
          }
          setSelection({ kind: "settlement", id });
          sceneRef.current?.setSelection(id);
          sceneRef.current?.flyToSettlement(id);
        },
        setTimeline: (t) => {
          timelineRef.current = t ?? 0;
          sceneRef.current?.setTimeline(t, { recording: false });
          if (t !== null) {
            setCinematic(true);
            setRecordingFormat(null);
          }
        },
        getState: () => stateRef.current,
        getScene: () => sceneRef.current,
      };
    } catch (cause) {
      setWebglError(true);
      setError(cause instanceof Error ? cause.message : "WebGL is not available");
    }
    const onResize = () => sceneRef.current?.resize();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      scene?.dispose();
      sceneRef.current = null;
      window.__rookery = undefined;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structureKey]);

  useEffect(() => {
    sceneRef.current?.setOverlays(overlays);
  }, [overlays]);

  useEffect(() => {
    sceneRef.current?.setQuality(quality);
  }, [quality]);

  // preview playback (not recording) for cinematic mode
  useEffect(() => {
    if (!cinematic || recordingFormat) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      timelineRef.current = Math.min(TIMELINE_SECONDS, timelineRef.current + dt);
      sceneRef.current?.setTimeline(timelineRef.current, { recording: false });
      if (timelineRef.current < TIMELINE_SECONDS) raf = requestAnimationFrame(tick);
      else recordingMetaRef.current?.finish();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [cinematic, recordingFormat]);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        try {
          audioRef.current.source.stop();
          audioRef.current.lfo.stop();
          void audioRef.current.context.close();
        } catch {
          // ignore
        }
        audioRef.current = null;
      }
    };
  }, []);

  // escape closes the inspector first, then exits cinematic mode
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (selection) {
        setSelection(null);
        sceneRef.current?.setSelection(null);
        return;
      }
      if (cinematic) exitCinematic();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection, cinematic]);

  function toggleSound() {
    if (audioRef.current) {
      try {
        audioRef.current.source.stop();
        audioRef.current.lfo.stop();
        void audioRef.current.context.close();
      } catch {
        // ignore
      }
      audioRef.current = null;
      setSound(false);
      return;
    }
    try {
      const AudioCtor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) throw new Error("no audio context");
      const context = new AudioCtor();
      const length = context.sampleRate * 3;
      const buffer = context.createBuffer(1, length, context.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let index = 0; index < length; index += 1) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        data[index] = last * 3.2;
      }
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const filter = context.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 520;
      const gain = context.createGain();
      gain.gain.value = 0.035;
      const lfo = context.createOscillator();
      lfo.frequency.value = 0.11;
      const lfoGain = context.createGain();
      lfoGain.gain.value = 0.016;
      lfo.connect(lfoGain).connect(gain.gain);
      source.connect(filter).connect(gain).connect(context.destination);
      source.start();
      lfo.start();
      audioRef.current = { context, gain, source, lfo };
      setSound(true);
    } catch {
      showToast("ambient audio is not available in this browser");
    }
  }

  function showToast(message: string) {
    setToast(message);
    setTimeout(() => setToast((current) => (current === message ? null : current)), 4000);
  }

  async function act(url: string, body: Record<string, unknown>, pending: string): Promise<unknown> {
    setBusy(pending);
    setError(null);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !payload || payload.ok === false) throw new Error(payload?.error ?? `request failed (${response.status})`);
      await refresh();
      return payload;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "request failed");
      throw cause;
    } finally {
      setBusy(null);
    }
  }

  async function runDemo() {
    setBusy("demo");
    setError(null);
    try {
      const response = await fetch("/api/network/demo", { method: "POST" });
      const payload = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!response.ok || !payload?.ok) throw new Error(payload?.error ?? "demo failed");
      await refresh();
      setSelection(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "demo failed");
    } finally {
      setBusy(null);
    }
  }

  function exitCinematic() {
    if (recordingMetaRef.current) recordingMetaRef.current.finish();
    sceneRef.current?.setTimeline(null, { recording: false });
    setCinematic(false);
    setRecordingFormat(null);
    setCinemaProgress(0);
    timelineRef.current = 0;
  }

  function playCinematic() {
    timelineRef.current = 0;
    setCinematic(true);
    setCinemaProgress(0);
    setSelection(null);
    sceneRef.current?.setTimeline(0, { recording: false });
  }

  async function recordCinematic(format: "16:9" | "9:16") {
    const scene = sceneRef.current;
    const canvas = canvasRef.current;
    if (!scene || !canvas) return;
    exitCinematic();
    await new Promise((resolve) => setTimeout(resolve, 120));
    const width = format === "16:9" ? 1280 : 720;
    const height = format === "16:9" ? 720 : 1280;
    scene.setRecordingSize(width, height);
    timelineRef.current = 0;
    setCinematic(true);
    setRecordingFormat(format);
    setCinemaProgress(0);
    scene.setTimeline(0, { recording: true });

    try {
      const stream = (canvas as HTMLCanvasElement & { captureStream?: (fps: number) => MediaStream }).captureStream?.(30);
      if (!stream || typeof MediaRecorder === "undefined") throw new Error("this browser cannot record the canvas (MediaRecorder missing)");
      const mime = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 8_000_000 } : undefined);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        try {
          recorder.stop();
        } catch {
          // ignore
        }
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: "video/webm" });
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = `rookery-cinematic-${format.replace(":", "x")}.webm`;
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
          recordingMetaRef.current = null;
          scene.setTimeline(null, { recording: false });
          scene.clearRecordingSize();
          setRecordingFormat(null);
          setCinematic(false);
          showToast(`recorded ${format} webm (${(blob.size / 1_048_576).toFixed(1)} MB) — deterministic ${TIMELINE_SECONDS}s timeline`);
        };
      };
      recordingMetaRef.current = { recorder, chunks, format, finish };
      recorder.start(250);
    } catch (cause) {
      scene.setTimeline(null, { recording: false });
      scene.clearRecordingSize();
      setRecordingFormat(null);
      setCinematic(false);
      showToast(cause instanceof Error ? cause.message : "recording is not available");
    }
  }

  function cycleDaylight() {
    const scene = sceneRef.current;
    if (!scene) return;
    if (autoDay) {
      setAutoDay(false);
      setNight(true);
      scene.setAutoDaylight(false);
      scene.setDayPhase(0.74);
    } else if (night) {
      setNight(false);
      setAutoDay(true);
      scene.setAutoDaylight(true);
    } else {
      setNight(true);
      scene.setDayPhase(0.74);
    }
  }

  function searchSubmit(event: React.FormEvent) {
    event.preventDefault();
    const needle = query.trim().toLowerCase();
    if (!needle) return;
    const match = (state?.world.settlements ?? []).find(
      (item) => item.name.toLowerCase().includes(needle) || item.id.toLowerCase().includes(needle) || (item.modelKey ?? "").toLowerCase().includes(needle),
    );
    if (!match) {
      showToast(`no settlement matches "${query.trim()}"`);
      return;
    }
    setSelection({ kind: "settlement", id: match.id });
    sceneRef.current?.setSelection(match.id);
    sceneRef.current?.flyToSettlement(match.id);
  }

  const empty = state !== null && (state.world.islands.length === 0 || state.world.settlements.length === 0);

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-[#060912] text-foreground">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full cursor-grab touch-none active:cursor-grabbing" aria-label="Rookery 3D map of the Mindit network" />

      {/* initial loading state */}
      <AnimatePresence>
        {loading && !state && (
          <motion.div
            key="loading"
            initial={reduce ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.4, ease: "easeOut" } }}
            className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-4 bg-[#060912]/90 backdrop-blur-sm"
          >
            <div className="relative flex size-16 items-center justify-center">
              <span className="absolute inset-0 animate-spin-slow rounded-full border border-dashed border-brand/30" />
              <span className="absolute inset-2 rounded-full border border-brand/15" />
              <Sparkles className="size-5 animate-pulse-soft text-brand" />
            </div>
            <div className="text-center">
              <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-brand-soft/80">
                charting the archipelago
              </p>
              <p className="mt-1.5 text-[11px] text-muted-foreground/60">
                reading real network state…
              </p>
            </div>
            <div className="h-0.5 w-36 overflow-hidden rounded-full bg-white/[0.06]">
              <div className="h-full w-1/3 animate-loading-bar rounded-full bg-gradient-to-r from-transparent via-brand to-transparent" />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* header */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-3 p-4 sm:p-5">
        <div className="pointer-events-auto flex items-center gap-2.5 rounded-2xl border border-white/[0.07] bg-[#080b14]/70 px-3.5 py-2 backdrop-blur-xl">
          <Link href="/" className="group flex items-center gap-2 text-[15px] font-semibold tracking-tight">
            <Sparkles className="size-3.5 text-brand transition-transform duration-500 group-hover:rotate-12 group-hover:scale-110" />
            mindit<span className="text-brand">.</span>
            <span className="ml-1 font-mono text-[9px] uppercase tracking-[0.22em] text-brand-soft/80">rookery</span>
          </Link>
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5">
          <div className="flex items-center rounded-full border border-white/[0.07] bg-[#080b14]/70 p-0.5 backdrop-blur-xl">
            {(["lineage", "flows", "labels"] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setOverlays((previous) => ({ ...previous, [key]: !previous[key] }))}
                className={cn(
                  "h-7 rounded-full px-2.5 font-mono text-[9.5px] uppercase tracking-wider transition-colors",
                  overlays[key] ? "bg-white/[0.1] text-foreground" : "text-muted-foreground/50 hover:text-foreground",
                )}
              >
                {key}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-full border border-white/[0.07] bg-[#080b14]/70 p-0.5 backdrop-blur-xl">
            <button type="button" onClick={cycleDaylight} aria-label="cycle daylight" className="flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[10px] text-muted-foreground transition-colors hover:text-foreground">
              {autoDay ? <Sun className="size-3.5 text-amber-200/80" /> : night ? <Moon className="size-3.5 text-sky-200/80" /> : <Sun className="size-3.5 text-amber-200/80" />}
              <span className="hidden sm:inline">{autoDay ? "auto" : night ? "night" : "day"}</span>
            </button>
            <select
              value={quality}
              onChange={(event) => setQuality(event.target.value as Quality)}
              aria-label="quality preset"
              className="h-7 cursor-pointer appearance-none rounded-full bg-transparent px-2 text-[10px] text-muted-foreground outline-none transition-colors hover:text-foreground"
            >
              <option value="high" className="bg-[#0b0e18]">high</option>
              <option value="medium" className="bg-[#0b0e18]">medium</option>
              <option value="low" className="bg-[#0b0e18]">low</option>
            </select>
            <button
              type="button"
              onClick={toggleSound}
              aria-label={sound ? "mute ambient sound" : "play ambient sound"}
              className={cn("flex size-7 items-center justify-center rounded-full transition-colors hover:text-foreground", sound ? "text-mint" : "text-muted-foreground/60")}
            >
              {sound ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />}
            </button>
          </div>

          <button
            type="button"
            onClick={() => (cinematic ? exitCinematic() : playCinematic())}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#080b14]/70 px-3 text-[10.5px] text-foreground/85 backdrop-blur-xl transition-colors hover:border-brand/30 hover:bg-brand/10"
          >
            {cinematic ? <X className="size-3.5" /> : <Film className="size-3.5 text-brand" />}
            {cinematic ? "exit" : "cinematic"}
          </button>
          <button
            type="button"
            onClick={() => void refresh()}
            aria-label="refresh state"
            className="flex size-8 items-center justify-center rounded-full border border-white/[0.07] bg-[#080b14]/70 text-muted-foreground backdrop-blur-xl transition-colors hover:text-foreground"
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </button>
        </div>
      </div>

      {/* search + legend */}
      <div className="pointer-events-none absolute left-4 top-20 z-20 flex flex-col gap-2 sm:left-5 sm:top-[76px]">
        <form
          onSubmit={searchSubmit}
          className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-white/[0.07] bg-[#080b14]/70 px-3 py-1.5 backdrop-blur-xl transition-colors focus-within:border-brand/35"
        >
          <Search className="size-3.5 text-muted-foreground/60" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.preventDefault();
                event.stopPropagation();
                setQuery("");
              }
            }}
            placeholder="find an agent, model or island…"
            aria-label="search settlements"
            className="w-52 bg-transparent text-[11.5px] outline-none placeholder:text-muted-foreground/40"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="clear search"
              className="animate-fade-in rounded-full p-0.5 text-muted-foreground/50 transition-colors hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </form>
        {state && !empty && (
          <div className="pointer-events-auto flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-white/[0.06] bg-[#080b14]/60 px-3 py-1.5 font-mono text-[9px] text-muted-foreground/65 backdrop-blur-xl">
            <span className="inline-flex items-center gap-1">
              <span className="relative flex size-1.5">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-mint opacity-50" />
                <span className="relative inline-flex size-1.5 rounded-full bg-mint" />
              </span>
              live
            </span>
            <span className="inline-flex items-center gap-1"><span className="size-1.5 rounded-full bg-amber-300" /> simulated</span>
            <span>{state.world.islands.length} islands · {state.world.settlements.length} settlements · {state.activity.length} events</span>
          </div>
        )}
      </div>

      {/* error / toast */}
      <AnimatePresence>
        {(error || toast) && (
          <motion.div
            key="notice"
            initial={reduce ? false : { opacity: 0, y: -8, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 480, damping: 34 }}
            className="pointer-events-none absolute inset-x-0 top-32 z-30 flex justify-center px-4"
          >
            <div className={cn("pointer-events-auto flex items-center gap-2 rounded-full border px-3.5 py-2 text-[11px] backdrop-blur-xl", error ? "border-red-400/25 bg-red-500/10 text-red-200" : "border-white/[0.09] bg-[#0b0e18]/85 text-muted-foreground")}>
              <CircleDot className="size-3 opacity-70" />
              {error ?? toast}
              <button type="button" onClick={() => { setError(null); setToast(null); }} aria-label="dismiss" className="opacity-70 transition-opacity hover:opacity-100">
                <X className="size-3" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* empty state */}
      {empty && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/30 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-md animate-fade-up rounded-3xl border border-white/[0.08] bg-[#0a0d17]/90 p-7 text-center shadow-2xl">
            <Compass className="mx-auto size-7 text-brand" />
            <h1 className="mt-4 text-xl font-semibold tracking-tight">the archipelago is empty</h1>
            <p className="mt-2 text-[12.5px] leading-5 text-muted-foreground">
              rookery renders real mindit state: model families as islands, model versions and sandbox agents as
              settlements. run the 12-step demo (tiny-lm real training, content-addressed artifacts, contributions,
              simulated accounting, two sandbox agents) to populate the world.
            </p>
            <button
              type="button"
              onClick={() => void runDemo()}
              disabled={busy !== null}
              className="btn-sheen mt-5 inline-flex h-10 items-center gap-2 rounded-full bg-gradient-to-b from-[#9b8dff] to-[#7c5cff] px-5 text-[12px] font-medium text-white shadow-[0_8px_28px_-8px_rgba(124,92,255,0.7)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
            >
              {busy === "demo" ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
              run the demo & settle the islands
            </button>
          </div>
        </div>
      )}

      {webglError && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#060912] p-6 text-center">
          <div className="max-w-sm rounded-2xl border border-white/[0.08] bg-white/[0.02] p-6">
            <h2 className="text-base font-medium">WebGL is unavailable</h2>
            <p className="mt-2 text-[12px] leading-5 text-muted-foreground">
              rookery renders its 3D archipelago with WebGL 2. the rest of mindit works without it:{" "}
              <Link href="/network" className="text-brand-soft underline">open the network lab</Link>.
            </p>
          </div>
        </div>
      )}

      {/* cinematic HUD */}
      {cinematic && (
        <div className="pointer-events-none absolute inset-x-0 bottom-5 z-30 flex justify-center px-4">
          <div className="pointer-events-auto w-full max-w-xl animate-fade-up rounded-2xl border border-white/[0.08] bg-[#080b14]/80 p-3 backdrop-blur-xl">
            <div className="flex items-center gap-3">
              <Film className="size-4 shrink-0 text-brand" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11.5px] text-foreground/85">{cinemaStage}</p>
                <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/[0.08]">
                  <div className="h-full rounded-full bg-gradient-to-r from-brand to-mint transition-[width] duration-100" style={{ width: `${Math.round(cinemaProgress * 100)}%` }} />
                </div>
              </div>
              <span className="shrink-0 font-mono text-[9.5px] text-muted-foreground/55">
                {Math.round(cinemaProgress * TIMELINE_SECONDS)}s / {TIMELINE_SECONDS}s
              </span>
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <span className="mr-auto font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/45">
                {recordingFormat ? `recording ${recordingFormat} webm…` : "preview · deterministic timeline"}
              </span>
              {!recordingFormat && (
                <button type="button" onClick={() => void recordCinematic("16:9")} className="inline-flex h-7 items-center rounded-full border border-white/[0.1] px-2.5 text-[10.5px] text-foreground/80 hover:border-brand/30 hover:text-foreground">
                  record 16:9
                </button>
              )}
              {!recordingFormat && (
                <button type="button" onClick={() => void recordCinematic("9:16")} className="inline-flex h-7 items-center rounded-full border border-white/[0.1] px-2.5 text-[10.5px] text-foreground/80 hover:border-brand/30 hover:text-foreground">
                  record 9:16
                </button>
              )}
              {!recordingFormat && (
                <button type="button" onClick={playCinematic} className="inline-flex h-7 items-center gap-1 rounded-full border border-white/[0.1] px-2.5 text-[10.5px] text-foreground/80 hover:border-brand/30 hover:text-foreground">
                  <Play className="size-3" /> replay
                </button>
              )}
              <button type="button" onClick={exitCinematic} className="inline-flex h-7 items-center gap-1 rounded-full border border-white/[0.1] px-2.5 text-[10.5px] text-foreground/80 hover:border-white/25">
                <X className="size-3" /> exit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* inspector — keyed so switching settlements replays the enter animation */}
      {selection && !cinematic && state && (
        <Inspector
          key={selection.id}
          selection={selection}
          state={state}
          settlementsById={settlementsById}
          islandById={islandById}
          busy={busy}
          onClose={() => {
            setSelection(null);
            sceneRef.current?.setSelection(null);
          }}
          onSelect={(next) => {
            setSelection(next);
            if (next?.kind === "settlement") {
              sceneRef.current?.setSelection(next.id);
              sceneRef.current?.flyToSettlement(next.id);
            } else if (next?.kind === "island") {
              sceneRef.current?.setSelection(null);
              sceneRef.current?.flyToSettlement(next.id);
            }
          }}
          onAgentAction={(body, pending) => void act("/api/network/agents", body, pending).catch(() => undefined)}
          onServe={(body, pending) => void act("/api/network/serve", body, pending).catch(() => undefined)}
        />
      )}

      {/* bottom-left stats / hint */}
      {!cinematic && !empty && (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-10 flex items-end justify-between gap-3 px-4 sm:px-5">
          <div className="pointer-events-auto flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-white/[0.06] bg-[#080b14]/55 px-3 py-1.5 font-mono text-[9px] text-muted-foreground/55 backdrop-blur-xl">
            <span className="hidden items-center gap-1 sm:inline-flex"><Compass className="size-3" /> drag orbit · shift/right-drag pan · scroll zoom · click a settlement</span>
            {stats && (
              <span className="tabular-nums">
                {stats.fps.toFixed(0)} fps · {stats.drawCalls} calls · {stats.triangles.toLocaleString()} tris · {stats.vegetationInstances} plants
              </span>
            )}
          </div>
          {state && (
            <div className="pointer-events-auto hidden items-center gap-2 rounded-full border border-white/[0.06] bg-[#080b14]/55 px-3 py-1.5 font-mono text-[9px] text-muted-foreground/55 backdrop-blur-xl sm:flex">
              <Activity className="size-3 text-mint/80" />
              activity log {state.activityIntegrity?.ok ? "verified" : "unverified"} · {state.activityIntegrity?.events ?? 0} events
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Inspector({
  selection,
  state,
  settlementsById,
  islandById,
  busy,
  onClose,
  onSelect,
  onAgentAction,
  onServe,
}: {
  selection: NonNullable<Selection>;
  state: WorldState;
  settlementsById: Map<string, WorldState["world"]["settlements"][number]>;
  islandById: Map<string, WorldState["world"]["islands"][number]>;
  busy: string | null;
  onClose: () => void;
  onSelect: (next: Selection) => void;
  onAgentAction: (body: Record<string, unknown>, pending: string) => void;
  onServe: (body: Record<string, unknown>, pending: string) => void;
}) {
  const settlement = selection.kind === "settlement" ? settlementsById.get(selection.id) : undefined;
  const island = selection.kind === "island" ? islandById.get(selection.id) : settlement ? islandById.get(settlement.islandId) : undefined;
  const reduce = useReducedMotion();
  const [taskTitle, setTaskTitle] = useState("summarise the latest dataset v2 changes");
  const [taskKind, setTaskKind] = useState<"inference" | "maintenance" | "contribution">("inference");

  const agent = settlement?.kind === "agent" ? state.agents.find((item) => item.id === settlement.refId) : undefined;
  const model = settlement?.kind === "model" ? state.models.find((item) => item.key === settlement.refId) : undefined;
  const server = model ? state.servers.find((item) => item.modelKey === model.key) : undefined;
  const tasks = agent ? state.agentTasks.filter((task) => task.agentId === agent.id).slice(0, 4) : [];
  const events = state.activity
    .filter((event) => {
      if (settlement?.kind === "agent") return event.actor.id === settlement.refId || event.data?.agentId === settlement.refId;
      if (settlement?.kind === "model") return event.target?.id === settlement.refId || event.data?.modelKey === settlement.refId;
      if (selection.kind === "island") {
        const islandData = islandById.get(selection.id);
        return Boolean(islandData && (islandData.models.some((key) => event.target?.id === key || event.data?.modelKey === key) || islandData.agents.includes(event.actor.id)));
      }
      return false;
    })
    .slice(0, 6);

  return (
    <motion.aside
      initial={reduce ? false : { opacity: 0, x: 26, scale: 0.985 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 460, damping: 40 }}
      className="absolute right-3 top-16 z-30 flex max-h-[calc(100dvh-90px)] w-[min(360px,calc(100vw-24px))] flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#080b14]/95 shadow-[0_30px_90px_-30px_rgba(0,0,0,1)] backdrop-blur-xl sm:right-5 sm:top-20"
    >
      <div className="flex items-start gap-2 border-b border-white/[0.06] px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[9px] uppercase tracking-[0.2em] text-brand-soft/70">
            {settlement ? (settlement.kind === "agent" ? `agent settlement${settlement.simulated ? " · sandbox" : ""}` : `model settlement · ${settlement.modelKind}`) : "island"}
          </p>
          <h2 className="mt-0.5 truncate text-[15px] font-semibold tracking-tight">{settlement?.name ?? island?.name ?? selection.id}</h2>
          <p className="truncate font-mono text-[9.5px] text-muted-foreground/45">{selection.id}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="close inspector (esc)" title="close (esc)" className="rounded-full p-1.5 text-muted-foreground transition-all hover:bg-white/[0.06] hover:text-foreground active:scale-90">
          <X className="size-3.5" />
        </button>
      </div>

      <div key={selection.id} className="scrollbar-thin min-h-0 flex-1 animate-fade-in space-y-4 overflow-y-auto p-4 text-[11.5px]">
        {/* island */}
        {island && (
          <section>
            <SectionTitle>island · {island.kind}</SectionTitle>
            <p className="text-muted-foreground/70">
              seed {island.seed} · {island.models.length} model versions · {island.agents.length} agents
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[...island.models.map((key) => `model:${key}`), ...island.agents.map((id) => `agent:${id}`)].map((id) => {
                const item = settlementsById.get(id);
                if (!item) return null;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onSelect({ kind: "settlement", id })}
                    className="rounded-full border border-white/[0.08] px-2.5 py-1 text-[10.5px] text-foreground/80 transition-colors hover:border-brand/30 hover:bg-brand/10"
                  >
                    {item.kind === "agent" ? "◇" : "◆"} {item.name}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* agent */}
        {agent && settlement && (
          <>
            <section>
              <SectionTitle>agent identity</SectionTitle>
              <dl className="space-y-1.5 text-muted-foreground/75">
                <Row label="role" value={agent.role} />
                <Row label="status" value={<span className={agent.status === "dormant" ? "text-muted-foreground" : agent.status === "running" ? "text-amber-200" : "text-mint"}>{agent.status}</span>} />
                <Row label="owner" value={agent.owner} />
                <Row label="model binding" value={agent.modelKey ?? "unbound"} mono />
                <Row label="budget" value={`${usd(agent.budget.spentMicros)} spent of ${usd(agent.budget.limitMicros)} (sandbox)`} />
                <Row label="tasks" value={`${agent.tasksCompleted} completed · ${agent.tasksFailed} failed`} />
                {state.anchor.enabled &&
                  (() => {
                    const anchorAgent = state.anchor.agents?.find((item) => item.agentId === agent.id);
                    return (
                      <>
                        <Row
                          label="solana policy"
                          value={
                            anchorAgent?.verified && !anchorAgent.error ? (
                              <span className="text-mint">
                                enforced on-chain · {usd(anchorAgent.onchainSpentMicros ?? 0)} spent · {anchorAgent.onchainStatus}
                              </span>
                            ) : anchorAgent?.error ? (
                              <span className="text-red-300/85">{anchorAgent.error}</span>
                            ) : (
                              <span className="text-muted-foreground/55">registering…</span>
                            )
                          }
                        />
                        {anchorAgent?.policyAddress && (
                          <Row
                            label="policy account"
                            value={
                              <span className="inline-flex items-center gap-1 font-mono text-[9.5px] text-muted-foreground/60" title={anchorAgent.policyAddress}>
                                {anchorAgent.policyAddress.slice(0, 8)}…{anchorAgent.policyAddress.slice(-4)}
                                <CopyButton value={anchorAgent.policyAddress} label="agent policy account" toastMessage="agent policy account copied" className="size-4" />
                              </span>
                            }
                          />
                        )}
                      </>
                    );
                  })()}
              </dl>
            </section>

            <section>
              <SectionTitle>run a bounded sandbox task</SectionTitle>
              <div className="flex gap-1.5">
                <select value={taskKind} onChange={(event) => setTaskKind(event.target.value as typeof taskKind)} className="h-8 rounded-lg border border-white/[0.08] bg-black/30 px-2 text-[11px] outline-none">
                  <option value="inference" className="bg-[#0b0e18]">inference</option>
                  <option value="maintenance" className="bg-[#0b0e18]">maintenance</option>
                  <option value="contribution" className="bg-[#0b0e18]">contribution</option>
                </select>
                <input value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)} className="h-8 min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-black/30 px-2.5 text-[11px] outline-none focus:border-brand/40" />
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={busy !== null || agent.status === "dormant"}
                  onClick={() => onAgentAction({ action: "task", agentId: agent.id, kind: taskKind, title: taskTitle }, "task")}
                  className="inline-flex h-7 items-center gap-1 rounded-full border border-brand/30 bg-brand/10 px-3 text-[10.5px] text-brand-soft hover:bg-brand/20 disabled:opacity-40"
                >
                  {busy === "task" ? <Loader2 className="size-3 animate-spin" /> : <Play className="size-3" />} run task
                </button>
                {agent.status === "dormant" ? (
                  <button type="button" disabled={busy !== null} onClick={() => onAgentAction({ action: "reactivate", agentId: agent.id }, "wake")} className="h-7 rounded-full border border-white/[0.1] px-3 text-[10.5px] text-muted-foreground hover:text-foreground">
                    reactivate
                  </button>
                ) : (
                  <button type="button" disabled={busy !== null} onClick={() => onAgentAction({ action: "dormant", agentId: agent.id, reason: "laid off by operator" }, "sleep")} className="h-7 rounded-full border border-white/[0.1] px-3 text-[10.5px] text-muted-foreground hover:text-foreground">
                    go dormant
                  </button>
                )}
              </div>
              <p className="mt-2 text-[10.5px] leading-4 text-amber-200/60">simulated activity: tasks debit the sandbox budget through the ledger; no real compute or funds are spent.</p>
            </section>

            {tasks.length > 0 && (
              <section>
                <SectionTitle>recent tasks</SectionTitle>
                <ul className="space-y-1.5">
                  {tasks.map((task) => (
                    <li key={task.id} className="rounded-lg border border-white/[0.05] bg-black/20 px-2.5 py-2">
                      <div className="flex items-center gap-1.5">
                        <span className={cn("rounded-full border px-1.5 py-px font-mono text-[8.5px] uppercase tracking-wider", task.status === "completed" ? "border-mint/25 text-mint" : "border-red-400/25 text-red-300")}>{task.status}</span>
                        <span className="font-mono text-[9px] uppercase tracking-wider text-muted-foreground/45">{task.kind}</span>
                        <span className="ml-auto font-mono text-[9px] text-muted-foreground/40">{timeAgo(task.createdAt)}</span>
                      </div>
                      <p className="mt-1 truncate text-[11px] text-foreground/80">{task.title}</p>
                      <p className="mt-0.5 line-clamp-2 text-[10.5px] text-muted-foreground/60">{task.error ?? task.result}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        {/* model */}
        {model && settlement && (
          <>
            <section>
              <SectionTitle>model version</SectionTitle>
              <dl className="space-y-1.5 text-muted-foreground/75">
                <Row label="kind" value={model.kind} />
                <Row label="family" value={model.family} />
                <Row label="license" value={model.license} />
                <Row label="architecture" value={`${model.architecture.type} · ${model.architecture.parameters.toLocaleString()} params`} />
                <Row label="owner" value={model.owner} />
                <Row label="verification" value={<span className={model.verification.status === "verified" ? "text-mint" : "text-amber-200"}>{model.verification.status}{state.anchor.enabled && state.anchor.mirror.some((item) => item.modelKey === model.key && item.verified) ? " · anchor attested" : ""}</span>} />
                {state.anchor.enabled &&
                  (() => {
                    const mirror = state.anchor.mirror.find((item) => item.modelKey === model.key);
                    if (!mirror) return null;
                    return (
                      <Row
                        label="solana account"
                        value={
                          <span className="inline-flex items-center gap-1 font-mono text-[9.5px] text-muted-foreground/60" title={mirror.modelAddress}>
                            {mirror.modelAddress.slice(0, 8)}…{mirror.modelAddress.slice(-4)}
                            <CopyButton value={mirror.modelAddress} label="model account" toastMessage="model account copied" className="size-4" />
                          </span>
                        }
                      />
                    );
                  })()}
                {model.hub && <Row label="hugging face" value={<a className="text-sky-200/90 underline-offset-2 hover:underline" href={model.hub.url} target="_blank" rel="noreferrer">huggingface.co/{model.hub.repoId}</a>} />}
                <Row label="artifacts" value={`${model.artifactCids.length} content-addressed`} />
                {model.parentKey && (
                  <Row
                    label="parent"
                    value={<button type="button" className="text-brand-soft underline-offset-2 hover:underline" onClick={() => onSelect({ kind: "settlement", id: `model:${model.parentKey}` })}>{model.parentKey}</button>}
                    mono
                  />
                )}
                <Row label="training" value={model.simulatedTraining ? "simulated run" : model.kind === "base" ? "base reference" : "real local run"} />
              </dl>
            </section>

            {model.evaluation && (
              <section>
                <SectionTitle>evaluation · {model.evaluation.simulated ? "simulated metrics" : "held-out loss"}</SectionTitle>
                <div className="grid grid-cols-2 gap-2">
                  <Metric label="before" value={model.evaluation.before.loss} />
                  <Metric label="after" value={model.evaluation.after.loss} tone={model.evaluation.improved ? "text-mint" : "text-amber-200"} />
                </div>
              </section>
            )}

            <section>
              <SectionTitle>inference</SectionTitle>
              <p className="text-muted-foreground/70">
                {server?.status === "running"
                  ? "served locally through python/lora_server.py — pick it in /chat as “LoRA (local)”. creator share 20% of each attributed charge."
                  : model.adapterCid
                    ? "adapter is stored and verified. start its local inference server to chat with it and attribute usage to this model."
                    : "base reference — not servable locally through an adapter."}
              </p>
              {model.adapterCid && model.baseModel && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => onServe({ action: server?.status === "running" ? "stop" : "start", modelKey: model.key }, "serve")}
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[10.5px] transition-colors disabled:opacity-40",
                      server?.status === "running" ? "border-mint/30 bg-mint/10 text-mint" : "border-brand/30 bg-brand/10 text-brand-soft hover:bg-brand/20",
                    )}
                  >
                    {busy === "serve" ? <Loader2 className="size-3 animate-spin" /> : <AudioLines className="size-3" />}
                    {server?.status === "running" ? "stop server" : "serve for chat"}
                  </button>
                  {server?.status === "running" && (
                    <Link href="/chat" className="text-[10.5px] text-mint/85 underline-offset-2 hover:underline">open /chat →</Link>
                  )}
                </div>
              )}
              {server?.status === "failed" && server.lastError && <p className="mt-2 text-[10.5px] text-red-300/80">{server.lastError}</p>}
            </section>
          </>
        )}

        {/* activity */}
        <section>
          <SectionTitle>activity</SectionTitle>
          {events.length === 0 && <p className="text-muted-foreground/55">no recorded events yet.</p>}
          <ul className="space-y-1.5">
            {events.map((event) => (
              <li key={event.id} className="rounded-lg border border-white/[0.05] bg-black/20 px-2.5 py-2">
                <div className="flex items-center gap-1.5">
                  <span className={cn("rounded-full border px-1.5 py-px font-mono text-[8.5px] uppercase tracking-wider", event.origin === "simulated" ? "border-amber-300/25 text-amber-200/80" : "border-mint/25 text-mint")}>{event.origin}</span>
                  <span className="font-mono text-[9px] text-muted-foreground/40">{timeAgo(event.ts)}</span>
                </div>
                <p className="mt-1 text-[11px] leading-4 text-foreground/80">{event.summary}</p>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </motion.aside>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <p className="mb-2 font-mono text-[9px] uppercase tracking-[0.18em] text-muted-foreground/45">{children}</p>;
}

function Row({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-white/[0.04] pb-1.5 last:border-0">
      <dt className="shrink-0 font-mono text-[9px] uppercase tracking-[0.14em] text-muted-foreground/40">{label}</dt>
      <dd className={cn("min-w-0 truncate text-right text-[11px] text-foreground/80", mono && "font-mono text-[10px]")}>{value}</dd>
    </div>
  );
}

function Metric({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-xl border border-white/[0.06] bg-black/20 p-3">
      <p className="font-mono text-[9px] uppercase tracking-[0.16em] text-muted-foreground/45">{label}</p>
      <p className={cn("mt-1 font-mono text-xl text-foreground/90", tone)}>{value}</p>
    </div>
  );
}

