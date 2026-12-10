import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import {
  baseDEssai,
  devenir,
  devenirPorteur,
  redevenirProprietaire,
  refus as refusBrut,
} from './base'

/**
 * Les agences independantes (0106) : une adresse grand public cree son agence.
 *
 * Ce qu'on vient eprouver, ce sont les refus qui tenaient jusqu'ici par
 * l'interdiction pure et simple des adresses grand public, et qui doivent
 * maintenant tenir autrement : deux adresses du meme fournisseur ne se
 * rejoignent jamais, l'acces suit l'adresse exacte, la verification exige un
 * controle renforce, et un locataire ne tombe pas chez une agence au hasard.
 */

const ANNE = 'a1111111-1111-4111-8111-111111111111'
const BRUNO = 'b2222222-2222-4222-8222-222222222222'
const MARIE = 'c3333333-3333-4333-8333-333333333333'

let db: PGlite

beforeAll(async () => {
  db = await baseDEssai()
})
afterAll(async () => {
  await db.close()
})
beforeEach(async () => {
  await db.exec('begin')
  await db.exec(`
    insert into auth.users (id, email, email_confirmed_at) values
      ('${ANNE}',  'anne.immo@gmail.com',   now()),
      ('${BRUNO}', 'bruno.gestion@gmail.com', now()),
      ('${MARIE}', 'marie@agence-lyon3.fr', now())
  `)
})
afterEach(async () => {
  await db.exec('rollback')
  await redevenirProprietaire(db)
})

async function refus(sql: string) {
  await db.exec('savepoint refus')
  const message = await refusBrut(db, sql)
  await db.exec('rollback to savepoint refus')
  return message
}

async function creer(qui: string, nom: string): Promise<string> {
  await devenir(db, 'authenticated', qui)
  const { rows } = await db.query<{ id: string }>(
    'select public.rejoindre_ou_creer_agence($1) as id',
    [nom],
  )
  return rows[0]!.id
}

const agenceCourante = async () =>
  (await db.query<{ a: string | null }>('select public.agence_courante() as a')).rows[0]!.a

describe('la creation', () => {
  test('une adresse grand public cree son agence, liee a cette adresse, et l administre', async () => {
    const id = await creer(ANNE, 'Anne Immobilier')
    expect(await agenceCourante()).toBe(id)

    await redevenirProprietaire(db)
    const { rows } = await db.query(
      `select a.domaine, a.adresse_independante, a.statut, m.role
         from public.agences a join public.membres_agence m on m.agence_id = a.id
        where a.id = $1`,
      [id],
    )
    expect(rows).toEqual([
      {
        domaine: 'gmail.com',
        adresse_independante: 'anne.immo@gmail.com',
        statut: 'decouverte',
        role: 'admin',
      },
    ])
  })

  test('sans nom, la base le reclame avec le message des agences independantes', async () => {
    await devenir(db, 'authenticated', ANNE)
    expect(await refus('select public.rejoindre_ou_creer_agence()')).toContain(
      "nom de l'agence independante est requis",
    )
    // Une adresse a domaine garde le message d'origine : l'ecran les distingue.
    await devenir(db, 'authenticated', MARIE)
    const message = await refus('select public.rejoindre_ou_creer_agence()')
    expect(message).toContain("nom de l'agence est requis")
  })

  test('deux adresses du meme fournisseur donnent deux agences, jamais une commune', async () => {
    const anne = await creer(ANNE, 'Anne Immobilier')
    // Sans nom, Bruno ne rejoint rien et ne depose aucune demande chez Anne.
    await devenir(db, 'authenticated', BRUNO)
    expect(await refus('select public.rejoindre_ou_creer_agence()')).toContain('requis')
    const bruno = await creer(BRUNO, 'Bruno Gestion')
    expect(bruno).not.toBe(anne)
    expect(await agenceCourante()).toBe(bruno)
    // Bruno ne lit que son agence.
    expect((await db.query('select id from public.agences')).rows).toEqual([{ id: bruno }])

    await redevenirProprietaire(db)
    const { rows } = await db.query<{ agences: number; demandes: number }>(`
      select (select count(*)::int from public.agences) as agences,
             (select count(*)::int from public.demandes_rattachement) as demandes
    `)
    expect(rows[0]).toEqual({ agences: 2, demandes: 0 })
  })

  test('rappeler la fonction rend la meme agence', async () => {
    const id = await creer(ANNE, 'Anne Immobilier')
    const { rows } = await db.query<{ id: string }>(
      'select public.rejoindre_ou_creer_agence() as id',
    )
    expect(rows[0]!.id).toBe(id)
  })

  test('une adresse non confirmee ne cree rien', async () => {
    await redevenirProprietaire(db)
    await db.query('update auth.users set email_confirmed_at = null where id = $1', [ANNE])
    await devenir(db, 'authenticated', ANNE)
    expect(await refus(`select public.rejoindre_ou_creer_agence('Anne Immobilier')`)).toContain(
      'non confirmee',
    )
  })

  test('un autre compte a la meme adresse ne reprend pas l agence', async () => {
    await creer(ANNE, 'Anne Immobilier')
    await redevenirProprietaire(db)
    // Le compte d'origine disparait, un compte neuf confirme la meme adresse.
    // Le garde du dernier administrateur (0035) l'interdit en temps normal :
    // on le contourne pour eprouver ce qui tiendrait s'il cedait.
    await db.exec("set local session_replication_role = 'replica'")
    await db.query('delete from public.membres_agence where utilisateur_id = $1', [ANNE])
    await db.query('delete from auth.users where id = $1', [ANNE])
    await db.exec("set local session_replication_role = 'origin'")
    const NEUF = randomUUID()
    await db.query(
      "insert into auth.users (id, email, email_confirmed_at) values ($1, 'anne.immo@gmail.com', now())",
      [NEUF],
    )
    await devenir(db, 'authenticated', NEUF)
    expect(await refus(`select public.rejoindre_ou_creer_agence('Reprise')`)).toContain(
      'Rattachement refuse',
    )
  })

  test('un domaine propre se comporte comme avant, meme a cote d agences independantes', async () => {
    await creer(ANNE, 'Anne Immobilier')
    const lyon = await creer(MARIE, 'Agence Lyon 3')
    await redevenirProprietaire(db)
    const { rows } = await db.query(
      'select domaine, adresse_independante from public.agences where id = $1',
      [lyon],
    )
    expect(rows).toEqual([{ domaine: 'agence-lyon3.fr', adresse_independante: null }])
    // Le domaine reste unique entre agences a domaine propre.
    expect(
      await refus(`insert into public.agences (nom, domaine) values ('Double', 'agence-lyon3.fr')`),
    ).toContain('agences_domaine_propre_key')
  })
})

describe('l acces suit l adresse', () => {
  test('changer d adresse, meme chez le meme fournisseur, ferme l espace', async () => {
    const id = await creer(ANNE, 'Anne Immobilier')
    await redevenirProprietaire(db)
    await db.query("update auth.users set email = 'quelquun.dautre@gmail.com' where id = $1", [
      ANNE,
    ])
    await devenir(db, 'authenticated', ANNE)
    expect(await agenceCourante()).toBeNull()
    expect((await db.query('select id from public.agences')).rows).toEqual([])

    await redevenirProprietaire(db)
    await db.query("update auth.users set email = 'Anne.Immo@gmail.com' where id = $1", [ANNE])
    await devenir(db, 'authenticated', ANNE)
    expect(await agenceCourante()).toBe(id)
  })

  test('sans MFA, pas d espace', async () => {
    await creer(ANNE, 'Anne Immobilier')
    await db.query("select set_config('request.jwt.claims', $1, false)", [
      JSON.stringify({ role: 'authenticated', sub: ANNE, aal: 'aal1' }),
    ])
    expect(await agenceCourante()).toBeNull()
  })

  test('l agence ne peut ni changer son adresse ni dater son controle', async () => {
    const id = await creer(ANNE, 'Anne Immobilier')
    for (const ecriture of [
      `adresse_independante = 'autre@gmail.com'`,
      `adresse_independante = null`,
      `controle_renforce_le = now()`,
      `domaine = 'agence-lyon3.fr'`,
      `statut = 'verifiee'`,
    ]) {
      expect(await refus(`update public.agences set ${ecriture} where id = '${id}'`)).toContain(
        'permission denied',
      )
    }
  })
})

describe('la verification', () => {
  const activer = (id: string, controle: boolean) =>
    `update public.agences set statut = 'verifiee', verifiee_le = now()${
      controle ? ', controle_renforce_le = now()' : ''
    } where id = '${id}'`

  test('sans controle renforce date, la base refuse de verifier une agence independante', async () => {
    const id = await creer(ANNE, 'Anne Immobilier')
    await db.query(
      `update public.agences set siren = '552100554', carte_pro = 'CPI 7501 2024 000 000 001' where id = $1`,
      [id],
    )
    await redevenirProprietaire(db)
    expect(await refus(activer(id, false))).toContain('agence_independante_controlee')
    await db.exec(activer(id, true))
    const { rows } = await db.query<{ statut: string }>(
      'select statut from public.agences where id = $1',
      [id],
    )
    expect(rows[0]!.statut).toBe('verifiee')
  })

  test('une agence a domaine se verifie comme avant', async () => {
    const id = await creer(MARIE, 'Agence Lyon 3')
    await db.query(
      `update public.agences set siren = '552100554', carte_pro = 'CPI 7501 2024 000 000 001' where id = $1`,
      [id],
    )
    await redevenirProprietaire(db)
    await db.exec(activer(id, false))
  })

  test('redeclarer son SIREN annule la verification et le controle renforce', async () => {
    const id = await creer(ANNE, 'Anne Immobilier')
    await db.query(
      `update public.agences set siren = '552100554', carte_pro = 'CPI 7501 2024 000 000 001' where id = $1`,
      [id],
    )
    await redevenirProprietaire(db)
    await db.exec(activer(id, true))
    await devenir(db, 'authenticated', ANNE)
    await db.query(`update public.agences set siren = '732829320' where id = $1`, [id])
    await redevenirProprietaire(db)
    const { rows } = await db.query(
      'select statut, verifiee_le, controle_renforce_le from public.agences where id = $1',
      [id],
    )
    expect(rows).toEqual([{ statut: 'decouverte', verifiee_le: null, controle_renforce_le: null }])
  })

  test('le serveur, et lui seul, sait qu un SIREN est deja declare ailleurs', async () => {
    const anne = await creer(ANNE, 'Anne Immobilier')
    await db.query(`update public.agences set siren = '552100554' where id = $1`, [anne])
    const lyon = await creer(MARIE, 'Agence Lyon 3')
    await db.query(`update public.agences set siren = '552100554' where id = $1`, [lyon])
    const bruno = await creer(BRUNO, 'Bruno Gestion')

    expect(await refus(`select public.autres_agences_du_siren('${lyon}')`)).toContain(
      'permission denied',
    )
    await devenir(db, 'anon')
    expect(await refus(`select public.autres_agences_du_siren('${lyon}')`)).toContain(
      'permission denied',
    )

    await devenir(db, 'serveur')
    const compte = async (id: string) =>
      (await db.query<{ n: number }>('select public.autres_agences_du_siren($1) as n', [id]))
        .rows[0]!.n
    expect(await compte(anne)).toBe(1)
    expect(await compte(lyon)).toBe(1)
    // Sans SIREN declare, rien ne se compare a rien.
    expect(await compte(bruno)).toBe(0)
  })
})

describe('le locataire retrouve son agence', () => {
  let dossier: string

  async function verifier(id: string) {
    await redevenirProprietaire(db)
    await db.query(
      `update public.agences set siren = '552100554', carte_pro = 'CPI 7501 2024 000 000 001' where id = $1`,
      [id],
    )
    await db.query(
      `update public.agences set statut = 'verifiee', verifiee_le = now(), controle_renforce_le = now() where id = $1`,
      [id],
    )
  }

  beforeEach(async () => {
    dossier = randomUUID()
    await db.query(
      "insert into dossiers(id,email_locataire,statut,expire_le) values($1,'loc@example.invalid','depot_en_cours',now()+interval '5 days')",
      [dossier],
    )
  })

  const agenceDuDossier = async () => {
    await redevenirProprietaire(db)
    return (
      await db.query<{ agence_id: string | null }>('select agence_id from dossiers where id = $1', [
        dossier,
      ])
    ).rows[0]!.agence_id
  }

  test('le domaine d un fournisseur grand public ne designe aucune agence', async () => {
    await verifier(await creer(ANNE, 'Anne Immobilier'))
    await verifier(await creer(BRUNO, 'Bruno Gestion'))
    await devenirPorteur(db, dossier, 'locataire')
    expect(await refus("select rattacher_mon_dossier('gmail.com')")).toContain('introuvable')
    expect(await agenceDuDossier()).toBeNull()
  })

  test('l adresse entiere designe l agence independante, et elle seule', async () => {
    const anne = await creer(ANNE, 'Anne Immobilier')
    await verifier(anne)
    await verifier(await creer(BRUNO, 'Bruno Gestion'))
    await devenirPorteur(db, dossier, 'locataire')
    const { rows } = await db.query<{ nom: string }>(
      "select rattacher_mon_dossier('  Anne.Immo@Gmail.com ') as nom",
    )
    expect(rows[0]!.nom).toBe('Anne Immobilier')
    expect(await agenceDuDossier()).toBe(anne)
  })

  test('une agence independante non verifiee reste introuvable', async () => {
    await creer(ANNE, 'Anne Immobilier')
    await devenirPorteur(db, dossier, 'locataire')
    expect(await refus("select rattacher_mon_dossier('anne.immo@gmail.com')")).toContain(
      'introuvable',
    )
  })

  test('une agence a domaine se retrouve toujours par son domaine, pas par une adresse', async () => {
    const lyon = await creer(MARIE, 'Agence Lyon 3')
    await verifier(lyon)
    await devenirPorteur(db, dossier, 'locataire')
    expect(await refus("select rattacher_mon_dossier('marie@agence-lyon3.fr')")).toContain(
      'introuvable',
    )
    await devenirPorteur(db, dossier, 'locataire')
    await db.query("select rattacher_mon_dossier('agence-lyon3.fr')")
    expect(await agenceDuDossier()).toBe(lyon)
  })
})

describe('la console d exploitation', () => {
  const EXPLOITANT = 'e5555555-5555-4555-8555-555555555555'

  async function demandeActivee(qui: string, nom: string) {
    const id = await creer(qui, nom)
    await db.query(
      `update public.agences set siren = '552100554', carte_pro = 'CPI 7501 2024 000 000 001',
              activation_demandee_le = now() where id = $1`,
      [id],
    )
    return id
  }

  beforeEach(async () => {
    await db.query(
      "insert into auth.users (id, email, email_confirmed_at) values ($1, 'exploitant@cloison.invalid', now())",
      [EXPLOITANT],
    )
    await db.query('insert into public.exploitants (utilisateur_id) values ($1)', [EXPLOITANT])
  })

  test('activer une agence independante exige de decrire le controle renforce', async () => {
    const id = await demandeActivee(ANNE, 'Anne Immobilier')
    await devenir(db, 'authenticated', EXPLOITANT)
    for (const motif of ['null', `'ok'`]) {
      expect(
        await refus(
          `select public.exploitation_decider_agence('${id}', 'verifier', 'decouverte', ${motif})`,
        ),
      ).toContain('Controle renforce a decrire')
    }
    const { rows } = await db.query<{ statut: string }>(
      `select public.exploitation_decider_agence($1, 'verifier', 'decouverte', $2) as statut`,
      [id, 'Rappel au 04 72 00 00 00, numero du fichier CCI'],
    )
    expect(rows[0]!.statut).toBe('verifiee')

    await redevenirProprietaire(db)
    const { rows: apres } = await db.query<{ controle: boolean; motif: string | null }>(
      `select a.controle_renforce_le is not null as controle,
              (select j.details->>'motif' from public.journal_exploitation j
                where j.action = 'agence_verifiee' and j.cible = a.id::text) as motif
         from public.agences a where a.id = $1`,
      [id],
    )
    expect(apres).toEqual([
      { controle: true, motif: 'Rappel au 04 72 00 00 00, numero du fichier CCI' },
    ])
  })

  test('une agence a domaine s active toujours sans motif', async () => {
    const id = await demandeActivee(MARIE, 'Agence Lyon 3')
    await devenir(db, 'authenticated', EXPLOITANT)
    const { rows } = await db.query<{ statut: string }>(
      `select public.exploitation_decider_agence($1, 'verifier', 'decouverte') as statut`,
      [id],
    )
    expect(rows[0]!.statut).toBe('verifiee')
  })

  test('la fiche dit l adresse, le controle et le SIREN partage', async () => {
    const anne = await demandeActivee(ANNE, 'Anne Immobilier')
    const lyon = await demandeActivee(MARIE, 'Agence Lyon 3')
    await devenir(db, 'authenticated', EXPLOITANT)
    const fiche = async (id: string) =>
      (
        await db.query<{ f: Record<string, unknown> }>(
          'select public.exploitation_agence($1) as f',
          [id],
        )
      ).rows[0]!.f
    expect(await fiche(anne)).toMatchObject({
      adresse_independante: 'anne.immo@gmail.com',
      controle_renforce_le: null,
      autres_agences_du_siren: 1,
    })
    expect(await fiche(lyon)).toMatchObject({
      adresse_independante: null,
      autres_agences_du_siren: 1,
    })
  })
})
