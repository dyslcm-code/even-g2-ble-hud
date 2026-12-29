import {
  DEFAULT_TIMEOUT_POLICY,
  EvenHubSdkClient,
  EvenHubSdkTransport,
  TransportTimeoutPolicy,
} from './evenhubSdkTransport';
import { SimulatorConfig } from './simulatorConfig';

export interface CreateEvenHubSdkTransportOptions {
  config: SimulatorConfig;
  sdkClient?: EvenHubSdkClient;
  timeoutPolicy?: Partial<TransportTimeoutPolicy>;
}

/**
 * 실제 EvenHub SDK 패키지가 연결되기 전 사용하는 안전 스텁입니다.
 * 실기기 연동 시 SDK GATT write/notify 래퍼를 구현해 sdkClient로 주입하세요.
 */
export function createUnboundSdkClient(mtuPayloadBytes: number): EvenHubSdkClient {
  return {
    connect: async (deviceId = 'even-g2-sdk') => ({
      id: deviceId,
      name: 'Even G2 (Unbound SDK Stub)',
      mtuPayloadBytes,
      firmwareVersion: 'stub-0.0.0',
    }),
    disconnect: async () => undefined,
    writeCharacteristic: async (chunk) => {
      void chunk;
      throw new Error(
        'EvenHub SDK transport is not bound to a real BLE client yet. ' +
          'Inject sdkClient via createEvenHubSdkTransport() or run with --transport=mock.',
      );
    },
  };
}

export function createEvenHubSdkTransport(
  options: CreateEvenHubSdkTransportOptions,
): EvenHubSdkTransport {
  const { config, sdkClient, timeoutPolicy } = options;
  const client = sdkClient ?? createUnboundSdkClient(config.mtuPayloadBytes);

  return new EvenHubSdkTransport(client, {
    connectTimeoutMs: timeoutPolicy?.connectTimeoutMs ?? DEFAULT_TIMEOUT_POLICY.connectTimeoutMs,
    writeTimeoutMs: timeoutPolicy?.writeTimeoutMs ?? DEFAULT_TIMEOUT_POLICY.writeTimeoutMs,
    minMtuPayloadBytes: Math.max(
      config.mtuPayloadBytes,
      timeoutPolicy?.minMtuPayloadBytes ?? DEFAULT_TIMEOUT_POLICY.minMtuPayloadBytes,
    ),
  });
}
