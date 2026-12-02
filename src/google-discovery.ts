// Google discovery features for tenant blogs:
//
// - Search Console verification: owners claim their blog as a Search
//   Console property (HTML-tag method) so they can see Google's Search
//   generative-AI reporting for it. They paste the token (or the whole
//   meta tag Google shows them); only the token is stored, and it renders
//   as a meta tag in the blog's <head>.
// - Favorites: Google's "Add to favorites" button (the merged Preferred
//   Sources / Follows signal). Readers who favorite a blog are more
//   likely to see it badged in AI Mode / AI Overviews. Owner opt-in,
//   because the embed loads a Google script on the blog.

const TOKEN_RE = /^[A-Za-z0-9_-]{20,128}$/;
const META_TAG_RE = /<meta[^>]+name=["']google-site-verification["'][^>]*>/i;
const CONTENT_RE = /content=["']([^"']+)["']/i;

export function normalizeGoogleSiteVerification(raw: unknown): { token: string; error: string | null } {
  if (raw == null) return { token: "", error: null };
  let value = String(raw).trim();
  if (!value) return { token: "", error: null };
  // Owners commonly paste the whole tag Google gives them; keep the token.
  if (/^<meta/i.test(value)) {
    const tag = value.match(META_TAG_RE)?.[0] || "";
    value = tag.match(CONTENT_RE)?.[1]?.trim() || "";
  }
  if (!TOKEN_RE.test(value)) {
    return { token: "", error: "Google verification must be the token from the HTML tag (letters, numbers, - and _), or the whole tag." };
  }
  return { token: value, error: null };
}

function attrEscape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function googleVerificationMeta(token: string): string {
  const value = String(token || "").trim();
  if (!value) return "";
  return `<meta name="google-site-verification" content="${attrEscape(value)}">`;
}

export function favoritesButtonHtml(enabled: unknown): string {
  if (!enabled) return "";
  return `<div class="favorites-btn"><script async src="https://news.google.com/swg/js/v1/publisher.js"></script><div google-add-preferred-source-btn></div></div>`;
}
