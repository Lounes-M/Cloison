import { PageOppositionInvitation, metadonneesOpposition } from '@/components/pages/PageInvitation'

export const metadata = metadonneesOpposition('fr')

export default function Page({ params }: { params: Promise<{ jeton: string }> }) {
  return <PageOppositionInvitation langue="fr" params={params} />
}
