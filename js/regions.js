// Repere - "pot de peinture" intelligent.
// On redessine les traits de la page (sans hachures, cotes, axes ni bulles
// d'isolant) dans une image cachee, puis on numerote chaque zone fermee.
// Un clic donne la zone sous la souris, et on en tire un contour (polygone).

const IGNORE_MASQUE = /HATCH|HACH|DIM|AXIS|COTE|TEXT|HIDDEN|CACHE/i;

// Choix de l'echelle : assez fin pour les toles, sans exploser la memoire
function echelle(w, h) {
  const maxPx = 9e6;
  return Math.max(1, Math.min(4, Math.sqrt(maxPx / (w * h))));
}

// formes : sortie de extraireFormes ; view : [x0, y0, x1, y1] de la page
export function construireRegions(formes, view) {
  const [x0, y0, x1, y1] = view;
  const s = echelle(x1 - x0, y1 - y0);
  const W = Math.ceil((x1 - x0) * s), H = Math.ceil((y1 - y0) * s);
  const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H)
    : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.setTransform(s, 0, 0, -s, -x0 * s, y1 * s);
  ctx.lineWidth = 1.4 / s; // trait de ~1.4 px : bouche les micro-jours
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#000';
  for (const f of formes) {
    // pas les hachures, ni les pointilles (lignes cachees, axes) qui couperaient les pieces
    if (f.hachure || f.tirets || IGNORE_MASQUE.test(f.calque)) continue;
    // Isolant : on garde seulement son contour, pas les "bulles"
    if (/ISOL/i.test(f.calque) && !f.ferme) continue;
    const p = f.pts;
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
    if (f.ferme) ctx.closePath();
    ctx.stroke();
  }
  const img = ctx.getImageData(0, 0, W, H).data;

  // Etiquetage des zones (remplissage par pile, 4-voisins)
  const lab = new Int32Array(W * H); // 0 = trait, -1 = pas encore vu
  for (let i = 0, k = 3; i < lab.length; i++, k += 4) lab[i] = img[k] > 60 ? 0 : -1;
  const infos = [null];
  const pile = new Int32Array(W * H);
  let n = 0;
  for (let start = 0; start < lab.length; start++) {
    if (lab[start] !== -1) continue;
    n++;
    let top = 0, aire = 0, bord = false;
    let mx = W, my = H, Mx = 0, My = 0;
    pile[top++] = start;
    lab[start] = n;
    while (top) {
      const i = pile[--top];
      aire++;
      const x = i % W, y = (i / W) | 0;
      if (x < mx) mx = x; if (x > Mx) Mx = x; if (y < my) my = y; if (y > My) My = y;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) bord = true;
      if (x > 0 && lab[i - 1] === -1) { lab[i - 1] = n; pile[top++] = i - 1; }
      if (x < W - 1 && lab[i + 1] === -1) { lab[i + 1] = n; pile[top++] = i + 1; }
      if (y > 0 && lab[i - W] === -1) { lab[i - W] = n; pile[top++] = i - W; }
      if (y < H - 1 && lab[i + W] === -1) { lab[i + W] = n; pile[top++] = i + W; }
    }
    // Zone trop grande ou qui touche le bord : c'est le "fond", pas une piece
    const ok = !bord && aire < W * H * 0.35 && aire > 6;
    infos.push({ aire, bb: [mx, my, Mx, My], ok });
  }
  return { W, H, s, x0, y1, lab, infos, contours: new Map() };
}

// Numero de zone sous un point PDF (cherche autour si on clique sur un trait)
export function zoneSous(R, x, y) {
  const u = Math.round((x - R.x0) * R.s), v = Math.round((R.y1 - y) * R.s);
  for (let r = 0; r <= 4; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const uu = u + dx, vv = v + dy;
      if (uu < 0 || vv < 0 || uu >= R.W || vv >= R.H) continue;
      const l = R.lab[vv * R.W + uu];
      if (l > 0) return R.infos[l].ok ? l : 0;
    }
  }
  return 0;
}

// Aire de la zone en points carres
export function aireZone(R, l) { return R.infos[l].aire / (R.s * R.s); }

// Contour d'une zone, en coordonnees PDF [x0,y0,x1,y1,...], trous compris.
// Les trous (decoupe dans une tole, petite piece posee dans une grande) sont relies
// au contour exterieur par une fine coupure ("trou de serrure") : on garde un seul
// polygone, et le remplissage, le point-dans-polygone et l'aire restent justes.
export function contourZone(R, l) {
  if (R.contours.has(l)) return R.contours.get(l);
  const { W, lab } = R;
  const [mx, my, Mx, My] = R.infos[l].bb;
  const dans = (x, y) => x >= mx && x <= Mx && y >= my && y <= My && lab[y * W + x] === l;
  const vus = new Set(); // pixels dont le bord du haut a deja ete suivi
  const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
  const maxPas = 4 * (Mx - mx + 3) * (My - my + 3);
  // Suivi de bord sur les coins des pixels (marching squares), zone a droite du sens de marche
  const suivre = (sx, sy) => {
    const pts = [];
    let x = sx, y = sy, dir = 0; // 0 droite, 1 bas, 2 gauche, 3 haut
    for (let pas = 0; pas < maxPas; pas++) {
      pts.push(x, y);
      // pixels autour du coin (x, y) : a=haut-gauche b=haut-droite c=bas-gauche d=bas-droite
      const a = dans(x - 1, y - 1), b = dans(x, y - 1), c = dans(x - 1, y), d = dans(x, y);
      const ordre = [(dir + 3) % 4, dir, (dir + 1) % 4, (dir + 2) % 4];
      let trouve = false;
      for (const nd of ordre) {
        let droite, gauche;
        if (nd === 0) { droite = d; gauche = b; }
        else if (nd === 1) { droite = c; gauche = d; }
        else if (nd === 2) { droite = a; gauche = c; }
        else { droite = b; gauche = a; }
        if (droite && !gauche) { dir = nd; trouve = true; break; }
      }
      if (!trouve) break;
      if (dir === 0) vus.add(y * W + x); // on longe le haut du pixel (x, y)
      x += DX[dir]; y += DY[dir];
      if (x === sx && y === sy) break;
    }
    return pts;
  };
  // 1. contour exterieur : premier pixel en haut a gauche
  let sx = -1;
  for (let x = mx; x <= Mx; x++) if (dans(x, my)) { sx = x; break; }
  let anneau = douglas(suivre(sx, my), 0.8);
  // 2. trous : un pixel de la zone dont le voisin du haut n'en est pas, bord pas encore suivi
  const minTrou = 4 * R.s * R.s; // ~4 pt2 : on ignore les tout petits (jours entre traits)
  let nbTrous = 0;
  for (let y = my + 1; y <= My && nbTrous < 60; y++) {
    for (let x = mx; x <= Mx; x++) {
      const i = y * W + x;
      if (lab[i] !== l || lab[i - W] === l || vus.has(i)) continue;
      const trou = suivre(x, y);
      if (trou.length < 8 || Math.abs(aireSignee(trou)) < minTrou) continue;
      anneau = relier(anneau, douglas(trou, 0.8));
      nbTrous++;
    }
  }
  const out = new Float64Array(anneau.length);
  for (let i = 0; i < anneau.length; i += 2) {
    out[i] = R.x0 + anneau[i] / R.s;
    out[i + 1] = R.y1 - anneau[i + 1] / R.s;
  }
  R.contours.set(l, out);
  return out;
}

function aireSignee(p) {
  let s = 0;
  for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; s += p[i] * p[j + 1] - p[j] * p[i + 1]; }
  return s / 2;
}
// Insere le trou dans l'anneau par le chemin le plus court (sommet le plus proche)
function relier(anneau, trou) {
  let best = Infinity, ia = 0, it = 0;
  for (let i = 0; i < anneau.length; i += 2) {
    for (let j = 0; j < trou.length; j += 2) {
      const d = (anneau[i] - trou[j]) ** 2 + (anneau[i + 1] - trou[j + 1]) ** 2;
      if (d < best) { best = d; ia = i; it = j; }
    }
  }
  const tour = [...trou.slice(it), ...trou.slice(0, it), trou[it], trou[it + 1]];
  return [...anneau.slice(0, ia + 2), ...tour, ...anneau.slice(ia)];
}

// Douglas-Peucker (version iterative) sur un polygone ferme
function douglas(p, eps) {
  const n = p.length / 2;
  if (n < 4) return p;
  const garde = new Uint8Array(n);
  garde[0] = garde[n - 1] = 1;
  const pile = [[0, n - 1]];
  while (pile.length) {
    const [a, b] = pile.pop();
    const ax = p[2 * a], ay = p[2 * a + 1], bx = p[2 * b], by = p[2 * b + 1];
    const L = Math.hypot(bx - ax, by - ay) || 1;
    let dmax = 0, imax = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - p[2 * i + 1]) - (ax - p[2 * i]) * (by - ay)) / L;
      if (d > dmax) { dmax = d; imax = i; }
    }
    if (dmax > eps) { garde[imax] = 1; pile.push([a, imax], [imax, b]); }
  }
  const out = [];
  for (let i = 0; i < n; i++) if (garde[i]) out.push(p[2 * i], p[2 * i + 1]);
  return out;
}

// Boite d'une zone en coordonnees PDF [x0, y0, x1, y1]
export function boiteZone(R, l) {
  const [mx, my, Mx, My] = R.infos[l].bb;
  return [R.x0 + mx / R.s, R.y1 - (My + 1) / R.s, R.x0 + (Mx + 1) / R.s, R.y1 - my / R.s];
}

// Un point "bien a l'interieur" de chaque zone (le pixel le plus proche du
// centre de sa boite), calcule une seule fois. Sert a savoir si une zone est coloriee.
export function pointsInterieurs(R) {
  if (R.points) return R.points;
  const n = R.infos.length;
  const best = new Float64Array(n).fill(Infinity);
  const idx = new Int32Array(n).fill(-1);
  const cx = new Float64Array(n), cy = new Float64Array(n);
  for (let l = 1; l < n; l++) {
    const b = R.infos[l].bb;
    cx[l] = (b[0] + b[2]) / 2; cy[l] = (b[1] + b[3]) / 2;
  }
  const { W, lab } = R;
  for (let i = 0; i < lab.length; i++) {
    const l = lab[i];
    if (l <= 0 || !R.infos[l].ok) continue;
    const x = i % W, y = (i / W) | 0;
    const d = (x - cx[l]) ** 2 + (y - cy[l]) ** 2;
    if (d < best[l]) { best[l] = d; idx[l] = i; }
  }
  R.points = Array.from(idx, (i) => (i < 0 ? null : [R.x0 + ((i % W) + 0.5) / R.s, R.y1 - (((i / W) | 0) + 0.5) / R.s]));
  return R.points;
}

// Surligneur "intelligent" : quelles zones le trait recouvre-t-il, et a quel point ?
// On redessine le trait dans la grille des zones, puis on compte les pixels par zone.
// Renvoie { parZone: Map(zone -> pixels couverts), total: pixels du trait hors traits du dessin }
export function couvertureTrait(R, pts, ep) {
  const larg = ep * R.s;
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  const uv = [];
  for (let i = 0; i < pts.length; i += 2) {
    const u = (pts[i] - R.x0) * R.s, v = (R.y1 - pts[i + 1]) * R.s;
    uv.push(u, v);
    u0 = Math.min(u0, u); v0 = Math.min(v0, v); u1 = Math.max(u1, u); v1 = Math.max(v1, v);
  }
  const m = larg / 2 + 2;
  u0 = Math.max(0, Math.floor(u0 - m)); v0 = Math.max(0, Math.floor(v0 - m));
  u1 = Math.min(R.W - 1, Math.ceil(u1 + m)); v1 = Math.min(R.H - 1, Math.ceil(v1 + m));
  const w = u1 - u0 + 1, h = v1 - v0 + 1;
  const parZone = new Map();
  if (w <= 0 || h <= 0) return { parZone, total: 0 };
  const cv = new OffscreenCanvas(w, h);
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.lineWidth = Math.max(1, larg); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(uv[0] - u0, uv[1] - v0);
  for (let i = 2; i < uv.length; i += 2) ctx.lineTo(uv[i] - u0, uv[i + 1] - v0);
  ctx.stroke();
  const d = ctx.getImageData(0, 0, w, h).data;
  let total = 0;
  for (let y = 0; y < h; y++) {
    const ligne = (y + v0) * R.W + u0;
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] < 128) continue;
      const l = R.lab[ligne + x];
      if (l <= 0) continue; // pixel de trait du dessin
      total++;
      parZone.set(l, (parZone.get(l) || 0) + 1);
    }
  }
  return { parZone, total };
}
