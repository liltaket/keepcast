# Designing layouts with AI

KeepCast's layout format is small and fully described by a
[JSON Schema](../schema/keepcast.schema.json), which makes it easy for
language models to write.

## In the panel

Open **KeepCast → Layout**, pick a screen and describe what you want under
**Design it with AI**. For example:

> A calm bedside screen: a big clock, the bedroom speaker, my two bedside
> lamps and a good-night button. Add a second page with the front door
> camera.

Then either:

- **Generate with Home Assistant.** Shown when an AI Task entity exists
  (Settings → Devices & services → add OpenAI, Anthropic, Google Generative
  AI, Ollama or another integration that offers AI Tasks). KeepCast calls
  `ai_task.generate_data` with the prompt below and puts the answer in the
  editor. If the answer does not fit the format, you see exactly what is
  wrong.
- **Copy prompt for any AI chat.** Copies a complete prompt to your
  clipboard. Paste it into the chat of your choice and paste the YAML it
  answers with back into the editor.

Nothing is saved until you press **Save layout**, and the live preview shows
the proposal on a life-size Hub first.

## What the prompt contains

- The layout format and design guidance for a 1024×600 touch screen.
- Every widget with its options.
- Your entities: id, friendly name, device class and area. Unavailable
  entities and domains that make no sense on a screen are left out.
- The layout the screen has now, so you can ask for changes ("make the
  clock smaller and add the weather").

It contains no tokens, addresses or states beyond the names above.

## Editors and coding assistants

- Studio Code Server and VS Code read the schema from the first line of
  `keepcast.yaml` and autocomplete keys, widget types and options.
- [`llms.txt`](../llms.txt) summarises the project for assistants that read
  repositories.
- [`AGENTS.md`](../AGENTS.md) tells coding agents how the code is laid out,
  how to run it and what must stay true.
