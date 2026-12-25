import { telechargerMiseEnJeu } from '@/lib/signature/mise-en-jeu'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60
export async function GET(requete: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return telechargerMiseEnJeu(requete, id)
}
