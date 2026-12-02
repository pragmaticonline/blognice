-- Search & discovery: Google Favorites opt-in + Search Console verification.
ALTER TABLE tenants ADD COLUMN favorites_enabled INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tenants ADD COLUMN google_site_verification TEXT NOT NULL DEFAULT '';
