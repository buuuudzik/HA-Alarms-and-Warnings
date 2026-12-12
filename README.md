# Alarms & Warnings

[![Add Alarms & Warnings to Home Assistant](https://my.home-assistant.io/badges/supervisor_add_addon_repository.svg)](https://my.home-assistant.io/redirect/supervisor_add_addon_repository/?repository_url=https%3A%2F%2Fgithub.com%2Fbuuuudzik%2FHA-Alarms-and-Warnings)
[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/buuuudzik)

Home Assistant app for zone-based intrusion alarms and recurring warning rules. The administration panel runs through Home Assistant Ingress. The system and zone dashboard cards show read-only status.

## Install

1. Use **Add to Home Assistant** above, or place the `alarms_warnings` directory under the Home Assistant supervisor's local apps folder as `/addons/alarms_warnings`. Refresh the store, install **Alarms & Warnings**, and start it.
2. Open the app and add detectors under **Zones & arming**. Set the alarm state if the detector reports a value other than `on`. The app starts disarmed. Use **Overview** to arm all zones, choose zones for this session, or select a saved profile.
3. Define people and notification groups under **Notifications & sound**. Enter existing Home Assistant actions such as `notify.mobile_app_phone` for push or `notify.smtp` for mail. For `notify.send_message`, select a `notify.*` entity. SMTP addresses are optional when the notifier already has recipients. Select the groups that should receive alarms.
4. Add a `siren.*`, `switch.*` or `input_boolean.*` output, or select one or more `media_player.*` speakers and supply an audio URL readable by those devices. A one-shot relay turns off after its configured duration. Speakers play once or repeat at the configured interval until acknowledged. **Silence and acknowledge** stops the alarm; a detector that remains active triggers again after it clears and becomes active again.

Fire, gas and leak detectors are evaluated while disarmed. Test notification delivery and each physical output in Home Assistant before relying on the app. Keep certified smoke and gas alarms and any required standalone protection in service. Home Assistant, network connections and speaker playback can fail.

In **Settings → Alarm output tests**, use **Test siren** or **Test speaker alarm** to activate the corresponding saved outputs for about five seconds. Tests do not send alarm notifications.

## Warnings

Each rule specifies an entity, comparison, threshold or state, continuous duration and one or more actions. Durations use seconds. Use `>=` with `50` and duration `0` for tap water at or above 50 °C. For a boiler above 80 °C for an hour, use `>` with `80` and `3600` seconds. Use the same unit reported by the selected sensor. A rule triggers once per continuous episode. Missing data interrupts the pending duration. After startup or reconnection the app begins timing again with the readings it can observe.

Actions support push, email through a configured Home Assistant notifier, `tts.speak` to selected speakers, and closing a `valve.*` or turning off a switch that closes the valve. The app does not open the valve after a warning clears. **Activity** records alarms, warnings, arming changes and action results. **Settings** includes JSON backup download and restore by drop or file picker.

## Dashboard cards

In **Settings → Dashboard cards**, install the card files and integration. Add `alarms_warnings:` to `configuration.yaml`, then restart Home Assistant Core. Restart Core again after changes to the integration files. Register `/local/alarms_warnings/alarms-warnings.js` as a JavaScript module in Dashboard resources. Use **Test Core connection** to check the loaded integration. The widget setup also displays whether the card assets and integration files on disk are current.

```yaml
type: custom:alarms-warnings
```

```yaml
type: custom:alarms-warnings-zone
zone_id: "entry"
```

Use the zone ID shown in **Settings** or in a JSON backup. Dashboard cards respect the user's entity read permissions. The administrator-only option can restrict cards further. Panel administration requires a Home Assistant administrator. The dashboard cards do not send alarm commands.

## Polski

Zainstaluj lokalny dodatek z katalogu `/addons/alarms_warnings`. W **Strefach** dodaj czujki ruchu, kontaktrony i czujki zalania, pożaru oraz gazu. Uzbrajaj wszystkie strefy, własny wybór albo zapisany profil. Czujki zalania, pożaru i gazu są monitorowane również po rozbrojeniu. Osoby i grupy korzystają z akcji `notify.*` Home Assistanta. Syrenę, przekaźnik lub głośniki można uruchomić jednorazowo albo do potwierdzenia alarmu. **Ostrzeżenia** sprawdzają próg i czas trwania. Przykład to `> 80°C` przez `3600` s. Akcje obejmują push, e-mail, głos i odcięcie wody. **Dziennik** zapisuje zdarzenia, a **Ustawienia** zawierają kopie zapasowe. Do kart systemu i strefy zainstaluj pliki w Ustawieniach, dodaj `alarms_warnings:` do YAML i uruchom ponownie Core. Przetestuj sprzęt i zachowaj niezależne czujki bezpieczeństwa.

W **Ustawieniach → Testy wyjść alarmowych** możesz osobno przetestować sygnalizację i alarm w głośniku. Test trwa około pięciu sekund i nie wysyła powiadomień alarmowych.

## Deutsch

Installiere die lokale App aus `/addons/alarms_warnings`. Lege Zonen, Bewegungs- und Kontaktmelder, Wasser-, Brand- und Gasmelder an. Wasser-, Brand- und Gasmelder bleiben unscharf aktiv. Du kannst alle oder ausgewählte Zonen sowie gespeicherte Profile scharfschalten. Richte Personen und Gruppen über `notify.*` ein. Sirenen oder Lautsprecher können einmalig oder bis zur Bestätigung laufen. Warnungen prüfen Grenzwert und Dauer, etwa `> 80°C` für `3600` s. Aktionen umfassen Push, E-Mail, Sprache und Wasserabsperrung. Das Journal erfasst Ereignisse; Sicherungen stehen in den Einstellungen. Installiere dort auch die Dashboard-Karten, ergänze `alarms_warnings:` und starte Core neu. Teste die Geräte und behalte eigenständige Sicherheitsmelder bei.

Unter **Einstellungen** kannst du Sirenen und Lautsprecher getrennt etwa fünf Sekunden lang testen. Dabei werden keine Alarmbenachrichtigungen gesendet.

## Español

Instala la aplicación local desde `/addons/alarms_warnings`. Configura zonas, detectores de movimiento, contactos y sensores de agua, incendio y gas. Los tres últimos siguen activos con la alarma desarmada. Arma todo, una selección o un perfil guardado. Usa acciones `notify.*` para personas y grupos y configura sirenas o altavoces para sonar una vez o hasta confirmar. Las advertencias combinan umbral y duración, por ejemplo `> 80°C` durante `3600` s. Las acciones incluyen push, correo, voz y corte de agua. Consulta el registro y las copias en Ajustes. Instala allí las tarjetas, añade `alarms_warnings:` y reinicia Core. Prueba los dispositivos y conserva detectores independientes.

En **Ajustes** puedes probar las sirenas y los altavoces por separado durante unos cinco segundos. La prueba no envía avisos de alarma.

## Français

Installez l’application locale depuis `/addons/alarms_warnings`. Configurez les zones avec des détecteurs de mouvement, des contacts et des capteurs d’eau, d’incendie ou de gaz. Ces trois derniers restent surveillés après désarmement. Armez toutes les zones, une sélection ou un profil. Définissez les personnes et groupes via `notify.*` et les sirènes ou haut-parleurs en mode unique ou jusqu’à acquittement. Les avertissements vérifient un seuil et une durée, par exemple `> 80°C` pendant `3600` s. Ils peuvent envoyer un push, un e-mail, un message vocal ou couper l’eau. Consultez le journal et les sauvegardes. Installez les cartes dans les paramètres, ajoutez `alarms_warnings:` et redémarrez Core. Testez les appareils et conservez les détecteurs indépendants.

Dans les **Paramètres**, tu peux tester séparément les sirènes et les enceintes pendant environ cinq secondes. Le test n’envoie pas de notification d’alarme.

## Italiano

Installa l’app locale da `/addons/alarms_warnings`. Configura zone, sensori di movimento e contatto, allagamento, incendio e gas. Gli ultimi tre restano attivi anche a sistema disinserito. Inserisci tutte le zone, una selezione o un profilo. Imposta persone e gruppi tramite `notify.*`, con sirena o altoparlanti una volta o fino alla conferma. Gli avvisi confrontano una soglia per una durata, ad esempio `> 80°C` per `3600` s. Le azioni includono push, email, voce e chiusura dell’acqua. Sono disponibili registro e backup. Installa le schede dalle impostazioni, aggiungi `alarms_warnings:` e riavvia Core. Prova i dispositivi e mantieni i rilevatori indipendenti.

Nelle **Impostazioni** puoi provare separatamente le sirene e gli altoparlanti per circa cinque secondi. Il test non invia notifiche di allarme.

## Português

Instale a aplicação local em `/addons/alarms_warnings`. Configure zonas com sensores de movimento, contacto, água, incêndio e gás. Os três últimos continuam ativos com o sistema desativado. Ative todas as zonas, uma seleção ou um perfil. Configure pessoas e grupos com `notify.*`, e sirenes ou altifalantes para tocar uma vez ou até confirmar. Os avisos avaliam um limite e uma duração, por exemplo `> 80°C` durante `3600` s. As ações incluem push, e-mail, voz e corte de água. Consulte o histórico e as cópias de segurança. Instale os cartões nas definições, acrescente `alarms_warnings:` e reinicie o Core. Teste os dispositivos e mantenha os detetores independentes.

Nas **Definições** podes testar as sirenes e os altifalantes separadamente durante cerca de cinco segundos. O teste não envia notificações de alarme.
