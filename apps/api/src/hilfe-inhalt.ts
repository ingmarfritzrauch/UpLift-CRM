/**
 * Inhalte der KI-Hilfe: Grundwissen über die Oberfläche, Schulungen und Neuerungen.
 * Neue Funktionen bitte unten in NEUERUNGEN eintragen (Schlüssel = Datum + Buchstabe): Jeder Benutzer bekommt sie
 * einmal angeboten und kann sie sich zeigen lassen. Titel und Text gibt es auf Deutsch und Italienisch; das Lernziel
 * (ziel) liest nur die KI, es bleibt deutsch.
 */
export type Sprache = 'de' | 'it';
export type Text2 = { de: string; it: string };
export type Lektion = { id: string; titel: Text2; ziel: string };
export type Kurs = { id: string; titel: Text2; nur_admin?: boolean; lektionen: Lektion[] };
export type Neuerung = { id: string; datum: string; titel: Text2; text: Text2; ziel: string };

export const WISSEN = `Aufbau von Uplift: Kopfzeile oben (Logo, Mandant wählen über die Knöpfe mit den Kürzeln, Suche nach Firmen und Personen
mit Schalter „Alle Mandanten“, „+ Firma“, Hilfe „?“). Menü links: Dashboard (Kacheln, Marketing-Budgets), Mein Budget (eigener Anteil an Projektbudgets mit Ampel, Kassenbon fotografieren, Ausgabe ohne Beleg, Ausgabe ankündigen), Glocke oben rechts (weitergeleitete Rechnungen dem Projekt zuordnen), Firma (Firmenliste und
Firmenkarte mit Reitern wie Tagebuch, Kontaktpersonen, Kundenkonten, Verkäufe, Anfragen, Freigaben), Tagebuch (Termine, Telefonate,
Aufgaben, Notizen, Dokumente; Filter nach Art, Datum, Benutzer), Verkauf (Verkäufe mit Stufen, Angebote mit Positionen, Alternativen,
Versionen und PDF; Externe wie Lieferanten einladen), Projekt (Projekte mit Kosten, Kostenfreigabe, Dokumenten, Externen), Belege
(Rechnungen zu Projekten), Budget (Marketing-Budgets mit Ist je Monat), Überschrift Marketing mit den Untermenüpunkten Studio (Bilder und Medien mit
Artikelnummer und Lizenz, Bildrechte an andere Mandanten) und Verkostungen (Liste der Verkostungstermine), Anfragen (wie Tickets: Reklamationen, Leads, Service; beantworten, weiterleiten, Status),
Einstellungen (nur Mandantenleiter, Administratoren und Rollen, die dafür freigeschaltet sind; je Mandant: Menüpunkte & Benutzer, Portal & Shop, Schnittstelle NAV, Briefbogen & Fußzeile, Marken, Website-Termine).
Bearbeiten über den Stift neben dem Favoritenstern. Dateien über „Dateien hochladen“. Einen Datensatz für einen anderen Mandanten
öffnet man über „Freigeben“. Exportieren dürfen nur Benutzer mit dem Recht „Daten exportieren“. Welche Menüpunkte jemand sieht,
legt die Rolle fest (Leser, Vertrieb, Mandantenleiter, Administrator).`;

const t = (de: string, it: string): Text2 => ({ de, it });

export const KURSE: Kurs[] = [
  {
    id: 'start', titel: t('Erste Schritte', 'Primi passi'), lektionen: [
      { id: 'orient', titel: t('Uplift kennenlernen', 'Conoscere Uplift'), ziel: 'Zeige den Aufbau: Menü links, Kopfzeile mit Mandanten-Knöpfen, Suche, „+ Firma“ und Hilfe. Nur zeigen (ansehen), nichts ändern.' },
      { id: 'suche', titel: t('Firma suchen und öffnen', 'Cercare e aprire un’azienda'), ziel: 'Mit der Suche oben eine Firma finden und öffnen, dann die Karte und die Reiter darunter erklären.' },
      { id: 'person', titel: t('Kontaktperson anlegen', 'Creare un contatto'), ziel: 'Bei einer Firma im Reiter Kontaktpersonen eine neue Person anlegen und speichern.' },
      { id: 'termin', titel: t('Termin anlegen', 'Creare un appuntamento'), ziel: 'Im Tagebuch einen Termin mit einer Firma anlegen.' },
      { id: 'aufgabe', titel: t('Aufgabe anlegen und erledigen', 'Creare e completare un compito'), ziel: 'Eine Aufgabe anlegen und anschließend abhaken.' },
      { id: 'notiz', titel: t('Telefonat oder Notiz erfassen', 'Registrare telefonata o nota'), ziel: 'An einer Firma ein Telefonat oder eine Notiz im Tagebuch erfassen.' },
    ],
  },
  {
    id: 'verkauf', titel: t('Verkauf', 'Vendite'), lektionen: [
      { id: 'neu', titel: t('Verkauf anlegen', 'Creare una vendita'), ziel: 'Einen neuen Verkauf zu einer Firma anlegen.' },
      { id: 'stufe', titel: t('Verkaufsstufe ändern', 'Cambiare la fase di vendita'), ziel: 'Bei einem offenen Verkauf die Stufe weitersetzen und erklären, wofür die Stufen stehen.' },
      { id: 'angebot', titel: t('Angebot erstellen', 'Creare un’offerta'), ziel: 'Zu einem Verkauf ein Angebot mit Positionen erstellen und als PDF ansehen.' },
    ],
  },
  {
    id: 'anfragen', titel: t('Anfragen bearbeiten', 'Gestire le richieste'), lektionen: [
      { id: 'offen', titel: t('Offene Anfragen finden', 'Trovare le richieste aperte'), ziel: 'Den Bereich Anfragen öffnen und zeigen, wie man offene und eigene Anfragen findet.' },
      { id: 'antwort', titel: t('Anfrage beantworten', 'Rispondere a una richiesta'), ziel: 'Eine Anfrage öffnen, eine Antwort schreiben und den Status setzen.' },
    ],
  },
  {
    id: 'projekt', titel: t('Projekte und Kosten', 'Progetti e costi'), lektionen: [
      { id: 'neu', titel: t('Projekt anlegen', 'Creare un progetto'), ziel: 'Ein neues Projekt anlegen.' },
      { id: 'kosten', titel: t('Kosten erfassen', 'Registrare i costi'), ziel: 'In einem Projekt Kosten erfassen und erklären, wann eine Kostenfreigabe nötig ist.' },
      { id: 'beleg', titel: t('Beleg hochladen', 'Caricare un documento contabile'), ziel: 'Eine Rechnung als Beleg hochladen und einem Projekt zuordnen.' },
    ],
  },
  {
    id: 'studio', titel: t('Studio (Bilder)', 'Studio (immagini)'), lektionen: [
      { id: 'hochladen', titel: t('Bild hochladen', 'Caricare un’immagine'), ziel: 'Im Studio ein Bild hochladen und eine Artikelnummer eintragen.' },
      { id: 'lizenz', titel: t('Lizenz eintragen', 'Inserire la licenza'), ziel: 'Bei einem Bild die Lizenz eintragen und erklären, warum nur lizenzierte Bilder an NAV gehen.' },
    ],
  },
  {
    id: 'verwaltung', titel: t('Verwaltung', 'Amministrazione'), nur_admin: true, lektionen: [
      { id: 'menue', titel: t('Menüpunkte je Rolle', 'Voci di menu per ruolo'), ziel: 'Unter Einstellungen › Menüpunkte & Benutzer zeigen, wie man Bereiche für eine Rolle ausblendet und Ausnahmen je Benutzer setzt.' },
      { id: 'briefbogen', titel: t('Briefbogen pflegen', 'Gestire la carta intestata'), ziel: 'Unter Einstellungen › Briefbogen & Fußzeile die Angaben für Angebote zeigen.' },
    ],
  },
];

export const NEUERUNGEN: Neuerung[] = [
  {
    id: '2026-12-18m', datum: '2026-12-18', titel: t('Mein Budget und Kassenbon per Foto', 'Il mio budget e scontrino in foto'),
    text: t('Unter „Mein Budget“ sehen Sie Ihren Anteil je Projekt mit Ampel. Kassenbon fotografieren, Ausgabe ohne Beleg erfassen oder ankündigen; Rechnungen per Mail weiterleiten, die Glocke fragt nach dem Projekt.',
      'In „Il mio budget“ vedete la vostra quota per progetto con semaforo. Fotografate lo scontrino, registrate una spesa senza ricevuta o annunciatela; inoltrate le fatture per e-mail, la campanella chiede il progetto.'),
    ziel: 'Zeige im Menü „Mein Budget“, die Ampel je Projekt und die Knöpfe „Kassenbon fotografieren“, „Ausgabe ohne Beleg“, „Ausgabe ankündigen“. Zeige dann die Glocke oben rechts. Nur zeigen.',
  },
  {
    id: '2026-12-17a', datum: '2026-12-17', titel: t('KI-Hilfe und Schulungen', 'Aiuto IA e corsi'),
    text: t('Oben das „?“: Frage stellen, Uplift zeigt Schritt für Schritt, wo Sie klicken. Dort auch Schulungen.',
      'In alto il „?“: fate una domanda, Uplift vi mostra passo per passo dove cliccare. Lì trovate anche i corsi.'),
    ziel: 'Zeige den Hilfe-Knopf „?“ in der Kopfzeile und erkläre kurz Frage, Schulungen und Neuerungen. Nur zeigen.',
  },
  {
    id: '2026-12-17b', datum: '2026-12-17', titel: t('Externe arbeiten mit', 'Collaborazione con esterni'),
    text: t('Lieferanten und Projektpartner tragen Einkaufspreise, Spezifikationen und Analysen ein; intern wird freigegeben.',
      'Fornitori e partner di progetto inseriscono prezzi d’acquisto, specifiche e analisi; internamente si approva.'),
    ziel: 'Zeige in einem Verkauf oder Projekt, wo man Externe einlädt und deren Beiträge freigibt.',
  },
  {
    id: '2026-12-17c', datum: '2026-12-17', titel: t('Verkostungen auf der Website', 'Degustazioni sul sito web'),
    text: t('Verkostungstermine erscheinen auf der Website, wenn sie dafür markiert sind.',
      'Le degustazioni appaiono sul sito web se sono contrassegnate.'),
    ziel: 'Zeige im Tagebuch einen Termin mit Terminart Verkostung und den Schalter für die Website; dazu Einstellungen › Website-Termine.',
  },
  {
    id: '2026-12-17d', datum: '2026-12-17', titel: t('Marken an Terminen und Projekten', 'Marchi su appuntamenti e progetti'),
    text: t('Hersteller, R&S-Eigenmarke und Kundenmarke lassen sich an Terminen und Projekten angeben.',
      'Produttore, marchio proprio R&S e marchio del cliente si indicano su appuntamenti e progetti.'),
    ziel: 'Zeige in einem Termin- oder Projektformular die Markenfelder und unter Einstellungen die Markenlisten.',
  },
  {
    id: '2026-12-18a', datum: '2026-12-18', titel: t('Neues Menü: Marketing', 'Nuovo menu: Marketing'),
    text: t('Studio und Verkostungen stehen jetzt unter Marketing. Einstellungen sieht nur, wessen Rolle sie freischaltet.',
      'Studio e Degustazioni si trovano ora sotto Marketing. Le impostazioni le vede solo chi ha il ruolo abilitato.'),
    ziel: 'Zeige im Menü links die Überschrift Marketing mit Studio und Verkostungen.',
  },
];

export function lektion(kurs: string, id: string): (Lektion & { kurs: Kurs }) | null {
  const k = KURSE.find((x) => x.id === kurs);
  const l = k?.lektionen.find((x) => x.id === id);
  return k && l ? { ...l, kurs: k } : null;
}
