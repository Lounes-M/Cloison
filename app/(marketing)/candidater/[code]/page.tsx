import { PageCandidater, metadonneesCandidater } from '@/components/pages/PageCandidater'

type Parametres = {
  params: Promise<{ code: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export function generateMetadata({ params }: Pick<Parametres, 'params'>) {
  return metadonneesCandidater(params, 'fr')
}

export default function Page({ params, searchParams }: Parametres) {
  return <PageCandidater langue="fr" params={params} searchParams={searchParams} />
}
