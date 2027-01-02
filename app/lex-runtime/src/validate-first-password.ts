/** For the release gates: the publicly known first password opens only its own change. */
export async function ownPassword(base: string, token: string): Promise<string> {
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  const refused = await fetch(`${base}/api/skills`, { headers });
  if (refused.status !== 403) throw new Error("FIRST_PASSWORD_OPENS_WORK");
  const changed = await fetch(`${base}/api/auth/password`, { method: "POST", headers, body: JSON.stringify({ currentPassword: "admin", newPassword: "wlasne-haslo-bramki" }) });
  if (!changed.ok) throw new Error("FIRST_PASSWORD_CHANGE_FAILED");
  return ((await changed.json()) as { sessionToken: string }).sessionToken;
}
