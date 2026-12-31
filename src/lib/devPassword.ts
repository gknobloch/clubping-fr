/** Why a preview's password was refused (#909), web and app. */
export function devPasswordErrorMessage(e: unknown): string {
  switch ((e as { code?: string } | null)?.code) {
    case 'wrong_password':
      return 'Mot de passe incorrect.'
    case 'too_many_attempts':
      return 'Trop d’essais. Réessayez dans un quart d’heure.'
    default:
      return 'Une erreur est survenue. Réessayez.'
  }
}
