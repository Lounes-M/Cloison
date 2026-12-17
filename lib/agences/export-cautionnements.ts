import { celluleCSV } from './exports-registres'
import type { Cautionnement } from './cautionnements'
import { cautionnements as tFr } from '@/lib/content/cautionnements'
import { cautionnements as tEn } from '@/lib/content/en/cautionnements'
import { choisir, type Langue } from '@/lib/i18n'

/** Deux mebioctets : mille lignes aux champs les plus longs tiennent en dessous. */
export const TAILLE_EXPORT_MAX = 2 * 1024 * 1024

export class ExportTropGrand extends Error {}

const euros = (cents: number) =>
  `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`
const utc = (instant: string) => new Date(instant).toISOString()

/**
 * Le registre des cautionnements en CSV (migration 0111).
 *
 * Contrairement aux autres exports de l'espace, celui-ci porte des noms : il
 * sert a l'agence pour suivre ses engagements, et chaque acte exporte est note
 * a son journal par la fonction qui en rend les lignes. Les cellules passent
 * par `celluleCSV`, qui neutralise les debuts de formule.
 *
 * Pur : memes lignes, meme instant, memes octets.
 */
export function csvCautionnements(
  lignes: Cautionnement[],
  langue: Langue,
  maintenant = new Date(),
): string {
  const t = choisir(langue, tFr, tEn)
  const generation = maintenant.toISOString()
  const corps = lignes.map((c) => {
    const resiliation = c.evenements.find((e) => e.nature === 'resiliation')
    const finBail = c.evenements.find((e) => e.nature === 'fin_bail')
    const conge = c.evenements.find((e) => e.nature === 'conge')
    const remplacement = c.evenements.find((e) => e.nature === 'remplacement')
    const r = c.registre
    return [
      c.id,
      r?.locataire ?? '',
      r?.logement ?? c.bien ?? '',
      c.garant ?? '',
      r ? (r.solidaire ? t.ligne.solidaire : t.ligne.simple) : '',
      r ? t.ligne.couvre[r.couvre] : '',
      r?.plafond_cents ? euros(r.plafond_cents) : '',
      c.duree === 'determinee'
        ? t.export.dureeDeterminee
        : c.duree === 'indeterminee'
          ? t.export.dureeIndeterminee
          : t.export.dureeInconnue,
      c.jusquAu ?? '',
      c.etat === 'termine'
        ? t.etats.termine
        : c.etat === 'fin_proche'
          ? t.filtres.fin_proche
          : t.etats.en_cours,
      c.finLe ?? '',
      c.motif ? t.motifs[c.motif] : '',
      resiliation?.recu_le ?? '',
      resiliation?.effet_le ?? '',
      finBail?.effet_le ?? '',
      conge?.effet_le ?? '',
      remplacement?.effet_le ?? '',
      utc(c.archiveLe),
      utc(c.conserverJusquAu),
      t.export.origine[r?.source ?? 'aucune'],
      c.environnement,
      generation,
    ]
  })
  const csv =
    '\ufeff' +
    [[...t.export.colonnes], ...corps]
      .map((ligne) => ligne.map((cellule) => celluleCSV(cellule, langue)).join(';'))
      .join('\r\n') +
    '\r\n'
  if (new TextEncoder().encode(csv).byteLength > TAILLE_EXPORT_MAX) throw new ExportTropGrand()
  return csv
}
