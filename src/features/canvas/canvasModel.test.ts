import { describe, expect, test } from "vitest";
import type { CanvasFile } from "../notes/types";
import { canvasContent, canvasSummary, legacyPaper } from "./canvasModel";

describe("canvasModel", () => {
  test("canvasSummary sorts boxes and items in reading order (top-to-bottom, left-to-right)", () => {
    const summary = canvasSummary({
      boxes: [
        { id: "b1", x: 320, y: 20, width: 200, text: "右上" },
        { id: "b2", x: 20, y: 20, width: 200, text: "左上" },
        { id: "b3", x: 100, y: 140, width: 200, text: "下方" },
      ],
      items: [
        { id: "i1", x: 40, y: 80, width: 180, type: "formula", source: "E=mc^2" },
        { id: "i2", x: 200, y: 80, width: 180, type: "table", cells: [["甲", "1"], ["乙", "2"]] },
      ],
    });

    expect(summary).toBe("左上\n右上\nE=mc^2\n甲 1\n乙 2\n下方");
  });

  test("canvasContent maps fields and supplies legacyPaper only for v1 without background", () => {
    const v1: CanvasFile = {
      version: 1,
      id: "c1",
      title: "旧版",
      revision: 1,
      boxes: [{ id: "b1", x: 10, y: 10, width: 160, text: "内容" }],
    };
    expect(canvasContent(v1)).toEqual({
      boxes: v1.boxes,
      background: legacyPaper,
      items: undefined,
      strokes: undefined,
    });

    const v2: CanvasFile = {
      version: 2,
      id: "c2",
      title: "新版",
      revision: 3,
      boxes: [],
      background: { pattern: "grid", spacing: 24 },
      items: [{ id: "i1", x: 0, y: 0, width: 120, type: "link", name: "文档", url: "https://example.com" }],
      strokes: [{ id: "s1", points: [{ x: 1, y: 2 }], color: "#000000", width: 2, highlighter: false }],
    };
    expect(canvasContent(v2)).toEqual({
      boxes: v2.boxes,
      background: v2.background,
      items: v2.items,
      strokes: v2.strokes,
    });
  });
});
