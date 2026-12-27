import { zodResolver } from "@hookform/resolvers/zod";
import {
  CheckCircledIcon,
  ChevronDownIcon,
  CopyIcon,
  Cross2Icon,
  DownloadIcon,
  LightningBoltIcon,
  StopIcon,
} from "@radix-ui/react-icons";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import BitRateSelector from "@/components/bit-rate-selector";
import ColorSpaceSelector from "@/components/color-space-selector";
import Dropzone from "@/components/DropZone";
import FileTypeSelector from "@/components/file-type-selector";
import { HugeiconsLoading03 } from "@/components/icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { useToast } from "@/components/ui/use-toast";
import type { SourceVideoMetadata } from "@/components/VideoClipper";
import { useFFmpeg } from "@/lib/FFmpeg.wasm";
import {
  type GenerateFFmpegParams,
  H264_PRESETS,
  MAX_OUTPUT_STEM_LENGTH,
  OUTPUT_FORMATS,
  OUTPUT_PROFILES,
  type OutputFormat,
  type RateControlMode,
  type TrimRange,
  type VideoPreset,
  cn,
  formatFileSize,
  generateFFmpegCommand,
  get24HourTimeStringSuffix,
  getDefaultOutputWidth,
  getFilenameStem,
  getInputFilename,
  isFrameRateSupported,
  parseTimecodeToSeconds,
} from "@/lib/utils";

const VideoClipper = lazy(() => import("@/components/VideoClipper"));

const PRESET_LABELS: Record<VideoPreset, string> = {
  ultrafast: "极速 (ultrafast)",
  veryfast: "快速 (veryfast)",
  fast: "均衡 (fast)",
  medium: "标准 (medium)",
};

const PRESET_SHORT_LABELS: Record<VideoPreset, string> = {
  ultrafast: "极速",
  veryfast: "快速",
  fast: "均衡",
  medium: "标准",
};

const formSchema = z
  .object({
    fps: z.coerce.number().min(1, "至少为 1 FPS").max(120, "不能超过 120 FPS"),
    width: z.coerce
      .number()
      .min(16, "至少为 16 px")
      .max(5000, "不能超过 5000 px")
      .refine((value) => value % 2 === 0, "宽度必须为偶数"),
    loop: z.coerce.number().int().min(-1, "不能小于 -1").max(65535, "不能超过 65535"),
    bitrate: z.string().min(1, "请选择比特率"),
    compression: z.coerce.number().min(0).max(100),
    output: z
      .string()
      .min(1, "文件名不能为空")
      .max(MAX_OUTPUT_STEM_LENGTH, `不能超过 ${MAX_OUTPUT_STEM_LENGTH} 个字符`)
      .regex(
        /^[a-zA-Z0-9_][a-zA-Z0-9_-]*$/,
        "需以字母、数字或下划线开头；其余仅支持字母、数字、下划线和连字符",
      ),
    pix_fmt: z.string().optional(),
    preset: z.enum(H264_PRESETS).optional(),
    filetype: z.enum(OUTPUT_FORMATS),
    rateControl: z.enum(["quality", "bitrate", "none"]),
  })
  .superRefine((values, context) => {
    const profile = OUTPUT_PROFILES[values.filetype];

    if (!profile.rateControlModes.includes(values.rateControl)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["rateControl"],
        message: `${profile.label} 不支持该码率模式`,
      });
    }

    if (!isFrameRateSupported(profile, values.fps)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["fps"],
        message: profile.frameRate.allowedValues
          ? `仅支持 ${profile.frameRate.allowedValues.join("、")} FPS`
          : `有效范围为 ${profile.frameRate.min}–${profile.frameRate.max} FPS`,
      });
    }

    if (
      values.rateControl === "quality" &&
      profile.quality &&
      (values.compression < profile.quality.min || values.compression > profile.quality.max)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["compression"],
        message: `有效范围为 ${profile.quality.min}–${profile.quality.max}`,
      });
    }

    if (
      values.pix_fmt &&
      values.pix_fmt !== "none" &&
      !profile.pixelFormats.includes(values.pix_fmt)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["pix_fmt"],
        message: `${profile.videoCodec} 不支持该像素格式`,
      });
    }

    if (profile.loop && (values.loop < profile.loop.min || values.loop > profile.loop.max)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["loop"],
        message: `有效范围为 ${profile.loop.min}–${profile.loop.max}`,
      });
    }
  });

type FormValues = z.infer<typeof formSchema>;

const statusCopy = {
  idle: { label: "等待任务", tone: "bg-muted-foreground" },
  loading: { label: "加载引擎", tone: "bg-amber-500" },
  ready: { label: "引擎就绪", tone: "bg-emerald-500" },
  working: { label: "正在转换", tone: "bg-primary" },
  error: { label: "需要重试", tone: "bg-destructive" },
} as const;

function buildCommandParams(
  values: FormValues,
  sourceFile: File | null,
  trim: TrimRange | null,
  outputName: string,
): GenerateFFmpegParams {
  const profile = OUTPUT_PROFILES[values.filetype];
  return {
    ...values,
    preset: profile.presets ? (values.preset ?? profile.defaultPreset) : undefined,
    trim,
    input: sourceFile ? getInputFilename(sourceFile.name) : "input.mp4",
    output: outputName,
  };
}

function formatSizeDelta(sourceBytes: number, outputBytes: number): string | null {
  if (sourceBytes <= 0) return null;
  const deltaPercent = Math.round(((outputBytes - sourceBytes) / sourceBytes) * 100);
  return deltaPercent > 0 ? `+${deltaPercent}%` : `${deltaPercent}%`;
}

export default function VideoToX() {
  const [file, setFile] = useState<File | null>(null);
  const [videoSrc, setVideoSrc] = useState("");
  const [sourceMeta, setSourceMeta] = useState<SourceVideoMetadata | null>(null);
  const [trim, setTrim] = useState<TrimRange | null>(null);
  const [showCommand, setShowCommand] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [logsExpanded, setLogsExpanded] = useState(false);
  const [actionMessage, setActionMessage] = useState("");
  const logRef = useRef<HTMLPreElement | null>(null);
  const { toast } = useToast();
  const ffmpeg = useFFmpeg();
  const engineStatus = statusCopy[ffmpeg.status];
  const isBusy = ffmpeg.isDoing || ffmpeg.isLoading;

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      fps: 30,
      width: 1280,
      loop: 0,
      bitrate: "2500k",
      compression: 23,
      pix_fmt: "yuv420p",
      preset: "veryfast",
      filetype: "mp4",
      rateControl: "quality",
      output: "output",
    },
  });

  const watchedValues = form.watch();
  const filetype = watchedValues.filetype;
  const rateControl = watchedValues.rateControl;
  const outputProfile = OUTPUT_PROFILES[filetype];
  const hasMultipleRateControls = outputProfile.rateControlModes.length > 1;
  const hasBitrateControl = rateControl === "bitrate";
  const hasQualityControl = rateControl === "quality" && Boolean(outputProfile.quality);
  const hasLoopControl = Boolean(outputProfile.loop);
  const hasPixelFormatControl = outputProfile.pixelFormats.length > 0;
  const hasPresetControl = Boolean(outputProfile.presets);
  const hasAdvancedControls = hasPixelFormatControl || hasPresetControl;

  const hasAdvancedError = Boolean(form.formState.errors.pix_fmt || form.formState.errors.preset);
  const isAdvancedOpen = showAdvanced || hasAdvancedError;
  const isLogsOpen = logsExpanded || isBusy || Boolean(ffmpeg.error);

  const sourceEvenWidth = sourceMeta?.width ? getDefaultOutputWidth(sourceMeta.width, 5000) : null;

  const advancedSummary = [
    hasPresetControl
      ? PRESET_SHORT_LABELS[watchedValues.preset ?? outputProfile.defaultPreset ?? "veryfast"]
      : null,
    hasPixelFormatControl ? (watchedValues.pix_fmt === "none" ? "自动像素" : watchedValues.pix_fmt) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const liveCommand = useMemo(() => {
    if (!showCommand) return "";
    const parsed = formSchema.safeParse(watchedValues);
    if (!parsed.success) return "";
    try {
      return generateFFmpegCommand(
        buildCommandParams(parsed.data, file, trim, parsed.data.output),
      ).command;
    } catch {
      return "";
    }
  }, [file, showCommand, trim, watchedValues]);

  useEffect(() => {
    if (!file) {
      setVideoSrc("");
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    setVideoSrc(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file]);

  useEffect(() => {
    const logElement = logRef.current;
    if (logElement) logElement.scrollTop = logElement.scrollHeight;
  }, [ffmpeg.logs]);

  const handleFormatChange = (nextFormatValue: string) => {
    const nextFormat = nextFormatValue as OutputFormat;
    const prevValues = form.getValues();
    const prevProfile = OUTPUT_PROFILES[prevValues.filetype];
    const nextProfile = OUTPUT_PROFILES[nextFormat];

    form.setValue("filetype", nextFormat, { shouldDirty: true });

    const nextRateControl = nextProfile.rateControlModes.includes(prevValues.rateControl)
      ? prevValues.rateControl
      : nextProfile.defaultRateControl;
    form.setValue("rateControl", nextRateControl, { shouldDirty: true, shouldValidate: true });

    const keepCompression =
      prevProfile.quality?.kind &&
      prevProfile.quality.kind === nextProfile.quality?.kind &&
      prevValues.compression >= nextProfile.quality.min &&
      prevValues.compression <= nextProfile.quality.max;
    form.setValue(
      "compression",
      keepCompression ? prevValues.compression : (nextProfile.quality?.defaultValue ?? 23),
      { shouldDirty: true, shouldValidate: true },
    );

    const keepPixelFormat =
      prevValues.pix_fmt && nextProfile.pixelFormats.includes(prevValues.pix_fmt);
    form.setValue(
      "pix_fmt",
      keepPixelFormat ? prevValues.pix_fmt : nextProfile.defaultPixelFormat,
      { shouldDirty: true, shouldValidate: true },
    );

    const keepLoop =
      prevProfile.loop &&
      nextProfile.loop &&
      prevValues.loop >= nextProfile.loop.min &&
      prevValues.loop <= nextProfile.loop.max;
    form.setValue("loop", keepLoop ? prevValues.loop : (nextProfile.loop?.defaultValue ?? 0), {
      shouldDirty: true,
      shouldValidate: true,
    });

    if (nextProfile.presets) {
      const keepPreset = prevValues.preset && nextProfile.presets.includes(prevValues.preset);
      form.setValue("preset", keepPreset ? prevValues.preset : nextProfile.defaultPreset, {
        shouldDirty: true,
      });
    }

    if (!isFrameRateSupported(nextProfile, prevValues.fps)) {
      form.setValue("fps", nextProfile.frameRate.defaultValue, {
        shouldDirty: true,
        shouldValidate: true,
      });
    }
  };

  const handleClipChange = useCallback((start: string, duration: string) => {
    setTrim(start && duration ? { start, duration } : null);
  }, []);

  const handleMetadataLoad = useCallback(
    (metadata: SourceVideoMetadata) => {
      setSourceMeta(metadata);
      if (metadata.width >= 16) {
        form.setValue("width", getDefaultOutputWidth(metadata.width), {
          shouldValidate: true,
        });
      }
    },
    [form],
  );

  const generateOnly = () => {
    setShowCommand(true);
    setActionMessage("FFmpeg 指令已生成，修改参数会实时更新");
    toast({
      title: "指令已生成",
      description: file ? "已使用当前文件与参数。" : "输入文件暂用 input.mp4 占位。",
    });
  };

  const convert = async (values: FormValues) => {
    if (!file) {
      toast({
        variant: "destructive",
        title: "请先选择视频",
        description: "转换需要本地视频；仅生成指令则不需要。",
      });
      return;
    }

    const result = generateFFmpegCommand(
      buildCommandParams(
        values,
        file,
        trim,
        `${values.output}${get24HourTimeStringSuffix()}`,
      ),
    );
    setShowCommand(true);
    const targetDuration =
      (trim?.duration ? parseTimecodeToSeconds(trim.duration) : null) ??
      sourceMeta?.duration ??
      undefined;

    try {
      const outputAsset = await ffmpeg.transcode(file, result.commandParts, {
        targetDuration,
      });
      setActionMessage(`转换完成 · ${formatFileSize(outputAsset.size)}`);
      toast({
        title: "转换完成",
        description: `${outputAsset.filename}（${formatFileSize(outputAsset.size)}）已开始下载。`,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        setActionMessage("任务已取消");
        return;
      }
      toast({
        variant: "destructive",
        title: "转换未完成",
        description:
          error instanceof Error ? error.message : "请查看错误信息，调整参数后重试。",
      });
    }
  };

  const handleFile = (nextFile: File) => {
    setFile(nextFile);
    setSourceMeta(null);
    setTrim(null);
    setShowCommand(false);
    setActionMessage("");
    ffmpeg.resetTaskState();
    form.setValue("output", getFilenameStem(nextFile.name), {
      shouldDirty: true,
      shouldValidate: true,
    });
  };

  const removeFile = () => {
    if (isBusy) return;
    setFile(null);
    setSourceMeta(null);
    setTrim(null);
    setShowCommand(false);
    setActionMessage("");
    ffmpeg.resetTaskState();
  };

  const copyCommand = async () => {
    if (!liveCommand) return;
    try {
      await navigator.clipboard.writeText(liveCommand);
      toast({ title: "已复制 FFmpeg 指令" });
    } catch {
      toast({ variant: "destructive", title: "复制失败", description: "请手动选择复制。" });
    }
  };

  const sizeDelta =
    file && ffmpeg.lastOutput ? formatSizeDelta(file.size, ffmpeg.lastOutput.size) : null;

  return (
    <div className="flex flex-1 flex-col lg:grid lg:h-full lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_23rem] lg:overflow-hidden">
      <section
        className="flex flex-col bg-muted/30 p-2.5 sm:p-3 lg:min-h-0 lg:min-w-0"
        aria-label="视频预览与剪辑"
      >
        {file && (
          <div className="mb-2 flex shrink-0 items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-foreground">{file.name}</p>
              <p className="truncate font-mono text-[10px] text-muted-foreground">
                {sourceMeta && sourceMeta.width > 0
                  ? `${sourceMeta.width}×${sourceMeta.height} · `
                  : ""}
                {formatFileSize(file.size)}
                {file.type ? ` · ${file.type}` : ""}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 shrink-0 px-2.5"
              disabled={isBusy}
              onClick={removeFile}
            >
              <Cross2Icon className="mr-1" />移除
            </Button>
          </div>
        )}
        <div className="lg:min-h-0 lg:flex-1">
          {file && videoSrc ? (
            <Suspense
              fallback={
                <div className="flex h-48 items-center justify-center rounded-lg border bg-card text-xs text-muted-foreground lg:h-full">
                  正在加载剪辑器…
                </div>
              }
            >
              <VideoClipper
                src={videoSrc}
                onClipChange={handleClipChange}
                onMetadataLoad={handleMetadataLoad}
              />
            </Suspense>
          ) : (
            <Dropzone onChange={handleFile} className="lg:h-full" />
          )}
        </div>
      </section>

      <aside
        className="flex flex-1 flex-col border-t bg-card lg:min-h-0 lg:min-w-0 lg:border-l lg:border-t-0"
        aria-label="输出参数"
      >
        <div className="flex h-10 shrink-0 items-center justify-between border-b px-3.5">
          <h1 className="text-sm font-semibold">输出参数</h1>
          <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className={`size-1.5 rounded-full ${engineStatus.tone}`} />
            {engineStatus.label}
          </span>
        </div>

        <div className="flex-1 p-3 lg:min-h-0 lg:overflow-y-auto lg:overscroll-contain">
          <Form {...form}>
            <form
              className="grid grid-cols-2 gap-x-3 gap-y-3"
              aria-label="FFmpeg 输出参数"
              onSubmit={(event) => event.preventDefault()}
            >
              <FormField
                control={form.control}
                name="filetype"
                render={({ field }) => (
                  <FormItem className="space-y-1.5">
                    <FormLabel className="text-xs">格式</FormLabel>
                    <FormControl>
                      <FileTypeSelector value={field.value} onValueChange={handleFormatChange} />
                    </FormControl>
                  </FormItem>
                )}
              />

              {hasMultipleRateControls && (
                <FormField
                  control={form.control}
                  name="rateControl"
                  render={({ field }) => (
                    <FormItem className="space-y-1.5">
                      <FormLabel className="text-xs">码率模式</FormLabel>
                      <Select
                        value={field.value}
                        onValueChange={(value) => field.onChange(value as RateControlMode)}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {outputProfile.rateControlModes.map((mode) => (
                            <SelectItem key={mode} value={mode}>
                              {mode === "quality"
                                ? "恒定质量"
                                : mode === "bitrate"
                                  ? "目标码率"
                                  : "无需设置"}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage className="text-[10px]" />
                    </FormItem>
                  )}
                />
              )}

              {!hasMultipleRateControls && hasBitrateControl && (
                <FormField
                  control={form.control}
                  name="bitrate"
                  render={({ field }) => (
                    <FormItem className="min-w-0 space-y-1.5">
                      <FormLabel className="text-xs">比特率</FormLabel>
                      <FormControl>
                        <BitRateSelector value={field.value} onValueChange={field.onChange} />
                      </FormControl>
                    </FormItem>
                  )}
                />
              )}

              {!hasMultipleRateControls && hasLoopControl && (
                <FormField
                  control={form.control}
                  name="loop"
                  render={({ field }) => (
                    <FormItem className="space-y-1.5">
                      <FormLabel className="text-xs">循环次数</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={outputProfile.loop?.min}
                          max={outputProfile.loop?.max}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage className="text-[10px]" />
                    </FormItem>
                  )}
                />
              )}

              <div className="col-span-2 -mt-1 flex items-center justify-between gap-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-[11px]">
                <span className="truncate font-mono text-foreground">
                  {outputProfile.videoCodec}
                  {outputProfile.audioCodec ? ` + ${outputProfile.audioCodec}` : " · 无音频"}
                </span>
                <span className="truncate text-muted-foreground">
                  {outputProfile.description}
                </span>
              </div>

              <FormField
                control={form.control}
                name="width"
                render={({ field }) => (
                  <FormItem className="space-y-1.5">
                    <FormLabel className="flex items-center justify-between text-xs">
                      <span>宽度 / px</span>
                      {sourceEvenWidth && Number(field.value) !== sourceEvenWidth && (
                        <button
                          type="button"
                          className="font-mono text-[10px] font-normal text-primary hover:underline"
                          onClick={() =>
                            form.setValue("width", sourceEvenWidth, {
                              shouldDirty: true,
                              shouldValidate: true,
                            })
                          }
                        >
                          原宽 {sourceEvenWidth}
                        </button>
                      )}
                    </FormLabel>
                    <FormControl><Input type="number" inputMode="numeric" {...field} /></FormControl>
                    <FormMessage className="text-[10px]" />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="fps"
                render={({ field }) => (
                  <FormItem className="space-y-1.5">
                    <FormLabel className="flex justify-between text-xs">
                      <span>帧率 / FPS</span>
                      {outputProfile.frameRate.allowedValues && (
                        <span className="font-normal text-muted-foreground">
                          {outputProfile.frameRate.allowedValues.join("/")}
                        </span>
                      )}
                    </FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={outputProfile.frameRate.min}
                        max={outputProfile.frameRate.max}
                        {...field}
                      />
                    </FormControl>
                    <FormMessage className="text-[10px]" />
                  </FormItem>
                )}
              />

              {hasMultipleRateControls && hasBitrateControl && (
                <FormField
                  control={form.control}
                  name="bitrate"
                  render={({ field }) => (
                    <FormItem className="col-span-2 min-w-0 space-y-1.5">
                      <FormLabel className="text-xs">比特率</FormLabel>
                      <FormControl>
                        <BitRateSelector value={field.value} onValueChange={field.onChange} />
                      </FormControl>
                    </FormItem>
                  )}
                />
              )}

              {hasQualityControl && outputProfile.quality && (
                <FormField
                  control={form.control}
                  name="compression"
                  render={({ field }) => (
                    <FormItem className="col-span-2 space-y-1.5">
                      <FormLabel className="flex justify-between text-xs">
                        <span>
                          {outputProfile.quality?.label}
                          <span className="ml-1 font-normal text-muted-foreground">
                            {outputProfile.quality?.lowerIsBetter ? "低值更清晰" : "高值更清晰"}
                          </span>
                        </span>
                        <span className="font-mono text-foreground">{field.value}</span>
                      </FormLabel>
                      <FormControl>
                        <Slider
                          className="compact-slider"
                          value={[field.value]}
                          max={outputProfile.quality?.max ?? 100}
                          min={outputProfile.quality?.min ?? 0}
                          step={outputProfile.quality?.step ?? 1}
                          onValueChange={([value]) => field.onChange(value)}
                        />
                      </FormControl>
                      <FormMessage className="text-[10px]" />
                    </FormItem>
                  )}
                />
              )}

              <FormField
                control={form.control}
                name="output"
                render={({ field }) => (
                  <FormItem className="col-span-2 space-y-1.5">
                    <FormLabel className="text-xs">输出文件名</FormLabel>
                    <FormControl>
                      <Input type="text" placeholder="output" autoComplete="off" {...field} />
                    </FormControl>
                    <FormMessage className="text-[10px]" />
                  </FormItem>
                )}
              />

              {hasAdvancedControls && (
                <div className="col-span-2 border-t pt-2.5">
                  <button
                    type="button"
                    className="flex w-full items-center justify-between py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                    aria-expanded={isAdvancedOpen}
                    onClick={() => setShowAdvanced((open) => !open)}
                  >
                    <span>高级参数</span>
                    <span className="flex items-center gap-1.5 font-mono text-[11px] font-normal">
                      <span>{advancedSummary}</span>
                      <ChevronDownIcon
                        className={cn(
                          "size-3.5 transition-transform",
                          isAdvancedOpen && "rotate-180",
                        )}
                      />
                    </span>
                  </button>

                  {isAdvancedOpen && (
                    <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-3">
                      {hasPresetControl && (
                        <FormField
                          control={form.control}
                          name="preset"
                          render={({ field }) => (
                            <FormItem className="min-w-0 space-y-1.5">
                              <FormLabel className="text-xs">编码速度</FormLabel>
                              <Select
                                value={field.value ?? outputProfile.defaultPreset ?? "veryfast"}
                                onValueChange={(value) => field.onChange(value as VideoPreset)}
                              >
                                <FormControl>
                                  <SelectTrigger>
                                    <SelectValue />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                  {H264_PRESETS.map((preset) => (
                                    <SelectItem key={preset} value={preset}>
                                      {PRESET_LABELS[preset]}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <FormMessage className="text-[10px]" />
                            </FormItem>
                          )}
                        />
                      )}

                      {hasPixelFormatControl && (
                        <FormField
                          control={form.control}
                          name="pix_fmt"
                          render={({ field }) => (
                            <FormItem
                              className={cn(
                                "min-w-0 space-y-1.5",
                                !hasPresetControl && "col-span-2",
                              )}
                            >
                              <FormLabel className="text-xs">像素格式</FormLabel>
                              <FormControl>
                                <ColorSpaceSelector
                                  value={field.value}
                                  onValueChange={field.onChange}
                                  allowedValues={outputProfile.pixelFormats}
                                />
                              </FormControl>
                              <FormMessage className="text-[10px]" />
                            </FormItem>
                          )}
                        />
                      )}
                    </div>
                  )}
                </div>
              )}
            </form>
          </Form>

          {ffmpeg.lastOutput && (
            <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/5 px-2.5 py-2">
              <div className="min-w-0">
                <p className="truncate font-mono text-[11px] font-medium text-foreground">
                  {ffmpeg.lastOutput.filename}
                </p>
                <p className="font-mono text-[10px] text-muted-foreground">
                  {formatFileSize(ffmpeg.lastOutput.size)}
                  {sizeDelta ? ` (${sizeDelta})` : ""}
                </p>
              </div>
              <Button type="button" variant="outline" size="sm" className="h-8 shrink-0 px-2.5 text-xs" asChild>
                <a href={ffmpeg.lastOutput.url} download={ffmpeg.lastOutput.filename}>
                  <DownloadIcon className="mr-1" />下载
                </a>
              </Button>
            </div>
          )}

          {ffmpeg.error && (
            <Alert variant="destructive" className="mt-3">
              <AlertTitle>FFmpeg 无法完成任务</AlertTitle>
              <AlertDescription className="break-words">{ffmpeg.error.message}</AlertDescription>
            </Alert>
          )}

          <section className="mt-3 overflow-hidden rounded-md border" aria-labelledby="logs-title">
            <button
              type="button"
              className="flex w-full items-center justify-between px-2.5 py-2 text-left lg:pointer-events-none"
              aria-expanded={isLogsOpen}
              onClick={() => setLogsExpanded((open) => !open)}
            >
              <h2 id="logs-title" className="text-xs font-medium">FFmpeg 日志</h2>
              <span className="flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                <span>{ffmpeg.logs.length > 0 ? `${ffmpeg.logs.length} lines` : "Waiting"}</span>
                <ChevronDownIcon
                  className={cn(
                    "size-3.5 transition-transform lg:hidden",
                    isLogsOpen && "rotate-180",
                  )}
                />
              </span>
            </button>
            <pre
              ref={logRef}
              role="log"
              aria-live="polite"
              aria-label="FFmpeg 实时日志"
              className={cn(
                "h-28 overflow-auto whitespace-pre-wrap break-words border-t bg-muted/50 p-2.5 font-mono text-[10px] leading-4 text-muted-foreground",
                !isLogsOpen && "hidden lg:block",
              )}
            >
              {ffmpeg.logs.length > 0 ? ffmpeg.logs.join("\n") : "等待开始转换…"}
            </pre>
          </section>

          {showCommand && (
            <section className="mt-3 overflow-hidden rounded-md border" aria-labelledby="command-title">
              <div className="flex items-center justify-between gap-2 border-b px-2.5 py-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <CheckCircledIcon className="shrink-0 text-primary" />
                  <h2 id="command-title" className="truncate text-xs font-medium">FFmpeg 指令</h2>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2"
                  disabled={!liveCommand}
                  onClick={copyCommand}
                  aria-label="复制 FFmpeg 指令"
                >
                  <CopyIcon />
                </Button>
              </div>
              <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-all bg-muted/50 p-2.5 font-mono text-[10px] leading-4 text-muted-foreground">
                <code>{liveCommand || "请先修正表单中的参数错误。"}</code>
              </pre>
            </section>
          )}
        </div>

        <div className="sticky bottom-0 z-20 shrink-0 space-y-2 border-t bg-card/95 px-3 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur lg:static lg:bg-card lg:p-3">
          {(isBusy || ffmpeg.progress > 0) && (
            <div className="space-y-1.5">
              <div className="flex justify-between font-mono text-[10px] text-muted-foreground">
                <span>{ffmpeg.isLoading ? "初始化引擎" : `${Math.round(ffmpeg.progress)}%`}</span>
                <span>{ffmpeg.isLoading ? "Local core" : `${Math.floor(ffmpeg.transcodedTime)}s`}</span>
              </div>
              <Progress
                value={ffmpeg.isLoading ? undefined : ffmpeg.progress}
                className={`h-1 ${ffmpeg.isLoading ? "indeterminate-progress" : ""}`}
              />
            </div>
          )}
          <div className="grid grid-cols-[0.85fr_1.15fr] gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-10 lg:h-8"
              onClick={form.handleSubmit(generateOnly)}
              disabled={ffmpeg.isDoing}
            >
              <CopyIcon className="mr-1.5" />生成指令
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-10 lg:h-8"
              onClick={form.handleSubmit(convert)}
              disabled={isBusy}
            >
              {isBusy ? <HugeiconsLoading03 className="mr-1.5 animate-spin" /> : <LightningBoltIcon className="mr-1.5" />}
              {ffmpeg.isLoading ? "加载引擎" : ffmpeg.isDoing ? "转换中" : "开始转换"}
            </Button>
          </div>
          {isBusy && (
            <Button type="button" variant="ghost" size="sm" className="h-8 w-full text-xs lg:h-7" onClick={ffmpeg.cancel}>
              <StopIcon className="mr-1.5" />取消任务
            </Button>
          )}
          {actionMessage && (
            <p className="truncate text-center font-mono text-[10px] text-muted-foreground" role="status" aria-live="polite">
              {actionMessage}
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}
