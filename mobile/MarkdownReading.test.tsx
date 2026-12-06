import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { MarkdownReading } from "./MarkdownReading";

const noteId = "a".repeat(32);
const digest = "b".repeat(64);

describe("Android Markdown images", () => {
  test("resolves Unicode and escaped paths to the saved image for the open note", () => {
    const content = "![流程](images/流程%20图.png)";
    const markup = renderToStaticMarkup(<MarkdownReading content={content} noteId={noteId}
      references={new Map([["images/流程 图.png", digest]])} />);
    expect(markup).toContain(`src="/note-images/${noteId}/${digest}"`);
    expect(markup).toContain('alt="流程"');
  });

  test("shows a readable fallback for unavailable paths and leaves navigation links intact", () => {
    const content = "![示意](https://example.com/chart.png) [帮助](https://example.com/help)";
    const markup = renderToStaticMarkup(<MarkdownReading content={content} noteId={noteId} references={new Map()} />);
    expect(markup).toContain("图片暂不可用");
    expect(markup).not.toContain("chart.png");
    expect(markup).toContain('href="https://example.com/help"');
  });
});
