// The administrator of a server with no desktop window (a container, a VPS). The application makes
// the account "admin" with the password "admin" at its first start; that password works only on the
// server itself (server-mode/routes.ts). Run there, next to the running application, this sets the
// administrator's own password over 127.0.0.1 (or makes the first account when there is none):
//   docker compose exec app node app/lex-runtime/dist/create-admin.js
// The new password: LEX_ADMIN_PASSWORD, else typed (not shown). --login/--name only for a first account.
import readline from "node:readline";

function argument(name: string): string {
  const index = process.argv.indexOf(`--${name}`);
  return index > 0 ? (process.argv[index + 1] ?? "").trim() : "";
}

function hiddenPrompt(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const output = rl as unknown as { _writeToOutput: (text: string) => void };
    let asked = false;
    output._writeToOutput = (text: string) => {
      if (!asked) {
        process.stdout.write(text);
        asked = true;
      }
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

const MESSAGES: Record<string, string> = {
  BOOTSTRAP_ALREADY_COMPLETED: "Administrator ma już własne hasło: kolejne konta zakłada się w aplikacji.",
  INVALID_BOOTSTRAP_REQUEST: "Niepoprawny login, nazwa albo hasło.",
  INVALID_CREDENTIALS: "Administrator ma już własne hasło: zmienia się je w aplikacji.",
  NOT_AVAILABLE_IN_BROWSER: "Polecenie trzeba uruchomić na serwerze aplikacji (w kontenerze), nie przez serwer pośredniczący."
};
const PASSWORD_RULE = "Hasło: od 10 do 128 znaków, nie z listy popularnych.";

async function call(base: string, pathname: string, body: unknown, token?: string): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await fetch(`${base}${pathname}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body)
  });
  return { status: response.status, body: (await response.json().catch(() => ({}))) as Record<string, unknown> };
}

function fail(code: unknown): never {
  const text = typeof code === "string" ? code : "UNKNOWN";
  process.stderr.write(`${MESSAGES[text] ?? (text.startsWith("PASSWORD_") ? `${PASSWORD_RULE} (${text})` : text)}\n`);
  process.exit(1);
}

async function main(): Promise<void> {
  const base = `http://127.0.0.1:${Number(process.env.LEX_PORT ?? 4317)}`;
  const status = await fetch(`${base}/api/auth/status`)
    .then((response) => response.json() as Promise<{ requiresBootstrap?: boolean; temporaryAdminCredentialsActive?: boolean }>)
    .catch((error: unknown) => {
      process.stderr.write(`Aplikacja nie odpowiada pod ${base} (${error instanceof Error ? error.message : String(error)}).\n`);
      process.exit(2);
    });
  if (!status.requiresBootstrap && !status.temporaryAdminCredentialsActive) fail("BOOTSTRAP_ALREADY_COMPLETED");
  const password = process.env.LEX_ADMIN_PASSWORD?.trim() || (await hiddenPrompt("Nowe hasło administratora: "));
  if (status.requiresBootstrap) {
    const loginName = argument("login") || "admin";
    const made = await call(base, "/api/auth/bootstrap", { loginName, displayName: argument("name") || "Administrator", password });
    if (made.status !== 201) fail(made.body.error);
    process.stdout.write(`Utworzono administratora ${loginName}.\n`);
    return;
  }
  // The account made at the first start: signed in with its first password, its own one set.
  const login = await call(base, "/api/auth/login", { loginName: "admin", password: "admin" });
  if (login.status !== 200) fail(login.body.error);
  const token = String(login.body.sessionToken ?? "");
  const changed = await call(base, "/api/auth/password", { currentPassword: "admin", newPassword: password }, token);
  await call(base, "/api/auth/logout", {}, token).catch(() => undefined);
  if (changed.status !== 200) fail(changed.body.error);
  process.stdout.write("Ustawiono hasło administratora (login: admin). Zaloguj się na stronie usługi.\n");
}

await main();
