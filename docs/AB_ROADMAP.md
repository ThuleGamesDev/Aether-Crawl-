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
| AB-R2B | Generische dynamische Trigger, Conditions, Status-Interaktionen und sichere Aktivierungsketten | Nutzt den R2A Content-/Resolver-Vertrag, versionierte R2B-Fixtures und begrenzte Reaktionsketten | PR #45 offen zur Prüfung |
| AB-R3 | Drachmas, Loot, Charon-Markt, Fusion, Rezepte und Bag-Erweiterung | Atomare Transaktionen; keine Gratis-Rerolls oder Gewinnschleifen | Geplant |
| AB-R4 | Tile-Exploration und Encounter-State-Integration | Erster vollständiger Single-Floor-Loop; Erreichbarkeit, Kollision, Save/Resume und keine doppelten Encounter | Geplant |
| AB-R5 | Drei MVP-Klassen und erstes integriertes Content-Set | Stormcaller, Hoplite und Pyromancer; Umfang nach Playtest statt Content-Quote erzwingen | Geplant |
| AB-R6 | Divine Influences, adaptierte Thread Anchors und Drei-Floor-Slice | Normale Sieg- und Verlustpfade, Guardian-Gate, Run-Fortsetzung und Acceptance-Aufnahmen | Geplant |
| AB-R7 | Asynchrones PvP mit Snapshot-Validierung und Matching | Erst nach belegtem Offline-Spielspaß; Backend-Anbieter noch offen; PvE bleibt offline spielbar | Geplant |
| AB-R8 | Expeditionsergebnis und dauerhafte Meta-Progression | Erst nach der Offline-Slice; Meta-Währung und Unlock-Regeln separat entscheiden | Geplant |
| AB-R9 | Minotaur, vererbte Einflüsse und finale Guardian-Folge | Endgame-Progression gegen tatsächliche Build-Diversität prüfen | Geplant |
| AB-R10 | Inhaltsausbau, Balance, Produktionsgrafik, Audio, Onboarding und Release-QA | Keine Release-Aussage ohne integrierte Akzeptanz- und Performance-Daten | Geplant |
| AB-PLAY04 | Frühe vollständige erste Labyrinthetage mit R1A-Rucksack, R2B-Kämpfen, Charon, Ariadnes Faden und Wächter-Ausgang | Vorab-Slice; lässt die übrige R3/R4-Sequenz und deren Umfang unverändert | Review-PR |

## Sequenz und Leitplanken

- AB-R1A bleibt ein headless Domain-Paket. Die FPS-App und ihre v8-Saves werden nicht an das neue Inventory gekoppelt.
- AB-R1B simuliert mit validierten Snapshots und demselben Simulator für Monster, Offline-Echoes und spätere PvP-Verifikation. Keine zweite Kampf-Engine für einen Gegnertyp.
- AB-R1B ist als reine Domain-Engine implementiert; Fixture-Werte sind keine Balance-Aussage. R1C0/R1C1 nutzen dieselben Inventory-/Build-/Combat-APIs.
- AB-R1B-HF1 (#40), AB-R1C0 (#41) und AB-R1C1 (#43) sind gemergt. R1C0 bleibt als eigene `?mode=ab-preview`-Regression erhalten; R1C1 stellt das interne Studio unter `?mode=ab-studio` bereit.
- AB-R1C0 stellt unter `?mode=ab-preview` eine separate Produktions-Preview mit R1A-Inventargeometrie und einem einmal simulierten R1B-Fixture-Replay bereit. Die Preview bleibt vom FPS-Menü und seinen Saves getrennt; das interne Item Studio ist inzwischen unter `?mode=ab-studio` verfügbar. Siehe [AB-R1C0 Implementation](AB_R1C0_IMPLEMENTATION.md).
- AB-R1C1 ergänzt unter `?mode=ab-studio` ein internes Werkzeug. Es bearbeitet zwei R1A-Builds, validiert Test-Content mit R1B, exportiert Build-Envelope v1 und spielt den realen R1B-Simulator ab. Seed-Sweeps laufen im Worker und verwenden einen festen Studio-Workload-Rahmen. Siehe [AB-R1C1 Implementation](AB_R1C1_IMPLEMENTATION.md).
- Nach AB-R1C1 folgt AB-R2 in getrennten PRs. R2A wertet deklarierte Affinity- und räumliche Regeln statisch aus; R2B ergänzt generische dynamische Trigger und Status-/Reaktionsketten. R3 bleibt Economy und Crafting und beginnt erst nach diesen Resolver-Waves.
- AB-R4 liefert bereits einen vollständigen einzelnen Floor. Spielbarkeit wird nicht bis AB-R6 aufgeschoben.
- AB-PLAY01 ist ein vorgezogener, spielbarer Mini-Slice vor der weiteren R3/R4-Arbeit. Er nutzt das R1A-Inventar und den R2B-Kampfsimulator mit zwei festen Begegnungen und einem formbaren Loot-Gegenstand. Der übrige Sequenzstatus bleibt unverändert. Umsetzung und Abnahme stehen in [AB-PLAY01 Implementation](AB_PLAY01_IMPLEMENTATION.md).
- AB-PLAY04 erweitert denselben Menüeinstieg zu einer kompakten vollständigen ersten Etage: Nord-/Südrouten, sichere Punkte, einmalige Beute, ein fester Charon-Kauf, fünf Faden-Knoten, gemeinsamer Wächter und Ausgang. Das ist ein vorgezogener spielbarer Slice; es setzt R3/R4 nicht stillschweigend um oder ändert deren restlichen Sequenzumfang. Details und Abnahmen stehen in [AB-PLAY04 Implementation](AB_PLAY04_IMPLEMENTATION.md).
- Offline-Echo-Fixtures dürfen in R4/R5 auftauchen und werden klar als Simulation angezeigt. Online-PvP beginnt nicht vor AB-R7.
- Kein neuer Dependency-, Framework- oder Engine-Wechsel ohne eigenen belegten Bedarf und PR.
- Die alte FPS-Entwicklung bleibt im Repository dokumentiert und erhalten. Sie wird nicht durch diese Roadmap gelöscht oder automatisch migriert.
