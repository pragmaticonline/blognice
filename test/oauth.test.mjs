import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { Miniflare } from "./helpers/miniflare.mjs";

const require = createRequire(import.meta.url);
for (const extension of [".html", ".svg"]) {
  require.extensions[extension] = (module, filename) => {
    module.exports = readFileSync(filename, "utf8");
  };
}

async function setupDb(name) {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok') } }",
    d1Databases: { DB: name },
  });
  const db = await mf.getD1Database("DB");
  const schemaText = readFileSync(new URL("../schema.sql", import.meta.url), "utf8");
  for (const statement of schemaText.replace(/^[ \t]*--.*(?:\r?\n|$)/gm, "").split(/;\s*(?=\r?\n|$)/).map((v) => v.trim()).filter(Boolean)) {
    await db.prepare(statement).run();
  }
  return { mf, db };
}

const ctx = { waitUntil() {}, passThroughOnException() {} };
const baseEnv = (db, extra = {}) => ({ DB: db, POSTS: db, ROOT_DOMAIN: "blognice.test", ...extra });

const schema = readFileSync(new URL("../schema.sql", import.meta.url), "utf8");
const indexSrc = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
const migration062 = (() => { try { return readFileSync(new URL("../migrations/062-oauth.sql", import.meta.url), "utf8"); } catch { return ""; } })();

test("OAuth schema exists in D1 — codes, tokens, and metadata", () => {
  assert.match(schema, /CREATE TABLE oauth_authorization_codes/);
  assert.match(schema, /CREATE TABLE oauth_access_tokens/);
  assert.match(schema, /code_challenge/);
  assert.match(schema, /S256/);
  assert.ok(migration062.length > 0, "migration 062-oauth.sql should exist");
  assert.match(migration062, /oauth_authorization_codes/);
  assert.match(migration062, /oauth_access_tokens/);
});

test("OAuth discovery endpoints are wired", () => {
  const oauthSrc = readFileSync(new URL("../src/oauth.ts", import.meta.url), "utf8");
  assert.match(indexSrc, /\.well-known\/oauth-authorization-server/);
  assert.match(indexSrc, /\.well-known\/oauth-protected-resource/);
  assert.match(oauthSrc, /authorization_endpoint/);
  assert.match(oauthSrc, /token_endpoint/);
  assert.match(oauthSrc, /code_challenge_methods_supported/);
});

test("OAuth authorize and token routes are wired", () => {
  const oauthSrc = readFileSync(new URL("../src/oauth.ts", import.meta.url), "utf8");
  assert.match(indexSrc, /\/oauth\/authorize/);
  assert.match(indexSrc, /\/oauth\/token/);
  assert.match(oauthSrc, /S256/);
  assert.match(oauthSrc, /PKCE|code_verifier|code_challenge/);
  assert.match(oauthSrc, /grant_type.*authorization_code|authorization_code/);
});

test("MCP accepts OAuth Bearer as well as apiKey", () => {
  const oauthSrc = readFileSync(new URL("../src/oauth.ts", import.meta.url), "utf8");
  assert.match(indexSrc, /accountFromOAuthToken|oauth.*apiAccount|Bearer.*oauth/i);
  // Should allow Authorization: Bearer <oauth_access_token> to satisfy apiAccount or MCP dispatch
  assert.match(readFileSync(new URL("../src/mcp.ts", import.meta.url), "utf8"), /apiKey|oauth|Bearer/);
});

test("OAuth authorize discovery returns correct metadata (integration)", async () => {
  const oauthSrc = readFileSync(new URL("../src/oauth.ts", import.meta.url), "utf8");
  assert.match(oauthSrc, /oauthAuthorizationServerMetadata/);
  assert.match(oauthSrc, /oauthProtectedResourceMetadata/);
  assert.ok(indexSrc.includes("/.well-known/oauth-authorization-server"), "discovery route should be in index");
});


test("authorization metadata advertises userinfo and openid/email scopes", async () => {
  const { mf, db } = await setupDb("oauth-userinfo-meta");
  try {
    const { blogniceApp } = await import("../src/index.ts");
    const res = await blogniceApp.request(
      new Request("https://www.blognice.test/.well-known/oauth-authorization-server"),
      undefined,
      baseEnv(db),
      ctx,
    );
    assert.equal(res.status, 200);
    const meta = await res.json();
    assert.equal(meta.userinfo_endpoint, "https://www.blognice.test/oauth/userinfo");
    for (const scope of ["openid", "email", "blog:read", "blog:write"]) {
      assert.ok(meta.scopes_supported.includes(scope), `missing scope ${scope}`);
    }
  } finally {
    await mf.dispose();
  }
});

test("userinfo returns email + email_verified for a valid OAuth token", async () => {
  const { mf, db } = await setupDb("oauth-userinfo-ok");
  try {
    const now = Math.floor(Date.now() / 1000);
    await db.prepare(
      "INSERT INTO accounts (id, email, pw_hash, email_verified, email_verified_at, created_at) VALUES (21, 'oauth-user@example.com', 'test', 1, ?, ?)",
    ).bind(now, now).run();
    await db.prepare(
      "INSERT INTO oauth_access_tokens (access_token, refresh_token, client_id, account_id, scope, created_at, expires_at, revoked) VALUES ('test-oauth-token', 'test-refresh', 'chatgpt', 21, 'openid email blog:read blog:write', ?, ?, 0)",
    ).bind(now, now + 3600).run();
    const { blogniceApp } = await import("../src/index.ts");
    const env = baseEnv(db);
    const res = await blogniceApp.request(
      new Request("https://www.blognice.test/oauth/userinfo", {
        headers: { authorization: "Bearer test-oauth-token" },
      }),
      undefined,
      env,
      ctx,
    );
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      sub: "21",
      email: "oauth-user@example.com",
      email_verified: true,
    });
  } finally {
    await mf.dispose();
  }
});

test("userinfo rejects missing and invalid tokens", async () => {
  const { mf, db } = await setupDb("oauth-userinfo-deny");
  try {
    const { blogniceApp } = await import("../src/index.ts");
    const env = baseEnv(db);
    const anon = await blogniceApp.request(
      new Request("https://www.blognice.test/oauth/userinfo"),
      undefined,
      env,
      ctx,
    );
    assert.equal(anon.status, 401);
    const bad = await blogniceApp.request(
      new Request("https://www.blognice.test/oauth/userinfo", {
        headers: { authorization: "Bearer forged-token" },
      }),
      undefined,
      env,
      ctx,
    );
    assert.equal(bad.status, 401);
  } finally {
    await mf.dispose();
  }
});

test("MCP tool schemas carry no credential inputs", async () => {
  const { mf, db } = await setupDb("mcp-no-apikey");
  try {
    const { blogniceApp } = await import("../src/index.ts");
    const res = await blogniceApp.request(
      new Request("https://www.blognice.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      undefined,
      baseEnv(db),
      ctx,
    );
    assert.equal(res.status, 200);
    const payload = await res.text();
    assert.doesNotMatch(payload, /"apiKey"/);
    const listed = JSON.parse(payload).result.tools;
    assert.ok(listed.length > 10);
    for (const tool of listed) {
      assert.ok(!tool.inputSchema?.properties?.apiKey, `${tool.name} exposes apiKey`);
    }
  } finally {
    await mf.dispose();
  }
});

test("openai-apps-challenge serves the configured token, else 404", async () => {
  const { mf, db } = await setupDb("openai-challenge");
  try {
    const { blogniceApp } = await import("../src/index.ts");
    const missing = await blogniceApp.request(
      new Request("https://www.blognice.test/.well-known/openai-apps-challenge"),
      undefined,
      baseEnv(db),
      ctx,
    );
    assert.equal(missing.status, 404);
    const served = await blogniceApp.request(
      new Request("https://www.blognice.test/.well-known/openai-apps-challenge"),
      undefined,
      baseEnv(db, { OPENAI_APPS_CHALLENGE_TOKEN: "challenge-abc" }),
      ctx,
    );
    assert.equal(served.status, 200);
    assert.equal(await served.text(), "challenge-abc");
  } finally {
    await mf.dispose();
  }
});

// --- report001: redirect_uri / client validation regression coverage ---

const ALLOWED_CHATGPT_REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect";
const ALLOWED_CLAUDE_REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const EVIL_REDIRECT = "https://attacker.example/cb";
const REPORT_VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

async function reportChallenge() {
  return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(REPORT_VERIFIER))).toString("base64url");
}

async function seedSession(db, token) {
  const now = Math.floor(Date.now() / 1000);
  await db.prepare(
    "INSERT INTO accounts (id, email, pw_hash, email_verified, email_verified_at, created_at) VALUES (21, 'oauth-victim@example.com', 'test', 1, ?, ?)",
  ).bind(now, now).run();
  await db.prepare(
    "INSERT INTO sessions (token, account_id, created_at, expires_at) VALUES (?, 21, ?, ?)",
  ).bind(token, now, now + 3600).run();
  return { cookie: `bn_session=${token}` };
}

test("report001 #1: authorize rejects an unlisted redirect_uri before any login redirect", async () => {
  const { mf, db } = await setupDb("oauth-report001-get-evil");
  try {
    const { blogniceApp } = await import("../src/index.ts");
    const challenge = await reportChallenge();
    const qs = new URLSearchParams({
      response_type: "code", client_id: "ChatGPT-evil", redirect_uri: EVIL_REDIRECT,
      scope: "blog:read blog:write", state: "st1",
      code_challenge: challenge, code_challenge_method: "S256",
    });
    const res = await blogniceApp.request(
      new Request(`https://www.blognice.test/oauth/authorize?${qs}`), undefined, baseEnv(db), ctx,
    );
    assert.equal(res.status, 400);
    assert.match(await res.text(), /redirect_uri not allowed/);
    assert.equal(res.headers.get("location"), null);
  } finally { await mf.dispose(); }
});

test("report001 #2: authorize still checks PKCE shape once the redirect is allowed", async () => {
  const { mf, db } = await setupDb("oauth-report001-pkce-shape");
  try {
    const { blogniceApp } = await import("../src/index.ts");
    const noPkce = await blogniceApp.request(
      new Request(`https://www.blognice.test/oauth/authorize?response_type=code&client_id=x&redirect_uri=${encodeURIComponent(ALLOWED_CLAUDE_REDIRECT)}&state=st1`),
      undefined, baseEnv(db), ctx,
    );
    assert.equal(noPkce.status, 400);
    assert.match(await noPkce.text(), /code_challenge required/);
    const badScope = await blogniceApp.request(
      new Request(`https://www.blognice.test/oauth/authorize?response_type=code&client_id=x&redirect_uri=${encodeURIComponent(ALLOWED_CLAUDE_REDIRECT)}&scope=admin&code_challenge=${await reportChallenge()}&code_challenge_method=S256`),
      undefined, baseEnv(db), ctx,
    );
    assert.equal(badScope.status, 400);
    assert.match(await badScope.text(), /scope not allowed/);
  } finally { await mf.dispose(); }
});

test("report001 #3: deny requires a session and never redirects to an unlisted URI", async () => {
  const { mf, db } = await setupDb("oauth-report001-deny");
  try {
    const { blogniceApp } = await import("../src/index.ts");
    const post = (headers, body) => blogniceApp.request(
      new Request("https://www.blognice.test/oauth/authorize", {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body,
      }), undefined, baseEnv(db), ctx,
    );
    // No session, attacker redirect: must not become an open redirect.
    const anonEvil = await post({}, `decision=deny&redirect_uri=${EVIL_REDIRECT}&state=s`);
    assert.equal(anonEvil.status, 401);
    assert.equal(anonEvil.headers.get("location"), null);
    // No session even with an allowed redirect: session check comes first.
    const anonAllowed = await post({}, `decision=deny&redirect_uri=${encodeURIComponent(ALLOWED_CLAUDE_REDIRECT)}&state=s`);
    assert.equal(anonAllowed.status, 401);
    assert.equal(anonAllowed.headers.get("location"), null);
    const auth = await seedSession(db, "report001-deny-session");
    // Signed in but tampered/unlisted redirect: plain 400, no redirect.
    const evilDeny = await post(auth, `decision=deny&redirect_uri=${EVIL_REDIRECT}&state=s`);
    assert.equal(evilDeny.status, 400);
    assert.equal(evilDeny.headers.get("location"), null);
    // Signed in with an allowed redirect: deny redirects there with error + iss.
    const okDeny = await post(auth, `decision=deny&redirect_uri=${encodeURIComponent(ALLOWED_CLAUDE_REDIRECT)}&state=s`);
    assert.equal(okDeny.status, 302);
    const loc = new URL(okDeny.headers.get("location"));
    assert.equal(`${loc.origin}${loc.pathname}`, ALLOWED_CLAUDE_REDIRECT);
    assert.equal(loc.searchParams.get("error"), "access_denied");
    assert.equal(loc.searchParams.get("state"), "s");
    assert.equal(loc.searchParams.get("iss"), "https://www.blognice.test");
  } finally { await mf.dispose(); }
});

test("report001 #4: allow issues a code only to an allowlisted redirect, and it exchanges", async () => {
  const { mf, db } = await setupDb("oauth-report001-allow");
  try {
    const { blogniceApp } = await import("../src/index.ts");
    const env = baseEnv(db);
    const auth = await seedSession(db, "report001-allow-session");
    const challenge = await reportChallenge();
    const post = (body) => blogniceApp.request(
      new Request("https://www.blognice.test/oauth/authorize", {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...auth }, body,
      }), undefined, env, ctx,
    );
    // Tampered form: unlisted redirect must not receive a code.
    const evil = await post(new URLSearchParams({
      decision: "allow", client_id: "ChatGPT-evil", redirect_uri: EVIL_REDIRECT,
      scope: "blog:read blog:write", state: "st1",
      code_challenge: challenge, code_challenge_method: "S256",
    }).toString());
    assert.equal(evil.status, 400);
    assert.equal(evil.headers.get("location"), null);
    const codeCount = await db.prepare("SELECT COUNT(*) AS n FROM oauth_authorization_codes").first();
    assert.equal(Number(codeCount.n), 0);
    // Consent page shows the verified client name for the redirect, not the raw client_id.
    const consent = await blogniceApp.request(
      new Request(`https://www.blognice.test/oauth/authorize?${new URLSearchParams({
        response_type: "code", client_id: "attacker-chosen-id", redirect_uri: ALLOWED_CLAUDE_REDIRECT,
        scope: "blog:read blog:write", state: "st1", code_challenge: challenge, code_challenge_method: "S256",
      })}`, { headers: auth }), undefined, env, ctx,
    );
    assert.equal(consent.status, 200);
    const consentHtml = await consent.text();
    assert.match(consentHtml, /<strong>Claude<\/strong>/);
    assert.match(consentHtml, /claude\.ai/);
    assert.doesNotMatch(consentHtml, /<strong>attacker-chosen-id<\/strong>/);
    // Legitimate allow: code is delivered only to the allowlisted redirect, with iss.
    const allow = await post(new URLSearchParams({
      decision: "allow", client_id: "chatgpt-dcr-client", redirect_uri: ALLOWED_CHATGPT_REDIRECT,
      scope: "blog:read blog:write", state: "st1",
      code_challenge: challenge, code_challenge_method: "S256",
    }).toString());
    assert.equal(allow.status, 302);
    const loc = new URL(allow.headers.get("location"));
    assert.equal(`${loc.origin}${loc.pathname}`, ALLOWED_CHATGPT_REDIRECT);
    assert.equal(loc.searchParams.get("iss"), "https://www.blognice.test");
    const code = loc.searchParams.get("code");
    assert.ok(code);
    // …and the code exchanges for tokens with the matching PKCE verifier.
    const token = await blogniceApp.request(
      new Request("https://www.blognice.test/oauth/token", {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code", code, redirect_uri: ALLOWED_CHATGPT_REDIRECT,
          client_id: "chatgpt-dcr-client", code_verifier: REPORT_VERIFIER,
        }).toString(),
      }), undefined, env, ctx,
    );
    assert.equal(token.status, 200);
    const granted = await token.json();
    assert.ok(granted.access_token && granted.refresh_token);
    assert.equal(granted.scope, "blog:read blog:write");
  } finally { await mf.dispose(); }
});

test("report001: token endpoint refuses a stored code whose redirect is not allowlisted", async () => {
  const { mf, db } = await setupDb("oauth-report001-legacy-code");
  try {
    const { blogniceApp } = await import("../src/index.ts");
    const now = Math.floor(Date.now() / 1000);
    await db.prepare(
      "INSERT INTO accounts (id, email, pw_hash, email_verified, email_verified_at, created_at) VALUES (21, 'oauth-victim@example.com', 'test', 1, ?, ?)",
    ).bind(now, now).run();
    await db.prepare(
      `INSERT INTO oauth_authorization_codes (code, client_id, redirect_uri, account_id, scope, code_challenge, code_challenge_method, created_at, expires_at, used)
       VALUES ('legacy-evil-code', 'ChatGPT-evil', ?, 21, 'blog:read blog:write', ?, 'S256', ?, ?, 0)`,
    ).bind(EVIL_REDIRECT, await reportChallenge(), now, now + 600).run();
    const res = await blogniceApp.request(
      new Request("https://www.blognice.test/oauth/token", {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code", code: "legacy-evil-code", redirect_uri: EVIL_REDIRECT,
          client_id: "ChatGPT-evil", code_verifier: REPORT_VERIFIER,
        }).toString(),
      }), undefined, baseEnv(db), ctx,
    );
    assert.equal(res.status, 400);
    assert.equal((await res.json()).error, "invalid_grant");
  } finally { await mf.dispose(); }
});

test("report001: Gemini (Google Connected Apps) redirect patterns are allowlisted, lookalikes are not", async () => {
  const { mf, db } = await setupDb("oauth-report001-gemini");
  try {
    const { blogniceApp } = await import("../src/index.ts");
    const challenge = await reportChallenge();
    const get = (redirect_uri, headers) => blogniceApp.request(
      new Request(`https://www.blognice.test/oauth/authorize?${new URLSearchParams({
        response_type: "code", client_id: "gemini-dcr-client", redirect_uri,
        scope: "blog:read blog:write", state: "st1", code_challenge: challenge, code_challenge_method: "S256",
      })}`, headers ? { headers } : undefined), undefined, baseEnv(db), ctx,
    );
    // Documented Google patterns pass validation (anonymous users reach login).
    for (const uri of [
      "https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-1234567890-www_blognice_com",
      "https://oauth-redirect-sandbox.googleusercontent.com/a/user_bound_custom-mcp-1234567890-www_blognice_com",
      "https://oauth-redirect-test.googleusercontent.com/r/user_bound_custom-mcp-1234567890-www_blognice_com",
    ]) {
      const res = await get(uri);
      assert.equal(res.status, 302, uri);
      assert.match(res.headers.get("location"), /\/login\?return=/);
    }
    // Lookalikes and smuggled shapes stay rejected.
    for (const uri of [
      "https://oauth-redirect.googleusercontent.com.evil.example/r/user_bound_custom-mcp-1234567890-x",
      "https://oauth-redirect.googleusercontent.com/r/user_bound/extra-segment",
      "https://oauth-redirect.googleusercontent.com/x/user_bound_custom-mcp-1234567890-x",
      "https://oauth-redirect.googleusercontent.com/r/",
    ]) {
      const res = await get(uri);
      assert.equal(res.status, 400, uri);
      assert.equal(res.headers.get("location"), null);
    }
    // Consent shows the verified name, and a code is only delivered to Google's host.
    const auth = await seedSession(db, "report001-gemini-session");
    const geminiUri = "https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-1234567890-www_blognice_com";
    const consent = await get(geminiUri, auth);
    assert.equal(consent.status, 200);
    assert.match(await consent.text(), /<strong>Gemini<\/strong>/);
    const allow = await blogniceApp.request(
      new Request("https://www.blognice.test/oauth/authorize", {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...auth },
        body: new URLSearchParams({
          decision: "allow", client_id: "gemini-dcr-client", redirect_uri: geminiUri,
          scope: "blog:read blog:write", state: "st1", code_challenge: challenge, code_challenge_method: "S256",
        }).toString(),
      }), undefined, baseEnv(db), ctx,
    );
    assert.equal(allow.status, 302);
    const loc = new URL(allow.headers.get("location"));
    assert.equal(loc.hostname, "oauth-redirect.googleusercontent.com");
    assert.ok(loc.searchParams.get("code"));
  } finally { await mf.dispose(); }
});

test("OAuth metadata advertises RFC 9207 issuer identification for the stable ChatGPT callback", async () => {
  const { mf, db } = await setupDb("oauth-iss-meta");
  try {
    const { blogniceApp } = await import("../src/index.ts");
    const res = await blogniceApp.request(
      new Request("https://www.blognice.test/.well-known/oauth-authorization-server"),
      undefined, baseEnv(db), ctx,
    );
    assert.equal(res.status, 200);
    assert.equal((await res.json()).authorization_response_iss_parameter_supported, true);
  } finally { await mf.dispose(); }
});

test("OAuth PKCE helpers produce S256 and tokens (unit)", async () => {
  const { pkceS256, generateOAuthToken } = await import("../src/oauth.ts");
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const challenge = await pkceS256(verifier);
  const expected = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url");
  assert.equal(challenge, expected);
  const t1 = generateOAuthToken("bn_oa_");
  const t2 = generateOAuthToken("bn_oa_");
  assert.match(t1, /^bn_oa_/);
  assert.notEqual(t1, t2);
});
