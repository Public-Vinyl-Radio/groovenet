import { NextResponse } from "next/server";
import { SECRET_FILE_KEY_PATTERN, providerIdSchema } from "@groovenet/contracts";
import { bearerIdentity } from "@/server/auth/currentUser";
import {
  ProviderSettingsError,
  providerSettingsService,
} from "@/server/services/providerSettingsService";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; key: string }> };

async function ids(ctx: Ctx) {
  const { id, key } = await ctx.params;
  return providerIdSchema.safeParse(id).success && SECRET_FILE_KEY_PATTERN.test(key)
    ? { id, key }
    : null;
}

function failure(error: unknown, what: string) {
  if (error instanceof ProviderSettingsError) {
    return NextResponse.json(
      { error: error.message },
      { status: error.code === "not_found" ? 404 : 400 },
    );
  }
  console.error(`Failed to ${what}:`, error);
  return NextResponse.json({ error: `Failed to ${what}` }, { status: 500 });
}

/**
 * The provider fetches its own credential (#1724). Only a `provider` or `write` token gets
 * the content, with or without token enforcement: a browser profile, a `read` token and the
 * listener scopes never do, and nothing else in the API returns it.
 */
export async function GET(req: Request, ctx: Ctx) {
  const target = await ids(ctx);
  if (!target) return NextResponse.json({ error: "Invalid provider or file" }, { status: 400 });
  const token = await bearerIdentity(req);
  if (!token || (token.scope !== "provider" && token.scope !== "write")) {
    return NextResponse.json({ error: "A provider token is required" }, { status: 403 });
  }
  try {
    const file = await providerSettingsService.readFile(target.id, target.key);
    if (!file) return NextResponse.json({ error: "No file uploaded" }, { status: 404 });
    return new NextResponse(new Uint8Array(file.content), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "no-store",
        "X-Filename": encodeURIComponent(file.filename),
        "Last-Modified": new Date(file.updated_at).toUTCString(),
      },
    });
  } catch (error) {
    return failure(error, "read the file");
  }
}

/** The owner uploads (or replaces) the file, as multipart `file`. */
export async function PUT(req: Request, ctx: Ctx) {
  const target = await ids(ctx);
  if (!target) return NextResponse.json({ error: "Invalid provider or file" }, { status: 400 });
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file provided" }, { status: 400 });
  }
  try {
    const stored = await providerSettingsService.putFile(
      target.id,
      target.key,
      file.name,
      Buffer.from(await file.arrayBuffer()),
    );
    return NextResponse.json({ file: stored });
  } catch (error) {
    return failure(error, "store the file");
  }
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const target = await ids(ctx);
  if (!target) return NextResponse.json({ error: "Invalid provider or file" }, { status: 400 });
  try {
    return NextResponse.json({
      file: await providerSettingsService.deleteFile(target.id, target.key),
    });
  } catch (error) {
    return failure(error, "remove the file");
  }
}
