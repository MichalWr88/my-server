import assert from "node:assert/strict";
import { test } from "node:test";

// Set before loading the module, so a developer's own .env is never used here.
Object.assign(process.env, {
  RAINDROP_DB_HOST: "127.0.0.1",
  RAINDROP_DB_PORT: "1",
  RAINDROP_DB_USERNAME: "u",
  RAINDROP_DB_PASSWORD: "s3cret",
  RAINDROP_DB_DATABASE: "d",
});
const { getRaindropDataSource } =
  require("./raindrop-data-source") as typeof import("./raindrop-data-source");

test("an unreachable database gives 503 on every attempt and does not leak the password", async () => {
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(getRaindropDataSource(), (e: any) => {
      assert.equal(e.statusCode, 503);
      assert.doesNotMatch(e.message, /s3cret/);
      return true;
    });
  }
});

test("missing configuration gives 503 and names the variable", async () => {
  process.env.RAINDROP_DB_PASSWORD = "";
  await assert.rejects(getRaindropDataSource(), {
    statusCode: 503,
    message: /RAINDROP_DB_PASSWORD/,
  });
});
