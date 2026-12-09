// Repere - application principale
import * as pdfjs from '../lib/pdf.min.mjs';
import { extraireFormes, formesDansLasso, dedans, aire, nomCalque } from './formes.js';
import { construireRegions, zoneSous, contourZone, aireZone } from './regions.js';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../lib/pdf.worker.min.mjs', import.meta.url).href;

const VERSION = '1.0';
const COULEURS = ['#E8590C', '#2B8A3E', '#1971C2', '#E03131', '#9C36B5', '#F08C00', '#0C8599', '#5C940D', '#C2255C', '#495057'];
const SVGNS = 'http://www.w3.org/2000/svg';
const $ = (id) => document.getElementById(id);

// ---------- Etat ----------
const E = {
  doc: null, bytes: null, cle: null, nomFichier: '',
  page: 1, nbPages: 0, pages: new Map(), // page -> { view, formes, textes, regions }
  zoom: 1, base: 1, outil: 'forme', masque: false,
  taches: [], tacheActive: null, pieces: [], vues: [], // vues = pages verifiees
  histo: [], futur: [],
};

// ---------- Sauvegarde locale (par PDF) ----------
// La cle vient de l'empreinte du PDF : rouvrir le meme fichier retrouve les couleurs.
function sauver() {
  if (!E.cle) return;
  try {
    localStorage.setItem(E.cle, JSON.stringify({
      v: 1, nom: E.nomFichier, maj: Date.now(), taches: E.taches, vues: E.vues,
      pieces: E.pieces.map((p) => ({ ...p, polys: p.polys.map(arr), traits: p.traits.map(arr) })),
    }));
  } catch (e) { toast("Impossible d'enregistrer (mémoire du navigateur pleine ?)"); }
}
const arr = (a) => Array.from(a, (v) => Math.round(v * 100) / 100);
function charger() {
  try {
    const d = JSON.parse(localStorage.getItem(E.cle) || 'null');
    if (d && d.v === 1) {
      E.taches = d.taches || []; E.pieces = d.pieces || []; E.vues = d.vues || [];
      return true;
    }
  } catch (e) { /* fichier abime : on repart de zero */ }
  return false;
}

// ---------- Historique (annuler / retablir) ----------
function instantane() { return JSON.stringify({ t: E.taches, p: E.pieces, v: E.vues }); }
function memoriser() {
  E.histo.push(instantane());
  if (E.histo.length > 100) E.histo.shift();
  E.futur = [];
}
function restaurer(s) { const d = JSON.parse(s); E.taches = d.t; E.pieces = d.p; E.vues = d.v; }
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
  sauver(); dessinerPieces(); rendreTaches(); rendreAvance(); majBoutons();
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

function rendreTaches() {
  const ul = $('listeTaches');
  ul.innerHTML = '';
  const comptes = {};
  for (const p of E.pieces) comptes[p.tache] = (comptes[p.tache] || 0) + 1;
  E.taches.forEach((t, i) => {
    const li = document.createElement('li');
    li.className = 'tache' + (t.id === E.tacheActive ? ' active' : '');
    li.innerHTML = `<span class="pastille" style="background:${t.couleur}" title="Changer la couleur"><input type="color" value="${t.couleur}"></span>
      <span class="libelle" title="Double-clic pour renommer"></span>
      <span class="num">${i < 9 ? i + 1 : ''}</span>
      <span class="compte">${comptes[t.id] || 0}</span>
      <button class="suppr" title="Supprimer la tâche">×</button>`;
    li.querySelector('.libelle').textContent = t.nom;
    li.addEventListener('click', (e) => {
      if (e.target.closest('.suppr, input')) return;
      E.tacheActive = t.id; rendreTaches();
    });
    li.querySelector('.libelle').addEventListener('dblclick', () => renommer(li, t));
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

// ---------- Avancement ----------
function rendreAvance() {
  $('nbPieces').textContent = E.pieces.length;
  const n = E.nbPages || 0, v = E.vues.length;
  $('barrePages').style.width = n ? `${(100 * v) / n}%` : '0';
  $('txtPages').textContent = n ? (v === n ? 'Plan entièrement vérifié ✓' : `${v} / ${n} page${n > 1 ? 's' : ''} vérifiée${v > 1 ? 's' : ''}`) : '—';
  const b = $('btnPageVue');
  b.disabled = !E.doc;
  const vue = E.vues.includes(E.page);
  b.classList.toggle('fait', vue);
  b.textContent = vue ? 'Page vérifiée ✓' : 'Marquer la page comme vérifiée';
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
  E.cle = 'repere:' + (doc.fingerprints?.[0] || fichier.name);
  E.histo = []; E.futur = [];
  E.taches = []; E.pieces = []; E.vues = [];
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
  apresChangement();
  if (retrouve && E.pieces.length) toast(`Couleurs retrouvées : ${E.pieces.length} pièce(s).`);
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
  const [x0, y0, x1, y1] = info.view;
  const W = x1 - x0, H = y1 - y0;
  $('svg').setAttribute('viewBox', `0 0 ${W} ${H}`);
  $('calque').setAttribute('transform', `matrix(1 0 0 -1 ${-x0} ${y1})`);
  if (ajuster) ajusterZoom(false);
  appliquerZoom();
  $('txtPage').textContent = `${n} / ${E.nbPages}`;
  dessinerPieces(); rendreAvance(); majBoutons();
  // calcul des zones en tache de fond pour que le premier clic soit instantane
  setTimeout(() => { if (E.pages.get(n) === info) regionsDe(info); }, 50);
}
function ajusterZoom(appliquer = true) {
  const info = E.pages.get(E.page);
  if (!info) return;
  const W = info.view[2] - info.view[0], H = info.view[3] - info.view[1];
  const sc = $('scroll');
  E.base = Math.min((sc.clientWidth - 48) / W, (sc.clientHeight - 48) / H);
  E.zoom = 1;
  if (appliquer) appliquerZoom();
}
function appliquerZoom(ancre) {
  const info = E.pages.get(E.page);
  if (!info) return;
  const sc = $('scroll'), f = $('feuille');
  const W = info.view[2] - info.view[0], H = info.view[3] - info.view[1];
  // garder le point sous la souris au meme endroit pendant le zoom
  let rel = null;
  if (ancre) {
    const r = f.getBoundingClientRect();
    rel = { fx: (ancre.x - r.left) / r.width, fy: (ancre.y - r.top) / r.height, x: ancre.x, y: ancre.y };
  }
  const k = E.base * E.zoom;
  f.style.width = `${W * k}px`; f.style.height = `${H * k}px`;
  $('txtZoom').textContent = `${Math.round(E.zoom * 100)} %`;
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
function dessinerPieces() {
  const g = $('gPieces');
  g.innerHTML = '';
  for (const p of E.pieces) {
    if (p.page !== E.page) continue;
    const c = couleurDe(p.tache);
    const grp = document.createElementNS(SVGNS, 'g');
    grp.setAttribute('class', 'piece');
    grp.dataset.id = p.id;
    for (const poly of p.polys) {
      const el = document.createElementNS(SVGNS, 'path');
      el.setAttribute('d', chemin(poly));
      el.setAttribute('fill', c); el.setAttribute('fill-opacity', '0.45');
      el.setAttribute('stroke', c); el.setAttribute('stroke-opacity', '0.8');
      el.setAttribute('stroke-width', '0.6'); el.setAttribute('stroke-linejoin', 'round');
      grp.appendChild(el);
    }
    for (const tr of p.traits) {
      const el = document.createElementNS(SVGNS, 'path');
      el.setAttribute('d', chemin(tr, false));
      el.setAttribute('fill', 'none'); el.setAttribute('stroke', c);
      el.setAttribute('stroke-opacity', '0.7'); el.setAttribute('stroke-width', '1.6');
      el.setAttribute('stroke-linecap', 'round'); el.setAttribute('stroke-linejoin', 'round');
      grp.appendChild(el);
    }
    g.appendChild(grp);
  }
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
    el.setAttribute('stroke', c); el.setAttribute('stroke-width', '1.2');
    el.setAttribute('vector-effect', 'non-scaling-stroke');
    el.setAttribute('stroke-dasharray', '4 3');
    g.appendChild(el);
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
      if (presDeTrait(x, y, tr, tolerance()) && 0 < bestA) { best = p; bestA = 0; }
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
  E.pieces.push({
    id: uid(), page: E.page, tache: E.tacheActive, genre: cible.genre, nom: cible.nom || '',
    polys: cible.polys.map(arr), traits: (cible.traits || []).map(arr),
  });
  apresChangement();
}

// ---------- Outils souris ----------
let trace = null;      // lasso / polygone / rectangle en cours
let pan = null, espace = false;

function majTrace() {
  const g = $('gTrace');
  g.innerHTML = '';
  if (!trace) return;
  const el = document.createElementNS(SVGNS, 'path');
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

function finirLasso(poly) {
  const info = E.pages.get(E.page);
  if (aire(poly) < 1) return;
  const fs = formesDansLasso(info.formes, poly);
  // reperes texte dans le lasso
  const txt = info.textes.filter((t) => dedans((t.bb[0] + t.bb[2]) / 2, (t.bb[1] + t.bb[3]) / 2, poly));
  if (!fs.length && !txt.length) { toast('Aucun trait entièrement dans le lasso.'); return; }
  const polys = [], traits = [];
  for (const f of fs) (f.ferme ? polys : traits).push(f.pts);
  for (const t of txt) { const [a, b, c, d] = t.bb; polys.push([a, b, c, b, c, d, a, d]); }
  ajouterPiece({ genre: 'lasso', polys, traits });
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
    const [x, y] = versPdf(ev);
    if (E.outil === 'lasso') { trace = { genre: 'lasso', pts: [x, y] }; svg.setPointerCapture(ev.pointerId); }
    else if (E.outil === 'rect') { trace = { genre: 'rect', debut: [x, y], fin: null, pts: [] }; svg.setPointerCapture(ev.pointerId); }
    else if (E.outil === 'poly') {
      if (!trace) trace = { genre: 'poly', pts: [] };
      // clic sur le premier point : on ferme
      const t = tolerance() * 1.5;
      if (trace.pts.length >= 6 && Math.hypot(x - trace.pts[0], y - trace.pts[1]) < t) { finirPoly(); return; }
      trace.pts.push(x, y);
    }
    majTrace();
  });

  svg.addEventListener('pointermove', (ev) => {
    if (pan) {
      sc.scrollLeft = pan.l - (ev.clientX - pan.x); sc.scrollTop = pan.t - (ev.clientY - pan.y); return;
    }
    if (!E.doc) return;
    const [x, y] = versPdf(ev);
    if (trace) {
      if (trace.genre === 'lasso' && ev.buttons & 1) {
        const n = trace.pts.length;
        if (Math.hypot(x - trace.pts[n - 2], y - trace.pts[n - 1]) > tolerance() / 3) trace.pts.push(x, y);
      } else if (trace.genre === 'rect' && ev.buttons & 1) trace.fin = [x, y];
      else if (trace.genre === 'poly') trace.souris = [x, y];
      majTrace(); return;
    }
    survolerA(x, y, ev);
  });

  svg.addEventListener('pointerup', (ev) => {
    if (pan) { pan = null; sc.classList.remove('glisse'); return; }
    if (!trace || ev.button !== 0) {
      if (ev.button === 0 && !trace) clicSimple(ev);
      return;
    }
    if (trace.genre === 'lasso') { const p = trace.pts; trace = null; majTrace(); if (p.length >= 6) finirLasso(p); else clicSimple(ev); }
    else if (trace.genre === 'rect') {
      const t = trace; trace = null; majTrace();
      if (t.fin && Math.abs(t.fin[0] - t.debut[0]) > tolerance() && Math.abs(t.fin[1] - t.debut[1]) > tolerance()) {
        const [ax, ay] = t.debut, [bx, by] = t.fin;
        ajouterPiece({ genre: 'rect', polys: [[ax, ay, bx, ay, bx, by, ax, by]], traits: [] });
      } else clicSimple(ev);
    }
  });

  svg.addEventListener('dblclick', () => { if (trace?.genre === 'poly') finirPoly(); });
  svg.addEventListener('pointerleave', () => { survol(null); $('infobulle').hidden = true; });

  // zoom a la molette (Ctrl) ; sinon defilement normal
  sc.addEventListener('wheel', (ev) => {
    if (!E.doc || !(ev.ctrlKey || ev.metaKey)) return;
    ev.preventDefault();
    zoomer(ev.deltaY < 0 ? 1.15 : 1 / 1.15, { x: ev.clientX, y: ev.clientY });
  }, { passive: false });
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
  if (pts.length >= 6) ajouterPiece({ genre: 'poly', polys: [pts], traits: [] });
}

// Clic simple : outil Piece, ou Gomme, ou reaffectation d'une piece existante
function clicSimple(ev) {
  const [x, y] = versPdf(ev);
  const existante = pieceSous(x, y);
  if (E.outil === 'gomme') {
    if (existante) { memoriser(); E.pieces = E.pieces.filter((p) => p !== existante); apresChangement(); survol(null); }
    return;
  }
  if (E.outil !== 'forme' && E.outil !== 'lasso') return;
  const cible = cibleClic(x, y);
  // clic sur une piece deja coloriee : on la passe dans la tache active
  if (existante && (!cible || cibleDejaPrise(cible, existante))) {
    if (existante.tache !== E.tacheActive) {
      memoriser(); existante.tache = E.tacheActive; apresChangement();
      toast(`Pièce passée dans « ${E.taches.find((t) => t.id === E.tacheActive)?.nom} »`);
    }
    return;
  }
  if (!cible) { toast('Pas de pièce fermée ici : utilise le polygone ou le lasso.'); return; }
  ajouterPiece(cible);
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

// ---------- Export PDF ----------
async function exporter() {
  if (!E.bytes) return;
  toast('Préparation du PDF…');
  const { PDFDocument, rgb, StandardFonts } = window.PDFLib || await chargerPdfLib();
  const pdf = await PDFDocument.load(E.bytes.slice(), { ignoreEncryption: true });
  const police = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = pdf.getPages();
  const hexa = (h) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
  for (let i = 0; i < pages.length; i++) {
    const pg = pages[i];
    const liste = E.pieces.filter((p) => p.page === i + 1);
    if (!liste.length) continue;
    const { x: mx, y: my, height: mh } = pg.getMediaBox();
    // drawSvgPath : origine en haut a gauche, y vers le bas -> on retourne y
    const d = (pts, ferme) => {
      let s = '';
      for (let k = 0; k < pts.length; k += 2) s += (k ? 'L' : 'M') + (pts[k] - mx).toFixed(2) + ' ' + (my + mh - pts[k + 1]).toFixed(2);
      return s + (ferme ? 'Z' : '');
    };
    for (const p of liste) {
      const c = hexa(couleurDe(p.tache));
      for (const poly of p.polys) pg.drawSvgPath(d(poly, true), { x: mx, y: my + mh, color: c, opacity: 0.4, borderColor: c, borderWidth: 0.5, borderOpacity: 0.8 });
      for (const tr of p.traits) pg.drawSvgPath(d(tr, false), { x: mx, y: my + mh, borderColor: c, borderWidth: 1.6, borderOpacity: 0.7 });
    }
    // legende des taches presentes sur la page, en haut a gauche
    const ids = [...new Set(liste.map((p) => p.tache))];
    const taches = E.taches.filter((t) => ids.includes(t.id));
    const lh = 13, larg = 14 + Math.max(...taches.map((t) => police.widthOfTextAtSize(t.nom, 9))) + 30;
    const top = my + mh - 12;
    pg.drawRectangle({ x: mx + 10, y: top - lh * taches.length - 8, width: larg, height: lh * taches.length + 8, color: rgb(1, 1, 1), opacity: 0.9, borderColor: rgb(0.3, 0.3, 0.3), borderWidth: 0.5 });
    taches.forEach((t, k) => {
      const y = top - 6 - lh * (k + 1) + 3;
      pg.drawRectangle({ x: mx + 16, y, width: 9, height: 9, color: hexa(t.couleur), opacity: 0.7 });
      const n = liste.filter((p) => p.tache === t.id).length;
      pg.drawText(`${t.nom} (${n})`, { x: mx + 30, y: y + 1.5, size: 9, font: police, color: rgb(0.1, 0.1, 0.1) });
    });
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
  document.querySelectorAll('.outil').forEach((b) => b.classList.toggle('actif', b.dataset.outil === o));
  $('feuille').classList.toggle('gomme', o === 'gomme');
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
    if (ev.target.closest('input')) { if (ev.key === 'Escape') ev.target.blur(); return; }
    const k = ev.key.toLowerCase();
    if (ev.code === 'Space') { if (!espace) { espace = true; $('scroll').classList.add('main'); } ev.preventDefault(); return; }
    if ((ev.ctrlKey || ev.metaKey) && k === 'z' && !ev.shiftKey) { ev.preventDefault(); annuler(); return; }
    if ((ev.ctrlKey || ev.metaKey) && (k === 'y' || (k === 'z' && ev.shiftKey))) { ev.preventDefault(); retablir(); return; }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const outils = { f: 'forme', l: 'lasso', p: 'poly', r: 'rect', g: 'gomme' };
    if (outils[k]) choisirOutil(outils[k]);
    else if (k === 'h') { E.masque = !E.masque; $('feuille').classList.toggle('masque', E.masque); majBoutons(); }
    else if (k === 'v') basculerPageVue();
    else if (k === 'e') exporter();
    else if (k === 'o') $('inputPdf').click();
    else if (k === '+' || k === '=') zoomer(1.25);
    else if (k === '-') zoomer(1 / 1.25);
    else if (k === '0') ajusterZoom();
    else if (k === 'pagedown') changerPage(E.page + 1);
    else if (k === 'pageup') changerPage(E.page - 1);
    else if (k === 'escape') { trace = null; majTrace(); }
    else if (k === 'enter' && trace?.genre === 'poly') finirPoly();
    else if (/^[1-9]$/.test(k) && E.taches[+k - 1]) { E.tacheActive = E.taches[+k - 1].id; rendreTaches(); }
  });
  document.addEventListener('keyup', (ev) => {
    if (ev.code === 'Space') { espace = false; $('scroll').classList.remove('main'); }
  });
}

function brancherInterface() {
  $('inputPdf').addEventListener('change', (e) => { ouvrir(e.target.files[0]); e.target.value = ''; });
  $('btnExport').addEventListener('click', exporter);
  $('formTache').addEventListener('submit', (e) => { e.preventDefault(); ajouterTache($('nomTache').value.trim()); $('nomTache').value = ''; $('nomTache').blur(); });
  document.querySelectorAll('.outil').forEach((b) => b.addEventListener('click', () => choisirOutil(b.dataset.outil)));
  $('btnAnnuler').addEventListener('click', annuler);
  $('btnRetablir').addEventListener('click', retablir);
  $('btnMasquer').addEventListener('click', () => { E.masque = !E.masque; $('feuille').classList.toggle('masque', E.masque); majBoutons(); });
  $('btnZoomPlus').addEventListener('click', () => zoomer(1.25));
  $('btnZoomMoins').addEventListener('click', () => zoomer(1 / 1.25));
  $('txtZoom').addEventListener('click', () => ajusterZoom());
  $('btnPagePrec').addEventListener('click', () => changerPage(E.page - 1));
  $('btnPageSuiv').addEventListener('click', () => changerPage(E.page + 1));
  $('btnPageVue').addEventListener('click', basculerPageVue);
  // glisser-deposer d'un PDF
  const zone = $('scroll'), vide = $('vide');
  zone.addEventListener('dragover', (e) => { e.preventDefault(); vide.classList.add('survol'); });
  zone.addEventListener('dragleave', () => vide.classList.remove('survol'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); vide.classList.remove('survol'); ouvrir(e.dataTransfer.files[0]); });
  window.addEventListener('resize', () => { if (E.doc) appliquerZoom(); });
  $('version').textContent = 'v' + VERSION;
}

brancherInterface();
brancherSouris();
brancherClavier();
rendreTaches();
rendreAvance();
majBoutons();

// pour les tests automatiques
window.__repere = { E, ouvrir, cibleClic, exporter };
