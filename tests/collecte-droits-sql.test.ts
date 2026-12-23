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
  expect(r.dossiers[0]!.candidature).toEqual({
    garantie: null,
    dossierfacile: null,
    invitation: null,
  })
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
test('un dossier sans candidature le dit, sans refuser la collecte', async () => {
  const f = await fixtureCollecteDroits(db)
  const r = await collecterDonneesDroits(db, f.brut)
  for (const dossier of r.dossiers)
    expect(dossier.candidature).toEqual({ garantie: null, dossierfacile: null, invitation: null })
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
