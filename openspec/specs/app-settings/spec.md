# app-settings Specification

## Purpose

The full-screen settings page: categories, navigation, plain-language AI setup status and check, and the Advanced section for developer settings.

## Requirements

### Requirement: Settings opens as a full-screen page over the current screen

The system SHALL show settings as a full-screen page layered over the current screen
(workspace picker, canvas picker, or canvas). The underlying screen MUST stay mounted
while settings is open, so live sessions and unsaved canvas state are preserved.

#### Scenario: Open settings from the canvas

- **WHEN** the user selects the Settings button on the canvas toolbar
- **THEN** the settings page covers the screen
- **AND** running terminal and Codex sessions on the canvas keep running

#### Scenario: Return with Back

- **WHEN** the user selects **← Back** or presses Escape on the settings page
- **THEN** the settings page closes and the previous screen is shown unchanged
- **AND** keyboard focus returns to the control that opened settings

#### Scenario: Open settings from any start screen

- **WHEN** the user selects Settings on the workspace picker or canvas picker
- **THEN** the same settings page opens

### Requirement: Settings is organized into categories

The settings page SHALL group settings into the categories **AI assistant**, **Tools**,
**Appearance**, and **Advanced**, and SHALL show one category's section at a time.
**AI assistant** MUST be selected when the page opens without a requested section.

#### Scenario: Wide window shows a category rail

- **WHEN** the settings page is open in a wide window
- **THEN** a category list is shown beside the selected category's section
- **AND** selecting a category shows its section without closing the page

#### Scenario: Narrow window shows list then detail

- **WHEN** the settings page is open in a narrow window and no category is selected
- **THEN** only the category list is shown
- **AND** selecting a category shows its section with a control to go back to the list

### Requirement: Settings can open at a specific section

The system SHALL allow settings to be opened directly at a named category.

#### Scenario: Provider error opens the AI section

- **WHEN** an AI request fails with an error that points the user to Settings
- **AND** the user selects "Open settings" in the error banner
- **THEN** the settings page opens with **AI assistant** selected

### Requirement: AI assistant section uses plain language

The **AI assistant** section SHALL show a status line describing the current setup in
plain language, the API key field with show/hide, a link to get an OpenRouter key, and
a **Quality** choice. It MUST NOT show developer terms such as "base URL", "endpoint",
"CORS", "function calling", or "model identifier".

#### Scenario: No key entered

- **WHEN** OpenRouter is the provider and no key is stored
- **THEN** the status line says a key is needed and the "Get a free key" link is shown

#### Scenario: Key entered

- **WHEN** OpenRouter is the provider and a key is stored
- **THEN** the status line says the assistant is ready and names the chosen quality

#### Scenario: Custom provider in use

- **WHEN** the custom provider is selected
- **THEN** the status line says the user's own AI server is in use, shows its host, and
  links to **Advanced**

#### Scenario: Quality choices

- **WHEN** the user opens the **Quality** choice
- **THEN** "Free" (stored as the existing default model) and "A specific model…" are offered
- **AND** choosing "A specific model…" shows the **Advanced** section's model field

### Requirement: Custom instructions for the AI assistant

The **AI assistant** section SHALL offer a multiline **Custom instructions** field with a
character count and a limit of 4,000 characters. The text SHALL be saved on this device as the
user types and SHALL be the same for every provider. Leading and trailing whitespace SHALL NOT be
saved, and a blank field SHALL remove the instructions. Text over the limit SHALL NOT be saved or
cut: the instructions in use when the edit began SHALL go back in use, and the field SHALL say so
and name them, or say that none are used.

#### Scenario: Instructions survive a restart

- **WHEN** the user types instructions, closes the app, and opens it again
- **THEN** the field shows the same text and AI requests use it

#### Scenario: Provider switched

- **WHEN** the user has saved instructions and chooses another provider
- **THEN** the same instructions are shown and used

#### Scenario: Text over the limit

- **WHEN** the user pastes 5,000 characters into the field
- **THEN** the field keeps the pasted text, says it is too long and not saved, and requests use the earlier instructions

#### Scenario: Typing past the limit

- **WHEN** the user has saved "Answer in French.", replaces it, and types a 4,001st character
- **THEN** requests use "Answer in French." again, not the first 4,000 characters of the new text

#### Scenario: Storage rejects the write

- **WHEN** the instructions can't be saved on this device
- **THEN** the field says so instead of showing "Saved", and names the instructions still in use

### Requirement: Check tests the current AI setup

The **AI assistant** section SHALL offer a **Check** button that sends one minimal
request to the selected provider with the current settings and reports the result in
plain language. The check MUST NOT change any stored setting.

#### Scenario: Setup works

- **WHEN** the user selects **Check** and the provider accepts the request
- **THEN** the status line confirms the assistant is working

#### Scenario: Key rejected

- **WHEN** the user selects **Check** and the provider rejects the key
- **THEN** the status line says the key isn't working and suggests copying it again

#### Scenario: Provider unreachable

- **WHEN** the user selects **Check** and the provider cannot be reached
- **THEN** the status line says the AI service couldn't be reached and suggests checking
  the internet connection or the server address in **Advanced**

#### Scenario: Check in progress

- **WHEN** a check is running
- **THEN** the **Check** button is disabled and the status line says it is checking

### Requirement: Advanced section holds developer settings

The **Advanced** section SHALL contain the provider choice (OpenRouter or own
OpenAI-compatible server), the server address, the canvas-edits toggle, the exact model
ID, and the Codex availability status. Each control MUST have a one-line plain-language
explanation.

#### Scenario: Switch to own server

- **WHEN** the user chooses their own AI server in **Advanced**
- **THEN** the server address and canvas-edits toggle are shown
- **AND** the key and model stored for OpenRouter are kept and restored if the user
  switches back

#### Scenario: Codex status

- **WHEN** the backend is connected and the **Advanced** section is shown
- **THEN** the Codex availability reason from the backend is shown

### Requirement: Settings changes save automatically and keep existing values

Settings SHALL save as the user changes them and show a brief "Saved" confirmation.
Existing stored settings MUST be read from the same storage keys as before, so upgrading
loses no configuration.

#### Scenario: Upgrade keeps configuration

- **WHEN** a user with a stored OpenRouter key, model, custom provider, and theme opens
  the new settings page
- **THEN** all of those values are shown and still used for AI requests

#### Scenario: Theme change

- **WHEN** the user changes Dark/Light in **Appearance**
- **THEN** the theme applies immediately and is remembered on this device

### Requirement: Tools section lists agent tools and manages MCP servers

The **Tools** section SHALL list the built-in canvas agent tools as always on and not changeable,
then each configured MCP server with its name, command or address, enable switch, status (stopped,
running, or error with the last stderr lines or the reason a remote server could not be used), and
its tools. Each tool SHALL show its description and a
badge, with a switch that is enabled only for tools the server reports as read-only; a tool that
is not read-only SHALL have a disabled switch and a plain-language reason. The section SHALL let
the user add, edit, remove, and refresh local and remote servers, and SHALL show a server's full
command or address before it is first enabled. Saved variable and header values SHALL NOT be shown. Changes SHALL save immediately.

#### Scenario: Built-in tools are shown

- **WHEN** the user opens the Tools section with no MCP servers
- **THEN** the built-in tools are listed as always on, with no switch

#### Scenario: Read-only tool can be enabled

- **WHEN** a running server reports a read-only tool and the user turns its switch on
- **THEN** the tool shows as enabled and the change is saved without a separate save action

#### Scenario: Tool that can change things is locked

- **WHEN** a server reports a tool that is not read-only
- **THEN** the tool is listed with a disabled switch and a message that only read-only tools can be used

#### Scenario: Server error is visible

- **WHEN** an enabled server fails to start
- **THEN** the section shows its error status and the last lines of its stderr

#### Scenario: Command is shown before enabling

- **WHEN** the user turns on a server that has never been enabled
- **THEN** the full command line is visible next to the switch

#### Scenario: Remote server is added

- **WHEN** the user adds a remote server with a header
- **THEN** it is listed, turned off, with its address and the header's name but not its value

### Requirement: Two selectable layout presets

Settings → Appearance SHALL provide a labeled Layout choice with exactly two presets: **Classic** and **Activity bar**. Classic SHALL preserve the current layout and SHALL be the default. Both options SHALL include a brief description and expose their selected state and keyboard operation. The choice SHALL be available from Settings opened on a canvas, the canvas picker, or the workspace picker. The preset SHALL affect canvas chrome only, not replace picker-page layouts.

#### Scenario: Existing user has no layout preference

- **WHEN** Settings opens without a saved layout preference
- **THEN** Classic is selected and the current canvas layout is unchanged

#### Scenario: Choose a preset using the keyboard

- **WHEN** the user focuses Layout and selects Activity bar with the keyboard
- **THEN** its selected state is announced and the new preset applies without a separate Apply action

#### Scenario: Choose before opening a canvas

- **WHEN** the user selects Activity bar in Settings from a picker page
- **THEN** the picker retains its layout and Settings access
- **AND** the next canvas opens using Activity bar

### Requirement: Device-local layout preference

The chosen layout SHALL be remembered on this device across canvases, workspaces, and app launches in the same frontend storage scope. The preference SHALL NOT be stored in canvas documents. Missing, unknown, or unreadable stored values SHALL fall back to Classic. If storage cannot save the preference, the chosen preset SHALL still apply for the current session and Settings SHALL indicate that it was not saved for future launches.

#### Scenario: Choice survives reopening the app

- **WHEN** Activity bar has been selected and saved and the user restarts the app on the same device
- **THEN** Activity bar remains selected and is used for canvases in any workspace

#### Scenario: Invalid or inaccessible storage

- **WHEN** the saved preference is unrecognized or storage cannot be read
- **THEN** the app uses Classic without preventing canvas access

#### Scenario: Preference write fails

- **WHEN** the user selects Activity bar but preference storage rejects the write
- **THEN** Activity bar applies in the current session
- **AND** Settings explains that the choice could not be saved instead of reporting a successful save

### Requirement: Live layout switching preserves current work

Changing presets SHALL take effect immediately without reload, navigation, or remounting the live canvas and its panels. Switching in either direction SHALL preserve the current canvas, selected objects, viewport position and zoom, current tool, unsaved edits, chat draft and conversation, running sessions, panel visibility, sidebar width/split, and chat width. Choosing a layout SHALL NOT issue canvas edits or launch, stop, or restart sessions. Existing width-change behavior remains independent of preset selection.

#### Scenario: Switch while working

- **WHEN** the user changes from Classic to Activity bar with a selected node, unsaved work, a chat draft, and a running terminal or agent session
- **THEN** the new chrome appears without resetting those states or restarting the session
- **AND** switching back preserves them as well

#### Scenario: Open panels remain open

- **WHEN** Nodes, Inspector, and chat are open at a width above 820px and the user switches presets without resizing the window
- **THEN** all three remain open with the same panel sizes and divider position

#### Scenario: Settings focus follows its new location

- **WHEN** the user opens Settings from a canvas, switches presets, and closes Settings
- **THEN** focus returns to the visible Settings control in the selected preset, even if the original opener was removed
