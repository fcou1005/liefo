/**
 * 64-bit difference hash of a photo (D-47), from decoded RGBA pixels: the picture without its bottom 7 %
 * (the caption bar the app burns in) is averaged down to 9×8 grey cells, each bit says whether a cell is
 * brighter than its right neighbour. Two photos of the same scene differ in a few bits.
 */
export function dhashFromRgba(width: number, height: number, rgba: Uint8Array): string | null {
  const h = Math.floor(height * 0.93);
  if (width < 9 || h < 8 || rgba.length < width * height * 4) return null;
  const cells = new Float64Array(72);
  const counts = new Uint32Array(72);
  const step = Math.max(1, Math.floor(Math.min(width, h) / 200));
  for (let y = 0; y < h; y += step) {
    const cy = Math.min(7, Math.floor((y * 8) / h));
    for (let x = 0; x < width; x += step) {
      const cx = Math.min(8, Math.floor((x * 9) / width));
      const i = (y * width + x) * 4;
      cells[cy * 9 + cx] += 0.299 * (rgba[i] as number) + 0.587 * (rgba[i + 1] as number) + 0.114 * (rgba[i + 2] as number);
      counts[cy * 9 + cx] += 1;
    }
  }
  const grey = (x: number, y: number) => (cells[y * 9 + x] as number) / Math.max(1, counts[y * 9 + x] as number);
  let hex = '';
  for (let y = 0; y < 8; y++) {
    let byte = 0;
    for (let x = 0; x < 8; x++) byte = (byte << 1) | (grey(x, y) > grey(x + 1, y) ? 1 : 0);
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}
