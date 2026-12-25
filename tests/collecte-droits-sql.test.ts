import { beforeAll, afterAll, afterEach, expect, test } from 'vitest'
import { randomUUID, createHash } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { baseDEssai } from './base'
import { collecterDonneesDroits, decisionCollecte, type BaseCollecte } from '@/lib/droits/collecte'
import { fixtureCollecteDroits } from '../scripts/fixture-collecte-droits.mjs'

let db: PGlite
beforeAll(async () => {
  db = await baseDEssai()
})
afterAll(async () => {
  await db.close()
})
afterEach(async () => {
  await db.exec('reset role')
})
async function reapprouver(f: Awaited<ReturnType<typeof fixtureCollecteDroits>>) {
  const precedente = f.decision.revision
  f.decision.revision = randomUUID()
  const brut = JSON.stringify(f.decision)
  await db.query(
    `insert into suivi_demandes_droits(operation,demande,precedente,operateur,nature,etat,recu_le,repondre_avant,effacer_le,preuve_sha256)
    select $1,demande,operation,operateur,nature,'en_cours',recu_le,repondre_avant,effacer_le,$2 from suivi_demandes_droits where operation=$3`,
    [f.decision.revision, createHash('sha256').update(brut).digest('hex'), precedente],
  )
  return brut
}
test('refuse une fenetre de collecte superieure a 72 heures meme approuvee', async () => {
  const f = await fixtureCollecteDroits(db)
  f.decision.expireLe = new Date(Date.now() + 73 * 3600000).toISOString()
  await expect(collecterDonneesDroits(db, await reapprouver(f))).rejects.toThrow(
    'Collecte individuelle refusee.',
  )
})
test('une selection approuvee ne permet pas de collecter un dossier etranger', async () => {
  const f = await fixtureCollecteDroits(db)
  f.decision.dossiers.push({ id: f.etranger, partie: 'garant' })
  await expect(collecterDonneesDroits(db, await reapprouver(f))).rejects.toThrow(
    'Collecte individuelle refusee.',
  )
})
test('collecte uniquement les champs propres aux roles approuves sans arrondir les montants', async () => {
  const f = await fixtureCollecteDroits(db)
  const r = await collecterDonneesDroits(db, f.brut)
  expect(r.dossiers).toHaveLength(2)
  expect(r.dossiers[0]!.engagement?.revenu_net_mensuel_cents).toBe('9007199254740993')
  expect(r.dossiers[0]!.engagement?.nom).toBe('Garant concerne')
  expect(r.dossiers[0]!.engagement?.ratio).toBe('999.99')
  expect(r.dossiers[0]!.pieces).toHaveLength(1)
  expect(r.dossiers[1]!.nom_locataire).toBe('Locataire concerne')
  expect(r.dossiers[1]!.engagement).toBeNull()
  expect(r.dossiers[1]!.pieces).toEqual([])
  for (const interdit of [
    'Identite tierce interdite',
    'Garant tiers interdit',
    'chemin-prive-interdit',
    'garant-tiers@example.invalid',
    'locataire-tiers@example.invalid',
    f.etranger,
  ])
    expect(JSON.stringify(r)).not.toContain(interdit)
  expect(r.remiseAutorisee).toBe(false)
  expect(r.inventaireComplet).toBe(false)
  expect(r.sourcesNonCouvertes).toContain('paiements_et_prestataires')
})
test('la portabilite exclut les valeurs calculees et signale cette exclusion', async () => {
  const f = await fixtureCollecteDroits(db, 'portabilite')
  const r = await collecterDonneesDroits(db, f.brut)
  expect(r.dossiers[0]!.engagement?.ratio).toBeNull()
  expect(r.dossiers[0]!.engagement?.calcule_le).toBeNull()
  expect(r.exclusionsTechniques).toContain('ratio_calcule')
})
/** Un dossier sans rien de ce que la candidature peut porter (0112, 0114, 0115). */
const CANDIDATURE_VIDE = {
  garantie: null,
  dossierfacile: null,
  invitation: null,
  recherche: null,
  demande_presentation: null,
}
// La candidature complete (0112) : ce que le locataire a donne lui-meme.
const SCELLE = Buffer.from('lien-scelle-interdit'.repeat(4)).toString('base64')
async function candidater(dossier: string, nom: string) {
  await db.query(
    `insert into garanties_declarees(dossier_id,organisme,nom) values($1,'autre',$2)`,
    [dossier, nom],
  )
  await db.query(
    `insert into liens_dossierfacile(dossier_id,scelle,sorte,ouvertures,ouvert_le)
    values($1,$2,'synthese',3,clock_timestamp())`,
    [dossier, SCELLE],
  )
}
// L'invitation d'une agence (0114) : la designation que le locataire a saisie.
async function inviter(dossier: string, cle: string) {
  await db.query(
    `insert into invitations_agence(dossier_id,cle,courriel_le) values($1,$2,clock_timestamp())`,
    [dossier, cle],
  )
}
test('la candidature du locataire sort avec sa collecte, jamais avec celle du garant ni le lien', async () => {
  const f = await fixtureCollecteDroits(db)
  await candidater(f.locataire, 'Organisme concerne')
  // Le dossier ou le demandeur est garant porte la candidature d'un tiers.
  await candidater(f.garant, 'Organisme tiers interdit')
  const r = await collecterDonneesDroits(db, f.brut)
  expect(r.dossiers[0]!.partie).toBe('garant')
  expect(r.dossiers[0]!.candidature).toEqual(CANDIDATURE_VIDE)
  const sienne = r.dossiers[1]!.candidature
  expect(sienne.invitation).toBeNull()
  expect(sienne.garantie).toMatchObject({ organisme: 'autre', nom: 'Organisme concerne' })
  expect(sienne.garantie?.declaree_le).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  expect(sienne.dossierfacile).toMatchObject({ sorte: 'synthese', ouvertures: 3 })
  expect(sienne.dossierfacile?.ouvert_le).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  // Le lien reste scelle : la copie dit qu'elle ne le couvre pas.
  const sortie = JSON.stringify(r)
  expect(sortie).not.toContain(SCELLE)
  expect(Object.keys(sienne.dossierfacile!).sort()).toEqual([
    'ouvert_le',
    'ouvertures',
    'partage_le',
    'sorte',
  ])
  expect(sortie).not.toContain('Organisme tiers interdit')
  expect(r.sourcesNonCouvertes).toContain('lien_dossierfacile_scelle')
  expect(r.exclusionsTechniques).toEqual([])
})
test('les liens envoyes au bailleur ne sortent pas : la copie dit qu elle ne les couvre pas', async () => {
  const f = await fixtureCollecteDroits(db)
  const agence = randomUUID()
  await db.query(
    "insert into agences(id,nom,domaine,siren,carte_pro,statut,verifiee_le) values($1,'Agence fictive',$2,'123456789','CPI recette','verifiee',now())",
    [agence, `${agence}.invalid`],
  )
  // Un lien parti, affiche, puis accepte : la table garde ce que le bailleur a vu.
  for (const [dossier, jeton] of [
    [f.garant, 'c'.repeat(64)],
    [f.locataire, 'd'.repeat(64)],
  ] as const)
    await db.query(
      `insert into accords_bailleur(dossier_id,agence_id,langue,expire_le,etat,empreinte_jeton,
         destinataire,courriel_id,envoye_le,ouvert_le,consultable_jusqu_au,ouvertures,
         accepte_le,vu,empreinte_vue)
       values($1,$2,'fr',now()+interval '7 days','envoye',$3,'b***@bailleur-tiers.invalid',
         gen_random_uuid(),now(),now(),now()+interval '30 minutes',1,now(),$4,$5)`,
      [dossier, agence, jeton, JSON.stringify({ locataire: 'Vu par le bailleur' }), 'e'.repeat(64)],
    )
  const r = await collecterDonneesDroits(db, f.brut)
  const sortie = JSON.stringify(r)
  for (const absent of [
    'bailleur-tiers',
    'Vu par le bailleur',
    'c'.repeat(64),
    'd'.repeat(64),
    'e'.repeat(64),
  ])
    expect(sortie).not.toContain(absent)
  expect(r.sourcesNonCouvertes).toContain('liens_et_reponses_bailleur')
  expect(r.inventaireComplet).toBe(false)
})
test('un dossier sans candidature le dit, sans refuser la collecte', async () => {
  const f = await fixtureCollecteDroits(db)
  const r = await collecterDonneesDroits(db, f.brut)
  for (const dossier of r.dossiers) expect(dossier.candidature).toEqual(CANDIDATURE_VIDE)
})
test('l agence invitee sort avec la collecte du locataire, telle qu il l a designee, jamais avec celle du garant', async () => {
  const f = await fixtureCollecteDroits(db)
  await inviter(f.locataire, 'agence-attendue.test')
  // Le dossier ou le demandeur est garant porte l'invitation d'un tiers.
  await inviter(f.garant, 'agence-d-un-tiers.test')
  const r = await collecterDonneesDroits(db, f.brut)
  expect(r.dossiers[0]!.partie).toBe('garant')
  expect(r.dossiers[0]!.candidature.invitation).toBeNull()
  const sienne = r.dossiers[1]!.candidature.invitation
  expect(sienne).toMatchObject({ agence: 'agence-attendue.test' })
  expect(sienne?.invitee_le).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  expect(sienne?.courriel_le).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  // Ni le code du lien, ni rien d'autre que ces trois faits.
  expect(Object.keys(sienne!).sort()).toEqual(['agence', 'courriel_le', 'invitee_le'])
  expect(JSON.stringify(r)).not.toContain('agence-d-un-tiers.test')
})
test('une reponse qui porterait une invitation sur le dossier du garant est refusee en entier', async () => {
  const f = await fixtureCollecteDroits(db)
  await inviter(f.locataire, 'agence-attendue.test')
  // La requete ne lit l'invitation que pour le locataire. Si elle cessait de
  // le faire, la collecte ne livrerait pas la designation saisie par un tiers.
  const relais: BaseCollecte = {
    query: async (sql, params) => {
      const r = await db.query<Record<string, unknown>>(sql, params)
      if (!sql.includes('with selection')) return r
      return {
        ...r,
        rows: r.rows.map((ligne) =>
          ligne.partie === 'garant'
            ? {
                ...ligne,
                candidature: {
                  ...(ligne.candidature as Record<string, unknown>),
                  invitation: {
                    agence: 'agence-d-un-tiers.test',
                    invitee_le: '2026-12-01T10:00:00+00:00',
                    courriel_le: null,
                  },
                },
              }
            : ligne,
        ),
      }
    },
  }
  await expect(collecterDonneesDroits(relais, f.brut)).rejects.toThrow(
    'Collecte individuelle refusee.',
  )
})
// Candidater ailleurs (0115) : la recherche du locataire, et les reponses du
// garant aux demandes de presentation.
async function agenceVerifiee(nom: string) {
  const { rows } = await db.query<{ id: string }>(
    `insert into agences(nom,domaine,statut,siren,carte_pro,verifiee_le)
    values($1,$2,'verifiee','123456789','CPI 1234',clock_timestamp()) returning id`,
    [nom, `${randomUUID()}.invalid`],
  )
  return rows[0]!.id
}
async function nouveauDossier(colonnes: Record<string, unknown>) {
  const cles = Object.keys(colonnes)
  const { rows } = await db.query<{ id: string; reference: string }>(
    `insert into dossiers(${cles.join(',')}) values(${cles.map((_, i) => `$${i + 1}`).join(',')})
    returning id,reference`,
    Object.values(colonnes),
  )
  return rows[0]!
}
// Chaque demande a sa seconde, dans l'heure passee et dans l'ordre ou le test
// les pose. L'horloge du harnais compte en millisecondes : deux demandes posees
// coup sur coup y naissent parfois au meme instant, et sortiraient alors dans
// l'ordre de leurs identifiants, tires au hasard.
let rangDemande = 0
async function presenter(
  cible: string,
  source: string,
  agence: string,
  etat: 'demandee' | 'acceptee' | 'refusee',
  bilan: [number, number] | null = null,
) {
  rangDemande += 1
  await db.query(
    `insert into presentations_garant(dossier_id,source_id,agence_id,etat,demandee_le,
      repondue_le,consentement_version,terminee_le,pieces_copiees,pieces_en_echec)
    values($1,$2,$3,$4,
      clock_timestamp() - interval '1 hour' + $7::int * interval '1 second',
      case when $4<>'demandee' then clock_timestamp() end,
      case when $4='acceptee' then 'presentation-v1' end,
      case when $5::int is not null then clock_timestamp() end,$5::int,$6::int)`,
    [cible, source, agence, etat, bilan?.[0] ?? null, bilan?.[1] ?? null, rangDemande],
  )
  // Comme `accepter_presentation` : un accord fige le garant de la candidature
  // qui recoit ses pieces.
  if (etat === 'acceptee')
    await db.query('update dossiers set garant_verrouille=true where id=$1', [cible])
}
test('la recherche du locataire sort avec sa collecte : ses candidatures, sa demande, rien du garant', async () => {
  const f = await fixtureCollecteDroits(db)
  const email = f.decision.destinataire.email
  const agence = await agenceVerifiee('Agence de la recherche')
  // Sa candidature d'origine est le dossier de la fixture ; il en ouvre une autre.
  const { rows } = await db.query<{ id: string }>(
    'insert into recherches default values returning id',
  )
  const autre = await nouveauDossier({ email_locataire: email, agence_id: agence })
  await db.query('insert into candidatures_recherche(dossier_id,recherche_id) values($1,$2)', [
    f.locataire,
    rows[0]!.id,
  ])
  await db.query(
    'insert into candidatures_recherche(dossier_id,recherche_id,origine_id) values($1,$2,$3)',
    [autre.id, rows[0]!.id, f.locataire],
  )
  await presenter(autre.id, f.locataire, agence, 'refusee')
  f.decision.dossiers.push({ id: autre.id, partie: 'locataire' })
  // Une candidature dont l'origine serait le dossier d'un autre : rien ne le
  // produit, et la reference de ce dossier ne sortirait pas pour autant.
  const tiers = await nouveauDossier({ email_locataire: 'locataire-tiers@example.invalid' })
  const troisieme = await nouveauDossier({ email_locataire: email, agence_id: agence })
  await db.query(
    'insert into candidatures_recherche(dossier_id,recherche_id,origine_id) values($1,$2,$3)',
    [troisieme.id, rows[0]!.id, tiers.id],
  )
  f.decision.dossiers.push({ id: troisieme.id, partie: 'locataire' })
  const r = await collecterDonneesDroits(db, await reapprouver(f))
  expect(r.dossiers[3]!.candidature.recherche).toMatchObject({ origine: null })
  expect(JSON.stringify(r)).not.toContain(tiers.reference)

  const origine = r.dossiers[1]!
  expect(origine.candidature.recherche).toMatchObject({ origine: null })
  expect(origine.candidature.recherche?.ouverte_le).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  expect(origine.candidature.demande_presentation).toBeNull()
  const nouvelle = r.dossiers[2]!
  const reference = (
    await db.query<{ reference: string }>('select reference from dossiers where id=$1', [
      f.locataire,
    ])
  ).rows[0]!.reference
  // La candidature d'ou il l'a ouverte est une des siennes : sa reference sort.
  expect(nouvelle.candidature.recherche).toMatchObject({ origine: reference })
  expect(nouvelle.candidature.recherche?.inscrite_le).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  // Sa demande et ou elle en est : trois faits, rien de ce qui a ete copie.
  expect(nouvelle.candidature.demande_presentation).toMatchObject({ etat: 'refusee' })
  expect(Object.keys(nouvelle.candidature.demande_presentation!).sort()).toEqual([
    'demandee_le',
    'etat',
    'repondue_le',
  ])
  // Les reponses d'un garant ne sortent jamais avec la collecte d'un locataire.
  expect(origine.presentations).toBeNull()
  expect(nouvelle.presentations).toBeNull()
})
test('les reponses du garant sortent avec sa collecte, agence par agence, jamais avec celle du locataire', async () => {
  const f = await fixtureCollecteDroits(db)
  const email = f.decision.destinataire.email
  const [premiere, seconde, tierce] = await Promise.all(
    ['Agence acceptee', 'Agence refusee', 'Agence d un tiers'].map(agenceVerifiee),
  )
  await db.query('update dossiers set garant_verrouille=true where id=$1', [f.garant])
  // Deux demandes dont sa candidature est la source : un accord, un refus.
  const acceptee = await nouveauDossier({
    email_locataire: 'locataire-tiers@example.invalid',
    email_garant: email,
    agence_id: premiere,
  })
  const refusee = await nouveauDossier({
    email_locataire: 'locataire-tiers@example.invalid',
    agence_id: seconde,
  })
  await presenter(acceptee.id, f.garant, premiere!, 'acceptee', [3, 1])
  await presenter(refusee.id, f.garant, seconde!, 'refusee')
  // La demande faite au garant d'un tiers ne le concerne pas.
  await db.query('update dossiers set garant_verrouille=true where id=$1', [f.etranger])
  const ailleurs = await nouveauDossier({
    email_locataire: 'locataire-tiers@example.invalid',
    agence_id: tierce,
  })
  await presenter(ailleurs.id, f.etranger, tierce!, 'refusee')
  f.decision.dossiers.push({ id: acceptee.id, partie: 'garant' })
  // La candidature ou il est garant appartient a la recherche de son
  // locataire : cette recherche ne sort pas avec sa collecte a lui.
  const { rows: recherches } = await db.query<{ id: string }>(
    'insert into recherches default values returning id',
  )
  await db.query('insert into candidatures_recherche(dossier_id,recherche_id) values($1,$2)', [
    f.garant,
    recherches[0]!.id,
  ])
  // Une candidature ou il a deja depose, et dont la demande n'a pas son
  // accord : rien n'y est « recu », et l'agence de la demande ne sort pas.
  const enAttente = await nouveauDossier({
    email_locataire: 'locataire-tiers@example.invalid',
    email_garant: email,
    agence_id: tierce,
  })
  await presenter(enAttente.id, f.etranger, tierce!, 'demandee')
  await db.query('update dossiers set garant_verrouille=true where id=$1', [enAttente.id])
  f.decision.dossiers.push({ id: enAttente.id, partie: 'garant' })
  const r = await collecterDonneesDroits(db, await reapprouver(f))
  expect(r.dossiers[0]!.candidature.recherche).toBeNull()
  expect(r.dossiers[3]!.presentations).toEqual({ demandes: [], recue: null })

  const source = r.dossiers[0]!
  expect(source.partie).toBe('garant')
  expect(source.presentations?.recue).toBeNull()
  expect(source.presentations?.demandes.map((d) => [d.agence, d.etat, d.consentement])).toEqual([
    ['Agence acceptee', 'acceptee', 'presentation-v1'],
    ['Agence refusee', 'refusee', null],
  ])
  expect(source.presentations?.demandes[0]).toMatchObject({
    pieces_copiees: 3,
    pieces_en_echec: 1,
  })
  expect(source.presentations?.demandes[0]!.repondue_le).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  // Ni le locataire qui a demande, ni la candidature destinataire.
  expect(Object.keys(source.presentations!.demandes[0]!).sort()).toEqual([
    'agence',
    'consentement',
    'demandee_le',
    'etat',
    'pieces_copiees',
    'pieces_en_echec',
    'repondue_le',
    'terminee_le',
  ])
  // Dans la candidature qui a recu ses pieces : l'accord, et d'ou elles viennent.
  const reference = (
    await db.query<{ reference: string }>('select reference from dossiers where id=$1', [f.garant])
  ).rows[0]!.reference
  expect(r.dossiers[2]!.presentations).toMatchObject({
    demandes: [],
    recue: {
      agence: 'Agence acceptee',
      consentement: 'presentation-v1',
      pieces_copiees: 3,
      pieces_en_echec: 1,
      origine: reference,
    },
  })
  expect(r.dossiers[1]!.presentations).toBeNull()
  expect(JSON.stringify(r)).not.toContain('Agence d un tiers')
  expect(JSON.stringify(r)).not.toContain('locataire-tiers@example.invalid')
})
test('la portabilite garde les reponses du garant, pas le bilan que Cloison a observe', async () => {
  const f = await fixtureCollecteDroits(db, 'portabilite')
  const agence = await agenceVerifiee('Agence acceptee')
  await db.query('update dossiers set garant_verrouille=true where id=$1', [f.garant])
  const cible = await nouveauDossier({
    email_locataire: 'locataire-tiers@example.invalid',
    agence_id: agence,
  })
  await presenter(cible.id, f.garant, agence, 'acceptee', [2, 0])
  // La candidature qui a recu ses pieces est aussi a lui : le bilan n'y sort pas non plus.
  await db.query('update dossiers set email_garant=$2 where id=$1', [
    cible.id,
    f.decision.destinataire.email,
  ])
  f.decision.dossiers.push({ id: cible.id, partie: 'garant' })
  const r = await collecterDonneesDroits(db, await reapprouver(f))
  expect(r.dossiers[0]!.presentations?.demandes).toEqual([
    expect.objectContaining({
      agence: 'Agence acceptee',
      etat: 'acceptee',
      consentement: 'presentation-v1',
      pieces_copiees: null,
      pieces_en_echec: null,
    }),
  ])
  expect(r.dossiers[2]!.presentations?.recue).toMatchObject({
    agence: 'Agence acceptee',
    consentement: 'presentation-v1',
    pieces_copiees: null,
    pieces_en_echec: null,
  })
  expect(r.exclusionsTechniques).toContain('bilan_copie_presentation')
})
test('un garant qui n est plus fige dans sa candidature ne recoit pas les reponses d un autre', async () => {
  const f = await fixtureCollecteDroits(db)
  const agence = await agenceVerifiee('Agence acceptee')
  const cible = await nouveauDossier({
    email_locataire: 'locataire-tiers@example.invalid',
    agence_id: agence,
  })
  // Une demande n'existe que pour un garant fige, et un accord fige le garant
  // de la candidature qui recoit. Sans ce verrou, l'adresse du garant a pu
  // changer depuis : la collecte ne presume pas que la reponse est la sienne.
  await presenter(cible.id, f.garant, agence, 'refusee')
  const recue = await nouveauDossier({
    email_locataire: 'locataire-tiers@example.invalid',
    email_garant: f.decision.destinataire.email,
    agence_id: agence,
  })
  await presenter(recue.id, f.etranger, agence, 'acceptee', [1, 0])
  await db.query('update dossiers set garant_verrouille=false where id=any($1::uuid[])', [
    [f.garant, recue.id],
  ])
  f.decision.dossiers.push({ id: recue.id, partie: 'garant' })
  const r = await collecterDonneesDroits(db, await reapprouver(f))
  expect(r.dossiers[0]!.presentations).toEqual({ demandes: [], recue: null })
  expect(r.dossiers[2]!.presentations).toEqual({ demandes: [], recue: null })
  // Le verrou revenu, les deux reponses sortent : c'est bien lui qui les filtrait.
  await db.query('update dossiers set garant_verrouille=true where id=any($1::uuid[])', [
    [f.garant, recue.id],
  ])
  const apres = await collecterDonneesDroits(db, await reapprouver(f))
  expect(apres.dossiers[0]!.presentations?.demandes).toHaveLength(1)
  // La source de cet accord est le dossier d'un tiers : sa reference ne sort pas.
  expect(apres.dossiers[2]!.presentations?.recue).toMatchObject({
    agence: 'Agence acceptee',
    origine: null,
  })
})
test('une reponse qui porterait la recherche ou les reponses d un garant du mauvais cote est refusee en entier', async () => {
  const f = await fixtureCollecteDroits(db)
  const falsifier = (modifier: (ligne: Record<string, unknown>) => Record<string, unknown>) =>
    ({
      query: async (sql, params) => {
        const r = await db.query<Record<string, unknown>>(sql, params)
        return sql.includes('with selection') ? { ...r, rows: r.rows.map(modifier) } : r
      },
    }) satisfies BaseCollecte
  const reponses = { demandes: [], recue: null }
  for (const modifier of [
    // La recherche d'un locataire sur le dossier ou le demandeur est garant.
    (l: Record<string, unknown>) =>
      l.partie === 'garant'
        ? {
            ...l,
            candidature: {
              ...(l.candidature as object),
              recherche: {
                ouverte_le: '2026-12-01T10:00:00+00:00',
                inscrite_le: '2026-12-01T10:00:00+00:00',
                origine: null,
              },
            },
          }
        : l,
    // La demande d'un locataire sur le dossier ou le demandeur est garant.
    (l: Record<string, unknown>) =>
      l.partie === 'garant'
        ? {
            ...l,
            candidature: {
              ...(l.candidature as object),
              demande_presentation: {
                etat: 'demandee',
                demandee_le: '2026-12-01T10:00:00+00:00',
                repondue_le: null,
              },
            },
          }
        : l,
    // Les reponses d'un garant dans la collecte d'un locataire.
    (l: Record<string, unknown>) =>
      l.partie === 'locataire' ? { ...l, presentations: reponses } : l,
    // Une collecte de garant sans ses reponses.
    (l: Record<string, unknown>) => (l.partie === 'garant' ? { ...l, presentations: null } : l),
  ])
    await expect(collecterDonneesDroits(falsifier(modifier), f.brut)).rejects.toThrow(
      'Collecte individuelle refusee.',
    )
})
test('la portabilite garde ce que le locataire a donne, pas les ouvertures de l agence', async () => {
  const f = await fixtureCollecteDroits(db, 'portabilite')
  await candidater(f.locataire, 'Organisme concerne')
  const r = await collecterDonneesDroits(db, f.brut)
  const sienne = r.dossiers[1]!.candidature
  expect(sienne.garantie).toMatchObject({ organisme: 'autre', nom: 'Organisme concerne' })
  expect(sienne.dossierfacile).toMatchObject({
    sorte: 'synthese',
    ouvertures: null,
    ouvert_le: null,
  })
  expect(sienne.dossierfacile?.partage_le).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  expect(r.exclusionsTechniques).toContain('ouvertures_dossierfacile')
})
test('refuse toute modification des octets approuves meme si les donnees JSON sont identiques', async () => {
  const f = await fixtureCollecteDroits(db)
  await expect(collecterDonneesDroits(db, f.brut + '\n')).rejects.toThrow(
    'Collecte individuelle refusee.',
  )
})
test('refuse un rattachement modifie dans la base sans livrer les autres dossiers', async () => {
  const f = await fixtureCollecteDroits(db)
  await db.query('update dossiers set email_locataire=$1 where id=$2', [
    'remplace@example.invalid',
    f.locataire,
  ])
  await expect(collecterDonneesDroits(db, f.brut)).rejects.toThrow('Collecte individuelle refusee.')
})
test('refuse un dossier disparu sans tronquer silencieusement la collecte', async () => {
  const f = await fixtureCollecteDroits(db)
  await db.query('delete from dossiers where id=$1', [f.locataire])
  await expect(collecterDonneesDroits(db, f.brut)).rejects.toThrow('Collecte individuelle refusee.')
})
test('une nouvelle decision pendant la lecture invalide le resultat hors instantane', async () => {
  const f = await fixtureCollecteDroits(db)
  const relais: BaseCollecte = {
    query: async (sql, params) => {
      const r = await db.query<Record<string, unknown>>(sql, params)
      if (sql === 'rollback')
        await db.query(
          `insert into suivi_demandes_droits(operation,demande,precedente,operateur,nature,etat,recu_le,repondre_avant,effacer_le,preuve_sha256)
      select $1,demande,operation,operateur,nature,'identite_a_verifier',recu_le,repondre_avant,effacer_le,preuve_sha256 from suivi_demandes_droits where operation=$2`,
          [randomUUID(), f.decision.revision],
        )
      return r
    },
  }
  await expect(collecterDonneesDroits(relais, f.brut)).rejects.toThrow(
    'Collecte individuelle refusee.',
  )
})
test.each(['anon', 'authenticated', 'porteur_lien', 'serveur', 'depot_piece', 'service_role'])(
  'le role %s ne peut utiliser le collecteur prive',
  async (role) => {
    const f = await fixtureCollecteDroits(db)
    await db.exec(`set role ${role}`)
    await expect(collecterDonneesDroits(db, f.brut)).rejects.toThrow(
      'Collecte individuelle refusee.',
    )
  },
)
test('ne publie aucune erreur SQL et termine la transaction', async () => {
  const f = await fixtureCollecteDroits(db)
  let termine = false
  const relais: BaseCollecte = {
    query: async (sql, params) => {
      if (sql.includes('with selection')) throw new Error('Message prive avec identite')
      if (sql === 'rollback') termine = true
      return db.query<Record<string, unknown>>(sql, params)
    },
  }
  await expect(collecterDonneesDroits(relais, f.brut)).rejects.toThrow(
    /^Collecte individuelle refusee\.$/,
  )
  expect(termine).toBe(true)
})
test('les decisions invalides sont refusees avant acces SQL', async () => {
  const f = await fixtureCollecteDroits(db)
  const essais = [
    { ...f.decision, dossiers: [] },
    {
      ...f.decision,
      dossiers: Array.from({ length: 51 }, () => ({ id: randomUUID(), partie: 'garant' })),
    },
    { ...f.decision, dossiers: [f.decision.dossiers[0], f.decision.dossiers[0]] },
    { ...f.decision, nature: 'effacement' },
    { ...f.decision, expireLe: '2020-01-01T00:00:00Z' },
    { ...f.decision, destinataire: { ...f.decision.destinataire, mandat: 'a_verifier' } },
  ]
  for (const essai of essais)
    expect(() => decisionCollecte(JSON.stringify(essai))).toThrow('Collecte individuelle refusee.')
})
