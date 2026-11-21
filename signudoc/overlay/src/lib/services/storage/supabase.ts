import { type EnvSource, readEnv } from "../../utils/env.ts";
import { ServiceConfigurationError } from "../service-config.ts";
import {
  normalizeStorageKey,
  type StorageObjectHead,
  StorageObjectNotFoundError,
  type StorageService,
} from "./types.ts";

// Supabase Storage, in a private bucket: nothing in it has a public URL, and
// every read goes through the app, which checks who is asking first. Added by
// Hashcod Codespace (signudoc/overlay, docs/SIGNUDOC.md) next to the Blob and
// local drivers, with the same rules: keys are complete and deterministic,
// writing a key again replaces it unless the caller asks for what is there to
// be kept (then the store itself refuses the second write), and reads stream.
//
// SIGNUDOC_SUPABASE_URL      the project's URL (https://<ref>.supabase.co)
// SIGNUDOC_SUPABASE_KEY      its service-role key (server only)
// SIGNUDOC_SUPABASE_BUCKET   the bucket, "signudoc" when unset (created private)

const DEFAULT_BUCKET = "signudoc";

type Config = { base: string; bucket: string; key: string };

function readConfig(env: EnvSource): Config {
  const url = readEnv(env, "SIGNUDOC_SUPABASE_URL");
  const key = readEnv(env, "SIGNUDOC_SUPABASE_KEY");

  if (!url || !key) {
    throw new ServiceConfigurationError("storage", [
      "SIGNUDOC_SUPABASE_URL",
      "SIGNUDOC_SUPABASE_KEY",
    ]);
  }

  return {
    base: `${url.replace(/\/+$/, "")}/storage/v1`,
    bucket: readEnv(env, "SIGNUDOC_SUPABASE_BUCKET") ?? DEFAULT_BUCKET,
    key,
  };
}

function objectPath(bucket: string, key: string): string {
  return `${encodeURIComponent(bucket)}/${key.split("/").map(encodeURIComponent).join("/")}`;
}

type CreateSupabaseStorageServiceOptions = {
  env?: EnvSource;
  fetch?: typeof globalThis.fetch;
};

export function createSupabaseStorageService({
  env = process.env,
  fetch: request = globalThis.fetch,
}: CreateSupabaseStorageServiceOptions = {}): StorageService {
  const config = readConfig(env);
  const auth = { apikey: config.key, Authorization: `Bearer ${config.key}` };
  let bucketReady: Promise<void> | null = null;

  // The bucket is made on first write, private. Another process making it at
  // the same moment is fine: "already exists" counts as made.
  function ensureBucket(): Promise<void> {
    bucketReady ??= (async () => {
      const found = await request(`${config.base}/bucket/${encodeURIComponent(config.bucket)}`, { headers: auth });

      if (found.ok) return;

      const made = await request(`${config.base}/bucket`, {
        body: JSON.stringify({ id: config.bucket, name: config.bucket, public: false }),
        headers: { ...auth, "Content-Type": "application/json" },
        method: "POST",
      });

      if (!made.ok && made.status !== 409 && !/already exists/i.test(await made.text())) {
        throw new Error(`Supabase Storage refused to create the bucket (HTTP ${made.status}).`);
      }
    })().catch((error) => {
      bucketReady = null;
      throw error;
    });

    return bucketReady;
  }

  function notFound(status: number): boolean {
    // Storage answers a missing object with 400 (and an "not_found" body) on
    // some versions and 404 on others.
    return status === 404 || status === 400;
  }

  async function fetchObject(key: string, init: RequestInit = {}) {
    const normalizedKey = normalizeStorageKey(key);
    const response = await request(`${config.base}/object/${objectPath(config.bucket, normalizedKey)}`, {
      ...init,
      cache: "no-store",
      headers: { ...auth, ...(init.headers as Record<string, string> | undefined) },
    });

    if (notFound(response.status)) {
      throw new StorageObjectNotFoundError(normalizedKey);
    }

    if (!response.ok) {
      throw new Error(`Supabase Storage read failed (HTTP ${response.status}).`);
    }

    return { normalizedKey, response };
  }

  async function headObject(key: string): Promise<StorageObjectHead> {
    const normalizedKey = normalizeStorageKey(key);

    try {
      // A one-byte range answers with the total size in Content-Range,
      // without reading the object.
      const { response } = await fetchObject(normalizedKey, { headers: { Range: "bytes=0-0" } });
      const range = response.headers.get("content-range");
      const total = range ? Number(range.split("/").pop()) : Number(response.headers.get("content-length"));

      await response.body?.cancel();

      return {
        bucketName: config.bucket,
        contentLength: Number.isFinite(total) ? total : undefined,
        contentType: response.headers.get("content-type") ?? undefined,
        etag: response.headers.get("etag") ?? undefined,
        exists: true,
        key: normalizedKey,
      };
    } catch (error) {
      if (error instanceof StorageObjectNotFoundError) {
        return { bucketName: config.bucket, exists: false, key: normalizedKey };
      }

      throw error;
    }
  }

  return {
    async deleteObject(key) {
      const normalizedKey = normalizeStorageKey(key);
      const response = await request(`${config.base}/object/${encodeURIComponent(config.bucket)}`, {
        body: JSON.stringify({ prefixes: [normalizedKey] }),
        headers: { ...auth, "Content-Type": "application/json" },
        method: "DELETE",
      });

      if (!response.ok && !notFound(response.status)) {
        throw new Error(`Supabase Storage delete failed (HTTP ${response.status}).`);
      }
    },
    async getObject(key) {
      const { normalizedKey, response } = await fetchObject(key);
      const body = new Uint8Array(await response.arrayBuffer());

      return {
        body,
        bucketName: config.bucket,
        contentLength: body.byteLength,
        contentType: response.headers.get("content-type") ?? undefined,
        etag: response.headers.get("etag") ?? undefined,
        key: normalizedKey,
      };
    },
    async getObjectStream(key) {
      const { normalizedKey, response } = await fetchObject(key);
      const length = Number(response.headers.get("content-length"));

      if (!response.body) {
        throw new StorageObjectNotFoundError(normalizedKey);
      }

      return {
        bucketName: config.bucket,
        contentLength: Number.isFinite(length) && length > 0 ? length : undefined,
        contentType: response.headers.get("content-type") ?? undefined,
        key: normalizedKey,
        stream: response.body,
      };
    },
    headObject,
    async putObject(input) {
      const normalizedKey = normalizeStorageKey(input.key);

      await ensureBucket();

      const response = await request(`${config.base}/object/${objectPath(config.bucket, normalizedKey)}`, {
        body: input.body.slice(), // a copy on its own ArrayBuffer, as fetch() takes it
        headers: {
          ...auth,
          "Content-Type": input.contentType,
          // Without upsert the store refuses a key that is taken: that is the
          // "keep what is there" write.
          "x-upsert": input.keepExisting ? "false" : "true",
        },
        method: "POST",
      });

      if (!response.ok) {
        // A refused write is what was asked for when the object is there.
        if (!input.keepExisting || !(await headObject(normalizedKey)).exists) {
          throw new Error(`Supabase Storage write failed (HTTP ${response.status}).`);
        }
      }

      return { bucketName: config.bucket, key: normalizedKey };
    },
  };
}
