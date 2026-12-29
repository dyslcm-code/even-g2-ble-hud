import { startEvenHubSmokeBridge } from '../../src/hud/evenhubSmokeRunner';
import type { EvenHubGattConfig } from '../../src/hud/evenhubNativeSdkAdapter';
import type { EvenHubSdkClientLike } from '../../src/hud/evenhubSdkBridgeMapper';

const gattConfig: EvenHubGattConfig = {
  serviceUuid: '0000fff0-0000-1000-8000-00805f9b34fb',
  txCharacteristicUuid: '0000fff1-0000-1000-8000-00805f9b34fb',
  rxCharacteristicUuid: '0000fff2-0000-1000-8000-00805f9b34fb',
  writeMode: 'without-response',
};

function createSdkMock(): EvenHubSdkClientLike {
  return {
    connectDevice: jest.fn(async (id: string) => ({
      id,
      name: 'Even-G2',
      mtu: 185,
    })),
    disconnectDevice: jest.fn(async () => undefined),
    write: jest.fn(async () => undefined),
    onNotify: jest.fn(() => () => undefined),
  };
}

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

describe('startEvenHubSmokeBridge', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('unsubscribes tracked notify listeners in LIFO order before disconnecting on dispose', async () => {
    const sdk = createSdkMock();
    const order: string[] = [];
    (sdk.disconnectDevice as jest.Mock).mockImplementation(async () => {
      order.push('disconnect');
    });

    const logs: Array<{ level: string; tag: string; line: string }> = [];
    const runner = startEvenHubSmokeBridge({
      sdk,
      gatt: gattConfig,
      logBridge: {
        write: (level, tag, line) => logs.push({ level, tag, line }),
      },
      reconnectController: {
        getCurrentGen: () => 1,
        requestReconnect: jest.fn(),
      },
    });

    runner.trackNotifyUnsubscribe(() => order.push('unsub-1'));
    runner.trackNotifyUnsubscribe(() => order.push('unsub-2'));
    runner.trackNotifyUnsubscribe(undefined);

    await runner.dispose('even-g2-L');

    expect(order).toEqual(['unsub-2', 'unsub-1', 'disconnect']);
    expect(sdk.disconnectDevice).toHaveBeenCalledWith('even-g2-L');

    runner.dispatchTelemetry({
      tsMs: 1000,
      op: 'write',
      sessionGen: 1,
      boundGen: 1,
      deviceId: 'even-g2-L',
      nativeStatusCode: 133,
      isGattBusy: true,
    });
    expect(logs).toHaveLength(0);
  });

  test('blocks reconnect when sessionGen mismatches active generation', async () => {
    let nowMs = 10_000;
    jest.spyOn(Date, 'now').mockImplementation(() => nowMs);

    const sdk = createSdkMock();
    const requestReconnect = jest.fn(async () => undefined);
    const activeGen = 5;

    const runner = startEvenHubSmokeBridge({
      sdk,
      gatt: gattConfig,
      logBridge: {
        write: jest.fn(),
      },
      reconnectController: {
        getCurrentGen: () => activeGen,
        requestReconnect,
      },
    });

    for (let i = 0; i < 3; i += 1) {
      runner.dispatchTelemetry({
        tsMs: nowMs,
        op: 'write',
        sessionGen: 4,
        boundGen: 4,
        deviceId: 'even-g2-L',
        writeId: i + 1,
        nativeStatusCode: 133,
        isGattBusy: true,
      });
    }
    await flushMicrotasks();
    expect(requestReconnect).not.toHaveBeenCalled();

    nowMs += 5_000;
    for (let i = 0; i < 3; i += 1) {
      runner.dispatchTelemetry({
        tsMs: nowMs,
        op: 'write',
        sessionGen: 5,
        boundGen: 5,
        deviceId: 'even-g2-L',
        writeId: 10 + i,
        nativeStatusCode: 133,
        isGattBusy: true,
      });
    }
    await flushMicrotasks();

    expect(requestReconnect).toHaveBeenCalledTimes(1);
    expect(requestReconnect).toHaveBeenCalledWith({
      reason: 'gatt_busy_streak_3',
      sessionGen: 5,
    });
  });

  test('dispatches telemetry to sink with error level for GATT 133 and merges correlation', () => {
    const sdk = createSdkMock();
    const logs: Array<{ level: 'debug' | 'warn' | 'error'; tag: string; line: string }> = [];

    const runner = startEvenHubSmokeBridge({
      sdk,
      gatt: gattConfig,
      logBridge: {
        write: (level, tag, line) => logs.push({ level, tag, line }),
      },
      reconnectController: {
        getCurrentGen: () => 2,
        requestReconnect: jest.fn(),
      },
    });

    runner.dispatchTelemetry({
      tsMs: 3000,
      op: 'write',
      sessionGen: 2,
      boundGen: 2,
      deviceId: 'even-g2-R',
      writeId: 99,
      negotiatedMtuBytes: 185,
      timeoutMs: 1500,
    });
    expect(logs.filter((l) => l.level !== 'debug')).toHaveLength(0);

    runner.dispatchTelemetry({
      tsMs: 4200,
      op: 'write',
      sessionGen: 2,
      boundGen: 2,
      deviceId: 'even-g2-R',
      writeId: 99,
      nativeDurationMs: 1200,
      nativeStatusCode: 133,
      isGattBusy: true,
    });

    const errorLogs = logs.filter((l) => l.level === 'error');
    expect(errorLogs).toHaveLength(1);
    expect(errorLogs[0].tag).toBe('EvenHubBle');
    expect(JSON.parse(errorLogs[0].line)).toMatchObject({
      sessionGen: 2,
      writeId: 99,
      deviceId: 'even-g2-R',
      mtu: 185,
      timeoutRatio: 0.8,
      nativeStatusCode: 133,
      isGattBusy: true,
    });
  });

  test('resets assembler on reconnect completion and on dispose', async () => {
    let nowMs = 20_000;
    jest.spyOn(Date, 'now').mockImplementation(() => nowMs);

    const sdk = createSdkMock();
    const resetSpy = jest.fn();
    const assembler = { reset: resetSpy } as unknown as NonNullable<
      Parameters<typeof startEvenHubSmokeBridge>[0]['assembler']
    >;

    const runner = startEvenHubSmokeBridge({
      sdk,
      gatt: gattConfig,
      assembler,
      logBridge: { write: jest.fn() },
      reconnectController: {
        getCurrentGen: () => 2,
        requestReconnect: jest.fn(async () => undefined),
      },
    });

    for (let i = 0; i < 3; i += 1) {
      runner.dispatchTelemetry({
        tsMs: nowMs,
        op: 'write',
        sessionGen: 2,
        boundGen: 2,
        deviceId: 'even-g2-L',
        writeId: i + 1,
        nativeStatusCode: 133,
        isGattBusy: true,
      });
    }
    await flushMicrotasks();
    expect(resetSpy).toHaveBeenCalledWith('ble_reconnect');

    await runner.dispose('even-g2-L');
    expect(resetSpy).toHaveBeenCalledWith('ble_disconnect');
  });
});


