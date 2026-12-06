import { describe, expect, test } from "vitest";
import { libraryRows, type Entry } from "./libraryTree";

function note(id: string, title: string, parentId?: string): Entry {
  return { id, title, parentId, kind: "markdown", preview: "摘要", updated: 1 };
}

describe("mobile note library", () => {
  const entries = [
    note("second", "第二章", "course"),
    note("shelf", "书架"),
    note("course", "课程", "shelf"),
    note("first", "第一章", "course"),
    note("orphan", "本地笔记", "missing"),
  ];

  test("opens nested folders in desktop order and surfaces notes with missing parents", () => {
    expect(libraryRows(entries, new Set(), "").map(row => row.note.id)).toEqual(["shelf", "orphan"]);
    expect(libraryRows(entries, new Set(["shelf", "course"]), "").map(row => [row.note.id, row.depth])).toEqual([
      ["shelf", 0], ["course", 1], ["second", 2], ["first", 2], ["orphan", 0],
    ]);
  });

  test("searches inside collapsed folders and includes the folder path", () => {
    const rows = libraryRows(entries, new Set(), "第一章");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ path: "书架 / 课程", note: { id: "first" } });

    const bodyRows = libraryRows(entries, new Set(), "正文关键词", new Set(["second"]));
    expect(bodyRows).toHaveLength(1);
    expect(bodyRows[0]).toMatchObject({ path: "书架 / 课程", note: { id: "second" } });
  });
});
