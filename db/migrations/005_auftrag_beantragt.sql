-- Uplift CRM – Aufträge können beantragt und abgelehnt werden (Freigabe-Ablauf aus dem Prototyp).
-- Eigene Datei, weil neue Enum-Werte erst nach dem Commit benutzt werden dürfen.
alter type app.auftrag_status add value if not exists 'beantragt' before 'freigegeben';
alter type app.auftrag_status add value if not exists 'abgelehnt' after 'storniert';
