/** Webadressen öffnen in einem neuen Tab, E-Mail-Adressen im Mailprogramm. */
export function webHref(web: string): string | null {
  const s = web.trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return null; // andere Schemata (javascript: usw.) nicht verlinken
  return `https://${s}`;
}

export function WebLink({ web }: { web: string | null | undefined }) {
  const href = web ? webHref(web) : null;
  if (!web) return null;
  if (!href) return <>{web}</>;
  return <a href={href} target="_blank" rel="noopener noreferrer">{web}</a>;
}

export function MailLink({ email }: { email: string | null | undefined }) {
  if (!email) return null;
  return <a href={`mailto:${email.trim()}`}>{email}</a>;
}
