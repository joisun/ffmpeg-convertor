import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { formatCompactTimecode, formatTimecode } from "@/lib/utils";
import TouchTrimmer from "./TouchTrimmer";

const DesktopTimeline = lazy(() => import("./DesktopTimeline"));
const MIN_CLIP_DURATION = 0.1;

export interface SourceVideoMetadata {
  width: number;
  height: number;
  duration: number;
}

interface VideoClipperProps {
  src: string;
  onClipChange: (startPoint: string, duration: string) => void;
  onMetadataLoad?: (metadata: SourceVideoMetadata) => void;
  children?: React.ReactNode;
}

function useIsDesktopViewport(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(min-width: 1024px)").matches
      : true,
  );

  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const handleChange = (event: MediaQueryListEvent) => setIsDesktop(event.matches);
    setIsDesktop(media.matches);
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, []);

  return isDesktop;
}

export default function VideoClipper({
  src,
  onClipChange,
  onMetadataLoad,
  children,
}: VideoClipperProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const isPlayingSelectionRef = useRef(false);
  const isDesktop = useIsDesktopViewport();

  const [duration, setDuration] = useState(0);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [previewError, setPreviewError] = useState(false);
  const [isPlayingSelection, setIsPlayingSelection] = useState(false);

  const isTrimmed =
    duration > 0 && (start > 0 || Math.abs(end - duration) >= MIN_CLIP_DURATION);

  useEffect(() => {
    isPlayingSelectionRef.current = false;
    setIsPlayingSelection(false);
    setDuration(0);
    setStart(0);
    setEnd(0);
    setCurrentTime(0);
    setPreviewError(false);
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
    },
    [duration],
  );

  const seekTo = useCallback(
    (time: number) => {
      const nextTime = Math.min(duration, Math.max(0, time));
      if (videoRef.current) videoRef.current.currentTime = nextTime;
      setCurrentTime(nextTime);
    },
    [duration],
  );

  const setInFromCurrent = useCallback(() => {
    applyRange(Math.min(currentTime, end - MIN_CLIP_DURATION), end);
  }, [applyRange, currentTime, end]);

  const setOutFromCurrent = useCallback(() => {
    applyRange(start, Math.max(currentTime, start + MIN_CLIP_DURATION));
  }, [applyRange, currentTime, start]);

  const resetRange = useCallback(() => {
    applyRange(0, duration);
  }, [applyRange, duration]);

  const togglePlaySelection = useCallback(() => {
    const video = videoRef.current;
    if (!video || duration <= 0) return;

    if (isPlayingSelectionRef.current && !video.paused) {
      isPlayingSelectionRef.current = false;
      setIsPlayingSelection(false);
      video.pause();
      return;
    }

    if (video.currentTime < start || video.currentTime >= end - 0.05) {
      video.currentTime = start;
      setCurrentTime(start);
    }
    isPlayingSelectionRef.current = true;
    setIsPlayingSelection(true);
    void video.play().catch(() => {
      isPlayingSelectionRef.current = false;
      setIsPlayingSelection(false);
    });
  }, [duration, end, start]);

  useEffect(() => {
    if (!isDesktop || duration <= 0 || previewError) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.code === "Space") {
        event.preventDefault();
        const video = videoRef.current;
        if (!video) return;
        if (video.paused) void video.play();
        else video.pause();
      } else if (event.key === "i" || event.key === "I") {
        event.preventDefault();
        setInFromCurrent();
      } else if (event.key === "o" || event.key === "O") {
        event.preventDefault();
        setOutFromCurrent();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [duration, isDesktop, previewError, setInFromCurrent, setOutFromCurrent]);

  return (
    <div className="flex flex-col overflow-hidden rounded-lg border bg-card shadow-sm lg:grid lg:h-full lg:min-h-0 lg:grid-rows-[minmax(0,1fr)_7.75rem]">
      <div className="relative flex aspect-video max-h-[34dvh] w-full items-center justify-center overflow-hidden bg-black lg:aspect-auto lg:h-full lg:max-h-none lg:min-h-0">
        {previewError ? (
          <div className="flex max-w-sm flex-col items-center gap-1.5 px-6 text-center text-white/80">
            <p className="text-sm font-medium">当前浏览器无法解码预览此格式</p>
            <p className="text-xs text-white/60">
              仍可直接配置参数并由 FFmpeg 本地转换。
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
              onMetadataLoad?.({
                width: video.videoWidth,
                height: video.videoHeight,
                duration: nextDuration,
              });
            }}
            onTimeUpdate={(event) => {
              const video = event.currentTarget;
              const time = video.currentTime;
              if (isPlayingSelectionRef.current && time >= end - 0.03) {
                isPlayingSelectionRef.current = false;
                setIsPlayingSelection(false);
                video.pause();
                video.currentTime = end;
                setCurrentTime(end);
                return;
              }
              setCurrentTime(time);
            }}
            onPause={() => {
              if (isPlayingSelectionRef.current) {
                isPlayingSelectionRef.current = false;
                setIsPlayingSelection(false);
              }
            }}
            onEnded={() => {
              isPlayingSelectionRef.current = false;
              setIsPlayingSelection(false);
            }}
          />
        )}
        {children}
        {!previewError && duration > 0 && (
          <output className="pointer-events-none absolute left-2.5 top-2.5 rounded bg-black/70 px-2 py-0.5 font-mono text-[10px] tabular-nums text-white/90 backdrop-blur">
            {isDesktop
              ? `${formatTimecode(currentTime)} / ${formatTimecode(duration)}`
              : `${formatCompactTimecode(currentTime)} / ${formatCompactTimecode(duration)}`}
          </output>
        )}
      </div>

      {previewError ? (
        <div className="flex h-16 items-center justify-center border-t px-4 text-xs text-muted-foreground lg:h-auto">
          无法读取浏览器时间线，将按完整视频直接转换
        </div>
      ) : duration > 0 ? (
        isDesktop ? (
          <Suspense
            fallback={
              <div className="m-3 h-14 animate-pulse rounded bg-muted" aria-label="正在加载时间线" />
            }
          >
            <DesktopTimeline
              duration={duration}
              start={start}
              end={end}
              currentTime={currentTime}
              isTrimmed={isTrimmed}
              isPlayingSelection={isPlayingSelection}
              onRangeChange={applyRange}
              onSeek={seekTo}
              onTogglePlaySelection={togglePlaySelection}
              onSetInFromCurrent={setInFromCurrent}
              onSetOutFromCurrent={setOutFromCurrent}
              onReset={resetRange}
            />
          </Suspense>
        ) : (
          <TouchTrimmer
            duration={duration}
            start={start}
            end={end}
            currentTime={currentTime}
            isTrimmed={isTrimmed}
            isPlayingSelection={isPlayingSelection}
            onRangeChange={applyRange}
            onSeek={seekTo}
            onTogglePlaySelection={togglePlaySelection}
            onSetInFromCurrent={setInFromCurrent}
            onSetOutFromCurrent={setOutFromCurrent}
            onReset={resetRange}
          />
        )
      ) : (
        <div className="m-3 h-14 animate-pulse rounded bg-muted" aria-label="正在读取视频时长" />
      )}
    </div>
  );
}
