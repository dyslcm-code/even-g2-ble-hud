import {
  EvenHubGattConfig,
  NativeEvenHubBleBridge,
} from './evenhubNativeSdkAdapter';

export interface BridgeMapperOptions {
  writeTimeoutMs?: number;
}

export interface EvenHubSdkClientLike {
  connectDevice(id: string, serviceUuid: string): Promise<{
    id: string;
    name?: string;
    mtu?: number;
    firmware?: string;
  }>;
  disconnectDevice(id?: string): Promise<void>;
  setMtu?(id: string, mtu: number): Promise<number>;
  write(
    id: string,
    serviceUuid: string,
    charUuid: string,
    bytes: Uint8Array,
    withResponse: boolean,
  ): Promise<void>;
  onNotify(
    id: string,
    serviceUuid: string,
    charUuid: string,
    handlers: {
      onValue: (raw: ArrayBufferView | ArrayBuffer) => void;
      onClose?: (reason?: string) => void;
      onError?: (err: unknown) => void;
    },
  ): () => void;
}

function writeWithTimeout<T>(
  promiseFactory: () => Promise<T>,
  timeoutMs: number | undefined,
  onLateSettlement?: (err: unknown) => void,
): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) {
    return promiseFactory();
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      reject(new Error(`ble_write_timeout_${timeoutMs}ms`));
    }, timeoutMs);

    promiseFactory()
      .then((value) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve(value);
        }
      })
      .catch((err) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        } else {
          onLateSettlement?.(err);
        }
      });
  });
}

export function mapSdkToBleBridge(
  sdk: EvenHubSdkClientLike,
  gatt: EvenHubGattConfig,
  options?: BridgeMapperOptions,
): NativeEvenHubBleBridge {
  let writeQueue: Promise<void> = Promise.resolve();
  let sessionGen = 0;

  const toCopiedBytes = (raw: ArrayBufferView | ArrayBuffer): Uint8Array => {
    if (raw instanceof ArrayBuffer) {
      return new Uint8Array(raw).slice();
    }
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength).slice();
  };

  return {
    connect: async (deviceId, serviceUuid) => {
      const currentGen = ++sessionGen;
      const res = await sdk.connectDevice(deviceId, serviceUuid);
      if (currentGen !== sessionGen) {
        return {
          deviceId: res.id,
          deviceName: res.name,
          negotiatedMtuBytes: res.mtu,
          firmwareVersion: res.firmware,
        };
      }
      return {
        deviceId: res.id,
        deviceName: res.name,
        negotiatedMtuBytes: res.mtu,
        firmwareVersion: res.firmware,
      };
    },
    disconnect: async (deviceId) => {
      sessionGen += 1;
      writeQueue = Promise.resolve();
      await sdk.disconnectDevice(deviceId);
    },
    requestMtu: sdk.setMtu ? (deviceId, desired) => sdk.setMtu!(deviceId, desired) : undefined,
    writeCharacteristic: async ({ deviceId, serviceUuid, characteristicUuid, data, mode }) => {
      const payloadCopy = data.slice();
      const withResponse = mode === 'with-response';
      const expectedGen = sessionGen;
      const timeoutMs = options?.writeTimeoutMs;

      const task = writeQueue.then(() =>
        writeWithTimeout(
          () => sdk.write(deviceId, serviceUuid, characteristicUuid, payloadCopy, withResponse),
          timeoutMs,
          (lateErr) => {
            if (expectedGen === sessionGen) {
              void lateErr;
            }
          },
        ),
      );

      writeQueue = task.catch(() => undefined);
      await task;
    },
    subscribeNotifications: ({
      deviceId,
      serviceUuid,
      characteristicUuid,
      onData,
      onDisconnect,
      onError,
    }) => {
      const boundGen = sessionGen;
      return sdk.onNotify(deviceId, serviceUuid, characteristicUuid, {
        onValue: (raw) => {
          if (boundGen !== sessionGen) {
            return;
          }
          onData({
            characteristicUuid: gatt.rxCharacteristicUuid,
            data: toCopiedBytes(raw),
          });
        },
        onClose: (reason) => {
          if (boundGen !== sessionGen) {
            return;
          }
          onDisconnect?.(reason);
        },
        onError: (err) => {
          if (boundGen !== sessionGen) {
            return;
          }
          onError?.(err);
        },
      });
    },
  };
}
