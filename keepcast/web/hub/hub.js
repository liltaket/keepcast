// KeepCast dashboard. Plain JavaScript: Nest Hubs have a modest CPU, so the
// page renders with string templates, updates only the widgets an entity
// change touches, and animates with transforms only.
(() => {
  'use strict';
  const BASE = location.pathname.replace(/[^/]*$/, '');
  const api = (path) => `${BASE}api/${path}`;
  const { svg, forEntity } = window.KCIcons;
  const { t, setLanguage } = window.KCText;

  const $ = (selector) => document.querySelector(selector);
  const canvas = $('#canvas');
  const track = $('#track');
  const dots = $('#dots');

  const app = {
    boot: null,
    states: {},
    extras: {},
    effects: { brightness: 100, screensaver: 'none', theme: 'dark' },
    visible: [],
    page: 0,
    lastTouch: Date.now(),
    saverLiftedUntil: 0,
    /** entity id -> Set of widget refresh functions */
    watchers: new Map(),
    refreshers: [],
    tickers: [],
    sse: null,
  };

  // ── Formatting ────────────────────────────────────────────────────────

  let fmt = {};
  function setupFormats(settings) {
    const locale = settings.language || 'en';
    const timeZone = settings.timeZone;
    const hour12 = settings.clock === '12h';
    const make = (options) => {
      try {
        return new Intl.DateTimeFormat(locale, { timeZone, ...options });
      } catch {
        return new Intl.DateTimeFormat('en', options);
      }
    };
    fmt = {
      time: make({ hour: 'numeric', minute: '2-digit', hour12 }),
      timeSec: make({ hour: 'numeric', minute: '2-digit', second: '2-digit', hour12 }),
      date: make({ weekday: 'long', day: 'numeric', month: 'long' }),
      weekday: make({ weekday: 'short' }),
      dayKey: make({ year: 'numeric', month: '2-digit', day: '2-digit' }),
      hour: make({ hour: 'numeric', hourCycle: 'h23' }),
      number: new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }),
      integer: new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }),
    };
  }

  function timeParts(date, seconds) {
    const parts = (seconds ? fmt.timeSec : fmt.time).formatToParts(date);
    let main = '';
    let period = '';
    for (const part of parts) {
      if (part.type === 'dayPeriod') period = part.value;
      else main += part.value;
    }
    return { main: main.trim(), period };
  }

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  function nameOf(id, override) {
    if (override) return override;
    const state = app.states[id];
    return (state && state.a.friendly_name) || id.split('.')[1].replace(/_/g, ' ');
  }

  function domainOf(id) {
    return id.slice(0, id.indexOf('.'));
  }

  function isOn(id) {
    const state = app.states[id];
    if (!state) return false;
    return ['on', 'open', 'opening', 'unlocked', 'playing', 'heat', 'cool', 'heat_cool', 'home', 'cleaning'].includes(state.s);
  }

  function stateText(id) {
    const state = app.states[id];
    if (!state) return t('missing');
    if (state.s === 'unavailable' || state.s === 'unknown') return t('unavailable');
    const domain = domainOf(id);
    if (domain === 'light' && state.s === 'on' && typeof state.a.brightness === 'number') {
      return `${Math.round((state.a.brightness / 255) * 100)} %`;
    }
    if (domain === 'cover' && typeof state.a.current_position === 'number' && state.s === 'open' && state.a.current_position < 100) {
      return `${state.a.current_position} %`;
    }
    if (domain === 'climate' && typeof state.a.current_temperature === 'number') {
      return `${fmt.number.format(state.a.current_temperature)}°`;
    }
    if (domain === 'sensor' || domain === 'number' || domain === 'input_number') {
      const value = Number(state.s);
      const text = Number.isFinite(value) ? fmt.number.format(value) : state.s;
      return state.a.unit_of_measurement ? `${text} ${state.a.unit_of_measurement}` : text;
    }
    if (domain === 'scene' || domain === 'script' || domain === 'button' || domain === 'input_button') return '';
    if (domain === 'person') return state.s === 'home' ? t('home') : state.s === 'not_home' ? t('away') : state.s;
    return t(state.s);
  }

  /** The light's own colour, so an "on" tile glows like the lamp it controls. */
  function tintOf(id) {
    const state = app.states[id];
    if (!state || state.s !== 'on' || domainOf(id) !== 'light') return '';
    const rgb = state.a.rgb_color;
    if (Array.isArray(rgb) && state.a.color_mode !== 'color_temp') {
      const [r, g, b] = rgb;
      // Very pale colours read as white; keep the lamp tone for those.
      if (Math.max(r, g, b) - Math.min(r, g, b) > 40) return `rgb(${r},${g},${b})`;
    }
    const kelvin = state.a.color_temp_kelvin;
    if (typeof kelvin === 'number' && kelvin > 4500) return '#dfe9f2';
    return '';
  }

  // ── Calls ─────────────────────────────────────────────────────────────

  async function call(entityId, service, data) {
    try {
      const response = await fetch(api('call'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ entity_id: entityId, service, data }),
      });
      if (!response.ok) toast(`${nameOf(entityId)}: ${response.status === 403 ? 'not allowed' : 'failed'}`, 3);
    } catch {
      toast(t('offline'), 3);
    }
  }

  /** What a tap does for each kind of entity. */
  function defaultTap(id) {
    const domain = domainOf(id);
    switch (domain) {
      case 'light':
      case 'switch':
      case 'input_boolean':
      case 'fan':
        return () => call(id, 'toggle');
      case 'scene':
        return () => call(id, 'turn_on');
      case 'script':
        return () => call(id, 'turn_on');
      case 'button':
      case 'input_button':
        return () => call(id, 'press');
      case 'automation':
        return () => call(id, 'toggle');
      case 'cover':
        return () => call(id, 'toggle');
      case 'media_player':
        return () => call(id, 'media_play_pause');
      default:
        return () => openSheet(id);
    }
  }

  // ── Touch ─────────────────────────────────────────────────────────────

  /** Tap, long-press and press feedback without fighting page swipes. */
  function pressable(element, onTap, onHold) {
    element.classList.add('pressable');
    let timer = 0;
    let start = null;
    let held = false;
    element.addEventListener('pointerdown', (event) => {
      start = { x: event.clientX, y: event.clientY };
      held = false;
      element.classList.add('pressed');
      if (onHold) {
        timer = setTimeout(() => {
          held = true;
          element.classList.remove('pressed');
          onHold();
        }, 480);
      }
    });
    const cancel = () => {
      clearTimeout(timer);
      element.classList.remove('pressed');
      start = null;
    };
    element.addEventListener('pointermove', (event) => {
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) cancel();
    });
    element.addEventListener('pointerup', () => {
      const wasPressing = start !== null;
      cancel();
      if (wasPressing && !held && !swipe.moved) onTap();
    });
    element.addEventListener('pointercancel', cancel);
    element.addEventListener('pointerleave', cancel);
    element.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  /** A horizontal slider; `onChange` gets 0..1 when released. */
  function slider(element, value, onChange, onMove) {
    element.style.setProperty('--v', String(value));
    const set = (event) => {
      const rect = element.getBoundingClientRect();
      const v = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      element.style.setProperty('--v', String(v));
      if (onMove) onMove(v);
      return v;
    };
    element.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      element.setPointerCapture(event.pointerId);
      element.dataset.dragging = '1';
      set(event);
    });
    element.addEventListener('pointermove', (event) => {
      if (element.dataset.dragging) set(event);
    });
    element.addEventListener('pointerup', (event) => {
      if (!element.dataset.dragging) return;
      delete element.dataset.dragging;
      onChange(set(event));
    });
    element.addEventListener('pointercancel', () => delete element.dataset.dragging);
  }

  // ── Widgets ───────────────────────────────────────────────────────────

  function watch(ids, refresh) {
    for (const id of ids) {
      if (!app.watchers.has(id)) app.watchers.set(id, new Set());
      app.watchers.get(id).add(refresh);
    }
    app.refreshers.push(refresh);
    refresh();
  }

  function sizeOf(widget) {
    const [cols, rows] = String(widget.size || '1x1').split('x').map(Number);
    return { cols, rows };
  }

  const WIDGETS = {
    clock(el, w) {
      el.classList.add('w-clock');
      el.innerHTML = `${w.greeting ? '<div class="clock-greeting"></div>' : ''}<div class="clock-time"></div>${w.date === false ? '' : '<div class="clock-date"></div>'}`;
      const time = el.querySelector('.clock-time');
      const date = el.querySelector('.clock-date');
      const greeting = el.querySelector('.clock-greeting');
      const tick = () => {
        const now = new Date();
        const parts = timeParts(now, w.seconds);
        time.innerHTML = `${esc(parts.main)}${parts.period ? `<small>${esc(parts.period)}</small>` : ''}`;
        if (date) date.textContent = fmt.date.format(now);
        if (greeting) {
          const hour = Number(fmt.hour.format(now));
          greeting.textContent = t(hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : hour < 23 ? 'evening' : 'night');
        }
      };
      app.tickers.push(tick);
      tick();
    },

    weather(el, w) {
      el.classList.add('w-weather');
      const key = `forecast:${w.entity}`;
      const { cols } = sizeOf(w);
      const days = Math.min(w.forecast ?? 4, cols * 2);
      watch([w.entity, `extra:${key}`], () => {
        const state = app.states[w.entity];
        if (!state) {
          el.innerHTML = `<div class="missing-entity">${esc(w.entity || 'weather')}<br>${t('missing')}</div>`;
          return;
        }
        const unit = state.a.temperature_unit || '°';
        const forecast = Array.isArray(app.extras[key]) ? app.extras[key].slice(0, days) : [];
        const temp = typeof state.a.temperature === 'number' ? fmt.integer.format(state.a.temperature) : '–';
        el.innerHTML = `
          <div class="wx-now">${svg(state.s)}<div><div class="wx-temp">${temp}<sup>${esc(unit.replace('°', '°'))}</sup></div>
          <div class="wx-label">${esc(t(state.s))}</div></div></div>
          ${days > 0 && forecast.length ? `<div class="wx-days">${forecast
            .map((day) => `<div class="wx-day"><span>${esc(fmt.weekday.format(new Date(day.datetime)))}</span>${svg(day.condition)}<span><b>${fmt.integer.format(day.temperature)}°</b> ${typeof day.templow === 'number' ? `${fmt.integer.format(day.templow)}°` : ''}</span></div>`)
            .join('')}</div>` : ''}`;
      });
    },

    media(el, w) {
      el.classList.add('w-media', 'card');
      el.innerHTML = `
        <div class="media-art"></div>
        <div class="media-meta"><div class="media-title"></div><div class="media-artist"></div><div class="media-source"></div></div>
        <div class="media-progress"><i></i></div>
        <div class="media-controls">
          <button class="media-btn" data-a="prev" aria-label="Previous">${svg('prev')}</button>
          <button class="media-btn main" data-a="play" aria-label="Play or pause"></button>
          <button class="media-btn" data-a="next" aria-label="Next">${svg('next')}</button>
          ${w.volume === false ? '' : `<div class="media-volume"><button data-a="mute"></button><div class="slider" aria-label="${t('volume')}"><i></i><b></b></div></div>`}
        </div>`;
      const art = el.querySelector('.media-art');
      const title = el.querySelector('.media-title');
      const artist = el.querySelector('.media-artist');
      const source = el.querySelector('.media-source');
      const bar = el.querySelector('.media-progress i');
      const play = el.querySelector('[data-a="play"]');
      const mute = el.querySelector('[data-a="mute"]');
      const volume = el.querySelector('.slider');
      pressable(el.querySelector('[data-a="prev"]'), () => call(w.entity, 'media_previous_track'));
      pressable(el.querySelector('[data-a="next"]'), () => call(w.entity, 'media_next_track'));
      pressable(play, () => call(w.entity, 'media_play_pause'));
      if (mute) pressable(mute, () => call(w.entity, 'volume_mute', { is_volume_muted: !(app.states[w.entity]?.a.is_volume_muted) }));
      if (volume) slider(volume, 0, (v) => call(w.entity, 'volume_set', { volume_level: Math.round(v * 100) / 100 }));
      pressable(art, () => openSheet(w.entity), () => openSheet(w.entity));
      let lastPicture = '';
      watch([w.entity], () => {
        const state = app.states[w.entity];
        const active = state && ['playing', 'paused', 'buffering', 'on'].includes(state.s) && state.a.media_title;
        el.classList.toggle('idle', !active);
        title.textContent = active ? state.a.media_title : t('nothing');
        artist.textContent = active ? [state.a.media_artist, state.a.media_album_name].filter(Boolean).join(' – ') : nameOf(w.entity);
        source.textContent = active ? state.a.source || state.a.app_name || '' : '';
        play.innerHTML = svg(state && state.s === 'playing' ? 'pause' : 'play');
        if (mute) mute.innerHTML = svg(state && state.a.is_volume_muted ? 'mute' : 'volume');
        if (volume && !volume.dataset.dragging && typeof state?.a.volume_level === 'number') volume.style.setProperty('--v', String(state.a.volume_level));
        const picture = active && state.p ? BASE + state.p : '';
        if (picture !== lastPicture) {
          lastPicture = picture;
          art.style.backgroundImage = picture ? `url("${picture}")` : '';
          art.innerHTML = picture ? '' : svg('speaker');
          if (picture) paletteFrom(picture).then((palette) => picture === lastPicture && applyPalette(el, palette)).catch(() => picture === lastPicture && applyPalette(el, null));
          else applyPalette(el, null);
        }
      });
      app.tickers.push(() => {
        const state = app.states[w.entity];
        if (!state || !state.a.media_duration) {
          bar.style.transform = 'scaleX(0)';
          return;
        }
        let position = Number(state.a.media_position) || 0;
        if (state.s === 'playing' && state.a.media_position_updated_at) {
          position += (Date.now() - Date.parse(state.a.media_position_updated_at)) / 1000;
        }
        bar.style.transform = `scaleX(${Math.min(1, Math.max(0, position / state.a.media_duration))})`;
      });
    },

    entity(el, w) {
      el.classList.add('w-entity', 'card');
      const tap = w.tap === 'none' ? () => {} : w.tap === 'details' ? () => openSheet(w.entity) : w.tap === 'toggle' ? () => call(w.entity, 'toggle') : defaultTap(w.entity);
      pressable(el, tap, () => openSheet(w.entity));
      watch([w.entity], () => {
        const state = app.states[w.entity];
        const on = isOn(w.entity);
        el.classList.toggle('on', on);
        el.classList.toggle('unavailable', !state || state.s === 'unavailable');
        el.style.setProperty('--tint', tintOf(w.entity) || '');
        if (!tintOf(w.entity)) el.style.removeProperty('--tint');
        const icon = w.icon ? `<span class="emoji">${esc(w.icon)}</span>` : svg(forEntity(w.entity, state));
        el.innerHTML = `<div class="tile-icon">${icon}</div><div><div class="tile-name">${esc(nameOf(w.entity, w.name))}</div><div class="tile-state">${esc(stateText(w.entity))}</div></div>`;
      });
    },

    buttons(el, w) {
      el.classList.add('w-buttons');
      const { cols, rows } = sizeOf(w);
      const refs = w.entities.map((ref) => (typeof ref === 'string' ? { entity: ref } : ref));
      const columns = w.columns || Math.max(1, Math.min(refs.length, cols));
      el.style.gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
      const lines = Math.ceil(refs.length / columns);
      el.style.gridTemplateRows = `repeat(${lines}, minmax(0, 1fr))`;
      void rows;
      for (const ref of refs) {
        const button = document.createElement('button');
        button.className = 'btn';
        el.append(button);
        const tap = defaultTap(ref.entity);
        pressable(
          button,
          () => {
            tap();
            const domain = domainOf(ref.entity);
            if (domain === 'scene' || domain === 'script' || domain.endsWith('button')) {
              button.classList.remove('flash');
              void button.offsetWidth;
              button.classList.add('flash');
            }
          },
          () => openSheet(ref.entity),
        );
        watch([ref.entity], () => {
          const state = app.states[ref.entity];
          const domain = domainOf(ref.entity);
          button.classList.toggle('on', domain !== 'scene' && domain !== 'script' && isOn(ref.entity));
          button.classList.toggle('unavailable', !state || state.s === 'unavailable');
          const tint = tintOf(ref.entity);
          if (tint) button.style.setProperty('--tint', tint);
          else button.style.removeProperty('--tint');
          const icon = ref.icon ? `<span class="emoji">${esc(ref.icon)}</span>` : svg(forEntity(ref.entity, state));
          button.innerHTML = `<div class="tile-icon">${icon}</div><span>${esc(nameOf(ref.entity, ref.name))}</span>`;
        });
      }
    },

    sensors(el, w) {
      el.classList.add('w-sensors');
      const refs = w.entities.map((ref) => (typeof ref === 'string' ? { entity: ref } : ref));
      watch(
        refs.map((r) => r.entity),
        () => {
          el.innerHTML = refs
            .map((ref) => {
              const state = app.states[ref.entity];
              const number = state ? Number(state.s) : NaN;
              const value = !state ? '–' : Number.isFinite(number) ? fmt.number.format(number) : t(state.s);
              const unit = state && state.a.unit_of_measurement ? `<small>${esc(state.a.unit_of_measurement)}</small>` : '';
              return `<div class="reading"><div class="reading-label">${esc(nameOf(ref.entity, ref.name))}</div><div class="reading-value">${esc(value)}${unit}</div></div>`;
            })
            .join('');
        },
      );
    },

    camera(el, w) {
      el.classList.add('w-camera', 'card');
      if (w.fit) el.style.setProperty('--fit', w.fit);
      el.innerHTML = `<img alt="" /><p class="cam-missing" hidden>${svg('camera')}<span></span></p><span class="cam-name"></span>`;
      const img = el.querySelector('img');
      const missing = el.querySelector('.cam-missing');
      const label = el.querySelector('.cam-name');
      let loading = false;
      let shown = false;
      const load = () => {
        if (loading || document.hidden || !isPageVisible(el)) return;
        loading = true;
        const next = new Image();
        next.onload = next.onerror = () => {
          loading = false;
          if (next.naturalWidth) {
            img.src = next.src;
            shown = true;
          }
          missing.hidden = shown;
          missing.querySelector('span').textContent = t('nopicture');
        };
        next.src = `${api(`image/${encodeURIComponent(w.entity)}`)}?t=${Date.now()}`;
      };
      watch([w.entity], () => {
        label.textContent = nameOf(w.entity, w.title);
      });
      load();
      const every = Math.max(1, w.refresh || 5);
      let since = 0;
      app.tickers.push(() => {
        since += 1;
        if (since >= every) {
          since = 0;
          load();
        }
      });
      el.addEventListener('kc-visible', load);
      pressable(el, () => showCamera(w.entity, 0));
    },

    climate(el, w) {
      el.classList.add('w-climate', 'card');
      let pending = null;
      let timer = 0;
      watch([w.entity], () => {
        const state = app.states[w.entity];
        if (!state) {
          el.innerHTML = `<div class="missing-entity">${esc(w.entity)}<br>${t('missing')}</div>`;
          return;
        }
        const target = pending ?? state.a.temperature;
        const action = state.a.hvac_action;
        el.innerHTML = `
          <div><div class="tile-name">${esc(nameOf(w.entity, w.title))}</div>
          <div class="clim-now">${typeof state.a.current_temperature === 'number' ? fmt.number.format(state.a.current_temperature) : '–'}<small>°</small></div>
          <div class="clim-action ${action === 'heating' || action === 'cooling' ? 'active' : ''}">${esc(t(action || state.s))}</div></div>
          ${typeof target === 'number' ? `<div class="clim-target"><button class="round" data-d="-1">${svg('minus')}</button><output>${fmt.number.format(target)}°</output><button class="round" data-d="1">${svg('plus')}</button></div>` : ''}`;
        for (const button of el.querySelectorAll('[data-d]')) {
          pressable(button, () => {
            const step = state.a.target_temp_step || 0.5;
            const base = pending ?? state.a.temperature;
            pending = Math.min(state.a.max_temp ?? 35, Math.max(state.a.min_temp ?? 5, Math.round((base + step * Number(button.dataset.d)) * 10) / 10));
            el.querySelector('output').textContent = `${fmt.number.format(pending)}°`;
            clearTimeout(timer);
            timer = setTimeout(() => {
              const value = pending;
              pending = null;
              call(w.entity, 'set_temperature', { temperature: value });
            }, 900);
          });
        }
      });
    },

    calendar(el, w) {
      el.classList.add('w-calendar', 'card');
      const key = `calendar:${w.days ?? 3}:${[...w.entities].sort().join(',')}`;
      watch([`extra:${key}`], () => {
        const events = Array.isArray(app.extras[key]) ? app.extras[key] : [];
        const today = fmt.dayKey.format(new Date());
        const tomorrow = fmt.dayKey.format(new Date(Date.now() + 86_400_000));
        const groups = new Map();
        for (const event of events) {
          const allDay = /^\d{4}-\d{2}-\d{2}$/.test(String(event.start));
          const start = allDay ? new Date(`${event.start}T12:00:00`) : new Date(event.start);
          const end = event.end ? new Date(event.end) : start;
          if (!allDay && end < new Date()) continue;
          const day = fmt.dayKey.format(start);
          if (!groups.has(day)) groups.set(day, { start, items: [] });
          groups.get(day).items.push({ allDay, start, summary: event.summary });
        }
        if (!groups.size) {
          el.innerHTML = `${w.title ? `<p class="w-title">${esc(w.title)}</p>` : ''}<p class="cal-empty">${t('noevents')}</p>`;
          return;
        }
        el.innerHTML =
          (w.title ? `<p class="w-title">${esc(w.title)}</p>` : '') +
          [...groups.entries()]
            .map(([day, group]) => {
              const label = day === today ? t('today') : day === tomorrow ? t('tomorrow') : fmt.date.format(group.start);
              return `<div class="cal-day">${esc(label)}</div>${group.items
                .map((item) => `<div class="cal-event"><time>${item.allDay ? t('allday') : esc(timeParts(item.start).main)}</time><span>${esc(item.summary)}</span></div>`)
                .join('')}`;
            })
            .join('');
      });
    },

    people(el, w) {
      el.classList.add('w-people');
      const ids = w.entities || [];
      watch(ids, () => {
        el.innerHTML = ids
          .map((id) => {
            const state = app.states[id];
            const home = state && state.s === 'home';
            const name = nameOf(id);
            const picture = state && state.p ? `style="background-image:url('${BASE + state.p}')"` : '';
            return `<div class="person ${home ? 'home' : 'away'}"><div class="avatar" ${picture}>${picture ? '' : esc(name.slice(0, 1).toUpperCase())}</div><span>${esc(name)}</span></div>`;
          })
          .join('');
      });
    },

    text(el, w) {
      el.classList.add('w-text');
      if (w.title) el.classList.add('card');
      if (w.font) el.dataset.font = w.font;
      if (w.align) el.dataset.align = w.align;
      const key = window.KCTemplateKey(w.template);
      watch([`extra:${key}`], () => {
        const raw = app.extras[key];
        const text = typeof raw === 'string' ? raw : '';
        const html = esc(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
        el.innerHTML = `${w.title ? `<p class="w-title">${esc(w.title)}</p>` : ''}<div>${html}</div>`;
      });
    },

    spacer() {},
  };

  // Server-side keys for templates are hashes; the bootstrap tells us which
  // key belongs to which template so no hashing is needed here.
  window.KCTemplateKey = (template) => app.templateKeys?.[template] ?? '';

  // ── Artwork colours ───────────────────────────────────────────────────

  const paletteCache = new Map();
  function paletteFrom(url) {
    if (paletteCache.has(url)) return Promise.resolve(paletteCache.get(url));
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        try {
          const size = 24;
          const c = document.createElement('canvas');
          c.width = size;
          c.height = size;
          const ctx = c.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(img, 0, 0, size, size);
          const data = ctx.getImageData(0, 0, size, size).data;
          // Weighted by saturation, so a colourful cover gives a colourful
          // card and a grey one stays calm.
          let r = 0, g = 0, b = 0, weight = 0, dr = 0, dg = 0, db = 0, dark = 0;
          for (let i = 0; i < data.length; i += 4) {
            const R = data[i], G = data[i + 1], B = data[i + 2];
            const max = Math.max(R, G, B), min = Math.min(R, G, B);
            const sat = max === 0 ? 0 : (max - min) / max;
            const wgt = 0.15 + sat * sat;
            r += R * wgt; g += G * wgt; b += B * wgt; weight += wgt;
            if (max < 110) { dr += R; dg += G; db += B; dark += 1; }
          }
          const main = [r / weight, g / weight, b / weight];
          const deep = dark ? [dr / dark, dg / dark, db / dark] : main.map((v) => v * 0.45);
          const palette = { main, deep };
          paletteCache.set(url, palette);
          resolve(palette);
        } catch (error) {
          reject(error);
        }
      };
      img.onerror = reject;
      img.src = url;
    });
  }

  function mix(color, target, amount) {
    return color.map((v, i) => Math.round(v + (target[i] - v) * amount));
  }

  function luminance([r, g, b]) {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  }

  function applyPalette(el, palette) {
    if (!palette) {
      for (const name of ['--art-1', '--art-2', '--art-ink', '--art-ink-2']) el.style.removeProperty(name);
      return;
    }
    // Keep it dark enough for white text and calm enough for a bedroom.
    const a = mix(palette.main, [18, 20, 22], 0.45);
    const b = mix(palette.deep, [10, 12, 14], 0.35);
    const rgb = (c) => `rgb(${c.join(',')})`;
    const light = luminance(a) > 0.32;
    el.style.setProperty('--art-1', rgb(a));
    el.style.setProperty('--art-2', rgb(b));
    el.style.setProperty('--art-ink', light ? '#15191b' : '#f4f2ec');
    el.style.setProperty('--art-ink-2', light ? 'rgba(21,25,27,.7)' : 'rgba(244,242,236,.72)');
  }

  // ── Details sheet ─────────────────────────────────────────────────────

  const sheetLayer = $('#sheet-layer');
  const sheet = $('#sheet');
  let sheetEntity = null;

  function closeSheet() {
    sheetLayer.hidden = true;
    sheetEntity = null;
  }
  $('#sheet-scrim').addEventListener('click', closeSheet);

  function openSheet(id) {
    sheetEntity = id;
    renderSheet();
    sheetLayer.hidden = false;
  }

  function renderSheet() {
    const id = sheetEntity;
    if (!id) return;
    const state = app.states[id];
    const domain = domainOf(id);
    const head = `<div class="sheet-head"><div class="tile-icon ${isOn(id) ? 'on' : ''}">${svg(forEntity(id, state))}</div><div style="flex:1"><h2>${esc(nameOf(id))}</h2><p>${esc(stateText(id))}</p></div><button class="round" data-close>${svg('close')}</button></div>`;
    let body = '';
    if (!state) body = `<p>${t('missing')}</p>`;
    else if (domain === 'light') {
      const modes = state.a.supported_color_modes || [];
      const temp = modes.includes('color_temp');
      body = `<div class="sheet-row"><label>${t('brightness')}</label><div class="slider" data-s="brightness"><i></i><b></b></div></div>
        ${temp ? `<div class="sheet-row"><label></label>${[[2700, 'warm'], [4000, 'neutral'], [6000, 'cool_white']].map(([k, label]) => {
          const current = state.s === 'on' && state.a.color_mode === 'color_temp' ? state.a.color_temp_kelvin : 0;
          const nearest = current && [2700, 4000, 6000].reduce((a, b) => (Math.abs(b - current) < Math.abs(a - current) ? b : a));
          return `<button class="chip wide ${nearest === k ? 'active' : ''}" data-k="${k}">${t(label)}</button>`;
        }).join('')}</div>` : ''}
        <div class="sheet-row"><button class="chip wide ${state.s === 'on' ? 'active' : ''}" data-svc="toggle">${state.s === 'on' ? t('turn_off') : t('turn_on')}</button></div>`;
    } else if (domain === 'cover') {
      body = `<div class="sheet-row"><button class="chip wide" data-svc="open_cover">${svg('up')}</button><button class="chip wide" data-svc="stop_cover">${t('stop')}</button><button class="chip wide" data-svc="close_cover">${svg('down')}</button></div>
        ${typeof state.a.current_position === 'number' ? `<div class="sheet-row"><label>%</label><div class="slider" data-s="position"><i></i><b></b></div></div>` : ''}`;
    } else if (domain === 'lock') {
      body = state.s === 'locked'
        ? `<div class="sheet-row"><button class="chip wide hold" data-hold="unlock"><i></i>${t('hold')}</button></div>`
        : `<div class="sheet-row"><button class="chip wide active" data-svc="lock">${t('lock')}</button></div>`;
    } else if (domain === 'media_player') {
      const sources = state.a.source_list || [];
      body = `<div class="sheet-row"><label>${t('volume')}</label><div class="slider" data-s="volume"><i></i><b></b></div></div>
        ${sources.length ? `<div class="sheet-row" style="flex-wrap:wrap">${sources.slice(0, 8).map((s) => `<button class="chip ${s === state.a.source ? 'active' : ''}" data-source="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : ''}
        <div class="sheet-row"><button class="chip wide" data-svc="${state.s === 'off' ? 'turn_on' : 'turn_off'}">${state.s === 'off' ? t('turn_on') : t('turn_off')}</button></div>`;
    } else if (['switch', 'input_boolean', 'fan', 'automation'].includes(domain)) {
      body = `<div class="sheet-row"><button class="chip wide ${isOn(id) ? 'active' : ''}" data-svc="toggle">${isOn(id) ? t('turn_off') : t('turn_on')}</button></div>`;
    } else if (['scene', 'script'].includes(domain)) {
      body = `<div class="sheet-row"><button class="chip wide active" data-svc="turn_on">${t('run')}</button></div>`;
    } else if (domain === 'climate') {
      body = `<div class="sheet-row"><button class="round" data-temp="-1">${svg('minus')}</button><output style="font-size:40px;flex:1;text-align:center">${fmt.number.format(state.a.temperature ?? 0)}°</output><button class="round" data-temp="1">${svg('plus')}</button></div>`;
    }
    sheet.innerHTML = head + body;

    for (const close of sheet.querySelectorAll('[data-close]')) pressable(close, closeSheet);
    for (const button of sheet.querySelectorAll('[data-svc]')) pressable(button, () => call(id, button.dataset.svc));
    for (const button of sheet.querySelectorAll('[data-k]')) pressable(button, () => call(id, 'turn_on', { color_temp_kelvin: Number(button.dataset.k) }));
    for (const button of sheet.querySelectorAll('[data-source]')) pressable(button, () => call(id, 'select_source', { source: button.dataset.source }));
    for (const button of sheet.querySelectorAll('[data-temp]')) {
      pressable(button, () => {
        const step = state.a.target_temp_step || 0.5;
        call(id, 'set_temperature', { temperature: Math.round(((state.a.temperature ?? 20) + step * Number(button.dataset.temp)) * 10) / 10 });
      });
    }
    const hold = sheet.querySelector('[data-hold]');
    if (hold) {
      let timer = 0;
      hold.addEventListener('pointerdown', () => {
        hold.classList.add('holding');
        timer = setTimeout(() => call(id, hold.dataset.hold), 900);
      });
      const stop = () => {
        hold.classList.remove('holding');
        clearTimeout(timer);
      };
      hold.addEventListener('pointerup', stop);
      hold.addEventListener('pointerleave', stop);
      hold.addEventListener('pointercancel', stop);
    }
    const s = sheet.querySelector('[data-s]');
    if (s) {
      const kind = s.dataset.s;
      const value = kind === 'brightness' ? (state.s === 'on' ? (state.a.brightness ?? 255) / 255 : 0) : kind === 'position' ? (state.a.current_position ?? 0) / 100 : state.a.volume_level ?? 0;
      slider(s, value, (v) => {
        if (kind === 'brightness') call(id, v < 0.01 ? 'turn_off' : 'turn_on', v < 0.01 ? undefined : { brightness_pct: Math.max(1, Math.round(v * 100)) });
        else if (kind === 'position') call(id, 'set_cover_position', { position: Math.round(v * 100) });
        else call(id, 'volume_set', { volume_level: Math.round(v * 100) / 100 });
      });
    }
  }

  // ── Pages ─────────────────────────────────────────────────────────────

  function visiblePages() {
    const pages = app.boot.layout.pages;
    const visible = pages.filter((p) => app.visible.includes(p.id));
    return visible.length ? visible : pages.slice(0, 1);
  }

  function render() {
    app.watchers.clear();
    app.refreshers = [];
    app.tickers = [];
    track.innerHTML = '';
    const pages = visiblePages();
    for (const page of pages) {
      const [cols, rows] = String(page.grid || '4x3').split('x').map(Number);
      const el = document.createElement('section');
      el.className = 'page';
      el.dataset.page = page.id;
      el.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
      el.style.gridTemplateRows = `repeat(${rows}, minmax(0, 1fr))`;
      for (const widget of page.widgets) {
        const { cols: c, rows: r } = sizeOf(widget);
        const box = document.createElement('div');
        box.className = 'w';
        box.style.gridColumn = `span ${Math.min(c, cols)}`;
        box.style.gridRow = `span ${Math.min(r, rows)}`;
        box.style.setProperty('--rows', String(r));
        box.dataset.cols = String(c);
        box.dataset.rows = String(r);
        el.append(box);
        try {
          (WIDGETS[widget.type] || WIDGETS.spacer)(box, widget);
        } catch (error) {
          box.className = 'w missing-entity';
          box.textContent = `${widget.type}: ${error.message}`;
        }
      }
      track.append(el);
    }
    dots.innerHTML = pages.length > 1 ? pages.map((p, i) => `<button aria-label="${esc(p.name || p.id)}" data-i="${i}"></button>`).join('') : '';
    for (const dot of dots.querySelectorAll('button')) dot.addEventListener('click', () => goTo(Number(dot.dataset.i)));
    app.page = Math.min(app.page, pages.length - 1);
    goTo(app.page, false);
  }

  function pageWidth() {
    return parseFloat(canvas.style.getPropertyValue('--W')) || 1024;
  }

  function goTo(index, animate = true) {
    const pages = visiblePages();
    app.page = Math.max(0, Math.min(index, pages.length - 1));
    track.classList.toggle('animate', animate);
    track.style.transform = `translateX(${-app.page * pageWidth()}px)`;
    for (const dot of dots.querySelectorAll('button')) dot.setAttribute('aria-current', String(Number(dot.dataset.i) === app.page));
    const current = track.children[app.page];
    if (current) for (const camera of current.querySelectorAll('.w-camera')) camera.dispatchEvent(new Event('kc-visible'));
  }

  function goToId(id) {
    const index = visiblePages().findIndex((p) => p.id === id);
    if (index >= 0) goTo(index);
  }

  function isPageVisible(el) {
    const page = el.closest('.page');
    return page && track.children[app.page] === page;
  }

  // Swipe between pages.
  const swipe = { x: 0, y: 0, active: false, moved: false, decided: false };
  $('#pager').addEventListener('pointerdown', (event) => {
    if (event.target.closest('.slider')) return;
    Object.assign(swipe, { x: event.clientX, y: event.clientY, active: true, moved: false, decided: false });
  });
  $('#pager').addEventListener('pointermove', (event) => {
    if (!swipe.active) return;
    const dx = event.clientX - swipe.x;
    const dy = event.clientY - swipe.y;
    if (!swipe.decided && Math.hypot(dx, dy) > 14) {
      swipe.decided = true;
      swipe.moved = Math.abs(dx) > Math.abs(dy) && visiblePages().length > 1;
    }
    if (swipe.moved) {
      track.classList.remove('animate');
      const zoom = Number(canvas.dataset.zoom || 1);
      track.style.transform = `translateX(${-app.page * pageWidth() + dx / zoom}px)`;
    }
  });
  const endSwipe = (event) => {
    if (!swipe.active) return;
    swipe.active = false;
    if (!swipe.moved) return;
    const zoom = Number(canvas.dataset.zoom || 1);
    const dx = (event.clientX - swipe.x) / zoom;
    if (dx < -70) goTo(app.page + 1);
    else if (dx > 70) goTo(app.page - 1);
    else goTo(app.page);
    setTimeout(() => (swipe.moved = false), 50);
  };
  $('#pager').addEventListener('pointerup', endSwipe);
  $('#pager').addEventListener('pointercancel', endSwipe);

  // ── Effects: brightness, screensaver, theme ───────────────────────────

  const saver = $('#saver');
  function applyEffects() {
    const e = app.effects;
    const theme = e.theme === 'light' ? 'light' : 'dark';
    canvas.dataset.theme = theme;
    const brightness = Math.max(0, Math.min(100, e.brightness ?? 100));
    $('#dim').style.opacity = String(brightness >= 100 ? 0 : brightness <= 0 ? 1 : (1 - brightness / 100) * 0.92);
    const wantSaver = e.screensaver && e.screensaver !== 'none' && Date.now() > app.saverLiftedUntil;
    saver.hidden = !wantSaver;
    saver.classList.toggle('black', e.screensaver === 'black');
    if (wantSaver) tickSaver();
  }

  function tickSaver() {
    if (saver.hidden) return;
    const now = new Date();
    $('#saver-time').textContent = timeParts(now).main;
    $('#saver-date').textContent = fmt.date.format(now);
    // Wander a little every minute so nothing burns in.
    const minute = Math.floor(now.getTime() / 60_000);
    const clock = $('#saver-clock');
    if (clock.dataset.minute !== String(minute)) {
      clock.dataset.minute = String(minute);
      const w = pageWidth();
      const h = parseFloat(canvas.style.getPropertyValue('--H')) || 600;
      const x = 0.25 + ((minute * 37) % 50) / 100;
      const y = 0.3 + ((minute * 53) % 40) / 100;
      clock.style.left = `${x * w - clock.offsetWidth / 2}px`;
      clock.style.top = `${y * h - clock.offsetHeight / 2}px`;
    }
  }

  saver.addEventListener('pointerdown', () => {
    app.saverLiftedUntil = Date.now() + 60_000;
    applyEffects();
  });

  // ── Toasts and camera pop-ups ─────────────────────────────────────────

  let toastTimer = 0;
  function toast(text, seconds = 6) {
    const el = $('#toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), seconds * 1000);
  }

  const cameraLayer = $('#camera-layer');
  let cameraTimer = 0;
  let cameraRefresh = 0;
  function showCamera(entity, seconds) {
    const img = $('#camera-full');
    const load = () => (img.src = `${api(`image/${encodeURIComponent(entity)}`)}?t=${Date.now()}`);
    load();
    $('#camera-name').textContent = nameOf(entity);
    cameraLayer.hidden = false;
    app.saverLiftedUntil = Date.now() + (seconds || 60) * 1000;
    applyEffects();
    clearInterval(cameraRefresh);
    cameraRefresh = setInterval(load, 1500);
    clearTimeout(cameraTimer);
    const ring = $('#camera-ring');
    ring.style.transition = 'none';
    ring.style.strokeDashoffset = '0';
    if (seconds) {
      void ring.getBoundingClientRect();
      ring.style.transition = `stroke-dashoffset ${seconds}s linear`;
      ring.style.strokeDashoffset = '132';
      cameraTimer = setTimeout(hideCamera, seconds * 1000);
    }
  }
  function hideCamera() {
    cameraLayer.hidden = true;
    clearInterval(cameraRefresh);
    clearTimeout(cameraTimer);
    $('#camera-full').removeAttribute('src');
  }
  $('#camera-close').addEventListener('click', hideCamera);

  // ── Data ──────────────────────────────────────────────────────────────

  function refreshEntity(id) {
    const set = app.watchers.get(id);
    if (set) for (const refresh of set) refresh();
    if (sheetEntity === id && !sheet.querySelector('[data-dragging]')) renderSheet();
  }

  function setLink(problem) {
    const el = $('#link');
    el.hidden = !problem;
    if (problem) el.textContent = problem;
  }

  async function loadBootstrap() {
    const response = await fetch(api('bootstrap'), { cache: 'no-store' });
    if (!response.ok) throw new Error(`bootstrap ${response.status}`);
    const boot = await response.json();
    app.boot = boot;
    app.states = boot.states || {};
    app.extras = boot.extras || {};
    app.effects = boot.effects || app.effects;
    app.visible = boot.visible || [];
    app.templateKeys = boot.templateKeys || {};
    setLanguage(boot.settings.language);
    document.documentElement.lang = boot.settings.language || 'en';
    setupFormats(boot.settings);
    render();
    applyEffects();
    setLink(boot.connected ? '' : t('reconnecting'));
    $('#boot').classList.add('gone');
  }

  function connect() {
    if (app.sse) app.sse.close();
    const sse = new EventSource(api('events'));
    app.sse = sse;
    sse.addEventListener('state', (event) => {
      const { id, state } = JSON.parse(event.data);
      app.states[id] = state;
      refreshEntity(id);
    });
    sse.addEventListener('extra', (event) => {
      const { key, value } = JSON.parse(event.data);
      app.extras[key] = value;
      refreshEntity(`extra:${key}`);
    });
    sse.addEventListener('effects', (event) => {
      app.effects = JSON.parse(event.data);
      applyEffects();
    });
    sse.addEventListener('pages', (event) => {
      const currentId = visiblePages()[app.page]?.id;
      app.visible = JSON.parse(event.data);
      render();
      if (currentId) goToId(currentId);
    });
    sse.addEventListener('layout', () => {
      loadBootstrap().catch(() => undefined);
    });
    sse.addEventListener('hello', () => {
      // A reconnect may have missed changes: start from a fresh snapshot.
      if (app.connectedOnce) loadBootstrap().catch(() => undefined);
      app.connectedOnce = true;
      setLink('');
    });
    sse.addEventListener('command', (event) => {
      const command = JSON.parse(event.data);
      switch (command.action) {
        case 'page':
          app.saverLiftedUntil = Date.now() + 60_000;
          applyEffects();
          goToId(command.page);
          app.lastTouch = Date.now();
          break;
        case 'reload':
          location.reload();
          break;
        case 'message':
          toast(command.text, command.seconds || 8);
          break;
        case 'camera':
          showCamera(command.entity, command.seconds || 30);
          break;
        default:
          break;
      }
    });
    sse.onerror = () => setLink(t('offline'));
  }

  // ── Timers ────────────────────────────────────────────────────────────

  let frames = 0;
  const countFrames = () => {
    frames += 1;
    requestAnimationFrame(countFrames);
  };
  requestAnimationFrame(countFrames);

  setInterval(() => {
    for (const tick of app.tickers) {
      try {
        tick();
      } catch {
        // One broken widget must not stop the clock.
      }
    }
    tickSaver();
    if (app.effects.screensaver !== 'none' && saver.hidden && Date.now() > app.saverLiftedUntil) applyEffects();
    const idle = app.boot?.settings.idle_return;
    if (idle && app.page !== 0 && Date.now() - app.lastTouch > idle * 1000 && sheetLayer.hidden) goTo(0);
    if (idle && !sheetLayer.hidden && Date.now() - app.lastTouch > idle * 1000) closeSheet();
  }, 1000);

  let lastPingFrames = 0;
  let lastPingAt = performance.now();
  async function ping() {
    const now = performance.now();
    const fps = Math.round(((frames - lastPingFrames) * 1000) / (now - lastPingAt));
    lastPingFrames = frames;
    lastPingAt = now;
    try {
      const response = await fetch(api('ping'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ page: visiblePages()[app.page]?.id, width: innerWidth, height: innerHeight, fps }),
      });
      if (response.ok) {
        const body = await response.json();
        setLink(body.connected ? '' : t('reconnecting'));
      } else if (response.status === 404) {
        setLink('This screen was removed from KeepCast.');
      }
    } catch {
      setLink(t('offline'));
    }
  }

  document.addEventListener('pointerdown', () => (app.lastTouch = Date.now()), true);

  // ── Fit to the screen ─────────────────────────────────────────────────

  function fit() {
    const zoom = Math.min(innerHeight / 600, innerWidth / 1024) || 1;
    canvas.dataset.zoom = String(zoom);
    canvas.style.setProperty('--W', `${Math.floor(innerWidth / zoom)}px`);
    canvas.style.setProperty('--H', `${Math.floor(innerHeight / zoom)}px`);
    canvas.style.zoom = String(zoom);
    if (app.boot) goTo(app.page, false);
  }
  addEventListener('resize', fit);
  fit();

  // ── Start ─────────────────────────────────────────────────────────────

  async function start() {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await loadBootstrap();
        break;
      } catch {
        $('#boot p').textContent = attempt > 2 ? t('offline') : 'KeepCast';
        await new Promise((resolve) => setTimeout(resolve, Math.min(10_000, 1000 * 2 ** attempt)));
      }
    }
    connect();
    ping();
    setInterval(ping, 10_000);
  }
  start();
})();
