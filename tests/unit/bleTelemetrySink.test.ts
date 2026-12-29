import { createBleTelemetrySink } from '../../src/hud/bleTelemetrySink';

describe('createBleTelemetrySink', () => {
  test('promotes GATT 133 and isGattBusy events to error level', () => {
    const emitted: Array<{ level: 'debug' | 'warn' | 'error'; payload: Record<string, unknown> }> = [];
    const sink = createBleTelemetrySink({
      normalSampleRate: 0,
      warnThrottleMs: 0,
      emit: (level, line) => {
        emitted.push({ level, payload: JSON.parse(line) as Record<string, unknown> });
      },
    });

    sink({
      tsMs: 1000,
      sessionGen: 3,
      boundGen: 3,
      deviceId: 'even-g2-L',
      op: 'write',
      writeId: 42,
      nativeStatusCode: 133,
      nativeErrorName: 'GATT_BUSY_OR_133',
      isGattBusy: true,
      nativeDurationMs: 120,
      timeoutMs: 1500,
    });

    expect(emitted).toHaveLength(1);
    expect(emitted[0].level).toBe('error');
    expect(emitted[0].payload).toMatchObject({
      sessionGen: 3,
      writeId: 42,
      nativeStatusCode: 133,
      isGattBusy: true,
      timeoutRatio: 0.08,
    });
  });

  test('suppresses duplicate anomaly logs within warnThrottleMs and allows after window', () => {
    const emitted: Array<{ level: 'debug' | 'warn' | 'error'; payload: Record<string, unknown> }> = [];
    const sink = createBleTelemetrySink({
      normalSampleRate: 0,
      warnThrottleMs: 1000,
      emit: (level, line) => {
        emitted.push({ level, payload: JSON.parse(line) as Record<string, unknown> });
      },
    });

    const base = {
      sessionGen: 2,
      boundGen: 2,
      deviceId: 'even-g2-L',
      op: 'write' as const,
      writeId: 10,
      timedOut: true,
      timeoutMs: 1500,
      nativeDurationMs: 1500,
    };

    sink({ ...base, tsMs: 5000 });
    sink({ ...base, tsMs: 5500 }); // 1000ms 이내 -> 억제
    sink({ ...base, tsMs: 6000 }); // 경계 도달 -> 허용

    expect(emitted).toHaveLength(2);
    expect(emitted[0].level).toBe('warn');
    expect(emitted[1].level).toBe('warn');
    expect(emitted[0].payload.tsMs).toBe(5000);
    expect(emitted[1].payload.tsMs).toBe(6000);
  });

  test('merges correlation snapshots by sessionGen, writeId, and deviceId', () => {
    const emitted: Array<{ level: 'debug' | 'warn' | 'error'; payload: Record<string, unknown> }> = [];
    const sink = createBleTelemetrySink({
      normalSampleRate: 0,
      warnThrottleMs: 0,
      emit: (level, line) => {
        emitted.push({ level, payload: JSON.parse(line) as Record<string, unknown> });
      },
    });

    // 1차 이벤트: MTU 및 큐 정보 기록 (정상이라 normalSampleRate=0이면 미출력)
    sink({
      tsMs: 2000,
      sessionGen: 5,
      boundGen: 5,
      deviceId: 'even-g2-R',
      charUuid: '0000ffe1-0000-1000-8000-00805f9b34fb',
      op: 'write',
      writeId: 77,
      writeMode: 'without-response',
      negotiatedMtuBytes: 185,
      mtuPayloadBytes: 182,
      queueDepth: 2,
      queueWaitMs: 18,
      timeoutMs: 1500,
    });
    expect(emitted).toHaveLength(0);

    // 2차 이벤트: 동일 sessionGen/writeId/deviceId로 네이티브 지연 및 타임아웃 병합
    sink({
      tsMs: 3500,
      sessionGen: 5,
      boundGen: 5,
      deviceId: 'even-g2-R',
      op: 'write',
      writeId: 77,
      nativeDurationMs: 1350,
      timedOut: true,
    });

    expect(emitted).toHaveLength(1);
    expect(emitted[0].level).toBe('warn');
    expect(emitted[0].payload).toMatchObject({
      key: '5:w:77:even-g2-R',
      sessionGen: 5,
      writeId: 77,
      deviceId: 'even-g2-R',
      writeMode: 'without-response',
      mtu: 185,
      mtuPayload: 182,
      queueDepth: 2,
      queueWaitMs: 18,
      nativeDurationMs: 1350,
      timeoutMs: 1500,
      timeoutRatio: 0.9,
      timedOut: true,
    });
  });
});
