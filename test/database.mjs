import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

// Seed only the original schema when testing upgrades from a single bot.
export function database(legacySeed) {
  const sqlite = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const name of readdirSync(dir).filter(n => n.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(name, dir), "utf8"));
    if (name === "0000_schema.sql" && legacySeed) sqlite.exec(legacySeed);
  }
  const DB = {
    prepare(query) {
      const stmt = sqlite.prepare(query);
      let args = [];
      return {
        bind(...params) { args = params; return this; },
        async first() { return stmt.get(...args); },
        async run() { return { meta: stmt.run(...args) }; },
        async all() { return { results: stmt.all(...args) }; },
      };
    },
    batch: batch => Promise.all(batch.map(s => s.all())),
  };
  return { sqlite, DB };
}
