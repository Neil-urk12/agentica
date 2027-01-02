# User guide

How to use each Agentica feature. To install and start the app, see
[Running Agentica](running.md).

- [Canvas basics](#canvas-basics)
- [Canvas files](#canvas-files)
- [Local web previews](#local-web-previews)
- [Canvas conversation](#canvas-conversation)
- [Tools from MCP servers](#tools-from-mcp-servers)
- [Projects and native sessions](#projects-and-native-sessions)
- [Session attention](#session-attention)
- [Changes review](#changes-review)
- [Canvas tasks](#canvas-tasks)

## Canvas basics

A workspace holds canvases. Create or reopen them from the start screen. On a
canvas you can add text and shapes, move and resize them, and pan and zoom. All
changes save automatically. If a save fails, the canvas says so and offers
**Retry save** without discarding your edits.

Text is editable in place: double-click it, or focus it and press Enter. Escape
or Ctrl/Cmd+Enter stops editing. Nothing on this page except the conversation
needs an AI account.

**Undo** and **Redo** (Ctrl+Z and Ctrl+Y or Ctrl+Shift+Z; ⌘Z and ⇧⌘Z on macOS)
reverse moves, resizes, text edits, grouping, and ungrouping on the open
canvas. A whole drag or a burst of typing is one step, and undone changes are
autosaved like any other edit. While a text field has focus, the shortcuts use
that field's own undo. Creating, deleting, connecting, applied proposals, and
panning or zooming are not undoable. History belongs to the open canvas and is
cleared when you leave it; a step for an object deleted since is skipped.

### Keyboard shortcuts

Press **?** or **Ctrl+/** (**⌘/** on macOS) on a canvas, or select the keyboard
button at the bottom of the navigation bar, to see every shortcut with the keys
for your platform. Escape or the close button closes the list. The shortcut does
nothing while a text field or terminal has focus or another dialog is open; the
button always works.

### Searching the canvas

Press **Ctrl+F** (**⌘F** on macOS) on a canvas, or select the search button next
to the chat button, and type. Matching objects get a ring and the rest fade, and
the bar shows how many there are. Then:

- **Enter** and **Shift+Enter**, or the arrow buttons, move the view to the next
  or previous match. It zooms to at most 100%, or keeps your zoom if you are
  closer, like **Focus selection**. A match inside a collapsed project opens the
  project.
- **All types** narrows the search to notes, drawings, files, web previews,
  projects, or sessions. With no text, it shows every object of that type.
- **Escape** closes search and brings everything back. An open list or project
  menu closes first, and so does the chat history while you are in the chat.

Search ignores case and looks in note source text, shape labels, file names and
the text extracted from files, preview addresses, project and session names, and
what a session's terminal holds, up to its scrollback limit. It doesn't look in
chat messages, in changes under review, or at words inside images. In a program
that takes over the whole terminal, such as some coding agents, it finds only
what is on screen now, not what scrolled away. New terminal output is included
the next time you type or move to another match.

Searching never changes the selection, so the next prompt still sends what you
picked. While a text field or terminal has focus, the shortcut is left to the
browser or program.

### Exporting an image

Select **Export image**, next to Export Markdown, to save a picture of the
canvas:

- **Entire canvas** covers everything on it, not just what is in view.
  **Selected objects** covers what you selected and the connections between those
  objects. A selected project brings its tiles.
- **PNG** suits chats, documents, and slides. **SVG** stays sharp at any size and
  opens in drawing apps as text and shapes you can edit.
- The background is the canvas color or **Transparent**. Colors follow the
  current theme, so text on a transparent image exported from the dark theme is
  light.

The desktop app asks where to save the file; a browser downloads it.

Objects look as they do on the canvas, so a note too small for its text is cut
short and ends in "…", and so does a line of code that is too long. Make the note
bigger first, or use **Export Markdown** for the full text. Buttons, selection
rings, search highlights, the background dots or lines, and proposals you haven't
applied are left out.

Session terminals, web previews, and Changes tiles appear as empty frames with
their name, and a project shows its name without the folder path. Text you wrote
in notes, and images and files on the canvas, are shown as they are, so check them
before you share the image. What is cut off or scrolled out of sight isn't in the
file either, and neither are a photo's details, such as where it was taken. The
exception is an SVG drawing you added: an exported SVG holds it as it came, with
any notes its drawing app left inside.

Files take a moment to load after a canvas opens. The export waits up to 10
seconds for them, and says so if one is still missing. An image the app can't open
shows as "This image can't be shown".

A PNG has two pixels per canvas unit. A very large canvas is scaled down to what
browsers can draw, and the app says by how much; SVG has no such limit.

### Canvas background

Under **Settings → Appearance → Canvas Background**, choose **Dots** (the
default), **Grid lines** for graph paper, or **Blank** for a solid background.
The choice takes effect immediately and applies to all canvases on this device.
If the app cannot save it, the change lasts until you close the window.

### Layout

**Settings → Appearance → Layout** chooses where the canvas controls sit:

- **Classic** (default): floating Nodes and Inspector buttons at the canvas's
  top-left, and Settings in the top bar.
- **Activity bar**: a slim rail on the left with Canvas gallery, Nodes,
  Inspector, Open project, Export Markdown, and Export image at the top and
  Settings at the bottom. The two buttons still toggle their sections
  independently, so both can be open, stacked in one sidebar.

The choice applies immediately, keeps open panels, sizes, selection, drafts, and
running sessions, and is remembered on this device for every canvas. If the
browser can't store it, Settings says it applies to this window only. Chat,
drawing tools, save status, and the waiting-sessions bell stay where they are,
and the workspace and canvas pickers look the same in both layouts.

### Selecting, grouping, and deleting

With the Select tool, drag across empty canvas to draw a selection box; objects
fully inside it are selected and highlighted (Ctrl/⌘-click adds or removes
one). To pan, use the Hand tool (P), drag with the middle or right mouse
button, or scroll the view controls. With a selection:

- **Ctrl+G** (⌘G) groups two or more objects. A dashed outline marks the group;
  clicking or dragging any member selects and moves the whole group.
- **Ctrl+Shift+G** (⇧⌘G) ungroups every group in the selection.
- **Delete** or **Backspace** deletes the selection after asking for
  confirmation, because deletion can't be undone. The keys do nothing while a
  button or other control has focus. Up to 128 objects are deleted together or
  not at all: if one can't be deleted, all stay selected. Larger selections are
  deleted 128 at a time, and a failure stops before the next batch.

The same actions appear in a bar above the toolbar whenever two or more objects
or a group are selected. Groups are saved with the canvas. Project groups and
terminal tiles are not part of box selection actions; use their own controls.

## Canvas files

Use **Add a file** in the canvas toolbar, the composer, or the empty-canvas
prompt, or drag files onto the canvas, to place an image (PNG, JPEG, WebP, GIF,
SVG), PDF, Word document (DOCX or legacy DOC), or text-like file (TXT, Markdown,
CSV) on the canvas. Dropped files land where the pointer is; picked files land
near the middle of the view. Files up to 8 MB are copied into the open
workspace, so they survive the original moving or being deleted. The import
streams in ordered chunks to keep every runtime request inside the 16 KiB frame;
abandoned imports expire after an hour.

Images render inline, PDFs page through with a page count, DOCX files show a
converted preview, and text files show their content. Legacy DOC files have no
in-app preview and no extractable text, but can still be opened. Word and PDF
preview frames are inert: scripts never run. **Open** launches the copied file
with the system application on desktop; in browser mode it downloads a copy.

Imported text is capped at 10,000 characters per file and is shared with the
agent when the file node is selected, exactly like note text. File bytes are
never included in canvas context or a provider prompt; select the node to attach
its extracted text to the next request. Images and scanned PDFs without a text
layer contribute no text. The canvas agent cannot create or upload files itself.

## Local web previews

Start your app separately, then use **Canvas tools > Add local web preview** and
enter its local HTTP(S) URL. Accepted hosts are `localhost` and `127.0.0.1`;
paths, queries, fragments, and valid ports are supported. IPv6 literals such as
`[::1]` are not supported by the preview's embedding policy. Previously saved
IPv6 previews remain available for URL editing but do not load. Agentica's
own active UI and runtime endpoints cannot be previewed. Each tile saves its
URL and canvas layout, and reopening the canvas loads it automatically.

Use the header to move, reload, expand, or remove a tile. Submit a URL edit to
save it; a failed save keeps the draft and the last acknowledged page URL.
Use the tile's **Save** or the error banner's **Retry save** to retry. A genuine
conflict preserves your draft for **Copy edits** without overwriting newer data.
Reload returns to the saved URL, even
after navigation inside the app. If a page does not appear, check that its
server is running and permits embedding, then select **Reload**. Some apps
require popups or browser features the preview does not provide.

The preview runs on the frontend machine and connects directly to the app.
Agentica does not start or stop the server, and preview configuration and page
content are excluded from canvas-agent context. Local scripts retain their own
origin and network access. Tested environments and remaining checks are listed
in [local web preview validation](development/local-web-preview-validation.md).

## Canvas conversation

### Choose a provider

Open **Settings** and pick OpenRouter, a named hosted provider, or a custom
OpenAI-compatible provider.

- **OpenRouter** checks its model catalog automatically.
- **Named providers** (NVIDIA NIM, Groq, Together AI, Mistral AI, or DeepSeek,
  under **Advanced > Where the AI runs**) fill in their endpoint and keep a
  separate API key, model, and tools flag, so switching providers never sends
  one provider's key to another.
- **Custom provider**: enter a base URL (for example `https://api.example.com/v1`
  or `http://localhost:1234/v1`), an API key, and a model ID. Leave the key blank
  for endpoints without authentication. URLs must be HTTPS, or HTTP on
  `localhost`/`127.0.0.1`. Agentica appends `/chat/completions`; pasting the full
  URL also works.

**Load models** (under **Advanced > Exact model ID**, for named providers and
your own server) asks the server's `/models` endpoint for its model list, using
the same address and key, and shows the models in a list to pick from. An
address that already ends in `/models` works too, for the list and for chat. Typing a model ID still works,
for servers without that endpoint or a model it doesn't list. A bad key, an unreachable server, or a server that lists no models is
reported under the field; changing the address or key clears the list.

**Temperature** and **Max tokens** (under **Advanced**) apply to every canvas
request to the selected provider, and each provider keeps its own. Temperature
goes from 0 to 2: low values suit canvas edits, higher ones brainstorming. Max
tokens (16 to 1,000,000) caps each reply, including any reasoning the model
does. A reply that reaches it is discarded; edits the agent staged earlier in the
same turn are kept as a partial proposal to review. Leave a field empty to use
the provider's default. To OpenAI and Azure OpenAI addresses the limit is sent
as `max_completion_tokens`, which their newer models need. Some models refuse a
temperature or allow a smaller range; clear the field if requests start failing.

**Test connection** (in **AI assistant**, and at the end of **Advanced**) sends
one small message with your temperature and max tokens, if set. It reports a bad
key, an unreachable server, the provider's own error (for example a retired
model or a setting it refuses, with any key redacted), or no answer within 30
seconds. When the provider answers, it also shows the HTTP status and
how long the answer took in milliseconds. **Cancel** stops a test that hangs.
Testing never changes your settings.

Each provider keeps its own settings and key on this machine. The desktop app
sends requests through its native HTTP client, so providers need no CORS
support. Browser mode sends them from the page, so the provider must allow the
app's origin.

Turn **canvas tools** on only for models that support function calling. Without
them a model can reply but cannot propose changes.

### Custom instructions

**Settings → AI assistant → Custom instructions** takes standing guidance for the
assistant: a role, tone, language, or format, for example "I design games. Keep
answers short and use bullet points." It is saved on this device as you type and
applies from your next message, in every canvas and with every provider. Clear
the field to remove it.

The text can have up to 4,000 characters. Longer text is not saved, not even its
first part: the instructions from before you started editing go back in use, and
the field shows how they start. Shorten the text before you close Settings, or it
is lost. The instructions are sent with every request, so long ones leave less of
the model's context for the canvas, which matters most for small local models.
They come after Agentica's own rules and can't change them: the assistant
still only proposes edits, within the same scope. How closely a model follows
them depends on the model.

**Test connection** doesn't send the instructions, and coding agents in session
tiles don't use them.

### Ask and review

Select objects to focus a request, or clear the selection to use the whole
canvas. The chip above the prompt shows the scope. Each request sends the
provider your prompt; your custom instructions, if any; the position, size, text, extracted file text, and
connections of the selected objects, or of every note, drawing, file, and
conversation card on the canvas; and up to eight earlier prompts and replies
from the current chat, with their outcomes. Project folders, session tiles,
terminal output, and web previews are never sent.

A tool-capable model can propose text, labeled rectangles and ellipses,
placement, and connectors. Proposed changes have dashed outlines and a
**Proposed** label. **Apply** commits the whole proposal; **Discard** keeps the
reply and changes nothing.

- Pending proposals survive reopening the canvas.
- If you edited a target after the proposal was made, applying it reports a
  conflict instead of overwriting your edit.
- One generation or unresolved proposal can be active per canvas.
- The stop button that replaces send while a reply generates stops generation. An interrupted request needs an explicit retry.
- Requests that exceed size limits fail visibly; nothing is silently truncated.
- If saving a reply fails, keep the canvas open to retry, or copy the reply.

Built-in tools cannot generate images or run code.

### Dictate a prompt

Status: implemented; not yet validated on any platform.

The microphone button in the composer records speech and types the transcript
into the prompt for you to edit and send. Click it to start, and click again to
stop. The button shows when the microphone is starting, recording, and
transcribing; hover over it to see which input device is in use. It is hidden
while a prompt is generating.

Speech is transcribed on this machine by a local Whisper model
(`Xenova/whisper-small.en`, English only). Audio is never sent to a provider or
any other server, and dictation needs no API key. The first use downloads about
130 MB of model files from Hugging Face, and the ONNX runtime from
`cdn.jsdelivr.net`, then keeps them in the app's browser cache. Whether
dictation then works fully offline has not been tested.

The app asks for microphone permission the first time you point at, focus, or
click the button. On macOS the system also asks once whether Agentica may use the
microphone; if you deny it, turn it back on in **System Settings → Privacy &
Security → Microphone**. It keeps the microphone open for 30 seconds after a recording
so the next one starts at once, then releases it.

## Tools from MCP servers

**Settings › Tools** lists the built-in canvas tools and lets you add more over the
[Model Context Protocol](https://modelcontextprotocol.io), from local programs or
from remote servers. Servers are saved with the open workspace.

**Add a tool server** is for a program on your computer: a command, one argument per
line, and optional `NAME=value` variables. It is started without a shell and runs
with your user permissions. **Add only programs you trust.**

**Add a remote server** is for a server at a web address: the address, and optional
`Name: value` headers, one per line, for an access token or key (for example
`Authorization: Bearer …`). What the assistant sends to its tools, which can include
text from your canvas, goes to that server. **Add only servers you trust.**

- A server starts, or is contacted, when you turn it on; its tools are listed then.
  Every tool starts off.
- Only tools the server marks read-only (`readOnlyHint`) can be turned on. That
  mark is the server's own claim; your per-tool switch is the real gate and is
  checked on every call.
- Settings shortens a long tool description; **Full description** shows the rest. The
  model gets up to 4,096 characters of it, or 1,024 on Azure OpenAI, which refuses
  more. For a server added in an earlier version, use **Refresh tools** once.
- Enabled tools reach the model as `server__tool`. Each call has a 30 s limit, plus
  up to 20 s when the server must be started or contacted first, and a 32 KiB result
  cap. Results are treated as untrusted data. **Cancel** ends the turn without waiting
  for a pending call.
- Variable and header values are stored in plain text in the workspace database, and
  so in its backups. They are never shown again and are redacted from errors in
  Settings. When a call fails, the model only sees a generic failure.
- Turning a server off, deleting it or its workspace, or stopping the app stops a
  local server and every process it started, and closes a remote connection.

For remote servers only:

- The address must use `https://`. Plain `http://` works only for a server on this
  computer (`localhost`, `127.0.0.1`, or `[::1]`). The address stays visible, so
  keep keys out of it.
- Redirects are not followed, so headers can't end up at another site. Settings
  shows where the server pointed; change the address if you trust that one.
- Moving a saved server to another site or port needs its headers typed again, or
  removed.
- If a server repeats a saved header value in a result or an error, it is replaced
  before the model or Settings gets it. So are a token without its `Bearer`, a Basic
  sign-in's password, and each cookie's value. Values under 8 characters and ones the
  server changed or encoded are not recognized, and tool names and input schemas are
  left as they are.
- If a tool starts failing with a header mismatch, the server changed it: use
  **Refresh tools**.
- Signing in through a browser (OAuth) is not supported yet. Many services that use
  it also accept an access token in a header.
- Streamable HTTP servers work, both current (`2026-07-28`) and older ones. The
  older HTTP+SSE transport does not.
- Certificates are checked against a built-in list of public authorities. A server
  with a private or company certificate is refused.

**Status:** both kinds are validated with test servers in browser mode on Linux. The
desktop app uses the same code but has not been tested against a real server. Tools
that change data, per-project servers, and browser sign-in are planned.

## Projects and native sessions

**Open project** places an existing folder on the canvas as a project group. The
desktop app shows a folder picker; browser mode asks for an absolute path on the
backend's machine. Opening a folder creates nothing and runs nothing.

Groups start collapsed; the chevron expands one. The group header has:

- **Add terminal**: your login shell (or `/bin/sh`, labeled as a fallback).
- **Add agent**: a menu of the coding agents found on this machine, plus any
  custom agents you added (see below). Built-in agents are Codex, Claude Code,
  OpenCode, Crush, pi, Gemini CLI, GitHub Copilot CLI, Cursor Agent, Amp, Qwen
  Code, Droid, and Kimi Code; each is listed only when its program is on the
  `PATH` of the desktop app or backend. Each agent keeps its own sign-in,
  prompts, and approvals. Agentica never passes approval-bypass flags and never
  answers an agent's prompts.

### Coding agents

**Settings → Advanced → Coding agents** shows whether each built-in agent was
found and where. Agentica only looks for it on the `PATH`; nothing runs until you
press **Start** on a tile. A match is by program name only, so an unrelated
program called `pi` is listed as pi; check the path before starting.

The `PATH` searched is the one the desktop app or backend was started with. A
desktop app opened from an application launcher may not see programs your shell
adds to `PATH` (for example in `~/.zshrc`). On macOS the desktop app reads `PATH`
from your login shell when it starts, and keeps its own if the shell does not
answer within 5 seconds. If an agent you installed shows **Not found**, start
Agentica from that shell, or add it as a custom agent with its absolute path.

**Add a custom agent** registers any other terminal coding agent (for example
Aider):

- **Name**: the label shown in the **Add agent** menu.
- **Program path**: the absolute path to the program, starting with `/`.
- **Arguments**: one per line, passed exactly as written and never through a
  shell, so no quoting is needed. Empty lines are skipped.

Custom agents are saved only on this machine, never in a workspace, so a shared
workspace can't choose what an agent tile runs. They run with your user account,
so add only programs you trust. Edits apply the next time a tile starts. An
agent whose program is missing or not executable is marked **Not executable**.

Claude Code also has a **Show agent state** switch, off by default. See
[Agent-reported state](#agent-reported-state).

Tiles belong to their group and move with it. A session starts only when you
press **Start**. It runs with your permissions in the project folder, which is
the working directory, not a sandbox.

### Using a terminal tile

- **Focus terminal** sends keys, including Ctrl+C, Tab, and Escape, to the
  program. **Ctrl+Shift+Escape** returns focus to the tile controls;
  **Ctrl+Shift+C** copies the selection.
- Paste needs an explicit paste action. Multi-line pastes ask first.
- In browser mode, links open only with Ctrl/Cmd+click.

### What keeps a session alive

- Moving, resizing, collapsing, switching canvases, or refreshing the browser
  does not stop a session. Returning reattaches without replaying input. If
  output was dropped meanwhile, the tile says so. **Redraw** asks the program to
  repaint; it does not recover lost history.
- Closing the desktop window stops its sessions. In browser mode the backend owns
  them: closing a tab only detaches, and stopping the backend stops them. After a
  restart, tiles reappear stopped. Daemonized processes and backend crashes are
  outside this cleanup.
- Removing a tile, group, canvas, or workspace with live sessions asks you to
  **Stop and remove** or **Cancel**. Project files are never deleted.
- If a project folder moves, **Start** is disabled until **Locate folder**
  rebinds the group (with its sessions stopped).

Project paths, session settings, and terminal output are never added to
conversation context.

**Status:** validated on Linux with zsh 5.9 and `codex-cli 0.163.0` in both
launch modes. Windows and macOS (Apple Silicon) are implemented but not yet
validated. Other built-in agents and custom agents are implemented but not yet
validated. On other systems project groups are visible and **Start** explains
why it is unavailable.

## Session attention

A tile asks for attention on a terminal bell (BEL), a program notification
(OSC 9), or an unseen exit or launch failure. It gets an amber ring (red for a
failed launch) and a strip with the reason, how long it has waited, and **Mark
seen**. Project groups show counts such as "1 running" and "2 waiting for you",
even when collapsed.

The top bar shows how many sessions on the canvas are waiting. Click it, or press
**Ctrl+J** (**⌘J** on macOS) outside text fields and terminals, to open the queue:
waiting sessions, oldest first. Up/Down move, Enter jumps to the tile, Escape
closes. **Jump to** moves the view without expanding a collapsed project or
clearing attention. Focusing the terminal or **Mark seen** clears it.

Labels describe only the signal received:

| Signal             | Label                                                         |
| ------------------ | ------------------------------------------------------------- |
| Terminal bell      | **Waiting for you**                                           |
| OSC 9 notification | The notification text, or **Sent a notification** if empty    |
| Agent-reported     | **Claude Code reports: waiting for you** or **turn finished** |
| Process exit       | **Stopped**, with exit code or signal                         |
| Launch failure     | **Failed**, with the error, or **Failed to start**            |

Apart from what an agent reports about itself (below), they do not claim the
agent needs approval, is thinking, or finished a task. Title, directory, and
progress escape sequences are ignored.

A running CLI-agent tile also shows when its terminal last printed anything:
**Output just now**, **Last output 12 min ago**, or **No output yet**. Any
output counts, including echoed typing and screen redraws. A quiet agent may
still be working, and recent output does not mean progress.

Attention survives canvas switches and browser refreshes, and resets when the
session restarts or the backend stops. Signals while the terminal is focused, and
exits you caused (Stop, Restart, removal), do not raise attention. Notification
text is never saved to the canvas or sent to a model.

### Codex notifications

Codex tiles show setup instructions. To opt in, add this to your Codex
configuration (normally `~/.codex/config.toml`):

```toml
[tui]
notifications = true
notification_method = "osc9"
notification_condition = "always"
```

This is a global Codex setting and also affects Codex in other terminals. `osc9`
avoids depending on terminal detection; `always` lets Agentica decide when the
terminal is focused. Agentica never reads or changes Codex configuration. Bell
and exit attention work without it.

Codex is the only agent with a verified notification setup. Other agents raise
attention when they ring the terminal bell, send OSC 9, or exit; whether and when
they do depends on the agent and its settings.

### Agent-reported state

Turn on **Settings → Advanced → Coding agents → Claude Code → Show agent state**
to let Claude Code tell its tile what it is doing. The next **Start** or
**Restart** adds hooks to that Claude Code process only: Agentica passes
`--settings` with a file it writes under its own data folder. Your
`~/.claude` settings and the project's `.claude` folder are not read or changed.
Running tiles keep their current process until restarted.

The tile then shows what Claude Code last reported and how long ago:

| Claude Code event                         | Tile shows                               |
| ----------------------------------------- | ---------------------------------------- |
| You submit a prompt, or a tool finishes   | **Claude Code reports: working**         |
| A permission prompt or a question for you | **Claude Code reports: waiting for you** |
| The turn ends                             | **Claude Code reports: turn finished**   |

**Waiting for you** and **turn finished** also raise attention when the terminal
is not focused. Output age is still shown.

This is a report, not something Agentica checks. It can be stale, for example
after you deny a permission (the state stays **waiting for you** until your next
prompt). Any program in that session could write the state file, so it only
changes what is shown and whether attention is raised: it never marks a task
done, never answers a prompt, and never sends anything. Nothing is shown before
the first report, or when hooks do not run, for example when Claude Code hooks
are disabled in your or your organization's settings or Claude Code runs with
`--bare`. Agentica never shows **idle**. The setting is saved only on this
machine. Verified on Linux with Claude Code 2.1.328; Windows and macOS are not
yet verified.

## Changes review

A project group's **Changes** button opens a read-only Changes tile (one per
project). It lists staged, unstaged, and untracked files and shows a unified
diff. **Expand**, or double-clicking the header, opens a full-screen review.

- Add feedback to a file or a hunk. Feedback is saved per tile and survives
  reloads and backend restarts.
- Feedback whose hunk changed is marked **Outdated**, keeping its original range.
- **Preview & paste** writes all feedback as one numbered message into a running
  agent session you choose, without pressing Enter, and focuses that tile.
  Feedback is then marked **Sent** (pasted, not run).
- Removing a tile or project with unsent feedback asks first.

Git runs only when the tile is created or first shown, on **Refresh**, and when an
agent session in the project raises attention. It never writes the repository.

**Status:** validated in browser mode on Linux. Desktop restart behavior is not
yet validated.

## Canvas tasks

Select a plain text note and choose **Make task**. A task has a **Done** checkbox
that only you change. You can assign it to one agent tile on the same canvas; a
dashed line connects them (to the project header while collapsed). Assigning
never starts, stops, or writes to a session. Removing the tile or project clears
the assignment and keeps the task.

**Send** shows the exact text and its size, then pastes it into the running agent
tile without pressing Enter and focuses the terminal, so you submit it. It never
starts a stopped tile. If the tile is asking for attention, the paste is refused
and you are asked to check the tile first.

**Add context** attaches up to 8 other notes or files with extracted text (such
as a PDF) on the same canvas. Images and files with no extracted text are not
supported. A dotted line connects each context item to the task; canvas
connectors never change what a task sends. Send pastes the task text, then each
item in the order added under a `--- Context: <name> ---` line, all in the same
single paste. The preview lists each item's size; if the total exceeds the paste
limit, Send is unavailable until you remove context or shorten the text. Nothing
is cut. Deleting a context note removes it from every task.

Task status shows only facts: when the text was last sent, **Edited since sent**
if the note changed after, **Context changed since sent** if context was added,
removed, reordered, or edited after, and the tile's current attention label. Agentica never
infers progress, completion, or failure from session output. While the assigned
tile runs without raised attention, the task also shows its output age, such as
"Codex: last output 8 min ago". The canvas agent
cannot see or change tasks.
