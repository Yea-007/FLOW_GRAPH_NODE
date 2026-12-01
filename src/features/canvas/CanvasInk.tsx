import type { CanvasPoint, CanvasStroke } from "../notes/types";
import { distanceToSegment, insidePolygon } from "./canvasModel";

export type CanvasTool = "write" | "select" | "lasso" | "pen" | "marker" | "eraser" | "space";

const palettes = [
  { name: "墨黑钢笔", color: "#242620", width: 3, tool: "pen" },
  { name: "朱红钢笔", color: "#ba3841", width: 3, tool: "pen" },
  { name: "青蓝钢笔", color: "#21667d", width: 4, tool: "pen" },
  { name: "黄色荧光笔", color: "#ffcf38", width: 16, tool: "marker" },
  { name: "青绿色荧光笔", color: "#53d7bb", width: 16, tool: "marker" },
] as const;

export function CanvasInkTools({ tool, choose, color, setColor, width, setWidth, ruler, toggleRuler, changePreset }: {
  tool: CanvasTool;
  choose: (tool: CanvasTool) => void;
  color: string;
  setColor: (color: string) => void;
  width: number;
  setWidth: (width: number) => void;
  ruler: boolean;
  toggleRuler: () => void;
  changePreset: (preset: typeof palettes[number]) => void;
}) {
  return <>
    <div className="canvas-tool-group">
      {([["write", "文字"], ["select", "选择"], ["lasso", "套索"], ["eraser", "橡皮擦"]] as const).map(([value, label]) =>
        <button type="button" key={value} aria-pressed={tool === value} onClick={() => choose(value)}>{label}</button>)}
    </div>
    <div className="canvas-tool-group">
      {palettes.map(preset => <button type="button" className="canvas-ink-swatch" key={preset.name} title={preset.name}
        aria-label={preset.name} aria-pressed={tool === preset.tool && color === preset.color} onClick={() => changePreset(preset)}>
        <span style={{ backgroundColor: preset.color, height: preset.tool === "marker" ? 8 : 3 }} />
      </button>)}
      <label>笔色 <input type="color" value={color} aria-label="笔色" onChange={e => setColor(e.target.value)} /></label>
      <select aria-label="笔粗" value={width} onChange={e => setWidth(Number(e.target.value))}>
        {[1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48].map(value => <option key={value} value={value}>{value} px</option>)}
      </select>
      <button type="button" aria-pressed={ruler} onClick={toggleRuler} title="将画笔限制为直线，按 Shift 吸附到 15°">直尺</button>
    </div>
  </>;
}

export function inkPath(points: CanvasPoint[]) {
  return points.length === 1 ? `M${points[0].x} ${points[0].y} l0.01 0`
    : points.map(({ x, y }, index) => `${index === 0 ? "M" : "L"}${x} ${y}`).join(" ");
}

export function InkStroke({ stroke }: { stroke: CanvasStroke }) {
  return <path d={inkPath(stroke.points)} fill="none" stroke={stroke.color} strokeWidth={stroke.width}
    strokeLinecap="round" strokeLinejoin="round" opacity={stroke.highlighter ? 0.33 : 1} />;
}

function segmentsCross(a: CanvasPoint, b: CanvasPoint, c: CanvasPoint, d: CanvasPoint) {
  const side = (p: CanvasPoint, start: CanvasPoint, end: CanvasPoint) =>
    (end.x - start.x) * (p.y - start.y) - (end.y - start.y) * (p.x - start.x);
  return side(c, a, b) * side(d, a, b) < 0 && side(a, c, d) * side(b, c, d) < 0;
}

export function eraseHit(stroke: CanvasStroke, from: CanvasPoint, to: CanvasPoint) {
  const threshold = 8 + stroke.width / 2;
  return stroke.points.some((point, index) => {
    const before = stroke.points[Math.max(0, index - 1)];
    return distanceToSegment(point, from, to) <= threshold
      || distanceToSegment(from, before, point) <= threshold
      || distanceToSegment(to, before, point) <= threshold
      || segmentsCross(before, point, from, to);
  });
}

export function lassoHit(stroke: CanvasStroke, polygon: CanvasPoint[]) {
  const previous = (index: number) => polygon[(index + polygon.length - 1) % polygon.length];
  return stroke.points.some((point, index) => insidePolygon(point, polygon)
    || (index > 0 && polygon.some((edge, edgeIndex) => segmentsCross(stroke.points[index - 1], point, previous(edgeIndex), edge))));
}

export function strokeBounds(strokes: CanvasStroke[]) {
  let x = Infinity, y = Infinity, right = 0, bottom = 0;
  for (const stroke of strokes) {
    for (const point of stroke.points) {
      x = Math.min(x, point.x - stroke.width / 2);
      y = Math.min(y, point.y - stroke.width / 2);
      right = Math.max(right, point.x + stroke.width / 2);
      bottom = Math.max(bottom, point.y + stroke.width / 2);
    }
  }
  return { x, y, right, bottom };
}
