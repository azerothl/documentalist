import { z } from "zod";
import { cleanRoot } from "./sections";

const folder = z
  .string()
  .transform(cleanRoot)
  .refine(
    (value) =>
      !value ||
      value.split("/").every(
        (part) => part && part !== "." && part !== ".." &&
          !part.includes("\\") && [...part].every((char) => char.charCodeAt(0) >= 32),
      ),
  );

const profileSchema = z
  .object({
    path: folder.refine(Boolean),
    learnPath: folder.optional(),
    blogPath: folder.optional(),
    format: z.enum(["auto", "commonmark", "gfm", "mdx", "obsidian"]).optional(),
    locale: z.string().regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i).optional(),
  })
  .refine((profile) => {
    const roots = [profile.path, profile.learnPath, profile.blogPath].filter(Boolean);
    return new Set(roots).size === roots.length;
  });

export type GithubImportProfile = z.infer<typeof profileSchema>;

/** Read import options only. Repository identity and credentials come from the caller. */
export function parseGithubImportProfile(source: string): GithubImportProfile {
  let value: unknown;
  try {
    value = JSON.parse(source.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("Le profil .documentalist/import.json doit contenir du JSON valide.");
  }
  const parsed = profileSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(
      "Le profil .documentalist/import.json contient des dossiers, un format ou une langue invalides. Les dossiers doivent être distincts et relatifs au dépôt.",
    );
  }
  return parsed.data;
}
