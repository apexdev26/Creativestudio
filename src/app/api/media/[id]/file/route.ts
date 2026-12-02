import { apiRoute, uuidParam } from "@/server/http/route";
import { getMediaFile } from "@/server/modules/media/service";
import { contentDisposition } from "@/server/modules/storage";

type P = { id: string };

/** Streams the file to users who can view the company. `?download=1` forces a download. */
export const GET = apiRoute<P>(async (req, { ctx, params }) => {
  const f = await getMediaFile(ctx, uuidParam.parse(params.id));
  const download = req.nextUrl.searchParams.get("download") === "1";
  return new Response(new Uint8Array(f.data), {
    headers: {
      "Content-Type": f.mimeType,
      "Content-Length": String(f.data.length),
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": contentDisposition(download ? "attachment" : "inline", f.filename),
    },
  });
});
