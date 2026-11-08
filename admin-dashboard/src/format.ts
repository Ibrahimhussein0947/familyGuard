export const pct = (r: number | null) => (r === null ? '—' : `${(r * 100).toFixed(1)}%`);
export const secs = (s: number | null) => (s === null ? '—' : s < 60 ? `${s.toFixed(1)} s` : `${(s / 60).toFixed(1)} min`);
export const money = (cents: number, cur: string) => new Intl.NumberFormat('en', { style: 'currency', currency: cur }).format(cents / 100);
