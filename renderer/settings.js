(function () {
  'use strict';
  // Settings sheet: the optional assistant (service, key, model) and the notes folder.
  const N = (window.N = window.N || {});
  const api = window.api;
  const $ = (s) => document.querySelector(s);

  const root = $('#settings');
  const sw = $('#set-ai-on'), panel = $('#set-ai'), seg = $('#set-provider');
  const keyIn = $('#set-key'), keySave = $('#set-key-save'), keyHint = $('#set-key-hint');
  const modelIn = $('#set-model'), modelPick = $('#set-model-pick'), modelHint = $('#set-model-hint');
  const baseIn = $('#set-base'), baseField = $('#f-base'), privacy = $('#set-privacy');

  const S = (N.settings = {});
  let cfg = null, restore = null;
  const lists = {}; // provider -> [{id,label}] loaded this session

  S.isOpen = () => !root.hidden;

  const link = (text, url) => `<a data-url="${N.esc(url)}">${N.esc(text)}</a>`;

  function paint() {
    if (!cfg) return;
    const p = cfg.provider, meta = cfg.providers[p];
    sw.setAttribute('aria-checked', String(cfg.enabled));
    panel.hidden = !cfg.enabled;

    seg.innerHTML = Object.entries(cfg.providers)
      .map(([id, m]) => `<button data-p="${id}" class="${id === p ? 'on' : ''}">${N.esc(m.label)}</button>`)
      .join('');

    baseField.hidden = p !== 'custom';
    if (document.activeElement !== baseIn) baseIn.value = cfg.baseUrl || '';

    // key
    keyIn.value = '';
    keyIn.placeholder = cfg.hasKey[p] ? 'Saved — paste a new key to replace it' : p === 'custom' ? 'Optional' : 'Paste your key';
    keySave.textContent = 'Save key';
    keySave.disabled = true;
    const where = cfg.encrypted ? 'Saved on this PC, encrypted by Windows.' : 'Kept until you close Notes; this PC can’t encrypt it for storage.';
    let hint = cfg.hasKey[p]
      ? `${where} <a data-act="forget">Remove it</a>`
      : p === 'custom'
        ? 'Leave empty if your server doesn’t ask for one.'
        : `No key yet. ${link(`Get one from ${meta.company}`, meta.keyUrl)}, then paste it here.`;
    keyHint.className = 'hint' + (cfg.hasKey[p] ? ' ok' : '');
    keyHint.innerHTML = hint;

    // model
    if (document.activeElement !== modelIn) modelIn.value = cfg.models[p] || '';
    modelHint.className = 'hint';
    modelHint.textContent = cfg.models[p]
      ? ''
      : p === 'anthropic' ? '' : 'Choose a model once your key is saved.';

    const sendsTo = p === 'custom' ? 'the server above' : meta.company;
    privacy.innerHTML =
      `When you ask something, your message and the notes the assistant reads go to ${N.esc(sendsTo)}. ` +
      'It can read notes, create notes and add to notes. It cannot delete, rename or overwrite them.';

    if (N.ai) N.ai.configChanged(cfg);
  }

  async function reload() { cfg = await api.ai.getConfig(); paint(); return cfg; }

  async function set(patch) { cfg = await api.ai.setConfig(patch); paint(); }

  /* ---------------- events ---------------- */
  sw.addEventListener('click', () => set({ enabled: !cfg.enabled }));

  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-p]');
    if (b && b.dataset.p !== cfg.provider) set({ provider: b.dataset.p });
  });

  keyIn.addEventListener('input', () => { keySave.disabled = !keyIn.value.trim(); });
  keyIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' && keyIn.value.trim()) saveKey(); });
  keySave.addEventListener('click', saveKey);

  async function saveKey() {
    const p = cfg.provider, value = keyIn.value.trim();
    if (!value) return;
    keySave.disabled = true;
    cfg = await api.ai.setKey(p, value);
    paint();
    N.toast('Key saved');
    // A saved key is only useful with a model: fetch the list and pick a sensible one.
    await loadModels(true);
  }

  root.addEventListener('click', async (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.url) api.openExternal(a.dataset.url);
    else if (a.dataset.act === 'forget') { cfg = await api.ai.setKey(cfg.provider, ''); paint(); N.toast('Key removed'); }
  });

  let baseTimer = null;
  baseIn.addEventListener('input', () => {
    clearTimeout(baseTimer);
    baseTimer = setTimeout(async () => { cfg = await api.ai.setConfig({ baseUrl: baseIn.value }); if (N.ai) N.ai.configChanged(cfg); }, 350);
  });

  let modelTimer = null;
  modelIn.addEventListener('input', () => {
    clearTimeout(modelTimer);
    modelTimer = setTimeout(async () => { cfg = await api.ai.setConfig({ model: modelIn.value }); if (N.ai) N.ai.configChanged(cfg); }, 350);
  });

  async function loadModels(autoPick) {
    const p = cfg.provider;
    modelHint.className = 'hint';
    modelHint.textContent = 'Loading the list…';
    const r = await api.ai.models(p);
    if (cfg.provider !== p) return null;
    if (!r.ok) {
      modelHint.className = 'hint bad';
      modelHint.textContent = r.error + (p === 'custom' ? '' : ' You can also type a model name.');
      return null;
    }
    lists[p] = r.models;
    // Pick for the user when nothing is chosen yet, or the chosen name isn't one this key can use.
    const known = r.models.some((m) => m.id === cfg.models[p]);
    if (autoPick && r.recommended && (!cfg.models[p] || (p !== 'custom' && !known))) await set({ model: r.recommended });
    modelHint.className = 'hint ok';
    modelHint.textContent = p === 'custom' ? `Connected. ${r.models.length} models found.` : `Key works. ${r.models.length} models available.`;
    return r.models;
  }

  modelPick.addEventListener('click', async () => {
    const p = cfg.provider;
    let models = lists[p];
    if (!models) {
      if (p !== 'custom' && !cfg.hasKey[p]) {
        // No key yet: offer the names we know rather than an error.
        models = cfg.providers[p].suggested.map((id) => ({ id, label: id }));
        if (!models.length) { modelHint.className = 'hint bad'; modelHint.textContent = 'Save your key first, then the list can be loaded.'; return; }
      } else {
        models = await loadModels(false);
        if (!models) return;
      }
    }
    if (!models.length) { modelHint.textContent = 'The service returned no models. Type a model name instead.'; return; }
    const r = modelPick.getBoundingClientRect();
    N.menu(r.right, r.bottom + 6, models.map((m) => ({
      label: m.label && m.label !== m.id ? `${m.label}` : m.id,
      hint: m.label && m.label !== m.id ? m.id : '',
      checked: m.id === cfg.models[p],
      run: () => set({ model: m.id }),
    })), { align: 'right' });
  });

  $('#set-open-root').addEventListener('click', () => api.openRoot());
  $('#set-close').addEventListener('click', () => S.close());
  root.querySelector('.set-scrim').addEventListener('mousedown', () => S.close());

  /* ---------------- open / close ---------------- */
  S.open = async () => {
    if (S.isOpen()) return;
    restore = document.activeElement;
    await reload();
    $('#set-root').textContent = N.state.root || '';
    root.hidden = false;
    requestAnimationFrame(() => root.classList.add('on'));
    (cfg.enabled && !cfg.hasKey[cfg.provider] ? keyIn : sw).focus({ preventScroll: true });
  };

  S.close = () => {
    if (!S.isOpen()) return;
    N.closeMenu();
    root.classList.remove('on');
    root.hidden = true;
    if (restore && document.contains(restore) && restore !== document.body) restore.focus({ preventScroll: true });
  };

  N.paintIcons(root);
})();
