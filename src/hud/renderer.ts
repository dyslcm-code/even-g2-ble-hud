import { CompactHudFrame } from './payload';

export function renderHudLines(frame: CompactHudFrame): string[] {
  const remainMin = Math.max(1, Math.round(frame.remainSec / 60));

  if (frame.mode === 'TRANSIT') {
    const statusLine = frame.exitAlarm
      ? `EXIT! ${frame.primary}`
      : frame.stationsLeft !== undefined
        ? `${frame.stationsLeft}ST LEFT · ${frame.primary}`
        : `${frame.distanceM ?? 0}m · ${frame.primary}`;

    return [
      `[TRANSIT] ${frame.turn}`,
      statusLine,
      `REM ${frame.remainM}m / ${remainMin}m`,
    ];
  }

  const distPart = frame.distanceM !== undefined ? `${frame.distanceM}m ` : '';
  return [
    `[${frame.mode}] ${distPart}${frame.turn}`,
    frame.primary,
    `REM ${frame.remainM}m / ${remainMin}m`,
  ];
}
