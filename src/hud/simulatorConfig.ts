export type TransportMode = 'mock' | 'sdk';

export interface SimulatorConfig {
  transport: TransportMode;
  mtuPayloadBytes: number;
  pacingMs: number;
  maxRetries: number;
  retryDelayMs: number;
  deviceId?: string;
}

function parseArgValue(args: string[], flag: string): string | undefined {
  const prefix = `${flag}=`;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.startsWith(prefix)) {
      return arg.slice(prefix.length);
    }
    if (arg === flag && i + 1 < args.length) {
      return args[i + 1];
    }
  }
  return undefined;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export function resolveSimulatorConfig(
  args: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
): SimulatorConfig {
  const rawMode = (
    parseArgValue(args, '--transport') ??
    env.HUD_TRANSPORT ??
    'mock'
  ).toLowerCase();

  const transport: TransportMode = rawMode === 'sdk' ? 'sdk' : 'mock';
  const mtuPayloadBytes = parsePositiveInt(
    parseArgValue(args, '--mtu') ?? env.HUD_MTU,
    20,
  );
  const pacingMs = parsePositiveInt(
    parseArgValue(args, '--pacing-ms') ?? env.HUD_PACING_MS,
    transport === 'sdk' ? 10 : 0,
  );
  const maxRetries = parsePositiveInt(
    parseArgValue(args, '--retries') ?? env.HUD_MAX_RETRIES,
    2,
  );
  const retryDelayMs = parsePositiveInt(
    parseArgValue(args, '--retry-delay-ms') ?? env.HUD_RETRY_DELAY_MS,
    25,
  );
  const deviceId = parseArgValue(args, '--device-id') ?? env.HUD_DEVICE_ID;

  return {
    transport,
    mtuPayloadBytes: Math.max(20, mtuPayloadBytes),
    pacingMs,
    maxRetries,
    retryDelayMs,
    deviceId,
  };
}
