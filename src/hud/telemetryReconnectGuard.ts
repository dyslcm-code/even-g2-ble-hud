import { EVENHUB_TRANSPORT_CONFIG } from '../evenhubTransportConfig';
export interface BleTelemetryGuardEvent {
  tsMs?: number;
  sessionGen: number;
  boundGen?: number;
  deviceId?: string;
  charUuid?: string;
  op: 'connect' | 'disconnect' | 'mtu' | 'write' | 'notify' | 'close' | 'error';
  byteLength?: number;
  timedOut?: boolean;
  droppedByGen?: boolean;
  isGattBusy?: boolean;
  errorMessage?: string;
}

export interface ReconnectGuardOptions {
  /** 연속 writeTimeoutMs 초과 허용 횟수 (기본: 3) */
  maxConsecutiveTimeouts?: number;
  /** 연속 isGattBusy 허용 횟수 (기본: 2) */
  maxConsecutiveBusy?: number;
  /** 재연결 트리거 최소 간격 ms (기본: 4000) */
  cooldownMs?: number;
  /** 실제 재연결 진입점 (HudOrchestrator의 상태머신/백오프 연결) */
  requestReconnect: (reason: string, meta: BleTelemetryGuardEvent) => Promise<void> | void;
}

export function createTelemetryReconnectGuard(options: ReconnectGuardOptions) {
  const maxTimeouts = options.maxConsecutiveTimeouts ?? 3;
  const maxBusy = options.maxConsecutiveBusy ?? EVENHUB_TRANSPORT_CONFIG.maxConsecutiveBusy;
  const cooldownMs = options.cooldownMs ?? EVENHUB_TRANSPORT_CONFIG.cooldownMs;

  let trackedGen = -1;
  let consecutiveTimeouts = 0;
  let consecutiveBusy = 0;
  let lastTriggeredAt = 0;
  let reconnecting = false;

  const resetCounters = (gen: number) => {
    trackedGen = gen;
    consecutiveTimeouts = 0;
    consecutiveBusy = 0;
  };

  const trigger = (reason: string, ev: BleTelemetryGuardEvent) => {
    const now = Date.now();
    if (reconnecting || now - lastTriggeredAt < cooldownMs) {
      return;
    }

    reconnecting = true;
    lastTriggeredAt = now;
    resetCounters(ev.sessionGen);

    Promise.resolve()
      .then(() => options.requestReconnect(reason, ev))
      .finally(() => {
        reconnecting = false;
      });
  };

  return (ev: BleTelemetryGuardEvent): void => {
    // 1. 세션 전환/종료 이벤트는 카운터만 정리
    if (ev.op === 'disconnect') {
      resetCounters(ev.sessionGen);
      return;
    }

    // 2. 이전 세션에서 늦게 떨어진 이벤트는 무시
    if (ev.droppedByGen || (ev.boundGen !== undefined && ev.boundGen !== ev.sessionGen)) {
      return;
    }

    if (trackedGen !== ev.sessionGen) {
      resetCounters(ev.sessionGen);
    }

    if (ev.op === 'connect') {
      resetCounters(ev.sessionGen);
      return;
    }

    // 3. write 결과 판정
    if (ev.op === 'write') {
      if (ev.timedOut) {
        consecutiveTimeouts += 1;
      } else {
        consecutiveTimeouts = 0;
      }

      if (ev.isGattBusy) {
        consecutiveBusy += 1;
      } else if (!ev.timedOut) {
        consecutiveBusy = 0;
      }

      if (consecutiveBusy >= maxBusy) {
        trigger(`gatt_busy_streak_${consecutiveBusy}`, ev);
        return;
      }

      if (consecutiveTimeouts >= maxTimeouts) {
        trigger(`write_timeout_streak_${consecutiveTimeouts}`, ev);
      }
      return;
    }

    // 4. 정상 수신이 돌아오면 지연/BUSY 누적 완화
    if (ev.op === 'notify' && (ev.byteLength ?? 0) > 0) {
      consecutiveTimeouts = 0;
    }
  };
}


