import { readingContent } from "./reading";
import { extractHeadings } from "./tiptap-text";
import { SECTION_IDS, sectionDocuments } from "./sections";
import { documentPath } from "./tree";
import {
  docSection,
  type DocumentRecord,
  type Space,
  type TipTapDoc,
  type TipTapNode,
} from "./types";

const markdown = /\.(?:md|mdx|markdown)$/i;
const indexFiles = [
  "README.md",
  "index.md",
  "README.mdx",
  "index.mdx",
  "README.markdown",
  "index.markdown",
];

function decode(path: string) {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function headingIds(doc: DocumentRecord, workspace: boolean) {
  const headings = extractHeadings(doc.content);
  const hasSeparateTitle =
    !workspace &&
    readingContent(doc.content, doc.seoTitle || doc.title) !== doc.content;
  const ids = new Map<string, string>();
  const seen = new Set<string>();
  for (const [index, heading] of headings.entries()) {
    const slug = heading.text
      .toLowerCase()
      .trim()
      .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, "")
      .replace(/ /g, "-");
    let anchor = slug;
    for (let suffix = 1; seen.has(anchor); suffix++)
      anchor = `${slug}-${suffix}`;
    seen.add(anchor);
    ids.set(
      anchor,
      hasSeparateTitle && index === 0
        ? "document-title"
        : `section-${index - Number(hasSeparateTitle)}`,
    );
  }
  return ids;
}

function rewriteNode(
  node: TipTapNode,
  resolve: (href: string) => string,
  workspace: boolean,
): TipTapNode {
  return {
    ...node,
    ...(node.marks
      ? {
          marks: node.marks.map((mark) => {
            const href = mark.attrs?.href;
            if (mark.type !== "link" || typeof href !== "string") return mark;
            const resolved = resolve(href);
            const sameTab =
              workspace &&
              (resolved.startsWith("#") || resolved.startsWith("/app?"));
            return resolved === href && !sameTab
              ? mark
              : {
                  ...mark,
                  attrs: {
                    ...mark.attrs,
                    href: resolved,
                    ...(sameTab ? { target: "_self" } : {}),
                  },
                };
          }),
        }
      : {}),
    ...(node.content
      ? {
          content: node.content.map((child) =>
            rewriteNode(child, resolve, workspace),
          ),
        }
      : {}),
  };
}

/** Project links for the current reader, using only documents visible to that reader. */
export function githubDocumentLinks(
  space: Pick<Space, "id" | "slug" | "importSource">,
  documents: DocumentRecord[],
  mode: "portal" | "viewer" | "editor" = "portal",
) {
  const source = space.importSource;
  const repository = source?.repository
    .trim()
    .replace(/^https?:\/\/github\.com\//i, "")
    .replace(/\/$/, "")
    .replace(/\.git$/i, "");
  if (
    source?.provider !== "github" ||
    !repository ||
    !/^[\w.-]+\/[\w.-]+$/.test(repository)
  )
    return (doc: DocumentRecord, content = doc.content) => content;

  const branch = source.branch || "main";
  const repoRoot = `https://github.com/${repository}`;
  const encodedBranch = branch.split("/").map(encodeURIComponent).join("/");
  const blobRoot = `${repoRoot}/blob/${encodedBranch}/`;
  const repoPath = `/${repository}`;
  const pageKey = (doc: DocumentRecord) => `${doc.locale}:${doc.sourcePath}`;
  const bySource = new Map(
    documents
      .filter(
        (doc) =>
          doc.spaceId === space.id &&
          doc.kind === "page" &&
          doc.sourcePath &&
          markdown.test(doc.sourcePath) &&
          !doc.translationOf,
      )
      .map((doc) => [pageKey(doc), doc]),
  );
  const bySection = new Map(
    SECTION_IDS.map((section) => [
      section,
      new Map(sectionDocuments(documents, section).map((doc) => [doc.id, doc])),
    ]),
  );
  const anchors = new Map<string, Map<string, string>>();

  function fragment(doc: DocumentRecord, hash: string) {
    if (!hash) return "";
    let ids = anchors.get(doc.id);
    if (!ids) {
      ids = headingIds(doc, mode === "editor");
      anchors.set(doc.id, ids);
    }
    const match = ids.get(decode(hash.slice(1)));
    return match ? `#${match}` : hash;
  }

  function destination(doc: DocumentRecord) {
    const lang = doc.locale;
    if (mode !== "portal")
      return `/app?${new URLSearchParams({ space: space.id, doc: doc.id, lang })}`;
    const section = docSection(doc);
    const slugs = documentPath(bySection.get(section)!, doc.id)
      .map(encodeURIComponent)
      .join("/");
    return `/p/${encodeURIComponent(space.slug)}/${section}/${slugs}?${new URLSearchParams({ lang })}`;
  }

  return (doc: DocumentRecord, content: TipTapDoc = doc.content): TipTapDoc => {
    if (!doc.sourcePath || bySource.get(pageKey(doc))?.id !== doc.id)
      return content;
    const sourceFile = new URL(
      doc.sourcePath.split("/").map(encodeURIComponent).join("/"),
      blobRoot,
    );
    const resolve = (href: string) => {
      const link = href
        .trim()
        .replace(/^<([^>]+)>(?:\s+["'].*["'])?$/, "$1")
        .replace(/^(\S+)\s+(?:"[^"]*"|'[^']*')$/, "$1");
      if (!link) return href;
      if (link.startsWith("#")) return fragment(doc, link);
      const absolute = /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(link);
      let url: URL;
      try {
        url =
          link.startsWith("/") && !absolute
            ? new URL(link.slice(1), blobRoot)
            : new URL(link, sourceFile);
      } catch {
        return href;
      }

      const host = url.hostname;
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.port
      )
        return href;
      const path = decode(url.pathname);
      if (
        path.slice(0, repoPath.length + 1).toLowerCase() !==
        `${repoPath.toLowerCase()}/`
      )
        return href;
      const repoRelative = path.slice(repoPath.length);
      const rawRef = `/refs/heads/${branch}/`;
      const ref =
        host === "raw.githubusercontent.com"
          ? repoRelative.startsWith(rawRef)
            ? rawRef
            : `/${branch}/`
          : host === "github.com" &&
              /^\/(?:blob|tree)\//.test(path.slice(repoPath.length))
            ? `/${path.split("/")[3]}/${branch}/`
            : null;
      if (
        !ref ||
        (!repoRelative.startsWith(ref) && repoRelative !== ref.slice(0, -1))
      )
        return href;
      const file = repoRelative.slice(ref.length);
      const directory = file.replace(/\/$/, "");
      const candidates = markdown.test(file)
        ? [file]
        : indexFiles.map((name) => (directory ? `${directory}/${name}` : name));
      const target = candidates
        .map((candidate) => bySource.get(`${doc.locale}:${candidate}`))
        .find(Boolean);
      return target
        ? `${target.id === doc.id && url.hash ? "" : destination(target)}${fragment(target, url.hash)}`
        : absolute
          ? href
          : url.href;
    };
    return {
      ...content,
      content: content.content?.map((node) =>
        rewriteNode(node, resolve, mode === "editor"),
      ),
    };
  };
}
