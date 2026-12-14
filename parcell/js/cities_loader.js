// ============================================================
// cities_loader.js — Chargement dynamique des villes depuis Supabase
// Remplace le fichier data.js statique
// ============================================================

// ── État global ──────────────────────────────────────────────
let VILLES = [];
let VILLES_PAR_REGION = {};
let VILLES_PAR_DEPT = {};
let _citiesLoaded = false;
let VILLES_MAJ = null;     // date de dernière mise à jour des données (ETL)

// ── Constantes & état global (anciennement dans data.js, désormais retiré) ──
const COLORS = ['#c9a84c','#2dd4bf','#818cf8','#f472b6','#34d399','#fb923c','#60a5fa','#a78bfa','#4ade80','#fbbf24','#e879f9','#38bdf8'];

// Bonus équipements sur le loyer (mode Pro)
// `parking` reste défini pour retro-compat des projets sauvegardés avec l'ancienne case unique.
const OPT_BONUS = { parking_ext:0.03, garage:0.08, parking:0.05, balcon:0.03, jardin:0.06, cave:0.01, digicode:0.01, renove:0.04 };

// Quartiers détaillés de Lyon
const LYON_QUARTIERS = [
  {code:"Lyon 1er",nom:"Lyon 1er · Presqu'île / Terreaux",   prix_m2:5500,loyer_apt:20,loyer_msn:18,lat:45.7676,lon:4.8344,Tension:9.5,cp:"69001"},
  {code:"Lyon 2e", nom:"Lyon 2e · Ainay / Bellecour",         prix_m2:5300,loyer_apt:22,loyer_msn:19,lat:45.7489,lon:4.8289,Tension:9.2,cp:"69002"},
  {code:"Lyon 3e", nom:"Lyon 3e · Part-Dieu / Guillotière",   prix_m2:4700,loyer_apt:19,loyer_msn:17,lat:45.7554,lon:4.8548,Tension:9.0,cp:"69003"},
  {code:"Lyon 4e", nom:"Lyon 4e · Croix-Rousse",              prix_m2:5600,loyer_apt:21,loyer_msn:18,lat:45.7786,lon:4.8267,Tension:9.6,cp:"69004"},
  {code:"Lyon 5e", nom:"Lyon 5e · Vieux-Lyon / Saint-Just",   prix_m2:5100,loyer_apt:19,loyer_msn:17,lat:45.7612,lon:4.8185,Tension:9.0,cp:"69005"},
  {code:"Lyon 6e", nom:"Lyon 6e · Tête d'Or / Brotteaux",     prix_m2:6500,loyer_apt:22,loyer_msn:20,lat:45.7718,lon:4.8530,Tension:9.8,cp:"69006"},
  {code:"Lyon 7e", nom:"Lyon 7e · Gerland / Jean Macé",       prix_m2:4500,loyer_apt:19,loyer_msn:17,lat:45.7327,lon:4.8463,Tension:8.8,cp:"69007"},
  {code:"Lyon 8e", nom:"Lyon 8e · Monplaisir / Mermoz",       prix_m2:4100,loyer_apt:16,loyer_msn:14,lat:45.7366,lon:4.8713,Tension:8.2,cp:"69008"},
  {code:"Lyon 9e", nom:"Lyon 9e · Vaise / La Duchère",        prix_m2:3800,loyer_apt:15,loyer_msn:13,lat:45.7797,lon:4.7978,Tension:8.0,cp:"69009"},
];

// Mapping code postal → quartier Lyon
const CP_TO_QUARTIER = {};
LYON_QUARTIERS.forEach(q => { CP_TO_QUARTIER[q.cp] = q.code; });

// État simulateur
let simType = 'Apt', simMeuble = true, simMode = 'pro';
let simColoc = { on: false, n: 2 };   // Colocation : actif + nombre de colocataires
// Cases à cocher des paramètres Pro (toutes activées par défaut)
let simOptions = { pret: true, duree: true, taux: true, assurance: true, vacance: true };
let activeOpts = new Set();
let simData = {};
// Si true, le champ #simLoyer affiche le loyer charges comprises (HC + charges copro).
// Les calculs de rentabilité restent toujours sur le loyer HC pour ne pas fausser les KPIs.
let simChargesInLoyer = false;

// Valeur spéciale du champ Ville pour activer le mode "Ville personnalisée"
const CUSTOM_CITY = 'Ville personnalisée';

// État tri tableau
let sortKey = 'Attractivite', sortAsc = false;

// Instances Chart.js
let popChart = null, salPriceChart = null, simChart = null, drawerChart = null;

// État carte Leaflet
let leafletMap = null;
let leafletPolygons = [];
let leafletMarkers = [];
let quartierLayers = [];
let pgCache = {};   // cache des contours géographiques (geo.api.gouv.fr)

// ── Chargement depuis Supabase ────────────────────────────────
async function loadCitiesFromSupabase() {
  if (_citiesLoaded) return VILLES;
  try {
    // Colonnes explicites : pop_historique (lourd) est chargé à la demande par analyse.js
    // Utilise fetch() directement pour éviter les blocages du SDK avec les clés sb_publishable_*
    const SUPA_URL = supabaseClient.supabaseUrl;
    const SUPA_KEY = supabaseClient.supabaseKey;
    // L'API renvoie au plus 1000 lignes par requête : on pagine via l'en-tête Range,
    // sinon toutes les villes après "N" (Paris, Toulouse, Rennes…) disparaissent.
    const PAGE = 1000;
    const data = [];
    for (let from = 0; ; from += PAGE) {
      const resp = await fetch(
        `${SUPA_URL}/rest/v1/cities?select=nom,code_insee,dept_code,departement,region,lat,lon,pop_2022,pop_2015,pop_2011,pop_1999,pop_1990,pop_1982,pop_1970,prix_m2_apt,prix_m2_msn,loyer_m2_apt,loyer_m2_msn,salaire_median,age_median,attractivite,tension_loc,source_prix,source_loyer,derniere_maj&actif=eq.true&order=nom.asc,code_insee.asc`,
        { headers: { 'apikey': SUPA_KEY, 'Authorization': `Bearer ${SUPA_KEY}`, 'Range-Unit': 'items', 'Range': `${from}-${from + PAGE - 1}` } }
      );
      if (!resp.ok) throw new Error(`Supabase HTTP ${resp.status}`);
      const page = await resp.json();
      data.push(...page);
      if (page.length < PAGE) break;
    }

    VILLES = (data || []).map(c => ({
      // Identifiants
      Ville: c.nom,
      code_insee: c.code_insee,
      // Géo
      Dept: c.dept_code,
      Département: c.departement,
      Région: c.region,
      lat: parseFloat(c.lat) || 0,
      lon: parseFloat(c.lon) || 0,
      Lat: parseFloat(c.lat) || 0,
      Lon: parseFloat(c.lon) || 0,
      // Populations
      '2022': c.pop_2022 || 0,
      Pop_2015: c.pop_2015 || 0,
      Pop_2011: c.pop_2011 || 0,
      Pop_1999: c.pop_1999 || 0,
      Pop_1990: c.pop_1990 || 0,
      Pop_1982: c.pop_1982 || 0,
      Pop_1970: c.pop_1970 || 0,
      // Prix
      Prix_m2: parseFloat(c.prix_m2_apt) || 0,
      Prix_m2_Apt: parseFloat(c.prix_m2_apt) || 0,
      Prix_m2_Msn: parseFloat(c.prix_m2_msn) || 0,
      // Loyers
      Loyer_m2_Apt: parseFloat(c.loyer_m2_apt) || 0,
      Loyer_m2_Msn: parseFloat(c.loyer_m2_msn) || 0,
      // Socio-éco
      Salaire_Median: parseFloat(c.salaire_median) || 0,
      Salaire_Med: parseFloat(c.salaire_median) || 0,
      insee: c.code_insee || '',
      Age_Median: parseFloat(c.age_median) || 0,
      // Scores
      Attractivite: parseFloat(c.attractivite) || 0,
      Tension: parseFloat(c.tension_loc) || 0,
      // Meta
      source_prix: c.source_prix || 'DVF',
      source_loyer: c.source_loyer || 'estimé',
      // Quartiers détaillés disponibles uniquement pour Lyon
      hasQuartiers: c.nom === 'Lyon',
    }));

    VILLES_MAJ = (data || []).reduce((m, c) => (c.derniere_maj && c.derniere_maj > (m || '') ? c.derniere_maj : m), null);

    // Indexation par région et département
    VILLES_PAR_REGION = {};
    VILLES_PAR_DEPT = {};
    VILLES.forEach(v => {
      if (!VILLES_PAR_REGION[v.Région]) VILLES_PAR_REGION[v.Région] = [];
      VILLES_PAR_REGION[v.Région].push(v);
      if (!VILLES_PAR_DEPT[v.Dept]) VILLES_PAR_DEPT[v.Dept] = [];
      VILLES_PAR_DEPT[v.Dept].push(v);
    });

    _citiesLoaded = true;
    console.log(`✅ ${VILLES.length} villes chargées depuis Supabase`);
    return VILLES;

  } catch (err) {
    console.error('❌ Erreur chargement villes depuis Supabase:', err);
    return [];
  }
}

// ── Champ Ville du simulateur (avec recherche/autocomplete) ────
function populateSimVilleSelect() {
  const input = document.getElementById('simVille');
  if (!input) return;
  const defaultCity = (typeof APP_CONFIG !== 'undefined' && APP_CONFIG.defaultCity) || 'Lyon';
  if (VILLES.find(v => v.Ville === defaultCity)) input.value = defaultCity;
}

function onSimVilleInput() {
  const input = document.getElementById('simVille');
  const dd = document.getElementById('simVilleDropdown');
  if (!input || !dd) return;
  const q = _normVille(input.value);
  let matches;
  if (!q) {
    matches = [...VILLES].sort((a, b) => b['2022'] - a['2022']).slice(0, 15);
  } else {
    // Insensible aux accents, tirets et majuscules ; les plus grandes villes d'abord
    const byPop = (a, b) => b['2022'] - a['2022'];
    matches = VILLES.filter(v => _normVille(v.Ville).startsWith(q)).sort(byPop).slice(0, 30);
    if (matches.length < 5) {
      const extra = VILLES.filter(v => !_normVille(v.Ville).startsWith(q) && _normVille(v.Ville).includes(q)).sort(byPop).slice(0, 30 - matches.length);
      matches = matches.concat(extra);
    }
  }
  // Entrée spéciale "Ville personnalisée", toujours en premier
  const customRow = `<div style="padding:10px 13px;cursor:pointer;font-size:13px;color:var(--gold);border-bottom:1px solid var(--border2);font-weight:600;background:rgba(201,168,76,0.06);"
      onmousedown="pickSimVille('${CUSTOM_CITY}')"
      onmouseover="this.style.background='rgba(201,168,76,0.12)'"
      onmouseout="this.style.background='rgba(201,168,76,0.06)'"
    >✦ Ville personnalisée <span style="color:var(--text3);font-size:11px;font-weight:400;">(loyer m² et tension réglables)</span></div>`;
  if (!matches.length) {
    dd.innerHTML = customRow + '<div style="padding:10px 13px;color:var(--text3);font-size:13px;">Aucune ville correspondante</div>';
    dd.style.display = 'block';
    return;
  }
  dd.innerHTML = customRow + matches.map(v => `<div style="padding:9px 13px;cursor:pointer;font-size:13px;color:var(--text);border-bottom:1px solid var(--border);"
      onmousedown="pickSimVille('${v.Ville.replace(/'/g, "\\'")}','${v.insee}')"
      onmouseover="this.style.background='var(--bg3)'"
      onmouseout="this.style.background=''"
    >${v.Ville} <span style="color:var(--text3);font-size:11px;">${v.Département || ''} (${v.Dept})</span></div>`).join('');
  dd.style.display = 'block';
}

// Commune choisie dans la liste (code INSEE) : distingue les homonymes (Saint-Denis 93 / 974…)
let simVilleInsee = null;
function _normVille(t) {
  return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[-'’]/g, ' ').replace(/\s+/g, ' ').toLowerCase().trim();
}
// Ville courante du simulateur
function simCity() {
  const name = document.getElementById('simVille')?.value || '';
  return (simVilleInsee && VILLES.find(c => c.insee === simVilleInsee && c.Ville === name))
      || VILLES.find(c => c.Ville === name)
      || VILLES.find(c => _normVille(c.Ville) === _normVille(name));
}

function pickSimVille(name, insee) {
  const input = document.getElementById('simVille');
  if (input) input.value = name;
  simVilleInsee = insee || null;
  hideSimVilleDropdown();
  if (typeof onSimVilleChange === 'function') onSimVilleChange();
}

function hideSimVilleDropdown() {
  setTimeout(() => {
    const dd = document.getElementById('simVilleDropdown');
    if (dd) dd.style.display = 'none';
  }, 180);
}
