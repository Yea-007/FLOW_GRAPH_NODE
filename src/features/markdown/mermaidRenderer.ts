import type { MermaidThemeConfig } from "./mermaidTheme";

export interface MermaidApi {
  initialize: (config: Record<string, unknown>) => void;
  render: (id: string, text: string, container?: HTMLElement) => Promise<{ svg: string }>;
}

const MAX_CACHE_SIZE = 100;
const svgCache = new Map<string, string>();
let renderQueue: Promise<unknown> = Promise.resolve();
let renderSeq = 0;

const defaultMermaidLoader = () => import("mermaid").then((mod) => mod.default as MermaidApi);
let mermaidLoader: () => Promise<MermaidApi> = defaultMermaidLoader;

const DIAGRAM_KIND_LABELS: Record<string, string> = {
  flowchart: "流程图",
  graph: "流程图",
  sequencediagram: "时序图",
  mindmap: "思维导图",
  statediagram: "状态图",
  "statediagram-v2": "状态图",
  classdiagram: "类图",
  erdiagram: "ER 图",
  gantt: "甘特图",
  timeline: "时间线",
  pie: "饼图",
  quadrantchart: "象限图",
  journey: "用户旅程",
  gitgraph: "Git 分支图",
};

/** Identify the human-friendly Chinese diagram type from Mermaid source. */
export function detectMermaidKind(code: string): string {
  const stripped = code
    .replace(/^\s*%%\{[\s\S]*?\}%%\s*/gm, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("%%"));
  const firstToken = stripped[0]?.split(/[\s(]+/)[0]?.toLowerCase() ?? "";
  return DIAGRAM_KIND_LABELS[firstToken] ?? "Mermaid 图表";
}

/** Override the lazy Mermaid loader in unit tests. */
export function setMermaidLoaderForTests(loader: (() => Promise<MermaidApi>) | null): void {
  mermaidLoader = loader ?? defaultMermaidLoader;
}

function cacheKey(code: string, themeKey: string): string {
  return `${themeKey}\0${code}`;
}

export function getCachedMermaidSvg(code: string, themeKey: string): string | undefined {
  const key = cacheKey(code, themeKey);
  const hit = svgCache.get(key);
  if (hit !== undefined) {
    svgCache.delete(key);
    svgCache.set(key, hit);
  }
  return hit;
}

function setCachedMermaidSvg(code: string, themeKey: string, svg: string): void {
  const key = cacheKey(code, themeKey);
  if (svgCache.has(key)) svgCache.delete(key);
  svgCache.set(key, svg);
  if (svgCache.size > MAX_CACHE_SIZE) {
    const oldestKey = svgCache.keys().next().value;
    if (oldestKey !== undefined) svgCache.delete(oldestKey);
  }
}

export function clearMermaidCache(): void {
  svgCache.clear();
}

export function formatMermaidError(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "图表语法解析失败";
  const firstLine = raw.split(/\r?\n/).find((line) => line.trim().length > 0)?.trim() ?? "图表语法解析失败";
  return firstLine.length > 180 ? firstLine.slice(0, 177) + "..." : firstLine;
}

/** Render Mermaid source to themed SVG, serialized so global `initialize` never races. */
export function renderMermaidSvg(code: string, theme: MermaidThemeConfig): Promise<string> {
  const cached = getCachedMermaidSvg(code, theme.key);
  if (cached !== undefined) return Promise.resolve(cached);

  const task = renderQueue.then(async () => {
    const secondHit = getCachedMermaidSvg(code, theme.key);
    if (secondHit !== undefined) return secondHit;

    const mermaid = await mermaidLoader();
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      suppressErrorRendering: true,
      theme: "base",
      themeVariables: theme.themeVariables,
      htmlLabels: false,
      flowchart: { htmlLabels: false, useMaxWidth: true },
    });

    const renderId = `floral-mermaid-${++renderSeq}`;
    const container = document.createElement("div");
    container.style.position = "fixed";
    container.style.left = "-99999px";
    container.style.top = "-99999px";
    container.style.visibility = "hidden";
    container.style.pointerEvents = "none";
    document.body.appendChild(container);

    try {
      const { svg } = await mermaid.render(renderId, code, container);
      setCachedMermaidSvg(code, theme.key, svg);
      return svg;
    } finally {
      container.remove();
      document.getElementById(`d${renderId}`)?.remove();
    }
  });

  renderQueue = task.catch(() => {});
  return task;
}
