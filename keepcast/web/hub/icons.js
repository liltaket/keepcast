// Line icons drawn for KeepCast on a 24-unit grid. Stroke only, so they take
// the colour of the text around them.
(() => {
  'use strict';
  const P = {
    // Devices
    light: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.8.6 1.1 1.4 1.1 2.2h5c0-.8.3-1.6 1.1-2.2A6 6 0 0 0 12 3z',
    switch: 'M7 6h10a6 6 0 0 1 0 12H7A6 6 0 0 1 7 6zM7 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
    fan: 'M12 12c0-4 1-8 4-8 2.2 0 3 2.4 1.4 4.2C15.6 10.2 12 12 12 12zm0 0c4 0 8 1 8 4 0 2.2-2.4 3-4.2 1.4C13.8 15.6 12 12 12 12zm0 0c0 4-1 8-4 8-2.2 0-3-2.4-1.4-4.2C8.4 13.8 12 12 12 12zm0 0c-4 0-8-1-8-4 0-2.2 2.4-3 4.2-1.4C10.2 8.4 12 12 12 12z',
    cover: 'M4 4h16M5 4v16M19 4v16M5 8h14M5 12h14M5 16h7',
    lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6zM12 14.5v2',
    unlock: 'M7 11V8a5 5 0 0 1 9.6-2M6 11h12v9H6zM12 14.5v2',
    scene: 'M12 3l2.1 5.1L19 9l-3.8 3.4L16.3 18 12 15.3 7.7 18l1.1-5.6L5 9l4.9-.9z',
    script: 'M8 5l11 7-11 7z',
    climate: 'M10 14.5V5a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0zM12 16.5V11',
    speaker: 'M7 3h10v18H7zM12 9a1.5 1.5 0 1 0 0-.01M12 12.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    camera: 'M3 7h4l2-2.5h6L17 7h4v12H3zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
    person: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 21a7.5 7.5 0 0 1 15 0',
    sensor: 'M5 19V9M10 19V5M15 19v-7M20 19v-4',
    button: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    vacuum: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM6 6l2.5 2.5',
    calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
    door: 'M6 3h12v18H6zM14.5 12h.5',
    motion: 'M13 4a1.5 1.5 0 1 0 0 3M10 21l2-6 3 3v4M8 12l3-4 3 2 3 1M11 8l-1 5',
    power: 'M12 3v8M6.3 6.3a8 8 0 1 0 11.4 0',
    generic: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z',
    // Controls
    play: 'M8 5.5v13l11-6.5z',
    pause: 'M8 5h3v14H8zM13 5h3v14h-3z',
    next: 'M6 6l9 6-9 6zM18 6v12',
    prev: 'M18 6l-9 6 9 6zM6 6v12',
    volume: 'M4 9.5h4L13 5v14l-5-4.5H4zM16.5 8.5a5 5 0 0 1 0 7',
    mute: 'M4 9.5h4L13 5v14l-5-4.5H4zM17 9.5l4 5M21 9.5l-4 5',
    plus: 'M12 5v14M5 12h14',
    minus: 'M5 12h14',
    close: 'M6 6l12 12M18 6L6 18',
    up: 'M6 15l6-6 6 6',
    down: 'M6 9l6 6 6-6',
    stop: 'M7 7h10v10H7z',
    home: 'M4 11l8-7 8 7M6 9.5V20h12V9.5',
    away: 'M5 12h11M12 7l5 5-5 5M19 4v16',
    // Weather
    sunny: 'M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM12 2v2.5M12 19.5V22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M2 12h2.5M19.5 12H22M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8',
    'clear-night': 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
    partlycloudy: 'M9 4v1.5M3.8 6.2l1 1M2 11h1.5M12.8 7.2A4 4 0 0 0 5.6 10.4M7 19.5h10.5a3.5 3.5 0 0 0 .2-7 5 5 0 0 0-9.6 1.2A3 3 0 0 0 7 19.5z',
    cloudy: 'M6.5 19h11a4 4 0 0 0 .3-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 6.5 19z',
    rainy: 'M6.5 15h11a4 4 0 0 0 .3-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 6.5 15zM8 18l-1 3M12 18l-1 3M16 18l-1 3',
    pouring: 'M6.5 14h11a4 4 0 0 0 .3-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 6.5 14zM7 16.5l-1.5 4.5M11 16.5l-1.5 4.5M15 16.5l-1.5 4.5M19 16.5l-1.5 4.5',
    snowy: 'M6.5 15h11a4 4 0 0 0 .3-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 6.5 15zM8 18.5h.01M12 20.5h.01M16 18.5h.01M10 22h.01M14 22h.01',
    'snowy-rainy': 'M6.5 15h11a4 4 0 0 0 .3-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 6.5 15zM8 18l-1 3M12.5 19.5h.01M16 18l-1 3',
    fog: 'M4 9h16M3 13h18M5 17h14M8 21h8',
    hail: 'M6.5 15h11a4 4 0 0 0 .3-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 6.5 15zM8 19a1 1 0 1 0 0 .01M12 21a1 1 0 1 0 0 .01M16 19a1 1 0 1 0 0 .01',
    lightning: 'M6.5 14h11a4 4 0 0 0 .3-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 6.5 14zM13 15l-3 4h4l-3 4',
    'lightning-rainy': 'M6.5 14h11a4 4 0 0 0 .3-8 6 6 0 0 0-11.5 1.6A3.3 3.3 0 0 0 6.5 14zM13 15l-3 4h4l-3 4M7 17l-1 3M18 17l-1 3',
    windy: 'M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7',
    'windy-variant': 'M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7',
    exceptional: 'M12 4l9 16H3zM12 10v4M12 17h.01',
  };

  const DOMAIN = {
    light: 'light', switch: 'switch', input_boolean: 'switch', fan: 'fan', cover: 'cover', lock: 'lock',
    scene: 'scene', script: 'script', automation: 'script', climate: 'climate', media_player: 'speaker',
    camera: 'camera', person: 'person', sensor: 'sensor', button: 'button', input_button: 'button',
    vacuum: 'vacuum', calendar: 'calendar', weather: 'cloudy', binary_sensor: 'generic', number: 'sensor',
    input_number: 'sensor', select: 'generic', input_select: 'generic',
  };

  const BINARY = { door: 'door', garage_door: 'door', window: 'door', opening: 'door', motion: 'motion', occupancy: 'motion', presence: 'motion', power: 'power', plug: 'power' };

  function svg(name, extraClass) {
    const d = P[name] ?? P.generic;
    return `<svg class="icon${extraClass ? ` ${extraClass}` : ''}" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  }

  function forEntity(entityId, state) {
    const domain = entityId.slice(0, entityId.indexOf('.'));
    if (domain === 'lock' && state && state.s === 'unlocked') return 'unlock';
    if (domain === 'binary_sensor' || domain === 'sensor') {
      const cls = state && state.a ? state.a.device_class : undefined;
      if (cls && BINARY[cls]) return BINARY[cls];
      if (cls === 'temperature') return 'climate';
    }
    return DOMAIN[domain] ?? 'generic';
  }

  window.KCIcons = { svg, forEntity, has: (name) => name in P };
})();
