# ioBroker Grohe Smarthome Adapter

Dieser Adapter verbindet ioBroker mit der **Grohe Smarthome / Ondus**-Cloud und stellt Grohe-Geräte als States und Steuerungen in ioBroker bereit.

Unterstützte Geräte:

| Gerät | Typ |
|---|---|
| **Grohe Sense** | `101` |
| **Grohe Sense Guard** | `103` |
| **Grohe Blue Home** | `104` |
| **Grohe Blue Professional** | `105` |

Der Adapter meldet sich über den OIDC/Keycloak-Login von Grohe an, speichert ein **Refresh-Token verschlüsselt** in einem State und fragt die Grohe-Cloud-API in einem konfigurierbaren Intervall ab.

Idee und Konzept stammen aus der Home-Assistant-Integration **ha-grohe_smarthome**. Besonderer Dank gilt **Flo-Schilli**.

---

## Konfiguration

Die Adapterkonfiguration ist in zwei Tabs aufgeteilt.

### Tab „Einstellungen"

| Einstellung | Beschreibung |
|---|---|
| **E-Mail** | E-Mail-Adresse des Grohe- / Ondus-Kontos |
| **Passwort** | Passwort des Grohe- / Ondus-Kontos |
| **Abfrageintervall (Sekunden)** | Polling-Intervall – Minimum **60 s**, Standard **300 s** |
| **Raw-States** | Gibt die vollständige API-Antwortstruktur ins Log aus (Diagnose). Polling stoppt nach 3 Zyklen. Option deaktivieren und Adapter neu starten für Normalbetrieb. |

> Der Adapter speichert das Refresh-Token im State `auth.refreshToken` (verschlüsselt), **nicht** in der Konfiguration. Das Schreiben der Konfiguration würde einen Neustart auslösen und den Token-Ablauf unterbrechen.

### Tab „Benachrichtigungen"

Aktiviere Push-Benachrichtigungen, um über Geräteereignisse informiert zu werden. Meldungen werden in der in ioBroker eingestellten Systemsprache verschickt.

#### Benachrichtigungskategorien

| # | Kategorie | Beispiele |
|---|---|---|
| 1 | **Kritische Meldungen** | Überschwemmung erkannt, Sensorfehler, Systemfehler |
| 2 | **Warnungen** | Batterie schwach, Temperatur / Luftfeuchtigkeit außerhalb des Bereichs, WLAN-Verlust, Gerät online / offline, Blue Filter / CO₂ niedrig |
| 3 | **Ventil- & Steuerungsereignisse** | Ventil geöffnet / geschlossen, Zapfvorgang |
| 4 | **Verbindungsfehler** | HTTP-Polling-Fehler (z. B. HTTP 403), werden bei jedem Fehler gesendet |

#### ioBroker-Benachrichtigungen

Mit **In den ioBroker-Benachrichtigungen anzeigen** (standardmäßig an) erscheinen alle vier Kategorien auch im ioBroker-Benachrichtigungssystem (Glocke im Admin), jeweils mit ihrem Schweregrad: kritische Meldungen, Warnungen (auch Geräte offline / online und Verbindungsfehler zur Grohe-Cloud) und Informationen (Ventil- und Steuerungsereignisse). Der Adapter [notification-manager](https://github.com/foxriver76/ioBroker.notification-manager) kann sie an einen Messenger weiterleiten. Das funktioniert ohne die Anbieter unten; die Kategorien oben legen fest, welche Ereignisse angezeigt werden.

| ioBroker-Kategorie | Schweregrad | Ausgelöst bei |
|---|---|---|
| Alarm | alert | Grohe-Alarm (Kategorie 30) |
| Warnung | notify | Grohe-Warnung (Kategorie 20) |
| Gerät offline/online | notify | Ein Gerät geht offline oder ist wieder online |
| Verbindung zur Grohe-Cloud | notify | Erste fehlgeschlagene Abfrage einer Serie und wenn die Abfrage wieder funktioniert |
| Ventil- & Steuerungsereignis | info | Ventil über den Adapter geöffnet / geschlossen oder Wasser gezapft (Kategorie 3, standardmäßig aus) |

#### Benachrichtigungs-Icons

| Icon | Bedeutung |
|---|---|
| 🚨 | Kritischer Alarm (Grohe-Kategorie 30) |
| ⚠️ | Warnung (Grohe-Kategorie 20), Gerät offline, Polling-Fehler |
| ✅ | Gerät online, Polling wiederhergestellt |
| 🔓 | Ventil geöffnet |
| 🔒 | Ventil geschlossen |
| 💧 | Wasser gezapft |
| ℹ️ | Letzte Benachrichtigung geändert |

#### Unterstützte Anbieter

| Anbieter | Hinweise |
|---|---|
| **Telegram** | Instanz; optional Benutzer oder Chat-ID |
| **Pushover** | Instanz; optional Titel, Gerät |
| **WhatsApp** (`whatsapp-cmb`) | Instanz; optional Telefonnummer |
| **E-Mail** | Instanz; optional Empfänger, Betreff |
| **Signal** (`signal-cmb`) | Instanz; optional Telefonnummer |
| **Matrix** (`matrix-org`) | Instanz |
| **Synology Chat** | Instanz; Kanalname (erforderlich) |

---

## Device Manager

Der Adapter ist in den ioBroker **Device Manager** integriert: eine kleine Karte je Grohe-Gerät, wie beim Shelly-Adapter.

### Gerätekarte

Die Karte zeigt Live-Status-Indikatoren und die wichtigsten Messwerte in kleiner Schrift. Darunter hat jede Funktion des Geräts ein eigenes Icon (siehe [Funktionen](#funktionen)).

| Gerät | Status-Indikatoren | Karten-Werte | Funktions-Icons |
|---|---|---|---|
| **Grohe Sense** | Online, WLAN-Qualität, Batterie | Temperatur, Luftfeuchtigkeit (als Text ohne Balken, Stand beim Laden der Karten) | – |
| **Grohe Sense Guard** | Online, WLAN-Qualität, Ventil-Warnung | Wassertemperatur, Durchfluss, Druck, Tagesverbrauch | Ventil, Leitungscheck, Snooze, Entnahmelimit, Bewässerungsmodus |
| **Grohe Blue** | Online, WLAN-Qualität | CO₂ verbleibend, Filter verbleibend (als Text ohne Balken, Stand beim Laden der Karten), Letzte Messung | Zapfen, CO₂ zurücksetzen, Filter zurücksetzen |

### Detailansicht

Klick auf die Karte öffnet die Detailansicht: eine kompakte Liste wie beim Shelly-Adapter – jeder Punkt fett mit seinem Wert beim Öffnen (✓ / ✗ für ja / nein, Punkte ohne Wert entfallen; die Geräte-ID lässt sich kopieren), Unterpunkte (Zeit der Meldung, CO₂ und Filter in Litern) klein und gedimmt unter ihrem Punkt. Sie zeigt

- Geräte-ID, Typ, Online-Status, Update verfügbar, WLAN-Qualität
- Letzte Benachrichtigung und Zeitstempel
- Gerätespezifische Messwerte (siehe Abschnitte je Gerätetyp)

### Funktionen

Jedes Icon öffnet einen kleinen Dialog für seine Funktion, mit einem farbigen Balken über jedem Teil, oder fragt nach einer Bestätigung. Die Funktionen schreiben dieselben `controls.*`-States wie Skripte. Solange das Gerät offline ist, zeigen sie nur einen Hinweis.

**Grohe Sense Guard:**

| Icon | Dialog |
|---|---|
| **Ventil** | Bestätigung: schließt das offene bzw. öffnet das geschlossene Ventil. Bei geschlossenem Ventil ist das Symbol ein oranges Sperrzeichen; nach dem Befehl werden die Karten neu geladen |
| **Leitungscheck** | Bestätigung, dann Start des Leitungschecks – nur bei geschlossenem Ventil *(siehe Hinweis)* |
| **Snooze** | Dauer (1–240 min) und **Start**; bei aktivem Snooze: **Stop** |
| **Entnahmelimit** | Menge (0–2000 l) und **Speichern** |
| **Bewässerungsmodus** | Start und Stop (Stunde + Minute), Tage (Mo–So, vier je Zeile) und **Speichern** – alle Werte in einem API-Aufruf |

> **Hinweis zur Druckmessung:** Der Leitungscheck (Pipe Check) wird vom Gerät **automatisch** durchgeführt – typischerweise nachts, wenn kein Wasserfluss erkannt wird. Der Start sendet den Befehl `measure_now`, den das Gerät nur ausführt, wenn das **Ventil geschlossen** ist und kein Wasser fließt. Die Ergebnisse sind immer in den `pressureMeasurement.*`-States zu sehen, unabhängig davon, ob der Test manuell oder automatisch ausgelöst wurde. Die Grohe App bietet ebenfalls keine manuelle Auslösung.

> **Hinweis zum Bewässerungsmodus (Skripte):** Änderungen an einzelnen Bewässerungs-States (Zeiten, Tage) werden lokal bestätigt, aber **nicht** sofort an die API gesendet. Erst `controls.sprinkler.save` überträgt alle Werte in einem einzigen API-Aufruf. So werden unnötige API-Aufrufe beim Umschalten einzelner Wochentage vermieden. Der Dialog der Karte erledigt das in einem Schritt.

> **Hinweis zu Entnahmelimit und Bewässerungseinstellungen:** Diese Werte werden bei jedem Poll aus den Dashboard-Daten übernommen (ohne zusätzlichen API-Aufruf). Liefert das Dashboard keine Konfiguration, wird sie jeden 10. Poll über `/details` gelesen. Änderungen aus der Grohe App erscheinen daher normalerweise beim nächsten Poll in ioBroker. Solange `controls.sprinkler.pending` = `true` ist (ungespeicherte Änderungen), werden die Bewässerungsfelder **nicht** von der API überschrieben.

**Grohe Blue Home / Professional:**

| Icon | Dialog |
|---|---|
| **Zapfen** | Art (Still / Medium / Sprudel), Menge (50–2000 ml) und **Zapfen** |
| **CO₂ zurücksetzen** | Bestätigung – nur nach dem Einsetzen einer neuen CO₂-Flasche |
| **Filter zurücksetzen** | Bestätigung – nur nach dem Einsetzen eines neuen Filters |

---

## Web-Komponente

Der Adapter bringt die Web-Komponente **Grohe Gerät** (`<iob-grohe-device-card>`, [ioBroker web-components](https://github.com/ioBroker/web-components)) mit.
Hosts wie devices, vis-2 oder admin bieten sie in ihrer Palette an; sie sieht aus wie die Kacheln von devices.

| Bereich | Inhalt |
|---|---|
| Kopf | Symbol, Name, Ventil und Durchfluss (Sense Guard) oder zweiter Wert; Status-Symbole: Verbindung / WLAN-Qualität, Batterie (Sense), Update verfügbar. Orange bei geschlossenem Ventil, rot, wenn offline |
| ⓘ-Button | Dialog mit Infos, die die Karte nicht zeigt, Punkte fett, Details (Kategorie und Zeitpunkt der Meldung) klein: Geräte-ID, Typ, Online, WLAN-Qualität, Update, letzte Messung, letzte Meldung mit Kategorie und Zeitpunkt; Sense Guard: Ø Verbrauch pro Tag / Monat, letzte Entnahme, Druckmessung (Zeitpunkt, Druckabfall, Leckage), Snooze-Dauer; Blue: Wartung (Filter laut App, letzte Reinigung / CO₂- / Filterwechsel, Zähler) und Betrieb (Betriebs- und Pumpenzeit, Zapfzyklen, Wasserlaufzeiten, Standzeit, Stromausfälle). Die Punkte stehen in zwei Spalten (schmal: eine). Die States werden beim Öffnen einmal gelesen; Zeilen ohne Wert entfallen. Funktioniert auch, wenn das Gerät offline ist |
| Werte | ein großer Wert mit Trendpfeil und Min/Max von heute, die übrigen klein (Sense: Temperatur, Luftfeuchte; Sense Guard: Ventil, Wassertemperatur, Durchfluss, Druck, Tages- / Gesamtverbrauch, Druckabfall; Blue: CO₂ und Filter in % und Litern) |
| Symbole (Sense Guard) | je Funktion ein Symbol mit kleinem Dialog und farbigem Balken je Abschnitt, wie im Device Manager: Ventil (öffnen / schließen nach Rückfrage; bei geschlossenem Ventil ein oranges Sperrzeichen), Leitungscheck (nur bei geschlossenem Ventil), Snooze (**Start** mit Dauer / **Stop**), Entnahmelimit, Bewässerungsmodus (Start, Stop, Tage vier pro Zeile; in einem Aufruf gespeichert) |
| Symbole (Blue) | Zapfen (Art und Menge 50–2000 ml), CO₂ / Filter nach Rückfrage zurücksetzen |

| Größe | Aufteilung |
|---|---|
| 1×1 | Symbol, Status-Symbole, großer Wert, Name, Status; Verlauf als blasse Linie dahinter |
| 2×½ | alles in einer Zeile |
| 2×1 | dazu die Werte und Funktionen |
| 1×2, 2×2 | dazu ein Diagramm mit Achsen (ohne Verlauf bekommen die Werte den Platz) |
| Höhe nach Inhalt | in Hosts, die `autoHeight` unterstützen |

Ein Klick auf die Kachel öffnet die Details: Funktionen, alle Werte und der Verlauf jedes Zahlenwerts (1 h bis 7 Tage, blätterbar), darunter die Geräteinformationen.
Der Verlauf kommt vom Standard-History-Adapter von ioBroker (Systemeinstellungen). Zeichnet er den Datenpunkt nicht auf, bleibt die Linie weg.

| Einstellung | Bedeutung |
|---|---|
| Instanz | Adapter-Instanz (leer: `grohe-smarthome.0`) |
| Gerät | Gerät der Instanz (leer: das erste); die Liste liefert der Adapter (`sendTo`-Befehl `getDevices`) |
| Großer Wert | Wert der Kachel (Automatisch: Temperatur, Blue: CO₂) |
| Verlauf auf der Kachel | aus, 6, 12, 24 h, 3 oder 7 Tage (Standard 24 h) |
| Anderer Datenpunkt für den Verlauf | leer: der große Wert |

Befehle laufen über dieselben `controls.*`-States wie im Device Manager, der Adapter verarbeitet sie also wie gewohnt:
erst die Werte (z. B. `controls.snooze.duration`, `controls.tapType`, `controls.tapAmount`), zuletzt der Auslöser. Die
Karte stellt keine zusätzlichen Anfragen an die Grohe-Cloud und ändert die Polling-Strategie nicht. Ist ein Gerät
offline, sind die Symbole gesperrt; im Editor eines Hosts schreibt die Karte nichts.

| Host | Hinweis |
|---|---|
| devices (≥ 4.3) | Bearbeitungsmodus → „Widget hinzufügen" → „Grohe Smarthome" → „Grohe Gerät"; die Kachel passt sich jeder Größe an. Nach einem Update die Adapterdateien neu hochladen (`iobroker upload grohe-smarthome`) und die Seite neu laden |
| Aura | in den Widget-Einstellungen **Klick auf die Komponente** auf **Komponente** stellen, sonst behält Aura die Klicks |

Quelle: `src-webcomponents/`; `npm run build` bündelt sie nach `admin/webcomponents/device-card.js` (die gebaute Datei wird eingecheckt).
`common.webComponents` in `io-package.json` enthält den einfachen Manifest-Pfad, weil devices 4.4 die Objekt-Kurzform ignoriert.

---

## MCP und Agenten-Hilfe

Der Adapter beantwortet die Nachricht `help` (`common.supportedMessages.help`). Agenten wie
[pi-agent](https://github.com/sadam6752-tech/ioBroker.pi-agent#commands-to-other-adapters) lesen sie mit ihrem Tool
`adapter_help` und erfahren, welche States der Geräte sie lesen und schreiben können, wie die Steuerungen funktionieren
(erst die Werte, zuletzt der Auslöser) und worauf sie achten müssen (Ventil, Wasserausgabe, Rate-Limits). Der Befehl
liest nur.

```javascript
sendTo('grohe-smarthome.0', 'help', {}, response => log(response.help));
```

Die Antwort enthält den Text `help` und die Liste `commands` (`help`, `getHealth`, `getStateUsages` und `getDevices`,
alle mit `write: false`). Gesteuert werden die Geräte über ihre beschreibbaren `controls.*`-States mit `ack: false`.

## Systemzustand von Admin

Der Adapter beantwortet die Nachricht `getHealth` (`common.supportedMessages.health`). Admin fragt sie bei seiner
gründlichen Prüfung und zeigt die Befunde auf der Seite „System health“ (Mio); einen Fehler meldet er zusätzlich als
ioBroker-Benachrichtigung. Die Antwort enthält nur, was Admin nicht selbst sieht, und entsteht aus dem, was der Adapter
schon weiß, ohne Anfrage an Grohe. Eine verlorene Cloud-Verbindung (`info.connection`) und Geräte offline
(`status.online`) meldet Admin selbst.

| Prüfung | Schwere | Bereich | Wann |
|---|---|---|---|
| `credentialsMissing` | Fehler | Konfiguration | Weder E-Mail / Passwort noch ein gespeicherter Refresh-Token: Der Adapter liest nichts |
| `loginRejected` | Fehler | Betrieb | Grohe lehnt E-Mail-Adresse oder Passwort ab |
| `rateLimited` | Warnung | Betrieb | Die letzte Abfrage scheiterte mit HTTP 403 / 429; der Adapter fragt seltener ab (siehe [Backoff](#exponentieller-backoff)) |
| `rawStatesStopped` | Warnung | Konfiguration | Der Rohdaten-Modus hat die Abfrage nach 3 Abfragen angehalten |
| `updateAvailable` | Hinweis | Geräte | Ein Gerät meldet ein Firmware-Update (ein Befund je Gerät) |

Ein Befund verschwindet, sobald der Zustand vorbei ist, z. B. nach der nächsten erfolgreichen Abfrage.

```javascript
sendTo('grohe-smarthome.0', 'getHealth', { lang: 'de' }, findings => log(JSON.stringify(findings)));
```

## Wo States verwendet werden

Der Adapter beantwortet die Nachricht `getStateUsages` (`common.supportedMessages.stateUsages`). Admin zeigt die Antwort
im Objekte-Tab („Verwendung“, Warnung vor dem Löschen). Der einzige fremde State der Einstellungen ist der
`message`-State der Synology-Chat-Instanz, in den die Benachrichtigungen geschrieben werden
(`<instanz>.<kanal>.message`, Zugriff `write`). Solange die Benachrichtigungen aus sind, ist die Verwendung als
inaktiv markiert.

Läuft die Instanz nicht, antwortet der js-controller (ab 8.0.1) dasselbe aus den Einstellungen mit dem Collector
`lib/stateUsagesCollector.js` (`common.stateUsagesCollector`).

---

## ioBroker-Staatsstruktur

Geräte werden unterhalb des Adapter-Namespaces angelegt:

```
grohe-smarthome.0.<applianceId>.*
```

### Gemeinsame States aller Geräte

```
<applianceId>.status.online                 boolean
<applianceId>.status.unreachable            boolean (Umkehrung von online)
<applianceId>.status.updateAvailable        boolean
<applianceId>.status.wifiQuality            number (falls verfügbar)

<applianceId>.notifications.latestMessage       string
<applianceId>.notifications.latestTimestamp     string (Datum)
<applianceId>.notifications.latestCategory      number
<applianceId>.notifications.latestCategoryName  string
<applianceId>.notifications.latestType          number
```

Grohe-Benachrichtigungskategorien: `0` Werbung · `10` Information · `20` Warnung · `30` Alarm · `40` Web-URL

---

## Grohe Sense (Typ 101)

### Messwerte

```
<applianceId>.temperature           °C
<applianceId>.humidity              %
<applianceId>.battery               %
<applianceId>.lastMeasurement       Datumsstring
```

---

## Grohe Sense Guard (Typ 103)

### Messwerte

```
<applianceId>.temperature           °C    Wassertemperatur
<applianceId>.flowRate              l/min
<applianceId>.pressure              bar
<applianceId>.lastMeasurement       Datumsstring
<applianceId>.valveOpen             boolean (Anzeige – nur lesbar)
```

### Verbrauchs-Kanal

```
<applianceId>.consumption.daily                  l
<applianceId>.consumption.averageDaily           l
<applianceId>.consumption.averageMonthly         l
<applianceId>.consumption.totalWaterConsumption  l   (berechnet, siehe Hinweis)
<applianceId>.consumption.totalWaterConsumptionSync  (interne Sync-Daten, JSON)
<applianceId>.consumption.lastWaterConsumption   l
<applianceId>.consumption.lastMaxFlowRate        l/min
```

> **`totalWaterConsumption`:** Die Grohe-Dashboard-API liefert den Gesamtverbrauch nicht zuverlässig. Der Adapter berechnet ihn aus `/data/aggregated`:
>
> - Die Historie ab Installationsdatum wird **nur einmal** abgerufen, aufgeteilt in Kalenderjahre (ein Timeout kostet nur ein Jahr; der nächste Versuch macht dort weiter). Das Ergebnis wird in `totalWaterConsumptionSync` gespeichert und übersteht Neustarts des Adapters.
> - Danach werden nur noch der aktuelle und der vorige Monat abgerufen, **einmal pro Tag** (so werden auch spät hochgeladene Werte des Geräts erfasst).
> - Jeden 5. Poll wird der aktuelle Tagesverbrauch addiert.
> - Schlägt eine Abfrage fehl, behält der State seinen letzten Wert – er wird nie auf 0 gesetzt.
>
> Die erste Berechnung nach Installation oder Update des Adapters kann bei älteren Geräten einige Polls dauern. Um den Gesamtwert komplett neu zu berechnen, `totalWaterConsumptionSync` löschen.

### Druckmessungs-Kanal

Wird jeden 10. Poll aktualisiert. Kann anfangs fehlen, wenn die API noch keine Daten liefert.

```
<applianceId>.pressureMeasurement.dropOfPressure   bar
<applianceId>.pressureMeasurement.isLeakage        boolean
<applianceId>.pressureMeasurement.leakageLevel     string
<applianceId>.pressureMeasurement.startTime        Datumsstring
```

> Der Leitungscheck läuft automatisch (typischerweise nachts). Der Button „Druckmessung starten" kann ihn manuell auslösen, aber das **Ventil muss geschlossen** und kein Wasser darf fließen, damit das Gerät den Befehl ausführt. Die Benachrichtigung `20_333` (Leitungscheck abgeschlossen) erscheint, wenn der Test beendet ist.

### Steuerungen

Steuerungen sind als Funktions-Icons auf der Device-Manager-Karte und als beschreibbare ioBroker-States verfügbar.

**Ventil:**

```
<applianceId>.controls.valveOpen       boolean button – öffnet das Ventil
<applianceId>.controls.valveClose      boolean button – schließt das Ventil
```

**Druckmessung:**

```
<applianceId>.controls.startPressureMeasurement   boolean button
```

> Ventil muss vor dem Auslösen geschlossen sein. Das Gerät führt den Check aus, wenn die Bedingungen erfüllt sind.

**Snooze** – Alarme vorübergehend deaktivieren:

```
<applianceId>.controls.snooze.active     boolean (nur lesen) – Snooze aktuell aktiv
<applianceId>.controls.snooze.duration   number  1–240 min
<applianceId>.controls.snooze.start      boolean button – aktiviert Snooze für die eingestellte Dauer
<applianceId>.controls.snooze.stop       boolean button – deaktiviert Snooze sofort
```

Der `active`-State wird jeden 3. Poll aus der Grohe-API gelesen und nach Starten/Stoppen sofort aktualisiert.

**Wasserlimits:**

```
<applianceId>.controls.withdrawalAmountLimit   number  0–2000 l
```

Ein geänderter Wert wird nach **3 Sekunden** ohne weitere Änderung an die Grohe-API gesendet (nur der letzte Wert zählt, z. B. beim Tippen). Der State übernimmt den Wert aus der API-Antwort. Der Wert wird bei jedem Poll aus den Dashboard-Daten aktualisiert. Ein gerade geschriebener Wert wird bis zu 15 Minuten lang nicht durch ältere Werte aus der API überschrieben (gilt auch für die Bewässerungseinstellungen), bis Grohe den neuen Wert bestätigt.

**Bewässerungsmodus** – Bewässerungsplan / Sprinklerprogramm:

```
<applianceId>.controls.sprinkler.startHour      number  0–23 Std
<applianceId>.controls.sprinkler.startMinute    number  0–59 min
<applianceId>.controls.sprinkler.stopHour       number  0–23 Std
<applianceId>.controls.sprinkler.stopMinute     number  0–59 min

<applianceId>.controls.sprinkler.activeMonday     boolean Schalter
<applianceId>.controls.sprinkler.activeTuesday    boolean Schalter
<applianceId>.controls.sprinkler.activeWednesday  boolean Schalter
<applianceId>.controls.sprinkler.activeThursday   boolean Schalter
<applianceId>.controls.sprinkler.activeFriday     boolean Schalter
<applianceId>.controls.sprinkler.activeSaturday   boolean Schalter
<applianceId>.controls.sprinkler.activeSunday     boolean Schalter

<applianceId>.controls.sprinkler.save     boolean button – sendet alle Bewässerungswerte an die API
<applianceId>.controls.sprinkler.pending  boolean indicator (nur lesen) – true = ungespeicherte Änderungen
```

> Start- und Stoppzeiten werden als separate Stunden- (0–23) und Minuten-States (0–59) gespeichert. Der Adapter kombiniert sie intern zu Minuten ab Mitternacht für die API. Änderungen an einzelnen Feldern werden lokal bestätigt, aber **nicht** an die API gesendet, bis **Speichern** gedrückt wird.

Die Bewässerungseinstellungen werden bei jedem Poll aus den Dashboard-Daten aktualisiert – außer solange `pending` = `true` ist. Nach dem Speichern werden die States aus der API-Antwort gesetzt und `pending` zurückgesetzt. Beim Adapterstart gilt immer die Konfiguration des Geräts.

---

## Grohe Blue Home / Professional (Typ 104 / 105)

### Messwerte

```
<applianceId>.remainingCo2              %
<applianceId>.remainingFilter           %
<applianceId>.remainingFilterApp        %
<applianceId>.remainingCo2Liters        l
<applianceId>.remainingFilterLiters     l

<applianceId>.cyclesCarbonated
<applianceId>.cyclesStill

<applianceId>.operatingTime             min
<applianceId>.pumpRunningTime           min
<applianceId>.maxIdleTime               min
<applianceId>.timeSinceRestart          min

<applianceId>.waterRunningCarbonated    min
<applianceId>.waterRunningMedium        min
<applianceId>.waterRunningStill         min

<applianceId>.dateCleaning              Datumsstring
<applianceId>.dateCo2Replacement        Datumsstring
<applianceId>.dateFilterReplacement     Datumsstring
<applianceId>.lastMeasurement           Datumsstring

<applianceId>.cleaningCount
<applianceId>.filterChangeCount
<applianceId>.powerCutCount
<applianceId>.pumpCount
```

> **Messdaten-Aktualität:** Grohe-Blue-Geräte senden Messdaten **nicht** automatisch. Der Adapter sendet jeden 3. Poll-Zyklus einen `get_current_measurement`-Befehl. Danach prüft eine Hintergrund-Verifizierung alle 10 s (bis zu 3 Versuche / max. 30 s), ob neue Daten angekommen sind. Nach dem Adapterstart kann es 1–2 Poll-Zyklen dauern, bis aktuelle Werte angezeigt werden.

> **`remainingFilter` vs. `remainingFilterApp`:** Die Grohe-App zeigt für den Filter nicht den rohen, verbrauchsbasierten API-Wert (`remainingFilter`), sondern deckelt ihn zusätzlich zeitbasiert auf eine feste Lebensdauer von 360 Tagen ab dem letzten Filterwechsel (`dateFilterReplacement`) – damit spätestens nach rund einem Jahr zum Wechsel aufgefordert wird, auch bei geringem Verbrauch. `remainingFilterApp` bildet dieses Verhalten nach (Minimum aus verbrauchsbasiertem und zeitbasiertem Wert) und entspricht damit dem Wert, den die Grohe-App anzeigt.

### Steuerungen

```
<applianceId>.controls.tapType          number  1 = still · 2 = medium · 3 = sprudel
<applianceId>.controls.tapAmount        number  ml, 50–2000 in Schritten von 50
<applianceId>.controls.dispenseTrigger  boolean button

<applianceId>.controls.resetCo2         boolean button
<applianceId>.controls.resetFilter      boolean button
```

Wenn `dispenseTrigger` auf `true` gesetzt wird, liest der Adapter `tapType` und `tapAmount`, führt den Zapfvorgang aus und setzt anschließend `dispenseTrigger` auf `false` zurück. `tapType` und `tapAmount` behalten ihre Werte für den nächsten Zapfvorgang.

---

## Polling-Strategie

Um API-Aufrufe zu minimieren und Rate-Limiting (HTTP 403) zu vermeiden, werden verschiedene Endpunkte in unterschiedlichen Intervallen abgefragt:

| Endpunkt | Häufigkeit | Geräte | Hinweise |
|---|---|---|---|
| `/dashboard` | jeder Poll | Alle | Kern-Sensordaten |
| `/status` | jeder 5. Poll | Alle | Online- / WLAN- / Update-Status ändert sich selten |
| `/command` (lesen) | jeder 3. Poll | Sense Guard | Ventilzustand; wird nach Befehlen sofort zurückgelesen |
| `/snooze` (lesen) | jeder 3. Poll | Sense Guard | Snooze-Status; HTTP 404 = kein aktiver Snooze |
| `/command` (`get_current_measurement`) | jeder 3. Poll | Blue | Löst frische Messung am Gerät aus |
| `/details` (Verifizierung) | bis zu 3× nach Refresh | Blue | Hintergrund-Abfrage ob neue Daten ankamen (10-s-Intervall, max. 30 s) |
| `/details` (Konfiguration) | jeder 10. Poll | Sense Guard | Nur falls das Dashboard keine `config` enthält; Bewässerungsplan, Entnahmelimit |
| `/data/aggregated` (heute) | jeder 5. Poll | Sense Guard | Tagesverbrauch für `totalWaterConsumption` |
| `/data/aggregated` (Historie) | einmalig | Sense Guard | Gesamte Historie in Kalenderjahren, gespeichert in `totalWaterConsumptionSync` |
| `/data/aggregated` (letzte Monate) | einmal pro Tag | Sense Guard | Aktueller und voriger Monat für `totalWaterConsumption` |
| `/pressuremeasurement` | jeder 10. Poll | Sense Guard | Ändert sich nur nach einem Leitungscheck |

> **Tipp:** Bei anhaltenden HTTP-403-Fehlern das Polling-Intervall erhöhen. Die Grohe-Cloud-API hat Rate-Limits.

### Exponentieller Backoff

Bei Polling-Fehlern erhöht der Adapter das Intervall automatisch:

1. Jeder aufeinanderfolgende Fehler **verdoppelt** das Intervall (300 → 600 → 1200 → 2400 → 3600 s).
2. Maximum: **1 Stunde**.
3. Nach Erreichen von 1 Stunde: Pause bis **12:00** Uhr (Mittag) bzw. bis **00:00** Uhr (Mitternacht), falls bereits nach 12:00 Uhr.
4. Nach einem **erfolgreichen** Poll wird das Intervall auf den konfigurierten Wert zurückgesetzt.

---

## Authentifizierung

Beim Start:

1. Das gespeicherte Refresh-Token wird aus `auth.refreshToken` gelesen.
2. Falls vorhanden, werden die Tokens automatisch erneuert.
3. Wird das Refresh-Token abgelehnt oder existiert kein Token, erfolgt ein kompletter Login mit E-Mail / Passwort.
4. Das neue Refresh-Token wird **verschlüsselt** (`enc:<...>`) in `auth.refreshToken` gespeichert.

Schlägt die Anmeldung beim Start fehl (z. B. noch kein Netzwerk, Grohe lehnt Anfragen vorübergehend ab), bleibt der Adapter **nicht** stehen: Er versucht es mit dem normalen [exponentiellen Backoff](#exponentieller-backoff) erneut.

Unverschlüsselte Tokens aus älteren Versionen werden automatisch in verschlüsselte Speicherung migriert.

Während des Betriebs:

- Bei **HTTP 401** (oder abgelaufenem Access-Token) werden die Tokens erneuert und die Anfrage einmalig wiederholt.
- Lehnt Grohe das Refresh-Token selbst ab, **meldet sich der Adapter neu an** (E-Mail / Passwort) – kein Neustart nötig.
- Netzwerkfehler, HTTP 429 und Serverfehler (5xx) beim Refresh lösen keinen neuen Login aus; der nächste Poll versucht es erneut.
- Erneuerte Refresh-Tokens werden in `auth.refreshToken` gespeichert.

---

## Fallback-Erkennung

Gibt `/dashboard` HTTP 404 zurück (manche älteren Accounts), wechselt der Adapter in die Fallback-Erkennung:

1. User-ID wird aus dem JWT-Access-Token extrahiert.
2. `/users/{userId}` wird aufgerufen, um Standorte zu ermitteln.
3. Pro Gerät werden `/rooms` → `/appliances` + `/details` + `/notifications` abgerufen.

Der Fallback-Modus wird einmalig beim Start erkannt und für die gesamte Laufzeit der Instanz beibehalten.

---

## Fehlerbehandlung

| Situation | Verhalten |
|---|---|
| Polling-Fehler | `info.connection` → `false`; exponentieller Backoff |
| Anmeldung beim Start fehlgeschlagen | Neuer Versuch mit exponentiellem Backoff |
| HTTP 401 | Token-Refresh, Anfrage einmalig wiederholt; wird das Refresh-Token abgelehnt, Neuanmeldung mit E-Mail / Passwort |
| HTTP 403 | Warnung geloggt; Hinweis, Grohe-Konto / App zu prüfen |
| HTTP 404 bei `/pressuremeasurement` | Nur Debug-Log (kein Messwert bisher ist normal) |
| HTTP 404 bei `/dashboard` | Wechsel in Fallback-Erkennung |
| HTTP 408 bei einem Ventilbefehl | Das Gerät hat nicht rechtzeitig bestätigt. Der Adapter liest den Ventilzustand zurück: Zeigt er den gewünschten Zustand, wird nur eine Warnung geloggt und der Befehl gilt als ausgeführt; sonst wird ein Fehler geloggt und mit Kategorie 2 eine Warnung gemeldet. Der Button wird in beiden Fällen zurückgesetzt |
| Fehlgeschlagener Befehl (HTTP 408, 403/429, 5xx, Timeout) | Wird mit Erklärung und Handlungshinweis geloggt statt mit dem rohen `Request failed with status code …` |
| Keine Verbindung hinter einem Proxy | `fetch` von Node.js nutzt `HTTPS_PROXY` nur zusammen mit `NODE_USE_ENV_PROXY=1` (Node.js 22.21+ / 24+), z. B. in der Umgebung des ioBroker-Dienstes; sonst gehen die Anfragen direkt raus |

---

## Modul-Übersicht

| Datei | Funktion |
|---|---|
| `main.js` | Adapter-Kern: Polling, State-Verwaltung, Befehlsverarbeitung, Device-Manager-Messages |
| `lib/device-manager.js` | Device-Manager-Integration: Karten, Detailansicht, Templates je Gerätetyp |
| `lib/dm-actions.js` | Funktionen der Device-Manager-Karten: ein Icon und Dialog je Funktion |
| `lib/web-components.js` | Backend der Web-Komponente: Geräteliste für ihre Einstellungen (`getDevices`) |
| `lib/help.js` | Antwort auf die Nachricht `help` für Agenten (MCP, pi-agent `adapter_help`) |
| `lib/health.js` | Antwort auf die Nachricht `getHealth` für den Systemzustand von Admin |
| `lib/stateUsages.js`, `lib/stateUsagesCollector.js` | Antwort auf die Nachricht `getStateUsages` (laufende Instanz und Collector) |
| `src-webcomponents/` | Quelle der Web-Komponente (Browser-ESM); `npm run build` bündelt sie nach `admin/webcomponents/` |
| `admin/webcomponents/` | Manifest der Web-Komponente (handgeschrieben), Icon und gebautes Modul |
| `lib/groheClient.js` | Grohe-API-Client: authentifizierte Requests, Token-Erneuerung / Neuanmeldung bei 401 |
| `lib/waterConsumptionTracker.js` | Gespeicherter Gesamtwasserverbrauch der Sense Guard |
| `lib/auth.js` | OAuth / Keycloak-Login und Token-Refresh |
| `lib/httpClient.js` | Kleiner HTTP-Client auf Basis des eingebauten `fetch` von Node.js |
| `lib/notificationManager.js` | Versendet Push-Benachrichtigungen an konfigurierte Anbieter |
| `lib/systemNotification.js` | Meldet Ereignisse an das ioBroker-Benachrichtigungssystem |
| `lib/commandError.js` | Erklärt fehlgeschlagene Befehle (z. B. HTTP 408) und entscheidet, ob ein Ventilbefehl nach einem Timeout ausgeführt wurde |
| `lib/notificationMessages.js` | Lokalisierte Benachrichtigungsvorlagen und Grohe-Benachrichtigungstyp-Texte (11 Sprachen) |
| `lib/apiDump.js` | Vollständiger API-Struktur-Dump für Diagnose (ausgelöst durch Raw-States-Option) |
