import {
  MinusIcon,
  PlusIcon,
  ResetIcon,
} from "@radix-ui/react-icons";
import {
  Timeline,
  type TimelineState,
} from "@xzdarcy/react-timeline-editor";
import "@xzdarcy/react-timeline-editor/dist/react-timeline-editor.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatTimecode } from "@/lib/utils";

const MIN_CLIP_DURATION = 0.1;
const SCALE_WIDTH = 88;
const SCALE_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600] as const;

export interface SourceVideoMetadata {
  width: number;
  height: number;
  duration: number;
}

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

interface VideoClipperProps {
  src: string;
  onClipChange: (startPoint: string, duration: string) => void;
  onMetadataLoad?: (metadata: SourceVideoMetadata) => void;
  children?: React.ReactNode;
}

export default function VideoClipper({
  src,
  onClipChange,
  onMetadataLoad,
  children,
}: VideoClipperProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const timelineRef = useRef<TimelineState | null>(null);
  const timelineContainerRef = useRef<HTMLElement | null>(null);
  const [duration, setDuration] = useState(0);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [scaleIndex, setScaleIndex] = useState(1);
  const [previewError, setPreviewError] = useState(false);
  const [editorData, setEditorData] = useState<TimelineRowData[]>([]);
  const effects = useMemo<Record<string, TimelineEffectData>>(
    () => ({ video: { id: "video", name: "视频片段" } }),
    [],
  );

  const scale = SCALE_STEPS[scaleIndex];
  const isTrimmed =
    duration > 0 && (start > 0 || Math.abs(end - duration) >= MIN_CLIP_DURATION);

  useEffect(() => {
    setDuration(0);
    setStart(0);
    setEnd(0);
    setCurrentTime(0);
    setScaleIndex(1);
    setPreviewError(false);
    setEditorData([]);
  }, [src]);

  useEffect(() => {
    if (!duration || !isTrimmed) {
      onClipChange("", "");
      return;
    }

    onClipChange(formatTimecode(start), formatTimecode(end - start));
  }, [duration, end, isTrimmed, onClipChange, start]);

  const applyRange = useCallback(
    (nextStart: number, nextEnd: number) => {
      if (!duration) return;
      const clampedStart = Math.max(0, Math.min(nextStart, duration - MIN_CLIP_DURATION));
      const clampedEnd = Math.min(duration, Math.max(nextEnd, clampedStart + MIN_CLIP_DURATION));
      setStart(clampedStart);
      setEnd(clampedEnd);
      setEditorData(createTrackData(clampedStart, clampedEnd, duration));
    },
    [duration],
  );

  const previewAt = (time: number) => {
    const nextTime = Math.min(duration, Math.max(0, time));
    if (videoRef.current) videoRef.current.currentTime = nextTime;
    timelineRef.current?.setTime(nextTime);
    setCurrentTime(nextTime);
  };

  const updateSelection = (nextData: TimelineRowData[]) => {
    const action = nextData[0]?.actions[0];
    if (!action) return;
    setEditorData(nextData);
    setStart(action.start);
    setEnd(action.end);
  };

  const fitTimeline = () => {
    const width = timelineContainerRef.current?.clientWidth ?? 720;
    setScaleIndex(getFitScaleIndex(duration, width));
  };

  const scaleCount = Math.max(5, Math.ceil(duration / scale));

  return (
    <div className="grid h-full min-h-0 grid-rows-[minmax(0,1fr)_7.5rem] overflow-hidden rounded-lg border bg-card shadow-sm">
      <div className="relative flex min-h-0 items-center justify-center overflow-hidden bg-black">
        {previewError ? (
          <div className="flex max-w-sm flex-col items-center gap-1.5 px-6 text-center text-white/80">
            <p className="text-sm font-medium">当前浏览器无法解码预览此格式</p>
            <p className="text-xs text-white/60">
              仍可直接配置右侧参数并由 FFmpeg 本地转换。
            </p>
          </div>
        ) : (
          <video
            ref={videoRef}
            src={src}
            controls
            playsInline
            preload="metadata"
            className="h-full w-full object-contain"
            onError={() => setPreviewError(true)}
            onLoadedMetadata={(event) => {
              const video = event.currentTarget;
              const nextDuration = Number.isFinite(video.duration) ? video.duration : 0;
              setPreviewError(false);
              setDuration(nextDuration);
              setStart(0);
              setEnd(nextDuration);
              const containerWidth = timelineContainerRef.current?.clientWidth ?? 720;
              setScaleIndex(getFitScaleIndex(nextDuration, containerWidth));
              setEditorData(createTrackData(0, nextDuration, nextDuration));
              onMetadataLoad?.({
                width: video.videoWidth,
                height: video.videoHeight,
                duration: nextDuration,
              });
            }}
            onTimeUpdate={(event) => {
              const time = event.currentTarget.currentTime;
              timelineRef.current?.setTime(time);
              setCurrentTime(time);
            }}
          />
        )}
        {children}
        {!previewError && duration > 0 && (
          <output className="pointer-events-none absolute left-3 top-3 rounded bg-black/70 px-2 py-1 font-mono text-[10px] text-white/85 backdrop-blur">
            {formatTimecode(currentTime)} / {formatTimecode(duration)}
          </output>
        )}
      </div>

      <section
        ref={timelineContainerRef}
        className="media-timeline min-w-0 border-t bg-card"
        aria-label="视频剪辑时间线"
      >
        <div className="flex h-7 items-center justify-between gap-2 border-b px-3 text-[10px]">
          <div className="flex items-center gap-1.5">
            <span className="font-semibold uppercase tracking-wider text-muted-foreground">
              Timeline
            </span>
            {duration > 0 && (
              <>
                <button
                  type="button"
                  className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  onClick={() => applyRange(Math.min(currentTime, end - MIN_CLIP_DURATION), end)}
                  title="将当前播放位置设为裁剪起点"
                >
                  设入点
                </button>
                <button
                  type="button"
                  className="rounded border px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  onClick={() => applyRange(start, Math.max(currentTime, start + MIN_CLIP_DURATION))}
                  title="将当前播放位置设为裁剪终点"
                >
                  设出点
                </button>
                {isTrimmed && (
                  <button
                    type="button"
                    className="grid size-5 place-items-center rounded border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    onClick={() => applyRange(0, duration)}
                    aria-label="重置裁剪范围"
                    title="重置裁剪范围"
                  >
                    <ResetIcon className="size-3" />
                  </button>
                )}
              </>
            )}
          </div>
          <div className="flex min-w-0 items-center gap-2">
            {duration > 0 && (
              <output className="truncate font-mono text-primary">
                IN {formatTimecode(start)} · OUT {formatTimecode(end)} · {formatTimecode(end - start)}
              </output>
            )}
            {duration > 0 && (
              <div className="flex shrink-0 items-center gap-0.5">
                <button
                  type="button"
                  className="grid size-5 place-items-center rounded border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                  onClick={() => setScaleIndex((index) => Math.min(SCALE_STEPS.length - 1, index + 1))}
                  disabled={scaleIndex >= SCALE_STEPS.length - 1}
                  aria-label="缩小时间线"
                  title="缩小时间线"
                >
                  <MinusIcon className="size-3" />
                </button>
                <button
                  type="button"
                  className="rounded border px-1.5 py-0.5 font-mono text-[9px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  onClick={fitTimeline}
                  title="缩放至适配全片时长"
                >
                  {scale}s
                </button>
                <button
                  type="button"
                  className="grid size-5 place-items-center rounded border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                  onClick={() => setScaleIndex((index) => Math.max(0, index - 1))}
                  disabled={scaleIndex <= 0}
                  aria-label="放大时间线"
                  title="放大时间线"
                >
                  <PlusIcon className="size-3" />
                </button>
              </div>
            )}
          </div>
        </div>
        {previewError ? (
          <div className="flex h-[92px] items-center justify-center px-4 text-xs text-muted-foreground">
            无法读取浏览器时间线，将按完整视频直接转换
          </div>
        ) : duration > 0 ? (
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
            onChange={updateSelection}
            onActionMoving={({ start: nextStart }) => previewAt(nextStart)}
            onActionResizing={({ start: nextStart, end: nextEnd, dir }) => {
              if (nextStart < 0 || nextEnd > duration || nextEnd - nextStart < MIN_CLIP_DURATION) {
                return false;
              }
              previewAt(dir === "left" ? nextStart : nextEnd);
            }}
            onCursorDrag={previewAt}
            onClickTimeArea={(time) => {
              previewAt(time);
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
        ) : (
          <div className="m-3 h-12 animate-pulse rounded bg-muted" aria-label="正在读取视频时长" />
        )}
      </section>
    </div>
  );
}
