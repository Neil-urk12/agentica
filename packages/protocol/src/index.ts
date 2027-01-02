import { z } from "zod";

export const MAX_FRAME_BYTES = 16 * 1024;

// Limits shared with packages/agent-runtime/src/commands.rs.
export const LIMITS = {
  label: 120,
  text: 10_000,
  coordinate: 1_000_000,
  minSize: 40,
  maxSize: 4_000,
  minZoom: 0.1,
  maxZoom: 4,
  /** Context nodes per task (`MAX_CONTEXT` in tasks.rs). */
  taskContext: 8,
} as const;

/**
 * Canvas files are copied into workspace storage. Uploads travel in chunks so
 * one request always fits the 16 KiB runtime frame, and only extracted text is
 * part of canvas context; the bytes are fetched on demand for a preview.
 */
export const FILE_LIMITS = {
  maxBytes: 8 * 1024 * 1024,
  chunkBytes: 11_000,
  chunkData: 15_000,
  name: 120,
  text: 10_000,
} as const;

export const FileMimeSchema = z.enum([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/msword",
  "text/plain",
  "text/markdown",
  "text/csv",
]);
export type FileMime = z.infer<typeof FileMimeSchema>;
/**
 * How much of a document's text layer was extracted at import. `unknown`
 * covers imports that predate this field; never infer completeness from text.
 */
export const FileTextStatusSchema = z.enum([
  "complete",
  "truncated",
  "empty",
  "failed",
  "unsupported",
  "unknown",
]);
export type FileTextStatus = z.infer<typeof FileTextStatusSchema>;

const RequestId = z.string().min(1).max(128);
// Lowercase UUID identities; only explicit project operations accept paths.
export const IdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const Label = z
  .string()
  .max(LIMITS.label)
  .refine((value) => value.trim().length > 0, "Must not be blank");
const Text = z.string().max(LIMITS.text);
export function isLocalPreviewUrl(value: string): boolean {
  if (
    value.length > 2048 ||
    [...value].some((char) => {
      const code = char.charCodeAt(0);
      return code < 32 || (code >= 127 && code <= 159) || char === "\\";
    })
  )
    return false;
  const match = value.match(
    /^[hH][tT][tT][pP][sS]?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::([0-9]+))?(?=[/?#]|$)/,
  );
  if (!match || (match[2] !== undefined && Number(match[2]) > 65535))
    return false;
  try {
    const parsed = new URL(value);
    return parsed.hostname === match[1] && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}
const PreviewUrl = z
  .string()
  .max(2048)
  .refine(isLocalPreviewUrl, "Enter a local HTTP(S) URL without credentials");
// Keep stored IPv6 URLs readable, but current frame policies cannot embed them.
export function isSupportedPreviewUrl(value: string): boolean {
  return isLocalPreviewUrl(value) && new URL(value).hostname !== "[::1]";
}
const SupportedPreviewUrl = PreviewUrl.refine(
  isSupportedPreviewUrl,
  "Use localhost or 127.0.0.1; IPv6 previews are not supported",
);
const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const Coordinate = z.number().min(-LIMITS.coordinate).max(LIMITS.coordinate);
const Size = z.number().min(LIMITS.minSize).max(LIMITS.maxSize);
const Geometry = { x: Coordinate, y: Coordinate, width: Size, height: Size };
const WorkspaceRef = { workspaceId: IdSchema };
const CanvasRef = { ...WorkspaceRef, canvasId: IdSchema };

export const PROJECT_HEADER = 96;
export const PROJECT_PADDING = 16;
const ProjectGeometry = {
  ...Geometry,
  width: Size.min(320),
  height: Size.min(240),
};
// Keep in sync with BUILTINS in packages/agent-runtime/src/sessions/agents.rs.
export const BUILTIN_AGENT_IDS = [
  "codex",
  "claude",
  "opencode",
  "crush",
  "pi",
  "gemini",
  "copilot",
  "cursor-agent",
  "amp",
  "qwen",
  "droid",
  "kimi",
] as const;
export type BuiltinAgentId = (typeof BUILTIN_AGENT_IDS)[number];
export const BUILTIN_AGENT_LABELS: Record<BuiltinAgentId, string> = {
  codex: "Codex",
  claude: "Claude Code",
  opencode: "OpenCode",
  crush: "Crush",
  pi: "pi",
  gemini: "Gemini CLI",
  copilot: "GitHub Copilot CLI",
  "cursor-agent": "Cursor Agent",
  amp: "Amp",
  qwen: "Qwen Code",
  droid: "Droid",
  kimi: "Kimi Code",
};
// Keep in sync with DECLARED_STATE_AGENTS in packages/agent-runtime/src/sessions/agents.rs.
/** Built-ins that can report declared state through per-process hooks. */
export const DECLARED_STATE_AGENT_IDS = ["claude"] as const;
const DeclaredStateAgentId = z.enum(DECLARED_STATE_AGENT_IDS);
// Custom agent limits shared with packages/agent-runtime/src/sessions/agents.rs.
export const AGENT_LIMITS = {
  customAgents: 32,
  executableBytes: 4096,
  argv: 64,
  argvBytes: 8 * 1024,
} as const;
const utf8Bytes = (value: string) => new TextEncoder().encode(value).length;
/** A built-in agent id or `custom:<uuid>`; availability is a backend question. */
export const AgentPresetSchema = z.union([
  z.enum(BUILTIN_AGENT_IDS),
  z
    .string()
    .regex(
      /^custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    ),
]);
export type AgentPreset = z.infer<typeof AgentPresetSchema>;
const ExecutablePath = z
  .string()
  .refine(
    (value) =>
      value.startsWith("/") &&
      !value.includes("\0") &&
      utf8Bytes(value) <= AGENT_LIMITS.executableBytes,
    "Must be an absolute path",
  );
const Argv = z
  .array(z.string().refine((value) => !value.includes("\0")))
  .max(AGENT_LIMITS.argv)
  .refine(
    (argv) =>
      argv.reduce((total, arg) => total + utf8Bytes(arg), 0) <=
      AGENT_LIMITS.argvBytes,
    "Arguments exceed 8 KiB",
  );
const CustomAgentDefinition = {
  label: Label,
  executable: ExecutablePath,
  argv: Argv,
};
export const CustomAgentSchema = z.strictObject({
  id: IdSchema,
  ...CustomAgentDefinition,
});
export type CustomAgent = z.infer<typeof CustomAgentSchema>;
const TileGeometry = {
  x: z.number().min(16).max(4000),
  y: z.number().min(96).max(4000),
  width: Size.min(240),
  height: Size.min(160),
};
const ProjectPath = z
  .string()
  .min(1)
  .refine(
    (path) =>
      new TextEncoder().encode(path).length <= 4096 &&
      !path.includes("\0") &&
      (path.startsWith("/") ||
        /^[a-zA-Z]:[\\/]/.test(path) ||
        path.startsWith("\\\\")),
    "Use an absolute backend directory path",
  );
export const ProjectGroupSchema = z.strictObject({
  id: IdSchema,
  canvasId: IdSchema,
  root: ProjectPath,
  label: Label,
  ...ProjectGeometry,
  collapsed: z.boolean(),
  revision: Revision,
  available: z.boolean(),
});
export const SessionTileSchema = z
  .strictObject({
    id: IdSchema,
    canvasId: IdSchema,
    projectId: IdSchema,
    ...TileGeometry,
    revision: Revision,
    // "changes" is a read-only Git tile; it never owns a native process.
    kind: z.enum(["shell", "cli-agent", "changes"]),
    // Saved presets match the storage CHECK, not AgentPresetSchema: an unknown
    // one must leave one tile unlaunchable, not fail the whole canvas.
    preset: z.string().min(1).max(64).nullable(),
  })
  .refine(
    (tile) =>
      tile.kind === "cli-agent" ? tile.preset !== null : tile.preset === null,
    "Invalid launch preset",
  );
export type ProjectGroup = z.infer<typeof ProjectGroupSchema>;
export type SessionTile = z.infer<typeof SessionTileSchema>;
const GroupLayout = z.strictObject({
  id: IdSchema,
  expectedRevision: Revision,
  ...ProjectGeometry,
  collapsed: z.boolean(),
});
const TileLayout = z.strictObject({
  id: IdSchema,
  projectId: IdSchema,
  expectedRevision: Revision,
  ...TileGeometry,
});

export const TextPurposeSchema = z.enum(["note", "instruction"]);
/** Node-level look of a plain text note; absent fields render as the default. Mirrors `TextStyle` in commands.rs. */
export const TEXT_COLORS = [
  "default",
  "red",
  "orange",
  "green",
  "blue",
  "violet",
  "grey",
] as const;
export const TEXT_SIZES = ["s", "m", "l", "xl"] as const;
export const TextStyleSchema = z.strictObject({
  color: z.enum(TEXT_COLORS).optional(),
  size: z.enum(TEXT_SIZES).optional(),
  weight: z.enum(["regular", "bold"]).optional(),
  align: z.enum(["start", "center", "end"]).optional(),
});
export type TextStyle = z.infer<typeof TextStyleSchema>;
const ArtifactRef = { artifactId: IdSchema, expectedRevision: Revision };
export const ArtifactOperationSchema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("text.replace"), ...ArtifactRef, text: Text }),
  z.strictObject({
    op: z.literal("mindmap.addTopic"),
    ...ArtifactRef,
    topicId: IdSchema,
    parentId: IdSchema.nullable(),
    title: Label,
  }),
  z.strictObject({
    op: z.literal("mindmap.renameTopic"),
    ...ArtifactRef,
    topicId: IdSchema,
    title: Label,
  }),
  z.strictObject({
    op: z.literal("mindmap.moveTopic"),
    ...ArtifactRef,
    topicId: IdSchema,
    parentId: IdSchema.nullable(),
  }),
  z.strictObject({
    op: z.literal("mindmap.removeTopic"),
    ...ArtifactRef,
    topicId: IdSchema,
  }),
]);
export const ArtifactBatchSchema = z
  .strictObject({
    ...CanvasRef,
    operations: z.array(ArtifactOperationSchema).min(1).max(32),
  })
  .superRefine(({ operations }, ctx) => {
    // shortcut: one operation per artifact, group topic edits when mind-map storage is added.
    const seen = new Set<string>();
    for (const [index, operation] of operations.entries()) {
      if (seen.has(operation.artifactId))
        ctx.addIssue({
          code: "custom",
          path: ["operations", index],
          message: "Use one operation per artifact in a batch",
        });
      seen.add(operation.artifactId);
      if ("parentId" in operation && operation.parentId === operation.topicId)
        ctx.addIssue({
          code: "custom",
          path: ["operations", index],
          message: "A topic cannot parent itself",
        });
    }
  });
export type ArtifactBatch = z.infer<typeof ArtifactBatchSchema>;

/** Most IDs one request may list (`UniqueIds`); the runtime enforces the same. */
export const MAX_IDS = 128;
const UniqueIds = z
  .array(IdSchema)
  .max(MAX_IDS)
  .refine((ids) => new Set(ids).size === ids.length, "IDs must be unique");
/** Ordered context nodes with the text revision each had when sent. */
const TaskContextRevisions = z
  .array(z.strictObject({ nodeId: IdSchema, revision: Revision }))
  .max(LIMITS.taskContext);
export const AgentStartSchema = z
  .strictObject({
    ...CanvasRef,
    instructionArtifactId: IdSchema,
    readArtifactIds: UniqueIds,
    writeArtifactIds: UniqueIds,
  })
  .refine(
    (scope) =>
      scope.readArtifactIds.includes(scope.instructionArtifactId) &&
      scope.writeArtifactIds.every((id) => scope.readArtifactIds.includes(id)),
    "Instructions and writable artifacts must be in the read scope",
  );

export const CodexCapabilitiesSchema = z.strictObject({
  provider: z.literal("codex"),
  status: z.literal("unsupported"),
  executionEnabled: z.literal(false),
  osIsolationVerified: z.literal(false),
  reason: z.string().min(1),
});

export const ViewportSchema = z.strictObject({
  x: Coordinate,
  y: Coordinate,
  zoom: z.number().min(LIMITS.minZoom).max(LIMITS.maxZoom),
});

// Freehand and geometric shapes stored inside a drawing artifact. Coordinates
// are local to the node origin, so moving the node moves the whole drawing.
const DrawingColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const StrokeWidth = z.number().min(1).max(64);
const PathShapeSchema = z.strictObject({
  kind: z.literal("path"),
  points: z
    .array(z.tuple([Coordinate, Coordinate]))
    .min(1)
    .max(10_000),
  color: DrawingColor,
  width: StrokeWidth,
});
const BoxShapeSchema = z.strictObject({
  kind: z.union([z.literal("rectangle"), z.literal("ellipse")]),
  x: Coordinate,
  y: Coordinate,
  width: z.number().positive().max(LIMITS.coordinate),
  height: z.number().positive().max(LIMITS.coordinate),
  color: DrawingColor,
  label: z.string().max(LIMITS.label).optional(),
});
export const DrawingSchema = z.strictObject({
  shapes: z
    .array(z.union([PathShapeSchema, BoxShapeSchema]))
    .min(1)
    .max(1_000),
});
export type Drawing = z.infer<typeof DrawingSchema>;

export const CanvasOperationSchema = z.discriminatedUnion("op", [
  z.strictObject({
    op: z.literal("createText"),
    nodeId: IdSchema,
    artifactId: IdSchema,
    ...Geometry,
    text: Text,
    style: TextStyleSchema.optional(),
  }),
  z.strictObject({
    op: z.literal("createShape"),
    nodeId: IdSchema,
    artifactId: IdSchema,
    ...Geometry,
    kind: z.enum(["rectangle", "ellipse"]),
    color: DrawingColor,
    label: z.string().max(LIMITS.label).optional(),
  }),
  z
    .strictObject({
      op: z.literal("updateText"),
      nodeId: IdSchema,
      text: Text.optional(),
      // A style-only update keeps the text revision.
      style: TextStyleSchema.optional(),
    })
    .refine(
      (operation) =>
        operation.text !== undefined || operation.style !== undefined,
      "Change the text, the style, or both",
    ),
  z.strictObject({
    op: z.literal("updateShape"),
    nodeId: IdSchema,
    kind: z.enum(["rectangle", "ellipse"]),
    color: DrawingColor,
    label: z.string().max(LIMITS.label).optional(),
  }),
  z.strictObject({ op: z.literal("place"), nodeId: IdSchema, ...Geometry }),
  z.strictObject({
    op: z.literal("connect"),
    edgeId: IdSchema,
    sourceNodeId: IdSchema,
    targetNodeId: IdSchema,
  }),
]);
export type CanvasOperation = z.infer<typeof CanvasOperationSchema>;
export const CanvasOperationJsonSchema = z.toJSONSchema(CanvasOperationSchema);
const Operations = z.array(CanvasOperationSchema).max(32);
const Anchor = z.strictObject({ x: Coordinate, y: Coordinate });
const TurnRef = { ...CanvasRef, turnId: IdSchema };
// Per-turn agent read limits shared with packages/agent-runtime/src/conversation.rs;
// both are pinned by tests/fixtures/conversation-read-limits.json.
export const CONVERSATION_READ = {
  nodes: 16,
  calls: 8,
  bytes: 64 * 1024,
  outline: 200,
  title: 80,
} as const;

// MCP tool limits shared with packages/agent-runtime/src/{mcp,mcp_store}.rs.
export const MCP_LIMITS = {
  servers: 32,
  name: 32,
  command: 512,
  args: 32,
  arg: 1024,
  env: 32,
  envKey: 128,
  envValue: 4096,
  url: 2048,
  headers: 16,
  headerName: 128,
  headerValue: 4096,
  tools: 128,
  toolName: 128,
  description: 4096,
  resultBytes: 32 * 1024,
} as const;
export const McpServerName = z
  .string()
  .min(1)
  .max(MCP_LIMITS.name)
  .regex(/^[a-z0-9][a-z0-9-]*$/);
const McpToolName = z.string().min(1).max(MCP_LIMITS.toolName);
const McpLaunch = {
  command: z
    .string()
    .max(MCP_LIMITS.command)
    .refine(
      (value) => value.trim().length > 0 && !value.includes("\0"),
      "Must not be blank",
    ),
  args: z
    .array(
      z
        .string()
        .max(MCP_LIMITS.arg)
        .refine((value) => !value.includes("\0")),
    )
    .max(MCP_LIMITS.args),
  env: z
    .record(
      z
        .string()
        .max(MCP_LIMITS.envKey)
        .regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
      z
        .string()
        .max(MCP_LIMITS.envValue)
        .refine((value) => !value.includes("\0")),
    )
    .refine((env) => Object.keys(env).length <= MCP_LIMITS.env),
};
// The runtime decides which addresses and headers are safe to use; these are only bounds.
const McpRemote = {
  url: z.string().min(1).max(MCP_LIMITS.url),
  headers: z
    .record(
      z.string().min(1).max(MCP_LIMITS.headerName),
      z.string().min(1).max(MCP_LIMITS.headerValue),
    )
    .refine((headers) => Object.keys(headers).length <= MCP_LIMITS.headers),
};
const McpServerState = {
  id: IdSchema,
  name: McpServerName,
  enabled: z.boolean(),
  // "idle": enabled, but not started or contacted yet in this process.
  status: z.enum(["stopped", "idle", "running", "error"]),
  error: z.string(),
  tools: z
    .array(
      z.strictObject({
        name: McpToolName,
        description: z.string().max(MCP_LIMITS.description),
        // Self-reported by the server; only read-only tools can be enabled.
        readOnly: z.boolean(),
        enabled: z.boolean(),
      }),
    )
    .max(MCP_LIMITS.tools),
};
export const McpServerSchema = z.discriminatedUnion("transport", [
  z.strictObject({
    ...McpServerState,
    transport: z.literal("stdio"),
    command: z.string(),
    args: z.array(z.string()),
    // Values are secrets; the runtime never returns them.
    envKeys: z.array(z.string()),
  }),
  z.strictObject({
    ...McpServerState,
    transport: z.literal("http"),
    url: z.string(),
    // Names only, like `envKeys`.
    headerNames: z.array(z.string()),
  }),
]);
export type McpServer = z.infer<typeof McpServerSchema>;
const McpServerResult = z.strictObject({ server: McpServerSchema });
const OutlineSchema = z.strictObject({
  items: z
    .array(
      z.strictObject({
        nodeId: IdSchema,
        kind: z.enum(["text", "rectangle", "ellipse", "drawing", "file"]),
        x: z.number(),
        y: z.number(),
        width: z.number(),
        height: z.number(),
        title: z.string().max(CONVERSATION_READ.title),
        writable: z.boolean(),
        conversation: z.literal(true).optional(),
      }),
    )
    .max(CONVERSATION_READ.outline),
  truncated: z.boolean(),
});
export type CanvasOutline = z.infer<typeof OutlineSchema>;
const ConversationStatus = z.enum([
  "generating",
  "pending",
  "complete",
  "applied",
  "discarded",
  "failed",
  "cancelled",
  "interrupted",
]);
export const ConversationTurnSchema = z.strictObject({
  id: IdSchema,
  sequence: z.number().int().positive(),
  model: Label,
  prompt: Text,
  reply: Text,
  promptNodeId: IdSchema.nullable(),
  replyNodeId: IdSchema.nullable(),
  anchor: Anchor,
  status: ConversationStatus,
  operations: Operations,
  error: Text,
  /** The chat this turn belongs to: the ID of the chat's first turn. */
  chatId: IdSchema,
  /** The Codex tile that staged this proposal; null for chat turns. */
  sessionTileId: IdSchema.nullable(),
});
export type ConversationTurn = z.infer<typeof ConversationTurnSchema>;
export const ChangeSectionSchema = z.enum(["staged", "unstaged", "untracked"]);
export type ChangeSection = z.infer<typeof ChangeSectionSchema>;
export const ChangeEntrySchema = z.strictObject({
  section: ChangeSectionSchema,
  status: z.string().length(1),
  path: z.string(),
  origPath: z.string().nullable(),
  unsupported: z.literal("filter").nullable().optional(),
});
export type ChangeEntry = z.infer<typeof ChangeEntrySchema>;
const Message = z.strictObject({ message: z.string() });
export const ChangesStatusSchema = z.discriminatedUnion("state", [
  z.strictObject({
    state: z.literal("ready"),
    branch: z.string().nullable(),
    prefix: z.string(),
    entries: z.array(ChangeEntrySchema).max(2000),
    truncated: z.boolean(),
  }),
  z.strictObject({ state: z.literal("notRepository") }),
  z.strictObject({ state: z.literal("folderUnavailable") }),
  z.strictObject({ state: z.literal("gitUnavailable"), ...Message.shape }),
  z.strictObject({ state: z.literal("failed"), ...Message.shape }),
]);
export type ChangesStatus = z.infer<typeof ChangesStatusSchema>;
export const DiffHunkSchema = z.strictObject({
  header: z.string(),
  oldStart: z.number().int().nonnegative(),
  oldLines: z.number().int().nonnegative(),
  newStart: z.number().int().nonnegative(),
  newLines: z.number().int().nonnegative(),
  lines: z.array(z.tuple([z.enum([" ", "+", "-"]), z.string(), z.boolean()])),
});
export type DiffHunk = z.infer<typeof DiffHunkSchema>;
const Notes = z.array(z.string()).max(8);
export const ChangesDiffSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("text"),
    notes: Notes,
    hunks: z.array(DiffHunkSchema),
  }),
  z.strictObject({ kind: z.literal("binary"), notes: Notes }),
  z.strictObject({ kind: z.literal("empty"), notes: Notes }),
  z.strictObject({ kind: z.literal("tooLarge") }),
  z.strictObject({ kind: z.literal("filtered") }),
  z.strictObject({ kind: z.literal("missing") }),
  z.strictObject({ kind: z.literal("notRepository") }),
  z.strictObject({ kind: z.literal("folderUnavailable") }),
  z.strictObject({ kind: z.literal("gitUnavailable"), ...Message.shape }),
  z.strictObject({ kind: z.literal("failed"), ...Message.shape }),
]);
export type ChangesDiff = z.infer<typeof ChangesDiffSchema>;
// Review records are paged individually to stay within the 16 KiB RPC envelope.
export const REVIEW_LIMITS = {
  records: 201,
  comment: 4000,
  path: 4096,
  header: 1024,
  range: 256,
  recordBytes: 12 * 1024,
} as const;
const reviewString = (max: number) =>
  z
    .string()
    .refine(
      (s) => new TextEncoder().encode(s).length <= max,
      `Must fit in ${max} UTF-8 bytes`,
    );
const ReviewId = z.union([IdSchema, z.literal("composer")]);
export const ReviewRecordSchema = z
  .strictObject({
    id: ReviewId,
    order: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    path: reviewString(REVIEW_LIMITS.path).refine(
      (s) => s.length > 0 && !s.includes("\0"),
    ),
    section: ChangeSectionSchema,
    hunk: z
      .strictObject({
        header: reviewString(REVIEW_LIMITS.header),
        range: reviewString(REVIEW_LIMITS.range),
        fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .nullable(),
    comment: reviewString(REVIEW_LIMITS.comment),
    sent: z.boolean(),
    outdated: z.boolean(),
  })
  .refine(
    (r) =>
      new TextEncoder().encode(JSON.stringify(r)).length <=
      REVIEW_LIMITS.recordBytes,
    "Feedback record is too large; shorten or copy the text",
  );
export type ReviewRecord = z.infer<typeof ReviewRecordSchema>;
const ReviewScope = { ...CanvasRef, projectId: IdSchema, tileId: IdSchema };
const ParamSchemas = {
  "changes.review.load": z
    .strictObject({
      ...ReviewScope,
      after: ReviewId.optional(),
      expectedRevision: Revision.optional(),
    })
    .refine(
      (p) => !p.after || p.expectedRevision !== undefined,
      "Paged reads require expectedRevision",
    ),
  "changes.review.save": z
    .strictObject({
      ...ReviewScope,
      expectedRevision: Revision,
      record: ReviewRecordSchema.optional(),
      deleteId: ReviewId.optional(),
    })
    .refine((p) => !!p.record || !!p.deleteId, "Provide a record or deleteId"),
  "conversation.start": z
    .strictObject({
      ...TurnRef,
      prompt: Text.refine((s) => s.trim().length > 0),
      model: Label,
      nodeIds: UniqueIds,
      contextMode: z.enum(["canvas", "selection"]).optional(),
      anchor: Anchor,
      newChat: z.boolean().optional(),
      chatId: IdSchema.optional(),
    })
    .refine(
      (p) => !(p.newChat && p.chatId),
      "Send newChat or chatId, not both",
    ),
  "conversation.finish": z.strictObject({
    ...TurnRef,
    reply: Text,
    operations: Operations,
    status: z.enum(["complete", "failed", "cancelled", "interrupted"]),
    error: Text,
  }),
  "conversation.resolve": z.strictObject({
    ...TurnRef,
    action: z.enum(["apply", "discard"]),
  }),
  "conversation.read": z.strictObject({
    ...TurnRef,
    nodeIds: z
      .array(IdSchema)
      .min(1)
      .max(CONVERSATION_READ.nodes)
      .refine((ids) => new Set(ids).size === ids.length, "IDs must be unique"),
  }),
  "conversation.list": z.strictObject({
    ...CanvasRef,
    before: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    chatId: IdSchema.optional(),
  }),
  "conversation.chats": z.strictObject({ ...CanvasRef }),
  "conversation.sessionProposals": z.strictObject({ ...CanvasRef }),
  "artifact.applyBatch": ArtifactBatchSchema,
  "agent.capabilities": z.strictObject({}),
  "agent.start": AgentStartSchema,
  "agent.cancel": z.strictObject({ ...WorkspaceRef, runId: IdSchema }),
  "agent.events": z.strictObject({
    ...WorkspaceRef,
    runId: IdSchema,
    after: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  }),
  "workspace.list": z.strictObject({}),
  "workspace.create": z.strictObject({ name: Label }),
  "workspace.open": z.strictObject(WorkspaceRef),
  "workspace.close": z.strictObject(WorkspaceRef),
  "workspace.delete": z.strictObject(WorkspaceRef),
  "canvas.create": z.strictObject({ ...WorkspaceRef, title: Label }),
  "canvas.open": z.strictObject(CanvasRef),
  "canvas.delete": z.strictObject(CanvasRef),
  "project.delete": z.strictObject({
    ...CanvasRef,
    expectedRevision: Revision,
    projectId: IdSchema,
  }),
  "project.deleteTile": z.strictObject({
    ...CanvasRef,
    expectedRevision: Revision,
    tileId: IdSchema,
  }),
  "project.open": z.strictObject({
    ...CanvasRef,
    expectedRevision: Revision,
    path: ProjectPath,
    ...ProjectGeometry,
  }),
  "project.locate": z.strictObject({
    ...CanvasRef,
    expectedRevision: Revision,
    projectId: IdSchema,
    path: ProjectPath,
  }),
  "project.createTile": z
    .strictObject({
      ...CanvasRef,
      expectedRevision: Revision,
      projectId: IdSchema,
      ...TileGeometry,
      kind: z.enum(["shell", "cli-agent", "changes"]),
      preset: AgentPresetSchema.nullable().optional(),
      growProject: z.boolean().optional(),
    })
    .refine(
      (tile) =>
        tile.kind === "cli-agent" ? tile.preset != null : tile.preset == null,
      "Invalid launch preset",
    ),
  "changes.status": z.strictObject({ ...CanvasRef, projectId: IdSchema }),
  "changes.diff": z.strictObject({
    ...CanvasRef,
    projectId: IdSchema,
    section: ChangeSectionSchema,
    path: z.string().min(1).max(4096),
    origPath: z.string().min(1).max(4096).optional(),
  }),
  "canvas.save": z.strictObject({
    ...CanvasRef,
    expectedRevision: Revision,
    viewport: ViewportSchema,
    projectGroups: z
      .array(GroupLayout)
      .refine(
        (groups) =>
          new Set(groups.map((group) => group.id)).size === groups.length,
        "Project IDs must be unique",
      )
      .optional(),
    sessionTiles: z
      .array(TileLayout)
      .refine(
        (tiles) => new Set(tiles.map((tile) => tile.id)).size === tiles.length,
        "Tile IDs must be unique",
      )
      .optional(),
    nodes: z
      .array(
        z.strictObject({
          id: IdSchema,
          ...Geometry,
          groupId: IdSchema.optional(),
        }),
      )
      .refine(
        (nodes) => new Set(nodes.map((node) => node.id)).size === nodes.length,
        "Node IDs must be unique",
      ),
  }),
  "node.createText": z.strictObject({
    ...CanvasRef,
    expectedRevision: Revision,
    ...Geometry,
    text: Text,
    purpose: TextPurposeSchema.optional(),
    style: TextStyleSchema.optional(),
  }),
  "edge.create": z
    .strictObject({
      ...CanvasRef,
      expectedRevision: Revision,
      kind: z.literal("relationship"),
      sourceNodeId: IdSchema,
      targetNodeId: IdSchema,
    })
    .refine(
      (edge) => edge.sourceNodeId !== edge.targetNodeId,
      "A link must connect two different nodes",
    ),
  "artifact.saveText": z.strictObject({
    ...WorkspaceRef,
    artifactId: IdSchema,
    expectedRevision: Revision,
    text: Text,
  }),
  "artifact.saveTextStyle": z.strictObject({
    ...WorkspaceRef,
    artifactId: IdSchema,
    style: TextStyleSchema,
  }),
  "node.createDrawing": z.strictObject({
    ...CanvasRef,
    expectedRevision: Revision,
    ...Geometry,
    drawing: DrawingSchema,
  }),
  "node.createWebPreview": z.strictObject({
    ...CanvasRef,
    expectedRevision: Revision,
    ...Geometry,
    url: SupportedPreviewUrl,
  }),
  "artifact.saveWebPreview": z.strictObject({
    ...WorkspaceRef,
    artifactId: IdSchema,
    expectedRevision: Revision,
    url: SupportedPreviewUrl,
  }),
  // Binary content is copied in bounded chunks, then finished in one atomic
  // transaction that places the node and bumps the canvas revision.
  "file.begin": z.strictObject({
    ...CanvasRef,
    name: z.string().min(1).max(FILE_LIMITS.name),
    mime: FileMimeSchema,
    size: z.number().int().min(0).max(FILE_LIMITS.maxBytes),
    text: z.string().max(FILE_LIMITS.text),
    // Older clients omit it; the runtime then stores `unknown`.
    textStatus: FileTextStatusSchema.optional(),
  }),
  "file.chunk": z.strictObject({
    ...WorkspaceRef,
    uploadId: IdSchema,
    offset: z.number().int().min(0).max(FILE_LIMITS.maxBytes),
    data: z
      .string()
      .max(FILE_LIMITS.chunkData)
      .regex(
        /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/,
      ),
  }),
  "file.finish": z.strictObject({
    ...CanvasRef,
    expectedRevision: Revision,
    uploadId: IdSchema,
    ...Geometry,
  }),
  "file.discard": z.strictObject({
    ...WorkspaceRef,
    uploadId: IdSchema,
  }),
  "file.read": z.strictObject({
    ...WorkspaceRef,
    artifactId: IdSchema,
  }),
  "node.delete": z.strictObject({
    ...CanvasRef,
    expectedRevision: Revision,
    nodeId: IdSchema,
  }),
  /** Deletes every listed object in one transaction, or none of them. */
  "node.deleteMany": z.strictObject({
    ...CanvasRef,
    expectedRevision: Revision,
    nodeIds: UniqueIds.refine((ids) => ids.length > 0, "Select an object"),
  }),
  "task.set": z.strictObject({
    ...CanvasRef,
    nodeId: IdSchema,
    enabled: z.boolean(),
  }),
  "task.update": z
    .strictObject({
      ...CanvasRef,
      nodeId: IdSchema,
      expectedRevision: Revision,
      done: z.boolean().optional(),
      // null clears the assignee.
      assignedTileId: IdSchema.nullable().optional(),
      // Replaces the whole ordered context list.
      contextNodeIds: UniqueIds.max(LIMITS.taskContext).optional(),
    })
    .refine(
      (update) =>
        update.done !== undefined ||
        update.assignedTileId !== undefined ||
        update.contextNodeIds !== undefined,
      "Change done, assignedTileId, or contextNodeIds",
    ),
  "task.recordSent": z.strictObject({
    ...CanvasRef,
    nodeId: IdSchema,
    expectedRevision: Revision,
    tileId: IdSchema,
    textRevision: Revision,
    contextRevisions: TaskContextRevisions,
  }),
  "mcp.server.list": z.strictObject({ ...WorkspaceRef }),
  "mcp.server.create": z.union([
    z.strictObject({ ...WorkspaceRef, name: McpServerName, ...McpLaunch }),
    z.strictObject({ ...WorkspaceRef, name: McpServerName, ...McpRemote }),
  ]),
  "mcp.server.update": z.strictObject({
    ...WorkspaceRef,
    serverId: IdSchema,
    name: McpServerName.optional(),
    command: McpLaunch.command.optional(),
    args: McpLaunch.args.optional(),
    // Replaces every variable; omit to keep them.
    env: McpLaunch.env.optional(),
    // For a remote server instead. Replaces every header; omit to keep them.
    url: McpRemote.url.optional(),
    headers: McpRemote.headers.optional(),
  }),
  "mcp.server.delete": z.strictObject({ ...WorkspaceRef, serverId: IdSchema }),
  "mcp.server.set_enabled": z.strictObject({
    ...WorkspaceRef,
    serverId: IdSchema,
    enabled: z.boolean(),
  }),
  "mcp.tool.set_enabled": z.strictObject({
    ...WorkspaceRef,
    serverId: IdSchema,
    tool: McpToolName,
    enabled: z.boolean(),
  }),
  "mcp.tools.list": z.strictObject({ ...WorkspaceRef }),
  "mcp.tools.refresh": z.strictObject({ ...WorkspaceRef, serverId: IdSchema }),
  "mcp.call": z.strictObject({
    ...TurnRef,
    server: McpServerName,
    tool: McpToolName,
    arguments: z.record(z.string(), z.unknown()),
  }),
  // Machine-local: never part of a workspace.
  "agents.custom.list": z.strictObject({}),
  "agents.custom.create": z.strictObject(CustomAgentDefinition),
  "agents.custom.update": z.strictObject({
    agentId: IdSchema,
    ...CustomAgentDefinition,
  }),
  "agents.custom.remove": z.strictObject({ agentId: IdSchema }),
  "agents.state.get": z.strictObject({}),
  "agents.state.set": z.strictObject({
    agentId: DeclaredStateAgentId,
    enabled: z.boolean(),
  }),
} as const;

export type RuntimeMethod = "runtime.ping" | keyof typeof ParamSchemas;
export type RuntimeParams<M extends keyof typeof ParamSchemas> = z.infer<
  (typeof ParamSchemas)[M]
>;

export const RuntimeRequestSchema = z.union([
  z.strictObject({
    protocolVersion: z.literal(1),
    id: RequestId,
    method: z.literal("runtime.ping"),
  }),
  ...Object.entries(ParamSchemas).map(([method, params]) =>
    z.strictObject({
      protocolVersion: z.literal(1),
      id: RequestId,
      method: z.literal(method as keyof typeof ParamSchemas),
      params,
    }),
  ),
]);

const Workspace = z.strictObject({ id: IdSchema, name: z.string() });
// `name` and `canvases` are null when this build cannot read the workspace.
const WorkspaceSummaries = z.array(
  z.strictObject({
    id: IdSchema,
    name: z.string().nullable(),
    canvases: z.number().int().nonnegative().nullable(),
  }),
);
const CanvasSummary = z.strictObject({ id: IdSchema, title: z.string() });
export const TextArtifactSchema = z.strictObject({
  id: IdSchema,
  type: z.literal("text"),
  schemaVersion: z.literal(1),
  revision: Revision,
  text: z.string(),
  purpose: TextPurposeSchema.optional(),
  style: TextStyleSchema.optional(),
});
export const DrawingArtifactSchema = z.strictObject({
  id: IdSchema,
  type: z.literal("drawing"),
  schemaVersion: z.literal(1),
  revision: Revision,
  drawing: DrawingSchema,
});
// A copied image, PDF, Word document, or text-like file. Bytes stay out of
// canvas context and are read only when a preview or export needs them.
export const FileArtifactSchema = z.strictObject({
  id: IdSchema,
  type: z.literal("file"),
  schemaVersion: z.literal(1),
  revision: Revision,
  name: z.string().min(1).max(FILE_LIMITS.name),
  mime: FileMimeSchema,
  size: z.number().int().min(0).max(FILE_LIMITS.maxBytes),
  text: z.string().max(FILE_LIMITS.text),
  // Absent from older runtimes and saved snapshots.
  textStatus: FileTextStatusSchema.default("unknown"),
});
export const WebPreviewArtifactSchema = z.strictObject({
  id: IdSchema,
  type: z.literal("web-preview"),
  schemaVersion: z.literal(1),
  revision: Revision,
  url: PreviewUrl,
});
export const ArtifactSchema = z.discriminatedUnion("type", [
  TextArtifactSchema,
  DrawingArtifactSchema,
  FileArtifactSchema,
  WebPreviewArtifactSchema,
]);
const AgentArtifactSchema = z.discriminatedUnion("type", [
  TextArtifactSchema,
  DrawingArtifactSchema,
  FileArtifactSchema,
]);
export type Artifact = z.infer<typeof ArtifactSchema>;
export const NodeSchema = z.strictObject({
  id: IdSchema,
  artifactId: IdSchema,
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
  /** Nodes sharing this ID form one user group; absent means ungrouped. */
  groupId: IdSchema.optional(),
});
/** User-owned task state; only `canvas.open` carries it, never agent reads. */
export const TaskSchema = z
  .strictObject({
    done: z.boolean(),
    assignedTileId: IdSchema.nullable(),
    sentAt: z.string().nullable(),
    sentRevision: Revision.nullable(),
    revision: Revision,
    /** Ordered context nodes whose text is pasted after the task text. */
    context: z
      .array(z.strictObject({ nodeId: IdSchema }))
      .max(LIMITS.taskContext),
    /** Context last sent; null with a sentAt means sent before context existed. */
    sentContext: TaskContextRevisions.nullable(),
  })
  .refine(
    (task) => (task.sentAt === null) === (task.sentRevision === null),
    "sentAt and sentRevision are set together",
  );
export type Task = z.infer<typeof TaskSchema>;
export const CanvasNodeSchema = NodeSchema.extend({
  // Always sent by canvas.open; absent on nodes created locally before a reload.
  task: TaskSchema.nullable().optional(),
});
export type CanvasNode = z.infer<typeof CanvasNodeSchema>;
export const EdgeSchema = z.strictObject({
  id: IdSchema,
  kind: z.literal("relationship"),
  sourceNodeId: IdSchema,
  targetNodeId: IdSchema,
});
const WorkspaceState = z.strictObject({
  workspace: Workspace,
  canvases: z.array(CanvasSummary),
});

export const ResultSchemas = {
  "conversation.start": z.strictObject({
    turn: ConversationTurnSchema,
    context: z.strictObject({
      nodes: z.array(NodeSchema),
      edges: z.array(EdgeSchema),
      artifacts: z.array(AgentArtifactSchema),
    }),
    outline: OutlineSchema,
    history: z
      .array(
        z.strictObject({
          prompt: Text,
          reply: Text,
          status: ConversationStatus,
        }),
      )
      .max(8),
  }),
  "conversation.finish": z.strictObject({ turn: ConversationTurnSchema }),
  "conversation.resolve": z.strictObject({ turn: ConversationTurnSchema }),
  "conversation.read": z.strictObject({
    nodes: z.array(NodeSchema).max(CONVERSATION_READ.nodes),
    edges: z.array(EdgeSchema),
    artifacts: z.array(AgentArtifactSchema).max(CONVERSATION_READ.nodes),
    remaining: z.strictObject({
      reads: z.number().int().nonnegative(),
      bytes: z.number().int().nonnegative(),
    }),
  }),
  "conversation.list": z.strictObject({
    turns: z.array(ConversationTurnSchema).max(8),
    nextBefore: z.number().int().nonnegative(),
  }),
  "conversation.chats": z.strictObject({
    chats: z
      .array(
        z.strictObject({
          chatId: IdSchema,
          title: z.string().max(CONVERSATION_READ.title),
          turns: z.number().int().positive(),
          lastSequence: z.number().int().positive(),
        }),
      )
      .max(100),
  }),
  /** Pending Codex proposals on the canvas, at most one per session tile. */
  "conversation.sessionProposals": z.strictObject({
    turns: z.array(ConversationTurnSchema),
  }),
  "artifact.applyBatch": z.strictObject({
    artifacts: z.array(TextArtifactSchema).min(1).max(32),
  }),
  "agent.capabilities": CodexCapabilitiesSchema,
  // Contracts for the supervisor; current runtime returns unsupported errors.
  "agent.start": z.strictObject({ runId: IdSchema }),
  "agent.cancel": z.strictObject({
    runId: IdSchema,
    status: z.enum(["cancelling", "terminal"]),
  }),
  "agent.events": z.lazy(() => RunEventPageSchema),
  "runtime.ping": z.strictObject({ status: z.literal("ok") }),
  "workspace.list": z.strictObject({ workspaces: WorkspaceSummaries }),
  "workspace.create": WorkspaceState,
  "workspace.open": WorkspaceState,
  "workspace.close": z.strictObject({}),
  "workspace.delete": z.strictObject({ workspaces: WorkspaceSummaries }),
  "canvas.create": z.strictObject({ canvas: CanvasSummary }),
  "project.delete": z.strictObject({ revision: Revision }),
  "project.deleteTile": z.strictObject({ revision: Revision }),
  "project.open": z.strictObject({ revision: Revision, projectId: IdSchema }),
  "project.locate": z.strictObject({ revision: Revision }),
  "project.createTile": z.strictObject({
    revision: Revision,
    tileId: IdSchema,
  }),
  "changes.status": ChangesStatusSchema,
  "changes.diff": z.strictObject({ diff: ChangesDiffSchema }),
  "changes.review.load": z.strictObject({
    revision: Revision,
    record: ReviewRecordSchema.nullable(),
    next: ReviewId.nullable(),
  }),
  "changes.review.save": z.strictObject({ revision: Revision }),
  "canvas.open": z
    .strictObject({
      canvas: z.strictObject({
        id: IdSchema,
        title: z.string(),
        revision: Revision,
        viewport: z.strictObject({
          x: z.number(),
          y: z.number(),
          zoom: z.number(),
        }),
      }),
      nodes: z.array(CanvasNodeSchema),
      edges: z.array(EdgeSchema),
      artifacts: z.array(ArtifactSchema),
      projectGroups: z.array(ProjectGroupSchema).default([]),
      sessionTiles: z.array(SessionTileSchema).default([]),
    })
    .superRefine((document, ctx) => {
      const groups = new Map(
        document.projectGroups.map((group) => [group.id, group]),
      );
      const ids = [
        ...document.nodes,
        ...document.projectGroups,
        ...document.sessionTiles,
      ].map((item) => item.id);
      if (new Set(ids).size !== ids.length)
        ctx.addIssue({
          code: "custom",
          message: "Canvas object IDs must be unique",
        });
      for (const group of document.projectGroups)
        if (group.canvasId !== document.canvas.id)
          ctx.addIssue({
            code: "custom",
            message: "Project belongs to another canvas",
          });
      for (const tile of document.sessionTiles) {
        const group = groups.get(tile.projectId);
        if (
          !group ||
          tile.canvasId !== document.canvas.id ||
          tile.x + tile.width > group.width - PROJECT_PADDING ||
          tile.y + tile.height > group.height - PROJECT_PADDING
        )
          ctx.addIssue({
            code: "custom",
            message: "Tile is outside its saved project",
          });
      }
    }),
  "canvas.delete": z.strictObject({ canvases: z.array(CanvasSummary) }),
  "canvas.save": z.strictObject({ revision: Revision }),
  "node.createText": z.strictObject({
    revision: Revision,
    node: NodeSchema,
    artifact: TextArtifactSchema,
  }),
  "edge.create": z.strictObject({ revision: Revision, edge: EdgeSchema }),
  "artifact.saveText": z.strictObject({ artifact: TextArtifactSchema }),
  "artifact.saveTextStyle": z.strictObject({ artifact: TextArtifactSchema }),
  "node.createDrawing": z.strictObject({
    revision: Revision,
    node: NodeSchema,
    artifact: DrawingArtifactSchema,
  }),
  "node.createWebPreview": z.strictObject({
    revision: Revision,
    node: NodeSchema,
    artifact: WebPreviewArtifactSchema,
  }),
  "artifact.saveWebPreview": z.strictObject({
    artifact: WebPreviewArtifactSchema,
  }),
  "file.begin": z.strictObject({ uploadId: IdSchema }),
  "file.chunk": z.strictObject({ received: z.number().int().min(0) }),
  "file.finish": z.strictObject({
    revision: Revision,
    node: NodeSchema,
    artifact: FileArtifactSchema,
  }),
  "file.discard": z.strictObject({}),
  "file.read": z.strictObject({
    artifactId: IdSchema,
    name: z.string(),
    mime: FileMimeSchema,
    size: z.number().int().min(0),
    data: z.string(),
  }),
  "node.delete": z.strictObject({ revision: Revision }),
  "node.deleteMany": z.strictObject({ revision: Revision }),
  "task.set": z.strictObject({ task: TaskSchema.nullable() }),
  "task.update": z.strictObject({ task: TaskSchema }),
  "task.recordSent": z.strictObject({ task: TaskSchema }),
  "mcp.server.list": z.strictObject({
    servers: z.array(McpServerSchema).max(MCP_LIMITS.servers),
  }),
  "mcp.server.create": McpServerResult,
  "mcp.server.update": McpServerResult,
  "mcp.server.delete": z.strictObject({}),
  "mcp.server.set_enabled": McpServerResult,
  "mcp.tool.set_enabled": McpServerResult,
  "mcp.tools.list": z.strictObject({
    tools: z.array(
      z.strictObject({
        server: McpServerName,
        name: McpToolName,
        description: z.string().max(MCP_LIMITS.description),
        inputSchema: z.record(z.string(), z.unknown()),
      }),
    ),
  }),
  "mcp.tools.refresh": McpServerResult,
  "mcp.call": z.strictObject({
    status: z.enum(["ok", "error", "timeout"]),
    text: z.string(),
  }),
  "agents.custom.list": z.strictObject({
    agents: z.array(CustomAgentSchema).max(AGENT_LIMITS.customAgents),
  }),
  "agents.custom.create": z.strictObject({ agent: CustomAgentSchema }),
  "agents.custom.update": z.strictObject({ agent: CustomAgentSchema }),
  "agents.custom.remove": z.strictObject({}),
  "agents.state.get": z.strictObject({
    enabled: z.array(DeclaredStateAgentId),
  }),
  "agents.state.set": z.strictObject({
    enabled: z.array(DeclaredStateAgentId),
  }),
} as const satisfies Record<RuntimeMethod, z.ZodType>;

export type RuntimeResult<M extends RuntimeMethod> = z.infer<
  (typeof ResultSchemas)[M]
>;

export const ErrorCodeSchema = z.enum([
  "INVALID_JSON",
  "INVALID_REQUEST",
  "FRAME_TOO_LARGE",
  "INVALID_PARAMS",
  "WORKSPACE_LOCKED",
  "WORKSPACE_NOT_OPEN",
  "NOT_FOUND",
  "CONFLICT",
  "UNSUPPORTED_STORAGE",
  "STORAGE_ERROR",
  "UNSUPPORTED_CAPABILITY",
  "SCOPE_DENIED",
  "BACKPRESSURE",
  "INVALID_EVENT_ORDER",
  "BUDGET_EXCEEDED",
  "ATTENTION_RAISED",
]);

export const SESSION_LIMITS = {
  liveSessions: 8,
  frameBytes: 16 * 1024,
  unacknowledgedBytes: 256 * 1024,
  retainedBytes: 1024 * 1024,
  scrollback: 2000,
  wireBytes: 96 * 1024,
} as const;
export const SessionOwnerSchema = z.strictObject({
  ...CanvasRef,
  tileId: IdSchema,
});
export type SessionOwner = z.infer<typeof SessionOwnerSchema>;
const SessionRef = { owner: SessionOwnerSchema, sessionId: IdSchema };
const AttachmentRef = { ...SessionRef, attachmentId: IdSchema };
const TerminalDimensions = {
  rows: z.number().int().min(2).max(200),
  cols: z.number().int().min(2).max(400),
};
const Sequence = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const TerminalBytes = z
  .array(z.number().int().min(0).max(255))
  .max(SESSION_LIMITS.frameBytes);
export const SessionCommandSchema = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("capabilities") }),
  z.strictObject({
    op: z.literal("list"),
    ...WorkspaceRef,
    canvasId: IdSchema.optional(),
  }),
  z.strictObject({ op: z.literal("status"), owner: SessionOwnerSchema }),
  z.strictObject({
    op: z.literal("start"),
    owner: SessionOwnerSchema,
    requestId: RequestId,
    ...TerminalDimensions,
  }),
  z.strictObject({
    op: z.literal("subscribe"),
    ...SessionRef,
    after: Sequence,
  }),
  z.strictObject({
    op: z.literal("input"),
    ...AttachmentRef,
    bytes: TerminalBytes.min(1),
  }),
  z.strictObject({
    op: z.literal("paste"),
    ...AttachmentRef,
    // Bracketed-paste markers take 12 of the 16 KiB frame.
    text: z
      .string()
      .min(1)
      .refine(
        (text) =>
          new TextEncoder().encode(text).length <=
          SESSION_LIMITS.frameBytes - 12,
        "Paste text must fit one 16 KiB terminal frame",
      ),
    // Refuse with ATTENTION_RAISED instead of writing while attention is raised.
    refuseIfAttention: z.boolean().optional(),
  }),
  z.strictObject({
    op: z.literal("resize"),
    ...AttachmentRef,
    ...TerminalDimensions,
    redraw: z.boolean().optional(),
  }),
  z.strictObject({
    op: z.literal("acknowledge"),
    ...AttachmentRef,
    sequence: Sequence,
  }),
  z.strictObject({ op: z.literal("detach"), ...AttachmentRef }),
  z.strictObject({
    op: z.literal("focus"),
    ...AttachmentRef,
    focused: z.boolean(),
  }),
  z.strictObject({
    op: z.literal("clearAttention"),
    ...SessionRef,
    sequence: Sequence,
  }),
  z.strictObject({ op: z.literal("stop"), ...SessionRef }),
  z.strictObject({
    op: z.literal("restart"),
    ...SessionRef,
    requestId: RequestId,
    ...TerminalDimensions,
  }),
]);
export type SessionCommand = z.infer<typeof SessionCommandSchema>;
export const SessionRequestSchema = z.strictObject({
  id: RequestId,
  command: SessionCommandSchema,
});
export const SessionAttentionSchema = z
  .strictObject({
    raised: z.boolean(),
    count: z.number().int().min(0).max(0xffffffff),
    sequence: Sequence,
    kind: z
      .enum(["bell", "notification", "declared", "exited", "failed"])
      .nullable(),
    at: Sequence.nullable(),
    message: z
      .string()
      .refine((text) => [...text].length <= 256 && !/[\p{Cc}]/u.test(text))
      .nullable(),
    // Only for `declared`: the state the agent's hook reported.
    declaredState: z.enum(["waiting", "finished"]).nullable(),
  })
  .refine((value) =>
    value.raised
      ? value.count > 0 &&
        value.sequence > 0 &&
        value.kind !== null &&
        value.at !== null &&
        (value.kind === "notification"
          ? value.message !== null
          : value.message === null) &&
        (value.kind === "declared"
          ? value.declaredState !== null
          : value.declaredState === null)
      : value.count === 0 &&
        value.kind === null &&
        value.at === null &&
        value.message === null &&
        value.declaredState === null,
  );
export const SessionStatusSchema = z.strictObject({
  backendId: IdSchema,
  sessionId: IdSchema,
  owner: SessionOwnerSchema,
  state: z.enum([
    "stopped",
    "starting",
    "running",
    "stopping",
    "exited",
    "failed",
  ]),
  exitCode: z.number().int().nonnegative().nullable(),
  exitSignal: z.string().nullable(),
  error: z.string().nullable(),
  executable: z.string().nullable(),
  shellFallback: z.boolean(),
  projectId: IdSchema.nullable(),
  attention: SessionAttentionSchema,
  lastOutputAt: z.number().int().nonnegative().nullable(),
  // What the agent's own hooks last reported; null unless running.
  declaredState: z
    .strictObject({
      state: z.enum(["working", "waiting", "finished"]),
      at: z.number().int().nonnegative(),
    })
    .nullable(),
  ...TerminalDimensions,
});
export type SessionStatus = z.infer<typeof SessionStatusSchema>;
const ExecutableCapability = z.strictObject({
  path: z.string().nullable(),
  reason: z.string().nullable(),
  fallback: z.boolean(),
});
export const AgentCapabilitySchema = z.strictObject({
  id: AgentPresetSchema,
  label: z.string(),
  custom: z.boolean(),
  path: z.string().nullable(),
  reason: z.string().nullable(),
  // Present only for agents whose notification setup has been verified.
  setupHint: z.enum(["codex"]).nullable(),
  // Null when the agent cannot report declared state.
  declaredState: z.strictObject({ enabled: z.boolean() }).nullable(),
});
export type AgentCapability = z.infer<typeof AgentCapabilitySchema>;
const StatusResult = z.strictObject({ status: SessionStatusSchema });
const EmptySessionResult = z.strictObject({});
export const SessionResultSchemas = {
  capabilities: z.strictObject({
    capabilities: z.strictObject({
      platform: z.string(),
      supported: z.boolean(),
      shell: ExecutableCapability,
      agents: z.array(AgentCapabilitySchema),
    }),
    limits: z.strictObject({
      liveSessions: z.literal(8),
      frameBytes: z.literal(16384),
      unacknowledgedBytes: z.literal(262144),
      retainedBytes: z.literal(1048576),
      scrollback: z.literal(2000),
    }),
  }),
  list: z.strictObject({ sessions: z.array(SessionStatusSchema) }),
  status: z.strictObject({ status: SessionStatusSchema.nullable() }),
  start: StatusResult,
  restart: StatusResult,
  stop: StatusResult,
  subscribe: z.strictObject({ attachmentId: IdSchema }),
  input: EmptySessionResult,
  paste: EmptySessionResult,
  resize: EmptySessionResult,
  acknowledge: EmptySessionResult,
  detach: EmptySessionResult,
  focus: EmptySessionResult,
  clearAttention: EmptySessionResult,
} as const;
export type SessionResult<C extends SessionCommand["op"]> = z.infer<
  (typeof SessionResultSchemas)[C]
>;
export const SessionEventSchema = z
  .strictObject({
    event: z.literal("session"),
    ...AttachmentRef,
    status: SessionStatusSchema,
    output: z
      .strictObject({
        historyGap: z.boolean(),
        nextSequence: Sequence,
        lastSequence: Sequence,
        frames: z
          .array(
            z.strictObject({
              sequence: Sequence.min(1),
              bytes: TerminalBytes.min(1),
            }),
          )
          .max(64),
      })
      .refine(
        (page) => page.nextSequence <= page.lastSequence,
        "Output cursor cannot exceed the final sequence",
      ),
  })
  .refine(
    (event) =>
      event.sessionId === event.status.sessionId &&
      event.owner.tileId === event.status.owner.tileId &&
      event.owner.canvasId === event.status.owner.canvasId &&
      event.owner.workspaceId === event.status.owner.workspaceId,
    "Event and process ownership must match",
  );
export type SessionEvent = z.infer<typeof SessionEventSchema>;
export const SessionReplySchema = z.union([
  z.strictObject({ id: RequestId, result: z.unknown() }),
  z.strictObject({
    id: RequestId,
    error: z.strictObject({ code: ErrorCodeSchema, message: z.string() }),
  }),
]);

export const RunEventSchema = z.strictObject({
  protocolVersion: z.literal(1),
  requestId: RequestId,
  runId: IdSchema,
  sequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  event: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("started") }),
    z.strictObject({
      type: z.literal("batchApplied"),
      revisions: z
        .array(z.strictObject({ artifactId: IdSchema, revision: Revision }))
        .min(1)
        .max(32)
        .refine(
          (items) =>
            new Set(items.map((item) => item.artifactId)).size === items.length,
          "Committed artifact IDs must be unique",
        ),
    }),
    z.strictObject({
      type: z.literal("textDelta"),
      text: z.string().min(1).max(2_000),
    }),
    z.strictObject({ type: z.literal("cancelRequested") }),
    z.strictObject({ type: z.literal("completed") }),
    z.strictObject({ type: z.literal("cancelled") }),
    z.strictObject({
      type: z.literal("failed"),
      code: ErrorCodeSchema,
      message: z.string().min(1).max(1_000),
    }),
  ]),
});
export type RunEvent = z.infer<typeof RunEventSchema>;

// Leave room for the versioned response envelope and its correlated request ID.
export const MAX_EVENT_PAGE_BYTES = 14 * 1024;
export const RunEventPageSchema = z
  .strictObject({
    events: z.array(RunEventSchema).max(16),
    nextSequence: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  })
  .superRefine((page, ctx) => {
    if (
      new TextEncoder().encode(JSON.stringify(page)).length >
      MAX_EVENT_PAGE_BYTES
    )
      ctx.addIssue({
        code: "custom",
        message: "Drain a smaller event page; the response exceeds 14 KiB",
      });
    const first = page.events[0];
    if (
      first &&
      (page.nextSequence !== page.events.at(-1)?.sequence ||
        page.events.some(
          (event, index) =>
            event.sequence !== first.sequence + index ||
            event.runId !== first.runId ||
            event.requestId !== first.requestId,
        ))
    )
      ctx.addIssue({
        code: "custom",
        message:
          "Event pages must have contiguous, correlated sequences and the last sequence as cursor",
      });
  });

/** Validate a complete run history, including cancellation and terminal ordering. */
export const RunHistorySchema = z
  .array(RunEventSchema)
  .max(128)
  .superRefine((events, ctx) => {
    let cancelling = false;
    let terminal = false;
    for (const [index, event] of events.entries()) {
      const type = event.event.type;
      if (
        event.sequence !== index + 1 ||
        event.runId !== events[0]?.runId ||
        event.requestId !== events[0]?.requestId ||
        terminal ||
        (index === 0 ? type !== "started" : type === "started") ||
        (cancelling && type !== "cancelled" && type !== "failed") ||
        (type === "cancelled" && !cancelling)
      )
        ctx.addIssue({
          code: "custom",
          path: [index],
          message: "Invalid run event order or correlation",
        });
      cancelling ||= type === "cancelRequested";
      terminal =
        type === "completed" || type === "cancelled" || type === "failed";
    }
  });

/** Envelope; validate `result` with `ResultSchemas[method]`. */
export const RuntimeResponseSchema = z.union([
  z.strictObject({
    protocolVersion: z.literal(1),
    id: RequestId,
    result: z.unknown(),
  }),
  z.strictObject({
    protocolVersion: z.literal(1),
    // Null when the envelope itself could not be validated.
    id: RequestId.nullable(),
    error: z.strictObject({ code: ErrorCodeSchema, message: z.string() }),
  }),
]);

/** Each method paired with its own params. */
export type RuntimeRequest =
  | { protocolVersion: 1; id: string; method: "runtime.ping" }
  | {
      [M in keyof typeof ParamSchemas]: {
        protocolVersion: 1;
        id: string;
        method: M;
        params: RuntimeParams<M>;
      };
    }[keyof typeof ParamSchemas];
export type RuntimeResponse = z.infer<typeof RuntimeResponseSchema>;
export type RuntimeErrorCode = z.infer<typeof ErrorCodeSchema>;
