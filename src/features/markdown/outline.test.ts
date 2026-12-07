import { describe, expect, test } from "vitest";
import { extractOutline } from "./outline";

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
