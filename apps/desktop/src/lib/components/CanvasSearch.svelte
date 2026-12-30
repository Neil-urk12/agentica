<script lang="ts">
  import { onMount } from "svelte";
  import {
    SEARCH_TYPES,
    isSearchShortcut,
    type SearchType,
  } from "../canvas-search";
  import Icon from "./Icon.svelte";
  import Select from "./Select.svelte";

  interface Props {
    query: string;
    type: SearchType;
    /** Matching objects, and which one the view is on (1-based; 0 for none). */
    count: number;
    position: number;
    apple?: boolean;
    onStep: (direction: 1 | -1) => void;
    onClose: () => void;
  }
  let {
    query = $bindable(),
    type = $bindable(),
    count,
    position,
    apple = false,
    onStep,
    onClose,
  }: Props = $props();
  let input: HTMLInputElement;
  let types: Select;
  const searching = $derived(!!query.trim() || type !== "all");
  const result = $derived(
    !searching
      ? ""
      : !count
        ? "No matches"
        : position
          ? `${position} of ${count}`
          : `${count} ${count === 1 ? "match" : "matches"}`,
  );

  /** Focus the field with its text selected, ready to be replaced. */
  export function focus() {
    input.focus();
    input.select();
  }
  onMount(focus);

  /** The type list keeps its keys from the canvas, so it needs its own. */
  function findFromTypes(event: KeyboardEvent) {
    if (
      !isSearchShortcut(event, apple) ||
      !(event.target as HTMLElement).closest(".select")
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    types.close(false);
    focus();
  }
</script>

<!-- Escape is handled by the canvas, so it also closes search from an object. -->
<div
  class="canvas-search"
  role="search"
  aria-label="Search canvas"
  onkeydowncapture={findFromTypes}
>
  <div class="canvas-search__field">
    <Icon name="search" size={18} />
    <input
      bind:this={input}
      bind:value={query}
      type="text"
      placeholder="Search canvas"
      aria-label="Search canvas"
      autocomplete="off"
      spellcheck="false"
      onkeydown={(event) => {
        // Enter also confirms a word in an input method; that is not a step.
        if (event.key !== "Enter" || event.isComposing) return;
        event.preventDefault();
        onStep(event.shiftKey ? -1 : 1);
      }}
    />
    <span class="canvas-search__count" role="status">{result}</span>
  </div>
  <div class="canvas-search__actions">
    <Select
      bind:this={types}
      class="canvas-search__type"
      label="Filter by type"
      value={type}
      options={SEARCH_TYPES}
      onchange={(value) => {
        type = value as SearchType;
        // Enter steps from the field; on the list it would open it again.
        input.focus();
      }}
    />
    <button
      class="icon-btn"
      type="button"
      title="Previous match (Shift+Enter)"
      aria-label="Previous match"
      disabled={!count}
      onclick={() => onStep(-1)}
      ><Icon name="keyboard_arrow_up" size={18} /></button
    >
    <button
      class="icon-btn"
      type="button"
      title="Next match (Enter)"
      aria-label="Next match"
      disabled={!count}
      onclick={() => onStep(1)}
      onkeydown={(event) => {
        // Shift+Enter goes back here too, not to the next match.
        if (event.key !== "Enter" || !event.shiftKey) return;
        event.preventDefault();
        onStep(-1);
      }}><Icon name="keyboard_arrow_down" size={18} /></button
    >
    <button
      class="icon-btn"
      type="button"
      title="Close search (Esc)"
      aria-label="Close search"
      onclick={onClose}><Icon name="close" size={18} /></button
    >
  </div>
</div>
