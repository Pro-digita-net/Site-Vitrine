// Récapitulatif texte d'une demande : version texte de l'e-mail et
// commentaire (lecture seule) transmis à Genesis CRM. Construit uniquement à
// partir de la ligne enregistrée en base, donc identique à chaque relance.


const parisDate = (value) =>
  new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Europe/Paris" }).format(new Date(value));

export const fullName = (row) => `${row.given_name} ${row.family_name}`.trim();

export function summaryLines(row) {
  const details = Array.isArray(row.details) ? row.details : [];
  return [
    "DEMANDE REÇUE VIA LE SITE PRO-DIGITAL.NET",
    `Référence : ${row.id}`,
    `Reçue le : ${parisDate(row.created_at)} (heure de Paris)`,
    "",
    "COORDONNÉES",
    `Contact : ${fullName(row)}`,
    `E-mail : ${row.email}`,
    `Entreprise : ${row.company || "Non précisée"}`,
    "",
    "SUJET",
    `${row.subject_group} : ${row.subject}`,
    ...(details.length ? ["", "INFORMATIONS COMPLÉMENTAIRES", ...details.map((d) => `${d.label} : ${d.value}`)] : []),
    "",
    "MESSAGE DU CLIENT",
    row.message,
  ];
}

export function summaryText(row) {
  return summaryLines(row).join("\n");
}
