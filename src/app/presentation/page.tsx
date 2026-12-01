import type { Metadata } from "next";
import Link from "next/link";
import Script from "next/script";
import { createElement } from "react";
import {
  BookOpen,
  Braces,
  GitBranch,
  Layers3,
  PenLine,
  ShieldCheck,
} from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import styles from "./presentation.module.css";

const repository = "https://github.com/azerothl/documentalist";
const docs = "/p/product-docs?lang=fr";
const widgetGuide = "/p/product-docs/learn/embed-public-docs?lang=fr";
const apiGuide = "/p/product-docs/reference/public-docs-api?lang=fr";

export const metadata: Metadata = {
  title: "Documentalist | Rédigez, publiez et intégrez vos docs",
  description:
    "Écrivez des guides à plusieurs, publiez un portail par langue et version, et intégrez vos pages sur un site, dans une application ou auprès de vos agents.",
};

const features = [
  {
    icon: PenLine,
    title: "Rédigez à plusieurs",
    description:
      "Composez vos pages avec des blocs, relisez avec les commentaires et restaurez les versions précédentes.",
  },
  {
    icon: Layers3,
    title: "Organisez par langue et version",
    description:
      "Structurez chaque portail autour de Learn, Reference et Blog. Publiez une version quand elle est prête.",
  },
  {
    icon: GitBranch,
    title: "Partez de vos sources",
    description:
      "Importez depuis GitHub, GitLab, Notion ou OpenAPI, et synchronisez vos sources connectées.",
  },
  {
    icon: ShieldCheck,
    title: "Choisissez votre audience",
    description:
      "Ouvrez votre portail à tous, protégez-le par code ou invitez des lecteurs par lien nominatif.",
  },
];

export default function PresentationPage() {
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.nav}>
          <Link href="/presentation">
            <BrandLogo height={26} priority />
          </Link>
          <nav aria-label="Navigation du site" className={styles.menu}>
            <a href="#fonctionnalites">Fonctionnalités</a>
            <a href="#integrations">Intégrations</a>
            <Link href={docs}>Documentation</Link>
          </nav>
          <Link className={styles.open} href="/app">
            Ouvrir l’app
          </Link>
        </div>
      </header>

      <main id="main-content" tabIndex={-1}>
        <section className={styles.hero} aria-labelledby="titre">
          <div className={styles.heroContent}>
            <h1 id="titre">
              Vos docs, <em>là où on en a besoin.</em>
            </h1>
            <p>
              Rédigez les guides de votre produit, publiez un portail de
              documentation et affichez les mêmes pages dans votre site ou votre
              application.
            </p>
            <div className={styles.actions}>
              <a className={styles.primary} href="#demo">
                Essayer le widget
              </a>
              <a className={styles.secondary} href={repository}>
                Voir sur GitHub
              </a>
            </div>
          </div>

          <div id="demo" className={styles.preview}>
            <div className={styles.previewBar}>
              <span>
                <BookOpen size={18} aria-hidden="true" /> Démo du widget
              </span>
              <Link href={docs}>Ouvrir le guide</Link>
            </div>
            <div className={styles.previewBody}>
              {createElement(
                "documentalist-docs",
                { space: "product-docs", lang: "fr", page: "learn/start-here" },
                <p>
                  <Link href={docs}>Lire Product docs</Link>
                </p>,
              )}
            </div>
          </div>
          <Script src="/embed/v1/widget.js" strategy="afterInteractive" />
        </section>

        <section id="fonctionnalites" className={styles.workflow}>
          <div className={styles.width}>
            <h2>De la rédaction à la publication</h2>
            <ul className={styles.features}>
              {features.map(({ icon: Icon, title, description }) => (
                <li key={title}>
                  <Icon size={24} aria-hidden="true" />
                  <h3>{title}</h3>
                  <p>{description}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="integrations" className={styles.integrations}>
          <div className={styles.width}>
            <h2>Intégrez vos docs à vos outils</h2>
            <div className={styles.integrationGrid}>
              <article>
                <BookOpen size={25} aria-hidden="true" />
                <h3>Widget JavaScript</h3>
                <p>
                  Collez un composant Web pour afficher les pages publiques et
                  leur recherche dans votre site.
                </p>
                <Link href={widgetGuide}>Installer le widget</Link>
              </article>
              <article>
                <Braces size={25} aria-hidden="true" />
                <h3>API HTTP</h3>
                <p>
                  Récupérez le sommaire, la recherche et les pages publiées en
                  Markdown ou en JSON TipTap.
                </p>
                <Link href={apiGuide}>Consulter la référence API</Link>
              </article>
              <article>
                <Layers3 size={25} aria-hidden="true" />
                <h3>Serveur MCP</h3>
                <p>
                  Permettez à vos agents de rechercher, lire et citer les pages
                  auxquelles ils ont accès.
                </p>
                <Link href="/p/product-docs/learn/connect-an-agent?lang=fr">
                  Connecter un agent
                </Link>
              </article>
            </div>
          </div>
        </section>
      </main>

      <footer className={styles.footer}>
        <div className={styles.nav}>
          <Link href="/presentation">
            <BrandLogo height={22} />
          </Link>
          <nav
            aria-label="À propos de Documentalist"
            className={styles.footerLinks}
          >
            <Link href="/">Portails publics</Link>
            <Link href={docs}>Product docs</Link>
            <a href={repository}>GitHub</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
