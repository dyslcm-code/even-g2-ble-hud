import { chunkPacketByMtu } from './bleFramer';
import { EvenHubHudAdapter, EvenHubTransport } from './evenhubAdapter';
import { CompactHudFrame, serializeHudFrame } from './payload';
import { renderHudLines } from './renderer';

export interface SendFrameOptions {
  pacingMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  withResponse?: boolean;
  onLinesRendered?: (lines: string[]) => Promise<void> | void;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class HudOrchestrator implements EvenHubHudAdapter {
  public readonly transport: EvenHubTransport;
  private nextSeqValue = 0;
  private readonly defaultOptions: Required<Pick<SendFrameOptions, 'pacingMs' | 'maxRetries' | 'retryDelayMs' | 'withResponse'>>;
  private readonly lineSink?: (lines: string[]) => Promise<void> | void;

  constructor(
    transport: EvenHubTransport,
    defaults?: SendFrameOptions,
  ) {
    this.transport = transport;
    this.defaultOptions = {
      pacingMs: defaults?.pacingMs ?? 0,
      maxRetries: defaults?.maxRetries ?? 2,
      retryDelayMs: defaults?.retryDelayMs ?? 10,
      withResponse: defaults?.withResponse ?? false,
    };
    this.lineSink = defaults?.onLinesRendered;
  }

  public allocateSeq(): number {
    const seq = this.nextSeqValue;
    this.nextSeqValue = (this.nextSeqValue + 1) & 0xffff;
    return seq;
  }

  public async sendFrame(frame: CompactHudFrame, opts?: SendFrameOptions): Promise<void> {
    const pacingMs = opts?.pacingMs ?? this.defaultOptions.pacingMs;
    const maxRetries = opts?.maxRetries ?? this.defaultOptions.maxRetries;
    const retryDelayMs = opts?.retryDelayMs ?? this.defaultOptions.retryDelayMs;
    const withResponse = opts?.withResponse ?? this.defaultOptions.withResponse;

    const seq = frame.seq ?? this.allocateSeq();
    const sequencedFrame: CompactHudFrame = { ...frame, seq };
    const packet = serializeHudFrame(sequencedFrame);
    const mtu = this.transport.getMtuPayloadBytes();
    const chunks = chunkPacketByMtu(packet, mtu);

    let attempt = 0;
    while (true) {
      try {
        for (let i = 0; i < chunks.length; i += 1) {
          await this.transport.writeChunk(chunks[i], { withResponse });
          if (pacingMs > 0 && i < chunks.length - 1) {
            await sleep(pacingMs);
          }
        }
        break;
      } catch (err) {
        if (attempt >= maxRetries) {
          throw err;
        }
        attempt += 1;
        await sleep(retryDelayMs * attempt);
      }
    }

    const lines = renderHudLines(sequencedFrame);
    await this.renderLines(lines);
    if (opts?.onLinesRendered) {
      await opts.onLinesRendered(lines);
    }
  }

  public async renderLines(lines: string[]): Promise<void> {
    if (this.lineSink) {
      await this.lineSink(lines);
    }
  }
}
