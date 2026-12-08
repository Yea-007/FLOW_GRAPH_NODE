// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MarkdownPreview } from "./MarkdownPreview";
import { sourceSelection } from "./previewMapping";

function setDomSelection(range: Range | null) {
  const selection = window.getSelection();
  if (!selection) throw new Error("window.getSelection() unavailable");
  act(() => {
    selection.removeAllRanges();
    if (range) selection.addRange(range);
  });
}

describe("preview selection mapping and toolbar sync", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    setDomSelection(null);
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  function previewRoot(): HTMLElement {
    const region = host.querySelector('[role="region"][aria-label="笔记预览"]');
    const el = region?.firstElementChild;
    if (!(el instanceof HTMLElement)) throw new Error("preview root not found");
    return el;
  }

  test("resolves partial, adjacent-boundary, and parent-element (triple-click) selections", async () => {
    const content = "前 **重要** 后\n\n第二段内容";
    await act(async () => {
      root.render(
        <MarkdownPreview
          content={content}
          ranges={[{ start: 0, end: 1, color: "red" }]}
          onStyle={vi.fn()}
        />,
      );
    });

    const el = previewRoot();
    const paragraphs = el.querySelectorAll("p");
    expect(paragraphs.length).toBe(2);

    // Partial selection inside a single span
    const secondSpan = paragraphs[1].querySelector<HTMLElement>("[data-source-start]");
    expect(secondSpan).not.toBeNull();
    const partialRange = document.createRange();
    partialRange.setStart(secondSpan!.firstChild!, 1);
    partialRange.setEnd(secondSpan!.firstChild!, 4);
    setDomSelection(partialRange);
    expect(sourceSelection(el)).toEqual({
      start: content.indexOf("二段内"),
      end: content.indexOf("二段内") + 3,
    });

    // Adjacent spans touching at boundary: select only the second span " "
    const firstParagraphSpans = paragraphs[0].querySelectorAll<HTMLElement>("[data-source-start]");
    const adjacentRange = document.createRange();
    adjacentRange.setStart(firstParagraphSpans[1].firstChild!, 0);
    adjacentRange.setEnd(firstParagraphSpans[1].firstChild!, 1);
    setDomSelection(adjacentRange);
    expect(sourceSelection(el)).toEqual({ start: 1, end: 2 });

    // Parent element boundaries (e.g. triple-click selecting the whole <p>)
    const blockRange = document.createRange();
    blockRange.setStart(paragraphs[0], 0);
    blockRange.setEnd(paragraphs[0], paragraphs[0].childNodes.length);
    setDomSelection(blockRange);
    expect(sourceSelection(el)).toEqual({ start: 0, end: "前 **重要** 后".length });
  });

  test("maps KaTeX math formulas as atomic source ranges and applies styles", async () => {
    const content = "1. 计算 $3^{82} \\bmod 25$ 的值为（ ）\n   A. $1$";
    const formulaStart = content.indexOf("$3^{82}");
    const formulaEnd = content.indexOf("$ 的值为") + 1;
    const oneStart = content.indexOf("$1$");
    const oneEnd = oneStart + "$1$".length;

    await act(async () => {
      root.render(
        <MarkdownPreview
          content={content}
          ranges={[{ start: formulaStart, end: formulaEnd, color: "red" }]}
          onStyle={vi.fn()}
        />,
      );
    });

    const el = previewRoot();
    const mathSpans = el.querySelectorAll<HTMLElement>('[data-source-atomic="true"]');
    expect(mathSpans.length).toBe(2);
    expect(mathSpans[0].dataset.sourceStart).toBe(String(formulaStart));
    expect(mathSpans[0].dataset.sourceEnd).toBe(String(formulaEnd));
    expect(mathSpans[0].dataset.textColor).toBe("red");

    // Selection starting in text "计算 " and ending inside the first KaTeX node
    const textSpan = el.querySelector<HTMLElement>('[data-source-start="3"]');
    expect(textSpan).not.toBeNull();
    const insideMathNode = mathSpans[0].querySelector(".katex") ?? mathSpans[0];
    const acrossMath = document.createRange();
    acrossMath.setStart(textSpan!.firstChild!, 0);
    acrossMath.setEnd(insideMathNode, 0);
    // Ensure non-collapsed range covering textSpan + mathSpans[0]
    acrossMath.setEndAfter(mathSpans[0].firstChild!);
    setDomSelection(acrossMath);
    expect(sourceSelection(el)).toEqual({ start: 3, end: formulaEnd });

    // Selection covering "A. $1$"
    const optSpan = Array.from(el.querySelectorAll<HTMLElement>("[data-source-start]"))
      .find((s) => s.textContent === "A. ");
    expect(optSpan).not.toBeNull();
    const optRange = document.createRange();
    optRange.setStart(optSpan!.firstChild!, 0);
    optRange.setEndAfter(mathSpans[1].lastChild!);
    setDomSelection(optRange);
    expect(sourceSelection(el)).toEqual({
      start: Number(optSpan!.dataset.sourceStart),
      end: oneEnd,
    });
  });

  test("resolves selection overlapping unmapped inline code without returning null", async () => {
    const content = "普通 `代码` 文字";
    await act(async () => {
      root.render(<MarkdownPreview content={content} onStyle={vi.fn()} />);
    });

    const el = previewRoot();
    const p = el.querySelector("p")!;
    const spans = p.querySelectorAll<HTMLElement>("[data-source-start]");
    expect(spans.length).toBe(2);

    // Select from "通" into inline <code>
    const codeEl = p.querySelector("code")!;
    const range = document.createRange();
    range.setStart(spans[0].firstChild!, 1);
    range.setEnd(codeEl.firstChild!, 1);
    setDomSelection(range);
    expect(sourceSelection(el)).toEqual({ start: 1, end: 3 });

    // Select across whole "普通 `代码` 文字"
    const full = document.createRange();
    full.selectNodeContents(p);
    setDomSelection(full);
    expect(sourceSelection(el)).toEqual({ start: 0, end: content.length });
  });

  test("retains source mapping across multi-line text with trailing spaces", async () => {
    const content = "第一行  \n第二行";
    await act(async () => {
      root.render(<MarkdownPreview content={content} onStyle={vi.fn()} />);
    });

    const el = previewRoot();
    const spans = el.querySelectorAll<HTMLElement>("[data-source-start]");
    expect(spans.length).toBeGreaterThanOrEqual(2);
    expect(spans[0].textContent).toBe("第一行");
    expect(spans[1].textContent).toBe("第二行");

    const range = document.createRange();
    range.setStart(spans[0].firstChild!, 0);
    range.setEnd(spans[1].firstChild!, 3);
    setDomSelection(range);
    expect(sourceSelection(el)).toEqual({ start: 0, end: content.length });
  });

  test("syncs selection via document selectionchange and preserves it when interacting with toolbar", async () => {
    const onStyle = vi.fn();
    const content = "这是一段测试文字";
    await act(async () => {
      root.render(<MarkdownPreview content={content} onStyle={onStyle} />);
    });

    const colorSelect = host.querySelector<HTMLSelectElement>('select[aria-label="文字颜色"]')!;
    const scroller = host.querySelector<HTMLElement>('[role="region"][aria-label="笔记预览"]')!;
    expect(colorSelect.disabled).toBe(true);
    expect(colorSelect.title).toBe("请先在预览中选中文字");

    // Select text and fire selectionchange WITHOUT mouseup on root
    const span = previewRoot().querySelector<HTMLElement>("[data-source-start]")!;
    const range = document.createRange();
    range.setStart(span.firstChild!, 2);
    range.setEnd(span.firstChild!, 6);
    setDomSelection(range);
    await act(async () => {
      document.dispatchEvent(new Event("selectionchange"));
    });

    expect(colorSelect.disabled).toBe(false);
    expect(colorSelect.title).toBe("");

    // Simulate clicking the toolbar select causing selection collapse during mousedown
    await act(async () => {
      colorSelect.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      colorSelect.focus();
      window.getSelection()?.removeAllRanges();
      document.dispatchEvent(new Event("selectionchange"));
    });
    expect(colorSelect.disabled).toBe(false);

    // Selecting a color triggers onStyle with the preserved selection
    await act(async () => {
      colorSelect.value = "red";
      colorSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onStyle).toHaveBeenCalledWith(2, 6, "color", "red");

    // Clicking outside toolbar clears selection and re-disables select
    await act(async () => {
      scroller.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      colorSelect.blur();
      window.getSelection()?.removeAllRanges();
      document.dispatchEvent(new Event("selectionchange"));
      scroller.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    });
    expect(colorSelect.disabled).toBe(true);
    expect(colorSelect.title).toBe("请先在预览中选中文字");
  });
});
