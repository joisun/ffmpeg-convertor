import { PauseIcon, PlayIcon, ResetIcon } from "@radix-ui/react-icons";
import { useEffect, useRef, useState } from "react";
import { cn, formatCompactTimecode } from "@/lib/utils";

const MIN_CLIP_DURATION = 0.1;

type DragMode = "start" | "end" | "move" | "playhead";
type ActiveEdge = "start" | "end";

interface DragState {
  mode: DragMode;
  pointerId: number;
  originClientX: number;
  originStart: number;
  originEnd: number;
}

interface TouchTrimmerProps {
  duration: number;
  start: number;
  end: number;
  currentTime: number;
  isTrimmed: boolean;
  isPlayingSelection: boolean;
  onRangeChange: (nextStart: number, nextEnd: number) => void;
  onSeek: (time: number) => void;
  onTogglePlaySelection: () => void;
  onSetInFromCurrent: () => void;
  onSetOutFromCurrent: () => void;
  onReset: () => void;
}

function formatDurationBadge(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  return formatCompactTimecode(seconds);
}

export default function TouchTrimmer({
  duration,
  start,
  end,
  currentTime,
  isTrimmed,
  isPlayingSelection,
  onRangeChange,
  onSeek,
  onTogglePlaySelection,
  onSetInFromCurrent,
  onSetOutFromCurrent,
  onReset,
}: TouchTrimmerProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const rafRef = useRef<number | null>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const [dragMode, setDragMode] = useState<DragMode | null>(null);
  const [activeEdge, setActiveEdge] = useState<ActiveEdge>("start");

  useEffect(
    () => () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  const scheduleSeek = (time: number) => {
    pendingSeekRef.current = time;
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      if (pendingSeekRef.current !== null) {
        onSeek(pendingSeekRef.current);
        pendingSeekRef.current = null;
      }
    });
  };

  const clientXToTime = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || duration <= 0) return 0;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * duration;
  };

  const beginDrag = (mode: DragMode, event: React.PointerEvent<HTMLElement>) => {
    if (duration <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    trackRef.current?.setPointerCapture(event.pointerId);

    dragRef.current = {
      mode,
      pointerId: event.pointerId,
      originClientX: event.clientX,
      originStart: start,
      originEnd: end,
    };
    setDragMode(mode);

    if (mode === "start" || mode === "end") {
      setActiveEdge(mode);
    } else if (mode === "playhead") {
      scheduleSeek(clientXToTime(event.clientX));
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || duration <= 0) return;
    event.preventDefault();

    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;

    if (drag.mode === "start") {
      const nextStart = Math.min(
        drag.originEnd - MIN_CLIP_DURATION,
        Math.max(0, clientXToTime(event.clientX)),
      );
      onRangeChange(nextStart, drag.originEnd);
      scheduleSeek(nextStart);
      return;
    }

    if (drag.mode === "end") {
      const nextEnd = Math.max(
        drag.originStart + MIN_CLIP_DURATION,
        Math.min(duration, clientXToTime(event.clientX)),
      );
      onRangeChange(drag.originStart, nextEnd);
      scheduleSeek(nextEnd);
      return;
    }

    if (drag.mode === "move") {
      const deltaSeconds = ((event.clientX - drag.originClientX) / rect.width) * duration;
      const span = drag.originEnd - drag.originStart;
      const nextStart = Math.min(duration - span, Math.max(0, drag.originStart + deltaSeconds));
      const nextEnd = nextStart + span;
      onRangeChange(nextStart, nextEnd);
      scheduleSeek(nextStart);
      return;
    }

    scheduleSeek(clientXToTime(event.clientX));
  };

  const finishDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (trackRef.current?.hasPointerCapture(event.pointerId)) {
      trackRef.current.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
    setDragMode(null);
  };

  const nudgeActiveEdge = (delta: number) => {
    if (duration <= 0) return;
    if (activeEdge === "start") {
      const nextStart = Math.min(end - MIN_CLIP_DURATION, Math.max(0, start + delta));
      onRangeChange(nextStart, end);
      onSeek(nextStart);
    } else {
      const nextEnd = Math.max(start + MIN_CLIP_DURATION, Math.min(duration, end + delta));
      onRangeChange(start, nextEnd);
      onSeek(nextEnd);
    }
  };

  const startPercent = duration > 0 ? (start / duration) * 100 : 0;
  const endPercent = duration > 0 ? (end / duration) * 100 : 100;
  const playheadPercent = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const tickFractions = [0, 0.25, 0.5, 0.75, 1];
  const activeTimeLabel =
    dragMode === "start"
      ? formatCompactTimecode(start)
      : dragMode === "end"
        ? formatCompactTimecode(end)
        : dragMode === "playhead"
          ? formatCompactTimecode(currentTime)
          : null;
  const activeTooltipPercent =
    dragMode === "start"
      ? startPercent
      : dragMode === "end"
        ? endPercent
        : playheadPercent;

  return (
    <section className="space-y-2.5 border-t bg-card px-3 py-2.5" aria-label="移动端视频裁剪">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          className={cn(
            "flex min-h-8 items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-xs tabular-nums transition-colors",
            activeEdge === "start"
              ? "border-primary bg-primary/10 text-primary"
              : "text-muted-foreground hover:text-foreground",
          )}
          onClick={() => {
            setActiveEdge("start");
            onSeek(start);
          }}
        >
          <span className="font-sans text-[10px]">入点</span>
          <span>{formatCompactTimecode(start)}</span>
        </button>

        <span className="font-mono text-xs font-medium tabular-nums text-foreground">
          {isTrimmed ? `已选 ${formatDurationBadge(end - start)}` : `全片 ${formatDurationBadge(duration)}`}
        </span>

        <button
          type="button"
          className={cn(
            "flex min-h-8 items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-xs tabular-nums transition-colors",
            activeEdge === "end"
              ? "border-primary bg-primary/10 text-primary"
              : "text-muted-foreground hover:text-foreground",
          )}
          onClick={() => {
            setActiveEdge("end");
            onSeek(end);
          }}
        >
          <span className="font-sans text-[10px]">出点</span>
          <span>{formatCompactTimecode(end)}</span>
        </button>
      </div>

      <div className="relative mx-2.5 pt-0.5">
        <div
          className="pointer-events-none mb-1 flex justify-between font-mono text-[9px] tabular-nums text-muted-foreground"
          aria-hidden="true"
        >
          {tickFractions.map((fraction) => (
            <span key={fraction}>{formatCompactTimecode(duration * fraction)}</span>
          ))}
        </div>

        {activeTimeLabel && (
          <div
            className="pointer-events-none absolute -top-5 z-20 -translate-x-1/2 rounded bg-foreground px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-background shadow-sm"
            style={{ left: `${Math.min(92, Math.max(8, activeTooltipPercent))}%` }}
          >
            {activeTimeLabel}
          </div>
        )}

        <div
          ref={trackRef}
          className="relative h-12 w-full touch-none select-none rounded-md border bg-muted/70"
          onPointerDown={(event) => beginDrag("playhead", event)}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
        >
          <div
            className="pointer-events-none absolute inset-y-0 left-0 rounded-l-[5px] bg-foreground/15"
            style={{ width: `${startPercent}%` }}
          />
          <div
            className="pointer-events-none absolute inset-y-0 right-0 rounded-r-[5px] bg-foreground/15"
            style={{ width: `${Math.max(0, 100 - endPercent)}%` }}
          />

          <div
            role="presentation"
            className={cn(
              "absolute inset-y-0 border-y-2 border-primary bg-primary/20",
              dragMode === "move" ? "cursor-grabbing" : "cursor-grab",
            )}
            style={{
              left: `${startPercent}%`,
              width: `${Math.max(0, endPercent - startPercent)}%`,
            }}
            onPointerDown={(event) => beginDrag("move", event)}
          />

          <button
            type="button"
            aria-label="拖动裁剪起点"
            className={cn(
              "absolute inset-y-0 z-10 -ml-2.5 flex w-5 items-center justify-center rounded-l-md bg-primary text-primary-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              "before:absolute before:-inset-x-2.5 before:inset-y-0 before:content-['']",
              dragMode === "start" && "scale-y-105 ring-2 ring-primary/40",
            )}
            style={{ left: `${startPercent}%` }}
            onPointerDown={(event) => beginDrag("start", event)}
          >
            <span className="h-5 w-0.5 rounded-full bg-primary-foreground/90" />
          </button>

          <button
            type="button"
            aria-label="拖动裁剪终点"
            className={cn(
              "absolute inset-y-0 z-10 -ml-2.5 flex w-5 items-center justify-center rounded-r-md bg-primary text-primary-foreground shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              "before:absolute before:-inset-x-2.5 before:inset-y-0 before:content-['']",
              dragMode === "end" && "scale-y-105 ring-2 ring-primary/40",
            )}
            style={{ left: `${endPercent}%` }}
            onPointerDown={(event) => beginDrag("end", event)}
          >
            <span className="h-5 w-0.5 rounded-full bg-primary-foreground/90" />
          </button>

          <div
            className="pointer-events-none absolute -top-1 bottom-0 z-10 w-0.5 -translate-x-1/2 bg-accent"
            style={{ left: `${playheadPercent}%` }}
            aria-hidden="true"
          >
            <span className="absolute -left-1 -top-0.5 size-2.5 rounded-full bg-accent shadow" />
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-1.5">
        <span className="shrink-0 text-[11px] text-muted-foreground">
          微调{activeEdge === "start" ? "入点" : "出点"}
        </span>
        <div className="grid flex-1 grid-cols-4 gap-1.5">
          {[-0.5, -0.1, 0.1, 0.5].map((step) => (
            <button
              key={step}
              type="button"
              className="h-8 rounded-md border bg-background font-mono text-[11px] tabular-nums text-foreground transition-colors active:bg-muted"
              onClick={() => nudgeActiveEdge(step)}
            >
              {step > 0 ? `+${step}s` : `${step}s`}
            </button>
          ))}
        </div>
      </div>

      <div className={cn("grid gap-1.5", isTrimmed ? "grid-cols-4" : "grid-cols-3")}>
        <button
          type="button"
          className={cn(
            "flex h-9 items-center justify-center gap-1 rounded-md border text-xs font-medium transition-colors active:bg-muted",
            isPlayingSelection
              ? "border-primary bg-primary/10 text-primary"
              : "bg-background text-foreground",
          )}
          onClick={onTogglePlaySelection}
        >
          {isPlayingSelection ? <PauseIcon className="size-3.5" /> : <PlayIcon className="size-3.5" />}
          <span>{isPlayingSelection ? "暂停" : "播选区"}</span>
        </button>
        <button
          type="button"
          className="h-9 rounded-md border bg-background text-xs font-medium text-foreground transition-colors active:bg-muted"
          onClick={() => {
            setActiveEdge("start");
            onSetInFromCurrent();
          }}
        >
          设入点
        </button>
        <button
          type="button"
          className="h-9 rounded-md border bg-background text-xs font-medium text-foreground transition-colors active:bg-muted"
          onClick={() => {
            setActiveEdge("end");
            onSetOutFromCurrent();
          }}
        >
          设出点
        </button>
        {isTrimmed && (
          <button
            type="button"
            className="flex h-9 items-center justify-center gap-1 rounded-md border bg-background text-xs font-medium text-muted-foreground transition-colors active:bg-muted"
            onClick={onReset}
          >
            <ResetIcon className="size-3.5" />
            <span>重置</span>
          </button>
        )}
      </div>
    </section>
  );
}
