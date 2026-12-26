import 'server-only'

import { editeur } from '@/lib/juridique/editeur'
import { TAUX_TVA_NORMAL, vendeurEmis, type VendeurDeFacture } from './modele-facture'

/**
 * Les mentions du vendeur, figees sur chaque facture a l'emission, et le
 * regime de TVA qui va avec : sans numero declare (`EDITEUR_TVA`), la
 * franchise en base ; avec, le taux normal.
 *
 * Elles viennent de l'identite de l'editeur, celle des mentions legales : la
 * facture et le site disent la meme chose du vendeur. Un numero de TVA qui ne
 * correspond pas au SIREN arrete la cloture au lieu de partir sur une facture.
 */
export function vendeurDeFacture(): { vendeur: VendeurDeFacture; taux: number | null } {
  const e = editeur('fr')
  const tva = e.tva ? e.tva.replace(/\s+/g, '').toUpperCase() : null
  const vendeur = vendeurEmis.parse({
    denomination: e.denomination,
    forme: e.forme,
    capital: e.capital,
    siren: e.siren.replace(/\s+/g, ''),
    rcs: e.rcs,
    adresse: e.adresse,
    courriel: e.courriel,
    tva,
  })
  if (vendeur.tva && !vendeur.tva.endsWith(vendeur.siren)) throw new Error('Vendeur mal configure')
  return { vendeur, taux: vendeur.tva ? TAUX_TVA_NORMAL : null }
}
