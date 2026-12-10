/** "editado há X" a partir de um timestamp em ms. */
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function editedAgo(ms: number, now = Date.now()): string {
  const d = Math.max(0, now - ms);
  if (d < HOUR) return 'editado há pouco';
  if (d < DAY) {
    const h = Math.round(d / HOUR);
    return `editado há ${h} hora${h === 1 ? '' : 's'}`;
  }
  if (d < 45 * DAY) {
    const n = Math.round(d / DAY);
    return `editado há ${n} dia${n === 1 ? '' : 's'}`;
  }
  if (d < 365 * DAY) {
    const n = Math.round(d / (30 * DAY));
    return `editado há ${n} ${n === 1 ? 'mês' : 'meses'}`;
  }
  const n = Math.round(d / (365 * DAY));
  return `editado há ${n} ano${n === 1 ? '' : 's'}`;
}
