import { memo, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from "react";
import { copySvgAsPng, copyTextToClipboard, saveDiagramFile } from "./mermaidExport";
import {
  detectMermaidKind,
  formatMermaidError,
  getCachedMermaidSvg,
  renderMermaidSvg,
} from "./mermaidRenderer";
import { useMermaidTheme } from "./mermaidTheme";

interface MermaidDiagramProps {
  code: string;
  previewLine?: number;
}

interface RenderState {
  svg: string | null;
  error: string | null;
  loading: boolean;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

export const MermaidDiagram = memo(function MermaidDiagram({ code, previewLine }: MermaidDiagramProps) {
  const trimmed = code.trim();
  const theme = useMermaidTheme();
  const kindLabel = detectMermaidKind(trimmed);
  const cachedSvg = trimmed ? getCachedMermaidSvg(trimmed, theme.key) : undefined;

  const [renderState, setRenderState] = useState<RenderState>(() => ({
    svg: cachedSvg ?? null,
    error: null,
    loading: Boolean(trimmed && !cachedSvg),
  }));
  const [showSource, setShowSource] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });

  const hasSvgRef = useRef(Boolean(cachedSvg));
  const prevThemeKeyRef = useRef(theme.key);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const didDragRef = useRef(false);

  const displaySvg = cachedSvg ?? renderState.svg;
  const activeError = cachedSvg ? null : renderState.error;
  const isLoading = cachedSvg ? false : renderState.loading;

  const showFeedback = useCallback((message: string) => {
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    setFeedback(message);
    feedbackTimerRef.current = window.setTimeout(() => {
      setFeedback(null);
      feedbackTimerRef.current = null;
    }, 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!trimmed) {
      hasSvgRef.current = false;
      setRenderState({ svg: null, error: null, loading: false });
      return;
    }

    const hit = getCachedMermaidSvg(trimmed, theme.key);
    if (hit !== undefined) {
      hasSvgRef.current = true;
      prevThemeKeyRef.current = theme.key;
      setRenderState({ svg: hit, error: null, loading: false });
      return;
    }

    let cancelled = false;
    const immediate = !hasSvgRef.current || prevThemeKeyRef.current !== theme.key;
    prevThemeKeyRef.current = theme.key;

    setRenderState((prev) => ({
      svg: prev.svg,
      error: prev.error,
      loading: true,
    }));

    const runRender = () => {
      renderMermaidSvg(trimmed, theme).then(
        (svg) => {
          if (cancelled) return;
          hasSvgRef.current = true;
          setRenderState({ svg, error: null, loading: false });
        },
        (err) => {
          if (cancelled) return;
          setRenderState((prev) => ({
            svg: prev.svg,
            error: formatMermaidError(err),
            loading: false,
          }));
        },
      );
    };

    if (immediate) {
      runRender();
      return () => {
        cancelled = true;
      };
    }

    const timer = window.setTimeout(runRender, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmed, theme]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handlePointerDown = (event: globalThis.MouseEvent) => {
      if (!exportMenuRef.current?.contains(event.target as Node | null)) {
        setExportMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setExportMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [exportMenuOpen]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setLightboxOpen(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [lightboxOpen]);

  const openLightbox = useCallback(() => {
    if (!displaySvg) return;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    didDragRef.current = false;
    setLightboxOpen(true);
  }, [displaySvg]);

  const handleCopySource = useCallback(async () => {
    if (!trimmed) return;
    const ok = await copyTextToClipboard(trimmed);
    showFeedback(ok ? "已复制源码" : "复制失败");
  }, [showFeedback, trimmed]);

  const handleCopyErrorAndSource = useCallback(async () => {
    if (!trimmed) return;
    const text = [
      "Mermaid 图表渲染报错：",
      activeError ?? "语法解析失败",
      "",
      "```mermaid",
      trimmed,
      "```",
    ].join("\n");
    const ok = await copyTextToClipboard(text);
    showFeedback(ok ? "已复制报错与源码" : "复制失败");
  }, [activeError, showFeedback, trimmed]);

  const handleCopyImage = useCallback(async () => {
    if (!displaySvg) return;
    try {
      await copySvgAsPng(displaySvg, theme.background);
      showFeedback("已复制图片");
    } catch {
      showFeedback("复制图片失败");
    }
  }, [displaySvg, showFeedback, theme.background]);

  const handleExport = useCallback(async (format: "svg" | "png") => {
    setExportMenuOpen(false);
    if (!displaySvg) return;
    try {
      const saved = await saveDiagramFile(format, displaySvg, theme.background, "floral-diagram");
      if (saved) showFeedback(`已导出 ${format.toUpperCase()}`);
    } catch {
      showFeedback("导出失败");
    }
  }, [displaySvg, showFeedback, theme.background]);

  const handleWheel = useCallback((event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    const delta = event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
    setZoom((prev) => clampZoom(prev + delta));
  }, []);

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    dragStartRef.current = { x: event.clientX, y: event.clientY, panX: pan.x, panY: pan.y };
    didDragRef.current = false;
  }, [pan.x, pan.y]);

  const handlePointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.hypot(dx, dy) > 4) didDragRef.current = true;
    setPan({ x: start.panX + dx, y: start.panY + dy });
  }, []);

  const handlePointerUp = useCallback(() => {
    dragStartRef.current = null;
  }, []);

  const handleBackdropClick = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }
    if (event.target === event.currentTarget) {
      setLightboxOpen(false);
    }
  }, []);

  const statusText = feedback
    ?? (activeError ? "语法待修正" : isLoading ? "渲染中…" : null);

  return (
    <div
      data-preview-line={previewLine}
      data-mermaid-diagram="true"
      className="mermaid-card my-4 rounded-lg border border-paper-deep/60 bg-cloud/70 overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-paper-deep/40 bg-paper-warm/45">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[11px] font-medium text-bamboo px-1.5 py-0.5 rounded bg-bamboo-mist/70 shrink-0">
            {kindLabel}
          </span>
          {statusText && (
            <span
              role="status"
              className={`text-[11px] truncate ${activeError && !feedback ? "text-amber-700 dark:text-amber-300" : "text-ink-faint"}`}
            >
              {statusText}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowSource((prev) => !prev)}
            className="px-2 py-0.5 text-[11px] rounded text-ink-soft hover:text-ink hover:bg-paper-deep/40 transition-colors cursor-pointer"
          >
            {showSource ? "图表" : "源码"}
          </button>
          <button
            type="button"
            disabled={!displaySvg}
            onClick={openLightbox}
            className="px-2 py-0.5 text-[11px] rounded text-ink-soft hover:text-ink hover:bg-paper-deep/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            放大
          </button>
          <button
            type="button"
            disabled={!trimmed}
            onClick={handleCopySource}
            className="px-2 py-0.5 text-[11px] rounded text-ink-soft hover:text-ink hover:bg-paper-deep/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            复制
          </button>
          <button
            type="button"
            disabled={!displaySvg}
            onClick={handleCopyImage}
            className="px-2 py-0.5 text-[11px] rounded text-ink-soft hover:text-ink hover:bg-paper-deep/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            复制图
          </button>
          <div ref={exportMenuRef} className="relative">
            <button
              type="button"
              disabled={!displaySvg}
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
              onClick={() => setExportMenuOpen((prev) => !prev)}
              className="px-2 py-0.5 text-[11px] rounded text-ink-soft hover:text-ink hover:bg-paper-deep/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              导出
            </button>
            {exportMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full mt-1 z-30 min-w-[96px] p-1 rounded-md border border-paper-deep bg-cloud shadow-md grid gap-0.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleExport("png")}
                  className="text-left px-2.5 py-1 text-[11px] rounded text-ink-soft hover:text-ink hover:bg-paper-warm cursor-pointer"
                >
                  导出 PNG
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => handleExport("svg")}
                  className="text-left px-2.5 py-1 text-[11px] rounded text-ink-soft hover:text-ink hover:bg-paper-warm cursor-pointer"
                >
                  导出 SVG
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {!trimmed ? (
        <div className="px-4 py-6 text-center text-[12px] text-ink-ghost">
          在 mermaid 代码块中输入图表语法即可预览
        </div>
      ) : showSource ? (
        <pre className="m-0 px-4 py-3 overflow-x-auto bg-paper-warm/40">
          <code className="text-[12px] font-mono text-ink-soft leading-[1.8] whitespace-pre">{trimmed}</code>
        </pre>
      ) : (
        <div>
          {activeError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-paper-deep/40 bg-danger-bg text-[12px] text-ink-soft"
            >
              <span className="min-w-0 flex-1 break-words">图表语法有误：{activeError}</span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleCopyErrorAndSource}
                  className="px-2 py-0.5 text-[11px] rounded border border-paper-deep bg-cloud text-ink hover:bg-paper-warm cursor-pointer"
                >
                  复制报错与源码
                </button>
                {displaySvg && (
                  <button
                    type="button"
                    onClick={() => setShowSource(true)}
                    className="px-2 py-0.5 text-[11px] rounded border border-paper-deep bg-cloud text-ink hover:bg-paper-warm cursor-pointer"
                  >
                    查看源码
                  </button>
                )}
              </div>
            </div>
          )}

          {displaySvg ? (
            <div
              role="button"
              tabIndex={0}
              title="点击放大查看"
              aria-label="点击放大查看图表"
              onClick={openLightbox}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  openLightbox();
                }
              }}
              className={`p-3 overflow-x-auto cursor-zoom-in transition-opacity ${activeError ? "opacity-65" : ""}`}
            >
              <div className="mermaid-svg" dangerouslySetInnerHTML={{ __html: displaySvg }} />
            </div>
          ) : activeError ? (
            <pre className="m-0 px-4 py-3 overflow-x-auto bg-paper-warm/40">
              <code className="text-[12px] font-mono text-ink-soft leading-[1.8] whitespace-pre">{trimmed}</code>
            </pre>
          ) : (
            <div className="px-4 py-6 text-center text-[12px] text-ink-ghost">
              正在渲染图表…
            </div>
          )}
        </div>
      )}

      {lightboxOpen && displaySvg && createPortal(
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`${kindLabel}大图预览`}
          className="fixed inset-0 z-50 flex flex-col bg-black/70 backdrop-blur-[2px]"
        >
          <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-paper-deep/40 bg-paper text-ink shrink-0">
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-medium text-bamboo">{kindLabel}</span>
              {feedback && <span className="text-[11px] text-ink-faint">{feedback}</span>}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="缩小"
                onClick={() => setZoom((prev) => clampZoom(prev - ZOOM_STEP))}
                className="px-2 py-1 text-[12px] rounded border border-paper-deep bg-cloud hover:bg-paper-warm cursor-pointer"
              >
                −
              </button>
              <span className="text-[12px] font-mono tabular-nums min-w-[46px] text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="放大"
                onClick={() => setZoom((prev) => clampZoom(prev + ZOOM_STEP))}
                className="px-2 py-1 text-[12px] rounded border border-paper-deep bg-cloud hover:bg-paper-warm cursor-pointer"
              >
                +
              </button>
              <button
                type="button"
                onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}
                className="px-2 py-1 text-[12px] rounded border border-paper-deep bg-cloud hover:bg-paper-warm cursor-pointer"
              >
                重置
              </button>
              <button
                type="button"
                onClick={handleCopyImage}
                className="px-2.5 py-1 text-[12px] rounded border border-paper-deep bg-cloud hover:bg-paper-warm cursor-pointer"
              >
                复制图
              </button>
              <button
                type="button"
                onClick={() => handleExport("png")}
                className="px-2.5 py-1 text-[12px] rounded border border-paper-deep bg-cloud hover:bg-paper-warm cursor-pointer"
              >
                导出 PNG
              </button>
              <button
                type="button"
                onClick={() => handleExport("svg")}
                className="px-2.5 py-1 text-[12px] rounded border border-paper-deep bg-cloud hover:bg-paper-warm cursor-pointer"
              >
                导出 SVG
              </button>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                className="px-2.5 py-1 text-[12px] rounded bg-bamboo text-white hover:bg-bamboo-light cursor-pointer"
              >
                关闭
              </button>
            </div>
          </div>

          <div
            data-testid="mermaid-lightbox-viewport"
            onWheel={handleWheel}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onDoubleClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}
            onClick={handleBackdropClick}
            className="flex-1 overflow-hidden flex items-center justify-center p-6 cursor-grab active:cursor-grabbing select-none"
          >
            <div
              onClick={(event) => event.stopPropagation()}
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: "center center",
              }}
              className="mermaid-lightbox-svg rounded-lg bg-cloud p-6 shadow-2xl border border-paper-deep/50"
              dangerouslySetInnerHTML={{ __html: displaySvg }}
            />
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
});
