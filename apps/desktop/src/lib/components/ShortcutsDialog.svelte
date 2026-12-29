<script lang="ts">
  import {
    KEY_NAMES,
    cheatSheetShortcutLabel,
    shortcutSections,
  } from "../shortcuts";
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";

  interface Props {
    apple: boolean;
    onClose: () => void;
  }
  let { apple, onClose }: Props = $props();
  const sections = $derived(shortcutSections(apple));
</script>

{#snippet actions()}
  <button
    class="icon-btn"
    type="button"
    title="Close (Esc)"
    aria-label="Close keyboard shortcuts"
    onclick={onClose}
  >
    <Icon name="close" size={20} />
  </button>
{/snippet}

<Modal
  icon="keyboard"
  title="Keyboard shortcuts"
  subtitle={`Press ? or ${cheatSheetShortcutLabel(apple)} on the canvas to open this list.`}
  wide
  {actions}
  {onClose}
>
  <!-- Focusable so the arrow keys can scroll the list in a small window. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="shortcuts" role="region" aria-label="Shortcut list" tabindex="0">
    {#each sections as section (section.title)}
      <section class="shortcuts__section">
        <h2>{section.title}</h2>
        <dl>
          {#each section.shortcuts as shortcut (shortcut.label)}
            <div class="shortcuts__row">
              <dt>
                {shortcut.label}
                {#if shortcut.note}<small>{shortcut.note}</small>{/if}
              </dt>
              <dd>
                {#each shortcut.keys as combo, index (index)}
                  {#if index}<span class="shortcuts__or">or</span>{/if}
                  <span class="shortcuts__combo">
                    {#each combo as key (key)}
                      <kbd
                        >{#if KEY_NAMES[key]}<span aria-hidden="true"
                            >{key}</span
                          ><span class="sr-only">{KEY_NAMES[key]}</span
                          >{:else}{key}{/if}</kbd
                      >
                    {/each}
                  </span>
                {/each}
              </dd>
            </div>
          {/each}
        </dl>
      </section>
    {/each}
  </div>
  <p class="shortcuts__hint">
    Canvas shortcuts pause while you type in a text field or terminal.
  </p>
</Modal>
