import { ouvrirDossierFacilePourLAgence } from '@/lib/agences/ouverture-dossierfacile'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(requete: Request, { params }: { params: Promise<{ id: string }> }) {
  return ouvrirDossierFacilePourLAgence(requete, (await params).id)
}
