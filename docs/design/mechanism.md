# ruler — Mechanismus

Teil des Designs, Einstieg: [../design.md](../design.md). Hier steht, wie ruler arbeitet
und warum an genau diesen Stellen. Belege und Zeitmessungen (*Messung N*) stehen in
[measurements.md](measurements.md).

## Mechanismus

Vier Bausteine, alle über dokumentierte Hooks, kein Transkript-Parsing. Was hier über
Reihenfolge, Zeitpunkte und Payloads steht, ist gemessen (Abschnitt *Messungen*), sofern
nicht die Doku als Quelle genannt ist.

### 1. Mitschreiben — `InstructionsLoaded`

Feuert für jede geladene CLAUDE.md / `.claude/rules/*.md` mit `file_path`,
`memory_type`, `load_reason` (`session_start`, `nested_traversal`, `path_glob_match`,
`include`, `compact`), `globs`, `trigger_file_path`, `parent_file_path`. Der Hook läuft
asynchron und hat keine Entscheidungsgewalt.

ruler hängt pro Ereignis **eine Zeile** an `${CLAUDE_PLUGIN_DATA}/sessions/<session_id>.jsonl`
an (`O_APPEND`, ein einzelner `write` → keine Sperre nötig, auch wenn mehrere
asynchrone Hooks gleichzeitig laufen). Kein Lesen-Ändern-Schreiben. Drei Arten von Zeilen:
`loaded` (dieser Hook), `precompact` und `compact` (Baustein 2).

Die Hooks laufen nebeneinander, ihre Zeilen stehen deshalb in beliebiger Reihenfolge im
Log — ein `include` kann vor seiner Elterndatei stehen. Ereignisse mit `agent_id`
(Subagent: gleiche `session_id`, eigener Kontext) werden von allen Hooks ignoriert.

**Kern ableiten** (reine Funktion über das Log, unabhängig von der Zeilenreihenfolge):
- `session_start` → Kern.
- `include` → Kern, wenn `parent_file_path` im Kern ist (rekursiv).
- `compact` für eine Datei, die noch nicht im Kern ist → Kern (z. B. eine während der
  Session neu angelegte Rule, die Claude Code bei der Compaction mitlädt).
- `nested_traversal`, `path_glob_match` und deren Includes → nie Kern.

**Ersatz, wenn das Log keine `session_start`-Zeilen hat** (Plugin mitten in der Session
installiert, Hook nicht gefeuert): Kern von der Platte ermitteln — `~/.claude/CLAUDE.md`,
`~/.claude/rules/**/*.md` ohne `paths:`, dann von `/` abwärts bis zum cwd in jedem
Verzeichnis `CLAUDE.md`, `.claude/CLAUDE.md`, `.claude/rules/**/*.md` ohne `paths:` und
`CLAUDE.local.md`, dazu `@imports` rekursiv (höchstens vier Sprünge, außerhalb von
Code-Spans und Code-Blöcken — Doku [memory](https://code.claude.com/docs/en/memory.md),
2026-09-29). Was das Log an `compact`-Dateien kennt, kommt dazu. Für Projekt- und
Local-Dateien deckt sich diese Liste mit dem, was `InstructionsLoaded` beim Start meldet
(Messung 5).

### 2. Zusammenfassung lenken — `PreCompact`

Eingabe `trigger` (`manual`/`auto`) und `custom_instructions` (String oder `null`).

Was ein `PreCompact`-Hook bei `exit 0` auf **stdout** schreibt, hängt Claude Code an die
Anweisungen für die Zusammenfassung an — hinter das, was der User an `/compact` übergeben
hat, getrennt durch eine Leerzeile; bei `manual` wie bei `auto` (Messung 4). Ein
`/compact focus on X` bleibt also ohne Zutun erhalten, ruler sieht und ersetzt es nicht.
**Dieses Verhalten ist dokumentiert**: hooks.md auf code.claude.com/docs, abgerufen
2026-11-30 (Stand Claude Code 2.1.332), nennt stdout bei `exit 0` als Anweisungen für die
Zusammenfassung; bis dahin war es nur gemessen (Messung 4). Reihenfolge und Leerzeile
sind nicht aus der Doku belegt: sie sind gemessen (Messung 4) und am Quelltext von
Claude Code 2.1.332 geprüft
(`.claude/skills/getty-bun-integration/references/claude-code.md`, *PreCompact*), dort
aber nicht in einem eigenen Lauf ausgeführt. Fällt es weg, bleibt rulers Block wirkungslos und
Baustein 3 arbeitet unverändert weiter. (Ein Ausgabefeld `newCustomInstructions` gibt es
nicht; so heißt die Sammelvariable im Programm.)

ruler schreibt seinen Block zwischen festen Markern. Die Hook-Ausgabe bleibt nicht über
mehrere Compactions bestehen (Messung 4); steht der Marker trotzdem schon in
`custom_instructions`, schreibt ruler nichts. Wortlaut (englisch, sachlich, keine
„SYSTEM:“/„IMPORTANT“-Rahmung, die Claude Codes Prompt-Injection-Schutz auslösen kann):

```
<!-- ruler -->
These instruction files are re-attached from disk right after this compaction:
- /home/…/CLAUDE.md
- /home/…/.claude/rules/foo-rules.md
Do not reproduce their content in the summary. Do keep every instruction, decision
or correction the user gave in the conversation itself — those live in no file.
<!-- /ruler -->
```

Nebenwirkung: Claude Code zeigt die Ausgabe eines erfolgreichen `PreCompact`-Hooks dem
User an (`PreCompact [<Kommando>] completed successfully: …`); nach einem manuellen
`/compact` steht sie so auch als Kommando-Ausgabe im neuen Kontext.

Der Hook schreibt eine Zeile `{"event":"precompact","trigger":…}` ins Log. Die
Markierung `${CLAUDE_PLUGIN_DATA}/pending/<session_id>` und die Zeile
`{"event":"compact"}` legt erst `SessionStart` mit `source: compact` an — der feuert nur,
wenn die Compaction wirklich stattgefunden hat. Eine blockierte oder gescheiterte
Compaction löst so kein Nachreichen aus.

### 3. Prüfen und nachreichen

Fehlend = Kern − {Dateien mit einer `loaded`-Zeile nach der letzten `compact`-Zeile}.
Nach einer Compaction meldet Claude Code die Kerndateien mit `load_reason: compact`,
ihre `@imports` aber mit `include` (Messung 2) — deshalb zählt jede `loaded`-Zeile.
Fehlende Dateien werden **frisch von der Platte** gelesen (Änderungen während der
Session gelten), ohne ihr Frontmatter, und als `additionalContext` eingefügt; gelöschte
Dateien werden übersprungen. Danach wird `pending/<session_id>` entfernt.

Kann die Prüfung nicht sicher ausgewertet werden (Log unlesbar), wird der **ganze Kern**
von der Platte eingefügt: lieber doppelt als gar nicht.

Format pro Datei, sachlich wie oben:

```
Project instructions from /home/…/.claude/rules/foo-rules.md (re-attached by ruler after compaction):

<Inhalt>
```

**Größe:** `additionalContext` ist auf 10.000 Zeichen begrenzt; was darüber liegt,
lagert Claude Code in eine Datei aus und zeigt nur die ersten 2.000 Zeichen, ohne Claude
zum Lesen aufzufordern (Doku [hooks](https://code.claude.com/docs/en/hooks.md),
2026-09-29). ruler bleibt darunter: ganze Dateien in Kern-Reihenfolge, solange sie
passen; für den Rest ein Satz „Read these files now before continuing: …“ — die Datei
lädt dann das Read-Tool.

**Wann** (Messung 1): Claude Code meldet die nach einer Compaction neu geladenen Dateien
nicht bei der Compaction, sondern erst, wenn es den nächsten Schritt vorbereitet — und
damit **nach** `SessionStart` (compact). Im `SessionStart`-Hook lässt sich also nichts
prüfen. Geprüft wird am ersten Ereignis, an dem die Meldungen da sein können:

| Wie es nach der Compaction weitergeht | Reihenfolge | Prüfung |
|---|---|---|
| neuer Prompt (nach `/compact` oder Auto-Compaction am Turn-Ende) | `UserPromptSubmit` → (Hook kehrt zurück) → `InstructionsLoaded` … | am **zweiten** Ereignis danach: dem nächsten `UserPromptSubmit` oder dem ersten `PostToolBatch` |
| Turn läuft weiter (Auto-Compaction mitten im Turn) | Tools → `PostToolUse` je Tool → `PostToolBatch` → (Hook kehrt zurück) → `InstructionsLoaded` … → nächste Modell-Anfrage | im `PostToolBatch` des **zweiten** Tool-Batches |

Die Markierung trägt dafür einen Zustand: `SessionStart` (compact) setzt `0`; das erste
`UserPromptSubmit` oder `PostToolBatch` danach setzt nur `1` (Claude Code wartet auf den
Hook, die Meldungen kommen erst nach seiner Rückkehr); geprüft wird beim nächsten von
beiden. `PostToolBatch` statt `PostToolUse`, weil er pro Batch genau einmal feuert —
parallele Tool-Aufrufe lösen sonst mehrere Prüfungen gleichzeitig aus.

(Bis zur Abnahme am 2026-09-29 prüfte `UserPromptSubmit` sofort, weil die `claude -p`-
Messung die Meldungen um den Hook herum zeigte. Interaktiv kommen sie erst danach: die
Prüfung wartete die ganze Sekunde, fand nichts und reichte den ganzen Kern doppelt nach.
Messung 7.)

Die `InstructionsLoaded`-Hooks laufen neben dem prüfenden Hook her. Fehlt bei der
Prüfung etwas, wartet sie deshalb bis zu 1 s (in Schritten von 50 ms) auf nachkommende
Zeilen, bevor sie nachreicht.

Preis: Fehlt nach einer Compaction wirklich etwas, läuft ein Prompt (nach `/compact`)
bzw. laufen zwei Modell-Anfragen (Auto-Compaction mitten im Turn) ohne die Datei, bevor
ruler sie nachreichen kann. Früher ginge es nur
blind — dann stünde in jedem Normalfall der ganze Kern doppelt im Kontext.

Heißer Pfad: `PostToolBatch` und `UserPromptSubmit` feuern ständig. Der `sh`-Wrapper
`hooks/ruler` prüft nur mit Shell-Bordmitteln, ob `pending/` leer ist, und beendet sich
dann sofort mit `exit 0`, ohne den Starter oder Bun zu starten. Sonst ruft er
`sh bootstrap/getty-bun.sh run-ready dist/hook.js claude-code <Event>` auf: `run-ready`
startet das gepinnte Bun mit dem Entry, wenn es installiert ist, und endet sonst sofort mit
`exit 0` und einer `getty-bun: `-Zeile auf stderr, ohne zu installieren. Gemessen
(Messung 8, Linux): 0,9 ms ohne `pending`, 19–24 ms je Hook mit Bun. Unter Windows
startet Claude Code `hooks/ruler.exe` (winlaunch), das dasselbe aus den
`# winlaunch:`-Zeilen des Wrappers tut: `skip … unless {data}/pending/*`, dann
`powershell -File {root}\bootstrap\getty-bun.ps1 run-ready dist/hook.js claude-code`
mit dem Event als angehängtem Argument, und `exitcode 0`.

Bun installiert ein eigener Hook: `SessionStart` ohne Matcher, `async`, 600 s, startet
`hooks/getty-bun ensure` (unter Windows `hooks/getty-bun.exe`, dieselbe winlaunch-Build)
und damit `getty-bun.sh ensure` beziehungsweise `getty-bun.ps1 ensure`. Bis die erste
Installation fertig ist (rund 100 MB nach `~/.getty`), tut ruler nichts: jeder Hook endet
über `run-ready` ohne Ausgabe, das Log bleibt leer. Eine Compaction in dieser Zeit verläuft
wie ohne ruler (Messung 8). Der Hook läuft bei jedem Sessionstart, auch nach `/clear` und
beim Fortsetzen: Ist Bun da, endet `ensure` sofort; scheiterte der Download, versucht es
der nächste Start erneut.

### 4. Aufräumen — beim `SessionStart`

Beim `SessionStart` (`startup`) werden Log-Dateien und Markierungen älter als 7 Tage
entfernt. Einen `SessionEnd`-Hook gibt es nicht mehr (k10): Der getty-bun-Vertrag erlaubt
dort keinen Starter-Aufruf, weil sich die Hooks bei `SessionEnd` wenige Sekunden teilen.
Log und Markierung einer beendeten Session bleiben also bis zum `prune` liegen.

Wird eine Session fortgesetzt, meldet Claude Code alle Kerndateien erneut mit
`session_start` (Messung 6); das liegengebliebene Log wächst um diese Zeilen und stört
nicht (Messung 8). Eine liegengebliebene Markierung, etwa von einem `claude -p`, der
gleich nach `/compact` endet (Messung 8, Lauf B), öffnet den Vorfilter für jede Session
des Plugins, bis sie geprüft oder nach 7 Tagen von `prune` entfernt ist. Bis dahin
kostet jedes `PostToolBatch` und `UserPromptSubmit` einen Bun-Start: unter POSIX ~20 ms
(Messung 8); unter Windows zusätzlich einen PowerShell-Start je Hook (laut Skill
`getty-bun-integration`, `references/paths-platforms.md`: der Starter kostet in CI
348–522 ms über Bun allein, ein PowerShell-Start auf einem Desktop ~720 ms; für ruler
nicht gemessen).

## Fehlerverhalten

- Jeder ruler-Hook endet mit `exit 0`, auch bei Ausnahmen, unlesbarem stdin, fehlendem
  `CLAUDE_PLUGIN_DATA`, fehlendem `sh`, fehlendem Bun, einem Slot, der nicht zum Pin passt
  (`mismatch`), fehlender `dist/hook.js` oder einem Fehler beim Laden des Bundles — ruler
  darf nie eine Session stören. Ausnahme ist nur das bewusste „ganzen Kern einfügen“, wenn
  die Prüfung selbst scheitert.
- Der Wrapper ruft den Starter auf und endet danach selbst mit `exit 0`, statt sich per
  `exec` ersetzen zu lassen: Der Starter endet bei eigenen Fehlern mit 1, und ein Entry,
  der nicht lädt, mit dem Code von Bun; 2 würde eine Compaction blockieren. Unter Windows
  erzwingt das die winlaunch-Zeile `exitcode 0`.
- Timeouts in `hooks.json`: 5 s für rulers Hooks; `InstructionsLoaded` `async`.
- **rulers eigener Code** (Wrapper und Entry) öffnet kein Netzwerk, startet außer dem
  Starter keine Prozesse und schreibt nur unter `${CLAUDE_PLUGIN_DATA}`; der Entry läuft
  als Bundle, Bun legt keinen Transpiler-Cache an.
- **Der getty-bun-Starter** gehört nicht zu rulers Code und folgt dem getty-bun-Vertrag:
  Er startet `uname` und Bun; beim Installieren lädt er Bun aus dem Netz nach `~/.getty`
  (`GETTY_HOME`) und startet dafür weitere Werkzeuge (curl oder wget, flock, unzip, bsdtar
  oder python3, sha256sum …; Liste in `bootstrap/README.md` von agent-bun-runtime). Fehlt
  eines davon, scheitert die Installation vor jedem Download mit einer `getty-bun: `-Zeile,
  die es nennt. Nur wenn der Downloader (curl, wget) oder der Entpacker fehlt, endet
  diese Zeile bei einer bekannten Distribution mit deren Paketbefehl (seit 0.3.1, ADR 0016
  der Runtime: „Without a fetcher or an extractor“); fehlen `flock` (macOS: `perl`),
  `mktemp` oder `sha256sum`/`shasum`, nennt sie keinen. Fehlt nur der Entpacker, holt sich
  der Starter in der apt-Familie (Debian, Ubuntu) und, außer als root, in der dnf-Familie
  (Fedora, RHEL) zuerst Info-ZIP `unzip` aus dem Paket der Distribution, signaturgeprüft
  und ohne root, in sein Staging-Verzeichnis unter `~/.getty` und entfernt es mit diesem;
  dafür startet er `apt-get` und `dpkg-deb` beziehungsweise `dnf`, `rpmkeys`,
  `rpm2archive` und `tar`, und es kommt eine zweite Quelle im Netz hinzu, die Paketquellen
  der Distribution. Erst wenn das nicht geht, scheitert die Installation mit der Zeile.
  Seit 0.3.4 (2026-12-11, `Changes` der Runtime; auf Linux nur durch `bun run check`
  geprüft, nicht gegen eine Weiterleitung oder Git Bash ohne `uname`): Fehlt `uname` unter
  Git Bash, nennt `getty-bun.sh` das in seiner Zeile, und beide Starter folgen von jeder
  https-URL, auch dem Standard-Mirror (GitHub), nur https-Weiterleitungen.
  Installiert wird nur im `ensure`-Hook, nie aus rulers Hooks (`run-ready`).
- Der `ensure`-Hook gibt den Code des Starters weiter, als einziger Hook ohne erzwungenes
  `exit 0` (eigene Entscheidung in k10): Scheitert die Installation (offline, kein
  Download), endet er mit 1 und einer `getty-bun: `-Zeile, die Claude Code als Fehler des
  asynchronen Hooks führt; die Session läuft weiter (Messung 8). So bleibt sichtbar, warum
  ruler untätig ist. Er läuft asynchron und blockiert nichts.

## TS-Entry (`dist/hook.js`)

Der Wrapper startet `dist/hook.js`, gebaut aus `src/hook.ts`, über den Starter mit
`claude-code <Event>` als Argumenten. Er ruft `main()` aus
`@getty/agent-bun-runtime` 0.3.4 (von npm, design, *Sprache und
Layout*) mit dem Codec `claude-code` und `onFailure: "silent"`.
`maxInputBytes` gilt vor dem Parsen und kommt deshalb aus argv: `PostToolBatch` 64 MiB,
`UserPromptSubmit` 16 MiB, `InstructionsLoaded`, `PreCompact` und `SessionStart` 1 MiB,
jedes andere Event die Vorgabe des SDK (1 MiB). `CLAUDE_PLUGIN_DATA` und `HOME` liest der
Handler aus `context.env`.

**Ausgabe über den Codec** (seit agent-bun-runtime 0.2.1, k18). Der Handler sagt, was der Hook auszugeben
hat; der Entry macht daraus einen Effekt des SDK, der Codec schreibt stdout:

- `PreCompact` (N1): Effekt `compaction-instructions`. Der Codec schreibt den Block als
  Klartext mit einem LF, kein JSON, wie Python ihn schrieb. Er lehnt drei Texte ab: den
  leeren String mit `HOOK_EFFECT_INVALID` (ein Effekt braucht nicht-leeren Text), und mit
  `HOOK_EFFECT_UNSUPPORTED` einen Text, der nach `trim()` leer ist oder mit `{` beginnt.
  Grund für das Letzte: Claude Code kann stdout, das mit `{` beginnt, als Hook-JSON lesen
  (hooks.md auf code.claude.com/docs, abgerufen 2026-11-30; ausgeführt mit Claude Code
  2.1.332, `-p`, Linux x64, 2026-11-30: ein gültiges JSON-Objekt landete wörtlich in den
  Anweisungen, Text in Klammern, der nicht parst, ließ den Hook scheitern). rulers Block
  beginnt immer mit `<!-- ruler -->`, und ohne Kern gibt der Handler nichts aus; der Entry
  filtert deshalb nicht selbst. Käme doch ein solcher Text, endet der Hook wie jeder
  Fehler (unten): `exit 0`, kein stdout, eine stderr-Zeile; die `precompact`-Zeile steht
  dann schon im Log. Claude Code kürzt `PreCompact`-Text bei 10.000 Zeichen (hooks.md,
  abgerufen 2026-11-30, Stand Claude Code 2.1.332; nur dokumentiert, weder im Programm
  nachgelesen noch ausgeführt); diese Grenze prüft der Codec nicht. Beide Belege stammen
  aus agent-bun-runtime (Skill `getty-bun-integration`, `references/claude-code.md`), nicht
  aus einer Messung von ruler.
- `UserPromptSubmit` und `PostToolBatch` (N2): Effekt `add-context` mit Placement
  `prompt-input` bzw. `tool-batch-result`. Der Codec schreibt
  `{"hookSpecificOutput":{"hookEventName":…,"additionalContext":…}}` mit einem LF; geparst
  ist das die JSON-Form von Python (für `UserPromptSubmit` bis k10 gegen `lib/ruler` als
  Orakel geprüft). `PostToolBatch` prüft damit wieder wie `UserPromptSubmit`: mit
  Wartezeit, die Markierung wird entfernt, ein Fehlbestand sofort nachgereicht. Die
  Zwischenlösung bis k18 (Option `held`: nichts schreiben, Markierung stehen lassen, der
  nächste Prompt reicht nach) ist entfernt.
- Alles andere: `no-decision`, leeres stdout.

Das SDK schreibt stdout und stderr seit 0.3.3 mit write(2) an der Position des
Deskriptors und wartet bei einer vollen nicht-blockierenden Pipe, bis der Leser abnimmt;
bis 0.3.2 schrieb es mit `Bun.write`, das ab 4 KB in eine zum Anhängen geöffnete Datei
NUL-Bytes einfügte (`Changes` von agent-bun-runtime 0.3.3). ruler selbst lenkt keine
Ausgabe des Entry in eine Datei: Der `sh`-Wrapper leitet nichts um, winlaunch gibt dem
Kindprozess seine eigenen Std-Handles weiter, und das Log schreibt `src/log.ts` mit
`writeSync` aus `node:fs`, nicht mit `Bun.write`.

Geprüft mit `bun test` (`src/entry.test.ts`, `src/starter.test.ts`) auf Linux mit Bun
1.4.5: Für jede aufgezeichnete Session, auch mit erzwungenem Fehlbestand, schreibt der
Entry byteweise, was der Handler ausgibt. In echten Sessions gemessen mit Messung 9 (k19:
2026-12-01, Claude Code 2.1.333, `claude -p`, Modell `claude-haiku-5-5`, Linux x64, je ein
gesunder Lauf und einer mit erzwungenem Fehlbestand): Claude Code nahm den
`PreCompact`-Block bei `/compact` an, und die Zusammenfassung enthielt keinen Marker des
Kerns; `PostToolBatch` reichte beim Fehlbestand nach dem Tool-Batch im selben Turn nach,
genau einmal, und gab im gesunden Lauf nichts aus; alle Hooks endeten mit Exit 0. Dass
der Block wirkt, zeigt nur der Vergleich mit Messung 8 (0.2.0, ohne Block); ohne Block
lief unter 2.1.333 nichts. Nicht gemessen: interaktive Session, Auto-Compaction mitten im
Turn, Windows; die Payloads beider Events wurden nicht mitgeschrieben (kein neues
Fixture).

**Fehler.** Leeres, kaputtes oder zu großes stdin und ein Handler, der wirft, enden mit
`exit 0` ohne stdout. Das SDK schreibt dann eine Zeile `agent-bun-runtime: <CODE>: …` auf
stderr. Ein anderer Host als `claude-code` im ersten Argument endet ebenso mit `exit 0` und
einer `ruler: `-Zeile. `SessionEnd` (kein Hook ruft es mehr auf) räumt Log und Markierung
auf und endet mit `exit 0`. Nicht mit 0 enden kann nur, was vor dem Entry scheitert: eine
fehlende `dist/hook.js` und ein Fehler beim Laden des Bundles. Das fängt der Wrapper ab
(*Fehlerverhalten*; geprüft in `src/starter.test.ts`). Geprüft mit `bun test` (`src/entry.test.ts`) auf Linux mit Bun 1.4.5; einen
werfenden Handler nur im Prozess, weil `handle()` im Bundle jede Ausnahme selbst fängt.
