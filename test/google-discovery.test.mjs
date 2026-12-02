import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  normalizeGoogleSiteVerification,
  googleVerificationMeta,
  favoritesButtonHtml,
} from "../src/google-discovery.ts";

const TOKEN = "a1B2-c3D4_e5F6a1B2c3D4e5F6a1B2c3D4e5F6a1B2c";

test("verification accepts a bare token or a pasted meta tag, rejects junk", () => {
  assert.deepEqual(normalizeGoogleSiteVerification(TOKEN), { token: TOKEN, error: null });
  assert.deepEqual(normalizeGoogleSiteVerification(`  ${TOKEN}  `), { token: TOKEN, error: null });
  assert.deepEqual(
    normalizeGoogleSiteVerification(`<meta name="google-site-verification" content="${TOKEN}" />`),
    { token: TOKEN, error: null },
  );
  assert.deepEqual(normalizeGoogleSiteVerification(""), { token: "", error: null });
  assert.deepEqual(normalizeGoogleSiteVerification(null), { token: "", error: null });
  for (const bad of ["short", "has spaces in it token token token", "<script>alert(1)</script>aaaaaaaaaaaaaaaa", `${TOKEN} extra`, "a".repeat(200)]) {
    const r = normalizeGoogleSiteVerification(bad);
    assert.equal(r.token, "", bad);
    assert.ok(r.error, bad);
  }
});

test("verification meta renders only for a stored token and is escaped", () => {
  assert.equal(googleVerificationMeta(""), "");
  assert.equal(googleVerificationMeta(TOKEN), `<meta name="google-site-verification" content="${TOKEN}">`);
});

test("favorites button renders Google's embed only when enabled", () => {
  const html = favoritesButtonHtml(true);
  assert.match(html, /google-add-preferred-source-btn/);
  assert.match(html, /https:\/\/news\.google\.com\/swg\/js\/v1\/publisher\.js/);
  assert.equal(favoritesButtonHtml(false), "");
  assert.equal(favoritesButtonHtml(undefined), "");
});

test("wiring: settings, API, head meta, subscribe box, schema and migration", () => {
  const admin = fs.readFileSync("src/admin.ts", "utf8");
  assert.match(admin, /name="favorites_enabled"/);
  assert.match(admin, /name="google_site_verification"/);
  assert.match(admin, /Search Console/);
  const index = fs.readFileSync("src/index.ts", "utf8");
  assert.match(index, /favorites_enabled/);
  assert.match(index, /google_site_verification/);
  assert.match(index, /normalizeGoogleSiteVerification/);
  assert.match(index, /ADD COLUMN favorites_enabled/);
  assert.match(index, /ADD COLUMN google_site_verification/);
  const render = fs.readFileSync("src/render.ts", "utf8");
  assert.match(render, /googleVerificationMeta/);
  assert.match(render, /favoritesButtonHtml/);
  const schema = fs.readFileSync("schema.sql", "utf8");
  assert.match(schema, /favorites_enabled INTEGER NOT NULL DEFAULT 0/);
  assert.match(schema, /google_site_verification TEXT NOT NULL DEFAULT ''/);
  const mig = fs.readFileSync("migrations/095-google-discovery.sql", "utf8");
  assert.match(mig, /favorites_enabled/);
  assert.match(mig, /google_site_verification/);
});
