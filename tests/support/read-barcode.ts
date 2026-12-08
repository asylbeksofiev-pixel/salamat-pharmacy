// Test helper: reads Code 128 barcodes from a picture with ZXing (WASM from node_modules, no network).
// Used by the unit tests (rendered SVG) and the end-to-end test (a screenshot of the customer's order page).
// Resolved from the working directory (the repository root), so it loads the same way under Vitest and Playwright.
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import sharp from "sharp";

let ready: Promise<typeof import("zxing-wasm/reader")> | null = null;
function zxing() {
  ready ??= (async () => {
    const z = await import("zxing-wasm/reader");
    const wasm = await readFile(createRequire(join(process.cwd(), "package.json")).resolve("zxing-wasm/reader/zxing_reader.wasm"));
    await z.prepareZXingModule({ overrides: { wasmBinary: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) as ArrayBuffer }, fireImmediately: true });
    return z;
  })();
  return ready;
}

/** Texts of the Code 128 barcodes found in the image (PNG, JPEG, SVG…). */
export async function readCode128(image: Buffer): Promise<string[]> {
  const z = await zxing();
  const { data, info } = await sharp(image).flatten({ background: "#ffffff" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const found = await z.readBarcodes(
    { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height, colorSpace: "srgb" } as unknown as ImageData,
    { formats: ["Code128"], tryHarder: false, maxNumberOfSymbols: 4 },
  );
  return found.filter((b) => b.isValid).map((b) => b.text);
}
