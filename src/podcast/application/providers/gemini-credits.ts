/**
 * Vrai si l'erreur Gemini signale un crédit prépayé épuisé (HTTP 402).
 * Dans ce cas, tous les appels suivants échoueront aussi : on arrête le lot.
 * Le SDK `@google/genai` expose `status` ; le message contient aussi le JSON brut.
 */
export function isGeminiCreditsExhaustedError(error: unknown): boolean {
  const e = error as { status?: unknown; message?: unknown } | null;
  if (e?.status === 402) {
    return true;
  }
  const message = typeof e?.message === 'string' ? e.message : '';
  return /"code"\s*:\s*402|prepayment credits are depleted/i.test(message);
}
