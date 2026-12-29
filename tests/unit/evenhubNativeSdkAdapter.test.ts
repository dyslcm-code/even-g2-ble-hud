import {
  EvenHubNativeSdkAdapter,
  NativeEvenHubBleBridge,
} from '../../src/hud/evenhubNativeSdkAdapter';
import { EvenHubSdkTelemetryPayload } from '../../src/hud/evenhubSdkTransport';

const GATT = {
  serviceUuid: '0000ffe0-0000-1000-8000-00805f9b34fb',
  txCharacteristicUuid: '0000ffe1-0000-1000-8000-00805f9b34fb',
  rxCharacteristicUuid: '0000ffe2-0000-1000-8000-00805f9b34fb',
};

function createBridgeMock(overrides: Partial<NativeEvenHubBleBridge> = {}) {
  let unsubCalls = 0;
  let disconnectCb: ((reason?: string) => void) | undefined;
  let dataCb: ((ev: { characteristicUuid: string; data: Uint8Array }) => void) | undefined;
  const writes: Array<{ mode: string; size: number; characteristicUuid: string }> = [];

  const bridge: NativeEvenHubBleBridge = {
    connect: async (deviceId) => ({
      deviceId,
      deviceName: 'Even G2',
      negotiatedMtuBytes: 185,
      firmwareVersion: '2.2.0',
    }),
    disconnect: async () => undefined,
    requestMtu: async (_deviceId, desired) => desired,
    writeCharacteristic: async (params) => {
      writes.push({
        mode: params.mode,
        size: params.data.byteLength,
        characteristicUuid: params.characteristicUuid,
      });
    },
    subscribeNotifications: (params) => {
      dataCb = params.onData;
      disconnectCb = params.onDisconnect;
      return () => {
        unsubCalls += 1;
      };
    },
    ...overrides,
  };

  return {
    bridge,
    writes,
    getUnsubCalls: () => unsubCalls,
    triggerDisconnect: (reason?: string) => disconnectCb?.(reason),
    triggerData: (characteristicUuid: string, data: Uint8Array) =>
      dataCb?.({ characteristicUuid, data }),
  };
}

describe('EvenHubNativeSdkAdapter', () => {
  test('subtracts 3-byte ATT header from negotiated MTU and clamps to minPayloadBytes', async () => {
    const { bridge } = createBridgeMock({
      requestMtu: async () => 23,
    });
    const adapter = new EvenHubNativeSdkAdapter({
      bridge,
      gatt: { ...GATT, minPayloadBytes: 20 },
    });

    const info = await adapter.connect('dev-1');
    expect(info.mtuPayloadBytes).toBe(20);

    const { bridge: highMtuBridge } = createBridgeMock({
      requestMtu: async () => 185,
    });
    const highAdapter = new EvenHubNativeSdkAdapter({ bridge: highMtuBridge, gatt: GATT });
    const highInfo = await highAdapter.connect('dev-2');
    expect(highInfo.mtuPayloadBytes).toBe(182);
  });

  test('falls back to fallbackMtuBytes when requestMtu is missing or throws', async () => {
    const { bridge: noRequestMtuBridge } = createBridgeMock({
      connect: async (deviceId) => ({ deviceId, deviceName: 'Even G2' }),
      requestMtu: undefined,
    });
    const adapterNoMtu = new EvenHubNativeSdkAdapter({
      bridge: noRequestMtuBridge,
      gatt: { ...GATT, fallbackMtuBytes: 51, minPayloadBytes: 20 },
    });
    const infoNoMtu = await adapterNoMtu.connect('dev-fallback-1');
    expect(infoNoMtu.mtuPayloadBytes).toBe(48);

    const { bridge: throwingBridge } = createBridgeMock({
      connect: async (deviceId) => ({ deviceId, deviceName: 'Even G2' }),
      requestMtu: async () => {
        throw new Error('gatt_mtu_rejected');
      },
    });
    const adapterThrowing = new EvenHubNativeSdkAdapter({
      bridge: throwingBridge,
      gatt: { ...GATT, fallbackMtuBytes: 23, minPayloadBytes: 20 },
    });
    const infoThrowing = await adapterThrowing.connect('dev-fallback-2');
    expect(infoThrowing.mtuPayloadBytes).toBe(20);
  });

  test('throws on writeCharacteristic before connect', async () => {
    const { bridge } = createBridgeMock();
    const adapter = new EvenHubNativeSdkAdapter({ bridge, gatt: GATT });

    await expect(adapter.writeCharacteristic(new Uint8Array([1, 2, 3]))).rejects.toThrow(
      /not connected/i,
    );
  });

  test('parses RX ACK/NACK frames and ignores notifications from other characteristics', async () => {
    const { bridge, triggerData } = createBridgeMock();
    const events: EvenHubSdkTelemetryPayload[] = [];
    const adapter = new EvenHubNativeSdkAdapter({
      bridge,
      gatt: GATT,
      parseRxTelemetry: (data) => {
        if (data[0] === 0x06) {
          return { type: 'ack', sequence: data[1] ?? 0 };
        }
        if (data[0] === 0x15) {
          return {
            type: 'nack',
            sequence: data[1] ?? 0,
            reason: `code_${data[2] ?? 0}`,
          } as EvenHubSdkTelemetryPayload;
        }
        return null;
      },
    });

    await adapter.connect('dev-rx');
    adapter.subscribeTelemetry((ev) => events.push(ev));

    triggerData('0000ffe9-0000-1000-8000-00805f9b34fb', new Uint8Array([0x06, 1]));
    expect(events).toEqual([]);

    triggerData(GATT.rxCharacteristicUuid, new Uint8Array([0x06, 12]));
    triggerData(GATT.rxCharacteristicUuid, new Uint8Array([0x15, 13, 2]));

    expect(events).toEqual([
      { type: 'ack', sequence: 12 },
      { type: 'nack', sequence: 13, reason: 'code_2' },
    ]);
  });

  test('cleans up native subscription when all telemetry listeners unsubscribe or disconnect', async () => {
    const { bridge, getUnsubCalls, triggerDisconnect, triggerData } = createBridgeMock({
      requestMtu: async () => 64,
    });
    const events: EvenHubSdkTelemetryPayload[] = [];
    const adapter = new EvenHubNativeSdkAdapter({
      bridge,
      gatt: GATT,
      parseRxTelemetry: (data) =>
        data[0] === 0x06 ? { type: 'ack', sequence: data[1] ?? 0 } : null,
    });

    await adapter.connect('dev-1');
    const unsubA = adapter.subscribeTelemetry((ev) => events.push(ev));
    const unsubB = adapter.subscribeTelemetry((ev) => events.push(ev));

    triggerData(GATT.rxCharacteristicUuid, new Uint8Array([0x06, 7]));
    expect(events).toEqual([
      { type: 'ack', sequence: 7 },
      { type: 'ack', sequence: 7 },
    ]);

    unsubA();
    expect(getUnsubCalls()).toBe(0);

    unsubB();
    expect(getUnsubCalls()).toBe(1);

    triggerDisconnect('link_lost');
    await adapter.disconnect();
    expect(getUnsubCalls()).toBe(1);
  });
});
