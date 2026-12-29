import type { BleTelemetryGuardEvent } from './telemetryReconnectGuard';

export interface CorrelatedBleTelemetryEvent extends BleTelemetryGuardEvent {
  writeId?: number;
  writeMode?: 'with-response' | 'without-response';
  negotiatedMtuBytes?: number;
  mtuPayloadBytes?: number;
  queueDepth?: number;
  queueWaitMs?: number;
  nativeDurationMs?: number;
  timeoutMs?: number;
  nativeStatusCode?: number;
  nativeErrorName?: string;
}

export interface BleTelemetrySinkOptions {
  /** 최근 상관관계 레코드 보관 상한 (메모리 누수 방지) */
  maxCorrelationEntries?: number;
  /** 정상 write 로그 샘플링 비율 (0~1, 이상 이벤트는 항상 기록) */
  normalSampleRate?: number;
  /** 동일 (sessionGen, op, nativeStatusCode, timedOut) 경고 로그 최소 간격 ms */
  warnThrottleMs?: number;
  /** 실제 출력 핸들러 (Logcat, 파일 JSONL, 네이티브 브리지 등) */
  emit: (level: 'debug' | 'warn' | 'error', line: string) => void;
}

interface CorrelationSnapshot {
  sessionGen: number;
  writeId?: number;
  deviceId?: string;
  charUuid?: string;
  writeMode?: 'with-response' | 'without-response';
  negotiatedMtuBytes?: number;
  mtuPayloadBytes?: number;
  queueDepth?: number;
  queueWaitMs?: number;
  nativeDurationMs?: number;
  timeoutMs?: number;
  timedOut?: boolean;
  isGattBusy?: boolean;
  nativeStatusCode?: number;
  nativeErrorName?: string;
  droppedByGen?: boolean;
  lastUpdatedAt: number;
}

export function createBleTelemetrySink(options: BleTelemetrySinkOptions) {
  const maxEntries = options.maxCorrelationEntries ?? 256;
  const normalSampleRate = options.normalSampleRate ?? 0.05;
  const warnThrottleMs = options.warnThrottleMs ?? 1000;

  const correlations = new Map<string, CorrelationSnapshot>();
  const lastWarnAt = new Map<string, number>();

  const makeKey = (ev: CorrelatedBleTelemetryEvent): string => {
    const scope = ev.writeId !== undefined ? `w:${ev.writeId}` : `op:${ev.op ?? 'evt'}`;
    return `${ev.sessionGen}:${scope}:${ev.deviceId ?? 'default'}`;
  };

  const pruneCorrelations = () => {
    if (correlations.size <= maxEntries) return;
    const oldestKey = correlations.keys().next().value;
    if (oldestKey !== undefined) {
      correlations.delete(oldestKey);
    }
  };

  return (ev: CorrelatedBleTelemetryEvent): void => {
    const now = ev.tsMs ?? Date.now();
    const key = makeKey(ev);
    const prev = correlations.get(key);

    const merged: CorrelationSnapshot = {
      sessionGen: ev.sessionGen,
      writeId: ev.writeId ?? prev?.writeId,
      deviceId: ev.deviceId ?? prev?.deviceId,
      charUuid: ev.charUuid ?? prev?.charUuid,
      writeMode: ev.writeMode ?? prev?.writeMode,
      negotiatedMtuBytes: ev.negotiatedMtuBytes ?? prev?.negotiatedMtuBytes,
      mtuPayloadBytes: ev.mtuPayloadBytes ?? prev?.mtuPayloadBytes,
      queueDepth: ev.queueDepth ?? prev?.queueDepth,
      queueWaitMs: ev.queueWaitMs ?? prev?.queueWaitMs,
      nativeDurationMs: ev.nativeDurationMs ?? prev?.nativeDurationMs,
      timeoutMs: ev.timeoutMs ?? prev?.timeoutMs,
      timedOut: ev.timedOut ?? prev?.timedOut,
      isGattBusy: ev.isGattBusy ?? prev?.isGattBusy,
      nativeStatusCode: ev.nativeStatusCode ?? prev?.nativeStatusCode,
      nativeErrorName: ev.nativeErrorName ?? prev?.nativeErrorName,
      droppedByGen: ev.droppedByGen ?? prev?.droppedByGen,
      lastUpdatedAt: now,
    };

    correlations.set(key, merged);
    pruneCorrelations();

    const isAnomaly = Boolean(
      merged.timedOut ||
        merged.isGattBusy ||
        merged.droppedByGen ||
        (merged.nativeStatusCode !== undefined && merged.nativeStatusCode !== 0),
    );

    const ratioToTimeout =
      merged.timeoutMs && merged.nativeDurationMs !== undefined
        ? Number((merged.nativeDurationMs / merged.timeoutMs).toFixed(2))
        : undefined;

    const payload = {
      tsMs: now,
      key,
      op: ev.op,
      sessionGen: merged.sessionGen,
      boundGen: ev.boundGen,
      writeId: merged.writeId,
      deviceId: merged.deviceId,
      charUuid: merged.charUuid,
      writeMode: merged.writeMode,
      mtu: merged.negotiatedMtuBytes,
      mtuPayload: merged.mtuPayloadBytes,
      queueDepth: merged.queueDepth,
      queueWaitMs: merged.queueWaitMs,
      nativeDurationMs: merged.nativeDurationMs,
      timeoutMs: merged.timeoutMs,
      timeoutRatio: ratioToTimeout,
      timedOut: merged.timedOut,
      isGattBusy: merged.isGattBusy,
      nativeStatusCode: merged.nativeStatusCode,
      nativeErrorName: merged.nativeErrorName,
      droppedByGen: merged.droppedByGen,
      errorMessage: ev.errorMessage,
    };

    if (isAnomaly) {
      const throttleKey = `${merged.sessionGen}:${ev.op}:${merged.nativeStatusCode ?? 'none'}:${merged.timedOut ? 'to' : 'ok'}`;
      const prevWarn = lastWarnAt.get(throttleKey) ?? 0;
      if (now - prevWarn < warnThrottleMs) {
        return;
      }
      lastWarnAt.set(throttleKey, now);

      const level = merged.isGattBusy || merged.nativeStatusCode === 133 ? 'error' : 'warn';
      options.emit(level, JSON.stringify(payload));
      return;
    }

    if (normalSampleRate > 0 && Math.random() < normalSampleRate) {
      options.emit('debug', JSON.stringify(payload));
    }
  };
}
