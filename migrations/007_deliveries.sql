CREATE TABLE schedule_requests (
 brand_id uuid NOT NULL, campaign_id uuid NOT NULL, request_id uuid NOT NULL,
 actor_id uuid NOT NULL, payload_hash text NOT NULL, plan jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(brand_id,request_id),
 FOREIGN KEY(brand_id,campaign_id) REFERENCES campaigns(brand_id,id)
);
ALTER TABLE approvals ADD UNIQUE(brand_id,version_id,id);
CREATE TABLE deliveries (
 id uuid PRIMARY KEY, brand_id uuid NOT NULL, post_id uuid NOT NULL,
 version_id uuid NOT NULL, approval_id uuid NOT NULL, request_id uuid NOT NULL,
 request_key text NOT NULL, scheduled_at timestamptz, timezone text NOT NULL DEFAULT 'Europe/Paris',
 confirmed_by uuid NOT NULL, confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 status text NOT NULL CHECK(status IN ('pending','submitting','uncertain','draft','scheduled','published','failed','cancelled','diverged')),
 remote_id uuid, error_code text, checked_at timestamptz,
 UNIQUE(brand_id,request_id,post_id),
 FOREIGN KEY(brand_id,request_id) REFERENCES schedule_requests(brand_id,request_id),
 FOREIGN KEY(brand_id,post_id,version_id) REFERENCES post_versions(brand_id,post_id,id),
 FOREIGN KEY(brand_id,version_id,approval_id) REFERENCES approvals(brand_id,version_id,id)
);
CREATE UNIQUE INDEX one_active_delivery ON deliveries(post_id) WHERE status NOT IN ('failed','cancelled');
CREATE UNIQUE INDEX one_delivery_key ON deliveries(request_key) WHERE status NOT IN ('failed','cancelled');
CREATE TABLE simulated_accounts (
 brand_id uuid REFERENCES brands, integration_id text, network text NOT NULL, account_type text, account_id text, name text,
 PRIMARY KEY(brand_id,integration_id)
);
CREATE TABLE simulated_media (
 brand_id uuid REFERENCES brands, sha256 text, PRIMARY KEY(brand_id,sha256)
);
CREATE TABLE simulated_calendar (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), brand_id uuid NOT NULL REFERENCES brands,
 delivery_id uuid NOT NULL, payload jsonb NOT NULL, state text NOT NULL
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON schedule_requests
 FOR EACH ROW EXECUTE FUNCTION reject_change();
ALTER TABLE deliveries ADD UNIQUE (brand_id,post_id,id);
CREATE TABLE delivery_replays (
 brand_id uuid, request_id uuid, post_id uuid, delivery_id uuid NOT NULL,
 PRIMARY KEY(brand_id,request_id,post_id),
 FOREIGN KEY(brand_id,request_id) REFERENCES schedule_requests(brand_id,request_id),
 FOREIGN KEY(brand_id,post_id,delivery_id) REFERENCES deliveries(brand_id,post_id,id)
);
