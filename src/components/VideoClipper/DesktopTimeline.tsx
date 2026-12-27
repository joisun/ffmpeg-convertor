import {
  MinusIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  ResetIcon,
} from "@radix-ui/react-icons";
import {
  Timeline,
  type TimelineState,
} from "@xzdarcy/react-timeline-editor";
import "@xzdarcy/react-timeline-editor/dist/react-timeline-editor.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn, formatTimecode } from "@/lib/utils";

const MIN_CLIP_DURATION = 0.1;
const SCALE_WIDTH = 88;
const SCALE_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600] as const;

interface TimelineActionData {
  id: string;
  start: number;
  end: number;
  effectId: string;
  selected?: boolean;
  flexible?: boolean;
  movable?: boolean;
  minStart?: number;
  maxEnd?: number;
}

interface TimelineRowData {
  id: string;
  actions: TimelineActionData[];
  classNames?: string[];
}

interface TimelineEffectData {
  id: string;
  name?: string;
}

function getFitScaleIndex(duration: number, containerWidth: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 1;
  const availableWidth = Math.max(SCALE_WIDTH * 4, containerWidth - 28);
  const maxVisibleUnits = availableWidth / SCALE_WIDTH;
  const matchedIndex = SCALE_STEPS.findIndex(
    (step) => Math.ceil(duration / step) <= maxVisibleUnits,
  );
  return matchedIndex >= 0 ? matchedIndex : SCALE_STEPS.length - 1;
}

function createTrackData(start: number, end: number, duration: number): TimelineRowData[] {
  return [
    {
      id: "video-track",
      classNames: ["media-timeline-row"],
      actions: [
        {
          id: "source-video",
          effectId: "video",
          start,
          end,
          flexible: true,
          movable: true,
          minStart: 0,
          maxEnd: duration,
          selected: true,
        },
      ],
    },
  ];
}

interface DesktopTimelineProps {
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

export default function DesktopTimeline({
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
}: DesktopTimelineProps) {
  const timelineRef = useRef<TimelineState | null>(null);
  const containerRef = useRef<HTMLElement | null>(null);
  const [scaleIndex, setScaleIndex] = useState(1);

  const effects = useMemo<Record<string, TimelineEffectData>>(
    () => ({ video: { id: "video", name: "视频片段" } }),
    [],
  );

  const editorData = useMemo(
    () => (duration > 0 ? createTrackData(start, end, duration) : []),
    [duration, end, start],
  );

  useEffect(() => {
    if (duration <= 0) return;
    const width = containerRef.current?.clientWidth ?? 720;
    setScaleIndex(getFitScaleIndex(duration, width));
  }, [duration]);

  useEffect(() => {
    timelineRef.current?.setTime(currentTime);
  }, [currentTime]);

  const scale = SCALE_STEPS[scaleIndex];
  const scaleCount = Math.max(5, Math.ceil(duration / scale));

  const fitTimeline = () => {
    const width = containerRef.current?.clientWidth ?? 720;
    setScaleIndex(getFitScaleIndex(duration, width));
  };

  return (
    <section
      ref={containerRef}
      className="media-timeline min-w-0 border-t bg-card"
      aria-label="视频剪辑时间线"
    >
      <div className="flex h-8 items-center justify-between gap-2 border-b px-3 text-[11px]">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className={cn(
              "inline-flex h-6 items-center gap-1 rounded border px-2 text-[11px] transition-colors hover:bg-muted",
              isPlayingSelection
                ? "border-primary bg-primary/10 text-primary"
                : "text-foreground",
            )}
            onClick={onTogglePlaySelection}
            title="播放所选裁剪区间"
          >
            {isPlayingSelection ? <PauseIcon className="size-3" /> : <PlayIcon className="size-3" />}
            <span>{isPlayingSelection ? "暂停" : "播选区"}</span>
          </button>
          <button
            type="button"
            className="h-6 rounded border px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            onClick={onSetInFromCurrent}
            title="将当前播放位置设为裁剪起点 (I)"
          >
            设入点
          </button>
          <button
            type="button"
            className="h-6 rounded border px-2 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            onClick={onSetOutFromCurrent}
            title="将当前播放位置设为裁剪终点 (O)"
          >
            设出点
          </button>
          {isTrimmed && (
            <button
              type="button"
              className="grid size-6 place-items-center rounded border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              onClick={onReset}
              aria-label="重置裁剪范围"
              title="重置裁剪范围"
            >
              <ResetIcon className="size-3" />
            </button>
          )}
        </div>

        <div className="flex min-w-0 items-center gap-2">
          <output className="truncate font-mono text-[11px] tabular-nums text-primary">
            IN {formatTimecode(start)} · OUT {formatTimecode(end)} · {formatTimecode(end - start)}
          </output>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              className="grid size-6 place-items-center rounded border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
              onClick={() => setScaleIndex((index) => Math.min(SCALE_STEPS.length - 1, index + 1))}
              disabled={scaleIndex >= SCALE_STEPS.length - 1}
              aria-label="缩小时间线"
              title="缩小时间线"
            >
              <MinusIcon className="size-3" />
            </button>
            <button
              type="button"
              className="h-6 rounded border px-1.5 font-mono text-[10px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              onClick={fitTimeline}
              title="缩放至适配全片时长"
            >
              {scale}s
            </button>
            <button
              type="button"
              className="grid size-6 place-items-center rounded border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
              onClick={() => setScaleIndex((index) => Math.max(0, index - 1))}
              disabled={scaleIndex <= 0}
              aria-label="放大时间线"
              title="放大时间线"
            >
              <PlusIcon className="size-3" />
            </button>
          </div>
        </div>
      </div>

      <Timeline
        ref={timelineRef}
        editorData={editorData}
        effects={effects}
        scale={scale}
        scaleSplitCount={10}
        scaleWidth={SCALE_WIDTH}
        minScaleCount={scaleCount}
        maxScaleCount={scaleCount}
        startLeft={12}
        rowHeight={46}
        gridSnap
        dragLine
        autoScroll
        onChange={(nextData) => {
          const action = nextData[0]?.actions[0];
          if (!action) return;
          onRangeChange(action.start, action.end);
        }}
        onActionMoving={({ start: nextStart }) => onSeek(nextStart)}
        onActionResizing={({ start: nextStart, end: nextEnd, dir }) => {
          if (nextStart < 0 || nextEnd > duration || nextEnd - nextStart < MIN_CLIP_DURATION) {
            return false;
          }
          onSeek(dir === "left" ? nextStart : nextEnd);
        }}
        onCursorDrag={onSeek}
        onClickTimeArea={(time) => {
          onSeek(time);
          return true;
        }}
        getActionRender={() => (
          <div className="flex h-full min-w-0 items-center gap-2 px-3">
            <span className="size-1.5 shrink-0 rounded-full bg-current" />
            <span className="truncate font-mono text-[10px] font-semibold uppercase tracking-wider">
              Video
            </span>
          </div>
        )}
        style={{ width: "100%", height: 92 }}
      />
    </section>
  );
}
