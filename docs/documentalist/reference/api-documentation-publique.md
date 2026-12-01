# API de documentation publique

L'API v1 permet à un site ou une application d'afficher le contenu d'un portail Documentalist public avec sa propre interface. Utilisez le slug de la version souhaitée dans `/api/public/v1/spaces/{slug}`.

| Requête GET | Résultat |
| --- | --- |
| `/api/public/v1/spaces/{slug}?lang=fr` | `space` et le sommaire `pages` |
| `/api/public/v1/spaces/{slug}/learn/start-here?lang=fr` | `space` et `page`, avec `markdown` et `content` (blocs TipTap) |
| `/api/public/v1/spaces/{slug}?lang=fr&q=publication` | `space` et jusqu'à 50 `results` avec extraits |

Reprenez le champ `path` d'une page ou catégorie du sommaire pour lire son contenu. Le champ `url` pointe vers le portail. Une entrée de type `link` fournit sa destination dans `href`. Sans `lang`, la langue par défaut de l'espace est utilisée. La recherche accepte 1 à 200 caractères.

Sur une URL de page, `highlight=code` ajoute `page.codeHighlights` sans modifier `content` ni `markdown`. Les clés suivent les indices des blocs TipTap en partant de zéro (par exemple `2.0`). Chaque valeur est une liste de paires `[texte, classes]`. La coloration est limitée à 8 000 caractères par bloc et 32 000 par page.

Les appels sont anonymes et autorisés depuis d'autres origines via CORS. Une page masquée, une langue inconnue ou un espace protégé ou non publié renvoie 404.
