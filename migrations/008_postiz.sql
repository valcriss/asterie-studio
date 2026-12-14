-- Les identifiants Postiz ne sont pas des UUID. Les envois antérieurs sont tous simulés.
ALTER TABLE deliveries ALTER COLUMN remote_id TYPE text;
ALTER TABLE deliveries ADD COLUMN simulation boolean NOT NULL DEFAULT true;
