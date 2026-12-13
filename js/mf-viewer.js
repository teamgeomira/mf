/*!
 * MF Underlag · js/mf-viewer.js – publik visare (viewer.html)
 * Samma länkformat som tidigare: ?company=&project=&supplier=&part=&code=
 * Äldre länkar utan supplier/part (3 nivåer) stöds också. Endast läsning.
 */
(function () {
  'use strict';
  const { LEVELS, esc, fmtSize, fmtDate, fileType, loadCode, download, preview, copyText, toast } = MF;
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const LS_LAYOUT = 'mf_viewer_layout';
  let layout = localStorage.getItem(LS_LAYOUT) || 'grid';
  let data = null;
  let lists = {};

  $('#year').textContent = new Date().getFullYear();
  const qp = new URLSearchParams(location.search);
  const company = qp.get('company'), project = qp.get('project'), supplier = qp.get('supplier'), part = qp.get('part'), code = qp.get('code');

  function fail(title, text) {
    $('#title').textContent = title;
    $('#content').innerHTML = `<div class="empty"><i class="fas fa-link-slash"></i><h4>${esc(title)}</h4><p>${esc(text)}</p></div>`;
    $('#stats').innerHTML = '';
  }

  async function init() {
    if (!company || !project || !code) return fail('Ogiltig länk', 'Länken saknar företag, projekt eller kod. Be avsändaren om en ny länk.');
    const parts = (supplier && part) ? [company, project, supplier, part, code] : [company, project, code];
    const levels = parts.length === 5 ? LEVELS : [LEVELS[0], LEVELS[1], LEVELS[4]];
    document.title = `${code} – Underlag · Team Geomira`;
    $('#title').textContent = code;
    $('#crumbs').innerHTML = parts.slice(0, -1).map((n, i) => `<span class="crumb"><i class="fas ${levels[i].icon}"></i>${esc(n)}</span>`)
      .join('<span class="crumb-sep"><i class="fas fa-chevron-right"></i></span>');
    try {
      data = await loadCode(parts);
    } catch (e) {
      return fail('Kunde inte hämta underlaget', e.message);
    }
    if (data.beskrivning) $('#descBox').innerHTML = `<div class="desc"><i class="fas fa-circle-info"></i><div>${esc(data.beskrivning)}</div></div>`;
    $('#btnAll').disabled = data.count === 0;
    render();
  }

  function card(f, i, list) {
    const t = fileType(f.name);
    const thumb = (layout === 'grid' && MF.thumbUrl(f));
    return `<div class="file" data-list="${list}" data-idx="${i}">
      <div class="ficon" style="color:${t.color}" data-a="view">${thumb ? `<img loading="lazy" alt="" src="${esc(MF.thumbUrl(f))}" onerror="this.outerHTML='<i class=&quot;fas ${t.icon}&quot;></i>'">` : `<i class="fas ${t.icon}"></i>`}</div>
      <div class="fmeta" data-a="view" title="Förhandsvisa">
        <div class="fname">${hl(f.name)}</div>
        <div class="fsub">${fmtSize(f.size)}${f.date ? ' · ' + fmtDate(f.date) : ''}</div>
      </div>
      <div class="factions">
        <button class="icon-btn" data-a="view" title="Förhandsvisa"><i class="fas fa-eye"></i></button>
        <button class="icon-btn" data-a="dl" title="Ladda ner"><i class="fas fa-download"></i></button>
      </div></div>`;
  }
  function hl(name) {
    const t = $('#q').value.toLowerCase().trim();
    const i = t ? name.toLowerCase().indexOf(t) : -1;
    if (i < 0) return esc(name);
    return esc(name.slice(0, i)) + '<mark>' + esc(name.slice(i, i + t.length)) + '</mark>' + esc(name.slice(i + t.length));
  }

  function render() {
    if (!data) return;
    $$('.seg [data-layout]').forEach(b => b.classList.toggle('active', b.dataset.layout === layout));
    const t = $('#q').value.toLowerCase().trim();
    const match = f => !t || f.name.toLowerCase().includes(t);
    const total = data.count;
    const size = data.loose.concat(...data.folders.map(f => f.files)).reduce((s, f) => s + (Number(f.size) || 0), 0);
    $('#stats').innerHTML = `<span class="stat"><b>${total}</b> filer</span>` + (data.folders.length ? `<span class="stat"><b>${data.folders.length}</b> mappar</span>` : '') + `<span class="stat"><b>${fmtSize(size)}</b></span>`;
    if (total === 0) {
      $('#content').innerHTML = '<div class="empty"><i class="fas fa-folder-open"></i><h4>Inga filer ännu</h4><p>Det finns inga dokument för den här koden just nu.</p></div>';
      return;
    }
    lists = {};
    let html = '';
    const single = data.folders.filter(f => f.files.length).length + (data.loose.length ? 1 : 0) <= 1;
    data.folders.forEach((fo, n) => {
      const files = fo.files.filter(match);
      if (!files.length) return;
      lists['f' + n] = files;
      html += `<div class="folder">
        <div class="folder-head"><i class="fas fa-chevron-down chev"></i><i class="fas fa-folder-open fi"></i>
          <span class="folder-name">${esc(fo.name)}</span><span class="folder-count">${files.length}</span></div>
        <div class="folder-body"><div class="files ${layout}">${files.map((f, i) => card(f, i, 'f' + n)).join('')}</div></div></div>`;
    });
    const loose = data.loose.filter(match);
    if (loose.length) {
      lists.loose = loose;
      html += single && !html
        ? `<div class="files ${layout}">${loose.map((f, i) => card(f, i, 'loose')).join('')}</div>`
        : `<div class="folder"><div class="folder-head"><i class="fas fa-chevron-down chev"></i><i class="fas fa-file-lines fi" style="color:var(--gm-indigo)"></i>
            <span class="folder-name">Dokument</span><span class="folder-count">${loose.length}</span></div>
            <div class="folder-body"><div class="files ${layout}">${loose.map((f, i) => card(f, i, 'loose')).join('')}</div></div></div>`;
    }
    $('#content').innerHTML = html || '<div class="empty"><i class="fas fa-magnifying-glass"></i><h4>Inga filer matchar sökningen</h4></div>';
  }

  $('#content').addEventListener('click', (e) => {
    const fileEl = e.target.closest('.file');
    const a = e.target.closest('[data-a]');
    if (fileEl && a) {
      const list = lists[fileEl.dataset.list]; const i = Number(fileEl.dataset.idx);
      if (a.dataset.a === 'view') preview(list, i);
      if (a.dataset.a === 'dl') download(list[i]);
      return;
    }
    const head = e.target.closest('.folder-head');
    if (head) head.parentElement.classList.toggle('closed');
  });
  $('#q').addEventListener('input', render);
  $$('.seg [data-layout]').forEach(b => b.addEventListener('click', () => { layout = b.dataset.layout; localStorage.setItem(LS_LAYOUT, layout); render(); }));

  $('#btnShare').addEventListener('click', async () => {
    if (navigator.share) { try { await navigator.share({ title: document.title, url: location.href }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    copyText(location.href, '✓ Länken kopierad');
  });

  // Ladda ner alla som ZIP (JSZip laddas först vid behov)
  $('#btnAll').addEventListener('click', async () => {
    if (!data || !data.count) return;
    const btn = $('#btnAll'); btn.disabled = true;
    const orig = btn.innerHTML;
    try {
      if (!window.JSZip) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js'; s.onload = res; s.onerror = () => rej(new Error('Kunde inte ladda ZIP-verktyget')); document.head.appendChild(s); });
      const zip = new JSZip();
      const all = data.loose.map(f => ({ f, dir: '' })).concat(...data.folders.map(fo => fo.files.map(f => ({ f, dir: fo.name.replace(/[\\/:*?"<>|]/g, '_') + '/' }))));
      let done = 0, failed = 0;
      for (const { f, dir } of all) {
        btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> ${done + 1}/${all.length}`;
        try {
          const r = await fetch(MF.attachmentUrl(f) || f.view);
          if (!r.ok) throw new Error(r.status);
          zip.file(dir + f.name, await r.blob());
        } catch (e) { failed++; }
        done++;
      }
      btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Packar …';
      const blob = await zip.generateAsync({ type: 'blob' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = (code || 'underlag').replace(/[\\/:*?"<>|]/g, '_') + '.zip';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast(failed ? `ZIP skapad – ${failed} fil(er) kunde inte hämtas` : '✓ ZIP-fil nedladdad', failed > 0);
    } catch (e) { toast(e.message, true); }
    btn.innerHTML = orig; btn.disabled = false;
  });

  init();
})();
