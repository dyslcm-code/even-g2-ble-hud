import { createEvenHubSdkTransport } from '../../src/hud/evenhubSdkFactory';
import { EvenHubSdkClient } from '../../src/hud/evenhubSdkTransport';
import { SimulatorConfig } from '../../src/hud/simulatorConfig';

function makeConfig(overrides: Partial<SimulatorConfig> = {}): SimulatorConfig {
  return {
    transport: 'sdk',
    mtuPayloadBytes: 20,
    pacingMs: 10,
    maxRetries: 2,
    retryDelayMs: 25,
    ...overrides,
  };
}

describe('createEvenHubSdkTransport', () => {
  test('prefers injected sdkClient and clamps MTU to the higher minimum', async () => {
    const calls: string[] = [];
    const injectedClient: EvenHubSdkClient = {
      connect: async (deviceId) => {
        calls.push(`connect:${deviceId ?? ''}`);
        return {
          id: deviceId ?? 'g2-real',
          name: 'Even G2 Real',
          mtuPayloadBytes: 64,
          firmwareVersion: '2.1.0',
        };
      },
      disconnect: async () => {
        calls.push('disconnect');
      },
      writeCharacteristic: async (chunk) => {
        calls.push(`write:${chunk.byteLength}`);
      },
    };

    const transport = createEvenHubSdkTransport({
      config: makeConfig({ mtuPayloadBytes: 120 }),
      sdkClient: injectedClient,
      timeoutPolicy: { minMtuPayloadBytes: 80 },
    });

    const info = await transport.connect('g2-real');
    expect(info.name).toBe('Even G2 Real');
    expect(info.mtuPayloadBytes).toBe(120);
    expect(transport.getMtuPayloadBytes()).toBe(120);

    await transport.writeChunk(new Uint8Array([0xaa, 0x01, 0x55]));
    await transport.disconnect();

    expect(calls).toEqual(['connect:g2-real', 'write:3', 'disconnect']);
  });

  test('throws explicit unbound error when sdkClient is omitted', async () => {
    const transport = createEvenHubSdkTransport({
      config: makeConfig({ mtuPayloadBytes: 180 }),
    });

    const info = await transport.connect('g2-stub');
    expect(info.name).toBe('Even G2 (Unbound SDK Stub)');

    await expect(
      transport.writeChunk(new Uint8Array([0xaa, 0x00, 0x55])),
    ).rejects.toThrow(/not bound to a real BLE client yet/i);
  });
});
