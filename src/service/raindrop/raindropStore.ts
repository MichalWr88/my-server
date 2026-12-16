import { DataSource, In, IsNull } from "typeorm";
import { RaindropBookmark } from "../../entity/RaindropBookmark";
import { RaindropCollection } from "../../entity/RaindropCollection";
import { RaindropTag } from "../../entity/RaindropTag";
import { RaindropError } from "./raindropErrors";

export interface BookmarkPatch {
  title?: string;
  excerpt?: string;
  note?: string;
  link?: string;
  collectionId?: number;
}

export interface SemanticHit {
  id: number;
  title: string;
  excerpt: string;
  note: string;
  link: string;
  collectionId: number;
  score: number;
}

export interface RaindropStore {
  /** Throws 503 unless the database is reachable and migrated. Call it before writing to Raindrop. */
  assertWritable(): Promise<void>;
  listCollections(): Promise<
    { id: number; name: string; description: string | null }[]
  >;
  /** Returns the stored description; `undefined` leaves it unchanged. */
  saveCollection(
    id: number,
    name: string,
    description?: string | null
  ): Promise<string | null>;
  /** Bookmarks stored for these collections stay, marked as missing, until the n8n sync checks them. */
  deleteCollections(ids: number[]): Promise<void>;
  listTags(): Promise<{ name: string; description: string | null }[]>;
  /** Returns the stored description; `undefined` leaves it unchanged. */
  saveTag(name: string, description?: string | null): Promise<string | null>;
  renameTag(from: string, to: string): Promise<void>;
  /**
   * A changed text also becomes the new original and has to be translated and embedded again.
   * Does nothing when the bookmark is not stored yet: the n8n sync adds it.
   */
  updateBookmark(id: number, patch: BookmarkPatch): Promise<void>;
  semanticSearch(
    embedding: number[],
    limit: number,
    collectionId?: number
  ): Promise<SemanticHit[]>;
}

export const createRaindropStore = (
  db: () => Promise<DataSource>
): RaindropStore => ({
  async assertWritable() {
    const connection = await db();
    try {
      await connection.query(`SELECT 1 FROM collections, tags, bookmarks LIMIT 0`);
    } catch (error) {
      console.error("Raindrop database check failed", error);
      throw new RaindropError(503, "Raindrop database is unavailable");
    }
  },

  async listCollections() {
    return (await db()).manager.find(RaindropCollection, {
      select: { id: true, name: true, description: true },
      order: { id: "ASC" },
    });
  },

  async saveCollection(id, name, description) {
    const [row] = await (await db()).query(
      `INSERT INTO collections (id, name, description) VALUES ($1, $2, $3)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         description = CASE WHEN $4 THEN EXCLUDED.description ELSE collections.description END,
         updated_at = now()
       RETURNING description`,
      [id, name, description ?? null, description !== undefined]
    );
    return row.description;
  },

  async deleteCollections(ids) {
    await (await db()).transaction(async (manager) => {
      await manager.update(
        RaindropBookmark,
        { collectionId: In(ids), missingSince: IsNull() },
        { missingSince: new Date() }
      );
      await manager.delete(RaindropCollection, { id: In(ids) });
    });
  },

  async listTags() {
    return (await db()).manager.find(RaindropTag, {
      select: { name: true, description: true },
      order: { name: "ASC" },
    });
  },

  async saveTag(name, description) {
    const [row] = await (await db()).query(
      `INSERT INTO tags (name, description) VALUES ($1, $2)
       ON CONFLICT (name) DO UPDATE SET
         description = CASE WHEN $3 THEN EXCLUDED.description ELSE tags.description END,
         updated_at = now()
       RETURNING description`,
      [name, description ?? null, description !== undefined]
    );
    return row.description;
  },

  async renameTag(from, to) {
    await (await db()).manager.update(RaindropTag, { name: from }, { name: to });
  },

  async updateBookmark(id, { title, excerpt, note, link, collectionId }) {
    // Column names on the right-hand side are the values before this update.
    const textChanged = `($2::text <> title OR $3::text <> excerpt OR $4::text <> note)`;
    await (await db()).query(
      `UPDATE bookmarks SET
         title = COALESCE($2::text, title),
         excerpt = COALESCE($3::text, excerpt),
         note = COALESCE($4::text, note),
         link = COALESCE($5::text, link),
         collection_id = COALESCE($6::bigint, collection_id),
         original = jsonb_build_object(
           'title', CASE WHEN $2::text <> title THEN $2::text ELSE original->>'title' END,
           'excerpt', CASE WHEN $3::text <> excerpt THEN $3::text ELSE original->>'excerpt' END,
           'note', CASE WHEN $4::text <> note THEN $4::text ELSE original->>'note' END),
         translated_at = CASE WHEN ${textChanged} THEN NULL ELSE translated_at END,
         embedding = CASE WHEN ${textChanged} THEN NULL ELSE embedding END,
         updated_at = now()
       WHERE id = $1`,
      [
        id,
        title ?? null,
        excerpt ?? null,
        note ?? null,
        link ?? null,
        collectionId ?? null,
      ]
    );
  },

  async semanticSearch(embedding, limit, collectionId) {
    return (await db()).query(
      `SELECT id, title, excerpt, note, link, collection_id AS "collectionId",
              1 - (embedding <=> $1::vector) AS score
       FROM bookmarks
       WHERE embedding IS NOT NULL
         AND missing_since IS NULL
         AND ($3::bigint IS NULL OR collection_id = $3::bigint)
       ORDER BY embedding <=> $1::vector
       LIMIT $2`,
      [JSON.stringify(embedding), limit, collectionId ?? null]
    );
  },
});
