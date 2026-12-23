/**
 * Les pages juridiques en anglais.
 *
 * Une traduction de courtoisie : la version francaise fait foi, et la page le
 * dit. La forme suit `lib/content/juridique.ts` ; une regle changee la-bas
 * doit l’etre ici dans la meme PR.
 */

import { prixActe, prixLocataire } from './tarifs'

export const juridique = {
  aCompleter: 'To be completed',
  immatriculation: 'Registration in progress',
  miseAJour: 'Last updated: 23 December 2026.',
  navigation: 'Legal information',
  liens: {
    mentions: { label: 'Legal notice', href: '/mentions-legales' },
    confidentialite: { label: 'Privacy', href: '/confidentialite' },
    conditions: { label: 'Terms', href: '/conditions' },
    accessibilite: { label: 'Accessibility', href: '/accessibilite' },
  },
  traduction:
    'This page is a translation provided for convenience. The French version is the one that applies.',
} as const

/** L’identite de l’editeur, telle que la page anglaise la presente. */
export const identiteEditeur = {
  denomination: 'LM Services',
  forme: 'SASU (société par actions simplifiée unipersonnelle, French single-shareholder company)',
  capital: '€1,000',
  siren: '994 493 435',
  rcs: '994 493 435 R.C.S. Paris',
  adresse: '231 rue Saint-Honoré, 75001 Paris, France',
  courriel: 'contact@cloison.immo',
  directeurPublication: 'The chair (président) of LM Services',
} as const

export const mentionTva = {
  ttc: 'Price inclusive of all taxes.',
  franchise: 'VAT not applicable, article 293 B of the French General Tax Code.',
} as const

export const mentionsLegales = {
  titre: 'Legal notice',
  description: 'Publisher, publication director and hosting of the Cloison website.',
  editeur: 'Publisher',
  libelles: {
    denomination: 'Company name',
    forme: 'Legal form',
    capital: 'Share capital',
    siren: 'SIREN',
    rcs: 'Registration',
    tva: 'EU VAT number',
    adresse: 'Registered office',
    telephone: 'Phone',
    courriel: 'Contact',
    directeurPublication: 'Publication director',
  },
  hebergement: 'Hosting',
  hebergementTexte: [
    'The site and its server functions are hosted by Vercel Inc., 440 N Barranca Avenue #4133, Covina, CA 91723, United States. The application runs in the Frankfurt region (European Union).',
    'The database, authentication and the encrypted documents are hosted by Supabase, in the European Union.',
  ],
  donnees: 'Personal data and cookies',
  donneesTexte:
    'Cloison processes personal data as a data controller. The Privacy page sets out the data concerned, how long it is kept, who receives it and how to exercise your rights. The site only sets the cookies strictly necessary for it to work: no advertising cookies, no audience measurement.',
  autres: 'Ownership and reporting',
  propriete:
    'The code, texts, brand and graphic elements of Cloison are protected. Browsing the site grants no licence.',
  signalement:
    'To report content or a vulnerability, write to the contact address above. Vulnerabilities can also be reported privately from the security page of the public repository.',
} as const

type Section = { id: string; titre: string; paragraphes: readonly string[] }

export const confidentialite = {
  titre: 'Privacy',
  description:
    'What Cloison does with the data of tenants, guarantors and agencies, for how long and with whom.',
  introduction:
    'Cloison separates three spaces: the tenant follows their file, the guarantor uploads their documents on their side, and the agency views the complete file. This page says which data each person entrusts, why, for how long, and how to exercise your rights.',
  responsable: (denomination: string) =>
    `The data controller is ${denomination}, publisher of Cloison. The agency to which a file is sent decides alone what happens to the application: for that decision and for what it keeps in its own tools, it is the controller of its own processing.`,
  sections: [
    {
      id: 'donnees',
      titre: 'The data processed',
      paragraphes: [
        'Tenant: email address, name, rent amount, file status and, if you pay for the file, the payment record sent by Stripe. Cloison never receives your card number.',
        'Guarantor: email address, last name, first name, postal address, declared net monthly income, scope of the commitment, the guarantee statement you write yourself, and the supporting documents you upload (payslips, tax notice, identity document, proof of address, employment contract).',
        'To prepare the guarantee deed, the agency also enters the guarantor’s title, date and place of birth, the tenant’s name, the landlord’s name and address and the address of the home. This information only appears in the deed, except for the tenant’s name and the address of the home, which Cloison also keeps with the deed, encrypted, for the agency’s register.',
        'The agency may also hand the lease to the guarantor through Cloison, as French law requires of the landlord. This file is encrypted and read only by the agency and the guarantor: Cloison does not read its contents, and the tenant does not access it here. The date it was uploaded and the date of each opening by the guarantor are recorded. It is kept with the deed and erased with it.',
        'The tenant may attach to their file the sharing link of their DossierFacile, the French public service where they put their own rental file together. Cloison keeps only this link, encrypted before it is stored: no tenant document is copied or stored here. Only the agency attached to the file can open it, on the DossierFacile website, to which Cloison sends nothing. Each opening is counted, and the tenant sees that count. The tenant can replace or remove the link. It is erased as soon as the file is signed, refused, closed or handed to another agency, and at the latest with the file.',
        'A tenant whose guarantee comes from an organisation, not from a person, can declare it: Cloison records the name of the organisation and the date, with no document and no number. It is a declaration, which Cloison does not verify. Only the agency attached to the file sees it, and the tenant can remove it. It is erased as soon as a guarantor is named or the file is no longer in progress, and at the latest with the file. This link and this declaration are optional: they are part of the file the tenant sends to the agency, at the tenant’s request.',
        'A tenant whose agency is not on Cloison yet can invite it, naming it by its work domain or by its email address. Cloison keeps this designation with the file for as long as the invitation lasts, and the tenant can withdraw it. Nothing in the file is visible to that agency until Cloison has verified it: the file is then linked to it, as the tenant authorised.',
        'At the tenant’s request, Cloison writes once to the invited agency, with no reminder, at the address that designates it or at the one the tenant gives within its domain. This email gives the agency the tenant’s email address, so that it knows who is inviting it, and nothing from the file. An address given for this single email is only kept by Cloison encrypted, for the time it takes to send it. Cloison then keeps fingerprints of the address and of its domain, calculated with a secret key, so as not to write twice to the same address nor too often to the same agency. The recipient can refuse any further invitation from this email: Cloison then keeps a fingerprint of their address, used only to stop writing to it.',
        'A tenant can open, from their file, a new application for another agency or another home. Cloison then keeps the link between their applications: which ones belong together, when each was opened and from which one. This link lets the tenant move from one to another and pay only once. No agency sees the other applications: each one knows only the file addressed to it.',
        'For a new application, the tenant can ask their guarantor to present their file to the new agency: the guarantor’s email address appears in it from that request on, as when a tenant names their guarantor. The guarantor receives a request that names this agency and answers it personally, from their space. If they accept, their documents are copied into the new application and encrypted again, under its own key: the new agency views them like those of any file, as watermarked images, and every opening is written to the log. Only the documents are copied: the guarantor declares their income and writes their statement for each lease. If they refuse, nothing is copied, their address is removed from the new application and the tenant is told, with no reason given.',
        'Cloison records the guarantor’s answer, agency by agency: agreement or refusal, its date, the version of the text they approved and the outcome of the copy. For each copied document, Cloison also keeps the document it comes from, the date it was uploaded and a fingerprint of its content: only the guarantor reads them. Each document decrypted for this copy is written to the log of the application it comes from, as an opening by the guarantor.',
        'The agency can send the landlord of the property a link to the summary of a complete file. This summary gives the name of the tenant and of the guarantor, the rent, the scope of the guarantor’s commitment, their solvency as a ratio to the rent, the state of the agency’s review of the documents and the state of the deed. It contains no supporting document and no income amount. The landlord only reads it after asking for it on the page of their link, and each display is recorded in the file log, which the guarantor can read.',
        'Landlord: the email address the agency gives to write to them, the date of each display of the summary and their answer, meaning their agreement or their request to discuss it with the agency. Cloison does not keep their address: it is only held encrypted, for as long as it takes the email to leave, and all that then remains is a masked form, its first letter and its domain, which the agency reads in the file. With an agreement, Cloison keeps the summary as the landlord accepted it. This answer is given from a link sent to an address: it is not a signature.',
        'Agency: work email address of each team member, role in the agency and, to verify the agency, its SIREN number and its professional licence number.',
        'For everyone: the language chosen, French or English, to display your space and to write to you in that language.',
        'For everyone: a log of viewings (who opened what, and when) and, against abuse, fingerprints of the IP address and email address calculated with a secret key, without the address itself.',
        'To measure how the service works, Cloison keeps a log of the steps each file goes through: creation, agency invited, guarantor named or organisation guarantee declared, tenant file shared, first upload, complete file, agency decision, deed prepared, approved, signed. Each line carries a random identifier, the agency and the hour, without the minutes: no name, no address, no amount and no file identifier. It also says who opened the file, the agency or the tenant, and how it reached the agency: its domain, the application link of a property, the QR code of that link or an invitation. When the person who opens an invitation link says they let without an agency, this log counts it once for the file, and records nothing about them.',
        'No health, opinion or biometric data is requested. The identity document is neither read automatically nor compared with a face.',
      ],
    },
    {
      id: 'finalites',
      titre: 'Why, and on what basis',
      paragraphes: [
        'Building a rental guarantee file at the tenant’s request and sending it to the agency they chose: pre-contractual steps taken at their request. For the guarantor, who uploads their documents personally: the agency’s legitimate interest in checking the guarantee offered to it.',
        'Writing once to the agency a tenant invites, so that it can receive the file: legitimate interest of the tenant and of Cloison. This email is addressed to a professional, about their business, and its recipient can refuse any further invitation: Cloison then keeps only what it takes to honour that refusal.',
        'Presenting a guarantor’s file to another agency, when the tenant applies elsewhere: same basis as for any file, the legitimate interest of that agency in checking the guarantee offered to it. The copy only takes place with the guarantor’s agreement, given for that agency and recorded. Refusing changes nothing in their other files.',
        'Presenting the summary of a file to the landlord and collecting their answer: legitimate interest of the agency, which lets the property on their behalf, and of the landlord, with whom the lease is concluded and to whom the guarantor commits. The summary is limited to what this decision requires. The landlord’s data is processed to write to them and to pass their answer on to the agency, on the same basis.',
        'Providing the agency space and billing the service: performance of the contract with the agency.',
        'Collecting the tenant’s payment and keeping the accounts: performance of the contract and legal obligations.',
        'Securing the service, limiting abuse and keeping a trace of viewings: legitimate interest of Cloison and of the people whose documents are protected.',
        'Measuring the journey of files, meaning how many reach each step and how long it takes, to improve the service: legitimate interest of Cloison. Only the Cloison team reads these measurements, as numbers, and they are never used to make a decision about a person.',
      ],
    },
    {
      id: 'destinataires',
      titre: 'Who sees what',
      paragraphes: [
        'The tenant never sees the guarantor’s documents, income or ratio: the database refuses it, not just the screen.',
        'The agency linked to the file views the documents as images, watermarked with the name of the person opening them. Every opening is written to the log, which the guarantor can read. The agency never receives the original file.',
        'An agency invited by a tenant sees nothing of the file before it is verified. The Cloison team sees which agencies are invited, and by how many files, to handle their registration: the address of an agency that has no account yet is masked from it.',
        'When a tenant applies to several agencies, each one sees only its own file: neither the other applications nor the other agencies. A guarantor’s documents are presented to another agency only if the guarantor accepts it or uploads them there personally, agency by agency.',
        'The landlord to whom the agency sends a link sees only the summary of the file: neither the documents, nor the guarantor’s income, nor the log. The link leaves in an email from Cloison, to the address the agency gives: the agency does not hold it, and it can withdraw it. The landlord’s answer is passed on to the agency only: neither the tenant nor the guarantor sees it here. The guarantor reads in their history that a link was sent to the landlord, and when the summary was displayed.',
        'Documents are encrypted before being stored. The key that protects them is kept with a different hosting provider from the documents themselves.',
        'Cloison staff only open a document to answer a request to exercise your rights or to meet a legal obligation.',
      ],
    },
    {
      id: 'durees',
      titre: 'For how long',
      paragraphes: [
        'A file with no document is deleted 30 days after it is opened. A file with documents is deleted three months after it is opened: documents, encryption keys, commitments and the log of viewings disappear together.',
        'An access link to the file is valid for seven days at most, within the life of the file, and sending it again revokes the previous one. A draft commitment is kept for seven days at most.',
        'The history of access changes within an agency is kept for 90 days. The fingerprints used against abuse only last for their window, one hour at most. A demonstration request sent by an agency is deleted twelve months at most after it is sent.',
        'The invitation of an agency is erased as soon as the file joins an agency, the tenant withdraws it or the file is no longer in progress, and at the latest with the file. The fingerprints kept after an invitation email are erased after thirty days. The fingerprint of an address that refused any invitation is kept with no time limit: it is what makes it possible to stop writing to it.',
        'The link between a tenant’s applications is erased with each of them and disappears with the last one. A presentation request left unanswered is erased if the tenant withdraws it or names another guarantor. The guarantor’s answer, agreement or refusal, is kept with the application it answers and erased with it. Neither this link nor this answer outlives the file, even when a signed deed is kept longer.',
        'A link sent to the landlord is valid for seven days at most, within the life of the file, and the agency can withdraw it earlier. The summary stays displayed for thirty minutes after each request from the landlord. The link, the count of its displays and the landlord’s answer are kept with the file and erased with it, even when a signed deed is kept longer. They are also erased when the file is handed to another agency: only the record that a link was sent, and of each display, then remains in the file history.',
        'The log of steps is detached from the file when the file is deleted: only the step, the agency and the hour remain. These lines are deleted after twenty-four months.',
        'Accounting entries linked to a payment are kept for ten years, as the law requires.',
      ],
    },
    {
      id: 'prestataires',
      titre: 'Where, and with which providers',
      paragraphes: [
        'Vercel runs the application in the Frankfurt region. Supabase hosts the database and the encrypted documents in the European Union. Resend delivers the emails. Stripe processes the tenant’s card payment.',
        'These providers act on Cloison’s instructions, under data processing agreements. Where a provider falls under a country outside the European Union, the transfer is governed by the European Commission’s standard contractual clauses or by the EU-US Data Privacy Framework.',
      ],
    },
    {
      id: 'cookies',
      titre: 'Cookies and emails',
      paragraphes: [
        'Cloison sets no advertising cookies, no audience measurement cookies and no third-party trackers. The only cookies used are strictly necessary for the service: the one that carries your access link to the file, the one that carries a guarantor’s link to their signed deed, the one that carries the link sent to a landlord, the one that keeps an agency team member signed in, and the one that remembers the language chosen. They are exempt from consent, which is why there is no banner.',
        'The access cookies for the file, for the signed deed and for a landlord’s link last seven days at most, the language cookie one year. You can delete them from your browser: you will then need to open your link again or sign in again.',
        'Emails sent by Cloison contain no remote image and no tracking pixel: nobody is told when they are opened. Cloison never asks for a document or a password by email.',
      ],
    },
  ] satisfies readonly Section[],
  sauvegardes: (jours: number) =>
    `Technical backups are kept for ${jours} days at most, then overwritten: deleted data also disappears from the backups no later than ${jours} days after its deletion. They are only used to restore the service after an incident, never to view a deleted file.`,
  facultatifs: {
    signature: {
      docage:
        'Electronic signature of the guarantee deed is entrusted to Docage, a French electronic signature provider, which also receives the guarantor’s phone number, needed for signing. The signed deed is kept for the period stated at the time of signing, separate from that of the supporting documents.',
      youtrust:
        'Electronic signature of the guarantee deed is entrusted to Youtrust, an electronic signature provider hosted in France, which also receives the guarantor’s phone number, needed for signing. The signed deed is kept for the period stated at the time of signing, separate from that of the supporting documents.',
    },
    accesDurable:
      'As long as the signed deed is kept, the guarantor can find it again from the “Find my deed” page, by entering the email address at which they were invited. To that end, Cloison keeps with the deed that address, encrypted, and a fingerprint of that address computed with a secret key: it makes it possible to find the deed without reading the address. The link is sent to the address kept with the deed, never to the one just entered. It is valid for seven days at most, and its issue as well as each opening of the deed are recorded. This processing is based on the guarantor’s legitimate interest in keeping access to the deed that binds them. The address, its fingerprint and these accesses are erased with the deed.',
    registre:
      'Once the deed is signed, the agency that had it signed finds it in its register of guarantees, for as long as the deed is kept. To that end, Cloison keeps with the deed, encrypted with the same key, the tenant’s name, the address of the home, the nature of the commitment, its cap and its end date: as the deed states them when Cloison drafted it, as the agency entered them when it brought its own deed. Only that agency reads them. It can note there the end of the lease or a termination received from the guarantor and, for a flat share, the date a flatmate’s notice takes effect and the date their replacement is named on the lease. It can also export its register, or gather the deed and its proof of signature with a view to a claim: each export is recorded in the deed’s log. Ninety days before the end of a fixed-term commitment, it is told so by an email that names no one. This processing is based on the agency’s legitimate interest in keeping track of the commitments it had signed. This information is erased with the deed.',
    ocr: 'At the explicit request of an agency, a document other than the identity document may be read by a text recognition service (OpenRouter) to make it easier to review. This reading makes no decision and is never triggered automatically.',
    moteurDocumentaire: (hebergeur: string | null) =>
      `When they are uploaded, and each time they are viewed, documents are checked and converted into images on a server dedicated to this processing alone, ${hebergeur ? `hosted by ${hebergeur}` : 'with a hosting provider other than those named above'}. They pass through it unencrypted for the time of the processing and are not kept there.`,
    codeAvis:
      'When a tax notice is uploaded, Cloison reads the 2D-Doc code the tax administration prints on it, to tell the guarantor straight away which income year the notice covers. At the explicit request of the agency, Cloison also verifies the signature of that code and shows the agency the signed values, so that it can compare them with the notice: that request is recorded in the file’s log. No AI is involved. To verify the signature, Cloison downloads the tax administration’s certificate from the body that issued it, sending only that certificate’s reference: nothing about the person or the content of the notice. The result of these readings is not saved in the file and decides nothing.',
    controleEmployeur:
      'At the explicit request of an agency, Cloison may query the French public business register, a government service, with the SIRET number the agent reads on a payslip and types in themselves. The agency reads there what the register publishes about that employer: its name, whether it is active, the date it was created, its activity code and the town of the establishment. Only that number is sent to the register: nothing about the guarantor or the document. The request is recorded in the file’s log. Neither the number nor the answer is saved, and this check decides nothing.',
    proprietesPdf:
      'At the explicit request of an agency, Cloison may read the file properties of a payslip uploaded as a PDF: the software that produced it, its creation and modification dates, the number of times it was saved and whether it carries an electronic signature. The agency learns “original PDF” or “cannot be verified”, with what the file declares about itself, and nothing more. No AI is involved and the document is sent to no additional recipient: the reading takes place where documents are already checked and converted into images. The request is recorded in the file’s log. The result is not saved and decides nothing.',
    lectureGarant:
      'At your explicit request, an AI reached through OpenRouter may read your payslips and pension statement to suggest a net monthly income. Only the month and the net amount paid are extracted, with no retention by the provider. The suggestion is saved only if you copy it and save it yourself. The identity document is never sent.',
    comparaisonAgence:
      'At the explicit request of an agency, an AI reached through OpenRouter may read the guarantor’s payslips and pension statement, on a watermarked copy, to compare the declared income with the documents. Only the month and the net amount paid are extracted, with no retention by the provider. The result is not saved and makes no decision. The identity document is never sent.',
    facturationMensuelle: [
      'For the monthly invoicing of agencies, Cloison records the agency’s billing details (company name, address, VAT number) and issues its invoices. Each invoice identifies a deed by the date it was signed and the file reference, without naming the tenant or the guarantor. Each invoice, its direct debit and a refused direct debit are announced by email to the agency’s administrators, whatever their notification settings; the invoice itself is downloaded from the agency’s space. Invoices and their payments are kept for ten years, as the law requires for accounting records; the mandate history is kept with them.',
      'The SEPA direct debit mandate is signed on a page run by Stripe, which receives the agency’s IBAN, the account holder’s name and the email address of the administrator who signs, then submits the direct debits to the bank. Cloison never receives the IBAN: it only keeps its last four characters, the country of the account, the mandate reference and its date. When a mandate is withdrawn or replaced, Cloison asks Stripe to detach the corresponding account.',
    ],
  },
  openRouter: {
    inactif:
      'No document is sent to OpenRouter, Inc., a US company, while automatic reading is switched off. When that sending exists, it is not hosting in Europe.',
    actifEurope:
      'When a reading is requested, a copy of the document concerned is sent to OpenRouter, Inc., a US company: this is not European hosting. The reading server is forced to Europe, with no fallback. The identity document is not sent for the income reading.',
    actifHorsEurope:
      'When a reading is requested, a copy of the document concerned is sent to OpenRouter, Inc., a US company: this is not European hosting, and the reading server is not limited to the European Union. The transfer is covered by standard contractual clauses. The identity document is not sent for the income reading.',
  },
  droits: {
    titre: 'Your rights',
    paragraphes: [
      'You can ask for access to your data, its correction, its deletion, its portability or the restriction of its processing, and object to processing based on legitimate interest. The guarantor can retrieve their own documents exactly as they uploaded them.',
      'You receive an answer within one month, which the law allows to be extended by two months for a complex request; you are then told before the end of the first month. No proof of identity is requested as a matter of principle.',
    ],
    contact: (courriel: string) => `For any request: ${courriel}.`,
    cnil: 'If you believe your rights are not respected, you can lodge a complaint with the CNIL, the French data protection authority.',
    lienCnil: 'https://www.cnil.fr/en/complaints',
  },
} as const

export const conditions = {
  titre: 'Terms',
  description:
    'What Cloison provides to the tenant, the guarantor and the agency, and what each of them undertakes to do.',
  introduction:
    'Cloison prepares a rental guarantee file in three separate spaces. It passes on a file: it does not decide on the application, and guarantees neither a home nor a guarantor’s ability to pay. The draft guarantee deed it prepares for the agency follows a public template and the data of the file: the agency reviews it, completes it and remains responsible for it.',
  sections: [
    {
      id: 'locataire',
      titre: 'The tenant',
      paragraphes: [
        'You get a file valid for three months from the day it is opened, in which your guarantor uploads their documents without you seeing them, and whose progress you follow.',
        `A file you open yourself costs ${prixLocataire}, once, paid by card before your guarantor’s link is sent. A file opened by an agency costs you nothing.`,
        'This payment covers your whole search: the applications you then open from your file, for another agency or another home, cost you nothing more. Each application remains a separate file, valid for three months from the day it is opened.',
        'You provide an email address you have access to, name as guarantor a person who has agreed to be one, and enter an accurate rent. Your access link is personal: do not pass it on.',
      ],
    },
    {
      id: 'retractation',
      titre: 'The tenant’s right of withdrawal',
      paragraphes: [
        'You have fourteen days from payment to withdraw, without giving a reason, by writing to the contact address given in the legal notice.',
        'When you pay, you expressly ask for the service to start straight away, so that your guarantor receives their link without waiting. If you then withdraw within the fourteen days, you are refunded the price, minus the share matching the time already elapsed out of the three months of the file. The refund is made within fourteen days, by the payment method used.',
        'After that period, the price is kept even if the file expires without a decision from the agency: you pay for three months of vault, not for a result.',
      ],
    },
    {
      id: 'garant',
      titre: 'The guarantor',
      paragraphes: [
        'You pay nothing, under any circumstances.',
        'You upload documents that are genuine and that concern you, declare an accurate income and write your guarantee statement yourself. It is never pre-filled.',
        'The guarantee deed you may sign is a contract between you and the landlord, separate from these terms. It binds you beyond the life of the file.',
      ],
    },
    {
      id: 'agence',
      titre: 'The agency',
      paragraphes: [
        `Viewing a file is free. Each signed and archived deed costs ${prixActe}. Team members are unlimited. A team member joins the agency space with an address on its domain, after approval by an administrator. Real files can be opened once the agency’s SIREN number and professional licence have been verified.`,
        'The agency only views the files sent to it, as part of a real letting, and does not pass the documents on. The ratio shown is calculated from a declared income: checking the documents is up to the agency.',
        'Cloison may suspend an agency’s access in the event of abnormal viewing, documents being passed on, or an inaccurate declaration.',
        'When monthly invoicing is in service, the deeds signed during a month are grouped on one invoice issued at the start of the following month, payable within thirty days of its issue, by SEPA direct debit or by card. A deed already paid by card appears on it as paid. If the agency has signed a direct debit mandate, the invoice is submitted for direct debit no earlier than five days after its issue. Cloison announces it by email, with the amount and the date, at least two days before submitting it. The agency can withdraw its mandate at any time from its space; a direct debit already submitted runs its course.',
        'If an invoice is paid late, penalties are due without reminder, at the European Central Bank’s key rate plus ten points, together with a fixed indemnity of €40 for recovery costs. No discount is granted for early payment.',
      ],
    },
    {
      id: 'responsabilite',
      titre: 'Availability and liability',
      paragraphes: [
        'The service may be interrupted for maintenance. Cloison implements the measures described on the Privacy page to protect the documents; its liability does not cover the decision made by the agency or the content of the documents uploaded.',
      ],
    },
    {
      id: 'litiges',
      titre: 'Disputes',
      paragraphes: [
        'These terms are governed by French law. If there is a problem, write first to the contact address: you receive an answer within one month.',
      ],
    },
  ] satisfies readonly Section[],
  mediateur: (nom: string) =>
    `If you are a consumer and your complaint has not been resolved, you can use the consumer mediator free of charge: ${nom}.`,
  mediation:
    'If you are a consumer and your written complaint has not been resolved within two months, you can use a consumer mediator free of charge, in accordance with article L. 612-1 of the French Consumer Code. The mediator’s contact details are sent to you with the reply to your complaint, and at any time on request to the contact address.',
  tribunaux:
    'You can also bring the matter before the competent courts; a consumer can use the court of their place of residence.',
} as const

/** La declaration d’accessibilite : memes affirmations que la version francaise. */
export const accessibilite = {
  titre: 'Accessibility',
  description:
    'What Cloison checks to remain usable by everyone, what those checks do not cover, and how to report a difficulty.',
  etablie: 'Statement prepared on 9 December 2026.',
  introduction:
    'Cloison aims for level AA of the Web Content Accessibility Guidelines (WCAG 2.2), on the public site as well as in the tenant, guarantor and agency spaces.',
  sections: [
    {
      id: 'controles',
      titre: 'What is checked',
      paragraphes: [
        'The pages of the public site and the main screens of the three spaces pass the automated axe-core checks for the WCAG 2.2 level A and AA rules, colour contrast included. These checks run on every change to the site, in three browser engines (Chromium, Firefox and WebKit), at phone and desktop widths.',
        'Additional checks cover what axe-core cannot see: the language announced by the page, the heading hierarchy, the size of clickable areas, keyboard navigation with a focus that stays visible, the control that pauses animations, and the readability of text when line spacing is increased.',
      ],
    },
    {
      id: 'limites',
      titre: 'What these checks do not tell you',
      paragraphes: [
        'An automated check only detects some of the barriers. The site has not yet had a full manual audit, nor an audit against the French RGAA framework: this page therefore does not claim full conformance.',
        'Uploaded documents are shown to the agency as watermarked images, to protect the guarantor. The content of those images cannot be read by a screen reader.',
      ],
    },
    {
      id: 'contact',
      titre: 'Report a difficulty',
      paragraphes: [
        'If a page, a form or a step is inaccessible to you, write to us and tell us which page is concerned and which tool you use. We will reply and work with you to find another way to complete the task.',
      ],
    },
  ],
  contact: 'Contact:',
} as const
