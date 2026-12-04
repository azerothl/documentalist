import test from "node:test";
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { createServer as createHttpServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import os from "node:os";
import path from "node:path";

test(
  "Parcours navigateur sur ordinateur et mobile",
  { timeout: 300_000 },
  async (t) => {
    const directory = await mkdtemp(
      path.join(os.tmpdir(), "documentalist-browser-"),
    );
    const listener = createServer();
    await new Promise<void>((r) => listener.listen(0, "127.0.0.1", r));
    const port = (listener.address() as { port: number }).port;
    await new Promise<void>((r) => listener.close(() => r()));
    const origin = `http://localhost:${port}`;
    const server = spawn(
      process.execPath,
      [
        "--require",
        "./scripts/windows-readlink.cjs",
        "node_modules/next/dist/bin/next",
        "start",
        "--port",
        String(port),
      ],
      {
        env: {
          ...process.env,
          DOCUMENTALIST_DATA_DIR: directory,
          DOCUMENTALIST_URL: origin,
          DOCUMENTALIST_COOKIE_SECURE: "false",
        },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    let logs = "";
    server.stdout.on("data", (s) => (logs += s));
    server.stderr.on("data", (s) => (logs += s));
    const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
    let closeBrowser: (() => Promise<void>) | undefined;
    try {
      const browser = await chromium.launch({
        headless: true,
        ...(process.platform === "win32" && existsSync(edge)
          ? { executablePath: edge }
          : {}),
      });
      closeBrowser = () => browser.close();
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
      });
      const page = await context.newPage();
      t.afterEach(async () => {
        for (let i = 0; i < 3 && (await page.getByRole("dialog").count()); i++)
          await page.keyboard.press("Escape");
      });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      let ready = false;
      for (let i = 0; i < 120; i++) {
        try {
          if ((await fetch(origin + "/setup")).ok) {
            ready = true;
            break;
          }
        } catch {}
        if (server.exitCode !== null) throw new Error(logs);
        await delay(250);
      }
      assert.ok(ready, logs);
      await t.test(
        "installation et connexion depuis les formulaires",
        async () => {
          await page.goto(origin + "/app");
          await page.waitForURL("**/setup");
          await page
            .getByLabel("Code d’installation")
            .fill(await readFile(path.join(directory, "setup-token"), "utf8"));
          await page
            .getByLabel("Nom", { exact: true })
            .fill("Administrateur de test");
          await page.getByLabel("Adresse e-mail").fill("browser@example.org");
          await page
            .getByLabel("Mot de passe", { exact: true })
            .fill("Browser-long-password-123");
          await page
            .getByRole("button", { name: "Créer le compte", exact: true })
            .click();
          await page.waitForURL("**/login");
          await page.getByLabel("Adresse e-mail").fill("browser@example.org");
          await page
            .getByLabel("Mot de passe", { exact: true })
            .fill("Browser-long-password-123");
          await page
            .getByRole("button", { name: "Se connecter", exact: true })
            .click();
          await page.waitForURL((url) => url.pathname === "/app");
          await page.locator('.doc-editor[contenteditable="true"]').waitFor();
        },
      );
      await t.test(
        "widget de documentation sur un autre site",
        async () => {
          const host = createHttpServer((_request, response) => {
            response.writeHead(200, {
              "Content-Type": "text/html; charset=utf-8",
              "Content-Security-Policy": `default-src 'none'; script-src ${origin}; style-src ${origin}; connect-src ${origin}`,
            });
            response.end(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><script src="${origin}/embed/v1/widget.js" defer></script></head><body><documentalist-docs space="product-docs" lang="fr" page="learn/start-here"></documentalist-docs></body></html>`);
          });
          await new Promise<void>((resolve) => host.listen(0, "127.0.0.1", resolve));
          const hostPort = (host.address() as { port: number }).port;
          const hosted = await context.newPage();
          const widgetErrors: string[] = [];
          hosted.on("pageerror", (e) => widgetErrors.push(e.message));
          hosted.on("console", (message) => {
            if (message.type() === "error") widgetErrors.push(message.text());
          });
          hosted.on("requestfailed", (request) => {
            widgetErrors.push(`${request.url()} ${request.failure()?.errorText}`);
          });
          try {
            await hosted.setViewportSize({ width: 360, height: 800 });
            await hosted.goto(origin + "/presentation");
            await hosted.getByRole("heading", { name: "Vos docs, là où on en a besoin." }).waitFor();
            await hosted.locator("documentalist-docs").getByRole("heading", { name: "Commencer le parcours", exact: true }).waitFor({ timeout: 10000 });

            const hostUrl = `http://localhost:${hostPort}/`;
            const makeAnchorFixture = async (title: string, lead: string) => {
              const created = await page.request.post(origin + "/api/documents", {
                headers: { Origin: origin },
                data: {
                  spaceId: "spc_product",
                  locale: "fr",
                  section: "reference",
                  title,
                  content: {
                    type: "doc",
                    content: [lead, "Conditions d’installation"].map((text, index) => ({
                      type: "heading",
                      attrs: { level: index + 1 },
                      content: [{ type: "text", text }],
                    })),
                  },
                },
              });
              assert.ok(created.ok(), await created.text());
              const { document } = await created.json();
              const updated = await page.request.patch(
                origin + "/api/documents/" + document.id,
                { headers: { Origin: origin }, data: { seoTitle: title + " Acme" } },
              );
              assert.ok(updated.ok(), await updated.text());
              return `reference/${document.slug}`;
            };
            const displayTitleFixture = await makeAnchorFixture("Installation témoin", "Installation témoin");
            const seoTitleFixture = await makeAnchorFixture("Autre installation", "Autre installation Acme");
            const publication = await page.request.post(origin + "/api/spaces/spc_product/publish", {
              headers: { Origin: origin },
              data: { accessMode: "public" },
            });
            assert.ok(publication.ok(), await publication.text());
            const portalFor = (path: string) => `${origin}/p/product-docs/${path}?lang=fr`;
            const portal = await context.newPage();
            try {
              await portal.goto(portalFor(displayTitleFixture));
              assert.match(await portal.locator("#section-0").innerText(), /^Installation témoin/);
              assert.match(await portal.locator("#section-1").innerText(), /^Conditions/);
              await portal.goto(portalFor(seoTitleFixture));
              assert.match(await portal.locator("#section-0").innerText(), /^Conditions/);
            } finally {
              await portal.close();
            }
            await hosted.route(
              `${origin}/api/public/v1/spaces/product-docs/learn/start-here?**`,
              async (route) => {
                const response = await route.fetch();
                const data = await response.json();
                const links = [
                  ["Lien vers la section", "#choisir-un-parcours"],
                  [
                    "Lien vers une autre page",
                    `${origin}/p/product-docs/reference/public-docs-api?lang=fr#section-0`,
                  ],
                  ["Titre gardé par le portail", portalFor(displayTitleFixture) + "#section-0"],
                  ["Section après le titre gardé", portalFor(displayTitleFixture) + "#section-1"],
                  ["Section après le titre SEO omis", portalFor(seoTitleFixture) + "#section-0"],
                  ["Lien historique", "../public-docs-api?lang=fr"],
                  ["Lien externe", `${hostUrl}externe`],
                ];
                data.page.content.content.push(
                  ...links.map(([text, href]) => ({
                    type: "paragraph",
                    content: [{
                      type: "text",
                      text,
                      marks: [{ type: "link", attrs: { href } }],
                    }],
                  })),
                );
                await route.fulfill({ response, json: data });
              },
            );
            await hosted.goto(hostUrl);
            const widget = hosted.locator("documentalist-docs");
            await widget.getByRole("heading", { name: "Commencer le parcours", exact: true }).waitFor({ timeout: 10000 });
            await widget.getByRole("link", { name: "Lien vers la section" }).press("Enter");
            const firstSection = widget.locator("#section-0");
            assert.ok(await firstSection.evaluate((el) => el.matches(":focus")));
            assert.equal(hosted.url(), hostUrl);

            await widget.getByRole("link", { name: "Lien vers une autre page" }).click();
            await widget.getByRole("heading", { name: "API de documentation publique", exact: true }).waitFor();
            assert.ok(await firstSection.evaluate((el) => el.matches(":focus")));
            assert.equal(
              await widget.getByRole("combobox").inputValue(),
              "reference/public-docs-api",
            );
            assert.equal(hosted.url(), hostUrl);

            await widget.getByRole("combobox").selectOption("learn/start-here");
            for (const [name, focusedSelector, focusedText] of [
              ["Titre gardé par le portail", "#document-title", "Installation témoin"],
              ["Section après le titre gardé", "#section-1", "Conditions d’installation"],
              ["Section après le titre SEO omis", "#section-0", "Conditions d’installation"],
            ]) {
              await widget.getByRole("link", { name }).click();
              const focused = widget.locator(`${focusedSelector}:focus`);
              await focused.waitFor();
              assert.equal(await focused.innerText(), focusedText);
              assert.equal(hosted.url(), hostUrl);
              await widget.getByRole("combobox").selectOption("learn/start-here");
              await widget.getByRole("link", { name: "Lien historique" }).waitFor();
            }
            await widget.getByRole("link", { name: "Lien historique" }).click();
            await widget.getByRole("heading", { name: "API de documentation publique", exact: true }).waitFor();
            assert.equal(hosted.url(), hostUrl);

            await widget.getByRole("combobox").selectOption("learn/embed-public-docs");
            await widget.getByRole("heading", { name: "Intégrer une documentation publique", exact: true }).waitFor();
            const sample = widget.locator("pre code").first();
            const tag = sample.locator(".hljs-tag").first();
            await tag.waitFor();
            assert.ok((await sample.textContent())?.startsWith('<script src="https://docs.example.com/embed/v1/widget.js" defer></script>'));
            assert.equal(await sample.locator("script").count(), 0);
            assert.notEqual(
              await tag.evaluate((span) => getComputedStyle(span).color),
              await sample.evaluate((code) => getComputedStyle(code).color),
            );
            await widget.getByRole("searchbox").fill("API de documentation publique");
            await widget.getByRole("button", { name: "Rechercher", exact: true }).click();
            await widget.getByRole("button", { name: "API de documentation publique", exact: true }).click();
            await widget.getByRole("heading", { name: "API de documentation publique", exact: true }).waitFor();
            assert.equal(
              await widget.getByRole("link", { name: "Ouvrir le portail" }).getAttribute("href"),
              origin + "/p/product-docs/reference/public-docs-api?lang=fr",
            );
            await hosted.waitForFunction(() => {
              const section = document.querySelector("documentalist-docs")?.shadowRoot?.querySelector("section");
              return section && getComputedStyle(section).borderTopWidth === "1px";
            });
            assert.ok(await hosted.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
            await widget.getByRole("combobox").selectOption("learn/start-here");
            await widget.getByRole("link", { name: "Lien externe" }).click();
            await hosted.waitForURL(`${hostUrl}externe`);
          } catch (error) {
            const state = await hosted.evaluate(() => (
              document.querySelector("documentalist-docs")?.shadowRoot?.textContent?.slice(0, 400)
              ?? "Composant sans contenu"
            ));
            throw new Error(`Widget à ${hosted.url()} : ${state}\n${widgetErrors.join("\n")}`, { cause: error });
          } finally {
            await hosted.close();
            await new Promise<void>((resolve) => host.close(() => resolve()));
          }
        },
      );
      await t.test(
        "contexte documentaire et compte sur une seule ligne",
        async () => {
          for (const width of [1440, 1230]) {
            await page.setViewportSize({ width, height: 1000 });
            const header = page.getByRole("banner");
            const brand = await header
              .getByRole("link", { name: "Documentalist", exact: true })
              .boundingBox();
            const account = await header
              .getByRole("navigation", { name: "Compte", exact: true })
              .boundingBox();
            assert.ok(brand && account);
            assert.ok(
              Math.abs(
                brand.y + brand.height / 2 - (account.y + account.height / 2),
              ) < 6,
              `Le compte et Documentalist doivent être alignés à ${width}px.`,
            );
            assert.ok(
              await header.evaluate(
                (el) => el.getBoundingClientRect().height <= 110,
              ),
            );
          }
          await page.setViewportSize({ width: 1440, height: 1000 });
        },
      );
      await t.test(
        "fenêtres au clavier, fermeture et retour du focus",
        async () => {
          await page
            .getByRole("button", { name: "Paramètres", exact: true })
            .click();
          const dialog = page.getByRole("dialog", {
            name: "Paramètres",
            exact: true,
          });
          await dialog.waitFor();
          for (let i = 0; i < 16; i++) {
            await page.keyboard.press("Tab");
            assert.ok(
              await dialog.evaluate((el) =>
                el.contains(document.activeElement),
              ),
              "Le focus doit rester dans les paramètres.",
            );
          }
          await page.keyboard.press("Escape");
          assert.equal(await page.getByRole("dialog").count(), 0);
          assert.equal(
            await page.evaluate(() => document.activeElement?.textContent),
            "Paramètres",
          );
          await page.getByRole("button", { name: "Plus", exact: true }).click();
          await page.keyboard.press("Escape");
          assert.equal(await page.locator("#document-actions").count(), 0);
        },
      );
      await t.test(
        "thèmes, contraste, préférences conservées et mode lecture",
        async () => {
          await mkdir("artifacts", { recursive: true });
          for (const theme of ["light", "dark", "contrast"]) {
            await page
              .getByRole("button", {
                name: "Apparence et lecture",
                exact: true,
              })
              .click();
            const dialog = page.getByRole("dialog", {
              name: "Apparence et lecture",
              exact: true,
            });
            await dialog
              .getByLabel("Thème", { exact: true })
              .selectOption(theme);
            await dialog
              .getByLabel("Taille du texte", { exact: true })
              .selectOption("18");
            await page.keyboard.press("Escape");
            assert.equal(
              await page.locator("html").getAttribute("data-theme"),
              theme,
            );
            assert.equal(
              await page
                .locator(".doc-editor")
                .evaluate((el) => getComputedStyle(el).fontSize),
              "18px",
            );
            const audit = await new AxeBuilder({ page })
              .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
              .analyze();
            assert.deepEqual(
              audit.violations.map((v) => ({
                id: v.id,
                nodes: v.nodes.map((n) => n.target),
              })),
              [],
              `Accessibilité du thème ${theme}`,
            );
            await writeFile(
              `artifacts/accessibility-${theme}.json`,
              JSON.stringify(
                { violations: audit.violations, passes: audit.passes.length },
                null,
                2,
              ),
            );
            await page.screenshot({ path: `artifacts/workspace-${theme}.png` });
          }
          await page.reload();
          await page
            .getByLabel("Contenu du document", { exact: true })
            .waitFor();
          assert.equal(
            await page.locator("html").getAttribute("data-theme"),
            "contrast",
          );
          assert.equal(
            await page.locator("html").getAttribute("data-reading-size"),
            "18",
          );
          await page
            .getByRole("button", { name: "Apparence et lecture", exact: true })
            .click();
          let dialog = page.getByRole("dialog", {
            name: "Apparence et lecture",
            exact: true,
          });
          await dialog.getByRole("checkbox", { name: /^Mode lecture/ }).check();
          await page.keyboard.press("Escape");
          assert.equal(
            await page.locator('[contenteditable="true"]').count(),
            0,
          );
          await page
            .getByRole("button", {
              name: "Revenir à la rédaction",
              exact: true,
            })
            .click();
          await page
            .getByRole("button", { name: "Apparence et lecture", exact: true })
            .click();
          dialog = page.getByRole("dialog", {
            name: "Apparence et lecture",
            exact: true,
          });
          await dialog
            .getByLabel("Thème", { exact: true })
            .selectOption("system");
          await dialog
            .getByLabel("Taille du texte", { exact: true })
            .selectOption("16");
          await page.keyboard.press("Escape");
          await page.emulateMedia({ colorScheme: "dark" });
          await page.waitForFunction(
            () => document.documentElement.dataset.theme === "dark",
          );
          await page.emulateMedia({ colorScheme: "light" });
          await page.waitForFunction(
            () => document.documentElement.dataset.theme === "light",
          );
        },
      );
      await t.test(
        "liens directs et déplacement sans glisser-déposer",
        async () => {
          await page
            .getByRole("button", { name: "Core concepts", exact: true })
            .click();
          assert.equal(
            new URL(page.url()).searchParams.get("doc"),
            "doc_concepts",
          );
          await page.reload();
          assert.equal(
            await page
              .getByLabel("Titre du document", { exact: true })
              .inputValue(),
            "Core concepts",
          );
          await page.getByRole("button", { name: "Plus", exact: true }).click();
          await page
            .getByRole("button", { name: "Déplacer…", exact: true })
            .click();
          const dialog = page.getByRole("dialog", {
            name: "Déplacer le document",
            exact: true,
          });
          await dialog
            .getByLabel("Destination", { exact: true })
            .selectOption("root");
          await dialog
            .getByRole("button", { name: "Déplacer", exact: true })
            .click();
          await dialog.waitFor({ state: "detached" });
          const data = await (
            await page.request.get(origin + "/api/documents/doc_concepts")
          ).json();
          assert.equal(data.document.parentId, null);
          await page
            .getByRole("navigation", { name: "Documents de l’espace" })
            .getByRole("button", { name: "Welcome", exact: true })
            .click();
        },
      );
      await t.test(
        "sauvegarde lors d’un changement de page et publication",
        async () => {
          await page
            .getByRole("navigation", { name: "Documents de l’espace" })
            .getByRole("button", { name: "Welcome", exact: true })
            .click();
          await page
            .locator('.doc-editor[contenteditable="true"]')
            .fill("Texte de la première page");
          await page
            .getByRole("button", { name: "Getting started", exact: true })
            .click();
          await page
            .locator('.doc-editor[contenteditable="true"]')
            .fill("Texte de la deuxième page");
          await page
            .getByText("Brouillon enregistré", { exact: true })
            .waitFor();
          const first = await page.request.get(
            origin + "/api/documents/doc_welcome",
          );
          assert.match(
            JSON.stringify(await first.json()),
            /Texte de la première page/,
          );
          const second = await page.request.get(
            origin + "/api/documents/doc_getting_started",
          );
          assert.match(
            JSON.stringify(await second.json()),
            /Texte de la deuxième page/,
          );
          await page
            .getByRole("button", { name: "Publier", exact: true })
            .click();
          const publishDialog = page.getByRole("dialog", {
            name: "Publier la documentation",
          });
          await publishDialog.getByLabel("Mode d’accès").selectOption("public");
          await publishDialog
            .getByRole("button", { name: "Confirmer et publier", exact: true })
            .click();
          await page
            .getByText("Version publiée à jour", { exact: true })
            .waitFor();
          await mkdir("artifacts", { recursive: true });
          await page.screenshot({ path: "artifacts/workspace-desktop.png" });
        },
      );
      await t.test(
        "panneaux mobiles, recherche vide et absence de débordement à 320 px",
        async () => {
          for (const width of [768, 390, 320]) {
            await page.setViewportSize({ width, height: 1000 });
            assert.ok(
              await page.evaluate(
                () => document.documentElement.scrollWidth <= innerWidth,
              ),
              `Débordement à ${width}px`,
            );
            await page
              .getByRole("button", { name: "Panneau de page", exact: true })
              .click();
            const dialog = page.getByRole("dialog", {
              name: "Panneau de page",
              exact: true,
            });
            await dialog.getByRole("tab", { name: /^Commentaires/ }).click();
            await dialog
              .getByLabel("Votre commentaire", { exact: true })
              .waitFor();
            await dialog.getByRole("tab", { name: "SEO", exact: true }).click();
            await dialog.getByLabel("Titre SEO", { exact: true }).waitFor();
            await dialog.getByRole("tab", { name: "IA", exact: true }).click();
            assert.equal(
              await dialog
                .getByRole("tab", { name: "IA", exact: true })
                .getAttribute("aria-selected"),
              "true",
            );
            await page.keyboard.press("Escape");
          }
          await page
            .getByRole("button", { name: "Documents", exact: true })
            .click();
          const dialog = page.getByRole("dialog", {
            name: "Documents",
            exact: true,
          });
          await dialog
            .getByLabel("Rechercher dans cet espace", { exact: true })
            .fill("introuvable-zzzzz");
          await dialog
            .getByText("Aucun résultat pour « introuvable-zzzzz ».", {
              exact: true,
            })
            .waitFor();
          await dialog
            .getByLabel("Rechercher dans cet espace", { exact: true })
            .fill("");
          await dialog
            .getByRole("button", { name: "Core concepts", exact: true })
            .click();
          assert.equal(await page.getByRole("dialog").count(), 0);
          await page.screenshot({ path: "artifacts/workspace-mobile.png" });
          const audit = await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
            .analyze();
          await writeFile(
            "artifacts/accessibility-mobile.json",
            JSON.stringify(
              { violations: audit.violations, passes: audit.passes.length },
              null,
              2,
            ),
          );
          assert.deepEqual(
            audit.violations.map((v) => ({
              id: v.id,
              nodes: v.nodes.map((n) => n.target),
            })),
            [],
          );
        },
      );
      let readingDocumentId = "";
      await t.test(
        "publication des encadrés et absence de titre répété",
        async () => {
          const title = "Reading guide";
          const created = await page.request.post(origin + "/api/documents", {
            headers: { Origin: origin },
            data: {
              spaceId: "spc_product",
              title,
              locale: "en",
              content: {
                type: "doc",
                content: [
                  {
                    type: "heading",
                    attrs: { level: 1 },
                    content: [{ type: "text", text: title }],
                  },
                  ...["info", "warning", "success"].map((variant) => ({
                    type: "callout",
                    attrs: { variant },
                    content: [
                      {
                        type: "paragraph",
                        content: [
                          {
                            type: "text",
                            text: "Keep a backup before making changes.",
                          },
                        ],
                      },
                    ],
                  })),
                  {
                    type: "taskList",
                    content: [
                      {
                        type: "taskItem",
                        attrs: { checked: false },
                        content: [
                          {
                            type: "paragraph",
                            content: [
                              { type: "text", text: "Review the document" },
                            ],
                          },
                        ],
                      },
                      {
                        type: "taskItem",
                        attrs: { checked: true },
                        content: [
                          {
                            type: "paragraph",
                            content: [{ type: "text", text: "Backup ready" }],
                          },
                          {
                            type: "paragraph",
                            content: [
                              {
                                type: "text",
                                text: "Keep the backup for the next release.",
                              },
                            ],
                          },
                          {
                            type: "taskList",
                            content: [
                              {
                                type: "taskItem",
                                attrs: { checked: false },
                                content: [
                                  {
                                    type: "paragraph",
                                    content: [
                                      { type: "text", text: "Archive report" },
                                    ],
                                  },
                                ],
                              },
                            ],
                          },
                        ],
                      },
                    ],
                  },
                  {
                    type: "heading",
                    attrs: { level: 2 },
                    content: [{ type: "text", text: "Next steps" }],
                  },
                  {
                    type: "paragraph",
                    content: [
                      {
                        type: "text",
                        text: "Read the full documentation before publishing.",
                      },
                    ],
                  },
                ],
              },
            },
          });
          assert.ok(created.ok(), await created.text());
          readingDocumentId = (await created.json()).document.id;
          const published = await page.request.post(
            origin + "/api/spaces/spc_product/publish",
            { headers: { Origin: origin } },
          );
          assert.ok(published.ok());
          await page.goto(origin + "/p/product-docs/reading-guide?lang=en");
          assert.equal(
            await page
              .getByRole("heading", { name: title, exact: true })
              .count(),
            1,
          );
          assert.deepEqual(
            await page.locator(".doc-callout-label").allTextContents(),
            ["Information", "Warning", "Success"],
          );
          assert.equal(
            await page
              .getByRole("checkbox", {
                name: "Review the document",
                exact: true,
              })
              .isChecked(),
            false,
          );
          assert.equal(
            await page
              .getByRole("checkbox", { name: "Backup ready", exact: true })
              .isChecked(),
            true,
          );
          assert.equal(
            await page
              .getByRole("checkbox", { name: "Backup ready", exact: true })
              .isDisabled(),
            true,
          );
          assert.equal(
            await page
              .getByRole("checkbox", { name: "Archive report", exact: true })
              .isChecked(),
            false,
          );
          assert.equal(
            await page
              .getByText("Keep the backup for the next release.", {
                exact: true,
              })
              .count(),
            1,
          );
          const tasks = await page.getByRole("checkbox").evaluateAll((inputs) =>
            inputs.map((input) => ({
              id: input.id,
              labels: (input as HTMLInputElement).labels?.length,
            })),
          );
          assert.equal(new Set(tasks.map((task) => task.id)).size, 3);
          assert.ok(tasks.every((task) => task.labels === 1));
          await page
            .getByRole("navigation", {
              name: "Previous and next pages",
              exact: true,
            })
            .getByRole("link", { name: /^Previous page: / })
            .waitFor();
          assert.equal(
            await page.locator("article").getAttribute("lang"),
            "en",
          );
          const audit = await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
            .analyze();
          assert.deepEqual(
            audit.violations.map((v) => ({
              id: v.id,
              nodes: v.nodes.map((n) => n.target),
            })),
            [],
          );
        },
      );
      await t.test(
        "menu mobile, recherche sans résultat et page de lecture",
        async () => {
          await page.setViewportSize({ width: 390, height: 844 });
          await page.goto(origin + "/p/product-docs/reference?lang=en");
          await page
            .getByRole("button", { name: "Documents", exact: true })
            .click();
          await page
            .locator("#portal-mobile-navigation")
            .getByRole("link", { name: "Getting started", exact: true })
            .waitFor();
          await page.keyboard.press("Escape");
          await page.getByRole("button", { name: "Search", exact: true }).click();
          await page
            .getByLabel("Search the documentation")
            .fill("introuvable-zzzzz");
          await page.getByRole("status").waitFor();
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= window.innerWidth,
            ),
            "Le portail ne doit pas déborder horizontalement.",
          );
          await page.screenshot({
            path: "artifacts/portal-mobile.png",
            fullPage: true,
          });
          assert.equal(
            await page.locator('[contenteditable="true"]').count(),
            0,
          );
        },
      );
      await t.test("Learn : guides détaillés en français et anglais", async () => {
        for (const [locale, title] of [["fr", "Connecter un agent externe"], ["en", "Connect an external agent"]]) {
          await page.goto(origin + "/p/product-docs/learn/connect-an-agent?lang=" + locale);
          await page.getByRole("heading", { name: title, exact: true }).waitFor();
          assert.ok(await page.locator("main ol").count() > 0);
          assert.equal(await page.locator('[contenteditable="true"]').count(), 0);
        }
      });
      await t.test("MCP : création, affichage unique et révocation depuis l’équipe", async () => {
        await page.setViewportSize({ width: 1440, height: 1000 });
        await page.goto(origin + "/team");
        await page.getByLabel("Nom de la connexion").fill("Agent navigateur");
        await page.getByLabel("Compte associé").selectOption({ label: "Administrateur de test (browser@example.org)" });
        await page.getByRole("group", { name: "Espaces autorisés" }).getByRole("checkbox").first().check();
        await page.getByRole("button", { name: "Créer une clé de lecture" }).click();
        const configuration = page.getByLabel("Configuration du client MCP");
        await configuration.waitFor();
        assert.match(await configuration.inputValue(), /Bearer doc_mcp_/);
        await page.reload();
        await page.getByRole("button", { name: "Révoquer Agent navigateur" }).waitFor();
        assert.equal(await page.getByLabel("Configuration du client MCP").count(), 0);
        await page.getByRole("button", { name: "Révoquer Agent navigateur" }).click();
        await page.getByText("Révoquée", { exact: false }).waitFor();
        assert.equal(await page.getByRole("button", { name: "Révoquer Agent navigateur" }).count(), 0);
      });
      await t.test("le sélecteur d’espace regroupe les projets par organisation", async () => {
        const spaceIds: string[] = [];
        for (const name of [
          "example-org/project",
          "other-org/project",
          "Example-Org/second — Documentation",
        ]) {
          const created = await page.request.post(origin + "/api/spaces", {
            headers: { Origin: origin },
            data: { name },
          });
          assert.ok(created.ok());
          spaceIds.push((await created.json()).space.id);
        }

        await page.goto(origin + "/app?space=spc_product");
        const selector = page.getByLabel("Espace de documentation", {
          exact: true,
        });
        assert.ok(
          (await selector.locator(":scope > option").allTextContents()).includes(
            "Product docs",
          ),
        );
        assert.deepEqual(
          await selector.locator("optgroup[label='example-org'] > option").allTextContents(),
          ["project", "second — Documentation"],
        );
        assert.deepEqual(
          await selector.locator("optgroup[label='other-org'] > option").allTextContents(),
          ["project"],
        );
        assert.equal(await selector.locator("optgroup").count(), 2);
        await selector.selectOption(spaceIds[1]);
        await page.waitForURL((url) => url.searchParams.get("space") === spaceIds[1]);
      });
      await t.test(
        "compte lecteur : recherche, navigation et liens directs sans éditeur",
        async () => {
          const created = await page.request.post(origin + "/api/admin/team", {
            headers: { Origin: origin },
            data: {
              email: "reader@example.org",
              name: "Lecteur de test",
              password: "Reader-long-password-123",
              role: "viewer",
            },
          });
          assert.ok(created.ok());
          const reader = await browser.newContext({
            viewport: { width: 1440, height: 1000 },
          });
          try {
            await reader.request.post(origin + "/api/auth/login", {
              headers: { Origin: origin },
              data: {
                email: "reader@example.org",
                password: "Reader-long-password-123",
              },
            });
            const rp = await reader.newPage();
            await rp.goto(
              `${origin}/app?space=spc_product&doc=${readingDocumentId}&lang=en`,
            );
            await rp
              .getByRole("heading", { name: "Reading guide", exact: true })
              .waitFor();
            assert.equal(
              await rp.locator('[contenteditable="true"]').count(),
              0,
            );
            assert.equal(
              await rp
                .getByRole("button", { name: "Publier", exact: true })
                .count(),
              0,
            );
            await rp
              .getByRole("button", { name: "Search", exact: true })
              .click();
            await rp
              .getByLabel("Search the documentation", { exact: true })
              .fill("backup");
            await rp
              .getByRole("region", {
                name: "Search results",
                exact: true,
              })
              .getByRole("link", { name: /Reading guide/ })
              .click();
            assert.equal(
              new URL(rp.url()).searchParams.get("doc"),
              readingDocumentId,
            );
            await rp.screenshot({ path: "artifacts/reader-desktop.png" });
            const selector = rp.getByRole("combobox", { name: "Documentation space" });
            assert.deepEqual(
              await selector.locator("optgroup[label='example-org'] > option").allTextContents(),
              ["project", "second — Documentation"],
            );
          } finally {
            await reader.close();
          }
        },
      );
      assert.deepEqual(errors, []);
    } finally {
      await closeBrowser?.();
      server.kill();
      await new Promise<void>((resolve) => {
        if (server.exitCode !== null) resolve();
        else server.once("exit", () => resolve());
      });
      await rm(directory, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200,
      });
    }
  },
);
