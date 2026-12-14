import { createHash, randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'

import { diagnostiquerPaiement } from '../scripts/diagnostic-paiement.mjs'
import { baseDEssai, devenir, redevenirProprietaire, refus } from './base'

/**
 * Les deux registres prives, atteints par la console : memes regles que par
 * les scripts administratifs, avec un operateur authentifie et une ligne de
 * journal par inscription.
 */

let db: PGlite
const exploitant = '20000000-0000-4000-8000-000000000001'
const inconnu = '20000000-0000-4000-8000-000000000002'
const dossier = '20000000-0000-4000-8000-0000000000d0'
const preuve = createHash('sha256').update('compte rendu fictif').digest('hex')
const RECU = '2026-01-01T00:00:00Z'
const REPONSE = '2026-02-01T00:00:00Z'
const EFFACER = '2031-01-01T00:00:00Z'

async function journal() {
  await redevenirProprietaire(db)
  const { rows } = await db.query<{ action: string; cible: string; details: unknown }>(
    'select action, cible, details from public.journal_exploitation order by id',
  )
  await devenir(db, 'authenticated', exploitant)
  return rows
}

beforeAll(async () => {
  db = await baseDEssai()
  await db.exec(`
    insert into auth.users(id, email, email_confirmed_at) values
      ('${exploitant}', 'exploitant@cloison.invalid', now()),
      ('${inconnu}', 'autre@ailleurs.invalid', now());
    insert into public.exploitants(utilisateur_id) values ('${exploitant}');
  `)
})
afterAll(async () => {
  await db.close()
})
beforeEach(async () => {
  await redevenirProprietaire(db)
  await db.exec(`
    alter table public.journal_exploitation disable trigger journal_exploitation_immuable;
    delete from public.journal_exploitation;
    alter table public.journal_exploitation enable trigger journal_exploitation_immuable;
    alter table public.suivi_demandes_droits disable trigger droits_etapes_immuables;
    delete from public.suivi_demandes_droits;
    alter table public.suivi_demandes_droits enable trigger droits_etapes_immuables;
    truncate public.decisions_paiements;
    delete from public.evenements_paiements; delete from public.rapprochements_paiements;
    delete from public.registre_paiements; delete from public.sessions_paiement;
    delete from public.dossiers;
  `)
  await db.query(
    "insert into public.dossiers(id, email_locataire) values ($1, 'prive@example.invalid')",
    [dossier],
  )
  await db.query(
    "insert into public.sessions_paiement(dossier_id, session_ref) values ($1, 'cs_console')",
    [dossier],
  )
  await db.query(
    `select public.enregistrer_paiement_locataire('evt_console', 'cs_console', 'pi_console', $1,
       900, 'eur', 'locataire-2026-09-04', now())`,
    [dossier],
  )
  await db.exec(
    "update public.registre_paiements set anomalie = true where reference_session = 'cs_console'",
  )
  await devenir(db, 'authenticated', exploitant)
})

function etape(
  demande: string,
  etat: string,
  precedente: string | null,
  operation = randomUUID(),
  suite = false,
) {
  return db
    .query<{ cree: boolean }>(
      `select public.exploitation_droits_consigner($1, $2, $3, $4, $5, $6, $7, $8, $9) as cree`,
      suite
        ? [operation, demande, precedente, null, etat, null, null, null, preuve]
        : [operation, demande, precedente, 'acces', etat, RECU, REPONSE, EFFACER, preuve],
    )
    .then((r) => ({ operation, cree: r.rows[0]!.cree }))
}

test('aucun role de l API ne touche les registres, avant comme apres', async () => {
  for (const role of ['anon', 'authenticated', 'serveur'] as const) {
    await devenir(db, role, exploitant)
    for (const table of ['suivi_demandes_droits', 'decisions_paiements', 'registre_paiements']) {
      expect(await refus(db, `select * from public.${table}`), `${role}/${table}`).toMatch(
        /permission denied/,
      )
    }
  }
  for (const role of ['anon', 'porteur_lien', 'serveur', 'service_role', 'depot_piece']) {
    for (const fonction of [
      'exploitation_droits(text)',
      'exploitation_droits_demande(uuid)',
      'exploitation_droits_consigner(uuid,uuid,uuid,text,text,timestamptz,timestamptz,timestamptz,text)',
      'exploitation_paiements()',
      'exploitation_paiement(text)',
      'exploitation_paiement_decider(uuid,text,text,text,timestamptz)',
    ]) {
      const { rows } = await db.query<{ autorise: boolean }>(
        `select has_function_privilege($1, $2, 'execute') as autorise`,
        [role, `public.${fonction}`],
      )
      expect(rows[0]?.autorise, `${role} / ${fonction}`).toBe(false)
    }
  }
})

test.each([
  ['un compte qui n est pas exploitant', inconnu, 'aal2'],
  ['l exploitant sans second facteur', exploitant, 'aal1'],
])('%s est refuse sur les six fonctions', async (_nom, sub, aal) => {
  await db.exec('set role authenticated')
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ role: 'authenticated', sub, aal }),
  ])
  const demande = randomUUID()
  for (const appel of [
    'select * from public.exploitation_droits()',
    `select public.exploitation_droits_demande('${demande}')`,
    `select public.exploitation_droits_consigner('${randomUUID()}', '${demande}', null, 'acces',
       'recue', '${RECU}', '${REPONSE}', '${EFFACER}', '${preuve}')`,
    'select * from public.exploitation_paiements()',
    `select public.exploitation_paiement('cs_console')`,
    `select public.exploitation_paiement_decider('${randomUUID()}', 'cs_console', 'justifie',
       '${preuve}', now())`,
  ]) {
    expect(await refus(db, appel), appel).toMatch(/Console reservee a l exploitant/)
  }
  await redevenirProprietaire(db)
  expect((await db.query('select 1 from public.suivi_demandes_droits')).rows).toEqual([])
  expect((await db.query('select 1 from public.decisions_paiements')).rows).toEqual([])
  expect((await db.query('select 1 from public.journal_exploitation')).rows).toEqual([])
})

test('une demande suit sa chaine, au nom de l exploitant, une ligne de journal par etape', async () => {
  const demande = randomUUID()
  const recue = await etape(demande, 'recue', null)
  expect(recue.cree).toBe(true)
  const enCours = await etape(demande, 'en_cours', recue.operation, randomUUID(), true)
  expect(enCours.cree).toBe(true)

  const { rows: liste } = await db.query<Record<string, unknown>>(
    'select demande, operation, nature, etat, en_retard from public.exploitation_droits()',
  )
  expect(liste).toEqual([
    { demande, operation: enCours.operation, nature: 'acces', etat: 'en_cours', en_retard: true },
  ])

  const { rows } = await db.query<{ d: { derniere: string; etapes: Record<string, unknown>[] } }>(
    'select public.exploitation_droits_demande($1) as d',
    [demande],
  )
  const detail = rows[0]!.d
  expect(detail.derniere).toBe(enCours.operation)
  expect(detail.etapes.map((e) => [e.etat, e.operateur, e.operateur_email, e.nature])).toEqual([
    ['recue', exploitant, 'exploitant@cloison.invalid', 'acces'],
    ['en_cours', exploitant, 'exploitant@cloison.invalid', 'acces'],
  ])
  // La suite a repris la reception et les echeances de l'etape precedente.
  expect(new Date(String(detail.etapes[1]!.recu_le)).toISOString()).toBe(
    new Date(RECU).toISOString(),
  )
  expect(await journal()).toEqual([
    {
      action: 'droits_etape',
      cible: demande,
      details: { operation: recue.operation, nature: 'acces', etat: 'recue' },
    },
    {
      action: 'droits_etape',
      cible: demande,
      details: { operation: enCours.operation, nature: 'acces', etat: 'en_cours' },
    },
    { action: 'droits_consultes', cible: demande, details: {} },
  ])
})

test('rejouer une etape n inscrit ni ligne ni trace, diverger echoue', async () => {
  const demande = randomUUID()
  const recue = await etape(demande, 'recue', null)
  expect((await etape(demande, 'recue', null, recue.operation)).cree).toBe(false)
  expect(
    await refus(
      db,
      `select public.exploitation_droits_consigner('${recue.operation}', '${demande}', null,
         'effacement', 'recue', '${RECU}', '${REPONSE}', '${EFFACER}', '${preuve}')`,
    ),
  ).toMatch(/divergente/)
  expect((await journal()).map((l) => l.action)).toEqual(['droits_etape'])
})

test('le declencheur du registre reste seul juge des transitions', async () => {
  const demande = randomUUID()
  expect(
    await refus(
      db,
      `select public.exploitation_droits_consigner('${randomUUID()}', '${demande}', null, 'acces',
         'en_cours', '${RECU}', '${REPONSE}', '${EFFACER}', '${preuve}')`,
    ),
  ).toMatch(/premiere etape est une reception/)
  const recue = await etape(demande, 'recue', null)
  await expect(etape(demande, 'clos', recue.operation, randomUUID(), true)).rejects.toThrow(
    /Transition administrative invalide/,
  )
  const suite = await etape(demande, 'repondu', recue.operation, randomUUID(), true)
  // Une seconde suite sur la meme revision : obsolete.
  await expect(etape(demande, 'en_cours', recue.operation, randomUUID(), true)).rejects.toThrow(
    /obsolete/,
  )
  await expect(etape(demande, 'en_cours', randomUUID(), randomUUID(), true)).rejects.toThrow(
    /obsolete/,
  )
  await etape(demande, 'clos', suite.operation, randomUUID(), true)
  expect((await db.query('select * from public.exploitation_droits()')).rows).toEqual([])
  expect(
    (await db.query<{ etat: string }>(`select etat from public.exploitation_droits('tous')`)).rows,
  ).toEqual([{ etat: 'clos' }])
  expect(await refus(db, `select * from public.exploitation_droits('autre')`)).toMatch(
    /Filtre inconnu/,
  )
  expect(await refus(db, `select public.exploitation_droits_demande('${randomUUID()}')`)).toMatch(
    /Suivi introuvable/,
  )
  expect(
    await refus(
      db,
      `select public.exploitation_droits_consigner('${randomUUID()}', '${randomUUID()}', null,
         'acces', 'recue', '${RECU}', '${REPONSE}', '${EFFACER}', 'pas-une-empreinte')`,
    ),
  ).toMatch(/Etape invalide/)
})

test('la file des paiements liste l anomalie, sans decision d abord', async () => {
  const { rows } = await db.query<Record<string, unknown>>(
    `select reference_session, montant_cents, devise, derniere_decision, decisions
       from public.exploitation_paiements()`,
  )
  expect(rows).toEqual([
    {
      reference_session: 'cs_console',
      montant_cents: 900,
      devise: 'eur',
      derniere_decision: null,
      decisions: 0,
    },
  ])
})

test('le diagnostic de la console a la forme de celui du script', async () => {
  const { rows } = await db.query<{ d: Record<string, unknown> }>(
    `select public.exploitation_paiement('cs_console') as d`,
  )
  const console_ = rows[0]!.d
  await redevenirProprietaire(db)
  const script = (await diagnostiquerPaiement(db, 'cs_console')) as unknown as Record<
    string,
    unknown[]
  >
  await devenir(db, 'authenticated', exploitant)
  expect(Object.keys(console_).sort()).toEqual(Object.keys(script).sort())
  expect(console_.version).toBe(1)
  expect(console_.reference_session).toBe('cs_console')
  for (const partie of [
    'reservation',
    'registre',
    'observations',
    'evenements',
    'sessions_associees',
    'tentatives',
    'tarifs',
  ]) {
    const lues = console_[partie] as Record<string, unknown>[]
    expect(lues.length, partie).toBe(script[partie]!.length)
    if (lues.length)
      expect(Object.keys(lues[0]!).sort(), partie).toEqual(
        Object.keys(script[partie]![0] as object).sort(),
      )
  }
  expect((console_.registre as { anomalie: boolean }[])[0]?.anomalie).toBe(true)
  expect(JSON.stringify(console_)).not.toContain('prive@example.invalid')
  expect((await journal()).map((l) => [l.action, l.cible])).toEqual([
    ['paiement_consulte', 'cs_console'],
  ])
  expect(await refus(db, `select public.exploitation_paiement('cs_inconnue')`)).toMatch(
    /Session inconnue/,
  )
  expect(await refus(db, `select public.exploitation_paiement('pas une reference')`)).toMatch(
    /Reference invalide/,
  )
})

test('une decision s inscrit au nom de l exploitant, se rejoue sans doublon et n acquitte rien', async () => {
  const operation = randomUUID()
  const observe = new Date(Date.now() - 60_000).toISOString()
  const decider = (decision: string, op = operation) =>
    db.query<{ cree: boolean }>(
      `select public.exploitation_paiement_decider($1, 'cs_console', $2, $3, $4) as cree`,
      [op, decision, preuve, observe],
    )
  expect((await decider('a_examiner')).rows[0]?.cree).toBe(true)
  expect((await decider('a_examiner')).rows[0]?.cree).toBe(false)
  await expect(decider('justifie')).rejects.toThrow(/divergente/)
  await expect(decider('acquitte', randomUUID())).rejects.toThrow(/check constraint/)
  await expect(
    db.query(`select public.exploitation_paiement_decider($1, 'cs_absente', 'justifie', $2, $3)`, [
      randomUUID(),
      preuve,
      observe,
    ]),
  ).rejects.toThrow(/Session administrative inconnue/)

  const { rows: file } = await db.query<Record<string, unknown>>(
    'select derniere_decision, decisions from public.exploitation_paiements()',
  )
  expect(file).toEqual([{ derniere_decision: 'a_examiner', decisions: 1 }])

  await redevenirProprietaire(db)
  const { rows } = await db.query<Record<string, unknown>>(
    'select operateur, decision, rapport_sha256 from public.decisions_paiements',
  )
  expect(rows).toEqual([{ operateur: exploitant, decision: 'a_examiner', rapport_sha256: preuve }])
  const { rows: registre } = await db.query<{ anomalie: boolean }>(
    'select anomalie from public.registre_paiements',
  )
  expect(registre).toEqual([{ anomalie: true }])
  await devenir(db, 'authenticated', exploitant)
  expect(await journal()).toEqual([
    {
      action: 'paiement_decision',
      cible: 'cs_console',
      details: { operation, decision: 'a_examiner' },
    },
  ])
})

test('la synthese compte les trois files', async () => {
  const demande = randomUUID()
  await etape(demande, 'recue', null)
  const { rows } = await db.query<{ s: Record<string, unknown> }>(
    'select public.exploitation_synthese() as s',
  )
  expect(rows[0]?.s).toMatchObject({
    droits_ouverts: 1,
    droits_en_retard: 1,
    paiements_a_examiner: 1,
    activations_en_attente: 0,
  })
})
