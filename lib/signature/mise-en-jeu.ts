import 'server-only'
import { z } from 'zod'

import { lireCautionnement } from '@/lib/agences/cautionnements'
import { composerZip, type FichierZip } from './archive-zip'
import { empreintePdf, ouvrirFichierActe } from './archive-format'
import { bauxDeLActe } from './bail'
import { faitJournal, genererBordereau } from './bordereau-mise-en-jeu'
import { fluxArchive } from './flux-archive'
import { accesActe, attestationBailDe } from './lecture'
import { ouvrirContexteActe } from './parcours'
import { stockageActe } from './stockage-actes'

const ENTETES = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
}

/** Les fichiers originaux de l'archive, dans l'ordre ou le bordereau les presente. */
const ORIGINAUX = [
  { nature: 'acte', nom: 'acte-signe.pdf', titre: 'Acte de cautionnement signé' },
  { nature: 'preuve', nom: 'preuve-de-signature.pdf', titre: 'Preuve de signature' },
] as const

/**
 * Le dossier de mise en jeu d'un cautionnement (migration 0111), pour
 * l'agence de l'acte : une archive ZIP avec l'acte signe, sa preuve de
 * signature, l'attestation de remise du bail quand Cloison en a remis un, et
 * un bordereau qui les decrit.
 *
 * Les fichiers signes y entrent tels quels : les reunir en un seul PDF les
 * modifierait, et une signature ne survit pas a cela. L'export est note au
 * journal de l'acte avant le premier octet, une fois tout le reste pret ; le
 * bordereau, ecrit ensuite, rapporte donc sa propre ligne, tant que le
 * journal tient dans les trois cents faits qu'il rapporte.
 */
export async function telechargerMiseEnJeu(requete: Request, id: string, maintenant = new Date()) {
  const headers = ENTETES
  const tampons: Buffer[] = []
  let cle: Buffer | undefined
  try {
    const { db, d, agence } = await accesActe(id, 'agence')
    if (!agence || d.acte.etape !== 'archive' || !d.acte.archive_le) throw new Error()
    const signal = AbortSignal.any([requete.signal, AbortSignal.timeout(45000)])
    const ouvert = ouvrirContexteActe(d)
    cle = ouvert.cle
    const contexte = ouvert.contexte
    const c = await lireCautionnement(db, id, contexte)
    if (!c) throw new Error()

    const fichiers: (FichierZip & { titre: string })[] = []
    for (const original of ORIGINAUX) {
      const f = d.fichiers.find((x) => x.nature === original.nature && x.confirme)
      if (!f) throw new Error()
      // Le dechiffrement authentifie le fichier et compare son empreinte a celle de l'archive.
      const pdf = ouvrirFichierActe(await (await stockageActe(f, signal)).lire(), cle, f)
      tampons.push(pdf)
      fichiers.push({ nom: original.nom, titre: original.titre, contenu: pdf })
      signal.throwIfAborted()
    }
    // Un suivi illisible n'est pas une absence de bail : sans lui, le dossier
    // sortirait sans son attestation, et le bordereau laisserait croire qu'aucun
    // bail n'a ete remis.
    const baux = await bauxDeLActe(db, id)
    if (!baux) throw new Error()
    if (baux.length)
      fichiers.push({
        nom: 'attestation-remise-du-bail.pdf',
        titre: 'Attestation de remise du bail à la caution',
        contenu: await attestationBailDe(d, contexte, agence, baux, maintenant),
      })
    signal.throwIfAborted()

    // Tout est pret : l'export se note, puis le journal se lit avec sa ligne.
    const note = await db.rpc('journaliser_mise_en_jeu', { le_id: id })
    if (note.error || note.data !== true) throw new Error()
    const lu = await db.rpc('journal_de_l_acte', { le_id: id })
    if (lu.error) throw new Error()
    // Le bordereau borne lui-meme le journal aux trois cents faits qu'il rapporte.
    const journal = z
      .array(faitJournal.extend({ quand: z.string().min(10).max(40) }))
      .parse(lu.data)
    const bordereau = await genererBordereau({
      acte: id,
      modele: d.acte.modele,
      agence,
      caution: `${contexte.prenom} ${contexte.nom}`,
      environnement: d.demande.environnement,
      archive_le: new Date(d.acte.archive_le).toISOString(),
      conserver_jusqu_au: new Date(d.acte.conserver_jusqu_au).toISOString(),
      registre: c.registre
        ? {
            source: c.registre.source,
            locataire: c.registre.locataire,
            logement: c.registre.logement,
            solidaire: c.registre.solidaire,
            couvre: c.registre.couvre,
            plafond_cents: c.registre.plafond_cents,
          }
        : null,
      duree: c.duree,
      jusqu_au: c.jusquAu,
      selon: c.selon,
      evenements: c.evenements.map((e) => ({
        nature: e.nature,
        effet_le: e.effet_le,
        recu_le: e.recu_le,
      })),
      pieces: fichiers.map((f) => ({
        nom: f.nom,
        titre: f.titre,
        taille: f.contenu.byteLength,
        empreinte: empreintePdf(f.contenu),
      })),
      journal: journal.map((j) => ({ ...j, quand: new Date(j.quand).toISOString() })),
      etabli_le: maintenant.toISOString(),
    })
    signal.throwIfAborted()
    const zip = composerZip(
      [
        { nom: 'bordereau.pdf', contenu: bordereau },
        ...fichiers.map(({ nom, contenu }) => ({ nom, contenu })),
      ],
      maintenant,
    )
    // Le flux prend possession de l'archive et l'efface une fois transmise.
    return new Response(fluxArchive(zip, signal), {
      headers: {
        ...headers,
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="cloison-mise-en-jeu-${id.slice(0, 8)}.zip"`,
      },
    })
  } catch {
    return new Response(null, { status: 404, headers })
  } finally {
    cle?.fill(0)
    for (const tampon of tampons) tampon.fill(0)
  }
}
