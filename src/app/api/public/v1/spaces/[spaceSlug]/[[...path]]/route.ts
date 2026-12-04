import { getSpace } from "@/lib/store";
import { publicPortalData } from "@/lib/portal";
import { SECTION_IDS, isSection, sectionDocuments } from "@/lib/sections";
import { isValidSlug } from "@/lib/slug";
import { buildTree, flattenTree, documentPath, findByPath } from "@/lib/tree";
import { tipTapToMarkdown } from "@/lib/markdown";
import { highlightPublishedCode } from "@/lib/code-highlights";
import { readingContent, searchExcerpt } from "@/lib/reading";
import { extractText } from "@/lib/tiptap-text";
import { docSection, type DocumentRecord } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store",
};

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers });
}

export function OPTIONS() {
  return new Response(null, {
    status: 204,
    headers: {
      ...headers,
      Allow: "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    },
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ spaceSlug: string; path?: string[] }> },
) {
  const { spaceSlug, path = [] } = await params;
  const notFound = () =>
    json({ error: "Published documentation not found." }, 404);
  if (!isValidSlug(spaceSlug)) return notFound();
  const [section, ...slugs] = path;
  if (
    path.length &&
    (!isSection(section) || !slugs.length || !slugs.every(isValidSlug))
  )
    return notFound();

  const requestUrl = new URL(request.url);
  const query = requestUrl.searchParams.get("q")?.trim();
  const requestedLocale = requestUrl.searchParams.get("lang");
  if (query !== undefined && (path.length || !query || query.length > 200))
    return json(
      { error: "Use q on the space URL with 1 to 200 characters." },
      400,
    );

  const space = await getSpace(spaceSlug);
  if (
    space?.slug !== spaceSlug ||
    !space.publishedSnapshot ||
    space.accessMode !== "public"
  )
    return notFound();
  const locale = requestedLocale ?? (space.defaultLocale || "en");
  if (!space.locales.includes(locale)) return notFound();

  const { documents } = publicPortalData(space, [], locale);
  const portal = new URL(
    `/p/${space.slug}`,
    process.env.DOCUMENTALIST_URL || requestUrl.origin,
  );
  const portalUrl = (pagePath = "") => {
    const url = new URL(portal);
    if (pagePath) url.pathname += `/${pagePath}`;
    url.searchParams.set("lang", locale);
    return url.href;
  };
  function pageMetadata(doc: DocumentRecord, slugs: string[]) {
    const section = docSection(doc);
    const path = `${section}/${slugs.map(encodeURIComponent).join("/")}`;
    return {
      id: doc.id,
      parentId: doc.parentId,
      title: doc.title,
      kind: doc.kind,
      section,
      path,
      url: portalUrl(path),
      href: doc.kind === "link" ? doc.href : null,
      date: doc.date ?? null,
      updatedAt: doc.updatedAt,
    };
  }
  const publication = {
    slug: space.slug,
    name: space.name,
    locale,
    locales: space.locales,
    version: space.versionLabel,
    publishedAt: space.publishedSnapshot.publishedAt,
    url: portalUrl(),
  };

  if (isSection(section)) {
    const doc = findByPath(sectionDocuments(documents, section), slugs);
    if (!doc || doc.kind === "link") return notFound();
    return json({
      space: publication,
      page: {
        ...pageMetadata(doc, slugs),
        markdown: tipTapToMarkdown(doc.content),
        content: doc.content,
        firstHeadingIsPortalTitle:
          readingContent(doc.content, doc.seoTitle || doc.title) !== doc.content,
        ...(requestUrl.searchParams.get("highlight") === "code"
          ? { codeHighlights: highlightPublishedCode(doc.content) }
          : {}),
      },
    });
  }
  const entries = SECTION_IDS.flatMap((tab) => {
    const ordered = flattenTree(buildTree(sectionDocuments(documents, tab)));
    const byId = new Map(ordered.map((doc) => [doc.id, doc]));
    return ordered.map((doc) => ({
      doc,
      metadata: pageMetadata(doc, documentPath(byId, doc.id)),
    }));
  });
  if (query) {
    const needle = query.toLocaleLowerCase();
    const results = entries
      .filter(({ doc }) => doc.kind !== "link")
      .flatMap(({ doc, metadata }) => {
        const titleHit = doc.title.toLocaleLowerCase().includes(needle);
        const body = extractText(doc.content)
          .replace(/\s+/g, " ")
          .toLocaleLowerCase();
        return titleHit || body.includes(needle)
          ? [{ doc, metadata, titleHit }]
          : [];
      })
      .sort((a, b) => Number(b.titleHit) - Number(a.titleHit))
      .slice(0, 50)
      .map(({ doc, metadata }) => ({
        ...metadata,
        excerpt: searchExcerpt(doc.content, query),
      }));
    return json({ space: publication, results });
  }
  return json({
    space: publication,
    pages: entries.map(({ metadata }) => metadata),
  });
}
