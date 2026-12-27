import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MAX_CUSTOM_INSTRUCTIONS,
  getCustomInstructions,
  saveCustomInstructions,
  parseGenerationSetting,
  saveGenerationSetting,
  getProviderConfig,
  getCustomProvider,
  PROVIDER_PRESETS,
  getActivePreset,
  getProviderProfile,
  savePresetSetting,
  saveProviderProfile,
  saveImageInput,
  saveProviderSetting,
  validateProvider,
} from "../apps/desktop/src/lib/provider.ts";
import {
  checkProvider,
  imageInputSupport,
  listProviderModels,
  parseModelList,
  runCanvasAgent,
  setOpenRouterApiKey,
  setOpenRouterModel,
} from "../apps/desktop/src/lib/openrouter.ts";

const custom = () => ({
  kind: "custom",
  baseUrl: "https://api.example.com/v1///",
  apiKey: " custom-key ",
  model: " custom-model ",
  tools: true,
  images: false,
});
const start = () => ({
  turn: { model: "custom-model", prompt: "Draw", anchor: { x: 0, y: 0 } },
  history: [],
  context: { nodes: [], artifacts: [], edges: [] },
});
const response = (message) =>
  new Response(JSON.stringify({ choices: [{ message }] }), {
    headers: { "Content-Type": "application/json" },
  });

test("provider settings preserve separate credentials and models when switching", (t) => {
  const storage = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  setOpenRouterApiKey("router-key");
  setOpenRouterModel("router-model");
  assert.equal(getProviderConfig().kind, "openrouter");
  saveProviderSetting("provider", "custom");
  assert.equal(getProviderConfig().apiKey, "");
  saveProviderSetting("customBaseUrl", " https://example.com/v1 ");
  saveProviderSetting("customApiKey", "custom-key");
  saveProviderSetting("customModel", "custom-model");
  saveProviderSetting("customTools", "false");
  assert.deepEqual(getProviderConfig(), {
    ...custom(),
    baseUrl: "https://example.com/v1",
    apiKey: "custom-key",
    model: "custom-model",
    tools: false,
  });
  saveProviderSetting("provider", "openrouter");
  assert.equal(getProviderConfig().apiKey, "router-key");
  assert.equal(getProviderConfig().model, "router-model");
  assert.equal(getCustomProvider().apiKey, "custom-key");

  // Image input is declared per profile, address, and model, independently of tools.
  saveProviderSetting("provider", "custom");
  saveImageInput(true, getCustomProvider());
  assert.deepEqual(
    [getCustomProvider().images, getCustomProvider().tools],
    [true, false],
  );
  savePresetSetting("model", "other-model");
  assert.equal(getCustomProvider().images, false);
  savePresetSetting("model", "custom-model");
  assert.equal(getCustomProvider().images, true);
  savePresetSetting("baseUrl", "https://other.example.com/v1");
  assert.equal(getCustomProvider().images, false);
  saveProviderProfile("groq");
  savePresetSetting("model", "custom-model");
  assert.equal(getCustomProvider().images, false);
  saveProviderProfile("custom");
  savePresetSetting("baseUrl", "https://example.com/v1");
  saveImageInput(false, getCustomProvider());
  assert.equal(getCustomProvider().images, false);
  assert.equal(getProviderConfig().tools, false);
});

test("provider validation normalizes base paths and rejects unsafe or incomplete settings", () => {
  assert.equal(
    validateProvider(custom()).baseUrl,
    "https://api.example.com/v1",
  );
  assert.equal(
    validateProvider({ ...custom(), baseUrl: "https://api.example.com/v1?" })
      .baseUrl,
    "https://api.example.com/v1",
  );
  // A pasted model list address sends chat to the same server, not /models/chat.
  for (const baseUrl of [
    "https://api.example.com/v1/models",
    "https://api.example.com/v1/models/",
  ])
    assert.equal(
      validateProvider({ ...custom(), baseUrl }).baseUrl,
      "https://api.example.com/v1",
    );
  for (const baseUrl of [
    "http://localhost:1234/v1",
    "http://127.0.0.1:11434/v1",
    "https://api.example.com/prefix/v1/",
  ])
    assert.ok(validateProvider({ ...custom(), baseUrl, apiKey: "" }));
  for (const baseUrl of [
    "",
    "/v1",
    "file:///tmp/v1",
    "javascript:alert(1)",
    "http://api.example.com/v1",
    "https://key@example.com/v1",
    "https://example.com/v1?key=secret",
    "https://example.com/v1#fragment",
  ])
    assert.throws(() => validateProvider({ ...custom(), baseUrl }), /Settings/);
  assert.throws(
    () => validateProvider({ ...custom(), model: " " }),
    /model ID/,
  );
  assert.throws(
    () => validateProvider({ ...custom(), kind: "openrouter", apiKey: "" }),
    /API key/,
  );
});

test("custom canvas calls use a normalized endpoint and snapshot settings across tool rounds", async (t) => {
  const provider = custom();
  let calls = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls++;
    assert.equal(url, "https://api.example.com/v1/chat/completions");
    assert.equal(options.headers.Authorization, "Bearer custom-key");
    assert.equal(options.headers["HTTP-Referer"], undefined);
    assert.equal(options.headers["X-Title"], undefined);
    const body = JSON.parse(options.body);
    assert.equal(body.model, "custom-model");
    assert.equal(body.provider, undefined);
    assert.equal(body.tools[0].function.name, "canvas_edit");
    assert.ok(!JSON.stringify(body).includes("custom-key"));
    if (calls === 1) {
      provider.baseUrl = "https://other.example.com";
      provider.apiKey = "other-key";
      provider.model = "other-model";
      return response({
        content: null,
        tool_calls: [
          {
            id: "create",
            type: "function",
            function: {
              name: "canvas_edit",
              arguments: JSON.stringify({
                op: "createShape",
                kind: "rectangle",
                x: 400,
                y: 0,
                width: 100,
                height: 100,
                color: "#123456",
              }),
            },
          },
        ],
      });
    }
    assert.equal(
      JSON.parse(body.messages.at(-1).content).status,
      "preview-only",
    );
    return response({ content: "Ready for review." });
  });
  const result = await runCanvasAgent(start(), {
    provider,
    tools: true,
    signal: new AbortController().signal,
  });
  assert.equal(result.reply, "Ready for review.");
  assert.equal(result.operations.length, 1);
  assert.equal(calls, 2);
});

test("a pasted full Chat Completions URL is requested without duplicating its path", async (t) => {
  const endpoint = "https://hyper.charm.land/v1/chat/completions";
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, endpoint);
    return response({ content: "Connected." });
  });
  for (const suffix of ["", "/", "///"]) {
    const provider = { ...custom(), baseUrl: endpoint + suffix };
    assert.equal(
      validateProvider(provider).baseUrl,
      "https://hyper.charm.land/v1",
    );
    assert.equal(
      (
        await runCanvasAgent(start(), {
          provider,
          tools: false,
          signal: new AbortController().signal,
        })
      ).reply,
      "Connected.",
    );
  }
});

test("custom text-only local endpoints need no key or tool fields", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "http://localhost:1234/v1/chat/completions");
    assert.equal(options.headers.Authorization, undefined);
    const body = JSON.parse(options.body);
    assert.equal(body.tools, undefined);
    assert.equal(body.provider, undefined);
    return response({ content: "Hello." });
  });
  assert.equal(
    (
      await runCanvasAgent(start(), {
        provider: {
          ...custom(),
          baseUrl: "http://localhost:1234/v1/",
          apiKey: "",
          tools: false,
        },
        tools: false,
        signal: new AbortController().signal,
      })
    ).reply,
    "Hello.",
  );
});

test("custom provider validation fails before a network request and errors omit provider secrets", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    return new Response(JSON.stringify({ error: { message: "secret-key" } }), {
      status: 401,
    });
  });
  const options = {
    provider: { ...custom(), baseUrl: "http://example.com" },
    tools: false,
    signal: new AbortController().signal,
  };
  await assert.rejects(runCanvasAgent(start(), options), /Settings/);
  assert.equal(calls, 0);
  options.provider = custom();
  await assert.rejects(
    runCanvasAgent(start(), options),
    (error) =>
      /Provider request failed \(401\)/.test(error.message) &&
      !error.message.includes("secret-key"),
  );
});

test("custom connection failures explain CORS while cancellation stays cancellable", async (t) => {
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.redirect, "error");
    throw new TypeError("Failed to fetch");
  });
  await assert.rejects(
    runCanvasAgent(start(), {
      provider: custom(),
      tools: false,
      signal: new AbortController().signal,
    }),
    /base URL in Settings.*CORS/,
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    runCanvasAgent(start(), {
      provider: custom(),
      tools: false,
      signal: controller.signal,
    }),
    { name: "AbortError" },
  );
});

test("desktop custom requests use native HTTP and cancel through native IPC", async (t) => {
  const descriptors = new Map(
    ["window", "isTauri"].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  t.after(() => {
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  t.mock.method(globalThis, "fetch", () => {
    throw new Error("The webview fetch must not be used.");
  });
  Object.defineProperty(globalThis, "isTauri", {
    configurable: true,
    value: true,
  });
  const controller = new AbortController();
  let bodyRead = false;
  let cancelling = false;
  let cancelled = false;
  let rejectSend;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: {
        invoke: async (command, args) => {
          if (command === "plugin:http|fetch") {
            const config = args.clientConfig;
            assert.equal(
              config.url,
              "https://hyper.charm.land/v1/chat/completions",
            );
            assert.equal(config.method, "POST");
            assert.equal(config.maxRedirections, 0);
            assert.equal(config.connectTimeout, 30_000);
            assert.equal(
              new Headers(config.headers).get("authorization"),
              "Bearer custom-key",
            );
            assert.equal(
              JSON.parse(new TextDecoder().decode(new Uint8Array(config.data)))
                .model,
              "custom-model",
            );
            return 10;
          }
          assert.equal(args.rid, 10);
          if (command === "plugin:http|fetch_send") {
            if (cancelling)
              return new Promise((_resolve, reject) => {
                rejectSend = reject;
                controller.abort();
              });
            return {
              status: 200,
              statusText: "OK",
              url: "https://hyper.charm.land/v1/chat/completions",
              headers: [],
              rid: 10,
            };
          }
          if (command === "plugin:http|fetch_read_body") {
            if (bodyRead) return [1];
            bodyRead = true;
            return [
              ...new TextEncoder().encode(
                JSON.stringify({
                  choices: [{ message: { content: "Native reply." } }],
                }),
              ),
              0,
            ];
          }
          if (command === "plugin:http|fetch_cancel") {
            cancelled = true;
            rejectSend(new Error("Request cancelled"));
            return;
          }
          assert.fail(`Unexpected IPC command: ${command}`);
        },
      },
    },
  });
  const provider = {
    ...custom(),
    baseUrl: "https://hyper.charm.land/v1/chat/completions",
  };
  assert.equal(
    (
      await runCanvasAgent(start(), {
        provider,
        tools: false,
        signal: new AbortController().signal,
      })
    ).reply,
    "Native reply.",
  );
  cancelling = true;
  await assert.rejects(
    runCanvasAgent(start(), {
      provider,
      tools: false,
      signal: controller.signal,
    }),
    /Request cancelled/,
  );
  assert.equal(cancelled, true);
});

test("settings check reports plain results without changing settings", async (t) => {
  const signal = new AbortController().signal;
  let reply = () => response({ content: "OK" });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://api.example.com/v1/chat/completions");
    assert.equal(options.headers.Authorization, "Bearer custom-key");
    assert.equal(JSON.parse(options.body).model, "custom-model");
    return reply();
  });
  assert.equal((await checkProvider(custom(), signal)).result, "ok");
  for (const status of [401, 403]) {
    reply = () => new Response("{}", { status });
    const refused = await checkProvider(custom(), signal);
    assert.equal(refused.result, "key");
    assert.equal(refused.status, status);
  }
  reply = () => new Response("{}", { status: 404 });
  const other = await checkProvider(custom(), signal);
  assert.equal(other.result, "other");
  assert.match(other.detail, /error 404/);
  reply = () => {
    throw new TypeError("fetch failed");
  };
  assert.deepEqual(await checkProvider(custom(), signal), {
    result: "unreachable",
  });
  const invalid = await checkProvider({ ...custom(), baseUrl: "" }, signal);
  assert.equal(invalid.result, "other");
  assert.match(invalid.detail, /base URL/);
});

test("settings check rejects unsuccessful completion bodies even with HTTP success", async (t) => {
  const bodies = [
    { error: { message: "secret-key", code: 503 } },
    {
      error: { message: "secret-key" },
      choices: [{ message: { content: "OK" } }],
    },
    null,
    {},
    { choices: [] },
    { choices: { 0: { message: { content: "OK" } } } },
    { choices: [null] },
    { choices: [{}] },
    { choices: [{ message: { content: null } }] },
    { choices: [{ message: { content: 42 } }] },
    { choices: [{ message: { content: "" } }] },
    { choices: [{ message: { content: "  \n" } }] },
  ];
  let body;
  t.mock.method(globalThis, "fetch", async () => new Response(body));
  for (const payload of bodies) {
    body = JSON.stringify(payload);
    const result = await checkProvider(custom(), new AbortController().signal);
    assert.equal(result.result, "other", body);
    assert.ok(result.detail);
    assert.ok(!result.detail.includes("secret-key"));
  }
  for (const invalidJson of ["", "<html>Service unavailable</html>", "{"]) {
    body = invalidJson;
    const result = await checkProvider(custom(), new AbortController().signal);
    assert.equal(result.result, "other", invalidJson);
    assert.ok(result.detail);
  }
});

test("settings check preserves cancellation while reading the response body", async (t) => {
  const controller = new AbortController();
  const error = new DOMException("Request cancelled", "AbortError");
  t.mock.method(globalThis, "fetch", async () => ({
    status: 200,
    ok: true,
    json: async () => {
      controller.abort(error);
      throw error;
    },
  }));
  await assert.rejects(checkProvider(custom(), controller.signal), error);
});

for (const status of [200, 503]) {
  for (const cancellation of ["timeout", "caller"]) {
    test(`settings check keeps ${cancellation} active while reading HTTP ${status}`, async (t) => {
      t.mock.timers.enable({ apis: ["setTimeout"] });
      const controller = new AbortController();
      const remove = t.mock.method(controller.signal, "removeEventListener");
      let requestSignal;
      t.mock.method(globalThis, "fetch", async (_url, { signal }) => {
        requestSignal = signal;
        return new Response(
          new ReadableStream({
            start(stream) {
              signal.addEventListener("abort", () =>
                stream.error(signal.reason),
              );
            },
          }),
          { status },
        );
      });
      const pending = checkProvider(custom(), controller.signal);
      // Avoid an unhandled rejection when cancellation settles during the tick.
      const settled = pending.then(
        (value) => ({ value }),
        (error) => ({ error }),
      );
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(
        remove.mock.callCount(),
        0,
        "keep forwarding through body reads",
      );
      if (cancellation === "timeout") t.mock.timers.tick(30_000);
      else controller.abort(new DOMException("Settings changed", "AbortError"));
      assert.equal(requestSignal.aborted, true);
      const result = await settled;
      if (cancellation === "timeout") {
        assert.equal(result.value?.result, "other");
        assert.match(result.value.detail, /No answer within 30 seconds/);
      } else assert.equal(result.error, controller.signal.reason);
      assert.equal(remove.mock.callCount(), 1);
    });
  }
}

test("settings check cleans up timers and abort forwarding after body decoding", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let requestSignal;
  let reply = () => response({ content: "OK" });
  t.mock.method(globalThis, "fetch", async (_url, { signal }) => {
    requestSignal = signal;
    return reply();
  });
  for (const answer of [
    () => response({ content: "OK" }),
    () => new Response("Invalid model", { status: 404 }),
    () => new Response("Invalid JSON"),
    () => new Response("Unauthorized", { status: 401 }),
  ]) {
    reply = answer;
    const controller = new AbortController();
    const remove = t.mock.method(controller.signal, "removeEventListener");
    await checkProvider(custom(), controller.signal);
    assert.equal(remove.mock.callCount(), 1);
    t.mock.timers.tick(30_000);
    controller.abort();
    assert.equal(requestSignal.aborted, false);
  }
});

test("settings check rejects an already cancelled request before sending", async (t) => {
  const send = t.mock.method(globalThis, "fetch", async () =>
    response({ content: "OK" }),
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    checkProvider(custom(), controller.signal),
    controller.signal.reason,
  );
  assert.equal(send.mock.callCount(), 0);
});

test("named provider presets keep separate endpoints, keys, and models", (t) => {
  assert.deepEqual(
    PROVIDER_PRESETS.map((preset) => preset.id),
    ["nvidia", "groq", "together", "mistral", "deepseek"],
  );
  const storage = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  // Settings saved before presets existed keep working as the custom server.
  saveProviderSetting("customBaseUrl", "https://legacy.example.com/v1");
  saveProviderSetting("customModel", "legacy-model");
  assert.equal(getProviderProfile(), "openrouter");
  saveProviderProfile("nvidia");
  assert.equal(getProviderProfile(), "nvidia");
  assert.equal(getActivePreset().name, "NVIDIA API (NIM)");
  let config = getProviderConfig();
  assert.equal(config.kind, "custom");
  assert.equal(config.baseUrl, "https://integrate.api.nvidia.com/v1");
  assert.equal(config.apiKey, "");
  assert.equal(config.model, "");
  savePresetSetting("apiKey", " nv-key ");
  savePresetSetting("model", "meta/llama-3.3-70b-instruct");
  savePresetSetting("tools", "false");
  config = getProviderConfig();
  assert.equal(config.apiKey, "nv-key");
  assert.equal(config.model, "meta/llama-3.3-70b-instruct");
  assert.equal(config.tools, false);

  saveProviderProfile("groq");
  assert.equal(getProviderConfig().apiKey, "", "keys never cross providers");
  assert.equal(getProviderConfig().baseUrl, "https://api.groq.com/openai/v1");
  savePresetSetting("apiKey", "groq-key");
  saveProviderProfile("nvidia");
  assert.equal(getProviderConfig().apiKey, "nv-key");
  assert.equal(getProviderConfig().tools, false);

  saveProviderProfile("custom");
  assert.equal(getActivePreset(), null);
  assert.equal(getProviderConfig().baseUrl, "https://legacy.example.com/v1");
  assert.equal(getProviderConfig().model, "legacy-model");
  savePresetSetting("baseUrl", "http://localhost:11434/v1");
  assert.equal(getProviderConfig().baseUrl, "http://localhost:11434/v1");

  saveProviderProfile("openrouter");
  assert.equal(getProviderConfig().kind, "openrouter");
});

test("settings check accepts a reply cut off by the probe's token budget", async (t) => {
  let body = {
    choices: [
      {
        message: { content: null, reasoning_content: "Thinking" },
        finish_reason: "length",
      },
    ],
  };
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(JSON.stringify(body)),
  );
  assert.equal(
    (await checkProvider(custom(), new AbortController().signal)).result,
    "ok",
  );
  body = {
    choices: [{ message: { content: "OK" }, finish_reason: "length" }],
  };
  assert.equal(
    (await checkProvider(custom(), new AbortController().signal)).result,
    "ok",
  );
});

test("settings check names the provider's error, redacts the key, and times out", async (t) => {
  t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(
        JSON.stringify({
          detail: "The model has been retired; key custom-key was rejected.",
        }),
        { status: 410 },
      ),
  );
  const retired = await checkProvider(custom(), new AbortController().signal);
  assert.equal(retired.result, "other");
  assert.match(retired.detail, /error 410: The model has been retired/);
  assert.match(retired.detail, /\[redacted\]/);
  assert.ok(!retired.detail.includes("custom-key"));
  t.mock.restoreAll();
  t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("<html>Bad gateway</html>", { status: 502 }),
  );
  const gateway = await checkProvider(custom(), new AbortController().signal);
  assert.equal(
    gateway.detail,
    "The AI service returned error 502. Check the model in Advanced.",
  );
  t.mock.restoreAll();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(
    globalThis,
    "fetch",
    (_url, { signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      ),
  );
  const pending = checkProvider(custom(), new AbortController().signal);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(30_000);
  const slow = await pending;
  assert.equal(slow.result, "other");
  assert.match(slow.detail, /No answer within 30 seconds/);
});

test("OpenRouter image support comes from catalog input modalities, router IDs included", async (t) => {
  const catalog = {
    data: [
      { id: "openrouter/free", architecture: { input_modalities: ["text"] } },
      {
        id: "vision/no-tools",
        architecture: { input_modalities: ["text", "image"] },
      },
      {
        id: "tools/text",
        supported_parameters: ["tools"],
        architecture: { input_modalities: ["text"] },
      },
      { id: "unlisted/modalities" },
    ],
  };
  let mode = "ok";
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    urls.push(String(url));
    if (mode === "offline") throw new TypeError("network");
    if (mode === "error") return new Response("", { status: 503 });
    return Response.json(catalog);
  });
  assert.equal(await imageInputSupport("vision/no-tools"), true);
  assert.equal(await imageInputSupport("tools/text"), false);
  // The free router is checked, not assumed, unlike tool support.
  assert.equal(await imageInputSupport("openrouter/free"), false);
  for (const model of ["missing/model", "unlisted/modalities"])
    await assert.rejects(
      imageInputSupport(model),
      /image support is unknown|does not list the input types.*not sent/s,
    );
  for (mode of ["offline", "error"])
    await assert.rejects(
      imageInputSupport("vision/no-tools"),
      /Retry, or choose a model.*not sent/,
    );
  assert.ok(urls.every((url) => url === "https://openrouter.ai/api/v1/models"));
  // A cancelled lookup stays a cancellation.
  mode = "offline";
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    imageInputSupport("vision/no-tools", controller.signal),
    TypeError,
  );
});

test("model lists accept the OpenAI shape and common variants", () => {
  assert.deepEqual(
    parseModelList({
      object: "list",
      data: [{ id: "b-model" }, { id: " a-model " }, { id: "b-model" }],
    }),
    ["a-model", "b-model"],
  );
  assert.deepEqual(parseModelList(["llama3", { id: "qwen" }]), [
    "llama3",
    "qwen",
  ]);
  assert.deepEqual(parseModelList({ models: [{ name: "gemma:2b" }] }), [
    "gemma:2b",
  ]);
  // Numbers in IDs sort the way people read them.
  assert.deepEqual(parseModelList({ data: [{ id: "m10" }, { id: "m2" }] }), [
    "m2",
    "m10",
  ]);
  for (const body of [null, "text", 42, {}, { data: "x" }, { data: [null, 7] }])
    assert.deepEqual(parseModelList(body), [], JSON.stringify(body));
  assert.deepEqual(
    parseModelList({
      data: [{ id: "" }, { id: "two\nlines" }, { id: "x".repeat(301) }, {}],
    }),
    [],
  );
});

test("loading models asks the server's /models with the custom key", async (t) => {
  const signal = new AbortController().signal;
  const calls = [];
  let reply = () => Response.json({ data: [{ id: "b" }, { id: "a" }] });
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url: String(url), options });
    return reply();
  });
  const config = {
    ...custom(),
    baseUrl: "https://api.example.com/v1/chat/completions/",
  };
  assert.deepEqual(await listProviderModels(config, signal), {
    result: "ok",
    models: ["a", "b"],
  });
  assert.equal(calls[0].url, "https://api.example.com/v1/models");
  assert.equal(calls[0].options.method, "GET");
  assert.equal(calls[0].options.redirect, "error");
  assert.equal(calls[0].options.body, undefined);
  assert.deepEqual(calls[0].options.headers, {
    Authorization: "Bearer custom-key",
  });
  // Servers without authentication get no Authorization header.
  await listProviderModels({ ...config, apiKey: "  " }, signal);
  assert.deepEqual(calls[1].options.headers, {});
  // A pasted model list address asks that same address, not /models/models.
  for (const baseUrl of [
    "https://api.example.com/v1/models",
    "https://api.example.com/v1/models/",
  ]) {
    await listProviderModels({ ...config, baseUrl }, signal);
    assert.equal(calls.at(-1).url, "https://api.example.com/v1/models");
  }
  await listProviderModels(
    { ...config, baseUrl: "https://api.example.com/models" },
    signal,
  );
  assert.equal(calls.at(-1).url, "https://api.example.com/models");

  for (const status of [401, 403]) {
    reply = () => new Response("{}", { status });
    assert.deepEqual(await listProviderModels(config, signal), {
      result: "key",
    });
  }
  for (const status of [404, 405]) {
    reply = () => new Response("Not Found", { status });
    const result = await listProviderModels(config, signal);
    assert.equal(result.result, "other");
    assert.match(result.detail, /doesn't list its models.*Type the model ID/);
  }
  reply = () =>
    new Response(JSON.stringify({ error: { message: "bad custom-key" } }), {
      status: 500,
    });
  const failed = await listProviderModels(config, signal);
  assert.equal(failed.result, "other");
  assert.match(failed.detail, /error 500: bad \[redacted\]/);
  assert.ok(!failed.detail.includes("custom-key"));

  for (const body of ['{"data":[]}', "<html>ok</html>", "{"]) {
    reply = () => new Response(body);
    const result = await listProviderModels(config, signal);
    assert.equal(result.result, "other", body);
    assert.match(result.detail, /listed no models/);
  }
  reply = () => {
    throw new TypeError("fetch failed");
  };
  assert.deepEqual(await listProviderModels(config, signal), {
    result: "unreachable",
  });
});

test("loading models checks the address before sending anything", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("No request should be sent.");
  });
  for (const baseUrl of [
    "",
    "not a url",
    "http://api.example.com/v1",
    "https://user:pass@api.example.com/v1",
    "https://api.example.com/v1?key=x",
  ]) {
    const result = await listProviderModels(
      { ...custom(), baseUrl },
      new AbortController().signal,
    );
    assert.equal(result.result, "other", baseUrl);
    assert.match(result.detail, /base URL/);
  }
  assert.equal(fetch.mock.callCount(), 0);
  // Local servers over plain HTTP are allowed, as for chat requests.
  fetch.mock.mockImplementation(async (url) => {
    assert.equal(String(url), "http://localhost:1234/v1/models");
    return Response.json({ data: [{ id: "local" }] });
  });
  assert.deepEqual(
    await listProviderModels(
      { ...custom(), baseUrl: "http://localhost:1234/v1/" },
      new AbortController().signal,
    ),
    { result: "ok", models: ["local"] },
  );
});

test("loading models stops when cancelled or after 30 seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(
    globalThis,
    "fetch",
    (_url, { signal }) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      ),
  );
  const controller = new AbortController();
  const cancelled = listProviderModels(custom(), controller.signal);
  const reason = new DOMException("Settings changed", "AbortError");
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort(reason);
  await assert.rejects(cancelled, reason);

  const slow = listProviderModels(custom(), new AbortController().signal);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(30_000);
  const result = await slow;
  assert.equal(result.result, "other");
  assert.match(result.detail, /No answer within 30 seconds/);
});

test("desktop model lists use native HTTP like canvas requests", async (t) => {
  const descriptors = new Map(
    ["window", "isTauri"].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  );
  t.after(() => {
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  t.mock.method(globalThis, "fetch", () => {
    throw new Error("The webview fetch must not be used.");
  });
  Object.defineProperty(globalThis, "isTauri", {
    configurable: true,
    value: true,
  });
  let bodyRead = false;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: {
        invoke: async (command, args) => {
          if (command === "plugin:http|fetch") {
            const config = args.clientConfig;
            assert.equal(config.url, "https://hyper.charm.land/v1/models");
            assert.equal(config.method, "GET");
            assert.equal(config.maxRedirections, 0);
            assert.equal(config.connectTimeout, 30_000);
            assert.equal(
              new Headers(config.headers).get("authorization"),
              "Bearer custom-key",
            );
            return 11;
          }
          assert.equal(args.rid, 11);
          if (command === "plugin:http|fetch_send")
            return {
              status: 200,
              statusText: "OK",
              url: "https://hyper.charm.land/v1/models",
              headers: [],
              rid: 11,
            };
          if (command === "plugin:http|fetch_read_body") {
            if (bodyRead) return [1];
            bodyRead = true;
            return [
              ...new TextEncoder().encode(
                JSON.stringify({ data: [{ id: "native-model" }] }),
              ),
              0,
            ];
          }
          assert.fail(`Unexpected IPC command: ${command}`);
        },
      },
    },
  });
  assert.deepEqual(
    await listProviderModels(
      { ...custom(), baseUrl: "https://hyper.charm.land/v1" },
      new AbortController().signal,
    ),
    { result: "ok", models: ["native-model"] },
  );
});

test("connection test reports the HTTP status and round-trip time", async (t) => {
  const signal = new AbortController().signal;
  let reply = () => response({ content: "OK" });
  t.mock.method(globalThis, "fetch", async () => reply());
  let clock = 1_000;
  // The first reading is taken just before sending, the second on arrival.
  t.mock.method(performance, "now", () => {
    const now = clock;
    clock += 412.4;
    return now;
  });
  assert.deepEqual(await checkProvider(custom(), signal), {
    result: "ok",
    status: 200,
    ms: 412,
  });

  reply = () =>
    new Response(JSON.stringify({ error: { message: "No such model" } }), {
      status: 404,
    });
  const missing = await checkProvider(custom(), signal);
  assert.equal(missing.result, "other");
  assert.equal(missing.status, 404);
  assert.equal(missing.ms, 412);
  assert.match(missing.detail, /error 404: No such model/);

  reply = () => new Response("{}", { status: 401 });
  assert.deepEqual(await checkProvider(custom(), signal), {
    result: "key",
    status: 401,
    ms: 412,
  });

  reply = () => new Response("{}");
  const invalid = await checkProvider(custom(), signal);
  assert.equal(invalid.result, "other");
  assert.equal(invalid.status, 200);
  assert.equal(invalid.ms, 412);
});

test("connection test reports no status or time when nothing answered", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("fetch failed");
  });
  const signal = new AbortController().signal;
  assert.deepEqual(await checkProvider(custom(), signal), {
    result: "unreachable",
  });
  const invalid = await checkProvider({ ...custom(), baseUrl: "" }, signal);
  assert.equal(invalid.result, "other");
  assert.equal(invalid.status, undefined);
  assert.equal(invalid.ms, undefined);
});

test("connection test timeout reports no status or time", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(
    globalThis,
    "fetch",
    (_url, { signal }) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      ),
  );
  const pending = checkProvider(custom(), new AbortController().signal);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(30_000);
  const result = await pending;
  assert.equal(result.result, "other");
  assert.match(result.detail, /No answer within 30 seconds/);
  assert.equal(result.status, undefined);
  assert.equal(result.ms, undefined);
});

test("connection test does not guess why a server was unreachable", async (t) => {
  // The desktop HTTP client only reports "error sending request for url (…)",
  // so the address in it must not be read as a reason, such as "tls" here.
  const failures = [
    new TypeError("Failed to fetch"),
    "error sending request for url (https://tls-gateway.example.com/v1/chat/completions)",
  ];
  let failure;
  t.mock.method(globalThis, "fetch", async () => {
    throw failure;
  });
  for (const error of failures) {
    failure = error;
    assert.deepEqual(
      await checkProvider(custom(), new AbortController().signal),
      { result: "unreachable" },
      String(error),
    );
  }
});

test("temperature and max tokens accept their range, blank, and nothing else", () => {
  for (const [text, value] of [
    ["0", 0],
    ["0.25", 0.25],
    [" 2 ", 2],
    ["", "default"],
    ["  ", "default"],
  ])
    assert.equal(parseGenerationSetting("temperature", text), value, text);
  for (const text of ["-0.1", "2.1", "warm", "NaN", "Infinity"])
    assert.equal(parseGenerationSetting("temperature", text), "invalid", text);
  for (const [text, value] of [
    ["16", 16],
    ["4096", 4096],
    ["1000000", 1_000_000],
    ["", "default"],
  ])
    assert.equal(parseGenerationSetting("maxTokens", text), value, text);
  for (const text of ["0", "15", "1000001", "100.5", "-100", "lots"])
    assert.equal(parseGenerationSetting("maxTokens", text), "invalid", text);
});

test("temperature and max tokens are saved per provider and unset by default", (t) => {
  const storage = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  const saved = () => {
    const { temperature, maxTokens } = getProviderConfig();
    return [temperature, maxTokens];
  };
  assert.ok(!("temperature" in getProviderConfig()));
  assert.ok(!("maxTokens" in getProviderConfig()));
  // Zero is a real temperature, not an empty field.
  assert.equal(saveGenerationSetting("temperature", "0"), true);
  assert.equal(saveGenerationSetting("maxTokens", "4096"), true);
  assert.deepEqual(saved(), [0, 4096]);

  saveProviderProfile("groq");
  assert.deepEqual(saved(), [undefined, undefined]);
  saveGenerationSetting("temperature", "1.2");
  saveProviderProfile("custom");
  assert.deepEqual(saved(), [undefined, undefined]);
  saveProviderProfile("groq");
  assert.deepEqual(saved(), [1.2, undefined]);
  saveProviderProfile("openrouter");
  assert.deepEqual(saved(), [0, 4096]);

  // Out of range keeps the saved value; blank goes back to the default.
  assert.equal(saveGenerationSetting("temperature", "3"), false);
  assert.deepEqual(saved(), [0, 4096]);
  assert.equal(saveGenerationSetting("temperature", ""), true);
  assert.deepEqual(saved(), [undefined, 4096]);
  // A stored value this version can't use falls back to the default.
  storage.set("agentica.preset.openrouter.maxTokens", "lots");
  assert.deepEqual(saved(), [undefined, undefined]);
});

test("canvas requests carry temperature and max tokens only when set", async (t) => {
  const bodies = [];
  let reply = () => response({ content: "Done." });
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    return reply();
  });
  const run = (provider) =>
    runCanvasAgent(start(), {
      provider,
      tools: false,
      signal: new AbortController().signal,
    });
  await run(custom());
  assert.ok(!("temperature" in bodies[0]));
  assert.ok(!("max_tokens" in bodies[0]));
  const set = { ...custom(), temperature: 0, maxTokens: 4096 };
  await run(set);
  assert.equal(bodies[1].temperature, 0);
  assert.equal(bodies[1].max_tokens, 4096);
  await run({ ...set, kind: "openrouter" });
  assert.equal(bodies[2].temperature, 0);
  assert.equal(bodies[2].max_tokens, 4096);

  // Errors point at the settings that can cause them.
  reply = () => new Response("{}", { status: 400 });
  await assert.rejects(run(set), /temperature and max tokens/);
  await assert.rejects(
    run(custom()),
    (error) => !/temperature/.test(error.message),
  );
  reply = () =>
    Response.json({
      choices: [{ message: { content: "Do" }, finish_reason: "length" }],
    });
  await assert.rejects(run(set), /max tokens limit.*nothing was applied/);
  await assert.rejects(run(custom()), /cut short/);
});

test("connection test sends the settings canvas requests will use", async (t) => {
  let reply = () => response({ content: "OK" });
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    return reply();
  });
  const signal = new AbortController().signal;
  await checkProvider(custom(), signal);
  await checkProvider({ ...custom(), temperature: 0, maxTokens: 4096 }, signal);
  // With no limit set, the check caps its own reply.
  assert.ok(!("temperature" in bodies[0]));
  assert.equal(bodies[0].max_tokens, 16);
  assert.equal(bodies[1].temperature, 0);
  assert.equal(bodies[1].max_tokens, 4096);
  reply = () =>
    Response.json(
      { error: { message: "max_tokens is above 32768" } },
      { status: 400 },
    );
  const refused = async (settings) =>
    (await checkProvider({ ...custom(), ...settings }, signal)).detail;
  assert.match(
    await refused({ maxTokens: 1_000_000 }),
    /above 32768\. Check the model and max tokens in Advanced/,
  );
  assert.match(
    await refused({ temperature: 1, maxTokens: 1_000_000 }),
    /Check the model, temperature, and max tokens in Advanced/,
  );
  assert.match(await refused({}), /Check the model in Advanced/);
});

test("connection test is as strict as canvas requests about OpenRouter settings", async (t) => {
  let catalog = () =>
    Response.json({
      data: [
        { id: "with-tools", supported_parameters: ["tools", "max_tokens"] },
        { id: "chat-only", supported_parameters: ["max_tokens"] },
      ],
    });
  let sent = [];
  // OpenRouter drops parameters a model doesn't take, unless they are required.
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith("/models")) return catalog();
    const body = JSON.parse(options.body);
    sent.push(body);
    return body.provider?.require_parameters && "temperature" in body
      ? Response.json(
          { error: { message: "No endpoints found that can handle these" } },
          { status: 404 },
        )
      : response({ content: "OK" });
  });
  const signal = new AbortController().signal;
  const router = { ...custom(), kind: "openrouter", model: "with-tools" };
  assert.equal((await checkProvider(router, signal)).result, "ok");
  assert.ok(!("provider" in sent[0]));
  const refused = await checkProvider({ ...router, temperature: 0.2 }, signal);
  assert.equal(refused.result, "other");
  assert.match(
    refused.detail,
    /404: No endpoints found.*Check the model and temperature in Advanced/,
  );
  // Max tokens is required too, as canvas requests with tools do.
  sent = [];
  await checkProvider({ ...router, maxTokens: 4096 }, signal);
  assert.deepEqual(sent[0].provider, { require_parameters: true });

  // Without tools, canvas requests let OpenRouter drop it, so this works.
  sent = [];
  const chatOnly = { ...router, model: "chat-only", temperature: 0.2 };
  assert.equal((await checkProvider(chatOnly, signal)).result, "ok");
  assert.ok(!("provider" in sent[0]));
  await runCanvasAgent(start(), { provider: chatOnly, tools: false, signal });
  assert.ok(!("provider" in sent[1]));

  // An unknown model or an unreadable catalog keeps the strict request.
  for (const broken of [
    () => Response.json({ data: [] }),
    () => new Response("", { status: 503 }),
  ]) {
    catalog = broken;
    sent = [];
    await checkProvider(chatOnly, signal);
    assert.deepEqual(sent[0].provider, { require_parameters: true });
  }

  // Other servers don't know the OpenRouter field, so it isn't sent to them.
  const other = await checkProvider({ ...custom(), temperature: 0.2 }, signal);
  assert.equal(other.result, "ok");
});

test("OpenAI and Azure OpenAI addresses get max_completion_tokens, every other server max_tokens", async (t) => {
  let body;
  let reply = () => response({ content: "OK" });
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    body = JSON.parse(options.body);
    return reply();
  });
  const signal = new AbortController().signal;
  const run = (provider) =>
    runCanvasAgent(start(), { provider, tools: false, signal });
  for (const [baseUrl, sent, unused] of [
    ["https://api.openai.com/v1", "max_completion_tokens", "max_tokens"],
    ["https://eu.api.openai.com/v1/", "max_completion_tokens", "max_tokens"],
    [
      "https://my-resource.openai.azure.com/openai/v1",
      "max_completion_tokens",
      "max_tokens",
    ],
    [
      "https://my-resource.services.ai.azure.com/openai/v1/",
      "max_completion_tokens",
      "max_tokens",
    ],
    ["https://api.example.com/v1", "max_tokens", "max_completion_tokens"],
    // A lookalike host is not OpenAI.
    [
      "https://api.openai.com.example.com/v1",
      "max_tokens",
      "max_completion_tokens",
    ],
    [
      "https://my-openai.azure.com.example.com/v1",
      "max_tokens",
      "max_completion_tokens",
    ],
    ["https://notopenai.azure.com/v1", "max_tokens", "max_completion_tokens"],
    ["https://api.groq.com/openai/v1", "max_tokens", "max_completion_tokens"],
  ]) {
    const provider = { ...custom(), baseUrl, maxTokens: 4096 };
    await run(provider);
    assert.equal(body[sent], 4096, baseUrl);
    assert.ok(!(unused in body), baseUrl);
    await checkProvider({ ...provider, maxTokens: undefined }, signal);
    assert.equal(body[sent], 16, baseUrl);
    assert.ok(!(unused in body), baseUrl);
  }
  const openai = { ...custom(), baseUrl: "https://api.openai.com/v1" };
  await run(openai);
  assert.ok(!("max_completion_tokens" in body), "unset is not sent");
  // The limit is still named when a reply reaches it.
  reply = () =>
    Response.json({
      choices: [{ message: { content: "Do" }, finish_reason: "length" }],
    });
  await assert.rejects(run({ ...openai, maxTokens: 16 }), /max tokens limit/);
});

test("a refused canvas request shows the provider's reason without the key or image data", async (t) => {
  let reply;
  t.mock.method(globalThis, "fetch", async () => reply());
  const failure = (message, status = 400) => {
    reply = () => Response.json({ error: { message } }, { status });
    return runCanvasAgent(start(), {
      provider: { ...custom(), maxTokens: 100_000 },
      tools: false,
      signal: new AbortController().signal,
    }).then(
      () => assert.fail("the request should be refused"),
      (error) => error.message,
    );
  };
  assert.match(
    await failure("max_tokens must be at most 32768."),
    /^Provider request failed \(400\): max_tokens must be at most 32768\. Check the model's availability, .*max tokens/,
  );
  const echoed = await failure(
    `Bad key custom-key for data:image/png;base64,${"A".repeat(300)} here`,
  );
  assert.match(echoed, /Bad key \[redacted\] for \[data\] here\. Check/);
  // A key that would straddle the length limit is removed whole.
  const long = await failure(`${"x".repeat(195)} custom-key`);
  assert.ok(!long.includes("cust"), long);
  // A refused key gets no reason; a page or an unreadable body gets the status.
  assert.match(
    await failure("Denied for org-1", 403),
    /failed \(403\)\. Check/,
  );
  reply = () => new Response("<html>Bad gateway</html>", { status: 502 });
  const options = {
    provider: custom(),
    tools: false,
    signal: new AbortController().signal,
  };
  await assert.rejects(
    runCanvasAgent(start(), options),
    /failed \(502\)\. Check/,
  );
  reply = () => ({
    ok: false,
    status: 500,
    text: async () => {
      throw new TypeError("terminated");
    },
  });
  await assert.rejects(
    runCanvasAgent(start(), options),
    /failed \(500\)\. Check/,
  );
});

test("the provider's reason is found when it is nested, listed, or sent with a 200", async (t) => {
  let reply;
  t.mock.method(globalThis, "fetch", async () => reply());
  const signal = new AbortController().signal;
  const reasons = async (body, status) => {
    reply = () => Response.json(body, { status });
    const chat = await runCanvasAgent(start(), {
      provider: custom(),
      tools: false,
      signal,
    }).then(
      () => assert.fail("the request should be refused"),
      (error) => error.message,
    );
    // The connection test shows it too, but never quotes the body of a 200.
    if (status === 200) return [chat];
    return [chat, (await checkProvider(custom(), signal)).detail];
  };
  const relayed = (raw, code = 400) => ({
    error: {
      message: "Provider returned error",
      code,
      metadata: { provider_name: "Host", raw },
    },
  });
  for (const [body, status, reason] of [
    // OpenRouter relays the host's own body as JSON text, plain text, or JSON.
    [
      relayed('{"error":{"message":"temperature is above 1"}}'),
      400,
      /: temperature is above 1\. Check/,
    ],
    [relayed("model is overloaded"), 429, /: model is overloaded\. Check/],
    [relayed({ message: "too long" }), 400, /: too long\. Check/],
    // With nothing usable beside it, the general message is still shown.
    [relayed("<html>502</html>"), 502, /: Provider returned error\. Check/],
    [relayed(undefined), 502, /: Provider returned error\. Check/],
    // Validation errors list the refused fields, without the values sent.
    [
      {
        detail: [
          { loc: ["body", "temperature"], msg: "Too high", input: "secret" },
          { loc: ["body", "messages", 0, "content"], msg: "Required" },
        ],
      },
      422,
      /: temperature: Too high; messages\.0\.content: Required\. Check/,
    ],
    // A provider can also fail after it has answered 200.
    [
      { error: { message: "Ran out of memory", code: 502 } },
      200,
      /: Ran out of memory\. Check/,
    ],
    [relayed("custom-key was sent"), 200, /: \[redacted\] was sent\. Check/],
  ])
    for (const shown of await reasons(body, status))
      assert.match(shown, reason);
  // A key refused in the body of a 200 is no more quoted than a 401.
  for (const shown of await reasons(
    { error: { message: "Denied for org-1", code: 401 } },
    200,
  ))
    assert.doesNotMatch(shown, /org-1/);
});

test("a shortened reason never keeps half an emoji, which could not be saved", async (t) => {
  let message;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: { message } }, { status: 400 }),
  );
  const refused = () =>
    runCanvasAgent(start(), {
      provider: custom(),
      tools: false,
      signal: new AbortController().signal,
    }).then(
      () => assert.fail("the request should be refused"),
      (error) => error.message,
    );
  // The cut at 200 falls inside, just after, and just before the emoji.
  for (const [before, kept] of [
    [199, false],
    [198, true],
    [200, false],
  ]) {
    message = `${"x".repeat(before)}😀 and more`;
    const shown = await refused();
    assert.ok(shown.isWellFormed(), `${before} characters before`);
    assert.equal(shown.includes("😀"), kept, `${before} characters before`);
  }
  // A provider can send half an emoji itself.
  message = "Bad input \ud83d here";
  assert.ok((await refused()).isWellFormed());
});

test("a long provider error is cleaned up without freezing the app", async (t) => {
  // Reading on from every "data:" to the end took minutes for this one.
  const message = `${"data:".repeat(400_000)} end`;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: { message } }, { status: 400 }),
  );
  const started = performance.now();
  await assert.rejects(
    runCanvasAgent(start(), {
      provider: custom(),
      tools: false,
      signal: new AbortController().signal,
    }),
    /failed \(400\): data:data:/,
  );
  assert.ok(performance.now() - started < 5_000);
});

test("a cut-off reply only blames max tokens when that limit was reached", async (t) => {
  let usage;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      choices: [{ message: { content: "Do" }, finish_reason: "length" }],
      usage,
    }),
  );
  const run = (maxTokens = 4096) =>
    runCanvasAgent(start(), {
      provider: { ...custom(), maxTokens },
      tools: false,
      signal: new AbortController().signal,
    });
  const raise = /reached the max tokens limit\. Raise it/;
  const own = /well before your max tokens.*own limit.*nothing was applied/;
  // Unknown or null usage: the user's limit is the likely cause.
  for (usage of [undefined, null, {}, { completion_tokens: "lots" }])
    await assert.rejects(run(), raise);
  for (const spent of [4096, 4095, 3900]) {
    usage = { completion_tokens: spent };
    await assert.rejects(run(), raise, `${spent}`);
  }
  // Reasoning can be missing from the reply's count but not from the total.
  usage = { prompt_tokens: 100, completion_tokens: 5, total_tokens: 4196 };
  await assert.rejects(run(), raise);
  usage = { prompt_tokens: 100, completion_tokens: 4096, total_tokens: 4196 };
  await assert.rejects(run(1_000_000), own);
  usage = { completion_tokens: 2048 };
  await assert.rejects(run(), own);
});

test("custom instructions are saved for every provider and never cut", (t) => {
  const storage = new Map();
  let full = false;
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => {
        if (full) throw new Error("quota");
        storage.set(key, value);
      },
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  assert.equal(getCustomInstructions(), "");
  assert.equal(saveCustomInstructions("  Be brief.\n- Use lists\n"), "saved");
  assert.equal(
    storage.get("agentica.customInstructions"),
    "Be brief.\n- Use lists",
  );
  for (const profile of ["groq", "custom", "openrouter"]) {
    saveProviderProfile(profile);
    assert.equal(getCustomInstructions(), "Be brief.\n- Use lists");
  }

  // Over the limit is refused whole, and the saved text stays in use.
  const longest = "a".repeat(MAX_CUSTOM_INSTRUCTIONS);
  assert.equal(saveCustomInstructions(`${longest}a`), "too-long");
  assert.equal(getCustomInstructions(), "Be brief.\n- Use lists");
  assert.equal(saveCustomInstructions(` ${longest} `), "saved");
  assert.equal(saveCustomInstructions(`${longest}a`, "Before."), "too-long");
  assert.equal(getCustomInstructions(), "Before.", "a refused edit is undone");
  assert.equal(saveCustomInstructions(longest), "saved");
  assert.equal(getCustomInstructions(), longest);
  full = true;
  assert.equal(saveCustomInstructions("Other"), "unavailable");
  assert.equal(getCustomInstructions(), longest);
  full = false;

  assert.equal(saveCustomInstructions(" \n\t "), "saved");
  assert.equal(getCustomInstructions(), "");
  // Stored text this version can't use counts as none.
  storage.set("agentica.customInstructions", `${longest}a`);
  assert.equal(getCustomInstructions(), "");
});
