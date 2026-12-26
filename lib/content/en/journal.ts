import type { Textes } from '@/lib/i18n'
import type { journal as Fr } from '../journal'

export const journal: Textes<typeof Fr> = {
  titre: 'Access history',
  aide: 'See who accessed your file, and when.',
  indisponible: 'The history is temporarily unavailable.',
  aucun: 'No access recorded.',
  navigation: 'Access history navigation',
  anciens: 'Older accesses',
  recents: 'Most recent accesses',
  acces: 'Access',
  inconnu: 'User',
  par: ' by ',
  vous: 'you',
  fuseau: 'Paris time',
  agence: (nom: string | null, identite: string | null) => {
    const base = nom ? `the agency ${nom}` : 'the agency'
    return identite ? `${base} (${identite})` : base
  },
  actions: {
    dossier_consulte: 'File viewed',
    piece_deposee: 'Document uploaded',
    piece_retiree: 'Document removed',
    piece_ouverte: 'Document opened',
    complement_demande: 'Replacement requested',
    complement_fourni: 'Replacement provided',
    complement_valide: 'Replacement approved',
    complement_refuse: 'New correction requested',
    dossier_transmis: 'File handed over',
    relances_reprises: 'New series of reminders started',
    loyer_corrige: 'Rent corrected by the agency',
    dossier_refuse: 'File declined',
    ocr_demande: 'AI transcription of a document requested',
    lecture_ia_garant: 'AI reading of an income document requested',
    comparaison_revenus: 'AI comparison of the declared income with a document requested',
    code_2ddoc_verifie: '2D-Doc code check of a tax notice requested',
    employeur_controle: 'Check of a payslip’s employer in the business register requested',
    proprietes_pdf_lues: 'Reading of a payslip’s file properties requested',
    synthese_bailleur: 'Summary for the landlord downloaded',
    accord_bailleur_demande: 'Link to the summary sent to the landlord',
    accord_bailleur_ouvert: 'Summary displayed',
  },
  acteurs: {
    agence: 'the agency',
    garant: 'the guarantor',
    locataire: 'the tenant',
    bailleur: 'the landlord',
  },
}
