'use server'
import { verifierProjetActe } from './validation-projet'
import { PAGES_ACTE_MAX, type PositionSignature } from './position'
import { projetDepuisDossier } from '@/lib/acte/projet'
import { MODELE_CAUTIONNEMENT } from '@/lib/acte/modele-cautionnement'
import { interdictionCautionnement, lireDeclarations } from '@/lib/acte/validite'
import { acte as acteFr } from '@/lib/content/acte'
import { randomBytes, randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { contexteAgence } from '@/lib/agences/contexte'
import { capaciteDepuisCookies, clientPorteurDeLien } from '@/lib/acces/session'
import { clientServeur } from '@/lib/acces/serveur'
import { formulaireDuDossier } from '@/lib/acces/formulaire'
import { sceller } from '@/lib/coffre/enveloppe'
import { scellerMaitresse } from '@/lib/coffre/rotation-maitresse'
import { signature as signatureFr } from '@/lib/content/signature'
import { echeanceActe } from './echeance'
import { configurationParcours } from './configuration-parcours'
import { empreintePdf } from './archive-format'
import { archiverFichier, ouvrirContexteActe } from './parcours'
import { bauxDeLActe } from './bail'
import { CHOIX_BAIL } from './bail-limites'
import { prevenirGarant } from '@/lib/courriels/actes'
import { contexteActe, dossierActe, type RegistreActe } from './parcours-types'
import { surUneLigne } from '@/lib/validation/ligne'
import { acte as acteEn } from '@/lib/content/en/acte'
import { signature as signatureEn } from '@/lib/content/en/signature'
import { choisir } from '@/lib/i18n'
import { langueEspace } from '@/lib/langue-espace'
export type EtatActe = { message: string; id?: string }
const bytea = (b: Buffer) => `\\x${b.toString('hex')}`
const base = z.object({
  dossier: z.uuid(),
  telephone: z.string().regex(/^\+[1-9]\d{7,14}$/),
  accord: z.literal('on'),
})
const saisie = base.extend({
  page: z.coerce.number().int().min(1).max(PAGES_ACTE_MAX),
  x: z.coerce.number().int().min(0).max(10000),
  y: z.coerce.number().int().min(0).max(10000),
})
// Pour un PDF de l'agence, Cloison ne lit pas l'acte : le locataire et le
// logement que le registre montrera (0111) viennent de cette saisie.
const ligne = (min: number, max: number) =>
  z.string().max(2000).transform(surUneLigne).pipe(z.string().min(min).max(max))
const pourRegistre = z.object({
  registre_locataire: ligne(2, 240),
  registre_logement: ligne(5, 400),
})
// L'engagement tel que le dossier l'enonce : il n'est pas devine s'il manque.
const engagementDossier = z.object({
  solidaire: z.boolean(),
  couvre: z.enum(['loyer', 'loyer_charges']),
  montant_max_cents: z.coerce.number().int().positive().nullable(),
  jusqu_au: z.iso.date().nullable(),
})
export async function preparerActe(_etat: EtatActe, form: FormData): Promise<EtatActe> {
  const langue = await langueEspace()
  const signature = choisir(langue, signatureFr, signatureEn)
  const acte = choisir(langue, acteFr, acteEn)

  let cle: Buffer | undefined
  let reserve: string | undefined
  try {
    const config = configurationParcours()
    if (!config) return { message: signature.indisponible }
    // La loi interdit certains cautionnements : l'acte n'est pas prepare quand
    // les declarations de l'agence en decrivent un (lib/acte/validite.ts).
    const validite = lireDeclarations(form)
    if (!validite) return { message: signature.validite.incomplete }
    const interdit = interdictionCautionnement(validite)
    if (interdit) return { message: signature.validite.refus[interdit] }
    // L'agence dit si elle joint le bail avant la validation du garant (0107).
    const bail = z.enum(CHOIX_BAIL).safeParse(form.get('bail'))
    if (!bail.success) return { message: signature.bail.choix.manquant }
    const bailAttendu = bail.data === 'maintenant'
    // Le projet vient soit du PDF de l'agence, soit du modele Cloison redige depuis le dossier.
    const modele = form.get('source') === 'modele'
    const champs = Object.fromEntries(form)
    const p = modele ? base.parse(champs) : saisie.parse(champs)
    const declare = modele ? null : pourRegistre.safeParse(champs)
    if (declare && !declare.success) return { message: signature.registre.incomplet }
    const saisieRegistre = declare?.success ? declare.data : null
    const fichier = form.get('pdf')
    if (
      !modele &&
      (!(fichier instanceof File) || fichier.size < 8 || fichier.size > 4 * 1024 * 1024)
    )
      throw new Error()
    const utilisateur = await contexteAgence()
    if (utilisateur.etat !== 'rattache' || utilisateur.agence.statut !== 'verifiee')
      throw new Error()
    const { supabase } = utilisateur
    const [{ data: d, error: de }, { data: e, error: ee }] = await Promise.all([
      supabase
        .from('dossiers')
        .select('id,reference,email_garant,statut,expire_le,demonstration')
        .eq('id', p.dossier)
        .maybeSingle(),
      supabase
        .from('engagements')
        .select(
          'nom,prenom,mention,mention_saisie_le,version_conditions,solidaire,couvre,montant_max_cents,jusqu_au',
        )
        .eq('dossier_id', p.dossier)
        .maybeSingle(),
    ])
    if (
      de ||
      ee ||
      !d ||
      !e ||
      !e.mention ||
      !e.mention_saisie_le ||
      d.statut !== 'transmis' ||
      d.demonstration
    )
      throw new Error()
    let pdf: Buffer
    let position: PositionSignature
    // La duree que l'acte enonce n'est connue que pour le modele Cloison.
    let engagement: { jusqu_au: string | null } | null = null
    let registre: RegistreActe
    if (modele) {
      const projet = await projetDepuisDossier(supabase, p.dossier, form, utilisateur.agence.nom)
      if (!projet.ok) return { message: acte.refus[projet.motif] ?? signature.erreur }
      pdf = Buffer.from(projet.pdf)
      position = projet.signature
      engagement = { jusqu_au: projet.jusquAu }
      registre = projet.registre
    } else {
      const s = saisie.parse(champs)
      pdf = Buffer.from(await (fichier as File).arrayBuffer())
      position = { page: s.page, x: s.x, y: s.y }
      if (!saisieRegistre) throw new Error()
      // L'engagement tel que le dossier l'enonce : Cloison n'a pas lu ce PDF.
      const enonce = engagementDossier.parse(e)
      registre = {
        source: 'saisie',
        locataire: saisieRegistre.registre_locataire,
        logement: saisieRegistre.registre_logement,
        solidaire: enonce.solidaire,
        couvre: enonce.couvre,
        plafond_cents: enonce.montant_max_cents,
        jusqu_au: enonce.jusqu_au,
      }
    }
    try {
      await verifierProjetActe(pdf, position)
    } catch {
      return { message: signature.pdfInvalide }
    }
    const id = randomUUID()
    const contexte = contexteActe.parse({
      version: 4,
      id,
      dossier: p.dossier,
      prenom: e.prenom,
      nom: e.nom,
      email: d.email_garant,
      telephone: p.telephone,
      ...position,
      validite,
      declare_le: new Date().toISOString(),
      engagement,
      registre,
    })
    cle = randomBytes(32)
    const expiration = echeanceActe(d.expire_le)
    const r = await supabase.rpc('preparer_acte_signature', {
      le_id: id,
      le_dossier: p.dossier,
      le_mode: config.mode,
      le_modele: modele ? MODELE_CAUTIONNEMENT : config.modele,
      la_version: e.version_conditions,
      empreinte: empreintePdf(pdf),
      cle: bytea(scellerMaitresse(cle)),
      contexte: bytea(sceller(Buffer.from(JSON.stringify(contexte)), cle)),
      expiration: expiration.toISOString(),
      conservation: new Date(Date.now() + config.jours * 86400000).toISOString(),
    })
    if (r.error || r.data !== id) throw new Error()
    reserve = id
    // L'annonce precede le depot du projet : le garant ne voit jamais un acte
    // a valider dont le bail annonce ne serait pas encore attendu. Un bail
    // remis plus tard se note aussi, sans rien conditionner : avant la 0107,
    // la fonction manque et l'acte se prepare quand meme.
    const annonce = await supabase.rpc('annoncer_bail_acte', { le_id: id, attendu: bailAttendu })
    const annonceNotee = !annonce.error && annonce.data === true
    const signal = AbortSignal.timeout(25000)
    const serveur = await clientServeur(signal)
    await archiverFichier(serveur, id, 'projet', pdf, cle, signal)
    // Sans bail a attendre, le garant apprend tout de suite que le projet est
    // pret. Sinon, c'est le courriel de remise du bail qui le lui dira.
    if (!bailAttendu || !annonceNotee)
      await prevenirGarant(
        serveur,
        {
          acte: id,
          dossier: p.dossier,
          email: contexte.email,
          nature: 'pret',
          ...(typeof d.reference === 'string' ? { reference: d.reference } : {}),
        },
        signal,
      )
    revalidatePath(`/espace/dossiers/${p.dossier}`)
    return {
      message: !bailAttendu
        ? signature.succes
        : annonceNotee
          ? signature.bail.choix.succes
          : signature.bail.choix.nonAnnonce,
      id,
    }
  } catch {
    return { message: signature.erreur, id: reserve }
  } finally {
    cle?.fill(0)
  }
}
export async function validerActe(_etat: EtatActe, form: FormData): Promise<EtatActe> {
  const langue = await langueEspace()
  const signature = choisir(langue, signatureFr, signatureEn)

  try {
    if (!configurationParcours()) return { message: signature.indisponible }
    const id = z.uuid().parse(form.get('acte'))
    const decision = z.enum(['accepter', 'refuser']).parse(form.get('decision'))
    if (decision === 'accepter' && form.get('accord') !== 'on') throw new Error()
    const porteur = await capaciteDepuisCookies()
    if (
      !porteur ||
      porteur.capacite.partie !== 'garant' ||
      !formulaireDuDossier(form, porteur.capacite.dossierId)
    )
      throw new Error()
    const db = clientPorteurDeLien(porteur.jeton)
    const lecture = await db.rpc('lire_acte_signature', { le_id: id })
    if (lecture.error) throw new Error()
    const d = dossierActe.parse(lecture.data)
    if (d.acte.id !== id || form.get('empreinte') !== d.demande.empreinte_acte) throw new Error()
    if (decision === 'accepter') {
      // La base refuse deja de valider sans le bail (0107) : ces lectures ne
      // servent qu'a dire pourquoi au garant.
      const baux = await bauxDeLActe(db, id)
      if (baux?.some((b) => !b.ouvert_le)) return { message: signature.bail.aOuvrir }
      if (baux?.length === 0 && d.acte.bail_attendu)
        return { message: signature.bail.attenduGarant }
    }
    const r = await db.rpc('valider_acte_signature', {
      le_id: id,
      empreinte: d.demande.empreinte_acte,
      accepter: decision === 'accepter',
    })
    if (r.error || r.data !== true) throw new Error()
    revalidatePath('/garant')
    revalidatePath(`/garant/actes/${id}`)
    return { message: decision === 'accepter' ? signature.valide : signature.refuse }
  } catch {
    return { message: signature.erreur }
  }
}

export async function reprendreDepotActe(_etat: EtatActe, form: FormData): Promise<EtatActe> {
  const langue = await langueEspace()
  const signature = choisir(langue, signatureFr, signatureEn)

  let cle: Buffer | undefined
  try {
    if (!configurationParcours()) throw new Error()
    const id = z.uuid().parse(form.get('acte'))
    const c = await contexteAgence()
    if (c.etat !== 'rattache' || c.agence.statut !== 'verifiee') throw new Error()
    const lecture = await c.supabase.rpc('lire_acte_signature', { le_id: id })
    if (lecture.error) throw new Error()
    const d = dossierActe.parse(lecture.data)
    if (d.acte.id !== id || d.acte.etape !== 'preparation') throw new Error()
    const fichier = form.get('pdf')
    if (!(fichier instanceof File) || fichier.size < 8 || fichier.size > 4 * 1024 * 1024)
      throw new Error()
    const pdf = Buffer.from(await fichier.arrayBuffer())
    if (empreintePdf(pdf) !== d.demande.empreinte_acte) throw new Error()
    const ouvert = ouvrirContexteActe(d)
    cle = ouvert.cle
    await verifierProjetActe(pdf, ouvert.contexte)
    const signal = AbortSignal.timeout(25000)
    const serveur = await clientServeur(signal)
    await archiverFichier(serveur, id, 'projet', pdf, cle, signal)
    // Le projet n'est pret qu'ici, et le garant l'apprend. Seule exception :
    // le bail annonce n'est pas encore la, et c'est l'avis de sa remise qui le
    // previendra. Si le bail est deja remis, ou dans le doute, l'avis part.
    const bailEnAttente =
      d.acte.bail_attendu === true && (await bauxDeLActe(c.supabase, id))?.length === 0
    if (!bailEnAttente)
      await prevenirGarant(
        serveur,
        {
          acte: id,
          dossier: ouvert.contexte.dossier,
          email: ouvert.contexte.email,
          nature: 'pret',
        },
        signal,
      )
    revalidatePath(`/espace/actes/${id}`)
    return { message: signature.succes, id }
  } catch {
    return { message: signature.erreur }
  } finally {
    cle?.fill(0)
  }
}
