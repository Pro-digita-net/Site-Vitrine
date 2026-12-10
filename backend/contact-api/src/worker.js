// Exécution des opérations d'une demande (e-mail, Atlas), avec relances.
// Atlas est le seul destinataire CRM. Tant qu'il n'est pas raccordé, ses transmissions ne sont pas
// prises en charge : elles restent en file (statut « pending », aucune tentative consommée).
// Chaque opération est indépendante : l'échec de l'une ne bloque pas l'autre.
// Sûr avec plusieurs instances (FOR UPDATE SKIP LOCKED + bail `locked_until`).

import { atlasConfigured, config } from "./config.js";
import { sendConfirmation, sendNotification } from "./email.js";
import { deliverToAtlas } from "./atlas.js";
import { formSettings } from "./site-content.js";
import { claimDueOperations, getSubmission, markDelivered, markFailed, markSucceeded, recordEvent } from "./store.js";

/**
 * Accusé de réception au client, une fois la notification interne enregistrée comme partie
 * (donc au plus une fois par demande). Son échec est tracé dans l'historique mais ne remet
 * jamais en cause la notification ni la demande.
 */
async function confirmToClient(row) {
  if (!(await formSettings().catch(() => ({ acknowledgement: true }))).acknowledgement) {
    await recordEvent(row.id, "email", "confirmation_disabled", "Accusé de réception désactivé dans l'administration").catch(() => {});
    return;
  }
  try {
    const messageId = await sendConfirmation(row);
    await recordEvent(row.id, "email", "confirmation_sent", messageId);
  } catch (error) {
    await recordEvent(row.id, "email", "confirmation_failed", error?.message ?? error).catch(() => {});
  }
}

const handlers = {
  email: (row) => sendNotification(row),
  // Atlas : réussite uniquement avec un reçu durable validé (enregistré par markDelivered).
  atlas: (row) => deliverToAtlas(row),
};

/**
 * Prochaine tentative : temporisation croissante avec aléa (± jitter), jamais avant Retry-After.
 * null : plus de nouvelle tentative automatique.
 */
export function nextRetryAt(attempts, retryable = true, retryAfterSec = null, random = Math.random) {
  const delays = config.worker.backoffSeconds;
  if (!retryable || attempts > delays.length) return null;
  const jitter = Math.min(Math.max(config.worker.jitter || 0, 0), 0.5);
  const base = delays[attempts - 1] * (1 + jitter * (2 * random() - 1));
  const seconds = Math.max(base, retryAfterSec ?? 0);
  return new Date(Date.now() + Math.round(seconds * 1000));
}

export async function runOperation({ submission_id: id, kind, attempts }, log) {
  const row = await getSubmission(id);
  if (!row) {
    await markFailed(id, kind, new Error(`Demande ${id} introuvable : l’opération ${kind} ne peut pas partir.`), null);
    log.warn?.({ id, kind }, "Opération abandonnée : demande introuvable");
    return;
  }
  const handler = handlers[kind];
  if (!handler) {
    const error = new Error(`Opération « ${kind} » non exécutable : seules email et atlas sont prévues (Genesis n'est plus un destinataire).`);
    error.retryable = false;
    await markFailed(id, kind, error, null);
    log.warn?.({ id, kind }, "Opération abandonnée : type inconnu");
    return;
  }
  try {
    const result = await handler(row);
    if (kind === "atlas") {
      await markDelivered(id, kind, result);
      log.info?.({ id, kind, attempts, receiptId: result.receiptId, correlationId: result.correlationId, status: result.status }, "Demande livrée à Atlas (reçu durable)");
    } else {
      await markSucceeded(id, kind, result ?? null);
      log.info?.({ id, kind, attempts, externalId: result }, "Opération réussie");
    }
    // Après le marquage « succeeded » : un arrêt brutal ici ne renvoie jamais la notification.
    if (kind === "email") await confirmToClient(row);
  } catch (error) {
    const retryAt = nextRetryAt(attempts, error?.retryable !== false, error?.retryAfterSec ?? null);
    const status = await markFailed(id, kind, error, retryAt);
    const data = { id, kind, attempts, code: error?.code, status: error?.status, correlationId: error?.correlationId, retryAt };
    if (status === "quarantined") log.error?.({ ...data, alert: "crm_delivery_quarantined" }, "ALERTE : demande isolée, intervention requise");
    else if (status === "failed") log.error?.({ ...data, alert: "operation_abandoned" }, "ALERTE : opération abandonnée après toutes les tentatives");
    else log.warn?.(data, "Opération en échec, relance planifiée");
  }
}

/** Types d'opérations exécutables maintenant : Atlas seulement s'il est raccordé. */
export const runnableKinds = () => (atlasConfigured() ? ["email", "atlas"] : ["email"]);

/** Traite tout ce qui est dû ; renvoie le nombre d'opérations exécutées. */
export async function drain(log = console) {
  let total = 0;
  for (;;) {
    const due = await claimDueOperations(10, config.worker.leaseMs, runnableKinds());
    if (!due.length) return total;
    await Promise.all(due.map((op) => runOperation(op, log)));
    total += due.length;
  }
}

export function startWorker(log = console) {
  let running = false;
  let again = false;
  let stopped = false;

  const tick = async () => {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        await drain(log);
      } while (again && !stopped);
    } catch (error) {
      log.error?.({ error: error?.message }, "Worker : traitement interrompu, nouvel essai au prochain cycle");
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, config.worker.pollMs);
  timer.unref();
  void tick();
  return {
    /** Déclenche un traitement immédiat (après l'enregistrement d'une demande). */
    kick: () => void tick(),
    stop: async () => {
      stopped = true;
      clearInterval(timer);
      while (running) await new Promise((resolve) => setTimeout(resolve, 50));
    },
  };
}
