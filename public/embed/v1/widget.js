(() => {
  const assetUrl = new URL(document.currentScript.src);
  const elementName = "documentalist-docs";
  if (customElements.get(elementName)) return;

  const messages = {
    fr: {
      docs: "Documentation",
      page: "Page",
      search: "Rechercher dans la documentation",
      submit: "Rechercher",
      open: "Ouvrir le portail",
      loading: "Chargement…",
      searching: "Recherche en cours…",
      unavailable: "Documentation indisponible.",
      pageError: "Impossible de charger cette page.",
      searchError: "La recherche a échoué.",
      empty: "Aucune page publiée dans cette langue.",
      noResults: "Aucun résultat.",
      results: "Résultats affichés",
    },
    en: {
      docs: "Documentation",
      page: "Page",
      search: "Search the documentation",
      submit: "Search",
      open: "Open the portal",
      loading: "Loading…",
      searching: "Searching…",
      unavailable: "Documentation unavailable.",
      pageError: "Unable to load this page.",
      searchError: "Search failed.",
      empty: "No pages are published in this language.",
      noResults: "No results.",
      results: "Results shown",
    },
  };
  const tags = {
    paragraph: "p",
    bulletList: "ul",
    orderedList: "ol",
    listItem: "li",
    taskList: "ul",
    taskItem: "li",
    blockquote: "blockquote",
    hardBreak: "br",
    horizontalRule: "hr",
    table: "table",
    tableRow: "tr",
    tableCell: "td",
    tableHeader: "th",
    callout: "aside",
  };
  const marks = {
    bold: "strong",
    italic: "em",
    code: "code",
    strike: "s",
    underline: "u",
  };
  const sections = { learn: "Learn", reference: "Reference", blog: "Blog" };

  function element(tag, label) {
    const node = document.createElement(tag);
    if (label !== undefined) node.textContent = label;
    return node;
  }

  function safeUrl(value, base, protocols) {
    if (typeof value !== "string" || !value.trim()) return null;
    try {
      const url = new URL(value, base);
      return protocols.includes(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  }

  function renderNode(node, base, codeHighlights, path) {
    if (node.type === "text") {
      let text = document.createTextNode(node.text ?? "");
      for (const mark of node.marks ?? []) {
        const href =
          mark.type === "link" &&
          safeUrl(mark.attrs?.href, base, ["http:", "https:", "mailto:"]);
        const tag = href
          ? "a"
          : Object.hasOwn(marks, mark.type) && marks[mark.type];
        if (!tag) continue;
        const wrapped = element(tag);
        if (href) {
          wrapped.href = href;
          wrapped.rel = "noopener noreferrer";
        }
        wrapped.append(text);
        text = wrapped;
      }
      return text;
    }
    if (node.type === "image") {
      const src = safeUrl(node.attrs?.src, base, ["http:", "https:"]);
      if (!src) return document.createDocumentFragment();
      const image = element("img");
      image.alt = String(node.attrs?.alt ?? "");
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";
      image.src = src;
      return image;
    }

    const heading = Math.max(
      3,
      Math.min(6, (Number(node.attrs?.level) || 1) + 1),
    );
    const tag =
      node.type === "heading"
        ? `h${Math.trunc(heading)}`
        : node.type === "codeBlock"
          ? "pre"
          : Object.hasOwn(tags, node.type)
            ? tags[node.type]
            : "div";
    const block = element(tag);
    const children = (node.content ?? []).map((child, index) =>
      renderNode(child, base, codeHighlights, `${path}.${index}`),
    );
    if (tag === "pre") {
      const code = element("code");
      const segments = codeHighlights?.[path];
      if (segments) {
        for (const [text, scopes] of segments) {
          if (scopes.length) {
            const span = element("span", text);
            span.classList.add(...scopes);
            code.append(span);
          } else {
            code.append(text);
          }
        }
      } else {
        code.append(...children);
      }
      block.tabIndex = 0;
      block.append(code);
    } else {
      block.append(...children);
    }
    if (node.type === "taskItem") {
      const check = element("input");
      check.type = "checkbox";
      check.checked = Boolean(node.attrs?.checked);
      check.disabled = true;
      check.setAttribute("aria-label", block.textContent.trim());
      block.prepend(check);
    }
    return block;
  }

  function language(locale) {
    return locale.toLowerCase().split("-")[0] === "en" ? "en" : "fr";
  }

  class DocumentalistDocs extends HTMLElement {
    connectedCallback() {
      const controller = new AbortController();
      this.connection = controller;
      this.show(controller.signal).catch(() => {
        if (!controller.signal.aborted) {
          this.status.textContent = this.t.unavailable;
        }
      });
    }

    disconnectedCallback() {
      this.connection.abort();
      this.pageRequest?.abort();
      this.searchRequest?.abort();
    }

    async read(url, signal) {
      const response = await fetch(url, { credentials: "omit", signal });
      if (!response.ok)
        throw new Error(`Documentalist HTTP ${response.status}`);
      return response.json();
    }

    async show(signal) {
      const slug = this.getAttribute("space") ?? "";
      const locale = this.getAttribute("lang");
      const endpoint = new URL(
        `/api/public/v1/spaces/${encodeURIComponent(slug)}`,
        assetUrl,
      );
      if (locale) endpoint.searchParams.set("lang", locale);
      let uiLanguage = language(
        locale || document.documentElement.lang || "en",
      );
      this.t = messages[uiLanguage];
      const root = this.shadowRoot ?? this.attachShadow({ mode: "open" });
      const stylesheet = element("link");
      stylesheet.rel = "stylesheet";
      stylesheet.href = new URL("widget.css", assetUrl).href;
      const shell = element("section");
      shell.lang = uiLanguage;
      const header = element("header");
      const title = element("h2", this.t.docs);
      const portalLink = element("a", this.t.open);
      portalLink.href = new URL(
        `/p/${encodeURIComponent(slug)}${endpoint.search}`,
        assetUrl,
      ).href;
      header.append(title, portalLink);
      this.status = element("p", this.t.loading);
      this.status.setAttribute("role", "status");
      shell.append(header, this.status);
      root.replaceChildren(stylesheet, shell);

      const { space, pages } = await this.read(endpoint, signal);
      if (signal.aborted) return;
      uiLanguage = language(space.locale);
      this.t = messages[uiLanguage];
      shell.lang = uiLanguage;
      title.textContent = space.name;
      portalLink.href = space.url;
      portalLink.textContent = this.t.open;
      if (!pages.length) {
        this.status.textContent = this.t.empty;
        return;
      }

      const controls = element("div");
      controls.className = "controls";
      const navigation = element("label", this.t.page);
      const select = element("select");
      navigation.append(select);
      for (const [section, label] of Object.entries(sections)) {
        const group = element("optgroup");
        group.label = label;
        for (const page of pages.filter(
          (page) => page.section === section && page.kind !== "link",
        )) {
          const option = element(
            "option",
            `${"  ".repeat(page.path.split("/").length - 2)}${page.title}`,
          );
          option.value = page.path;
          group.append(option);
        }
        if (group.children.length) select.append(group);
      }
      const search = element("form");
      search.setAttribute("role", "search");
      const searchLabel = element("label", this.t.search);
      const input = element("input");
      input.type = "search";
      input.maxLength = 200;
      input.required = true;
      searchLabel.append(input);
      const submit = element("button", this.t.submit);
      search.append(searchLabel, submit);
      controls.append(navigation, search);

      const results = element("ul");
      results.className = "results";
      const searchStatus = element("p");
      searchStatus.setAttribute("role", "status");
      const article = element("article");
      article.lang = space.locale;
      this.status.before(controls, searchStatus, results);
      shell.append(article);

      const entries = new Map(pages.map((page) => [page.path, page]));
      let activePath = "";
      const showPage = async (path, focus = false) => {
        const entry = entries.get(path);
        this.pageRequest?.abort();
        if (!entry || entry.kind === "link") {
          this.status.textContent = this.t.pageError;
          select.value = activePath;
          return;
        }
        if (path === activePath) {
          this.status.textContent = "";
          select.value = activePath;
          if (focus) article.querySelector("h2")?.focus();
          return;
        }
        const controller = new AbortController();
        this.pageRequest = controller;
        this.status.textContent = this.t.loading;
        const url = new URL(endpoint);
        url.pathname += `/${path}`;
        url.searchParams.set("highlight", "code");
        try {
          const { page } = await this.read(url, controller.signal);
          if (controller.signal.aborted) return;
          const heading = element("h2", page.title);
          heading.tabIndex = -1;
          const blocks = page.content.content ?? [];
          const rendered = blocks.map((block, index) =>
            renderNode(block, page.url, page.codeHighlights, String(index)),
          );
          if (
            blocks[0]?.type === "heading" &&
            Number(blocks[0].attrs?.level) === 1 &&
            rendered[0].textContent.trim().toLowerCase() ===
              page.title.trim().toLowerCase()
          ) {
            rendered.shift();
          }
          article.replaceChildren(heading, ...rendered);
          activePath = path;
          select.value = path;
          portalLink.href = page.url;
          this.status.textContent = "";
          if (focus) heading.focus();
        } catch {
          if (controller.signal.aborted) return;
          select.value = activePath;
          this.status.textContent = this.t.pageError;
        }
      };
      select.addEventListener("change", () => void showPage(select.value));
      input.addEventListener("input", () => {
        this.searchRequest?.abort();
        searchStatus.textContent = "";
        results.replaceChildren();
      });
      search.addEventListener("submit", async (event) => {
        event.preventDefault();
        const query = input.value.trim();
        if (!query) return;
        this.searchRequest?.abort();
        const controller = new AbortController();
        this.searchRequest = controller;
        searchStatus.textContent = this.t.searching;
        results.replaceChildren();
        const url = new URL(endpoint);
        url.searchParams.set("q", query);
        try {
          const { results: hits } = await this.read(url, controller.signal);
          if (controller.signal.aborted) return;
          searchStatus.textContent = hits.length
            ? `${this.t.results} (${hits.length})`
            : this.t.noResults;
          for (const hit of hits) {
            const result = element("li");
            const button = element("button", hit.title);
            button.type = "button";
            button.addEventListener(
              "click",
              () => void showPage(hit.path, true),
            );
            result.append(button);
            if (hit.excerpt) result.append(element("p", hit.excerpt));
            results.append(result);
          }
        } catch {
          if (!controller.signal.aborted)
            searchStatus.textContent = this.t.searchError;
        }
      });
      const initialPage =
        this.getAttribute("page") ||
        pages.find((page) => page.kind === "page")?.path ||
        select.value;
      if (initialPage) await showPage(initialPage);
      else this.status.textContent = this.t.empty;
    }
  }

  customElements.define(elementName, DocumentalistDocs);
})();
