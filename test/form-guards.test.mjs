import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {
  honeypotTripped,
  formSubmittedTooFast,
  countCommentLinks,
  shouldHoldCommentForLinks,
  FORM_MIN_FILL_MS,
} from "../src/form-guards.ts";

test("honeypot trips only on a filled hidden field", () => {
  assert.equal(honeypotTripped(""), false);
  assert.equal(honeypotTripped("   "), false);
  assert.equal(honeypotTripped(null), false);
  assert.equal(honeypotTripped(undefined), false);
  assert.equal(honeypotTripped("http://spam.example"), true);
  assert.equal(honeypotTripped("x"), true);
});

test("minimum form time rejects instant submits, allows humans and absent stamps", () => {
  const now = 1_700_000_000_000;
  assert.equal(formSubmittedTooFast(String(now), now), true);
  assert.equal(formSubmittedTooFast(String(now - FORM_MIN_FILL_MS + 1), now), true);
  assert.equal(formSubmittedTooFast(String(now - FORM_MIN_FILL_MS), now), false);
  assert.equal(formSubmittedTooFast(String(now - 60_000), now), false);
  // No stamp (no-JS native submit, stale cached page) is not punished.
  assert.equal(formSubmittedTooFast("", now), false);
  assert.equal(formSubmittedTooFast(null, now), false);
  assert.equal(formSubmittedTooFast("not-a-number", now), false);
  // Elapsed-ms variant used by the comment client.
  assert.equal(formSubmittedTooFast(120, now, "elapsed"), true);
  assert.equal(formSubmittedTooFast(FORM_MIN_FILL_MS + 500, now, "elapsed"), false);
});

test("comment link counting holds link-heavy comments for moderation", () => {
  assert.equal(countCommentLinks("Great post, thanks!"), 0);
  assert.equal(countCommentLinks("See https://example.com/a and www.example.org"), 2);
  assert.equal(shouldHoldCommentForLinks("See https://example.com/a and www.example.org"), false);
  assert.equal(shouldHoldCommentForLinks("a https://x.example b https://y.example c https://z.example"), true);
  assert.equal(shouldHoldCommentForLinks("visit example.com sometime"), false);
});

test("subscribe form carries honeypot + timing fields and the handler drops them silently", () => {
  const render = fs.readFileSync("src/render.ts", "utf8");
  assert.match(render, /name="website"[^>]*tabindex="-1"/);
  assert.match(render, /name="bn_ts"/);
  const source = fs.readFileSync("src/index.ts", "utf8");
  const start = source.indexOf('app.post("/subscribe"');
  const block = source.slice(start, start + 3000);
  assert.match(block, /honeypotTripped/);
  assert.match(block, /formSubmittedTooFast/);
  assert.ok(block.indexOf("honeypotTripped") < block.indexOf("isStrictlyValidEmail"), "bot traps before validation work");
});

test("comment submit applies bot traps and holds link-heavy comments pending", () => {
  const source = fs.readFileSync("src/index.ts", "utf8");
  const start = source.indexOf('app.post("/:slug/comments"');
  const block = source.slice(start, start + 6500);
  assert.match(block, /honeypotTripped/);
  assert.match(block, /formSubmittedTooFast/);
  assert.match(block, /shouldHoldCommentForLinks/);
  assert.match(block, /"pending"/);
  // Held comments must not be broadcast as approved.
  assert.match(source, /status === "pending"/);
  const render = fs.readFileSync("src/render.ts", "utf8");
  assert.match(render, /data-field-hp/);
  assert.match(render, /form_elapsed_ms/);
  // The admin moderation queue can approve a held comment.
  const admin = fs.readFileSync("src/admin.ts", "utf8");
  assert.match(admin, /Pending/);
});
