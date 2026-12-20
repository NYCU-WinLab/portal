// Applies drizzle/*.sql in order, then fills derived data. Bundled into the
// image as migrate.mjs and run by compose's one-shot migrate service before
// web starts.
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"
import { Pool } from "pg"

import { parseLinks } from "@/lib/wiki/links"

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
await migrate(drizzle(pool), { migrationsFolder: "drizzle" })
console.log("migrations applied")

// Wiki pages saved before links were recorded (0087) get theirs read from
// their text once; a page saved since has its own. A page with no links at
// all is read again on each deploy, which costs little.
const unlinked = await pool.query<{ id: string; body: string }>(
  `select id, body from wiki_pages p
   where not exists (select 1 from wiki_links l where l.page_id = p.id)`
)
let linked = 0
for (const page of unlinked.rows) {
  const targets = parseLinks(page.body)
  if (!targets.length) continue
  await pool.query(
    `insert into wiki_links (page_id, target)
     select $1, unnest($2::text[]) on conflict do nothing`,
    [page.id, targets]
  )
  linked++
}
console.log(`wiki links: ${linked} pages read of ${unlinked.rowCount}`)

await pool.end()
