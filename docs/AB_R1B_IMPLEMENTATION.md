# AB-R1B — Deterministic Battle Simulator

**Status:** Implementiert auf `codex/ab-r1b-deterministic-battle`, zur Prüfung in PR #39.<br>
**Basis:** aktuelles `origin/main` auf `8005d38` (Merge PR #38), mit AB-R1A aus PR #37 (`db8d6e3`).<br>
**Umfang:** Headless PvE-/Echo-Kampfkern und Build-Snapshot-Resolver; keine FPS-, UI-, Save- oder Toolchain-Änderung.

## Modulgrenzen und Inhalt

- `autobattler/inventory/` bleibt die alleinige Wahrheit für R1A-Geometrie, Placement, Rotation und Staging.
- `autobattler/content/` registriert pro `contentVersion` genau eine passende Kampfdefinition zu jeder Geometriedefinition. Shape, Affinity, Kind und Rarity kommen aus der R1A-Registry; die Battle-Definition referenziert dieselbe `definitionId` und enthält explizite Tier-Daten. Fehlende, doppelte und unbekannte Querverweise werden abgewiesen.
- `autobattler/build/` validiert den R1A-Zustand gegen diese Registry und kopiert platzierten Items, Tier, Anchor, Rotation, Basiswerte und aufgelöste Kampfdaten in einen tief eingefrorenen Snapshot. Staging bleibt im überprüfbaren Inventar erhalten, liefert aber weder Boni noch Timer oder Effekte.
- `autobattler/combat/` validiert Seed und Versionen erneut, führt den Event-Scheduler aus und gibt ein tief eingefrorenes Resultat zurück. Der Simulator bekommt nie UI- oder FPS-Equipment-State.

Die Eingabe enthält `combatantId`, Max-/Start-HP, Max-/Start-Stamina, Stamina-Regeneration, Start-Armor und Basis-Rate. Alle Kampfwerte sind ganzzahlige Tausendstel (`COMBAT_STAT_SCALE = 1_000`); Aktivierungsrate wird in Basispunkten gespeichert (`10_000 = 100%`). HP, Armor, Schaden, Heilung, Stamina und Status-Schaden haben keine Balance-Caps. Nicht darstellbare Summen, Zeitwerte oder Multiplikationen erzeugen `simulationError` mit Quelle statt Overflow, Wraparound oder stillem Clamping.

Content-Prüfung umfasst unbekannte Actions/Trigger, Feldformen, Integer, Tier-Datensätze, Timer, Kosten, Statusdauer und Versionen. Eine Definition ohne passendes Battle-Item ist genauso ungültig wie eine Battle-Definition ohne passende Inventargeometrie. Tier I–V werden pro Fixture ausdrücklich beschrieben; es gibt keinen pauschalen Multiplikator über alle Effekte.

## Zeit-, RNG- und Batch-Vertrag (Ruleset v1)

Zeit läuft ausschließlich über ganzzahlige Millisekunden. Für ein identisches, versioniertes `BattleSpec` ergeben Seed, Events und Result byte-identische kanonische JSON-Ausgaben. Keine Wall Clock, `Math.random`, DOM, React, Three.js oder Netzwerkanfragen.

Ein Zeitbatch wird in folgender Reihenfolge aufgelöst:

1. Modifier mit `expiresAtMs <= t` laufen aus und werden entfernt. Ein Ablaufzeitpunkt vor einem Aktivierungszeitpunkt bedeutet, dass der Modifier für diese Aktivierung nicht mehr gilt.
2. Stamina-Regeneration wird zuerst gebucht. Der Tickstandard ist 100 ms. Ein Restwert-Akkumulator bewahrt auch nicht ganzzahlige Teilmengen von Milli-Stamina über mehrere Ticks.
3. Alle fälligen Aktivierungsabsichten beider Combatants werden aufgenommen. IDs werden mit sprachunabhängigem `<`/`>`-Vergleich sortiert; pro Combatant wird nach Item-Instanz-ID reserviert. Die Pools der Seiten sind unabhängig. Eine abgelehnte Aktivierung zahlt nichts, führt keine Aktivierungs-Action aus und versucht es zum nächsten Regenerationstakt erneut. Akzeptierte Aktivierungen bleiben auch dann gültig, wenn der Combatant im selben Batch tödlichen Schaden erhält.
4. Status-Ticks, Wrath und akzeptierte Aktivierungen erzeugen ihre typisierten Actions. Armor-Gewinn wird vor Physical-Schaden angewendet. Gleichzeitige Physical-Treffer teilen den vorhandenen Armor-Pool proportional nach Rohschaden; Rundungsreste gehen nach stabiler Quellen-ID-Reihenfolge. Magic und True ignorieren Armor.
5. Für jeden Empfänger werden der durch Armor verbleibende HP-Schaden und alle Heilungen derselben Phase gemeinsam verrechnet: `finalHP = clamp(HPvorher - (HP-Druck - Rohheilung), 0, MaxHP)`. `effectiveHealing = min(Rohheilung, MaxHP - HPvorher + HP-Druck)`. `effectiveDamage = min(HP-Druck, HPvorher + effectiveHealing)`. Overheal ist Rohheilung minus effective Healing; Overkill ist HP-Druck minus effective Damage. Event-Beiträge werden proportional berechnet und Rest-Milliwerte stabil nach Quelle verteilt. Jedes Treffer-/Heilungsereignis dokumentiert denselben `hpAfterBatchMilli`, damit Replay keine Zwischenreihenfolge erfinden muss.
6. Zulässige `onOwnHit`- und `onDamageTaken`-Reaktionen werden in stabilen Reaktionswellen verarbeitet. Ein Listener (Combatant + Item-Instanz + Effekt-ID) darf je kausalem Root einmal feuern. Weitere Treffer desselben Roots erhalten `reactionSuppressed`; eine spätere reguläre Aktivierung oder ein eigener periodischer Status-Tick ist ein neuer Root. System-/Wrath-Schaden ist mit `no-reactions` markiert. Reaktionsaktionen sind typisiert; es gibt keine `triggerItem`-/Effect-DSL oder Item-Namens-Switches.
7. Erst nach allen Primär- und Reaktionswellen wird das Kampfergebnis geprüft. Werden HP durch eine Reaktion im selben Zeitbatch wiederhergestellt, überlebt die Einheit den Batch. Nach einem terminalen Ergebnis gibt es keinen späteren Batch und keine weitere reguläre Aktivierung. Beidseitig `HP <= 0` ergibt Draw.

Armor-Absorption und gleichzeitiger HP-Druck sind pro Batch unabhängig von Combatant-Arrayposition. Reaktionskandidaten, Actions, Status-Ledger und Resultlisten werden stabil sortiert. Der Output hat keine implizite „Player“-Seite; Gewinner wird über die stabile Combatant-ID angegeben.

### RNG und Timer

Seed ist ein expliziter `uint32`. Zufalls-Schadensbereiche benutzen addressable Ziehungen: FNV-1a über UTF-16-Code-Units plus Seed, danach xorshift32; Rejection Sampling vermeidet Modulo-Bias bei Ranges bis 2³² Werte. Ein Aktivierungswurf wird durch Combatant-ID, Item-Instanz-ID, Effekt-ID und akzeptierte Aktivierungsnummer adressiert, nicht durch Seitenposition oder globale Iterationsreihenfolge. Reaktionen nutzen den stabilen Schlüssel ihres kausalen Root-Quellereignisses.

Aktivierungsrate wird additiv berechnet. `effectiveCooldownMs = max(minCooldownMs, ceil(baseCooldownMs * 10_000 / (10_000 + totalRateBps)))`; Nenner muss positiv bleiben. Default-Minimum ist 50 ms. Beim Content-Validieren wird fehlendes `initialDelayMs` eindeutig als 0 ms aufgelöst; Fixtures überschreiben ihn ausdrücklich. Der nächste Item-Timer wird nach Auflösung der aktuellen Actions/Reaktionen geplant. Ein im selben Batch angewendeter Rate-Modifier kann somit den Timer dieser Aktivierung beeinflussen. Schon laufende Timer werden nicht rückwirkend skaliert. Haste-Refresh ersetzt Betrag und Ablauf desselben Item-/Effekt-Ledgers; unterschiedliche Quellen addieren sich.

### Stamina, Burn und Wrath

- Defaults: Max HP `100_000` Milli, Max Stamina `60_000` Milli, Regeneration `6_000` Milli/s, Tick `100 ms`.
- Kosten werden ausschließlich bei angenommener Aktivierung einmal abgezogen. Fehlende Stamina plant den Retry nach `regenerationTickMs`; beim Retry findet Regeneration zuerst statt.
- Burn ist ein pro Ziel und Quelle (`Combatant + Item-Instanz + Effekt`) geführtes Ledger. Jede Anwendung addiert Stacks und erneuert die Laufzeit, behält aber den bereits geplanten Tick bei. Jeder Tick verursacht `stacks × damagePerStackMilli` Magic-Schaden und reduziert den Stackstand um eins. Die letzte Tickzeit ist inklusiv; Dauer muss durch das Tickintervall teilbar sein. Mehrere Quellen bleiben separat zuzuordnen. Es gibt kein Stack-Cap.
- Ein Haste-/Activation-Rate-Modifier kann befristet sein; Ablauf, Refresh und Quellen sind deterministisch. Weitere Status bleiben außerhalb von R1B.
- Wrath beginnt bei 60 s und trifft beide Parteien im gleichen Batch jede Sekunde mit nicht reflektierbarem True-Schaden von `5, 10, 15, … HP` (Milliwerte in den Regeln). Der Tick bei 120 s wird vor dem Timeout geprüft. Leben beide danach noch, lautet das Ergebnis `timeout`; Rest-HP bestimmen keinen Gewinner.

## Events, Resultat und Budgets

Events besitzen stabile fortlaufende IDs, integer Zeit, Phase, Typ, Quelle/Target, Item-/Effekt-IDs, Root/Parent, Tags und typisierte Mengen. Die Timeline enthält Startwerte, Timer, Aktivierung und abgelehnte Versuche, Ressourcen, Modifiers, Armor, Heilung, Damage, Burn, Wrath, Reaktionsunterdrückung, Fehler und Kampfende. Rendererobjekte oder zusätzliche UI-Texte werden nicht gespeichert.

Resultat unterscheidet `victory` mit Gewinner-ID, `draw`, `timeout` und `simulationError`. Per Item werden akzeptierte/abgelehnte Aktivierungen, Rohschaden, Armor-Absorption, effektiver HP-Schaden, Overkill, Roh-/effektive Heilung, Overheal, erzeugte Armor, Status-Ticks und Reaktionen erfasst. Wrath bleibt eine getrennte Systemquelle. Die per-Item-Schadens- und Heilungswerte werden aus denselben Events abgeleitet und sind mit ihnen summengleich.

Technische Defaults sind großzügig und konfigurierbar: maximal 1.000.000 Events, 1.024 Reaktionsprüfungen pro Root und 500.000 Scheduler-Arbeitsschritte. Timer-Scans, fällige Versuche, abgewiesene Listener und Scheduler-Arbeit zählen mit. Budgetüberschreitung ist `simulationError` mit Diagnose und soweit möglich Item-/Systemquelle; sie wird nie als normaler Sieg oder Niederlage ausgegeben.

## Fixture-Katalog

Content-Version `ab-r1b-fixtures-v1` enthält zwölf ausschließlich englisch benannte Testsachen und explizite Tier I–V Records:

| Definition | Mechanik | Geometrie |
|---|---|---|
| Bronze Xiphos | Zufälliger Physical-Schaden | Linie 1×3 |
| Dory | Langsame starke Physical-Attacke | Linie 1×4 |
| Bronze Kopis | Schnelle Physical-Attacke | Linie 1×2 |
| Ember Wand | Magic-Schaden und Burn | Linie 1×3 |
| Cinder Charm | Burn-Anwendung | 1×1 |
| Bronze Aspis | Armor, plus begrenzte onDamageTaken-Reaktion | 2×2 |
| Linen Cuirass | Passive Start-Armor | L |
| Ambrosia Flask | Heilung | 1×1 |
| Healing Lyre | Regelmäßige Heilung | T |
| Aeolus Token | Passive Aktivierungsrate | 1×1 |
| Wind Bell | Zeitweilige Aktivierungsrate | 1×2 |
| Restorative Draught | Stamina-Zuwachs | 1×1 |

Werte und Effektmengen sind technische Fixtures, keine Balance-Aussage. Charges, Crit, Klassenpassives, Synergien, räumliche Marker, weitere Schadensarten/-status und Run-Verbrauch sind nicht implementiert.

## Öffentliche API und AB-R1C-Beispiel

```ts
import { ContentRegistry, FIXTURE_CONTENT_INPUT } from './autobattler/content';
import { resolveCombatantSnapshot, createBattleSpec, createDefaultBaseCombatantStats } from './autobattler/build';
import { simulateBattle, serializeBattleResult } from './autobattler/combat';
import { applyCommand, createInventoryState } from './autobattler/inventory';

const contentResult = ContentRegistry.create(FIXTURE_CONTENT_INPUT);
if (!contentResult.ok) throw new Error(contentResult.diagnostic);
const content = contentResult.value;
const baseStats = createDefaultBaseCombatantStats(content.ruleset); // Run callers replace startingHpMilli with saved current HP.
let state = createInventoryState();
const placed = applyCommand(state, {
  type: 'Place',
  instance: { instanceId: 'sword-1', definitionId: 'bronze_xiphos', tier: 1 },
  anchor: { x: 0, y: 0 }, rotation: 0,
}, content.inventoryRegistry, content.inventoryRules);
if (!placed.ok) throw new Error(placed.diagnostic);
state = placed.state;

const hero = resolveCombatantSnapshot({ combatantId: 'hero', baseStats, inventory: state }, content);
const echo = resolveCombatantSnapshot({ combatantId: 'echo-1', baseStats, inventory: createInventoryState() }, content);
if (!hero.ok || !echo.ok) throw new Error('Invalid build snapshot.');
const spec = createBattleSpec(12345, hero.value, echo.value, content);
if (!spec.ok) throw new Error(spec.diagnostic);
const simulation = simulateBattle(spec.value, content);
if (!simulation.ok) throw new Error(simulation.diagnostic); // preflight validation error
const replayJson = serializeBattleResult(simulation.value); // outcome may still be simulationError
```

AB-R1C kann die Event-IDs, Phasen, Roots/Parents, Timer-/Retry-Angaben, Statusänderungen und Endwerte direkt als Replay nutzen. Pause und Replay-Geschwindigkeit dürfen nur die Darstellung steuern und simulieren niemals Engine-Regeln nach.

## Tests, Befunde und Übergabe

`tests/abR1bBattle.test.ts` deckt R1A-Placement → Snapshot → Battle, Staging, doppelte Definitionen, Snapshot-Freeze und Manipulationsabwehr, Content-Querverweise, Reihenfolge, adressierten Zufall, Slottausch, 48 gespiegelte Seeds, konkurrierende Kosten, 0,6-Stamina-Ticks, Armor/Physical/Magic, simultane Heilung, Draw, Reaktionsheilung, Burn, Timerablauf, Rate >1000%, 15.000 Armor und 10.000 Damage (Spielwerte), Budgetfehler, Root-Unterdrückung, Wrath-Grenzen, volle 6×5-Bretter und Stats/Event-Invarianten ab. Laufzeitprüfungen sind nicht zeitbasiert; ein lokaler Testlauf misst keine Geräte-FPS.

### Verifikation auf Node 24.22.3 / npm 11.19.1

| Gate | Ergebnis |
|---|---|
| `npm ci` (unverändertes Lockfile; Workspace-Cache verwendet) | Bestanden, 130 Pakete installiert; keine Dependency-/Lockfile-Änderung |
| `npm run typecheck` | Bestanden |
| `npx vitest run tests/abR1bBattle.test.ts` | Bestanden: 21 Tests |
| `npm test` | 41 Dateien / 393 Tests: 391 bestanden, 2 vorhandene R6F3-Art-Assertions fehlgeschlagen |
| `npm run build` | Bestanden mit Vite 8.4.1; vorhandene >500-kB-Bundle-Warnung |
| `git diff --check` | Bestanden |
| Browser-QA | Nicht erforderlich: ausschließlich headless Domain-Code und Dokumentation geändert |

Die beiden vollständigen Suite-Fehler sind unabhängig von R1B und wurden auf sauberem `origin/main` bei `8005d38` reproduziert: `modernHudR6F3.test.ts:22` erwartet drei eindeutige Wandvarianten (main hat zwei); `modernHudR6F3.test.ts:77` erwartet 256 Pixel Breite für ein Palace-Floor/ceiling-PNG (das Asset meldet 1254). Der Fehlerstand liegt damit bereits in der Basis und ist in diesem Feature-PR nicht verändert. Der vollständige Testlauf dauerte in dieser geteilten Umgebung 13,91 s (nur indikativ; keine Engine-Performance-Aussage).

Bekannte Grenzen und offene Punkte für R1C/R2:

- Keine Klassenboni, Affinitäts-/Marker-Synergien, Crit, Charges, Life Steal, Block/Evasion, Poison, Replays UI oder Editor-Import/Export.
- Reaktions-DSL ist absichtlich auf `onActivate`, `onOwnHit`, `onDamageTaken` und sechs typisierte Actions begrenzt; ein vollständiges Trigger-/Condition-/Formula-System ist später zu spezifizieren.
- HP- und Heilungsattribution innerhalb gleichzeitiger Treffer folgt der hier festgelegten proportionalen Regeln; spätere Gameplay-Balance kann die Eventsemantik nur über neue Ruleset-Version ändern.
- Das Test-Fixture nutzt eine feste Fixture-Content-Version; produktive Run-Snapshots müssen die jeweilige Ruleset-/Content-Version dauerhaft pinnen und bei Update explizit migriert oder abgewiesen werden.

Der FPS-Runtime-Pfad, seine Inventory-/Equipment-Slots, v8-Saves/Keys, Assets, Buildskripte und Lockfile sind in dieser Wave unverändert. Kein Browser-QA-Gate: es wurden keine UI- oder Rendererdateien geändert. AB-R1C oder AB-R2 sind nicht begonnen.
