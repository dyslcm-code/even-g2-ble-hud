import { EvenHubGattConfig } from '../../src/hud/evenhubNativeSdkAdapter';
import {
  EvenHubSdkClientLike,
  mapSdkToBleBridge,
} from '../../src/hud/evenhubSdkBridgeMapper';

const GATT: EvenHubGattConfig = {
  serviceUuid: '0000ffe0-0000-1000-8000-00805f9b34fb',
  txCharacteristicUuid: '0000ffe1-0000-1000-8000-00805f9b34fb',
  rxCharacteristicUuid: '0000ffe2-0000-1000-8000-00805f9b34fb',
  writeMode: 'without-response',
};

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('mapSdkToBleBridge', () => {
  test('serializes concurrent writes in order and recovers queue after a failed write', async () => {
    const firstGate = deferred<void>();
    const secondGate = deferred<void>();
    const calls: Array<{ seq: number; bytes: number[]; withResponse: boolean }> = [];

    let callIndex = 0;
    const sdk: EvenHubSdkClientLike = {
      connectDevice: async (id) => ({ id, name: 'Even G2', mtu: 185 }),
      disconnectDevice: async () => undefined,
      write: async (_id, _svc, _chr, bytes, withResponse) => {
        const idx = ++callIndex;
        calls.push({ seq: idx, bytes: Array.from(bytes), withResponse });
        if (idx === 1) {
          await firstGate.promise;
          throw new Error('gatt_write_failed');
        }
        if (idx === 2) {
          await secondGate.promise;
        }
      },
      onNotify: () => () => undefined,
    };

    const bridge = mapSdkToBleBridge(sdk, GATT);

    const p1 = bridge.writeCharacteristic({
      deviceId: 'dev-1',
      serviceUuid: GATT.serviceUuid,
      characteristicUuid: GATT.txCharacteristicUuid,
      data: new Uint8Array([1, 10]),
      mode: 'without-response',
    });
    const p2 = bridge.writeCharacteristic({
      deviceId: 'dev-1',
      serviceUuid: GATT.serviceUuid,
      characteristicUuid: GATT.txCharacteristicUuid,
      data: new Uint8Array([2, 20]),
      mode: 'with-response',
    });
    const p3 = bridge.writeCharacteristic({
      deviceId: 'dev-1',
      serviceUuid: GATT.serviceUuid,
      characteristicUuid: GATT.txCharacteristicUuid,
      data: new Uint8Array([3, 30]),
      mode: 'without-response',
    });

    // 첫 쓰기가 끝나기 전까지는 후속 쓰기가 SDK에 진입하지 않아야 함
    await Promise.resolve();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({ seq: 1, bytes: [1, 10], withResponse: false });

    firstGate.resolve();
    await expect(p1).rejects.toThrow(/gatt_write_failed/i);

    await Promise.resolve();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual({ seq: 2, bytes: [2, 20], withResponse: true });

    secondGate.resolve();
    await Promise.all([p2, p3]);

    expect(calls).toEqual([
      { seq: 1, bytes: [1, 10], withResponse: false },
      { seq: 2, bytes: [2, 20], withResponse: true },
      { seq: 3, bytes: [3, 30], withResponse: false },
    ]);
  });

  test('isolates TX and RX byte buffers from caller or native pool mutation', async () => {
    const gate = deferred<void>();
    const capturedTx: Uint8Array[] = [];
    const capturedRx: Array<{ characteristicUuid: string; bytes: number[] }> = [];

    let handlersRef:
      | {
          onValue: (raw: ArrayBufferView | ArrayBuffer) => void;
          onClose?: (reason?: string) => void;
          onError?: (err: unknown) => void;
        }
      | undefined;

    const sdk: EvenHubSdkClientLike = {
      connectDevice: async (id) => ({ id, name: 'Even G2', mtu: 185 }),
      disconnectDevice: async () => undefined,
      write: async (_id, _svc, _chr, bytes) => {
        capturedTx.push(bytes);
        await gate.promise;
      },
      onNotify: (_id, _svc, _chr, handlers) => {
        handlersRef = handlers;
        return () => undefined;
      },
    };

    const bridge = mapSdkToBleBridge(sdk, GATT);

    const txSource = new Uint8Array([0xaa, 0xbb, 0xcc]);
    const writePromise = bridge.writeCharacteristic({
      deviceId: 'dev-1',
      serviceUuid: GATT.serviceUuid,
      characteristicUuid: GATT.txCharacteristicUuid,
      data: txSource,
      mode: 'without-response',
    });

    // 호출 직후 원본 버퍼를 덮어써도 SDK에 전달된 사본은 유지되어야 함
    txSource.fill(0xff);
    gate.resolve();
    await writePromise;

    expect(Array.from(capturedTx[0])).toEqual([0xaa, 0xbb, 0xcc]);

    bridge.subscribeNotifications({
      deviceId: 'dev-1',
      serviceUuid: GATT.serviceUuid,
      characteristicUuid: GATT.rxCharacteristicUuid,
      onData: (event) => {
        capturedRx.push({
          characteristicUuid: event.characteristicUuid,
          bytes: Array.from(event.data),
        });
      },
    });

    // 슬라이스된 Uint8Array 뷰를 넘긴 뒤 풀 버퍼를 변조해도 독립 사본이 보존되어야 함
    const backing = new Uint8Array([0x00, 0x06, 0x2a, 0x99]);
    const view = backing.subarray(1, 3);
    handlersRef?.onValue(view);
    backing.fill(0x00);

    expect(capturedRx).toEqual([
      { characteristicUuid: GATT.rxCharacteristicUuid, bytes: [0x06, 0x2a] },
    ]);
  });

  test('ignores stale disconnect, error, and value callbacks from a previous session', async () => {
    const disconnects: Array<string | undefined> = [];
    const errors: unknown[] = [];
    const dataEvents: number[][] = [];

    let staleHandlers:
      | {
          onValue: (raw: ArrayBufferView | ArrayBuffer) => void;
          onClose?: (reason?: string) => void;
          onError?: (err: unknown) => void;
        }
      | undefined;

    const sdk: EvenHubSdkClientLike = {
      connectDevice: async (id) => ({ id, name: 'Even G2', mtu: 185 }),
      disconnectDevice: async () => undefined,
      write: async () => undefined,
      onNotify: (_id, _svc, _chr, handlers) => {
        staleHandlers = handlers;
        return () => undefined;
      },
    };

    const bridge = mapSdkToBleBridge(sdk, GATT);

    await bridge.connect('dev-1', GATT.serviceUuid);
    bridge.subscribeNotifications({
      deviceId: 'dev-1',
      serviceUuid: GATT.serviceUuid,
      characteristicUuid: GATT.rxCharacteristicUuid,
      onData: (ev) => dataEvents.push(Array.from(ev.data)),
      onDisconnect: (reason) => disconnects.push(reason),
      onError: (err) => errors.push(err),
    });

    // 세션 종료 후 늦게 도착한 이전 세션 이벤트는 모두 무시되어야 함
    await bridge.disconnect('dev-1');
    staleHandlers?.onValue(new Uint8Array([0x06, 1]));
    staleHandlers?.onError?.(new Error('stale_gatt_error'));
    staleHandlers?.onClose?.('stale_link_lost');

    expect(dataEvents).toEqual([]);
    expect(errors).toEqual([]);
    expect(disconnects).toEqual([]);
  });

  test('rejects stalled write on writeTimeoutMs and continues queue for subsequent writes', async () => {
    const calls: Array<{ seq: number; bytes: number[] }> = [];
    let callIndex = 0;

    const sdk: EvenHubSdkClientLike = {
      connectDevice: async (id) => ({ id, name: 'Even G2', mtu: 185 }),
      disconnectDevice: async () => undefined,
      write: async (_id, _svc, _chr, bytes) => {
        const idx = ++callIndex;
        calls.push({ seq: idx, bytes: Array.from(bytes) });
        if (idx === 1) {
          // 응답 없이 묶인 네이티브 write 시뮬레이션
          await new Promise<void>(() => undefined);
        }
      },
      onNotify: () => () => undefined,
    };

    const bridge = mapSdkToBleBridge(sdk, GATT, { writeTimeoutMs: 25 });

    const p1 = bridge.writeCharacteristic({
      deviceId: 'dev-1',
      serviceUuid: GATT.serviceUuid,
      characteristicUuid: GATT.txCharacteristicUuid,
      data: new Uint8Array([0x10]),
      mode: 'without-response',
    });
    const p2 = bridge.writeCharacteristic({
      deviceId: 'dev-1',
      serviceUuid: GATT.serviceUuid,
      characteristicUuid: GATT.txCharacteristicUuid,
      data: new Uint8Array([0x20]),
      mode: 'without-response',
    });

    await expect(p1).rejects.toThrow(/ble_write_timeout_25ms/i);
    await expect(p2).resolves.toBeUndefined();

    expect(calls).toEqual([
      { seq: 1, bytes: [0x10] },
      { seq: 2, bytes: [0x20] },
    ]);
  });
});
