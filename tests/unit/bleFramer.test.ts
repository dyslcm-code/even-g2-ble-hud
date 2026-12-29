import { CompactHudFrame, serializeHudFrame } from '../../src/hud/payload';
import { BleFrameAssembler, chunkPacketByMtu } from '../../src/hud/bleFramer';

describe('BLE MTU chunking and reassembly', () => {
  test('splits and reassembles multiple frames across 20-byte MTU chunks', () => {
    const frames: CompactHudFrame[] = [
      { mode: 'CAR', turn: 'RIGHT_TURN', primary: '60km/h 강남대로', distanceM: 300, remainM: 5200, remainSec: 600 },
      {
        mode: 'TRANSIT',
        turn: 'SUBWAY_STATION_REMAINING',
        primary: '2호선 잠실역 방면',
        stationsLeft: 3,
        exitAlarm: false,
        remainM: 8000,
        remainSec: 1200,
      },
    ];

    const stream = Buffer.concat(frames.map((f) => serializeHudFrame(f)));
    const chunks = chunkPacketByMtu(stream, 20);
    expect(chunks.every((c) => c.byteLength <= 20)).toBe(true);

    const assembler = new BleFrameAssembler();
    const recovered: CompactHudFrame[] = [];

    for (const chunk of chunks) {
      const res = assembler.push(chunk);
      recovered.push(...res.frames);
    }

    expect(recovered).toEqual(frames);
    expect(assembler.pendingBytes).toBe(0);
  });

  test('resyncs after leading noise bytes and corrupted frame', () => {
    const valid: CompactHudFrame = {
      mode: 'WALK',
      turn: 'WALK_STRAIGHT',
      primary: '5km/h',
      distanceM: 150,
      remainM: 800,
      remainSec: 720,
    };

    const corruptPacket = Buffer.from(serializeHudFrame(valid));
    corruptPacket[corruptPacket.byteLength - 2] ^= 0xff;

    const validPacket = serializeHudFrame(valid);
    const noisyStream = Buffer.concat([Buffer.from([0x00, 0x99]), corruptPacket, validPacket]);

    const assembler = new BleFrameAssembler();
    const res = assembler.push(noisyStream);

    expect(res.errors.length).toBeGreaterThanOrEqual(1);
    expect(res.droppedBytes).toBeGreaterThan(0);
    expect(res.frames).toEqual([valid]);
    expect(assembler.pendingBytes).toBe(0);
  });
});
