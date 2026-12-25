import { PDFDocument, StandardFonts } from 'pdf-lib'
import { expect, test } from 'vitest'
import {
  dateDeParis,
  donneesAttestation,
  genererAttestationBail,
  nomImprimable,
  redigerAttestation,
  type DonneesAttestation,
} from '@/lib/signature/attestation-bail'

// L'attestation de remise du bail (0107) : elle rapporte les faits du journal,
// dans l'ordre ou ils se sont produits, et dit ce qu'elle ne prouve pas.
const BASE: DonneesAttestation = {
  acte: '11111111-1111-4111-8111-111111111111',
  modele: 'cloison-cautionnement-2026-11',
  agence: 'Agence Témoin',
  caution: 'Dominique Martin',
  environnement: 'production',
  valide_le: '2026-12-15T12:00:00.000Z',
  archive_le: '2026-12-15T13:00:00.000Z',
  declarations: {
    bailleur: 'societe_familiale',
    couverture: 'aucune',
    locataire: 'etudiant_boursier',
    declare_le: '2026-12-15T09:00:00.000Z',
  },
  baux: [
    {
      empreinte: 'ab'.repeat(32),
      taille: 2516582,
      confirme_le: '2026-12-15T10:00:00.000Z',
      ouvert_le: '2026-12-15T11:30:00.000Z',
      ouvertures: 2,
    },
  ],
  // 23 h 30 en temps universel : deja le 16 a Paris.
  etablie_le: '2026-12-15T23:30:00.000Z',
}
const textes = (d: DonneesAttestation) =>
  redigerAttestation(d).blocs.map((bloc) =>
    bloc.type === 'champ' ? `${bloc.libelle} | ${bloc.valeur}` : bloc.texte,
  )

test('un instant se lit a l heure de Paris, et le dit', () => {
  expect(dateDeParis('2026-12-15T23:30:00.000Z')).toBe('16 décembre 2026 à 00:30 (heure de Paris)')
  // L'ete, Paris est a deux heures du temps universel.
  expect(dateDeParis('2026-07-01T10:05:00.000Z')).toBe('1 juillet 2026 à 12:05 (heure de Paris)')
})

test('l attestation designe l acte, la caution, le fichier et ses dates', () => {
  const lu = textes(BASE)
  expect(lu[0]).toBe('Attestation de remise du bail à la caution')
  expect(lu[1]).toBe(
    'Établie par Cloison à partir de son journal, le 16 décembre 2026 à 00:30 (heure de Paris).',
  )
  expect(lu).toContain(`Identifiant de l’acte chez Cloison | ${BASE.acte}`)
  expect(lu).toContain('Modèle d’acte | cloison-cautionnement-2026-11')
  expect(lu).toContain('Agence | Agence Témoin')
  expect(lu).toContain('Caution | Dominique Martin')
  expect(lu.some((l) => /^Fichier \| PDF de 2.516.582 octets$/u.test(l))).toBe(true)
  expect(lu).toContain(`Empreinte SHA-256 | ${'ab'.repeat(32)}`)
  expect(lu).toContain('Déposé par l’agence le | 15 décembre 2026 à 11:00 (heure de Paris)')
  expect(lu).toContain(
    'Première ouverture depuis l’espace de la caution | 15 décembre 2026 à 12:30 (heure de Paris)',
  )
  expect(lu).toContain('Nombre d’ouvertures depuis l’espace de la caution | 2')
  // L'empreinte et l'identifiant sont en chasse fixe : ils se recopient sans erreur.
  const chasses = redigerAttestation(BASE)
    .blocs.filter((bloc) => bloc.type === 'champ' && bloc.chasse)
    .map((bloc) => (bloc.type === 'champ' ? bloc.valeur : ''))
  expect(chasses).toEqual([BASE.acte, 'ab'.repeat(32)])
})

test('la chronologie range les faits dans l ordre ou ils se sont produits', () => {
  const chronologie = (d: DonneesAttestation) => {
    const lu = textes(d)
    return lu
      .slice(lu.indexOf('Chronologie') + 1, lu.indexOf('Ce que cette attestation établit'))
      .map((ligne) => ligne.split(' | ')[1] ?? ligne)
  }
  expect(chronologie(BASE)).toEqual([
    'Préparation du projet d’acte par l’agence, avec ses déclarations',
    'Dépôt du fichier par l’agence',
    'Première ouverture du fichier depuis l’espace de la caution',
    'Validation du projet d’acte par la caution',
    'Acte signé, archivé avec sa preuve de signature',
  ])
  // Un bail remis apres la signature se lit comme tel : il vient en dernier.
  expect(
    chronologie({
      ...BASE,
      baux: [
        {
          ...BASE.baux[0]!,
          confirme_le: '2026-12-15T14:00:00.000Z',
          ouvert_le: null,
          ouvertures: 0,
        },
      ],
    }),
  ).toEqual([
    'Préparation du projet d’acte par l’agence, avec ses déclarations',
    'Validation du projet d’acte par la caution',
    'Acte signé, archivé avec sa preuve de signature',
    'Dépôt du fichier par l’agence',
  ])
  // Rien n'est invente : sans validation, la chronologie le dit.
  expect(chronologie({ ...BASE, declarations: null, valide_le: null, archive_le: null })).toEqual([
    'Dépôt du fichier par l’agence',
    'Première ouverture du fichier depuis l’espace de la caution',
    'À la date de cette attestation, la caution n’a pas validé le projet d’acte.',
  ])
  expect(chronologie({ ...BASE, archive_le: null }).at(-1)).toBe(
    'À la date de cette attestation, l’acte n’est pas encore signé et archivé.',
  )
})

test('un bail jamais ouvert le dit, sans date inventee', () => {
  const lu = textes({
    ...BASE,
    baux: [{ ...BASE.baux[0]!, ouvert_le: null, ouvertures: 0 }],
  })
  expect(lu).toContain('Première ouverture depuis l’espace de la caution | Aucune à ce jour')
  expect(lu).toContain('Nombre d’ouvertures depuis l’espace de la caution | 0')
  expect(lu.join('\n')).not.toContain('Première ouverture du fichier')
})

test('les declarations de l agence sont rapportees dans ses mots, et dites non verifiees', () => {
  const lu = textes(BASE)
  const debut = lu.indexOf('Ce que l’agence a déclaré en préparant l’acte')
  // Apres l'acte, avant le fichier : c'est le cadre dans lequel le bail est remis.
  expect(debut).toBeGreaterThan(lu.indexOf('Caution | Dominique Martin'))
  expect(debut).toBeLessThan(lu.indexOf('Le fichier remis'))
  expect(lu.slice(debut + 1, debut + 5)).toEqual([
    'Bailleur | une société civile constituée entre parents et alliés jusqu’au quatrième degré',
    'Assurance ou autre garantie du bailleur | Non',
    'Locataire | étudiant boursier',
    'Déclaré le | 15 décembre 2026 à 10:00 (heure de Paris)',
  ])
  const reserve =
    'Les déclarations de l’agence sont rapportées telles qu’elle les a faites. Cloison ne les a pas vérifiées.'
  expect(lu.indexOf(reserve)).toBeGreaterThan(lu.indexOf('Ce qu’elle n’établit pas'))
  // Un acte prepare avant ces questions n'en dit rien, et n'invente aucune preparation.
  const sans = textes({ ...BASE, declarations: null }).join('\n')
  expect(sans).not.toContain('a déclaré')
  expect(sans).not.toContain('déclarations')
  expect(sans).not.toContain('Bailleur')
  expect(sans).toContain('ne vaut pas avis juridique')
})

test('plusieurs fichiers sont numerotes, chacun avec ses propres faits', () => {
  const lu = textes({
    ...BASE,
    baux: [
      BASE.baux[0]!,
      {
        empreinte: 'cd'.repeat(32),
        taille: 4096,
        confirme_le: '2026-12-16T09:00:00.000Z',
        ouvert_le: null,
        ouvertures: 0,
      },
    ],
    etablie_le: '2026-12-17T09:00:00.000Z',
  })
  expect(lu).toContain('Fichier remis n° 1')
  expect(lu).toContain('Fichier remis n° 2')
  expect(lu).toContain(`Empreinte SHA-256 | ${'cd'.repeat(32)}`)
  expect(lu).toContain(
    '16 décembre 2026 à 10:00 (heure de Paris) | Dépôt du fichier n° 2 par l’agence',
  )
})

test('elle dit ce qu elle etablit, et ce qu elle n etablit pas', () => {
  const lu = textes(BASE).join('\n')
  expect(lu).toContain('Ce que cette attestation établit')
  expect(lu).toContain('Cloison l’a relu en entier et a recalculé son empreinte')
  expect(lu).toContain('a commencé à lui transmettre le fichier')
  expect(lu).toContain('Ce qu’elle n’établit pas')
  expect(lu).toContain('Cloison n’a pas lu le contenu du fichier')
  expect(lu).toContain('Elle ne dit pas que la caution a lu le document')
  expect(lu).toContain('ne vaut pas avis juridique')
  // Elle rapporte des faits : aucun mot ne dit le cautionnement valable.
  expect(lu).not.toMatch(/cautionnement est valable|conforme à la loi|garantit/u)
})

test('un acte de l environnement de test s annonce comme sans valeur', () => {
  const avertissement = 'Environnement de test'
  expect(textes({ ...BASE, environnement: 'sandbox' }).join('\n')).toContain(avertissement)
  expect(textes(BASE).join('\n')).not.toContain(avertissement)
})

test('le PDF est un A4 lisible, deterministe, date de l attestation', async () => {
  const pdf = await genererAttestationBail(BASE)
  expect(Buffer.from(pdf.subarray(0, 5)).toString()).toBe('%PDF-')
  // Memes donnees, memes octets.
  expect(Buffer.from(await genererAttestationBail(BASE)).equals(Buffer.from(pdf))).toBe(true)
  const doc = await PDFDocument.load(pdf)
  expect(doc.getTitle()).toBe('Attestation de remise du bail à la caution')
  expect(doc.getCreator()).toBe('Cloison')
  expect(doc.getCreationDate()?.toISOString()).toBe(BASE.etablie_le)
  expect(doc.getPageCount()).toBeLessThanOrEqual(2)
  for (const page of doc.getPages()) {
    expect(Math.round(page.getWidth())).toBe(595)
    expect(Math.round(page.getHeight())).toBe(842)
  }
  // Trois fichiers et de longs noms tiennent encore, sur plus de pages s'il le faut.
  const long = await genererAttestationBail({
    ...BASE,
    agence: 'Agence '.repeat(30).trim(),
    caution: 'Marie-Dominique de la Très Longue Lignée',
    baux: [1, 2, 3].map((n) => ({
      ...BASE.baux[0]!,
      empreinte: `${n}`.repeat(64),
      confirme_le: `2026-12-1${n}T10:00:00.000Z`,
      ouvert_le: `2026-12-1${n}T11:00:00.000Z`,
    })),
  })
  expect((await PDFDocument.load(long)).getPageCount()).toBeGreaterThanOrEqual(2)
})

test('les donnees sont strictes : rien de plus, rien de faux', () => {
  expect(donneesAttestation.safeParse(BASE).success).toBe(true)
  for (const fausse of [
    { ...BASE, baux: [] },
    { ...BASE, baux: Array(4).fill(BASE.baux[0]) },
    { ...BASE, acte: 'pas-un-uuid' },
    { ...BASE, etablie_le: '16/12/2026' },
    { ...BASE, baux: [{ ...BASE.baux[0]!, empreinte: 'AB'.repeat(32) }] },
    { ...BASE, baux: [{ ...BASE.baux[0]!, taille: 7 }] },
    // Une declaration ne porte que les reponses du formulaire, et sa date.
    { ...BASE, declarations: { ...BASE.declarations!, bailleur: 'inconnu' } },
    { ...BASE, declarations: { ...BASE.declarations!, declare_le: undefined } },
    { ...BASE, declarations: { ...BASE.declarations!, commentaire: 'libre' } },
    { ...BASE, declarations: undefined },
    // Aucun champ en trop ne voyage jusqu'au papier.
    { ...BASE, revenu: 3000 },
    { ...BASE, baux: [{ ...BASE.baux[0]!, depose_par: '22222222-2222-4222-8222-222222222222' }] },
  ])
    expect(donneesAttestation.safeParse(fausse).success, JSON.stringify(fausse)).toBe(false)
  expect(() => redigerAttestation({ ...BASE, baux: [] })).toThrow()
})

test('un nom que la police ne sait pas ecrire perd ses signes, et l attestation le dit', async () => {
  const police = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica)
  // Le francais s'ecrit tel quel, apostrophe typographique et cedille comprises.
  expect(nomImprimable('Françoise d’Aÿ-Œuvré', police)).toEqual({
    texte: 'Françoise d’Aÿ-Œuvré',
    retouche: false,
  })
  expect(nomImprimable('Lech Wałęsa', police)).toEqual({ texte: 'Lech Walesa', retouche: true })
  expect(nomImprimable('Ionuț Șerban', police)).toEqual({ texte: 'Ionut Serban', retouche: true })
  expect(nomImprimable('Ayşe Çağlar', police)).toEqual({ texte: 'Ayse Caglar', retouche: true })
  // Un nom dans un autre alphabet ne se devine pas : il est marque, pas invente.
  expect(nomImprimable('Ναταλία', police)).toEqual({ texte: '???????', retouche: true })

  const note = 'L’identifiant de l’acte fait foi.'
  expect(textes(BASE).join('\n')).not.toContain(note)
  expect(
    redigerAttestation(BASE, true)
      .blocs.map((bloc) => (bloc.type === 'champ' ? bloc.valeur : bloc.texte))
      .join('\n'),
  ).toContain(note)
  // L'agence obtient quand meme sa piece.
  const pdf = await genererAttestationBail({ ...BASE, caution: 'Lech Wałęsa' })
  expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThanOrEqual(1)
  expect(Buffer.from(pdf).equals(Buffer.from(await genererAttestationBail(BASE)))).toBe(false)
})
