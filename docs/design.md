# ruler — Design

Claude-Code-Plugin (Getty-Marketplace), das dafür sorgt, dass der **Kern der
Projekt-Instruktionen** — CLAUDE.md und die Rules ohne `paths:` — nach jeder
Compaction wieder im Kontext steht, und dass die Compaction-Zusammenfassung keine
veralteten Kopien davon mitschleppt. Codex ist in v1 bewusst draußen (siehe unten).

Stand: 2026-09-29, Claude Code 2.1.284 (`claude -p`) und 2.1.285 (interaktiv). Umgesetzt
und als `ruler@getty` im Marketplace; abgenommen mit `claude -p` und in einer interaktiven
Session. Seit 0.11.0 (2026-12-06) läuft ruler als TypeScript auf getty-bun.

## Problem, belegt

**Laut Doku** ([context-window → What survives compaction](https://code.claude.com/docs/en/context-window.md))
werden Projekt-Root-CLAUDE.md und Rules ohne `paths:` nach der Compaction „re-injected
from disk“. Rules mit `paths:` und verschachtelte CLAUDE.md werden „summarized away“ und
erst wieder geladen, wenn Claude eine passende Datei liest.

**In der Praxis nicht immer.** Auswertung aller 40 Compactions in 32 lokalen
Transkripten (`~/.claude/projects/*/*.jsonl`, v2.1.257–2.1.283): Welche
Instruktionsdateien (`attachment.type` `instructions` / `nested_memory`) waren vor der
Compaction angehängt, welche danach wieder? In 5 von 40 Fällen fehlte etwas:

| Session | Compaction | Danach fehlend |
|---|---|---|
| `p5-text-nunjucks/e6ce8468` | #1 (auto) | CLAUDE.md **und** Rules, 9 Prompts / 115 Antworten bis Session-Ende |
| `sunriser/744df281` | #4 (auto) | CLAUDE.md und Rules 25 Prompts lang, dann tauchen sie wieder auf |
| `sunriser/744df281` | #5 (auto) | `sunriser-rules.md` |
| `langertha/9b3e6b6f` | #2 (auto) | `langertha-rules.md` |
| `langertha/9b3e6b6f`, `p5-beepack/4824ae4b` | #1 | verschachtelte CLAUDE.md + Rules aus Worktree/Unterverzeichnis |

Die von der Compaction wörtlich behaltenen Nachrichten (`compactMetadata.preservedMessages`)
enthalten die fehlenden Instruktionen in diesen Fällen nicht. Vorbehalt: Das
Transkript-Format ist undokumentiert; dass die Dateien auf einem Weg im Kontext waren,
der im Transkript nicht auftaucht, ist nicht völlig ausgeschlossen. Die letzte Zeile der
Tabelle ist dokumentiertes Verhalten, kein Fehler — und liegt außerhalb von rulers
Garantie (siehe Umfang).

## Umfang

**Garantiert (der Kern):** genau die Dateien, die Claude Code beim Session-Start lädt —
CLAUDE.md, `CLAUDE.local.md`, `~/.claude/CLAUDE.md`, die Rules ohne `paths:` (Projekt
und User) und alles, was diese per `@import` einbinden.

**Nicht garantiert, absichtlich:** Rules mit `paths:`, verschachtelte CLAUDE.md, Skills.
Die lädt Claude Code laut Doku selbst nach, sobald eine passende Datei wieder gelesen
wird; sie immer einzufügen, hebelt ihren Zweck aus. Wer sie über die Compaction retten
muss, macht sie zu Kern (Doku-Empfehlung: `paths:` entfernen).

**Nicht in v1:**
- **Codex.** Codex lädt AGENTS.md vom Root bis zum cwd beim Start, nicht lazy, und baut
  sie nach einer Compaction als Teil des Ausgangskontexts neu auf (nur aus
  Sekundärquellen belegt). Ohne nachgewiesene Lücke kein Codex-Teil. Ein Live-Test, der
  eine Lücke zeigt, eröffnet eine eigene Stufe.
- **Erinnerung in tiefen Sessions** ohne Compaction (seatbelt-Ansatz). Nutzen unbelegt.
- **Sichtbare Meldung / Log-Kommando.** Das Ereignis-Log pro Session (unten) reicht als
  Beleg beim Debuggen.

## Wo was steht

| Datei | Inhalt |
|---|---|
| dieses Dokument | Problem, Umfang, Layout, Erfolgskriterium, offene Punkte |
| [design/mechanism.md](design/mechanism.md) | die vier Bausteine, Fehlerverhalten — was ruler tut und warum |
| [design/measurements.md](design/measurements.md) | Messungen 1–9, Stufen, Abnahmen — womit wir es wissen |

## Sprache und Layout

TypeScript auf getty-bun: ein gebündelter Entry (`dist/hook.js`) auf dem gemeinsamen Bun
des Nutzers unter `~/.getty`, den der getty-bun-Starter installiert und startet
(agent-bun-runtime 0.3.4, Bun 1.4.5). Python braucht ruler selbst nicht mehr; nur `bun run check` ruft `python3` für den Skripttest des Entwickler-Skills `ruler-remeasure` (`check-remeasure`, k31), und fehlt es, ist der Lauf rot. Der heiße Pfad wird
von einem `sh`-Wrapper abgefangen, unter Windows von winlaunch (mechanism, *Heißer Pfad*).

| Pfad | Inhalt |
|---|---|
| `.claude-plugin/plugin.json` | Manifest, Artistic-2.0 |
| `hooks/hooks.json` | rulers fünf Hooks in Exec-Form (`hooks/ruler <Event>`, 5 s): `InstructionsLoaded` (async), `PreCompact`, `SessionStart` (`startup\|compact`), `PostToolBatch`, `UserPromptSubmit`; dazu `SessionStart` ohne Matcher mit `hooks/getty-bun ensure` (async, 600 s), der Bun installiert. Kein `SessionEnd` |
| `hooks/ruler` | `sh`-Wrapper: schneller Ausstieg ohne `CLAUDE_PLUGIN_DATA` und, bei `PostToolBatch`/`UserPromptSubmit`, ohne `pending/*`; sonst `sh bootstrap/getty-bun.sh run-ready dist/hook.js claude-code <Event>` ohne `exec`, dann `exit 0`. Seine `# winlaunch:`-Zeilen steuern `hooks/ruler.exe` |
| `hooks/getty-bun` | `sh`-Launcher für den `ensure`-Hook: `exec sh bootstrap/getty-bun.sh <Argumente>`; seine `# winlaunch:`-Zeile steuert `hooks/getty-bun.exe` |
| `hooks/ruler.exe`, `hooks/getty-bun.exe` | dieselbe winlaunch-Build, byte-gleich (Kopie aus `winlaunch/`) |
| `bootstrap/getty-bun.sh`, `bootstrap/getty-bun.ps1` | die getty-bun-Starter, unveränderte Kopien des Renders von `getty-bun-install@agent-bun-runtime` am Tag `v0.3.4` (sie stellen die Nutzer-Umgebung wieder her, ADR 0014 der Runtime) mit `bun_version` 1.4.5 (`.claude/skills/getty-bun-install/bootstrap/`); kein `getty-bun.cmd`, weil Windows über winlaunch läuft |
| `winlaunch/` | C-Quelle und reproduzierbare Build des Windows-Launchers, Kopie aus dem windows-developer-Hub |
| `.cicd/`, `.github/workflows/ci.yml` | CI mit zwei Jobs. `simpici` auf `ubuntu-latest` führt nur die `.cicd/*.sh` aus, das Image aus dem Dateinamen: `python+3.12+test.winlaunch.sh` baut winlaunch mit zig neu und vergleicht jede committete `.exe` byteweise; `oven+bun+1.4.5+test.bun.sh` prüft, dass das Image-Bun `gettyBun.bunVersion` ist, dann `bun install --frozen-lockfile` und `bun run check`. `test` läuft auf `ubuntu-latest`, `macos-latest` und `windows-latest` mit setup-bun am Pin: `typecheck`, `bun run test`, `check-dist`; unter Windows die Konformitätssuite zusätzlich über PowerShell 7, `check-starters` nur unter Ubuntu; `check-remeasure` (`src/check-remeasure.ts`) führt `python3 -I .claude/skills/ruler-remeasure/scripts/test_config_dir.py` (k26) aus, fällt auf `python` zurück und scheitert laut, wenn kein Python 3 da ist. Das Image `oven/bun` hat keins; `oven+bun+1.4.5+test.bun.sh` installiert `python3` per `apt-get`, und der Lauf scheitert, wenn das misslingt; im `test`-Job liefert das Python des Runners es unter Ubuntu und macOS; unter Windows läuft der Schritt nicht (`if: runner.os != 'Windows'`), weil der Skill `ruler-remeasure` tmux braucht und das Skript POSIX-only ist (unter `ntpath` greift `HOME` nicht, und ein Laufwerks-Slug lässt `os.path.join` den Projektpfad selbst liefern) |
| `package.json`, `bun.lock`, `tsconfig.json` | TS-Build auf getty-bun: `gettyBun` (Vertrag 1, Bun 1.4.5), SDK `@getty/agent-bun-runtime` exakt `0.3.4` von npm; Skripte `build`, `typecheck`, `test`, `check-dist`, `check-starters`, `check-remeasure` und `check` (alle Prüfungen nacheinander) |
| `src/` | TS-Quellen; `check-remeasure.ts` führt den Skripttest des Skills `ruler-remeasure` mit `python3 -I` aus (Fallback `python`) und endet mit 1, wenn kein Python 3 da ist; `check-dist.sh` baut neu und vergleicht mit `cmp` gegen `dist/`; `check-starters.ts` prüft ohne skilletor gegen agent-bun-runtime am `ref` aus `.claude/skilletor.json`: `gettyBun` gegen dessen `requirement.schema.json` und gleich `vars.bun_version`, die Starter gleich einem frischen Render der `getty-bun-install`-Vorlage (eigener Renderer für genau deren Form, sonst Abbruch), und dieser Render gleich den Startern des Providers bei gleicher Version (dessen CI rendert mit echtem nunjucks). Holt die Dateien von raw.githubusercontent.com, mit `--source DIR` aus einem Checkout |
| `src/hook.ts`, `src/entry.ts` | Entry für alle Events: `main()` des SDK mit Codec `claude-code`, `onFailure: "silent"`, `maxInputBytes` je Event aus argv (`claude-code <Event>`); `PreCompact` geht als `compaction-instructions` (Klartext), `additionalContext` als `add-context` hinaus (`UserPromptSubmit`: `prompt-input`, `PostToolBatch`: `tool-batch-result`; k18, mechanism, *TS-Entry*) |
| `src/log.ts`, `core.ts`, `compact.ts`, `restore.ts` | Port der früheren Python-Bibliothek `lib/ruler/` (entfernt mit k10) mit gleichem Verhalten; Log und Markierung sind unter POSIX byteweise, was Python schrieb (eine Session kann mitten drin per Auto-Update wechseln) |
| `src/compat.ts` | Python-Semantik, an der Dateien und Ausgaben hängen: `posixpath`, `json.dumps` mit `ensure_ascii`, `str.strip`/`\s`, `round(x, 3)`, Sortierung nach Codepoint |
| `src/handlers.ts` | Verteilung als reine Funktion: Payload, Umgebung, Uhr und Schlaf rein, Ausgabe raus (nichts, `PreCompact`-Block, `additionalContext`) |
| `src/*.test.ts`, `src/testlib.ts` | `bun test`: Port der früheren Python-Suite (`t/test_*.py`, entfernt mit k10) und der Replays; `entry.test.ts` prüft den Entry über `main()` und `dist/hook.js` direkt auf Bun; `starter.test.ts` prüft `hooks.json`, Wrapper und Launcher als Prozesse, mit einem Slot von Hand unter einem Scratch-`GETTY_HOME`. `check-remeasure.test.ts` prüft, dass fehlendes Python ein lauter Fehler ist, nicht ein Überspringen. `check-starters.test.ts` prüft Renderer und Schemaprüfung von `check-starters.ts` ohne Netz. Der Paritätslauf gegen `lib/ruler` lief bis k10: 399 von 399 Ausgaben gleich |
| `t/fixtures/` | aufgezeichnete Hook-Payloads (Stufe 0, Messungen); nur lesen |
| `dist/hook.js` | committetes Bundle aus `bun build --target=bun`, SDK eingebunden |
| `docs/design.md`, `docs/design/` | dieses Design: Einstieg, Mechanismus, Messungen |
| `.claude/rules/` | Wegweiser mit `paths:` auf die Teile des Designs |
| `.claude/skills/ruler-remeasure/` | Messung interaktiv wiederholen (Entwickler-Skill, nicht Teil des Plugins) |
| `README.md` | Einstieg für Tester: was ruler tut und für wen, Installation, erster Lauf, Links auf die Nutzer-Doku; Abschnitt „Keep the core small“ |
| `docs/install.md`, `docs/how-it-works.md`, `docs/development.md` | Doku auf Englisch, aus dem README ausgelagert (k20): Voraussetzungen, Checkout, Bun-Download, Windows, Fehlersuche; was ruler garantiert und was nicht (Warum, Abdeckung, Hooks, Grenzen); Tests und CI für Entwickler |

## Erfolgskriterium

Nach jeder Compaction steht jede Kerndatei in ihrer aktuellen Fassung im Kontext, keine
doppelt (Ausnahme: der Ersatzfall bei gescheiterter Prüfung), und die Zusammenfassung
enthält keine Kopie ihres Inhalts.

## Offen

- **Name.** Es gibt ein bekanntes Projekt `ruler` (intellectronica/ruler, npm, ~2.900 Sterne), das
  Regeln an mehrere Coding-Agenten verteilt — thematisch nah. Als `ruler@getty` im
  Marketplace eindeutig, bei Suche und Repo-Namen verwechselbar.
- **ruler sieht nur, was `InstructionsLoaded` meldet.** Die fünf Fälle unter *Problem,
  belegt* stammen aus Transkripten ohne Aufzeichnungs-Hook und lassen sich nicht auf
  Zuruf wiederholen. Ob Claude Code in solchen Fällen trotzdem `compact` meldet — ruler
  den Fehlbestand dann also nicht bemerkt —, ist ungeklärt. Messung 1 zeigt, dass Meldung
  und Kontext zeitlich auseinanderfallen können.
- **Interaktive Session.** Nur `/compact` ist interaktiv gemessen (Messung 7). Auto-
  Compaction, Fehlbestand, `/clear` und `/resume` innerhalb einer Session nicht; der
  Ersatz von der Platte fängt ein leeres Log auf.
- **`PreCompact`-stdout ist dokumentiert** (Baustein 2): hooks.md auf code.claude.com/docs,
  abgerufen 2026-11-30 (Stand Claude Code 2.1.332), nennt stdout bei `exit 0` als
  Anweisungen für die Zusammenfassung. Bis dahin war das Verhalten nur gemessen (Messung 4).
- **SDK 0.2.1.** Der TS-Entry schreibt seit k18 den `PreCompact`-Block (N1) und
  `additionalContext` auf `PostToolBatch` (N2) über den Codec von agent-bun-runtime 0.2.1
  (mechanism, *TS-Entry*); geprüft mit `bun test` gegen die aufgezeichneten Sessions und
  in echten Sessions gemessen (Messung 9, k19: 2026-12-01, Claude Code 2.1.333,
  `claude -p`, Modell `claude-haiku-5-5`, Linux x64, SDK aus dem Tarball von agent-bun-runtime `6268b96`, dem Stand von 0.2.1 vor dem Release). Dort kam der
  Block bei `/compact` an, und die Zusammenfassung enthielt keinen Marker des Kerns (eine
  Zusammenfassung je Lauf, zwei Läufe); bei erzwungenem Fehlbestand reichte
  `PostToolBatch` nach dem Tool-Batch im selben Turn nach, genau einmal, im gesunden Lauf
  nichts. Die Gegenprobe ohne Block ist Messung 8 (0.2.0: alle Marker in der
  Zusammenfassung, Nachreichen erst beim nächsten Prompt); unter 2.1.333 lief keine.
  Nicht gemessen: interaktive Session, Auto-Compaction mitten im Turn, Windows. 0.11.0
  lief auf agent-bun-runtime 0.3.0 von npm, seit k24 auf 0.3.3, seit k30 auf 0.3.4 (SDK
  unverändert); deren Codec ist nur mit `bun test` und der Konformitätssuite des SDK
  geprüft, Messung 9 ist auf keiner der beiden wiederholt.
- **Auf Bun geklärt (Messung 8, `claude -p`, Linux).** Hook-Zeiten über Wrapper und
  `run-ready` 19–24 ms, der Vorfilter ohne `pending` 0,9 ms; Markierung und zweites
  Ereignis halten; die stderr-Zeilen von `run-ready` ohne Slot und von `silent` erscheinen
  nicht in der Ausgabe von `claude -p`; eine Compaction vor dem ersten `ensure` bleibt
  folgenlos (ruler untätig); ohne `SessionEnd` wächst das Log beim `--resume` nur um die
  neuen Meldungen, `prune` räumt auf. Block und Nachreichen über 0.2.1: Messung 9 (oben,
  *SDK 0.2.1*). Offen bleibt der interaktive Lauf auf Bun.
- **Windows ungeprüft.** Auf Windows startet Claude Code `hooks/ruler.exe` und
  `hooks/getty-bun.exe` (winlaunch, k11: `powershell -File …\getty-bun.ps1`, für ruler
  mit `exitcode 0`); in einer echten Claude-Code-Session lief nichts davon unter Windows.
  Die CI (Job `test` auf `windows-latest`, seit 2026-12-05) startet weder Claude Code noch
  `hooks/*.exe`; sie prüft die Suite auf Bun und die Konformitätssuite über `getty-bun.ps1`
  (Windows PowerShell 5.1 und PowerShell 7). Dazu der
  TS-Port: `src/log.ts` hängt mit `openSync(path, "a")` an; ob Bun das unter Windows auf
  `FILE_APPEND_DATA` abbildet (was die Python-Version per `CreateFileW` erzwang, damit
  parallele `InstructionsLoaded` sich nicht überschreiben), ist nicht nachgelesen; der
  Test „concurrent appends keep every line“ (`src/log.test.ts`, 8 Prozesse, 400 Zeilen)
  läuft in dieser CI auch unter Windows. Ebenso
  nähert `key()` in `src/core.ts` (`toLowerCase` statt `LCMapStringEx`) Python nur an;
  `join`, `normpath` und `dirname` in `src/compat.ts` sind seit der Windows-Sichtung (2026-12-05,
  PR #3, `windows-latest`) ein Port von CPython 3.13 `ntpath` (`node:path.win32.join` löste
  `@~/x` und `@C:\x` nicht auf: es setzt bei einem absoluten Teil nicht neu an), `abspath`
  nutzt weiter `win32.resolve`. Die Markierung schrieb Python im
  Textmodus, unter Windows also `0\r\n`, `src/log.ts` immer `0\n`; gelesen wird beides.
  0.11.0 erscheint ohne Lauf in einer echten Session unter Windows (Entscheidung
  2026-12-06); der Lauf steht aus. Reicht `"a"` nicht, `CreateFileW` über `bun:ffi`. Was ein Hook dort kostet (ein PowerShell-Start je Hook mit `pending`), ist
  ebenfalls nicht gemessen.
