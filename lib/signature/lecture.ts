import 'server-only'
import { contexteAgence } from '@/lib/agences/contexte'
import { capaciteDepuisCookies, clientPorteurDeLien } from '@/lib/acces/session'
import { clientPorteurActe, jetonAccesActeDepuisCookies } from '@/lib/acces/acte'
import { dossierActe, type ContexteActe, type DossierActe } from './parcours-types'
import type { BailSuivi } from './bail-format'
import { ouvrirContexteActe } from './parcours'
import { ouvrirFichierActe } from './archive-format'
import { stockageActe } from './stockage-actes'
import { fluxArchive } from './flux-archive'
import { bauxDeLActe, lireBailRemis, ouvrirBailEntier } from './bail'
import { genererAttestationBail } from './attestation-bail'
import { z } from 'zod'

/** Un PDF rendu a son lecteur : jamais garde en cache, jamais interprete dans la page. */
const ENTETES_PDF = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "sandbox; default-src 'none'",
  'Referrer-Policy': 'no-referrer',
}

/**
 * Qui lit l'acte : l'agence, le garant sous le lien de son dossier, ou le
 * garant sous un acces durable (0108), quand le dossier n'existe plus.
 */
export type LecteurActe = 'agence' | 'garant' | 'acces'

export async function accesActe(id: string, partie: LecteurActe) {
  z.uuid().parse(id)
  let db
  let dossier: string | undefined
  let agence: string | undefined
  if (partie === 'agence') {
    const c = await contexteAgence()
    if (c.etat !== 'rattache' || c.agence.statut !== 'verifiee')
      throw new Error('Acte indisponible')
    db = c.supabase
    agence = c.agence.nom
  } else if (partie === 'garant') {
    const p = await capaciteDepuisCookies()
    if (!p || p.capacite.partie !== 'garant') throw new Error('Acte indisponible')
    db = clientPorteurDeLien(p.jeton)
    dossier = p.capacite.dossierId
  } else {
    // La signature est verifiee ici ; que l'acces ouvre encore cet acte,
    // c'est `lire_acte_signature` qui le dit, sous le role `porteur_acte`.
    const jeton = await jetonAccesActeDepuisCookies()
    if (!jeton) throw new Error('Acte indisponible')
    db = clientPorteurActe(jeton)
  }
  const r = await db.rpc('lire_acte_signature', { le_id: id })
  if (r.error) throw new Error('Acte indisponible')
  const d = dossierActe.parse(r.data)
  if (d.acte.id !== id) throw new Error('Acte indisponible')
  return {
    db,
    d,
    dossier,
    agence,
    operationEnCours: Date.parse(d.acte.operation_jusqu_au ?? '') > Date.now(),
  }
}

export async function telechargerActe(
  requete: Request,
  id: string,
  nature: string,
  partie: LecteurActe,
) {
  const headers = ENTETES_PDF
  let cle: Buffer | undefined
  let contenu: Buffer | undefined
  try {
    const type = z.enum(['projet', 'acte', 'preuve']).parse(nature)
    // L'acces durable rend l'acte signe et sa preuve, pas le projet.
    if (partie === 'acces' && type === 'projet') throw new Error()
    const { db, d } = await accesActe(id, partie)
    if (type !== 'projet' && d.acte.etape !== 'archive') throw new Error()
    const f = d.fichiers.find((f) => f.nature === type && f.confirme)
    if (!f) throw new Error()
    const signal = AbortSignal.any([requete.signal, AbortSignal.timeout(45000)])
    cle = ouvrirContexteActe(d).cle
    const pdf = ouvrirFichierActe(await (await stockageActe(f, signal)).lire(), cle, f)
    contenu = pdf
    signal.throwIfAborted()
    const j = await db.rpc('journaliser_lecture_acte', { le_id: id })
    if (j.error || j.data !== true) {
      pdf.fill(0)
      throw new Error()
    }
    signal.throwIfAborted()
    // La verification GCM et la derniere autorisation precedent le premier octet.
    // Le flux conserve l'original signe et evite la limite des reponses bufferisees.
    const flux = fluxArchive(pdf, signal)
    return new Response(flux, {
      headers: {
        ...headers,
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="cloison-${type}.pdf"`,
      },
    })
  } catch {
    contenu?.fill(0)
    return new Response(null, { status: 404, headers })
  } finally {
    cle?.fill(0)
  }
}

/**
 * Rend un bail remis (migration 0107), a l'agence ou au garant de l'acte.
 *
 * Tous les morceaux sont relus, authentifies a leur place, et l'empreinte du
 * fichier entier est comparee a celle de la remise avant le premier octet.
 * L'ouverture est journalisee juste avant : sous le lien du garant, c'est le
 * fait que l'attestation de remise rapporte. Sans journal, pas de fichier.
 */
export async function telechargerBail(
  requete: Request,
  id: string,
  bail: string,
  partie: LecteurActe,
) {
  const headers = ENTETES_PDF
  let cle: Buffer | undefined
  let contenu: Buffer | undefined
  try {
    z.uuid().parse(bail)
    const { db, d } = await accesActe(id, partie)
    const lu = await lireBailRemis(db, bail)
    if (lu.bail.acte_id !== id || !lu.bail.confirme_le) throw new Error()
    const signal = AbortSignal.any([requete.signal, AbortSignal.timeout(45000)])
    cle = ouvrirContexteActe(d).cle
    const pdf = await ouvrirBailEntier(lu, cle, signal)
    contenu = pdf
    signal.throwIfAborted()
    const j = await db.rpc('journaliser_ouverture_bail', { le_bail: bail })
    if (j.error || j.data !== true) throw new Error()
    signal.throwIfAborted()
    return new Response(fluxArchive(pdf, signal), {
      headers: {
        ...headers,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="cloison-bail.pdf"',
      },
    })
  } catch {
    contenu?.fill(0)
    return new Response(null, { status: 404, headers })
  } finally {
    cle?.fill(0)
  }
}

/**
 * L'attestation de remise du bail d'un acte, telle que ses faits la donnent.
 * Elle sert seule, et dans le dossier de mise en jeu (0111).
 */
export function attestationBailDe(
  d: DossierActe,
  contexte: ContexteActe,
  agence: string,
  baux: BailSuivi[],
  maintenant: Date,
): Promise<Uint8Array> {
  const iso = (quand: string | null | undefined) => (quand ? new Date(quand).toISOString() : null)
  return genererAttestationBail({
    acte: d.acte.id,
    modele: d.acte.modele,
    agence,
    caution: `${contexte.prenom} ${contexte.nom}`,
    environnement: d.demande.environnement,
    valide_le: iso(d.acte.valide_le),
    archive_le: iso(d.acte.archive_le),
    // Les declarations de l'agence, scellees avec l'acte depuis l'ADR 0025.
    declarations:
      contexte.version === 1
        ? null
        : { ...contexte.validite, declare_le: new Date(contexte.declare_le).toISOString() },
    baux: baux.map((b) => ({
      empreinte: b.empreinte,
      taille: b.taille,
      confirme_le: new Date(b.confirme_le).toISOString(),
      ouvert_le: iso(b.ouvert_le),
      ouvertures: b.ouvertures,
    })),
    etablie_le: maintenant.toISOString(),
  })
}

/**
 * L'attestation de remise du bail, pour l'agence de l'acte.
 *
 * Elle ne rend rien que le suivi de l'acte n'affiche deja : les faits viennent
 * de `baux_de_l_acte`, que la base ne rend qu'a qui lit l'acte. Sans bail
 * remis, il n'y a rien a attester.
 */
export async function telechargerAttestationBail(id: string, maintenant = new Date()) {
  const headers = ENTETES_PDF
  try {
    const { db, d, agence } = await accesActe(id, 'agence')
    const baux = await bauxDeLActe(db, id)
    if (!agence || !baux?.length) throw new Error()
    const { cle, contexte } = ouvrirContexteActe(d)
    cle.fill(0)
    const pdf = await attestationBailDe(d, contexte, agence, baux, maintenant)
    return new Response(Buffer.from(pdf), {
      headers: {
        ...headers,
        'Content-Type': 'application/pdf',
        'Content-Disposition': 'attachment; filename="cloison-attestation-bail.pdf"',
      },
    })
  } catch {
    return new Response(null, { status: 404, headers })
  }
}
