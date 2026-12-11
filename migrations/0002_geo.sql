-- Coarse visitor geography, taken server-side from Cloudflare's request.cf (country, region, city).
-- Never an IP address, coordinates, postal code, timezone, ASN or any other identifier.
-- Nullable: older rows, local development and requests without geolocation have NULL.
ALTER TABLE events ADD COLUMN country TEXT;
ALTER TABLE events ADD COLUMN region TEXT;
ALTER TABLE events ADD COLUMN city TEXT;
ALTER TABLE requests ADD COLUMN country TEXT;
ALTER TABLE requests ADD COLUMN region TEXT;
ALTER TABLE requests ADD COLUMN city TEXT;
