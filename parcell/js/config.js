const SUPABASE_URL = 'https://odjxxbbufbumlyxgqkaq.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_MOcAWRPbtcgnLOPMbTP5Sg_VLWoTZO8';

// Initialisation — nom "supabaseClient" pour éviter le conflit avec le SDK
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Clé CARTO Basemaps (fond de carte sombre). Depuis l'automne 2026, CARTO exige une clé,
// sinon les tuiles affichent « API KEY REQUIRED ». Clé gratuite : https://carto.com/basemaps/apikey/
// (à restreindre au referer yrow.fr). Elle est publique par nature, comme la clé Supabase.
const CARTO_KEY = 'cb1_5rt4_1_cb1c41af7284d7f9e152d4b6';
function cartoTiles(style) {
  return `https://basemaps.cartocdn.com/rastertiles/${style}/{z}/{x}/{y}{r}.png` + (CARTO_KEY ? `?key=${CARTO_KEY}` : '');
}

const APP_CONFIG = {
  name: 'Yrow',
  version: '1.0.0',
  maxProjectsFree: 5,
  maxProjectsPro: Infinity,
  defaultCity: 'Lyon',
};
