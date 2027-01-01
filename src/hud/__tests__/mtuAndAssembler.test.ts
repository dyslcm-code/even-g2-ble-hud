import {
  BleFrameAssembler,
  DEFAULT_BLE_CHUNK_BYTES,
  chunkPacketByMtu,
} from "../bleFramer";
import {
  CompactHudFrame,
  computeChecksum,
  serializeHudFrame,
} from "../payload";

const ATT_HEADER_BYTES = 3;

function computeMtuPayloadBytes(negotiatedMtu?: number): number {
  if (!negotiatedMtu || negotiatedMtu <= ATT_HEADER_BYTES) {
    return DEFAULT_BLE_CHUNK_BYTES;
  }
  return Math.max(DEFAULT_BLE_CHUNK_BYTES, negotiatedMtu - ATT_HEADER_BYTES);
}

describe("EvenHub MTU & BleFrameAssembler (mtu-1 / mtu-2)", () => {
  it("mtu-1: 협상 MTU(247)에서 ATT 헤더 3바이트를 제외한 244바이트 상한으로 분할한다", () => {
    const payloadLimit = computeMtuPayloadBytes(247);
    expect(payloadLimit).toBe(244);

    const payload = Buffer.from(
      new Uint8Array(500).map((_, i) => i % 251)
    );
    const chunks = chunkPacketByMtu(payload, payloadLimit);

    expect(chunks.map((c) => c.length)).toEqual([244, 244, 12]);
  });

  it("mtu-1: 경계값 MTU(23) 또는 미협상 상태에서는 20바이트 하한선을 유지한다", () => {
    expect(computeMtuPayloadBytes(23)).toBe(DEFAULT_BLE_CHUNK_BYTES);
    expect(computeMtuPayloadBytes(undefined)).toBe(DEFAULT_BLE_CHUNK_BYTES);
  });

  it("mtu-2: 20바이트 폴백 단편화 후 BleFrameAssembler가 프레임을 복원한다", () => {
    const frame: CompactHudFrame = {
      seq: 1,
      mode: "CAR",
      turn: "300m 앞 교차로에서 우회전 후 고속도로 진입 차로를 유지하세요",
      primary: "우회전",
      remainM: 300,
      remainSec: 35,
    };
    const wirePacket = serializeHudFrame(frame);
    const chunks = chunkPacketByMtu(wirePacket, DEFAULT_BLE_CHUNK_BYTES);

    const assembler = new BleFrameAssembler();
    const results = chunks.map((chunk) => assembler.push(chunk));

    const frames = results.flatMap((r) => r.frames);
    const errors = results.flatMap((r) => r.errors);
    const droppedBytes = results.reduce((sum, r) => sum + r.droppedBytes, 0);

    expect(chunks.length).toBeGreaterThan(1);
    expect(droppedBytes).toBe(0);
    expect(errors).toHaveLength(0);
    expect(assembler.pendingBytes).toBe(0);
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject(frame);

    const wireChecksum = wirePacket[wirePacket.length - 2];
    const checksumInput = wirePacket.subarray(1, wirePacket.length - 2);
    expect(computeChecksum(checksumInput)).toBe(wireChecksum);
    assembler.reset();
    expect(assembler.pendingBytes).toBe(0);
  });

  it("mtu-2: 푸터 손상 시 BleFrameAssembler가 폐기 바이트와 오류를 기록하고 리싱크한다", () => {
    const frame: CompactHudFrame = {
      seq: 2,
      mode: "WALK",
      turn: "50m 직진",
      primary: "직진",
      remainM: 50,
      remainSec: 40,
    };
    const corrupted = Buffer.from(serializeHudFrame(frame));
    corrupted[corrupted.length - 1] ^= 0xff;

    const assembler = new BleFrameAssembler();
    const result = assembler.push(corrupted);

    expect(result.frames).toHaveLength(0);
    expect(result.droppedBytes).toBeGreaterThan(0);
    expect(result.errors.some((e) => e.includes("Footer mismatch"))).toBe(true);
  });
});
