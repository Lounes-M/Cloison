import type { Textes } from '@/lib/i18n'
import type { facturation as Fr } from '../facturation'

export const facturation: Textes<typeof Fr> = {
  etiquette: 'Agency management',
  lien: 'Payments',
  titre: 'Payments for deeds',
  explication:
    'A payment is created once a deed is signed and fully archived. No agency payment is created in the sandbox.',
  aucun: 'No deed to pay for.',
  aucunAide: 'Payments appear here once deeds are signed and fully archived.',
  date: 'Created on',
  montant: 'Amount',
  etat: 'Payment status',
  payer: 'Pay by card',
  suite: 'Next page',
  retour: 'Back to the agency space',
  indisponible:
    'The payment could not be confirmed. Tracking remains available; no new uncertain attempt will be created.',
  suspendu: 'Online payment is temporarily unavailable.',
  anomalie: 'Reconciliation to review',
  etats: {
    a_regler: 'To pay',
    reserve: 'Payment prepared',
    ouvert: 'Payment pending',
    paye: 'Paid',
    rembourse: 'Refund to reconcile',
    litige: 'Dispute to review',
  },
  mensuel: {
    explication:
      'At the start of each month, the deeds signed the month before are grouped on one invoice. You pay it by SEPA direct debit or by card.',
    reserveAdmin:
      'Only an agency administrator can change these details, sign the mandate and pay an invoice.',
    coordonnees: {
      titre: 'Billing details',
      aide: 'They appear on your invoices exactly as you enter them here.',
      manquantes:
        'No invoice can be issued while these details are missing. Your deeds are waiting for their invoice.',
      raison: 'Company name',
      adresse: 'Address',
      codePostal: 'Postcode',
      ville: 'City',
      siren: 'SIREN',
      sirenAide: 'The one you declared when your agency was activated.',
      tva: 'EU VAT number',
      tvaAide: 'Optional. It must match your SIREN.',
      enregistrer: 'Save the details',
      enregistrees: 'Details saved. They will appear on your next invoices.',
      erreurs: {
        refuse: 'Only an administrator of a verified agency can save these details.',
        siren: 'Your agency has no SIREN on record. Write to us to correct it.',
        invalide:
          'Check your entry: a company name, an address, a five-digit postcode and a city, in letters, digits and common punctuation.',
        tva: 'This VAT number does not match your agency’s SIREN.',
        indisponible: 'The details could not be saved. Try again in a moment.',
      },
    },
    mandat: {
      titre: 'SEPA direct debit',
      explication:
        'With a mandate, each invoice is submitted for direct debit five days after it is issued. An email tells you beforehand, with the amount and the date.',
      aucun: 'No mandate signed. You pay your invoices by card, from this page.',
      actif: (fin: string, reference: string, date: string) =>
        `Mandate signed on ${date}, on the account ending in ${fin}. Mandate reference: ${reference}.`,
      signer: 'Sign a direct debit mandate',
      signerAide:
        'You sign the mandate on the secure page of Stripe, our payment provider. Cloison never receives your IBAN: it only keeps its last four characters, to show you which account it is.',
      remplacer: 'Change bank account',
      retirer: 'Withdraw the mandate',
      retirerAide:
        'A direct debit already submitted runs its course. Later invoices will be paid by card.',
      enCours: 'Your mandate is being recorded. Reload this page in a few minutes.',
      coordonneesDAbord: 'Save your billing details first.',
      retire: 'Mandate withdrawn. Your next invoices will be paid by card.',
      indisponible: 'The mandate could not be opened. Try again in a moment.',
    },
    mois: {
      titre: 'Current month',
      aucun: 'No deed signed this month.',
      resume: (n: number, total: string) =>
        n > 1
          ? `${n} deeds signed this month, for ${total}.`
          : `1 deed signed this month, for ${total}.`,
      dejaRegle: (montant: string) => `Of which ${montant} already paid by card.`,
      prochaine: 'Their invoice will be issued at the start of next month.',
      attente: (n: number) =>
        n > 1
          ? `${n} deeds from a finished month are waiting for their invoice.`
          : '1 deed from a finished month is waiting for its invoice.',
      attenteAide:
        'It is issued as soon as your details are saved and no card payment is in progress on these deeds.',
    },
    releves: {
      titre: 'Invoices',
      aucune: 'No invoice yet.',
      aucuneAide:
        'The first one will be issued at the start of the month after your next signed deed.',
      periode: (mois: string) => `Deeds signed in ${mois}`,
      complementaire: 'Additional invoice',
      actes: (n: number) => (n > 1 ? `${n} deeds` : '1 deed'),
      numero: (numero: string) => `Invoice no. ${numero}`,
      emise: (date: string) => `Issued on ${date}`,
      total: 'Total',
      dejaRegle: 'Already paid by card',
      net: 'Left to pay',
      echeance: (date: string) => `Due on ${date}`,
      telecharger: 'Download the invoice',
      preparation: 'The document for this invoice is being prepared.',
      etat: 'Payment status',
      etats: {
        regle: 'Paid',
        prelevementPrevu: (date: string) => `Direct debit planned from ${date}`,
        prelevementEnCours: 'Direct debit in progress',
        carteEnCours: 'Card payment pending',
        aRegler: 'To pay',
        aExaminer: 'Payment to review',
      },
      prelevementDelai:
        'A SEPA direct debit takes several business days to be confirmed by your bank.',
      prelevementPresente:
        'The direct debit has been submitted to your bank. Its confirmation takes several business days.',
      echecs: {
        provision: 'The direct debit was refused: insufficient funds.',
        mandat: 'The direct debit did not go through: the mandate is no longer active.',
        compte: 'The direct debit was refused: the account is closed or blocked.',
        conteste: 'The direct debit was disputed with your bank.',
        autre: 'The direct debit was refused by your bank.',
      },
      payerCarte: 'Pay by card',
      payerPrelevement: 'Pay by direct debit',
      plusDePrelevement:
        'Three direct debits have already been attempted for this invoice: it is now paid by card.',
      examiner: 'This payment needs a check on our side. Write to us if you have a question.',
      suite: 'Older invoices',
    },
    actes: {
      titre: 'Deeds',
      surFacture: (numero: string) => `Invoice no. ${numero}`,
      aVenir: 'On this month’s invoice',
    },
    courriels: {
      releve: {
        sujet: (mois: string) => `Your Cloison invoice for ${mois}`,
        texte: (n: number, mois: string, numero: string, total: string) =>
          n > 1
            ? `Your invoice no. ${numero} groups the ${n} deeds signed in ${mois}, for a total of ${total}.`
            : `Your invoice no. ${numero} covers the deed signed in ${mois}, for a total of ${total}.`,
        acquittee: 'These deeds have already been paid by card: there is nothing left to pay.',
        prelevement: (net: string, date: string, fin: string, reference: string) =>
          `${net} will be submitted for direct debit from ${date}, on the account ending in ${fin}, under mandate ${reference}.`,
        aRegler: (net: string, echeance: string) =>
          `${net} is left to pay before ${echeance}, by card or by direct debit, from your space.`,
        bouton: 'View the invoice',
        note: 'You can download the invoice from the Payments section of your space. This message is sent to the agency’s administrators, whatever their notification settings.',
      },
      echec: {
        sujet: (numero: string) => `The direct debit for invoice ${numero} did not go through`,
        texte: (numero: string, net: string) =>
          `The direct debit of ${net} for invoice no. ${numero} did not go through.`,
        suite: (echeance: string) => `You can pay it by card from your space, before ${echeance}.`,
        bouton: 'Pay the invoice',
        note: 'This message is sent to the agency’s administrators, whatever their notification settings.',
      },
    },
  },
}
