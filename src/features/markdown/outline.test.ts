import { describe, expect, test } from "vitest";
import { buildOutlineTree, collectParentOffsets, extractOutline } from "./outline";

describe("extractOutline", () => {
  test("extracts H1-H6 headings with levels, line numbers, and offsets", () => {
    const content = [
      "# 一级标题",
      "正文内容",
      "## 二级标题",
      "### 三级标题",
      "#### 四级标题",
      "##### 五级标题",
      "###### 六级标题",
    ].join("\n");

    const outline = extractOutline(content);
    expect(outline).toEqual([
      { level: 1, text: "一级标题", offset: 0, line: 1 },
      { level: 2, text: "二级标题", offset: 12, line: 3 },
      { level: 3, text: "三级标题", offset: 20, line: 4 },
      { level: 4, text: "四级标题", offset: 29, line: 5 },
      { level: 5, text: "五级标题", offset: 39, line: 6 },
      { level: 6, text: "六级标题", offset: 50, line: 7 },
    ]);
  });

  test("strips inline formatting and images to plain text", () => {
    const content = [
      "# **加粗** 与 *斜体* 和 `代码`",
      "## 查看 [链接文字](https://example.com) ![图标](img.png)",
    ].join("\n");

    const outline = extractOutline(content);
    expect(outline.map((item) => item.text)).toEqual([
      "加粗 与 斜体 和 代码",
      "查看 链接文字 图标",
    ]);
  });

  test("ignores hash lines inside fenced code blocks", () => {
    const content = [
      "# 真实标题",
      "```bash",
      "# 这不是标题",
      "## 也不是标题",
      "```",
      "## 第二个真实标题",
    ].join("\n");

    const outline = extractOutline(content);
    expect(outline.map((item) => ({ level: item.level, text: item.text }))).toEqual([
      { level: 1, text: "真实标题" },
      { level: 2, text: "第二个真实标题" },
    ]);
  });

  test("supports setext headings, duplicate titles, CRLF, and skips empty headings", () => {
    const content = [
      "Setext 一级",
      "===",
      "## ",
      "## 重复标题",
      "Setext 二级",
      "---",
      "## 重复标题",
    ].join("\r\n");

    const outline = extractOutline(content);
    expect(outline).toEqual([
      { level: 1, text: "Setext 一级", offset: 0, line: 1 },
      { level: 2, text: "重复标题", offset: 21, line: 4 },
      { level: 2, text: "Setext 二级", offset: 30, line: 5 },
      { level: 2, text: "重复标题", offset: 46, line: 7 },
    ]);
  });
});

describe("buildOutlineTree & collectParentOffsets", () => {
  test("builds nested parent-child branches across multiple H1/H2/H3 sections", () => {
    const headings = extractOutline([
      "# 第一章",
      "## 1.1 背景",
      "### 1.1.1 细节",
      "## 1.2 目标",
      "# 第二章",
      "## 2.1 方案",
    ].join("\n"));

    const tree = buildOutlineTree(headings);
    expect(tree.map((node) => ({
      text: node.text,
      children: node.children.map((c) => ({
        text: c.text,
        children: c.children.map((g) => g.text),
      })),
    }))).toEqual([
      {
        text: "第一章",
        children: [
          { text: "1.1 背景", children: ["1.1.1 细节"] },
          { text: "1.2 目标", children: [] },
        ],
      },
      {
        text: "第二章",
        children: [
          { text: "2.1 方案", children: [] },
        ],
      },
    ]);

    expect(collectParentOffsets(tree)).toEqual([
      headings[0].offset,
      headings[1].offset,
      headings[4].offset,
    ]);
  });

  test("attaches skipped heading levels cleanly under nearest enclosing heading", () => {
    const headings = extractOutline([
      "# H1",
      "### H3",
      "## H2",
    ].join("\n"));

    const tree = buildOutlineTree(headings);
    expect(tree).toHaveLength(1);
    expect(tree[0].text).toBe("H1");
    expect(tree[0].children.map((c) => c.text)).toEqual(["H3", "H2"]);
    expect(collectParentOffsets(tree)).toEqual([headings[0].offset]);
  });

  test("keeps lower-level headings before higher-level headings as sibling roots", () => {
    const headings = extractOutline([
      "## 先出现二级",
      "### 二级下的三级",
      "# 后出现一级",
    ].join("\n"));

    const tree = buildOutlineTree(headings);
    expect(tree.map((n) => n.text)).toEqual(["先出现二级", "后出现一级"]);
    expect(tree[0].children.map((c) => c.text)).toEqual(["二级下的三级"]);
    expect(tree[1].children).toEqual([]);
    expect(collectParentOffsets(tree)).toEqual([headings[0].offset]);
  });
});
