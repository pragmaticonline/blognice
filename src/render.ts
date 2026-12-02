import { googleVerificationMeta, favoritesButtonHtml } from "./google-discovery";
import { metricsBeacon } from "./metrics";
import { renderMarkdown } from "./markdown";

// All HTML rendering lives here. No framework, no client-side JS —
// just server-rendered pages so they are fast and index cleanly.
//
// The look is inspired by Medium: a wide, comfortable measure, a large serif
// body (Charter — the same face Medium licenses), bold sans headings, and a
// byline with read time.

export type Tenant = {
  id: number;
  public_id: string;
  slug: string;
  custom_domain: string | null;
  title: string;
  description: string;
  footer_name?: string | null;
  avatar_key: string | null; // R2 key of the blog's profile image
  favicon_key: string | null; // R2 key of the blog's favicon
  accent_color: string | null; // hex accent used for this blog's branding
  theme?: string | null; // public blog theme: 'modern' (default) or 'blogspot'
  custom_css?: string | null; // Pro-only owner CSS, appended after the theme styles
  promo_enabled?: number | null; // promo popup on/off
  promo_placement?: string | null; // promo pages: 'home' (default) or 'all'
  promo_image?: string | null; // promo graphic: R2 key, /media/ URL, or https:// URL
  promo_body_md?: string | null; // promo Markdown body
  promo_cta_text?: string | null; // promo button label
  promo_cta_url?: string | null; // promo button target
  topics_json: string | null;
  social_links_json?: string | null;
  navigation_links_json?: string | null;
  browser_push_enabled?: number;
  favorites_enabled?: number; // owner opt-in for Google's Add to favorites button
  google_site_verification?: string | null; // Search Console HTML-tag token
  comments_enabled?: number;
  header_link_url?: string | null;
  home_landing_page_id?: number | null; // soft pointer to landing_pages.id in the posts DB; NULL = blog is homepage
  shard: string; // which database holds this tenant's posts (see src/db.ts)
  created_at: number;
  deleted_at: number | null; // unix seconds; NULL = live, set = soft-deleted
};

export type NavigationLink = { label: string; href: string; order: number; new_tab?: boolean };

export function parseNavigationLinks(tenant: Tenant): NavigationLink[] {
  try {
    const raw = JSON.parse(tenant.navigation_links_json || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is NavigationLink => typeof item === "object" && item !== null && typeof (item as any).label === "string" && typeof (item as any).href === "string" && typeof (item as any).order === "number").slice(0, 20);
  } catch { return []; }
}

// An explicit new_tab choice wins. Links stored before that choice existed
// keep their old behaviour: external links open in a new tab, paths do not.
export function navigationLinkNewTab(link: NavigationLink): boolean {
  return typeof link.new_tab === "boolean" ? link.new_tab : /^https:\/\//i.test(link.href);
}

export function normalizeHeaderLink(value: unknown): { url: string; error?: string } {
  const raw = String(value ?? "").trim();
  if (!raw) return { url: "/" };
  if (raw.length > 500) return { url: "/", error: "Header link must be 500 characters or fewer." };
  const isExternal = /^https:\/\//i.test(raw);
  const isPath = /^\//.test(raw);
  if (!isExternal && !isPath) return { url: "/", error: "Header link must be an absolute https URL or a path starting with /." };
  if (isExternal) {
    try {
      const u = new URL(raw);
      if (u.protocol !== "https:") throw new Error();
    } catch {
      return { url: "/", error: "Header link must be a valid https URL." };
    }
    return { url: raw };
  }
  if (/\s/.test(raw)) return { url: "/", error: "Header link path must not contain spaces." };
  return { url: raw };
}

export function headerHref(tenant: Tenant): string {
  const raw = (tenant as any).header_link_url as string | null | undefined;
  const parsed = normalizeHeaderLink(raw ?? "/");
  return parsed.error ? "/" : parsed.url;
}

export function headerLinkIsExternal(tenant: Tenant): boolean {
  return /^https:\/\//i.test(headerHref(tenant));
}

export type NavigationItem = { label: string; href: string; newTab: boolean };

export const DEFAULT_ACCENT_COLOR = "#1a8917";

export type BlogTheme = "modern" | "blogspot";

export function normalizeBlogTheme(value: unknown): BlogTheme {
  const v = String(value ?? "").trim().toLowerCase();
  return v === "blogspot" || v === "classic" ? "blogspot" : "modern";
}

export function isBlogspotTheme(tenant: Tenant): boolean {
  return normalizeBlogTheme((tenant as any).theme) === "blogspot";
}

export const MAX_CUSTOM_CSS_LENGTH = 20000;

// Owner-supplied CSS for Pro blogs. Rejects anything that could break out of
// the <style> block or run script in an old browser; external urls (fonts,
// background images) are allowed and load in the visitor's browser.
export function normalizeCustomCss(value: unknown): { css: string; error?: string } {
  const css = String(value ?? "").trim();
  if (!css) return { css: "" };
  if (css.length > MAX_CUSTOM_CSS_LENGTH)
    return { css: "", error: `Custom CSS must be ${MAX_CUSTOM_CSS_LENGTH} characters or fewer.` };
  if (/<\/style/i.test(css))
    return { css: "", error: 'Custom CSS must not contain "</style>".' };
  if (/javascript\s*:/i.test(css))
    return { css: "", error: 'Custom CSS must not contain "javascript:" URLs.' };
  if (/expression\s*\(/i.test(css))
    return { css: "", error: 'Custom CSS must not contain "expression(...)".' };
  return { css };
}

// Renders the stored CSS as its own <style> block, or nothing when blank.
// Escapes "</style" defensively so a value written by any path — present or
// future — can never break out of the block.
export function customCssTag(tenant: Tenant): string {
  const css = String((tenant as any).custom_css ?? "").trim();
  if (!css) return "";
  return `<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`;
}

export type PromoPlacement = "home" | "all";

export const MAX_PROMO_BODY_LENGTH = 2000;
export const MAX_PROMO_CTA_TEXT_LENGTH = 80;
export const MAX_PROMO_IMAGE_LENGTH = 500;

export function normalizePromoPlacement(value: unknown): PromoPlacement {
  return String(value ?? "").trim().toLowerCase() === "all" ? "all" : "home";
}

export function normalizePromoImage(value: unknown): { image: string; error?: string } {
  const image = String(value ?? "").trim();
  if (!image) return { image: "" };
  if (image.length > MAX_PROMO_IMAGE_LENGTH)
    return { image: "", error: `Promo image must be ${MAX_PROMO_IMAGE_LENGTH} characters or fewer.` };
  if (/^https:\/\//i.test(image)) {
    try {
      const url = new URL(image);
      if (url.protocol !== "https:") throw new Error();
    } catch {
      return { image: "", error: "Promo image must be a valid https URL, /media/ URL, or media key." };
    }
    return { image };
  }
  if (/^http:\/\//i.test(image)) return { image: "", error: "Promo image URLs must use https." };
  if (/\s/.test(image) || image.includes("..") || /["'<>`]/.test(image))
    return { image: "", error: "Promo image must be a valid https URL, /media/ URL, or media key." };
  return { image };
}

// Resolves the stored image value to a public src: https URLs and / paths
// pass through, bare R2 keys resolve under /media/.
export function promoImageSrc(image: string): string {
  const src = image.trim();
  if (/^https:\/\//i.test(src) || src.startsWith("/")) return src;
  return `/media/${src}`;
}

// Short content hash so dismissals survive until the blogger edits the promo.
export function promoContentId(image: string, body: string, ctaText: string, ctaUrl: string): string {
  const input = [image, body, ctaText, ctaUrl].join("\n");
  let hash = 5381;
  for (let i = 0; i < input.length; i++) hash = ((hash << 5) + hash + input.charCodeAt(i)) >>> 0;
  return hash.toString(36);
}

export function normalizePromoBody(value: unknown): { body: string; error?: string } {
  const body = String(value ?? "").trim();
  if (body.length > MAX_PROMO_BODY_LENGTH)
    return { body: "", error: `Promo text must be ${MAX_PROMO_BODY_LENGTH} characters or fewer.` };
  return { body };
}

export function normalizePromoCtaText(value: unknown): { text: string; error?: string } {
  const text = String(value ?? "").trim();
  if (text.length > MAX_PROMO_CTA_TEXT_LENGTH)
    return { text: "", error: `Promo button text must be ${MAX_PROMO_CTA_TEXT_LENGTH} characters or fewer.` };
  return { text };
}

// Text left, graphic right on desktop; graphic on top on mobile. The body
// renders through the same sanitized Markdown pipeline as posts. Hidden by
// default so no-JS visitors never see a stuck modal; the inline script
// reveals it unless dismissed within the last 24 hours. The dismissal key
// includes a hash of the content, so editing the promo shows it again
// straight away.
export function promoModal(tenant: Tenant): string {
  const body = String((tenant as any).promo_body_md ?? "").trim();
  if (!body) return "";
  const image = String((tenant as any).promo_image ?? "").trim();
  const ctaText = String((tenant as any).promo_cta_text ?? "").trim();
  const rawCtaUrl = String((tenant as any).promo_cta_url ?? "").trim();
  const ctaParsed = rawCtaUrl ? normalizeHeaderLink(rawCtaUrl) : { url: "" };
  const ctaUrl = (ctaParsed as { error?: string }).error ? "" : ctaParsed.url;
  const id = promoContentId(image, body, ctaText, ctaUrl);
  const cta = ctaText && ctaUrl
    ? `<a class="promo-cta" href="${esc(ctaUrl)}"${/^https:\/\//i.test(ctaUrl) ? ' target="_blank" rel="noopener noreferrer"' : ""}>${esc(ctaText)}</a>`
    : "";
  const art = image
    ? `<div class="promo-art"><img src="${esc(promoImageSrc(image))}" alt="" loading="lazy" decoding="async"></div>`
    : "";
  return `<div class="promo-backdrop" hidden data-promo data-promo-id="${id}">
<div class="promo-modal${image ? "" : " promo-noart"}" role="dialog" aria-modal="true" aria-label="Promotion">
<button class="promo-close" type="button" data-promo-close aria-label="Dismiss">×</button>
<div class="promo-text">${renderMarkdown(body)}${cta}</div>
${art}</div>
</div>
<script>(function(){var root=document.querySelector("[data-promo]");if(!root)return;var key="blognice-promo:"+(root.getAttribute("data-promo-id")||"");var DAY=24*60*60*1000;try{var ts=parseInt(localStorage.getItem(key)||"",10);if(ts&&Date.now()-ts<DAY)return;}catch(e){}function open(){root.hidden=false;requestAnimationFrame(function(){root.classList.add("promo-open")});var c=root.querySelector("[data-promo-close]");if(c){try{c.focus({preventScroll:true})}catch(e){c.focus()}}}function close(){try{localStorage.setItem(key,String(Date.now()))}catch(e){}root.classList.remove("promo-open");root.hidden=true}setTimeout(open,800);root.querySelector("[data-promo-close]").addEventListener("click",close);root.addEventListener("click",function(e){if(e.target===root)close()});document.addEventListener("keydown",function(e){if(e.key==="Escape"&&!root.hidden)close()});var img=root.querySelector(".promo-art img");if(img){var drop=function(){var a=root.querySelector(".promo-art");if(a)a.remove();var m=root.querySelector(".promo-modal");if(m)m.classList.add("promo-noart")};img.addEventListener("error",drop);if(img.complete&&img.naturalWidth===0)drop()}})();</script>`;
}

export function promoForPage(tenant: Tenant, context: "home" | "page" | undefined): string {
  if (!context) return "";
  if (!Number((tenant as any).promo_enabled)) return "";
  if (normalizePromoPlacement((tenant as any).promo_placement) === "home" && context !== "home") return "";
  return promoModal(tenant);
}

export const PROMO_STYLES = /* css */ `
  .promo-backdrop { position: fixed; inset: 0; z-index: 80; display: flex; align-items: center; justify-content: center; padding: 1rem; background: rgb(0 0 0 / .45); opacity: 0; transition: opacity .25s ease; }
  .promo-backdrop[hidden] { display: none !important; }
  .promo-backdrop.promo-open { opacity: 1; }
  .promo-modal { position: relative; display: flex; gap: 0; align-items: stretch; width: min(58rem, 100%); max-height: min(90vh, 46rem); overflow: auto; background: var(--panel, var(--bg)); color: var(--ink); border-radius: 16px; padding: 0; box-shadow: 0 24px 70px rgb(0 0 0 / .3); }
  .promo-close { position: absolute; top: .6rem; right: .6rem; z-index: 1; width: 2.2rem; height: 2.2rem; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--rule); border-radius: 999px; background: var(--panel, var(--bg)); color: var(--muted); font-size: 1.3rem; line-height: 1; cursor: pointer; }
  .promo-close:hover, .promo-close:focus-visible { color: var(--ink); border-color: var(--ink); }
  .promo-text { flex: 1 1 55%; min-width: 0; font-size: 1.06rem; padding: 2.5rem; }
  .promo-text > :first-child { margin-top: 0; }
  .promo-text > :last-child { margin-bottom: 0; }
  .promo-text h1, .promo-text h2 { font-size: 1.6rem; letter-spacing: -.01em; }
  .promo-text h3 { font-size: 1.2rem; }
  .promo-text img { max-width: 100%; border-radius: 8px; }
  .promo-cta { display: inline-block; margin-top: 1.1rem; padding: .7rem 1.35rem; background: var(--accent); color: var(--accent-ink); border-radius: 8px; font-weight: 700; text-decoration: none; }
  .promo-cta:hover, .promo-cta:focus-visible { filter: brightness(.93); }
  .promo-art { flex: 1 1 45%; min-width: 0; }
  .promo-art img { width: 100%; height: 100%; object-fit: cover; border-radius: 0 16px 16px 0; display: block; }
  .promo-noart .promo-text { flex-basis: 100%; }
  @media (max-width: 640px) {
    .promo-modal { flex-direction: column; }
    .promo-text { padding: 1.4rem; }
    .promo-art { order: -1; max-height: 12rem; }
    .promo-art img { max-height: 12rem; border-radius: 16px 16px 0 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    .promo-backdrop { transition: none; }
  }
`;

export function normalizeAccentColor(value: unknown): string {
  const color = String(value ?? "").trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : DEFAULT_ACCENT_COLOR;
}

export function accentTextColor(value: string): "#ffffff" | "#15170f" {
  const color = normalizeAccentColor(value);
  const channels = [1, 3, 5].map((offset) => parseInt(color.slice(offset, offset + 2), 16) / 255);
  const linear = channels.map((channel) => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2] < 0.52 ? "#ffffff" : "#15170f";
}

export type Post = {
  id: number;
  tenant_id: number;
  author_account_id?: number | null;
  author_name?: string | null;
  author_visible?: number;
  slug: string;
  title: string;
  featured_image_key: string | null;
  audio_key: string | null;
  audio_generation_id?: string | null;
  body_md: string;
  tags_json: string | null;
  published: number;
  created_at: number;
  updated_at: number;
  meta_description?: string | null;
  preview_token_hash?: string | null;
  preview_token_expires_at?: number | null;
  scheduled_at?: number | null;
};

export type Page = {
  id: number;
  tenant_id: number;
  slug: string;
  title: string;
  body_md: string;
  published: number;
  show_in_navigation?: number;
  navigation_label?: string | null;
  navigation_order?: number;
  navigation_new_tab?: number;
  meta_description?: string | null;
  created_at: number;
  updated_at: number;
  published_at?: number | null;
};

// Escape text that gets dropped into HTML (titles, descriptions, etc.).
export function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Content images (cards, heroes) describe their post when no dedicated
// caption exists. Decorative images (avatars) keep alt="".
export function contentAlt(title: string): string {
  return `alt="${esc(title)}"`;
}

export function formatDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

// Estimated read time, Medium-style (~200 words/min, minimum 1).
export function readingTime(md: string): number {
  const words = md.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

// A plain-text excerpt from Markdown, for the feed and meta description.
export function excerpt(md: string, n = 180): string {
  const t = md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/^[=\-]{3,}\s*$/gm, " ")
    .replace(/\[!\[([^\]]*)\]\([^)]*\)\]\([^)]*\)/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[#>*_`~|=\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t.length > n ? t.slice(0, n).replace(/\s+\S*$/, "") + "…" : t;
}

function monogram(title: string): string {
  const ch = (title.trim()[0] || "?").toUpperCase();
  return esc(ch);
}

function tenantTopics(tenant: Tenant): string[] {
  try {
    const value = JSON.parse(tenant.topics_json || "[]");
    return Array.isArray(value) ? value.filter((topic): topic is string => typeof topic === "string").slice(0, 6) : [];
  } catch {
    return [];
  }
}

function postTags(post: Post): string[] {
  try {
    const value = JSON.parse(post.tags_json || "[]");
    return Array.isArray(value) ? value.filter((tag): tag is string => typeof tag === "string").slice(0, 20) : [];
  } catch {
    return [];
  }
}

function openingParagraphHasDropCap(html: string): boolean {
  const match = /<p\b[^>]*>([\s\S]*?)<\/p\s*>/i.exec(html);
  if (!match) return false;
  const text = match[1]
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z0-9#]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return text.split(/\s+/).filter(Boolean).length >= 20;
}

// The reader-facing subscribe box, with progressive-enhancement JS: it submits
// via fetch and shows an inline message, but the plain <form> still works
// without JS (the endpoint returns a confirmation page).
function subscribeBox(tenant: Tenant, turnstileSiteKey = ""): string {
  const turnstile = turnstileSiteKey
    ? `<div class="cf-turnstile" data-sitekey="${esc(turnstileSiteKey)}"></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`
    : "";
  return `<section class="subscribe">
    <h3>Subscribe to ${esc(tenant.title)}</h3>
    <p class="sub-sub">Get new posts delivered to your inbox.</p>
    <form action="/subscribe" method="post" data-sub>
      <input type="email" name="email" placeholder="you@example.com" required aria-label="Email address">
      <span style="display:none" aria-hidden="true"><label>Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label></span>
      <input type="hidden" name="bn_ts" value="">
      ${turnstile}
      <button type="submit">Subscribe</button>
    </form>
    ${favoritesButtonHtml(tenant.favorites_enabled)}
    <div class="sub-msg" data-sub-msg></div>
    <div class="push-optin" data-push-box data-push-owner-enabled="${tenant.browser_push_enabled ? "1" : "0"}">
      <p class="sub-sub">Optional: get one notification when this blog publishes a new post. You can turn it off in your browser settings.</p>
      <button type="button" data-push-enable hidden>Enable browser notifications</button>
      <button type="button" data-push-disable hidden>Turn off browser notifications</button>
      <span class="sub-msg" data-push-msg aria-live="polite" role="status"></span>
    </div>
  </section>
  <script>
    (function () {
      var form = document.querySelector("form[data-sub]");
      if (!form) return;
      var tsField = form.querySelector('[name="bn_ts"]');
      if (tsField) tsField.value = String(Date.now());
      var msg = document.querySelector("[data-sub-msg]");
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        var email = (form.email.value || "").trim();
        if (!email) return;
        msg.textContent = "Subscribing…";
        var fd = new FormData(); fd.append("email", email);
        var cfField = form.querySelector('[name="cf-turnstile-response"]');
        if (cfField && cfField.value) fd.append("cf-turnstile-response", cfField.value);
        var stampField = form.querySelector('[name="bn_ts"]');
        if (stampField && stampField.value) fd.append("bn_ts", stampField.value);
        try {
          fd.append("source", location.pathname.slice(0, 300));
          var usp = new URLSearchParams(location.search);
          var s = usp.get("utm_source"); if (s) fd.append("utm_source", s.slice(0, 100));
          var m = usp.get("utm_medium"); if (m) fd.append("utm_medium", m.slice(0, 100));
          var c = usp.get("utm_campaign"); if (c) fd.append("utm_campaign", c.slice(0, 100));
        } catch (err) {}
        fetch("/subscribe", { method: "POST", body: fd })
          .then(function (r) { return r.json().catch(function () { return { ok: r.ok }; }); })
          .then(function (d) {
            if (d && d.ok) {
              form.reset();
        msg.textContent = "Check your inbox to confirm your subscription.";
            } else { msg.textContent = (d && d.error) || "Something went wrong."; }
          })
          .catch(function () { msg.textContent = "Something went wrong."; });
      });
      var pushButton = document.querySelector("[data-push-enable]");
      var pushDisable = document.querySelector("[data-push-disable]");
      var pushMsg = document.querySelector("[data-push-msg]");
      var pushOwnerEnabled = document.querySelector("[data-push-box]").getAttribute("data-push-owner-enabled") === "1";
      function keyBytes(value) { var padding = "=".repeat((4 - value.length % 4) % 4); var raw = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/")); var out = new Uint8Array(raw.length); for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i); return out; }
      if (pushButton && pushDisable && pushMsg && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window) {
        pushButton.hidden = !pushOwnerEnabled;
        navigator.serviceWorker.register("/sw.js").then(function () { return navigator.serviceWorker.ready; }).then(function (registration) {
          return registration.pushManager.getSubscription().then(function (subscription) {
            if (subscription) { pushButton.hidden = true; pushDisable.hidden = false; }
            pushButton.addEventListener("click", function () {
              if (Notification.permission === "denied") { pushMsg.textContent = "Notifications are blocked in your browser."; return; }
              Notification.requestPermission().then(function (permission) {
                if (permission !== "granted") { pushMsg.textContent = "Notifications were not enabled."; return; }
                return fetch("/push/public-key").then(function (r) { if (!r.ok) throw new Error(); return r.json(); }).then(function (data) {
                  return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(data.publicKey) });
                }).then(function (newSubscription) {
                  return fetch("/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(newSubscription) });
                }).then(function (r) { if (!r.ok) throw new Error(); pushButton.hidden = true; pushDisable.hidden = false; pushMsg.textContent = "You’ll be notified about new posts."; });
              }).catch(function () { pushMsg.textContent = "Unable to enable notifications right now."; });
            });
            pushDisable.addEventListener("click", function () {
              registration.pushManager.getSubscription().then(function (current) {
                if (!current) return;
                return fetch("/push/subscribe", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify(current) }).then(function () { return current.unsubscribe(); });
              }).then(function () { pushDisable.hidden = true; pushButton.hidden = false; pushMsg.textContent = "Browser notifications turned off."; }).catch(function () { pushMsg.textContent = "Unable to turn off notifications right now."; });
            });
          });
        }).catch(function () { pushButton.hidden = true; });
      }
    })();
  </script>`;
}

// A minimal standalone page (subscribe/unsubscribe confirmations), styled like
// the blog. Exported for use by the Worker routes.
export function renderSimplePage(
  tenant: Tenant,
  pageTitle: string,
  innerHtml: string
): string {
  return shell({
    tenant,
    pageTitle,
    description: pageTitle,
    canonical: "",
    body: `<article><h1>${esc(pageTitle)}</h1><div class="prose">${innerHtml}</div>
      <a class="backlink" href="/">&larr; Back to ${esc(tenant.title)}</a></article>`,
  });
}

export const STYLES = /* css */ `
  :root {
    --bg: #ffffff;
    --ink: #242424;
    --soft: #4a4a48;
    --muted: #6b6b6b;
    --rule: #e8e8e6;
    --accent: #1a8917;               /* Medium-ish green, used sparingly */
    --measure: 53rem;                /* ~800px of text after padding, matching spiked */
    --serif: Charter, "Iowan Old Style", "Palatino Linotype", Georgia, Cambria, "Times New Roman", serif;
    --sans: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #121212;
      --ink: #e8e8e6;
      --soft: #c9c9c6;
      --muted: #a0a0a0;
      --rule: #2a2a2a;
      --accent: #6fd06b;
    }
  }
  html[data-theme="light"] {
    --bg: #ffffff; --ink: #242424; --soft: #4a4a48; --muted: #6b6b6b; --rule: #e8e8e6;
  }
  html[data-theme="dark"] {
    --bg: #121212; --ink: #e8e8e6; --soft: #c9c9c6; --muted: #a0a0a0; --rule: #2a2a2a;
  }

  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; scrollbar-gutter: stable; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--ink);
    font-family: var(--serif);
    font-size: 1.3rem;
    line-height: 1.58;
    text-rendering: optimizeLegibility;
    -webkit-font-smoothing: antialiased;
  }

  .wrap { max-width: var(--measure); margin: 0 auto; padding: 0 1.4rem 1.5rem; }
  .homepage-wrap {
    max-width: 82.5rem;
    padding-left: 1.5rem;
    padding-right: 1.5rem;
    font-family: var(--sans);
    font-size: 1rem;
    line-height: 1.6;
  }
  .site-controls { display:flex; align-items:center; justify-content:flex-end; gap:.55rem; padding-top:.8rem; position:relative; z-index:4; pointer-events:none; }
  .theme-toggle { width: 2.35rem; height: 2.35rem; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--rule); border-radius: 999px; background: color-mix(in srgb, var(--bg) 90%, transparent); color: var(--muted); cursor: pointer; font: inherit; line-height: 1; box-shadow: 0 2px 8px rgb(0 0 0 / .08); }
  .theme-toggle:hover, .theme-toggle:focus-visible { color: var(--accent); border-color: var(--accent); }
  .rss-global { display:inline-flex; }
  .rss-global a { display:inline-flex; align-items:center; justify-content:center; width:2.35rem; height:2.35rem; border:1px solid var(--rule); border-radius:999px; color:var(--muted); background:color-mix(in srgb,var(--bg) 90%,transparent); text-decoration:none; }
  .rss-global svg { width:1.15rem; height:1.15rem; fill:currentColor; }
  .rss-global a:hover, .rss-global a:focus-visible { color:var(--accent); border-color:var(--accent); }
  .theme-toggle .moon { display: none; }
  html[data-theme="dark"] .theme-toggle .sun { display: none; }
  html[data-theme="dark"] .theme-toggle .moon { display: inline; }
  .site-controls .subscribe-link { display:inline-flex; align-items:center; justify-content:center; width:2.35rem; height:2.35rem; border:1px solid var(--rule); border-radius:999px; color:var(--muted); background:color-mix(in srgb,var(--bg) 90%,transparent); text-decoration:none; }
  .site-controls .subscribe-link svg { width:1.15rem; height:1.15rem; fill:none; stroke:currentColor; stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }
  .site-controls .subscribe-link:hover, .site-controls .subscribe-link:focus-visible { color:var(--accent); border-color:var(--accent); }
  .homepage-wrap .blog-nav .subscribe-link { display:none; }
  @media (max-width: 640px) { .homepage-wrap .blog-nav .subscribe-link { display:inline-flex; } }
  .homepage-wrap .site-controls { margin-bottom:-3.15rem; position:relative; z-index:4; }
  .homepage-wrap .blog-nav { padding-right:9.5rem; }
  .homepage-wrap .blog-featured-section { padding-top: 1rem; padding-bottom: 2rem; }
  .homepage-wrap .blog-more-section { padding-bottom: 2rem; }
  .homepage-wrap .blog-topics-bottom { padding: 1.25rem 0 0; }
  .homepage-wrap .blog-topics + .blog-section { padding-top: 1rem; }
  @media (max-width:640px) { .homepage-wrap .blog-nav { padding-right:8.5rem; } }
  .to-top { position: fixed; right: max(1rem, calc((100vw - var(--measure) - 2.8rem) / 2)); bottom: 1.2rem; z-index: 30; width: 2.5rem; height: 2.5rem; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--accent); border-radius: 999px; background: var(--accent); color: var(--accent-ink); cursor: pointer; font: inherit; font-size: 1.3rem; font-weight: 700; line-height: 1; box-shadow: 0 4px 14px rgb(0 0 0 / .24); opacity: 0; pointer-events: none; transform: translateY(.5rem); transition: opacity .2s ease, transform .2s ease, filter .2s ease; }
  .to-top.visible { opacity: 1; pointer-events: auto; transform: translateY(0); }
  .to-top:hover, .to-top:focus-visible { filter: brightness(1.1); }
  @media (max-width: 640px) { .to-top { right: .65rem; bottom: .8rem; } }

  /* Slim publication header, like a Medium publication bar. */
  .masthead {
    text-align: center;
    padding: 2.4rem 0 2rem;
    margin-bottom: 3rem;
    border-bottom: 1px solid var(--rule);
  }
  .masthead a { color: inherit; text-decoration: none; }
  .site-title {
    font-family: var(--sans);
    font-size: 1.5rem;
    font-weight: 700;
    letter-spacing: -0.01em;
    margin: 0;
  }
  .site-desc {
    font-family: var(--sans);
    font-size: 0.98rem;
    color: var(--muted);
    margin: 0.5rem 0 0;
  }

  /* Home feed — title, excerpt, meta per item. */
  .feed { list-style: none; margin: 0; padding: 0; }
  .feed li { padding: 0 0 2.4rem; margin-bottom: 2.4rem; border-bottom: 1px solid var(--rule); }
  .feed li:last-child { border-bottom: none; }
  .feed a { color: inherit; text-decoration: none; display: block; }
  .feed-title {
    font-family: var(--sans);
    font-size: 1.7rem;
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1.2;
    margin: 0 0 0.5rem;
  }
  .feed a:hover .feed-title { color: var(--accent); }
  .feed a.has-thumb { display: grid; grid-template-columns: minmax(0, 1fr) 12rem; gap: 1.5rem; align-items: center; }
  .feed-thumb { display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 4px; }
  .feed-excerpt { color: var(--soft); margin: 0 0 0.7rem; font-size: 1.12rem; line-height: 1.5; }
  .feed-meta { font-family: var(--sans); font-size: 0.86rem; color: var(--muted); }

  /* Blog homepage — compact identity header, featured post, and card grids. */
  .blog-nav { display:flex; align-items:center; justify-content:space-between; gap:1.25rem; padding:1.1rem 0; border-bottom:1px solid var(--rule); position:relative; z-index:1; }
  .blog-header-id, a.blog-header-id { display:flex; align-items:center; gap:.8rem; min-width:0; color:inherit; text-decoration:none; position:relative; z-index:1; }
  .blog-header-id > a, a.blog-header-id { display:flex; align-items:center; gap:.8rem; min-width:0; color:inherit; text-decoration:none; position:relative; z-index:1; }
  .site-controls a, .site-controls button { pointer-events:auto; }
  .site-controls-more { display:none; width:2.35rem; height:2.35rem; align-items:center; justify-content:center; border:1px solid var(--rule); border-radius:999px; background:color-mix(in srgb,var(--bg) 90%,transparent); color:var(--muted); cursor:pointer; font:inherit; font-size:1.15rem; line-height:1; box-shadow:0 2px 8px rgb(0 0 0 / .08); }
  .site-controls-more:hover, .site-controls-more:focus-visible { color:var(--accent); border-color:var(--accent); }
  .site-controls-panel { display:contents; }
  .site-controls-panel[hidden] { display:contents !important; }
  .site-controls-more-wrap { display:contents; }
  .blog-avatar { width:3.1rem; height:3.1rem; border-radius:50%; background:var(--accent); color:#fff; display:flex; align-items:center; justify-content:center; font-family:var(--sans); font-weight:700; font-size:1.2rem; flex:0 0 auto; object-fit:cover; overflow:hidden; }
  img.blog-avatar { display:block; }
  .blog-header-text { min-width:0; }
  .blog-nav .site-title { margin:0; font-family:var(--sans); font-size:1.08rem; font-weight:700; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .blog-tagline { color:var(--muted); font-size:.86rem; font-style:italic; margin:.05rem 0 0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .blog-nav .subscribe-link { flex:0 0 auto; font-family:var(--sans); font-size:.84rem; border:1px solid var(--rule); border-radius:999px; padding:.45rem 1rem; color:var(--muted); text-decoration:none; }
  .blog-nav .subscribe-link:hover { color:var(--accent); border-color:var(--accent); }
  .blog-nav-links { display:flex; align-items:center; gap:.9rem; flex-wrap:nowrap; overflow-x:auto; overflow-y:hidden; -webkit-overflow-scrolling:touch; scrollbar-width:none; white-space:nowrap; padding:.7rem 0 .85rem; border-top:1px solid var(--rule); border-bottom:1px solid var(--rule); }
  .blog-nav-links::-webkit-scrollbar { display:none; }
  .blog-nav-links a { display:inline-flex; align-items:center; flex-shrink:0; min-height:2rem; padding:.25rem .15rem; color:var(--muted); font-family:var(--sans); font-size:.84rem; text-decoration:none; white-space:nowrap; }
  .blog-nav-links a:hover, .blog-nav-links a:focus-visible, .blog-nav-links a[aria-current="page"] { color:var(--accent); text-decoration:underline; text-underline-offset:3px; }
  .blog-nav-actions { display:flex; align-items:center; gap:.55rem; flex:0 0 auto; }
  .blog-nav .rss-link { font-family:var(--sans); font-size:.84rem; border:1px solid var(--accent); border-radius:999px; padding:.45rem 1rem; color:var(--accent); text-decoration:none; font-weight:600; }
  .blog-nav .rss-link:hover { color:var(--accent-ink); background:var(--accent); }
  .blog-topics { display:flex; flex-wrap:wrap; gap:.45rem; padding-top:.5rem; }
  .blog-topics span { color:var(--accent); font-family:var(--sans); font-size:.8rem; font-weight:600; }
  .homepage-wrap a { color:inherit; }
  .blog-section { padding:3.5rem 0; }
  .tag-page { padding-top: 3rem; }
  .breadcrumbs { font-family:var(--sans); font-size:.84rem; color:var(--muted); margin:.5rem 0 0; display:flex; align-items:center; gap:.4rem; flex-wrap:wrap; }
  .breadcrumbs a { color:var(--muted); text-decoration:none; }
  .breadcrumbs a:hover { color:var(--accent); text-decoration:underline; }
  @media (max-width:640px) {
    .breadcrumbs { font-size:.75rem; flex-wrap:nowrap; }
    .breadcrumbs [aria-current="page"] { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
  }
  .related-posts { margin:3rem 0 1rem; padding-top:2rem; border-top:1px solid var(--rule); font-family:var(--sans); font-size:1rem; line-height:1.6; }
  .related-posts h2 { font-family:var(--sans); font-size:1.25rem; font-weight:700; margin:0 0 1rem; }
  .related-posts .blog-excerpt { font-family:var(--sans); font-size:1rem; }

  .tag-page-title { margin: 0 0 2rem; font-family: var(--sans); font-size: clamp(2rem, 4vw, 3rem); line-height: 1.1; letter-spacing: -.03em; }
  .blog-kicker { display:block; font-family:var(--sans); font-size:.76rem; font-weight:700; letter-spacing:.1em; text-transform:uppercase; color:var(--accent); margin-bottom:1.2rem; }
  .blog-featured-head { display:flex; align-items:center; justify-content:space-between; gap:1rem; margin-bottom:1.2rem; }
  .blog-featured-head .blog-kicker { margin-bottom:0; }
  .blog-featured-subscribe { flex:0 0 auto; font-family:var(--sans); font-size:.84rem; border:1px solid var(--rule); border-radius:999px; padding:.45rem 1rem; color:var(--muted); text-decoration:none; line-height:1; }
  .blog-featured-subscribe:hover, .blog-featured-subscribe:focus-visible { color:var(--accent); border-color:var(--accent); }
  .blog-featured { display:grid; grid-template-columns:minmax(0,1.15fr) minmax(0,1fr); gap:2.75rem; align-items:center; }
  .blog-art { display:block; aspect-ratio:16 / 9; border-radius:9px; background:linear-gradient(135deg,var(--accent),color-mix(in srgb,var(--accent) 35%,var(--ink))); overflow:hidden; }
  .blog-art img { width:100%; height:100%; object-fit:cover; }
  .blog-featured h2 { font-family:var(--sans); font-size:clamp(1.65rem,3vw,2.4rem); line-height:1.15; margin:0 0 .8rem; }
  .blog-featured h2 a, .blog-card h3 a, .blog-popular-card h3 a { color:var(--ink); text-decoration:none; }
  .blog-featured h2 a:visited, .blog-card h3 a:visited, .blog-popular-card h3 a:visited { color:var(--ink); }
  .blog-featured h2 a:hover, .blog-card h3 a:hover, .blog-popular-card h3 a:hover,
  .blog-featured h2 a:focus-visible, .blog-card h3 a:focus-visible, .blog-popular-card h3 a:focus-visible { color:var(--accent); }
  .blog-excerpt { color:var(--soft); line-height:1.55; margin:0 0 .8rem; }
  .blog-meta { font-family:var(--sans); font-size:.82rem; color:var(--muted); }
  .blog-grid-head { display:flex; align-items:baseline; justify-content:space-between; gap:1rem; margin-bottom:1.5rem; }
  .blog-grid-head h2 { font-family:var(--sans); font-size:1.35rem; margin:0; }
  .blog-see-all { font-family:var(--sans); font-size:.95rem; font-weight:600; color:var(--accent); }
  .blog-cards, .blog-popular-cards { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:2.4rem 2.2rem; }
  .blog-card, .blog-popular-card { min-width:0; }
  .blog-card .blog-art, .blog-popular-card .blog-art { margin-bottom:.9rem; }
  .blog-card h3, .blog-popular-card h3 { font-family:var(--sans); font-size:1.08rem; line-height:1.25; margin:0 0 .45rem; }
  .blog-pagination { display:flex; justify-content:center; gap:.65rem; margin:2rem 0 .5rem; }
  .blog-pagination a { display:inline-flex; align-items:center; justify-content:center; min-width:5.5rem; padding:.55rem .9rem; border:1px solid var(--rule); border-radius:999px; color:var(--ink); text-decoration:none; font-size:.9rem; }
  .blog-pagination a:hover, .blog-pagination a:focus-visible { color:var(--accent); border-color:var(--accent); }
  .blog-popular-section { background:color-mix(in srgb,var(--ink) 3%,transparent); padding:2rem 1.4rem; }
  .blog-subscribe-wrap { padding:2rem 0; }
  @media (max-width: 860px) { .blog-featured { grid-template-columns:1fr; gap:1.5rem; } }
  @media (max-width: 640px) {
    .blog-cards, .blog-popular-cards { grid-template-columns:1fr; }
    .blog-nav { gap:.65rem; }
    .blog-tagline { display:none; }
    .blog-nav .subscribe-link, .blog-nav .rss-link { padding:.4rem .8rem; }
    .blog-subscribe-wrap { padding:1.5rem 0; }
  }

  /* A single post. */
  article h1 {
    font-family: var(--sans);
    font-size: 2.7rem;
    font-weight: 800;
    line-height: 1.13;
    letter-spacing: -0.03em;
    margin: 0 0 1.4rem;
    overflow-wrap: break-word; word-break: break-word;
  }
  .owner-edit {
    width: 2.35rem; height: 2.35rem; display: inline-flex; align-items: center; justify-content: center;
    border: 1px solid var(--rule); border-radius: 999px;
    background: color-mix(in srgb, var(--bg) 90%, transparent); color: var(--muted);
    font-family: var(--sans); font-size: 0.82rem; font-weight: 600;
    color: var(--muted); text-decoration: none;
    box-shadow: 0 2px 8px rgb(0 0 0 / .08);
  }
  .owner-edit svg { width: 1.05rem; height: 1.05rem; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .site-controls .owner-edit[data-blog-edit] svg { display: none; }
  .site-controls .owner-edit[data-blog-edit]::before { content: "🔧"; font-size: 1rem; line-height: 1; filter: grayscale(1); }
  .owner-edit:hover, .owner-edit:focus-visible { color: var(--accent); border-color: var(--accent); }
  .owner-edit[hidden] { display: none; }
  .blog-owner-actions, .post-owner-actions { display: none; }
  .post-home { width: 2.35rem; height: 2.35rem; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--rule); border-radius: 999px; background: color-mix(in srgb, var(--bg) 90%, transparent); color: var(--muted); text-decoration: none; box-shadow: 0 2px 8px rgb(0 0 0 / .08); }
  .site-controls .post-home { margin-right: auto; }
  .post-home svg { width: 1.1rem; height: 1.1rem; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .post-home:hover, .post-home:focus-visible { color: var(--accent); border-color: var(--accent); }
  .sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
  .byline { display: flex; align-items: center; gap: 0.75rem; margin: 0 0 2.6rem; }
  .post-page { padding-top: 1.5rem; }
  .draft-band {
    display: flex; align-items: center; justify-content: center; gap: .4rem .9rem; flex-wrap: wrap;
    background: #b45309; color: #fff;
    font-family: var(--sans); font-size: .88rem; font-weight: 600; text-align: center;
    padding: .65rem 1rem;
  }
  .draft-band a { color: #fff; text-decoration: underline; text-underline-offset: 2px; }
  .draft-band a:hover { text-decoration-thickness: 2px; }
  .comments { margin: 3rem 0 0; padding-top: 1.5rem; border-top: 1px solid var(--rule); font-family: var(--sans); }
  .comments h2 { font-size: 1.25rem; margin: 0 0 1.25rem; }
  .comments .presence { color: var(--muted); font-size: .85rem; margin: -.9rem 0 1rem; }
  .comments .presence[hidden] { display: none; }
  .comment-list { display: flex; flex-direction: column; }
  .sort-tabs { display: flex; gap: 0; margin: 1.2rem 0 .5em; color: var(--muted); border-bottom: 2px solid var(--rule); line-height: 2em; font-size: 1em; }
  .sort-tabs button { background: none; border: none; padding: 0 1em; font: inherit; color: inherit; cursor: pointer; position: relative; }
  .sort-tabs button.active, .sort-tabs button:hover { color: var(--ink); }
  .sort-tabs button.active:after { content: " "; display: block; position: absolute; right: 0; left: 0; bottom: -2px; height: 2px; background: var(--ink); }
  .sort-tabs [data-settings-cog] { margin-left: auto; padding: 0 0 0 1em; color: var(--accent); display: inline-flex; align-items: center; }
  .sort-tabs [data-settings-cog]:hover { color: var(--accent); filter: brightness(.8); }
  .sort-tabs [data-settings-cog] svg { width: 1.3em; height: 1.3em; fill: currentColor; }
  .settings-body { padding: 1.4rem 1.5rem 1.5rem; }
  .settings-body h3 { margin: 0 0 1rem; padding-right: 2rem; font-size: 1.05rem; }
  .settings-preview { display: flex; align-items: center; gap: .8rem; margin-bottom: 1rem; font-size: .9rem; color: var(--muted); }
  .settings-preview .comment-avatar { width: 3rem; height: 3rem; max-width: 3rem; max-height: 3rem; font-size: 1.2rem; }
  .settings-body label { display: block; margin: 0 0 .9rem; font-size: .88rem; font-weight: 600; }
  .settings-body input[type="text"], .settings-body input[type="url"] { display: block; width: 100%; box-sizing: border-box; margin-top: .3rem; padding: .55rem .65rem; border: 1px solid var(--rule); border-radius: 6px; background: var(--bg); color: var(--ink); font: inherit; font-weight: 400; }
  .settings-actions { display: flex; gap: .6rem; justify-content: flex-end; margin-top: 1rem; }
  .settings-body .subscribe-row { display: flex; gap: .5rem; align-items: center; font-size: .88rem; font-weight: 400; margin: 0 0 .9rem; cursor: pointer; }
  .settings-body .subscribe-row input { accent-color: var(--accent); width: 1rem; height: 1rem; }
  .settings-actions button { border-radius: 6px; padding: .55rem 1.1rem; font: inherit; font-size: .95rem; font-weight: 600; cursor: pointer; }
  .settings-actions [data-settings-save] { background: var(--accent); border: 1px solid var(--accent); color: #fff; }
  .settings-actions [data-settings-cancel] { background: none; border: 1px solid var(--rule); color: var(--ink); }
  .settings-note { margin: .8rem 0 0; font-size: .85rem; color: var(--muted); }
  .settings-row { margin: 0 0 .9rem; font-size: .88rem; font-weight: 600; }
  .settings-label { display: block; margin-bottom: .35rem; }
  .settings-photo-row { display: flex; align-items: center; gap: .8rem; font-weight: 400; }
  .settings-photo-row .comment-avatar { width: 3rem; height: 3rem; max-width: 3rem; max-height: 3rem; font-size: 1.2rem; }
  .settings-photo-row button { border: 1px solid var(--rule); background: none; color: var(--ink); border-radius: 6px; padding: .45rem .9rem; font: inherit; font-size: .9rem; font-weight: 600; cursor: pointer; }
  .settings-hint { margin: .35rem 0 0; font-size: .85rem; font-weight: 400; color: var(--muted); }
  .comment { position: relative; border: none; border-radius: 0; padding: .5em .5em .5em calc(50px + 1rem + .5em); background: none; display: block; }
  .comment-list > .comment { border-top: 1px solid var(--rule); }
  .comment-list > .comment:first-child { border-top: none; }
  .comment.d1 { margin-left: 0; margin-right: -.5em; padding-left: .5em; }
  .comment.d1 .comment-head > :last-child { margin-right: 0; }
  .comment.d1 > summary { display: flex; align-items: center; gap: .6rem; }
  .comment.d1 time { float: none; margin-left: auto; }
  .comment.d1 .comment-avatar { position: static; width: 2rem; height: 2rem; font-size: .85rem; }
  .comment > .comment-avatar, .comment > .comment-profile { position: absolute; left: .5em; top: .5em; margin: 0; }
  .comment.removed { padding-left: .5em; }
  .comment-avatar { width: 3.6rem; height: 3.6rem; max-width: 50px; max-height: 50px; border-radius: 50%; color: #fff; display: inline-flex; align-items: center; justify-content: center; font-size: 1.5rem; font-weight: 700; flex: 0 0 auto; }
  img.comment-avatar { object-fit: cover; }
  .comment.d1 .comment-avatar { width: 2.4rem; height: 2.4rem; font-size: 1rem; }
  .comment summary { cursor: pointer; list-style: none; display: block; line-height: 1.4em; overflow: hidden; }
  .comment summary::-webkit-details-marker { display: none; }
  .comment summary::marker { content: ""; }
  .comment-head { display: inline; line-height: 1.4em; overflow-wrap: break-word; }
  .comment-head > * { margin-right: .5rem; }
  .comment-author { font-weight: 700; }
  .comment-profile { color: inherit; text-decoration: none; }
  .comment-profile:hover .comment-author { text-decoration: underline; }
  .comment-in-reply { color: var(--muted); font-size: .8em; font-weight: 400; }
  .comment time { float: right; line-height: 1.4em; margin-left: .5em; font-size: .8em; color: var(--muted); }
  .comment-body { margin: .25rem 0; font-size: 1.06rem; line-height: 1.45em; overflow: hidden; overflow-wrap: break-word; }
  .comment-actions { margin-top: .25rem; overflow: hidden; }
  .comment .reply-btn { background: none; border: none; padding: 0; color: var(--muted); font: inherit; font-size: .78em; font-weight: 700; cursor: pointer; margin-left: 1em; margin-right: 1em; line-height: 1.5em; }
  .comment .reply-btn:first-child { margin-left: 0; }
  .comment .reply-btn:hover { color: var(--ink); }
  .comment .vote-btn { background: none; border: none; padding: 0; color: var(--muted); font: inherit; font-size: .78em; font-weight: 700; cursor: pointer; margin-left: 1em; line-height: 1.5em; }
  .comment .vote-btn:hover { color: var(--ink); }
  .comment .vote-like[aria-pressed="true"] { color: #16a34a; }
  .comment .vote-dislike[aria-pressed="true"] { color: #dc2626; }
  .comment .more-btn { background: none; border: none; padding: 0; color: var(--muted); font: inherit; font-size: .78em; font-weight: 700; cursor: pointer; line-height: 1.5em; }
  .comment-body .more-btn { display: inline; margin-left: .4em; }
  .comment .more-btn:hover { color: var(--ink); }
  .comment-children { margin-top: 1rem; }
  .comment[hidden] { display: none; }
  .comment.pending { opacity: .55; }
  .comment.fresh .comment-body { font-weight: 600; }
  .toggle-replies { background: none; border: none; padding: 0; margin: .5rem 0 0; color: var(--muted); font: inherit; font-size: .9em; font-weight: 700; cursor: pointer; line-height: 1.5em; }
  .toggle-replies:hover { color: var(--ink); }
  .comment-form.slim { padding: 0; display: flex; flex-direction: column; }
  .comment-form.slim button[type="submit"] { align-self: flex-end; }
  .comment-entry { overflow: hidden; }
  .comment-entry-avatar { float: left; width: 3.6rem; height: 3.6rem; max-width: 50px; max-height: 50px; border-radius: 50%; background: var(--rule); color: #fff; display: inline-flex; align-items: center; justify-content: center; }
  .comment-entry-avatar svg { width: 62%; height: 62%; fill: currentColor; }
  .comment-bubble { overflow: hidden; padding-left: 15px; position: relative; }
  .comment-bubble:before { content: " "; position: absolute; border: 5px solid var(--rule); left: 5px; top: 0; width: 10px; height: 10px; box-sizing: border-box; border-bottom-color: rgba(0, 0, 0, 0); border-left-color: rgba(0, 0, 0, 0); }
  .comment-bubble:after { content: " "; position: absolute; border: 7px solid var(--bg); left: 7px; top: 1px; width: 10px; height: 10px; box-sizing: border-box; border-bottom-color: rgba(0, 0, 0, 0); border-left-color: rgba(0, 0, 0, 0); }
  .comment-dialog { position: fixed; inset: 0; margin: auto; width: min(36rem, calc(100vw - 2rem)); max-height: calc(100vh - 3rem); overflow: auto; border: 1px solid var(--rule); border-radius: 10px; padding: 0; background: var(--bg); color: var(--ink); }
  .comment-dialog::backdrop { background: rgba(0, 0, 0, .45); }
  .comment-dialog .comment-form { margin: 0; border: none; padding: 1.4rem 1.5rem 1.5rem; }
  .comment-form.slim .id-fields { display: none; }
  .dialog-close { position: absolute; top: .5rem; right: .7rem; background: none; border: none; font-size: 1.3rem; line-height: 1; color: var(--muted); cursor: pointer; }
  .dialog-close:hover { color: var(--ink); }
  .comment.removed { border-style: dashed; color: var(--muted); font-size: .88rem; }
  .comment-form { margin: 2rem 0 .75em; border: none; padding: 0; background: none; }
  .comment-form label { display: block; margin: 0 0 .9rem; font-size: .88rem; font-weight: 600; }
  .comment-form input[type="text"], .comment-form input[type="email"], .comment-form input[type="url"] {
    display: block; width: 100%; box-sizing: border-box; margin-top: .3rem; padding: .55rem .65rem;
    border: 1px solid var(--rule); border-radius: 6px; background: var(--bg); color: var(--ink);
    font: inherit; font-weight: 400;
  }
  .comment-bubble textarea {
    margin: 0; outline: 0; overflow-y: auto; overflow-x: hidden; cursor: text; resize: vertical;
    border: 1px solid var(--rule); border-radius: 0; background: var(--bg); color: var(--ink);
    font: inherit; font-size: 1em; line-height: 1.45em; padding: .25em .8em;
    display: block; width: 100%; min-height: 2.4rem; box-sizing: border-box; font-weight: 400;
  }
  .comment-form .help { display: block; margin-top: .3rem; font-size: .8rem; font-weight: 400; color: var(--muted); }
  .comment-form button[type="submit"] {
    background: var(--accent); border: 1px solid var(--accent); color: #fff; border-radius: 6px;
    padding: .62rem 1.2rem; font: inherit; font-size: 1rem; font-weight: 600; cursor: pointer;
    margin-top: .6rem;
  }
  .comment-form button[type="submit"]:hover { filter: brightness(1.05); }
  .comment-form .form-note { margin: .9rem 0 0; font-size: .88rem; }
  .comment-form .subscribe-row { display: flex; gap: .5rem; align-items: center; font-size: .88rem; font-weight: 400; margin: .6rem 0 0; cursor: pointer; }
  .comment-form .subscribe-row[hidden] { display: none; }
  .comment-form .subscribe-row input { accent-color: var(--accent); width: 1rem; height: 1rem; }
  @media (max-width: 560px) { .comment.d1 { margin-left: 0; } }
  .byline-identity { display: flex; align-items: center; gap: 0.75rem; min-width: 0; color: inherit; text-decoration: none; }
  .avatar {
    width: 2.6rem; height: 2.6rem; border-radius: 50%;
    background: var(--accent); color: #fff;
    display: flex; align-items: center; justify-content: center;
    font-family: var(--sans); font-weight: 700; font-size: 1.1rem;
    flex: 0 0 auto; object-fit: cover; overflow: hidden;
  }
  img.avatar { display: block; }
  .featured-image { display: block; width: 100%; height: auto; max-height: 34rem; object-fit: cover; border-radius: 5px; margin: 0 0 2.4rem; }
  .post-tags { display:flex; flex-wrap:wrap; gap:.45rem; margin:0 0 1rem; }
  .post-tags a { color:var(--accent); font-family:var(--sans); font-size:.82rem; text-decoration:none; }
  .post-tags a:hover { text-decoration:underline; }
  .post-featured-row { display: grid; grid-template-columns: minmax(0, 1fr) 2.5rem; gap: 1rem; align-items: center; margin: 0 0 1.1rem; }
  .post-featured-row > aside { order: 2; }
  .post-featured-row .featured-image { margin: 0; }
  .share-rail { display: flex; flex-direction: column; align-items: center; gap: .55rem; }
  .share-button { position: relative; width: 2.65rem; height: 2.65rem; display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--rule); border-radius: 50%; background: var(--bg); color: var(--muted); font-family: var(--sans); font-size: .86rem; font-weight: 700; line-height: 1; text-decoration: none; cursor: pointer; transition: color .15s ease, border-color .15s ease, background .15s ease, transform .15s ease; }
  .share-button svg { width: 1.3rem; height: 1.3rem; fill: currentColor; stroke: currentColor; }
  .share-button:hover, .share-button:focus-visible { color: var(--share-color, var(--accent)); border-color: var(--share-color, var(--accent)); background: color-mix(in srgb, var(--share-color, var(--accent)) 9%, var(--bg)); transform: translateY(-1px); }
  .share-button::after { content: attr(data-tooltip); position: absolute; left: 50%; bottom: calc(100% + .45rem); transform: translate(-50%, .2rem); padding: .3rem .45rem; border-radius: 4px; background: var(--ink); color: var(--bg); font: 500 .7rem/1 var(--sans); white-space: nowrap; opacity: 0; pointer-events: none; transition: opacity .15s ease, transform .15s ease; }
  .share-button:hover::after, .share-button:focus-visible::after { opacity: 1; transform: translate(-50%, 0); }
  .share-whatsapp { --share-color: #25d366; }
  .share-telegram { --share-color: #229ed9; }
  .share-email { --share-color: #6b7280; }
  .share-x { --share-color: #111111; }
  .share-facebook { --share-color: #1877f2; }
  .share-linkedin { --share-color: #0a66c2; }
  .share-reddit { --share-color: #ff4500; }
  .share-button.share-copy.is-copied { color: var(--accent); border-color: var(--accent); }
  .share-more { --share-color: var(--muted); display: none; }
  .share-more[aria-expanded="true"] { color: var(--accent); border-color: var(--accent); background: color-mix(in srgb, var(--accent) 9%, var(--bg)); }
  .share-more[aria-expanded="true"]::after, .share-more[aria-expanded="true"]:hover::after, .share-more[aria-expanded="true"]:focus-visible::after { opacity: 0 !important; transform: translate(-50%, .2rem) !important; }
  .share-more-wrap { display: contents; }
  .share-more-panel { display: contents; }
  .share-more-panel[hidden] { display: contents !important; }
  .share-rail, .post-featured-row > aside, .share-inline { min-width: 0; max-width: 100%; }
  @media (min-width: 641px) { .share-rail { flex-wrap: nowrap; } }
  .share-inline { display: none; }
  .byline-name { font-family: var(--sans); font-size: 1rem; color: var(--ink); font-weight: 500; }
  .byline-meta { font-family: var(--sans); font-size: 0.9rem; color: var(--muted); margin-top: 0.1rem; }
  .byline-meta-line { display: block; }
  .post-audio { display: block; width: 19rem; height: 2rem; margin-left: auto; flex: 0 1 19rem; }
  .post-audio-mobile { display: none; align-items: center; gap: .45rem; padding: .5rem .9rem; border: 1px solid var(--rule); border-radius: 999px; background: var(--bg); color: var(--muted); font-family: var(--sans); font-size: .9rem; font-weight: 600; line-height: 1; cursor: pointer; flex: 0 0 auto; margin-left: auto; }
  .post-audio-mobile:hover, .post-audio-mobile:focus-visible { color: var(--accent); border-color: var(--accent); }
  .post-audio-mobile svg { width: 1rem; height: 1rem; fill: currentColor; flex: 0 0 auto; }
  .post-audio-mobile [hidden] { display: none !important; }

  .prose { overflow-wrap: break-word; word-break: break-word; }
  .prose > *:first-child { margin-top: 0; }
  .page-content { max-width: 760px; margin: 0 auto; padding: .5rem 1.25rem 5rem; }
  .page-content-inner > h1 { font-size: clamp(2rem, 5vw, 3.2rem); line-height: 1.12; margin: 0 0 2.2rem; letter-spacing: -0.025em; }
  .page-prose { font-family: var(--serif); font-size: 1.12rem; line-height: 1.78; }
  .page-prose > *:first-child { margin-top: 0; }
  .prose p, .prose ul, .prose ol { margin: 1.5rem 0; }
  .prose ul, .prose ol { padding-left: 1.5rem; }
  .prose li { margin: 0.3rem 0; }
  .prose li > ul, .prose li > ol { margin: 0.4rem 0; }
  .prose h1, .prose h2, .prose h3, .prose h4, .prose h5, .prose h6 {
    font-family: var(--sans); font-weight: 700; scroll-margin-top: 1.5rem;
  }
  .prose h1 { font-size: 1.9rem; letter-spacing: -0.02em; line-height: 1.2; margin: 2.6rem 0 0.9rem; }
  .prose h2 { font-size: 1.5rem; letter-spacing: -0.015em; margin: 2.6rem 0 0.7rem; }
  .prose h3 { font-size: 1.25rem; margin: 2.2rem 0 0.5rem; }
  .prose h4 { font-size: 1.08rem; margin: 2rem 0 0.4rem; }
  .prose h5 { font-size: 0.95rem; margin: 1.8rem 0 0.4rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--soft); }
  .prose h6 { font-size: 0.85rem; margin: 1.7rem 0 0.4rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
  .prose a { color: inherit; text-decoration: underline; text-decoration-color: var(--muted); text-underline-offset: 3px; }
  .prose a:hover { text-decoration-color: var(--accent); color: var(--accent); }
  .prose img { max-width: 100%; height: auto; border-radius: 4px; margin: 1.5rem 0; }
  .prose blockquote {
    margin: 2rem 0;
    padding: 0.2rem 0 0.2rem 1.4rem;
    border-left: 3px solid var(--ink);
    font-style: italic;
    color: var(--soft);
    font-size: 1.28rem;
  }
  /* Nested quotes step down in size and lighten, so depth reads clearly. */
  .prose blockquote blockquote {
    margin: 1rem 0; font-size: 0.92em;
    border-left-color: var(--rule);
  }
  /* Opt-in giant-quote pull quotes via a leading "[!pull]" marker in Markdown.
     Pages render Markdown inside .page-prose rather than .prose, so both
     containers are covered. */
  .prose blockquote.pull-quote, .page-prose blockquote.pull-quote {
    position: relative;
    margin: 2.5rem 0;
    padding: 0.4rem 0 0.4rem 4.2rem;
    border-left: none;
    font-style: normal;
    font-size: 1.35rem;
    line-height: 1.45;
    color: var(--ink);
  }
  .prose blockquote.pull-quote::before, .page-prose blockquote.pull-quote::before {
    content: "\\201C";
    position: absolute;
    left: 0; top: -1.4rem;
    font-size: 4.5rem;
    line-height: 1;
    font-family: Georgia, "Times New Roman", serif;
    color: var(--accent);
  }
  .prose code {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 0.88em;
    background: color-mix(in srgb, var(--ink) 7%, transparent);
    padding: 0.12em 0.35em; border-radius: 4px;
  }
  .prose pre {
    background: color-mix(in srgb, var(--ink) 5%, transparent);
    padding: 1rem 1.2rem; border-radius: 8px; overflow-x: auto; font-size: 0.9rem;
    line-height: 1.6; border: 1px solid var(--rule);
  }
  .prose pre code { background: none; padding: 0; font-size: inherit; }

  /* Keyboard keys, e.g. <kbd>Ctrl</kbd> + <kbd>S</kbd>. */
  .prose kbd {
    font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
    font-size: 0.82em; line-height: 1;
    padding: 0.2em 0.5em; border-radius: 5px;
    background: color-mix(in srgb, var(--ink) 5%, transparent);
    border: 1px solid var(--rule);
    box-shadow: 0 1.5px 0 var(--rule);
    white-space: nowrap;
  }
  .prose del { color: var(--muted); }
  .prose mark { background: color-mix(in srgb, gold 55%, transparent); color: inherit; padding: 0 0.15em; border-radius: 2px; }
  .prose .tweet-card { border:1px solid var(--rule); border-radius:12px; padding:1rem 1.1rem; margin:1.6rem 0; background:var(--card); }
  .prose .tweet-card a { font-weight:600; text-decoration:none; color:var(--ink); word-break:break-all; }
  .prose .tweet-card a:hover { color:var(--accent); }
  .prose .tweet-card__head { font-size:0.88rem; color:var(--muted); margin-bottom:0.6rem; display:flex; align-items:center; gap:0.5rem; }
  .prose .tweet-card__head a { color:var(--ink); font-weight:600; }
  .prose .tweet-card__text { font-size:1rem; line-height:1.6; color:var(--ink); }
  .prose .tweet-card__text a { font-weight:500; color:var(--accent); text-decoration:underline; }
  .prose .tweet-embed { border:none; border-radius:12px; margin:1.6rem 0; background:transparent; min-height:220px; position:relative; overflow:hidden; }
  .prose .tweet-embed__skeleton { position:absolute; inset:0; display:flex; align-items:center; justify-content:center; gap:0.6rem; background:transparent; color:var(--muted); font-family:var(--sans); font-size:0.88rem; border:none; }
  .prose .tweet-embed__shimmer { width:22px; height:22px; border-radius:50%; border:2px solid var(--rule); border-top-color:var(--muted); animation:tweet-spin .8s linear infinite; }
  @keyframes tweet-spin { to { transform:rotate(360deg); } }
  .prose .tweet-embed__content { position:relative; padding:0; }
  .prose .tweet-embed__content blockquote.twitter-tweet { border:none; margin:0; padding:0; }
  .prose .tweet-embed.is-loaded .tweet-embed__skeleton { opacity:0; pointer-events:none; transition:opacity .3s ease; }
  .prose .tweet-embed iframe { width:100% !important; max-width:550px !important; margin:0 auto !important; display:block; }
  .prose .tweet-embed.is-loaded { min-height:0; }
  .prose .youtube-embed { margin:1.6rem 0; border-radius:12px; overflow:hidden; background:#000; }
  .prose .youtube-embed__inner { position:relative; padding-bottom:56.25%; height:0; }
  .prose .youtube-embed__inner iframe { position:absolute; inset:0; width:100%; height:100%; border:0; }
  .prose .bitchute-embed { margin:1.6rem 0; border-radius:12px; overflow:hidden; background:#000; }
  .prose .bitchute-embed__inner { position:relative; padding-bottom:56.25%; height:0; }
  .prose .bitchute-embed__inner iframe { position:absolute; inset:0; width:100%; height:100%; border:0; }
  .prose blockquote.twitter-tweet { border:1px solid var(--rule); border-left:1px solid var(--rule); border-radius:12px; padding:0.9rem 1.1rem; margin:1.6rem 0; background:var(--card); font-style:normal; font-size:1rem; color:var(--ink); }
  .prose blockquote.twitter-tweet a { font-weight:600; word-break:break-all; }

  /* GFM task lists: drop the bullet, line the checkbox up with the text. */
  .prose li:has(> input[type="checkbox"]) { list-style: none; margin-left: -1.4em; }
  .prose li > input[type="checkbox"] {
    appearance: none; -webkit-appearance: none;
    width: 1.05em; height: 1.05em; margin: 0 0.55em -0.16em 0;
    border: 1.5px solid var(--muted); border-radius: 4px;
    vertical-align: baseline; position: relative; flex: 0 0 auto;
  }
  .prose li > input[type="checkbox"]:checked {
    background: var(--accent); border-color: var(--accent);
  }
  .prose li > input[type="checkbox"]:checked::after {
    content: ""; position: absolute; left: 0.32em; top: 0.12em;
    width: 0.28em; height: 0.55em; border: solid #fff;
    border-width: 0 2px 2px 0; transform: rotate(45deg);
  }

  /* Section breaks — the Markdown marker picks the style (see renderMarkdown):
     ---  diamond rule   ***  asterism   ___  plain hairline. */
  .prose hr { border: none; margin: 3.2rem 0; height: 1px; overflow: visible; position: relative; background: none; }
  .prose hr.rule-dash {
    background: linear-gradient(to right, transparent, var(--rule) 25%, var(--rule) 75%, transparent);
  }
  .prose hr.rule-dash::after {
    content: ""; position: absolute; left: 50%; top: 50%;
    width: 6px; height: 6px; background: var(--bg);
    border: 1px solid var(--muted); border-radius: 1px;
    transform: translate(-50%, -50%) rotate(45deg);
  }
  .prose hr.rule-star { height: 0; margin: 2.8rem 0; }
  .prose hr.rule-star::after {
    content: ""; position: absolute; left: 50%; top: 0;
    width: 4px; height: 4px; border-radius: 50%; background: var(--muted);
    transform: translate(-50%, -50%);
    box-shadow: -8px 6px 0 var(--muted), 8px 6px 0 var(--muted);
  }
  .prose hr.rule-line { background: var(--rule); }

  .prose table { border-collapse: collapse; width: 100%; margin: 1.8rem 0; font-size: 0.98rem; display: block; overflow-x: auto; }
  .prose th, .prose td { border: 1px solid var(--rule); padding: 0.5rem 0.8rem; text-align: left; }
  .prose th[align="center"], .prose td[align="center"] { text-align: center; }
  .prose th[align="right"], .prose td[align="right"] { text-align: right; }
  .prose th { background: color-mix(in srgb, var(--ink) 4%, transparent); font-family: var(--sans); font-weight: 600; white-space: nowrap; }
  .prose tbody tr:nth-child(even) td { background: color-mix(in srgb, var(--ink) 2%, transparent); }

  /* Drop cap on the opening paragraph — a Medium signature. */
  .prose.lead-dropcap > p:first-of-type::first-letter {
    float: left;
    font-weight: 700;
    font-size: 2.8em;
    line-height: 0.8;
    padding: 0.08em 0.1em 0 0;
    color: var(--accent);
  }

  .backlink {
    display: inline-block; margin-top: 1.8rem;
    font-family: var(--sans); font-size: 0.95rem; color: var(--muted); text-decoration: none;
  }
  .backlink:hover { color: var(--accent); }

  footer.site-footer {
    max-width: var(--measure); margin: 0.8rem auto 0; padding: 1.1rem 1.4rem 1.4rem;
    border-top: 1px solid var(--rule); font-family: var(--sans); font-size: .85rem; color: var(--muted);
    display: grid; gap: .9rem;
  }
  footer.site-footer.homepage-footer { max-width: 82.5rem; }
  .site-footer-inner { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:1rem; }
  .site-footer-left { display:flex; align-items:center; gap:.8rem; flex-wrap:wrap; }
  .site-footer-publisher { color:var(--ink); font-weight:600; }
  .site-footer-links { display:flex; align-items:center; gap:.8rem; flex-wrap:wrap; }
  .site-footer-separator { color:var(--rule); }
  .site-footer-powered { justify-self:end; text-align:right; }
  .site-footer a { color:inherit; text-decoration:none; }
  .site-footer a:hover, .site-footer a:focus-visible { color:var(--accent); text-decoration:underline; }
  @media (max-width: 640px) { .site-footer-inner { display:flex; align-items:center; flex-direction:column; text-align:center; } .site-footer-left { justify-content:center; } .site-footer-powered { justify-self:auto; text-align:center; } .site-footer-links a, .site-footer-powered a { padding:.55rem .2rem; } footer.site-footer { margin:0.6rem auto 0; padding:0.9rem 1.4rem 1.1rem; } }

  a:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 2px; }

  /* Subscribe box (home + end of posts). */
  .subscribe {
    border: 1px solid var(--rule); border-radius: 10px;
    padding: 1.6rem 1.8rem; margin: 2rem 0 0.5rem;
    background: color-mix(in srgb, var(--ink) 2.5%, transparent);
  }
  .subscribe h3 { font-family: var(--sans); font-size: 1.3rem; font-weight: 700; letter-spacing: -0.01em; margin: 0 0 0.3rem; }
  .subscribe .sub-sub { font-family: var(--sans); font-size: 0.98rem; color: var(--muted); margin: 0 0 1rem; }
  .subscribe form { display: flex; gap: 0.5rem; flex-wrap: wrap; margin: 0; }
  .subscribe input {
    flex: 1 1 15rem; font-family: var(--sans); font-size: 1rem;
    padding: 0.62rem 0.75rem; border: 1px solid var(--rule); border-radius: 6px;
    background: var(--bg); color: var(--ink);
  }
  .subscribe button {
    font-family: var(--sans); font-size: 1rem; font-weight: 600;
    padding: 0.62rem 1.2rem; border: none; border-radius: 6px;
    background: var(--accent); color: #fff; cursor: pointer;
  }
  .subscribe button:hover { filter: brightness(1.05); }
  .subscribe .sub-msg { font-family: var(--sans); font-size: 0.92rem; color: var(--accent); margin-top: 0.7rem; min-height: 1.1rem; }
  .push-optin { display:flex; flex-wrap:wrap; gap:0.6rem 0.9rem; align-items:center; margin-top:0.9rem; }
  .push-optin button { font-family:var(--sans); font-size:0.9rem; padding:0.5rem 0.9rem; border:1px solid var(--rule); border-radius:999px; background:var(--bg); color:var(--muted); cursor:pointer; }
  .push-optin button:hover { border-color:var(--accent); color:var(--accent); }
  .push-optin .sub-msg { margin-top:0; align-self:center; line-height:1.3; }
  .push-optin .sub-sub { flex-basis:100%; width:100%; }
  .blog-subscribe-wrap .push-optin { display:flex; flex-wrap:wrap; gap:0.6rem 0.9rem; align-items:center; margin-top:0.9rem; }
  .blog-subscribe-wrap .push-optin button { font-family:var(--sans); font-size:0.9rem; padding:0.5rem 0.9rem; border:1px solid var(--rule); border-radius:999px; background:var(--bg); color:var(--muted); cursor:pointer; }
  .blog-subscribe-wrap .push-optin button:hover { border-color:var(--accent); color:var(--accent); }
  .blog-subscribe-wrap .push-optin .sub-msg { margin-top:0; align-self:center; line-height:1.3; }
  .blog-subscribe-wrap .push-optin .sub-sub { flex-basis:100%; width:100%; }
  @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
  @media (max-width: 640px) {
    body { font-size: 1.2rem; }
    .subscribe { padding:1.2rem; margin:1.5rem 0 0.5rem; text-align:center; }
    .subscribe form { justify-content:center; }
    .subscribe input { flex:1 1 100%; }
    .subscribe button { width:100%; max-width:22rem; margin:0 auto; }
    .push-optin { justify-content:center; }
    .blog-subscribe-wrap .subscribe { padding:1.2rem; margin:1.5rem 0 0.5rem; text-align:center; }
    .blog-subscribe-wrap .subscribe form { justify-content:center; }
    .blog-subscribe-wrap .subscribe input { flex:1 1 100%; }
    .blog-subscribe-wrap .subscribe button { width:100%; max-width:22rem; margin:0 auto; }
    .blog-subscribe-wrap .push-optin { justify-content:center; }
    .backlink { margin-top:1.2rem; }
    .blog-subscribe-wrap { padding:1.2rem 0; }
    article h1 { font-size: 2.1rem; }
    .feed-title { font-size: 1.45rem; }
    .feed a.has-thumb { grid-template-columns: minmax(0, 1fr) 7rem; gap: 1rem; }
    .byline { gap: 0.5rem; }
    .byline-identity { gap: 0.55rem; }
    .post-audio { display: none !important; }
    .post-audio-mobile { display: inline-flex; }
    .post-featured-row { grid-template-columns: minmax(0, 1fr); gap: .8rem; min-width: 0; }
    .post-featured-row > aside { order: 2; min-width: 0; max-width: 100%; }
    .post-featured-row .share-rail { flex-direction: row; justify-content: flex-start; order: 2; flex-wrap: wrap; max-width: 100%; min-width: 0; gap: .45rem; }
    .post-featured-row .featured-image { max-width: 100%; }
    .share-inline { display: block; margin: 0 0 1.4rem; min-width: 0; max-width: 100%; }
    .share-inline .share-rail { flex-direction: row; justify-content: flex-start; flex-wrap: wrap; max-width: 100%; min-width: 0; gap: .45rem; }
    .share-button { width: 2.3rem; height: 2.3rem; }
    .share-button svg { width: 1.15rem; height: 1.15rem; }
    .share-more { display: inline-flex; }
    .share-more-wrap { display: flex; flex-direction: row; align-items: center; flex-wrap: wrap; gap: .45rem; }
    .share-more-panel { display: flex; flex-direction: row; align-items: center; flex-wrap: wrap; gap: .45rem; }
    .share-more-panel[hidden] { display: none !important; }
    .site-controls-more { display:inline-flex; }
    .site-controls-more-wrap { display:flex; align-items:center; position:relative; }
    .site-controls-panel { display:flex; position:absolute; top:calc(100% + .5rem); right:0; z-index:12; min-width:10rem; padding:.45rem; background:var(--bg); border:1px solid var(--rule); border-radius:10px; box-shadow:0 12px 30px rgb(0 0 0 / .14); flex-direction:column; align-items:stretch; gap:.3rem; }
    .site-controls-panel[hidden] { display:none !important; }
    .site-controls-panel .rss-global, .site-controls-panel .rss-global a, .site-controls-panel .subscribe-link, .site-controls-panel .theme-toggle { width:100%; }
    .site-controls-panel .rss-global a, .site-controls-panel .subscribe-link, .site-controls-panel .theme-toggle { justify-content:flex-start; height:auto; padding:.55rem .7rem; border-radius:7px; border:none; background:transparent; box-shadow:none; font-size:.9rem; }
    .site-controls-panel .rss-global a:hover, .site-controls-panel .subscribe-link:hover, .site-controls-panel .theme-toggle:hover { background:color-mix(in srgb,var(--accent) 10%,transparent); color:var(--accent); }
    .homepage-wrap .blog-nav { padding-right:3.5rem; }
  }
`;

// The "blogspot" blog theme: an old-Blogspot-inspired look (narrow bordered
// column, Trebuchet-era type, classic blue links, dashed dividers, square
// corners). Pure overrides — every rule is scoped under the body attribute
// so the modern theme is untouched.
export const BLOGSPOT_STYLES = /* css */ `
  body[data-blog-theme="blogspot"] {
    --bg: #e9edf1;
    --panel: #ffffff;
    --ink: #333333;
    --soft: #444444;
    --muted: #777777;
    --rule: #ccd5dd;
    --accent: #2277bb;
    --sans: "Trebuchet MS", Verdana, Geneva, sans-serif;
    font-family: var(--sans);
    font-size: 1.02rem;
    line-height: 1.6;
  }
  html[data-theme="dark"] body[data-blog-theme="blogspot"] {
    --bg: #141b21;
    --panel: #1f282f;
    --ink: #d8e0e6;
    --soft: #bcc7d0;
    --muted: #8fa0ad;
    --rule: #33404a;
    --accent: #6ea8d8;
  }
  body[data-blog-theme="blogspot"] .wrap {
    max-width: 56rem;
    background: var(--panel);
    border-left: 1px solid var(--rule);
    border-right: 1px solid var(--rule);
    padding: 0 2rem 2rem;
  }
  body[data-blog-theme="blogspot"] .homepage-wrap { max-width: 62rem; font-size: .95rem; }
  body[data-blog-theme="blogspot"] .prose a, body[data-blog-theme="blogspot"] .page-prose a,
  body[data-blog-theme="blogspot"] .feed-excerpt a, body[data-blog-theme="blogspot"] .blog-excerpt a,
  body[data-blog-theme="blogspot"] .comment-body a, body[data-blog-theme="blogspot"] footer.site-footer a,
  body[data-blog-theme="blogspot"] .breadcrumbs a { color: var(--accent); }
  body[data-blog-theme="blogspot"] a:hover { text-decoration: underline; }
  body[data-blog-theme="blogspot"] .masthead {
    text-align: left;
    padding: 1.6rem 1.2rem;
    margin: 0 -2rem 2rem;
    border-bottom: 3px double var(--rule);
  }
  body[data-blog-theme="blogspot"] .masthead .site-title { font-size: 2rem; letter-spacing: 0; }
  body[data-blog-theme="blogspot"] .masthead .site-desc { font-style: italic; }
  body[data-blog-theme="blogspot"] article h1 { font-size: 1.9rem; font-weight: 700; letter-spacing: 0; }
  body[data-blog-theme="blogspot"] .feed li { border-bottom: 1px dashed var(--rule); padding-bottom: 1.8rem; margin-bottom: 1.8rem; }
  body[data-blog-theme="blogspot"] .feed-title { font-size: 1.4rem; letter-spacing: 0; }
  body[data-blog-theme="blogspot"] .feed-excerpt { font-size: 1rem; }
  body[data-blog-theme="blogspot"] .feed-meta, body[data-blog-theme="blogspot"] .byline-meta {
    text-transform: uppercase; font-size: .74rem; letter-spacing: .08em;
  }
  body[data-blog-theme="blogspot"] .byline { border-top: 1px dashed var(--rule); padding-top: 1rem; }
  body[data-blog-theme="blogspot"] .avatar { border-radius: 4px; }
  body[data-blog-theme="blogspot"] .blog-avatar { border-radius: 4px; }
  body[data-blog-theme="blogspot"] .post-tags span, body[data-blog-theme="blogspot"] .post-tags a { border-radius: 3px; }
  body[data-blog-theme="blogspot"] .theme-toggle, body[data-blog-theme="blogspot"] .to-top,
  body[data-blog-theme="blogspot"] .rss-global a, body[data-blog-theme="blogspot"] .site-controls .subscribe-link,
  body[data-blog-theme="blogspot"] .post-home, body[data-blog-theme="blogspot"] .owner-edit,
  body[data-blog-theme="blogspot"] .site-controls-more, body[data-blog-theme="blogspot"] .share-button {
    border-radius: 4px;
  }
  body[data-blog-theme="blogspot"] .blog-nav { padding: 1rem 0; }
  body[data-blog-theme="blogspot"] .blog-nav-links { border-top: 1px dashed var(--rule); border-bottom: 1px dashed var(--rule); }
  body[data-blog-theme="blogspot"] .blog-nav .subscribe-link, body[data-blog-theme="blogspot"] .blog-nav .rss-link,
  body[data-blog-theme="blogspot"] .blog-featured-subscribe, body[data-blog-theme="blogspot"] .blog-pagination a {
    border-radius: 4px;
  }
  body[data-blog-theme="blogspot"] .blog-featured h2 { font-size: clamp(1.5rem, 2.6vw, 2rem); }
  body[data-blog-theme="blogspot"] .blog-card h3, body[data-blog-theme="blogspot"] .blog-popular-card h3 { font-size: 1rem; }
  body[data-blog-theme="blogspot"] .blog-art { border-radius: 4px; border: 1px solid var(--rule); }
  body[data-blog-theme="blogspot"] .featured-image { border-radius: 4px; border: 1px solid var(--rule); }
  body[data-blog-theme="blogspot"] .subscribe {
    border-radius: 0; border-left: 4px solid var(--accent);
  }
  body[data-blog-theme="blogspot"] .subscribe button, body[data-blog-theme="blogspot"] .comment-form button[type="submit"],
  body[data-blog-theme="blogspot"] .settings-actions button, body[data-blog-theme="blogspot"] .settings-photo-row button {
    border-radius: 4px;
  }
  body[data-blog-theme="blogspot"] .subscribe input, body[data-blog-theme="blogspot"] .comment-form input[type="text"],
  body[data-blog-theme="blogspot"] .comment-form input[type="email"], body[data-blog-theme="blogspot"] .comment-form input[type="url"],
  body[data-blog-theme="blogspot"] .comment-bubble textarea, body[data-blog-theme="blogspot"] .settings-body input[type="text"],
  body[data-blog-theme="blogspot"] .settings-body input[type="url"] {
    border-radius: 0;
  }
  body[data-blog-theme="blogspot"] .comments { border-top: 3px double var(--rule); }
  body[data-blog-theme="blogspot"] footer.site-footer { border-top: 1px solid var(--rule); font-size: .85rem; }
  body[data-blog-theme="blogspot"] .post-audio-mobile { border-radius: 4px; }
  @media (max-width: 640px) {
    body[data-blog-theme="blogspot"] .wrap { padding: 0 1.1rem 1.5rem; }
    body[data-blog-theme="blogspot"] .masthead { margin: 0 -1.1rem 1.6rem; }
    body[data-blog-theme="blogspot"] article h1 { font-size: 1.6rem; }
  }
`;

function publicFooter(tenant: Tenant, wide: boolean): string {
  const publisher = tenant.footer_name?.trim() || tenant.title;
  return `<footer class="site-footer${wide ? " homepage-footer" : ""}">
  <div class="site-footer-inner"><div class="site-footer-left"><span class="site-footer-publisher">© ${new Date().getFullYear()} ${esc(publisher)}</span><span class="site-footer-separator" aria-hidden="true">·</span><nav class="site-footer-links" aria-label="Blog links"><a href="/rss.xml" target="_blank" rel="noopener noreferrer">RSS</a><span class="site-footer-separator" aria-hidden="true">·</span><a href="https://www.blognice.com/policies">Blognice policies</a></nav></div><span class="site-footer-powered">Powered by <a href="https://www.blognice.com" target="_blank" rel="noopener noreferrer">blognice</a></span></div>
</footer>`;
}

export type BlogHeadOpts = {
  tenant: Tenant;
  pageTitle: string;
  description: string;
  canonical: string;
  image?: string;
  imageAlt?: string;
  ogType?: "website" | "article";
  publishedAt?: number;
  modifiedAt?: number;
  tags?: string[];
  noindex?: boolean;
  prevUrl?: string;
  nextUrl?: string;
  jsonLd?: unknown;
  /** Blog CSS to emit between the theme script and the accent override. Landing pages pass "" (designs carry their own CSS). */
  styles?: string;
  /** Extra markup after customCssTag (blog: promo styles). Landing passes "". */
  afterCustomCss?: string;
  /** Set false when the surrounding template already emits charset/viewport (landing designs do). */
  documentMeta?: boolean;
};

// Shared <head> contents for blog pages AND landing pages (landing spec:
// head_html). Everything the blog head emits except the blog's own CSS
// (passed via `styles`) and promo styles (via `afterCustomCss`). Order is
// fixed: the design's <style> comes before this in landing templates, the
// accent override follows, and customCssTag is last so owner CSS wins.
export function blogHeadHtml(opts: BlogHeadOpts): string {
  const { tenant, pageTitle, description, canonical, image, imageAlt, ogType = "website", publishedAt, modifiedAt, tags, noindex, prevUrl, nextUrl, jsonLd, styles, afterCustomCss = "", documentMeta = true } = opts;
  const canonicalTag = canonical ? `<link rel="canonical" href="${esc(canonical)}">` : "";
  const imageTags = image
    ? `
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:alt" content="${esc(imageAlt || pageTitle)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${esc(image)}">`
    : `<meta name="twitter:card" content="summary">`;
  const tagMeta = tags?.length ? tags.slice(0, 7).map((t) => `<meta property="article:tag" content="${esc(t)}">`).join("") : "";
  const articleTags = ogType === "article"
    ? `
<meta property="article:published_time" content="${new Date((publishedAt || 0) * 1000).toISOString()}">
${modifiedAt ? `<meta property="article:modified_time" content="${new Date(modifiedAt * 1000).toISOString()}">` : ""}${tagMeta}`
    : "";
  const robotsMeta = noindex ? `<meta name="robots" content="noindex,follow">` : "";
  const prevLink = prevUrl ? `<link rel="prev" href="${esc(prevUrl)}">` : "";
  const nextLink = nextUrl ? `<link rel="next" href="${esc(nextUrl)}">` : "";
  const jsonLdTag = jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>` : "";
  return `${documentMeta ? `<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
` : ""}<title>${esc(pageTitle)}</title>
<meta name="description" content="${esc(description)}">
${googleVerificationMeta(String(tenant.google_site_verification || ""))}
${canonicalTag}
${robotsMeta}
${prevLink}
${nextLink}
<meta name="theme-color" content="${normalizeAccentColor(tenant.accent_color)}">
<meta property="og:locale" content="en_US">
<meta property="og:site_name" content="${esc(tenant.title)}">
<meta property="og:title" content="${esc(pageTitle)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="${ogType}">
${canonical ? `<meta property="og:url" content="${esc(canonical)}">` : ""}${imageTags}${articleTags}
<meta name="twitter:title" content="${esc(pageTitle)}">
<meta name="twitter:description" content="${esc(description)}">
${jsonLdTag}
<link rel="alternate" type="application/xml" title="Sitemap" href="/sitemap.xml">
<link rel="alternate" type="application/rss+xml" title="${esc(tenant.title)} RSS feed" href="/rss.xml">
<link rel="icon" href="/favicon.svg">
<script>(function(){try{var saved=localStorage.getItem("blognice-theme");var theme=saved==="light"||saved==="dark"?saved:(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.dataset.theme=theme}catch(e){}})();</script>
${styles ? `<style>${styles}</style>\n` : ""}<style>:root { --accent: ${normalizeAccentColor(tenant.accent_color)}; --accent-ink: ${accentTextColor(normalizeAccentColor(tenant.accent_color))}; } @media (prefers-color-scheme: dark) { :root { --accent: ${normalizeAccentColor(tenant.accent_color)}; } }</style>
${customCssTag(tenant)}${afterCustomCss}`;
}

export const CONSENT_STYLE_TAG = `<style>#blognice-consent{position:fixed;z-index:100;left:1rem;right:1rem;bottom:1rem;max-width:760px;margin:auto;padding:.85rem 1rem;border:1px solid var(--rule);border-radius:10px;background:var(--bg);box-shadow:0 8px 28px #0002;display:flex;align-items:center;gap:.65rem;flex-wrap:wrap;font:14px/1.45 system-ui,sans-serif}#blognice-consent[hidden]{display:none}#blognice-consent span{flex:1 1 100%;color:var(--soft)}#blognice-consent button,#blognice-consent a{font:inherit;padding:.45rem .7rem;border:1px solid var(--rule);border-radius:6px;background:var(--bg);color:var(--ink);cursor:pointer}#blognice-consent button:focus-visible,#blognice-consent a:focus-visible{color:var(--accent);text-decoration:underline;outline:2px solid var(--accent);outline-offset:2px}</style>`;

// Shared end-of-<body> contents (landing spec: body_end_html): optional
// promo popup markup, the analytics-consent banner styles, and the
// metrics beacon (which creates the banner element when consent is
// required). Blog-only extras (footer, theme-toggle script) stay in shell.
export function blogBodyEndHtml(analyticsConsentRequired: boolean, promoHtml = ""): string {
  return `${promoHtml}
${CONSENT_STYLE_TAG}
${metricsBeacon(analyticsConsentRequired)}`;
}

function shell(opts: {
  tenant: Tenant;
  pageTitle: string;
  description: string;
  canonical: string;
  body: string;
  showMasthead?: boolean;
  wide?: boolean;
  showRss?: boolean;
  ownerEdit?: { href: string; dataAttr: string; label: string };
  homeControl?: boolean;
  image?: string;
  imageAlt?: string;
  ogType?: "website" | "article";
  publishedAt?: number;
  modifiedAt?: number;
  analyticsConsentRequired?: boolean;
  jsonLd?: unknown;
  tags?: string[];
  noindex?: boolean;
  prevUrl?: string;
  nextUrl?: string;
  promoContext?: "home" | "page";
}): string {
  const { tenant, pageTitle, description, canonical, body, showMasthead = true, wide = false, showRss = false, ownerEdit, homeControl = false, image, imageAlt, ogType = "website", publishedAt, modifiedAt, analyticsConsentRequired = false, jsonLd, tags, noindex, prevUrl, nextUrl, promoContext } = opts;
  const ownerEditControl = ownerEdit ? `<a class="owner-edit" data-${ownerEdit.dataAttr} hidden href="${esc(ownerEdit.href)}" aria-label="${esc(ownerEdit.label)}" title="${esc(ownerEdit.label)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ownerEdit.dataAttr === "blog-edit" ? "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z" : "m14.7 6.3 3 3M4 20l4.2-1 9.9-9.9a2.1 2.1 0 0 0-3-3L5.2 16 4 20Z"}"/><path d="${ownerEdit.dataAttr === "blog-edit" ? "m19.4 15 .1.1a1.8 1.8 0 0 1-2.5 2.5l-.1-.1a1.8 1.8 0 0 0-3.1 1.3v.2a1.8 1.8 0 0 1-3.6 0v-.2a1.8 1.8 0 0 0-3.1-1.3l-.1.1a1.8 1.8 0 1 1-2.5-2.5l.1-.1A1.8 1.8 0 0 0 5.3 12a1.8 1.8 0 0 0-1.3-3.1h-.2a1.8 1.8 0 0 1 0-3.6H4a1.8 1.8 0 0 0 1.3-3.1l-.1-.1a1.8 1.8 0 1 1 2.5-2.5l.1.1A1.8 1.8 0 0 0 10.9 1.3v-.2a1.8 1.8 0 0 1 3.6 0v.2a1.8 1.8 0 0 0 3.1 1.3l-.1-.1a1.8 1.8 0 1 1 2.5 2.5l-.1.1A1.8 1.8 0 0 0 19.4 8h.2a1.8 1.8 0 0 1 0 3.6h-.2a1.8 1.8 0 0 0 0 3.4Z" : "m13.5 7.5 3 3"}"/></svg><span class="sr-only">${esc(ownerEdit.label)}</span></a>` : "";
  const blogspot = isBlogspotTheme(tenant);
  const promoHtml = promoForPage(tenant, promoContext);
  return `<!doctype html>
<html lang="en">
<head>
${blogHeadHtml({ tenant, pageTitle, description, canonical, image, imageAlt, ogType, publishedAt, modifiedAt, tags, noindex, prevUrl, nextUrl, jsonLd, styles: `${STYLES}${blogspot ? BLOGSPOT_STYLES : ""}`, afterCustomCss: promoHtml ? `<style>${PROMO_STYLES}</style>` : "" })}</head>
<body${blogspot ? ' data-blog-theme="blogspot"' : ""}>
  <div class="wrap${wide ? " homepage-wrap" : ""}">
  <div class="site-controls">${homeControl ? `<a class="post-home" href="/" aria-label="Back to all posts" title="Back to all posts"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg><span class="sr-only">Back to all posts</span></a>` : ""}${ownerEditControl}<span class="site-controls-more-wrap"><button class="site-controls-more" type="button" aria-expanded="false" aria-label="More options" data-site-more>⋮</button><span class="site-controls-panel" hidden data-site-panel>${showRss ? `<div class="rss-global"><a href="/rss.xml" target="_blank" rel="noopener noreferrer" aria-label="RSS feed" title="RSS feed"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 18.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4ZM4 10v3a7 7 0 0 1 7 7h3A10 10 0 0 0 4 10Zm0-6v3c8.3 0 15 6.7 15 15h3C22 12.2 13.8 4 4 4Z"/></svg><span class="sr-only">RSS feed</span></a></div><a class="subscribe-link" href="#subscribe" aria-label="Subscribe" title="Subscribe"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/></svg><span class="sr-only">Subscribe</span></a>` : ""}<button class="theme-toggle" id="theme-toggle" type="button" aria-label="Use dark theme" aria-pressed="false" title="Use dark theme"><span class="sun" aria-hidden="true">☀</span><span class="moon" aria-hidden="true">☾</span></button></span></span></div>
  <button class="to-top" id="to-top" type="button" aria-label="Back to top" title="Back to top">↑</button>
  ${showMasthead ? `<header class="masthead">
    <a href="/">
      <p class="site-title">${esc(tenant.title)}</p>
      ${tenant.description ? `<p class="site-desc">${esc(tenant.description)}</p>` : ""}
    </a>
  </header>` : ""}
  ${body}
</div>
${publicFooter(tenant, wide)}
${blogBodyEndHtml(analyticsConsentRequired, promoHtml)}
<script>(function(){var button=document.getElementById("theme-toggle");if(button){function update(){var dark=document.documentElement.dataset.theme==="dark";button.setAttribute("aria-label",dark?"Use light theme":"Use dark theme");button.setAttribute("title",dark?"Use light theme":"Use dark theme");button.setAttribute("aria-pressed",dark?"true":"false")}update();button.addEventListener("click",function(){var dark=document.documentElement.dataset.theme!=="dark";document.documentElement.dataset.theme=dark?"dark":"light";try{localStorage.setItem("blognice-theme",dark?"dark":"light")}catch(e){}update()});try{var mq=matchMedia("(prefers-color-scheme: dark)");function sysApply(){var s=null;try{s=localStorage.getItem("blognice-theme")}catch(e){}if(s==="light"||s==="dark")return;document.documentElement.dataset.theme=mq.matches?"dark":"light";update()}sysApply();if(mq&&mq.addEventListener)mq.addEventListener("change",sysApply);window.addEventListener("load",sysApply)}catch(e){}}var more=document.querySelector("[data-site-more]");var panel=document.querySelector("[data-site-panel]");if(more&&panel){more.addEventListener("click",function(){var expanded=more.getAttribute("aria-expanded")==="true";more.setAttribute("aria-expanded",expanded?"false":"true");if(expanded){panel.hidden=true}else{panel.hidden=false}try{more.blur()}catch(e){}});document.addEventListener("click",function(e){if(!more.contains(e.target)&&!panel.contains(e.target)){panel.hidden=true;more.setAttribute("aria-expanded","false")}});document.addEventListener("keydown",function(e){if(e.key==="Escape"){panel.hidden=true;more.setAttribute("aria-expanded","false")}})}var top=document.getElementById("to-top");if(!top)return;function reveal(){var max=document.documentElement.scrollHeight-window.innerHeight;top.classList.toggle("visible",max>0&&window.scrollY/max>.35)}window.addEventListener("scroll",reveal,{passive:true});reveal();top.addEventListener("click",function(){window.scrollTo({top:0,behavior:"smooth"})})})();</script>
</body>
</html>`;
}

export function renderHome(
  tenant: Tenant,
  posts: Post[],
  origin: string,
  analyticsConsentRequired = false,
  rankedPopularPosts: Post[] = [],
  navigationPages: NavigationItem[] = [],
  pageNumber = 1,
  hasMorePosts = false,
  basePath = "/",
  turnstileSiteKey = ""
): string {
  const base = basePath === "/blog" ? "/blog" : "/";
  const absBase = base === "/" ? `${origin}/` : `${origin}${base}`;
  const pageUrl = (n: number) => (n <= 1 ? base : `${base}?page=${n}`);
  const topics = tenantTopics(tenant);
  const art = (post: Post, index: number, rank?: number) =>
    post.featured_image_key
      ? `<img src="/media/${esc(post.featured_image_key)}" ${contentAlt(post.title)} loading="lazy" width="800" height="450" style="aspect-ratio:16/9;object-fit:cover">`
      : rank
        ? `<span class="rank">${rank}</span>`
        : "";
  const header = (avatar: string) => `<div class="blog-owner-actions"><a class="owner-edit" data-blog-edit hidden href="${esc(origin)}/admin/b/${esc(tenant.public_id)}/settings" aria-label="Open blog settings" title="Open blog settings"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z"/><path d="m19.4 15 .1.1a1.8 1.8 0 0 1-2.5 2.5l-.1-.1a1.8 1.8 0 0 0-3.1 1.3v.2a1.8 1.8 0 0 1-3.6 0v-.2a1.8 1.8 0 0 0-3.1-1.3l-.1.1a1.8 1.8 0 1 1-2.5-2.5l.1-.1A1.8 1.8 0 0 0 5.3 12a1.8 1.8 0 0 0-1.3-3.1h-.2a1.8 1.8 0 0 1 0-3.6H4a1.8 1.8 0 0 0 1.3-3.1l-.1-.1a1.8 1.8 0 1 1 2.5-2.5l.1.1A1.8 1.8 0 0 0 10.9 1.3v-.2a1.8 1.8 0 0 1 3.6 0v.2a1.8 1.8 0 0 0 3.1 1.3l.1-.1a1.8 1.8 0 1 1 2.5 2.5l-.1.1A1.8 1.8 0 0 0 19.4 8h.2a1.8 1.8 0 0 1 0 3.6h-.2a1.8 1.8 0 0 0 0 3.4Z"/></svg><span class="sr-only">Open blog settings</span></a></div><nav class="blog-nav"><a href="${esc(headerHref(tenant))}"${headerLinkIsExternal(tenant) ? ' target="_blank" rel="noopener noreferrer"' : ''} class="blog-header-id"><div>${avatar}</div><div class="blog-header-text"><h1 class="site-title">${esc(tenant.title)}</h1>${tenant.description ? `<div class="blog-tagline">${esc(tenant.description)}</div>` : ""}</div></a></nav>`;
  const ownerScript = `<script>(function(){var link=document.querySelector("[data-blog-edit]");if(!link)return;fetch("/_blognice/blog-edit-link?tenant=${encodeURIComponent(tenant.public_id)}",{credentials:"include",headers:{accept:"application/json"}}).then(function(r){if(!r.ok)throw new Error();return r.json()}).then(function(d){if(d.url){link.href=d.url;link.hidden=false}}).catch(function(){if(location.origin!==${JSON.stringify(origin)})fetch(${JSON.stringify(origin)}+"/_blognice/blog-edit-link?tenant=${encodeURIComponent(tenant.public_id)}",{credentials:"include"}).then(function(r){return r.ok?r.json():null}).then(function(d){if(d&&d.url){link.href=d.url;link.hidden=false}}).catch(function(){})});})();</script>`;
  const navItems: NavigationItem[] = base === "/blog"
    ? [{ label: "Blog", href: "/blog", newTab: false }, ...navigationPages].slice(0, 6)
    : navigationPages;
  const withNavigation = (markup: string) => navigationPages.length || base === "/blog"
    ? markup.replace('</nav>', `</nav><div class="blog-nav-links" aria-label="Page navigation"><a href="/"${base === "/" ? ' aria-current="page"' : ""}>Home</a>${navItems.map((item) => item.newTab ? `<a href="${esc(item.href)}" target="_blank" rel="noopener noreferrer">${esc(item.label)}</a>` : item.href === base ? `<a href="${esc(item.href)}" aria-current="page">${esc(item.label)}</a>` : `<a href="${esc(item.href)}">${esc(item.label)}</a>`).join("")}</div>`)
    : markup;
  const card = (p: Post, index: number) => `<article class="blog-card"><a class="blog-art" href="/${esc(p.slug)}">${art(p, index)}</a><h3><a href="/${esc(p.slug)}">${esc(p.title)}</a></h3><p class="blog-excerpt">${esc(excerpt(p.body_md, 125))}</p><div class="blog-meta">${formatDate(p.created_at)} · ${readingTime(p.body_md)} min read</div></article>`;
  if (!posts.length) {
    const noPostsAvatar = tenant.avatar_key
      ? `<img class="blog-avatar" src="/media/${esc(tenant.avatar_key)}" alt="">`
      : `<div class="blog-avatar">${monogram(tenant.title)}</div>`;
    return shell({
      tenant, pageTitle: tenant.title, description: tenant.description || tenant.title, analyticsConsentRequired, promoContext: base === "/blog" ? "page" : "home",
      canonical: absBase, ownerEdit: { href: `${origin}/admin/b/${tenant.public_id}/settings`, dataAttr: "blog-edit", label: "Open blog settings" }, body: `${withNavigation(header(noPostsAvatar))}<section class="blog-section blog-featured-section"><p class="feed-meta">No posts yet.</p></section>${topics.length ? `<div class="blog-topics blog-topics-bottom" aria-label="Blog topics">${topics.map((topic) => `<span>#${esc(topic)}</span>`).join("")}</div>` : ""}<div id="subscribe" class="blog-subscribe-wrap">${subscribeBox(tenant, turnstileSiteKey)}</div>${ownerScript}`, jsonLd: { "@context": "https://schema.org", "@type": "Blog", name: tenant.title, url: absBase, description: tenant.description || undefined },
    });
  }
  if (pageNumber > 1) {
    const archiveCards = posts.map(card).join("");
    const pager = `<nav class="blog-pagination" aria-label="Post pages">${pageNumber > 2 ? `<a href="${pageUrl(pageNumber - 1)}">Previous</a>` : `<a href="${base}">Previous</a>`}${hasMorePosts ? `<a href="${pageUrl(pageNumber + 1)}">Next</a>` : ""}</nav>`;
    const archiveBody = `${withNavigation(header(tenant.avatar_key ? `<img class="blog-avatar" src="/media/${esc(tenant.avatar_key)}" alt="">` : `<div class="blog-avatar">${monogram(tenant.title)}</div>`))}<section class="blog-section blog-archive-section"><div class="blog-grid-head"><h1>More posts</h1><p class="feed-meta">Page ${pageNumber}</p></div><div class="blog-cards">${archiveCards}</div>${pager}</section><div id="subscribe" class="blog-subscribe-wrap">${subscribeBox(tenant, turnstileSiteKey)}</div>${ownerScript}`;
    const archivePrev = pageNumber > 2 ? `${absBase}?page=${pageNumber - 1}` : absBase;
    const archiveNext = hasMorePosts ? `${absBase}?page=${pageNumber + 1}` : undefined;
    const archiveNoindex = !posts.length;
    const archiveJsonLd = {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: `${tenant.title} — More posts`,
      url: `${absBase}?page=${pageNumber}`,
      isPartOf: { "@type": "Blog", name: tenant.title, url: absBase },
    };
    return shell({ tenant, pageTitle: `${tenant.title} — More posts`, description: tenant.description || tenant.title, canonical: `${absBase}?page=${pageNumber}`, analyticsConsentRequired, promoContext: base === "/blog" ? "page" : "home", ownerEdit: { href: `${origin}/admin/b/${tenant.public_id}/settings`, dataAttr: "blog-edit", label: "Open blog settings" }, body: archiveBody, showMasthead: false, wide: true, showRss: true, noindex: archiveNoindex, prevUrl: archivePrev, nextUrl: archiveNext, jsonLd: archiveJsonLd });
  }
  const featured = posts[0];
  const more = posts.slice(1, 7);
  // Do not label recent posts as popular. Until the materialized metrics have
  // enough evidence for three posts, omit this section entirely.
  const popular = rankedPopularPosts.length >= 3 ? rankedPopularPosts.slice(0, 3) : [];
  const avatar = tenant.avatar_key
    ? `<img class="blog-avatar" src="/media/${esc(tenant.avatar_key)}" alt="">`
    : `<div class="blog-avatar">${monogram(tenant.title)}</div>`;
  const popularCard = (p: Post, index: number) => `<article class="blog-popular-card"><a class="blog-art" href="/${esc(p.slug)}">${art(p, index)}</a><h3><a href="/${esc(p.slug)}">${esc(p.title)}</a></h3><div class="blog-meta">${readingTime(p.body_md)} min read</div></article>`;
  const body = `${withNavigation(header(avatar))}
    <section class="blog-section blog-featured-section"><div class="blog-featured-head"><div class="blog-kicker">Featured post</div><a class="blog-featured-subscribe" href="#subscribe">Subscribe</a></div><article class="blog-featured"><a class="blog-art" href="/${esc(featured.slug)}">${art(featured, 0)}</a><div><h2><a href="/${esc(featured.slug)}">${esc(featured.title)}</a></h2><p class="blog-excerpt">${esc(excerpt(featured.body_md, 155))}</p><div class="blog-meta">${formatDate(featured.created_at)} · ${readingTime(featured.body_md)} min read</div></div></article></section>
    ${more.length ? `<section class="blog-section blog-more-section" style="padding-top:0"><div class="blog-grid-head"><h2>More posts</h2>${hasMorePosts ? `<a class="blog-see-all" href="${base}?page=2">See all <span aria-hidden="true">→</span></a>` : ""}</div><div class="blog-cards">${more.map(card).join("")}</div></section>` : ""}
    ${popular.length ? `<section class="blog-popular-section blog-section"><div class="blog-grid-head"><h2>Popular posts</h2></div><div class="blog-popular-cards">${popular.map(popularCard).join("")}</div></section>` : ""}
    ${topics.length ? `<div class="blog-topics blog-topics-bottom" aria-label="Blog topics">${topics.map((topic) => `<span>#${esc(topic)}</span>`).join("")}</div>` : ""}
    <div id="subscribe" class="blog-subscribe-wrap">${subscribeBox(tenant, turnstileSiteKey)}</div>`;

  const homeImage = featured.featured_image_key ? `${origin}/media/${featured.featured_image_key}` : (tenant.avatar_key ? `${origin}/media/${tenant.avatar_key}` : undefined);
  const homeNext = hasMorePosts ? `${absBase}?page=2` : undefined;
  const homeJsonLd: any[] = [
    {
      "@context": "https://schema.org",
      "@type": "Blog",
      name: tenant.title,
      description: tenant.description || tenant.title,
      url: absBase,
      publisher: { "@type": "Organization", name: tenant.title, logo: homeImage ? { "@type": "ImageObject", url: homeImage } : undefined },
    },
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: tenant.title,
      url: origin + "/",
      description: tenant.description || undefined,
    },
  ];
  return shell({
    tenant,
    pageTitle: tenant.title,
    description: tenant.description || tenant.title,
    canonical: absBase,
    promoContext: base === "/blog" ? "page" : "home",
    ownerEdit: { href: `${origin}/admin/b/${tenant.public_id}/settings`, dataAttr: "blog-edit", label: "Open blog settings" },
    body: body + ownerScript,
    showMasthead: false,
    wide: true,
    showRss: true,
    image: homeImage,
    imageAlt: featured.featured_image_key ? featured.title : tenant.title,
    nextUrl: homeNext,
    jsonLd: homeJsonLd,
  });
}

export function renderTagPage(
  tenant: Tenant,
  tag: string,
  posts: Post[],
  origin: string,
  analyticsConsentRequired = false,
  turnstileSiteKey = ""
): string {
  const avatar = tenant.avatar_key
    ? `<img class="blog-avatar" src="/media/${esc(tenant.avatar_key)}" alt="">`
    : `<div class="blog-avatar">${monogram(tenant.title)}</div>`;
  const header = `<nav class="blog-nav"><a href="${esc(headerHref(tenant))}"${headerLinkIsExternal(tenant) ? ' target="_blank" rel="noopener noreferrer"' : ''} class="blog-header-id"><div>${avatar}</div><div class="blog-header-text"><div class="site-title">${esc(tenant.title)}</div>${tenant.description ? `<div class="blog-tagline">${esc(tenant.description)}</div>` : ""}</div></a></nav>`;
  const cards = posts.map((post) => `<article class="blog-card"><a class="blog-art" href="/${esc(post.slug)}">${post.featured_image_key ? `<img src="/media/${esc(post.featured_image_key)}" ${contentAlt(post.title)} loading="lazy" width="800" height="450" style="aspect-ratio:16/9;object-fit:cover">` : ""}</a><h3><a href="/${esc(post.slug)}">${esc(post.title)}</a></h3><p class="blog-excerpt">${esc(excerpt(post.body_md, 125))}</p><div class="blog-meta">${formatDate(post.created_at)} · ${readingTime(post.body_md)} min read</div></article>`).join("");
  const body = `${header}<section class="blog-section tag-page"><div class="blog-kicker">Posts tagged</div><h1 class="tag-page-title">#${esc(tag)}</h1>${posts.length ? `<div class="blog-cards">${cards}</div>` : `<p class="feed-meta">No published posts use this tag yet.</p>`}</section><div id="subscribe" class="blog-subscribe-wrap">${subscribeBox(tenant, turnstileSiteKey)}</div>`;
  const tagJsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: `#${tag} — ${tenant.title}`,
      description: `Posts tagged ${tag} on ${tenant.title}`,
      url: `${origin}/tag/${encodeURIComponent(tag)}`,
      isPartOf: { "@type": "Blog", name: tenant.title, url: origin + "/" },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: origin + "/" },
        { "@type": "ListItem", position: 2, name: `#${tag}`, item: `${origin}/tag/${encodeURIComponent(tag)}` },
      ],
    },
  ];
  return shell({
    tenant,
    pageTitle: `#${tag} — ${tenant.title}`,
    description: `Posts tagged ${tag} on ${tenant.title}`,
    canonical: `${origin}/tag/${encodeURIComponent(tag)}`,
    promoContext: "page",
    showMasthead: false,
    wide: true,
    showRss: true,
    ownerEdit: { href: `${origin}/admin/b/${tenant.public_id}/settings`, dataAttr: "blog-edit", label: "Open blog settings" },
    analyticsConsentRequired,
    body,
    jsonLd: tagJsonLd,
  });
}

const tweetEmbedScript = `<script>(function(){var embeds=document.querySelectorAll(".tweet-embed");if(!embeds.length)return;function reveal(embed){if(embed.querySelector("iframe"))embed.classList.add("is-loaded");else{var obs=new MutationObserver(function(){if(embed.querySelector("iframe")){embed.classList.add("is-loaded");obs.disconnect();}});obs.observe(embed,{childList:true,subtree:true});setTimeout(function(){embed.classList.add("is-loaded");},4000);}}function load(){if(window.twttr&&window.twttr.widgets){window.twttr.widgets.load();embeds.forEach(reveal);return;}var s=document.createElement("script");s.src="https://platform.twitter.com/widgets.js";s.async=true;s.charset="utf-8";s.onload=function(){if(window.twttr&&window.twttr.widgets)window.twttr.widgets.load();embeds.forEach(reveal);};document.head.appendChild(s);}if("IntersectionObserver" in window){var io=new IntersectionObserver(function(entries){entries.forEach(function(e){if(e.isIntersecting){load();io.disconnect();}});},{rootMargin:"400px"});embeds.forEach(function(el){io.observe(el);});}else load();})();</script>`;

export function renderPage(

  tenant: Tenant,
  page: Page,
  htmlBody: string,
  origin: string,
  analyticsConsentRequired = false,
  isOwner = false,
  navigationPages: NavigationItem[] = []
): string {
  const rawDesc = page.meta_description?.trim() || excerpt(page.body_md, 155) || page.title;
  const description = rawDesc.slice(0, 155);
  const canonical = `${origin}/pages/${encodeURIComponent(page.slug)}`;
  const edit = isOwner
    ? { href: `${origin}/admin/b/${tenant.public_id}/pages/edit/${page.id}`, dataAttr: "page-edit", label: "Edit page" }
    : undefined;
  const avatar = tenant.avatar_key
    ? `<img class="blog-avatar" src="/media/${esc(tenant.avatar_key)}" alt="">`
    : `<div class="blog-avatar">${monogram(tenant.title)}</div>`;
  const owner = isOwner ? `<div class="blog-owner-actions"><a class="owner-edit" data-page-edit hidden href="${esc(origin)}/admin/b/${esc(tenant.public_id)}/pages/edit/${page.id}" aria-label="Edit page" title="Edit page"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.7 6.3 3 3M4 20l4.2-1 9.9-9.9a2.1 2.1 0 0 0-3-3L5.2 16 4 20Z"/></svg><span class="sr-only">Edit page</span></a></div>` : "";
  const pageLinks = `<div class="blog-nav-links" aria-label="Page navigation"><a href="/">Home</a>${navigationPages.map((item) => item.href === `/pages/${page.slug}` ? `<a href="${esc(item.href)}" aria-current="page">${esc(item.label)}</a>` : item.newTab ? `<a href="${esc(item.href)}" target="_blank" rel="noopener noreferrer">${esc(item.label)}</a>` : `<a href="${esc(item.href)}">${esc(item.label)}</a>`).join("")}</div>`;
  const header = `${owner}<nav class="blog-nav"><a href="${esc(headerHref(tenant))}"${headerLinkIsExternal(tenant) ? ' target="_blank" rel="noopener noreferrer"' : ''} class="blog-header-id"><div>${avatar}</div><div class="blog-header-text"><div class="site-title">${esc(tenant.title)}</div>${tenant.description ? `<div class="blog-tagline">${esc(tenant.description)}</div>` : ""}</div></a></nav>${pageLinks}`;
  const pageImage = tenant.avatar_key ? `${origin}/media/${tenant.avatar_key}` : undefined;
  const pageJsonLd: any[] = [
    {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: page.title,
      description,
      url: canonical,
      isPartOf: { "@type": "Blog", name: tenant.title, url: origin + "/" },
      image: pageImage ? { "@type": "ImageObject", url: pageImage } : undefined,
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: origin + "/" },
        { "@type": "ListItem", position: 2, name: page.title, item: canonical },
      ],
    },
  ];
  const breadcrumbs = `<nav class="breadcrumbs" aria-label="Breadcrumb"><a href="/">Home</a> <span aria-hidden="true">›</span> <span aria-current="page" title="${esc(page.title)}">${esc(page.title)}</span></nav>`;
  return shell({
    tenant,
    pageTitle: `${page.title} — ${tenant.title}`,
    description,
    canonical,
    analyticsConsentRequired,
    promoContext: "page",
    ownerEdit: edit,
    wide: true,
    showMasthead: false,
    showRss: true,
    image: tenant.avatar_key ? `${origin}/media/${tenant.avatar_key}` : undefined,
    imageAlt: tenant.title,
    jsonLd: pageJsonLd,
    body: `${header}${breadcrumbs}<main class="page-content"><div class="page-content-inner"><h1>${esc(page.title)}</h1><div class="page-prose">${htmlBody}</div></div></main>${htmlBody.includes("tweet-embed") ? tweetEmbedScript : ""}`,
  });
}

export type CommentRow = {
  id: number; parent_id: number | null; author_name: string; body: string;
  created_at: number; status: string; avatar_hue?: number | null; avatar_key?: string | null; website?: string | null;
  likes?: number | null; dislikes?: number | null;
};

export type CommentNode = {
  id: number; parent_id: number | null; author_name: string; body: string;
  created_at: number; avatar_hue: number | null; avatar_key: string | null; website: string | null;
  likes: number; dislikes: number; tombstone: boolean; children: CommentNode[];
};

// Websites are normalized server-side at write time; this second gate keeps
// old or hand-written rows from turning into javascript: links.
function validWebsite(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  return /^https?:\/\/[^/\s]+\.[^/\s]+[^<>"']*$/i.test(s) && s.length <= 200 ? s : null;
}

// Build the visible comment tree: approved nodes plus removed parents that
// still have approved descendants (tombstones). Childless removed comments
// vanish. Orphans whose parent is missing or invisible attach at top level.
export function buildCommentTree(rows: CommentRow[]): { roots: CommentNode[]; count: number } {
  const approved = new Map<number, CommentRow>();
  for (const row of rows) if (row.status === "approved") approved.set(row.id, row);
  // A removed node stays visible (as a tombstone) iff it has a visible child.
  // Fixpoint propagation keeps every ancestor of an approved node tombstoned.
  const byParent = new Map<number, CommentRow[]>();
  for (const row of rows) {
    if (row.parent_id == null) continue;
    const list = byParent.get(row.parent_id) ?? [];
    list.push(row);
    byParent.set(row.parent_id, list);
  }
  const visible = new Map<number, CommentRow>();
  for (const row of approved.values()) visible.set(row.id, row);
  let changed = true;
  while (changed) {
    changed = false;
    for (const row of rows) {
      if (row.status !== "removed" || visible.has(row.id)) continue;
      if ((byParent.get(row.id) ?? []).some((child) => visible.has(child.id))) {
        visible.set(row.id, row);
        changed = true;
      }
    }
  }
  const toNode = (row: CommentRow): CommentNode => ({
    id: row.id, parent_id: row.parent_id, author_name: row.author_name, body: row.body,
    created_at: row.created_at, avatar_hue: validAvatarHue(row.avatar_hue),
    avatar_key: validAvatarKey(row.avatar_key), website: validWebsite(row.website),
    likes: Math.max(0, Math.floor(Number(row.likes) || 0)), dislikes: Math.max(0, Math.floor(Number(row.dislikes) || 0)),
    tombstone: row.status !== "approved", children: [],
  });
  const nodes = new Map<number, CommentNode>();
  for (const row of visible.values()) nodes.set(row.id, toNode(row));
  const roots: CommentNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parent_id == null ? undefined : nodes.get(node.parent_id);
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  // Threads newest first; replies stay chronological inside a thread.
  const byId = (a: CommentNode, b: CommentNode) => a.id - b.id;
  roots.sort((a, b) => b.id - a.id);
  for (const node of nodes.values()) node.children.sort(byId);
  let count = 0;
  for (const node of nodes.values()) if (!node.tombstone) count++;
  return { roots, count };
}

export function commentNodeJson(node: CommentNode): unknown {
  if (node.tombstone) {
    return { id: node.id, parent_id: node.parent_id, tombstone: true, replies: node.children.map(commentNodeJson) };
  }
  return {
    id: node.id, parent_id: node.parent_id, author_name: node.author_name,
    body: node.body, created_at: node.created_at, avatar_hue: node.avatar_hue,
    avatar_key: node.avatar_key, website: node.website, likes: node.likes, dislikes: node.dislikes,
    replies: node.children.map(commentNodeJson),
  };
}

function commentAvatarHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h % 360;
}



function timeAgo(createdAt: number, now: number = Math.floor(Date.now() / 1000)): string {
  const s = Math.max(0, now - createdAt);
  if (s < 15) return "just now";
  if (s < 60) return `${s} secs ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return m === 1 ? "1 min ago" : `${m} mins ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return h === 1 ? "1 hour ago" : `${h} hours ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return d === 1 ? "1 day ago" : `${d} days ago`;
  const w = Math.floor(d / 7);
  if (w < 5) return w === 1 ? "1 week ago" : `${w} weeks ago`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return mo === 1 ? "1 month ago" : `${mo} months ago`;
  const y = Math.floor(d / 365);
  return y === 1 ? "1 year ago" : `${y} years ago`;
}

function validAvatarHue(hue: unknown): number | null {
  return Number.isInteger(hue) && (hue as number) >= 0 && (hue as number) < 360 ? (hue as number) : null;
}

function validAvatarKey(key: unknown): string | null {
  return typeof key === "string" && /^avatars\/[A-Za-z0-9_.-]+$/.test(key) ? key : null;
}

// Long comments collapse to a word-boundary excerpt with a toggle; the
// full text stays in the page so expanding never reloads. Tall thin
// comments fold too: anything past eight lines excerpts like a long one.
const COMMENT_EXCERPT = 400;
const COMMENT_EXCERPT_LINES = 8;
function isLongComment(body: string): boolean {
  return body.length > COMMENT_EXCERPT || body.split("\n").length > COMMENT_EXCERPT_LINES;
}
function commentExcerpt(body: string): string {
  const cut = body.slice(0, COMMENT_EXCERPT);
  const space = cut.lastIndexOf(" ");
  const shortened = space > COMMENT_EXCERPT - 60 ? cut.slice(0, space) : cut;
  const lines = shortened.split("\n");
  return lines.length > COMMENT_EXCERPT_LINES ? lines.slice(0, COMMENT_EXCERPT_LINES).join("\n") : shortened;
}
function commentBody(body: string): string {
  const full = `<div class="comment-body">${esc(body).replace(/\n/g, "<br>")}</div>`;
  if (!isLongComment(body)) return full;
  return `<div class="comment-body" data-full-body hidden>${esc(body).replace(/\n/g, "<br>")} <button class="more-btn" type="button" data-comment-more>Show less</button></div>`
    + `<div class="comment-body" data-excerpt-body>${esc(commentExcerpt(body)).replace(/\n/g, "<br>")}… <button class="more-btn" type="button" data-comment-more>Show more</button></div>`;
}

function commentAvatar(name: string, hue?: number | null, key?: string | null): string {
  const photo = validAvatarKey(key);
  if (photo) return `<img class="comment-avatar" src="/media/${esc(photo)}" alt="" loading="lazy">`;
  const clean = (name || "").trim() || "Someone";
  const initial = esc(clean.charAt(0).toUpperCase());
  const h = validAvatarHue(hue) ?? commentAvatarHue(clean);
  return `<span class="comment-avatar" style="background:hsl(${h},42%,45%)" aria-hidden="true">${initial}</span>`;
}

// A supplied website turns the profile (avatar + name) into a new-tab link.
// Without one the profile stays plain text and summary clicks keep toggling.
function profileLink(inner: string, site: string | null): string {
  return site
    ? `<a class="comment-profile" data-profile-link href="${esc(site)}" target="_blank" rel="noopener nofollow">${inner}</a>`
    : inner;
}

// Exactly two visual levels: roots at d0, every descendant flattened into
// the root's comment-children container as a d1 sibling. Deeper replies keep
// an "in reply to" label so context survives without the staircase.
function renderCommentNodes(nodes: CommentNode[], depth: number, parentAuthor: string): string {
  let out = "";
  for (const node of nodes) {
    const author = node.tombstone ? parentAuthor : node.author_name;
    const capped = Math.min(depth, 1);
    const flatLabel = depth > 1 ? `<span class="comment-in-reply">↩ ${esc(parentAuthor)}</span>` : "";
    const inner = node.children.length ? renderCommentNodes(node.children, depth + 1, author) : "";
    const kids = inner && depth === 0 ? `<div class="comment-children">${inner}</div>` : inner;
    if (node.tombstone) {
      out += `<div class="comment removed d${capped}" data-comment="${node.id}"><span>Removed by moderator</span>${depth === 0 ? kids : ""}</div>${depth === 0 ? "" : kids}`;
    } else {
      const iso = new Date(node.created_at * 1000).toISOString();
      const avHtml = profileLink(commentAvatar(node.author_name, node.avatar_hue, node.avatar_key), node.website);
      const timeHtml = `<time datetime="${iso}" data-ts="${node.created_at}" title="${esc(formatDate(node.created_at))}">${esc(timeAgo(node.created_at))}</time>`;
      const headHtml = profileLink(`<span class="comment-head"><span class="comment-author">${esc(node.author_name)}</span>${flatLabel}</span>`, node.website);
      const voteHtml = `<button class="vote-btn vote-like" type="button" data-vote-btn="1" aria-pressed="false" aria-label="Like this comment">▲ <span data-like-count>${node.likes}</span></button>`
        + `<button class="vote-btn vote-dislike" type="button" data-vote-btn="-1" aria-pressed="false" aria-label="Dislike this comment">▼ <span data-dislike-count>${node.dislikes}</span></button>`;
      out += `<details class="comment d${capped}" data-comment="${node.id}" open>`
        + (depth === 0
          ? `${avHtml}<summary>${headHtml}${timeHtml}</summary>`
          : `<summary>${avHtml}${headHtml}${timeHtml}</summary>`)
        + commentBody(node.body)
        + `<div class="comment-actions"><button class="reply-btn" type="button" data-reply-to="${node.id}" data-reply-name="${esc(node.author_name)}">Reply</button>${voteHtml}</div>${depth === 0 ? kids : ""}</details>${depth === 0 ? "" : kids}`;
    }
  }
  return out;
}

const COMMENT_CLIENT_SCRIPT = `<script>(function(){
  var section=document.querySelector("[data-comment-section]");if(!section)return;
  var path=section.getAttribute("data-comments-path")||location.pathname;
  var form=section.querySelector("[data-comment-form]");
  var nameField=form.querySelector("[data-field-name]"),emailField=form.querySelector("[data-field-email]"),
      bodyField=form.querySelector("[data-field-body]"),parentField=form.querySelector("[data-field-parent]"),
      siteField=form.querySelector("[data-field-site]"),note=form.querySelector("[data-form-note]"),
      subField=form.querySelector("[data-field-subscribe]"),
      hpField=form.querySelector("[data-field-hp]"),
      subRow=form.querySelector("[data-subscribe-row]");
  var formSeenAt=Date.now();
  // The subscribe box lives in two places only: the first-comment modal
  // (checked by default, remembered after) and reader settings. It never
  // shows on the inline page form: the form moves between page and modal,
  // so visibility follows the form, not the page.
  var SUB_ASKED_KEY="bn_comment_subscribe_asked",SUB_KEY="bn_comment_subscribed";
  function subAsked(){try{return localStorage.getItem(SUB_ASKED_KEY)==="1";}catch(e){return false;}}
  function subbed(){try{return localStorage.getItem(SUB_KEY)==="1";}catch(e){return false;}}
  function inDialog(){return !!(typeof dialog!=="undefined"&&dialog&&dialog.contains(form));}
  function paintSubRow(){if(subRow)subRow.hidden=subAsked()||subbed()||!inDialog();};
  function say(text){note.textContent=text;note.hidden=false;}
  function escHtml(s){return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");}
  function escAttr(s){return escHtml(s).replace(/'/g,"&#39;");}
  function profileAnchor(inner,site){return site?'<a class="comment-profile" data-profile-link href="'+escAttr(site)+'" target="_blank" rel="noopener nofollow">'+inner+'</a>':inner;}
  // Profile clicks open the reader site in a new tab and must not collapse
  // the thread: preventDefault stops the native summary toggle, and an
  // explicit open keeps the new-tab navigation the link promises.
  // Profile clicks never collapse the thread, with or without a website:
  // preventDefault stops the native summary toggle, then links open.
  section.addEventListener("click",function(e){var t=e.target&&e.target.closest?e.target.closest("a[data-profile-link],.comment-avatar,.comment-author"):null;if(!t)return;e.preventDefault();var a=e.target.closest("a[data-profile-link]");if(!a)return;try{window.open(a.getAttribute("href"),"_blank","noopener");}catch(err){}});
  // Likes/dislikes paint instantly (optimistic) and reconcile against the
  // server echo. Each tap carries an op; a lagging response whose op no
  // longer matches the latest tap for that comment is ignored, so rapid
  // like-then-dislike can never settle on the stale answer. Failures revert
  // to the pre-tap snapshot instead of stranding a wrong count.
  // TODO: at high vote volume, per-vote edge purges keep the post page
  // effectively uncacheable. Better design: leave the HTML cached and have
  // the browser fetch fresh counts via a small JSON call on load.
  var VOTES_KEY="bn_comment_votes",voteOps={};
  function myVotes(){try{return JSON.parse(localStorage.getItem(VOTES_KEY)||"{}")||{};}catch(e){return{};}}
  function setMyVote(id,v){try{var m=myVotes();if(v)m[id]=v;else delete m[id];localStorage.setItem(VOTES_KEY,JSON.stringify(m));}catch(e){}}
  function voteCounts(box){var l=box.querySelector("[data-like-count]"),d=box.querySelector("[data-dislike-count]");
    return {likes:l?parseInt(l.textContent||"0",10)||0:0,dislikes:d?parseInt(d.textContent||"0",10)||0:0};}
  function paintVotes(box){var mine=myVotes()[box.getAttribute("data-comment")]||0;
    box.querySelectorAll("[data-vote-btn]").forEach(function(b){
      b.setAttribute("aria-pressed",Number(b.getAttribute("data-vote-btn"))===mine?"true":"false");});}
  function setVoteCounts(box,likes,dislikes){var l=box.querySelector("[data-like-count]"),d=box.querySelector("[data-dislike-count]");
    if(l)l.textContent=likes;if(d)d.textContent=dislikes;}
  section.addEventListener("click",function(e){
    var b=e.target&&e.target.closest?e.target.closest("[data-vote-btn]"):null;if(!b)return;
    var box=b.closest("[data-comment]");if(!box)return;
    var id=box.getAttribute("data-comment"),want=Number(b.getAttribute("data-vote-btn"));
    var mine=myVotes()[id]||0,desired=want===mine?0:want,before=voteCounts(box),beforeMine=mine;
    var likes=before.likes+((desired===1)?1:0)-((mine===1)?1:0);
    var dislikes=before.dislikes+((desired===-1)?1:0)-((mine===-1)?1:0);
    var op=Date.now().toString(36)+Math.floor(Math.random()*1296).toString(36);
    voteOps[id]=op;setMyVote(id,desired);paintVotes(box);setVoteCounts(box,likes,dislikes);
    fetch(path+"/comments/"+id+"/vote",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({vote:desired,op:op})}).then(function(r){
      if(!r.ok)throw new Error("vote "+r.status);return r.json();
    }).then(function(j){
      if(!j||!j.comment||j.op!==voteOps[id])return;
      setMyVote(id,j.comment.my_vote);paintVotes(box);setVoteCounts(box,j.comment.likes,j.comment.dislikes);
    }).catch(function(){if(voteOps[id]!==op)return;setMyVote(id,beforeMine);paintVotes(box);setVoteCounts(box,before.likes,before.dislikes);});
  });
  var dialog=section.querySelector("[data-comment-dialog]");
  try{var savedId=JSON.parse(localStorage.getItem("bn_comment_identity")||"null");if(savedId){if(!nameField.value&&savedId.name)nameField.value=savedId.name;if(!emailField.value&&savedId.email)emailField.value=savedId.email;if(siteField&&!siteField.value&&savedId.website)siteField.value=savedId.website;}}catch(e){}
  var formHome=form.parentNode,formNext=form.nextSibling;
  function setMode(parentId){
    parentField.value=parentId||"";
  }
  function focusBody(){
    var keepY=(window.scrollY||document.documentElement.scrollTop||0);
    function settle(){
      try{bodyField.focus({preventScroll:true});}catch(e){try{bodyField.focus();}catch(e2){}}
      var moved=(window.scrollY||document.documentElement.scrollTop||0);
      if(Math.abs(moved-keepY)>2){try{window.scrollTo(0,keepY);}catch(e){}}
    }
    if(window.requestAnimationFrame){try{window.requestAnimationFrame(settle);}catch(e){settle();}}
    else settle();
  }
  function openThread(el){while(el){if(el.tagName==="DETAILS"&&!el.open)el.open=true;el=el.parentNode;}}
  function showInline(parentId,replyToName){
    if(parentId&&!/^\\d+$/.test(parentId))parentId="";
    setMode(parentId,replyToName);
    var target=parentId?section.querySelector('[data-comment="'+parentId+'"]'):null;
    if(target)openThread(target);
    if(target){var kids=target.querySelector(":scope > .comment-children");if(kids)target.insertBefore(form,kids);else target.appendChild(form);}
    else if(formHome)formHome.insertBefore(form,formNext);
    form.classList.add("slim");form.hidden=false;paintSubRow();focusBody();
  }
  function openDialog(){
    if(dialog){try{dialog.appendChild(form);}catch(e){}}
    form.classList.remove("slim");form.hidden=false;
    if(dialog){try{if(dialog.showModal){if(!dialog.open)dialog.showModal();}else dialog.setAttribute("open","");}catch(err){try{dialog.setAttribute("open","");}catch(e2){}}}
    var focusTo=nameField.value?(emailField.value?bodyField:emailField):nameField;
    var keepY=(window.scrollY||document.documentElement.scrollTop||0);
    function settleDialog(){
      try{focusTo.focus({preventScroll:true});}catch(e){try{focusTo.focus();}catch(e2){}}
      var moved=(window.scrollY||document.documentElement.scrollTop||0);
      if(Math.abs(moved-keepY)>2){try{window.scrollTo(0,keepY);}catch(e){}}
    }
    if(window.requestAnimationFrame){try{window.requestAnimationFrame(settleDialog);}catch(e){settleDialog();}}
    else settleDialog();
    paintSubRow();
  }
  function resetForm(){
    try{if(dialog&&dialog.open)dialog.close();else if(dialog)dialog.removeAttribute("open");}catch(e){}
    setMode("","");if(formHome)formHome.insertBefore(form,formNext);form.hidden=false;paintSubRow();
  }
  function toggleReply(btn){
    var id=btn.getAttribute("data-reply-to");
    if(parentField.value===id&&form.parentNode!==formHome)resetForm();
    else showInline(id,btn.getAttribute("data-reply-name"));
  }
  function wireReply(btn){
    btn.addEventListener("click",function(){toggleReply(btn);});
  }
  section.querySelectorAll("[data-reply-to]").forEach(wireReply);
  section.addEventListener("click",function(e){
    var b=e.target.closest?e.target.closest("[data-comment-more]"):null;if(!b)return;
    var box=b.closest("[data-comment]");if(!box)return;
    var full=box.querySelector(":scope > [data-full-body]"),ex=box.querySelector(":scope > [data-excerpt-body]");
    if(!full||!ex)return;
    var show=full.hidden;full.hidden=!show;ex.hidden=show;
    box.querySelectorAll("[data-comment-more]").forEach(function(x){x.textContent=show?"Show less":"Show more";});
  });
  var dialogClose=section.querySelector("[data-dialog-close]");
  if(dialogClose)dialogClose.addEventListener("click",function(){resetForm();});
  if(dialog)dialog.addEventListener("click",function(e){if(e.target===dialog)resetForm();});
  if(dialog)dialog.addEventListener("close",function(){resetForm();});
  var sortMode="newest";
  try{var savedSort=localStorage.getItem("bn_comment_sort");if(savedSort==="newest"||savedSort==="oldest")sortMode=savedSort;}catch(e){}
  function threadTime(el){var t=el.querySelector(":scope > summary time");var dt=t?t.getAttribute("datetime"):"";var n=Date.parse(dt||"");return isNaN(n)?0:n;}
  function applySort(){
    var list=section.querySelector(".comment-list");if(!list)return;
    var items=Array.prototype.slice.call(list.querySelectorAll(":scope > [data-comment]"));
    items.sort(function(a,b){var d=threadTime(a)-threadTime(b);return sortMode==="newest"?-d:d;});
    for(var i=0;i<items.length;i++)list.appendChild(items[i]);
    section.querySelectorAll("[data-sort-tab]").forEach(function(b){
      if(b.getAttribute("data-sort-tab")===sortMode)b.classList.add("active");else b.classList.remove("active");});
  }
  section.querySelectorAll("[data-sort-tab]").forEach(function(b){
    b.addEventListener("click",function(){sortMode=b.getAttribute("data-sort-tab");try{localStorage.setItem("bn_comment_sort",sortMode);}catch(e){}applySort();});});
  applySort();
  var PHOTO_KEY="bn_comment_avatar_key";
  function validHue(h){return (typeof h==="number")&&isFinite(h)&&Math.floor(h)===h&&h>=0&&h<360?h:null;}
  function validPhoto(k){return (typeof k==="string")&&/^avatars\\/[A-Za-z0-9_.-]+$/.test(k)?k:null;}
  function savedPhoto(){var k=null;try{k=validPhoto(localStorage.getItem(PHOTO_KEY));}catch(e){}return k;}
  function cleanSite(raw){var s=String(raw==null?"":raw).trim();if(!s||s.length>200||/[<>"\\s]/.test(s))return null;if(!/^[a-z][a-z0-9+.-]*:\\/\\//i.test(s))s="https://"+s;return /^https?:\\/\\/[^/]+\\.[^/]+/i.test(s)?s:null;}
  function savedIdentity(){try{return JSON.parse(localStorage.getItem("bn_comment_identity")||"null")||{};}catch(e){return{};}}
  var entryAvatar=section.querySelector("[data-entry-avatar]"),entryAvatarDefault=entryAvatar?entryAvatar.innerHTML:"";
  function paintEntry(){if(!entryAvatar)return;var photo=savedPhoto();entryAvatar.innerHTML=photo?'<img class="comment-avatar" src="/media/'+photo+'" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">':entryAvatarDefault;}
  var cog=section.querySelector("[data-settings-cog]"),settingsDlg=section.querySelector("[data-settings-dialog]");
  if(cog&&settingsDlg){
    var sName=settingsDlg.querySelector("[data-settings-name]"),sSite=settingsDlg.querySelector("[data-settings-site]"),
        sSub=settingsDlg.querySelector("[data-settings-subscribe]"),
        preview=settingsDlg.querySelector("[data-settings-preview]"),sNote=settingsDlg.querySelector("[data-settings-note]"),
        photoBox=settingsDlg.querySelector("[data-settings-photo]"),sFile=settingsDlg.querySelector("[data-settings-file]"),
        sUpload=settingsDlg.querySelector("[data-settings-upload]"),sRemove=settingsDlg.querySelector("[data-settings-remove]"),photoKey=null;
    function paintPreview(nm,photo){var label=((nm||"").trim()||"Someone");preview.innerHTML=photo?'<img class="comment-avatar" src="/media/'+photo+'" alt="">':'<span class="comment-avatar" style="background:hsl('+avatarHue(label)+',42%,45%)" aria-hidden="true">'+escHtml(label.charAt(0).toUpperCase())+'</span>';}
    function paintPhoto(photo){photoBox.innerHTML=photo?'<img class="comment-avatar" src="/media/'+photo+'" alt="">':'';}
    sName.addEventListener("input",function(){paintPreview(sName.value,photoKey);});
    cog.addEventListener("click",function(){var id=savedIdentity();sName.value=nameField.value;if(sSite)sSite.value=id.website||"";if(sSub)sSub.checked=subbed();photoKey=savedPhoto();paintPreview(sName.value,photoKey);paintPhoto(photoKey);sNote.hidden=true;if(settingsDlg.showModal)settingsDlg.showModal();});
    sUpload.addEventListener("click",function(){sFile.click();});
    sFile.addEventListener("change",function(){
      if(!sFile.files||!sFile.files[0])return;
      var form=new FormData();form.append("avatar",sFile.files[0]);
      sNote.textContent="Uploading…";sNote.hidden=false;
      fetch(path+"/comments/avatar",{method:"POST",body:form}).then(function(r){
        if(!r.ok){sNote.textContent=r.status===401?"Confirm your email first, then upload a photo.":r.status===413?"Photos must be 2 MB or smaller.":"That photo could not be used.";sNote.hidden=false;sFile.value="";return null;}
        return r.json();
      }).then(function(j){
        if(!j||!validPhoto(j.key))return;
        photoKey=j.key;
        try{localStorage.setItem(PHOTO_KEY,photoKey);}catch(e){}
        paintPhoto(photoKey);paintPreview(sName.value,photoKey);paintEntry();
        sNote.textContent="Photo updated.";sNote.hidden=false;sFile.value="";
      }).catch(function(){sNote.textContent="Network error. Try again.";sNote.hidden=false;});
    });
    sRemove.addEventListener("click",function(){
      fetch(path+"/comments/avatar",{method:"DELETE"}).then(function(){
        photoKey=null;
        try{localStorage.removeItem(PHOTO_KEY);}catch(e){}
        paintPhoto(null);paintPreview(sName.value,null);paintEntry();
        sNote.textContent="Photo removed.";sNote.hidden=false;
      }).catch(function(){sNote.textContent="Network error. Try again.";sNote.hidden=false;});
    });
    function closeSettings(){if(settingsDlg.open)settingsDlg.close();}
    settingsDlg.querySelector("[data-settings-close]").addEventListener("click",closeSettings);
    settingsDlg.querySelector("[data-settings-cancel]").addEventListener("click",closeSettings);
    settingsDlg.querySelector("[data-settings-save]").addEventListener("click",function(){
      var nm=(sName.value||"").trim();
      if(!nm||nm.length>60){sNote.textContent="Enter a display name up to 60 characters.";sNote.hidden=false;return;}
      var site=sSite?cleanSite(sSite.value):null;
      if(!site){sNote.textContent="Enter your website address, starting with https://.";sNote.hidden=false;return;}
      var done=function(){
        nameField.value=nm;if(siteField)siteField.value=site;
        try{localStorage.setItem("bn_comment_identity",JSON.stringify({name:nm,email:emailField.value,website:site}));}catch(e){}
        try{localStorage.removeItem("bn_comment_avatar_hue");}catch(e){}
        closeSettings();say("Settings saved.");
      };
      var prev=savedIdentity();
      var wantSub=sSub&&sSub.checked,wasSub=subbed();
      if(nm===((nameField.value||"").trim())&&site===(prev.website||null)&&(!wantSub||wasSub)){done();return;}
      var idBody={author_name:nm,website:site};
      if(wantSub&&!wasSub){idBody.subscribe=true;idBody.email=emailField.value;}
      fetch(path+"/comments/identity",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(idBody)}).then(function(r){
        if(!r.ok){sNote.textContent=r.status===401?"Confirm your email first, then save settings.":r.status===400?"That website address was not accepted.":"Could not save settings.";sNote.hidden=false;return;}
        return r.json().catch(function(){return null;});
      }).then(function(j){
        if(!j){done();return;}
        var st=j.subscribed;
        if(st==="pending"||st==="active"){try{localStorage.setItem(SUB_KEY,"1");localStorage.setItem(SUB_ASKED_KEY,"1");}catch(e){}}
        done();
        if(st==="pending")say("Settings saved. Check your inbox to confirm your subscription.");
      }).catch(function(){sNote.textContent="Network error. Try again.";sNote.hidden=false;});
    });
  }
  var REPLIES_VISIBLE=2;
  function clampThreads(){
    section.querySelectorAll(".comment-list > [data-comment]").forEach(function(root){
      var box=root.querySelector(":scope > .comment-children");if(!box)return;
      var kids=Array.prototype.slice.call(box.querySelectorAll(":scope > [data-comment]"));
      var btn=root.querySelector(":scope > .toggle-replies");
      if(kids.length<=REPLIES_VISIBLE){for(var i=0;i<kids.length;i++)kids[i].hidden=false;if(btn)btn.remove();return;}
      var expanded=btn&&btn.getAttribute("data-expanded")==="1";
      var hidden=0;
      for(var j=0;j<kids.length;j++){var hide=!expanded&&j>=REPLIES_VISIBLE;kids[j].hidden=hide;if(hide)hidden++;}
      if(!btn){btn=document.createElement("button");btn.type="button";btn.className="toggle-replies";btn.setAttribute("data-toggle-replies","");
        btn.addEventListener("click",function(){if(btn.getAttribute("data-expanded")==="1")btn.removeAttribute("data-expanded");else btn.setAttribute("data-expanded","1");clampThreads();});
        box.parentNode.insertBefore(btn,box.nextSibling);}
      btn.textContent=expanded?"Show fewer replies":(hidden===1?"Show 1 more reply":"Show "+hidden+" more replies");
    });
  }
  clampThreads();
  paintEntry();
  paintSubRow();
  section.querySelectorAll("[data-comment]").forEach(function(el){paintVotes(el);});
  var sending=false,draftSub=false;
  var sendBtn=form.querySelector('button[type="submit"]');
  form.addEventListener("submit",function(e){
    e.preventDefault();if(sending){say("Sending…");return;}note.hidden=true;
    var bodyText=bodyField.value;
    var siteNow=(siteField&&siteField.value||"").trim()||savedIdentity().website||null;
    // The decision counts only where the box is shown (the modal): an
    // inline submit must never subscribe a reader who never saw the box.
    // draftSub carries a modal decision across email verification.
    var boxShown=!!(subRow&&!subRow.hidden);
    try{localStorage.setItem("bn_comment_identity",JSON.stringify({name:nameField.value,email:emailField.value,website:siteNow||""}));if(boxShown)localStorage.setItem(SUB_ASKED_KEY,"1");paintSubRow();}catch(err){}
    var payload={body:bodyText};
    payload.hp_website=hpField?hpField.value:"";
    payload.form_elapsed_ms=Date.now()-formSeenAt;
    payload.email=emailField.value;payload.author_name=nameField.value;
    if(siteNow)payload.website=siteNow;
    var replyParent=parentField.value||"";
    if(replyParent)payload.parent_id=Number(replyParent);
    var wantSub=subField&&subField.checked&&(boxShown||draftSub);
    if(wantSub){payload.subscribe=true;payload.subscribe_email=emailField.value;}
    var photoNow=savedPhoto();
    var who=(nameField.value||"").trim()||"Someone";
    var tempId="pending-"+Date.now();
    var nowSec=Math.floor(Date.now()/1000);
    // The box resets the instant Send is tapped: no waiting on the API.
    // The reply target is captured above so drafts still repost correctly.
    showInline("","");
    insertApproved({id:tempId,parent_id:replyParent?Number(replyParent):null,author_name:who,body:bodyText,created_at:nowSec,avatar_key:photoNow,website:siteNow},true);
    bodyField.value="";
    sending=true;if(sendBtn)sendBtn.disabled=true;say("Sending…");
    function done(){sending=false;if(sendBtn)sendBtn.disabled=false;}
    function dropPending(){var p=section.querySelector('[data-comment="'+tempId+'"]');if(p)p.remove();}
    fetch(path+"/comments",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}).then(function(r){
      if(r.status===201){
        return r.json().catch(function(){return null;}).then(function(j){
          done();dropPending();
          try{localStorage.removeItem("bn_comment_draft");}catch(e){}
          draftSub=false;
          try{localStorage.setItem(SUB_ASKED_KEY,"1");}catch(e){}
          if(j&&j.comment)insertApproved(j.comment);
          else location.reload();
          var subState=j&&j.comment?j.comment.subscribed:false;
          if(subState==="pending"||subState==="active"){try{localStorage.setItem(SUB_KEY,"1");}catch(e){}}
          say(j&&j.comment&&j.comment.status==="pending"?"Posted — awaiting moderation.":subState==="pending"?"Posted. Check your inbox to confirm your subscription.":"Posted.");
        });
      }
      if(r.status===202){
        return r.json().catch(function(){return null;}).then(function(j){
          done();dropPending();bodyField.value=bodyText;
          try{localStorage.removeItem("bn_comment_draft");}catch(e){}
          say(j&&j.already_posted?"That comment is already live. Check your email to verify this device.":"Check your email for a confirmation link — your comment will post automatically once you confirm.");
        });
      }
      if(r.status===401){
        done();dropPending();bodyField.value=bodyText;
        try{localStorage.setItem("bn_comment_draft",JSON.stringify({name:nameField.value,email:emailField.value,website:siteNow||"",subscribe:!!wantSub,body:bodyText,parent:replyParent}));}catch(e){}
        openDialog();
        var startBody={email:emailField.value,author_name:nameField.value};
        if(siteNow)startBody.website=siteNow;
        if(wantSub){startBody.subscribe=true;startBody.subscribe_email=emailField.value;}
        return fetch(path+"/comments/start",{method:"POST",headers:{"content-type":"application/json"},
          body:JSON.stringify(startBody)}).then(function(r2){
          say(r2.ok?"Check your email for a confirmation link — your draft is saved, then post again.":"Could not start verification. Check the name and email.");});
      }
      return r.json().catch(function(){return null;}).then(function(j){done();dropPending();bodyField.value=bodyText;showInline(replyParent,"");say((j&&j.error)||"Could not post the comment.");});
    }).catch(function(){done();dropPending();bodyField.value=bodyText;showInline(replyParent,"");say("Network error. Try again.");});
  });
  try{
    if(/(^|[?&])verified=1(&|#|$)/.test(location.search+location.hash)){
      var pubMatch=/(^|[?&])published=(\\d+)/.exec(location.search||"");
      var pubCount=pubMatch?Number(pubMatch[2]):0;
      var draft=null;try{draft=JSON.parse(localStorage.getItem("bn_comment_draft")||"null");}catch(e){draft=null;}
      if(pubCount>0){
        try{localStorage.removeItem("bn_comment_draft");}catch(e){}
        showInline("","");
        say(pubCount===1?"Your comment is now live.":"Your "+pubCount+" comments are now live.");
      } else if(draft){if(draft.parent&&!/^\\d+$/.test(draft.parent))draft.parent="";
        nameField.value=draft.name||"";emailField.value=draft.email||"";if(siteField)siteField.value=draft.website||"";if(subField)subField.checked=draft.subscribe!==false;draftSub=!!draft.subscribe;bodyField.value=draft.body||"";
        var rname="";
        if(draft.parent){var pa=section.querySelector('[data-comment="'+draft.parent+'"] .comment-author');if(pa)rname=pa.textContent;}
        showInline(draft.parent||"",rname);
        say("Email confirmed — press Send to publish your comment.");
      } else {showInline("","");say("This device is verified — you can comment now.");}
      try{history.replaceState(null,"",path+"#comments");}catch(e){}
    }
  }catch(e){}
  var KEY="bn_comments_closed",closed=[];
  try{closed=JSON.parse(localStorage.getItem(KEY)||"[]");}catch(e){closed=[];}
  section.querySelectorAll("[data-comment]").forEach(function(el){
    var id=el.getAttribute("data-comment");
    if(el.tagName==="DETAILS"&&closed.indexOf(id)>=0)el.open=false;
    el.addEventListener("toggle",function(){
      try{var c=JSON.parse(localStorage.getItem(KEY)||"[]");var i=c.indexOf(id);
        if(el.open&&i>=0)c.splice(i,1);if(!el.open&&i<0)c.push(id);
        localStorage.setItem(KEY,JSON.stringify(c));}catch(e){}
    });
  });
  var maxId=0;
  section.querySelectorAll("[data-comment]").forEach(function(el){var id=Number(el.getAttribute("data-comment"));if(id>maxId)maxId=id;});
  function depthOf(el){var m=/\\bd([0-1])\\b/.exec(el.className||"");return m?Number(m[1]):0;}
  function authorOf(el){var a=el.querySelector(":scope > summary .comment-author");return a?a.textContent:"this comment";}
  function bumpCount(d){var h=section.querySelector("h2");if(!h)return;var m=/\\(([0-9]+)\\)/.exec(h.textContent);if(m)h.textContent=h.textContent.replace(/ \\([0-9]+\\)/," ("+(Number(m[1])+d)+")");}
  function agoStr(ts){var s=Math.max(0,Math.floor(Date.now()/1000)-Number(ts||0));
    if(s<15)return "just now";if(s<60)return s+" secs ago";
    var m=Math.floor(s/60);if(m<60)return m===1?"1 min ago":m+" mins ago";
    var h=Math.floor(m/60);if(h<24)return h===1?"1 hour ago":h+" hours ago";
    var d=Math.floor(h/24);if(d<7)return d===1?"1 day ago":d+" days ago";
    var w=Math.floor(d/7);if(w<5)return w===1?"1 week ago":w+" weeks ago";
    var mo=Math.floor(d/30);if(mo<12)return mo===1?"1 month ago":mo+" months ago";
    var y=Math.floor(d/365);return y===1?"1 year ago":y+" years ago";}
  function refreshTimes(){section.querySelectorAll("time[data-ts]").forEach(function(t){t.textContent=agoStr(t.getAttribute("data-ts"));});}
  setInterval(refreshTimes,60000);
  function avatarHue(name){var h=0;for(var i=0;i<name.length;i++){h=(h*31+name.charCodeAt(i))>>>0;}return h%360;}
  function applyVoteCounts(id,likes,dislikes){var box=section.querySelector('[data-comment="'+id+'"]');
    if(box&&typeof likes==="number")setVoteCounts(box,likes,typeof dislikes==="number"?dislikes:0);}
  function insertApproved(c,pending){
    if(!c||c.id==null)return;
    var dup=section.querySelector('[data-comment="'+c.id+'"]');
    if(dup){applyVoteCounts(c.id,c.likes,c.dislikes);return;}
    var parentEl=c.parent_id?section.querySelector('[data-comment="'+c.parent_id+'"]'):null;
    var depth=0,replyTo="";
    if(parentEl){var pd=depthOf(parentEl);depth=Math.min(pd+1,1);if(pd>=1)replyTo=authorOf(parentEl);}
    var label=replyTo?'<span class="comment-in-reply">↩ '+escHtml(replyTo)+'</span>':"";
    var nm=((c.author_name||"").trim()||"Someone");
    var hue=(c&&validHue(c.avatar_hue)!=null)?c.avatar_hue:avatarHue(nm);
    var photo=(c&&typeof c.avatar_key==="string"&&c.avatar_key.indexOf("avatars/")===0)?c.avatar_key:null;
    var site=(c&&typeof c.website==="string"&&(c.website.indexOf("http://")===0||c.website.indexOf("https://")===0)&&c.website.indexOf(" ")<0&&c.website.indexOf("<")<0&&c.website.indexOf(">")<0&&c.website.indexOf('"')<0)?c.website:null;
    var iso=new Date((c.created_at||0)*1000).toISOString();
    var avInner=photo?'<img class="comment-avatar" src="/media/'+photo+'" alt="">':'<span class="comment-avatar" style="background:hsl('+hue+',42%,45%)" aria-hidden="true">'+escHtml(nm.charAt(0).toUpperCase())+'</span>';
    var headInner='<span class="comment-head"><span class="comment-author">'+escHtml(nm)+'</span>'+label+'</span>';
    var avHtml=profileAnchor(avInner,site),headHtml=profileAnchor(headInner,site);
    var timeHtml='<time datetime="'+iso+'" data-ts="'+(c.created_at||0)+'" title="'+iso.slice(0,10)+'">'+escHtml(agoStr(c.created_at||0))+'</time>';
    var raw=c.body||"";
    var rawLines=raw.split("\\n");
    var long=raw.length>400||rawLines.length>8,cut=raw.slice(0,400),sp=cut.lastIndexOf(" ");
    if(raw.length>400&&sp>340)cut=cut.slice(0,sp);
    var cutLines=cut.split("\\n");if(cutLines.length>8)cut=cutLines.slice(0,8).join("\\n");
    var bodyHtml=long?'<div class="comment-body" data-full-body hidden>'+escHtml(raw).replace(/\\n/g,"<br>")+' <button class="more-btn" type="button" data-comment-more>Show less</button></div><div class="comment-body" data-excerpt-body>'+escHtml(cut).replace(/\\n/g,"<br>")+'… <button class="more-btn" type="button" data-comment-more>Show more</button></div>':'<div class="comment-body">'+escHtml(raw).replace(/\\n/g,"<br>")+'</div>';
    var likes=typeof c.likes==="number"?c.likes:0,dislikes=typeof c.dislikes==="number"?c.dislikes:0;
    var voteHtml='<button class="vote-btn vote-like" type="button" data-vote-btn="1" aria-pressed="false" aria-label="Like this comment">▲ <span data-like-count>'+likes+'</span></button>'
      +'<button class="vote-btn vote-dislike" type="button" data-vote-btn="-1" aria-pressed="false" aria-label="Dislike this comment">▼ <span data-dislike-count>'+dislikes+'</span></button>';
    var html='<details class="comment d'+depth+(pending?' pending':' fresh')+'" data-comment="'+c.id+'"'+(pending?' data-pending="1"':'')+' open>'
      +(depth>0?'<summary>'+avHtml+headHtml+timeHtml+'</summary>':avHtml+'<summary>'+headHtml+timeHtml+'</summary>')
      +bodyHtml
      +'<div class="comment-actions"><button class="reply-btn" type="button" data-reply-to="'+c.id+'" data-reply-name="'+escHtml(nm)+'">Reply</button>'+voteHtml+'</div></details>';
    var host;
    if(parentEl){host=parentEl.querySelector(":scope > .comment-children")||parentEl.closest(".comment-children");if(!host){host=document.createElement("div");host.className="comment-children";parentEl.appendChild(host);}host.insertAdjacentHTML("beforeend",html);}
    else{host=section.querySelector(".comment-list");host.insertAdjacentHTML(sortMode==="newest"?"afterbegin":"beforeend",html);var empty=section.querySelector(".no-comments");if(empty)empty.remove();}
    var fresh=section.querySelector('[data-comment="'+c.id+'"]');
    if(fresh){var rb=fresh.querySelector("[data-reply-to]");if(rb)wireReply(rb);paintVotes(fresh);}
    if(fresh&&!pending)setTimeout(function(){fresh.classList.remove("fresh");},10000);
    if(!pending){bumpCount(1);if(Number(c.id)>maxId)maxId=Number(c.id);}clampThreads();
  }
  function tombstone(id){
    var el=section.querySelector('[data-comment="'+id+'"]');
    if(!el||el.tagName!=="DETAILS"||el.classList.contains("removed"))return;
    el.classList.add("removed");
    var s=el.querySelector(":scope > summary");if(s)s.innerHTML="<span>Removed by moderator</span>";
    var bb=el.querySelectorAll(":scope > .comment-body");for(var bi=0;bi<bb.length;bi++)bb[bi].remove();
    var r=el.querySelector(":scope > .comment-actions");if(r)r.remove();
    bumpCount(-1);
  }
  var presenceEl=section.querySelector("[data-presence]");
  function showPresence(viewers,writers){
    if(!presenceEl)return;
    var parts=[];
    if(viewers>1)parts.push(viewers+" reading");
    if(writers>0)parts.push((writers>1?writers+" are":writers+" is")+" writing");
    if(!parts.length){presenceEl.hidden=true;return;}
    presenceEl.textContent=parts.join(" · ");presenceEl.hidden=false;
  }
  var ws=null;
  try{ws=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+path+"/comments/watch");}catch(e){ws=null;}
  if(ws){
    ws.onmessage=function(ev){
      var msg=null;try{msg=JSON.parse(ev.data);}catch(e){return;}
      if(!msg||!msg.type)return;
      if(msg.type==="comment-approved"&&msg.comment)insertApproved(msg.comment);
      else if(msg.type==="comment-removed"&&msg.id!=null)tombstone(msg.id);
      else if(msg.type==="comment-votes"&&msg.comment)applyVoteCounts(msg.comment.id,msg.comment.likes,msg.comment.dislikes);
      else if(msg.type==="presence")showPresence(msg.viewers,msg.writers);
    };
    setInterval(function(){
      if(ws.readyState===1&&document.hasFocus&&document.hasFocus()&&document.activeElement===bodyField&&bodyField.value.trim()){
        try{ws.send(JSON.stringify({type:"typing"}));}catch(e){}
      }
    },8000);
  }
  function poll(){
    if(document.hidden)return;
    fetch(path+"/comments?since_id="+maxId,{headers:{accept:"application/json"}}).then(function(r){
      if(!r.ok)return null;return r.json();
    }).then(function(j){
      if(!j||!j.comments||!j.comments.length)return;
      for(var i=0;i<j.comments.length;i++)insertApproved(j.comments[i]);
    }).catch(function(){});
  }
  setInterval(poll,60000);
  document.addEventListener("visibilitychange",function(){if(!document.hidden)poll();});
})();</script>`;

// Server-rendered approved threads plus the reader form. Bodies and names
// are always escaped here; the submit endpoint also rejects angle brackets.
export function renderCommentSection(post: { id: number; slug: string }, rows: CommentRow[]): string {
  const { roots, count } = buildCommentTree(rows);
  const list = roots.length
    ? renderCommentNodes(roots, 0, "")
    : `<p class="no-comments">No comments yet. Start the discussion below.</p>`;
  return `<section class="comments" id="comments" aria-label="Comments" data-comment-section data-comments-path="/${esc(post.slug)}">`
    + `<h2>Comments (${count})</h2>`
    + `<p class="presence" data-presence hidden></p>`
    + `<div data-form-home><form class="comment-form slim" data-comment-form>`
    + `<div class="id-fields"><label>Display name<input type="text" data-field-name maxlength="60" autocomplete="nickname"></label>`
    + `<label>Email<input type="email" data-field-email autocomplete="email"><span class="help">First time? We will email you a confirmation link. Your address is never shown.</span></label>`
    + `<label>Website <span class="help" style="display:inline">optional</span><input type="url" data-field-site maxlength="200" autocomplete="url" placeholder="https://example.com"></label></div>`
    + `<div class="comment-entry"><span class="comment-entry-avatar" data-entry-avatar aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4.2"/><path d="M3.5 21c.6-4.3 4-6.6 8.5-6.6s7.9 2.3 8.5 6.6"/></svg></span>`
    + `<div class="comment-bubble"><textarea data-field-body maxlength="2000" required aria-label="Comment"></textarea></div></div>`
    + `<input type="hidden" data-field-parent value="">`
    + `<span style="display:none" aria-hidden="true"><label>Website<input type="text" data-field-hp tabindex="-1" autocomplete="off"></label></span>`
    + `<label class="subscribe-row" data-subscribe-row hidden><input type="checkbox" data-field-subscribe checked> Email me updates</label>`
    + `<button type="submit">Send</button>`
    + `<p class="form-note" data-form-note hidden></p>`
    + `</form></div>`
    + `<div class="sort-tabs" data-sort-tabs><button type="button" data-sort-tab="newest" class="active">Newest</button><button type="button" data-sort-tab="oldest">Oldest</button><button type="button" data-settings-cog aria-label="Comment settings" title="Comment settings"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22.7 19l-9.1-9.1c.9-2.3.4-5-1.5-6.9-2-2-5-2.4-7.4-1.3L9 6 6 9 1.6 4.7C.4 7.1.9 10.1 2.9 12.1c1.9 1.9 4.6 2.4 6.9 1.5l9.1 9.1c.4.4 1 .4 1.4 0l2.4-2.4c.4-.4.4-1 0-1.4Z"/></svg></button></div>`
    + `<div class="comment-list">${list}</div>`
    + `<dialog class="comment-dialog" data-comment-dialog aria-label="Leave a comment">`
    + `<button type="button" class="dialog-close" data-dialog-close aria-label="Close">×</button>`
    + `</dialog>`
    + `<dialog class="comment-dialog" data-settings-dialog aria-label="Comment settings">`
    + `<button type="button" class="dialog-close" data-settings-close aria-label="Close">×</button>`
    + `<div class="settings-body"><h3>Comment settings</h3>`
    + `<div class="settings-preview"><span data-settings-preview></span><span>How your avatar looks on new comments.</span></div>`
    + `<label>Display name<input type="text" data-settings-name maxlength="60" autocomplete="nickname"></label>`
    + `<label>Website address<input type="url" data-settings-site maxlength="200" autocomplete="url" required></label>`
    + `<label class="subscribe-row"><input type="checkbox" data-settings-subscribe> Email me updates</label>`
    + `<div class="settings-row"><span class="settings-label">Profile photo</span>`
    + `<div class="settings-photo-row"><span data-settings-photo></span><span><button type="button" data-settings-upload>Upload photo</button> <button type="button" data-settings-remove>Remove</button></span></div>`
    + `<input type="file" data-settings-file accept="image/jpeg,image/png,image/webp,image/gif,image/avif" hidden>`
    + `<p class="settings-hint">JPG, PNG, WebP, GIF or AVIF up to 2 MB. Photos appear instantly.</p></div>`
    + `<p class="settings-note" data-settings-note hidden></p>`
    + `<div class="settings-actions"><button type="button" data-settings-cancel>Cancel</button><button type="button" data-settings-save>Save</button></div>`
    + `</div></dialog>`
    + COMMENT_CLIENT_SCRIPT
    + `</section>`;
}

export function renderPost(
  tenant: Tenant,
  post: Post,
  htmlBody: string,
  origin: string,
  adminOrigin: string,
  analyticsConsentRequired = false,
  relatedPosts: Post[] = [],
  isDraftPreview = false,
  commentSection = "",
  turnstileSiteKey = ""
): string {
  const shareUrl = `${origin}/${post.slug}`;
  const shareTitle = post.title;
  const tags = postTags(post);
  const shareRail = `<div class="share-rail" aria-label="Share this post">
    <button class="share-button share-copy" type="button" data-share-copy="${esc(shareUrl)}" data-tooltip="Copy link" aria-label="Copy link"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 9h9v9H9z" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1" fill="none" stroke="currentColor" stroke-width="2"/></svg></button>
    <a class="share-button share-whatsapp" href="https://wa.me/?text=${encodeURIComponent(`${shareTitle} ${shareUrl}`)}" target="_blank" rel="noopener noreferrer" data-tooltip="WhatsApp" aria-label="Share on WhatsApp"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2a9.5 9.5 0 0 0-8.2 14.3L2.5 21.5l5.3-1.3A9.5 9.5 0 1 0 12 2Zm0 17a7.4 7.4 0 0 1-3.8-1l-.3-.2-3.1.8.8-3-.2-.3A7.4 7.4 0 1 1 12 19Zm4.1-5.4c-.2-.1-1.2-.6-1.4-.7-.2-.1-.3-.1-.5.1l-.6.8c-.2.2-.3.2-.5.1a6 6 0 0 1-1.8-1.1 6.7 6.7 0 0 1-1.2-1.5c-.1-.2 0-.3.1-.4l.4-.5c.1-.1.1-.2.2-.4v-.3c0-.1-.5-1.2-.7-1.6-.2-.4-.4-.3-.5-.3h-.4c-.1 0-.4.1-.6.3-.2.2-.8.8-.8 2s.8 2.3 1 2.6c.1.2 1.6 2.5 3.9 3.5 2.3 1 2.3.7 2.7.7.4 0 1.2-.5 1.4-1 .2-.5.2-.9.1-1-.1-.1-.2-.1-.4-.2Z"/></svg></a>
    <a class="share-button share-x" href="https://twitter.com/intent/tweet?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareTitle)}" target="_blank" rel="noopener noreferrer" data-tooltip="X" aria-label="Share on X">𝕏</a>
    <a class="share-button share-facebook" href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}" target="_blank" rel="noopener noreferrer" data-tooltip="Facebook" aria-label="Share on Facebook">f</a>
    <span class="share-more-wrap"><button class="share-button share-more" type="button" aria-expanded="false" aria-label="More sharing options" data-share-more data-tooltip="More" aria-controls="share-more-panel">⋯</button><span class="share-more-panel" hidden data-share-panel><a class="share-button share-telegram" href="https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(shareTitle)}" target="_blank" rel="noopener noreferrer" data-tooltip="Telegram" aria-label="Share on Telegram"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.5 3.5-3.2 16.1c-.2 1.1-.8 1.4-1.6.9l-4.5-3.3-2.2 2.1c-.2.2-.4.4-.8.4l.3-4.6 8.4-7.6c.4-.4-.1-.6-.6-.2L7 13.9l-4.4-1.4c-1-.3-1-1 .2-1.5L20.1 3c.9-.3 1.7.2 1.4.5Z"/></svg></a><a class="share-button share-email" href="mailto:?subject=${encodeURIComponent(shareTitle)}&body=${encodeURIComponent(shareUrl)}" data-tooltip="Email" aria-label="Share by email"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v14H3z" fill="none" stroke="currentColor" stroke-width="2"/><path d="m4 7 8 6 8-6" fill="none" stroke="currentColor" stroke-width="2"/></svg></a><a class="share-button share-linkedin" href="https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}" target="_blank" rel="noopener noreferrer" data-tooltip="LinkedIn" aria-label="Share on LinkedIn">in</a><a class="share-button share-reddit" href="https://www.reddit.com/submit?url=${encodeURIComponent(shareUrl)}&title=${encodeURIComponent(shareTitle)}" target="_blank" rel="noopener noreferrer" data-tooltip="Reddit" aria-label="Share on Reddit"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.2c-3.8 0-6.9 2.3-6.9 5.2s3.1 5.2 6.9 5.2 6.9-2.3 6.9-5.2-3.1-5.2-6.9-5.2Zm-3.1 5.1a1 1 0 1 1 0 2 1 1 0 0 1 0-2Zm6.2 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2ZM9.2 14c.8.7 1.7 1 2.8 1s2-.3 2.8-1l.7.7c-.9.9-2.1 1.4-3.5 1.4s-2.6-.5-3.5-1.4l.7-.7Z"/><path d="m14.1 5.5.8-2.6 2.3.5a1.5 1.5 0 1 0 .2-1l-3-.7a.5.5 0 0 0-.6.4l-1 3.3 1.3.1Z"/></svg></a></span></span>
  </div>`;
  const shareScript = `<script>(function(){var buttons=document.querySelectorAll("[data-share-copy]");buttons.forEach(function(button){button.addEventListener("click",function(){var value=button.getAttribute("data-share-copy")||location.href;var done=function(){button.classList.add("is-copied");button.textContent="✓";setTimeout(function(){button.classList.remove("is-copied");button.textContent="↗"},1400)};if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(value).then(done).catch(function(){})}else{var input=document.createElement("input");input.value=value;document.body.appendChild(input);input.select();try{document.execCommand("copy");done()}catch(e){}input.remove()}})});var more=document.querySelector("[data-share-more]");var panel=document.querySelector("[data-share-panel]");if(more&&panel){more.addEventListener("click",function(){var expanded=more.getAttribute("aria-expanded")==="true";more.setAttribute("aria-expanded",expanded?"false":"true");if(expanded){panel.hidden=true}else{panel.hidden=false;}try{more.blur();}catch(e){}});document.addEventListener("click",function(e){if(!more.contains(e.target)&&!panel.contains(e.target)){panel.hidden=true;more.setAttribute("aria-expanded","false");}});document.addEventListener("keydown",function(e){if(e.key==="Escape"){panel.hidden=true;more.setAttribute("aria-expanded","false");}});}})();</script>`;
  const featuredBlock = post.featured_image_key
    ? `<div class="post-featured-row"><aside>${shareRail}</aside><div><img class="featured-image" src="/media/${esc(post.featured_image_key)}" ${contentAlt(post.title)} width="1200" height="675" style="aspect-ratio:16/9;object-fit:cover"></div></div>`
    : `<div class="share-inline">${shareRail}</div>`;
  const rawDescription = (post.meta_description?.trim() || excerpt(post.body_md, 155) || tenant.description || post.title).slice(0, 155);
  const description = rawDescription;
  const canonical = `${origin}/${post.slug}`;
  const postImage = post.featured_image_key ? `${origin}/media/${post.featured_image_key}` : (tenant.avatar_key ? `${origin}/media/${tenant.avatar_key}` : undefined);
  const authorNameClean = post.author_name && !post.author_name.includes("@") ? post.author_name : tenant.title;
  const breadcrumbs = `<nav class="breadcrumbs" aria-label="Breadcrumb"><a href="/">Home</a> <span aria-hidden="true">›</span> <span aria-current="page" title="${esc(post.title)}">${esc(post.title)}</span></nav>`;
  const relatedBlock = relatedPosts.length
    ? `<section class="related-posts" aria-label="Related posts"><h2>Related posts</h2><div class="blog-cards">${relatedPosts.map((rp) => `<article class="blog-card"><a class="blog-art" href="/${esc(rp.slug)}">${rp.featured_image_key ? `<img src="/media/${esc(rp.featured_image_key)}" ${contentAlt(rp.title)} loading="lazy" width="800" height="450" style="aspect-ratio:16/9;object-fit:cover">` : ""}</a><h3><a href="/${esc(rp.slug)}">${esc(rp.title)}</a></h3><p class="blog-excerpt">${esc(excerpt(rp.body_md, 100))}</p></article>`).join("")}</div></section>`
    : "";
  const proseClass = openingParagraphHasDropCap(htmlBody) ? "prose lead-dropcap" : "prose";
  const draftBand = isDraftPreview
    ? `<div class="draft-band" role="note"><span><strong>Draft preview</strong> — only you and your collaborators can see this page. It is not published.</span><a href="${esc(adminOrigin)}/admin/b/${esc(tenant.public_id)}/edit/${post.id}">Edit in admin</a></div>`
    : "";
  const header = `<hr style="border:none;border-top:1px solid var(--rule);margin:.45rem 0 0">`;
  const article = `<article class="post-page">
    <div class="post-owner-actions"><a class="owner-edit" data-owner-edit hidden href="${esc(adminOrigin)}/admin/b/${esc(tenant.public_id)}/edit/${post.id}" aria-label="Edit post" title="Edit post"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.7 6.3 3 3M4 20l4.2-1 9.9-9.9a2.1 2.1 0 0 0-3-3L5.2 16 4 20Z"/><path d="m13.5 7.5 3 3"/></svg><span class="sr-only">Edit post</span></a></div>
    ${breadcrumbs}
    <h1>${esc(post.title)}</h1>
    <div class="byline">
      <a class="byline-identity" href="/">
        ${
          tenant.avatar_key
            ? `<img class="avatar" src="/media/${esc(tenant.avatar_key)}" alt="">`
            : `<span class="avatar">${monogram(tenant.title)}</span>`
        }
        <div>
          <div class="byline-name">${post.author_visible === 0 ? esc(tenant.title) : `Author: ${esc(post.author_name && !post.author_name.includes("@") ? post.author_name : tenant.title)}`}</div>
          <div class="byline-meta">${post.author_visible !== 0 && post.author_name && !post.author_name.includes("@") && post.author_name !== tenant.title ? `<span class="byline-meta-line">For ${esc(tenant.title)}</span>` : ""}<span class="byline-meta-line">${formatDate(post.created_at)}</span><span class="byline-meta-line">${readingTime(post.body_md)} min read</span></div>
        </div>
      </a>
      ${post.audio_key ? `<audio class="post-audio" data-narration controls preload="none" aria-label="Listen to this article" src="/media/${esc(post.audio_key)}">Your browser does not support audio playback.</audio><button class="post-audio-mobile" type="button" data-narration-mobile aria-label="Play narration"><span aria-hidden="true"><svg class="icon-play" viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg><svg class="icon-pause" viewBox="0 0 24 24" hidden><rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect></svg></span><span class="post-audio-mobile-label">Play</span></button>` : ""}
    </div>
    ${featuredBlock}
    ${tags.length ? `<div class="post-tags" aria-label="Post tags">${tags.map((tag) => `<a href="/tag/${encodeURIComponent(tag)}">#${esc(tag)}</a>`).join("")}</div>` : ""}
    <div class="${proseClass}">${htmlBody}</div>
    ${subscribeBox(tenant, turnstileSiteKey)}
    ${relatedBlock}
    ${commentSection}
    <a class="backlink" href="/">&larr; All posts</a>
  </article>`;

  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: origin + "/" },
      { "@type": "ListItem", position: 2, name: post.title, item: canonical },
    ],
  };
  const blogPostingJsonLd: any = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description,
    url: canonical,
    mainEntityOfPage: canonical,
    datePublished: new Date(post.created_at * 1000).toISOString(),
    dateModified: new Date((post.updated_at || post.created_at) * 1000).toISOString(),
    author: { "@type": "Person", name: authorNameClean, url: origin + "/" },
    publisher: {
      "@type": "Organization",
      name: tenant.title,
      logo: tenant.avatar_key ? { "@type": "ImageObject", url: `${origin}/media/${tenant.avatar_key}` } : undefined,
    },
    image: postImage ? { "@type": "ImageObject", url: postImage } : undefined,
    keywords: tags.length ? tags.join(", ") : undefined,
    articleSection: tags[0] || undefined,
  };
  return shell({
    tenant,
    pageTitle: `${post.title} — ${tenant.title}`,
    description,
    canonical,
    promoContext: "page",
    ownerEdit: { href: `${adminOrigin}/admin/b/${tenant.public_id}/edit/${post.id}`, dataAttr: "owner-edit", label: "Edit post" },
    homeControl: true,
    ogType: "article",
    analyticsConsentRequired,
    noindex: isDraftPreview ? true : undefined,
    image: postImage,
    imageAlt: post.featured_image_key ? post.title : tenant.title,
    publishedAt: post.created_at,
    modifiedAt: post.updated_at,
    tags,
    jsonLd: [blogPostingJsonLd, breadcrumbJsonLd],
    body: draftBand + header + article + shareScript + (htmlBody.includes("tweet-embed") ? tweetEmbedScript : "") + `<script>(function(){var link=document.querySelector("[data-owner-edit]");if(!link)return;var path="/_blognice/edit-link?tenant=${encodeURIComponent(tenant.public_id)}&post=${post.id}";function check(url){return fetch(url,{credentials:"include",headers:{accept:"application/json"}}).then(function(response){if(!response.ok)throw new Error();return response.json()}).then(function(data){if(data.url){link.href=data.url;link.hidden=false;return true}})}check(path).catch(function(){if(location.origin!==${JSON.stringify(adminOrigin)})check(${JSON.stringify(adminOrigin)}+path).catch(function(){})})})();</script>` + (post.audio_key ? `<script>(function(){var audio=document.querySelector("audio[data-narration]");if(!audio)return;audio.preservesPitch=true;audio.defaultPlaybackRate=.88;audio.playbackRate=.88;var started=false,completed=false;audio.addEventListener("play",function(){if(started)return;started=true;if(window.__blogniceEvent)window.__blogniceEvent("audio_start",location.pathname)});audio.addEventListener("ended",function(){if(completed)return;completed=true;if(window.__blogniceEvent)window.__blogniceEvent("audio_complete",location.pathname)});var btn=document.querySelector("[data-narration-mobile]");if(btn){var label=btn.querySelector(".post-audio-mobile-label");var iconPlay=btn.querySelector(".icon-play");var iconPause=btn.querySelector(".icon-pause");function sync(){var paused=audio.paused||audio.ended;if(label)label.textContent=paused?"Play":"Pause";if(iconPlay)iconPlay.hidden=!paused;if(iconPause)iconPause.hidden=paused;btn.setAttribute("aria-label",paused?"Play narration":"Pause narration");}btn.addEventListener("click",function(){if(audio.paused){audio.play().catch(function(){});}else{audio.pause();}});audio.addEventListener("play",sync);audio.addEventListener("pause",sync);audio.addEventListener("ended",sync);sync();}})();</script>` : ""),
    showMasthead: false,
  });
}

export function renderNotFound(tenant: Tenant | null, analyticsConsentRequired = false): string {
  const title = tenant ? tenant.title : "blognice";
  const body = `<article>
    <h1>Not found</h1>
    <div class="prose"><p>That page doesn't exist.</p></div>
    ${tenant ? `<a class="backlink" href="/">&larr; All posts</a>` : ""}
  </article>`;
  if (!tenant) {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>blognice</title><style>${STYLES}</style></head>
<body><div class="wrap"><article><h1>No blog here yet</h1>
<div class="prose"><p>This domain isn't connected to a blognice site.</p></div>
</article></div></body></html>`;
  }
  return shell({
    tenant,
    pageTitle: `Not found — ${title}`,
    description: "Page not found",
    canonical: "",
    analyticsConsentRequired,
    body,
  });
}
