import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { ArrowLeft, Search, Users, Globe, Phone, Mail, Copy, ExternalLink, ShieldCheck, RefreshCw } from "lucide-react";
import { useLocation } from "wouter";

type Lead = { id:number; name:string; category:string; city:string; country:string; website:string|null; phone:string|null; email:string|null; sourceUrl:string; score:number; status:string; notes:string|null };

export default function LeadHunter() {
  const auth = useAuth();
  const [, setLocation] = useLocation();
  const [city,setCity] = useState("Kano");
  const [country,setCountry] = useState("Nigeria");
  const [category,setCategory] = useState<"all"|"shop"|"office"|"amenity"|"craft">("all");
  const [messageLead,setMessageLead] = useState<Lead|null>(null);
  const leads = trpc.leads.list.useQuery(undefined,{enabled:auth.user?.role==="admin",retry:false});
  const utils = trpc.useUtils();
  const discover = trpc.leads.discover.useMutation({onSuccess:async result=>{await utils.leads.list.invalidate(); window.alert(`Found ${result.found} businesses without a listed website. Saved/updated ${result.saved} prospects.\nSource: ${result.source}. ${result.attribution}`);}});
  const update = trpc.leads.updateStatus.useMutation({onSuccess:()=>utils.leads.list.invalidate()});
  const sendEmail = trpc.leads.sendEmail.useMutation({
    onSuccess: async () => { await utils.leads.list.invalidate(); window.alert("Approved email sent through your connected Gmail."); },
    onError: error => window.alert(error.message),
  });
  const rows = leads.data ?? [];
  const counts = useMemo(()=>({total:rows.length,qualified:rows.filter(x=>x.score>=60).length,contactable:rows.filter(x=>x.phone||x.email).length}),[rows]);
  const draft = (lead:Lead) => `Hello ${lead.name}, I came across your business in ${lead.city}. I help businesses improve their online presence with professional websites and AI customer-support assistants. Would you be open to seeing a short example of what this could look like for your business? If this isn't relevant, no worries and I won't follow up.`;
  const copy = async (text:string) => { try { await navigator.clipboard.writeText(text); window.alert("Copied. Review and personalize it before contacting the business."); } catch { window.alert("Clipboard access is unavailable on this device."); } };
  if(auth.loading) return <main className="auth-screen"><section className="auth-card"><h1>Loading Lead Hunter…</h1></section></main>;
  if(!auth.user || auth.user.role!=="admin") return <main className="auth-screen"><section className="auth-card"><ShieldCheck/><h1>Owner access only</h1><p>Lead Hunter is restricted to the J.A.R.V.I.S owner account.</p><button className="primary-action" onClick={()=>setLocation("/assistant")}>Return to J.A.R.V.I.S</button></section></main>;
  return <main className="workspace-page" style={{minHeight:"100vh",padding:"28px",maxWidth:1440,margin:"0 auto",color:"var(--foreground)"}}>
    <header style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,flexWrap:"wrap",marginBottom:24}}>
      <div><button className="secondary-action" onClick={()=>setLocation("/dashboard")}><ArrowLeft size={14}/> Dashboard</button><div className="page-kicker" style={{marginTop:18}}>OWNER-ONLY SALES WORKSPACE</div><h1 style={{fontSize:32,margin:"8px 0"}}>Lead <em>Hunter.</em></h1><p>Find businesses with no website listing, save prospects and prepare personal outreach.</p></div>
      <span className="mode-badge"><ShieldCheck size={14}/> Approval-first · no auto-send</span>
    </header>
    <section className="surface-panel" style={{padding:20,marginBottom:18}}>
      <div className="panel-heading"><div><span className="section-eyebrow">DISCOVERY</span><h2>Find business prospects</h2></div><Globe size={18}/></div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(170px,1fr))",gap:12,alignItems:"end"}}>
        <label className="profile-field"><span>City / area</span><input value={city} onChange={e=>setCity(e.target.value)} placeholder="e.g. Kano" maxLength={100}/></label>
        <label className="profile-field"><span>Country</span><input value={country} onChange={e=>setCountry(e.target.value)} placeholder="e.g. Nigeria" maxLength={80}/></label>
        <label className="profile-field"><span>Business type</span><select value={category} onChange={e=>setCategory(e.target.value as typeof category)}><option value="all">All listed types</option><option value="shop">Shops</option><option value="office">Offices</option><option value="amenity">Services / amenities</option><option value="craft">Trades / crafts</option></select></label>
        <button className="primary-action" disabled={discover.isPending||city.trim().length<2||country.trim().length<2} onClick={()=>discover.mutate({city:city.trim(),country:country.trim(),category,limit:50})}><Search size={15}/>{discover.isPending?"Searching…":"Find prospects"}</button>
      </div>
      <p className="section-muted" style={{marginTop:12}}>Discovery uses OpenStreetMap public business listings. Results are leads to verify, not confirmed sales opportunities. Listings without a website tag may still have a website elsewhere.</p>
      {discover.error&&<p role="alert" style={{color:"var(--destructive)"}}>{discover.error.message}</p>}
    </section>
    <div className="task-summary-grid" style={{marginBottom:18}}><div className="summary-card"><span>Saved prospects</span><strong>{counts.total}</strong><small>In your private pipeline</small></div><div className="summary-card"><span>High-fit signals</span><strong>{counts.qualified}</strong><small>Score 60+ based on public contact details</small></div><div className="summary-card"><span>Contact details listed</span><strong>{counts.contactable}</strong><small>Phone or email available</small></div></div>
    <section className="surface-panel table-panel" style={{padding:20}}>
      <div className="panel-heading"><div><span className="section-eyebrow">PROSPECT PIPELINE</span><h2>Saved leads</h2></div><button className="secondary-action" onClick={()=>leads.refetch()} disabled={leads.isFetching}><RefreshCw size={14}/> Refresh</button></div>
      {leads.isLoading?<p>Loading saved prospects…</p>:rows.length===0?<div className="empty-state"><Users size={30}/><strong>No saved prospects yet</strong><span>Choose a city and run discovery to populate your private lead pipeline.</span></div>:<div style={{display:"grid",gap:12}}>
        {rows.map(lead=><article key={lead.id} style={{border:"1px solid var(--border)",borderRadius:12,padding:14,display:"grid",gap:10}}>
          <div style={{display:"flex",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}><div><strong>{lead.name}</strong><div className="section-muted">{lead.category} · {lead.city}, {lead.country} · Fit signal {lead.score}/100</div></div><select aria-label={`Status for ${lead.name}`} value={lead.status} onChange={e=>update.mutate({id:lead.id,status:e.target.value as "new"|"reviewed"|"contact_pending"|"contacted"|"interested"|"not_interested"|"converted"})}><option value="new">New</option><option value="reviewed">Reviewed</option><option value="contact_pending">Contact pending · verify Sent</option><option value="contacted">Contacted</option><option value="interested">Interested</option><option value="not_interested">Not interested</option><option value="converted">Converted</option></select></div>
          <div style={{display:"flex",gap:14,flexWrap:"wrap",fontSize:13}}>{lead.phone&&<span><Phone size={13}/> {lead.phone}</span>}{lead.email&&<span><Mail size={13}/> {lead.email}</span>}<a href={lead.sourceUrl} target="_blank" rel="noreferrer">OpenStreetMap source <ExternalLink size={12}/></a></div>
          <div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button className="secondary-action" onClick={()=>copy(draft(lead))}><Copy size={13}/> Copy outreach draft</button><button className="secondary-action" onClick={()=>setMessageLead(messageLead?.id===lead.id?null:lead)}>Preview message</button></div>
          {messageLead?.id===lead.id&&<div style={{background:"var(--muted)",borderRadius:8,padding:12,display:"grid",gap:10}}><p>{draft(lead)}</p><div style={{display:"flex",gap:8,flexWrap:"wrap"}}><button className="secondary-action" onClick={()=>copy(draft(lead))}><Copy size={13}/> Copy message</button>{lead.email&&<button className="primary-action" disabled={sendEmail.isPending||lead.status==="contact_pending"||lead.status==="contacted"} onClick={()=>{const subject=`A quick question about ${lead.name}'s online presence`;const body=draft(lead);if(window.confirm(`Send this email from your connected Gmail to ${lead.email}?\n\nSubject: ${subject}\n\n${body}\n\nThis will contact the business. Continue?`))sendEmail.mutate({id:lead.id,subject,body,confirmed:true});}}><Mail size={13}/>{sendEmail.isPending?"Sending…":"Approve & send via Gmail"}</button>}</div>{!lead.email&&<span className="section-muted">No public email is listed. Use the phone number to contact manually if appropriate.</span>}{lead.status==="contact_pending"&&<span className="section-muted">Check Gmail Sent before any retry. J.A.R.V.I.S blocks duplicate sends while the result is uncertain.</span>}</div>}
        </article>)}
      </div>}
    </section>
    <footer className="section-muted" style={{padding:"16px 4px"}}>Source attribution: © OpenStreetMap contributors. Respect source terms, applicable privacy rules and opt-outs. Email outreach is sent only after your explicit confirmation through connected Gmail. WhatsApp/phone outreach remains manual; respect privacy rules and opt-outs.</footer>
  </main>;
}
