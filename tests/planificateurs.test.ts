import { expect, test, vi } from 'vitest'
import {
  TACHES,
  evaluerTache,
  lireEtapesEnEchec,
  lirePassages,
  observerTache,
} from '@/lib/exploitation/planificateurs.mjs'
// @ts-expect-error Programme Node autonome.
import { verifierPlanificateurs } from '../scripts/verifier-planificateurs.mjs'

/**
 * La lecture des passages planifiés chez GitHub.
 *
 * Ce qui compte : une tâche qui ne tourne plus, qui échoue ou qui est
 * désactivée est nommée ; un passage manuel ne masque pas un planificateur
 * arrêté ; une réponse douteuse n'est jamais un vert ; le jeton ne part que
 * vers api.github.com.
 */

const MAINTENANT = Date.parse('2026-11-24T12:00:00Z')
const JETON = 'ghs_jetonfictifjetonfictifjeton'
const ilYA = (minutes: number) =>
  new Date(MAINTENANT - minutes * 60000).toISOString().replace('.000Z', 'Z')
const passage = (minutes: number, conclusion: string | null = 'success', event = 'schedule') => ({
  id: 1000 + Math.abs(minutes),
  status: conclusion === null ? 'in_progress' : 'completed',
  conclusion,
  event,
  created_at: ilYA(minutes),
  // GitHub rend bien d'autres champs : ils sont ignorés.
  repository: { full_name: 'exemple/depot', private: false },
})
const reponse = (...runs: unknown[]) => ({ total_count: runs.length, workflow_runs: runs })
const etat = (...runs: unknown[]) =>
  evaluerTache(lirePassages(reponse(...runs)), TACHES.maintenance, MAINTENANT).etat

test('des passages dans la journée dont un réussi : conforme, avec ses deux repères', () => {
  expect(
    evaluerTache(
      lirePassages(reponse(passage(5, 'failure'), passage(20), passage(35))),
      TACHES.maintenance,
      MAINTENANT,
    ),
  ).toEqual({
    etat: 'conforme',
    dernier_passage: '2026-11-24T11:55:00.000Z',
    derniere_reussite: '2026-11-24T11:40:00.000Z',
    passage_en_echec: null,
  })
  // Un échec isolé au milieu de réussites n'alerte pas.
  expect(etat(passage(5, 'failure'), passage(20))).toBe('conforme')
  // Un passage en cours prouve que le planificateur tourne.
  expect(etat(passage(1, null), passage(800))).toBe('conforme')
  // GitHub ne lance en pratique que toutes les cinq à quatorze heures.
  expect(etat(passage(14 * 60))).toBe('conforme')
})

test('aucun passage planifié depuis un jour : absente', () => {
  expect(etat()).toBe('absente')
  expect(etat(passage(1441), passage(2000))).toBe('absente')
  expect(etat(passage(1440))).toBe('conforme')
})

test('un passage manuel ou déclenché par la CI ne masque pas un planificateur arrêté', () => {
  expect(etat(passage(2, 'success', 'workflow_dispatch'), passage(2000))).toBe('absente')
  expect(etat(passage(2, 'success', 'workflow_run'), passage(2000))).toBe('absente')
})

test('un passage entièrement ignoré ne compte pas comme un passage', () => {
  expect(etat(passage(2, 'skipped'), passage(2000))).toBe('absente')
})

test('des passages mais aucune réussite depuis trois jours : en échec, avec le passage à examiner', () => {
  expect(etat(passage(5, 'failure'), passage(20, 'failure'))).toBe('en_echec')
  expect(etat(passage(5, 'failure'), passage(4321))).toBe('en_echec')
  // Le 15 décembre 2026 : un seul passage du jour, en 503, après une réussite de la
  // veille. Le secours existe et réussissait hier : la supervision ne doit pas rougir.
  expect(etat(passage(575, 'failure'), passage(1850))).toBe('conforme')
  expect(etat(passage(5, 'failure'), passage(4320))).toBe('conforme')
  // Un délai de réussite plus court que le retard de passage n'a pas de sens.
  expect(() => evaluerTache([], { retardMinutes: 1440, reussiteMinutes: 60 }, MAINTENANT)).toThrow()
  for (const conclusion of ['cancelled', 'timed_out', 'startup_failure', 'neutral'])
    expect(etat(passage(5, conclusion))).toBe('en_echec')
  expect(etat(passage(5, null))).toBe('en_echec')
  // Le passage nommé est le dernier en échec, pas un passage encore en cours.
  expect(
    evaluerTache(
      lirePassages(reponse(passage(1, null), passage(60, 'failure'), passage(700, 'failure'))),
      TACHES.supervision,
      MAINTENANT,
    ).passage_en_echec,
  ).toBe(1060)
})

test('la maintenance et les actes tolèrent un jour : GitHub y est le planificateur de secours', () => {
  for (const nom of ['maintenance', 'actes'] as const) {
    const selon = (minutes: number) =>
      evaluerTache(lirePassages(reponse(passage(minutes))), TACHES[nom], MAINTENANT).etat
    expect(selon(1440)).toBe('conforme')
    expect(selon(1441)).toBe('absente')
  }
})

test('la supervision ne tolère que trois heures : un trou d’une demi-journée n’est plus un vert', () => {
  const selon = (minutes: number, conclusion = 'success') =>
    evaluerTache(
      lirePassages(reponse(passage(minutes, conclusion))),
      TACHES.supervision,
      MAINTENANT,
    ).etat
  expect(selon(180)).toBe('conforme')
  expect(selon(181)).toBe('absente')
  // La cadence réelle de GitHub seul, cinq à quatorze heures, est une anomalie.
  expect(selon(5 * 60)).toBe('absente')
  expect(selon(26 * 60)).toBe('absente')
  expect(selon(60, 'failure')).toBe('en_echec')
})

test('un passage déclenché par pg_cron compte pour la supervision, pas pour les autres tâches', async () => {
  // GitHub filtre par événement : une lecture par événement attendu.
  const appeler = vi.fn(async (adresse: string) =>
    json(
      adresse.includes('event=workflow_dispatch')
        ? reponse(passage(50, 'success', 'workflow_dispatch'))
        : adresse.includes('/runs?')
          ? reponse(passage(700))
          : { state: 'active' },
    ),
  )
  const options = { maintenant: MAINTENANT, appeler: appeler as unknown as typeof fetch }
  const bilan = await observerTache('supervision', options)
  expect(bilan.etat).toBe('conforme')
  expect(bilan.dernier_passage).toBe('2026-11-24T11:10:00.000Z')
  expect(appeler.mock.calls.map(([adresse]) => adresse)).toEqual([
    'https://api.github.com/repos/Lounes-M/Cloison/actions/workflows/supervision.yml/runs?event=schedule&per_page=10',
    'https://api.github.com/repos/Lounes-M/Cloison/actions/workflows/supervision.yml/runs?event=workflow_dispatch&per_page=10',
  ])
  // Un passage déclenché par la CI n'est jamais compté, même s'il se glisse dans la réponse.
  expect(
    lirePassages(reponse(passage(2, 'success', 'workflow_run')), TACHES.supervision.evenements),
  ).toEqual([])
  expect(TACHES.maintenance.evenements).toEqual(['schedule'])
  expect(TACHES.actes.evenements).toEqual(['schedule'])
})

test('le passage en cours est écarté : il ne prouve pas sa propre cadence', async () => {
  const appeler = (async (adresse: string) =>
    json(
      adresse.includes('event=schedule')
        ? reponse(passage(1, null), passage(400))
        : adresse.includes('/runs?')
          ? reponse()
          : { state: 'active' },
    )) as unknown as typeof fetch
  const options = { maintenant: MAINTENANT, appeler }
  expect((await observerTache('supervision', options)).etat).toBe('en_echec')
  expect((await observerTache('supervision', { ...options, sauf: 1001 })).etat).toBe('absente')
  for (const sauf of [0, -1, 1.5, NaN])
    await expect(observerTache('supervision', { ...options, sauf })).rejects.toThrow(
      'Planificateur illisible',
    )
})

test('une réponse douteuse est illisible, jamais un vert', () => {
  for (const valeur of [
    null,
    [],
    {},
    { workflow_runs: 'aucun' },
    reponse(null),
    reponse({ ...passage(5), created_at: 'hier' }),
    reponse({ ...passage(5), created_at: '2026-11-24 11:55:00' }),
    reponse({ ...passage(5), status: 1 }),
    reponse({ ...passage(5), conclusion: 1 }),
    reponse({ ...passage(5), event: undefined }),
    reponse({ ...passage(5), id: 'abc' }),
    reponse({ ...passage(5), id: 0 }),
    reponse(...Array.from({ length: 101 }, () => passage(5))),
  ])
    expect(() => lirePassages(valeur)).toThrow('Planificateur illisible')
  // Un passage daté du futur : horloge ou réponse douteuse.
  expect(() =>
    evaluerTache(lirePassages(reponse(passage(-10))), TACHES.maintenance, MAINTENANT),
  ).toThrow('Planificateur illisible')
  expect(() => evaluerTache([], { retardMinutes: 0 }, MAINTENANT)).toThrow()
  expect(() => evaluerTache([], TACHES.maintenance, NaN)).toThrow()
})

const json = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { 'Content-Type': 'application/json' } })

test('la lecture part vers api.github.com, sans redirection, avec le jeton en en-tête seulement', async () => {
  const appeler = vi.fn(async () => json(reponse(passage(5))))
  const bilan = await observerTache('maintenance', {
    jeton: JETON,
    maintenant: MAINTENANT,
    appeler: appeler as unknown as typeof fetch,
  })
  expect(bilan.etat).toBe('conforme')
  expect(appeler).toHaveBeenCalledOnce()
  const [adresse, options] = appeler.mock.calls[0] as unknown as [string, RequestInit]
  expect(adresse).toBe(
    'https://api.github.com/repos/Lounes-M/Cloison/actions/workflows/maintenance.yml/runs?event=schedule&per_page=10',
  )
  expect(adresse).not.toContain(JETON)
  expect(options.redirect).toBe('error')
  expect(options.signal).toBeInstanceOf(AbortSignal)
  expect((options.headers as Record<string, string>).Authorization).toBe(`Bearer ${JETON}`)
})

test('sans jeton, aucune autorisation n’est envoyée', async () => {
  const appeler = vi.fn(async () => json(reponse(passage(5))))
  await observerTache('supervision', {
    maintenant: MAINTENANT,
    appeler: appeler as unknown as typeof fetch,
  })
  const [, options] = appeler.mock.calls[0] as unknown as [string, RequestInit]
  expect(Object.keys(options.headers as object)).not.toContain('Authorization')
})

test('une tâche en anomalie est dite désactivée quand GitHub le déclare', async () => {
  for (const [state, attendu] of [
    ['active', 'absente'],
    ['disabled_inactivity', 'desactivee'],
    ['disabled_manually', 'desactivee'],
  ] as const) {
    const appeler = vi.fn(async (adresse: string) =>
      json(adresse.includes('/runs?') ? reponse(passage(3000)) : { state }),
    )
    const bilan = await observerTache('actes', {
      maintenant: MAINTENANT,
      appeler: appeler as unknown as typeof fetch,
    })
    expect(bilan.etat).toBe(attendu)
    expect(appeler.mock.calls[1]![0]).toBe(
      'https://api.github.com/repos/Lounes-M/Cloison/actions/workflows/actes.yml',
    )
  }
})

test('une erreur HTTP, un réseau coupé ou un corps invalide sont illisibles', async () => {
  const cas: (() => Promise<Response>)[] = [
    async () => json({ message: 'rate limit' }, 403),
    async () => json({}, 404),
    async () => {
      throw new Error('DETAIL_RESEAU')
    },
    async () => new Response('pas du json', { status: 200 }),
    async () => new Response(null, { status: 200 }),
    async () => json({ workflow_runs: [{}] }),
  ]
  for (const appeler of cas)
    await expect(
      observerTache('maintenance', {
        maintenant: MAINTENANT,
        appeler: appeler as unknown as typeof fetch,
      }),
    ).rejects.toThrow('Planificateur illisible')
})

test('un jeton GitHub Actions au format long de 2026 est accepté', async () => {
  // Un JWT préfixé d'environ 520 caractères : l'ancienne borne de 255 le refusait
  // avant tout appel, et l'étape de supervision échouait à chaque passage.
  const long = `ghs_${'a'.repeat(170)}.${'B'.repeat(170)}.${'c-_'.repeat(58)}`
  expect(long.length).toBeGreaterThan(500)
  const appeler = vi.fn(async () => json({ workflow_runs: [] }))
  await observerTache('maintenance', {
    jeton: long,
    maintenant: MAINTENANT,
    appeler: appeler as unknown as typeof fetch,
  }).catch(() => {})
  expect(appeler).toHaveBeenCalled()
  await expect(
    observerTache('maintenance', {
      jeton: 'a'.repeat(2049),
      maintenant: MAINTENANT,
      appeler: vi.fn() as unknown as typeof fetch,
    }),
  ).rejects.toThrow('Planificateur illisible')
})

test('un dépôt, une tâche ou un jeton mal formés ne déclenchent aucun appel', async () => {
  const appeler = vi.fn()
  const options = { maintenant: MAINTENANT, appeler: appeler as unknown as typeof fetch }
  await expect(
    observerTache('maintenance', { ...options, depot: 'intrus.invalid/a/b' }),
  ).rejects.toThrow()
  await expect(observerTache('maintenance', { ...options, depot: '../../autre' })).rejects.toThrow()
  await expect(observerTache('constructor' as never, options)).rejects.toThrow()
  await expect(observerTache('maintenance', { ...options, jeton: 'a b\r\nX: y' })).rejects.toThrow()
  expect(appeler).not.toHaveBeenCalled()
})

test('la supervision vérifie la maintenance et les actes, et refuse sans contexte GitHub', async () => {
  const appeler = vi.fn(async (adresse: string) =>
    json(
      adresse.includes('/runs?')
        ? reponse(adresse.includes('actes.yml') ? passage(2000) : passage(5))
        : { state: 'active' },
    ),
  )
  const env = { GITHUB_REPOSITORY: 'Lounes-M/Cloison', GITHUB_TOKEN: JETON, GITHUB_RUN_ID: '99' }
  const bilan = await verifierPlanificateurs(env, { maintenant: MAINTENANT, appeler })
  expect(bilan.conforme).toBe(false)
  expect(bilan.taches.maintenance.etat).toBe('conforme')
  expect(bilan.taches.actes.etat).toBe('absente')
  expect(Object.keys(bilan.taches)).toEqual(['maintenance', 'actes', 'supervision'])
  await expect(verifierPlanificateurs({ GITHUB_REPOSITORY: 'a/b' })).rejects.toThrow(
    'Contexte GitHub absent',
  )
  await expect(verifierPlanificateurs({ GITHUB_TOKEN: JETON })).rejects.toThrow(
    'Contexte GitHub absent',
  )
  // Sans l'identifiant du passage en cours, la cadence ne peut pas être jugée.
  for (const GITHUB_RUN_ID of [undefined, '', '0', 'abc'])
    await expect(verifierPlanificateurs({ ...env, GITHUB_RUN_ID })).rejects.toThrow(
      'Contexte GitHub absent',
    )
})

test('le script échoue quand les passages de la supervision s’espacent, pas quand le précédent a échoué', async () => {
  // Le passage en cours (id 1001) vient d'être créé ; le précédent est paramétré.
  const selon = (minutes: number, conclusion = 'success') =>
    verifierPlanificateurs(
      { GITHUB_REPOSITORY: 'Lounes-M/Cloison', GITHUB_TOKEN: JETON, GITHUB_RUN_ID: '1001' },
      {
        maintenant: MAINTENANT,
        appeler: async (adresse: string) =>
          json(
            !adresse.includes('/runs?')
              ? { state: 'active' }
              : !adresse.includes('supervision.yml')
                ? reponse(passage(5))
                : adresse.includes('event=schedule')
                  ? reponse(passage(1, null), passage(minutes, conclusion))
                  : reponse(),
          ),
      },
    )
  expect(await selon(60)).toMatchObject({ conforme: true, espacee: false })
  // Le trou de 26 heures du 2 décembre 2026, et la cadence ordinaire de GitHub seul.
  expect(await selon(26 * 60)).toMatchObject({ conforme: false, espacee: true })
  expect(await selon(5 * 60)).toMatchObject({ conforme: false, espacee: true })
  // Un passage précédent en échec a déjà alerté : le compter bloquerait tous les suivants.
  const apresEchec = await selon(60, 'failure')
  expect(apresEchec).toMatchObject({ conforme: true, espacee: false })
  expect(apresEchec.taches.supervision.etat).toBe('en_echec')
})

test('le script distingue vert, anomalie et lecture impossible', async () => {
  const tout = (minutes: number) =>
    vi.fn(async (adresse: string) =>
      json(adresse.includes('/runs?') ? reponse(passage(minutes)) : { state: 'active' }),
    )
  const env = { GITHUB_REPOSITORY: 'Lounes-M/Cloison', GITHUB_TOKEN: JETON, GITHUB_RUN_ID: '99' }
  expect(
    (await verifierPlanificateurs(env, { maintenant: MAINTENANT, appeler: tout(5) })).conforme,
  ).toBe(true)
  expect(
    (await verifierPlanificateurs(env, { maintenant: MAINTENANT, appeler: tout(5000) })).conforme,
  ).toBe(false)
  await expect(
    verifierPlanificateurs(env, {
      maintenant: MAINTENANT,
      appeler: async () => json({}, 500),
    }),
  ).rejects.toThrow('Planificateur illisible')
})

const jobs = {
  jobs: [
    {
      name: 'parcours-publics',
      conclusion: 'success',
      steps: [{ name: 'Set up job', conclusion: 'success' }],
    },
    {
      name: 'rapport',
      conclusion: 'failure',
      steps: [
        { name: 'Compteurs agreges et anomalies a examiner', conclusion: 'success' },
        { name: 'Derive du schema de production', conclusion: 'failure' },
        { name: 'Post Run actions/setup-node', conclusion: 'skipped' },
      ],
    },
    {
      name: 'alerte',
      conclusion: 'failure',
      steps: [{ name: "Courriel d'alerte sans donnee de dossier", conclusion: 'failure' }],
    },
    { name: 'annule', conclusion: 'failure', steps: [] },
  ],
}

test('les étapes en échec sont nommées « job : étape », et rien d’autre', () => {
  expect(lireEtapesEnEchec(jobs)).toEqual([
    'rapport : Derive du schema de production',
    "alerte : Courriel d'alerte sans donnee de dossier",
    'annule',
  ])
  expect(() => lireEtapesEnEchec({})).toThrow('Planificateur illisible')
  expect(() => lireEtapesEnEchec({ jobs: [null] })).toThrow('Planificateur illisible')
})

test('un nom hors de la liste fermée de caractères n’entre pas dans un courriel', () => {
  const etapes = lireEtapesEnEchec({
    jobs: [
      {
        name: 'rapport',
        conclusion: 'failure',
        steps: [{ name: 'Lien https://intrus.invalid/?a=b', conclusion: 'failure' }],
      },
      { name: 'ligne\nforgee', conclusion: 'failure', steps: [] },
      { name: 'x'.repeat(81), conclusion: 'failure', steps: [] },
      {
        name: 'rapport',
        conclusion: 'failure',
        steps: [{ name: '<script>', conclusion: 'failure' }],
      },
    ],
  })
  expect(etapes).toEqual(['rapport', 'rapport'])
  // Douze lignes au plus.
  expect(
    lireEtapesEnEchec({
      jobs: Array.from({ length: 30 }, (_, i) => ({ name: `job ${i}`, conclusion: 'failure' })),
    }),
  ).toHaveLength(12)
})

test('une tâche en échec rend les étapes de son dernier passage en échec', async () => {
  const appeler = vi.fn(async (adresse: string) =>
    json(
      adresse.includes('/runs?')
        ? reponse(passage(60, 'failure'), passage(700, 'failure'))
        : adresse.includes('/jobs')
          ? jobs
          : { state: 'active' },
    ),
  )
  const bilan = await observerTache('supervision', {
    maintenant: MAINTENANT,
    appeler: appeler as unknown as typeof fetch,
  })
  expect(bilan).toEqual({
    etat: 'en_echec',
    dernier_passage: '2026-11-24T11:00:00.000Z',
    derniere_reussite: null,
    etapes_en_echec: [
      'rapport : Derive du schema de production',
      "alerte : Courriel d'alerte sans donnee de dossier",
      'annule',
    ],
  })
  // Deux lectures de passages (planifiés, déclenchés), l'état du workflow, puis le détail.
  expect(appeler.mock.calls[3]![0]).toBe(
    'https://api.github.com/repos/Lounes-M/Cloison/actions/runs/1060/jobs?per_page=30',
  )
})

test('le détail des étapes peut manquer : l’anomalie reste', async () => {
  const appeler = vi.fn(async (adresse: string) =>
    adresse.includes('/jobs')
      ? json({}, 403)
      : json(adresse.includes('/runs?') ? reponse(passage(60, 'failure')) : { state: 'active' }),
  )
  const bilan = await observerTache('supervision', {
    maintenant: MAINTENANT,
    appeler: appeler as unknown as typeof fetch,
  })
  expect(bilan.etat).toBe('en_echec')
  expect(bilan.etapes_en_echec).toEqual([])
})
