import { EVENHUB_TRANSPORT_CONFIG } from '../evenhubTransportConfig';
import type { BleFrameAssembler } from './bleFramer';
import { createBleTelemetrySink } from './bleTelemetrySink';
import type { EvenHubGattConfig } from './evenhubNativeSdkAdapter';
import {
  mapSdkToBleBridge,
  type BridgeMapperOptions,
  type EvenHubSdkClientLike,
} from './evenhubSdkBridgeMapper';
import { createTelemetryReconnectGuard } from './telemetryReconnectGuard';

export interface SmokeNativeLogBridge {
  write: (level: 'debug' | 'warn' | 'error', tag: string, line: string) => void;
}

export interface SmokeReconnectController {
  getCurrentGen: () => number;
  requestReconnect: (params: { reason: string; sessionGen: number }) => Promise<void> | void;
}

export function startEvenHubSmokeBridge(params: {
  sdk: EvenHubSdkClientLike;
  gatt: EvenHubGattConfig;
  mapperOptions?: BridgeMapperOptions;
  logBridge: SmokeNativeLogBridge;
  reconnectController: SmokeReconnectController;
  assembler?: BleFrameAssembler;
}) {
  const { sdk, gatt, mapperOptions, logBridge, reconnectController, assembler } = params;

  const telemetrySink = createBleTelemetrySink({
    maxCorrelationEntries: 256,
    normalSampleRate: 0.05,
    warnThrottleMs: 1000,
    emit: (level, line) => {
      logBridge.write(level, 'EvenHubBle', line);
    },
  });

  let reconnectInFlight = false;
  let disposed = false;
  const unsubscribers: Array<() => void> = [];

  const reconnectGuard = createTelemetryReconnectGuard({
    maxConsecutiveTimeouts: 3,
    maxConsecutiveBusy: EVENHUB_TRANSPORT_CONFIG.maxConsecutiveBusy,
    cooldownMs: EVENHUB_TRANSPORT_CONFIG.cooldownMs,
    requestReconnect: (reason, ev) => {
      if (disposed) return;
      const activeGen = reconnectController.getCurrentGen();
      if (reconnectInFlight || ev.sessionGen !== activeGen) {
        return;
      }

      reconnectInFlight = true;
      Promise.resolve(
        reconnectController.requestReconnect({
          reason,
          sessionGen: ev.sessionGen,
        }),
      )
        .then(() => {
          if (!disposed) {
            assembler?.reset('ble_reconnect');
          }
        })
        .catch((err) => {
          logBridge.write(
            'error',
            'EvenHubBle',
            JSON.stringify({
              op: 'reconnect_error',
              sessionGen: ev.sessionGen,
              reason,
              message: err instanceof Error ? err.message : String(err),
            }),
          );
        })
        .finally(() => {
          reconnectInFlight = false;
        });
    },
  });

  const bridge = mapSdkToBleBridge(sdk, gatt, mapperOptions);

  const dispatchTelemetry = (ev: Parameters<typeof telemetrySink>[0]) => {
    if (disposed) return;
    telemetrySink(ev);
    reconnectGuard(ev);
  };

  const trackNotifyUnsubscribe = (unsub: (() => void) | undefined) => {
    if (typeof unsub === 'function') {
      unsubscribers.push(unsub);
    }
  };

  return {
    bridge,
    dispatchTelemetry,
    trackNotifyUnsubscribe,
    dispose: async (deviceId?: string) => {
      disposed = true;
      reconnectInFlight = false;
      while (unsubscribers.length > 0) {
        const unsub = unsubscribers.pop();
        try {
          unsub?.();
        } catch {
          // 해제 중 예외는 스모크 종료를 막지 않음
        }
      }
      assembler?.reset('ble_disconnect');
      await bridge.disconnect(deviceId).catch(() => undefined);
    },
  };
}
