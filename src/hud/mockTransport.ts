import { BleFrameAssembler } from './bleFramer';
import {
  EvenHubTransport,
  HudConnectionState,
  HudDeviceInfo,
  HudTelemetryEvent,
} from './evenhubAdapter';
import { CompactHudFrame } from './payload';
import { SequenceDeduplicator } from './sequenceDeduplicator';

export class MockBleTransport implements EvenHubTransport {
  private _state: HudConnectionState = 'disconnected';
  private mtuPayloadBytes: number;
  private remainingFailures = 0;
  private readonly listeners = new Set<(event: HudTelemetryEvent) => void>();
  private readonly assembler = new BleFrameAssembler();
  private readonly deduplicator = new SequenceDeduplicator();

  public readonly sentChunks: Uint8Array[] = [];
  public readonly assembledFrames: CompactHudFrame[] = [];
  public readonly acceptedFrames: CompactHudFrame[] = [];
  public readonly duplicateFrames: CompactHudFrame[] = [];
  public readonly assemblerErrors: string[] = [];

  constructor(mtuPayloadBytes = 20) {
    this.mtuPayloadBytes = mtuPayloadBytes;
  }

  public get state(): HudConnectionState {
    return this._state;
  }

  public injectWriteFailures(count: number): void {
    this.remainingFailures = Math.max(0, count);
  }

  public async connect(deviceId = 'even-g2-mock'): Promise<HudDeviceInfo> {
    this._state = 'connecting';
    this.emit({ type: 'state', state: this._state });

    this._state = 'connected';
    this.emit({ type: 'state', state: this._state });

    return {
      deviceId,
      name: 'Even G2 Mock',
      mtuPayloadBytes: this.mtuPayloadBytes,
      firmwareVersion: 'mock-1.0.0',
    };
  }

  public async disconnect(): Promise<void> {
    this._state = 'disconnected';
    this.emit({ type: 'state', state: this._state });
  }

  public getMtuPayloadBytes(): number {
    return this.mtuPayloadBytes;
  }

  public async writeChunk(chunk: Uint8Array, _opts?: { withResponse?: boolean }): Promise<void> {
    if (this._state !== 'connected') {
      throw new Error(`Transport not connected: ${this._state}`);
    }

    if (this.remainingFailures > 0) {
      this.remainingFailures -= 1;
      this.emit({ type: 'nack', reason: 'Simulated BLE write failure' });
      throw new Error('Simulated BLE write failure');
    }

    const copy = Uint8Array.from(chunk);
    this.sentChunks.push(copy);

    const res = this.assembler.push(copy);
    this.assemblerErrors.push(...res.errors);

    for (const frame of res.frames) {
      this.assembledFrames.push(frame);
      const decision = this.deduplicator.checkAndRecord(frame.seq);
      if (decision.accepted) {
        this.acceptedFrames.push(frame);
        this.emit({ type: 'ack', sequence: frame.seq ?? this.acceptedFrames.length });
      } else {
        this.duplicateFrames.push(frame);
      }
    }
  }

  public onTelemetry(listener: (event: HudTelemetryEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(event: HudTelemetryEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
