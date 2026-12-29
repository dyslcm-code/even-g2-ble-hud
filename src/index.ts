import { EVENHUB_TRANSPORT_CONFIG } from './evenhubTransportConfig';
import { createEvenHubSdkTransport } from './hud/evenhubSdkFactory';
import { EvenHubTransport } from './hud/evenhubAdapter';
import { HudOrchestrator } from './hud/hudOrchestrator';
import { MockBleTransport } from './hud/mockTransport';
import { serializeHudFrame } from './hud/payload';
import {
  resolveSimulatorConfig,
  SimulatorConfig,
} from './hud/simulatorConfig';
import { MOCK_SCENARIOS } from './mocks/scenarios';

export type { SimulatorConfig, TransportMode } from './hud/simulatorConfig';
export { resolveSimulatorConfig };

function createTransport(config: SimulatorConfig): EvenHubTransport {
  if (config.transport === 'sdk') {
    return createEvenHubSdkTransport({
      config,
      timeoutPolicy: {
        connectTimeoutMs: 5000,
        writeTimeoutMs: EVENHUB_TRANSPORT_CONFIG.writeTimeoutMs,
      },
    });
  }
  return new MockBleTransport(config.mtuPayloadBytes);
}

async function runSimulator(): Promise<void> {
  const config = resolveSimulatorConfig();
  const transport = createTransport(config);

  console.log('=== Even G2 T-Map HUD Simulator Start ===');
  console.log(
    `[Config] transport=${config.transport}, mtu=${config.mtuPayloadBytes}, pacingMs=${config.pacingMs}, retries=${config.maxRetries}`,
  );

  const unsubscribeTelemetry = transport.onTelemetry?.((ev) => {
    console.log(`[Telemetry] ${JSON.stringify(ev)}`);
  });

  const orchestrator = new HudOrchestrator(transport, {
    pacingMs: config.pacingMs,
    maxRetries: config.maxRetries,
    retryDelayMs: config.retryDelayMs,
    onLinesRendered: (lines) => {
      console.log('========================================');
      for (const line of lines) {
        console.log(line);
      }
      console.log('========================================');
    },
  });

  try {
    const deviceInfo = await transport.connect(config.deviceId);
    console.log(
      `[Adapter] Connected to ${deviceInfo.name ?? deviceInfo.deviceId} (MTU=${deviceInfo.mtuPayloadBytes})`,
    );

    for (const step of MOCK_SCENARIOS) {
      const previewPacket = serializeHudFrame(step.frame);
      const checksum = previewPacket[previewPacket.length - 2];
      const dataLen = (previewPacket[1] << 8) | previewPacket[2];

      console.log(`\n[SIM] Mode: ${step.frame.mode}, Step: ${step.label}`);
      console.log(
        `Payload Size: ${previewPacket.byteLength} bytes (Data: ${dataLen}, FrameOverhead: 5), Checksum: 0x${checksum.toString(16).toUpperCase().padStart(2, '0')}`,
      );

      try {
        await orchestrator.sendFrame(step.frame);
        console.log(`[Adapter] Sent frame (${dataLen} bytes) via ${config.transport}.`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[Adapter] Failed to send frame: ${message}`);
        if (config.transport === 'sdk') {
          break;
        }
      }
      console.log('--------------------------------------------------');
    }
  } finally {
    unsubscribeTelemetry?.();
    await transport.disconnect();
    console.log('[Adapter] Disconnected.');
    console.log('=== Simulator Finished ===');
  }
}

runSimulator().catch((err) => {
  console.error('[Simulator] Fatal error:', err);
  process.exitCode = 1;
});


