import { describe, expect, it } from "vite-plus/test";
import { meteredSql, SqlMeter } from "./bridge/meter.ts";

// Minimal SqlStorage stand-in: each exec returns a cursor over `pageSizes[i]` rows.
function fakeSql(pageSizes: number[]): SqlStorage {
  let index = 0;
  return {
    databaseSize: 0,
    exec() {
      const size = pageSizes[index++] ?? 0;
      const rows = Array.from({ length: size }, (_, i) => ({ i }));
      return {
        rowsRead: size,
        rowsWritten: 0,
        columnNames: [],
        toArray: () => rows,
        one: () => rows[0],
        raw: () => rows.map((row) => Object.values(row))[Symbol.iterator](),
        [Symbol.iterator]: () => {
          let position = 0;
          return {
            next: () =>
              position < rows.length
                ? { value: rows[position++], done: false }
                : { value: undefined, done: true },
          };
        },
      } as unknown as SqlStorageCursor<Record<string, string | number | null>>;
    },
  } as unknown as SqlStorage;
}

describe("SqlMeter", () => {
  it("counts consumed statements per operation", () => {
    const meter = new SqlMeter();
    const { sql } = meteredSql(fakeSql([3, 1]), "op", meter);
    sql.exec("select").toArray();
    sql.exec("select").toArray();
    expect(meter.rowsRead("op")).toBe(4);
    expect(meter.entries().get("op")?.statements).toBe(2);
  });

  it("counts an unconsumed statement when the next one starts", () => {
    const meter = new SqlMeter();
    const { sql } = meteredSql(fakeSql([2, 1]), "op", meter);
    sql.exec("write-ish"); // never consumed
    sql.exec("next").toArray();
    expect(meter.rowsRead("op")).toBe(3);
  });

  it("counts iteration and an explicit flush", () => {
    const meter = new SqlMeter();
    const { sql, flush } = meteredSql(fakeSql([2, 2]), "op", meter);
    Array.from(sql.exec("iter"));
    sql.exec("last"); // never consumed
    flush();
    expect(meter.entries().get("op")?.rowsRead).toBe(4);
  });
});
