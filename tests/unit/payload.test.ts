import {
  CompactHudFrame,
  FRAME_FOOTER,
  FRAME_HEADER,
  computeChecksum,
  parseHudFrame,
  serializeHudFrame,
} from '../../src/hud/payload';
import { renderHudLines } from '../../src/hud/renderer';

describe('BLE HUD payload & framing', () => {
  test('serializes and parses TRANSIT frame with length bytes and checksum', () => {
    const frame: CompactHudFrame = {
      mode: 'TRANSIT',
      turn: 'SUBWAY_STATION_REMAINING',
      primary: '2호선 잠실역 방면',
      stationsLeft: 3,
      exitAlarm: false,
      remainM: 8000,
      remainSec: 1200,
    };

    const packet = serializeHudFrame(frame);
    expect(packet[0]).toBe(FRAME_HEADER);
    expect(packet[packet.byteLength - 1]).toBe(FRAME_FOOTER);

    const dataLen = (packet[1] << 8) | packet[2];
    expect(packet.byteLength).toBe(5 + dataLen);

    const decoded = parseHudFrame(packet);
    expect(decoded).toEqual(frame);
    expect('cmd' in decoded).toBe(false);
    expect('info' in decoded).toBe(false);
  });

  test('detects checksum corruption', () => {
    const frame: CompactHudFrame = {
      mode: 'CAR',
      turn: 'RIGHT_TURN',
      primary: '60km/h 강남대로',
      distanceM: 300,
      remainM: 5200,
      remainSec: 600,
    };

    const packet = Buffer.from(serializeHudFrame(frame));
    packet[packet.byteLength - 2] ^= 0xff;

    expect(() => parseHudFrame(packet)).toThrow(/Checksum mismatch/);
  });

  test('detects length mismatch', () => {
    const frame: CompactHudFrame = {
      mode: 'WALK',
      turn: 'WALK_STRAIGHT',
      primary: '5km/h',
      distanceM: 150,
      remainM: 800,
      remainSec: 720,
    };

    const packet = serializeHudFrame(frame);
    const truncated = packet.subarray(0, packet.byteLength - 1);

    expect(() => parseHudFrame(truncated)).toThrow();
  });

  test('separates station count from distance in TRANSIT HUD lines', () => {
    const lines = renderHudLines({
      mode: 'TRANSIT',
      turn: 'SUBWAY_EXIT_ALARM',
      primary: '잠실역 右문',
      stationsLeft: 0,
      exitAlarm: true,
      remainM: 500,
      remainSec: 300,
    });

    expect(lines[1]).toContain('EXIT!');
    expect(lines[1]).not.toMatch(/\d+m\b/);
  });

  test('checksum is deterministic for identical byte slices', () => {
    const bytes = new Uint8Array([0x00, 0x10, 0x41, 0x42, 0x43]);
    expect(computeChecksum(bytes)).toBe(computeChecksum(new Uint8Array(bytes)));
  });
});
