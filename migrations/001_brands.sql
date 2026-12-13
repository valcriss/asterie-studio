CREATE TABLE brands (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 slug text UNIQUE NOT NULL, name text NOT NULL, timezone text NOT NULL DEFAULT 'Europe/Paris'
);
CREATE TABLE brand_versions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 brand_id uuid NOT NULL REFERENCES brands, number integer NOT NULL CHECK(number>0),
 charter text NOT NULL, UNIQUE(brand_id,number), UNIQUE(brand_id,id)
);
CREATE FUNCTION reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Historique immuable'; END $$;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON brand_versions
 FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TABLE destinations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 brand_id uuid NOT NULL REFERENCES brands,
 network text NOT NULL CHECK(network IN ('facebook','instagram')),
 postiz_integration_id text NOT NULL, enabled boolean NOT NULL DEFAULT false,
 UNIQUE(brand_id,network), UNIQUE(brand_id,id)
);
