import { baseDEssai } from '../tests/base.ts'
// Empreinte du harnais local (tests/fixtures/schema-locale.json), jamais celle
// de production. Postgres 18 et le faux Supabase n'ont ni les droits, ni les
// roles, ni la fonction de plateforme du projet heberge : recopier cette
// sortie dans schema-production.json fait echouer la supervision.
const db = await baseDEssai()
try {
  const { rows } = await db.query('select public.empreinte_schema() as empreinte')
  console.log(JSON.stringify(rows[0].empreinte, null, 2))
} finally {
  await db.close()
}
