CREATE TABLE jobs (
 id uuid PRIMARY KEY, brand_id uuid NOT NULL, campaign_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('text','image')),
 input jsonb NOT NULL, prerequisite_id uuid,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','blocked','failed','succeeded')),
 attempt integer NOT NULL DEFAULT 0, available_at timestamptz NOT NULL DEFAULT now(),
 lease_until timestamptz, deadline timestamptz, lease_token_hash text, holder uuid,
 result jsonb, error_code text,
 prerequisite_kind text GENERATED ALWAYS AS ('text'::text) STORED,
 UNIQUE(brand_id,campaign_id,id,kind), UNIQUE(prerequisite_id),
 FOREIGN KEY(brand_id,campaign_id) REFERENCES campaigns(brand_id,id),
 FOREIGN KEY(brand_id,campaign_id,prerequisite_id,prerequisite_kind) REFERENCES jobs(brand_id,campaign_id,id,kind),
 CHECK((kind='text')=(prerequisite_id IS NULL)),
 CHECK(state<>'running' OR (lease_until IS NOT NULL AND holder IS NOT NULL AND lease_token_hash IS NOT NULL))
);
CREATE INDEX job_queue ON jobs(brand_id,kind,state,available_at);
CREATE UNIQUE INDEX one_runner ON jobs(brand_id,kind) WHERE state='running';
CREATE TABLE engine_pauses (
 brand_id uuid REFERENCES brands, kind text, code text NOT NULL, PRIMARY KEY(brand_id,kind)
);
CREATE TABLE job_requests (
 brand_id uuid REFERENCES brands, principal_id uuid, operation text, request_id uuid,
 digest text NOT NULL, response jsonb NOT NULL,
 PRIMARY KEY(brand_id,principal_id,operation,request_id)
);
