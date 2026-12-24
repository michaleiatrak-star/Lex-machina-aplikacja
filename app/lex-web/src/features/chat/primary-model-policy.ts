import type { ProviderId } from "../../api.js";

export type AccountPrimaryModelSource =
  | "openai-account"
  | "anthropic-account"
  | "xai-account"
  | "google-account";

export type PrimaryModelSource =
  | ProviderId
  | AccountPrimaryModelSource
  | "local";

export function isAccountPrimarySource(
  source: PrimaryModelSource
): source is AccountPrimaryModelSource {
  return source.endsWith(
    "-account"
  );
}

export function runtimeProviderForPrimarySource(
  source: PrimaryModelSource
): ProviderId {
  if (source === "local") {
    return "openai";
  }
  if (
    source ===
      "openai-account"
  ) {
    return "openai";
  }
  if (
    source ===
      "anthropic-account"
  ) {
    return "anthropic";
  }
  if (
    source ===
      "xai-account"
  ) {
    return "xai";
  }
  if (
    source ===
      "google-account"
  ) {
    return "google";
  }
  return source;
}

export function accountModelIdForPrimarySource(
  source: PrimaryModelSource
): string | null {
  if (!isAccountPrimarySource(source)) {
    return null;
  }
  return `account/${runtimeProviderForPrimarySource(
    source
  )}/default`;
}

export function shouldLoadPrimaryModelCatalog(
  source: PrimaryModelSource,
  providerConfigured: boolean | undefined
): boolean {
  if (source === "local") {
    return true;
  }
  if (
    isAccountPrimarySource(
      source
    )
  ) {
    return false;
  }
  return providerConfigured === true;
}

export function modelsForPrimarySource<
  T extends { id: string }
>(
  source: PrimaryModelSource,
  models: T[]
): T[] {
  if (
    isAccountPrimarySource(
      source
    )
  ) {
    return [];
  }
  const wantsLocal =
    source === "local";
  return models.filter((model) =>
    wantsLocal
      ? model.id.startsWith("local/")
      : !model.id.startsWith("local/") &&
        !model.id.startsWith("account/")
  );
}

export function canExecutePrimaryModel(
  providerConfigured: boolean | undefined,
  modelId: string,
  accountAuthenticated = false
): boolean {
  if (
    modelId.startsWith(
      "local/"
    )
  ) {
    return true;
  }
  if (
    modelId.startsWith(
      "account/"
    )
  ) {
    return accountAuthenticated;
  }
  return providerConfigured === true;
}

// The introductory guide must distinguish an actually ready setup from an
// available model name or an account client which can only log in later.
export function firstStepsAccess(input: {
  loading: boolean;
  runtimeOnline: boolean;
  source: PrimaryModelSource;
  modelId: string;
  modelSelectable: boolean;
  providerConfigured?: boolean;
  accountAuthenticated: boolean;
  localModelReady: boolean;
}): "checking" | "configured" | "missing" {
  if (input.loading) return "checking";
  if (!input.runtimeOnline || !input.modelId || !input.modelSelectable) return "missing";
  const ready = input.source === "local"
    ? input.localModelReady && input.modelId.startsWith("local/")
    : isAccountPrimarySource(input.source)
      ? input.accountAuthenticated && input.modelId.startsWith(`account/${runtimeProviderForPrimarySource(input.source)}/`)
      : input.providerConfigured === true && !input.modelId.startsWith("account/") && !input.modelId.startsWith("local/");
  return ready ? "configured" : "missing";
}

// Account sessions (Claude Code / Codex): "default" leaves the choice to the
// client; the rest are the two newest versions of each main family, read from the
// provider by the runtime (/api/models/:provider/account). This seed is shown until
// that list arrives, or when it cannot be read.
const ACCOUNT_SESSION_MODELS: Partial<Record<ProviderId, Array<{ id: string; label: string }>>> = {
  anthropic: [
    { id: "claude-fable-5-2", label: "Claude Fable 5.2" },
    { id: "claude-fable-5-1", label: "Claude Fable 5.1" },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
    { id: "claude-opus-5", label: "Claude Opus 5" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
    { id: "claude-sonnet-5", label: "Claude Sonnet 5" }
  ],
  openai: [
    { id: "gpt-6.3-astra", label: "GPT-6.3 Astra" },
    { id: "gpt-6.2-sol", label: "GPT-6.2 Sol" }
  ]
};

export function accountModelChoices(
  source: PrimaryModelSource,
  defaultLabel: string,
  // The runtime's list of the provider's newest models (replaces the seed).
  listed?: ReadonlyArray<{ id: string; label: string }>
): Array<{ id: string; label: string }> {
  const defaultId = accountModelIdForPrimarySource(source);
  if (!defaultId) return [];
  const provider = runtimeProviderForPrimarySource(source);
  return [
    { id: defaultId, label: defaultLabel },
    ...(listed?.length ? listed : ACCOUNT_SESSION_MODELS[provider] ?? []).map((item) => ({
      id: `account/${provider}/${item.id}`,
      label: `${item.label} · konto`
    }))
  ];
}

// One entry per provider in the selectors; the account or the API key is the provider's
// connection, chosen in Settings → Models (a nine-item list repeated each provider twice).
export type ProviderGroup = ProviderId | "local";
export const PROVIDER_GROUPS: Array<{ id: ProviderGroup; label: string }> = [
  { id: "openai", label: "OpenAI · ChatGPT" },
  { id: "anthropic", label: "Anthropic · Claude" },
  { id: "xai", label: "xAI · Grok" },
  { id: "google", label: "Google · Gemini" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "local", label: "Lokalne" }
];

export function providerGroupOf(source: PrimaryModelSource): ProviderGroup {
  return source === "local" ? "local" : runtimeProviderForPrimarySource(source);
}

export function sourceForGroup(group: ProviderGroup, channel: "account" | "api"): PrimaryModelSource {
  if (group === "local") return "local";
  // DeepSeek: API key only (no subscription client).
  if (group === "deepseek") return "deepseek";
  return channel === "account" ? (`${group}-account` as AccountPrimaryModelSource) : group;
}

/**
 * The connection a provider uses when picked: the one the user chose for it before,
 * else a connected account, else a configured API key, else the account (to connect).
 */
export function preferredSourceForGroup(
  group: ProviderGroup,
  remembered: "account" | "api" | undefined,
  state: { accountConnected?: boolean; apiConfigured?: boolean }
): PrimaryModelSource {
  if (group === "local") return "local";
  if (remembered) return sourceForGroup(group, remembered);
  if (state.accountConnected) return sourceForGroup(group, "account");
  if (state.apiConfigured) return sourceForGroup(group, "api");
  return sourceForGroup(group, "account");
}
