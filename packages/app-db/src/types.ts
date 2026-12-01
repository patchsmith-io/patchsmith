import type { AnyRelations, EmptyRelations } from "drizzle-orm/relations";
import type { SQLiteAsyncDatabase } from "drizzle-orm/sqlite-core";

export type DatabaseRelations = AnyRelations;

export type EmptyDatabaseRelations = EmptyRelations;

type Database<R extends AnyRelations> = SQLiteAsyncDatabase<
  "sync",
  { changes: number },
  R
>;

export type QueryDatabase<R extends AnyRelations = EmptyRelations> = Pick<
  Database<R>,
  "select" | "selectDistinct" | "query"
>;

export type MutationDatabase<R extends AnyRelations = EmptyRelations> =
  QueryDatabase<R> & Pick<Database<R>, "insert" | "update" | "delete">;
