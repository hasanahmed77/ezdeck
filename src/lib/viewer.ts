import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { fileTypeOf, kindOf, type FileKind } from "@/lib/files";

export { kindOf, type FileKind };
import {
  accessCookieName,
  ACCESS_TTL_MS,
  hashIp,
  hashPin,
  isValidPin,
  pinSecret,
  signAccess,
  verifyAccess,
} from "@/lib/pin";
import { OFFICE_LINK_TTL_MS, signOfficeLink, verifyOfficeLink } from "@/lib/office-link";
import { SITE_ORIGIN } from "@/lib/site";
import { createAdminClient } from "@/lib/supabase/admin";
import { folderSlugSchema, usernameSchema } from "@/lib/validation";

/**
 * The public viewer's data access. Anonymous visitors have no RLS access, so this uses the
 * service-role client and does the access checks itself: the folder must exist, not be expired,
 * and, if it has a PIN, the visitor must hold a valid access cookie for it. Only then are files
 * listed or signed.
 */

/** How long a signed file link works. Long enough to load a big PDF; short enough to not leak. */
export const SIGNED_URL_SECONDS = 300;

export type PublicFile = {
  id: string;
  name: string;
  label: string;
  kind: FileKind;
  sizeBytes: number;
};

export type PublicFolder =
  | {
      state: "ok";
      id: string;
      username: string;
      slug: string;
      expiresAt: string;
      pinProtected: boolean;
      files: PublicFile[];
    }
  | { state: "expired"; username: string; slug: string }
  | { state: "removed"; username: string; slug: string }
  | { state: "locked"; username: string; slug: string }
  | { state: "missing" };

type Row = {
  id: string;
  slug: string;
  expires_at: string;
  disabled_at: string | null;
  pin_hmac: string | null;
  profiles: { username: string };
  files: {
    id: string;
    name: string;
    mime: string;
    size_bytes: number;
    status: string;
    position: number;
    storage_path: string;
  }[];
};

/** One query: folder, owner and files. Cached per request so page and metadata share it. */
const loadFolder = cache(async (username: string, slug: string): Promise<Row | null> => {
  // Malformed names can't exist, so don't spend a database call on them.
  if (!usernameSchema.safeParse(username).success) return null;
  if (!folderSlugSchema.safeParse(slug).success) return null;

  const { data, error } = await createAdminClient()
    .from("folders")
    .select(
      "id, slug, expires_at, disabled_at, pin_hmac, profiles!inner(username), files(id, name, mime, size_bytes, status, position, storage_path)",
    )
    .eq("profiles.username", username.toLowerCase())
    .eq("slug", slug.toLowerCase())
    .maybeSingle();
  if (error) throw error;
  return data as Row | null;
});

export async function getPublicFolder(
  username: string,
  slug: string,
  now = new Date(),
): Promise<PublicFolder> {
  const row = await loadFolder(username, slug);
  if (!row) return { state: "missing" };
  const base = { username: row.profiles.username, slug: row.slug };
  if (row.disabled_at) return { state: "removed", ...base };
  if (new Date(row.expires_at) <= now) return { state: "expired", ...base };
  if (row.pin_hmac) {
    const token = (await cookies()).get(accessCookieName(row.id))?.value;
    if (!verifyAccess(pinSecret(), token, row.id, row.pin_hmac, now.getTime())) {
      return { state: "locked", ...base };
    }
  }

  const files = row.files
    .filter((f) => f.status === "ready")
    .sort((a, b) => a.position - b.position)
    .map((f) => ({
      id: f.id,
      name: f.name,
      label: fileTypeOf(f.name)?.label ?? "FILE",
      kind: kindOf(f.mime),
      sizeBytes: Number(f.size_bytes),
    }));
  return {
    state: "ok",
    id: row.id,
    ...base,
    expiresAt: row.expires_at,
    pinProtected: Boolean(row.pin_hmac),
    files,
  };
}

/**
 * A short-lived signed URL for one file in a viewable folder, or null if the folder isn't
 * viewable or the file isn't in it. `download` makes the browser save it under its own name.
 */
export async function signPublicFile(
  username: string,
  slug: string,
  fileId: string,
  { download = false } = {},
): Promise<string | null> {
  const folder = await getPublicFolder(username, slug);
  if (folder.state !== "ok") return null;
  const row = await loadFolder(username, slug);
  const file = row?.files.find((f) => f.id === fileId && f.status === "ready");
  if (!file) return null;

  const { data, error } = await createAdminClient()
    .storage.from("files")
    .createSignedUrl(
      file.storage_path,
      SIGNED_URL_SECONDS,
      download ? { download: file.name } : undefined,
    );
  return error || !data ? null : data.signedUrl;
}

export type UnlockResult =
  | { status: "ok"; cookie: { name: string; value: string; path: string; maxAge: number } }
  | { status: "wrong" | "limited" | "missing" | "invalid" };

/**
 * P-03/P-04: check a PIN for a shared folder. Rate limiting and the check happen together in the
 * database (try_folder_pin). On success, returns an access cookie scoped to this folder's path.
 */
export async function unlockPublicFolder(
  username: string,
  slug: string,
  pin: string,
  ip: string,
): Promise<UnlockResult> {
  if (!isValidPin(pin)) return { status: "invalid" };
  const row = await loadFolder(username, slug);
  if (!row || row.disabled_at || new Date(row.expires_at) <= new Date())
    return { status: "missing" };
  if (!row.pin_hmac) return { status: "ok", cookie: emptyCookie(row) };

  const secret = pinSecret();
  const { data, error } = await createAdminClient().rpc("try_folder_pin", {
    p_folder_id: row.id,
    p_ip_hash: hashIp(secret, ip),
    p_candidate: hashPin(secret, row.id, pin),
  });
  if (error) throw error;
  if (data !== "ok") return { status: data === "limited" ? "limited" : "wrong" };

  return {
    status: "ok",
    cookie: {
      name: accessCookieName(row.id),
      value: signAccess(secret, row.id, row.pin_hmac, Date.now() + ACCESS_TTL_MS),
      path: `/${row.profiles.username}/${row.slug}`,
      maxAge: ACCESS_TTL_MS / 1000,
    },
  };
}

function emptyCookie(row: Row) {
  return {
    name: accessCookieName(row.id),
    value: "",
    path: `/${row.profiles.username}/${row.slug}`,
    maxAge: 0,
  };
}

/**
 * ADR 0004: the URL handed to Microsoft's Office viewer for one file. Only call this after
 * getPublicFolder returned "ok" for this visitor (so any PIN was already checked). Microsoft's
 * servers fetch it without our cookies, so it carries its own short-lived signature.
 */
export async function officeViewerSource(
  username: string,
  slug: string,
  fileId: string,
  origin = SITE_ORIGIN,
): Promise<string | null> {
  const row = await loadFolder(username, slug);
  const file = row?.files.find((f) => f.id === fileId && f.status === "ready");
  if (!row || !file) return null;
  const { exp, sig } = signOfficeLink(
    pinSecret(),
    file.id,
    row.pin_hmac,
    Date.now() + OFFICE_LINK_TTL_MS,
  );
  const path = `/${row.profiles.username}/${row.slug}/files/${file.id}/${encodeURIComponent(file.name)}`;
  return `${origin}${path}?${new URLSearchParams({ exp, sig })}`;
}

/** Checks an Office viewer link and returns a Supabase signed URL for the file, or null. */
export async function resolveOfficeLink(
  username: string,
  slug: string,
  fileId: string,
  exp: string | null,
  sig: string | null,
): Promise<string | null> {
  const row = await loadFolder(username, slug);
  if (!row || row.disabled_at || new Date(row.expires_at) <= new Date()) return null;
  const file = row.files.find((f) => f.id === fileId && f.status === "ready");
  if (!file || !verifyOfficeLink(pinSecret(), file.id, row.pin_hmac, exp, sig)) return null;

  const { data, error } = await createAdminClient()
    .storage.from("files")
    .createSignedUrl(file.storage_path, SIGNED_URL_SECONDS);
  return error || !data ? null : data.signedUrl;
}

/** S-01: report a shared folder. Rate limited per visitor in the database (5 per hour). */
export async function reportPublicFolder(
  username: string,
  slug: string,
  reason: string,
  details: string,
  ip: string,
): Promise<"ok" | "limited" | "missing"> {
  const row = await loadFolder(username, slug);
  if (!row) return "missing";
  const { data, error } = await createAdminClient().rpc("submit_report", {
    p_folder_id: row.id,
    p_ip_hash: hashIp(pinSecret(), ip),
    p_reason: reason,
    p_details: details.slice(0, 500),
  });
  if (error) throw error;
  return data === "limited" ? "limited" : "ok";
}

/**
 * G-03: counts one presentation of file `n`, if the folder is viewable to this visitor right now
 * (so PIN-locked, expired and removed folders aren't counted). Stores only the folder, the file
 * and the time: nothing about the visitor.
 */
export async function recordPresentation(username: string, slug: string, n: number) {
  const folder = await getPublicFolder(username, slug);
  if (folder.state !== "ok") return;
  const file = Number.isInteger(n) ? folder.files[n - 1] : undefined;
  if (!file) return;
  const { error } = await createAdminClient()
    .from("presentation_opens")
    .insert({ folder_id: folder.id, file_id: file.id });
  if (error) throw error;
}
