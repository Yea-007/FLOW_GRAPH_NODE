// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import { HistoryDialog } from "./HistoryDialog";

const listNoteHistory = vi.fn();
const readNoteHistory = vi.fn();
const restoreNoteHistory = vi.fn();

vi.mock("./api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api")>();
  return {
    ...actual,
    listNoteHistory: (...args: unknown[]) => listNoteHistory(...args),
    readNoteHistory: (...args: unknown[]) => readNoteHistory(...args),
    restoreNoteHistory: (...args: unknown[]) => restoreNoteHistory(...args),
  };
});

describe("HistoryDialog", () => {
  let root: Root | null = null;

  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";
    vi.clearAllMocks();
  });

  test("lists snapshots, previews content, and restores selected version", async () => {
    listNoteHistory.mockResolvedValue([
      { stamp: "20261206T120000123", size: 512, preview: "旧版正文" },
      { stamp: "20261206T110000000", size: 256, preview: "更早正文" },
    ]);
    readNoteHistory.mockResolvedValue("# 历史标题\n旧版正文内容");
    const restoredNote = {
      kind: "markdown",
      id: "note-1",
      title: "测试笔记",
      fileName: "note-1.md",
      createdAt: "2026-12-06T10:00:00Z",
      updatedAt: "2026-12-06T12:30:00Z",
      wordCount: 8,
      content: "# 历史标题\n旧版正文内容",
      parentId: null,
      sortOrder: 0,
    };
    restoreNoteHistory.mockResolvedValue(restoredNote);

    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    const onRestored = vi.fn();
    const onClose = vi.fn();
    const canLeaveNote = vi.fn().mockResolvedValue(true);

    await act(async () => {
      root!.render(
        <HistoryDialog
          noteId="note-1"
          noteTitle="测试笔记"
          canLeaveNote={canLeaveNote}
          onRestored={onRestored}
          onClose={onClose}
        />,
      );
    });

    expect(listNoteHistory).toHaveBeenCalledWith("note-1");
    expect(readNoteHistory).toHaveBeenCalledWith("note-1", "20261206T120000123");
    expect(container.textContent).toContain("旧版正文内容");

    const restoreBtn = [...container.querySelectorAll("button")].find(
      (btn) => btn.textContent === "恢复此版本",
    )!;
    await act(async () => {
      restoreBtn.click();
    });

    expect(canLeaveNote).toHaveBeenCalled();
    expect(restoreNoteHistory).toHaveBeenCalledWith("note-1", "20261206T120000123");
    expect(onRestored).toHaveBeenCalledWith(restoredNote);
    expect(onClose).toHaveBeenCalled();
  });
});
