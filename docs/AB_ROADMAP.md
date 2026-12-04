# Maze of the Minotaur — Inventory Autobattler Roadmap

Diese Roadmap folgt dem [GDD v0.1](MOTM_INVENTORY_AUTOBATTLER_GDD_v0.1.md). Zahlen und Content-Beispiele bleiben Tuning-Hypothesen. Jede Wave bekommt einen eigenen Feature-Branch und PR; keine Wave wird selbstständig gemergt.

| Wave | Lieferumfang | Gate / Abgrenzung | Status |
| --- | --- | --- | --- |
| AB-R0 | Repo-Audit, Übernahme des GDD, Architekturentscheidungen, Wiederverwendungs- und Migrationsplan, AB-R1A-Vertrag | Nur Dokumentation; kein Runtime-, Save-, Asset- oder Dependency-Change | Gemergt (#36) |
| AB-R1A | Headless Polyomino Inventory Engine und validierter Geometrie-/Instanzvertrag | Geometry- und Transaktionstests; kein UI, Shop, Kampf oder Synergieauswertung | Gemergt (#37) |
| AB-R1B | Headless deterministischer Battle-Core mit kleinem Fixture-Katalog | Reproduzierbarer Event-Log, gleiche Regeln für beide Seiten, definierter Fehlerstatus | Gemergt (#39) |
| AB-R1B-HF1 | Statische PNGs im FPS-Renderer, Asset-Lifecycle-Fix, neue Gegnergrafiken und Browser-Regressionen | Sichtbare verzögerte Texturen, sechs Biome, alle 27 statischen Gegner; kein Battle- oder Inventory-Change | Gemergt (#40) |
| AB-R1C0 | UI Layout Foundation mit wiederverwendbaren Produktionskomponenten | Nutzt R1A/R1B-Domänenmodule und bestehende Fixtures; keine parallele Gameplay-Implementierung | Gemergt (#41) |
| AB-R1C1 | Internes Item Studio / Build Sandbox | Zwei R1A-Boards, R1B-konforme Content-Entwürfe, versionierter Austausch, echter Simulator und begrenzte Seed-Sweeps; kein öffentlicher Spielmodus | Gemergt (#43) |
| AB-R2A | Statische räumliche Synergien und Affinity Resolver | Ein deterministischer Resolver für Authoring, Highlight, Tooltip und validierte Snapshots; getrennt versionierte Fixtures; keine dynamischen Reaktionsketten | Gemergt (#44) |
| AB-R2B | Generische dynamische Trigger, Conditions, Status-Interaktionen und sichere Aktivierungsketten | Nutzt den R2A Content-/Resolver-Vertrag, versionierte R2B-Fixtures und begrenzte Reaktionsketten | Gemergt (#45) |
| AB-R3 | Drachmas, Loot, Charon-Markt, Fusion, Rezepte und Bag-Erweiterung | Atomare Transaktionen; keine Gratis-Rerolls oder Gewinnschleifen | Geplant |
| AB-R4 | Tile-Exploration und Encounter-State-Integration | Erster vollständiger Single-Floor-Loop; Erreichbarkeit, Kollision, Save/Resume und keine doppelten Encounter | Geplant |
| AB-R5 | Drei MVP-Klassen und erstes integriertes Content-Set | Stormcaller, Hoplite und Pyromancer; Umfang nach Playtest statt Content-Quote erzwingen | Geplant |
| AB-R6 | Divine Influences, adaptierte Thread Anchors und Drei-Floor-Slice | Normale Sieg- und Verlustpfade, Guardian-Gate, Run-Fortsetzung und Acceptance-Aufnahmen | Geplant |
| AB-R7 | Asynchrones PvP mit Snapshot-Validierung und Matching | Erst nach belegtem Offline-Spielspaß; Backend-Anbieter noch offen; PvE bleibt offline spielbar | Geplant |
| AB-R8 | Expeditionsergebnis und dauerhafte Meta-Progression | Erst nach der Offline-Slice; Meta-Währung und Unlock-Regeln separat entscheiden | Geplant |
| AB-R9 | Endlose Tiefe, Biomrotation, längere Etagen und skalierende Wächter | Kein geplanter Endboss; abwechslungsreiche, erreichbare und fortsetzbare Runs | Geplant |
| AB-R10 | Inhaltsausbau, Balance, Produktionsgrafik, Audio, Onboarding und Release-QA | Keine Release-Aussage ohne integrierte Akzeptanz- und Performance-Daten | Geplant |
| AB-PLAY04 | Frühe vollständige erste Labyrinthetage mit R1A-Rucksack, R2B-Kämpfen, Charon, Ariadnes Faden und Wächter-Ausgang | Vorab-Slice; lässt die übrige R3/R4-Sequenz und deren Umfang unverändert | Gemergt (#52) |

## Langzeit-Ziel: Tiefer statt Endboss

Der [verbindliche Nachtrag im GDD](MOTM_INVENTORY_AUTOBATTLER_GDD_v0.1.md#verbindlicher-nachtrag-endlose-tiefe-und-der-minotaurus) ersetzt das frühere Minotaurus-Endbossziel. Drei Etagen, drei Helden und der erste Itemkatalog sind nur die erste spielbare Ausbaustufe. Das Produktziel ist ein prinzipiell unbegrenzter Abstieg, mit größeren und längeren, aber dicht bespielten Etagen in wechselnden Biomen.

| Ausbauschritt | Neue Inhalte / Abnahme |
| --- | --- |
| Kampf und Bedienung | Drag & Drop, kontextgerechtes Gegnerinventar, kurze Tooltips, mehrere Charon-Angebote, echte Item-Cooldowns und VFX. Eigenes Kampfregel-Paket: Der angekündigte Minotaurus setzt bei zu langen Kämpfen beide Seiten unter steigenden Schaden. Er ist nicht angreifbar; normale Kämpfe bleiben unverändert, auch simultane K. o. werden deterministisch entschieden. |
| Routen und erste drei Etagen | Verzweigte Vorwärtsrouten in der Egoansicht, normale Feinde und Eliten, Schätze, Schmiede, Schreine und Wächter. Ariadnes Faden wiederholt nur die aktuelle Begegnung; Speichern und Weiterlaufen behalten Route und Belohnungen. |
| Helden, Builds und Inhaltsbibliothek | Hoplit, Sturmrufer und Pyromant zuerst, XP/Attribute, separate Ausdauer und Mana, Fusion/Rezepte, Seltenheiten/Affixe. Danach mehr Gegenstandsfamilien und Effekte, Elite-Mechaniken, Biomgegner und -wächter, mehr handgeschriebene Ereignisse und göttliche Entscheidungen. Die Zahlen der ersten Slice sind keine Obergrenzen. |
| Tiefer Abstieg | Seed-basierte Etagen mit Biomrotation, skalierender Herausforderung und mehr sinnvollen Stationen pro späterer Etage. Kein vorgesehener Endboss oder letzter Floor; Fortschritt misst u. a. erreichte Tiefe. Erreichbarkeit, Abwechslung, längere Runs und Save/Continue prüfen. |
| Echos und Meta | Gelegentliche optionale Offline-Echos, nach belegtem Offline-Spielspaß echte asynchrone Builds. Run-Ergebnis und dauerhafte Freischaltungen; Frequenz, Freischaltökonomie und Balance entscheiden Playtests. |

## Aktueller Spielstand und nächste Abnahmen

**New Expedition** startet die erste Etage mit Hoplit, Sturmrufer oder Pyromant, einer optionalen Startausrüstung, zwei verbindlichen Routen, Charon, Wächter und Ausgang. Gegnerbeute, Charons drei Angebote und die Itemdetails verwenden echte registrierte Gegenstände. [Der erste Forge- und Wertepass](AB_UI_REFERENCE_AND_FORGE.md) bringt eine freie 2→1-Tierfusion am sicheren Punkt, getrennte Basis-/Sekundärwerte und direkte Krits für Nahkampf, Fernkampf und Zauber in dieselbe Expedition. Die Kämpfe werden in Echtzeit abgespielt (#75); das ändert weder die Simulation noch EP, Beute oder Kampfregeln. AB-PLAY05B3 schaltet die Minotaurus-Intervention ausschließlich für Expeditionen ein.

Der erste Abzweig verlangt eine verbindliche Nord- oder Südwahl; der andere Ast und bereits durchquerte Routenkanten bleiben gesperrt. Beide Wege treffen vor Charon zusammen. Beide Zugänge zum ungewählten Ast bekommen ein sichtbares Fallgitter. Nach einer echten Niederlage verbraucht Ariadnes Faden einen Knoten und setzt am sicheren Punkt vor der Begegnung fort. Solange mindestens ein Knoten bleibt, kann man einen gewöhnlichen Gegner erneut versuchen oder ohne Sieg, Beute, Cache oder zusätzliche EP passieren. Charon bleibt erreichbar. Der Etagenwächter muss tatsächlich besiegt werden und behält bei einem Rückkampf seine erlittenen Wunden. Technische Abbrüche ändern nichts. Auf dem Laptop liegt die ungequetschte Egoansicht hinter Inventar, Karte und Aktionen; Beleuchtung und Tooltips bleiben lesbar, ohne das Bild an der Weggabelung zu verkleinern.


| Reihenfolge | Paket | Abnahmekriterien | Status |
| --- | --- | --- | --- |
| 1 | AB-PLAY04: Erste vollständige Etage | Beide Routen bis zum Wächter, Beute und Charon-Handel, volle HP nach Siegen, fünf Ariadne-Knoten als Versuche, Rückkehr zum sicheren Punkt, keine doppelten Belohnungen, Abschluss und Neustart. | [PR #52](https://github.com/ThuleGamesDev/Aether-Crawl-/pull/52), gemergt |
| 2 | AB-PLAY05A1: Echte Gegnerbeute | Nach dem Sieg eine kompakte sichtbare Auswahl aus echten, ausdrücklich lootbaren Gegneritems; im ersten Pass höchstens ein Item, R1A-Platzierung vor Commit, invalid/full/aborted selection bleibt verlustfrei, Auswahl einmalig. Drachmas, Caches und Fortschrittsflags bleiben getrennt; Tray sitzt außerhalb des Weltbilds. | [PR #54](https://github.com/ThuleGamesDev/Aether-Crawl-/pull/54), gemergt |
| 3 | AB-PLAY05A2a: Responsive Layout | Volle Desktopbreite, ungefähr 26/48/26 für Pack/Welt/Gegner; Aktionspanel direkt unter dem unverzerrten Weltbild; 390px ohne horizontalen Überlauf und mit bedienbarem Pack. | [PR #55](https://github.com/ThuleGamesDev/Aether-Crawl-/pull/55), gemergt |
| 4 | AB-UI-QOL: Drag und Charon-Shop | Nach dem Layout-Pass: Item-Drag mit derselben R1A-Vorschau und weiterhin verfügbaren Klick-/Tastatur-/Touchwegen; Charon mit mehreren visuellen, bezahlbaren Angeboten, Preis/Stats-Tooltips, atomarem Einmalkauf und ohne Gratis-Reroll. Keine Mana-/XP-Progression vorziehen. | Geplant · eigener Review-PR |
| 5 | AB-MODE / AB-PLAY05A2b: Autobattler als reguläres Spiel | Alten FPS-Einstieg aus dem normalen Menü entfernen; vorhandene Heldenauswahl und Werte in den Autobattler übernehmen. Historische FPS-Saves und benötigte Assets unverändert lassen. Das Menü bietet eine neue Expedition und Spielhilfe; weder FPS noch ein irreführendes Continue werden ausgeliefert. | Gemergt (#71) |
| 6 | AB-PLAY05B1/B2: Cooldowns und sichtbare Kampftreffer | Ereignisgetriebene Item-Cooldowns auf beiden Boards; kurze, kausal zugeordnete PNG-Effekte für echte Treffer, Block und Gift. Keine erfundenen Projektile ohne erreichbare Fernkampfquelle. | [PR #59](https://github.com/ThuleGamesDev/Aether-Crawl-/pull/59) und [PR #60](https://github.com/ThuleGamesDev/Aether-Crawl-/pull/60), gemergt |
| 7 | AB-PLAY05B3: Minotaurus beendet Pattsituationen | Expedition-only Warning und steigende, gleichzeitig angewandte wahre Umweltschadensimpulse statt Wrath; ein garantierter Hard Stop, Tiebreak aus relativer Vor-Batch-HP bzw. seedstabilem exaktem Gleichstand. Technische Fehler bleiben Retry-Fälle ohne Fortschritt. | [PR #62](https://github.com/ThuleGamesDev/Aether-Crawl-/pull/62), gemergt |
| 8 | AB-HERO-START: Drei echte Starthelden | Vor dem Floor Hoplit, Sturmrufer und Pyromant auswählen; Porträt, R1A-Rucksack und R2B-Kampfsnapshot bleiben synchron. Sturmrufer nutzt registrierte Sturmausrüstung, Pyromant aktive Feuer-/Burn-Gegenstände; Klassenpassive bleiben separat. | Gemergt (#67, #70) |
| 9 | AB-HERO-PROGRESSION: XP, Level und wirksame Attribute | Je echtem Sieg oder echter Niederlage einmalige XP; automatisches Wachstum für STR/DEX/INT/VIT; Checkpoint erhält Run-Entwicklung, Neustart setzt sie zurück. Erste Nord-Schwelle nach einem Sieg. | Gemergt (#68) |
| 10 | AB-RES: Ausdauer und Mana | Expedition-only getrennte Ressourcenpools für Held und Gegner; nur registrierte aktive `spell`-Items zahlen Mana, Waffen/Schildaktionen zahlen Stamina. Beide regenerieren und warten bei Knappheit; dynamische Aktivierungen zahlen genau einmal. Mana-freie Legacy-Snapshots bleiben unverändert. | Gemergt (#69) |
| 10a | AB-KITS: Startwahl und Feuer-Balance | [Je eine optionale Zusatzausrüstung für Sturmrufer und Pyromantin; das Feuer-Startkit reagiert früher.](AB_OPENING_KITS.md) | Gemergt (#70) |
| 11 | AB-PLAY05B4: Fernkampf und kritische Treffer | Explizite `melee`/`ranged`/`spell`-Metadaten statt Schluss aus Schadensart; optionaler echter Hunting Bow als Nordräuber-Beute, Stamina pro Aktivierung und sichtbarer Pfeil. DEX skaliert Fernkampfschaden und Krit-Chance, STR Nahkampfschaden und Krit-Schaden. Krit-Chance und Krit-Schaden gelten auch bei direkten Nahkampf- und Zaubertreffern. Krits sind seedstabil und betreffen nur direkte, getaggte Aktivierungstreffer. | In Review (#72) |
| 12 | AB-VFX: Echte Kampf-Sprites | Neue transparente PNGs für Schwerthieb, Feuer und Blitz; Bild folgt dem konkreten Treffer, nicht nur der Schadensart. Block, Gift, Pfeile und Minotaurus bleiben unterscheidbar. | [Grafiken und Zuordnung](AB_EXPEDITION_COMBAT_ART.md) |
| Begleitend | AB-ART: Restliche Platzhalter-Grafiken | Die für Etage, Beute, Charon, Weltprops und Kampf tatsächlich verwendeten alten oder codegezeichneten Bildquellen durch ChatGPT-ImageGen-PNGs bzw. Sprite-Sheets ersetzen. Assets im normalen Spielpfad prüfen; dynamischer Renderer, Rastermaske und Eingabelogik bleiben Code. Wände wiederholen in X/Y ohne Kantenversatz; ausgetauschte Itemgrafiken passen in ihre Polyomino-Flächen. | Wand-PNGs (#50) und erste sechs Item-PNGs (#51) gemergt; Rest offen |
| Begleitend | AB-PLAY-QA: Follow-up aus unabhängiger Prüfung | Initialer Tastaturfokus ohne Maus, keine Bewegung per Rechts-/Mittelklick am Steuerkreuz, keine diagonal durch Mauerecken abkürzende Kamerainterpolation; Tests für echte Eingabe- und Zwischenbildzustände. Letzter Treffer und Giftursache gehören zu 05B. | Befunde aus #49; offen |

Danach die verbliebenen Economy-/Exploration-Aufgaben aus AB-R3/R4 (z. B. weitere Schmiederezepte, Verzauberungen und Save/Resume), dann Klassen/Content und die Drei-Etagen-Slice. Asynchrones PvP und Meta bleiben hinter dem Offline-Playtest. Jedes Paket bleibt ein eigener Review-PR; nach einem bestätigten Merge wird der private Sites-Spielstand aktualisiert.

## Heldenentwicklung und Umstieg auf Autobattler-only

Diese Anforderungen gelten zusätzlich zum Playtest-Plan oben; die exakten Regeln stehen im [GDD-Nachtrag](MOTM_INVENTORY_AUTOBATTLER_GDD_v0.1.md#verbindlicher-nachtrag-spielmodus-ressourcen-und-heldenentwicklung).

| Reihenfolge | Paket | Abnahmekriterien |
| --- | --- | --- |
| Mit PLAY05A2 | AB-MODE: Autobattler als reguläres Spiel | Altes Echtzeit-FPS im normalen Menü ausblenden; tilebasiertes Labyrinth behalten. Vorhandene Heldenauswahl und Werte in den Autobattler führen; FPS-Saves unverändert lassen. Interne Preview und Studio sind keine weiteren Spielmodi. |
| Mit/vor PLAY05B | AB-RES: Ausdauer und Mana | Versioniertes Expedition-Ruleset: INT-bestimmtes Heldenmana, Mana für aktive registrierte Zauber, getrennte Mana-/Stamina-Regeneration und Retry; passive oder ausgelöste Folgeeffekte werden nicht doppelt belastet. | Gemergt (#69) |
| Geliefert (#68, #72) | AB-PLAY-HERO-PROGRESSION | XP und automatische STR/DEX/INT/VIT-Entwicklung; B4 bindet Nahkampf, Fernkampf, Zauber und seedstabile Fernkampf-Krits an explizite Angriffstypen. | Gemergt (#68); B4 in Review (#72) |
| Danach | AB-AFFIX: Raritäten und Verzauberungen | Basisitem, Tier, Seltenheit und Affixe getrennt; mit kleinem deterministischem Pool starten, dann Ausrüstung, Pools und Balance ausbauen. Kein Re-Roll durch Wiederholung oder UI. |

## Sequenz und Leitplanken

- AB-R1A bleibt ein headless Domain-Paket. Die FPS-App und ihre v8-Saves werden nicht an das neue Inventory gekoppelt.
- AB-R1B simuliert mit validierten Snapshots und demselben Simulator für Monster, Offline-Echoes und spätere PvP-Verifikation. Keine zweite Kampf-Engine für einen Gegnertyp.
- AB-R1B ist als reine Domain-Engine implementiert; Fixture-Werte sind keine Balance-Aussage. R1C0/R1C1 nutzen dieselben Inventory-/Build-/Combat-APIs.
- AB-R1B-HF1 (#40), AB-R1C0 (#41) und AB-R1C1 (#43) sind gemergt. R1C0 bleibt als eigene `?mode=ab-preview`-Regression erhalten; R1C1 stellt das interne Studio unter `?mode=ab-studio` bereit.
- AB-R1C0 stellt unter `?mode=ab-preview` eine separate Produktions-Preview mit R1A-Inventargeometrie und einem einmal simulierten R1B-Fixture-Replay bereit. Die Preview bleibt vom FPS-Menü und seinen Saves getrennt; das interne Item Studio ist inzwischen unter `?mode=ab-studio` verfügbar. Siehe [AB-R1C0 Implementation](AB_R1C0_IMPLEMENTATION.md).
- AB-R1C1 ergänzt unter `?mode=ab-studio` ein internes Werkzeug. Es bearbeitet zwei R1A-Builds, validiert Test-Content mit R1B, exportiert Build-Envelope v1 und spielt den realen R1B-Simulator ab. Seed-Sweeps laufen im Worker und verwenden einen festen Studio-Workload-Rahmen. Siehe [AB-R1C1 Implementation](AB_R1C1_IMPLEMENTATION.md).
- Nach AB-R1C1 folgt AB-R2 in getrennten PRs. R2A wertet deklarierte Affinity- und räumliche Regeln statisch aus; R2B ergänzt generische dynamische Trigger und Status-/Reaktionsketten. R3 bleibt Economy und Crafting und beginnt erst nach diesen Resolver-Waves.
- AB-R4 liefert bereits einen vollständigen einzelnen Floor. Spielbarkeit wird nicht bis AB-R6 aufgeschoben.
- AB-PLAY01 ist ein vorgezogener, spielbarer Mini-Slice vor der weiteren R3/R4-Arbeit. Er nutzt das R1A-Inventar und den R2B-Kampfsimulator mit zwei festen Begegnungen und einem formbaren Loot-Gegenstand. Der aktuelle Sequenzstatus und die aus den Playtests abgeleiteten Pakete stehen oben. Umsetzung und Abnahme stehen in [AB-PLAY01 Implementation](AB_PLAY01_IMPLEMENTATION.md).
- Offline-Echo-Fixtures dürfen in R4/R5 auftauchen und werden klar als Simulation angezeigt. Online-PvP beginnt nicht vor AB-R7.
- Kein neuer Dependency-, Framework- oder Engine-Wechsel ohne eigenen belegten Bedarf und PR.
- Die alte FPS-Entwicklung bleibt historisch nachvollziehbar, ist aber kein aktiver Spielmodus mehr. Aufteilung gemeinsam genutzter Assets und gezielter Rückbau sind getrennt zu prüfen; bestehende FPS-Saves werden nicht gelöscht.
