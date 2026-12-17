// ============================================================
// analyse.js — Onglet « Analyse des villes »
// Recherche, comparaison côte à côte, classement par rendement,
// carte colorée selon le rendement, passage vers le simulateur.
// Données : table Supabase `cities` (DVF + Carte des loyers), via VILLES.
// ============================================================

const AN_MAX_SELECTED = 5;
const AN_RANK_SIZE = 20;
const AN_DEFAULT_CITIES = ['69123', '42218', '33063']; // Lyon, Saint-Étienne, Bordeaux

const anState = {
  type: 'Apt',          // 'Apt' | 'Msn'
  region: '',
  dept: '',
  selected: [],         // codes INSEE
  sortCol: 'rdt',
  sortAsc: false,
  rankTaille: '20000',  // population minimale du classement
  rankBudget: '',       // budget max pour la surface de référence
  map: null,
  mapLayer: null,
  popCity: null,        // code INSEE affiché, ou 'all' (toutes, base 100)
  popRange: 50,         // années affichées (0 = tout)
  popHist: {},          // code INSEE -> {annee: pop} | null si absent
  popChart: null,
  popUnavailable: false,
};
const AN_POP_RANGES = [
  { y: 1, label: '1 an' }, { y: 5, label: '5 ans' }, { y: 10, label: '10 ans' },
  { y: 20, label: '20 ans' }, { y: 50, label: '50 ans' }, { y: 80, label: '80 ans' }, { y: 0, label: 'Tout' },
];
const AN_BUDGET_SURFACE = 45; // m², surface de référence du filtre budget

// ── Helpers ───────────────────────────────────────────────────
function anEsc(t) {
  return String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function anNorm(t) {
  return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[-'’]/g, ' ').replace(/\s+/g, ' ').toLowerCase().trim();
}
function anCity(insee) { return VILLES.find(v => v.insee === insee); }
function anPrix(v)  { return anState.type === 'Apt' ? v.Prix_m2_Apt : v.Prix_m2_Msn; }
function anLoyer(v) { return anState.type === 'Apt' ? v.Loyer_m2_Apt : v.Loyer_m2_Msn; }
// Rendement brut estimé (%) = loyer m² × 12 / prix m²
function anRdt(v) {
  const p = anPrix(v), l = anLoyer(v);
  return p > 0 && l > 0 ? (l * 12 / p) * 100 : null;
}
function anFmt(n, d = 0) {
  return n == null || !isFinite(n) || n === 0 ? '—' : n.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });
}
// Couleur selon le rendement brut
function anRdtColor(r) {
  if (r == null) return '#4e5a6e';
  if (r >= 7)   return '#34d399';
  if (r >= 5.5) return '#2dd4bf';
  if (r >= 4)   return '#c9a84c';
  return '#f87171';
}
function anTypeLabel() { return anState.type === 'Apt' ? 'appartement' : 'maison'; }
function anInScope(v) {
  return (!anState.region || v.Région === anState.region) && (!anState.dept || v.Dept === anState.dept);
}

// ── Gabarit de l'onglet ───────────────────────────────────────
function renderAnalyseTab() {
  return `
<div id="tab-analyse" class="tab-content active">
  <div class="an-controls card">
    <div class="an-search sg">
      <label for="anSearch">Ajouter une ville à comparer</label>
      <input type="text" id="anSearch" autocomplete="off" placeholder="Tapez une ville (ex : Nantes)">
      <div id="anDropdown" class="an-dropdown" style="display:none;"></div>
    </div>
    <div class="sg">
      <label for="anRegion">Région</label>
      <select id="anRegion"><option value="">Toutes les régions</option></select>
    </div>
    <div class="sg">
      <label for="anDept">Département</label>
      <select id="anDept"><option value="">Tous les départements</option></select>
    </div>
    <div class="sg">
      <label>Type de bien</label>
      <div class="toggle-group an-type">
        <button class="toggle-btn active" data-antype="Apt">Appartement</button>
        <button class="toggle-btn" data-antype="Msn">Maison</button>
      </div>
    </div>
  </div>

  <div id="anChips" class="chips-wrap an-chips"></div>

  <div class="section">
    <div class="section-title">Comparaison</div>
    <div id="anCards" class="an-cards"></div>
    <div class="table-wrap" id="anTableWrap" style="margin-top:16px;">
      <table id="anTable">
        <thead><tr>
          <th data-ansort="Ville">Ville</th>
          <th data-ansort="Dept">Dépt</th>
          <th data-ansort="pop">Population</th>
          <th data-ansort="prix">Prix m²</th>
          <th data-ansort="loyer">Loyer m²</th>
          <th data-ansort="rdt">Rdt brut</th>
          <th></th>
        </tr></thead>
        <tbody id="anTbody"></tbody>
      </table>
    </div>
  </div>

  <div class="section" id="anPopSection">
    <div class="section-title">Évolution de la population</div>
    <div class="card an-pop">
      <div class="an-pop-bar">
        <div class="an-seg" id="anPopCities"></div>
        <div class="an-seg" id="anPopRanges">
          ${AN_POP_RANGES.map(r => `<button class="an-seg-btn${r.y === anState.popRange ? ' active' : ''}" data-anrange="${r.y}">${r.label}</button>`).join('')}
        </div>
      </div>
      <div id="anPopStats" class="an-pop-stats"></div>
      <div class="an-pop-chart"><canvas id="anPopChart"></canvas></div>
      <div id="anPopNote" class="an-note"></div>
    </div>
  </div>

  <div class="an-grid">
    <div class="section">
      <div class="section-title">Meilleurs rendements bruts</div>
      <div class="an-rank-filters">
        <div class="sg">
          <label for="anTaille">Taille de ville</label>
          <select id="anTaille">
            <option value="0">Toutes</option>
            <option value="20000" selected>Plus de 20 000 hab.</option>
            <option value="50000">Plus de 50 000 hab.</option>
            <option value="100000">Plus de 100 000 hab.</option>
          </select>
        </div>
        <div class="sg">
          <label for="anBudget">Budget pour ${AN_BUDGET_SURFACE} m²</label>
          <select id="anBudget">
            <option value="">Tous budgets</option>
            <option value="100000">Moins de 100 000 €</option>
            <option value="150000">Moins de 150 000 €</option>
            <option value="200000">Moins de 200 000 €</option>
            <option value="300000">Moins de 300 000 €</option>
          </select>
        </div>
      </div>
      <div id="anRankScope" class="an-note"></div>
      <div id="anRanking" class="card an-ranking"></div>
    </div>
    <div class="section">
      <div class="section-title">Carte des rendements</div>
      <div class="map-card"><div id="anMap"></div></div>
      <div class="an-legend">
        <span><i style="background:#f87171"></i>moins de 4 %</span>
        <span><i style="background:#c9a84c"></i>4 à 5,5 %</span>
        <span><i style="background:#2dd4bf"></i>5,5 à 7 %</span>
        <span><i style="background:#34d399"></i>7 % et plus</span>
      </div>
      <p class="an-note">Vue large : rendement brut moyen par département, pondéré par la population des villes suivies. Zoomez ou cliquez sur un département pour voir chaque commune.</p>
    </div>
  </div>

  <p class="an-note an-sources">
    Prix : médiane des ventes DVF sur 24 mois. Loyers : Carte des loyers du ministère du Logement (loyers d'annonce, charges comprises).
    Le rendement brut est une estimation (loyer annuel ÷ prix d'achat, hors frais) et peut varier fortement selon le quartier et l'état du bien.
    <span id="anMaj"></span>
  </p>
</div>`;
}

// ── Initialisation (appelée par initApp après chargement des villes) ──
function initAnalyse() {
  if (!document.getElementById('tab-analyse')) return;
  anPopulateRegions();
  anPopulateDepts();

  const search = document.getElementById('anSearch');
  search.addEventListener('input', anOnSearch);
  search.addEventListener('focus', anOnSearch);
  search.addEventListener('blur', () => setTimeout(() => { document.getElementById('anDropdown').style.display = 'none'; }, 180));
  search.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      const first = document.querySelector('#anDropdown [data-anadd]');
      if (first) { e.preventDefault(); anAdd(first.dataset.anadd); search.value = ''; anOnSearch(); }
    }
  });

  document.getElementById('anRegion').addEventListener('change', e => {
    anState.region = e.target.value; anState.dept = '';
    anPopulateDepts(); anRenderAll();
  });
  document.getElementById('anDept').addEventListener('change', e => { anState.dept = e.target.value; anRenderAll(); });
  document.getElementById('anTaille').addEventListener('change', e => { anState.rankTaille = e.target.value; anRenderRanking(); });
  document.getElementById('anBudget').addEventListener('change', e => { anState.rankBudget = e.target.value; anRenderRanking(); });

  document.querySelectorAll('[data-antype]').forEach(b => b.addEventListener('click', () => {
    anState.type = b.dataset.antype;
    document.querySelectorAll('[data-antype]').forEach(x => x.classList.toggle('active', x === b));
    anRenderAll();
  }));
  document.querySelectorAll('#anTable th[data-ansort]').forEach(th => th.addEventListener('click', () => {
    const c = th.dataset.ansort;
    if (anState.sortCol === c) anState.sortAsc = !anState.sortAsc;
    else { anState.sortCol = c; anState.sortAsc = c === 'Ville' || c === 'Dept'; }
    anRenderTable();
  }));

  document.getElementById('anPopRanges').addEventListener('click', e => {
    const b = e.target.closest('[data-anrange]'); if (!b) return;
    anState.popRange = +b.dataset.anrange;
    document.querySelectorAll('[data-anrange]').forEach(x => x.classList.toggle('active', x === b));
    anRenderPop();
  });
  document.getElementById('anPopCities').addEventListener('click', e => {
    const b = e.target.closest('[data-anpopcity]'); if (!b) return;
    anState.popCity = b.dataset.anpopcity;
    anRenderPop();
  });

  // Délégation : boutons ajouter / retirer / simuler, partout dans l'onglet (y compris popups de la carte)
  document.getElementById('tab-analyse').addEventListener('mousedown', anOnAction);
  document.getElementById('tab-analyse').addEventListener('click', anOnAction);

  // Villes de départ : ?villes=69123,33063 dans l'URL, sinon un exemple
  const qs = new URLSearchParams(location.search).get('villes');
  const start = qs ? qs.split(',').filter(c => anCity(c)) : AN_DEFAULT_CITIES.filter(c => anCity(c));
  anState.selected = start.slice(0, AN_MAX_SELECTED);

  const maj = document.getElementById('anMaj');
  if (maj && typeof VILLES_MAJ !== 'undefined' && VILLES_MAJ) maj.textContent = `Données mises à jour le ${new Date(VILLES_MAJ).toLocaleDateString('fr-FR')}.`;

  anRenderAll();
}

// Un clic (ou mousedown pour la liste déroulante) sur un bouton d'action
function anOnAction(e) {
  const el = e.target.closest('[data-anadd],[data-anremove],[data-ansim]');
  if (!el) return;
  const inDropdown = !!el.closest('#anDropdown');
  // La liste déroulante agit au mousedown (avant le blur du champ), le reste au clic
  if (inDropdown !== (e.type === 'mousedown')) return;
  e.preventDefault();
  if (el.dataset.anadd) {
    anAdd(el.dataset.anadd);
    if (inDropdown) { document.getElementById('anSearch').value = ''; document.getElementById('anDropdown').style.display = 'none'; }
  } else if (el.dataset.anremove) {
    anRemove(el.dataset.anremove);
  } else if (el.dataset.ansim) {
    anSimulate(el.dataset.ansim);
  }
}

// ── Filtres région / département ──────────────────────────────
function anPopulateRegions() {
  const sel = document.getElementById('anRegion');
  const regions = [...new Set(VILLES.map(v => v.Région).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  sel.innerHTML = '<option value="">Toutes les régions</option>' +
    regions.map(r => `<option value="${anEsc(r)}">${anEsc(r)}</option>`).join('');
}
function anPopulateDepts() {
  const sel = document.getElementById('anDept');
  const src = anState.region ? VILLES.filter(v => v.Région === anState.region) : VILLES;
  const depts = [...new Map(src.map(v => [v.Dept, v.Département])).entries()]
    .filter(([c]) => c).sort((a, b) => a[0].localeCompare(b[0]));
  sel.innerHTML = '<option value="">Tous les départements</option>' +
    depts.map(([c, n]) => `<option value="${anEsc(c)}">${anEsc(c)} · ${anEsc(n)}</option>`).join('');
  sel.value = anState.dept;
}

// ── Recherche ─────────────────────────────────────────────────
function anOnSearch() {
  const input = document.getElementById('anSearch');
  const dd = document.getElementById('anDropdown');
  const q = anNorm(input.value);
  const byPop = (a, b) => b['2022'] - a['2022'];
  const src = VILLES.filter(anInScope);
  let m = q ? src.filter(v => anNorm(v.Ville).startsWith(q)).sort(byPop) : [...src].sort(byPop);
  if (q && m.length < 5) m = m.concat(src.filter(v => !anNorm(v.Ville).startsWith(q) && anNorm(v.Ville).includes(q)).sort(byPop));
  m = m.slice(0, 20);
  if (!m.length) { dd.innerHTML = '<div class="an-dd-empty">Aucune ville correspondante</div>'; dd.style.display = 'block'; return; }
  dd.innerHTML = m.map(v => {
    const on = anState.selected.includes(v.insee);
    return `<div class="an-dd-row${on ? ' on' : ''}" data-anadd="${anEsc(v.insee)}">
      <span>${anEsc(v.Ville)} <small>${anEsc(v.Département || '')} (${anEsc(v.Dept)})</small></span>
      <small>${on ? 'déjà ajoutée' : anFmt(v['2022']) + ' hab.'}</small></div>`;
  }).join('');
  dd.style.display = 'block';
}

// ── Sélection ─────────────────────────────────────────────────
function anAdd(insee) {
  if (!anCity(insee) || anState.selected.includes(insee)) return;
  if (anState.selected.length >= AN_MAX_SELECTED) {
    if (typeof showToast === 'function') showToast(`${AN_MAX_SELECTED} villes maximum : retirez-en une pour en ajouter une autre.`, 'warn');
    return;
  }
  anState.selected.push(insee);
  anRenderSelection();
}
function anRemove(insee) {
  anState.selected = anState.selected.filter(c => c !== insee);
  anRenderSelection();
}
function anSyncUrl() {
  const qs = new URLSearchParams(location.search);
  if (anState.selected.length) qs.set('villes', anState.selected.join(',')); else qs.delete('villes');
  const s = qs.toString();
  history.replaceState(null, '', location.pathname + (s ? '?' + s : '') + location.hash);
}

// ── Simuler dans cette ville ──────────────────────────────────
function anSimulate(insee) {
  const v = anCity(insee);
  if (!v) return;
  if (typeof pickSimVille === 'function') pickSimVille(v.Ville, v.insee);
  if (typeof setType === 'function') setType(anState.type);
  location.hash = 'simulateur';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ── Rendus ────────────────────────────────────────────────────
function anRenderAll() {
  anRenderMap();
  anRenderSelection();
}
function anRenderSelection() {
  anRenderChips();
  anRenderCards();
  anRenderTable();
  anRenderRanking();
  anRenderMapSelection();
  anSyncUrl();
  anLoadPopHist();
}

function anRenderChips() {
  const el = document.getElementById('anChips');
  el.innerHTML = anState.selected.map(c => {
    const v = anCity(c);
    return `<span class="chip" data-anremove="${anEsc(c)}" title="Retirer">${anEsc(v.Ville)} <span style="opacity:.6;">×</span></span>`;
  }).join('') + (anState.selected.length ? `<span class="an-note">${anState.selected.length}/${AN_MAX_SELECTED} villes</span>` : '');
}

function anRenderCards() {
  const el = document.getElementById('anCards');
  if (!anState.selected.length) {
    el.innerHTML = `<div class="an-empty">Ajoutez une ville avec la recherche, depuis le classement ou en cliquant sur la carte.</div>`;
    return;
  }
  el.innerHTML = anState.selected.map(c => {
    const v = anCity(c), r = anRdt(v);
    return `<div class="an-card">
      <div class="an-card-head">
        <div><div class="an-card-title">${anEsc(v.Ville)}</div>
        <div class="an-card-sub">${anEsc(v.Département)} (${anEsc(v.Dept)}) · ${anFmt(v['2022'])} hab.</div></div>
        <button class="an-x" data-anremove="${anEsc(c)}" aria-label="Retirer ${anEsc(v.Ville)}">×</button>
      </div>
      <div class="an-card-grid">
        <div><div class="an-k">Prix m²</div><div class="an-v">${anFmt(anPrix(v))} €</div></div>
        <div><div class="an-k">Loyer m²</div><div class="an-v" style="color:var(--teal)">${anFmt(anLoyer(v), 1)} €</div></div>
        <div><div class="an-k">Rdt brut</div><div class="an-v" style="color:${anRdtColor(r)}">${anFmt(r, 1)} %</div></div>
        <div><div class="an-k">${AN_BUDGET_SURFACE} m² coûte</div><div class="an-v">${anPrix(v) ? anFmt(Math.round(anPrix(v) * AN_BUDGET_SURFACE / 1000)) + ' k€' : '—'}</div></div>
      </div>
      ${anTrendLine(c)}
      <button class="an-sim" data-ansim="${anEsc(c)}">Simuler dans cette ville →</button>
    </div>`;
  }).join('');
}

function anRenderTable() {
  const wrap = document.getElementById('anTableWrap');
  const tbody = document.getElementById('anTbody');
  if (anState.selected.length < 2) { wrap.style.display = 'none'; return; }
  wrap.style.display = '';
  const val = (v, c) => c === 'Ville' ? v.Ville : c === 'Dept' ? v.Dept : c === 'pop' ? v['2022']
    : c === 'prix' ? anPrix(v) : c === 'loyer' ? anLoyer(v) : anRdt(v);
  const rows = anState.selected.map(anCity).sort((a, b) => {
    const x = val(a, anState.sortCol), y = val(b, anState.sortCol);
    if (typeof x === 'string') return anState.sortAsc ? x.localeCompare(y, 'fr') : y.localeCompare(x, 'fr');
    return anState.sortAsc ? (x ?? -1) - (y ?? -1) : (y ?? -1) - (x ?? -1);
  });
  // Meilleure valeur par colonne (prix le plus bas, loyer et rendement les plus hauts)
  const best = {
    prix: Math.min(...rows.map(anPrix).filter(x => x > 0)),
    loyer: Math.max(...rows.map(anLoyer).filter(x => x > 0)),
    rdt: Math.max(...rows.map(anRdt).filter(x => x != null)),
  };
  const b = (k, x) => x != null && x === best[k] ? ' class="an-best"' : '';
  document.querySelectorAll('#anTable th[data-ansort]').forEach(th => {
    th.classList.toggle('sorted', th.dataset.ansort === anState.sortCol);
    th.dataset.dir = th.dataset.ansort === anState.sortCol ? (anState.sortAsc ? '▲' : '▼') : '';
  });
  tbody.innerHTML = rows.map(v => {
    const r = anRdt(v);
    return `<tr>
      <td style="font-weight:600;">${anEsc(v.Ville)}</td>
      <td>${anEsc(v.Dept)}</td>
      <td>${anFmt(v['2022'])}</td>
      <td${b('prix', anPrix(v))}>${anFmt(anPrix(v))} €</td>
      <td${b('loyer', anLoyer(v))}>${anFmt(anLoyer(v), 1)} €</td>
      <td${b('rdt', r)}><span class="an-pill" style="color:${anRdtColor(r)};background:${anRdtColor(r)}1f">${anFmt(r, 1)} %</span></td>
      <td style="text-align:right;white-space:nowrap;"><button class="an-link" data-ansim="${anEsc(v.insee)}">Simuler</button>
        <button class="an-link an-link-mute" data-anremove="${anEsc(v.insee)}">Retirer</button></td>
    </tr>`;
  }).join('');
}

function anRankList() {
  const minPop = +anState.rankTaille || 0;
  const budget = +anState.rankBudget || 0;
  return VILLES.filter(v => anInScope(v) && v['2022'] >= minPop && anRdt(v) != null
      && (!budget || anPrix(v) * AN_BUDGET_SURFACE <= budget))
    .sort((a, b) => anRdt(b) - anRdt(a));
}

function anRenderRanking() {
  const el = document.getElementById('anRanking');
  const list = anRankList();
  const scope = anState.dept ? `dans le ${anState.dept}` : anState.region ? `en ${anState.region}` : 'en France';
  document.getElementById('anRankScope').textContent =
    `${list.length} villes ${scope}, ${anTypeLabel()}. Les petites communes ont souvent peu de ventes : leurs chiffres sont moins fiables.`;
  if (!list.length) { el.innerHTML = '<div class="an-empty">Aucune ville ne correspond à ces filtres.</div>'; return; }
  const top = list.slice(0, AN_RANK_SIZE);
  const max = anRdt(top[0]);
  el.innerHTML = top.map((v, i) => {
    const r = anRdt(v), on = anState.selected.includes(v.insee);
    return `<div class="an-rank-row">
      <span class="an-rank-i">${i + 1}</span>
      <span class="an-rank-name">${anEsc(v.Ville)} <small>${anEsc(v.Dept)} · ${anFmt(anPrix(v))} €/m²</small></span>
      <span class="an-rank-bar"><span style="width:${(r / max * 100).toFixed(0)}%;background:${anRdtColor(r)}"></span></span>
      <span class="an-rank-v" style="color:${anRdtColor(r)}">${anFmt(r, 1)} %</span>
      ${on ? `<button class="an-link an-link-mute" data-anremove="${anEsc(v.insee)}">Retirer</button>`
           : `<button class="an-link" data-anadd="${anEsc(v.insee)}">Comparer</button>`}
    </div>`;
  }).join('');
}

// ── Carte ─────────────────────────────────────────────────────
function anPopup(v) {
  const r = anRdt(v), on = anState.selected.includes(v.insee);
  return `<div class="pop-title">${anEsc(v.Ville)}</div>
    <div class="pop-subtitle">${anEsc(v.Département)} (${anEsc(v.Dept)}) · ${anFmt(v['2022'])} hab.</div>
    <div class="pop-row"><span>Prix m² (${anTypeLabel()})</span><span>${anFmt(anPrix(v))} €</span></div>
    <div class="pop-row"><span>Loyer m²</span><span>${anFmt(anLoyer(v), 1)} €</span></div>
    <div class="pop-row"><span>Rdt brut</span><span style="color:${anRdtColor(r)}">${anFmt(r, 1)} %</span></div>
    <div class="pop-actions">
      ${on ? `<button class="pop-btn pop-btn-remove" data-anremove="${anEsc(v.insee)}">Retirer</button>`
           : `<button class="pop-btn pop-btn-add" data-anadd="${anEsc(v.insee)}">Comparer</button>`}
      <button class="pop-btn pop-btn-add" data-ansim="${anEsc(v.insee)}">Simuler</button>
    </div>`;
}

// Carte en zones : départements (vue France), puis contours des communes suivies au zoom.
// Contours : france-geojson (IGN Admin Express simplifié), réduits aux communes de `cities`.
const AN_COMMUNE_ZOOM = 8;   // à partir de ce zoom, on passe des départements aux communes
const AN_GEO_V = 1;          // cache-bust des fichiers de contours
let anGeo = null;            // { dept, communes } une fois chargés
let anGeoLoading = null;
function anLoadGeo() {
  if (!anGeoLoading) {
    const get = f => fetch(`data/${f}.geojson?v=${AN_GEO_V}`).then(r => r.ok ? r.json() : null).catch(() => null);
    anGeoLoading = Promise.all([get('departements'), get('communes-rdt')])
      .then(([dept, communes]) => { anGeo = { dept, communes }; anRenderMap(); });
  }
  return anGeoLoading;
}

// Rendement moyen d'un département, pondéré par la population des villes suivies
function anDeptStats() {
  const s = {};
  VILLES.forEach(v => {
    const r = anRdt(v), w = v['2022'] || 0;
    if (r == null || !w || !v.Dept) return;
    const d = s[v.Dept] || (s[v.Dept] = { sum: 0, w: 0, n: 0, best: null });
    d.sum += r * w; d.w += w; d.n++;
    if (!d.best || r > anRdt(d.best)) d.best = v;
  });
  Object.values(s).forEach(d => { d.rdt = d.sum / d.w; });
  return s;
}
function anDeptInScope(code) {
  if (anState.dept) return code === anState.dept;
  if (anState.region) return VILLES.some(v => v.Dept === code && v.Région === anState.region);
  return true;
}
function anDeptPopup(code, nom, d) {
  return `<div class="pop-title">${anEsc(nom)} (${anEsc(code)})</div>
    <div class="pop-subtitle">${d ? `${d.n} ville${d.n > 1 ? 's' : ''} suivie${d.n > 1 ? 's' : ''}` : 'Aucune ville suivie'}</div>
    ${d ? `<div class="pop-row"><span>Rdt brut moyen</span><span style="color:${anRdtColor(d.rdt)}">${anFmt(d.rdt, 1)} %</span></div>
    <div class="pop-row"><span>Meilleur : ${anEsc(d.best.Ville)}</span><span style="color:${anRdtColor(anRdt(d.best))}">${anFmt(anRdt(d.best), 1)} %</span></div>` : ''}
    <div class="an-note" style="margin-top:6px">Zoomez pour voir les communes.</div>`;
}

function anRenderMap() {
  const box = document.getElementById('anMap');
  if (!box || typeof L === 'undefined') return;
  if (!anState.map) {
    anState.map = L.map(box, { preferCanvas: true, scrollWheelZoom: true }).setView([46.6, 2.4], 5);
    L.tileLayer(cartoTiles('dark_all'), {
      attribution: '&copy; OpenStreetMap &copy; CARTO', maxZoom: 18,
    }).addTo(anState.map);
    // Leaflet bloque la propagation des clics hors des popups : on branche la délégation sur chacune
    anState.map.on('popupopen', e => {
      const el = e.popup.getElement();
      if (el && !el._anBound) {
        el._anBound = true;
        el.addEventListener('click', ev => { anOnAction(ev); if (ev.target.closest('button')) anState.map.closePopup(); });
      }
    });
    anState.map.on('zoomend', anApplyZoomLevel);
    anLoadGeo();
  }
  if (anState.mapLayer) anState.mapLayer.remove();
  anState.markers = {};   // insee -> couche (polygone ou rond)
  const pts = VILLES.filter(v => anInScope(v) && v.lat && v.lon && anRdt(v) != null);
  const byInsee = Object.fromEntries(pts.map(v => [v.insee, v]));
  const deptLayer = L.layerGroup(), deptLines = L.layerGroup(), communeLayer = L.layerGroup();

  if (anGeo && anGeo.dept) {
    const stats = anDeptStats();
    L.geoJSON(anGeo.dept, {
      filter: f => anDeptInScope(f.properties.c),
      style: f => {
        const d = stats[f.properties.c];
        return { color: '#0b0f17', weight: 1, opacity: 0.9,
                 fillColor: d ? anRdtColor(d.rdt) : '#4e5a6e', fillOpacity: d ? 0.6 : 0.15 };
      },
      onEachFeature: (f, l) => {
        const d = stats[f.properties.c];
        l.bindTooltip(`${anEsc(f.properties.n)} · ${d ? anFmt(d.rdt, 1) + ' %' : '—'}`, { sticky: true });
        l.bindPopup(() => anDeptPopup(f.properties.c, f.properties.n, d));
        l.on('click', () => anState.map.fitBounds(l.getBounds(), { padding: [20, 20], maxZoom: 10 }));
      },
    }).addTo(deptLayer);
    // En vue communes : départements en fond léger, pour garder la tendance là où on n'a pas de ville
    L.geoJSON(anGeo.dept, {
      interactive: false, filter: f => anDeptInScope(f.properties.c),
      style: f => { const d = stats[f.properties.c];
        return { color: '#94a3b8', weight: 1, opacity: 0.35, fillColor: d ? anRdtColor(d.rdt) : '#4e5a6e', fillOpacity: d ? 0.12 : 0 }; },
    }).addTo(deptLines);
  }

  const drawn = new Set();
  if (anGeo && anGeo.communes) {
    L.geoJSON(anGeo.communes, {
      filter: f => byInsee[f.properties.c],
      style: f => {
        const col = anRdtColor(anRdt(byInsee[f.properties.c]));
        return { color: col, weight: 1, opacity: 0.9, fillColor: col, fillOpacity: 0.55 };
      },
      onEachFeature: (f, l) => {
        const v = byInsee[f.properties.c];
        drawn.add(v.insee);
        anState.markers[v.insee] = l;
        l.bindTooltip(`${anEsc(v.Ville)} · ${anFmt(anRdt(v), 1)} %`, { sticky: true });
        l.bindPopup(() => anPopup(v));
      },
    }).addTo(communeLayer);
  }
  // Villes sans contour (ou contours pas encore chargés) : ronds
  pts.filter(v => !drawn.has(v.insee)).sort((a, b) => a['2022'] - b['2022']).forEach(v => {
    const col = anRdtColor(anRdt(v));
    const m = L.circleMarker([v.lat, v.lon], {
      radius: Math.max(3, Math.min(14, Math.sqrt(v['2022']) / 45)),
      color: col, fillColor: col, fillOpacity: 0.65, weight: 1,
    }).bindPopup(() => anPopup(v));
    anState.markers[v.insee] = m;
    m.addTo(communeLayer);
  });

  // Les sous-couches sont ajoutées/retirées selon le zoom par anApplyZoomLevel
  if (anState.mapSel) anState.mapSel.remove();
  anState.mapSel = L.layerGroup();
  anState.mapLayer = { remove() { [deptLayer, deptLines, communeLayer, anState.mapSel].forEach(l => l.remove()); } };
  anState.mapDept = deptLayer; anState.mapDeptLines = deptLines; anState.mapCommunes = communeLayer;
  if (pts.length && (anState.region || anState.dept)) {
    anState.map.fitBounds(L.latLngBounds(pts.map(v => [v.lat, v.lon])), { padding: [20, 20], maxZoom: 11 });
  } else if (!anState.region && !anState.dept) {
    anState.map.setView([46.6, 2.4], 5);
  }
  anRenderMapSelection();
  anApplyZoomLevel();
}

// Départements colorés en vue large ; communes + simples contours de départements en vue rapprochée
function anApplyZoomLevel() {
  const m = anState.map;
  if (!m || !anState.mapDept) return;
  const near = !anGeo || m.getZoom() >= AN_COMMUNE_ZOOM;
  const show = (layer, on) => { if (on && !m.hasLayer(layer)) layer.addTo(m); if (!on && m.hasLayer(layer)) m.removeLayer(layer); };
  show(anState.mapDept, !near);
  show(anState.mapDeptLines, near);
  show(anState.mapCommunes, near);
  show(anState.mapSel, !near);
}

function anRenderMapSelection() {
  if (!anState.markers) return;
  Object.entries(anState.markers).forEach(([insee, m]) => {
    const on = anState.selected.includes(insee);
    m.setStyle({ color: on ? '#ffffff' : m.options.fillColor, weight: on ? 3 : 1 });
    if (on && m._map) m.bringToFront();
  });
  // En vue départements, les villes comparées restent visibles sous forme de pastilles
  if (anState.mapSel) {
    anState.mapSel.clearLayers();
    anState.selected.map(anCity).filter(v => v && v.lat && v.lon).forEach(v => {
      L.circleMarker([v.lat, v.lon], { radius: 6, color: '#ffffff', weight: 2.5, fillColor: anRdtColor(anRdt(v)), fillOpacity: 1 })
        .bindTooltip(`${anEsc(v.Ville)} · ${anFmt(anRdt(v), 1)} %`).bindPopup(() => anPopup(v)).addTo(anState.mapSel);
    });
  }
}

// Leaflet a besoin de connaître sa taille une fois l'onglet visible
function anOnShow() {
  if (anState.map) setTimeout(() => anState.map.invalidateSize(), 150);
}

// ── Évolution de la population ────────────────────────────────
// L'historique (pop_historique, ~30 points par ville) n'est pas chargé avec la liste des villes :
// on le récupère à la demande pour les villes sélectionnées.
async function anLoadPopHist() {
  const missing = anState.selected.filter(c => !(c in anState.popHist));
  if (!missing.length || anState.popUnavailable || typeof supabaseClient === 'undefined') { anRenderPop(); return; }
  anRenderPop(true);
  try {
    const url = `${supabaseClient.supabaseUrl}/rest/v1/cities?select=code_insee,pop_historique&code_insee=in.(${missing.map(encodeURIComponent).join(',')})`;
    const key = supabaseClient.supabaseKey;
    const resp = await fetch(url, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const rows = await resp.json();
    missing.forEach(c => { anState.popHist[c] = null; });
    rows.forEach(r => { anState.popHist[r.code_insee] = anCleanHist(r.pop_historique); });
  } catch (e) {
    console.warn('pop_historique', e);
    anState.popUnavailable = true;
  }
  anRenderCards();
  anRenderPop();
}

function anCleanHist(h) {
  if (!h || typeof h !== 'object') return null;
  const pts = Object.entries(h).map(([y, p]) => ({ x: +y, y: +p })).filter(p => p.x > 0 && p.y > 0).sort((a, b) => a.x - b.x);
  return pts.length >= 2 ? pts : null;
}

// Points dans la fenêtre choisie (au moins 2 : on garde le point précédent si besoin)
function anWindow(pts, range) {
  if (!pts) return null;
  if (!range) return pts;
  // Départ = point le plus proche de (dernière année − période) ; les recensements anciens sont espacés
  const target = pts[pts.length - 1].x - range;
  let i = 0;
  pts.forEach((p, k) => { if (Math.abs(p.x - target) < Math.abs(pts[i].x - target)) i = k; });
  if (pts.length - i < 2) i = Math.max(0, pts.length - 2);
  return pts.slice(i);
}

function anGrowth(pts) {
  if (!pts || pts.length < 2) return null;
  const a = pts[0], b = pts[pts.length - 1];
  const years = b.x - a.x;
  return {
    from: a, to: b, years,
    abs: b.y - a.y,
    pct: (b.y / a.y - 1) * 100,
    cagr: years > 0 ? (Math.pow(b.y / a.y, 1 / years) - 1) * 100 : 0,
  };
}
function anTrend(g) {
  if (!g) return null;
  if (g.cagr > 0.3)  return { label: 'En hausse', color: 'var(--green)' };
  if (g.cagr < -0.3) return { label: 'En baisse', color: 'var(--red)' };
  return { label: 'Stable', color: 'var(--gold)' };
}
function anSigned(n, d = 1) { return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }); }

function anTrendLine(insee) {
  const g = anGrowth(anWindow(anState.popHist[insee], 10));
  if (!g) return '';
  const t = anTrend(g);
  return `<div class="an-trend">Population : <b style="color:${t.color}">${anSigned(g.pct)} %</b> en ${g.years} ans <span>(${t.label.toLowerCase()})</span></div>`;
}

function anRenderPop(loading) {
  const sec = document.getElementById('anPopSection');
  if (!sec) return;
  if (!anState.selected.length) { sec.style.display = 'none'; return; }
  sec.style.display = '';
  if (anState.popCity !== 'all' && !anState.selected.includes(anState.popCity)) anState.popCity = anState.selected[0];

  const multi = anState.selected.length > 1;
  document.getElementById('anPopCities').innerHTML = anState.selected.map(c =>
    `<button class="an-seg-btn${anState.popCity === c ? ' active' : ''}" data-anpopcity="${anEsc(c)}">${anEsc(anCity(c).Ville)}</button>`
  ).join('') + (multi ? `<button class="an-seg-btn${anState.popCity === 'all' ? ' active' : ''}" data-anpopcity="all" title="Toutes les villes, base 100 au début de la période">Comparer (base 100)</button>` : '');
  if (anState.popCity === 'all' && !multi) anState.popCity = anState.selected[0];

  const stats = document.getElementById('anPopStats');
  const note = document.getElementById('anPopNote');
  const canvas = document.getElementById('anPopChart');
  const range = anState.popRange;
  note.textContent = range && range < 5
    ? "Sur moins de 5 ans, l'écart est indicatif : l'INSEE recommande de comparer des populations légales espacées d'au moins 5 ans."
    : "Source : INSEE, recensements (1936 à 1999) puis populations légales annuelles depuis 2006.";

  const cities = anState.popCity === 'all' ? anState.selected : [anState.popCity];
  const series = cities.map(c => ({ c, pts: anWindow(anState.popHist[c], range) })).filter(s => s.pts);

  if (!series.length) {
    if (anState.popChart) { anState.popChart.destroy(); anState.popChart = null; }
    canvas.style.display = 'none';
    stats.innerHTML = `<div class="an-empty">${loading ? 'Chargement de l\'historique…'
      : anState.popUnavailable ? 'L\'historique de population n\'est pas encore disponible. Il sera chargé à la prochaine mise à jour des données.'
      : 'Pas d\'historique de population pour cette ville.'}</div>`;
    return;
  }
  canvas.style.display = '';

  // Statistiques
  if (anState.popCity === 'all') {
    stats.innerHTML = series.map(s => {
      const g = anGrowth(s.pts), t = anTrend(g);
      return `<div class="an-stat"><div class="an-k">${anEsc(anCity(s.c).Ville)}</div>
        <div class="an-v" style="color:${t.color}">${anSigned(g.pct)} %</div>
        <div class="an-card-sub">${g.from.x} → ${g.to.x} · ${anSigned(g.cagr, 2)} %/an</div></div>`;
    }).join('');
  } else {
    const g = anGrowth(series[0].pts), t = anTrend(g);
    stats.innerHTML = `
      <div class="an-stat"><div class="an-k">Tendance</div><div class="an-v" style="color:${t.color}">${t.label}</div>
        <div class="an-card-sub">${g.from.x} → ${g.to.x}</div></div>
      <div class="an-stat"><div class="an-k">Évolution</div><div class="an-v" style="color:${t.color}">${anSigned(g.pct)} %</div>
        <div class="an-card-sub">${anSigned(g.abs, 0)} habitants</div></div>
      <div class="an-stat"><div class="an-k">Par an en moyenne</div><div class="an-v">${anSigned(g.cagr, 2)} %</div>
        <div class="an-card-sub">sur ${g.years} an${g.years > 1 ? 's' : ''}</div></div>
      <div class="an-stat"><div class="an-k">Population ${g.to.x}</div><div class="an-v">${anFmt(g.to.y)}</div>
        <div class="an-card-sub">${g.from.x} : ${anFmt(g.from.y)}</div></div>`;
  }

  if (typeof Chart === 'undefined') return;
  const base100 = anState.popCity === 'all';
  const datasets = series.map((s, i) => {
    const col = base100 ? COLORS[i % COLORS.length] : '#2dd4bf';
    return {
      label: anCity(s.c).Ville,
      data: base100 ? s.pts.map(p => ({ x: p.x, y: p.y / s.pts[0].y * 100 })) : s.pts,
      borderColor: col, backgroundColor: base100 ? col : 'rgba(45,212,191,0.12)',
      fill: !base100, cubicInterpolationMode: 'monotone', pointRadius: s.pts.length > 30 ? 0 : 3, pointHoverRadius: 5, borderWidth: 2,
    };
  });
  const fmtY = v => base100 ? v.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) : v.toLocaleString('fr-FR', { maximumFractionDigits: 0 });
  const opts = {
    responsive: true, maintainAspectRatio: false, animation: { duration: 300 },
    interaction: { mode: 'nearest', axis: 'x', intersect: false },
    plugins: {
      legend: { display: base100, labels: { color: '#7e8a9e', boxWidth: 10 } },
      tooltip: { callbacks: {
        title: items => String(items[0].parsed.x),
        label: it => `${it.dataset.label} : ${fmtY(it.parsed.y)}${base100 ? '' : ' hab.'}`,
      } },
    },
    scales: {
      x: { type: 'linear', ticks: { color: '#7e8a9e', precision: 0, callback: v => String(v) }, grid: { color: 'rgba(255,255,255,0.04)' } },
      y: { ticks: { color: '#7e8a9e', callback: fmtY }, grid: { color: 'rgba(255,255,255,0.06)' },
           title: { display: base100, text: `base 100 en début de période`, color: '#4e5a6e' } },
    },
  };
  if (anState.popChart) anState.popChart.destroy();
  anState.popChart = new Chart(canvas, { type: 'line', data: { datasets }, options: opts });
}
