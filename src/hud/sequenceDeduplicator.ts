export const SEQ_MODULUS = 0x10000; // 16-bit (0..65535)
export const SEQ_HALF_WINDOW = 0x8000;

export interface DedupeDecision {
  accepted: boolean;
  reason?: 'duplicate' | 'stale';
  seq?: number;
}

export class SequenceDeduplicator {
  private lastSeq: number | null = null;
  private readonly recentSet = new Set<number>();
  private readonly maxRecentSize: number;

  constructor(maxRecentSize = 64) {
    this.maxRecentSize = Math.max(8, maxRecentSize);
  }

  public checkAndRecord(seq?: number): DedupeDecision {
    if (seq === undefined) {
      return { accepted: true };
    }

    const normalized = seq & 0xffff;

    if (this.lastSeq === null) {
      this.record(normalized);
      return { accepted: true, seq: normalized };
    }

    if (this.recentSet.has(normalized)) {
      return { accepted: false, reason: 'duplicate', seq: normalized };
    }

    const forwardDelta = (normalized - this.lastSeq + SEQ_MODULUS) % SEQ_MODULUS;
    if (forwardDelta === 0) {
      return { accepted: false, reason: 'duplicate', seq: normalized };
    }
    if (forwardDelta > SEQ_HALF_WINDOW) {
      return { accepted: false, reason: 'stale', seq: normalized };
    }

    this.record(normalized);
    return { accepted: true, seq: normalized };
  }

  public reset(): void {
    this.lastSeq = null;
    this.recentSet.clear();
  }

  private record(seq: number): void {
    this.lastSeq = seq;
    this.recentSet.add(seq);
    if (this.recentSet.size > this.maxRecentSize) {
      const oldest = this.recentSet.values().next().value;
      if (oldest !== undefined) {
        this.recentSet.delete(oldest);
      }
    }
  }
}
