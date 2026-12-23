/**
 * E-mail domains whose accounts may not use the application (LICENSE, item 2a). The author's decision; the
 * check covers the address an account signs in with, its contact address and a connected Google or Microsoft
 * account. Data of an existing account is left untouched on the disk.
 */
export const BLOCKED_ACCOUNT_DOMAINS: readonly string[] = ["siepomaga.pl"];

export function isBlockedAccountEmail(value: string | null | undefined): boolean {
  const address = (value ?? "").normalize("NFKC").trim().toLowerCase();
  const at = address.lastIndexOf("@");
  if (at < 0) return false;
  const domain = address.slice(at + 1).replace(/\.+$/u, "");
  return BLOCKED_ACCOUNT_DOMAINS.some((blocked) => domain === blocked || domain.endsWith("." + blocked));
}
