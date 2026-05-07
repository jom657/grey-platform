import { Client } from 'pg'
import 'dotenv/config'

async function main() {
  const c = new Client({ connectionString: process.env.DATABASE_URL })
  await c.connect()
  const r = await c.query('SELECT * FROM "_prisma_migrations" ORDER BY started_at')
  console.log(JSON.stringify(r.rows, null, 2))
  await c.end()
}
main().catch((e) => { console.error(e); process.exit(1) })
