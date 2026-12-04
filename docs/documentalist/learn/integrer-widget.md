# Intégrer le widget de documentation

1. Publier l'espace avec l'option **Public, sans restriction**.
2. Relever le slug dans l'URL du portail `/p/{slug}`.
3. Ajouter le script et le composant ci-dessous à la page du site, puis remplacer le domaine et le slug.
4. Ouvrir le site en navigation privée. Suivre un lien vers une autre page du même espace et vérifier qu’elle s’affiche dans le widget. Tester la recherche et le lien vers le portail.

```html
<script src="https://docs.example.com/embed/v1/widget.js" defer></script>
<documentalist-docs space="product-docs" lang="fr" page="learn/start-here">
  <a href="https://docs.example.com/p/product-docs?lang=fr">Lire la documentation</a>
</documentalist-docs>
```

`lang` sélectionne une langue configurée dans l'espace. Si ce paramètre est omis, le widget utilise la langue par défaut. `page` est facultatif. Il accepte le chemin de la page depuis l'onglet, comme `learn/start-here`.

Les blocs de code affichent la coloration de leur langage quand il est renseigné et pris en charge. Le widget conserve un affichage en texte simple pour les autres blocs.

Le widget ouvre sur place les pages publiées du même espace dans la langue affichée. Les ancres font défiler le contenu jusqu’au titre visé. Le bouton **Ouvrir le portail** donne accès à la page sur Documentalist.

Si le site utilise une politique CSP, autoriser l'origine Documentalist dans `script-src`, `style-src` et `connect-src`. Le widget affiche le contenu du dernier instantané public. Après avoir corrigé un brouillon, publier l'espace pour rendre la modification visible dans le widget.
