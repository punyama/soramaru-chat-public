import { sql } from 'drizzle-orm'
import { check,index,integer,primaryKey,sqliteTable,text } from 'drizzle-orm/sqlite-core'

// WorkerのbatchとPCのSQLiteで同じ比較更新を使う。版が違えば全変更を巻き戻す。
export const revisions=sqliteTable('growth_revision',{
  space:text().primaryKey(),rev:integer().notNull()
},t=>[check('growth_epoch',sql`${t.rev} >= 0`)])

export const records=sqliteTable('growth_record',{
  space:text().notNull(),kind:text().notNull(),id:text().notNull(),
  owner:text().notNull(),peer:text().notNull(),tag:text().notNull(),at:integer().notNull(),
  data:text().notNull()
},t=>[
  primaryKey({columns:[t.space,t.kind,t.id]}),
  index('growth_owner').on(t.space,t.kind,t.owner,t.at),
  index('growth_peer').on(t.space,t.kind,t.peer,t.at),
  index('growth_due').on(t.space,t.kind,t.tag,t.at),
  check('growth_json',sql`json_valid(${t.data})`)
])
