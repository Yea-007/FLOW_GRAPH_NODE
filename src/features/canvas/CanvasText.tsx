import { useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";
import type { TextBox } from "../notes/types";

const tags = new Set("b strong i em u s strike sub sup br div p h1 h2 h3 blockquote span font ul ol li".split(" "));
const drop = new Set("script style iframe object embed svg math template img link video audio".split(" "));
const styles = ["color", "background-color", "font-family", "font-size", "font-weight", "font-style",
  "text-decoration-line", "text-decoration", "vertical-align", "text-align", "line-height",
  "margin-left", "padding-left", "list-style-type"];
const safeCss = /^[\p{L}\p{N}\s#%.,'"()\-]+$/u;

// Rebuild allowed markup in an inert template. Canvas files may come from outside the library.
export function cleanCanvasHtml(html: string) {
  const source = document.createElement("template");
  source.innerHTML = html;
  const target = document.createElement("template");
  function copy(input: Node, parent: Node) {
    if (input.nodeType === Node.TEXT_NODE) { parent.appendChild(document.createTextNode(input.textContent ?? "")); return; }
    if (!(input instanceof Element)) return;
    const tag = input.localName;
    if (drop.has(tag)) return;
    const element = tags.has(tag) ? document.createElement(tag) : null;
    if (element && input instanceof HTMLElement) {
      for (const name of styles) {
        const value = input.style.getPropertyValue(name);
        if (value && safeCss.test(value)) element.style.setProperty(name, value);
      }
      if (tag === "font") {
        for (const name of ["color", "face", "size"]) {
          const value = input.getAttribute(name);
          if (value && safeCss.test(value)) element.setAttribute(name, value);
        }
      }
      const align = input.getAttribute("align");
      if (align && /^(left|center|right|justify)$/.test(align)) element.style.textAlign = align;
      parent.appendChild(element);
    }
    for (const child of input.childNodes) copy(child, element ?? parent);
  }
  for (const child of source.content.childNodes) copy(child, target.content);
  return target.innerHTML;
}

export function CanvasText({ box, fontSize, editorRef, editable, reading, autoFocus, onFocus, onBlur, onEdit, label = "文字框正文" }: {
  box: TextBox;
  fontSize: number;
  editorRef?: (node: HTMLDivElement | null) => void;
  editable: boolean;
  reading?: boolean;
  autoFocus?: boolean;
  onFocus?: () => void;
  onBlur?: (element: HTMLDivElement) => void;
  label?: string;
  onEdit: (element: HTMLDivElement, typing: boolean) => void;
}) {
  const field = useRef<HTMLDivElement | null>(null);
  const lastEdit = useRef<{ text: string; html?: string } | null>(null);
  useLayoutEffect(() => {
    const element = field.current;
    if (!element || (lastEdit.current?.text === box.text && lastEdit.current.html === box.html)) return;
    const current = lastEdit.current && readCanvasText(element);
    if (current?.text !== box.text || current?.html !== box.html) {
      if (box.html) element.innerHTML = cleanCanvasHtml(box.html);
      else element.textContent = box.text;
    }
    lastEdit.current = box;
  }, [box.text, box.html]);
  useLayoutEffect(() => {
    if (autoFocus && editable) field.current?.focus({ preventScroll: true });
  }, [autoFocus, editable]);

  function save(element: HTMLDivElement) {
    if (!editable) return;
    lastEdit.current = readCanvasText(element);
    onEdit(element, true);
  }

  return <div
    ref={node => {
      field.current = node;
      editorRef?.(node);
    }}
    className="canvas-text"
    role={reading ? undefined : "textbox"}
    aria-multiline={reading ? undefined : true}
    aria-label={reading ? undefined : label}
    style={{ fontSize }}
    contentEditable={editable}
    inert={!editable && !reading}
    suppressContentEditableWarning
    onFocus={reading ? undefined : onFocus}
    onBlur={reading ? undefined : e => onBlur?.(e.currentTarget)}
    onInput={e => { if (!(e.nativeEvent as InputEvent).isComposing) save(e.currentTarget); }}
    onCompositionEnd={e => save(e.currentTarget)}
    onPaste={!editable ? undefined : e => {
      e.preventDefault();
      document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
    }}
    onDrop={e => e.preventDefault()}
  />;
}

export function readCanvasText(element: HTMLDivElement) {
  const text = (element.innerText ?? element.textContent ?? "").replace(/\u00a0/g, " ");
  const html = cleanCanvasHtml(element.innerHTML);
  return { text, html: /<[^>]+>/.test(html) ? html : undefined };
}

export type TextFormat = (command: string, value?: string) => void;

export function CanvasFormatTools({ enabled, format }: { enabled: boolean; format: TextFormat }) {
  const button = (label: string, command: string, caption: ReactNode, value?: string) => (
    <button type="button" disabled={!enabled} title={label} aria-label={label}
      onMouseDown={e => e.preventDefault()} onClick={() => format(command, value)}>{caption}</button>
  );
  return <>
    <div className="canvas-tool-group">
      <select aria-label="字体" title="字体" value="" disabled={!enabled} onChange={e => format("fontName", e.target.value)}>
        <option value="" disabled>字体</option>
        {["微软雅黑", "宋体", "黑体", "Arial", "Georgia", "Consolas"].map(name => <option key={name}>{name}</option>)}
      </select>
      <select aria-label="字号" title="字号" value="" disabled={!enabled} onChange={e => format("size", e.target.value)}>
        <option value="" disabled>字号</option>
        {[12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 72].map(size => <option key={size}>{size}</option>)}
      </select>
      {button("加粗", "bold", <b>B</b>)}
      {button("斜体", "italic", <i>I</i>)}
      {button("下划线", "underline", <u>U</u>)}
      {button("删除线", "strikeThrough", <s>ab</s>)}
      {button("下标", "subscript", <>x<sub>2</sub></>)}
      {button("上标", "superscript", <>x<sup>2</sup></>)}
      <label title="文字颜色">字色 <input type="color" disabled={!enabled} aria-label="文字颜色" defaultValue="#275a40"
        onChange={e => format("foreColor", e.target.value)} /></label>
      <label title="文字高亮">高亮 <input type="color" disabled={!enabled} aria-label="文字高亮" defaultValue="#ffed9c"
        onChange={e => format("hiliteColor", e.target.value)} /></label>
      {button("清除格式", "removeFormat", "清除格式")}
    </div>
    <div className="canvas-tool-group">
      {button("项目符号", "insertUnorderedList", "• 列表")}
      {button("编号", "insertOrderedList", "1. 编号")}
      {button("减少缩进", "outdent", "⇤")}
      {button("增加缩进", "indent", "⇥")}
      {button("左对齐", "justifyLeft", "左")}
      {button("居中", "justifyCenter", "中")}
      {button("右对齐", "justifyRight", "右")}
      {button("两端对齐", "justifyFull", "两端")}
      <select aria-label="行距" value="" disabled={!enabled} onChange={e => format("lineHeight", e.target.value)}>
        <option value="" disabled>行距</option>
        {["1", "1.25", "1.5", "1.75", "2", "2.5"].map(value => <option key={value}>{value}</option>)}
      </select>
      {button("待办标记", "insertText", "☐ 待办", "☐ ")}
      <select aria-label="样式" value="" disabled={!enabled} onChange={e => format("formatBlock", e.target.value)}>
        <option value="" disabled>样式</option>
        <option value="p">正文</option><option value="h1">标题</option>
        <option value="h2">小标题</option><option value="h3">小节标题</option>
        <option value="blockquote">引用</option>
      </select>
    </div>
  </>;
}
