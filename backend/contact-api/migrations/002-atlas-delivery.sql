-- LOT 07 — transmission des demandes vers Atlas CRM (contrat atlas-inbound-v1).
--
-- * nouvelle opération `atlas` à côté de `email` et de `crm` (Genesis, conservé pour l'historique
--   et le retour arrière) : CRM_TARGET choisit le récepteur des NOUVELLES demandes ;
-- * statut `quarantined` : refus définitif d'Atlas (400/403/409/422) ou jeton refusé deux fois,
--   isolé pour correction, jamais rejoué automatiquement ;
-- * reçus durables : la demande n'est « livrée » qu'avec le reçu validé d'Atlas, conservé à vie.
-- Non destructive : aucune ligne existante modifiée.

ALTER TABLE site.contact_operations DROP CONSTRAINT IF EXISTS contact_operations_kind_check;
ALTER TABLE site.contact_operations ADD CONSTRAINT contact_operations_kind_check
  CHECK (kind IN ('email', 'crm', 'atlas'));
ALTER TABLE site.contact_operations DROP CONSTRAINT IF EXISTS contact_operations_status_check;
ALTER TABLE site.contact_operations ADD CONSTRAINT contact_operations_status_check
  CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'quarantined'));
ALTER TABLE site.contact_events DROP CONSTRAINT IF EXISTS contact_events_kind_check;
ALTER TABLE site.contact_events ADD CONSTRAINT contact_events_kind_check
  CHECK (kind IN ('submission', 'email', 'crm', 'atlas'));
-- Dernier code HTTP ou d'erreur, sans contenu personnel (supervision, quarantaine).
ALTER TABLE site.contact_operations ADD COLUMN IF NOT EXISTS last_error_code text;

CREATE TABLE IF NOT EXISTS site.delivery_receipts (
  submission_id  uuid NOT NULL REFERENCES site.contact_submissions(id),
  target         text NOT NULL CHECK (target IN ('atlas')),
  receipt_id     uuid NOT NULL,
  received_at    timestamptz NOT NULL,
  http_status    integer NOT NULL CHECK (http_status IN (200, 201)),
  correlation_id uuid NOT NULL,
  recorded_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (submission_id, target)
);

CREATE OR REPLACE FUNCTION site.delivery_receipts_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Un reçu de livraison est en lecture seule (demande %).', OLD.submission_id
    USING ERRCODE = 'insufficient_privilege';
END;
$$;
DROP TRIGGER IF EXISTS delivery_receipts_immutable ON site.delivery_receipts;
CREATE TRIGGER delivery_receipts_immutable
  BEFORE UPDATE OR DELETE ON site.delivery_receipts
  FOR EACH ROW EXECUTE FUNCTION site.delivery_receipts_immutable();
