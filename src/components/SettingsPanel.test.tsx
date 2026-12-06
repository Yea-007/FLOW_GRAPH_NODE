// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { SettingsPanel } from "./SettingsPanel";

const listTrash = vi.fn();
const restoreTrash = vi.fn();
const purgeTrash = vi.fn();
const backupLibrary = vi.fn();

vi.mock("../features/notes/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../features/notes/api")>();
  return {
    ...actual,
    listTrash: (...args: unknown[]) => listTrash(...args),
    restoreTrash: (...args: unknown[]) => restoreTrash(...args),
    purgeTrash: (...args: unknown[]) => purgeTrash(...args),
    backupLibrary: (...args: unknown[]) => backupLibrary(...args),
  };
});

const config = {
  notesDir: "D:\\Notes\\花笺",
  globalShortcut: "Ctrl+Space",
  closeToTray: true,
  autostart: false,
  defaultViewMode: "split" as const,
  noteAutoSave: true,
  noteSurfaceAutoSave: true,
  tileColor: "#f6f3ec",
  tileColorMode: "custom" as const,
  theme: "light" as const,
  fontSize: 14,
  surfaceFontSize: 14,
};

describe("SettingsPanel", () => {
  let root: Root | null = null;

  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  test("renders the core configurable app settings", () => {
    const markup = renderToStaticMarkup(
      <SettingsPanel
        config={config}
        onChange={vi.fn()}
        onChooseNotesDir={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(markup).toContain("应用设置");
    expect(markup).toContain("D:\\Notes\\花笺");
    expect(markup).toContain("选择文件夹");
    expect(markup).toContain("Ctrl+Space");
    expect(markup).toContain("Alt+Space");
    expect(markup).toContain("关闭到托盘");
    expect(markup).toContain("开机自启");
    expect(markup).toContain("自动保存笔记");
    expect(markup).toContain("小窗笔记自动保存");
    expect(markup).toContain("磁贴颜色");
    expect(markup).toContain("跟随主题");
    expect(markup).toContain("自定义");
    expect(markup).toContain('type="color"');
    expect(markup).toContain('value="#f6f3ec"');
    expect(markup).toContain("默认视图");
    expect(markup).toContain("编辑");
    expect(markup).toContain("分栏");
    expect(markup).toContain("预览");
    expect(markup).toContain("数据安全");
    expect(markup).toContain("备份整个笔记库…");
  });

  test("renders trash items and handles restore and purge", async () => {
    listTrash
      .mockResolvedValueOnce([
        { key: "20261206T120000-abc", deletedAt: "2026-12-06T12:00:00Z", title: "被删笔记", count: 2 },
      ])
      .mockResolvedValueOnce([]);
    restoreTrash.mockResolvedValue({ title: "被删笔记" });

    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        <SettingsPanel
          config={config}
          onChange={vi.fn()}
          onChooseNotesDir={vi.fn()}
          onClose={vi.fn()}
          lanVisible
        />,
      );
    });

    expect(container.textContent).toContain("被删笔记");
    expect(container.textContent).toContain("含 2 篇");

    const restoreBtn = [...container.querySelectorAll("button")].find(
      (btn) => btn.textContent === "恢复",
    )!;
    await act(async () => {
      restoreBtn.click();
    });

    expect(restoreTrash).toHaveBeenCalledWith("20261206T120000-abc");
    expect(container.textContent).toContain("已恢复「被删笔记」");
  });
});
