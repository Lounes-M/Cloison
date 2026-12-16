/**
 * Le texte de chaque page d'un PDF, tel qu'un lecteur le voit : relu avec un
 * autre moteur que celui qui l'ecrit.
 */
export async function pagesPdf(pdf: Uint8Array): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const chargement = pdfjs.getDocument({ data: new Uint8Array(pdf) })
  const document = await chargement.promise
  const textes: string[] = []
  for (let n = 1; n <= document.numPages; n++) {
    const contenu = await (await document.getPage(n)).getTextContent()
    textes.push(
      contenu.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' '),
    )
  }
  await chargement.destroy()
  return textes
}
