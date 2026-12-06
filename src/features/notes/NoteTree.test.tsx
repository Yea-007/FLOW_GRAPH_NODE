// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";
import type { NoteTreeNode } from "./types";
import { NoteTree } from "./NoteTree";

function makeNode(id: string, title: string, preview = "摘要"): NoteTreeNode {
  return {
    kind: "markdown",
    id,
    title,
    fileName: `${id}.md`,
    createdAt: "2026-12-06T10:00:00Z",
    updatedAt: "2026-12-06T10:00:00Z",
    wordCount: 10,
    preview,
    parentId: null,
    sortOrder: 0,
    children: [],
  };
}

describe("NoteTree", () => {
  let root: Root | null = null;

  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.body.innerHTML = "";
  });

  test("renders conflict badge for conflict copies and highlights search snippets", () => {
    const conflict = makeNode("n1", "周报（手机冲突副本）");
    const regular = makeNode("n2", "C++ 笔记");
    const snippets = new Map<string, string>([
      ["n2", "…介绍 C++ 模板与智能指针…"],
    ]);

    const container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <NoteTree
          notes={[conflict, regular]}
          allNotes={[conflict, regular]}
          selectedId="n2"
          hoveredId={null}
          snippets={snippets}
          searchQuery="c++"
          onSelectNote={vi.fn()}
          onHoverNote={vi.fn()}
          onContextMenu={vi.fn()}
          onChangeIcon={vi.fn()}
          onCreateChild={vi.fn()}
          onMoveNote={vi.fn()}
        />,
      );
    });

    const badges = container.querySelectorAll('[aria-label*="保留的手机版本"]');
    expect(badges).toHaveLength(1);
    expect(badges[0].textContent).toBe("冲突");

    const marks = container.querySelectorAll("mark");
    expect(marks).toHaveLength(1);
    expect(marks[0].textContent).toBe("C++");
  });
});
