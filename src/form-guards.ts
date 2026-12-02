// Invisible bot traps for public forms, layered under Turnstile and the
// rate limits. None of these is a security boundary on its own; together
// they remove the cheap scripted traffic that never runs a real browser.
//
// - Honeypot: a CSS-hidden field humans never see or fill. Form-scraping
//   bots fill every field, so any value means bot. Callers must answer a
//   tripped honeypot exactly like a success, or the bot learns the trap.
// - Minimum fill time: the client stamps when the form was shown (an
//   absolute stamp for the subscribe form, elapsed ms for the comment
//   client). Sub-second submits are scripts. An absent or unparseable
//   stamp is allowed: no-JS submits and edge-cached pages carry none, and
//   punishing them would cost real readers for no security gain.
// - Link hold (comments): link count is the one content signal that needs
//   no external service. Comments above the threshold are held as
//   "pending" for the blog owner's moderation queue instead of publishing.

export const FORM_MIN_FILL_MS = 2500;
export const COMMENT_LINK_HOLD_THRESHOLD = 2;

export function honeypotTripped(value: unknown): boolean {
  if (value == null) return false;
  return String(value).trim().length > 0;
}

export function formSubmittedTooFast(
  value: unknown,
  nowMs: number,
  mode: "stamp" | "elapsed" = "stamp",
): boolean {
  if (value == null || value === "") return false;
  const parsed = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(parsed)) return false;
  if (mode === "elapsed") return parsed < FORM_MIN_FILL_MS;
  return nowMs - parsed < FORM_MIN_FILL_MS;
}

export function countCommentLinks(body: string): number {
  const matches = String(body || "").match(/(?:https?:\/\/|www\.)[^\s]+/gi);
  return matches ? matches.length : 0;
}

export function shouldHoldCommentForLinks(body: string): boolean {
  return countCommentLinks(body) > COMMENT_LINK_HOLD_THRESHOLD;
}
