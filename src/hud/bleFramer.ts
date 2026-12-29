import { CompactHudFrame, FRAME_FOOTER, FRAME_HEADER, parseHudFrame } from './payload';

export const DEFAULT_BLE_CHUNK_BYTES = 20;
export const DEFAULT_MAX_ASSEMBLER_BUFFER_BYTES = 4096;

export function chunkPacketByMtu(packet: Buffer, mtuPayloadBytes = DEFAULT_BLE_CHUNK_BYTES): Buffer[] {
  if (mtuPayloadBytes < 1) {
    throw new Error(`Invalid MTU payload size: ${mtuPayloadBytes}`);
  }
  const chunks: Buffer[] = [];
  for (let offset = 0; offset < packet.byteLength; offset += mtuPayloadBytes) {
    chunks.push(packet.subarray(offset, Math.min(offset + mtuPayloadBytes, packet.byteLength)));
  }
  return chunks;
}

export interface AssembledFrameResult {
  frames: CompactHudFrame[];
  droppedBytes: number;
  errors: string[];
}

export interface BleFrameAssemblerOptions {
  maxBufferBytes?: number;
  onFrame?: (frame: CompactHudFrame) => void;
  onError?: (err: unknown, discardedBytes: number) => void;
  onReset?: (reason: string) => void;
}

export class BleFrameAssembler {
  private buffer: Buffer = Buffer.alloc(0);
  private readonly maxBufferBytes: number;
  private readonly onFrame?: (frame: CompactHudFrame) => void;
  private readonly onError?: (err: unknown, discardedBytes: number) => void;
  private readonly onReset?: (reason: string) => void;

  constructor(options: BleFrameAssemblerOptions = {}) {
    this.maxBufferBytes = options.maxBufferBytes ?? DEFAULT_MAX_ASSEMBLER_BUFFER_BYTES;
    this.onFrame = options.onFrame;
    this.onError = options.onError;
    this.onReset = options.onReset;
  }

  private discardFrom(nextHeaderOffset: number, reason: string, errors: string[]): number {
    const clamped = Math.max(1, Math.min(nextHeaderOffset, this.buffer.byteLength));
    errors.push(reason);
    this.onError?.(new Error(reason), clamped);
    this.buffer = this.buffer.subarray(clamped);
    return clamped;
  }

  public push(chunk: Uint8Array): AssembledFrameResult {
    this.buffer = Buffer.concat([this.buffer, Buffer.from(chunk)]);

    const frames: CompactHudFrame[] = [];
    const errors: string[] = [];
    let droppedBytes = 0;

    if (this.buffer.byteLength > this.maxBufferBytes) {
      const overflowBytes = this.buffer.byteLength;
      droppedBytes += overflowBytes;
      const msg = `Assembler buffer exceeded ${this.maxBufferBytes} bytes; resetting`;
      errors.push(msg);
      this.onError?.(new Error(msg), overflowBytes);
      this.reset('buffer_overflow');
      return { frames, droppedBytes, errors };
    }

    while (this.buffer.byteLength > 0) {
      const headerIdx = this.buffer.indexOf(FRAME_HEADER);
      if (headerIdx === -1) {
        const discarded = this.buffer.byteLength;
        droppedBytes += discarded;
        this.onError?.(new Error('No frame header found; discarding buffer'), discarded);
        this.buffer = Buffer.alloc(0);
        break;
      }

      if (headerIdx > 0) {
        droppedBytes += headerIdx;
        this.buffer = this.buffer.subarray(headerIdx);
      }

      if (this.buffer.byteLength < 6) {
        break;
      }

      const dataLen = (this.buffer[1] << 8) | this.buffer[2];
      const expectedTotal = 5 + dataLen;

      if (this.buffer.byteLength < expectedTotal) {
        break;
      }

      const candidate = this.buffer.subarray(0, expectedTotal);
      const nextHeaderRel = this.buffer.subarray(1).indexOf(FRAME_HEADER);
      const nextOffset = nextHeaderRel === -1 ? expectedTotal : nextHeaderRel + 1;

      if (candidate[expectedTotal - 1] !== FRAME_FOOTER) {
        droppedBytes += this.discardFrom(nextOffset, 'Footer mismatch during reassembly; resyncing', errors);
        continue;
      }

      try {
        const frame = parseHudFrame(Buffer.from(candidate));
        frames.push(frame);
        this.onFrame?.(frame);
        this.buffer = this.buffer.subarray(expectedTotal);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        droppedBytes += this.discardFrom(nextOffset, msg, errors);
      }
    }

    return { frames, droppedBytes, errors };
  }

  public get pendingBytes(): number {
    return this.buffer.byteLength;
  }

  public reset(reason = 'manual_reset'): void {
    this.buffer = Buffer.alloc(0);
    this.onReset?.(reason);
  }
}
