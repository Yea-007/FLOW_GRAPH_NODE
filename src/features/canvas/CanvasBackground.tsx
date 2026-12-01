import type { CSSProperties } from "react";
import type { CanvasBackground as Background } from "../notes/types";
import { imageTypes, isImageData, plainPaper, saveDefaultBackground } from "./canvasModel";

export function paperStyle(bg: Background, thumbnail = false): CSSProperties {
  const size = (bg.spacing ?? 20) * (thumbnail ? 0.33 : 1);
  const color = bg.lineColor ?? "var(--canvas-rule)";
  const line = `linear-gradient(${color} 1px, transparent 1px)`;
  const column = `linear-gradient(90deg, ${color} 1px, transparent 1px)`;
  const patterns = {
    plain: "none",
    ruled: line,
    grid: `${line}, ${column}`,
    dots: `radial-gradient(${color} 1px, transparent 1px)`,
  };
  return { backgroundImage: patterns[bg.pattern], backgroundSize: `${size}px ${size}px` };
}

export function paperImageStyle(bg: Background): CSSProperties {
  return {
    backgroundImage: isImageData(bg.image) ? `url("${bg.image}")` : undefined,
    backgroundSize: bg.fit === "tile" ? "auto" : bg.fit ?? "contain",
    backgroundRepeat: bg.fit === "tile" ? "repeat" : "no-repeat",
    backgroundPosition: bg.fit === "tile" ? "top left" : "top center",
    opacity: (bg.opacity ?? 30) / 100,
  };
}

export function CanvasBackgroundPanel({ background, onChange, onImage, notify, onClose }: {
  background: Background;
  onChange: (patch: Partial<Background>) => void;
  onImage: (file: File) => void;
  notify: (text: string) => void;
  onClose: () => void;
}) {
  const sample = (pattern: Background["pattern"], spacing: number, label: string) => (
    <button key={label} type="button" className="canvas-paper-option" title={label} aria-label={label}
      aria-pressed={background.pattern === pattern && (pattern === "plain" || (background.spacing ?? 20) === spacing)}
      onClick={() => onChange({ pattern, spacing })}>
      <span style={{ ...paperStyle({ ...background, pattern, spacing }, true), backgroundColor: background.color }}>
        {pattern === "plain" && "无"}
      </span>
    </button>
  );
  return <div className="canvas-panel canvas-paper-panel" aria-label="背景格式">
    <div className="canvas-panel-heading"><strong>设置背景格式</strong><button type="button" aria-label="关闭背景设置" onClick={onClose}>×</button></div>
    <fieldset>
      <legend>基准线</legend>
      <div className="canvas-paper-options">
        {sample("plain", 20, "无纹理")}
        {[14, 18, 24, 32].map((spacing, i) => sample("ruled", spacing, ["特密横线", "密横线", "标准横线", "疏横线"][i]))}
      </div>
    </fieldset>
    <fieldset>
      <legend>网格线</legend>
      <div className="canvas-paper-options">
        {[12, 16, 22, 30].map((spacing, i) => sample("grid", spacing, ["特密网格", "密网格", "标准网格", "疏网格"][i]))}
        {sample("dots", 20, "点阵")}
      </div>
    </fieldset>
    <div className="canvas-panel-row">
      <label>线条颜色 <input type="color" aria-label="线条颜色" value={background.lineColor ?? "#a3baa9"} onChange={e => onChange({ lineColor: e.target.value })} /></label>
      <label>页面颜色 <input type="color" aria-label="页面颜色" value={background.color ?? "#faf9f5"} onChange={e => onChange({ color: e.target.value })} /></label>
      <button type="button" onClick={() => onChange({ lineColor: undefined, color: undefined })}>主题颜色</button>
    </div>
    <div className="canvas-panel-row">
      <label className="canvas-file-choose">选择背景图 <input type="file" accept={imageTypes} onChange={e => {
        const file = e.target.files?.[0];
        if (file) onImage(file);
        e.target.value = "";
      }} /></label>
      {background.image && <button type="button" onClick={() => onChange({ image: undefined })}>移除背景图</button>}
    </div>
    {background.image && <div className="canvas-panel-row">
      <label>布局 <select value={background.fit ?? "contain"} onChange={e => onChange({ fit: e.target.value as Background["fit"] })}>
        <option value="contain">适应</option><option value="cover">铺满</option><option value="tile">平铺</option>
      </select></label>
      <label>不透明度 <input type="range" min="0" max="100" value={background.opacity ?? 30}
        onChange={e => onChange({ opacity: e.target.valueAsNumber })} /> {background.opacity ?? 30}%</label>
    </div>}
    <div className="canvas-panel-row">
      <button type="button" onClick={async () => {
        try { await saveDefaultBackground(background); notify("已用于以后新建的自由笔记。"); }
        catch { notify("无法保存新建笔记的默认背景。"); }
      }}>用作新建笔记默认背景</button>
      <button type="button" title="恢复本页背景" onClick={() => onChange({
        ...plainPaper, spacing: undefined, color: undefined, lineColor: undefined, image: undefined, fit: undefined, opacity: undefined,
      })}>恢复本页背景</button>
    </div>
  </div>;
}
