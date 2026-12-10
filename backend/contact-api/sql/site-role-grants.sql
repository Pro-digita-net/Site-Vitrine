-- Droits minimaux du rôle applicatif du backend Vitrine (`site_vitrine`), base dédiée `prodigital_vitrine`.
-- À exécuter par le propriétaire, après `npm run migrate` et après avoir créé le rôle
-- (voir sql/vitrine-database.sql) :
--   psql "$URL_PROPRIETAIRE" -v ON_ERROR_STOP=1 -f sql/site-role-grants.sql
--
-- Demandes : enregistrer et suivre la livraison ; jamais modifier ni supprimer une demande ou un reçu.
-- CMS : rédiger, publier, archiver ; révisions, audit et identité des fichiers en ajout seul (triggers).
-- Aucune suppression nulle part, aucun accès aux schémas de migration.

GRANT USAGE ON SCHEMA site TO site_vitrine;
GRANT SELECT, INSERT ON site.contact_submissions TO site_vitrine;
GRANT SELECT, INSERT, UPDATE ON site.contact_operations TO site_vitrine;
GRANT SELECT, INSERT ON site.contact_events TO site_vitrine;
GRANT SELECT, INSERT ON site.delivery_receipts TO site_vitrine;

GRANT USAGE ON SCHEMA cms TO site_vitrine;
GRANT SELECT, INSERT, UPDATE ON cms.entries TO site_vitrine;
GRANT SELECT, INSERT, UPDATE ON cms.files TO site_vitrine;
GRANT SELECT, INSERT ON cms.revisions TO site_vitrine;
GRANT SELECT, INSERT ON cms.audit TO site_vitrine;
GRANT SELECT, INSERT, UPDATE ON cms.import_runs TO site_vitrine;
GRANT SELECT, INSERT ON cms.import_files TO site_vitrine;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA site, cms TO site_vitrine;

-- Migration 004 : auteurs, statistiques (ajout seul, aucune suppression), audits SEO.
DO $$ BEGIN
  IF to_regclass('cms.actors') IS NOT NULL THEN
    GRANT SELECT, INSERT, UPDATE ON cms.actors TO site_vitrine;
    GRANT USAGE ON SCHEMA analytics, seo TO site_vitrine;
    GRANT SELECT, INSERT ON analytics.events TO site_vitrine;
    GRANT SELECT, INSERT, UPDATE ON analytics.rejections TO site_vitrine;
    GRANT SELECT, INSERT, UPDATE ON seo.audits TO site_vitrine;
    GRANT SELECT, INSERT ON seo.audit_pages TO site_vitrine;
  END IF;
END $$;
