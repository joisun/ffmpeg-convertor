import type { FFmpeg, FileData } from "@ffmpeg/ffmpeg";
import { useCallback, useEffect, useRef, useState } from "react";
import { type CommandPartsType, extractFFmpegError } from "./utils";

const CORE_LOAD_TIMEOUT = 30_000;
const MAX_LOGS = 200;
const INPUT_MOUNT_DIR = "/input";

export type EngineStatus = "idle" | "loading" | "ready" | "working" | "error";

export interface TranscodeOutput {
  url: string;
  filename: string;
  size: number;
  mimeType: string;
}

export interface TranscodeOptions {
  targetDuration?: number;
}

interface FFmpegInstance {
  load: () => Promise<void>;
  transcode: (
    file: File,
    commandParts: CommandPartsType,
    options?: TranscodeOptions,
  ) => Promise<TranscodeOutput>;
  cancel: () => void;
  resetTaskState: () => void;
  isLoaded: boolean;
  isDoing: boolean;
  isLoading: boolean;
  status: EngineStatus;
  progress: number;
  transcodedTime: number;
  logs: string[];
  error: Error | null;
  lastOutput: TranscodeOutput | null;
}

function getCoreAssetURL(filename: string) {
  return new URL(
    `${import.meta.env.BASE_URL}ffmpeg-core/st/${filename}`,
    window.location.href,
  ).href;
}

async function withTimeout<T>(promise: Promise<T>, timeout: number, message: string) {
  let timeoutId: number | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = window.setTimeout(() => reject(new Error(message)), timeout);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    window.clearTimeout(timeoutId);
  }
}

function getOutputMime(filename: string) {
  const extension = filename.split(".").pop()?.toLowerCase();
  const mimeTypes: Record<string, string> = {
    avi: "video/x-msvideo",
    flv: "video/x-flv",
    gif: "image/gif",
    mkv: "video/x-matroska",
    mov: "video/quicktime",
    mp4: "video/mp4",
    mpg: "video/mpeg",
    ogv: "video/ogg",
    webm: "video/webm",
    webp: "image/webp",
    wmv: "video/x-ms-wmv",
  };
  return mimeTypes[extension ?? ""] ?? "application/octet-stream";
}

function createOutputAsset(file: FileData, filename: string): TranscodeOutput {
  if (typeof file === "string") {
    throw new Error("FFmpeg 返回了非二进制结果，无法下载。");
  }

  const mimeType = getOutputMime(filename);
  const blob = new Blob([file], { type: mimeType });
  return {
    url: URL.createObjectURL(blob),
    filename,
    size: blob.size,
    mimeType,
  };
}

function triggerDownload(url: string, filename: string) {
  const anchor = document.createElement("a");
  anchor.download = filename;
  anchor.href = url;
  anchor.hidden = true;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function replaceInputPath(
  executeParts: readonly string[],
  inputName: string,
  mountedPath: string,
): string[] {
  const nextParts = [...executeParts];
  const inputFlagIndex = nextParts.findIndex(
    (part, index) => part === "-i" && nextParts[index + 1] === inputName,
  );
  if (inputFlagIndex >= 0) {
    nextParts[inputFlagIndex + 1] = mountedPath;
  }
  return nextParts;
}

export function useFFmpeg(): FFmpegInstance {
  const ffmpegRef = useRef<FFmpeg | null>(null);
  const loadPromiseRef = useRef<Promise<void> | null>(null);
  const operationGenerationRef = useRef(0);
  const activeRunGenerationRef = useRef<number | null>(null);
  const targetDurationRef = useRef<number | null>(null);
  const runLogsRef = useRef<string[]>([]);
  const lastOutputRef = useRef<TranscodeOutput | null>(null);

  const [status, setStatus] = useState<EngineStatus>("idle");
  const [error, setError] = useState<Error | null>(null);
  const [progress, setProgress] = useState(0);
  const [transcodedTime, setTranscodedTime] = useState(0);
  const [logs, setLogs] = useState<string[]>([]);
  const [lastOutput, setLastOutput] = useState<TranscodeOutput | null>(null);

  const revokeLastOutput = useCallback(() => {
    if (lastOutputRef.current) {
      URL.revokeObjectURL(lastOutputRef.current.url);
      lastOutputRef.current = null;
    }
    setLastOutput(null);
  }, []);

  const addLog = useCallback((message: string) => {
    runLogsRef.current = [...runLogsRef.current, message].slice(-MAX_LOGS);
    setLogs((currentLogs) => [...currentLogs, message].slice(-MAX_LOGS));
  }, []);

  const createEngine = useCallback(async () => {
    const { FFmpeg } = await import("@ffmpeg/ffmpeg");
    const ffmpeg = new FFmpeg();
    ffmpeg.on("log", ({ message }) => {
      if (message.trim() !== "Aborted()") addLog(message);
    });
    ffmpeg.on("progress", ({ progress: nextProgress, time }) => {
      if (activeRunGenerationRef.current !== operationGenerationRef.current) return;
      const seconds = Math.max(0, time / 1_000_000);
      const targetDuration = targetDurationRef.current;
      const percentage =
        targetDuration && seconds > 0
          ? Math.min(99, (seconds / targetDuration) * 100)
          : Number.isFinite(nextProgress)
            ? Math.min(100, Math.max(0, nextProgress * 100))
            : 0;
      setProgress(percentage);
      setTranscodedTime(seconds);
    });

    addLog("正在初始化 Compatible core…");

    try {
      await withTimeout(
        ffmpeg.load({
          coreURL: getCoreAssetURL("ffmpeg-core.js"),
          wasmURL: getCoreAssetURL("ffmpeg-core.wasm"),
        }),
        CORE_LOAD_TIMEOUT,
        "Compatible core 初始化超时。",
      );
    } catch (caughtError) {
      ffmpeg.terminate();
      throw caughtError;
    }

    return ffmpeg;
  }, [addLog]);

  const load = useCallback(async () => {
    if (ffmpegRef.current?.loaded) return;
    if (loadPromiseRef.current) return loadPromiseRef.current;

    setStatus("loading");
    setError(null);
    setLogs(["正在准备本地 FFmpeg runtime…"]);
    const loadGeneration = operationGenerationRef.current;

    const loadPromise = (async () => {
      const engine = await createEngine();
      if (loadGeneration !== operationGenerationRef.current) {
        engine.terminate();
        throw new DOMException("任务已取消", "AbortError");
      }
      ffmpegRef.current = engine;
      addLog("Compatible core 已就绪。");

      setStatus("ready");
    })()
      .catch((caughtError: unknown) => {
        if (caughtError instanceof DOMException && caughtError.name === "AbortError") {
          throw caughtError;
        }
        const normalizedError =
          caughtError instanceof Error
            ? caughtError
            : new Error("FFmpeg 核心加载失败，请检查网络后重试。");
        setError(normalizedError);
        setStatus("error");
        throw normalizedError;
      })
      .finally(() => {
        if (loadPromiseRef.current === loadPromise) {
          loadPromiseRef.current = null;
        }
      });

    loadPromiseRef.current = loadPromise;
    return loadPromise;
  }, [addLog, createEngine]);

  const transcode = useCallback(
    async (file: File, commandParts: CommandPartsType, options?: TranscodeOptions) => {
      await load();
      const ffmpeg = ffmpegRef.current;
      if (!ffmpeg?.loaded) throw new Error("FFmpeg 核心尚未就绪。");
      const transcodeGeneration = operationGenerationRef.current;
      activeRunGenerationRef.current = transcodeGeneration;
      targetDurationRef.current =
        options?.targetDuration && options.targetDuration > 0 ? options.targetDuration : null;
      runLogsRef.current = [];

      revokeLastOutput();
      setStatus("working");
      setError(null);
      setProgress(0);
      setTranscodedTime(0);

      let mountedWorkerFS = false;

      try {
        const { FFFSType } = await import("@ffmpeg/ffmpeg");
        let execArgs = commandParts.executeParts;

        addLog(`正在挂载输入文件：${file.name}`);
        await ffmpeg.createDir(INPUT_MOUNT_DIR);
        const mounted = await ffmpeg.mount(
          FFFSType.WORKERFS,
          { blobs: [{ name: commandParts.input, data: file }] },
          INPUT_MOUNT_DIR,
        );

        if (mounted) {
          mountedWorkerFS = true;
          execArgs = replaceInputPath(
            commandParts.executeParts,
            commandParts.input,
            `${INPUT_MOUNT_DIR}/${commandParts.input}`,
          );
        } else {
          const { fetchFile } = await import("@ffmpeg/util");
          addLog("WORKERFS 不可用，回退为内存写入…");
          const inputData = await fetchFile(file);
          await ffmpeg.writeFile(commandParts.input, inputData);
        }

        if (transcodeGeneration !== operationGenerationRef.current) {
          throw new DOMException("任务已取消", "AbortError");
        }

        addLog(`开始执行：ffmpeg ${commandParts.executeParts.join(" ")}`);
        const exitCode = await ffmpeg.exec(execArgs);
        if (transcodeGeneration !== operationGenerationRef.current) {
          throw new DOMException("任务已取消", "AbortError");
        }
        if (exitCode !== 0) {
          const detail = extractFFmpegError(runLogsRef.current);
          throw new Error(
            detail
              ? `FFmpeg 转换失败（退出码 ${exitCode}）：${detail}`
              : `FFmpeg 转换失败，退出码：${exitCode}`,
          );
        }

        addLog("编码完成，正在读取输出文件…");
        const result = await ffmpeg.readFile(commandParts.output);
        if (transcodeGeneration !== operationGenerationRef.current) {
          throw new DOMException("任务已取消", "AbortError");
        }

        const outputAsset = createOutputAsset(result, commandParts.output);
        lastOutputRef.current = outputAsset;
        setLastOutput(outputAsset);
        triggerDownload(outputAsset.url, outputAsset.filename);
        addLog(`已生成并下载：${outputAsset.filename}`);
        setProgress(100);
        setStatus("ready");
        return outputAsset;
      } catch (caughtError: unknown) {
        if (transcodeGeneration !== operationGenerationRef.current) {
          throw new DOMException("任务已取消", "AbortError");
        }
        const normalizedError =
          caughtError instanceof Error
            ? caughtError
            : new Error("转换失败，请调整参数后重试。");
        setError(normalizedError);
        setStatus("error");
        throw normalizedError;
      } finally {
        if (activeRunGenerationRef.current === transcodeGeneration) {
          activeRunGenerationRef.current = null;
        }
        targetDurationRef.current = null;

        const cleanups: Array<Promise<unknown>> = [ffmpeg.deleteFile(commandParts.output)];
        if (mountedWorkerFS) {
          cleanups.push(
            ffmpeg
              .unmount(INPUT_MOUNT_DIR)
              .then(() => ffmpeg.deleteDir(INPUT_MOUNT_DIR)),
          );
        } else {
          cleanups.push(
            ffmpeg.deleteFile(commandParts.input),
            ffmpeg.deleteDir(INPUT_MOUNT_DIR),
          );
        }
        await Promise.allSettled(cleanups);
      }
    },
    [addLog, load, revokeLastOutput],
  );

  const cancel = useCallback(() => {
    operationGenerationRef.current += 1;
    activeRunGenerationRef.current = null;
    targetDurationRef.current = null;
    ffmpegRef.current?.terminate();
    ffmpegRef.current = null;
    loadPromiseRef.current = null;
    setProgress(0);
    setTranscodedTime(0);
    setError(null);
    setStatus("idle");
    addLog("任务已取消。下次转换会重新加载 FFmpeg 核心。");
  }, [addLog]);

  const resetTaskState = useCallback(() => {
    revokeLastOutput();
    setProgress(0);
    setTranscodedTime(0);
    setError(null);
    setStatus((current) =>
      current === "error" ? (ffmpegRef.current?.loaded ? "ready" : "idle") : current,
    );
  }, [revokeLastOutput]);

  useEffect(
    () => () => {
      if (lastOutputRef.current) {
        URL.revokeObjectURL(lastOutputRef.current.url);
        lastOutputRef.current = null;
      }
      ffmpegRef.current?.terminate();
      ffmpegRef.current = null;
    },
    [],
  );

  return {
    load,
    transcode,
    cancel,
    resetTaskState,
    isLoaded: status === "ready" || status === "working",
    isLoading: status === "loading",
    isDoing: status === "working",
    status,
    progress,
    transcodedTime,
    logs,
    error,
    lastOutput,
  };
}
