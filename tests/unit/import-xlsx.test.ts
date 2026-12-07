// XLSX import keeps working when exceljs' zip, unzip and uuid dependencies are pinned to patched versions
// (package.json "overrides"). The streaming reader/writer exercise unzipper and archiver directly.
import { readFile } from "node:fs/promises";
import { PassThrough } from "node:stream";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { parseImportFile } from "@/server/import/parse";

async function streamToBuffer(stream: PassThrough): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

describe("XLSX import", () => {
  it("reads the published catalogue template", async () => {
    const parsed = await parseImportFile("catalog-import-template.xlsx", await readFile("public/templates/catalog-import-template.xlsx"));
    expect(parsed.fileType).toBe("xlsx");
    expect(parsed.headers).toContain("salamat_sku");
    expect(parsed.records.length).toBeGreaterThan(0);
  });

  it("reads text, rich text, formula results and Cyrillic from a generated workbook", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Лист1");
    ws.addRow(["sku", "name", "price"]);
    ws.addRow(["A-1", { richText: [{ text: "Парацетамол " }, { text: "500 мг" }] }, { formula: "400+50", result: 450 }]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const parsed = await parseImportFile("upload.xlsx", buf);
    expect(parsed.records).toEqual([{ sku: "A-1", name: "Парацетамол 500 мг", price: "450" }]);
  });

  it("streams a workbook out and back in (archiver, unzipper, uuid)", async () => {
    const out = new PassThrough();
    const done = streamToBuffer(out);
    const writer = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: false, useSharedStrings: false });
    const sheet = writer.addWorksheet("data");
    sheet.addConditionalFormatting({
      ref: "B2:B3",
      rules: [{ type: "dataBar", priority: 1, cfvo: [{ type: "min" }, { type: "max" }] } as never],
    });
    sheet.addRow(["sku", "stock"]).commit();
    sheet.addRow(["A-1", 5]).commit();
    sheet.addRow(["A-2", 7]).commit();
    sheet.commit();
    await writer.commit();
    const buf = await done;
    expect(buf.subarray(0, 2).toString("latin1")).toBe("PK");

    const rows: unknown[][] = [];
    const reader = new ExcelJS.stream.xlsx.WorkbookReader(PassThrough.from(buf) as never, {});
    for await (const ws of reader) {
      for await (const row of ws) rows.push((row.values as unknown[]).slice(1));
    }
    expect(rows).toEqual([["sku", "stock"], ["A-1", 5], ["A-2", 7]]);
  });
});
