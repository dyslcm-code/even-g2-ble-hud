import { HudOrchestrator } from '../../src/hud/hudOrchestrator';
import { MockBleTransport } from '../../src/hud/mockTransport';
import { CompactHudFrame, serializeHudFrame } from '../../src/hud/payload';
import { SequenceDeduplicator } from '../../src/hud/sequenceDeduplicator';

describe('Sequence number deduplication', () => {
  test('drops duplicate replay frame with same seq after retry', async () => {
    const transport = new MockBleTransport(256);
    await transport.connect();

    const orchestrator = new HudOrchestrator(transport, { maxRetries: 0 });
    const frame: CompactHudFrame = {
      mode: 'CAR',
      turn: 'RIGHT_TURN',
      primary: '60km/h 강남대로',
      distanceM: 300,
      remainM: 5200,
      remainSec: 600,
    };

    await orchestrator.sendFrame(frame);
    const firstSent = transport.sentChunks[transport.sentChunks.length - 1];
    // 동일 seq 패킷을 한 번 더 재전송(중복 시뮬레이션)
    await transport.writeChunk(firstSent);

    expect(transport.assembledFrames.length).toBe(2);
    expect(transport.acceptedFrames.length).toBe(1);
    expect(transport.duplicateFrames.length).toBe(1);
  });

  test('handles 16-bit wrap-around from 65535 to 0', () => {
    const dedup = new SequenceDeduplicator();
    expect(dedup.checkAndRecord(65535).accepted).toBe(true);
    expect(dedup.checkAndRecord(65535)).toEqual({ accepted: false, reason: 'duplicate', seq: 65535 });
    expect(dedup.checkAndRecord(0).accepted).toBe(true);

    const frame: CompactHudFrame = {
      mode: 'WALK',
      turn: 'WALK_STRAIGHT',
      primary: '5km/h',
      distanceM: 100,
      remainM: 400,
      remainSec: 300,
    };
    expect(serializeHudFrame({ ...frame, seq: 0 }).byteLength).toBeGreaterThan(5);
  });
});
