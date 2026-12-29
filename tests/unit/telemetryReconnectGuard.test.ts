import {
  createTelemetryReconnectGuard,
  type BleTelemetryGuardEvent,
} from '../../src/hud/telemetryReconnectGuard';

function makeWriteEvent(
  overrides: Partial<BleTelemetryGuardEvent> = {},
): BleTelemetryGuardEvent {
  return {
    sessionGen: 1,
    boundGen: 1,
    deviceId: 'even-g2-L',
    op: 'write',
    timedOut: false,
    isGattBusy: false,
    ...overrides,
  };
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('createTelemetryReconnectGuard', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('triggers reconnect after maxConsecutiveTimeouts and resets on healthy notify', async () => {
    const calls: Array<{ reason: string; sessionGen: number }> = [];
    const guard = createTelemetryReconnectGuard({
      maxConsecutiveTimeouts: 3,
      cooldownMs: 4000,
      requestReconnect: (reason, ev) => {
        calls.push({ reason, sessionGen: ev.sessionGen });
      },
    });

    guard(makeWriteEvent({ timedOut: true }));
    guard(makeWriteEvent({ timedOut: true }));
    guard({ sessionGen: 1, boundGen: 1, op: 'notify', byteLength: 12 });
    guard(makeWriteEvent({ timedOut: true }));
    guard(makeWriteEvent({ timedOut: true }));
    await flushMicrotasks();
    expect(calls).toHaveLength(0);

    guard(makeWriteEvent({ timedOut: true }));
    await flushMicrotasks();
    expect(calls).toEqual([{ reason: 'write_timeout_streak_3', sessionGen: 1 }]);
  });

  test('triggers reconnect earlier on isGattBusy streak', async () => {
    const calls: Array<{ reason: string; sessionGen: number }> = [];
    const guard = createTelemetryReconnectGuard({
      maxConsecutiveTimeouts: 5,
      maxConsecutiveBusy: 2,
      requestReconnect: (reason, ev) => {
        calls.push({ reason, sessionGen: ev.sessionGen });
      },
    });

    guard(makeWriteEvent({ isGattBusy: true }));
    await flushMicrotasks();
    expect(calls).toHaveLength(0);

    guard(makeWriteEvent({ isGattBusy: true }));
    await flushMicrotasks();
    expect(calls).toEqual([{ reason: 'gatt_busy_streak_2', sessionGen: 1 }]);
  });

  test('enforces cooldownMs and prevents duplicate reconnect triggers', async () => {
    let now = 10_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);

    const calls: string[] = [];
    const guard = createTelemetryReconnectGuard({
      maxConsecutiveBusy: 1,
      cooldownMs: 4000,
      requestReconnect: (reason) => {
        calls.push(reason);
      },
    });

    guard(makeWriteEvent({ isGattBusy: true }));
    await flushMicrotasks();
    expect(calls).toEqual(['gatt_busy_streak_1']);

    now = 12_500;
    guard(makeWriteEvent({ isGattBusy: true }));
    await flushMicrotasks();
    expect(calls).toEqual(['gatt_busy_streak_1']);

    now = 14_000;
    guard(makeWriteEvent({ isGattBusy: true }));
    await flushMicrotasks();
    expect(calls).toEqual(['gatt_busy_streak_1', 'gatt_busy_streak_2']);
  });

  test('ignores droppedByGen and mismatched boundGen events', async () => {
    const calls: string[] = [];
    const guard = createTelemetryReconnectGuard({
      maxConsecutiveBusy: 1,
      requestReconnect: (reason) => {
        calls.push(reason);
      },
    });

    guard(makeWriteEvent({ isGattBusy: true, droppedByGen: true }));
    guard(makeWriteEvent({ isGattBusy: true, sessionGen: 2, boundGen: 1 }));
    await flushMicrotasks();
    expect(calls).toHaveLength(0);

    guard(makeWriteEvent({ isGattBusy: true, sessionGen: 2, boundGen: 2 }));
    await flushMicrotasks();
    expect(calls).toEqual(['gatt_busy_streak_1']);
  });
});
