# AB-PLAY05A1 · Gegnerbeute

## Umfang und Herkunft

Der normale Einstieg bleibt **Main menu → Play Autobattler Demo**. Ein Sieg öffnet ein kompaktes Beutetray unter dem First-Person-Bild. PNGs sind schon dort sichtbar; die Texturen des Gangs bleiben frei. Die vorhandenen R1A-Boards, die R2B-Gegnerbuilds, das Item-Artwork und der Floor-Run werden weiterverwendet.

Die Wahl stammt aus einer expliziten `lootableInstanceIds`-Allowlist auf dem besiegten Gegnerboard. Ein angebotener Gegenstand übernimmt unverändert Definition, Tier, Footprint und Itemdaten; nur die neue hero-eigene Instanz-ID ändert sich. Ein Gegner darf Items aktiv tragen oder in seiner R1A-Staging-Reserve mitführen. Reserven sind im Kampf inaktiv und werden als solche angezeigt. Das hält die bisherigen Encounter-Snapshots und AB-PLAY04-Abstimmung stabil.

| Gegner | Lootbare Ausrüstung des Gegners | Separat behandelt |
| --- | --- | --- |
| Labyrinth Raider | Bronze Kopis I (aktiv), Bronze Xiphos III (Reserve) | 8 Drachmas garantiert, Nordcache einmalig |
| Bronze Gateward | Bronze Xiphos I und Bronze Kopis I (aktiv), Venom Fang III (Reserve) | 20 Drachmas garantiert, Südcache einmalig |
| Tomb Plunderer | Bronze Xiphos I und Bronze Kopis I (aktiv), Ambrosia Flask II (Reserve) | 6 Drachmas garantiert |
| Bronze Gatekeeper | Bronze Kopis I und Bronze Aspis I (aktiv) | Bronze Seal ist ein Fortschrittsflag, kein Item |

Die früheren festen Xiphos-, Venom-Fang- und Flakon-Boni sind damit keine losgelösten Script-Drops mehr: dieselben Iteminstanzen liegen sichtbar auf dem jeweiligen Gegnerboard in dessen inaktiver Reserve. Für diese drei Einträge bleiben die schon im Demo-Run verwendeten Helden-IDs (`north-xiphos`, `south-fang`, `vault-flask`) erhalten; jede unterscheidet sich von ihrer Gegner-Quell-ID. R2B nutzt Instanz-IDs als stabile Sortier- und Seed-Schlüssel, deshalb erhält dies die bereits abgestimmten Kämpfe. Garantierte Drachmas werden beim tatsächlichen Sieg separat einmalig gebucht. Caches und der Bronze Seal werden nicht in der Itemauswahl vorgetäuscht.

## Platzierung und Run-Zustand

- Höchstens ein Item pro Gegner: `claimedLoot` wird bei gültiger R1A-Platzierung oder beim ausdrücklichen Überspringen gesetzt. Erneutes Öffnen oder erneuter Kampf gegen einen bereits besiegten Gegner vergibt nichts.
- Voller Rucksack, ungültige/überlappende Fläche und Abbruch zur Auswahl verändern weder Rucksack noch Loot-Anspruch. Im Platziermodus gibt es eine Vorschau, die mit `applyCommand(Place)` und kanonischer R1A-Geometrie berechnet wird. Falsche Zellen bleiben rot markiert; gültige Zellen grün.
- Das Tray erlaubt Umräumen und verschiebt Items bei Bedarf über die vorhandenen R1A-`Board-to-Staging`-/`Staging-to-Board`-Transaktionen in die inaktive Reserve. Ein so geparktes Item aktiviert im Kampf nicht.
- Sieger-HP werden auf den Etagenwert aufgefüllt. Draw/Timeout/Simulatorfehler stellen die Vor-Kampf-HP wieder her und verbuchen weder Loot noch Währung, Thread oder Sieg.
- Run-Fortschritt bleibt wie in AB-PLAY04 flüchtig im Speicher. **Main menu** verlässt den Run; es gibt in dieser Etappe kein Save/Resume.

## Bedienung

Maus, Touch und Tastatur können das Tray bedienen. Itemart ist vor Auswahl sichtbar; Name und Form sind direkt lesbar, Werte erscheinen über Hover/Fokus und im ausgewählten Touch-Detail. Im Raster zeigt ein transparenter, nicht-interaktiver Artwork-Preview zusammenhängende belegte R1A-Zellen. `Focus pack`, `Back` und `Skip item` geben explizite Tastatur-/Touch-Wege. Ein vollständiger Drag-and-drop-Pfad wird nicht vorgezogen; Drag für Loot, Inventar und Charon bleibt eine getrennte QoL-Etappe.

## Verifikation

Automatisierte Browseraufnahmen liegen unter [`docs/evidence/AB_PLAY05A1/browser`](evidence/AB_PLAY05A1/browser). Der Produktions-Smoke startet über die normale Menüaktion und prüft echte Enemy-Instanzen, ungültige Platzierung, Zurück/Neuwahl, gültige Formplatzierung, Parken/Wiederherstellen eines Startitems, mobile Touchwahl, #52 Draw/Retry, Thread-Rückkehr, Wächterbeute, FPS-Save-Isolation, Palace-Wandkanten und Root/Subpath-Assets. Der #52-Vault-Pfad richtet den Tier-III-Xiphos am Anker (2,0) auf Rotation 270°, wie der deterministische Simulatorfixture; die gewöhnliche Demo behält die Nullrotation.

- `npm run typecheck` und die TypeScript-Stufe von `npm run build`: bestanden.
- `npm test -- --reporter=dot`: 61 Dateien, 518 Tests bestanden.
- `npm run build` mit Root-Basis: bestanden. Vite meldet wie im bisherigen Projekt größere Chunks über 500 kB; das Feature fügt keine Abhängigkeit hinzu.
- `npx vite build --base=/maze-demo/`: bestanden.
- Produktionsbrowser-Smoke aus dem normalen Hauptmenü: Root und `/maze-demo/` bestanden. Beide prüfen den frischen Südweg ohne vorherigen Nordkampf, beide Loot-Routen, Charon/Cache, den Wächter, fünf Niederlagen/Neustart, Thread-Rückkehr, den #52 Vault-/Gatekeeper-Draw mit zwei Retry-Seeds und FPS-Save-Isolation. Ergebnis jeweils `errors: []`, `badResponses: []`.
- Canvas im Browser: `560×360`, 1.638 gesampelte Farben und 28.800 nicht-schwarze Samples. Minoan Wall A/B, Boden und Decke werden gezeichnet; 4 Wandpaarungen A→A/A→B/B→A/B→B haben zusammen 8 horizontale/vertikale Kantenvergleiche mit Differenz 0.
- PNGs werden wirklich gerendert: Kopis `128×256` dekodiert unter `/assets/...` und `/maze-demo/assets/...`. Im Subpath-Build beginnt die tatsächliche URL mit `/maze-demo/`.
- Mobil bei 390 px: kein horizontaler Überlauf, Inventarzelle 56,7 px und Bewegungsbutton 48 px. Touch nimmt das Item aus dem externen Tray auf und setzt alle drei Xiphos-Zellen.
- Die alte FPS-Speicherisolation wurde mit zwei vorhandenen Local-Storage-Schlüsseln geprüft. Das Demo-Run-Schreiben verändert sie nicht.

Reviewbilder: [Loot-Tray im Root-Build](evidence/AB_PLAY05A1/browser/root/23-north-loot-tray-before-pack-click.png), [ungültige Zelle bleibt verlustfrei](evidence/AB_PLAY05A1/browser/root/24-invalid-placement-retains-loot.png), [gültige Polyomino-Vorschau](evidence/AB_PLAY05A1/browser/root/25-valid-placement-preview.png), [Mobiles Loot-Tray](evidence/AB_PLAY05A1/browser/root/26-mobile-loot-tray.png), [Touch-Platzierung](evidence/AB_PLAY05A1/browser/root/27-mobile-loot-placed.png), [Subpath-Tray](evidence/AB_PLAY05A1/browser/subpath/23-north-loot-tray-before-pack-click.png), [Subpath-Platzierung](evidence/AB_PLAY05A1/browser/subpath/25-valid-placement-preview.png).

Nicht enthalten/verifiziert: Drag-and-drop ist bewusst ausgelassen; Auswahl, Platzierung und Rotation funktionieren klick-, tastatur- und touchbasiert. Ein Live-Sites-Deployment gehört nicht zu dieser Etappe und wurde nicht ausgeführt.
