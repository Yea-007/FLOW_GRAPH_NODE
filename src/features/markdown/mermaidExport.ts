import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";

/** Copy plain text to the system clipboard with an execCommand fallback. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to execCommand when clipboard API rejects.
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return document.execCommand("copy");
  } finally {
    textarea.remove();
  }
}

function parseNumericLength(raw: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.endsWith("%")) return null;
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** Add XML namespace, explicit dimensions, and a paper backdrop for standalone export. */
export function normalizeStandaloneSvg(
  svgMarkup: string,
  backgroundColor: string,
): { svg: string; width: number; height: number } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, "image/svg+xml");
  const svgEl = doc.documentElement;
  if (!svgEl || svgEl.tagName.toLowerCase() !== "svg") {
    throw new Error("无效的 SVG 内容");
  }

  let viewBoxX = 0;
  let viewBoxY = 0;
  let width = 800;
  let height = 600;

  const viewBoxRaw = svgEl.getAttribute("viewBox");
  const viewBoxParts = viewBoxRaw?.trim().split(/[\s,]+/).map(Number) ?? [];
  if (viewBoxParts.length === 4 && viewBoxParts.every(Number.isFinite) && viewBoxParts[2] > 0 && viewBoxParts[3] > 0) {
    [viewBoxX, viewBoxY, width, height] = viewBoxParts;
  } else {
    const attrW = parseNumericLength(svgEl.getAttribute("width"));
    const attrH = parseNumericLength(svgEl.getAttribute("height"));
    if (attrW && attrH) {
      width = attrW;
      height = attrH;
    }
  }

  svgEl.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  svgEl.setAttribute("width", String(Math.ceil(width)));
  svgEl.setAttribute("height", String(Math.ceil(height)));

  const rect = doc.createElementNS("http://www.w3.org/2000/svg", "rect");
  rect.setAttribute("x", String(viewBoxX));
  rect.setAttribute("y", String(viewBoxY));
  rect.setAttribute("width", "100%");
  rect.setAttribute("height", "100%");
  rect.setAttribute("fill", backgroundColor);
  svgEl.insertBefore(rect, svgEl.firstChild);

  const svg = new XMLSerializer().serializeToString(svgEl);
  return { svg, width, height };
}

/** Rasterize standalone SVG markup into a high-DPI PNG blob. */
export async function svgToPngBlob(svgMarkup: string, backgroundColor: string, scale = 2): Promise<Blob> {
  const { svg, width, height } = normalizeStandaloneSvg(svgMarkup, backgroundColor);
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("无法将图表渲染为 PNG"));
    img.src = dataUrl;
  });

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width * scale));
  canvas.height = Math.max(1, Math.ceil(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建绘图上下文");
  ctx.fillStyle = backgroundColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("生成 PNG 失败"));
    }, "image/png");
  });
}

/** Copy rendered SVG as a 2x PNG image to the system clipboard. */
export async function copySvgAsPng(svgMarkup: string, backgroundColor: string): Promise<void> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
    throw new Error("当前环境不支持复制图片到剪贴板");
  }
  const blob = await svgToPngBlob(svgMarkup, backgroundColor, 2);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/** Export diagram to SVG or PNG via Tauri Save dialog or browser download fallback. */
export async function saveDiagramFile(
  format: "svg" | "png",
  svgMarkup: string,
  backgroundColor: string,
  baseName = "mermaid-diagram",
): Promise<boolean> {
  const bytes = format === "svg"
    ? new TextEncoder().encode(normalizeStandaloneSvg(svgMarkup, backgroundColor).svg)
    : new Uint8Array(await (await svgToPngBlob(svgMarkup, backgroundColor, 2)).arrayBuffer());

  if ("__TAURI_INTERNALS__" in window) {
    const path = await save({
      defaultPath: `${baseName}.${format}`,
      filters: [{ name: format === "svg" ? "SVG 矢量图" : "PNG 图片", extensions: [format] }],
    });
    if (typeof path !== "string") return false;
    await invoke("export_diagram_file", { path, dataBase64: bytesToBase64(bytes) });
    return true;
  }

  const mime = format === "svg" ? "image/svg+xml;charset=utf-8" : "image/png";
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${baseName}.${format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
