-- LOT 07 — CMS du site vitrine dans la base Vitrine dédiée (prodigital_vitrine).
--
-- Reprend le modèle Core (cms.entries : collection, slug, ordre, brouillon / version publiée, médias)
-- en conservant les identifiants d'origine, et ajoute :
--   * révisions immuables : publier crée une révision ; restaurer crée une NOUVELLE révision ;
--   * version d'entrée pour If-Match (conflit sur révision dépassée) ;
--   * fichiers avec empreinte SHA-256, ALT et type conservés ; lecture publique seulement via
--     une entrée « media » publiée et non archivée ;
--   * journal d'audit append-only ; marqueurs de reprise pour la copie depuis Core.
-- Une seule organisation par backend (CMS_ORGANIZATION), stockée sur chaque ligne pour le contrôle serveur.

CREATE SCHEMA IF NOT EXISTS cms;

CREATE TABLE IF NOT EXISTS cms.files (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization  text NOT NULL CHECK (organization ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  name          text NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  media_type    text NOT NULL CHECK (media_type ~ '^[a-z]+/[a-z0-9.+-]+$'),
  size_bytes    bigint NOT NULL CHECK (size_bytes >= 0),
  sha256        text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  -- Chemin relatif dans MEDIA_DIR, dérivé de l'empreinte (jamais d'un nom fourni par un client).
  storage_key   text NOT NULL CHECK (storage_key ~ '^[0-9a-f]{2}/[0-9a-f]{64}$'),
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by    text,
  archived_at   timestamptz
);
CREATE INDEX IF NOT EXISTS files_by_sha ON cms.files (organization, sha256);

CREATE TABLE IF NOT EXISTS cms.entries (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization          text NOT NULL CHECK (organization ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  collection            text NOT NULL CHECK (collection IN ('pages','realisations','services','saas','formations','forms','media')),
  slug                  text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,119}$'),
  sort_order            integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 100000),
  draft                 jsonb NOT NULL CHECK (jsonb_typeof(draft) = 'object' AND octet_length(draft::text) <= 262144),
  file_id               uuid REFERENCES cms.files(id),
  -- Révision actuellement publiée (NULL : rien sur le site).
  published_revision_id uuid,
  published_at          timestamptz,
  published_by          text,
  archived_at           timestamptz,
  -- Incrémentée à chaque modification : valeur de l'ETag / If-Match.
  version               bigint NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at            timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at            timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by            text,
  updated_by            text,
  UNIQUE (organization, collection, slug),
  CHECK ((collection = 'media') = (file_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS entries_by_collection ON cms.entries (organization, collection, sort_order, slug);

CREATE TABLE IF NOT EXISTS cms.revisions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id        uuid NOT NULL REFERENCES cms.entries(id),
  number          integer NOT NULL CHECK (number >= 1),
  content         jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  content_sha256  text NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  -- import : version publiée reprise de Core ; publish : publication ; restore : restauration d'une révision antérieure.
  kind            text NOT NULL CHECK (kind IN ('import', 'publish', 'restore')),
  restored_from   uuid REFERENCES cms.revisions(id),
  created_at      timestamptz NOT NULL DEFAULT clock_timestamp(),
  created_by      text,
  UNIQUE (entry_id, number),
  CHECK ((kind = 'restore') = (restored_from IS NOT NULL))
);

DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_constraint WHERE conname = 'entries_published_revision_fk') THEN
    ALTER TABLE cms.entries ADD CONSTRAINT entries_published_revision_fk
      FOREIGN KEY (published_revision_id) REFERENCES cms.revisions(id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS cms.audit (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at           timestamptz NOT NULL DEFAULT clock_timestamp(),
  organization text NOT NULL,
  -- Identité technique (issuer + subject) : jamais de nom ni d'e-mail.
  actor        text NOT NULL,
  action       text NOT NULL,
  entry_id     uuid,
  revision_id  uuid,
  file_id      uuid,
  correlation_id uuid,
  detail       jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS audit_by_entry ON cms.audit (entry_id, at);

-- Copie depuis Core : marqueur de reprise par lot et manifeste des fichiers.
CREATE TABLE IF NOT EXISTS cms.import_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source        text NOT NULL,
  organization  text NOT NULL,
  started_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at   timestamptz,
  -- Dernière entrée copiée (created_at, id) : la reprise repart après ce point.
  cursor_at     timestamptz,
  cursor_id     uuid,
  copied        integer NOT NULL DEFAULT 0,
  skipped       integer NOT NULL DEFAULT 0,
  report        jsonb
);
CREATE TABLE IF NOT EXISTS cms.import_files (
  run_id        uuid NOT NULL REFERENCES cms.import_runs(id),
  file_id       uuid NOT NULL,
  source_key    text NOT NULL,
  sha256        text NOT NULL,
  size_bytes    bigint NOT NULL,
  verified      boolean NOT NULL,
  recorded_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (run_id, file_id)
);

-- Révisions et audit : append-only, même pour le propriétaire.
CREATE OR REPLACE FUNCTION cms.append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% est en ajout seul.', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$;
DROP TRIGGER IF EXISTS revisions_append_only ON cms.revisions;
CREATE TRIGGER revisions_append_only BEFORE UPDATE OR DELETE ON cms.revisions
  FOR EACH ROW EXECUTE FUNCTION cms.append_only();
DROP TRIGGER IF EXISTS audit_append_only ON cms.audit;
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON cms.audit
  FOR EACH ROW EXECUTE FUNCTION cms.append_only();

-- Identité d'un fichier (empreinte, type, clé de stockage) figée après création.
CREATE OR REPLACE FUNCTION cms.files_identity() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.sha256 <> OLD.sha256 OR NEW.storage_key <> OLD.storage_key
     OR NEW.media_type <> OLD.media_type OR NEW.size_bytes <> OLD.size_bytes OR NEW.organization <> OLD.organization THEN
    RAISE EXCEPTION 'Identité d''un fichier non modifiable (%).', OLD.id USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS files_identity ON cms.files;
CREATE TRIGGER files_identity BEFORE UPDATE ON cms.files FOR EACH ROW EXECUTE FUNCTION cms.files_identity();

-- Identifiant, organisation et collection d'une entrée figés ; version et horodatage tenus par la base.
CREATE OR REPLACE FUNCTION cms.entries_touch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.organization <> OLD.organization OR NEW.collection <> OLD.collection THEN
    RAISE EXCEPTION 'Identité d''une entrée non modifiable (%).', OLD.id USING ERRCODE = 'insufficient_privilege';
  END IF;
  NEW.version := OLD.version + 1;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS entries_touch ON cms.entries;
CREATE TRIGGER entries_touch BEFORE UPDATE ON cms.entries FOR EACH ROW EXECUTE FUNCTION cms.entries_touch();
