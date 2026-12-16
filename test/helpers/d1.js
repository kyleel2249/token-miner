// Minimal D1-compatible wrapper over node:sqlite with every migration applied.
const fs = require("node:fs"), path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function createD1() {
  const db = new DatabaseSync(":memory:"), dir = path.join(__dirname, "..", "..", "migrations");
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".sql")).sort()) db.exec(fs.readFileSync(path.join(dir, file), "utf8"));
  const statement = (sql, args = []) => ({
    bind: (...values) => statement(sql, values),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return {
    raw: db,
    prepare: sql => statement(sql),
    async batch(statements) {
      db.exec("BEGIN");
      try { const out = []; for (const s of statements) out.push(await s.run()); db.exec("COMMIT"); return out; }
      catch (error) { db.exec("ROLLBACK"); throw error; }
    },
  };
}
module.exports = { createD1 };
