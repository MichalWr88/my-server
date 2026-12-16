import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import fjwt from "@fastify/jwt";
import fastify, { FastifyInstance, InjectOptions } from "fastify";
import {
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import {
  RaindropClient,
  RdCollection,
  RdTag,
} from "../../service/raindrop/raindropClient";
import { RaindropError } from "../../service/raindrop/raindropErrors";
import { RaindropService } from "../../service/raindrop/raindropService";
import { RaindropStore } from "../../service/raindrop/raindropStore";
import { raindropRoutes } from "./raindropRoutes";

type Call = [method: string, ...args: unknown[]];

let app: FastifyInstance;
let calls: Call[];
let rdCollections: RdCollection[];
let rdTags: RdTag[];
let collections: Map<number, { name: string; description: string | null }>;
let tags: Map<string, string | null>;
let failWith: Error | undefined;

const called = (method: string) => calls.filter(([name]) => name === method);

const fakeClient = {
  async getCollections() {
    if (failWith) throw failWith;
    return rdCollections;
  },
  async getCollection(id: number) {
    const found = rdCollections.find((c) => c._id === id);
    if (!found) throw new RaindropError(404, "Not found in Raindrop");
    return found;
  },
  async createCollection(title: string, parentId?: number) {
    calls.push(["client.createCollection", title, parentId]);
    return {
      _id: 99,
      title,
      count: 0,
      ...(parentId !== undefined && { parent: { $id: parentId } }),
    };
  },
  async updateCollection(id: number, title: string) {
    calls.push(["client.updateCollection", id, title]);
    return { ...(await fakeClient.getCollection(id)), title };
  },
  async deleteCollections(ids: number[]) {
    calls.push(["client.deleteCollections", ids]);
  },
  async getTags() {
    return rdTags;
  },
  async renameTag(from: string, to: string) {
    calls.push(["client.renameTag", from, to]);
  },
};

const fakeStore: RaindropStore = {
  async listCollections() {
    return [...collections].map(([id, c]) => ({ id, ...c }));
  },
  async saveCollection(id, name, description) {
    const saved =
      description === undefined
        ? (collections.get(id)?.description ?? null)
        : description;
    collections.set(id, { name, description: saved });
    return saved;
  },
  async deleteCollections(ids) {
    calls.push(["store.deleteCollections", ids]);
    ids.forEach((id) => collections.delete(id));
  },
  async listTags() {
    return [...tags].map(([name, description]) => ({ name, description }));
  },
  async saveTag(name, description) {
    const saved = description === undefined ? (tags.get(name) ?? null) : description;
    tags.set(name, saved);
    return saved;
  },
  async renameTag(from, to) {
    if (!tags.has(from)) return;
    tags.set(to, tags.get(from)!);
    tags.delete(from);
  },
  async updateBookmark(id, patch) {
    calls.push(["store.updateBookmark", id, patch]);
  },
  async semanticSearch(embedding, limit, collectionId) {
    calls.push(["store.semanticSearch", embedding, limit, collectionId]);
    return [];
  },
};

const send = async (
  method: InjectOptions["method"],
  url: string,
  payload?: object
) => {
  const response = await app.inject({
    method,
    url: `/api/raindrop${url}`,
    payload,
    headers: {
      authorization: `Bearer ${app.jwt.sign({ id: "1", email: "a@b.c", name: "A" })}`,
    },
  });
  return { status: response.statusCode, body: response.json() };
};

beforeEach(async () => {
  calls = [];
  failWith = undefined;
  rdCollections = [
    { _id: 1, title: "Root", count: 3 },
    { _id: 2, title: "Child", count: 1, parent: { $id: 1 } },
    { _id: 3, title: "Dev", count: 5 },
  ];
  rdTags = [
    { _id: "api", count: 100 },
    { _id: "ci/cd", count: 2 },
  ];
  collections = new Map([[1, { name: "Root", description: "opis" }]]);
  tags = new Map<string, string | null>([
    ["api", "opis api"],
    ["local", null],
  ]);

  app = fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.register(fjwt, { secret: "test" });
  app.decorate("authenticate", async (req: any, reply: any) => {
    try {
      await req.jwtVerify();
    } catch (err) {
      reply.send(err);
    }
  });
  app.register(raindropRoutes, {
    prefix: "api/raindrop",
    service: new RaindropService(
      fakeClient as unknown as RaindropClient,
      fakeStore,
      async () => [1, 2, 3]
    ),
  });
  await app.ready();
});

afterEach(() => app.close());

describe("raindrop routes", () => {
  test("every route rejects a request without a token", async () => {
    const routes: [InjectOptions["method"], string, object?][] = [
      ["GET", "/collections"],
      ["POST", "/collections", { name: "X" }],
      ["PATCH", "/collections/3", { name: "X" }],
      ["DELETE", "/collections", { ids: [3] }],
      ["GET", "/tags"],
      ["POST", "/tags", { name: "X" }],
      ["PATCH", "/tags/api", { name: "X" }],
    ];
    for (const [method, url, payload] of routes) {
      const response = await app.inject({ method, url: `/api/raindrop${url}`, payload });
      assert.equal(response.statusCode, 401, `${method} ${url}`);
    }
    assert.deepEqual(calls, []);
  });

  test("a Raindrop error keeps its status and message", async () => {
    failWith = new RaindropError(429, "Raindrop rate limit exceeded, retry later");
    assert.deepEqual(await send("GET", "/collections"), {
      status: 429,
      body: { message: "Raindrop rate limit exceeded, retry later" },
    });
  });

  test("an unexpected error does not leak its message", async () => {
    failWith = new Error("password=hunter2");
    assert.deepEqual(await send("GET", "/collections"), {
      status: 500,
      body: { message: "Internal server error" },
    });
  });
});

describe("collections", () => {
  test("GET merges Raindrop data with stored descriptions", async () => {
    const { status, body } = await send("GET", "/collections");
    assert.equal(status, 200);
    assert.deepEqual(body, [
      { id: 1, name: "Root", description: "opis", count: 3, parentId: null },
      { id: 2, name: "Child", description: null, count: 1, parentId: 1 },
      { id: 3, name: "Dev", description: null, count: 5, parentId: null },
    ]);
  });

  test("POST creates the collection in Raindrop and stores the description", async () => {
    const { status, body } = await send("POST", "/collections", {
      name: " New ",
      description: "opis",
      parentId: 1,
    });
    assert.equal(status, 201);
    assert.deepEqual(body, { id: 99, name: "New", description: "opis", count: 0, parentId: 1 });
    assert.deepEqual(called("client.createCollection"), [["client.createCollection", "New", 1]]);
    assert.deepEqual(collections.get(99), { name: "New", description: "opis" });
  });

  test("POST rejects a blank name", async () => {
    assert.equal((await send("POST", "/collections", { name: "  " })).status, 400);
    assert.deepEqual(calls, []);
  });

  test("PATCH with a name keeps the stored description", async () => {
    const { status, body } = await send("PATCH", "/collections/1", { name: "Renamed" });
    assert.equal(status, 200);
    assert.deepEqual(body, { id: 1, name: "Renamed", description: "opis", count: 3, parentId: null });
    assert.deepEqual(called("client.updateCollection"), [["client.updateCollection", 1, "Renamed"]]);
  });

  test("PATCH with only a description does not write to Raindrop", async () => {
    const { status, body } = await send("PATCH", "/collections/3", { description: "nowy" });
    assert.equal(status, 200);
    assert.equal(body.description, "nowy");
    assert.deepEqual(called("client.updateCollection"), []);
    assert.deepEqual(collections.get(3), { name: "Dev", description: "nowy" });
  });

  test("PATCH rejects an empty body, system ids and unknown ids", async () => {
    assert.equal((await send("PATCH", "/collections/3", {})).status, 400);
    for (const id of [0, -1, -99]) {
      assert.equal((await send("PATCH", `/collections/${id}`, { name: "X" })).status, 400);
    }
    assert.equal((await send("PATCH", "/collections/777", { description: "X" })).status, 404);
    assert.deepEqual(calls, []);
  });

  test("DELETE removes the listed collections once each", async () => {
    assert.deepEqual(await send("DELETE", "/collections", { ids: [1, 2, 2] }), {
      status: 200,
      body: { deleted: [1, 2] },
    });
    assert.deepEqual(calls, [
      ["client.deleteCollections", [1, 2]],
      ["store.deleteCollections", [1, 2]],
    ]);
  });

  test("DELETE refuses when nested collections at any depth are not listed", async () => {
    rdCollections.push({ _id: 4, title: "Grandchild", count: 0, parent: { $id: 2 } });
    const { status, body } = await send("DELETE", "/collections", { ids: [1] });
    assert.equal(status, 409);
    assert.deepEqual(body.details, { missingChildren: [2, 4] });
    assert.deepEqual(calls, []);
  });

  test("DELETE refuses empty lists, system ids and unknown ids", async () => {
    for (const ids of [[], [0], [-1], [-99], [3, -99]]) {
      assert.equal((await send("DELETE", "/collections", { ids })).status, 400, `${ids}`);
    }
    const { status, body } = await send("DELETE", "/collections", { ids: [3, 777] });
    assert.equal(status, 404);
    assert.deepEqual(body.details, { unknownIds: [777] });
    assert.deepEqual(calls, []);
  });
});

describe("tags", () => {
  test("GET lists Raindrop tags and tags stored only locally", async () => {
    const { status, body } = await send("GET", "/tags");
    assert.equal(status, 200);
    assert.deepEqual(body, [
      { name: "api", count: 100, description: "opis api" },
      { name: "ci/cd", count: 2, description: null },
      { name: "local", count: 0, description: null },
    ]);
  });

  test("POST stores a new tag", async () => {
    assert.deepEqual(await send("POST", "/tags", { name: "ai", description: "opis" }), {
      status: 201,
      body: { name: "ai", count: 0, description: "opis" },
    });
    assert.equal(tags.get("ai"), "opis");
  });

  test("POST refuses a tag that exists in Raindrop or locally", async () => {
    assert.equal((await send("POST", "/tags", { name: "ci/cd" })).status, 409);
    assert.equal((await send("POST", "/tags", { name: "local" })).status, 409);
  });

  test("PATCH renames a tag whose name contains a slash", async () => {
    assert.deepEqual(
      await send("PATCH", "/tags/ci%2Fcd", { name: "devops", description: "opis" }),
      { status: 200, body: { name: "devops", count: 2, description: "opis" } }
    );
    assert.deepEqual(called("client.renameTag"), [["client.renameTag", "ci/cd", "devops"]]);
  });

  test("PATCH with a new name keeps the description", async () => {
    const { body } = await send("PATCH", "/tags/api", { name: "rest" });
    assert.deepEqual(body, { name: "rest", count: 100, description: "opis api" });
    assert.equal(tags.has("api"), false);
  });

  test("PATCH with only a description does not write to Raindrop", async () => {
    const { body } = await send("PATCH", "/tags/ci%2Fcd", { description: "opis" });
    assert.deepEqual(body, { name: "ci/cd", count: 2, description: "opis" });
    assert.deepEqual(calls, []);
  });

  test("PATCH does not call Raindrop for a tag stored only locally", async () => {
    const { status, body } = await send("PATCH", "/tags/local", { name: "local2" });
    assert.equal(status, 200);
    assert.deepEqual(body, { name: "local2", count: 0, description: null });
    assert.deepEqual(calls, []);
  });

  test("PATCH refuses to merge into an existing tag", async () => {
    assert.equal((await send("PATCH", "/tags/api", { name: "ci/cd" })).status, 409);
    assert.equal((await send("PATCH", "/tags/api", { name: "local" })).status, 409);
    assert.deepEqual(calls, []);
    assert.equal(tags.get("api"), "opis api");
  });

  test("PATCH rejects an unknown tag and an empty body", async () => {
    assert.equal((await send("PATCH", "/tags/nope", { name: "x" })).status, 404);
    assert.equal((await send("PATCH", "/tags/api", {})).status, 400);
  });
});
