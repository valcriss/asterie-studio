ALTER TABLE destinations
 ADD COLUMN account_type text,
 ADD COLUMN account_id text,
 ADD COLUMN display_name text,
 ADD CHECK (account_type IS NULL OR
   (network='facebook' AND account_type='page') OR
   (network='instagram' AND account_type='instagram_account'));

CREATE TABLE topics (
 id uuid PRIMARY KEY, brand_id uuid NOT NULL, campaign_id uuid NOT NULL,
 position integer NOT NULL CHECK(position BETWEEN 1 AND 3), angle text NOT NULL,
 image_job_id uuid NOT NULL UNIQUE, image_kind text GENERATED ALWAYS AS ('image'::text) STORED, FOREIGN KEY(brand_id,campaign_id,image_job_id,image_kind) REFERENCES jobs(brand_id,campaign_id,id,kind),
 UNIQUE(campaign_id,position), UNIQUE(brand_id,campaign_id,id),
 FOREIGN KEY(brand_id,campaign_id) REFERENCES campaigns(brand_id,id)
);
CREATE TABLE posts (
 id uuid PRIMARY KEY, brand_id uuid NOT NULL, campaign_id uuid NOT NULL,
 topic_id uuid NOT NULL, destination_id uuid NOT NULL, current_version_id uuid NOT NULL,
 UNIQUE(topic_id,destination_id), UNIQUE(brand_id,id),
 FOREIGN KEY(brand_id,campaign_id,topic_id) REFERENCES topics(brand_id,campaign_id,id),
 FOREIGN KEY(campaign_id,destination_id) REFERENCES campaign_destinations(campaign_id,destination_id)
);
CREATE TABLE post_versions (
 id uuid PRIMARY KEY, brand_id uuid NOT NULL, post_id uuid NOT NULL,
 number integer NOT NULL CHECK(number>0), caption text NOT NULL CHECK(length(btrim(caption))>0),
 destination jsonb NOT NULL, content_hash text NOT NULL CHECK(length(content_hash)=64),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(post_id,number), UNIQUE(brand_id,post_id,id), UNIQUE(brand_id,id,content_hash), UNIQUE(brand_id,id),
 FOREIGN KEY(brand_id,post_id) REFERENCES posts(brand_id,id)
);
ALTER TABLE posts ADD FOREIGN KEY(brand_id,id,current_version_id)
 REFERENCES post_versions(brand_id,post_id,id) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE version_assets (
 brand_id uuid NOT NULL, version_id uuid NOT NULL, asset_id uuid NOT NULL REFERENCES portraits,
 position integer NOT NULL CHECK(position>0),
 PRIMARY KEY(version_id,position), UNIQUE(version_id,asset_id),
 FOREIGN KEY(brand_id,version_id) REFERENCES post_versions(brand_id,id),
 FOREIGN KEY(brand_id,asset_id) REFERENCES assets(brand_id,id)
);
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON post_versions FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON version_assets FOR EACH ROW EXECUTE FUNCTION reject_change();
CREATE TABLE approvals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), brand_id uuid NOT NULL, version_id uuid NOT NULL,
 actor_id uuid NOT NULL, approved_hash text NOT NULL, approved_at timestamptz NOT NULL DEFAULT now(),
 revoked_at timestamptz,
 FOREIGN KEY(brand_id,version_id,approved_hash) REFERENCES post_versions(brand_id,id,content_hash)
);
CREATE UNIQUE INDEX one_approval ON approvals(version_id) WHERE revoked_at IS NULL;
CREATE TABLE editorial_requests (
 brand_id uuid REFERENCES brands, actor_id uuid, operation text, request_id uuid,
 digest text NOT NULL, response jsonb NOT NULL,
 PRIMARY KEY(brand_id,actor_id,operation,request_id)
);

CREATE FUNCTION revoke_on_destination_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE approvals a SET revoked_at=clock_timestamp()
 FROM posts p WHERE p.destination_id=OLD.id
 AND p.current_version_id=a.version_id AND a.revoked_at IS NULL;
 RETURN NEW;
END $$;
CREATE TRIGGER destination_changed AFTER UPDATE ON destinations
 FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
 EXECUTE FUNCTION revoke_on_destination_change();
