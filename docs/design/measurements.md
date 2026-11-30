# ruler — Messungen und Abnahme

Teil des Designs, Einstieg: [../design.md](../design.md). Hier stehen die Messungen
(mit Datum und Claude-Code-Version), aus denen [mechanism.md](mechanism.md) folgt, und die
Abnahmen. Die Payloads liegen in `t/fixtures/`; wie man eine Messung wiederholt, steht im
Skill `ruler-remeasure`.

## Messungen

2026-09-29, Claude Code 2.1.284, `claude -p` mit `--input-format stream-json` (ein
Prompt nach dem anderen), Modell `claude-haiku-4-5`. Wegwerf-Projekt mit CLAUDE.md samt
einem `@import`, je einer Rule mit und ohne `paths:`, einer verschachtelten CLAUDE.md;
für Messung 5 zusätzlich CLAUDE.md und Rule im Elternverzeichnis, `CLAUDE.local.md` und
eine Rule in einem Unterverzeichnis von `.claude/rules/`. Aufzeichnungs-Hook auf allen
beteiligten Ereignissen; Auto-Compaction provoziert mit
`CLAUDE_CODE_AUTO_COMPACT_WINDOW=100000` und `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=40`.
Sieben Compactions ohne, vier mit geladenem Plugin; nach neun davon lief die Session
weiter. Kleine Stichprobe, ein Modell. Die Payloads liegen in `t/fixtures/`.

1. **Reihenfolge.** `PreCompact` → (Zusammenfassung, 20–40 s) → `SessionStart`
   (compact) → `PostCompact` (35–155 ms später) → … → `InstructionsLoaded` (compact).
   Die `compact`-Meldungen kamen nie vor `SessionStart`: nach `/compact` erst mit dem
   nächsten Prompt, ihre Hooks starteten zwischen 250 ms vor und 20 ms nach dessen
   `UserPromptSubmit`-Hook; nach einer Auto-Compaction mitten im Turn erst nach dem
   ersten Tool-Batch, und zwar nach der Rückkehr seiner Hooks (`PostToolUse` künstlich
   um 1,5 s, `PostToolBatch` um 0,7 s verzögert: die Meldungen folgten 50–70 ms nach dem
   Ende). Endet die Session direkt nach der Compaction, kommen sie gar nicht. Im Transkript steht der Anhang `instructions` dagegen schon an
   der Compaction-Grenze — die Meldung hinkt dem Kontext hinterher.
2. **Vollständigkeit.** `InstructionsLoaded` (compact) kam nach allen neun Compactions,
   nach denen die Session weiterlief, für jede Kerndatei; `@imports` kamen mit `load_reason: include` und `parent_file_path`.
   Rules mit `paths:` und verschachtelte CLAUDE.md kamen nur wieder, wenn danach eine
   passende Datei gelesen wurde.
3. **Obergrenze.** Nicht gemessen, aus der Doku übernommen (siehe Baustein 3).
4. **Anweisungen für die Zusammenfassung.** Die stdout-Ausgabe des `PreCompact`-Hooks
   wirkte bei `manual` und `auto` (ein vorgegebenes Wort stand am Anfang beider
   Zusammenfassungen). Sie blieb nicht bestehen: der zweite `PreCompact` derselben
   Session bekam als `custom_instructions` nur den Text des Users. Ohne Anweisung
   zu den Instruktionsdateien enthielten fünf von sechs Zusammenfassungen deren Inhalt.
   Mit rulers Block stand in keiner von vier Inhalt aus einer CLAUDE.md oder Rule; der
   Inhalt der importierten Datei stand in zweien — sie war in diesen Sessions auch mit
   dem Read-Tool gelesen worden und damit Teil des Gesprächs.
5. **Ersatz von der Platte.** Deckt sich für das Wegwerf-Projekt mit den
   `session_start`-Meldungen, einschließlich CLAUDE.md und `.claude/rules/` im
   Elternverzeichnis (Test `test_matches_what_claude_code_loaded_at_session_start`).
   Die User-Ebene (`~/.claude/CLAUDE.md`, `~/.claude/rules/`) kam im Aufbau nicht vor.
6. **Fortsetzen.** `--resume` meldet alle Kerndateien erneut mit `session_start` (zweimal
   hintereinander), vor und nach `SessionStart` (resume).
7. **Interaktiv** (2026-09-29, Claude Code 2.1.285, tmux, Haiku, ein Lauf). Nach `/compact`
   und dem nächsten Prompt meldete Claude Code alle Kerndateien mit `compact`/`include`,
   aber erst **nach** der Rückkehr des `UserPromptSubmit`-Hooks (Transkript: Prompt
   21:00:26,488; rulers Anhang +1,06 s = volle Wartezeit; die eigene `instructions`-
   Meldung +43 ms danach; Log-Zeilen 70–90 ms nach dem Anhang). Das Muster ist das von
   `PostToolBatch` in Messung 1; ob der Unterschied zu `claude -p` am Modus oder an der
   Version liegt, ist nicht getrennt. Nach der Korrektur (erstes Ereignis setzt nur die
   Markierung): kein Anhang, `pending/` leer, das Modell findet jede Datei einmal.

8. **Auf Bun** (2026-11-30, Claude Code 2.1.332, Bun 1.4.5, `@getty/agent-bun-runtime` 0.2.0,
   `claude -p` mit `--plugin-dir`, Modell `claude-haiku-5-5`, Linux x64). Aufbau: eigenes
   `HOME`, `XDG_*`, `TMPDIR`, `GETTY_HOME`, `BUN_INSTALL`; Kopie des Plugins (`git archive`
   von `d152f3d`), in der `hooks/ruler` der B5-Wrapper ist (`CLAUDE_PLUGIN_DATA`-Test und
   `pending/*`-Vorfilter wie heute, dann `sh bootstrap/getty-bun.sh run-ready dist/hook.js
   claude-code <Event>` ohne `exec`, dann `exit 0`), `bootstrap/` aus dem Skill
   `getty-bun-install` (`bun_version` 1.4.5), ein asynchroner `SessionStart`-Hook `ensure`
   (600 s), kein `SessionEnd`-Hook. Wegwerf-Projekt wie oben (CLAUDE.md mit `@import`, Rule
   mit und ohne `paths:`). Läufe: A bis D und F mit `--include-hook-events`
   (stream-json), E als reiner Textlauf. A: vier `-p`-Prozesse (Prompt, `/compact`, zwei
   Prompts, `--resume`), Bun nie vorhanden (`GETTY_BUN_MIRROR` auf ein leeres
   `file://`-Verzeichnis, `ensure` scheitert). B: dasselbe, Bun fehlt am Anfang, `ensure`
   lädt wirklich herunter. C, D, F: **ein** Prozess mit `--input-format stream-json`
   (Prompt mit Tool, `/compact`, Prompt mit Tool, Prompt), C mit Bun und gesunden
   Meldungen, D mit erzwungenem Fehlbestand (der Wrapper verwirft `InstructionsLoaded`
   mit `load_reason: compact`), F mit dem Python-Plugin von `d152f3d` als Gegenprobe.
   E: der Wrapper füttert dem Entry bei `InstructionsLoaded` kaputtes stdin. 20 Ergebnisse,
   zusammen 0,086 USD. Die Zeiten sind Wandzeit des Wrappers (zwei `date`-Aufrufe
   eingerechnet), also Wrapper, `getty-bun.sh`, Bun-Start und Entry.
   1. **Markierung und zweites Ereignis halten.** C: `SessionStart` (compact) setzt die
      Markierung, das erste Ereignis danach (`UserPromptSubmit`) ändert nur sie von 0 auf 1,
      das zweite (`PostToolBatch`) liest das Log (die Meldungen kamen mit dem
      `UserPromptSubmit`, wie in Messung 7), findet nichts fehlen und entfernt sie: kein
      Anhang, `pending/` leer, `ruler attachments: 0`. Hook-Zeiten mit Bun
      (Wrapper, ohne `pending`-Treffer nicht gezählt): `SessionStart` 20,6–22,6 ms,
      `InstructionsLoaded` 19,3–23,3 ms (zehn Aufrufe), `PreCompact` 23,0 ms,
      `UserPromptSubmit` 19,2 und 20,3 ms, `PostToolBatch` 22,9 und 23,5 ms. Der
      Vorfilter ohne `pending` kostet 0,9 ms je Aufruf (100 Aufrufe, 93 ms).
      Weit unter dem Zeitlimit von 5 s.
   2. **stderr bei Exit 0.** Zeilen von `silent` (`agent-bun-runtime: HOOK_INPUT_INVALID:
      stdin is not a JSON object`, E) und von `run-ready` ohne Slot (`getty-bun: Bun 1.4.5
      linux-x64 is not installed yet …; run-ready skipped dist/hook.js`, A, B) erscheinen
      **nicht** in der Ausgabe von `claude -p` (Text: nur die Antwort, stderr des Prozesses
      leer bis auf eine Stdin-Warnung von `claude`). Sie stehen im stream-json als
      `hook_response` (`stderr`, `exit_code` 0, `outcome: success`) und im Transkript als
      Anhang `hook_success` beziehungsweise `async_hook_response` mit `stderr` und
      `content: ''`. Ob das Modell sie sieht, ließ sich von hier nicht zeigen: der Anhang
      trägt keinen Inhalt. Der asynchrone `ensure` ohne Download endet mit Exit 1, das
      Transkript und der Stream melden `outcome: error`, die Session läuft weiter.
   3. **`UserPromptSubmit` kommt an.** D: Der Hook gab auf dem Codec
      `{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"…"}}`
      mit einem LF am Ende aus (365 Zeichen, parsbar). Claude Code nahm ihn an:
      `timeline.py` zeigt `RULER ATTACH UserPromptSubmit` mit `CLAUDE.md` und `always.md`,
      nicht mit der importierten `notes.md`. Der Anhang kostete **1030 ms** Wandzeit: die
      Wartezeit von 1 s für noch nicht gemeldete Dateien läuft wie bei Python.
   4. **Erste Compaction vor dem ersten `ensure`.** A (Bun fehlt die ganze Session): alle
      Hooks enden mit Exit 0 ohne stdout, jeweils mit der `getty-bun:`-Zeile, das
      Datenverzeichnis bleibt leer (kein Log, keine Markierung), `/compact` gelingt, die
      Folgeprompts antworten. B (echter Wettlauf): `PreCompact` und die `InstructionsLoaded`
      des Compact-Prozesses liefen 10 ms lang ohne Bun (übersprungen); der Slot war 3 s später
      fertig (`receipt.json`), das `SessionStart` (compact) 0,7 s danach lief schon mit Bun
      (21 ms) und schrieb als erste Zeile `compact`. Das Log hat dann keine `precompact`-
      Zeile; die Markierung wurde am zweiten Ereignis ohne Anhang entfernt. Ruler bleibt
      untätig, nichts geht kaputt.
   5. **`/compact` in `-p` heute.** `PreCompact` endet mit Exit 0 und schreibt **keinen
      Block** (N1): die Zusammenfassung in C und D enthielt `PINEAPPLE-1`, `-2` und `-3`,
      also auch die Kerndateien, die nie mit dem Read-Tool gelesen wurden; die
      Python-Gegenprobe F: kein Marker in der Zusammenfassung. In D (Fehlbestand): das
      erste Ereignis setzte die Markierung, das zweite (`PostToolBatch`) fand `CLAUDE.md`
      und `always.md` fehlend, gab nichts aus (Exit 0, stdout leer) und **ließ die Markierung
      stehen**, das nächste `UserPromptSubmit` reichte beide Dateien nach (1030 ms). Es gibt
      nirgends einen Block und keinen Exit 2. Was auf 0.2.1 wartet: der Block bei
      `PreCompact` (ohne ihn Kopien des Kerns in der Zusammenfassung) und die Ausgabe bei
      `PostToolBatch` (ohne sie kommt der Kern bei Auto-Compaction mitten im Turn erst mit
      dem nächsten Prompt).
   6. **Log ohne `SessionEnd`.** `--resume` mit liegengebliebenem Log (A, B: zwei bis drei
      Resumes je Session) lief jedes Mal mit Exit 0, richtiger Antwort und ohne
      zusätzliche Ausgabe; das Log wächst je Resume um die `session_start`-Zeilen, die
      Markierung überlebt den Prozess und wird im nächsten Prozess abgearbeitet (B).
      Aufräumen bleibt dem `prune` bei `SessionStart`.
   Nicht gemessen: interaktiver Lauf in tmux (er zeigt zu Hook-Zeiten und Anhang nichts,
   was `-p` nicht zeigt; offen bleiben Auto-Compaction und Fehlbestand interaktiv), kein
   neues Fixture (keine neue Payload-Form). Nur Linux x64.

## Stufen

Alle Stufen sind erledigt (2026-09-29); die Messungen sind das Ergebnis von Stufe 0.

- **Stufe 0** — Aufzeichnungs-Hook, Reihenfolge, Vollständigkeit, Obergrenze,
  `custom_instructions`, Ersatz von der Platte festnageln; Payloads → `t/fixtures/`.
- **Stufe 1** — Mitschreiben, Kern ableiten, Aufräumen (Bausteine 1 und 4).
- **Stufe 2** — `PreCompact` (Baustein 2).
- **Stufe 3** — Prüfen und nachreichen (Baustein 3), Größenobergrenze, Ersatz „ganzer Kern“.

## Stufe 4 — Live-Abnahme, README, Marketplace

Wiederholung des Stufe-0-Aufbaus mit installiertem Plugin: nach jeder Compaction sind
alle Kerndateien im Kontext, keine doppelt (außer im dokumentierten Ersatzfall).
Die Hinweise „Keep the core small“ stehen im README.

**Abnahme 2026-09-29** (`claude -p --plugin-dir`, je eine Auto- und eine manuelle
Compaction pro Lauf):

- Plugin unverändert: nach beiden Compactions meldet `InstructionsLoaded` alle sieben
  Kerndateien, ruler hängt nichts an, und das Modell findet auf Nachfrage jede einmal
  in seinem Kontext; Zusammenfassungen wie in Messung 4; Datenverzeichnis nach
  `SessionEnd` leer.
- Fehlbestand erzwungen (Kopie des Plugins, deren `InstructionsLoaded`-Hook
  `load_reason: compact` nicht mitschreibt): ruler reicht die sechs betroffenen Dateien
  nach — nach der Auto-Compaction am zweiten `PostToolBatch`, nach `/compact` am
  `UserPromptSubmit` (vor der Korrektur aus Messung 7; jetzt am zweiten Ereignis); der per `include` gemeldete Import wird nicht nachgereicht.

README steht. Im Marketplace eingetragen am 2026-09-29, nur für Claude Code.

**Interaktive Abnahme 2026-09-29** (2.1.285): fand den Fehler aus Messung 7; nach der
Korrektur nach `/compact` und zwei weiteren Prompts nichts nachgereicht, alle drei
Kerndateien einmal im Kontext, Datenverzeichnis nach `SessionEnd` leer. Nicht
interaktiv wiederholt: Fehlbestand und Auto-Compaction mitten im Turn (durch Unit-Tests
gegen die `claude -p`-Fixtures gedeckt).

