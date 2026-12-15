import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { Miniflare } from "./helpers/miniflare.mjs";
import { turnstileEnabled, turnstileApplies, verifyTurnstileToken } from "../src/turnstile.ts";
import { shouldPauseSubscribeSends, isSubscribePaused, SUBSCRIBE_PAUSE_MIN_BOUNCES } from "../src/subscribe-abuse-pause.ts";

const env = { TURNSTILE_SITE_KEY: "site-key", TURNSTILE_SECRET_KEY: "secret-key" };

test("turnstile is enabled only when both keys are configured", () => {
  assert.equal(turnstileEnabled(env), true);
  assert.equal(turnstileEnabled({ TURNSTILE_SITE_KEY: "site-key" }), false);
  assert.equal(turnstileEnabled({ TURNSTILE_SECRET_KEY: "secret-key" }), false);
  assert.equal(turnstileEnabled({}), false);
});

test("turnstile applies on the root domain and its subdomains, not custom domains", () => {
  assert.equal(turnstileApplies(env, "blognice.com", "blognice.com"), true);
  assert.equal(turnstileApplies(env, "someblog.blognice.com", "blognice.com"), true);
  assert.equal(turnstileApplies(env, "www.blognice.com:443", "blognice.com"), true);
  assert.equal(turnstileApplies(env, "blog.example.com", "blognice.com"), false);
  assert.equal(turnstileApplies(env, "notblognice.com", "blognice.com"), false);
  assert.equal(turnstileApplies({}, "someblog.blognice.com", "blognice.com"), false);
});

function siteverify(payload, ok = true) {
  return async (url, init) => {
    assert.match(String(url), /challenges\.cloudflare\.com\/turnstile\/v0\/siteverify/);
    assert.match(String(init?.body || ""), /secret=secret-key/);
    return { ok, json: async () => payload };
  };
}

test("verify accepts only an explicit success, with the client token and IP", async () => {
  assert.equal(await verifyTurnstileToken(env, "tok", "203.0.113.9", siteverify({ success: true })), true);
  assert.equal(await verifyTurnstileToken(env, "tok", "203.0.113.9", siteverify({ success: false })), false);
  assert.equal(await verifyTurnstileToken(env, "", "203.0.113.9", siteverify({ success: true })), false);
  assert.equal(await verifyTurnstileToken(env, "tok", "203.0.113.9", siteverify({}, false)), false);
  const down = async () => { throw new Error("network down"); };
  assert.equal(await verifyTurnstileToken(env, "tok", "203.0.113.9", down), false);
  // Disabled configuration never calls out and never blocks.
  assert.equal(await verifyTurnstileToken({}, "tok", "203.0.113.9", down), true);
});

test("subscribe form renders the widget only when a site key is threaded in", () => {
  const render = fs.readFileSync("src/render.ts", "utf8");
  assert.match(render, /cf-turnstile/);
  assert.match(render, /data-sitekey/);
  assert.match(render, /challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/);
  assert.match(render, /cf-turnstile-response/);
  const index = fs.readFileSync("src/index.ts", "utf8");
  assert.match(index, /TURNSTILE_SITE_KEY/);
  assert.match(index, /verifyTurnstileToken\(c\.env/);
});

test("bounce pause trips on volume plus bounce share, not on noise", () => {
  // List-washing signature: many bounces, no confirms.
  assert.equal(shouldPauseSubscribeSends({ bounces: 80, confirmed: 0 }), true);
  assert.equal(shouldPauseSubscribeSends({ bounces: SUBSCRIBE_PAUSE_MIN_BOUNCES, confirmed: 0 }), true);
  // Below the floor: a handful of typos must not pause a blog.
  assert.equal(shouldPauseSubscribeSends({ bounces: SUBSCRIBE_PAUSE_MIN_BOUNCES - 1, confirmed: 0 }), false);
  // Healthy blog: bounces are a small share of real confirms.
  assert.equal(shouldPauseSubscribeSends({ bounces: 40, confirmed: 400 }), false);
  // Mixed: bounce share at/over the threshold pauses even with some confirms.
  assert.equal(shouldPauseSubscribeSends({ bounces: 30, confirmed: 20 }), true);
});

test("isSubscribePaused reads tenant bounces and confirmations from D1", async () => {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok') } }",
    d1Databases: { DB: "subscribe-abuse-pause" },
  });
  try {
    const db = await mf.getD1Database("DB");
    await db.exec(
      "CREATE TABLE email_suppressions (email TEXT, tenant_id INTEGER, reason TEXT, created_at INTEGER); CREATE TABLE subscribers (tenant_id INTEGER, email TEXT, confirmed_at INTEGER);",
    );
    const now = Math.floor(Date.now() / 1000);
    for (let i = 0; i < SUBSCRIBE_PAUSE_MIN_BOUNCES; i++) {
      await db.prepare("INSERT INTO email_suppressions VALUES (?, 7, 'email_bounced', ?)").bind(`bad${i}@gmail.com`, now - 60).run();
    }
    // Bounces belonging to another blog must not pause this one.
    assert.equal(await isSubscribePaused(db, 8, now), false);
    assert.equal(await isSubscribePaused(db, 7, now), true);
    // Old bounces outside the 7-day window no longer pause the blog.
    await db.prepare("UPDATE email_suppressions SET created_at = ?").bind(now - 8 * 86400).run();
    assert.equal(await isSubscribePaused(db, 7, now), false);
  } finally {
    await mf.dispose();
  }
});

test("POST /subscribe enforces turnstile (when configured) and the bounce pause silently", () => {
  const source = fs.readFileSync("src/index.ts", "utf8");
  const start = source.indexOf('app.post("/subscribe"');
  const block = source.slice(start, start + 7500);
  assert.match(block, /verifyTurnstileToken/);
  assert.ok(block.indexOf("verifyTurnstileToken") < block.indexOf("requestSubscriberConfirmation"));
  assert.match(block, /isSubscribePaused/);
  const pauseAt = block.indexOf("isSubscribePaused");
  assert.match(block.slice(pauseAt, pauseAt + 300), /return ok\(\)/);
  // Confirmation mail must carry the tenant tag so bounce webhooks can
  // attribute bounces (the pause signal) to this blog.
  assert.match(block, /tag: String\(tenant\.id\)/);
});
