ALTER TABLE assets DROP CONSTRAINT assets_kind_check,
 ADD CHECK(kind IN ('reference','source','logo','render'));
CREATE TABLE portraits (
 asset_id uuid PRIMARY KEY, brand_id uuid NOT NULL,
 source_id uuid NOT NULL, brand_version_id uuid NOT NULL,
 principal_id uuid NOT NULL, request_id uuid NOT NULL, payload_hash text NOT NULL,
 spec jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(brand_id,principal_id,request_id),
 FOREIGN KEY(brand_id,asset_id) REFERENCES assets(brand_id,id),
 FOREIGN KEY(brand_id,source_id) REFERENCES assets(brand_id,id),
 FOREIGN KEY(brand_id,brand_version_id) REFERENCES brand_versions(brand_id,id)
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON portraits
 FOR EACH ROW EXECUTE FUNCTION reject_change();
