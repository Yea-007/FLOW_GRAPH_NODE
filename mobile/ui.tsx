import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { CanvasEditor } from "../src/features/canvas/CanvasEditor";
import { ContentHistory } from "../src/features/markdown/contentHistory";
import { CanvasText, readCanvasText } from "../src/features/canvas/CanvasText";
import { canvasSummary, legacyPaper, readDefaultBackground } from "../src/features/canvas/canvasModel";
import type { CanvasContent } from "../src/features/notes/types";
import { countNoteChars, getDisplayTitle, isConflictCopy } from "../src/features/notes/noteUtils";
import { libraryRows } from "./libraryTree";
import type { Entry } from "./libraryTree";
import { MarkdownReading } from "./MarkdownReading";
import "katex/dist/katex.min.css";
import "./ui.css";

interface Page extends CanvasContent {
  id: string; kind: "markdown" | "canvas"; title: string; content: string; updated: number;
}
interface Native {
  list(): string; search?(query: string): string; read(id: string): string; save(page: string): string; remove(id: string): string;
  imageReferences(id: string): string;
  updates(): void; sync(): void; version(): string; openLink(url: string): void;
  saveAttachment(name: string, data: string): void;
}
type MobilePalette = "bamboo" | "sea" | "rouge";
function readSavedPalette(): MobilePalette {
  try {
    const saved = localStorage.getItem("floral-palette");
    return saved === "sea" || saved === "rouge" ? saved : "bamboo";
  } catch {
    return "bamboo";
  }
}
function applyMobilePalette(palette: MobilePalette) {
  document.documentElement.dataset.palette = palette;
}
applyMobilePalette(readSavedPalette());
declare global { interface Window { Floral: Native; floralBack: () => boolean; floralRefreshLibrary: () => void } }
// Older Android WebViews provide secure random bytes before they provide randomUUID.
if (!crypto.randomUUID) {
  Object.defineProperty(crypto, "randomUUID", {value: () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
    return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
  }});
}
function getCanvas(page: Page): CanvasContent {
  const { boxes, background, items, strokes } = page;
  return { boxes, background, items, strokes };
}

function openLink(url: string) {
  window.Floral.openLink(url);
}
function saveAttachment(name: string, data: string) {
  window.Floral.saveAttachment(name, data);
}
function MobileApp() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [page, setPage] = useState<Page | null>(null);
  const [imageReferences, setImageReferences] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<"write" | "read" | "layout">("read");
  const [search, setSearch] = useState("");
  const [matchedIds, setMatchedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [palette, setPalette] = useState<MobilePalette>(readSavedPalette);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);
  const currentPage = useRef<Page | null>(null);
  const editEnabled = useRef(false);
  const history = useRef(new ContentHistory<CanvasContent>({ boxes: [] }));
  const dirty = useRef(false);

  function loadList() {
    try { setEntries(JSON.parse(window.Floral.list())); }
    catch { setError("笔记库读取失败，请重新打开花笺。"); }
  }
  useEffect(loadList, []);
  useEffect(() => {
    applyMobilePalette(palette);
    try { localStorage.setItem("floral-palette", palette); } catch { /* ignore storage failure */ }
  }, [palette]);
  useEffect(() => {
    const trimmed = search.trim();
    if (!trimmed) { setMatchedIds(new Set()); return; }
    try {
      const raw = window.Floral.search?.(trimmed);
      setMatchedIds(new Set(raw ? (JSON.parse(raw) as string[]) : []));
    } catch {
      setMatchedIds(new Set());
    }
  }, [search, entries]);

  function save(next: Page) {
    if (!editEnabled.current) return false;
    next = { ...next, updated: Date.now() };
    currentPage.current = next;
    setPage(next);
    try {
      const message = window.Floral.save(JSON.stringify(next));
      if (message) throw Error(message);
      dirty.current = false;
      setError("");
      return true;
    } catch {
      dirty.current = true;
      setError("未能保存到手机，请检查剩余空间并重试。");
      return false;
    }
  }

  function setEditingMode(enabled: boolean, view: typeof mode) {
    editEnabled.current = enabled;
    setEditing(enabled);
    setMode(view);
  }

  function finishEditing() {
    const current = currentPage.current;
    if (!current || (dirty.current && !save(current))) return;
    setDeleting(false);
    setEditingMode(false, current.kind === "canvas" ? "layout" : "read");
  }

  function returnToLibrary() {
    currentPage.current = null;
    editEnabled.current = false;
    dirty.current = false;
    setEditing(false);
    setPage(null);
    setError("");
    loadList();
  }

  function back() {
    if (deleting) { setDeleting(false); return true; }
    const current = currentPage.current;
    if (!current) return false;
    if (dirty.current && !save(current)) return true;
    returnToLibrary();
    return true;
  }
  window.floralBack = back;
  window.floralRefreshLibrary = loadList;

  function open(id: string) {
    try {
      const item: Page = JSON.parse(window.Floral.read(id));
      const images = item.kind === "markdown" ? Object.entries<string>(JSON.parse(window.Floral.imageReferences(id))) : [];
      setImageReferences(new Map(images));
      if (item.kind === "canvas" && !item.background) item.background = legacyPaper;
      currentPage.current = item;
      history.current = new ContentHistory(getCanvas(item));
      setPage(item);
      setEditingMode(false, item.kind === "canvas" ? "layout" : "read");
      setError("");
      dirty.current = false;
    } catch { setError("这篇笔记暂时无法读取。"); }
  }

  async function create(kind: Page["kind"]) {
    const background = kind === "canvas" ? await readDefaultBackground() : undefined;
    if (currentPage.current) return;
    const id = crypto.randomUUID().replace(/-/g, "");
    const canvas: CanvasContent = { boxes: [], background: kind === "canvas" ? background ?? { pattern: "plain" } : undefined };
    setImageReferences(new Map());
    setEditingMode(true, "write");
    history.current = new ContentHistory(canvas);
    save({ id, kind, title: "", content: "", ...canvas, updated: Date.now() });
  }

  function changeCanvas(edit: (canvas: CanvasContent) => CanvasContent, typing = false) {
    const current = currentPage.current;
    if (!editEnabled.current || !current || current.id !== page?.id) return;
    const next = edit(getCanvas(current));
    history.current.record(next, typing);
    save({ ...current, ...next });
  }

  function changeHistory(redo: boolean) {
    const current = currentPage.current;
    if (!editEnabled.current || !current || current.id !== page?.id) return false;
    const next = redo ? history.current.redo() : history.current.undo();
    if (!next) return false;
    save({ ...current, ...next });
    return true;
  }

  function toggleFolder(id: string) {
    setExpanded(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const issue = error && <div className="issue" role="alert">
    {error} {page && editing && dirty.current && <button onClick={() => save(page)}>重试保存</button>}
  </div>;
  if (!page) {
    const rows = libraryRows(entries, expanded, search, matchedIds);
    return <main className="library">
      <header><span className="brand">花笺</span><div className="library-actions">
        <button className="version" onClick={() => setPaletteOpen(open => !open)} aria-expanded={paletteOpen}>外观</button>
        <button className="version" onClick={() => window.Floral.sync()}>局域网同步</button>
        <button className="version" onClick={() => window.Floral.updates()}>版本与更新 · {window.Floral.version()}</button>
      </div></header>
      {paletteOpen && <div className="palette-bar" role="group" aria-label="主题配色">
        {([["bamboo", "竹青"], ["sea", "海盐"], ["rouge", "胭脂"]] as const).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={palette === id} onClick={() => { setPalette(id); setPaletteOpen(false); }}>{label}</button>
        ))}
      </div>}
      <h1>笔记库</h1>
      <label className="search"><span aria-hidden="true">⌕</span>
        <input aria-label="搜索标题和正文" value={search} onChange={e => setSearch(e.target.value)} placeholder="搜索标题和正文"/>
      </label>
      <div className="create">
        <button onClick={() => void create("markdown")}>＋ Markdown</button>
        <button onClick={() => void create("canvas")}>＋ 自由笔记</button>
      </div>
      {issue}
      <ul className="list" aria-label="笔记和子笔记">
        {rows.map(({ note, depth, hasChildren, path }) => {
          const title = getDisplayTitle(note);
          const isExpanded = expanded.has(note.id);
          return <li className="library-item" key={note.id} style={{ paddingInlineStart: Math.min(depth, 6) * 12 }}>
            {hasChildren
              ? <button type="button" className="folder-toggle" aria-expanded={isExpanded}
                  aria-label={(isExpanded ? "收起 " : "展开 ") + title} onClick={() => toggleFolder(note.id)}>
                  <span aria-hidden="true">{isExpanded ? "▾" : "▸"}</span><span className="folder-icon" aria-hidden="true" />
                </button>
              : <span className="kind library-kind" aria-hidden="true">{note.kind === "canvas" ? "▦" : "¶"}</span>}
            <button type="button" className="row" onClick={() => open(note.id)}>
              <span><strong className="row-title"><span>{title}</span>{isConflictCopy(note.title) && <span className="conflict-badge" title="手机同步时两端都改过，这是保留的手机版本。合并后可删除此副本。" aria-label="手机同步时两端都改过，这是保留的手机版本。合并后可删除此副本。">冲突</span>}</strong>
                {path && <small className="library-path">{path}</small>}
                <small>{note.preview || (note.kind === "canvas" ? "自由笔记" : "Markdown")}</small>
              </span>
              <time>{new Date(note.updated).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })}</time>
            </button>
          </li>;
        })}
      </ul>
      {!rows.length && <p className="empty">{search.trim() ? "没有匹配的笔记" : "选择上方的笔记类型，写下第一篇。"}</p>}
    </main>;
  }

  const sorted = editing && page.kind === "canvas" && mode === "write"
    ? [...page.boxes].sort((a, b) => a.y - b.y || a.x - b.x) : [];
  return <main className="editor">
    <header>
      <button onClick={back}>‹ 笔记库</button>
      <small>{editing ? (dirty.current ? "待保存" : "编辑中") : "只读"}</small>
      <div className="editor-actions">{editing ? <>
        <button className="delete-note" onClick={() => setDeleting(true)}>删除</button>
        <button className="edit-toggle" onClick={finishEditing}>完成</button>
      </> : <button className="edit-toggle" onClick={() => setEditingMode(true, page.kind === "canvas" ? "layout" : "write")}>
        编辑笔记
      </button>}</div>
    </header>
    {deleting && editing && <div className="issue">
      {entries.some(note => note.parentId === page.id) ? "只删除这篇笔记，保留手机上的子笔记？" : "删除这篇笔记？"}
      <button onClick={() => setDeleting(false)}>取消</button>
      <button onClick={() => {
        if (!editEnabled.current) return;
        if (window.Floral.remove(page.id)) { setError("删除失败，请重试。"); return; }
        setDeleting(false);
        returnToLibrary();
      }}>确认删除</button>
    </div>}
    {issue}
    {editing
      ? <input className="title" aria-label="笔记标题" placeholder="无标题笔记" value={page.title} onChange={e => save({ ...page, title: e.target.value })} />
      : <h1 className="title reading-title">{page.title.trim() || "无标题笔记"}</h1>}
    {editing && <nav>
      <button aria-pressed={mode === "write"} onClick={() => setMode("write")}>{page.kind === "canvas" ? "文字框" : "编辑"}</button>
      <button aria-pressed={mode !== "write"} onClick={() => setMode(page.kind === "canvas" ? "layout" : "read")}>
        {page.kind === "canvas" ? "原始布局" : "预览"}
      </button>
    </nav>}
    {page.kind === "markdown" ? (
      !editing || mode === "read"
        ? <MarkdownReading content={page.content} noteId={page.id} references={imageReferences} />
        : <textarea aria-label="Markdown 正文" className="body" placeholder="开始写作……" value={page.content}
            onChange={e => save({ ...page, content: e.target.value })} />
    ) : (
      !editing || mode === "layout"
        ? <CanvasEditor key={editing ? "edit" : "read"} document={getCanvas(page)} fontSize={16} onChange={changeCanvas}
            onHistory={changeHistory} readOnly={!editing} mobile openLink={openLink} saveAttachment={saveAttachment} />
        : <section className="blocks">
          {sorted.map((box, index) => <div className="block" key={box.id}>
            <small>文字框 {index + 1}</small>
            <CanvasText box={box} fontSize={16} editable label={"文字框 " + (index + 1)}
              onEdit={(element, typing) => {
                const value = readCanvasText(element);
                changeCanvas(current => ({
                  ...current, boxes: current.boxes.map(item => item.id === box.id ? { ...item, ...value } : item),
                }), typing);
              }} />
          </div>)}
          <button onClick={() => changeCanvas(current => ({
            ...current, boxes: [...current.boxes, {
              id: crypto.randomUUID(), x: 24, y: sorted.length ? sorted[sorted.length - 1].y + 100 : 24, width: 240, text: "",
            }],
          }))}>＋ 添加文字框</button>
        </section>
    )}
    <footer>{page.kind === "canvas" ? page.boxes.length + " 个文字框" : "Markdown"} · {
      countNoteChars(page.kind === "canvas" ? canvasSummary(page) : page.content)
    } 字</footer>
  </main>;
}
createRoot(document.getElementById("root")!).render(<MobileApp/>);
