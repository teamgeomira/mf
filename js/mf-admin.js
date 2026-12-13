/*!
 * MF Underlag · js/mf-admin.js – administrationsvyn (index.html)
 * Raderar aldrig filer utan uttrycklig bekräftelse. Namnbyten flyttar filerna med.
 */
(function () {
  'use strict';
  const { db, key, LEVELS, hierPath, childListPath, underlagPath, folderPath, esc, fmtSize, fmtDate, fileType,
    loadCode, viewerLink, download, uploadFile, toast, confirmDialog, promptDialog, preview, copyText } = MF;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const LS_SEL = 'mf_selection_v2', LS_LAYOUT = 'mf_layout';

  const state = {
    sel: [null, null, null, null, null],   // [{key, namn}] per nivå
    lists: [[], [], [], [], []],
    code: null,                              // laddad kod (loadCode)
    layout: localStorage.getItem(LS_LAYOUT) || 'list',
    busy: false
  };
  const names = (n = 5) => state.sel.slice(0, n).map(s => s && s.namn);
  const complete = () => state.sel.every(Boolean);

  // ---------------------------------------------------------------------------
  // Anslutningsstatus
  db.ref('.info/connected').on('value', s => {
    const el = $('#conn'); const on = s.val() === true;
    el.className = 'status-dot ' + (on ? 'on' : 'off');
    el.textContent = on ? 'Ansluten' : 'Offline';
  });
  $('#year').textContent = new Date().getFullYear();

  // ---------------------------------------------------------------------------
  // Väljare (combobox per nivå)
  function buildPicker() {
    const root = $('#picker');
    root.innerHTML = LEVELS.map((lv, i) => `
      <div class="combo" data-level="${i}">
        <label class="label" for="combo-${i}"><i class="fas ${lv.icon}"></i>${lv.label}<span class="combo-count" data-count></span></label>
        <div class="combo-field">
          <input id="combo-${i}" type="text" autocomplete="off" placeholder="Sök eller välj ${lv.label.toLowerCase()} …" ${i ? 'disabled' : ''}
                 role="combobox" aria-expanded="false" aria-controls="combo-list-${i}">
          <button type="button" class="combo-clear" title="Rensa" aria-label="Rensa"><i class="fas fa-xmark"></i></button>
          <button type="button" class="combo-add" title="Lägg till ${lv.label.toLowerCase()}" aria-label="Lägg till ${lv.label.toLowerCase()}" ${i ? 'disabled' : ''}><i class="fas fa-plus"></i></button>
        </div>
        <div class="combo-list" id="combo-list-${i}" role="listbox"></div>
      </div>`).join('');

    $$('.combo', root).forEach(combo => {
      const i = Number(combo.dataset.level);
      const input = $('input', combo);
      let active = -1;
      const open = () => { if (input.disabled) return; renderList(i, input.value === (state.sel[i] && state.sel[i].namn) ? '' : input.value); combo.classList.add('open'); input.setAttribute('aria-expanded', 'true'); active = -1; };
      const close = () => { combo.classList.remove('open'); input.setAttribute('aria-expanded', 'false'); };
      input.addEventListener('focus', () => { input.select(); open(); });
      input.addEventListener('input', () => { renderList(i, input.value); combo.classList.add('open'); active = -1; });
      input.addEventListener('keydown', (e) => {
        const items = $$('.combo-item', combo);
        if (e.key === 'ArrowDown') { e.preventDefault(); if (!combo.classList.contains('open')) open(); active = Math.min(items.length - 1, active + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); }
        else if (e.key === 'Enter') { e.preventDefault(); const it = items[active >= 0 ? active : 0]; if (it) it.click(); return; }
        else if (e.key === 'Escape') { close(); input.value = state.sel[i] ? state.sel[i].namn : ''; return; }
        else return;
        items.forEach((it, n) => it.classList.toggle('active', n === active));
        if (items[active]) items[active].scrollIntoView({ block: 'nearest' });
      });
      input.addEventListener('blur', () => setTimeout(() => { close(); input.value = state.sel[i] ? state.sel[i].namn : ''; }, 180));
      $('.combo-list', combo).addEventListener('mousedown', (e) => e.preventDefault());
      $('.combo-list', combo).addEventListener('click', (e) => {
        const it = e.target.closest('.combo-item'); if (!it) return;
        const item = state.lists[i].find(x => x.key === it.dataset.key);
        if (item) { close(); input.blur(); select(i, item); }
      });
      $('.combo-clear', combo).addEventListener('click', () => { select(i, null); input.focus(); });
      $('.combo-add', combo).addEventListener('click', () => addAtLevel(i));
    });
  }

  function renderList(i, term) {
    const box = $(`#combo-list-${i}`);
    const t = (term || '').toLowerCase().trim();
    const list = state.lists[i].filter(x => !t || x.namn.toLowerCase().includes(t));
    if (!list.length) {
      box.innerHTML = `<div class="combo-empty">${t ? 'Inga träffar.' : 'Inga värden ännu.'} Klicka på <b>+</b> för att lägga till.</div>`;
      return;
    }
    box.innerHTML = list.map(x => `<div class="combo-item" role="option" data-key="${esc(x.key)}"><span>${hl(x.namn, t)}</span>${x.kids ? `<small>${x.kids}</small>` : ''}</div>`).join('');
  }
  function hl(text, t) {
    if (!t) return esc(text);
    const i = text.toLowerCase().indexOf(t);
    if (i < 0) return esc(text);
    return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + t.length)) + '</mark>' + esc(text.slice(i + t.length));
  }

  async function loadLevel(i) {
    const parentNames = names(i);
    if (i > 0 && parentNames.some(n => !n)) { state.lists[i] = []; return; }
    const snap = await db.ref(childListPath(parentNames)).once('value');
    const childKey = MF.CHILD_KEYS[i];
    state.lists[i] = Object.entries(snap.val() || {})
      .filter(([, v]) => v && typeof v === 'object')
      .map(([k, v]) => ({ key: k, namn: v.namn || k.replace(/_/g, ' '), kids: childKey && v[childKey] ? Object.keys(v[childKey]).length : 0 }))
      .sort((a, b) => a.namn.localeCompare(b.namn, 'sv', { numeric: true }));
  }

  function syncPickerUI() {
    $$('.combo').forEach(combo => {
      const i = Number(combo.dataset.level);
      const enabled = i === 0 || Boolean(state.sel[i - 1]);
      const input = $('input', combo);
      input.disabled = !enabled;
      $('.combo-add', combo).disabled = !enabled;
      input.value = state.sel[i] ? state.sel[i].namn : '';
      combo.classList.toggle('has-value', Boolean(state.sel[i]));
      $('[data-count]', combo).textContent = enabled && state.lists[i].length ? state.lists[i].length : '';
    });
  }

  async function select(i, item, { skipSave = false } = {}) {
    state.sel[i] = item;
    for (let j = i + 1; j < 5; j++) { state.sel[j] = null; state.lists[j] = []; }
    if (item && i < 4) {
      await loadLevel(i + 1);
      // Välj automatiskt om det bara finns ett alternativ
      if (state.lists[i + 1].length === 1) { await select(i + 1, state.lists[i + 1][0], { skipSave: true }); return finishSelect(skipSave); }
    }
    finishSelect(skipSave);
  }
  function finishSelect(skipSave) {
    syncPickerUI();
    if (!skipSave) saveSelection();
    if (complete()) loadCurrentCode(); else showEmpty();
    if (!complete()) {
      const next = state.sel.findIndex(s => !s);
      if (next > 0) setTimeout(() => { const inp = $(`#combo-${next}`); if (inp && !inp.disabled && document.activeElement === document.body) inp.focus(); }, 50);
    }
  }
  function saveSelection() {
    try { localStorage.setItem(LS_SEL, JSON.stringify(state.sel.map(s => s && s.key))); } catch (e) {}
  }
  async function restoreSelection() {
    let keys = [];
    try { keys = JSON.parse(localStorage.getItem(LS_SEL) || '[]'); } catch (e) {}
    await loadLevel(0);
    for (let i = 0; i < 5 && keys[i]; i++) {
      const it = state.lists[i].find(x => x.key === keys[i]);
      if (!it) break;
      state.sel[i] = it;
      if (i < 4) await loadLevel(i + 1);
    }
    syncPickerUI();
    if (complete()) loadCurrentCode();
  }

  async function addAtLevel(i) {
    const lv = LEVELS[i];
    const parent = names(i);
    if (i > 0 && parent.some(n => !n)) return;
    let namn = await promptDialog(`Ny ${lv.label.toLowerCase()}` + (i ? ` i ${parent[i - 1]}` : ''), '', 'Lägg till');
    if (!namn) return;
    if (lv.id === 'kod') namn = namn.toUpperCase();
    const k = key(namn);
    if (!k) return;
    const path = hierPath(parent.concat(namn));
    const exists = (await db.ref(path).once('value')).exists();
    if (exists) { toast(`${lv.label} ”${namn}” finns redan`, true); }
    else {
      try { await db.ref(path).set({ namn }); toast(`✓ ${lv.label} ”${namn}” tillagd`); }
      catch (e) { toast('Kunde inte spara: ' + e.message, true); return; }
    }
    await loadLevel(i);
    const it = state.lists[i].find(x => x.key === k);
    if (it) await select(i, it);
  }

  // ---------------------------------------------------------------------------
  // Kodpanel
  function showEmpty() {
    state.code = null;
    $('#codePanel').hidden = true;
    $('#emptyPanel').hidden = false;
  }
  async function loadCurrentCode() {
    const parts = names();
    $('#codePanel').hidden = false;
    $('#emptyPanel').hidden = true;
    $('#crumbs').innerHTML = parts.map((n, i) => `<span class="crumb ${i === 4 ? 'code' : ''}"><i class="fas ${LEVELS[i].icon}"></i>${esc(n)}</span>`).join('<span class="crumb-sep"><i class="fas fa-chevron-right"></i></span>');
    $('#btnOpenViewer').href = viewerLink(parts);
    $('#fileArea').innerHTML = '<div class="files"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>';
    try {
      const code = await loadCode(parts);
      if (names().join('/') !== parts.join('/')) return; // användaren hann byta
      state.code = code;
      $('#desc').value = code.beskrivning || '';
      renderTargets();
      renderFiles();
    } catch (e) {
      $('#fileArea').innerHTML = `<div class="empty"><i class="fas fa-triangle-exclamation"></i><h4>Kunde inte läsa filerna</h4><p>${esc(e.message)}</p></div>`;
    }
  }

  function renderTargets(selectId) {
    const sel = $('#target');
    const prev = selectId || sel.value;
    const opts = state.code.folders.map(f => `<option value="f:${esc(f.id)}">📁 ${esc(f.name)} (${f.files.length})</option>`);
    opts.push('<option value="loose">📄 Utan mapp (lösa filer)</option>');
    sel.innerHTML = opts.join('');
    if (prev && $$('option', sel).some(o => o.value === prev)) sel.value = prev;
  }

  function fileRow(f, i, list) {
    const t = fileType(f.name);
    const isImg = (state.layout === 'grid' && MF.thumbUrl(f));
    return `<div class="file" data-idx="${i}" data-list="${list}">
      <div class="ficon" style="color:${t.color}">${isImg ? `<img loading="lazy" alt="" src="${esc(MF.thumbUrl(f))}" onerror="this.outerHTML='<i class=&quot;fas ${t.icon}&quot;></i>'">` : `<i class="fas ${t.icon}"></i>`}</div>
      <div class="fmeta" data-a="view" title="Förhandsvisa">
        <div class="fname">${esc(f.name)}</div>
        <div class="fsub">${fmtSize(f.size)}${f.date ? ' · ' + fmtDate(f.date) : ''}</div>
      </div>
      <div class="factions">
        <button class="icon-btn" data-a="view" title="Förhandsvisa"><i class="fas fa-eye"></i></button>
        <button class="icon-btn" data-a="dl" title="Ladda ner"><i class="fas fa-download"></i></button>
        <button class="icon-btn" data-a="link" title="Kopiera fillänk"><i class="fas fa-link"></i></button>
        <button class="icon-btn danger" data-a="del" title="Ta bort"><i class="fas fa-trash"></i></button>
      </div></div>`;
  }

  function renderFiles() {
    const c = state.code; if (!c) return;
    const term = $('#fileSearch').value.toLowerCase().trim();
    const match = (f) => !term || f.name.toLowerCase().includes(term);
    const total = c.count;
    $('#stats').innerHTML = `<span class="stat"><b>${c.folders.length}</b> mappar</span><span class="stat"><b>${total}</b> filer</span>` +
      `<span class="stat"><b>${fmtSize(c.loose.concat(...c.folders.map(f => f.files)).reduce((s, f) => s + (Number(f.size) || 0), 0))}</b> totalt</span>`;
    state.flat = {};
    let html = '';
    c.folders.forEach((fo, n) => {
      const files = fo.files.filter(match);
      if (term && !files.length) return;
      const listId = 'f' + n; state.flat[listId] = files;
      html += `<div class="folder ${term ? '' : (fo.files.length ? '' : 'closed')}" data-folder="${esc(fo.id)}">
        <div class="folder-head">
          <i class="fas fa-chevron-down chev"></i><i class="fas fa-folder fi"></i>
          <span class="folder-name">${esc(fo.name)}</span>
          <span class="folder-count">${fo.files.length}</span>
          <div class="folder-actions">
            <button class="icon-btn" data-fa="up" title="Ladda upp till mappen"><i class="fas fa-upload"></i></button>
            <button class="icon-btn" data-fa="ren" title="Byt namn"><i class="fas fa-pen"></i></button>
            <button class="icon-btn danger" data-fa="del" title="Ta bort mappen"><i class="fas fa-trash"></i></button>
          </div>
        </div>
        <div class="folder-body">${files.length ? `<div class="files ${state.layout}">${files.map((f, i) => fileRow(f, i, listId)).join('')}</div>` : '<div class="hint" style="padding:8px">Mappen är tom – dra filer hit eller välj den som mål ovan.</div>'}</div>
      </div>`;
    });
    const loose = c.loose.filter(match);
    if (loose.length) {
      state.flat.loose = loose;
      html += `<div class="folder" data-folder="">
        <div class="folder-head"><i class="fas fa-chevron-down chev"></i><i class="fas fa-file-lines fi" style="color:var(--gm-indigo)"></i>
        <span class="folder-name">Filer utan mapp</span><span class="folder-count">${c.loose.length}</span></div>
        <div class="folder-body"><div class="files ${state.layout}">${loose.map((f, i) => fileRow(f, i, 'loose')).join('')}</div></div></div>`;
    }
    if (!html) {
      html = term ? '<div class="empty"><i class="fas fa-magnifying-glass"></i><h4>Inga filer matchar sökningen</h4></div>'
        : '<div class="empty"><i class="fas fa-folder-open"></i><h4>Inga filer ännu</h4><p>Skapa en mapp eller ladda upp filer direkt ovan.</p></div>';
    }
    $('#fileArea').innerHTML = html;
  }

  // Händelser i filområdet (delegering)
  $('#fileArea').addEventListener('click', async (e) => {
    const fa = e.target.closest('[data-fa]');
    const folderEl = e.target.closest('.folder');
    if (fa && folderEl) { e.stopPropagation(); return folderAction(fa.dataset.fa, folderEl.dataset.folder); }
    const act = e.target.closest('[data-a]');
    const fileEl = e.target.closest('.file');
    if (act && fileEl) {
      const list = state.flat[fileEl.dataset.list]; const idx = Number(fileEl.dataset.idx); const f = list[idx];
      if (act.dataset.a === 'view') return preview(list, idx);
      if (act.dataset.a === 'dl') return download(f);
      if (act.dataset.a === 'link') return copyText(f.view || f.download, '✓ Fillänk kopierad');
      if (act.dataset.a === 'del') return deleteFile(f);
    }
    const head = e.target.closest('.folder-head');
    if (head) head.parentElement.classList.toggle('closed');
  });
  // Dra-och-släpp direkt på en mapp
  $('#fileArea').addEventListener('dragover', (e) => { const f = e.target.closest('.folder[data-folder]'); if (f && f.dataset.folder) { e.preventDefault(); f.style.outline = '2px dashed var(--gm-purple)'; } });
  $('#fileArea').addEventListener('dragleave', (e) => { const f = e.target.closest('.folder'); if (f) f.style.outline = ''; });
  $('#fileArea').addEventListener('drop', (e) => {
    const f = e.target.closest('.folder[data-folder]'); if (!f || !f.dataset.folder) return;
    e.preventDefault(); f.style.outline = '';
    $('#target').value = 'f:' + f.dataset.folder;
    startUpload(Array.from(e.dataTransfer.files));
  });

  async function deleteFile(f) {
    const ok = await confirmDialog('Ta bort filen?', `”${f.name}” tas bort från underlaget. Detta går inte att ångra.`);
    if (!ok) return;
    const parts = names();
    const path = f.source === 'folder' ? `${folderPath(parts)}/${f.folderId}/files/${f.id}` : `${underlagPath(parts)}/filer/${f.id}`;
    try { await db.ref(path).remove(); toast('✓ Filen borttagen'); await loadCurrentCode(); }
    catch (e) { toast('Kunde inte ta bort: ' + e.message, true); }
  }

  async function folderAction(a, folderId) {
    const fo = state.code.folders.find(x => x.id === folderId); if (!fo) return;
    const base = `${folderPath(names())}/${folderId}`;
    if (a === 'up') { $('#target').value = 'f:' + folderId; $('#fileInput').click(); }
    if (a === 'ren') {
      const n = await promptDialog('Byt namn på mappen', fo.name);
      if (!n || n === fo.name) return;
      try { await db.ref(base + '/name').set(n); toast('✓ Mappen har bytt namn'); await loadCurrentCode(); } catch (e) { toast(e.message, true); }
    }
    if (a === 'del') {
      const ok = await confirmDialog('Ta bort mappen?', `Mappen ”${fo.name}” och dess ${fo.files.length} fil(er) tas bort permanent.`);
      if (!ok) return;
      try { await db.ref(base).remove(); toast('✓ Mappen borttagen'); await loadCurrentCode(); } catch (e) { toast(e.message, true); }
    }
  }

  async function createFolder(name) {
    const id = key(name); if (!id) return null;
    const ref = db.ref(`${folderPath(names())}/${id}`);
    const snap = await ref.once('value');
    if (snap.exists()) { if (!snap.child('name').exists()) await ref.child('name').set(name); return id; }
    await ref.set({ name, createdAt: new Date().toISOString() });
    return id;
  }

  $('#btnNewFolder').addEventListener('click', async () => {
    const n = await promptDialog('Ny mapp', '', 'Skapa');
    if (!n) return;
    try {
      if (state.code.folders.some(f => f.id === key(n))) { toast('Mappen finns redan', true); return; }
      const id = await createFolder(n); toast(`✓ Mappen ”${n}” skapad`);
      await loadCurrentCode(); renderTargets('f:' + id);
    } catch (e) { toast(e.message, true); }
  });

  // ---------------------------------------------------------------------------
  // Uppladdning
  const drop = $('#drop');
  drop.addEventListener('click', () => $('#fileInput').click());
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#fileInput').click(); } });
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => startUpload(Array.from(e.dataTransfer.files)));
  $('#fileInput').addEventListener('change', (e) => { startUpload(Array.from(e.target.files)); e.target.value = ''; });
  $('#btnPickDir').addEventListener('click', () => $('#dirInput').click());
  $('#dirInput').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files); e.target.value = '';
    if (!files.length) return;
    const root = (files[0].webkitRelativePath || '').split('/')[0] || 'Ny mapp';
    const n = await promptDialog(`Ladda upp ${files.length} filer till mappen`, root, 'Ladda upp');
    if (!n) return;
    const id = await createFolder(n);
    await loadCurrentCode(); renderTargets('f:' + id);
    startUpload(files);
  });

  async function startUpload(files) {
    if (!complete() || !files.length) { if (!complete()) toast('Välj först hela hierarkin', true); return; }
    if (state.busy) { toast('Vänta tills pågående uppladdning är klar', true); return; }
    state.busy = true;
    const parts = names();
    const target = $('#target').value || 'loose';
    const folderId = target.startsWith('f:') ? target.slice(2) : null;
    const folder = folderId && state.code.folders.find(f => f.id === folderId);
    const q = $('#queue');
    q.innerHTML = files.map((f, i) => `<div class="q-item" data-q="${i}"><i class="fas ${fileType(f.name).icon}" style="color:${fileType(f.name).color}"></i>
      <span class="q-name">${esc(f.name)}</span><span class="q-state">Väntar · ${fmtSize(f.size)}</span><div class="bar"><span></span></div></div>`).join('');
    let ok = 0;
    const publicBase = 'underlag/' + parts.map(key).join('/') + (folderId ? '/' + folderId : '');
    for (let i = 0; i < files.length; i++) {
      const f = files[i]; const row = q.querySelector(`[data-q="${i}"]`);
      const bar = row.querySelector('.bar span'); const st = row.querySelector('.q-state');
      st.textContent = 'Laddar upp …';
      try {
        const data = await uploadFile(f, publicBase, p => { bar.style.width = Math.round(p * 95) + '%'; st.textContent = Math.round(p * 100) + ' %'; });
        const now = new Date().toISOString();
        const fileId = Date.now() + '_' + i + '_' + f.name.replace(/[^a-zA-Z0-9]/g, '_');
        const dl = data.secure_url + (data.secure_url.includes('?') ? '&' : '?') + 'fl_attachment';
        if (folderId) {
          await db.ref(`${folderPath(parts)}/${folderId}/files/${fileId}`).set({ filename: f.name, size: f.size, date: now,
            previewUrl: data.secure_url, downloadUrl: dl, folder: folder ? folder.name : folderId });
        } else {
          const base = underlagPath(parts);
          const meta = { foretag: parts[0], projekt: parts[1], leverantor: parts[2], del: parts[3], kod: parts[4], uppdaterad: now };
          const exists = (await db.ref(base + '/skapad').once('value')).exists();
          if (!exists) meta.skapad = now;
          await db.ref(base).update(meta);
          await db.ref(`${base}/filer/${fileId}`).set({ filnamn: f.name, storlek: f.size, datum: now, typ: MF.ext(f.name),
            visningsUrl: data.secure_url, nedladdningsUrl: dl });
        }
        bar.style.width = '100%'; row.classList.add('done'); st.textContent = '✓ Klar'; ok++;
      } catch (err) {
        row.classList.add('fail'); bar.style.width = '100%'; st.textContent = err.message;
      }
    }
    state.busy = false;
    toast(`${ok} av ${files.length} fil(er) uppladdade`, ok < files.length);
    await loadCurrentCode();
    renderTargets(target);
    setTimeout(() => { q.querySelectorAll('.q-item.done').forEach(el => el.remove()); }, 4000);
  }

  // ---------------------------------------------------------------------------
  // Beskrivning, länk, layout, sök
  $('#btnSaveDesc').addEventListener('click', async () => {
    if (!complete()) return;
    const parts = names(); const now = new Date().toISOString();
    try {
      await db.ref(underlagPath(parts)).update({ beskrivning: $('#desc').value.trim(), foretag: parts[0], projekt: parts[1], leverantor: parts[2], del: parts[3], kod: parts[4], uppdaterad: now });
      toast('✓ Beskrivningen sparad');
    } catch (e) { toast(e.message, true); }
  });
  $('#desc').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btnSaveDesc').click(); });
  $('#btnCopyLink').addEventListener('click', () => complete() && copyText(viewerLink(names()), '✓ Visningslänk kopierad'));
  $('#btnReload').addEventListener('click', () => complete() && loadCurrentCode());
  $('#fileSearch').addEventListener('input', renderFiles);
  $$('.seg [data-layout]').forEach(b => b.addEventListener('click', () => {
    state.layout = b.dataset.layout; localStorage.setItem(LS_LAYOUT, state.layout);
    $$('.seg [data-layout]').forEach(x => x.classList.toggle('active', x === b)); renderFiles();
  }));
  $$('.seg [data-layout]').forEach(x => x.classList.toggle('active', x.dataset.layout === state.layout));
  $('#btnToggleAll').addEventListener('click', () => {
    const fs = $$('#fileArea .folder'); const anyOpen = fs.some(f => !f.classList.contains('closed'));
    fs.forEach(f => f.classList.toggle('closed', anyOpen));
  });

  // ---------------------------------------------------------------------------
  // Flikar
  $$('.tab').forEach(t => t.addEventListener('click', () => {
    $$('.tab').forEach(x => { x.classList.toggle('active', x === t); x.setAttribute('aria-selected', x === t); });
    $('#view-work').hidden = t.dataset.view !== 'work';
    $('#view-explore').hidden = t.dataset.view !== 'explore';
    if (t.dataset.view === 'explore') loadExplorer();
  }));

  // ---------------------------------------------------------------------------
  // Alla underlag (utforskare) – visar allt som finns, även äldre/okopplade koder
  let exData = [];
  async function loadExplorer() {
    $('#exList').innerHTML = '<div class="skel"></div><div class="skel"></div><div class="skel"></div>';
    const [u, fs, h] = await Promise.all(['underlag', 'folder_structure', 'foretag'].map(p => db.ref(p).once('value').then(s => s.val() || {})));
    const map = new Map();
    const entry = (keys) => {
      const id = keys.join('/');
      if (!map.has(id)) map.set(id, { keys, names: keys.map(k => k.replace(/_/g, ' ')), loose: 0, folders: 0, files: 0, desc: '', updated: '' });
      return map.get(id);
    };
    (function walk(node, keys) {
      if (!node || typeof node !== 'object' || keys.length > 6) return;
      if (node.filer || node.beskrivning !== undefined || node.skapad) {
        const e = entry(keys);
        e.loose = Object.keys(node.filer || {}).length; e.files += e.loose; e.desc = node.beskrivning || '';
        e.updated = node.uppdaterad || node.skapad || '';
        const meta = [node.foretag, node.projekt, node.leverantor, node.del, node.kod].filter(Boolean);
        if (meta.length === keys.length && meta.every((m, i) => key(m) === keys[i])) e.names = meta;
        else if (keys.length === 3 && node.foretag && node.projekt && node.kod && key(node.kod) === keys[2]) e.names = [node.foretag, node.projekt, node.kod];
        if (!node.filer) return; // en kodnod kan inte ha barn-koder
        return;
      }
      for (const k in node) walk(node[k], keys.concat(k));
    })(u, []);
    (function walk(node, keys) {
      if (!node || typeof node !== 'object') return;
      if (keys.length === 5) {
        const e = entry(keys);
        Object.values(node).forEach(m => { if (m && typeof m === 'object') { e.folders++; e.files += Object.keys(m.files || {}).length; } });
        return;
      }
      for (const k in node) walk(node[k], keys.concat(k));
    })(fs, []);
    // Namn från hierarkin + om koden finns kvar i strukturen
    for (const e of map.values()) {
      if (e.keys.length !== 5) { e.legacy = true; continue; }
      let n = h[e.keys[0]]; const nm = [];
      const kids = ['projekt', 'leverantörer', 'delar', 'koder'];
      for (let i = 0; i < 5 && n; i++) { nm.push(n.namn); n = i < 4 ? (n[kids[i]] || {})[e.keys[i + 1]] : null; if (i < 4 && !n) break; }
      e.inTree = nm.length === 5;
      if (e.inTree) e.names = nm;
    }
    exData = Array.from(map.values()).filter(e => e.files > 0 || e.folders > 0)
      .sort((a, b) => a.names.join('/').localeCompare(b.names.join('/'), 'sv', { numeric: true }));
    renderExplorer();
  }
  function renderExplorer() {
    const t = $('#exSearch').value.toLowerCase().trim();
    const list = exData.filter(e => !t || e.names.join(' ').toLowerCase().includes(t) || (e.desc || '').toLowerCase().includes(t));
    if (!list.length) { $('#exList').innerHTML = '<div class="empty"><i class="fas fa-database"></i><h4>Inga underlag hittades</h4></div>'; return; }
    $('#exList').innerHTML = `<div class="hint">${list.length} koder · ${list.reduce((s, e) => s + e.files, 0)} filer</div>` + list.map((e, i) => `
      <div class="ex-item">
        <div style="min-width:0">
          <div><span class="ex-code">${esc(e.names[e.names.length - 1])}</span>
            ${e.legacy ? '<span class="badge" title="Äldre underlag utan leverantör/del">Äldre format</span>' : ''}
            ${!e.legacy && !e.inTree ? '<span class="badge" title="Koden har tagits bort ur strukturen men filerna finns kvar">Ej i strukturen</span>' : ''}</div>
          <div class="ex-path">${e.names.slice(0, -1).map(esc).join(' › ')}</div>
          <div class="hint">${e.files} filer${e.folders ? ` · ${e.folders} mappar` : ''}${e.desc ? ' · ' + esc(e.desc) : ''}</div>
        </div>
        <div class="toolbar">
          ${e.inTree ? `<button class="btn btn-outline btn-sm" data-ex-open="${i}"><i class="fas fa-pen-to-square"></i><span class="hide-sm">Hantera</span></button>` : ''}
          <a class="btn btn-outline btn-sm" href="${esc(viewerLink(e.names))}" target="_blank" rel="noopener"><i class="fas fa-eye"></i><span class="hide-sm">Visa</span></a>
          <button class="icon-btn" data-ex-copy="${i}" title="Kopiera visningslänk"><i class="fas fa-link"></i></button>
        </div>
      </div>`).join('');
    $('#exList')._list = list;
  }
  $('#exSearch').addEventListener('input', renderExplorer);
  $('#btnExReload').addEventListener('click', loadExplorer);
  $('#exList').addEventListener('click', async (e) => {
    const list = $('#exList')._list || [];
    const c = e.target.closest('[data-ex-copy]');
    if (c) return copyText(viewerLink(list[Number(c.dataset.exCopy)].names), '✓ Visningslänk kopierad');
    const o = e.target.closest('[data-ex-open]');
    if (o) {
      const ent = list[Number(o.dataset.exOpen)];
      $$('.tab')[0].click();
      await loadLevel(0);
      for (let i = 0; i < 5; i++) {
        const it = state.lists[i].find(x => x.key === ent.keys[i]); if (!it) break;
        state.sel[i] = it; if (i < 4) await loadLevel(i + 1);
      }
      syncPickerUI(); saveSelection(); if (complete()) loadCurrentCode();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  // ---------------------------------------------------------------------------
  // Strukturhantering (träd)
  const KIDS = ['projekt', 'leverantörer', 'delar', 'koder'];
  let treeData = {};
  const openNodes = new Set();
  async function openTree() {
    $('#treeModal').classList.add('open');
    document.body.classList.add('mf-noscroll');
    await renderTree();
    setTimeout(() => $('#treeSearch').focus(), 50);
  }
  function closeTree() {
    $('#treeModal').classList.remove('open');
    document.body.classList.remove('mf-noscroll');
    refreshAfterStructureChange();
  }
  async function renderTree() {
    treeData = (await db.ref('foretag').once('value')).val() || {};
    const t = $('#treeSearch').value.toLowerCase().trim();
    const nodeHtml = (obj, level, path) => {
      const entries = Object.entries(obj || {}).filter(([, v]) => v && typeof v === 'object')
        .sort((a, b) => (a[1].namn || a[0]).localeCompare(b[1].namn || b[0], 'sv', { numeric: true }));
      return entries.map(([k, v]) => {
        const nm = v.namn || k.replace(/_/g, ' ');
        const p = path.concat(nm); const id = p.map(key).join('/');
        const kidsObj = level < 4 ? v[KIDS[level]] : null;
        const kidsHtml = level < 4 ? nodeHtml(kidsObj, level + 1, p) : '';
        const selfMatch = !t || nm.toLowerCase().includes(t);
        if (t && !selfMatch && !kidsHtml) return '';
        const kidCount = kidsObj ? Object.keys(kidsObj).length : 0;
        const closed = t ? false : !openNodes.has(id);
        return `<div class="node ${closed && level < 4 ? 'closed' : ''}" data-id="${esc(id)}" data-level="${level}" data-path='${esc(JSON.stringify(p))}'>
          <div class="row">
            <button class="tg" ${level === 4 ? 'style="visibility:hidden"' : ''} aria-label="Fäll ut"><i class="fas fa-chevron-down"></i></button>
            <i class="fas ${LEVELS[level].icon} ni"></i>
            <span class="nn">${hl(nm, t)}</span>
            ${level < 4 ? `<span class="nc">${kidCount} ${LEVELS[level + 1].plural.toLowerCase()}</span>` : ''}
            <span class="na">
              ${level < 4 ? `<button class="icon-btn" data-t="add" title="Lägg till ${LEVELS[level + 1].label.toLowerCase()}"><i class="fas fa-plus"></i></button>` : ''}
              <button class="icon-btn" data-t="ren" title="Byt namn"><i class="fas fa-pen"></i></button>
              <button class="icon-btn danger" data-t="del" title="Ta bort ur strukturen"><i class="fas fa-trash"></i></button>
            </span>
          </div>
          ${level < 4 ? `<div class="kids">${kidsHtml || ''}</div>` : ''}
        </div>`;
      }).join('');
    };
    const html = nodeHtml(treeData, 0, []);
    $('#tree').innerHTML = html || '<div class="empty"><i class="fas fa-sitemap"></i><h4>' + (t ? 'Inga träffar' : 'Inga företag ännu') + '</h4></div>';
  }
  $('#btnTree').addEventListener('click', openTree);
  $('#btnTreeClose').addEventListener('click', closeTree);
  $('#treeModal').addEventListener('click', (e) => { if (e.target.id === 'treeModal') closeTree(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#treeModal').classList.contains('open') && !document.querySelector('.mf-overlay')) closeTree(); });
  $('#treeSearch').addEventListener('input', renderTree);
  $('#btnAddCompany').addEventListener('click', async () => {
    const n = await promptDialog('Nytt företag', '', 'Lägg till'); if (!n) return;
    const p = hierPath([n]);
    if ((await db.ref(p).once('value')).exists()) return toast('Företaget finns redan', true);
    await db.ref(p).set({ namn: n }); toast('✓ Företaget tillagt'); renderTree();
  });
  $('#tree').addEventListener('click', async (e) => {
    const node = e.target.closest('.node'); if (!node) return;
    const level = Number(node.dataset.level); const path = JSON.parse(node.dataset.path); const id = node.dataset.id;
    const btn = e.target.closest('[data-t]');
    if (!btn) {
      if (e.target.closest('.row') && level < 4) { node.classList.toggle('closed'); node.classList.contains('closed') ? openNodes.delete(id) : openNodes.add(id); }
      return;
    }
    e.stopPropagation();
    if (btn.dataset.t === 'add') {
      const lv = LEVELS[level + 1];
      let n = await promptDialog(`Ny ${lv.label.toLowerCase()} i ${path[level]}`, '', 'Lägg till'); if (!n) return;
      if (lv.id === 'kod') n = n.toUpperCase();
      const p = hierPath(path.concat(n));
      if ((await db.ref(p).once('value')).exists()) return toast(`${lv.label} finns redan`, true);
      await db.ref(p).set({ namn: n }); openNodes.add(id); toast(`✓ ${lv.label} tillagd`); renderTree();
    }
    if (btn.dataset.t === 'ren') {
      let n = await promptDialog(`Byt namn på ${LEVELS[level].label.toLowerCase()}`, path[level]); if (!n) return;
      if (LEVELS[level].id === 'kod') n = n.toUpperCase();
      if (n === path[level]) return;
      try { await renameNode(path, n); toast('✓ Namnet ändrat – filerna har flyttats med'); renderTree(); }
      catch (err) { toast(err.message, true); }
    }
    if (btn.dataset.t === 'del') {
      const ok = await confirmDialog(`Ta bort ”${path[level]}” ur strukturen?`,
        'Nivån och allt under den tas bort ur valbara listor.\nInga filer raderas – de finns kvar och visas under ”Alla underlag”.', 'Ta bort ur strukturen');
      if (!ok) return;
      await db.ref(hierPath(path)).remove(); toast('✓ Borttagen ur strukturen'); renderTree();
    }
  });

  /** Byter namn på en nivå och flyttar motsvarande filer (underlag + folder_structure) i en atomisk uppdatering. */
  async function renameNode(path, newName) {
    const level = path.length - 1;
    const newPath = path.slice(0, level).concat(newName);
    if (key(newName) === key(path[level])) { await db.ref(hierPath(path) + '/namn').set(newName); return; }
    const [hOld, hNew] = await Promise.all([hierPath(path), hierPath(newPath)].map(p => db.ref(p).once('value')));
    if (hNew.exists()) throw new Error('Det finns redan en nivå med det namnet');
    const updates = {};
    updates[hierPath(path)] = null;
    updates[hierPath(newPath)] = Object.assign({}, hOld.val(), { namn: newName });
    const metaField = ['foretag', 'projekt', 'leverantor', 'del', 'kod'][level];
    // underlag-delträd (inkl. äldre 3-nivåers underlag för företag/projekt)
    const uOld = (await db.ref(underlagPath(path)).once('value')).val();
    if (uOld) {
      const fix = (node, depth) => {
        if (!node || typeof node !== 'object') return node;
        if (node.filer || node.beskrivning !== undefined || node.skapad) {
          if (node[metaField] !== undefined || depth === 0) node[metaField] = newName;
          return node;
        }
        for (const k in node) node[k] = fix(node[k], depth + 1);
        return node;
      };
      updates[underlagPath(path)] = null;
      updates[underlagPath(newPath)] = fix(JSON.parse(JSON.stringify(uOld)), 0);
      if ((await db.ref(underlagPath(newPath)).once('value')).exists()) throw new Error('Det finns redan underlag under det nya namnet – byt till ett annat namn');
    }
    const fOld = (await db.ref(folderPath(path)).once('value')).val();
    if (fOld) {
      if ((await db.ref(folderPath(newPath)).once('value')).exists()) throw new Error('Det finns redan mappar under det nya namnet – byt till ett annat namn');
      updates[folderPath(path)] = null;
      updates[folderPath(newPath)] = fOld;
    }
    await db.ref().update(updates);
    // Behåll urvalet om den omdöpta nivån var vald
    if (state.sel.slice(0, level + 1).every((s, i) => s && key(s.namn) === key(path[i]))) {
      state.sel[level] = { key: key(newName), namn: newName };
      saveSelection();
    }
  }

  async function refreshAfterStructureChange() {
    const keys = state.sel.map(s => s && s.key);
    for (let i = 0; i < 5; i++) state.sel[i] = null;
    await loadLevel(0);
    for (let i = 0; i < 5 && keys[i]; i++) {
      const it = state.lists[i].find(x => x.key === keys[i]); if (!it) break;
      state.sel[i] = it; if (i < 4) await loadLevel(i + 1);
    }
    syncPickerUI(); saveSelection();
    if (complete()) loadCurrentCode(); else showEmpty();
  }

  // ---------------------------------------------------------------------------
  buildPicker();
  MF.authReady.then(restoreSelection).catch(err => toast('Kunde inte läsa databasen: ' + err.message, true));
})();
