import { useEffect, useMemo, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import {
  ArrowLeft, Search, Users, Phone, Mail, Copy, ExternalLink, ShieldCheck,
  RefreshCw, Pause, Play, Settings2, Filter,
} from "lucide-react";
import { useLocation } from "wouter";

type Lead = {
  id: number;
  name: string;
  category: string;
  city: string;
  country: string;
  website: string | null;
  phone: string | null;
  email: string | null;
  contactPage?: string | null;
  sourceUrl: string;
  score: number;
  status: string;
  notes: string | null;
  qualificationReason?: string | null;
  outreachChannel?: string | null;
  lastOutreachAt?: Date | null;
  createdAt?: Date;
};

const ARAB_MARKETS = [
  "Algeria", "Bahrain", "Comoros", "Djibouti", "Egypt", "Iraq", "Jordan", "Kuwait",
  "Lebanon", "Libya", "Mauritania", "Morocco", "Oman", "Palestine", "Qatar",
  "Saudi Arabia", "Somalia", "Sudan", "Syria", "Tunisia", "United Arab Emirates", "Yemen",
] as const;

const PIPELINE_STATUSES = [
  "discovered", "qualified", "replied", "interested", "negotiation", "payment_pending", "converted",
  "not_interested", "opted_out", "new", "reviewed", "contacted",
] as const;

const FILTER_STATUSES = [
  "discovered", "qualified", "awaiting_review", "approved_outreach", "contact_pending",
  "message_sent", "contacted", "replied", "interested", "negotiation", "payment_pending",
  "converted", "not_interested", "opted_out", "new", "reviewed",
] as const;

const STATUS_LABELS: Record<string, string> = {
  discovered: "Discovered",
  qualified: "Qualified",
  awaiting_review: "Awaiting review",
  approved_outreach: "Approved for outreach",
  message_sent: "Message sent",
  replied: "Replied",
  interested: "Interested",
  negotiation: "Negotiation",
  payment_pending: "Payment pending",
  converted: "Converted",
  not_interested: "Not interested",
  opted_out: "Opted out",
  new: "New",
  reviewed: "Reviewed",
  contact_pending: "Contact pending",
  contacted: "Contacted",
};

function formatNgn(n: number) {
  return `₦${n.toLocaleString("en-NG")}`;
}

export default function LeadHunter() {
  const auth = useAuth();
  const [, setLocation] = useLocation();
  const [city, setCity] = useState("Dubai");
  const [additionalCitiesText, setAdditionalCitiesText] = useState("");
  const [country, setCountry] = useState("United Arab Emirates");
  const [category, setCategory] = useState<"all" | "shop" | "office" | "amenity" | "craft">("all");
  const [dailyTarget, setDailyTarget] = useState(5);
  const [messageLead, setMessageLead] = useState<Lead | null>(null);
  const [filterStatus, setFilterStatus] = useState<string>("");
  const [filterHasWebsite, setFilterHasWebsite] = useState<"any" | "yes" | "no">("no");
  const [showPricing, setShowPricing] = useState(false);
  const [priceEdits, setPriceEdits] = useState<Record<string, { normalNgn: number; discountNgn: number | null; discountAltNgn: number | null }>>({});

  const isAdmin = auth.user?.role === "admin";
  const listInput = useMemo(() => ({
    status: filterStatus || undefined,
    hasWebsite: filterHasWebsite,
    country: country || undefined,
  }), [filterStatus, filterHasWebsite, country]);

  const leads = trpc.leads.list.useQuery(listInput, { enabled: isAdmin, retry: false });
  const approvals = trpc.workflows.approvals.list.useQuery(undefined, { enabled: isAdmin, retry: false });
  const pipeline = trpc.leads.pipelineSummary.useQuery(undefined, { enabled: isAdmin, retry: false });
  const jobs = trpc.leads.discoveryJob.useQuery(undefined, { enabled: isAdmin, retry: false });
  const prices = trpc.leads.prices.useQuery(undefined, { enabled: isAdmin && showPricing, retry: false });
  const campaignTasks = trpc.workflows.tasks.list.useQuery(undefined, { enabled: isAdmin, refetchInterval: 3000, refetchIntervalInBackground: true, retry: false });
  const diagnostics = trpc.leadCampaigns.diagnostics.useQuery(undefined, { enabled: isAdmin, refetchInterval: 10000, refetchIntervalInBackground: true, retry: false });
  const utils = trpc.useUtils();
  const leadAdvance = trpc.leadCampaigns.advance.useMutation();
  const leadStop = trpc.leadCampaigns.stop.useMutation({
    onSuccess: async () => { await campaignTasks.refetch(); window.alert("Lead Hunter stopped. No outreach was sent."); },
    onError: error => window.alert(error.message),
  });
  const advancingRef = useRef(false);
  const campaignTask = (campaignTasks.data ?? []).find(task => task.title === "Lead Hunter restaurant campaign" && ["pending", "running"].includes(task.status));
  const latestCampaignTask = campaignTask ?? (campaignTasks.data ?? []).find(task => task.title === "Lead Hunter restaurant campaign");
  const campaignDetail = (() => {
    if (!latestCampaignTask?.detail) return null;
    try { return JSON.parse(latestCampaignTask.detail) as { requestedMaximum?: number; totalSaved?: number; completedMarkets?: number; totalMarkets?: number; activeMarket?: { city?: string; country?: string } | null; lastError?: string | null; leads?: Lead[] }; }
    catch { return null; }
  })();
  useEffect(() => {
    if (!campaignTask) return;
    const advance = async () => {
      if (advancingRef.current) return;
      advancingRef.current = true;
      try {
        await leadAdvance.mutateAsync();
        await Promise.all([campaignTasks.refetch(), diagnostics.refetch()]);
        await utils.leads.list.invalidate();
        await utils.leads.pipelineSummary.invalidate();
      } catch (error) {
        console.warn("[Lead Hunter] background advance failed", error);
      } finally {
        advancingRef.current = false;
      }
    };
    void advance();
    const timer = window.setInterval(() => void advance(), 2000);
    return () => window.clearInterval(timer);
  }, [campaignTask?.id]);

  const startCampaign = trpc.leadCampaigns.start.useMutation({
    onSuccess: async result => {
      await Promise.all([campaignTasks.refetch(), diagnostics.refetch()]);
      window.alert(`Lead Hunter queued ${result.cityCount} city search${result.cityCount === 1 ? "" : "es"}, starting with ${result.city}, ${result.country}. One city is processed per worker request. Results are saved immediately and the search continues after you close the app. No email is sent.`);
    },
    onError: error => window.alert(error.message),
  });
  const setTarget = trpc.leads.setDiscoveryTarget.useMutation({
    onSuccess: () => utils.leads.discoveryJob.invalidate(),
    onError: error => window.alert(error.message),
  });
  const resumeDiscovery = trpc.leads.resumeDiscovery.useMutation({
    onSuccess: () => utils.leads.discoveryJob.invalidate(),
  });
  const update = trpc.leads.updateStatus.useMutation({
    onSuccess: () => {
      utils.leads.list.invalidate();
      utils.leads.pipelineSummary.invalidate();
    },
  });
  const requestApproval = trpc.leads.requestOutreachApproval.useMutation({
    onSuccess: async () => {
      await utils.leads.list.invalidate();
      window.alert("Outreach draft submitted for owner approval. Approve it in Approval Center, then send.");
    },
    onError: error => window.alert(error.message),
  });
  const sendEmail = trpc.leads.sendEmail.useMutation({
    onSuccess: async () => {
      await utils.leads.list.invalidate();
      window.alert("Approved email sent through your connected Gmail.");
    },
    onError: error => window.alert(error.message),
  });
  const upsertPrice = trpc.leads.upsertPrice.useMutation({
    onSuccess: () => {
      utils.leads.prices.invalidate();
      window.alert("Price published.");
    },
    onError: error => window.alert(error.message),
  });

  const rows = leads.data ?? [];
  const counts = useMemo(() => ({
    total: rows.length,
    qualified: rows.filter(x => x.score >= 40).length,
    contactable: rows.filter(x => x.phone || x.email).length,
  }), [rows]);
  const pipelineCounts = pipeline.data ?? {};
  const activeJob = (jobs.data ?? []).find(
    j => j.city.toLowerCase() === city.toLowerCase() && j.country.toLowerCase() === country.toLowerCase() && j.category === category,
  );

  const getPortfolioSample = (lead: Lead): { label: string; url: string } | null => {
    const business = `${lead.name} ${lead.category}`.toLowerCase();
    const matches: Array<{ terms: string[]; label: string; url: string }> = [
      { terms: ["sushi", "japanese restaurant"], label: "Sushi Point", url: "https://sushipoint-dutugnzp.manus.space" },
      { terms: ["al basha", "shawarma", "levantine", "arabic restaurant"], label: "Al Basha", url: "https://albasha-pdzm3esl.manus.space" },
      { terms: ["restaurant", "food", "cafe", "catering", "bakery", "dining", "eatery", "grill"], label: "Danat Food", url: "https://danatfood-wvuedjkp.manus.space" },
      { terms: ["spa", "salon", "beauty", "wellness", "massage", "skincare"], label: "Velara Spa", url: "https://velaraspa-apkhkssb.manus.space" },
      { terms: ["thobe", "abaya", "traditional clothing", "tailor", "menswear"], label: "Thobe Atelier", url: "https://thobeatelier-cvlg7zk9.manus.space" },
      { terms: ["jewellery", "jewelry", "accessories", "watch", "pandora"], label: "Pandora", url: "https://pandora-kybhmlsg.manus.space" },
      { terms: ["real estate", "property", "estate agent", "realtor", "housing"], label: "Footy Homes", url: "https://footyhomes-vnv3ue9o.manus.space" },
      { terms: ["fashion", "clothing", "apparel", "boutique", "garment"], label: "Ozoza Fashion", url: "https://ozozafashionimproved.vercel.app" },
      { terms: ["software", "technology", "tech", "saas", "it services", "dashboard"], label: "J.A.R.V.I.S Dashboard", url: "https://jarvisdash-yqasfxkt.manus.space" },
    ];
    const match = matches.find(sample => sample.terms.some(term => business.includes(term)));
    if (match) return { label: match.label, url: match.url };
    if (/restaurant|food|cafe|eatery|dining|grill/i.test(business)) {
      return { label: "Al Basha", url: "https://albasha-pdzm3esl.manus.space" };
    }
    return null;
  };

  const draft = (lead: Lead) => {
    const sample = getPortfolioSample(lead);
    const sampleLine = sample ? ` Relevant example: ${sample.label} — ${sample.url}.` : "";
    return `Hello ${lead.name}, I came across your business in ${lead.city}. I help businesses improve their online presence with professional websites and AI customer-support assistants.${sampleLine} Would you be open to seeing how a similar approach could work for your business? If this isn't relevant, no worries; let me know and I won't follow up.`;
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      window.alert("Copied. Review and personalize it before contacting the business.");
    } catch {
      window.alert("Clipboard access is unavailable on this device.");
    }
  };

  if (auth.loading) {
    return (
      <main className="auth-screen">
        <section className="auth-card">
          <p>Loading Lead Hunter…</p>
        </section>
      </main>
    );
  }

  if (!isAdmin) {
    return (
      <main className="auth-screen">
        <section className="auth-card" style={{ maxWidth: 420 }}>
          <ShieldCheck size={28} />
          <h1>Owner only</h1>
          <p className="section-muted">Lead Hunter is restricted to the platform owner. Ordinary customer accounts cannot access prospect records.</p>
          <button className="secondary-action" onClick={() => setLocation("/")}>
            <ArrowLeft size={14} /> Back
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="workspace-page" style={{ padding: "20px 16px 48px", maxWidth: 1100, margin: "0 auto" }}>
      <header style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 20 }}>
        <div>
          <button className="text-action" onClick={() => setLocation("/")} style={{ marginBottom: 8 }}>
            <ArrowLeft size={14} /> Dashboard
          </button>
          <span className="page-kicker">LEADS & OUTREACH</span>
          <h1 style={{ margin: "4px 0" }}>Lead Hunter</h1>
          <p className="section-muted" style={{ maxWidth: 560 }}>
            Discover businesses without a public website, qualify them with transparent evidence, and run outreach only after your explicit approval.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <button className="secondary-action" onClick={() => setShowPricing(v => !v)}>
            <Settings2 size={14} /> Pricing
          </button>
          <button className="secondary-action" onClick={() => { leads.refetch(); jobs.refetch(); pipeline.refetch(); }}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </header>

      <section className="pipeline-strip" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(120px,1fr))", gap: 10, marginBottom: 20 }}>
        {[
          ["Discovered", pipelineCounts.discovered ?? pipelineCounts.new ?? 0],
          ["Qualified", pipelineCounts.qualified ?? counts.qualified],
          ["Awaiting review", pipelineCounts.awaiting_review ?? 0],
          ["Sent", (pipelineCounts.message_sent ?? 0) + (pipelineCounts.contacted ?? 0)],
          ["Interested", pipelineCounts.interested ?? 0],
          ["Converted", pipelineCounts.converted ?? 0],
        ].map(([label, value]) => (
          <div key={String(label)} className="surface-panel" style={{ padding: "12px 14px" }}>
            <span className="section-eyebrow">{label}</span>
            <strong style={{ display: "block", fontSize: 22 }}>{value}</strong>
          </div>
        ))}
      </section>

      <section className="surface-panel" style={{ padding: 16, marginBottom: 16, display: "grid", gap: 12 }}>
        <div className="panel-heading">
          <div>
            <span className="section-eyebrow">DISCOVERY</span>
            <h2 style={{ margin: 0 }}>Market & daily target</h2>
          </div>
          {activeJob && (
            <span className="section-muted">
              Today: {activeJob.discoveredToday}/{activeJob.dailyTarget} · {STATUS_LABELS[activeJob.status] ?? activeJob.status}
              {activeJob.lastError ? ` · ${activeJob.lastError}` : ""}
            </span>
          )}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "end" }}>
          <label style={{ display: "grid", gap: 4 }}>
            <span className="section-muted">Country</span>
            <select value={country} onChange={e => setCountry(e.target.value)} style={{ minWidth: 180 }}>
              {ARAB_MARKETS.map(market => <option key={market} value={market}>{market}</option>)}
            </select>
          </label>
          <label style={{ display: "grid", gap: 4 }}>
            <span className="section-muted">City / region</span>
            <input value={city} onChange={e => setCity(e.target.value)} style={{ minWidth: 140 }} />
          </label>
          <label style={{ display: "grid", gap: 4, minWidth: 220 }}>
            <span className="section-muted">Next cities (optional, one per line)</span>
            <textarea value={additionalCitiesText} onChange={e => setAdditionalCitiesText(e.target.value)} rows={2} placeholder="Riyadh&#10;Jeddah&#10;Doha" style={{ minWidth: 220, resize: "vertical" }} />
          </label>
          <label style={{ display: "grid", gap: 4 }}>
            <span className="section-muted">Category</span>
            <select value={category} onChange={e => setCategory(e.target.value as typeof category)}>
              <option value="all">All suitable</option>
              <option value="shop">Shops</option>
              <option value="office">Offices</option>
              <option value="amenity">Services</option>
              <option value="craft">Crafts</option>
            </select>
          </label>
          <label style={{ display: "grid", gap: 4 }}>
            <span className="section-muted">Daily target</span>
            <input
              type="number"
              min={5}
              max={1000}
              value={dailyTarget}
              onChange={e => setDailyTarget(Number(e.target.value) || 40)}
              style={{ width: 100 }}
            />
          </label>
          <button
            className="secondary-action"
            disabled={setTarget.isPending}
            onClick={() => setTarget.mutate({ country, city, category, dailyTarget })}
          >
            Save target
          </button>
          <button
            className="primary-action"
            disabled={startCampaign.isPending || Boolean(campaignTask)}
            onClick={() => {
              const additionalCities = [...new Set(additionalCitiesText.split(/[\r\n,]+/).map(value => value.trim()).filter(value => value.length >= 2 && value.toLowerCase() !== city.trim().toLowerCase()))].slice(0, 19);
              startCampaign.mutate({ city, additionalCities, country, category, limit: 5 });
            }}
          >
            <Search size={14} /> {startCampaign.isPending ? "Queueing…" : campaignTask ? "Search running…" : "Start 5-lead search"}
          </button>
          {activeJob?.status === "paused" && (
            <button className="secondary-action" disabled={resumeDiscovery.isPending} onClick={() => resumeDiscovery.mutate({ country, city, category })}>
              <Play size={14} /> Resume discovery
            </button>
          )}
        </div>
        <p className="section-muted" style={{ margin: 0, fontSize: 13 }}>
          Initial markets: 22 Arab countries. Free discovery uses OpenStreetMap / Overpass public tags. Google Places is planned as a second source but remains disabled until an API key and an explicit spend limit are configured. No-website businesses are saved even when the public listing has no email or phone. Contact details are optional; no target padding.
        </p>
      </section>

      {latestCampaignTask && <section className="surface-panel" style={{ padding: 16, marginBottom: 16, display: "grid", gap: 8 }}>
        <div className="panel-heading"><div><span className="section-eyebrow">BACKGROUND SEARCH</span><h2 style={{ margin: 0 }}>Lead Hunter progress</h2></div><span className="section-muted">{latestCampaignTask?.status ?? "Idle"}</span></div>
        {campaignDetail && <><strong>{campaignDetail.totalSaved ?? 0} / {campaignDetail.requestedMaximum ?? 5} saved</strong>
          <span className="section-muted">{campaignDetail.activeMarket?.city ? `Current city: ${campaignDetail.activeMarket.city}, ${campaignDetail.activeMarket.country}` : `${campaignDetail.completedMarkets ?? 0} / ${campaignDetail.totalMarkets ?? 1} cities processed`}</span>
          {campaignDetail.lastError && <p role="alert" className="section-muted">Last city error: {campaignDetail.lastError}</p>}
          {(campaignDetail.leads ?? []).map(lead => <div key={lead.id} className="lead-campaign-chat-row"><b>{lead.name}</b><small>{lead.city}, {lead.country} · Score {lead.score}</small><small>{lead.email ?? "No public email"} · {lead.phone ?? "No public phone"}</small><a href={lead.sourceUrl} target="_blank" rel="noreferrer">Open source record</a></div>)}
        </>}
        {campaignTask && <><span className="section-muted">The scheduled worker continues this search while the app is closed. One city is processed per worker job.</span><button className="secondary-action" disabled={leadStop.isPending} onClick={() => leadStop.mutate()}><Pause size={14}/> {leadStop.isPending ? "Stopping…" : "Stop search"}</button></>}
      </section>}
      <section className="surface-panel" style={{ padding: 16, marginBottom: 16, display: "grid", gap: 8 }}>
        <div className="panel-heading"><div><span className="section-eyebrow">JOB DIAGNOSTICS</span><h2 style={{ margin: 0 }}>Last errors</h2></div><button className="secondary-action" onClick={() => void diagnostics.refetch()}><RefreshCw size={14}/> Refresh</button></div>
        {diagnostics.isLoading ? <p className="section-muted">Reading saved job errors…</p> : diagnostics.isError ? <p role="alert" className="section-muted">{diagnostics.error.message}</p> : (diagnostics.data?.backgroundJobs ?? []).slice(0, 5).map(job => <div key={job.id} className="lead-campaign-chat-row"><b>Job #{job.id} · {job.status} · attempt {job.attempts}</b><small>{job.city ?? "Unknown city"}{job.country ? `, ${job.country}` : ""}</small>{job.lastError && <small role="alert">{job.lastError}</small>}</div>)}
        {(diagnostics.data?.discoveryJobs ?? []).slice(0, 5).map(job => job.lastError ? <div key={"discovery-" + job.id} className="lead-campaign-chat-row"><b>{job.city}, {job.country}</b><small role="alert">{job.lastError}</small></div> : null)}
        {!diagnostics.isLoading && !diagnostics.isError && !(diagnostics.data?.backgroundJobs?.length) && !(diagnostics.data?.discoveryJobs?.length) && <p className="section-muted">No saved Lead Hunter job errors or job records were found.</p>}
      </section>

      {showPricing && (
        <section className="surface-panel" style={{ padding: 16, marginBottom: 16, display: "grid", gap: 12 }}>
          <div>
            <span className="section-eyebrow">OWNER PRICING</span>
            <h2 style={{ margin: 0 }}>Reference offers (NGN)</h2>
            <p className="section-muted" style={{ margin: "4px 0 0" }}>
              Editable launch reference prices. Discounts are never auto-applied without your authorization. Local-currency display requires a reliable FX source; Naira is always preserved.
            </p>
          </div>
          {(prices.data ?? []).map(price => {
            const edit = priceEdits[price.serviceKey] ?? {
              normalNgn: price.normalNgn,
              discountNgn: price.discountNgn ?? null,
              discountAltNgn: price.discountAltNgn ?? null,
            };
            return (
              <div key={price.serviceKey} style={{ display: "grid", gap: 8, borderTop: "1px solid var(--border, #1e293b)", paddingTop: 10 }}>
                <strong>{price.label}</strong>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                  <label>
                    Normal{" "}
                    <input
                      type="number"
                      value={edit.normalNgn}
                      onChange={e => setPriceEdits(prev => ({
                        ...prev,
                        [price.serviceKey]: { ...edit, normalNgn: Number(e.target.value) || 0 },
                      }))}
                      style={{ width: 120 }}
                    />
                  </label>
                  <label>
                    Discount{" "}
                    <input
                      type="number"
                      value={edit.discountNgn ?? ""}
                      onChange={e => setPriceEdits(prev => ({
                        ...prev,
                        [price.serviceKey]: { ...edit, discountNgn: e.target.value === "" ? null : Number(e.target.value) },
                      }))}
                      style={{ width: 120 }}
                    />
                  </label>
                  <label>
                    Alt discount{" "}
                    <input
                      type="number"
                      value={edit.discountAltNgn ?? ""}
                      onChange={e => setPriceEdits(prev => ({
                        ...prev,
                        [price.serviceKey]: { ...edit, discountAltNgn: e.target.value === "" ? null : Number(e.target.value) },
                      }))}
                      style={{ width: 120 }}
                    />
                  </label>
                  <button
                    className="primary-action"
                    disabled={upsertPrice.isPending}
                    onClick={() => upsertPrice.mutate({
                      serviceKey: price.serviceKey as "website" | "chatbot" | "website_chatbot" | "chatbot_subscription",
                      label: price.label,
                      normalNgn: edit.normalNgn,
                      discountNgn: edit.discountNgn,
                      discountAltNgn: edit.discountAltNgn,
                      published: true,
                    })}
                  >
                    Publish
                  </button>
                  <span className="section-muted">{formatNgn(edit.normalNgn)}</span>
                </div>
              </div>
            );
          })}
          {prices.isLoading && <p className="section-muted">Loading prices…</p>}
        </section>
      )}

      <section className="surface-panel" style={{ padding: 16, marginBottom: 16 }}>
        <div className="panel-heading" style={{ marginBottom: 12 }}>
          <div>
            <span className="section-eyebrow">PROSPECTS</span>
            <h2 style={{ margin: 0 }}>
              {counts.total} shown · {counts.qualified} qualified (score ≥ 40) · {counts.contactable} contactable
            </h2>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <Filter size={14} />
            <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)}>
              <option value="">All statuses</option>
              {FILTER_STATUSES.map(s => (
                <option key={s} value={s}>{STATUS_LABELS[s] ?? s}</option>
              ))}
            </select>
            <select value={filterHasWebsite} onChange={e => setFilterHasWebsite(e.target.value as "any" | "yes" | "no")}>
              <option value="any">Website: any</option>
              <option value="no">No website</option>
              <option value="yes">Has website</option>
            </select>
          </div>
        </div>

        {leads.isLoading ? (
          <p>Loading saved prospects…</p>
        ) : rows.length === 0 ? (
          <div className="empty-state">
            <Users size={30} />
            <strong>No saved prospects yet</strong>
            <span>Choose a city and run discovery to populate your private lead pipeline.</span>
          </div>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            {rows.map(lead => (
              <article key={lead.id} className="surface-panel" style={{ padding: 14, display: "grid", gap: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                  <div>
                    <strong style={{ fontSize: 16 }}>{lead.name}</strong>
                    <div className="section-muted" style={{ fontSize: 13 }}>
                      {lead.category} · {lead.city}, {lead.country} · score {lead.score}
                    </div>
                  </div>
                  <select
                    value={lead.status}
                    onChange={e => update.mutate({ id: lead.id, status: e.target.value as typeof PIPELINE_STATUSES[number] })}
                  >
                    {PIPELINE_STATUSES.map(s => (
                      <option key={s} value={s}>{STATUS_LABELS[s] ?? s}</option>
                    ))}
                  </select>
                </div>
                {lead.qualificationReason && (
                  <p style={{ margin: 0, fontSize: 13 }}>
                    <strong>Qualification:</strong> {lead.qualificationReason}
                  </p>
                )}
                <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 13 }}>
                  {lead.phone && <span><Phone size={13} /> {lead.phone}</span>}
                  {lead.email && <span><Mail size={13} /> {lead.email}</span>}
                  <a href={lead.sourceUrl} target="_blank" rel="noreferrer">
                    Source <ExternalLink size={12} />
                  </a>
                </div>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button className="secondary-action" onClick={() => copy(draft(lead))}>
                    <Copy size={13} /> Copy draft
                  </button>
                  <button className="secondary-action" onClick={() => setMessageLead(messageLead?.id === lead.id ? null : lead)}>
                    Preview & outreach
                  </button>
                </div>
                {messageLead?.id === lead.id && (
                  <div style={{ background: "var(--muted)", borderRadius: 8, padding: 12, display: "grid", gap: 10 }}>
                    <p style={{ margin: 0 }}>{draft(lead)}</p>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button className="secondary-action" onClick={() => copy(draft(lead))}>
                        <Copy size={13} /> Copy
                      </button>
                      {lead.email && <button
                        className="secondary-action"
                        disabled={requestApproval.isPending}
                        onClick={() => requestApproval.mutate({
                          id: lead.id,
                          channel: "email",
                          subject: `A quick question about ${lead.name}'s online presence`,
                          body: draft(lead),
                        })}
                      >
                        <ShieldCheck size={13} /> Submit email for approval
                      </button>}
                      {lead.email && (() => {
                        const approvedRequest = (approvals.data ?? []).find(request => {
                          if (request.tag !== "lead_outreach" || request.status !== "approved" || request.executionStatus !== "not_started") return false;
                          try {
                            const payload = JSON.parse(request.detail) as { leadId?: number; channel?: string; email?: string | null };
                            return payload.leadId === lead.id && payload.channel === "email" && payload.email?.toLowerCase() === lead.email?.toLowerCase();
                          } catch { return false; }
                        });
                        let approvedPayload: { subject?: string; body?: string } | null = null;
                        if (approvedRequest) {
                          try { approvedPayload = JSON.parse(approvedRequest.detail) as { subject?: string; body?: string }; }
                          catch { approvedPayload = null; }
                        }
                        return approvedRequest && approvedPayload?.subject && approvedPayload.body && lead.status === "approved_outreach" ? (
                          <button
                            className="primary-action"
                            disabled={sendEmail.isPending}
                            onClick={() => {
                              if (window.confirm(`Send the exact owner-approved email from connected Gmail to ${lead.email}?\n\nSubject: ${approvedPayload!.subject}\n\n${approvedPayload!.body}\n\nThis will contact the business. Continue?`)) {
                                sendEmail.mutate({ id: lead.id, approvalId: approvedRequest.id, subject: approvedPayload!.subject!, body: approvedPayload!.body!, confirmed: true });
                              }
                            }}
                          >
                            <Mail size={13} /> {sendEmail.isPending ? "Sending…" : "Send approved email"}
                          </button>
                        ) : null;
                      })()}
                    </div>
                    {!lead.email && (
                      <span className="section-muted">
                        No public email is listed. Gmail outreach is unavailable for this lead. WhatsApp and calls are disabled; keep this prospect for research only.
                      </span>
                    )}
                    {lead.status === "contact_pending" && (
                      <span className="section-muted">
                        Check Gmail Sent before any retry. Duplicate sends are blocked while the result is uncertain.
                      </span>
                    )}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      <footer className="section-muted" style={{ padding: "16px 4px", fontSize: 13 }}>
        Source attribution: © OpenStreetMap contributors. Respect source terms, privacy rules and opt-outs.
        Email outreach is sent only after your explicit confirmation through connected Gmail.
        WhatsApp automated send remains blocked until the official Cloud API transport is configured.
        Lead Hunter is owner-only; authorization is enforced on the server.
      </footer>
    </main>
  );
}