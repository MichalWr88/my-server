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

  const insertTranslated = async (id: number) => {
    await insertBookmark(id, 1, unitVector(0));
    await db.query(
      `UPDATE bookmarks SET title = 'Title', excerpt = 'Excerpt', note = 'Notatka', translated_at = now(),
         original = '{"title": "Tytuł", "excerpt": "Opis", "note": "Note"}'
       WHERE id = $1`,
      [id]
    );
  };
  const state = async (id: number) => {
    const [row] = await db.query(
      `SELECT collection_id, title, original, embedding IS NOT NULL AS embedded,
              translated_at IS NOT NULL AS translated
       FROM bookmarks WHERE id = $1`,
      [id]
    );
    return { ...row };
  };
  const original = { title: "Tytuł", excerpt: "Opis", note: "Note" };

  test("updateBookmark keeps the vector and translation when only the collection changes", async () => {
    await insertTranslated(10);
    await store.updateBookmark(10, { collectionId: 2 });
    assert.deepEqual(await state(10), {
      collection_id: 2, title: "Title", original, embedded: true, translated: true,
    });
  });

  test("updateBookmark asks for a new translation and vector when a text changes", async () => {
    await insertTranslated(10);
    await store.updateBookmark(10, { title: "Nowy" });
    assert.deepEqual(await state(10), {
      collection_id: 1,
      title: "Nowy",
      original: { ...original, title: "Nowy" },
      embedded: false,
      translated: false,
    });
  });

  test("updateBookmark keeps the originals of fields sent back unchanged", async () => {
    await insertTranslated(10);
    await store.updateBookmark(10, { title: "Title", excerpt: "Excerpt", note: "" });
    assert.deepEqual((await state(10)).original, { ...original, note: "" });
    await insertTranslated(11);
    await store.updateBookmark(11, { title: "Title" });
    assert.deepEqual(await state(11), {
      collection_id: 1, title: "Title", original, embedded: true, translated: true,
    });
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

  test("deleteCollections hides its bookmarks from search but keeps their rows", async () => {
    await store.saveCollection(1, "Dev");
    await store.saveCollection(2, "Ops");
    await insertBookmark(10, 1, unitVector(0));
    await insertBookmark(12, 2, unitVector(0));
    await store.deleteCollections([1]);
    assert.deepEqual((await store.listCollections()).map((c) => c.id), [2]);
    assert.deepEqual(await bookmarkIds(), [10, 12]);
    assert.deepEqual(
      (await store.semanticSearch(unitVector(0), 10)).map((h) => h.id),
      [12]
    );
  });

  test("assertWritable passes on a migrated database and gives 503 without tables", async () => {
    await store.assertWritable();
    const runner = db.createQueryRunner();
    await runner.query(`ALTER TABLE tags RENAME TO tags_hidden`);
    try {
      await assert.rejects(store.assertWritable(), { name: "RaindropError", statusCode: 503 });
    } finally {
      await runner.query(`ALTER TABLE tags_hidden RENAME TO tags`);
      await runner.release();
    }
  });
});
