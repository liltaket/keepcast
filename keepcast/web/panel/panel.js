// KeepCast panel inside Home Assistant.
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const STATE_LABEL = {
    showing: 'Showing', loading: 'Loading', starting: 'Starting', yielding: 'Stepped aside', waiting: 'Waiting',
    offline: 'Offline', error: 'Problem', paused: 'Paused',
  };

  let overview = null;
  let editing = null; // id of the screen card being edited, to avoid re-rendering under the cursor
  let layoutDirty = false;

  async function request(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      headers: options.body ? { 'content-type': 'application/json' } : {},
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok && !body.errors) throw new Error(body.error || `${response.status}`);
    return body;
  }

  let toastTimer = 0;
  function toast(text) {
    const el = $('#toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = true), 3500);
  }

  // ── Tabs ──
  for (const tab of document.querySelectorAll('[data-tab]')) {
    tab.addEventListener('click', () => showTab(tab.dataset.tab));
  }
  function showTab(name) {
    for (const tab of document.querySelectorAll('[data-tab]')) tab.setAttribute('aria-selected', String(tab.dataset.tab === name));
    for (const section of document.querySelectorAll('.tab')) section.hidden = section.id !== `tab-${name}`;
    if (name === 'file') loadFile();
    if (name === 'layout') loadLayout();
    try {
      localStorage.setItem('keepcast-tab', name);
    } catch {
      // Private mode.
    }
  }

  // ── Screens ──
  function since(ms) {
    if (!ms) return '';
    const s = Math.round((Date.now() - ms) / 1000);
    return s < 60 ? `${s} s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
  }

  function renderHealth() {
    const o = overview;
    $('#health').innerHTML = `
      <span class="dot ${o.connected ? 'ok' : 'bad'}">Home Assistant${o.haVersion ? ` ${esc(o.haVersion)}` : ''}</span>
      <span class="dot ${o.mqtt ? 'ok' : ''}">${o.mqtt ? 'MQTT entities on' : 'No MQTT'}</span>
      <span>v${esc(o.version)}</span>`;
    const problem = $('#config-problem');
    problem.hidden = !o.configErrors.length;
    problem.textContent = o.configErrors.length ? `keepcast.yaml has problems; the last good version is in use:\n${o.configErrors.join('\n')}` : '';
  }

  function renderScreens() {
    const host = $('#screens');
    if (!overview.screens.length) {
      host.innerHTML = `<div class="empty"><h2>No screens yet</h2><p class="muted">KeepCast looks for Nest Hubs on your network. Make sure the Hub is on the same network as Home Assistant.</p><button class="secondary" id="rescan">Search again</button></div>`;
      $('#rescan').onclick = async () => {
        await request('api/discover', { method: 'POST', body: {} });
        toast('Searching…');
      };
    } else if (!editing) {
      host.innerHTML = overview.screens.map(screenCard).join('');
      for (const card of host.querySelectorAll('.screen')) bindCard(card);
    }
    const found = overview.found || [];
    $('#found').innerHTML = found.length
      ? `<h3>Also on your network</h3>${found
          .map((d) => `<div class="found-item"><span><b>${esc(d.name)}</b> <span class="muted">${esc(d.model)} · ${esc(d.host)}</span></span><button class="secondary" data-adopt="${esc(d.castId)}">Add</button></div>`)
          .join('')}`
      : '';
    for (const button of document.querySelectorAll('[data-adopt]')) {
      button.onclick = async () => {
        await request('api/adopt', { method: 'POST', body: { castId: button.dataset.adopt } });
        toast('Added');
        refresh();
      };
    }
  }

  function screenCard(s) {
    const status = s.status || { state: 'starting', message: '' };
    const night = s.settings.night;
    const layouts = ['auto', ...overview.layouts];
    if (s.layout !== 'auto' && !layouts.includes(s.layout)) layouts.push(s.layout);
    return `
      <article class="screen" data-id="${esc(s.id)}">
        <div class="screen-head">
          <div>
            <h2>${esc(s.name)}</h2>
            <p>${esc([s.model, s.host, s.area].filter(Boolean).join(' · '))}</p>
          </div>
          <label class="switch" title="Keep the dashboard on this screen"><input type="checkbox" data-f="enabled" ${s.enabled ? 'checked' : ''} aria-label="Keep dashboard on"></label>
        </div>
        <div class="state" data-state="${esc(status.state)}"><b>${esc(STATE_LABEL[status.state] || status.state)}</b><span class="muted">${esc(status.message)}${s.alive && s.ping ? ` Page: ${esc(s.ping.page || '')}${s.ping.fps ? `, ${s.ping.fps} fps` : ''}.` : ''}</span></div>
        ${s.layoutWarning ? `<div class="notice">${esc(s.layoutWarning)}</div>` : ''}
        <div class="fields">
          <label>Show
            <select data-f="mode"><option value="dashboard" ${s.mode === 'dashboard' ? 'selected' : ''}>KeepCast dashboard</option><option value="url" ${s.mode === 'url' ? 'selected' : ''}>A web page (URL)</option></select>
          </label>
          <label>Layout
            <select data-f="layout" ${s.mode === 'url' ? 'disabled' : ''}>${layouts.map((l) => `<option value="${esc(l)}" ${l === s.layout ? 'selected' : ''}>${l === 'auto' ? 'Automatic' : esc(l)}</option>`).join('')}</select>
          </label>
          ${s.mode === 'url' ? `<label class="wide">URL<input data-f="url" type="url" value="${esc(s.settings.url || '')}" placeholder="http://homeassistant.local:8123/dashboard-kiosk/0"></label>` : ''}
          <label>Room
            <select data-f="area">${[`<option value="" ${s.areaId ? '' : 'selected'}>${s.area && !s.areaId ? `Detected: ${esc(s.area)}` : 'Detect automatically'}</option>`, ...(overview.areas || []).map((a) => `<option value="${esc(a.id)}" ${s.areaId === a.id ? 'selected' : ''}>${esc(a.name)}</option>`)].join('')}</select>
          </label>
          <label>Back to first page after
            <select data-f="idle_return">${[0, 30, 60, 120, 300, 600].map((v) => `<option value="${v}" ${(s.settings.idle_return ?? 60) === v ? 'selected' : ''}>${v === 0 ? 'Never' : v < 60 ? `${v} s` : `${v / 60} min`}</option>`).join('')}</select>
          </label>
          <label>Theme
            <select data-f="theme">${['dark', 'light', 'auto'].map((v) => `<option value="${v}" ${(s.settings.theme || 'dark') === v ? 'selected' : ''}>${v === 'auto' ? 'Follow the sun' : v[0].toUpperCase() + v.slice(1)}</option>`).join('')}</select>
          </label>
          <label class="wide">Night
            <span class="night">
              <input type="checkbox" data-night="on" ${night ? 'checked' : ''} aria-label="Dim at night">
              <input type="time" data-night="from" value="${esc(night?.from || '22:30')}" aria-label="From">
              <input type="time" data-night="to" value="${esc(night?.to || '06:30')}" aria-label="To">
              <select data-night="screensaver" aria-label="At night show">${['clock', 'black', 'none'].map((v) => `<option value="${v}" ${(night?.screensaver || 'clock') === v ? 'selected' : ''}>${v === 'none' ? 'Dimmed dashboard' : v === 'clock' ? 'Calm clock' : 'Black screen'}</option>`).join('')}</select>
            </span>
          </label>
        </div>
        <div class="actions">
          <button class="secondary" data-a="recast">Show now</button>
          <button class="ghost" data-a="reload">Reload</button>
          <button class="ghost" data-a="identify">Say hi</button>
          <button class="ghost" data-a="edit">Edit layout</button>
          ${s.url ? `<a class="ghost small" href="${esc(s.url)}" target="_blank" rel="noreferrer" style="margin-left:auto;align-self:center">Open in browser</a>` : ''}
        </div>
      </article>`;
  }

  function bindCard(card) {
    const id = card.dataset.id;
    card.addEventListener('focusin', () => (editing = id));
    card.addEventListener('focusout', () => setTimeout(() => {
      if (!card.contains(document.activeElement)) editing = null;
    }, 0));
    const save = async (patch) => {
      const result = await request(`api/screens/${id}`, { method: 'POST', body: patch });
      if (result.errors?.length) toast(result.errors[0]);
      else toast('Saved');
      editing = null;
      refresh();
    };
    for (const input of card.querySelectorAll('[data-f]')) {
      input.addEventListener('change', () => {
        const f = input.dataset.f;
        let value = input.type === 'checkbox' ? input.checked : input.value;
        if (f === 'idle_return') value = Number(value);
        if ((f === 'url' || f === 'area') && !value) value = null;
        save({ [f]: value });
      });
    }
    const nightInputs = card.querySelectorAll('[data-night]');
    for (const input of nightInputs) {
      input.addEventListener('change', () => {
        const get = (k) => card.querySelector(`[data-night="${k}"]`);
        if (!get('on').checked) return save({ night: null });
        save({ night: { from: get('from').value, to: get('to').value, screensaver: get('screensaver').value, brightness: 25 } });
      });
    }
    for (const button of card.querySelectorAll('[data-a]')) {
      button.addEventListener('click', async () => {
        const action = button.dataset.a;
        if (action === 'edit') {
          $('#layout-screen').value = id;
          showTab('layout');
          return;
        }
        let body = {};
        if (action === 'recast') {
          const s = overview.screens.find((x) => x.id === id);
          if (s?.status?.state === 'yielding' && !confirm(`${s.status.otherApp || 'Something else'} is on ${s.name}. Replace it with the dashboard?`)) return;
          body = { interrupt: true };
        }
        await request(`api/screens/${id}/${action}`, { method: 'POST', body });
        toast(action === 'recast' ? 'Casting…' : action === 'reload' ? 'Reloading' : 'Sent');
        setTimeout(refresh, 1500);
      });
    }
  }

  async function refresh() {
    try {
      overview = await request('api/overview');
    } catch (error) {
      $('#health').textContent = `Cannot reach KeepCast: ${error.message}`;
      return;
    }
    renderHealth();
    renderScreens();
    const select = $('#layout-screen');
    const current = select.value;
    select.innerHTML = overview.screens.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
    if (current) select.value = current;
    $('#widget-guide').textContent = overview.widgetGuide || '';
    const agent = $('#ai-agent');
    if (overview.aiAgents.length && !agent.options.length) {
      agent.innerHTML = overview.aiAgents.map((a) => `<option value="${esc(a.entity_id)}">${esc(a.name)}</option>`).join('');
    }
    agent.hidden = overview.aiAgents.length < 2;
    $('#ai-generate').hidden = !overview.aiAgents.length;
  }

  // ── Layout editor ──
  const yamlBox = $('#layout-yaml');
  let layoutName = '';
  let layoutTimer = 0;

  async function loadLayout(force = false) {
    const id = $('#layout-screen').value;
    if (!id) return;
    if (layoutDirty && !force) return;
    const body = await request(`api/layout/${id}`);
    layoutName = body.name;
    yamlBox.value = body.yaml;
    layoutDirty = false;
    $('#layout-name').textContent = body.name === 'auto' ? 'Automatic layout. Saving keeps your version under this screen.' : `Layout "${body.name}"`;
    setStatus('#layout-status', '', '');
    preview(false);
  }

  $('#layout-screen').addEventListener('change', () => {
    layoutDirty = false;
    loadLayout(true);
  });

  yamlBox.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') {
      event.preventDefault();
      const { selectionStart: a, selectionEnd: b } = yamlBox;
      yamlBox.setRangeText('  ', a, b, 'end');
    }
  });
  yamlBox.addEventListener('input', () => {
    layoutDirty = true;
    clearTimeout(layoutTimer);
    layoutTimer = setTimeout(() => preview(true), 900);
  });

  function setStatus(selector, text, kind) {
    const el = $(selector);
    el.textContent = text;
    el.className = `status-line ${kind}`;
  }

  async function preview(draft) {
    const id = $('#layout-screen').value;
    const result = await request('api/preview', { method: 'POST', body: { screen: id, yaml: draft ? yamlBox.value : '' } });
    if (result.errors?.length) {
      setStatus('#layout-status', result.errors.join('\n'), 'bad');
      return;
    }
    if (draft) setStatus('#layout-status', 'Looks good. Preview updated.', 'ok');
    const frame = $('#preview');
    if (!frame.src.endsWith(result.path)) frame.src = result.path;
  }

  $('#layout-preview').onclick = () => preview(true);
  $('#layout-reset').onclick = () => loadLayout(true);
  $('#layout-save').onclick = async () => {
    const id = $('#layout-screen').value;
    const name = layoutName === 'auto' ? id.replace(/_/g, '-') : layoutName;
    const result = await request(`api/screens/${id}/layout`, { method: 'POST', body: { name, yaml: yamlBox.value } });
    if (result.errors?.length) return setStatus('#layout-status', result.errors.join('\n'), 'bad');
    layoutDirty = false;
    setStatus('#layout-status', `Saved as "${name}". The screen updates now.`, 'ok');
    await refresh();
    loadLayout(true);
  };

  function fitFrame() {
    const frame = $('#frame');
    const iframe = $('#preview');
    iframe.style.transform = `scale(${frame.clientWidth / 1024})`;
  }
  addEventListener('resize', fitFrame);
  new ResizeObserver(fitFrame).observe($('#frame'));

  // ── AI ──
  $('#ai-copy').onclick = async () => {
    const body = await request('api/ai/prompt', {
      method: 'POST',
      body: { screen: $('#layout-screen').value, request: $('#ai-request').value, yaml: yamlBox.value },
    });
    try {
      await navigator.clipboard.writeText(body.prompt);
      setStatus('#ai-status', 'Prompt copied. Paste it into your AI chat, then paste the YAML it answers with into the editor.', 'ok');
    } catch {
      yamlBox.value = body.prompt;
      setStatus('#ai-status', 'Could not use the clipboard; the prompt is in the editor instead. Copy it from there.', '');
    }
  };
  $('#ai-generate').onclick = async () => {
    const button = $('#ai-generate');
    button.disabled = true;
    setStatus('#ai-status', 'Asking your AI… this can take half a minute.', '');
    try {
      const body = await request('api/ai/generate', {
        method: 'POST',
        body: { screen: $('#layout-screen').value, request: $('#ai-request').value, agent: $('#ai-agent').value || undefined, yaml: yamlBox.value },
      });
      if (body.yaml) {
        yamlBox.value = body.yaml;
        layoutDirty = true;
      }
      if (body.errors?.length) setStatus('#ai-status', `The answer needs fixing before it can be saved:\n${body.errors.join('\n')}`, 'bad');
      else {
        setStatus('#ai-status', 'Here is a proposal. Check the preview, then save it or ask again.', 'ok');
        preview(true);
      }
    } catch (error) {
      setStatus('#ai-status', error.message, 'bad');
    } finally {
      button.disabled = false;
    }
  };

  // ── File ──
  async function loadFile() {
    const body = await request('api/config');
    $('#file-yaml').value = body.text;
    $('#file-path').textContent = body.path;
    setStatus('#file-status', body.errors.length ? body.errors.join('\n') : '', body.errors.length ? 'bad' : '');
  }
  $('#file-validate').onclick = async () => {
    const body = await request('api/validate', { method: 'POST', body: { text: $('#file-yaml').value } });
    setStatus('#file-status', body.errors.length ? body.errors.join('\n') : 'No problems found.', body.errors.length ? 'bad' : 'ok');
  };
  $('#file-save').onclick = async () => {
    const body = await request('api/config', { method: 'PUT', body: { text: $('#file-yaml').value } });
    setStatus('#file-status', body.errors.length ? body.errors.join('\n') : 'Saved. Screens update now.', body.errors.length ? 'bad' : 'ok');
    refresh();
  };

  // ── Start ──
  refresh().then(() => {
    let tab = 'screens';
    try {
      tab = localStorage.getItem('keepcast-tab') || 'screens';
    } catch {
      // Private mode.
    }
    showTab(tab);
  });
  setInterval(() => {
    if (!document.hidden && !$('#tab-screens').hidden) refresh();
  }, 3000);
})();
