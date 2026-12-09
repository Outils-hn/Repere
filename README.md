# Repère

Synoptique des plans : colorier les pièces d'un plan PDF par tâche (suivi de production), sans réimprimer.

- Appli statique (HTML/JS, sans build) : `index.html`, `css/`, `js/`.
- `js/formes.js` lit les traits vectoriels du PDF (pdf.js), avec les calques AutoCAD, et repère les hachures.
- `js/regions.js` redessine les traits utiles dans une image cachée et numérote les zones fermées (le « clic dans une pièce »).
- `lib/` : pdf.js 6.2 et pdf-lib 1.17 copiés localement (pas de CDN).
- Le PDF n'est jamais envoyé : les couleurs sont stockées dans le navigateur (`localStorage`, clé = empreinte du PDF).

Test local : `python3 -m http.server` puis ouvrir `http://localhost:8000/`.
