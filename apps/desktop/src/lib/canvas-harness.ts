import {
  CONVERSATION_READ,
  IdSchema,
  LIMITS,
  MAX_FRAME_BYTES,
  type CanvasOperation,
  type RuntimeResult,
} from "@agentica/protocol";
import {
  canvasTools,
  checkedToolOperation,
  stageOperations,
  systemPrompt,
} from "./canvas-agent.ts";
import { mcpToolSpecs, offeredMcpTools, type McpTool } from "./agent-tools.ts";

/** Room left in a 16 KiB runtime frame for the request envelope around MCP arguments. */
const MCP_ARG_BYTES = 12 * 1024;

const ZERO_ID = "00000000-0000-4000-8000-000000000000";

/**
 * Whether one `conversation.finish` request can save this reply and these
 * edits. Characters are not bytes: CJK text fills the frame three times sooner.
 */
function finishFits(reply: string, operations: CanvasOperation[]) {
  const request = {
    protocolVersion: 1,
    id: ZERO_ID,
    method: "conversation.finish",
    params: {
      workspaceId: ZERO_ID,
      canvasId: ZERO_ID,
      turnId: ZERO_ID,
      reply,
      operations,
      status: "complete",
      error: "",
    },
  };
  return (
    new TextEncoder().encode(JSON.stringify(request)).length <= MAX_FRAME_BYTES
  );
}

/** Settle with `work`, or reject as soon as `signal` aborts; the work itself is not stopped. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  let onAbort = () => {};
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
  });
  return Promise.race([work, aborted]).finally(() =>
    signal.removeEventListener("abort", onAbort),
  );
}

/** Limits the harness owns; reads are budgeted by the runtime instead. */
export const BUDGET = Object.freeze({
  rounds: 8,
  toolCalls: 32,
  /** Everything but image data, which is measured as empty strings. */
  requestBytes: 128 * 1024,
  /** The actual serialized request, including base64 image data. */
  totalRequestBytes: 6 * 1024 * 1024,
  toolArgBytes: 16 * 1024,
  ms: 120_000,
});
export type Budget = typeof BUDGET;
/**
 * What can end a turn early: a harness budget, the user's max tokens, or a
 * limit on one reply that the model or server has of its own.
 */
export type TurnLimit = keyof Budget | "maxTokens" | "reply";
const LIMIT_NAMES: Record<TurnLimit, string> = {
  rounds: "model request",
  toolCalls: "tool call",
  requestBytes: "request size",
  totalRequestBytes: "request size with images",
  toolArgBytes: "tool argument size",
  ms: "time",
  maxTokens: "max tokens",
  reply: "reply length",
};

/** Read rejections the model caused and can recover from; anything else ends the turn. */
const MODEL_READ_ERRORS = new Set([
  "SCOPE_DENIED",
  "BUDGET_EXCEEDED",
  "INVALID_PARAMS",
]);

type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };
type Message = {
  role: "system" | "user" | "assistant" | "tool";
  /** Parts only on the current user message, when it carries images. */
  content: string | null | ContentPart[];
  tool_calls?: ToolCall[];
  tool_call_id?: string;
};
type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};
type ChatReply = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
};

export type HarnessDeps = {
  signal: AbortSignal;
  tools: boolean;
  /** The user's custom instructions, added to the system message. */
  instructions?: string;
  /** Model ID and provider-specific request fields. */
  request: Record<string, unknown>;
  /** "OpenRouter" or "Provider", for error messages. */
  label: string;
  post(body: string, signal: AbortSignal): Promise<ChatReply>;
  /** The provider's reason for refusing a request, safe to show and save. */
  refusal?(response: Pick<ChatReply, "status" | "text">): Promise<string>;
  read(nodeIds: string[]): Promise<RuntimeResult<"conversation.read">>;
  /** Enabled read-only MCP tools for this turn, and the runtime call that runs them. */
  mcp?: {
    tools: McpTool[];
    call(
      server: string,
      tool: string,
      args: Record<string, unknown>,
    ): Promise<RuntimeResult<"mcp.call">>;
  };
  /** Longer MCP tool descriptions are cut, for providers that refuse them. */
  maxToolDescription?: number;
  /**
   * Selected images prepared for this turn only. They are sent with the
   * current user message on every round and never saved or replayed.
   */
  images?: readonly ImageInput[];
  budget?: Budget;
};

/** A validated selected image; `dataUrl` must stay out of storage, logs, and errors. */
export type ImageInput = Readonly<{
  artifactId: string;
  name: string;
  dataUrl: string;
}>;

export type TurnResult = {
  reply: string;
  operations: CanvasOperation[];
  /** The limit that ended the turn before the model finished, if any. */
  partial?: TurnLimit;
  /** Tokens the last model request used, when the provider reports them. */
  tokens?: number;
};

class Exhausted extends Error {
  readonly limit: TurnLimit;
  constructor(limit: TurnLimit, message: string) {
    super(message);
    this.limit = limit;
  }
}

type Usage = {
  total_tokens?: unknown;
  prompt_tokens?: unknown;
  completion_tokens?: unknown;
};

/**
 * Tokens one reply used, reasoning included, when the provider reports them.
 * Some leave reasoning out of `completion_tokens` but count it in the total.
 */
function replyTokens(usage: Usage | null | undefined): number | undefined {
  const count = (value: unknown) =>
    Number.isSafeInteger(value) && (value as number) >= 0
      ? (value as number)
      : undefined;
  const completion = count(usage?.completion_tokens);
  const total = count(usage?.total_tokens);
  const prompt = count(usage?.prompt_tokens);
  if (completion === undefined) return undefined;
  return total !== undefined && prompt !== undefined
    ? Math.max(completion, total - prompt)
    : completion;
}

/** Embedded `<` is escaped so data can never close its delimiter. */
const data = (value: unknown) =>
  JSON.stringify(value).replaceAll("<", "\\u003c");

function checkedReadIds(args: unknown): string[] {
  const ids =
    args && typeof args === "object" && !Array.isArray(args)
      ? (args as { nodeIds?: unknown }).nodeIds
      : undefined;
  if (
    !Array.isArray(ids) ||
    ids.length < 1 ||
    ids.length > CONVERSATION_READ.nodes ||
    new Set(ids).size !== ids.length ||
    !ids.every((id) => IdSchema.safeParse(id).success)
  )
    throw new Error(
      `canvas_read needs nodeIds: 1–${CONVERSATION_READ.nodes} unique object IDs from the outline.`,
    );
  return ids;
}

/** One canvas agent turn: budgets, tool allowlist, and transcript. Never edits the canvas. */
export async function runCanvasTurn(
  start: RuntimeResult<"conversation.start">,
  deps: HarnessDeps,
): Promise<TurnResult> {
  const budget = deps.budget ?? BUDGET;
  const { label } = deps;
  // The timeout is its own controller so a user cancel is never mistaken for it.
  const timeout = new AbortController();
  const turn = new AbortController();
  const cancel = () => turn.abort(deps.signal.reason);
  if (deps.signal.aborted) cancel();
  deps.signal.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => {
    timeout.abort();
    turn.abort();
  }, budget.ms);
  const signal = turn.signal;

  const external = deps.tools
    ? offeredMcpTools(deps.mcp?.tools ?? [])
    : new Map<string, McpTool>();
  const messages: Message[] = [
    {
      role: "system",
      content: systemPrompt(deps.tools, external.size > 0, deps.instructions),
    },
  ];
  for (const previous of start.history) {
    messages.push({ role: "user", content: previous.prompt });
    if (previous.reply)
      messages.push({
        role: "assistant",
        content: `${previous.reply}\n[Previous turn status: ${previous.status}. Only applied proposals changed canvas objects.]`,
      });
  }
  const prompt = `${start.turn.prompt}\n\n<canvas-data>\n${data({
    proposalAnchor: start.turn.anchor,
    writeScope: start.context,
    outline: start.outline,
  })}\n</canvas-data>`;
  const images = deps.images ?? [];
  messages.push({
    role: "user",
    content: images.length
      ? [
          { type: "text", text: prompt },
          ...images.flatMap((image): ContentPart[] => [
            {
              type: "text",
              text: `<attached-image>\n${data({ name: image.name, artifactId: image.artifactId })}\n</attached-image>`,
            },
            { type: "image_url", image_url: { url: image.dataUrl } },
          ]),
        ]
      : prompt,
  });
  let operations: CanvasOperation[] = [];
  let toolCalls = 0;
  let lastToolError = "";
  let lastText = "";
  let tokens: number | undefined;
  const callIds = new Set<string>();
  const withTokens = (result: TurnResult): TurnResult =>
    tokens === undefined ? result : { ...result, tokens };

  const maxTokens =
    deps.request.max_tokens ?? deps.request.max_completion_tokens;
  // Models differ in the reply settings they accept, so name them when sent.
  const checks =
    maxTokens !== undefined || deps.request.temperature !== undefined
      ? "tool support, temperature and max tokens, or API key"
      : "tool support, or API key";

  async function loop(): Promise<TurnResult> {
    for (let round = 0; round < budget.rounds; round++) {
      signal.throwIfAborted();
      const request = {
        ...deps.request,
        messages,
        ...(deps.tools
          ? {
              tools: [
                ...canvasTools(),
                ...mcpToolSpecs(external, deps.maxToolDescription),
              ],
            }
          : {}),
      };
      const body = JSON.stringify(request);
      const textBody = images.length
        ? JSON.stringify(request, (key, value) =>
            key === "image_url" ? { url: "" } : value,
          )
        : body;
      const over =
        new TextEncoder().encode(textBody).length - budget.requestBytes;
      if (over > 0) {
        // Named only when the request would fit without them.
        const instructions = new TextEncoder().encode(
          JSON.stringify(deps.instructions?.trim() ?? ""),
        ).length;
        throw new Exhausted(
          "requestBytes",
          over < instructions
            ? `Conversation, canvas context, and your custom instructions exceed the ${budget.requestBytes / 1024} KiB request budget. Shorten the instructions in Settings, select fewer objects, or use a new canvas; nothing was truncated.`
            : `Conversation and canvas context exceed the ${budget.requestBytes / 1024} KiB request budget. Select fewer objects or use a new canvas; nothing was truncated.`,
        );
      }
      if (new TextEncoder().encode(body).length > budget.totalRequestBytes)
        throw new Exhausted(
          "totalRequestBytes",
          `The request with its selected images exceeds the ${budget.totalRequestBytes / (1024 * 1024)} MiB limit. Select fewer or smaller images; nothing was sent or truncated.`,
        );
      const response = await deps.post(body, signal);
      if (!response.ok) {
        // An unreadable reason leaves the status, which is enough to go on.
        const reason = await deps.refusal?.(response).catch(() => "");
        signal.throwIfAborted();
        throw new Error(
          `${label} request failed (${response.status})${reason ? `: ${reason}` : ""}. Check the model's availability, ${checks} in Settings.`,
        );
      }
      const reply = (await response.json()) as {
        error?: { message?: string; code?: number | string };
        usage?: Usage | null;
        choices?: {
          finish_reason?: string;
          message?: { content?: string | null; tool_calls?: ToolCall[] };
        }[];
      } | null;
      if (reply?.error) {
        // The provider can fail after answering 200; its status is in the body.
        const reason = await deps
          .refusal?.({
            status: Number(reply.error.code),
            text: async () => JSON.stringify(reply),
          })
          .catch(() => "");
        throw new Error(
          `${label} could not complete this request${reason ? `: ${reason}` : ""}. Check model availability and your API key in Settings.`,
        );
      }
      const used = reply?.usage?.total_tokens;
      if (Number.isSafeInteger(used) && (used as number) >= 0)
        tokens = used as number;
      const choice = reply?.choices?.[0];
      const message = choice?.message;
      if (
        !message ||
        (message.content != null && typeof message.content !== "string")
      )
        throw new Error(`${label} returned an invalid response.`);
      // The cut-off reply is dropped whole, since its edits may be incomplete.
      if (choice?.finish_reason === "length") {
        if (typeof maxTokens !== "number")
          throw new Exhausted(
            "reply",
            "The model response was cut short. Ask for a smaller change; nothing was applied.",
          );
        // Raising the user's limit is no help when another one came first. The
        // margin allows for providers that count a few tokens differently.
        const spent = replyTokens(reply?.usage);
        if (spent !== undefined && spent < maxTokens * 0.9)
          throw new Exhausted(
            "reply",
            "The model response was cut short well before your max tokens, probably by the model's or server's own limit. Ask for a smaller change; nothing was applied.",
          );
        throw new Exhausted(
          "maxTokens",
          "The model response reached the max tokens limit. Raise it in Settings › Advanced, or ask for a smaller change; nothing was applied.",
        );
      }
      const calls = message.tool_calls ?? [];
      if (!Array.isArray(calls))
        throw new Error("Invalid tool calls returned by the model.");
      if (!calls.length) {
        const text = message.content?.trim();
        if (!text) throw new Error(`${label} returned an empty response.`);
        if (text.length > LIMITS.text)
          throw new Error(
            "The reply exceeds the text limit. Ask for a shorter answer; nothing was truncated.",
          );
        if (!finishFits(text, operations))
          throw new Error(
            "The reply and its proposed edits are too large to save. Ask for a shorter answer or fewer changes; nothing was applied.",
          );
        return withTokens({ reply: text, operations });
      }
      if (!deps.tools)
        throw new Error("The model called canvas tools it was not offered.");
      if (toolCalls + calls.length > budget.toolCalls)
        throw new Exhausted(
          "toolCalls",
          `The model exceeded its ${budget.toolCalls}-tool-call limit.`,
        );
      toolCalls += calls.length;
      if (message.content?.trim()) lastText = message.content.trim();
      messages.push({
        role: "assistant",
        content: message.content ?? null,
        tool_calls: calls,
      });
      for (const call of calls) {
        signal.throwIfAborted();
        if (
          !call ||
          typeof call.id !== "string" ||
          !call.id ||
          callIds.has(call.id) ||
          call.type !== "function" ||
          typeof call.function?.name !== "string" ||
          typeof call.function.arguments !== "string" ||
          new TextEncoder().encode(call.function.arguments).length >
            budget.toolArgBytes
        )
          throw new Error(
            "The model returned an invalid or unsupported tool call.",
          );
        callIds.add(call.id);
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: data(await runTool(call.function)),
        });
      }
    }
    throw new Exhausted(
      "rounds",
      `The agent reached the ${budget.rounds}-request limit. Ask for a smaller change; nothing was applied.${lastToolError ? ` Last rejected edit: ${lastToolError}` : ""}`,
    );
  }

  async function runExternal(tool: McpTool, raw: string): Promise<unknown> {
    let args: unknown;
    try {
      args = JSON.parse(raw);
    } catch {
      return {
        status: "rejected",
        error: "Tool arguments must be valid JSON matching the tool's schema.",
      };
    }
    if (
      !args ||
      typeof args !== "object" ||
      Array.isArray(args) ||
      new TextEncoder().encode(raw).length > MCP_ARG_BYTES
    )
      return {
        status: "rejected",
        error: `Tool arguments must be a JSON object of at most ${MCP_ARG_BYTES / 1024} KiB.`,
      };
    try {
      // Cancel and the turn deadline must not wait up to 30 s for the runtime's answer.
      const result = await untilAborted(
        deps.mcp!.call(tool.server, tool.name, args as Record<string, unknown>),
        signal,
      );
      signal.throwIfAborted();
      return result.status === "ok"
        ? { status: "ok", content: result.text }
        : {
            status: "rejected",
            error:
              result.text ||
              (result.status === "timeout"
                ? "The tool timed out."
                : "The tool failed."),
          };
    } catch (error) {
      // The user turned the tool off mid-turn, or the call was malformed: tell the model.
      const code = (error as { code?: string } | null)?.code;
      if (code && MODEL_READ_ERRORS.has(code))
        return { status: "rejected", error: (error as Error).message };
      throw error;
    }
  }

  async function runTool(call: ToolCall["function"]): Promise<unknown> {
    const offeredTool = external.get(call.name);
    if (offeredTool) return runExternal(offeredTool, call.arguments);
    if (call.name !== "canvas_edit" && call.name !== "canvas_read") {
      const names = ["canvas_read", "canvas_edit", ...external.keys()];
      return {
        status: "rejected",
        error: `Unknown tool ${call.name.slice(0, 64)}. Only ${names.slice(0, -1).join(", ")} and ${names.at(-1)} exist.`,
      };
    }
    let args: unknown;
    try {
      args = JSON.parse(call.arguments);
    } catch {
      return {
        status: "rejected",
        error: `Tool arguments must be valid JSON matching the ${call.name} schema.`,
      };
    }
    if (call.name === "canvas_read") {
      let ids: string[];
      try {
        ids = checkedReadIds(args);
      } catch (error) {
        return { status: "rejected", error: (error as Error).message };
      }
      try {
        const result = await deps.read(ids);
        signal.throwIfAborted();
        return { status: "ok", ...result };
      } catch (error) {
        const code = (error as { code?: string } | null)?.code;
        if (code && MODEL_READ_ERRORS.has(code))
          return { status: "rejected", error: (error as Error).message };
        throw error;
      }
    }
    try {
      const operation = checkedToolOperation(args);
      const next = [...operations, operation];
      stageOperations(start.context, next);
      if (!finishFits("", next))
        throw new Error(
          "This edit would make the proposal too large to save. Stage fewer or shorter edits.",
        );
      operations = next;
      lastToolError = "";
      return { status: "preview-only", operation };
    } catch (error) {
      lastToolError =
        error instanceof Error ? error.message : "Invalid canvas operation.";
      return { status: "rejected", error: lastToolError };
    }
  }

  try {
    return await loop();
  } catch (error) {
    if (deps.signal.aborted) throw error;
    const exhausted = timeout.signal.aborted
      ? new Exhausted(
          "ms",
          `The agent ran past its ${budget.ms / 1000}-second limit. Ask for a smaller change; nothing was applied.`,
        )
      : error;
    if (!(exhausted instanceof Exhausted)) throw error;
    if (!operations.length) throw exhausted;
    const note = `Partial proposal: the agent stopped at its ${LIMIT_NAMES[exhausted.limit]} limit before finishing. Review what it staged.`;
    const full = lastText ? `${note}\n\n${lastText}` : note;
    const reply =
      full.length <= LIMITS.text && finishFits(full, operations) ? full : note;
    // Staged edits always fit without a reply; keep nothing if the note tips them over.
    if (!finishFits(reply, operations)) throw exhausted;
    return withTokens({ reply, operations, partial: exhausted.limit });
  } finally {
    clearTimeout(timer);
    deps.signal.removeEventListener("abort", cancel);
  }
}
