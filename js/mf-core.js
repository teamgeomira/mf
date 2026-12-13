/*!
 * MF Underlag · js/mf-core.js
 * Delad kärna för admin (index.html) och visare (viewer.html).
 * Datamodellen är OFÖRÄNDRAD jämfört med tidigare versioner:
 *   foretag/{F}/projekt/{P}/leverantörer/{L}/delar/{D}/koder/{K} = { namn }
 *   underlag/{F}/{P}[/{L}/{D}]/{K} = { beskrivning, foretag, projekt, leverantor, del, kod, skapad, uppdaterad,
 *                                       filer/{id} = { filnamn, storlek, datum, typ, visningsUrl, nedladdningsUrl } }
 *   folder_structure/{F}/{P}/{L}/{D}/{K}/{mappId} = { name, createdAt,
 *                                       files/{id} = { filename, size, date, previewUrl, downloadUrl, folder } }
 * Nycklar bildas med samma regel som tidigare (rensaNyckel).
 * © Team Geomira AB
 */
(function () {
  'use strict';

  const FIREBASE_CONFIG = {
    apiKey: "AIzaSyBLEjSvzn2nDPTirWF765bPpb6cEo_WnoE",
    authDomain: "underlag01.firebaseapp.com",
    databaseURL: "https://underlag01-default-rtdb.europe-west1.firebasedatabase.app",
    projectId: "underlag01",
    storageBucket: "underlag01.firebasestorage.app",
    messagingSenderId: "279884641652",
    appId: "1:279884641652:web:f29d85d8f05bb102292821"
  };
  const CLOUDINARY = { cloud: 'dc1zqri3o', preset: 'team01' };
  const RAW_LIMIT = 10 * 1024 * 1024;     // Cloudinary gratisplan: 10 MB för rå-filer (DWG, ZIP …)
  const MEDIA_LIMIT = 100 * 1024 * 1024;  // video
  const IMAGE_LIMIT = 10 * 1024 * 1024;   // bilder/PDF

  if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
  const db = firebase.database();

  // Anonym inloggning (krävs när de säkra reglerna är aktiva). Fungerar även om
  // inloggningsmetoden ännu inte är aktiverad – då fortsätter appen som förut.
  let authState = 'none';
  const authReady = (firebase.auth ? firebase.auth().signInAnonymously()
    .then(() => { authState = 'anonymous'; })
    .catch(err => { authState = 'unavailable'; console.info('MF: anonym inloggning ej tillgänglig (' + (err && err.code) + ')'); })
    : Promise.resolve());

  // ---------- Nycklar och sökvägar (samma regel som tidigare) ----------
  const key = (s) => !s ? '' : String(s).replace(/\./g, '-').replace(/[#$\[\]\/]/g, '_').replace(/\s+/g, '_');
  const LEVELS = [
    { id: 'foretag', label: 'Företag', plural: 'Företag', icon: 'fa-building', child: 'projekt' },
    { id: 'projekt', label: 'Projekt', plural: 'Projekt', icon: 'fa-diagram-project', child: 'leverantörer' },
    { id: 'leverantor', label: 'Leverantör', plural: 'Leverantörer', icon: 'fa-truck', child: 'delar' },
    { id: 'del', label: 'Del', plural: 'Delar', icon: 'fa-puzzle-piece', child: 'koder' },
    { id: 'kod', label: 'Kod', plural: 'Koder', icon: 'fa-tag', child: null }
  ];
  const CHILD_KEYS = ['projekt', 'leverantörer', 'delar', 'koder'];

  /** Sökväg i hierarkin för de första n namnen, t.ex. ['NCC','Projekt'] → foretag/NCC/projekt/Projekt */
  function hierPath(names) {
    let p = 'foretag';
    names.forEach((n, i) => { p += '/' + key(n); if (i < names.length - 1) p += '/' + CHILD_KEYS[i]; });
    return p;
  }
  function childListPath(names) { return names.length === 0 ? 'foretag' : hierPath(names) + '/' + CHILD_KEYS[names.length - 1]; }
  const underlagPath = (parts) => 'underlag/' + parts.map(key).join('/');
  const folderPath = (parts) => 'folder_structure/' + parts.map(key).join('/');

  // ---------- Hjälpfunktioner ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (typeof u === 'string' && /^https:\/\//i.test(u)) ? u : '';
  function fmtSize(b) {
    b = Number(b) || 0; if (b === 0) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB']; const i = Math.min(3, Math.floor(Math.log(b) / Math.log(1024)));
    return (b / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + u[i];
  }
  function fmtDate(d) {
    const x = new Date(d); if (isNaN(x)) return '';
    return x.toLocaleDateString('sv-SE', { year: 'numeric', month: 'short', day: 'numeric' });
  }
  const ext = (name) => (String(name || '').split('.').pop() || '').toLowerCase();
  const TYPES = {
    pdf: { icon: 'fa-file-pdf', color: '#d93025', kind: 'pdf' },
    image: { icon: 'fa-file-image', color: '#1a73e8', kind: 'image' },
    video: { icon: 'fa-file-video', color: '#8e24aa', kind: 'video' },
    audio: { icon: 'fa-file-audio', color: '#00897b', kind: 'audio' },
    cad: { icon: 'fa-compass-drafting', color: '#e8710a', kind: 'cad' },
    archive: { icon: 'fa-file-zipper', color: '#b06000', kind: 'archive' },
    word: { icon: 'fa-file-word', color: '#185abc', kind: 'office' },
    excel: { icon: 'fa-file-excel', color: '#188038', kind: 'office' },
    ppt: { icon: 'fa-file-powerpoint', color: '#c5221f', kind: 'office' },
    text: { icon: 'fa-file-lines', color: '#5f6368', kind: 'text' },
    geo: { icon: 'fa-map-location-dot', color: '#6f74b7', kind: 'text' },
    other: { icon: 'fa-file', color: '#7c7891', kind: 'other' }
  };
  function fileType(name) {
    const e = ext(name);
    if (e === 'pdf') return TYPES.pdf;
    if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'heic', 'tif', 'tiff'].includes(e)) return TYPES.image;
    if (['mp4', 'webm', 'mov', 'avi', 'm4v'].includes(e)) return TYPES.video;
    if (['mp3', 'wav', 'm4a', 'ogg'].includes(e)) return TYPES.audio;
    if (['dwg', 'dxf', 'dgn', 'ifc', 'rvt'].includes(e)) return TYPES.cad;
    if (['zip', 'rar', '7z', 'gz', 'tar'].includes(e)) return TYPES.archive;
    if (['doc', 'docx', 'odt', 'rtf'].includes(e)) return TYPES.word;
    if (['xls', 'xlsx', 'ods'].includes(e)) return TYPES.excel;
    if (['ppt', 'pptx', 'odp'].includes(e)) return TYPES.ppt;
    if (['geo', 'gsi', 'kof', 'sos', 'xml', 'landxml', 'gml', 'kml', 'gpx', 'json', 'geojson'].includes(e)) return TYPES.geo;
    if (['txt', 'csv', 'log', 'md', 'tsv', 'dat', 'pts', 'xyz'].includes(e)) return TYPES.text;
    return TYPES.other;
  }

  /** Gemensamt filformat oavsett om filen kommer från underlag/filer eller folder_structure */
  function normUnderlagFile(id, f) {
    return { id, source: 'underlag', name: f.filnamn || id, size: f.storlek || 0, date: f.datum || '',
      view: safeUrl(f.visningsUrl), download: safeUrl(f.nedladdningsUrl || f.visningsUrl) };
  }
  function normFolderFile(id, f, folderId) {
    return { id, source: 'folder', folderId, name: f.filename || id, size: f.size || 0, date: f.date || '',
      view: safeUrl(f.previewUrl), download: safeUrl(f.downloadUrl || f.previewUrl) };
  }
  const byName = (a, b) => a.name.localeCompare(b.name, 'sv', { numeric: true });

  /** Läser allt material för en kod. parts = [F,P,L,D,K] eller äldre [F,P,K]. */
  async function loadCode(parts) {
    const [uSnap, fSnap] = await Promise.all([
      db.ref(underlagPath(parts)).once('value'),
      parts.length === 5 ? db.ref(folderPath(parts)).once('value') : Promise.resolve(null)
    ]);
    const u = uSnap.val() || {};
    const loose = Object.entries(u.filer || {}).map(([id, f]) => normUnderlagFile(id, f || {})).sort(byName);
    const folders = Object.entries((fSnap && fSnap.val()) || {})
      .filter(([, m]) => m && typeof m === 'object')
      .map(([id, m]) => ({ id, name: m.name || id.replace(/_/g, ' '), createdAt: m.createdAt || '',
        files: Object.entries(m.files || {}).map(([fid, f]) => normFolderFile(fid, f || {}, id)).sort(byName) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'sv', { numeric: true }));
    return { beskrivning: u.beskrivning || '', meta: u, loose, folders,
      count: loose.length + folders.reduce((n, f) => n + f.files.length, 0) };
  }

  /** Bygger publik visningslänk (samma parametrar som tidigare) */
  function viewerLink(parts) {
    const base = location.href.split('#')[0].split('?')[0].replace(/index\.html$/, '').replace(/[^/]*$/, '');
    const p = new URLSearchParams();
    if (parts.length === 5) {
      p.set('company', parts[0]); p.set('project', parts[1]); p.set('supplier', parts[2]); p.set('part', parts[3]); p.set('code', parts[4]);
    } else {
      p.set('company', parts[0]); p.set('project', parts[1]); p.set('code', parts[parts.length - 1]);
    }
    return base + 'viewer.html?' + p.toString();
  }

  /** Nedladdnings-URL som tvingar "Spara som" när Cloudinary stödjer det */
  function attachmentUrl(file) {
    const u = file.view || file.download;
    if (/\/(image|video)\/upload\//.test(u) && !/fl_attachment/.test(u)) return u.replace('/upload/', '/upload/fl_attachment/');
    return (file.download || u).replace(/\?fl_attachment$/, '');
  }

  async function download(file) {
    const url = attachmentUrl(file) || file.view;
    if (!url) { toast('Filen saknar länk', true); return; }
    try {
      toast('Laddar ner ' + file.name + ' …');
      const r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const blob = await r.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = file.name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      toast('✓ ' + file.name + ' nedladdad');
    } catch (e) {
      window.open(url, '_blank', 'noopener');
    }
  }

  // ---------- Uppladdning till Cloudinary (med förlopp) ----------
  function uploadLimit(file) {
    const t = fileType(file.name).kind;
    if (t === 'video' || t === 'audio') return MEDIA_LIMIT;
    if (t === 'image' || t === 'pdf') return IMAGE_LIMIT;
    return RAW_LIMIT;
  }
  function uploadFile(file, publicIdBase, onProgress) {
    return new Promise((resolve, reject) => {
      if (file.size > uploadLimit(file)) {
        reject(new Error(`${file.name} är ${fmtSize(file.size)} – maxstorlek för denna filtyp är ${fmtSize(uploadLimit(file))}. Komprimera eller dela upp filen.`));
        return;
      }
      const fd = new FormData();
      const safe = file.name.replace(/[^a-zA-Z0-9åäöÅÄÖ.\-]/g, '_');
      fd.append('file', file);
      fd.append('upload_preset', CLOUDINARY.preset);
      fd.append('public_id', publicIdBase + '/' + Date.now() + '_' + safe);
      fd.append('resource_type', 'auto');
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `https://api.cloudinary.com/v1_1/${CLOUDINARY.cloud}/auto/upload`);
      xhr.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      xhr.onload = () => {
        let data = {}; try { data = JSON.parse(xhr.responseText); } catch (e) {}
        if (xhr.status >= 200 && xhr.status < 300 && data.secure_url) resolve(data);
        else reject(new Error((data.error && data.error.message) || ('Uppladdning misslyckades (' + xhr.status + ')')));
      };
      xhr.onerror = () => reject(new Error('Nätverksfel vid uppladdning'));
      xhr.send(fd);
    });
  }

  // ---------- UI: toast, dialoger, förhandsvisning ----------
  function toast(msg, isError) {
    let box = document.getElementById('mf-toasts');
    if (!box) { box = document.createElement('div'); box.id = 'mf-toasts'; box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
    const t = document.createElement('div');
    t.className = 'mf-toast' + (isError ? ' err' : '');
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, isError ? 5000 : 2600);
  }

  function dialog({ title, message = '', input = null, okText = 'OK', cancelText = 'Avbryt', danger = false }) {
    return new Promise((resolve) => {
      const ov = document.createElement('div');
      ov.className = 'mf-overlay';
      ov.innerHTML = `<div class="mf-dialog" role="dialog" aria-modal="true" aria-labelledby="mfdlg-t">
        <h3 id="mfdlg-t">${esc(title)}</h3>
        ${message ? `<p>${esc(message)}</p>` : ''}
        ${input !== null ? `<input class="mf-input" type="text" value="${esc(input)}" />` : ''}
        <div class="mf-dialog-actions">
          ${cancelText ? `<button type="button" class="btn btn-ghost" data-a="cancel">${esc(cancelText)}</button>` : ''}
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-a="ok">${esc(okText)}</button>
        </div></div>`;
      document.body.appendChild(ov);
      const inp = ov.querySelector('input');
      const close = (val) => { ov.remove(); document.removeEventListener('keydown', onKey, true); resolve(val); };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.stopPropagation(); close(null); }
        if (e.key === 'Enter') { e.preventDefault(); close(inp ? inp.value.trim() : true); }
      };
      document.addEventListener('keydown', onKey, true);
      ov.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]');
        if (a) close(a.dataset.a === 'ok' ? (inp ? inp.value.trim() : true) : null);
        else if (e.target === ov) close(null);
      });
      setTimeout(() => (inp || ov.querySelector('[data-a="ok"]')).focus(), 20);
      if (inp) inp.select();
    });
  }
  const confirmDialog = (title, message, okText = 'Ta bort') => dialog({ title, message, okText, danger: true });
  const promptDialog = (title, value = '', okText = 'Spara') => dialog({ title, input: value, okText });

  // Förhandsvisning med bläddring mellan filer
  let pv = null;
  function preview(list, index) {
    if (!pv) {
      pv = document.createElement('div');
      pv.className = 'mf-preview';
      pv.innerHTML = `<div class="mf-preview-bar">
          <div class="mf-preview-title"><i class="fas"></i><span></span><small></small></div>
          <div class="mf-preview-actions">
            <button type="button" class="icon-btn" data-a="prev" title="Föregående (←)"><i class="fas fa-chevron-left"></i></button>
            <span class="mf-preview-count"></span>
            <button type="button" class="icon-btn" data-a="next" title="Nästa (→)"><i class="fas fa-chevron-right"></i></button>
            <a class="icon-btn" data-a="open" target="_blank" rel="noopener" title="Öppna i ny flik"><i class="fas fa-up-right-from-square"></i></a>
            <button type="button" class="icon-btn" data-a="dl" title="Ladda ner"><i class="fas fa-download"></i></button>
            <button type="button" class="icon-btn" data-a="close" title="Stäng (Esc)"><i class="fas fa-xmark"></i></button>
          </div></div>
        <div class="mf-preview-body"></div>`;
      document.body.appendChild(pv);
      pv.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]');
        if (!a) { if (e.target === pv) closePreview(); return; }
        if (a.dataset.a === 'close') closePreview();
        if (a.dataset.a === 'prev') show(pv._i - 1);
        if (a.dataset.a === 'next') show(pv._i + 1);
        if (a.dataset.a === 'dl') download(pv._list[pv._i]);
      });
      document.addEventListener('keydown', (e) => {
        if (!pv.classList.contains('open')) return;
        if (e.key === 'Escape') closePreview();
        if (e.key === 'ArrowLeft') show(pv._i - 1);
        if (e.key === 'ArrowRight') show(pv._i + 1);
      });
    }
    pv._list = list;
    document.body.classList.add('mf-noscroll');
    pv.classList.add('open');
    show(index);
  }
  function closePreview() {
    if (!pv) return;
    pv.classList.remove('open');
    pv.querySelector('.mf-preview-body').innerHTML = '';
    document.body.classList.remove('mf-noscroll');
  }
  function show(i) {
    const list = pv._list; if (!list.length) return;
    i = (i + list.length) % list.length; pv._i = i;
    const f = list[i]; const t = fileType(f.name); const url = f.view || f.download;
    pv.querySelector('.mf-preview-title i').className = 'fas ' + t.icon;
    pv.querySelector('.mf-preview-title i').style.color = t.color;
    pv.querySelector('.mf-preview-title span').textContent = f.name;
    pv.querySelector('.mf-preview-title small').textContent = [fmtSize(f.size), fmtDate(f.date)].filter(Boolean).join(' · ');
    pv.querySelector('.mf-preview-count').textContent = (i + 1) + ' / ' + list.length;
    pv.querySelector('[data-a="open"]').href = url || '#';
    pv.querySelectorAll('[data-a="prev"],[data-a="next"],.mf-preview-count').forEach(el => el.style.display = list.length > 1 ? '' : 'none');
    const body = pv.querySelector('.mf-preview-body');
    body.innerHTML = '';
    if (!url) { body.innerHTML = '<div class="mf-preview-msg">Filen saknar länk.</div>'; return; }
    if (t.kind === 'pdf') {
      renderPdf(body, url, i);
    } else if (t.kind === 'image' && !['heic', 'tif', 'tiff'].includes(ext(f.name))) {
      body.innerHTML = `<img alt="${esc(f.name)}" src="${esc(url)}">`;
      const img = body.querySelector('img');
      img.addEventListener('click', () => img.classList.toggle('zoom'));
    } else if (t.kind === 'video') {
      body.innerHTML = `<video controls playsinline src="${esc(url)}"></video>`;
    } else if (t.kind === 'audio') {
      body.innerHTML = `<div class="mf-preview-msg"><i class="fas fa-music"></i><audio controls src="${esc(url)}"></audio></div>`;
    } else if (t.kind === 'office') {
      body.innerHTML = `<iframe title="${esc(f.name)}" src="https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(url)}"></iframe>`;
    } else if (t.kind === 'text' && (f.size || 0) < 2 * 1024 * 1024) {
      body.innerHTML = '<div class="mf-preview-msg"><i class="fas fa-spinner fa-spin"></i> Läser fil …</div>';
      fetch(url).then(r => r.ok ? r.text() : Promise.reject(r.status)).then(txt => {
        if (pv._i !== i) return;
        body.innerHTML = '';
        const pre = document.createElement('pre'); pre.className = 'mf-text'; pre.textContent = txt;
        body.appendChild(pre);
      }).catch(() => { body.innerHTML = msgFor(f, t); bindMsg(body, f); });
    } else {
      body.innerHTML = msgFor(f, t); bindMsg(body, f);
    }
  }

  // ---------- PDF via PDF.js (fungerar i alla webbläsare, även mobil) ----------
  const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
  let pdfjsReady = null;
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!pdfjsReady) pdfjsReady = new Promise((res, rej) => {
      const sc = document.createElement('script'); sc.src = PDFJS + 'pdf.min.js';
      sc.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js'; res(window.pdfjsLib); };
      sc.onerror = () => { pdfjsReady = null; rej(new Error('PDF-visaren kunde inte laddas')); };
      document.head.appendChild(sc);
    });
    return pdfjsReady;
  }
  async function renderPdf(body, url, idx) {
    body.innerHTML = '<div class="mf-pdf"><div class="mf-pdf-tools"><button type="button" class="icon-btn" data-z="-" title="Zooma ut"><i class="fas fa-magnifying-glass-minus"></i></button><span class="mf-pdf-zoom">100 %</span><button type="button" class="icon-btn" data-z="+" title="Zooma in"><i class="fas fa-magnifying-glass-plus"></i></button><button type="button" class="icon-btn" data-z="fit" title="Anpassa till bredd"><i class="fas fa-arrows-left-right-to-line"></i></button><span class="mf-pdf-pages"></span></div><div class="mf-pdf-pagesbox"><div class="mf-preview-msg" style="margin:40px auto"><i class="fas fa-spinner fa-spin" style="color:var(--gm-purple)"></i><p>Öppnar PDF …</p></div></div></div>';
    const box = body.querySelector('.mf-pdf-pagesbox');
    try {
      const lib = await loadPdfJs();
      const doc = await lib.getDocument({ url, withCredentials: false }).promise;
      if (pv._i !== idx) return;
      body.querySelector('.mf-pdf-pages').textContent = doc.numPages + (doc.numPages === 1 ? ' sida' : ' sidor');
      let scale = 0, token = 0;
      const fitScale = async () => { const p1 = await doc.getPage(1); const vp = p1.getViewport({ scale: 1 }); return Math.max(0.3, Math.min(4, (box.clientWidth - 24) / vp.width)); };
      const draw = async () => {
        const my = ++token; box.innerHTML = '';
        body.querySelector('.mf-pdf-zoom').textContent = Math.round(scale * 100) + ' %';
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        for (let n = 1; n <= doc.numPages; n++) {
          if (my !== token || pv._i !== idx) return;
          const page = await doc.getPage(n);
          const vp = page.getViewport({ scale });
          const c = document.createElement('canvas');
          c.width = Math.floor(vp.width * dpr); c.height = Math.floor(vp.height * dpr);
          c.style.width = Math.floor(vp.width) + 'px'; c.style.height = Math.floor(vp.height) + 'px';
          box.appendChild(c);
          await page.render({ canvasContext: c.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null }).promise;
        }
      };
      scale = await fitScale(); await draw();
      body.querySelector('.mf-pdf-tools').addEventListener('click', async (e) => {
        const z = e.target.closest('[data-z]'); if (!z) return;
        if (z.dataset.z === '+') scale = Math.min(5, scale * 1.25);
        if (z.dataset.z === '-') scale = Math.max(0.25, scale / 1.25);
        if (z.dataset.z === 'fit') scale = await fitScale();
        draw();
      });
    } catch (err) {
      if (pv._i !== idx) return;
      // Reserv: webbläsarens egen PDF-visare
      body.innerHTML = `<iframe title="PDF" src="${esc(url)}#view=FitH"></iframe>`;
    }
  }

  function msgFor(f, t) {
    const cad = t.kind === 'cad';
    return `<div class="mf-preview-msg">
      <i class="fas ${t.icon}" style="color:${t.color}"></i>
      <h3>${esc(f.name)}</h3>
      <p>${cad ? 'CAD-filer kan inte visas direkt i webbläsaren. Ladda ner filen eller öppna den i en gratis DWG-visare.' : 'Den här filtypen kan inte förhandsvisas. Ladda ner filen för att öppna den.'}</p>
      <div class="mf-preview-msg-actions">
        <button type="button" class="btn btn-primary" data-dl><i class="fas fa-download"></i> Ladda ner</button>
        ${cad ? '<a class="btn btn-outline" href="https://sharecad.org/" target="_blank" rel="noopener"><i class="fas fa-up-right-from-square"></i> Gratis DWG-visare</a>' : ''}
      </div></div>`;
  }
  function bindMsg(body, f) { const b = body.querySelector('[data-dl]'); if (b) b.onclick = () => download(f); }

  /** Miniatyr via Cloudinary (bilder och första sidan i PDF) */
  function thumbUrl(f) {
    const u = f.view || '';
    if (!/\/image\/upload\//.test(u)) return '';
    const k = fileType(f.name).kind;
    if (k === 'image' && !['svg'].includes(ext(f.name))) return u.replace('/upload/', '/upload/c_fill,w_320,h_184,q_auto,f_auto/');
    if (k === 'pdf') return u.replace('/upload/', '/upload/pg_1,c_fill,g_north,w_320,h_184,q_auto/').replace(/\.pdf$/i, '.jpg');
    return '';
  }

  async function copyText(text, okMsg) {
    try { await navigator.clipboard.writeText(text); toast(okMsg || '✓ Kopierat'); }
    catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(okMsg || '✓ Kopierat'); } catch (e2) { toast('Kunde inte kopiera', true); }
      ta.remove();
    }
  }

  window.MF = {
    db, authReady, get authState() { return authState; }, key, LEVELS, CHILD_KEYS, hierPath, childListPath,
    underlagPath, folderPath, esc, safeUrl, fmtSize, fmtDate, ext, fileType, loadCode, viewerLink, attachmentUrl,
    download, uploadFile, uploadLimit, toast, dialog, confirmDialog, promptDialog, preview, closePreview, copyText,
    normFolderFile, normUnderlagFile, thumbUrl
  };
})();
