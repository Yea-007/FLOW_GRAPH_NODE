import { describe, expect, test } from "vitest";
import { readSpreadsheet } from "./canvasImport";

describe("canvasImport", () => {
  test("parses CSV files with quoted commas, escaped quotes, and UTF-8 BOM", async () => {
    const csv = '\uFEFF"姓名","备注"\n"张三","包含, 逗号和""引号"""\n"李四","普通"\n';
    const file = new File([csv], "contacts.csv", { type: "text/csv" });
    await expect(readSpreadsheet(file)).resolves.toEqual([
      ["姓名", "备注"],
      ["张三", '包含, 逗号和"引号"'],
      ["李四", "普通"],
    ]);
  });

  test("parses TSV files and pads short rows to uniform width", async () => {
    const tsv = "列A\t列B\t列C\n1\t2\n3\t4\t5";
    const file = new File([tsv], "sheet.TSV", { type: "text/tab-separated-values" });
    await expect(readSpreadsheet(file)).resolves.toEqual([
      ["列A", "列B", "列C"],
      ["1", "2", ""],
      ["3", "4", "5"],
    ]);
  });
});
