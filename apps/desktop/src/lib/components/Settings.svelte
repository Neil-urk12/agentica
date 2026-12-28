<script module lang="ts">
  export type SettingsSection = "ai" | "tools" | "appearance" | "advanced";
</script>

<script lang="ts">
  import { onMount, tick } from "svelte";
  import { desktopMode } from "../runtime";
  import type { CanvasGrid } from "../canvas-grid";
  import { THEME_CHOICES, type ThemeChoice } from "../theme";
  import type { Layout } from "../layout";
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";
  import ToolsSettings from "./ToolsSettings.svelte";
  import CodingAgents from "./CodingAgents.svelte";
  import { CustomInstructionsField } from "../custom-instructions.svelte";
  import type { SessionManager } from "../sessions";
  import {
    GENERATION_LIMITS,
    PROVIDER_PRESETS,
    getProviderConfig,
    getProviderProfile,
    getCustomProvider,
    saveGenerationSetting,
    saveImageInput,
    savePresetSetting,
    saveProviderProfile,
    type GenerationSettings,
    type ProviderProfile,
  } from "../provider";
  import {
    DEFAULT_MODEL,
    checkProvider,
    listProviderModels,
    getOpenRouterApiKey,
    setOpenRouterApiKey,
    getOpenRouterModel,
    setOpenRouterModel,
    type ModelList,
    type ProviderCheck,
  } from "../openrouter";

  interface Props {
    connectionKey: string;
    connected: boolean;
    /** The open workspace, if any; tool servers are saved with it. */
    workspaceId?: string;
    /** Agent detection; custom agent changes refresh it. */
    sessions: SessionManager;
    themeChoice: ThemeChoice;
    canvasGrid: CanvasGrid;
    onCanvasGridChange: (grid: CanvasGrid) => boolean;
    /** Section to open at; without one, narrow windows start at the category list. */
    section?: SettingsSection;
    /** Applies the theme now; false when it couldn't be saved for next launch. */
    onThemeChange: (choice: ThemeChoice) => boolean;
    layout: Layout;
    /** Applies the layout now; false when it couldn't be saved for next launch. */
    onLayoutChange: (layout: Layout) => boolean;
    onClose: () => void;
  }

  let {
    themeChoice,
    canvasGrid,
    onCanvasGridChange,
    section,
    onThemeChange,
    layout,
    onLayoutChange,
    onClose,
    connectionKey,
    connected,
    workspaceId,
    sessions,
  }: Props = $props();

  const sections: { id: SettingsSection; label: string; icon: string }[] = [
    { id: "ai", label: "AI assistant", icon: "smart_toy" },
    { id: "tools", label: "Tools", icon: "extension" },
    { id: "appearance", label: "Appearance", icon: "palette" },
    { id: "advanced", label: "Advanced", icon: "tune" },
  ];
  // svelte-ignore state_referenced_locally
  let selected = $state<SettingsSection>(section ?? "ai");
  // svelte-ignore state_referenced_locally
  let listOpen = $state(!section);

  let checkAbort: AbortController | undefined;
  let modelsAbort: AbortController | undefined;
  onMount(() => () => {
    checkAbort?.abort();
    modelsAbort?.abort();
  });

  let themeNote = $state("");
  function chooseTheme(next: ThemeChoice) {
    themeNote = onThemeChange(next)
      ? "Saved. Remembered on this device."
      : "Applied to this window only. It couldn't be saved for future launches.";
  }

  let gridNote = $state("");
  const grids: { id: CanvasGrid; label: string }[] = [
    { id: "dots", label: "Dots" },
    { id: "lines", label: "Grid lines" },
    { id: "blank", label: "Blank" },
  ];
  function chooseGrid(next: CanvasGrid) {
    gridNote = onCanvasGridChange(next)
      ? "Saved. Remembered on this device."
      : "Applied to this window only. It couldn't be saved for future launches.";
  }

  let layoutNote = $state("");
  const layouts: { id: Layout; label: string; hint: string }[] = [
    {
      id: "classic",
      label: "Classic",
      hint: "Floating Nodes and Inspector buttons on the canvas; Settings in the top bar.",
    },
    {
      id: "activity-bar",
      label: "Activity bar",
      hint: "A slim left rail with the canvas actions at the top and Settings at the bottom.",
    },
  ];
  function chooseLayout(next: Layout) {
    layoutNote = onLayoutChange(next)
      ? "Saved. Remembered on this device."
      : "Applied to this window only. It couldn't be saved for future launches.";
  }

  const initialProvider = getProviderConfig();
  let apiKey = $state(initialProvider.apiKey);
  let profile = $state<ProviderProfile>(getProviderProfile());
  const providerKind = $derived(
    profile === "openrouter" ? "openrouter" : "custom",
  );
  /** The named hosted provider, or null for OpenRouter and your own server. */
  const preset = $derived(
    PROVIDER_PRESETS.find((entry) => entry.id === profile) ?? null,
  );
  let custom = $state(getCustomProvider());
  let model = $state(initialProvider.model);
  // What setOpenRouterModel saves: a blank field means the free model.
  const openRouterModel = $derived(model.trim() || DEFAULT_MODEL);
  let showKey = $state(false);
  let savedMessage = $state("");
  let saveTimeout: ReturnType<typeof setTimeout> | undefined;
  let check = $state<ProviderCheck | "checking" | "cancelled" | null>(null);
  let modelInput = $state<HTMLInputElement>();
  /** The server's model list, loaded on request for this address and key. */
  let modelList = $state<ModelList | "loading" | null>(null);
  const listedModels = $derived(
    modelList !== null && modelList !== "loading" && modelList.result === "ok"
      ? modelList.models
      : [],
  );
  const loadLabel = $derived(
    listedModels.length ? "Reload models" : "Load models",
  );
  const pickedModel = $derived(
    listedModels.includes(model.trim()) ? model.trim() : "",
  );
  const modelListStatus = $derived.by((): { ok: boolean; text: string } => {
    if (modelList === null) return { ok: true, text: "" };
    if (modelList === "loading")
      return { ok: true, text: "Loading models from the server…" };
    if (modelList.result === "ok") {
      const count = modelList.models.length;
      const found = count === 1 ? "1 model" : `${count} models`;
      return {
        ok: true,
        text: `Found ${found}. Pick one below, or keep typing an ID.`,
      };
    }
    if (modelList.result === "key") {
      const text =
        "The server didn't accept the key. Check it in AI assistant, then load again.";
      return { ok: false, text };
    }
    if (modelList.result === "unreachable") {
      const what = desktopMode
        ? "your connection"
        : "that it allows requests from this app (CORS)";
      return {
        ok: false,
        text: `Couldn't reach the server. Check the server address and ${what}, or type the model ID instead.`,
      };
    }
    return { ok: false, text: modelList.detail };
  });

  const customHost = $derived.by(() => {
    try {
      return new URL(custom.baseUrl.trim()).host;
    } catch {
      return "";
    }
  });

  /** What the last connection test found, or null when none has run. */
  const checkStatus = $derived.by((): { ok: boolean; text: string } | null => {
    if (check === null) return null;
    if (check === "checking")
      return { ok: true, text: "Testing the connection…" };
    if (check === "cancelled")
      return { ok: false, text: "Test cancelled. Nothing was changed." };
    if (check.result === "ok")
      return { ok: true, text: "Working: the AI assistant answered." };
    if (check.result === "key")
      return {
        ok: false,
        text:
          providerKind === "custom"
            ? "Your server didn't accept that key. Check it and paste it again."
            : "That key isn't working. Copy it again from OpenRouter and paste it below.",
      };
    if (check.result === "unreachable") {
      if (providerKind === "openrouter")
        return {
          ok: false,
          text: "Couldn't reach the AI service. Check your internet connection.",
        };
      return {
        ok: false,
        text: desktopMode
          ? "Couldn't reach your AI server. Check your connection and the server address in Advanced."
          : "Couldn't reach your AI server. Check that it's running and allows requests from this app (CORS).",
      };
    }
    return { ok: false, text: check.detail };
  });

  /** The last test's HTTP status and round-trip time: "HTTP 200 · 412 ms". */
  const checkMeta = $derived.by(() => {
    if (check === null || check === "checking" || check === "cancelled")
      return "";
    const parts: string[] = [];
    if (check.status !== undefined) parts.push(`HTTP ${check.status}`);
    if (check.ms !== undefined) parts.push(`${check.ms} ms`);
    return parts.join(" · ");
  });

  /** The line under Advanced → Test connection. */
  const testNote = $derived.by((): { warn: boolean; text: string } => {
    if (checkStatus) return { warn: !checkStatus.ok, text: checkStatus.text };
    if (providerKind === "openrouter" && !apiKey.trim())
      return {
        warn: true,
        text: "Add your OpenRouter key in AI assistant first.",
      };
    return { warn: false, text: "" };
  });

  const canCheck = $derived(
    check !== "checking" && (providerKind !== "openrouter" || !!apiKey.trim()),
  );

  const status = $derived.by((): { ok: boolean; text: string } => {
    if (checkStatus) return checkStatus;
    if (preset)
      return custom.apiKey.trim() && custom.model.trim()
        ? { ok: true, text: `Using ${preset.name} with ${custom.model}.` }
        : {
            ok: false,
            text: `Using ${preset.name}. Add its key below and a model in Advanced.`,
          };
    if (providerKind === "custom")
      return customHost
        ? { ok: true, text: `Using your own AI server (${customHost}).` }
        : {
            ok: false,
            text: "Using your own AI server. Add its address in Advanced.",
          };
    if (!apiKey.trim())
      return {
        ok: false,
        text: "Needs a key. Paste your OpenRouter key below to start.",
      };
    return {
      ok: true,
      text: `Ready to use with ${openRouterModel === DEFAULT_MODEL ? "free models" : openRouterModel}.`,
    };
  });

  function openSection(id: SettingsSection) {
    selected = id;
    listOpen = false;
  }

  /** For settings the connection test uses: its last result no longer applies. */
  function flashSaved() {
    checkAbort?.abort();
    check = null;
    showSaved();
  }

  function showSaved() {
    savedMessage = "Saved";
    if (saveTimeout) clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
      savedMessage = "";
    }, 2000);
  }

  async function runCheck() {
    checkAbort?.abort();
    const controller = new AbortController();
    checkAbort = controller;
    check = "checking";
    try {
      check = await checkProvider(getProviderConfig(), controller.signal);
    } catch {
      if (!controller.signal.aborted) check = { result: "unreachable" };
    }
  }

  async function loadModels() {
    modelsAbort?.abort();
    const controller = new AbortController();
    modelsAbort = controller;
    modelList = "loading";
    try {
      modelList = await listProviderModels(
        getCustomProvider(),
        controller.signal,
      );
    } catch {
      if (!controller.signal.aborted) modelList = { result: "unreachable" };
    }
  }

  /** A list belongs to one address and key; clear it when either changes. */
  function clearModelList() {
    modelsAbort?.abort();
    modelsAbort = undefined;
    modelList = null;
  }

  /** Stops a test that hangs; the settings are left as they are. */
  function cancelCheck() {
    if (check !== "checking") return;
    checkAbort?.abort();
    checkAbort = undefined;
    check = "cancelled";
  }

  function onKeyInput(value: string) {
    apiKey = value;
    if (providerKind === "custom") {
      savePresetSetting("apiKey", value);
      custom.apiKey = value;
      clearModelList();
    } else setOpenRouterApiKey(value);
    flashSaved();
  }

  function onModelChange(value: string) {
    model = value;
    if (providerKind === "custom") {
      savePresetSetting("model", value);
      custom = getCustomProvider();
    } else setOpenRouterModel(value);
    flashSaved();
  }

  /** What the reply fields start with; updating it while typing would rewrite them. */
  let generation = $state<GenerationSettings>(initialProvider);
  /** What requests use now, named when a typed value is refused. */
  let inUse = $state<GenerationSettings>(initialProvider);
  /** Fields whose typed value is out of range, so it wasn't saved. */
  let rejected = $state({ temperature: false, maxTokens: false });

  function onGenerationInput(
    field: keyof GenerationSettings,
    input: HTMLInputElement,
  ) {
    // A number field reports text it can't read as empty, not as a value.
    const saved =
      !input.validity.badInput && saveGenerationSetting(field, input.value);
    rejected[field] = !saved;
    if (!saved) {
      savedMessage = "";
      return;
    }
    inUse = getProviderConfig();
    flashSaved();
  }

  function notSaved(field: keyof GenerationSettings, ask: string): string {
    const current = inUse[field] ?? "the provider's default";
    return `Not saved, so ${current} is still used. ${ask}`;
  }

  const instructions = new CustomInstructionsField();

  function onInstructionsInput(value: string) {
    if (instructions.edit(value)) showSaved();
    else savedMessage = "";
  }

  let freeChoice: HTMLInputElement | undefined = $state();

  async function chooseSpecificModel() {
    // The model only changes once one is typed in Advanced.
    if (openRouterModel === DEFAULT_MODEL && freeChoice)
      freeChoice.checked = true;
    openSection("advanced");
    await tick();
    modelInput?.focus();
  }

  /** Each provider keeps its own key and model, so switching never mixes them. */
  function changeProvider(value: ProviderProfile) {
    profile = value;
    saveProviderProfile(value);
    custom = getCustomProvider();
    apiKey = value === "openrouter" ? getOpenRouterApiKey() : custom.apiKey;
    model = value === "openrouter" ? getOpenRouterModel() : custom.model;
    generation = inUse = getProviderConfig();
    rejected = { temperature: false, maxTokens: false };
    showKey = false;
    clearModelList();
    flashSaved();
  }
</script>

{#snippet actions()}
  <button
    class="btn btn--ghost"
    type="button"
    aria-label="Back, close settings"
    onclick={onClose}
  >
    <Icon name="arrow_back" size={18} />Back
  </button>
{/snippet}

<Modal
  icon="settings"
  title="Settings"
  subtitle="Personalize Agentica on this device."
  fullscreen
  {actions}
  {onClose}
>
  <div class="settings" class:settings--list={listOpen}>
    <nav class="settings__rail" aria-label="Settings categories">
      {#each sections as item (item.id)}
        <button
          class="settings__tab"
          type="button"
          aria-current={!listOpen && selected === item.id ? "page" : undefined}
          class:settings__tab--active={selected === item.id}
          onclick={() => openSection(item.id)}
        >
          <Icon name={item.icon} size={20} />
          <span>{item.label}</span>
          <span class="settings__chevron"
            ><Icon name="chevron_right" size={18} /></span
          >
        </button>
      {/each}
    </nav>

    <div class="settings__pane">
      <div class="settings__pane-head">
        <button
          class="btn btn--ghost settings__to-list"
          type="button"
          onclick={() => (listOpen = true)}
        >
          <Icon name="arrow_back" size={18} />All settings
        </button>
        {#if savedMessage}
          <span class="setting__status" role="status">
            <Icon name="check" size={14} />{savedMessage}
          </span>
        {/if}
      </div>

      <section
        class="settings__section"
        aria-labelledby="settings-ai-title"
        hidden={selected !== "ai"}
      >
        <h2 id="settings-ai-title" class="settings__title">AI assistant</h2>
        <p class="settings__intro">
          The AI assistant answers on the canvas and can suggest edits for you
          to accept. It can't run commands or open your files; only tools you
          turn on in Tools can look anything else up.
        </p>

        <div
          class="settings__status"
          class:settings__status--warn={!status.ok}
          role="status"
        >
          <Icon name={status.ok ? "check_circle" : "error_outline"} size={20} />
          <div class="settings__status-text">
            <span>{status.text}</span>
            {#if checkMeta}
              <span class="settings__status-meta">{checkMeta}</span>
            {/if}
          </div>
          {#if check === "checking"}
            <button class="btn btn--ghost" type="button" onclick={cancelCheck}>
              Cancel
            </button>
          {/if}
          <button
            class="btn btn--soft"
            type="button"
            disabled={!canCheck}
            onclick={() => void runCheck()}
          >
            Test connection
          </button>
        </div>

        <section class="setting setting--stacked">
          <span class="setting__icon"><Icon name="key" size={20} /></span>
          <div class="setting__text">
            <h3 id="openrouter-api-key-label">
              {preset
                ? `Your ${preset.name} key`
                : providerKind === "custom"
                  ? "Your server's key"
                  : "Your OpenRouter key"}
            </h3>
            <p>
              {preset
                ? `Create one in your ${preset.name} account. It is only sent to ${new URL(preset.baseUrl).host}.`
                : providerKind === "custom"
                  ? "Leave empty if your server doesn't need one."
                  : "OpenRouter connects Agentica to AI models. Free models need a free account and key."}
            </p>
            <div class="setting__body">
              <div class="setting__input-row">
                <input
                  id="openrouter-api-key"
                  aria-labelledby="openrouter-api-key-label"
                  type={showKey ? "text" : "password"}
                  value={apiKey}
                  oninput={(event) => onKeyInput(event.currentTarget.value)}
                  placeholder={providerKind === "custom"
                    ? "Key"
                    : "sk-or-v1-..."}
                  autocomplete="off"
                  spellcheck="false"
                />
                <button
                  class="icon-btn"
                  type="button"
                  title={showKey ? "Hide key" : "Show key"}
                  aria-label={showKey ? "Hide key" : "Show key"}
                  onclick={() => (showKey = !showKey)}
                >
                  <Icon
                    name={showKey ? "visibility_off" : "visibility"}
                    size={18}
                  />
                </button>
              </div>
              <p class="setting__hint">
                {#if providerKind === "openrouter"}{#if desktopMode}Don't have
                    one? Open <code>https://openrouter.ai/keys</code> in your browser
                    to get a free key.
                  {:else}Don't have one? <a
                      href="https://openrouter.ai/keys"
                      target="_blank"
                      rel="noreferrer">Get a free key</a
                    >.
                  {/if}{" "}{/if}Your key stays on this device and is only sent
                to the AI service you chose.
              </p>
            </div>
          </div>
        </section>

        {#if providerKind === "openrouter"}
          <section class="setting setting--stacked">
            <span class="setting__icon"
              ><Icon name="auto_awesome" size={20} /></span
            >
            <div class="setting__text">
              <h3 id="ai-quality-label">Quality</h3>
              <div
                class="setting__body setting__choices"
                role="radiogroup"
                aria-labelledby="ai-quality-label"
              >
                <label class="setting__choice">
                  <input
                    type="radio"
                    name="ai-quality"
                    value="free"
                    bind:this={freeChoice}
                    checked={openRouterModel === DEFAULT_MODEL}
                    onchange={() => onModelChange(DEFAULT_MODEL)}
                  />
                  <span>
                    <strong>Free</strong>
                    <span class="setting__hint"
                      >Good for trying things out. A free model is picked for
                      you.</span
                    >
                  </span>
                </label>
                <!-- Click, not change, so choosing it again still opens Advanced. -->
                <label class="setting__choice">
                  <input
                    type="radio"
                    name="ai-quality"
                    value="specific"
                    checked={openRouterModel !== DEFAULT_MODEL}
                    onclick={() => void chooseSpecificModel()}
                  />
                  <span>
                    <strong>A specific model</strong>
                    <span class="setting__hint"
                      >{openRouterModel === DEFAULT_MODEL
                        ? "Choose any OpenRouter model in Advanced."
                        : `Using ${openRouterModel}. Change it in Advanced.`}</span
                    >
                  </span>
                </label>
              </div>
            </div>
          </section>
        {:else}
          <button
            class="btn btn--soft settings__link"
            type="button"
            onclick={() => openSection("advanced")}
          >
            <Icon name="tune" size={16} />{preset
              ? "Choose the model in Advanced"
              : "Change your server in Advanced"}
          </button>
        {/if}

        <section class="setting setting--stacked">
          <span class="setting__icon"><Icon name="article" size={20} /></span>
          <div class="setting__text">
            <h3 id="custom-instructions-label">Custom instructions</h3>
            <p>
              Tell the AI assistant how to answer: a role, tone, language, or
              format.
            </p>
            <div class="setting__body">
              <textarea
                id="custom-instructions"
                aria-labelledby="custom-instructions-label"
                aria-describedby="custom-instructions-hint"
                aria-invalid={instructions.result !== "saved"}
                rows="5"
                value={instructions.text}
                placeholder="I design games. Keep answers short and use bullet points."
                onfocus={() => instructions.startEdit()}
                oninput={(event) =>
                  onInstructionsInput(event.currentTarget.value)}></textarea>
              <p
                class="setting__hint"
                class:setting__hint--warn={instructions.result === "too-long"}
              >
                {instructions.count}
              </p>
              <p
                id="custom-instructions-hint"
                class="setting__hint"
                class:setting__hint--warn={instructions.result !== "saved"}
                role="status"
              >
                {instructions.hint}
              </p>
            </div>
          </div>
        </section>
      </section>

      <section
        class="settings__section"
        aria-labelledby="settings-tools-title"
        hidden={selected !== "tools"}
      >
        <h2 id="settings-tools-title" class="settings__title">Tools</h2>
        <p class="settings__intro">
          Tools are what the AI assistant can use besides reading the canvas and
          proposing edits. Tools you add stay off until you turn them on, and
          only tools that say they just read can be turned on.
        </p>
        {#if selected === "tools"}
          <ToolsSettings {connectionKey} {connected} {workspaceId} />
        {/if}
      </section>

      <section
        class="settings__section"
        aria-labelledby="settings-appearance-title"
        hidden={selected !== "appearance"}
      >
        <h2 id="settings-appearance-title" class="settings__title">
          Appearance
        </h2>
        <section class="setting setting--stacked">
          <span class="setting__icon"><Icon name="dark_mode" size={20} /></span>
          <div class="setting__text">
            <h3 id="theme-label">Theme</h3>
            <p>Light, dark, or the same as your computer.</p>
            <div
              class="setting__body setting__choices"
              role="radiogroup"
              aria-labelledby="theme-label"
            >
              {#each THEME_CHOICES as option (option.id)}
                <label class="setting__choice">
                  <input
                    type="radio"
                    name="theme"
                    value={option.id}
                    checked={themeChoice === option.id}
                    onchange={() => chooseTheme(option.id)}
                  />
                  <span>
                    <strong>{option.label}</strong>
                    <span class="setting__hint">{option.hint}</span>
                  </span>
                </label>
              {/each}
            </div>
            <p id="theme-note" class="setting__hint" role="status">
              {themeNote}
            </p>
          </div>
        </section>
        <section class="setting setting--stacked">
          <span class="setting__icon"><Icon name="grid_view" size={20} /></span>
          <div class="setting__text">
            <h3 id="grid-label">Canvas Background</h3>
            <p>Choose a guide for lining up nodes or leave the canvas blank.</p>
            <div
              class="setting__body setting__choices"
              role="radiogroup"
              aria-labelledby="grid-label"
            >
              {#each grids as option (option.id)}
                <label class="setting__choice">
                  <input
                    type="radio"
                    name="canvas-grid"
                    value={option.id}
                    checked={canvasGrid === option.id}
                    onchange={() => chooseGrid(option.id)}
                  />
                  <span><strong>{option.label}</strong></span>
                </label>
              {/each}
            </div>
            <p class="setting__hint" role="status">{gridNote}</p>
          </div>
        </section>
        <section class="setting setting--stacked">
          <span class="setting__icon"><Icon name="dashboard" size={20} /></span>
          <div class="setting__text">
            <h3 id="layout-label">Layout</h3>
            <p>Where the canvas controls sit. Remembered on this device.</p>
            <div
              class="setting__body setting__choices"
              role="radiogroup"
              aria-labelledby="layout-label"
            >
              {#each layouts as option (option.id)}
                <label class="setting__choice">
                  <input
                    type="radio"
                    name="layout"
                    value={option.id}
                    checked={layout === option.id}
                    onchange={() => chooseLayout(option.id)}
                  />
                  <span>
                    <strong>{option.label}</strong>
                    <span class="setting__hint">{option.hint}</span>
                  </span>
                </label>
              {/each}
            </div>
            <p id="layout-note" class="setting__hint" role="status">
              {layoutNote}
            </p>
          </div>
        </section>
      </section>

      <section
        class="settings__section"
        aria-labelledby="settings-advanced-title"
        hidden={selected !== "advanced"}
      >
        <h2 id="settings-advanced-title" class="settings__title">Advanced</h2>
        <p class="settings__intro">
          For people running their own AI server or choosing an exact model.
          Most people don't need to change anything here.
        </p>

        <section class="setting setting--stacked">
          <span class="setting__icon"><Icon name="dns" size={20} /></span>
          <div class="setting__text">
            <h3 id="provider-label">Where the AI runs</h3>
            <div class="setting__body">
              <select
                id="ai-provider"
                aria-labelledby="provider-label"
                value={profile}
                onchange={(event) =>
                  changeProvider(event.currentTarget.value as ProviderProfile)}
              >
                <option value="openrouter">OpenRouter (recommended)</option>
                {#each PROVIDER_PRESETS as entry (entry.id)}
                  <option value={entry.id}>{entry.name}</option>
                {/each}
                <option value="custom"
                  >My own AI server (OpenAI-compatible)</option
                >
              </select>
              <p class="setting__hint">
                {#if preset}Uses <code>{preset.baseUrl}</code>. Each provider
                  keeps its own key and model on this device.
                {:else}Choose a hosted provider, or your own server to use a
                  model on this computer.{/if}
              </p>
            </div>
          </div>
        </section>

        {#if profile === "custom"}
          <section class="setting setting--stacked">
            <span class="setting__icon"><Icon name="link" size={20} /></span>
            <div class="setting__text">
              <h3 id="provider-base-url-label">Server address</h3>
              <div class="setting__body">
                <input
                  id="provider-base-url"
                  aria-labelledby="provider-base-url-label"
                  type="url"
                  value={custom.baseUrl}
                  placeholder="https://api.example.com/v1"
                  oninput={(event) => {
                    savePresetSetting("baseUrl", event.currentTarget.value);
                    // A new address must not inherit another one's image declaration.
                    custom = {
                      ...getCustomProvider(),
                      baseUrl: event.currentTarget.value,
                    };
                    clearModelList();
                    flashSaved();
                  }}
                  autocomplete="off"
                  spellcheck="false"
                />
                <p class="setting__hint">
                  The API address, usually ending in /v1. It must use HTTPS, or
                  HTTP on this computer (localhost).
                  {desktopMode
                    ? ""
                    : "Your server must allow requests from this app (CORS)."}
                </p>
                <label class="setting__checkbox"
                  ><input
                    id="provider-tools"
                    type="checkbox"
                    checked={custom.tools}
                    onchange={(event) => {
                      custom.tools = event.currentTarget.checked;
                      savePresetSetting("tools", String(custom.tools));
                      flashSaved();
                    }}
                  /> Let the AI suggest canvas edits (the model must support tool
                  calling)</label
                >
              </div>
            </div>
          </section>
        {/if}

        <section class="setting setting--stacked">
          <span class="setting__icon"><Icon name="smart_toy" size={20} /></span>
          <div class="setting__text">
            <h3 id="openrouter-model-label">Exact model ID</h3>
            <div class="setting__body">
              <div class="setting__input-row">
                <input
                  id="openrouter-model"
                  aria-labelledby="openrouter-model-label"
                  bind:this={modelInput}
                  type="text"
                  value={model}
                  placeholder={preset
                    ? preset.exampleModel
                    : providerKind === "custom"
                      ? "Model ID"
                      : DEFAULT_MODEL}
                  oninput={(event) => onModelChange(event.currentTarget.value)}
                  autocomplete="off"
                  spellcheck="false"
                />
                {#if providerKind === "custom"}
                  <button
                    id="provider-load-models"
                    class="btn btn--soft"
                    type="button"
                    disabled={modelList === "loading" || !custom.baseUrl.trim()}
                    onclick={() => void loadModels()}
                  >
                    <Icon name="refresh" size={16} />{loadLabel}
                  </button>
                {/if}
              </div>
              {#if providerKind === "custom" && listedModels.length}
                <select
                  id="provider-model-list"
                  aria-label="Models on this server"
                  value={pickedModel}
                  onchange={(event) => {
                    if (event.currentTarget.value)
                      onModelChange(event.currentTarget.value);
                  }}
                >
                  <option value="" disabled>Choose a model…</option>
                  {#each listedModels as id (id)}
                    <option value={id}>{id}</option>
                  {/each}
                </select>
              {/if}
              {#if providerKind === "custom"}
                <p
                  id="provider-models-status"
                  class="setting__hint"
                  class:setting__hint--warn={!modelListStatus.ok}
                  role="status"
                >
                  {modelListStatus.text}
                </p>
              {/if}
              <p class="setting__hint">
                {#if preset}A model ID from {preset.name}'s catalog, for example
                  <code>{preset.exampleModel}</code>. {desktopMode
                    ? `See ${preset.docsUrl}.`
                    : ""}
                {:else if providerKind === "custom"}The model name your server
                  expects.
                {:else}Use <code>{DEFAULT_MODEL}</code> for free models, or any model
                  ID listed on OpenRouter.{/if}
              </p>
              {#if preset}
                <label class="setting__checkbox"
                  ><input
                    id="provider-tools"
                    type="checkbox"
                    checked={custom.tools}
                    onchange={(event) => {
                      custom.tools = event.currentTarget.checked;
                      savePresetSetting("tools", String(custom.tools));
                      flashSaved();
                    }}
                  /> Let the AI suggest canvas edits (the model must support tool
                  calling)</label
                >
              {/if}
              {#if providerKind === "custom"}
                <label class="setting__checkbox"
                  ><input
                    id="provider-images"
                    type="checkbox"
                    checked={custom.images}
                    onchange={(event) => {
                      saveImageInput(event.currentTarget.checked, custom);
                      custom = getCustomProvider();
                      flashSaved();
                    }}
                  /> Model accepts images (send selected PNG, JPEG, and WebP files
                  with prompts; applies to this address and model only)</label
                >
              {/if}
            </div>
          </div>
        </section>

        <!-- Each provider has its own values, so its fields start fresh. -->
        {#key profile}
          <section class="setting setting--stacked">
            <span class="setting__icon"
              ><Icon name="thermostat" size={20} /></span
            >
            <div class="setting__text">
              <h3 id="provider-temperature-label">Temperature</h3>
              <div class="setting__body">
                <input
                  id="provider-temperature"
                  aria-labelledby="provider-temperature-label"
                  aria-describedby="provider-temperature-hint"
                  aria-invalid={rejected.temperature}
                  type="number"
                  min={GENERATION_LIMITS.temperature.min}
                  max={GENERATION_LIMITS.temperature.max}
                  step="0.1"
                  value={generation.temperature}
                  placeholder="Provider default"
                  oninput={(event) =>
                    onGenerationInput("temperature", event.currentTarget)}
                  autocomplete="off"
                />
                <p
                  id="provider-temperature-hint"
                  class="setting__hint"
                  class:setting__hint--warn={rejected.temperature}
                  role="status"
                >
                  {rejected.temperature
                    ? notSaved("temperature", "Enter a number from 0 to 2.")
                    : "0 to 2. Lower is steadier for canvas edits, higher is more varied for ideas. Leave empty for the provider's default."}
                </p>
              </div>
            </div>
          </section>

          <section class="setting setting--stacked">
            <span class="setting__icon"
              ><Icon name="short_text" size={20} /></span
            >
            <div class="setting__text">
              <h3 id="provider-max-tokens-label">Max tokens</h3>
              <div class="setting__body">
                <input
                  id="provider-max-tokens"
                  aria-labelledby="provider-max-tokens-label"
                  aria-describedby="provider-max-tokens-hint"
                  aria-invalid={rejected.maxTokens}
                  type="number"
                  min={GENERATION_LIMITS.maxTokens.min}
                  max={GENERATION_LIMITS.maxTokens.max}
                  step="1"
                  value={generation.maxTokens}
                  placeholder="Provider default"
                  oninput={(event) =>
                    onGenerationInput("maxTokens", event.currentTarget)}
                  autocomplete="off"
                />
                <p
                  id="provider-max-tokens-hint"
                  class="setting__hint"
                  class:setting__hint--warn={rejected.maxTokens}
                  role="status"
                >
                  {rejected.maxTokens
                    ? notSaved(
                        "maxTokens",
                        "Enter a whole number from 16 to 1,000,000.",
                      )
                    : "The longest a reply can be. A low limit can cut off canvas edits. Leave empty for the provider's default."}
                </p>
              </div>
            </div>
          </section>
        {/key}

        <section class="setting setting--stacked">
          <span class="setting__icon"
            ><Icon name="network_check" size={20} /></span
          >
          <div class="setting__text">
            <h3 id="provider-test-label">Test connection</h3>
            <p>
              Sends one short message with these settings and shows how long the
              answer took.
            </p>
            <div class="setting__body">
              <div class="settings__test-actions">
                <button
                  id="provider-test"
                  class="btn btn--soft"
                  type="button"
                  aria-describedby="provider-test-status"
                  disabled={!canCheck}
                  onclick={() => void runCheck()}
                >
                  <Icon name="network_check" size={16} />Test connection
                </button>
                {#if check === "checking"}
                  <button
                    class="btn btn--ghost"
                    type="button"
                    onclick={cancelCheck}
                  >
                    Cancel
                  </button>
                {/if}
              </div>
              <p
                id="provider-test-status"
                class="setting__hint"
                class:settings__test-status--warn={testNote.warn}
                role="status"
              >
                {testNote.text}
              </p>
              {#if checkMeta}
                <p class="setting__hint settings__status-meta">{checkMeta}</p>
              {/if}
            </div>
          </div>
        </section>

        <CodingAgents {connectionKey} {connected} {sessions} />
      </section>
    </div>
  </div>
</Modal>

<style>
  .settings {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 15rem minmax(0, 1fr);
  }

  .settings__rail {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 1.25rem 0.9rem;
    border-right: 1px solid var(--line);
    overflow-y: auto;
  }

  .settings__tab {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    width: 100%;
    padding: 0.7rem 0.85rem;
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    color: var(--ink-soft);
    font: inherit;
    font-size: 0.92rem;
    text-align: left;
    cursor: pointer;
  }

  .settings__tab:hover {
    background: var(--surface-soft);
  }

  .settings__tab--active {
    color: var(--accent-strong);
    background: var(--accent-soft);
    font-weight: 600;
  }

  .settings__chevron {
    display: none;
    margin-left: auto;
    color: var(--muted);
  }

  .settings__pane {
    overflow-y: auto;
    padding: 1.25rem 1.75rem 2rem;
  }

  .settings__pane-head {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    min-height: 2rem;
    max-width: 44rem;
    margin-bottom: 0.5rem;
  }

  .settings__to-list {
    display: none;
    margin-right: auto;
  }

  .settings__section {
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    max-width: 44rem;
  }

  .settings__section[hidden] {
    display: none;
  }

  .settings__title {
    margin: 0;
    font-size: 1.2rem;
    font-weight: 600;
  }

  .settings__intro {
    margin: -0.4rem 0 0;
    font-size: 0.85rem;
    line-height: 1.5;
    color: var(--muted);
  }

  .settings__status {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.8rem 1rem;
    border-radius: var(--radius);
    border: 1px solid var(--line);
    background: var(--accent-soft);
    color: var(--ink);
    font-size: 0.88rem;
  }

  .settings__status > span:not(.material-icons) {
    flex: 1;
  }

  .settings__status--warn {
    background: var(--surface-soft);
    border-color: var(--line-strong);
  }

  .settings__link {
    align-self: flex-start;
  }

  .settings__status-text {
    flex: 1;
    min-width: 0;
  }

  .settings__status-meta {
    display: block;
    color: var(--muted);
    font-size: 0.78rem;
    font-variant-numeric: tabular-nums;
  }

  .settings__test-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .settings__test-status--warn {
    color: var(--warn);
  }

  .setting__text h3 {
    margin: 0;
    font-size: 0.95rem;
    font-weight: 600;
  }

  .setting--stacked {
    align-items: flex-start;
  }

  .setting__body {
    width: 100%;
    margin-top: 0.65rem;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .setting__input-row {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }

  .setting__checkbox {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 0.8rem;
  }

  .setting__choices {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
    gap: 0.5rem;
  }

  .setting__choice {
    display: flex;
    align-items: flex-start;
    gap: 0.6rem;
    padding: 0.7rem 0.8rem;
    background: var(--surface);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition:
      border-color 0.16s ease,
      background 0.16s ease;
  }

  .setting__choice:hover,
  .setting__choice:has(input:checked) {
    border-color: var(--accent);
  }

  .setting__choice:has(input:checked) {
    background: var(--accent-soft);
  }

  .setting__choice:has(input:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  .setting__choice input {
    width: auto;
    margin: 0.2rem 0 0;
    padding: 0;
    flex: none;
    accent-color: var(--accent);
    box-shadow: none;
  }

  .setting__choice strong {
    display: block;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--ink);
  }

  .setting__choice .setting__hint {
    display: block;
    margin-top: 0.15rem;
    font-weight: 400;
    overflow-wrap: anywhere;
  }

  .setting__checkbox input {
    width: auto;
    padding: 0;
    flex: none;
    accent-color: var(--accent);
  }

  .setting__hint {
    font-size: 0.78rem;
    color: var(--muted);
    margin: 0;
    line-height: 1.4;
  }

  .setting__hint--warn {
    color: var(--warn);
  }

  .setting__hint a {
    color: var(--accent);
    text-decoration: underline;
  }

  .setting__hint code {
    user-select: text;
    font-size: 0.75rem;
    padding: 0.1rem 0.3rem;
    border-radius: 4px;
    background: var(--surface);
    border: 1px solid var(--line);
  }

  .setting__status {
    font-size: 0.75rem;
    color: var(--accent-strong);
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-weight: 500;
  }

  /* Narrow windows: category list first, then one section (list → detail). */
  @media (max-width: 680px) {
    .settings {
      grid-template-columns: minmax(0, 1fr);
    }
    .settings__rail {
      border-right: 0;
    }
    .settings__chevron,
    .settings__to-list {
      display: inline-flex;
    }
    .settings__tab--active:not(:hover) {
      color: var(--ink-soft);
      background: transparent;
      font-weight: inherit;
    }
    .settings--list .settings__pane,
    .settings:not(.settings--list) .settings__rail {
      display: none;
    }
    .settings__pane {
      padding: 0.75rem 1rem 1.5rem;
    }
  }
</style>
