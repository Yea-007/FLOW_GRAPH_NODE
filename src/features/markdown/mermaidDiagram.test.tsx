// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MarkdownPreview } from "./MarkdownPreview";
import { normalizeStandaloneSvg } from "./mermaidExport";
import {
  clearMermaidCache,
  detectMermaidKind,
  setMermaidLoaderForTests,
  type MermaidApi,
} from "./mermaidRenderer";
import { sourceSelection } from "./previewMapping";

function flushMicrotasks(): Promise<void> {
  return act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("Mermaid diagram three-layer rendering", () => {
  let host: HTMLDivElement;
  let root: Root;
  let renderMock: ReturnType<typeof vi.fn<MermaidApi["render"]>>;
  let initializeMock: ReturnType<typeof vi.fn<MermaidApi["initialize"]>>;

  beforeEach(() => {
    clearMermaidCache();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-palette");

    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    initializeMock = vi.fn<MermaidApi["initialize"]>();
    renderMock = vi.fn<MermaidApi["render"]>(async (_id, text) => {
      if (text.includes("INVALID")) {
        throw new Error("Syntax error in text\nmermaid version 12.4.1");
      }
      return {
        svg: `<svg viewBox="0 0 240 120"><rect width="240" height="120" /><text x="10" y="20">${text.slice(0, 24)}</text></svg>`,
      };
    });

    setMermaidLoaderForTests(async () => ({
      initialize: initializeMock,
      render: renderMock,
    }));
  });

  afterEach(async () => {
    vi.useRealTimers();
    setMermaidLoaderForTests(null);
    clearMermaidCache();
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.removeAttribute("data-palette");
    window.getSelection()?.removeAllRanges();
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

  test("renders mermaid blocks via Layer 2 + Layer 3 without disrupting surrounding sourceSelection or bookmarks", async () => {
    const diagram = "flowchart TD\n  A[开始] --> B[$100]";
    const content = `前缀文字\n\n\`\`\`mermaid\n${diagram}\n\`\`\`\n\n后缀文字`;
    const diagramLineOffset = content.indexOf("```mermaid");

    await act(async () => {
      root.render(
        <MarkdownPreview
          content={content}
          onStyle={vi.fn()}
          bookmarks={[{ id: "bm-1", name: "流程图书签", offset: diagramLineOffset }]}
        />,
      );
    });
    await flushMicrotasks();

    const el = previewRoot();
    const card = el.querySelector<HTMLElement>('[data-mermaid-diagram="true"]');
    expect(card).not.toBeNull();
    expect(card?.dataset.previewLine).toBe(String(diagramLineOffset));
    expect(card?.hasAttribute("data-bookmarked")).toBe(true);
    expect(card?.textContent).toContain("流程图");
    expect(card?.querySelector(".mermaid-svg svg")).not.toBeNull();
    expect(renderMock).toHaveBeenCalledTimes(1);

    // Surrounding paragraphs retain accurate source offsets and ignore diagram internals
    const paragraphs = el.querySelectorAll("p");
    expect(paragraphs.length).toBe(2);
    const tailSpan = paragraphs[1].querySelector<HTMLElement>("[data-source-start]");
    expect(tailSpan?.textContent).toBe("后缀文字");
    const range = document.createRange();
    range.selectNodeContents(paragraphs[1]);
    await act(async () => {
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    });
    expect(sourceSelection(el)).toEqual({
      start: content.indexOf("后缀文字"),
      end: content.length,
    });
  });

  test("caches rendered SVG across surrounding markdown edits", async () => {
    const diagram = "sequenceDiagram\n  A->>B: 你好";
    await act(async () => {
      root.render(<MarkdownPreview content={`第一版\n\n\`\`\`mermaid\n${diagram}\n\`\`\``} />);
    });
    await flushMicrotasks();
    expect(renderMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.render(<MarkdownPreview content={`修改后的正文\n\n\`\`\`mermaid\n${diagram}\n\`\`\``} />);
    });
    await flushMicrotasks();
    expect(renderMock).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain("时序图");
  });

  test("reacts to data-theme changes on documentElement", async () => {
    const content = "```mermaid\nflowchart LR\n  A --> B\n```";
    await act(async () => {
      root.render(<MarkdownPreview content={content} />);
    });
    await flushMicrotasks();
    expect(initializeMock).toHaveBeenCalledTimes(1);
    expect(initializeMock.mock.calls[0][0]).toMatchObject({
      theme: "base",
      themeVariables: expect.objectContaining({ darkMode: false }),
    });

    await act(async () => {
      document.documentElement.setAttribute("data-theme", "dark");
    });
    await flushMicrotasks();
    expect(initializeMock).toHaveBeenCalledTimes(2);
    expect(initializeMock.mock.calls[1][0]).toMatchObject({
      theme: "base",
      themeVariables: expect.objectContaining({ darkMode: true }),
    });
  });

  test("shows error banner + fallback source on initial invalid diagram, and preserves last valid SVG on live syntax error", async () => {
    const invalidContent = "```mermaid\nflowchart TD\n  INVALID\n```";
    await act(async () => {
      root.render(<MarkdownPreview content={invalidContent} />);
    });
    await flushMicrotasks();

    let alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Syntax error in text");
    expect(alert?.textContent).toContain("复制报错与源码");
    expect(host.querySelector(".mermaid-svg")).toBeNull();
    expect(host.querySelector("pre code")?.textContent).toContain("INVALID");

    // Mount a fresh valid diagram, then edit it to invalid after 250ms debounce
    vi.useFakeTimers();
    await act(async () => {
      root.render(<MarkdownPreview content={"```mermaid\nflowchart TD\n  A --> B\n```"} />);
    });
    await flushMicrotasks();
    expect(host.querySelector(".mermaid-svg svg")).not.toBeNull();

    await act(async () => {
      root.render(<MarkdownPreview content={"```mermaid\nflowchart TD\n  A --> INVALID\n```"} />);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(260);
    });
    await flushMicrotasks();

    alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("图表语法有误");
    expect(host.querySelector(".mermaid-svg svg")).not.toBeNull();
  });

  test("supports toggling source, copying source, and lightbox zoom/reset/Escape", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    const content = "```mermaid\nflowchart TD\n  A --> B\n```";
    await act(async () => {
      root.render(<MarkdownPreview content={content} />);
    });
    await flushMicrotasks();

    const copyBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "复制")!;
    await act(async () => {
      copyBtn.click();
    });
    expect(writeText).toHaveBeenCalledWith("flowchart TD\n  A --> B");

    const toggleBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "源码")!;
    await act(async () => {
      toggleBtn.click();
    });
    expect(host.querySelector("pre code")?.textContent).toBe("flowchart TD\n  A --> B");

    const diagramBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "图表")!;
    await act(async () => {
      diagramBtn.click();
    });
    expect(host.querySelector(".mermaid-svg svg")).not.toBeNull();

    const expandBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "放大")!;
    await act(async () => {
      expandBtn.click();
    });

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("100%");

    const zoomInBtn = dialog!.querySelector<HTMLButtonElement>('button[aria-label="放大"]')!;
    const zoomOutBtn = dialog!.querySelector<HTMLButtonElement>('button[aria-label="缩小"]')!;
    const resetBtn = Array.from(dialog!.querySelectorAll("button")).find((b) => b.textContent === "重置")!;

    await act(async () => {
      zoomInBtn.click();
    });
    expect(dialog?.textContent).toContain("125%");

    await act(async () => {
      zoomOutBtn.click();
    });
    expect(dialog?.textContent).toContain("100%");

    await act(async () => {
      zoomInBtn.click();
      resetBtn.click();
    });
    expect(dialog?.textContent).toContain("100%");

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  test("detectMermaidKind and normalizeStandaloneSvg helpers handle comments and export attributes", () => {
    expect(detectMermaidKind("%% comment\n%%{init: {}}%%\nsequenceDiagram\n  A->>B: hi")).toBe("时序图");
    expect(detectMermaidKind("mindmap\n  root((中心))")).toBe("思维导图");
    expect(detectMermaidKind("stateDiagram-v2\n  [*] --> Idle")).toBe("状态图");
    expect(detectMermaidKind("erDiagram\n  USER ||--o{ NOTE : owns")).toBe("ER 图");
    expect(detectMermaidKind("unknownChart")).toBe("Mermaid 图表");

    const normalized = normalizeStandaloneSvg('<svg viewBox="-10 -5 300 150"><path d="M0 0"/></svg>', "#ffffff");
    expect(normalized.width).toBe(300);
    expect(normalized.height).toBe(150);
    expect(normalized.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(normalized.svg).toContain('width="300"');
    expect(normalized.svg).toContain('height="150"');
    const reparsed = new DOMParser().parseFromString(normalized.svg, "image/svg+xml");
    const firstChild = reparsed.documentElement.firstElementChild;
    expect(firstChild?.tagName.toLowerCase()).toBe("rect");
    expect(firstChild?.getAttribute("x")).toBe("-10");
    expect(firstChild?.getAttribute("y")).toBe("-5");
    expect(firstChild?.getAttribute("width")).toBe("100%");
    expect(firstChild?.getAttribute("height")).toBe("100%");
    expect(firstChild?.getAttribute("fill")).toBe("#ffffff");
  });
});
