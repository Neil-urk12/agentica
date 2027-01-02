import type { RuntimeResult } from "@agentica/protocol";
import {
  runCanvasTurn,
  type Budget,
  type HarnessDeps,
  type TurnResult,
} from "./canvas-harness.ts";
import {
  maxTokensField,
  maxToolDescription,
  normalizeBaseUrl,
  validateProvider,
  type ProviderConfig,
} from "./provider.ts";
import { isTauri } from "@tauri-apps/api/core";

export const DEFAULT_MODEL = "openrouter/free";

const KEY_STORAGE = "agentica.openrouterApiKey";
const MODEL_STORAGE = "agentica.openrouterModel";

export function getOpenRouterApiKey(): string {
  try {
    const stored = localStorage.getItem(KEY_STORAGE);
    if (stored !== null && stored !== undefined) return stored.trim();
  } catch {
    // Storage may be unavailable
  }
  return "";
}

export function setOpenRouterApiKey(key: string): void {
  try {
    localStorage.setItem(KEY_STORAGE, key.trim());
  } catch {
    // Storage may be unavailable
  }
}

export function getOpenRouterModel(): string {
  try {
    const stored = localStorage.getItem(MODEL_STORAGE);
    if (stored && stored.trim()) return stored.trim();
  } catch {
    // Storage may be unavailable
  }
  return DEFAULT_MODEL;
}

export function setOpenRouterModel(model: string): void {
  try {
    localStorage.setItem(MODEL_STORAGE, model.trim() || DEFAULT_MODEL);
  } catch {
    // Storage may be unavailable
  }
}

export interface OpenRouterChatResponse {
  choices?: Array<{
    message?: {
      role?: string;
      content?: string;
    };
    finish_reason?: string;
  }>;
  error?: {
    message?: string;
    code?: number | string;
  };
}

export async function canvasToolSupport(
  model: string,
  signal?: AbortSignal,
): Promise<boolean> {
  // The free router filters models by requested features, including tools.
  if (model === DEFAULT_MODEL) return true;
  const response = await fetch("https://openrouter.ai/api/v1/models", {
    signal,
  });
  if (!response.ok)
    throw new Error(
      "Could not check the model's canvas tool support. Check your connection and retry.",
    );
  const catalog = (await response.json()) as {
    data?: { id: string; supported_parameters?: string[] }[];
  };
  const entry = catalog.data?.find((entry) => entry.id === model);
  if (!entry)
    throw new Error(
      "This model was not found in OpenRouter's catalog. Check the model in Settings.",
    );
  return entry.supported_parameters?.includes("tools") ?? false;
}

/**
 * Whether OpenRouter's catalog lists `image` among the model's input
 * modalities. Router IDs such as openrouter/free are checked the same way:
 * unlike tools, image input is not a filter the router guarantees. Throws when
 * capability cannot be established, so images are neither sent nor dropped.
 */
export async function imageInputSupport(
  model: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const unknown = (reason: string) =>
    new Error(
      `${reason} Retry, or choose a model that accepts images in Settings. The selected images were not sent.`,
    );
  let response: Response;
  try {
    response = await fetch("https://openrouter.ai/api/v1/models", { signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw unknown("Could not check whether this model accepts images.");
  }
  if (!response.ok)
    throw unknown("Could not check whether this model accepts images.");
  const catalog = (await response.json().catch(() => null)) as {
    data?: { id: string; architecture?: { input_modalities?: unknown } }[];
  } | null;
  const entry = catalog?.data?.find((entry) => entry.id === model);
  if (!entry)
    throw unknown(
      `${model} is not in OpenRouter's catalog, so its image support is unknown.`,
    );
  const modalities = entry.architecture?.input_modalities;
  if (!Array.isArray(modalities))
    throw unknown(`OpenRouter does not list the input types ${model} accepts.`);
  return modalities.includes("image");
}

/** The model's context window in tokens from OpenRouter's public catalog, if listed. */
export async function contextWindow(
  model: string,
  signal?: AbortSignal,
): Promise<number | undefined> {
  const response = await fetch("https://openrouter.ai/api/v1/models", {
    signal,
  });
  if (!response.ok) return undefined;
  const catalog = (await response.json()) as {
    data?: { id: string; context_length?: unknown }[];
  };
  const size = catalog.data?.find(
    (entry) => entry.id === model,
  )?.context_length;
  return Number.isSafeInteger(size) && (size as number) > 0
    ? (size as number)
    : undefined;
}

/**
 * Custom providers go through the desktop app's native HTTP client, so they
 * need no CORS support; OpenRouter and browser mode use the page's fetch.
 */
async function providerTransport(provider: ProviderConfig | undefined) {
  const nativeHttp = provider?.kind === "custom" && isTauri();
  return {
    send: nativeHttp ? (await import("@tauri-apps/plugin-http")).fetch : fetch,
    options: nativeHttp ? { maxRedirections: 0, connectTimeout: 30_000 } : {},
  };
}

async function postChat(
  provider: ProviderConfig | undefined,
  apiKey: string,
  body: string,
  signal: AbortSignal,
) {
  const { send, options } = await providerTransport(provider);
  return send(
    `${provider?.baseUrl ?? "https://openrouter.ai/api/v1"}/chat/completions`,
    {
      method: "POST",
      signal,
      redirect: "error",
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        ...(provider?.kind !== "custom"
          ? { "HTTP-Referer": "https://agentica.app", "X-Title": "Agentica" }
          : {}),
      },
      body,
    },
  );
}

export type ProviderCheck = (
  | { result: "ok" }
  | { result: "key" }
  | { result: "unreachable" }
  | { result: "other"; detail: string }
) & {
  /** The HTTP status of the provider's response, when one arrived. */
  status?: number;
  /** Milliseconds from sending the check until the response arrived. */
  ms?: number;
};

const CHECK_TIMEOUT_MS = 30_000;

/** What OpenRouter says when the reason is the one the model's own host sent. */
const RELAYED_ERROR = /^provider returned error\.?$/i;

/**
 * The message inside a parsed error: a plain string, OpenAI's `error.message`,
 * or `detail`, which can be a list with one entry per refused field.
 */
function errorText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value))
    return value.map(errorText).filter(Boolean).join("; ");
  if (!value || typeof value !== "object") return "";
  const { error, detail, message, msg, loc, metadata } = value as Record<
    string,
    unknown
  >;
  if (typeof msg === "string") {
    const field = Array.isArray(loc)
      ? loc.filter((part) => part !== "body").join(".")
      : "";
    return field ? `${field}: ${msg}` : msg;
  }
  const text = errorText(error) || errorText(detail) || errorText(message);
  if (!RELAYED_ERROR.test(text.trim())) return text;
  // OpenRouter keeps the host's own answer, often as JSON text, beside this.
  const raw = (metadata as { raw?: unknown } | null | undefined)?.raw;
  return (typeof raw === "string" ? bodyText(raw) : errorText(raw)) || text;
}

/** The message in an error body; an HTML page or JSON without one has none. */
function bodyText(body: string): string {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    // Plain-text bodies are shown as received; HTML pages are not.
    return /^\s*</.test(body) ? "" : body;
  }
  return errorText(data);
}

/**
 * The message in an error body, if the provider sent one. The key and inline
 * image data are taken out before it is shortened, so no part of either is
 * shown or saved with the chat, even if a provider echoes the request.
 */
function errorDetail(body: string, key: string): string {
  return (
    redact(bodyText(body), key)
      // No ":" before the comma, so repeated "data:" text is only read once.
      .replace(/data:[^\s"',:]*,[^\s"']*/gi, "[data]")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 200)
      // Half an emoji, from the cut or the provider, can't be saved with the chat.
      .replace(/\p{Surrogate}/gu, "")
      .replace(/\.$/, "")
  );
}

/** Never echo the key back, even if a provider includes it in an error. */
function redact(text: string, key: string): string {
  return key.length >= 8 ? text.replaceAll(key, "[redacted]") : text;
}

/** Sends one tiny request with the given settings, the same way canvas calls do. */
export async function checkProvider(
  config: ProviderConfig,
  signal: AbortSignal,
): Promise<ProviderCheck> {
  let provider: ProviderConfig;
  try {
    provider = validateProvider(config);
  } catch (error) {
    return {
      result: "other",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
  const checked = new Intl.ListFormat("en").format([
    "model",
    ...(provider.temperature !== undefined ? ["temperature"] : []),
    ...(provider.maxTokens !== undefined ? ["max tokens"] : []),
  ]);
  // A check that never answers should report, not wait for the turn limit.
  const timer = new AbortController();
  const stop = () => timer.abort(signal.reason);
  signal.addEventListener("abort", stop, { once: true });
  const timeout = setTimeout(() => timer.abort(), CHECK_TIMEOUT_MS);
  try {
    signal.throwIfAborted();
    const set =
      provider.temperature !== undefined || provider.maxTokens !== undefined;
    // Canvas requests with tools make OpenRouter honor every setting; without
    // that it drops one the model doesn't take, and the check would pass. If
    // the catalog can't be read, the strict request says what is wrong.
    const strict =
      set &&
      provider.kind !== "custom" &&
      (await canvasToolSupport(provider.model, timer.signal).catch(() => true));
    signal.throwIfAborted();
    timer.signal.throwIfAborted();
    const body = JSON.stringify({
      model: provider.model,
      messages: [{ role: "user", content: "Reply with OK." }],
      ...(strict ? { provider: { require_parameters: true } } : {}),
      // The user's own settings, so one the model refuses shows up here.
      ...(provider.temperature !== undefined
        ? { temperature: provider.temperature }
        : {}),
      [maxTokensField(provider)]: provider.maxTokens ?? 16,
    });
    const started = performance.now();
    const response = await postChat(
      provider,
      provider.apiKey,
      body,
      timer.signal,
    );
    signal.throwIfAborted();
    timer.signal.throwIfAborted();
    const answered = {
      status: response.status,
      ms: Math.max(0, Math.round(performance.now() - started)),
    };
    if (response.status === 401 || response.status === 403)
      return { result: "key", ...answered };
    if (!response.ok) {
      // The provider's own message names retired or unknown models.
      const reason = errorDetail(
        await response.text().catch((error) => {
          if (timer.signal.aborted) throw error;
          return "";
        }),
        provider.apiKey,
      );
      signal.throwIfAborted();
      timer.signal.throwIfAborted();
      return {
        result: "other",
        detail: `The AI service returned error ${response.status}${reason ? `: ${reason}` : ""}. Check the ${checked} in Advanced.`,
        ...answered,
      };
    }
    try {
      const data = (await response.json()) as OpenRouterChatResponse | null;
      signal.throwIfAborted();
      timer.signal.throwIfAborted();
      const choice = Array.isArray(data?.choices) ? data.choices[0] : undefined;
      const content = choice?.message?.content;
      if (!data?.error && typeof content === "string" && content.trim())
        return { result: "ok", ...answered };
      // Reasoning models can spend the probe's tiny token budget before writing
      // an answer. A truncated completion still proves the endpoint, key, and
      // model work, so the check should not call a working provider broken.
      if (!data?.error && choice?.message && choice.finish_reason === "length")
        return { result: "ok", ...answered };
    } catch (error) {
      if (timer.signal.aborted) throw error;
    }
    return {
      result: "other",
      detail:
        "The AI service did not return a valid answer. Check the model in Advanced and your API key.",
      ...answered,
    };
  } catch (error) {
    if (signal.aborted) throw error;
    if (timer.signal.aborted)
      return {
        result: "other",
        detail: `No answer within ${CHECK_TIMEOUT_MS / 1000} seconds. The service may be slow or unreachable; check the server address and model.`,
      };
    return { result: "unreachable" };
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", stop);
  }
}

export type ModelList =
  | { result: "ok"; models: string[] }
  | { result: "key" }
  | { result: "unreachable" }
  | { result: "other"; detail: string };

const MAX_LISTED_MODELS = 5_000;

/** A list entry's model ID: a plain string, or an object's `id` or `name`. */
function modelId(entry: unknown): unknown {
  if (typeof entry === "string") return entry;
  if (!entry || typeof entry !== "object") return undefined;
  const { id, name } = entry as { id?: unknown; name?: unknown };
  return typeof id === "string" ? id : name;
}

/**
 * Model IDs from a model list body, sorted and without duplicates. Accepts the
 * OpenAI shape (`{ data: [{ id }] }`) and the common variants some servers
 * send: a bare array, a `models` array, plain strings, or `name` without `id`.
 */
export function parseModelList(body: unknown): string[] {
  const list = body as { data?: unknown; models?: unknown } | null;
  const data = list?.data;
  const models = list?.models;
  let entries: unknown[] = [];
  if (Array.isArray(body)) entries = body;
  else if (Array.isArray(data)) entries = data;
  else if (Array.isArray(models)) entries = models;
  const ids = new Set<string>();
  for (const entry of entries) {
    const value = modelId(entry);
    if (typeof value !== "string") continue;
    const id = value.trim();
    // A model ID is one short line; anything else is not worth offering.
    const oneLine = [...id].every((char) => char.charCodeAt(0) >= 0x20);
    if (id && id.length <= 300 && oneLine) ids.add(id);
    if (ids.size >= MAX_LISTED_MODELS) break;
  }
  return [...ids].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }),
  );
}

/**
 * Asks an OpenAI-compatible server which models it offers, with
 * `GET {base}/models` and the same address rules, transport, and key as canvas
 * requests. Typing a model ID stays available when this fails, so every
 * failure is a result rather than an error.
 */
export async function listProviderModels(
  config: Pick<ProviderConfig, "kind" | "baseUrl" | "apiKey">,
  signal: AbortSignal,
): Promise<ModelList> {
  let baseUrl: string;
  try {
    // A pasted model list address points at the same server.
    baseUrl = normalizeBaseUrl(config.baseUrl);
  } catch (error) {
    return {
      result: "other",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
  const provider = { ...config, baseUrl } as ProviderConfig;
  const apiKey = config.apiKey.trim();
  const timer = new AbortController();
  const stop = () => timer.abort(signal.reason);
  signal.addEventListener("abort", stop, { once: true });
  const timeout = setTimeout(() => timer.abort(), CHECK_TIMEOUT_MS);
  try {
    signal.throwIfAborted();
    const { send, options } = await providerTransport(provider);
    const response = await send(`${baseUrl}/models`, {
      method: "GET",
      signal: timer.signal,
      redirect: "error",
      ...options,
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    });
    signal.throwIfAborted();
    timer.signal.throwIfAborted();
    if (response.status === 401 || response.status === 403)
      return { result: "key" };
    if (!response.ok) {
      const reason = errorDetail(
        await response.text().catch((error) => {
          if (timer.signal.aborted) throw error;
          return "";
        }),
        apiKey,
      );
      signal.throwIfAborted();
      timer.signal.throwIfAborted();
      return {
        result: "other",
        detail:
          response.status === 404 || response.status === 405
            ? "This server doesn't list its models. Type the model ID instead."
            : `The server returned error ${response.status}${reason ? `: ${reason}` : ""}. Type the model ID instead.`,
      };
    }
    let models: string[] = [];
    try {
      models = parseModelList(await response.json());
    } catch (error) {
      if (timer.signal.aborted) throw error;
    }
    signal.throwIfAborted();
    timer.signal.throwIfAborted();
    if (models.length) return { result: "ok", models };
    return {
      result: "other",
      detail:
        "The server answered but listed no models. Type the model ID instead.",
    };
  } catch (error) {
    if (signal.aborted) throw error;
    if (timer.signal.aborted)
      return {
        result: "other",
        detail: `No answer within ${CHECK_TIMEOUT_MS / 1000} seconds. Check the server address, or type the model ID instead.`,
      };
    return { result: "unreachable" };
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", stop);
  }
}

/** Bind the canvas agent harness to the configured provider's transport. */
export async function runCanvasAgent(
  start: RuntimeResult<"conversation.start">,
  options: {
    signal: AbortSignal;
    tools: boolean;
    read: HarnessDeps["read"];
    mcp?: HarnessDeps["mcp"];
    images?: HarnessDeps["images"];
    instructions?: HarnessDeps["instructions"];
    apiKey?: string;
    provider?: ProviderConfig;
    budget?: Budget;
  },
): Promise<TurnResult> {
  const provider = options.provider
    ? validateProvider(options.provider)
    : undefined;
  const nativeHttp = provider?.kind === "custom" && isTauri();
  const apiKey = (
    provider?.apiKey ??
    options.apiKey ??
    getOpenRouterApiKey()
  ).trim();
  if (!apiKey && provider?.kind !== "custom")
    throw new Error(
      "OpenRouter API key is required. Please set your API key in Settings.",
    );
  return runCanvasTurn(start, {
    signal: options.signal,
    tools: options.tools,
    read: options.read,
    mcp: options.mcp,
    maxToolDescription: maxToolDescription(provider),
    images: options.images,
    instructions: options.instructions,
    budget: options.budget,
    label: provider?.kind === "custom" ? "Provider" : "OpenRouter",
    request: {
      model: provider?.model ?? start.turn.model,
      ...(options.tools && provider?.kind !== "custom"
        ? { provider: { require_parameters: true } }
        : {}),
      ...(provider?.temperature !== undefined
        ? { temperature: provider.temperature }
        : {}),
      ...(provider?.maxTokens !== undefined
        ? { [maxTokensField(provider)]: provider.maxTokens }
        : {}),
    },
    post: (body, signal) =>
      postChat(provider, apiKey, body, signal).catch((error: unknown) => {
        if (signal.aborted || provider?.kind !== "custom") throw error;
        throw new Error(
          nativeHttp
            ? "Could not reach the custom provider. Check its base URL in Settings, connection, and TLS certificate. Restart the desktop app after updating it."
            : "Could not reach the custom provider. Check its base URL in Settings, connection, and CORS configuration. Redirects are unsupported; use the final API base URL.",
        );
      }),
    refusal: async (response) => {
      // A refused key needs no reason, and such messages can quote credentials.
      if (response.status === 401 || response.status === 403) return "";
      return errorDetail(await response.text(), apiKey);
    },
  });
}
