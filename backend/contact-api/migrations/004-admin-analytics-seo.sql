-- 004 — Administration du site : FAQ, statistiques de fréquentation, audits SEO, auteurs des modifications.
-- Strictement additive et rejouable : aucune donnée existante modifiée ni supprimée.
-- À appliquer par le propriétaire (vitrine_owner) APRÈS sauvegarde, puis sql/site-role-grants.sql.
-- Le code est compatible avec une base non migrée : les modules concernés affichent « migration 004 requise ».

-- 1. Collection `faq` dans le CMS (contrainte de collection élargie, valeurs existantes inchangées).
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT conname FROM pg_constraint
            WHERE conrelid = 'cms.entries'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) LIKE '%collection%' AND pg_get_constraintdef(oid) NOT LIKE '%faq%'
              AND pg_get_constraintdef(oid) NOT LIKE '%file_id%'
  LOOP
    EXECUTE format('ALTER TABLE cms.entries DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entries_collection_v2') THEN
    ALTER TABLE cms.entries ADD CONSTRAINT entries_collection_v2
      CHECK (collection IN ('pages','realisations','services','saas','formations','forms','media','faq'));
  END IF;
END $$;

-- 2. Nom affiché des auteurs (l'audit ne conserve que l'identité technique issuer#sub).
CREATE TABLE IF NOT EXISTS cms.actors (
  actor        text PRIMARY KEY,
  name         text,
  email        text,
  last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- 3. Statistiques du site public : événements anonymes (ni IP, ni cookie, ni agent utilisateur complet).
CREATE SCHEMA IF NOT EXISTS analytics;
CREATE TABLE IF NOT EXISTS analytics.events (
  id             uuid PRIMARY KEY,                       -- fourni par le navigateur : un renvoi n'est jamais compté deux fois
  received_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  occurred_at    timestamptz NOT NULL,
  session_id     uuid NOT NULL,                          -- aléatoire, propre à l'onglet (sessionStorage)
  visitor_day    text NOT NULL CHECK (visitor_day ~ '^[0-9a-f]{32}$'), -- empreinte journalière non réversible
  type           text NOT NULL CHECK (type IN ('page_view','engagement','cta_click','contact_click','outbound_click','download','form_start','form_submit','form_error')),
  path           text NOT NULL CHECK (length(path) <= 300),
  page_type      text NOT NULL,
  item           text,
  source_type    text NOT NULL CHECK (source_type IN ('direct','search','social','referral','campaign','internal','unknown')),
  source_name    text,
  utm_source     text, utm_medium text, utm_campaign text, utm_term text, utm_content text,
  device         text NOT NULL CHECK (device IN ('desktop','mobile','tablet','unknown')),
  browser        text NOT NULL,
  os             text NOT NULL,
  is_returning   boolean,
  duration_ms    integer CHECK (duration_ms IS NULL OR duration_ms BETWEEN 0 AND 86400000),
  target         text,
  label          text
);
CREATE INDEX IF NOT EXISTS events_by_time ON analytics.events (occurred_at);
CREATE INDEX IF NOT EXISTS events_by_session ON analytics.events (session_id, occurred_at);
-- Événements écartés (robots, développement, invalides) : comptage seulement, pour la fiabilité de la collecte.
CREATE TABLE IF NOT EXISTS analytics.rejections (
  day    date NOT NULL,
  reason text NOT NULL,
  count  integer NOT NULL DEFAULT 0,
  PRIMARY KEY (day, reason)
);

-- 4. Audits SEO internes (analyses réelles des pages servies) et historique.
CREATE SCHEMA IF NOT EXISTS seo;
CREATE TABLE IF NOT EXISTS seo.audits (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at  timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  status      text NOT NULL CHECK (status IN ('running','done','failed')),
  scope       text NOT NULL CHECK (scope IN ('site','page')),
  target      text,
  base_url    text NOT NULL,
  actor       text,
  score       integer,
  pages       integer,
  counts      jsonb,
  site_issues jsonb,
  error       text
);
CREATE INDEX IF NOT EXISTS audits_by_date ON seo.audits (started_at DESC);
CREATE TABLE IF NOT EXISTS seo.audit_pages (
  audit_id    uuid NOT NULL REFERENCES seo.audits(id),
  url         text NOT NULL,
  path        text NOT NULL,
  status_code integer,
  score       integer NOT NULL,
  issues      jsonb NOT NULL,
  passed      jsonb NOT NULL,
  metrics     jsonb NOT NULL,
  PRIMARY KEY (audit_id, url)
);
