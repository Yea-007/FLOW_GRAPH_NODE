// @vitest-environment happy-dom

import { act } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { version as appVersion } from "../../package.json";
import { getNote, listNotes } from "../features/notes/api";
import { metadataFromNote } from "../features/notes/noteUtils";
import type { Note } from "../features/notes/types";
import { getConfig } from "../features/settings/api";
import type { AppConfig } from "../features/settings/types";
import { MainWindow } from "./MainWindow";

vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(async () => undefined),
  listen: vi.fn(async () => () => undefined),
}));

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    label: "main",
    onCloseRequested: async () => () => undefined,
  }),
}));

vi.mock("../features/notes/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../features/notes/api")>(),
  getNote: vi.fn(),
  listNotes: vi.fn(),
}));

vi.mock("../features/settings/api", async (importOriginal) => ({
  ...await importOriginal<typeof import("../features/settings/api")>(),
  getConfig: vi.fn(),
}));

vi.mock("../features/windows/controls", () => ({
  recycleCurrentNotepad: vi.fn(async () => undefined),
  showCurrentWindow: vi.fn(async () => undefined),
  setCurrentWindowAlwaysOnTop: vi.fn(async () => undefined),
  getCurrentWindowBounds: vi.fn(async () => ({ x: 0, y: 0, width: 1000, height: 700 })),
  animateCurrentWindowBounds: vi.fn(async () => undefined),
  startCurrentWindowDrag: vi.fn(async () => undefined),
  startCurrentWindowResize: vi.fn(async () => undefined),
  closeCurrentWindow: vi.fn(async () => undefined),
  minimizeCurrentWindow: vi.fn(async () => undefined),
  toggleMaximizeCurrentWindow: vi.fn(async () => undefined),
  isCurrentWindowMaximized: vi.fn(async () => false),
}));

const config: AppConfig = {
  notesDir: "D:\\notes",
  globalShortcut: "Ctrl+Space",
  closeToTray: true,
  autostart: false,
  defaultViewMode: "preview",
  noteAutoSave: false,
  noteSurfaceAutoSave: true,
  tileColor: "#f6f3ec",
  tileColorMode: "custom",
  theme: "light",
  fontSize: 14,
  surfaceFontSize: 14,
};

function makeNote(id: string, title: string, content: string): Note {
  return {
    id,
    title,
    content,
    fileName: `${id}.md`,
    createdAt: "2026-11-22T13:52:00Z",
    updatedAt: "2026-11-22T13:52:00Z",
    wordCount: content.length,
    parentId: null,
    sortOrder: 0,
  };
}

let container: HTMLDivElement;
let root: Root;

async function mount(component: ReactNode) {
  await act(async () => {
    root.render(component);
  });
}

async function clickByLabel(label: string) {
  const button = [...container.querySelectorAll("button")].find(
    (item) => item.getAttribute("aria-label") === label || item.title === label || item.textContent?.trim() === label,
  );
  expect(button, `button ${label}`).toBeDefined();
  await act(async () => {
    button!.click();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getConfig).mockResolvedValue(config);
  vi.mocked(listNotes).mockResolvedValue([]);
  vi.mocked(getNote).mockReset();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    media: "",
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

describe("MainWindow version badge & Feishu-style outline", () => {
  const mdNote1 = makeNote(
    "md-1",
    "Linux教程（更新中）",
    "# Linux 终端基础教程\n\n## 建议学习顺序\n\n### 练习建议\n\n## 学习建议",
  );
  const mdNote2 = makeNote(
    "md-2",
    "第二篇笔记",
    "# 第二篇一级标题\n\n## 第二篇二级标题",
  );
  const canvasNote: Note = {
    ...makeNote("canvas-1", "自由画布笔记", ""),
    kind: "canvas",
    canvas: { version: 1, id: "canvas-1", title: "自由画布笔记", revision: 1, boxes: [] },
  };

  test("renders top-left version badge and keeps Markdown outline closed by default", async () => {
    vi.mocked(listNotes).mockResolvedValue([metadataFromNote(mdNote1)]);
    vi.mocked(getNote).mockResolvedValue(mdNote1);

    await mount(<MainWindow />);

    expect(container.textContent).toContain(`v${appVersion}`);

    const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="展开目录"]');
    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");

    // Toggle button must be placed to the left of the date inside the meta row.
    const metaRow = toggle!.parentElement!;
    const children = [...metaRow.children];
    const dateSpan = children.find((el) => el.tagName === "SPAN" && /\d{2}-\d{2}\s+\d{2}:\d{2}/.test(el.textContent ?? ""));
    expect(dateSpan).toBeDefined();
    expect(children.indexOf(toggle!)).toBeLessThan(children.indexOf(dateSpan!));

    expect(container.querySelector('aside[aria-label="文档目录"]')).toBeNull();
  });

  test("opens and closes the outline, shows hierarchy, scrolls preview on click, and resets on note switch", async () => {
    vi.mocked(listNotes).mockResolvedValue([metadataFromNote(mdNote1), metadataFromNote(mdNote2)]);
    vi.mocked(getNote).mockImplementation(async (id) => (id === "md-1" ? mdNote1 : mdNote2));

    await mount(<MainWindow />);

    await clickByLabel("展开目录");

    const aside = container.querySelector('aside[aria-label="文档目录"]');
    expect(aside).not.toBeNull();
    expect(container.querySelector('button[aria-label="收起目录"][aria-expanded="true"]')).not.toBeNull();

    const outlineButtons = [...aside!.querySelectorAll("nav button")];
    expect(outlineButtons.map((b) => b.textContent)).toEqual([
      "Linux教程（更新中）",
      "Linux 终端基础教程",
      "建议学习顺序",
      "练习建议",
      "学习建议",
    ]);

    // Check hierarchy indentation increases with heading depth.
    const h1Pad = Number.parseInt((outlineButtons[1] as HTMLElement).style.paddingLeft, 10);
    const h2Pad = Number.parseInt((outlineButtons[2] as HTMLElement).style.paddingLeft, 10);
    const h3Pad = Number.parseInt((outlineButtons[3] as HTMLElement).style.paddingLeft, 10);
    expect(h2Pad).toBeGreaterThan(h1Pad);
    expect(h3Pad).toBeGreaterThan(h2Pad);

    const previewRegion = container.querySelector<HTMLDivElement>('div[role="region"][aria-label="笔记预览"]')!;
    const scrollToSpy = vi.fn();
    previewRegion.scrollTo = scrollToSpy;

    await act(async () => {
      (outlineButtons[2] as HTMLButtonElement).click();
    });
    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(outlineButtons[2].getAttribute("aria-current")).toBe("location");

    // Switching to another Markdown note resets the outline to closed by default.
    const note2Button = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("第二篇笔记"));
    expect(note2Button).toBeDefined();
    await act(async () => {
      note2Button!.click();
    });
    expect(container.querySelector('aside[aria-label="文档目录"]')).toBeNull();
    expect(container.querySelector('button[aria-label="展开目录"]')?.getAttribute("aria-expanded")).toBe("false");

    // Re-open and collapse via the outline's « button.
    await clickByLabel("展开目录");
    expect(container.querySelector('aside[aria-label="文档目录"]')).not.toBeNull();
    const innerCollapse = container.querySelector<HTMLButtonElement>('aside[aria-label="文档目录"] button[aria-label="收起目录"]')!;
    await act(async () => {
      innerCollapse.click();
    });
    expect(container.querySelector('aside[aria-label="文档目录"]')).toBeNull();
  });

  test("excludes outline button and closes outline when opening a freehand canvas note", async () => {
    vi.mocked(listNotes).mockResolvedValue([metadataFromNote(mdNote1), metadataFromNote(canvasNote)]);
    vi.mocked(getNote).mockImplementation(async (id) => (id === "md-1" ? mdNote1 : canvasNote));

    await mount(<MainWindow />);
    await clickByLabel("展开目录");
    expect(container.querySelector('aside[aria-label="文档目录"]')).not.toBeNull();

    const canvasButton = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("自由画布笔记"));
    expect(canvasButton).toBeDefined();
    await act(async () => {
      canvasButton!.click();
    });

    expect(container.querySelector('aside[aria-label="文档目录"]')).toBeNull();
    expect(container.querySelector('button[aria-label="展开目录"]')).toBeNull();
    expect(container.querySelector('button[aria-label="收起目录"]')).toBeNull();
  });
});
