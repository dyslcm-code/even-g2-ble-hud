import { HudOrchestrator } from '../../src/hud/hudOrchestrator';
import {
  EvenHubSdkClient,
  EvenHubSdkTransport,
  HudTimeoutError,
} from '../../src/hud/evenhubSdkTransport';
import { CompactHudFrame } from '../../src/hud/payload';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('EvenHubSdkTransport & timeout policy', () => {
  test('connects within timeout and clamps small MTU to minimum', async () => {
    const client: EvenHubSdkClient = {
      connect: async () => ({ id: 'g2-01', name: 'Even G2', mtuPayloadBytes: 12 }),
      disconnect: async () => undefined,
      writeCharacteristic: async () => undefined,
    };

    const transport = new EvenHubSdkTransport(client, {
      connectTimeoutMs: 200,
      minMtuPayloadBytes: 20,
    });

    const info = await transport.connect('g2-01');
    expect(info.mtuPayloadBytes).toBe(20);
    expect(transport.getMtuPayloadBytes()).toBe(20);
    expect(transport.state).toBe('connected');
  });

  test('throws CONNECT_TIMEOUT, resets state to disconnected, and emits error telemetry', async () => {
    const client: EvenHubSdkClient = {
      connect: async () => {
        await delay(120);
        return { id: 'g2-01', mtuPayloadBytes: 180 };
      },
      disconnect: async () => undefined,
      writeCharacteristic: async () => undefined,
    };

    const transport = new EvenHubSdkTransport(client, { connectTimeoutMs: 30 });
    const events: string[] = [];
    transport.onTelemetry((ev) => events.push(ev.type));

    await expect(transport.connect()).rejects.toThrow(HudTimeoutError);
    expect(transport.state).toBe('disconnected');
    expect(events).toContain('error');
  });

  test('throws WRITE_TIMEOUT on stalled write and recovers on HudOrchestrator retry', async () => {
    let writeCount = 0;
    const written: number[] = [];

    const client: EvenHubSdkClient = {
      connect: async () => ({ id: 'g2-01', mtuPayloadBytes: 240 }),
      disconnect: async () => undefined,
      writeCharacteristic: async (chunk) => {
        writeCount += 1;
        if (writeCount === 1) {
          await delay(120);
          return;
        }
        written.push(chunk.byteLength);
      },
    };

    const transport = new EvenHubSdkTransport(client, {
      connectTimeoutMs: 200,
      writeTimeoutMs: 30,
    });
    await transport.connect();

    const orchestrator = new HudOrchestrator(transport, {
      maxRetries: 1,
      retryDelayMs: 5,
    });

    const frame: CompactHudFrame = {
      mode: 'CAR',
      turn: 'LEFT_TURN',
      primary: '50km/h 역삼로',
      distanceM: 200,
      remainM: 3000,
      remainSec: 360,
    };

    await orchestrator.sendFrame(frame);
    expect(writeCount).toBe(2);
    expect(written.length).toBe(1);
  });
});
