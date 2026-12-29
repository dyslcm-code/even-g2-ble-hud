import { HudOrchestrator } from '../../src/hud/hudOrchestrator';
import { MockBleTransport } from '../../src/hud/mockTransport';
import { CompactHudFrame } from '../../src/hud/payload';

describe('HudOrchestrator & MockBleTransport', () => {
  test('chunks, paces, and reassembles frame over loopback transport', async () => {
    const transport = new MockBleTransport(20);
    await transport.connect();

    const rendered: string[][] = [];
    const orchestrator = new HudOrchestrator(transport, {
      onLinesRendered: (lines) => {
        rendered.push(lines);
      },
    });

    const frame: CompactHudFrame = {
      mode: 'TRANSIT',
      turn: 'SUBWAY_STATION_REMAINING',
      primary: '2호선 잠실역 방면',
      stationsLeft: 3,
      exitAlarm: false,
      remainM: 8000,
      remainSec: 1200,
    };

    const start = Date.now();
    await orchestrator.sendFrame(frame, { pacingMs: 15, maxRetries: 0 });
    const elapsed = Date.now() - start;

    expect(transport.sentChunks.length).toBeGreaterThan(3);
    expect(transport.sentChunks.every((c) => c.byteLength <= 20)).toBe(true);
    expect(transport.assembledFrames).toHaveLength(1);
    expect(transport.assembledFrames[0]).toMatchObject(frame);
    expect(typeof transport.assembledFrames[0].seq).toBe('number');
    expect(transport.assemblerErrors).toEqual([]);
    expect(rendered.length).toBe(1);
    expect(rendered[0][1]).toContain('3ST LEFT');
    expect(elapsed).toBeGreaterThanOrEqual(10);
  });

  test('retries transient write failures and succeeds within maxRetries', async () => {
    const transport = new MockBleTransport(24);
    await transport.connect();
    transport.injectWriteFailures(2);

    const orchestrator = new HudOrchestrator(transport, {
      maxRetries: 2,
      retryDelayMs: 5,
    });

    const frame: CompactHudFrame = {
      mode: 'CAR',
      turn: 'RIGHT_TURN',
      primary: '60km/h 강남대로',
      distanceM: 300,
      remainM: 5200,
      remainSec: 600,
    };

    await orchestrator.sendFrame(frame);

    expect(transport.assembledFrames).toHaveLength(1);
    expect(transport.assembledFrames[0]).toMatchObject(frame);
    expect(transport.acceptedFrames).toHaveLength(1);
    expect(transport.duplicateFrames).toHaveLength(0);
    expect(transport.assemblerErrors).toEqual([]);
  });

  test('throws after exhausting maxRetries', async () => {
    const transport = new MockBleTransport(24);
    await transport.connect();
    transport.injectWriteFailures(3);

    const orchestrator = new HudOrchestrator(transport, {
      maxRetries: 2,
      retryDelayMs: 1,
    });

    const frame: CompactHudFrame = {
      mode: 'WALK',
      turn: 'WALK_STRAIGHT',
      primary: '5km/h',
      distanceM: 150,
      remainM: 800,
      remainSec: 720,
    };

    await expect(orchestrator.sendFrame(frame)).rejects.toThrow('Simulated BLE write failure');
    expect(transport.assembledFrames).toEqual([]);
  });
});
