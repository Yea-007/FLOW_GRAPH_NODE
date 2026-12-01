import type { CanvasBackground, CanvasContent, CanvasFile, CanvasPoint } from "../notes/types";

export const plainPaper: CanvasBackground = { pattern: "plain" };
export const legacyPaper: CanvasBackground = { pattern: "dots", spacing: 20 };
export const imageTypes = "image/png,image/jpeg,image/webp,image/gif,image/bmp";
export const minHeight = 48;
export const minWidth = 80;
export const maxCoordinate = 4_294_967_295;

export function pixel(value: number, minimum = 0) {
  return Math.min(maxCoordinate, Math.max(minimum, Math.round(value)));
}

export function canvasContent(file: CanvasFile): CanvasContent {
  const { boxes, background, items, strokes } = file;
  return { boxes, background: background ?? (file.version === 1 ? legacyPaper : undefined), items, strokes };
}

export function canvasSummary(doc: CanvasContent) {
  const items = (doc.items ?? []).map(item => ({
    x: item.x, y: item.y,
    text: "name" in item ? item.name : item.type === "formula" ? item.source : item.cells.map(row => row.join(" ")).join("\n"),
  }));
  return [...doc.boxes, ...items].sort((a, b) => a.y - b.y || a.x - b.x).map(item => item.text).join("\n");
}

function paperPreferences<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const request = indexedDB.open("floral-canvas-preferences", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("settings");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction("settings", mode);
      const result = operation(transaction.objectStore("settings"));
      transaction.oncomplete = () => { database.close(); resolve(result.result); };
      transaction.onabort = () => { database.close(); reject(transaction.error); };
    };
  });
}

export async function readDefaultBackground(): Promise<CanvasBackground | undefined> {
  try { return await paperPreferences("readonly", store => store.get("background")); }
  catch { return undefined; }
}

export function saveDefaultBackground(background: CanvasBackground) {
  return paperPreferences("readwrite", store => store.put(background, "background"));
}

export function isImageData(value?: string): value is string {
  return !!value && /^data:image\/(png|jpeg|webp|gif|bmp);base64,[a-z\d+/=]+$/i.test(value);
}

export function readAsset(file: File, image: boolean): Promise<string> {
  if (file.size > 10 * 1024 * 1024) return Promise.reject(new Error("单个文件最大为 10 MB。"));
  if (image && !imageTypes.split(",").includes(file.type)) {
    return Promise.reject(new Error("请选择 PNG、JPEG、WebP、GIF 或 BMP 图片。"));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("无法读取所选文件。"));
    reader.onload = () => {
      const data = String(reader.result);
      if (image && !isImageData(data)) { reject(new Error("无法读取所选图片。")); return; }
      resolve(image ? data : data.slice(data.indexOf(",") + 1));
    };
    reader.readAsDataURL(file);
  });
}

export function downloadAttachment(name: string, data: string) {
  const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.download = name;
  link.href = url;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function insertSpace(doc: CanvasContent, y: number, distance: number): CanvasContent {
  const shift = <T extends CanvasPoint>(item: T): T => item.y >= y ? { ...item, y: pixel(item.y + distance) } : item;
  return {
    ...doc,
    boxes: doc.boxes.map(shift),
    items: doc.items?.map(shift),
    strokes: doc.strokes?.map(stroke => stroke.points.every(point => point.y >= y)
      ? { ...stroke, points: stroke.points.map(shift) } : stroke),
  };
}

export function distanceToSegment(p: CanvasPoint, a: CanvasPoint, b: CanvasPoint) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const projection = (dx || dy) ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(p.x - a.x - projection * dx, p.y - a.y - projection * dy);
}

export function insidePolygon(p: CanvasPoint, polygon: CanvasPoint[]) {
  let inside = false;
  let a = polygon[polygon.length - 1];
  for (const b of polygon) {
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    a = b;
  }
  return inside;
}

export function parseSheet(input: string, separator: "," | "\t") {
  const rows: string[][] = [[]];
  let field = "", quoted = false;
  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    if (char === '"') {
      if (quoted && input[index + 1] === '"') { field += '"'; index++; }
      else if (quoted || field === "") quoted = !quoted;
      else field += char;
    } else if (!quoted && (char === separator || char === "\r" || char === "\n")) {
      rows[rows.length - 1].push(field);
      field = "";
      if (char !== separator) {
        if (char === "\r" && input[index + 1] === "\n") index++;
        if (index < input.length - 1) rows.push([]);
      }
    } else field += char;
  }
  if (quoted) throw new Error("电子表格中有未闭合的引号。");
  if (field || !/[\r\n]$/.test(input)) rows[rows.length - 1].push(field);
  const columns = rows.reduce((max, row) => Math.max(max, row.length), 1);
  if (rows.length > 200 || columns > 40) throw new Error("电子表格最多支持 200 行、40 列。");
  return rows.map(row => Array.from({ length: columns }, (_, column) => row[column] ?? ""));
}
