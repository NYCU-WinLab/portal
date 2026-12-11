// Copies the album from the old gallery.winlab.tw database into the portal,
// once, at the switch: photos, reactions, search vectors, faces and the
// gallery admins. The files stay where they are in Nextcloud (gallery/<id>/),
// so ids are kept. A gallery user becomes the portal user signed in with the
// same Keycloak account; one the portal has never seen gets a user and an
// account, as a first sign-in would. Safe to run again: rows already here
// are left alone.
//
//   GALLERY_DATABASE_URL=postgres://... DATABASE_URL=postgres://... \
//     bun scripts/gallery-import.ts [--dry-run]
import { Pool, type PoolClient } from "pg"

const dryRun = process.argv.includes("--dry-run")
const from = new Pool({ connectionString: process.env.GALLERY_DATABASE_URL })
const to = new Pool({ connectionString: process.env.DATABASE_URL })

type GalleryUser = {
  id: string
  name: string
  email: string
  username: string | null
  sub: string | null
}

const users = (
  await from.query<GalleryUser>(
    `select u.id, u.name, u.email, u.username, a.account_id sub
     from users u
     left join accounts a on a.user_id = u.id and a.provider_id = 'keycloak'`
  )
).rows

/** The portal user for each gallery user, made when missing. */
async function mapUsers(tx: PoolClient) {
  const map = new Map<string, string>()
  let created = 0
  for (const u of users) {
    const bySub = u.sub
      ? await tx.query<{ user_id: string }>(
          `select user_id from accounts
           where provider_id = 'keycloak' and account_id = $1`,
          [u.sub]
        )
      : { rows: [] }
    if (bySub.rows[0]) {
      map.set(u.id, bySub.rows[0].user_id)
      continue
    }
    if (!u.sub) {
      // No Keycloak account: only the same id can be the same person.
      const same = await tx.query(`select 1 from users where id = $1`, [u.id])
      if (same.rowCount) map.set(u.id, u.id)
      else console.warn(`skipped user ${u.id} (${u.name}): no Keycloak account`)
      continue
    }
    const [made] = (
      await tx.query<{ id: string }>(
        `insert into users (name, email, email_verified, username)
         values ($1, $2, false, $3) returning id`,
        // A placeholder email, as for a member named before they sign in:
        // their first sign-in sets the real one.
        [u.name, `${u.sub}@keycloak.invalid`, u.username]
      )
    ).rows
    await tx.query(
      `insert into accounts (account_id, provider_id, user_id, updated_at)
       values ($1, 'keycloak', $2, now())`,
      [u.sub, made.id]
    )
    map.set(u.id, made.id)
    created++
  }
  return { map, created }
}

/** Copies every row of a gallery table into its portal table, with user
 * columns mapped; rows already there are skipped. */
async function copy(
  tx: PoolClient,
  table: string,
  userColumns: string[],
  map: Map<string, string>
) {
  const { rows } = await from.query(`select * from ${table}`)
  let inserted = 0
  for (const row of rows) {
    for (const column of userColumns)
      if (row[column]) row[column] = map.get(row[column]) ?? null
    const columns = Object.keys(row)
    const result = await tx.query(
      `insert into gallery_${table} (${columns.join(", ")})
       values (${columns.map((_, i) => `$${i + 1}`).join(", ")})
       on conflict do nothing`,
      columns.map((c) => row[c])
    )
    inserted += result.rowCount ?? 0
  }
  return { read: rows.length, inserted }
}

const tx = await to.connect()
try {
  await tx.query("begin")
  const { map, created } = await mapUsers(tx)
  const report: Record<string, unknown> = {
    users: { read: users.length, mapped: map.size, created },
  }
  // Parents first: reactions, vectors and faces point at photos.
  report.photos = await copy(tx, "photos", ["uploader_id"], map)
  report.photo_reactions = await copy(tx, "photo_reactions", ["user_id"], map)
  report.photo_vectors = await copy(tx, "photo_vectors", [], map)
  report.faces = await copy(tx, "faces", ["member_id"], map)
  report.face_scans = await copy(tx, "face_scans", [], map)
  const admins = (
    await from.query<{ user_id: string }>(`select user_id from admins`)
  ).rows
  let granted = 0
  for (const { user_id } of admins) {
    const id = map.get(user_id)
    if (!id) continue
    const result = await tx.query(
      `insert into admins (user_id, app) values ($1, 'gallery')
       on conflict do nothing`,
      [id]
    )
    granted += result.rowCount ?? 0
  }
  report.admins = { read: admins.length, granted }
  console.log(JSON.stringify(report, null, 1))
  await tx.query(dryRun ? "rollback" : "commit")
  console.log(dryRun ? "dry run: rolled back" : "committed")
} catch (error) {
  await tx.query("rollback")
  throw error
} finally {
  tx.release()
  await from.end()
  await to.end()
}
