// Repere - application principale
import * as pdfjs from '../lib/pdf.min.mjs';
import { extraireFormes, formesDansLasso, dedans, aire, boite, nomCalque, soustraire } from './formes.js';
import { construireRegions, zoneSous, contourZone, aireZone, boiteZone, pointsInterieurs, couvertureTrait } from './regions.js';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../lib/pdf.worker.min.mjs', import.meta.url).href;

const VERSION = '2.9';
// Palette pensee pour l'impression : teintes et clartes bien differentes (pas d'orange a cote du rouge)
const COULEURS = ['#E8590C', '#1971C2', '#2F9E44', '#9C36B5', '#F59F00', '#0C8599', '#D6336C', '#795548', '#495057', '#94D82D'];
const SVGNS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);

// ---------- Menu des applis + theme clair / sombre (reglage commun aux applis) ----------
const APPLIS = [
  ['Check', 'Notes & tâches', '#4338CA'], ['Index', 'Fiches techniques', '#6D4AFF'], ['Access', 'Annuaire fournisseurs', '#C2255C'],
  ['Trame', 'Répartition de perçages', '#0E9F6E'], ['Linear', 'Mise en barre', '#2B50FF'], ['Format', 'Débit de panneaux', '#FF4D00'],
  ['Joint', 'Dilatation et joints', '#0B7285'], ['Masse', 'Poids des éléments', '#9A4A3A'], ['Membrane', 'Étanchéité', '#B45309'],
  ['Strate', "Épaisseurs d'isolation", '#D4A20B'], ['Maquette', 'Maquettes IFC', '#4D7C0F'], ['Repère', 'Synoptique des plans', '#C026D3'],
];
$('appsList').innerHTML = `<div class="apps-label">Mes outils</div>
  <a href="https://outils-hn.github.io/"><span class="sw" style="background:conic-gradient(#C2255C 0 25%,#6D4AFF 0 50%,#0E9F6E 0 75%,#FF4D00 0)"></span><span class="nm">Accueil</span><span class="rl">Toutes les applis, idées &amp; bugs</span></a>
  <div class="apps-sep" role="separator"></div>` +
  APPLIS.map(([nom, role, c]) => { const ici = nom === 'Repère'; return `<a href="https://outils-hn.github.io/${ici ? 'Repere' : nom}/"${ici ? ' aria-current="page"' : ''}><span class="sw" style="background:${c}"></span><span class="nm">${nom}</span><span class="rl">${role.replace('&', '&amp;')}</span>${ici ? '<span class="ck" aria-hidden="true">✓</span>' : ''}</a>`; }).join('');
document.addEventListener('click', (e) => { const m = $('appsMenu'); if (m.open && !m.contains(e.target)) m.open = false; });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('appsMenu').open) { $('appsMenu').open = false; $('appsMenu').querySelector('summary').focus(); } });

const ICONES = {
  light: '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  dark: '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
};
function themeActuel() {
  try { const t = localStorage.getItem('outils-theme'); if (t === 'light' || t === 'dark') return t; } catch (e) { /* ignore */ }
  return matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
function appliquerTheme(k) {
  document.documentElement.dataset.theme = k;
  try { localStorage.setItem('outils-theme', k); } catch (e) { /* ignore */ }
  const nom = k === 'dark' ? 'Thème sombre' : 'Thème clair';
  $('themeBtn').innerHTML = ICONES[k === 'dark' ? 'light' : 'dark']; /* icone du theme obtenu en cliquant */ $('themeBtn').title = nom; $('themeBtn').setAttribute('aria-label', `${nom} (cliquer pour changer)`);
}
$('themeBtn').addEventListener('click', () => appliquerTheme(themeActuel() === 'dark' ? 'light' : 'dark'));
appliquerTheme(themeActuel());

// ---------- Etat ----------
const E = {
  doc: null, bytes: null, cle: null, nomFichier: '',
  page: 1, nbPages: 0, pages: new Map(), // page -> { view, formes, textes, regions }
  zoom: 1, base: 1, outil: 'forme', masque: false, reste: false, isole: null,
  epaisseur: 12, // surligneur, en pixels a l'ecran au moment du trace
  derniere: null, // derniere piece creee (pour Maj+clic)
  taches: [], tacheActive: null, pieces: [], vues: [], ignores: [], legendes: {}, notes: [], noteSel: null, typeNote: 'texte', dim: [1, 1], // notes : {id,page,x,y,t,n,a:[x,y]} en fractions de la page ; legendes : page -> {fx, fy} (coin haut-gauche, en fraction de la page affichee) // vues = pages verifiees ; ignores = zones blanches ignorees
  histo: [], futur: [],
};

// ---------- Sauvegarde locale (par PDF) ----------
// La cle vient de l'empreinte du PDF : rouvrir le meme fichier retrouve les couleurs.
// Ce qui est enregistre pour un plan (sur ce poste et dans la base de l'equipe)
const donneesPlan = () => ({
  v: 1, nom: E.nomFichier, maj: Date.now(), taches: E.taches, vues: E.vues, ignores: E.ignores, legendes: E.legendes, notes: E.notes,
  pieces: E.pieces.map((p) => ({ ...p, polys: p.polys.map(arr), traits: p.traits.map(arr) })),
});
function sauver(envoyerAussi = true) {
  if (!E.cle) return;
  try {
    // base = version de l'equipe sur laquelle on travaille ; aEnvoyer = modifs pas encore envoyees
    localStorage.setItem(E.cle, JSON.stringify({ ...donneesPlan(), base: E.base, aEnvoyer: envoyerAussi || E.aEnvoyer }));
  } catch (e) { toast("Impossible d'enregistrer (mémoire du navigateur pleine ?)"); }
  if (envoyerAussi) { E.aEnvoyer = true; planifierEnvoi(); }
}
const arr = (a) => Array.from(a, (v) => Math.round(v * 100) / 100);
function charger() {
  try {
    const d = JSON.parse(localStorage.getItem(E.cle) || 'null');
    if (d && d.v === 1) {
      E.taches = d.taches || []; E.pieces = d.pieces || []; E.vues = d.vues || []; E.ignores = d.ignores || []; E.legendes = d.legendes || {}; E.notes = d.notes || [];
      E.base = d.base ?? null; E.aEnvoyer = !!d.aEnvoyer;
      return true;
    }
  } catch (e) { /* fichier abime : on repart de zero */ }
  return false;
}

// ---------- Partage avec l'equipe (base d'Index, compte Index) ----------
// Le PDF ne quitte jamais le poste : on envoie seulement les taches, les zones coloriees, les pages verifiees.
// Sans compte ou sans reseau, Repere continue sur ce poste et envoie des que possible.
const SB_URL = 'https://dtxgvwaqjmmffiiohika.supabase.co';
const SB_KEY = 'sb_publishable_yEWGxFFSLTE1lJRXnFUmpg_dMwa6LxW';
const SESSION_KEY = 'sb-dtxgvwaqjmmffiiohika-auth-token';
const lireSession = () => { try { const s = JSON.parse(localStorage.getItem(SESSION_KEY)); return s && s.access_token ? s : null; } catch (e) { return null; } };

// ---------- Compte + recherche (comme les autres applis) ----------
function nomAffiche(u) {
  const m = (u && u.user_metadata) || {};
  const txt = (v) => (typeof v === 'string' ? v.trim() : '');
  const maj = (s) => s.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_x, a, b) => a + b.toUpperCase());
  let prenom = txt(m.first_name), nom = txt(m.last_name);
  if (!prenom || !nom) { const mots = txt(m.display_name).split(/\s+/).filter(Boolean); if (mots.length >= 2) { prenom = mots.slice(0, -1).join(' '); nom = mots[mots.length - 1]; } }
  return prenom && nom ? `${maj(prenom)} ${nom.toLocaleUpperCase('fr')}` : '';
}
(function afficherCompte() {
  const s = lireSession();
  $('etatCompte').textContent = s ? (nomAffiche(s.user) || s.user?.email || '') : '';
  $('etatCompte').title = s ? (s.user?.email || '') : '';
  $('etatCompte').classList.toggle('on', !!s);
})();
// La garde de connexion s'occupe de l'ecran de connexion : se deconnecter = effacer la session et recharger
$('compteBtn').addEventListener('click', () => { try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ } location.reload(); });
const ouvrirRecherche = () => window.open('https://outils-hn.github.io/#recherche', 'outils-accueil');
$('rechercheBtn').addEventListener('click', ouvrirRecherche);
document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ouvrirRecherche(); } });
async function jeton() {
  const s = lireSession(); if (!s) return null;
  if ((s.expires_at || 0) > Date.now() / 1000 + 30) return s.access_token;
  try {
    const r = await fetch(SB_URL + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: s.refresh_token }) });
    if (!r.ok) return s.access_token;
    const j = await r.json();
    localStorage.setItem(SESSION_KEY, JSON.stringify({ ...j, expires_at: j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600) }));
    return j.access_token;
  } catch (e) { return s.access_token; }
}
async function rpc(fn, args = {}) {
  const tok = await jeton();
  if (!tok) return { ok: false, local: true };
  const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, { method: 'POST', signal: ctrl.signal, headers: { apikey: SB_KEY, Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    if (!r.ok) return { ok: false, horsLigne: true };
    return await r.json();
  } catch (e) { return { ok: false, horsLigne: true }; } finally { clearTimeout(t); }
}
const cleEquipe = () => E.cle.replace(/^repere:/, '');
function etatPartage(etat, detail = '') {
  const el = $('etatSync');
  const textes = { ok: 'Partagé avec l\'équipe ✓', envoi: 'Enregistrement…', local: 'Sur ce poste seulement', horsLigne: 'Hors ligne : enregistré sur ce poste' };
  el.textContent = E.doc ? textes[etat] || '' : '';
  el.className = 'etat-sync ' + etat;
  el.title = detail;
}
let minuterieEnvoi = 0, envoiEnCours = null;
function planifierEnvoi() { clearTimeout(minuterieEnvoi); minuterieEnvoi = setTimeout(envoyer, 1200); }
async function envoyer() {
  if (!E.cle || !E.aEnvoyer) return;
  if (envoiEnCours) { planifierEnvoi(); return; }
  const cle = E.cle;
  etatPartage('envoi');
  envoiEnCours = rpc('repere_enregistrer', { p_cle: cleEquipe(), p_nom: E.nomFichier, p_data: donneesPlan(), p_base: E.base });
  const r = await envoiEnCours; envoiEnCours = null;
  if (cle !== E.cle) return; // un autre plan a ete ouvert entre-temps
  if (r.ok) { E.base = r.maj; E.aEnvoyer = false; sauver(false); etatPartage('ok', 'Dernier enregistrement : ' + new Date(r.maj).toLocaleTimeString('fr-CH')); return; }
  if (r.conflit) {
    // un collegue a enregistre entre-temps : on prend sa version (la notre est perdue pour ce dernier changement)
    appliquerEquipe(r.plan);
    toast(`${r.plan.par || 'Un collègue'} a modifié ce plan entre-temps : sa version est chargée. Refais ta dernière modification.`);
    return;
  }
  etatPartage(r.local ? 'local' : r.horsLigne ? 'horsLigne' : 'local', r.error || '');
  if (r.error) toast(r.error);
}
// Charge la version de l'equipe dans l'appli (sans la renvoyer)
function appliquerEquipe(plan) {
  const d = plan.data || {};
  E.taches = d.taches || []; E.pieces = d.pieces || []; E.vues = d.vues || []; E.ignores = d.ignores || []; E.legendes = d.legendes || {}; E.notes = d.notes || [];
  E.base = plan.maj; E.aEnvoyer = false; E.histo = []; E.futur = [];
  if (!E.taches.length) E.taches = [{ id: uid(), nom: 'Tâche 1', couleur: COULEURS[0] }];
  if (!E.taches.find((t) => t.id === E.tacheActive)) E.tacheActive = E.taches[0].id;
  sauver(false); dessinerPieces(); rendreTaches(); rendreAvance(); majBoutons();
  etatPartage('ok', `Modifié par ${plan.par || '?'} le ${new Date(plan.maj).toLocaleString('fr-CH')}`);
}
// A l'ouverture d'un plan : on compare avec la version de l'equipe
async function synchroOuverture() {
  const cle = E.cle;
  const r = await rpc('repere_lire', { p_cle: cleEquipe() });
  if (cle !== E.cle) return;
  if (!r.ok) { etatPartage(r.local ? 'local' : 'horsLigne', r.error || ''); if (r.error) toast(r.error); return; }
  const plan = r.plan;
  if (plan && plan.maj > (E.base || 0)) {
    // l'equipe a plus recent que ce poste
    const avant = E.pieces.length;
    appliquerEquipe(plan);
    if (plan.data?.pieces?.length || avant) toast(`Version de l'équipe chargée (${plan.data?.pieces?.length || 0} pièce(s), par ${plan.par || '?'}).`);
    $('reprise').hidden = E.pieces.length > 0 || $('reprise').hidden;
  } else if (E.aEnvoyer || (!plan && E.pieces.length)) {
    E.aEnvoyer = true; envoyer(); // modifs de ce poste pas encore partagees
  } else etatPartage('ok');
}
// En revenant sur la fenetre : un collegue a-t-il modifie le plan ?
async function verifierEquipe() {
  if (!E.cle || E.aEnvoyer || envoiEnCours || !lireSession()) return;
  const cle = E.cle;
  const r = await rpc('repere_lire', { p_cle: cleEquipe() });
  if (cle !== E.cle || !r.ok || !r.plan || r.plan.maj <= (E.base || 0) || E.aEnvoyer) return;
  appliquerEquipe(r.plan);
  toast(`Plan mis à jour : modifié par ${r.plan.par || 'un collègue'}.`);
}
// Reglages communs (statuts)
async function chargerReglages() {
  const r = await rpc('repere_reglages_lire');
  if (!r.ok) return;
  const g = r.reglages;
  if (g && Array.isArray(g.statuts) && g.statuts.length) {
    statuts = g.statuts; statutsActifs = g.actifs !== false;
    try { localStorage.setItem(CLE_STATUTS, JSON.stringify(statuts)); localStorage.setItem('repere-statuts-actifs', statutsActifs ? '1' : '0'); } catch (e) { /* plein */ }
    $('chkStatuts').checked = statutsActifs; document.body.classList.toggle('sans-statut', !statutsActifs);
    rendreStatuts(); rendreTaches(); dessinerLegende();
  } else envoyerReglages(); // premiere fois : les reglages de ce poste deviennent ceux de l'equipe
}
function envoyerReglages() { rpc('repere_reglages_enregistrer', { p: { statuts, actifs: statutsActifs } }); }

// ---------- Historique (annuler / retablir) ----------
function instantane() { return JSON.stringify({ t: E.taches, p: E.pieces, v: E.vues, i: E.ignores, n: E.notes }); }
function memoriser() {
  E.histo.push(instantane());
  if (E.histo.length > 100) E.histo.shift();
  E.futur = [];
}
function restaurer(s) { const d = JSON.parse(s); E.taches = d.t; E.pieces = d.p; E.vues = d.v; E.ignores = d.i || []; E.notes = d.n || []; }
function annuler() {
  if (!E.histo.length) return;
  E.futur.push(instantane()); restaurer(E.histo.pop()); apresChangement();
}
function retablir() {
  if (!E.futur.length) return;
  E.histo.push(instantane()); restaurer(E.futur.pop()); apresChangement();
}
function apresChangement() {
  if (!E.taches.find((t) => t.id === E.tacheActive)) E.tacheActive = E.taches[0]?.id || null;
  if (E.isole && !E.taches.find((t) => t.id === E.isole)) E.isole = null;
  if (E.pieces.length) $('reprise').hidden = true; // on a commence a colorier : plus de proposition
  sauver(); dessinerPieces(); dessinerPoignees(); dessinerNotes(); dessinerLegende(); rendreTaches(); rendreAvance(); majBoutons();
}

// ---------- Taches ----------
const uid = () => Math.random().toString(36).slice(2, 9);
function ajouterTache(nom) {
  memoriser();
  const pris = new Set(E.taches.map((t) => t.couleur));
  const couleur = COULEURS.find((c) => !pris.has(c)) || COULEURS[E.taches.length % COULEURS.length];
  const t = { id: uid(), nom: nom || `Tâche ${E.taches.length + 1}`, couleur };
  E.taches.push(t);
  E.tacheActive = t.id;
  apresChangement();
}
function couleurDe(id) { return E.taches.find((t) => t.id === id)?.couleur || '#999'; }
// Statuts des taches : liste personnalisable, commune a tous les plans (gardee dans le navigateur)
const CLE_STATUTS = 'repere-statuts';
const STATUTS_DEFAUT = [{ id: 'lancer', nom: 'À lancer' }, { id: 'prod', nom: 'En production' }, { id: 'fini', nom: 'Terminée' }];
let statuts = (() => {
  try { const l = JSON.parse(localStorage.getItem(CLE_STATUTS) || 'null'); if (Array.isArray(l) && l.length) return l; } catch (e) { /* abime */ }
  return STATUTS_DEFAUT.map((x) => ({ ...x }));
})();
// Statuts facultatifs : sans eux, la legende dit seulement quelle couleur = quelle tache
let statutsActifs = (() => { try { return localStorage.getItem('repere-statuts-actifs') !== '0'; } catch (e) { return true; } })();
function activerStatuts(on) {
  statutsActifs = on;
  try { localStorage.setItem('repere-statuts-actifs', on ? '1' : '0'); } catch (e) { /* plein */ }
  envoyerReglages();
  document.body.classList.toggle('sans-statut', !on);
  rendreTaches(); dessinerLegende();
}
function sauverStatuts() { try { localStorage.setItem(CLE_STATUTS, JSON.stringify(statuts)); } catch (e) { /* plein */ } envoyerReglages(); }
// statut d'une tache (le premier de la liste si le sien a ete supprime)
const statutTache = (t) => statuts.find((x) => x.id === t.statut) || statuts[0];
// teinte de l'etiquette : gris au debut de la liste, vert a la fin, ambre entre les deux
function teinteStatut(st) {
  const i = statuts.indexOf(st), n = statuts.length;
  return i === n - 1 && n > 1 ? 'fin' : i === 0 ? 'debut' : 'milieu';
}
function rendreStatuts() {
  const ul = $('listeStatuts');
  ul.innerHTML = '';
  statuts.forEach((st) => {
    const li = document.createElement('li');
    li.className = 'statut-ligne';
    li.innerHTML = `<span class="statut t-${teinteStatut(st)}"></span><button class="suppr" title="Supprimer ce statut">×</button>`;
    const lib = li.querySelector('.statut');
    lib.textContent = st.nom; lib.title = 'Double-clic pour renommer';
    lib.addEventListener('dblclick', () => {
      lib.innerHTML = '<input type="text" maxlength="24">';
      const inp = lib.firstChild; inp.value = st.nom; inp.focus(); inp.select();
      const fini = (ok) => { if (ok && inp.value.trim()) st.nom = inp.value.trim(); sauverStatuts(); rendreStatuts(); rendreTaches(); };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') fini(true); if (e.key === 'Escape') fini(false); e.stopPropagation(); });
      inp.addEventListener('blur', () => fini(true));
    });
    li.querySelector('.suppr').addEventListener('click', () => {
      if (statuts.length <= 1) { toast('Il faut garder au moins un statut.'); return; }
      statuts = statuts.filter((x) => x !== st); sauverStatuts(); rendreStatuts(); rendreTaches();
    });
    ul.appendChild(li);
  });
}

function rendreTaches() {
  const ul = $('listeTaches');
  ul.innerHTML = '';
  const comptes = {};
  for (const p of E.pieces) comptes[p.tache] = (comptes[p.tache] || 0) + 1;
  E.taches.forEach((t, i) => {
    const li = document.createElement('li');
    li.className = 'tache' + (t.id === E.tacheActive ? ' active' : '') + (E.isole === t.id ? ' isolee' : '');
    li.innerHTML = `<span class="pastille" style="background:${t.couleur}" title="Changer la couleur"><input type="color" value="${t.couleur}"></span>
      <span class="libelle" title="Double-clic pour renommer"></span>
      <button class="statut t-${teinteStatut(statutTache(t))}" title="Statut (clic pour passer au suivant)"></button>
      <span class="num">${i < 9 ? i + 1 : ''}</span>
      <button class="isoler" title="Isoler cette tâche (I)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/></svg></button>
      <button class="suppr" title="Supprimer la tâche">×</button>`;
    li.querySelector('.libelle').textContent = t.nom;
    li.querySelector('.statut').textContent = statutTache(t).nom;
    li.addEventListener('click', (e) => {
      if (e.target.closest('.suppr, .isoler, .statut, input')) return;
      // pas de reconstruction de la liste ici : elle casserait le double-clic (renommer)
      E.tacheActive = t.id;
      ul.querySelectorAll('.tache').forEach((x) => x.classList.toggle('active', x === li));
    });
    li.querySelector('.libelle').addEventListener('dblclick', () => renommer(li, t));
    li.querySelector('.isoler').addEventListener('click', () => isoler(E.isole === t.id ? null : t.id));
    li.querySelector('.statut').addEventListener('click', () => {
      const i = statuts.indexOf(statutTache(t));
      memoriser(); t.statut = statuts[(i + 1) % statuts.length].id; apresChangement();
      toast(`« ${t.nom} » : ${statutTache(t).nom}`);
    });
    const ic = li.querySelector('input[type=color]');
    ic.addEventListener('change', () => { memoriser(); t.couleur = ic.value; apresChangement(); });
    li.querySelector('.suppr').addEventListener('click', () => {
      const n = comptes[t.id] || 0;
      if (n && !confirm(`Supprimer « ${t.nom} » et ses ${n} pièce(s) coloriée(s) ?`)) return;
      memoriser();
      E.taches = E.taches.filter((x) => x.id !== t.id);
      E.pieces = E.pieces.filter((p) => p.tache !== t.id);
      apresChangement();
    });
    ul.appendChild(li);
  });
}
function renommer(li, t) {
  const span = li.querySelector('.libelle');
  span.innerHTML = '<input type="text" maxlength="40">';
  const inp = span.firstChild;
  inp.value = t.nom; inp.focus(); inp.select();
  const fini = (ok) => {
    if (ok && inp.value.trim() && inp.value.trim() !== t.nom) { memoriser(); t.nom = inp.value.trim(); }
    apresChangement();
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') fini(true); if (e.key === 'Escape') fini(false); e.stopPropagation(); });
  inp.addEventListener('blur', () => fini(true));
}

// Isoler une tache : ses pieces ressortent, les autres s'estompent
function isoler(id) {
  E.isole = id;
  rendreTaches(); dessinerPieces();
  if (id) toast(`Tâche isolée : ${E.taches.find((t) => t.id === id)?.nom}`);
}

// ---------- Avancement ----------
function rendreAvance() {
  majZonesBlanches();
  const n = E.nbPages || 0, v = E.vues.length;
  $('txtPages').textContent = n ? (v === n ? 'Tout vérifié ✓' : `${v} / ${n} page${n > 1 ? 's' : ''} vérifiée${v > 1 ? 's' : ''}`) : '—';
  const b = $('btnPageVue');
  b.disabled = !E.doc;
  const vue = E.vues.includes(E.page);
  b.classList.toggle('fait', vue);
  b.textContent = vue ? 'Vérifiée ✓' : 'Page vérifiée';
}
function basculerPageVue() {
  if (!E.doc) return;
  memoriser();
  const vue = E.vues.includes(E.page);
  E.vues = vue ? E.vues.filter((p) => p !== E.page) : [...E.vues, E.page];
  apresChangement();
  if (!vue) {
    $('btnPageVue').classList.add('pop');
    setTimeout(() => $('btnPageVue').classList.remove('pop'), 500);
    if (E.vues.length === E.nbPages) toast('Bravo, tout le plan est vérifié !');
  }
}

// ---------- Ouverture du PDF ----------
async function ouvrir(fichier) {
  if (!fichier || !/pdf$/i.test(fichier.type || fichier.name)) { toast('Ce fichier n\'est pas un PDF.'); return; }
  const bytes = new Uint8Array(await fichier.arrayBuffer());
  let doc;
  try { doc = await pdfjs.getDocument({ data: bytes.slice() }).promise; }
  catch (e) { toast("Ce PDF n'a pas pu être lu."); return; }
  E.doc = doc; E.bytes = bytes; E.nomFichier = fichier.name;
  E.nbPages = doc.numPages; E.page = 1; E.pages.clear();
  // empreinte pdf.js + taille : deux PDF sans identifiant (/ID) peuvent avoir la meme empreinte
  const fp = doc.fingerprints?.[0] || fichier.name;
  E.cle = `repere:${fp}:${bytes.length}`;
  // couleurs enregistrees avant la 1.4 (cle sans la taille) : reprises si c'est le meme fichier
  try {
    const ancien = localStorage.getItem('repere:' + fp);
    if (ancien && !localStorage.getItem(E.cle) && JSON.parse(ancien).nom === fichier.name) {
      localStorage.setItem(E.cle, ancien); localStorage.removeItem('repere:' + fp);
    }
  } catch (e) { /* stockage indisponible */ }
  E.histo = []; E.futur = [];
  E.taches = []; E.pieces = []; E.vues = []; E.ignores = []; E.legendes = {}; E.notes = []; E.noteSel = null; E.isole = null; E.derniere = null;
  E.base = null; E.aEnvoyer = false; clearTimeout(minuterieEnvoi);
  const retrouve = charger();
  if (!E.taches.length) {
    // Taches de depart : renommables, la plupart du temps on en a quelques-unes
    E.taches = [{ id: uid(), nom: 'Tâche 1', couleur: COULEURS[0] }, { id: uid(), nom: 'Tâche 2', couleur: COULEURS[1] }];
  }
  E.tacheActive = E.taches[0].id;
  $('nomFichier').textContent = fichier.name;
  $('vide').hidden = true; $('feuille').hidden = false;
  $('btnExport').disabled = false;
  $('groupePages').hidden = E.nbPages < 2;
  await afficherPage(1, true);
  // ouverture : pas d'envoi tant qu'on n'a pas compare avec la version de l'equipe
  const aEnvoyer = E.aEnvoyer;
  sauver(false); E.aEnvoyer = aEnvoyer; dessinerPieces(); rendreTaches(); rendreAvance(); majBoutons();
  if (retrouve && E.pieces.length) toast(`Couleurs retrouvées : ${E.pieces.length} pièce(s).`);
  etatPartage(lireSession() ? 'envoi' : 'local');
  await synchroOuverture();
  proposerReprise(E.pieces.length > 0);
}

// Infos d'une page : formes vectorielles, textes (reperes) ; zones calculees a la demande
async function infosPage(n) {
  if (E.pages.has(n)) return E.pages.get(n);
  const page = await E.doc.getPage(n);
  const view = page.view;
  const ol = await page.getOperatorList();
  const noms = new Map();
  try {
    const oc = await E.doc.getOptionalContentConfig();
    for (const [id, g] of oc) noms.set(id, g.name || '');
  } catch (e) { /* pas de calques */ }
  const surface = (view[2] - view[0]) * (view[3] - view[1]);
  const formes = extraireFormes(ol, pdfjs.OPS, noms, surface * 0.35);
  const textes = [];
  try {
    const tc = await page.getTextContent();
    for (const it of tc.items) {
      const s = (it.str || '').trim();
      if (!s) continue;
      const [a, b, , , e, f] = it.transform;
      const h = Math.hypot(a, b) || it.height;
      textes.push({ s, bb: [e - 1, f - h * 0.25, e + it.width + 1, f + h * 1.05] });
    }
  } catch (e) { /* pas de texte */ }
  const info = { page, view, formes, textes, regions: null };
  E.pages.set(n, info);
  return info;
}
function regionsDe(info) {
  if (!info.regions) info.regions = construireRegions(info.formes, info.view);
  return info.regions;
}

// ---------- Affichage ----------
let rendu = null, minuterieRendu = 0;
async function afficherPage(n, ajuster = false) {
  E.page = n;
  const info = await infosPage(n);
  // la vue de pdf.js tient compte de la rotation de la page (/Rotate) : meme repere que l'image
  const vp = info.page.getViewport({ scale: 1 });
  $('svg').setAttribute('viewBox', `0 0 ${vp.width} ${vp.height}`);
  E.dim = [vp.width, vp.height]; $('nFleches').setAttribute('viewBox', `0 0 ${vp.width} ${vp.height}`);
  E.noteSel = null;
  $('calque').setAttribute('transform', `matrix(${vp.transform.join(' ')})`);
  if (ajuster) ajusterZoom(false);
  appliquerZoom(); dessinerNotes();
  $('txtPage').textContent = `${n} / ${E.nbPages}`;
  dessinerPieces(); rendreAvance(); majBoutons();
  // calcul des zones en tache de fond pour que le premier clic soit instantane
  setTimeout(() => {
    if (E.pages.get(n) !== info) return;
    regionsDe(info); rendreAvance(); dessinerReste(); dessinerLegende();
  }, 50);
}
function ajusterZoom(appliquer = true) {
  const info = E.pages.get(E.page);
  if (!info) return;
  const { width: W, height: H } = info.page.getViewport({ scale: 1 });
  const sc = $('scroll');
  E.base = Math.min((sc.clientWidth - 48) / W, (sc.clientHeight - 48) / H);
  E.zoom = 1;
  if (appliquer) appliquerZoom();
}
function appliquerZoom(ancre) {
  const info = E.pages.get(E.page);
  if (!info) return;
  const sc = $('scroll'), f = $('feuille');
  const { width: W, height: H } = info.page.getViewport({ scale: 1 });
  // garder le point sous la souris au meme endroit pendant le zoom
  let rel = null;
  if (ancre) {
    const r = f.getBoundingClientRect();
    rel = { fx: (ancre.x - r.left) / r.width, fy: (ancre.y - r.top) / r.height, x: ancre.x, y: ancre.y };
  }
  const k = E.base * E.zoom;
  f.style.width = `${W * k}px`; f.style.height = `${H * k}px`;
  f.style.setProperty('--k', k); // echelle px par point : la legende a l'ecran a la meme taille que dans l'export
  $('txtZoom').textContent = `${Math.round(E.zoom * 100)} %`; dessinerPoignees();
  if (rel) {
    const r = f.getBoundingClientRect();
    sc.scrollLeft += r.left + rel.fx * r.width - rel.x;
    sc.scrollTop += r.top + rel.fy * r.height - rel.y;
  }
  clearTimeout(minuterieRendu);
  minuterieRendu = setTimeout(rendreCanvas, 120);
}
async function rendreCanvas() {
  const info = E.pages.get(E.page);
  if (!info) return;
  const dpr = window.devicePixelRatio || 1;
  let sc = E.base * E.zoom * dpr;
  const W = info.view[2] - info.view[0], H = info.view[3] - info.view[1];
  // limite de taille du canvas (au-dela, l'image est simplement etiree)
  const maxCote = 8192;
  sc = Math.min(sc, maxCote / Math.max(W, H));
  const vp = info.page.getViewport({ scale: sc });
  if (rendu) { try { rendu.cancel(); } catch (e) { /* deja fini */ } }
  const tmp = document.createElement('canvas');
  tmp.width = Math.floor(vp.width); tmp.height = Math.floor(vp.height);
  rendu = info.page.render({ canvasContext: tmp.getContext('2d'), viewport: vp });
  try { await rendu.promise; } catch (e) { return; }
  const c = $('canvas');
  c.width = tmp.width; c.height = tmp.height;
  c.getContext('2d').drawImage(tmp, 0, 0);
}
function zoomer(facteur, ancre) {
  E.zoom = Math.max(0.25, Math.min(16, E.zoom * facteur));
  appliquerZoom(ancre);
}

// ---------- Dessin des pieces (SVG) ----------
const chemin = (pts, ferme = true) => {
  let d = '';
  for (let i = 0; i < pts.length; i += 2) d += (i ? 'L' : 'M') + pts[i].toFixed(2) + ' ' + pts[i + 1].toFixed(2);
  return d + (ferme ? 'Z' : '');
};
// Bord d'une piece sans les coupures qui relient les trous au contour (segments
// parcourus dans les deux sens) : sinon on verrait un trait en travers de la piece.
const bordSansCoupures = (pts) => {
  const n = pts.length / 2, cle = (i, j) => `${pts[2 * i].toFixed(2)},${pts[2 * i + 1].toFixed(2)}>${pts[2 * j].toFixed(2)},${pts[2 * j + 1].toFixed(2)}`;
  const segs = new Set();
  for (let i = 0; i < n; i++) segs.add(cle(i, (i + 1) % n));
  let d = '', ouvert = false;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (segs.has(cle(j, i))) { ouvert = false; continue; } // coupure : on saute
    if (!ouvert) { d += 'M' + pts[2 * i].toFixed(2) + ' ' + pts[2 * i + 1].toFixed(2); ouvert = true; }
    d += 'L' + pts[2 * j].toFixed(2) + ' ' + pts[2 * j + 1].toFixed(2);
  }
  return d;
};
function dessinerPieces() {
  const g = $('gPieces');
  g.innerHTML = '';
  for (const p of E.pieces) {
    if (p.page !== E.page) continue;
    // mode "ce qui reste" : tout ce qui est colorie passe en gris
    const c = E.reste ? '#8A8880' : couleurDe(p.tache);
    const grp = document.createElementNS(SVGNS, 'g');
    grp.setAttribute('class', 'piece');
    grp.dataset.id = p.id;
    if (E.isole && p.tache !== E.isole) grp.setAttribute('opacity', '0.12');
    for (const poly of p.polys) {
      const el = document.createElementNS(SVGNS, 'path');
      el.setAttribute('d', chemin(poly));
      el.setAttribute('fill', c); el.setAttribute('fill-opacity', E.reste ? '0.3' : '0.45');
      grp.appendChild(el);
      const bord = document.createElementNS(SVGNS, 'path');
      bord.setAttribute('d', bordSansCoupures(poly)); bord.setAttribute('fill', 'none');
      bord.setAttribute('stroke', c); bord.setAttribute('stroke-opacity', '0.8');
      bord.setAttribute('stroke-width', '0.6'); bord.setAttribute('stroke-linejoin', 'round');
      grp.appendChild(bord);
    }
    for (const tr of p.traits) {
      const el = document.createElementNS(SVGNS, 'path');
      el.setAttribute('d', chemin(tr, false));
      el.setAttribute('fill', 'none'); el.setAttribute('stroke', c);
      // surligneur : trait large et transparent ; lasso : traits des vis epaissis
      el.setAttribute('stroke-opacity', p.ep ? '0.4' : '0.7');
      el.setAttribute('stroke-width', p.ep || '1.6');
      el.setAttribute('stroke-linecap', 'round'); el.setAttribute('stroke-linejoin', 'round');
      grp.appendChild(el);
    }
    if (p.verif && !E.reste) {
      for (const poly of p.polys.length ? p.polys : p.traits) {
        const v = document.createElementNS(SVGNS, 'path');
        v.setAttribute('d', bordSansCoupures(poly)); v.setAttribute('fill', 'none');
        v.setAttribute('stroke', '#F59E0B'); v.setAttribute('stroke-width', '3.2'); v.setAttribute('stroke-dasharray', '6 3');
        grp.appendChild(v);
      }
    }
    g.appendChild(grp);
  }
  dessinerReste();
  majVerif();
  dessinerLegende();
}

// ---------- Legende (deplacable, meme place a l'ecran et dans l'export) ----------
// Dimensions en points, dans le repere de la page affichee (x vers la droite, y vers le bas)
const LEG = { pad: 7, lh: 17, carre: 11, fs: 11, ecart: 6 };
const texteLegende = (t) => (statutsActifs ? `${t.nom} · ${statutTache(t).nom}` : t.nom);
function tachesDeLaPage(n) {
  const ids = new Set(E.pieces.filter((p) => p.page === n).map((p) => p.tache));
  return E.taches.filter((t) => ids.has(t.id));
}
// Notes numerotees d'une page, dans l'ordre de creation : [{ num, texte }]
const numerotees = (n) => E.notes.filter((q) => q.page === n && q.n).map((q, i) => ({ num: i + 1, texte: texteSur(q.t).replace(/\s*\n\s*/g, ' ').slice(0, 90) }));
// Le PDF (police standard) ne sait ecrire que le latin : le reste devient « ? »
const texteSur = (s) => String(s || '').replace(/[^\n\x20-\x7E\u00A0-\u00FF\u20AC\u2013\u2014\u2018\u2019\u201C\u201D\u2026\u0152\u0153]/g, '?');
function tailleLegende(taches, largeurTexte, nums = []) {
  const lignes = [...taches.map(texteLegende), ...nums.map((q) => q.texte)];
  const w = 2 * LEG.pad + LEG.carre + LEG.ecart + Math.max(...lignes.map(largeurTexte));
  return [w, 2 * LEG.pad + lignes.length * LEG.lh - (LEG.lh - LEG.carre)];
}
// Coin le plus libre de la page (le moins de traits du dessin sous la legende)
function placeAuto(info, w, h) {
  const vp = info.page.getViewport({ scale: 1 });
  const R = info.regions;
  const m = 0.035;
  const coins = [[m, m], [1 - m - w / vp.width, m], [m, 1 - m - h / vp.height], [1 - m - w / vp.width, 1 - m - h / vp.height]];
  if (!R) return coins[0];
  let best = coins[0], min = Infinity;
  for (const [fx, fy] of coins) {
    let n = 0;
    for (let i = 0; i <= 16; i++) for (let j = 0; j <= 8; j++) {
      const [x, y] = vp.convertToPdfPoint(fx * vp.width + (w * i) / 16, fy * vp.height + (h * j) / 8);
      const u = Math.round((x - R.x0) * R.s), v = Math.round((R.y1 - y) * R.s);
      if (u >= 0 && v >= 0 && u < R.W && v < R.H) {
        const l = R.lab[v * R.W + u];
        if (l === 0) n += 3; // trait du dessin
        else if (l > 0 && R.infos[l].ok) n += 1; // dans une piece
      }
    }
    if (n < min) { min = n; best = [fx, fy]; }
  }
  return best;
}
let mesure = null;
const largeurEcran = (txt) => {
  mesure = mesure || document.createElement('canvas').getContext('2d');
  mesure.font = `${LEG.fs}px Geist, sans-serif`;
  return mesure.measureText(txt).width;
};
function positionLegende(n, info, w, h) {
  return E.legendes[n] ? [E.legendes[n].fx, E.legendes[n].fy] : placeAuto(info, w, h);
}
function dessinerLegende() {
  const el = $('legende');
  const info = E.pages.get(E.page);
  const taches = info ? tachesDeLaPage(E.page) : [];
  const nums = numerotees(E.page);
  if ((!taches.length && !nums.length) || E.reste) { el.hidden = true; return; }
  const [w, h] = tailleLegende(taches, largeurEcran, nums);
  const [fx, fy] = positionLegende(E.page, info, w, h);
  el.innerHTML = taches.map((t) => `<div class="leg-ligne"><span class="leg-carre" style="background:${t.couleur}"></span><span></span></div>`).join('')
    + nums.map((q) => `<div class="leg-ligne"><span class="leg-num">${q.num}</span><span></span></div>`).join('');
  el.querySelectorAll('.leg-ligne span:last-child').forEach((sp, i) => { sp.textContent = i < taches.length ? texteLegende(taches[i]) : nums[i - taches.length].texte; });
  el.style.left = `${fx * 100}%`; el.style.top = `${fy * 100}%`;
  el.hidden = false;
}
function brancherLegende() {
  const el = $('legende'), f = $('feuille');
  let glisse = null;
  el.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault(); ev.stopPropagation();
    const r = el.getBoundingClientRect();
    glisse = { dx: ev.clientX - r.left, dy: ev.clientY - r.top };
    el.setPointerCapture(ev.pointerId); el.classList.add('glisse');
  });
  el.addEventListener('pointermove', (ev) => {
    if (!glisse) return;
    const F = f.getBoundingClientRect(), r = el.getBoundingClientRect();
    const fx = Math.max(0, Math.min(1 - r.width / F.width, (ev.clientX - glisse.dx - F.left) / F.width));
    const fy = Math.max(0, Math.min(1 - r.height / F.height, (ev.clientY - glisse.dy - F.top) / F.height));
    el.style.left = `${fx * 100}%`; el.style.top = `${fy * 100}%`;
    E.legendes[E.page] = { fx: Math.round(fx * 1e4) / 1e4, fy: Math.round(fy * 1e4) / 1e4 };
  });
  const fin = () => { if (!glisse) return; glisse = null; el.classList.remove('glisse'); sauver(); };
  el.addEventListener('pointerup', fin);
  el.addEventListener('pointercancel', fin);
  el.addEventListener('dblclick', () => { delete E.legendes[E.page]; sauver(); dessinerLegende(); toast('Légende replacée automatiquement.'); });
}

// ---------- Notes : etiquettes de texte, pastilles numerotees, fleches ----------
// Positions en fractions de la page affichee (comme la legende) ; tailles en points x --k, comme dans l'export.
const NOTE = { padx: 5, pady: 4, lh: 13, fs: 11, d: 16 };
let elNotes = new Map(), editeur = null;
const frac = (ev) => { const r = $('feuille').getBoundingClientRect(); return [(ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height]; };
const bornes = (v) => Math.max(0, Math.min(1, Math.round(v * 1e4) / 1e4));
function dessinerNotes() {
  const cont = $('notes'), fl = $('nFleches');
  cont.querySelectorAll('.note').forEach((e) => e.remove());
  fl.innerHTML = ''; elNotes = new Map();
  if (E.noteSel && !E.notes.find((q) => q.id === E.noteSel)) E.noteSel = null;
  const ordre = E.notes.filter((q) => q.page === E.page && q.n);
  for (const q of E.notes.filter((x) => x.page === E.page)) {
    const el = document.createElement('div');
    el.className = 'note' + (q.n ? ' num' : '') + (q.id === E.noteSel ? ' sel' : '');
    el.textContent = q.n ? String(ordre.indexOf(q) + 1) : q.t;
    if (q.n) el.title = q.t;
    let ligne = null, pointe = null;
    if (q.a) {
      ligne = document.createElementNS(SVGNS, 'line'); ligne.setAttribute('class', 'fleche');
      pointe = document.createElementNS(SVGNS, 'circle'); pointe.setAttribute('class', 'pointe' + (q.id === E.noteSel ? ' sel' : '')); pointe.setAttribute('r', 2.5);
      fl.append(ligne, pointe);
    }
    cont.appendChild(el);
    elNotes.set(q.id, { el, ligne, pointe });
    placerNote(q);
    branchePoignee(q, el, 'deplace');
    if (pointe) branchePoignee(q, pointe, 'cible');
    el.addEventListener('dblclick', () => editerNote(q));
  }
}
function placerNote(q) {
  const o = elNotes.get(q.id);
  if (!o) return;
  const f = $('feuille'), W = f.offsetWidth || 1, H = f.offsetHeight || 1;
  o.el.style.left = `${q.x * 100}%`; o.el.style.top = `${q.y * 100}%`;
  if (!o.ligne) return;
  const cx = (q.x + o.el.offsetWidth / 2 / W) * E.dim[0], cy = (q.y + o.el.offsetHeight / 2 / H) * E.dim[1];
  const tx = q.a[0] * E.dim[0], ty = q.a[1] * E.dim[1];
  o.ligne.setAttribute('x1', cx); o.ligne.setAttribute('y1', cy); o.ligne.setAttribute('x2', tx); o.ligne.setAttribute('y2', ty);
  o.pointe.setAttribute('cx', tx); o.pointe.setAttribute('cy', ty);
}
function selectionner(id) {
  E.noteSel = id;
  document.querySelectorAll('.note.sel, .pointe.sel').forEach((e) => e.classList.remove('sel'));
  const o = elNotes.get(id);
  if (o) { o.el.classList.add('sel'); o.pointe?.classList.add('sel'); }
}
// Deplacer une etiquette, deplacer la pointe d'une fleche (Alt+glisser depuis l'etiquette : tirer une fleche)
function branchePoignee(q, el, genre) {
  let g = null;
  el.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || E.outil !== 'note') return;
    ev.preventDefault(); ev.stopPropagation();
    selectionner(q.id);
    const [fx, fy] = frac(ev);
    g = { type: genre === 'deplace' && ev.altKey ? 'fleche' : genre, dx: fx - q.x, dy: fy - q.y, avant: instantane(), fait: false };
    el.setPointerCapture(ev.pointerId);
  });
  el.addEventListener('pointermove', (ev) => {
    if (!g) return;
    const [fx, fy] = frac(ev);
    if (!g.fait) { E.histo.push(g.avant); if (E.histo.length > 100) E.histo.shift(); E.futur = []; g.fait = true; majBoutons(); }
    if (g.type === 'deplace') { q.x = bornes(fx - g.dx); q.y = bornes(fy - g.dy); }
    else q.a = [bornes(fx), bornes(fy)];
    if (g.type === 'fleche' && !elNotes.get(q.id).ligne) { dessinerNotes(); return; }
    placerNote(q);
  });
  const fin = () => { if (!g) return; const t = g; g = null; if (t.fait) { sauver(); dessinerNotes(); selectionner(q.id); } };
  el.addEventListener('pointerup', fin); el.addEventListener('pointercancel', fin);
  if (genre === 'cible') el.addEventListener('dblclick', () => { memoriser(); q.a = null; sauver(); dessinerNotes(); toast('Flèche retirée.'); });
}
function fermerEditeur() { if (editeur) { const e = editeur; editeur = null; e.remove(); } }
// q = note existante, ou null pour en creer une en `pos` ({x, y, a})
function editerNote(q, pos) {
  fermerEditeur();
  const ta = document.createElement('textarea');
  ta.className = 'note-editeur'; ta.rows = 1; ta.value = q ? q.t : '';
  ta.placeholder = (q ? q.n : E.typeNote === 'num') ? 'Remarque' : 'Texte';
  ta.style.left = `${(q ? q.x : pos.x) * 100}%`; ta.style.top = `${(q ? q.y : pos.y) * 100}%`;
  $('notes').appendChild(ta); editeur = ta;
  if (q) { const o = elNotes.get(q.id); if (o) o.el.style.visibility = 'hidden'; }
  let fini = false;
  const valider = (ok) => {
    if (fini) return; fini = true;
    const txt = ta.value.trim();
    if (editeur === ta) editeur = null;
    ta.remove();
    if (ok && q) {
      if (!txt) { supprimerNote(q.id); return; }
      if (txt !== q.t) { memoriser(); q.t = txt; sauver(); dessinerLegende(); }
    } else if (ok && txt) {
      memoriser();
      const nq = { id: uid(), page: E.page, x: pos.x, y: pos.y, t: txt, n: E.typeNote === 'num', a: pos.a };
      E.notes.push(nq); E.noteSel = nq.id; sauver(); dessinerLegende();
    }
    dessinerNotes();
  };
  ta.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); valider(true); }
    else if (ev.key === 'Escape') { ev.preventDefault(); valider(false); }
  });
  ta.addEventListener('blur', () => valider(true));
  setTimeout(() => { ta.focus(); ta.select(); }, 30);
}
function supprimerNote(id) {
  memoriser();
  E.notes = E.notes.filter((q) => q.id !== id);
  E.noteSel = null; sauver(); dessinerNotes(); dessinerLegende();
}
function brancherNotes() {
  const svg = $('svg');
  let g = null;
  const apercu = (cx, cy) => {
    $('nFleches').querySelectorAll('.apercu').forEach((e) => e.remove());
    if (cx == null) return;
    const l = document.createElementNS(SVGNS, 'line'), p = document.createElementNS(SVGNS, 'circle');
    l.setAttribute('class', 'fleche apercu'); p.setAttribute('class', 'pointe apercu'); p.setAttribute('r', 2.5);
    l.setAttribute('x1', g.fx * E.dim[0]); l.setAttribute('y1', g.fy * E.dim[1]); l.setAttribute('x2', cx * E.dim[0]); l.setAttribute('y2', cy * E.dim[1]);
    p.setAttribute('cx', g.fx * E.dim[0]); p.setAttribute('cy', g.fy * E.dim[1]);
    $('nFleches').append(l, p);
  };
  svg.addEventListener('pointerdown', (ev) => {
    if (E.outil !== 'note' || !E.doc || ev.button !== 0 || espace) return;
    ev.preventDefault();
    document.querySelectorAll('.note.sel, .pointe.sel').forEach((e) => e.classList.remove('sel')); E.noteSel = null;
    const [fx, fy] = frac(ev);
    g = { fx, fy, x0: ev.clientX, y0: ev.clientY, glisse: false };
    svg.setPointerCapture(ev.pointerId);
  });
  svg.addEventListener('pointermove', (ev) => {
    if (!g) return;
    if (!g.glisse && Math.hypot(ev.clientX - g.x0, ev.clientY - g.y0) > 8) g.glisse = true;
    if (g.glisse) { const [cx, cy] = frac(ev); apercu(cx, cy); }
  });
  svg.addEventListener('pointerup', (ev) => {
    if (!g || ev.button !== 0) return;
    const t = g; g = null; apercu(null);
    const [fx, fy] = frac(ev);
    // glisser depuis une piece : la pointe reste la ou on a appuye, l'etiquette va la ou on relache
    if (t.glisse) editerNote(null, { x: bornes(fx), y: bornes(fy), a: [bornes(t.fx), bornes(t.fy)] });
    else editerNote(null, { x: bornes(t.fx), y: bornes(t.fy), a: null });
  });
  svg.addEventListener('pointercancel', () => { g = null; $('nFleches').querySelectorAll('.apercu').forEach((e) => e.remove()); });
  const choisir = (t) => { E.typeNote = t; $('typeTexte').classList.toggle('actif', t === 'texte'); $('typeNum').classList.toggle('actif', t === 'num'); };
  $('typeTexte').addEventListener('click', () => choisir('texte'));
  $('typeNum').addEventListener('click', () => choisir('num'));
}

// ---------- Ce qui reste (zones encore blanches) ----------
// Renvoie les zones blanches et la part de surface coloriee
function zonesBlanches(info) {
  if (!info?.regions) return Object.assign([], { part: 0 });
  const R = info.regions;
  const pts = pointsInterieurs(R);
  const pieces = E.pieces.filter((p) => p.page === E.page);
  const ignores = E.ignores.filter((z) => z.page === E.page);
  const minAire = 10; // pt2 : on oublie les tout petits vides (tetes de vis, jours entre traits)
  const res = [];
  let total = 0, colorie = 0;
  for (let l = 1; l < R.infos.length; l++) {
    const inf = R.infos[l];
    if (!inf.ok || !pts[l] || aireZone(R, l) < minAire) continue;
    const [x, y] = pts[l];
    if (ignores.some((z) => zoneSous(R, z.x, z.y) === l)) continue;
    const a = aireZone(R, l);
    total += a;
    if (pieces.some((p) => couvre(p, x, y))) { colorie += a; continue; }
    res.push(l);
  }
  res.part = total ? colorie / total : 0;
  return res;
}
function couvre(p, x, y) {
  for (const poly of p.polys) if (dedans(x, y, poly)) return true;
  if (p.ep) for (const tr of p.traits) if (presDeTrait(x, y, tr, p.ep / 2)) return true;
  return false;
}
function majZonesBlanches() {
  const el = $('txtReste');
  const info = E.pages.get(E.page);
  if (!info || !info.regions) { el.textContent = E.doc ? 'Analyse du plan…' : ''; $('nbReste').textContent = '–'; $('barreSurface').style.width = '0'; return; }
  const z = zonesBlanches(info), n = z.length;
  const pc = z.part * 100;
  $('nbReste').textContent = pc > 0 && pc < 1 ? '< 1 %' : `${Math.floor(pc)} %`;
  $('barreSurface').style.width = `${z.part * 100}%`;
  el.textContent = n === 0 ? '· rien d\'oublié ✓' : '';
}
function dessinerReste() {
  const g = $('gReste');
  g.innerHTML = '';
  if (!E.reste) return;
  const info = E.pages.get(E.page);
  if (!info) return;
  const R = regionsDe(info);
  for (const l of zonesBlanches(info)) {
    const el = document.createElementNS(SVGNS, 'path');
    const c = contourZone(R, l);
    el.setAttribute('d', chemin(c));
    el.setAttribute('fill', '#E03131'); el.setAttribute('fill-opacity', '0.35');
    g.appendChild(el);
    const bord = document.createElementNS(SVGNS, 'path');
    bord.setAttribute('d', bordSansCoupures(c)); bord.setAttribute('fill', 'none');
    bord.setAttribute('stroke', '#E03131'); bord.setAttribute('stroke-width', '0.8');
    g.appendChild(bord);
  }
}
function basculerReste() {
  if (!E.doc) { toast("Ouvre d'abord un PDF."); return; }
  E.reste = !E.reste;
  $('btnReste').classList.toggle('actif', E.reste);
  dessinerPieces();
  if (E.reste) toast('Ce qui reste : en rouge les zones pas encore coloriées. Clic droit sur une zone pour l\'ignorer.');
}
// Clic droit en mode "ce qui reste" : ignorer / reprendre une zone (cartouche, vide...)
function ignorerZone(x, y) {
  const info = E.pages.get(E.page);
  const R = regionsDe(info);
  const l = zoneSous(R, x, y);
  if (!l) return;
  memoriser();
  const deja = E.ignores.find((z) => z.page === E.page && zoneSous(R, z.x, z.y) === l);
  if (deja) E.ignores = E.ignores.filter((z) => z !== deja);
  else { const p = pointsInterieurs(R)[l] || [x, y]; E.ignores.push({ page: E.page, x: p[0], y: p[1] }); }
  apresChangement();
}

function survol(polys, traits = [], couleur) {
  const g = $('gSurvol');
  g.innerHTML = '';
  if (!polys) return;
  const c = couleur || couleurDe(E.tacheActive);
  for (const poly of polys) {
    const el = document.createElementNS(SVGNS, 'path');
    el.setAttribute('d', chemin(poly));
    el.setAttribute('class', 'survol');
    el.setAttribute('fill', c); el.setAttribute('fill-opacity', '0.18');
    g.appendChild(el);
    const bord = document.createElementNS(SVGNS, 'path');
    bord.setAttribute('d', bordSansCoupures(poly)); bord.setAttribute('class', 'survol'); bord.setAttribute('fill', 'none');
    bord.setAttribute('stroke', c); bord.setAttribute('stroke-width', '1.2');
    bord.setAttribute('vector-effect', 'non-scaling-stroke');
    bord.setAttribute('stroke-dasharray', '4 3');
    g.appendChild(bord);
  }
  for (const tr of traits) {
    const el = document.createElementNS(SVGNS, 'path');
    el.setAttribute('d', chemin(tr, false));
    el.setAttribute('class', 'survol'); el.setAttribute('fill', 'none');
    el.setAttribute('stroke', c); el.setAttribute('stroke-width', '2');
    el.setAttribute('vector-effect', 'non-scaling-stroke');
    g.appendChild(el);
  }
}

// ---------- Coordonnees souris -> PDF ----------
function versPdf(ev) {
  const g = $('calque');
  const m = g.getScreenCTM().inverse();
  const pt = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m);
  return [pt.x, pt.y];
}
const tolerance = () => 6 / (E.base * E.zoom); // ~6 px a l'ecran, en points PDF

// Piece deja coloriee sous le point (la plus petite)
function pieceSous(x, y) {
  let best = null, bestA = Infinity;
  for (const p of E.pieces) {
    if (p.page !== E.page) continue;
    for (const poly of p.polys) {
      if (dedans(x, y, poly)) { const a = aire(poly); if (a < bestA) { best = p; bestA = a; } }
    }
    for (const tr of p.traits) {
      if (presDeTrait(x, y, tr, Math.max(tolerance(), (p.ep || 0) / 2)) && 0 < bestA) { best = p; bestA = 0; }
    }
  }
  return best;
}
function presDeTrait(x, y, t, tol) {
  for (let i = 2; i < t.length; i += 2) {
    const ax = t[i - 2], ay = t[i - 1], bx = t[i], by = t[i + 1];
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
    const k = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L));
    if (Math.hypot(ax + k * dx - x, ay + k * dy - y) < tol) return true;
  }
  return false;
}

// Ce qu'un clic "Piece" prendrait a cet endroit
function cibleClic(x, y) {
  const info = E.pages.get(E.page);
  if (!info) return null;
  // 1. un repere texte
  const t = info.textes.find((t) => x >= t.bb[0] && x <= t.bb[2] && y >= t.bb[1] && y <= t.bb[3]);
  if (t) {
    const [a, b, c, d] = t.bb;
    return { genre: 'repere', nom: t.s, polys: [[a, b, c, b, c, d, a, d]], traits: [] };
  }
  // 2. une zone fermee (pot de peinture intelligent)
  const R = regionsDe(info);
  const l = zoneSous(R, x, y);
  if (!l) return null;
  const poly = contourZone(R, l);
  if (poly.length < 6) return null;
  return { genre: 'forme', cle: l, aire: aireZone(R, l), polys: [poly], traits: [] };
}

// ---------- Ajout / suppression ----------
function ajouterPiece(cible) {
  if (!E.tacheActive) { toast("Crée d'abord une tâche."); return; }
  memoriser();
  const p = {
    id: uid(), page: E.page, tache: E.tacheActive, genre: cible.genre, nom: cible.nom || '',
    polys: cible.polys.map(arr), traits: (cible.traits || []).map(arr),
  };
  if (cible.ep) p.ep = Math.round(cible.ep * 100) / 100;
  E.pieces.push(p);
  E.derniere = p.id;
  apresChangement();
}
// Maj+clic : la zone s'ajoute a la derniere piece (une tole coupee en plusieurs zones = 1 piece)
function ajouterALaDerniere(cible) {
  const p = E.pieces.find((q) => q.id === E.derniere);
  if (!p || p.page !== E.page || p.tache !== E.tacheActive) { ajouterPiece(cible); return; }
  memoriser();
  p.polys.push(...cible.polys.map(arr));
  p.traits.push(...(cible.traits || []).map(arr));
  apresChangement();
}

// ---------- Verrou : une piece coloriee ne prend pas une autre couleur ----------
// (Alt = forcer : Alt+clic change la tache d'une piece, Alt sur les autres outils passe par-dessus)
let forcer = false; // Alt enfonce pendant le dernier geste
const piecesPage = () => E.pieces.filter((p) => p.page === E.page);
// Le point est-il deja colorie ?
const dejaColorie = (x, y) => piecesPage().some((p) => couvre(p, x, y));
// Une zone (numero) est-elle deja coloriee ? On teste son point interieur.
function zoneColoriee(R, l) {
  const pt = pointsInterieurs(R)[l];
  return !!pt && dejaColorie(pt[0], pt[1]);
}
// Une forme libre (rectangle, polygone) chevauche-t-elle une piece deja coloriee ?
// Tolerance : un petit debordement (quelques mm) sur une piece voisine ne bloque pas.
// On bloque seulement si la forme est surtout sur du deja colorie, ou si elle englobe en grande partie une piece coloriee.
function chevauche(poly) {
  const xs = poly.filter((_v, i) => i % 2 === 0), ys = poly.filter((_v, i) => i % 2 === 1);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const N = 24;
  let dedansN = 0, couvert = 0;
  for (let a = 0; a < N; a++) {
    for (let b = 0; b < N; b++) {
      const x = x0 + ((a + 0.5) / N) * (x1 - x0), y = y0 + ((b + 0.5) / N) * (y1 - y0);
      if (!dedans(x, y, poly)) continue;
      dedansN++;
      if (dejaColorie(x, y)) couvert++;
    }
  }
  if (dedansN && couvert / dedansN > 0.5) return true;
  // une piece coloriee presque entierement dans la nouvelle forme : elle serait recouverte
  for (const p of piecesPage()) {
    for (const q of p.polys) {
      let n = 0;
      for (let i = 0; i < q.length; i += 2) if (dedans(q[i], q[i + 1], poly)) n++;
      if (n * 2 >= q.length / 2 && n > 0) return true;
    }
  }
  return false;
}
// La forme est decoupee : on lui retire ce qui est deja colorie (plus de bande plus foncee a la jonction).
// Renvoie la liste des morceaux (vide si tout etait deja colorie). Si le calcul echoue, la forme reste entiere.
function decouperSurColorie(poly) {
  // leger decalage (0,002 pt) : evite les cas ou deux cotes tombent exactement sur la meme ligne
  let morceaux = [poly.map((v, i) => v + 0.002 * Math.sin(i * 12.9898 + 1.7))];
  for (const p of piecesPage()) {
    for (const q of p.polys) {
      const bq = boite(q);
      const suite = [];
      for (const m of morceaux) {
        const bm = boite(m);
        if (bm[2] < bq[0] || bm[0] > bq[2] || bm[3] < bq[1] || bm[1] > bq[3]) { suite.push(m); continue; }
        const r = soustraire(m, q);
        if (r === null) suite.push(m); else suite.push(...r);
      }
      morceaux = suite;
    }
  }
  return morceaux.filter((m) => aire(m) > 1);
}
const toastVerrou = () => toast('Surtout sur du déjà colorié : Alt pour passer par-dessus (Alt+clic pour changer une pièce de tâche).');

// ---------- Retoucher un contour (poignees) ----------
const POIGNEES_MAX = 80; // au-dela (pieces detectees tres detaillees) : trop de points pour etre utile
let poignee = null;      // poignee en cours de deplacement
function pieceContour() { const p = E.pieces.find((q) => q.id === E.contourSel); return p && p.page === E.page ? p : null; }
function dessinerPoignees() {
  const g = $('gPoignees'); if (!g) return;
  g.innerHTML = '';
  const p = E.outil === 'contour' ? pieceContour() : null;
  if (!p) return;
  const r = 5 / (E.base * E.zoom);
  const pt = (x, y, pi, i, mid) => {
    const c = document.createElementNS(SVGNS, 'circle');
    c.setAttribute('cx', x); c.setAttribute('cy', y); c.setAttribute('r', mid ? r * 0.6 : r);
    c.setAttribute('class', 'poignee' + (mid ? ' mid' : '')); c.dataset.pi = pi; c.dataset.i = i; if (mid) c.dataset.mid = 1;
    g.appendChild(c);
  };
  p.polys.forEach((poly, pi) => {
    const n = poly.length / 2; if (n > POIGNEES_MAX) return;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; pt((poly[2 * i] + poly[2 * j]) / 2, (poly[2 * i + 1] + poly[2 * j + 1]) / 2, pi, i, true); }
    for (let i = 0; i < n; i++) pt(poly[2 * i], poly[2 * i + 1], pi, i, false);
  });
}
function clicContour(ev) {
  const svg = $('svg'), [x, y] = versPdf(ev);
  ev.preventDefault();
  const h = ev.target.closest?.('.poignee'), p = pieceContour();
  if (h && p) {
    poignee = { p, pi: +h.dataset.pi, i: +h.dataset.i, mid: !!h.dataset.mid, fait: false };
    svg.setPointerCapture(ev.pointerId); return;
  }
  const q = pieceSous(x, y);
  E.contourSel = q ? q.id : null;
  if (q && q.polys.every((poly) => poly.length / 2 > POIGNEES_MAX)) toast('Contour trop détaillé pour être retouché point par point : refais-le avec le polygone.');
  dessinerPoignees();
}
function deplacerPoignee(ev) {
  const h = poignee, poly = h.p.polys[h.pi]; if (!poly) return;
  let [x, y] = versPdf(ev);
  if (!h.fait) { memoriser(); if (h.mid) { poly.splice(2 * (h.i + 1), 0, x, y); h.i += 1; } h.fait = true; }
  if (ev.shiftKey) { // Maj : angle cale sur le point precedent
    const n = poly.length / 2, pr = (h.i + n - 1) % n;
    [x, y] = accrocheAngle([poly[2 * pr], poly[2 * pr + 1]], x, y);
  }
  poly[2 * h.i] = x; poly[2 * h.i + 1] = y;
  dessinerPieces(); dessinerPoignees();
}
function finirPoignee() {
  const h = poignee; poignee = null;
  if (h?.fait) apresChangement();
}
function supprimerSommet(ev) {
  const p = pieceContour(); if (!p) return;
  const [x, y] = versPdf(ev), r = 8 / (E.base * E.zoom); // le glissement capte la souris : on cherche le sommet le plus proche
  for (const poly of p.polys) {
    if (poly.length / 2 > POIGNEES_MAX) continue;
    for (let i = 0; i < poly.length; i += 2) {
      if (Math.hypot(poly[i] - x, poly[i + 1] - y) > r) continue;
      if (poly.length / 2 <= 3) { toast('Un contour garde au moins 3 points.'); return; }
      memoriser(); poly.splice(i, 2); apresChangement(); return;
    }
  }
}

// ---------- Outils souris ----------
let trace = null;      // lasso / polygone / rectangle en cours
let pan = null, espace = false;

function majTrace() {
  const g = $('gTrace');
  g.innerHTML = '';
  if (!trace) return;
  const el = document.createElementNS(SVGNS, 'path');
  if (trace.genre === 'surligneur') {
    el.setAttribute('d', chemin(trace.pts, false));
    el.setAttribute('fill', 'none'); el.setAttribute('stroke', couleurDe(E.tacheActive));
    el.setAttribute('stroke-opacity', '0.4'); el.setAttribute('stroke-width', trace.ep);
    el.setAttribute('stroke-linecap', 'round'); el.setAttribute('stroke-linejoin', 'round');
    g.appendChild(el);
    return;
  }
  let pts = trace.pts;
  if (trace.genre === 'rect' && trace.fin) {
    const [ax, ay] = trace.debut, [bx, by] = trace.fin;
    pts = [ax, ay, bx, ay, bx, by, ax, by];
  } else if (trace.genre === 'poly' && trace.souris) pts = [...pts, ...trace.souris];
  if (pts.length < 4) return;
  el.setAttribute('d', chemin(pts, trace.genre !== 'poly'));
  el.setAttribute('fill', couleurDe(E.tacheActive)); el.setAttribute('fill-opacity', '0.12');
  el.setAttribute('stroke', couleurDe(E.tacheActive)); el.setAttribute('stroke-width', '1.5');
  el.setAttribute('vector-effect', 'non-scaling-stroke'); el.setAttribute('stroke-dasharray', '5 4');
  g.appendChild(el);
}

function boiteLasso(p) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (let i = 0; i < p.length; i += 2) { a = Math.min(a, p[i]); c = Math.max(c, p[i]); b = Math.min(b, p[i + 1]); d = Math.max(d, p[i + 1]); }
  return [a, b, c, d];
}
// Ce trait ou ce contour existe-t-il deja dans une piece de la page ? (memes points, a 0,6 pt pres)
function dejaPris(pts) {
  const meme = (q) => q.length === pts.length && q.every((v, i) => Math.abs(v - pts[i]) < 0.6);
  return piecesPage().some((p) => p.polys.some(meme) || p.traits.some(meme));
}
function finirLasso(poly) {
  const info = E.pages.get(E.page);
  if (aire(poly) < 1) return;
  const fs = formesDansLasso(info.formes, poly);
  // reperes texte dans le lasso
  const txt = info.textes.filter((t) => dedans((t.bb[0] + t.bb[2]) / 2, (t.bb[1] + t.bb[3]) / 2, poly));
  if (!fs.length && !txt.length) { toast('Aucun trait entièrement dans le lasso.'); return; }
  const polys = [], traits = [];
  let sautees = 0;
  const libre = (f) => {
    if (!forcer && dejaPris(f.pts)) { sautees++; return false; } // vis ou trait deja colorie (meme avec un lasso)
    if (forcer || !f.ferme) return true;
    const [a, b, c, d] = boiteLasso(f.pts), cx = (a + c) / 2, cy = (b + d) / 2;
    if (dedans(cx, cy, f.pts) && dejaColorie(cx, cy)) { sautees++; return false; }
    return true;
  };
  for (const f of fs) if (libre(f)) (f.ferme ? polys : traits).push(f.pts);
  // les petites zones fermees dans le lasso (corps de vis, tetes, rondelles) sont remplies
  const R = regionsDe(info), bb = boiteLasso(poly);
  for (let l = 1; l < R.infos.length; l++) {
    if (!R.infos[l].ok) continue;
    const b = boiteZone(R, l);
    if (b[0] < bb[0] || b[1] < bb[1] || b[2] > bb[2] || b[3] > bb[3]) continue;
    const c = contourZone(R, l);
    const pi = pointsInterieurs(R)[l];
    if (pi && fs.some((f) => f.ferme && dedans(pi[0], pi[1], f.pts))) continue; // deja prise par sa forme
    if (!forcer && (zoneColoriee(R, l) || dejaPris(c))) { sautees++; continue; } // verrou
    let ok = true;
    for (let i = 0; i < c.length && ok; i += 2) ok = dedans(c[i], c[i + 1], poly);
    if (ok) polys.push(c);
  }
  for (const t of txt) {
    const [a, b, c, d] = t.bb;
    if (!forcer && dejaColorie((a + c) / 2, (b + d) / 2)) { sautees++; continue; }
    polys.push([a, b, c, b, c, d, a, d]);
  }
  // une zone a moitie sous du deja colorie est coupee (comme polygone et rectangle) ; Alt = tout garder
  const coupes = forcer ? polys : polys.flatMap((q) => decouperSurColorie(q));
  if (!coupes.length && !traits.length) { if (sautees || polys.length) toastVerrou(); return; }
  ajouterPiece({ genre: 'lasso', polys: coupes, traits });
}

function brancherSouris() {
  const svg = $('svg'), sc = $('scroll');

  svg.addEventListener('pointerdown', (ev) => {
    if (!E.doc) return;
    if (ev.button === 1 || espace) { // deplacement
      pan = { x: ev.clientX, y: ev.clientY, l: sc.scrollLeft, t: sc.scrollTop };
      sc.classList.add('glisse'); svg.setPointerCapture(ev.pointerId); ev.preventDefault(); return;
    }
    if (ev.button !== 0) return;
    if (E.outil === 'note') return; // gere par brancherNotes
    if (E.outil === 'contour') { clicContour(ev); return; }
    if (menuOuvert) { menuOuvert = false; return; } // ce clic ne fait que fermer le menu
    forcer = ev.altKey;
    ev.preventDefault(); // evite qu'un texte selectionne ailleurs parte en glisser-deposer
    window.getSelection()?.removeAllRanges();
    const [x, y] = versPdf(ev);
    if (E.outil === 'gomme') {
      trace = { genre: 'gomme', efface: false };
      svg.setPointerCapture(ev.pointerId);
      gommerA(x, y);
      return;
    }
    if (E.outil === 'surligneur') {
      trace = { genre: 'surligneur', pts: [x, y, x, y], ep: E.epaisseur / (E.base * E.zoom) };
      svg.setPointerCapture(ev.pointerId); survol(null);
    } else if (E.outil === 'lasso') { trace = { genre: 'lasso', pts: [x, y] }; svg.setPointerCapture(ev.pointerId); }
    else if (E.outil === 'rect') { trace = { genre: 'rect', debut: [x, y], fin: null, pts: [] }; svg.setPointerCapture(ev.pointerId); }
    else if (E.outil === 'poly') {
      if (!trace) trace = { genre: 'poly', pts: [] };
      // clic sur le premier point : on ferme
      const t = tolerance() * 1.5;
      if (trace.pts.length >= 6 && Math.hypot(x - trace.pts[0], y - trace.pts[1]) < t) { finirPoly(); return; }
      // Maj : le segment prend l'angle le plus proche (0, 15, 30, 45, 90 degres...)
      const [px, py] = ev.shiftKey ? accrocheAngle(trace.pts, x, y) : [x, y];
      trace.pts.push(px, py);
    }
    majTrace();
  });

  svg.addEventListener('pointermove', (ev) => {
    if (poignee) { deplacerPoignee(ev); return; }
    if (pan) {
      sc.scrollLeft = pan.l - (ev.clientX - pan.x); sc.scrollTop = pan.t - (ev.clientY - pan.y); return;
    }
    if (!E.doc) return;
    const [x, y] = versPdf(ev);
    if (trace) {
      if (trace.genre === 'gomme') { gommerA(x, y); survolerA(x, y, ev); return; }
      if (trace.genre === 'surligneur' && ev.buttons & 1) {
        if (ev.shiftKey) {
          // Maj : trait droit, avec des crans tous les 15 degres (0, 45, 90...)
          const x0 = trace.pts[0], y0 = trace.pts[1];
          const L = Math.hypot(x - x0, y - y0);
          const a = Math.round(Math.atan2(y - y0, x - x0) / (Math.PI / 12)) * (Math.PI / 12);
          trace.pts = [x0, y0, x0 + L * Math.cos(a), y0 + L * Math.sin(a)];
        }
        else {
          const n = trace.pts.length;
          if (Math.hypot(x - trace.pts[n - 2], y - trace.pts[n - 1]) > tolerance() / 4) trace.pts.push(x, y);
        }
      } else if (trace.genre === 'lasso' && ev.buttons & 1) {
        const n = trace.pts.length;
        if (Math.hypot(x - trace.pts[n - 2], y - trace.pts[n - 1]) > tolerance() / 3) trace.pts.push(x, y);
      } else if (trace.genre === 'rect' && ev.buttons & 1) trace.fin = [x, y];
      else if (trace.genre === 'poly') trace.souris = ev.shiftKey ? accrocheAngle(trace.pts, x, y) : [x, y];
      majTrace(); return;
    }
    survolerA(x, y, ev);
  });

  svg.addEventListener('pointerup', (ev) => {
    if (poignee) { finirPoignee(); return; }
    forcer = forcer || ev.altKey;
    if (pan) { pan = null; sc.classList.remove('glisse'); return; }
    if (!trace || ev.button !== 0) {
      if (ev.button === 0 && !trace) clicSimple(ev);
      return;
    }
    if (trace.genre === 'gomme') {
      const t = trace; trace = null;
      if (t.efface) apresChangement();
      return;
    }
    if (trace.genre === 'surligneur') {
      const t = trace; trace = null; majTrace();
      const c = surlignageIntelligent(lisser(t.pts, t.ep / 8), t.ep, ev.altKey);
      if (c) ajouterPiece(c);
    } else if (trace.genre === 'lasso') { const p = trace.pts; trace = null; majTrace(); if (p.length >= 6) finirLasso(p); else clicSimple(ev); }
    else if (trace.genre === 'rect') {
      const t = trace; trace = null; majTrace();
      if (t.fin && Math.abs(t.fin[0] - t.debut[0]) > tolerance() && Math.abs(t.fin[1] - t.debut[1]) > tolerance()) {
        const [ax, ay] = t.debut, [bx, by] = t.fin;
        const r = [ax, ay, bx, ay, bx, by, ax, by];
        if (!forcer && chevauche(r)) toastVerrou();
        else {
          const morceaux = forcer ? [r] : decouperSurColorie(r);
          if (morceaux.length) ajouterPiece({ genre: 'rect', polys: morceaux, traits: [] }); else toastVerrou();
        }
      } else clicSimple(ev);
    }
  });

  // Geste interrompu par le navigateur (glisser-deposer natif d'un texte selectionne,
  // changement de fenetre...) : on termine proprement, sinon la gomme continuerait
  // d'effacer au simple survol et rien ne serait enregistre.
  svg.addEventListener('pointercancel', () => {
    if (poignee) { finirPoignee(); return; }
    if (pan) { pan = null; sc.classList.remove('glisse'); return; }
    if (!trace || trace.genre === 'poly') return;
    const t = trace; trace = null; majTrace();
    if (t.genre === 'gomme' && t.efface) apresChangement();
  });
  // pas de glisser-deposer natif ni de selection de texte depuis le plan
  svg.addEventListener('dragstart', (ev) => ev.preventDefault());
  svg.addEventListener('dblclick', (ev) => { if (E.outil === 'contour') { supprimerSommet(ev); return; } if (trace?.genre === 'poly') finirPoly(); });
  svg.addEventListener('contextmenu', (ev) => {
    if (!E.doc) return;
    ev.preventDefault();
    if (trace?.genre === 'poly' && trace.pts.length) { menuContour(ev.clientX, ev.clientY); return; }
    if (E.reste) { ignorerZone(...versPdf(ev)); return; }
    // pipette : reprendre la tache de la piece cliquee
    const p = pieceSous(...versPdf(ev));
    if (!p) { toast('Clic droit sur une pièce coloriée pour reprendre sa tâche.'); return; }
    E.tacheActive = p.tache; rendreTaches();
    toast(`Tâche « ${E.taches.find((t) => t.id === p.tache)?.nom} » reprise`);
  });
  svg.addEventListener('pointerleave', () => { survol(null); $('infobulle').hidden = true; });

  // zoom a la molette (Ctrl) ; sinon defilement normal
  sc.addEventListener('wheel', (ev) => {
    if (!E.doc) return;
    if (!(ev.ctrlKey || ev.metaKey)) return;
    ev.preventDefault();
    zoomer(ev.deltaY < 0 ? 1.15 : 1 / 1.15, { x: ev.clientX, y: ev.clientY });
  }, { passive: false });
}

// Gomme : efface tout ce qu'on touche en glissant (un seul "annuler" pour le geste)
function gommerA(x, y) {
  const p = pieceSous(x, y);
  if (!p) return;
  if (!trace.efface) { memoriser(); trace.efface = true; }
  E.pieces = E.pieces.filter((q) => q !== p);
  dessinerPieces();
}

// Surligneur intelligent : les zones fermees que le trait recouvre en bonne partie
// sont remplies proprement et le trait s'efface. Si rien n'est fermé, le trait reste. Alt = trait brut.
function surlignageIntelligent(pts, ep, brut) {
  const base = { genre: 'surligneur', polys: [], traits: [pts], ep };
  const info = E.pages.get(E.page);
  if (brut || !info) return base;
  const R = regionsDe(info);
  const { parZone, total } = couvertureTrait(R, pts, ep);
  if (!total) return base;
  const polys = [];
  let sautees = 0;
  for (const [l, n] of parZone) {
    if (!R.infos[l].ok) continue;
    // la moitie de la zone est sous le trait : c'est elle qu'on voulait colorier
    if (n / R.infos[l].aire < 0.5) continue;
    if (zoneColoriee(R, l)) { sautees++; continue; } // verrou : deja coloriee
    polys.push(...decouperSurColorie(contourZone(R, l))); // coupee si elle chevauche du deja colorie
  }
  if (!polys.length) {
    if (sautees) { toastVerrou(); return null; } // tout etait deja colorie : rien a ajouter
    // trait libre : refuse s'il passe surtout sur des pieces deja coloriees
    let surColorie = 0;
    for (let i = 0; i < pts.length; i += 2) if (dejaColorie(pts[i], pts[i + 1])) surColorie++;
    if (surColorie * 2 > pts.length / 2) { toastVerrou(); return null; }
    return base;
  }
  // des zones ont ete remplies : le trait a servi de "pinceau", il disparait
  return { genre: 'surligneur', polys, traits: [] };
}

// Rond sous la souris : montre la taille du surligneur
function apercuPinceau(x, y) {
  const g = $('gSurvol');
  g.innerHTML = '';
  const el = document.createElementNS(SVGNS, 'circle');
  el.setAttribute('cx', x); el.setAttribute('cy', y);
  el.setAttribute('r', E.epaisseur / (E.base * E.zoom) / 2);
  el.setAttribute('class', 'survol');
  el.setAttribute('fill', couleurDe(E.tacheActive)); el.setAttribute('fill-opacity', '0.25');
  el.setAttribute('stroke', couleurDe(E.tacheActive)); el.setAttribute('stroke-width', '1');
  el.setAttribute('vector-effect', 'non-scaling-stroke');
  g.appendChild(el);
}
function changerEpaisseur(v) {
  E.epaisseur = Math.max(3, Math.min(60, Math.round(v)));
  $('curseurEp').value = E.epaisseur;
  $('txtEp').textContent = `${E.epaisseur} px`;
}
// Simplifie un trace a main levee (moins de points, meme allure)
function lisser(p, eps) {
  if (p.length <= 8) return p;
  const garde = new Uint8Array(p.length / 2);
  garde[0] = garde[garde.length - 1] = 1;
  const pile = [[0, garde.length - 1]];
  while (pile.length) {
    const [a, b] = pile.pop();
    const ax = p[2 * a], ay = p[2 * a + 1], bx = p[2 * b], by = p[2 * b + 1];
    const L = Math.hypot(bx - ax, by - ay) || 1;
    let dm = 0, im = -1;
    for (let i = a + 1; i < b; i++) {
      const d = L > 1e-9 ? Math.abs((bx - ax) * (ay - p[2 * i + 1]) - (ax - p[2 * i]) * (by - ay)) / L : Math.hypot(p[2 * i] - ax, p[2 * i + 1] - ay);
      if (d > dm) { dm = d; im = i; }
    }
    if (dm > eps) { garde[im] = 1; pile.push([a, im], [im, b]); }
  }
  const out = [];
  garde.forEach((g, i) => { if (g) out.push(p[2 * i], p[2 * i + 1]); });
  return out;
}

// Maj pendant le polygone : le point suivant est cale sur un angle multiple de 15 degres depuis le point precedent
function accrocheAngle(pts, x, y) {
  const n = pts.length;
  if (n < 2) return [x, y];
  const x0 = pts[n - 2], y0 = pts[n - 1], L = Math.hypot(x - x0, y - y0);
  const a = Math.round(Math.atan2(y - y0, x - x0) / (Math.PI / 12)) * (Math.PI / 12);
  return [x0 + L * Math.cos(a), y0 + L * Math.sin(a)];
}
// Petit menu du clic droit pendant un polygone
function fermerMenuContour() { document.getElementById('menuContour')?.remove(); }
let menuOuvert = false;
function menuContour(cx, cy) {
  fermerMenuContour(); menuOuvert = true;
  const m = document.createElement('div'); m.id = 'menuContour'; m.className = 'menu-ctx';
  const ligne = (txt, touche, off, fn) => {
    const b = document.createElement('button'); b.type = 'button'; b.disabled = off;
    b.innerHTML = `<span>${txt}</span><kbd>${touche}</kbd>`;
    b.addEventListener('click', () => { fermerMenuContour(); menuOuvert = false; fn(); });
    m.appendChild(b);
  };
  const n = trace.pts.length / 2;
  ligne('Valider le contour', 'Entrée', n < 3, () => { forcer = false; finirPoly(); });
  ligne('Valider par-dessus', 'Alt+Entrée', n < 3, () => { forcer = true; finirPoly(); });
  ligne('Retirer le dernier point', '⌫', false, retirerDernierPoint);
  ligne('Annuler le polygone', 'Échap', false, () => { trace = null; majTrace(); });
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(cx, innerWidth - r.width - 8) + 'px'; m.style.top = Math.min(cy, innerHeight - r.height - 8) + 'px';
  setTimeout(() => {
    const ferme = (e) => { if (e.type === 'keydown' && e.key !== 'Escape') return; if (e.target?.closest?.('#menuContour')) return; fermerMenuContour(); setTimeout(() => { menuOuvert = false; }, 0); document.removeEventListener('pointerdown', ferme, true); document.removeEventListener('keydown', ferme, true); };
    document.addEventListener('pointerdown', ferme, true); document.addEventListener('keydown', ferme, true);
  });
}
function retirerDernierPoint() {
  if (trace?.genre !== 'poly') return;
  trace.pts.splice(-2, 2);
  if (!trace.pts.length) trace = null;
  majTrace();
}
function finirPoly() {
  const p = trace?.pts || [];
  trace = null; majTrace();
  // le double-clic ajoute deux fois le dernier point : on nettoie
  const pts = [];
  for (let i = 0; i < p.length; i += 2) {
    const n = pts.length;
    if (n && Math.hypot(p[i] - pts[n - 2], p[i + 1] - pts[n - 1]) < tolerance() / 2) continue;
    pts.push(p[i], p[i + 1]);
  }
  if (pts.length < 6) return;
  if (!forcer && chevauche(pts)) { toastVerrou(); return; }
  const morceaux = forcer ? [pts] : decouperSurColorie(pts);
  if (!morceaux.length) { toastVerrou(); return; }
  ajouterPiece({ genre: 'poly', polys: morceaux, traits: [] });
}

// Clic simple : outil Piece, ou Gomme, ou reaffectation d'une piece existante
function clicSimple(ev) {
  if (E.outil === 'note') return;
  const [x, y] = versPdf(ev);
  const existante = pieceSous(x, y);
  if (E.outil === 'gomme') return; // gere par glisser (gommerA)
  if (E.outil !== 'forme' && E.outil !== 'lasso') return;
  const cible = cibleClic(x, y);
  // piece deja coloriee : verrouillee. Alt+clic la passe dans la tache active.
  if (existante && existante.verif && !ev.altKey) {
    memoriser(); delete existante.verif; apresChangement(); toast('Pièce validée.'); return;
  }
  if (existante) {
    if (!ev.altKey) {
      if (existante.tache !== E.tacheActive) toast(`Déjà dans « ${E.taches.find((t) => t.id === existante.tache)?.nom} » : Alt+clic pour la changer de tâche.`);
      return;
    }
    if (existante.tache !== E.tacheActive) {
      memoriser(); existante.tache = E.tacheActive; apresChangement();
      toast(`Pièce passée dans « ${E.taches.find((t) => t.id === E.tacheActive)?.nom} »`);
    }
    return;
  }
  if (!cible) { toast('Pas de pièce fermée ici : utilise le surligneur ou le polygone.'); return; }
  // zone deja coloriee par une autre piece (ex. sous un rectangle) : verrouillee aussi
  if (cible.genre === 'forme' && !ev.altKey && zoneColoriee(regionsDe(E.pages.get(E.page)), cible.cle)) { toastVerrou(); return; }
  if (ev.shiftKey) ajouterALaDerniere(cible); else ajouterPiece(cible);
  survol(null);
}
// La zone cliquee est-elle deja (presque) la piece existante ?
function cibleDejaPrise(cible, p) {
  const a = aire(cible.polys[0]);
  return p.polys.some((q) => Math.abs(aire(q) - a) < Math.max(1, a * 0.08));
}

let dernierSurvol = 0;
function survolerA(x, y, ev) {
  const bulle = $('infobulle');
  if (E.outil === 'gomme') {
    const p = pieceSous(x, y);
    survol(p ? p.polys : null, p ? p.traits : [], '#B91C1C');
    bulle.hidden = true;
    return;
  }
  if (E.outil === 'surligneur') { apercuPinceau(x, y); bulle.hidden = true; return; }
  if (E.outil !== 'forme') { survol(null); bulle.hidden = true; return; }
  // limiter le calcul a ~30 fois par seconde
  const t = performance.now();
  if (t - dernierSurvol < 30) return;
  dernierSurvol = t;
  const c = cibleClic(x, y);
  survol(c ? c.polys : null);
  let txt = '';
  if (c?.genre === 'repere') txt = `Repère ${c.nom}`;
  else if (c) {
    const info = E.pages.get(E.page);
    const f = info.formes.find((f) => f.ferme && f.calque && !/HATCH/i.test(f.calque) && dedans(x, y, f.pts) && Math.abs(f.aire - c.aire) < c.aire * 0.25);
    txt = f ? nomCalque(f.calque) : '';
  }
  if (txt) {
    bulle.textContent = txt; bulle.hidden = false;
    bulle.style.left = `${ev.clientX + 14}px`; bulle.style.top = `${ev.clientY + 14}px`;
  } else bulle.hidden = true;
}

// ---------- Nouvel indice : reprise des couleurs d'un autre plan ----------
function plansEnregistres() {
  const res = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k.startsWith('repere:') || k === E.cle) continue;
    try { const d = JSON.parse(localStorage.getItem(k)); if (d?.pieces?.length) res.push({ k, nom: d.nom || '?', maj: d.maj || 0, n: d.pieces.length }); } catch (e) { /* abime */ }
  }
  return res.sort((a, b) => b.maj - a.maj);
}
async function proposerReprise(dejaColorie) {
  let plans = dejaColorie ? [] : plansEnregistres();
  if (!dejaColorie) {
    const cle = E.cle;
    const r = await rpc('repere_liste');
    if (cle !== E.cle || E.pieces.length) return;
    if (r.ok) {
      // plans de l'equipe (sans doublon avec ceux du poste : on garde le plus recent)
      const vus = new Map(plans.map((p) => [p.k, p]));
      for (const q of r.plans) {
        const k = 'repere:' + q.cle;
        if (k === E.cle || !q.n) continue;
        if (!vus.has(k) || vus.get(k).maj < q.maj) vus.set(k, { k, nom: q.nom || '?', maj: q.maj, n: q.n, equipe: true });
      }
      plans = [...vus.values()].sort((a, b) => b.maj - a.maj);
    }
  }
  $('reprise').hidden = !plans.length;
  if (!plans.length) return;
  // le plan au nom le plus proche (meme debut de nom : meme plan, autre indice) en premier
  const commun = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
  const nom = E.nomFichier.toLowerCase();
  const meilleur = plans.reduce((m, p) => (commun(p.nom.toLowerCase(), nom) > commun(m.nom.toLowerCase(), nom) ? p : m), plans[0]);
  const date = (t) => new Date(t).toLocaleDateString('fr-CH');
  $('selReprise').innerHTML = plans.map((p) => `<option value="${p.k}"${p === meilleur ? ' selected' : ''}></option>`).join('');
  [...$('selReprise').options].forEach((o, i) => { o.textContent = `${plans[i].nom} · ${plans[i].n} pièce(s) · ${date(plans[i].maj)}`; });
}
// Un point a l'interieur d'un polygone (centre, ou recherche sur une grille)
function pointDans(poly) {
  let cx = 0, cy = 0; const n = poly.length / 2;
  for (let i = 0; i < poly.length; i += 2) { cx += poly[i]; cy += poly[i + 1]; }
  cx /= n; cy /= n;
  if (dedans(cx, cy, poly)) return [cx, cy];
  const [a, b, c, d] = boiteLasso(poly);
  for (let k = 2; k <= 16; k *= 2) {
    for (let i = 1; i < k; i++) for (let j = 1; j < k; j++) {
      const x = a + ((c - a) * i) / k, y = b + ((d - b) * j) / k;
      if (dedans(x, y, poly)) return [x, y];
    }
  }
  return null;
}
async function reprendre(cleSource) {
  let src = JSON.parse(localStorage.getItem(cleSource) || 'null');
  const r = await rpc('repere_lire', { p_cle: cleSource.replace(/^repere:/, '') });
  if (r.ok && r.plan && (!src || r.plan.maj > (src.base || 0))) src = r.plan.data; // version de l'equipe plus recente
  if (!src) { toast('Ce plan est introuvable.'); return; }
  $('reprise').hidden = true;
  toast('Reprise des couleurs…');
  memoriser();
  E.taches = src.taches.map((t) => ({ ...t }));
  E.ignores = (src.ignores || []).filter((z) => z.page <= E.nbPages);
  E.legendes = { ...(src.legendes || {}) };
  E.notes = (src.notes || []).filter((n) => n.page <= E.nbPages).map((n) => ({ ...n, id: uid(), a: n.a ? [...n.a] : null }));
  E.vues = []; // le nouvel indice est a re-verifier
  E.pieces = [];
  let exactes = 0, aVoir = 0, perdues = 0;
  for (const p of src.pieces) {
    if (p.page > E.nbPages) { perdues++; continue; }
    const info = await infosPage(p.page);
    const R = regionsDe(info);
    const q = { ...p, id: uid(), polys: [], traits: p.traits.map((t) => [...t]) };
    delete q.verif;
    let ok = true;
    if (p.genre === 'repere') {
      // meme texte dans le nouvel indice
      const t = info.textes.find((t) => t.s === p.nom);
      if (t) { const [a, b, c, d] = t.bb; q.polys = [[a, b, c, b, c, d, a, d]]; } else { q.polys = p.polys.map((x) => [...x]); ok = false; }
    } else if (p.genre === 'rect' || p.genre === 'poly') {
      q.polys = p.polys.map((x) => [...x]); // forme libre : recopiee telle quelle
    } else {
      for (const poly of p.polys) {
        const pt = pointDans(poly);
        const l = pt ? zoneSous(R, pt[0], pt[1]) : 0;
        if (l) {
          const a0 = aire(poly), a1 = aireZone(R, l);
          q.polys.push(arr(contourZone(R, l)));
          if (Math.abs(a1 - a0) > Math.max(2, a0 * 0.08)) ok = false; // la piece a change de taille
        } else { q.polys.push([...poly]); ok = false; } // plus de zone fermee a cet endroit
      }
    }
    if (!ok) { q.verif = true; aVoir++; } else exactes++;
    E.pieces.push(q);
  }
  E.tacheActive = E.taches[0]?.id || null;
  apresChangement();
  toast(`${exactes} pièce(s) reprises à l'identique${aVoir ? `, ${aVoir} à vérifier (en jaune)` : ''}${perdues ? `, ${perdues} sur des pages disparues` : ''}. Les nouvelles pièces apparaissent dans « Ce qui reste ».`);
}
function majVerif() {
  const n = E.pieces.filter((p) => p.verif).length;
  $('aVerifier').hidden = !n;
  $('nbVerif').textContent = n;
}

// ---------- Export PDF ----------
async function exporter() {
  if (!E.bytes) return;
  toast('Préparation du PDF…');
  const { PDFDocument, rgb, StandardFonts, degrees } = window.PDFLib || await chargerPdfLib();
  const pdf = await PDFDocument.load(E.bytes.slice(), { ignoreEncryption: true });
  const police = await pdf.embedFont(StandardFonts.Helvetica);
  const policeGras = await pdf.embedFont(StandardFonts.HelveticaBold);
  const pages = pdf.getPages();
  const hexa = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
  for (let i = 0; i < pages.length; i++) {
    const pg = pages[i];
    const liste = E.pieces.filter((p) => p.page === i + 1);
    if (!liste.length && !E.notes.some((q) => q.page === i + 1)) continue;
    const { x: mx, y: my, height: mh } = pg.getMediaBox();
    // drawSvgPath : origine en haut a gauche, y vers le bas -> on retourne y
    const d = (pts, ferme) => {
      let s = '';
      for (let k = 0; k < pts.length; k += 2) s += (k ? 'L' : 'M') + (pts[k] - mx).toFixed(2) + ' ' + (my + mh - pts[k + 1]).toFixed(2);
      return s + (ferme ? 'Z' : '');
    };
    for (const p of liste) {
      const c = hexa(couleurDe(p.tache));
      for (const poly of p.polys) {
        pg.drawSvgPath(d(poly, true), { x: mx, y: my + mh, color: c, opacity: 0.4 });
        // bord sans les coupures des trous (meme retournement de y que d())
        const plie = Array.from(poly, (v, k) => (k % 2 ? my + mh - v : v - mx));
        pg.drawSvgPath(bordSansCoupures(plie), { x: mx, y: my + mh, borderColor: c, borderWidth: 0.5, borderOpacity: 0.8 });
      }
      for (const tr of p.traits) {
        pg.drawSvgPath(d(tr, false), {
          x: mx, y: my + mh, borderColor: c, borderWidth: p.ep || 1.6, borderOpacity: p.ep ? 0.4 : 0.7,
          borderLineCap: 1, // bouts arrondis
        });
      }
    }
    // legende : meme place qu'a l'ecran, dans le repere de la page affichee (rotation comprise)
    const info = await infosPage(i + 1);
    regionsDe(info);
    const taches = tachesDeLaPage(i + 1);
    const nums = numerotees(i + 1);
    const larg = (txt) => police.widthOfTextAtSize(txt, LEG.fs);
    const vp = info.page.getViewport({ scale: 1 });
    const noir = rgb(0.08, 0.08, 0.08);
    // Du repere de la page affichee (y vers le bas, rotation comprise) vers le PDF
    const Pp = (x, y) => vp.convertToPdfPoint(x, y);
    const chemin = (pts, ferme) => pts.map(([x, y], k) => { const [X, Y] = Pp(x, y); return `${k ? 'L' : 'M'}${X.toFixed(2)} ${(-Y).toFixed(2)}`; }).join('') + (ferme ? 'Z' : '');
    const disque = (cx, cy, r) => chemin(Array.from({ length: 24 }, (_v, k) => [cx + r * Math.cos((k * Math.PI) / 12), cy + r * Math.sin((k * Math.PI) / 12)]), true);
    const [ax, ay] = Pp(0, 0), [bx, by] = Pp(1, 0);
    const angle = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI; // sens du texte (page tournee)
    const texteA = (txt, x, y, taille, gras, couleur) => { const [X, Y] = Pp(x, y); pg.drawText(txt, { x: X, y: Y, size: taille, font: gras ? policeGras : police, color: couleur, rotate: degrees(angle) }); };
    if (taches.length || nums.length) {
      const [w, h] = tailleLegende(taches, larg, nums);
      const [fx, fy] = positionLegende(i + 1, info, w, h);
      const ox = fx * vp.width, oy = fy * vp.height;
      pg.drawSvgPath(chemin([[ox, oy], [ox + w, oy], [ox + w, oy + h], [ox, oy + h]], true), { x: 0, y: 0, color: rgb(1, 1, 1), opacity: 0.94, borderColor: rgb(0.25, 0.25, 0.25), borderWidth: 0.6 });
      taches.forEach((t, k) => {
        const y = oy + LEG.pad + k * LEG.lh;
        pg.drawSvgPath(chemin([[ox + LEG.pad, y], [ox + LEG.pad + LEG.carre, y], [ox + LEG.pad + LEG.carre, y + LEG.carre], [ox + LEG.pad, y + LEG.carre]], true), { x: 0, y: 0, color: hexa(t.couleur), opacity: 0.85 });
        texteA(texteLegende(t), ox + LEG.pad + LEG.carre + LEG.ecart, y + LEG.carre - 1.5, LEG.fs, false, noir);
      });
      nums.forEach((q, k) => {
        const y = oy + LEG.pad + (taches.length + k) * LEG.lh, cx = ox + LEG.pad + LEG.carre / 2, cy = y + LEG.carre / 2;
        pg.drawSvgPath(disque(cx, cy, LEG.carre / 2), { x: 0, y: 0, color: noir });
        const tw = policeGras.widthOfTextAtSize(String(q.num), 7.5);
        texteA(String(q.num), cx - tw / 2, cy + 2.6, 7.5, true, rgb(1, 1, 1));
        texteA(q.texte, ox + LEG.pad + LEG.carre + LEG.ecart, y + LEG.carre - 1.5, LEG.fs, false, noir);
      });
    }
    // notes : fleches d'abord, etiquettes par-dessus
    const lesNotes = E.notes.filter((q) => q.page === i + 1);
    const ordre = lesNotes.filter((q) => q.n);
    const mise = lesNotes.map((q) => {
      const lignes = texteSur(q.t).split('\n');
      const w = q.n ? NOTE.d : 2 * NOTE.padx + Math.max(...lignes.map((l) => police.widthOfTextAtSize(l, NOTE.fs))), h = q.n ? NOTE.d : 2 * NOTE.pady + lignes.length * NOTE.lh;
      return { q, lignes, w, h, x: q.x * vp.width, y: q.y * vp.height };
    });
    for (const m of mise) {
      if (!m.q.a) continue;
      const tx = m.q.a[0] * vp.width, ty = m.q.a[1] * vp.height;
      pg.drawSvgPath(chemin([[m.x + m.w / 2, m.y + m.h / 2], [tx, ty]], false), { x: 0, y: 0, borderColor: noir, borderWidth: 0.9 });
      pg.drawSvgPath(disque(tx, ty, 2.5), { x: 0, y: 0, color: noir });
    }
    for (const m of mise) {
      if (m.q.n) {
        const cx = m.x + NOTE.d / 2, cy = m.y + NOTE.d / 2, s = String(ordre.indexOf(m.q) + 1);
        pg.drawSvgPath(disque(cx, cy, NOTE.d / 2), { x: 0, y: 0, color: noir });
        texteA(s, cx - policeGras.widthOfTextAtSize(s, 10) / 2, cy + 3.5, 10, true, rgb(1, 1, 1));
      } else {
        pg.drawSvgPath(chemin([[m.x, m.y], [m.x + m.w, m.y], [m.x + m.w, m.y + m.h], [m.x, m.y + m.h]], true), { x: 0, y: 0, color: rgb(1, 0.957, 0.722), borderColor: rgb(0.25, 0.25, 0.25), borderWidth: 0.6 });
        m.lignes.forEach((l, k) => texteA(l, m.x + NOTE.padx, m.y + NOTE.pady + k * NOTE.lh + 9.6, NOTE.fs, false, noir));
      }
    }
  }
  const out = await pdf.save();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([out], { type: 'application/pdf' }));
  a.download = E.nomFichier.replace(/\.pdf$/i, '') + ' - Repere.pdf';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('PDF téléchargé.');
}
function chargerPdfLib() {
  return new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = new URL('../lib/pdf-lib.min.js', import.meta.url).href;
    s.onload = () => ok(window.PDFLib); s.onerror = ko;
    document.head.appendChild(s);
  });
}

// ---------- Divers ----------
let minuterieToast = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(minuterieToast);
  minuterieToast = setTimeout(() => { t.hidden = true; }, 2600);
}
function choisirOutil(o) {
  E.outil = o; trace = null; majTrace(); survol(null);
  document.querySelectorAll('.outil[data-outil]').forEach((b) => b.classList.toggle('actif', b.dataset.outil === o));
  $('feuille').classList.toggle('gomme', o === 'gomme');
  $('groupeEp').hidden = o !== 'surligneur';
  $('groupeNote').hidden = o !== 'note'; $('feuille').classList.toggle('mode-note', o === 'note');
  if (o !== 'contour') E.contourSel = null;
  $('feuille').classList.toggle('mode-contour', o === 'contour'); dessinerPoignees();
  if (o !== 'note') { E.noteSel = null; fermerEditeur(); dessinerNotes(); }
  $('btnFormes').classList.toggle('contient', o === 'poly' || o === 'rect' || o === 'contour');
  $('menuFormes').hidden = true;
}
function majBoutons() {
  $('btnAnnuler').disabled = !E.histo.length;
  $('btnRetablir').disabled = !E.futur.length;
  $('btnPagePrec').disabled = E.page <= 1;
  $('btnPageSuiv').disabled = E.page >= E.nbPages;
  $('btnMasquer').classList.toggle('on', E.masque);
}
function changerPage(n) {
  if (!E.doc || n < 1 || n > E.nbPages || n === E.page) return;
  trace = null; majTrace(); survol(null);
  afficherPage(n);
}

function brancherClavier() {
  document.addEventListener('keydown', (ev) => {
    if (document.querySelector('dialog[open]')) return; // fenetre ouverte : pas de raccourcis
    if (ev.target.closest('input, textarea')) { if (ev.key === 'Escape') ev.target.blur(); return; }
    const k = ev.key.toLowerCase();
    // polygone en cours : Entree valide (Alt = par-dessus), Retour arriere / Ctrl+Z retirent le dernier point
    if (trace?.genre === 'poly') {
      if (k === 'enter') { ev.preventDefault(); forcer = ev.altKey; finirPoly(); return; }
      if (k === 'backspace' || ((ev.ctrlKey || ev.metaKey) && k === 'z' && !ev.shiftKey)) { ev.preventDefault(); retirerDernierPoint(); return; }
    }
    if (ev.code === 'Space') { if (!espace) { espace = true; $('scroll').classList.add('main'); } ev.preventDefault(); return; }
    if ((ev.ctrlKey || ev.metaKey) && k === 'z' && !ev.shiftKey) { ev.preventDefault(); annuler(); return; }
    if ((ev.ctrlKey || ev.metaKey) && (k === 'y' || (k === 'z' && ev.shiftKey))) { ev.preventDefault(); retablir(); return; }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const outils = { f: 'forme', s: 'surligneur', l: 'lasso', p: 'poly', r: 'rect', g: 'gomme', n: 'note', c: 'contour' };
    if (outils[k]) choisirOutil(outils[k]);
    else if (k === '[') changerEpaisseur(E.epaisseur / 1.25);
    else if (k === ']') changerEpaisseur(E.epaisseur * 1.25);
    else if (k === 'x') basculerReste();
    else if (k === 'i') isoler(E.isole ? null : E.tacheActive);
    else if (k === 'h') { E.masque = !E.masque; $('feuille').classList.toggle('masque', E.masque); majBoutons(); }
    else if (k === 'v') basculerPageVue();
    else if (k === 'e') exporter();
    else if (k === 'o') $('inputPdf').click();
    else if (k === '+' || k === '=') zoomer(1.25);
    else if (k === '-') zoomer(1 / 1.25);
    else if (k === '0') ajusterZoom();
    else if (k === 'pagedown') changerPage(E.page + 1);
    else if (k === 'pageup') changerPage(E.page - 1);
    else if ((k === 'delete' || k === 'backspace') && E.noteSel) supprimerNote(E.noteSel);
    else if (k === 'escape') { if (E.contourSel) { E.contourSel = null; dessinerPoignees(); } if (E.noteSel) { E.noteSel = null; dessinerNotes(); } trace = null; majTrace(); $('menuFormes').hidden = true; }
    else if (k === '?') $('dlgAide').showModal();
    else if (/^[1-9]$/.test(k) && E.taches[+k - 1]) { E.tacheActive = E.taches[+k - 1].id; rendreTaches(); }
  });
  document.addEventListener('keyup', (ev) => {
    if (ev.code === 'Space') { espace = false; $('scroll').classList.remove('main'); }
  });
}

function brancherInterface() {
  $('inputPdf').addEventListener('change', (e) => { ouvrir(e.target.files[0]); e.target.value = ''; });
  $('btnExport').addEventListener('click', exporter);
  $('formStatut').addEventListener('submit', (e) => {
    e.preventDefault();
    const nom = $('nomStatut').value.trim(); if (!nom) return;
    statuts.push({ id: uid(), nom }); sauverStatuts(); rendreStatuts(); rendreTaches();
    $('nomStatut').value = ''; $('nomStatut').blur();
  });
  $('btnStatuts').addEventListener('click', () => $('dlgStatuts').showModal());
  $('chkStatuts').checked = statutsActifs;
  document.body.classList.toggle('sans-statut', !statutsActifs);
  $('chkStatuts').addEventListener('change', (e) => activerStatuts(e.target.checked));
  $('btnAide').addEventListener('click', () => $('dlgAide').showModal());
  $('btnApropos').addEventListener('click', () => $('dlgApropos').showModal());
  $('btnFormes').addEventListener('click', (e) => { e.stopPropagation(); $('menuFormes').hidden = !$('menuFormes').hidden; });
  document.addEventListener('click', (e) => { if (!e.target.closest('.menu-formes')) $('menuFormes').hidden = true; });
  $('btnReprise').addEventListener('click', () => reprendre($('selReprise').value));
  $('btnRepriseNon').addEventListener('click', () => { $('reprise').hidden = true; });
  $('btnToutValider').addEventListener('click', () => {
    memoriser(); E.pieces.forEach((p) => delete p.verif); apresChangement(); toast('Toutes les pièces sont validées.');
  });
  $('formTache').addEventListener('submit', (e) => { e.preventDefault(); ajouterTache($('nomTache').value.trim()); $('nomTache').value = ''; $('nomTache').blur(); });
  document.querySelectorAll('.outil[data-outil]').forEach((b) => b.addEventListener('click', () => choisirOutil(b.dataset.outil)));
  $('btnAnnuler').addEventListener('click', annuler);
  $('btnRetablir').addEventListener('click', retablir);
  $('btnMasquer').addEventListener('click', () => { E.masque = !E.masque; $('feuille').classList.toggle('masque', E.masque); majBoutons(); });
  $('btnZoomPlus').addEventListener('click', () => zoomer(1.25));
  $('btnZoomMoins').addEventListener('click', () => zoomer(1 / 1.25));
  $('txtZoom').addEventListener('click', () => ajusterZoom());
  $('btnPagePrec').addEventListener('click', () => changerPage(E.page - 1));
  $('btnPageSuiv').addEventListener('click', () => changerPage(E.page + 1));
  $('btnPageVue').addEventListener('click', basculerPageVue);
  $('btnReste').addEventListener('click', basculerReste);
  $('curseurEp').addEventListener('input', (e) => changerEpaisseur(+e.target.value));
  // glisser-deposer d'un PDF
  const zone = $('scroll'), vide = $('vide');
  // ecoute sur toute la fenetre : sinon, lache a cote de la zone, le navigateur ouvre le PDF lui-meme
  let compteDrag = 0;
  const estFichier = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => { if (!estFichier(e)) return; e.preventDefault(); compteDrag++; vide.classList.add('survol'); zone.classList.add('depot'); });
  window.addEventListener('dragover', (e) => { if (!estFichier(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  window.addEventListener('dragleave', (e) => {
    if (!estFichier(e)) return;
    if (--compteDrag <= 0) { compteDrag = 0; vide.classList.remove('survol'); zone.classList.remove('depot'); }
  });
  window.addEventListener('drop', (e) => {
    if (!estFichier(e)) return;
    e.preventDefault(); compteDrag = 0; vide.classList.remove('survol'); zone.classList.remove('depot');
    const f = [...e.dataTransfer.files].find((x) => /pdf$/i.test(x.type || x.name)) || e.dataTransfer.files[0];
    if (f) ouvrir(f);
  });
  window.addEventListener('resize', () => { if (E.doc) appliquerZoom(); });
  $('version').textContent = 'v' + VERSION; $('versionApropos').textContent = VERSION;
}

brancherInterface();
brancherSouris();
brancherClavier();
brancherLegende();
brancherNotes();
if (lireSession()) chargerReglages();
window.addEventListener('focus', verifierEquipe);
window.addEventListener('beforeunload', (e) => { if (E.aEnvoyer && lireSession()) { envoyer(); e.preventDefault(); } });
rendreStatuts();
rendreTaches();
rendreAvance();
majBoutons();

// pour les tests automatiques
window.__repere = { E, ouvrir, cibleClic, exporter, envoyer };
