import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'

import { JustificatifAgence, JustificatifGarant } from '@/components/dossiers/JustificatifIdentite'
import { complements } from '@/lib/content/complements'
import { complements as complementsEn } from '@/lib/content/en/complements'
import { justificatifIdentite as en } from '@/lib/content/en/justificatif-identite'
import { questions as questionsEn } from '@/lib/content/en/questions'
import { justificatifIdentite as fr } from '@/lib/content/justificatif-identite'
import { confidentialite } from '@/lib/content/juridique'
import { questions } from '@/lib/content/questions'

/**
 * Le justificatif d'identite a usage unique : ce que les deux aides disent
 * (ADR 0038).
 *
 * Cloison recoit ce justificatif et ne le verifie pas. Chaque phrase tient
 * donc a ce qui est etabli : ce que le garant indique dans l'application, ce
 * que l'agence peut controler sur la copie qu'elle ouvre, et ce que cette
 * copie ne permet pas. Un texte qui promettrait une verification, ou qui
 * enverrait l'agence soumettre une image au service officiel, fait echouer
 * ces essais.
 */

/** Le texte que lit une personne, balises retirees et entites decodees. */
function lisible(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Toutes les phrases d'une langue, les fonctions appelees avec un exemple. */
function phrases(texte: typeof fr | typeof en, motif: string): string[] {
  return [
    texte.garant.titre,
    texte.garant.quoi,
    texte.garant.reglagesTitre,
    texte.garant.destinataire('Agence du Centre'),
    texte.garant.destinataireInconnu,
    texte.garant.duree,
    texte.garant.motif,
    texte.garant.depot,
    texte.garant.limites,
    texte.garant.copieDemandee,
    texte.garant.copiee,
    texte.agence.titre,
    texte.agence.quoi,
    texte.agence.controlesTitre,
    ...texte.agence.controles,
    texte.agence.authenticite,
    texte.agence.copie,
    texte.agence.decision(motif),
  ]
}

describe('ce que les textes disent, et ce qu ils ne disent pas', () => {
  test('le lien est celui du site officiel, en https, le meme dans les deux langues', () => {
    expect(fr.site.href).toBe('https://france-identite.gouv.fr/justificatif/')
    expect(en.site).toEqual(fr.site)
    const adresse = new URL(fr.site.href)
    expect(adresse.protocol).toBe('https:')
    // Le libelle est le nom de domaine : la personne voit ou elle va.
    expect(adresse.hostname).toBe(fr.site.libelle)
    expect(adresse.hostname.endsWith('.gouv.fr')).toBe(true)
    // Aucun lien vers le service de verification : la copie de l'agence n'y passerait pas.
    for (const phrase of [...phrases(fr, 'x'), ...phrases(en, 'x'), fr.site.href])
      expect(phrase).not.toMatch(/idp\.france-identite|valider-attest/)
  })

  test('aucune phrase ne promet une verification par Cloison', () => {
    for (const phrase of phrases(fr, complements.motifs.copie_titre)) {
      expect(phrase).not.toMatch(/authentifi|certifi|garanti|infalsifiable|conforme|fiable/i)
      // « vérifie » n'apparait que pour dire que Cloison ne le fait pas.
      if (/v[ée]rifi/i.test(phrase))
        expect(phrase).toMatch(/Cloison ne vérifie pas|service de vérification en ligne/)
    }
    for (const phrase of phrases(en, complementsEn.motifs.copie_titre)) {
      expect(phrase).not.toMatch(/authenticated|certified|guaranteed|tamper|trusted|genuine/i)
      if (/verif/i.test(phrase))
        expect(phrase).toMatch(/Cloison does not verify|online verification service/)
    }
    expect(fr.agence.decision('x')).toMatch(/^Cloison ne vérifie pas ce justificatif\./)
    expect(en.agence.decision('x')).toMatch(/^Cloison does not verify this proof\./)
  })

  test('le garant lit les trois reglages de l application, puis comment deposer', () => {
    expect(fr.garant.destinataire('Agence du Centre')).toBe(
      'Destinataire : Agence du Centre, l’agence qui examine ce dossier.',
    )
    expect(fr.garant.duree).toMatch(/^Durée de validité : trois mois/)
    expect(fr.garant.motif).toMatch(/^Motif : /)
    // Le PDF tel quel : une impression, une photo ou une capture perdent la signature.
    expect(fr.garant.depot).toContain('tel que l’application vous le remet')
    expect(fr.garant.depot).toMatch(
      /Imprimé, photographié ou capturé à l’écran, il perd sa signature/,
    )
    expect(en.garant.destinataire('Agence du Centre')).toBe(
      'Recipient: Agence du Centre, the agency reviewing this file.',
    )
    expect(en.garant.duree).toMatch(/^Validity: three months/)
    expect(en.garant.depot).toMatch(/loses its signature/)
  })

  test('le garant sait qu il ne vaut que pour cette agence, et qu elle peut preferer la copie', () => {
    expect(fr.garant.limites).toContain('ne vaut que pour cette agence')
    expect(fr.garant.limites).toContain('pour un autre dossier, créez-en un nouveau')
    expect(fr.garant.limites).toContain('la copie de votre carte ou de votre passeport')
    expect(fr.garant.limites).toContain('tous les organismes ne l’acceptent pas encore')
    expect(en.garant.limites).toContain('only valid for this agency')
    expect(en.garant.limites).toContain('not every organisation accepts it yet')
    // Sans agence connue, on ne laisse pas deviner un destinataire.
    expect(fr.garant.destinataireInconnu).toContain('attendez de le connaître')
    expect(fr.garant.destinataireInconnu).toContain('ou déposez la copie de votre carte')
    expect(en.garant.destinataireInconnu).toContain('wait until you know it')
    // Le nom manque aussi pour un dossier de demonstration (0073) ou quand sa
    // lecture echoue : la phrase n'affirme pas que le dossier est sans agence.
    for (const phrase of [fr.garant.destinataireInconnu, en.garant.destinataireInconnu])
      expect(phrase).not.toMatch(/rattach|attached|aucune|\bnone\b/i)
  })

  test('l agence lit trois controles, et pourquoi sa copie ne se soumet pas au service en ligne', () => {
    expect(fr.agence.controles).toHaveLength(3)
    expect(en.agence.controles).toHaveLength(3)
    expect(fr.agence.controles[0]).toContain('destinataire')
    expect(fr.agence.controles[1]).toContain('date limite')
    expect(fr.agence.controles[2]).toContain('nom et prénoms')
    expect(fr.agence.authenticite).toContain('scannez son QR code')
    expect(fr.agence.authenticite).toContain('application France Identité')
    // La limite de l'image est dite : un code illisible n'est pas un refus du justificatif.
    expect(fr.agence.authenticite).toContain('Si le code ne se lit pas sur cette image')
    expect(fr.agence.copie).toMatch(/^Ne soumettez pas la copie ouverte ici/)
    expect(fr.agence.copie).toContain('image filigranée')
    expect(fr.agence.copie).toContain(
      'sans la signature électronique du fichier que le garant a déposé',
    )
    expect(en.agence.copie).toMatch(/^Do not submit the copy opened here/)
    expect(en.agence.copie).toContain('without the electronic signature')
  })

  test('la derniere phrase de l agence cite le motif tel que le formulaire l affiche', () => {
    expect(fr.agence.decision(complements.motifs.copie_titre)).toContain(
      '« Copie de la carte d’identité ou du passeport attendue »',
    )
    expect(en.agence.decision(complementsEn.motifs.copie_titre)).toContain(
      '“Copy of the identity card or passport expected”',
    )
  })

  test('chaque phrase tient en quelques lignes sur un telephone', () => {
    for (const phrase of [...phrases(fr, complements.motifs.copie_titre), ...phrases(en, 'x')]) {
      expect(phrase.length).toBeGreaterThan(10)
      expect(phrase.length).toBeLessThan(340)
    }
  })

  test('le garant et l agence sont vouvoyes', () => {
    for (const phrase of phrases(fr, complements.motifs.copie_titre))
      expect(phrase).not.toMatch(/\btu\b|\bton\b|\bta\b|\btes\b|\btoi\b/i)
  })
})

describe('l aide du garant', () => {
  const rendre = (
    agence: string | null,
    copieDemandee = false,
    texte: typeof fr | typeof en = fr,
    copiee = false,
  ) =>
    renderToStaticMarkup(
      <JustificatifGarant
        texte={texte}
        agence={agence}
        copieDemandee={copieDemandee}
        copiee={copiee}
      />,
    )

  test('repliee, elle nomme l agence a indiquer comme destinataire', () => {
    const html = rendre('Agence du Centre')
    expect(html).toMatch(/^<details class="aide-espace[^"]*"><summary>/)
    expect(html).not.toContain('<details open')
    const texte = lisible(html)
    expect(texte).toMatch(/^Déposer un justificatif France Identité à la place /)
    expect(texte).toContain('Destinataire : Agence du Centre, l’agence qui examine ce dossier.')
    expect(texte).not.toContain(fr.garant.destinataireInconnu)
    // Dans l'ordre ou la personne les rencontre dans l'application.
    const ordre = [
      fr.garant.quoi,
      'Destinataire',
      fr.garant.duree,
      fr.garant.motif,
      fr.garant.depot,
    ]
    const positions = ordre.map((morceau) => texte.indexOf(morceau))
    expect(positions.every((p) => p >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    expect(texte).toContain(fr.garant.limites)
    expect(html.match(/<li>/g)).toHaveLength(3)
  })

  test('sans agence rattachee, elle ne laisse deviner aucun destinataire', () => {
    const texte = lisible(rendre(null))
    expect(texte).toContain(fr.garant.destinataireInconnu)
    expect(texte).not.toMatch(/null|undefined/)
    expect(texte).not.toContain('l’agence qui examine ce dossier')
    // Une chaine vide n'est pas un nom d'agence.
    expect(lisible(rendre(''))).toContain(fr.garant.destinataireInconnu)
  })

  test('le nom de l agence est du texte, jamais du balisage', () => {
    const html = rendre('<img src=x onerror=alert(1)> & Fils')
    expect(html).not.toContain('<img')
    expect(lisible(html)).toContain('Destinataire : <img src=x onerror=alert(1)> & Fils, l’agence')
  })

  test('le lien officiel s ouvre a part et ne dit pas d ou vient la personne', () => {
    const html = rendre('Agence du Centre')
    const liens = html.match(/<a [^>]+>/g) ?? []
    expect(liens).toHaveLength(1)
    expect(liens[0]).toContain('href="https://france-identite.gouv.fr/justificatif/"')
    expect(liens[0]).toContain('target="_blank"')
    expect(liens[0]).toContain('rel="noopener noreferrer"')
    // Une cible tactile de 44 pixels, et l'ouverture dans un nouvel onglet annoncee.
    expect(liens[0]).toContain('min-h-[44px]')
    expect(html).toContain('<span class="sr-only"> (nouvel onglet)</span>')
  })

  test('quand l agence attend la copie du titre, le justificatif n est plus propose', () => {
    const html = rendre('Agence du Centre', true)
    expect(html).not.toContain('<details')
    expect(html).not.toContain('<a ')
    expect(lisible(html)).toBe(fr.garant.copieDemandee)
    expect(html).toContain('class="message-info')
  })

  test('une piece copiee d un autre dossier : l avis precede l aide, qui reste proposee', () => {
    const html = rendre('Agence des Lilas', false, fr, true)
    // Visible sans rien deplier : c'est lui qui evite a l'agence de lire un autre nom.
    expect(html).toMatch(/^<p class="message-info[^"]*">/)
    expect(html.indexOf(fr.garant.copiee.slice(0, 40))).toBeLessThan(html.indexOf('<details'))
    expect(html.match(/<details/g)).toHaveLength(1)
    expect(html).not.toContain('<details open')
    const texte = lisible(html)
    expect(texte.startsWith(fr.garant.copiee)).toBe(true)
    // Le remede passe par l'aide : elle nomme l'agence de ce dossier.
    expect(texte).toContain('Destinataire : Agence des Lilas, l’agence qui examine ce dossier.')
    expect(html.match(/<a /g)).toHaveLength(1)
    // Sans copie, aucun avis.
    expect(rendre('Agence des Lilas')).not.toContain('message-info')
    expect(lisible(rendre('Agence des Lilas'))).not.toContain(fr.garant.copiee)
  })

  test('l avis de copie dit le risque et les deux remedes, sans nommer personne', () => {
    expect(fr.garant.copiee).toContain('copiée depuis un autre de vos dossiers')
    expect(fr.garant.copiee).toContain('Si c’est un justificatif France Identité')
    expect(fr.garant.copiee).toContain(
      'le nom d’une autre agence, que l’agence de ce dossier lirait',
    )
    expect(fr.garant.copiee).toContain('Retirez-le')
    expect(fr.garant.copiee).toContain('un justificatif à son nom ou la copie de votre carte')
    expect(en.garant.copiee).toContain('copied from another of your files')
    expect(en.garant.copiee).toContain('it names another agency')
    expect(en.garant.copiee).toContain('or a copy of your card')
    // Conditionnel : Cloison ne sait pas si la piece est un justificatif.
    expect(fr.garant.copiee).not.toMatch(/votre justificatif|ce justificatif/i)
  })

  test('la copie du titre demandee l emporte sur l avis de copie', () => {
    const html = rendre('Agence des Lilas', true, fr, true)
    expect(lisible(html)).toBe(fr.garant.copieDemandee)
    expect(html.match(/message-info/g)).toHaveLength(1)
    expect(html).not.toContain('<details')
  })

  test('en anglais, la meme aide, avec le nom francais du document', () => {
    const texte = lisible(rendre('Agence du Centre', false, en))
    expect(texte).toMatch(/^Upload a France Identité proof of identity instead /)
    expect(texte).toContain('Recipient: Agence du Centre, the agency reviewing this file.')
    expect(texte).toContain('“justificatif d’identité à usage unique”')
    expect(texte).toContain('(new tab)')
    expect(lisible(rendre('Agence du Centre', true, en))).toBe(en.garant.copieDemandee)
    expect(lisible(rendre('Agence du Centre', false, en, true)).startsWith(en.garant.copiee)).toBe(
      true,
    )
  })
})

describe('l aide de l agence', () => {
  const rendre = (texte: typeof fr | typeof en = fr, motif = complements.motifs.copie_titre) =>
    renderToStaticMarkup(<JustificatifAgence texte={texte} motif={motif} />)

  test('repliee, elle dit ce qui se controle et ce que la copie ne permet pas', () => {
    const html = rendre()
    expect(html).toMatch(/^<details class="aide-espace[^"]*"><summary>/)
    const texte = lisible(html)
    expect(texte).toMatch(/^Si c’est un justificatif France Identité /)
    for (const controle of fr.agence.controles) expect(texte).toContain(controle)
    expect(html.match(/<li>/g)).toHaveLength(3)
    const ordre = [fr.agence.quoi, fr.agence.controles[0], fr.agence.authenticite, fr.agence.copie]
    const positions = ordre.map((morceau) => texte.indexOf(morceau))
    expect(positions.every((p) => p >= 0)).toBe(true)
    expect([...positions].sort((a, b) => a - b)).toEqual(positions)
    // La derniere phrase : Cloison ne verifie pas, et comment demander la copie d'un titre.
    expect(texte).toContain(
      'Cloison ne vérifie pas ce justificatif. Si vous préférez la copie d’un titre, demandez un remplacement avec le motif « Copie de la carte d’identité ou du passeport attendue ».',
    )
  })

  test('un seul lien, vers la page officielle, jamais vers le service de verification', () => {
    const html = rendre()
    const liens = html.match(/<a [^>]+>/g) ?? []
    expect(liens).toHaveLength(1)
    expect(liens[0]).toContain('href="https://france-identite.gouv.fr/justificatif/"')
    expect(liens[0]).toContain('rel="noopener noreferrer"')
    expect(html).not.toMatch(/idp\.france-identite|valider-attest/)
  })

  test('en anglais, la meme aide', () => {
    const texte = lisible(rendre(en, complementsEn.motifs.copie_titre))
    expect(texte).toMatch(/^If it is a France Identité proof of identity /)
    for (const controle of en.agence.controles) expect(texte).toContain(controle)
    expect(texte).toContain('request a replacement with the reason “Copy of the identity card')
  })
})

describe('les pages publiques disent la meme chose', () => {
  const question = (groupes: typeof questions.groupes | typeof questionsEn.groupes, id: string) =>
    groupes.find((g) => g.id === id)!.questions.find((q) => /France Identité/.test(q.question)) as
      { question: string; reponse: string } | undefined

  test('le garant lit qu il peut le deposer, tel quel, et que l agence peut preferer la copie', () => {
    const garant = question(questions.groupes, 'garant')!
    expect(garant.reponse).toMatch(/^Oui\./)
    expect(garant.reponse).toContain('au nom de l’agence qui suit votre dossier')
    expect(garant.reponse).toContain('déposez le PDF tel quel')
    expect(garant.reponse).toContain('en copie filigranée')
    expect(garant.reponse).toContain('tous les organismes n’acceptent pas ce justificatif')
    expect(question(questionsEn.groupes, 'garant')!.reponse).toMatch(/^Yes\./)
  })

  test('l agence lit que Cloison ne le verifie pas a sa place', () => {
    const agence = question(questions.groupes, 'agence')!
    expect(agence.reponse).toContain('Cloison ne le vérifie pas à votre place')
    expect(agence.reponse).toContain('libre de demander au garant la copie')
    expect(question(questionsEn.groupes, 'agence')!.reponse).toContain(
      'Cloison does not verify it for you',
    )
    // Le locataire n'a rien a en savoir : il ne voit pas les pieces.
    expect(question(questions.groupes, 'locataire')).toBeUndefined()
  })

  test('la politique de confidentialite reste vraie : la piece d identite n est lue par aucune machine', () => {
    const texte = JSON.stringify(confidentialite)
    expect(texte).toContain(
      'La pièce d’identité n’est ni lue automatiquement ni comparée à un visage.',
    )
    expect(texte).toContain('L’agence ne reçoit jamais le fichier d’origine.')
  })
})
