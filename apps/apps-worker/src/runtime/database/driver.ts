/* oxlint-disable eslint/max-classes-per-file -- The prepared query and session classes implement one SQLite driver boundary. */

import type { MutationDatabase } from "@patchsmith/app-db";
import type { Query } from "drizzle-orm";
import { isView } from "drizzle-orm";
import { durableSQLiteCodecs } from "drizzle-orm/durable-sqlite/codecs";
import { NoopLogger } from "drizzle-orm/logger";
import type { AnyRelations } from "drizzle-orm/relations";
import {
  SQLiteAsyncDatabase,
  SQLiteAsyncPreparedQuery,
  SQLiteAsyncSession,
  SQLiteDialect,
} from "drizzle-orm/sqlite-core";
import type { SQLiteAsyncPreparedQueryConfig } from "drizzle-orm/sqlite-core";

import { AppError } from "../errors";
import { ALL_DATABASE_TABLES } from "./dependencies";

type WorkerSQLiteSession = SQLiteAsyncSession<"sync", { changes: number }>;

type PrepareQuery = WorkerSQLiteSession["prepareQuery"];

type RowMapper = Parameters<PrepareQuery>[4];

type QueryMetadata = Parameters<PrepareQuery>[5];

export interface SqlResult {
  columns: string[];
  rows: unknown[][];
  changes: number;
}

export interface Persistence {
  execute: (sql: string, params: unknown[]) => SqlResult;
  transaction: <T>(run: () => T) => T;
}

export const databaseScope = (
  driver: Persistence,
  writable: boolean,
  relations: AnyRelations = {}
) => {
  const reads = new Set<string>();
  const writes = new Set<string>();
  const hasViews = Object.values(relations).some(({ table }) => isView(table));
  let active = true;

  const execute = (
    query: Query,
    params: unknown[],
    metadata: QueryMetadata
  ) => {
    if (!active) {
      throw new AppError("BAD_REQUEST", "Database scope has ended");
    }

    if (!metadata) {
      throw new AppError(
        "BAD_REQUEST",
        "Use the supported database query builders"
      );
    }

    if (!writable && metadata.type !== "select") {
      throw new AppError("FORBIDDEN", "Queries cannot write");
    }

    const result = driver.execute(query.sql, params);

    for (const table of metadata.tables().toSorted()) {
      if (metadata.type === "select") {
        reads.add(table);
      } else if (result.changes) {
        writes.add(table);
      }
    }

    // Views need not expose base tables. Conservatively invalidate reads when any table changes.
    if (metadata.type === "select" && hasViews) {
      reads.add(ALL_DATABASE_TABLES);
    }

    return result;
  };

  const assertActive = () => {
    if (!active) {
      throw new AppError("BAD_REQUEST", "Database scope has ended");
    }
  };

  class Prepared extends SQLiteAsyncPreparedQuery<
    SQLiteAsyncPreparedQueryConfig & { type: "sync" }
  > {
    all(values?: Parameters<ReturnType<PrepareQuery>["all"]>[0]) {
      assertActive();

      return super.all(values);
    }
    get(values?: Parameters<ReturnType<PrepareQuery>["get"]>[0]) {
      assertActive();

      return super.get(values);
    }
    run(values?: Parameters<ReturnType<PrepareQuery>["run"]>[0]) {
      assertActive();

      return super.run(values);
    }
    values(values?: Parameters<ReturnType<PrepareQuery>["values"]>[0]) {
      assertActive();

      return super.values(values);
    }
  }

  class Session extends SQLiteAsyncSession<"sync", { changes: number }> {
    // oxlint-disable-next-line class-methods-use-this -- The adapter overrides an instance method required by the upstream interface.
    prepareQuery(
      query: Query,
      mode: Parameters<PrepareQuery>[1],
      _prepare: boolean,
      method?: Parameters<PrepareQuery>[3],
      mapper?: RowMapper,
      metadata?: QueryMetadata
    ) {
      assertActive();

      if (!metadata) {
        throw new AppError(
          "BAD_REQUEST",
          "Use the supported database query builders"
        );
      }

      if (!writable && metadata.type !== "select") {
        throw new AppError("FORBIDDEN", "Queries cannot write");
      }

      const rows = (params: unknown[]) => {
        const result = execute(query, params, metadata);

        if (mode === "arrays") {
          return result.rows;
        }

        return result.rows.map((row) =>
          Object.fromEntries(
            result.columns.map((name, index) => [name, row[index]])
          )
        );
      };

      return new Prepared(
        "sync",
        method,
        {
          all: rows,
          get: (params) => rows(params)[0],
          run: (params) => ({
            changes: execute(query, params, metadata).changes,
          }),
        },
        query,
        mapper,
        mode,
        new NoopLogger(),
        undefined,
        metadata,
        undefined,
        false
      );
    }
    // oxlint-disable-next-line class-methods-use-this -- The adapter overrides an instance method required by the upstream interface.
    transaction(): never {
      throw new AppError(
        "BAD_REQUEST",
        "Mutations already run in an atomic transaction"
      );
    }
  }

  const dialect = new SQLiteDialect({ codecs: durableSQLiteCodecs });

  const underlying = new SQLiteAsyncDatabase<
    "sync",
    { changes: number },
    AnyRelations
  >("sync", dialect, new Session(dialect, "sync"), relations, true);

  const db: MutationDatabase<AnyRelations> = {
    delete: underlying.delete.bind(underlying),
    insert: underlying.insert.bind(underlying),
    query: underlying.query,
    select: underlying.select.bind(underlying),
    selectDistinct: underlying.selectDistinct.bind(underlying),
    update: underlying.update.bind(underlying),
  };

  return {
    close: () => {
      active = false;
    },
    db,
    reads,
    writes,
  };
};
