export const FRAME_HEADER = 0xaa;
export const FRAME_FOOTER = 0x55;
export const MAX_BLE_DATA_BYTES = 240;

export interface CompactHudFrame {
  seq?: number;
  mode: 'CAR' | 'WALK' | 'TRANSIT';
  turn: string;
  primary: string;
  distanceM?: number;
  stationsLeft?: number;
  exitAlarm?: boolean;
  remainM: number;
  remainSec: number;
}

export function computeChecksum(bytes: Uint8Array): number {
  let acc = 0;
  for (const b of bytes) {
    acc ^= b;
  }
  return acc & 0xff;
}

export function serializeHudFrame(frame: CompactHudFrame): Buffer {
  const compactJson = JSON.stringify(frame);
  const data = Buffer.from(compactJson, 'utf8');

  if (data.byteLength > MAX_BLE_DATA_BYTES) {
    throw new Error(`BLE payload too large: ${data.byteLength} > ${MAX_BLE_DATA_BYTES}`);
  }

  const lenHi = (data.byteLength >> 8) & 0xff;
  const lenLo = data.byteLength & 0xff;

  const checksumInput = new Uint8Array(2 + data.byteLength);
  checksumInput[0] = lenHi;
  checksumInput[1] = lenLo;
  checksumInput.set(data, 2);

  const checksum = computeChecksum(checksumInput);

  const packet = Buffer.alloc(5 + data.byteLength);
  packet[0] = FRAME_HEADER;
  packet[1] = lenHi;
  packet[2] = lenLo;
  data.copy(packet, 3);
  packet[3 + data.byteLength] = checksum;
  packet[4 + data.byteLength] = FRAME_FOOTER;

  return packet;
}

export function parseHudFrame(packet: Buffer): CompactHudFrame {
  if (packet.byteLength < 6) {
    throw new Error('Frame too short');
  }
  if (packet[0] !== FRAME_HEADER || packet[packet.byteLength - 1] !== FRAME_FOOTER) {
    throw new Error('Invalid frame header/footer');
  }

  const dataLen = (packet[1] << 8) | packet[2];
  const expectedLength = 5 + dataLen;
  if (packet.byteLength !== expectedLength) {
    throw new Error(`Length mismatch: got ${packet.byteLength}, expected ${expectedLength}`);
  }

  const data = packet.subarray(3, 3 + dataLen);
  const actualChecksum = packet[3 + dataLen];

  const checksumInput = new Uint8Array(2 + dataLen);
  checksumInput[0] = packet[1];
  checksumInput[1] = packet[2];
  checksumInput.set(data, 2);

  const expectedChecksum = computeChecksum(checksumInput);
  if (actualChecksum !== expectedChecksum) {
    throw new Error(`Checksum mismatch: got 0x${actualChecksum.toString(16)}, expected 0x${expectedChecksum.toString(16)}`);
  }

  return JSON.parse(data.toString('utf8')) as CompactHudFrame;
}
