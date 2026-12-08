// Code 128 encoder (ISO/IEC 15417), code set C only: pickup codes are digits, and set C packs two digits per symbol,
// so the bars come out about twice as wide as in set B for the same printed width — easier to read from a phone screen.
// No dependency, no canvas: the result is a list of bar widths in modules that a component draws as SVG rects.

/** Bar/space widths of the 107 Code 128 symbols (value → 6 elements, stop → 7). Every symbol is 11 modules wide. */
const PATTERNS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312", "132212", "221213",
  "221312", "231212", "112232", "122132", "122231", "113222", "123122", "123221", "223211", "221132",
  "221231", "213212", "223112", "312131", "311222", "321122", "321221", "312212", "322112", "322211",
  "212123", "212321", "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121", "313121", "211331",
  "231131", "213113", "213311", "213131", "311123", "311321", "331121", "312113", "312311", "332111",
  "314111", "221411", "431111", "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112", "421211", "212141",
  "214121", "412121", "111143", "111341", "131141", "114113", "114311", "411113", "411311", "113141",
  "114131", "311141", "411131", "211412", "211214", "211232", "2331112",
] as const;

const START_C = 105;
const STOP = 106;

export const CODE128_PATTERNS: readonly string[] = PATTERNS;

/** Symbol values for an even-length digit string in code set C: start, data, check symbol, stop. */
export function code128CSymbols(digits: string): number[] {
  if (!/^(\d\d)+$/.test(digits)) throw new Error("Code 128 C needs a non-empty, even number of digits");
  const data: number[] = [];
  for (let i = 0; i < digits.length; i += 2) data.push(Number(digits.slice(i, i + 2)));
  let sum = START_C;
  data.forEach((v, i) => (sum += v * (i + 1)));
  return [START_C, ...data, sum % 103, STOP];
}

export interface Code128Bars {
  /** Alternating bar/space widths in modules, starting with a bar (quiet zones not included). */
  widths: number[];
  /** Total width in modules without quiet zones. */
  modules: number;
}

export function encodeCode128C(digits: string): Code128Bars {
  const widths: number[] = [];
  for (const s of code128CSymbols(digits)) for (const ch of PATTERNS[s]) widths.push(Number(ch));
  return { widths, modules: widths.reduce((a, b) => a + b, 0) };
}

/** Bars as [x, width] in modules, x counted from the left edge including the quiet zone. */
export function code128Rects(digits: string, quietZone = 10): { rects: [number, number][]; totalModules: number } {
  const { widths, modules } = encodeCode128C(digits);
  const rects: [number, number][] = [];
  let x = quietZone;
  widths.forEach((w, i) => {
    if (i % 2 === 0) rects.push([x, w]);
    x += w;
  });
  return { rects, totalModules: modules + quietZone * 2 };
}
