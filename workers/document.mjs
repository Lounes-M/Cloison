import { verifierDocument } from './validation-document.ts'
import { rasteriserAvecPages } from './rasterisation.ts'
import { lireCode2dDoc } from './lecture-code.ts'
import { lireProprietesPdf } from './proprietes-pdf.ts'

try {
  let taille = 0
  const blocs = []
  for await (const bloc of process.stdin) {
    taille += bloc.length
    if (taille > 30 * 1024 * 1024) throw new Error('Entree trop volumineuse')
    blocs.push(bloc)
  }
  const demande = JSON.parse(Buffer.concat(blocs).toString('utf8'))
  if (
    !['verifier', 'rasteriser', 'lire_code', 'lire_proprietes'].includes(demande.operation) ||
    !['application/pdf', 'image/png', 'image/jpeg'].includes(demande.type) ||
    typeof demande.contenu !== 'string' ||
    typeof demande.filigrane !== 'string' ||
    demande.filigrane.length > 320 ||
    (demande.pagination !== undefined &&
      (demande.pagination !== true || demande.operation !== 'rasteriser'))
  )
    throw new Error('Entree invalide')
  const contenu = Buffer.from(demande.contenu, 'base64')
  if (!contenu.length || contenu.length > 20 * 1024 * 1024) throw new Error('Taille invalide')
  let pdf
  let pages
  let code
  let proprietes
  if (demande.operation === 'verifier') await verifierDocument(contenu, demande.type)
  // Ce que le fichier declare de lui-meme, borne et nettoye : ni page, ni texte, ni titre.
  else if (demande.operation === 'lire_proprietes')
    proprietes = await lireProprietesPdf(contenu, demande.type)
  else if (demande.operation === 'lire_code') {
    // Seuls les octets du code sortent, jamais une page : chaine vide sans code lisible.
    code = ((await lireCode2dDoc(contenu, demande.type)) ?? Buffer.alloc(0)).toString('base64')
  } else {
    const sortie = await rasteriserAvecPages(contenu, demande.type, demande.filigrane)
    if (sortie.pdf.length > 20 * 1024 * 1024) throw new Error('Sortie trop volumineuse')
    pdf = sortie.pdf.toString('base64')
    if (demande.pagination) pages = sortie.pages
  }
  process.stdout.write(JSON.stringify({ ok: true, pdf, pages, code, proprietes }), () =>
    process.exit(0),
  )
} catch (erreur) {
  // Les erreurs des decodeurs peuvent contenir du texte du document.
  // Seul un nombre de pages extrait d'une erreur controlee sort du processus.
  const pages = /^Ce document compte (\d+) pages/.exec(
    erreur instanceof Error ? erreur.message : '',
  )
  process.stdout.write(JSON.stringify({ ok: false, pages: pages ? Number(pages[1]) : null }), () =>
    process.exit(0),
  )
}
