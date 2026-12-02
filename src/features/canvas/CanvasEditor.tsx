import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import type { CanvasBackground, CanvasContent, CanvasItem, CanvasPoint, CanvasStroke, TextBox } from "../notes/types";
import { CanvasBackgroundPanel, paperImageStyle, paperStyle } from "./CanvasBackground";
import { CanvasText, CanvasFormatTools, readCanvasText } from "./CanvasText";
import { CanvasInkTools, InkStroke, eraseHit, inkPath, lassoHit, strokeBounds } from "./CanvasInk";
import type { CanvasTool } from "./CanvasInk";
import { CanvasInsertPanel, CanvasInsertTools, CanvasItemBody, templates } from "./CanvasInsert";
import type { FileAction, InsertPanel, ItemDraft } from "./CanvasInsert";
import { renderPdf, readSpreadsheet } from "./canvasImport";
import { insertSpace, maxCoordinate, minHeight, minWidth, pixel, plainPaper, readAsset } from "./canvasModel";
import "./canvas.css";

interface Props {
  document: CanvasContent;
  fontSize: number;
  onChange: (edit: (current: CanvasContent) => CanvasContent, typing?: boolean) => void;
  onHistory: (redo: boolean) => boolean;
  readOnly?: boolean;
  mobile?: boolean;
  openLink?: (url: string) => void;
  saveAttachment?: (name: string, data: string) => void;
}

type CanvasObject = TextBox | CanvasItem;
type Handle = "move" | "right" | "top" | "bottom" | "corner";
type Tab = "home" | "insert" | "draw";
type Panel = InsertPanel | "background" | "size";
type Gesture =
  | { kind: "object"; pointer: number; start: CanvasPoint; object: CanvasObject; height: number; handle: Handle }
  | { kind: "ink"; pointer: number; stroke: CanvasStroke }
  | { kind: "erase"; pointer: number; last: CanvasPoint; removed: Set<string> }
  | { kind: "lasso"; pointer: number; points: CanvasPoint[] }
  | { kind: "moveInk"; pointer: number; start: CanvasPoint; strokes: CanvasStroke[] }
  | { kind: "space"; pointer: number; start: CanvasPoint };

const noItems: CanvasItem[] = [];
const noStrokes: CanvasStroke[] = [];
const tabs: [Tab, string][] = [["home", "开始"], ["insert", "插入"], ["draw", "绘图"]];
const handles: [Exclude<Handle, "move">, string][] = [
  ["top", "从上边调整高度"], ["right", "调整宽度"], ["bottom", "从下边调整高度"], ["corner", "同时调整宽高"],
];
const newText = (point: CanvasPoint, text = ""): TextBox => ({ ...point, id: crypto.randomUUID(), width: 240, text });
const differentText = (box: TextBox, value: Pick<TextBox, "text" | "html">) => box.text !== value.text || box.html !== value.html;
const nativeInput = "input, textarea, select, [contenteditable=true]";

export function CanvasEditor({ document: canvas, fontSize, onChange, onHistory, readOnly, mobile, openLink, saveAttachment }: Props) {
  const { boxes, items = noItems, strokes = noStrokes, background = plainPaper } = canvas;
  const view = useRef<HTMLDivElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const textFields = useRef(new Map<string, HTMLDivElement>());
  const savedSelection = useRef<{ id: string; range: Range } | null>(null);
  const formatting = useRef(false);
  const fontSizes = useRef(new Map<string, string>());
  const gesture = useRef<Gesture | null>(null);
  const focusBeforeHistory = useRef<Element | null>(null);
  const assetRequest = useRef(0);
  const backgroundRequest = useRef(0);
  const [tab, setTab] = useState<Tab>("home");
  const [tool, setTool] = useState<CanvasTool>("write");
  const [panel, setPanel] = useState<Panel | null>(null);
  const [notice, notify] = useState("");
  const [selected, select] = useState<string | null>(null);
  const [pending, setPending] = useState<TextBox | null>(null);
  const [autoFocus, setAutoFocus] = useState<string | null>(null);
  const [objectPreview, previewObject] = useState<CanvasObject | null>(null);
  const [layout, setLayout] = useState({ width: 0, height: 0 });
  const [color, setColor] = useState("#242620");
  const [width, setWidth] = useState(3);
  const [ruler, setRuler] = useState(false);
  const [inkPreview, previewInk] = useState<CanvasStroke[] | null>(null);
  const [hiddenInk, hideInk] = useState<Set<string> | null>(null);
  const [lasso, previewLasso] = useState<CanvasPoint[]>([]);
  const [inkIds, selectInk] = useState<string[]>([]);
  const [spaceGuide, setSpaceGuide] = useState<{ y: number; height: number } | null>(null);

  const active = [...boxes, ...items, ...(pending ? [pending] : [])].find(item => item.id === selected);
  const activeText = active && "text" in active ? active : undefined;
  const visible = [...boxes, ...items, ...(pending && !boxes.some(b => b.id === pending.id) ? [pending] : [])]
    .map(object => objectPreview?.id === object.id ? objectPreview : object)
    .sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0));
  const displayedInk = (inkPreview ?? strokes).filter(stroke => !hiddenInk?.has(stroke.id));
  const selectedInk = displayedInk.filter(stroke => inkIds.includes(stroke.id));
  const selectionBox = selectedInk.length ? strokeBounds(selectedInk) : null;
  const inkExtent = strokeBounds(displayedInk);
  const minPlaneWidth = Math.max(layout.width, inkExtent.right + 80, ...visible.map(o => o.x + o.width + 80));
  const minPlaneHeight = Math.max(layout.height, inkExtent.bottom + 80, ...visible.map(o => o.y + (o.height ?? minHeight) + 80),
    spaceGuide ? spaceGuide.y + spaceGuide.height + 80 : 0);

  useLayoutEffect(() => {
    const previous = focusBeforeHistory.current;
    focusBeforeHistory.current = null;
    if (previous && !previous.isConnected && window.document.activeElement === window.document.body) {
      plane.current?.focus({ preventScroll: true });
    }
  }, [canvas]);

  // Absolutely positioned objects do not size the paper. Measure their wrapped and edited content.
  useLayoutEffect(() => {
    const page = plane.current!;
    function measure() {
      let width = 0, height = 0;
      for (const node of page.querySelectorAll<HTMLElement>(".canvas-box")) {
        width = Math.max(width, node.offsetLeft + node.offsetWidth + 80);
        height = Math.max(height, node.offsetTop + node.offsetHeight + 80);
      }
      setLayout(previous => previous.width === width && previous.height === height ? previous : { width, height });
    }
    measure();
    if (!window.ResizeObserver) return;
    const observer = new ResizeObserver(measure);
    page.querySelectorAll(".canvas-box").forEach(node => observer.observe(node));
    return () => observer.disconnect();
  }, [boxes, items, pending, objectPreview, fontSize]);

  function origin(): CanvasPoint {
    return { x: (view.current?.scrollLeft ?? 0) + 32, y: (view.current?.scrollTop ?? 0) + 36 };
  }

  function canvasPoint(clientX: number, clientY: number, clamp = true): CanvasPoint {
    const { left, top } = plane.current!.getBoundingClientRect();
    const point = { x: Math.round(clientX - left), y: Math.round(clientY - top) };
    return clamp ? { x: pixel(point.x), y: pixel(point.y) } : point;
  }

  function focusCanvas() {
    plane.current?.focus({ preventScroll: true });
  }

  function choose(next: CanvasTool) {
    cancel();
    setTool(next);
    setPanel(null);
    notify("");
    setAutoFocus(null);
    if (next !== "select" && next !== "lasso") selectInk([]);
    if (next !== "write") {
      focusCanvas();
      setPending(null);
      if (next !== "select") select(null);
    }
  }

  function changeTab(next: Tab) {
    setTab(next);
    if (next !== "draw" && tool !== "write") choose("write");
    setPanel(null);
    notify("");
  }

  function openPanel(next: Panel) {
    if (next !== "size" && next !== "background" && tool !== "write") choose("write");
    setPanel(panel === next ? null : next);
    notify("");
  }

  function addText(point = origin(), text = "") {
    const box = newText(point, text);
    setTool("write"); setPending(text ? null : box); select(box.id); selectInk([]);
    setAutoFocus(box.id); setPanel(null); savedSelection.current = null;
    if (text) onChange(current => ({ ...current, boxes: [...current.boxes, box] }));
  }

  function changeObject(object: CanvasObject, typing = false) {
    if ("text" in object) {
      if (pending?.id === object.id) setPending(null);
      onChange(current => ({
        ...current, boxes: current.boxes.some(box => box.id === object.id)
          ? current.boxes.map(box => box.id === object.id ? object : box) : [...current.boxes, object],
      }), typing);
    } else {
      onChange(current => ({ ...current, items: current.items?.map(item => item.id === object.id ? object : item) }), typing);
    }
  }

  function removeSelection() {
    focusCanvas();
    cancel();
    setAutoFocus(null);
    if (active) {
      if (pending?.id === active.id) setPending(null);
      else onChange(current => ({
        ...current, boxes: current.boxes.filter(box => box.id !== active.id),
        items: current.items?.filter(item => item.id !== active.id),
      }));
      select(null);
      setPanel(null);
    } else if (selectedInk.length) {
      onChange(current => ({ ...current, strokes: current.strokes?.filter(stroke => !inkIds.includes(stroke.id)) }));
      selectInk([]);
    }
  }

  function bringToFront() {
    if (!active || active.id === pending?.id) return;
    if (visible[visible.length - 1]?.id === active.id) return;
    const layer = visible.reduce((highest, object) => Math.max(highest, object.layer ?? 0), 0);
    changeObject({ ...active, layer: pixel(layer + 1) });
  }

  function setBackground(patch: Partial<CanvasBackground>) {
    onChange(current => {
      const previous = current.background ?? plainPaper;
      if (Object.entries(patch).every(([key, value]) => previous[key as keyof CanvasBackground] === value)) return current;
      return { ...current, background: { ...previous, ...patch } };
    });
  }

  async function setBackgroundImage(file: File) {
    const request = ++backgroundRequest.current;
    try {
      const data = await readAsset(file, true);
      if (plane.current && request === backgroundRequest.current) setBackground({ image: data });
    } catch (error) { if (plane.current && request === backgroundRequest.current) notify((error as Error).message); }
  }

  function insertPosition() {
    const base = origin();
    if (!active) return base;
    const object = [...(plane.current?.querySelectorAll<HTMLElement>(".canvas-box") ?? [])]
      .find(node => node.dataset.objectId === active.id);
    return { x: active.x, y: pixel(active.y + (object?.offsetHeight ?? active.height ?? minHeight) + 20) };
  }

  function appendItems(additions: CanvasItem[]) {
    focusCanvas();
    onChange(current => ({ ...current, items: [...(current.items ?? []), ...additions] }));
    setPending(null); select(additions[0].id); selectInk([]); setAutoFocus(null);
  }

  function insertItem(content: ItemDraft, point = insertPosition()) {
    const objectWidth = content.type === "printout" ? 560 : content.type === "image" ? 320
      : content.type === "table" ? Math.min(680, Math.max(240, content.cells[0].length * 100)) : 260;
    const item: CanvasItem = { ...point, width: objectWidth, id: crypto.randomUUID(), ...content };
    appendItems([item]);
  }

  async function insertFile(file: File, kind: FileAction) {
    const where = insertPosition();
    const request = ++assetRequest.current;
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error("单个文件最大为 10 MB。");
      const name = file.name || "剪辑图片";
      if (kind === "printout" && /\.pdf$/i.test(name)) {
        notify("正在转换 PDF 页面…");
        const pages = await renderPdf(file);
        if (!plane.current) return;
        let y = where.y;
        const width = 560;
        const additions = pages.map((page, index): CanvasItem => {
          const height = pixel((width - 16) * page.aspect + 20, minHeight);
          const item = { id: crypto.randomUUID(), type: "printout" as const, x: where.x, y, width, height,
            name: `${name} · 第 ${index + 1} 页`, data: page.data };
          y = pixel(y + height + 16);
          return item;
        });
        if (additions.length) appendItems(additions);
        notify("");
        return;
      }
      const item: ItemDraft = kind === "sheet"
        ? { type: "table", cells: await readSpreadsheet(file) }
        : { type: kind, name, data: await readAsset(file, kind !== "attachment") };
      if (plane.current) {
        insertItem(item, { ...where, x: where.x + (request - 1) % 4 * 12, y: where.y + (request - 1) % 4 * 12 });
        setPanel(null);
        notify("");
      }
    } catch (error) { if (plane.current) notify((error as Error).message); }
  }

  function captureSelection(id: string, element: HTMLDivElement) {
    const selection = window.getSelection();
    if (selection?.rangeCount && element.contains(selection.getRangeAt(0).commonAncestorContainer)) {
      savedSelection.current = { id, range: selection.getRangeAt(0).cloneRange() };
    }
  }

  function applyText(element: HTMLDivElement, box: TextBox, typing: boolean) {
    const size = fontSizes.current.get(box.id);
    if (size) {
      for (const font of element.querySelectorAll<HTMLElement>('font[size="7"]')) {
        font.removeAttribute("size");
        font.style.fontSize = size + "px";
      }
    }
    const value = readCanvasText(element);
    if (differentText(box, value) && (box.id !== pending?.id || value.text.trim())) changeObject({ ...box, ...value }, typing);
    captureSelection(box.id, element);
  }

  function format(command: string, value?: string) {
    if (!activeText) return;
    const element = textFields.current.get(activeText.id);
    const selection = window.getSelection();
    if (!element || !selection) return;
    captureSelection(activeText.id, element);
    const stored = savedSelection.current;
    element.focus({ preventScroll: true });
    const hasRange = stored?.id === activeText.id && element.contains(stored.range.commonAncestorContainer);
    selection.removeAllRanges();
    if (hasRange) selection.addRange(stored.range);
    else {
      const range = window.document.createRange();
      range.selectNodeContents(element); range.collapse(false); selection.addRange(range);
    }
    formatting.current = true;
    try {
      if (command === "size") {
        fontSizes.current.set(activeText.id, value!);
        window.document.execCommand("styleWithCSS", false, "false");
        window.document.execCommand("fontSize", false, "7");
      } else if (command === "lineHeight") {
        const blockSelector = "p,div,h1,h2,h3,li,blockquote";
        let range = selection.getRangeAt(0);
        if (![...element.children].some(child => child.matches(blockSelector) && range.intersectsNode(child))) {
          window.document.execCommand("formatBlock", false, "p");
          range = selection.getRangeAt(0);
        }
        const blocks = [...element.querySelectorAll<HTMLElement>(blockSelector)].filter(node => range.intersectsNode(node));
        for (const block of blocks) block.style.lineHeight = value!;
      } else if (command === "removeFormat") {
        window.document.execCommand("removeFormat");
        // Chromium leaves paragraph formatting and may keep custom inline styles.
        const range = selection.getRangeAt(0);
        if (range.startContainer === element && range.startOffset === 0
          && range.endContainer === element && range.endOffset === element.childNodes.length) {
          element.textContent = element.innerText;
        }
      } else {
        window.document.execCommand("styleWithCSS", false, "true");
        window.document.execCommand(command, false, value);
      }
    } finally { formatting.current = false; }
    applyText(element, activeText, false);
  }

  function beginObject(event: PointerEvent<HTMLButtonElement>, object: CanvasObject, handle: Handle) {
    if (event.button !== 0 || gesture.current) return;
    const start = canvasPoint(event.clientX, event.clientY, false);
    select(object.id); selectInk([]); setAutoFocus(null); setPanel(null);
    const height = event.currentTarget.parentElement!.offsetHeight;
    gesture.current = { kind: "object", pointer: event.pointerId, start, object, height, handle };
    event.currentTarget.focus({ preventScroll: true });
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function beginPlane(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || gesture.current || event.target !== event.currentTarget) return;
    focusCanvas();
    if (tool === "write") return;
    const point = canvasPoint(event.clientX, event.clientY);
    if (tool === "select") select(null);
    setAutoFocus(null);
    const pointer = event.pointerId;
    const inside = selectionBox && point.x >= selectionBox.x - 6 && point.x <= selectionBox.right + 6
      && point.y >= selectionBox.y - 6 && point.y <= selectionBox.bottom + 6;
    if ((tool === "select" || tool === "lasso") && inside) {
      gesture.current = { kind: "moveInk", pointer, start: point, strokes: selectedInk };
    } else {
      selectInk([]);
      if (tool === "select") {
        const picked = [...strokes].reverse().find(stroke => eraseHit(stroke, point, point));
        if (picked) selectInk([picked.id]);
        return;
      }
      if (tool === "pen" || tool === "marker") {
        const stroke = { id: crypto.randomUUID(), points: [point], color, width, highlighter: tool === "marker" };
        gesture.current = { kind: "ink", pointer, stroke };
        previewInk([...strokes, stroke]);
      } else if (tool === "lasso") {
        gesture.current = { kind: "lasso", pointer, points: [point] };
        previewLasso([point]);
      } else if (tool === "space") {
        gesture.current = { kind: "space", pointer, start: point };
        setSpaceGuide({ y: point.y, height: 0 });
      } else {
        const removed = new Set(strokes.filter(s => eraseHit(s, point, point)).map(s => s.id));
        gesture.current = { kind: "erase", pointer, last: point, removed };
        hideInk(removed);
      }
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function cancel() {
    gesture.current = null;
    previewObject(null); previewInk(null); hideInk(null); previewLasso([]); setSpaceGuide(null);
  }

  function move(event: PointerEvent, finish = false) {
    const currentGesture = gesture.current;
    if (!currentGesture || currentGesture.pointer !== event.pointerId) return;
    const area = view.current!;
    if (!finish) {
      const rect = area.getBoundingClientRect();
      if (event.clientX > rect.right - 24) area.scrollLeft += 14;
      if (event.clientY > rect.bottom - 24) area.scrollTop += 14;
      if (event.clientX < rect.left + 24) area.scrollLeft -= 14;
      if (event.clientY < rect.top + 24) area.scrollTop -= 14;
    }
    const p = canvasPoint(event.clientX, event.clientY, currentGesture.kind !== "object");
    if (currentGesture.kind === "object") {
      const { object, handle, start, height: naturalHeight } = currentGesture;
      const dx = p.x - start.x, dy = p.y - start.y;
      let next = { ...object };
      if (handle === "move") next = { ...next, x: pixel(object.x + dx), y: pixel(object.y + dy) };
      if (handle === "right" || handle === "corner") next.width = pixel(object.width + dx, minWidth);
      const height = object.height ?? Math.max(minHeight, naturalHeight);
      if ((handle === "bottom" || handle === "corner") && dy) next.height = pixel(height + dy, minHeight);
      if (handle === "top" && dy) {
        next.y = Math.max(0, Math.min(object.y + height - minHeight, object.y + dy));
        next.height = height + object.y - next.y;
      }
      if (!finish) previewObject(next);
      else if (next.x !== object.x || next.y !== object.y || next.width !== object.width || next.height !== object.height) changeObject(next);
    } else if (currentGesture.kind === "ink") {
      const { stroke } = currentGesture;
      const first = stroke.points[0], last = stroke.points[stroke.points.length - 1];
      if (ruler) {
        if (event.shiftKey) {
          const x = p.x - first.x, y = p.y - first.y;
          const step = Math.PI / 12;
          const angle = Math.round(Math.atan2(y, x) / step) * step;
          p.x = pixel(first.x + Math.cos(angle) * Math.hypot(x, y));
          p.y = pixel(first.y + Math.sin(angle) * Math.hypot(x, y));
        }
        if (p.x === first.x && p.y === first.y) stroke.points.length = 1;
        else stroke.points[1] = p;
      } else if ((last.x !== p.x || last.y !== p.y) && stroke.points.length < 100_000) stroke.points.push(p);
      if (finish) onChange(doc => ({ ...doc, strokes: [...(doc.strokes ?? []), stroke] }));
      else previewInk([...strokes, stroke]);
    } else if (currentGesture.kind === "erase") {
      const { removed, last } = currentGesture;
      for (const stroke of strokes) if (!removed.has(stroke.id) && eraseHit(stroke, last, p)) removed.add(stroke.id);
      currentGesture.last = p;
      if (finish && removed.size) onChange(doc => ({ ...doc, strokes: doc.strokes?.filter(stroke => !removed.has(stroke.id)) }));
      else hideInk(new Set(removed));
    } else if (currentGesture.kind === "lasso") {
      currentGesture.points.push(p);
      if (finish && currentGesture.points.length >= 3) {
        selectInk(strokes.filter(stroke => lassoHit(stroke, currentGesture.points)).map(s => s.id));
      } else previewLasso([...currentGesture.points]);
    } else if (currentGesture.kind === "moveInk") {
      const bounds = strokeBounds(currentGesture.strokes);
      const dx = Math.max(-Math.ceil(Math.max(0, bounds.x)), p.x - currentGesture.start.x);
      const dy = Math.max(-Math.ceil(Math.max(0, bounds.y)), p.y - currentGesture.start.y);
      const shifted = (all: CanvasStroke[]) => all.map(stroke => inkIds.includes(stroke.id)
        ? { ...stroke, points: stroke.points.map(point => ({ x: pixel(point.x + dx), y: pixel(point.y + dy) })) } : stroke);
      if (finish && (dx || dy)) onChange(doc => ({ ...doc, strokes: shifted(doc.strokes ?? []) }));
      else previewInk(shifted(strokes));
    } else {
      const distance = Math.max(0, p.y - currentGesture.start.y);
      if (finish && distance > 0) onChange(doc => insertSpace(doc, currentGesture.start.y, distance));
      else setSpaceGuide({ y: currentGesture.start.y, height: distance });
    }
    if (finish) cancel();
  }

  function changeHistory(redo: boolean) {
    cancel();
    focusBeforeHistory.current = window.document.activeElement;
    if (!onHistory(redo)) focusBeforeHistory.current = null;
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    const key = event.key.toLowerCase();
    const target = event.target as HTMLElement;
    const input = target.closest(nativeInput);
    const command = event.ctrlKey || event.metaKey;
    if (command && !event.altKey && (key === "z" || key === "y")) {
      // Text and table cells are saved in the page history. Form fields have local undo.
      if (input && !target.closest(".canvas-text, .canvas-item-body")) return;
      event.preventDefault();
      event.stopPropagation();
      changeHistory(event.shiftKey || key === "y");
      return;
    }
    if (key === "escape") {
      event.preventDefault();
      cancel();
      setAutoFocus(null);
      focusCanvas();
      setPanel(null);
      if (!input && !panel) {
        select(null);
        selectInk([]);
        setPending(null);
      }
      return;
    }
    if (input || command || event.altKey) return;
    if (key === "delete" && !event.shiftKey && (active || selectedInk.length)) {
      event.preventDefault();
      removeSelection();
      return;
    }
    if (!active || !target.hasAttribute("data-move-box")) return;
    const step = event.shiftKey ? 10 : 1;
    const offsets: Record<string, [number, number]> = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] };
    const offset = offsets[key];
    if (offset) {
      event.preventDefault();
      changeObject({ ...active, x: pixel(active.x + offset[0]), y: pixel(active.y + offset[1]) });
    }
  }

  const hint = tool === "space" ? "在要留空的位置按住，向下拖动。"
    : tool === "lasso" ? "圈选笔迹后，可从选区内拖动。"
    : tool === "eraser" ? "划过笔迹即可擦除。"
    : tool === "pen" || tool === "marker" ? (ruler ? "拖动绘制直线，可按住 Shift 吸附角度。" : "")
    : "";
  const empty = !visible.length && !strokes.length;
  const keyForSizes = active && [active.id, active.x, active.y, active.width, active.height].join(":");

  return <section className="canvas-editor" aria-label={readOnly ? "自由笔记只读画布" : "自由笔记编辑器"}
    onPasteCapture={readOnly ? undefined : event => {
      const file = [...event.clipboardData.files].find(file => file.type.startsWith("image/"));
      if (file) { event.preventDefault(); event.stopPropagation(); void insertFile(file, "image"); }
    }}
    onKeyDown={readOnly ? undefined : handleKeyDown}>
    {!readOnly && <header className="canvas-ribbon" onMouseDownCapture={() => {
      if (!activeText) return;
      const element = textFields.current.get(activeText.id);
      if (element) captureSelection(activeText.id, element);
    }}>
      <div className="canvas-ribbon-top">
        <div className="canvas-tabs" role="tablist" aria-label="自由笔记选项卡" onKeyDown={event => {
          const index = tabs.findIndex(([key]) => key === tab);
          const next = event.key === "ArrowRight" ? (index + 1) % tabs.length
            : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length : -1;
          if (next < 0) return;
          event.preventDefault(); changeTab(tabs[next][0]);
          event.currentTarget.querySelectorAll("button")[next]?.focus();
        }}>
          {tabs.map(([key, label]) => <button key={key} type="button" role="tab" id={`canvas-tab-${key}`}
            aria-selected={tab === key} aria-controls="canvas-toolbar" tabIndex={key === tab ? 0 : -1}
            onMouseDown={event => event.preventDefault()} onClick={() => changeTab(key)}>{label}</button>)}
        </div>
        <div className="canvas-quick">
          <button type="button" title="撤销（Ctrl+Z）" aria-keyshortcuts="Control+Z" onClick={() => changeHistory(false)}>↶ <span>撤销</span></button>
          <button type="button" title="重做（Ctrl+Y 或 Ctrl+Shift+Z）" aria-keyshortcuts="Control+Y Control+Shift+Z" onClick={() => changeHistory(true)}>↷ <span>重做</span></button>
        </div>
      </div>
      <div key={tab} id="canvas-toolbar" className="canvas-tools" role="tabpanel" aria-labelledby={`canvas-tab-${tab}`}>
        {tab === "home" && <>
          <div className="canvas-tool-group"><button className="primary-action" type="button" onClick={() => addText()}>＋ 添加文字框</button></div>
          <CanvasFormatTools enabled={!!activeText} format={format} />
        </>}
        {tab === "insert" && <CanvasInsertTools addText={() => addText()} open={openPanel} onFile={insertFile} mobile={mobile}
          toggleSpace={() => choose(tool === "space" ? "write" : "space")} space={tool === "space"} />}
        {tab === "draw" && <>
          <CanvasInkTools tool={tool} choose={choose} ruler={ruler} toggleRuler={() => setRuler(!ruler)} color={color}
            setColor={setColor} width={width} setWidth={setWidth}
            changePreset={preset => { setColor(preset.color); setWidth(preset.width); choose(preset.tool); }} />
          <div className="canvas-tool-group"><button type="button" aria-expanded={panel === "background"} onClick={() => openPanel("background")}>
            ▦ 设置背景格式
          </button></div>
        </>}
        {(active || selectedInk.length > 0) && <div className="canvas-tool-group canvas-selection-tools" role="toolbar" aria-label="选中对象">
          {active && <>
            <button type="button" aria-expanded={panel === "size"} onClick={() => openPanel("size")}>位置与大小</button>
            <button type="button" onClick={bringToFront} disabled={active.id === pending?.id}>置顶</button>
          </>}
          <button type="button" title="删除选中对象（Delete）" aria-keyshortcuts="Delete"
            onClick={removeSelection}>{active ? ("text" in active ? "删除框" : "删除对象") : "删除笔迹"}</button>
        </div>}
      </div>
      {panel === "size" && active && <form className="canvas-panel canvas-panel-row" aria-label="位置与大小" key={keyForSizes} onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        changeObject({ ...active, x: Number(data.get("x")), y: Number(data.get("y")), width: Number(data.get("width")),
          height: data.get("height") ? Number(data.get("height")) : undefined });
        setPanel(null);
      }}>
        {(["x", "y", "width", "height"] as const).map((key, index) => <label key={key}>{["横坐标", "纵坐标", "宽度", "高度"][index]}
          <input type="number" required={key !== "height"} min={key === "width" ? minWidth : key === "height" ? minHeight : 0}
            max={maxCoordinate} name={key} defaultValue={active[key] ?? ""} placeholder={key === "height" ? "自动" : undefined} /></label>)}
        <button type="submit">应用</button>
        <button type="button" disabled={active.height === undefined} onClick={() => { changeObject({ ...active, height: undefined }); setPanel(null); }}>
          恢复自动高度
        </button>
      </form>}
      {panel === "background" && <CanvasBackgroundPanel background={background} onChange={setBackground} onImage={setBackgroundImage}
        notify={notify} onClose={() => setPanel(null)} />}
      {panel && panel !== "background" && panel !== "size" && <CanvasInsertPanel panel={panel} close={() => setPanel(null)} insert={insertItem}
        insertText={text => activeText ? format("insertText", text) : addText(origin(), text)} notify={notify}
        insertTemplate={name => {
          const position = origin();
          const additions = templates[name].map((text, index) => newText({ x: position.x + index % 2 * 270, y: position.y + Math.floor(index / 2) * 140 }, text));
          onChange(doc => ({ ...doc, boxes: [...doc.boxes, ...additions] }));
          setPending(null); select(additions[0].id); setAutoFocus(additions[0].id);
        }} />}
    </header>}
    {(notice || (!readOnly && hint)) && <div className="canvas-status" role="status">{notice || hint}</div>}
    <div className="canvas-scroll" ref={view}>
      <div className="canvas-plane" ref={plane} data-mode={readOnly ? "read" : tool} tabIndex={0} aria-label="画布"
        onClick={readOnly ? undefined : event => { if (tool === "write" && event.target === event.currentTarget) addText(canvasPoint(event.clientX, event.clientY)); }}
        onPointerDown={readOnly ? undefined : beginPlane}
        onPointerMove={readOnly ? undefined : event => move(event)} onPointerUp={readOnly ? undefined : event => move(event, true)}
        onPointerCancel={readOnly ? undefined : cancel} onLostPointerCapture={readOnly ? undefined : cancel}
        style={{ minWidth: minPlaneWidth, minHeight: minPlaneHeight, backgroundColor: background.color }}>
        {!!background.image && <div className="canvas-paper-layer" style={paperImageStyle(background)} />}
        <div className="canvas-paper-layer" style={paperStyle(background)} />
        {empty && (readOnly || tool === "write") && <p className="canvas-hint">{readOnly ? "这篇自由笔记还没有内容" : "点击画布空白处开始书写"}</p>}
        {visible.map(object => <div key={object.id} className="canvas-box" data-object-id={object.id} data-selected={!readOnly && object.id === selected}
          style={{ left: object.x, top: object.y, width: object.width, height: object.height }}
          onFocus={readOnly ? undefined : () => { select(object.id); selectInk([]); }}
          onPointerDown={readOnly ? undefined : event => {
            if (event.button !== 0) return;
            select(object.id);
            selectInk([]);
            if (!(event.target as HTMLElement).closest(nativeInput + ", button")) focusCanvas();
          }}>
          {!readOnly && <button type="button" className="box-grip" data-move-box aria-label={"text" in object ? "移动文字框" : "移动对象"}
            tabIndex={tool === "write" || tool === "select" ? 0 : -1}
            title="拖动或用方向键移动" onPointerDown={event => beginObject(event, object, "move")}>···</button>}
          {"text" in object ? <CanvasText box={object} editable={!readOnly && tool === "write"} reading={readOnly} autoFocus={autoFocus === object.id}
            fontSize={fontSize}
            editorRef={node => { if (node) textFields.current.set(object.id, node); else textFields.current.delete(object.id); }}
            onFocus={() => { select(object.id); setAutoFocus(null); }}
            onBlur={element => captureSelection(object.id, element)}
            onEdit={(element, typing) => { if (!formatting.current) applyText(element, object, typing); }} />
            : <div className="canvas-item-body" inert={!readOnly && tool !== "write"}><CanvasItemBody item={object} notify={notify} openLink={openLink}
              saveAttachment={saveAttachment} onCell={readOnly ? undefined : (row, col, value) => {
              if (object.type !== "table") return;
              const cells = object.cells.map((line, index) => index === row ? line.map((cell, column) => column === col ? value : cell) : line);
              changeObject({ ...object, cells }, true);
            }} /></div>}
          {!readOnly && handles.map(([handle, label]) => <button type="button" key={handle} className={"box-resize box-" + handle}
            title={label} aria-label={label} tabIndex={-1} onPointerDown={event => beginObject(event, object, handle)} />)}
        </div>)}
        <svg className="canvas-ink" aria-hidden="true">
          {displayedInk.map(stroke => <InkStroke key={stroke.id} stroke={stroke} />)}
          {lasso.length > 0 && <path d={inkPath(lasso) + " Z"} className="canvas-lasso" />}
          {selectionBox && <rect className="canvas-lasso" x={selectionBox.x - 5} y={selectionBox.y - 5}
            width={selectionBox.right - selectionBox.x + 10} height={selectionBox.bottom - selectionBox.y + 10} />}
        </svg>
        {spaceGuide && <div className="canvas-space-guide" style={{ top: spaceGuide.y, height: Math.max(1, spaceGuide.height) }} />}
      </div>
    </div>
  </section>;
}
