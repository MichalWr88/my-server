import { RaindropError } from "./raindropErrors";
import { BookmarkPatch } from "./raindropStore";

const BASE_URL = "https://api.raindrop.io/rest/v1";
const TIMEOUT_MS = 15_000;

export interface RdCollection {
  _id: number;
  title: string;
  count: number;
  parent?: { $id: number } | null;
}

export interface RdTag {
  _id: string;
  count: number;
}

export interface RdBookmark {
  _id: number;
  title: string;
  excerpt: string;
  note: string;
  link: string;
  tags: string[];
  collection: { $id: number };
  created: string;
  lastUpdate: string;
}

export interface BookmarkQuery {
  search?: string;
  page: number;
  perpage: number;
}

export class RaindropClient {
  constructor(
    private readonly token: string | undefined,
    private readonly fetchFn: typeof fetch = fetch
  ) {}

  async getCollections(): Promise<RdCollection[]> {
    const [roots, nested] = await Promise.all([
      this.request<{ items: RdCollection[] }>("GET", "/collections"),
      this.request<{ items: RdCollection[] }>("GET", "/collections/childrens"),
    ]);
    return [...roots.items, ...nested.items];
  }

  async getCollection(id: number): Promise<RdCollection> {
    return (
      await this.request<{ item: RdCollection }>("GET", `/collection/${id}`)
    ).item;
  }

  async createCollection(
    title: string,
    parentId?: number
  ): Promise<RdCollection> {
    const body =
      parentId === undefined ? { title } : { title, parent: { $id: parentId } };
    return (
      await this.request<{ item: RdCollection }>("POST", "/collection", body)
    ).item;
  }

  async updateCollection(id: number, title: string): Promise<RdCollection> {
    return (
      await this.request<{ item: RdCollection }>("PUT", `/collection/${id}`, {
        title,
      })
    ).item;
  }

  async deleteCollections(ids: number[]): Promise<void> {
    await this.request("DELETE", "/collections", { ids });
  }

  async getTags(): Promise<RdTag[]> {
    return (await this.request<{ items: RdTag[] }>("GET", "/tags")).items;
  }

  async renameTag(from: string, to: string): Promise<void> {
    await this.request("PUT", "/tags", { tags: [from], replace: to });
  }

  async getBookmarks(
    collectionId: number,
    { search, page, perpage }: BookmarkQuery
  ): Promise<{ items: RdBookmark[]; count: number }> {
    const params = new URLSearchParams({
      page: String(page),
      perpage: String(perpage),
    });
    if (search) params.set("search", search);
    const { items, count } = await this.request<{
      items: RdBookmark[];
      count: number;
    }>("GET", `/raindrops/${collectionId}?${params}`);
    return { items, count };
  }

  async updateBookmark(
    id: number,
    { collectionId, ...fields }: BookmarkPatch & { tags?: string[] }
  ): Promise<RdBookmark> {
    const body =
      collectionId === undefined
        ? fields
        : { ...fields, collection: { $id: collectionId } };
    return (
      await this.request<{ item: RdBookmark }>("PUT", `/raindrop/${id}`, body)
    ).item;
  }

  private async request<T>(
    method: string,
    path: string,
    body?: object
  ): Promise<T> {
    if (!this.token) {
      throw new RaindropError(
        503,
        "Raindrop is not configured: missing RAINDROP_TOKEN"
      );
    }
    let response: Response;
    let data: { result?: boolean } | undefined;
    try {
      response = await this.fetchFn(`${BASE_URL}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) {
        data = (await response.json()) as { result?: boolean };
      }
    } catch (error) {
      console.error(`Raindrop ${method} ${path} failed`, error);
      throw new RaindropError(502, "Raindrop did not return a valid response");
    }
    if (response.status === 404) {
      throw new RaindropError(404, "Not found in Raindrop");
    }
    if (response.status === 429) {
      throw new RaindropError(429, "Raindrop rate limit exceeded, retry later");
    }
    if (!data?.result) {
      throw new RaindropError(
        502,
        `Raindrop rejected the request (status ${response.status})`
      );
    }
    return data as T;
  }
}
