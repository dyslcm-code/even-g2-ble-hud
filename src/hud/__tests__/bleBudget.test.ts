import { fitFrameToBleBudget } from '../bleBudget';
import {
  MAX_BLE_DATA_BYTES,
  parseHudFrame,
  serializeHudFrame,
  type CompactHudFrame,
} from '../payload';

function jsonUtf8Bytes(frame: CompactHudFrame): number {
  return Buffer.byteLength(JSON.stringify(frame), 'utf8');
}

describe('fitFrameToBleBudget', () => {
  test('truncates long Korean primary to fit within MAX_BLE_DATA_BYTES and round-trips', () => {
    const original: CompactHudFrame = {
      seq: 10,
      mode: 'TRANSIT',
      turn: 'SUBWAY_STATION_REMAINING',
      primary: '강남대로 우회전 안내 '.repeat(14),
      distanceM: 400,
      stationsLeft: 3,
      exitAlarm: false,
      remainM: 12000,
      remainSec: 2400,
    };
    const snapshot = original.primary;

    const fitted = fitFrameToBleBudget(original);

    expect(original.primary).toBe(snapshot);
    expect(jsonUtf8Bytes(fitted)).toBeLessThanOrEqual(MAX_BLE_DATA_BYTES);

    const packet = serializeHudFrame(fitted);
    const parsed = parseHudFrame(packet);
    expect(parsed.primary).toBe(fitted.primary);
    expect(parsed.primary).not.toContain('\uFFFD');
  });

  test('falls back to shrinking turn when primary is already minimal', () => {
    const frame: CompactHudFrame = {
      seq: 11,
      mode: 'CAR',
      turn: 'RIGHT_TURN_' + '가나다라마바사아자차카타파하'.repeat(25),
      primary: '역',
      distanceM: 120,
      remainM: 3000,
      remainSec: 300,
    };

    const fitted = fitFrameToBleBudget(frame);

    expect(jsonUtf8Bytes(fitted)).toBeLessThanOrEqual(MAX_BLE_DATA_BYTES);
    expect(fitted.turn.length).toBeLessThan(frame.turn.length);
    expect(fitted.turn).not.toContain('\uFFFD');
    expect(() => serializeHudFrame(fitted)).not.toThrow();
  });

  test('leaves frames already within budget untouched', () => {
    const frame: CompactHudFrame = {
      seq: 12,
      mode: 'WALK',
      turn: 'WALK_STRAIGHT',
      primary: '2호선 잠실역 방면',
      distanceM: 150,
      remainM: 800,
      remainSec: 720,
    };

    const fitted = fitFrameToBleBudget(frame);

    expect(fitted).toEqual(frame);
    expect(jsonUtf8Bytes(fitted)).toBeLessThanOrEqual(MAX_BLE_DATA_BYTES);
  });
});
