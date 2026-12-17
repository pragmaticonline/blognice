import { Hono, type Context } from "hono";
import { strToU8, zipSync } from "fflate";
import { verifyPlatformBearer } from "./platform-auth";
import {
  esc,
  renderHome,
  renderTagPage,
  renderPost,
  renderNotFound,
  renderSimplePage,
  renderPage,
  normalizeAccentColor,
  normalizeHeaderLink,
  headerHref,
  DEFAULT_ACCENT_COLOR,
  parseNavigationLinks,
  navigationLinkNewTab,
  type NavigationItem,
  type NavigationLink,
  blogHeadHtml,
  blogBodyEndHtml,
  promoForPage,
  PROMO_STYLES,
  formatDate,
  type Post,
  type Page,
  type Tenant,
  buildCommentTree,
  commentNodeJson,
  normalizeBlogTheme,
  normalizeCustomCss,
  normalizePromoPlacement,
  normalizePromoImage,
  normalizePromoBody,
  normalizePromoCtaText,
  renderCommentSection,
} from "./render";
import { sendEmail, sendEmailDetailed, emailEnabled, registrationWelcomeEmail, invitationWelcomeEmail, emailVerificationEmail, subscriptionActiveEmail, subscriberConfirmationEmail, commentVerificationEmail, passwordResetEmail, subscriberWelcomeEmail, postNotificationEmail, commentReplyEmail } from "./email";
import { getCookie, setCookie } from "hono/cookie";
import { commentRoomName, signRoomRequest } from "./comment-room-protocol";
import {
  createCustomHostname,
  getCustomHostname,
  findCustomHostname,
  deleteCustomHostname,
  isActive,
  instructions,
} from "./cloudflare";
import {
  dynadotConfigured,
  isSandboxEnabled,
  getDynadotBaseUrl,
  DYNADOT_SANDBOX_BASE_URL,
  searchDomain,
  getTldPrice,
  createContact,
  registerDomain as dynadotRegisterDomain,
  setDnsRecords,
  sanitizeDynadotErrorMessage,
} from "./dynadot";
import { getDomainInfo, getDnsRecords, renewDomain, getNameservers, setNameservers } from "./dynadot";
import { dnsPage } from "./admin";
import {
  hashPassword,
  verifyPassword,
  createSession,
  destroySession,
  currentAccount,
  setSessionCookie,
  clearSessionCookie,
  getSessionToken,
  generateApiKey,
  generateResetToken,
  sha256hex,
  accountFromApiKey,
  accountHasPaidPlan,
  maxBlogsForAccount,
  isSuspended,
  isEmailVerified,
  type Account,
} from "./auth";
import {
  loginPage,
  forgotPasswordPage,
  resetPasswordPage,
  postListPage,
  pageListPage,
  pageEditorPage,
  landingListPage,
  landingEditorPage,
  editorPage,
  signupPage,
  domainsPage,
  blogListPage,
  newBlogPage,
  blogDeletePage,
  settingsPage,
  subscribersPage,
  commentsPage,
  apiKeyPage,
  mediaPage,
  metricsPage,
  auditPage,
  bloggerImportPage,
  shell,
  suspendedAccountPage,
  appealPage,
  appealStatusPage,
  type MediaItem,
} from "./admin";
import { tenantDb } from "./db";
import {
  LANDING_NOT_AVAILABLE,
  MAX_LANDING_PAGES,
  accountCanUseLandingPages,
  countLandingPages,
  getHomepageLandingPage,
  getLandingPage,
  getLandingPageBySlug,
  landingRollout,
  listLandingPages,
  tenantCanUseLandingPages,
  uniqueLandingSlug,
  type LandingPage,
} from "./landing";
import { buildLandingView, parseLandingContent, type LandingSite } from "./landing-view";
import { renderTemplate } from "./landing-template";
import { DEFAULT_LANDING_DESIGN, LANDING_DESIGNS, getLandingDesign } from "./landing-designs/index";

async function ensurePostsMetaColumn(db: D1Database): Promise<void> {
  try { await db.prepare("ALTER TABLE posts ADD COLUMN meta_description TEXT").run(); } catch {}
}

async function ensurePostsScheduledColumn(db: D1Database): Promise<void> {
  try { await db.prepare("ALTER TABLE posts ADD COLUMN scheduled_at INTEGER").run(); } catch {}
}

async function ensureImportRecordsTable(db: D1Database): Promise<void> {
  try {
    await db.prepare("CREATE TABLE IF NOT EXISTS import_records (tenant_id INTEGER NOT NULL, source TEXT NOT NULL, external_id TEXT NOT NULL, item_type TEXT NOT NULL, slug TEXT NOT NULL, legacy_path TEXT, created_at INTEGER NOT NULL, PRIMARY KEY (tenant_id, source, external_id))").run();
  } catch {}
  try {
    await db.prepare("ALTER TABLE import_records ADD COLUMN legacy_path TEXT").run();
  } catch {}
  try {
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_import_records_tenant ON import_records (tenant_id, source)").run();
  } catch {}
  try {
    await db.prepare("CREATE INDEX IF NOT EXISTS idx_import_records_legacy ON import_records (tenant_id, legacy_path)").run();
  } catch {}
}
import { checkLoginRateLimit, clearFailedLoginForEmail, recordFailedLogin } from "./login-rate-limit";
import { checkSubscribeRateLimit, SUBSCRIBE_TENANT_DAILY_PENDING_MAX } from "./subscribe-rate-limit";
import { checkSubscribeEmailDeliverability, isStrictlyValidEmail } from "./subscribe-email-guard";
import { verifyTurnstileToken, turnstileApplies } from "./turnstile";
import { isSubscribePaused } from "./subscribe-abuse-pause";
import { honeypotTripped, formSubmittedTooFast, shouldHoldCommentForLinks } from "./form-guards";
import { normalizeGoogleSiteVerification } from "./google-discovery";
import { pushConfigured, sendBrowserPush, validBrowserPushSubscription, type BrowserPushSubscription, type PushPayload } from "./push";
import { classifyPushDelivery } from "./push-state";
import homepage from "../homepage.html";
import privacyPageSource from "../privacy.html";
import termsPageSource from "../terms.html";
import affiliateTermsPage from "../affiliate-terms.html";
import cookiesPage from "../cookies.html";
import securityPage from "../security.html";
import pressPage from "../press.html";
import pressLaunchPage from "../press-launch.html";
import bloggerAlternativePage from "../blogger-alternative.html";
import xLandingPage from "../x.html";
import manifestoPage from "../manifesto.html";
import affiliatePage from "../affiliate.html";

// Keep the published legal text aligned with the maintained policy sources.
// Resend is no longer an email provider, and the Terms avoid subjective
// speech-based wording while retaining concrete abuse and safety restrictions.
const privacyPage = privacyPageSource.replaceAll("<li>Resend, only where configured as an email fallback.</li>", "");
const termsPage = termsPageSource.replaceAll("hateful, ", "").replaceAll("Resend, ", "");
import policiesPage from "../policies.html";
import faviconSvg from "../favicon.svg";
import { OG_IMAGE_BASE64, OG_IMAGE_CONTENT_TYPE } from "./og-image";
import { AUDIO_MIME, findMediaUse, isAudioMime, mediaKey, mediaUrl, parseRange, prepareAudioUpload, validLibraryFile } from "./media";
import {
  AI_AUTOPILOT_MODEL,
  AI_BRIEF_MODEL,
  AI_IMAGE_MODEL,
  buildFallbackBrief,
  buildImagePrompt,
  buildSourceContext,
  buildGrokImagePrompt,
  type ImageContextMode,
  type ImageStyle,
} from "./ai-image";
import { applyPronunciations, assertEnglishText, buildAudioPrompts, classifyTtsError, mergeWav, narrationSections, pronunciationReplacements, readTtsEngineSetting, readTtsSpeedSetting, readTtsVoiceSetting, selectTtsEngine, selectTtsSpeed, selectTtsVoice, spedUpWav, ttsChunkMax, ttsStreamToBytes, validWavAudio, wavAssembly, TTS_DEPRECATED_MODEL, TTS_HARD_PAUSE, TTS_MODEL, TTS_PLAYBACK_SPEED, TTS_RETRY_DELAYS, TTS_TRUNCATED_RETRY_DELAYS, TTS_SOFT_PAUSE, TTS_TEXT_MAX, TTS_MIMO_MODEL } from "./tts";
import { generateMimoSpeech, generateGrokImage, selectMimoVoice, MIMO_TTS_MODEL_SLUG, GROK_IMAGINE_MODEL_SLUG, type WiroCredentials } from "./wiro";
import {
  archivePreviousDay,
  archivePreviousDayAffiliateEvents,
  archivePreviousDayEvents,
  metricsConfigured,
  metricsReport,
  auditReport,
  normalizeUtm,
  recordPageView,
  recordCustomEvent,
  recordAffiliateFunnelEvent,
  affiliateFunnelSeries,
  type AffiliateFunnelDay,
  recordAuditEvent,
  recordAdsFunnelEvent,
  analyticsConsentRequired,
  ANALYTICS_CONSENT_VERSION,
} from "./metrics";
import { TRIAL_PERIOD_DAYS, checkoutSubscriptionDecision, createAffiliateConnectedAccount, createAffiliateConnectOnboardingLink, createAffiliatePromotionCode, createCheckoutSession, createDomainCheckoutSession, createPortalSession, retrieveCheckoutSession, retrieveSubscription, stripeConfigured, subscriptionEventMatchesCurrent, verifyStripeSignature } from "./stripe";
import { createAnnualInvoice, getPayment, isNowPaymentsAmountFullyPaid, isTerminalPaidStatus, nowPaymentsConfigured, verifyNowPaymentsIpn, NOWPAYMENTS_ANNUAL_SECONDS, NOWPAYMENTS_ANNUAL_USD } from "./nowpayments";
import { affiliateAnnualPriceMinor, attachStripeConnectedAccountInDb, attachStripePromotionCodeInDb, beginCheckoutAttributionInDb, createNowPaymentsCheckoutInDb, createStripeCheckoutInDb, enableAffiliateProfileInDb, parseAffiliateStripeConnectCountries, prepareAffiliatePayoutBatchInDb, reacceptAffiliateTermsInDb, recordPendingStripeFinancialEventInDb, refundNowPaymentsCheckoutInDb, requireCurrentAffiliateTermsInDb, requireOutdatedAffiliateTermsInDb, settleNowPaymentsCheckoutInDb, settleStripeInvoiceInDb, updateStripeConnectedAccountStatusInDb } from "./affiliate";
import { captureSignupReferral, handleReferralCodeSubmission, handleReferralLink, hasActiveReferralOffer, prepareReferralExperiment, readReferralExperiment } from "./affiliate-referral";
import { assignAndExposeFunnelExperimentInDb, associateFunnelExperimentSignupInDb, isAutomatedExperimentRequest, loadAffiliateOfferExperimentInDb, loadFunnelExperimentAssignmentInDb, loadFunnelExperimentCheckoutContextInDb, recordFunnelExperimentCheckoutInDb, recordFunnelExperimentConversionInDb, recordFunnelExperimentCtaInDb, renderAffiliateOfferPage } from "./funnel-experiment";
import { getAffiliateDashboardInDb, type AffiliateDashboard } from "./affiliate-dashboard";
import { enqueueAffiliateEnrollmentEmailInDb, relayAffiliateEmailOutboxInDb } from "./affiliate-notifications";
import { renderMarkdown as renderMarkdownSafe } from "./markdown";
import { buildSitemapIndexXml, buildShardSitemapIndexXml, buildMasterSitemapIndexXml, MASTER_SITEMAP_PAGE_SIZE, cacheVariants, CACHE_VERSION, customDomainRedirectUrl, indexNowKey } from "./indexing";
import { AI_MARKDOWN_TEXT_MAX, confidentLocalMarkdownFormat, conservativeMarkdownFallback, formatObviousStructures, markdownFormattingMessages, markdownFormattingRetryMessages, markdownOutputTokenBudget, normalizedMarkdownResponse, preservesAuthorTokens } from "./ai-markdown";
import { applySubscriberConfirmation, requestSubscriberConfirmation } from "./subscriber-optin";
import { refreshPostPopularity } from "./popularity";
import { BLOGGER_SOURCE, BloggerImportError, parseBloggerExport } from "./blogger-import";
import { adsBaseTag, adsConversionScript, cleanClickId, ensureAdsTables, injectAdsClickParams, injectXClickParams, parseAdsClickFields, parseAdsClickParams, parseAdsLanding, parseXClickId, sendXServerConversion, xAdsBaseTag, xAdsConversionScript, X_CONVERSION_EVENT_ID } from "./ads-funnel";

import { handleMcpRequest, aiPluginManifest } from "./mcp";
import { OPENAPI_YAML } from "./openapi-data";
import { oauthAuthorizationServerMetadata, oauthProtectedResourceMetadata, handleOAuthAuthorize, handleOAuthAuthorizePost, handleOAuthToken, handleOAuthUserinfo, accountFromOAuthToken, pkceS256 } from "./oauth";
import { handleGoogleCallback, handleGoogleStart } from "./google-auth";

function oauthBearerChallenge(c: any): string {
  try { const u = new URL(c.req.url); const o = `${u.protocol}//${u.host}`; return `Bearer realm="blognice", resource_metadata="${o}/.well-known/oauth-protected-resource", scope="blog:read blog:write"`; } catch { return `Bearer realm="blognice", resource_metadata="https://www.blognice.com/.well-known/oauth-protected-resource", scope="blog:read blog:write"`; }
}


type Bindings = {
  DB: D1Database; // index database: tenants, users, sessions, domains
  POSTS: D1Database; // posts database: post bodies (routed via tenantDb)
  MEDIA: R2Bucket; // image uploads and generated narration
  ASSETS: R2Bucket; // public assets (press kit, etc.)
  AI: Ai; // Cloudflare Workers AI image and speech generation
  WIRO_API_KEY?: string; // secret; MiMo narration via Wiro (wrangler secret put WIRO_API_KEY)
  WIRO_API_SECRET?: string; // secret; required when the Wiro project uses signature auth
  AUDIO_QUEUE: Queue<AudioJobMessage | ImageJobMessage>; // queued AI media jobs
  INDEXNOW_QUEUE?: Queue<IndexNowMessage>; // search-engine discovery notifications
  EMAIL_QUEUE?: Queue<EmailJobMessage | EmailFanoutMessage>; // queued transactional email jobs
  PUSH_QUEUE?: Queue<PushFanoutMessage>; // isolated browser notification fan-out
  VAPID_SUBJECT?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  PUSH_IP_HMAC_SECRET?: string;
  COMMENT_ROOMS?: DurableObjectNamespace; // per-post comment rooms (slice 5)
  COMMENTS_ROOM_SECRET?: string; // secret; signs worker-to-room broadcasts
  METRICS: AnalyticsEngineDataset; // anonymous public page-view events
  EVENTS: AnalyticsEngineDataset; // audio engagement events
  AFFILIATE_EVENTS: AnalyticsEngineDataset; // approximate affiliate funnel events, indexed by Affiliate
  AUTOPILOT_EVENTS?: AnalyticsEngineDataset; // autopilot runs
  AUTOPILOT_SEARCH_API_KEY?: string; // Brave Search API key (BSA...)
  BRAVE_SEARCH_API_KEY?: string; // alias for AUTOPILOT_SEARCH_API_KEY
  AFFILIATE_OFFER_EXPERIMENT?: string; // off or an active Funnel Experiment key
  METRICS_ARCHIVE: R2Bucket; // aggregate daily metrics retained beyond 90 days
  ROOT_DOMAIN: string; // e.g. "blognice.com"
  API_TOKEN?: string; // secret; authorizes the /api routes
  X_PIXEL_TOKEN?: string; // secret; X Conversion API token (wrangler secret put X_PIXEL_TOKEN)
  DEV_TENANT?: string; // dev only: force a tenant regardless of Host

  // Cloudflare for SaaS (custom domains). See src/cloudflare.ts.
  CF_API_TOKEN: string; // secret
  CF_ZONE_ID: string; // var
  CNAME_TARGET: string; // var, e.g. "cname.blognice.com"
  CF_ACCOUNT_ID?: string; // var; required to query metrics
  CF_ANALYTICS_TOKEN?: string; // secret; Account Analytics Read

  // Optional email (Resend). See src/email.ts. Unset = subscriptions still
  // work as capture-only (no emails sent).
  TURNSTILE_SITE_KEY?: string; // var; public Turnstile widget key (see src/turnstile.ts)
  TURNSTILE_SECRET_KEY?: string; // secret; Turnstile verification secret
  RESEND_API_KEY?: string; // secret
  MAILNICE_API_KEY?: string; // secret
  EMAIL_FROM?: string; // var, e.g. "Blog Nice <hello@blognice.com>"
  STRIPE_SECRET_KEY?: string; // secret
  STRIPE_WEBHOOK_SECRET?: string; // secret
  STRIPE_CONNECT_WEBHOOK_SECRET?: string; // secret for connected-account events
  STRIPE_PRICE_ID?: string; // var/secret
  STRIPE_MONTHLY_PRICE_ID?: string;
  STRIPE_YEARLY_PRICE_ID?: string;
  STRIPE_PORTAL_CONFIGURATION_ID?: string; // optional var
  STRIPE_AFFILIATE_COUPON_ID?: string; // verified 10%-off repeating 12-month coupon
  AFFILIATE_REFERRAL_COOKIE_SECRETS?: string; // comma-separated; current signer first, previous keys retained for rotation
  AFFILIATE_TERMS_VERSION?: string; // Saul-approved version; enrollment is disabled when absent
  AFFILIATE_TERMS_DOCUMENT_DIGEST?: string; // immutable digest of the approved document
  AFFILIATE_POLICY_VERSION?: string; // commission and attribution policy snapshot
  AFFILIATE_TERMS_URL?: string; // public HTTPS URL for the approved Affiliate Terms
  AFFILIATE_STRIPE_CONNECT_COUNTRIES?: string; // Stripe-confirmed ISO country allowlist for this Thailand platform
  NOWPAYMENTS_API_KEY?: string; // secret
  NOWPAYMENTS_IPN_SECRET?: string; // secret
  INDEXNOW_MASTER_SECRET?: string; // secret; derives per-host IndexNow keys

  // Dynadot registrar (RESTful v2). See src/dynadot.ts.
  DYNADOT_API_KEY?: string; // secret
  DYNADOT_API_SECRET?: string; // secret
  DYNADOT_SANDBOX?: string; // var: "true" for sandbox (api-sandbox.dynadot.com)

  // Social login with Google. See src/google-auth.ts.
  GOOGLE_CLIENT_ID?: string; // var
  GOOGLE_CLIENT_SECRET?: string; // secret
  OPENAI_APPS_CHALLENGE_TOKEN?: string; // secret; set only during OpenAI plugin domain verification
  AUTOPILOT_RUN_SECRET?: string; // secret; guards /internal/autopilot/run-now for the staff worker
};

export const blogniceApp = new Hono<{ Bindings: Bindings }>();
const app = blogniceApp;
(globalThis as any).__BLOGNICE_APP = blogniceApp;

// Keep every authenticated admin page and mutation on the canonical host.
// Tenant and custom-domain hosts remain public reader origins; they must not
// become alternate admin origins that share the session cookie.
app.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  // Plain HTTP must never serve content: upgrade everything to HTTPS.
  // Local dev stays on HTTP so wrangler dev keeps working.
  if (url.protocol === "http:") {
    const host = url.hostname.toLowerCase();
    if (host !== "localhost" && host !== "127.0.0.1") {
      url.protocol = "https:";
      return c.redirect(url.toString(), 308);
    }
  }
  if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) {
    const host = url.hostname.toLowerCase();
    const canonical = `www.${c.env.ROOT_DOMAIN}`.toLowerCase();
    const local = host === "localhost" || host === "127.0.0.1";
    if (!local && host !== canonical) {
      url.protocol = "https:";
      url.hostname = canonical;
      if (c.req.method === "GET" || c.req.method === "HEAD") return c.redirect(url.toString(), 308);
      return c.json({ error: "canonical admin host required" }, 403);
    }
    if (!new Set(["GET", "HEAD", "OPTIONS"]).has(c.req.method.toUpperCase())) {
      const origin = c.req.header("Origin");
      const expectedOrigin = local ? url.origin : `${url.protocol}//${canonical}`;
      if (!origin || origin !== expectedOrigin) {
        return c.json({ error: "same-origin request required" }, 403);
      }
    }
  }
  return next();
});

// Markdown → HTML. Adds heading `id` slugs (via slugify, defined below) so
// in-page anchor links — a table of contents like [Tables](#tables) — jump.
// A fresh slug counter per call keeps duplicate headings unique (foo, foo-1…).
function legacyRenderMarkdown(md: string): string {
  return renderMarkdownSafe(md);
}

/* Legacy regex sanitizer retained only as historical reference. The active
// renderer is the parser-based implementation in src/markdown.ts.
// Markdown is authored by collaborators, so raw HTML must not become a stored
// XSS vector. Keep harmless formatting while removing executable/embed content
// and event/javascript URLs. This historical implementation was dependency-free;
// it is inactive and retained only as a record of the former approach.
function sanitizeRenderedHtml(html: string): string {
  const safeTags = new Set([
    "p", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "em",
    "del", "s", "u", "blockquote", "pre", "code", "ul", "ol", "li", "a",
    "img", "table", "thead", "tbody", "tr", "th", "td",
  ]);
  const safeAttrs = new Set(["href", "src", "alt", "title", "id", "class", "target", "rel", "colspan", "rowspan"]);
  const withoutDangerousBlocks = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|iframe|object|embed|form|input|button|textarea|select|link|meta|svg|math|video|audio|canvas)[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/?(script|style|iframe|object|embed|form|input|button|textarea|select|link|meta|svg|math|video|audio|canvas)[^>]*>/gi, "");
  return withoutDangerousBlocks.replace(/<\/?[a-z][^>]*>/gi, (raw) => {
    const closing = /^<\//.test(raw);
    const name = (raw.match(/^<\/?\s*([a-z0-9]+)/i)?.[1] || "").toLowerCase();
    if (!safeTags.has(name)) return "";
    if (closing) return `</${name}>`;
    const attrs = raw.replace(/^<\s*[a-z0-9]+|\/?>$/gi, "");
    const rendered: string[] = [];
    const attrRe = /([a-z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/gi;
    let match: RegExpExecArray | null;
    while ((match = attrRe.exec(attrs))) {
      const attr = match[1].toLowerCase();
      if (!safeAttrs.has(attr)) continue;
      const value = match[2] ?? match[3] ?? match[4] ?? "";
      if (attr === "href" || attr === "src") {
        // Reject protocol-relative URLs and control-character obfuscation.
        // Relative paths, fragments, HTTPS/HTTP, and mail links are the only
        // schemes needed by the editor (mailto is valid for href, not src).
        const compact = value.trim().replace(/[\u0000-\u0020\u007f]/g, "");
        const allowed = attr === "href"
          ? /^(?:https?:\/\/|\/(?!\/)|#|mailto:)/i
          : /^(?:https?:\/\/|\/(?!\/))/i;
        if (!allowed.test(compact)) continue;
      }
      if (attr === "target" && value !== "_blank") continue;
      if ((attr === "colspan" || attr === "rowspan") && !/^\d{1,3}$/.test(value)) continue;
      const escaped = esc(value);
      rendered.push(` ${attr}="${escaped}"`);
    }
    if (name === "a" && rendered.some((attr) => attr === ' target="_blank"') && !rendered.some((attr) => attr.startsWith(" rel="))) {
      rendered.push(' rel="noopener noreferrer"');
    }
    return `<${name}${rendered.join("")}>`;
  });
}
*/

// ---------------------------------------------------------------------------
// Tenant resolution: figure out which blog a request is for, from the Host.
// ---------------------------------------------------------------------------
async function resolveTenant(
  env: Bindings,
  hostHeader: string
): Promise<Tenant | null> {
  // Dev shortcut so you can browse at http://localhost:8787 without headers.
  if (env.DEV_TENANT) {
    return env.DB.prepare("SELECT * FROM tenants WHERE slug = ?")
      .bind(env.DEV_TENANT)
      .first<Tenant>();
  }

  const host = (hostHeader || "").split(":")[0].toLowerCase();
  if (!host) return null;

  // 1) A customer's own domain, connected + verified via Cloudflare for SaaS.
  const managed = await env.DB.prepare(
    `SELECT t.* FROM tenants t
       JOIN domains d ON d.tenant_id = t.id
      WHERE d.hostname = ? AND d.status = 'active' AND t.deleted_at IS NULL`
  )
    .bind(host)
    .first<Tenant>();
  if (managed) return managed;

  // 2) A custom domain set manually on the tenant row (simple single-domain case).
  const byDomain = await env.DB.prepare(
    "SELECT * FROM tenants WHERE custom_domain = ? AND deleted_at IS NULL"
  )
    .bind(host)
    .first<Tenant>();
  if (byDomain) return byDomain;

  // 3) A subdomain of the platform (<slug>.blognice.com).
  const root = env.ROOT_DOMAIN.toLowerCase();
  if (host.endsWith("." + root)) {
    const slug = host.slice(0, host.length - root.length - 1);
    if (slug && !slug.includes(".")) {
      return env.DB.prepare("SELECT * FROM tenants WHERE slug = ? AND deleted_at IS NULL")
        .bind(slug)
        .first<Tenant>();
    }
  }

  return null;
}

function originOf(c: { req: { url: string } }): string {
  const u = new URL(c.req.url);
  return `${u.protocol}//${u.host}`;
}

function customDomainRedirect(c: any, tenant: Tenant): Response | null {
  const location = customDomainRedirectUrl(c.req.url, tenant, c.env.ROOT_DOMAIN);
  return location ? Response.redirect(location, 308) : null;
}

// ---------------------------------------------------------------------------
// Edge caching. Reads are cached at the edge; writes purge the affected URLs.
// TTL is short so content stays fresh even if a purge is ever missed.
// ---------------------------------------------------------------------------
async function serveCached(
  c: any,
  build: () => Promise<Response>,
  varyConsent = false
): Promise<Response> {
  const cache = caches.default;
  // Bump this when public shell markup/CSS changes so old edge HTML cannot
  // hide newly shipped controls until the normal five-minute TTL expires.
  const cacheUrl = new URL(c.req.url);
  cacheUrl.searchParams.set("_bn_shell", CACHE_VERSION);
  // Keep public HTML in two consent cohorts, without fragmenting RSS/sitemap
  // caches by country.
  if (varyConsent) {
    const country = String(c.req.raw.cf?.country || "").trim().toUpperCase();
    cacheUrl.searchParams.set("_bn_consent", analyticsConsentRequired(country) ? "required" : "optional");
  }
  const key = new Request(cacheUrl.toString(), { method: "GET" });
  const hit = await cache.match(key);
  if (hit) return hit;

  const res = await build();
  if (res.status === 200) {
    res.headers.set("Cache-Control", "public, max-age=60, s-maxage=300");
    c.executionCtx.waitUntil(cache.put(key, res.clone()));
  }
  return res;
}

function cachePurgeVariants(url: string): string[] {
  return cacheVariants(url).flatMap((candidate) => {
    const parsed = new URL(candidate);
    if (!parsed.searchParams.has("_bn_shell")) return [candidate];
    return [candidate, ...["required", "optional"].map((cohort) => {
      const variant = new URL(parsed);
      variant.searchParams.set("_bn_consent", cohort);
      return variant.toString();
    })];
  });
}

async function purge(c: any, paths: string[]): Promise<void> {
  const cache = caches.default;
  const origin = originOf(c);
  await Promise.all(
    paths.flatMap((p) => cachePurgeVariants(origin + p).map((url) => cache.delete(new Request(url, { method: "GET" }))))
  );
}

// Purge pages served on a specific customer hostname (used when a domain
// activates, since those pages live under a different origin than the API).
async function purgeHost(hostname: string, paths: string[]): Promise<void> {
  const cache = caches.default;
  await Promise.all(
    paths.flatMap((p) => cachePurgeVariants(`https://${hostname}${p}`).map((url) =>
      cache.delete(new Request(url, { method: "GET" }))
    ))
  );
}

// Shared bearer-token check for the /api routes.
function authorized(c: any): boolean {
  return verifyPlatformBearer(c.req.header("authorization"), c.env.API_TOKEN);
}

// Basic hostname sanity check before we hand it to Cloudflare.
function validHostname(h: string, root: string): boolean {
  const host = h.toLowerCase();
  return (
    /^[a-z0-9.-]+$/.test(host) &&
    host.includes(".") &&
    !host.startsWith(".") &&
    !host.endsWith(".") &&
    host !== root &&
    !host.endsWith("." + root) // subdomains of your own zone don't need this flow
  );
}

// Turn a title into a URL-safe slug.
function slugify(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function randomSlugSuffix(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

function withSlugSuffix(base: string, maxLen = 80): string {
  const suffix = randomSlugSuffix();
  const trimmed = base.slice(0, maxLen - 6);
  return `${trimmed}-${suffix}`;
}

async function uniquePostSlug(pdb: any, tenantId: number, base: string, excludeId?: number, maxLen = 80): Promise<string> {
  let slug = base.slice(0, maxLen);
  for (let i = 0; i < 10; i++) {
    const clash = excludeId
      ? await pdb.prepare("SELECT 1 FROM posts WHERE tenant_id = ? AND slug = ? AND id <> ?").bind(tenantId, slug, excludeId).first()
      : await pdb.prepare("SELECT 1 FROM posts WHERE tenant_id = ? AND slug = ?").bind(tenantId, slug).first();
    if (!clash) return slug;
    slug = withSlugSuffix(base, maxLen);
  }
  return slug;
}

async function uniquePageSlug(pdb: any, tenantId: number, base: string, excludeId?: number, maxLen = 100): Promise<string> {
  let slug = base.slice(0, maxLen);
  for (let i = 0; i < 10; i++) {
    const clash = excludeId
      ? await pdb.prepare("SELECT 1 FROM pages WHERE tenant_id = ? AND slug = ? AND id != ?").bind(tenantId, slug, excludeId).first()
      : await pdb.prepare("SELECT 1 FROM pages WHERE tenant_id = ? AND slug = ?").bind(tenantId, slug).first();
    if (!clash) return slug;
    slug = withSlugSuffix(base, maxLen);
  }
  return slug;
}

// Subdomains we must never hand out as a tenant slug (they collide with our own
// hostnames/routes or are conventionally reserved).
const RESERVED_SLUGS = new Set([
  "www", "api", "admin", "signup", "login", "logout", "app", "apps", "mail",
  "email", "smtp", "imap", "pop", "ftp", "ns", "ns1", "ns2", "dns", "cname",
  "mx", "cdn", "static", "assets", "img", "images", "media", "files",
  "download", "downloads", "help", "support", "status", "dashboard", "account",
  "accounts", "billing", "blog", "blogs", "home", "root", "test", "dev",
  "staging", "demo", "cpanel", "webmail", "autoconfig", "autodiscover",
  "about", "contact", "terms", "privacy", "security", "abuse", "postmaster",
]);

// Validate a user-chosen blog address (the subdomain slug).
function validateSlug(s: string): string | null {
  if (!/^[a-z0-9-]+$/.test(s))
    return "Address may use only lowercase letters, numbers, and hyphens.";
  if (s.length < 3 || s.length > 40)
    return "Address must be between 3 and 40 characters.";
  if (s.startsWith("-") || s.endsWith("-") || s.includes("--"))
    return "Address can't start or end with a hyphen, or contain two in a row.";
  if (RESERVED_SLUGS.has(s)) return "That address is reserved.";
  return null;
}

async function ensureTenantHeaderLinkColumn(env: Bindings): Promise<void> {
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN header_link_url TEXT NOT NULL DEFAULT '/'").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN navigation_links_json TEXT NOT NULL DEFAULT '[]'").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN social_links_json TEXT NOT NULL DEFAULT '{}'").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN browser_push_enabled INTEGER NOT NULL DEFAULT 0").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN favorites_enabled INTEGER NOT NULL DEFAULT 0").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN google_site_verification TEXT NOT NULL DEFAULT ''").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN comments_enabled INTEGER NOT NULL DEFAULT 0").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN accent_color TEXT NOT NULL DEFAULT '#1a8917'").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN theme TEXT NOT NULL DEFAULT 'modern'").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN custom_css TEXT NOT NULL DEFAULT ''").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN promo_enabled INTEGER NOT NULL DEFAULT 0").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN promo_placement TEXT NOT NULL DEFAULT 'home'").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN promo_image TEXT NOT NULL DEFAULT ''").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN promo_body_md TEXT NOT NULL DEFAULT ''").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN promo_cta_text TEXT NOT NULL DEFAULT ''").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN promo_cta_url TEXT NOT NULL DEFAULT ''").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE tenants ADD COLUMN home_landing_page_id INTEGER").run();
  } catch {}
  try {
    await env.DB.prepare("ALTER TABLE accounts ADD COLUMN landing_access_override INTEGER NOT NULL DEFAULT 0").run();
  } catch {}
}

// All public hostnames a tenant is served on: its subdomain plus any active
// custom domains. Used to purge the right edge caches after an edit.
async function tenantHosts(
  env: Bindings,
  tenant: Tenant
): Promise<string[]> {
  const hosts = [`${tenant.slug}.${env.ROOT_DOMAIN}`];
  const { results } = await env.DB.prepare(
    "SELECT hostname FROM domains WHERE tenant_id = ? AND status = 'active'"
  )
    .bind(tenant.id)
    .all<{ hostname: string }>();
  for (const r of results) hosts.push(r.hostname);
  return hosts;
}

async function purgeTenant(
  env: Bindings,
  tenant: Tenant,
  paths: string[]
): Promise<void> {
  const cache = caches.default;
  const hosts = await tenantHosts(env, tenant);
  const jobs: Promise<boolean>[] = [];
  // The post index also lives at /blog when a landing page is the
  // homepage, so purging the home path always purges /blog too.
  const withBlog = paths.includes("/") && !paths.includes("/blog") ? [...paths, "/blog"] : paths;
  const purgePaths = Array.from(new Set([...withBlog, "/rss.xml"]));
  for (const host of hosts)
    for (const p of purgePaths)
      for (const url of cachePurgeVariants(`https://${host}${p}`))
        jobs.push(cache.delete(new Request(url, { method: "GET" })));
  await Promise.all(jobs);
}

// Purge the home page, sitemap, AND every post page for a blog. Used when
// something that appears on all posts changes (the byline: blog title, avatar).
async function purgeTenantEverywhere(
  env: Bindings,
  tenant: Tenant
): Promise<void> {
  const pdb = tenantDb(env, tenant);
  const [postRows, landingRows] = await Promise.all([
    pdb.prepare("SELECT slug FROM posts WHERE tenant_id = ?").bind(tenant.id).all<{ slug: string }>(),
    // Guarded: pre-093 posts DBs have no landing_pages table yet.
    pdb.prepare("SELECT slug FROM landing_pages WHERE tenant_id = ?").bind(tenant.id).all<{ slug: string }>().catch(() => ({ results: [] as { slug: string }[] })),
  ]);
  const paths = [
    "/", "/blog", "/sitemap.xml", "/rss.xml", "/favicon.svg", "/favicon.ico",
    ...postRows.results.map((r) => "/" + r.slug),
    ...landingRows.results.map((r) => "/landing/" + r.slug),
  ];
  await purgeTenant(env, tenant, paths);
}

// --- Landing page rendering -------------------------------------------------

function mergeNavigationItems(
  tenant: Tenant,
  rows: Array<{ slug: string; label: string; navigation_order: number; navigation_new_tab?: number }>
): NavigationItem[] {
  const pageItems = rows.map((row) => ({ label: row.label, href: `/pages/${row.slug}`, order: row.navigation_order ?? 0, newTab: !!row.navigation_new_tab }));
  const linkItems = parseNavigationLinks(tenant as any).map((link) => ({ label: link.label, href: link.href, order: link.order, newTab: navigationLinkNewTab(link) }));
  const merged = [...pageItems, ...linkItems].sort((a, b) => a.order === b.order ? a.label.localeCompare(b.label) : a.order - b.order).slice(0, 6);
  return merged.map(({ label, href, newTab }) => ({ label, href, newTab }));
}

function socialLinksFor(tenant: Tenant): Array<{ label: string; url: string }> {
  try {
    const raw = JSON.parse(tenant.social_links_json || "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    return Object.entries(raw)
      .filter(([, v]) => typeof v === "string" && v.trim())
      .map(([k, v]) => ({ label: k.charAt(0).toUpperCase() + k.slice(1), url: String(v) }));
  } catch { return []; }
}

async function renderLandingHtml(
  c: any,
  tenant: Tenant,
  page: LandingPage,
  opts: { isHomepage: boolean; origin: string; preview?: boolean },
): Promise<string> {
  const pdb = tenantDb(c.env, tenant);
  const blogUrl = opts.isHomepage ? "/blog" : "/";
  const [navRows, postRows] = await Promise.all([
    pdb.prepare("SELECT slug, COALESCE(navigation_label, title) AS label, navigation_order, navigation_new_tab FROM pages WHERE tenant_id = ? AND published = 1 AND show_in_navigation = 1 ORDER BY navigation_order, title LIMIT 6").bind(tenant.id).all<{ slug: string; label: string; navigation_order: number; navigation_new_tab?: number }>().catch(() => ({ results: [] as any[] })),
    pdb.prepare("SELECT slug, title, created_at, featured_image_key FROM posts WHERE tenant_id = ? AND published = 1 ORDER BY created_at DESC LIMIT 3").bind(tenant.id).all<{ slug: string; title: string; created_at: number; featured_image_key: string | null }>().catch(() => ({ results: [] as any[] })),
  ]);
  const navItems = mergeNavigationItems(tenant, navRows.results);
  const content = parseLandingContent(page.content_json);
  const canonical = opts.preview ? "" : opts.isHomepage ? `${opts.origin}/` : `${opts.origin}/landing/${page.slug}`;
  const description = (page.meta_description || content.hero.subheadline || tenant.description || tenant.title).slice(0, 300);
  const heroImage = content.hero.image_key ? `${opts.origin}/media/${content.hero.image_key}` : undefined;
  const promoHtml = !opts.preview && opts.isHomepage ? promoForPage(tenant, "home") : "";
  const rootDomain = String(c.env?.ROOT_DOMAIN || "blognice.com").trim().toLowerCase();
  const siteHosts = [...new Set([
    (() => { try { return new URL(opts.origin).host.toLowerCase(); } catch { return ""; } })(),
    (tenant.custom_domain || "").trim().toLowerCase(),
    tenant.slug ? `${tenant.slug.toLowerCase()}.${rootDomain}` : "",
  ].filter(Boolean))];
  const site: LandingSite = {
    design_id: page.design,
    title: tenant.title,
    footer_name: tenant.footer_name || tenant.title,
    blog_url: blogUrl,
    avatar_url: tenant.avatar_key ? `/media/${tenant.avatar_key}` : null,
    nav: [...(content.show_blog_link ? [{ label: "Blog", href: blogUrl }] : []), ...navItems.map((i) => ({ label: i.label, href: i.href, new_tab: i.newTab }))],
    social: socialLinksFor(tenant),
    posts: postRows.results.map((r: any) => ({ title: r.title, url: "/" + r.slug, date: formatDate(r.created_at), image_key: r.featured_image_key ?? null })),
    origin: opts.origin,
    site_hosts: siteHosts,
    head_html: blogHeadHtml({
      tenant,
      pageTitle: page.title || tenant.title,
      description,
      canonical,
      image: heroImage,
      imageAlt: page.title || tenant.title,
      noindex: opts.preview || undefined,
      jsonLd: opts.preview ? undefined : opts.isHomepage
        ? { "@context": "https://schema.org", "@type": "WebSite", name: tenant.title, url: `${opts.origin}/` }
        : { "@context": "https://schema.org", "@type": "WebPage", name: page.title, url: canonical },
      documentMeta: false,
    }),
    body_end_html: blogBodyEndHtml(analyticsConsentRequired(c.req.raw.cf?.country), promoHtml ? `<style>${PROMO_STYLES}</style>${promoHtml}` : ""),
    media_url: (key: string) => `/media/${key}`,
  };
  return renderTemplate(getLandingDesign(page.design).template, buildLandingView(content, site));
}

// The post (draft or published) occupying the reserved /blog path, if any.
async function blogSlugPost(env: Bindings, tenant: Tenant): Promise<{ id: number; title: string } | null> {
  try {
    return await tenantDb(env, tenant)
      .prepare("SELECT id, title FROM posts WHERE tenant_id = ? AND slug = 'blog'")
      .bind(tenant.id)
      .first<{ id: number; title: string }>();
  } catch { return null; }
}

// True when creating/renaming a post to slug `blog` must be rejected:
// a homepage landing page is set (so /blog is the post index).
async function homepageBlocksBlogSlug(env: Bindings, tenant: Tenant, slug: string): Promise<boolean> {
  if (slug !== "blog") return false;
  return (await getHomepageLandingPage(env, tenant)) !== null;
}

async function purgeMasterSitemap(env: Bindings): Promise<void> {
  const wwwHost = `www.${env.ROOT_DOMAIN}`;
  const basePaths = ["/sitemap-index.xml"];
  try {
    const countRow = await env.DB.prepare("SELECT COUNT(*) as count FROM tenants WHERE slug <> 'www' AND deleted_at IS NULL").first<{ count: number }>();
    const total = countRow?.count ?? 0;
    const shardCount = Math.max(1, Math.ceil(total / MASTER_SITEMAP_PAGE_SIZE));
    for (let i = 1; i <= Math.min(shardCount, 100); i++) basePaths.push(`/sitemaps/blogs/${i}.xml`);
  } catch {}
  await purgeHost(wwwHost, basePaths);
}

// A blog's canonical public origin (its custom domain if set, else subdomain).
// Used for email links, which must point at the reader-facing host.
function publicOrigin(env: Bindings, tenant: Tenant): string {
  return `https://${tenant.custom_domain || `${tenant.slug}.${env.ROOT_DOMAIN}`}`;
}

function queueIndexNow(c: any, tenant: Tenant, paths: string[]): void {
  if (!c.env.INDEXNOW_QUEUE || !c.env.INDEXNOW_MASTER_SECRET) return;
  const origin = publicOrigin(c.env, tenant);
  const urls = Array.from(new Set(paths.map((path) => `${origin}${path.startsWith("/") ? path : `/${path}`}`)));
  c.executionCtx.waitUntil(c.env.INDEXNOW_QUEUE.send({ kind: "indexnow", urls }));
}

async function processIndexNow(env: Bindings, job: IndexNowMessage): Promise<void> {
  if (!env.INDEXNOW_MASTER_SECRET || !job.urls.length) return;
  const grouped = new Map<string, string[]>();
  for (const value of job.urls) {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const list = grouped.get(host) || [];
    list.push(url.toString());
    grouped.set(host, list);
  }
  for (const [host, urls] of grouped) {
    const key = await indexNowKey(env.INDEXNOW_MASTER_SECRET, host);
    const response = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host, key, keyLocation: `https://${host}/.well-known/indexnow/${key}`, urlList: Array.from(new Set(urls)).slice(0, 10_000) }),
    });
    if (!response.ok && response.status !== 202) throw new Error(`IndexNow returned HTTP ${response.status}.`);
  }
}

// The parser-based renderer is the only renderer used by public pages and the
// live preview. The legacy implementation remains temporarily for comparison
// while deployments roll over, but is intentionally unreachable.
function renderMarkdown(md: string): string {
  return renderMarkdownSafe(md);
}

async function fetchTweetOembed(url: string): Promise<any | null> {
  try {
    const clean = url.split("?")[0].split("#")[0];
    const normalized = clean.replace(/^https:\/\/x\.com\//i, "https://twitter.com/").replace(/^https:\/\/www\.x\.com\//i, "https://twitter.com/");
    const oembed = `https://publish.twitter.com/oembed?url=${encodeURIComponent(normalized)}&omit_script=true&dnt=true&hide_thread=false`;
    const cache = (globalThis as any).caches?.default;
    const key = new Request(oembed);
    if (cache) {
      const hit = await cache.match(key);
      if (hit) {
        try { const j: any = await hit.json(); if (j?.html) return j; } catch {}
      }
    }
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(oembed, { headers: { "user-agent": "blognice/1.0", accept: "application/json" }, signal: ctrl.signal as any });
    clearTimeout(to);
    if (!res.ok) return null;
    const data: any = await res.json();
    if (!data.html) return null;
    if (cache) {
      const toCache = new Response(JSON.stringify(data), { headers: { "content-type": "application/json", "cache-control": "public, max-age=86400" } });
      try { await cache.put(key, toCache.clone()); } catch {}
    }
    return data;
  } catch { return null; }
}

function escHtml(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function expandTweetEmbeds(html: string): Promise<string> {
  const re = /<blockquote class="twitter-tweet"><a href="([^"]+)"[^>]*>[^<]*<\/a><\/blockquote>/g;
  const matches = [...html.matchAll(re)];
  if (!matches.length) return html;
  let out = html;
  for (const m of matches) {
    const full = m[0];
    const url = m[1];
    const data = await fetchTweetOembed(url);
    if (data && data.html) {
      let raw = String(data.html).replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "").trim();
      if (!/data-dnt/i.test(raw)) raw = raw.replace("<blockquote", '<blockquote data-dnt="true"');
      const wrapped = `<div class="tweet-embed"><div class="tweet-embed__skeleton" aria-hidden="true"><div class="tweet-embed__shimmer"></div><span>Loading post…</span></div><div class="tweet-embed__content">${raw}</div></div>`;
      out = out.replace(full, wrapped);
    }
  }
  return out;
}

function expandYoutubeEmbeds(html: string): string {
  // Placeholder from markdown.ts: <div class="youtube-embed" data-youtube-id="VIDEOID"></div> (may have dataYoutubeId variant)
  const re = /<div class="youtube-embed"[^>]*data-youtube-id="([A-Za-z0-9_-]{11})"[^>]*><\/div>/g;
  const re2 = /<div class="youtube-embed"[^>]*dataYoutubeId="([A-Za-z0-9_-]{11})"[^>]*><\/div>/g;
  let out = html;
  const replacer = (full: string, vid: string) => {
    const safe = vid.replace(/[^A-Za-z0-9_-]/g, "");
    const src = `https://www.youtube-nocookie.com/embed/${safe}?rel=0&modestbranding=1&playsinline=1`;
    return `<div class="youtube-embed"><div class="youtube-embed__inner"><iframe src="${src}" title="YouTube video player" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen loading="lazy" referrerpolicy="strict-origin-when-cross-origin" frameborder="0"></iframe></div></div>`;
  };
  out = out.replace(re, replacer as any);
  out = out.replace(re2, replacer as any);
  // Also handle legacy case where markdown left <p><a href="youtube..."> inside still? fallback: direct youtube link on its own line not converted (should not happen)
  return out;
}

function expandBitchuteEmbeds(html: string): string {
  const re = /<div class="bitchute-embed"[^>]*data-bitchute-id="([A-Za-z0-9_-]{6,})"[^>]*><\/div>/g;
  const re2 = /<div class="bitchute-embed"[^>]*dataBitchuteId="([A-Za-z0-9_-]{6,})"[^>]*><\/div>/g;
  let out = html;
  const replacer = (full: string, vid: string) => {
    const safe = vid.replace(/[^A-Za-z0-9_-]/g, "");
    const src = `https://www.bitchute.com/embed/${safe}/`;
    return `<div class="bitchute-embed"><div class="bitchute-embed__inner"><iframe src="${src}" title="BitChute video player" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen loading="lazy" referrerpolicy="strict-origin-when-cross-origin" frameborder="0"></iframe></div></div>`;
  };
  out = out.replace(re, replacer as any);
  out = out.replace(re2, replacer as any);
  return out;
}

function subscriptionManageUrl(env: Bindings, token: string): string {
  return `https://www.${env.ROOT_DOMAIN}/manage-subscriptions/${encodeURIComponent(token)}`;
}

async function subscriptionManageToken(env: Bindings, email: string): Promise<string> {
  const existing = await env.DB.prepare("SELECT token FROM subscription_manage_tokens WHERE email = ?")
    .bind(email).first<{ token: string }>();
  if (existing) return existing.token;
  const token = crypto.randomUUID();
  try {
    await env.DB.prepare("INSERT INTO subscription_manage_tokens (email, token, created_at) VALUES (?, ?, ?)")
      .bind(email, token, Math.floor(Date.now() / 1000)).run();
    return token;
  } catch {
    const raced = await env.DB.prepare("SELECT token FROM subscription_manage_tokens WHERE email = ?")
      .bind(email).first<{ token: string }>();
    if (!raced) throw new Error("Unable to create subscription management token");
    return raced.token;
  }
}

async function tenantById(env: Bindings, id: number | string): Promise<Tenant | null> {
  // Soft-deleted blogs read as gone, so queued jobs, confirmations, and push
  // campaigns for them no-op through their existing null checks.
  return (await env.DB.prepare("SELECT * FROM tenants WHERE id = ? AND deleted_at IS NULL")
    .bind(id)
    .first()) as Tenant | null;
}

// Email every subscriber about a newly published post (no-op if email is off).
async function notifySubscribers(
  env: Bindings,
  tenant: Tenant,
  post: { slug: string; title: string }
): Promise<void> {
  if (!emailEnabled(env)) return;
  if (env.EMAIL_QUEUE) await env.EMAIL_QUEUE.send({ kind: "email-fanout", campaignId: crypto.randomUUID(), tenantId: tenant.id, postSlug: post.slug, postTitle: post.title, afterId: 0 } satisfies EmailFanoutMessage);
}

// Claim and queue the one notification allowed for a post. The conditional
// update makes editor/API races idempotent; failed queue submission releases
// the claim so a later publish attempt can retry.
async function queueSubscriberNotificationOnce(env: Bindings, tenant: Tenant, postId: number, post: { slug: string; title: string }): Promise<boolean> {
  if (!emailEnabled(env) || !env.EMAIL_QUEUE) return false;
  const result = await tenantDb(env, tenant).prepare(
    "UPDATE posts SET subscriber_notification_sent = 1 WHERE id = ? AND tenant_id = ? AND published = 1 AND subscriber_notification_sent = 0"
  ).bind(postId, tenant.id).run();
  if (result.meta.changes !== 1) return false;
  try {
    await notifySubscribers(env, tenant, post);
    return true;
  } catch (error) {
    await tenantDb(env, tenant).prepare("UPDATE posts SET subscriber_notification_sent = 0 WHERE id = ? AND tenant_id = ? AND subscriber_notification_sent = 1").bind(postId, tenant.id).run();
    throw error;
  }
}

async function pushEndpointHash(endpoint: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function queueBrowserPushNotificationOnce(env: Bindings, tenant: Tenant, postId: number, post: { slug: string; title: string }): Promise<boolean> {
  if (!tenant.browser_push_enabled || !pushConfigured(env) || !env.PUSH_QUEUE) return false;
  const result = await tenantDb(env, tenant).prepare("UPDATE posts SET push_notification_sent = 1 WHERE id = ? AND tenant_id = ? AND published = 1 AND push_notification_sent = 0").bind(postId, tenant.id).run();
  if (result.meta.changes !== 1) return false;
  try {
    const source = await tenantDb(env, tenant).prepare("SELECT body_md FROM posts WHERE id = ? AND tenant_id = ? AND published = 1").bind(postId, tenant.id).first<{ body_md: string }>();
    const postExcerpt = source?.body_md.replace(/```[\s\S]*?```/g, " ").replace(/[#>*_`\[\]()>-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 180) || "";
    const campaignId = crypto.randomUUID();
    const maxSubscription = await env.DB.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM push_subscriptions WHERE tenant_id = ? AND topic = 'new-post'").bind(tenant.id).first<{ id: number }>();
    const now = Math.floor(Date.now() / 1000);
    await env.DB.prepare("INSERT INTO push_campaigns (campaign_id, tenant_id, topic, post_slug, post_title, post_excerpt, max_subscription_id, status, created_at) VALUES (?, ?, 'new-post', ?, ?, ?, ?, 'pending', ?)")
      .bind(campaignId, tenant.id, post.slug, post.title, postExcerpt, maxSubscription?.id || 0, now).run();
    await env.PUSH_QUEUE.send({ kind: "push-fanout", campaignId, tenantId: tenant.id, postSlug: post.slug, postTitle: post.title, postExcerpt, afterId: 0 } satisfies PushFanoutMessage);
    return true;
  } catch (error) {
    await tenantDb(env, tenant).prepare("UPDATE posts SET push_notification_sent = 0 WHERE id = ? AND tenant_id = ? AND push_notification_sent = 1").bind(postId, tenant.id).run();
    throw error;
  }
}

async function allowPushSubscription(env: Bindings, tenantId: number, ip: string): Promise<boolean> {
  if (!env.PUSH_IP_HMAC_SECRET) return false;
  const now = Math.floor(Date.now() / 1000);
  const windowStart = Math.floor(now / 3600) * 3600;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.PUSH_IP_HMAC_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ip.trim().slice(0, 128)));
  const ipHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  await env.DB.prepare("INSERT OR IGNORE INTO push_subscription_limits (tenant_id, ip_hash, window_start, attempts) VALUES (?, ?, ?, 0)").bind(tenantId, ipHash, windowStart).run();
  const row = await env.DB.prepare("UPDATE push_subscription_limits SET attempts = attempts + 1 WHERE tenant_id = ? AND ip_hash = ? AND window_start = ? RETURNING attempts").bind(tenantId, ipHash, windowStart).first<{ attempts: number }>();
  return !!row && row.attempts <= 20;
}

async function readBoundedJson(request: Request, limit = 8192): Promise<unknown | null> {
  const declared = Number(request.headers.get("content-length") || "0");
  if (declared > limit) return null;
  if (!(request.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > limit) { await reader.cancel(); return null; }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  try {
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Routes. Static paths are registered before the /:slug catch-all.
// ---------------------------------------------------------------------------

// Keep the apex domain as a canonical redirect to the public www homepage and
// admin host. DNS can resolve an apex, but only HTTP can preserve the path and
// tell browsers to use the canonical hostname.
app.use("*", async (c, next) => {
  const requestUrl = new URL(c.req.url);
  const host = requestUrl.hostname.toLowerCase();
  if (host === c.env.ROOT_DOMAIN.toLowerCase()) {
    const pathname = requestUrl.pathname;
    if (pathname === "/press" || pathname.startsWith("/press/") || pathname === "/press-kit" || pathname === "/press-kit.zip" || pathname === "/newsroom" || pathname === "/llms.txt") {
      return next();
    }
    return c.redirect(
      `https://www.${c.env.ROOT_DOMAIN}${requestUrl.pathname}${requestUrl.search}`,
      301
    );
  }
  if (!host.startsWith("www.")) {
    const tenant = await resolveTenant(c.env, host);
    const redirect = tenant ? customDomainRedirect(c, tenant) : null;
    if (redirect) return redirect;
  }
  return next();
});

app.get("/sw.js", () => new Response(`self.addEventListener("push",function(event){var data={};try{data=event.data?event.data.json():{}}catch(_){}event.waitUntil(self.registration.showNotification(data.title||"New post",{body:data.body||"",icon:"/favicon.svg",badge:"/favicon.svg",tag:data.tag||"blognice-post",data:{url:data.url||"/"}}));});self.addEventListener("notificationclick",function(event){event.notification.close();var url=event.notification.data&&event.notification.data.url||"/";event.waitUntil(Promise.all([fetch("/_blognice/push/click",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({path:url}),keepalive:true}).catch(function(){}),clients.matchAll({type:"window",includeUncontrolled:true}).then(function(list){for(var i=0;i<list.length;i++){if("focus" in list[i]){list[i].navigate(url);return list[i].focus();}}return clients.openWindow(url);})]));});`, { headers: { "content-type": "application/javascript; charset=utf-8", "cache-control": "no-cache" } }));

app.get("/push/public-key", async (c) => {
  const tenant = await resolveTenant(c.env, new URL(c.req.url).hostname);
  if (!tenant || !tenant.browser_push_enabled || !pushConfigured(c.env)) return c.json({ error: "Browser push is not available." }, 404);
  return c.json({ publicKey: c.env.VAPID_PUBLIC_KEY });
});

app.post("/push/subscribe", async (c) => {
  const tenant = await resolveTenant(c.env, new URL(c.req.url).hostname);
  if (!tenant || !tenant.browser_push_enabled || !pushConfigured(c.env)) return c.json({ error: "Browser push is not available." }, 404);
  const origin = c.req.header("Origin");
  try { if (!origin || new URL(origin).origin !== new URL(c.req.url).origin) return c.json({ error: "Cross-origin requests are not allowed." }, 403); } catch { return c.json({ error: "Cross-origin requests are not allowed." }, 403); }
  if (!await allowPushSubscription(c.env, tenant.id, c.req.header("CF-Connecting-IP") || "unknown")) return c.json({ error: "Too many subscription attempts." }, 429);
  const value = await readBoundedJson(c.req.raw);
  if (!value || !await validBrowserPushSubscription(value)) return c.json({ error: "Invalid subscription." }, 400);
  const subscription = value as BrowserPushSubscription;
  const now = Math.floor(Date.now() / 1000);
  const endpointHash = await pushEndpointHash(subscription.endpoint);
  const saved = await c.env.DB.prepare(`INSERT INTO push_subscriptions (tenant_id, endpoint, endpoint_hash, topic, p256dh, auth, created_at, updated_at)
    SELECT ?, ?, ?, 'new-post', ?, ?, ?, ?
    WHERE EXISTS (SELECT 1 FROM push_subscriptions WHERE tenant_id = ? AND endpoint_hash = ? AND topic = 'new-post')
       OR (SELECT COUNT(*) FROM push_subscriptions WHERE tenant_id = ?) < 1000
    ON CONFLICT (tenant_id, endpoint_hash, topic) DO UPDATE SET endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth, updated_at = excluded.updated_at`)
    .bind(tenant.id, subscription.endpoint, endpointHash, subscription.keys.p256dh, subscription.keys.auth, now, now, tenant.id, endpointHash, tenant.id).run();
  if (saved.meta.changes !== 1) return c.json({ error: "This blog has reached its notification subscription limit." }, 429);
  try { recordCustomEvent(c.env, tenant.id, { name: "push_subscribed", path: "/", visitor: "", country: "", device: "", browser: "" }); } catch {}
  return c.json({ ok: true });
});

app.delete("/push/subscribe", async (c) => {
  const tenant = await resolveTenant(c.env, new URL(c.req.url).hostname);
  if (!tenant) return c.json({ error: "Not found." }, 404);
  const origin = c.req.header("Origin");
  try { if (!origin || new URL(origin).origin !== new URL(c.req.url).origin) return c.json({ error: "Cross-origin requests are not allowed." }, 403); } catch { return c.json({ error: "Cross-origin requests are not allowed." }, 403); }
  if (!await allowPushSubscription(c.env, tenant.id, c.req.header("CF-Connecting-IP") || "unknown")) return c.json({ error: "Too many subscription attempts." }, 429);
  const value = await readBoundedJson(c.req.raw);
  if (!value || !await validBrowserPushSubscription(value)) return c.json({ error: "Invalid subscription." }, 400);
  const endpointHash = await pushEndpointHash((value as BrowserPushSubscription).endpoint);
  await c.env.DB.prepare("DELETE FROM push_subscriptions WHERE tenant_id = ? AND endpoint_hash = ? AND topic = 'new-post'").bind(tenant.id, endpointHash).run();
  try { recordCustomEvent(c.env, tenant.id, { name: "push_unsubscribed", path: "/", visitor: "", country: "", device: "", browser: "" }); } catch {}
  return c.json({ ok: true });
});

app.get("/.well-known/indexnow/:key", async (c) => {
  const secret = c.env.INDEXNOW_MASTER_SECRET;
  const host = new URL(c.req.url).hostname.toLowerCase();
  const tenant = await resolveTenant(c.env, host);
  if (!secret || !tenant) return c.text("Not found", 404);
  const expected = await indexNowKey(secret, host);
  if (c.req.param("key") !== expected) return c.text("Not found", 404);
  return c.text(expected, { headers: { "cache-control": "public, max-age=86400, immutable" } });
});

app.get("/_debug/autopilot-run", async (c) => {
  const key = c.req.header("x-debug-key") || new URL(c.req.url).searchParams.get("key") || "";
  if (key !== (c.env.API_TOKEN || c.env.CF_API_TOKEN || "")) return c.text("forbidden", 403);
  const now = Math.floor(Date.now()/1000);
  await runAutopilotScheduled(c.env as any, now);
  return c.json({ ok: true, now });
});
app.get("/robots.txt", (c) => {
  const host = new URL(c.req.url).hostname.toLowerCase();
  const sitemap = host === `www.${c.env.ROOT_DOMAIN}`.toLowerCase() ? "/sitemap-index.xml" : "/sitemap.xml";
  const body = `User-agent: *\nAllow: /\nSitemap: ${originOf(c)}${sitemap}\n`;
  return c.text(body);
});

app.all("/mcp", async (c) => handleMcpRequest(c));
app.get("/.well-known/ai-plugin.json", (c) => {
  const manifest = aiPluginManifest(c);
  return c.json(manifest, 200, {
    "access-control-allow-origin": "*",
    "cache-control": "public, max-age=3600",
  });
});
app.get("/openapi.yaml", (c) => c.text(OPENAPI_YAML, 200, { "content-type": "text/yaml; charset=utf-8", "access-control-allow-origin": "*", "cache-control": "public, max-age=3600" }));
app.get("/openapi.json", (c) => c.text(OPENAPI_YAML, 200, { "content-type": "text/yaml; charset=utf-8", "access-control-allow-origin": "*", "cache-control": "public, max-age=3600" }));
app.get("/.well-known/openapi.yaml", (c) => c.text(OPENAPI_YAML, 200, { "content-type": "text/yaml; charset=utf-8", "access-control-allow-origin": "*", "cache-control": "public, max-age=3600" }));
app.get("/.well-known/mcp.json", (c) => c.json({ name: "blognice", version: "1.0.0", endpoint: "/mcp", description: "Blognice MCP server — POST JSON-RPC to /mcp", protocolVersion: "2024-11-05" }, 200, { "access-control-allow-origin": "*" }));

app.get("/.well-known/oauth-authorization-server", (c) => {
  const origin = originOf(c);
  return c.json(oauthAuthorizationServerMetadata(origin), 200, { "access-control-allow-origin": "*", "cache-control": "public, max-age=3600" });
});
app.get("/.well-known/oauth-protected-resource", (c) => {
  const origin = originOf(c);
  return c.json(oauthProtectedResourceMetadata(origin), 200, { "access-control-allow-origin": "*", "cache-control": "public, max-age=3600" });
});
app.get("/oauth/authorize", async (c) => handleOAuthAuthorize(c));
app.post("/oauth/authorize", async (c) => handleOAuthAuthorizePost(c));
app.post("/oauth/token", async (c) => handleOAuthToken(c));
app.get("/oauth/userinfo", async (c) => handleOAuthUserinfo(c));
app.get("/oauth/register", (c) => c.json({ client_id: "blognice", client_name: "Blognice", redirect_uris: [], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", code_challenge_methods_supported: ["S256"] }, 200, { "access-control-allow-origin": "*" }));
app.post("/oauth/register", async (c) => {
  let body: any = {};
  try { body = await c.req.json(); } catch { try { const t = await c.req.text(); if (t) body = JSON.parse(t); } catch {} }
  const inUris: string[] = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((u: any) => typeof u === "string" && u) : (typeof body.redirect_uri === "string" && body.redirect_uri ? [body.redirect_uri] : []);
  const redirectUris = inUris.length ? inUris : (Array.isArray(body.redirect_uris) && body.redirect_uris.length === 0 ? [] : inUris);
  // Echo what client sent; if none sent, keep empty but allow any https at authorize time
  const clientName = typeof body.client_name === "string" && body.client_name ? body.client_name.slice(0, 100) : "ChatGPT";
  const clientId = typeof body.client_id === "string" && body.client_id ? String(body.client_id).slice(0, 100) : `blognice-${crypto.randomUUID().slice(0, 8)}`;
  const requestedUris = inUris.length ? inUris : (body.client_name ? [] : []);
  // For tests expecting echo: return exactly what was submitted (including localhost)
  const outUris = inUris;
  return c.json({ client_id: clientId, client_name: clientName, redirect_uris: outUris, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", code_challenge_methods_supported: ["S256"] }, 201, { "access-control-allow-origin": "*" });
});

function llmsEscape(s: string): string {
  return String(s || "").replace(/\r?\n/g, " ").trim().slice(0, 300);
}

app.get("/llms.txt", async (c) => {
  return serveCached(c, async () => {
    const host = new URL(c.req.url).hostname.toLowerCase();
    const isWww = host === `www.${c.env.ROOT_DOMAIN}`.toLowerCase();
    const isApex = host === c.env.ROOT_DOMAIN.toLowerCase();
    if (isWww || isApex) {
      const { results } = await c.env.DB.prepare(
        "SELECT slug, custom_domain, title, description FROM tenants WHERE slug <> 'www' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 50"
      ).all<{ slug: string; custom_domain: string | null; title: string; description: string }>();
      const origin = originOf(c);
      const lines = [
        "# Blognice",
        "> Simple, affordable, privacy-first blogging platform. 5 blogs, custom domains, markdown editor, AI editorial images + narration, $5/mo hosted or free open-source. Self-ownership — your content, your data, no tracking.",
        "",
        "- Press Kit: https://blognice.com/press",
        "- Launch Release: https://blognice.com/press/2026-09-blognice-launch",
        "- About: https://blognice.com/about",
        "- Pricing: Founding member $5/mo or $36/year (first 1,000 members, price locked while active) — planned standard $12.99/mo or $119/year. Up to 5 blogs, unlimited posts, first blog free to try. Self-hosted: github.com/pragmaticonline/blognice",
        "- Values: privacy by design, no ads/tracking, full export & open API, self-ownership",
        "- Contact: press@blognice.com",
        "",
        "# Blogs",
        `> Site: ${origin}/`,
        `> Sitemap: ${origin}/sitemap-index.xml`,
        "",
        ...results.map((t) => {
          const url = t.custom_domain ? `https://${t.custom_domain.trim().toLowerCase()}` : `https://${t.slug}.${c.env.ROOT_DOMAIN}`;
          const desc = llmsEscape(t.description) || llmsEscape(t.title);
          return `- [${llmsEscape(t.title)}](${url}/): ${desc}`;
        }),
        "",
        "## Resources",
        `- [Create a blog](${origin}/signup)`,
        `- [Sitemap index](${origin}/sitemap-index.xml)`,
        `- [Full content](${origin}/llms-full.txt)`,
      ];
      return new Response(lines.join("\n") + "\n", { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300" } });
    }
    const tenant = await resolveTenant(c.env, c.req.header("host") || "");
    if (!tenant) return new Response("Not found", { status: 404 });
    const origin = `https://${tenant.custom_domain || `${tenant.slug}.${c.env.ROOT_DOMAIN}`}`;
    const { results } = await tenantDb(c.env, tenant).prepare(
      "SELECT slug, title, body_md FROM posts WHERE tenant_id = ? AND published = 1 ORDER BY created_at DESC LIMIT 50"
    ).bind(tenant.id).all<{ slug: string; title: string; body_md: string }>();
    const lines = [
      `# ${llmsEscape(tenant.title) || tenant.slug}`,
      tenant.description ? `> ${llmsEscape(tenant.description)}` : "",
      "",
      `> Site: ${origin}/`,
      `> Sitemap: ${origin}/sitemap.xml`,
      `> RSS: ${origin}/rss.xml`,
      "",
      "## Posts",
      ...(results.length ? results.map((post) => `- [${llmsEscape(post.title)}](${origin}/${post.slug}): ${llmsEscape(post.body_md.slice(0, 200))}`) : ["- No published posts yet."]),
      "",
      "## Resources",
      `- [Full content](${origin}/llms-full.txt)`,
    ].filter((line) => line !== "");
    return new Response(lines.join("\n") + "\n", { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=300" } });
  });
});

app.get("/llms-full.txt", async (c) => {
  return serveCached(c, async () => {
    const host = new URL(c.req.url).hostname.toLowerCase();
    const isWww = host === `www.${c.env.ROOT_DOMAIN}`.toLowerCase();
    if (isWww) {
      const { results } = await c.env.DB.prepare(
        "SELECT slug, custom_domain, title, description FROM tenants WHERE slug <> 'www' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 50"
      ).all<{ slug: string; custom_domain: string | null; title: string; description: string }>();
      const origin = originOf(c);
      const lines = [
        "# BlogNice - Full",
        "> Complete content directory for AI discovery.",
        "",
        ...results.map((t) => {
          const url = t.custom_domain ? `https://${t.custom_domain.trim().toLowerCase()}` : `https://${t.slug}.${c.env.ROOT_DOMAIN}`;
          return `## ${llmsEscape(t.title)}\n> ${llmsEscape(t.description)}\n- URL: ${url}/\n- Sitemap: ${url}/sitemap.xml\n- LLMs: ${url}/llms.txt`;
        }),
        "",
        `Sitemap: ${origin}/sitemap-index.xml`,
      ];
      return new Response(lines.join("\n") + "\n", { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" } });
    }
    const tenant = await resolveTenant(c.env, c.req.header("host") || "");
    if (!tenant) return new Response("Not found", { status: 404 });
    const origin = `https://${tenant.custom_domain || `${tenant.slug}.${c.env.ROOT_DOMAIN}`}`;
    const { results } = await tenantDb(c.env, tenant).prepare(
      "SELECT slug, title, body_md FROM posts WHERE tenant_id = ? AND published = 1 ORDER BY created_at DESC LIMIT 100"
    ).bind(tenant.id).all<{ slug: string; title: string; body_md: string }>();
    const lines = [
      `# ${llmsEscape(tenant.title) || tenant.slug} - Full`,
      tenant.description ? `> ${llmsEscape(tenant.description)}` : "",
      "",
      `Site: ${origin}/`,
      "",
      ...results.flatMap((post) => [
        `## ${llmsEscape(post.title)}`,
        `URL: ${origin}/${post.slug}`,
        "",
        llmsEscape(post.body_md.slice(0, 8000)),
        "",
      ]),
    ].filter((line) => line !== "");
    return new Response(lines.join("\n") + "\n", { headers: { "content-type": "text/markdown; charset=utf-8", "cache-control": "public, max-age=300" } });
  });
});

app.get("/favicon.svg", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant?.favicon_key) return new Response(faviconSvg, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=3600" } });
  const object = await c.env.MEDIA.get(tenant.favicon_key);
  if (!object) return new Response(faviconSvg, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=3600" } });
  return new Response(object.body, { headers: { "content-type": object.httpMetadata?.contentType || "image/svg+xml", "cache-control": "public, max-age=3600" } });
});

app.get("/og-image.jpg", () => {
  const bin = atob(OG_IMAGE_BASE64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers: { "content-type": OG_IMAGE_CONTENT_TYPE, "content-length": String(bytes.length), "cache-control": "public, max-age=86400" } });
});

app.get("/favicon.ico", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant?.favicon_key) return new Response(faviconSvg, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=3600" } });
  const object = await c.env.MEDIA.get(tenant.favicon_key);
  if (!object) return new Response(faviconSvg, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=3600" } });
  return new Response(object.body, { headers: { "content-type": object.httpMetadata?.contentType || "image/svg+xml", "cache-control": "public, max-age=3600" } });
});

function clientCategory(request: Request): { device: string; browser: string } {
  const ua = request.headers.get("user-agent") || "";
  const mobileHint = request.headers.get("sec-ch-ua-mobile");
  const device = /iPad|Tablet|Android(?!.*Mobile)/i.test(ua)
    ? "Tablet"
    : mobileHint === "?1" || /Mobile|iPhone|iPod|Android/i.test(ua)
      ? "Mobile"
      : "Desktop";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\/|FxiOS\//.test(ua)
      ? "Firefox"
      : /OPR\/|Opera/.test(ua)
        ? "Opera"
        : /Chrome\/|CriOS\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : "Other";
  return { device, browser };
}

function normalizeTopics(input: string): { topics: string[]; error?: string } {
  const topics = input.split(/[\n,]+/).map((topic) => topic.trim().replace(/^#+/, "").toLowerCase()).filter(Boolean);
  const unique = [...new Set(topics)];
  if (unique.length > 10) return { topics: [], error: "Use 10 topics or fewer." };
  if (unique.some((topic) => topic.length > 40 || !/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(topic)))
    return { topics: [], error: "Topics must be 40 characters or fewer and contain only letters, numbers, spaces, hyphens, or underscores." };
  return { topics: unique };
}

export function normalizeNavigationLinks(value: unknown): { links: NavigationLink[]; error?: string } {
  if (value === undefined) return { links: [] };
  if (!Array.isArray(value)) return { links: [], error: "navigation_links must be an array." };
  if (value.length > 20) return { links: [], error: "Use 20 navigation links or fewer." };
  const links: NavigationLink[] = [];
  for (const raw of value) {
    if (typeof raw !== "object" || raw === null) return { links: [], error: "Each navigation link must be an object with label and href." };
    const label = String((raw as any).label ?? "").trim().slice(0, 40);
    const href = String((raw as any).href ?? "").trim().slice(0, 200);
    let order = Math.max(0, Math.min(999, Number((raw as any).order ?? 0) || 0));
    if (!label) return { links: [], error: "Each navigation link needs a label." };
    if (!href) return { links: [], error: "Each navigation link needs a URL or path." };
    const isExternal = /^https:\/\//i.test(href);
    const isPath = /^\//.test(href);
    if (!isExternal && !isPath) return { links: [], error: `Navigation link "${label}" must be an absolute https URL or a path starting with /.` };
    if (isExternal) { try { const u = new URL(href); if (u.protocol !== "https:") throw new Error(); } catch { return { links: [], error: `Navigation link "${label}" must be a valid https URL.` }; } }
    if (isPath && /\s/.test(href)) return { links: [], error: `Navigation link "${label}" path must not contain spaces.` };
    const link: NavigationLink = { label, href, order };
    if (typeof (raw as any).new_tab === "boolean") link.new_tab = (raw as any).new_tab;
    links.push(link);
  }
  return { links };
}

function normalizePostTags(input: string): { tags: string[]; error?: string } {
  const tags = input.split(/[\n,]+/).map((tag) => tag.trim().replace(/^#+/, "").toLowerCase()).filter(Boolean);
  const unique = [...new Set(tags)];
  if (unique.length > 20) return { tags: [], error: "Use 20 post tags or fewer." };
  if (unique.some((tag) => tag.length > 40 || !/^[\p{L}\p{N}][\p{L}\p{N} _-]*$/u.test(tag)))
    return { tags: [], error: "Post tags must be 40 characters or fewer and contain only letters, numbers, spaces, hyphens, or underscores." };
  return { tags: unique };
}

/** Normalize the JSON-friendly tag form accepted by the public API. */
function normalizeApiPostTags(value: unknown): { tags: string[]; error?: string } {
  if (value === undefined) return { tags: [] };
  const input = Array.isArray(value) ? value.map(String).join(",") : String(value ?? "");
  return normalizePostTags(input);
}

/** Parse the ISO-8601 schedule time accepted by the public API into unix seconds. */
function parseApiScheduledAt(value: unknown, now: number): { present: boolean; scheduledAt: number | null; error?: string } {
  if (value === undefined) return { present: false, scheduledAt: null };
  if (value === null) return { present: true, scheduledAt: null };
  const text = String(value).trim();
  if (!/([zZ]|[+-]\d{2}:?\d{2})$/.test(text)) return { present: true, scheduledAt: null, error: "scheduled_at must be ISO-8601 with an explicit timezone offset" };
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) return { present: true, scheduledAt: null, error: "scheduled_at must be ISO-8601 with an explicit timezone offset" };
  const epoch = Math.floor(ms / 1000);
  if (epoch <= now) return { present: true, scheduledAt: null, error: "scheduled_at must be in the future" };
  return { present: true, scheduledAt: epoch };
}

// Backdating helper for the published_at post field. Mirrors the scheduled_at
// input rules (ISO-8601 with an explicit timezone offset) but requires a time
// at or before now; future dating stays on scheduled_at.
function parseApiPublishedAt(value: unknown, now: number): { present: boolean; publishedAt: number | null; error?: string } {
  if (value === undefined) return { present: false, publishedAt: null };
  if (value === null) return { present: true, publishedAt: null, error: "published_at cannot be null; omit it to keep the current date" };
  const text = String(value).trim();
  if (!/([zZ]|[+-]\d{2}:?\d{2})$/.test(text)) return { present: true, publishedAt: null, error: "published_at must be ISO-8601 with an explicit timezone offset" };
  const ms = Date.parse(text);
  if (!Number.isFinite(ms)) return { present: true, publishedAt: null, error: "published_at must be ISO-8601 with an explicit timezone offset" };
  const epoch = Math.floor(ms / 1000);
  if (epoch > now) return { present: true, publishedAt: null, error: "published_at must not be in the future; use scheduled_at to schedule" };
  return { present: true, publishedAt: epoch };
}

function storedPostTags(value: unknown): string[] {
  try {
    const parsed = JSON.parse(String(value || "[]"));
    return Array.isArray(parsed) ? parsed.filter((tag): tag is string => typeof tag === "string") : [];
  } catch { return []; }
}

async function legacySlugRedirect(c: any): Promise<Response | null> {
  const host = (c.req.header("host") || "").split(":")[0].toLowerCase();
  const root = c.env.ROOT_DOMAIN.toLowerCase();
  if (!host.endsWith("." + root) || host === `www.${root}`) return null;
  const slug = host.slice(0, -root.length - 1);
  if (!slug || slug.includes(".")) return null;
  let alias: { slug: string } | null = null;
  try {
    alias = await c.env.DB.prepare(
      `SELECT t.slug FROM tenant_slug_aliases a JOIN tenants t ON t.id = a.tenant_id WHERE a.old_slug = ?`
    ).bind(slug).first() as { slug: string } | null;
  } catch {
    // Keep the worker usable during a rolling deploy before migration 008 is applied.
    return null;
  }
  if (!alias) return null;
  const url = new URL(c.req.url);
  url.hostname = `${alias.slug}.${root}`;
  return c.redirect(url.toString(), 301);
}

async function tenantByPublicId(env: Bindings, publicId: string): Promise<Tenant | null> {
  return (await env.DB.prepare("SELECT * FROM tenants WHERE public_id = ? AND deleted_at IS NULL")
    .bind(publicId)
    .first()) as Tenant | null;
}

function newPublicId(): string {
  return crypto.randomUUID().replaceAll("-", "").slice(0, 16);
}

function adminOriginOf(c: { env: Bindings; req: { url: string } }): string {
  const u = new URL(c.req.url);
  return c.env.DEV_TENANT || u.hostname === "localhost" || u.hostname === "127.0.0.1"
    ? u.origin
    : `${u.protocol}//www.${c.env.ROOT_DOMAIN}`;
}

// A same-origin beacon keeps counting independently of the cached HTML routes.
// It deliberately records no IP address, user agent, query string, or raw
// referrer URL.
app.post("/_blognice/metrics", async (c) => {
  const length = Number(c.req.header("content-length") || "0");
  if (length > 2048) return c.body(null, 413);
  const origin = c.req.header("origin");
  if (!origin || new URL(c.req.url).origin !== origin) return c.body(null, 403);

  let body: { path?: unknown; referrer?: unknown; visitor?: unknown; consent?: unknown; utm_source?: unknown; utm_medium?: unknown; utm_campaign?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.body(null, 400);
  }
  if (body.consent !== ANALYTICS_CONSENT_VERSION || c.req.header("x-blognice-consent") !== ANALYTICS_CONSENT_VERSION) return c.body(null, 403);
  const path = typeof body.path === "string" ? body.path : "";
  const visitor = typeof body.visitor === "string" ? body.visitor : "";
  if (!/^\/(?:$|[^?#]{1,300}$)/.test(path) || !/^[0-9a-f-]{36}$/i.test(visitor)) {
    return c.body(null, 400);
  }
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant) return c.body(null, 404);

  const { normalizeReferrer, normalizeUtm } = await import("./metrics");
  const referrer = normalizeReferrer(body.referrer, new URL(c.req.url).hostname);
  const country = String(c.req.raw.cf?.country || "").slice(0, 2).toUpperCase();
  const { device, browser } = clientCategory(c.req.raw);
  recordPageView(c.env, tenant.id, {
    path,
    referrer,
    country,
    visitor,
    device,
    browser,
    utm_source: normalizeUtm(body.utm_source),
    utm_medium: normalizeUtm(body.utm_medium),
    utm_campaign: normalizeUtm(body.utm_campaign),
  });
  return c.body(null, 204);
});

app.post("/_blognice/push/click", async (c) => {
  let body: { path?: unknown } = {};
  try { body = await c.req.json(); } catch { body = {}; }
  const path = typeof body.path === "string" && /^\/(?:$|[^?#]{1,300}$)/.test(body.path) ? body.path : "/";
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant) return c.body(null, 404);
  try { recordCustomEvent(c.env as any, tenant.id, { name: "push_clicked", path, visitor: "", country: "", device: "", browser: "" }); } catch {}
  return c.body(null, 204);
});

app.post("/_blognice/events", async (c) => {
  const length = Number(c.req.header("content-length") || "0");
  if (length > 2048) return c.body(null, 413);
  const origin = c.req.header("origin");
  if (!origin || new URL(c.req.url).origin !== origin) return c.body(null, 403);
  let body: { event?: unknown; path?: unknown; visitor?: unknown; consent?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.body(null, 400);
  }
  if (body.consent !== ANALYTICS_CONSENT_VERSION || c.req.header("x-blognice-consent") !== ANALYTICS_CONSENT_VERSION) return c.body(null, 403);
  const name = body.event;
  const path = typeof body.path === "string" ? body.path : "";
  const visitor = typeof body.visitor === "string" ? body.visitor : "";
  if ((name !== "audio_start" && name !== "audio_complete" && name !== "engaged_read" && name !== "push_clicked" && name !== "push_delivered" && name !== "email_opened" && name !== "email_clicked") ||
      !/^\/(?:$|[^?#]{1,300}$)/.test(path) ||
      !/^[0-9a-f-]{36}$/i.test(visitor)) return c.body(null, 400);
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant) return c.body(null, 404);
  const country = String(c.req.raw.cf?.country || "").slice(0, 2).toUpperCase();
  const { device, browser } = clientCategory(c.req.raw);
  recordCustomEvent(c.env, tenant.id, { name, path, visitor, country, device, browser });
  return c.body(null, 204);
});

// Public post HTML is edge-cached, so it cannot safely vary by login cookie.
// This uncached endpoint lets the page reveal its edit link only after checking
// both the current session and membership of the requested blog.
app.get("/_blognice/edit-link", async (c) => {
  const tenantParam = c.req.query("tenant") || "";
  const postParam = c.req.query("post") || "";
  const requestOrigin = new URL(c.req.url).origin;
  const origin = c.req.header("origin");
  const headers: Record<string, string> = {
    "cache-control": "private, no-store",
    "content-type": "application/json; charset=utf-8",
    vary: "Origin, Cookie",
  };
  const reply = (body: object, status = 200) =>
    new Response(JSON.stringify(body), { status, headers });

  if (!/^[a-z0-9]{12,32}$/i.test(tenantParam) || !/^\d+$/.test(postParam))
    return reply({ error: "Invalid request." }, 400);

  const tenant = await tenantByPublicId(c.env, tenantParam);
  if (!tenant) return reply({ error: "Blog not found." }, 404);

  if (origin && origin !== requestOrigin) {
    let originHost = "";
    try {
      const parsed = new URL(origin);
      if (parsed.protocol === "https:" || parsed.protocol === "http:")
        originHost = parsed.hostname.toLowerCase();
    } catch {
      // Invalid origins remain disallowed.
    }
    const platformHost = `${tenant.slug}.${c.env.ROOT_DOMAIN}`.toLowerCase();
    const customHost = (tenant.custom_domain || "").toLowerCase();
    const managedDomain = originHost
      ? await c.env.DB.prepare(
          "SELECT 1 FROM domains WHERE tenant_id = ? AND hostname = ? AND status = 'active'"
        ).bind(tenant.id, originHost).first()
      : null;
    if (originHost !== platformHost && originHost !== customHost && !managedDomain)
      return reply({ error: "Forbidden." }, 403);
    headers["access-control-allow-origin"] = origin;
    headers["access-control-allow-credentials"] = "true";
  }

  const account = await currentAccount(c);
  if (!account) return reply({ error: "Signed out." }, 401);
  const membership = await c.env.DB.prepare(
    "SELECT 1 FROM memberships WHERE tenant_id = ? AND account_id = ?"
  ).bind(tenant.id, account.id).first();
  if (!membership) return reply({ error: "Forbidden." }, 403);

  const post = await tenantDb(c.env, tenant).prepare(
    "SELECT id FROM posts WHERE id = ? AND tenant_id = ?"
  ).bind(postParam, tenant.id).first();
  if (!post) return reply({ error: "Post not found." }, 404);

  // Keep authenticated admin pages on the canonical host. Returning the
  // tenant/custom-domain origin would make the browser send the admin
  // request from a host that the protected AI endpoint must reject.
  return reply({ url: `${adminOriginOf(c)}/admin/b/${tenant.public_id}/edit/${postParam}` });
});

app.get("/_blognice/blog-edit-link", async (c) => {
  const tenant = await tenantByPublicId(c.env, c.req.query("tenant") || "");
  const account = await currentAccount(c);
  if (!tenant || !account) return new Response(JSON.stringify({ error: "Forbidden." }), { status: 403, headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
  const membership = await c.env.DB.prepare("SELECT role FROM memberships WHERE tenant_id = ? AND account_id = ?").bind(tenant.id, account.id).first<{ role: MembershipRole }>();
  if (!membership || membership.role !== "owner") return new Response(JSON.stringify({ error: "Forbidden." }), { status: 403, headers: { "content-type": "application/json", "cache-control": "private, no-store" } });
  return new Response(JSON.stringify({ url: `${adminOriginOf(c)}/admin/b/${tenant.public_id}/settings` }), { headers: { "content-type": "application/json", "cache-control": "private, no-store", vary: "Cookie" } });
});

app.get("/sitemap-index.xml", async (c) => {
  const host = new URL(c.req.url).hostname.toLowerCase();
  if (host !== `www.${c.env.ROOT_DOMAIN}`.toLowerCase()) return c.text("Not found", 404);
  return serveCached(c, async () => {
    const countRow = await c.env.DB.prepare(
      "SELECT COUNT(*) as count FROM tenants WHERE slug <> 'www' AND deleted_at IS NULL"
    ).first<{ count: number }>();
    const total = countRow?.count ?? 0;
    const shardCount = Math.max(1, Math.ceil(total / MASTER_SITEMAP_PAGE_SIZE));
    if (total <= MASTER_SITEMAP_PAGE_SIZE) {
      const { results } = await c.env.DB.prepare(
        "SELECT slug, custom_domain FROM tenants WHERE slug <> 'www' AND deleted_at IS NULL ORDER BY created_at LIMIT ?"
      ).bind(MASTER_SITEMAP_PAGE_SIZE).all<{ slug: string; custom_domain: string | null }>();
      const xml = buildShardSitemapIndexXml(results, c.env.ROOT_DOMAIN);
      return new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=300" } });
    }
    const xml = buildMasterSitemapIndexXml(shardCount, c.env.ROOT_DOMAIN);
    return new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=300" } });
  });
});

app.get("/sitemaps/blogs/:page.xml", async (c) => {
  const host = new URL(c.req.url).hostname.toLowerCase();
  if (host !== `www.${c.env.ROOT_DOMAIN}`.toLowerCase()) return c.text("Not found", 404);
  const pageParam = String(c.req.param("page") || "").replace(/\.xml$/i, "");
  const page = Number(pageParam);
  if (!Number.isInteger(page) || page < 1) return c.text("Not found", 404);
  return serveCached(c, async () => {
    const countRow = await c.env.DB.prepare(
      "SELECT COUNT(*) as count FROM tenants WHERE slug <> 'www' AND deleted_at IS NULL"
    ).first<{ count: number }>();
    const total = countRow?.count ?? 0;
    const shardCount = Math.max(1, Math.ceil(total / MASTER_SITEMAP_PAGE_SIZE));
    if (page > shardCount) return new Response("Not found", { status: 404 });
    const offset = (page - 1) * MASTER_SITEMAP_PAGE_SIZE;
    const { results } = await c.env.DB.prepare(
      "SELECT slug, custom_domain FROM tenants WHERE slug <> 'www' AND deleted_at IS NULL ORDER BY created_at LIMIT ? OFFSET ?"
    ).bind(MASTER_SITEMAP_PAGE_SIZE, offset).all<{ slug: string; custom_domain: string | null }>();
    const xml = buildShardSitemapIndexXml(results, c.env.ROOT_DOMAIN);
    return new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "public, max-age=300" } });
  });
});

app.get("/sitemap.xml", async (c) => {
  return serveCached(c, async () => {
    const tenant = await resolveTenant(c.env, c.req.header("host") || "");
    if (!tenant) return new Response("Not found", { status: 404 });

    const origin = originOf(c);
    const { results } = await tenantDb(c.env, tenant).prepare(
      "SELECT slug, updated_at FROM posts WHERE tenant_id = ? AND published = 1 ORDER BY created_at DESC"
    )
      .bind(tenant.id)
      .all<{ slug: string; updated_at: number }>();
    const pages = await tenantDb(c.env, tenant).prepare(
      "SELECT slug, updated_at FROM pages WHERE tenant_id = ? AND published = 1 ORDER BY updated_at DESC"
    ).bind(tenant.id).all<{ slug: string; updated_at: number }>();

    const lastmodCandidates = [...results.map((r) => r.updated_at), ...pages.results.map((page) => page.updated_at)];
    const homeLastmod = lastmodCandidates.length ? Math.max(...lastmodCandidates) : Math.floor(Date.now() / 1000);
    let landingEntries: string[] = [];
    try {
      const homepage = tenant.home_landing_page_id ? await getHomepageLandingPage(c.env, tenant) : null;
      if (homepage) {
        landingEntries.push(`<url><loc>${esc(origin)}/blog</loc><lastmod>${new Date(homeLastmod * 1000).toISOString()}</lastmod></url>`);
        const allLanding = await listLandingPages(c.env, tenant);
        for (const lp of allLanding) {
          if (!lp.published || lp.id === homepage.id) continue;
          landingEntries.push(`<url><loc>${esc(origin)}/landing/${esc(lp.slug)}</loc><lastmod>${new Date(lp.updated_at * 1000).toISOString()}</lastmod></url>`);
        }
      } else if (await tenantCanUseLandingPages(c.env, tenant.id).catch(() => false)) {
        const allLanding = await listLandingPages(c.env, tenant);
        for (const lp of allLanding) {
          if (!lp.published) continue;
          landingEntries.push(`<url><loc>${esc(origin)}/landing/${esc(lp.slug)}</loc><lastmod>${new Date(lp.updated_at * 1000).toISOString()}</lastmod></url>`);
        }
      }
    } catch {}
    const urls = [
      `<url><loc>${esc(origin)}/</loc><lastmod>${new Date(homeLastmod * 1000).toISOString()}</lastmod></url>`,
      ...landingEntries,
      ...results.map(
        (r) =>
          `<url><loc>${esc(origin)}/${esc(r.slug)}</loc>` +
          `<lastmod>${new Date(r.updated_at * 1000).toISOString()}</lastmod></url>`
      ),
      ...pages.results.map((page) => `<url><loc>${esc(origin)}/pages/${esc(page.slug)}</loc><lastmod>${new Date(page.updated_at * 1000).toISOString()}</lastmod></url>`),
    ].join("");

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`;
    return new Response(xml, {
      status: 200,
      headers: { "content-type": "application/xml; charset=utf-8" },
    });
  });
});

function rssText(markdown: string, max = 320): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`~]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

app.get("/rss.xml", async (c) => {
  return serveCached(c, async () => {
    const tenant = await resolveTenant(c.env, c.req.header("host") || "");
    if (!tenant) return new Response("Not found", { status: 404 });
    const origin = originOf(c);
    const { results } = await tenantDb(c.env, tenant).prepare(
      "SELECT id, slug, title, body_md, tags_json, created_at, updated_at FROM posts WHERE tenant_id = ? AND published = 1 ORDER BY created_at DESC LIMIT 50"
    ).bind(tenant.id).all<{ id: number; slug: string; title: string; body_md: string; tags_json: string | null; created_at: number; updated_at: number }>();
    const items = results.map((post) => {
      const url = `${origin}/${post.slug}`;
      const description = rssText(post.body_md);
      const categories = storedPostTags(post.tags_json).map((tag) => `<category>${esc(tag)}</category>`).join("");
      return `<item><title>${esc(post.title)}</title><link>${esc(url)}</link><guid isPermaLink="true">${esc(url)}</guid><pubDate>${new Date(post.created_at * 1000).toUTCString()}</pubDate><description>${esc(description)}</description>${categories}</item>`;
    }).join("");
    const homepageForRss = tenant.home_landing_page_id ? await getHomepageLandingPage(c.env, tenant).catch(() => null) : null;
    const channelLink = homepageForRss ? `${origin}/blog` : `${origin}/`;
    const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${esc(tenant.title)}</title><link>${esc(channelLink)}</link><description>${esc(tenant.description || tenant.title)}</description><language>en-us</language>${items}</channel></rss>`;
    return new Response(xml, { headers: { "content-type": "application/rss+xml; charset=utf-8", "cache-control": "public, max-age=300" } });
  });
});

app.get("/tag/:tag", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant) return c.text("Not found", 404);
  const tag = String(c.req.param("tag") || "").trim().toLowerCase();
  const { results } = await tenantDb(c.env, tenant).prepare(
    "SELECT * FROM posts WHERE tenant_id = ? AND published = 1 ORDER BY created_at DESC LIMIT 200"
  ).bind(tenant.id).all<Post>();
  const posts = results.filter((post) => {
    try { return JSON.parse(post.tags_json || "[]").includes(tag); } catch { return false; }
  });
  return c.html(renderTagPage(tenant, tag, posts, originOf(c), analyticsConsentRequired(c.req.raw.cf?.country), subscribeTurnstileKey(c)));
});

// Create or upsert a post. Auth: Authorization: Bearer <API_TOKEN>.
// Body (JSON): { tenant_slug, slug, title, body_md, published?, tags?, author_name?, author_visible?, featured_image_key? }
app.post("/api/posts", async (c) => {
  if (!authorized(c)) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);

  let payload: any;
  try {
    payload = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }

  const { tenant_slug, slug, title, body_md } = payload ?? {};
  const published = payload?.published === false ? 0 : 1;
  if (!tenant_slug || !slug || !title || !body_md) {
    return c.json(
      { error: "tenant_slug, slug, title and body_md are required" },
      400
    );
  }

  const tenant = await c.env.DB.prepare("SELECT * FROM tenants WHERE slug = ?")
    .bind(tenant_slug)
    .first<Tenant>();
  if (!tenant) return c.json({ error: "unknown tenant" }, 404);

  const hasFeaturedImage = Object.prototype.hasOwnProperty.call(payload ?? {}, "featured_image_key");
  let featuredImageKey: string | null;
  try {
    featuredImageKey = hasFeaturedImage
      ? await checkedFeaturedImage(c.env, tenant.id, payload.featured_image_key)
      : null;
  } catch (e: any) {
    return c.json({ error: e.message }, 400);
  }
  const normalizedTags = normalizeApiPostTags(payload?.tags);
  if (normalizedTags.error) return c.json({ error: normalizedTags.error }, 400);
  const authorName = payload?.author_name === undefined || payload?.author_name === null
    ? null : String(payload.author_name).trim().slice(0, 120);
  if (payload?.author_name !== undefined && payload?.author_name !== null && String(payload.author_name).trim().length > 120)
    return c.json({ error: "author_name must be 120 characters or fewer" }, 400);
  const authorVisible = payload?.author_visible === undefined ? 1 : (payload.author_visible ? 1 : 0);

  if (await homepageBlocksBlogSlug(c.env, tenant, slug)) return c.json({ error: "The slug 'blog' is reserved while a landing page is your homepage (your post index lives at /blog). Choose a different slug." }, 400);
  const now = Math.floor(Date.now() / 1000);
  try {
    await tenantDb(c.env, tenant).prepare(
      `INSERT INTO posts (tenant_id, slug, title, featured_image_key, body_md, tags_json, published, created_at, updated_at, author_name, author_visible)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (tenant_id, slug)
       DO UPDATE SET title = excluded.title,
                     featured_image_key = CASE WHEN ? = 1 THEN excluded.featured_image_key ELSE posts.featured_image_key END,
                     body_md = excluded.body_md,
                     tags_json = excluded.tags_json,
                     author_name = excluded.author_name,
                     author_visible = excluded.author_visible,
                     published = excluded.published, updated_at = excluded.updated_at`
    )
      .bind(tenant.id, slug, title, featuredImageKey, body_md, JSON.stringify(normalizedTags.tags), published, now, now, authorName, authorVisible, hasFeaturedImage ? 1 : 0)
      .run();
  } catch (e: any) {
    return c.json({ error: "db error", detail: String(e?.message ?? e) }, 500);
  }
  const savedPost = await tenantDb(c.env, tenant).prepare("SELECT id FROM posts WHERE tenant_id = ? AND slug = ?").bind(tenant.id, slug).first<{ id: number }>();

  // Invalidate the pages this post affects.
  await purge(c, ["/", "/" + slug, "/sitemap.xml"]);
  if (published) {
    queueIndexNow(c, tenant, ["/", "/" + slug]);
    if (savedPost) {
      c.executionCtx.waitUntil(queueSubscriberNotificationOnce(c.env, tenant, savedPost.id, { slug, title }));
      c.executionCtx.waitUntil(queueBrowserPushNotificationOnce(c.env, tenant, savedPost.id, { slug, title }));
    }
  }

  return c.json({ ok: true, slug, tags: normalizedTags.tags, author_name: authorName, author_visible: !!authorVisible, published: !!published });
});

// ---------------------------------------------------------------------------
// Per-account API (v1). Auth: Authorization: Bearer <the account's API key>.
// Everything is scoped to blogs the account owns (membership check).
// ---------------------------------------------------------------------------

async function apiAuthenticatedAccount(c: any): Promise<Account | null> {
  const m = (c.req.header("authorization") || "").match(/^Bearer\s+(.+)$/i);
  if (!m) return null;
  const token = m[1].trim();
  const viaApiKey = await accountFromApiKey(c.env.DB, token);
  if (viaApiKey) return viaApiKey;
  // OAuth 2.1 Bearer for ChatGPT / Claude MCP — apiKey fallback retained for scripts
  const viaOAuth = await accountFromOAuthToken(c.env.DB, token);
  if (viaOAuth) return viaOAuth;
  return null;
}

async function apiAccount(c: any): Promise<Account | null> {
  const account = await apiAuthenticatedAccount(c);
  return account && accountHasPaidPlan(account) ? account : null;
}

async function ownedTenantById(
  env: Bindings,
  accountId: number,
  blogId: string | number
): Promise<Tenant | null> {
  return (await env.DB.prepare(
    `SELECT t.* FROM tenants t
       JOIN memberships m ON m.tenant_id = t.id
      WHERE t.public_id = ? AND m.account_id = ? AND t.deleted_at IS NULL`
  )
    .bind(blogId, accountId)
    .first<Tenant>()) ?? null;
}

// Who am I + which blogs do I own.
app.get("/api/v1/me", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const { results } = await c.env.DB.prepare(
    `SELECT t.public_id, t.slug, t.title FROM tenants t
       JOIN memberships m ON m.tenant_id = t.id
      WHERE m.account_id = ? AND t.deleted_at IS NULL ORDER BY t.created_at`
  )
    .bind(account.id)
    .all();
  return c.json({ id: account.id, email: account.email, blogs: results });
});

// Queue IndexNow notifications for already-published pages. Automatic
// notifications are sent when the API publishes or updates a post; this
// endpoint is for re-pinging a page after an external edit or a missed job.
// Body (JSON, optional): { post_ids?: number[], paths?: string[] }
app.post("/api/v1/blogs/:blogId/indexnow", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "posts.edit.any")) return c.json({ error: "forbidden" }, 403);
  if (!c.env.INDEXNOW_QUEUE || !c.env.INDEXNOW_MASTER_SECRET)
    return c.json({ error: "IndexNow is not configured" }, 503);

  let input: { post_ids?: unknown; paths?: unknown } = {};
  try {
    if (c.req.header("content-type")?.toLowerCase().includes("application/json"))
      input = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }
  const requestedPaths = Array.isArray(input.paths)
    ? input.paths.map((path) => String(path).trim()).filter(Boolean)
    : [];
  const requestedIds = Array.isArray(input.post_ids) ? input.post_ids : [];
  if (requestedPaths.length > 1000 || requestedIds.length > 1000)
    return c.json({ error: "at most 1,000 paths or post_ids may be submitted" }, 400);

  const paths = new Set<string>();
  if (!requestedPaths.length && !requestedIds.length) {
    paths.add("/");
    paths.add("/sitemap.xml");
    paths.add("/rss.xml");
  }
  for (const path of requestedPaths) {
    const normalized = path.startsWith("/") ? path : `/${path}`;
    if (!normalized || normalized.includes("?") || normalized.includes("#") || normalized.includes("//"))
      return c.json({ error: `invalid path: ${path}` }, 400);
    paths.add(normalized);
  }

  const specialPaths = new Set(["/", "/sitemap.xml", "/rss.xml"]);
  const postPaths = Array.from(paths).filter((path) => !specialPaths.has(path));
  if (postPaths.length) {
    const { results } = await tenantDb(c.env, tenant)
      .prepare("SELECT slug FROM posts WHERE tenant_id = ? AND published = 1")
      .bind(tenant.id)
      .all<{ slug: string }>();
    const publishedPaths = new Set(results.map((post) => `/${post.slug}`));
    const unknown = postPaths.filter((path) => !publishedPaths.has(path));
    if (unknown.length) return c.json({ error: "paths must refer to published posts or /, /sitemap.xml, /rss.xml", unknown_paths: unknown }, 400);
  }

  if (requestedIds.length) {
    const ids = requestedIds.map((id) => Number(id));
    if (ids.some((id) => !Number.isSafeInteger(id) || id < 1))
      return c.json({ error: "post_ids must contain positive integers" }, 400);
    const placeholders = ids.map(() => "?").join(",");
    const { results } = await tenantDb(c.env, tenant).prepare(
      `SELECT id, slug FROM posts WHERE tenant_id = ? AND published = 1 AND id IN (${placeholders})`
    ).bind(tenant.id, ...ids).all<{ id: number; slug: string }>();
    const found = new Set(results.map((post) => post.id));
    const missing = ids.filter((id) => !found.has(id));
    if (missing.length) return c.json({ error: "post_ids must refer to published posts", missing_post_ids: missing }, 400);
    for (const post of results) paths.add(`/${post.slug}`);
  }

  const origin = publicOrigin(c.env, tenant);
  const urls = Array.from(paths).map((path) => `${origin}${path}`);
  c.executionCtx.waitUntil(c.env.INDEXNOW_QUEUE.send({ kind: "indexnow", urls }));
  return c.json({ queued: true, urls, count: urls.length }, 202);
});

// List a blog's posts.
app.get("/api/v1/blogs/:blogId/posts", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const { results } = await tenantDb(c.env, tenant).prepare(
    `SELECT id, slug, title, featured_image_key, tags_json, author_name, author_visible, published, scheduled_at, created_at, updated_at
       FROM posts WHERE tenant_id = ? ORDER BY created_at DESC`
  )
    .bind(tenant.id)
    .all();
  return c.json({ posts: results.map((post: any) => ({
    ...post,
    tags: storedPostTags(post.tags_json),
    tags_json: undefined,
  })) });
});

// Fetch one post (including its Markdown body).
app.get("/api/v1/blogs/:blogId/posts/:id", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const post = await tenantDb(c.env, tenant).prepare(
    "SELECT * FROM posts WHERE id = ? AND tenant_id = ?"
  )
    .bind(c.req.param("id"), tenant.id)
    .first();
  if (!post) return c.json({ error: "post not found" }, 404);
  return c.json({ post: {
    ...(post as any),
    tags: storedPostTags((post as any).tags_json),
    tags_json: undefined,
  } });
});

// Create a post. Body (JSON): { title, body_md, slug?, published?, scheduled_at?, published_at?, tags?: string[], author_name?: string, author_visible?: boolean, featured_image_key?: string }
app.post("/api/v1/blogs/:blogId/posts", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "posts.create")) return c.json({ error: "forbidden" }, 403);

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }
  const title = String(body?.title ?? "").trim();
  const body_md = String(body?.body_md ?? "");
  if (!title || !body_md)
    return c.json({ error: "title and body_md are required" }, 400);
  let slug = (String(body?.slug ?? "").trim() || slugify(title)).slice(0, 80);
  const now = Math.floor(Date.now() / 1000);
  const schedule = parseApiScheduledAt(body?.scheduled_at, now);
  if (schedule.error) return c.json({ error: schedule.error }, 400);
  const scheduledAt = schedule.present ? schedule.scheduledAt : null;
  // A schedule time implies a draft; explicitly publishing at the same time is contradictory.
  if (scheduledAt !== null && body?.published !== undefined && body.published !== false)
    return c.json({ error: "cannot combine published:true with scheduled_at" }, 400);
  const dating = parseApiPublishedAt(body?.published_at, now);
  if (dating.error) return c.json({ error: dating.error }, 400);
  const publishedAt = dating.present ? dating.publishedAt : null;
  if (publishedAt !== null && scheduledAt !== null)
    return c.json({ error: "cannot combine published_at with scheduled_at" }, 400);
  const published = body?.published === false || scheduledAt !== null ? 0 : 1;
  if ((published || scheduledAt !== null) && !can(role, "posts.publish")) return c.json({ error: "publishing is not permitted for this role" }, 403);
  const createdAt = publishedAt ?? now;
  let featuredImageKey: string | null;
  try {
    featuredImageKey = await checkedFeaturedImage(c.env, tenant.id, body?.featured_image_key);
  } catch (e: any) {
    return c.json({ error: e.message }, 400);
  }
  const normalizedTags = normalizeApiPostTags(body?.tags);
  if (normalizedTags.error) return c.json({ error: normalizedTags.error }, 400);
  const authorName = body?.author_name === undefined || body?.author_name === null
    ? null : String(body.author_name).trim().slice(0, 120);
  if (body?.author_name !== undefined && String(body.author_name).trim().length > 120)
    return c.json({ error: "author_name must be 120 characters or fewer" }, 400);
  const authorVisible = body?.author_visible === undefined ? 1 : (body.author_visible ? 1 : 0);
  const metaDescription = body?.meta_description !== undefined ? String(body.meta_description).trim().slice(0, 155) || null : null;
  if (metaDescription !== null && metaDescription.length > 155) return c.json({ error: "meta_description must be 155 characters or fewer" }, 400);

  const pdb = tenantDb(c.env, tenant);
  await ensurePostsMetaColumn(pdb);
  await ensurePostsScheduledColumn(pdb);
    if (await homepageBlocksBlogSlug(c.env, tenant, slug)) return c.json({ error: "The slug 'blog' is reserved while a landing page is your homepage (your post index lives at /blog). Choose a different slug." }, 400);
  slug = await uniquePostSlug(pdb, tenant.id, slug);

  let res: any;
  for (let attempts = 0; attempts < 6; attempts++) {
    try {
      res = await pdb.prepare(
        `INSERT INTO posts (tenant_id, slug, title, featured_image_key, body_md, tags_json, published, created_at, updated_at, author_account_id, author_name, author_visible, meta_description, scheduled_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(tenant.id, slug, title, featuredImageKey, body_md, JSON.stringify(normalizedTags.tags), published, createdAt, now, account.id, authorName, authorVisible, metaDescription, scheduledAt)
        .run();
      break;
    } catch (e: any) {
      const msg = String(e?.message || "");
      if (/UNIQUE|unique|already/i.test(msg) && attempts < 5) {
        slug = withSlugSuffix(slug);
        continue;
      }
      throw e;
    }
  }
  c.executionCtx.waitUntil(
    purgeTenant(c.env, tenant, ["/", "/" + slug, "/sitemap.xml"]).catch(() => {})
  );
  if (published) {
    queueIndexNow(c, tenant, ["/", "/" + slug]);
    c.executionCtx.waitUntil(queueSubscriberNotificationOnce(c.env, tenant, Number(res.meta.last_row_id), { slug, title }));
    c.executionCtx.waitUntil(queueBrowserPushNotificationOnce(c.env, tenant, Number(res.meta.last_row_id), { slug, title }));
  }
  return c.json({ post: { id: res.meta.last_row_id, slug, title, featured_image_key: featuredImageKey, tags: normalizedTags.tags, author_name: authorName, author_visible: !!authorVisible, published: !!published, scheduled_at: scheduledAt } }, 201);
});

// Update a post. Body (JSON): any of { title, body_md, slug, published, scheduled_at, published_at, tags, author_name, author_visible, featured_image_key }
app.patch("/api/v1/blogs/:blogId/posts/:id", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || (!can(role, "posts.edit.any") && !can(role, "posts.edit.own"))) return c.json({ error: "forbidden" }, 403);

  const pdb = tenantDb(c.env, tenant);
  await ensurePostsMetaColumn(pdb);
  await ensurePostsScheduledColumn(pdb);
  const post = await pdb
    .prepare("SELECT * FROM posts WHERE id = ? AND tenant_id = ?")
    .bind(c.req.param("id"), tenant.id)
    .first<any>();
  if (!post) return c.json({ error: "post not found" }, 404);
  if (!can(role, "posts.edit.any") && post.author_account_id !== account.id)
    return c.json({ error: "forbidden" }, 403);

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }
  const title = body?.title !== undefined ? String(body.title).trim() : post.title;
  const body_md = body?.body_md !== undefined ? String(body.body_md) : post.body_md;
  let slug = (body?.slug !== undefined ? String(body.slug).trim() : post.slug).slice(0, 80);
  const published =
    body?.published !== undefined ? (body.published ? 1 : 0) : post.published;
  if (published && !can(role, "posts.publish")) return c.json({ error: "publishing is not permitted for this role" }, 403);
  let featuredImageKey = post.featured_image_key as string | null;
  if (body?.featured_image_key !== undefined) {
    try {
      featuredImageKey = await checkedFeaturedImage(c.env, tenant.id, body.featured_image_key);
    } catch (e: any) {
      return c.json({ error: e.message }, 400);
    }
  }
  // Stored tags are a JSON array (see INSERT/UPDATE writers); re-running that
  // JSON string through the comma-string normalizer rejects every tagged post.
  const normalizedTags = body?.tags !== undefined
    ? normalizeApiPostTags(body.tags)
    : { tags: storedPostTags(post.tags_json) };
  if (normalizedTags.error) return c.json({ error: normalizedTags.error }, 400);
  const authorName = body?.author_name !== undefined
    ? (body.author_name === null ? null : String(body.author_name).trim().slice(0, 120))
    : (post.author_name ?? null);
  if (body?.author_name !== undefined && body.author_name !== null && String(body.author_name).trim().length > 120)
    return c.json({ error: "author_name must be 120 characters or fewer" }, 400);
  const authorVisible = body?.author_visible !== undefined
    ? (body.author_visible ? 1 : 0) : (post.author_visible ?? 1);
  const metaDescription = body?.meta_description !== undefined ? (String(body.meta_description).trim().slice(0, 155) || null) : (post.meta_description ?? null);
  if (metaDescription !== null && metaDescription.length > 155) return c.json({ error: "meta_description must be 155 characters or fewer" }, 400);
  const now = Math.floor(Date.now() / 1000);
  const schedule = parseApiScheduledAt(body?.scheduled_at, now);
  if (schedule.error) return c.json({ error: schedule.error }, 400);
  if (schedule.present && schedule.scheduledAt !== null && published)
    return c.json({ error: "cannot schedule a published post; set published:false to schedule it" }, 400);
  // Publishing now clears any schedule: live posts are never scheduled.
  let scheduledAt: number | null = post.scheduled_at ?? null;
  if (published) scheduledAt = null;
  else if (schedule.present) scheduledAt = schedule.scheduledAt;
  if (schedule.present && schedule.scheduledAt !== null && !can(role, "posts.publish")) return c.json({ error: "publishing is not permitted for this role" }, 403);
  const dating = parseApiPublishedAt(body?.published_at, now);
  if (dating.error) return c.json({ error: dating.error }, 400);
  const createdAt = dating.present && dating.publishedAt !== null ? dating.publishedAt : post.created_at;

  if (slug !== post.slug && await homepageBlocksBlogSlug(c.env, tenant, slug)) return c.json({ error: "The slug 'blog' is reserved while a landing page is your homepage (your post index lives at /blog). Choose a different slug." }, 400);
  if (slug !== post.slug) {
    slug = await uniquePostSlug(pdb, tenant.id, slug, post.id);
  }

  let attempts = 0;
  while (true) {
    try {
      await pdb.prepare(
        `UPDATE posts SET title = ?, featured_image_key = ?, body_md = ?, tags_json = ?, slug = ?, published = ?, scheduled_at = ?, updated_at = ?, author_name = ?, author_visible = ?, meta_description = ?, created_at = ?
      WHERE id = ? AND tenant_id = ?`
      )
        .bind(title, featuredImageKey, body_md, JSON.stringify(normalizedTags.tags), slug, published, scheduledAt, now, authorName, authorVisible, metaDescription, createdAt, post.id, tenant.id)
        .run();
      break;
    } catch (e: any) {
      const msg = String(e?.message || "");
      if (/UNIQUE|unique|already/i.test(msg) && attempts < 5) {
        attempts++;
        slug = withSlugSuffix(slug);
        continue;
      }
      throw e;
    }
  }
  c.executionCtx.waitUntil(
    purgeTenant(c.env, tenant, ["/", "/" + post.slug, "/" + slug, "/sitemap.xml"]).catch(() => {})
  );
  if (post.published || published) queueIndexNow(c, tenant, ["/", "/" + post.slug, "/" + slug]);
  if (!post.published && published) {
    c.executionCtx.waitUntil(queueSubscriberNotificationOnce(c.env, tenant, post.id, { slug, title }));
    c.executionCtx.waitUntil(queueBrowserPushNotificationOnce(c.env, tenant, post.id, { slug, title }));
  }
  return c.json({ post: { id: post.id, slug, title, featured_image_key: featuredImageKey, tags: normalizedTags.tags, author_name: authorName, author_visible: !!authorVisible, published: !!published, scheduled_at: scheduledAt } });
});

// Delete a post.
app.delete("/api/v1/blogs/:blogId/posts/:id", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "posts.delete")) return c.json({ error: "forbidden" }, 403);
  const pdb = tenantDb(c.env, tenant);
  const post = await pdb
    .prepare("SELECT slug, published FROM posts WHERE id = ? AND tenant_id = ?")
    .bind(c.req.param("id"), tenant.id)
    .first<{ slug: string; published: number }>();
  if (!post) return c.json({ error: "post not found" }, 404);
  await pdb.prepare("DELETE FROM posts WHERE id = ? AND tenant_id = ?")
    .bind(c.req.param("id"), tenant.id)
    .run();
  c.executionCtx.waitUntil(
    purgeTenant(c.env, tenant, ["/", "/" + post.slug, "/sitemap.xml"]).catch(() => {})
  );
  if (post.published) queueIndexNow(c, tenant, ["/", "/" + post.slug]);
  return c.json({ ok: true });
});

// Queue AI image generation for an account-owned blog. Body:
// { prompt?, style?, post_id? }. If post_id is supplied, the result becomes
// that post's featured image when the job completes.
app.post("/api/v1/blogs/:blogId/images/generations", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  if (!(await tenantHasPaidPlan(c.env, tenant.id))) return c.json({ error: "AI image generation requires a paid plan." }, 402);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "media.upload")) return c.json({ error: "forbidden" }, 403);
  if (oversizedAiRequest(c.req.raw)) return c.json({ error: "request too large" }, 413);
  let input: { prompt?: unknown; style?: unknown; post_id?: unknown };
  try { input = await c.req.json(); } catch { return c.json({ error: "invalid JSON body" }, 400); }
  const userPrompt = String(input.prompt ?? "").trim();
  if (userPrompt.length > 1200) return c.json({ error: "prompt must be 1,200 characters or fewer" }, 400);
  const style: ImageStyle = IMAGE_STYLES.has(input.style as ImageStyle) ? input.style as ImageStyle : "auto";
  let postId: number | undefined;
  let postTitle = "";
  let postBody = "";
  let postMetaDescription = "";
  if (input.post_id !== undefined && input.post_id !== null && String(input.post_id) !== "") {
    postId = Number(input.post_id);
    if (!Number.isInteger(postId) || postId < 1) return c.json({ error: "post_id must be a valid post id" }, 400);
    const post = await tenantDb(c.env, tenant).prepare("SELECT title, body_md, meta_description FROM posts WHERE id = ? AND tenant_id = ?")
      .bind(postId, tenant.id).first<{ title: string; body_md: string; meta_description: string | null }>();
    if (!post) return c.json({ error: "post not found" }, 404);
    postTitle = post.title; postBody = post.body_md; postMetaDescription = post.meta_description || "";
  }
  if (!userPrompt && !postId) return c.json({ error: "prompt or post_id is required" }, 400);
  const source = buildSourceContext({
    prompt: userPrompt, mode: userPrompt ? "prompt" : "post",
    blogTitle: tenant.title, blogDescription: tenant.description,
    postTitle: postTitle.slice(0, 500), postBody: postBody.slice(0, 20_000), metaDescription: postMetaDescription.slice(0, 155),
  });
  let creditReservation: { accountId: number; period: string };
  try { creditReservation = await reserveAiCredits(c.env, tenant.id, AI_IMAGE_CREDITS); }
  catch (error) { return c.json({ error: error instanceof Error ? error.message : "AI credits unavailable" }, 402); }
  const jobId = crypto.randomUUID();
  const jobKey = `${tenant.id}/.image-jobs/${jobId}.json`;
  const job: ImageJobManifest = { tenantId: tenant.id, postId, source, style, status: "queued", creditCost: AI_IMAGE_CREDITS, creditAccountId: creditReservation.accountId, creditPeriod: creditReservation.period };
  try {
    await writeImageJob(c.env, jobKey, job);
    await c.env.AUDIO_QUEUE.send({ kind: "image", jobKey, tenantId: tenant.id });
  } catch (error) {
    await refundAiCredits(c.env, creditReservation.accountId, creditReservation.period, AI_IMAGE_CREDITS);
    throw error;
  }
  return c.json({ job_id: jobId, status: job.status, status_url: `/api/v1/blogs/${tenant.public_id}/images/generations/${jobId}` }, 202);
});

app.get("/api/v1/blogs/:blogId/images/generations/:jobId", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const jobId = c.req.param("jobId");
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return c.json({ error: "image job not found" }, 404);
  try {
    const job = await readImageJob(c.env, `${tenant.id}/.image-jobs/${jobId}.json`);
    if (job.tenantId !== tenant.id) return c.json({ error: "image job not found" }, 404);
    return c.json({ job_id: jobId, status: job.status, url: job.url, key: job.key, markdown: job.markdown, attached_post_id: job.postId, brief_fallback: job.briefFallback, error: job.error });
  } catch { return c.json({ error: "image job not found" }, 404); }
});

app.post("/api/v1/blogs/:blogId/posts/:id/audio/generations", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  if (!(await tenantHasPaidPlan(c.env, tenant.id))) return c.json({ error: "AI narration requires a paid plan." }, 402);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "media.upload")) return c.json({ error: "forbidden" }, 403);
  const post = await tenantDb(c.env, tenant).prepare("SELECT id, slug, title, body_md, audio_key FROM posts WHERE id = ? AND tenant_id = ?")
    .bind(c.req.param("id"), tenant.id).first<Pick<Post, "id" | "slug" | "title" | "body_md" | "audio_key">>();
  if (!post) return c.json({ error: "post not found" }, 404);
  if (post.audio_key) return c.json({ error: "remove the existing narration before generating a new version" }, 409);
  try {
    const job = await createAudioJob(c.env, tenant, post);
    return c.json({ job_id: job.jobId, status: "queued", segments: job.segments, status_url: `/api/v1/blogs/${tenant.public_id}/audio/generations/${job.jobId}` }, 202);
  } catch (error) {
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
});

app.get("/api/v1/blogs/:blogId/audio/generations/:jobId", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const jobId = c.req.param("jobId");
  if (!/^[0-9a-f-]{36}$/i.test(jobId)) return c.json({ error: "audio job not found" }, 404);
  try {
    const job = await readAudioJob(c.env, `${tenant.id}/.audio-jobs/${jobId}.json`);
    if (job.tenantId !== tenant.id) return c.json({ error: "audio job not found" }, 404);
    return c.json({ job_id: jobId, post_id: job.postId, status: job.status, completed: job.completed, segments: job.prompts.length, url: job.audioKey ? `/media/${job.audioKey}` : undefined, error: job.error });
  } catch { return c.json({ error: "audio job not found" }, 404); }
});

// Remove a post's narration. This is intentionally available even after a
// blog is downgraded: deleting existing media is not an AI entitlement.
// Repeated deletion is idempotent and returns 204 when no audio is attached.
app.delete("/api/v1/blogs/:blogId/posts/:id/audio", async (c) => {
  const account = await apiAuthenticatedAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role) return c.json({ error: "forbidden" }, 403);
  const pdb = tenantDb(c.env, tenant);
  const post = await pdb.prepare(
    "SELECT id, slug, audio_key, audio_generation_id, author_account_id, published FROM posts WHERE id = ? AND tenant_id = ?"
  ).bind(c.req.param("id"), tenant.id).first<{ id: number; slug: string; audio_key: string | null; audio_generation_id: string | null; author_account_id: number | null; published: number }>();
  if (!post) return c.json({ error: "post not found" }, 404);
  if (!can(role, "posts.edit.any") && !(can(role, "posts.edit.own") && post.author_account_id === account.id)) return c.json({ error: "forbidden" }, 403);
  if (post.published && !can(role, "posts.publish")) return c.json({ error: "publishing permission required for public posts" }, 403);
  const generationId = post.audio_generation_id;

  await pdb.prepare(
    "UPDATE posts SET audio_key = NULL, audio_generation_id = NULL, updated_at = ? WHERE id = ? AND tenant_id = ?"
  ).bind(Math.floor(Date.now() / 1000), post.id, tenant.id).run();
  c.executionCtx.waitUntil((async () => {
    if (post.audio_key) await c.env.MEDIA.delete(post.audio_key).catch((error) => console.error(JSON.stringify({ message: "audio cleanup failed", key: post.audio_key, error: error instanceof Error ? error.message : String(error) })));
    if (generationId) {
      const jobKey = `${tenant.id}/.audio-jobs/${generationId}.json`;
      try {
        const job = await readAudioJob(c.env, jobKey);
        job.status = "cancelled";
        job.error = "Narration was removed before generation completed.";
        await writeAudioJob(c.env, jobKey, job);
        await c.env.MEDIA.delete(job.checkpointKeys);
      } catch { /* stale or already-cleaned job */ }
    }
    await purgeTenant(c.env, tenant, ["/" + post.slug, ...(post.audio_key ? ["/media/" + post.audio_key] : [])]).catch((error) => console.error("audio cache purge failed", error));
    if (await tenantHasPaidPlan(c.env, tenant.id)) recordAuditEvent(c.env, tenant.id, { action: "audio_removed", target: post.slug, actor: String(account.id) });
  })());
  return new Response(null, { status: 204 });
});

// Manual narration upload (REST): attach an owner-recorded MP3 to a post.
// Same rules as the /admin upload route: no paid-plan gate, 409 when audio
// is already attached.
app.post("/api/v1/blogs/:blogId/posts/:id/audio", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "media.upload")) return c.json({ error: "forbidden" }, 403);
  const pdb = tenantDb(c.env, tenant);
  const post = await pdb.prepare("SELECT id, slug, audio_key FROM posts WHERE id = ? AND tenant_id = ?")
    .bind(c.req.param("id"), tenant.id)
    .first<{ id: number; slug: string; audio_key: string | null }>();
  if (!post) return c.json({ error: "post not found" }, 404);
  if (post.audio_key) return c.json({ error: "remove the existing narration before uploading a new version" }, 409);
  let form: FormData;
  try { form = await c.req.formData(); } catch { return c.json({ error: "expected multipart/form-data with a file field" }, 400); }
  const file = form.get("file");
  if (!(file instanceof File)) return c.json({ error: "file is required" }, 400);
  if (!isAudioMime(file.type)) return c.json({ error: "unsupported audio type (expected MP3)" }, 400);
  if (file.size > MAX_UPLOAD) return c.json({ error: "audio too large" }, 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let audio: { key: string; url: string; snippet: string; originalName: string };
  try {
    audio = prepareAudioUpload(tenant.id, bytes, file.name, "narration");
  } catch {
    return c.json({ error: "unsupported audio file (expected MP3)" }, 400);
  }
  await c.env.MEDIA.put(audio.key, bytes, {
    httpMetadata: { contentType: AUDIO_MIME, cacheControl: "public, max-age=31536000, immutable" },
    customMetadata: { originalName: audio.originalName },
  });
  await pdb.prepare("UPDATE posts SET audio_key = ?, audio_generation_id = NULL, updated_at = ? WHERE id = ? AND tenant_id = ?")
    .bind(audio.key, Math.floor(Date.now() / 1000), post.id, tenant.id)
    .run();
  queueBlogAudit(c, tenant.id, account.id, "media_uploaded", file.name);
  c.executionCtx.waitUntil(purgeTenant(c.env, tenant, ["/" + post.slug]).catch(() => {}));
  return c.json({ key: audio.key, url: audio.url }, 201);
});


// ---------------------------------------------------------------------------
// Account-managed blog APIs (P0/P1).
// All require a per-account API key (apiAccount) and, where blog-scoped,
// verify ownership + role via membershipRoleFor + can(). Errors reuse the
// same tenant-scoped checks as the /admin handlers so audits stay consistent.
// ---------------------------------------------------------------------------

app.get("/api/v1/blogs/:blogId", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role) return c.json({ error: "forbidden" }, 403);
  const topics = (() => { try { return JSON.parse(tenant.topics_json || "[]"); } catch { return []; } })();
  const social = (() => { try { return JSON.parse(tenant.social_links_json || "{}"); } catch { return {}; } })();
  const navigation_links = parseNavigationLinks(tenant as any);
  const avatarKey = (tenant as any).avatar_key || null;
  const avatarUrl = avatarKey ? `/media/${avatarKey}` : null;
  return c.json({
    blog: {
      public_id: tenant.public_id,
      slug: tenant.slug,
      title: tenant.title,
      description: tenant.description,
      footer_name: tenant.footer_name || "",
      accent_color: normalizeAccentColor(tenant.accent_color),
      topics,
      social_links: social,
      navigation_links,
      browser_push_enabled: !!tenant.browser_push_enabled,
      favorites_enabled: !!Number((tenant as any).favorites_enabled ?? 0),
      google_site_verification: String((tenant as any).google_site_verification ?? ""),
      comments_enabled: !!tenant.comments_enabled,
      header_link_url: (tenant as any).header_link_url || "/",
      theme: normalizeBlogTheme((tenant as any).theme),
      custom_css: String((tenant as any).custom_css ?? ""),
      promo_enabled: !!Number((tenant as any).promo_enabled ?? 0),
      promo_placement: normalizePromoPlacement((tenant as any).promo_placement),
      promo_image: String((tenant as any).promo_image ?? ""),
      promo_body_md: String((tenant as any).promo_body_md ?? ""),
      promo_cta_text: String((tenant as any).promo_cta_text ?? ""),
      promo_cta_url: String((tenant as any).promo_cta_url ?? ""),
      custom_domain: tenant.custom_domain,
      avatar_key: avatarKey,
      avatar_url: avatarUrl,
      profile_image_key: avatarKey,
      profile_image_url: avatarUrl,
      created_at: tenant.created_at,
      role,
    },
  });
});

app.patch("/api/v1/blogs/:blogId", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "settings.manage")) return c.json({ error: "forbidden" }, 403);
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: "invalid JSON body" }, 400); }
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body ?? {}, k);
  let slug = tenant.slug;
  if (has("slug")) {
    slug = String(body.slug ?? "").trim().toLowerCase();
    const slugError = validateSlug(slug);
    if (slugError) return c.json({ error: slugError }, 400);
    if (slug !== tenant.slug) {
      const taken = await c.env.DB.prepare("SELECT 1 FROM tenants WHERE slug = ? UNION SELECT 1 FROM tenant_slug_aliases WHERE old_slug = ?").bind(slug, slug).first();
      if (taken) return c.json({ error: "That blog address is already in use." }, 409);
    }
  }
  let title = tenant.title;
  if (has("title")) {
    title = String(body.title ?? "").trim();
    if (!title) return c.json({ error: "A blog title is required." }, 400);
  }
  const description = has("description") ? String(body.description ?? "").trim() : (tenant.description || "");
  const footerName = has("footer_name") ? String(body.footer_name ?? "").trim().slice(0, 160) : (tenant.footer_name || "");
  let accentColor = tenant.accent_color || DEFAULT_ACCENT_COLOR;
  if (has("accent_color")) {
    accentColor = String(body.accent_color ?? "").trim();
    if (!/^#[0-9a-f]{6}$/i.test(accentColor)) return c.json({ error: "Brand colour must be a six-digit hex value, such as #1a8917." }, 400);
    accentColor = accentColor.toLowerCase();
  } else {
    accentColor = normalizeAccentColor(accentColor);
  }
  let topics: string[] = (() => { try { return JSON.parse(tenant.topics_json || "[]"); } catch { return []; } })();
  if (has("topics")) {
    const raw = body.topics;
    const input = Array.isArray(raw) ? raw.map(String).join(",") : String(raw ?? "");
    const parsed = normalizeTopics(input);
    if (parsed.error) return c.json({ error: parsed.error }, 400);
    topics = parsed.topics;
  }
  let socialLinks: Record<string, string> = (() => { try { return JSON.parse(tenant.social_links_json || "{}"); } catch { return {}; } })();
  if (has("social_links")) {
    const raw = body.social_links;
    if (raw === null || raw === undefined) socialLinks = {};
    else if (typeof raw !== "object" || Array.isArray(raw)) return c.json({ error: "social_links must be an object of HTTPS URLs." }, 400);
    else {
      const next: Record<string, string> = {};
      for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!["x","facebook","instagram","linkedin","youtube","tiktok","bluesky","mastodon","bitchute","telegram"].includes(key)) continue;
        if (value == null || String(value).trim() === "") continue;
        const urlStr = String(value).trim();
        if (urlStr.length > 500) return c.json({ error: `${key} social link must be 500 characters or fewer.` }, 400);
        try { const url = new URL(urlStr); if (url.protocol !== "https:") throw new Error(); next[key] = url.toString(); } catch { return c.json({ error: `${key} social link must be a valid HTTPS URL.` }, 400); }
      }
      socialLinks = next;
    }
  }
  const browserPushEnabled = has("browser_push_enabled") ? (body.browser_push_enabled ? 1 : 0) : (tenant.browser_push_enabled ? 1 : 0);
  const favoritesEnabled = has("favorites_enabled") ? (body.favorites_enabled ? 1 : 0) : (Number((tenant as any).favorites_enabled ?? 0) ? 1 : 0);
  let googleSiteVerification = String((tenant as any).google_site_verification ?? "");
  if (has("google_site_verification")) {
    const parsed = normalizeGoogleSiteVerification(body.google_site_verification);
    if (parsed.error) return c.json({ error: parsed.error }, 400);
    googleSiteVerification = parsed.token;
  }
  const commentsEnabled = has("comments_enabled") ? (body.comments_enabled ? 1 : 0) : (tenant.comments_enabled ? 1 : 0);
  let headerLinkUrl = (tenant as any).header_link_url || "/";
  if (has("header_link_url")) {
    const parsed = normalizeHeaderLink(body.header_link_url);
    if (parsed.error) return c.json({ error: parsed.error }, 400);
    headerLinkUrl = parsed.url;
  }
  let navigationLinks: NavigationLink[] = parseNavigationLinks(tenant as any);
  if (has("navigation_links")) {
    const parsed = normalizeNavigationLinks(body.navigation_links);
    if (parsed.error) return c.json({ error: parsed.error }, 400);
    navigationLinks = parsed.links;
  }
  let theme = normalizeBlogTheme((tenant as any).theme);
  if (has("theme")) {
    const raw = String(body.theme ?? "").trim().toLowerCase();
    if (raw !== "modern" && raw !== "blogspot" && raw !== "classic") return c.json({ error: "theme must be 'modern' or 'blogspot'." }, 400);
    theme = normalizeBlogTheme(raw);
  }
  // The API already requires a paid plan (see apiAccount), so no extra gate.
  let customCss = String((tenant as any).custom_css ?? "");
  if (has("custom_css")) {
    const parsed = normalizeCustomCss(body.custom_css);
    if (parsed.error) return c.json({ error: parsed.error }, 400);
    customCss = parsed.css;
  }
  const promoEnabled = has("promo_enabled") ? (body.promo_enabled ? 1 : 0) : (Number((tenant as any).promo_enabled ?? 0) ? 1 : 0);
  let promoPlacement = normalizePromoPlacement((tenant as any).promo_placement);
  if (has("promo_placement")) {
    const raw = String(body.promo_placement ?? "").trim().toLowerCase();
    if (raw !== "home" && raw !== "all") return c.json({ error: "promo_placement must be 'home' or 'all'." }, 400);
    promoPlacement = raw;
  }
  let promoImage = String((tenant as any).promo_image ?? "");
  if (has("promo_image")) {
    const parsed = normalizePromoImage(body.promo_image);
    if (parsed.error) return c.json({ error: parsed.error }, 400);
    promoImage = parsed.image;
    // Media keys must belong to this blog and exist (same rule as avatars);
    // https URLs pass through.
    if (promoImage && !/^https:\/\//i.test(promoImage)) {
      let key = promoImage.startsWith("/media/") ? promoImage.slice("/media/".length) : promoImage;
      if (!key.includes("/")) key = `${tenant.id}/${key}`;
      if (!key.startsWith(`${tenant.id}/`)) return c.json({ error: "Promo image must belong to this blog." }, 403);
      const head = await c.env.MEDIA.head(key);
      if (!head) return c.json({ error: "Promo image not found in media." }, 404);
      const ct = head.httpMetadata?.contentType || "";
      if (ct && !ct.startsWith("image/")) return c.json({ error: "Promo image must be an image." }, 400);
      promoImage = key;
    }
  }
  let promoBody = String((tenant as any).promo_body_md ?? "");
  if (has("promo_body_md")) {
    const parsed = normalizePromoBody(body.promo_body_md);
    if (parsed.error) return c.json({ error: parsed.error }, 400);
    promoBody = parsed.body;
  }
  let promoCtaText = String((tenant as any).promo_cta_text ?? "");
  if (has("promo_cta_text")) {
    const parsed = normalizePromoCtaText(body.promo_cta_text);
    if (parsed.error) return c.json({ error: parsed.error }, 400);
    promoCtaText = parsed.text;
  }
  let promoCtaUrl = String((tenant as any).promo_cta_url ?? "");
  if (has("promo_cta_url")) {
    const raw = String(body.promo_cta_url ?? "").trim();
    if (!raw) {
      promoCtaUrl = "";
    } else {
      const parsed = normalizeHeaderLink(raw);
      if (parsed.error) return c.json({ error: parsed.error }, 400);
      promoCtaUrl = parsed.url;
    }
  }
  let avatarKey: string | null | undefined = undefined;
  const hasAvatar = has("avatar_key") || has("profile_image_key") || has("profile_image") || has("avatar_url") || has("profile_image_url");
  if (hasAvatar) {
    const raw = (body as any).avatar_key ?? (body as any).profile_image_key ?? (body as any).profile_image ?? (body as any).avatar_url ?? (body as any).profile_image_url ?? null;
    if (raw === null || raw === "" ) {
      avatarKey = null;
    } else {
      let key = String(raw).trim();
      if (key.startsWith("/media/")) key = key.slice("/media/".length);
      if (key.startsWith("http://") || key.startsWith("https://")) {
        try { const u = new URL(key); const m = u.pathname.match(/\/media\/(.+)$/); if (m) key = decodeURIComponent(m[1]); } catch {}
      }
      if (!key || key.includes("..") || key.includes("\n") || key.includes("\r")) return c.json({ error: "Invalid profile image key." }, 400);
      // Normalize to tenant-prefixed key if bare filename given
      if (!key.includes("/")) key = `${tenant.id}/${key}`;
      if (!key.startsWith(`${tenant.id}/`)) return c.json({ error: "Profile image must belong to this blog." }, 403);
      // Verify media exists in R2
      const head = await c.env.MEDIA.head(key);
      if (!head) return c.json({ error: "Media file not found for profile image." }, 404);
      const ct = head.httpMetadata?.contentType || "";
      if (ct && !ct.startsWith("image/")) return c.json({ error: "Profile image must be an image." }, 400);
      avatarKey = key;
    }
  }
  const now = Math.floor(Date.now() / 1000);
  if (slug !== tenant.slug) {
    await c.env.DB.prepare("INSERT INTO tenant_slug_aliases (old_slug, tenant_id, created_at) VALUES (?, ?, ?)").bind(tenant.slug, tenant.id, now).run();
  }
  await ensureTenantHeaderLinkColumn(c.env);
  const finalAvatarKey = avatarKey === undefined ? (tenant as any).avatar_key || null : avatarKey;
  await c.env.DB.prepare("UPDATE tenants SET slug = ?, title = ?, description = ?, footer_name = ?, accent_color = ?, topics_json = ?, social_links_json = ?, navigation_links_json = ?, browser_push_enabled = ?, favorites_enabled = ?, google_site_verification = ?, comments_enabled = ?, header_link_url = ?, avatar_key = ?, theme = ?, custom_css = ?, promo_enabled = ?, promo_placement = ?, promo_image = ?, promo_body_md = ?, promo_cta_text = ?, promo_cta_url = ? WHERE id = ?")
    .bind(slug, title, description, footerName, accentColor, JSON.stringify(topics), JSON.stringify(socialLinks), JSON.stringify(navigationLinks), browserPushEnabled, favoritesEnabled, googleSiteVerification, commentsEnabled, headerLinkUrl, finalAvatarKey, theme, customCss, promoEnabled, promoPlacement, promoImage, promoBody, promoCtaText, promoCtaUrl, tenant.id).run();
  queueBlogAudit(c, tenant.id, account.id, "blog_settings_updated", "settings");
  const updatedTenant = { ...tenant, slug } as Tenant;
  c.executionCtx.waitUntil((async () => {
    await purgeTenantEverywhere(c.env, tenant).catch(()=>{});
    if (slug !== tenant.slug) await purgeTenantEverywhere(c.env, updatedTenant).catch(()=>{});
  })());
  const retAvatarKey = finalAvatarKey;
  const retAvatarUrl = retAvatarKey ? `/media/${retAvatarKey}` : null;
  return c.json({ blog: { public_id: tenant.public_id, slug, title, description, footer_name: footerName, accent_color: accentColor, topics, social_links: socialLinks, navigation_links: navigationLinks, browser_push_enabled: !!browserPushEnabled, favorites_enabled: !!favoritesEnabled, google_site_verification: googleSiteVerification, comments_enabled: !!commentsEnabled, header_link_url: headerLinkUrl, theme, custom_css: customCss, promo_enabled: !!promoEnabled, promo_placement: promoPlacement, promo_image: promoImage, promo_body_md: promoBody, promo_cta_text: promoCtaText, promo_cta_url: promoCtaUrl, custom_domain: tenant.custom_domain, avatar_key: retAvatarKey, avatar_url: retAvatarUrl, profile_image_key: retAvatarKey, profile_image_url: retAvatarUrl, created_at: tenant.created_at } });
});

app.post("/api/v1/blogs", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const ownedCount = await c.env.DB.prepare("SELECT COUNT(*) AS count FROM memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.account_id = ? AND m.role = 'owner' AND t.deleted_at IS NULL").bind(account.id).first<{ count: number }>();
  const maxBlogs = maxBlogsForAccount(account as any);
  if ((ownedCount?.count ?? 0) >= maxBlogs) return c.json({ error: maxBlogs > 1 ? `Your account can own up to ${maxBlogs} blogs. Collaborations do not count toward this limit.` : "Free accounts can own one blog. Upgrade to add more blogs." }, 409);
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: "invalid JSON body" }, 400); }
  const slug = String(body?.slug ?? "").trim().toLowerCase();
  const title = String(body?.title ?? "").trim();
  if (!slug || !title) return c.json({ error: "slug and title are required" }, 400);
  const slugError = validateSlug(slug);
  if (slugError) return c.json({ error: slugError }, 400);
  if (!title) return c.json({ error: "Please enter a blog title." }, 400);
  if (await c.env.DB.prepare("SELECT 1 FROM tenants WHERE slug = ?").bind(slug).first()) return c.json({ error: "That address is already taken." }, 409);
  const now = Math.floor(Date.now() / 1000);
  const publicId = newPublicId();
  let blogId: number;
  try {
    const res = await c.env.DB.prepare("INSERT INTO tenants (public_id, slug, title, description, shard, browser_push_enabled, comments_enabled, created_at) VALUES (?, ?, ?, '', 'primary', 1, 1, ?)").bind(publicId, slug, title, now).run();
    blogId = res.meta.last_row_id as number;
  } catch {
    return c.json({ error: "That address is already taken." }, 409);
  }
  await c.env.DB.prepare("INSERT INTO memberships (account_id, tenant_id, role, created_at) VALUES (?, ?, 'owner', ?)").bind(account.id, blogId, now).run();
  const tenant = await c.env.DB.prepare("SELECT * FROM tenants WHERE id = ?").bind(blogId).first<Tenant>();
  queueBlogAudit(c, blogId, account.id, "blog_created", slug);
  c.executionCtx.waitUntil(purgeMasterSitemap(c.env).catch(() => {}));
  return c.json({ blog: { public_id: publicId, slug: tenant?.slug ?? slug, title: tenant?.title ?? title, description: "", accent_color: DEFAULT_ACCENT_COLOR, topics: [], social_links: {}, browser_push_enabled: true, header_link_url: "/", created_at: now } }, 201);
});

// Soft-delete a blog (owner only). The blog leaves the web but every row is
// kept for later expunge tooling. Body: { confirm: "<exact blog title>" }.
app.delete("/api/v1/blogs/:blogId", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (role !== "owner") return c.json({ error: "forbidden" }, 403);
  let body: any = {};
  try { body = await c.req.json(); } catch { body = {}; }
  if (String(body?.confirm ?? "").trim() !== tenant.title)
    return c.json({ error: "Type the exact blog title in 'confirm' to delete it." }, 400);
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare("UPDATE tenants SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL")
    .bind(now, tenant.id).run();
  queueBlogAudit(c, tenant.id, account.id, "blog_deleted", tenant.slug);
  c.executionCtx.waitUntil((async () => {
    await purgeTenantEverywhere(c.env, tenant).catch(() => {});
    await purgeMasterSitemap(c.env).catch(() => {});
  })());
  return c.json({ deleted: true, slug: tenant.slug });
});

// ---------------------------------------------------------------------------
// Pages (P0) — CRUD mirroring /admin/b/:id/pages handlers.
// ---------------------------------------------------------------------------

function pageToJson(page: Page) {
  return {
    id: page.id,
    slug: page.slug,
    title: page.title,
    body_md: page.body_md,
    published: !!page.published,
    show_in_navigation: !!page.show_in_navigation,
    navigation_label: page.navigation_label ?? null,
    navigation_order: page.navigation_order ?? 0,
    navigation_new_tab: !!page.navigation_new_tab,
    meta_description: page.meta_description ?? null,
    created_at: page.created_at,
    updated_at: page.updated_at,
    published_at: page.published_at ?? null,
  };
}

app.get("/api/v1/blogs/:blogId/pages", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role) return c.json({ error: "forbidden" }, 403);
  const { results } = await tenantDb(c.env, tenant).prepare("SELECT * FROM pages WHERE tenant_id = ? ORDER BY navigation_order ASC, title ASC").bind(tenant.id).all<Page>();
  return c.json({ pages: results.map(pageToJson) });
});

app.get("/api/v1/blogs/:blogId/pages/:id", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role) return c.json({ error: "forbidden" }, 403);
  const page = await tenantDb(c.env, tenant).prepare("SELECT * FROM pages WHERE id = ? AND tenant_id = ?").bind(Number(c.req.param("id")), tenant.id).first<Page>();
  if (!page) return c.json({ error: "page not found" }, 404);
  return c.json({ page: pageToJson(page) });
});

app.post("/api/v1/blogs/:blogId/pages", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "posts.create")) return c.json({ error: "forbidden" }, 403);
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: "invalid JSON body" }, 400); }
  const title = String(body?.title ?? "").trim().slice(0, 200);
  const body_md = String(body?.body_md ?? "");
  let slug = slugify(String(body?.slug ?? "")).slice(0, 100) || slugify(title).slice(0, 100);
  if (!slug) return c.json({ error: "slug is required (or provide a title to generate one)" }, 400);
  const published = body?.published ? 1 : 0;
  if (published && !can(role, "posts.publish")) return c.json({ error: "publishing is not permitted for this role" }, 403);
  const showInNavigation = body?.show_in_navigation ? 1 : 0;
  const navigationLabel = (body?.navigation_label !== undefined ? String(body.navigation_label).trim().slice(0, 40) : null) || null;
  const navigationOrder = Math.max(0, Math.min(999, Number(body?.navigation_order ?? 0) || 0));
  const navigationNewTab = body?.navigation_new_tab ? 1 : 0;
  const metaDescription = (body?.meta_description !== undefined ? String(body.meta_description).trim().slice(0, 300) : null) || null;
  const pdbPages = tenantDb(c.env, tenant);
  slug = await uniquePageSlug(pdbPages, tenant.id, slug);
  const now = Math.floor(Date.now() / 1000);
  const publishedAt = published ? now : null;
  let res: any;
  for (let attempts = 0; attempts < 6; attempts++) {
    try {
      res = await pdbPages.prepare("INSERT INTO pages (tenant_id, slug, title, body_md, published, show_in_navigation, navigation_label, navigation_order, navigation_new_tab, meta_description, created_at, updated_at, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(tenant.id, slug, title, body_md, published, showInNavigation, navigationLabel, navigationOrder, navigationNewTab, metaDescription, now, now, publishedAt).run();
      break;
    } catch (e: any) {
      const msg = String(e?.message || "");
      if (/UNIQUE|unique|already/i.test(msg) && attempts < 5) {
        slug = withSlugSuffix(slug, 100);
        continue;
      }
      throw e;
    }
  }
  const id = res.meta.last_row_id as number;
  const page = await tenantDb(c.env, tenant).prepare("SELECT * FROM pages WHERE id = ?").bind(id).first<Page>();
  c.executionCtx.waitUntil(purgeTenant(c.env, tenant, ["/", "/" + slug, `/pages/${slug}`, "/sitemap.xml"]).catch(()=>{}));
  queueBlogAudit(c, tenant.id, account.id, published ? "page_published" : "page_created", slug);
  return c.json({ page: page ? pageToJson(page) : { id, slug, title, body_md, published: !!published, show_in_navigation: !!showInNavigation, navigation_label: navigationLabel, navigation_order: navigationOrder, navigation_new_tab: !!navigationNewTab, meta_description: metaDescription } }, 201);
});

app.patch("/api/v1/blogs/:blogId/pages/:id", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role) return c.json({ error: "forbidden" }, 403);
  const pdb = tenantDb(c.env, tenant);
  const page = await pdb.prepare("SELECT * FROM pages WHERE id = ? AND tenant_id = ?").bind(Number(c.req.param("id")), tenant.id).first<Page>();
  if (!page) return c.json({ error: "page not found" }, 404);
  if (!can(role, "posts.edit.any") && !can(role, "posts.edit.own")) return c.json({ error: "forbidden" }, 403);
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: "invalid JSON body" }, 400); }
  const title = body?.title !== undefined ? String(body.title).trim().slice(0, 200) : page.title;
  const body_md = body?.body_md !== undefined ? String(body.body_md) : page.body_md;
  let slug = page.slug;
  if (body?.slug !== undefined) { slug = slugify(String(body.slug)).slice(0, 100) || slugify(title).slice(0, 100); if (!slug) return c.json({ error: "slug is required" }, 400); }
  const published = body?.published !== undefined ? (body.published ? 1 : 0) : page.published;
  if (published && !page.published && !can(role, "posts.publish")) return c.json({ error: "publishing is not permitted for this role" }, 403);
  if (published && page.published === 0 && !can(role, "posts.publish")) return c.json({ error: "publishing is not permitted for this role" }, 403);
  const showInNavigation = body?.show_in_navigation !== undefined ? (body.show_in_navigation ? 1 : 0) : (page.show_in_navigation ? 1 : 0);
  const navigationLabel = body?.navigation_label !== undefined ? (String(body.navigation_label).trim().slice(0, 40) || null) : (page.navigation_label ?? null);
  const navigationOrder = body?.navigation_order !== undefined ? Math.max(0, Math.min(999, Number(body.navigation_order) || 0)) : (page.navigation_order ?? 0);
  const navigationNewTab = body?.navigation_new_tab !== undefined ? (body.navigation_new_tab ? 1 : 0) : (page.navigation_new_tab ? 1 : 0);
  const metaDescription = body?.meta_description !== undefined ? (String(body.meta_description).trim().slice(0, 300) || null) : (page.meta_description ?? null);
  if (slug !== page.slug) {
    slug = await uniquePageSlug(pdb, tenant.id, slug, page.id);
  }
  const now = Math.floor(Date.now() / 1000);
  const publishedAt = published ? (page.published_at ?? now) : null;
  for (let attempts = 0; attempts < 6; attempts++) {
    try {
      await pdb.prepare("UPDATE pages SET slug = ?, title = ?, body_md = ?, published = ?, show_in_navigation = ?, navigation_label = ?, navigation_order = ?, navigation_new_tab = ?, meta_description = ?, updated_at = ?, published_at = ? WHERE id = ? AND tenant_id = ?")
        .bind(slug, title, body_md, published, showInNavigation, navigationLabel, navigationOrder, navigationNewTab, metaDescription, now, publishedAt, page.id, tenant.id).run();
      break;
    } catch (e: any) {
      const msg = String(e?.message || "");
      if (/UNIQUE|unique|already/i.test(msg) && attempts < 5) {
        slug = withSlugSuffix(slug, 100);
        continue;
      }
      throw e;
    }
  }
  const updated = await pdb.prepare("SELECT * FROM pages WHERE id = ?").bind(page.id).first<Page>();
  c.executionCtx.waitUntil(purgeTenant(c.env, tenant, ["/", "/" + page.slug, "/" + slug, `/pages/${page.slug}`, `/pages/${slug}`, "/sitemap.xml"]).catch(()=>{}));
  return c.json({ page: updated ? pageToJson(updated) : { id: page.id, slug, title, body_md, published: !!published, show_in_navigation: !!showInNavigation, navigation_label: navigationLabel, navigation_order: navigationOrder, navigation_new_tab: !!navigationNewTab, meta_description: metaDescription } });
});

app.delete("/api/v1/blogs/:blogId/pages/:id", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "posts.delete")) return c.json({ error: "forbidden" }, 403);
  const page = await tenantDb(c.env, tenant).prepare("SELECT * FROM pages WHERE id = ? AND tenant_id = ?").bind(Number(c.req.param("id")), tenant.id).first<Page>();
  if (!page) return c.json({ error: "page not found" }, 404);
  await tenantDb(c.env, tenant).prepare("DELETE FROM pages WHERE id = ? AND tenant_id = ?").bind(page.id, tenant.id).run();
  try {
    const navLinks = parseNavigationLinks(tenant as any);
    const href = `/pages/${page.slug}`;
    const filtered = navLinks.filter((l) => l.href !== href);
    if (filtered.length !== navLinks.length) {
      await c.env.DB.prepare("UPDATE tenants SET navigation_links_json = ? WHERE id = ?").bind(JSON.stringify(filtered), tenant.id).run();
    }
  } catch {}
  c.executionCtx.waitUntil(purgeTenant(c.env, tenant, ["/", "/" + page.slug, `/pages/${page.slug}`, "/sitemap.xml"]).catch(()=>{}));
  queueBlogAudit(c, tenant.id, account.id, "page_deleted", page.slug);
  return new Response(null, { status: 204 });
});

// ---------------------------------------------------------------------------
// Landing pages — CRUD mirroring /admin/b/:id/landing handlers.
// Writes are owner-only (like the admin UI); reads need any membership role.
// Every endpoint requires landing eligibility for the blog's owner account.
// ---------------------------------------------------------------------------

function landingToJson(page: LandingPage) {
  let content: unknown;
  try {
    content = parseLandingContent(page.content_json);
  } catch {
    content = parseLandingContent({});
  }
  return {
    id: page.id,
    slug: page.slug,
    title: page.title,
    design: page.design,
    content,
    meta_description: page.meta_description ?? null,
    published: !!page.published,
    created_at: page.created_at,
    updated_at: page.updated_at,
    published_at: page.published_at ?? null,
  };
}

async function landingApiPreamble(c: any): Promise<{ account: Account; tenant: Tenant; role: MembershipRole } | Response> {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role) return c.json({ error: "forbidden" }, 403);
  const eligible = await tenantCanUseLandingPages(c.env, tenant.id).catch(() => false);
  if (!eligible) return c.json({ error: LANDING_NOT_AVAILABLE }, 403);
  return { account, tenant, role };
}

app.get("/api/v1/blogs/:blogId/landing", async (c) => {
  const pre = await landingApiPreamble(c);
  if (pre instanceof Response) return pre;
  const { results } = await tenantDb(c.env, pre.tenant).prepare("SELECT * FROM landing_pages WHERE tenant_id = ? ORDER BY updated_at DESC").bind(pre.tenant.id).all<LandingPage>();
  return c.json({ landing_pages: results.map(landingToJson) });
});

app.get("/api/v1/blogs/:blogId/landing/:id", async (c) => {
  const pre = await landingApiPreamble(c);
  if (pre instanceof Response) return pre;
  const page = await tenantDb(c.env, pre.tenant).prepare("SELECT * FROM landing_pages WHERE id = ? AND tenant_id = ?").bind(Number(c.req.param("id")), pre.tenant.id).first<LandingPage>();
  if (!page) return c.json({ error: "landing page not found" }, 404);
  return c.json({ landing_page: landingToJson(page) });
});

app.post("/api/v1/blogs/:blogId/landing", async (c) => {
  const pre = await landingApiPreamble(c);
  if (pre instanceof Response) return pre;
  const { account, tenant, role } = pre;
  if (role !== "owner") return c.json({ error: "forbidden" }, 403);
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: "invalid JSON body" }, 400); }
  const title = String(body?.title ?? "").trim().slice(0, 200);
  let slug = slugify(String(body?.slug ?? "")).slice(0, 100) || slugify(title).slice(0, 100);
  if (!title || !slug) return c.json({ error: "title is required (and it must produce a valid slug)" }, 400);
  const design = body?.design === undefined || body?.design === null || String(body.design) === ""
    ? DEFAULT_LANDING_DESIGN
    : String(body.design);
  if (!LANDING_DESIGNS.some((d) => d.id === design)) return c.json({ error: `unknown design (choose one of: ${LANDING_DESIGNS.map((d) => d.id).join(", ")})` }, 400);
  if ((await countLandingPages(c.env, tenant).catch(() => 0)) >= MAX_LANDING_PAGES)
    return c.json({ error: `at most ${MAX_LANDING_PAGES} landing pages per blog` }, 409);
  const content = parseLandingContent(body?.content ?? {});
  const imageError = await validateLandingImages(c, tenant, content);
  if (imageError) return c.json({ error: imageError }, 400);
  const metaDescription = (body?.meta_description !== undefined ? String(body.meta_description).trim().slice(0, 300) : null) || null;
  const published = body?.published ? 1 : 0;
  const pdb = tenantDb(c.env, tenant);
  slug = await uniqueLandingSlug(pdb, tenant.id, slug, undefined, 100);
  const now = Math.floor(Date.now() / 1000);
  let res: any;
  for (let attempts = 0; attempts < 6; attempts++) {
    try {
      res = await pdb.prepare("INSERT INTO landing_pages (tenant_id, slug, title, design, content_json, meta_description, published, created_at, updated_at, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(tenant.id, slug, title, design, JSON.stringify(content), metaDescription, published, now, now, published ? now : null).run();
      break;
    } catch (e: any) {
      const msg = String(e?.message || "");
      if (/UNIQUE|unique|already/i.test(msg) && attempts < 5) {
        slug = withSlugSuffix(slug, 100);
        continue;
      }
      throw e;
    }
  }
  const id = res.meta.last_row_id as number;
  const page = await pdb.prepare("SELECT * FROM landing_pages WHERE id = ?").bind(id).first<LandingPage>();
  c.executionCtx.waitUntil(purgeTenant(c.env, tenant, [`/landing/${slug}`, "/sitemap.xml"]).catch(() => {}));
  queueBlogAudit(c, tenant.id, account.id, published ? "landing_published" : "landing_created", slug);
  return c.json({ landing_page: page ? landingToJson(page) : { id, slug, title, design, content, meta_description: metaDescription, published: !!published } }, 201);
});

app.patch("/api/v1/blogs/:blogId/landing/:id", async (c) => {
  const pre = await landingApiPreamble(c);
  if (pre instanceof Response) return pre;
  const { account, tenant, role } = pre;
  if (role !== "owner") return c.json({ error: "forbidden" }, 403);
  const pdb = tenantDb(c.env, tenant);
  const page = await pdb.prepare("SELECT * FROM landing_pages WHERE id = ? AND tenant_id = ?").bind(Number(c.req.param("id")), tenant.id).first<LandingPage>();
  if (!page) return c.json({ error: "landing page not found" }, 404);
  let body: any;
  try { body = await c.req.json(); } catch { return c.json({ error: "invalid JSON body" }, 400); }
  const title = body?.title !== undefined ? String(body.title).trim().slice(0, 200) : page.title;
  let slug = page.slug;
  if (body?.slug !== undefined) {
    slug = slugify(String(body.slug)).slice(0, 100) || slugify(title).slice(0, 100);
    if (!slug) return c.json({ error: "slug is required" }, 400);
    if (slug !== page.slug) slug = await uniqueLandingSlug(pdb, tenant.id, slug, page.id, 100);
  }
  if (!title) return c.json({ error: "title is required" }, 400);
  const design = body?.design !== undefined ? String(body.design) : page.design;
  if (!LANDING_DESIGNS.some((d) => d.id === design)) return c.json({ error: `unknown design (choose one of: ${LANDING_DESIGNS.map((d) => d.id).join(", ")})` }, 400);
  let contentJson = page.content_json;
  if (body?.content !== undefined) {
    const content = parseLandingContent(body.content);
    const imageError = await validateLandingImages(c, tenant, content);
    if (imageError) return c.json({ error: imageError }, 400);
    contentJson = JSON.stringify(content);
  }
  const metaDescription = body?.meta_description !== undefined ? (String(body.meta_description).trim().slice(0, 300) || null) : (page.meta_description ?? null);
  const published = body?.published !== undefined ? (body.published ? 1 : 0) : page.published;
  const now = Math.floor(Date.now() / 1000);
  const publishedAt = published ? (page.published_at ?? now) : null;
  const isHome = Number((tenant as any).home_landing_page_id ?? 0) === page.id;
  // Unpublishing the homepage page: clear the index-DB pointer FIRST so
  // a failed second write just leaves the blog as homepage (spec).
  if (isHome && !published) {
    await c.env.DB.prepare("UPDATE tenants SET home_landing_page_id = NULL WHERE id = ?").bind(tenant.id).run();
  }
  for (let attempts = 0; attempts < 6; attempts++) {
    try {
      await pdb.prepare("UPDATE landing_pages SET slug = ?, title = ?, design = ?, content_json = ?, meta_description = ?, published = ?, updated_at = ?, published_at = ? WHERE id = ? AND tenant_id = ?")
        .bind(slug, title, design, contentJson, metaDescription, published, now, publishedAt, page.id, tenant.id).run();
      break;
    } catch (e: any) {
      const msg = String(e?.message || "");
      if (/UNIQUE|unique|already/i.test(msg) && attempts < 5) {
        slug = withSlugSuffix(slug, 100);
        continue;
      }
      throw e;
    }
  }
  const updated = await pdb.prepare("SELECT * FROM landing_pages WHERE id = ?").bind(page.id).first<LandingPage>();
  c.executionCtx.waitUntil(purgeTenant(c.env, tenant, [
    `/landing/${page.slug}`, `/landing/${slug}`, "/sitemap.xml",
    ...(isHome ? ["/"] : []),
  ]).catch(() => {}));
  return c.json({ landing_page: updated ? landingToJson(updated) : { id: page.id, slug, title, design } });
});

app.delete("/api/v1/blogs/:blogId/landing/:id", async (c) => {
  const pre = await landingApiPreamble(c);
  if (pre instanceof Response) return pre;
  const { account, tenant, role } = pre;
  if (role !== "owner") return c.json({ error: "forbidden" }, 403);
  const page = await tenantDb(c.env, tenant).prepare("SELECT * FROM landing_pages WHERE id = ? AND tenant_id = ?").bind(Number(c.req.param("id")), tenant.id).first<LandingPage>();
  if (!page) return c.json({ error: "landing page not found" }, 404);
  const isHome = Number((tenant as any).home_landing_page_id ?? 0) === page.id;
  // Clear the homepage pointer first (index DB), then delete (posts DB).
  if (isHome) await c.env.DB.prepare("UPDATE tenants SET home_landing_page_id = NULL WHERE id = ?").bind(tenant.id).run();
  await tenantDb(c.env, tenant).prepare("DELETE FROM landing_pages WHERE id = ? AND tenant_id = ?").bind(page.id, tenant.id).run();
  c.executionCtx.waitUntil(purgeTenant(c.env, tenant, [`/landing/${page.slug}`, "/sitemap.xml", ...(isHome ? ["/"] : [])]).catch(() => {}));
  queueBlogAudit(c, tenant.id, account.id, "landing_deleted", page.slug);
  return new Response(null, { status: 204 });
});

// ---------------------------------------------------------------------------
// Media (P0)
// ---------------------------------------------------------------------------

app.get("/api/v1/blogs/:blogId/media", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role) return c.json({ error: "forbidden" }, 403);
  const items = await listMedia(c.env, tenant.id);
  return c.json({ media: items });
});

app.post("/api/v1/blogs/:blogId/media", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "media.upload")) return c.json({ error: "forbidden" }, 403);
  let form: FormData;
  try { form = await c.req.formData(); } catch { return c.json({ error: "expected multipart/form-data with a file field" }, 400); }
  const file = form.get("file") as unknown as File | null;
  if (!(file instanceof File)) return c.json({ error: "file is required" }, 400);
  const type = file.type;
  if (isAudioMime(type)) {
    if (file.size > MAX_UPLOAD) return c.json({ error: "audio too large" }, 413);
    let audio: { key: string; url: string; snippet: string; originalName: string };
    const audioBytes = new Uint8Array(await file.arrayBuffer());
    try {
      audio = prepareAudioUpload(tenant.id, audioBytes, file.name);
    } catch {
      return c.json({ error: "unsupported audio file (expected MP3)" }, 400);
    }
    await c.env.MEDIA.put(audio.key, audioBytes, { httpMetadata: { contentType: AUDIO_MIME, cacheControl: "public, max-age=31536000, immutable" }, customMetadata: { originalName: audio.originalName } });
    queueBlogAudit(c, tenant.id, account.id, "media_uploaded", file.name);
    return c.json({ key: audio.key, url: audio.url, snippet: audio.snippet }, 201);
  }
  if (!ALLOWED_IMAGE.has(type) || (await detectedImageType(file)) !== type) return c.json({ error: "unsupported image type" }, 400);
  if (file.size > MAX_UPLOAD) return c.json({ error: "image too large" }, 413);
  const rand = crypto.randomUUID().slice(0, 8);
  const key = `${tenant.id}/${Date.now()}-${rand}.${EXT[type]}`;
  // Keep the pre-shrink original when the uploader sends one, so exports and
  // future migrations are not stuck with the optimized derivative.
  const original = form.get("original") as unknown as File | null;
  let originalKey: string | null = null;
  if (original instanceof File && original.size > 0) {
    const originalType = original.type;
    if (!ALLOWED_IMAGE.has(originalType) || (await detectedImageType(original)) !== originalType) {
      return c.json({ error: "unsupported original image type" }, 400);
    }
    if (original.size > MAX_UPLOAD) return c.json({ error: "original image too large" }, 413);
    originalKey = `${key.slice(0, key.lastIndexOf("."))}.orig.${EXT[originalType]}`;
    await c.env.MEDIA.put(originalKey, await original.arrayBuffer(), { httpMetadata: { contentType: originalType, cacheControl: "public, max-age=31536000, immutable" }, customMetadata: { originalName: original.name.slice(0, 200), derivativeOf: key } });
  }
  await c.env.MEDIA.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: type, cacheControl: "public, max-age=31536000, immutable" }, customMetadata: { originalName: file.name.slice(0, 200), ...(originalKey ? { originalKey } : {}) } });
  const url = `/media/${key}`;
  queueBlogAudit(c, tenant.id, account.id, "media_uploaded", file.name);
  return c.json({ key, url, markdown: `![](${url})` }, 201);
});

app.delete("/api/v1/blogs/:blogId/media", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "media.delete")) return c.json({ error: "forbidden" }, 403);
  const keyParam = c.req.query("key") || "";
  let key = keyParam;
  if (!key) {
    try { const body: any = await c.req.json(); key = String(body?.key ?? body?.file ?? ""); } catch {}
  }
  if (!key) return c.json({ error: "key is required (query ?key= or JSON {key})" }, 400);
  const fullKey = key.includes("/") ? key : `${tenant.id}/${key}`;
  if (!fullKey.startsWith(`${tenant.id}/`)) return c.json({ error: "forbidden" }, 403);
  if (fullKey.includes("..") || fullKey.includes("\n")) return c.json({ error: "invalid key" }, 400);
  if (fullKey.slice(`${tenant.id}/`.length).startsWith("avatar-") || fullKey.slice(`${tenant.id}/`.length).startsWith("favicon-")) return c.json({ error: "This image is the blog profile photo and cannot be deleted here." }, 409);
  await c.env.MEDIA.delete(fullKey);
  queueBlogAudit(c, tenant.id, account.id, "media_deleted", fullKey);
  return new Response(null, { status: 204 });
});

app.post("/api/v1/blogs/:blogId/avatar", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "settings.manage")) return c.json({ error: "forbidden" }, 403);
  let form: FormData;
  try { form = await c.req.formData(); } catch { return c.json({ error: "expected multipart/form-data with a file field" }, 400); }
  const file = form.get("file") as unknown as File | null;
  if (!(file instanceof File)) return c.json({ error: "file is required" }, 400);
  if (!ALLOWED_IMAGE.has(file.type) || (await detectedImageType(file)) !== file.type) return c.json({ error: "unsupported image type" }, 400);
  if (file.size > MAX_UPLOAD) return c.json({ error: "image too large" }, 413);
  const rand = crypto.randomUUID().slice(0, 8);
  const key = `${tenant.id}/avatar-${rand}.${EXT[file.type]}`;
  await c.env.MEDIA.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type, cacheControl: "public, max-age=31536000, immutable" } });
  if ((tenant as any).avatar_key) c.executionCtx.waitUntil(c.env.MEDIA.delete((tenant as any).avatar_key));
  await c.env.DB.prepare("UPDATE tenants SET avatar_key = ? WHERE id = ?").bind(key, tenant.id).run();
  c.executionCtx.waitUntil(purgeTenantEverywhere(c.env, tenant).catch(() => {}));
  return c.json({ url: `/media/${key}`, key }, 201);
});

app.post("/api/v1/blogs/:blogId/avatar/remove", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "settings.manage")) return c.json({ error: "forbidden" }, 403);
  if ((tenant as any).avatar_key) {
    c.executionCtx.waitUntil(c.env.MEDIA.delete((tenant as any).avatar_key));
    await c.env.DB.prepare("UPDATE tenants SET avatar_key = NULL WHERE id = ?").bind(tenant.id).run();
    c.executionCtx.waitUntil(purgeTenantEverywhere(c.env, tenant).catch(() => {}));
  }
  return c.json({ ok: true });
});

app.post("/api/v1/blogs/:blogId/favicon", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "settings.manage")) return c.json({ error: "forbidden" }, 403);
  if (!(await tenantHasPaidPlan(c.env, tenant.id))) return c.json({ error: "Custom favicons are available on a paid plan." }, 402);
  let storedKey: string | null = null;
  try {
    const form = await c.req.formData();
    const file = form.get("file") as unknown as File | null;
    if (!(file instanceof File)) return c.json({ error: "file is required (PNG or ICO, max 1 MB)" }, 400);
    if (file.size > 1024 * 1024) return c.json({ error: "Favicon is too large (maximum 1 MB)." }, 413);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const isPng = isPngBytes(bytes);
    const isIco = isIcoBytes(bytes);
    if (!isPng && !isIco) return c.json({ error: "The uploaded file is not a valid PNG or ICO." }, 400);
    let outBytes: Uint8Array = bytes;
    if (isPng) outBytes = makeIco([{ size: 256, bytes }]);
    const key = `${tenant.id}/favicon-${crypto.randomUUID().slice(0, 8)}.ico`;
    storedKey = key;
    await c.env.MEDIA.put(key, outBytes, { httpMetadata: { contentType: "image/x-icon", cacheControl: "public, max-age=3600" }, customMetadata: { originalName: file.name.slice(0, 200) } });
    if ((tenant as any).favicon_key) c.executionCtx.waitUntil(c.env.MEDIA.delete((tenant as any).favicon_key));
    await c.env.DB.prepare("UPDATE tenants SET favicon_key = ? WHERE id = ?").bind(key, tenant.id).run();
    c.executionCtx.waitUntil(purgeTenantEverywhere(c.env, tenant).catch(() => {}));
    return c.json({ ok: true, key, url: `/media/${key}` }, 201);
  } catch (e: any) {
    if (storedKey) c.executionCtx.waitUntil(c.env.MEDIA.delete(storedKey));
    return c.json({ error: e?.message || "favicon upload failed" }, 500);
  }
});

app.post("/api/v1/blogs/:blogId/favicon/remove", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "settings.manage")) return c.json({ error: "forbidden" }, 403);
  if ((tenant as any).favicon_key) {
    c.executionCtx.waitUntil(c.env.MEDIA.delete((tenant as any).favicon_key));
    await c.env.DB.prepare("UPDATE tenants SET favicon_key = NULL WHERE id = ?").bind(tenant.id).run();
    c.executionCtx.waitUntil(purgeTenantEverywhere(c.env, tenant).catch(() => {}));
  }
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Metrics + Tags (P1)
// ---------------------------------------------------------------------------

app.get("/api/v1/blogs/:blogId/metrics", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role) return c.json({ error: "forbidden" }, 403);
  if (!metricsConfigured(c.env)) return c.json({ error: "metrics not configured" }, 503);
  const daysParam = Number(c.req.query("days") || c.req.query("range") || "30");
  const days = [7,30,90].includes(daysParam) ? daysParam : 30;
  try {
    const report = await metricsReport(c.env, tenant.id, days);
    return c.json({ metrics: report });
  } catch (e) {
    return c.json({ error: "metrics report failed", detail: String((e as Error)?.message ?? e) }, 502);
  }
});

app.get("/api/v1/blogs/:blogId/tags", async (c) => {
  const account = await apiAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role) return c.json({ error: "forbidden" }, 403);
  const { results } = await tenantDb(c.env, tenant).prepare("SELECT tags_json FROM posts WHERE tenant_id = ?").bind(tenant.id).all<{ tags_json: string | null }>();
  const set = new Set<string>();
  for (const row of results) {
    try {
      const parsed = JSON.parse(row.tags_json || "[]");
      if (Array.isArray(parsed)) for (const t of parsed) if (typeof t === "string" && t) set.add(t);
    } catch {}
  }
  const tags = [...set].sort((a,b)=>a.localeCompare(b));
  return c.json({ tags });
});


// ---------------------------------------------------------------------------
// Custom domain onboarding (Cloudflare for SaaS). All require the API token.
// ---------------------------------------------------------------------------

// Connect a customer's domain to a tenant. Registers the hostname with
// Cloudflare and returns the DNS records the customer needs to add.
// Body (JSON): { tenant_slug, hostname }
app.post("/api/domains", async (c) => {
  if (!authorized(c)) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);

  let payload: any;
  try {
    payload = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }

  const tenant_slug = String(payload?.tenant_slug ?? "");
  const hostname = String(payload?.hostname ?? "")
    .trim()
    .toLowerCase();

  if (!tenant_slug || !hostname)
    return c.json({ error: "tenant_slug and hostname are required" }, 400);
  if (!validHostname(hostname, c.env.ROOT_DOMAIN.toLowerCase()))
    return c.json(
      {
        error:
          "invalid hostname. Use a subdomain like blog.theircompany.com, not your own zone.",
      },
      400
    );

  const tenant = await c.env.DB.prepare("SELECT * FROM tenants WHERE slug = ?")
    .bind(tenant_slug)
    .first<Tenant>();
  if (!tenant) return c.json({ error: "unknown tenant" }, 404);

  // Is this hostname already claimed by a different tenant?
  const existing = await c.env.DB.prepare(
    "SELECT tenant_id FROM domains WHERE hostname = ?"
  )
    .bind(hostname)
    .first<{ tenant_id: number }>();
  if (existing && existing.tenant_id !== tenant.id)
    return c.json({ error: "hostname already connected to another blog" }, 409);

  // Register with Cloudflare (or fetch the existing registration).
  let created = await createCustomHostname(c.env, hostname);
  if (!created.ok) {
    const found = await findCustomHostname(c.env, hostname);
    const hit = Array.isArray(found.result) ? found.result[0] : null;
    if (hit) created = { ...created, ok: true, result: hit };
    else
      return c.json(
        { error: "cloudflare rejected the hostname", detail: created.errors },
        502
      );
  }

  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    `INSERT INTO domains (hostname, tenant_id, cf_hostname_id, status, created_at)
     VALUES (?, ?, ?, 'pending', ?)
     ON CONFLICT (hostname)
     DO UPDATE SET cf_hostname_id = excluded.cf_hostname_id`
  )
    .bind(hostname, tenant.id, created.result?.id ?? null, now)
    .run();

  return c.json(instructions(c.env, hostname, created.result));
});

// Check verification status; flips the domain live once Cloudflare reports it
// active. Poll this from your onboarding UI until { active: true }.
app.get("/api/domains/:hostname", async (c) => {
  if (!authorized(c)) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);

  const hostname = c.req.param("hostname").toLowerCase();
  const row = await c.env.DB.prepare(
    "SELECT * FROM domains WHERE hostname = ?"
  )
    .bind(hostname)
    .first<{ tenant_id: number; cf_hostname_id: string; status: string }>();
  if (!row) return c.json({ error: "hostname not found" }, 404);

  const cfRes = row.cf_hostname_id
    ? await getCustomHostname(c.env, row.cf_hostname_id)
    : await findCustomHostname(c.env, hostname);
  const result = Array.isArray(cfRes.result) ? cfRes.result[0] : cfRes.result;
  if (!result) return c.json({ error: "not found at cloudflare" }, 404);

  // Activate on first confirmed success.
  if (isActive(result) && row.status !== "active") {
    await c.env.DB.prepare(
      "UPDATE domains SET status = 'active' WHERE hostname = ?"
    )
      .bind(hostname)
      .run();
    // Convenience mirror for the simple single-domain case.
    await c.env.DB.prepare(
      "UPDATE tenants SET custom_domain = ? WHERE id = ?"
    )
      .bind(hostname, row.tenant_id)
      .run();
    c.executionCtx.waitUntil(purgeHost(hostname, ["/", "/sitemap.xml"]).catch(() => {}));
  }

  return c.json(instructions(c.env, hostname, result));
});

// Disconnect a domain.
app.delete("/api/domains/:hostname", async (c) => {
  if (!authorized(c)) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);

  const hostname = c.req.param("hostname").toLowerCase();
  const row = await c.env.DB.prepare(
    "SELECT cf_hostname_id, tenant_id FROM domains WHERE hostname = ?"
  )
    .bind(hostname)
    .first<{ cf_hostname_id: string; tenant_id: number }>();
  if (!row) return c.json({ error: "hostname not found" }, 404);

  if (row.cf_hostname_id)
    await deleteCustomHostname(c.env, row.cf_hostname_id);

  await c.env.DB.prepare("DELETE FROM domains WHERE hostname = ?")
    .bind(hostname)
    .run();
  await c.env.DB.prepare(
    "UPDATE tenants SET custom_domain = NULL WHERE custom_domain = ?"
  )
    .bind(hostname)
    .run();

  return c.json({ ok: true, hostname, removed: true });
});

// ---------------------------------------------------------------------------
// Accounts (platform token). Create/reset a login and grant it a blog.
// Body (JSON): { tenant_slug, email, password }
// If the email already exists, its password is reset and it's given access to
// the blog (so this doubles as "add an owner to a blog").
// ---------------------------------------------------------------------------
app.post("/api/users", async (c) => {
  if (!authorized(c)) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);

  let payload: any;
  try {
    payload = await c.req.json();
  } catch {
    return c.json({ error: "invalid JSON body" }, 400);
  }
  const tenant_slug = String(payload?.tenant_slug ?? "");
  const email = String(payload?.email ?? "").trim().toLowerCase();
  const password = String(payload?.password ?? "");
  if (!tenant_slug || !email || password.length < 8)
    return c.json(
      { error: "tenant_slug, email and a password (8+ chars) are required" },
      400
    );

  const tenant = await c.env.DB.prepare("SELECT * FROM tenants WHERE slug = ?")
    .bind(tenant_slug)
    .first<Tenant>();
  if (!tenant) return c.json({ error: "unknown tenant" }, 404);

  const pw_hash = await hashPassword(password);
  const now = Math.floor(Date.now() / 1000);

  // Upsert the account (reset password if it already exists).
  await c.env.DB.prepare(
    `INSERT INTO accounts (email, pw_hash, created_at) VALUES (?, ?, ?)
     ON CONFLICT (email) DO UPDATE SET pw_hash = excluded.pw_hash`
  )
    .bind(email, pw_hash, now)
    .run();
  const account = await c.env.DB.prepare("SELECT id FROM accounts WHERE email = ?")
    .bind(email)
    .first<{ id: number }>();

  // Grant access to the blog (no-op if already granted).
  await c.env.DB.prepare(
    `INSERT INTO memberships (account_id, tenant_id, role, created_at)
     VALUES (?, ?, 'owner', ?) ON CONFLICT (account_id, tenant_id) DO NOTHING`
  )
    .bind(account!.id, tenant.id, now)
    .run();

  return c.json({ ok: true, email, tenant: tenant_slug });
});

// ---------------------------------------------------------------------------
// Admin UI. Session-cookie auth. An account can manage several blogs; every
// blog-scoped route resolves the blog from the URL and verifies membership.
// ---------------------------------------------------------------------------

// The blog identified by :blogId, but ONLY if the logged-in account owns it.
// Returns null if there's no session, or the account doesn't have access.
async function ownedBlog(c: any, account: Account): Promise<Tenant | null> {
  return (await c.env.DB.prepare(
    `SELECT t.*, m.role AS membership_role FROM tenants t
       JOIN memberships m ON m.tenant_id = t.id
      WHERE t.public_id = ? AND m.account_id = ? AND t.deleted_at IS NULL`
  )
    .bind(c.req.param("blogId"), account.id)
    .first()) as (Tenant & { membership_role: MembershipRole }) | null;
}

async function membershipRoleFor(
  env: Bindings,
  accountId: number,
  tenantId: number
): Promise<MembershipRole | null> {
  const row = await env.DB.prepare(
    "SELECT role FROM memberships WHERE tenant_id = ? AND account_id = ?"
  ).bind(tenantId, accountId).first<{ role: MembershipRole }>();
  return row?.role ?? null;
}

async function tenantHasPaidPlan(env: Bindings, tenantId: number): Promise<boolean> {
  try {
    const owner = await env.DB.prepare(
      `SELECT COALESCE(a.billing_status, 'inactive') AS billing_status, a.crypto_paid_through, a.vip_granted_at, a.vip_expires_at
         FROM memberships m JOIN accounts a ON a.id = m.account_id
        WHERE m.tenant_id = ? AND m.role = 'owner' LIMIT 1`
    ).bind(tenantId).first<{ billing_status: string; crypto_paid_through?: number | null; vip_granted_at?: number | null; vip_expires_at?: number | null }>();
    return accountHasPaidPlan(owner || {});
  } catch {
    const owner = await env.DB.prepare(
      `SELECT COALESCE(a.billing_status, 'inactive') AS billing_status, a.crypto_paid_through
         FROM memberships m JOIN accounts a ON a.id = m.account_id
        WHERE m.tenant_id = ? AND m.role = 'owner' LIMIT 1`
    ).bind(tenantId).first<{ billing_status: string; crypto_paid_through?: number | null }>();
    return accountHasPaidPlan(owner || {});
  }
}

function queueBlogAudit(c: any, tenantId: number, actorId: number, action: string, target = ""): void {
  c.executionCtx.waitUntil((async () => {
    if (!(await tenantHasPaidPlan(c.env, tenantId))) return;
    recordAuditEvent(c.env, tenantId, { action, target, actor: String(actorId) });
  })().catch((error) => console.error("audit event failed", error)));
}

async function postAuthors(env: Bindings, tenant: Tenant): Promise<Array<{ id: number; label: string; email: string; displayName: string | null }>> {
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.email, m.role, m.display_name FROM memberships m
       JOIN accounts a ON a.id = m.account_id
      WHERE m.tenant_id = ?
      ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END, a.email`
  ).bind(tenant.id).all<{ id: number; email: string; role: MembershipRole; display_name: string | null }>();
  return results.map((author) => ({
    id: author.id,
    email: author.email,
    displayName: author.display_name,
    label: `${author.display_name || author.email} — ${author.role}`,
  }));
}

// Resolve { account, tenant } for a blog-scoped route, or an appropriate
// redirect: to login if signed out, to the blog list if the blog isn't theirs.
// Suspended check runs before tenant lookup so suspended accounts learn
// nothing about blog existence or membership from error codes.
async function blogContext(
  c: any
): Promise<
  { account: Account; tenant: Tenant; role: MembershipRole } | { redirect: string } | { suspended: true; account: Account }
> {
  const account = await currentAccount(c);
  if (!account) return { redirect: "/admin/login" };
  if (isSuspended(account)) return { suspended: true, account };
  if (!isEmailVerified(account) && emailEnabled(c.env)) return { redirect: "/verify-pending" };
  const tenant = await ownedBlog(c, account);
  if (!tenant) return { redirect: "/admin" };
  try {
    (tenant as any).landing_available = await tenantCanUseLandingPages(c.env, tenant.id);
  } catch { (tenant as any).landing_available = false; }
  return { account, tenant, role: (tenant as Tenant & { membership_role: MembershipRole }).membership_role };
}

function suspendedResponse(c: any, account: Account) {
  return c.html(suspendedAccountPage(account), 403);
}

function requireBlogCapability(
  c: any,
  ctx: { role: MembershipRole },
  capability: Capability
): Response | null {
  if (can(ctx.role, capability)) return null;
  return c.text("You do not have permission to perform this action.", 403);
}

async function checkedFeaturedImage(
  env: Bindings,
  tenantId: number,
  value: unknown
): Promise<string | null> {
  const key = String(value ?? "").trim();
  if (!key) return null;
  const prefix = `${tenantId}/`;
  const file = key.startsWith(prefix) ? key.slice(prefix.length) : "";
  if (!file || !validLibraryFile(file) || key !== mediaKey(tenantId, file))
    throw new Error("Invalid featured image.");
  if (!(await env.MEDIA.head(key))) throw new Error("Featured image not found.");
  return key;
}

app.get("/admin/login", async (c) => {
  if (await currentAccount(c)) {
    const tok = c.req.query("invite");
    if (tok) return c.redirect(`/admin/invite/${encodeURIComponent(tok)}`);
    return c.redirect("/admin");
  }
  clearSessionCookie(c);
  const inviteToken = c.req.query("invite");
  let invite: { token: string; email: string; title: string; role: string } | undefined;
  if (inviteToken) {
    const h = await sha256hex(inviteToken);
    const now = Math.floor(Date.now() / 1000);
    const row = await c.env.DB.prepare("SELECT i.email, i.role, t.title FROM blog_invitations i JOIN tenants t ON t.id = i.tenant_id WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?").bind(h, now).first<{ email: string; role: string; title: string }>();
    if (row) invite = { token: inviteToken, email: row.email, title: row.title, role: row.role };
  }
  const response = c.html(loginPage(undefined, invite));
  response.headers.set("Cache-Control", "no-store, max-age=0");
  return response;
});

async function forgotPasswordHandler(c: Context<{ Bindings: Bindings }>) {
  if (await currentAccount(c)) return c.redirect("/admin");
  return c.html(forgotPasswordPage());
}

app.get("/admin/forgot", forgotPasswordHandler);
app.get("/admin/forgot-password", (c) => c.redirect("/admin/forgot"));

async function sendForgotPasswordHandler(c: Context<{ Bindings: Bindings }>) {
  await c.env.DB.prepare("DELETE FROM password_resets WHERE expires_at < ?").bind(Math.floor(Date.now() / 1000)).run();
  const form = await c.req.formData();
  const email = String(form.get("email") || "").trim().toLowerCase();
  const generic = "If an account exists for that email, a password reset link is on its way.";
  if (email && email.length <= 320) {
    const account = await c.env.DB.prepare("SELECT id, email FROM accounts WHERE email = ? AND COALESCE(status, 'active') = 'active'")
      .bind(email).first<{ id: number; email: string }>();
    if (account) {
      const rawToken = generateResetToken();
      const tokenHash = await sha256hex(rawToken);
      const now = Math.floor(Date.now() / 1000);
      const recent = await c.env.DB.prepare("SELECT 1 FROM password_resets WHERE account_id = ? AND created_at > ? AND used = 0 LIMIT 1")
        .bind(account.id, now - 300).first();
      if (recent) return c.html(forgotPasswordPage(generic));
      await c.env.DB.prepare("DELETE FROM password_resets WHERE account_id = ?").bind(account.id).run();
      await c.env.DB.prepare("INSERT INTO password_resets (token_hash, account_id, created_at, expires_at, used) VALUES (?, ?, ?, ?, 0)")
        .bind(tokenHash, account.id, now, now + 3600).run();
      const resetUrl = `https://www.blognice.com/admin/reset?token=${encodeURIComponent(rawToken)}`;
      const job: EmailJobMessage = {
        kind: "email-delivery",
        emailKind: "password-reset",
        idempotencyKey: `password-reset:${tokenHash}`,
        to: account.email,
        ...passwordResetEmail({ resetUrl }),
      };
      if (emailEnabled(c.env) || c.env.MAILNICE_API_KEY || c.env.RESEND_API_KEY) {
        // Password resets are transactional and time-sensitive. Await the
        // provider request so a failed fetch cannot be lost with the response.
      const emailEnv = { ...c.env, EMAIL_FROM: c.env.EMAIL_FROM || "blognice <support@mailer.blognice.com>" };
        try {
          const result = await sendEmailDetailed(emailEnv, job);
          if (!result.ok) console.error("Password reset email provider rejected the message", {
            accountId: account.id,
            provider: result.provider,
            detail: result.detail,
          });
        } catch (error) {
          console.error("Password reset email delivery failed", error);
        }
      } else {
        console.info("Password reset link is unavailable because email delivery is not configured", {
          accountId: account.id,
          tokenHashPrefix: tokenHash.slice(0, 12),
        });
      }
    }
  }
  return c.html(forgotPasswordPage(generic));
}
app.post("/admin/forgot", sendForgotPasswordHandler);
app.post("/admin/forgot-password", sendForgotPasswordHandler);

async function resetPasswordFormHandler(c: Context<{ Bindings: Bindings }>) {
  const token = String(c.req.query("token") || "");
  if (!token || token.length > 200) return c.html(resetPasswordPage("", "This reset link is invalid or has expired."), 400);
  const row = await c.env.DB.prepare("SELECT token_hash FROM password_resets WHERE token_hash = ? AND used = 0 AND expires_at > ?")
    .bind(await sha256hex(token), Math.floor(Date.now() / 1000)).first();
  if (!row) return c.html(resetPasswordPage("", "This reset link is invalid or has expired."), 400);
  return c.html(resetPasswordPage(token));
}
app.get("/admin/reset", resetPasswordFormHandler);
app.get("/admin/reset-password", (c) => {
  const token = c.req.query("token");
  return c.redirect(`/admin/reset${token ? `?token=${encodeURIComponent(token)}` : ""}`);
});

async function applyPasswordResetHandler(c: Context<{ Bindings: Bindings }>) {
  const form = await c.req.formData();
  const token = String(form.get("token") || "");
  const password = String(form.get("password") || "");
  const confirm = String(form.get("confirm") || "");
  const tokenHash = await sha256hex(token);
  if (!token || password.length < 8 || password !== confirm) return c.html(resetPasswordPage(token, password !== confirm ? "The passwords do not match." : "Your password must be at least 8 characters."), 400);
  const now = Math.floor(Date.now() / 1000);
  const reset = await c.env.DB.prepare("SELECT account_id FROM password_resets WHERE token_hash = ? AND used = 0 AND expires_at > ?")
    .bind(tokenHash, now).first<{ account_id: number }>();
  if (!reset) return c.html(resetPasswordPage("", "This reset link is invalid or has expired."), 400);
  try {
    const hashStartedAt = Date.now();
    const pwHash = await hashPassword(password);
    console.info("Password hash completed", { algorithm: "scrypt", elapsedMs: Date.now() - hashStartedAt });
    const appliedAt = Math.floor(Date.now() / 1000);
    const writes = await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE accounts SET pw_hash = ?
          WHERE id = ? AND EXISTS (
            SELECT 1 FROM password_resets
             WHERE token_hash = ? AND account_id = ? AND used = 0 AND expires_at > ?
          )`,
      ).bind(pwHash, reset.account_id, tokenHash, reset.account_id, appliedAt),
      c.env.DB.prepare(
        `DELETE FROM sessions
          WHERE account_id = ? AND EXISTS (
            SELECT 1 FROM password_resets
             WHERE token_hash = ? AND account_id = ? AND used = 0 AND expires_at > ?
          )`,
      ).bind(reset.account_id, tokenHash, reset.account_id, appliedAt),
      c.env.DB.prepare("UPDATE password_resets SET used = 1 WHERE token_hash = ? AND used = 0 AND expires_at > ?").bind(tokenHash, appliedAt),
    ]);
    if (!writes[0].meta.changes) {
      return c.html(resetPasswordPage("", "This reset link is invalid or has expired."), 400);
    }
    const session = await createSession(c.env.DB, reset.account_id);
    clearSessionCookie(c);
    setSessionCookie(c, session);
    return c.redirect("/admin?message=Password%20updated");
  } catch (error) {
    console.error("Password reset application failed", error);
    return c.html(resetPasswordPage(token, "We couldn't apply that reset. Please try again or request a new link."), 500);
  }
}
app.post("/admin/reset", applyPasswordResetHandler);
app.post("/admin/reset-password", applyPasswordResetHandler);

// --- Suspension appeals ----------------------------------------------------
// Suspended users can still log in (every route just shows the suspended
// page), so the appeal form is session-authenticated — no magic link needed.
const APPEAL_COOLDOWN_DAYS = 30;
const APPEAL_TEXT_MAX = 5000;

type AppealState = { state: "eligible" } | { state: "pending" } | { state: "denied"; note: string; reappealAt: number };

async function appealState(db: D1Database, accountId: number, now: number): Promise<AppealState> {
  const pending = await db.prepare("SELECT id FROM suspension_appeals WHERE account_id = ? AND status = 'pending'").bind(accountId).first();
  if (pending) return { state: "pending" };
  const last = await db.prepare("SELECT staff_note, decided_at FROM suspension_appeals WHERE account_id = ? AND status = 'denied' ORDER BY decided_at DESC LIMIT 1").bind(accountId).first<{ staff_note: string; decided_at: number }>();
  if (last && last.decided_at + APPEAL_COOLDOWN_DAYS * 86400 > now) {
    return { state: "denied", note: last.staff_note || "", reappealAt: last.decided_at + APPEAL_COOLDOWN_DAYS * 86400 };
  }
  return { state: "eligible" };
}

function appealDate(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

app.get("/admin/appeal", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (!isSuspended(account)) return c.redirect("/admin");
  const state = await appealState(c.env.DB, account.id, Math.floor(Date.now() / 1000));
  if (state.state === "pending") return c.html(appealStatusPage(account, { state: "pending" }));
  if (state.state === "denied") return c.html(appealStatusPage(account, { state: "denied", note: state.note, reappealDate: appealDate(state.reappealAt) }));
  return c.html(appealPage(account));
});

app.post("/admin/appeal", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (!isSuspended(account)) return c.redirect("/admin");
  const now = Math.floor(Date.now() / 1000);
  const state = await appealState(c.env.DB, account.id, now);
  if (state.state === "pending") return c.html(appealStatusPage(account, { state: "pending" }));
  if (state.state === "denied") return c.html(appealStatusPage(account, { state: "denied", note: state.note, reappealDate: appealDate(state.reappealAt) }), 429);
  const form = await c.req.formData();
  const text = String(form.get("text") || "").trim();
  if (!text) return c.html(appealPage(account, "Please write a few sentences about why the suspension should be lifted."), 400);
  if (text.length > APPEAL_TEXT_MAX) return c.html(appealPage(account, `Appeals are limited to ${APPEAL_TEXT_MAX} characters.`, text.slice(0, APPEAL_TEXT_MAX)), 400);
  try {
    await c.env.DB.prepare("INSERT INTO suspension_appeals (account_id, status, appeal_text, created_at) VALUES (?, 'pending', ?, ?)").bind(account.id, text, now).run();
  } catch (e) {
    // UNIQUE race: a pending appeal landed between the check and the insert.
    if (String((e as Error)?.message || "").includes("UNIQUE")) return c.html(appealStatusPage(account, { state: "pending" }));
    throw e;
  }
  return c.html(appealStatusPage(account, { state: "pending" }));
});

// --- API key management (session-authenticated) ----------------------------

async function accountBlogsForDocs(env: Bindings, account: Account): Promise<Array<{ public_id: string; title: string; slug: string }>> {
  const { results } = await env.DB.prepare(
    `SELECT t.public_id, t.title, t.slug FROM tenants t
       JOIN memberships m ON m.tenant_id = t.id
      WHERE m.account_id = ? AND t.deleted_at IS NULL ORDER BY t.title`
  ).bind(account.id).all<{ public_id: string; title: string; slug: string }>();
  return results;
}

app.get("/admin/api-key", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  const row = await c.env.DB.prepare(
    "SELECT api_key_created_at FROM accounts WHERE id = ?"
  )
    .bind(account.id)
    .first<{ api_key_created_at: number | null }>();
  return c.html(
    apiKeyPage(account, c.env.ROOT_DOMAIN, {
      createdAt: row?.api_key_created_at ?? null,
      blogs: await accountBlogsForDocs(c.env, account),
    })
  );
});

app.post("/admin/api-key/regenerate", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  if (!accountHasPaidPlan(account)) return c.redirect("/admin/billing?message=API access is available on a paid plan.");
  const key = generateApiKey();
  const hash = await sha256hex(key);
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    "UPDATE accounts SET api_key_hash = ?, api_key_created_at = ? WHERE id = ?"
  )
    .bind(hash, now, account.id)
    .run();
  // Show the key exactly once.
  return c.html(
    apiKeyPage(account, c.env.ROOT_DOMAIN, { createdAt: now, newKey: key, blogs: await accountBlogsForDocs(c.env, account) })
  );
});

app.post("/admin/api-key/revoke", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  await c.env.DB.prepare(
    "UPDATE accounts SET api_key_hash = NULL, api_key_created_at = NULL WHERE id = ?"
  )
    .bind(account.id)
    .run();
  return c.redirect("/admin/api-key");
});

app.post("/admin/login", async (c) => {
  const form = await c.req.formData();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const inviteToken = String(form.get("invite") ?? c.req.query("invite") ?? "").trim();

  const loginLimit = await checkLoginRateLimit(c, getClientIp(c), email);
  if (!loginLimit.allowed) {
    clearSessionCookie(c);
    const response = c.html(loginPage("Too many failed sign-in attempts. Please try again later."), 429);
    response.headers.set("Cache-Control", "no-store, max-age=0");
    response.headers.set("Retry-After", String(loginLimit.retryAfter || 900));
    return response;
  }

  const account = await c.env.DB.prepare(
    "SELECT id, pw_hash FROM accounts WHERE email = ?"
  )
    .bind(email)
    .first<{ id: number; pw_hash: string }>();

  const ok = account ? await verifyPassword(password, account.pw_hash) : false;
  if (!ok) {
    await recordFailedLogin(c, getClientIp(c), email);
    clearSessionCookie(c);
    let invite: { token: string; email: string; title: string; role: string } | undefined;
    if (inviteToken) {
      const h = await sha256hex(inviteToken);
      const now = Math.floor(Date.now() / 1000);
      const row = await c.env.DB.prepare("SELECT i.email, i.role, t.title FROM blog_invitations i JOIN tenants t ON t.id = i.tenant_id WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?").bind(h, now).first<{ email: string; role: string; title: string }>();
      if (row) invite = { token: inviteToken, email: row.email, title: row.title, role: row.role };
    }
    const response = c.html(loginPage("Wrong email or password.", invite), 401);
    response.headers.set("Cache-Control", "no-store, max-age=0");
    return response;
  }

  await clearFailedLoginForEmail(c, email);

  const token = await createSession(c.env.DB, account!.id);
  try { const ip = getClientIp(c); const ua = String(c.req.header('User-Agent')||'').slice(0,300); await c.env.DB.prepare('UPDATE sessions SET ip=?, user_agent=?, created_via="login" WHERE token=?').bind(ip, ua, token).run(); try { await c.env.DB.prepare('INSERT INTO account_activity (id, account_id, kind, detail, ip, created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(), account!.id, 'login', 'login', ip, Math.floor(Date.now()/1000)).run(); } catch {} } catch {}
  clearSessionCookie(c);
  setSessionCookie(c, token);
  if (inviteToken) {
    const h = await sha256hex(inviteToken);
    const now = Math.floor(Date.now() / 1000);
    const invite = await c.env.DB.prepare("SELECT i.id, i.tenant_id, i.email, i.role, t.public_id FROM blog_invitations i JOIN tenants t ON t.id = i.tenant_id WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?").bind(h, now).first<{ id: number; tenant_id: number; email: string; role: MembershipRole; public_id: string }>();
    if (invite) {
      if (invite.email === email) {
        await c.env.DB.prepare("INSERT INTO memberships (account_id, tenant_id, role, created_at) VALUES (?,?,?,?) ON CONFLICT(account_id,tenant_id) DO UPDATE SET role=excluded.role").bind(account!.id, invite.tenant_id, invite.role, now).run();
        await c.env.DB.prepare("UPDATE blog_invitations SET accepted_at = ? WHERE id = ?").bind(now, invite.id).run();
        return c.redirect(`/admin/b/${invite.public_id}`);
      }
    }
    return c.redirect(`/admin/invite/${encodeURIComponent(inviteToken)}`);
  }
  return c.redirect("/admin");
});

app.post("/admin/logout", async (c) => {
  const token = getSessionToken(c);
  if (token) await destroySession(c.env.DB, token);
  clearSessionCookie(c);
  const next = c.req.query("next");
  if (next && next.startsWith("/")) return c.redirect(next);
  return c.redirect("/admin/login");
});

// Social login with Google (Blognice is the relying party).
app.get("/auth/google", async (c) => handleGoogleStart(c));
app.get("/auth/google/callback", async (c) => handleGoogleCallback(c));

// Account home: the list of this account's blogs.
app.get("/admin", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  if (!isEmailVerified(account) && emailEnabled(c.env)) return c.html(verificationPendingPage(account.email));
  const { results } = await c.env.DB.prepare(
    `SELECT t.public_id, t.slug, t.title, t.description, t.avatar_key, t.topics_json, m.role FROM tenants t
       JOIN memberships m ON m.tenant_id = t.id
      WHERE m.account_id = ? AND t.deleted_at IS NULL ORDER BY t.title`
  )
    .bind(account.id)
    .all<{ public_id: string; slug: string; title: string; description: string | null; avatar_key: string | null; topics_json: string | null; role: MembershipRole }>();
  const owned = results.filter((blog) => blog.role === "owner");
  const collaborations = results.filter((blog) => blog.role !== "owner");
  // With exactly one blog, jump straight in — unless the list was asked for
  // explicitly (the "Blogs" nav link), so that link always shows the picker.
  // Keep a new/incomplete blog on this page so the setup checklist is visible.
  const firstBlogNeedsSetup = owned.length === 1 && (
    !owned[0].description?.trim() || !owned[0].avatar_key || !owned[0].topics_json || owned[0].topics_json === "[]"
  );
  const forceList = c.req.query("list");
  if (!forceList && !firstBlogNeedsSetup && owned.length === 1 && collaborations.length === 0)
    return c.redirect(`/admin/b/${owned[0].public_id}`);
  return c.html(blogListPage(account, owned, collaborations, c.env.ROOT_DOMAIN));
});

app.get("/admin/blogs.json", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.json({ error: "Signed out." }, 401);
  const { results } = await c.env.DB.prepare(
    `SELECT t.public_id, t.slug, t.title, m.role FROM tenants t
       JOIN memberships m ON m.tenant_id = t.id
      WHERE m.account_id = ? AND t.deleted_at IS NULL ORDER BY t.title`
  ).bind(account.id).all<{ public_id: string; slug: string; title: string; role: MembershipRole }>();
  return c.json({ blogs: results });
});

// Create another blog for the logged-in account.
app.get("/admin/new-blog", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  return c.html(newBlogPage(account, c.env.ROOT_DOMAIN));
});

app.post("/admin/new-blog", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);

  const form = await c.req.formData();
  const slug = String(form.get("slug") ?? "").trim().toLowerCase();
  const title = String(form.get("title") ?? "").trim();
  const values = { slug, title };
  const fail = (msg: string, status: 400 | 409 = 400) =>
    c.html(newBlogPage(account, c.env.ROOT_DOMAIN, values, msg), status);

  const ownedCount = await c.env.DB.prepare(
    "SELECT COUNT(*) AS count FROM memberships m JOIN tenants t ON t.id = m.tenant_id WHERE m.account_id = ? AND m.role = 'owner' AND t.deleted_at IS NULL"
  ).bind(account.id).first<{ count: number }>();
  const maxBlogs = maxBlogsForAccount(account as any);
  if ((ownedCount?.count ?? 0) >= maxBlogs)
    return fail(maxBlogs > 1
      ? `Your account can own up to ${maxBlogs} blogs. Collaborations do not count toward this limit.`
      : "Free accounts can own one blog. Upgrade to add more blogs.", 409);

  const slugError = validateSlug(slug);
  if (slugError) return fail(slugError);
  if (!title) return fail("Please enter a blog title.");
  if (await c.env.DB.prepare("SELECT 1 FROM tenants WHERE slug = ?").bind(slug).first())
    return fail("That address is already taken.", 409);

  const now = Math.floor(Date.now() / 1000);
  let blogId: number;
  const publicId = newPublicId();
  try {
    const res = await c.env.DB.prepare(
      "INSERT INTO tenants (public_id, slug, title, description, shard, browser_push_enabled, comments_enabled, created_at) VALUES (?, ?, ?, '', 'primary', 1, 1, ?)"
    )
      .bind(publicId, slug, title, now)
      .run();
    blogId = res.meta.last_row_id as number;
  } catch {
    return fail("That address is already taken.", 409);
  }
  await c.env.DB.prepare(
    "INSERT INTO memberships (account_id, tenant_id, role, created_at) VALUES (?, ?, 'owner', ?)"
  )
    .bind(account.id, blogId, now)
    .run();
  c.executionCtx.waitUntil(purgeMasterSitemap(c.env).catch(() => {}));

  return c.redirect(`/admin/b/${publicId}`);
});

// Live Markdown preview (account-scoped; blog-agnostic).
app.post("/admin/preview", async (c) => {
  if (!(await currentAccount(c))) return c.text("", 401);
  const md = await c.req.text();
  return c.html(renderMarkdown(md));
});

// Add Markdown structure to a draft without saving or changing its wording.
app.post("/admin/b/:blogId/format-markdown", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if ("suspended" in ctx) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const denied = requireBlogCapability(c, ctx, "posts.create");
  if (denied) return c.json({ error: "forbidden" }, 403);
  const requestOrigin = c.req.header("origin");
  const requestUrl = new URL(c.req.url);
  const localRequest = c.env.DEV_TENANT || requestUrl.hostname === "localhost" || requestUrl.hostname === "127.0.0.1";
  const allowedOrigins = new Set(localRequest ? [requestUrl.origin] : [adminOriginOf(c)]);
  if (!requestOrigin || !allowedOrigins.has(requestOrigin)) return c.json({ error: "same-origin request required" }, 403);
  if (!(await tenantHasPaidPlan(c.env, ctx.tenant.id))) return c.json({ error: "AI auto-format is available on a paid plan." }, 402);
  if (oversizedAiRequest(c.req.raw)) return c.json({ error: "request too large" }, 413);
  let input: { text?: unknown };
  try { input = await c.req.json(); } catch { return c.json({ error: "invalid JSON" }, 400); }
  const text = String(input.text ?? "").trim();
  if (!text) return c.json({ error: "Write something before using auto-format." }, 400);
  if (text.length > AI_MARKDOWN_TEXT_MAX) return c.json({ error: `Auto-format supports drafts up to ${AI_MARKDOWN_TEXT_MAX.toLocaleString()} characters.` }, 400);
  const instantMarkdown = confidentLocalMarkdownFormat(text);
  if (instantMarkdown) {
    queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "markdown_formatted_locally", `characters:${text.length}`);
    return c.json({ markdown: instantMarkdown, instant: true, unchanged: instantMarkdown === text });
  }
  let creditReservation: { accountId: number; period: string };
  try { creditReservation = await reserveAiCredits(c.env, ctx.tenant.id, AI_FORMAT_CREDITS); }
  catch (error) { return c.json({ error: error instanceof Error ? error.message : "AI credits unavailable" }, 402); }
  let changedWording = false;
  try {
    const generationInput = {
      messages: markdownFormattingMessages(text), max_tokens: markdownOutputTokenBudget(text), temperature: 0.1,
    };
    let generated: { response?: unknown };
    try {
      generated = await c.env.AI.run(AI_BRIEF_MODEL, generationInput);
    } catch {
      generated = await c.env.AI.run(AI_BRIEF_MODEL, { ...generationInput, temperature: 0 });
    }
    let markdown = formatObviousStructures(normalizedMarkdownResponse(generated.response));
    if (!markdown) throw new Error("The formatting model returned no text.");
    if (markdown.length > AI_MARKDOWN_TEXT_MAX * 2) throw new Error("The formatting result was unexpectedly long.");
    if (!preservesAuthorTokens(text, markdown)) {
      const retry = await c.env.AI.run(AI_BRIEF_MODEL, {
        messages: markdownFormattingRetryMessages(text, markdown), max_tokens: markdownOutputTokenBudget(text), temperature: 0,
      });
      markdown = formatObviousStructures(normalizedMarkdownResponse(retry.response));
      if (!markdown || markdown.length > AI_MARKDOWN_TEXT_MAX * 2 || !preservesAuthorTokens(text, markdown)) {
        changedWording = true;
        throw new Error("The formatting model changed the author's words after retrying.");
      }
    }
    queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "ai_markdown_formatted", `characters:${text.length}`);
    return c.json({ markdown });
  } catch (error) {
    await refundAiCredits(c.env, creditReservation.accountId, creditReservation.period, AI_FORMAT_CREDITS);
    console.error(JSON.stringify({ message: "AI Markdown formatting failed", tenantId: ctx.tenant.id, error: error instanceof Error ? error.message : String(error) }));
    const markdown = conservativeMarkdownFallback(text);
    queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "markdown_formatted_with_fallback", `characters:${text.length}`);
    return c.json({
      markdown,
      warning: changedWording
        ? "AI changed the wording, so Blognice used safe basic formatting instead. No AI credit was used. Review it before saving."
        : "AI was temporarily unavailable, so Blognice used safe basic formatting instead. No AI credit was used. Review it before saving.",
    });
  }
});

// --- Blog-scoped post routes: /admin/b/:blogId/... -------------------------

// Post list for a blog.
app.get("/admin/b/:blogId", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const raw = String(c.req.query("page") || "1");
  const parsed = Number(raw);
  const page = Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 10_000_000 ? parsed : 1;
  const limit = 50;
  const offset = (page - 1) * limit;
  const pdb = tenantDb(c.env, ctx.tenant);
  const [paged, counted] = await Promise.all([
    pdb.prepare(
      "SELECT * FROM posts WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?"
    )
      .bind(ctx.tenant.id, limit + 1, offset)
      .all<Post>(),
    pdb.prepare(
      "SELECT COUNT(*) as count FROM posts WHERE tenant_id = ?"
    )
      .bind(ctx.tenant.id)
      .first<{ count: number }>(),
  ]);
  const hasMore = paged.results.length > limit;
  const results = hasMore ? paged.results.slice(0, limit) : paged.results;
  const total = Number(counted?.count ?? results.length);
  return c.html(postListPage(ctx.account, ctx.tenant, results, c.env.ROOT_DOMAIN, { page, hasMore, total }));
});

// --- Blog-scoped evergreen pages ------------------------------------------

// --- Landing pages (admin, owner-only, landing-eligible owners only) -------

type LandingAdminCtx = { account: Account; tenant: Tenant; role: MembershipRole };

async function landingAdminContext(c: any): Promise<{ ctx: LandingAdminCtx } | { response: Response }> {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return { response: c.redirect(ctx.redirect) };
  if ("suspended" in ctx) return { response: suspendedResponse(c, ctx.account) };
  if (ctx.role !== "owner") return { response: c.text("You do not have permission to perform this action.", 403) };
  const eligible = await tenantCanUseLandingPages(c.env, ctx.tenant.id).catch(() => false);
  if (!eligible) return { response: c.json({ error: LANDING_NOT_AVAILABLE }, 403) };
  return { ctx: ctx as LandingAdminCtx };
}

function landingContentFromForm(form: FormData) {
  const get = (name: string) => String(form.get(name) || "");
  const features = Array.from({ length: 6 }, (_, i) => ({
    title: get(`feature${i + 1}_title`),
    body_md: get(`feature${i + 1}_body`),
    image_key: get(`feature${i + 1}_image_key`) || null,
    link: get(`feature${i + 1}_link`),
  }));
  return {
    hero: { headline: get("headline"), subheadline: get("subheadline"), image_key: get("hero_image_key") || null },
    ctas: [
      { label: get("cta1_label"), href: get("cta1_href") },
      { label: get("cta2_label"), href: get("cta2_href") },
    ],
    intro_md: get("intro_md"),
    features,
    contact: { email: get("contact_email"), phone: get("contact_phone"), address: get("contact_address"), hours: get("contact_hours"), map_url: get("contact_map_url") },
    show_latest_posts: !!form.get("show_latest_posts"),
    show_blog_link: !!form.get("show_blog_link"),
    show_powered_by: !!form.get("show_powered_by"),
    features_heading: get("features_heading"),
    intro_heading: get("intro_heading"),
    posts_heading: get("posts_heading"),
  };
}

async function validateLandingImages(c: any, tenant: Tenant, content: ReturnType<typeof parseLandingContent>): Promise<string | null> {
  const keys = [content.hero.image_key, ...content.features.map((f) => f.image_key)].filter((k): k is string => !!k);
  for (const key of keys) {
    try { await checkedFeaturedImage(c.env, tenant.id, key); }
    catch (e: any) { return `Image "${key}" was not found in this blog's media library.`; }
  }
  return null;
}

app.get("/admin/b/:blogId/landing", async (c) => {
  const got = await landingAdminContext(c);
  if ("response" in got) return got.response;
  const { ctx } = got;
  let pages: LandingPage[] = [];
  try { pages = await listLandingPages(c.env, ctx.tenant); } catch {}
  return c.html(landingListPage(ctx.account, ctx.tenant, pages, { error: c.req.query("error") || undefined, rootDomain: c.env.ROOT_DOMAIN }));
});

app.get("/admin/b/:blogId/landing/new", async (c) => {
  const got = await landingAdminContext(c);
  if ("response" in got) return got.response;
  const { ctx } = got;
  return c.html(landingEditorPage(ctx.account, ctx.tenant, null, parseLandingContent({}), LANDING_DESIGNS, { rootDomain: c.env.ROOT_DOMAIN }));
});

app.get("/admin/b/:blogId/landing/edit/:id", async (c) => {
  const got = await landingAdminContext(c);
  if ("response" in got) return got.response;
  const { ctx } = got;
  const page = await getLandingPage(c.env, ctx.tenant, Number(c.req.param("id"))).catch(() => null);
  if (!page) return c.redirect(`/admin/b/${ctx.tenant.public_id}/landing`);
  return c.html(landingEditorPage(ctx.account, ctx.tenant, page, parseLandingContent(page.content_json), LANDING_DESIGNS, { rootDomain: c.env.ROOT_DOMAIN }));
});

app.post("/admin/b/:blogId/landing/save", async (c) => {
  const got = await landingAdminContext(c);
  if ("response" in got) return got.response;
  const { ctx } = got;
  const form = await c.req.formData();
  const idParam = c.req.query("id");
  const title = String(form.get("title") || "").trim().slice(0, 200);
  let slug = slugify(String(form.get("slug") || "")).slice(0, 100);
  if (!slug) slug = slugify(title).slice(0, 100);
  const design = String(form.get("design") || "");
  const metaDescription = String(form.get("meta_description") || "").trim().slice(0, 300) || null;
  const action = String(form.get("action") || "save");
  const rawContent = landingContentFromForm(form);
  const content = parseLandingContent(rawContent);
  const existing = idParam ? await getLandingPage(c.env, ctx.tenant, Number(idParam)).catch(() => null) : null;
  if (idParam && !existing) return c.redirect(`/admin/b/${ctx.tenant.public_id}/landing`);
  const fail = (error: string) => c.html(landingEditorPage(ctx.account, ctx.tenant, existing, content, LANDING_DESIGNS, { error, rootDomain: c.env.ROOT_DOMAIN }), 400);
  if (!title || !slug) return fail("A title is required (and it must produce a valid slug).");
  if (!LANDING_DESIGNS.some((d) => d.id === design)) return fail("Choose a design.");
  if (!existing && (await countLandingPages(c.env, ctx.tenant).catch(() => 0)) >= MAX_LANDING_PAGES)
    return fail(`You can have at most ${MAX_LANDING_PAGES} landing pages.`);
  const imageError = await validateLandingImages(c, ctx.tenant, content);
  if (imageError) return fail(imageError);
  const pdb = tenantDb(c.env, ctx.tenant);
  slug = existing && slug === existing.slug ? slug : await uniqueLandingSlug(pdb, ctx.tenant.id, slug, existing?.id, 100);
  const now = Math.floor(Date.now() / 1000);
  const published = action === "publish" ? 1 : action === "unpublish" ? 0 : (existing?.published ?? 0);
  const isHome = !!existing && Number(ctx.tenant.home_landing_page_id ?? 0) === existing.id;
  // Unpublishing the homepage page: clear the index-DB pointer FIRST so
  // a failed second write just leaves the blog as homepage (spec).
  if (existing && isHome && !published) {
    await c.env.DB.prepare("UPDATE tenants SET home_landing_page_id = NULL WHERE id = ?").bind(ctx.tenant.id).run();
    (ctx.tenant as any).home_landing_page_id = null;
  }
  try {
    if (existing) {
      await pdb.prepare("UPDATE landing_pages SET slug = ?, title = ?, design = ?, content_json = ?, meta_description = ?, published = ?, updated_at = ?, published_at = ? WHERE id = ? AND tenant_id = ?")
        .bind(slug, title, design, JSON.stringify(content), metaDescription, published, now, published ? (existing.published_at || now) : null, existing.id, ctx.tenant.id).run();
    } else {
      await pdb.prepare("INSERT INTO landing_pages (tenant_id, slug, title, design, content_json, meta_description, published, created_at, updated_at, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(ctx.tenant.id, slug, title, design, JSON.stringify(content), metaDescription, published, now, now, published ? now : null).run();
    }
  } catch (e: any) {
    return fail(/UNIQUE|unique/i.test(String(e?.message || e)) ? "That landing page slug is already in use." : "Could not save this landing page.");
  }
  const wasHome = isHome && !!published;
  c.executionCtx.waitUntil(purgeTenant(c.env, ctx.tenant, [
    ...(existing ? [`/landing/${existing.slug}`] : []), `/landing/${slug}`, "/sitemap.xml",
    ...(wasHome || (isHome && !published) ? ["/"] : []),
  ]).catch(() => {}));
  return c.redirect(`/admin/b/${ctx.tenant.public_id}/landing`);
});

app.post("/admin/b/:blogId/landing/set-homepage/:id", async (c) => {
  const got = await landingAdminContext(c);
  if ("response" in got) return got.response;
  const { ctx } = got;
  const base = `/admin/b/${ctx.tenant.public_id}/landing`;
  const page = await getLandingPage(c.env, ctx.tenant, Number(c.req.param("id"))).catch(() => null);
  if (!page) return c.redirect(base);
  if (!page.published) return c.redirect(`${base}?error=${encodeURIComponent("Publish the landing page before making it your homepage.")}`);
  const conflict = await blogSlugPost(c.env, ctx.tenant);
  if (conflict) return c.redirect(`${base}?error=${encodeURIComponent(`A post is using the slug "blog" ("${conflict.title}"). Rename that post first — /blog will be your post index.`)}`);
  await c.env.DB.prepare("UPDATE tenants SET home_landing_page_id = ? WHERE id = ?").bind(page.id, ctx.tenant.id).run();
  c.executionCtx.waitUntil(purgeTenantEverywhere(c.env, { ...ctx.tenant, home_landing_page_id: page.id }).catch(() => {}));
  return c.redirect(base);
});

app.post("/admin/b/:blogId/landing/remove-homepage", async (c) => {
  const got = await landingAdminContext(c);
  if ("response" in got) return got.response;
  const { ctx } = got;
  await c.env.DB.prepare("UPDATE tenants SET home_landing_page_id = NULL WHERE id = ?").bind(ctx.tenant.id).run();
  c.executionCtx.waitUntil(purgeTenantEverywhere(c.env, { ...ctx.tenant, home_landing_page_id: null }).catch(() => {}));
  return c.redirect(`/admin/b/${ctx.tenant.public_id}/landing`);
});

app.post("/admin/b/:blogId/landing/delete/:id", async (c) => {
  const got = await landingAdminContext(c);
  if ("response" in got) return got.response;
  const { ctx } = got;
  const page = await getLandingPage(c.env, ctx.tenant, Number(c.req.param("id"))).catch(() => null);
  if (page) {
    const isHome = Number(ctx.tenant.home_landing_page_id ?? 0) === page.id;
    // Clear the homepage pointer first (index DB), then delete (posts DB).
    if (isHome) await c.env.DB.prepare("UPDATE tenants SET home_landing_page_id = NULL WHERE id = ?").bind(ctx.tenant.id).run();
    await tenantDb(c.env, ctx.tenant).prepare("DELETE FROM landing_pages WHERE id = ? AND tenant_id = ?").bind(page.id, ctx.tenant.id).run();
    c.executionCtx.waitUntil(purgeTenant(c.env, ctx.tenant, [`/landing/${page.slug}`, "/sitemap.xml", ...(isHome ? ["/"] : [])]).catch(() => {}));
  }
  return c.redirect(`/admin/b/${ctx.tenant.public_id}/landing`);
});

app.get("/admin/b/:blogId/pages", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "posts.create");
  if (denied) return denied;
  const { results } = await tenantDb(c.env, ctx.tenant).prepare(
    "SELECT * FROM pages WHERE tenant_id = ? ORDER BY navigation_order, updated_at DESC"
  ).bind(ctx.tenant.id).all<Page>();
  return c.html(pageListPage(ctx.account, ctx.tenant, results, c.env.ROOT_DOMAIN));
});

app.get("/admin/b/:blogId/pages/new", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "posts.create");
  if (denied) return denied;
  return c.html(pageEditorPage(ctx.account, ctx.tenant, null));
});

app.get("/admin/b/:blogId/pages/edit/:id", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const page = await tenantDb(c.env, ctx.tenant).prepare(
    "SELECT * FROM pages WHERE id = ? AND tenant_id = ?"
  ).bind(c.req.param("id"), ctx.tenant.id).first<Page>();
  if (!page) return c.redirect(`/admin/b/${ctx.tenant.public_id}/pages`);
  const denied = requireBlogCapability(c, ctx, "posts.create");
  if (denied) return denied;
  return c.html(pageEditorPage(ctx.account, ctx.tenant, page));
});

app.post("/admin/b/:blogId/pages/save", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "posts.create");
  if (denied) return denied;
  const form = await c.req.formData();
  const idParam = c.req.query("id");
  const title = String(form.get("title") || "").trim().slice(0, 200);
  const body_md = String(form.get("body_md") || "");
  let slug = slugify(String(form.get("slug") || "")).slice(0, 100);
  if (!slug) slug = slugify(title).slice(0, 100);
  const published = form.get("published") ? 1 : 0;
  const showInNavigation = form.get("show_in_navigation") ? 1 : 0;
  const navigationLabel = String(form.get("navigation_label") || "").trim().slice(0, 40) || null;
  const navigationOrder = Math.max(0, Math.min(999, Number(form.get("navigation_order") || 0) || 0));
  const navigationNewTab = String(form.get("navigation_target") || "") === "new" ? 1 : 0;
  const metaDescription = String(form.get("meta_description") || "").trim().slice(0, 300) || null;
  if (published && !can(ctx.role, "posts.publish")) return c.text("You do not have permission to publish pages.", 403);
  if (!title || !slug) return c.html(pageEditorPage(ctx.account, ctx.tenant, { id: idParam ? Number(idParam) : undefined, title, slug, body_md, published, show_in_navigation: showInNavigation, navigation_label: navigationLabel, navigation_order: navigationOrder, navigation_new_tab: navigationNewTab, meta_description: metaDescription }, "A title is required (and it must produce a valid slug)."), 400);
  const now = Math.floor(Date.now() / 1000);
  const pdbPage = tenantDb(c.env, ctx.tenant);
  let previousSlugForPurge: string | null = null;
  if (idParam) {
    const prev = await pdbPage.prepare("SELECT slug, published_at FROM pages WHERE id = ? AND tenant_id = ?").bind(idParam, ctx.tenant.id).first<{ slug: string; published_at: number | null }>();
    if (!prev) return c.redirect(`/admin/b/${ctx.tenant.public_id}/pages`);
    previousSlugForPurge = prev.slug;
    if (slug !== prev.slug) {
      slug = await uniquePageSlug(pdbPage, ctx.tenant.id, slug, Number(idParam), 100);
    }
  } else {
    slug = await uniquePageSlug(pdbPage, ctx.tenant.id, slug, undefined, 100);
  }
  for (let attempts = 0; attempts < 6; attempts++) {
    try {
      if (idParam) {
        const previous = await pdbPage.prepare("SELECT slug, published_at FROM pages WHERE id = ? AND tenant_id = ?").bind(idParam, ctx.tenant.id).first<{ slug: string; published_at: number | null }>();
        if (!previous) return c.redirect(`/admin/b/${ctx.tenant.public_id}/pages`);
        await pdbPage.prepare("UPDATE pages SET slug = ?, title = ?, body_md = ?, published = ?, show_in_navigation = ?, navigation_label = ?, navigation_order = ?, navigation_new_tab = ?, meta_description = ?, updated_at = ?, published_at = ? WHERE id = ? AND tenant_id = ?")
          .bind(slug, title, body_md, published, showInNavigation, navigationLabel, navigationOrder, navigationNewTab, metaDescription, now, published ? (previous.published_at || now) : null, idParam, ctx.tenant.id).run();
        previousSlugForPurge = previous.slug;
        purgeTenant(c.env, ctx.tenant, ["/", `/pages/${previous.slug}`, `/pages/${slug}`, "/sitemap.xml"]);
      } else {
        await pdbPage.prepare("INSERT INTO pages (tenant_id, slug, title, body_md, published, show_in_navigation, navigation_label, navigation_order, navigation_new_tab, meta_description, created_at, updated_at, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .bind(ctx.tenant.id, slug, title, body_md, published, showInNavigation, navigationLabel, navigationOrder, navigationNewTab, metaDescription, now, now, published ? now : null).run();
        purgeTenant(c.env, ctx.tenant, ["/", `/pages/${slug}`, "/sitemap.xml"]);
      }
      break;
    } catch (error) {
      const msg = String(error);
      if (/UNIQUE|unique|already/i.test(msg) && attempts < 5) {
        slug = withSlugSuffix(slug, 100);
        continue;
      }
      const message = msg.includes("UNIQUE") ? "That page slug is already in use." : "Could not save this page.";
      return c.html(pageEditorPage(ctx.account, ctx.tenant, { id: idParam ? Number(idParam) : undefined, title, slug, body_md, published, show_in_navigation: showInNavigation, navigation_label: navigationLabel, navigation_order: navigationOrder, navigation_new_tab: navigationNewTab, meta_description: metaDescription }, message), 400);
    }
  }
  return c.redirect(`/admin/b/${ctx.tenant.public_id}/pages`);
});

app.post("/admin/b/:blogId/pages/delete/:id", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "posts.delete");
  if (denied) return denied;
  const page = await tenantDb(c.env, ctx.tenant).prepare("SELECT slug FROM pages WHERE id = ? AND tenant_id = ?").bind(c.req.param("id"), ctx.tenant.id).first<{ slug: string }>();
  if (page) {
    await tenantDb(c.env, ctx.tenant).prepare("DELETE FROM pages WHERE id = ? AND tenant_id = ?").bind(c.req.param("id"), ctx.tenant.id).run();
    try {
      const navLinks = parseNavigationLinks(ctx.tenant as any);
      const href = `/pages/${page.slug}`;
      const filtered = navLinks.filter((l) => l.href !== href);
      if (filtered.length !== navLinks.length) {
        await c.env.DB.prepare("UPDATE tenants SET navigation_links_json = ? WHERE id = ?").bind(JSON.stringify(filtered), ctx.tenant.id).run();
        ctx.tenant = { ...ctx.tenant, navigation_links_json: JSON.stringify(filtered) } as any;
      }
    } catch {}
    await purgeTenant(c.env, ctx.tenant, ["/", `/pages/${page.slug}`, "/sitemap.xml"]);
  }
  return c.redirect(`/admin/b/${ctx.tenant.public_id}/pages`);
});

app.post("/admin/b/:blogId/navigation-links", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  const form = await c.req.formData();
  const label = String(form.get("label") || "").trim().slice(0, 40);
  const href = String(form.get("href") || "").trim().slice(0, 200);
  const order = Math.max(0, Math.min(999, Number(form.get("order") || 0) || 0));
  const newTab = String(form.get("navigation_target") || "") === "new";
  const { results: pages } = await tenantDb(c.env, ctx.tenant).prepare("SELECT * FROM pages WHERE tenant_id = ? ORDER BY navigation_order, updated_at DESC").bind(ctx.tenant.id).all<Page>();
  if (!label) return c.html(pageListPage(ctx.account, ctx.tenant, pages, c.env.ROOT_DOMAIN, { error: "A link label is required." }), 400);
  if (!href) return c.html(pageListPage(ctx.account, ctx.tenant, pages, c.env.ROOT_DOMAIN, { error: "A link target is required." }), 400);
  const isExternal = /^https:\/\//i.test(href);
  const isPath = /^\//.test(href);
  if (!isExternal && !isPath) return c.html(pageListPage(ctx.account, ctx.tenant, pages, c.env.ROOT_DOMAIN, { error: "Link target must be an absolute https URL or a path starting with /." }), 400);
  if (isExternal) { try { const u = new URL(href); if (u.protocol !== "https:") throw new Error(); } catch { return c.html(pageListPage(ctx.account, ctx.tenant, pages, c.env.ROOT_DOMAIN, { error: "External links must be valid https URLs." }), 400); } }
  if (isPath && /\s/.test(href)) return c.html(pageListPage(ctx.account, ctx.tenant, pages, c.env.ROOT_DOMAIN, { error: "Path links must not contain spaces." }), 400);
  const existing = parseNavigationLinks(ctx.tenant as any);
  if (existing.length >= 20) return c.html(pageListPage(ctx.account, ctx.tenant, pages, c.env.ROOT_DOMAIN, { error: "Use 20 navigation links or fewer." }), 400);
  const next = [...existing, { label, href, order, new_tab: newTab }];
  await c.env.DB.prepare("UPDATE tenants SET navigation_links_json = ? WHERE id = ?").bind(JSON.stringify(next), ctx.tenant.id).run();
  queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "navigation_link_added", href);
  c.executionCtx.waitUntil(purgeTenantEverywhere(c.env, { ...ctx.tenant, navigation_links_json: JSON.stringify(next) } as any).catch(() => {}));
  return c.redirect(`/admin/b/${ctx.tenant.public_id}/pages`);
});

app.post("/admin/b/:blogId/navigation-links/delete/:idx", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  const idx = Number(c.req.param("idx"));
  const existing = parseNavigationLinks(ctx.tenant as any);
  if (!Number.isInteger(idx) || idx < 0 || idx >= existing.length) return c.text("Invalid navigation link.", 400);
  const removed = existing[idx];
  const next = existing.filter((_, i) => i !== idx);
  await c.env.DB.prepare("UPDATE tenants SET navigation_links_json = ? WHERE id = ?").bind(JSON.stringify(next), ctx.tenant.id).run();
  queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "navigation_link_removed", removed.href);
  c.executionCtx.waitUntil(purgeTenantEverywhere(c.env, { ...ctx.tenant, navigation_links_json: JSON.stringify(next) } as any).catch(() => {}));
  return c.redirect(`/admin/b/${ctx.tenant.public_id}/pages`);
});

// --- Collaborators --------------------------------------------------------
// Owners can invite an existing BlogNice account by email. The generated
// one-time link is shown to the owner so this works even when email delivery
// is not configured; the accepting account must have the invited email.
const COLLAB_ROLES = new Set<MembershipRole>(["editor", "author", "contributor"]);
function collaboratorPage(account: Account, tenant: Tenant, members: Array<{ account_id: number; email: string; role: string; display_name: string | null }>, invite?: string, error?: string): string {
  const rows = members.map((m) => `<tr><td>${esc(m.email)}</td><td>${esc(m.role)}</td><td><form method="post" style="display:flex;gap:.5rem;align-items:center"><input type="hidden" name="action" value="save-display-name"><input type="hidden" name="account_id" value="${m.account_id}"><input name="display_name" type="text" maxlength="120" value="${esc(m.display_name || "")}" placeholder="Public author name" aria-label="Public author name for ${esc(m.email)}"><button class="btn ghost" type="submit">Save</button></form></td></tr>`).join("");
  return shell("Collaborators", `<main class="page"><p class="breadcrumb"><a href="/admin/b/${esc(tenant.public_id)}">Posts</a> › Collaborators</p><h1>Collaborators</h1><p style="color:var(--muted);margin:-.8rem 0 1.6rem">Invite people to help write, edit, and publish posts according to their role.</p><div class="notice" style="margin-bottom:1.4rem"><strong>Author names</strong><br>Set a public author name for each person. This is what readers see next to <em>Author:</em> on published posts. It can differ from their login email and is specific to this blog; email addresses remain private.</div>${error ? `<div class="error">${esc(error)}</div>` : ""}<form method="post"><label for="collab-email">Email</label><input id="collab-email" type="email" name="email" required><label for="collab-role">Role</label><select id="collab-role" name="role"><option value="editor">Editor</option><option value="author">Author</option><option value="contributor">Contributor</option></select><div class="actions"><button class="btn" type="submit">Generate invite link</button></div></form>${invite ? `<div class="notice"><strong>Invite link generated</strong><br>Share this one-time link with the collaborator:<br><a href="${esc(invite)}">${esc(invite)}</a></div>` : ""}<h2>Current access</h2><table class="metrics"><thead><tr><th>Email</th><th>Role</th><th>Public author name</th></tr></thead><tbody>${rows}</tbody></table></main>`, account, tenant);
}

app.get("/admin/b/:blogId/authors", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  if (!(await tenantHasPaidPlan(c.env, ctx.tenant.id))) return c.text("Collaborators are available on a paid plan.", 402);
  if (!can(ctx.role, "members.manage")) return c.text("You do not have permission to manage collaborators.", 403);
  const { results } = await c.env.DB.prepare(`SELECT m.account_id, a.email, m.role, m.display_name FROM memberships m JOIN accounts a ON a.id = m.account_id WHERE m.tenant_id = ? ORDER BY m.role, a.email`).bind(ctx.tenant.id).all<{ account_id: number; email: string; role: string; display_name: string | null }>();
  return c.html(collaboratorPage(ctx.account, ctx.tenant, results));
});

app.post("/admin/b/:blogId/authors", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  if (!(await tenantHasPaidPlan(c.env, ctx.tenant.id))) return c.text("Collaborators are available on a paid plan.", 402);
  if (!can(ctx.role, "members.manage")) return c.text("You do not have permission to manage collaborators.", 403);
  const form = await c.req.formData();
  if (String(form.get("action") ?? "") === "save-display-name") {
    const accountId = Number(form.get("account_id") ?? 0);
    const displayName = String(form.get("display_name") ?? "").trim().slice(0, 120) || null;
    if (!Number.isInteger(accountId) || accountId < 1)
      return c.text("Invalid collaborator.", 400);
    await c.env.DB.prepare("UPDATE memberships SET display_name = ? WHERE tenant_id = ? AND account_id = ?")
      .bind(displayName, ctx.tenant.id, accountId).run();
    queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "author_name_updated", String(accountId));
    return c.redirect(`/admin/b/${ctx.tenant.public_id}/authors`);
  }
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const role = String(form.get("role") ?? "") as MembershipRole;
  const { results } = await c.env.DB.prepare(`SELECT m.account_id, a.email, m.role, m.display_name FROM memberships m JOIN accounts a ON a.id = m.account_id WHERE m.tenant_id = ? ORDER BY m.role, a.email`).bind(ctx.tenant.id).all<{ account_id: number; email: string; role: string; display_name: string | null }>();
  if (!/^\S+@\S+\.\S+$/.test(email) || !COLLAB_ROLES.has(role)) return c.html(collaboratorPage(ctx.account, ctx.tenant, results, undefined, "Enter a valid email and role."), 400);
  const account = await c.env.DB.prepare("SELECT id FROM accounts WHERE email = ?").bind(email).first<{ id: number }>();
  if (account) {
    const existing = await c.env.DB.prepare("SELECT 1 FROM memberships WHERE tenant_id = ? AND account_id = ?").bind(ctx.tenant.id, account.id).first();
    if (existing) return c.html(collaboratorPage(ctx.account, ctx.tenant, results, undefined, "That account already has access to this blog."), 409);
  }
  const token = crypto.randomUUID() + crypto.randomUUID().replaceAll("-", "");
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare("INSERT INTO blog_invitations (tenant_id,email,role,token_hash,invited_by,expires_at,created_at) VALUES (?,?,?,?,?,?,?)")
    .bind(ctx.tenant.id, email, role, await sha256hex(token), ctx.account.id, now + 7 * 86400, now).run();
  queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "collaborator_invited", email);
  const origin = new URL(c.req.url).origin;
  return c.html(collaboratorPage(ctx.account, ctx.tenant, results, `${origin}/admin/invite/${token}`));
});

function invitePage(opts: { status: "valid" | "invalid" | "mismatch" | "accepted"; invite?: { token: string; email: string; role: string; title: string; expiresAt: number }; account?: Account | null; alreadyMember?: boolean; }): string {
  if (opts.status === "invalid") {
    return shell("Invitation", `<div class="page narrow"><h1>Invitation not found</h1><div class="error">This invitation is invalid, has expired, or was already used.</div><p style="color:var(--muted)">Ask the blog owner to send a fresh invite link.</p><p><a class="btn" href="/admin">Go to dashboard</a></p></div>`, opts.account ?? undefined);
  }
  const inv = opts.invite!;
  const expiresIn = Math.max(0, inv.expiresAt - Math.floor(Date.now() / 1000));
  const expiresLabel = expiresIn <= 0 ? "expired" : expiresIn < 3600 ? `${Math.ceil(expiresIn/60)} minutes` : expiresIn < 86400 ? `${Math.ceil(expiresIn/3600)} hours` : `${Math.ceil(expiresIn/86400)} days`;
  if (opts.status === "accepted" || opts.alreadyMember) {
    return shell("Invitation accepted", `<div class="page narrow"><h1>You're in</h1><div class="notice">You already have access to <strong>${esc(inv.title)}</strong> as <em>${esc(inv.role)}</em>.</div><p><a class="btn" href="/admin">Go to dashboard</a></p></div>`, opts.account ?? undefined);
  }
  if (!opts.account) {
    return shell("You're invited", `<div class="page narrow"><h1>You're invited to ${esc(inv.title)}</h1><div class="notice"><strong>${esc(inv.email)}</strong> has been invited to collaborate as <em>${esc(inv.role)}</em>.<br><span style="color:var(--muted);font-size:.9rem">Expires in ${esc(expiresLabel)} · One-time link</span></div><p style="color:var(--muted)">Sign in with <strong>${esc(inv.email)}</strong> or create an account with that email to accept.</p><div class="actions" style="display:flex;gap:.7rem;flex-wrap:wrap;margin:1.2rem 0"><a class="btn" href="/admin/login?invite=${esc(inv.token)}">Sign in to accept</a><a class="btn ghost" href="/signup?invite=${esc(inv.token)}">Create account</a></div><p style="color:var(--muted);font-size:.85rem">Link is for ${esc(inv.email)} only.</p></div>`);
  }
  if (opts.status === "mismatch") {
    return shell("Invitation", `<div class="page narrow"><h1>Switch account to accept</h1><div class="error">This invitation is for <strong>${esc(inv.email)}</strong>, but you're signed in as <strong>${esc(opts.account!.email)}</strong>.</div><p style="color:var(--muted)">Sign out and then sign in or create an account with the invited email.</p><div class="actions" style="display:flex;gap:.7rem;flex-wrap:wrap;margin:1.2rem 0"><form method="post" action="/admin/logout?next=${encodeURIComponent(`/admin/invite/${esc(inv.token)}`)}"><button class="btn" type="submit">Sign out</button></form><a class="btn ghost" href="/admin">Go to dashboard</a></div><p style="color:var(--muted);font-size:.85rem">Invitation: ${esc(inv.title)} · ${esc(inv.role)} · expires in ${esc(expiresLabel)}</p></div>`, opts.account);
  }
  return shell("Accept invitation", `<div class="page narrow"><h1>Accept invitation</h1><div class="notice">You've been invited to join <strong>${esc(inv.title)}</strong> as <em>${esc(inv.role)}</em>.<br><span style="color:var(--muted);font-size:.9rem">For ${esc(inv.email)} · Expires in ${esc(expiresLabel)}</span></div><form method="post" action="/admin/invite/${esc(inv.token)}" style="margin:1.2rem 0"><button class="btn" type="submit">Accept and go to blog</button></form><p style="color:var(--muted);font-size:.85rem">By accepting you'll be able to write, edit, and publish according to the <em>${esc(inv.role)}</em> role. If you didn't expect this, you can ignore it.</p></div>`, opts.account);
}

app.get("/admin/invite/:token", async (c) => {
  const token = c.req.param("token");
  const tokenHash = await sha256hex(token);
  const now = Math.floor(Date.now() / 1000);
  const account = await currentAccount(c);
  if (account && isSuspended(account)) return suspendedResponse(c, account);
  const invite = await c.env.DB.prepare("SELECT i.id, i.tenant_id, i.email, i.role, i.expires_at, i.accepted_at, i.revoked_at, t.title, t.public_id FROM blog_invitations i JOIN tenants t ON t.id = i.tenant_id WHERE i.token_hash = ?").bind(tokenHash).first<{ id: number; tenant_id: number; email: string; role: MembershipRole; expires_at: number; accepted_at: number | null; revoked_at: number | null; title: string; public_id: string }>();
  if (!invite || invite.accepted_at || invite.revoked_at || invite.expires_at <= now) {
    return c.html(invitePage({ status: "invalid", account }), 410);
  }
  const info = { token, email: invite.email, role: invite.role, title: invite.title, expiresAt: invite.expires_at };
  if (!account) {
    return c.html(invitePage({ status: "valid", invite: info, account: null }));
  }
  const member = await c.env.DB.prepare("SELECT 1 FROM memberships WHERE tenant_id = ? AND account_id = ?").bind(invite.tenant_id, account.id).first();
  if (member) {
    return c.html(invitePage({ status: "accepted", invite: info, account, alreadyMember: true }));
  }
  if (invite.email !== account.email) {
    return c.html(invitePage({ status: "mismatch", invite: info, account }), 403);
  }
  return c.html(invitePage({ status: "valid", invite: info, account }));
});

app.post("/admin/invite/:token", async (c) => {
  const token = c.req.param("token");
  const tokenHash = await sha256hex(token);
  const now = Math.floor(Date.now() / 1000);
  const account = await currentAccount(c);
  if (!account) return c.redirect(`/admin/login?invite=${encodeURIComponent(token)}`);
  if (isSuspended(account)) return suspendedResponse(c, account);
  const invite = await c.env.DB.prepare("SELECT i.id, i.tenant_id, i.email, i.role, i.expires_at, i.accepted_at, i.revoked_at, t.title, t.public_id FROM blog_invitations i JOIN tenants t ON t.id = i.tenant_id WHERE i.token_hash = ?").bind(tokenHash).first<{ id: number; tenant_id: number; email: string; role: MembershipRole; expires_at: number; accepted_at: number | null; revoked_at: number | null; title: string; public_id: string }>();
  if (!invite || invite.accepted_at || invite.revoked_at || invite.expires_at <= now) {
    return c.html(invitePage({ status: "invalid", account }), 410);
  }
  const info = { token, email: invite.email, role: invite.role, title: invite.title, expiresAt: invite.expires_at };
  const member = await c.env.DB.prepare("SELECT 1 FROM memberships WHERE tenant_id = ? AND account_id = ?").bind(invite.tenant_id, account.id).first();
  if (member) return c.redirect(`/admin/b/${invite.public_id}`);
  if (invite.email !== account.email) {
    return c.html(invitePage({ status: "mismatch", invite: info, account }), 403);
  }
  await c.env.DB.prepare("INSERT INTO memberships (account_id, tenant_id, role, created_at) VALUES (?,?,?,?) ON CONFLICT(account_id,tenant_id) DO UPDATE SET role=excluded.role").bind(account.id, invite.tenant_id, invite.role, now).run();
  await c.env.DB.prepare("UPDATE blog_invitations SET accepted_at = ? WHERE id = ?").bind(now, invite.id).run();
  return c.redirect(`/admin/b/${invite.public_id}`);
});

app.get("/admin/b/:blogId/metrics", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const requestedDays = Number(c.req.query("days") || "30");
  const days = [7, 30, 90].includes(requestedDays) ? requestedDays : 30;
  if (!metricsConfigured(c.env)) {
    return c.html(metricsPage(ctx.account, ctx.tenant, null, { days, configured: false, rootDomain: c.env.ROOT_DOMAIN }));
  }
  try {
    return c.html(
      metricsPage(ctx.account, ctx.tenant, await metricsReport(c.env, ctx.tenant.id, days), { rootDomain: c.env.ROOT_DOMAIN })
    );
  } catch (error) {
    console.error(JSON.stringify({
      message: "metrics report failed",
      tenantId: ctx.tenant.id,
      error: error instanceof Error ? error.message : String(error),
    }));
    return c.html(metricsPage(ctx.account, ctx.tenant, null, { days, rootDomain: c.env.ROOT_DOMAIN }), 502);
  }
});

app.get("/admin/b/:blogId/new", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "posts.create");
  if (denied) return denied;
  return c.html(editorPage(ctx.account, ctx.tenant, c.env.ROOT_DOMAIN, null, undefined, can(ctx.role, "posts.edit.any") ? await postAuthors(c.env, ctx.tenant) : []));
});

app.get("/admin/b/:blogId/edit/:id", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const post = await tenantDb(c.env, ctx.tenant).prepare(
    "SELECT * FROM posts WHERE id = ? AND tenant_id = ?"
  )
    .bind(c.req.param("id"), ctx.tenant.id)
    .first<Post>();
  if (!post) return c.redirect(`/admin/b/${ctx.tenant.public_id}`);
  if (!can(ctx.role, "posts.edit.any") &&
      !(can(ctx.role, "posts.edit.own") && post.author_account_id === ctx.account.id))
    return c.text("You do not have permission to edit this post.", 403);
  return c.html(editorPage(ctx.account, ctx.tenant, c.env.ROOT_DOMAIN, post, undefined, can(ctx.role, "posts.edit.any") ? await postAuthors(c.env, ctx.tenant) : []));
});

// Shareable draft preview links. Custom domains never carry the owner
// session, so drafts there need a token link. Tokens are random, hashed at
// rest, expire after 7 days, and only open drafts — wrong tokens 404 exactly
// like missing posts, leaking neither the draft nor its existence.
const PREVIEW_TOKEN_TTL = 60 * 60 * 24 * 7;
app.post("/admin/b/:blogId/posts/:id/preview-link", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.json({ error: "Signed out." }, 401);
  if ("suspended" in ctx) return c.json({ error: "Suspended." }, 403);
  const post = await tenantDb(c.env, ctx.tenant).prepare(
    "SELECT id, slug, published, author_account_id FROM posts WHERE id = ? AND tenant_id = ?"
  ).bind(c.req.param("id"), ctx.tenant.id).first<any>();
  if (!post) return c.json({ error: "Post not found." }, 404);
  if (!can(ctx.role, "posts.edit.any") &&
      !(can(ctx.role, "posts.edit.own") && post.author_account_id === ctx.account.id))
    return c.json({ error: "You do not have permission to edit this post." }, 403);
  if (post.published) return c.json({ error: "Only drafts need preview links." }, 400);
  const token = commentRandomToken();
  const now = Math.floor(Date.now() / 1000);
  await tenantDb(c.env, ctx.tenant).prepare(
    "UPDATE posts SET preview_token_hash = ?, preview_token_expires_at = ? WHERE id = ? AND tenant_id = ?"
  ).bind(await sha256hex(token), now + PREVIEW_TOKEN_TTL, post.id, ctx.tenant.id).run();
  return c.json({ url: `${publicOrigin(c.env, ctx.tenant)}/${post.slug}?preview=${token}`, expires_at: now + PREVIEW_TOKEN_TTL });
});

// Create or update a post. Scoped to the blog (which is ownership-checked).
app.post("/admin/b/:blogId/save", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);

  const form = await c.req.formData();
  const idParam = c.req.query("id");
  const stayInEditor = String(form.get("save") ?? "close") === "continue";
  const inPlaceSave = stayInEditor && c.req.header("x-blognice-save") === "continue";
  const title = String(form.get("title") ?? "").trim();
  let slug = slugify(String(form.get("slug") ?? ""));
  const body_md = String(form.get("body_md") ?? "");
  const normalizedTags = normalizePostTags(String(form.get("tags") ?? ""));
  const metaDescription = String(form.get("meta_description") || "").trim().slice(0, 155) || null;
  const requestedAuthorId = Number(form.get("author_account_id") ?? ctx.account.id);
  const requestedAuthorName = String(form.get("author_name") ?? "").trim().slice(0, 120);
  const requestedAuthorVisible = String(form.get("author_visibility") ?? "author") !== "none";
  const authors = can(ctx.role, "posts.edit.any") ? await postAuthors(c.env, ctx.tenant) : [];
  const selectedAuthor = authors.find((author) => author.id === requestedAuthorId);
  const authorAccountId = can(ctx.role, "posts.edit.any") && selectedAuthor ? requestedAuthorId : ctx.account.id;
  const authorName = requestedAuthorName || selectedAuthor?.displayName || ctx.tenant.title;
  const published = form.get("published") ? 1 : 0;
  if (!idParam && !can(ctx.role, "posts.create")) return c.text("You do not have permission to create posts.", 403);
  if (published && !can(ctx.role, "posts.publish")) return c.text("You do not have permission to publish posts.", 403);
  const now = Math.floor(Date.now() / 1000);
  const scheduleInput = form.get("scheduled_at");
  const schedule = parseApiScheduledAt(scheduleInput === null || String(scheduleInput).trim() === "" ? null : String(scheduleInput), now);
  if (schedule.error)
    return c.html(editorPage(ctx.account, ctx.tenant, c.env.ROOT_DOMAIN,
      { id: idParam ? Number(idParam) : undefined, title, slug, body_md, published, featured_image_key: null, scheduled_at: null },
      schedule.error), 400);
  // Publishing now clears any schedule: live posts are never scheduled.
  const scheduledAt: number | null = published ? null : schedule.scheduledAt;
  if (scheduledAt !== null && !can(ctx.role, "posts.publish")) return c.text("You do not have permission to publish posts.", 403);
  let featuredImageKey: string | null;
  try {
    featuredImageKey = await checkedFeaturedImage(c.env, ctx.tenant.id, form.get("featured_image_key"));
  } catch (e: any) {
    return c.html(editorPage(ctx.account, ctx.tenant, c.env.ROOT_DOMAIN,
      { id: idParam ? Number(idParam) : undefined, title, slug, body_md, published, featured_image_key: null, scheduled_at: scheduledAt },
      e.message), 400);
  }
  if (!slug) slug = slugify(title);

  if (!title || !slug)
    return c.html(
      editorPage(
        ctx.account,
        ctx.tenant,
        c.env.ROOT_DOMAIN,
        { id: idParam ? Number(idParam) : undefined, title, slug, body_md, published, featured_image_key: featuredImageKey, scheduled_at: scheduledAt },
        "A title is required (and it must produce a valid slug)."
      ),
      400
    );
  if (normalizedTags.error)
    return c.html(editorPage(ctx.account, ctx.tenant, c.env.ROOT_DOMAIN,
      { id: idParam ? Number(idParam) : undefined, title, slug, body_md, published, featured_image_key: featuredImageKey, tags_json: JSON.stringify(normalizedTags.tags), scheduled_at: scheduledAt },
      normalizedTags.error), 400);

  const pdb = tenantDb(c.env, ctx.tenant);
  await ensurePostsMetaColumn(pdb);
  await ensurePostsScheduledColumn(pdb);
  let savedId = idParam ? Number(idParam) : undefined;
  let wasPublished = 0;
  let previousSlug = "";
  if (idParam) {
    const prev = await pdb
      .prepare("SELECT slug, published, author_account_id, author_name FROM posts WHERE id = ? AND tenant_id = ?")
      .bind(idParam, ctx.tenant.id)
      .first<{ slug: string; published: number; author_account_id: number | null; author_name: string | null }>();
    if (!prev) return c.text("Post not found.", 404);
    if (!can(ctx.role, "posts.edit.any") &&
        !(can(ctx.role, "posts.edit.own") && prev.author_account_id === ctx.account.id))
      return c.text("You do not have permission to edit this post.", 403);
    wasPublished = prev?.published ?? 0;
    previousSlug = prev?.slug ?? "";
    if (slug !== previousSlug) {
      slug = await uniquePostSlug(pdb, ctx.tenant.id, slug, Number(idParam));
    }
  } else {
    slug = await uniquePostSlug(pdb, ctx.tenant.id, slug);
  }
  if (await homepageBlocksBlogSlug(c.env, ctx.tenant, slug)) return c.text("The slug 'blog' is reserved while a landing page is your homepage (your post index lives at /blog). Choose a different slug.", 400);
  for (let attempts = 0; attempts < 6; attempts++) {
    try {
      if (idParam) {
        const update = can(ctx.role, "posts.edit.any")
          ? pdb.prepare(`UPDATE posts SET slug = ?, title = ?, featured_image_key = ?, body_md = ?, tags_json = ?, published = ?, scheduled_at = ?, updated_at = ?, author_account_id = ?, author_name = ?, author_visible = ?, meta_description = ? WHERE id = ? AND tenant_id = ?`)
              .bind(slug, title, featuredImageKey, body_md, JSON.stringify(normalizedTags.tags), published, scheduledAt, now, authorAccountId, authorName, requestedAuthorVisible ? 1 : 0, metaDescription, idParam, ctx.tenant.id)
          : pdb.prepare(`UPDATE posts SET slug = ?, title = ?, featured_image_key = ?, body_md = ?, tags_json = ?, published = ?, scheduled_at = ?, updated_at = ?, meta_description = ? WHERE id = ? AND tenant_id = ?`)
              .bind(slug, title, featuredImageKey, body_md, JSON.stringify(normalizedTags.tags), published, scheduledAt, now, metaDescription, idParam, ctx.tenant.id);
        await update.run();
      } else {
        const inserted = await pdb.prepare(
          `INSERT INTO posts (tenant_id, slug, title, featured_image_key, body_md, tags_json, published, scheduled_at, created_at, updated_at, author_account_id, author_name, author_visible, meta_description)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(ctx.tenant.id, slug, title, featuredImageKey, body_md, JSON.stringify(normalizedTags.tags), published, scheduledAt, now, now, authorAccountId, authorName, requestedAuthorVisible ? 1 : 0, metaDescription)
          .run();
        savedId = Number(inserted.meta.last_row_id);
      }
      break;
    } catch (e: any) {
      const msg = String(e?.message || "");
      if (/UNIQUE|unique|already/i.test(msg) && attempts < 5) {
        slug = withSlugSuffix(slug);
        continue;
      }
      return c.html(
        editorPage(
          ctx.account,
          ctx.tenant,
          c.env.ROOT_DOMAIN,
          { id: idParam ? Number(idParam) : undefined, title, slug, body_md, published, featured_image_key: featuredImageKey, scheduled_at: scheduledAt },
          "Couldn't save — is that slug already used by another post?"
        ),
        400
      );
    }
  }

  c.executionCtx.waitUntil(
    purgeTenant(c.env, ctx.tenant, ["/", ...(previousSlug ? ["/" + previousSlug] : []), "/" + slug, "/sitemap.xml"]).catch(() => {})
  );
  if (published === 1 || wasPublished === 1) queueIndexNow(c, ctx.tenant, ["/", ...(previousSlug ? ["/" + previousSlug] : []), "/" + slug]);
  // Email subscribers when a post first goes live (draft/new -> published).
  if (published === 1 && wasPublished === 0 && savedId) {
    c.executionCtx.waitUntil(queueSubscriberNotificationOnce(c.env, ctx.tenant, savedId, { slug, title }));
    c.executionCtx.waitUntil(queueBrowserPushNotificationOnce(c.env, ctx.tenant, savedId, { slug, title }));
  }
  queueBlogAudit(c, ctx.tenant.id, ctx.account.id, idParam ? "post_updated" : "post_created", slug);
  if (published === 1 && wasPublished === 0)
    queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "post_published", slug);
  if (inPlaceSave && savedId) return c.json({ saved: true, id: savedId });
  return c.redirect(
    stayInEditor && savedId
      ? `/admin/b/${ctx.tenant.public_id}/edit/${savedId}`
      : `/admin/b/${ctx.tenant.public_id}`
  );
});

app.post("/admin/b/:blogId/delete/:id", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "posts.delete");
  if (denied) return denied;
  const pdb = tenantDb(c.env, ctx.tenant);
  const post = await pdb.prepare(
    "SELECT slug, published, audio_key FROM posts WHERE id = ? AND tenant_id = ?"
  )
    .bind(c.req.param("id"), ctx.tenant.id)
    .first<{ slug: string; published: number; audio_key: string | null }>();
  if (post) {
    await pdb.prepare("DELETE FROM posts WHERE id = ? AND tenant_id = ?")
      .bind(c.req.param("id"), ctx.tenant.id)
      .run();
    if (post.audio_key) await c.env.MEDIA.delete(post.audio_key);
    c.executionCtx.waitUntil(
      purgeTenant(c.env, ctx.tenant, ["/", "/" + post.slug, "/sitemap.xml"]).catch(() => {})
    );
    if (post.published) queueIndexNow(c, ctx.tenant, ["/", "/" + post.slug]);
    queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "post_deleted", post.slug);
  }
  return c.redirect(`/admin/b/${ctx.tenant.public_id}`);
});

// Image upload → R2. Auth + ownership via blogContext. The client downscales
// before sending, but we re-validate type and size here.
const ALLOWED_IMAGE = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/avif",
]);
const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
};
const MAX_UPLOAD = 15 * 1024 * 1024; // 15 MB ceiling (uploads are pre-shrunk)

async function detectedImageType(file: File): Promise<string | null> {
  const header = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  const starts = (...values: number[]) => values.every((value, index) => header[index] === value);
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0x47, 0x49, 0x46, 0x38, 0x37, 0x61) || starts(0x47, 0x49, 0x46, 0x38, 0x39, 0x61)) return "image/gif";
  if (starts(0x52, 0x49, 0x46, 0x46) && header[8] === 0x57 && header[9] === 0x45 && header[10] === 0x42 && header[11] === 0x50) return "image/webp";
  if (header.length >= 12 && header[4] === 0x66 && header[5] === 0x74 && header[6] === 0x79 && (header[8] === 0x61 || header[8] === 0x6d)) return "image/avif";
  return null;
}

export async function listMedia(env: Bindings, tenantId: number): Promise<MediaItem[]> {
  const prefix = `${tenantId}/`;
  const objects: R2Object[] = [];
  let cursor: string | undefined;
  do {
    const listed = await env.MEDIA.list({ prefix, limit: 1000, cursor, include: ["customMetadata"] });
    objects.push(...listed.objects);
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
  return objects
    .filter((obj) => !obj.key.slice(prefix.length).startsWith("avatar-"))
    .filter((obj) => !obj.key.slice(prefix.length).startsWith("favicon-"))
    .filter((obj) => !obj.key.slice(prefix.length).startsWith(".audio-checkpoints/"))
    .filter((obj) => !obj.key.slice(prefix.length).startsWith(".audio-jobs/"))
    .filter((obj) => !obj.key.slice(prefix.length).startsWith(".image-jobs/"))
    .filter((obj) => !obj.key.slice(prefix.length).startsWith(".autopilot-image/"))
    .filter((obj) => !obj.key.endsWith("-tts.mp3") && !obj.key.endsWith("-tts.wav") && !obj.key.endsWith("-narration.mp3"))
    .filter((obj) => !/\.orig\.[a-z0-9]+$/.test(obj.key.slice(prefix.length)))
    .sort((a, b) => b.uploaded.getTime() - a.uploaded.getTime())
    .map((obj) => ({
      key: obj.key,
      name: obj.customMetadata?.originalName || obj.key.slice(prefix.length),
      url: `/media/${obj.key}`,
      size: obj.size,
      uploaded: obj.uploaded.toISOString(),
      ...(obj.customMetadata?.originalKey ? { originalKey: obj.customMetadata.originalKey } : {}),
    }));
}

app.get("/admin/b/:blogId/media", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const raw = String(c.req.query("page") || "1");
  const parsed = Number(raw);
  const page = Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 10_000_000 ? parsed : 1;
  const limit = 50;
  const offset = (page - 1) * limit;
  const all = await listMedia(c.env, ctx.tenant.id);
  const total = all.length;
  const hasMore = offset + limit < total;
  const items = all.slice(offset, offset + limit);
  return c.html(mediaPage(ctx.account, ctx.tenant, items, { page, hasMore, total }));
});

app.get("/admin/b/:blogId/media.json", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if ("suspended" in ctx) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  return c.json({ items: await listMedia(c.env, ctx.tenant.id) });
});

app.post("/admin/b/:blogId/upload", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if ("suspended" in ctx) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  if (!can(ctx.role, "media.upload")) return c.json({ error: "forbidden" }, 403);

  const form = await c.req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return c.json({ error: "no file" }, 400);

  const type = file.type;
  if (isAudioMime(type)) {
    if (file.size > MAX_UPLOAD) return c.json({ error: "audio too large" }, 413);
    const audioBytes = new Uint8Array(await file.arrayBuffer());
    let audio: { key: string; url: string; snippet: string; originalName: string };
    try {
      audio = prepareAudioUpload(ctx.tenant.id, audioBytes, file.name);
    } catch {
      return c.json({ error: "unsupported audio file (expected MP3)" }, 400);
    }
    await c.env.MEDIA.put(audio.key, audioBytes, {
      httpMetadata: { contentType: AUDIO_MIME, cacheControl: "public, max-age=31536000, immutable" },
      customMetadata: { originalName: audio.originalName },
    });
    queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "media_uploaded", file.name);
    return c.json({ key: audio.key, url: audio.url, snippet: audio.snippet });
  }
  if (!ALLOWED_IMAGE.has(type) || (await detectedImageType(file)) !== type)
    return c.json({ error: "unsupported image type" }, 400);
  if (file.size > MAX_UPLOAD) return c.json({ error: "image too large" }, 413);

  const rand = crypto.randomUUID().slice(0, 8);
  const key = `${ctx.tenant.id}/${Date.now()}-${rand}.${EXT[type]}`;
  await c.env.MEDIA.put(key, await file.arrayBuffer(), {
    httpMetadata: {
      contentType: type,
      cacheControl: "public, max-age=31536000, immutable",
    },
    customMetadata: { originalName: file.name.slice(0, 200) },
  });

  const url = `/media/${key}`;
  queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "media_uploaded", file.name);
  return c.json({ key, url, markdown: `![](${url})` });
});

// One speech segment on a chosen engine. Both Aura engines are requested
function wiroCredentialsOf(env: Bindings): WiroCredentials | undefined {
  return env.WIRO_API_KEY ? { apiKey: env.WIRO_API_KEY, apiSecret: env.WIRO_API_SECRET } : undefined;
}

// as linear16-in-wav so segments stay WAV-shaped and merge with the same
// pipeline (one engine per job, so formats never mix). Job manifests created
// before the MeloTTS deprecation name that model; remap them to the current
// engine instead of failing on error 5028. A null voice keeps the provider
// default speaker; job builds always resolve one through selectTtsVoice.
export async function generateSpeechForModel(ai: Ai, model: string, prompt: string, voice: string | null = null, speed: number = TTS_PLAYBACK_SPEED, wiroCredentials?: WiroCredentials): Promise<Uint8Array> {
  const effectiveModel = model === TTS_DEPRECATED_MODEL ? TTS_MODEL : model;
  if (effectiveModel === MIMO_TTS_MODEL_SLUG) {
    if (!wiroCredentials?.apiKey) throw new Error("MiMo narration is not configured (WIRO_API_KEY secret is not set).");
    const generated = await generateMimoSpeech(wiroCredentials, prompt, selectMimoVoice(voice));
    const bytes = spedUpWav(generated.bytes, selectTtsSpeed(speed));
    if (!bytes.byteLength) throw new Error("The model returned no audio.");
    const riff = bytes.length >= 4 && bytes[0] === 82 && bytes[1] === 73 && bytes[2] === 70 && bytes[3] === 70;
    if (!riff) throw new Error("The MiMo model returned non-WAV audio.");
    if (!validWavAudio(bytes)) throw new Error("The speech model returned truncated WAV audio.");
    return bytes;
  }
  const generated = await (ai as any).run(effectiveModel, voice ? { text: prompt, speaker: voice, encoding: "linear16", container: "wav" } : { text: prompt, encoding: "linear16", container: "wav" });
  const bytes = spedUpWav(await ttsStreamToBytes(generated), selectTtsSpeed(speed));
  if (!bytes.byteLength) throw new Error("The model returned no audio.");
  // Validate inside the retry window: cut bytes must throw here so the
  // segment is retried and split, instead of surfacing only at final
  // assembly after a poisoned checkpoint has already been stored.
  if (!validWavAudio(bytes)) throw new Error("The speech model returned truncated WAV audio.");
  return bytes;
}

// Generate narration once, persist it to R2, and attach it to a saved post.
// Regeneration is deliberately a remove-then-generate flow, preventing an
// accidental click from replacing approved narration or consuming AI usage.
async function generateSpeechWithRetry(ai: Ai, prompt: string, model: string = TTS_MODEL, voice: string | null = null, speed: number = TTS_PLAYBACK_SPEED, wiroCredentials?: WiroCredentials): Promise<Uint8Array> {
  // Longer spacing helps a retry escape the same temporarily unhealthy model
  // instance instead of exhausting every attempt in one short burst.
  // 3043 is an intermittent upstream failure. Keep the retry window focused
  // (rather than sleeping for one long interval) so capacity can recover.
  let delays: readonly number[] = TTS_RETRY_DELAYS;
  let secondWind = false;
  for (let attempt = 0; ; attempt++) {
    try {
      return await generateSpeechForModel(ai, model, prompt, voice, speed, wiroCredentials);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (classifyTtsError(error).category === "quota") throw new Error(model === TTS_MIMO_MODEL ? "MiMo narration quota or balance reached on Wiro. Top up Wiro credits or switch the narration engine back to Aura in staff settings." : "Workers AI narration quota reached (3036). Please try again after the daily limit resets or upgrade your Workers AI plan.");
      const transient = classifyTtsError(error).transient;
      if (transient && attempt >= delays.length && !secondWind && /truncated WAV/i.test(message)) {
        secondWind = true;
        delays = TTS_TRUNCATED_RETRY_DELAYS;
        attempt = -1;
        console.warn(JSON.stringify({ message: "Truncated TTS audio persists; starting slower second wind", model }));
        continue;
      }
      if (!transient || attempt >= delays.length) throw error;
      console.warn(JSON.stringify({
        message: "Transient TTS failure; retrying",
        model,
        error: message,
        attempt: attempt + 1,
      }));
      const jitter = Math.floor(Math.random() * 250);
      await new Promise((resolve) => setTimeout(resolve, delays[attempt] + jitter));
    }
  }
}

function splitSpeechPrompt(prompt: string): [string, string] | null {
  const midpoint = Math.floor(prompt.length / 2);
  const candidates = [...prompt.matchAll(/[.!?;:,]\s+/g)].map((match) => (match.index ?? 0) + match[0].length);
  const boundary = candidates
    .filter((position) => position > Math.floor(prompt.length * 0.3) && position < Math.ceil(prompt.length * 0.7))
    .sort((a, b) => Math.abs(a - midpoint) - Math.abs(b - midpoint))[0];
  const cut = boundary ?? prompt.lastIndexOf(" ", midpoint);
  if (cut < 1 || cut >= prompt.length - 1) return null;
  const first = prompt.slice(0, cut).trim();
  const second = prompt.slice(cut).trim();
  return first && second ? [first, second] : null;
}

// A single malformed or overloaded MeloTTS request should not discard an
// otherwise valid long narration. If the model still returns a transient 3043
// after normal retries, split that segment at a natural boundary and assemble
// the two successful WAV responses. This is deliberately bounded to avoid
// hiding permanent model failures or creating unbounded recursive work.
async function generateSpeechWithRecovery(ai: Ai, prompt: string, depth = 0, model: string = TTS_MODEL, voice: string | null = null, speed: number = TTS_PLAYBACK_SPEED, wiroCredentials?: WiroCredentials): Promise<Uint8Array> {
  try {
    return await generateSpeechWithRetry(ai, prompt, model, voice, speed, wiroCredentials);
  } catch (error) {
    const parts = depth < 3 && prompt.length >= 120 && classifyTtsError(error).transient
      ? splitSpeechPrompt(prompt)
      : null;
    if (!parts) throw error;
    const first = await generateSpeechWithRecovery(ai, parts[0], depth + 1, model, voice, speed, wiroCredentials);
    await new Promise((resolve) => setTimeout(resolve, 350));
    const second = await generateSpeechWithRecovery(ai, parts[1], depth + 1, model, voice, speed, wiroCredentials);
    return mergeWav([first, second]);
  }
}

async function readAudioJob(env: Bindings, jobKey: string): Promise<AudioJobManifest> {
  const object = await env.MEDIA.get(jobKey);
  if (!object) throw new Error("Audio job manifest not found.");
  const job = JSON.parse(await object.text()) as AudioJobManifest;
  // Older manifests predate the explicit field; recover it from their R2 key.
  if (!job.jobId) job.jobId = jobKey.split("/").pop()?.replace(/\.json$/, "") || "";
  return job;
}

async function writeAudioJob(env: Bindings, jobKey: string, job: AudioJobManifest): Promise<void> {
  await env.MEDIA.put(jobKey, JSON.stringify(job), {
    httpMetadata: { contentType: "application/json", cacheControl: "private, max-age=60" },
    customMetadata: { job: "audio" },
  });
}

async function processAudioJob(env: Bindings, jobKey: string): Promise<void> {
  const job = await readAudioJob(env, jobKey);
  if (job.status === "complete" || job.status === "cancelled" || job.failedTerminal) return;
  const tenant = await tenantById(env, job.tenantId);
  if (!tenant) throw new Error("Audio job blog no longer exists.");
  const pdb = tenantDb(env, tenant);
  const post = await pdb.prepare("SELECT id, slug, audio_key, audio_generation_id FROM posts WHERE id = ? AND tenant_id = ?")
    .bind(job.postId, job.tenantId).first<{ id: number; slug: string; audio_key: string | null; audio_generation_id: string | null }>();
  if (!post) throw new Error("Audio job post no longer exists.");
  if (post.audio_generation_id !== job.jobId) {
    job.status = "cancelled";
    job.error = "Narration was removed before generation completed.";
    await writeAudioJob(env, jobKey, job);
    await env.MEDIA.delete(job.checkpointKeys).catch(() => undefined);
    return;
  }

  job.status = "generating";
  await writeAudioJob(env, jobKey, job);
  const jobSpeed = selectTtsSpeed(job.speed);
  const parts: Uint8Array[] = [];
  try {
    for (let index = 0; index < job.prompts.length; index++) {
      const checkpointKey = job.checkpointKeys[index];
      const checkpointPut = (segment: Uint8Array) => env.MEDIA.put(checkpointKey, segment, {
        httpMetadata: { contentType: "audio/wav", cacheControl: "private, max-age=3600" },
        customMetadata: { postId: String(job.postId), checkpoint: "tts" },
      });
      const synthesize = async () => {
        if (index > 0) await new Promise((resolve) => setTimeout(resolve, 350));
        const fresh = await generateSpeechWithRecovery(env.AI, job.prompts[index].text, 0, job.model ?? TTS_MODEL, job.voice ?? null, jobSpeed, wiroCredentialsOf(env));
        // Fail fast on cut audio: inside the retry/split window the segment
        // is retried and split, and poison never reaches the checkpoint.
        if (!validWavAudio(fresh)) throw new Error("The speech model returned truncated WAV audio.");
        await checkpointPut(fresh);
        return fresh;
      };
      const cached = await env.MEDIA.get(checkpointKey);
      let bytes: Uint8Array;
      if (cached) {
        bytes = new Uint8Array(await cached.arrayBuffer());
        if (!validWavAudio(bytes)) {
          // A cut segment checkpointed before validation existed. Drop the
          // poison and resynthesize so resume can converge instead of
          // replaying the same bad bytes forever.
          await env.MEDIA.delete(checkpointKey).catch(() => undefined);
          bytes = await synthesize();
        }
      } else bytes = await synthesize();
      parts.push(bytes);
      job.completed = index + 1;
      await writeAudioJob(env, jobKey, job);
    }

    // Pauses scale with the job's speed so the finished file is uniformly
    // faster or slower than the engine rendered it.
    const assembly = wavAssembly(parts, job.prompts.map((prompt) => prompt.pauseAfter / jobSpeed));
    if (!assembly.size) throw new Error("The model returned no audio.");
    const audioKey = `${tenant.id}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-tts.wav`;
    const fixed = new FixedLengthStream(assembly.size);
    const upload = env.MEDIA.put(audioKey, fixed.readable, {
      httpMetadata: { contentType: "audio/wav", cacheControl: "public, max-age=31536000, immutable" },
      customMetadata: { originalName: `${job.postSlug} narration.wav`, generatedBy: job.model ?? TTS_MODEL, postId: String(job.postId) },
    });
    const writer = fixed.writable.getWriter();
    try {
      await writer.write(assembly.header);
      for (const samples of assembly.samples) await writer.write(samples);
      await writer.close();
      await upload;
    } catch (error) {
      await writer.abort(error).catch(() => undefined);
      throw error;
    }
    const attached = await pdb.prepare("UPDATE posts SET audio_key = ?, audio_generation_id = NULL, updated_at = ? WHERE id = ? AND tenant_id = ? AND audio_generation_id = ? AND audio_key IS NULL")
      .bind(audioKey, Math.floor(Date.now() / 1000), job.postId, job.tenantId, job.jobId).run();
    if (!attached.meta.changes) {
      await env.MEDIA.delete(audioKey).catch(() => undefined);
      await env.MEDIA.delete(job.checkpointKeys).catch(() => undefined);
      job.status = "cancelled";
      job.error = "Narration was removed before generation completed.";
      await writeAudioJob(env, jobKey, job);
      return;
    }
    await env.MEDIA.delete(job.checkpointKeys);
    job.status = "complete";
    job.audioKey = audioKey;
    await writeAudioJob(env, jobKey, job);
    await purgeTenant(env, tenant, ["/" + post.slug]);
  } catch (error) {
    job.status = "failed";
    const detail = error instanceof Error ? error.message : String(error);
    // Name the failing segment and its size: a bare model message cannot
    // distinguish a poisoned tail segment from a per-request output cap, and
    // that distinction decides the next fix.
    const failing = job.prompts[job.completed];
    job.error = failing
      ? `Segment ${job.completed + 1} of ${job.prompts.length} (${failing.text.length} chars): ${detail}`
      : detail;
    await writeAudioJob(env, jobKey, job);
    if (!classifyTtsError(error).transient) {
      // Deterministic failures (bad segment, quota) will never converge by
      // retrying: release the post claim and refund immediately instead of
      // holding both through five doomed redeliveries, and ack so the queue
      // stops. The post is regenerable right away.
      job.failedTerminal = true;
      await writeAudioJob(env, jobKey, job);
      await releaseTerminalAudioGeneration(env, jobKey);
      await refundTerminalAiJob(env, jobKey, "audio").catch((refundError) => console.error(JSON.stringify({ message: "terminal audio refund failed", jobKey, error: refundError instanceof Error ? refundError.message : String(refundError) })));
      return;
    }
    throw error;
  }
}

async function preparePronunciations(ai: Ai, text: string) {
  try {
    const result = await ai.run(AI_BRIEF_MODEL, {
      messages: [
        {
          role: "system",
          content: `Identify only words or short expressions that an English text-to-speech system is likely to mispronounce: uncommon proper names and places, foreign terms, acronyms not already spaced into letters, and unusually formatted numbers or symbols. Return JSON only in this exact shape: {"replacements":[{"original":"exact text from input","spoken":"ordinary English phonetic spelling"}]}. The original must be copied exactly. Never replace an ordinary lowercase English word. Do not rewrite prose, correct grammar, add pauses, or include ordinary words. Use an empty array when no replacement is genuinely needed.`,
        },
        { role: "user", content: text },
      ],
      max_tokens: 900,
      temperature: 0,
    });
    const replacements = pronunciationReplacements(String(result.response || ""), text);
    return replacements;
  } catch (error) {
    console.warn(JSON.stringify({
      message: "Pronunciation preprocessing failed; using original narration",
      error: error instanceof Error ? error.message : String(error),
    }));
    return [];
  }
}

async function loadPronunciationOverrides(env: Bindings): Promise<Array<{ original: string; spoken: string }>> {
  try {
    const { results } = await env.DB.prepare(
      "SELECT term AS original, spoken FROM pronunciation_overrides WHERE enabled = 1 ORDER BY length(term) DESC, term LIMIT 500"
    ).all<{ original: string; spoken: string }>();
    return results.filter((row) => row.original.trim() && row.spoken.trim());
  } catch {
    // Keep narration available while the optional staff dictionary migration
    // is being rolled out.
    return [];
  }
}

async function createAudioJob(env: Bindings, tenant: Tenant, post: Pick<Post, "id" | "slug" | "title" | "body_md">) {
  const sections = narrationSections(post.title, post.body_md, await loadPronunciationOverrides(env));
  const text = [sections.title, sections.body].filter(Boolean).join(" ... ");
  if (!text) throw new Error("Add some post text before generating audio.");
  if (text.length > TTS_TEXT_MAX)
    throw new Error(`This post is too long for narration (${text.length.toLocaleString()} characters; maximum ${TTS_TEXT_MAX.toLocaleString()}).`);
  assertEnglishText(text);
  const audioCost = audioCreditCost(text);
  const audioReservation = await reserveAiCredits(env, tenant.id, audioCost);
  const replacements = await preparePronunciations(env.AI, text.replaceAll(TTS_HARD_PAUSE, "\n\n").replaceAll(TTS_SOFT_PAUSE, " "));
  const preparedTitle = applyPronunciations(sections.title, replacements).replaceAll(TTS_SOFT_PAUSE, " ");
  const preparedBody = applyPronunciations(sections.body, replacements);
  // Chunk for the engine that will render this job: Aura-1 rejects inputs
  // over 2000 characters, so engine-sized segments must be fixed here, not
  // discovered one failed segment at a time by the queue consumer.
  const jobModel = selectTtsEngine(await readTtsEngineSetting(env.DB));
  const jobVoice = selectTtsVoice(await readTtsVoiceSetting(env.DB), jobModel);
  const jobSpeed = selectTtsSpeed(await readTtsSpeedSetting(env.DB));
  const prompts = buildAudioPrompts(preparedTitle, preparedBody, ttsChunkMax(jobModel), jobModel === TTS_MIMO_MODEL);
  const jobId = crypto.randomUUID();
  const jobKey = `${tenant.id}/.audio-jobs/${jobId}.json`;
  const checkpointHash = await sha256hex(`${jobModel}\n${jobVoice}\n${jobSpeed}\n${preparedTitle}\n${preparedBody}`);
  const checkpointPrefix = `${tenant.id}/.audio-checkpoints/${post.id}-${checkpointHash}`;
  const job: AudioJobManifest = { jobId, tenantId: tenant.id, postId: post.id, postSlug: post.slug, prompts, checkpointKeys: prompts.map((_, index) => `${checkpointPrefix}/${index}.wav`), status: "queued", completed: 0, creditCost: audioCost, creditAccountId: audioReservation.accountId, creditPeriod: audioReservation.period, model: jobModel, voice: jobVoice, speed: jobSpeed };
  try {
    const claimed = await tenantDb(env, tenant).prepare("UPDATE posts SET audio_generation_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND audio_key IS NULL AND audio_generation_id IS NULL")
      .bind(jobId, Math.floor(Date.now() / 1000), post.id, tenant.id).run();
    if (!claimed.meta.changes) throw new Error("A narration is already being generated or attached to this post.");
    await writeAudioJob(env, jobKey, job);
    await env.AUDIO_QUEUE.send({ jobKey, tenantId: tenant.id, postId: post.id });
  } catch (error) {
    await tenantDb(env, tenant).prepare("UPDATE posts SET audio_generation_id = NULL WHERE id = ? AND tenant_id = ? AND audio_generation_id = ?").bind(post.id, tenant.id, jobId).run().catch(() => undefined);
    await refundAiCredits(env, audioReservation.accountId, audioReservation.period, audioCost);
    throw error;
  }
  return { jobId, segments: prompts.length };
}

app.get("/admin/b/:blogId/audio/:id/status", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if ("suspended" in ctx) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const jobId = c.req.query("job");
  if (!jobId || !/^[0-9a-f-]{36}$/i.test(jobId)) return c.json({ error: "Audio job not found." }, 404);
  try {
    const job = await readAudioJob(c.env, `${ctx.tenant.id}/.audio-jobs/${jobId}.json`);
    if (job.tenantId !== ctx.tenant.id || String(job.postId) !== String(c.req.param("id"))) return c.json({ error: "Audio job not found." }, 404);
    return c.json({ status: job.status, completed: job.completed, segments: job.prompts.length, url: job.audioKey ? `/media/${job.audioKey}` : undefined, error: job.error });
  } catch {
    return c.json({ error: "Audio job not found." }, 404);
  }
});

app.post("/admin/b/:blogId/audio/:id", async (c) => {
  const ctxResult = await blogContext(c);
  if ("redirect" in ctxResult) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if ("suspended" in ctxResult) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const ctx = ctxResult;
  if (!(await tenantHasPaidPlan(c.env, ctx.tenant.id))) return c.json({ error: "AI narration is available on a paid plan." }, 402);
  if (!can(ctx.role, "media.upload")) return c.json({ error: "forbidden" }, 403);
  const pdb = tenantDb(c.env, ctx.tenant);
  const post = await pdb.prepare(
    "SELECT id, slug, title, body_md, audio_key FROM posts WHERE id = ? AND tenant_id = ?"
  ).bind(c.req.param("id"), ctx.tenant.id)
    .first<Pick<Post, "id" | "slug" | "title" | "body_md" | "audio_key">>() as Pick<Post, "id" | "slug" | "title" | "body_md" | "audio_key">;
  if (!post) return c.json({ error: "Post not found." }, 404);
  if (post.audio_key)
    return c.json({ error: "Remove the existing narration before generating a new version." }, 409);

  const sections = narrationSections(post.title, post.body_md, await loadPronunciationOverrides(c.env));
  const text = [sections.title, sections.body].filter(Boolean).join(" ... ");
  if (!text) return c.json({ error: "Add some post text before generating audio." }, 400);
  if (text.length > TTS_TEXT_MAX)
    return c.json({ error: `This post is too long for narration (${text.length.toLocaleString()} characters; maximum ${TTS_TEXT_MAX.toLocaleString()}).` }, 400);
  try { assertEnglishText(text); } catch (error) { return c.json({ error: error instanceof Error ? error.message : String(error) }, 400); }
  const audioCost = audioCreditCost(text);
  let audioReservation: { accountId: number; period: string };
  try { audioReservation = await reserveAiCredits(c.env, ctx.tenant.id, audioCost); }
  catch (error) { return c.json({ error: error instanceof Error ? error.message : "AI credits unavailable" }, 402); }

  // Long narration is queued so the browser is never responsible for keeping
  // one Worker invocation alive while dozens of model calls run. Every failure
  // below refunds the reservation and answers JSON, so the editor never sees a
  // bare 500 page and credits never leak on a failed queue attempt.
  let jobId = "";
  let queuedSegments = 0;
  try {
    const replacements = await preparePronunciations(c.env.AI, text.replaceAll(TTS_HARD_PAUSE, "\n\n").replaceAll(TTS_SOFT_PAUSE, " "));
    const preparedTitle = applyPronunciations(sections.title, replacements).replaceAll(TTS_SOFT_PAUSE, " ");
    const preparedBody = applyPronunciations(sections.body, replacements);
    // Chunk for the engine that will render this job (see createAudioJob).
    const jobModel = selectTtsEngine(await readTtsEngineSetting(c.env.DB));
    const jobVoice = selectTtsVoice(await readTtsVoiceSetting(c.env.DB), jobModel);
    const jobSpeed = selectTtsSpeed(await readTtsSpeedSetting(c.env.DB));
    const prompts = buildAudioPrompts(preparedTitle, preparedBody, ttsChunkMax(jobModel), jobModel === TTS_MIMO_MODEL);
    jobId = crypto.randomUUID();
    const jobKey = `${ctx.tenant.id}/.audio-jobs/${jobId}.json`;
    const checkpointHash = await sha256hex(`${jobModel}\n${jobVoice}\n${jobSpeed}\n${preparedTitle}\n${preparedBody}`);
    const checkpointPrefix = `${ctx.tenant.id}/.audio-checkpoints/${post.id}-${checkpointHash}`;
    const job: AudioJobManifest = {
      jobId, tenantId: ctx.tenant.id, postId: post.id, postSlug: post.slug, prompts,
      checkpointKeys: prompts.map((_, index) => `${checkpointPrefix}/${index}.wav`),
      status: "queued", completed: 0,
      creditCost: audioCost, creditAccountId: audioReservation.accountId, creditPeriod: audioReservation.period,
      model: jobModel, voice: jobVoice, speed: jobSpeed,
    };
    const claimed = await pdb.prepare("UPDATE posts SET audio_generation_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ? AND audio_key IS NULL AND audio_generation_id IS NULL")
      .bind(jobId, Math.floor(Date.now() / 1000), post.id, ctx.tenant.id).run();
    if (!claimed.meta.changes) throw new Error("A narration is already being generated or attached to this post.");
    await writeAudioJob(c.env, jobKey, job);
    await c.env.AUDIO_QUEUE.send({ jobKey, tenantId: ctx.tenant.id, postId: post.id });
    queuedSegments = prompts.length;
  } catch (error) {
    if (jobId) await pdb.prepare("UPDATE posts SET audio_generation_id = NULL WHERE id = ? AND tenant_id = ? AND audio_generation_id = ?").bind(post.id, ctx.tenant.id, jobId).run().catch(() => undefined);
    await refundAiCredits(c.env, audioReservation.accountId, audioReservation.period, audioCost).catch((refundError) => console.error(JSON.stringify({ message: "audio reservation refund failed", tenantId: ctx.tenant.id, error: refundError instanceof Error ? refundError.message : String(refundError) })));
    const message = error instanceof Error ? error.message : String(error);
    if (/already being generated/.test(message)) return c.json({ error: message }, 409);
    const info = classifyTtsError(error);
    return c.json({ error: info.transient ? "Speech synthesis is temporarily unavailable — no credits were used. Please try again in a bit." : message }, info.transient ? 502 : 500);
  }
  queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "audio_generation_requested", post.slug);
  return c.json({ queued: true, jobId, status: "queued", segments: queuedSegments });

  const encoder = new TextEncoder();
  let streamController!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller;
      // Send response headers immediately instead of leaving a long request
      // completely idle while several speech-model calls run in sequence.
      controller.enqueue(encoder.encode("\n"));
    },
  });
  const heartbeat = setInterval(() => {
    try { streamController.enqueue(encoder.encode("\n")); } catch { /* stream closed */ }
  }, 10_000);

  const generation = (async () => {
    let generationStage = "preparing narration";
    try {
    const audioParts: Uint8Array[] = [];
    generationStage = "preparing difficult pronunciations";
    const replacements = await preparePronunciations(c.env.AI, text.replaceAll(TTS_HARD_PAUSE, "\n\n").replaceAll(TTS_SOFT_PAUSE, " "));
    const preparedTitle = applyPronunciations(sections.title, replacements).replaceAll(TTS_SOFT_PAUSE, " ");
    const preparedBody = applyPronunciations(sections.body, replacements);
    // Generate the title independently for a short, neutral delivery, then add
    // body segments. The WAV assembler inserts a deterministic pause between them.
    const prompts = buildAudioPrompts(preparedTitle, preparedBody, ttsChunkMax(TTS_MODEL));
    // Persist each completed segment under a key derived from the exact
    // narration text and model. A later attempt can resume instead of
    // regenerating the earlier segments of a long article.
    const checkpointHash = await sha256hex(`${TTS_MODEL}\n${preparedTitle}\n${preparedBody}`);
    const checkpointPrefix = `${ctx.tenant.id}/.audio-checkpoints/${post.id}-${checkpointHash}`;
    const checkpointKeys = prompts.map((_, index) => `${checkpointPrefix}/${index}.wav`);
    for (let index = 0; index < prompts.length; index++) {
      const prompt = prompts[index].text;
      generationStage = index === 0 ? "reading the title" : `reading article segment ${index}`;
      const checkpoint = await c.env.MEDIA.get(checkpointKeys[index]);
      if (checkpoint) {
        audioParts.push(new Uint8Array(await checkpoint.arrayBuffer()));
        continue;
      }
      if (index > 0) await new Promise((resolve) => setTimeout(resolve, 350));
      const generated = await generateSpeechWithRecovery(c.env.AI, prompt);
      await c.env.MEDIA.put(checkpointKeys[index], generated, {
        httpMetadata: { contentType: "audio/wav", cacheControl: "private, max-age=3600" },
        customMetadata: { postId: String(post.id), checkpoint: "tts" },
      });
      audioParts.push(generated);
    }
    generationStage = "assembling the audio";
    const assembly = wavAssembly(audioParts, prompts.map((prompt) => prompt.pauseAfter));
    if (!assembly.size) throw new Error("The model returned no audio.");
    const key = `${ctx.tenant.id}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-tts.wav`;
    const fixed = new FixedLengthStream(assembly.size);
    generationStage = "saving the audio";
    const upload = c.env.MEDIA.put(key, fixed.readable, {
      httpMetadata: {
        contentType: "audio/wav",
        cacheControl: "public, max-age=31536000, immutable",
      },
      customMetadata: {
        originalName: `${post.title.slice(0, 160)} narration.wav`,
        generatedBy: TTS_MODEL,
        postId: String(post.id),
      },
    });
    const writer = fixed.writable.getWriter();
    try {
      await writer.write(assembly.header);
      for (const samples of assembly.samples) await writer.write(samples);
      await writer.close();
      await upload;
    } catch (error) {
      await writer.abort(error).catch(() => undefined);
      throw error;
    }
    try {
      await pdb.prepare("UPDATE posts SET audio_key = ?, updated_at = ? WHERE id = ? AND tenant_id = ?")
        .bind(key, Math.floor(Date.now() / 1000), post.id, ctx.tenant.id)
        .run();
    } catch (error) {
      await c.env.MEDIA.delete(key);
      throw error;
    }
    await c.env.MEDIA.delete(checkpointKeys);
    c.executionCtx.waitUntil(purgeTenant(c.env, ctx.tenant, ["/" + post.slug]).catch(() => {}));
      streamController.enqueue(encoder.encode(JSON.stringify({
        key,
        url: `/media/${key}`,
        segments: prompts.length,
        pronunciationReplacements: replacements.length,
      })));
    } catch (error) {
      console.error(JSON.stringify({
        message: "AI narration generation failed",
        error: error instanceof Error ? error.message : String(error),
        tenantId: ctx.tenant.id,
        postId: post.id,
      }));
      const detail = error instanceof Error ? error.message : String(error);
      streamController.enqueue(encoder.encode(JSON.stringify({
        error: `Audio generation failed while ${generationStage}: ${detail}`,
      })));
    } finally {
      clearInterval(heartbeat);
      streamController.close();
    }
  })();
  c.executionCtx.waitUntil(generation);
  return new Response(stream, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
});

app.delete("/admin/b/:blogId/audio/:id", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if ("suspended" in ctx) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  if (!can(ctx.role, "media.delete")) return c.json({ error: "forbidden" }, 403);
  const pdb = tenantDb(c.env, ctx.tenant);
  const post = await pdb.prepare(
    "SELECT id, slug, audio_key, audio_generation_id, published FROM posts WHERE id = ? AND tenant_id = ?"
  ).bind(c.req.param("id"), ctx.tenant.id)
    .first<Pick<Post, "id" | "slug" | "audio_key"> & { audio_generation_id: string | null; published: number }>();
  if (!post) return c.json({ error: "Post not found." }, 404);
  if (post.published && !can(ctx.role, "posts.publish")) return c.json({ error: "publishing permission required for public posts" }, 403);

  await pdb.prepare("UPDATE posts SET audio_key = NULL, audio_generation_id = NULL, updated_at = ? WHERE id = ? AND tenant_id = ?")
    .bind(Math.floor(Date.now() / 1000), post.id, ctx.tenant.id)
    .run();
  if (post.audio_key) await c.env.MEDIA.delete(post.audio_key);
  c.executionCtx.waitUntil(purgeTenant(c.env, ctx.tenant, ["/" + post.slug]).catch(() => {}));
  return c.json({ ok: true });
});

// Manual narration: attach an owner-recorded MP3 instead of generating one.
// No paid-plan gate — uploading a file is not an AI entitlement. Mirrors the
// generate route's 409 rule: remove first, then upload.
app.post("/admin/b/:blogId/audio/:id/upload", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if ("suspended" in ctx) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  if (!can(ctx.role, "media.upload")) return c.json({ error: "forbidden" }, 403);
  const pdb = tenantDb(c.env, ctx.tenant);
  const post = await pdb.prepare("SELECT id, slug, audio_key FROM posts WHERE id = ? AND tenant_id = ?")
    .bind(c.req.param("id"), ctx.tenant.id)
    .first<Pick<Post, "id" | "slug" | "audio_key">>();
  if (!post) return c.json({ error: "Post not found." }, 404);
  if (post.audio_key) return c.json({ error: "Remove the existing narration before uploading a new version." }, 409);
  let form: FormData;
  try { form = await c.req.formData(); } catch { return c.json({ error: "expected multipart/form-data with a file field" }, 400); }
  const file = form.get("file");
  if (!(file instanceof File)) return c.json({ error: "no file" }, 400);
  if (!isAudioMime(file.type)) return c.json({ error: "unsupported audio type (expected MP3)" }, 400);
  if (file.size > MAX_UPLOAD) return c.json({ error: "audio too large" }, 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  let audio: { key: string; url: string; snippet: string; originalName: string };
  try {
    audio = prepareAudioUpload(ctx.tenant.id, bytes, file.name, "narration");
  } catch {
    return c.json({ error: "unsupported audio file (expected MP3)" }, 400);
  }
  await c.env.MEDIA.put(audio.key, bytes, {
    httpMetadata: { contentType: AUDIO_MIME, cacheControl: "public, max-age=31536000, immutable" },
    customMetadata: { originalName: audio.originalName },
  });
  await pdb.prepare("UPDATE posts SET audio_key = ?, audio_generation_id = NULL, updated_at = ? WHERE id = ? AND tenant_id = ?")
    .bind(audio.key, Math.floor(Date.now() / 1000), post.id, ctx.tenant.id)
    .run();
  queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "media_uploaded", file.name);
  c.executionCtx.waitUntil(purgeTenant(c.env, ctx.tenant, ["/" + post.slug]).catch(() => {}));
  return c.json({ key: audio.key, url: audio.url }, 201);
});

type AiBriefRequest = {
  mode?: unknown;
  prompt?: unknown;
  postTitle?: unknown;
  postBody?: unknown;
  metaDescription?: unknown;
};

type MembershipRole = "owner" | "editor" | "author" | "contributor";
type Capability =
  | "posts.create"
  | "posts.edit.any"
  | "posts.edit.own"
  | "posts.publish"
  | "posts.delete"
  | "comments.moderate"
  | "media.upload"
  | "media.delete"
  | "settings.manage"
  | "members.manage";

const ROLE_CAPABILITIES: Record<MembershipRole, ReadonlySet<Capability>> = {
  owner: new Set([
    "posts.create", "posts.edit.any", "posts.publish", "posts.delete",
    "comments.moderate", "media.upload", "media.delete", "settings.manage", "members.manage",
  ]),
  editor: new Set([
    "posts.create", "posts.edit.any", "posts.publish", "posts.delete",
    "comments.moderate", "media.upload", "media.delete",
  ]),
  author: new Set(["posts.create", "posts.edit.own", "posts.publish", "media.upload"]),
  contributor: new Set(["posts.create", "posts.edit.own", "media.upload"]),
};

function can(role: MembershipRole, capability: Capability): boolean {
  return ROLE_CAPABILITIES[role]?.has(capability) ?? false;
}

type AudioJobMessage = { jobKey: string; tenantId: number; postId: number };
type ImageJobMessage = { kind: "image"; jobKey: string; tenantId: number };
type IndexNowMessage = { kind: "indexnow"; urls: string[] };
type EmailJobMessage = {
  kind: "email-delivery";
  idempotencyKey: string;
  subscriberId?: number;
  emailKind?: "post-notification" | "comment-reply" | "subscription-welcome" | "subscription-active" | "password-reset" | "subscriber-confirmation" | "affiliate-enrolled" | "affiliate-terms-required" | "affiliate-connect-ready" | "affiliate-connect-restricted" | "affiliate-payout-sent" | "affiliate-payout-cancelled";
  to: string;
  subject: string;
  tag?: string;
  plainText: string;
  html: string;
  headers?: Record<string, string>;
  senderName?: string;
};
type EmailFanoutMessage = { kind: "email-fanout"; campaignId: string; tenantId: number; postSlug: string; postTitle: string; afterId: number };
type PushFanoutMessage = { kind: "push-fanout"; campaignId: string; tenantId: number; postSlug: string; postTitle: string; postExcerpt: string; afterId: number };
type AudioJobManifest = {
  jobId: string;
  tenantId: number;
  postId: number;
  postSlug: string;
  prompts: Array<{ text: string; pauseAfter: number }>;
  checkpointKeys: string[];
  status: "queued" | "generating" | "complete" | "failed" | "cancelled";
  completed: number;
  audioKey?: string;
  error?: string;
  creditCost?: number;
  creditAccountId?: number;
  creditPeriod?: string;
  creditsRefunded?: boolean;
  model?: string;
  voice?: string | null;
  speed?: number;
  failedTerminal?: boolean;
};
type ImageJobManifest = {
  tenantId: number;
  postId?: number;
  source: string;
  style: ImageStyle;
  status: "queued" | "generating" | "complete" | "failed";
  key?: string;
  url?: string;
  markdown?: string;
  briefFallback?: boolean;
  error?: string;
  creditCost?: number;
  creditAccountId?: number;
  creditPeriod?: string;
  creditsRefunded?: boolean;
};

const AI_MONTHLY_CREDITS = 1000;
const AI_IMAGE_CREDITS = 3;
const AI_FORMAT_CREDITS = 1;
const AI_AUDIO_WORDS_PER_CREDIT = 500;

function aiCreditPeriod(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 7);
}

function audioCreditCost(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / AI_AUDIO_WORDS_PER_CREDIT));
}

async function reserveAiCredits(env: Bindings, tenantId: number, cost: number): Promise<{ accountId: number; period: string }> {
  const owner = await env.DB.prepare(`SELECT a.id FROM memberships m JOIN accounts a ON a.id = m.account_id WHERE m.tenant_id = ? AND m.role = 'owner' LIMIT 1`).bind(tenantId).first<{ id: number }>();
  if (!owner) throw new Error("Blog owner not found.");
  const period = aiCreditPeriod();
  const result = await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO ai_credit_usage (account_id, period, credits_used, allowance) VALUES (?, ?, 0, ?)`)
      .bind(owner.id, period, AI_MONTHLY_CREDITS),
    env.DB.prepare(`UPDATE ai_credit_usage SET credits_used = credits_used + ? WHERE account_id = ? AND period = ? AND credits_used + ? <= allowance`)
      .bind(cost, owner.id, period, cost),
  ]);
  const changes = Number((result[1] as any)?.meta?.changes || 0);
  if (!changes) throw new Error(`AI credit limit reached. You have ${AI_MONTHLY_CREDITS} credits per month.`);
  return { accountId: owner.id, period };
}

async function refundAiCredits(env: Bindings, accountId: number, period: string, cost: number): Promise<void> {
  await env.DB.prepare(`UPDATE ai_credit_usage SET credits_used = MAX(0, credits_used - ?) WHERE account_id = ? AND period = ?`)
    .bind(cost, accountId, period).run();
}

async function refundTerminalAiJob(env: Bindings, jobKey: string, kind: "audio" | "image"): Promise<void> {
  const job = kind === "audio"
    ? await readAudioJob(env, jobKey)
    : await readImageJob(env, jobKey);
  if (job.status === "complete" || job.creditsRefunded || !job.creditAccountId || !job.creditPeriod || !job.creditCost) return;
  const now = Math.floor(Date.now() / 1000);
  const result = await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO ai_credit_refunds (job_key, account_id, period, credits, refunded_at) VALUES (?, ?, ?, ?, ?)").bind(jobKey, job.creditAccountId, job.creditPeriod, job.creditCost, now),
    env.DB.prepare("UPDATE ai_credit_usage SET credits_used = MAX(0, credits_used - ?) WHERE account_id = ? AND period = ? AND changes() > 0").bind(job.creditCost, job.creditAccountId, job.creditPeriod),
    env.DB.prepare("UPDATE ai_credit_refunds SET applied = 1 WHERE job_key = ? AND changes() > 0").bind(jobKey),
  ]);
  if (!Number((result[0] as any)?.meta?.changes || 0)) {
    job.creditsRefunded = true;
    return;
  }
  job.creditsRefunded = true;
  if (kind === "audio") await writeAudioJob(env, jobKey, job as AudioJobManifest);
  else await writeImageJob(env, jobKey, job as ImageJobManifest);
}

async function releaseTerminalAudioGeneration(env: Bindings, jobKey: string): Promise<void> {
  try {
    const job = await readAudioJob(env, jobKey);
    const tenant = await tenantById(env, job.tenantId);
    if (!tenant) return;
    // A single swallowed D1 failure here strands the lock with no live job
    // left to release it (proven 2026-10-01). Retry, then log loudly.
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await tenantDb(env, tenant).prepare(
          "UPDATE posts SET audio_generation_id = NULL, updated_at = ? WHERE id = ? AND tenant_id = ? AND audio_generation_id = ?"
        ).bind(Math.floor(Date.now() / 1000), job.postId, tenant.id, job.jobId).run();
        return;
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
      }
    }
    console.error(JSON.stringify({ message: "terminal audio generation lock cleanup failed after retries", jobKey, error: lastError instanceof Error ? lastError.message : String(lastError) }));
  } catch (error) {
    console.error(JSON.stringify({ message: "terminal audio generation lock cleanup failed", jobKey, error: error instanceof Error ? error.message : String(error) }));
  }
}

const AI_REQUEST_MAX = 64 * 1024;
const IMAGE_STYLES = new Set<ImageStyle>([
  "editorial-photo", "editorial-illustration", "cinematic", "child-crayon", "arcade-action", "risograph", "paper-collage", "watercolor", "minimal", "pepe-wojak", "auto",
]);

function oversizedAiRequest(request: Request): boolean {
  const length = Number(request.headers.get("content-length") || 0);
  return Number.isFinite(length) && length > AI_REQUEST_MAX;
}

async function blogImageContext(env: Bindings, tenant: Tenant) {
  const result = await tenantDb(env, tenant).prepare(
    `SELECT title, substr(body_md, 1, 500) AS body_md
       FROM posts WHERE tenant_id = ? ORDER BY updated_at DESC LIMIT 100`
  ).bind(tenant.id).all<{ title: string; body_md: string }>();
  return result.results;
}

async function createVisualBrief(env: Bindings, source: string, tenantId: number) {
  try {
    const result = await env.AI.run(AI_BRIEF_MODEL, {
      messages: [
        {
          role: "system",
          content: `You are an art director writing a prompt for FLUX.2. Produce one concise visual brief of 80–160 words using this order: Subject and action, Style, Composition, Context. Put the main subject and action first. Translate titles into visual concepts; never turn the title into visible lettering. Never name or depict a real person, public figure, celebrity, or politician: if the source is about a real-world figure, replace them with a generic fictional person in the same role (for example, "a senior politician in a dark suit at a podium") with no name and no recognizable likeness. The final image must contain no text of any kind — no words, letters, numbers, or watermark-like marks — so if a scene would normally show writing (signs, screens, books, packaging, clothing prints, labels), describe those surfaces as blank. Never propose a headline, title card, caption, text panel, article or newspaper layout, infographic, or any other text-bearing composition. Choose concrete, specific visual details and a subject-appropriate physical scene or visual metaphor. Make the image work as a 16:9 editorial thumbnail with one dominant focal subject. Do not propose screens, browser windows, websites, article pages, documents, books, signs, posters, charts, logos, or interface mockups. Return only the brief, without headings or commentary.`,
        },
        { role: "user", content: source },
      ],
      max_tokens: 220,
      temperature: 0.35,
    });
    const brief = String(result.response || "").trim();
    if (!brief) throw new Error("The prompt model returned no brief.");
    return { brief: brief.slice(0, 1800), fallback: false };
  } catch (error) {
    console.warn(JSON.stringify({
      message: "AI visual brief generation failed; using fallback",
      error: error instanceof Error ? error.message : String(error),
      tenantId,
    }));
    return { brief: buildFallbackBrief(source), fallback: true };
  }
}

async function runFlux2Klein(ai: Ai, prompt: string) {
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("width", "1024");
  form.append("height", "576");
  const serialized = new Response(form);
  const body = serialized.body;
  const contentType = serialized.headers.get("content-type");
  if (!body || !contentType) throw new Error("Could not prepare the image request.");
  return ai.run(AI_IMAGE_MODEL, {
    multipart: { body, contentType },
  });
}

export async function generateImageAsset(env: Bindings, tenant: Tenant, source: string, style: ImageStyle) {
  const visualBrief = await createVisualBrief(env, source, tenant.id);
  let prompt = buildImagePrompt(visualBrief.brief, style);
  let grokBrief = visualBrief.brief;
  const safePrompt = () => {
    const safeBrief = visualBrief.brief.replace(/crash|gore|violence|dead|killed|blood/gi, "incident").slice(0, 800);
    grokBrief = safeBrief || "editorial illustration of news topic, calm professional scene";
    return buildImagePrompt(grokBrief, style);
  };
  let bytes: Uint8Array | null = null;
  let generatedBy: string = AI_IMAGE_MODEL;
  // Wiro Grok Imagine first when configured; Workers AI Flux is the
  // automatic fallback on any Wiro failure (or when no key is set).
  const wiroCredentials = wiroCredentialsOf(env);
  if (wiroCredentials) {
    for (let attempt = 0; attempt < 2 && !bytes; attempt++) {
      try {
        const generated = await generateGrokImage(wiroCredentials, buildGrokImagePrompt(grokBrief, style));
        bytes = generated.bytes;
        generatedBy = GROK_IMAGINE_MODEL_SLUG;
      } catch (e: any) {
        const msg = String(e?.message || e);
        if (attempt === 0 && /3030|flagged|content policy|moderation|rejected|safety/i.test(msg)) {
          prompt = safePrompt();
          continue;
        }
        console.warn(JSON.stringify({ message: "Wiro Grok Imagine generation failed; falling back to Workers AI Flux", error: msg, tenantId: tenant.id }));
        break;
      }
    }
  }
  if (!bytes) {
    let generated: any;
    try {
      generated = await runFlux2Klein(env.AI, prompt);
    } catch (e: any) {
      const msg = String(e?.message || e);
      if (/3030|flagged|content policy/i.test(msg)) {
        prompt = safePrompt();
        generated = await runFlux2Klein(env.AI, prompt);
      } else throw e;
    }
    if (!generated.image) throw new Error("The model returned no image.");
    bytes = Uint8Array.from(atob(generated.image), (char) => char.charCodeAt(0));
    generatedBy = AI_IMAGE_MODEL;
  }
  const isPng = bytes.length >= 4 && bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71;
  const extension = isPng ? "png" : "jpg";
  const key = `${tenant.id}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-ai.${extension}`;
  await env.MEDIA.put(key, bytes, {
    httpMetadata: { contentType: isPng ? "image/png" : "image/jpeg", cacheControl: "public, max-age=31536000, immutable" },
    customMetadata: { originalName: `AI generated image.${extension}`, generatedBy },
  });
  const url = `/media/${key}`;
  return { key, url, markdown: `![Generated image](${url})`, generated: true, briefFallback: visualBrief.fallback };
}

async function writeImageJob(env: Bindings, jobKey: string, job: ImageJobManifest): Promise<void> {
  await env.MEDIA.put(jobKey, JSON.stringify(job), {
    httpMetadata: { contentType: "application/json", cacheControl: "private, max-age=30" },
    customMetadata: { job: "image" },
  });
}

async function readImageJob(env: Bindings, jobKey: string): Promise<ImageJobManifest> {
  const object = await env.MEDIA.get(jobKey);
  if (!object) throw new Error("Image job not found.");
  return JSON.parse(await object.text()) as ImageJobManifest;
}

// Fatal-error telemetry for the autopilot media pipeline. Analytics Engine is
// the durable log (worker logs scroll away); every write here is best-effort
// and never throws, so telemetry can never break a run.
export function trackAutopilotEvent(env: Bindings, tenantId: number | string, kind: string, detail: string): void {
  try {
    env.AUTOPILOT_EVENTS?.writeDataPoint({
      indexes: [String(tenantId)],
      blobs: [String(tenantId), kind, String(detail ?? "").slice(0, 80)],
      doubles: [1],
    });
  } catch (e) {
    console.error(JSON.stringify({ message: "autopilot event tracking failed", tenantId: String(tenantId), kind, error: e instanceof Error ? e.message : String(e) }));
  }
}

// Runs-table mirror of the image job outcome. On failure it logs loudly and
// records a telemetry point instead of swallowing, so a stale "queued" label
// is always explainable afterwards.
export async function setAutopilotImageStatus(env: Bindings, tenantId: number, postId: number, status: "ready" | "failed", error: string | null): Promise<void> {
  try {
    await env.DB.prepare(
      "UPDATE autopilot_runs SET image_status = ?, image_error = ? WHERE tenant_id = ? AND post_id = ?"
    ).bind(status, error, tenantId, postId).run();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(JSON.stringify({ message: "autopilot image status write failed", tenantId, postId, status, error: msg }));
    trackAutopilotEvent(env, tenantId, "image-status-write-failed", `${status}: ${msg}`);
  }
}

// Sanity check for autopilot drafts. A degenerate generation loop repeats one
// phrase dozens of times ("edible cookies made from" x60 was published
// verbatim); returns the offending phrase so the caller can discard the draft
// and retry instead of publishing it.
const AUTOPILOT_REPEAT_PHRASE_WORDS = 5;
const AUTOPILOT_MAX_PHRASE_REPEATS = 5;

export function findRepeatedPhrase(text: string, phraseWords = AUTOPILOT_REPEAT_PHRASE_WORDS, maxRepeats = AUTOPILOT_MAX_PHRASE_REPEATS): string | null {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length < phraseWords * 2) return null;
  const counts = new Map<string, number>();
  for (let i = 0; i + phraseWords <= words.length; i++) {
    const phrase = words.slice(i, i + phraseWords).join(" ");
    const n = (counts.get(phrase) || 0) + 1;
    if (n > maxRepeats) return phrase;
    counts.set(phrase, n);
  }
  return null;
}

export async function processImageJob(env: Bindings, jobKey: string): Promise<void> {
  const job = await readImageJob(env, jobKey);
  if (job.status === "complete") return;
  const tenant = await tenantById(env, job.tenantId);
  if (!tenant) throw new Error("Image job blog no longer exists.");
  job.status = "generating";
  await writeImageJob(env, jobKey, job);
  try {
    const result = await generateImageAsset(env, tenant, job.source, job.style);
    job.status = "complete";
    job.key = result.key;
    job.url = result.url;
    job.markdown = result.markdown;
    job.briefFallback = result.briefFallback;
    if (job.postId != null) {
      const pdb = tenantDb(env, tenant);
      const post = await pdb.prepare("SELECT slug FROM posts WHERE id = ? AND tenant_id = ?")
        .bind(job.postId, tenant.id).first<{ slug: string }>();
      if (post) {
        await pdb.prepare("UPDATE posts SET featured_image_key = ?, updated_at = ? WHERE id = ? AND tenant_id = ?")
          .bind(job.key, Math.floor(Date.now() / 1000), job.postId, tenant.id).run();
        await purgeTenant(env, tenant, ["/", "/" + post.slug]);
      }
      if (job.postId != null) {
        await setAutopilotImageStatus(env, job.tenantId, job.postId, "ready", null);
      }
    }
    await writeImageJob(env, jobKey, job);
  } catch (error) {
    job.status = "failed";
    job.error = error instanceof Error ? error.message : String(error);
    await writeImageJob(env, jobKey, job);
    trackAutopilotEvent(env, job.tenantId, "image-failed", job.error || "");
    if (job.postId != null) {
      await setAutopilotImageStatus(env, job.tenantId, job.postId, "failed", String(job.error || "").slice(0, 300));
    }
    if (/3030|flagged|content policy/i.test(job.error)) {
      if (job.creditAccountId && job.creditPeriod && job.creditCost) {
        await refundAiCredits(env as any, job.creditAccountId, job.creditPeriod, job.creditCost).catch(()=>{});
        job.creditsRefunded = true;
        await writeImageJob(env, jobKey, job).catch(()=>{});
      }
      return;
    }
    throw error;
  }
}

// Granite privately turns the selected content into a visual brief, then
// FLUX.1 Schnell generates and stores the image. The intermediate brief stays an
// implementation detail so the author gets a one-click workflow.
app.post("/admin/b/:blogId/media/generate", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if ("suspended" in ctx) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const requestOrigin = c.req.header("origin");
  // This endpoint spends Workers AI credits. Require a browser same-origin
  // request in addition to the session and blog capability checks, so a
  // cross-site form cannot trigger generation using a user's cookie.
  const requestUrl = new URL(c.req.url);
  const requestUrlOrigin = requestUrl.origin;
  const localRequest = c.env.DEV_TENANT || requestUrl.hostname === "localhost" || requestUrl.hostname === "127.0.0.1";
  const allowedOrigins = new Set(localRequest ? [requestUrlOrigin] : [adminOriginOf(c)]);
  if (!requestOrigin || !allowedOrigins.has(requestOrigin))
    return c.json({ error: "same-origin request required" }, 403);
  if (!(await tenantHasPaidPlan(c.env, ctx.tenant.id))) return c.json({ error: "AI image generation is available on a paid plan." }, 402);
  if (!can(ctx.role, "media.upload")) return c.json({ error: "forbidden" }, 403);
  if (oversizedAiRequest(c.req.raw)) return c.json({ error: "request too large" }, 413);

  let input: AiBriefRequest & { style?: unknown };
  try {
    input = await c.req.json<AiBriefRequest & { style?: unknown }>();
  } catch {
    return c.json({ error: "invalid JSON" }, 400);
  }
  const userPrompt = String(input.prompt ?? "").trim();
  const mode: ImageContextMode = userPrompt ? "prompt" : "post";
  if (userPrompt.length > 1200)
    return c.json({ error: "The creative direction must be 1,200 characters or fewer." }, 400);
  const style: ImageStyle = IMAGE_STYLES.has(input.style as ImageStyle)
    ? input.style as ImageStyle
    : "auto";

  const source = buildSourceContext({
    prompt: userPrompt,
    mode,
    blogTitle: ctx.tenant.title,
    blogDescription: ctx.tenant.description,
    postTitle: String(input.postTitle ?? "").slice(0, 500),
    postBody: String(input.postBody ?? "").slice(0, 20_000),
    metaDescription: String((input as any).metaDescription ?? (input as any).postMetaDescription ?? "").slice(0, 155),
  });
  let creditReservation: { accountId: number; period: string };
  try { creditReservation = await reserveAiCredits(c.env, ctx.tenant.id, AI_IMAGE_CREDITS); }
  catch (error) { return c.json({ error: error instanceof Error ? error.message : "AI credits unavailable" }, 402); }
  try {
    const result = await generateImageAsset(c.env, ctx.tenant, source, style);
    queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "ai_image_generated", result.key);
    return c.json(result);
  } catch (error) {
    await refundAiCredits(c.env, creditReservation.accountId, creditReservation.period, AI_IMAGE_CREDITS);
    console.error(JSON.stringify({
      message: "AI image generation failed",
      error: error instanceof Error ? error.message : String(error),
      tenantId: ctx.tenant.id,
    }));
    return c.json({ error: "Image generation failed. Please try again in a moment." }, 502);
  }
});

app.delete("/admin/b/:blogId/media/:file", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if ("suspended" in ctx) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  if (!can(ctx.role, "media.delete")) return c.json({ error: "forbidden" }, 403);

  const file = c.req.param("file");
  if (!validLibraryFile(file))
    return c.json({ error: "invalid media key" }, 400);
  const key = mediaKey(ctx.tenant.id, file);
  const url = mediaUrl(key);
  if (!(await c.env.MEDIA.head(key))) return c.json({ error: "image not found" }, 404);

  if (ctx.tenant.avatar_key === key)
    return c.json({ error: "This image is the blog profile photo and cannot be deleted here." }, 409);
  const usedBy = await findMediaUse(tenantDb(c.env, ctx.tenant), ctx.tenant.id, url);
  if (usedBy)
    return c.json({ error: `This image is used by “${usedBy.title}”. Remove it from the post before deleting it.`, postId: usedBy.id }, 409);

  await c.env.MEDIA.delete(key);
  queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "media_deleted", file);
  await Promise.all([
    purgeTenant(c.env, ctx.tenant, [url]),
    caches.default.delete(new Request(new URL(url, c.req.url), { method: "GET" })),
  ]);
  return c.json({ ok: true });
});

// --- Blog settings (title, tagline, profile photo) -------------------------

app.get("/admin/b/:blogId/settings", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner" }));
});

app.post("/admin/b/:blogId/settings", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;

  const origin = c.req.header("Origin");
  try {
    if (!origin || new URL(origin).origin !== new URL(c.req.url).origin) return c.text("Cross-origin requests are not allowed.", 403);
  } catch { return c.text("Cross-origin requests are not allowed.", 403); }

  const form = await c.req.formData();
  const slug = String(form.get("slug") ?? "").trim().toLowerCase();
  const title = String(form.get("title") ?? "").trim();
  const description = String(form.get("description") ?? "").trim();
  const browserPushEnabled = form.get("browser_push_enabled") === "1" ? 1 : 0;
  const commentsEnabled = form.get("comments_enabled") === "1" ? 1 : 0;
  const favoritesEnabledAdmin = form.get("favorites_enabled") === "1" ? 1 : 0;
  const googleVerificationParsed = normalizeGoogleSiteVerification(form.get("google_site_verification"));
  if (googleVerificationParsed.error)
    return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: googleVerificationParsed.error }), 400);
  const googleSiteVerificationAdmin = googleVerificationParsed.token;
  const footerName = String(form.get("footer_name") ?? "").trim().slice(0, 160);
  const accentColor = String(form.get("accent_color") ?? "").trim();
  const theme = normalizeBlogTheme(form.get("theme"));
  const paidPlan = accountHasPaidPlan(ctx.account);
  let customCss = String((ctx.tenant as any).custom_css ?? "");
  if (paidPlan) {
    const parsedCustomCss = normalizeCustomCss(form.get("custom_css"));
    if (parsedCustomCss.error)
      return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: parsedCustomCss.error }), 400);
    customCss = parsedCustomCss.css;
  }
  // Free plan: the field isn't offered, so anything submitted is ignored and
  // whatever is stored (e.g. from a lapsed Pro spell) is left untouched.
  // Promo popup is Pro-only: free plans keep whatever is stored and anything
  // submitted is ignored (same shape as custom_css above).
  let promoEnabled = Number((ctx.tenant as any).promo_enabled ?? 0) ? 1 : 0;
  let promoPlacement = normalizePromoPlacement((ctx.tenant as any).promo_placement);
  let promoImage = String((ctx.tenant as any).promo_image ?? "");
  let promoBody = String((ctx.tenant as any).promo_body_md ?? "");
  let promoCtaText = String((ctx.tenant as any).promo_cta_text ?? "");
  let promoCtaUrl = String((ctx.tenant as any).promo_cta_url ?? "");
  if (paidPlan) {
    promoEnabled = form.get("promo_enabled") === "1" ? 1 : 0;
    const promoPlacementRaw = String(form.get("promo_placement") ?? "").trim().toLowerCase();
    if (promoPlacementRaw !== "" && promoPlacementRaw !== "home" && promoPlacementRaw !== "all")
      return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: "Promo placement must be 'home' or 'all'." }), 400);
    promoPlacement = normalizePromoPlacement(form.get("promo_placement"));
    const promoImageParsed = normalizePromoImage(form.get("promo_image"));
    if (promoImageParsed.error)
      return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: promoImageParsed.error }), 400);
    promoImage = promoImageParsed.image;
    if (promoImage && !/^https:\/\//i.test(promoImage)) {
      let key = promoImage.startsWith("/media/") ? promoImage.slice("/media/".length) : promoImage;
      if (!key.includes("/")) key = `${ctx.tenant.id}/${key}`;
      const fail = (message: string) =>
        c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: message }), 400);
      if (!key.startsWith(`${ctx.tenant.id}/`)) return fail("Promo image must belong to this blog.");
      const head = await c.env.MEDIA.head(key);
      if (!head) return fail("Promo image not found in media.");
      const ct = head.httpMetadata?.contentType || "";
      if (ct && !ct.startsWith("image/")) return fail("Promo image must be an image.");
      promoImage = key;
    }
    const promoBodyParsed = normalizePromoBody(form.get("promo_body_md"));
    if (promoBodyParsed.error)
      return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: promoBodyParsed.error }), 400);
    promoBody = promoBodyParsed.body;
    const promoCtaTextParsed = normalizePromoCtaText(form.get("promo_cta_text"));
    if (promoCtaTextParsed.error)
      return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: promoCtaTextParsed.error }), 400);
    promoCtaText = promoCtaTextParsed.text;
    const promoCtaUrlRaw = String(form.get("promo_cta_url") ?? "").trim();
    promoCtaUrl = "";
    if (promoCtaUrlRaw) {
      const promoCtaUrlParsed = normalizeHeaderLink(promoCtaUrlRaw);
      if (promoCtaUrlParsed.error)
        return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: promoCtaUrlParsed.error }), 400);
      promoCtaUrl = promoCtaUrlParsed.url;
    }
  }
  const headerLinkRaw = String(form.get("header_link_url") ?? "/").trim();
  const headerLinkParsed = normalizeHeaderLink(headerLinkRaw);
  if (headerLinkParsed.error)
    return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: headerLinkParsed.error }), 400);
  const headerLinkUrl = headerLinkParsed.url;
  const normalizedTopics = normalizeTopics(String(form.get("topics") ?? ""));
  const socialLinks: Record<string, string> = {};
  for (const key of ["x", "facebook", "instagram", "linkedin", "youtube", "tiktok", "bluesky", "mastodon", "bitchute", "telegram"]) {
    const value = String(form.get(`social_${key}`) ?? "").trim();
    if (!value) continue;
    if (value.length > 500) return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: `${key} social link must be 500 characters or fewer.` }), 400);
    try {
      const url = new URL(value);
      if (url.protocol !== "https:") throw new Error("https required");
      socialLinks[key] = url.toString();
    } catch {
      return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: `${key} social link must be a valid HTTPS URL.` }), 400);
    }
  }
  const slugError = validateSlug(slug);
  if (slugError)
    return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: slugError }), 400);
  if (slug !== ctx.tenant.slug) {
    const taken = await c.env.DB.prepare("SELECT 1 FROM tenants WHERE slug = ? UNION SELECT 1 FROM tenant_slug_aliases WHERE old_slug = ?")
      .bind(slug, slug).first();
    if (taken) return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: "That blog address is already in use." }), 409);
  }
  if (!title)
    return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: "A blog title is required." }), 400);
  if (normalizedTopics.error)
    return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: normalizedTopics.error }), 400);
  if (!/^#[0-9a-f]{6}$/i.test(accentColor))
    return c.html(settingsPage(ctx.account, ctx.tenant, { isOwner: ctx.role === "owner", error: "Brand colour must be a six-digit hex value, such as #1a8917." }), 400);

  const now = Math.floor(Date.now() / 1000);
  if (slug !== ctx.tenant.slug) {
    await c.env.DB.prepare("INSERT INTO tenant_slug_aliases (old_slug, tenant_id, created_at) VALUES (?, ?, ?)")
      .bind(ctx.tenant.slug, ctx.tenant.id, now).run();
  }
  await ensureTenantHeaderLinkColumn(c.env);
  await c.env.DB.prepare("UPDATE tenants SET slug = ?, title = ?, description = ?, footer_name = ?, accent_color = ?, topics_json = ?, social_links_json = ?, browser_push_enabled = ?, favorites_enabled = ?, google_site_verification = ?, comments_enabled = ?, header_link_url = ?, theme = ?, custom_css = ?, promo_enabled = ?, promo_placement = ?, promo_image = ?, promo_body_md = ?, promo_cta_text = ?, promo_cta_url = ? WHERE id = ?")
    .bind(slug, title, description, footerName, accentColor.toLowerCase(), JSON.stringify(normalizedTopics.topics), JSON.stringify(socialLinks), browserPushEnabled, favoritesEnabledAdmin, googleSiteVerificationAdmin, commentsEnabled, headerLinkUrl, theme, customCss, promoEnabled, promoPlacement, promoImage, promoBody, promoCtaText, promoCtaUrl, ctx.tenant.id)
    .run();
  queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "blog_settings_updated", "settings");

  c.executionCtx.waitUntil(purgeTenantEverywhere(c.env, ctx.tenant).catch(() => {}));
  const updated = { ...ctx.tenant, slug, title, description, footer_name: footerName, accent_color: accentColor.toLowerCase(), topics_json: JSON.stringify(normalizedTopics.topics), social_links_json: JSON.stringify(socialLinks), browser_push_enabled: browserPushEnabled, favorites_enabled: favoritesEnabledAdmin, google_site_verification: googleSiteVerificationAdmin, comments_enabled: commentsEnabled, header_link_url: headerLinkUrl, theme, custom_css: customCss, promo_enabled: promoEnabled, promo_placement: promoPlacement, promo_image: promoImage, promo_body_md: promoBody, promo_cta_text: promoCtaText, promo_cta_url: promoCtaUrl };
  return c.html(settingsPage(ctx.account, updated, { isOwner: ctx.role === "owner", notice: "Saved." }));
});

// Blog comment moderation (slice 4): owners and editors via comments.moderate.
app.get("/admin/b/:blogId/comments", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "comments.moderate");
  if (denied) return denied;
  if (!ctx.tenant.comments_enabled) return c.text("Comments are not available.", 404);
  const postFilter = Number(c.req.query("post") ?? "");
  const filtered = Number.isSafeInteger(postFilter) && postFilter > 0;
  const raw = String(c.req.query("page") || "1");
  const parsed = Number(raw);
  const page = Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 10_000_000 ? parsed : 1;
  const limit = 50;
  const offset = (page - 1) * limit;
  const db = tenantDb(c.env, ctx.tenant);
  // Unverified drafts are not published; nothing to moderate until the click.
  const where = filtered
    ? "WHERE c.tenant_id = ? AND c.post_id = ? AND c.status != 'unverified'"
    : "WHERE c.tenant_id = ? AND c.status != 'unverified'";
  const [paged, counted] = await Promise.all([
    db.prepare(
      `SELECT c.id, c.post_id, c.author_name, c.body, c.status, c.created_at, p.slug AS post_slug, p.title AS post_title
       FROM comments c JOIN posts p ON p.id = c.post_id AND p.tenant_id = c.tenant_id
       ${where} ORDER BY c.id DESC LIMIT ? OFFSET ?`
    ).bind(...(filtered ? [ctx.tenant.id, postFilter, limit + 1, offset] : [ctx.tenant.id, limit + 1, offset])).all<any>(),
    db.prepare(
      `SELECT COUNT(*) as count FROM comments c ${where}`
    ).bind(...(filtered ? [ctx.tenant.id, postFilter] : [ctx.tenant.id])).first<{ count: number }>(),
  ]);
  const { results: postRows } = await db.prepare(
    "SELECT id, title FROM posts WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100"
  ).bind(ctx.tenant.id).all<{ id: number; title: string }>();
  const hasMore = paged.results.length > limit;
  const items = (hasMore ? paged.results.slice(0, limit) : paged.results) as any;
  const total = Number(counted?.count ?? items.length);
  return c.html(commentsPage(ctx.account, ctx.tenant, items, {
    postFilter: filtered ? postFilter : undefined,
    posts: postRows,
    page, hasMore, total,
  }));
});

async function moderateComment(c: any, status: "removed" | "approved"): Promise<Response> {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "comments.moderate");
  if (denied) return denied;
  if (!ctx.tenant.comments_enabled) return c.text("Comments are not available.", 404);
  const origin = c.req.header("Origin");
  try {
    if (!origin || new URL(origin).origin !== new URL(c.req.url).origin) return c.text("Cross-origin requests are not allowed.", 403);
  } catch { return c.text("Cross-origin requests are not allowed.", 403); }
  const id = Number(c.req.param("commentId"));
  if (!Number.isSafeInteger(id) || id <= 0) return c.text("Invalid comment.", 400);
  const db = tenantDb(c.env, ctx.tenant);
  const row = await db.prepare("SELECT id, post_id, parent_id, author_name, body, created_at, avatar_hue, avatar_key, website, likes, dislikes, status FROM comments WHERE tenant_id = ? AND id = ?").bind(ctx.tenant.id, id).first<any>();
  if (!row || row.status === "unverified") return c.redirect(`/admin/b/${ctx.tenant.public_id}/comments`, 303);
  const now = Math.floor(Date.now() / 1000);
  await db.prepare("UPDATE comments SET status = ?, decided_at = ? WHERE tenant_id = ? AND id = ?").bind(status, now, ctx.tenant.id, id).run();
  queueBlogAudit(c, ctx.tenant.id, ctx.account.id, status === "removed" ? "comment_removed" : "comment_restored", "comments");
  const post = await db.prepare("SELECT slug FROM posts WHERE tenant_id = ? AND id = ?").bind(ctx.tenant.id, row.post_id).first<{ slug: string }>();
  if (post) c.executionCtx.waitUntil(purge(c, [`/${post.slug}`]).catch(() => {}));
  c.executionCtx.waitUntil(broadcastCommentEvent(c.env, ctx.tenant, row.post_id, status === "removed"
    ? { type: "comment-removed", id: row.id }
    : {
      type: "comment-approved",
      comment: { id: row.id, parent_id: row.parent_id, author_name: row.author_name, body: row.body, created_at: row.created_at, avatar_hue: row.avatar_hue ?? null, avatar_key: row.avatar_key ?? null, website: row.website ?? null, likes: row.likes ?? 0, dislikes: row.dislikes ?? 0 },
    }).catch(() => false));
  return c.redirect(`/admin/b/${ctx.tenant.public_id}/comments`, 303);
}

app.post("/admin/b/:blogId/comments/:commentId/remove", (c) => moderateComment(c, "removed"));
app.post("/admin/b/:blogId/comments/:commentId/restore", (c) => moderateComment(c, "approved"));

// Blog deletion (owner only, soft delete). Two confirmations: opening this
// page from Settings, then checking the box and typing the exact blog title.
app.get("/admin/b/:blogId/delete", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  if (ctx.role !== "owner") return c.text("Only the blog owner can delete it.", 403);
  return c.html(blogDeletePage(ctx.account, ctx.tenant));
});

app.post("/admin/b/:blogId/delete", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  if (ctx.role !== "owner") return c.text("Only the blog owner can delete it.", 403);

  const origin = c.req.header("Origin");
  try {
    if (!origin || new URL(origin).origin !== new URL(c.req.url).origin) return c.text("Cross-origin requests are not allowed.", 403);
  } catch { return c.text("Cross-origin requests are not allowed.", 403); }

  const form = await c.req.formData();
  if (form.get("understand") !== "1")
    return c.html(blogDeletePage(ctx.account, ctx.tenant, { error: "Check the box to confirm you understand." }), 400);
  if (String(form.get("confirm") ?? "").trim() !== ctx.tenant.title)
    return c.html(blogDeletePage(ctx.account, ctx.tenant, { error: "The typed title does not match. Nothing was deleted." }), 400);

  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare("UPDATE tenants SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL")
    .bind(now, ctx.tenant.id).run();
  queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "blog_deleted", ctx.tenant.slug);
  c.executionCtx.waitUntil((async () => {
    await purgeTenantEverywhere(c.env, ctx.tenant).catch(() => {});
    await purgeMasterSitemap(c.env).catch(() => {});
  })());
  return c.redirect("/admin?list=1");
});

app.post("/admin/b/:blogId/push-campaigns/:campaignId/replay", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  if (!ctx.tenant.browser_push_enabled || !pushConfigured(c.env) || !c.env.PUSH_QUEUE) return c.json({ error: "Browser push is not enabled or configured." }, 409);
  const origin = c.req.header("Origin");
  try {
    if (!origin || new URL(origin).origin !== new URL(c.req.url).origin) return c.json({ error: "Cross-origin requests are not allowed." }, 403);
  } catch { return c.json({ error: "Cross-origin requests are not allowed." }, 403); }
  const campaign = await c.env.DB.prepare("SELECT campaign_id, tenant_id, post_slug, post_title, post_excerpt FROM push_campaigns WHERE campaign_id = ? AND tenant_id = ?")
    .bind(c.req.param("campaignId"), ctx.tenant.id).first<{ campaign_id: string; tenant_id: number; post_slug: string; post_title: string; post_excerpt: string }>();
  if (!campaign) return c.json({ error: "Campaign not found." }, 404);
  const replayed = await c.env.DB.prepare("UPDATE push_campaigns SET status = 'pending', completed_at = NULL WHERE campaign_id = ? AND tenant_id = ? AND status IN ('failed', 'retry-exhausted')")
    .bind(campaign.campaign_id, ctx.tenant.id).run();
  if (!replayed.meta.changes) return c.json({ ok: true, queued: false });
  await c.env.DB.prepare("UPDATE push_deliveries SET status = 'pending', claimed_at = NULL WHERE campaign_id = ? AND status != 'sent' AND EXISTS (SELECT 1 FROM push_campaigns WHERE campaign_id = ? AND tenant_id = ?)")
    .bind(campaign.campaign_id, campaign.campaign_id, ctx.tenant.id).run();
  try {
    await c.env.PUSH_QUEUE.send({ kind: "push-fanout", campaignId: campaign.campaign_id, tenantId: ctx.tenant.id, postSlug: campaign.post_slug, postTitle: campaign.post_title, postExcerpt: campaign.post_excerpt, afterId: 0 } satisfies PushFanoutMessage);
  } catch (error) {
    await c.env.DB.prepare("UPDATE push_campaigns SET status = 'failed', completed_at = NULL WHERE campaign_id = ? AND tenant_id = ? AND status = 'pending'")
      .bind(campaign.campaign_id, ctx.tenant.id).run();
    throw error;
  }
  queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "push_campaign_replayed", campaign.campaign_id);
  return c.json({ ok: true });
});

// Avatar upload → R2; stores the key on the blog. Client pre-shrinks it.
app.post("/admin/b/:blogId/avatar", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if ("suspended" in ctx) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  if (!can(ctx.role, "settings.manage")) return c.json({ error: "forbidden" }, 403);

  const form = await c.req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return c.json({ error: "no file" }, 400);
  if (!ALLOWED_IMAGE.has(file.type) || (await detectedImageType(file)) !== file.type)
    return c.json({ error: "unsupported image type" }, 400);
  if (file.size > MAX_UPLOAD) return c.json({ error: "image too large" }, 413);

  const rand = crypto.randomUUID().slice(0, 8);
  const key = `${ctx.tenant.id}/avatar-${rand}.${EXT[file.type]}`;
  await c.env.MEDIA.put(key, await file.arrayBuffer(), {
    httpMetadata: {
      contentType: file.type,
      cacheControl: "public, max-age=31536000, immutable",
    },
  });

  // Delete the previous avatar object, if any, then point the blog at the new one.
  if (ctx.tenant.avatar_key)
    c.executionCtx.waitUntil(c.env.MEDIA.delete(ctx.tenant.avatar_key));
  await c.env.DB.prepare("UPDATE tenants SET avatar_key = ? WHERE id = ?")
    .bind(key, ctx.tenant.id)
    .run();

  c.executionCtx.waitUntil(purgeTenantEverywhere(c.env, ctx.tenant).catch(() => {}));
  return c.json({ url: `/media/${key}` });
});

app.post("/admin/b/:blogId/avatar/remove", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if ("suspended" in ctx) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  if (!can(ctx.role, "settings.manage")) return c.json({ error: "forbidden" }, 403);
  if (ctx.tenant.avatar_key) {
    c.executionCtx.waitUntil(c.env.MEDIA.delete(ctx.tenant.avatar_key));
    await c.env.DB.prepare("UPDATE tenants SET avatar_key = NULL WHERE id = ?")
      .bind(ctx.tenant.id)
      .run();
    c.executionCtx.waitUntil(purgeTenantEverywhere(c.env, ctx.tenant).catch(() => {}));
  }
  return c.json({ ok: true });
});

const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function isPngBytes(bytes: Uint8Array): boolean {
  return bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((value, index) => bytes[index] === value);
}
function isIcoBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 6 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1 && bytes[3] === 0 && bytes[4] !== 0 && bytes[5] !== 0;
}
function makeIco(pngs: Array<{ size: number; bytes: Uint8Array }>): Uint8Array {
  const headerSize = 6, entrySize = 16;
  const dataOffset = headerSize + entrySize * pngs.length;
  const total = dataOffset + pngs.reduce((sum, item) => sum + item.bytes.byteLength, 0);
  const output = new Uint8Array(total);
  const view = new DataView(output.buffer);
  view.setUint16(0, 0, true); view.setUint16(2, 1, true); view.setUint16(4, pngs.length, true);
  let offset = dataOffset;
  pngs.forEach((item, index) => {
    const entry = headerSize + index * entrySize;
    output[entry] = item.size >= 256 ? 0 : item.size;
    output[entry + 1] = item.size >= 256 ? 0 : item.size;
    view.setUint16(entry + 4, 1, true); view.setUint16(entry + 6, 32, true);
    view.setUint32(entry + 8, item.bytes.byteLength, true);
    view.setUint32(entry + 12, offset, true);
    output.set(item.bytes, offset); offset += item.bytes.byteLength;
  });
  return output;
}
app.post("/admin/b/:blogId/favicon", async (c) => {
  let stage = "checking access";
  let storedKey: string | null = null;
  try {
    const ctx = await blogContext(c);
    if ("redirect" in ctx) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if ("suspended" in ctx) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
    if (!(await tenantHasPaidPlan(c.env, ctx.tenant.id)) ) return c.json({ error: "Custom favicons are available on a paid plan." }, 402);
    if (!can(ctx.role, "settings.manage")) return c.json({ error: "forbidden" }, 403);
    stage = "reading the uploaded file";
    const form = await c.req.formData();
    const sizes = [16, 32, 48, 256] as const;
    const variantFiles = sizes.map((size) => form.get(`icon${size}`));
    let bytes: Uint8Array;
    let originalName = String(form.get("original_name") || "favicon").slice(0, 200);
    if (variantFiles.every((value): value is File => value instanceof File)) {
      const variants = [];
      for (let index = 0; index < sizes.length; index++) {
        const file = variantFiles[index];
        if (file.size > 1024 * 1024) return c.json({ error: "Favicon is too large (maximum 1 MB)." }, 413);
        const png = new Uint8Array(await file.arrayBuffer());
        if (!isPngBytes(png)) return c.json({ error: "The uploaded file is not a valid PNG or ICO." }, 400);
        variants.push({ size: sizes[index], bytes: png });
      }
      bytes = makeIco(variants);
    } else {
      const file = form.get("file");
      if (!(file instanceof File)) return c.json({ error: "No favicon file was received." }, 400);
      if (file.size > 1024 * 1024) return c.json({ error: "Favicon is too large (maximum 1 MB)." }, 413);
      originalName = file.name.slice(0, 200);
      const uploaded = new Uint8Array(await file.arrayBuffer());
      const isPng = isPngBytes(uploaded);
      const isIco = isIcoBytes(uploaded);
      const contentType = isPng ? "image/png" : "image/x-icon";
      if (!isPng && !isIco) return c.json({ error: "The uploaded file is not a valid PNG or ICO." }, 400);
      bytes = isPng ? makeIco([{ size: 256, bytes: uploaded }]) : uploaded;
    }
    const key = `${ctx.tenant.id}/favicon-${crypto.randomUUID().slice(0, 8)}.ico`;
    storedKey = key;
    stage = "saving the favicon to media storage";
    await c.env.MEDIA.put(key, bytes, { httpMetadata: { contentType: "image/x-icon", cacheControl: "public, max-age=3600" }, customMetadata: { originalName } });
    if (ctx.tenant.favicon_key) c.executionCtx.waitUntil(c.env.MEDIA.delete(ctx.tenant.favicon_key));
    stage = "updating blog settings";
    await c.env.DB.prepare("UPDATE tenants SET favicon_key = ? WHERE id = ?").bind(key, ctx.tenant.id).run();
    queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "favicon_updated", key);
    c.executionCtx.waitUntil(purgeTenantEverywhere(c.env, ctx.tenant).catch(() => {}));
    return c.json({ ok: true, format: "ico", sizes: [16, 32, 48, 256] });
  } catch (error) {
    if (storedKey) c.executionCtx.waitUntil(c.env.MEDIA.delete(storedKey));
    console.error("favicon upload failed", { stage, error: error instanceof Error ? error.message : String(error) });
    return c.json({ error: `Favicon upload failed while ${stage}.` }, 500);
  }
});

// Marketing images live in R2 rather than the Worker bundle. Keep this
// allowlist deliberately small: marketing files are public and immutable, but
// arbitrary R2 keys must never become publicly readable through this route.
const MARKETING_IMAGES = new Set([
  "writing.webp", "ceramics.webp", "night-train.webp", "travel-notebook.webp", "blogger.webp", "landing-hero.webp",
]);
app.get("/marketing-ai/:file", async (c) => {
  const file = c.req.param("file");
  if (!MARKETING_IMAGES.has(file)) return c.notFound();
  const cache = caches.default;
  const cacheKey = new Request(c.req.url, { method: "GET" });
  const hit = await cache.match(cacheKey);
  if (hit) return hit;
  const object = await c.env.MEDIA.get(`marketing/${file}`);
  if (!object) return c.notFound();
  const response = new Response(object.body, { headers: {
    "content-type": object.httpMetadata?.contentType || "image/webp",
    "cache-control": "public, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
    etag: object.httpEtag,
  } });
  c.executionCtx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
});

// The marketing voice sample uses the same TTS model, retry policy, and
// audio conversion as customer narration. Cache the fixed phrase
// so repeated visitors do not trigger a new AI request at every edge.
app.get("/marketing-audio", async (c) => {
  const cacheKey = new Request(`https://${c.env.ROOT_DOMAIN}/marketing-audio`, { method: "GET" });
  const cached = await caches.default.match(cacheKey);
  if (cached) return cached;
  const assetKey = "marketing/ai-voice.wav";
  const stored = await c.env.MEDIA.get(assetKey);
  if (stored) {
    const response = new Response(stored.body, { headers: {
      "content-type": "audio/wav", "cache-control": "public, max-age=86400, s-maxage=86400, immutable", "x-content-type-options": "nosniff",
    } });
    c.executionCtx.waitUntil(caches.default.put(cacheKey, response.clone()));
    return response;
  }
  const now = Math.floor(Date.now() / 1000);
  const lock = await c.env.DB.prepare("INSERT OR IGNORE INTO marketing_audio_state (asset_key, generating_at) VALUES (?, ?)").bind(assetKey, now).run();
  if (!lock.meta.changes) {
    const current = await c.env.DB.prepare("SELECT generating_at FROM marketing_audio_state WHERE asset_key = ?").bind(assetKey).first<{ generating_at: number }>();
    if (current && now - current.generating_at < 300) return c.json({ error: "The voice sample is being prepared. Please try again shortly." }, 503);
    const reclaimed = await c.env.DB.prepare("UPDATE marketing_audio_state SET generating_at = ? WHERE asset_key = ? AND generating_at = ?").bind(now, assetKey, current?.generating_at || 0).run();
    if (!reclaimed.meta.changes) return c.json({ error: "The voice sample is being prepared. Please try again shortly." }, 503);
  }
  try {
    const speed = selectTtsSpeed(await readTtsSpeedSetting(c.env.DB));
    const bytes = await generateSpeechWithRecovery(c.env.AI, "Welcome to blognice. A nicer way to blog.", 0, TTS_MODEL, null, speed);
    await c.env.MEDIA.put(assetKey, bytes, { httpMetadata: { contentType: "audio/wav", cacheControl: "public, max-age=31536000, immutable" } });
    await c.env.DB.prepare("DELETE FROM marketing_audio_state WHERE asset_key = ?").bind(assetKey).run();
    const response = new Response(bytes, {
      headers: {
        "content-type": "audio/wav",
        "cache-control": "public, max-age=86400, s-maxage=86400, immutable",
        "x-content-type-options": "nosniff",
      },
    });
    c.executionCtx.waitUntil(caches.default.put(cacheKey, response.clone()));
    return response;
  } catch (error) {
    await c.env.DB.prepare("DELETE FROM marketing_audio_state WHERE asset_key = ?").bind(assetKey).run().catch(() => undefined);
    console.error("marketing voice sample failed", error);
    return c.json({ error: "The voice sample is temporarily unavailable." }, 503);
  }
});

app.post("/admin/b/:blogId/favicon/remove", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if ("suspended" in ctx) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  if (!can(ctx.role, "settings.manage")) return c.json({ error: "forbidden" }, 403);
  if (ctx.tenant.favicon_key) c.executionCtx.waitUntil(c.env.MEDIA.delete(ctx.tenant.favicon_key));
  await c.env.DB.prepare("UPDATE tenants SET favicon_key = NULL WHERE id = ?").bind(ctx.tenant.id).run();
  c.executionCtx.waitUntil(purgeTenantEverywhere(c.env, ctx.tenant).catch(() => {}));
  return c.json({ ok: true });
});

// --- Admin: subscribers ----------------------------------------------------

app.get("/admin/b/:blogId/subscribers", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  const raw = String(c.req.query("page") || "1");
  const parsed = Number(raw);
  const page = Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 10_000_000 ? parsed : 1;
  const limit = 50;
  const offset = (page - 1) * limit;
  const [paged, counted] = await Promise.all([
    c.env.DB.prepare("SELECT email, created_at, source_path, utm_source, utm_medium, utm_campaign FROM subscribers WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?").bind(ctx.tenant.id, limit + 1, offset).all<{ email: string; created_at: number; source_path: string | null; utm_source: string | null; utm_medium: string | null; utm_campaign: string | null }>(),
    c.env.DB.prepare("SELECT COUNT(*) as count FROM subscribers WHERE tenant_id = ?").bind(ctx.tenant.id).first<{ count: number }>(),
  ]);
  const hasMore = paged.results.length > limit;
  const results = hasMore ? paged.results.slice(0, limit) : paged.results;
  const total = Number(counted?.count ?? results.length);
  return c.html(subscribersPage(ctx.account, ctx.tenant, results, emailEnabled(c.env), { page, hasMore, total }));
});

app.post("/admin/b/:blogId/subscribers/remove", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  const form = await c.req.formData();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  await c.env.DB.prepare("DELETE FROM subscribers WHERE tenant_id = ? AND email = ?")
    .bind(ctx.tenant.id, email)
    .run();
  return c.redirect(`/admin/b/${ctx.tenant.public_id}/subscribers`);
});

app.get("/admin/b/:blogId/subscribers.csv", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  const { results } = await c.env.DB.prepare(
    "SELECT email, created_at, source_path, utm_source, utm_medium, utm_campaign FROM subscribers WHERE tenant_id = ? ORDER BY created_at DESC"
  )
    .bind(ctx.tenant.id)
    .all<{ email: string; created_at: number; source_path: string | null; utm_source: string | null; utm_medium: string | null; utm_campaign: string | null }>();
  const rows = ["email,subscribed_at,source_path,utm_source,utm_medium,utm_campaign"].concat(
    results.map((r) => `${r.email},${new Date(r.created_at * 1000).toISOString()},${r.source_path ?? ""},${r.utm_source ?? ""},${r.utm_medium ?? ""},${r.utm_campaign ?? ""}`)
  );
  return new Response(rows.join("\n"), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="subscribers-${ctx.tenant.slug}.csv"`,
    },
  });
});

// One-click full export: posts + pages as Markdown with frontmatter, images
// with rewritten links, subscribers.csv, comments.json. Owner-only, same
// sensitivity as the subscriber CSV. Refuses over EXPORT_MAX_BYTES.
const EXPORT_MAX_BYTES = 100_000_000;

function exportFrontmatter(fields: Record<string, unknown>, body: string): string {
  const lines = Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value ?? null)}`);
  return `---\n${lines.join("\n")}\n---\n\n${body}`;
}

app.get("/admin/b/:blogId/export.zip", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  const tenant = ctx.tenant;
  const pdb = tenantDb(c.env, tenant);
  await ensurePostsMetaColumn(pdb);
  await ensurePostsScheduledColumn(pdb);

  const zip: Record<string, Uint8Array> = {};
  let totalBytes = 0;
  const add = (name: string, data: Uint8Array) => {
    totalBytes += data.length;
    zip[name] = data;
  };

  const media = await listMedia(c.env, tenant.id);
  const mediaBytes = media.reduce((sum, item) => sum + item.size, 0);
  if (mediaBytes > EXPORT_MAX_BYTES) return c.text("Export too large to build here; download media in parts.", 413);
  const exportName = (item: { key: string; originalKey?: string }) => {
    const source = item.originalKey ?? item.key;
    return { source, filename: source.slice(`${tenant.id}/`.length) };
  };
  const rewriteMedia = (body: string) => {
    let out = body;
    for (const item of media) {
      out = out.split(`/media/${item.key}`).join(`images/${exportName(item).filename}`);
    }
    return out;
  };

  const postRows = await pdb.prepare(
    "SELECT id, slug, title, body_md, tags_json, published, created_at, updated_at, author_name FROM posts WHERE tenant_id = ? ORDER BY id"
  ).bind(tenant.id).all<any>();
  const slugOf = new Map<number, string>();
  for (const post of postRows.results) {
    slugOf.set(post.id, post.slug);
    add(`posts/${post.id}-${post.slug}.md`, strToU8(exportFrontmatter({
      title: post.title, slug: post.slug,
      date: new Date(post.created_at * 1000).toISOString(),
      updated: new Date(post.updated_at * 1000).toISOString(),
      tags: storedPostTags(post.tags_json), published: !!post.published,
      author: post.author_name ?? null,
    }, rewriteMedia(post.body_md))));
  }
  const pageRows = await pdb.prepare(
    "SELECT id, slug, title, body_md, published, created_at, updated_at FROM pages WHERE tenant_id = ? ORDER BY id"
  ).bind(tenant.id).all<any>();
  for (const page of pageRows.results) {
    slugOf.set(-page.id, page.slug);
    add(`pages/${page.id}-${page.slug}.md`, strToU8(exportFrontmatter({
      title: page.title, slug: page.slug,
      date: new Date(page.created_at * 1000).toISOString(),
      updated: new Date(page.updated_at * 1000).toISOString(),
      published: !!page.published,
    }, rewriteMedia(page.body_md))));
  }

  try {
    const landingRows = await pdb.prepare(
      "SELECT id, slug, title, design, content_json, meta_description, published, created_at, updated_at, published_at FROM landing_pages WHERE tenant_id = ? ORDER BY id"
    ).bind(tenant.id).all<any>();
    add("landing-pages.json", strToU8(JSON.stringify({
      home_landing_page_id: (tenant as any).home_landing_page_id ?? null,
      landing_pages: landingRows.results.map((row: any) => ({
        id: row.id, slug: row.slug, title: row.title, design: row.design,
        content: (() => { try { return JSON.parse(row.content_json || "{}"); } catch { return {}; } })(),
        meta_description: row.meta_description ?? null, published: !!row.published,
        is_homepage: row.id === Number((tenant as any).home_landing_page_id ?? 0),
        created_at: new Date(row.created_at * 1000).toISOString(),
        updated_at: new Date(row.updated_at * 1000).toISOString(),
        published_at: row.published_at ? new Date(row.published_at * 1000).toISOString() : null,
      })),
    }, null, 2)));
  } catch {}

  for (const item of media) {
    const { source, filename } = exportName(item);
    const obj = await c.env.MEDIA.get(source);
    if (!obj) continue;
    add(`images/${filename}`, new Uint8Array(await obj.arrayBuffer()));
  }

  const subRows = await c.env.DB.prepare(
    "SELECT email, created_at, source_path, utm_source, utm_medium, utm_campaign FROM subscribers WHERE tenant_id = ? ORDER BY created_at DESC"
  ).bind(tenant.id).all<any>();
  add("subscribers.csv", strToU8(["email,subscribed_at,source_path,utm_source,utm_medium,utm_campaign"].concat(
    subRows.results.map((r: any) => `${r.email},${new Date(r.created_at * 1000).toISOString()},${r.source_path ?? ""},${r.utm_source ?? ""},${r.utm_medium ?? ""},${r.utm_campaign ?? ""}`)
  ).join("\n")));

  let commentRows: { results: any[] } = { results: [] };
  try {
    commentRows = await pdb.prepare(
      "SELECT id, post_id, parent_id, author_name, email_hash, body, status, created_at FROM comments WHERE tenant_id = ? AND status != 'unverified' ORDER BY id"
    ).bind(tenant.id).all<any>();
  } catch { commentRows = { results: [] }; }
  add("comments.json", strToU8(JSON.stringify(commentRows.results.map((row: any) => ({
    id: row.id, post_slug: slugOf.get(row.post_id) ?? null, parent_id: row.parent_id,
    author_name: row.author_name, email_hash: row.email_hash, body: row.body,
    status: row.status, created_at: new Date(row.created_at * 1000).toISOString(),
  })), null, 2)));

  if (totalBytes > EXPORT_MAX_BYTES) return c.text("Export too large to build here; download media in parts.", 413);
  return new Response(zipSync(zip), {
    headers: {
      "content-type": "application/zip",
      "content-disposition": `attachment; filename="export-${tenant.slug}.zip"`,
    },
  });
});

// ---------------------------------------------------------------------------
// Native imports: the first is Blogger. Owner-only, like export: upload a
// Blogger backup file, posts and pages are created with their tags, original
// dates, and drafts, and repeat uploads skip what is already here (tracked in
// import_records by the Atom entry id). Imports are silent: no subscriber or
// push fan-out is queued, so publishing an imported draft later notifies once.
// ---------------------------------------------------------------------------
const BLOGGER_IMPORT_MAX_BYTES = 10 * 1024 * 1024;

app.get("/admin/b/:blogId/import", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  return c.html(bloggerImportPage(ctx.account, ctx.tenant));
});

app.post("/admin/b/:blogId/import/blogger", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;

  const origin = c.req.header("Origin");
  try {
    if (!origin || new URL(origin).origin !== new URL(c.req.url).origin) return c.text("Cross-origin requests are not allowed.", 403);
  } catch { return c.text("Cross-origin requests are not allowed.", 403); }

  const fail = (message: string, status: 400 | 413) =>
    c.html(bloggerImportPage(ctx.account, ctx.tenant, { error: message }), status);
  let form: FormData;
  try { form = await c.req.formData(); } catch { return fail("Upload your Blogger backup file to import it.", 400); }
  const file = form.get("file") as unknown as File | null;
  if (!(file instanceof File) || file.size === 0) return fail("Choose the Blogger backup file (.xml) to import.", 400);
  if (file.size > BLOGGER_IMPORT_MAX_BYTES) return fail("That backup is larger than 10 MB; split it and try again.", 413);

  const now = Math.floor(Date.now() / 1000);
  let parsed;
  try {
    parsed = parseBloggerExport(await file.text(), now);
  } catch (error) {
    return fail(error instanceof BloggerImportError ? error.message : "That file could not be read as a Blogger backup.", 400);
  }
  if (!parsed.items.length) return fail("That backup holds no posts or pages to import.", 400);

  const pdb = tenantDb(c.env, ctx.tenant);
  await ensurePostsMetaColumn(pdb);
  await ensurePostsScheduledColumn(pdb);
  await ensureImportRecordsTable(pdb);
  const [imported, postSlugs, pageSlugs] = await Promise.all([
    pdb.prepare("SELECT external_id FROM import_records WHERE tenant_id = ? AND source = ?").bind(ctx.tenant.id, BLOGGER_SOURCE).all<{ external_id: string }>(),
    pdb.prepare("SELECT slug FROM posts WHERE tenant_id = ?").bind(ctx.tenant.id).all<{ slug: string }>(),
    pdb.prepare("SELECT slug FROM pages WHERE tenant_id = ?").bind(ctx.tenant.id).all<{ slug: string }>(),
  ]);
  const seen = new Set(imported.results.map((row) => row.external_id));
  const takenPosts = new Set(postSlugs.results.map((row) => row.slug));
  const takenPages = new Set(pageSlugs.results.map((row) => row.slug));
  const assignSlug = (taken: Set<string>, base: string, maxLen: number): string => {
    let slug = base.slice(0, maxLen);
    for (let i = 0; i < 10 && taken.has(slug); i++) slug = withSlugSuffix(base, maxLen);
    taken.add(slug);
    return slug;
  };

  const statements: any[] = [];
  const paths: string[] = [];
  let posts = 0, pages = 0, drafts = 0, alreadyImported = 0;
  for (const item of parsed.items) {
    if (seen.has(item.externalId)) { alreadyImported += 1; continue; }
    seen.add(item.externalId);
    const published = item.draft ? 0 : 1;
    if (item.draft) drafts += 1;
    const authorName = item.author || ctx.tenant.title;
    if (item.kind === "page") {
      const slug = assignSlug(takenPages, item.suggestedSlug, 100);
      pages += 1;
      paths.push(`/pages/${slug}`);
      statements.push(
        pdb.prepare("INSERT INTO pages (tenant_id, slug, title, body_md, published, created_at, updated_at, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
          .bind(ctx.tenant.id, slug, item.title, item.bodyMarkdown, published, item.publishedAt, item.updatedAt, published ? item.publishedAt : null)
      );
      statements.push(
        pdb.prepare("INSERT OR IGNORE INTO import_records (tenant_id, source, external_id, item_type, slug, legacy_path, created_at) VALUES (?, ?, ?, 'page', ?, ?, ?)")
          .bind(ctx.tenant.id, BLOGGER_SOURCE, item.externalId, slug, item.legacyPath, now)
      );
    } else {
      const slug = assignSlug(takenPosts, item.suggestedSlug, 80);
      posts += 1;
      paths.push(`/${slug}`);
      statements.push(
        pdb.prepare("INSERT INTO posts (tenant_id, slug, title, body_md, tags_json, published, created_at, updated_at, author_account_id, author_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
          .bind(ctx.tenant.id, slug, item.title, item.bodyMarkdown, JSON.stringify(item.tags), published, item.publishedAt, item.updatedAt, ctx.account.id, authorName)
      );
      statements.push(
        pdb.prepare("INSERT OR IGNORE INTO import_records (tenant_id, source, external_id, item_type, slug, legacy_path, created_at) VALUES (?, ?, ?, 'post', ?, ?, ?)")
          .bind(ctx.tenant.id, BLOGGER_SOURCE, item.externalId, slug, item.legacyPath, now)
      );
    }
  }

  if (statements.length) {
    for (let i = 0; i < statements.length; i += 100) {
      await pdb.batch(statements.slice(i, i + 100));
    }
    c.executionCtx.waitUntil(purgeTenant(c.env, ctx.tenant, ["/", "/sitemap.xml"]).catch(() => {}));
    if (paths.length) queueIndexNow(c, ctx.tenant, ["/", ...paths.slice(0, 99)]);
    queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "blogger_imported", `${posts} posts, ${pages} pages`);
  }
  return c.html(bloggerImportPage(ctx.account, ctx.tenant, { result: { posts, pages, drafts, alreadyImported } }));
});

// ---------------------------------------------------------------------------
// Public self-service signup: visitor -> their own blog, logged in.
// ---------------------------------------------------------------------------
function subscribeTurnstileKey(c: any): string {
  return turnstileApplies(c.env, c.req.header("host") || "", c.env.ROOT_DOMAIN) ? (c.env.TURNSTILE_SITE_KEY || "") : "";
}
function getClientIp(c: any): string {
  const cfIp = String(c.req.header("cf-connecting-ip")||"").trim();
  if (cfIp) return cfIp.slice(0,64);
  return "unknown";
}
async function checkSignupRateLimit(c: any, ip: string, email: string): Promise<{ allowed: boolean; retryAfter?: number }> {
  const now = Math.floor(Date.now() / 1000);
  const windowSec = 3600;
  const windowStart = now - (now % windowSec);
  // const maxPerIp = 5
  // const maxPerEmail = 3
  let maxPerIp = 5;
  let maxPerEmail = 3;
  try {
    const ipOverride = await c.env.DB.prepare("SELECT max_signups_per_hour FROM staff_rate_limit_overrides WHERE account_id IN (SELECT id FROM accounts WHERE signup_ip=? LIMIT 1)").bind(ip).first() as any;
    if (ipOverride?.max_signups_per_hour) maxPerIp = Number(ipOverride.max_signups_per_hour);
  } catch {}
  try {
    const emailOverride = await c.env.DB.prepare("SELECT max_signups_per_hour, max_logins_per_hour FROM staff_rate_limit_overrides WHERE account_id = (SELECT id FROM accounts WHERE email=? LIMIT 1)").bind(email.toLowerCase()).first() as any;
    if (emailOverride?.max_signups_per_hour) maxPerEmail = Number(emailOverride.max_signups_per_hour);
    if (emailOverride?.max_logins_per_hour) maxPerIp = Math.min(maxPerIp, Number(emailOverride.max_logins_per_hour));
  } catch {}
  try {
    const ipRow = await (c.env.DB.prepare("SELECT count, window_start FROM signup_rate_limits WHERE ip = ?").bind(`ip:${ip}`).first() as Promise<{ count: number; window_start: number } | null>).catch(()=>null);
    if (ipRow) {
      if (ipRow.window_start === windowStart && ipRow.count >= maxPerIp) return { allowed: false, retryAfter: windowStart + windowSec - now };
      if (ipRow.window_start !== windowStart) await c.env.DB.prepare("UPDATE signup_rate_limits SET window_start=?, count=1 WHERE ip=?").bind(windowStart, `ip:${ip}`).run().catch(()=>{});
      else await c.env.DB.prepare("UPDATE signup_rate_limits SET count=count+1 WHERE ip=?").bind(`ip:${ip}`).run().catch(()=>{});
    } else {
      await c.env.DB.prepare("INSERT INTO signup_rate_limits (ip, window_start, count) VALUES (?, ?, 1)").bind(`ip:${ip}`, windowStart, 1).run().catch(()=>{});
    }
    const emailKey = `email:${email.toLowerCase()}`;
    const emRow = await (c.env.DB.prepare("SELECT count, window_start FROM signup_rate_limits WHERE ip = ?").bind(emailKey).first() as Promise<{ count: number; window_start: number } | null>).catch(()=>null);
    if (emRow) {
      if (emRow.window_start === windowStart && emRow.count >= maxPerEmail) return { allowed: false, retryAfter: windowStart + windowSec - now };
      if (emRow.window_start !== windowStart) await c.env.DB.prepare("UPDATE signup_rate_limits SET window_start=?, count=1 WHERE ip=?").bind(windowStart, emailKey).run().catch(()=>{});
      else await c.env.DB.prepare("UPDATE signup_rate_limits SET count=count+1 WHERE ip=?").bind(emailKey).run().catch(()=>{});
    } else {
      await c.env.DB.prepare("INSERT INTO signup_rate_limits (ip, window_start, count) VALUES (?, ?, 1)").bind(emailKey, windowStart, 1).run().catch(()=>{});
    }
  } catch {}
  try { await c.env.DB.prepare("DELETE FROM signup_rate_limits WHERE window_start < ?").bind(now - 86400).run(); } catch {}
  return { allowed: true };
}
async function createEmailVerification(c: any, accountId: number, email: string, blogTitle?: string): Promise<string> {
  if (!emailEnabled(c.env)) {
    const now2 = Math.floor(Date.now()/1000);
    await c.env.DB.prepare("UPDATE accounts SET email_verified=1, email_verified_at=? WHERE id=?").bind(now2, accountId).run().catch(()=>{});
    return "";
  }
  const token = generateResetToken(32);
  const hash = await sha256hex(token);
  const now = Math.floor(Date.now() / 1000);
  const expires = now + 86400;
  await c.env.DB.prepare("INSERT OR REPLACE INTO account_email_verifications (account_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)").bind(accountId, hash, expires, now).run();
  const origin = new URL(c.req.url).origin;
  const verifyUrl = `${origin}/verify-email?token=${encodeURIComponent(token)}`;
  c.executionCtx.waitUntil(sendEmail(c.env, { to: email, ...emailVerificationEmail({ verifyUrl, blogTitle }) }));
  return token;
}
function verificationPendingPage(email: string, resend?: boolean): string {
  return shell(`Verify email — blognice`, `<div class="page narrow"><h1>Check your email</h1><p>We sent a verification link to <strong>${esc(email)}</strong>. Click the link to activate your account (expires in 24 hours).</p>${resend?`<p style="color:#1a8917">New link sent — check your inbox.</p>`:""}<form method="post" action="/verify-email/resend" style="margin:1rem 0"><input type="hidden" name="email" value="${esc(email)}"><button class="btn" type="submit">Resend link</button></form><p style="color:var(--muted);font-size:.9rem">Didn't get it? Check spam, or try resending. You can also <a href="/admin/login">sign in</a> after verifying.</p></div>`);
}
function verificationResultPage(ok: boolean, msg?: string): string {
  return ok
    ? shell(`Email verified — blognice`, `<div class="page narrow"><h1>Email verified</h1><p>Your email is confirmed. Your account is now active.</p><p><a class="btn" href="/admin">Go to dashboard →</a></p></div>`)
    : shell(`Verification failed — blognice`, `<div class="page narrow"><h1>Link invalid or expired</h1><p>${esc(msg||"This verification link is invalid or has expired.")}</p><p><a href="/verify-email/resend">Resend link</a> · <a href="/admin/login">Sign in</a></p></div>`);
}
async function recordAffiliateSignup(c: any, accountId: number): Promise<void> {
  if (analyticsConsentRequired(c.req.raw.cf?.country)) return;
  const attribution = await c.env.DB.prepare(
    `SELECT attribution.affiliate_id, attribution.source, attribution.policy_version,
            assignment.experiment_key, assignment.variant
       FROM affiliate_attributions AS attribution
       LEFT JOIN funnel_experiment_assignments AS assignment
         ON assignment.account_id = attribution.referred_account_id AND assignment.excluded_at IS NULL
      WHERE attribution.referred_account_id = ?`,
  ).bind(accountId).first() as { affiliate_id: number; source: "link" | "code"; policy_version: string; experiment_key: string | null; variant: "control" | "focused" | null } | null;
  if (attribution) recordAffiliateFunnelEvent(c.env, attribution.affiliate_id, {
    name: "affiliate_signup",
    source: attribution.source,
    policyVersion: attribution.policy_version,
    experimentKey: attribution.experiment_key || undefined,
    variant: attribution.variant || undefined,
  });
}
async function recordExperimentCheckoutStart(c: any, accountId: number): Promise<void> {
  if (analyticsConsentRequired(c.req.raw.cf?.country)) return;
  const row = await c.env.DB.prepare(
    `SELECT affiliate_id, policy_version, experiment_key, variant
       FROM funnel_experiment_assignments WHERE account_id = ? AND excluded_at IS NULL`,
  ).bind(accountId).first() as { affiliate_id: number; policy_version: string; experiment_key: string; variant: "control" | "focused" } | null;
  if (row) recordAffiliateFunnelEvent(c.env, row.affiliate_id, {
    name: "affiliate_checkout_start", source: "link", policyVersion: row.policy_version,
    experimentKey: row.experiment_key, variant: row.variant,
  });
}
async function associateFunnelExperimentSignup(c: any, accountId: number, signingSecrets: string[], now: number): Promise<void> {
  try {
    const experiment = await readReferralExperiment(c.req.raw, signingSecrets, now);
    if (experiment) await associateFunnelExperimentSignupInDb(c.env.DB, experiment.assignment.journeyId, accountId, now);
  } catch (error) {
    console.error(JSON.stringify({ message: "Funnel Experiment signup association failed", accountId, error: error instanceof Error ? error.message : String(error) }));
  }
}
async function recordAffiliateConversion(c: any, accountId: number, provider: "stripe" | "nowpayments"): Promise<void> {
  const attribution = await c.env.DB.prepare(
    `SELECT attribution.affiliate_id, attribution.source, attribution.policy_version,
            account.signup_country, assignment.experiment_key, assignment.variant
       FROM affiliate_attributions AS attribution
       JOIN accounts AS account ON account.id = attribution.referred_account_id
       LEFT JOIN funnel_experiment_assignments AS assignment
         ON assignment.account_id = attribution.referred_account_id AND assignment.excluded_at IS NULL
      WHERE attribution.referred_account_id = ?`,
  ).bind(accountId).first() as {
    affiliate_id: number;
    source: "link" | "code";
    policy_version: string;
    signup_country: string | null;
    experiment_key: string | null;
    variant: "control" | "focused" | null;
  } | null;
  if (!attribution || analyticsConsentRequired(attribution.signup_country)) return;
  recordAffiliateFunnelEvent(c.env, attribution.affiliate_id, {
    name: "affiliate_conversion",
    source: attribution.source,
    provider,
    policyVersion: attribution.policy_version,
    experimentKey: attribution.experiment_key || undefined,
    variant: attribution.variant || undefined,
  });
}
app.get("/signup", async (c) => {
  if (await currentAccount(c)) {
    const tok = c.req.query("invite");
    if (tok) return c.redirect(`/admin/invite/${encodeURIComponent(tok)}`);
    return c.redirect("/admin");
  }
  const inviteToken = c.req.query("invite") || undefined;
  let inviteInfo: { title: string; role: string; email: string } | undefined;
  if (inviteToken) {
    const h = await sha256hex(inviteToken);
    const now = Math.floor(Date.now() / 1000);
    const row = await c.env.DB.prepare("SELECT i.email, i.role, t.title FROM blog_invitations i JOIN tenants t ON t.id = i.tenant_id WHERE i.token_hash = ? AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?").bind(h, now).first<{ email: string; role: string; title: string }>();
    if (row) inviteInfo = { title: row.title, role: row.role, email: row.email };
  }
  const adsParams = parseAdsClickParams(new URL(c.req.url));
  const adsLanding = parseAdsLanding(c.req.query("ads_landing"));
  const twclid = parseXClickId(new URL(c.req.url));
  const adsAttribution = adsParams || twclid
    ? { ...(adsParams ?? {}), ...(twclid ? { twclid } : {}), ...(adsLanding ? { ads_landing: adsLanding } : {}) }
    : undefined;
  return c.html(signupPage(c.env.ROOT_DOMAIN, undefined, undefined, inviteToken, inviteInfo, adsAttribution));
});

app.get("/admin/impersonate", async (c) => {
  const token = String(c.req.query("token")||"").trim();
  if (!token) return c.text("Missing token", 400);
  const now = Math.floor(Date.now()/1000);
  const tokenHash = await sha256hex(token);
  let row: any = null;
  try { row = await c.env.DB.prepare("SELECT token, account_id, expires_at, used_at FROM staff_impersonation_tokens WHERE token=?").bind(tokenHash).first() as any; } catch { return c.text("Impersonation not configured", 500); }
  if (!row) return c.text("Invalid token", 404);
  if (row.used_at) return c.text("Token already used", 410);
  if (row.expires_at < now) return c.text("Token expired", 410);
  try { await c.env.DB.prepare("UPDATE staff_impersonation_tokens SET used_at=? WHERE token=?").bind(now, tokenHash).run(); } catch {}
  const session = await createSession(c.env.DB, row.account_id);
  try { await c.env.DB.prepare("UPDATE sessions SET created_via='impersonation' WHERE token=?").bind(session).run(); } catch {}
  setSessionCookie(c, session);
  return c.redirect("/admin");
});
app.post("/signup", async (c) => {
  if (await currentAccount(c)) return c.redirect("/admin");
  const ip = getClientIp(c);
  const form = await c.req.formData();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const inviteToken = String(form.get("invite") ?? "").trim();
  const adsParams = parseAdsClickFields({ gclid: form.get("gclid"), gbraid: form.get("gbraid"), wbraid: form.get("wbraid") });
  const adsLanding = parseAdsLanding(form.get("ads_landing"));
  const twclid = cleanClickId(form.get("twclid")) ?? null;
  const adsAttribution = adsParams || twclid
    ? { ...(adsParams ?? {}), ...(twclid ? { twclid } : {}), ...(adsLanding ? { ads_landing: adsLanding } : {}) }
    : undefined;
  const values = { email };
  // Rate limit: 5/hour per IP, 3/hour per email
  const rl = await checkSignupRateLimit(c, ip, email);
  if (!rl.allowed) {
    const msg = `Too many signups — try again in ${Math.ceil((rl.retryAfter||3600)/60)} minutes.`;
    const failRL = (m: string) => c.html(signupPage(c.env.ROOT_DOMAIN, values, m, inviteToken || undefined, undefined, adsAttribution), 429);
    return failRL(msg);
  }
  let __inviteInfo: { title: string; role: string; email: string } | undefined;
  if (inviteToken) {
    const __h = await sha256hex(inviteToken);
    const __now = Math.floor(Date.now() / 1000);
    const __row = await c.env.DB.prepare("SELECT i.email, i.role, t.title FROM blog_invitations i JOIN tenants t ON t.id = i.tenant_id WHERE i.token_hash = ?").bind(__h).first<{ email: string; role: string; title: string }>();
    if (__row) __inviteInfo = { title: __row.title, role: __row.role, email: __row.email };
  }
  const fail = (msg: string, status: 400 | 409 = 400) =>
    c.html(signupPage(c.env.ROOT_DOMAIN, values, msg, inviteToken || undefined, __inviteInfo, adsAttribution), status);

  type SignupInvite = { id: number; tenant_id: number; email: string; role: MembershipRole };
  let invite: SignupInvite | null = null;
  if (inviteToken) {
    const now = Math.floor(Date.now() / 1000);
    invite = await c.env.DB.prepare("SELECT id, tenant_id, email, role FROM blog_invitations WHERE token_hash = ? AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?")
      .bind(await sha256hex(inviteToken), now).first<SignupInvite>();
    if (!invite) return fail("This invitation is invalid or has expired.", 400);
    if (invite.email !== email) return fail(`Use the invited email address: ${invite.email}`, 400);
  }

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    return fail("Please enter a valid email address.");
  if (password.length < 8)
    return fail("Password must be at least 8 characters.");

  // Pre-check uniqueness for friendly errors (DB constraints are the backstop).
  if (await c.env.DB.prepare("SELECT 1 FROM accounts WHERE email = ?").bind(email).first())
    return fail("That email already has an account.", 409);

  const now = Math.floor(Date.now() / 1000);

  // Create the account first; if the email raced us, stop before making a blog.
  let accountId: number;
  try {
    const pw_hash = await hashPassword(password);
    const res = await c.env.DB.prepare(
      "INSERT INTO accounts (email, pw_hash, created_at) VALUES (?, ?, ?)"
    )
      .bind(email, pw_hash, now)
      .run();
    accountId = res.meta.last_row_id as number;
  } catch {
    return fail("That email already has an account.", 409);
  }

  // Paid-ads attribution survives signup in the account record, so later
  // redirects (verification, login) cannot drop it.
  if (adsParams || twclid) {
    try {
      await ensureAdsTables(c.env.DB);
      await c.env.DB.prepare(
        "INSERT OR IGNORE INTO ads_attributions (account_id, gclid, gbraid, wbraid, twclid, landing_path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      ).bind(accountId, adsParams?.gclid ?? null, adsParams?.gbraid ?? null, adsParams?.wbraid ?? null, twclid, adsLanding || "", now).run();
      recordAdsFunnelEvent(c.env, { name: "signup", landing: adsLanding || "", detail: "attributed" });
    } catch {}
  }

  if (invite) {
    await c.env.DB.prepare("INSERT INTO memberships (account_id, tenant_id, role, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(account_id, tenant_id) DO UPDATE SET role = excluded.role")
      .bind(accountId, invite.tenant_id, invite.role, now).run();
    const affiliateCookieSecrets = String(c.env.AFFILIATE_REFERRAL_COOKIE_SECRETS || "").split(",").map((secret) => secret.trim()).filter(Boolean);
    if (affiliateCookieSecrets.length) {
      const capturedReferral = await captureSignupReferral(c.req.raw, c.env.DB, accountId, affiliateCookieSecrets, now);
      if (capturedReferral.accepted) {
        await associateFunnelExperimentSignup(c, accountId, affiliateCookieSecrets, now);
        await recordAffiliateSignup(c, accountId);
      }
    }
    await c.env.DB.prepare("UPDATE blog_invitations SET accepted_at = ? WHERE id = ?").bind(now, invite.id).run();
    const tenant = await c.env.DB.prepare("SELECT public_id, title FROM tenants WHERE id = ?").bind(invite.tenant_id).first<{ public_id: string; title: string }>();
    if (tenant) {
      const invitation = invitationWelcomeEmail({ signInUrl: `https://www.blognice.com/admin/b/${tenant.public_id}`, blogTitle: tenant.title, role: invite.role });
      c.executionCtx.waitUntil(sendEmail(c.env, { to: email, ...invitation }));
    }
    await createEmailVerification(c, accountId, email, tenant?.title);
    const token = await createSession(c.env.DB, accountId);
    try { const ip = getClientIp(c); const ua = String(c.req.header('User-Agent')||'').slice(0,300); const ref = String(c.req.header('Referer')||'').slice(0,500); const country = String(c.req.header('CF-IPCountry')||'').slice(0,2); await c.env.DB.prepare('UPDATE sessions SET ip=?, user_agent=?, created_via="signup" WHERE token=?').bind(ip, ua, token).run(); try { await c.env.DB.prepare('UPDATE accounts SET signup_ip=?, signup_ua=?, signup_referer=?, signup_country=? WHERE id=?').bind(ip, ua, ref, country, accountId).run(); } catch { try { await c.env.DB.prepare('UPDATE accounts SET signup_ip=?, signup_ua=?, signup_referer=? WHERE id=?').bind(ip, ua, ref, accountId).run(); } catch {} } } catch {}
    clearSessionCookie(c);
    setSessionCookie(c, token);
    if (!emailEnabled(c.env)) return c.redirect(`/admin/b/${tenant?.public_id ?? ""}`);
    return c.html(verificationPendingPage(email));
  }

  // Account-only signup: the first blog is created later from /admin/new-blog.
  const affiliateCookieSecrets = String(c.env.AFFILIATE_REFERRAL_COOKIE_SECRETS || "").split(",").map((secret) => secret.trim()).filter(Boolean);
  if (affiliateCookieSecrets.length) {
    const capturedReferral = await captureSignupReferral(c.req.raw, c.env.DB, accountId, affiliateCookieSecrets, now);
    if (capturedReferral.accepted) {
      await associateFunnelExperimentSignup(c, accountId, affiliateCookieSecrets, now);
      await recordAffiliateSignup(c, accountId);
    }
  }
  await createEmailVerification(c, accountId, email);
  c.executionCtx.waitUntil(sendEmail(c.env, { to: email, ...registrationWelcomeEmail({ signInUrl: "https://www.blognice.com/admin" }) }));
  const token = await createSession(c.env.DB, accountId);
  try { const ip = getClientIp(c); const ua = String(c.req.header('User-Agent')||'').slice(0,300); const ref = String(c.req.header('Referer')||'').slice(0,500); const country = String(c.req.header('CF-IPCountry')||'').slice(0,2); await c.env.DB.prepare('UPDATE sessions SET ip=?, user_agent=?, created_via="signup" WHERE token=?').bind(ip, ua, token).run(); try { await c.env.DB.prepare('UPDATE accounts SET signup_ip=?, signup_ua=?, signup_referer=?, signup_country=? WHERE id=?').bind(ip, ua, ref, country, accountId).run(); } catch { try { await c.env.DB.prepare('UPDATE accounts SET signup_ip=?, signup_ua=?, signup_referer=? WHERE id=?').bind(ip, ua, ref, accountId).run(); } catch {} } } catch {}
  clearSessionCookie(c);
  setSessionCookie(c, token);
  if (!emailEnabled(c.env)) return c.redirect("/admin");
  return c.html(verificationPendingPage(email));
});

app.get("/verify-pending", async (c) => {
  const acct = await currentAccount(c);
  const email = acct?.email || String(c.req.query("email")||"");
  if (!email) return c.redirect("/signup");
  if (acct && isEmailVerified(acct) && emailEnabled(c.env)) return c.redirect("/admin");
  return c.html(verificationPendingPage(email));
});
app.get("/verify-email", async (c) => {
  const token = String(c.req.query("token")||"").trim();
  if (!token) return c.html(verificationResultPage(false, "Missing token."), 400);
  const ipVerify = `verify:${getClientIp(c)}`;
  const rlVerify = await checkSignupRateLimit(c, ipVerify, ipVerify);
  if (!rlVerify.allowed) return c.html(shell(`Too many requests — blognice`, `<div class="page narrow"><h1>Too many requests</h1><p>Verification is rate-limited — try again in ${Math.ceil((rlVerify.retryAfter||3600)/60)} minutes.</p><p><a href="/verify-pending">Back</a></p></div>`), 429);
  const hash = await sha256hex(token);
  const now = Math.floor(Date.now()/1000);
  const row = await c.env.DB.prepare("SELECT account_id, expires_at FROM account_email_verifications WHERE token_hash=?").bind(hash).first<{ account_id:number; expires_at:number }>();
  if (!row || row.expires_at < now) return c.html(verificationResultPage(false), 400);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE accounts SET email_verified=1, email_verified_at=? WHERE id=?").bind(now, row.account_id),
    c.env.DB.prepare("DELETE FROM account_email_verifications WHERE account_id=?").bind(row.account_id),
  ]);
  const acct = await c.env.DB.prepare("SELECT email FROM accounts WHERE id=?").bind(row.account_id).first<{ email:string }>();
  if (acct?.email) c.executionCtx.waitUntil(sendEmail(c.env, { to: acct.email, ...registrationWelcomeEmail({ signInUrl: "https://www.blognice.com/admin", greeting: "Your email is verified — welcome!" }) }));
  return c.html(verificationResultPage(true));
});
app.post("/verify-email/resend", async (c) => {
  const form = await c.req.formData().catch(()=>null);
  let email = String(form?.get("email")||c.req.query("email")||"").trim().toLowerCase();
  if (!email) {
    const acct = await currentAccount(c);
    email = acct?.email || "";
  }
  if (!email) return c.html(verificationPendingPage("your email", true));
  const ipResend = getClientIp(c);
  const rlResend = await checkSignupRateLimit(c, ipResend, email);
  if (!rlResend.allowed) return c.html(shell(`Too many requests — blognice`, `<div class="page narrow"><h1>Too many requests</h1><p>Resend is rate-limited — try again in ${Math.ceil((rlResend.retryAfter||3600)/60)} minutes.</p><p><a href="/verify-pending">Back</a></p></div>`), 429);
  const acct = await c.env.DB.prepare("SELECT id, email_verified FROM accounts WHERE email=?").bind(email).first<{ id:number; email_verified:number }>();
  if (!acct) return c.html(verificationPendingPage(email, true));
  if (Number(acct.email_verified)===1) return c.html(verificationPendingPage(email, true));
  const tenant = await c.env.DB.prepare("SELECT title FROM tenants JOIN memberships ON memberships.tenant_id=tenants.id WHERE memberships.account_id=? LIMIT 1").bind(acct.id).first<{ title:string }>().catch(()=>null);
  await createEmailVerification(c, acct.id, email, tenant?.title);
  return c.html(verificationPendingPage(email, true));
});

// ---------------------------------------------------------------------------
// Self-service custom domains (inside the admin, scoped to the author's tenant).
// ---------------------------------------------------------------------------
async function loadDomains(c: any, tenantId: number) {
  const { results } = await c.env.DB.prepare(
    "SELECT hostname, status FROM domains WHERE tenant_id = ? ORDER BY created_at DESC"
  )
    .bind(tenantId)
    .all();
  return results as Array<{ hostname: string; status: string }>;
}

const domainCfg = (c: any) => ({
  cnameTarget: c.env.CNAME_TARGET,
  rootDomain: c.env.ROOT_DOMAIN,
});

function dynadotCfg(c: any) {
  return {
    enabled: dynadotConfigured(c.env as any),
    isSandbox: getDynadotBaseUrl(c.env as any) === DYNADOT_SANDBOX_BASE_URL,
  };
}

function validPurchaseDomain(d: string): boolean {
  const s = d.toLowerCase().trim();
  if (!s || s.length > 253) return false;
  if (!/^[a-z0-9.-]+$/.test(s)) return false;
  if (s.startsWith(".") || s.endsWith(".") || s.includes("..")) return false;
  if (!s.includes(".")) return false;
  if (s.includes(" ")) return false;
  const labels = s.split(".");
  if (labels.some((l) => !l || l.length > 63 || l.startsWith("-") || l.endsWith("-"))) return false;
  return true;
}

app.get("/admin/b/:blogId/domains", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  const domains = await loadDomains(c, ctx.tenant.id);
  const dCfg = dynadotCfg(c);
  const checkout = String(c.req.query("domain_checkout") || "");
  const checkoutDomain = String(c.req.query("domain") || "");
  const checkoutNotice = checkout === "success" ? `Payment received for ${checkoutDomain || "domain"} — provisioning via ${dCfg.isSandbox ? "sandbox " : ""}Dynadot. Refresh in a few seconds, then check status.` : checkout === "cancel" ? `Checkout cancelled for ${checkoutDomain || "domain"}.` : undefined;
  const checkoutError = checkout === "success" ? undefined : undefined;
  return c.html(
    domainsPage(ctx.account, ctx.tenant, domains, domainCfg(c), {
      dynadotEnabled: dCfg.enabled,
      isSandbox: dCfg.isSandbox,
      ...(checkoutNotice ? { notice: checkoutNotice } : {}),
      ...(checkoutError ? { error: checkoutError } : {}),
    })
  );
});

app.post("/admin/b/:blogId/domains", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  if (!(await tenantHasPaidPlan(c.env, ctx.tenant.id))) return c.text("Custom domains are available on a paid plan.", 402);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;

  const form = await c.req.formData();
  const hostname = String(form.get("hostname") ?? "").trim().toLowerCase();
  const render = async (opts: any) =>
    c.html(
      domainsPage(ctx.account, ctx.tenant, await loadDomains(c, ctx.tenant.id), domainCfg(c), opts)
    );

  if (!validHostname(hostname, c.env.ROOT_DOMAIN.toLowerCase()))
    return render({ error: "Enter a valid subdomain, e.g. blog.yourcompany.com." });

  const existing = await c.env.DB.prepare(
    "SELECT tenant_id FROM domains WHERE hostname = ?"
  )
    .bind(hostname)
    .first<{ tenant_id: number }>();
  if (existing && existing.tenant_id !== ctx.tenant.id)
    return render({ error: "That domain is already connected to another blog." });

  let created = await createCustomHostname(c.env, hostname);
  if (!created.ok) {
    const found = await findCustomHostname(c.env, hostname);
    const hit = Array.isArray(found.result) ? found.result[0] : null;
    if (hit) created = { ...created, ok: true, result: hit };
    else {
      const detail = (created.errors || [])
        .map((e: any) => (e && e.message ? e.message : JSON.stringify(e)))
        .join("; ");
      // Also visible via `wrangler tail` / the observability logs.
      console.error(
        "custom hostname create failed",
        "status=" + created.status,
        "errors=" + JSON.stringify(created.errors)
      );
      const hint =
        created.status === 403 || created.status === 400
          ? " (check the CF_API_TOKEN secret and that it has SSL and Certificates: Edit)"
          : " (is Cloudflare for SaaS enabled on this zone?)";
      return render({
        error:
          "Couldn't register that domain with Cloudflare" +
          (detail ? ": " + detail : ` — HTTP ${created.status}`) +
          hint,
      });
    }
  }

  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    `INSERT INTO domains (hostname, tenant_id, cf_hostname_id, status, created_at)
     VALUES (?, ?, ?, 'pending', ?)
     ON CONFLICT (hostname) DO UPDATE SET cf_hostname_id = excluded.cf_hostname_id`
  )
    .bind(hostname, ctx.tenant.id, created.result?.id ?? null, now)
    .run();
  queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "custom_domain_added", hostname);

  return render({ instructions: instructions(c.env, hostname, created.result) });
});

app.post("/admin/b/:blogId/domains/check", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;

  const form = await c.req.formData();
  const hostname = String(form.get("hostname") ?? "").trim().toLowerCase();
  const render = async (opts: any) =>
    c.html(
      domainsPage(ctx.account, ctx.tenant, await loadDomains(c, ctx.tenant.id), domainCfg(c), opts)
    );

  const row = await c.env.DB.prepare(
    "SELECT cf_hostname_id, status FROM domains WHERE hostname = ? AND tenant_id = ?"
  )
    .bind(hostname, ctx.tenant.id)
    .first<{ cf_hostname_id: string; status: string }>();
  if (!row) return render({ error: "Domain not found." });

  const cfRes = row.cf_hostname_id
    ? await getCustomHostname(c.env, row.cf_hostname_id)
    : await findCustomHostname(c.env, hostname);
  const result = Array.isArray(cfRes.result) ? cfRes.result[0] : cfRes.result;
  if (!result) return render({ error: "Couldn't reach Cloudflare. Try again shortly." });

  if (isActive(result) && row.status !== "active") {
    await c.env.DB.prepare("UPDATE domains SET status = 'active' WHERE hostname = ?")
      .bind(hostname)
      .run();
    await c.env.DB.prepare("UPDATE tenants SET custom_domain = ? WHERE id = ?")
      .bind(hostname, ctx.tenant.id)
      .run();
    c.executionCtx.waitUntil(purgeHost(hostname, ["/", "/sitemap.xml"]).catch(() => {}));
  }

  return render({ instructions: instructions(c.env, hostname, result) });
});

app.post("/admin/b/:blogId/domains/remove", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;

  const form = await c.req.formData();
  const hostname = String(form.get("hostname") ?? "").trim().toLowerCase();

  const row = await c.env.DB.prepare(
    "SELECT cf_hostname_id FROM domains WHERE hostname = ? AND tenant_id = ?"
  )
    .bind(hostname, ctx.tenant.id)
    .first<{ cf_hostname_id: string }>();
  if (row) {
    if (row.cf_hostname_id) await deleteCustomHostname(c.env, row.cf_hostname_id);
    await c.env.DB.prepare("DELETE FROM domains WHERE hostname = ? AND tenant_id = ?")
      .bind(hostname, ctx.tenant.id)
      .run();
    await c.env.DB.prepare(
      "UPDATE tenants SET custom_domain = NULL WHERE id = ? AND custom_domain = ?"
    )
      .bind(ctx.tenant.id, hostname)
      .run();
    queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "custom_domain_removed", hostname);
  }
  return c.redirect(`/admin/b/${ctx.tenant.public_id}/domains`);
});

app.post("/admin/b/:blogId/domains/search", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  if (!(await tenantHasPaidPlan(c.env, ctx.tenant.id))) return c.text("Domain purchases are available on a paid plan.", 402);
  if (!dynadotConfigured(c.env as any)) {
    const domains = await loadDomains(c, ctx.tenant.id);
    const dCfg = dynadotCfg(c);
    return c.html(
      domainsPage(ctx.account, ctx.tenant, domains, domainCfg(c), {
        dynadotEnabled: dCfg.enabled,
        isSandbox: dCfg.isSandbox,
        searchError: "Domain purchases are not configured. Set DYNADOT_API_KEY and DYNADOT_API_SECRET.",
      })
    );
  }
  const form = await c.req.formData();
  const rawDomain = String(form.get("domain") ?? "").trim().toLowerCase();
  const domains = await loadDomains(c, ctx.tenant.id);
  const dCfg = dynadotCfg(c);
  const render = (opts: any) =>
    c.html(domainsPage(ctx.account, ctx.tenant, domains, domainCfg(c), { dynadotEnabled: dCfg.enabled, isSandbox: dCfg.isSandbox, ...opts }));
  if (!validPurchaseDomain(rawDomain)) return render({ searchError: "Enter a valid domain, e.g. example.com." });
  try {
    const res = await searchDomain(c.env as any, rawDomain, { currency: "USD", show_price: true });
    if (!res.ok) return render({ searchError: sanitizeDynadotErrorMessage(res.error || "Search failed."), searchResult: { domain: rawDomain, available: false, error: res.error || "" } as any });
    const data: any = res.data;
    const searchResult = {
      domain: data.domain_name || rawDomain,
      available: String(data.available).toLowerCase() === "yes" || data.available === true,
      premium: data.premium || "no",
      priceList: data.price_list || data.priceList || [],
    };
    return render({ searchResult });
  } catch (e: any) {
    return render({ searchError: sanitizeDynadotErrorMessage(e?.message || "Search failed.") });
  }
});

app.post("/admin/b/:blogId/domains/buy", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  if (!(await tenantHasPaidPlan(c.env, ctx.tenant.id))) return c.text("Domain purchases are available on a paid plan.", 402);
  if (!dynadotConfigured(c.env as any)) return c.text("Domain purchases are not configured.", 503);
  const form = await c.req.formData();
  const domain = String(form.get("domain") ?? "").trim().toLowerCase();
  const contactName = String(form.get("contact_name") ?? "").trim();
  const contactEmail = String(form.get("contact_email") ?? "").trim().toLowerCase();
  const contactPhoneCc = String(form.get("contact_phone_cc") ?? "").trim().replace(/[^0-9]/g, "");
  const contactPhone = String(form.get("contact_phone") ?? "").trim().replace(/[^0-9]/g, "");
  const contactAddress1 = String(form.get("contact_address1") ?? "").trim();
  const contactCity = String(form.get("contact_city") ?? "").trim();
  const contactState = String(form.get("contact_state") ?? "").trim();
  const contactZip = String(form.get("contact_zip") ?? "").trim();
  const contactCountry = String(form.get("contact_country") ?? "").trim().toUpperCase();
  const contactOrg = String(form.get("contact_org") ?? "").trim();
  const privacy = (String(form.get("privacy") ?? "full").toLowerCase() as "off" | "partial" | "full");
  const duration = Math.max(1, Math.min(10, parseInt(String(form.get("duration") ?? "1"), 10) || 1));
  const domains = await loadDomains(c, ctx.tenant.id);
  const dCfg = dynadotCfg(c);
  const render = (opts: any) =>
    c.html(domainsPage(ctx.account, ctx.tenant, domains, domainCfg(c), { dynadotEnabled: dCfg.enabled, isSandbox: dCfg.isSandbox, ...opts }));
  if (!validPurchaseDomain(domain)) return render({ purchaseError: "Enter a valid domain." });
  if (!contactName || !contactEmail || !contactPhone || !contactPhoneCc || !contactAddress1 || !contactCity || !contactZip || !contactCountry) {
    return render({ purchaseError: "Please fill all required contact fields.", searchResult: { domain, available: true } as any });
  }
  if (!/^[A-Z]{2}$/.test(contactCountry)) return render({ purchaseError: "Country must be 2 letters (e.g. US).", searchResult: { domain, available: true } as any });
  if (!["off", "partial", "full"].includes(privacy)) return render({ purchaseError: "Invalid privacy option.", searchResult: { domain, available: true } as any });
  const check = await searchDomain(c.env as any, domain, { currency: "USD", show_price: true }).catch(() => null);
  const available = check?.data ? String((check.data as any).available).toLowerCase() === "yes" || (check.data as any).available === true : false;
  if (check && !check.ok) return render({ purchaseError: sanitizeDynadotErrorMessage(check.error || "Domain not available."), searchResult: { domain, available: false } as any });
  if (!available) return render({ purchaseError: "Domain is no longer available.", searchResult: { domain, available: false } as any });
  const priceList: any[] = (check?.data as any)?.price_list || [];
  const basePriceRaw = priceList[0]?.registration_price ? String(priceList[0].registration_price) : "15.00";
  const basePrice = parseFloat(basePriceRaw);
  const markupPerYear = 2;
  const unitPrice = (Number.isFinite(basePrice) ? basePrice : 15) + markupPerYear;
  const amountCents = Math.round(unitPrice * duration * 100);
  if (!stripeConfigured(c.env as any)) {
    let contactId: number | null = null;
    try {
      const contactRes = await createContact(c.env as any, {
        organization: contactOrg || undefined,
        name: contactName,
        email: contactEmail,
        phone_number: contactPhone,
        phone_cc: contactPhoneCc,
        address1: contactAddress1,
        city: contactCity,
        state: contactState || undefined,
        zip: contactZip,
        country: contactCountry,
      });
      if (!contactRes.ok) return render({ purchaseError: sanitizeDynadotErrorMessage(contactRes.error || "Could not create contact."), searchResult: { domain, available: true, priceList } as any });
      contactId = (contactRes.data as any)?.contact_id;
      if (!contactId) return render({ purchaseError: "Could not create contact (no ID returned).", searchResult: { domain, available: true } as any });
    } catch (e: any) {
      return render({ purchaseError: sanitizeDynadotErrorMessage(e?.message || "Contact creation failed."), searchResult: { domain, available: true } as any });
    }
    try {
      const reg = await dynadotRegisterDomain(c.env as any, domain, {
        duration,
        registrant_contact_id: contactId,
        admin_contact_id: contactId,
        tech_contact_id: contactId,
        billing_contact_id: contactId,
        privacy,
        currency: "USD",
      });
      if (!reg.ok) return render({ purchaseError: sanitizeDynadotErrorMessage(reg.error || "Registration failed."), searchResult: { domain, available: true, priceList } as any });
      const now = Math.floor(Date.now() / 1000);
      let cfHostnameId: string | null = null;
      try {
        const created = await createCustomHostname(c.env as any, domain);
        if (created.ok) cfHostnameId = created.result?.id ?? null;
        else {
          const found = await findCustomHostname(c.env as any, domain);
          const hit = Array.isArray(found.result) ? found.result[0] : null;
          if (hit) cfHostnameId = hit.id ?? null;
        }
      } catch {}
      try {
        await setDnsRecords(c.env as any, domain, {
          dns_main_list: [{ host: "@", type: "CNAME", value: c.env.CNAME_TARGET, ttl: 3600 }],
          ttl: 3600,
          add_dns_to_current_setting: false,
        });
      } catch {}
      await c.env.DB.prepare(
        `INSERT INTO domains (hostname, tenant_id, cf_hostname_id, status, created_at) VALUES (?, ?, ?, 'pending', ?) ON CONFLICT(hostname) DO UPDATE SET tenant_id=excluded.tenant_id, cf_hostname_id=excluded.cf_hostname_id`
      )
        .bind(domain, ctx.tenant.id, cfHostnameId, now)
        .run();
      queueBlogAudit(c, ctx.tenant.id, ctx.account.id, "custom_domain_added", domain + " (purchased via Dynadot)");
      const allDomains = await loadDomains(c, ctx.tenant.id);
      return c.html(
        domainsPage(ctx.account, ctx.tenant, allDomains, domainCfg(c), {
          dynadotEnabled: dCfg.enabled,
          isSandbox: dCfg.isSandbox,
          purchaseNotice: dCfg.isSandbox
            ? `Simulated purchase complete: ${domain} is now in your sandbox account and pending Cloudflare verification.`
            : `Domain ${domain} purchased successfully. Add the CNAME ${domain} → ${c.env.CNAME_TARGET} and check status.`,
        })
      );
    } catch (e: any) {
      return render({ purchaseError: sanitizeDynadotErrorMessage(e?.message || "Registration failed."), searchResult: { domain, available: true, priceList } as any });
    }
  }
  try {
    const origin = new URL(c.req.url).origin;
    const billing = await c.env.DB.prepare("SELECT stripe_customer_id FROM accounts WHERE id = ?").bind(ctx.account.id).first<{ stripe_customer_id?: string | null }>();
    const session = await createDomainCheckoutSession(c.env as any, {
      accountId: ctx.account.id,
      tenantId: ctx.tenant.id,
      email: ctx.account.email,
      customerId: billing?.stripe_customer_id || null,
      domain,
      duration,
      privacy,
      amountCents,
      currency: "USD",
      successUrl: `${origin}/admin/b/${ctx.tenant.public_id}/domains?domain_checkout=success&domain=${encodeURIComponent(domain)}`,
      cancelUrl: `${origin}/admin/b/${ctx.tenant.public_id}/domains?domain_checkout=cancel&domain=${encodeURIComponent(domain)}`,
      contact: { name: contactName, email: contactEmail, phone_cc: contactPhoneCc, phone: contactPhone, address1: contactAddress1, city: contactCity, state: contactState, zip: contactZip, country: contactCountry, org: contactOrg || undefined },
    });
    return c.redirect(session.url, 303);
  } catch (e: any) {
    return render({ purchaseError: sanitizeDynadotErrorMessage(e?.message || "Checkout failed."), searchResult: { domain, available: true, priceList } as any });
  }
});

app.get("/admin/b/:blogId/domains/dns", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  if (!(await tenantHasPaidPlan(c.env, ctx.tenant.id))) return c.text("Custom domains are available on a paid plan.", 402);
  if (!dynadotConfigured(c.env as any)) return c.text("Domain purchases are not configured.", 503);
  const hostname = String(c.req.query("hostname") ?? "").trim().toLowerCase();
  if (!hostname) return c.text("Missing hostname", 400);
  const dCfg = dynadotCfg(c);
  try {
    const [info, dns, ns] = await Promise.all([
      getDomainInfo(c.env as any, hostname).catch(() => null),
      getDnsRecords(c.env as any, hostname).catch(() => null),
      getNameservers(c.env as any, hostname).catch(() => null),
    ]);
    const records: any[] = (dns?.data as any)?.dns_main_list || (dns?.data as any)?.records || [];
    const nameservers: string[] = (ns?.data as any)?.nameserver_list || (ns?.data as any)?.nameservers || [];
    if (dns && !dns.ok) return c.html(dnsPage(ctx.account, ctx.tenant, hostname, { cnameTarget: c.env.CNAME_TARGET }, { error: sanitizeDynadotErrorMessage(dns.error || "Could not load DNS."), raw: dns.data, isSandbox: dCfg.isSandbox }));
    return c.html(dnsPage(ctx.account, ctx.tenant, hostname, { cnameTarget: c.env.CNAME_TARGET }, { records, nameservers, raw: { info: info?.data, dns: dns?.data, ns: ns?.data }, isSandbox: dCfg.isSandbox }));
  } catch (e: any) {
    return c.html(dnsPage(ctx.account, ctx.tenant, hostname, { cnameTarget: c.env.CNAME_TARGET }, { error: sanitizeDynadotErrorMessage(e?.message || "Failed to load DNS."), isSandbox: dCfg.isSandbox }));
  }
});

app.post("/admin/b/:blogId/domains/dns", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  if (!(await tenantHasPaidPlan(c.env, ctx.tenant.id))) return c.text("Domain purchases are available on a paid plan.", 402);
  if (!dynadotConfigured(c.env as any)) return c.text("Domain purchases are not configured.", 503);
  const form = await c.req.formData();
  const hostname = String(form.get("hostname") ?? "").trim().toLowerCase();
  const preset = String(form.get("preset") ?? "");
  const host = preset === "blognice" ? "@" : String(form.get("host") ?? "@").trim() || "@";
  const type = preset === "blognice" ? "CNAME" : String(form.get("type") ?? "CNAME").trim().toUpperCase();
  const value = preset === "blognice" ? c.env.CNAME_TARGET : String(form.get("value") ?? "").trim();
  if (!hostname || !value) return c.html(dnsPage(ctx.account, ctx.tenant, hostname || "unknown", { cnameTarget: c.env.CNAME_TARGET }, { error: "Host and value required.", isSandbox: dynadotCfg(c).isSandbox }));
  const dCfg = dynadotCfg(c);
  try {
    const res = await setDnsRecords(c.env as any, hostname, {
      dns_main_list: [{ host, type: type as any, value, ttl: 3600 }],
      ttl: 3600,
      add_dns_to_current_setting: false,
    });
    if (!res.ok) return c.html(dnsPage(ctx.account, ctx.tenant, hostname, { cnameTarget: c.env.CNAME_TARGET }, { error: sanitizeDynadotErrorMessage(res.error || "DNS update failed."), raw: res.data, isSandbox: dCfg.isSandbox }));
    const dns = await getDnsRecords(c.env as any, hostname).catch(() => null);
    const ns = await getNameservers(c.env as any, hostname).catch(() => null);
    const records: any[] = (dns?.data as any)?.dns_main_list || [];
    const nameservers: string[] = (ns?.data as any)?.nameserver_list || [];
    return c.html(dnsPage(ctx.account, ctx.tenant, hostname, { cnameTarget: c.env.CNAME_TARGET }, { notice: dCfg.isSandbox ? `Simulated DNS update: ${host} ${type} -> ${value}` : `DNS updated: ${host} ${type} -> ${value}`, records, nameservers, raw: dns?.data, isSandbox: dCfg.isSandbox }));
  } catch (e: any) {
    return c.html(dnsPage(ctx.account, ctx.tenant, hostname, { cnameTarget: c.env.CNAME_TARGET }, { error: sanitizeDynadotErrorMessage(e?.message || "DNS update failed."), isSandbox: dCfg.isSandbox }));
  }
});

app.post("/admin/b/:blogId/domains/nameservers", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  if (!(await tenantHasPaidPlan(c.env, ctx.tenant.id))) return c.text("Domain purchases are available on a paid plan.", 402);
  if (!dynadotConfigured(c.env as any)) return c.text("Domain purchases are not configured.", 503);
  const form = await c.req.formData();
  const hostname = String(form.get("hostname") ?? "").trim().toLowerCase();
  const preset = String(form.get("preset") ?? "");
  let nsList: string[] = [];
  if (preset === "dynadot") nsList = [];
  else {
    const raw = String(form.get("nameservers") ?? "").trim();
    nsList = raw.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
  }
  const dCfg = dynadotCfg(c);
  try {
    let res: any;
    if (preset === "dynadot") {
      res = await setNameservers(c.env as any, hostname, []);
      if (!res.ok) return c.html(dnsPage(ctx.account, ctx.tenant, hostname, { cnameTarget: c.env.CNAME_TARGET }, { error: sanitizeDynadotErrorMessage(res.error || "Nameserver reset failed."), isSandbox: dCfg.isSandbox }));
    } else {
      if (nsList.length === 0) return c.html(dnsPage(ctx.account, ctx.tenant, hostname, { cnameTarget: c.env.CNAME_TARGET }, { error: "Enter at least one nameserver or use Reset.", isSandbox: dCfg.isSandbox }));
      if (nsList.length > 10) return c.html(dnsPage(ctx.account, ctx.tenant, hostname, { cnameTarget: c.env.CNAME_TARGET }, { error: "Too many nameservers (max 10).", isSandbox: dCfg.isSandbox }));
      res = await setNameservers(c.env as any, hostname, nsList);
      if (!res.ok) return c.html(dnsPage(ctx.account, ctx.tenant, hostname, { cnameTarget: c.env.CNAME_TARGET }, { error: sanitizeDynadotErrorMessage(res.error || "Nameserver update failed."), isSandbox: dCfg.isSandbox }));
    }
    const [dns, ns] = await Promise.all([
      getDnsRecords(c.env as any, hostname).catch(() => null),
      getNameservers(c.env as any, hostname).catch(() => null),
    ]);
    const records: any[] = (dns?.data as any)?.dns_main_list || [];
    const nameservers: string[] = (ns?.data as any)?.nameserver_list || nsList;
    return c.html(dnsPage(ctx.account, ctx.tenant, hostname, { cnameTarget: c.env.CNAME_TARGET }, { notice: dCfg.isSandbox ? `Simulated nameserver update: ${nsList.join(", ") || "Dynadot default"}` : `Nameservers updated.`, records, nameservers, isSandbox: dCfg.isSandbox }));
  } catch (e: any) {
    return c.html(dnsPage(ctx.account, ctx.tenant, hostname, { cnameTarget: c.env.CNAME_TARGET }, { error: sanitizeDynadotErrorMessage(e?.message || "Nameserver update failed."), isSandbox: dCfg.isSandbox }));
  }
});

app.post("/admin/b/:blogId/domains/renew", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  const denied = requireBlogCapability(c, ctx, "settings.manage");
  if (denied) return denied;
  if (!(await tenantHasPaidPlan(c.env, ctx.tenant.id))) return c.text("Domain purchases are available on a paid plan.", 402);
  if (!dynadotConfigured(c.env as any)) return c.text("Domain purchases are not configured.", 503);
  const form = await c.req.formData();
  const hostname = String(form.get("hostname") ?? "").trim().toLowerCase();
  const duration = Math.max(1, Math.min(10, parseInt(String(form.get("duration") ?? "1"), 10) || 1));
  if (!hostname) return c.text("Missing hostname", 400);
  const dCfg = dynadotCfg(c);
  const domains = await loadDomains(c, ctx.tenant.id);
  const render = (opts: any) => c.html(domainsPage(ctx.account, ctx.tenant, domains, domainCfg(c), { dynadotEnabled: dCfg.enabled, isSandbox: dCfg.isSandbox, ...opts }));
  try {
    const info = await getDomainInfo(c.env as any, hostname).catch(() => null);
    let year = new Date().getUTCFullYear() + 1;
    const exp = (info?.data as any)?.domain_info?.expiration_date || (info?.data as any)?.expiration_date;
    if (exp) {
      const d = new Date(Number(exp));
      if (!isNaN(d.getTime())) year = d.getUTCFullYear();
      if (year < new Date().getUTCFullYear()) year = new Date().getUTCFullYear() + 1;
    }
    const res = await renewDomain(c.env as any, hostname, { duration, year, currency: "USD" });
    if (!res.ok) return render({ error: sanitizeDynadotErrorMessage(res.error || "Renewal failed.") });
    return render({ notice: dCfg.isSandbox ? `Simulated renewal: ${hostname} +${duration}y (year ${year})` : `Renewed ${hostname} for ${duration} year(s).` });
  } catch (e: any) {
    return render({ error: sanitizeDynadotErrorMessage(e?.message || "Renewal failed.") });
  }
});

// Serve an uploaded image from R2. Public, cached hard at the edge (keys are
// unique, so images are immutable). Key is <blogId>/<file>.
app.get("/media/:blogId/:file", async (c) => {
  const key = `${c.req.param("blogId")}/${c.req.param("file")}`;
  const cache = caches.default;
  const cacheKey = new Request(c.req.url, { method: "GET" });

  // Seeks (audio scrubbing) bypass the cache: a ranged 206 must never poison
  // the full-body entry, and vice versa.
  const rangeHeader = c.req.header("range");
  if (rangeHeader) {
    const head = await c.env.MEDIA.head(key);
    if (!head) return new Response("Not found", { status: 404 });
    const size = head.size;
    const slice = parseRange(rangeHeader, size);
    if (!slice) {
      return new Response("Range not satisfiable", {
        status: 416,
        headers: { "content-range": `bytes */${size}`, "accept-ranges": "bytes" },
      });
    }
    const ranged = await c.env.MEDIA.get(key, {
      range: { offset: slice.start, length: slice.end - slice.start + 1 },
    });
    if (!ranged) return new Response("Not found", { status: 404 });
    return new Response(ranged.body, {
      status: 206,
      headers: {
        "content-type": ranged.httpMetadata?.contentType || "application/octet-stream",
        "content-length": String(slice.end - slice.start + 1),
        "content-range": `bytes ${slice.start}-${slice.end}/${size}`,
        "accept-ranges": "bytes",
        "cache-control": "public, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
        etag: ranged.httpEtag,
      },
    });
  }

  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  const obj = await c.env.MEDIA.get(key);
  if (!obj) return new Response("Not found", { status: 404 });

  const res = new Response(obj.body, {
    headers: {
      "content-type": obj.httpMetadata?.contentType || "application/octet-stream",
      "accept-ranges": "bytes",
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      etag: obj.httpEtag,
    },
  });
  c.executionCtx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
});

// --- Subscriptions ---------------------------------------------------------

// A reader subscribes to this blog (resolved by host).
app.post("/subscribe", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant) return c.json({ error: "no blog here" }, 404);

  const form = await c.req.formData().catch(() => null);
  const email = String(form?.get("email") ?? "").trim().toLowerCase();
  const navigate = c.req.header("sec-fetch-mode") === "navigate";
  // Keep this response identical for new, pending, and existing addresses so
  // the endpoint cannot be used to enumerate a blog's subscribers.
  const ok = () =>
    navigate
      ? c.html(
          renderSimplePage(
            tenant,
            "Check your inbox",
            `<p>If that address can receive email, we'll send a confirmation link. Click it to start receiving posts from ${esc(tenant.title)}.</p>`
          )
        )
      : c.json({ ok: true });

  // Invisible bot traps: a filled honeypot or a sub-second submit is a
  // script. Answer exactly like a real signup so the trap stays invisible.
  if (honeypotTripped(form?.get("website"))) return ok();
  if (formSubmittedTooFast(form?.get("bn_ts"), Date.now())) return ok();

  if (!isStrictlyValidEmail(email))
    return navigate
      ? c.html(renderSimplePage(tenant, "Subscribe", `<p>Please enter a valid email address.</p>`), 400)
      : c.json({ error: "Please enter a valid email address." }, 400);

  // Abuse guard: per-IP and per-tenant buckets in signup_rate_limits. Runs
  // before any DB read/write or mail send, and never keys on the email
  // address (attacker-controlled cardinality). Stale buckets are pruned by
  // the scheduled cleanup, not in this hot path.
  const subscribeLimit = await checkSubscribeRateLimit(c, getClientIp(c), tenant.id);
  if (!subscribeLimit.allowed) {
    const retryAfter = String(subscribeLimit.retryAfter ?? 3600);
    if (navigate) {
      const response = c.html(
        renderSimplePage(tenant, "Too many requests", `<p>Too many subscription attempts. Please try again later.</p>`),
        429
      );
      response.headers.set("Retry-After", retryAfter);
      return response;
    }
    return c.json({ error: "Too many subscription attempts. Please try again later." }, 429, { "Retry-After": retryAfter });
  }

  // Bot gate (inert until TURNSTILE_* keys are configured): scripted list
  // submissions cannot mint a token, human readers clear it invisibly.
  if (turnstileApplies(c.env, c.req.header("host") || "", c.env.ROOT_DOMAIN)) {
    const human = await verifyTurnstileToken(c.env, String(form?.get("cf-turnstile-response") ?? ""), getClientIp(c));
    if (!human)
      return navigate
        ? c.html(renderSimplePage(tenant, "Subscribe", `<p>Please complete the verification and try again.</p>`), 400)
        : c.json({ error: "Please complete the verification and try again." }, 400);
  }

  const existing = await c.env.DB.prepare(
    "SELECT 1 FROM subscribers WHERE tenant_id = ? AND email = ? AND confirmed_at IS NOT NULL"
  )
    .bind(tenant.id, email)
    .first();
  if (existing) return ok();

  const now = Math.floor(Date.now() / 1000);
  // Keep a one-day suppression window after the 24-hour link expires. This
  // makes repeated requests for the same address unable to turn the form into
  // an email-spam primitive. Expired rows older than that window are disposable.
  await c.env.DB.prepare("DELETE FROM subscriber_confirmations WHERE expires_at <= ? AND sent_at <= ?")
    .bind(now - 86400, now - 86400).run();
  const pending = await c.env.DB.prepare(
    "SELECT sent_at FROM subscriber_confirmations WHERE tenant_id = ? AND email = ?"
  ).bind(tenant.id, email).first<{ sent_at: number }>();
  if (pending) return ok();

  // Daily circuit breaker: a blog minting hundreds of unconfirmed signups in
  // a day is being worked through an old address list, not discovered by
  // readers. Stop sending for that blog today; the response stays the same.
  const pendingToday = await c.env.DB.prepare(
    "SELECT COUNT(*) AS n FROM subscriber_confirmations WHERE tenant_id = ? AND sent_at > ?"
  ).bind(tenant.id, now - 86400).first<{ n: number }>().catch(() => null);
  if ((pendingToday?.n ?? 0) >= SUBSCRIBE_TENANT_DAILY_PENDING_MAX) return ok();

  // Bounce-outcome circuit breaker: when this blog's recent confirmation
  // mail mostly bounces and rarely confirms, pause sending for the blog.
  if (await isSubscribePaused(c.env.DB, tenant.id, now)) return ok();

  // Never mail an address that has already bounced or complained anywhere on
  // the platform; the queue consumer re-checks this at send time as well.
  const suppressed = await c.env.DB.prepare(
    "SELECT 1 FROM email_suppressions WHERE email = ? LIMIT 1"
  ).bind(email).first().catch(() => null);
  if (suppressed) return ok();

  // Pre-send deliverability: throwaway domains and domains that cannot
  // receive mail (no MX and no A/AAAA, or NXDOMAIN) get no confirmation
  // mail and no pending row. The response is deliberately the same ok() as
  // a real signup, so the form cannot be used as a validation oracle; a
  // DNS outage verdict never blocks a reader.
  const deliverability = await checkSubscribeEmailDeliverability(email);
  if (deliverability !== "deliverable" && deliverability !== "unknown") return ok();

  const rawToken = crypto.randomUUID();
  const tokenHash = await sha256hex(rawToken);
  const origin = publicOrigin(c.env, tenant);
  const confirmUrl = `${origin}/subscribe/confirm?token=${encodeURIComponent(rawToken)}`;
  const job: EmailJobMessage = {
    kind: "email-delivery",
    emailKind: "subscriber-confirmation",
    idempotencyKey: `subscriber-confirmation:${tokenHash}`,
    to: email,
    // Tenant tag so MailNice bounce webhooks can attribute the bounce to
    // this blog, feeding suppression and the bounce-pause circuit breaker.
    tag: String(tenant.id),
    ...subscriberConfirmationEmail({ blogTitle: tenant.title, confirmUrl }),
    senderName: tenant.title,
  };
  const rawSource = String(form?.get("source") ?? form?.get("source_path") ?? "").trim();
  const sourcePath = /^\/(?:$|[^?#]{1,300}$)/.test(rawSource) ? rawSource.slice(0, 300) : "";
  const utmSource = normalizeUtm(String(form?.get("utm_source") ?? ""));
  const utmMedium = normalizeUtm(String(form?.get("utm_medium") ?? ""));
  const utmCampaign = normalizeUtm(String(form?.get("utm_campaign") ?? ""));
  const result = await requestSubscriberConfirmation({
    isConfirmed: async () => Boolean(existing),
    hasPending: async () => Boolean(pending),
    insert: async () => {
      const inserted = await c.env.DB.prepare(
        "INSERT OR IGNORE INTO subscriber_confirmations (tenant_id, email, token_hash, expires_at, sent_at, source_path, utm_source, utm_medium, utm_campaign) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(tenant.id, email, tokenHash, now + 86400, now, sourcePath || null, utmSource || null, utmMedium || null, utmCampaign || null).run();
      return inserted.meta.changes === 1;
    },
    deliver: async () => {
      if (!emailEnabled(c.env)) {
        console.info("Subscriber confirmation link is unavailable because email delivery is not configured", {
          tenantId: tenant.id,
          tokenHashPrefix: tokenHash.slice(0, 12),
        });
        return true;
      }
      if (c.env.EMAIL_QUEUE) {
        await c.env.EMAIL_QUEUE.send(job);
        return true;
      }
      return sendEmail(c.env, job);
    },
    remove: async () => {
      await c.env.DB.prepare("DELETE FROM subscriber_confirmations WHERE token_hash = ?").bind(tokenHash).run();
    },
  });
  if (result === "delivery-failed") {
    console.error("subscriber confirmation delivery failed", { tenantId: tenant.id, email });
    // Keep the response indistinguishable from existing/pending addresses;
    // delivery failures are logged and the row was removed for a later retry.
    return ok();
  }
  try { recordCustomEvent(c.env, tenant.id, { name: "email_subscribe_requested", path: "/", visitor: "", country: "", device: "", browser: "" }); } catch {}
  return ok();
});

app.get("/privacy", (c) => {
  return legalPage(c, privacyPage);
});

function legalPage(c: any, page: string): Response {
  const host = new URL(c.req.url).hostname.toLowerCase();
  if (host !== `www.${c.env.ROOT_DOMAIN}`.toLowerCase()) return c.redirect(`https://www.${c.env.ROOT_DOMAIN}${new URL(c.req.url).pathname}`, 301);
  const currentPath = new URL(c.req.url).pathname;
  const policyItems = [["/policies", "All policies"], ["/privacy", "Privacy"], ["/terms", "Terms"], ["/affiliate-terms", "Affiliate Terms"], ["/cookies", "Cookies"], ["/security", "Security"]] as const;
  const policyNav = `<nav class="policy-nav" aria-label="Policy pages">${policyItems.map(([href, label]) => `<a href="${href}"${currentPath === href ? ' aria-current="page"' : ""}>${label}</a>`).join("")}</nav>`;
  const policyNavMarkup = policyItems.some(([href]) => href === currentPath) ? policyNav : "";
  const consistentTheme = page
    .replaceAll("https://www.blognice.com/", "/")
    .replace("</style>", ".theme-toggle{width:2.35rem;height:2.35rem;display:inline-flex;align-items:center;justify-content:center;border-radius:999px;padding:0;line-height:1}.theme-toggle .moon{display:none}html[data-theme=dark] .theme-toggle .sun{display:none}html[data-theme=dark] .theme-toggle .moon{display:inline}</style>")
    .replace('<button id="theme-toggle" type="button">◐ Theme</button>', '<button id="theme-toggle" class="theme-toggle" type="button" aria-label="Use dark theme" aria-pressed="false" title="Use dark theme"><span class="sun" aria-hidden="true">☀</span><span class="moon" aria-hidden="true">☾</span></button>')
    .replaceAll('href="mailto:security@blognice.com">Security', 'href="/security">Security')
    .replaceAll('href="mailto:privacy@blognice.com">Contact privacy', 'href="/privacy">Privacy')
    .replaceAll('href="mailto:privacy@blognice.com">Contact', 'href="/privacy">Privacy')
    .replace("</style>", "html{scrollbar-gutter:stable}body{overflow-y:scroll}.policy-nav{display:flex;align-items:center;gap:.2rem;min-width:0;overflow-x:auto;scrollbar-width:none;margin:1rem 0 1.5rem;padding:0;font:14px/1.5 var(--sans)}.policy-nav::-webkit-scrollbar{display:none}.policy-nav a{flex:0 0 auto;padding:.5rem .75rem;border-radius:7px;color:var(--muted);font-weight:600;text-decoration:none;white-space:nowrap}.policy-nav a:hover,.policy-nav a:focus-visible{color:var(--ink);background:var(--bg)}.policy-nav a[aria-current=page]{color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,transparent)}:root{--bg:#fdfdfc;--panel:#fff;--ink:#1a1a18;--muted:#6a6a66;--rule:#e4e3de;--accent:#146b54;--accent-ink:#fff;--sans:system-ui,-apple-system,\"Segoe UI\",Roboto,Helvetica,Arial,sans-serif}html[data-theme=dark]{--bg:#161614;--panel:#1e1e1b;--ink:#e9e8e3;--muted:#9a9a93;--rule:#302f2b;--accent:#6fc9a9;--accent-ink:#10241d}body{background:var(--bg);color:var(--ink);font:15px/1.5 var(--sans);-webkit-font-smoothing:antialiased}main,.wrap{width:min(760px,calc(100% - 2rem));max-width:none;margin:0 auto;padding:0 0 5rem}.top,.topbar{min-height:3.5rem;padding:.8rem max(1rem,calc((100vw - 760px)/2));margin-left:calc(50% - 50vw);margin-right:calc(50% - 50vw);border-bottom:1px solid var(--rule);background:var(--panel)}.top a,.topbar a{color:var(--accent)}.topbar + a.meta{display:none}h1,h2,h3{font-family:var(--sans);line-height:1.2}h1{font-size:clamp(2rem,4vw,2.8rem);margin:3rem 0 .8rem}h2{font-size:1.35rem;margin:2.25rem 0 .65rem}h3{font-size:1.05rem;margin:1.35rem 0 .45rem}p,li{max-width:54rem}a{color:var(--accent)}.footer{border-top:1px solid var(--rule);margin:2.5rem auto 0;padding:1.25rem 0 2rem;display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap;color:var(--muted);font:13px/1.5 var(--sans)}.footer a{color:inherit}.footer a:hover,.footer a:focus-visible{color:var(--accent);text-decoration:underline}.footer-links{display:flex;gap:1rem;flex-wrap:wrap}@media(max-width:640px){main,.wrap{width:calc(100% - 2rem)}.footer{align-items:flex-start;flex-direction:column}.footer a{padding:.35rem 0}}</style>")
    .replace('<a href="/privacy">Privacy</a>', '')
    .replace('<h1>', `${policyNavMarkup}<h1>`)
    .replaceAll("© blognice · Pragmatic Online Co., Ltd.", "© 2026 blognice · Pragmatic Online Co., Ltd.")
    .replace("</nav></footer>", '<a href="/privacy#analytics-dialog">Analytics preferences</a></nav></footer>');
  const canonicalFooter = '<footer class="footer"><span>© 2026 blognice · Pragmatic Online Co., Ltd.</span><nav class="footer-links" aria-label="Legal"><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/cookies">Cookies</a><a href="/security">Security</a><a href="/privacy#analytics-dialog">Analytics preferences</a></nav></footer>';
  const withCanonicalShell = consistentTheme.replace(/<footer class="footer">[\s\S]*?<\/footer>/, canonicalFooter);
  const withFounderTerms = page === termsPage
    ? withCanonicalShell.replace('<h2>4. Your content', '<p><strong>Founder pricing:</strong> US$5 per month, billed monthly, or US$36 per year, billed annually, plus applicable taxes. Your subscription renews at the price and billing interval selected for as long as it remains continuously active. If you cancel, allow it to lapse, or switch to another plan, the founder rate ends; a later subscription uses the then-current price. We may offer different prices to later subscribers.</p><h2>4. Your content')
    : withCanonicalShell;
  const withPrivacyPreferences = page === privacyPage
    ? withFounderTerms.replace("</body>", '<script>if(location.hash==="#analytics-dialog"){var analyticsDialog=document.getElementById("analytics-dialog");if(analyticsDialog)analyticsDialog.hidden=false}</script></body>')
    : withFounderTerms;
  return new Response(withPrivacyPreferences, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store, max-age=0" } });
}

app.get("/terms", (c) => legalPage(c, termsPage));
app.get("/affiliate-terms", (c) => legalPage(c, affiliateTermsPage));
app.get("/cookies", (c) => legalPage(c, cookiesPage));
app.get("/security", (c) => legalPage(c, securityPage));
app.get("/policies", (c) => legalPage(c, policiesPage));

app.get("/press", (c) => {
  return new Response(pressPage, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60, s-maxage=300" },
  });
});

app.get("/press/2026-09-blognice-launch", (c) => {
  return new Response(pressLaunchPage, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60, s-maxage=300" },
  });
});

// Paid-ads landing page for Blogger/Blogspot switchers. Fully usable without
// JavaScript (native details/summary FAQ, plain links); the only scripts are
// the funnel-scoped Google tag and JSON-LD. Google click parameters in the URL
// are validated and forwarded into the signup links server-side so attribution
// survives the hop with no client script.
app.get("/blogger-alternative", (c) => {
  const adsParams = parseAdsClickParams(new URL(c.req.url));
  try { recordAdsFunnelEvent(c.env, { name: "landing_view", landing: "/blogger-alternative", detail: adsParams ? "attributed" : "organic" }); } catch {}
  return new Response(injectAdsClickParams(bloggerAlternativePage, adsParams, "/blogger-alternative"), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60, s-maxage=300" },
  });
});

// X Ads funnel page: same static-page pattern, X base pixel baked in. The
// page works without JavaScript; the twclid is forwarded into signup links
// so the stored click id can identify the server-side purchase event.
app.get("/x", (c) => {
  const twclid = parseXClickId(new URL(c.req.url));
  try { recordAdsFunnelEvent(c.env, { name: "landing_view", landing: "/x", detail: twclid ? "attributed" : "organic" }); } catch {}
  return new Response(injectXClickParams(xLandingPage, twclid, "/x"), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60, s-maxage=300" },
  });
});

app.get("/manifesto", (c) => {
  return new Response(manifestoPage, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60, s-maxage=300" },
  });
});

app.get("/affiliate", (c) => {
  return new Response(affiliatePage, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60, s-maxage=300" },
  });
});
app.get("/affiliates", (c) => c.redirect("/affiliate", 301));

app.get("/press/2026-09-blognice-launch.pdf", (c) => c.redirect("/press/2026-09-blognice-launch", 301));
app.get("/blognice-press-release-2026-09-08.pdf", (c) => c.redirect("/press/2026-09-blognice-launch", 301));
app.get("/press/blognice-press-release-2026-09-08.pdf", (c) => c.redirect("/press/2026-09-blognice-launch", 301));
async function serveAssetFromR2(c: any, key: string, filename: string, contentType?: string) {
  const obj = await c.env.ASSETS.get(key);
  if (!obj) return c.notFound();
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  // @ts-ignore
  if (obj.httpEtag) headers.set("etag", obj.httpEtag as string);
  if (contentType) headers.set("content-type", contentType);
  else if (key.endsWith(".zip")) headers.set("content-type", "application/zip");
  else if (key.endsWith(".png")) headers.set("content-type", "image/png");
  else if (key.endsWith(".svg")) headers.set("content-type", "image/svg+xml");
  else if (key.endsWith(".jpg") || key.endsWith(".jpeg")) headers.set("content-type", "image/jpeg");
  else if (key.endsWith(".txt")) headers.set("content-type", "text/plain; charset=utf-8");
  headers.set("content-disposition", `attachment; filename="${filename}"`);
  headers.set("cache-control", "public, max-age=3600");
  return new Response(obj.body as any, { headers });
}
app.get("/blognice-press-kit.zip", (c) => serveAssetFromR2(c, "blognice-press-kit.zip", "blognice-press-kit.zip", "application/zip"));
app.get("/press/blognice-press-kit.zip", (c) => serveAssetFromR2(c, "blognice-press-kit.zip", "blognice-press-kit.zip", "application/zip"));
app.get("/blognice-press-kit-v2.zip", (c) => serveAssetFromR2(c, "blognice-press-kit-v2.zip", "blognice-press-kit-v2.zip", "application/zip"));
app.get("/press/blognice-press-kit-v2.zip", (c) => serveAssetFromR2(c, "blognice-press-kit-v2.zip", "blognice-press-kit-v2.zip", "application/zip"));
app.get("/press-kit.zip", (c) => serveAssetFromR2(c, "press-kit.zip", "press-kit.zip", "application/zip"));
app.get("/press-kit", (c) => c.redirect("/press", 301));
app.get("/newsroom", (c) => c.redirect("/press", 301));
app.get("/assets/*", async (c) => {
  const raw = c.req.path;
  let key: string = "";
  try { key = (c.req.param("*") as string) || ""; } catch {}
  if (!key) key = raw.replace(/^\/assets\//, "");
  if (!key || key.includes("..") || key.startsWith("/")) return c.notFound();
  const filename = key.split("/").pop() || key;
  return serveAssetFromR2(c, key, filename);
});

// OpenAI plugin domain verification: the submission portal issues a challenge
// token that must be served verbatim at /.well-known/openai-apps-challenge.
// Set OPENAI_APPS_CHALLENGE_TOKEN only while verifying; otherwise 404.
app.get("/.well-known/openai-apps-challenge", (c) => {
  const token = String(c.env?.OPENAI_APPS_CHALLENGE_TOKEN || "").trim();
  if (!token) return c.text("Not found", 404);
  return c.text(token, 200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
});
app.get("/.well-known/security.txt", (c) => {
  const host = new URL(c.req.url).hostname.toLowerCase();
  if (host !== `www.${c.env.ROOT_DOMAIN}`.toLowerCase()) return c.redirect(`https://www.${c.env.ROOT_DOMAIN}/.well-known/security.txt`, 301);
  return c.text("Contact: mailto:security@blognice.com\nPolicy: https://www.blognice.com/security\nPreferred-Languages: en, th\nExpires: 2027-08-08T00:00:00Z\n", 200, { "cache-control": "public, max-age=86400" });
});

async function subscriberConfirmation(c: Context<{ Bindings: Bindings }>, rawToken: string) {
  if (!rawToken || rawToken.length > 100) return c.text("This confirmation link is invalid or has expired.", 400);
  const now = Math.floor(Date.now() / 1000);
  const row = await c.env.DB.prepare(
    "SELECT tenant_id, email, source_path, utm_source, utm_medium, utm_campaign FROM subscriber_confirmations WHERE token_hash = ? AND expires_at > ?"
  ).bind(await sha256hex(rawToken), now).first<{ tenant_id: number; email: string; source_path: string | null; utm_source: string | null; utm_medium: string | null; utm_campaign: string | null }>();
  if (!row) return c.text("This confirmation link is invalid or has expired.", 400);
  const tenant = await tenantById(c.env, row.tenant_id);
  if (!tenant) return c.text("This confirmation link is invalid or has expired.", 404);
  let unsubscribeToken = "";
  const confirmation = await applySubscriberConfirmation({
    method: c.req.method,
    lookup: async () => true,
    insert: async () => {
      unsubscribeToken = crypto.randomUUID();
      const inserted = await c.env.DB.prepare(
        "INSERT OR IGNORE INTO subscribers (tenant_id, email, token, created_at, confirmed_at, source_path, utm_source, utm_medium, utm_campaign) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(row.tenant_id, row.email, unsubscribeToken, now, now, row.source_path || null, row.utm_source || null, row.utm_medium || null, row.utm_campaign || null).run();
      return inserted.meta.changes === 1;
    },
    remove: async () => {
      await c.env.DB.prepare("DELETE FROM subscriber_confirmations WHERE token_hash = ?").bind(await sha256hex(rawToken)).run();
    },
  });
  if (confirmation === "preview") {
    return c.html(renderSimplePage(tenant, "Confirm subscription", `<p>Confirm that you want to receive new posts from ${esc(tenant.title)} by email.</p><form method="post" action="/subscribe/confirm"><input type="hidden" name="token" value="${esc(rawToken)}"><button type="submit" style="font:inherit;background:var(--accent);color:#fff;border:none;border-radius:6px;padding:.6rem 1.1rem;cursor:pointer">Confirm subscription</button></form>`));
  }
  if (confirmation === "confirmed") {
    const origin = publicOrigin(c.env, tenant);
    const unsub = `${origin}/unsubscribe/${unsubscribeToken}`;
    const manageUrl = subscriptionManageUrl(c.env, await subscriptionManageToken(c.env, row.email));
    const welcome: EmailJobMessage = {
      kind: "email-delivery",
      emailKind: "subscription-welcome",
      idempotencyKey: `subscriber-welcome:${tenant.id}:${row.email}`,
      to: row.email,
      tag: String(tenant.id),
      senderName: tenant.title,
      ...subscriberWelcomeEmail({ blogTitle: tenant.title, unsubscribeUrl: unsub, manageUrl }),
    };
    if (emailEnabled(c.env) && c.env.EMAIL_QUEUE) c.executionCtx.waitUntil(c.env.EMAIL_QUEUE.send(welcome));
    else if (emailEnabled(c.env)) c.executionCtx.waitUntil(sendEmail(c.env, welcome).then(() => {}));
    try { recordCustomEvent(c.env, tenant.id, { name: "email_subscribed", path: "/", visitor: "", country: "", device: "", browser: "" }); } catch {}
  }
  return c.html(renderSimplePage(tenant, "Subscription confirmed", `<p>You're now subscribed to ${esc(tenant.title)}. New posts will arrive in your inbox.</p>`));
}

app.get("/subscribe/confirm", (c) => subscriberConfirmation(c, String(c.req.query("token") || "")));
app.post("/subscribe/confirm", async (c) => {
  const form = await c.req.formData().catch(() => null);
  return subscriberConfirmation(c, String(form?.get("token") || ""));
});

function subscriptionManagePage(email: string, subscriptions: Array<{ id: number; title: string; slug: string; custom_domain?: string | null }>, token: string, message = ""): string {
  const rows = subscriptions.length
    ? subscriptions.map((subscription) => `<label style="display:block;padding:.7rem 0;border-bottom:1px solid #e3e7dd"><input type="checkbox" name="subscription" value="${subscription.id}" checked> <strong>${esc(subscription.title)}</strong><br><small style="color:#687064;margin-left:1.5rem">${esc(subscription.custom_domain || `${subscription.slug}.blognice.com`)}</small></label>`).join("")
    : `<p>You are not subscribed to any blognice blogs.</p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Manage subscriptions · blognice</title><style>body{margin:0;background:#f7f8f3;color:#171914;font:16px/1.6 system-ui,-apple-system,Segoe UI,sans-serif}.card{max-width:620px;margin:8vh auto;padding:2rem;background:#fff;border:1px solid #dfe4da;border-radius:10px}h1{margin-top:0}small,.muted{color:#687064}.btn{margin-top:1.2rem;padding:.65rem 1rem;border:1px solid #dfe4da;border-radius:6px;background:#171914;color:#fff;font:inherit;cursor:pointer}.notice{padding:.7rem;background:#eaf4e8;border-radius:6px}</style></head><body><main class="card"><p class="muted">blognice</p><h1>Manage subscriptions</h1><p>Subscriptions for <strong>${esc(email)}</strong></p>${message ? `<p class="notice">${esc(message)}</p>` : ""}<form method="post" action="/manage-subscriptions/${esc(token)}">${rows}${subscriptions.length ? `<button class="btn" type="submit">Save preferences</button>` : ""}</form></main></body></html>`;
}

async function processEmailFanout(env: Bindings, job: EmailFanoutMessage): Promise<void> {
  if (!env.EMAIL_QUEUE) throw new Error("Email queue is not configured.");
  const tenant = await tenantById(env, job.tenantId);
  if (!tenant) return;
  const post = await tenantDb(env, tenant).prepare(
    "SELECT title, body_md, featured_image_key, author_name, author_visible, created_at FROM posts WHERE tenant_id = ? AND slug = ? AND published = 1"
  ).bind(tenant.id, job.postSlug).first<{ title: string; body_md: string; featured_image_key?: string | null; author_name?: string | null; author_visible?: number; created_at: number }>();
  if (!post) return;
  const subscribers = await env.DB.prepare("SELECT id, email, token FROM subscribers WHERE tenant_id = ? AND confirmed_at IS NOT NULL AND id > ? ORDER BY id LIMIT 100")
    .bind(job.tenantId, job.afterId).all<{ id: number; email: string; token: string }>();
  const origin = publicOrigin(env, tenant);
  const postUrl = `${origin}/${job.postSlug}`;
  const imageUrl = post.featured_image_key ? `${origin}/media/${post.featured_image_key}` : "";
  const excerpt = post.body_md.replace(/```[\s\S]*?```/g, " ").replace(/^[=\-]{3,}\s*$/gm, " ").replace(/[#>*_`\[\]()>=-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 220);
  const author = post.author_visible && post.author_name ? `By ${post.author_name}` : "";
  const publishedLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(new Date(post.created_at * 1000));
  const deliveries: EmailJobMessage[] = [];
  for (const subscriber of subscribers.results) {
    try { const sup = await env.DB.prepare("SELECT 1 FROM email_suppressions WHERE email = ? LIMIT 1").bind(subscriber.email.toLowerCase()).first(); if (sup) continue; } catch {}
    const unsub = `${origin}/unsubscribe/${subscriber.token}`;
    const manageUrl = subscriptionManageUrl(env, await subscriptionManageToken(env, subscriber.email));
    deliveries.push({
      kind: "email-delivery",
      idempotencyKey: `post:${job.campaignId}:${subscriber.id}`,
      subscriberId: subscriber.id,
      to: subscriber.email,
      tag: String(job.tenantId),
      senderName: tenant.title,
      ...postNotificationEmail({ blogTitle: tenant.title, postTitle: job.postTitle, postUrl, imageUrl, authorLabel: author || undefined, publishedLabel, readingMinutes: Math.max(1, Math.ceil(post.body_md.split(/\s+/).filter(Boolean).length / 200)), excerpt, unsubscribeUrl: unsub, manageUrl }),
    });
  }
  if (deliveries.length) await env.EMAIL_QUEUE.sendBatch(deliveries.map((body) => ({ body })));
  if (subscribers.results.length === 100) await env.EMAIL_QUEUE.send({ ...job, afterId: subscribers.results[subscribers.results.length - 1].id });
}

async function processPushFanout(env: Bindings, job: PushFanoutMessage): Promise<void> {
  if (!env.PUSH_QUEUE) throw new Error("Browser push queue is not configured.");
  const tenant = await tenantById(env, job.tenantId);
  if (!tenant) return;
  if (!tenant.browser_push_enabled) return;
  if (!pushConfigured(env)) throw new Error("Browser push is enabled but VAPID configuration is missing.");
  const campaign = await env.DB.prepare("SELECT post_slug, post_title, post_excerpt, max_subscription_id, status FROM push_campaigns WHERE campaign_id = ? AND tenant_id = ? AND topic = 'new-post'").bind(job.campaignId, tenant.id).first<{ post_slug: string; post_title: string; post_excerpt: string; max_subscription_id: number; status: string }>();
  if (!campaign || campaign.status === "completed" || campaign.status === "failed" || campaign.status === "retry-exhausted") return;
  const subscriptions = await env.DB.prepare("SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE tenant_id = ? AND topic = 'new-post' AND id > ? AND id <= ? ORDER BY id LIMIT 50")
    .bind(tenant.id, job.afterId, campaign.max_subscription_id).all<{ id: number; endpoint: string; p256dh: string; auth: string }>();
  const payload: PushPayload = {
    title: `New post on ${tenant.title}`,
    body: `${campaign.post_title}${campaign.post_excerpt ? ` — ${campaign.post_excerpt}` : ""}`,
    url: `${publicOrigin(env, tenant)}/${campaign.post_slug}`,
    tag: `blognice-post-${campaign.post_slug}`,
  };
  let lastId = job.afterId;
  let retryableFailure = false;
  let campaignFailure = false;
  for (const subscription of subscriptions.results) {
    lastId = subscription.id;
    const now = Math.floor(Date.now() / 1000);
    await env.DB.prepare("INSERT OR IGNORE INTO push_deliveries (campaign_id, subscription_id, status, attempts) VALUES (?, ?, 'pending', 0)").bind(job.campaignId, subscription.id).run();
    const claim = await env.DB.prepare("UPDATE push_deliveries SET status = 'claimed', claimed_at = ?, attempts = attempts + 1 WHERE campaign_id = ? AND subscription_id = ? AND (status = 'pending' OR (status = 'claimed' AND claimed_at < ?))").bind(now, job.campaignId, subscription.id, now - 300).run();
    if (claim.meta.changes !== 1) continue;
    try {
      const status = await sendBrowserPush(env, { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } }, payload);
      const disposition = classifyPushDelivery(status);
      if (disposition === "sent") {
        await env.DB.prepare("UPDATE push_deliveries SET status = 'sent', sent_at = ? WHERE campaign_id = ? AND subscription_id = ?").bind(Math.floor(Date.now() / 1000), job.campaignId, subscription.id).run();
        await env.DB.prepare("UPDATE push_subscriptions SET last_success_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?").bind(Math.floor(Date.now() / 1000), Math.floor(Date.now() / 1000), subscription.id, tenant.id).run();
        try { recordCustomEvent(env as any, tenant.id, { name: "push_delivered", path: "/" + job.postSlug, visitor: "", country: "", device: "", browser: "" }); } catch {}
      } else if (disposition === "expired") await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ? AND tenant_id = ?").bind(subscription.id, tenant.id).run();
    } catch (error) {
      const status = Number((error as { statusCode?: number }).statusCode || 0);
      const disposition = classifyPushDelivery(status);
      if (disposition === "expired") await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ? AND tenant_id = ?").bind(subscription.id, tenant.id).run();
      else if (disposition === "retry") {
        retryableFailure = true;
        await env.DB.prepare("UPDATE push_deliveries SET status = 'pending', claimed_at = NULL WHERE campaign_id = ? AND subscription_id = ?").bind(job.campaignId, subscription.id).run();
      } else if (disposition === "campaign-failed") {
        campaignFailure = true;
        await env.DB.prepare("UPDATE push_deliveries SET status = 'dead' WHERE campaign_id = ? AND subscription_id = ?").bind(job.campaignId, subscription.id).run();
      } else await env.DB.prepare("UPDATE push_deliveries SET status = 'dead' WHERE campaign_id = ? AND subscription_id = ?").bind(job.campaignId, subscription.id).run();
    }
  }
  if (campaignFailure) {
    await env.DB.prepare("UPDATE push_campaigns SET status = 'failed', completed_at = NULL WHERE campaign_id = ? AND tenant_id = ?").bind(job.campaignId, tenant.id).run();
    return;
  }
  if (retryableFailure) throw new Error("One or more browser push deliveries are retryable.");
  if (subscriptions.results.length === 50) await env.PUSH_QUEUE.send({ ...job, afterId: lastId });
  else await env.DB.prepare("UPDATE push_campaigns SET status = 'completed', completed_at = ? WHERE campaign_id = ? AND tenant_id = ? AND status = 'pending'").bind(Math.floor(Date.now() / 1000), job.campaignId, tenant.id).run();
}

// Stale drafts whose authors never confirmed: invisible everywhere, but
// delete them so abandoned addresses don't accumulate rows.
export async function cleanupUnverifiedComments(env: Bindings, now: number): Promise<void> {
  let shards: { shard: string }[] = [{ shard: "primary" }];
  try {
    shards = (await env.DB.prepare("SELECT DISTINCT shard FROM tenants WHERE deleted_at IS NULL").all<{ shard: string }>()).results;
  } catch { /* fall through to primary */ }
  const seen = new Set<string>();
  for (const row of shards) {
    if (!row?.shard || seen.has(row.shard)) continue;
    seen.add(row.shard);
    try {
      const db = tenantDb(env, { shard: row.shard } as Tenant);
      await db.prepare("DELETE FROM comments WHERE status = 'unverified' AND created_at < ?").bind(now - COMMENT_TOKEN_TTL).run();
    } catch { /* next shard */ }
  }
}

// Publish scheduled posts whose time has come. Runs on the per-minute cron
// (plus the daily tick as a backstop). Due rows are claimed with a guarded
// UPDATE so overlapping ticks — or a tick racing a manual publish — publish
// each post exactly once; after the claim the post takes the same side-effect
// path as a manual publish (purge, IndexNow, one subscriber campaign, one
// push campaign). Never throws: per-post failures are isolated so one bad
// row can't block the rest of the tick.
export async function publishDueScheduledPosts(env: Bindings, now: number): Promise<number> {
  let shards: { shard: string }[] = [{ shard: "primary" }];
  try {
    shards = (await env.DB.prepare("SELECT DISTINCT shard FROM tenants WHERE deleted_at IS NULL").all<{ shard: string }>()).results;
  } catch { /* fall through to primary */ }
  const seen = new Set<string>();
  let published = 0;
  for (const row of shards) {
    if (!row?.shard || seen.has(row.shard)) continue;
    seen.add(row.shard);
    let db: D1Database;
    try {
      db = tenantDb(env, { shard: row.shard } as Tenant);
      await ensurePostsScheduledColumn(db);
    } catch { continue; }
    let due: { id: number; tenant_id: number; slug: string; title: string }[];
    try {
      due = (await db.prepare(
        "SELECT id, tenant_id, slug, title FROM posts WHERE published = 0 AND scheduled_at IS NOT NULL AND scheduled_at <= ? ORDER BY scheduled_at ASC LIMIT 100"
      ).bind(now).all<{ id: number; tenant_id: number; slug: string; title: string }>()).results;
    } catch { continue; }
    for (const post of due) {
      try {
        // Soft-deleted blogs read as gone: their scheduled posts stay drafts.
        const tenant = await tenantById(env, post.tenant_id);
        if (!tenant) continue;
        const claim = await tenantDb(env, tenant).prepare(
          "UPDATE posts SET published = 1, scheduled_at = NULL, updated_at = ? WHERE id = ? AND tenant_id = ? AND published = 0 AND scheduled_at IS NOT NULL AND scheduled_at <= ?"
        ).bind(now, post.id, tenant.id, now).run();
        if (claim.meta.changes !== 1) continue;
        published++;
        try { await purgeTenant(env, tenant, ["/", "/" + post.slug, "/sitemap.xml"]); } catch {}
        try {
          if (env.INDEXNOW_QUEUE && env.INDEXNOW_MASTER_SECRET) {
            const origin = publicOrigin(env, tenant);
            const urls = Array.from(new Set(["/", "/" + post.slug].map((path) => `${origin}${path}`)));
            await env.INDEXNOW_QUEUE.send({ kind: "indexnow", urls });
          }
        } catch {}
        try { await queueSubscriberNotificationOnce(env, tenant, post.id, { slug: post.slug, title: post.title }); } catch {}
        try { await queueBrowserPushNotificationOnce(env, tenant, post.id, { slug: post.slug, title: post.title }); } catch {}
      } catch (error) {
        console.error(JSON.stringify({ message: "scheduled publish failed", postId: post.id, error: error instanceof Error ? error.message : String(error) }));
      }
    }
  }
  return published;
}

async function cleanupPushState(env: Bindings): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM push_subscription_limits WHERE window_start < ?").bind(now - 172800),
    env.DB.prepare("DELETE FROM push_deliveries WHERE sent_at IS NOT NULL AND sent_at < ?").bind(now - 2592000),
    env.DB.prepare("DELETE FROM push_subscriptions WHERE (last_success_at IS NOT NULL AND last_success_at < ?) OR (last_success_at IS NULL AND updated_at < ?) OR (tenant_id IN (SELECT id FROM tenants WHERE browser_push_enabled = 0) AND updated_at < ?)").bind(now - 7776000, now - 7776000, now - 2592000),
    // Rate-limit buckets (signup, login, subscribe) roll over in place via
    // window_start; this drops buckets idle for over a day so the hot paths
    // never pay for a full-table scan per request.
    env.DB.prepare("DELETE FROM signup_rate_limits WHERE window_start < ?").bind(now - 86400),
  ]);
}

async function processEmailJob(env: Bindings, job: EmailJobMessage): Promise<void> {
  if (job.to) {
    try { const suppressed = await env.DB.prepare("SELECT 1 FROM email_suppressions WHERE email = ? LIMIT 1").bind(job.to.toLowerCase()).first(); if (suppressed) return; } catch {}
  }
  if (job.subscriberId != null) {
    const active = await env.DB.prepare("SELECT id FROM subscribers WHERE id = ? AND confirmed_at IS NOT NULL").bind(job.subscriberId).first();
    if (!active) return;
  }
  const existing = await env.DB.prepare("SELECT status FROM email_delivery_log WHERE idempotency_key = ?")
    .bind(job.idempotencyKey).first<{ status: string }>();
  if (existing?.status === "sent") return;
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare(
    `INSERT INTO email_delivery_log (idempotency_key, status, recipient, kind, created_at)
     VALUES (?, 'pending', ?, ?, ?)
     ON CONFLICT(idempotency_key) DO UPDATE SET status = 'pending'`
  ).bind(job.idempotencyKey, job.to, job.emailKind || "post-notification", now).run();
  if (!await sendEmail(env, { ...job, tag: (job as any).tag } as any)) throw new Error("transactional email provider rejected the message");
  await env.DB.prepare("UPDATE email_delivery_log SET status = 'sent', sent_at = ? WHERE idempotency_key = ?")
    .bind(Math.floor(Date.now() / 1000), job.idempotencyKey).run();
}

app.get("/manage-subscriptions/:token", async (c) => {
  const token = c.req.param("token");
  const identity = await c.env.DB.prepare("SELECT email FROM subscription_manage_tokens WHERE token = ?")
    .bind(token).first<{ email: string }>();
  if (!identity) return c.html(subscriptionManagePage("unknown address", [], token, "This link is invalid or has expired."), 404);
  const subscriptions = await c.env.DB.prepare("SELECT s.id, t.title, t.slug, t.custom_domain FROM subscribers s JOIN tenants t ON t.id = s.tenant_id WHERE s.email = ? AND s.confirmed_at IS NOT NULL ORDER BY t.title")
    .bind(identity.email).all<{ id: number; title: string; slug: string; custom_domain?: string | null }>();
  return c.html(subscriptionManagePage(identity.email, subscriptions.results, token));
});

app.get("/admin/b/:blogId/audit", async (c) => {
  const ctx = await blogContext(c);
  if ("redirect" in ctx) return c.redirect(ctx.redirect);
  if ("suspended" in ctx) return suspendedResponse(c, ctx.account);
  if (!(await tenantHasPaidPlan(c.env, ctx.tenant.id)))
    return c.html(auditPage(ctx.account, ctx.tenant, [], { paid: false }), 402);
  try {
    const raw = String(c.req.query("page") || "1");
    const parsed = Number(raw);
    const page = Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 10_000_000 ? parsed : 1;
    const { entries, hasMore } = await auditReport(c.env, ctx.tenant.id, 90, page, 50);
    return c.html(auditPage(ctx.account, ctx.tenant, entries, { paid: true, page, hasMore }));
  } catch (error) {
    console.error("audit report failed", error);
    return c.html(auditPage(ctx.account, ctx.tenant, null, { error: "Audit log could not be loaded. Please try again shortly.", paid: true }), 502);
  }
});

// Confirmation shown after Stripe Checkout redirects back. The Google Ads
// conversion scripts render ONLY when the caller passes a freshly claimed
// conversion — never on refresh, failure, or for unattributed accounts.
function billingSuccessPage(
  account: Account,
  opts: { trialDays?: number | null; alreadyActive?: boolean; conversion?: { valueMinor: number; currency: string; transactionId: string } | null; xConversion?: { valueMinor: number; currency: string; transactionId: string } | null },
): string {
  const conversionScripts = [
    opts.conversion ? `${adsBaseTag()}\n${adsConversionScript(opts.conversion)}` : "",
    opts.xConversion ? `${xAdsBaseTag()}\n${xAdsConversionScript(opts.xConversion)}` : "",
  ].filter(Boolean).join("\n");
  const headline = opts.trialDays ? "Your trial has started" : "Subscription confirmed";
  const body = opts.trialDays
    ? `<div class="notice">Trial started: ${opts.trialDays} days free, then your plan begins. Cancel anytime before day ${opts.trialDays}.</div>`
    : opts.alreadyActive
      ? `<div class="notice">Your Pro subscription is active.</div>`
      : `<div class="notice">Payment confirmed. Pro access unlocks as soon as Stripe's confirmation lands — usually within seconds.</div>`;
  return shell(
    "Subscription confirmed — blognice",
    `<div class="page narrow">
      <h1>${headline}</h1>
      ${body}
      <p>Up to five blogs, AI features, collaborators, custom domains, and API access are included.</p>
      <div class="actions">
        <a class="btn" href="/admin">View your blogs</a>
        <a class="btn ghost" href="/admin/billing">Billing details</a>
      </div>
    </div>${conversionScripts}`,
    account,
  );
}

function billingPage(
  account: Account,
  billing: any,
  message = "",
  credits?: { used: number; allowance: number },
  prices?: { monthly?: string; yearly?: string },
  cryptoReady = false,
  attributed = false,
): string {
  const status = String(billing.billing_status || "inactive");
  const stripeActive = ["active", "trialing", "past_due"].includes(status);
  const cryptoActive = Number(billing.crypto_paid_through || 0) > Math.floor(Date.now() / 1000);
  const vipActive = Number(billing.vip_granted_at || 0) > 0 && (billing.vip_expires_at == null || Number(billing.vip_expires_at) > Math.floor(Date.now() / 1000));
  const active = stripeActive || cryptoActive || vipActive;
  const vipExpiryLabel = vipActive ? (billing.vip_expires_at ? ` · valid through ${new Date(Number(billing.vip_expires_at) * 1000).toLocaleDateString()}` : ` · lifetime`) : "";
  const cryptoPriceMinor = affiliateAnnualPriceMinor(attributed, NOWPAYMENTS_ANNUAL_USD * 100);
  const allowance = Math.max(0, Number(credits?.allowance || AI_MONTHLY_CREDITS));
  const used = Math.min(allowance, Math.max(0, Number(credits?.used || 0)));
  const remaining = allowance - used;
  const period = aiCreditPeriod();
  const [periodYear, periodMonth] = period.split("-").map(Number);
  const resetDate = Number.isFinite(periodYear) && Number.isFinite(periodMonth)
    ? new Date(Date.UTC(periodYear, periodMonth, 1)).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    : "the start of next month";
  const term = billing.billing_price_id === prices?.monthly ? "monthly" : billing.billing_price_id === prices?.yearly ? "yearly" : "";
  const renewal = billing.billing_period_end
    ? `${billing.billing_cancel_at_period_end ? "Ends" : "Renews"} ${new Date(Number(billing.billing_period_end) * 1000).toLocaleDateString()}`
    : "";
  const check = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="m5 13 4 4L19 7"/></svg>`;
  const freeFeatures = ["One blognice blog", "blognice subdomain", "Editor, publishing, and images", "RSS, themes, tags, and basic metrics"];
  // Free plan remains the default until a provider confirms payment.
  const proFeatures = ["Up to five blogs", "AI Markdown formatting, image generation, and audio narration", "Collaborators and authors", "Custom domains and favicons", "API access"];
  const features = (items: string[]) => `<ul class="billing-features">${items.map((item) => `<li>${check}${esc(item)}</li>`).join("")}</ul>`;
  const checkout = (plan: "monthly" | "yearly", label: string, cls = "") => `<form method="post" action="/admin/billing/checkout"><input type="hidden" name="plan" value="${plan}"><button class="billing-btn ${cls}" type="submit">${label}</button></form>`;
  const portal = `<form method="post" action="/admin/billing/portal"><button class="billing-btn billing-btn-solid" type="submit">Manage billing in Stripe</button></form>`;
  const vipNotice = vipActive ? `<div class="billing-notice" style="background:#fef9e7;border-color:#f5e6a3"><strong>VIP access</strong> — gifted membership, equivalent to Pro${esc(vipExpiryLabel)}.${billing.vip_reason ? ` <span class="muted">${esc(billing.vip_reason)}</span>` : ""}</div>` : "";
  const statusNotice = vipNotice || (status === "past_due"
    ? `<div class="billing-alert"><strong>Payment needs attention.</strong> Your Pro features remain available temporarily, but update your payment method in Stripe to avoid interruption.${billing.stripe_customer_id ? `<div class="billing-alert-action">${portal.replace("Manage billing in Stripe", "Fix payment in Stripe")}</div>` : ""}</div>`
    : message ? `<div class="billing-notice">${esc(message)}</div>` : "");
  const cryptoExpiry = cryptoActive ? new Date(Number(billing.crypto_paid_through) * 1000).toLocaleDateString() : "";
  const billingAction = vipActive ? "" : stripeActive ? portal : "";
  const trialEligibleForPage = !(Number((billing as any)?.trial_used_at || 0) > 0);
  const trialNote = !active && trialEligibleForPage
    ? `<p class="billing-notice">Try Pro free for ${TRIAL_PERIOD_DAYS} days. Add a card today, pay nothing now — your plan begins only if you stay past day ${TRIAL_PERIOD_DAYS}. Cancel anytime.</p>`
    : "";
  // const billingAction = stripeActive ? portal : ""
  const usage = active ? `<section class="billing-section billing-usage"><div class="billing-section-head"><h2>AI usage</h2><span>Resets ${esc(resetDate)}</span></div><div class="billing-usage-stat"><div class="billing-usage-icon">✦</div><div><strong>${remaining.toLocaleString()} of ${allowance.toLocaleString()}</strong><span>credits remaining this month</span></div></div><div class="billing-track"><div style="width:${allowance ? Math.round(used / allowance * 100) : 0}%"></div></div><div class="billing-bar-labels"><span>${used.toLocaleString()} used</span><span>${remaining.toLocaleString()} remaining</span></div><p class="billing-muted">Images use 3 credits. Audio narration uses credits based on word count.</p></section>` : "";
  const freeCard = `<article class="billing-plan ${!active ? "billing-current" : ""}"><div class="billing-plan-name">Free</div><div class="billing-price">$0</div>${!active ? `<span class="billing-current-badge">${check} Current plan</span>` : ""}<div class="billing-includes">What's included</div>${features(freeFeatures)}${!active ? `<span class="billing-plan-foot">This is your plan today</span>` : vipActive ? `<span class="billing-plan-foot">${check} Included with VIP</span>` : ""}</article>`;
  const monthlyCard = `<article class="billing-plan ${vipActive ? "billing-current" : stripeActive && term === "monthly" ? "billing-current" : ""}"><div class="billing-plan-name">${vipActive ? "VIP" : "blognice pro monthly"}</div><div class="billing-price">${vipActive ? "VIP" : "$5 <small>/ month</small>"}</div><p class="billing-sub">${vipActive ? "Gifted membership · equivalent to Pro" : "Founding member price · billed monthly, cancel any time"}</p><div class="billing-includes">Everything in Free, plus</div>${features(proFeatures)}${vipActive ? `<span class="billing-current-badge">${check} VIP active${esc(vipExpiryLabel)}</span><span class="billing-plan-foot">Your VIP includes all Pro features</span>` : stripeActive && term === "monthly" ? `<span class="billing-plan-foot">${check} Current plan${renewal ? ` · ${esc(renewal)}` : ""}</span>` : stripeActive ? `<span class="billing-plan-foot">Plan changes are managed in Stripe</span>` : cryptoActive ? `<span class="billing-plan-foot">Available with your crypto plan</span>` : checkout("monthly", "Choose $5/month", "billing-btn-dark")}</article>`;
  const yearlyCard = `<article class="billing-plan billing-featured ${vipActive ? "" : stripeActive && term === "yearly" ? "billing-current" : ""}"><span class="billing-ribbon">${vipActive ? "VIP" : "Founding price"}</span><div class="billing-plan-name">${vipActive ? "VIP" : "blognice pro yearly"}</div><div class="billing-price">${vipActive ? "VIP" : "$36 <small>/ year</small>"}</div><p class="billing-sub">${vipActive ? "Gifted membership · equivalent to Pro" : "Founding member price · just <b>$3/month</b>, billed annually"}</p><div class="billing-includes">Everything in Free, plus</div>${features(proFeatures)}${vipActive ? `<span class="billing-plan-foot">Covered by VIP — no payment needed</span>` : stripeActive && term === "yearly" ? `<span class="billing-plan-foot">${check} Current plan${renewal ? ` · ${esc(renewal)}` : ""}</span>` : stripeActive ? `<span class="billing-plan-foot">Plan changes are managed in Stripe</span>` : cryptoActive ? `<span class="billing-plan-foot">Available with your crypto plan</span>` : checkout("yearly", "Lock in $36/year", "billing-btn-green")}</article>`;
  // Keep literal for test: billing-ribbon">Founding price
  const cryptoOption = cryptoActive
    ? `<div class="crypto-option crypto-option-active">${check} Crypto plan active · valid through ${esc(cryptoExpiry)}</div>`
    : stripeActive
      ? `<div class="crypto-option crypto-option-muted">Crypto payment is available after your current Stripe subscription ends.</div>`
      : cryptoReady
      ? `<div class="crypto-option"><div class="crypto-option-copy"><strong>Or pay for blognice pro yearly with crypto</strong><span>One year prepaid · no automatic renewal${attributed ? " · 10% referral discount applied" : ""}</span><div class="crypto-assets" aria-label="Supported crypto assets"><span role="img" aria-label="Bitcoin">₿</span><span role="img" aria-label="Ethereum">Ξ</span><span role="img" aria-label="Tron">TRX</span><span role="img" aria-label="Tether USDT">₮</span></div></div><form method="post" action="/admin/billing/crypto/checkout"><button class="billing-btn billing-btn-crypto" type="submit">Pay $${(cryptoPriceMinor / 100).toFixed(2)} with crypto</button></form></div>`
      : `<div class="crypto-option crypto-option-muted">Crypto payments are being configured.</div>`;
  const unknownPaid = stripeActive && !term ? `<div class="billing-notice">Your Stripe subscription is active. Use Manage billing in Stripe to view its current plan and renewal details.</div>` : "";
  const formerCustomer = !active && billing.stripe_customer_id ? `<div class="billing-history">Already subscribed before? ${portal.replace("Manage billing in Stripe", "View billing history in Stripe")}</div>` : "";
  const referralCode = !active && !attributed
    ? `<section class="billing-section billing-referral"><div class="billing-section-head"><h2>Have a referral code?</h2></div><form method="post" action="/admin/billing/referral"><label for="referral-code">Referral code</label><div style="display:flex;gap:.6rem;margin-top:.4rem"><input id="referral-code" name="referral_code" required maxlength="64" autocomplete="off" style="min-width:0;flex:1;border:1px solid var(--rule);border-radius:9px;padding:.7rem;font:inherit"><button class="billing-btn" style="width:auto" type="submit">Apply code</button></div></form></section>`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Billing · Blog Nice</title><style>
  :root{--bg:#f7f8f3;--card:#fff;--ink:#15170f;--soft:#5c6455;--faint:#8a9182;--green:#1a8917;--deep:#0e5a0c;--mist:#eef5ec;--rule:#e3e7dd}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;padding:3.5rem 1.5rem}.billing-wrap{max-width:1040px;margin:auto}.billing-crumb{color:var(--deep);font-weight:650;text-decoration:none;display:inline-block;margin-bottom:1.8rem}.billing-h1{font-size:30px;margin:0 0 .35rem;letter-spacing:-.02em}.billing-account{color:var(--soft);margin:0 0 2.2rem}.billing-account b{color:var(--ink)}.billing-alert,.billing-notice{padding:.85rem 1rem;border-radius:10px;margin:0 0 1.2rem}.billing-alert{background:#fff4e5;border:1px solid #e8c58c;color:#6b4300}.billing-notice{background:var(--mist);border:1px solid #cfe6cb;color:var(--deep)}.billing-section{margin:0 0 2.4rem}.billing-section-head{display:flex;justify-content:space-between;align-items:baseline;gap:1rem;margin-bottom:1rem}.billing-section-head h2{font-size:19px;margin:0}.billing-section-head span{font-size:13px;color:var(--faint)}.billing-usage{background:var(--card);border:1px solid var(--rule);border-radius:16px;padding:1.5rem 1.7rem}.billing-usage-stat{display:flex;align-items:center;gap:.8rem}.billing-usage-icon{width:2.4rem;height:2.4rem;border-radius:9px;background:var(--mist);color:var(--deep);display:grid;place-items:center;font-size:1.35rem}.billing-usage-stat strong{display:block;font-size:20px}.billing-usage-stat span{display:block;color:var(--soft);font-size:13px}.billing-track{height:8px;background:var(--rule);border-radius:99px;overflow:hidden;margin:1.2rem 0 .5rem}.billing-track div{height:100%;background:var(--green);border-radius:99px}.billing-bar-labels{display:flex;justify-content:space-between;color:var(--soft);font-size:12.5px}.billing-muted{color:var(--faint);font-size:13px;margin:.9rem 0 0}.billing-plan-section{margin-top:2.6rem}.billing-main-action{margin-bottom:1.25rem}.billing-main-action form+form{margin-top:.7rem}.billing-plans{display:grid;grid-template-columns:repeat(3,1fr);gap:1.2rem}.billing-plan{background:var(--card);border:1px solid var(--rule);border-radius:16px;padding:1.6rem 1.45rem;display:flex;flex-direction:column;position:relative}.billing-plan.billing-current{background:var(--mist);border-color:#cfe6cb}.billing-featured{border:2px solid var(--green);box-shadow:0 20px 40px -28px rgb(15 90 12 / .35)}.billing-ribbon{position:absolute;top:-.8rem;left:1.5rem;background:var(--green);color:#fff;padding:.3rem .75rem;border-radius:99px;font-size:11px;font-weight:700}.billing-plan-name{font-size:13px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--soft);margin-bottom:.8rem}.billing-current .billing-plan-name{color:var(--deep)}.billing-price{font-size:36px;font-weight:800;line-height:1.1}.billing-price small{font-size:14px;font-weight:500;color:var(--soft)}.billing-sub{font-size:13px;color:var(--faint);min-height:2.6rem;margin:.35rem 0 1.2rem}.billing-sub b{color:var(--deep)}.billing-current-badge{display:inline-flex;align-items:center;gap:.35rem;color:var(--deep);font-size:12px;font-weight:650;margin:0 0 1.2rem}.billing-current-badge svg{width:13px;height:13px}.billing-includes{font-size:12.5px;color:var(--faint);font-weight:650;margin-bottom:.7rem}.billing-features{list-style:none;padding:0;margin:0 0 1.3rem;display:flex;flex-direction:column;gap:.55rem;flex:1}.billing-features li{display:flex;align-items:flex-start;gap:.45rem;font-size:14px}.billing-features svg{width:16px;height:16px;color:var(--green);flex:none;margin-top:2px}.billing-plan-foot{color:var(--faint);font-size:13px;margin-top:auto}.billing-plan-foot svg{width:14px;height:14px;vertical-align:-2px;color:var(--deep)}.billing-btn{display:block;width:100%;border:1px solid var(--rule);border-radius:9px;padding:.7rem 1rem;background:#fff;color:var(--ink);font:inherit;font-weight:650;cursor:pointer}.billing-btn:hover{border-color:var(--green);background:var(--mist);color:var(--deep)}.billing-btn:focus-visible{outline:3px solid var(--green);outline-offset:2px}.billing-btn-dark{background:var(--ink);border-color:var(--ink);color:#fff}.billing-btn-green{background:var(--green);border-color:var(--green);color:#fff}.billing-btn-solid{background:var(--ink);border-color:var(--ink);color:#fff}.billing-btn-crypto{background:#f3eee3;border-color:#c8b88e}.crypto-option{margin-top:1rem;padding:1rem 1.2rem;border:1px solid #d8cfba;border-radius:12px;background:#fbf8f0;display:flex;align-items:center;justify-content:space-between;gap:1rem}.crypto-option-copy{display:flex;align-items:center;gap:.8rem;flex-wrap:wrap}.crypto-option-copy strong{font-size:14px}.crypto-option-copy>span{font-size:13px;color:var(--soft)}.crypto-assets{display:flex;gap:.35rem}.crypto-assets span{width:1.7rem;height:1.7rem;border-radius:50%;display:grid;place-items:center;background:#efe6d2;color:#6d5524;font-size:.8rem;font-weight:750}.crypto-option-active{color:var(--deep);background:var(--mist);border-color:#cfe6cb;font-size:13px}.crypto-option-active svg{width:15px;height:15px;vertical-align:-3px}.crypto-option-muted{color:var(--faint);font-size:13px}.billing-footnote{color:var(--faint);font-size:13px;margin-top:1.8rem}.billing-footnote a{color:var(--deep);font-weight:650}@media(max-width:1050px){.billing-plans{grid-template-columns:repeat(2,1fr)}}@media(max-width:560px){body{padding:2.5rem 1rem}.billing-h1{font-size:25px}.billing-usage{padding:1.2rem}.billing-plan{padding:1.35rem}.billing-plans{grid-template-columns:1fr}.crypto-option{align-items:flex-start;flex-direction:column}}
  </style></head><body><main class="billing-wrap"><a class="billing-crumb" href="/admin">← blognice admin</a><h1 class="billing-h1">Billing</h1><p class="billing-account">Account: <b>${esc(account.email)}</b></p>${statusNotice}${unknownPaid}${usage}<section class="billing-section billing-plan-section"><div class="billing-section-head"><h2>Plan</h2>${active && renewal ? `<span>${esc(renewal)}</span>` : cryptoActive ? `<span>Valid through ${esc(cryptoExpiry)}</span>` : ""}</div><p class="billing-notice billing-founder-note"><strong>Founding member pricing</strong><br>Join Blognice while we're still building and help shape what comes next. <b>$36/year or $5/month.</b> Founding members keep their selected price for as long as that subscription remains continuously active. We plan to close founding pricing after the first 1,000 paying members. <strong>Planned standard pricing:</strong> $119/year or $12.99/month.</p>${trialNote}${billingAction ? `<div class="billing-main-action">${billingAction}</div>` : ""}<div class="billing-plans">${freeCard}${monthlyCard}${yearlyCard}</div>${cryptoOption}</section>${referralCode}<p class="billing-footnote">Stripe remains the primary payment provider. Payment details, receipts, invoices, cancellations, and plan changes are managed securely in Stripe. Crypto payments are annual-only, prepaid, and handled by NOWPayments; there is no automatic renewal. ${active ? "" : "Upgrade when you’re ready; access starts only after the payment provider confirms payment."}</p>${formerCustomer}</main></body></html>`;
}

type AffiliateTermsConfig = {
  termsVersion: string;
  termsDocumentDigest: string;
  policyVersion: string;
  termsUrl: string;
  couponId: string;
};

function affiliateTermsConfig(env: Bindings): AffiliateTermsConfig | null {
  const termsVersion = String(env.AFFILIATE_TERMS_VERSION || "").trim();
  const termsDocumentDigest = String(env.AFFILIATE_TERMS_DOCUMENT_DIGEST || "").trim();
  const policyVersion = String(env.AFFILIATE_POLICY_VERSION || "").trim();
  const termsUrl = String(env.AFFILIATE_TERMS_URL || "").trim();
  const couponId = String(env.STRIPE_AFFILIATE_COUPON_ID || "").trim();
  if (!termsVersion || !termsDocumentDigest || !policyVersion || !termsUrl || !couponId) return null;
  try {
    if (new URL(termsUrl).protocol !== "https:") return null;
  } catch {
    return null;
  }
  return { termsVersion, termsDocumentDigest, policyVersion, termsUrl, couponId };
}

function affiliatePerformanceChart(series: AffiliateFunnelDay[] | null): string {
  if (!series) return `<section class="affiliate-card"><h2>Clicks and sales</h2><p class="affiliate-card-copy">Last 90 days</p><p class="affiliate-chart-empty">Analytics are temporarily unavailable. Your exact sales and commission totals above are unaffected.</p></section>`;
  const width = 900, height = 260, left = 44, right = 16, top = 18, bottom = 34;
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  const peak = Math.max(1, ...series.flatMap((day) => [day.clicks, day.sales]));
  const x = (index: number) => left + (series.length <= 1 ? 0 : index * plotWidth / (series.length - 1));
  const y = (value: number) => top + plotHeight - value * plotHeight / peak;
  const points = (key: "clicks" | "sales") => series.map((day, index) => `${x(index).toFixed(1)},${y(day[key]).toFixed(1)}`).join(" ");
  const grid = [0, .25, .5, .75, 1].map((ratio) => {
    const gridY = top + plotHeight - ratio * plotHeight;
    return `<line x1="${left}" y1="${gridY}" x2="${width - right}" y2="${gridY}"/><text x="${left - 8}" y="${gridY + 4}" text-anchor="end">${Math.round(peak * ratio)}</text>`;
  }).join("");
  const labelIndexes = [...new Set([0, Math.floor((series.length - 1) / 2), series.length - 1])];
  const dateLabels = labelIndexes.map((index) => `<text x="${x(index)}" y="${height - 8}" text-anchor="${index === 0 ? "start" : index === series.length - 1 ? "end" : "middle"}">${esc(series[index]?.date || "")}</text>`).join("");
  const clickTotal = series.reduce((sum, day) => sum + day.clicks, 0);
  const saleTotal = series.reduce((sum, day) => sum + day.sales, 0);
  const range = series.length ? `${series[0].date} through ${series[series.length - 1].date}` : "the last 90 days";
  return `<section class="affiliate-card"><div class="affiliate-chart-head"><div><h2>Clicks and sales</h2><p class="affiliate-card-copy">Last 90 days · approximate, consent-aware analytics</p></div><div class="affiliate-chart-legend" aria-hidden="true"><span class="clicks">Clicks ${clickTotal}</span><span class="sales">Sales ${saleTotal}</span></div></div><div class="affiliate-chart-wrap"><svg class="affiliate-chart" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="affiliate-chart-title affiliate-chart-desc"><title id="affiliate-chart-title">Referral clicks and sales over 90 days</title><desc id="affiliate-chart-desc">${clickTotal} link clicks and ${saleTotal} sales from ${esc(range)}.</desc><g class="affiliate-chart-grid">${grid}${dateLabels}</g><polyline class="affiliate-chart-line clicks" points="${points("clicks")}"/><polyline class="affiliate-chart-line sales" points="${points("sales")}"/></svg></div><p class="affiliate-help">Clicks can be lower than actual traffic where analytics consent is required or tracking is blocked. Sales are provider-confirmed conversion events.</p></section>`;
}

function affiliateDashboardPage(account: Account, dashboard: AffiliateDashboard | null, rootDomain: string, terms: AffiliateTermsConfig | null, message = "", performance: AffiliateFunnelDay[] | null = null): string {
  const styles = `<style>
    .affiliate-page{max-width:1040px}.affiliate-head{display:flex;align-items:flex-start;justify-content:space-between;gap:1rem;margin-bottom:1.5rem}.affiliate-head h1{margin:0 0 .3rem}.affiliate-eyebrow{color:var(--muted);margin:0}.affiliate-status{display:inline-flex;align-items:center;min-height:2rem;padding:.35rem .7rem;border-radius:999px;background:color-mix(in srgb,var(--accent) 12%,transparent);color:var(--accent);font-size:.8rem;font-weight:750}.affiliate-card{background:var(--panel);border:1px solid var(--rule);border-radius:14px;padding:1.4rem;margin:0 0 1rem}.affiliate-card h2{font-size:1.1rem;margin:0 0 .35rem}.affiliate-card-copy{color:var(--muted);margin:.2rem 0 1rem}.affiliate-alert{border:1px solid #e8c58c;background:#fff8e8;border-radius:12px;padding:1rem 1.1rem;margin-bottom:1rem}.affiliate-alert h2{font-size:1rem;margin:0 0 .3rem}.affiliate-alert p{margin:.2rem 0 .8rem}.affiliate-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1rem}.affiliate-enrollment-layout{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(19rem,.85fr);gap:1.25rem;align-items:start}.affiliate-facts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.75rem;margin-top:1.2rem}.affiliate-fact,.affiliate-kpi{border:1px solid var(--rule);border-radius:11px;padding:1rem;background:var(--bg)}.affiliate-fact strong,.affiliate-kpi strong{display:block;font-size:1.45rem;line-height:1.15}.affiliate-fact span,.affiliate-kpi span{display:block;color:var(--muted);font-size:.82rem;margin-top:.25rem}.affiliate-form{display:grid;gap:.8rem}.affiliate-form label{font-weight:650}.affiliate-form input[type=text],.affiliate-form select,.affiliate-referral-input{width:100%;min-height:44px;border:1px solid var(--rule);border-radius:9px;background:var(--field);color:var(--ink);padding:.7rem .8rem;font:inherit}.affiliate-check{display:grid;grid-template-columns:auto 1fr;gap:.65rem;align-items:start;font-weight:400!important}.affiliate-check input{width:1.1rem;height:1.1rem;margin-top:.2rem}.affiliate-btn{min-height:44px;border:1px solid var(--accent);border-radius:9px;padding:.65rem 1rem;background:var(--accent);color:var(--accent-ink);font:inherit;font-weight:700;cursor:pointer}.affiliate-btn.secondary{background:var(--panel);color:var(--accent)}.affiliate-referral-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.6rem}.affiliate-referral-input{font-family:var(--mono);overflow:hidden;text-overflow:ellipsis}.affiliate-code{display:inline-flex;padding:.3rem .55rem;border-radius:6px;background:var(--bg);font:700 .9rem var(--mono)}.affiliate-kpi-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.75rem}.affiliate-kpi.primary{background:color-mix(in srgb,var(--accent) 9%,var(--panel));border-color:color-mix(in srgb,var(--accent) 30%,var(--rule))}.affiliate-kpi.primary strong{color:var(--accent)}.affiliate-chart-head{display:flex;align-items:flex-start;justify-content:space-between;gap:1rem}.affiliate-chart-legend{display:flex;gap:1rem;flex-wrap:wrap;font-size:.82rem;font-weight:700}.affiliate-chart-legend span:before{content:"";display:inline-block;width:.75rem;height:.18rem;border-radius:99px;margin-right:.35rem;vertical-align:.2rem}.affiliate-chart-legend .clicks:before{background:var(--accent)}.affiliate-chart-legend .sales:before{background:#b45309}.affiliate-chart-wrap{overflow-x:auto}.affiliate-chart{display:block;width:100%;min-width:38rem;height:auto}.affiliate-chart-grid line{stroke:var(--rule);stroke-width:1}.affiliate-chart-grid text{fill:var(--muted);font:11px system-ui,sans-serif}.affiliate-chart-line{fill:none;stroke-width:3;stroke-linecap:round;stroke-linejoin:round;vector-effect:non-scaling-stroke}.affiliate-chart-line.clicks{stroke:var(--accent)}.affiliate-chart-line.sales{stroke:#b45309}.affiliate-chart-empty{color:var(--muted);padding:2rem 0}.affiliate-table-wrap{overflow-x:auto}.affiliate-table{width:100%;min-width:34rem}.affiliate-table th{color:var(--muted);font-size:.75rem;text-transform:uppercase;letter-spacing:.04em}.affiliate-empty{text-align:center;padding:2rem!important;color:var(--muted)}.affiliate-badge{display:inline-flex;padding:.22rem .55rem;border-radius:999px;background:var(--bg);font-size:.78rem;font-weight:700}.affiliate-help{color:var(--muted);font-size:.85rem}.affiliate-copy-status{min-height:1.2rem;color:var(--accent);font-size:.82rem;margin:.45rem 0 0}
    @media(max-width:800px){.affiliate-kpi-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.affiliate-enrollment-layout,.affiliate-grid{grid-template-columns:1fr}}
    @media(max-width:520px){.affiliate-head{display:block}.affiliate-status{margin-top:.7rem}.affiliate-facts,.affiliate-kpi-grid{grid-template-columns:1fr}.affiliate-referral-row{grid-template-columns:1fr}.affiliate-btn{width:100%}.affiliate-card{padding:1.1rem}}
    @media(prefers-color-scheme:dark){.affiliate-alert{background:#2a2415;border-color:#66572c}}
  </style>`;
  if (!dashboard) {
    const notice = message ? `<div class="affiliate-alert" role="alert">${esc(message)}</div>` : "";
    const enrollment = terms
      ? `<form class="affiliate-card affiliate-form" method="post" action="/admin/affiliate/enroll"><h2>Create your referral code</h2><p class="affiliate-card-copy">Choose the code readers will see in your referral link. It must be unique.</p><label for="referral-code">Referral code</label><input type="text" id="referral-code" name="referral_code" required minlength="3" maxlength="32" pattern="[A-Za-z0-9][A-Za-z0-9-]{2,31}" autocomplete="off" aria-describedby="referral-code-help"><span class="affiliate-help" id="referral-code-help">3–32 letters, numbers, or hyphens.</span><label class="affiliate-check"><input type="checkbox" name="accept_terms" value="yes" required><span>I agree to the <a href="${esc(terms.termsUrl)}" target="_blank" rel="noopener noreferrer">Affiliate Terms</a> (${esc(terms.termsVersion)}).</span></label><button class="affiliate-btn" type="submit">Enable affiliate program</button></form>`
      : `<p>Affiliate enrollment will open after the Affiliate Terms are published and approved.</p>`;
    return shell("Affiliate program — blognice", `${styles}<main class="page affiliate-page"><div class="affiliate-head"><div><h1>Affiliate program</h1><p class="affiliate-eyebrow">Recommend Blognice and earn from qualifying subscriptions.</p></div><a href="${esc(terms?.termsUrl || "/affiliate-terms")}">Affiliate Terms</a></div>${notice}<div class="affiliate-enrollment-layout"><section class="affiliate-card"><h2>Share something worth writing on</h2><p>Earn <strong>50% commission</strong> on qualifying referred revenue. Your readers receive 10% off their first 12 paid service months.</p><div class="affiliate-facts"><div class="affiliate-fact"><strong>50%</strong><span>commission</span></div><div class="affiliate-fact"><strong>10%</strong><span>reader discount</span></div><div class="affiliate-fact"><strong>60 days</strong><span>commission maturation</span></div><div class="affiliate-fact"><strong>US$100</strong><span>payout threshold</span></div></div><p class="affiliate-help">Available to eligible Affiliates in the United States, Canada, the United Kingdom, and Thailand.</p></section>${enrollment}</div></main>`, account);
  }
  const money = (minor: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(minor / 100);
  const referralUrl = `https://www.${rootDomain}/?ref=${encodeURIComponent(dashboard.referralCode)}`;
  const termsAction = dashboard.status === "terms_required" && terms
    ? `<section class="affiliate-alert" role="alert"><h2>Updated Affiliate Terms</h2><p>Attribution and payouts are paused until you accept the current terms.</p><form class="affiliate-form" method="post" action="/admin/affiliate/accept-terms"><label class="affiliate-check"><input type="checkbox" name="accept_terms" value="yes" required><span>I agree to the <a href="${esc(terms.termsUrl)}" target="_blank" rel="noopener noreferrer">Affiliate Terms</a> (${esc(terms.termsVersion)}).</span></label><button class="affiliate-btn" type="submit">Accept updated terms</button></form></section>`
    : "";
  const discountSetup = dashboard.stripePromotionCodeReady
    ? `<p><strong>Your referral discount is active.</strong></p>`
    : `<p><strong>Your referral link is not active yet.</strong> Finish Stripe discount setup before sharing it.</p><form method="post" action="/admin/affiliate/promotion"><button class="affiliate-btn secondary" type="submit">Retry discount setup</button></form>`;
  const connect = dashboard.status === "terms_required"
    ? `<p>Payout setup is paused until the updated Affiliate Terms are accepted.</p>`
    : dashboard.stripeConnectStatus === "ready"
    ? `<p><strong>Stripe payouts are ready.</strong>${dashboard.stripeConnectCountry ? ` Payout country: ${esc(dashboard.stripeConnectCountry)}.` : ""}</p>`
    : dashboard.stripeConnectStatus === "not_started"
      ? `<form class="affiliate-form" method="post" action="/admin/affiliate/connect"><label for="payout-country">Payout country</label><select id="payout-country" name="country" required autocomplete="country"><option value="">Choose a country</option><option value="US">United States</option><option value="CA">Canada</option><option value="GB">United Kingdom</option><option value="TH">Thailand</option></select><button class="affiliate-btn" type="submit">Set up Stripe payouts</button></form><p class="affiliate-help">Stripe hosts identity verification and bank-account collection. Blognice does not store your bank details.</p>`
      : `<form method="post" action="/admin/affiliate/connect"><button class="affiliate-btn secondary" type="submit">${dashboard.stripeConnectStatus === "restricted" ? "Resolve Stripe payout requirements" : "Continue Stripe payout setup"}</button></form>`;
  const humanStatus: Record<string, string> = { active: "Active", terms_required: "Action required", suspended: "Suspended", closed: "Closed", prepared: "Ready", reconciliation: "Under review", paid: "Paid", cancelled: "Cancelled" };
  const payoutRows = dashboard.payouts.map((payout) => `<tr><td>${new Date(payout.createdAt * 1000).toISOString().slice(0, 10)}</td><td>${esc(money(payout.amountMinor))}</td><td><span class="affiliate-badge">${esc(humanStatus[payout.status] || payout.status)}</span></td></tr>`).join("");
  const copyScript = `<script>(function(){var button=document.getElementById('copy-referral-link'),input=document.getElementById('affiliate-referral-link'),status=document.getElementById('copy-referral-status');if(!button||!input||!status)return;button.addEventListener('click',async function(){try{await navigator.clipboard.writeText(input.value);status.textContent='Referral link copied.';button.textContent='Copied';}catch(_){input.select();status.textContent='Select and copy the link.';}});})();</script>`;
  return shell("Affiliate dashboard — blognice", `${styles}<main class="page affiliate-page"><div class="affiliate-head"><div><h1>Affiliate program</h1><p class="affiliate-eyebrow">Your referrals, commission, and payouts in one place.</p></div><span class="affiliate-status">${esc(humanStatus[dashboard.status] || dashboard.status)}</span></div>${termsAction}<section class="affiliate-card"><h2>Your referral link</h2><p class="affiliate-card-copy">Readers receive 10% off their first 12 paid service months.</p><p>Referral code <span class="affiliate-code">${esc(dashboard.referralCode)}</span></p><div class="affiliate-referral-row"><input class="affiliate-referral-input" id="affiliate-referral-link" type="text" readonly value="${esc(referralUrl)}" aria-label="Referral link"><button class="affiliate-btn" id="copy-referral-link" type="button">Copy link</button></div><p class="affiliate-copy-status" id="copy-referral-status" aria-live="polite"></p>${discountSetup}</section><section class="affiliate-card"><h2>Performance</h2><p class="affiliate-card-copy">Commission matures after 60 days. Payouts are prepared monthly from US$100.</p><div class="affiliate-kpi-grid"><div class="affiliate-kpi primary"><strong>${esc(money(dashboard.availableCommissionMinor))}</strong><span>Available for payout</span></div><div class="affiliate-kpi"><strong>${esc(money(dashboard.pendingCommissionMinor))}</strong><span>Pending maturation</span></div><div class="affiliate-kpi"><strong>${esc(money(dashboard.netCommissionMinor))}</strong><span>Net commission</span></div><div class="affiliate-kpi"><strong>${esc(money(dashboard.paidPayoutMinor))}</strong><span>Paid</span></div><div class="affiliate-kpi"><strong>${dashboard.attributionCount}</strong><span>Attributed accounts</span></div><div class="affiliate-kpi"><strong>${dashboard.conversionCount}</strong><span>Converted accounts</span></div><div class="affiliate-kpi"><strong>${esc(money(dashboard.openReserveMinor))}</strong><span>Reserved</span></div></div></section>${affiliatePerformanceChart(performance)}<div class="affiliate-grid"><section class="affiliate-card"><h2>Stripe payouts</h2><p class="affiliate-card-copy">Complete payout setup before your first payout is ready.</p>${connect}</section><section class="affiliate-card"><h2>Payout policy</h2><p>Available commission is paid monthly after it reaches US$100. Refunds, credits, and disputes can adjust the balance.</p><a href="${esc(terms?.termsUrl || "/affiliate-terms")}">Read Affiliate Terms</a></section></div><section class="affiliate-card"><h2>Payout history</h2><div class="affiliate-table-wrap"><table class="affiliate-table" aria-label="Affiliate payout history"><thead><tr><th>Date</th><th>Amount</th><th>Status</th></tr></thead><tbody>${payoutRows || `<tr><td class="affiliate-empty" colspan="3">No payouts yet. Your first payout will appear here after your available balance reaches US$100.</td></tr>`}</tbody></table></div></section></main>${copyScript}`, account);
}

app.get("/admin/affiliate", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  const terms = affiliateTermsConfig(c.env);
  if (terms) {
    const review = await requireCurrentAffiliateTermsInDb(c.env.DB, { accountId: account.id, termsVersion: terms.termsVersion, policyVersion: terms.policyVersion, requiredAt: Math.floor(Date.now() / 1000) });
    if (review.required && c.env.EMAIL_QUEUE) c.executionCtx.waitUntil(relayAffiliateEmailOutboxInDb(c.env.DB, c.env.EMAIL_QUEUE));
  }
  const dashboard = await getAffiliateDashboardInDb(c.env.DB, account.id, Math.floor(Date.now() / 1000));
  let performance: AffiliateFunnelDay[] | null = null;
  if (dashboard && metricsConfigured(c.env)) {
    try {
      performance = await affiliateFunnelSeries(c.env, account.id, 90);
    } catch (error) {
      console.error(JSON.stringify({ message: "Affiliate analytics query failed", accountId: account.id, error: error instanceof Error ? error.message.slice(0, 300) : "Unknown analytics error" }));
    }
  }
  return c.html(affiliateDashboardPage(account, dashboard, c.env.ROOT_DOMAIN, terms, String(c.req.query("message") || "").slice(0, 200), performance));
});

app.post("/admin/affiliate/accept-terms", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  if (!isEmailVerified(account)) return c.redirect("/admin/affiliate?message=Verify+your+email+before+accepting+terms", 303);
  const requestOrigin = c.req.header("Origin");
  if (!requestOrigin || requestOrigin !== new URL(c.req.url).origin) return c.json({ error: "same-origin request required" }, 403);
  const terms = affiliateTermsConfig(c.env);
  if (!terms) return c.json({ error: "affiliate terms are not configured" }, 503);
  const form = await c.req.formData();
  if (String(form.get("accept_terms") || "") !== "yes") return c.redirect("/admin/affiliate?message=You+must+accept+the+Affiliate+Terms", 303);
  const result = await reacceptAffiliateTermsInDb(c.env.DB, {
    accountId: account.id, termsVersion: terms.termsVersion,
    termsDocumentDigest: terms.termsDocumentDigest, policyVersion: terms.policyVersion,
    acceptedAt: Math.floor(Date.now() / 1000),
  });
  if (!result.accepted) return c.redirect("/admin/affiliate?message=Updated+terms+were+not+required", 303);
  return c.redirect("/admin/affiliate", 303);
});

app.post("/admin/affiliate/enroll", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  if (!isEmailVerified(account)) return c.redirect("/admin/affiliate?message=Verify+your+email+before+enrolling", 303);
  const requestOrigin = c.req.header("Origin");
  if (!requestOrigin || requestOrigin !== new URL(c.req.url).origin) return c.json({ error: "same-origin request required" }, 403);
  const terms = affiliateTermsConfig(c.env);
  if (!terms) return c.json({ error: "affiliate enrollment is not configured" }, 503);
  const existing = await c.env.DB.prepare("SELECT stripe_promotion_code_id FROM affiliate_profiles WHERE account_id = ?").bind(account.id).first<{ stripe_promotion_code_id: string | null }>();
  if (existing) return c.redirect("/admin/affiliate", 303);
  const form = await c.req.formData();
  if (String(form.get("accept_terms") || "") !== "yes") {
    return c.redirect("/admin/affiliate?message=You+must+accept+the+Affiliate+Terms", 303);
  }
  const referralCode = String(form.get("referral_code") || "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{2,31}$/.test(referralCode)) {
    return c.redirect("/admin/affiliate?message=Choose+a+valid+referral+code", 303);
  }
  try {
    await enableAffiliateProfileInDb(c.env.DB, {
      accountId: account.id,
      referralCode,
      termsVersion: terms.termsVersion,
      termsDocumentDigest: terms.termsDocumentDigest,
      policyVersion: terms.policyVersion,
      acceptedAt: Math.floor(Date.now() / 1000),
    });
  } catch {
    return c.redirect("/admin/affiliate?message=That+referral+code+is+unavailable", 303);
  }
  try {
    const promotion = await createAffiliatePromotionCode(c.env, {
      couponId: terms.couponId,
      referralCode,
      affiliateAccountId: account.id,
    });
    const attached = await attachStripePromotionCodeInDb(c.env.DB, {
      accountId: account.id,
      promotionCodeId: promotion.promotionCodeId,
    });
    if (!attached.attached) throw new Error("Affiliate promotion code was not attached.");
  } catch {
    return c.redirect("/admin/affiliate?message=Discount+setup+is+pending.+Please+retry", 303);
  }
  await enqueueAffiliateEnrollmentEmailInDb(c.env.DB, account.id, Math.floor(Date.now() / 1000));
  if (c.env.EMAIL_QUEUE) c.executionCtx.waitUntil(relayAffiliateEmailOutboxInDb(c.env.DB, c.env.EMAIL_QUEUE));
  return c.redirect("/admin/affiliate", 303);
});

app.post("/admin/affiliate/promotion", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  const requestOrigin = c.req.header("Origin");
  if (!requestOrigin || requestOrigin !== new URL(c.req.url).origin) return c.json({ error: "same-origin request required" }, 403);
  const terms = affiliateTermsConfig(c.env);
  if (!terms) return c.json({ error: "affiliate enrollment is not configured" }, 503);
  const profile = await c.env.DB.prepare(
    "SELECT referral_code, stripe_promotion_code_id FROM affiliate_profiles WHERE account_id = ? AND status = 'active'",
  ).bind(account.id).first<{ referral_code: string; stripe_promotion_code_id: string | null }>();
  if (!profile) return c.redirect("/admin/affiliate", 303);
  if (profile.stripe_promotion_code_id) return c.redirect("/admin/affiliate", 303);
  try {
    const promotion = await createAffiliatePromotionCode(c.env, {
      couponId: terms.couponId,
      referralCode: profile.referral_code,
      affiliateAccountId: account.id,
    });
    await attachStripePromotionCodeInDb(c.env.DB, {
      accountId: account.id,
      promotionCodeId: promotion.promotionCodeId,
    });
  } catch {
    return c.redirect("/admin/affiliate?message=Discount+setup+is+still+pending", 303);
  }
  await enqueueAffiliateEnrollmentEmailInDb(c.env.DB, account.id, Math.floor(Date.now() / 1000));
  if (c.env.EMAIL_QUEUE) c.executionCtx.waitUntil(relayAffiliateEmailOutboxInDb(c.env.DB, c.env.EMAIL_QUEUE));
  return c.redirect("/admin/affiliate", 303);
});

app.post("/admin/affiliate/connect", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  if (c.req.header("Origin") !== new URL(c.req.url).origin) {
    return c.json({ error: "same-origin request required" }, 403);
  }
  const profile = await c.env.DB.prepare(
    "SELECT stripe_connected_account_id, stripe_connect_country FROM affiliate_profiles WHERE account_id = ? AND status = 'active'",
  ).bind(account.id).first<{ stripe_connected_account_id: string | null; stripe_connect_country: string | null }>();
  if (!profile) return c.redirect("/admin/affiliate");
  const countryConfig = parseAffiliateStripeConnectCountries(c.env.AFFILIATE_STRIPE_CONNECT_COUNTRIES);
  if (!countryConfig.configured) return c.redirect("/admin/affiliate?message=Payout+onboarding+is+not+available", 303);
  try {
    let connectedAccountId = profile.stripe_connected_account_id;
    if (!connectedAccountId) {
      const form = await c.req.formData();
      const country = String(form.get("country") || "").trim().toUpperCase();
      const connected = await createAffiliateConnectedAccount(c.env, {
        affiliateAccountId: account.id,
        email: account.email,
        country,
        allowedCountries: countryConfig.countries,
      });
      const attached = await attachStripeConnectedAccountInDb(c.env.DB, {
        affiliateAccountId: account.id,
        connectedAccountId: connected.connectedAccountId,
        country,
        attachedAt: Math.floor(Date.now() / 1000),
      });
      connectedAccountId = attached.connectedAccountId;
    }
    const origin = new URL(c.req.url).origin;
    const link = await createAffiliateConnectOnboardingLink(c.env, {
      connectedAccountId,
      refreshUrl: `${origin}/admin/affiliate/connect/refresh`,
      returnUrl: `${origin}/admin/affiliate?connect=returned`,
    });
    return c.redirect(link.url, 303);
  } catch (error) {
    console.error(JSON.stringify({
      message: "Stripe Connect onboarding failed",
      accountId: account.id,
      error: error instanceof Error ? error.message.slice(0, 300) : "Unknown Stripe Connect error",
    }));
    return c.redirect("/admin/affiliate?message=Payout+setup+could+not+be+started.+Please+try+again+or+contact+support.", 303);
  }
});

app.get("/admin/affiliate/connect/refresh", (c) => c.redirect("/admin/affiliate", 303));

app.get("/admin/billing", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  let billing: any = {};
  try {
    billing = await c.env.DB.prepare("SELECT stripe_customer_id, stripe_subscription_id, billing_status, billing_price_id, billing_period_end, billing_cancel_at_period_end, crypto_paid_through, vip_granted_at, vip_expires_at, vip_reason FROM accounts WHERE id = ?").bind(account.id).first() || {};
  } catch {
    billing = await c.env.DB.prepare("SELECT stripe_customer_id, stripe_subscription_id, billing_status, billing_price_id, billing_period_end, billing_cancel_at_period_end, crypto_paid_through FROM accounts WHERE id = ?").bind(account.id).first() || {};
  }
  const usage = await c.env.DB.prepare("SELECT credits_used AS used, allowance FROM ai_credit_usage WHERE account_id = ? AND period = ?")
    .bind(account.id, aiCreditPeriod()).first<{ used: number; allowance: number }>();
  const attribution = await c.env.DB.prepare("SELECT 1 FROM affiliate_attributions WHERE referred_account_id = ?").bind(account.id).first();
  return c.html(billingPage(account, billing, String(c.req.query("message") || ""), usage || { used: 0, allowance: AI_MONTHLY_CREDITS }, { monthly: c.env.STRIPE_MONTHLY_PRICE_ID || c.env.STRIPE_PRICE_ID, yearly: c.env.STRIPE_YEARLY_PRICE_ID }, nowPaymentsConfigured(c.env), Boolean(attribution)).replaceAll("Blog Nice admin", "blognice admin").replaceAll("Billing · Blog Nice", "Billing · blognice"));
});

app.get("/admin/billing/success", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  const sessionId = String(c.req.query("session_id") || "");
  if (!sessionId) {
    if (accountHasPaidPlan(account as any)) return c.html(billingSuccessPage(account, { alreadyActive: true }));
    return c.redirect("/admin/billing");
  }
  // Verify with Stripe: the session must be complete, owned by this account,
  // and attached to an active or trialing subscription. Anything else renders
  // no conversion event — no fire on refresh, failure, or forgery.
  let session;
  try {
    session = await retrieveCheckoutSession(c.env, sessionId);
  } catch {
    return c.redirect(`/admin/billing?message=${encodeURIComponent("We could not confirm that checkout with Stripe yet. If you paid, access updates automatically.")}`);
  }
  const owner = session.client_reference_id === String(account.id) || session.metadata?.account_id === String(account.id);
  const subscription = typeof session.subscription === "object" && session.subscription ? session.subscription : null;
  const status = subscription?.status || "";
  if (session.status !== "complete" || !owner || (status !== "active" && status !== "trialing")) {
    return c.redirect(`/admin/billing?message=${encodeURIComponent("That checkout is not complete. If you paid, access updates automatically.")}`);
  }
  // Once per account per platform, ever: INSERT OR IGNORE claims the
  // conversion row, so refreshes and later subscriptions cannot re-fire.
  // Google fires only for attributed accounts; X fires for every paid first
  // purchase — its own first-party cookie (set by the base tag on the
  // landing page) does the attribution matching, and $0 trials are skipped,
  // not reported. Each platform keeps its own ledger row.
  let conversion: { valueMinor: number; currency: string; transactionId: string } | null = null;
  let xConversion: { valueMinor: number; currency: string; transactionId: string } | null = null;
  try {
    await ensureAdsTables(c.env.DB);
    const valueMinor = Number.isSafeInteger(session.amount_total) ? Math.max(0, session.amount_total as number) : 0;
    const currency = typeof session.currency === "string" && /^[A-Za-z]{3}$/.test(session.currency) ? session.currency.toUpperCase() : "USD";
    const now = Math.floor(Date.now() / 1000);
    const attributed = await c.env.DB.prepare("SELECT landing_path, twclid FROM ads_attributions WHERE account_id = ?").bind(account.id).first<{ landing_path: string; twclid: string | null }>();
    if (attributed) {
      const claimed = await c.env.DB.prepare(
        "INSERT OR IGNORE INTO ads_conversions (account_id, transaction_id, value_minor, currency, reported_at) VALUES (?, ?, ?, ?, ?)"
      ).bind(account.id, session.id, valueMinor, currency, now).run();
      if (claimed.meta.changes === 1) {
        conversion = { valueMinor, currency, transactionId: session.id };
        recordAdsFunnelEvent(c.env, { name: "conversion", landing: attributed.landing_path || "", detail: currency });
      }
    }
    if (valueMinor > 0) {
      const xClaimed = await c.env.DB.prepare(
        "INSERT OR IGNORE INTO x_ads_conversions (account_id, transaction_id, value_minor, currency, reported_at) VALUES (?, ?, ?, ?, ?)"
      ).bind(account.id, session.id, valueMinor, currency, now).run();
      if (xClaimed.meta.changes === 1) {
        xConversion = { valueMinor, currency, transactionId: session.id };
        // Server-side twin of the pixel event, deduped by the shared
        // transaction id. Twclid when captured, otherwise IP + user agent;
        // never email or phone. Best-effort: the pixel already reported.
        const token = c.env.X_PIXEL_TOKEN;
        if (token) {
          const payload = {
            conversionId: session.id,
            conversionTime: new Date().toISOString(),
            eventId: X_CONVERSION_EVENT_ID,
            eventSourceUrl: c.req.url.split("?")[0],
            ipAddress: c.req.header("CF-Connecting-IP") || undefined,
            twclid: attributed?.twclid ?? null,
            userAgent: c.req.header("User-Agent") || undefined,
          };
          c.executionCtx.waitUntil(sendXServerConversion(fetch, { token, conversion: payload }).catch(() => ({ ok: false, status: 0 })));
        }
      }
    }
  } catch {}
  const trialDays = status === "trialing" && subscription?.trial_end
    ? Math.max(1, Math.ceil((subscription.trial_end - Math.floor(Date.now() / 1000)) / 86400))
    : null;
  return c.html(billingSuccessPage(account, { trialDays, conversion, xConversion }));
});

app.post("/admin/billing/referral", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  if (c.req.header("Origin") !== new URL(c.req.url).origin) {
    return c.json({ error: "same-origin request required" }, 403);
  }
  return handleReferralCodeSubmission(
    c.req.raw,
    c.env.DB,
    account.id,
    Math.floor(Date.now() / 1000),
    analyticsConsentRequired(c.req.raw.cf?.country)
      ? undefined
      : (event) => recordAffiliateFunnelEvent(c.env, event.affiliateId, event),
  );
});

app.post("/admin/billing/checkout", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  if (!stripeConfigured(c.env)) return c.redirect("/admin/billing?message=Stripe is not configured yet.");
  const form = await c.req.formData();
  const plan = String(form.get("plan") || "monthly");
  const priceId = plan === "yearly" ? (c.env.STRIPE_YEARLY_PRICE_ID || "") : (c.env.STRIPE_MONTHLY_PRICE_ID || c.env.STRIPE_PRICE_ID || "");
  if (!priceId) return c.redirect("/admin/billing?message=The selected Stripe plan is not configured yet.");
  let billing: any;
  try {
    billing = await c.env.DB.prepare("SELECT stripe_customer_id, billing_status, vip_granted_at, vip_expires_at, trial_used_at FROM accounts WHERE id = ?").bind(account.id).first<{ stripe_customer_id?: string | null; billing_status: string; vip_granted_at?: number | null; vip_expires_at?: number | null; trial_used_at?: number | null }>();
  } catch {
    try {
      billing = await c.env.DB.prepare("SELECT stripe_customer_id, billing_status, vip_granted_at, vip_expires_at FROM accounts WHERE id = ?").bind(account.id).first<{ stripe_customer_id?: string | null; billing_status: string; vip_granted_at?: number | null; vip_expires_at?: number | null }>();
    } catch {
      billing = await c.env.DB.prepare("SELECT stripe_customer_id, billing_status FROM accounts WHERE id = ?").bind(account.id).first<{ stripe_customer_id?: string | null; billing_status: string }>();
    }
  }
  // One free trial per account: a stamped trial_used_at means a trial was
  // already granted, including via cancel-then-resubscribe.
  const trialEligible = !(billing && Number((billing as any).trial_used_at || 0) > 0);
  if (billing && (["active", "trialing", "past_due"].includes(billing.billing_status) || (Number((billing as any).vip_granted_at || 0) > 0 && ((billing as any).vip_expires_at == null || Number((billing as any).vip_expires_at) > Math.floor(Date.now()/1000))))) return c.redirect("/admin/billing?message=This account already has a subscription.");
  try {
    const origin = new URL(c.req.url).origin;
    const now = Math.floor(Date.now() / 1000);
    const { attribution } = await beginCheckoutAttributionInDb(c.env.DB, account.id, now);
    const experimentContext = await loadFunnelExperimentCheckoutContextInDb(c.env.DB, account.id);
    if (attribution && !attribution.stripePromotionCodeId) throw new Error("The affiliate discount is not configured yet.");
    const affiliateCheckout = attribution ? await createStripeCheckoutInDb(c.env.DB, {
      accountId: account.id,
      attributionId: attribution.attributionId,
      cadence: plan === "yearly" ? "annual" : "monthly",
      priceId,
      promotionCodeId: attribution.stripePromotionCodeId!,
      policyVersion: attribution.policyVersion,
      discountRateNumerator: 1,
      discountRateDenominator: 10,
      commissionRateNumerator: 1,
      commissionRateDenominator: 2,
      createdAt: now,
      expiresAt: now + 30 * 60,
      experimentKey: experimentContext?.experimentKey,
      experimentVariant: experimentContext?.variant,
    }) : null;
    const trialDays = trialEligible ? TRIAL_PERIOD_DAYS : null;
    const session = await createCheckoutSession(c.env, {
      accountId: account.id,
      email: account.email,
      priceId,
      customerId: billing?.stripe_customer_id,
      affiliateCheckoutId: affiliateCheckout?.checkoutId,
      promotionCodeId: affiliateCheckout?.promotionCodeId,
      experimentKey: experimentContext?.experimentKey,
      experimentVariant: experimentContext?.variant,
      trialPeriodDays: trialDays,
      successUrl: `${origin}/admin/billing/success?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${origin}/admin/billing?message=Checkout cancelled.`,
    });
    if (affiliateCheckout) {
      await c.env.DB.prepare(
        "UPDATE affiliate_stripe_checkouts SET status = 'created', stripe_session_id = ? WHERE id = ? AND status = 'pending'",
      ).bind(session.id, affiliateCheckout.checkoutId).run();
    }
    await recordFunnelExperimentCheckoutInDb(c.env.DB, account.id, now).catch((error) => console.error(JSON.stringify({ message: "Funnel Experiment checkout milestone failed", accountId: account.id, error: error instanceof Error ? error.message : String(error) })));
    await recordExperimentCheckoutStart(c, account.id);
    try {
      await ensureAdsTables(c.env.DB);
      const attributed = await c.env.DB.prepare("SELECT landing_path FROM ads_attributions WHERE account_id = ?").bind(account.id).first<{ landing_path: string }>();
      recordAdsFunnelEvent(c.env, { name: "checkout_start", landing: attributed?.landing_path || "", detail: attributed ? "attributed" : "organic" });
    } catch {}
    return c.redirect(session.url, 303);
  } catch (error) {
    return c.redirect(`/admin/billing?message=${encodeURIComponent(error instanceof Error ? error.message : "Stripe checkout failed.")}`);
  }
});

app.post("/admin/billing/portal", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  const billing = await c.env.DB.prepare("SELECT stripe_customer_id FROM accounts WHERE id = ?").bind(account.id).first<{ stripe_customer_id?: string | null }>();
  if (!billing?.stripe_customer_id) return c.redirect("/admin/billing?message=No Stripe billing customer exists yet.");
  try {
    const origin = new URL(c.req.url).origin;
    const session = await createPortalSession(c.env, billing.stripe_customer_id, `${origin}/admin/billing`);
    return c.redirect(session.url, 303);
  } catch (error) {
    return c.redirect(`/admin/billing?message=${encodeURIComponent(error instanceof Error ? error.message : "Stripe portal failed.")}`);
  }
});

app.post("/admin/billing/crypto/checkout", async (c) => {
  const account = await currentAccount(c);
  if (!account) return c.redirect("/admin/login");
  if (isSuspended(account)) return suspendedResponse(c, account);
  if (!nowPaymentsConfigured(c.env)) return c.redirect("/admin/billing?message=Crypto payments are not configured yet.");
  let billing: any;
  try {
    billing = await c.env.DB.prepare("SELECT billing_status, crypto_paid_through, vip_granted_at, vip_expires_at FROM accounts WHERE id = ?").bind(account.id).first<{ billing_status: string; crypto_paid_through?: number | null; vip_granted_at?: number | null; vip_expires_at?: number | null }>();
  } catch {
    billing = await c.env.DB.prepare("SELECT billing_status, crypto_paid_through FROM accounts WHERE id = ?").bind(account.id).first<{ billing_status: string; crypto_paid_through?: number | null }>();
  }
  if (accountHasPaidPlan(billing || {})) return c.redirect("/admin/billing?message=This account already has paid access.");
  try {
    const origin = new URL(c.req.url).origin;
    const now = Math.floor(Date.now() / 1000);
    const { attribution } = await beginCheckoutAttributionInDb(c.env.DB, account.id, now);
    const experimentContext = await loadFunnelExperimentCheckoutContextInDb(c.env.DB, account.id);
    const expectedDiscountedAmountMinor = affiliateAnnualPriceMinor(Boolean(attribution), NOWPAYMENTS_ANNUAL_USD * 100);
    const checkout = await createNowPaymentsCheckoutInDb(c.env.DB, {
      accountId: account.id,
      attributionId: attribution?.attributionId ?? null,
      expectedDiscountedAmountMinor,
      policyVersion: attribution?.policyVersion ?? "none",
      discountRateNumerator: attribution ? 1 : 0,
      discountRateDenominator: 10,
      commissionRateNumerator: attribution ? 1 : 0,
      commissionRateDenominator: 2,
      createdAt: now,
      expiresAt: now + 15 * 60,
      experimentKey: experimentContext?.experimentKey,
      experimentVariant: experimentContext?.variant,
    });
    const invoice = await createAnnualInvoice(c.env, {
      orderId: checkout.orderId,
      experimentKey: experimentContext?.experimentKey,
      experimentVariant: experimentContext?.variant,
      priceUsdMinor: checkout.expectedDiscountedAmountMinor,
      callbackUrl: `${origin}/nowpayments/webhook`,
      successUrl: `${origin}/admin/billing?message=${encodeURIComponent("Crypto payment received. Access will update after NOWPayments confirms it.")}`,
      cancelUrl: `${origin}/admin/billing?message=${encodeURIComponent("Crypto payment cancelled.")}`,
    });
    const url = invoice.invoice_url || invoice.payment_url || invoice.pay_url;
    if (!url) throw new Error("NOWPayments did not return an invoice URL.");
    await c.env.DB.prepare(
      "UPDATE affiliate_nowpayments_checkouts SET status = 'invoiced', provider_invoice_id = ? WHERE order_id = ? AND status = 'pending'",
    ).bind(String(invoice.id), checkout.orderId).run();
    await recordFunnelExperimentCheckoutInDb(c.env.DB, account.id, now).catch((error) => console.error(JSON.stringify({ message: "Funnel Experiment checkout milestone failed", accountId: account.id, error: error instanceof Error ? error.message : String(error) })));
    await recordExperimentCheckoutStart(c, account.id);
    return c.redirect(url, 303);
  } catch (error) {
    return c.redirect(`/admin/billing?message=${encodeURIComponent(error instanceof Error ? error.message : "Crypto checkout failed.")}`);
  }
});

app.post("/nowpayments/webhook", async (c) => {
  const raw = await c.req.text();
  if (!await verifyNowPaymentsIpn(raw, c.req.header("x-nowpayments-sig"), c.env.NOWPAYMENTS_IPN_SECRET)) return c.json({ error: "invalid signature" }, 400);
  let payload: any;
  try { payload = JSON.parse(raw); } catch { return c.json({ error: "invalid payload" }, 400); }
  const paymentId = String(payload.payment_id || "");
  const orderId = String(payload.order_id || "");
  if (!paymentId || !orderId) return c.json({ error: "missing payment identity" }, 400);
  try {
    const payment = await getPayment(c.env, paymentId);
    if (String(payment.order_id || orderId) !== orderId) throw new Error("NOWPayments order mismatch.");
    const checkout = await c.env.DB.prepare(
      "SELECT account_id, expected_discounted_amount_minor FROM affiliate_nowpayments_checkouts WHERE order_id = ?",
    ).bind(orderId).first<{ account_id: number; expected_discounted_amount_minor: number }>();
    if (!checkout) throw new Error("NOWPayments order could not be mapped to a durable checkout.");
    if (Math.round(Number(payment.price_amount) * 100) !== checkout.expected_discounted_amount_minor || String(payment.price_currency || "").toLowerCase() !== "usd") throw new Error("NOWPayments payment amount mismatch.");
    const accountId = checkout.account_id;
    const now = Math.floor(Date.now() / 1000);
    const paymentStatus = String(payment.payment_status || payload.payment_status || "");
    const finished = isTerminalPaidStatus(paymentStatus) && isNowPaymentsAmountFullyPaid(payment);
    // Unpaid/intermediate states must remain retryable: NOWPayments can send a
    // later finished callback. Only a true post-credit refund revokes access.
    const reversible = paymentStatus === "refunded";
    await c.env.DB.prepare(
      `INSERT INTO crypto_payments (id, account_id, order_id, plan, price_usd_cents, pay_currency, pay_amount, actually_paid, status, created_at, updated_at, paid_at, credited_at)
       VALUES (?, ?, ?, 'yearly', ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(order_id) DO UPDATE SET pay_currency = excluded.pay_currency, pay_amount = excluded.pay_amount, actually_paid = excluded.actually_paid, status = excluded.status, updated_at = excluded.updated_at, paid_at = COALESCE(crypto_payments.paid_at, excluded.paid_at), credited_at = COALESCE(crypto_payments.credited_at, excluded.credited_at)`
    ).bind(paymentId, accountId, orderId, checkout.expected_discounted_amount_minor, payment.pay_currency || payload.pay_currency || null, payment.pay_amount || payload.pay_amount || null, payment.actually_paid || payload.actually_paid || null, paymentStatus, now, now, finished ? now : null, null).run();
    if (finished) {
      const settlement = await settleNowPaymentsCheckoutInDb(c.env.DB, {
        orderId,
        paymentId,
        paidAt: now,
        entitlementSeconds: NOWPAYMENTS_ANNUAL_SECONDS,
        maturationSeconds: 60 * 24 * 60 * 60,
      });
      if (settlement.settled) await recordAffiliateConversion(c, accountId, "nowpayments");
      await recordFunnelExperimentConversionInDb(c.env.DB, {
        accountId,
        provider: "nowpayments",
        sourceKey: `order:${orderId}:payment:${paymentId}`,
      });
      if (!settlement.settled) console.info(JSON.stringify({ message: "NOWPayments duplicate finished IPN", paymentId, orderId }));
    } else if (reversible) {
      await refundNowPaymentsCheckoutInDb(c.env.DB, {
        orderId,
        paymentId,
        sourceKey: `refund:${paymentId}`,
        refundedAt: now,
        entitlementSeconds: NOWPAYMENTS_ANNUAL_SECONDS,
      });
    }
    return c.json({ received: true });
  } catch (error) {
    console.error(JSON.stringify({ message: "NOWPayments webhook processing failed", paymentId, orderId, error: error instanceof Error ? error.message : String(error) }));
    return c.json({ error: "webhook processing failed" }, 500);
  }
});

app.post("/mailnice/webhook", async (c) => {
  const secret = (c.env as any).MAILNICE_WEBHOOK_SECRET as string | undefined;
  if (secret) {
    const header = c.req.header("x-mailnice-secret") || c.req.header("x-mailnice-webhook-secret") || c.req.header("authorization") || "";
    const provided = header.replace(/^Bearer\s+/i, "").trim();
    const urlSecret = new URL(c.req.url).searchParams.get("secret") || "";
    if (provided !== secret && urlSecret !== secret && header !== secret) return c.json({ error: "invalid webhook secret" }, 401);
  }
  let payload: any;
  try { payload = await c.req.json(); } catch { return c.json({ error: "invalid JSON" }, 400); }
  const rawEvent = String(payload.event || payload.type || payload.action || payload.message?.event || "").toLowerCase();
  const tag = String(payload.tag || payload.tenant_id || payload.tenantId || payload.message?.tag || payload.message?.tenant_id || payload.data?.tag || "").trim();
  const toEmail = String(payload.email || payload.recipient || payload.to || payload.message?.to || payload.data?.email || "").trim();
  const domain = String(payload.domain || payload.data?.domain || payload.message?.domain || "").trim().toLowerCase();
  let tenantId: number | null = null;
  if (/^\d+$/.test(tag)) tenantId = Number(tag);
  else if (tag) {
    const row = await c.env.DB.prepare("SELECT id FROM tenants WHERE public_id = ?").bind(tag).first<{ id: number }>();
    tenantId = row?.id ?? null;
  }
  if (!tenantId && toEmail) {
    const sub = await c.env.DB.prepare("SELECT tenant_id FROM subscribers WHERE email = ? LIMIT 1").bind(toEmail.toLowerCase()).first<{ tenant_id: number }>();
    tenantId = sub?.tenant_id ?? null;
  }
  if (!tenantId && toEmail) {
    // Bounced confirmation mail: the address never became a subscriber, but
    // its pending row still names the blog that sent to it.
    const pendingSub = await c.env.DB.prepare("SELECT tenant_id FROM subscriber_confirmations WHERE email = ? LIMIT 1").bind(toEmail.toLowerCase()).first<{ tenant_id: number }>().catch(() => null);
    tenantId = pendingSub?.tenant_id ?? null;
  }
  if (!tenantId && domain) {
    const domRow = await c.env.DB.prepare("SELECT id FROM tenants WHERE custom_domain = ? OR slug = ? LIMIT 1").bind(domain, domain.replace(/\.blognice\.com$/i, "")).first<{ id: number }>();
    tenantId = domRow?.id ?? null;
    if (!tenantId) {
      try { recordCustomEvent(c.env as any, 0, { name: "domain_dns_error" as any, path: domain.slice(0,253), visitor: "", country: "", device: "", browser: "" }); } catch {}
    }
  }
  const exactMap: Record<string, string> = {
    messagesent: "email_delivered",
    messagedelayed: "email_delayed",
    messagedeliveryfailed: "email_delivery_failed",
    messageheld: "email_held",
    messagebounced: "email_bounced",
    messagelinkclicked: "email_clicked",
    messageloaded: "email_opened",
    domaindnserror: "domain_dns_error",
  };
  const map: Record<string, string> = {
    bounced: "email_bounced", bounce: "email_bounced",
    held: "email_held",
    failed: "email_delivery_failed", deliveryfailed: "email_delivery_failed",
    delayed: "email_delayed",
    complaint: "email_complained", spam: "email_complained", complained: "email_complained",
    opened: "email_opened", open: "email_opened", loaded: "email_opened",
    clicked: "email_clicked", click: "email_clicked",
    delivered: "email_delivered", sent: "email_delivered",
    dnserror: "domain_dns_error",
  };
  let eventName: string | null = exactMap[rawEvent] || null;
  if (!eventName) for (const [key, val] of Object.entries(map)) if (rawEvent.includes(key)) { eventName = val; break; }
  if (!eventName) return c.json({ ok: true, ignored: true });
  if (!tenantId) return c.json({ ok: true, ignored: true, reason: "tenant not resolved" });
  try { recordCustomEvent(c.env as any, tenantId, { name: eventName as any, path: "/", visitor: "", country: "", device: "", browser: "" }); } catch {}
  if (eventName === "email_bounced" || eventName === "email_complained" || eventName === "email_delivery_failed") {
    try {
      const email = toEmail.toLowerCase();
      if (email) await c.env.DB.prepare("INSERT OR IGNORE INTO email_suppressions (email, tenant_id, reason, created_at) VALUES (?, ?, ?, ?)").bind(email, tenantId, eventName, Math.floor(Date.now()/1000)).run().catch(()=>undefined);
    } catch {}
  }
  return c.json({ ok: true });
});

app.post("/stripe/webhook", async (c) => {
  const raw = await c.req.text();
  const signature = c.req.header("Stripe-Signature");
  const platformSignature = await verifyStripeSignature(raw, signature, c.env.STRIPE_WEBHOOK_SECRET);
  const connectSignature = platformSignature ? false : await verifyStripeSignature(raw, signature, c.env.STRIPE_CONNECT_WEBHOOK_SECRET);
  if (!platformSignature && !connectSignature) return c.json({ error: "invalid signature" }, 400);
  const event = JSON.parse(raw) as { id: string; type: string; created: number; data?: { object?: any } };
  const eventCreated = event.created || Math.floor(Date.now() / 1000);
  const inserted = await c.env.DB.prepare("INSERT OR IGNORE INTO stripe_events (id, type, created_at, processed_at, status) VALUES (?, ?, ?, 0, 'processing')").bind(event.id, event.type, eventCreated).run();
  if (!inserted.meta.changes) {
    const existing = await c.env.DB.prepare("SELECT status FROM stripe_events WHERE id = ?").bind(event.id).first<{ status: string }>();
    if (existing?.status === "processed") return c.json({ received: true, duplicate: true });
    await c.env.DB.prepare("UPDATE stripe_events SET status = 'processing', last_error = NULL WHERE id = ?").bind(event.id).run();
  }
  try {
  const object = event.data?.object || {};
  const entitlementEvent = event.type.startsWith("customer.subscription.") || event.type === "invoice.payment_failed";
  const invoiceSubscriptionId = typeof object.parent?.subscription_details?.subscription === "string"
    ? object.parent.subscription_details.subscription
    : typeof object.subscription === "string" ? object.subscription : null;
  let subscriptionObject = object;
  if (entitlementEvent && !event.type.endsWith(".deleted")) {
    const subscriptionId = event.type === "invoice.payment_failed" ? invoiceSubscriptionId : object.id;
    if (typeof subscriptionId === "string" && subscriptionId) subscriptionObject = await retrieveSubscription(c.env, subscriptionId);
  }
  const customerId = typeof (subscriptionObject.customer || object.customer) === "string" ? (subscriptionObject.customer || object.customer) : null;
  let accountId: number | null = Number(object.metadata?.account_id || 0) || null;
  if (!accountId && customerId) {
    const row = await c.env.DB.prepare("SELECT id FROM accounts WHERE stripe_customer_id = ?").bind(customerId).first<{ id: number }>();
    accountId = row?.id || null;
  }
  if (entitlementEvent && !accountId) throw new Error("Stripe billing event could not be mapped to a Blog Nice account yet.");
  if (event.type === "account.updated" && typeof object.id === "string") {
    const connectUpdate = await updateStripeConnectedAccountStatusInDb(c.env.DB, {
      connectedAccountId: object.id,
      detailsSubmitted: object.details_submitted === true,
      payoutsEnabled: object.payouts_enabled === true,
      transfersStatus: String(object.capabilities?.transfers || "inactive"),
      eventCreated,
      eventId: event.id,
    });
    if (connectUpdate.updated && c.env.EMAIL_QUEUE) c.executionCtx.waitUntil(relayAffiliateEmailOutboxInDb(c.env.DB, c.env.EMAIL_QUEUE));
    const affiliate = await c.env.DB.prepare(
      "SELECT account_id FROM affiliate_profiles WHERE stripe_connected_account_id = ?",
    ).bind(object.id).first<{ account_id: number }>();
    accountId = affiliate?.account_id || accountId;
    if (accountId) await c.env.DB.prepare("UPDATE stripe_events SET account_id = ? WHERE id = ?").bind(accountId, event.id).run();
  }
  if (event.type === "checkout.session.completed" && object.metadata?.type === "domain_purchase") {
    const meta: any = object.metadata || {};
    const domain = String(meta.domain || "").toLowerCase().trim();
    const tenantId = Number(meta.tenant_id || 0);
    const duration = Math.max(1, Math.min(10, parseInt(String(meta.duration || "1"), 10) || 1));
    const privacy = String(meta.privacy || "full").toLowerCase() as "off" | "partial" | "full";
    const accId = Number(meta.account_id || accountId || 0) || accountId;
    if (!domain || !tenantId || !accId) throw new Error("Domain purchase metadata missing domain/tenant/account.");
    const paymentStatus = String(object.payment_status || object.status || "");
    if (paymentStatus !== "paid" && paymentStatus !== "complete" && object.status !== "complete") {
      await c.env.DB.prepare("UPDATE stripe_events SET account_id = ?, status = 'processed', processed_at = ?, last_error = NULL WHERE id = ?").bind(accId, Math.floor(Date.now() / 1000), event.id).run();
      return c.json({ received: true, domain_pending: true });
    }
    const existing = await c.env.DB.prepare("SELECT hostname FROM domains WHERE hostname = ? AND tenant_id = ?").bind(domain, tenantId).first();
    if (existing) {
      await c.env.DB.prepare("UPDATE stripe_events SET account_id = ?, status = 'processed', processed_at = ?, last_error = NULL WHERE id = ?").bind(accId, Math.floor(Date.now() / 1000), event.id).run();
      return c.json({ received: true, duplicate_domain: true });
    }
    const contactRes = await createContact(c.env as any, {
      organization: meta.contact_org || undefined,
      name: String(meta.contact_name || ""),
      email: String(meta.contact_email || ""),
      phone_number: String(meta.contact_phone || ""),
      phone_cc: String(meta.contact_phone_cc || ""),
      address1: String(meta.contact_address1 || ""),
      city: String(meta.contact_city || ""),
      state: String(meta.contact_state || "") || undefined,
      zip: String(meta.contact_zip || ""),
      country: String(meta.contact_country || ""),
    });
    if (!contactRes.ok) throw new Error(sanitizeDynadotErrorMessage(contactRes.error || "Contact creation failed for domain purchase."));
    const contactId = (contactRes.data as any)?.contact_id;
    if (!contactId) throw new Error("Contact creation returned no ID for domain purchase.");
    const reg = await dynadotRegisterDomain(c.env as any, domain, {
      duration,
      registrant_contact_id: contactId,
      admin_contact_id: contactId,
      tech_contact_id: contactId,
      billing_contact_id: contactId,
      privacy,
      currency: "USD",
    });
    if (!reg.ok) throw new Error(sanitizeDynadotErrorMessage(reg.error || "Registration failed for domain purchase."));
    let cfHostnameId: string | null = null;
    try {
      const created = await createCustomHostname(c.env as any, domain);
      if (created.ok) cfHostnameId = (created as any).result?.id ?? null;
      else {
        const found = await findCustomHostname(c.env as any, domain);
        const hit = Array.isArray((found as any).result) ? (found as any).result[0] : null;
        if (hit) cfHostnameId = hit.id ?? null;
      }
    } catch {}
    try {
      await setDnsRecords(c.env as any, domain, {
        dns_main_list: [{ host: "@", type: "CNAME", value: c.env.CNAME_TARGET, ttl: 3600 }],
        ttl: 3600,
        add_dns_to_current_setting: false,
      });
    } catch {}
    const now = Math.floor(Date.now() / 1000);
    await c.env.DB.prepare(
      `INSERT INTO domains (hostname, tenant_id, cf_hostname_id, status, created_at) VALUES (?, ?, ?, 'pending', ?) ON CONFLICT(hostname) DO UPDATE SET tenant_id=excluded.tenant_id, cf_hostname_id=excluded.cf_hostname_id`
    )
      .bind(domain, tenantId, cfHostnameId, now)
      .run();
    try {
      const auditTenant = tenantId;
      const auditActor = accId;
      if (auditTenant && auditActor) {
        const isPaid = await (async () => {
          try {
            const owner = await c.env.DB.prepare(`SELECT COALESCE(a.billing_status,'inactive') AS billing_status FROM memberships m JOIN accounts a ON a.id=m.account_id WHERE m.tenant_id=? AND m.role='owner' LIMIT 1`).bind(auditTenant).first<any>();
            return owner && (owner.billing_status === 'active' || owner.billing_status === 'trialing');
          } catch { return false; }
        })();
        if (isPaid) {
          const { recordAuditEvent } = await import("./metrics");
          await recordAuditEvent(c.env as any, auditTenant, { action: "custom_domain_added", target: domain + " (purchased via Dynadot + Stripe)", actor: String(auditActor) });
        }
      }
    } catch {}
    await c.env.DB.prepare("UPDATE stripe_events SET account_id = ?, status = 'processed', processed_at = ?, last_error = NULL WHERE id = ?").bind(accId, Math.floor(Date.now() / 1000), event.id).run();
    return c.json({ received: true, domain_provisioned: true });
  }
  if (event.type === "invoice.payment_failed" && accountId) {
    const accountBilling = await c.env.DB.prepare("SELECT stripe_subscription_id FROM accounts WHERE id = ?").bind(accountId).first<{ stripe_subscription_id: string | null }>();
    if (!invoiceSubscriptionId || !accountBilling?.stripe_subscription_id || invoiceSubscriptionId !== accountBilling.stripe_subscription_id) {
      await c.env.DB.prepare("UPDATE stripe_events SET account_id = ? WHERE id = ?").bind(accountId, event.id).run();
      // This invoice is unrelated to Blog Nice's subscription; acknowledge it.
      subscriptionObject = null;
    }
  }
  if (event.type === "checkout.session.completed" && accountId && customerId && typeof object.subscription === "string") {
    const incomingSubscription = await retrieveSubscription(c.env, object.subscription);
    const currentBilling = await c.env.DB.prepare("SELECT stripe_subscription_id, billing_subscription_created_at FROM accounts WHERE id = ?")
      .bind(accountId).first<{ stripe_subscription_id: string | null; billing_subscription_created_at: number | null }>();
    let currentCreated = currentBilling?.billing_subscription_created_at || null;
    if (currentBilling?.stripe_subscription_id && currentBilling.stripe_subscription_id !== incomingSubscription.id && !currentCreated) {
      // Backfill the comparison value for subscriptions created before this
      // column existed. If Stripe cannot provide it, fail and let Stripe retry;
      // guessing could allow an old Checkout session to replace a newer one.
      const currentSubscription = await retrieveSubscription(c.env, currentBilling.stripe_subscription_id);
      currentCreated = currentSubscription.created || null;
      if (!currentCreated) throw new Error("Stripe did not return the current subscription creation time.");
    }
    if (!incomingSubscription.created) throw new Error("Stripe did not return the completed subscription creation time.");
    const checkoutDecision = checkoutSubscriptionDecision({
      currentId: currentBilling?.stripe_subscription_id,
      currentCreated,
      incomingId: incomingSubscription.id,
      incomingCreated: incomingSubscription.created,
    });
    if (checkoutDecision !== "ignore") {
      const checkoutStatus = String(incomingSubscription.status || "inactive");
      const checkoutPeriodEnd = incomingSubscription.current_period_end || incomingSubscription.items?.data?.[0]?.current_period_end || null;
      if (checkoutDecision === "adopt") {
        // A new subscription starts a new event-ordering stream. Reset the
        // webhook cursor even if an old subscription produced a later event.
        await c.env.DB.prepare("UPDATE accounts SET stripe_customer_id = ?, stripe_subscription_id = ?, billing_subscription_created_at = ?, billing_status = ?, billing_price_id = ?, billing_period_end = ?, billing_cancel_at_period_end = ?, billing_updated_at = ?, billing_event_created_at = ?, billing_event_id = ? WHERE id = ?")
          .bind(customerId, incomingSubscription.id, incomingSubscription.created, checkoutStatus, incomingSubscription.items?.data?.[0]?.price?.id || null, checkoutPeriodEnd, incomingSubscription.cancel_at_period_end ? 1 : 0, Math.floor(Date.now() / 1000), eventCreated, event.id, accountId).run();
      } else {
        // Reprocessing Checkout for the same subscription refreshes live state
        // without moving its event-ordering cursor backwards.
        await c.env.DB.prepare("UPDATE accounts SET stripe_customer_id = ?, billing_subscription_created_at = COALESCE(billing_subscription_created_at, ?), billing_status = ?, billing_price_id = ?, billing_period_end = ?, billing_cancel_at_period_end = ?, billing_updated_at = ?, billing_event_created_at = CASE WHEN COALESCE(billing_event_created_at, 0) < ? THEN ? ELSE billing_event_created_at END, billing_event_id = CASE WHEN COALESCE(billing_event_created_at, 0) < ? THEN ? ELSE billing_event_id END WHERE id = ?")
          .bind(customerId, incomingSubscription.created, checkoutStatus, incomingSubscription.items?.data?.[0]?.price?.id || null, checkoutPeriodEnd, incomingSubscription.cancel_at_period_end ? 1 : 0, Math.floor(Date.now() / 1000), eventCreated, eventCreated, eventCreated, event.id, accountId).run();
      }
    }
    await c.env.DB.prepare("UPDATE stripe_events SET account_id = ? WHERE id = ?").bind(accountId, event.id).run();
  }
  if (event.type === "invoice.paid" && accountId && invoiceSubscriptionId) {
    const invoiceLines = Array.isArray(object.lines?.data) ? object.lines.data : [];
    for (const line of invoiceLines) {
      const proration = Boolean(
        line.proration
        || line.parent?.subscription_item_details?.proration,
      );
      if (proration) continue;
      const checkoutId = String(
        line.metadata?.affiliate_checkout_id
        || object.parent?.subscription_details?.metadata?.affiliate_checkout_id
        || "",
      );
      const priceId = String(line.pricing?.price_details?.price || line.price?.id || "");
      if (!checkoutId || !priceId || !line.id) continue;
      if (String(line.currency || object.currency || "").toLowerCase() !== "usd") continue;
      const pretaxCredits = Array.isArray(line.pretax_credit_amounts)
        ? line.pretax_credit_amounts.reduce((sum: number, credit: any) => sum + Number(credit.amount || 0), 0)
        : Array.isArray(line.discount_amounts)
          ? line.discount_amounts.reduce((sum: number, discount: any) => sum + Number(discount.amount || 0), 0)
          : 0;
      const subtotalMinor = Number(line.subtotal ?? line.amount_excluding_tax ?? line.amount ?? 0);
      const eligibleRevenueMinor = Math.max(0, subtotalMinor - pretaxCredits);
      if (!eligibleRevenueMinor) continue;
      const serviceStartAt = Number(line.period?.start || 0);
      const serviceEndAt = Number(line.period?.end || 0);
      if (!Number.isSafeInteger(serviceStartAt) || !Number.isSafeInteger(serviceEndAt)
        || serviceEndAt <= serviceStartAt) continue;
      const settlement = await settleStripeInvoiceInDb(c.env.DB, {
        checkoutId,
        invoiceId: String(object.id),
        paymentId: String(object.payment_intent || object.id),
        subscriptionId: invoiceSubscriptionId,
        lineId: String(line.id),
        priceId,
        currency: "usd",
        discountedAmountExcludingTaxMinor: eligibleRevenueMinor,
        processingFeeMinor: 0,
        serviceStartAt,
        serviceEndAt,
        paidAt: Number(object.status_transitions?.paid_at || eventCreated),
        maturationSeconds: 60 * 24 * 60 * 60,
      });
      if (settlement.created) await recordAffiliateConversion(c, accountId, "stripe");
      await recordFunnelExperimentConversionInDb(c.env.DB, {
        accountId,
        provider: "stripe",
        sourceKey: `invoice:${String(object.id)}:line:${String(line.id)}`,
      });
    }
    await c.env.DB.prepare("UPDATE stripe_events SET account_id = ? WHERE id = ?").bind(accountId, event.id).run();
  }
  if (event.type === "charge.refunded") {
    const paymentId = typeof object.payment_intent === "string" ? object.payment_intent : "";
    const originalChargeMinor = Number(object.amount || 0);
    const refunds = Array.isArray(object.refunds?.data) ? object.refunds.data : [];
    if (paymentId && originalChargeMinor > 0) {
      for (const refund of refunds) {
        if (!refund?.id || Number(refund.amount || 0) <= 0) continue;
        await recordPendingStripeFinancialEventInDb(c.env.DB, {
          kind: "refund", sourceKey: `refund:${String(refund.id)}`, paymentId,
          amountMinor: Number(refund.amount), originalAmountMinor: originalChargeMinor,
          occurredAt: Number(refund.created || eventCreated),
        });
      }
    }
    if (accountId) {
      await c.env.DB.prepare("UPDATE stripe_events SET account_id = ? WHERE id = ?").bind(accountId, event.id).run();
    }
  }
  if ((event.type === "credit_note.created" || event.type === "credit_note.updated")
    && object.status !== "void" && !object.refund) {
    const invoiceId = typeof object.invoice === "string" ? object.invoice : String(object.invoice?.id || "");
    const creditNoteId = String(object.id || "");
    const lines = Array.isArray(object.lines?.data) ? object.lines.data : [];
    for (const line of lines) {
      const invoiceLineId = typeof line.invoice_line_item === "string"
        ? line.invoice_line_item
        : String(line.invoice_line_item?.id || "");
      const creditedEligibleRevenueMinor = Number(line.amount_excluding_tax ?? line.amount ?? 0);
      if (!invoiceId || !creditNoteId || !invoiceLineId || creditedEligibleRevenueMinor <= 0) continue;
      await recordPendingStripeFinancialEventInDb(c.env.DB, {
        kind: "credit_note", sourceKey: `credit_note:${creditNoteId}:line:${invoiceLineId}`,
        invoiceId, invoiceLineId, amountMinor: creditedEligibleRevenueMinor,
        occurredAt: Number(object.created || eventCreated),
      });
    }
  }
  if (event.type === "charge.dispute.created") {
    const paymentId = typeof object.payment_intent === "string" ? object.payment_intent : "";
    const disputeId = String(object.id || "");
    if (paymentId && disputeId) {
      await recordPendingStripeFinancialEventInDb(c.env.DB, {
        kind: "dispute_open", sourceKey: `dispute:${disputeId}:opened`,
        paymentId, disputeId, occurredAt: Number(object.created || eventCreated),
      });
    }
  }
  if (event.type === "charge.dispute.closed") {
    const disputeId = String(object.id || "");
    const outcome = object.status === "won" || object.status === "warning_closed"
      ? "won"
      : object.status === "lost" ? "lost" : null;
    if (disputeId && outcome) {
      await recordPendingStripeFinancialEventInDb(c.env.DB, {
        kind: "dispute_close", sourceKey: `dispute:${disputeId}:${outcome}`,
        disputeId, outcome, occurredAt: Number(object.created || eventCreated),
      });
    }
  }
  if (event.type.startsWith("customer.subscription.") && accountId && subscriptionObject) {
    const currentBilling = await c.env.DB.prepare("SELECT stripe_subscription_id FROM accounts WHERE id = ?")
      .bind(accountId).first<{ stripe_subscription_id: string | null }>();
    const incomingSubscriptionId = String(subscriptionObject.id || object.id || "");
    if (!subscriptionEventMatchesCurrent(currentBilling?.stripe_subscription_id, incomingSubscriptionId)) {
      // A delayed event from an older Stripe subscription must never replace the
      // account's current subscription or revoke its entitlement.
      await c.env.DB.prepare("UPDATE stripe_events SET account_id = ? WHERE id = ?").bind(accountId, event.id).run();
      subscriptionObject = null;
    }
  }
  if (event.type.startsWith("customer.subscription.") && accountId && subscriptionObject) {
    const status = event.type.endsWith(".deleted") ? "canceled" : String(subscriptionObject.status || "inactive");
    const periodEnd = subscriptionObject.current_period_end || subscriptionObject.items?.data?.[0]?.current_period_end || null;
    const subscriptionUpdate = await c.env.DB.prepare("UPDATE accounts SET stripe_customer_id = COALESCE(?, stripe_customer_id), stripe_subscription_id = ?, billing_subscription_created_at = COALESCE(?, billing_subscription_created_at), billing_status = ?, trial_used_at = CASE WHEN ? = 'trialing' THEN COALESCE(trial_used_at, ?) ELSE trial_used_at END, billing_price_id = ?, billing_period_end = ?, billing_cancel_at_period_end = ?, billing_updated_at = ?, billing_event_created_at = ?, billing_event_id = ? WHERE id = ? AND (COALESCE(billing_event_created_at, 0) < ? OR (COALESCE(billing_event_created_at, 0) = ? AND COALESCE(billing_event_id, '') < ?))")
      .bind(customerId, subscriptionObject.id || object.id || null, subscriptionObject.created || null, status, status, Math.floor(Date.now() / 1000), subscriptionObject.items?.data?.[0]?.price?.id || null, periodEnd, subscriptionObject.cancel_at_period_end ? 1 : 0, Math.floor(Date.now() / 1000), eventCreated, event.id, accountId, eventCreated, eventCreated, event.id).run();
    await c.env.DB.prepare("UPDATE stripe_events SET account_id = ? WHERE id = ?").bind(accountId, event.id).run();
    if (event.type === "customer.subscription.created" && ["active", "trialing"].includes(status) && c.env.EMAIL_QUEUE && emailEnabled(c.env)) {
      const account = await c.env.DB.prepare("SELECT email, stripe_subscription_id, billing_status FROM accounts WHERE id = ?").bind(accountId).first<{ email: string; stripe_subscription_id: string | null; billing_status: string }>();
      if (account?.email && object.id && account.stripe_subscription_id === String(object.id) && ["active", "trialing"].includes(account.billing_status)) {
        const idempotencyKey = `subscription-welcome:${accountId}:${String(object.id)}`;
        const welcome = await c.env.DB.prepare(
          `INSERT OR IGNORE INTO email_delivery_log (idempotency_key, status, recipient, kind, created_at)
           VALUES (?, 'pending', ?, 'subscription-welcome', ?)`
        ).bind(idempotencyKey, account.email, Math.floor(Date.now() / 1000)).run();
        let shouldQueue = Boolean(welcome.meta.changes);
        if (!welcome.meta.changes) {
          const existing = await c.env.DB.prepare("SELECT status, created_at FROM email_delivery_log WHERE idempotency_key = ?").bind(idempotencyKey).first<{ status: string; created_at: number }>();
          if (existing?.status === "sent" || existing?.status === "queued") shouldQueue = false;
          else if (existing?.status === "pending" && Math.floor(Date.now() / 1000) - Number(existing.created_at || 0) < 300) {
            throw new Error("Subscription activation email is already being queued.");
          } else {
            const reclaimed = await c.env.DB.prepare("UPDATE email_delivery_log SET status = 'pending', created_at = ? WHERE idempotency_key = ? AND status = 'pending' AND created_at < ?")
              .bind(Math.floor(Date.now() / 1000), idempotencyKey, Math.floor(Date.now() / 1000) - 300).run();
            if (reclaimed.meta.changes !== 1) throw new Error("Subscription activation email claim could not be recovered.");
            shouldQueue = true;
          }
        }
        if (shouldQueue) {
          const billingUrl = `https://www.${c.env.ROOT_DOMAIN}/admin/billing`;
          try {
            await c.env.EMAIL_QUEUE.send({
              kind: "email-delivery",
              emailKind: "subscription-active",
              idempotencyKey,
              to: account.email,
              ...subscriptionActiveEmail({ billingUrl, plan: subscriptionObject.items?.data?.[0]?.price?.id === c.env.STRIPE_YEARLY_PRICE_ID ? "yearly" : subscriptionObject.items?.data?.[0]?.price?.id === c.env.STRIPE_MONTHLY_PRICE_ID ? "monthly" : undefined, trialDays: status === "trialing" ? TRIAL_PERIOD_DAYS : null }),
            } satisfies EmailJobMessage);
            await c.env.DB.prepare("UPDATE email_delivery_log SET status = 'queued' WHERE idempotency_key = ? AND status = 'pending'").bind(idempotencyKey).run();
          } catch (error) {
            await c.env.DB.prepare("DELETE FROM email_delivery_log WHERE idempotency_key = ? AND status = 'pending'").bind(idempotencyKey).run();
            throw error;
          }
        }
      }
    }
  }
  if (event.type === "invoice.payment_failed" && accountId && subscriptionObject) {
    // Preserve the authoritative Stripe status. In particular, an initial
    // failed payment can be `incomplete`/`incomplete_expired`/`paused`; mapping
    // those to `past_due` would incorrectly grant Pro access.
    const stripeStatus = String(subscriptionObject.status || "inactive");
    const reconciledStatus = ["active", "trialing", "past_due", "canceled", "unpaid", "incomplete", "incomplete_expired", "paused"].includes(stripeStatus)
      ? stripeStatus
      : "inactive";
    await c.env.DB.prepare("UPDATE accounts SET billing_status = ?, billing_updated_at = ?, billing_event_created_at = ?, billing_event_id = ? WHERE id = ? AND (COALESCE(billing_event_created_at, 0) < ? OR (COALESCE(billing_event_created_at, 0) = ? AND COALESCE(billing_event_id, '') < ?))").bind(reconciledStatus, Math.floor(Date.now() / 1000), eventCreated, event.id, accountId, eventCreated, eventCreated, event.id).run();
    await c.env.DB.prepare("UPDATE stripe_events SET account_id = ? WHERE id = ?").bind(accountId, event.id).run();
  }
    await c.env.DB.prepare("UPDATE stripe_events SET status = 'processed', processed_at = ?, last_error = NULL WHERE id = ?").bind(Math.floor(Date.now() / 1000), event.id).run();
    return c.json({ received: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500);
    await c.env.DB.prepare("UPDATE stripe_events SET status = 'failed', last_error = ? WHERE id = ?").bind(detail, event.id).run().catch(() => undefined);
    console.error(JSON.stringify({ message: "Stripe webhook processing failed", eventId: event.id, error: detail }));
    return c.json({ error: "webhook processing failed" }, 500);
  }
});

app.post("/manage-subscriptions/:token", async (c) => {
  const token = c.req.param("token");
  const identity = await c.env.DB.prepare("SELECT email FROM subscription_manage_tokens WHERE token = ?")
    .bind(token).first<{ email: string }>();
  if (!identity) return c.text("Invalid subscription management link", 404);
  const form = await c.req.formData();
  const selected = new Set(form.getAll("subscription").map(String));
  const subscriptions = await c.env.DB.prepare("SELECT id FROM subscribers WHERE email = ?")
    .bind(identity.email).all<{ id: number }>();
  const remove = subscriptions.results.filter((row) => !selected.has(String(row.id)));
  if (remove.length) await c.env.DB.batch(remove.map((row) => c.env.DB.prepare("DELETE FROM subscribers WHERE id = ? AND email = ?").bind(row.id, identity.email)));
  const remaining = await c.env.DB.prepare("SELECT s.id, t.title, t.slug, t.custom_domain FROM subscribers s JOIN tenants t ON t.id = s.tenant_id WHERE s.email = ? AND s.confirmed_at IS NOT NULL ORDER BY t.title")
    .bind(identity.email).all<{ id: number; title: string; slug: string; custom_domain?: string | null }>();
  return c.html(subscriptionManagePage(identity.email, remaining.results, token, "Your subscription preferences have been saved."));
});

// Unsubscribe: GET shows a confirm page; POST (also one-click) removes.
app.get("/unsubscribe/:token", async (c) => {
  const row = await c.env.DB.prepare(
    "SELECT tenant_id, email FROM subscribers WHERE token = ?"
  )
    .bind(c.req.param("token"))
    .first<{ tenant_id: number; email: string }>();
  if (!row) {
    const t = await resolveTenant(c.env, c.req.header("host") || "");
    const body = `<p>This unsubscribe link is invalid or already used.</p>`;
    return t
      ? c.html(renderSimplePage(t, "Unsubscribe", body), 404)
      : c.text("Invalid unsubscribe link", 404);
  }
  const tenant = await tenantById(c.env, row.tenant_id);
  if (!tenant) return c.text("This unsubscribe link is invalid or already used.", 404);
  return c.html(
    renderSimplePage(
      tenant,
      "Unsubscribe",
      `<p>Unsubscribe <strong>${esc(row.email)}</strong> from ${esc(tenant.title)}?</p>
       <form method="post" action="/unsubscribe/${esc(c.req.param("token"))}" style="margin-top:1rem">
         <button type="submit" style="font:inherit;background:var(--accent);color:#fff;border:none;border-radius:6px;padding:0.6rem 1.1rem;cursor:pointer">Unsubscribe</button>
       </form>`
    )
  );
});

app.post("/unsubscribe/:token", async (c) => {
  const row = await c.env.DB.prepare(
    "SELECT tenant_id FROM subscribers WHERE token = ?"
  )
    .bind(c.req.param("token"))
    .first<{ tenant_id: number }>();
  const deleted = await c.env.DB.prepare("DELETE FROM subscribers WHERE token = ?")
    .bind(c.req.param("token"))
    .run();
  if (row && deleted.meta.changes) try { recordCustomEvent(c.env, row.tenant_id, { name: "email_unsubscribed", path: "/", visitor: "", country: "", device: "", browser: "" }); } catch {}
  const tenant = row ? await tenantById(c.env, row.tenant_id) : null;
  if (!tenant) return c.text("You've been unsubscribed.", 200);
  return c.html(
    renderSimplePage(tenant, "Unsubscribed", `<p>You've been unsubscribed from ${esc(tenant.title)}. Sorry to see you go.</p>`)
  );
});

app.get("/affiliate-offer", async (c) => {
  const host = (c.req.header("host") || "").split(":")[0].toLowerCase();
  if (host !== `www.${c.env.ROOT_DOMAIN.toLowerCase()}`) {
    return c.redirect(`https://www.${c.env.ROOT_DOMAIN}/affiliate-offer`, 301);
  }
  const signingSecrets = String(c.env.AFFILIATE_REFERRAL_COOKIE_SECRETS || "").split(",").map((secret) => secret.trim()).filter(Boolean);
  if (!await hasActiveReferralOffer(c.req.raw, c.env.DB, signingSecrets, Math.floor(Date.now() / 1000))) {
    return c.redirect("/", 302);
  }
  const now = Math.floor(Date.now() / 1000);
  let variant: "control" | "focused" = "control";
  let upgradedCookie: string | null = null;
  try {
    const experiment = await loadAffiliateOfferExperimentInDb(c.env.DB, c.env.AFFILIATE_OFFER_EXPERIMENT);
    if (experiment && !isAutomatedExperimentRequest(c.req.raw)) {
      if (experiment.status === "running") {
        const prepared = await prepareReferralExperiment(c.req.raw, signingSecrets, now, experiment);
        if (prepared) {
        const result = await assignAndExposeFunnelExperimentInDb(c.env.DB, {
          journeyId: prepared.assignment.journeyId,
          experimentKey: prepared.assignment.experimentKey,
          variant: prepared.assignment.variant,
          affiliateId: prepared.referral.affiliateId,
          policyVersion: prepared.referral.policyVersion,
          assignedAt: prepared.assignment.assignedAt,
          exposedAt: now,
        });
        variant = result.assignment.variant;
        upgradedCookie = prepared.setCookie;
        if (!analyticsConsentRequired(c.req.raw.cf?.country)) recordAffiliateFunnelEvent(c.env, result.assignment.affiliateId, {
          name: "affiliate_offer_exposure", source: "link", policyVersion: result.assignment.policyVersion,
          experimentKey: result.assignment.experimentKey, variant: result.assignment.variant,
        });
        }
      } else {
        const signed = await readReferralExperiment(c.req.raw, signingSecrets, now);
        const existing = signed?.assignment.experimentKey === experiment.experimentKey
          ? await loadFunnelExperimentAssignmentInDb(c.env.DB, experiment.experimentKey, signed.assignment.journeyId)
          : null;
        if (existing) variant = existing.variant;
        else if (experiment.status === "completed" && experiment.winnerVariant) variant = experiment.winnerVariant;
      }
    }
  } catch (error) {
    console.error(JSON.stringify({ message: "Affiliate offer experiment assignment failed closed", error: error instanceof Error ? error.message : String(error) }));
  }
  const response = new Response(renderAffiliateOfferPage(homepage, c.env.ROOT_DOMAIN, variant), {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" },
  });
  if (upgradedCookie) response.headers.append("set-cookie", upgradedCookie);
  return response;
});

app.get("/experiment/affiliate-offer/cta", async (c) => {
  const secrets = String(c.env.AFFILIATE_REFERRAL_COOKIE_SECRETS || "").split(",").map((secret) => secret.trim()).filter(Boolean);
  const assignment = await readReferralExperiment(c.req.raw, secrets, Math.floor(Date.now() / 1000));
  if (!assignment) return c.redirect("/", 302);
  await recordFunnelExperimentCtaInDb(c.env.DB, assignment.assignment.journeyId, Math.floor(Date.now() / 1000));
  if (!analyticsConsentRequired(c.req.raw.cf?.country)) recordAffiliateFunnelEvent(c.env, assignment.referral.affiliateId, {
    name: "affiliate_offer_cta", source: "link", policyVersion: assignment.referral.policyVersion,
    experimentKey: assignment.assignment.experimentKey, variant: assignment.assignment.variant,
  });
  return c.redirect("/signup", 302);
});

// Home page: list of published posts.
async function serveBlogHome(c: any, tenant: Tenant, basePath: string): Promise<Response> {
  return serveCached(c, async () => {

    const requestedPage = Number(c.req.query("page") || "1");
    const pageNumber = Number.isInteger(requestedPage) ? Math.max(1, Math.min(requestedPage, 100)) : 1;
    const pageSize = 6;
    const offset = pageNumber === 1 ? 0 : 1 + (pageNumber - 1) * pageSize;
    const postsPromise = tenantDb(c.env, tenant).prepare(
      "SELECT * FROM posts WHERE tenant_id = ? AND published = 1 ORDER BY created_at DESC LIMIT ? OFFSET ?"
    ).bind(tenant.id, pageNumber === 1 ? pageSize + 2 : pageSize + 1, offset).all<Post>();
    const navigationPagesPromise = tenantDb(c.env, tenant).prepare(
      "SELECT slug, COALESCE(navigation_label, title) AS label, navigation_order, navigation_new_tab FROM pages WHERE tenant_id = ? AND published = 1 AND show_in_navigation = 1 ORDER BY navigation_order, title LIMIT 6"
    ).bind(tenant.id).all<{ slug: string; label: string; navigation_order: number; navigation_new_tab?: number }>();
    const popularityPromise = (c.env.DB as D1Database).prepare(
      `SELECT path, score, reader_days_30
         FROM post_popularity
        WHERE tenant_id = ? AND reader_days_30 >= 3
        ORDER BY score DESC, reader_days_30 DESC, path
        LIMIT 3`
    ).bind(tenant.id).all<{ path: string; score: number; reader_days_30: number }>().catch((error) => {
      // A missing migration or transient ranking failure must never make the
      // public blog unavailable. Keep the last normal homepage layout instead.
      console.error(JSON.stringify({
        message: "popular posts lookup failed",
        tenantId: tenant.id,
        error: error instanceof Error ? error.message : String(error),
      }));
      return { results: [] as { path: string; score: number; reader_days_30: number }[] };
    });
    const [{ results: queriedPosts }, popularity, navigationPages] = await Promise.all([postsPromise, popularityPromise, navigationPagesPromise]);
    const navigationItems: NavigationItem[] = mergeNavigationItems(tenant, navigationPages.results);
    const displayLimit = pageNumber === 1 ? pageSize + 1 : pageSize;
    const hasMorePosts = queriedPosts.length > displayLimit;
    const results = queriedPosts.slice(0, displayLimit);
    let popularPosts: Post[] = [];
    if (pageNumber === 1 && popularity.results.length) {
      const popularSlugs = popularity.results.map((row) => row.path.replace(/^\/+/, "")).filter(Boolean).slice(0, 3);
      if (popularSlugs.length) {
        const placeholders = popularSlugs.map(() => "?").join(",");
        const popularRows = await tenantDb(c.env, tenant).prepare(
          `SELECT * FROM posts WHERE tenant_id = ? AND published = 1 AND slug IN (${placeholders})`
        ).bind(tenant.id, ...popularSlugs).all<Post>();
        const postsBySlug = new Map(popularRows.results.map((post) => [post.slug, post]));
        popularPosts = popularSlugs.map((slug) => postsBySlug.get(slug)).filter((post): post is Post => Boolean(post));
      }
    }

    return new Response(renderHome(tenant, results, originOf(c), analyticsConsentRequired(c.req.raw.cf?.country), popularPosts, navigationItems, pageNumber, hasMorePosts, basePath, subscribeTurnstileKey(c)), {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }, true);
}

app.get("/", async (c) => {
  const host = (c.req.header("host") || "").split(":")[0].toLowerCase();
  const affiliateCookieSecrets = String(c.env.AFFILIATE_REFERRAL_COOKIE_SECRETS || "").split(",").map((secret) => secret.trim()).filter(Boolean);
  if (host === `www.${c.env.ROOT_DOMAIN.toLowerCase()}` && affiliateCookieSecrets.length) {
    const referral = await handleReferralLink(
      c.req.raw,
      c.env.DB,
      affiliateCookieSecrets,
      Math.floor(Date.now() / 1000),
      analyticsConsentRequired(c.req.raw.cf?.country)
        ? undefined
        : (event) => recordAffiliateFunnelEvent(c.env, event.affiliateId, event),
    );
    if (referral) return referral;
  }
  if (host === `www.${c.env.ROOT_DOMAIN.toLowerCase()}`) {
    return new Response(homepage, {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=0, s-maxage=0, must-revalidate",
      },
    });
  }
  const legacy = await legacySlugRedirect(c);
  if (legacy) return legacy;
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant)
    return new Response(renderNotFound(null), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  const requestedPageRoot = Number(c.req.query("page") || "1");
  const rootPageNumber = Number.isInteger(requestedPageRoot) ? Math.max(1, Math.min(requestedPageRoot, 100)) : 1;
  if (tenant.home_landing_page_id) {
    const homepage = await getHomepageLandingPage(c.env, tenant);
    if (homepage) {
      if (rootPageNumber > 1) return c.redirect(`/blog?page=${rootPageNumber}`, 301);
      return serveCached(c, async () => new Response(await renderLandingHtml(c, tenant, homepage, { isHomepage: true, origin: originOf(c) }), {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
      }), true);
    }
  }
  return serveBlogHome(c, tenant, "/");
});

app.get("/blog", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant)
    return new Response(renderNotFound(null), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  const homepage = tenant.home_landing_page_id ? await getHomepageLandingPage(c.env, tenant) : null;
  if (homepage) return serveBlogHome(c, tenant, "/blog");
  const requestedPageBlog = Number(c.req.query("page") || "1");
  const blogPageNumber = Number.isInteger(requestedPageBlog) ? Math.max(1, Math.min(requestedPageBlog, 100)) : 1;
  return c.redirect(blogPageNumber > 1 ? `/?page=${blogPageNumber}` : "/", 301);
});


// A single post: /<slug>. This is the catch-all, so it goes last.
async function publishedRelatedPosts(env: Bindings, tenant: Tenant, post: Post): Promise<any[]> {
  try {
    const tags = (() => { try { const v = JSON.parse(post.tags_json || "[]"); return Array.isArray(v) ? v.slice(0, 3) : []; } catch { return []; } })();
    if (!tags.length) return [];
    const { results } = await tenantDb(env, tenant).prepare(
      `SELECT * FROM posts WHERE tenant_id = ? AND published = 1 AND id != ? ORDER BY created_at DESC LIMIT 20`
    ).bind(tenant.id, post.id).all<any>();
    return results
      .map((r: any) => {
        let other: string[] = [];
        try { other = JSON.parse(r.tags_json || "[]"); } catch {}
        const overlap = tags.filter((tag: string) => other.includes(tag)).length;
        return { post: r, overlap };
      })
      .filter((x: any) => x.overlap > 0)
      .sort((a: any, b: any) => b.overlap - a.overlap || b.post.created_at - a.post.created_at)
      .slice(0, 3)
      .map((x: any) => x.post);
  } catch { return []; }
}

// Blog members (any role: owner or delegate) can preview their drafts on the
// public URL. This runs outside the shared edge cache so draft HTML is never
// cached for strangers; responses are private, no-store, and noindexed.
// Strangers and logged-out visitors fall through to the published-only path
// and see a 404, which reveals nothing about the draft's existence.
async function serveDraftPreview(c: any): Promise<Response | null> {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant) return null;
  const post = await tenantDb(c.env, tenant).prepare(
    "SELECT * FROM posts WHERE tenant_id = ? AND slug = ?"
  ).bind(tenant.id, c.req.param("slug")).first<Post>();
  if (!post || post.published) return null;
  const account = await currentAccount(c);
  const role = account ? await membershipRoleFor(c.env, account.id, tenant.id) : null;
  let allowed = !!role;
  // Shareable token link: works on any host with no session, so drafts open
  // on custom domains too. Hashed comparison, expiry enforced.
  if (!allowed) {
    const token = String(c.req.query("preview") ?? "");
    if (token.length >= 32 && post.preview_token_hash) {
      const now = Math.floor(Date.now() / 1000);
      allowed = (await sha256hex(token)) === post.preview_token_hash
        && (post.preview_token_expires_at ?? 0) > now;
    }
  }
  if (!allowed) return null;
  let htmlBody = renderMarkdown(post.body_md);
  if (htmlBody.includes("twitter-tweet")) htmlBody = await expandTweetEmbeds(htmlBody);
  if (htmlBody.includes("youtube-embed")) htmlBody = expandYoutubeEmbeds(htmlBody);
  if (htmlBody.includes("bitchute-embed")) htmlBody = expandBitchuteEmbeds(htmlBody);
  const relatedPosts = await publishedRelatedPosts(c.env, tenant, post);
  return new Response(
    renderPost(tenant, post, htmlBody, originOf(c), adminOriginOf(c), analyticsConsentRequired(c.req.raw.cf?.country), relatedPosts, true, "", subscribeTurnstileKey(c)),
    {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" },
    }
  );
}

// Old Blogger URLs (/YYYY/MM/slug.html for posts, /p/slug.html for pages)
// 301 to the imported item so backlinks and search results keep working.
async function bloggerLegacyRedirect(c: any, requestPath: string): Promise<Response | null> {
  const legacyPath = requestPath.toLowerCase();
  if (!/^\/\d{4}\/\d{2}\/[^/]+\.html?$/.test(legacyPath) && !/^\/p\/[^/]+\.html?$/.test(legacyPath)) return null;
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant) return null;
  let record: { item_type: string; slug: string } | null = null;
  try {
    record = (await tenantDb(c.env, tenant).prepare(
      "SELECT item_type, slug FROM import_records WHERE tenant_id = ? AND legacy_path = ?"
    ).bind(tenant.id, legacyPath).first()) as { item_type: string; slug: string } | null;
  } catch {
    // Rolling deploy before migration 084: behave as if no mapping exists.
    return null;
  }
  if (!record) return null;
  const table = record.item_type === "page" ? "pages" : "posts";
  const target = record.item_type === "page" ? `/pages/${record.slug}` : `/${record.slug}`;
  let live: { ok: number } | null = null;
  try {
    live = (await tenantDb(c.env, tenant).prepare(
      `SELECT 1 AS ok FROM ${table} WHERE tenant_id = ? AND slug = ? AND published = 1`
    ).bind(tenant.id, record.slug).first()) as { ok: number } | null;
  } catch {
    return null;
  }
  if (!live) return null;
  return c.redirect(target, 301);
}

app.use("/p/:file", async (c, next) => {
  const hit = await bloggerLegacyRedirect(c, c.req.path);
  if (hit) return hit;
  await next();
});

app.use("/:year/:month/:file", async (c, next) => {
  const hit = await bloggerLegacyRedirect(c, c.req.path);
  if (hit) return hit;
  await next();
});

app.get("/pages/:slug", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant) return c.text("Not found", 404);
  const page = await tenantDb(c.env, tenant).prepare(
    "SELECT * FROM pages WHERE tenant_id = ? AND slug = ? AND published = 1"
  ).bind(tenant.id, c.req.param("slug")).first<Page>();
  if (!page) return c.html(renderNotFound(tenant, analyticsConsentRequired(c.req.raw.cf?.country)), 404);
  const navigationRows = await tenantDb(c.env, tenant).prepare(
    "SELECT slug, COALESCE(navigation_label, title) AS label, navigation_order, navigation_new_tab FROM pages WHERE tenant_id = ? AND published = 1 AND show_in_navigation = 1 ORDER BY navigation_order, title LIMIT 6"
  ).bind(tenant.id).all<{ slug: string; label: string; navigation_order: number; navigation_new_tab?: number }>();
  const navigationItems: NavigationItem[] = (() => {
    const pageItems: Array<{ label: string; href: string; order: number; newTab: boolean }> = navigationRows.results.map((row) => ({ label: row.label, href: `/pages/${row.slug}`, order: row.navigation_order ?? 0, newTab: !!row.navigation_new_tab }));
    const linkItems: Array<{ label: string; href: string; order: number; newTab: boolean }> = parseNavigationLinks(tenant as any).map((link) => ({ label: link.label, href: link.href, order: link.order, newTab: navigationLinkNewTab(link) }));
    const merged = [...pageItems, ...linkItems].sort((a, b) => a.order === b.order ? a.label.localeCompare(b.label) : a.order - b.order).slice(0, 6);
    return merged.map(({ label, href, newTab }) => ({ label, href, newTab }));
  })();
  const account = await currentAccount(c);
  let isOwner = false;
  if (account) {
    const role = await membershipRoleFor(c.env, account.id, tenant.id);
    if (role) isOwner = true;
  }
  let _pageHtml = renderMarkdown(page.body_md);
  if (_pageHtml.includes("twitter-tweet")) _pageHtml = await expandTweetEmbeds(_pageHtml);
  if (_pageHtml.includes("youtube-embed")) _pageHtml = expandYoutubeEmbeds(_pageHtml);
  if (_pageHtml.includes("bitchute-embed")) _pageHtml = expandBitchuteEmbeds(_pageHtml);
  return c.html(renderPage(tenant, page, _pageHtml, originOf(c), analyticsConsentRequired(c.req.raw.cf?.country), isOwner, navigationItems));
});


app.get("/landing/:slug", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant) return c.text("Not found", 404);
  let page: LandingPage | null = null;
  try {
    page = await getLandingPageBySlug(c.env, tenant, c.req.param("slug"));
  } catch { page = null; }
  if (!page) return c.html(renderNotFound(tenant, analyticsConsentRequired(c.req.raw.cf?.country)), 404);
  if (!page.published) {
    // Draft preview: owner only, outside the shared cache, never reveals
    // existence to anyone else (modelled on serveDraftPreview, plus
    // x-robots-tag per the landing spec).
    const account = await currentAccount(c);
    const role = account ? await membershipRoleFor(c.env, account.id, tenant.id) : null;
    if (role !== "owner") return c.html(renderNotFound(tenant, analyticsConsentRequired(c.req.raw.cf?.country)), 404);
    const html = await renderLandingHtml(c, tenant, page, { isHomepage: false, origin: originOf(c), preview: true });
    return new Response(html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "x-robots-tag": "noindex" },
    });
  }
  const eligible = await tenantCanUseLandingPages(c.env, tenant.id).catch(() => false);
  if (!eligible) return c.html(renderNotFound(tenant, analyticsConsentRequired(c.req.raw.cf?.country)), 404);
  const isHomepage = Number(tenant.home_landing_page_id ?? 0) === page.id;
  return serveCached(c, async () => new Response(await renderLandingHtml(c, tenant, page, { isHomepage, origin: originOf(c) }), {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  }), true);
});

app.get("/:slug", async (c) => {
  const legacy = await legacySlugRedirect(c);
  if (legacy) return legacy;
  const preview = await serveDraftPreview(c);
  if (preview) return preview;
  return serveCached(c, async () => {
    const tenant = await resolveTenant(c.env, c.req.header("host") || "");
    if (!tenant)
      return new Response(renderNotFound(null), {
        status: 404,
        headers: { "content-type": "text/html; charset=utf-8" },
      });

    const post = await tenantDb(c.env, tenant).prepare(
      "SELECT * FROM posts WHERE tenant_id = ? AND slug = ? AND published = 1"
    )
      .bind(tenant.id, c.req.param("slug"))
      .first<Post>();

    if (!post)
      return new Response(renderNotFound(tenant, analyticsConsentRequired(c.req.raw.cf?.country)), {
        status: 404,
        headers: { "content-type": "text/html; charset=utf-8" },
      });

    let htmlBody = renderMarkdown(post.body_md);
    if (htmlBody.includes("twitter-tweet")) htmlBody = await expandTweetEmbeds(htmlBody);
    if (htmlBody.includes("youtube-embed")) htmlBody = expandYoutubeEmbeds(htmlBody);
    if (htmlBody.includes("bitchute-embed")) htmlBody = expandBitchuteEmbeds(htmlBody);
    const relatedPosts = await publishedRelatedPosts(c.env, tenant, post);
    let commentSection = "";
    if (tenant.comments_enabled) {
      try {
        const { results } = await tenantDb(c.env, tenant).prepare(
          "SELECT id, parent_id, author_name, body, created_at, status, avatar_hue, avatar_key, website, likes, dislikes FROM comments WHERE tenant_id = ? AND post_id = ? ORDER BY id ASC LIMIT 2000"
        ).bind(tenant.id, post.id).all<any>();
        commentSection = renderCommentSection(post, results);
      } catch {}
    }
    return new Response(renderPost(tenant, post, htmlBody, originOf(c), adminOriginOf(c), analyticsConsentRequired(c.req.raw.cf?.country), relatedPosts, false, commentSection, subscribeTurnstileKey(c)), {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }, true);
});

const COMMENT_PAGE_SIZE = 20;

// Paged top-level threads (?cursor=offset) with full subtrees, or flat
// catch-up (?since_id=) for polling clients. Removed bodies never leave the
// server: tombstones carry no author or text.
app.get("/:slug/comments", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant || !tenant.comments_enabled) return c.json({ error: "Comments are not available." }, 404);
  const post = await commentPost(c, tenant);
  if (!post) return c.json({ error: "Comments are not available." }, 404);
  const db = tenantDb(c.env, tenant);
  const sinceRaw = c.req.query("since_id");
  if (sinceRaw != null && sinceRaw !== "") {
    const sinceId = Number(sinceRaw);
    if (!Number.isSafeInteger(sinceId) || sinceId < 0) return c.json({ error: "Invalid cursor." }, 400);
    const { results } = await db.prepare(
      "SELECT id, parent_id, author_name, body, created_at, avatar_hue, avatar_key, website, likes, dislikes FROM comments WHERE tenant_id = ? AND post_id = ? AND status = 'approved' AND id > ? ORDER BY id ASC LIMIT 100"
    ).bind(tenant.id, post.id, sinceId).all<any>();
    return c.json(
      { comments: results.map((r) => ({ id: r.id, parent_id: r.parent_id, author_name: r.author_name, body: r.body, created_at: r.created_at, avatar_hue: r.avatar_hue ?? null, avatar_key: r.avatar_key ?? null, website: r.website ?? null, likes: r.likes ?? 0, dislikes: r.dislikes ?? 0 })) },
      200,
      { "cache-control": "public, max-age=30" }
    );
  }
  const cursorRaw = c.req.query("cursor") ?? "0";
  const cursor = Number(cursorRaw);
  if (!Number.isSafeInteger(cursor) || cursor < 0) return c.json({ error: "Invalid cursor." }, 400);
  const { results } = await db.prepare(
    "SELECT id, parent_id, author_name, body, created_at, status, avatar_hue, avatar_key, website, likes, dislikes FROM comments WHERE tenant_id = ? AND post_id = ? ORDER BY id ASC LIMIT 2000"
  ).bind(tenant.id, post.id).all<any>();
  const { roots } = buildCommentTree(results);
  const page = roots.slice(cursor, cursor + COMMENT_PAGE_SIZE);
  return c.json(
    {
      comments: page.map(commentNodeJson),
      next_cursor: cursor + COMMENT_PAGE_SIZE < roots.length ? cursor + COMMENT_PAGE_SIZE : null,
    },
    200,
    { "cache-control": "public, max-age=30" }
  );
});

// ---------------------------------------------------------------------------
// Blog comments (slice 2: identity + submit; rendering lands in slice 3).
// All comment state lives in the POSTS database; nothing touches the index
// database except the tenant row itself. Rate windows:
//   verification starts: 5/hour per (tenant, email)
//   submits: 20/10min per identity, 200/hour per tenant
//   duplicates: same identity + body within 10 minutes is rejected
// ---------------------------------------------------------------------------
const COMMENT_COOKIE = "bn_comment";
const COMMENT_BODY_MAX = 2000;
const COMMENT_TOKEN_TTL = 86400; // verification links live 24 hours
const COMMENT_START_WINDOW = 3600;
const COMMENT_START_MAX = 5;
const COMMENT_SUBMIT_WINDOW = 600;
const COMMENT_SUBMIT_MAX = 20;
const COMMENT_TENANT_WINDOW = 3600;
const COMMENT_TENANT_MAX = 200;
const COMMENT_DUPLICATE_WINDOW = 600;
const COMMENT_UNVERIFIED_CAP = 10; // held drafts per address; confirmed on click or swept after the token TTL
const COMMENT_VOTE_WINDOW = 60;
const COMMENT_VOTE_MAX = 30;
const COMMENT_IDENTITY_WINDOW = 3600;
const COMMENT_IDENTITY_MAX = 10;
const COMMENT_REPORT_REASONS = ["spam", "harassment", "other"];
const COMMENT_REPORT_WINDOW = 3600;
const COMMENT_REPORT_MAX = 10; // per (tenant, reporter) per hour
const COMMENT_REPORT_TENANT_MAX = 100; // per tenant per hour
const COMMENT_WEBSITE_MAX = 200;

// Reader website addresses are optional everywhere except settings save.
// Normalizes bare domains to https and rejects non-http(s) schemes,
// spaces, and markup so profile links are safe to render as-is.
export function normalizeCommentWebsite(raw: unknown): string | null {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return null;
  if (trimmed.length > COMMENT_WEBSITE_MAX || /[<>\"\s]/.test(trimmed)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (!/^https?:\/\/[^/]+\.[^/]+/i.test(withScheme)) return null;
  return withScheme;
}

function commentRandomToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function setCommentCookie(c: any, token: string): void {
  const secure = new URL(c.req.url).protocol === "https:";
  setCookie(c, COMMENT_COOKIE, token, {
    httpOnly: true,
    secure, // off on http://localhost so the cookie is still sent in dev
    sameSite: "Lax",
    path: "/", // host-scoped: never shared across blogs
    maxAge: 31536000,
  });
}

async function commentPost(c: any, tenant: Tenant): Promise<Post | null> {
  const post = await tenantDb(c.env, tenant).prepare(
    "SELECT * FROM posts WHERE tenant_id = ? AND slug = ?"
  ).bind(tenant.id, c.req.param("slug")).first<Post>();
  if (!post || !post.published) return null;
  return post;
}

async function commentAttemptCount(env: Bindings, tenantId: number, kind: string, emailHash: string | null, since: number): Promise<number> {
  const db = tenantDb(env, await tenantShardTenant(env, tenantId));
  const counted = emailHash
    ? await db.prepare("SELECT COUNT(*) AS count FROM comment_attempts WHERE tenant_id = ? AND email_hash = ? AND kind = ? AND created_at > ?").bind(tenantId, emailHash, kind, since).first<{ count: number }>()
    : await db.prepare("SELECT COUNT(*) AS count FROM comment_attempts WHERE tenant_id = ? AND kind = ? AND created_at > ?").bind(tenantId, kind, since).first<{ count: number }>();
  return counted?.count ?? 0;
}

async function tenantShardTenant(env: Bindings, tenantId: number): Promise<Tenant> {
  // comment_attempts lives in POSTS; resolve the shard from the index tenant row.
  const tenant = await env.DB.prepare("SELECT * FROM tenants WHERE id = ?").bind(tenantId).first<Tenant>();
  return (tenant ?? { shard: "primary" }) as Tenant;
}

async function logCommentAttempt(env: Bindings, tenant: Tenant, kind: string, emailHash: string, now: number): Promise<void> {
  const db = tenantDb(env, tenant);
  await db.prepare("INSERT INTO comment_attempts (tenant_id, email_hash, kind, created_at) VALUES (?, ?, ?, ?)").bind(tenant.id, emailHash, kind, now).run();
  await db.prepare("DELETE FROM comment_attempts WHERE created_at < ?").bind(now - COMMENT_TENANT_WINDOW).run();
}

async function commentIdentityByCookie(env: Bindings, tenant: Tenant, cookie: string): Promise<any | null> {
  const cookieHash = await sha256hex(cookie);
  return tenantDb(env, tenant).prepare(
    "SELECT i.* FROM comment_identities i JOIN comment_sessions s ON s.tenant_id = i.tenant_id AND s.email_hash = i.email_hash WHERE i.tenant_id = ? AND s.cookie_hash = ?"
  ).bind(tenant.id, cookieHash).first();
}

export type CommentRoomEvent =
  | { type: "comment-approved"; comment: { id: number; parent_id: number | null; author_name: string; body: string; created_at: number; avatar_hue?: number | null; avatar_key?: string | null; website?: string | null; likes?: number | null; dislikes?: number | null } }
  | { type: "comment-removed"; id: number }
  | { type: "comment-votes"; comment: { id: number; likes: number; dislikes: number } };

// Best-effort broadcast to the post's room. Fails closed (false) when the
// room is unconfigured or unreachable; the comment stays stored and visible
// on next load or poll regardless.
export async function broadcastCommentEvent(env: Bindings, tenant: Tenant, postId: number, event: CommentRoomEvent): Promise<boolean> {
  try {
    if (!env.COMMENT_ROOMS || !env.COMMENTS_ROOM_SECRET) return false;
    const body = JSON.stringify(event);
    const path = "/internal/broadcast";
    const { nonce, mac } = await signRoomRequest(env.COMMENTS_ROOM_SECRET, "POST", path, body);
    const id = env.COMMENT_ROOMS.idFromName(commentRoomName(tenant.id, postId));
    const res = await env.COMMENT_ROOMS.get(id).fetch(`https://comment-room${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bn-nonce": nonce, "x-bn-mac": mac },
      body,
    });
    return res.ok;
  } catch {
    return false;
  }
}

// Issues (or rotates) the verification token for an address, restamps past
// rows with a carried name/site, and mails the link. Shared by the explicit
// /start route and by first-time submits, which verify the same way.
async function sendCommentVerification(
  c: any, db: any, tenant: Tenant, post: { slug: string },
  input: { email: string; authorName: string; website: string | null; pendingSubscribe: string | null },
): Promise<{ ok: true } | { ok: false; status: 429; error: string }> {
  const now = Math.floor(Date.now() / 1000);
  const emailHash = await sha256hex(input.email.toLowerCase());
  const recent = await commentAttemptCount(c.env, tenant.id, "start", emailHash, now - COMMENT_START_WINDOW);
  if (recent >= COMMENT_START_MAX) return { ok: false, status: 429, error: "Too many verification requests. Try again later." };
  const token = commentRandomToken();
  const tokenHash = await sha256hex(token);
  // Re-verification rotates the token but never clears an existing verified_at.
  const existing = await db.prepare(
    "SELECT email_hash FROM comment_identities WHERE tenant_id = ? AND email_hash = ?"
  ).bind(tenant.id, emailHash).first();
  if (existing) {
    await db.prepare(
      "UPDATE comment_identities SET author_name = ?, website = ?, pending_subscribe_email = ?, token_hash = ?, token_expires_at = ? WHERE tenant_id = ? AND email_hash = ?"
    ).bind(input.authorName, input.website, input.pendingSubscribe, tokenHash, now + COMMENT_TOKEN_TTL, tenant.id, emailHash).run();
  } else {
    await db.prepare(
      "INSERT INTO comment_identities (tenant_id, email_hash, author_name, website, pending_subscribe_email, token_hash, token_expires_at, verified_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)"
    ).bind(tenant.id, emailHash, input.authorName, input.website, input.pendingSubscribe, tokenHash, now + COMMENT_TOKEN_TTL, now).run();
  }
  // Re-verification carries a new name/site (new device): restamp past rows
  // like a settings save, or history diverges by device.
  await db.prepare(
    "UPDATE comments SET author_name = ? WHERE tenant_id = ? AND email_hash = ?"
  ).bind(input.authorName, tenant.id, emailHash).run();
  await db.prepare(
    "UPDATE comments SET website = ? WHERE tenant_id = ? AND email_hash = ?"
  ).bind(input.website, tenant.id, emailHash).run();
  await logCommentAttempt(c.env, tenant, "start", emailHash, now);
  const verifyUrl = `${originOf(c)}/${post.slug}/comments/verify?token=${token}`;
  c.executionCtx.waitUntil(sendEmailDetailed(c.env, { to: input.email, ...commentVerificationEmail({ blogTitle: tenant.title, verifyUrl, authorName: input.authorName, alsoSubscribing: input.pendingSubscribe != null }) }).then((result) => {
    if (!result.ok) console.error(`comment verification email not delivered (tenant=${tenant.id} provider=${result.provider} detail=${result.detail ?? "unknown"})`);
  }));
  return { ok: true };
}

app.post("/:slug/comments/start", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant || !tenant.comments_enabled) return c.json({ error: "Comments are not available." }, 404);
  const post = await commentPost(c, tenant);
  if (!post) return c.json({ error: "Comments are not available." }, 404);
  let payload: any = null;
  try { payload = await c.req.json(); } catch { return c.json({ error: "Invalid request." }, 400); }
  const email = String(payload?.email ?? "").trim();
  const authorName = String(payload?.author_name ?? "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return c.json({ error: "A valid email address is required." }, 400);
  if (!authorName || authorName.length > 60) return c.json({ error: "A display name up to 60 characters is required." }, 400);
  if (!emailEnabled(c.env)) return c.json({ error: "Comment verification email is not available." }, 503);
  const db = tenantDb(c.env, tenant);
  const rawSite = payload?.website;
  const website = rawSite == null || rawSite === "" ? null : normalizeCommentWebsite(rawSite);
  if (rawSite != null && rawSite !== "" && !website) return c.json({ error: "A website address must be a valid http(s) URL." }, 400);
  // A ticked updates box rides verification: the address is stored as pending
  // and confirmed on click, so there is no second confirmation mail.
  const rawSubEmail = payload?.subscribe === true ? String(payload?.subscribe_email ?? "") : "";
  const subEmail = rawSubEmail.trim().toLowerCase();
  const pendingSubscribe = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(subEmail) && subEmail.length <= 254 ? subEmail : null;
  const mailed = await sendCommentVerification(c, db, tenant, post, { email, authorName, website, pendingSubscribe });
  if (!mailed.ok) return c.json({ error: mailed.error }, mailed.status);
  return c.json({ ok: true });
});

app.get("/:slug/comments/verify", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant || !tenant.comments_enabled) return c.text("Comments are not available.", 404);
  const post = await commentPost(c, tenant);
  if (!post) return c.text("Comments are not available.", 404);
  const token = String(c.req.query("token") ?? "");
  if (!token) return c.text("This verification link is invalid or expired.", 400);
  const now = Math.floor(Date.now() / 1000);
  const db = tenantDb(c.env, tenant);
  const identity = await db.prepare(
    "SELECT * FROM comment_identities WHERE tenant_id = ? AND token_hash = ? AND token_expires_at > ?"
  ).bind(tenant.id, await sha256hex(token), now).first<any>();
  if (!identity) return c.text("This verification link is invalid or expired.", 400);
  const cookieToken = commentRandomToken();
  await db.prepare(
    "UPDATE comment_identities SET token_hash = NULL, token_expires_at = NULL, verified_at = ? WHERE tenant_id = ? AND email_hash = ?"
  ).bind(now, tenant.id, identity.email_hash).run();
  // One row per device: verifying here never signs out other devices.
  await db.prepare(
    "INSERT OR IGNORE INTO comment_sessions (tenant_id, email_hash, cookie_hash, created_at) VALUES (?, ?, ?, ?)"
  ).bind(tenant.id, identity.email_hash, await sha256hex(cookieToken), now).run();
  // A ticked updates box rides verification: the click proves ownership of
  // the address and the tick proves intent, so the subscription confirms
  // here with a welcome mail instead of a second confirmation mail. A
  // different address (or any failure) falls back to double opt-in later.
  const pendingSub = typeof identity.pending_subscribe_email === "string" ? identity.pending_subscribe_email.trim().toLowerCase() : "";
  if (pendingSub) {
    try {
      if (await sha256hex(pendingSub) === identity.email_hash) {
        const existingSub = await c.env.DB.prepare(
          "SELECT token, confirmed_at FROM subscribers WHERE tenant_id = ? AND email = ?"
        ).bind(tenant.id, pendingSub).first<{ token: string; confirmed_at: number | null }>();
        let subToken = existingSub?.token;
        let welcomed = false;
        if (!existingSub) {
          subToken = crypto.randomUUID();
          const inserted = await c.env.DB.prepare(
            "INSERT OR IGNORE INTO subscribers (tenant_id, email, token, created_at, confirmed_at, source_path, utm_source, utm_medium, utm_campaign) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
          ).bind(tenant.id, pendingSub, subToken, now, now, `/${post.slug}`, null, null, null).run();
          welcomed = inserted.meta.changes === 1;
        } else if (!existingSub.confirmed_at) {
          await c.env.DB.prepare(
            "UPDATE subscribers SET confirmed_at = ? WHERE tenant_id = ? AND email = ?"
          ).bind(now, tenant.id, pendingSub).run();
          welcomed = true;
        }
        if (welcomed && subToken) {
          const origin = publicOrigin(c.env, tenant);
          const welcome: EmailJobMessage = {
            kind: "email-delivery",
            emailKind: "subscription-welcome",
            idempotencyKey: `subscriber-welcome:${tenant.id}:${pendingSub}`,
            to: pendingSub,
            tag: String(tenant.id),
            senderName: tenant.title,
            ...subscriberWelcomeEmail({ blogTitle: tenant.title, unsubscribeUrl: `${origin}/unsubscribe/${subToken}`, manageUrl: subscriptionManageUrl(c.env, await subscriptionManageToken(c.env, pendingSub)) }),
          };
          if (emailEnabled(c.env) && c.env.EMAIL_QUEUE) c.executionCtx.waitUntil(c.env.EMAIL_QUEUE.send(welcome));
          else if (emailEnabled(c.env)) c.executionCtx.waitUntil(sendEmail(c.env, welcome).then(() => {}));
          try { recordCustomEvent(c.env, tenant.id, { name: "email_subscribed", path: "/", visitor: "", country: "", device: "", browser: "" }); } catch {}
        }
      }
    } catch { /* fall back to double opt-in on submit */ }
    await db.prepare(
      "UPDATE comment_identities SET pending_subscribe_email = NULL WHERE tenant_id = ? AND email_hash = ?"
    ).bind(tenant.id, identity.email_hash).run();
  }
  const published = await publishUnverifiedComments(c, tenant, identity.email_hash, now);
  setCommentCookie(c, cookieToken);
  return c.redirect(`/${post.slug}?verified=1&published=${published}#comments`, 302);
});

// The verify click proves ownership of the address, so every fresh draft it
// holds goes live — from any device, with no second Send press. Each row
// flips under its own `status = 'unverified'` guard, so a double-clicked
// link (or two racing requests) still notifies and broadcasts exactly once.
async function publishUnverifiedComments(c: any, tenant: Tenant, emailHash: string, now: number): Promise<number> {
  const db = tenantDb(c.env, tenant);
  const drafts = await db.prepare(
    "SELECT id, post_id, parent_id, author_name, body, created_at, avatar_hue, avatar_key, website FROM comments WHERE tenant_id = ? AND email_hash = ? AND status = 'unverified' AND created_at > ?"
  ).bind(tenant.id, emailHash, now - COMMENT_TOKEN_TTL).all<any>();
  let published = 0;
  for (const draft of drafts.results) {
    const post = await db.prepare("SELECT slug, title FROM posts WHERE tenant_id = ? AND id = ?").bind(tenant.id, draft.post_id).first<{ slug: string; title: string }>();
    if (!post) continue;
    let parentId: number | null = null;
    let parentEmailHash: string | null = null;
    if (draft.parent_id != null) {
      const parent = await db.prepare("SELECT id, post_id, email_hash, status FROM comments WHERE tenant_id = ? AND id = ?").bind(tenant.id, draft.parent_id).first<any>();
      // A reply whose parent vanished while it waited goes live top-level
      // instead of dying with the thread.
      if (parent && parent.post_id === draft.post_id && parent.status === "approved") {
        parentId = parent.id;
        parentEmailHash = parent.email_hash;
      }
    }
    const live = await db.prepare(
      "SELECT id FROM comments WHERE tenant_id = ? AND email_hash = ? AND body = ? AND status = 'approved' AND created_at > ?"
    ).bind(tenant.id, emailHash, draft.body, now - COMMENT_DUPLICATE_WINDOW).first<{ id: number }>();
    if (live) {
      await db.prepare("DELETE FROM comments WHERE tenant_id = ? AND id = ? AND status = 'unverified'").bind(tenant.id, draft.id).run();
      continue;
    }
    // Link-heavy drafts go to the moderation queue on verification instead
    // of publishing: the click proves the address, not the content.
    const nextStatus = shouldHoldCommentForLinks(draft.body) ? "pending" : "approved";
    const flipped = await db.prepare(
      "UPDATE comments SET status = ?, parent_id = ?, decided_at = ? WHERE tenant_id = ? AND id = ? AND status = 'unverified'"
    ).bind(nextStatus, parentId, now, tenant.id, draft.id).run();
    if (nextStatus === "pending") continue;
    if (Number((flipped as any)?.meta?.changes ?? 0) !== 1) continue;
    published++;
    const comment = { id: draft.id, parent_id: parentId, author_name: draft.author_name, body: draft.body, created_at: draft.created_at, avatar_hue: draft.avatar_hue ?? null, avatar_key: draft.avatar_key ?? null, website: draft.website ?? null, likes: 0, dislikes: 0 };
    c.executionCtx.waitUntil(purge(c, [`/${post.slug}`]).catch(() => {}));
    c.executionCtx.waitUntil(broadcastCommentEvent(c.env, tenant, draft.post_id, { type: "comment-approved", comment }).catch(() => false));
    try { recordCustomEvent(c.env, tenant.id, { name: "comment_posted", path: `/${post.slug}`, visitor: "", country: "", device: "", browser: "" }); } catch {}
    if (parentId && parentEmailHash && parentEmailHash !== emailHash) {
      c.executionCtx.waitUntil(notifyCommentReply(c.env, tenant, { slug: post.slug, title: post.title }, { id: draft.id, body: draft.body }, draft.author_name, parentEmailHash).catch(() => false));
    }
  }
  // Stale drafts for this address never publish; clear them on the way out.
  await db.prepare(
    "DELETE FROM comments WHERE tenant_id = ? AND email_hash = ? AND status = 'unverified' AND created_at <= ?"
  ).bind(tenant.id, emailHash, now - COMMENT_TOKEN_TTL).run();
  return published;
}

// Reader settings: a verified reader renames their own display name.
// The email stays the identity key, so only the name moves; future comments
// carry it while old rows keep what they had.
app.post("/:slug/comments/identity", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant || !tenant.comments_enabled) return c.json({ error: "Comments are not available." }, 404);
  const post = await commentPost(c, tenant);
  if (!post) return c.json({ error: "Comments are not available." }, 404);
  const cookie = getCookie(c, COMMENT_COOKIE);
  if (!cookie) return c.json({ error: "Verify your email address before commenting." }, 401);
  const identity = await commentIdentityByCookie(c.env, tenant, cookie);
  if (!identity || !identity.verified_at) return c.json({ error: "Verify your email address before commenting." }, 401);
  let payload: any = null;
  try { payload = await c.req.json(); } catch { return c.json({ error: "Invalid request." }, 400); }
  const authorName = String(payload?.author_name ?? "").trim();
  if (!authorName || authorName.length > 60) return c.json({ error: "A display name up to 60 characters is required." }, 400);
  const website = normalizeCommentWebsite(payload?.website);
  if (!website) return c.json({ error: "A website address is required in settings." }, 400);
  const now = Math.floor(Date.now() / 1000);
  const recent = await commentAttemptCount(c.env, tenant.id, "identity", identity.email_hash, now - COMMENT_IDENTITY_WINDOW);
  if (recent >= COMMENT_IDENTITY_MAX) return c.json({ error: "Too many settings saves. Try again later." }, 429);
  await logCommentAttempt(c.env, tenant, "identity", identity.email_hash, now);
  await tenantDb(c.env, tenant).prepare(
    "UPDATE comment_identities SET author_name = ?, website = ? WHERE tenant_id = ? AND email_hash = ?"
  ).bind(authorName, website, tenant.id, identity.email_hash).run();
  // Renames apply to past comments too: rows are stamped at insert, so
  // without this the reader's own history would keep the old name forever.
  await tenantDb(c.env, tenant).prepare(
    "UPDATE comments SET author_name = ? WHERE tenant_id = ? AND email_hash = ?"
  ).bind(authorName, tenant.id, identity.email_hash).run();
  await tenantDb(c.env, tenant).prepare(
    "UPDATE comments SET website = ? WHERE tenant_id = ? AND email_hash = ?"
  ).bind(website, tenant.id, identity.email_hash).run();
  let subscribed: "pending" | "active" | false = false;
  if (payload?.subscribe === true) {
    const subEmail = String(payload?.email ?? "").trim().toLowerCase();
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(subEmail) && subEmail.length <= 254) {
      subscribed = await enrollCommentSubscriber(c.env, tenant, subEmail, "settings");
    }
  }
  // Names render server-side and pages are edge-cached: without this the
  // renamed reader keeps seeing the old name until the cache expires.
  c.executionCtx.waitUntil(purgeCommenterPosts(c, tenant, identity.email_hash).catch(() => undefined));
  return c.json({ author_name: authorName, website, subscribed });
});

// Best-effort edge purge for every post page carrying this reader's
// comments. Callers never await it; failures only leave stale cache behind.
async function purgeCommenterPosts(c: any, tenant: any, emailHash: string): Promise<void> {
  const db = tenantDb(c.env, tenant);
  const commented = (await db.prepare(
    "SELECT DISTINCT post_id FROM comments WHERE tenant_id = ? AND email_hash = ? LIMIT 100"
  ).bind(tenant.id, emailHash).all<{ post_id: number }>()).results;
  if (!commented.length) return;
  const slugs = (await db.prepare(
    `SELECT slug FROM posts WHERE tenant_id = ? AND id IN (${commented.map(() => "?").join(",")})`
  ).bind(tenant.id, ...commented.map((r) => r.post_id)).all<{ slug: string }>()).results;
  if (slugs.length) await purge(c, slugs.map((s) => `/${s.slug}`));
}

// Reader profile photos. Verified readers only; keys are server-minted
// under avatars/ (never client-supplied) and stamped onto the identity, so
// future comments carry the photo. Photos appear instantly, matching the
// blog's auto-approve posture.
const COMMENT_AVATAR_MAX = 2 * 1024 * 1024;
app.post("/:slug/comments/avatar", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant || !tenant.comments_enabled) return c.json({ error: "Comments are not available." }, 404);
  const cookie = getCookie(c, COMMENT_COOKIE);
  if (!cookie) return c.json({ error: "Verify your email address before commenting." }, 401);
  const identity = await commentIdentityByCookie(c.env, tenant, cookie);
  if (!identity || !identity.verified_at) return c.json({ error: "Verify your email address before commenting." }, 401);
  let form: FormData;
  try { form = await c.req.formData(); } catch { return c.json({ error: "Expected multipart/form-data with an avatar field." }, 400); }
  const file = form.get("avatar") as unknown as File | null;
  if (!(file instanceof File)) return c.json({ error: "Choose a photo to upload." }, 400);
  if (!ALLOWED_IMAGE.has(file.type) || (await detectedImageType(file)) !== file.type) return c.json({ error: "Unsupported image type." }, 400);
  if (file.size > COMMENT_AVATAR_MAX) return c.json({ error: "Profile photos must be 2 MB or smaller." }, 413);
  const rand = crypto.randomUUID().slice(0, 8);
  const key = `avatars/${tenant.id}-${identity.email_hash.slice(0, 8)}-${rand}.${EXT[file.type]}`;
  const old = typeof identity.avatar_key === "string" && identity.avatar_key.startsWith("avatars/") ? identity.avatar_key : null;
  await c.env.MEDIA.put(key, await file.arrayBuffer(), { httpMetadata: { contentType: file.type, cacheControl: "public, max-age=31536000, immutable" } });
  await tenantDb(c.env, tenant).prepare(
    "UPDATE comment_identities SET avatar_key = ? WHERE tenant_id = ? AND email_hash = ?"
  ).bind(key, tenant.id, identity.email_hash).run();
  // Photo changes apply to past comments too: rows are stamped at insert,
  // so without this the reader's own history would keep the old photo
  // (whose object is deleted below) forever.
  await tenantDb(c.env, tenant).prepare(
    "UPDATE comments SET avatar_key = ? WHERE tenant_id = ? AND email_hash = ?"
  ).bind(key, tenant.id, identity.email_hash).run();
  if (old && old !== key) await c.env.MEDIA.delete(old).catch(() => undefined);
  c.executionCtx.waitUntil(purgeCommenterPosts(c, tenant, identity.email_hash).catch(() => undefined));
  return c.json({ url: `/media/${key}`, key }, 201);
});

app.delete("/:slug/comments/avatar", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant || !tenant.comments_enabled) return c.json({ error: "Comments are not available." }, 404);
  const cookie = getCookie(c, COMMENT_COOKIE);
  if (!cookie) return c.json({ error: "Verify your email address before commenting." }, 401);
  const identity = await commentIdentityByCookie(c.env, tenant, cookie);
  if (!identity || !identity.verified_at) return c.json({ error: "Verify your email address before commenting." }, 401);
  if (identity.avatar_key) {
    await c.env.MEDIA.delete(identity.avatar_key).catch(() => undefined);
    await tenantDb(c.env, tenant).prepare(
      "UPDATE comment_identities SET avatar_key = NULL WHERE tenant_id = ? AND email_hash = ?"
    ).bind(tenant.id, identity.email_hash).run();
    await tenantDb(c.env, tenant).prepare(
      "UPDATE comments SET avatar_key = NULL WHERE tenant_id = ? AND email_hash = ?"
    ).bind(tenant.id, identity.email_hash).run();
    c.executionCtx.waitUntil(purgeCommenterPosts(c, tenant, identity.email_hash).catch(() => undefined));
  }
  return c.json({ ok: true });
});

// Comment-form subscribe taps reuse the blog's double opt-in flow: a checked
// box on a verified submit queues a confirmation email, never a direct
// subscription. Returns the state for the submit response.
async function enrollCommentSubscriber(
  env: Bindings, tenant: Tenant, email: string, sourcePath: string
): Promise<"pending" | "active" | false> {
  const now = Math.floor(Date.now() / 1000);
  const existing = await env.DB.prepare(
    "SELECT 1 FROM subscribers WHERE tenant_id = ? AND email = ? AND confirmed_at IS NOT NULL"
  ).bind(tenant.id, email).first();
  if (existing) return "active";
  await env.DB.prepare("DELETE FROM subscriber_confirmations WHERE expires_at <= ? AND sent_at <= ?")
    .bind(now - 86400, now - 86400).run();
  const pending = await env.DB.prepare(
    "SELECT sent_at FROM subscriber_confirmations WHERE tenant_id = ? AND email = ?"
  ).bind(tenant.id, email).first<{ sent_at: number }>();
  if (pending) return "pending";
  const rawToken = crypto.randomUUID();
  const tokenHash = await sha256hex(rawToken);
  const origin = publicOrigin(env, tenant);
  const confirmUrl = `${origin}/subscribe/confirm?token=${encodeURIComponent(rawToken)}`;
  const job: EmailJobMessage = {
    kind: "email-delivery",
    emailKind: "subscriber-confirmation",
    idempotencyKey: `subscriber-confirmation:${tokenHash}`,
    to: email,
    tag: String(tenant.id),
    ...subscriberConfirmationEmail({ blogTitle: tenant.title, confirmUrl }),
    senderName: tenant.title,
  };
  const result = await requestSubscriberConfirmation({
    isConfirmed: async () => false,
    hasPending: async () => false,
    insert: async () => {
      const inserted = await env.DB.prepare(
        "INSERT OR IGNORE INTO subscriber_confirmations (tenant_id, email, token_hash, expires_at, sent_at, source_path, utm_source, utm_medium, utm_campaign) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(tenant.id, email, tokenHash, now + 86400, now, sourcePath, null, null, null).run();
      return inserted.meta.changes === 1;
    },
    deliver: async () => {
      if (!emailEnabled(env)) return true;
      if (env.EMAIL_QUEUE) {
        await env.EMAIL_QUEUE.send(job);
        return true;
      }
      return sendEmail(env, job);
    },
    remove: async () => {
      await env.DB.prepare("DELETE FROM subscriber_confirmations WHERE token_hash = ?").bind(tokenHash).run();
    },
  });
  try { recordCustomEvent(env, tenant.id, { name: "email_subscribe_requested", path: "/", visitor: "", country: "", device: "", browser: "" }); } catch {}
  return result === "delivery-failed" ? false : "pending";
}

// Comment reply notifications. A direct reply emails the parent author when
// they are a confirmed updates subscriber, matched by email hash (the only
// address on file for commenters). Best-effort: never fails the comment;
// the queued job revalidates subscription and suppression at send time.
async function notifyCommentReply(
  env: Bindings, tenant: Tenant, post: { slug: string; title: string },
  reply: { id: number; body: string }, replierName: string, parentEmailHash: string,
): Promise<boolean> {
  if (!emailEnabled(env)) return false;
  const subs = await env.DB.prepare(
    "SELECT id, email, token FROM subscribers WHERE tenant_id = ? AND confirmed_at IS NOT NULL"
  ).bind(tenant.id).all<{ id: number; email: string; token: string }>();
  let match: { id: number; email: string; token: string } | null = null;
  for (const s of subs.results) {
    if (await sha256hex(String(s.email).toLowerCase()) === parentEmailHash) { match = s; break; }
  }
  if (!match) return false;
  const origin = publicOrigin(env, tenant);
  const postUrl = `${origin}/${post.slug}#comments`;
  const excerpt = reply.body.length > 220 ? reply.body.slice(0, 220) + "…" : reply.body;
  const job: EmailJobMessage = {
    kind: "email-delivery",
    idempotencyKey: `comment-reply:${tenant.id}:${reply.id}`,
    subscriberId: match.id,
    emailKind: "comment-reply",
    to: match.email,
    senderName: tenant.title,
    ...commentReplyEmail({
      blogTitle: tenant.title, postTitle: post.title, postUrl,
      replyAuthor: replierName, replyExcerpt: excerpt,
      unsubscribeUrl: `${origin}/unsubscribe/${match.token}`,
      manageUrl: subscriptionManageUrl(env, await subscriptionManageToken(env, match.email)),
    }),
  };
  if (env.EMAIL_QUEUE) await env.EMAIL_QUEUE.send(job);
  else await sendEmail(env, job);
  return true;
}

// First-time (or new-device) submit: no usable cookie. With an identity in
// the payload the comment is held server-side as `unverified` and the
// verification mail goes out; the verify click publishes it from any device,
// so confirming on a different device than the one that wrote it just works.
async function submitUnverifiedComment(c: any, tenant: Tenant, post: Post, payload: any): Promise<Response> {
  const email = String(payload?.email ?? "").trim();
  const authorName = String(payload?.author_name ?? "").trim();
  if (!email || !authorName) return c.json({ error: "Verify your email address before commenting." }, 401);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return c.json({ error: "A valid email address is required." }, 400);
  if (authorName.length > 60) return c.json({ error: "A display name up to 60 characters is required." }, 400);
  if (!emailEnabled(c.env)) return c.json({ error: "Comment verification email is not available." }, 503);
  const body = String(payload?.body ?? "").trim();
  if (!body || body.length > COMMENT_BODY_MAX) return c.json({ error: `Comment must be 1 to ${COMMENT_BODY_MAX} characters.` }, 400);
  if (/[<>]/.test(body)) return c.json({ error: "Comments are plain text." }, 400);
  const rawSite = payload?.website;
  const website = rawSite == null || rawSite === "" ? null : normalizeCommentWebsite(rawSite);
  if (rawSite != null && rawSite !== "" && !website) return c.json({ error: "A website address must be a valid http(s) URL." }, 400);
  const db = tenantDb(c.env, tenant);
  let parentId: number | null = null;
  if (payload?.parent_id != null) {
    if (!Number.isInteger(payload.parent_id)) return c.json({ error: "Invalid parent comment." }, 400);
    const parent = await db.prepare("SELECT * FROM comments WHERE tenant_id = ? AND id = ?").bind(tenant.id, payload.parent_id).first<any>();
    if (!parent || parent.post_id !== post.id || parent.status !== "approved") return c.json({ error: "Invalid parent comment." }, 400);
    parentId = parent.id;
  }
  const now = Math.floor(Date.now() / 1000);
  const emailHash = await sha256hex(email.toLowerCase());
  const recent = await commentAttemptCount(c.env, tenant.id, "submit", emailHash, now - COMMENT_SUBMIT_WINDOW);
  if (recent >= COMMENT_SUBMIT_MAX) return c.json({ error: "Too many comments. Try again later." }, 429);
  const tenantRecent = await commentAttemptCount(c.env, tenant.id, "submit", null, now - COMMENT_TENANT_WINDOW);
  if (tenantRecent >= COMMENT_TENANT_MAX) return c.json({ error: "Too many comments. Try again later." }, 429);
  // Already live (confirmed on another device, Send tapped again here):
  // verify this device without storing a duplicate draft.
  const live = await db.prepare(
    "SELECT id FROM comments WHERE tenant_id = ? AND email_hash = ? AND body = ? AND status = 'approved' AND created_at > ?"
  ).bind(tenant.id, emailHash, body, now - COMMENT_DUPLICATE_WINDOW).first<{ id: number }>();
  const rawSubEmail = payload?.subscribe === true ? String(payload?.subscribe_email ?? "") : "";
  const subEmail = rawSubEmail.trim().toLowerCase();
  const pendingSubscribe = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(subEmail) && subEmail.length <= 254 ? subEmail : null;
  if (!live) {
    const held = await db.prepare(
      "SELECT COUNT(*) AS count FROM comments WHERE tenant_id = ? AND email_hash = ? AND status = 'unverified'"
    ).bind(tenant.id, emailHash).first<{ count: number }>();
    if ((held?.count ?? 0) >= COMMENT_UNVERIFIED_CAP) return c.json({ error: "Too many unconfirmed comments. Confirm your email first." }, 429);
    const hueRaw = payload?.avatar_hue;
    const avatarHue = Number.isInteger(hueRaw) && hueRaw >= 0 && hueRaw < 360 ? hueRaw : null;
    // One draft per thread slot: resubmitting before confirming replaces it.
    const slots = await db.prepare(
      "SELECT id, parent_id FROM comments WHERE tenant_id = ? AND post_id = ? AND email_hash = ? AND status = 'unverified'"
    ).bind(tenant.id, post.id, emailHash).all<{ id: number; parent_id: number | null }>();
    const slot = slots.results.find((row) => (row.parent_id ?? null) === parentId) ?? null;
    if (slot) {
      await db.prepare(
        "UPDATE comments SET body = ?, author_name = ?, website = ?, avatar_hue = ?, created_at = ? WHERE tenant_id = ? AND id = ?"
      ).bind(body, authorName, website, avatarHue, now, tenant.id, slot.id).run();
    } else {
      await db.prepare(
        "INSERT INTO comments (tenant_id, post_id, parent_id, author_name, email_hash, body, status, created_at, decided_at, avatar_hue, avatar_key, website) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(tenant.id, post.id, parentId, authorName, emailHash, body, "unverified", now, null, avatarHue, null, website).run();
    }
  }
  await logCommentAttempt(c.env, tenant, "submit", emailHash, now);
  const mailed = await sendCommentVerification(c, db, tenant, post, { email, authorName, website, pendingSubscribe });
  if (!mailed.ok) return c.json({ error: mailed.error }, mailed.status);
  return live ? c.json({ pending: true, already_posted: true }, 202) : c.json({ pending: true }, 202);
}

app.post("/:slug/comments", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant || !tenant.comments_enabled) return c.json({ error: "Comments are not available." }, 404);
  const post = await commentPost(c, tenant);
  if (!post) return c.json({ error: "Comments are not available." }, 404);
  const cookie = getCookie(c, COMMENT_COOKIE);
  const identity = cookie ? await commentIdentityByCookie(c.env, tenant, cookie) : null;
  let payload: any = null;
  try { payload = await c.req.json(); } catch { return c.json({ error: "Invalid request." }, 400); }
  // Invisible bot traps: fake the usual pending response, store/mail nothing.
  if (honeypotTripped(payload?.hp_website)) return c.json({ pending: true }, 202);
  if (formSubmittedTooFast(payload?.form_elapsed_ms, Date.now(), "elapsed")) return c.json({ pending: true }, 202);
  if (!identity || !identity.verified_at) return submitUnverifiedComment(c, tenant, post, payload);
  const body = String(payload?.body ?? "").trim();
  if (!body || body.length > COMMENT_BODY_MAX) return c.json({ error: `Comment must be 1 to ${COMMENT_BODY_MAX} characters.` }, 400);
  if (/[<>]/.test(body)) return c.json({ error: "Comments are plain text." }, 400);
  const db = tenantDb(c.env, tenant);
  let parentId: number | null = null;
  let parent: any = null;
  if (payload?.parent_id != null) {
    if (!Number.isInteger(payload.parent_id)) return c.json({ error: "Invalid parent comment." }, 400);
    parent = await db.prepare("SELECT * FROM comments WHERE tenant_id = ? AND id = ?").bind(tenant.id, payload.parent_id).first<any>();
    if (!parent || parent.post_id !== post.id || parent.status !== "approved") return c.json({ error: "Invalid parent comment." }, 400);
    parentId = parent.id;
  }
  const now = Math.floor(Date.now() / 1000);
  const recent = await commentAttemptCount(c.env, tenant.id, "submit", identity.email_hash, now - COMMENT_SUBMIT_WINDOW);
  if (recent >= COMMENT_SUBMIT_MAX) return c.json({ error: "Too many comments. Try again later." }, 429);
  const tenantRecent = await commentAttemptCount(c.env, tenant.id, "submit", null, now - COMMENT_TENANT_WINDOW);
  if (tenantRecent >= COMMENT_TENANT_MAX) return c.json({ error: "Too many comments. Try again later." }, 429);
  const duplicate = await db.prepare(
    "SELECT id FROM comments WHERE tenant_id = ? AND email_hash = ? AND body = ? AND created_at > ?"
  ).bind(tenant.id, identity.email_hash, body, now - COMMENT_DUPLICATE_WINDOW).first<{ id: number }>();
  if (duplicate) return c.json({ error: "Duplicate comment." }, 409);
  const hueRaw = payload?.avatar_hue;
  const avatarHue = Number.isInteger(hueRaw) && hueRaw >= 0 && hueRaw < 360 ? hueRaw : null;
  const avatarKey = typeof identity.avatar_key === "string" && identity.avatar_key.startsWith("avatars/") ? identity.avatar_key : null;
  const website = normalizeCommentWebsite(identity.website);
  // Link-heavy comments from verified readers are held for the owner's
  // moderation queue instead of publishing instantly.
  const status = shouldHoldCommentForLinks(body) ? "pending" : "approved";
  const inserted = await db.prepare(
    "INSERT INTO comments (tenant_id, post_id, parent_id, author_name, email_hash, body, status, created_at, decided_at, avatar_hue, avatar_key, website) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(tenant.id, post.id, parentId, identity.author_name, identity.email_hash, body, status, now, status === "pending" ? null : now, avatarHue, avatarKey, website).run();
  await logCommentAttempt(c.env, tenant, "submit", identity.email_hash, now);
  try { recordCustomEvent(c.env, tenant.id, { name: "comment_posted", path: `/${post.slug}`, visitor: "", country: "", device: "", browser: "" }); } catch {}
  // Keep the server-rendered section fresh: the post page is edge-cached.
  if (status === "approved") c.executionCtx.waitUntil(purge(c, [`/${post.slug}`]).catch(() => {}));
  const id = Number((inserted as any)?.meta?.last_row_id ?? 0);
  let subscribed: "pending" | "active" | false = false;
  if (payload?.subscribe === true) {
    const subEmail = String(payload?.email ?? "").trim().toLowerCase();
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(subEmail) && subEmail.length <= 254) {
      subscribed = await enrollCommentSubscriber(c.env, tenant, subEmail, `/${post.slug}`);
    }
  }
  if (status === "approved" && parentId && parent && parent.email_hash !== identity.email_hash) {
    c.executionCtx.waitUntil(notifyCommentReply(c.env, tenant, post, { id, body }, identity.author_name, parent.email_hash).catch(() => false));
  }
  if (status === "approved") {
    c.executionCtx.waitUntil(broadcastCommentEvent(c.env, tenant, post.id, {
      type: "comment-approved",
      comment: { id, parent_id: parentId, author_name: identity.author_name, body, created_at: now, avatar_hue: avatarHue, avatar_key: avatarKey, website },
    }).catch(() => false));
  }
  return c.json({ comment: { id, parent_id: parentId, author_name: identity.author_name, body, status, created_at: now, avatar_hue: avatarHue, avatar_key: avatarKey, website, likes: 0, dislikes: 0, my_vote: 0, subscribed } }, 201);
});

// Comment likes/dislikes. Verified readers only; one vote each. Tapping the
// active vote clears it, tapping the other side flips. Counters move by
// atomic deltas so concurrent voters never lose updates, and the response
// echoes the client's op so lagging responses can't overwrite newer taps.
app.post("/:slug/comments/:commentId/vote", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant || !tenant.comments_enabled) return c.json({ error: "Comments are not available." }, 404);
  const post = await commentPost(c, tenant);
  if (!post) return c.json({ error: "Comments are not available." }, 404);
  const cookie = getCookie(c, COMMENT_COOKIE);
  if (!cookie) return c.json({ error: "Verify your email address before voting." }, 401);
  const identity = await commentIdentityByCookie(c.env, tenant, cookie);
  if (!identity || !identity.verified_at) return c.json({ error: "Verify your email address before voting." }, 401);
  let payload: any = null;
  try { payload = await c.req.json(); } catch { return c.json({ error: "Invalid request." }, 400); }
  const want = payload?.vote;
  if (want !== 1 && want !== -1 && want !== 0) return c.json({ error: "Vote must be 1, -1, or 0." }, 400);
  const op = typeof payload?.op === "string" && payload.op.length <= 64 ? payload.op : null;
  const commentId = Number(c.req.param("commentId"));
  if (!Number.isSafeInteger(commentId)) return c.json({ error: "Comment not found." }, 404);
  const db = tenantDb(c.env, tenant);
  const target = await db.prepare(
    "SELECT id, post_id, status, likes, dislikes FROM comments WHERE tenant_id = ? AND id = ?"
  ).bind(tenant.id, commentId).first<any>();
  if (!target || target.post_id !== post.id || target.status !== "approved") return c.json({ error: "Comment not found." }, 404);
  const now = Math.floor(Date.now() / 1000);
  const recent = await commentAttemptCount(c.env, tenant.id, "vote", identity.email_hash, now - COMMENT_VOTE_WINDOW);
  if (recent >= COMMENT_VOTE_MAX) return c.json({ error: "Too many votes. Try again later." }, 429);
  const existing = await db.prepare(
    "SELECT vote FROM comment_votes WHERE tenant_id = ? AND comment_id = ? AND email_hash = ?"
  ).bind(tenant.id, target.id, identity.email_hash).first<{ vote: number }>();
  const old = existing ? existing.vote : 0;
  const next = want === old ? 0 : want;
  const likeDelta = (next === 1 ? 1 : 0) - (old === 1 ? 1 : 0);
  const dislikeDelta = (next === -1 ? 1 : 0) - (old === -1 ? 1 : 0);
  const likes = Math.max(0, (target.likes ?? 0) + likeDelta);
  const dislikes = Math.max(0, (target.dislikes ?? 0) + dislikeDelta);
  if (next === 0) {
    await db.prepare(
      "DELETE FROM comment_votes WHERE tenant_id = ? AND comment_id = ? AND email_hash = ?"
    ).bind(tenant.id, target.id, identity.email_hash).run();
  } else if (existing) {
    await db.prepare(
      "UPDATE comment_votes SET vote = ?, created_at = ? WHERE tenant_id = ? AND comment_id = ? AND email_hash = ?"
    ).bind(next, now, tenant.id, target.id, identity.email_hash).run();
  } else {
    await db.prepare(
      "INSERT INTO comment_votes (tenant_id, comment_id, email_hash, vote, created_at) VALUES (?, ?, ?, ?, ?)"
    ).bind(tenant.id, target.id, identity.email_hash, next, now).run();
  }
  await db.prepare(
    "UPDATE comments SET likes = MAX(0, likes + ?), dislikes = MAX(0, dislikes + ?) WHERE tenant_id = ? AND id = ?"
  ).bind(likeDelta, dislikeDelta, tenant.id, target.id).run();
  await logCommentAttempt(c.env, tenant, "vote", identity.email_hash, now);
  if (next !== old) {
    try { recordCustomEvent(c.env, tenant.id, { name: "comment_voted", path: `/${post.slug}`, visitor: "", country: "", device: "", browser: "" }); } catch {}
  }
  c.executionCtx.waitUntil(broadcastCommentEvent(c.env, tenant, post.id, {
    type: "comment-votes",
    comment: { id: target.id, likes, dislikes },
  }).catch(() => false));
  // Counts are baked into the cached post HTML: purge so a reload right
  // after voting shows the new totals instead of the stale copy.
  c.executionCtx.waitUntil(purge(c, [`/${post.slug}`]).catch(() => {}));
  return c.json({ comment: { id: target.id, likes, dislikes, my_vote: next }, op });
});

// Reader abuse reports on approved comments. Anyone (verified or not) may
// report; reporters are distinguished by their comment cookie when present.
app.post("/:slug/comments/:commentId/report", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant || !tenant.comments_enabled) return c.json({ error: "Comments are not available." }, 404);
  const post = await commentPost(c, tenant);
  if (!post) return c.json({ error: "Comments are not available." }, 404);
  let payload: any = null;
  try { payload = await c.req.json(); } catch { return c.json({ error: "Invalid request." }, 400); }
  const reason = String(payload?.reason ?? "");
  if (!COMMENT_REPORT_REASONS.includes(reason)) return c.json({ error: "Invalid reason." }, 400);
  const id = Number(c.req.param("commentId"));
  if (!Number.isSafeInteger(id) || id <= 0) return c.json({ error: "Invalid comment." }, 400);
  const db = tenantDb(c.env, tenant);
  const target = await db.prepare(
    "SELECT post_id FROM comments WHERE tenant_id = ? AND id = ? AND status = 'approved'"
  ).bind(tenant.id, id).first<{ post_id: number }>();
  if (!target || target.post_id !== post.id) return c.json({ error: "Comment not found." }, 404);
  const cookie = getCookie(c, COMMENT_COOKIE);
  const reporterHash = cookie ? await sha256hex(cookie) : "anonymous";
  const now = Math.floor(Date.now() / 1000);
  const recent = await commentAttemptCount(c.env, tenant.id, "report", reporterHash, now - COMMENT_REPORT_WINDOW);
  if (recent >= COMMENT_REPORT_MAX) return c.json({ error: "Too many reports. Try again later." }, 429);
  const tenantRecent = await commentAttemptCount(c.env, tenant.id, "report", null, now - COMMENT_REPORT_WINDOW);
  if (tenantRecent >= COMMENT_REPORT_TENANT_MAX) return c.json({ error: "Too many reports. Try again later." }, 429);
  await db.prepare(
    "INSERT INTO comment_reports (tenant_id, post_id, comment_id, reason, reporter_hash, status, created_at, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)"
  ).bind(tenant.id, post.id, id, reason, reporterHash, "open", now).run();
  await logCommentAttempt(c.env, tenant, "report", reporterHash, now);
  return c.json({ ok: true });
});

// Live-update socket for a post's comments. Drafts and disabled blogs 404;
// unconfigured rooms 503 so clients keep polling instead.
app.get("/:slug/comments/watch", async (c) => {
  const tenant = await resolveTenant(c.env, c.req.header("host") || "");
  if (!tenant || !tenant.comments_enabled) return c.json({ error: "Comments are not available." }, 404);
  const post = await commentPost(c, tenant);
  if (!post) return c.json({ error: "Comments are not available." }, 404);
  if (!c.env.COMMENT_ROOMS) return c.json({ error: "Live updates are not available." }, 503);
  const id = c.env.COMMENT_ROOMS.idFromName(commentRoomName(tenant.id, post.id));
  return c.env.COMMENT_ROOMS.get(id).fetch(c.req.raw);
});

async function ensureAutopilotTablesIdx(db: D1Database) {
  await db.prepare("CREATE TABLE IF NOT EXISTS autopilot_configs (tenant_id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, staff_enabled INTEGER NOT NULL DEFAULT 0, interval_days INTEGER NOT NULL DEFAULT 1, run_hour_utc INTEGER NOT NULL DEFAULT 9, criteria_json TEXT NOT NULL DEFAULT '{}', image_style TEXT NOT NULL DEFAULT 'editorial-photo', voice TEXT, auto_publish INTEGER NOT NULL DEFAULT 1, max_length INTEGER NOT NULL DEFAULT 900, next_run_at INTEGER, run_lease_until INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE)").run();
  await db.prepare("CREATE TABLE IF NOT EXISTS autopilot_runs (id TEXT PRIMARY KEY, tenant_id INTEGER NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER, status TEXT NOT NULL, source_url TEXT, source_title TEXT, post_id INTEGER, error TEXT, FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE)").run();
}
function parseAutopilotConfigIdx(row: any) {
  if (!row) return null;
  let criteria: any = {};
  try { criteria = JSON.parse(row.criteria_json || "{}"); } catch { criteria = {}; }
  return { tenant_id: row.tenant_id, enabled: Number(row.enabled) || 0, staff_enabled: Number(row.staff_enabled) || 0, interval_days: Number(row.interval_days) || 1, run_hour_utc: Number(row.run_hour_utc) || 9, criteria, criteria_json: row.criteria_json, image_style: row.image_style, voice: row.voice || null, auto_publish: Number(row.auto_publish) ? 1 : 0, max_length: Number(row.max_length) || 900, next_run_at: row.next_run_at ?? null, created_at: row.created_at, updated_at: row.updated_at };
}
app.get("/api/v1/blogs/:blogId/autopilot", async (c) => {
  const account = await apiAuthenticatedAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "settings.manage")) return c.json({ error: "forbidden" }, 403);
  if (!(await tenantHasPaidPlan(c.env, tenant.id))) return c.json({ error: "autopilot requires a paid plan" }, 402);
  await ensureAutopilotTablesIdx(c.env.DB);
  const row = await c.env.DB.prepare("SELECT * FROM autopilot_configs WHERE tenant_id=?").bind(tenant.id).first();
  if (!row || !Number((row as any).staff_enabled)) return c.json({ error: "autopilot not enabled for this blog — contact support", staff_enabled: 0 }, 403);
  const config = parseAutopilotConfigIdx(row);
  return c.json({ config });
});
app.put("/api/v1/blogs/:blogId/autopilot", async (c) => {
  const account = await apiAuthenticatedAccount(c);
  if (!account) return c.json({ error: "unauthorized" }, 401, { "www-authenticate": oauthBearerChallenge(c), "access-control-allow-origin": "*" } as any);
  if (isSuspended(account)) return c.json({ error: "Your account is currently suspended and you should contact support." }, 403);
  const tenant = await ownedTenantById(c.env, account.id, c.req.param("blogId"));
  if (!tenant) return c.json({ error: "blog not found" }, 404);
  const role = await membershipRoleFor(c.env, account.id, tenant.id);
  if (!role || !can(role, "settings.manage")) return c.json({ error: "forbidden" }, 403);
  if (!(await tenantHasPaidPlan(c.env, tenant.id))) return c.json({ error: "autopilot requires a paid plan" }, 402);
  await ensureAutopilotTablesIdx(c.env.DB);
  const existingRow = await c.env.DB.prepare("SELECT * FROM autopilot_configs WHERE tenant_id=?").bind(tenant.id).first() as any;
  if (!existingRow || !Number(existingRow.staff_enabled)) return c.json({ error: "autopilot not enabled for this blog — contact support", staff_enabled: 0 }, 403);
  let body: any; try { body = await c.req.json(); } catch { return c.json({ error: "invalid JSON body" }, 400); }
  const enabled = body.enabled ? 1 : 0;
  let topic = String(body.topic ?? (existingRow ? JSON.parse(existingRow.criteria_json || "{}").topic || "" : "")).trim();
  let interval_days = body.interval_days != null ? Number(body.interval_days) : Number(existingRow?.interval_days || 1);
  let run_hour_utc = body.run_hour_utc != null ? Number(body.run_hour_utc) : Number(existingRow?.run_hour_utc || 9);
  let max_length = body.max_length != null ? Number(body.max_length) : Number(existingRow?.max_length || 900);
  let auto_publish = body.auto_publish != null ? (body.auto_publish ? 1 : 0) : Number(existingRow?.auto_publish ?? 1);
  if (enabled) {
    if (!topic || topic.length < 3 || topic.length > 120) return c.json({ error: "topic must be 3-120 characters" }, 400);
  }
  if (!Number.isInteger(interval_days) || interval_days < 1 || interval_days > 7) return c.json({ error: "interval_days must be 1-7" }, 400);
  if (!Number.isInteger(run_hour_utc) || run_hour_utc < 0 || run_hour_utc > 23) return c.json({ error: "run_hour_utc must be 0-23" }, 400);
  if (!Number.isInteger(max_length) || max_length < 400 || max_length > 2000) return c.json({ error: "max_length must be 400-2000" }, 400);
  let include: string[] | undefined;
  if (body.include !== undefined) {
    if (!Array.isArray(body.include)) return c.json({ error: "include must be an array of up to 10 keywords" }, 400);
    if (body.include.length > 10) return c.json({ error: "include must have at most 10 keywords" }, 400);
    include = body.include.map((s: any) => String(s).trim()).filter(Boolean);
    for (const kw of include!) if (kw.length < 1 || kw.length > 40) return c.json({ error: "each include keyword must be 1-40 characters" }, 400);
  } else if (existingRow) { try { const ex = JSON.parse(existingRow.criteria_json || "{}"); if (Array.isArray(ex.include)) include = ex.include; } catch {} }
  let exclude: string[] | undefined;
  if (body.exclude !== undefined) {
    if (!Array.isArray(body.exclude)) return c.json({ error: "exclude must be an array of up to 10 keywords" }, 400);
    if (body.exclude.length > 10) return c.json({ error: "exclude must have at most 10 keywords" }, 400);
    exclude = body.exclude.map((s: any) => String(s).trim()).filter(Boolean);
    for (const kw of exclude!) if (kw.length < 1 || kw.length > 40) return c.json({ error: "each exclude keyword must be 1-40 characters" }, 400);
  } else if (existingRow) { try { const ex = JSON.parse(existingRow.criteria_json || "{}"); if (Array.isArray(ex.exclude)) exclude = ex.exclude; } catch {} }
  let freshness = body.freshness !== undefined ? String(body.freshness).trim() : (existingRow ? (()=>{try{return JSON.parse(existingRow.criteria_json||"{}").freshness}catch{return undefined}})() : undefined);
  if (freshness !== undefined && freshness !== null && freshness !== "" && !["24h","7d","30d"].includes(freshness)) return c.json({ error: "freshness must be 24h, 7d, or 30d" }, 400);
  if (!freshness) freshness = "7d";
  let allowDomains: string[] | undefined;
  if (body.allowDomains !== undefined) {
    if (!Array.isArray(body.allowDomains)) return c.json({ error: "allowDomains must be an array of up to 20 domains" }, 400);
    if (body.allowDomains.length > 20) return c.json({ error: "allowDomains must have at most 20 domains" }, 400);
    allowDomains = body.allowDomains.map((s:any)=>String(s).trim().toLowerCase()).filter(Boolean);
    for (const d of allowDomains!) if (d.length > 253 || !/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(d)) return c.json({ error: `invalid allowDomains entry: ${d}` }, 400);
  } else if (existingRow) { try { const ex = JSON.parse(existingRow.criteria_json || "{}"); if (Array.isArray(ex.allowDomains)) allowDomains = ex.allowDomains; } catch {} }
  let blockDomains: string[] | undefined;
  if (body.blockDomains !== undefined) {
    if (!Array.isArray(body.blockDomains)) return c.json({ error: "blockDomains must be an array of up to 20 domains" }, 400);
    if (body.blockDomains.length > 20) return c.json({ error: "blockDomains must have at most 20 domains" }, 400);
    blockDomains = body.blockDomains.map((s:any)=>String(s).trim().toLowerCase()).filter(Boolean);
    for (const d of blockDomains!) if (d.length > 253 || !/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(d)) return c.json({ error: `invalid blockDomains entry: ${d}` }, 400);
  } else if (existingRow) { try { const ex = JSON.parse(existingRow.criteria_json || "{}"); if (Array.isArray(ex.blockDomains)) blockDomains = ex.blockDomains; } catch {} }
  let tone = body.tone !== undefined ? String(body.tone).trim() : (existingRow ? (()=>{try{return JSON.parse(existingRow.criteria_json||"{}").tone}catch{return undefined}})() : undefined);
  if (tone !== undefined && tone !== null && tone !== "" && !["neutral","concise","friendly","authoritative"].includes(tone)) return c.json({ error: "tone must be neutral, concise, friendly, or authoritative" }, 400);
  if (!tone) tone = "neutral";
  let audience = body.audience !== undefined ? String(body.audience).trim() : (existingRow ? (()=>{try{return JSON.parse(existingRow.criteria_json||"{}").audience}catch{return undefined}})() : undefined);
  if (audience !== undefined && audience.length > 120) return c.json({ error: "audience must be 0-120 characters" }, 400);
  let tags: string[] | undefined;
  if (body.tags !== undefined) {
    if (!Array.isArray(body.tags)) return c.json({ error: "tags must be an array of up to 5 tags" }, 400);
    if (body.tags.length > 5) return c.json({ error: "tags must have at most 5 entries" }, 400);
    tags = body.tags.map((s:any)=>String(s).trim()).filter(Boolean);
    for (const tg of tags!) if (tg.length < 1 || tg.length > 40) return c.json({ error: "each tag must be 1-40 characters" }, 400);
  } else if (existingRow) { try { const ex = JSON.parse(existingRow.criteria_json || "{}"); if (Array.isArray(ex.tags)) tags = ex.tags; } catch {} }
  let dedup_days: number | undefined = body.dedup_days !== undefined ? Number(body.dedup_days) : (existingRow ? (()=>{try{return Number(JSON.parse(existingRow.criteria_json||"{}").dedup_days)}catch{return undefined}})() : undefined);
  if (dedup_days !== undefined && (!Number.isInteger(dedup_days) || dedup_days < 7 || dedup_days > 90)) return c.json({ error: "dedup_days must be 7-90" }, 400);
  if (!dedup_days) dedup_days = 30;
  const criteria: any = enabled ? { topic, ...(include ? { include } : {}), ...(exclude ? { exclude } : {}), freshness, ...(allowDomains ? { allowDomains } : {}), ...(blockDomains ? { blockDomains } : {}), tone, ...(audience ? { audience } : {}), ...(tags ? { tags } : {}), dedup_days } : {};
  const criteria_json = JSON.stringify(criteria);
  const now = Math.floor(Date.now() / 1000);
  const next_run_at = enabled ? now : null;
  const before = existingRow ? parseAutopilotConfigIdx(existingRow) : null;
  await c.env.DB.prepare("INSERT INTO autopilot_configs (tenant_id, enabled, staff_enabled, interval_days, run_hour_utc, criteria_json, image_style, voice, auto_publish, max_length, next_run_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'editorial-photo', NULL, ?, ?, ?, ?, ?) ON CONFLICT(tenant_id) DO UPDATE SET enabled=excluded.enabled, interval_days=excluded.interval_days, run_hour_utc=excluded.run_hour_utc, criteria_json=excluded.criteria_json, max_length=excluded.max_length, auto_publish=excluded.auto_publish, next_run_at=excluded.next_run_at, updated_at=excluded.updated_at").bind(tenant.id, enabled, existingRow.staff_enabled, interval_days, run_hour_utc, criteria_json, auto_publish, max_length, next_run_at, now, now).run();
  const afterRow = await c.env.DB.prepare("SELECT * FROM autopilot_configs WHERE tenant_id=?").bind(tenant.id).first();
  const config = parseAutopilotConfigIdx(afterRow);
  return c.json({ config });
});


// Staff-triggered single-tenant run (the staff worker forwards here).
// Guarded by a shared secret header, same posture as other webhooks.
app.post("/internal/autopilot/run-now", async (c) => {
  const secret = String((c.env as any).AUTOPILOT_RUN_SECRET || "");
  const provided = String(c.req.header("x-autopilot-run-secret") || "");
  if (!secret || provided !== secret) return c.json({ error: "forbidden" }, 403);
  let body: any = {};
  try { body = await c.req.json(); } catch {}
  const tenantId = Number(body?.tenant_id);
  if (!Number.isSafeInteger(tenantId)) return c.json({ error: "tenant_id required" }, 400);
  const now = Math.floor(Date.now() / 1000);
  // Run in the background and return immediately: a synchronous wait would
  // outlast the edge timeout on the calling worker (522) for full AI runs.
  c.executionCtx.waitUntil((async () => {
    console.log(JSON.stringify({ message: "autopilot background run start", tenantId }));
    await runAutopilotScheduled(c.env, now, tenantId);
    console.log(JSON.stringify({ message: "autopilot background run done", tenantId }));
  })().catch((e) => console.error(JSON.stringify({ message: "autopilot background run failed", tenantId, error: e instanceof Error ? e.message : String(e) }))));
  return c.json({ ok: true, started: true, since: now });
});

export function stripViaCitation(md: string): string {
  return String(md || "")
    .replace(/^[ \t]*\*Via \[[^\]]*\]\([^)]*\)\*[ \t]*$/gim, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function autopilotMetaDescription(title: string, bodyMd: string): string {
  const text = stripViaCitation(bodyMd)
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const clean = text || String(title || "").trim();
  return clean.slice(0, 155);
}

export function parseAiSourcePick(text: unknown): string[] {
  try {
    const m = String(text || "").match(/\[[\s\S]*\]/);
    if (!m) return [];
    const arr = JSON.parse(m[0]);
    return Array.isArray(arr) ? arr.map((u) => String(u)) : [];
  } catch {
    return [];
  }
}

export function applyAiSourcePick(ranked: any[], pickedUrls: unknown): any[] {
  if (!Array.isArray(pickedUrls) || !pickedUrls.length) return ranked;
  const pool = new Map(ranked.map((c: any) => [String(c?.url || ""), c]));
  const seen = new Set<string>();
  const first: any[] = [];
  for (const u of pickedUrls) {
    const key = String(u || "");
    const hit = pool.get(key);
    if (hit && !seen.has(key)) {
      seen.add(key);
      first.push(hit);
    }
  }
  return first.concat(ranked.filter((c: any) => !seen.has(String(c?.url || ""))));
}

export function autopilotWithTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  const guarded = promise;
  guarded.catch(() => {});
  return Promise.race([
    guarded,
    new Promise<T>((_, reject) => setTimeout(() => {
      try { console.warn(JSON.stringify({ message: "autopilot step timed out", label, ms })); } catch {}
      reject(new Error(label + " timed out"));
    }, ms)),
  ]);
}

export function isAutopilotTick(cron: unknown): boolean {
  return String(cron || "") === "* * * * *";
}

export async function runAutopilotScheduled(env: Bindings, now: number, onlyTenantId?: number) {
  try {
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS autopilot_configs (tenant_id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 0, staff_enabled INTEGER NOT NULL DEFAULT 0, interval_days INTEGER NOT NULL DEFAULT 1, run_hour_utc INTEGER NOT NULL DEFAULT 9, criteria_json TEXT NOT NULL DEFAULT '{}', image_style TEXT NOT NULL DEFAULT 'editorial-photo', voice TEXT, auto_publish INTEGER NOT NULL DEFAULT 1, max_length INTEGER NOT NULL DEFAULT 900, next_run_at INTEGER, run_lease_until INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE)").run();
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS autopilot_runs (id TEXT PRIMARY KEY, tenant_id INTEGER NOT NULL, started_at INTEGER NOT NULL, finished_at INTEGER, status TEXT NOT NULL, source_url TEXT, source_title TEXT, post_id INTEGER, error TEXT, FOREIGN KEY (tenant_id) REFERENCES tenants(id) ON DELETE CASCADE)").run();
    // Migration 063 backfill for pre-existing tables; no-op once applied.
    try { await env.DB.prepare("ALTER TABLE autopilot_runs ADD COLUMN search_raw_count INTEGER NOT NULL DEFAULT 0").run(); } catch {}
    try { await env.DB.prepare("ALTER TABLE autopilot_runs ADD COLUMN search_kept_count INTEGER NOT NULL DEFAULT 0").run(); } catch {}
    // Migration 064 backfill; no-op once applied.
    try { await env.DB.prepare("ALTER TABLE autopilot_runs ADD COLUMN image_status TEXT").run(); } catch {}
    try { await env.DB.prepare("ALTER TABLE autopilot_runs ADD COLUMN image_error TEXT").run(); } catch {}
    // Migration 066 backfill; no-op once applied.
    try { await env.DB.prepare("ALTER TABLE autopilot_configs ADD COLUMN run_lease_until INTEGER").run(); } catch {}
    const forcedRun = Number.isSafeInteger(onlyTenantId);
    if (forcedRun) console.log(JSON.stringify({ message: "autopilot run preamble ok", onlyTenantId }));
    // Forced single-tenant runs ignore the schedule but keep the on/off gates.
    const due = Number.isSafeInteger(onlyTenantId)
      ? await env.DB.prepare("SELECT * FROM autopilot_configs WHERE tenant_id = ? AND enabled = 1 AND staff_enabled = 1").bind(onlyTenantId).all()
      : await env.DB.prepare("SELECT * FROM autopilot_configs WHERE enabled=1 AND staff_enabled=1 AND (next_run_at IS NULL OR next_run_at <= ?) AND (run_lease_until IS NULL OR run_lease_until <= ?)").bind(now, now).all();
    console.log(JSON.stringify({ message: "autopilot run due query ok", matched: ((due.results as any[]) || []).length, onlyTenantId: onlyTenantId ?? null }));
    for (const row of (due.results as any[]) || []) {
      const tenantId = Number((row as any).tenant_id);
      if (!Number.isSafeInteger(tenantId)) continue;
      const tenant = await env.DB.prepare("SELECT * FROM tenants WHERE id=?").bind(tenantId).first() as any;
      if (!tenant) {
        console.error(JSON.stringify({ message: "autopilot run skipped: tenant not found", tenantId }));
        continue;
      }
      if ((tenant as any).deleted_at) {
        console.error(JSON.stringify({ message: "autopilot run skipped: tenant deleted", tenantId }));
        continue;
      }
      if (!(await tenantHasPaidPlan(env, tenantId))) {
        const runId = crypto.randomUUID();
        await env.DB.prepare("INSERT INTO autopilot_runs (id, tenant_id, started_at, finished_at, status, source_url, source_title, post_id, error) VALUES (?, ?, ?, ?, 'skipped', NULL, NULL, NULL, 'unpaid')").bind(runId, tenantId, now, now).run();
        if (env.AUTOPILOT_EVENTS) env.AUTOPILOT_EVENTS.writeDataPoint({ indexes: [String(tenantId)], blobs: [String(tenantId), "skipped", "unpaid"], doubles: [1] });
        continue;
      }
      let criteria: any = {};
      try { criteria = JSON.parse((row as any).criteria_json || "{}"); } catch { criteria = {}; }
      const topic = String(criteria.topic || "").trim();
      if (!topic) {
        if (Number.isSafeInteger(onlyTenantId)) {
          const runId = crypto.randomUUID();
          await env.DB.prepare("INSERT INTO autopilot_runs (id, tenant_id, started_at, finished_at, status, source_url, source_title, post_id, error, search_raw_count, search_kept_count) VALUES (?, ?, ?, ?, 'skipped', NULL, NULL, NULL, 'no_topic', 0, 0)").bind(runId, tenantId, now, now).run();
        }
        continue;
      }
      if (forcedRun) console.log(JSON.stringify({ message: "autopilot run proceeding to search", tenantId }));
      await env.DB.prepare("UPDATE autopilot_configs SET run_lease_until=? WHERE tenant_id=?").bind(now + 600, tenantId).run();
      const dedupDays = Math.min(90, Math.max(7, Number(criteria.dedup_days || 30)));
      const dedupCutoff = now - dedupDays * 86400;
      let sourceUrl = "";
      let sourceTitle = topic;
      let sourceDescription = "";
      let searchRawCount = 0;
      let searchKeptCount = 0;
      let imageState = "skipped";
      let imageError: string | null = null;
      const braveKey = (env as any).AUTOPILOT_SEARCH_API_KEY || (env as any).BRAVE_SEARCH_API_KEY || "";
      if (braveKey) {
        try {
          let q = topic;
          const include: string[] = Array.isArray(criteria.include) ? criteria.include.slice(0, 10) : [];
          const exclude: string[] = Array.isArray(criteria.exclude) ? criteria.exclude.slice(0, 10) : [];
          if (include.length) q += " " + include.join(" ");
          if (exclude.length) q += " " + exclude.map((s: string) => "-" + s).join(" ");
          let freshnessParam = "";
          if (criteria.freshness === "24h") freshnessParam = "&freshness=pd";
          else if (criteria.freshness === "7d") freshnessParam = "&freshness=pw";
          else if (criteria.freshness === "30d") freshnessParam = "&freshness=pm";
          const searchUrl = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=10${freshnessParam}`;
          const searchRes = await fetch(searchUrl, { headers: { Accept: "application/json", "X-Subscription-Token": braveKey }, signal: AbortSignal.timeout(20000) });
          if (searchRes.ok) {
            const data: any = await searchRes.json();
            let rawResults: any[] = (data.web && Array.isArray(data.web.results) ? data.web.results : Array.isArray(data.results) ? data.results : []);
            // Broad topics return outlet homepages/section fronts from web
            // search, which the path filters below must reject. Merge in the
            // Brave News vertical (article URLs) so such queries still have
            // eligible candidates. Failures fall back to web results alone.
            try {
              const newsUrl = `https://api.search.brave.com/res/v1/news/search?q=${encodeURIComponent(q)}&count=10${freshnessParam}`;
              const newsRes = await fetch(newsUrl, { headers: { Accept: "application/json", "X-Subscription-Token": braveKey }, signal: AbortSignal.timeout(20000) });
              if (newsRes.ok) {
                const newsData: any = await newsRes.json();
                const newsResults: any[] = Array.isArray(newsData?.results) ? newsData.results
                  : (newsData?.news && Array.isArray(newsData.news.results) ? newsData.news.results : []);
                if (newsResults.length) rawResults = rawResults.concat(newsResults);
              }
            } catch {}
            searchRawCount = rawResults.length;
            const allowDomains: string[] = Array.isArray(criteria.allowDomains) ? criteria.allowDomains.map((d: string) => String(d).toLowerCase()) : [];
            const blockDomains: string[] = Array.isArray(criteria.blockDomains) ? criteria.blockDomains.map((d: string) => String(d).toLowerCase()) : [];
            const filtered = rawResults.filter((r: any) => {
              try {
                const u = new URL(String(r.url || ""));
                const host = u.hostname.toLowerCase();
                if (allowDomains.length && !allowDomains.some((d) => host === d || host.endsWith("." + d))) return false;
                if (blockDomains.length && blockDomains.some((d) => host === d || host.endsWith("." + d))) return false;
                return true;
              } catch { return false; }
            });
            searchKeptCount = filtered.length;
            console.log(JSON.stringify({ message: "autopilot search done", tenantId, raw: searchRawCount, kept: searchKeptCount }));
            let ranked = (filtered.length ? filtered : rawResults).map((r: any) => {
              let score = 0;
              try {
                const u = new URL(String(r.url||""));
                const segs = u.pathname.split("/").filter(Boolean);
                score += segs.length * 3;
                if (segs.length >= 3) score += 5;
                if (/\d{4}\/\d{2}\/\d{2}/.test(u.pathname)) score += 4;
                if (u.pathname.includes("-")) score += 2;
                if (String(r.title||"").toLowerCase().includes(topic.toLowerCase().split(" ")[0])) score += 2;
              } catch {}
              const descStr = String(r.description||"");
              const desc = descStr.length;
              if (desc > 120) score += 1;
              if (/values your feedback|ad relevance/i.test(descStr)) score -= 10;
              return { r, score, url: String(r.url||"") };
            }).sort((a:any,b:any)=>b.score-a.score);
            // Workers AI pick: ask the model to list the best full-article
            // URLs from the shortlist. Model output only reorders — every
            // candidate still passes the path/dedup gates below, and any
            // failure falls back to heuristic order. URLs outside the pool
            // are ignored so hallucinations can never enter.
            try {
              const ai = (env as any).AI;
              if (ai && typeof ai.run === "function" && ranked.length > 1) {
                const shortlist = ranked.slice(0, 12).map((c: any, i: number) =>
                  `${i + 1}. ${String(c.r.title || "").slice(0, 120)} — ${c.url} — ${String(c.r.description || "").slice(0, 200)}`
                ).join("\n");
                const pickRes: any = await autopilotWithTimeout(ai.run(AI_BRIEF_MODEL, {
                  messages: [
                    { role: "system", content: "You rank news source URLs for an automated blogger. Reply with ONLY a JSON array of up to 3 URLs, best first: full news articles (never homepages, section fronts, videos, or search pages), fresh, and topical. No explanation, no other text." },
                    { role: "user", content: `Topic: ${topic}\nFreshness: ${String(criteria.freshness || "24h")}\nCandidates:\n${shortlist}` },
                  ],
                  max_tokens: 300,
                  temperature: 0,
                }), 45000, "source pick");
                const pickText = String(pickRes?.response || pickRes?.text || "");
                const picked = parseAiSourcePick(pickText);
                if (picked.length) ranked = applyAiSourcePick(ranked, picked);
              }
            } catch {}
            for (const { r } of ranked) {
              const candUrl = String(r.url || "").trim();
              if (!candUrl) continue;
              try {
                const u = new URL(candUrl);
                if (u.pathname === "/" || ["/us","/us/","/news","/news/","/world","/world/","/world/us","/world/us/","/us-news","/us-news/"].includes(u.pathname)) continue;
                const _segs = u.pathname.split("/").filter(Boolean);
                if (_segs.length === 1 && _segs[0].length <= 4 && !u.pathname.includes("-")) continue;
                if (_segs.length === 1 && !u.pathname.includes("-") && !/\d/.test(u.pathname)) continue;
                new URL(candUrl);
              } catch { continue; }
              const dupCheck = await env.DB.prepare("SELECT 1 FROM autopilot_runs WHERE tenant_id=? AND source_url=? AND started_at > ?").bind(tenantId, candUrl, dedupCutoff).first();
              if (dupCheck) continue;
              sourceUrl = candUrl;
              sourceTitle = String(r.title || topic).slice(0, 300);
              sourceDescription = String(r.description || (Array.isArray(r.extra_snippets) ? r.extra_snippets.join(" ") : "") || "").slice(0, 800);
              break;
            }
            if (!sourceUrl && rawResults.length) {
              let skippedUrl = "";
              for (const { r } of ranked) {
                const u = String(r.url||"").trim();
                try { const pu=new URL(u); if (pu.pathname === "/" || ["/us","/us/","/news","/news/","/world","/world/","/world/us","/world/us/","/us-news","/us-news/"].includes(pu.pathname)) continue; const segs=pu.pathname.split("/").filter(Boolean); if (segs.length===1 && segs[0].length<=4 && !pu.pathname.includes("-")) continue; if (segs.length===1 && !pu.pathname.includes("-") && !/\d/.test(pu.pathname)) continue; } catch { continue; }
                skippedUrl = u; break;
              }
              if (skippedUrl) {
                const runId = crypto.randomUUID();
                await env.DB.prepare("INSERT INTO autopilot_runs (id, tenant_id, started_at, finished_at, status, source_url, source_title, post_id, error, search_raw_count, search_kept_count) VALUES (?, ?, ?, ?, 'skipped', ?, ?, NULL, 'dedup', ?, ?)").bind(runId, tenantId, now, now, skippedUrl, String(rawResults[0].title || topic).slice(0,300), searchRawCount, searchKeptCount).run();
                if (env.AUTOPILOT_EVENTS) env.AUTOPILOT_EVENTS.writeDataPoint({ indexes: [String(tenantId)], blobs: [String(tenantId), "skipped", "dedup"], doubles: [1] });
                const interval_days = Number((row as any).interval_days || 1);
                const run_hour_utc = Number((row as any).run_hour_utc || 9);
                const next = now + interval_days * 86400;
                const aligned = Math.floor(next / 86400) * 86400 + run_hour_utc * 3600;
                const finalNext = aligned <= now ? aligned + 86400 : aligned;
                await env.DB.prepare("UPDATE autopilot_configs SET next_run_at=?, updated_at=? WHERE tenant_id=?").bind(finalNext, now, tenantId).run();
                continue;
              }
            }
            if (!sourceUrl) {
              const runId = crypto.randomUUID();
              await env.DB.prepare("INSERT INTO autopilot_runs (id, tenant_id, started_at, finished_at, status, source_url, source_title, post_id, error, search_raw_count, search_kept_count) VALUES (?, ?, ?, ?, 'skipped', NULL, NULL, NULL, 'no_source', ?, ?)").bind(runId, tenantId, now, now, searchRawCount, searchKeptCount).run();
              if (env.AUTOPILOT_EVENTS) env.AUTOPILOT_EVENTS.writeDataPoint({ indexes: [String(tenantId)], blobs: [String(tenantId), "skipped", "no_source"], doubles: [1] });
              const interval_days = Number((row as any).interval_days || 1);
              const run_hour_utc = Number((row as any).run_hour_utc || 9);
              const next = now + interval_days * 86400;
              const aligned = Math.floor(next / 86400) * 86400 + run_hour_utc * 3600;
              const finalNext = aligned <= now ? aligned + 86400 : aligned;
              await env.DB.prepare("UPDATE autopilot_configs SET next_run_at=?, updated_at=? WHERE tenant_id=?").bind(finalNext, now, tenantId).run();
              continue;
            }
          }
        } catch {}
      }
      if (!sourceUrl) {
        sourceUrl = `https://example.com/autopilot/${encodeURIComponent(topic)}/${now}`;
        sourceTitle = topic;
        const dup = await env.DB.prepare("SELECT 1 FROM autopilot_runs WHERE tenant_id=? AND source_url=? AND started_at > ?").bind(tenantId, sourceUrl, dedupCutoff).first();
        if (dup) {
          const runId = crypto.randomUUID();
          await env.DB.prepare("INSERT INTO autopilot_runs (id, tenant_id, started_at, finished_at, status, source_url, source_title, post_id, error) VALUES (?, ?, ?, ?, 'skipped', ?, ?, NULL, 'dedup')").bind(runId, tenantId, now, now, sourceUrl, sourceTitle).run();
          if (env.AUTOPILOT_EVENTS) env.AUTOPILOT_EVENTS.writeDataPoint({ indexes: [String(tenantId)], blobs: [String(tenantId), "skipped", "dedup"], doubles: [1] });
          const interval_days = Number((row as any).interval_days || 1);
          const run_hour_utc = Number((row as any).run_hour_utc || 9);
          const next = now + interval_days * 86400;
          const aligned = Math.floor(next / 86400) * 86400 + run_hour_utc * 3600;
          const finalNext = aligned <= now ? aligned + 86400 : aligned;
          await env.DB.prepare("UPDATE autopilot_configs SET next_run_at=?, updated_at=? WHERE tenant_id=?").bind(finalNext, now, tenantId).run();
          continue;
        }
      }
      let creditReservation: any = null;
      try {
        creditReservation = await reserveAiCredits(env as any, tenantId, 1);
      } catch (e) {
        const runId = crypto.randomUUID();
        await env.DB.prepare("INSERT INTO autopilot_runs (id, tenant_id, started_at, finished_at, status, source_url, source_title, post_id, error) VALUES (?, ?, ?, ?, 'skipped', ?, ?, NULL, ?)").bind(runId, tenantId, now, now, sourceUrl, sourceTitle, e instanceof Error ? e.message : String(e)).run();
        if (env.AUTOPILOT_EVENTS) env.AUTOPILOT_EVENTS.writeDataPoint({ indexes: [String(tenantId)], blobs: [String(tenantId), "skipped", "credits"], doubles: [1] });
        continue;
      }
      const max_length = Math.min(2000, Math.max(400, Number((row as any).max_length || 900)));
      const auto_publish = Number((row as any).auto_publish ?? 1) ? 1 : 0;
      const slugBase = topic.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "autopilot";
      let slug = `${slugBase}-${now.toString(36)}`;
      slug = slug.slice(0, 80);
      let sourceExcerpt = "";
      if (sourceUrl && !sourceUrl.includes("example.com/autopilot")) {
        try {
          const ctrl = new AbortController();
          const to = setTimeout(() => ctrl.abort(), 6000);
          const sres = await fetch(sourceUrl, { headers: { "user-agent": "blognice-autopilot/1.0", accept: "text/html,application/xhtml+xml" }, signal: ctrl.signal as any });
          clearTimeout(to);
          if (sres.ok) {
            const html = await sres.text();
            const text = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
            const fetched = text.slice(0, 6000);
            const isJsPlaceholder = /Please enable JS|enable JavaScript|ad blocker/i.test(fetched) || fetched.length < 300;
            if (!isJsPlaceholder) {
              sourceExcerpt = fetched;
              if (!sourceDescription && sourceExcerpt) sourceDescription = sourceExcerpt.slice(0, 300);
            } else {
              sourceExcerpt = String(sourceDescription || "").slice(0, 3000);
            }
          } else {
            sourceExcerpt = String(sourceDescription || "").slice(0, 3000);
          }
        } catch {
          sourceExcerpt = String(sourceDescription || "").slice(0, 3000);
        }
        if (!sourceExcerpt) sourceExcerpt = String(sourceDescription || "").slice(0, 3000);
        if (/values your feedback|ad relevance|slow loading.*video/i.test(sourceExcerpt)) sourceExcerpt = "";
      }
      const tone = String(criteria.tone || "neutral");
      const audience = String(criteria.audience || "").trim();
      const currentDate = new Date(now * 1000).toISOString().slice(0,10);
      const stripTopicPrefix = (t: string) => {
        const esc = topic.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        let out = t;
        for (let i = 0; i < 2; i++) {
          out = out.replace(new RegExp("^" + esc + "\\s*[:\\-–—]\\s*", "i"), "").replace(/^Autopilot\\s*[:\\-–—]\\s*/i, "").trim();
        }
        return out;
      };
      let title = stripTopicPrefix(String(criteria.title_override || sourceTitle || topic).replace(/^#+\s*/, "").trim().slice(0, 120) || String(sourceTitle || topic).slice(0,120));
      let body_md = "";
      const generationPrompt = `Date: ${currentDate}\nTopic: ${topic}\nSource: ${sourceTitle} ${sourceUrl}\nExcerpt: ${sourceExcerpt.slice(0, 4000) || sourceDescription || ""}\nTone: ${tone}${audience ? ` Audience: ${audience}` : ""}\nLength: ~${max_length} words, no preamble. Start with a brief 2-3 sentence intro paragraph (no heading), then H2/H3 for substantive sections. Do NOT use 'Overview' or 'Introduction' as a heading. Also suggest a concise 8-12 word title as first line starting with "# ".`;
      const generationSystem = `You are a concise, factual blog writer for ${currentDate}. Write a well-structured markdown post (~${max_length} words) for the given topic using the source excerpt when relevant. Use neutral, helpful tone (${tone}). No hallucinations; if excerpt lacks detail, write general but useful content. Do NOT use 'Overview' or 'Introduction' as a heading \u2014 start with a 2-3 sentence intro paragraph (no heading), then H2/H3 for real sections, bullets where helpful. Start with a single "# <title>" line.`;
      const extractAiResponse = (aiRes: any): string => String(aiRes?.response || aiRes?.text || (aiRes?.choices?.[0]?.message?.content || aiRes?.choices?.[0]?.text) || "").trim();
      // Up to two attempts: a degenerate loop (same phrase repeated) discards
      // the draft and retries once at temperature 0 before falling back to
      // the source excerpt, so looped output can never be published.
      for (let attempt = 0; attempt < 2 && !body_md; attempt++) {
        try {
          const aiRes: any = await autopilotWithTimeout((env as any).AI.run(AI_AUTOPILOT_MODEL, { messages: [{ role: "system", content: generationSystem }, { role: "user", content: generationPrompt }], max_tokens: Math.min(2000, Math.max(600, Math.ceil(max_length * 1.4))), temperature: attempt === 0 ? 0.6 : 0 }), 120000, "generation");
          let gen = extractAiResponse(aiRes);
          if (gen.length > 200) {
            let candidateTitle = title;
            const firstLine = gen.split("\n")[0] || "";
            if (firstLine.startsWith("# ")) {
              const aiTitle = stripTopicPrefix(firstLine.replace(/^#\s*/, "").trim().slice(0, 120));
              if (aiTitle.length >= 10) candidateTitle = aiTitle;
              gen = gen.replace(/^#\s*.*\n+/, "").trim();
            }
            let candidate = gen.slice(0, max_length * 6);
            candidate = candidate.replace(/\n##\s*(Overview|Introduction)\s*\n/gi, "\n");
            candidate = candidate.replace(/^##\s*(Overview|Introduction)\s*\n/gim, "");
            candidate = stripViaCitation(candidate);
            const repeated = findRepeatedPhrase(candidate);
            if (repeated) {
              console.error(JSON.stringify({ message: "autopilot generation degenerate, discarding draft", tenantId, attempt, repeated: repeated.slice(0, 80) }));
              trackAutopilotEvent(env, tenantId, "generation-degenerate", `${attempt}: ${repeated.slice(0, 60)}`);
              continue;
            }
            title = candidateTitle;
            body_md = candidate;
          }
        } catch {}
      }
      console.log(JSON.stringify({ message: "autopilot generation done", tenantId, bodyChars: body_md.length, fromAi: body_md.length > 200 }));
      if (!body_md) body_md = String(sourceExcerpt || "").slice(0, 800);
      const interval_days = Number((row as any).interval_days || 1);
      const run_hour_utc = Number((row as any).run_hour_utc || 9);
      try {
        const pdb = tenantDb(env as any, tenant as any);
        // ensure slug unique
        let finalSlug = slug;
        let suffix = 0;
        while (await pdb.prepare("SELECT 1 FROM posts WHERE tenant_id=? AND slug=?").bind(tenantId, finalSlug).first()) {
          suffix++;
          finalSlug = `${slug}-${suffix}`;
          if (suffix > 10) break;
        }
        const postRes = await pdb.prepare("INSERT INTO posts (tenant_id, slug, title, body_md, tags_json, published, created_at, updated_at, author_account_id, meta_description) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)").bind(tenantId, finalSlug, title, body_md, JSON.stringify([]), auto_publish, now, now, autopilotMetaDescription(title, body_md)).run();
        const postId = Number((postRes as any).meta?.last_row_id || 0) || Math.floor(Math.random() * 1000000);
        try {
          const style = (String((row as any).image_style || "editorial-photo") as ImageStyle);
          const imageSource = `${title} — ${sourceDescription || sourceTitle}`.slice(0, 2000);
          let imageReservation: any = null;
          try { imageReservation = await reserveAiCredits(env as any, tenantId, AI_IMAGE_CREDITS); } catch {}
          if (imageReservation) {
            const jobKey = `${tenantId}/.autopilot-image/${postId}-${now}.json`;
            const job: ImageJobManifest = { tenantId: tenantId, postId, source: imageSource, style, status: "queued", creditCost: AI_IMAGE_CREDITS, creditAccountId: imageReservation.accountId, creditPeriod: imageReservation.period } as any;
            try {
              await writeImageJob(env as any, jobKey, job as any);
              await (env as any).AUDIO_QUEUE?.send({ kind: "image", jobKey, tenantId });
              imageState = "queued";
            } catch (e) {
              await refundAiCredits(env as any, imageReservation.accountId, imageReservation.period, AI_IMAGE_CREDITS).catch(()=>{});
              imageState = "failed";
              imageError = (e instanceof Error ? e.message : String(e)).slice(0, 300);
              console.warn(JSON.stringify({ message: "autopilot image enqueue failed", tenantId, postId, error: e instanceof Error ? e.message : String(e) }));
            }
          }
        } catch {}
        try {
          const postForAudio = { id: postId, slug: finalSlug, title, body_md } as any;
          await createAudioJob(env as any, tenant as any, postForAudio).catch((e: any) => {
            console.warn(JSON.stringify({ message: "autopilot audio enqueue failed", tenantId, postId, error: e instanceof Error ? e.message : String(e) }));
          });
        } catch {}
        const next = now + interval_days * 86400;
        const aligned = Math.floor(next / 86400) * 86400 + run_hour_utc * 3600;
        const finalNext = aligned <= now ? aligned + 86400 : aligned;
        await env.DB.prepare("UPDATE autopilot_configs SET next_run_at=?, updated_at=? WHERE tenant_id=?").bind(finalNext, now, tenantId).run();
        const runId = crypto.randomUUID();
        await env.DB.prepare("INSERT INTO autopilot_runs (id, tenant_id, started_at, finished_at, status, source_url, source_title, post_id, error, search_raw_count, search_kept_count, image_status, image_error) VALUES (?, ?, ?, ?, 'success', ?, ?, ?, NULL, ?, ?, ?, ?)").bind(runId, tenantId, now, now, sourceUrl, sourceTitle, postId, searchRawCount, searchKeptCount, imageState, imageError).run();
        if (env.AUTOPILOT_EVENTS) env.AUTOPILOT_EVENTS.writeDataPoint({ indexes: [String(tenantId)], blobs: [String(tenantId), "success", sourceUrl.slice(0, 80)], doubles: [1] });
      } catch (e) {
        if (creditReservation) await refundAiCredits(env as any, creditReservation.accountId, creditReservation.period, 1).catch(()=>{});
        const runId = crypto.randomUUID();
        await env.DB.prepare("INSERT INTO autopilot_runs (id, tenant_id, started_at, finished_at, status, source_url, source_title, post_id, error) VALUES (?, ?, ?, ?, 'failed', ?, ?, NULL, ?)").bind(runId, tenantId, now, now, sourceUrl, sourceTitle, e instanceof Error ? e.message : String(e)).run();
        if (env.AUTOPILOT_EVENTS) env.AUTOPILOT_EVENTS.writeDataPoint({ indexes: [String(tenantId)], blobs: [String(tenantId), "failed", String(e).slice(0, 80)], doubles: [1] });
      }
    }
  } catch (e) {
    console.error(JSON.stringify({ message: "autopilot scheduled failed", error: e instanceof Error ? e.message : String(e) }));
  }
}

export default {
  fetch: app.fetch,
  async queue(batch, env) {
    for (const message of batch.messages) {
      const jobMessage = message.body as AudioJobMessage | ImageJobMessage | IndexNowMessage | EmailJobMessage | EmailFanoutMessage | PushFanoutMessage;
      try {
        if ("kind" in jobMessage && jobMessage.kind === "indexnow") await processIndexNow(env, jobMessage);
        else if ("kind" in jobMessage && jobMessage.kind === "email-fanout") await processEmailFanout(env, jobMessage);
        else if ("kind" in jobMessage && jobMessage.kind === "push-fanout") await processPushFanout(env, jobMessage);
        else if ("kind" in jobMessage && jobMessage.kind === "email-delivery") await processEmailJob(env, jobMessage);
        else if ("kind" in jobMessage && jobMessage.kind === "image") await processImageJob(env, jobMessage.jobKey);
        else await processAudioJob(env, jobMessage.jobKey);
        message.ack();
      } catch (error) {
        const attempts = Number((message as unknown as { attempts?: number }).attempts || 1);
        // max_retries is five in both Wrangler configurations, so attempt six
        // is the terminal delivery. Refund only then; transient failures must
        // retain their reservation while the queue retries.
        const isImageJob = "kind" in jobMessage && jobMessage.kind === "image";
        const isAudioJob = "jobKey" in jobMessage && !("kind" in jobMessage);
        const isPushJob = "kind" in jobMessage && jobMessage.kind === "push-fanout";
        if (attempts >= 6 && isPushJob) {
          await env.DB.prepare("UPDATE push_campaigns SET status = 'retry-exhausted', completed_at = NULL WHERE campaign_id = ? AND tenant_id = ? AND status = 'pending'")
            .bind(jobMessage.campaignId, jobMessage.tenantId).run();
        }
        if (attempts >= 6 && (isImageJob || isAudioJob) && "jobKey" in jobMessage) {
          await refundTerminalAiJob(env, jobMessage.jobKey, isImageJob ? "image" : "audio").catch((refundError) => console.error(JSON.stringify({ message: "terminal AI credit refund failed", error: refundError instanceof Error ? refundError.message : String(refundError) })));
          if (isAudioJob) await releaseTerminalAudioGeneration(env, jobMessage.jobKey);
          trackAutopilotEvent(env, jobMessage.tenantId, isImageJob ? "image-terminal" : "audio-terminal", jobMessage.jobKey);
        }
        console.error(JSON.stringify({
          message: "Queued job failed; retrying",
          jobKey: "jobKey" in jobMessage ? jobMessage.jobKey : undefined,
          idempotencyKey: "idempotencyKey" in jobMessage ? jobMessage.idempotencyKey : undefined,
          error: error instanceof Error ? error.message : String(error),
        }));
        message.retry();
      }
    }
  },
      scheduled(controller, env, ctx) {
        const scheduledTime = Number(controller?.scheduledTime);
        const now = Number.isFinite(scheduledTime) && scheduledTime > 0
          ? Math.floor(scheduledTime / 1000)
          : Math.floor(Date.now() / 1000);
        if (isAutopilotTick((controller as any)?.cron)) {
          ctx.waitUntil(runAutopilotScheduled(env, now));
          ctx.waitUntil(publishDueScheduledPosts(env, now));
          return;
        }
        const currentAffiliateTerms = affiliateTermsConfig(env);
        const termsReview = currentAffiliateTerms
          ? requireOutdatedAffiliateTermsInDb(env.DB, {
              termsVersion: currentAffiliateTerms.termsVersion,
              policyVersion: currentAffiliateTerms.policyVersion,
              requiredAt: now,
            })
          : Promise.resolve({ requiredCount: 0 });
        const payoutPreparation = new Date(now * 1000).getUTCDate() === 1
          ? termsReview.then(() => prepareAffiliatePayoutBatchInDb(env.DB, { currency: "usd", cutoff: now, minimumMinor: 10_000 }))
              .then((payouts) => {
                if (payouts.length) console.info(JSON.stringify({ message: "Affiliate payouts prepared", count: payouts.length }));
              })
          : termsReview.then(() => undefined);
        const affiliateEmails = env.EMAIL_QUEUE
          ? termsReview.then(() => relayAffiliateEmailOutboxInDb(env.DB, env.EMAIL_QUEUE!))
          : Promise.resolve({ queued: 0 });
        ctx.waitUntil(
          Promise.all([runAutopilotScheduled(env, now), publishDueScheduledPosts(env, now), archivePreviousDay(env, new Date(now * 1000)), archivePreviousDayEvents(env, new Date(now * 1000)), archivePreviousDayAffiliateEvents(env, new Date(now * 1000)), refreshPostPopularity(env), cleanupPushState(env), cleanupUnverifiedComments(env, now), payoutPreparation, affiliateEmails]).catch((error) => {
        console.error(JSON.stringify({
          message: "scheduled metrics maintenance failed",
          error: error instanceof Error ? error.message : String(error),
        }));
      })
    );
  },
} satisfies ExportedHandler<Bindings>;
