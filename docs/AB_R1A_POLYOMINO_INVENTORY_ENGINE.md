# AB-R1A — Polyomino Inventory Engine

**Status:** Spezifikation für den nächsten Implementierungsschritt; noch nicht implementiert
**Grundlage:** GDD v0.1, Abschnitt 5, 6 und 13
**Voraussetzung:** AB-R0 geprüft und genehmigt

## Ziel

Ein browser- und framework-freier TypeScript-Domainkern, der beliebige verbundene Polyomino-Footprints sicher auf einer expliziten Menge freigeschalteter Bag-Zellen platziert. Der Kern entscheidet über Preview, Commit, Move, Rotate, Remove und atomaren Swap und serialisiert kanonischen Zustand. React, Pointer-Events, Shops, Kampf und Run-Integration folgen nicht in AB-R1A.

Das Modul wird neben dem FPS-Inventar unter autobattler/inventory/ aufgebaut. services/inventoryGrid.ts und der aktive 10×5-Spielstand bleiben unverändert.

## Koordinaten- und Shape-Vertrag

- Board-Koordinaten sind ganzzahlig; x wächst nach rechts, y nach unten. Die freigeschalteten Zellen werden als eindeutige explizite Menge gespeichert. Damit kann das Brett später unregelmäßig erweitert werden.
- Ein Footprint ist eine nichtleere, eindeutige Liste ganzzahliger Offset-Zellen. Vor Validierung wird er auf minX = 0 und minY = 0 normalisiert und kanonisch sortiert.
- Jede Form muss orthogonal zusammenhängend sein; diagonale Berührung verbindet keine Zellen. Keine Duplikate, Lücken werden nicht aufgefüllt. 1×1, Linien, Rechtecke, L/T/Z/U/Kreuz und konkave Shapes sind Fixtures, keine Spezialfälle im Algorithmus.
- Rotation wird ausschließlich in 90°-Schritten gespeichert: 0, 1, 2 oder 3 Vierteldrehungen. Spiegelung ist im MVP nicht erlaubt.
- Eine Rechtsdrehung in Board-Koordinaten transformiert jede Zelle (x, y) nach (-y, x), danach werden minX/minY des rotierten Footprints auf null normalisiert. Relative Synergie-Marker erhalten dieselbe Rotation und dieselbe Normalisierungsverschiebung wie ihr Footprint.
- Eine Platzierung speichert Item-Instanz-ID, Ankerzelle und Rotationswert. Alle belegten Zellen müssen im freigeschalteten Board liegen und frei sein. Die konkaven Aussparungen bleiben frei.
- Es gibt keinen impliziten Platzbedarf aus einem umschließenden Rechteck. Konflikte werden anhand der tatsächlichen Zellmenge geprüft.

## Daten- und Zustandsvertrag

Definitionen sind lokale, versionierte Content-Daten. AB-R1A legt nur Felder fest, die für Registrierung, Anzeige und Geometrie gebraucht werden; Kampf-Effekte, Stats, Affinitätsregeln, Preise und Recipes werden in späteren Waves ergänzt.

    InventoryItemDefinition
      id: stabile technische Definition-ID
      name: englischer Anzeigename oder Textschlüssel gemäß Content-Entscheidung
      kind: eines der GDD-Grund-Kinds
      rarity: common | uncommon | rare | epic | mythic
      affinities: eindeutige IDs aus der versionierten Registry
      footprint: kanonische Offset-Zellen
      synergyMarkers: optionale relative Offset-Zellen
      iconAssetId: optionaler Schlüssel einer lokalen Asset-Registry

    ItemInstance
      instanceId: stabile, run-eindeutige ID
      definitionId: vorhandene Definition
      tier: positive Ganzzahl, zunächst GDD Default I–V
      position: separat im Placement-Record oder staging
      enchantments: in R1A leer/optional, nur als spätere Erweiterung reserviert

    InventoryState
      schemaVersion: 1
      unlockedCells: eindeutige kanonische Board-Zellen
      placements: eindeutige Placement-Records
      instances: eindeutige Instanzen, referenziert durch placements oder staging
      stagingIds: geordnete Liste, maximal vier Instanzen

Die vorgesehene Startfläche 6×5 und die Staging-Grenze von vier sind versionierte Defaults aus dem GDD. Die Engine unterstützt unregelmäßige, verbundene Board-Zellen und darf diese Werte nicht in Geometriecode fest verdrahten. Staging-Items sind nicht platziert und zählen in AB-R1A ausschließlich als aufbewahrte Instanzen; sie erhalten keine Kampfwerte, Marker oder Synergien.

## Pure API und Transaktionen

Die Implementierung soll mindestens folgende reine Funktionen bieten:

| Funktion | Vertrag |
| --- | --- |
| normalizeFootprint | Normalisiert und kanonisiert Footprint-Zellen oder gibt einen konkreten Shape-Fehler zurück. |
| validateFootprint | Prüft Ganzzahligkeit, Eindeutigkeit, Nichtleere und orthogonale Zusammenhangskomponenten. |
| rotateFootprint | Liefert 0–3 rechtsdrehte, normalisierte Formen; vier Drehungen ergeben exakt die kanonische Eingabe. |
| transformMarkers | Wendet dieselbe Drehung und Verschiebung wie die Footprint-Normalisierung an, auch wenn Marker außerhalb der Item-Form liegen. |
| occupiedCells | Liefert die tatsächlichen Zellkoordinaten einer Instanz nach Placement/Rotation. |
| previewCommand | Berechnet Validierung und Vorschau-Ergebnis mit derselben Regelquelle wie Commit, verändert Zustand nicht. |
| applyCommand | Validiert eine komplette Operation atomar; Fehler liefern denselben unveränderten Ausgangszustand zurück. |
| validateInventoryState | Prüft Registry-Referenzen, IDs, Zellen, Platzierungen und Staging-Kapazität. |
| serializeInventory / parseInventory | Erstellt und liest deterministische JSON-Repräsentation mit Schema-Version und ausführlichen Validierungsfehlern. |

Kommandos für AB-R1A: Place, Move, Rotate, Remove, Swap, Board-to-Staging und Staging-to-Board. Swap bewertet beide Zielplatzierungen als eine Transaktion; schlägt eine Seite fehl, wird keine Seite verschoben. Rotation und Vorschau dürfen Zustand oder Instanz-ID nicht ändern. Ein ungültiges Kommando kann nur mit verständlichem Fehlercode und optionaler Diagnose abgelehnt werden; es gibt keine partielle Commit-Variante.

Doppelte Instanz-IDs, verwaiste Einträge, unbekannte Definitionen, Footprints außerhalb der Board-Menge, Overlap, ungültige Rotation, nicht verbundene Shapes und volle Staging-Area sind Fehler. Keine Validierung darf ein schlechtes Save still reparieren oder Items klonen.

## Tests und Abnahme

AB-R1A muss durch reine Unit- und Property-orientierte Tests zeigen:

- Nach vier Rechtsdrehungen sind Footprint und Marker bitgleich zum kanonischen Ausgang.
- Alle Beispiel- und konkaven Shapes behalten ihre genaue Zellmenge; ungültige Diagonalformen werden abgewiesen.
- Bounds, gesperrte/fehlende Bag-Zellen, Überschneidungen und Ankerpositionen werden geprüft.
- Marker drehen mit identischer Transformation; Marker außerhalb des Bretts bleiben gültige Definitionsoffsets, aber werden nicht als Boardzellen ausgegeben.
- Preview und Commit liefern für denselben Zustand/Befehl dieselbe Validitätsentscheidung und dieselben resultierenden Placement-Daten.
- Move, Rotate, Swap und Staging-Transfers sind atomar; fehlgeschlagene Befehle lassen den ganzen Zustand unverändert.
- Derselbe Zielgegenstand wird nicht mehrfach gezählt, wenn mehrere Kanten oder Marker ihn treffen; falls die reine Geometry-API Treffer liefert, gibt sie Ziel-IDs dedupliziert zurück.
- IDs bleiben beim Verschieben, Drehen, Tauschen, Serialisieren und Laden stabil und eindeutig.
- Serialisierung ist kanonisch unabhängig von Eingabe-/Drop-Reihenfolge; ungültige oder unbekannte Schema-Versionen schlagen sichtbar fehl.
- Keine Funktion liest Wall Clock, DOM, React, Three.js, Netzwerk oder ungesäten Zufall.

Erforderliche Wave-Gates: TypeScript-Typecheck, Unit-Tests, Production-Build, whitespace/diff check. R1A benötigt keine Browser-QA, solange es keine UI oder Renderer-Datei ändert. Eine spätere UI-Wave muss die GDD-Desktop- und Mobile-Auflösungen, Drag/Rotate und reale Browseraufnahmen abdecken.

## Ausdrücklich außerhalb von AB-R1A

Kein Autobattle-Simulator, Ruleset-Balance, Klassenpassive, Effekt-Trigger, Synergieauflösung, Shop, Drachmas, Loot-Transaktion, Fusion, Recipe, Run-Save, neue React-Seite, Spielauswahlroute oder FPS-Save-Migration. Keine neue Abhängigkeit. Das nächste Release nach R1A wird separat als AB-R1B geplant.
