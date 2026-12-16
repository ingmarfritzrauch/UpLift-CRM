# Konzept – Zusammenfassung

Das vollständige Konzept liegt als Dokument in Claude („Eigenes CRM – Konzept und Architektur“). Diese Datei fasst die Entscheidungen zusammen, die für den Code wichtig sind.

## Mandanten

- Mandanten: Merano Speck AG / S.P.A., R&S Vertriebs GmbH, Albert Rauch GmbH.
- Empfehlung: Albert Rauch und R&S bilden im CRM einen gemeinsamen Mandanten. Welche Gesellschaft fakturiert, steht am NAV-Kundenkonto.
- Jeder Datensatz gehört genau einem Mandanten (`mandant_id`). Andere Mandanten sehen ihn nur über eine Freigabe (lesen oder bearbeiten).
- Übergreifende Suche über alle Mandanten, in denen der Benutzer Rechte hat, plus freigegebene Datensätze.

## Datenmodell (Version 1)

Mandant, Benutzer, Firma, Kontaktperson, Kundenkonto (Debitor aus NAV), Aktivität, Verkauf, Angebotsposition, Projekt (mit Projektart), Anfrage, Auswahl (dynamisch oder statisch), Freigabe.

## Rollen

Administrator, Mandantenleiter, Vertrieb, Leser – je Benutzer und Mandant. Rechte werden in der Datenbank erzwungen, nicht nur in der Oberfläche. Jede Änderung wird mit Benutzer, Zeit und Mandant protokolliert.

## NAV

- Neue Debitoren werden im CRM an der Firma angelegt, einer Gesellschaft und einem Sortimentsbereich zugeordnet und dann im passenden NAV-Mandanten angelegt.
- Angebote gehen immer zu einem Kundenkonto und landen im NAV-Mandanten dieses Kontos.
- Artikel tragen je NAV-Mandant eine eigene Artikelnummer.

## Offen

Siehe Abschnitt „Offene Fragen“ im Konzept, u. a. Anzahl Benutzer und Datensätze, Umfang von Version 1, Outlook-Anbindung, Rechtsgrundlage für den Datenaustausch zwischen den Gesellschaften.
