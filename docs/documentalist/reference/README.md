---
title: Documentalist
description: Documentalist organise des documents en espaces et permet de publier des portails par langue et version.
---

# Documentalist

Documentalist organise des documents en espaces et permet de publier des portails par langue et version. L’import GitHub alimente Reference, Learn et Blog à partir de dossiers configurés dans l’espace.

Dans `/app`, le sélecteur d’espace affiche les projets nommés `organisation/projet` sous un seul en-tête par organisation. Les autres espaces restent accessibles en haut du sélecteur.

## Préparer un import GitHub

Préparer des racines distinctes contenant du Markdown. Le dossier docs alimente Reference. Learn et Blog sont facultatifs. SUMMARY.md fixe l’ordre par liens dans une racine, tandis que les dates ordonnent les notes de Blog. Configurer le dépôt et la branche dans l’interface avant de lancer l’import.

## Navigation entre documents importés

Les liens relatifs et les URL GitHub vers la branche importée ouvrent la page correspondante dans Documentalist, y compris entre Reference, Learn et Blog. Si la destination est absente dans la langue ou dans la publication consultée, le lien pointe vers GitHub. Utiliser des ancres de titres pour viser un passage d’une page importée.

## Sources

- [API de documentation publique](./api-documentation-publique.md)
- [README de Documentalist](https://github.com/azerothl/documentalist/blob/main/README.md)
