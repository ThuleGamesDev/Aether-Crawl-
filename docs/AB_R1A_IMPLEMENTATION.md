# AB-R1A — Polyomino Inventory Engine

Basis ist `origin/main` auf `236303d` mit den Merge-Commits für PR #35 und #36. Die Toolchain stammt aus dem Lockfile auf diesem Stand. Die Angaben zu Vite 5 und fehlendem CI in AB-R0 beschreiben den früheren Auditstand.

## Datenmodell und Modulgrenzen

`autobattler/inventory/index.ts` exportiert die öffentliche API. `model.ts` definiert die Verträge und Defaults. Die Registry validiert Definitionen und hält eine unabhängige, unveränderliche Kopie der Inhalte. Die Geometrie arbeitet ausschließlich mit Zellmengen. Die Zustandsvalidierung baut daraus einen vorübergehenden Belegungsindex für Transaktionen und Abfragen. Die JSON-Funktionen verwenden dieselbe Zustandsvalidierung.

Definitionen enthalten stabile IDs, englische Namen, die GDD-Kinds, Rarities und Affinitäten, Footprints und optional Marker und Icon-IDs. In Anlehnung an die gemergte Spezifikation heißt das Feld `footprint` und verwendet `{x,y}` statt der Tupel aus dem Illustrationsbeispiel im GDD. Der Icon-Schlüssel wird als ID geprüft. Die spätere Asset-Anbindung löst ihn auf. Instanzen referenzieren eine Definition und tragen eine ID, einen Tier und optional ein leeres Enchantment-Array. Position und Drehung stehen im Placement. Jede Instanz gehört genau einem Placement oder dem geordneten Staging. Die Validierung prüft für den aktuellen Zustand eindeutige IDs. Die Vergabe run-weit eindeutiger IDs, auch nach Remove, liegt beim späteren Aufrufer.

Das Startbrett hat 6×5 Zellen. Die Defaults für Staging und Tier sind vier Plätze und I–V. Alternative Kapazitäten und Tiergrenzen können Aufrufer als Regeln übergeben. Dasselbe Regel- und Definitionsset muss beim Lesen und Schreiben verwendet werden. Die JSON-Daten speichern nur Inventar-Schema 1. Content- und Ruleset-Versionen gehören später in den Run-Envelope.

## Koordinaten und Abfragen

X wächst nach rechts und Y nach unten. Brett und Footprints bestehen aus expliziten, eindeutigen, orthogonal zusammenhängenden Zellen. Zellen werden nach Y und dann X sortiert. Vierteldrehungen 0–3 drehen clockwise nach `(-y,x)`. Anschließend verschieben die Minimalwerte des gedrehten Footprints Form und Marker gemeinsam. Der Anker bezeichnet den Ursprung der normalisierten Offsets und ist bei Formen ohne Zelle in `(0,0)` selbst nicht Teil der Belegung. Nur tatsächlich belegte Zellen müssen freigeschaltet sein. Koordinaten und berechnete Ergebnisse müssen sichere Ganzzahlen sein.

`occupiedCells` liefert die absolute Zellmenge einer Form. Die Zustandsvalidierung prüft sie gegen das Brett und andere Placements. `adjacentItemIds` und `markedItemIds` liefern eindeutige Instanz-IDs in aufsteigender, sprachunabhängiger String-Reihenfolge. Mehrere Kontakte zählen als ein Treffer. Selbsttreffer und Staging zählen nicht. `markerBoardCells` liefert die freigeschalteten Markerzellen für eine geometrische Vorschau. Offsets außerhalb des Bretts bleiben in der Definition erhalten.

## Commands und JSON

| Command | Eingabe und Wirkung |
| --- | --- |
| Place | Neue Instanz mit Anker und Drehung; fügt sie direkt auf dem Brett hinzu. |
| Move | Platzierte ID und neuer Anker; behält die Drehung. |
| Rotate | Platzierte ID und absolute Drehung; behält den Anker. |
| Remove | Entfernt die angegebene Instanz vollständig aus Brett oder Staging. |
| Swap | Zwei platzierte IDs tauschen ihre Anker. Jedes Item behält seine eigene Drehung. Beide Ziele werden gemeinsam geprüft. |
| Board-to-Staging | Platzierte ID; hängt sie ans Ende des Stagings an. |
| Staging-to-Board | Gestagte ID mit explizitem Anker und Drehung; entfernt nur ihren Staging-Eintrag. |

Preview und Commit sind dieselbe reine Funktion. Bei Erfolg liefert sie den vollständigen Folgezustand. Bei Fehler enthält das Ergebnis dieselbe Referenz auf den ursprünglichen Zustand. Ein Aufrufer übernimmt `result.state` nur nach erfolgreichem Commit.

```ts
const catalog = InventoryRegistry.create([{
  id: 'dot', name: 'Bronze Token', kind: 'charm', rarity: 'common',
  affinities: ['earth'], footprint: [{ x: 0, y: 0 }],
}]);
if (!catalog.ok) throw new Error(catalog.diagnostic);

const state = createInventoryState();
const result = applyCommand(state, {
  type: 'Place',
  instance: { instanceId: 'item-1', definitionId: 'dot', tier: 1 },
  anchor: { x: 0, y: 0 },
  rotation: 0,
}, catalog.value);
if (result.ok) {
  const json = serializeInventory(result.state, catalog.value);
  if (json.ok) parseInventory(json.value, catalog.value);
}
```

JSON verwendet eine feste Feldreihenfolge, sortierte Brettzellen und nach ID sortierte Instanzen und Placements. Die Staging-Reihenfolge und die Präsenz des optionalen Enchantment-Felds werden erhalten. Ungültige Referenzen, unbekannte Felder und Duplikate in den Collections werden abgelehnt. Diagnose-Texte sind englisch, Aufrufer verzweigen anhand des stabilen `code`.

| Fehlerbereich | Codes |
| --- | --- |
| Geometrie | `INVALID_COORDINATE`, `COORDINATE_OVERFLOW`, `EMPTY_FOOTPRINT`, `DUPLICATE_CELL`, `DISCONNECTED_CELLS`, `INVALID_ROTATION` |
| Content und Regeln | `INVALID_DEFINITION`, `DUPLICATE_DEFINITION`, `INVALID_AFFINITY`, `INVALID_RULES`, `UNKNOWN_DEFINITION` |
| Zustand und JSON | `INVALID_JSON`, `INVALID_STATE`, `UNSUPPORTED_VERSION`, `INVALID_BOARD`, `INVALID_INSTANCE`, `DUPLICATE_INSTANCE`, `UNKNOWN_INSTANCE`, `DUPLICATE_LOCATION`, `ORPHAN_INSTANCE`, `INVALID_PLACEMENT` |
| Platzierung und Befehle | `LOCKED_CELL`, `OVERLAP`, `STAGING_FULL`, `INVALID_COMMAND`, `WRONG_LOCATION` |

## Abnahme und Übergabe

| Bereich | Abdeckung |
| --- | --- |
| Geometrie | Acht Shape-Familien, vier Drehungen, negative Marker, konkave Aussparungen, fehlende Zellen und Integer-Grenzen |
| Transaktionen | Preview/Commit-Parität, eingefrorene Eingaben, erfolgreicher Swap und Rollback bei Rand- oder gegenseitiger Kollision, Staging-Kapazität und Bestandserhalt |
| Zustandsgrenzen | Kanonisches JSON, Roundtrip, Staging-Reihenfolge sowie defekte Versionen, Referenzen, Shapes und Placements |
| Abfragen und Sequenzen | Deduplizierung, Ausschluss von Self und Staging, 180 deterministische Commands mit Bestands- und Belegungsinvarianten |

Jede Operation validiert den Zustand und baut den Belegungsindex neu. Die Kosten wachsen mit der Zahl der Zellen und Einträge. Performance für größere Editoren ist noch nicht gemessen. Bag-Erweiterungen gehören zu AB-R3. AB-R1B kann validierte Placements mit ihren Instanzen und Definitionen an den Build Resolver übergeben. Dieser erzeugt später den Kampf-Snapshot. Die Trefferabfragen liefern Geometrie für spätere Synergiebedingungen. Der Effektresolver bleibt eine eigene Wave.

Verifiziert mit Node 24.22.3 und npm 11.19.1 nach `npm ci` aus dem unveränderten Lockfile.

| Gate | Ergebnis |
| --- | --- |
| `npm run typecheck` | Bestanden |
| `npm test` | 40 Testdateien, 372 Tests bestanden |
| `npm run build` | Bestanden. Vite meldet Chunks über 500 kB im vorhandenen App-Bundle. |
| `git diff --check` | Bestanden |
| Browser-QA | Lokal gemäß Wave-Vertrag nicht erforderlich. Der bestehende CI-Workflow enthält weiterhin seinen Browser-Smoke-Job. |
