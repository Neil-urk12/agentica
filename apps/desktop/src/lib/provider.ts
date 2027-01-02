import { getOpenRouterApiKey, getOpenRouterModel } from "./openrouter.ts";

export type ProviderKind = "openrouter" | "custom";
export type ProviderPresetId =
  | "nvidia"
  | "groq"
  | "together"
  | "mistral"
  | "deepseek";
export type ProviderProfile = "openrouter" | ProviderPresetId | "custom";

/** A hosted OpenAI-compatible endpoint, with storage kept separate per preset. */
export interface ProviderPreset {
  id: ProviderPresetId;
  name: string;
  baseUrl: string;
  docsUrl: string;
  exampleModel: string;
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: "nvidia",
    name: "NVIDIA API (NIM)",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    docsUrl: "https://build.nvidia.com/models",
    exampleModel: "nvidia/nemotron-3-super-120b-a12b",
  },
  {
    id: "groq",
    name: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    docsUrl: "https://console.groq.com/docs/models",
    exampleModel: "openai/gpt-oss-120b",
  },
  {
    id: "together",
    name: "Together AI",
    baseUrl: "https://api.together.xyz/v1",
    docsUrl: "https://docs.together.ai/docs/serverless-models",
    exampleModel: "deepseek-ai/DeepSeek-V4-Pro",
  },
  {
    id: "mistral",
    name: "Mistral AI",
    baseUrl: "https://api.mistral.ai/v1",
    docsUrl: "https://docs.mistral.ai/getting-started/models/models_overview/",
    exampleModel: "mistral-large-latest",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    docsUrl: "https://api-docs.deepseek.com/",
    exampleModel: "deepseek-chat",
  },
];

/** Optional limits on each reply. A missing value leaves the provider's default. */
export type GenerationSettings = {
  /** Sampling temperature: lower is more predictable, higher more varied. */
  temperature?: number;
  /** The most tokens one reply may use, including any reasoning. */
  maxTokens?: number;
};

export type ProviderConfig = GenerationSettings & {
  kind: ProviderKind;
  baseUrl: string;
  apiKey: string;
  model: string;
  tools: boolean;
  /**
   * The user's declaration that this endpoint and model accept images. Always
   * false for OpenRouter, whose catalog decides per request.
   */
  images: boolean;
};

/** Image input is declared for one endpoint and model, never inherited. */
function imageScope(baseUrl: string, model: string): string {
  return JSON.stringify([baseUrl.trim(), model.trim()]);
}

/** Enable or disable image input for the active profile's current endpoint and model. */
export function saveImageInput(
  enabled: boolean,
  config: Pick<ProviderConfig, "baseUrl" | "model">,
): void {
  savePresetSetting(
    "images",
    enabled ? imageScope(config.baseUrl, config.model) : "",
  );
}

function stored(key: string, fallback = ""): string {
  try {
    return localStorage.getItem(`agentica.${key}`) ?? fallback;
  } catch {
    return fallback;
  }
}

export function saveProviderSetting(
  key:
    | "provider"
    | "customBaseUrl"
    | "customApiKey"
    | "customModel"
    | "customTools",
  value: string,
): void {
  try {
    localStorage.setItem(`agentica.${key}`, value.trim());
  } catch {
    // Storage may be unavailable, as with existing OpenRouter settings.
  }
}

export function getProviderKind(): ProviderKind {
  return stored("provider") === "custom" ? "custom" : "openrouter";
}

function isPresetId(value: string): value is ProviderPresetId {
  return PROVIDER_PRESETS.some((preset) => preset.id === value);
}

/** The saved non-OpenRouter endpoint, retained while OpenRouter is selected. */
function selectedPresetProfile(): ProviderPresetId | "custom" {
  const preset = stored("providerPreset");
  return isPresetId(preset) ? preset : "custom";
}

/** The selected endpoint: OpenRouter, a named preset, or a free-form endpoint. */
export function getProviderProfile(): ProviderProfile {
  return getProviderKind() === "openrouter"
    ? "openrouter"
    : selectedPresetProfile();
}

export function getActivePreset(): ProviderPreset | null {
  const profile = selectedPresetProfile();
  return PROVIDER_PRESETS.find((preset) => preset.id === profile) ?? null;
}

/** Select an endpoint without losing another preset's key or model. */
export function saveProviderProfile(profile: ProviderProfile): void {
  if (profile === "openrouter") {
    saveProviderSetting("provider", "openrouter");
    return;
  }
  saveProviderSetting("provider", "custom");
  try {
    localStorage.setItem("agentica.providerPreset", profile);
  } catch {
    // Storage may be unavailable, as with existing provider settings.
  }
}

/** Save one field for the active preset, including the free-form endpoint. */
export function savePresetSetting(
  field: "baseUrl" | "apiKey" | "model" | "tools" | "images",
  value: string,
): void {
  try {
    localStorage.setItem(
      `agentica.preset.${selectedPresetProfile()}.${field}`,
      value.trim(),
    );
  } catch {
    // Storage may be unavailable, as with existing provider settings.
  }
}

export const GENERATION_LIMITS = {
  temperature: { min: 0, max: 2, integer: false },
  maxTokens: { min: 16, max: 1_000_000, integer: true },
} as const satisfies Record<
  keyof GenerationSettings,
  { min: number; max: number; integer: boolean }
>;

/** A typed or stored value; blank means the provider's own default. */
export function parseGenerationSetting(
  field: keyof GenerationSettings,
  text: string,
): number | "default" | "invalid" {
  if (!text.trim()) return "default";
  const value = Number(text);
  const { min, max, integer } = GENERATION_LIMITS[field];
  const valid = integer ? Number.isInteger(value) : Number.isFinite(value);
  return valid && value >= min && value <= max ? value : "invalid";
}

/**
 * Save one reply setting for the selected provider, OpenRouter included; blank
 * goes back to the provider's default. False when the value is out of range,
 * which leaves the saved one as it was.
 */
export function saveGenerationSetting(
  field: keyof GenerationSettings,
  text: string,
): boolean {
  const value = parseGenerationSetting(field, text);
  if (value === "invalid") return false;
  try {
    localStorage.setItem(
      `agentica.preset.${getProviderProfile()}.${field}`,
      value === "default" ? "" : String(value),
    );
  } catch {
    // Storage may be unavailable, as with existing provider settings.
  }
  return true;
}

/** Only the settings that are set, so unset ones are never sent. */
function generationSettings(profile: ProviderProfile): GenerationSettings {
  const settings: GenerationSettings = {};
  for (const field of ["temperature", "maxTokens"] as const) {
    const value = parseGenerationSetting(
      field,
      stored(`preset.${profile}.${field}`),
    );
    if (typeof value === "number") settings[field] = value;
  }
  return settings;
}

/** Long enough for detailed guidance, small beside the 128 KiB request budget. */
export const MAX_CUSTOM_INSTRUCTIONS = 4_000;

/**
 * The user's standing instructions for the AI assistant, the same for every
 * provider. Empty when none are saved, or when the stored text is unusable.
 */
export function getCustomInstructions(): string {
  const text = stored("customInstructions").trim();
  return text.length <= MAX_CUSTOM_INSTRUCTIONS ? text : "";
}

function storeCustomInstructions(text: string): boolean {
  try {
    localStorage.setItem("agentica.customInstructions", text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Save the instructions; blank removes them. Text over the limit is refused
 * rather than cut. Every keystroke is saved, so by then the start of that text
 * is already in use: `before`, the instructions from before the edit, replaces it.
 */
export function saveCustomInstructions(
  text: string,
  before = getCustomInstructions(),
): "saved" | "too-long" | "unavailable" {
  const value = text.trim();
  const fits = value.length <= MAX_CUSTOM_INSTRUCTIONS;
  if (fits && storeCustomInstructions(value)) return "saved";
  storeCustomInstructions(before);
  return fits ? "unavailable" : "too-long";
}

export function getCustomProvider(): ProviderConfig {
  const profile = selectedPresetProfile();
  const preset = PROVIDER_PRESETS.find((entry) => entry.id === profile);
  const read = (field: "baseUrl" | "apiKey" | "model"): string => {
    let value: string | null = null;
    try {
      value = localStorage.getItem(`agentica.preset.${profile}.${field}`);
    } catch {
      // Storage may be unavailable; presets fall back to their defaults.
    }
    if (value !== null) return value;
    if (profile !== "custom") return "";
    // Profiles predate preset storage, so keep their settings working.
    const legacy = {
      baseUrl: "customBaseUrl",
      apiKey: "customApiKey",
      model: "customModel",
    } as const;
    return stored(legacy[field]);
  };
  const fallbackTools =
    profile === "custom" ? stored("customTools", "true") : "true";
  const baseUrl = read("baseUrl") || preset?.baseUrl || "";
  const model = read("model");
  return {
    kind: "custom",
    baseUrl,
    apiKey: read("apiKey"),
    model,
    tools: stored(`preset.${profile}.tools`, fallbackTools) === "true",
    images: stored(`preset.${profile}.images`) === imageScope(baseUrl, model),
    ...generationSettings(profile),
  };
}

export function getProviderConfig(): ProviderConfig {
  return getProviderKind() === "custom"
    ? getCustomProvider()
    : {
        kind: "openrouter",
        baseUrl: "https://openrouter.ai/api/v1",
        apiKey: getOpenRouterApiKey(),
        model: getOpenRouterModel(),
        tools: true,
        images: false,
        ...generationSettings("openrouter"),
      };
}

/**
 * The base URL requests are sent to: HTTPS, or HTTP on localhost, with no
 * credentials, query, fragment, trailing slash, or pasted /chat/completions or
 * /models, so chat requests and model lists use the same server address.
 */
export function normalizeBaseUrl(baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(baseUrl.trim());
  } catch {
    throw new Error(
      "Enter a valid provider base URL in Settings, including /v1 if required.",
    );
  }
  const loopback = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(
      "Provider base URL in Settings must use HTTPS (or HTTP on localhost), without credentials, query, or fragment.",
    );
  return `${url.origin}${url.pathname}`
    .replace(/\/+$/, "")
    .replace(/\/(chat\/completions|models)$/, "");
}

/** Azure OpenAI: both forms its v1 API documents, one name per resource. */
const AZURE_HOSTS = ["openai.azure.com", "services.ai.azure.com"];

/** Hosts, with their subdomains, that serve OpenAI's own models. */
const OPENAI_HOSTS = [
  // Regional addresses such as eu.api.openai.com follow the same rules.
  "api.openai.com",
  ...AZURE_HOSTS,
];

/** Whether requests go to one of these hosts. Expects a validated config. */
function servedBy(config: ProviderConfig | undefined, hosts: string[]) {
  if (config?.kind !== "custom") return false;
  const { hostname } = new URL(config.baseUrl);
  return hosts.some(
    (host) => hostname === host || hostname.endsWith(`.${host}`),
  );
}

/**
 * The request field that caps a reply. OpenAI deprecated `max_tokens`, and its
 * reasoning models refuse it; other servers may not know the newer name.
 * Expects a validated config.
 */
export function maxTokensField(
  config: ProviderConfig | undefined,
): "max_tokens" | "max_completion_tokens" {
  return servedBy(config, OPENAI_HOSTS)
    ? "max_completion_tokens"
    : "max_tokens";
}

/**
 * The longest tool description the server takes, or undefined for no known
 * limit. Azure OpenAI documents 1,024 characters. Expects a validated config.
 */
export function maxToolDescription(
  config: ProviderConfig | undefined,
): number | undefined {
  return servedBy(config, AZURE_HOSTS) ? 1024 : undefined;
}

export function validateProvider(config: ProviderConfig): ProviderConfig {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  if (!config.model.trim())
    throw new Error("Enter a provider model ID in Settings.");
  if (config.kind === "openrouter" && !config.apiKey.trim())
    throw new Error(
      "OpenRouter API key is required. Please set your API key in Settings.",
    );
  return {
    ...config,
    baseUrl,
    apiKey: config.apiKey.trim(),
    model: config.model.trim(),
  };
}
