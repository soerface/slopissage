const KEEP = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND']);

/** Image servers write the prompt into the PNG's metadata, where curious players would find it. */
export function stripPng(png) {
  if (png.length < 8 || png.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  const parts = [png.subarray(0, 8)];
  for (let pos = 8; pos + 12 <= png.length; ) {
    const end = pos + 12 + png.readUInt32BE(pos);
    if (KEEP.has(png.toString('latin1', pos + 4, pos + 8))) parts.push(png.subarray(pos, end));
    pos = end;
  }
  return Buffer.concat(parts);
}
