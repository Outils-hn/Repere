// Repere - lecture des formes vectorielles d'une page PDF et geometrie.
// Tout se fait dans le navigateur : le PDF n'est jamais envoye.
// Les coordonnees sont celles de la page PDF (points, origine en bas a gauche).

// Codes des sous-chemins de pdf.js (constructPath)
const MOVE = 0, LINE = 1, CURVE = 2, QUAD = 3, CLOSE = 4;

// Calques a ignorer pour le clic dans une forme (hachures, cotes, axes)
const CALQUES_IGNORES = /HATCH|HACH|DIM|AXIS|COTE|TEXT/i;

function mult(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

// Aire signee d'un polygone [x0,y0,x1,y1,...]
export function aire(pts) {
  let s = 0;
  const n = pts.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    s += pts[i] * pts[j + 1] - pts[j] * pts[i + 1];
  }
  return Math.abs(s) / 2;
}

export function boite(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) {
    const x = pts[i], y = pts[i + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return [x0, y0, x1, y1];
}

// Point dans polygone (regle pair-impair)
export function dedans(x, y, pts) {
  let c = false;
  const n = pts.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const yi = pts[i + 1], yj = pts[j + 1];
    if ((yi > y) !== (yj > y)) {
      const xi = pts[i], xj = pts[j];
      if (x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
  }
  return c;
}

// Lit la liste d'operations de pdf.js et renvoie les formes de la page.
// ocNoms : Map id de calque -> nom (peut etre vide)
export function extraireFormes(ol, OPS, ocNoms = new Map(), aireMax = Infinity) {
  const formes = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  let tirets = false; // trait en pointilles (lignes cachees, axes)
  const pile = [];
  const calques = []; // pile du contenu marque (calques AutoCAD)
  const DESSIN = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke,
    OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const REMPLI = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke,
    OPS.closeFillStroke, OPS.closeEOFillStroke]);

  for (let i = 0; i < ol.fnArray.length; i++) {
    const fn = ol.fnArray[i], a = ol.argsArray[i];
    if (fn === OPS.save) pile.push([ctm, tirets]);
    else if (fn === OPS.restore) [ctm, tirets] = pile.pop() || [[1, 0, 0, 1, 0, 0], false];
    else if (fn === OPS.setDash) tirets = !!(a && a[0] && a[0].length && a[0].some((v) => v > 0));
    else if (fn === OPS.transform) ctm = mult(ctm, a);
    else if (fn === OPS.paintFormXObjectBegin) { pile.push([ctm, tirets]); if (a && a[0]) ctm = mult(ctm, a[0]); }
    else if (fn === OPS.paintFormXObjectEnd) [ctm, tirets] = pile.pop() || [[1, 0, 0, 1, 0, 0], false];
    else if (fn === OPS.beginMarkedContentProps) {
      const p = a && a[1];
      calques.push(p && p.type === 'OCG' ? (ocNoms.get(p.id) || '') : (calques[calques.length - 1] || ''));
    } else if (fn === OPS.beginMarkedContent) calques.push(calques[calques.length - 1] || '');
    else if (fn === OPS.endMarkedContent) calques.pop();
    else if (fn === OPS.constructPath) {
      const op = a[0];
      if (!DESSIN.has(op)) continue; // chemins de decoupe (clip) : ignores
      const calque = calques[calques.length - 1] || '';
      const fermeForce = op === OPS.closeStroke || op === OPS.closeFillStroke || op === OPS.closeEOFillStroke;
      decouper(a[1] && a[1][0], ctm, (pts, ferme) => {
        if (pts.length < 4) return;
        // Ferme si closePath, ou si le dernier point retombe sur le premier
        const n = pts.length;
        const d = Math.hypot(pts[0] - pts[n - 2], pts[1] - pts[n - 1]);
        const estFerme = (ferme || fermeForce || REMPLI.has(op) || d < 0.6) && pts.length >= 6;
        const f = { pts: Float64Array.from(pts), ferme: estFerme, calque, bb: boite(pts), tirets };
        f.aire = estFerme ? aire(pts) : 0;
        f.cliquable = estFerme && f.aire > 0.5 && f.aire < aireMax && !CALQUES_IGNORES.test(calque);
        formes.push(f);
      });
    }
  }
  marquerHachures(formes);
  return formes;
}

// Detection des hachures : segments droits paralleles, en diagonale, rapproches
// et assez nombreux. AutoCAD les exporte sur le calque de la matiere (pas sur
// un calque "hachure"), donc on les reconnait a leur geometrie.
function marquerHachures(formes) {
  const groupes = new Map();
  for (const f of formes) {
    if (f.ferme || f.pts.length !== 4) continue;
    const [ax, ay, bx, by] = f.pts;
    const L = Math.hypot(bx - ax, by - ay);
    if (L < 0.5) continue;
    let ang = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
    if (ang < 0) ang += 180;
    if (ang >= 180) ang -= 180;
    // les traits horizontaux / verticaux sont presque toujours des bords de pieces
    if (Math.min(Math.abs(ang), Math.abs(ang - 90), Math.abs(ang - 180)) < 4) continue;
    const r = (ang * Math.PI) / 180, ux = Math.cos(r), uy = Math.sin(r);
    const rho = -ax * uy + ay * ux; // distance a l'origine perpendiculaire au trait
    const t1 = ax * ux + ay * uy, t2 = bx * ux + by * uy;
    const cle = f.calque + '|' + Math.round(ang);
    if (!groupes.has(cle)) groupes.set(cle, []);
    groupes.get(cle).push({ f, rho, t0: Math.min(t1, t2), t1: Math.max(t1, t2) });
  }
  for (const g of groupes.values()) {
    if (g.length < 4) continue;
    g.sort((a, b) => a.rho - b.rho);
    for (let i = 0; i < g.length; i++) {
      const s = g[i];
      // un voisin parallele, proche, qui se recouvre : c'est une hachure
      // on parcourt les voisins dans l'ordre des distances (bornes a 15 pt)
      for (let j = i - 1; j >= 0 && !s.f.hachure && s.rho - g[j].rho <= 15; j--) testerVoisin(s, g[j]);
      for (let j = i + 1; j < g.length && !s.f.hachure && g[j].rho - s.rho <= 15; j++) testerVoisin(s, g[j]);
    }
  }
}

function testerVoisin(s, v) {
  const d = Math.abs(v.rho - s.rho);
  if (d < 0.2) return;
  // recouvrement, ou petit decalage (hachures courtes dans une tole fine)
  if (Math.max(s.t0, v.t0) - Math.min(s.t1, v.t1) < 12) s.f.hachure = true;
}

// Decoupe un chemin pdf.js en sous-chemins de points (courbes aplaties)
function decouper(data, m, rendre) {
  if (!data) return;
  const T = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  let pts = [], ferme = false, cx = 0, cy = 0, sx = 0, sy = 0;
  const pousser = (x, y) => { const p = T(x, y); pts.push(p[0], p[1]); };
  const fin = () => { if (pts.length) rendre(pts, ferme); pts = []; ferme = false; };
  for (let k = 0; k < data.length;) {
    const c = data[k++];
    if (c === MOVE) { fin(); cx = sx = data[k++]; cy = sy = data[k++]; pousser(cx, cy); }
    else if (c === LINE) { cx = data[k++]; cy = data[k++]; pousser(cx, cy); }
    else if (c === CURVE) {
      const x1 = data[k++], y1 = data[k++], x2 = data[k++], y2 = data[k++], x3 = data[k++], y3 = data[k++];
      for (let t = 1; t <= 8; t++) {
        const s = t / 8, u = 1 - s;
        pousser(u * u * u * cx + 3 * u * u * s * x1 + 3 * u * s * s * x2 + s * s * s * x3,
          u * u * u * cy + 3 * u * u * s * y1 + 3 * u * s * s * y2 + s * s * s * y3);
      }
      cx = x3; cy = y3;
    } else if (c === QUAD) {
      const x1 = data[k++], y1 = data[k++], x2 = data[k++], y2 = data[k++];
      for (let t = 1; t <= 6; t++) {
        const s = t / 6, u = 1 - s;
        pousser(u * u * cx + 2 * u * s * x1 + s * s * x2, u * u * cy + 2 * u * s * y1 + s * s * y2);
      }
      cx = x2; cy = y2;
    } else if (c === CLOSE) { ferme = true; cx = sx; cy = sy; }
    else break; // code inconnu : on arrete proprement
  }
  fin();
}

// Plus petite forme fermee qui contient le point (x, y)
export function formeSous(formes, x, y) {
  let best = null;
  for (const f of formes) {
    if (!f.cliquable) continue;
    const b = f.bb;
    if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
    if (best && f.aire >= best.aire) continue;
    if (dedans(x, y, f.pts)) best = f;
  }
  return best;
}

// Toutes les formes (fermees ou non) entierement dans le polygone du lasso
export function formesDansLasso(formes, poly) {
  const bb = boite(poly);
  const res = [];
  for (const f of formes) {
    if (f.hachure || /DIM|AXIS|COTE/i.test(f.calque)) continue; // pas les hachures, cotes, axes
    const b = f.bb;
    if (b[0] < bb[0] || b[2] > bb[2] || b[1] < bb[1] || b[3] > bb[3]) continue;
    let ok = true;
    for (let i = 0; i < f.pts.length; i += 2) {
      if (!dedans(f.pts[i], f.pts[i + 1], poly)) { ok = false; break; }
    }
    if (ok) res.push(f);
  }
  return res;
}

// Nom de calque lisible : "ATH ISOLATION" -> "Isolation"
export function nomCalque(c) {
  if (!c) return '';
  const s = c.replace(/^ATH\s+/i, '').replace(/\s+(EDGE|HIDDEN)$/i, '').trim();
  const dico = { ST: 'Acier', AL: 'Alu', V2A: 'Inox', BET: 'Béton', EPDM: 'EPDM' };
  if (dico[s.toUpperCase()]) return dico[s.toUpperCase()];
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

// ---------- Decoupe : S moins C (polygones simples, y compris concaves) ----------
// Methode « arrangement » : on coupe les aretes de S et de C a leurs croisements, on garde les aretes de S
// hors de C et celles de C dans S (retournees), puis on les rechaine en contours.
// Renvoie la liste des contours [x0,y0,x1,y1,...] (les trous sont ignores), ou null si le calcul echoue
// (l'appelant garde alors la forme d'origine).
const signee = (p) => { let s = 0; for (let i = 0; i < p.length; i += 2) { const j = (i + 2) % p.length; s += p[i] * p[j + 1] - p[j] * p[i + 1]; } return s / 2; };
const sens = (p) => (signee(p) < 0 ? Array.from({ length: p.length / 2 }, (_v, k) => [p[p.length - 2 - 2 * k], p[p.length - 1 - 2 * k]]).flat() : p);
export function soustraire(S0, C0) {
  const S = sens(S0), C = sens(C0);
  const nS = S.length / 2, nC = C.length / 2;
  const sub = (n) => Array.from({ length: n }, () => []); // points de coupe par arete : {t, x, y}
  const cs = sub(nS), cc = sub(nC);
  const EPS = 1e-9;
  for (let i = 0; i < nS; i++) {
    const ax = S[2 * i], ay = S[2 * i + 1], bx = S[(2 * i + 2) % S.length], by = S[(2 * i + 3) % S.length];
    for (let j = 0; j < nC; j++) {
      const cx = C[2 * j], cy = C[2 * j + 1], dx = C[(2 * j + 2) % C.length], dy = C[(2 * j + 3) % C.length];
      const rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < EPS) continue; // paralleles
      const t = ((cx - ax) * sy - (cy - ay) * sx) / den, u = ((cx - ax) * ry - (cy - ay) * rx) / den;
      if (t <= 1e-7 || t >= 1 - 1e-7 || u <= 1e-7 || u >= 1 - 1e-7) continue;
      const x = ax + t * rx, y = ay + t * ry;
      cs[i].push({ t, x, y }); cc[j].push({ t: u, x, y });
    }
  }
  const aretes = [];
  const morceaux = (P, n, coupes) => {
    const res = [];
    for (let i = 0; i < n; i++) {
      const pts = [[P[2 * i], P[2 * i + 1]], ...coupes[i].sort((a, b) => a.t - b.t).map((c) => [c.x, c.y]), [P[(2 * i + 2) % P.length], P[(2 * i + 3) % P.length]]];
      for (let k = 0; k < pts.length - 1; k++) res.push([pts[k], pts[k + 1]]);
    }
    return res;
  };
  const milieu = ([a, b]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  for (const e of morceaux(S, nS, cs)) { const m = milieu(e); if (!dedans(m[0], m[1], C)) aretes.push(e); }
  for (const e of morceaux(C, nC, cc)) { const m = milieu(e); if (dedans(m[0], m[1], S)) aretes.push([e[1], e[0]]); }
  if (!aretes.length) return [];
  const cle = (p) => `${Math.round(p[0] * 1e5)},${Math.round(p[1] * 1e5)}`;
  const depart = new Map();
  aretes.forEach((e, i) => { const k = cle(e[0]); if (!depart.has(k)) depart.set(k, []); depart.get(k).push(i); });
  const pris = new Array(aretes.length).fill(false);
  const contours = [];
  for (let i0 = 0; i0 < aretes.length; i0++) {
    if (pris[i0]) continue;
    const pts = [];
    let i = i0;
    for (let garde = 0; garde < aretes.length + 2; garde++) {
      pris[i] = true; pts.push(aretes[i][0][0], aretes[i][0][1]);
      const suite = (depart.get(cle(aretes[i][1])) || []).find((k) => !pris[k]);
      if (suite === undefined) {
        if (cle(aretes[i][1]) !== cle(aretes[i0][0])) return null; // contour non ferme : on abandonne
        break;
      }
      i = suite;
    }
    if (pts.length >= 6 && signee(pts) > 1e-6) contours.push(pts); // les trous (sens inverse) sont ignores
  }
  return contours;
}
