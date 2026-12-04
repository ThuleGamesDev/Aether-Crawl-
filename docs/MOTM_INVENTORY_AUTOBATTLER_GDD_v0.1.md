# MAZE OF THE MINOTAUR
## Inventory Autobattler — Game Design Document

**Version:** 0.1 · Design baseline<br>
**Stand:** 2. Dezember 2026<br>
**Repository:** https://github.com/ThuleGamesDev/Aether-Crawl-<br>
**Entwicklungslinie:** AB-R0 → AB-R10<br>
**Status:** Arbeitsgrundlage für den Genrewechsel; Zahlen und Content-Beispiele sind initiale Tuning-Hypothesen, keine finale Balance.

---

## Verbindlicher Nachtrag: Spielmodus, Ressourcen und Heldenentwicklung

### Modus und Auswahl

- Gespielt wird der Inventory-Autobattler: Tile-Bewegung aus der Egoansicht im Labyrinth, danach automatischer Kampf mit dem gepackten Inventar. Der alte Echtzeit-FPS verschwindet aus dem regulären Spielmenü und der Sites-Version. Alte Saves nicht löschen; gemeinsame Inhalte erhalten, den übrigen FPS-Code erst nach Abhängigkeitsprüfung archivieren oder entfernen.
- Heldenauswahl, Porträts und Heldenwerte bleiben. Die gewählte Klasse bestimmt den Startwertsatz und kann das Wachstum unterschiedlich gewichten. Der Run, das Heldenpanel und der Kampf-Snapshot nutzen dieselbe Auswahl.

### Ressourcen im Kampf

- Waffenangriffe und aktive Schildblocks bezahlen Ausdauer (Stamina), aktive Zauber Mana. Passive Rüstung kostet keine Ressource. Beide Leisten regenerieren auf derselben Simulationszeit als getrennte Pools. Für Held und Gegner gelten dieselben Kosten- und Retry-Regeln. Bei zu wenig Ressource wartet ein fälliges Item bis zu seinem Retry; kein Treffer, Block oder Trigger ohne bezahlten Start.
- Mehrere schnell auslösende Waffen können einen zu großen Teil der Regeneration verbrauchen und nach dem anfänglichen Burst nur noch sporadisch angreifen. Die Stamina-Kapazität steigt durch VIT, nicht automatisch auch die Regen-Rate. Kosten/Regeneration/Tie-Breaks liegen im Ruleset. Das Inventar unterscheidet grafisch bereit, Cooldown und Ressourcenmangel. Volle HP nach Sieg; bei Niederlage greift Ariadnes Faden.
- Der Expedition-Erstpass schaltet Ressourcen nur über sein versioniertes R2B-Ruleset ein: Mana-Kapazität `10.000 + 1.000 × INT` (Hoplite 15.000, Stormcaller 18.000, Pyromancer 23.000), Gegner 12.000, Mana-Regeneration 3.000/s. Ein registrierter aktiver Gegenstand vom Typ `spell` kostet 5.000 Mana statt Stamina; seine Status-/Folgeeffekte teilen diese eine bezahlte Aktivierung. Magischer Schaden, Sturm-/Katalysator-Typ und ausgelöste Effekte bestimmen die Ressource nicht. Bereits definierte Stamina-Kosten bleiben erhalten; ein aktiver Waffen- oder Schild-Tier ohne Kosten erhält 3.000 bzw. 4.000 Stamina-Kosten. Keine Kosten auf passive Items oder separate Status-Ticks. Bei voller Mana-Leiste entstehen keine Null-Regenerations-Events.

### Erfahrung und Attribute

- Ein erledigter Kampf vergibt XP genau einmal je Kampf-ID. Siege und tatsächliche Niederlagen zählen; Niederlagen können niedriger belohnt werden. Abbruch, Fehler und Replay zählen nicht. XP/Level/Attribute bleiben bei Checkpoint-Rückkehr im selben Run und werden erst bei einem neuen Run zurückgesetzt.
- Jedes Level erhöht automatisch STR, INT, DEX und VIT. Richtwerte pro Klasse: Hoplit 10/5/5/10, Sturmrufer 5/10/8/7, Pyromant 4/5/13/8 (STR/DEX/INT/VIT). Der erste Expedition-Pass vergibt 40 XP pro Sieg, 12 XP pro tatsächlicher Niederlage; die erste Schwelle beträgt 40 XP und jede folgende erhöht sich um 30. So erreicht ein sicherer erster Sieg bereits Level 2.
- Expedition-Kampfwerte verwenden explizite `attackStyle`-Metadaten (`melee`, `ranged` oder `spell`); der Schadenstyp physisch/magisch allein bestimmt weder Attribut noch Animation. STR erhöht direkten Nahkampfschaden um +1,0 und den festen Kritschaden um +1 je 5 Punkte über STR 5. DEX erhöht direkten Fernkampfschaden um +1,0 je 5 Punkte über DEX 5 und die Fernkampf-Kritchance um 2,5 Prozentpunkte je DEX-Punkt über 5, höchstens 50 %. Kritwürfe gelten in diesem Pass ausschließlich für direkte, ausdrücklich als Fernkampf (`ranged`) markierte Treffer. INT erhöht direkten Zauberschaden um +1,0 je 5 Punkte über INT 5 und behält die Mana-Kapazität `10.000 + 1.000 × INT`; VIT gewährt je Punkt über VIT 10 +1 HP und +1 maximale Ausdauer. Kritische Treffer in der Expedition verwenden einen seedgebundenen Wurf mit einem Grundmultiplikator von `150 %`, anschließend kommt der STR-Bonus hinzu. Die Werte liegen im Festkommaformat vor (Tausendstel für Schaden/HP, Basispunkte für Chance/Multiplikator), nicht als Gleitkommazustand im Kampf.
- Nur direkter Schaden gegen einen Gegner, der als Angriff eines registrierten `onActivate`-Effekts markiert ist, erhält Attributsbonus oder Kritwurf. Statusticks, Minotaurusdruck, Schildaktionen und -konter, umgewandelter Schaden sowie Folge- und Reaktionseffekte würfeln nicht; ein ausgelöster Folgeeffekt erhält keine zweite Aktivierungskostenbuchung. Die erste echte Fernkampfquelle ist ein optionaler registrierter Jagdbogen im Reserveinventar des Nordräubers. Seine Aktivierung kostet einmalig Ausdauer; die Ereigniszeitleiste steuert den Pfeil-Projektilhinweis. Bestehende Startausrüstungen und nicht konfigurierte R2B-/FPS-Läufe bleiben unverändert. Tests decken Obergrenze und Seed des Kritwurfs, die Attributszuordnung, Ausschluss von Umwelt- und Statuseffekten, Kostenbuchungen und alle Helden auf der sicheren ersten Etage ab.

### Raritäten und Affixe

- Waffen, Rüstungen, Schilde und andere Items haben weiterhin Basisdefinition, Polyomino-Form und Tier; dazu kommen getrennt Seltenheit und Verzauberungen. Wenige nachvollziehbare Präfixe/Suffixe zuerst; kompatible Pools nach Typ/Stufe und von Diablo-/Path-of-Exile-artiger Itemvielfalt inspiriert, ohne deren Systeme zu kopieren.
- Affix-Würfe deterministisch aus dem Run-/Reward-Seed; eine erzeugte Instanz behält sie nach Platzieren, Kauf, Rückkehr und Replay. Keine Neuwürfe durch Schließen, Retry oder Wiedereintritt. Rarität ersetzt nicht den Platzaufwand. Lesbare Effekte im Tooltip, klare Symbole bei kleinem Raster.

## Verbindlicher Nachtrag: Endlose Tiefe und der Minotaurus

### Der Run hat keinen Endboss

- Der Minotaurus ist **vorerst kein angreifbarer Gegner**, hat kein Inventar und ist kein Ziel am Ende einer Etage. Das Ziel ist, möglichst tief ins Labyrinth vorzudringen. Etagenwächter bleiben echte Gegner und öffnen jeweils den weiteren Abstieg. Die erste Drei-Etagen-Slice ist ein Testumfang, keine Grenze für das Spiel.
- Nach den ersten handgebauten Etagen folgt ein prinzipiell unbegrenzter, seed-basierter Abstieg aus geprüften Segmenten, Routen und Begegnungspools. Mit der Tiefe wachsen Umfang, Entscheidungsspielraum und Herausforderung; nicht jede Etage muss linear größer werden. Längere Etagen sollen mehr Entscheidungen und Ereignisse haben, nicht mehr leere Gänge. Beispielbiome, noch kein fester Katalog: Palastfundamente, überflutete Zisternen, Pilzgrotten, Lavagänge und Unterwelt-Nekropolen. Jedes Biom bekommt eigene Gegner, Eliten, Wächter, Beute, Ereignisse und mindestens eine spielerische Eigenheit. Rotation, Schwierigkeitsbänder und Layoutregeln halten tiefe Runs abwechslungsreich und der Ausgang muss immer erreichbar bleiben.
- An Kreuzungen sind die nächsten Stationen als Auswahl erkennbar. Gewählte Routen führen ausschließlich vorwärts, alle nicht gewählten Abzweige bleiben danach geschlossen. Die Ego-/Tile-Bewegung bleibt auf der Route. Ariadnes Faden erlaubt einen erneuten Versuch an der aktuellen Station oder ihrem Sicherheitspunkt; er öffnet keine früheren Zweige und wiederholt keine Belohnungen. Save/Continue erhält Seed, Tiefe, gewählte Route, Build und Belohnungsstand. Der erste spielbare Etagenabschnitt setzt dies mit einer bindenden Nord-/Südwahl um; die Äste vereinigen sich vor Charon. Eine Faden-Rückkehr an den sicheren Punkt der aktuellen Begegnung erhält die Wahl und alle bereits verbuchten Belohnungen.
- Inhalt nach der ersten Slice erweitern: deutlich mehr Itemfamilien, Tiers, Affixe, Status- und Synergieeffekte, Rezepte und Shops, biomabhängige Monsterfamilien, visuell unterscheidbare Eliten und Wächter, handgeschriebene Ereignisse und göttliche Einflüsse. Neue Gegner sollen andere Entscheidungen erfordern, nicht nur mehr HP haben. Gelegentliche, gekennzeichnete **optionale** Echos fremder Builds; zunächst offline, später als asynchrones PvP mit dem gleichen Simulator. Zwischen Runs Meta-Fortschritt mit Freischaltungen, z. B. neue Helden, Startersets oder Item-Pools. Exakte Ökonomie und Häufigkeiten entscheiden Playtests.

### Der Minotaurus beendet Pattsituationen

- Ein normaler Kampf läuft unverändert bis zu einem im Ruleset konfigurierten Zeitpunkt. Kurz davor kündigt ein klarer Bild-/Tonhinweis das Eingreifen an. Dann erscheint der Minotaurus als sichtbare **Umweltgefahr** und verursacht an beiden Kämpfern in gleichzeitigen, regelmäßig getakteten Impulsen stetig ansteigenden Schaden. Sobald der Kampf entschieden ist, endet der Schaden und der Minotaurus verschwindet. Er lässt keine Beute fallen und zählt nicht als besiegter Gegner.
- Der Schaden umgeht Block, passive Rüstung und Resistenzen, kann nicht reflektiert werden und löst keine Treffer-, Heil- oder Lebensraub-Ketten aus. Normales Heilen, Angreifen und andere Item-Aktivierungen laufen weiter. Der Anstieg und ein garantierter Endpunkt im Ruleset stellen sicher, dass auch zwei Dauerheiler nicht endlos kämpfen. Warnzeit, Startzeit, Tickrate und Steigerung sind Balancingwerte, keine festen Vorgaben. Defensive Builds müssen vor dem Eingreifen genügend Zeit für ihre Strategie haben.
- Gibt es im selben aufgelösten Ereignisbündel zwei tödliche Treffer, braucht der Kampf trotzdem einen eindeutigen Sieger. **Tiebreak-Regel:** höhere relative Rest-HP unmittelbar vor dem entscheidenden Bündel, bei exakter Gleichheit eine reproduzierbare, aus dem Kampf-Seed abgeleitete Entscheidung ohne Spieler- oder Seitenbonus. Den Grund im Ergebnis kurz anzeigen. Technische Abbrüche oder Simulationsfehler sind weiterhin kein regulärer Sieg oder eine Niederlage und kosten weder Faden noch geben sie XP oder Beute. Status AB-PLAY05B3 ([PR #62](https://github.com/ThuleGamesDev/Aether-Crawl-/pull/62), Review): Diese Regeln sind im Expedition-Ruleset opt-in umgesetzt; das unkonfigurierte Simulator-Ruleset behält sein bisheriges Draw-Verhalten.
- Abnahme: gewöhnliche Kämpfe enden ohne Eingriff; zwei Dauerheiler, Schadensimmunität, simultaner K. o. und ein letzter Treffer terminieren sauber; gleiche Seeds und Replays liefern dasselbe Ergebnis; Rollenwechsel erzeugt keinen festen Seitenvorteil. Warnung, steigende Schadensimpulse und Verschwinden sind sichtbar, auf dem Handy und mit reduzierter Bewegung.

## 1. Product Vision

Maze of the Minotaur ist ein düsteres, griechisch-mythologisches First-Person Dungeon-Crawling Roguelite mit räumlichem Inventarmanagement, zeitbasierten automatischen Kämpfen und später asynchronem PvP. Der Spieler erkundet das Labyrinth unter Knossos eigenständig, stellt seinen Build aus geformten Gegenständen zusammen und begegnet Monstern, Geistern anderer Abenteurer sowie göttlichen und weltlichen Dienstleistern. Das Ziel einer Expedition ist, möglichst tief in die wechselnden Biome vorzudringen. Der Minotaurus ist kein Endboss, sondern eine zeitabhängige Kampfgefahr.

Referenzen: Dungeonbound (Erkundung und Encounter-Loop), Backpack Battles / Backpack Brawl (Inventar und automatische Kämpfe), Titan Quest (mythologische Klassen und Buildcrafting). Diese sind mechanische Referenzen; keine fremden Assets, Texte, UI-Layouts oder Item-Kataloge kopieren.

### Design pillars

1. **The inventory is the build.** Platzierung, Ausrichtung, Item-Auswahl und Interaktionen bestimmen die Kampfkraft. Kein separates klassisches Equipment-Paperdoll als zweites aktives Ausrüstungssystem.
2. **Explore with purpose.** Das Labyrinth bietet Wege, Risiken, sichtbare Begegnungen und Entscheidungen statt bloßer Laufwege zwischen Shops.
3. **Build the impossible.** Extreme Stat-Stacks, ungewöhnliche Kombinationen und starke Synergie-Kaskaden sind erwünscht. Technische Endlosschleifen sind es nicht.
4. **Read the battle.** Der Spieler erkennt, was aktiviert wurde, warum es funktioniert und wie er den Build verbessern kann.
5. **The gods shape the maze.** Affinitäten, göttliche Einflüsse und der Minotaur schaffen eine eigenständige Identität.

### Nicht-Ziele für die erste Vertical Slice

- Kein manueller Echtzeitkampf, kein aktives Ausweichen oder Aiming im Kampf.
- Keine Party-Steuerung, kein zweiter Kampfsimulator für PvP, kein Unity-Wechsel.
- Keine Online-Pflicht, keine Monetarisierung, kein Ranked-Modus in der Offline-Slice.
- Keine komplexen Skill-Trees, keine zweite Mastery und keine Meta-Ökonomie im ersten Prototyp.

## 2. Core gameplay loop

```
Choose Hero → Enter Labyrinth → Explore → Discover Encounter
          → Prepare Inventory → Automatic Battle / Service
          → Loot / Buy / Craft / Rearrange → Explore
          → Floor Guardian → Divine Choice → Descend
          → Next Biome → Deeper Floors → Expedition Result
```

### Expedition states

`CharacterSelect → Exploration → EncounterPreview → Battle → BattleResult → Reward → Exploration`.

Händler, Schmiede, Schreine und Verzauberungen sind eigene Encounter-Services. Inventar kann in sicherer Exploration und im Encounter Preview verändert werden; ab Battle-Start ist der aktive Build unveränderlich. Keine Cooldown- oder Startressourcen-Manipulation durch Öffnen des Inventars, Zurückgehen oder Neuladen.

### Run rules (initial prototype policy)

- Ein Hero, eine Klasse und ein Seed pro Expedition.
- Gegner und Belohnungen sind aus dem Run-Seed und stabilen Encounter-IDs reproduzierbar.
- Nach einem regulären PvE-Sieg werden die HP vollständig aufgefüllt; bei Niederlage/Herausforderung gelten die Fadenknoten- und Rückkehrregeln aus dem Nachtrag. Stamina, kampfinterne temporäre Werte und Item-Timer werden beim nächsten Kampf definiert neu initialisiert. Nach einem Kampf enden temporäre Status-Effekte. Heilung außerhalb des Kampfes nur durch ausdrücklich definierte Belohnungen/Dienste. Startwerte werden aus dem aktuellen Build berechnet; bei einer Max-HP-Erhöhung wird fehlende HP nicht kostenlos aufgefüllt.
- Eine echte Niederlage kostet einen Fadenknoten; ohne verbleibende Versuche endet der Run. Freiwillige Echo-Kämpfe dürfen später abweichende, vorher sichtbare Konsequenzen haben.
- Floor Guardians sperren den Abstieg, bis sie besiegt sind. Es gibt vorerst keinen finalen Minotaurus-Boss.
- Erste Inhaltsscheibe: drei Floors. Der dritte Guardian markiert nur das Ende des verfügbaren Testinhalts, nicht das Ende der Expedition im Zielbild.
- Save/Continue muss nach einem Neustart denselben Run fortsetzen. Ein begonnener Kampf wird mit dem gespeicherten Snapshot und Seed deterministisch neu abgespielt oder aus validiertem Checkpoint fortgesetzt; kein kostenloses Rerolling. Belohnungen sind idempotent.

## 3. Exploration & encounter design

### World & controls

Three.js/WebGL 2 und die vorhandenen World-/Material-Assets bleiben Grundlage. Tilebasierte First-Person-Bewegung mit weichen Kameratransitionen; WASD/Arrow Keys, 90°-Drehung, Interact, Map, Inventory. Maus-/Touch-Bedienbarkeit und Tastaturzugang erhalten. Während einer Transition werden Bewegungen geordnet gepuffert oder abgelehnt; keine Kollisionstunneling- oder Doppel-Encounter-Probleme.

Bestehende 23×23-Labyrintharchitektur als Ausgangspunkt prüfen, nicht als unveränderliche Zielgröße. Kürzere, dichte Layouts bevorzugen, wenn sie den Spielfluss verbessern. Sichtbare Gegner, Händler, Schreine und Objekte belegen Tiles; keine zufälligen unsichtbaren Kampfunterbrechungen. Monster sind zunächst stationäre Begegnungen; Patrouillen bleiben eine spätere Option.

- Sichtbare Encounter-Identität und erkennbare Risikostufe, Detailvorschau vor verbindlichem Kampf.
- Ein blockierender Gegner wird nicht durchlaufen. Optionaler Pfad kann umgangen werden; Hauptpfad und Guardian müssen erreichbar bleiben.
- Begegnungen werden nach Abschluss persistent als erledigt markiert. Nicht durch Hin- und Herlaufen regenerieren.
- Ziel der nächsten Exploration-Ausbaustufe: ab einer Kreuzung nur vorwärts auf der verbindlich gewählten Route. Kein künstlicher Echtzeit-Hunger-/Schritttimer.
- Später anhand von Playtests prüfen, ob eine weitergehende Expeditions-Ressource nötig ist. Keine Bestrafung bloßen Erkundens ohne belegten Designbedarf.

| Encounter | Rolle | MVP |
|---|---|---|
| Monster | Normaler PvE-Kampf | Ja |
| Elite | Schwieriger optionaler PvE-Kampf mit besserem Loot | Ja |
| Floor Guardian | Verbindlicher Floor-Abschluss | Ja |
| Charon's Market | Kauf, Verkauf, Reroll, Bag Expansion | Ja |
| Olympian Forge | Fusion und Crafting | Ja |
| Divine Shrine | Wahl eines Segens | Einfache Variante |
| Circe's Sanctum | Enchanting | Später |
| Forgotten Treasury | Gegenstände, Drachmas | Ja |
| Echo of the Fallen | Snapshot-Build eines Rivalen | Offline-Fixture in MVP; online später |
| Thread Anchor | Reveal/Seal von vorbereiteten Wegen | Nach Basisintegration |
| Secret / Hazard | Optionale Erkundungsentscheidung | Später / begrenzt |

## 4. Hero classes & affinities

Affinitäten sind Tags von Items und Synergiebedingungen. Sie sind nicht identisch mit Schadensarten. Ein Storm/War-Schwert kann physischen Schaden verursachen und Shock anwenden. Kein starres Elementkonter-Dreieck und keine Klassen-Equip-Sperren im MVP.

| Affinity ID | Display | Patron | Mechanische Identität |
|---|---|---|---|
| `storm` | Storm | Zeus / Aeolus | Attack Speed, Shock, Blitzketten |
| `fire` | Fire | Hephaestus | Burn, verzögerte Explosionen |
| `earth` | Earth | Gaia | Armor, Block, Retaliation |
| `water` | Water | Poseidon | Chill, Regeneration |
| `nature` | Nature | Demeter / Artemis | Poison, Healing |
| `spirit` | Spirit | Hades | Curse, Souls, Life Steal |
| `light` | Light | Apollo | Healing, Cleanse, Crit |
| `war` | War | Ares / Athena | Physical Damage, Bleed, Stamina |

### MVP classes

| Class | Affinity | Starting identity | Passive (initial tuning) |
|---|---|---|---|
| Stormcaller | Storm | Fast activations | Storm-tagged timed items gain +10% activation rate |
| Hoplite | Earth / War | Defense and retaliation | Earth-tagged armor generation +15% |
| Pyromancer | Fire | Delayed scaling damage | Fire-tagged applications grant +1 Burn when they already apply Burn |

Klassenboni zählen pro qualifizierendem Ereignis genau einmal. Mehrfach-Affinität führt nicht automatisch zu doppeltem Klassenbonus. Alle Klassen dürfen alle Items nutzen. Klasseneigene Passives sind sichtbar und im Snapshot enthalten. Keine manuell ausgelösten Skills. Klassenspezifische Startersets und spätere Unlocks, aber kein obligatorischer Startergegenstand, der den Build dauerhaft festlegt.

Spätere Klassenkandidaten: Geomancer, Tidecaller, Druid, Shadebinder, Oracle, Myrmidon, Trickster, Hunter, Asclepiad, Pankratiast. Mythologische Namen können im Content Pass präzisiert werden. Dual Masteries erst nach bewiesener Vielfalt der Einzelklassen; zweite Affinität ist keine Voraussetzung für gemischte Builds.

## 5. Polyomino inventory

### Geometry contract

- Ein aktives Raster als Set freigeschalteter ganzzahliger Zellen (nicht zwingend rechteckig); initial 6×5 als Tuning-Hypothese. Bag Expansion schaltet zusätzliche verbundene Zellen frei.
- Item-Footprint: normalisierte, eindeutige Zellkoordinaten, zusammenhängend über orthogonale Nachbarschaft. Unterstützt 1×1, Linien, Rechtecke, L/T/Z/U/Kreuz und weitere verbundene Polyominos.
- Rotation in 90°-Schritten; nach Rotation normalisieren, Synergie-Marker mit exakt derselben Transformation rotieren. Keine Spiegelung im MVP.
- Ein Item belegt alle und nur seine Footprint-Zellen. Keine Überlappungen, gesperrten oder außerhalb liegenden Zellen. Konkave Aussparungen bleiben nutzbar.
- Place, Move, Rotate, Remove, Swap (nur wenn gesamte Transaktion gültig) sind atomare Operationen. Ungültige Operationen lassen State unverändert. Pointer-Preview ist kein Commit. Tastatur- und Touch-Interaktion bieten dieselben Regeln.
- Stable instance IDs; keine Duplikation bei Drag, Swap, Kauf, Crafting oder Save/Load.
- Eine kleine getrennte, nicht kampfaktive Staging Area für neue Loot-/Shop-Items. MVP-Vorschlag: maximal vier Instanzen, unabhängig von Form. Bei vollem Staging muss der Spieler Platz schaffen oder ablehnen. Kein unbegrenztes Reserveinventar; Staging-Items liefern keine Stats, Trigger, Synergien oder Rewards. Bei Kampfstart muss ausstehender Loot-Commit abgeschlossen sein; bereits geparkte Items dürfen passiv im Staging bleiben.
- Bag-Erweiterungen sind Kapazitätskäufe/Belohnungen, keine aktiven Gegenstände. Geformte Spezialtaschen mit eigenen Effekten sind später möglich.

### Synergy geometry

- **Adjacent:** Orthogonal angrenzende Footprint-Zellen. Kein diagonaler Kontakt. Dasselbe Zielitem zählt pro Effekt höchstens einmal, auch wenn mehrere Kanten berühren.
- **Marked cells:** Explizite Offset-Zellen relativ zum normalisierten Footprint. Marker werden mit dem Item gedreht. Ein Zielitem zählt standardmäßig einmal, auch wenn mehrere Marker treffen. Marker dürfen außerhalb des aktuellen Bags liegen; sie sind dort einfach inaktiv.
- **Global:** Alle platzierten aktiven Items, nach Affinität/Typ/etc. gefiltert.
- **Connected:** Optional später Graph verbundener Items; kein beliebig rekursives Netz in der ersten Engine.
- Self-target standardmäßig aus; ausdrücklich erlaubte Self-Modifier werden markiert.
- Synergie-Auswertung ist unabhängig von Drop-Reihenfolge und rein aus finaler Board-Konfiguration reproduzierbar. Dieselbe Regelquelle liefert Tooltip, Highlight und Battle-Eingabe.

### UX acceptance

Drag & drop mit Ghost Preview, gültig/ungültig eindeutig markiert; Rotate-Taste und Touch-Button; im Spiel-Tooltip Rarität, Tier, relevante Werte, Cooldown und entscheidende Effekte ohne Dopplung. Die Fläche sieht man im Raster, nicht als Text wie „2 cells · 1×2“. Erweiterte Affinitäts-, Regel- und Rezeptdetails gehören in die ausführliche Ansicht. Beim Hover werden Marker, betroffene Items und konkrete aktive/inaktive Bonuswerte angezeigt. Nicht nur Farben zur Unterscheidung verwenden. Keine Auswahl mit versteckten Konsequenzen. Undo für lokale Arrange-Aktionen ist erwünscht, nicht für Käufe, Kämpfe oder verbrauchte Zutaten.

## 6. Item data model

Item-Definitionen sind versionierte, validierte Content-Daten; Kampfcode kennt generische Effects und Trigger, keine Sonderfallketten nach Item-Namen. Zahlen werden in konsistenten Einheiten gespeichert: integer Millisekunden, Basis-Punkte für Prozentwerte, definierte fixed-point Einheiten für Kampfwerte.

| Field | Contract |
|---|---|
| `id`, `name`, `descriptionKey` | Stabile technische ID, englischer Displayname, Textschlüssel |
| `kind` | weapon, shield, armor, relic, consumable, charm, catalyst, spell |
| `affinities` | 1+ eindeutige bekannte Affinity IDs |
| `rarity` | common, uncommon, rare, epic, mythic |
| `shape` | Liste eindeutiger Zellkoordinaten |
| `tierRules` | Explicit tier data or validated progression formula |
| `baseCooldownMs`, `initialDelayMs` | Optional für getaktete Items; passive Items ohne Timer |
| `costs` | Definierte Ressourcen/Charges pro Aktivierung |
| `stats`, `effects` | Deklarative Modifier und Actions |
| `synergies` | Selektor, relative Marker, Condition, Modifier |
| `price`, `lootTags` | Ökonomie und Loot-Pools |
| `iconAssetId` | Lokaler Asset-Registry-Key |

Instanzdaten: `instanceId`, `definitionId`, `tier`, `enchantments`, gegebenenfalls feste Rolls, Position und Rotation. Keine Laufzeitfunktionen oder frei ausführbarer Code in Content JSON. Typsichere diskriminierte Unions, Schema- und Cross-Reference-Validierung. Tooltips aus den aufgelösten Regeln ableiten; Flavortext separat.

### Illustrative content fixture (not final balance)

```json
{
  "id": "thunderforged_xiphos",
  "name": "Thunderforged Xiphos",
  "kind": "weapon",
  "affinities": ["storm", "war"],
  "rarity": "rare",
  "shape": [[0, 0], [0, 1], [0, 2]],
  "tierRules": {"maxTier": 5, "damageBonusBpsPerTier": 2500},
  "baseCooldownMs": 2400,
  "initialDelayMs": 2400,
  "costs": {"stamina": 4},
  "effects": [
    {"trigger": "onActivate", "action": "damage", "target": "opponent", "damageType": "physical", "amount": 14},
    {"trigger": "onOwnHit", "condition": {"critical": true}, "action": "applyStatus", "target": "opponent", "status": "shock", "stacks": 1}
  ],
  "synergies": [
    {"selector": {"geometry": "adjacent", "affinity": "storm", "excludeSelf": true}, "stat": "activationRate", "operation": "addBpsPerMatch", "amount": 800}
  ],
  "price": 18,
  "lootTags": ["weapon", "storm"],
  "iconAssetId": "item_thunderforged_xiphos"
}
```

Der konkrete TypeScript-Vertrag darf in AB-R1 angepasst werden, solange Semantik, Validierung und Versionierung erhalten bleiben. Das Beispiel ist kein bereits implementiertes Schema.

### Tier versus rarity

Rarity bestimmt Verfügbarkeit und typische Effektkomplexität; Tier beschreibt Upgrade-Stufe desselben Items. Common Tier V kann einen Mythic Tier I in einem passenden Build übertreffen. Tier I–V als initialer Katalograhmen, keine globale Obergrenze für erworbene Stat-Werte. Tiers müssen klare Upgrades mit kontrolliertem Platzbedarf sein; keine pauschale Verdopplung aller Effekte. Mehrere identische Items dürfen gleichzeitig aktiv sein.

## 7. Combat simulator

### Architecture

Ein reiner, deterministischer, headless Battle Simulator ohne React, Three.js, DOM, Audio, Wall Clock, Netzwerk oder `Math.random()`. Gleicher Simulator für Monster, lokale Echo-Snapshots, später serverseitige PvP-Verifikation und Balance-Tool. Input: `BattleSpec` mit Seed, Ruleset-Version, Content-Version, zwei validierten Combatant-Snapshots. Output: Result, deterministisch sortierte Ereignisse, Zeitstempel, per-item Statistiken, optional Checkpoints. Darstellung konsumiert die Events; Pause und 1×/2×/4× Replay beeinflussen nie das Resultat.

### Time & ordering

Event-driven Scheduling mit integer Millisekunden. Bei gleichem Zeitstempel werden reguläre Aktivierungen beider Seiten als Batch aus vorher gültigem State bestimmt; Reihenfolge innerhalb der Phasen über explizite stabile Prioritäten und IDs, nicht JS-Objektreihenfolge. Initiale Phasen: scheduled tick / activation intentions → Ressourcenprüfung → primäre Actions → derived events / reactions → terminal-state check. Präzise Regeln einschließlich gleichzeitiger Heilung und Schaden in AB-R1B dokumentieren und testen. Kein genereller Player-first-Tie-Vorteil. Im Ziel-Ruleset endet auch ein simultaner K. o. mit einer reproduzierbaren Entscheidung gemäß Minotaurus-Nachtrag. Die erste Demo behandelt Draws weiterhin als wiederholbare, nicht verbuchte Kämpfe.

Cooldown-Prototyp: `effectiveCooldown = max(50ms, ceil(baseCooldown / (1 + totalActivationRateBonus)))`. Negative Rate-Modifikatoren über klar definierte Multiplikatoren mit positivem Nenner. Rate beeinflusst nachfolgende Timer ab Aktivierung; dynamische Timer-Reskalierung während eines laufenden Cooldowns ist zunächst nicht Teil der Engine. UI muss diese Semantik abbilden.

### Combat stats & damage

| Stat / resource | Initial semantics |
|---|---|
| Health / Max Health | Tod bei <= 0 nach abschließender Batch-Auflösung |
| Stamina / Max Stamina | Aktivierungskosten; zeitbasierte Regeneration |
| Armor | Abbaubarer Schutzpool gegen explizit blockbare Damage Types, kein zweites implizites Prozent-Rüstungssystem |
| Damage | Physischer oder magischer Grundschaden, aufgelöst über deklarative Modifier |
| Activation Rate | Additive Boni auf Grundrate; einzelne Multiplikatoren nur explizit |
| Critical Chance / Multiplier | Chance maximal 100%; darüber kein automatischer Effekt, außer Items konvertieren den Überschuss ausdrücklich |
| Healing / Regeneration | Effektive Heilung bis Max HP; Overheal separat messbar und nur bei expliziter Conversion nutzbar |
| Block / Evasion | Explizite Effekte, getrennt von Armor; erst nach Basisregeln ausbauen |
| Life Steal | Anteil von tatsächlich verursachtem HP-Schaden, nicht von absorbiertem Schaden |

MVP-Schadensarten: Physical, Magic, True. Affinitäten sind keine Schadensarten. Armor absorbiert Physical; Magic/True umgehen Armor zunächst. Item-Texte und Statusregeln nennen Damage Type. Mit Playtests prüfen, ob Magic-Defense nötig wird.

Initiale Tuning-Hypothesen: 100 Max HP, 60 Max Stamina, 6 Stamina/s; Stamina-armes Item wartet bis zu einem definierten Retry-Termin (z. B. nächster 100-ms-Regenerationstakt), ohne zusätzlichen sofortigen Trigger. Keine Aktivierungskosten bei fehlgeschlagenem Start. Alle Werte konfigurierbar im Ruleset.

### MVP statuses

| Status | Erste Semantik (Tuning später) |
|---|---|
| Burn | Periodischer Magic Damage, Stack-Abbau pro Tick |
| Poison | Periodischer Magic Damage, längere Laufzeit als Burn |
| Bleed | Periodischer Physical Damage |
| Shock | Explizite zusätzliche Blitz- oder Trigger-Reaktionen durch Items; keine implizite Rekursion |
| Chill | Verlangsamt zukünftige Aktivierungen, positive Mindest-Rate |
| Curse | Zähler für Fluch-Effekte und explizite Modifier |
| Haste | Zeitlich begrenzter Activation-Rate-Bonus |
| Regeneration | Periodische Heilung |
| Soul | Nichtperiodischer Stack für Spirit-Effekte |

Status-Definitionen benötigen Stack-Regel, Dauer, Refresh-Verhalten, Tick-Intervall, Source Attribution, Cleanse-Verhalten und sichtbaren Tooltip. Nicht alle Status müssen in AB-R1B implementiert sein; Start mit Burn, Armor/HP/Stamina, Healing und einem Rate-Modifier.

### Event & effect vocabulary

`battleStart`, `onActivate`, `onOwnHit`, `onDamageDealt`, `onDamageTaken`, `onCriticalHit`, `onArmorGained`, `onBlock`, `onHeal`, `onStatusApplied`, `onStatusTick`, `onBattleEnd`. Jedes Event trägt Source, Target, Item-ID (falls vorhanden), Root/Parent-ID, Damage/Status-Typ, Zeit und Tags. `onOwnHit` ist instanzbezogen; globale Listener werden ausdrücklich deklariert.

Generische Actions: `damage`, `heal`, `grantArmor`, `modifyStat`, `applyStatus`, `removeStatus`, `gainResource`, `spendResource`, `triggerItem`, `convertStat`. Effects deklarieren Ziel, Condition, Menge/Formel und gegebenenfalls Duration, Internal Cooldown oder Charges. Neue primitives nur bei belegtem Content-Bedarf, nicht pro Item.

### Extreme builds & technical safety

- Keine pauschalen kleinen Caps für Armor, Damage, Attack Speed, Anzahl gleicher Items, Status-Stacks oder passive Boni. Platz, Kosten, Stamina und Counterplay begrenzen Builds natürlich.
- Engine-Minimalintervall (initial 50 ms), endliche Zahlen und sichere Integer-/Fixed-point-Arithmetik; kein Infinity, NaN oder Wraparound.
- Jede Reaction besitzt Root-/Parent-Provenance. Derselbe Listener darf standardmäßig nicht mehrfach auf derselben kausalen Linie reagieren; explizite wiederholbare Ketten nur über definierte bounded repeat primitive. Separater Root bei einer später regulär getakteten Aktivierung. Reflexions- und Proc-Events können per Tags von weiteren Triggern ausgenommen sein.
- Reaktive Ketten pro Root und Ereignisbudget pro Battle als deterministische Sicherheitsgrenzen; Budgetüberschreitung ist `simulationError`, kein stiller Sieg oder legitimer PvP-Loss. Diagnostik zeigt verursachende Items. Technische Grenzen anhand Stress-Tests einstellen und beobachten, nicht als normale Balance-Hebel verwenden.
- Das eingreifende Minotaurus-Ereignis übernimmt die geplante *Wrath of the Maze*-Eskalation. Beginn, Steigerung und garantierter Endpunkt werden konfiguriert; siehe verbindlicher Nachtrag.
- Snapshot-/Content-Validierung vor Simulation; ungültige Kombinationen sind nicht ausführbar. Content-Version während eines Runs fixieren oder explizit migrieren.

### Combat presentation

Battle UI zeigt Hero und Gegner, HP, Armor, Stamina, Status, aktives Inventar, Timer/Charges pro Item, ausgelöste Synergien. Gegner/Helden können als Pixel-Sprites animiert werden; keine FPS-Viewmodels erforderlich. Nach dem Kampf: Damage by Item, Healing, Armor Generated, Effective Damage, Activations, Procs, Trigger Sources und Timeline. Overkill/Overheal getrennt erfassen. Kein ungefilterter Event-Textstrom als Haupt-Feedback. Combat speed/pause nur Replay-Funktion, Inventar-Lock bis Abschluss.

## 8. Economy, loot and item progression

**Drachmas** als einzige universelle Run-Währung im MVP. Kein zusätzlicher Ressourcen-Fächer, solange er nicht spielerisch nötig ist. Crafting-Zutaten sind Items mit Footprint; sie erzeugen eine echte Platz-/Opportunitätsentscheidung. Shop-Angebote seed-basiert, über Reload stabil. Affinitätsspezifische Angebote gelegentlich, keine erzwungene Klassenbindung.

- Loot nach Monster, Elite und Guardian. Normal: kleine Drachma-Belohnung, Chance auf Item. Elite: bessere Auswahl. Guardian: garantierte Item-Auswahl, Floor-Fortschritt.
- Erste Tuning-Werte: Start 12 Drachmas; normaler Sieg 3–5; einfacher Shop-Itempreis 5–9; Sell-back 50% des Basispreises (abrunden); Reroll 2, danach pro Besuch ansteigend. Werte nur im Tuning-Katalog, nicht in UI hardcoden.
- Keine unendlichen Buy/Sell-/Fusion-/Craft-Gewinnschleifen; Transaktionen atomar und Preisregeln testbar. Angebote nicht kostenlos durch Verlassen neu ziehen.
- Bag Expansion bietet dauerhaft zusätzliche Zellen im Run; UI zeigt genaue Form und Preis vor Commit.
- Affinity Pools erlauben gezielte Suche, ohne jede Shop-Auslage auf die Klasse zu reduzieren.

### Fusion

Zwei Instanzen derselben Definition und desselben Tiers → eine Instanz des nächsthöheren Tiers. Im MVP über Olympian Forge, nicht automatisch beim Überlappen. Ergebnis-Preview inklusive Form, Stats und Kosten. Kein Tier oberhalb des Item-Maximums. Enchanted Instanzen nicht fusionieren, bis eine explizite Transferregel implementiert ist. Optionaler Fusionspreis als Datenwert; initial 0 an der Forge. Bei fehlendem Platz/ungültigem Output kein Zutatenverlust. Ergebnis kann nach Entfernen der Zutaten in freien Bag-Zellen oder der Staging Area platziert werden.

### Crafting / Ascension

Versionierte Recipes mit Eingabe-Definitionen, Mengen und Tier-Anforderungen, Output, Gebühr, Service-Gate. Rezepte sind auffindbar/lesbar, kein blindes Drag-Experiment als einzige Informationsquelle. Output-Tier ausdrücklich pro Recipe (`fixed`, `minInputTier` etc.), nie zufällig. Beispiel:

| Inputs | Output |
|---|---|
| Bronze Xiphos + Storm Crystal | Thunderforged Xiphos |
| Bronze Aspis + Gorgon Eye | Aegis of Medusa |
| Hunting Bow + Moonstone | Bow of Artemis |
| Iron Spear + Ocean Pearl | Trident of Poseidon |
| War Hammer + Eternal Flame | Hammer of Hephaestus |
| Golden Lyre + Soul Crystal | Lyre of Orpheus |

Ascension ist eine Rezeptkategorie für Mythic Outputs, kein separates komplexes UI-System im MVP.

### Enchanting (later)

Circe's Sanctum bietet sichtbare, auswählbare Enchantments; initial höchstens ein Enchantment-Slot je Instanz als Designhypothese. Zusatz-Affinity, Stats oder klar definierte Trigger. Keine Änderung des Footprints ohne vorher sichtbare Platzprüfung. Enchantments sind snapshot- und save-fähig. Keine unsichtbaren Reroll-Effekte.

## 9. Living Labyrinth & Divine Influence

Das frühere Living-Labyrinth-System bleibt als thematische und technische Basis, seine alten FPS-Wirkungen werden nicht blind übernommen. Nach jedem Guardian erhält der Spieler drei Wahlmöglichkeiten (Divine Influences) mit Vorteil und expliziter Änderung zukünftiger Encounter. Bis zu drei aktive Einflüsse als bisherige Designgrundlage; weitere Wahl ersetzt einen bestehenden Einfluss nach Vorschau. Die konkrete Cap-Regel wird in AB-R6 anhand der Run-Länge geprüft.

| Influence | Benefit | Consequence |
|---|---|---|
| Blessing of Zeus | More Storm offerings | More Shock-capable enemies |
| Pact of Hades | Better Spirit offerings | More Echo encounters |
| Gift of Hephaestus | Cheaper crafting | More armored enemies |

Ariadne's Thread: begrenzte Charges, sichtbare vorbereitete Anchors, sichere Reveal/Seal-Operationen mit Reachability-Checks. In der Expedition kostet eine echte Niederlage einen Knoten; der Rückkehrpunkt liegt vor der Begegnung. Mit Restfaden darf man einen bereits verlorenen normalen Kampf ohne zusätzlichen Knoten oder Siegprämie umgehen. Ein Wächter bleibt für den Ausgang verpflichtend und behält im Rückkampf seine niedrigsten verbliebenen Lebenspunkte, mindestens 1 LP; technische Abbrüche ändern keine Run-Daten. Nicht notwendig für AB-R1. Maze Chronicle dokumentiert Wahl, entdeckte Rezepte und Synergien. Ausgewählte Einflüsse wirken nachvollziehbar auf spätere Biome und Begegnungen; kein automatischer Hard Counter gegen den besten Spielerstat.

## 10. Asynchronous PvP — Echoes of the Fallen

### Offline-first

In der Vertical Slice sind Echoes versionierte lokal erzeugte oder kuratierte Build-Fixtures. Ingame klar als Simulation/Training Echo erkennbar, nicht als reale Online-Spieler ausgeben. Gegner-Build nutzt dieselben Inventar- und Kampfvorschriften. PvE-Monster können eigene generische Ability-/Item-Loadouts besitzen, aber keine zweite Simulationsengine.

### Online target (AB-R7)

Snapshot wird an definierten Fortschrittspunkten veröffentlicht, nicht willkürlich für Rewards gespammt. Felder: Snapshot-ID, anonymisierte Player-ID/Anzeige-Name, Klasse, Fortschritt, Ruleset/Content-Version, Item-Instanzen inkl. Layout, Tier, Enchantments, Blessings und erlaubte permanente Stats. Server rekonstruiert alle abgeleiteten Werte aus validierten Basisdaten, akzeptiert keine beliebigen Client-Stats.

Matchmaking nach Ruleset-Version, Floor/Expeditionsfortschritt und ggf. Ranking; kein grundsätzliches Build-Strength-Scaling. Zufall innerhalb eines passenden Pools. Anti-Repeat, Rate Limits, Validierung, idempotente Rewards und deterministische serverseitige Replay-Prüfung. Bei Ausfall des Servers bleibt PvE spielbar; keine heimliche Präsentation von Offline-Fixtures als Online-Rivalen. Backend-Provider in AB-R7 entscheiden, nicht vorab festschreiben.

Offen für später: Ranking-Modell, Pflicht/Optionalität einzelner PvP-Encounter, Niederlagenkonsequenzen, Snapshot-Auswahl, Missbrauchsschutz, Namensmoderation und Datenschutz. Keine öffentliche Ranked-Ökonomie auf Basis beliebiger Offline-Saves.

## 11. Build sandbox / internal Item Studio

Frühzeitig ein internes Developer-Tool innerhalb des Projekts, getrennt vom öffentlichen Spiel-UI. Kein Ersatz für Tests und keine separate Implementierung der Kampfregeln.

- Shape Editor mit Rotation, Markern und Preview.
- Affinities, Tags, Rarity, Tier-Regeln, Cooldowns, Costs, Trigger, Effects und Conditions bearbeiten; sofortige Validierung und verständliche Fehlermeldungen.
- Datengetriebener Rezepteditor mit Input/Output-Preview und Zyklus-/Referenzdiagnostik.
- Import/Export versionierter JSON-Content-Dateien ohne ausführbaren Fremdcode.
- Zwei Boards mit echten Inventory-Operationen, Klasse/Seed/Enemy-Fixture wählen, echten Simulator ausführen.
- Battle Replay, Item-Beiträge, Effektketten und Budgetdiagnostik.
- Batch-Simulation über Seeds/Builds mit Win Rate, Median Duration, Damage, Healing, Armor, Aktivierungen und Fehlerquote. Export der Ergebnisse; Batch-Workload bei Bedarf Worker-basiert, deterministisch.

Keine naive Balance ausschließlich über Win Rates: Diversität, Counterplay, Ramp-up, Platzkosten, Erreichbarkeit von Rezepten und Varianz der Angebote ebenfalls messen.

## 12. Initial content budget

| Scope | Target for integrated slice |
|---|---:|
| Playable classes | 3 |
| Item definitions | ~50 (including recipe ingredients and crafted outputs) |
| Recipes | ~20 (excluding automatic tier fusion rules) |
| Floor themes | 3 |
| Enemy families | ~10 |
| Guardians | 3 |

Die Anzahl ist ein Budget, keine Abnahmegarantie. Erstes Engine-Fixture-Set: 12–16 handverlesene Items für Attack, Armor, Heal, Stamina, Burn, Rate und Geometry Synergies. Content erst nach funktionierender Sandbox erweitern.

Beispielhafte Builds: *The Living Thunderstorm* (Activation Rate + Shock), *The Immovable Titan* (Armor → Damage), *Inferno* (Burn → Burst), *Immortal Oracle* (Healing → Armor), *Blood Engine* (Bleed + Life Steal), *Critical Madness* (Crit → extra Activations). Keine künstliche Garantie, dass jeder Build pro Run verfügbar ist. Jeder extreme Build braucht nachvollziehbare Investition, Ramp-up und mindestens situative Schwächen.

## 13. Technical target architecture & migration

Bestehender Stack bleibt TypeScript, React, Three.js/WebGL 2, Vite, vorhandene Test-Infrastruktur. Keine neue Engine oder unnötige Dependencies. Die genauen Modulpfade in AB-R0 aus aktuellem `main` ableiten.

```
Content Registry + Ruleset
      ↓
Inventory Domain → Build Resolver → Combatant Snapshot
      ↓                              ↓
Run Domain / Economy            Battle Simulator
      ↓                              ↓
Save / Encounter State          Event Log / Result
      ↓                              ↓
React UI + Three.js Exploration + Battle Presenter
```

Empfohlene getrennte Verantwortlichkeiten (`src/` nur exemplarisch): `autobattler/content`, `inventory`, `build`, `combat`, `economy`, `run`, `encounters`, `persistence`, `presentation`, `devtools`. Domain-Module importieren keine UI/Renderer-Module; UI dispatcht validierte Commands. Kein zweiter State für dieselben Werte. Single Source of Truth für Platzierung, Stats, Synergien, Combatant Snapshot und Item-Text-Resolver.

### Reuse / archive

| Current system | Decision |
|---|---|
| Three.js world, local pixel art, geometry | Reuse where compatible |
| Seeded dungeon generator / reachability | Adapt after audit |
| Existing inventory grid | Inspect pure geometry/transactions; reuse only where contract fits |
| Existing item IDs, affixes, stats | Audit; new content registry can intentionally redefine gameplay |
| FPS runtime, hand viewmodels, combat AI | Preserve as historical baseline; do not extend for autobattler |
| Party / turn-based legacy | Do not revive |
| Existing save schema v8 | Preserve and isolate; do not reinterpret as autobattler |
| Guardians, Ariadne's Thread, Living Labyrinth | Adapt through explicit interfaces in later waves |
| Existing tests | Keep meaningful regressions, add new domain tests; do not delete legacy tests simply to pass CI |

Create separate save namespace (proposal `motm_autobattler_v1`), `schemaVersion`, `rulesetVersion`, `contentVersion`. No implicit migration of old FPS expeditions. Old saves untouched. Archive tag/branch only if explicitly approved; AB-R0 must document the rollback strategy and base SHA. No destructive changes to `main`.

Assets: retain offline static pipeline, local registry, source/provenance notes. Create original Greek-themed icons in readable consistent pixel-art style; validate alpha, silhouette, footprint readability and native resolution. No runtime generative service. UI mockups are not gameplay acceptance evidence.

## 14. Quality gates

Every wave: typecheck, unit tests, production build, whitespace/diff check, clear PR scope and open issues. Browser QA required for UI/renderer waves; absence of Chromium is a blocker for visual acceptance, not a passed check. Use reproducible seeds, real browser screenshots and measured performance rather than asset-only previews.

Key regression suites:

- Polyomino rotations (four rotations identity), concavity, overlap, bounds, marker transform, atomic swap, duplicate IDs, stable serialization. Property tests across shapes/positions; compare preview vs commit.
- Synergy deduplication, rotation, multi-affinity, global/adjacent selector behavior, order independence, Staging excluded.
- Simulator same input/seed → byte-equivalent canonical result/log; mirrored identical builds show no side advantage across seeds; simultaneous death and status interactions; cooldown/stamina, missing/invalid content, trigger-loop diagnostics, extreme stat stress tests.
- Economy no negative balances, double rewards or buy/sell loops; failure rollback; fusion/crafting consume exactly intended inputs once.
- Exploration reachability, encounter persistence, collision, transition, no duplicate battles, save/resume, Guardian gate.
- Browser: desktop 1366×768 and 1920×1080; mobile portrait/landscape interaction checks, no clipping of grid/tooltip, drag/rotate via mouse and touch, actual gameplay screenshots.

Integrated slice acceptance: ordinary fresh run with each of 3 classes, multiple seeds; meaningful choice of routes, shop, rearrangement, fusion, recipe, normal fight, elite, local Echo, Guardian, save/reload and Floor 3 completion without debug cheats. Failures are informative, not automatically a game design flaw. Record normal victory path and loss path. No final balance claim from test fixtures.

## 15. Development roadmap

| Wave | Deliverable / gate |
|---|---|
| AB-R0 | Repo audit, GDD and architecture decisions, reuse map, migration and rollback plan; no runtime rewrite |
| AB-R1A | Headless polyomino inventory and validated data contract; geometry + transaction tests |
| AB-R1B | Headless deterministic battle core; simple fixture items and reproducibility tests |
| AB-R1C | Item Studio / Build Sandbox using actual inventory + simulator |
| AB-R2 | Affinities, marker synergies, generic triggers and extreme-build test suite |
| AB-R3 | Drachmas, loot, market, fusion, recipes, bag expansion |
| AB-R4 | Tile exploration and encounter state integration; first end-to-end single-floor loop |
| AB-R5 | Three MVP classes, initial content set and class identity |
| AB-R6 | Divine Influences, adapted Thread Anchors and three-floor slice acceptance |
| AB-R7 | Asynchronous PvP backend, snapshot validation and matching (after offline loop is fun) |
| AB-R8 | Expedition outcome and permanent meta-progression |
| AB-R9 | Unbegrenzte Tiefe: Biom-/Wächterrotation, längere Etagen und Skalierung; kein Minotaurus-Endboss |
| AB-R10 | Content expansion, balance, production art, audio, onboarding and release-oriented QA |

Offline Echo fixtures can enter AB-R4/AB-R5; AB-R7 is online expansion only. Do not postpone all playability until AB-R6: AB-R1C must already support real build experiments and AB-R4 a complete single-floor loop. Each wave is independently reviewable; no one giant migration PR.

## 16. Design decision log / unresolved points

Accepted direction: Greek mythology; self-controlled dungeon exploration; visible encounters; automatic battles; polyomino inventory; item/class affinities; spatial and triggered synergies; crafting/fusion; extreme builds; asynchronous PvP target.

Provisional decisions in this document: tile movement instead of free FPS; 6×5 start, Staging limit 4; 3 classes / 50 items / 20 recipes / 3 floors; 8 affinities; Tier I–V; stamina and damage semantics; one global inventory; seed/order policy; full HP after PvE wins; limited Thread retries; combat timeout and engine budgets. These are implementation defaults to validate, not immutable design promises. Initial numeric values must be centralized in data/ruleset.

Deferred decisions: final depth/run duration, dual masteries, meta-currency and unlocks, exact PvP penalties and ranking, backend provider, complex enchantments, long-term difficulty curve, monetization, distribution. No new feature should enter the first wave solely because it appeared in an illustrative concept.

## 17. AB-R0 — next task

Create a documentation-only audit and architecture PR from the current `main`. Record the actual base commit; verify existing module paths and dependency/test commands. Add this GDD under `docs/`, create a concise architecture/ADR and new AB roadmap, mark prior FPS roadmap as historical without erasing it, and specify the AB-R1A implementation contract. No production runtime change, no save mutation, no new dependency, no merge. Include a reuse/replace/retain map based on real code, risks and findings, exact verification commands/results, and any discrepancies between this proposal and the repository. Open a PR for review if the working environment supports it. If not, report the exact blocker and supply the patch/diff; never claim an unverified PR or test result.
