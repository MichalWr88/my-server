import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import "reflect-metadata";
import { DataSource } from "typeorm";
import {
  EMBEDDING_DIMENSIONS,
  RaindropBookmark,
} from "../../entity/RaindropBookmark";
import { RaindropCollection } from "../../entity/RaindropCollection";
import { RaindropTag } from "../../entity/RaindropTag";
import { CreateRaindropTables1765843200000 } from "../../migration/1765843200000-CreateRaindropTables";
import { createRaindropStore } from "./raindropStore";

const url = process.env.RAINDROP_TEST_DB_URL;

const unitVector = (position: number): number[] =>
  Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => (i === position ? 1 : 0));

// TypeORM returns entity instances; strict equality would compare their prototype too.
const plain = <T extends object>(rows: T[]): T[] => rows.map((row) => ({ ...row }));

describe("raindropStore", { skip: !url && "RAINDROP_TEST_DB_URL not set" }, () => {
  const db = new DataSource({
    type: "postgres",
    url,
    installExtensions: false,
    parseInt8: true,
    entities: [RaindropCollection, RaindropTag, RaindropBookmark],
    migrations: [CreateRaindropTables1765843200000],
  });
  const store = createRaindropStore(async () => db);

  const insertBookmark = (
    id: number,
    collectionId: number,
    embedding: number[] | null
  ) =>
    db.query(
      `INSERT INTO bookmarks (id, collection_id, title, link, original, embedding)
       VALUES ($1, $2, $3, $4, '{}', $5::vector)`,
      [id, collectionId, `t${id}`, `https://e.com/${id}`, embedding && JSON.stringify(embedding)]
    );
  const hasEmbedding = async (id: number): Promise<boolean> =>
    (await db.query(`SELECT embedding IS NOT NULL AS has FROM bookmarks WHERE id = $1`, [id]))[0].has;
  const bookmarkIds = async (): Promise<number[]> =>
    (await db.query(`SELECT id FROM bookmarks ORDER BY id`)).map((r: { id: number }) => r.id);

  before(async () => {
    await db.initialize();
    await db.runMigrations();
  });
  beforeEach(() => db.query(`TRUNCATE collections, tags, bookmarks`));
  after(async () => {
    await db.undoLastMigration();
    await db.destroy();
  });

  test("entities match the migrated schema", async () => {
    const { upQueries } = await db.driver.createSchemaBuilder().log();
    assert.deepEqual(upQueries.map((q) => q.query), []);
  });

  test("saveCollection without a description keeps the existing one", async () => {
    assert.equal(await store.saveCollection(1, "Dev", "opis"), "opis");
    assert.equal(await store.saveCollection(1, "Dev 2"), "opis");
    assert.deepEqual(plain(await store.listCollections()), [
      { id: 1, name: "Dev 2", description: "opis" },
    ]);
  });

  test("saveCollection with null clears the description", async () => {
    await store.saveCollection(1, "Dev", "opis");
    assert.equal(await store.saveCollection(1, "Dev", null), null);
  });

  test("saveTag without a description keeps the existing one", async () => {
    await store.saveTag("ci/cd", "opis");
    assert.equal(await store.saveTag("ci/cd"), "opis");
    assert.deepEqual(plain(await store.listTags()), [{ name: "ci/cd", description: "opis" }]);
  });

  test("renameTag keeps the description", async () => {
    await store.saveTag("old", "opis");
    await store.renameTag("old", "new");
    assert.deepEqual(plain(await store.listTags()), [{ name: "new", description: "opis" }]);
  });

  test("updateBookmark drops the vector only when a text changes", async () => {
    await insertBookmark(10, 1, unitVector(0));
    await store.updateBookmark(10, { collectionId: 2 });
    assert.equal(await hasEmbedding(10), true);
    await store.updateBookmark(10, { title: "New" });
    assert.equal(await hasEmbedding(10), false);
    const [row] = await db.query(`SELECT collection_id, title FROM bookmarks`);
    assert.deepEqual({ ...row }, { collection_id: 2, title: "New" });
  });

  test("updateBookmark ignores an empty patch and an unknown bookmark", async () => {
    await store.updateBookmark(10, {});
    await store.updateBookmark(10, { title: "New" });
    assert.deepEqual(await bookmarkIds(), []);
  });

  test("semanticSearch ranks by similarity, filters by collection and skips missing vectors", async () => {
    await insertBookmark(10, 1, unitVector(0));
    await insertBookmark(11, 1, unitVector(1));
    await insertBookmark(12, 2, unitVector(0));
    await insertBookmark(13, 1, null);

    const hits = await store.semanticSearch(unitVector(0), 10, 1);
    assert.deepEqual(hits.map((h) => h.id), [10, 11]);
    assert.deepEqual(hits[0], {
      id: 10,
      title: "t10",
      excerpt: "",
      note: "",
      link: "https://e.com/10",
      collectionId: 1,
      score: 1,
    });
    assert.equal((await store.semanticSearch(unitVector(0), 1, 1)).length, 1);
    assert.deepEqual(
      (await store.semanticSearch(unitVector(0), 10)).map((h) => h.id).sort(),
      [10, 11, 12]
    );
  });

  test("deleteCollections removes the collection with its bookmarks and nothing else", async () => {
    await store.saveCollection(1, "Dev");
    await store.saveCollection(2, "Ops");
    await insertBookmark(10, 1, null);
    await insertBookmark(12, 2, null);
    await store.deleteCollections([1]);
    assert.deepEqual(await bookmarkIds(), [12]);
    assert.deepEqual((await store.listCollections()).map((c) => c.id), [2]);
  });
});
