import { parseSheet } from "./canvasModel";

export async function readSpreadsheet(file: File) {
  if (!/\.xlsx$/i.test(file.name)) {
    return parseSheet((await file.text()).replace(/^\uFEFF/, ""), /\.tsv$/i.test(file.name) ? "\t" : ",");
  }
  const { readSheet } = await import("read-excel-file/browser");
  const rows = await readSheet(file, 1);
  if (!rows.length || !rows[0].length) throw new Error("第一个工作表没有可插入的数据。");
  if (rows.length > 200 || rows.some(row => row.length > 40)) throw new Error("电子表格最多支持 200 行、40 列。");
  const columns = rows.reduce((max, row) => Math.max(max, row.length), 1);
  return rows.map(row => Array.from({ length: columns }, (_, index) => {
    const cell = row[index];
    return cell instanceof Date ? cell.toISOString().slice(0, 10) : String(cell ?? "");
  }));
}

export async function renderPdf(file: File) {
  const { getDocument, GlobalWorkerOptions } = await import("pdfjs-dist");
  const { default: worker } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  GlobalWorkerOptions.workerSrc = worker;
  const task = getDocument({ data: await file.arrayBuffer(), maxImageSize: 25_000_000, useSystemFonts: true });
  const canvas = document.createElement("canvas");
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 30) throw new Error("一次最多插入 30 页 PDF。");
    const pages: { data: string; aspect: number }[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const size = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 1500 / Math.max(size.width, size.height) });
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      await page.render({ canvas, viewport }).promise;
      pages.push({ data: canvas.toDataURL("image/jpeg", 0.87), aspect: canvas.height / canvas.width });
      page.cleanup();
    }
    return pages;
  } finally {
    canvas.width = canvas.height = 0;
    await task.destroy();
  }
}
