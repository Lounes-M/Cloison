import type { Textes } from '@/lib/i18n'
import type { indicesBulletin as Fr } from '../indices-bulletin'

/**
 * Les deux indices sur un bulletin de paie, en anglais. « SIRET » et « APE »
 * restent cites : ce sont les mots imprimes sur le bulletin.
 */
export const indicesBulletin: Textes<typeof Fr> = {
  titre: 'Clues on this payslip',
  aide: 'Two checks without AI, at your request. Each request is recorded in the access history, which the guarantor can read, and no result is saved. These are clues, never proof: the decision is yours.',
  erreur: 'Check unavailable: access, quota or processing issue. You can still open the document.',
  temporaire: 'Temporary result, not saved in the file. The decision is yours.',
  effacer: 'Clear the result',
  oui: 'Yes',
  non: 'No',
  employeur: {
    titre: 'Employer in the business register',
    aide: 'Enter the SIRET number printed on the payslip. Cloison shows what the French public business register says about it. Only this number is sent to the register, a French government service.',
    champ: 'Employer’s SIRET number',
    format: '14 digits',
    lancer: 'Check the employer',
    attente: 'Checking…',
    forme: 'A SIRET number has 14 digits.',
    cle: 'This number fails its check digit: a single typo is enough. Read it again on the payslip.',
    indisponible: 'Register unavailable',
    indisponibleAide:
      'The business register did not answer. This says nothing about the employer: try again in a few minutes.',
    introuvable: 'No business found for this number',
    introuvableAide:
      'The register returns no business for this number. It does not publish every business: this is not enough to conclude anything. Read the number again, then review the document as usual.',
    trouve: 'Business found in the register',
    denomination: 'Name',
    etat: 'Business status',
    enActivite: 'Active',
    cessee: 'Closed',
    cesseeLe: (jour: string) => `Closed on ${jour}`,
    creeeLe: 'Business created on',
    activite: 'Business activity (APE code)',
    etablissement: 'Establishment with this number',
    etablissementOuvert: 'Active',
    etablissementFerme: 'Closed',
    etablissementFermeLe: (jour: string) => `Closed on ${jour}`,
    etablissementCreeLe: 'Establishment created on',
    etablissementActivite: 'Establishment activity (APE code)',
    commune: 'Town',
    siege: 'Head office',
    sansEtablissement:
      'The register knows this business, but did not return the establishment with this number.',
    comparer:
      'Compare with the payslip: the employer’s name and address, its APE code, and the dates. A pay period before the business was created, or after it closed, deserves a closer look.',
    limite:
      'This check says that an employer exists. It does not say that the guarantor works there: anyone can quote a real business.',
  },
  proprietes: {
    titre: 'File properties',
    aide: 'A PDF declares the software that produced it, its dates and how many times it was saved. Cloison reads these properties from the uploaded file. No AI is involved and nothing from the document is sent to a third party.',
    lancer: 'Read the file properties',
    attente: 'Reading…',
    image:
      'Cannot be verified: this payslip was uploaded as an image. A photo or a screenshot does not carry the properties of a PDF, and this says nothing about the document.',
    origine: 'Original PDF',
    origineAide:
      'This file looks as a recognised payroll software produced it: saved once, no declared modification. It is a clue, not proof: these properties are self-declared, and someone can put them back in order.',
    nonVerifiable: 'Cannot be verified',
    nonVerifiableAide:
      'These properties do not allow us to say that the file is still as a payroll software produced it. This is common and says nothing about the document: a payslip printed to PDF, scanned, merged with others or downloaded again from an online account comes out this way. Review the document as usual.',
    constatsTitre: 'What the file shows',
    constats: {
      sans_logiciel: 'It declares no software.',
      logiciel_non_reconnu:
        'The software it declares is not among the payroll software Cloison recognises.',
      proprietes_contradictoires: 'Its two sets of properties do not declare the same software.',
      sans_date: 'It declares no creation date.',
      modifie: 'It declares a modification date that differs from its creation date.',
      plusieurs_enregistrements: 'It was saved more than once.',
      structure_illisible: 'The number of times it was saved could not be read.',
      signature_non_verifiee: 'It carries an electronic signature, which Cloison does not verify.',
    },
    reconnu: 'Recognised payroll software',
    logiciel: 'Software declared by the file',
    creeLe: 'Declared creation date',
    modifieLe: 'Declared modification date',
    enregistrements: 'Number of saves',
    fuseau: 'universal time',
  },
}
