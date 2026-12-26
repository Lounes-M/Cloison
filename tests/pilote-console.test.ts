import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const d = vi.hoisted(() => ({
  exploitant: vi.fn(),
  contexte: vi.fn(),
  rpc: vi.fn(),
  lecture: vi.fn(),
}))
vi.mock('@/lib/exploitation/console/page', () => ({ exploitantOuRefus: d.exploitant }))
vi.mock('@/lib/exploitation/console/contexte', () => ({ contexteExploitation: d.contexte }))

import PagePilote from '@/app/(exploitation)/exploitation/pilote/page'
import { GET } from '@/app/(exploitation)/exploitation/pilote/export/route'
import { reponseConsoleExploitation } from '../scripts/fixture-console-exploitation.mjs'
import {
  DELAIS,
  duree,
  libelleSemaine,
  lireExportPilote,
  lireFenetre,
  lirePilote,
  originesConnues,
  part,
  piloteCSV,
  semainesDeLaFenetre,
  type LignePilote,
} from '@/lib/exploitation/console/pilote'

/**
 * La mesure du parcours cote console : ce que la page et l'export acceptent de
 * la base, et ce qu'ils en montrent. La base elle-meme est eprouvee dans
 * `journal-parcours-sql.test.ts`.
 */

const LOGIS = '11111111-1111-4111-8111-000000000001'
const AUTRE = '11111111-1111-4111-8111-000000000002'

const ZERO = {
  crees: 0,
  origine_agence: 0,
  origine_candidature: 0,
  origine_fiche: 0,
  origine_domaine: 0,
  garants_designes: 0,
  payes: 0,
  premiers_depots: 0,
  complets: 0,
  garants_insuffisants: 0,
  complements: 0,
  pris: 0,
  refuses: 0,
  clos: 0,
  actes_prepares: 0,
  actes_refuses: 0,
  actes_valides: 0,
  actes_signes: 0,
  actes_regles: 0,
  purges_sans_issue: 0,
  en_cours: 0,
  garanties_declarees: 0,
  dossiers_locataire_partages: 0,
  origine_invitation: 0,
  agences_invitees: 0,
  bailleurs_particuliers: 0,
  candidatures_ailleurs: 0,
  dossiers_presentes: 0,
  presentations_refusees: 0,
  ...Object.fromEntries(DELAIS.map((delai) => [delai.cle, null])),
}
const ligne = (valeurs: Partial<LignePilote> = {}): LignePilote =>
  ({ semaine: null, agence_id: null, agence: null, ...ZERO, ...valeurs }) as LignePilote

/** Cinq dossiers : trois chez Logis, un chez Autre, un sans agence. */
const total = ligne({
  crees: 5,
  origine_agence: 2,
  origine_candidature: 1,
  origine_domaine: 1,
  garants_designes: 3,
  payes: 1,
  premiers_depots: 3,
  complets: 2,
  garants_insuffisants: 1,
  complements: 2,
  pris: 1,
  refuses: 1,
  clos: 1,
  actes_prepares: 1,
  actes_valides: 1,
  actes_signes: 1,
  actes_regles: 1,
  purges_sans_issue: 1,
  en_cours: 1,
  h_garant: 4,
  h_depot: 0.5,
  h_complet: 12.5,
  h_creation_complet: 17.5,
  h_decision: 7,
  h_acte: 1,
  h_validation: 2,
  h_signature: 7,
  h_reglement: 60,
  h_total: 40,
})
const cetteSemaine = ligne({
  semaine: '2026-12-14',
  crees: 3,
  origine_agence: 1,
  origine_candidature: 1,
  garants_designes: 2,
  premiers_depots: 2,
  complets: 2,
  pris: 1,
  refuses: 1,
  actes_signes: 1,
  en_cours: 1,
  h_creation_complet: 17.5,
  h_total: 40,
})
const semaineDAvant = ligne({
  semaine: '2026-12-07',
  crees: 2,
  origine_agence: 1,
  origine_domaine: 1,
  garants_designes: 1,
  premiers_depots: 1,
  clos: 1,
  purges_sans_issue: 1,
  complements: 2,
})
const logis = ligne({
  agence_id: LOGIS,
  agence: 'Logis',
  crees: 3,
  origine_agence: 1,
  origine_candidature: 1,
  origine_domaine: 1,
  complets: 2,
  pris: 1,
  refuses: 1,
  actes_signes: 1,
  purges_sans_issue: 1,
  h_creation_complet: 17.5,
  h_decision: 7,
  h_total: 40,
})
const autre = ligne({ agence_id: AUTRE, agence: 'Autre', crees: 1, origine_agence: 1, clos: 1 })
const sansAgence = ligne({ crees: 1, en_cours: 1 })
/** Les deux semaines de Logis, quand la lecture est filtree sur cette agence. */
const semainesLogis = [
  ligne({ ...cetteSemaine, agence_id: LOGIS, agence: 'Logis', crees: 2, en_cours: 0 }),
  ligne({
    semaine: '2026-12-07',
    agence_id: LOGIS,
    agence: 'Logis',
    crees: 1,
    purges_sans_issue: 1,
  }),
]

const rapport = (valeurs: Record<string, unknown> = {}) => ({
  genere_le: '2026-12-16T10:30:00.123456+00:00',
  semaines: 12,
  depuis: '2026-09-28',
  agence: null,
  total,
  par_semaine: [cetteSemaine, semaineDAvant],
  par_agence: [logis, autre, sansAgence],
  ...valeurs,
})

describe('ce que la console accepte de la base', () => {
  test('un rapport coherent est rendu tel quel', () => {
    expect(lirePilote(rapport())).toEqual(rapport())
    expect(lirePilote(rapport({ total: ligne(), par_semaine: [], par_agence: [] }))).not.toBeNull()
  })

  test.each([
    ['rien', null],
    ['un tableau', []],
    ['un compteur negatif', rapport({ total: { ...total, pris: -1 } })],
    ['un compteur decimal', rapport({ total: { ...total, pris: 1.5 } })],
    ['un compteur en texte', rapport({ total: { ...total, pris: '1' } })],
    ['un compteur absent', rapport({ total: { ...total, pris: undefined } })],
    ['un delai negatif', rapport({ total: { ...total, h_total: -1 } })],
    ['un delai de plus de trois ans', rapport({ total: { ...total, h_total: 30000 } })],
    ['une date de generation illisible', rapport({ genere_le: 'hier' })],
    ['une fenetre hors bornes', rapport({ semaines: 105 })],
    ['un debut de fenetre illisible', rapport({ depuis: '28/09/2026' })],
    ['une agence qui n est pas un identifiant', rapport({ agence: 'logis' })],
    ['plus d etapes franchies que de dossiers', rapport({ total: { ...total, complets: 6 } })],
    [
      'plus de garanties declarees que de dossiers',
      rapport({ total: { ...total, garanties_declarees: 6 } }),
    ],
    [
      'plus de dossiers de locataire partages que de dossiers',
      rapport({ total: { ...total, dossiers_locataire_partages: 6 } }),
    ],
    ['un compteur recent negatif', rapport({ total: { ...total, garanties_declarees: -1 } })],
    [
      'un compteur recent en texte',
      rapport({ total: { ...total, dossiers_locataire_partages: '2' } }),
    ],
    ['plus d origines que de dossiers', rapport({ total: { ...total, origine_agence: 4 } })],
    [
      'plus d origines que de dossiers, invitations comprises',
      rapport({ total: { ...total, origine_invitation: 2 } }),
    ],
    [
      'plus d agences invitees que de dossiers',
      rapport({ total: { ...total, agences_invitees: 6 } }),
    ],
    [
      'plus de bailleurs particuliers que de dossiers',
      rapport({ total: { ...total, bailleurs_particuliers: 6 } }),
    ],
    ['un compteur d invitation decimal', rapport({ total: { ...total, agences_invitees: 1.5 } })],
    [
      'plus de candidatures ouvertes depuis une autre que de dossiers',
      rapport({ total: { ...total, candidatures_ailleurs: 6 } }),
    ],
    [
      'plus de dossiers presentes que de dossiers',
      rapport({ total: { ...total, dossiers_presentes: 6 } }),
    ],
    [
      'un compteur de presentation negatif',
      rapport({ total: { ...total, presentations_refusees: -1 } }),
    ],
    ['plus de dossiers sans issue que de dossiers', rapport({ total: { ...total, en_cours: 5 } })],
    [
      'des dossiers ni en cours ni sortis',
      rapport({ total: { ...total, en_cours: 0, purges_sans_issue: 0 } }),
    ],
    [
      'une semaine anterieure a la fenetre',
      rapport({ par_semaine: [cetteSemaine, { ...semaineDAvant, semaine: '2026-09-21' }] }),
    ],
    ['une semaine sans date', rapport({ par_semaine: [cetteSemaine, sansAgence, sansAgence] })],
    [
      'deux fois la meme semaine',
      rapport({ par_semaine: [cetteSemaine, { ...semaineDAvant, semaine: '2026-12-14' }] }),
    ],
    ['deux fois la meme agence', rapport({ par_agence: [logis, { ...autre, agence_id: LOGIS }] })],
    ['des semaines qui ne retrouvent pas le total', rapport({ par_semaine: [cetteSemaine] })],
    ['des agences qui ne retrouvent pas le total', rapport({ par_agence: [logis, autre] })],
    ['un total absent sans agence choisie', rapport({ total: null, par_semaine: [] })],
    ['le total d une autre agence que celle demandee', rapport({ agence: AUTRE, total: logis })],
  ])('refuse %s', (_nom, donnees) => {
    expect(lirePilote(donnees)).toBeNull()
  })

  test('une base qui ne connait pas encore la 0112 rend un rapport sans ses compteurs : ils valent zero', () => {
    const sans = (l: LignePilote) => {
      const { garanties_declarees: _g, dossiers_locataire_partages: _d, ...reste } = l
      return reste
    }
    const ancien = rapport({
      total: sans(total),
      par_semaine: [cetteSemaine, semaineDAvant].map(sans),
      par_agence: [logis, autre, sansAgence].map(sans),
    })
    expect(ancien.total).not.toHaveProperty('garanties_declarees')
    // Lu, le rapport est celui d'une base a jour ou personne n'a rien declare.
    expect(lirePilote(ancien)).toEqual(rapport())
    const lignes = [{ ...sans(cetteSemaine), agence_id: LOGIS, agence: 'Logis' }]
    const e = { genere_le: '2026-12-16T10:30:00+00:00', semaines: 12, lignes }
    expect(lireExportPilote(e)!.lignes[0]).toMatchObject({
      garanties_declarees: 0,
      dossiers_locataire_partages: 0,
    })
  })

  test('les deux compteurs de la candidature complete se lisent comme les autres', () => {
    const avec = { ...total, garanties_declarees: 2, dossiers_locataire_partages: 5 }
    const lu = lirePilote(rapport({ total: avec }))
    expect(lu!.total).toMatchObject({ garanties_declarees: 2, dossiers_locataire_partages: 5 })
  })

  test('une base qui ne connait pas encore la 0114 rend un rapport sans ses compteurs : ils valent zero', () => {
    const sans = (l: LignePilote) => {
      const {
        origine_invitation: _o,
        agences_invitees: _a,
        bailleurs_particuliers: _b,
        ...reste
      } = l
      return reste
    }
    const ancien = rapport({
      total: sans(total),
      par_semaine: [cetteSemaine, semaineDAvant].map(sans),
      par_agence: [logis, autre, sansAgence].map(sans),
    })
    expect(ancien.total).not.toHaveProperty('agences_invitees')
    expect(lirePilote(ancien)).toEqual(rapport())
    const lignes = [{ ...sans(cetteSemaine), agence_id: LOGIS, agence: 'Logis' }]
    const e = { genere_le: '2026-12-16T10:30:00+00:00', semaines: 12, lignes }
    expect(lireExportPilote(e)!.lignes[0]).toMatchObject({
      origine_invitation: 0,
      agences_invitees: 0,
      bailleurs_particuliers: 0,
    })
  })

  test('une base qui ne connait pas encore la 0115 rend un rapport sans ses compteurs : ils valent zero', () => {
    const sans = (l: LignePilote) => {
      const {
        candidatures_ailleurs: _c,
        dossiers_presentes: _d,
        presentations_refusees: _p,
        ...reste
      } = l
      return reste
    }
    const ancien = rapport({
      total: sans(total),
      par_semaine: [cetteSemaine, semaineDAvant].map(sans),
      par_agence: [logis, autre, sansAgence].map(sans),
    })
    expect(ancien.total).not.toHaveProperty('candidatures_ailleurs')
    expect(lirePilote(ancien)).toEqual(rapport())
    const lignes = [{ ...sans(cetteSemaine), agence_id: LOGIS, agence: 'Logis' }]
    const e = { genere_le: '2026-12-16T10:30:00+00:00', semaines: 12, lignes }
    expect(lireExportPilote(e)!.lignes[0]).toMatchObject({
      candidatures_ailleurs: 0,
      dossiers_presentes: 0,
      presentations_refusees: 0,
    })
  })

  test('les trois compteurs de « candidater ailleurs » se lisent, sans toucher aux origines', () => {
    const avec = {
      ...total,
      candidatures_ailleurs: 2,
      dossiers_presentes: 1,
      presentations_refusees: 1,
    }
    const lu = lirePilote(rapport({ total: avec }))
    expect(lu!.total).toMatchObject({
      candidatures_ailleurs: 2,
      dossiers_presentes: 1,
      presentations_refusees: 1,
    })
    // Une candidature ouverte depuis une autre garde son origine habituelle :
    // le lien d'une annonce, ou l'agence designee par le locataire.
    expect(originesConnues(lu!.total!)).toBe(originesConnues(total))
  })

  test('les trois compteurs de l invitation se lisent, et son origine compte parmi les origines connues', () => {
    // Le dossier sans agence du total a invite la sienne, qui l'a rejoint depuis.
    const avec = { ...total, origine_invitation: 1, agences_invitees: 2, bailleurs_particuliers: 1 }
    const lu = lirePilote(rapport({ total: avec }))
    expect(lu!.total).toMatchObject({
      origine_invitation: 1,
      agences_invitees: 2,
      bailleurs_particuliers: 1,
    })
    expect(originesConnues(lu!.total!)).toBe(5)
    expect(originesConnues(total)).toBe(4)
  })

  test('avec une agence, le total est le sien, ou absent si elle n a aucun dossier', () => {
    expect(
      lirePilote(rapport({ agence: LOGIS, total: logis, par_semaine: semainesLogis })),
    ).not.toBeNull()
    expect(lirePilote(rapport({ agence: AUTRE, total: null, par_semaine: [] }))).not.toBeNull()
  })

  test('l export exige une semaine sur chaque ligne et les memes coherences', () => {
    const lignes = [
      { ...cetteSemaine, agence_id: LOGIS, agence: 'Logis' },
      { ...semaineDAvant, agence_id: AUTRE, agence: 'Autre' },
    ]
    const e = { genere_le: '2026-12-16T10:30:00+00:00', semaines: 12, lignes }
    expect(lireExportPilote(e)).toEqual(e)
    expect(lireExportPilote({ ...e, lignes: [] })).not.toBeNull()
    expect(lireExportPilote({ ...e, lignes: [logis] })).toBeNull()
    expect(lireExportPilote({ ...e, lignes: [{ ...cetteSemaine, complets: 9 }] })).toBeNull()
    expect(lireExportPilote({ ...e, semaines: 0 })).toBeNull()
    expect(lireExportPilote(null)).toBeNull()
  })

  test('la fixture de la revue navigateur est un rapport que la page accepte', () => {
    // Une fixture incoherente afficherait une panne dans la revue, pas la page.
    const lu = lirePilote(reponseConsoleExploitation('/rest/v1/rpc/exploitation_pilote', LOGIS))
    expect(lu).not.toBeNull()
    expect(lu!.semaines).toBe(12)
    expect(lu!.par_semaine.map((l) => l.crees)).toEqual([3, 5, 6])
    expect(lu!.total!.origine_fiche).toBe(2)
  })

  test('la fenetre est l une des quatre proposees, douze semaines sinon', () => {
    expect(['4', '12', '26', '52'].map(lireFenetre)).toEqual([4, 12, 26, 52])
    for (const valeur of [
      '104',
      '0',
      '13',
      '-4',
      '4.0',
      ' 4',
      '4e0',
      '',
      undefined,
      null,
      ['4'],
      4,
    ])
      expect(lireFenetre(valeur), String(valeur)).toBe(12)
  })
})

describe('ce que la console en dit', () => {
  test('une mediane se lit en heures, puis en jours, et jamais comme un zero', () => {
    expect(duree(null)).toBe('aucune mesure')
    expect(duree(0)).toBe('moins d’une heure')
    expect(duree(0.5)).toBe('moins d’une heure')
    expect(duree(1)).toBe('1 h')
    expect(duree(17.5)).toBe('18 h')
    expect(duree(47.4)).toBe('47 h')
    expect(duree(48)).toBe('2 j')
    expect(duree(60)).toBe('2,5 j')
    expect(duree(1000)).toBe('41,7 j')
  })

  test('une part se rapporte aux dossiers crees, et se tait sans dossier', () => {
    expect(part(2, 5)).toBe('40 %')
    expect(part(1, 3)).toBe('33 %')
    expect(part(5, 5)).toBe('100 %')
    expect(part(0, 0)).toBe('')
  })

  test('les lundis de la fenetre, du plus recent au plus ancien, changement d heure compris', () => {
    expect(semainesDeLaFenetre('2026-12-14', 1)).toEqual(['2026-12-14'])
    // La fenetre traverse le passage a l'heure d'hiver du 25 octobre 2026.
    expect(semainesDeLaFenetre('2026-10-12', 4)).toEqual([
      '2026-11-02',
      '2026-10-26',
      '2026-10-19',
      '2026-10-12',
    ])
    expect(libelleSemaine('2026-12-07')).toBe('7 décembre 2026')
    expect(libelleSemaine('pas une date')).toBe('pas une date')
  })

  test('l export : une ligne par semaine et par agence, des nombres, un nom neutralise', () => {
    const csv = piloteCSV({
      genere_le: '2026-12-16T10:30:00+00:00',
      semaines: 12,
      lignes: [
        {
          ...cetteSemaine,
          agence_id: LOGIS,
          agence: '=Logis;"immo"',
          garanties_declarees: 1,
          dossiers_locataire_partages: 2,
          agences_invitees: 3,
          bailleurs_particuliers: 1,
          candidatures_ailleurs: 2,
          dossiers_presentes: 1,
          presentations_refusees: 1,
        },
        { ...semaineDAvant, complements: 2 },
      ],
    })
    expect(csv.startsWith('﻿"Semaine du";"Agence";"Identifiant de l’agence";')).toBe(true)
    const lignes = csv.slice(1).split('\r\n')
    expect(lignes).toHaveLength(4)
    expect(lignes[3]).toBe('')
    const [entete, premiere, seconde] = lignes.map((l) => l.split(';'))
    // 3 colonnes de repere, 21 compteurs, 10 medianes, puis les 2 compteurs de
    // la candidature complete, les 3 de l'invitation et les 3 de « candidater
    // ailleurs » : ajoutes a la fin, ils ne deplacent aucune colonne.
    expect(entete).toHaveLength(42)
    expect(entete!.slice(24, 34)).toEqual(
      DELAIS.map((delai) => `"${delai.libelle} (médiane, heures)"`),
    )
    expect(entete!.slice(-8)).toEqual([
      '"Garantie d’organisme déclarée"',
      '"Dossier du locataire partagé"',
      '"Rattachés après une invitation"',
      '"Agence invitée par le locataire"',
      '"Invitation ouverte par un bailleur particulier"',
      '"Candidature ouverte depuis une autre"',
      '"Dossier présenté par le garant"',
      '"Présentation refusée par le garant"',
    ])
    // Une formule dans un nom d'agence devient du texte ; son point-virgule reste
    // entre guillemets, les cellules se comptent donc sur l'autre ligne.
    expect(lignes[1]!.startsWith(`"2026-12-14";"Texte : =Logis;""immo""";"${LOGIS}";"3";`)).toBe(
      true,
    )
    expect(seconde).toHaveLength(42)
    expect(seconde!.slice(0, 4)).toEqual(['"2026-12-07"', '"Sans agence"', '""', '"2"'])
    expect(seconde!.slice(-8)).toEqual(Array.from({ length: 8 }, () => '"0"'))
    expect(lignes[1]!.endsWith(';"1";"2";"0";"3";"1";"2";"1";"1"')).toBe(true)
    expect(premiere!.join(';')).toContain('"17,5"')
    expect(csv).toContain('"40"')
    expect(csv).not.toMatch(/\d\.\d/)
  })
})

describe('la page', () => {
  const reponse = (valeur: unknown) => d.rpc.mockResolvedValue(valeur)
  const rendre = async (params: Record<string, string | string[] | undefined> = {}) =>
    renderToStaticMarkup(await PagePilote({ searchParams: Promise.resolve(params) }))

  beforeEach(() => {
    vi.resetAllMocks()
    d.exploitant.mockResolvedValue({ etat: 'exploitant', supabase: { rpc: d.rpc } })
    reponse({ data: rapport(), error: null })
  })

  test('montre l entonnoir, les delais, les semaines et les agences', async () => {
    const html = await rendre()
    expect(d.exploitant).toHaveBeenCalledTimes(1)
    expect(d.rpc.mock.calls).toEqual([
      ['exploitation_pilote', { les_semaines: 12, l_agence: null }],
    ])
    for (const texte of [
      'Entonnoir',
      'Délais médians',
      'À côté de l’entonnoir',
      'Semaine par semaine',
      'Agence par agence',
      'Lu le 16 déc. 2026, 11:30, heure de Paris.',
      'Acte validé par le garant',
      'Arrivés à échéance sans issue',
      'Jamais rattachés à une agence',
      'Arrivés par un QR code',
      'Garantie d’organisme déclarée',
      'Dossier du locataire partagé',
      '40 %',
      '18 h',
      '2,5 j',
      'moins d’une heure',
      '14 décembre 2026',
      '28 septembre 2026',
      'Logis',
      'Sans agence',
      `href="/exploitation/pilote?semaines=12&amp;agence=${LOGIS}"`,
      'href="/exploitation/pilote/export?semaines=12"',
      '<a href="/exploitation/pilote?semaines=26">26 semaines</a>',
      '<a aria-current="page" href="/exploitation/pilote?semaines=12">12 semaines</a>',
    ])
      expect(html.includes(texte), texte).toBe(true)
    // Douze semaines affichees, y compris celles ou rien ne s'est ouvert.
    const semaines = html.slice(
      html.indexOf('id="pilote-semaines"'),
      html.indexOf('id="pilote-agences"'),
    )
    expect(semaines.match(/<th scope="row"/g)).toHaveLength(12)
    expect(semaines.match(/aucune mesure/g)).toHaveLength(22)
  })

  test('la periode choisie est transmise a la base, et marquee dans la navigation', async () => {
    reponse({ data: rapport({ semaines: 26, depuis: '2026-06-22' }), error: null })
    const html = await rendre({ semaines: '26' })
    expect(d.rpc).toHaveBeenCalledWith('exploitation_pilote', { les_semaines: 26, l_agence: null })
    expect(html).toMatch(/<a[^>]*aria-current="page"[^>]*>26 semaines<\/a>/)
    expect(html).not.toMatch(/<a[^>]*aria-current="page"[^>]*>12 semaines<\/a>/)
    expect(html).toContain('href="/exploitation/pilote/export?semaines=26"')
    expect(html).toContain('Exporter les 26 semaines en CSV')
  })

  test('une agence choisie filtre la lecture, garde la periode et se nomme', async () => {
    reponse({
      data: rapport({
        semaines: 4,
        depuis: '2026-11-23',
        agence: LOGIS,
        total: logis,
        par_semaine: semainesLogis,
      }),
      error: null,
    })
    const html = await rendre({ semaines: '4', agence: LOGIS })
    expect(d.rpc).toHaveBeenCalledWith('exploitation_pilote', { les_semaines: 4, l_agence: LOGIS })
    expect(html).toContain('Agence affichée : <strong>Logis</strong>')
    expect(html).toContain('href="/exploitation/pilote?semaines=4"')
    expect(html).toContain(`href="/exploitation/pilote?semaines=26&amp;agence=${LOGIS}"`)
  })

  test.each([['logis'], ["' or 1=1 --"], [`${LOGIS}0`], [[LOGIS, AUTRE]]])(
    'une agence illisible (%s) est ignoree, jamais transmise',
    async (valeur) => {
      await rendre({ agence: valeur })
      expect(d.rpc).toHaveBeenCalledWith('exploitation_pilote', {
        les_semaines: 12,
        l_agence: null,
      })
    },
  )

  test('sans dossier sur la periode, la page le dit au lieu d afficher des zeros', async () => {
    reponse({ data: rapport({ total: ligne(), par_semaine: [], par_agence: [] }), error: null })
    const html = await rendre()
    expect(html).toContain('Aucun dossier n’a été créé sur cette période.')
    expect(html).toContain('les semaines écoulées avant ne se reconstituent pas')
    expect(html).not.toContain('Entonnoir')
    expect(html).toContain('Aucun dossier sur cette période.')
    // Une agence choisie sans dossier : la base ne rend aucun total.
    reponse({ data: rapport({ agence: AUTRE, total: null, par_semaine: [] }), error: null })
    const filtree = await rendre({ agence: AUTRE })
    expect(filtree).toContain('Aucun dossier n’a été créé sur cette période pour cette agence.')
  })

  test('avant la migration, la page dit que la mesure n est pas en service', async () => {
    reponse({ data: null, error: { code: 'PGRST202', message: 'introuvable' } })
    const html = await rendre()
    expect(html).toContain('La mesure du parcours n’est pas encore en service sur cette base')
    expect(html).toContain('(0109)')
    expect(html).not.toContain('Entonnoir')
  })

  test.each([
    ['une panne de la base', { data: null, error: { code: 'XX000' } }],
    ['un refus de la base', { data: null, error: { code: '42501' } }],
    ['une reponse vide', { data: null, error: null }],
    ['un rapport incoherent', { data: rapport({ par_agence: [logis] }), error: null }],
    ['une autre periode que celle demandee', { data: rapport({ semaines: 26 }), error: null }],
    [
      'une agence que personne n a demandee',
      { data: rapport({ agence: LOGIS, total: logis, par_semaine: semainesLogis }), error: null },
    ],
  ])('%s est une panne, jamais un faux zero', async (_nom, valeur) => {
    reponse(valeur)
    await expect(rendre()).rejects.toThrow('Console indisponible.')
  })

  test('qui n est pas exploitant ne declenche aucune lecture', async () => {
    d.exploitant.mockRejectedValue(new Error('notFound'))
    await expect(rendre()).rejects.toThrow('notFound')
    expect(d.rpc).not.toHaveBeenCalled()
  })
})

describe('la route d export', () => {
  const lignes = [
    { ...cetteSemaine, agence_id: LOGIS, agence: 'Logis' },
    { ...semaineDAvant, agence_id: AUTRE, agence: 'Autre' },
  ]
  const appeler = (requete = '', signal = new AbortController().signal) =>
    GET(new Request(`https://cloison.test/exploitation/pilote/export${requete}`, { signal }))

  beforeEach(() => {
    vi.resetAllMocks()
    d.contexte.mockResolvedValue({ etat: 'exploitant', supabase: { rpc: d.rpc } })
    d.rpc.mockReturnValue({ abortSignal: d.lecture })
    d.lecture.mockResolvedValue({
      data: { genere_le: '2026-12-16T10:30:00+00:00', semaines: 12, lignes },
      error: null,
    })
  })

  test('rend un fichier prive, nomme d apres la periode', async () => {
    const r = await appeler()
    expect(r.status).toBe(200)
    expect(d.rpc.mock.calls).toEqual([['exploitation_pilote_export', { les_semaines: 12 }]])
    expect(d.lecture).toHaveBeenCalledWith(expect.any(AbortSignal))
    expect(r.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(r.headers.get('content-disposition')).toBe(
      'attachment; filename="cloison-pilote-12-semaines.csv"',
    )
    expect(r.headers.get('cache-control')).toBe('private, no-store')
    expect(r.headers.get('x-content-type-options')).toBe('nosniff')
    expect(r.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    const csv = await r.text()
    expect(csv.split('\r\n')).toHaveLength(4)
    expect(csv).toContain('"2026-12-14";"Logis"')
  })

  test('la periode demandee est celle que la base doit rendre', async () => {
    d.lecture.mockResolvedValue({
      data: { genere_le: '2026-12-16T10:30:00+00:00', semaines: 52, lignes },
      error: null,
    })
    const r = await appeler('?semaines=52')
    expect(r.status).toBe(200)
    expect(d.rpc).toHaveBeenCalledWith('exploitation_pilote_export', { les_semaines: 52 })
    expect(r.headers.get('content-disposition')).toContain('cloison-pilote-52-semaines.csv')
    // La base rend une autre periode que celle demandee : aucun fichier.
    const autrePeriode = await appeler('?semaines=26')
    expect(autrePeriode.status).toBe(503)
    expect(await autrePeriode.text()).toBe('Export indisponible.')
  })

  test.each([[{ etat: 'anonyme' }], [{ etat: 'refuse' }]])(
    'qui n est pas exploitant (%o) recoit une adresse introuvable, sans lecture',
    async (contexte) => {
      d.contexte.mockResolvedValue(contexte)
      const r = await appeler()
      expect(r.status).toBe(404)
      expect(r.headers.get('cache-control')).toBe('private, no-store')
      expect(d.rpc).not.toHaveBeenCalled()
    },
  )

  test.each([
    ['une panne de la base', { data: null, error: { code: 'XX000' } }],
    ['une migration absente', { data: null, error: { code: 'PGRST202' } }],
    ['une reponse vide', { data: null, error: null }],
    [
      'une ligne incoherente',
      {
        data: {
          genere_le: '2026-12-16T10:30:00+00:00',
          semaines: 12,
          lignes: [{ ...cetteSemaine, complets: 99 }],
        },
        error: null,
      },
    ],
  ])('%s ne produit aucun fichier', async (_nom, valeur) => {
    d.lecture.mockResolvedValue(valeur)
    const r = await appeler()
    expect(r.status).toBe(503)
    expect(r.headers.get('content-disposition')).toBeNull()
    expect(await r.text()).toBe('Export indisponible.')
  })

  test('une session sans second facteur ou une lecture interrompue : un refus, pas une page', async () => {
    d.contexte.mockRejectedValue(new Error('NEXT_REDIRECT'))
    expect((await appeler()).status).toBe(503)
    expect(d.rpc).not.toHaveBeenCalled()

    d.contexte.mockResolvedValue({ etat: 'exploitant', supabase: { rpc: d.rpc } })
    const controle = new AbortController()
    d.lecture.mockImplementation(async () => {
      controle.abort()
      return { data: { genere_le: '2026-12-16T10:30:00+00:00', semaines: 12, lignes }, error: null }
    })
    const r = await appeler('', controle.signal)
    expect(r.status).toBe(503)
    expect(r.headers.get('content-disposition')).toBeNull()
  })
})
