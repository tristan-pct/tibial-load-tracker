# 🦵 Tibial Load Tracker

Application web de suivi d'entraînement **course à pied / trail** modélisant la **charge mécanique** réelle et le **risque de blessure de surcharge** (périostite tibiale / MTSS), en s'appuyant sur les modèles scientifiques de référence — et en **rejetant explicitement l'ACWR**.

## Démarrage

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # build de production (dist/)
```

Aucune donnée ne quitte votre navigateur : credentials et données sont stockés en `localStorage`.

## Sources de données

- **Intervals.icu** : Athlete ID + API Key (auth Basic `API_KEY:`), stockés localement.
  - `GET /api/v1/athlete/{id}/activities`
  - `GET /api/v1/activity/{id}/streams.json`
  - `GET /api/v1/athlete/{id}/wellness`
- **Import manuel (secours)** : glisser-déposer de CSV (résumés ou flux seconde par seconde, Intervals.icu / Garmin) et de fichiers `.fit` (parser FIT binaire intégré).

> Si l'API est bloquée par CORS depuis le navigateur, utilisez un proxy local (ex. `npx local-cors-proxy --proxyUrl https://intervals.icu`) et adaptez `intervalsFetch` dans `src/engine.js`.

## Moteur scientifique (`src/engine.js`)

1. **Palmgren-Miner adapté aux tissus (Edwards, 2018)** — accumulation non-linéaire des micro-dommages :
   `D = Σ Nᵢ · σᵢ^b` avec `b = 6.5` (os cortical / tibia).
   - `Nᵢ` = nombre de foulées (cadence/2 × temps), calculé seconde par seconde quand les streams existent.
   - `σᵢ` = contrainte par foulée, pondérée par : vitesse (croissance exponentielle), pente < −3 % (facteur excentrique/impact), dureté de surface (souple 0.85 / route 1.0 / dur 1.25, modifiable par séance).
   - Résultat : **IDM** (Indice de Dommage Mécanique) par séance, par km, cumulé.

2. **Deltas absolus (Nielsen et al. 2014 ; Damsted et al.)** — pas d'ACWR :
   - volume hebdo : alerte si > +15 % vs semaine précédente ;
   - sortie la plus longue : alerte si > +15 % vs record des 30 derniers jours ;
   - IDM hebdo : alerte si > +20 %.

3. **Charge-Capacité & remodelage osseux (Bertelsen et al. 2017 ; Windt & Gabbett 2017)** :
   - alerte si deux séances à forte contrainte mécanique sont espacées de **moins de 48 h** (fenêtre de résorption ostéoclastique) ;
   - simulateur de **transfert vélo / home-trainer** : durée iso-TSS (IF 0.75) pour maintenir la charge aérobie avec `D = 0`.

4. **Dérive biomécanique & Pain-Monitoring Model (Silbernagel)** :
   - dérive 1er tiers → dernier tiers : cadence, temps de contact au sol (GCT), oscillation verticale, ratio Puissance/FC (fatigue neuromusculaire, perte d'amorti actif) ;
   - saisie clinique post-séance et au réveil (palpation crête tibiale médiale + saut unipodal, 0-10) ;
   - règle décisionnelle : **Feu Vert** (≤ 2/10, stable à 24 h) · **Feu Orange** (3/10 : pas d'intensité ni de descente, terrain souple, volume −30 à −50 %) · **Feu Rouge** (> 3/10 ou hausse au réveil : substitution vélo/aquajogging, avis médical si persistance).

## Structure

```
src/
  engine.js    # moteur de calcul pur (testable, sans UI)
  ui.jsx       # composants UI de base
  App.jsx      # interface (dashboard, activités, données, vélo, clinique, science)
```

## Avertissement

Outil d'aide à la décision fondé sur des modèles de la littérature ; ne remplace pas un avis médical. Une douleur tibiale persistante (> 2 semaines) ou un soupçon de fracture de stress impose une consultation.

## Déploiement GitHub Pages

Le workflow `.github/workflows/deploy.yml` déploie automatiquement le site sur GitHub Pages à chaque push sur `main` (activer Pages → Source: GitHub Actions dans les paramètres du repo).

## Références

- Edwards, W.B. (2018). Modeling Overuse Injuries in Sport as a Mechanical Fatigue Phenomenon. *Exerc. Sport Sci. Rev.*
- Nielsen, R.O. et al. (2014). Training errors and running related injuries. *Br J Sports Med.*
- Bertelsen, M.L. et al. (2017). The Footstrike-Based Training History… *Br J Sports Med.* / "Fundamentals of running injury epidemiology" (Charge-Capacité).
- Windt, J. & Gabbett, T.J. (2017). The workload–injury aetiology model… *Br J Sports Med.*
- Silbernagel, K.G. et al. (2007). Continued sports activity, using a pain-monitoring model, during rehabilitation in patients with Achilles tendinopathy. *Am J Sports Med.*
- Damsted, M. et al. — aspects de progression de charge en course à pied.
