// Rows meter for Durable Object SQL. DO cursors are lazy, so a statement is
// reported when consumed, when the next one starts, or on an explicit flush.

export type MeterEntry = {
  rowsRead: number;
  rowsWritten: number;
  statements: number;
};

export class SqlMeter {
  readonly #ops = new Map<string, MeterEntry>();

  record(op: string, rowsRead: number, rowsWritten: number): void {
    const read = Number.isFinite(rowsRead) ? rowsRead : 0;
    const written = Number.isFinite(rowsWritten) ? rowsWritten : 0;
    const entry = this.#ops.get(op) ?? { rowsRead: 0, rowsWritten: 0, statements: 0 };
    entry.rowsRead += read;
    entry.rowsWritten += written;
    entry.statements += 1;
    this.#ops.set(op, entry);
  }

  rowsRead(op: string): number {
    return this.#ops.get(op)?.rowsRead ?? 0;
  }

  entries(): ReadonlyMap<string, MeterEntry> {
    return this.#ops;
  }
}

export type MeteredSql = {
  sql: SqlStorage;
  flush: () => void;
};

// Statements run through the returned sql are attributed to op; flush reports
// the last one.
export function meteredSql(sql: SqlStorage, op: string, meter: SqlMeter): MeteredSql {
  let pending: SqlStorageCursor<Record<string, SqlStorageValue>> | null = null;

  const flush = (): void => {
    if (!pending) return;
    meter.record(op, pending.rowsRead, pending.rowsWritten);
    pending = null;
  };

  const wrapCursor = <T extends Record<string, SqlStorageValue>>(
    cursor: SqlStorageCursor<T>,
  ): SqlStorageCursor<T> =>
    new Proxy(cursor, {
      get(target, prop) {
        if (prop === "toArray" || prop === "one" || prop === "raw") {
          return (...args: unknown[]) => {
            try {
              const method = (target as unknown as Record<PropertyKey, unknown>)[prop] as (
                ...a: unknown[]
              ) => unknown;
              return method.apply(target, args);
            } finally {
              flush();
            }
          };
        }
        if (prop === Symbol.iterator) {
          return function* () {
            try {
              yield* target;
            } finally {
              flush();
            }
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as SqlStorageCursor<T>;

  const metered = new Proxy(sql, {
    get(target, prop) {
      if (prop !== "exec") return Reflect.get(target, prop, target);
      return <T extends Record<string, SqlStorageValue>>(
        query: string,
        ...bindings: unknown[]
      ): SqlStorageCursor<T> => {
        flush();
        const cursor = target.exec<T>(query, ...bindings);
        pending = cursor as unknown as SqlStorageCursor<Record<string, SqlStorageValue>>;
        return wrapCursor(cursor);
      };
    },
  });

  return { sql: metered, flush };
}
