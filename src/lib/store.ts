import { promises as fs } from "fs";
import path from "path";
import { nanoid } from "nanoid";
import { fetchGithubMarkdownFiles } from "./github";
import {
  buildLinkOrderMap,
  compareImportEntries,
  folderSortKey,
  frontmatterOrder,
  numericPrefixOrder,
  sortImportFiles,
  type ImportOrderEntry,
} from "./import-order";
import { dispatchPublishHooks, importOpenApiAsMarkdown } from "./integrations";
import { parseMarkdown, repairTipTapDoc } from "./markdown";
import { migrateStore } from "./migrate";
import { gitlabFiles, notionFiles } from "./remote-imports";
import { createSeedStore } from "./seed";
import { blogDate, cleanRoot, ownsFile } from "./sections";
import { uniqueSlug, slugify } from "./slug";
import { emptyDoc } from "./tiptap-text";
import { database, encrypt, decrypt, dataDirectory } from "./database";
import { hashPassword, tokenDigest } from "./auth";
import { SECRET_MASK, mergeSecrets } from "./secrets";
import {
  GitHubReadOnlyDocumentError,
  isGitHubImportedDocument,
} from "./document-access";
import {
  spacePatchSchema,
  documentPatchSchema,
  validateDocumentTree,
} from "./validation";
import { docSection } from "./types";
import type {
  Comment,
  DocSection,
  DocumentKind,
  DocumentRecord,
  Integration,
  IntegrationProvider,
  LlmSettings,
  MarkdownFormat,
  Organization,
  Revision,
  Snippet,
  Space,
  SpaceImportSource,
  StoreData,
  Template,
  TipTapDoc,
  Variable,
} from "./types";

const DATA_DIR = dataDirectory;
const STORE_PATH = path.join(DATA_DIR, "store.json");

const shared = globalThis as typeof globalThis & {
  documentalistWrites?: Promise<void>;
};
const revisions = new WeakMap<StoreData, number>();

function assertDocumentEditable(data: StoreData, document: DocumentRecord) {
  const space = data.spaces.find(
    (candidate) => candidate.id === document.spaceId,
  );
  if (space && isGitHubImportedDocument(space, document)) {
    throw new GitHubReadOnlyDocumentError();
  }
}

function documentDescendants(data: StoreData, id: string): DocumentRecord[] {
  const result: DocumentRecord[] = [];
  const pending = [id];
  const seen = new Set<string>();
  while (pending.length) {
    const current = pending.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    const document = data.documents.find(
      (candidate) => candidate.id === current,
    );
    if (document) result.push(document);
    for (const child of data.documents) {
      if (child.parentId === current) pending.push(child.id);
    }
  }
  return result;
}

function assertNoGitHubImportedDocuments(
  data: StoreData,
  documents: DocumentRecord[],
) {
  for (const document of documents) assertDocumentEditable(data, document);
}

async function ensureStore(): Promise<StoreData> {
  const db = database();
  let row = db
    .prepare("SELECT revision,payload FROM state WHERE id=1")
    .get() as { revision: number; payload: string } | undefined;
  if (!row) {
    let legacy: string | undefined;
    try {
      legacy = await fs.readFile(STORE_PATH, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    // A corrupt legacy file is reported; it is never silently replaced by demo data.
    const initial = legacy
      ? (JSON.parse(legacy) as StoreData)
      : createSeedStore();
    migrateStore(initial);
    for (const s of initial.spaces)
      if (s.accessPassword && !s.accessPassword.startsWith("scrypt:"))
        s.accessPassword = hashPassword(s.accessPassword);
    const payload = encrypt(JSON.stringify(initial));
    db.prepare("INSERT OR IGNORE INTO state VALUES (1,0,?)").run(payload);
    if (legacy) {
      await fs.writeFile(
        path.join(DATA_DIR, "legacy-backup.enc"),
        encrypt(legacy),
        { mode: 0o600 },
      );
      await fs.unlink(STORE_PATH).catch((error) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
    row = db.prepare("SELECT revision,payload FROM state WHERE id=1").get() as {
      revision: number;
      payload: string;
    };
  }
  const data = JSON.parse(decrypt(row.payload)) as StoreData;
  revisions.set(data, row.revision);
  return data;
}

async function persist(data: StoreData): Promise<void> {
  validateDocumentTree(data.documents, data.spaces);
  const db = database();
  const version = revisions.get(data);
  db.transaction(() => {
    const row = db
      .prepare("SELECT revision,payload FROM state WHERE id=1")
      .get() as { revision: number; payload: string };
    if (version !== row.revision)
      throw new Error("Conflit d’écriture : rechargez avant de réessayer.");
    db.prepare(
      "INSERT OR IGNORE INTO state_backups(revision,payload) VALUES (?,?)",
    ).run(row.revision, row.payload);
    db.prepare("UPDATE state SET payload=?,revision=revision+1 WHERE id=1").run(
      encrypt(JSON.stringify(data)),
    );
    db.prepare("DELETE FROM state_backups WHERE revision < ?").run(
      row.revision - 19,
    );
  })();
  revisions.set(data, (version ?? 0) + 1);
}

function enqueue<T>(fn: (data: StoreData) => Promise<T> | T): Promise<T> {
  const run = (shared.documentalistWrites ?? Promise.resolve()).then(
    async () => {
      const data = await ensureStore();
      return fn(data);
    },
  );
  shared.documentalistWrites = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function newSpaceFields(
  partial: Partial<Space> & Pick<Space, "id" | "orgId" | "name" | "slug">,
): Space {
  const versionGroupId = partial.versionGroupId ?? `vg_${partial.id}`;
  return {
    description: "",
    accessMode: "public",
    allowedEmails: [],
    isPublic: false,
    accentColor: "#1F425B",
    accessPassword: null,
    customCss: "",
    versionGroupId,
    versionLabel: "current",
    isMainVersion: true,
    defaultLocale: "en",
    locales: ["en", "fr"],
    publishedAt: null,
    publishedSnapshot: null,
    llm: null,
    importSource: null,
    ...partial,
  };
}

export async function readStore(): Promise<StoreData> {
  return enqueue(async (data) => {
    const before = JSON.stringify(data);
    const migrated = migrateStore(data);
    if (JSON.stringify(migrated) !== before) {
      await persist(migrated);
    }
    return structuredClone(migrated);
  });
}

export async function listSpaces(): Promise<Space[]> {
  const data = await readStore();
  return data.spaces;
}

export async function getSpace(idOrSlug: string): Promise<Space | undefined> {
  const data = await readStore();
  return data.spaces.find((s) => s.id === idOrSlug || s.slug === idOrSlug);
}

export async function createSpace(input: {
  name: string;
  description?: string;
  defaultLocale?: string;
  locales?: string[];
}): Promise<Space> {
  return enqueue(async (data) => {
    migrateStore(data);
    const id = `spc_${nanoid(8)}`;
    const slug = uniqueSlug(
      input.name,
      data.spaces.map((s) => s.slug),
    );
    const locale = input.defaultLocale ?? "en";
    const space = newSpaceFields({
      id,
      orgId: data.organization.id,
      name: input.name,
      slug,
      description: input.description ?? "",
      defaultLocale: locale,
      locales:
        input.locales ?? [locale, "fr"].filter((v, i, a) => a.indexOf(v) === i),
    });
    data.spaces.push(space);
    data.documents.push({
      id: `doc_${nanoid(8)}`,
      spaceId: space.id,
      parentId: null,
      title: "Welcome",
      slug: "welcome",
      kind: "page",
      href: null,
      content: emptyDoc(),
      position: 0,
      hidden: false,
      tags: [],
      locale,
      translationOf: null,
      sourcePath: null,
      markdownFormat: null,
      seoTitle: null,
      seoDescription: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await persist(data);
    return structuredClone(space);
  });
}

export async function updateSpace(
  id: string,
  patch: Partial<
    Pick<
      Space,
      | "name"
      | "description"
      | "accessMode"
      | "isPublic"
      | "accentColor"
      | "accessPassword"
      | "customCss"
      | "defaultLocale"
      | "locales"
      | "versionLabel"
      | "llm"
      | "importSource"
    >
  >,
): Promise<Space | undefined> {
  return enqueue(async (data) => {
    const space = data.spaces.find((s) => s.id === id);
    if (!space) return undefined;
    migrateStore(data);
    patch = spacePatchSchema.parse(patch);
    const nextAccessPassword =
      patch.accessPassword === undefined || patch.accessPassword === SECRET_MASK
        ? space.accessPassword
        : patch.accessPassword;
    if (!patch.accessMode && patch.accessPassword) {
      patch.accessMode = "password";
    } else if (!patch.accessMode && patch.isPublic === true) {
      patch.accessMode = nextAccessPassword ? "password" : "public";
    }
    if (patch.accessPassword === SECRET_MASK) delete patch.accessPassword;
    else if (patch.accessPassword)
      patch.accessPassword = hashPassword(patch.accessPassword);
    if (patch.llm)
      patch.llm = mergeSecrets(space.llm ?? data.organization.llm, patch.llm);
    Object.assign(space, patch);
    if (patch.accessMode) space.isPublic = patch.accessMode === "public";
    if (patch.defaultLocale && !space.locales.includes(patch.defaultLocale)) {
      space.locales = [...space.locales, patch.defaultLocale];
    }
    await persist(data);
    return structuredClone(space);
  });
}

export async function updateSpaceAllowedEmail(
  id: string,
  email: string,
  allowed: boolean,
  expiresOn?: string | null,
  requireExisting = false,
): Promise<Space | undefined> {
  return enqueue(async (data) => {
    const space = data.spaces.find((candidate) => candidate.id === id);
    if (!space) return undefined;
    migrateStore(data);
    const normalized = email.trim().toLowerCase();
    if (requireExisting && !space.allowedEmails.includes(normalized))
      throw new Error("Cette invitation n’existe plus.");
    if (allowed && space.accessMode !== "magic_link")
      throw new Error(
        "Choisissez d’abord le mode « lien magique » dans les réglages de cet espace.",
      );
    if (
      allowed &&
      !space.allowedEmails.includes(normalized) &&
      space.allowedEmails.length >= 500
    )
      throw new Error(
        "Un espace ne peut pas contenir plus de 500 invitations.",
      );
    space.allowedEmails = allowed
      ? [...new Set([...space.allowedEmails, normalized])]
      : space.allowedEmails.filter((entry) => entry !== normalized);
    if (!allowed || expiresOn !== undefined) {
      const expirations = { ...space.allowedEmailExpirations };
      if (!allowed || expiresOn === null) delete expirations[normalized];
      else if (expiresOn !== undefined) expirations[normalized] = expiresOn;
      space.allowedEmailExpirations = expirations;
    }
    await persist(data);
    return structuredClone(space);
  });
}

export async function updateOrganization(
  patch: Partial<Pick<Organization, "name" | "llm">>,
): Promise<Organization> {
  return enqueue(async (data) => {
    migrateStore(data);
    if (patch.name !== undefined) data.organization.name = patch.name;
    if (patch.llm !== undefined) {
      data.organization.llm = mergeSecrets(data.organization.llm, patch.llm);
    }
    await persist(data);
    return structuredClone(data.organization);
  });
}

export function resolveLlmSettings(
  data: StoreData,
  spaceId?: string,
): LlmSettings {
  migrateStore(data);
  const org = data.organization.llm;
  if (!spaceId) return org;
  const space = data.spaces.find((s) => s.id === spaceId);
  if (space?.llm && (space.llm.enabled || space.llm.provider)) {
    return {
      ...org,
      ...space.llm,
      enabled: space.llm.enabled ?? org.enabled,
    };
  }
  return org;
}

export async function listDocuments(
  spaceId: string,
): Promise<DocumentRecord[]> {
  const data = await readStore();
  return data.documents.filter((d) => d.spaceId === spaceId);
}

export async function getDocument(
  id: string,
): Promise<DocumentRecord | undefined> {
  const data = await readStore();
  return data.documents.find((d) => d.id === id);
}

export async function createDocument(input: {
  spaceId: string;
  title: string;
  parentId?: string | null;
  kind?: DocumentKind;
  content?: TipTapDoc;
  href?: string | null;
  locale?: string;
  translationOf?: string | null;
  sourcePath?: string | null;
  markdownFormat?: MarkdownFormat | null;
  tags?: string[];
  seoTitle?: string | null;
  seoDescription?: string | null;
  section?: DocSection;
}): Promise<DocumentRecord> {
  return enqueue(async (data) => {
    migrateStore(data);
    const space = data.spaces.find((s) => s.id === input.spaceId);
    const locale = input.locale ?? space?.defaultLocale ?? "en";
    const parent = input.parentId
      ? data.documents.find((d) => d.id === input.parentId)
      : undefined;
    const section = parent
      ? docSection(parent)
      : (input.section ?? "reference");
    const siblings = data.documents.filter(
      (d) =>
        d.spaceId === input.spaceId &&
        d.parentId === (input.parentId ?? null) &&
        d.locale === locale,
    );
    const slug = uniqueSlug(
      input.title,
      siblings.map((d) => d.slug),
    );
    const maxPos = siblings.reduce((m, d) => Math.max(m, d.position), -1);
    const doc: DocumentRecord = {
      id: `doc_${nanoid(8)}`,
      spaceId: input.spaceId,
      parentId: input.parentId ?? null,
      title: input.title,
      slug,
      kind: input.kind ?? "page",
      href: input.href ?? null,
      content: input.content ?? emptyDoc(),
      position: maxPos + 1,
      hidden: false,
      tags: input.tags ?? [],
      locale,
      translationOf: input.translationOf ?? null,
      sourcePath: input.sourcePath ?? null,
      section,
      date: section === "blog" ? new Date().toISOString().slice(0, 10) : null,
      markdownFormat: input.markdownFormat ?? null,
      seoTitle: input.seoTitle ?? null,
      seoDescription: input.seoDescription ?? null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    data.documents.push(doc);
    await persist(data);
    return structuredClone(doc);
  });
}

export async function updateDocument(
  id: string,
  patch: Partial<
    Pick<
      DocumentRecord,
      | "title"
      | "slug"
      | "kind"
      | "href"
      | "content"
      | "parentId"
      | "position"
      | "hidden"
      | "tags"
      | "locale"
      | "translationOf"
      | "section"
      | "date"
      | "markdownFormat"
      | "seoTitle"
      | "seoDescription"
    >
  >,
  options?: { revision?: boolean; expectedUpdatedAt?: string },
): Promise<DocumentRecord | undefined> {
  return enqueue(async (data) => {
    migrateStore(data);
    const doc = data.documents.find((d) => d.id === id);
    if (!doc) return undefined;
    assertDocumentEditable(data, doc);
    if (
      options?.expectedUpdatedAt &&
      options.expectedUpdatedAt !== doc.updatedAt
    )
      throw new Error(
        "Conflit : ce document a été modifié par une autre personne. Rechargez-le avant de réessayer.",
      );
    patch = documentPatchSchema.parse(patch);
    if (
      patch.parentId !== undefined ||
      (patch.section !== undefined && patch.section !== docSection(doc))
    ) {
      assertNoGitHubImportedDocuments(data, documentDescendants(data, doc.id));
    }

    if (options?.revision && patch.content) {
      const rev: Revision = {
        id: `rev_${nanoid(8)}`,
        documentId: doc.id,
        title: doc.title,
        content: structuredClone(doc.content),
        createdAt: new Date().toISOString(),
      };
      data.revisions.unshift(rev);
      const mine = data.revisions
        .filter((r) => r.documentId === doc.id)
        .slice(0, 30);
      const others = data.revisions.filter((r) => r.documentId !== doc.id);
      data.revisions = [...mine, ...others];
    }

    const previousSection = docSection(doc);
    Object.assign(doc, patch);
    if (!Array.isArray(doc.tags)) doc.tags = [];
    if (patch.parentId !== undefined && doc.parentId) {
      const parent = data.documents.find((d) => d.id === doc.parentId);
      if (parent) setSection(data, doc.id, docSection(parent));
    } else if (patch.section && patch.section !== previousSection) {
      // Moving a page to another tab takes its subtree along.
      const parent = doc.parentId
        ? data.documents.find((d) => d.id === doc.parentId)
        : undefined;
      if (parent && docSection(parent) !== patch.section) doc.parentId = null;
      setSection(data, doc.id, patch.section);
    }
    doc.updatedAt = new Date(
      Math.max(Date.now(), Date.parse(doc.updatedAt) + 1),
    ).toISOString();
    await persist(data);
    return structuredClone(doc);
  });
}

export async function reorderDocuments(
  spaceId: string,
  orderedIds: string[],
  parentId: string | null,
): Promise<DocumentRecord[]> {
  return enqueue(async (data) => {
    migrateStore(data);
    const space = data.spaces.find((candidate) => candidate.id === spaceId);
    if (space?.importSource?.provider === "github") {
      const ids = [...new Set(orderedIds)];
      if (ids.length !== orderedIds.length) {
        throw new Error("Chaque document ne peut apparaître qu’une fois.");
      }
      const ordered = ids.map((id) =>
        data.documents.find((doc) => doc.id === id && doc.spaceId === spaceId),
      );
      if (ordered.some((doc) => !doc)) {
        throw new Error("Un des documents à déplacer est introuvable.");
      }
      const orderedDocs = ordered as DocumentRecord[];
      if (orderedDocs.some((doc) => isGitHubImportedDocument(space, doc))) {
        throw new GitHubReadOnlyDocumentError();
      }
      if (orderedDocs.length === 0) {
        return structuredClone(
          data.documents.filter((doc) => doc.spaceId === spaceId),
        );
      }

      const locale = orderedDocs[0].locale;
      if (orderedDocs.some((doc) => doc.locale !== locale)) {
        throw new Error(
          "Les documents déplacés doivent être dans la même langue.",
        );
      }
      const parent = parentId
        ? data.documents.find(
            (doc) => doc.id === parentId && doc.spaceId === spaceId,
          )
        : undefined;
      if (parentId && !parent) {
        throw new Error("La destination du déplacement est introuvable.");
      }
      if (parent && parent.locale !== locale) {
        throw new Error("La destination doit être dans la même langue.");
      }
      const section = parent ? docSection(parent) : docSection(orderedDocs[0]);
      if (orderedDocs.some((doc) => docSection(doc) !== section)) {
        throw new Error(
          "Les documents déplacés doivent rester dans le même onglet.",
        );
      }
      const movingDocs = orderedDocs.filter((doc) => doc.parentId !== parentId);
      if (movingDocs.length > 1) {
        throw new Error("Un seul document peut être déplacé à la fois.");
      }
      for (const moving of movingDocs) {
        assertNoGitHubImportedDocuments(
          data,
          documentDescendants(data, moving.id),
        );
      }

      const expectedLocalIds = data.documents
        .filter(
          (doc) =>
            doc.spaceId === spaceId &&
            doc.parentId === parentId &&
            doc.locale === locale &&
            docSection(doc) === section &&
            !isGitHubImportedDocument(space, doc),
        )
        .map((doc) => doc.id);
      const expectedIds = new Set([
        ...expectedLocalIds,
        ...movingDocs.map((doc) => doc.id),
      ]);
      if (
        expectedIds.size !== orderedDocs.length ||
        orderedDocs.some((doc) => !expectedIds.has(doc.id))
      ) {
        throw new Error(
          "La liste des pages locales à déplacer est incomplète.",
        );
      }

      const importedSiblings = data.documents.filter(
        (doc) =>
          doc.spaceId === spaceId &&
          doc.parentId === parentId &&
          doc.locale === locale &&
          docSection(doc) === section &&
          isGitHubImportedDocument(space, doc),
      );
      const firstLocalPosition =
        importedSiblings.reduce((max, doc) => Math.max(max, doc.position), -1) +
        1;
      orderedDocs.forEach((doc, index) => {
        doc.parentId = parentId;
        doc.position = firstLocalPosition + index;
        doc.updatedAt = new Date().toISOString();
        if (parent) setSection(data, doc.id, section);
      });
      await persist(data);
      return structuredClone(
        data.documents.filter((doc) => doc.spaceId === spaceId),
      );
    }

    orderedIds.forEach((id, index) => {
      const doc = data.documents.find(
        (d) => d.id === id && d.spaceId === spaceId,
      );
      if (!doc) return;
      doc.parentId = parentId;
      doc.position = index;
      doc.updatedAt = new Date().toISOString();
      const parent = parentId
        ? data.documents.find((d) => d.id === parentId)
        : undefined;
      if (parent) setSection(data, doc.id, docSection(parent));
    });
    await persist(data);
    return structuredClone(data.documents.filter((d) => d.spaceId === spaceId));
  });
}

/** Assign a tab to a document and all of its descendants. */
function setSection(data: StoreData, id: string, section: DocSection) {
  const stack = [id];
  const seen = new Set<string>();
  while (stack.length) {
    const current = stack.pop()!;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const d of data.documents) {
      if (d.id === current) d.section = section;
      else if (d.parentId === current) stack.push(d.id);
    }
  }
}

export async function deleteDocument(id: string): Promise<boolean> {
  return enqueue(async (data) => {
    migrateStore(data);
    if (!data.documents.some((d) => d.id === id)) return false;
    const descendants = documentDescendants(data, id);
    assertNoGitHubImportedDocuments(data, descendants);
    const ids = new Set(descendants.map((doc) => doc.id));
    data.documents = data.documents.filter((d) => !ids.has(d.id));
    data.revisions = data.revisions.filter((r) => !ids.has(r.documentId));
    data.comments = (data.comments ?? []).filter((c) => !ids.has(c.documentId));
    await persist(data);
    return true;
  });
}

export async function listRevisions(documentId: string): Promise<Revision[]> {
  const data = await readStore();
  return data.revisions.filter((r) => r.documentId === documentId);
}

export async function restoreRevision(
  documentId: string,
  revisionId: string,
): Promise<DocumentRecord | undefined> {
  return enqueue(async (data) => {
    migrateStore(data);
    const doc = data.documents.find((d) => d.id === documentId);
    if (doc) assertDocumentEditable(data, doc);
    const rev = data.revisions.find(
      (r) => r.id === revisionId && r.documentId === documentId,
    );
    if (!doc || !rev) return undefined;

    data.revisions.unshift({
      id: `rev_${nanoid(8)}`,
      documentId: doc.id,
      title: doc.title,
      content: structuredClone(doc.content),
      createdAt: new Date().toISOString(),
    });

    doc.title = rev.title;
    doc.content = structuredClone(rev.content);
    doc.updatedAt = new Date().toISOString();
    await persist(data);
    return structuredClone(doc);
  });
}

export async function createSpaceVersion(
  spaceId: string,
  label: string,
): Promise<Space | undefined> {
  return enqueue(async (data) => {
    migrateStore(data);
    const source = data.spaces.find((s) => s.id === spaceId);
    if (!source) return undefined;
    const versionLabel = label.trim() || "v1.0";
    const id = `spc_${nanoid(8)}`;
    const slug = uniqueSlug(
      `${source.slug}-${slugify(versionLabel)}`,
      data.spaces.map((s) => s.slug),
    );
    const clone = newSpaceFields({
      ...structuredClone(source),
      id,
      slug,
      name: `${source.name} (${versionLabel})`,
      versionGroupId: source.versionGroupId,
      versionLabel,
      isMainVersion: false,
      publishedAt: null,
      publishedSnapshot: null,
    });
    data.spaces.push(clone);

    const idMap = new Map<string, string>();
    const sourceDocs = data.documents
      .filter((d) => d.spaceId === source.id)
      .sort((a, b) => a.position - b.position);

    for (const doc of sourceDocs) {
      idMap.set(doc.id, `doc_${nanoid(8)}`);
    }
    for (const doc of sourceDocs) {
      data.documents.push({
        ...structuredClone(doc),
        id: idMap.get(doc.id)!,
        spaceId: clone.id,
        parentId: doc.parentId ? (idMap.get(doc.parentId) ?? null) : null,
        translationOf: doc.translationOf
          ? (idMap.get(doc.translationOf) ?? null)
          : null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }

    await persist(data);
    return structuredClone(clone);
  });
}

export async function createTranslation(
  documentId: string,
  locale: string,
): Promise<DocumentRecord | undefined> {
  return enqueue(async (data) => {
    migrateStore(data);
    const source = data.documents.find((d) => d.id === documentId);
    if (!source) return undefined;
    const space = data.spaces.find((s) => s.id === source.spaceId);
    if (!space) return undefined;
    if (!space.locales.includes(locale)) {
      space.locales = [...space.locales, locale];
    }
    const existing = data.documents.find(
      (d) =>
        d.spaceId === source.spaceId &&
        d.locale === locale &&
        (d.translationOf === source.id ||
          (source.translationOf && d.translationOf === source.translationOf) ||
          d.id === source.translationOf),
    );
    if (existing) return structuredClone(existing);

    const rootId = source.translationOf ?? source.id;
    const sourceParent = data.documents.find((d) => d.id === source.parentId);
    const parentRoot = sourceParent?.translationOf ?? sourceParent?.id;
    const translatedParent = parentRoot
      ? data.documents.find(
          (d) =>
            d.spaceId === source.spaceId &&
            d.locale === locale &&
            (d.id === parentRoot || d.translationOf === parentRoot),
        )
      : undefined;
    const parentId = translatedParent?.id ?? null;
    const siblings = data.documents.filter(
      (d) =>
        d.spaceId === source.spaceId &&
        d.parentId === parentId &&
        d.locale === locale,
    );
    const doc: DocumentRecord = {
      ...structuredClone(source),
      id: `doc_${nanoid(8)}`,
      parentId,
      locale,
      translationOf: rootId,
      title: `${source.title} (${locale})`,
      sourcePath: null,
      slug: uniqueSlug(
        `${source.slug}-${locale}`,
        siblings.map((d) => d.slug),
      ),
      position: siblings.reduce((m, d) => Math.max(m, d.position), -1) + 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    data.documents.push(doc);
    await persist(data);
    return structuredClone(doc);
  });
}

export async function publishSpace(
  spaceId: string,
  portalBaseUrl?: string,
  access?: { accessMode?: Space["accessMode"]; accessPassword?: string | null },
): Promise<Space | undefined> {
  return enqueue(async (data) => {
    migrateStore(data);
    const space = data.spaces.find((s) => s.id === spaceId);
    if (!space) return undefined;
    if (access?.accessMode) space.accessMode = access.accessMode;
    if (access && access.accessPassword !== undefined) {
      if (access?.accessPassword === SECRET_MASK) {
        // Preserve the existing hash when the client kept the masked value.
      } else if (access?.accessPassword) {
        space.accessPassword = hashPassword(access.accessPassword);
      } else {
        space.accessPassword = null;
      }
    }
    const docs = data.documents.filter((d) => d.spaceId === spaceId);
    const publishedAt = new Date().toISOString();
    if (space.accessMode === "password" && !space.accessPassword)
      throw new Error("Définissez un code d’accès avant de publier.");
    if (space.accessMode === "magic_link" && !space.allowedEmails.length)
      throw new Error(
        "Invitez au moins une personne avant de publier avec un lien magique.",
      );
    space.isPublic = space.accessMode === "public";
    space.publishedAt = publishedAt;
    space.publishedSnapshot = {
      publishedAt,
      documents: structuredClone(docs),
      variables: structuredClone(data.variables),
    };
    await persist(data);

    const portalUrl =
      portalBaseUrl ??
      `${process.env.DOCUMENTALIST_URL || "http://localhost:3000"}/p/${space.slug}`;
    await dispatchPublishHooks(data.integrations, space, portalUrl);

    return structuredClone(space);
  });
}

export async function listVariables(): Promise<Variable[]> {
  const data = await readStore();
  return data.variables;
}

export async function upsertVariable(
  key: string,
  value: string,
): Promise<Variable> {
  return enqueue(async (data) => {
    const existing = data.variables.find((v) => v.key === key);
    if (existing) {
      existing.value = value;
      await persist(data);
      return structuredClone(existing);
    }
    const variable: Variable = {
      id: `var_${nanoid(8)}`,
      orgId: data.organization.id,
      key,
      value,
    };
    data.variables.push(variable);
    await persist(data);
    return structuredClone(variable);
  });
}

export async function listSnippets(): Promise<Snippet[]> {
  const data = await readStore();
  return data.snippets;
}

export async function listTemplates(): Promise<Template[]> {
  const data = await readStore();
  return data.templates;
}

export async function listIntegrations(): Promise<Integration[]> {
  const data = await readStore();
  return data.integrations;
}

export async function upsertIntegration(input: {
  id?: string;
  provider: IntegrationProvider;
  name: string;
  enabled?: boolean;
  config: Record<string, string>;
}): Promise<Integration> {
  return enqueue(async (data) => {
    migrateStore(data);
    if (input.id) {
      const existing = data.integrations.find((i) => i.id === input.id);
      if (existing) {
        existing.name = input.name;
        existing.enabled = input.enabled ?? existing.enabled;
        existing.config = mergeSecrets(existing.config, input.config);
        await persist(data);
        return structuredClone(existing);
      }
    }
    const integration: Integration = {
      id: `int_${nanoid(8)}`,
      orgId: data.organization.id,
      provider: input.provider,
      name: input.name,
      enabled: input.enabled ?? true,
      config: input.config,
      lastSyncAt: null,
      createdAt: new Date().toISOString(),
    };
    data.integrations.push(integration);
    await persist(data);
    return structuredClone(integration);
  });
}

export async function deleteIntegration(id: string): Promise<boolean> {
  return enqueue(async (data) => {
    const before = data.integrations.length;
    data.integrations = data.integrations.filter((i) => i.id !== id);
    await persist(data);
    return data.integrations.length < before;
  });
}

export async function listComments(documentId: string): Promise<Comment[]> {
  const data = await readStore();
  return (data.comments ?? []).filter((c) => c.documentId === documentId);
}

export async function getComment(id: string): Promise<Comment | undefined> {
  const data = await readStore();
  const comment = (data.comments ?? []).find((item) => item.id === id);
  return comment ? structuredClone(comment) : undefined;
}

function removeUserReferences(
  data: StoreData,
  user: { id: string; email: string; name: string },
  legacyNameIsUnique: boolean,
) {
  const email = user.email.trim().toLowerCase();
  for (const space of data.spaces) {
    space.allowedEmails = (space.allowedEmails ?? []).filter(
      (allowed) => allowed.trim().toLowerCase() !== email,
    );
    if (space.allowedEmailExpirations) delete space.allowedEmailExpirations[email];
  }
  data.comments = (data.comments ?? []).filter((comment) => {
    if (comment.authorUserId === user.id) return false;
    const isLegacyComment =
      !comment.authorUserId &&
      comment.author.trim().toLowerCase() === user.name.trim().toLowerCase();
    if (!isLegacyComment) return true;
    if (legacyNameIsUnique) return false;
    comment.author = "Utilisateur supprimé";
    comment.body = "Commentaire anonymisé après suppression d’un compte.";
    return true;
  });
}

async function purgeGeneratedBackups() {
  const directory = path.join(DATA_DIR, "backups");
  let names: string[];
  try {
    names = await fs.readdir(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  for (const name of names) {
    if (!name.startsWith("documentalist-") || !name.endsWith(".sqlite"))
      continue;
    const file = path.join(directory, name);
    const info = await fs.lstat(file);
    if (info.isFile()) await fs.unlink(file);
  }
}

export async function eraseUserData(userId: string) {
  return enqueue(async (data) => {
    migrateStore(data);
    const db = database();
    const user = db
      .prepare("SELECT id,email,name FROM users WHERE id=?")
      .get(userId) as { id: string; email: string; name: string } | undefined;
    if (!user) throw new Error("Compte introuvable.");
    const nameMatches = db
      .prepare("SELECT count(*) AS count FROM users WHERE lower(name)=lower(?)")
      .get(user.name) as { count: number };
    const legacyNameIsUnique = nameMatches.count === 1;
    removeUserReferences(data, user, legacyNameIsUnique);
    validateDocumentTree(data.documents, data.spaces);
    const version = revisions.get(data);

    // A generated SQLite copy could otherwise restore the erased account later.
    await purgeGeneratedBackups();
    await fs.unlink(path.join(DATA_DIR, "legacy-backup.enc")).catch((error) => {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    });

    db.transaction(() => {
      const row = db
        .prepare("SELECT revision FROM state WHERE id=1")
        .get() as { revision: number } | undefined;
      if (!row || version !== row.revision)
        throw new Error("Conflit d’écriture : rechargez avant de réessayer.");

      db.prepare(
        "INSERT OR IGNORE INTO state_backups(revision,payload) SELECT revision,payload FROM state WHERE id=1",
      ).run();
      db.prepare("UPDATE state SET payload=?,revision=revision+1 WHERE id=1").run(
        encrypt(JSON.stringify(data)),
      );
      db.prepare("DELETE FROM state_backups WHERE revision < ?").run(
        row.revision - 19,
      );

      const snapshots = db
        .prepare("SELECT revision,payload FROM state_backups")
        .all() as { revision: number; payload: string }[];
      const updateSnapshot = db.prepare(
        "UPDATE state_backups SET payload=? WHERE revision=?",
      );
      for (const snapshot of snapshots) {
        const historical = JSON.parse(decrypt(snapshot.payload)) as StoreData;
        migrateStore(historical);
        removeUserReferences(historical, user, legacyNameIsUnique);
        updateSnapshot.run(encrypt(JSON.stringify(historical)), snapshot.revision);
      }

      const emailHash = tokenDigest(user.email.trim().toLowerCase());
      db.prepare("DELETE FROM portal_magic_tokens WHERE email_hash=?").run(
        emailHash,
      );
      db.prepare("DELETE FROM portal_access_sessions WHERE email_hash=?").run(
        emailHash,
      );
      db.prepare(
        "DELETE FROM rate_limits WHERE bucket IN (?,?) OR bucket LIKE ?",
      ).run(
        "login:" + user.email.trim().toLowerCase(),
        "user:" + user.id,
        "%:" + emailHash,
      );
      db.prepare("DELETE FROM activity WHERE lower(actor)=lower(?) OR target=?").run(
        user.email,
        user.id,
      );
      db.prepare("DELETE FROM users WHERE id=?").run(user.id);
    })();
    revisions.set(data, (version ?? 0) + 1);
    return { ok: true };
  });
}

export async function addComment(input: {
  documentId: string;
  author: string;
  authorUserId?: string;
  body: string;
}): Promise<Comment> {
  return enqueue(async (data) => {
    migrateStore(data);
    if (!data.documents.some((d) => d.id === input.documentId))
      throw new Error("Document introuvable.");
    const comment: Comment = {
      id: `cmt_${nanoid(8)}`,
      documentId: input.documentId,
      author: input.author.trim() || "You",
      authorUserId: input.authorUserId,
      body: input.body.trim(),
      resolved: false,
      createdAt: new Date().toISOString(),
    };
    data.comments.unshift(comment);
    await persist(data);
    return structuredClone(comment);
  });
}

export async function updateComment(
  id: string,
  patch: Partial<Pick<Comment, "resolved" | "body">>,
): Promise<Comment | undefined> {
  return enqueue(async (data) => {
    migrateStore(data);
    const comment = data.comments.find((c) => c.id === id);
    if (!comment) return undefined;
    if (patch.resolved !== undefined) comment.resolved = patch.resolved;
    if (patch.body !== undefined) comment.body = patch.body;
    await persist(data);
    return structuredClone(comment);
  });
}

export type ImportApplyResult = {
  space: Space;
  imported: number;
  updated: number;
  skipped: number;
  removed: number;
};

function buildImportSource(input: {
  provider: SpaceImportSource["provider"];
  repository: string;
  branch?: string;
  path?: string;
  learnPath?: string;
  blogPath?: string;
  rootPageId?: string;
  format?: MarkdownFormat;
  locale?: string;
  autoSync?: boolean;
  syncIntervalMinutes?: number;
}): SpaceImportSource {
  return {
    provider: input.provider,
    repository: input.repository,
    branch: input.branch?.trim() || "main",
    path: (input.path ?? "docs").replace(/^\/+|\/+$/g, ""),
    learnPath: cleanRoot(input.learnPath),
    blogPath: cleanRoot(input.blogPath),
    rootPageId: input.rootPageId,
    format: input.format ?? "auto",
    locale: input.locale ?? "en",
    autoSync: input.autoSync !== false,
    syncIntervalMinutes: Math.min(
      24 * 60,
      Math.max(5, input.syncIntervalMinutes ?? 60),
    ),
    lastSyncAt: null,
    lastSyncError: null,
  };
}

/** Files fetched from one repository folder, destined for one portal tab. */
export type ImportPart = {
  section: DocSection;
  root: string;
  files: { path: string; content: string }[];
  complete?: boolean;
};

export async function importGithubRepo(input: {
  repository: string;
  branch?: string;
  path?: string;
  /** Folder feeding the Learn tab (empty = none) */
  learnPath?: string;
  /** Folder feeding the Blog tab (empty = none) */
  blogPath?: string;
  token?: string | null;
  spaceName?: string;
  format?: MarkdownFormat;
  locale?: string;
  autoSync?: boolean;
  syncIntervalMinutes?: number;
  spaceId?: string;
}): Promise<
  ImportApplyResult & {
    matched: number;
    truncated: boolean;
    failed: string[];
  }
> {
  const roots: { section: DocSection; root: string }[] = [
    { section: "reference", root: cleanRoot(input.path ?? "docs") },
  ];
  const learnRoot = cleanRoot(input.learnPath);
  const blogRoot = cleanRoot(input.blogPath);
  if (learnRoot) roots.push({ section: "learn", root: learnRoot });
  if (blogRoot) roots.push({ section: "blog", root: blogRoot });
  if (new Set(roots.map((r) => r.root)).size !== roots.length) {
    throw new Error(
      "Les dossiers docs, Learn et Blog doivent être différents.",
    );
  }

  const fetched = [];
  for (const entry of roots) {
    fetched.push({
      ...entry,
      result: await fetchGithubMarkdownFiles({
        repository: input.repository,
        branch: input.branch,
        path: entry.root,
        token: input.token,
      }),
    });
  }
  const github = fetched[0].result;
  const allRoots = roots.map((r) => r.root);
  const parts: ImportPart[] = fetched.map((f) => ({
    section: f.section,
    root: f.root,
    complete: !f.result.truncated && f.result.failed.length === 0,
    files: f.result.files.filter((file) =>
      ownsFile(file.path, f.root, allRoots),
    ),
  }));

  const result = await importRepositoryFiles(
    {
      ...input,
      provider: "github",
      repository: input.repository,
      autoSync: input.autoSync,
      syncIntervalMinutes: input.syncIntervalMinutes,
      spaceId: input.spaceId,
      parts,
    },
    github,
  );
  const truncated = fetched.some((f) => f.result.truncated);
  const failed = [...new Set(fetched.flatMap((f) => f.result.failed))];
  const detected = new Set([
    ...parts.flatMap((p) => p.files.map((file) => file.path)),
    ...failed,
  ]);
  return {
    ...result,
    matched: truncated
      ? fetched.reduce((n, f) => n + f.result.matched, 0)
      : detected.size,
    truncated,
    failed,
  };
}

export async function importRepositoryFiles(
  input: {
    path?: string;
    learnPath?: string;
    blogPath?: string;
    spaceName?: string;
    locale?: string;
    format?: MarkdownFormat;
    provider: string;
    repository?: string;
    branch?: string;
    rootPageId?: string;
    autoSync?: boolean;
    syncIntervalMinutes?: number;
    /** When set, upsert into this Space instead of creating a new one */
    spaceId?: string;
    /** One entry per tab; defaults to `github.files` feeding Reference */
    parts?: ImportPart[];
  },
  github: {
    owner: string;
    repo: string;
    branch: string;
    files: { path: string; content: string }[];
    matched?: number;
    truncated?: boolean;
    failed?: string[];
  },
): Promise<ImportApplyResult> {
  return enqueue(async (data) => {
    migrateStore(data);
    const locale = input.locale ?? "en";
    const referenceRoot = (input.path ?? "docs").replace(/^\/+|\/+$/g, "");
    const parts: ImportPart[] = input.parts ?? [
      { section: "reference", root: referenceRoot, files: github.files },
    ];
    const completeImport = parts.every((part) => part.complete !== false);
    const incomingPaths = new Set(
      parts.flatMap((part) => part.files.map((file) => file.path)),
    );
    const repository =
      input.repository?.trim() || `${github.owner}/${github.repo}`;
    const provider = (
      ["github", "gitlab", "notion"].includes(input.provider)
        ? input.provider
        : "github"
    ) as SpaceImportSource["provider"];

    let space: Space;
    if (input.spaceId) {
      const existing = data.spaces.find((s) => s.id === input.spaceId);
      if (!existing)
        throw new Error("Espace introuvable pour la synchronisation.");
      space = existing;
    } else {
      const id = `spc_${nanoid(8)}`;
      const name = input.spaceName?.trim() || `${github.owner}/${github.repo}`;
      const slug = uniqueSlug(
        name,
        data.spaces.map((s) => s.slug),
      );
      space = newSpaceFields({
        id,
        orgId: data.organization.id,
        name,
        slug,
        description: `Import ${provider} : ${repository}@${github.branch}`,
        defaultLocale: locale,
        locales: [locale, "fr"].filter((v, i, a) => a.indexOf(v) === i),
      });
      data.spaces.push(space);
    }

    const source = buildImportSource({
      provider,
      repository,
      branch: input.branch || github.branch,
      path: referenceRoot,
      learnPath: parts.find((p) => p.section === "learn")?.root,
      blogPath: parts.find((p) => p.section === "blog")?.root,
      rootPageId: input.rootPageId,
      format: input.format,
      locale,
      autoSync: input.autoSync ?? space.importSource?.autoSync ?? true,
      syncIntervalMinutes:
        input.syncIntervalMinutes ??
        space.importSource?.syncIntervalMinutes ??
        60,
    });
    space.importSource = source;

    const folderIds = new Map<string, string>();
    // Reuse existing folders keyed by sourcePath.
    for (const doc of data.documents) {
      if (
        doc.spaceId === space.id &&
        doc.kind === "category" &&
        doc.sourcePath &&
        doc.locale === locale
      ) {
        folderIds.set(doc.sourcePath, doc.id);
      }
    }

    let imported = 0;
    let updated = 0;
    let skipped = 0;
    let removed = 0;

    for (const part of parts) {
      const rootPrefix = part.root;
      const section = part.section;
      // Release notes are a flat, dated list: no folder hierarchy.
      const flat = section === "blog";
      const orderByPath = new Map<string, ImportOrderEntry>();
      const frontmatterByPath = new Map<string, Record<string, string>>();
      const parsedFiles: {
        path: string;
        content: string;
        parsed: ReturnType<typeof parseMarkdown>;
      }[] = [];

      for (const file of part.files) {
        try {
          const parsed = parseMarkdown(file.content, input.format ?? "auto");
          frontmatterByPath.set(file.path, parsed.frontmatter);
          parsedFiles.push({ path: file.path, content: file.content, parsed });
        } catch {
          skipped += 1;
        }
      }

      const orderedFiles = sortImportFiles(
        parsedFiles.map((f) => ({ path: f.path, content: f.content })),
        rootPrefix,
        frontmatterByPath,
      );
      const parsedByPath = new Map(parsedFiles.map((f) => [f.path, f.parsed]));
      const linkOrder = buildLinkOrderMap(orderedFiles, rootPrefix);
      for (const file of orderedFiles) {
        const base = file.path.split("/").pop() || file.path;
        orderByPath.set(file.path, {
          path: file.path,
          linkIndex: linkOrder.has(file.path)
            ? linkOrder.get(file.path)!
            : null,
          frontmatterOrder: frontmatterOrder(
            frontmatterByPath.get(file.path) ?? {},
          ),
          numericPrefix: numericPrefixOrder(base),
        });
      }

      const ensureFolder = (
        dirPath: string,
        parentId: string | null,
      ): string => {
        if (!dirPath || dirPath === ".") return parentId ?? "";
        if (folderIds.has(dirPath)) return folderIds.get(dirPath)!;
        const parentPath = dirPath.includes("/")
          ? dirPath.slice(0, dirPath.lastIndexOf("/"))
          : "";
        const parent =
          parentPath && parentPath !== rootPrefix
            ? ensureFolder(parentPath, parentId)
            : parentId;
        const title = dirPath.split("/").pop() || dirPath;
        const existing = data.documents.find(
          (d) =>
            d.spaceId === space.id &&
            d.kind === "category" &&
            d.sourcePath === dirPath &&
            d.locale === locale,
        );
        if (existing) {
          existing.section = section;
          folderIds.set(dirPath, existing.id);
          return existing.id;
        }
        const folderId = `doc_${nanoid(8)}`;
        const siblings = data.documents.filter(
          (d) =>
            d.spaceId === space.id &&
            d.parentId === (parent || null) &&
            d.locale === locale,
        );
        data.documents.push({
          id: folderId,
          spaceId: space.id,
          parentId: parent || null,
          title,
          slug: uniqueSlug(
            title,
            siblings.map((d) => d.slug),
          ),
          kind: "category",
          href: null,
          content: emptyDoc(),
          position: siblings.length,
          hidden: false,
          tags: [provider],
          locale,
          translationOf: null,
          sourcePath: dirPath,
          section,
          markdownFormat: null,
          seoTitle: null,
          seoDescription: null,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        folderIds.set(dirPath, folderId);
        return folderId;
      };

      for (const file of orderedFiles) {
        try {
          const parsed = parsedByPath.get(file.path);
          if (!parsed) {
            skipped += 1;
            continue;
          }
          const base = file.path.split("/").pop() || file.path;
          const title =
            parsed.frontmatter.title ||
            parsed.titleFromHeading ||
            base.replace(/\.(md|mdx|markdown)$/i, "");
          const dir = file.path.includes("/")
            ? file.path.slice(0, file.path.lastIndexOf("/"))
            : "";
          const parentId =
            !flat && dir && dir !== rootPrefix ? ensureFolder(dir, null) : null;
          const tags = parsed.frontmatter.tags
            ? parsed.frontmatter.tags.split(/[,\s]+/).filter(Boolean)
            : [provider];
          const content = repairTipTapDoc(parsed.doc);
          const date = flat ? blogDate(file.path, parsed.frontmatter) : null;
          const existing = data.documents.find(
            (d) =>
              d.spaceId === space.id &&
              d.kind === "page" &&
              d.sourcePath === file.path &&
              d.locale === locale,
          );
          if (existing) {
            existing.title = title;
            existing.parentId = parentId;
            existing.content = content;
            existing.tags = tags;
            existing.section = section;
            existing.date = date;
            existing.markdownFormat = parsed.format;
            existing.seoTitle = parsed.frontmatter.title ?? existing.seoTitle;
            existing.seoDescription =
              parsed.frontmatter.description ||
              parsed.frontmatter.summary ||
              existing.seoDescription;
            existing.updatedAt = new Date().toISOString();
            updated += 1;
            continue;
          }
          const siblings = data.documents.filter(
            (d) =>
              d.spaceId === space.id &&
              d.parentId === parentId &&
              d.locale === locale,
          );
          data.documents.push({
            id: `doc_${nanoid(8)}`,
            spaceId: space.id,
            parentId,
            title,
            slug: uniqueSlug(
              title,
              siblings.map((d) => d.slug),
            ),
            kind: "page",
            href: null,
            content,
            position: siblings.length,
            hidden: false,
            tags,
            locale,
            translationOf: null,
            sourcePath: file.path,
            section,
            date,
            markdownFormat: parsed.format,
            seoTitle: parsed.frontmatter.title ?? null,
            seoDescription:
              parsed.frontmatter.description ||
              parsed.frontmatter.summary ||
              null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          });
          imported += 1;
        } catch {
          skipped += 1;
        }
      }

      // Keep pages moving to another tab and avoid pruning incomplete fetches.
      const pathPrefix = rootPrefix ? `${rootPrefix}/` : "";
      if (completeImport) {
        data.documents = data.documents.filter((d) => {
          if (d.spaceId !== space.id || d.locale !== locale) return true;
          if (d.kind !== "page" || !d.sourcePath) return true;
          if (docSection(d) !== section) return true;
          if (
            rootPrefix &&
            d.sourcePath !== rootPrefix &&
            !d.sourcePath.startsWith(pathPrefix)
          ) {
            return true;
          }
          if (incomingPaths.has(d.sourcePath)) return true;
          removed += 1;
          return false;
        });
      }

      // Reassign positions from import order within each parent group.
      const importedDocs = data.documents.filter(
        (d) =>
          d.spaceId === space.id &&
          d.locale === locale &&
          (provider === "github"
            ? isGitHubImportedDocument(space, d)
            : Boolean(d.sourcePath)) &&
          docSection(d) === section &&
          (d.kind === "page" || d.kind === "category"),
      );
      const minLinkByFolder = new Map<string, number>();
      for (const [path, entry] of orderByPath) {
        if (entry.linkIndex == null) continue;
        let dir = path.includes("/")
          ? path.slice(0, path.lastIndexOf("/"))
          : "";
        while (dir && dir !== rootPrefix) {
          const prev = minLinkByFolder.get(dir);
          if (prev == null || entry.linkIndex < prev) {
            minLinkByFolder.set(dir, entry.linkIndex);
          }
          dir = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "";
        }
      }
      const groups = new Map<string | null, typeof importedDocs>();
      for (const doc of importedDocs) {
        const key = doc.parentId;
        const list = groups.get(key) ?? [];
        list.push(doc);
        groups.set(key, list);
      }
      for (const siblings of groups.values()) {
        siblings.sort((a, b) => {
          if (flat) {
            // Newest release notes first, undated (intro) pages on top.
            if (!a.date !== !b.date) return a.date ? 1 : -1;
            if (a.date && b.date && a.date !== b.date)
              return a.date < b.date ? 1 : -1;
          }
          const entryA: ImportOrderEntry =
            a.kind === "category" && a.sourcePath
              ? {
                  ...folderSortKey(a.sourcePath),
                  linkIndex: minLinkByFolder.get(a.sourcePath) ?? null,
                }
              : (orderByPath.get(a.sourcePath!) ?? {
                  path: a.sourcePath || a.title,
                  linkIndex: null,
                  frontmatterOrder: null,
                  numericPrefix: null,
                });
          const entryB: ImportOrderEntry =
            b.kind === "category" && b.sourcePath
              ? {
                  ...folderSortKey(b.sourcePath),
                  linkIndex: minLinkByFolder.get(b.sourcePath) ?? null,
                }
              : (orderByPath.get(b.sourcePath!) ?? {
                  path: b.sourcePath || b.title,
                  linkIndex: null,
                  frontmatterOrder: null,
                  numericPrefix: null,
                });
          return compareImportEntries(entryA, entryB);
        });
        siblings.forEach((doc, index) => {
          doc.position = index;
        });
        if (provider === "github") {
          const localSiblings = data.documents
            .filter(
              (doc) =>
                doc.spaceId === space.id &&
                doc.parentId === siblings[0]?.parentId &&
                doc.locale === locale &&
                docSection(doc) === section &&
                !isGitHubImportedDocument(space, doc),
            )
            .sort(
              (a, b) =>
                a.position - b.position ||
                a.createdAt.localeCompare(b.createdAt),
            );
          localSiblings.forEach((doc, index) => {
            doc.position = siblings.length + index;
          });
        }
      }
    }

    if (imported + updated === 0 && !input.spaceId) {
      data.documents.push({
        id: `doc_${nanoid(8)}`,
        spaceId: space.id,
        parentId: null,
        title: "No Markdown found",
        slug: "no-markdown-found",
        kind: "page",
        href: null,
        content: emptyDoc(),
        position: 0,
        hidden: false,
        tags: [],
        locale,
        translationOf: null,
        sourcePath: null,
        markdownFormat: null,
        seoTitle: null,
        seoDescription: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
    }

    const now = new Date().toISOString();
    source.lastSyncAt = now;
    source.lastSyncError = null;
    space.importSource = source;

    const ghIntegration = data.integrations.find(
      (i) => i.provider === provider,
    );
    if (ghIntegration) ghIntegration.lastSyncAt = now;

    await persist(data);
    return {
      space: structuredClone(space),
      imported,
      updated,
      skipped,
      removed,
    };
  });
}

/** Re-fetch the linked third-party source into an existing Space. */
export async function syncSpaceImport(
  spaceId: string,
  options?: { force?: boolean },
): Promise<
  ImportApplyResult & {
    matched?: number;
    truncated?: boolean;
    failed?: string[];
    skippedReason?: string;
  }
> {
  const data = await readStore();
  const space = data.spaces.find((s) => s.id === spaceId);
  if (!space?.importSource) {
    throw new Error("Cet espace n’a pas de source d’import à synchroniser.");
  }
  const src = space.importSource;
  if (!options?.force) {
    if (!src.autoSync) {
      return {
        space: structuredClone(space),
        imported: 0,
        updated: 0,
        skipped: 0,
        removed: 0,
        skippedReason: "Synchronisation automatique désactivée.",
      };
    }
    if (src.lastSyncAt) {
      const elapsed = Date.now() - Date.parse(src.lastSyncAt);
      const minMs = src.syncIntervalMinutes * 60_000;
      if (Number.isFinite(elapsed) && elapsed < minMs) {
        return {
          space: structuredClone(space),
          imported: 0,
          updated: 0,
          skipped: 0,
          removed: 0,
          skippedReason: `Prochaine sync auto dans ${Math.ceil((minMs - elapsed) / 60_000)} min.`,
        };
      }
    }
  }

  try {
    if (src.provider === "github") {
      const integrations = data.integrations;
      const gh = integrations.find((i) => i.provider === "github" && i.enabled);
      const token = gh?.config.token || null;
      return importGithubRepo({
        repository: src.repository,
        branch: src.branch,
        path: src.path,
        learnPath: src.learnPath,
        blogPath: src.blogPath,
        token,
        format: src.format,
        locale: src.locale,
        autoSync: src.autoSync,
        syncIntervalMinutes: src.syncIntervalMinutes,
        spaceId,
      });
    }

    const integration = data.integrations.find(
      (i) => i.provider === src.provider && i.enabled,
    );
    if (!integration) {
      throw new Error(
        `Intégration ${src.provider} absente ou désactivée — enregistrez-la dans Outils.`,
      );
    }

    const files =
      src.provider === "gitlab"
        ? await gitlabFiles({
            host: integration.config.host,
            token: integration.config.token,
            repository: src.repository,
            branch: src.branch,
            path: src.path,
          })
        : await notionFiles(
            integration.config.token,
            src.rootPageId || integration.config.rootPageId || "",
          );

    return importRepositoryFiles(
      {
        provider: src.provider,
        repository: src.repository,
        branch: src.branch,
        path: src.provider === "notion" ? "docs" : src.path,
        rootPageId: src.rootPageId,
        format: src.format,
        locale: src.locale,
        autoSync: src.autoSync,
        syncIntervalMinutes: src.syncIntervalMinutes,
        spaceId,
      },
      files,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Sync échouée";
    await enqueue(async (store) => {
      const target = store.spaces.find((s) => s.id === spaceId);
      if (target?.importSource) {
        target.importSource.lastSyncError = message;
      }
      await persist(store);
    });
    throw error;
  }
}

export async function importOpenApiIntegration(
  spaceId: string,
  specUrl: string,
): Promise<{ imported: number }> {
  const pages = await importOpenApiAsMarkdown(specUrl);
  return enqueue(async (data) => {
    migrateStore(data);
    const space = data.spaces.find((s) => s.id === spaceId);
    if (!space) throw new Error("Space not found");
    const locale = space.defaultLocale;
    let imported = 0;
    for (const page of pages) {
      const parsed = parseMarkdown(page.markdown, "gfm");
      const siblings = data.documents.filter(
        (d) =>
          d.spaceId === spaceId && d.parentId === null && d.locale === locale,
      );
      data.documents.push({
        id: `doc_${nanoid(8)}`,
        spaceId,
        parentId: null,
        title: page.title,
        slug: uniqueSlug(
          page.title,
          siblings.map((d) => d.slug),
        ),
        kind: "page",
        href: null,
        content: repairTipTapDoc(parsed.doc),
        position: siblings.length + imported,
        hidden: false,
        tags: ["openapi"],
        locale,
        translationOf: null,
        sourcePath: specUrl,
        markdownFormat: "gfm",
        seoTitle: null,
        seoDescription: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      imported += 1;
    }
    const integration = data.integrations.find((i) => i.provider === "openapi");
    if (integration) integration.lastSyncAt = new Date().toISOString();
    await persist(data);
    return { imported };
  });
}

export async function searchDocuments(
  query: string,
  options?: {
    spaceId?: string;
    publishedOnly?: boolean;
    locale?: string;
    allowedSpaceIds?: string[];
  },
): Promise<{ document: DocumentRecord; space: Space; snippet: string }[]> {
  const data = await readStore();
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const { extractText } = await import("./tiptap-text");
  const results: { document: DocumentRecord; space: Space; snippet: string }[] =
    [];

  for (const space of data.spaces) {
    if (options?.spaceId && space.id !== options.spaceId) continue;
    if (options?.allowedSpaceIds && !options.allowedSpaceIds.includes(space.id))
      continue;
    const docs =
      options?.publishedOnly && space.publishedSnapshot
        ? space.publishedSnapshot.documents
        : data.documents.filter((d) => d.spaceId === space.id);

    if (options?.publishedOnly && !space.publishedSnapshot) continue;

    for (const doc of docs) {
      if (doc.kind === "link") continue;
      if (options?.publishedOnly && doc.hidden) continue;
      if (options?.locale && doc.locale !== options.locale) continue;
      const body = extractText(doc.content);
      const tags = (doc.tags ?? []).join(" ");
      const hay = `${doc.title}\n${tags}\n${body}`.toLowerCase();
      if (!hay.includes(q)) continue;
      const idx = hay.indexOf(q);
      const start = Math.max(0, idx - 40);
      const snippet = body.slice(start, start + 120) || doc.title;
      results.push({ document: doc, space, snippet });
    }
  }
  return results.slice(0, 40);
}

export async function saveDocumentContent(
  id: string,
  content: TipTapDoc,
  title?: string,
  expectedUpdatedAt?: string,
): Promise<DocumentRecord | undefined> {
  return updateDocument(
    id,
    { content, ...(title !== undefined ? { title } : {}) },
    { revision: true, expectedUpdatedAt },
  );
}

export async function getWorkspacePayload(spaceId: string) {
  const data = await readStore();
  const space = data.spaces.find((s) => s.id === spaceId);
  if (!space) return null;
  const versionSpaces = data.spaces.filter(
    (s) => s.versionGroupId === space.versionGroupId,
  );
  return {
    organization: data.organization,
    space,
    spaces: data.spaces,
    versionSpaces,
    documents: data.documents.filter((d) => d.spaceId === spaceId),
    variables: data.variables,
    snippets: data.snippets,
    templates: data.templates,
    integrations: data.integrations,
    comments: data.comments.filter((c) =>
      data.documents.some(
        (d) => d.spaceId === spaceId && d.id === c.documentId,
      ),
    ),
  };
}
