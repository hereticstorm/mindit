"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { cn } from "@/lib/utils";

const BAR_COUNT = 56;

function barsFor(seed: string): number[] {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let index = 0; index < BAR_COUNT; index += 1) {
    hash = Math.imul(hash ^ (hash >>> 15), 2246822507) + index;
    const value = ((hash >>> 0) % 1000) / 1000;
    // smooth envelope so the waveform looks like audio, not noise
    const envelope = 0.35 + 0.65 * Math.sin((index / BAR_COUNT) * Math.PI);
    bars.push(Math.max(0.12, value * envelope));
  }
  return bars;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return `${minutes}:${rest.toString().padStart(2, "0")}`;
}

export function AudioPlayer({
  src,
  mimeType,
  voice,
  label,
}: {
  src: string;
  mimeType: string;
  voice?: string;
  label?: string;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const bars = useMemo(() => barsFor(src), [src]);

  useEffect(() => {
    setPlaying(false);
    setCurrent(0);
    setDuration(0);
  }, [src]);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
    };
  }, []);

  async function toggle() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      try {
        await audio.play();
      } catch {
        // autoplay blocked or bad source
      }
    } else {
      audio.pause();
    }
  }

  function seek(event: React.MouseEvent<HTMLDivElement>) {
    const audio = audioRef.current;
    if (!audio || !duration) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    audio.currentTime = ratio * duration;
    setCurrent(audio.currentTime);
  }

  const progress = duration > 0 ? current / duration : 0;

  return (
    <div className="flex w-full max-w-xl items-center gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3 pr-4">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrent(0);
        }}
        onTimeUpdate={(event) => setCurrent(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          const value = event.currentTarget.duration;
          if (Number.isFinite(value)) setDuration(value);
        }}
      />

      <button
        type="button"
        onClick={() => void toggle()}
        aria-label={playing ? "pause" : "play"}
        className="btn-sheen flex size-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#9b8dff] to-[#7c5cff] text-white shadow-[0_8px_24px_-8px_rgba(124,92,255,0.8)] transition-transform hover:scale-105 active:scale-95"
      >
        {playing ? <Pause className="size-4" /> : <Play className="size-4 translate-x-px" />}
      </button>

      <div className="min-w-0 flex-1">
        <div
          role="slider"
          aria-label="seek"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(current)}
          onClick={seek}
          className="flex h-8 cursor-pointer items-center gap-[2px]"
        >
          {bars.map((height, index) => {
            const played = index / BAR_COUNT <= progress;
            return (
              <span
                key={index}
                style={{
                  height: `${Math.round(height * 100)}%`,
                  animationDelay: `${(index % 7) * 90}ms`,
                }}
                className={cn(
                  "w-full flex-1 rounded-full transition-colors duration-150",
                  played ? "bg-brand-soft" : "bg-white/15",
                  playing && played && "animate-typing",
                )}
              />
            );
          })}
        </div>
        <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-muted-foreground/60">
          <span className="truncate">
            {label ?? "audio"}
            {voice ? ` · ${voice}` : ""}
          </span>
          <span className="tabular-nums">
            {formatTime(current)} / {formatTime(duration || 0)}
          </span>
        </div>
      </div>
    </div>
  );
}

/** shimmer placeholder shown while audio is being generated. */
export function AudioSkeleton({ status }: { status?: string }) {
  return (
    <div className="flex w-full max-w-xl items-center gap-3 rounded-2xl border border-white/[0.07] bg-white/[0.02] p-3 pr-4">
      <div className="flex size-10 shrink-0 items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.03]">
        <span className="size-1.5 animate-pulse rounded-full bg-brand" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex h-8 items-center gap-[2px]">
          {Array.from({ length: BAR_COUNT }, (_, index) => (
            <span
              key={index}
              style={{
                height: `${25 + ((index * 37) % 60)}%`,
                animationDelay: `${(index % 9) * 110}ms`,
              }}
              className="w-full flex-1 animate-pulse-soft rounded-full bg-gradient-to-t from-brand/25 to-brand-soft/50"
            />
          ))}
        </div>
        <p className="mt-1 font-mono text-[10px] text-muted-foreground/60">
          {status ?? "composing"}…
        </p>
      </div>
    </div>
  );
}
