import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { getEmbedding } from "./n8nEmbeddingProvider";

const vector = (length: number) => Array.from({ length }, () => 0.5);
const respondWith = (respond: () => Response | Promise<Response>) =>
  (async () => respond()) as typeof fetch;

beforeEach(() => {
  process.env.N8N_HOST = "https://n8n.test";
  process.env.N8N_WEBHOOK_EMBEDDING = "/webhook/embedding";
});

describe("getEmbedding", () => {
  test("posts the text to the webhook and returns the vector", async () => {
    let request: { url: string; init: RequestInit } | undefined;
    const fetchFn = (async (url: string, init: RequestInit) => {
      request = { url, init };
      return Response.json({ embedding: vector(1024) });
    }) as typeof fetch;

    assert.deepEqual(await getEmbedding("zażółć", fetchFn), vector(1024));
    assert.equal(request?.url, "https://n8n.test/webhook/embedding");
    assert.equal(request?.init.method, "POST");
    assert.deepEqual(JSON.parse(request?.init.body as string), { text: "zażółć" });
  });

  const failures: [string, () => Response | Promise<Response>, RegExp][] = [
    ["status 500", () => new Response("", { status: 500 }), /status 500/],
    ["timeout", () => Promise.reject(new DOMException("timed out", "TimeoutError")), /unavailable/],
    ["non-JSON body", () => new Response("<html>"), /unavailable/],
    ["missing embedding", () => Response.json({}), /expected 1024/],
    ["wrong dimension", () => Response.json({ embedding: vector(768) }), /expected 1024.*got 768/],
    ["non-numeric values", () => Response.json({ embedding: vector(1024).fill(null as any) }), /expected 1024/],
  ];
  for (const [name, respond, message] of failures) {
    test(`${name} gives 502`, async () => {
      await assert.rejects(getEmbedding("x", respondWith(respond)), {
        name: "RaindropError",
        statusCode: 502,
        message,
      });
    });
  }

  test("missing configuration gives 503 without a request", async () => {
    process.env.N8N_WEBHOOK_EMBEDDING = "";
    let requests = 0;
    const fetchFn = respondWith(() => {
      requests++;
      return Response.json({});
    });
    await assert.rejects(getEmbedding("x", fetchFn), {
      statusCode: 503,
      message: /N8N_WEBHOOK_EMBEDDING/,
    });
    assert.equal(requests, 0);
  });
});
