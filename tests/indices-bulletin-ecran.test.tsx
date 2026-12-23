import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test } from 'vitest'

import { IndicesBulletin } from '@/components/dossiers/IndicesBulletin'
import { FournisseurLangue } from '@/components/langue/LangueContexte'
import { indicesBulletin as en } from '@/lib/content/en/indices-bulletin'
import { indicesBulletin as fr } from '@/lib/content/indices-bulletin'
import { CONSTATS } from '@/lib/indices/resultat'

/**
 * Les deux indices sur un bulletin de paie : ce que l'agence lit (ADR 0039).
 *
 * Ces textes portent la promesse de la fonction autant que le code : deux
 * reponses seulement pour le fichier, jamais « faux », et chaque resultat dit
 * ce qu'il ne prouve pas. Un texte qui conclurait a la place de l'agent fait
 * echouer ces essais.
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
function phrases(valeur: unknown): string[] {
  if (typeof valeur === 'string') return [valeur]
  if (typeof valeur === 'function') return phrases(valeur('30 juin 2024'))
  if (valeur && typeof valeur === 'object') return Object.values(valeur).flatMap(phrases)
  return []
}

const rendre = (
  options: Partial<Parameters<typeof IndicesBulletin>[0]> = {},
  langue: 'fr' | 'en' = 'fr',
) =>
  renderToStaticMarkup(
    <FournisseurLangue langue={langue}>
      <IndicesBulletin
        pieceId="11111111-1111-4111-8111-111111111111"
        pdf
        employeur
        proprietes
        {...options}
      />
    </FournisseurLangue>,
  )

describe('ce que les textes disent, et ce qu ils ne disent pas', () => {
  test('deux reponses seulement pour le fichier, et jamais « faux »', () => {
    expect(fr.proprietes.origine).toBe('PDF d’origine')
    expect(fr.proprietes.nonVerifiable).toBe('Non vérifiable')
    expect(fr.proprietes.image).toMatch(/^Non vérifiable : /)
    expect(en.proprietes.origine).toBe('Original PDF')
    expect(en.proprietes.nonVerifiable).toBe('Cannot be verified')
    expect(en.proprietes.image).toMatch(/^Cannot be verified: /)
    for (const phrase of phrases(fr))
      expect(phrase).not.toMatch(/\bfaux\b|\bfausse\b|falsifi|fraud|contrefa|suspect|douteu/i)
    for (const phrase of phrases(en))
      expect(phrase).not.toMatch(/\bfake\b|\bfalse\b|forg|fraud|counterfeit|suspicious|tamper/i)
  })

  test('aucune phrase ne promet une preuve ou une verification', () => {
    for (const phrase of phrases(fr)) {
      expect(phrase).not.toMatch(/authenti|certifi|garanti|\bfiable|conforme/i)
      // « preuve » n'apparait que pour dire que ce n'en est pas une.
      if (/preuve/i.test(phrase)) expect(phrase).toMatch(/jamais une preuve|pas une preuve/)
      // « vérifi » n'apparait que dans « non vérifiable » et « ne vérifie pas ».
      for (const mot of phrase.match(/\S*v[ée]rifi\S*/gi) ?? [])
        expect(mot.toLowerCase()).toMatch(/^(vérifiable|vérifie)\b/)
    }
    expect(fr.proprietes.constats.signature_non_verifiee).toContain('que Cloison ne vérifie pas')
    for (const phrase of phrases(en)) {
      expect(phrase).not.toMatch(/authentic|certif|guarantee|reliable|trusted|genuine/i)
      if (/proof/i.test(phrase)) expect(phrase).toMatch(/never proof|not proof/)
    }
  })

  test('chaque resultat dit ce qu il ne prouve pas', () => {
    expect(fr.aide).toContain(
      'Ce sont des indices, jamais une preuve : la décision vous appartient.',
    )
    expect(fr.proprietes.origineAide).toContain('C’est un indice, pas une preuve')
    expect(fr.proprietes.origineAide).toContain('quelqu’un peut les remettre en ordre')
    expect(fr.proprietes.nonVerifiableAide).toContain('cela ne dit rien de la pièce')
    // Les causes ordinaires sont nommees : un vrai bulletin sort ainsi.
    expect(fr.proprietes.nonVerifiableAide).toMatch(/imprimé en PDF, numérisé, fusionné/)
    expect(fr.proprietes.image).toContain('cela ne dit rien de la pièce')
    expect(fr.employeur.limite).toContain('Il ne dit pas que le garant y travaille')
    expect(fr.employeur.limite).toContain('n’importe qui peut citer une vraie entreprise')
    expect(fr.employeur.introuvableAide).toContain('cela ne suffit pas à conclure')
    expect(fr.employeur.indisponibleAide).toContain('Cela ne dit rien de l’employeur')
    expect(en.aide).toContain('These are clues, never proof: the decision is yours.')
    expect(en.proprietes.origineAide).toContain('It is a clue, not proof')
    expect(en.proprietes.nonVerifiableAide).toContain('says nothing about the document')
    expect(en.employeur.limite).toContain('It does not say that the guarantor works there')
    expect(en.employeur.introuvableAide).toContain('not enough to conclude anything')
  })

  test('l agence sait ce qui part, ce qui s inscrit et ce qui reste', () => {
    expect(fr.aide).toContain('Deux contrôles sans IA, à votre demande.')
    expect(fr.aide).toContain('s’inscrit à l’historique des accès, que le garant peut lire')
    expect(fr.aide).toContain('aucun résultat n’est enregistré')
    expect(fr.employeur.aide).toContain(
      'Seul ce numéro est envoyé à l’annuaire, un service de l’État.',
    )
    expect(fr.proprietes.aide).toContain('Aucune IA n’intervient')
    expect(fr.temporaire).toContain('non enregistré dans le dossier')
    expect(en.aide).toContain('recorded in the access history, which the guarantor can read')
    expect(en.employeur.aide).toContain('Only this number is sent to the register')
  })

  test('chaque constat de la regle a sa phrase, dans les deux langues', () => {
    expect(Object.keys(fr.proprietes.constats).sort()).toEqual([...CONSTATS].sort())
    expect(Object.keys(en.proprietes.constats).sort()).toEqual([...CONSTATS].sort())
    // Un constat decrit le fichier, a la troisieme personne : il n'accuse personne.
    for (const phrase of Object.values(fr.proprietes.constats))
      expect(phrase).toMatch(/^(Il |Le |Ses )/)
    for (const phrase of Object.values(en.proprietes.constats))
      expect(phrase).toMatch(/^(It |Its |The )/)
  })

  test('le vouvoiement et la typographie de l espace agence', () => {
    for (const phrase of phrases(fr)) {
      expect(phrase).not.toMatch(/\b(tu|ton|ta|tes|toi)\b/i)
      // Apostrophe typographique, et aucune espace insecable saisie a la main.
      expect(phrase).not.toMatch(/['\u00a0\u202f]/)
    }
    for (const phrase of phrases(en)) expect(phrase).not.toMatch(/['\u00a0\u202f]/)
  })
})

describe('le panneau, avant toute demande', () => {
  test('replie, il porte les deux indices et aucun resultat', () => {
    const html = rendre()
    expect(html).toMatch(/^<details class="[^"]*"><summary/)
    expect(html).not.toContain('<details open')
    const texte = lisible(html)
    expect(texte).toContain(fr.titre)
    expect(texte).toContain(fr.employeur.titre)
    expect(texte).toContain(fr.proprietes.titre)
    expect(texte).toContain(fr.employeur.lancer)
    expect(texte).toContain(fr.proprietes.lancer)
    for (const absent of [
      fr.temporaire,
      fr.effacer,
      fr.erreur,
      fr.proprietes.origine,
      fr.proprietes.nonVerifiable,
      fr.employeur.trouve,
      fr.employeur.forme,
      fr.employeur.cle,
    ])
      expect(texte).not.toContain(absent)
    expect(html).not.toContain('role="alert"')
    // Une zone d'annonce par indice : le resultat est lu quand il arrive.
    expect(html.match(/role="status" aria-live="polite"/g)).toHaveLength(2)
  })

  test('le champ du SIRET se saisit au clavier numerique, sans memoire du navigateur', () => {
    const html = rendre()
    const champ = /<input[^>]*>/.exec(html)![0]
    for (const attribut of [
      'type="text"',
      'inputMode="numeric"',
      'maxLength="24"',
      'autoComplete="off"',
      'spellCheck="false"',
      'aria-invalid="false"',
      'value=""',
    ])
      expect(champ).toContain(attribut)
    // Le format attendu est relie au champ, et annonce avec lui.
    const decrit = /aria-describedby="([^"]+)"/.exec(champ)![1]!
    expect(html).toContain(`<p id="${decrit}"`)
    expect(html).toMatch(new RegExp(`<label[^>]*>${fr.employeur.champ}<input`))
    expect(html).toContain('<form noValidate=""')
    expect(html).toMatch(/<button type="submit"[^>]*>Contrôler l’employeur<\/button>/)
  })

  test('chaque indice suit sa propre activation', () => {
    const employeur = lisible(rendre({ proprietes: false }))
    expect(employeur).toContain(fr.employeur.titre)
    expect(employeur).not.toContain(fr.proprietes.titre)
    expect(employeur).not.toContain(fr.proprietes.lancer)
    const proprietes = rendre({ employeur: false })
    expect(lisible(proprietes)).toContain(fr.proprietes.lancer)
    expect(lisible(proprietes)).not.toContain(fr.employeur.titre)
    expect(proprietes).not.toContain('<input')
  })

  test('un bulletin depose en image a sa reponse ecrite, sans bouton', () => {
    const html = rendre({ pdf: false })
    const texte = lisible(html)
    expect(texte).toContain(fr.proprietes.image)
    expect(texte).not.toContain(fr.proprietes.lancer)
    expect(texte).not.toContain(fr.proprietes.aide)
    // Le controle de l'employeur ne depend pas du fichier.
    expect(texte).toContain(fr.employeur.lancer)
    expect(html.match(/role="status" aria-live="polite"/g)).toHaveLength(1)
  })

  test('le panneau suit la langue de l espace', () => {
    const texte = lisible(rendre({}, 'en'))
    expect(texte).toContain(en.titre)
    expect(texte).toContain(en.employeur.lancer)
    expect(texte).toContain(en.proprietes.lancer)
    expect(texte).not.toContain(fr.employeur.lancer)
    expect(lisible(rendre({ pdf: false }, 'en'))).toContain(en.proprietes.image)
  })
})
