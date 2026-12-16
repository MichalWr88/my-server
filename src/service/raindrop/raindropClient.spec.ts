import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { RaindropClient } from "./raindropClient";

const TOKEN = "s3cret-token";

type Call = { url: string; method: string; headers: Headers; body: unknown };

const setup = (
  respond: (url: string) => Response | Promise<Response>,
  token: string | undefined = TOKEN
) => {
  const calls: Call[] = [];
  const fetchFn = (async (input: string, init: RequestInit = {}) => {
    calls.push({
      url: input,
      method: init.method ?? "GET",
      headers: new Headers(init.headers),
      body: init.body === undefined ? undefined : JSON.parse(init.body as string),
    });
    return respond(input);
  }) as typeof fetch;
  return { client: new RaindropClient(token, fetchFn), calls };
};

const BASE = "https://api.raindrop.io/rest/v1";
const ok = (body: object) => Response.json({ result: true, ...body });

describe("RaindropClient requests", () => {
  test("getCollections merges root and nested collections", async () => {
    const { client, calls } = setup((url) =>
      url.endsWith("/childrens")
        ? ok({ items: [{ _id: 2, title: "Child", count: 1, parent: { $id: 1 } }] })
        : ok({ items: [{ _id: 1, title: "Root", count: 3 }] })
    );
    assert.deepEqual((await client.getCollections()).map((c) => c._id), [1, 2]);
    assert.equal(calls[0].headers.get("authorization"), `Bearer ${TOKEN}`);
  });

  test("getCollection returns the item", async () => {
    const { client, calls } = setup(() => ok({ item: { _id: 3, title: "Dev", count: 0 } }));
    assert.equal((await client.getCollection(3)).title, "Dev");
    assert.equal(calls[0].url, `${BASE}/collection/3`);
  });

  test("createCollection sends the parent only when given", async () => {
    const { client, calls } = setup(() => ok({ item: { _id: 3, title: "Dev", count: 0 } }));
    await client.createCollection("Dev");
    await client.createCollection("Dev", 1);
    assert.equal(calls[0].method, "POST");
    assert.equal(calls[0].url, `${BASE}/collection`);
    assert.deepEqual(calls[0].body, { title: "Dev" });
    assert.deepEqual(calls[1].body, { title: "Dev", parent: { $id: 1 } });
  });

  test("updateCollection sends the new title", async () => {
    const { client, calls } = setup(() => ok({ item: { _id: 3, title: "Ops", count: 0 } }));
    await client.updateCollection(3, "Ops");
    assert.equal(calls[0].method, "PUT");
    assert.equal(calls[0].url, `${BASE}/collection/3`);
    assert.deepEqual(calls[0].body, { title: "Ops" });
  });

  test("deleteCollections sends only the given ids", async () => {
    const { client, calls } = setup(() => ok({}));
    await client.deleteCollections([1, 2]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "DELETE");
    assert.equal(calls[0].url, `${BASE}/collections`);
    assert.deepEqual(calls[0].body, { ids: [1, 2] });
  });

  test("getTags returns the items", async () => {
    const { client, calls } = setup(() => ok({ items: [{ _id: "api", count: 100 }] }));
    assert.deepEqual(await client.getTags(), [{ _id: "api", count: 100 }]);
    assert.equal(calls[0].url, `${BASE}/tags`);
  });

  test("renameTag replaces exactly one tag", async () => {
    const { client, calls } = setup(() => ok({}));
    await client.renameTag("old", "new");
    assert.equal(calls[0].method, "PUT");
    assert.equal(calls[0].url, `${BASE}/tags`);
    assert.deepEqual(calls[0].body, { tags: ["old"], replace: "new" });
  });

  test("getBookmarks encodes the search phrase", async () => {
    const { client, calls } = setup(() => ok({ items: [], count: 7 }));
    const result = await client.getBookmarks(0, { search: "c# & ąę", page: 2, perpage: 50 });
    assert.deepEqual(result, { items: [], count: 7 });
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, "/rest/v1/raindrops/0");
    assert.equal(url.searchParams.get("search"), "c# & ąę");
    assert.equal(url.searchParams.get("page"), "2");
    assert.equal(url.searchParams.get("perpage"), "50");
  });

  test("getBookmarks leaves out an empty search", async () => {
    const { client, calls } = setup(() => ok({ items: [], count: 0 }));
    await client.getBookmarks(5, { page: 0, perpage: 25 });
    assert.equal(new URL(calls[0].url).searchParams.has("search"), false);
  });

  test("updateBookmark translates collectionId to Raindrop's shape", async () => {
    const { client, calls } = setup(() => ok({ item: { _id: 5 } }));
    await client.updateBookmark(5, { collectionId: 7 });
    await client.updateBookmark(5, { title: "New", tags: ["a"] });
    assert.equal(calls[0].method, "PUT");
    assert.equal(calls[0].url, `${BASE}/raindrop/5`);
    assert.deepEqual(calls[0].body, { collection: { $id: 7 } });
    assert.deepEqual(calls[1].body, { title: "New", tags: ["a"] });
  });
});

describe("RaindropClient errors", () => {
  const cases: [string, () => Response | Promise<Response>, number][] = [
    ["404", () => new Response("", { status: 404 }), 404],
    ["429", () => new Response("", { status: 429 }), 429],
    ["401", () => new Response("", { status: 401 }), 502],
    ["500", () => new Response("", { status: 500 }), 502],
    ["network failure", () => Promise.reject(new TypeError("fetch failed")), 502],
    ["result:false with status 200", () => Response.json({ result: false }), 502],
    ["non-JSON body", () => new Response("<html>"), 502],
  ];
  for (const [name, respond, statusCode] of cases) {
    test(`${name} becomes ${statusCode}`, async () => {
      const { client } = setup(respond);
      await assert.rejects(client.getTags(), (e: any) => {
        assert.equal(e.name, "RaindropError");
        assert.equal(e.statusCode, statusCode);
        assert.doesNotMatch(e.message, new RegExp(TOKEN));
        return true;
      });
    });
  }

  test("a missing token gives 503 without calling Raindrop", async () => {
    const { client, calls } = setup(() => ok({ items: [] }), "");
    await assert.rejects(client.getTags(), { statusCode: 503, message: /RAINDROP_TOKEN/ });
    assert.equal(calls.length, 0);
  });
});
