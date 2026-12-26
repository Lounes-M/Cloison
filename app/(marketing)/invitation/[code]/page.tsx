import { PageInvitation, metadonneesInvitation } from '@/components/pages/PageInvitation'

export const metadata = metadonneesInvitation('fr')

export default function Page({ params }: { params: Promise<{ code: string }> }) {
  return <PageInvitation langue="fr" params={params} />
}
