import { EVENHUB_TRANSPORT_CONFIG } from '../evenhubTransportConfig';
import { DEFAULT_BLE_CHUNK_BYTES } from './bleFramer';
import {
  EvenHubTransport,
  HudConnectionState,
  HudDeviceInfo,
  HudTelemetryEvent,
} from './evenhubAdapter';

export interface EvenHubSdkDevice {
  id: string;
  name?: string;
  mtuPayloadBytes?: number;
  firmwareVersion?: string;
}

export interface EvenHubSdkTelemetryPayload {
  type: 'ack' | 'nack' | 'error' | 'disconnected';
  sequence?: number;
  reason?: string;
}

/** 실제 EvenHub SDK 클라이언트를 감싸는 최소 구조적 계약 */
export interface EvenHubSdkClient {
  connect(deviceId?: string): Promise<EvenHubSdkDevice>;
  disconnect(): Promise<void>;
  writeCharacteristic(chunk: Uint8Array, opts?: { withResponse?: boolean }): Promise<void>;
  subscribeTelemetry?(listener: (payload: EvenHubSdkTelemetryPayload) => void): () => void;
}

export interface TransportTimeoutPolicy {
  connectTimeoutMs: number;
  writeTimeoutMs: number;
  minMtuPayloadBytes: number;
}

export const DEFAULT_TIMEOUT_POLICY: TransportTimeoutPolicy = {
  connectTimeoutMs: 5000,
  writeTimeoutMs: EVENHUB_TRANSPORT_CONFIG.writeTimeoutMs,
  minMtuPayloadBytes: DEFAULT_BLE_CHUNK_BYTES,
};

export type HudTimeoutCode = 'CONNECT_TIMEOUT' | 'WRITE_TIMEOUT';

export class HudTimeoutError extends Error {
  public readonly code: HudTimeoutCode;
  public readonly timeoutMs: number;

  constructor(code: HudTimeoutCode, timeoutMs: number, message?: string) {
    super(message ?? `${code} after ${timeoutMs}ms`);
    this.name = 'HudTimeoutError';
    this.code = code;
    this.timeoutMs = timeoutMs;
  }
}

function runWithTimeout<T>(
  operation: () => Promise<T>,
  timeoutMs: number,
  code: HudTimeoutCode,
): Promise<T> {
  if (timeoutMs <= 0) {
    return operation();
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      reject(new HudTimeoutError(code, timeoutMs));
    }, timeoutMs);

    operation()
      .then((value) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(value);
      })
      .catch((err) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
  });
}

export class EvenHubSdkTransport implements EvenHubTransport {
  private _state: HudConnectionState = 'disconnected';
  private mtuPayloadBytes: number;
  private readonly client: EvenHubSdkClient;
  private readonly policy: TransportTimeoutPolicy;
  private readonly listeners = new Set<(event: HudTelemetryEvent) => void>();
  private unsubscribeSdkTelemetry?: () => void;

  constructor(
    client: EvenHubSdkClient,
    policy: Partial<TransportTimeoutPolicy> = {},
  ) {
    this.client = client;
    this.policy = {
      connectTimeoutMs: policy.connectTimeoutMs ?? DEFAULT_TIMEOUT_POLICY.connectTimeoutMs,
      writeTimeoutMs: policy.writeTimeoutMs ?? DEFAULT_TIMEOUT_POLICY.writeTimeoutMs,
      minMtuPayloadBytes: policy.minMtuPayloadBytes ?? DEFAULT_TIMEOUT_POLICY.minMtuPayloadBytes,
    };
    this.mtuPayloadBytes = this.policy.minMtuPayloadBytes;
  }

  public get state(): HudConnectionState {
    return this._state;
  }

  public getMtuPayloadBytes(): number {
    return this.mtuPayloadBytes;
  }

  public async connect(deviceId?: string): Promise<HudDeviceInfo> {
    const prevState = this._state;
    this._state = prevState === 'connected' ? 'reconnecting' : 'connecting';
    this.emit({ type: 'state', state: this._state });

    try {
      const device = await runWithTimeout(
        () => this.client.connect(deviceId),
        this.policy.connectTimeoutMs,
        'CONNECT_TIMEOUT',
      );

      const reportedMtu = device.mtuPayloadBytes ?? this.policy.minMtuPayloadBytes;
      this.mtuPayloadBytes = Math.max(this.policy.minMtuPayloadBytes, reportedMtu);

      this.unsubscribeSdkTelemetry?.();
      if (this.client.subscribeTelemetry) {
        this.unsubscribeSdkTelemetry = this.client.subscribeTelemetry((payload) => {
          if (payload.type === 'disconnected') {
            this._state = 'disconnected';
            this.emit({ type: 'state', state: this._state });
            return;
          }
          this.emit({
            type: payload.type,
            sequence: payload.sequence,
            reason: payload.reason,
          });
        });
      }

      this._state = 'connected';
      this.emit({ type: 'state', state: this._state });

      return {
        deviceId: device.id,
        name: device.name,
        mtuPayloadBytes: this.mtuPayloadBytes,
        firmwareVersion: device.firmwareVersion,
      };
    } catch (err) {
      this._state = 'disconnected';
      const reason = err instanceof Error ? err.message : String(err);
      this.emit({ type: 'error', state: this._state, reason });
      throw err;
    }
  }

  public async disconnect(): Promise<void> {
    this.unsubscribeSdkTelemetry?.();
    this.unsubscribeSdkTelemetry = undefined;
    try {
      await this.client.disconnect();
    } finally {
      this._state = 'disconnected';
      this.emit({ type: 'state', state: this._state });
    }
  }

  public async writeChunk(chunk: Uint8Array, opts?: { withResponse?: boolean }): Promise<void> {
    if (this._state !== 'connected') {
      throw new Error(`Transport not connected: ${this._state}`);
    }

    try {
      await runWithTimeout(
        () => this.client.writeCharacteristic(chunk, opts),
        this.policy.writeTimeoutMs,
        'WRITE_TIMEOUT',
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      if (err instanceof HudTimeoutError && err.code === 'WRITE_TIMEOUT') {
        this.emit({ type: 'nack', reason });
      } else {
        this.emit({ type: 'error', reason });
      }
      throw err;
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


