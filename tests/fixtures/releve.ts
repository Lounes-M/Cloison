import type { ReleveEmis } from '@/lib/paiement/modele-facture'

/**
 * Un releve mensuel tel que la base le rend au serveur, pour les essais qui
 * dessinent une facture ou qui suivent son traitement.
 */

type Options = {
  actes?: number
  taux?: number | null
  regles?: number
  mandat?: boolean
  rang?: number
}

/** Un releve tel que la base le rend, coherent par construction. */
export function releveDEssai(o: Options = {}): ReleveEmis {
  const actes = o.actes ?? 3
  const taux = o.taux ?? null
  const regles = o.regles ?? 0
  const lignes = Array.from({ length: actes }, (_, i) => {
    const ht = taux === null ? 2900 : Math.round((2900 * 100) / (100 + taux))
    return {
      facture: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      reference: i === 1 ? null : `Ab3xK9pQ${String(i).padStart(4, '0')}`,
      signe_le: new Date(Date.UTC(2026, 10, 2 + (i % 27), 9, 30)).toISOString(),
      tarif: 'acte-2026-09-04',
      ttc_cents: 2900,
      ht_cents: ht,
      tva_cents: 2900 - ht,
      regle: i < regles,
    }
  })
  const somme = (cle: 'ttc_cents' | 'ht_cents' | 'tva_cents') =>
    lignes.reduce((s, l) => s + l[cle], 0)
  const dejaRegle = regles * 2900
  const net = somme('ttc_cents') - dejaRegle
  const mandat = (o.mandat ?? false) && net > 0
  return {
    id: '11111111-1111-4111-8111-111111111111',
    numero: 'F2026-000042',
    mois: '2026-11-01',
    rang: o.rang ?? 1,
    emis_le: '2026-12-01T00:20:00+00:00',
    actes,
    total_ht_cents: somme('ht_cents'),
    total_tva_cents: somme('tva_cents'),
    total_ttc_cents: somme('ttc_cents'),
    tva_taux: taux,
    deja_regle_cents: dejaRegle,
    net_cents: net,
    vendeur: {
      denomination: 'LM Services',
      forme: 'SASU, société par actions simplifiée unipersonnelle',
      capital: '1 000 €',
      siren: '994493435',
      rcs: '994 493 435 R.C.S. Paris',
      adresse: '231 rue Saint-Honoré, 75001 Paris',
      courriel: 'contact@cloison.immo',
      tva: taux === null ? null : 'FR40994493435',
    },
    acheteur: {
      raison_sociale: 'Agence de la Croix-Rousse SAS',
      adresse: '12 rue de la Charité, bâtiment B',
      code_postal: '69002',
      ville: 'Lyon',
      pays: 'FR',
      siren: '552100554',
      tva: taux === null ? null : 'FR40552100554',
    },
    lignes,
    echeance_le: '2026-12-31',
    prelevement_prevu_le: mandat ? '2026-12-06' : null,
    mandat: mandat ? { reference: 'CLOISON-19CNCI920C2M02O3', iban_fin: '2606' } : null,
  }
}
