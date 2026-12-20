import type { LocalModelRuntime } from "../local-model-runtime.js";
import { LocalModelRuntime as DefaultLocalModelRuntime } from "../local-model-runtime.js";
import {
  MissingProviderCredentialError,
  type ProviderCredentialResolver
} from "./credentials.js";
import type { ProviderId } from "./types.js";
import { newestModelFamilies } from "./model-families.js";

export type ModelDescriptor = {
  provider: ProviderId;
  id: string;
  displayName: string;
  selectable: boolean;
  compatibilityReason?: string;
  createdAt?: string;
  ownedBy?: string;
  contextWindow?: number;
  nativeContextWindow?: number;
  contextMode?:
    | "NATIVE_OR_REDUCED"
    | "YARN_EXTENDED";
  inputModalities?: string[];
  outputModalities?: string[];
  capabilities?: string[];
};

export type FetchLike = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function strings(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const result = value.filter(
    (item): item is string => typeof item === "string"
  );
  return result.length > 0 ? result : undefined;
}

function unixDate(value: unknown): string | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? new Date(value * 1000).toISOString()
    : undefined;
}

function capabilityNames(value: unknown): string[] | undefined {
  const obj = record(value);
  if (!obj) return undefined;
  const supported = Object.entries(obj)
    .filter(([, details]) => record(details)?.supported === true)
    .map(([name]) => name);
  return supported.length > 0 ? supported : undefined;
}

// Listed by /v1beta/models but rejected for new accounts ("no longer available to new
// users"): gemini-2.5-pro and gemini-2.5-flash with their dated/preview variants; lite stays.
export function isGoogleRetiredForNewKeys(id: string): boolean {
  return /^gemini-2\.5-(?:pro|flash)(?!-lite)(?:$|-)/i.test(id);
}

function openAiCompatibility(id: string): {
  selectable: boolean;
  reason?: string;
} {
  const lower = id.toLowerCase();
  const blockedPrefixes = [
    "gpt-image",
    "chatgpt-image",
    "gpt-realtime",
    "gpt-live",
    "gpt-audio",
    "gpt-transcribe",
    "omni-moderation",
    "text-moderation",
    "text-embedding",
    "sora",
    "tts-",
    "whisper-"
  ];

  if (blockedPrefixes.some((prefix) => lower.startsWith(prefix))) {
    return {
      selectable: false,
      reason: "non-text-chat model family"
    };
  }

  if (
    lower.startsWith("gpt-") ||
    /^o\d/.test(lower) ||
    lower.startsWith("ft:gpt-") ||
    lower.startsWith("ft:o")
  ) {
    return { selectable: true };
  }

  return {
    selectable: false,
    reason: "unclassified OpenAI model; advanced/manual enablement required"
  };
}

async function parseJson(response: Response, provider: ProviderId): Promise<unknown> {
  if (!response.ok) {
    throw new Error(
      `Model catalog request failed for ${provider}: HTTP ${response.status}`
    );
  }
  return response.json() as Promise<unknown>;
}

// The context window of hosted models whose list carries none (an account session, OpenAI): from
// the provider's documentation (Claude API reference, 2026-11: every Claude model from 4.6 on, and
// the 5.x lines, read 1M tokens; Haiku 4.5 200k). Never a guess for a line it does not name.
// OpenAI GPT-6 1.05M on the API, 872k in Codex with a subscription; Grok 4.5+ 500k; Gemini 3 1M;
// DeepSeek V4 1M (vendors' model pages, 2026-12-19).
export function knownContextWindow(provider: ProviderId, modelId: string): number | undefined {
  const account = /^account\//u.test(modelId);
  const id = modelId.replace(/^account\/[a-z]+\//u, "");
  if (provider === "openai" && /^gpt-6(?:\.\d+)?(?:-(?:astra|sol|terra|luna))?$/u.test(id)) return account ? 872_000 : 1_050_000;
  // Grok Build with an X subscription: 256k on Plus, a separate "500k" variant (docs.grok.com/build).
  if (provider === "xai" && /^grok-4\.(?:[5-9])\b/u.test(id)) return account && !/500k/u.test(id) ? 256_000 : 500_000;
  if (provider === "google" && /^gemini-3(?:\.\d+)?-/u.test(id)) return 1_048_576;
  // Antigravity CLI (Google account): Gemini Neon and Helium "up to 512K" (antigravity.google/docs/models);
  // the client's default and its other slugs taken as the same until documented.
  if (provider === "google" && account && (id === "default" || /^gemini-(?:4-)?(?:neon|helium|hydrogen|carbon|argon|pro-orchestrator)|^claude-/u.test(id))) return 512_000;
  if (provider === "deepseek" && /^deepseek-(?:flash|v4)/u.test(id)) return 1_000_000;
  if (provider === "anthropic") {
    if (id === "default") return 1_000_000;
    if (/^claude-(?:fable|mythos|opus|sonnet|haiku)-5(?:-\d+)?$/u.test(id)) return 1_000_000;
    if (/^claude-(?:opus-4-[6-9]|sonnet-4-6)$/u.test(id)) return 1_000_000;
    if (/^claude-haiku-4-5/u.test(id)) return 200_000;
  }
  return undefined;
}

export class DynamicModelCatalog {
  // The windows the providers' model lists reported (provider:model -> tokens).
  private readonly windows = new Map<string, number>();

  constructor(
    private readonly credentials: ProviderCredentialResolver,
    private readonly fetcher: FetchLike = globalThis.fetch.bind(globalThis),
    private readonly localModels: LocalModelRuntime = new DefaultLocalModelRuntime()
  ) {}

  localContextWindow(
    modelId: string
  ): number | undefined {
    const selected =
      this.localModels
        .listModels()
        .find(
          (model) =>
            model.id === modelId &&
            model.installed &&
            model.configuredContextWindow !==
              undefined
        );
    if (!selected) {
      return undefined;
    }
    const value =
      selected.configuredContextWindow ??
      selected.contextWindow;
    return Number.isInteger(value) &&
      value >= 8_192 &&
      value <= 262_144
      ? value
      : undefined;
  }

  /** Windows read from a list outside the catalog (the account session's model list). */
  rememberWindows(provider: ProviderId, models: ReadonlyArray<{ id: string; contextWindow?: number }>): void {
    for (const model of models) {
      if (model.contextWindow && model.contextWindow >= 8_192) this.windows.set(`${provider}:${model.id}`, model.contextWindow);
    }
  }

  /** The hosted model's window: as its provider's list reported it, else as its documentation states. */
  hostedContextWindow(provider: ProviderId, modelId: string): number | undefined {
    const id = modelId.replace(/^account\/[a-z]+\//u, "");
    return this.windows.get(`${provider}:${id}`) ?? knownContextWindow(provider, modelId);
  }

  localTokenCharsPerToken(
    modelId: string
  ): number | undefined {
    const value =
      this.localModels
        .qualificationForModel(
          modelId
        )
        ?.tokenizerCalibration
        ?.conservativeCharsPerToken;
    return (
      typeof value ===
        "number" &&
      Number.isFinite(value) &&
      value >= 1 &&
      value <= 3
    )
      ? value
      : undefined;
  }

  /**
   * The two newest versions of each main family (LEX_MODEL_CATALOG_ALL=1
   * lists everything the provider returns).
   */
  async list(provider: ProviderId): Promise<ModelDescriptor[]> {
    const models = await this.listAll(provider);
    for (const model of models) {
      if (model.contextWindow && model.contextWindow >= 8_192) this.windows.set(`${provider}:${model.id}`, model.contextWindow);
    }
    return /^(1|true|on)$/i.test(process.env.LEX_MODEL_CATALOG_ALL?.trim() ?? "")
      ? models
      : newestModelFamilies(models);
  }

  async listAll(provider: ProviderId): Promise<ModelDescriptor[]> {
    if (provider === "openai") {
      const local = this.listConfiguredLocalOpenAiModels();
      const key = await this.credentials.getApiKey(provider);
      if (!key) {
        if (local.length > 0) return local;
        throw new MissingProviderCredentialError(provider);
      }
      return [
        ...local,
        ...await this.listOpenAI(key)
      ];
    }

    const key = await this.credentials.getApiKey(provider);
    if (!key) throw new MissingProviderCredentialError(provider);
    if (provider === "anthropic") {
      return this.listAnthropic(key);
    }
    if (provider === "google") {
      return this.listGoogle(key);
    }
    if (provider === "deepseek") {
      return this.listDeepSeek(key);
    }
    return this.listXai(key);
  }

  // GET /models (OpenAI format, api-docs.deepseek.com "Lists Models"). Context 1M for both
  // models; images only on deepseek-flash (pricing page, 2026-12-19).
  private async listDeepSeek(apiKey: string): Promise<ModelDescriptor[]> {
    const response = await this.fetcher("https://api.deepseek.com/models", {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" }
    });
    const payload = record(await parseJson(response, "deepseek"));
    const data = Array.isArray(payload?.data) ? payload.data : [];
    return data.flatMap((item): ModelDescriptor[] => {
      const id = typeof record(item)?.id === "string" ? String(record(item)!.id) : "";
      if (!id) return [];
      return [{
        provider: "deepseek",
        id,
        displayName: id,
        selectable: true,
        ownedBy: "deepseek",
        contextWindow: 1_000_000,
        inputModalities: /flash/u.test(id) ? ["text", "image"] : ["text"],
        outputModalities: ["text"]
      }];
    });
  }

  private listConfiguredLocalOpenAiModels(): ModelDescriptor[] {
    return this.localModels
      .listModels()
      .filter(
        (model) =>
          model.installed
      )
      .map((model) => ({
        provider: "openai" as const,
        id: model.id,
        displayName:
          `Lokalny · ${model.displayName}`,
        selectable: true,
        contextWindow:
          model.configuredContextWindow ??
          model.contextWindow,
        nativeContextWindow:
          model.nativeContextWindow,
        contextMode:
          model.contextMode,
        ownedBy: "local",
        inputModalities: ["text"],
        outputModalities: ["text"],
        capabilities: [
          "local-only",
          "offline-inference",
          "switchable-profile",
          model.contextMode ===
            "YARN_EXTENDED"
            ? "yarn-context-extension"
            : "native-context"
        ]
      }));
  }

  private async listOpenAI(apiKey: string): Promise<ModelDescriptor[]> {
    const response = await this.fetcher("https://api.openai.com/v1/models", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json"
      }
    });
    const payload = record(await parseJson(response, "openai"));
    const data = Array.isArray(payload?.data) ? payload.data : [];

    return data.flatMap((item): ModelDescriptor[] => {
      const model = record(item);
      const id = typeof model?.id === "string" ? model.id : "";
      if (!id) return [];
      const compatibility = openAiCompatibility(id);
      return [{
        provider: "openai",
        id,
        displayName: id,
        selectable: compatibility.selectable,
        ...(compatibility.reason
          ? { compatibilityReason: compatibility.reason }
          : {}),
        ...(unixDate(model?.created)
          ? { createdAt: unixDate(model?.created)! }
          : {}),
        ...(typeof model?.owned_by === "string"
          ? { ownedBy: model.owned_by }
          : {})
      }];
    });
  }

  private async listAnthropic(apiKey: string): Promise<ModelDescriptor[]> {
    const models: ModelDescriptor[] = [];
    let afterId: string | null = null;

    for (let page = 0; page < 20; page += 1) {
      const url = new URL("https://api.anthropic.com/v1/models");
      url.searchParams.set("limit", "1000");
      if (afterId) url.searchParams.set("after_id", afterId);

      const response = await this.fetcher(url, {
        method: "GET",
        headers: {
          "x-api-key": apiKey,
          "anthropic-version": "2023-06-01",
          Accept: "application/json"
        }
      });
      const payload = record(await parseJson(response, "anthropic"));
      const data = Array.isArray(payload?.data) ? payload.data : [];

      for (const item of data) {
        const model = record(item);
        const id = typeof model?.id === "string" ? model.id : "";
        if (!id) continue;
        const displayName =
          typeof model?.display_name === "string"
            ? model.display_name
            : id;
        const caps = capabilityNames(model?.capabilities);
        models.push({
          provider: "anthropic",
          id,
          displayName,
          selectable: true,
          // The Models API's context window (since 2026-03): max_input_tokens.
          ...(typeof model?.max_input_tokens === "number" ? { contextWindow: model.max_input_tokens } : {}),
          ...(typeof model?.created_at === "string"
            ? { createdAt: model.created_at }
            : {}),
          ...(caps ? { capabilities: caps } : {})
        });
      }

      if (payload?.has_more !== true) break;
      afterId =
        typeof payload?.last_id === "string" && payload.last_id
          ? payload.last_id
          : null;
      if (!afterId) break;
    }

    return models;
  }

  // Gemini API: only models that generate content (no embeddings, imagen, tts) and no
  // models the API rejects for new keys.
  private async listGoogle(apiKey: string): Promise<ModelDescriptor[]> {
    const models: ModelDescriptor[] = [];
    let pageToken: string | null = null;
    for (let page = 0; page < 10; page += 1) {
      const url = new URL("https://generativelanguage.googleapis.com/v1beta/models");
      url.searchParams.set("pageSize", "1000");
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const response = await this.fetcher(url, {
        method: "GET",
        headers: {
          "x-goog-api-key": apiKey,
          Accept: "application/json"
        }
      });
      const payload = record(await parseJson(response, "google"));
      const data = Array.isArray(payload?.models) ? payload.models : [];
      for (const item of data) {
        const model = record(item);
        const name = typeof model?.name === "string" ? model.name : "";
        const id = name.replace(/^models\//, "");
        const methods = strings(model?.supportedGenerationMethods) ?? [];
        if (!id || !methods.includes("generateContent") || isGoogleRetiredForNewKeys(id)) continue;
        models.push({
          provider: "google",
          id,
          displayName:
            typeof model?.displayName === "string" && model.displayName
              ? model.displayName
              : id,
          selectable: true,
          ...(typeof model?.inputTokenLimit === "number"
            ? { contextWindow: model.inputTokenLimit }
            : {})
        });
      }
      pageToken =
        typeof payload?.nextPageToken === "string" && payload.nextPageToken
          ? payload.nextPageToken
          : null;
      if (!pageToken) break;
    }
    return models;
  }

  private async listXai(apiKey: string): Promise<ModelDescriptor[]> {
    const response = await this.fetcher(
      "https://api.x.ai/v1/language-models",
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json"
        }
      }
    );
    const payload = record(await parseJson(response, "xai"));
    const data = Array.isArray(payload?.models)
      ? payload.models
      : Array.isArray(payload?.data)
        ? payload.data
        : [];

    return data.flatMap((item): ModelDescriptor[] => {
      const model = record(item);
      const id =
        typeof model?.id === "string"
          ? model.id
          : typeof model?.name === "string"
            ? model.name
            : "";
      if (!id) return [];
      const contextWindow =
        typeof model?.max_prompt_length === "number"
          ? model.max_prompt_length
          : typeof model?.context_length === "number"
            ? model.context_length
            : undefined;
      const input = strings(model?.input_modalities);
      const output = strings(model?.output_modalities);

      return [{
        provider: "xai",
        id,
        displayName: id,
        selectable: true,
        ...(typeof model?.owned_by === "string"
          ? { ownedBy: model.owned_by }
          : {}),
        ...(contextWindow !== undefined
          ? { contextWindow }
          : {}),
        ...(input ? { inputModalities: input } : {}),
        ...(output ? { outputModalities: output } : {})
      }];
    });
  }
}
