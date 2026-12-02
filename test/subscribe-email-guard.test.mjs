import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  isDisposableEmailDomain,
  isStrictlyValidEmail,
  checkSubscribeEmailDeliverability,
} from "../src/subscribe-email-guard.ts";

test("strict syntax rejects shapes the old loose regex accepted", () => {
  for (const bad of [
    "a@b.c",                 // one-char TLD
    "a..b@example.com",      // consecutive dots in local part
    ".a@example.com",
    "a.@example.com",
    "a@example..com",
    "a@-example.com",
    "a@example-.com",
    "a@exam ple.com",
    "a@example.com.",
    "a@@example.com",
    "a@example",
    `${"a".repeat(65)}@example.com`, // local part over 64 chars
    `a@${"a".repeat(64)}.com`,        // label over 63 chars
    "",
    "not-an-email",
  ]) {
    assert.equal(isStrictlyValidEmail(bad), false, bad);
  }
  for (const good of [
    "reader@example.com",
    "first.last+tag@mail.example.co.uk",
    "a@b.co",
    "reader@xn--nxasmq6b.example",
  ]) {
    assert.equal(isStrictlyValidEmail(good), true, good);
  }
});

test("disposable domains are flagged, ordinary providers are not", () => {
  for (const domain of ["mailinator.com", "guerrillamail.com", "10minutemail.com", "yopmail.com", "temp-mail.org", "sub.mailinator.com"]) {
    assert.equal(isDisposableEmailDomain(domain), true, domain);
  }
  for (const domain of ["gmail.com", "outlook.com", "example.com", "company.co.th"]) {
    assert.equal(isDisposableEmailDomain(domain), false, domain);
  }
});

function dohFetch(answers) {
  // answers: { MX: [...], A: [...] } DNS JSON payloads per type
  return async (url) => {
    const type = new URL(url).searchParams.get("type");
    const answer = answers[type] || [];
    return {
      ok: true,
      json: async () => (answer.length ? { Status: 0, Answer: answer } : { Status: 0 }),
    };
  };
}

test("deliverability: MX present is deliverable, NXDOMAIN / no MX+A is not", async () => {
  assert.equal(
    await checkSubscribeEmailDeliverability("person@has-mx.example", { fetchFn: dohFetch({ MX: [{ data: "10 mail.has-mx.example" }] }), cache: new Map() }),
    "deliverable",
  );
  // Implicit MX: no MX record but the domain itself resolves (A record).
  assert.equal(
    await checkSubscribeEmailDeliverability("person@a-only.example", { fetchFn: dohFetch({ A: [{ data: "192.0.2.1" }] }), cache: new Map() }),
    "deliverable",
  );
  assert.equal(
    await checkSubscribeEmailDeliverability("person@dead.example", { fetchFn: dohFetch({}), cache: new Map() }),
    "undeliverable",
  );
  // Null MX (RFC 7505): the domain declares it never accepts mail.
  assert.equal(
    await checkSubscribeEmailDeliverability("person@nomail.example", { fetchFn: dohFetch({ MX: [{ data: "0 ." }] }), cache: new Map() }),
    "undeliverable",
  );
  const nxdomain = async () => ({ ok: true, json: async () => ({ Status: 3 }) });
  assert.equal(
    await checkSubscribeEmailDeliverability("person@gone.example", { fetchFn: nxdomain, cache: new Map() }),
    "undeliverable",
  );
});

test("deliverability: disposable and malformed never reach DNS, DNS failure fails open", async () => {
  let calls = 0;
  const counting = async () => { calls++; throw new Error("network down"); };
  assert.equal(
    await checkSubscribeEmailDeliverability("person@mailinator.com", { fetchFn: counting, cache: new Map() }),
    "undeliverable",
  );
  assert.equal(
    await checkSubscribeEmailDeliverability("a@b.c", { fetchFn: counting, cache: new Map() }),
    "undeliverable",
  );
  assert.equal(calls, 0);
  // Infrastructure failure must not block real readers: unknown, treated as deliverable by caller policy.
  assert.equal(
    await checkSubscribeEmailDeliverability("person@example.com", { fetchFn: counting, cache: new Map() }),
    "unknown",
  );
});

test("deliverability results are cached per domain", async () => {
  let calls = 0;
  const counting = async () => { calls++; return { ok: true, json: async () => ({ Status: 0, Answer: [{ data: "10 mail.example.com" }] }) }; };
  const cache = new Map();
  await checkSubscribeEmailDeliverability("one@example.com", { fetchFn: counting, cache });
  await checkSubscribeEmailDeliverability("two@example.com", { fetchFn: counting, cache });
  assert.equal(calls, 1);
});

test("POST /subscribe silently drops undeliverable/disposable/suppressed mail without an oracle", () => {
  const source = fs.readFileSync("src/index.ts", "utf8");
  const start = source.indexOf('app.post("/subscribe"');
  const block = source.slice(start, start + 6500);
  // Guard runs after the rate limit and before any confirmation row/mail.
  assert.match(block, /checkSubscribeEmailDeliverability\(email\)/);
  assert.ok(block.indexOf("checkSubscribeRateLimit") < block.indexOf("checkSubscribeEmailDeliverability"), "rate limit first");
  assert.ok(block.indexOf("checkSubscribeEmailDeliverability") < block.indexOf("requestSubscriberConfirmation"), "guard before send");
  // Known-bounced/complained addresses are never mailed again.
  assert.match(block, /email_suppressions/);
  // Undeliverable/suppressed returns the same indistinguishable ok() as a real
  // signup, so the endpoint cannot be used as a validation oracle.
  const guardAt = block.indexOf("checkSubscribeEmailDeliverability");
  const guardBlock = block.slice(guardAt, guardAt + 900);
  assert.match(guardBlock, /return ok\(\)/);
  assert.doesNotMatch(guardBlock, /400|invalid|undeliverable|disposable/i);
  // Per-tenant daily circuit breaker on pending confirmations.
  assert.match(source, /SUBSCRIBE_TENANT_DAILY_PENDING_MAX/);
});
