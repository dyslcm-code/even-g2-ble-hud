import { resolveSimulatorConfig } from '../../src/hud/simulatorConfig';

describe('resolveSimulatorConfig', () => {
  test('returns expected defaults when args and env are empty', () => {
    const config = resolveSimulatorConfig([], {});
    expect(config).toEqual({
      transport: 'mock',
      mtuPayloadBytes: 20,
      pacingMs: 0,
      maxRetries: 2,
      retryDelayMs: 25,
      deviceId: undefined,
    });
  });

  test('applies sdk default pacing when HUD_TRANSPORT is sdk', () => {
    const config = resolveSimulatorConfig([], { HUD_TRANSPORT: 'sdk' });
    expect(config.transport).toBe('sdk');
    expect(config.pacingMs).toBe(10);
  });

  test('prefers CLI flags over environment variables', () => {
    const env: NodeJS.ProcessEnv = {
      HUD_TRANSPORT: 'mock',
      HUD_MTU: '64',
      HUD_PACING_MS: '50',
      HUD_MAX_RETRIES: '5',
      HUD_RETRY_DELAY_MS: '100',
      HUD_DEVICE_ID: 'env-device',
    };

    const args = [
      '--transport=sdk',
      '--mtu',
      '180',
      '--pacing-ms=12',
      '--retries=1',
      '--retry-delay-ms=40',
      '--device-id=cli-device',
    ];

    expect(resolveSimulatorConfig(args, env)).toEqual({
      transport: 'sdk',
      mtuPayloadBytes: 180,
      pacingMs: 12,
      maxRetries: 1,
      retryDelayMs: 40,
      deviceId: 'cli-device',
    });
  });

  test('clamps MTU to minimum 20 and falls back on invalid integers', () => {
    const config = resolveSimulatorConfig(
      ['--mtu=8', '--pacing-ms=abc', '--retries=-1'],
      { HUD_RETRY_DELAY_MS: 'invalid' },
    );

    expect(config.mtuPayloadBytes).toBe(20);
    expect(config.pacingMs).toBe(0);
    expect(config.maxRetries).toBe(2);
    expect(config.retryDelayMs).toBe(25);
  });
});
