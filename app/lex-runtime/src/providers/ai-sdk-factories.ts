import type { LanguageModel } from "ai";
import type { ProviderId } from "./types.js";

export type AiSdkModelFactory = {
  id: ProviderId;
  label: string;
  apiKeyEnvironment:
    | "OPENAI_API_KEY"
    | "ANTHROPIC_API_KEY"
    | "XAI_API_KEY"
    | "GOOGLE_GENERATIVE_AI_API_KEY"
    | "DEEPSEEK_API_KEY";
  packageName:
    | "@ai-sdk/openai"
    | "@ai-sdk/anthropic"
    | "@ai-sdk/xai"
    | "@ai-sdk/google"
    | "@ai-sdk/deepseek";
  createModel(args: {
    apiKey: string;
    model: string;
  }): Promise<LanguageModel>;
};

export const AI_SDK_MODEL_FACTORIES: Record<
  ProviderId,
  AiSdkModelFactory
> = {
  openai: {
    id: "openai",
    label: "OpenAI",
    apiKeyEnvironment: "OPENAI_API_KEY",
    packageName: "@ai-sdk/openai",
    async createModel({ apiKey, model }) {
      const { createOpenAI } = await import("@ai-sdk/openai");
      const openai = createOpenAI({ apiKey });
      return openai.responses(model);
    }
  },

  anthropic: {
    id: "anthropic",
    label: "Anthropic",
    apiKeyEnvironment: "ANTHROPIC_API_KEY",
    packageName: "@ai-sdk/anthropic",
    async createModel({ apiKey, model }) {
      const { createAnthropic } = await import("@ai-sdk/anthropic");
      const anthropic = createAnthropic({ apiKey });
      return anthropic(model);
    }
  },

  xai: {
    id: "xai",
    label: "xAI",
    apiKeyEnvironment: "XAI_API_KEY",
    packageName: "@ai-sdk/xai",
    async createModel({ apiKey, model }) {
      const { createXai } = await import("@ai-sdk/xai");
      const xai = createXai({ apiKey });
      return xai(model);
    }
  },

  google: {
    id: "google",
    label: "Google Gemini",
    apiKeyEnvironment: "GOOGLE_GENERATIVE_AI_API_KEY",
    packageName: "@ai-sdk/google",
    async createModel({ apiKey, model }) {
      const { createGoogleGenerativeAI } = await import("@ai-sdk/google");
      const google = createGoogleGenerativeAI({ apiKey });
      return google(model);
    }
  },

  // DeepSeek API only (no subscription client). Processing location is not stated in its
  // API documentation: the UI warns before it is enabled (api-docs.deepseek.com, 2026-12-19).
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    apiKeyEnvironment: "DEEPSEEK_API_KEY",
    packageName: "@ai-sdk/deepseek",
    async createModel({ apiKey, model }) {
      const { createDeepSeek } = await import("@ai-sdk/deepseek");
      const deepseek = createDeepSeek({ apiKey });
      return deepseek(model);
    }
  }
};

export async function smokeTestAiSdkFactories(): Promise<
  Array<{
    provider: ProviderId;
    packageName: string;
    pass: boolean;
    error?: string;
  }>
> {
  const modelIds: Record<ProviderId, string> = {
    openai: "gpt-test",
    anthropic: "claude-test",
    xai: "grok-test",
    google: "gemini-test",
    deepseek: "deepseek-flash"
  };

  const results = [];
  for (const id of ["openai", "anthropic", "xai", "google", "deepseek"] as const) {
    const factory = AI_SDK_MODEL_FACTORIES[id];
    try {
      const model = await factory.createModel({
        apiKey: "test-key-no-network-call",
        model: modelIds[id]
      });
      results.push({
        provider: id,
        packageName: factory.packageName,
        pass: Boolean(model)
      });
    } catch (error) {
      results.push({
        provider: id,
        packageName: factory.packageName,
        pass: false,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }
  return results;
}
