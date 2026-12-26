export const colors = {
  primary: '#0f172a',    // slate-900
  accent: '#e23b3b',     // paddle red (brand accent)
  accentSoft: '#fff5f5', // red-tinted badge/surface background
  accentSoftBorder: '#fecaca', // red-tinted border (red-200)
  success: '#22c55e',    // green-500
  successText: '#15803d', // green-700: `success` is a fill, too pale to read
  warning: '#f59e0b',    // amber-500
  // amber-700. `warning` is a fill (badges, dots); as 12px text on white it
  // sits near 2:1 contrast, so anything readable uses this instead.
  warningText: '#b45309',
  // amber-700 as a fill, for the one bar that carries it: the update banner
  // (#508). Deliberately not `accent` — the offline banner is accent, the two
  // can be stacked, and two unrelated messages must not read as one block. Not
  // `warning` either: white on amber-500 is ~2.2:1, and the bar's own
  // background is what the white status-bar clock sits on.
  updateBar: '#b45309',
  danger: '#ef4444',     // red-500 (errors/destructive)
  maybe: '#f59e0b',      // amber-500
  bg: '#f8fafc',         // slate-50
  card: '#ffffff',
  border: '#e2e8f0',     // slate-200
  textPrimary: '#1e293b',   // slate-800
  textSecondary: '#64748b', // slate-500
  tabActive: '#e23b3b',     // brand red
  tabInactive: '#94a3b8',   // slate-400
}
