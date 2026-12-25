import { expect, test } from 'vitest'
import { limiteSansNouvelles, pastillesDuDossier } from '@/lib/agences/inactivite'

const maintenant = Date.parse('2026-10-30T12:00:00Z')
const limite = limiteSansNouvelles(maintenant)
const ilYa = (jours: number) => new Date(maintenant - jours * 86400000).toISOString()

test('un remplacement fourni se signale, quel que soit le statut', () => {
  expect(
    pastillesDuDossier(
      { statut: 'complet', activite_rappel_le: ilYa(30), suivi: [{ etat: 'fourni' }] },
      limite,
    ),
  ).toEqual(['remplacement'])
  expect(
    pastillesDuDossier(
      { statut: 'complet', suivi: [{ etat: 'demande' }, { etat: 'valide' }] },
      limite,
    ),
  ).toEqual([])
})

test('sans nouvelles : en attente d un porteur et au-dela de sept jours seulement', () => {
  expect(pastillesDuDossier({ statut: 'ouvert', activite_rappel_le: ilYa(8) }, limite)).toEqual([
    'sans_nouvelles',
  ])
  expect(
    pastillesDuDossier({ statut: 'depot_en_cours', activite_rappel_le: ilYa(6) }, limite),
  ).toEqual([])
  expect(pastillesDuDossier({ statut: 'transmis', activite_rappel_le: ilYa(30) }, limite)).toEqual(
    [],
  )
  expect(pastillesDuDossier({ statut: 'ouvert', activite_rappel_le: null }, limite)).toEqual([])
})

test('relances epuisees : la pastille suit ce que SQL a decide', () => {
  expect(
    pastillesDuDossier(
      { statut: 'depot_en_cours', activite_rappel_le: ilYa(9), relances_epuisees: true },
      limite,
    ),
  ).toEqual(['sans_nouvelles', 'relances_epuisees'])
  expect(
    pastillesDuDossier({ statut: 'depot_en_cours', relances_epuisees: false }, limite),
  ).toEqual([])
})

test('une garantie declaree se signale et retire le dossier des sans nouvelles', () => {
  // Le dossier n'attend plus ni le locataire ni un garant (0112) : l'agence a la main.
  expect(
    pastillesDuDossier(
      { statut: 'ouvert', activite_rappel_le: ilYa(20), garantie_declaree: true },
      limite,
    ),
  ).toEqual(['garantie_declaree'])
  expect(
    pastillesDuDossier(
      {
        statut: 'ouvert',
        activite_rappel_le: ilYa(20),
        garantie_declaree: true,
        suivi: [{ etat: 'fourni' }],
      },
      limite,
    ),
  ).toEqual(['remplacement', 'garantie_declaree'])
  for (const garantie_declaree of [false, undefined])
    expect(
      pastillesDuDossier(
        { statut: 'ouvert', activite_rappel_le: ilYa(20), garantie_declaree },
        limite,
      ),
    ).toEqual(['sans_nouvelles'])
})
