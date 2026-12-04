-- Base dédiée du backend Vitrine (LOT 07). À exécuter UNE fois par un administrateur PostgreSQL,
-- sur l'instance privée (réseau pd-vitrine-db, aucun port public). Remplacer les mots de passe.
--   psql "$URL_ADMIN" -v ON_ERROR_STOP=1 -v owner_pw="'...'" -v app_pw="'...'" -f sql/vitrine-database.sql
--
-- Deux rôles : `vitrine_owner` (propriétaire, migrations uniquement) et `site_vitrine` (runtime, droits minimaux
-- accordés ensuite par sql/site-role-grants.sql). Aucun accès aux bases Core, Atlas ou Studio.

CREATE ROLE vitrine_owner LOGIN PASSWORD :owner_pw;
CREATE ROLE site_vitrine LOGIN PASSWORD :app_pw;
CREATE DATABASE prodigital_vitrine OWNER vitrine_owner ENCODING 'UTF8' TEMPLATE template0;
REVOKE ALL ON DATABASE prodigital_vitrine FROM PUBLIC;
GRANT CONNECT ON DATABASE prodigital_vitrine TO site_vitrine;
\connect prodigital_vitrine
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
-- Ensuite :
--   DATABASE_URL=postgresql://vitrine_owner:...@<alias>:5432/prodigital_vitrine npm run migrate
--   psql "postgresql://vitrine_owner:...@<alias>:5432/prodigital_vitrine" -v ON_ERROR_STOP=1 -f sql/site-role-grants.sql
