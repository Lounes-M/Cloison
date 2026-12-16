/**
 * Activation explicite, comme toute lecture d'une piece par une machine.
 *
 * A part de la verification demandee par l'agence : le depot du garant lit
 * aussi le code de l'avis (ADR 0031), sans charger ce qui sert a l'agence.
 */
export function verification2dDocActive() {
  return process.env.VERIFICATION_2DDOC_ACTIVE === 'true'
}
