import { createEvenHubSdkTransport } from './evenhubSdkFactory';
import {
  EvenHubSdkClient,
  EvenHubSdkDevice,
  EvenHubSdkTelemetryPayload,
} from './evenhubSdkTransport';
import { SimulatorConfig } from './simulatorConfig';

export type EvenHubGattWriteMode = 'without-response' | 'with-response';

export interface EvenHubGattConfig {
  serviceUuid: string;
  txCharacteristicUuid: string;
  rxCharacteristicUuid: string;
  writeMode?: EvenHubGattWriteMode;
  fallbackMtuBytes?: number;
  minPayloadBytes?: number;
}

export interface NativeBleConnectionResult {
  deviceId: string;
  deviceName?: string;
  negotiatedMtuBytes?: number;
  firmwareVersion?: string;
}

export interface NativeBleNotificationEvent {
  characteristicUuid: string;
  data: Uint8Array;
}

export type NativeBleDisconnectReason = string | undefined;

export interface NativeEvenHubBleBridge {
  connect(deviceId: string, serviceUuid: string): Promise<NativeBleConnectionResult>;
  disconnect(deviceId?: string): Promise<void>;
  requestMtu?(deviceId: string, desiredMtuBytes: number): Promise<number>;
  writeCharacteristic(params: {
    deviceId: string;
    serviceUuid: string;
    characteristicUuid: string;
    data: Uint8Array;
    mode: EvenHubGattWriteMode;
  }): Promise<void>;
  subscribeNotifications(params: {
    deviceId: string;
    serviceUuid: string;
    characteristicUuid: string;
    onData: (event: NativeBleNotificationEvent) => void;
    onDisconnect?: (reason?: NativeBleDisconnectReason) => void;
    onError?: (error: unknown) => void;
  }): () => void;
}

export interface EvenHubNativeSdkAdapterOptions {
  bridge: NativeEvenHubBleBridge;
  gatt: EvenHubGattConfig;
  parseRxTelemetry?: (data: Uint8Array) => EvenHubSdkTelemetryPayload | null;
  preferredMtuBytes?: number;
}

const ATT_HEADER_BYTES = 3;

export class EvenHubNativeSdkAdapter implements EvenHubSdkClient {
  private readonly bridge: NativeEvenHubBleBridge;
  private readonly gatt: Required<
    Pick<EvenHubGattConfig, 'serviceUuid' | 'txCharacteristicUuid' | 'rxCharacteristicUuid'>
  > & {
    writeMode: EvenHubGattWriteMode;
    fallbackMtuBytes: number;
    minPayloadBytes: number;
  };
  private readonly parseRxTelemetry?: (data: Uint8Array) => EvenHubSdkTelemetryPayload | null;
  private readonly preferredMtuBytes: number;

  private activeDeviceId: string | null = null;
  private activeUnsubscribe: (() => void) | null = null;
  private readonly listeners = new Set<(payload: EvenHubSdkTelemetryPayload) => void>();

  constructor(options: EvenHubNativeSdkAdapterOptions) {
    this.bridge = options.bridge;
    this.gatt = {
      serviceUuid: options.gatt.serviceUuid,
      txCharacteristicUuid: options.gatt.txCharacteristicUuid,
      rxCharacteristicUuid: options.gatt.rxCharacteristicUuid,
      writeMode: options.gatt.writeMode ?? 'without-response',
      fallbackMtuBytes: options.gatt.fallbackMtuBytes ?? 23,
      minPayloadBytes: options.gatt.minPayloadBytes ?? 20,
    };
    this.parseRxTelemetry = options.parseRxTelemetry;
    this.preferredMtuBytes = options.preferredMtuBytes ?? 185;
  }

  async connect(deviceId: string): Promise<EvenHubSdkDevice> {
    this.cleanupNativeSubscription();

    const conn = await this.bridge.connect(deviceId, this.gatt.serviceUuid);
    const resolvedDeviceId = conn.deviceId || deviceId;
    this.activeDeviceId = resolvedDeviceId;

    let negotiatedMtu = conn.negotiatedMtuBytes;
    if (this.bridge.requestMtu) {
      try {
        negotiatedMtu = await this.bridge.requestMtu(resolvedDeviceId, this.preferredMtuBytes);
      } catch {
        // 연결 시 협상된 MTU 유지 또는 폴백 사용
      }
    }

    const effectiveMtu = negotiatedMtu ?? this.gatt.fallbackMtuBytes;
    const mtuPayloadBytes = Math.max(
      this.gatt.minPayloadBytes,
      effectiveMtu - ATT_HEADER_BYTES,
    );

    this.bindNativeSubscription(resolvedDeviceId);

    return {
      id: resolvedDeviceId,
      name: conn.deviceName ?? 'Even G2 HUD',
      mtuPayloadBytes,
      firmwareVersion: conn.firmwareVersion,
    };
  }

  async disconnect(): Promise<void> {
    const targetId = this.activeDeviceId ?? undefined;
    this.cleanupNativeSubscription();
    this.activeDeviceId = null;
    await this.bridge.disconnect(targetId);
  }

  async writeCharacteristic(chunk: Uint8Array): Promise<void> {
    if (!this.activeDeviceId) {
      throw new Error('EvenHubNativeSdkAdapter is not connected to a device.');
    }

    await this.bridge.writeCharacteristic({
      deviceId: this.activeDeviceId,
      serviceUuid: this.gatt.serviceUuid,
      characteristicUuid: this.gatt.txCharacteristicUuid,
      data: chunk,
      mode: this.gatt.writeMode,
    });
  }

  subscribeTelemetry(listener: (payload: EvenHubSdkTelemetryPayload) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.cleanupNativeSubscription();
      }
    };
  }

  private bindNativeSubscription(deviceId: string): void {
    this.activeUnsubscribe = this.bridge.subscribeNotifications({
      deviceId,
      serviceUuid: this.gatt.serviceUuid,
      characteristicUuid: this.gatt.rxCharacteristicUuid,
      onData: (event) => {
        if (event.characteristicUuid !== this.gatt.rxCharacteristicUuid) {
          return;
        }
        const parsed = this.parseRxTelemetry?.(event.data);
        if (parsed) {
          this.emit(parsed);
        }
      },
      onDisconnect: (reason) => {
        this.emit({ type: 'disconnected', reason: reason ?? 'native_gatt_disconnected' });
      },
      onError: (error) => {
        const message = error instanceof Error ? error.message : String(error);
        this.emit({ type: 'error', reason: message } as EvenHubSdkTelemetryPayload);
      },
    });
  }

  private cleanupNativeSubscription(): void {
    if (this.activeUnsubscribe) {
      const unsub = this.activeUnsubscribe;
      this.activeUnsubscribe = null;
      try {
        unsub();
      } catch {
        // 해제 중 네이티브 예외 보호
      }
    }
  }

  private emit(payload: EvenHubSdkTelemetryPayload): void {
    for (const listener of this.listeners) {
      listener(payload);
    }
  }
}

export function createNativeEvenHubTransport(
  config: SimulatorConfig,
  bridge: NativeEvenHubBleBridge,
  gatt: EvenHubGattConfig,
) {
  const sdkClient = new EvenHubNativeSdkAdapter({
    bridge,
    gatt,
    preferredMtuBytes: config.mtuPayloadBytes + ATT_HEADER_BYTES,
  });

  return createEvenHubSdkTransport({
    config,
    sdkClient,
  });
}
