/**
 * In-memory fake of the Graph / Marketing API endpoints we use. Records every request so tests can
 * assert exactly what would have been sent to Meta (status PAUSED, no token in URLs, etc.).
 * Nothing here ever reaches the network.
 */
export interface Recorded {
  method: string;
  path: string;
  params: Record<string, string>;
  headers: Record<string, string>;
  url: string;
}

export function createFakeMeta() {
  const calls: Recorded[] = [];
  const state = {
    tokenError: false,
    previewBody: '<iframe src="https://www.facebook.com/ads/api/preview_iframe.php?d=abc&amp;t=1" width="540"></iframe>',
    statuses: new Map<string, string>([["c1", "ACTIVE"]]),
    /** Live daily budgets (minor units, as strings like the Graph API) for campaigns read by GET <id>. */
    budgets: new Map<string, string>([["c1", "5000"]]),
    failCreatives: 0,
    imageCounter: 0,
  };
  const ok = (body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", ...headers } });
  const err = (status: number, error: Record<string, unknown>) => new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json" } });
  const page = (data: unknown[]) => ok({ data, paging: { cursors: { after: "x" } } });

  async function fetchImpl(input: string, init: RequestInit = {}): Promise<Response> {
    const u = new URL(input);
    const method = (init.method ?? "GET").toUpperCase();
    const path = u.pathname.replace(/^\/v\d+\.\d+\//, "");
    const params = Object.fromEntries(method === "POST" ? new URLSearchParams(String(init.body ?? "")) : u.searchParams);
    calls.push({ method, path, params, headers: (init.headers ?? {}) as Record<string, string>, url: input });

    if (state.tokenError && path !== "oauth/access_token") {
      return err(400, { message: "Error validating access token: Session has expired", type: "OAuthException", code: 190, error_subcode: 463, fbtrace_id: "TRACE1" });
    }
    const key = `${method} ${path}`;
    switch (key) {
      case "GET oauth/access_token":
        if (params.code === "bad") return err(400, { message: "Invalid verification code format.", code: 100 });
        return ok(params.fb_exchange_token ? { access_token: "LONG_LIVED_TOKEN_zz99", expires_in: 5184000 } : { access_token: "SHORT_TOKEN" });
      case "GET debug_token":
        return ok({ data: { is_valid: true, expires_at: 0 } });
      case "GET me":
        return ok({ id: "100200300", name: "Fake Meta User" });
      case "GET me/permissions":
        return ok({ data: ["ads_management", "ads_read", "business_management", "pages_show_list", "pages_read_engagement", "pages_manage_ads", "instagram_basic"].map((p) => ({ permission: p, status: "granted" })) });
      case "DELETE me/permissions":
        return ok({ success: true });
      case "GET me/adaccounts":
        return page([
          { id: "act_1110001111", account_id: "1110001111", name: "Ohio Ads", currency: "USD", timezone_name: "America/New_York", account_status: 1, amount_spent: "123400", business: { id: "555" } },
          { id: "act_2220002222", account_id: "2220002222", name: "Texas Ads", currency: "USD", account_status: 1 },
        ]);
      case "GET me/accounts":
        return page([{ id: "9000000001", name: "Ohio Page", category: "Health", tasks: ["ADVERTISE"], instagram_business_account: { id: "17800", username: "ohio_care" } }]);
      case "GET me/businesses":
        return page([{ id: "555", name: "Apex Biz", verification_status: "verified" }]);
      case "GET act_1110001111/campaigns":
        return page([{ id: "c1", name: "Leads Q4", objective: "OUTCOME_LEADS", status: state.statuses.get("c1"), effective_status: state.statuses.get("c1"), daily_budget: "5000", special_ad_categories: [], created_time: "2026-11-01T00:00:00+0000", updated_time: "2026-11-20T00:00:00+0000" }]);
      case "GET act_1110001111/adsets":
        return page([{ id: "s1", name: "Ohio 25-65", campaign_id: "c1", status: "ACTIVE", effective_status: "ACTIVE", optimization_goal: "LEAD_GENERATION", billing_event: "IMPRESSIONS", targeting: { geo_locations: { countries: ["US"] } } }]);
      case "GET act_1110001111/ads":
        return page([{ id: "a1", name: "Caregiver ad", adset_id: "s1", status: "ACTIVE", effective_status: "ACTIVE", creative: { id: "cr1" } }]);
      case "GET act_2220002222/campaigns":
      case "GET act_2220002222/adsets":
      case "GET act_2220002222/ads":
      case "GET act_2220002222/insights":
        return page([]);
      case "GET act_1110001111/insights":
        if (params.level === "campaign" && params.breakdowns) {
          return page([
            { campaign_id: "c1", date_start: "2026-11-21", publisher_platform: "facebook", platform_position: "feed", spend: "30.00", impressions: "3000", reach: "2000", clicks: "60", inline_link_clicks: "45", actions: [{ action_type: "lead", value: "3" }] },
            { campaign_id: "c1", date_start: "2026-11-21", publisher_platform: "instagram", platform_position: "story", spend: "10.00", impressions: "1000", reach: "1000", clicks: "20", inline_link_clicks: "15", actions: [{ action_type: "lead", value: "1" }] },
            { campaign_id: "c1", date_start: "2026-11-22", publisher_platform: "facebook", platform_position: "feed", spend: "60.00", impressions: "6000", reach: "4000", clicks: "120", inline_link_clicks: "90", actions: [{ action_type: "lead", value: "6" }] },
          ]);
        }
        if (params.level === "ad") {
          return page([
            { ad_id: "a1", adset_id: "s1", campaign_id: "c1", date_start: "2026-11-21", spend: "40.00", impressions: "4000", reach: "3000", clicks: "80", inline_link_clicks: "60", actions: [{ action_type: "lead", value: "4" }, { action_type: "post_engagement", value: "25" }] },
            { ad_id: "a1", adset_id: "s1", campaign_id: "c1", date_start: "2026-11-22", spend: "60.00", impressions: "6000", reach: "4000", clicks: "120", inline_link_clicks: "90", actions: [{ action_type: "lead", value: "6" }, { action_type: "purchase", value: "2" }], action_values: [{ action_type: "purchase", value: "300.00" }] },
          ]);
        }
        if (params.level === "campaign") {
          return page([
            { campaign_id: "c1", date_start: "2026-11-21", spend: "40.00", impressions: "4000", reach: "3000", clicks: "80", inline_link_clicks: "60", actions: [{ action_type: "lead", value: "4" }, { action_type: "onsite_conversion.lead_grouped", value: "4" }] },
            { campaign_id: "c1", date_start: "2026-11-22", spend: "60.00", impressions: "6000", reach: "4000", clicks: "120", inline_link_clicks: "90", actions: [{ action_type: "lead", value: "6" }] },
          ]);
        }
        return page([
          { date_start: "2026-11-21", spend: "40.00", impressions: "4000", reach: "3000", clicks: "80", inline_link_clicks: "60", actions: [{ action_type: "lead", value: "4" }] },
          { date_start: "2026-11-22", spend: "60.00", impressions: "6000", reach: "4000", clicks: "120", inline_link_clicks: "90", actions: [{ action_type: "lead", value: "6" }] },
        ]);
      case "POST act_1110001111/campaigns":
        return ok({ id: "c_new" });
      case "POST act_1110001111/adsets":
        return ok({ id: "s_new" });
      case "POST act_1110001111/adimages":
        return ok({ images: { "upload.png": { hash: `imghash${++state.imageCounter}` } } });
      case "POST act_1110001111/adcreatives":
        if (state.failCreatives > 0) {
          state.failCreatives--;
          return err(400, { message: "Invalid parameter", code: 100, error_user_msg: "The image is too small.", fbtrace_id: "TRACE2" });
        }
        return ok({ id: "cr_new" });
      case "GET act_1110001111/generatepreviews":
        return ok({ data: [{ body: state.previewBody }] });
      case "POST act_1110001111/ads":
        return ok({ id: "a_new" });
      case "POST c1":
        if (params.status) state.statuses.set("c1", params.status);
        if (params.daily_budget) state.budgets.set("c1", params.daily_budget);
        return ok({ success: true });
      case "GET c1":
        return ok({ id: "c1", name: "Leads Q4", status: state.statuses.get("c1"), effective_status: state.statuses.get("c1"), daily_budget: state.budgets.get("c1") });
      case "POST c1/copies":
        return ok({ copied_campaign_id: "c1_copy", ad_object_ids: [] });
      case "GET cr1/previews":
        return ok({ data: [{ body: state.previewBody }] });
    }
    // Generic campaign writes/reads for extra test campaigns (c2, c3, …).
    const generic = /^c\d+$/.exec(path);
    if (generic && method === "POST") {
      if (params.status) state.statuses.set(path, params.status);
      if (params.daily_budget) state.budgets.set(path, params.daily_budget);
      return ok({ success: true });
    }
    if (generic && method === "GET") return ok({ id: path, status: state.statuses.get(path) ?? "ACTIVE", effective_status: state.statuses.get(path) ?? "ACTIVE", daily_budget: state.budgets.get(path) });
    return err(404, { message: `Fake Meta: unhandled ${key}`, code: 803 });
  }

  return { fetchImpl, calls, state, posts: () => calls.filter((c) => c.method === "POST") };
}
