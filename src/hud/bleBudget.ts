import { MAX_BLE_DATA_BYTES, type CompactHudFrame } from './payload';

function truncateUtf8(str: string, maxBytes: number): string {
  const buf = Buffer.from(str, 'utf8');
  if (buf.byteLength <= maxBytes) return str;
  let end = Math.max(0, maxBytes);
  while (end > 0 && (buf[end] & 0xc0) === 0x80) end--;
  return buf.subarray(0, end).toString('utf8');
}

export function fitFrameToBleBudget(
  frame: CompactHudFrame,
  maxBytes = MAX_BLE_DATA_BYTES,
): CompactHudFrame {
  const next: CompactHudFrame = { ...frame };
  const fields: Array<'primary' | 'turn'> = ['primary', 'turn'];

  for (const field of fields) {
    let guard = 0;
    while (Buffer.byteLength(JSON.stringify(next), 'utf8') > maxBytes && guard < 16) {
      const over = Buffer.byteLength(JSON.stringify(next), 'utf8') - maxBytes;
      const curBytes = Buffer.byteLength(next[field], 'utf8');
      const nextBytes = Math.max(0, curBytes - over - 8);
      const shrunk = truncateUtf8(next[field], nextBytes);
      if (shrunk === next[field]) break;
      next[field] = shrunk;
      guard++;
    }
  }
  return next;
}
