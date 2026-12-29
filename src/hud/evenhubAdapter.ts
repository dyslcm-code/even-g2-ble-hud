import { CompactHudFrame } from './payload';

export type HudConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface HudDeviceInfo {
  deviceId: string;
  name?: string;
  mtuPayloadBytes: number;
  firmwareVersion?: string;
}

export interface HudTelemetryEvent {
  type: 'state' | 'ack' | 'nack' | 'error';
  state?: HudConnectionState;
  sequence?: number;
  reason?: string;
}

export interface EvenHubTransport {
  readonly state: HudConnectionState;
  connect(deviceId?: string): Promise<HudDeviceInfo>;
  disconnect(): Promise<void>;
  getMtuPayloadBytes(): number;
  writeChunk(chunk: Uint8Array, opts?: { withResponse?: boolean }): Promise<void>;
  onTelemetry?(listener: (event: HudTelemetryEvent) => void): () => void;
}

export interface EvenHubHudAdapter {
  readonly transport: EvenHubTransport;
  sendFrame(frame: CompactHudFrame, opts?: { pacingMs?: number }): Promise<void>;
  renderLines(lines: string[]): Promise<void>;
}
