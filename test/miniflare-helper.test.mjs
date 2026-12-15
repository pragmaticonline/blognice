import assert from "node:assert/strict";
import test from "node:test";
import { Miniflare } from "./helpers/miniflare.mjs";

// Pins the Miniflare 5 migration: the suite writes v4-shaped options and the
// helper in test/helpers/miniflare.mjs converts them to the v5 shape.
test("helper converts v4 options: fetch, D1, R2, bindings, nodejs_compat", async () => {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok') } }",
    compatibilityFlags: ["nodejs_compat"],
    bindings: { HELPER_GREETING: "hello" },
    d1Databases: { DB: "helper-db", POSTS: "helper-posts" },
    r2Buckets: ["MEDIA"],
    queueProducers: { PUSH_QUEUE: { queueName: "helper-push" } },
  });
  try {
    const res = await mf.dispatchFetch("http://localhost/");
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "ok");

    const db = await mf.getD1Database("DB");
    assert.deepEqual(await db.prepare("SELECT 1 AS one").first(), { one: 1 });
    const posts = await mf.getD1Database("POSTS");
    assert.deepEqual(await posts.prepare("SELECT 2 AS two").first(), { two: 2 });

    const media = await mf.getR2Bucket("MEDIA");
    await media.put("greeting.txt", "hello");
    assert.equal(await (await media.get("greeting.txt")).text(), "hello");

    const bindings = await mf.getBindings();
    assert.equal(bindings.HELPER_GREETING, "hello");
  } finally {
    await mf.dispose();
  }
});

test("helper converts array-form database and bucket bindings", async () => {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok') } }",
    d1Databases: ["DB", "POSTS"],
    r2Buckets: ["MEDIA"],
  });
  try {
    const db = await mf.getD1Database("POSTS");
    assert.deepEqual(await db.prepare("SELECT 3 AS three").first(), { three: 3 });
    const media = await mf.getR2Bucket("MEDIA");
    await media.put("a.txt", "a");
    assert.equal(await (await media.get("a.txt")).text(), "a");
  } finally {
    await mf.dispose();
  }
});
