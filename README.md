# Documentalist

Plateforme de documentation avec espaces, pages imbriquées, édition par blocs et portails publiés. Application Next.js 16 / React 19 / TipTap, avec comptes locaux et stockage SQLite chiffré.

[Découvrir Documentalist et essayer le widget](https://documentalist.akasha-labs.com/presentation).

## Aperçu

Captures des espaces d’exemple Product docs et API docs. Elles sont générées par `npm run docs:screenshots` après `npm run build` et mises à jour à chaque modification visible de l’interface.

| Portail, onglet Reference | Recherche (Ctrl K, ⌘ K ou /) |
| --- | --- |
| ![Portail Product docs avec la barre latérale, l’article et le sommaire « Sur cette page »](docs/screenshots/portail-reference.png) | ![Fenêtre de recherche avec les résultats groupés par onglet et les termes surlignés](docs/screenshots/recherche.png) |

| Thème sombre | Bloc de code |
| --- | --- |
| ![Page Learn « Rédiger et relire une page » en thème sombre](docs/screenshots/portail-sombre.png) | ![Page API docs avec un bloc de code et son bouton Copier](docs/screenshots/portail-code.png) |

| Accueil | Espace de rédaction |
| --- | --- |
| ![Page d’accueil de Documentalist](docs/screenshots/accueil.png) | ![Éditeur de l’espace de rédaction avec l’arbre des pages et le sommaire](docs/screenshots/espace-redaction.png) |

Sur mobile, la loupe ouvre la recherche et Documents ouvre les onglets, la version, la langue et l’arbre :

<p>
  <img src="docs/screenshots/portail-mobile.png" width="260" alt="Portail sur mobile, page Premiers pas">
  <img src="docs/screenshots/portail-mobile-menu.png" width="260" alt="Menu Documents ouvert sur mobile">
</p>

## Démarrer

Node.js 22 est recommandé.

```sh
npm install
npm run dev
```

Ouvrir [le compte initial](http://localhost:3000/setup). Le code d’installation est généré dans `data/setup-token` (ou fourni par `DOCUMENTALIST_SETUP_TOKEN`). Il autorise la création du premier administrateur. Aucun compte ni mot de passe par défaut n’est créé.

- `/login` : connexion, session de 8 heures ;
- `/app` : rédaction et consultation ;
- `/team` : comptes, rôles, activité et sauvegardes ;
- `/mcp` : serveur MCP en lecture seule pour les publications accessibles ;
- `/presentation` : présentation de Documentalist et démonstration du widget ;
- `/api/public/v1/spaces/{slug}` : API JSON pour intégrer une documentation publique ;
- `/p/{slug}` : portail publié, avec les onglets Learn, Reference et Blog (`/p/{slug}/learn/…`, `/p/{slug}/reference/…`, `/p/{slug}/blog/…`), et le choix de version et de langue. Les anciens liens sans onglet ouvrent toujours la page dans Reference.

Pour les réglages d’hébergement, partir de [.env.example](.env.example). `DOCUMENTALIST_URL` doit correspondre à l’URL réellement ouverte par les utilisateurs. En production, utiliser HTTPS ; pour un serveur de production **local sur HTTP**, définir explicitement `DOCUMENTALIST_COOKIE_SECURE=false`.

Les invitations de comptes et les liens magiques nécessitent un relais SMTP. Définir `DOCUMENTALIST_SMTP_URL` et `DOCUMENTALIST_EMAIL_FROM` dans l’environnement du serveur (par exemple dans `/etc/documentalist/production.env`). Utiliser `smtps://...:465` ou `smtp://...:587` ; encoder les caractères réservés du nom d’utilisateur et du mot de passe dans l’URL. Les invitations de compte expirent après 24 heures, les liens de réinitialisation après 1 heure, les liens magiques après 24 heures et les sessions de lecture après 8 heures. Les mots de passe d’équipe contiennent 12 à 256 caractères. OIDC/SSO n’est pas encore inclus. Recréer le conteneur après une modification de son environnement.

```sh
npm run build
npm start
```

## Déployer sur un serveur Linux

Cette procédure utilise Git, Docker avec le plugin Compose et un proxy inverse HTTPS. Elle convient à un VPS, à un serveur dédié ou à une machine Linux auto-hébergée.

### Préparer le serveur

Faire pointer le DNS de votre domaine vers le serveur. Pour une installation publique avec Caddy et son HTTPS automatique, rendre les ports 80 et 443 accessibles.

Cloner le dépôt avec un compte disposant d'un accès en lecture. Pour un dépôt privé, utiliser par exemple une clé de déploiement GitHub en lecture seule.

```sh
git clone https://github.com/azerothl/documentalist.git
cd documentalist
```

### Configuration et données persistantes

Préparer les données persistantes et le fichier d'environnement. Sur une installation existante, conserver `/etc/documentalist/production.env` et modifier ses valeurs si nécessaire.

```sh
sudo install -d -m 0700 /etc/documentalist
sudo install -d -o 1000 -g 1000 -m 0750 /data/documentalist
sudoedit /etc/documentalist/production.env
sudo chmod 0600 /etc/documentalist/production.env
```

Dans ce fichier, remplacer `docs.example.com` par le domaine choisi. Ajouter les réglages SMTP si l'application doit envoyer des invitations ou des liens magiques.

```dotenv
DOCUMENTALIST_URL=https://docs.example.com
DOCUMENTALIST_COOKIE_SECURE=true
```

### Démarrer Documentalist

Construire et démarrer l'application depuis le dépôt.

```sh
sudo docker compose up -d --build
sudo docker compose ps
```

Configurer le proxy inverse pour qu'il serve le domaine en HTTPS et transmette les requêtes à `127.0.0.1:3035`. Avec Caddy, ajouter ce bloc au Caddyfile puis valider et recharger la configuration.

```caddyfile
docs.example.com {
    reverse_proxy 127.0.0.1:3035
}
```

Lire le code d'installation avec `sudo cat /data/documentalist/setup-token`, puis ouvrir `/setup` sur votre domaine pour créer le premier compte administrateur. Retirer le fichier du code après utilisation. Sauvegarder `/data/documentalist`, en conservant la clé `encryption.key` avec la base SQLite.

### Mettre à jour le serveur

Depuis le dépôt, récupérer la version à déployer, reconstruire le conteneur et vérifier que `/login` répond sur votre domaine.

```sh
git pull --ff-only
sudo docker compose up -d --build
sudo docker compose ps
```

Le workflow [GitHub Actions](.github/workflows/checks.yml) peut aussi déployer `main` après validation lorsque `DOCUMENTALIST_DEPLOY_ENABLED` vaut `true`. Pour l'utiliser sur un autre serveur, adapter les chemins, les comptes, le domaine et la clé de déploiement dans les [scripts de production](scripts/bootstrap-production-server.sh), le [script exécuté à distance](scripts/deploy-production-server.sh) et les [fichiers de configuration](deploy). Configurer ensuite les secrets Actions `DOCUMENTALIST_DEPLOY_HOST`, `DOCUMENTALIST_DEPLOY_USER`, `DOCUMENTALIST_DEPLOY_SSH_PRIVATE_KEY` et `DOCUMENTALIST_DEPLOY_SSH_KNOWN_HOSTS`. Ce dernier doit contenir la clé d'hôte vérifiée du serveur, associée au nom ou à l'adresse utilisée pour s'y connecter.

La compilation utilise webpack et un correctif ciblé pour les volumes Windows qui renvoient une erreur incorrecte pour `readlink`. Le correctif est inactif sur les autres systèmes.

### Déploiement de l’instance Documentalist

L’instance `documentalist.akasha-labs.com` partage une Dedibox avec Agent Arena. Son conteneur utilise `127.0.0.1:3035` et le répertoire `/data/documentalist`. Les scripts de production configurent son accès de déploiement et son hôte Caddy séparément. Consultez la section précédente pour adapter l’installation à un autre serveur.

## Fonctions disponibles

| Fonction                | Comportement                                                                                                                                                                                                                      |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Espaces et arborescence | Pages, catégories, liens, glisser-déposer, détection des cycles et des slugs en double                                                                                                                                            |
| Édition                 | Blocs `/`, tableaux, tâches, images par URL, encadrés, coloration du code et aperçu                                                                                                                                               |
| Sauvegarde              | File de sauvegarde par document, attente avant publication, alerte si la page est quittée avant enregistrement, révisions restaurables                                                                                            |
| Publication             | Instantané des documents et variables, pages masquées exclues côté serveur ; choix public, code partagé ou lien magique nominatif ; espaces privés absents du répertoire public                                                              |
| Portail                 | Onglets Learn, Reference et Blog, interface française ou anglaise selon la langue sélectionnée (repli français), dates localisées, lecture sans TipTap, sommaire, recherche groupée par onglet (Ctrl K, ⌘ K ou /), copie de la page en Markdown, thème clair ou sombre, menu mobile et versions                         |
| Accès                   | Administrateur, rédacteur et lecteur ; invitations d’équipe par courriel ; portails publics, par code ou réservés aux adresses invitées ; vérification côté serveur et cookies HttpOnly                                            |
| IA                      | Question, rédaction et correction sur le contexte de la page avec OpenAI, Anthropic ou une API compatible                                                                                                                         |
| Import/export           | Markdown ; adaptation GFM, Obsidian et MDX sans exécuter de JavaScript                                                                                                                                                            |
| GitHub                  | Import d’un arbre Markdown/MDX par onglet : dossier docs → Reference, dossier Learn, dossier Blog (notes de version datées). Ordre SUMMARY → liens README → frontmatter → préfixe, sync manuelle ou automatique, token facultatif |
| GitLab                  | Import d’un arbre Markdown/MDX dans un nouvel espace, sync manuelle ou automatique, hôte et token configurables                                                                                                                   |
| Notion                  | Import de la page partagée et sous-pages, sync manuelle ou automatique ; blocs non convertis signalés                                                                                                                             |
| OpenAPI                 | JSON ou YAML : paramètres, corps de requête, réponses, schémas locaux et sécurité                                                                                                                                                 |
| Notifications           | Slack, Discord et webhook de publication ; succès et échecs consignés dans l’activité                                                                                                                                             |

Les intégrations sont accessibles aux administrateurs dans Outils → Intégrations. Enregistrer la connexion avant l’import GitLab/Notion. Les imports GitHub, GitLab et Notion lient une source à l’espace : Relancer sync depuis l’en-tête, ou synchronisation automatique à l’ouverture / selon l’intervalle choisi (upsert par chemin source). L’ordre des pages suit `SUMMARY.md` s’il est présent, sinon les liens depuis `README.md` / `index.md`, puis le frontmatter (`sidebar_position`, `nav_order`, …), les préfixes numériques (`01-…`) et un tri naturel. OpenAPI et les fichiers Markdown locaux restent des copies ponctuelles. Limites : 500 fichiers Markdown pour GitHub (zipball, repli blobs), 80 fichiers/pages pour GitLab et Notion, 2 000 blocs Notion, 200 opérations OpenAPI. Les références OpenAPI externes ne sont pas téléchargées. Les images Notion hébergées par Notion peuvent expirer ; elles ne sont pas copiées dans un stockage média.

Dans un espace lié à GitHub, les pages et catégories qui proviennent des dossiers importés sont en lecture seule dans l’espace de rédaction. Modifiez-les dans le dépôt, puis relancez la synchronisation. Les pages créées directement dans Documentalist restent modifiables et sont rangées après les pages importées. Détacher la source arrête la synchronisation et permet d’éditer l’espace comme une copie locale.

Les lecteurs disposent d’une vue en lecture seule, y compris pour les documents non publiés de leurs espaces autorisés. Les rédacteurs modifient et publient dans leurs espaces autorisés, sous réserve du verrouillage des imports GitHub. Les administrateurs disposent d’un accès global et gèrent aussi les secrets, intégrations et comptes. Les droits sont vérifiés par le serveur, sans dépendre des boutons de l’interface. Les commentaires utilisent le nom du compte connecté et ne sont pas publiés.

### Comptes, portée des espaces et lecteurs du portail

Dans `/team`, un administrateur peut inviter par courriel, choisir le rôle et une portée « Tous les espaces » ou « Espaces sélectionnés », puis ajuster ces droits après création. Une sélection contient au moins un espace. Les comptes existants ont conservé leur portée globale lors de la migration ; les nouvelles invitations proposent une portée sélectionnée. Un nouvel espace ou une nouvelle version n’est pas ajouté automatiquement à une portée sélectionnée.

| Action | Administrateur | Rédacteur | Lecteur d’équipe |
| --- | --- | --- | --- |
| Consulter les brouillons | Tous les espaces | Espaces autorisés | Espaces autorisés |
| Modifier, commenter, importer, publier | Oui | Dans les espaces autorisés | Non |
| Créer un espace ou une version | Oui | Seulement avec portée globale | Non |
| Régler espace/IA, gérer intégrations et comptes | Oui | Non | Non |
| Créer ou révoquer une connexion MCP | Oui | Non | Non |
| Modifier une page importée GitHub | Non, modifier la source | Non, modifier la source | Non |

Une invitation d’équipe permet l’accès à `/app` et éventuellement aux brouillons. Pour une lecture uniquement publiée, configurez un portail privé avec code ou lien magique ; cela ne crée pas de compte d’équipe. Les adresses invitées sont propres à l’espace. Un lecteur invité lit toutes les pages publiées non masquées de cet espace, par la navigation, la recherche du portail et un lien direct. Les clés MCP constituent une autre autorisation, limitée aux publications des espaces cochés et aux droits actuels du compte associé. Une documentation publique reste lisible sans compte.

Pour les liens magiques : choisir le mode dans Paramètres, enregistrer, utiliser « Inviter et envoyer le lien » pour au moins une adresse, puis confirmer ce mode dans Publier. Une invitation peut avoir un dernier jour d’accès facultatif, en UTC : l’accès prend fin à 00:00 UTC le lendemain. Cette échéance est propre à l’adresse et à l’espace ; elle s’applique aux liens existants, aux nouvelles demandes et aux sessions déjà ouvertes. La liste des invitations permet de modifier ou retirer la date. Les invitations existantes n’ont pas de date de fin tant qu’une personne n’en ajoute pas. « Retirer l’accès » révoque immédiatement les liens et sessions de cette adresse pour ce portail. Ces restrictions ne révoquent pas un compte d’équipe ou une clé MCP distincts. Désactiver un compte d’équipe bloque son authentification et ses connexions MCP. Conserver au moins un administrateur actif dont le mot de passe est défini.

### Liens dans les documents GitHub

Dans un espace lié à GitHub, les liens relatifs et les liens GitHub vers la branche importée ouvrent la page Documentalist correspondante, y compris entre Reference, Learn et Blog. Les ancres de titres reconnues sont conservées. La destination doit être disponible dans la même langue et, sur le portail, dans la publication consultée. Les liens vers des fichiers non importés pointent vers GitHub. Ce routage s’applique aux imports et publications existants, sans modifier le Markdown source.

## Documentation intégrée et parcours Learn

### Skill pour les agents

[Télécharger documentalist-docs (SKILL.md)](https://raw.githubusercontent.com/azerothl/documentalist/main/.agents/skills/documentalist-docs/SKILL.md). Enregistrez le fichier sous `.agents/skills/documentalist-docs/SKILL.md` dans le dépôt à documenter, puis demandez à l’agent d’appliquer la skill. Elle explique comment préparer les dossiers Reference, Learn et Blog, la navigation et le profil d’import GitHub.

L’espace **Product docs** contient une référence et des guides Learn en anglais et en français. La langue du contenu suit le sélecteur du portail ; les libellés de l’espace de rédaction restent ceux de l’interface actuelle. Les pages de référence existantes gardent leurs identifiants et slugs. L’espace de démonstration **API docs** illustre une API fictive et ne documente pas les routes d’administration de Documentalist.

Les chemins suivants sont relatifs à `/p/product-docs/learn/` ; ajouter `?lang=fr` ou `?lang=en` :

| Parcours | Page |
| --- | --- |
| Choisir son parcours | `start-here` |
| Connexion, invitation et mot de passe | `sign-in` |
| Création, catégories et classement | `create-a-space` |
| Blocs, relecture, SEO, commentaires et révisions | `write-and-review` |
| Publication et contrôle du résultat public | `publish-public` |
| Accès par code partagé | `protect-with-code` |
| Lecteurs invités et liens magiques | `invite-portal-readers` |
| Équipe, rôles et restrictions par espace | `invite-teammates` |
| Import et synchronisation GitHub | `github-import` |
| Fichiers Markdown, GitLab, Notion, OpenAPI et notifications | `other-imports` |
| Langues et versions | `languages-and-versions` |
| Configuration et utilisation de l’IA | `use-ai` |
| Connexion d’un agent, clés et contrôle des restrictions | `connect-an-agent` |
| Intégration dans un site ou une application | `embed-public-docs` |
| Recherche, lecture, apparence et mobile | `read-and-navigate` |
| Révisions, sauvegardes et récupération | `back-up-and-restore` |
| SMTP, exploitation et vérifications de déploiement | `operate-the-platform` |

La référence décrit aussi les limites : traduction par copie et non automatique, synchronisation depuis un espace ouvert et non par tâche serveur permanente, variables/modèles/extraits sans éditeur de gestion complet, et absence d’OAuth interactif pour MCP. En mode Question, l’IA classe actuellement des extraits de l’espace courant ; le choix « Page » ne constitue pas une garantie d’isolation à cette seule page.

Les sources et règles de mise à jour du guide sont décrites dans [la maintenance documentaire](docs/documentation-maintenance.md). La mise à jour automatique rafraîchit uniquement les pages officielles de Product docs et conserve les instantanés publiés des autres pages ; elle n’insère pas leurs brouillons dans le portail. Elle ne crée pas de publication si cet espace n’était pas publié.

## Intégrer une documentation publique

Publiez l’espace avec l’option **Public, sans restriction**, puis reprenez son slug depuis l’URL `/p/{slug}`. Chaque version utilise le slug de son propre portail.

### Widget JavaScript

Ajoutez ce composant Web à la page de votre site. Remplacez le domaine et le slug par ceux de votre portail. Le widget charge le sommaire, recherche dans le contenu publié et affiche les pages sur place, avec un lien vers le portail.

```html
<script src="https://docs.example.com/embed/v1/widget.js" defer></script>
<documentalist-docs space="product-docs" lang="fr" page="learn/start-here">
  <a href="https://docs.example.com/p/product-docs?lang=fr">Lire la documentation</a>
</documentalist-docs>
```

Le script se charge une fois par page. `lang` est facultatif et utilise la langue par défaut de l’espace. `page` est facultatif et accepte le chemin après `/p/{slug}/`, onglet compris. Sans `page`, le widget ouvre la première page disponible. Il hérite de la police et de la couleur du site. Les variables CSS `--documentalist-accent`, `--documentalist-background` et `--documentalist-radius` permettent de l’adapter. Si votre site définit une politique CSP, autorisez le domaine de Documentalist dans `script-src`, `style-src` et `connect-src`. Autorisez aussi dans `img-src` les domaines des images que vous souhaitez afficher.

Les blocs de code affichent la coloration de leur langage quand il est renseigné et pris en charge. Le widget conserve un affichage en texte simple pour les autres blocs.

Les liens vers une page publiée du même espace et de la langue affichée s’ouvrent dans le widget. Une ancre fait défiler le contenu jusqu’au titre visé. Les liens externes et le lien **Ouvrir le portail** mènent à leur destination habituelle.

### API HTTP v1

Utilisez `GET` depuis le navigateur ou un serveur. Dans les chemins ci-dessous, `{base}` désigne `/api/public/v1/spaces/{slug}`.

| Requête | Résultat JSON |
| --- | --- |
| `{base}?lang=fr` | `space` et `pages`, le sommaire ordonné par onglet et arborescence |
| `{base}/learn/start-here?lang=fr` | `space` et `page`, avec le Markdown publié dans `page.markdown` et les blocs TipTap dans `page.content` |
| `{base}?lang=fr&q=publication` | `space` et `results`, jusqu’à 50 résultats avec extraits |

Les entrées du sommaire contiennent notamment `kind`, `parentId`, `section`, `path` et `url` (lien vers le portail). Utilisez `path` pour lire une page ou une catégorie. Une entrée de type `link` fournit sa destination dans `href`. La recherche accepte 1 à 200 caractères et privilégie les titres correspondants.

```js
const response = await fetch(
  "https://docs.example.com/api/public/v1/spaces/product-docs/learn/start-here?lang=fr",
);
if (!response.ok) throw new Error(`Documentalist HTTP ${response.status}`);
const { page } = await response.json();
console.log(page.markdown);
```

Sur une URL de page, `highlight=code` ajoute `page.codeHighlights` sans modifier `content` ni `markdown`. Les clés suivent les indices des blocs TipTap en partant de zéro (par exemple `2.0`). Chaque valeur est une liste de paires `[texte, classes]`. La coloration est limitée à 8 000 caractères par bloc et 32 000 par page.

L’API est anonyme, en lecture seule et accessible depuis d’autres origines via CORS. Elle renvoie `404` pour les espaces protégés ou non publiés, les langues inconnues et les pages absentes ou masquées. Les brouillons et les descendants de pages masquées sont exclus. Un changement de visibilité est vérifié à chaque requête.

## Onglets Learn, Reference et Blog

Dans `/app`, le sélecteur d’espace regroupe les noms de type `organisation/projet` sous le nom de l’organisation. Les espaces tels que Product docs et API docs restent accessibles en haut de la liste.

Le portail reprend la structure de react.dev : une barre du haut avec la recherche et les onglets, la navigation de l’onglet à gauche, la page au centre et « Sur cette page » à droite.

- **Reference** : documentation de référence. Les documents créés avant les onglets y restent.
- **Learn** : guides, tutoriels et parcours e-learning.
- **Blog** : notes de version. L’accueil du blog liste les articles du plus récent au plus ancien ; chaque article affiche sa date de publication.

Dans « Importer depuis GitHub », le champ « Dossier docs » alimente Reference. Les champs facultatifs « Dossier Learn » et « Dossier Blog » alimentent les deux autres onglets ; une bulle d’aide (ⓘ) explique chaque champ. Les trois dossiers doivent être différents ; si l’un est inclus dans un autre (`docs` et `docs/learn`), chaque fichier va dans le dossier le plus précis. Les notes de version forment une liste à plat, datée par le champ `date` du frontmatter ou par une date dans le chemin (`2026/10/01/…` ou `2026-10-01-…`). Un `index.md` ou `README.md` sans date à la racine du blog sert d’introduction.

Utilisez **Charger le profil du dépôt** pour lire `.documentalist/import.json` sur la branche saisie et préremplir les champs. Pour une source GitHub déjà liée, ouvrez **Changer de dépôt…**, chargez le profil, vérifiez les dossiers et conservez **Mettre à jour l’espace actuel**. L’import enregistre le nouveau périmètre et actualise les brouillons de cet espace. Publiez une nouvelle version du portail quand le résultat est prêt. Une resynchronisation ordinaire reprend les chemins enregistrés.

Dans l’espace de rédaction, les onglets filtrent l’arborescence ; une page créée va dans l’onglet ouvert, une sous-page suit l’onglet de son parent. « Plus → Déplacer vers l’onglet … » change l’onglet d’une page et de ses sous-pages. Les articles du blog ont un champ « Date de publication ».

## Apparence, lecture et navigation

« Apparence et lecture » est accessible à tous les rôles depuis le compte et depuis les portails. Trois thèmes sont proposés : Clair, Sombre — Nuit et Contraste renforcé, aux couleurs de la charte FASST (bleu #1F425B, accent ocre #C76A55, titres en Barlow, texte en DM Sans). Le mode Système suit automatiquement le réglage de l’appareil. Le texte peut être affiché à 16, 18 ou 20 px, avec une largeur confortable ou large. Le mode lecture masque les outils de rédaction ; « Revenir à la rédaction » permet de les retrouver. Les préférences sont conservées dans le navigateur, indépendamment des réglages de l’espace.

Sur mobile, « Documents » ouvre la navigation et la recherche ; « Panneau de page » donne accès au sommaire, aux commentaires, au SEO et à l’IA. Les fenêtres se ferment avec Échap et conservent le focus au clavier. « Plus → Déplacer… » permet de classer les pages sans glisser-déposer. Les liens de l’espace de rédaction conservent l’espace, la langue et le document ; la vue Lecteur utilise la même navigation documentaire que le portail, en conservant ses droits de consultation interne.

Sur ordinateur, le nom de l’application, les sélecteurs et le compte partagent la même ligne. La barre se replie sur les petits écrans. Le titre de la fenêtre suit la page active ; les tâches publiées exposent leur libellé et leur état coché avec des cases natives en lecture seule.

Les couleurs personnalisées d’un espace sont ajustées à l’affichage pour maintenir un contraste lisible dans chaque thème. Les encadrés publiés conservent leurs intitulés Information, Attention et Succès. Les contrôles automatisés du navigateur couvrent notamment les thèmes avec axe, les dialogues au clavier, le repli à 320 px et la navigation en lecture seule. Ils ne remplacent pas une qualification complète avec des lecteurs d’écran et des appareils réels.

Un parcours ciblé a également été vérifié le 1er novembre 2026 avec NVDA 2026.3 et Microsoft Edge sous Windows : 21 étapes couvrant l’éditeur, les préférences, le focus, la recherche, les onglets, les commentaires et la lecture du portail. Les libellés des tâches ont été associés par des éléments `label` natifs pour éviter leur répétition en lecture continue ; les liens de page précédente et suivante disposent d’un nom explicite. Le menu documentaire a aussi été vérifié avec une fenêtre de 390 px de large sur ordinateur.

## Données, sauvegardes et confidentialité

Au premier accès, l’ancien `data/store.json` est migré sans réinitialisation silencieuse : son contenu est conservé dans `legacy-backup.enc`, puis le fichier en clair est retiré. Un fichier invalide provoque une erreur explicite.

- `documentalist.sqlite` : état documentaire chiffré AES-256-GCM ; les comptes, sessions, empreintes d’accès et journaux sont des colonnes SQLite distinctes ;
- `encryption.key` : clé locale si aucune clé externe n’est configurée ;
- `legacy-backup.enc` : sauvegarde chiffrée des anciennes données ;
- jusqu’à 20 états précédents sont conservés dans SQLite pendant 30 jours au maximum et restaurables depuis `/team` ;
- le journal conserve 5 000 actions au maximum pendant 180 jours au maximum ; les mots de passe utilisent scrypt.

Les fichiers de base et la clé locale sont créés avec des permissions restreintes sur les systèmes compatibles. En production, protégez aussi le volume et les sauvegardes avec les ACL du système, un chiffrement de disque et une séparation des accès. L’application ne chiffre pas les colonnes de comptes, de sessions et d’activité.

Une transaction protège les écritures et une révision empêche les mises à jour concurrentes de s’écraser. Un conflit renvoie une erreur 409 ; recharger avant de réessayer. SQLite doit rester sur un disque local persistant : cette version ne prend pas en charge plusieurs serveurs avec des copies indépendantes de la base, ni la coédition simultanée d’un même texte. L’état documentaire reste une unité JSON chiffrée dans SQLite ; une base relationnelle indexée devient utile pour de grands corpus.

La copie de migration est purgée après 30 jours par défaut. Les sauvegardes locales vieillies sont purgées à la prochaine activité de l’application ; une demande de suppression de compte purge les sauvegardes générées dans le répertoire de données pour éviter de restaurer les mêmes références.

Depuis `/team`, un administrateur peut télécharger une sauvegarde complète. Pour produire aussi un fichier sur le serveur :

```sh
npm run data:backup
```

Cette commande demande le dépôt source et ses dépendances de développement, dont `tsx`, avec `DOCUMENTALIST_DATA_DIR` correspondant aux données à sauvegarder. L’image Docker de production n’embarque pas ce script. Dans le conteneur, utiliser le téléchargement depuis `/team`, ou l’API de sauvegarde native SQLite avec la commande suivante depuis le dossier du dépôt sur le serveur :

```sh
sudo docker compose exec -T documentalist \
  node -e 'const fs=require("node:fs"),p=require("node:path"),D=require("better-sqlite3");const root=process.env.DOCUMENTALIST_DATA_DIR;const folder=p.join(root,"backups");fs.mkdirSync(folder,{recursive:true,mode:0o700});fs.chmodSync(folder,0o700);const db=new D(p.join(root,"documentalist.sqlite"),{readonly:true});const file=p.join(folder,"documentalist-"+Date.now()+".sqlite");db.backup(file).then(()=>{fs.chmodSync(file,0o600);db.close();console.log(file)}).catch(()=>{fs.rmSync(file,{force:true});db.close();process.exitCode=1})'
```

Le volume hôte `/data/documentalist` est monté dans `/srv/data` dans le conteneur. La sauvegarde ci-dessus se trouve donc dans `/data/documentalist/backups` sur l’hôte et utilise l’API SQLite pour rester cohérente avec les écritures en cours. Elle ne remplace pas la copie protégée de la clé de chiffrement.

Conserver les sauvegardes **et la clé** séparément avec des droits d’accès adaptés. Pour une restauration complète, arrêter le serveur, sauvegarder les fichiers actuels, remplacer `documentalist.sqlite` par la sauvegarde, retirer ses anciens fichiers `-wal` et `-shm`, puis redémarrer avec la même clé. La restauration d’un état depuis l’interface conserve les comptes et le journal.

Les secrets enregistrés ne sont pas renvoyés en clair au navigateur. Le masque `••••••••` signifie « conserver la valeur » ; remplacer le champ pour changer le secret, ou le vider pour le supprimer. Une nouvelle clé MCP est affichée une seule fois à sa création, puis seule son empreinte est conservée. Le CSS libre a été retiré ; la couleur d’accent reste configurable.

Les requêtes sortantes vérifient les adresses DNS au moment de la connexion, refusent les réseaux privés par défaut, les protocoles dangereux et les redirections ; elles limitent aussi le temps et la taille des réponses. Les exceptions réseau sont configurées uniquement par l’opérateur dans `DOCUMENTALIST_PRIVATE_HOSTS`.

### RGPD : responsabilités de chaque déploiement

La page `/privacy` fournit une notice à compléter ; elle ne peut pas nommer un responsable unique, car Documentalist est un logiciel libre auto-hébergeable. Chaque exploitant doit renseigner les variables `DOCUMENTALIST_PRIVACY_*` dans son environnement, puis vérifier que les informations correspondent à ses usages, son hébergement et ses fournisseurs réels. La marche à suivre, les limites d’effacement dans les contenus partagés et la conservation des copies hors application sont décrites dans [`docs/privacy-operations.md`](docs/privacy-operations.md). Le code apporte des fonctions d’export et d’effacement de compte, mais ne certifie pas à lui seul la conformité d’un déploiement.

## Accès documentaire des agents avec MCP

Le serveur MCP est disponible à l’adresse `https://votre-domaine/mcp`, sur la même application et le même serveur. Il utilise Streamable HTTP en mode sans session et répond en JSON. Aucun service ou modèle d’IA supplémentaire n’est nécessaire. Les clients doivent prendre en charge ce transport ; le transport SSE historique n’est pas proposé.

Sans authentification, les agents peuvent lire uniquement les espaces publiés en mode public. Pour autoriser une documentation privée, ouvrez **Équipe et activité → Accès des agents (MCP)** en tant qu’administrateur. Choisissez un compte actif, les espaces autorisés et la durée de validité de la clé. Copiez la configuration affichée une seule fois dans votre client MCP :

```json
{
  "mcpServers": {
    "documentalist": {
      "url": "https://votre-domaine/mcp",
      "headers": {
        "Authorization": "Bearer VOTRE_CLE_MCP"
      }
    }
  }
}
```

Pour les documentations publiques, omettez `headers`. La forme exacte du fichier de configuration dépend du client. Cette version propose des clés Bearer configurées manuellement, et non un parcours OAuth interactif : les clients imposant OAuth ne peuvent pas se connecter aux espaces privés avec cette méthode.

Les outils disponibles sont `list_spaces`, `list_pages`, `search_docs` et `read_page`. Les réponses donnent les identifiants, la langue, la version et les URL permettant de citer les pages. La recherche et le sommaire acceptent des filtres par espace, langue et version ; le sommaire propose aussi un filtre par onglet. Les listes utilisent `offset`, `limit` et `nextOffset`. La lecture renvoie le Markdown publié par tranches de 50 000 caractères, avec `nextOffset` si nécessaire.

Les agents ne voient ni les brouillons, ni les pages masquées ou situées sous un parent masqué, ni les réglages, commentaires ou secrets de l’application. Une clé donne accès aux espaces explicitement cochés, y compris privés, dans la limite des droits actuels du compte associé. Un espace ajouté ultérieurement n’est pas autorisé automatiquement. Chaque version documentaire constitue un espace distinct. La clé ne remplace pas un code ou lien magique du portail : elle représente une autorisation d’accès documentaire distincte, accordée par l’administrateur.

Les clés expirent après 1 à 365 jours et sont stockées uniquement sous forme d’empreinte SHA-256. La révocation, la désactivation du compte et les réductions de sa portée sont appliquées à la requête suivante. La gestion des connexions affiche la dernière utilisation ; les appels d’outils authentifiés sont inscrits dans le journal d’activité avec l’identifiant de connexion, sans enregistrer la clé ni la recherche. Les requêtes sont limitées à 120 par minute et par connexion, et à 60 par minute pour l’accès public partagé.

Après mise à jour de l’application, la migration SQLite crée automatiquement les tables nécessaires. Le reverse proxy doit transmettre `/mcp` et l’en-tête `Authorization`, comme les autres routes. Configurez `DOCUMENTALIST_URL` avec l’URL HTTPS publique pour obtenir des citations correctes. Aucun port supplémentaire n’est requis.

## Vérifications

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run test:http
npx playwright install chromium
npm run test:browser
npm audit --omit=dev
```

Les tests HTTP vérifient la vitrine, les fichiers du widget et la visibilité de l’API publique. Le scénario navigateur couvre le changement de page et la recherche du widget sur une autre origine.

Les tests utilisent des répertoires temporaires et ne touchent pas les données de travail. Les tests HTTP lancent une version compilée pour couvrir installation, connexion, rôles, protection des portails, absence de secrets, publication, import/export, révisions, sauvegardes et refus des destinations réseau internes. Les intégrations nécessitant un compte externe restent à vérifier avec les accès de cet environnement. La CI exécute ces vérifications sur Node.js 22.
