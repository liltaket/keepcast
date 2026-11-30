// The few words the dashboard says itself. Everything else (names, states of
// your entities) comes from Home Assistant in your language already.
(() => {
  'use strict';
  const T = {
    en: {
      morning: 'Good morning', afternoon: 'Good afternoon', evening: 'Good evening', night: 'Good night',
      on: 'On', off: 'Off', open: 'Open', closed: 'Closed', opening: 'Opening', closing: 'Closing', locked: 'Locked', unlocked: 'Unlocked',
      home: 'Home', away: 'Away', playing: 'Playing', paused: 'Paused', idle: 'Idle', nothing: 'Nothing playing',
      today: 'Today', tomorrow: 'Tomorrow', allday: 'All day', noevents: 'Nothing planned',
      heat: 'Heating', cool: 'Cooling', heating: 'Heating', cooling: 'Cooling', target: 'Target', unavailable: 'Unavailable',
      reconnecting: 'Reconnecting to Home Assistant…', offline: 'KeepCast is not reachable. Retrying…',
      brightness: 'Brightness', warm: 'Warm', neutral: 'Neutral', cool_white: 'Cool', volume: 'Volume', stop: 'Stop',
      lock: 'Lock', unlock: 'Unlock', hold: 'Hold to unlock', run: 'Run', missing: 'Not found in Home Assistant',
      turn_on: 'Turn on', turn_off: 'Turn off', source: 'Source', done: 'Done', nopicture: 'No picture from this camera',
      partlycloudy: 'Partly cloudy', cloudy: 'Cloudy', sunny: 'Sunny', 'clear-night': 'Clear', rainy: 'Rain', pouring: 'Heavy rain',
      snowy: 'Snow', 'snowy-rainy': 'Sleet', fog: 'Fog', hail: 'Hail', lightning: 'Thunder', 'lightning-rainy': 'Thunderstorm',
      windy: 'Windy', 'windy-variant': 'Windy', exceptional: 'Warning',
    },
    sv: {
      morning: 'God morgon', afternoon: 'God eftermiddag', evening: 'God kväll', night: 'God natt',
      on: 'På', off: 'Av', open: 'Öppen', closed: 'Stängd', opening: 'Öppnar', closing: 'Stänger', locked: 'Låst', unlocked: 'Olåst',
      home: 'Hemma', away: 'Borta', playing: 'Spelar', paused: 'Pausad', idle: 'Inaktiv', nothing: 'Inget spelas',
      today: 'Idag', tomorrow: 'Imorgon', allday: 'Heldag', noevents: 'Inget inplanerat',
      heat: 'Värmer', cool: 'Kyler', heating: 'Värmer', cooling: 'Kyler', target: 'Mål', unavailable: 'Otillgänglig',
      reconnecting: 'Ansluter till Home Assistant igen…', offline: 'KeepCast svarar inte. Försöker igen…',
      brightness: 'Ljusstyrka', warm: 'Varm', neutral: 'Neutral', cool_white: 'Kall', volume: 'Volym', stop: 'Stopp',
      lock: 'Lås', unlock: 'Lås upp', hold: 'Håll in för att låsa upp', run: 'Kör', missing: 'Finns inte i Home Assistant',
      turn_on: 'Slå på', turn_off: 'Stäng av', source: 'Källa', done: 'Klar', nopicture: 'Ingen bild från kameran',
      partlycloudy: 'Halvklart', cloudy: 'Mulet', sunny: 'Soligt', 'clear-night': 'Klart', rainy: 'Regn', pouring: 'Skyfall',
      snowy: 'Snö', 'snowy-rainy': 'Snöblandat regn', fog: 'Dimma', hail: 'Hagel', lightning: 'Åska', 'lightning-rainy': 'Åskregn',
      windy: 'Blåsigt', 'windy-variant': 'Blåsigt', exceptional: 'Varning',
    },
    de: {
      morning: 'Guten Morgen', afternoon: 'Guten Tag', evening: 'Guten Abend', night: 'Gute Nacht',
      on: 'An', off: 'Aus', open: 'Offen', closed: 'Geschlossen', opening: 'Öffnet', closing: 'Schließt', locked: 'Verriegelt', unlocked: 'Entriegelt',
      home: 'Zuhause', away: 'Unterwegs', playing: 'Spielt', paused: 'Pausiert', idle: 'Inaktiv', nothing: 'Nichts läuft',
      today: 'Heute', tomorrow: 'Morgen', allday: 'Ganztägig', noevents: 'Nichts geplant',
      heat: 'Heizen', cool: 'Kühlen', heating: 'Heizt', cooling: 'Kühlt', target: 'Ziel', unavailable: 'Nicht verfügbar',
      reconnecting: 'Verbinde neu mit Home Assistant…', offline: 'KeepCast ist nicht erreichbar. Neuer Versuch…',
      brightness: 'Helligkeit', warm: 'Warm', neutral: 'Neutral', cool_white: 'Kalt', volume: 'Lautstärke', stop: 'Stopp',
      lock: 'Verriegeln', unlock: 'Entriegeln', hold: 'Zum Entriegeln halten', run: 'Ausführen', missing: 'In Home Assistant nicht gefunden',
      turn_on: 'Einschalten', turn_off: 'Ausschalten', source: 'Quelle', done: 'Fertig', nopicture: 'Kein Bild von dieser Kamera',
      partlycloudy: 'Teils bewölkt', cloudy: 'Bewölkt', sunny: 'Sonnig', 'clear-night': 'Klar', rainy: 'Regen', pouring: 'Starkregen',
      snowy: 'Schnee', 'snowy-rainy': 'Schneeregen', fog: 'Nebel', hail: 'Hagel', lightning: 'Gewitter', 'lightning-rainy': 'Gewitterregen',
      windy: 'Windig', 'windy-variant': 'Windig', exceptional: 'Warnung',
    },
  };
  let lang = 'en';
  window.KCText = {
    setLanguage(value) {
      const base = String(value || 'en').toLowerCase().slice(0, 2);
      lang = T[base] ? base : 'en';
    },
    t(key) {
      return (T[lang] && T[lang][key]) ?? T.en[key] ?? key;
    },
  };
})();
