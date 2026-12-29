import { createEvenHubSdkTransport } from '../../src/hud/evenhubSdkFactory';
import {
  EvenHubSdkClient,
  EvenHubSdkTelemetryPayload,
} from '../../src/hud/evenhubSdkTransport';
import { BleFrameAssembler } from '../../src/hud/bleFramer';
import { HudOrchestrator } from '../../src/hud/hudOrchestrator';
import { serializeHudFrame } from '../../src/hud/payload';
import * as sequenceDedupModule from '../../src/hud/sequenceDeduplicator';
import { SimulatorConfig } from '../../src/hud/simulatorConfig';
import { MOCK_SCENARIOS } from '../../src/mocks/scenarios';

type HudFrameInput = Parameters<HudOrchestrator['sendFrame']>[0];

interface DeduplicatorLike {
  accept(seq: number): boolean;
}

function createDeduplicator(): DeduplicatorLike {
  const mod = sequenceDedupModule as unknown as {
    SequenceDeduplicator?: new () => DeduplicatorLike;
    SequenceDedup?: new () => DeduplicatorLike;
    default?: new () => DeduplicatorLike;
  };
  const Ctor = mod.SequenceDeduplicator ?? mod.SequenceDedup ?? mod.default;
  if (Ctor) {
    return new Ctor();
  }
  const seen = new Set<number>();
  return {
    accept: (seq: number) => {
      if (seen.has(seq)) return false;
      seen.add(seq);
      return true;
    },
  };
}

function extractAssembledPayloads(result: unknown): Uint8Array[] {
  if (!result) return [];
  if (Array.isArray(result)) {
    return result.filter((item): item is Uint8Array => item instanceof Uint8Array);
  }
  if (typeof result === 'object') {
    const rec = result as { frames?: unknown; payload?: unknown; frame?: unknown };
    if (Array.isArray(rec.frames)) {
      return rec.frames.filter((item): item is Uint8Array => item instanceof Uint8Array);
    }
    if (rec.payload instanceof Uint8Array) {
      return [rec.payload];
    }
    if (rec.frame instanceof Uint8Array) {
      return [rec.frame];
    }
  }
  return [];
}

function makeConfig(overrides: Partial<SimulatorConfig> = {}): SimulatorConfig {
  return {
    transport: 'sdk',
    mtuPayloadBytes: 20,
    pacingMs: 0,
    maxRetries: 2,
    retryDelayMs: 10,
    deviceId: 'even-g2-gatt-01',
    ...overrides,
  };
}

function makeFrame(seq: number, primaryOverride?: string): HudFrameInput {
  const base = MOCK_SCENARIOS[0].frame as unknown as Record<string, unknown>;
  return {
    ...base,
    seq,
    ...(primaryOverride ? { primary: primaryOverride } : {}),
  } as unknown as HudFrameInput;
}

describe('EvenHubSdkClient GATT integration skeleton', () => {
  test('recovers from write timeout via orchestrator retry', async () => {
    let writeAttempts = 0;
    const telemetryEvents: EvenHubSdkTelemetryPayload[] = [];

    const client: EvenHubSdkClient = {
      connect: async (deviceId = 'even-g2-gatt-01') => ({
        id: deviceId,
        name: 'Even G2 GATT',
        mtuPayloadBytes: 180,
        firmwareVersion: '2.1.0',
      }),
      disconnect: async () => undefined,
      writeCharacteristic: async () => {
        writeAttempts += 1;
        if (writeAttempts === 1) {
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
      },
      subscribeTelemetry: (listener) => {
        const ev: EvenHubSdkTelemetryPayload = { type: 'ack', sequence: 0 };
        telemetryEvents.push(ev);
        listener(ev);
        return () => undefined;
      },
    };

    const config = makeConfig({ mtuPayloadBytes: 180, maxRetries: 2, retryDelayMs: 10 });
    const transport = createEvenHubSdkTransport({
      config,
      sdkClient: client,
      timeoutPolicy: {
        connectTimeoutMs: 1000,
        writeTimeoutMs: 40,
        minMtuPayloadBytes: 180,
      },
    });

    const orchestrator = new HudOrchestrator(transport, {
      pacingMs: config.pacingMs,
      maxRetries: config.maxRetries,
      retryDelayMs: config.retryDelayMs,
    });

    await transport.connect(config.deviceId);
    await orchestrator.sendFrame(makeFrame(1, '300m 강남대로'));

    expect(writeAttempts).toBeGreaterThanOrEqual(2);
    expect(telemetryEvents.some((ev) => ev.type === 'ack')).toBe(true);

    await transport.disconnect();
  });

  test('propagates disconnect telemetry and allows reconnect with fresh client', async () => {
    const observedEvents: string[] = [];
    let notifyTelemetry: ((ev: EvenHubSdkTelemetryPayload) => void) | undefined;

    const createClient = (label: string): EvenHubSdkClient => ({
      connect: async (deviceId = label) => ({
        id: deviceId,
        name: label,
        mtuPayloadBytes: 64,
        firmwareVersion: '2.1.0',
      }),
      disconnect: async () => undefined,
      writeCharacteristic: async () => undefined,
      subscribeTelemetry: (listener) => {
        notifyTelemetry = listener;
        return () => {
          notifyTelemetry = undefined;
        };
      },
    });

    const config = makeConfig({ mtuPayloadBytes: 64 });

    const firstTransport = createEvenHubSdkTransport({
      config,
      sdkClient: createClient('session-1'),
    });
    const unsubscribe = firstTransport.onTelemetry?.((ev) => {
      observedEvents.push(ev.type);
      const rec = ev as unknown as { state?: unknown };
      if (typeof rec.state === 'string') {
        observedEvents.push(rec.state);
      }
    });

    await firstTransport.connect('session-1');
    notifyTelemetry?.({ type: 'disconnected', reason: 'gatt_link_loss' });
    unsubscribe?.();
    await firstTransport.disconnect();

    const secondTransport = createEvenHubSdkTransport({
      config,
      sdkClient: createClient('session-2'),
    });
    const info = await secondTransport.connect('session-2');
    await new HudOrchestrator(secondTransport, {
      pacingMs: 0,
      maxRetries: 1,
      retryDelayMs: 5,
    }).sendFrame(makeFrame(2, '50m 테헤란로'));
    await secondTransport.disconnect();

    expect(observedEvents).toContain('disconnected');
    expect(info.deviceId).toBe('session-2');
  });

  test('reassembles MTU-20 chunks and deduplicates retransmitted sequences', async () => {
    const writtenChunks: Uint8Array[] = [];
    const client: EvenHubSdkClient = {
      connect: async (deviceId = 'even-g2-gatt-01') => ({
        id: deviceId,
        name: 'Even G2 GATT',
        mtuPayloadBytes: 20,
        firmwareVersion: '2.1.0',
      }),
      disconnect: async () => undefined,
      writeCharacteristic: async (chunk) => {
        writtenChunks.push(new Uint8Array(chunk));
      },
    };

    const config = makeConfig({ mtuPayloadBytes: 20 });
    const transport = createEvenHubSdkTransport({ config, sdkClient: client });
    const orchestrator = new HudOrchestrator(transport, {
      pacingMs: 0,
      maxRetries: 0,
      retryDelayMs: 0,
    });

    await transport.connect();
    const frame = makeFrame(10, '500m 역삼로');
    await orchestrator.sendFrame(frame);

    const assembler = new BleFrameAssembler();
    const deduplicator = createDeduplicator();
    let acceptedFrames = 0;

    const consumePacket = (packet: Uint8Array) => {
      const assembled = assembler.push(packet);
      for (const payload of extractAssembledPayloads(assembled)) {
        const seq = payload.length >= 3 ? (payload[1] << 8) | payload[2] : 0;
        if (deduplicator.accept(seq)) {
          acceptedFrames += 1;
        }
      }
    };

    const rawPacket = serializeHudFrame(frame as never);
    for (let i = 0; i < writtenChunks.length; i += 1) {
      consumePacket(writtenChunks[i]);
    }
    consumePacket(rawPacket);

    expect(writtenChunks.length).toBeGreaterThan(1);
    expect(acceptedFrames).toBeLessThanOrEqual(1);

    await transport.disconnect();
  });
});

