import { chunkPacketByMtu, BleFrameAssembler } from './bleFramer';
import { serializeHudFrame, type CompactHudFrame } from './payload';

export interface TmapNotificationInput {
  packageName: string;
  title?: string;
  text?: string;
  subText?: string;
  postedAtMs: number;
}

export interface TmapHudAdapterOptions {
  maxLineChars?: number;
  defaultMode?: 'CAR' | 'WALK' | 'TRANSIT';
}

export interface TmapNotificationParser {
  parseToCompactFrame(
    input: TmapNotificationInput,
    seq: number,
    options?: TmapHudAdapterOptions,
  ): CompactHudFrame | null;
}

export function encodeTmapNotificationToChunks(
  parser: TmapNotificationParser,
  input: TmapNotificationInput,
  seq: number,
  mtuPayloadBytes: number,
  options?: TmapHudAdapterOptions,
): Uint8Array[] | null {
  const frame = parser.parseToCompactFrame(input, seq, options);
  if (!frame) {
    return null;
  }
  const wirePacket = serializeHudFrame(frame);
  return chunkPacketByMtu(wirePacket, mtuPayloadBytes);
}

export function createTmapFrameAssembler(
  onFrame: (frame: CompactHudFrame) => void,
  onError?: (err: unknown, discardedBytes: number) => void,
): BleFrameAssembler {
  return new BleFrameAssembler({
    onFrame,
    onError,
  });
}
