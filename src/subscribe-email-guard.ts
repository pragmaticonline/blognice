// Pre-send guard for public newsletter signups (POST /subscribe).
//
// The confirmation mail itself is the abuse surface: every syntactically
// plausible address used to get real mail from mailer.blognice.com, so a
// script working through an old address list could burn this platform's
// sender reputation on bounces without ever sending mail itself. This guard
// runs before any confirmation row is written or mail is queued:
//
// - strict syntax (the old loose regex accepted a@b.c, a..b@x, bad labels);
// - disposable / throwaway domains, which are never real readers;
// - a DNS deliverability check (MX, falling back to A/AAAA per the RFC 5321
//   implicit-MX rule) via DNS-over-HTTPS, cached per domain in-isolate.
//
// Mailbox existence at a real provider (gmail.com etc.) cannot be probed
// without sending; that residue is bounded by the per-IP/per-tenant rate
// limits, the one-pending-row-per-address rule, the bounce suppression list,
// and the per-tenant daily pending cap in the subscribe handler.
//
// Callers must NOT surface the verdict distinctly: the subscribe handler
// answers undeliverable addresses with the same response as a real signup,
// so this endpoint cannot be used as a free address-validation oracle.

const LOCAL_RE = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const LABEL_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const TLD_RE = /^[A-Za-z]{2,}$/;

export function isStrictlyValidEmail(email: string): boolean {
  const value = String(email || "").trim().toLowerCase();
  if (!value || value.length > 254) return false;
  const at = value.lastIndexOf("@");
  if (at <= 0 || at !== value.indexOf("@")) return false;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (local.length > 64 || !LOCAL_RE.test(local)) return false;
  if (!domain || domain.length > 253 || domain.endsWith(".")) return false;
  const labels = domain.split(".");
  if (labels.length < 2) return false;
  for (const label of labels) {
    if (!label || label.length > 63 || !LABEL_RE.test(label)) return false;
  }
  const tld = labels[labels.length - 1];
  return TLD_RE.test(tld) || tld.startsWith("xn--");
}

export function emailDomain(email: string): string {
  const value = String(email || "").trim().toLowerCase();
  const at = value.lastIndexOf("@");
  return at >= 0 ? value.slice(at + 1) : "";
}

// Well-known disposable / throwaway providers. Deliberately a curated set of
// unambiguous throwaway services, not free webmail (gmail/outlook are real
// readers and are never blocked here).
const DISPOSABLE_DOMAINS = new Set([
  "10minutemail.com",
  "10minutemail.net",
  "20minutemail.com",
  "33mail.com",
  "anonbox.net",
  "burnermail.io",
  "byom.de",
  "deadaddress.com",
  "despam.it",
  "discard.email",
  "dispostable.com",
  "dropmail.me",
  "emailondeck.com",
  "emkei.cz",
  "fakeinbox.com",
  "fakemail.net",
  "getairmail.com",
  "getnada.com",
  "grr.la",
  "guerrillamail.biz",
  "guerrillamail.com",
  "guerrillamail.de",
  "guerrillamail.info",
  "guerrillamail.net",
  "guerrillamail.org",
  "guerrillamailblock.com",
  "harakirimail.com",
  "hidemail.de",
  "incognitomail.org",
  "jetable.org",
  "mail-temp.com",
  "mailcatch.com",
  "maildrop.cc",
  "maileater.com",
  "mailexpire.com",
  "mailforspam.com",
  "mailguard.me",
  "mailin8r.com",
  "mailinator.com",
  "mailinator.net",
  "mailinator.org",
  "mailinator2.com",
  "mailme.lv",
  "mailme24.com",
  "mailnesia.com",
  "mailnull.com",
  "mailsac.com",
  "mailseal.de",
  "mailshell.com",
  "mailtemp.info",
  "mailtome.com",
  "mailtome.de",
  "mailtothis.com",
  "mailtrash.net",
  "mailzilla.com",
  "meltmail.com",
  "mintemail.com",
  "mohmal.com",
  "mt2009.com",
  "mycleaninbox.net",
  "mytrashmail.com",
  "nada.email",
  "nobulk.com",
  "noclickemail.com",
  "nomail2me.com",
  "nospamfor.us",
  "oneoffemail.com",
  "pancakemail.com",
  "plexolan.de",
  "poofy.org",
  "pookmail.com",
  "proxymail.eu",
  "quickinbox.com",
  "rcpt.at",
  "reallymymail.com",
  "reconmail.com",
  "regbypass.com",
  "rejectmail.com",
  "rhyta.com",
  "safe-mail.net",
  "safetymail.info",
  "schrott-email.de",
  "secretemail.de",
  "secure-mail.biz",
  "sharklasers.com",
  "shieldedmail.com",
  "shiftmail.com",
  "shitmail.de",
  "shitmail.me",
  "shitmail.org",
  "shortmail.net",
  "simpleemail.info",
  "sneakemail.com",
  "sofimail.com",
  "sofort-mail.de",
  "sogetthis.com",
  "spam.la",
  "spam4.me",
  "spambob.com",
  "spambox.info",
  "spambox.me",
  "spambox.org",
  "spambox.us",
  "spamcero.com",
  "spamcon.org",
  "spamday.com",
  "spamex.com",
  "spamfree.eu",
  "spamgourmet.com",
  "spamgourmet.net",
  "spamgourmet.org",
  "spamhole.com",
  "spamify.com",
  "spaml.com",
  "spaml.de",
  "spammotel.com",
  "spamoff.de",
  "spamspot.com",
  "spamtrail.com",
  "spoofmail.de",
  "super-auswahl.de",
  "supergreatmail.com",
  "tafmail.com",
  "tagyourself.com",
  "talkinator.com",
  "temp-mail.com",
  "temp-mail.de",
  "temp-mail.org",
  "temp-mail.ru",
  "tempail.com",
  "tempalias.com",
  "tempemail.biz",
  "tempemail.com",
  "tempemail.net",
  "tempinbox.com",
  "tempmail.co",
  "tempmail.com",
  "tempmail.de",
  "tempmail.eu",
  "tempmail.it",
  "tempmail.net",
  "tempmail.org",
  "tempmail.pro",
  "tempmail.us",
  "tempmail2.com",
  "tempmailer.com",
  "tempmailer.de",
  "temporarily.de",
  "temporaryemail.net",
  "temporaryemail.us",
  "temporaryforwarding.com",
  "temporaryinbox.com",
  "temporarymailaddress.com",
  "tempr.email",
  "tempthe.net",
  "tempymail.com",
  "thanksnospam.com",
  "thisisnotmyrealemail.com",
  "thismail.net",
  "throwawayemailaddress.com",
  "throwawaymail.com",
  "throwawaymail.pp.ua",
  "tmailinator.com",
  "tokem.co",
  "toomail.biz",
  "topinbox.com",
  "tormail.org",
  "trash-mail.at",
  "trash-mail.com",
  "trash-mail.de",
  "trash2009.com",
  "trash2010.com",
  "trash2011.com",
  "trashbox.eu",
  "trashcanmail.com",
  "trashinbox.com",
  "trashmail.at",
  "trashmail.com",
  "trashmail.de",
  "trashmail.gq",
  "trashmail.io",
  "trashmail.me",
  "trashmail.net",
  "trashmail.org",
  "trashmail.ws",
  "trashmailer.com",
  "trialmail.de",
  "trickmail.net",
  "trillianpro.com",
  "twinmail.de",
  "uggsrock.com",
  "upliftnow.com",
  "uplipht.com",
  "veryrealemail.com",
  "vfemail.net",
  "vomoto.com",
  "wegwerf-email.de",
  "wegwerfemail.com",
  "wegwerfemail.de",
  "wegwerfemail.net",
  "wegwerfemail.org",
  "wegwerfmail.de",
  "wegwerfmail.info",
  "wegwerfmail.net",
  "wegwerfmail.org",
  "wh4f.org",
  "whyspam.me",
  "wickmail.net",
  "willselfdestruct.com",
  "wimsg.com",
  "winemaven.info",
  "wmail.cf",
  "wmail.club",
  "yomail.info",
  "yopmail.com",
  "yopmail.fr",
  "yopmail.net",
]);

export function isDisposableEmailDomain(domain: string): boolean {
  const value = String(domain || "").trim().toLowerCase().replace(/\.$/, "");
  if (!value) return false;
  if (DISPOSABLE_DOMAINS.has(value)) return true;
  // Subdomains of a disposable provider are disposable too.
  const parts = value.split(".");
  for (let i = 1; i < parts.length - 1; i++) {
    if (DISPOSABLE_DOMAINS.has(parts.slice(i).join("."))) return true;
  }
  return false;
}

export type Deliverability = "deliverable" | "undeliverable" | "unknown";

type CacheEntry = { result: Deliverability; expires: number };
const defaultCache = new Map<string, CacheEntry>();
const POSITIVE_TTL_MS = 3600_000;
const NEGATIVE_TTL_MS = 300_000;
const UNKNOWN_TTL_MS = 60_000;

type FetchFn = (url: string, init?: Record<string, unknown>) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

async function dnsJson(domain: string, type: "MX" | "A" | "AAAA", fetchFn: FetchFn): Promise<{ status: number; hasAnswer: boolean; answers: string[] } | null> {
  const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=${type}`;
  let signal: AbortSignal | undefined;
  try { signal = AbortSignal.timeout(2500); } catch { signal = undefined; }
  const res = await fetchFn(url, { headers: { accept: "application/dns-json" }, ...(signal ? { signal } : {}) });
  if (!res.ok) return null;
  const payload = (await res.json()) as { Status?: number; Answer?: Array<{ data?: unknown }> } | null;
  if (!payload || typeof payload.Status !== "number") return null;
  const answers = Array.isArray(payload.Answer) ? payload.Answer.map((a) => String(a?.data ?? "")) : [];
  return { status: payload.Status, hasAnswer: answers.length > 0, answers };
}

export async function checkSubscribeEmailDeliverability(
  email: string,
  opts: { fetchFn?: FetchFn; cache?: Map<string, CacheEntry>; now?: number } = {},
): Promise<Deliverability> {
  if (!isStrictlyValidEmail(email)) return "undeliverable";
  const domain = emailDomain(email);
  if (isDisposableEmailDomain(domain)) return "undeliverable";

  const cache = opts.cache ?? defaultCache;
  const now = opts.now ?? Date.now();
  const cached = cache.get(domain);
  if (cached && cached.expires > now) return cached.result;

  const fetchFn: FetchFn = opts.fetchFn ?? ((url, init) => fetch(url, init as RequestInit));
  let result: Deliverability = "unknown";
  try {
    const mx = await dnsJson(domain, "MX", fetchFn);
    if (mx && mx.status === 3) result = "undeliverable";
    // Null MX (RFC 7505, "0 ."): the domain declares it never accepts mail.
    else if (mx && mx.hasAnswer && mx.answers.every((a) => a.trim() === "0 .")) result = "undeliverable";
    else if (mx && mx.hasAnswer) result = "deliverable";
    else if (mx) {
      // No MX: RFC 5321 implicit MX falls back to the domain's own A/AAAA.
      const a = await dnsJson(domain, "A", fetchFn);
      if (a && a.status === 3) result = "undeliverable";
      else if (a && a.hasAnswer) result = "deliverable";
      else if (a) {
        const aaaa = await dnsJson(domain, "AAAA", fetchFn);
        if (aaaa && (aaaa.status === 3 || !aaaa.hasAnswer)) result = "undeliverable";
        else if (aaaa && aaaa.hasAnswer) result = "deliverable";
      }
    }
  } catch {
    result = "unknown";
  }

  if (cache.size > 1000) cache.clear();
  const ttl = result === "deliverable" ? POSITIVE_TTL_MS : result === "undeliverable" ? NEGATIVE_TTL_MS : UNKNOWN_TTL_MS;
  cache.set(domain, { result, expires: now + ttl });
  return result;
}
