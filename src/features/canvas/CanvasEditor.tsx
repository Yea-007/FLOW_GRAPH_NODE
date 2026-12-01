import { useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import type { TextBox } from "../notes/types";
import "./canvas.css";

interface Props {
  boxes: TextBox[];
  fontSize: number;
  onChange: (boxes: TextBox[], typing?: boolean) => void;
  onHistory: (redo: boolean) => void;
}

interface Gesture {
  box: TextBox;
  resize: boolean;
  startX: number;
  startY: number;
  pointer: number;
}

const pixel = (value: number, minimum = 0) => Math.max(minimum, Math.round(value));

function BoxText({ box, fontSize, focus, onInput, onFocus, onBlur }: {
  box: TextBox; fontSize: number; focus: boolean; onInput: (text: string) => void;
  onFocus: () => void; onBlur: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { if (focus) field.current?.focus(); }, [focus]);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = el.scrollHeight + "px";
  }, [box.text, box.width, fontSize]);
  return <textarea ref={field} value={box.text} aria-label="文字框正文" rows={1} style={{ fontSize }}
    onFocus={onFocus} onBlur={onBlur} onChange={e => onInput(e.target.value)} />;
}

export function CanvasEditor({ boxes, fontSize, onChange, onHistory }: Props) {
  const view = useRef<HTMLDivElement>(null);
  const plane = useRef<HTMLDivElement>(null);
  const [selected, select] = useState<string | null>(null);
  const [pending, setPending] = useState<TextBox | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [editingPosition, setEditingPosition] = useState(false);
  const [preview, setPreview] = useState<TextBox | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const active = boxes.find(b => b.id === selected);
  const visible = pending && !boxes.some(b => b.id === pending.id) ? [...boxes, pending] : boxes;

  function add(x: number, y: number) {
    const box = { id: crypto.randomUUID(), x: pixel(x), y: pixel(y), width: 240, text: "" };
    setPending(box); select(box.id); setFocusId(box.id); setEditingPosition(false);
  }

  function update(box: TextBox, typing = false) {
    if (boxes.some(b => b.id === box.id)) {
      onChange(boxes.map(b => b.id === box.id ? box : b), typing);
    } else if (box.text) {
      onChange([...boxes, box]); setPending(null);
    }
  }

  function point(clientX: number, clientY: number) {
    const bounds = plane.current!.getBoundingClientRect();
    return { x: clientX - bounds.left, y: clientY - bounds.top };
  }

  function begin(event: PointerEvent<HTMLButtonElement>, box: TextBox, resize: boolean) {
    if (event.button !== 0 || gesture.current) return;
    const start = point(event.clientX, event.clientY);
    select(box.id); setFocusId(null); setEditingPosition(false);
    gesture.current = { box, resize, startX: start.x, startY: start.y, pointer: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent, finish = false) {
    const g = gesture.current;
    if (!g || event.pointerId !== g.pointer) return;
    const el = view.current!;
    const area = el.getBoundingClientRect();
    if (!finish) {
      if (event.clientX > area.right - 22) el.scrollLeft += 18;
      if (event.clientY > area.bottom - 22) el.scrollTop += 18;
      if (event.clientX < area.left + 22) el.scrollLeft -= 18;
      if (event.clientY < area.top + 22) el.scrollTop -= 18;
    }
    const p = point(event.clientX, event.clientY);
    const dx = p.x - g.startX, dy = p.y - g.startY;
    const box = g.resize ? { ...g.box, width: pixel(g.box.width + dx, 80) }
      : { ...g.box, x: pixel(g.box.x + dx), y: pixel(g.box.y + dy) };
    if (finish) {
      gesture.current = null; setPreview(null);
      if (box.x !== g.box.x || box.y !== g.box.y || box.width !== g.box.width) update(box);
    } else setPreview(box);
  }

  function cancel() { gesture.current = null; setPreview(null); }

  return <section className="canvas-editor" aria-label="自由笔记编辑器"
    onKeyDown={e => {
      if (e.nativeEvent.isComposing) return;
      if ((e.ctrlKey || e.metaKey) && ["z", "y"].includes(e.key.toLowerCase())) {
        e.preventDefault(); e.stopPropagation(); onHistory(e.shiftKey || e.key.toLowerCase() === "y"); return;
      }
      if (e.key === "Escape") { cancel(); setEditingPosition(false); }
      if (!active || !(e.target instanceof HTMLButtonElement) || !e.target.hasAttribute("data-move-box")) return;
      const step = e.shiftKey ? 10 : 1;
      const offsets: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      const offset = offsets[e.key];
      if (offset) { e.preventDefault(); update({ ...active, x: pixel(active.x + offset[0]), y: pixel(active.y + offset[1]) }); }
    }}>
    <div className="canvas-tools" role="toolbar" aria-label="自由笔记工具">
      <button className="primary-action" onClick={() => add((view.current?.scrollLeft ?? 0) + 32, (view.current?.scrollTop ?? 0) + 40)}>＋ 添加文字框</button>
      <button onClick={() => onHistory(false)}>撤销</button><button onClick={() => onHistory(true)}>重做</button>
      {active && <>
        <button aria-expanded={editingPosition} onClick={() => setEditingPosition(!editingPosition)}>位置与宽度</button>
        <button onClick={() => onChange([...boxes.filter(b => b.id !== active.id), active])}>置顶</button>
        <button onClick={() => { onChange(boxes.filter(b => b.id !== active.id)); select(null); }}>删除框</button>
      </>}
    </div>
    {active && editingPosition && <form key={active.id + ":" + [active.x, active.y, active.width].join(",")} className="canvas-coordinates"
      onSubmit={e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        update({ ...active, x: Number(data.get("x")), y: Number(data.get("y")), width: Number(data.get("width")) });
        setEditingPosition(false);
      }}>
      {(["x", "y", "width"] as const).map((k, i) => <label key={k}>{["横坐标", "纵坐标", "宽度"][i]}<input type="number" required min={k === "width" ? 80 : 0} max={4294967295} name={k} defaultValue={active[k]} /></label>)}
      <button>应用</button>
    </form>}
    <div className="canvas-scroll" ref={view}>
      <div className="canvas-plane" ref={plane} onClick={e => {
        if (e.target !== e.currentTarget) return;
        const p = point(e.clientX, e.clientY); add(p.x, p.y);
      }} style={{ minWidth: Math.max(0, ...visible.map(b => (preview?.id === b.id ? preview.x + preview.width : b.x + b.width) + 100)),
        minHeight: Math.max(0, ...visible.map(b => (preview?.id === b.id ? preview.y : b.y) + 140)) }}>
        {!visible.length && <p className="canvas-hint">点击纸面任意位置，开始书写</p>}
        {visible.map(original => {
          const box = preview?.id === original.id ? preview : original;
          return <div key={box.id} className="canvas-box" data-selected={box.id === selected}
            style={{ left: box.x, top: box.y, width: box.width }}
            onPointerMove={e => move(e)} onPointerUp={e => move(e, true)} onPointerCancel={cancel} onLostPointerCapture={cancel}>
            <button className="box-grip" data-move-box aria-label="移动文字框" title="拖动或用方向键移动文字框"
              onFocus={() => select(box.id)} onPointerDown={e => begin(e, box, false)}>⋯</button>
            <BoxText box={box} focus={focusId === box.id} fontSize={fontSize}
              onFocus={() => { select(box.id); setFocusId(box.id); }}
              onBlur={() => { if (pending?.id === box.id) setPending(null); }}
              onInput={text => update({ ...box, text }, true)} />
            <button className="box-width" title="拖动调整宽度" aria-label="调整文字框宽度" onPointerDown={e => begin(e, box, true)} />
          </div>;
        })}
      </div>
    </div>
  </section>;
}
