import { useLayoutEffect, useRef } from "react";
import type { FormEvent } from "react";
import katex from "katex";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { CanvasItem } from "../notes/types";
import { downloadAttachment, imageTypes, isImageData } from "./canvasModel";

type Geometry = "id" | "x" | "y" | "width" | "height" | "layer";
type Draft<T> = T extends CanvasItem ? Omit<T, Geometry> : never;
export type ItemDraft = Draft<CanvasItem>;
export type FileAction = "image" | "attachment" | "printout" | "sheet";
export type InsertPanel = "table" | "link" | "formula" | "symbols" | "template" | "capture" | "date";

export const templates = {
  "课堂笔记": ["主题", "课堂要点", "例题与解答", "待复习"],
  "会议记录": ["会议主题", "讨论事项", "结论", "待办与负责人"],
  "周计划": ["本周目标", "本周安排", "待办事项", "周总结"],
};

export function CanvasInsertTools({ addText, open, onFile, toggleSpace, space, mobile }: {
  addText: () => void;
  open: (panel: InsertPanel) => void;
  onFile: (file: File, kind: FileAction) => void;
  toggleSpace: () => void;
  space: boolean;
  mobile?: boolean;
}) {
  const file = (name: string, kind: FileAction, accept?: string, hint?: string) => (
    <label className="canvas-file-choose" title={hint}>{name}<input type="file" accept={accept} onChange={e => {
      if (e.target.files?.[0]) onFile(e.target.files[0], kind);
      e.target.value = "";
    }} /></label>
  );
  const button = (name: string, panel: InsertPanel) => <button type="button" onClick={() => open(panel)}>{name}</button>;
  return <>
    <div className="canvas-tool-group">
      <button type="button" className="primary-action" onClick={addText}>＋ 添加文字框</button>
      {button("表格", "table")}
      <button type="button" aria-pressed={space} onClick={toggleSpace}>↕ 插入空间</button>
      {file("图片", "image", imageTypes)}
      {file("文件附件", "attachment")}
      {!mobile && file("文件打印样式", "printout", `${imageTypes},.pdf`, "插入 PDF 页面或图片")}
      {file("电子表格", "sheet", ".xlsx,.csv,.tsv", "导入 XLSX 首个工作表、CSV 或 TSV")}
      {!mobile && button("屏幕剪辑", "capture")}
    </div>
    <div className="canvas-tool-group">
      {button("页面模板", "template")}
      {button("链接", "link")}
      {button("日期和时间", "date")}
      {button("符号", "symbols")}
      {button("公式", "formula")}
    </div>
  </>;
}

export function CanvasInsertPanel({ panel, close, insert, insertText, insertTemplate, notify }: {
  panel: InsertPanel;
  close: () => void;
  insert: (item: ItemDraft) => void;
  insertText: (text: string) => void;
  insertTemplate: (name: keyof typeof templates) => void;
  notify: (message: string) => void;
}) {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    if (panel === "table") {
      const rows = Number(values.get("rows")), cols = Number(values.get("cols"));
      insert({ type: "table", cells: Array.from({ length: rows }, () => Array<string>(cols).fill("")) });
    }
    if (panel === "link") {
      try {
        const url = new URL(String(values.get("url")));
        if (!["http:", "https:"].includes(url.protocol)) throw new Error();
        insert({ type: "link", name: String(values.get("label")).trim() || url.hostname, url: url.href });
      } catch { notify("请输入有效的 HTTP 或 HTTPS 链接。"); return; }
    }
    if (panel === "formula") {
      const source = String(values.get("source")).trim();
      if (!source) return;
      try { katex.renderToString(source, { throwOnError: true }); }
      catch { notify("公式语法无效，请检查 LaTeX 写法。"); return; }
      insert({ type: "formula", source });
    }
    close();
  }

  const titles = { table: "插入表格", link: "插入链接", formula: "插入公式", symbols: "插入符号",
    template: "页面模板", capture: "屏幕剪辑", date: "插入日期和时间" };
  const date = new Date();
  const text = (value: string) => { insertText(value); close(); };
  return <div className="canvas-panel" aria-label={titles[panel]}>
    <div className="canvas-panel-heading"><strong>{titles[panel]}</strong><button type="button" aria-label={`关闭${titles[panel]}`} onClick={close}>×</button></div>
    {panel === "capture" && <p>按 <kbd>Win</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> 截图，回到此处按 <kbd>Ctrl</kbd> + <kbd>V</kbd> 插入。</p>}
    {panel === "template" && <div className="canvas-panel-row">{(Object.keys(templates) as (keyof typeof templates)[]).map(name =>
      <button type="button" key={name} onClick={() => { insertTemplate(name); close(); }}>{name}</button>)}</div>}
    {panel === "symbols" && <div className="canvas-symbols">{[..."✓✗★→←↑↓↔±×÷≈≠∞≤≥πΩ℃°①②③"].map(symbol =>
      <button type="button" key={symbol} onClick={() => text(symbol)}>{symbol}</button>)}</div>}
    {panel === "date" && <div className="canvas-panel-row">
      <button type="button" onClick={() => text(date.toLocaleDateString("zh-CN"))}>日期</button>
      <button type="button" onClick={() => text(date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }))}>时间</button>
      <button type="button" onClick={() => text(date.toLocaleString("zh-CN"))}>日期和时间</button>
    </div>}
    {["table", "link", "formula"].includes(panel) && <form className="canvas-panel-row" onSubmit={submit}>
      {panel === "table" && <>
        <label>行 <input name="rows" type="number" min={1} max={200} defaultValue={3} required /></label>
        <label>列 <input name="cols" type="number" min={1} max={40} defaultValue={3} required /></label>
      </>}
      {panel === "link" && <>
        <label>显示文字 <input name="label" type="text" placeholder="可选" /></label>
        <label>网址 <input name="url" type="url" placeholder="https://…" required /></label>
      </>}
      {panel === "formula" && <label>LaTeX <input name="source" type="text" maxLength={4000} required /></label>}
      <button type="submit">插入</button>
    </form>}
  </div>;
}

function Formula({ source }: { source: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (ref.current) katex.render(source, ref.current, { throwOnError: false, displayMode: true, maxExpand: 100 });
  }, [source]);
  return <div ref={ref} />;
}

export function CanvasItemBody({ item, onCell, notify, openLink, saveAttachment = downloadAttachment }: {
  item: CanvasItem;
  onCell?: (row: number, column: number, text: string) => void;
  notify: (message: string) => void;
  openLink?: (url: string) => void;
  saveAttachment?: (name: string, data: string) => void;
}) {
  if (item.type === "image" || item.type === "printout") {
    return isImageData(item.data) && <img src={item.data} alt={item.name} draggable={false} />;
  }
  if (item.type === "attachment") return <button type="button" className="canvas-item-action" title={item.name} onClick={() => {
    try { saveAttachment(item.name, item.data); } catch { notify("无法读取附件。"); }
  }}>↓ {item.name}</button>;
  if (item.type === "link") return <button type="button" className="canvas-item-action" title={item.url} onClick={() => {
    if (!/^https?:\/\//.test(item.url)) return;
    if (openLink) openLink(item.url);
    else void openUrl(item.url).catch(() => notify("无法打开链接。"));
  }}>↗ {item.name}</button>;
  if (item.type === "formula") return <Formula source={item.source} />;
  if (item.type === "table") return <table aria-label="画布表格"><tbody>{item.cells.map((row, r) =>
    <tr key={r}>{row.map((cell, c) => <td key={c}>{onCell ? <input aria-label={`第 ${r + 1} 行第 ${c + 1} 列`}
      value={cell} onChange={e => onCell(r, c, e.target.value)} /> : cell}</td>)}</tr>)}</tbody></table>;
  return null;
}
