CREATE TABLE campaigns (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), brand_id uuid NOT NULL,
 brand_version_id uuid NOT NULL, brief text NOT NULL,
 period_start date NOT NULL, period_end date NOT NULL CHECK(period_end>=period_start),
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(brand_id,brand_version_id) REFERENCES brand_versions(brand_id,id),
 UNIQUE(brand_id,id)
);
CREATE TABLE campaign_destinations (
 brand_id uuid NOT NULL, campaign_id uuid NOT NULL, destination_id uuid NOT NULL,
 PRIMARY KEY(campaign_id,destination_id),
 FOREIGN KEY(brand_id,campaign_id) REFERENCES campaigns(brand_id,id),
 FOREIGN KEY(brand_id,destination_id) REFERENCES destinations(brand_id,id)
);
CREATE TABLE requests (
 principal_id uuid NOT NULL, operation text NOT NULL, idempotency_key uuid NOT NULL,
 payload_hash text NOT NULL, brand_id uuid NOT NULL, result_ref uuid NOT NULL,
 PRIMARY KEY(principal_id,operation,idempotency_key),
 FOREIGN KEY(brand_id,result_ref) REFERENCES campaigns(brand_id,id)
);
CREATE TABLE audit_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid NOT NULL,
 action text NOT NULL, entity_id uuid NOT NULL, correlation_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), details jsonb NOT NULL
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON audit_events
 FOR EACH ROW EXECUTE FUNCTION reject_change();
