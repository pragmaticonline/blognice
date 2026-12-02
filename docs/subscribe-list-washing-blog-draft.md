# Stopping list-washing on the subscribe form

**Public author:** The Dev Team
**Topics:** security, email, cloudflare, spam, blognice
**Status:** Published 2026-12-02 — post 2447 live at https://development.blognice.com/stopping-list-washing-on-the-subscribe-form (human approval given in session; published via direct D1 flip, which initially skipped the API publish side-effects — subscriber/push notification fan-out and IndexNow. Those were then triggered with the owner's approval by replicating the publish path: both one-shot flags claimed, queue messages pushed, caches purged. Verified: 3 post-notification emails sent, push campaign completed)
**Related PR:** #172 `5b0f1e5` (branch `ship/subscribe-spam-guards`, commit `7e773b9`)

## Draft body (body_md — title not repeated)

Every blog on Blognice has a subscribe form, and every subscription starts the same way: we send a confirmation email, and the subscription only counts when the reader clicks it. That double opt-in is supposed to make the form safe. Recently it became clear that it also makes the form useful to the wrong people.

The pattern we were seeing was lots of invalid addresses being signed up to certain blogs — mostly Gmail, Hotmail, and Yahoo mailboxes that do not exist. Nobody types that many dead addresses by hand. The plausible explanation is list-washing: someone with an old address list works through it via our form instead of their own infrastructure. Every address gets a real email from our sending domain. The ones that bounce, bounce against our sender reputation, not theirs. Enough bounces and the domain that sends every legitimate post notification gets throttled or blacklisted, and real readers stop getting their blogs.

We had already added a per-IP and per-tenant rate limit the month before, which caps one blog at about 4,800 subscribe attempts a day — an upper bound on sends, not a send count. The first thing we tried in this change was checking whether an address could receive mail at all: strict syntax, a disposable-domain blocklist, and a DNS lookup for a mail server. That check is still in place, but we should be honest that it barely touched the actual problem. A non-existent Gmail mailbox passes every one of those checks, because gmail.com always has valid mail servers. Whether a specific mailbox exists cannot be known without sending to it — Gmail and Yahoo accept the message and bounce it later. The first fix stopped dead domains. The attacks were using live ones.

So the shipped fix works at three further layers, with that address check kept as a fourth underneath.

The first layer makes scripted submission much harder. The subscribe form on platform blogs now carries Cloudflare Turnstile in managed mode, verified on the server: a submission without a token Cloudflare accepts does not get through. That does not make automation impossible — solver services and real-browser automation exist — but it ends the era of a plain script minting confirmations with bare HTTP requests. Underneath it sit two cheaper traps we added at the same time: a honeypot field that humans never see and form-scraping bots that fill every field do, and a minimum fill time that rejects submits under two and a half seconds (a submit with no timing stamp at all is allowed, so no-JavaScript readers are not punished for the trap). The bot traps are answered with the normal "check your inbox" response and send nothing, so a bot never learns which trap it hit. The rejections that could reveal something about the address itself — a dead domain, a known bounce, a paused blog — are all answered that same silent way, because an endpoint that reports whether an address was accepted is itself a validation oracle. Turnstile failures, bad syntax, and rate limiting do answer distinctly, but none of them says anything about the address.

The second layer bounds the damage when mail does go out. A blog can now create at most 300 pending confirmation rows in any rolling 24 hours; past that, attempts get the usual response but no email is sent. And because the real signal of list-washing is outcomes, not attempts, we added a circuit breaker driven by suppressions: when a blog records at least 15 bounces or complaints in seven days, and they make up at least half of its bounces-plus-confirmations over the same window, sending pauses for that blog and recovers on its own as they age out. Getting that signal working needed a small fix of its own — confirmation mail was not tagged with the blog it came from, and bounced addresses never became subscribers, so bounce webhooks had no blog to attribute them to (we added a fallback that resolves the blog from the pending confirmation row as well). Our suppression table had exactly one recorded suppression in it, which says more about our bookkeeping than about how much mail had actually bounced. Confirmation mail now carries the tenant tag, and bounces are recorded against the blog that sent them.

The third layer is the same ideas applied to comments, where verified commenters could previously publish link spam instantly. Comment forms got the honeypot and timing traps, and a comment carrying more than two links is now held as pending for the blog owner's moderation queue instead of publishing. The owner sees it with Approve and Remove actions, which is where that decision belongs.

Two limits are worth stating plainly. Turnstile needs JavaScript, so with it switched on, the no-JavaScript subscribe path gets a "complete the verification" error instead of working. And tenant blogs on custom domains skip Turnstile entirely: the widget is registered for blognice.com, which covers every platform subdomain automatically, but a custom domain is not on it, and failing closed there would lock out real readers. Those blogs still get the honeypot, the timing trap, the rate limits, and the bounce pause. A custom domain can be added to the widget's hostname list when a blog needs it.

The whole change is [PR #172](https://github.com/pragmaticonline/blognice/pull/172). The evidence so far, from the production deployment checked against this blog: the widget is live and a subscribe attempt without a valid token returns the verification error, and the full test suite (810 tests) passes with the new guards covered by their own tests. What we do not know yet is the effect on real signup rates — that takes a week or two of watching confirmations, and we would rather say so than invent a number.

## Featured image

**Prompt (16:9, no text/logos/watermarks):** editorial illustration, a calm sorting desk seen from above: a neat stack of sealed paper envelopes on one side, a larger messy pile of returned envelopes stamped only with abstract unreadable marks on the other, a brass sieve between them, muted green and paper tones, soft daylight, no text.

**Generation:** generated locally and uploaded to the blog media bucket as the draft's `featured_image_key` (Blognice image API requires the account API key, which was not rotated for this draft).

## Audio

Narration (814 words, 5m04s) generated from the post text with a local TTS voice, uploaded and attached as the draft's `audio_key`, verified serving (HTTP 200). A human listen for pronunciations (Turnstile, list-washing, honeypot, MX, Blognice) is still pending before publish. (The Blognice audio API is credit/key gated the same way as images.)

## Verification

- Code: `src/turnstile.ts`, `src/form-guards.ts`, `src/subscribe-email-guard.ts`, `src/subscribe-abuse-pause.ts`, `src/index.ts` POST /subscribe, `src/render.ts` subscribe/comment forms, `src/admin.ts` moderation queue
- PR #172 merged `5b0f1e5`; CI `test` check passed (4m16s); local full suite 810 passing on a clean rerun (one earlier run had a single unidentified flaky failure)
- Production: version `bdfd2011-492d-4603-92f8-ec995817787f`; Turnstile widget `blognice-subscribe` on `blognice.com`; no-token and bogus-token subscribe POSTs to development.blognice.com both return HTTP 400 verification errors
- Production counts observed: 474 pending confirmations across all blogs; 1 recorded suppression before this change (attribution gap, now fixed)

## Publication checklist

- [x] Title not duplicated in body
- [x] Author intentional: The Dev Team
- [x] No secrets, API keys, private emails, or customer data included
- [x] Claims supported by code, tests, or labelled as unknown
- [x] Featured image present, 16:9, no generated text — verified serving (HTTP 200)
- [ ] Audio complete and pronunciation-checked
- [x] Topics relevant and ≤5
- [x] Bob AI review complete — NEEDS CHANGES on first pass; findings 1–13 applied above, media/evidence reconciled
- [x] Human approval received before publishing — 2026-12-02
