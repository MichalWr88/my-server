import {
  BookmarkQuery,
  RaindropClient,
  RdBookmark,
  RdCollection,
} from "./raindropClient";
import { RaindropError } from "./raindropErrors";
import {
  AddCollectionInput,
  AddTagInput,
  EditBookmarkInput,
  EditCollectionInput,
  EditTagInput,
} from "./raindropSchema";
import { RaindropStore, SemanticHit } from "./raindropStore";

// Raindrop's system collection that stands for every collection except the trash.
export const ALL_COLLECTIONS = 0;

export interface CollectionView {
  id: number;
  name: string;
  description: string | null;
  count: number;
  parentId: number | null;
}

export interface TagView {
  name: string;
  count: number;
  description: string | null;
}

export interface BookmarkView {
  id: number;
  title: string;
  excerpt: string;
  note: string;
  link: string;
  tags: string[];
  collectionId: number;
  created: string;
  lastUpdate: string;
}

export interface BookmarkPage {
  items: BookmarkView[];
  count: number;
  page: number;
  perpage: number;
}

const toBookmarkView = (bookmark: RdBookmark): BookmarkView => ({
  id: bookmark._id,
  title: bookmark.title,
  excerpt: bookmark.excerpt,
  note: bookmark.note,
  link: bookmark.link,
  tags: bookmark.tags,
  collectionId: bookmark.collection.$id,
  created: bookmark.created,
  lastUpdate: bookmark.lastUpdate,
});

const toCollectionView = (
  collection: RdCollection,
  description: string | null
): CollectionView => ({
  id: collection._id,
  name: collection.title,
  description,
  count: collection.count,
  parentId: collection.parent?.$id ?? null,
});

const findDescendants = (
  ids: number[],
  collections: RdCollection[]
): number[] => {
  const found = new Set<number>();
  const queue = [...ids];
  for (const parentId of queue) {
    for (const { _id, parent } of collections) {
      if (parent?.$id === parentId && !found.has(_id)) {
        found.add(_id);
        queue.push(_id);
      }
    }
  }
  return [...found];
};

// Every write checks the database, then goes to Raindrop, then to the database. Without the
// check an unavailable database would report failure after Raindrop had already changed.
export class RaindropService {
  constructor(
    private readonly client: RaindropClient,
    private readonly store: RaindropStore,
    private readonly embed: (text: string) => Promise<number[]>
  ) {}

  async getCollections(): Promise<CollectionView[]> {
    const [collections, stored] = await Promise.all([
      this.client.getCollections(),
      this.store.listCollections(),
    ]);
    const descriptions = new Map(stored.map((c) => [c.id, c.description]));
    return collections.map((c) =>
      toCollectionView(c, descriptions.get(c._id) ?? null)
    );
  }

  async addCollection({
    name,
    description,
    parentId,
  }: AddCollectionInput): Promise<CollectionView> {
    await this.store.assertWritable();
    const created = await this.client.createCollection(name, parentId);
    return this.saveCollection(created, description);
  }

  async editCollection(
    id: number,
    { name, description }: EditCollectionInput
  ): Promise<CollectionView> {
    await this.store.assertWritable();
    const collection =
      name === undefined
        ? await this.client.getCollection(id)
        : await this.client.updateCollection(id, name);
    return this.saveCollection(collection, description);
  }

  async deleteCollections(requested: number[]): Promise<{ deleted: number[] }> {
    await this.store.assertWritable();
    const ids = [...new Set(requested)];
    const collections = await this.client.getCollections();

    const known = new Set(collections.map((c) => c._id));
    const unknownIds = ids.filter((id) => !known.has(id));
    if (unknownIds.length > 0) {
      throw new RaindropError(404, "Some collections do not exist", {
        unknownIds,
      });
    }
    const missingChildren = findDescendants(ids, collections).filter(
      (id) => !ids.includes(id)
    );
    if (missingChildren.length > 0) {
      throw new RaindropError(
        409,
        "Nested collections must be listed explicitly",
        { missingChildren }
      );
    }

    await this.client.deleteCollections(ids);
    await this.store.deleteCollections(ids);
    return { deleted: ids };
  }

  async getTags(): Promise<TagView[]> {
    const [tags, stored] = await Promise.all([
      this.client.getTags(),
      this.store.listTags(),
    ]);
    const merged = new Map<string, TagView>();
    for (const { _id: name, count } of tags) {
      merged.set(name, { name, count, description: null });
    }
    for (const { name, description } of stored) {
      merged.set(name, {
        name,
        count: merged.get(name)?.count ?? 0,
        description,
      });
    }
    return [...merged.values()];
  }

  // Raindrop has no "create tag" call: the tag shows up there once a bookmark uses it.
  async addTag({ name, description }: AddTagInput): Promise<TagView> {
    if ((await this.getTags()).some((tag) => tag.name === name)) {
      throw new RaindropError(409, `Tag "${name}" already exists`);
    }
    return {
      name,
      count: 0,
      description: await this.store.saveTag(name, description),
    };
  }

  async editTag(
    currentName: string,
    { name = currentName, description }: EditTagInput
  ): Promise<TagView> {
    await this.store.assertWritable();
    const tags = await this.getTags();
    const tag = tags.find((t) => t.name === currentName);
    if (!tag) {
      throw new RaindropError(404, `Tag "${currentName}" does not exist`);
    }
    if (name !== currentName) {
      // Raindrop would silently merge both tags.
      if (tags.some((t) => t.name === name)) {
        throw new RaindropError(409, `Tag "${name}" already exists`);
      }
      if (tag.count > 0) await this.client.renameTag(currentName, name);
      await this.store.renameTag(currentName, name);
    }
    return {
      name,
      count: tag.count,
      description: await this.store.saveTag(name, description),
    };
  }

  async searchBookmarks(
    collectionId: number,
    query: BookmarkQuery
  ): Promise<BookmarkPage> {
    const { items, count } = await this.client.getBookmarks(
      collectionId,
      query
    );
    return {
      items: items.map(toBookmarkView),
      count,
      page: query.page,
      perpage: query.perpage,
    };
  }

  async editBookmark(
    id: number,
    patch: EditBookmarkInput
  ): Promise<BookmarkView> {
    await this.store.assertWritable();
    const updated = await this.client.updateBookmark(id, patch);
    const { tags, ...stored } = patch;
    await this.store.updateBookmark(id, stored);
    return toBookmarkView(updated);
  }

  async semanticSearch(
    q: string,
    limit: number,
    collectionId?: number
  ): Promise<SemanticHit[]> {
    return this.store.semanticSearch(
      await this.embed(q),
      limit,
      collectionId === ALL_COLLECTIONS ? undefined : collectionId
    );
  }

  private async saveCollection(
    collection: RdCollection,
    description: string | null | undefined
  ): Promise<CollectionView> {
    return toCollectionView(
      collection,
      await this.store.saveCollection(
        collection._id,
        collection.title,
        description
      )
    );
  }
}
