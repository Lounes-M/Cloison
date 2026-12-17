import { beforeEach, expect, test } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { complementActe, donneesDepuisDossier } from '@/lib/acte/donnees-dossier'

/**
 * Les donnees de l'acte : ce que l'agence saisit, croise avec ce que le
 * dossier et l'engagement portent. Tout doute est un refus motive, jamais un
 * acte redige a moitie.
 */
const id = '11111111-1111-4111-8111-111111111111',
  principal = '22222222-2222-4222-8222-222222222222',
  coloc = '33333333-3333-4333-8333-333333333333',
  voisin = '44444444-4444-4444-8444-444444444444'
const MENTION =
  'Je me porte caution de Camille Martin et je paierai au bailleur ce qu il doit en cas de defaillance, dans la limite de 24 000 euros (vingt-quatre mille euros).'

type Ligne = Record<string, unknown>
type Filtre = { colonne: string; valeurs: unknown[] }
const base = {
  dossiers: [] as Ligne[],
  engagements: [] as Ligne[],
  colocations: [] as Ligne[],
  /** Les lectures a faire echouer : « table.colonne=valeur » du premier filtre. */
  pannes: new Set<string>(),
  lectures: [] as string[],
  /** Ce que rend `departs_de_la_colocation` (0113), et les appels qu'elle a recus. */
  departs: null as unknown,
  appels: [] as unknown[][],
}

/** Une base en memoire qui applique les filtres que le module pose vraiment. */
function requete(table: 'dossiers' | 'engagements' | 'colocations') {
  const filtres: Filtre[] = []
  const lire = () => {
    const premier = filtres[0]!
    const cle = `${table}.${premier.colonne}=${String(premier.valeurs[0])}`
    base.lectures.push(cle)
    if (base.pannes.has(cle)) return { lignes: null, error: { message: 'prive' } }
    const lignes = base[table].filter((l) => filtres.every((f) => f.valeurs.includes(l[f.colonne])))
    return { lignes, error: null }
  }
  const q = {
    select: () => q,
    eq: (colonne: string, valeur: unknown) => (filtres.push({ colonne, valeurs: [valeur] }), q),
    in: (colonne: string, valeurs: unknown[]) => (filtres.push({ colonne, valeurs }), q),
    maybeSingle: async () => {
      const { lignes, error } = lire()
      return { data: lignes?.[0] ?? null, error }
    },
    limit: async () => {
      const { lignes, error } = lire()
      return { data: lignes, error }
    },
  }
  return q
}
const supabase = {
  from: requete,
  rpc: async (...appel: unknown[]) => {
    base.appels.push(appel)
    if (base.departs instanceof Error) throw base.departs
    return base.departs
  },
} as unknown as SupabaseClient

const SAISIE: Record<string, string> = {
  civilite: 'madame',
  naissance_le: '1970-04-12',
  naissance_lieu: 'Lyon',
  locataire: 'Camille Martin',
  bailleur_nom: 'SCI des Tilleuls',
  bailleur_adresse: '3 rue des Tilleuls, 69003 Lyon',
  logement: '12 rue de la Paix, 69001 Lyon',
  loyer: '850',
  charges: '',
  periodicite: 'mois',
  revision_le: '2027-01-01',
  irl_trimestre: '2',
  irl_annee: '2026',
  co_cautions: '',
  autres_garantis: '',
  fait_lieu: 'Lyon',
  fait_le: '2026-12-01',
}
function form(champs: Record<string, string | null> = {}) {
  const f = new FormData()
  for (const [k, v] of Object.entries({ ...SAISIE, ...champs })) if (v !== null) f.set(k, v)
  return f
}
const lire = (champs: Record<string, string | null> = {}) =>
  donneesDepuisDossier(supabase, id, form(champs), 'Agence du Port')

function dossier(champs: Ligne = {}): Ligne {
  return {
    id,
    statut: 'transmis',
    expire_le: new Date(Date.now() + 86_400_000).toISOString(),
    demonstration: false,
    dossier_principal: null,
    colocation_id: null,
    colocataires_garantis: 1,
    ...champs,
  }
}
function engagement(champs: Ligne = {}): Ligne {
  return {
    dossier_id: id,
    nom: 'Durand',
    prenom: 'Alice',
    adresse: '8 quai Saint-Antoine, 69002 Lyon',
    mention: MENTION,
    mention_saisie_le: '2026-11-30T10:15:00+01:00',
    solidaire: true,
    couvre: 'loyer_charges',
    montant_max_cents: 2_400_000,
    jusqu_au: '2029-12-31',
    ...champs,
  }
}

beforeEach(() => {
  base.dossiers = [dossier()]
  base.engagements = [engagement()]
  base.colocations = []
  base.pannes = new Set()
  base.lectures = []
  base.departs = { data: { colocataires: 2, membres: [] }, error: null }
  base.appels = []
})

test('assemble la saisie de l agence et l engagement du garant', async () => {
  expect(await lire({ charges: '75,5', co_cautions: 'Jean Durand\n Zoe Petit ; ;' })).toEqual({
    ok: true,
    donnees: {
      colocation: null,
      caution: {
        civilite: 'madame',
        prenom: 'Alice',
        nom: 'Durand',
        naissanceLe: '1970-04-12',
        naissanceLieu: 'Lyon',
        adresse: '8 quai Saint-Antoine, 69002 Lyon',
      },
      locataire: 'Camille Martin',
      coCautions: ['Jean Durand', 'Zoe Petit'],
      bailleur: { nom: 'SCI des Tilleuls', adresse: '3 rue des Tilleuls, 69003 Lyon' },
      mandataire: 'Agence du Port',
      logement: '12 rue de la Paix, 69001 Lyon',
      loyer: {
        horsChargesCents: 85_000,
        chargesCents: 7_550,
        periodicite: 'mois',
        revisionLe: '2027-01-01',
        irlTrimestre: 2,
        irlAnnee: 2026,
      },
      engagement: {
        solidaire: true,
        couvre: 'loyer_charges',
        plafondCents: 2_400_000,
        jusquAu: '2029-12-31',
      },
      // La mention est recopiee telle quelle ; sa date est ramenee en UTC.
      mention: { texte: MENTION, saisieLe: '2026-11-30T09:15:00.000Z' },
      fait: { lieu: 'Lyon', le: '2026-12-01' },
    },
  })
})

test('un plafond rendu en texte par la base devient un nombre de centimes', async () => {
  base.engagements = [engagement({ montant_max_cents: '2400000', jusqu_au: null })]
  const lu = await lire()
  expect(lu).toMatchObject({
    ok: true,
    donnees: { engagement: { plafondCents: 2_400_000, jusquAu: null } },
  })
})

test.each([
  ['850', 85_000],
  ['850,5', 85_050],
  ['850.05', 85_005],
  [' 1250,50 ', 125_050],
  ['0,01', 1],
  ['999999999,99', 99_999_999_999],
])('le loyer %s vaut %i centimes', (saisie, centimes) => {
  expect(complementActe.shape.loyer.parse(saisie)).toBe(centimes)
})

test.each(['', '0', '0,00', '-850', '850,555', '850,', ',50', '1 250', '1e3', '8,5,0', 'abc'])(
  'refuse le loyer « %s »',
  (saisie) => {
    expect(complementActe.shape.loyer.safeParse(saisie).success).toBe(false)
  },
)

test('des charges vides sont inconnues, des charges a zero sont a zero', () => {
  expect(complementActe.shape.charges.parse('')).toBeNull()
  expect(complementActe.shape.charges.parse('0')).toBe(0)
  expect(complementActe.shape.charges.parse('45,5')).toBe(4_550)
  expect(complementActe.shape.charges.safeParse('offertes').success).toBe(false)
})

test('les listes de noms se separent par ligne ou point-virgule, sans entree vide', () => {
  const liste = complementActe.shape.co_cautions
  expect(liste.parse('')).toEqual([])
  expect(liste.parse(' \n ; \n')).toEqual([])
  expect(liste.parse('Jean Durand; Zoe Petit\n\nLou Roy ')).toEqual([
    'Jean Durand',
    'Zoe Petit',
    'Lou Roy',
  ])
  expect(liste.safeParse('a'.repeat(801)).success).toBe(false)
  expect(complementActe.shape.autres_garantis.safeParse('a'.repeat(1701)).success).toBe(false)
})

test.each([
  ['une civilite inconnue', { civilite: 'docteur' }],
  ['une date de naissance mal formee', { naissance_le: '12/04/1970' }],
  ['une date de naissance impossible', { naissance_le: '1970-02-30' }],
  ['un lieu de naissance trop court', { naissance_lieu: ' L ' }],
  ['un locataire absent', { locataire: null }],
  ['un bailleur trop court', { bailleur_nom: 'S' }],
  ['une adresse de bailleur trop courte', { bailleur_adresse: 'Lyon' }],
  ['un logement trop long', { logement: 'a'.repeat(401) }],
  ['un loyer nul', { loyer: '0' }],
  ['des charges illisibles', { charges: 'offertes' }],
  ['une periodicite inconnue', { periodicite: 'semaine' }],
  ['une date de revision absente', { revision_le: '' }],
  ['un trimestre IRL a zero', { irl_trimestre: '0' }],
  ['un trimestre IRL a cinq', { irl_trimestre: '5' }],
  ['un trimestre IRL vide', { irl_trimestre: '' }],
  ['une annee IRL trop ancienne', { irl_annee: '1999' }],
  ['une annee IRL decimale', { irl_annee: '2026.5' }],
  ['un lieu de signature absent', { fait_lieu: null }],
  ['une date de signature mal formee', { fait_le: '2026-12' }],
] as [string, Record<string, string | null>][])(
  'refuse %s sans lire la base',
  async (_nom, champs) => {
    expect(await lire(champs)).toEqual({ ok: false, motif: 'saisie' })
    expect(base.lectures).toEqual([])
  },
)

test('un champ envoye comme fichier est une saisie refusee', async () => {
  const f = form()
  f.set('locataire', new File(['Camille Martin'], 'locataire.txt'))
  expect(await donneesDepuisDossier(supabase, id, f, 'Agence du Port')).toEqual({
    ok: false,
    motif: 'saisie',
  })
})

test.each([
  ['un dossier introuvable', () => (base.dossiers = [])],
  ['un dossier encore en brouillon', () => (base.dossiers = [dossier({ statut: 'brouillon' })])],
  ['un dossier deja signe', () => (base.dossiers = [dossier({ statut: 'signe' })])],
  ['un dossier de demonstration', () => (base.dossiers = [dossier({ demonstration: true })])],
  [
    'un dossier expire',
    () => (base.dossiers = [dossier({ expire_le: new Date(Date.now() - 1000).toISOString() })]),
  ],
  ['une expiration illisible', () => (base.dossiers = [dossier({ expire_le: null })])],
  ['un dossier sans engagement', () => (base.engagements = [])],
  ['une lecture du dossier en panne', () => base.pannes.add(`dossiers.id=${id}`)],
  ['une lecture de l engagement en panne', () => base.pannes.add(`engagements.dossier_id=${id}`)],
])('refuse %s', async (_nom, preparer) => {
  preparer()
  expect(await lire()).toEqual({ ok: false, motif: 'dossier' })
})

test.each(['mention', 'mention_saisie_le', 'nom', 'prenom', 'adresse', 'montant_max_cents'])(
  'un engagement sans %s n a pas de mention exploitable',
  async (colonne) => {
    for (const vide of [null, colonne === 'montant_max_cents' ? 0 : '']) {
      base.engagements = [engagement({ [colonne]: vide })]
      expect(await lire()).toEqual({ ok: false, motif: 'mention' })
    }
  },
)

test('hors colocation, nommer d autres garantis est un refus', async () => {
  expect(await lire({ autres_garantis: 'Lou Roy' })).toEqual({ ok: false, motif: 'garantis' })
})

test('ce que l acte ne peut pas porter retombe sur un refus de saisie', async () => {
  // Seize autres cautions : la saisie les accepte, le modele en admet quinze.
  const noms = Array.from({ length: 16 }, (_, i) => `Caution ${i + 1}`).join(';')
  expect(await lire({ co_cautions: noms })).toEqual({ ok: false, motif: 'saisie' })
  base.engagements = [engagement({ couvre: 'tout' })]
  expect(await lire()).toEqual({ ok: false, motif: 'saisie' })
})

function colocation(etendue = 'part') {
  base.colocations = [{ id: coloc, etendue }]
  base.dossiers = [
    dossier({ colocation_id: coloc }),
    dossier({ id: voisin, colocation_id: coloc, statut: 'signe' }),
  ]
}

test('en colocation, l acte porte l etendue et le nombre de colocataires pris', async () => {
  colocation('loyer_entier')
  base.dossiers.push(
    dossier({ id: 'a', colocation_id: coloc, statut: 'brouillon' }),
    dossier({ id: 'b', colocation_id: coloc, statut: 'refuse' }),
    dossier({ id: 'c', colocation_id: 'autre-colocation', statut: 'transmis' }),
  )
  expect(await lire()).toMatchObject({
    ok: true,
    donnees: { colocation: { colocataires: 2, etendue: 'loyer_entier', autresGarantis: [] } },
  })
})

test.each([
  ['un seul colocataire pris', () => (base.dossiers[1]!.statut = 'brouillon')],
  ['une colocation introuvable', () => (base.colocations = [])],
  ['une colocation illisible', () => base.pannes.add(`colocations.id=${coloc}`)],
  ['un decompte illisible', () => base.pannes.add(`dossiers.colocation_id=${coloc}`)],
])('refuse la colocation : %s', async (_nom, preparer) => {
  colocation()
  preparer()
  expect(await lire()).toEqual({ ok: false, motif: 'colocation' })
})

test('une etendue inconnue ne donne pas d acte', async () => {
  colocation('moitie')
  expect(await lire()).toEqual({ ok: false, motif: 'saisie' })
})

test('le garant commun compte pour tous ses colocataires et les nomme tous', async () => {
  base.colocations = [{ id: coloc, etendue: 'part' }]
  base.dossiers = [dossier({ colocation_id: coloc, colocataires_garantis: 3 })]
  expect(await lire({ autres_garantis: 'Lou Roy\nNoa Blanc' })).toMatchObject({
    ok: true,
    donnees: { colocation: { colocataires: 3, autresGarantis: ['Lou Roy', 'Noa Blanc'] } },
  })
  for (const autres_garantis of ['', 'Lou Roy', 'Lou Roy;Noa Blanc;Eli Noir']) {
    expect(await lire({ autres_garantis })).toEqual({ ok: false, motif: 'garantis' })
  }
})

test('un garant individuel en colocation ne nomme personne d autre', async () => {
  colocation()
  expect(await lire({ autres_garantis: 'Lou Roy' })).toEqual({ ok: false, motif: 'garantis' })
})

test('le second garant lit la colocation et la portee du dossier principal', async () => {
  base.colocations = [{ id: coloc, etendue: 'part' }]
  base.dossiers = [
    dossier({ dossier_principal: principal }),
    dossier({ id: principal, colocation_id: coloc, colocataires_garantis: 2 }),
  ]
  expect(await lire({ autres_garantis: 'Lou Roy' })).toMatchObject({
    ok: true,
    donnees: { colocation: { colocataires: 2, etendue: 'part', autresGarantis: ['Lou Roy'] } },
  })
  expect(await lire()).toEqual({ ok: false, motif: 'garantis' })
})

test('le second garant d un dossier hors colocation obtient un acte simple', async () => {
  base.dossiers = [dossier({ dossier_principal: principal }), dossier({ id: principal })]
  expect(await lire()).toMatchObject({ ok: true, donnees: { colocation: null } })
  // Un principal illisible sans erreur : pas de colocation connue, acte simple.
  base.dossiers = [dossier({ dossier_principal: principal })]
  expect(await lire()).toMatchObject({ ok: true, donnees: { colocation: null } })
})

test('un dossier principal en panne ne donne pas d acte', async () => {
  base.dossiers = [dossier({ dossier_principal: principal })]
  base.pannes.add(`dossiers.id=${principal}`)
  expect(await lire()).toEqual({ ok: false, motif: 'dossier' })
})

test('la colocation propre au dossier prime : le principal n est pas relu', async () => {
  colocation()
  base.dossiers[0]!.dossier_principal = principal
  expect(await lire()).toMatchObject({ ok: true })
  expect(base.lectures).not.toContain(`dossiers.id=${principal}`)
})

/** Un colocataire signe, tel que la base le rend parmi les departs (0113). */
const signe = (dossier: string, champs: Record<string, unknown> = {}) => ({
  dossier,
  garantis: 1,
  actes: 1,
  signe_le: '2026-06-01',
  conge_le: null,
  remplace_le: null,
  fin_le: null,
  au_plus_tard: null,
  places: 0,
  remplacants: [],
  ...champs,
})
const sorti = (dossier: string, champs: Record<string, unknown> = {}) =>
  signe(dossier, {
    conge_le: '2027-03-31',
    fin_le: '2027-09-30',
    au_plus_tard: '2027-09-30',
    places: 1,
    ...champs,
  })
const departs = (...membres: unknown[]) =>
  (base.departs = { data: { colocataires: 3, membres }, error: null })
const TIERS = '55555555-5555-4555-8555-555555555555'

/** Trois colocataires signes ou pris : le dossier lu, son voisin, et un tiers. */
function colocationDeTrois() {
  colocation('loyer_entier')
  base.dossiers.push(dossier({ id: TIERS, colocation_id: coloc, statut: 'signe' }))
}

test('les departs de la colocation du dossier sont lus, une fois', async () => {
  colocationDeTrois()
  expect(await lire()).toMatchObject({ ok: true, donnees: { colocation: { colocataires: 3 } } })
  expect(base.appels).toEqual([['departs_de_la_colocation', { la_colocation: coloc }]])
})

test('hors colocation, les departs ne sont pas lus', async () => {
  expect(await lire()).toMatchObject({ ok: true, donnees: { colocation: null } })
  expect(base.appels).toEqual([])
})

test('l acte du remplacant ne compte plus le colocataire dont le depart est note', async () => {
  colocationDeTrois()
  departs(sorti(TIERS, { remplacants: [id], places: 0 }), signe(voisin))
  expect(await lire()).toMatchObject({
    ok: true,
    donnees: { colocation: { colocataires: 2, etendue: 'loyer_entier' } },
  })
})

test('un colocataire signe qui reste compte toujours', async () => {
  colocationDeTrois()
  departs(signe(TIERS), signe(voisin))
  expect(await lire()).toMatchObject({ ok: true, donnees: { colocation: { colocataires: 3 } } })
})

test('le garant commun qui sort emporte tous les colocataires qu il couvrait', async () => {
  colocation()
  base.dossiers.push(
    dossier({ id: TIERS, colocation_id: coloc, statut: 'signe', colocataires_garantis: 3 }),
  )
  // Sans depart : un, un, et trois.
  expect(await lire()).toMatchObject({ ok: true, donnees: { colocation: { colocataires: 5 } } })
  departs(sorti(TIERS, { garantis: 3, places: 2, remplacants: [id] }))
  expect(await lire()).toMatchObject({ ok: true, donnees: { colocation: { colocataires: 2 } } })
})

test('le remplacant seul pris ne fait pas encore un bail a plusieurs', async () => {
  colocation()
  // Le voisin signe est celui qui sort : il ne reste que le dossier lu.
  departs(sorti(voisin, { remplacants: [id], places: 0 }))
  expect(await lire()).toEqual({ ok: false, motif: 'colocation' })
})

test('avant la 0113, la base ne connait pas les departs : le compte est celui d avant', async () => {
  colocationDeTrois()
  base.departs = { data: null, error: { code: 'PGRST202', message: 'introuvable' } }
  expect(await lire()).toMatchObject({ ok: true, donnees: { colocation: { colocataires: 3 } } })
})

test.each([
  ['une panne de la base', { data: null, error: { code: '57014', message: 'trop long' } }],
  ['une lecture fermee a cette session', { data: null, error: null }],
  ['une structure inattendue', { data: { membres: 'aucun' }, error: null }],
  ['un appel qui leve', new Error('reseau')],
])('des departs illisibles (%s) refusent l acte plutot que de mal compter', async (_n, reponse) => {
  colocationDeTrois()
  base.departs = reponse
  expect(await lire()).toEqual({ ok: false, motif: 'colocation' })
})

test('le second garant du remplacant compte comme lui', async () => {
  base.colocations = [{ id: coloc, etendue: 'part' }]
  base.dossiers = [
    dossier({ dossier_principal: principal }),
    dossier({ id: principal, colocation_id: coloc }),
    dossier({ id: voisin, colocation_id: coloc, statut: 'signe' }),
    dossier({ id: TIERS, colocation_id: coloc, statut: 'signe' }),
  ]
  departs(sorti(TIERS, { remplacants: [principal], places: 0 }))
  expect(await lire()).toMatchObject({ ok: true, donnees: { colocation: { colocataires: 2 } } })
  expect(base.appels).toEqual([['departs_de_la_colocation', { la_colocation: coloc }]])
})
