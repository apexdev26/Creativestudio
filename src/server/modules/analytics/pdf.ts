import "server-only";
import { getBranding } from "@/server/modules/branding/service";
import { copyrightLine } from "@/lib/branding";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { AuthContext } from "@/server/auth/context";
import { authorizeAnywhere } from "@/server/modules/rbac/access";
import { analyticsBreakdown, analyticsFilterSchema, analyticsOverview, type BreakdownRow } from "./service";

/**
 * Server-side PDF performance report (pdf-lib, standard Helvetica — no native deps or font files).
 * Text is restricted to the WinAnsi character set; anything else is replaced with "?".
 */

const A4 = { w: 595.28, h: 841.89 };
const M = 40;
const INK = rgb(0.1, 0.12, 0.16);
const MUTED = rgb(0.42, 0.45, 0.5);
const LINE = rgb(0.85, 0.87, 0.9);
const BRAND = rgb(0.11, 0.3, 0.85);

const WINANSI_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const safe = (s: unknown) =>
  String(s ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .split("")
    .map((c) => (/[\x20-\x7e\xa0-\xff]/.test(c) || WINANSI_EXTRA.includes(c) ? c : "?"))
    .join("");

function money(v: number | null | undefined, currency: string | null) {
  if (v === null || v === undefined) return "—";
  try {
    return v.toLocaleString("en-US", { style: "currency", currency: currency || "USD", maximumFractionDigits: 2 });
  } catch {
    return `${v.toFixed(2)} ${currency ?? ""}`;
  }
}
const num = (v: number | null | undefined, d = 0) => (v === null || v === undefined ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "—" : `${v.toFixed(2)}%`);

class Writer {
  page!: PDFPage;
  y = 0;
  constructor(
    private doc: PDFDocument,
    readonly font: PDFFont,
    readonly bold: PDFFont,
    private footer: string,
  ) {
    this.newPage();
  }
  newPage() {
    this.page = this.doc.addPage([A4.w, A4.h]);
    this.y = A4.h - M;
    const n = this.doc.getPageCount();
    this.page.drawText(safe(`${this.footer} · page ${n}`), { x: M, y: 20, size: 7, font: this.font, color: MUTED });
  }
  ensure(h: number) {
    if (this.y - h < M) this.newPage();
  }
  text(s: string, opts: { size?: number; bold?: boolean; color?: ReturnType<typeof rgb>; x?: number; gap?: number } = {}) {
    const size = opts.size ?? 10;
    this.ensure(size + 4);
    this.page.drawText(this.fit(safe(s), A4.w - 2 * M - (opts.x ?? 0), size, opts.bold), { x: M + (opts.x ?? 0), y: this.y - size, size, font: opts.bold ? this.bold : this.font, color: opts.color ?? INK });
    this.y -= size + (opts.gap ?? 4);
  }
  fit(s: string, width: number, size: number, bold?: boolean) {
    const f = bold ? this.bold : this.font;
    if (f.widthOfTextAtSize(s, size) <= width) return s;
    let t = s;
    while (t.length > 1 && f.widthOfTextAtSize(`${t}…`, size) > width) t = t.slice(0, -1);
    return `${t}…`;
  }
  heading(s: string) {
    this.ensure(40);
    this.y -= 8;
    this.text(s, { size: 13, bold: true, color: BRAND, gap: 6 });
    this.page.drawLine({ start: { x: M, y: this.y + 2 }, end: { x: A4.w - M, y: this.y + 2 }, thickness: 0.5, color: LINE });
    this.y -= 6;
  }
  table(headers: string[], rows: string[][], widths: number[], align: ("l" | "r")[]) {
    const size = 8;
    const rowH = 14;
    const total = widths.reduce((a, b) => a + b, 0);
    const scale = (A4.w - 2 * M) / total;
    const ws = widths.map((w) => w * scale);
    const draw = (cells: string[], b: boolean) => {
      this.ensure(rowH);
      let x = M;
      cells.forEach((c, i) => {
        const t = this.fit(safe(c), ws[i]! - 6, size, b);
        const tw = (b ? this.bold : this.font).widthOfTextAtSize(t, size);
        this.page.drawText(t, { x: align[i] === "r" ? x + ws[i]! - 3 - tw : x + 3, y: this.y - rowH + 4, size, font: b ? this.bold : this.font, color: b ? MUTED : INK });
        x += ws[i]!;
      });
      this.y -= rowH;
      this.page.drawLine({ start: { x: M, y: this.y }, end: { x: A4.w - M, y: this.y }, thickness: 0.3, color: LINE });
    };
    draw(headers, true);
    for (const r of rows) {
      if (this.y - rowH < M) {
        this.newPage();
        draw(headers, true);
      }
      draw(r, false);
    }
    this.y -= 6;
  }
  bars(series: { label: string; value: number }[], title: string, fmt: (v: number) => string) {
    const h = 110;
    this.ensure(h + 30);
    this.text(title, { size: 9, bold: true, color: MUTED });
    const top = this.y;
    const maxV = Math.max(...series.map((s) => s.value), 0);
    const width = A4.w - 2 * M;
    const bw = series.length ? width / series.length : width;
    series.forEach((s, i) => {
      const bh = maxV ? (s.value / maxV) * (h - 20) : 0;
      this.page.drawRectangle({ x: M + i * bw + bw * 0.15, y: top - h + 14, width: Math.max(1, bw * 0.7), height: bh, color: BRAND, opacity: 0.85 });
    });
    this.page.drawLine({ start: { x: M, y: top - h + 14 }, end: { x: A4.w - M, y: top - h + 14 }, thickness: 0.5, color: LINE });
    if (series.length) {
      this.page.drawText(safe(series[0]!.label), { x: M, y: top - h + 3, size: 7, font: this.font, color: MUTED });
      const last = safe(series.at(-1)!.label);
      this.page.drawText(last, { x: A4.w - M - this.font.widthOfTextAtSize(last, 7), y: top - h + 3, size: 7, font: this.font, color: MUTED });
      this.page.drawText(safe(`max ${fmt(maxV)}`), { x: M, y: top - 8, size: 7, font: this.font, color: MUTED });
    }
    this.y = top - h - 6;
  }
}

const perfCols = (r: BreakdownRow) => [money(r.spend, r.currency), num(r.impressions), num(r.clicks), pct(r.ctr), money(r.cpc, r.currency), num(r.leads), money(r.cpl, r.currency), num(r.conversions), r.roas === null ? "—" : `${r.roas.toFixed(2)}x`];
const PERF_HEAD = ["Spend", "Impr.", "Clicks", "CTR", "CPC", "Leads", "CPL", "Conv.", "ROAS"];
const PERF_W = [9, 9, 7, 6, 7, 6, 8, 6, 6];
const PERF_A: ("l" | "r")[] = PERF_HEAD.map(() => "r");

export async function analyticsPdf(ctx: AuthContext, raw: unknown, meta: { scopeLabel: string }) {
  await authorizeAnywhere(ctx, "data.export");
  const f = analyticsFilterSchema.parse(raw ?? {});
  // Exports only cover companies where the caller holds both analytics.view and data.export.
  const ex = { forExport: true };
  const [overview, byCompany, byCampaign, byCreative, byWeek] = await Promise.all([
    analyticsOverview(ctx, f, ex),
    analyticsBreakdown(ctx, { ...f, by: "company", limit: 50 }, ex),
    analyticsBreakdown(ctx, { ...f, by: "campaign", limit: 15 }, ex),
    f.platform || f.placement ? Promise.resolve({ rows: [] as BreakdownRow[] }) : analyticsBreakdown(ctx, { ...f, by: "creative", sort: "leads", limit: 10 }, ex),
    analyticsBreakdown(ctx, { ...f, by: "week", limit: 60 }, ex),
  ]);
  const doc = await PDFDocument.create();
  doc.setTitle(`Performance report ${overview.range.from} to ${overview.range.to}`);
  const brand = await getBranding(ctx.organizationId);
  doc.setProducer(brand.appName);
  doc.setCreator(brand.appName);
  const w = new Writer(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold), `${brand.appName} · ${brand.companyName} · ${overview.range.from} – ${overview.range.to}`);

  w.text("Meta advertising performance report", { size: 18, bold: true, gap: 6 });
  w.text(`${brand.companyName} · ${meta.scopeLabel}`, { size: 10, color: MUTED });
  w.text(`Period: ${overview.range.from} to ${overview.range.to} (${overview.range.days} days) · compared with ${overview.range.prevFrom} to ${overview.range.prevTo}`, { size: 9, color: MUTED });
  w.text(`Generated ${new Date().toISOString().replace("T", " ").slice(0, 16)} UTC · data last synced ${overview.freshness.newest ? new Date(overview.freshness.newest).toISOString().slice(0, 16).replace("T", " ") : "never"} UTC`, { size: 9, color: MUTED, gap: 10 });

  w.heading("Summary");
  if (!overview.totals.length) w.text("No synced performance data for this period and filter.", { color: MUTED });
  for (const t of overview.totals) {
    const p = overview.previous.find((x) => x.currency === t.currency);
    const delta = (a: number, b: number | undefined) => (b ? ` (${a >= b ? "+" : ""}${(((a - b) / b) * 100).toFixed(1)}% vs prev.)` : "");
    w.text(`${t.currency ?? "Unknown currency"}`, { bold: true, size: 10 });
    w.table(
      ["Metric", "Value", "Metric", "Value"],
      [
        ["Spend", money(t.spend, t.currency) + delta(t.spend, p?.spend), "Leads", num(t.leads) + delta(t.leads, p?.leads)],
        ["Impressions", num(t.impressions), "Cost per lead", money(t.cpl, t.currency)],
        ["Reach (sum of daily)", num(t.reach), "Conversions", num(t.conversions)],
        ["Frequency (approx.)", num(t.frequency, 2), "Cost per conversion", money(t.costPerConversion, t.currency)],
        ["Clicks / link clicks", `${num(t.clicks)} / ${num(t.linkClicks)}`, "Conversion rate", pct(t.conversionRate)],
        ["CTR", pct(t.ctr), "ROAS", t.roas === null ? "—" : `${t.roas.toFixed(2)}x`],
        ["CPC / CPM", `${money(t.cpc, t.currency)} / ${money(t.cpm, t.currency)}`, "Engagement / video views", `${num(t.engagement)} / ${num(t.videoViews)}`],
      ],
      [14, 18, 14, 18],
      ["l", "r", "l", "r"],
    );
  }
  if (!overview.mixedCurrency && overview.series.length) {
    w.bars(overview.series.map((s) => ({ label: s.key, value: s.spend })), "Daily spend", (v) => money(v, overview.currencies[0] ?? null));
  } else if (overview.mixedCurrency) {
    w.text("Accounts use different currencies, so money is reported per currency and the daily chart is omitted.", { size: 8, color: MUTED });
  }

  if (byCompany.rows.length > 1 || (byCompany.rows.length === 1 && !f.companyId)) {
    w.heading("Company comparison");
    w.table(["Company", "Cur.", ...PERF_HEAD], byCompany.rows.map((r) => [r.label, r.currency ?? "", ...perfCols(r)]), [22, 5, ...PERF_W], ["l", "l", ...PERF_A]);
  }
  if (byCampaign.rows.length) {
    w.heading("Top campaigns by spend");
    w.table(["Campaign", "Cur.", ...PERF_HEAD], byCampaign.rows.map((r) => [r.label, r.currency ?? "", ...perfCols(r)]), [22, 5, ...PERF_W], ["l", "l", ...PERF_A]);
  }
  if (byCreative.rows.length) {
    w.heading("Top creatives by leads");
    w.table(["Creative", "Cur.", ...PERF_HEAD], byCreative.rows.map((r) => [r.label, r.currency ?? "", ...perfCols(r)]), [22, 5, ...PERF_W], ["l", "l", ...PERF_A]);
  }
  if (byWeek.rows.length) {
    w.heading("Weekly performance");
    w.table(["Week of", "Cur.", ...PERF_HEAD], byWeek.rows.map((r) => [r.label, r.currency ?? "", ...perfCols(r)]), [14, 5, ...PERF_W], ["l", "l", ...PERF_A]);
  }
  w.heading("Notes");
  for (const n of overview.notes) w.text(`• ${n}`, { size: 8, color: MUTED });
  w.text("• Figures come from Meta's Insights API via this platform's sync; Meta Ads Manager remains the source of truth for billing.", { size: 8, color: MUTED });
  w.text(copyrightLine(brand), { size: 8, color: MUTED });

  const bytes = await doc.save();
  return { filename: `apex-performance-${overview.range.from}_to_${overview.range.to}.pdf`, bytes };
}
