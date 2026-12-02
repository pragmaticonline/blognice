// Cloudflare Turnstile for the public subscribe form. Inert until both
// keys are configured, following the same gating pattern as email:
//   TURNSTILE_SITE_KEY   public widget key (wrangler var)
//   TURNSTILE_SECRET_KEY server secret (wrangler secret put TURNSTILE_SECRET_KEY)
// Create the widget in the Cloudflare dashboard (Turnstile -> Add widget,
// domain *.blognice.com) and set both values to activate. Without them the
// form and endpoint behave exactly as before.

export type TurnstileEnv = {
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
};

export function turnstileEnabled(env: TurnstileEnv): boolean {
  return Boolean(env.TURNSTILE_SITE_KEY?.trim() && env.TURNSTILE_SECRET_KEY?.trim());
}

/**
 * Whether Turnstile can run on this request host. The widget is registered
 * for the platform root domain (which automatically covers every
 * *.blognice.com blog); tenant custom domains are not on the widget, so
 * the widget would error there and fail-closed verification would lock
 * real readers out. Custom-domain blogs skip Turnstile and rely on the
 * honeypot, timing trap, rate limits, and bounce pause.
 */
export function turnstileApplies(env: TurnstileEnv, host: string, rootDomain: string): boolean {
  if (!turnstileEnabled(env)) return false;
  const h = String(host || "").trim().toLowerCase().replace(/:\d+$/, "");
  const root = String(rootDomain || "").trim().toLowerCase();
  if (!h || !root) return false;
  return h === root || h.endsWith(`.${root}`);
}

type FetchFn = (url: string, init?: Record<string, unknown>) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

/**
 * Verify a Turnstile token with Cloudflare. When Turnstile is not
 * configured this returns true (the gate is off). When configured, only an
 * explicit siteverify success passes: a missing token, a rejection, or a
 * verification outage all fail closed, because an open gate during an
 * outage is exactly when a list-washing script does its damage.
 */
export async function verifyTurnstileToken(
  env: TurnstileEnv,
  token: string,
  ip: string,
  fetchFn?: FetchFn,
): Promise<boolean> {
  if (!turnstileEnabled(env)) return true;
  const value = String(token || "").trim();
  if (!value) return false;
  const doFetch: FetchFn = fetchFn ?? ((url, init) => fetch(url, init as RequestInit));
  try {
    let signal: AbortSignal | undefined;
    try { signal = AbortSignal.timeout(5000); } catch { signal = undefined; }
    const body = new URLSearchParams({
      secret: env.TURNSTILE_SECRET_KEY!.trim(),
      response: value,
      ...(ip && ip !== "unknown" ? { remoteip: ip } : {}),
    });
    const res = await doFetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return false;
    const payload = (await res.json()) as { success?: unknown } | null;
    return payload?.success === true;
  } catch {
    return false;
  }
}
