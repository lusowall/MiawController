# MIAW Remote

Une télécommande pour le lecteur de **miaw.tv** : une petite extension Chrome sur le
Chromebook, un QR code, et le téléphone devient la télécommande. Pas d'application
mobile, pas de compte, pas de serveur à héberger.

```
Chromebook (Chrome)                          Téléphone
┌──────────────────────────────┐             ┌───────────────────────┐
│ miaw.tv + <video>            │             │ page web statique     │
│   ↕ content script           │             │ (GitHub Pages/Netlify)│
│ extension MV3                │             │   ↕ PeerJS / WebRTC   │
│   service worker ↕ offscreen │◀───────────▶│   commandes + état    │
│   (PeerJS, WebRTC)           │   P2P       │                       │
└──────────────────────────────┘             └───────────────────────┘
        QR code affiché sur miaw.tv
```

Le serveur public PeerJS ne sert qu'à la signalisation (échange des offres SDP).
Les commandes et l'état de lecture passent ensuite entre les deux navigateurs
(WebRTC data channel, chiffré par DTLS) : en direct quand c'est possible, ou via
un relais TURN public si les réseaux sont différents (4G, partage de connexion,
NAT strict).

## Télécharger l'extension

[**Télécharger la dernière version (zip)**](https://github.com/lusowall/MiawController/releases/latest)

Décompresser le zip, puis ouvrir `chrome://extensions`, activer **Mode développeur**
et cliquer sur **Charger l'extension non empaquetée** en choisissant le dossier
`miaw-remote-ext`.

## Contenu du dépôt

| Fichier | Rôle |
| --- | --- |
| `index.html` | La page télécommande (mobile, statique). |
| `peerjs.min.js` | PeerJS 1.5.4, copie locale (aucun CDN requis). |
| `miaw-remote-ext/` | L'extension Chrome à charger sur le Chromebook. |
| `test/` | Faux lecteur et petit serveur pour tester sans compte miaw.tv. |

## 1. Installer l'extension sur le Chromebook

1. Ouvrir `chrome://extensions` dans Chrome.
2. Activer **Mode développeur** (en haut à droite).
3. Cliquer **Charger l'extension non empaquetée**.
4. Sélectionner le dossier `miaw-remote-ext/` de ce dépôt.
5. Épingler l'icône **MIAW Remote** dans la barre d'outils (facultatif).

L'extension s'active uniquement sur `miaw.tv` (et dans les iframes des lecteurs
connus). Elle n'injecte rien sur les autres sites.

## 2. Héberger la page télécommande

La page doit être servie en **HTTPS** (ou sur `localhost`) : WebRTC est refusé
dans un contexte non sécurisé.

### GitHub Pages

1. Pousser `index.html` et `peerjs.min.js` dans un dépôt (public, ou privé avec
   GitHub Pages activé).
2. **Settings → Pages → Build and deployment → Deploy from a branch**.
3. Choisir la branche `main` et le dossier `/ (root)`, puis enregistrer.
4. Au bout d'une minute, l'adresse est de la forme
   `https://VOTRE-PSEUDO.github.io/NOM-DU-DEPOT/`.

### Netlify (encore plus simple)

Créer un nouveau site par glisser-déposer et déposer un dossier contenant
`index.html` et `peerjs.min.js`.

> Le dossier `test/` n'a pas besoin d'être publié. Le laisser dans le dépôt est
> sans danger (aucune donnée sensible), mais il peut être exclu du déploiement.

## 3. Appairer le téléphone

1. Sur le Chromebook, ouvrir `https://miaw.tv`, choisir un profil, ouvrir un
   film ou un épisode et **lancer la lecture une première fois**.
2. Cliquer sur le bouton vert flottant **MIAW** en bas à droite de la page
   (ou sur l'icône de l'extension).
3. Scanner le QR code avec l'appareil photo du téléphone.
   Sur ordinateur, **Ouvrir** ouvre le même lien dans un nouvel onglet.

Le téléphone mémorise l'appairage : aux utilisations suivantes, il suffit
d'ouvrir la page (favori ou écran d'accueil) pour se reconnecter automatiquement.

**Garder l'onglet miaw.tv ouvert** : c'est lui qui possède le lecteur. Si
l'onglet est fermé, la télécommande affiche « Chromebook introuvable ».

## Utilisation

- ▶️ / ⏸ lecture et pause
- ⏪ / ⏩ ±10 s et ±60 s
- Curseur de position (l'heure avance en douceur entre deux états)
- Volume et coupure du son
- Vitesse de lecture : 0,75× → 2×
- **Ignorer le récap**, **Ignorer l’intro** et **Épisode suivant** : boutons
  affichés uniquement quand le lecteur les propose (le récap et l’épisode suivant
  n’apparaissent donc que pour les séries). Le récap correspond au résumé des
  épisodes précédents fourni par TheIntroDB ; le bouton disparaît une fois passé.
- **Sources** et **Lecteur suivant** restent disponibles même quand la télécommande
  affiche « Recherche du lecteur… » : on peut changer de lecteur pendant qu’un
  épisode charge, sans attendre que la vidéo soit détectée.
- **Sources** : ouvre une feuille compacte pour changer de version (VF, VOSTFR,
  VO) et de lecteur sans se lever
- **Lecteur suivant** : passe directement au lecteur suivant (utile en plein écran,
  quand la liste des lecteurs de miaw.tv n’est plus visible). Présent dès que
  miaw.tv liste au moins deux lecteurs, sur un film comme sur une série.
- **Widget** : bouton dans le pied de page pour afficher le raccourci MIAW sur
  miaw.tv en mode normal, mini ou masqué. Le raccourci ne s’affiche que sur les
  pages de film/série et disparaît automatiquement en plein écran.
- Plein écran : envoie le raccourci « f » du lecteur, clique le bouton
  « Plein écran » natif en secours, puis passe la fenêtre Chrome en plein écran
  pour masquer la barre du navigateur. Le widget se masque pendant ce temps

L'écran reste allumé sur le téléphone quand le navigateur le permet
(Screen Wake Lock), et la page se reconnecte automatiquement après une coupure.

## Sécurité et vie privée

- Aucun serveur applicatif : la page est statique, PeerJS ne voit que des
  identifiants de connexion éphémères.
- L'appairage utilise un identifiant et un **jeton aléatoires** (URL `#id.jeton`).
  Le fragment n'est jamais envoyé au serveur d'hébergement ; il n'apparaît pas
  dans les journaux HTTP.
- Le pair Chromebook refuse toute connexion dont le jeton est faux, puis ferme
  le canal au bout de 6 secondes.
- **Nouveau code** régénère l'identifiant et le jeton : tous les anciens liens
  deviennent invalides.
- L'extension ne lit que les métadonnées du lecteur (`currentTime`, durée,
  volume, pause, vitesse) et ne transmet rien d'autre.
- **Relais TURN** : sur un réseau restrictif (NAT symétrique, 4G, partage de
  connexion), la connexion directe peut échouer ; un relais TURN public prend
  alors le relais. Le canal reste chiffré de bout en bout (DTLS) : le relais ne
  voit que des paquets chiffrés, jamais le contenu. Il voit en revanche les
  adresses IP et le volume échangé.

## Limites connues

- **Lecture automatique** : Chrome peut refuser `play()` sans geste utilisateur.
  Appuyer une fois sur lecture sur le Chromebook ; ensuite la télécommande
  fonctionne normalement.
- **Lecteurs en iframe** : le lecteur principal de miaw.tv est dans la page
  (même origine) et fonctionne directement. Les lecteurs alternatifs sont des
  iframes de domaines tournants ; l'extension couvre ceux listés dans
  `miaw-remote-ext/manifest.json`. Pour en ajouter un, ajouter son domaine aux
  `matches` / `host_permissions` du manifeste, puis recharger l'extension.
- **Un seul lecteur** : la télécommande pilote la plus grosse vidéo en cours de
  lecture (toutes frames et shadow DOM confondus).
- **Plein écran** : la télécommande envoie le raccourci « f » du lecteur, comme
  la touche physique. Chrome ne donne le vrai plein écran qu’à un geste local :
  miaw.tv retombe alors sur son plein écran CSS (la vidéo remplit l’onglet),
  et l’extension passe en plus la fenêtre Chrome en plein écran pour masquer la
  barre du navigateur. À défaut de raccourci, elle clique le bouton
  « Plein écran » de la page, puis agrandit la vidéo (mode cinéma).
- **Ordinateur allumé** : le Chromebook doit rester ouvert, l'onglet miaw.tv
  actif (un onglet en arrière-plan fonctionne, mais peut être ralenti par Chrome).
- **PeerJS public** : si `0.peerjs.com` est bloqué, la signalisation échoue.
  On peut héberger son propre serveur PeerJS et modifier `PEER_CONFIG` dans
  `index.html` et `new Peer(...)` dans `miaw-remote-ext/offscreen.js`.

## Dépannage

| Symptôme | Piste |
| --- | --- |
| « Chromebook introuvable » | Onglet miaw.tv fermé, extension désactivée, ou QR code régénéré depuis. |
| Rien ne se passe au scan | La page doit être en HTTPS ; vérifier que le téléphone a Internet. |
| « Aucune vidéo détectée » | Lancer la lecture sur miaw.tv, attendre le chargement, recharger la page. |
| Pas de bouton « Épisode suivant » / « Sources » | Vérifier sur le panneau miaw.tv que le point vert et « Téléphone connecté » sont affichés ; sinon rescanner le QR (le téléphone est resté sur une ancienne session). |
| La lecture ne démarre pas | Cliquer une fois sur lecture sur le Chromebook (politique d'autoplay). |
| Le bouton flottant n'apparaît pas | Il n'est visible que sur les pages de film/série (pas l'accueil) et se masque en plein écran. Vérifier le réglage **Widget** de la télécommande, puis recharger l'onglet miaw.tv. |
| Le QR ne se met pas à jour | Cliquer **Nouveau code**, puis rescanner. |

## Développement et tests

Tester l'interface et le WebRTC sans miaw.tv :

```powershell
node test/serve.js
```

1. Ouvrir `http://localhost:8080/test/mock-host.html#miaw-0123456789abcdef0123.0123456789abcdef0123456789abcdef`
   (le faux lecteur devient le « Chromebook »).
2. Ouvrir le lien affiché, ou `http://localhost:8080/index.html#<même paire>`.
3. Les commandes envoyées depuis la télécommande s'affichent dans le journal du
   faux lecteur.

Vérification de syntaxe :

```powershell
node --check miaw-remote-ext/background.js
node --check miaw-remote-ext/content.js
node --check miaw-remote-ext/offscreen.js
node --check miaw-remote-ext/panel.js
node --check miaw-remote-ext/popup.js
```

Après toute modification de l'extension : `chrome://extensions` → bouton
**Recharger** sur la carte MIAW Remote, puis recharger l'onglet miaw.tv.

## Architecture de l'extension

| Fichier | Contexte | Rôle |
| --- | --- | --- |
| `manifest.json` | — | MV3, permissions `offscreen` + `storage`, content scripts. |
| `content.js` | miaw.tv + iframes | Trouve la plus grosse vidéo, publie son état, applique les commandes. |
| `background.js` | service worker | Relaie état/commandes, gère le plein écran, réveille l'offscreen. |
| `offscreen.js` | document offscreen | Unique contexte MV3 autorisé à garder WebRTC ; pair PeerJS + authentification. |
| `pair.js` | partout | Génération/stockage de l'identifiant, du jeton et de l'URL distante. |
| `panel.js` | miaw.tv (top frame) | Panneau flottant : QR code et état. |
| `popup.html/js` | popup | Même QR code depuis la barre d'outils. |
| `qrcode.js` | popup + panneau | Générateur de QR code local. |
