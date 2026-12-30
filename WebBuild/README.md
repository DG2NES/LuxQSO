## USB-Seite neu erstellen

Für Anpassungen am Quellcode mit PlatformIO und Node.js im Hauptordner ausführen. Die fertige HTML-Datei enthält die Firmware und funktioniert lokal.

```sh
pio run --project-dir firmware
npm ci --prefix WebBuild
node WebBuild/build.cjs
node WebBuild/check.cjs
```

Der Test simuliert den USB-Port und den Flashspeicher. Die Prüfung am Gerät folgt separat.
