import { PDFDocument } from 'pdf-lib'
import { expect, test } from 'vitest'

import {
  ACTIONS_JOURNAL,
  donneesBordereau,
  faitEnClair,
  genererBordereau,
  JOURNAL_MAX,
  redigerBordereau,
  type DonneesBordereau,
  type FaitJournal,
} from '@/lib/signature/bordereau-mise-en-jeu'
import { pagesPdf } from './pdf-outils'

// Le bordereau du dossier de mise en jeu (0111) : il designe les pieces par
// leur empreinte, rapporte l'engagement et le journal, rappelle le delai de
// l'article 24, et dit ce que le dossier n'etablit pas.
const BASE: DonneesBordereau = {
  acte: '11111111-1111-4111-8111-111111111111',
  modele: 'cloison-cautionnement-2026-11',
  agence: 'Agence Témoin',
  caution: 'Dominique Martin',
  environnement: 'production',
  archive_le: '2026-12-15T13:00:00.000Z',
  conserver_jusqu_au: '2036-12-15T13:00:00.000Z',
  registre: {
    source: 'modele',
    locataire: 'Camille Durand',
    logement: '12 rue des Lilas, 69003 Lyon',
    solidaire: true,
    couvre: 'loyer_charges',
    plafond_cents: 2880000,
  },
  duree: 'determinee',
  jusqu_au: '2029-08-31',
  selon: 'acte',
  evenements: [],
  pieces: [
    {
      nom: 'acte-signe.pdf',
      titre: 'Acte de cautionnement signé',
      taille: 2516582,
      empreinte: 'ab'.repeat(32),
    },
    {
      nom: 'preuve-de-signature.pdf',
      titre: 'Preuve de signature',
      taille: 90210,
      empreinte: 'cd'.repeat(32),
    },
  ],
  journal: [
    { action: 'prepare', quand: '2026-12-15T09:00:00.000Z', agence: true, acces: false },
    { action: 'valide', quand: '2026-12-15T12:00:00.000Z', agence: false, acces: false },
    { action: 'archive', quand: '2026-12-15T13:00:00.000Z', agence: false, acces: false },
    { action: 'mise_en_jeu', quand: '2027-03-02T08:15:00.000Z', agence: true, acces: false },
  ],
  // 23 h 30 en temps universel : deja le 3 a Paris.
  etabli_le: '2027-03-02T23:30:00.000Z',
}
const textes = (d: DonneesBordereau, retouche = false) =>
  redigerBordereau(d, retouche).blocs.map((bloc) =>
    bloc.type === 'champ' ? `${bloc.libelle} | ${bloc.valeur}` : bloc.texte,
  )
/** Les lignes d'une rubrique, jusqu'a la suivante. */
const rubrique = (d: DonneesBordereau, titre: string) => {
  const blocs = redigerBordereau(d).blocs
  const debut = blocs.findIndex((b) => b.type === 'rubrique' && b.texte === titre)
  if (debut < 0) return null
  const fin = blocs.findIndex((b, i) => i > debut && b.type === 'rubrique')
  return blocs
    .slice(debut + 1, fin < 0 ? undefined : fin)
    .map((b) => (b.type === 'champ' ? `${b.libelle} | ${b.valeur}` : b.texte))
}

test('le bordereau designe l acte, ses parties et la date ou il est etabli', () => {
  const lu = textes(BASE)
  expect(lu[0]).toBe('Dossier de mise en jeu du cautionnement')
  expect(lu[1]).toBe(
    'Bordereau établi par Cloison à partir de l’acte et de son journal, le 3 mars 2027 à 00:30 (heure de Paris).',
  )
  expect(rubrique(BASE, 'L’acte de cautionnement')).toEqual([
    `Identifiant de l’acte chez Cloison | ${BASE.acte}`,
    'Modèle d’acte | cloison-cautionnement-2026-11',
    'Agence | Agence Témoin',
    'Caution | Dominique Martin',
    'Signé et archivé le | 15 décembre 2026 à 14:00 (heure de Paris)',
    'Conservé par Cloison jusqu’au | 15 décembre 2036 à 14:00 (heure de Paris)',
  ])
  const r = redigerBordereau(BASE)
  expect(r.titre).toBe('Dossier de mise en jeu du cautionnement')
  expect(r.pied).toBe(`Dossier de mise en jeu · acte ${BASE.acte}`)
})

test('l engagement est rapporte tel que l acte Cloison l enonce', () => {
  expect(rubrique(BASE, 'L’engagement, tel que Cloison l’a enregistré')).toEqual([
    'Locataire | Camille Durand',
    'Logement | 12 rue des Lilas, 69003 Lyon',
    'Nature | Caution solidaire',
    'Garantie | Loyers et charges',
    expect.stringMatching(/^Montant maximum \| 28.800.€$/u),
    'Durée | Jusqu’au 31 août 2029',
    'Ces informations sont celles que Cloison a écrites dans l’acte en le rédigeant. Seul l’acte signé fait foi.',
  ])
  // Une caution simple, pour les seuls loyers, sans plafond ni terme.
  expect(
    rubrique(
      {
        ...BASE,
        registre: { ...BASE.registre!, solidaire: false, couvre: 'loyer', plafond_cents: null },
        duree: 'indeterminee',
        jusqu_au: null,
      },
      'L’engagement, tel que Cloison l’a enregistré',
    ),
  ).toEqual([
    'Locataire | Camille Durand',
    'Logement | 12 rue des Lilas, 69003 Lyon',
    'Nature | Caution simple',
    'Garantie | Loyers',
    'Durée | Indéterminée',
    'Ces informations sont celles que Cloison a écrites dans l’acte en le rédigeant. Seul l’acte signé fait foi.',
  ])
})

test('pour le PDF de l agence, le bordereau dit d ou vient chaque information', () => {
  const lu = rubrique(
    { ...BASE, registre: { ...BASE.registre!, source: 'saisie' }, selon: 'dossier' },
    'L’engagement, tel que Cloison l’a enregistré',
  )!
  expect(lu.at(-1)).toBe(
    'Le locataire et le logement ont été saisis par l’agence en déposant son propre acte ; la nature, le montant et la durée sont ceux que le dossier énonçait le jour de la signature. Cloison n’a pas lu cet acte : lui seul fait foi.',
  )
  expect(lu.join('\n')).not.toContain('que Cloison a écrites')
})

test('un acte d avant le registre ne montre que sa duree, et dit d ou elle vient', () => {
  const titre = 'L’engagement, tel que Cloison l’a enregistré'
  const avant =
    'Cet acte a été préparé avant que Cloison ne conserve le locataire, le logement et la nature de l’engagement : reportez-vous à l’acte.'
  expect(rubrique({ ...BASE, registre: null }, titre)).toEqual([
    'Durée | Jusqu’au 31 août 2029',
    `${avant} La durée ci-dessus est celle que l’acte énonce.`,
  ])
  expect(rubrique({ ...BASE, registre: null, selon: 'dossier' }, titre)).toEqual([
    'Durée | Jusqu’au 31 août 2029',
    `${avant} La durée ci-dessus est celle que le dossier énonce ; seul l’acte fait foi.`,
  ])
  // Rien n'est invente : une duree inconnue se dit telle.
  expect(
    rubrique({ ...BASE, registre: null, duree: 'inconnue', jusqu_au: null, selon: null }, titre),
  ).toEqual(['Durée | Non enregistrée', avant])
  // Une duree dite determinee sans sa date ne s'ecrit pas a moitie.
  expect(rubrique({ ...BASE, registre: null, jusqu_au: null }, titre)![0]).toBe(
    'Durée | Non enregistrée',
  )
})

test('ce que l agence a note depuis la signature est rapporte comme sa saisie', () => {
  const titre = 'Ce que l’agence a noté depuis la signature'
  expect(rubrique(BASE, titre)).toBeNull()
  expect(
    rubrique(
      {
        ...BASE,
        evenements: [
          { nature: 'resiliation', effet_le: '2028-08-31', recu_le: '2027-01-10' },
          { nature: 'fin_bail', effet_le: '2027-06-30', recu_le: null },
        ],
      },
      titre,
    ),
  ).toEqual([
    'Résiliation reçue de la caution | Notification reçue le 10 janvier 2027, à effet le 31 août 2028',
    'Fin du bail | Le 30 juin 2027',
    'Ces mentions ont été saisies par l’agence. Cloison ne les a pas vérifiées.',
  ])
  // Une date de reception absente se dit, sans date inventee.
  expect(
    rubrique(
      {
        ...BASE,
        evenements: [{ nature: 'resiliation', effet_le: '2028-08-31', recu_le: null }],
      },
      titre,
    )![0],
  ).toBe(
    'Résiliation reçue de la caution | Notification reçue le date non saisie, à effet le 31 août 2028',
  )
})

test('le depart du colocataire garanti est rapporte tel que l agence l a note, sans date calculee', () => {
  const titre = 'Ce que l’agence a noté depuis la signature'
  const d = {
    ...BASE,
    evenements: [
      { nature: 'fin_bail' as const, effet_le: '2028-06-30', recu_le: null },
      { nature: 'conge' as const, effet_le: '2027-03-31', recu_le: null },
      { nature: 'remplacement' as const, effet_le: '2027-04-02', recu_le: null },
    ],
  }
  expect(donneesBordereau.safeParse(d).success).toBe(true)
  expect(rubrique(d, titre)).toEqual([
    'Fin du bail | Le 30 juin 2028',
    'Congé du colocataire garanti | À effet le 31 mars 2027',
    'Nouveau colocataire au bail | Le 2 avril 2027',
    'Ces mentions ont été saisies par l’agence. Cloison ne les a pas vérifiées.',
  ])
  // La fin de la solidarite est une lecture de la loi : le bordereau ne la calcule pas.
  expect(textes(d).join(' ')).not.toMatch(/solidarité prend fin|au plus tard/u)
  // Les quatre natures tiennent ensemble.
  expect(
    donneesBordereau.safeParse({
      ...d,
      evenements: [
        ...d.evenements,
        { nature: 'resiliation', effet_le: '2028-08-31', recu_le: '2027-01-10' },
      ],
    }).success,
  ).toBe(true)
})

test('chaque piece est designee par son nom, sa taille et son empreinte', () => {
  const lu = rubrique(BASE, 'Les pièces de ce dossier')!
  expect(lu[0]).toMatch(
    /^acte-signe\.pdf \| Acte de cautionnement signé, PDF de 2.516.582 octets$/u,
  )
  expect(lu[1]).toBe(`Empreinte SHA-256 | ${'ab'.repeat(32)}`)
  expect(lu[2]).toMatch(/^preuve-de-signature\.pdf \| Preuve de signature, PDF de 90.210 octets$/u)
  expect(lu[3]).toBe(`Empreinte SHA-256 | ${'cd'.repeat(32)}`)
  expect(lu[4]).toContain('L’empreinte SHA-256 permet de vérifier')
  expect(lu).toHaveLength(5)
  // L'identifiant et les empreintes sont en chasse fixe : ils se recopient sans erreur.
  const chasses = redigerBordereau(BASE)
    .blocs.filter((bloc) => bloc.type === 'champ' && bloc.chasse)
    .map((bloc) => (bloc.type === 'champ' ? bloc.valeur : ''))
  expect(chasses).toEqual([BASE.acte, 'ab'.repeat(32), 'cd'.repeat(32)])
  // Une piece ne se separe pas de son empreinte d'une page a l'autre.
  const blocs = redigerBordereau(BASE).blocs
  const liees = blocs.flatMap((bloc, i) => {
    const suivant = blocs[i + 1]
    return bloc.type === 'champ' && bloc.lie && suivant?.type === 'champ'
      ? [[bloc.libelle, suivant.libelle, suivant.valeur]]
      : []
  })
  expect(liees).toEqual([
    ['acte-signe.pdf', 'Empreinte SHA-256', 'ab'.repeat(32)],
    ['preuve-de-signature.pdf', 'Empreinte SHA-256', 'cd'.repeat(32)],
  ])
  // L'attestation de remise du bail, quand elle est jointe, suit les deux originaux.
  const avecBail = rubrique(
    {
      ...BASE,
      pieces: [
        ...BASE.pieces,
        {
          nom: 'attestation-remise-du-bail.pdf',
          titre: 'Attestation de remise du bail à la caution',
          taille: 6356,
          empreinte: 'ef'.repeat(32),
        },
      ],
    },
    'Les pièces de ce dossier',
  )!
  expect(avecBail[4]).toMatch(
    /^attestation-remise-du-bail\.pdf \| Attestation de remise du bail à la caution, PDF de 6.356 octets$/u,
  )
  expect(avecBail[5]).toBe(`Empreinte SHA-256 | ${'ef'.repeat(32)}`)
})

test('le journal est rapporte dans l ordre recu, a l heure de Paris, sans nommer personne', () => {
  expect(rubrique(BASE, 'Journal de l’acte')).toEqual([
    '15 décembre 2026 à 10:00 (heure de Paris) | Projet d’acte préparé par l’agence',
    '15 décembre 2026 à 13:00 (heure de Paris) | Projet d’acte validé par la caution',
    '15 décembre 2026 à 14:00 (heure de Paris) | Acte signé, archivé avec sa preuve de signature',
    '2 mars 2027 à 09:15 (heure de Paris) | Dossier de mise en jeu exporté par l’agence',
  ])
  expect(rubrique({ ...BASE, journal: [] }, 'Journal de l’acte')).toEqual([
    'Le journal de cet acte ne rapporte aucun fait.',
  ])
  // A la borne, le bordereau dit qu'il ne rapporte pas tout.
  const plein = Array.from({ length: JOURNAL_MAX }, (_, i): FaitJournal => ({
    action: 'ouvert',
    quand: new Date(Date.UTC(2027, 0, 1, 0, i)).toISOString(),
    agence: true,
    acces: false,
  }))
  const borne = rubrique({ ...BASE, journal: plein }, 'Journal de l’acte')!
  expect(borne).toHaveLength(JOURNAL_MAX + 1)
  expect(borne.at(-1)).toBe('Seuls les trois cents premiers faits du journal sont rapportés ici.')
  expect(rubrique({ ...BASE, journal: plein.slice(1) }, 'Journal de l’acte')).toHaveLength(
    JOURNAL_MAX - 1,
  )
  expect(JOURNAL_MAX).toBe(300)
})

test('chaque fait du journal a sa phrase, et dit qui l a produit sans le nommer', () => {
  const fait = (action: FaitJournal['action'], agence = false, acces = false): FaitJournal => ({
    action,
    quand: '2026-12-15T09:00:00.000Z',
    agence,
    acces,
  })
  expect(faitEnClair(fait('prepare', true))).toBe('Projet d’acte préparé par l’agence')
  expect(faitEnClair(fait('valide'))).toBe('Projet d’acte validé par la caution')
  expect(faitEnClair(fait('refuse'))).toBe('Projet d’acte refusé par la caution')
  expect(faitEnClair(fait('archive'))).toBe('Acte signé, archivé avec sa preuve de signature')
  expect(faitEnClair(fait('bail_attendu', true))).toBe(
    'L’agence a annoncé un bail à remettre avant la validation de l’acte',
  )
  expect(faitEnClair(fait('bail_differe', true))).toBe(
    'L’agence a indiqué que le bail serait remis plus tard',
  )
  expect(faitEnClair(fait('bail_depose', true))).toBe('Bail déposé par l’agence')
  expect(faitEnClair(fait('bail_consulte', true))).toBe('Bail relu par l’agence')
  expect(faitEnClair(fait('acces_emis'))).toBe('Accès durable à l’acte émis à la caution')
  expect(faitEnClair(fait('registre_exporte', true))).toBe(
    'Registre des cautionnements exporté par l’agence',
  )
  expect(faitEnClair(fait('mise_en_jeu', true))).toBe('Dossier de mise en jeu exporté par l’agence')
  // Une ouverture se distingue selon qui ouvre, et par quel chemin.
  expect(faitEnClair(fait('ouvert', true))).toBe('Document de l’acte ouvert par l’agence')
  expect(faitEnClair(fait('ouvert', false, true))).toBe(
    'Document de l’acte ouvert par la caution, par son accès durable',
  )
  expect(faitEnClair(fait('ouvert'))).toBe(
    'Document de l’acte ouvert par la caution, depuis son espace',
  )
  expect(faitEnClair(fait('bail_ouvert', false, true))).toBe(
    'Bail ouvert par la caution, par son accès durable',
  )
  expect(faitEnClair(fait('bail_ouvert'))).toBe('Bail ouvert par la caution, depuis son espace')
  // Aucun fait connu ne reste sans phrase, et deux faits ne se disent pas pareil.
  const phrases = ACTIONS_JOURNAL.map((action) => faitEnClair(fait(action, true)))
  expect(phrases.every((p) => typeof p === 'string' && p.length > 10)).toBe(true)
  expect(new Set(phrases).size).toBe(ACTIONS_JOURNAL.length)
  expect(ACTIONS_JOURNAL).toHaveLength(13)
})

test('le delai de l article 24 est rappele, sans rien dire de la dette', () => {
  expect(rubrique(BASE, 'Un délai à connaître')).toEqual([
    'Lorsque le bail est garanti par un cautionnement, le commandement de payer doit être signifié à la caution dans les quinze jours de sa signification au locataire. À défaut, la caution ne peut pas être tenue au paiement des pénalités ni des intérêts de retard (article 24 de la loi du 6 juillet 1989).',
  ])
  const etablit = rubrique(BASE, 'Ce que ce dossier établit')!.join('\n')
  expect(etablit).toContain('joints tels quels, sans modification')
  expect(etablit).toContain('sans nommer les personnes')
  const reserve = rubrique(BASE, 'Ce qu’il n’établit pas')!
  expect(reserve).toEqual([
    'Ce dossier ne dit rien de la dette : ni son existence, ni son montant, ni son exigibilité. Cloison ne suit ni les loyers ni les paiements.',
    'Il ne contient pas le contrat de location. Si un bail a été remis à la caution par Cloison, l’attestation jointe le désigne par son empreinte.',
    'Il ne vaut pas avis juridique sur la validité, l’étendue ou la durée du cautionnement.',
  ])
  // Il rapporte des faits : aucun mot ne dit le cautionnement valable ni la somme due.
  expect(textes(BASE).join('\n')).not.toMatch(
    /cautionnement est valable|conforme à la loi|somme due|doit payer|est redevable/u,
  )
  // Les rubriques se suivent dans cet ordre, les reserves en dernier.
  expect(
    redigerBordereau(BASE)
      .blocs.filter((b) => b.type === 'rubrique')
      .map((b) => (b.type === 'rubrique' ? b.texte : '')),
  ).toEqual([
    'L’acte de cautionnement',
    'L’engagement, tel que Cloison l’a enregistré',
    'Les pièces de ce dossier',
    'Journal de l’acte',
    'Un délai à connaître',
    'Ce que ce dossier établit',
    'Ce qu’il n’établit pas',
  ])
})

test('un acte de l environnement de test s annonce comme sans valeur', () => {
  const avertissement =
    'Environnement de test : cet acte n’a pas été signé pour de vrai, et ce dossier ne prouve rien.'
  expect(textes({ ...BASE, environnement: 'sandbox' })[2]).toBe(avertissement)
  expect(textes(BASE).join('\n')).not.toContain('Environnement de test')
})

test('le PDF est un A4 lisible, deterministe, date du bordereau', async () => {
  const pdf = await genererBordereau(BASE)
  expect(Buffer.from(pdf.subarray(0, 5)).toString()).toBe('%PDF-')
  // Memes donnees, memes octets.
  expect(Buffer.from(await genererBordereau(BASE)).equals(Buffer.from(pdf))).toBe(true)
  // Sans cette option, la bibliotheque date le fichier du moment ou elle le relit.
  const doc = await PDFDocument.load(pdf, { updateMetadata: false })
  expect(doc.getTitle()).toBe('Dossier de mise en jeu du cautionnement')
  expect(doc.getCreator()).toBe('Cloison')
  expect(doc.getCreationDate()?.toISOString()).toBe(BASE.etabli_le)
  expect(doc.getModificationDate()?.toISOString()).toBe(BASE.etabli_le)
  expect(doc.getPageCount()).toBeLessThanOrEqual(3)
  for (const page of doc.getPages()) {
    expect(Math.round(page.getWidth())).toBe(595)
    expect(Math.round(page.getHeight())).toBe(842)
  }
  // Une minute plus tard, ce n'est plus le meme fichier.
  const plusTard = await genererBordereau({ ...BASE, etabli_le: '2027-03-02T23:31:00.000Z' })
  expect(Buffer.from(plusTard).equals(Buffer.from(pdf))).toBe(false)
  // Un journal plein, de longs noms et toutes les pieces tiennent, sur plus de pages.
  const long = await genererBordereau({
    ...BASE,
    agence: 'Agence '.repeat(30).trim(),
    caution: 'Marie-Dominique de la Très Longue Lignée',
    registre: { ...BASE.registre!, logement: 'Appartement 12, '.repeat(24).trim() },
    evenements: [
      { nature: 'resiliation', effet_le: '2028-08-31', recu_le: '2027-01-10' },
      { nature: 'fin_bail', effet_le: '2027-06-30', recu_le: null },
    ],
    pieces: Array.from({ length: 8 }, (_, i) => ({
      nom: `piece-${i}.pdf`,
      titre: `Pièce numéro ${i}`,
      taille: 20 * 1024 * 1024,
      empreinte: `${i}`.repeat(64),
    })),
    journal: Array.from({ length: JOURNAL_MAX }, (_, i) => ({
      action: ACTIONS_JOURNAL[i % ACTIONS_JOURNAL.length]!,
      quand: new Date(Date.UTC(2027, 0, 1, 0, i)).toISOString(),
      agence: i % 2 === 0,
      acces: i % 3 === 0,
    })),
  })
  expect((await PDFDocument.load(long)).getPageCount()).toBeGreaterThanOrEqual(8)
})

test('un nom que la police ne sait pas ecrire perd ses signes, et le bordereau le dit', async () => {
  const note =
    'Un nom ou une adresse ci-dessus contient des signes que ce document ne sait pas imprimer : ils sont remplacés par leur lettre de base ou par un point d’interrogation. L’acte fait foi.'
  expect(textes(BASE).join('\n')).not.toContain(note)
  expect(textes(BASE, true)).toContain(note)
  // L'agence obtient quand meme son dossier, que le signe soit dans un nom ou dans l'adresse,
  // et le PDF porte la note.
  const dit = async (pdf: Uint8Array) =>
    (await pagesPdf(pdf)).join(' ').includes('ne sait pas imprimer')
  const reference = Buffer.from(await genererBordereau(BASE))
  expect(await dit(reference)).toBe(false)
  for (const retouche of [
    { ...BASE, caution: 'Lech Wałęsa' },
    { ...BASE, agence: 'Agence Șerban' },
    { ...BASE, registre: { ...BASE.registre!, locataire: 'Ayşe Çağlar' } },
    { ...BASE, registre: { ...BASE.registre!, logement: '3 ulica Wałowa, Gdańsk' } },
    { ...BASE, registre: null, caution: 'Ναταλία Παππά' },
  ]) {
    const pdf = await genererBordereau(retouche)
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThanOrEqual(1)
    expect(Buffer.from(pdf).equals(reference)).toBe(false)
    expect(await dit(pdf)).toBe(true)
  }
  // Le francais s'ecrit tel quel : aucune retouche, donc aucune note a ajouter.
  const francais = await genererBordereau({ ...BASE, caution: 'Françoise d’Aÿ-Œuvré' })
  expect((await PDFDocument.load(francais)).getPageCount()).toBeGreaterThanOrEqual(1)
  expect(await dit(francais)).toBe(false)
})

test('les donnees sont strictes : rien de plus, rien de faux', () => {
  expect(donneesBordereau.safeParse(BASE).success).toBe(true)
  const piece = BASE.pieces[0]!
  for (const fausse of [
    { ...BASE, acte: 'pas-un-uuid' },
    { ...BASE, etabli_le: '03/03/2027' },
    { ...BASE, archive_le: '2026-12-15' },
    { ...BASE, environnement: 'recette' },
    { ...BASE, duree: 'longue' },
    { ...BASE, jusqu_au: '31/08/2029' },
    { ...BASE, selon: 'agence' },
    // Un dossier a toujours ses deux originaux, et huit pieces au plus.
    { ...BASE, pieces: [piece] },
    { ...BASE, pieces: Array(9).fill(piece) },
    { ...BASE, pieces: [piece, { ...piece, nom: '../acte.pdf' }] },
    { ...BASE, pieces: [piece, { ...piece, empreinte: 'AB'.repeat(32) }] },
    { ...BASE, pieces: [piece, { ...piece, taille: 0 }] },
    { ...BASE, pieces: [piece, { ...piece, chemin: 'actes/1/acte' }] },
    // Le registre ne porte que ce que l'acte dit, sans champ en trop.
    { ...BASE, registre: { ...BASE.registre!, source: 'devine' } },
    { ...BASE, registre: { ...BASE.registre!, locataire: 'C' } },
    { ...BASE, registre: { ...BASE.registre!, plafond_cents: 0 } },
    { ...BASE, registre: { ...BASE.registre!, plafond_cents: 10.5 } },
    { ...BASE, registre: { ...BASE.registre!, revenu: 3000 } },
    { ...BASE, registre: undefined },
    // Quatre evenements au plus, d'une nature connue.
    {
      ...BASE,
      evenements: Array(5).fill({ nature: 'fin_bail', effet_le: '2027-06-30', recu_le: null }),
    },
    { ...BASE, evenements: [{ nature: 'impaye', effet_le: '2027-06-30', recu_le: null }] },
    { ...BASE, evenements: [{ nature: 'fin_bail', effet_le: '2027-06-30' }] },
    // Le journal ne nomme personne : ni acteur, ni adresse, ni fait inconnu.
    { ...BASE, journal: [{ ...BASE.journal[0]!, action: 'paiement' }] },
    { ...BASE, journal: [{ ...BASE.journal[0]!, acteur: '22222222-2222-4222-8222-222222222222' }] },
    { ...BASE, journal: [{ ...BASE.journal[0]!, quand: '2026-12-15 09:00:00+00' }] },
    { ...BASE, journal: Array(JOURNAL_MAX + 1).fill(BASE.journal[0]) },
    // Aucun champ en trop ne voyage jusqu'au papier.
    { ...BASE, dette_cents: 120000 },
  ])
    expect(donneesBordereau.safeParse(fausse).success, JSON.stringify(fausse).slice(0, 200)).toBe(
      false,
    )
  expect(() => redigerBordereau({ ...BASE, pieces: [piece] })).toThrow()
})
