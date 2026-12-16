export const pad = (n: number) => String(n).padStart(2, '0');
export function duration(ms: number, seconds = true) {
  const t = Math.max(0, Math.floor(ms / 1000));
  const hoursAndMinutes = pad(Math.floor(t / 3600)) + ':' + pad(Math.floor(t / 60) % 60);
  return seconds ? hoursAndMinutes + ':' + pad(t % 60) : hoursAndMinutes;
}
export const span = (value: number) => {
  const ms = Math.max(0, value);
  return ms > 0 && ms < 60000
    ? '< 1m'
    : Math.floor(ms / 3600000) + 'h ' + pad(Math.floor(ms / 60000) % 60) + 'm';
};
export const local = (ms: number) => {
  const d = new Date(ms);
  return (
    d.getFullYear() +
    '-' +
    pad(d.getMonth() + 1) +
    '-' +
    pad(d.getDate()) +
    'T' +
    pad(d.getHours()) +
    ':' +
    pad(d.getMinutes()) +
    ':' +
    pad(d.getSeconds())
  );
};

export function readLocal(raw: string, original?: number) {
  const value = raw.length === 16 ? raw + ':00' : raw;
  if (original !== undefined && local(original) === value) return original;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && local(ms) === value ? ms : NaN;
}
