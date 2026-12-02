// Per-blog circuit breaker for confirmation sending, driven by outcomes
// rather than attempts. Attempts can be rate-limited, but a list-washing
// run against gmail/hotmail/yahoo addresses only reveals itself in the
// results: confirmation mail bounces (recorded in email_suppressions by
// the MailNice webhook) while nobody confirms. When a blog's recent
// bounces reach a floor and dominate its real confirmations, confirmation
// sending for that blog pauses. The subscribe handler answers paused
// attempts with the usual indistinguishable response and sends nothing,
// so the pause itself leaks no signal and costs the attacker their list
// run against that blog.
//
// Recovery is automatic: both counts use a rolling 7-day window, so a
// paused blog resumes once its bounces age out.

export const SUBSCRIBE_PAUSE_WINDOW_SECONDS = 7 * 86400;
export const SUBSCRIBE_PAUSE_MIN_BOUNCES = 15;
// Pause when bounces are at least this share of bounces + confirmations.
export const SUBSCRIBE_PAUSE_BOUNCE_SHARE = 0.5;

export function shouldPauseSubscribeSends(input: { bounces: number; confirmed: number }): boolean {
  const bounces = Math.max(0, Math.floor(input.bounces) || 0);
  const confirmed = Math.max(0, Math.floor(input.confirmed) || 0);
  if (bounces < SUBSCRIBE_PAUSE_MIN_BOUNCES) return false;
  return bounces / (bounces + confirmed) >= SUBSCRIBE_PAUSE_BOUNCE_SHARE;
}

export async function isSubscribePaused(
  db: D1Database,
  tenantId: number,
  now: number,
): Promise<boolean> {
  const since = now - SUBSCRIBE_PAUSE_WINDOW_SECONDS;
  const [bounceRow, confirmedRow] = await Promise.all([
    db.prepare(
      "SELECT COUNT(*) AS n FROM email_suppressions WHERE tenant_id = ? AND created_at > ?",
    ).bind(tenantId, since).first<{ n: number }>().catch(() => null),
    db.prepare(
      "SELECT COUNT(*) AS n FROM subscribers WHERE tenant_id = ? AND confirmed_at IS NOT NULL AND confirmed_at > ?",
    ).bind(tenantId, since).first<{ n: number }>().catch(() => null),
  ]);
  const paused = shouldPauseSubscribeSends({
    bounces: bounceRow?.n ?? 0,
    confirmed: confirmedRow?.n ?? 0,
  });
  if (paused) {
    console.warn("subscribe confirmation sending paused for tenant", {
      tenantId,
      bounces7d: bounceRow?.n ?? 0,
      confirmed7d: confirmedRow?.n ?? 0,
    });
  }
  return paused;
}
