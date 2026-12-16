import 'server-only'
import { contexteAgence } from '@/lib/agences/contexte'
import { capaciteDepuisCookies, clientPorteurDeLien } from '@/lib/acces/session'
import { dossierActe } from './parcours-types'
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

export async function accesActe(id: string, partie: 'agence' | 'garant') {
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
  } else {
    const p = await capaciteDepuisCookies()
    if (!p || p.capacite.partie !== 'garant') throw new Error('Acte indisponible')
    db = clientPorteurDeLien(p.jeton)
    dossier = p.capacite.dossierId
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
  partie: 'agence' | 'garant',
) {
  const headers = ENTETES_PDF
  let cle: Buffer | undefined
  let contenu: Buffer | undefined
  try {
    const type = z.enum(['projet', 'acte', 'preuve']).parse(nature)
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
  partie: 'agence' | 'garant',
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
    const iso = (quand: string | null | undefined) => (quand ? new Date(quand).toISOString() : null)
    const pdf = await genererAttestationBail({
      acte: id,
      modele: d.acte.modele,
      agence,
      caution: `${contexte.prenom} ${contexte.nom}`,
      environnement: d.demande.environnement,
      valide_le: iso(d.acte.valide_le),
      archive_le: iso(d.acte.archive_le),
      // Les declarations de l'agence, scellees avec l'acte depuis l'ADR 0025.
      declarations:
        contexte.version === 2
          ? { ...contexte.validite, declare_le: new Date(contexte.declare_le).toISOString() }
          : null,
      baux: baux.map((b) => ({
        empreinte: b.empreinte,
        taille: b.taille,
        confirme_le: new Date(b.confirme_le).toISOString(),
        ouvert_le: iso(b.ouvert_le),
        ouvertures: b.ouvertures,
      })),
      etablie_le: maintenant.toISOString(),
    })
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
