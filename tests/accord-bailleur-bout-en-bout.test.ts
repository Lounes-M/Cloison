import { randomBytes, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'

// L'accord du bailleur par lien (migration 0117), de bout en bout : le code de
// l'application, tel qu'il est, joue contre la base, telle que les migrations
// la font. Seuls le reseau et la requete HTTP sont remplaces : chaque client
// execute ses fonctions dans la base d'essai, sous le role que son jeton
// ferait endosser. C'est ici que se verifie ce que les doublures ne peuvent
// pas dire : que les schemas stricts de l'application lisent bien ce que la
// base rend.
const h = vi.hoisted(() => ({
  contexte: vi.fn(),
  serveur: vi.fn(),
  distribuer: vi.fn(),
  revalider: vi.fn(),
  cookies: new Map<string, string>(),
}))
vi.mock('@/lib/agences/contexte', () => ({ contexteAgence: h.contexte }))
vi.mock('@/lib/acces/serveur', () => ({ clientServeur: h.serveur }))
vi.mock('@/lib/courriels/file', () => ({ distribuerCourriels: h.distribuer }))
vi.mock('@/lib/env', () => ({ env: { emailExpediteur: 'Cloison <source@example.invalid>' } }))
vi.mock('next/cache', () => ({ revalidatePath: h.revalider }))
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (nom: string) => (h.cookies.has(nom) ? { value: h.cookies.get(nom) } : undefined),
  }),
}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECTION:${url}`)
  },
}))

import { GET as porte } from '@/app/(porteur)/bailleur/lien/[jeton]/route'
import { lireAccordsBailleur } from '@/lib/agences/accords-bailleur'
import { envoyerLienBailleur, retirerLienBailleur } from '@/lib/agences/action-accord-bailleur'
import { accordDeLaPage, lireAccordBailleur } from '@/lib/bailleur/accord'
import { afficherSyntheseBailleur, repondreAuDossier } from '@/lib/bailleur/action-accord'
import { empreinteAdresse, masquerAdresse } from '@/lib/bailleur/adresse'
import { empreinteJeton } from '@/lib/bailleur/jeton'
import { ouvrirMaitresse } from '@/lib/coffre/rotation-maitresse'
import { accordBailleur as fr } from '@/lib/content/accord-bailleur'
import { identifiantDuCourrielBailleur } from '@/lib/courriels/accord-bailleur'
import { ligneAccesGarant } from '@/lib/journal/ligne-garant'
import type { SupabaseClient } from '@supabase/supabase-js'

import { baseDEssai, devenir, redevenirProprietaire, reserverObjetDEssai } from './base'

let db: PGlite, agence: string, membre: string, dossier: string

const LOCATAIRE = 'locataire@example.invalid'
const GARANT = 'garant@example.invalid'
const BAILLEUR = 'pierre.martin@bailleur.invalid'
const AGENT = 'membre@lilas.invalid'

/**
 * Un client qui execute les fonctions dans la base d'essai, sous un role
 * donne, avec des arguments nommes comme PostgREST les passe. Une fonction
 * qui leve rend une erreur, comme l'API, sans casser la transaction du test.
 */
function client(role: 'authenticated' | 'serveur', sub?: string) {
  const appels: string[] = []
  const rpc = async (nom: string, args: Record<string, unknown> = {}) => {
    appels.push(nom)
    const noms = Object.keys(args)
    await devenir(db, role, sub)
    await db.exec('savepoint appel')
    try {
      const { rows } = await db.query<{ r: unknown }>(
        `select public.${nom}(${noms.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`,
        Object.values(args),
      )
      await db.exec('release savepoint appel')
      return { data: rows[0]?.r ?? null, error: null }
    } catch (erreur) {
      await db.exec('rollback to savepoint appel')
      return { data: null, error: { message: String(erreur) } }
    } finally {
      await redevenirProprietaire(db)
    }
  }
  return { rpc, appels }
}

const form = (v: Record<string, string>) => {
  const f = new FormData()
  for (const [k, x] of Object.entries(v)) f.set(k, x)
  return f
}

async function utilisateur(email: string) {
  const id = randomUUID()
  await db.query('insert into auth.users(id,email,email_confirmed_at) values($1,$2,now())', [
    id,
    email,
  ])
  return id
}

async function piece(type: string, documents: number, examen: string | null) {
  const id = randomUUID()
  await reserverObjetDEssai(db, dossier, `${dossier}/${id}`)
  await db.query(
    "insert into pieces(id,dossier_id,type,chemin,taille_octets,type_reel,nombre_documents) values($1,$2,$3,$4,100,'application/pdf',$5)",
    [id, dossier, type, `${dossier}/${id}`, documents],
  )
  if (examen)
    await db.query(
      'insert into examens_documentaires(dossier_id,piece_id,etat,acteur_id) values($1,$2,$3,$4)',
      [dossier, id, examen, membre],
    )
  await db.query("update dossiers set statut='complet' where id=$1", [dossier])
}

/** Le courriel mis en file pour un lien, ouvert avec la cle maitresse. */
async function courrielDe(accord: string) {
  const { rows } = await db.query<{ contenu: string | null; annule_le: string | null }>(
    'select contenu, annule_le from courriels_sortants where id=$1',
    [identifiantDuCourrielBailleur(accord)],
  )
  const ligne = rows[0]
  if (!ligne?.contenu) return { ...ligne, clair: null }
  const clair = JSON.parse(
    ouvrirMaitresse(Buffer.from(ligne.contenu, 'base64')).toString('utf8'),
  ) as { to: string[]; replyTo: string; subject: string; text: string }
  return { ...ligne, clair }
}

/** L'agence envoie un lien par son formulaire ; le jeton se lit dans le courriel, comme le bailleur. */
async function envoyerParLeFormulaire(adresse = BAILLEUR, langue = 'fr') {
  const etat = await envoyerLienBailleur({ statut: 'inactif' }, form({ dossier, adresse, langue }))
  expect(etat).toEqual({ statut: 'envoye', adresse })
  const { rows } = await db.query<{ id: string }>(
    "select id from accords_bailleur where dossier_id=$1 and etat='envoye' order by envoye_le desc limit 1",
    [dossier],
  )
  const accord = rows[0]!.id
  const { clair } = await courrielDe(accord)
  const jeton = /\/bailleur\/lien\/([A-Za-z0-9_-]{43})/.exec(clair!.text)![1]!
  return { accord, jeton, courriel: clair! }
}

beforeAll(async () => {
  db = await baseDEssai()
})
afterAll(async () => {
  await db.close()
})
beforeEach(async () => {
  vi.stubEnv('CLE_MAITRESSE', randomBytes(32).toString('base64'))
  vi.stubEnv('CLE_MAITRESSE_ACTIVE', '')
  vi.stubEnv('CLES_MAITRESSES_LECTURE', '')
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://cloison.test')
  h.cookies.clear()
  await db.exec('begin')
  agence = randomUUID()
  await db.query(
    `insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le,activation_demandee_le,seuil_ratio)
     values($1,'Agence des Lilas','lilas.invalid','123456789','CPI recette','verifiee',now(),now(),3)`,
    [agence],
  )
  membre = await utilisateur(AGENT)
  await db.query(
    "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
    [agence, membre],
  )
  const logement = randomUUID()
  await db.query("insert into logements(id,agence_id,libelle) values($1,$2,'T2 rue des Lilas')", [
    logement,
    agence,
  ])
  dossier = randomUUID()
  await db.query(
    `insert into dossiers(id,agence_id,statut,email_locataire,email_garant,locataire_nom,loyer_cents,logement_id)
     values($1,$2,'complet',$3,$4,'Camille Durand',95000,$5)`,
    [dossier, agence, LOCATAIRE, GARANT, logement],
  )
  await db.query(
    `insert into engagements(dossier_id,nom,prenom,couvre,montant_max_cents,jusqu_au,solidaire,revenu_net_mensuel_cents,ratio,calcule_le)
     values($1,'Durand','Dominique','loyer_charges',3420000,'2029-12-31',true,324900,3.42,now())`,
    [dossier],
  )
  await piece('bulletin_paie', 3, 'examine')
  await piece('avis_imposition', 1, 'a_revoir')
  await piece('piece_identite', 1, null)
  await db.query("update dossiers set statut='complet',complet_le=now() where id=$1", [dossier])

  const agent = client('authenticated', membre)
  h.contexte.mockResolvedValue({
    etat: 'rattache',
    email: AGENT,
    utilisateurId: membre,
    agence: {
      id: agence,
      nom: 'Agence des Lilas',
      domaine: 'lilas.invalid',
      adresseIndependante: null,
      statut: 'verifiee',
    },
    supabase: agent,
  })
  h.serveur.mockImplementation(async () => client('serveur'))
  h.distribuer.mockResolvedValue(undefined)
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
  vi.unstubAllEnvs()
  vi.resetAllMocks()
})

describe('du formulaire de l agence a la reponse du bailleur', () => {
  test('le lien part : la base n a ni l adresse ni le jeton, le courriel scelle les porte', async () => {
    const { accord, jeton, courriel } = await envoyerParLeFormulaire()
    const { rows } = await db.query<Record<string, unknown>>(
      'select etat,langue,destinataire,empreinte_jeton,demande_par,courriel_id from accords_bailleur where id=$1',
      [accord],
    )
    expect(rows[0]).toEqual({
      etat: 'envoye',
      langue: 'fr',
      destinataire: masquerAdresse(BAILLEUR),
      empreinte_jeton: empreinteJeton(jeton),
      demande_par: membre,
      courriel_id: identifiantDuCourrielBailleur(accord),
    })
    // Ni l'adresse ni le jeton ne sont lisibles dans la ligne du lien.
    const ligne = JSON.stringify(
      (await db.query('select * from accords_bailleur where id=$1', [accord])).rows[0],
    )
    expect(ligne).not.toContain(BAILLEUR)
    expect(ligne).not.toContain('pierre.martin')
    expect(ligne).not.toContain(jeton)
    // Le courriel, lui, part au bailleur, et ses reponses reviennent au collaborateur.
    expect(courriel.to).toEqual([BAILLEUR])
    expect(courriel.replyTo).toBe(AGENT)
    expect(courriel.subject).toBe(fr.courriel.sujet('Agence des Lilas'))
    expect(courriel.text).toContain('pour le logement « T2 rue des Lilas »')
    // Rien du candidat dans le courriel.
    for (const interdit of ['Camille', 'Dominique', 'Durand', '950', '3,42'])
      expect(courriel.text, interdit).not.toContain(interdit)
    expect(h.distribuer).toHaveBeenCalledTimes(1)
  })

  test('la reservation se fait sous l identite du collaborateur, l emission sous celle du serveur', async () => {
    const agent = client('authenticated', membre)
    const serveur = client('serveur')
    h.contexte.mockResolvedValue({
      etat: 'rattache',
      email: AGENT,
      agence: { domaine: 'lilas.invalid', adresseIndependante: null },
      supabase: agent,
    })
    h.serveur.mockResolvedValue(serveur)
    await envoyerParLeFormulaire()
    expect(agent.appels).toEqual(['demander_accord_bailleur'])
    expect(serveur.appels).toEqual(['emettre_accord_bailleur'])
    // Le collaborateur, lui, ne peut pas emettre : la base le lui refuse.
    const essai = await agent.rpc('emettre_accord_bailleur', {
      l_accord: randomUUID(),
      l_empreinte: 'a'.repeat(64),
      le_destinataire: 'p***@bailleur.invalid',
      l_adresse: 'b'.repeat(64),
      identifiant: randomUUID(),
      chiffre: 'c2NlbGxl',
    })
    expect(essai.error?.message).toMatch(/permission denied/)
  })

  test('l adresse du locataire ou du garant est refusee par la base, et rien ne part', async () => {
    for (const adresse of [LOCATAIRE, GARANT, ` ${GARANT.toUpperCase()} `]) {
      const etat = await envoyerLienBailleur(
        { statut: 'inactif' },
        form({ dossier, adresse, langue: 'fr' }),
      )
      expect(etat, adresse).toMatchObject({
        statut: 'erreur',
        message: fr.agence.erreurs.interdite,
        champ: 'adresse',
      })
    }
    const { rows } = await db.query<{ n: number }>(
      "select count(*)::int n from accords_bailleur where dossier_id=$1 and etat='envoye'",
      [dossier],
    )
    expect(rows[0]!.n).toBe(0)
    expect((await db.query('select 1 from courriels_sortants')).rows).toHaveLength(0)
    expect(h.distribuer).not.toHaveBeenCalled()
    // L'empreinte que le serveur calcule est bien celle que la base compare.
    const { rows: sql } = await db.query<{ e: string }>('select public.empreinte_adresse($1) e', [
      ` ${GARANT.toUpperCase()} `,
    ])
    expect(sql[0]!.e).toBe(empreinteAdresse(GARANT))
  })

  test('la porte du lien lit ce que la base rend, et ne montre rien du candidat', async () => {
    const { accord, jeton } = await envoyerParLeFormulaire()
    const reponse = await porte(new NextRequest(`https://cloison.test/bailleur/lien/${jeton}`), {
      params: Promise.resolve({ jeton }),
    })
    expect(reponse.headers.get('location')).toBe(`https://cloison.test/bailleur/${accord}`)
    const pose = reponse.headers.getSetCookie().find((c) => c.startsWith('cloison_bailleur='))!
    expect(pose).toContain(`Path=/bailleur/${accord}`)
    // Sept jours de validite, a quelques secondes pres.
    const duree = Number(/Max-Age=(\d+)/.exec(pose)![1])
    expect(duree).toBeGreaterThan(7 * 86400 - 120)
    expect(duree).toBeLessThanOrEqual(7 * 86400)

    const lecture = await lireAccordBailleur(jeton)
    expect(lecture).toMatchObject({
      etat: 'lu',
      accord: {
        id: accord,
        langue: 'fr',
        reference: expect.any(String),
        agence: 'Agence des Lilas',
        logement: 'T2 rue des Lilas',
        consultable: false,
        epuise: false,
        discussion_le: null,
        accepte_le: null,
        synthese: null,
        empreinte: null,
      },
    })
    // Lire la porte n'inscrit rien : ni ouverture, ni ligne d'historique.
    const { rows } = await db.query<{ n: number }>(
      "select count(*)::int n from journal_acces where dossier_id=$1 and action='accord_bailleur_ouvert'",
      [dossier],
    )
    expect(rows[0]!.n).toBe(0)
  })

  test('le geste affiche la synthese, que le schema strict de la page lit en entier', async () => {
    const { accord, jeton } = await envoyerParLeFormulaire()
    h.cookies.set('cloison_bailleur', jeton)
    expect(await afficherSyntheseBailleur({ statut: 'inactif' }, form({ accord }))).toEqual({
      statut: 'inactif',
    })
    expect(h.revalider).toHaveBeenCalledWith(`/bailleur/${accord}`)

    const lecture = await accordDeLaPage(accord)
    if (lecture.etat !== 'lu') throw new Error(`Lecture inattendue : ${lecture.etat}`)
    const s = lecture.accord.synthese!
    expect(lecture.accord.consultable).toBe(true)
    expect(lecture.accord.empreinte).toMatch(/^[0-9a-f]{64}$/)
    expect(s).toMatchObject({
      statut: 'complet',
      demonstration: false,
      locataire: 'Camille Durand',
      loyer_cents: 95000,
      logement: 'T2 rue des Lilas',
      agence: 'Agence des Lilas',
      seuil: 3,
      engagement: {
        garant: 'Dominique Durand',
        couvre: 'loyer_charges',
        plafond_cents: 3420000,
        jusqu_au: '2029-12-31',
        solidaire: true,
        ratio: 3.42,
      },
      groupe: null,
      acte: null,
    })
    // Deposees dans la meme transaction, les pieces n'ont pas d'ordre entre elles.
    expect(s.pieces.map((p) => [p.type, p.documents, p.examen]).sort()).toEqual([
      ['avis_imposition', 1, 'a_revoir'],
      ['bulletin_paie', 3, 'examine'],
      ['piece_identite', 1, null],
    ])
    // Le revenu du garant existe en base, et n'est nulle part dans ce qui est lu.
    expect(JSON.stringify(lecture)).not.toContain('324900')
    expect(JSON.stringify(lecture)).not.toMatch(/revenu/)

    // Le geste, et lui seul, est a l'historique que le garant lit.
    const { rows } = await db.query<{ acteur: string; action: string; acteur_id: string | null }>(
      "select acteur,action,acteur_id from journal_acces where dossier_id=$1 and action like 'accord_bailleur_%' order by action",
      [dossier],
    )
    expect(rows).toEqual([
      { acteur: 'agence', action: 'accord_bailleur_demande', acteur_id: membre },
      { acteur: 'bailleur', action: 'accord_bailleur_ouvert', acteur_id: null },
    ])
  })

  test('le garant lit ces deux lignes dans son historique, avec leurs mots', async () => {
    const { accord, jeton } = await envoyerParLeFormulaire()
    h.cookies.set('cloison_bailleur', jeton)
    await afficherSyntheseBailleur({ statut: 'inactif' }, form({ accord }))
    const { rows } = await db.query<{ action: string; acteur: string; quand: string }>(
      "select action,acteur,quand::text quand from journal_acces where dossier_id=$1 and action like 'accord_bailleur_%' order by action",
      [dossier],
    )
    const lignes = rows.map(
      (l) => ligneAccesGarant({ ...l, identite: null }, 'fr', 'Agence des Lilas').texte,
    )
    expect(lignes[0]).toContain(
      'Lien vers la synthèse envoyé au bailleur par l’agence Agence des Lilas.',
    )
    expect(lignes[1]).toContain('Synthèse affichée par le bailleur.')
  })

  test('la reponse va jusqu a l agence : demande d en parler, puis accord', async () => {
    const { accord, jeton } = await envoyerParLeFormulaire()
    h.cookies.set('cloison_bailleur', jeton)
    await afficherSyntheseBailleur({ statut: 'inactif' }, form({ accord }))
    const page = await accordDeLaPage(accord)
    if (page.etat !== 'lu') throw new Error('Lecture inattendue')
    const empreinte = page.accord.empreinte!

    expect(
      await repondreAuDossier(
        { statut: 'inactif' },
        form({ accord, empreinte, reponse: 'discussion' }),
      ),
    ).toEqual({ statut: 'inactif' })
    let relue = await accordDeLaPage(accord)
    expect(relue).toMatchObject({ etat: 'lu', accord: { accepte_le: null } })
    expect(relue.etat === 'lu' && relue.accord.discussion_le).toBeTruthy()

    expect(
      await repondreAuDossier(
        { statut: 'inactif' },
        form({ accord, empreinte, reponse: 'accepte', lu: 'on' }),
      ),
    ).toEqual({ statut: 'inactif' })
    relue = await accordDeLaPage(accord)
    if (relue.etat !== 'lu') throw new Error('Lecture inattendue')
    expect(relue.accord.accepte_le).toBeTruthy()
    // Apres l'accord, la page rend la synthese telle qu'elle a ete acceptee.
    expect(relue.accord.synthese).toEqual(page.accord.synthese)
    expect(relue.accord.empreinte).toBe(empreinte)

    // L'agence relit la reponse, par son propre schema strict.
    const agent = client('authenticated', membre) as unknown as SupabaseClient
    const { panne, accords } = await lireAccordsBailleur(agent, dossier)
    expect(panne).toBe(false)
    expect(accords?.envoi).toBe('ouvert')
    expect(accords?.liens).toHaveLength(1)
    expect(accords?.liens[0]).toMatchObject({
      id: accord,
      destinataire: 'p***@bailleur.invalid',
      langue: 'fr',
      par: AGENT,
      etat: 'ouvert',
      ouvertures: 1,
      a_jour: true,
      retire_le: null,
    })
    expect(accords?.liens[0]?.accepte_le).toBeTruthy()
    expect(accords?.liens[0]?.discussion_le).toBeTruthy()

    // Deux annonces programmees pour l'agence, et pour elle seule.
    const { rows } = await db.query<{ statut: string }>(
      'select statut from notifications_statut where accord_id=$1 order by statut',
      [accord],
    )
    expect(rows.map((n) => n.statut)).toEqual(['bailleur_accepte', 'bailleur_discussion'])
  })

  test('un loyer corrige entre l affichage et le clic : l accord n est pas pris', async () => {
    const { accord, jeton } = await envoyerParLeFormulaire()
    h.cookies.set('cloison_bailleur', jeton)
    await afficherSyntheseBailleur({ statut: 'inactif' }, form({ accord }))
    const page = await accordDeLaPage(accord)
    if (page.etat !== 'lu') throw new Error('Lecture inattendue')
    // Un loyer fige ne se corrige que sous l'identite de l'agence (0084).
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ role: 'authenticated', sub: membre, aal: 'aal2' }),
    ])
    await db.query('update dossiers set loyer_cents=99000 where id=$1', [dossier])
    await redevenirProprietaire(db)
    await db.query("update dossiers set statut='complet' where id=$1", [dossier])

    expect(
      await repondreAuDossier(
        { statut: 'inactif' },
        form({ accord, empreinte: page.accord.empreinte!, reponse: 'accepte', lu: 'on' }),
      ),
    ).toEqual({ statut: 'erreur', message: fr.bailleur.reponse.erreurs.change })
    const relue = await accordDeLaPage(accord)
    if (relue.etat !== 'lu') throw new Error('Lecture inattendue')
    expect(relue.accord.accepte_le).toBeNull()
    // La page relue porte le loyer corrige et une autre empreinte.
    expect(relue.accord.synthese?.loyer_cents).toBe(99000)
    expect(relue.accord.empreinte).not.toBe(page.accord.empreinte)
  })

  test('le retrait ferme le lien : la porte renvoie a la page qui le dit', async () => {
    const { accord, jeton } = await envoyerParLeFormulaire()
    expect(await retirerLienBailleur({ statut: 'inactif' }, form({ dossier, accord }))).toEqual({
      statut: 'retire',
    })
    const reponse = await porte(new NextRequest(`https://cloison.test/bailleur/lien/${jeton}`), {
      params: Promise.resolve({ jeton }),
    })
    expect(reponse.headers.get('location')).toBe('https://cloison.test/bailleur')
    expect(reponse.headers.getSetCookie()).toEqual([])
    h.cookies.set('cloison_bailleur', jeton)
    expect(await accordDeLaPage(accord)).toEqual({ etat: 'absent' })
    await expect(
      afficherSyntheseBailleur({ statut: 'inactif' }, form({ accord })),
    ).resolves.toEqual({ statut: 'inactif' })
    // Le geste sur un lien retire n'inscrit rien.
    const { rows } = await db.query<{ n: number }>(
      "select count(*)::int n from journal_acces where dossier_id=$1 and action='accord_bailleur_ouvert'",
      [dossier],
    )
    expect(rows[0]!.n).toBe(0)
    const agent = client('authenticated', membre) as unknown as SupabaseClient
    const { accords } = await lireAccordsBailleur(agent, dossier)
    expect(accords?.liens[0]).toMatchObject({ id: accord, etat: 'retire' })
    expect(accords?.liens[0]?.retire_le).toBeTruthy()
  })

  test('un lien retire avant son depart ne part plus : son courriel est annule et vide', async () => {
    const { accord } = await envoyerParLeFormulaire()
    expect((await courrielDe(accord)).clair).not.toBeNull()
    await retirerLienBailleur({ statut: 'inactif' }, form({ dossier, accord }))
    const apres = await courrielDe(accord)
    expect(apres.contenu).toBeNull()
    expect(apres.annule_le).toBeTruthy()
  })

  test('le quatrieme lien ouvert est refuse, et le formulaire dit pourquoi', async () => {
    for (const n of [1, 2, 3]) await envoyerParLeFormulaire(`bailleur${n}@bailleur.invalid`)
    expect(
      await envoyerLienBailleur(
        { statut: 'inactif' },
        form({ dossier, adresse: 'bailleur4@bailleur.invalid', langue: 'fr' }),
      ),
    ).toMatchObject({ statut: 'erreur', message: fr.agence.erreurs.plafonds.ouverts })
    const agent = client('authenticated', membre) as unknown as SupabaseClient
    const { accords } = await lireAccordsBailleur(agent, dossier)
    expect(accords?.envoi).toBe('plafond')
    expect(accords?.liens).toHaveLength(3)
  })

  test('un dossier qui n est plus a ce stade : l envoi est refuse et la rubrique le sait', async () => {
    await db.query("update dossiers set statut='refuse' where id=$1", [dossier])
    expect(
      await envoyerLienBailleur(
        { statut: 'inactif' },
        form({ dossier, adresse: BAILLEUR, langue: 'fr' }),
      ),
    ).toMatchObject({ statut: 'erreur', message: fr.agence.erreurs.refus })
    const agent = client('authenticated', membre) as unknown as SupabaseClient
    expect((await lireAccordsBailleur(agent, dossier)).accords).toEqual({
      envoi: 'ferme',
      liens: [],
    })
  })

  test('une autre agence ne lit rien de ces liens, et ne peut ni en envoyer ni en retirer', async () => {
    const { accord } = await envoyerParLeFormulaire()
    const autre = randomUUID()
    await db.query(
      `insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le,activation_demandee_le)
       values($1,'Autre agence','autre.invalid','987654321','CPI autre','verifiee',now(),now())`,
      [autre],
    )
    const intrus = await utilisateur('intrus@autre.invalid')
    await db.query(
      "insert into membres_agence(agence_id,utilisateur_id,role) values($1,$2,'admin')",
      [autre, intrus],
    )
    const voisin = client('authenticated', intrus)
    expect(await lireAccordsBailleur(voisin as unknown as SupabaseClient, dossier)).toEqual({
      panne: false,
      accords: null,
    })
    h.contexte.mockResolvedValue({
      etat: 'rattache',
      email: 'intrus@autre.invalid',
      agence: { domaine: 'autre.invalid', adresseIndependante: null },
      supabase: voisin,
    })
    expect(
      await envoyerLienBailleur(
        { statut: 'inactif' },
        form({ dossier, adresse: 'complice@bailleur.invalid', langue: 'fr' }),
      ),
    ).toMatchObject({ statut: 'erreur', message: fr.agence.erreurs.refus })
    expect(await retirerLienBailleur({ statut: 'inactif' }, form({ dossier, accord }))).toEqual({
      statut: 'erreur',
      message: fr.agence.erreurs.retrait,
    })
    const { rows } = await db.query<{ etat: string }>(
      'select etat from accords_bailleur where id=$1',
      [accord],
    )
    expect(rows[0]!.etat).toBe('envoye')
  })
})
