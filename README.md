# LuxQSO

> **[V0.1 – Vorabversion](CHANGELOG.md)** Sprache und CW wurden am Prototyp erprobt. Der vollständige Sendetest mit dieser Firmware und der gezeigten Beschaltung steht noch aus. Rückmeldungen zum Nachbau sind willkommen.

LuxQSO ist ein optischer Amateurfunksender für Sprache und Morsezeichen (CW). Ein ESP32-C3 SuperMini liest ein digitales Mikrofon ein und gibt an GPIO7 ein PWM-Signal aus. Damit lässt sich beispielsweise ein LED-Treiber oder ein geeignetes Lasermodul mit Modulationseingang ansteuern.

Achtung bei der Arbeit mit sehr hellen LEDs und Lasern! Geeignete Sicherheitsvorkehrungen treffen! 
https://www.bfs.de/DE/themen/opt/anwendung-alltag-technik/laser/schutz/schutz-laser.html

Ich empfehle einen Schalter vor der Spannungsversorgung der LED oder des Lasers einzuplanen, da während des Flashens und Konfigurierens Der PWM Ausgang auf HIGH geschaltet werden kann. Erst wenn alles sicher ist das Licht freischalten. 

Mit der [USB-Seite](LuxQSO-USB.html) kannst du die Firmware installieren und den Sender einstellen. Der Sender läuft anschließend ohne PC.

## Stückliste für einen Sender

| Anzahl | Bauteil | Ausführung |
| ---: | --- | --- |
| 1 | ESP32-C3 SuperMini | 4 MB Flash, USB-C mit Datenverbindung |
| 1 | INMP441 | I²S-Mikrofonmodul für 3,3 V mit herausgeführtem L/R-Anschluss |
| 1 | Passiver Piezosummer | Für 3,3 V geeignet, ohne eigenen Tongenerator |
| 1 | R1, 330 Ω | In Reihe zum PWM-Ausgang als begrenzter GPIO-Schutz |
| 1 | R2, 10 kΩ | Zieht den PWM-Ausgang bei hochohmigem GPIO nach Masse |
| 1 | R3, 470 Ω | In Reihe zum Piezo, begrenzt die Stromspitzen |

## Schaltbild

![ESP32-C3 SuperMini mit Versorgung und I²S-Mikrofon links, PWM-Ausgang, Piezo und Tastkontakten rechts](schaltbild.svg)

Die Pinnamen entsprechen dem Aufdruck auf den Modulen. Alle GND-Symbole sind miteinander verbunden. Die eingezeichneten Kontakte für PTT und CW können aus einem vorhandenen Handmikrofon und einer Morsetaste kommen. Beide schließen gegen Masse.

| SuperMini | Verbindung | Funktion |
| --- | --- | --- |
| 5V, GND | Geregelte 5 V oder Versorgung über USB | Betriebsspannung |
| 3V3, GND | INMP441 VDD und GND | Mikrofonversorgung, L/R ebenfalls an GND |
| GPIO4 | INMP441 SCK oder BCLK | Bittakt zum Mikrofon |
| GPIO5 | INMP441 WS oder LRCLK | Worttakt zum Mikrofon |
| GPIO6 | INMP441 SD | Audiodaten vom Mikrofon, linker Kanal |
| GPIO1 | PTT-Kontakt gegen GND | Sprache senden |
| GPIO3 | CW-Taste gegen GND | Morsezeichen senden |
| GPIO7 | Über R1 zum PWM-Eingang, R2 vom Eingang nach GND | 3,3-V-Steuersignal, aktiv HIGH |
| GPIO10 | Über R3 zum passiven Piezo, zweiter Anschluss an GND | CW-Mithörton |

## Stromversorgung

Für den SuperMini mit Mikrofon und Piezo empfehlen wir ein Netzteil mit **geregelten 5 V und mindestens 1 A Ausgangsstrom**. In der Empfehlung von 1 A ist bereits Reserve für Lastspitzen enthalten.

Der SuperMini versorgt das Mikrofon über seinen 3V3-Pin. Für die Installation genügt USB. Trenne die externe 5-V-Zuleitung vor dem USB-Anschluss, falls der Rückspeiseschutz deiner Boardversion ungeklärt ist.

Spannung und Strombedarf der Lichtquelle hängen vom verwendeten Modul ab. Plane ihren Strombedarf separat ein. Verbinde die Signalmasse des Treibers mit GND des ESP32.

## Optionaler Audioverstärker für den CW-Mithörton

Anstelle des passiven Piezos kannst du an GPIO10 eine kleine Audioverstärkerschaltung mit Lautsprecher verwenden. Der Ausgang liefert ein 3,3-V-Rechtecksignal. Ein Tiefpass vor dem Verstärkereingang kann die Oberwellen dämpfen und den Ton weicher klingen lassen. Passe den Eingangspegel an den Verstärker an und berücksichtige dessen Strombedarf bei der Netzteilwahl. Schließe den Lautsprecher nur am Verstärkerausgang an.

### Wenn der Treiber 3,3 V nicht als HIGH erkennt

Prüfe im Datenblatt des Treibers, welchen HIGH-Pegel sein PWM-Eingang
benötigt. Verträgt der Eingang 5 V, kannst du das Signal von GPIO7
mit einem 74AHCT125 auf 5-V-Logik umsetzen.

Versorge den 74AHCT125 mit 5 V und verbinde seine Masse mit GND des ESP32.
Führe das PWM-Signal hinter R1 zum Eingang 1A. R2 bleibt von 1A nach GND
geschaltet. Lege den Freigabeeingang /1OE auf GND und verbinde den
Ausgang 1Y mit dem PWM-Eingang des Treibers.

Achte beim Kauf auf **74AHCT125**. Beim ähnlich bezeichneten 74HC125
ist die Erkennung von 3,3 V als HIGH bei 5 V Versorgung nicht garantiert.

## Firmware installieren

1. Lade das Projekt über **Code → Download ZIP** herunter und entpacke es. Öffne [LuxQSO-USB.html](LuxQSO-USB.html) lokal in Chrome oder Edge am PC.
2. Lass die Lichtquelle stromlos. Schließe das Board mit einem USB-Datenkabel an. Klicke auf **Firmware V0.1 installieren**, wähle den USB-Port und bestätige mit **Verbinden**. Die Installation überschreibt die bisherige Anwendung.
3. Warte auf die Bestätigung, ziehe USB kurz ab und stecke es wieder ein. Lass PTT und CW los. Klicke nach zwei Sekunden auf **USB verbinden**. Die Seite liest die aktiven Einstellungen aus.

### Unter Linux

Auch unter Linux kannst du die Firmware über dieselbe HTML-Datei installieren und Einstellungen ändern. Verwende einen aktuellen **Google Chrome** am Desktop mit Web Serial. Der Benutzer braucht Lese- und Schreibrechte am USB-Port. Für die Installation genügt die entpackte HTML-Datei.

Falls der Zugriff scheitert, prüfe mit `ls -l /dev/ttyACM*` die Gruppe des angeschlossenen Ports und mit `id -nG` deine Gruppen. Je nach Distribution heißt die zuständige Gruppe `dialout` oder `uucp`. Schließe laufende serielle Monitore. Nach einer Gruppenänderung melde dich ab und wieder an.

[Web Serial in Chrome](https://developer.chrome.com/docs/capabilities/serial) und [Espressifs Hinweise zu den Portrechten unter Linux](https://docs.espressif.com/projects/esp-idf/en/stable/esp32/get-started/establish-serial-connection.html)

## Sprache, CW und PWM

Bei gedrückter **PTT** setzt die Firmware die Mikrofondaten mit 16 kHz Abtastrate in einen wechselnden PWM-Tastgrad um. Mit den Vorgaben beträgt die Trägerfrequenz 25 kHz. In Sprechpausen liegt der Tastgrad bei etwa 50 %, bei voller Aussteuerung reicht er von 10 bis 90 %.

Die **CW-Taste** hat Vorrang vor PTT. Sie moduliert den Tastgrad mit einem 700-Hz-Sinus. Der Piezo gibt synchron den Mithörton aus. Bei offenen Tasten liegt GPIO7 im laufenden Betrieb auf LOW.

## Erster Abgleich

- **Mikrofon:** Lass den Ausgang gesperrt. Klicke auf **Mikrofon prüfen** und sprich mit normalem Abstand. Zeigt die Seite häufig begrenzte Samples, senke die Verstärkung um 3 dB. Übernimm den Wert mit **Ausprobieren** und wiederhole die Messung.
- **PWM:** Lass das Lichtmodul abgeklemmt. Prüfe mit dem Oszilloskop am PWM-Anschluss gegen GND zuerst den Ruhepegel. Aktiviere die Freigabe mit **Ausprobieren** und prüfe PTT und CW. Trägerfrequenz und Tastgradgrenzen lassen sich passend zum Datenblatt des Treibers einstellen.
- **Profil:** **Ausprobieren** gilt bis zum Neustart. **Dauerhaft speichern** sichert auch die Sendefreigabe. Mit **Eingaben exportieren** und **Profil laden** kannst du Einstellungen austauschen. Prüfe ein geladenes Profil vor der Übernahme.

> GPIO7 liefert ein Steuersignal. Die LED oder Laserdiode benötigt einen geeigneten Treiber, der 3,3 V als HIGH erkennt und bei LOW abschaltet. Prüfe das Verhalten bei Reset und beim Einschalten. Der Pulldown R2 und die Softwarefreigabe garantieren in diesen Phasen keine Abschaltung.

## Quellcode und Datenblätter

- [Firmware und Pinbelegung](firmware/include/config.h) und [Signalverarbeitung](firmware/src/main.cpp)
- [Espressif, Versorgung des ESP32-C3](https://docs.espressif.com/projects/esp-hardware-design-guidelines/en/latest/esp32c3/schematic-checklist.html) – mindestens 500 mA für die 3,3-V-Versorgung des Chips. Die 5-V-Empfehlung oben bezieht sich auf das komplette Board mit Peripherie.
- [TDK InvenSense, INMP441-Datenblatt](https://product.tdk.com.cn/system/files/dam/doc/product/sw_piezo/mic/mems-mic/data_sheet/inmp441.pdf) – Stromaufnahme und Kanalwahl auf den Seiten 4 und 8.

