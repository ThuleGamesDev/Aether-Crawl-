# AB-R0 — Repository-Audit, Architektur und Migration

**Status:** Dokumentationsphase für Review
**Analysierter Stand:** main, Commit 6c088a1bbf726b0d3c577c7732241df0b3103c41
**Feature-Branch:** codex/ab-r0-inventory-autobattler-architecture
**Verbindliche Grundlage:** [Inventory Autobattler GDD v0.1](MOTM_INVENTORY_AUTOBATTLER_GDD_v0.1.md)

## Auftrag und Umfang

AB-R0 überführt das GDD in die Projektdokumentation, ordnet den tatsächlich vorhandenen Code ein, schlägt Zielgrenzen vor und legt den nächsten Implementierungsschritt fest. Diese Änderung enthält keine Gameplay-, Laufzeit-, Asset-, Save- oder Abhängigkeitsänderung. Der FPS-Stand und seine Spielstände bleiben vollständig erhalten.

Das beigefügte GDD wurde inhaltlich übernommen; vier Metadaten-Hardbreaks wurden als explizite HTML-Zeilenumbrüche geschrieben, damit der Whitespace-Gate sauber bleibt. Der getrennte R6F6-Cleanup-PR #35 ist beim Audit offen und ungemergt. Deshalb beschreibt dieses Dokument den wirklichen Stand von main; es setzt keine dort vorgeschlagenen Bereinigungen voraus. Beide Feature-Branches basieren auf demselben main-Commit.

## Repository-Befund

Das Repository hat kein src-Verzeichnis. Die Anwendung startet über index.html und index.tsx, rendert die React-Oberfläche aus App.tsx und erzeugt bei Spielstart einen FPSGameRuntime. Dieser treibt die Welt- und Kampfsimulation; SceneRenderer und Three.js stellen den First-Person-Labyrinthlauf, Gegner, Waffen, Figuren, Pixelgrafik und Effekte dar. Die aktiven Pfade liegen vor allem in engine/, world/, player/, combat/, services/, data/, presentation/ und components/.

Der aktuelle Produktstand ist ein solo First-Person-Action-Roguelite mit Bewegung, manuellem Kampf, acht FPS-Klassen, Ausrüstungsslots, Skills, Guardians, fünf vorhandenen Floors und Version-8-Expeditionsspeichern. Er ist noch kein Inventory Autobattler. Die ältere gruppenbasierte Initiative-/Dungeonlinie ist laut README inaktiver historischer Quellcode mit isolierten Tests.

| Bereich | Tatsächlicher Stand auf main | Konsequenz für AB |
| --- | --- | --- |
| Anwendung und Renderer | React 18, TypeScript, Vite 5, Three.js/WebGL 2; keine zweite Autobattler-Anwendung | Stack und Renderer bleiben erhalten. Neue Domänenlogik wird zunächst unabhängig vom UI angelegt. |
| Inventar | services/inventoryGrid.ts und services/inventory.ts; aktuelles FPS-Inventar ist 10×5, Rechteck-Footprints werden aus Itemtyp und Visualtyp abgeleitet, Positionen speichern Instanz-ID/x/y, ungültige Positionen werden normalisiert, nicht platzierbare Items können im Overflow liegen. | Als Referenz für stabile IDs, Validierung und unveränderliche Transaktionen nutzbar. Geometrie, Rotation, freie Bag-Zellen, Marker und Staging-Vertrag müssen neu entstehen. Das FPS-Inventar bleibt unverändert. |
| Item- und Ausrüstungsdaten | types.ts, data/itemBases.ts, data/itemAffixes.ts, data/uniqueItems.ts, services/itemization.ts und equipmentRules.ts; bestehende Rarities, Affixe, Ausrüstungsslots und abgeleitete FPS-Stats. Keine eigenständige Storm/Fire/Earth-Affinity-Registry nach GDD-Vertrag. | Neue versionierte Autobattler-Contentdaten separat definieren. Keine implizite Umdeutung alter Item-IDs, Affixe oder Ausrüstungsslots. |
| Kampf | FPSGameRuntime, PlayerCombat, combat/, services/combatRuntime.ts und enemyAI.ts implementieren aktive oder gruppen-/rundenbasierte Kampfregeln. Das aktive FPS-Spiel verlangt manuelle Aktionen. | Für den zeitbasierten Autobattle-Simulator fachlich nicht wiederverwenden. Bestehende FPS-Regeln und Tests bleiben als historische Regression erhalten. |
| Labyrinth | world/DungeonWorld.ts ruft die Architektur-Generierung mit 23×23 Zellen und Guardian-Arena auf. services/dungeonGenerator.ts hat außerdem einen 12×12-Standardpfad; services/labyrinthLayout.ts verlangt für die Architektur mindestens 23 Zellen und ungerade Dimensionen. Floor-Pläne und Ariadne-Thread prüfen Erreichbarkeit und sichere Kartenänderungen. | Seeded-Layout und Reachability sind mögliche spätere Adapter für AB-R4/R6. Die konkrete GDD-Exploration und Encounter-Persistenz müssen zuerst gegen ihren Tile-/Service-Vertrag geprüft werden. |
| Living Labyrinth | Maze Laws, Thread Anchors, Synergien und Chronicle sind vorhanden und FPS-seitig gespeichert. | Thema und ggf. Reachability-Funktionen später über explizite Schnittstellen anpassen; Effekte nicht automatisch ins neue Regelnmodell übernehmen. |
| Saves | services/mazeSave.ts verwendet den Schlüssel maze_of_the_minotaur_fps_r2a_save_v2 und Version 8. services/fpsSave.ts bewahrt zusätzlich ein älteres, separates FPS-Format. | Beide FPS-Schlüssel und ihre Migrationen unangetastet lassen. Kein Autobattler-Load darf einen FPS-Spielstand lesen, ersetzen, migrieren oder löschen. |
| Darstellung und Inhalte | Lokale Pixel-/Figurenassets, data/assetRegistry.ts, data/itemIconRegistry.ts, AssetManager, PixelArtRenderer und Generator-/Validierungsdokumente sind vorhanden. | Asset-Resolver und offline Asset-Pipeline können nach Audit weitergenutzt werden. Autobattler-Icons und Sprites bekommen eigene Registry-IDs und Herkunftsnotizen. Keine Laufzeit-Bildgenerierung. |
| Tests und Werkzeuge | 38 Vitest-Dateien; Typecheck-, Test-, Build- und Playwright-Skripte in package.json. Auf dem analysierten main ist keine GitHub-Actions-Datei eingecheckt. bun.lock liegt vor; die Paketmanifest-Versionen deklarieren zusätzlich npm-Kommandos. | Vorhandene Toolchain beibehalten, keine neue Dependency. Domain-Gates zuerst headless; Browser-QA erst für spätere UI-/Renderer-Wellen. |
| Projektbereinigung | main enthält noch unverbundene Syndicate-Prototypdateien und bun.lock. Der separate R6F6-PR #35 schlägt deren Bereinigung vor und ist während dieses Audits offen. | Cleanup als getrennten PR prüfen; AB-R0 setzt den Merge nicht voraus und ändert keine dieser Dateien. |

### Befunde, die in der Umsetzung nicht übergangen werden dürfen

1. Die aktuelle Inventargeometrie ist kein Polyomino-System. Rechteck-Footprints stammen aus Itemtyp und Visualtyp; Formrotation und Markertransformation existieren nicht.
2. Aktive FPS-Items werden zusätzlich in einem Ausrüstungs-Paperdoll ausgewertet. Das GDD erklärt das platzierte Inventar zum Build. Die neue Domäne darf deshalb nicht dieselben Items doppelt über FPS-Slots und Autobattler-Brett aktivieren.
3. FPS-Klassen-IDs und Klassenpassives bilden nicht die drei neuen GDD-Klassen Stormcaller, Hoplite und Pyromancer ab. Gleiche Namen sind keine Kompatibilitätsgarantie.
4. Der bestehende FPS-Simulatorzustand verwendet Echtzeitwerte und Aktionen. Der Autobattle-Core braucht einen isolierten, deterministischen Vertrag mit integer Millisekunden und validierten Combatant-Snapshots.
5. Die GDD-Zahlen wie Starttaschengröße, vier Staging-Plätze, Schadenswerte und Kampfzeitbudgets sind ausdrücklich Tuning-Hypothesen. Sie werden zentralisiert und als Defaults geführt, nicht als unumstößliche Architekturgrenzen.
6. R6F6 PR #35 ist auf main noch nicht enthalten. Seine Repository- und Asset-Bereinigung ist keine Voraussetzung, um die Domänengrenzen aus AB-R0 festzulegen.

## Wiederverwendung und Abgrenzung

| System | Entscheidung | Begründung |
| --- | --- | --- |
| TypeScript, React, Vite, Three.js, WebGL 2 | Weiterverwenden | GDD verlangt den vorhandenen Stack; keine Engine-Migration. |
| Seeded Dungeon- und Labyrinth-Generierung | Später adaptieren | Layout- und Reachability-Bausteine sind nützlich, ersetzen jedoch keine Encounter-State- und Tile-Bewegungsprüfung. |
| inventoryGrid.ts | Nur als Muster und Testreferenz verwenden | Rechtecke und Typregeln erfüllen den neuen freien Polyominovertrag nicht. |
| Item-Basen, Affixe, Uniques und FPS-Stats | FPS-Bestand erhalten; Autobattler-Daten separat modellieren | Die Regeln, Slots, IDs und Effekte haben andere Semantik. Gemeinsame Definitionen erst nach konkretem Bedarf über Adapter lesen. |
| FPS-Kampf, Gegner-AI, First-Person-Viewmodels und FPS-Runtime | Bewahren, nicht für den Autobattle umbauen | Sie gehören zum vorhandenen Entwicklungsstand und würden sonst zwei inkompatible Kampfmodelle koppeln. |
| Party-/Initiative-Dungeonpfad | Historisch belassen, nicht reaktivieren | README kennzeichnet ihn als inaktiv; separate Tests dokumentieren den Bestand. |
| Maze Laws, Ariadne's Thread, Chronicle, Guardians | Für spätere AB-R6-Wellen prüfen und adaptieren | Die Designs bleiben thematisch relevant, ihre FPS-Trigger und Saveformen sind jedoch keine neue Autobattler-Regelquelle. |
| Asset-Registry und Pixelgrafik-Pipeline | Selektiv weiterverwenden | Neue Content-Assets bleiben lokal, deterministisch und mit Asset-IDs/Provenienz dokumentiert. |
| FPS-Speicherformat | Unverändert behalten | Es enthält gültige laufende Spielstände und Migrationen bis Version 8. |

## Zielarchitektur

AB erhält im Repository-Wurzelverzeichnis den eigenständigen Modulbereich autobattler/. Das vorhandene Repository hat kein src/; die Pfade aus dem GDD sind Beispiele und rechtfertigen keinen Quellbaum-Umzug.

    autobattler/
      content/       versionierte Definitionen, Ruleset und Validierung
      inventory/     Zellen, Footprints, Marker, Commands, Transaktionen
      build/         Auflösung von Platzierungen zu Build- und Combatant-Snapshots
      combat/        deterministischer, headless Battle-Simulator, Events und Resultate
      economy/       Drachmas, Angebote, Loot, Fusion und Rezepte
      encounters/    sichtbare Encounter- und Service-Verträge
      run/           Seed, Floor-Fortschritt und Encounter-Persistenz
      persistence/   getrenntes Autobattler-Schema, Parse/Validate/Migrate
    presentation/
      autobattler/   spätere React- und Three.js-Präsentation
    devtools/
      autobattler/   spätere Item-Studio- und Batch-Simulationswerkzeuge

Abhängigkeitsrichtung:

    versionierte Content-Daten
        → Inventory-Domain
        → Build Resolver
        → Combatant-Snapshot
        → Battle-Simulator
        → Event-Log und Battle-Result
    Run, Economy und Encounters → persistierbarer Autobattler-Run
    React/DOM und Three.js → lesen Domänenzustand, senden validierte Commands
    Devtools → benutzen dieselbe Inventory-, Resolver- und Simulator-Implementierung

Die Module unter autobattler/ bleiben frei von React, Three.js, DOM, Audio, Netzwerk, Wall Clock und unkontrolliertem Zufall. Domänenfunktionen nehmen Zustand und Command entgegen und liefern Ergebnis plus Fehlergrund zurück. Preview und Commit rufen dieselbe Validierungslogik auf. Die Item-Platzierung ist die einzige aktive Build-Wahrheit; abgeleitete Werte werden aus ihr aufgelöst. Battle-Snapshots werden zu Kampfstart validiert und während der Simulation nicht durch UI-Aktionen verändert.

Ein Item-Studio, die neue UI und der Battle-Presenter müssen später dieselben Engine- und Ruleset-Module aufrufen; es gibt keine parallele Test- oder Balance-Implementierung.

## Save-, Migrations- und Rollback-Strategie

- Die bestehende FPS-Welt bleibt auf dem aktuellen Hauptzweig erhalten; AB-R0 ändert keine Runtime-Datei und keine Save-Funktion.
- Das Autobattler-Format erhält einen eigenen Namespace gemäß GDD-Vorschlag motm_autobattler_v1. Das Run-Envelope trägt getrennt schemaVersion, rulesetVersion und contentVersion.
- Es gibt keine automatische Konvertierung von FPS-Version 8. Die beiden FPS-Speicherschlüssel bleiben lesbar und beschreibbar wie zuvor; AB-Code darf sie nicht als Fallback öffnen.
- Alte Autobattler-Content-Versionen werden nur über explizite, testbare Migrationen weitergeführt. Fehlende/ungültige Versionen werden mit verständlicher Fehlerdiagnose abgewiesen; keine stillen Defaults, die einen Build umschreiben.
- Encounter-Resultate und Rewards werden später über stabile IDs und idempotente Commit-Transaktionen gespeichert. Der Simulator bekommt einen validierten Snapshot, nicht ein veränderbares UI-Objekt.
- AB-R1A beginnt als isolierte Headless-Domäne und berührt den FPS-Einstieg nicht. Integration in die Spielauswahl kommt erst nach der Sandbox und mit eigenem Review-Gate.
- Rollback während Entwicklung: AB-Feature-Branch verwerfen oder PR zurücksetzen. Da R0 und R1A keine FPS-Schlüssel oder Dateien ändern, bleiben FPS-Code und FPS-Saves unverändert. Ein Archiv-Tag oder eine destruktive Verschiebung wird nicht angelegt.

## Risiken und offene Punkte

| Thema | Risiko oder offene Entscheidung | Nächster Entscheidungspunkt |
| --- | --- | --- |
| Spielmodus-Übergang | FPS- und Autobattler-Systeme könnten versehentlich dieselben Klassen, Items oder Saves verwenden. | Vor AB-R4 Integrations- und Routing-ADR prüfen; bis dahin getrennte IDs und Zustände. |
| Inventarkoordinaten | GDD definiert Vierteldrehungen, aber noch keine Achsenrichtung oder serialisierte Rotationsrepräsentation. | AB-R1A legt x nach rechts, y nach unten, Rotation als 0/1/2/3 Vierteldrehungen fest. |
| Ruleset-/Content-Version | Schema-, Content- und Regeländerungen könnten vermischt werden. | Drei getrennte Versionsfelder; immutable Content-Version je Run. |
| Itemdaten | Alte Affix-/Slotregeln passen nicht in das neue Affinity-/Trigger-Modell. | Neue Daten-Registry neben dem FPS-Katalog, keine Konvertierung nach Namen. |
| Kampfdeterminismus | Zufallsquelle, zeitgleiche Aktionen, Event-Provenienz und Fehlerbudget müssen formal sein. | Vollständigen Batch-/Tie-Break-/RNG-Vertrag in AB-R1B dokumentieren und mit Reproduzierbarkeit testen. |
| Labyrinth | GDD schlägt kürzere, dichte Layouts vor; aktueller FPS-Weg ist 23×23 und auf Guardian-Kämpfe ausgelegt. | Layout-Experimente erst in AB-R4 mit Seeds, Weglängen, Erreichbarkeit und Browser-Akzeptanz. |
| Klassenidentität | Die drei MVP-Autobattlerklassen weichen vom aktuellen FPS-Katalog ab. | Neue IDs/Passives auf Grundlage der GDD festlegen; bestehende Spielstände bleiben FPS-seitig. |
| Art | Vorhandene Pixelgrafik muss für Lesbarkeit, Maßstab, Transparenz und neue Icons geprüft werden. | Separater statischer PNG-Artpass: zuerst Umgebung, bekannte Gegner und Heldenklassen. Animierte Elemente wie Fackeln bleiben dabei wie vorhanden. Kein Asset wird in AB-R0 erzeugt. |
| Qualität | R0 ändert nur Dokumentation; ein visuelles Akzeptanzurteil lässt sich daraus nicht ableiten. | Für jede spätere UI-/Renderer-Welle Browseraufnahmen auf den geforderten Auflösungen und Touch-Geräten vorsehen. |

## Verifikation in AB-R0

Für AB-R0 gelten die GDD-Gates Typecheck, Unit-Tests, Production-Build und whitespace/diff check. Das lokale node_modules-Verzeichnis wurde vor den Gates an die Paketmanifest-Versionen auf main angepasst; die Installationsänderung ist nicht versioniert. Node 24.22.3 und npm 11.19.1 waren aktiv; npm ls --depth=0 meldete anschließend keine Paketprobleme.

| Prüfung | Ergebnis |
| --- | --- |
| Repository-Basis, Branch und Save-/Modulpfade | Bestätigt; Basis-SHA ist oben dokumentiert. |
| git diff --check | Bestanden; keine whitespace- oder Patchfehler. |
| npm run typecheck | Bestanden. |
| npm test | Bestanden: 38 Testdateien, 350 Tests. |
| npm run build | Bestanden mit Vite 5.4.21. Vite meldet wie erwartet Chunks über 500 kB: Three.js 543.56 kB und App 707.80 kB. |
| Browser-/visuelle QA | Nicht ausgeführt und für AB-R0 nicht erforderlich; keine UI-, Renderer- oder Laufzeitänderung. |

## Folgeauftrag

Der nächste Implementierungsschritt ist AB-R1A — Polyomino Inventory Engine. Der umsetzbare Vertrag ist in [AB-R1A-Spezifikation](AB_R1A_POLYOMINO_INVENTORY_ENGINE.md) festgehalten. Danach folgen separat reviewbare Wellen gemäß [AB-Roadmap](AB_ROADMAP.md). AB-R0 enthält keine vorzeitige Implementierung dieser Wellen.
