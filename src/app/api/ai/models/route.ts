import { NextResponse } from "next/server";
import { z } from "zod";
import { apiRoute, parseQuery, readJson } from "@/server/http/route";
import { addModel, listModels, providerKeySchema } from "@/server/modules/ai/config";

export const GET = apiRoute(async (req, { ctx }) => {
  const { provider } = parseQuery(req, z.object({ provider: providerKeySchema.optional() }));
  return listModels(ctx, provider);
});

/** Manually add a model id: { providerKey, modelId, capabilities[] }. */
export const POST = apiRoute(async (req, { ctx }) => NextResponse.json(await addModel(ctx, await readJson(req)), { status: 201 }));