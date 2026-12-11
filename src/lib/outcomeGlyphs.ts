// Shared presentation of a result's outcome (#801) — imported by the web
// (@/lib/outcomeGlyphs) and the mobile app (@shared/lib/outcomeGlyphs), so the
// two draw the same icon in the same colours. No DOM, no React Native.
import type { GameOutcome } from './gameScore'

/**
 * The icons of the shared results text (#799) — 💪 🤝 😕 — as line glyphs on
 * a 24-unit box, stroked like home / away (2 wide, round caps and joins). Path
 * data in the style of Lucide (ISC): biceps-flexed, handshake, and a face whose
 * mouth slants. The shape tells them apart without the colour.
 */
export const OUTCOME_GLYPHS: Record<GameOutcome, readonly string[]> = {
  V: [
    'M12.409 13.017A5 5 0 0 1 22 15c0 3.866-4 7-9 7-4.077 0-8.153-.82-10.371-2.462-.426-.316-.631-.832-.62-1.362C2.118 12.723 2.627 2 10 2a3 3 0 0 1 3 3 2 2 0 0 1-2 2c-1.105 0-1.64-.444-2-1',
    'M15 14a5 5 0 0 0-7.584 2',
    'M9.964 6.825C8.019 7.977 9.5 13 8 15',
  ],
  N: [
    'm11 17 2 2a1 1 0 1 0 3-3',
    'm14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4',
    'm21 3 1 11h-2',
    'M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3',
    'M3 4h8',
  ],
  D: [
    'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z',
    'M8.5 16 15.5 14.5',
    'M9 9h.01',
    'M15 9h.01',
  ],
}

/**
 * Colour of the glyph (a 700, readable as text), the disc it sits on, and the
 * paler ground of the match header's strip. Green, amber, red as the results
 * flyer has them (#793).
 */
export const OUTCOME_COLORS: Record<GameOutcome, { color: string; tint: string; soft: string }> = {
  V: { color: '#15803d', tint: '#dcfce7', soft: '#f0fdf4' },
  N: { color: '#b45309', tint: '#fef3c7', soft: '#fffbeb' },
  D: { color: '#b91c1c', tint: '#fee2e2', soft: '#fef2f2' },
}

/** What a screen reader says for the icon. */
export const OUTCOME_LABELS: Record<GameOutcome, string> = {
  V: 'Victoire',
  N: 'Match nul',
  D: 'Défaite',
}
