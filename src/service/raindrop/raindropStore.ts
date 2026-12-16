import { DataSource, In } from "typeorm";
import { RaindropBookmark } from "../../entity/RaindropBookmark";
import { RaindropCollection } from "../../entity/RaindropCollection";
import { RaindropTag } from "../../entity/RaindropTag";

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
  listCollections(): Promise<
    { id: number; name: string; description: string | null }[]
  >;
  /** Returns the stored description; `undefined` leaves it unchanged. */
  saveCollection(
    id: number,
    name: string,
    description?: string | null
  ): Promise<string | null>;
  /** Also deletes the bookmarks stored for these collections. */
  deleteCollections(ids: number[]): Promise<void>;
  listTags(): Promise<{ name: string; description: string | null }[]>;
  /** Returns the stored description; `undefined` leaves it unchanged. */
  saveTag(name: string, description?: string | null): Promise<string | null>;
  renameTag(from: string, to: string): Promise<void>;
  /** Does nothing when the bookmark is not stored yet: the n8n sync adds it. */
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
      await manager.delete(RaindropBookmark, { collectionId: In(ids) });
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

  async updateBookmark(id, patch) {
    if (Object.keys(patch).length === 0) return;
    const textChanged =
      patch.title !== undefined ||
      patch.excerpt !== undefined ||
      patch.note !== undefined;
    await (await db()).manager.update(
      RaindropBookmark,
      { id },
      textChanged ? { ...patch, embedding: null } : patch
    );
  },

  async semanticSearch(embedding, limit, collectionId) {
    return (await db()).query(
      `SELECT id, title, excerpt, note, link, collection_id AS "collectionId",
              1 - (embedding <=> $1::vector) AS score
       FROM bookmarks
       WHERE embedding IS NOT NULL
         AND ($3::bigint IS NULL OR collection_id = $3::bigint)
       ORDER BY embedding <=> $1::vector
       LIMIT $2`,
      [JSON.stringify(embedding), limit, collectionId ?? null]
    );
  },
});
