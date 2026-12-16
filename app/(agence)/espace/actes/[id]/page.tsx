import { DetailActe } from '@/components/dossiers/DetailActe'
import { titres as titresEn } from '@/lib/content/en/titres'
import { titres as titresFr } from '@/lib/content/titres'
import { titreEspace } from '@/lib/langue-espace'
// Le depot du bail (0107) part de cette page : chaque morceau se donne 25 s,
// la relecture du fichier entier 45 s. Next applique cette duree aux actions
// serveur de la page.
export const maxDuration = 60
export const generateMetadata = () => titreEspace(titresFr.suiviSignature, titresEn.suiviSignature)
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <DetailActe id={id} partie="agence" />
}
