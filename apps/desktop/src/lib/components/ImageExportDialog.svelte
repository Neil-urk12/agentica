<script lang="ts">
  import { invoke, isTauri } from "@tauri-apps/api/core";
  import {
    captureCanvas,
    encodePicture,
    loadingFiles,
    type ImageFormat,
  } from "../canvas-capture";
  import { downloadFile, exportFileName } from "../canvas-export";
  import type { CanvasDocument } from "../editor";
  import { bytesToBase64 } from "../file-types";
  import Modal from "./Modal.svelte";

  interface Props {
    canvas: CanvasDocument;
    surface: HTMLElement;
    edges: { id: string; source: string; target: string }[];
    selectedIds: string[];
    onClose: () => void;
    onExported: (message: string) => void;
  }
  let { canvas, surface, edges, selectedIds, onClose, onExported }: Props =
    $props();

  let only = $state<"all" | "selected">("all");
  let format = $state<ImageFormat>("png");
  let background = $state<"canvas" | "transparent">("canvas");
  let busy = $state(false);
  let waiting = $state(0);
  let error = $state("");

  const choices = $derived([
    {
      name: "Objects",
      value: only,
      options: [
        { id: "all", label: "Entire canvas", hint: "" },
        {
          id: "selected",
          label: "Selected objects",
          hint: selectedIds.length
            ? `${selectedIds.length} selected, with the connections between them.`
            : "Select objects on the canvas first.",
        },
      ],
      choose: (id: string) => (only = id as typeof only),
    },
    {
      name: "Format",
      value: format,
      options: [
        { id: "png", label: "PNG", hint: "For chats, documents, and slides." },
        {
          id: "svg",
          label: "SVG",
          hint: "Stays sharp at any size and opens in drawing apps.",
        },
      ],
      choose: (id: string) => (format = id as ImageFormat),
    },
    {
      name: "Background",
      value: background,
      options: [
        { id: "canvas", label: "Canvas color", hint: "" },
        {
          id: "transparent",
          label: "Transparent",
          hint: "Text keeps its color from the current theme.",
        },
      ],
      choose: (id: string) => (background = id as typeof background),
    },
  ]);

  /** Longest wait for file previews, in milliseconds. */
  const FILE_WAIT = 10_000;

  async function save() {
    if (busy) return;
    busy = true;
    error = "";
    try {
      const options = {
        surface,
        document: canvas,
        edges,
        only: only === "selected" ? selectedIds : undefined,
        transparent: background === "transparent",
        format,
      };
      // Files load after the canvas opens. Give their previews a moment.
      const patience = Date.now() + FILE_WAIT;
      while ((waiting = loadingFiles(options)) && Date.now() < patience)
        await new Promise((resolve) => setTimeout(resolve, 100));
      // Read in one go from here, so later changes cannot alter this image.
      const picture = captureCanvas(options);
      if (!picture) {
        error = "There is nothing to export yet. Add something to the canvas.";
        return;
      }
      const { blob, reduced } = await encodePicture(picture, format);
      const name = exportFileName(canvas.canvas.title, format);
      const missing =
        waiting === 1
          ? " 1 file was still loading, so its preview is missing. Export again to include it."
          : waiting
            ? ` ${waiting} files were still loading, so their previews are missing. Export again to include them.`
            : "";
      const note =
        (reduced
          ? ` It is very large, so the PNG was scaled to ${Math.max(1, Math.round(reduced * 100))}%. SVG keeps every detail.`
          : "") + missing;
      if (isTauri()) {
        const saved = await invoke<boolean>("export_image", {
          data: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
          format,
          suggestedName: name,
        });
        if (saved) onExported(`Image exported.${note}`);
      } else {
        downloadFile(blob, name);
        onExported(`Image download requested.${note}`);
      }
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      error = `Export failed: ${reason}. Your canvas is unchanged; try again.`;
    } finally {
      busy = false;
      waiting = 0;
    }
  }
</script>

<Modal
  title="Export image"
  icon="image"
  subtitle="Save a picture of this canvas to share."
  onClose={() => {
    if (!busy) onClose();
  }}
>
  <form
    class="image-export"
    onsubmit={(event) => {
      event.preventDefault();
      void save();
    }}
  >
    {#each choices as choice (choice.name)}
      <fieldset disabled={busy}>
        <legend>{choice.name}</legend>
        {#each choice.options as option (option.id)}
          <label>
            <input
              type="radio"
              name={`image-export-${choice.name.toLowerCase()}`}
              value={option.id}
              checked={choice.value === option.id}
              disabled={option.id === "selected" && !selectedIds.length}
              onchange={() => choice.choose(option.id)}
            />
            <span>
              {option.label}
              {#if option.hint}<small>{option.hint}</small>{/if}
            </span>
          </label>
        {/each}
      </fieldset>
    {/each}
    <p class="image-export__note">
      Notes and files are shown as they look now, including any private text in
      them. Terminals, web previews, and changes appear as empty frames.
    </p>
    {#if error}<p class="image-export__error" role="alert">{error}</p>{/if}
    <div class="confirm-actions">
      <button
        class="btn btn--ghost"
        type="button"
        disabled={busy}
        onclick={onClose}>Cancel</button
      >
      <button class="btn btn--primary" type="submit" disabled={busy}
        >{waiting
          ? "Waiting for files…"
          : busy
            ? "Exporting…"
            : "Export"}</button
      >
    </div>
  </form>
</Modal>

<style>
  .image-export {
    display: grid;
    gap: 1.1rem;
  }
  fieldset {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr));
    gap: 0.5rem;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: 0.4rem;
    font-size: var(--type-body);
    font-weight: 600;
  }
  label {
    display: flex;
    align-items: flex-start;
    gap: 0.6rem;
    padding: 0.6rem 0.75rem;
    font-size: var(--type-body);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  label:has(input:checked) {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  label:has(input:disabled) {
    color: var(--muted);
    cursor: default;
  }
  label:has(input:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  /* Undo the app's text field look, as in Settings. */
  label input {
    flex: none;
    width: auto;
    margin: 0.2rem 0 0;
    padding: 0;
    accent-color: var(--accent);
    box-shadow: none;
  }
  small {
    display: block;
    color: var(--ink-soft);
    font-size: var(--type-meta);
    font-weight: 400;
  }
  .image-export__note {
    margin: 0;
    color: var(--ink-soft);
    font-size: var(--type-meta);
    line-height: 1.5;
  }
  .image-export__error {
    margin: 0;
    color: var(--bad);
    font-size: var(--type-body);
  }
</style>
