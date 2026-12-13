CREATE TABLE uploads (
 id uuid PRIMARY KEY, brand_id uuid NOT NULL REFERENCES brands,
 principal_id uuid NOT NULL, request_id uuid NOT NULL,
 sha256 text NOT NULL CHECK(length(sha256)=64),
 width integer NOT NULL CHECK(width>0), height integer NOT NULL CHECK(height>0),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '1 hour',
 UNIQUE(brand_id,id), UNIQUE(principal_id,request_id)
);
CREATE TABLE assets (
 id uuid PRIMARY KEY, brand_id uuid NOT NULL REFERENCES brands,
 storage_key uuid NOT NULL UNIQUE, kind text NOT NULL CHECK(kind IN ('reference','source','logo')),
 review_state text NOT NULL DEFAULT 'pending' CHECK(review_state IN ('pending','approved','rejected')),
 principal_id uuid NOT NULL, request_id uuid NOT NULL,
 UNIQUE(brand_id,id), UNIQUE(principal_id,request_id),
 FOREIGN KEY(brand_id,storage_key) REFERENCES uploads(brand_id,id)
);
CREATE INDEX references_by_brand ON assets(brand_id,review_state,kind,id);
CREATE TRIGGER immutable BEFORE UPDATE ON uploads FOR EACH ROW EXECUTE FUNCTION reject_change();
ALTER TABLE brand_versions ADD COLUMN logo_asset_id uuid,
 ADD FOREIGN KEY (brand_id,logo_asset_id) REFERENCES assets(brand_id,id);
