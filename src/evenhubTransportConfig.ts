export const EVENHUB_TRANSPORT_CONFIG = {
  writeTimeoutMs: 2000,
  weakLinkWriteTimeoutMs: 2500,
  maxConsecutiveBusy: 3,
  cooldownMs: 4000,
  reconnect133CooldownMs: 6000,
} as const;
