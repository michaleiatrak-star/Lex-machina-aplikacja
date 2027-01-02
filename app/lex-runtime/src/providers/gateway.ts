import { AsyncLocalStorage } from "node:async_hooks";
import { callSite, recordModelCall, reportUsage } from "./usage-meter.js";
import { answerLanguageInstruction } from "./answer-language.js";
import { withReconnect } from "./reconnect.js";
import type {
  ProviderAdapter,
  ProviderId,
  ProviderStreamParams,
  ProviderStreamResult
} from "./types.js";

export type ProviderFailureCode =
  | "UNKNOWN_PROVIDER"
  | "TOOLS_UNSUPPORTED"
  | "REASONING_UNSUPPORTED"
  | "ACCOUNT_POLICY"
  | "EXECUTION_CANCELLED"
  | "MODEL_CALLS_DISABLED"
  | "PROVIDER_ERROR";

/**
 * The turn the user stopped ("Zatrzymaj" in the chat): every model call made while the turn runs
 * carries this signal, so the turn ends at the call in progress and makes no further one.
 */
export const executionAbort = new AsyncLocalStorage<AbortSignal>();

/**
 * Work the application does without the model (a document rendered from the stored draft): any
 * model call made inside it fails, so a correcting round or a check cannot reach the model.
 */
export const modelCallsDisabled = new AsyncLocalStorage<string>();

export class ProviderGatewayError extends Error {
  constructor(
    readonly code: ProviderFailureCode,
    message: string,
    readonly provider?: ProviderId,
    readonly causeValue?: unknown
  ) {
    super(message);
    this.name = "ProviderGatewayError";
  }
}

export class ProviderRegistry {
  private readonly providers = new Map<ProviderId, ProviderAdapter>();

  register(adapter: ProviderAdapter): void {
    if (this.providers.has(adapter.id)) {
      throw new Error(`Provider already registered: ${adapter.id}`);
    }
    this.providers.set(adapter.id, adapter);
  }

  get(id: ProviderId): ProviderAdapter | undefined {
    return this.providers.get(id);
  }

  list(): ProviderAdapter[] {
    return [...this.providers.values()];
  }
}

/**
 * Server mode: checks an account's plan before each model call (throws with a
 * reason code as message) and records the tokens after it. Without an account
 * scope (desktop, background work) both are no-ops.
 */
export interface ModelCallGuard {
  beforeCall(providerId: ProviderId, model: string): void;
  afterCall(providerId: ProviderId, model: string, usage: ProviderStreamResult["usage"] | null): void;
}

const failureCode = (error: unknown): string => {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return typeof code === "string" ? code : /^[A-Z][A-Z0-9_]{3,}/u.exec(String(message ?? ""))?.[0] ?? "UNCODED";
};

export class ProviderGateway {
  constructor(
    private readonly registry: ProviderRegistry,
    private readonly guard?: ModelCallGuard
  ) {}

  nativeCorpusAccess(providerId: ProviderId, model: string): boolean {
    return this.registry.get(providerId)?.nativeCorpusAccess?.(model) === true;
  }

  supportsImages(providerId: ProviderId, model: string): boolean {
    return this.registry.get(providerId)?.supportsImages?.(model) === true;
  }

  async stream(
    providerId: ProviderId,
    requested: ProviderStreamParams
  ): Promise<ProviderStreamResult> {
    // The interface language (a request in another language than Polish): appended after the
    // prompt, so a cached prefix stays the same.
    const language = answerLanguageInstruction();
    const params: ProviderStreamParams = language
      ? { ...requested, systemPrompt: requested.systemPrompt ? `${requested.systemPrompt}\n\n${language}` : language }
      : { ...requested };
    const disabled = modelCallsDisabled.getStore();
    if (disabled) {
      throw new ProviderGatewayError("MODEL_CALLS_DISABLED", `No model call in this work: ${disabled}.`, providerId);
    }
    const stopped = executionAbort.getStore();
    if (stopped?.aborted) {
      throw new ProviderGatewayError("EXECUTION_CANCELLED", "The user stopped the turn.", providerId);
    }
    if (stopped) {
      params.abortSignal = params.abortSignal ? AbortSignal.any([params.abortSignal, stopped]) : stopped;
    }
    const provider = this.registry.get(providerId);
    if (!provider) {
      throw new ProviderGatewayError(
        "UNKNOWN_PROVIDER",
        `Provider is not registered: ${providerId}`,
        providerId
      );
    }

    if (params.tools?.length && !provider.capabilities.tools) {
      throw new ProviderGatewayError(
        "TOOLS_UNSUPPORTED",
        `Provider ${providerId} does not support tool calling.`,
        providerId
      );
    }

    if (
      params.reasoning &&
      params.reasoning !== "none" &&
      !provider.capabilities.reasoning
    ) {
      throw new ProviderGatewayError(
        "REASONING_UNSUPPORTED",
        `Provider ${providerId} does not support reasoning controls.`,
        providerId
      );
    }

    if (this.guard) {
      try {
        this.guard.beforeCall(providerId, params.model);
      } catch (error) {
        throw new ProviderGatewayError(
          "ACCOUNT_POLICY",
          error instanceof Error ? error.message : String(error),
          providerId,
          error
        );
      }
    }

    const site = callSite(new Error().stack);
    let started = Date.now();
    const sizes = {
      systemChars: params.systemPrompt.length,
      messageChars: params.messages.reduce((sum, message) => sum + (typeof message.content === "string" ? message.content.length : JSON.stringify(message.content).length), 0),
      tools: params.tools?.length ?? 0
    };
    try {
      const result = await withReconnect(params, async (attempt) => {
        started = Date.now();
        try {
          return await provider.stream(attempt);
        } catch (error) {
          recordModelCall({ site, model: params.model, ms: Date.now() - started, ...sizes, failed: true, reason: failureCode(error) });
          throw error;
        }
      });
      reportUsage(result.usage ?? null);
      recordModelCall({ site, model: params.model, ms: Date.now() - started, ...sizes, ...(result.usage ?? {}) });
      this.guard?.afterCall(providerId, params.model, result.usage ?? null);
      return result;
    } catch (error) {
      if (error instanceof ProviderGatewayError) throw error;
      if (stopped?.aborted) throw new ProviderGatewayError("EXECUTION_CANCELLED", "The user stopped the turn.", providerId, error);
      throw new ProviderGatewayError(
        "PROVIDER_ERROR",
        error instanceof Error ? error.message : String(error),
        providerId,
        error
      );
    }
  }
}
