import { useState } from "react";
import { ArrowLeft, Crown, Gift, RefreshCw, ShieldCheck, Users } from "lucide-react";
import { useLocation } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";

export default function Admin() {
  const auth = useAuth();
  const [, setLocation] = useLocation();
  const overview = trpc.admin.overview.useQuery(undefined, { enabled: auth.user?.role === "admin", retry: false });
  const providerBudget = trpc.admin.providerBudget.useQuery(undefined, { enabled: auth.user?.role === "admin", retry: false, refetchInterval: 30000 });
  const reconcile = trpc.admin.reconcileCustomerSettlements.useMutation({
    onSuccess: async result => {
      setNotice(`Settlement recovery checked ${result.checked} entries: ${result.settled} settled, ${result.reviewRequired} still require owner review.`);
      await providerBudget.refetch();
    },
    onError: error => setNotice(error.message),
  });
  const grant = trpc.admin.grantCredits.useMutation({
    onSuccess: async () => {
      setNotice("Credits were added to the selected customer account.");
      setAmount("");
      setUserId("");
      setDescription("");
      await overview.refetch();
    },
    onError: error => setNotice(error.message),
  });
  const [userId, setUserId] = useState("");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("Owner-issued customer credits");
  const [notice, setNotice] = useState("");

  if (!auth.loading && auth.user?.role !== "admin") {
    return <main className="workspace-page"><section className="surface-panel settings-card"><h1>Access restricted</h1><p>This area is available only to the verified J.A.R.V.I.S platform owner.</p><button className="secondary-action" onClick={() => setLocation("/dashboard")}>Return to workspace</button></section></main>;
  }

  const submitGrant = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!userId || !amount || !Number.isSafeInteger(Number(amount)) || Number(amount) <= 0) {
      setNotice("Enter a valid customer user ID and a positive whole-number credit amount.");
      return;
    }
    grant.mutate({
      userId: Number(userId),
      amount: Number(amount),
      description,
      idempotencyKey: `owner-grant-${crypto.randomUUID()}`,
    });
  };

  return (
    <main className="workspace-page">
      <div className="page-intro">
        <div><span className="page-kicker">PLATFORM OWNER / ADMINISTRATION</span><h1>Owner <em>control centre.</em></h1><p>Platform-wide administration. Customer workspaces and credentials remain isolated.</p></div>
        <button className="secondary-action" onClick={() => setLocation("/dashboard")}><ArrowLeft size={14} /> Workspace</button>
      </div>
      <div className="settings-grid">
        <section className="surface-panel settings-card">
          <div className="panel-heading"><div><span className="section-eyebrow">OWNER PRIVILEGES</span><h2>Platform authority</h2></div><Crown size={20}/></div>
          <div className="settings-detail-grid">
            <div><span>Account</span><strong>{auth.user?.email ?? "Verifying…"}</strong></div>
            <div><span>Role</span><strong>Platform owner</strong></div>
            <div><span>Credit access</span><strong>Unlimited · no deductions</strong></div>
          </div>
          <p>Your account bypasses customer credit balances. This privilege is enforced by the server, not by a browser setting.</p>
        </section>
        <section className="surface-panel settings-card">
          <div className="panel-heading"><div><span className="section-eyebrow">PLATFORM USERS</span><h2>Workspace overview</h2></div><Users size={20}/></div>
          {overview.isLoading ? <p>Loading platform accounts…</p> : overview.error ? <div className="chat-error">{overview.error.message}</div> : <>
            <div className="settings-detail-grid">
              <div><span>Accounts</span><strong>{overview.data?.totalUsers ?? 0}</strong></div>
              <div><span>Administrators</span><strong>{overview.data?.administrators ?? 0}</strong></div>
            </div>
            <div className="vault-status-list">{overview.data?.recentUsers.map(user => <div key={user.id}><span>{user.name || "Unnamed user"} · #{user.id}</span><strong>{user.email || "No email"} · {user.role}</strong></div>)}</div>
          </>}
        </section>
        <section className="surface-panel settings-card">
          <div className="panel-heading"><div><span className="section-eyebrow">AI SPENDING & CUSTOMER SETTLEMENT</span><h2>Billing health</h2></div><ShieldCheck size={20}/></div>
          {providerBudget.isLoading ? <p>Loading provider and customer billing ledger…</p> : providerBudget.error ? <div className="chat-error">{providerBudget.error.message}</div> : <>
            <div className="settings-detail-grid">
              <div><span>Provider budget remaining</span><strong>${providerBudget.data?.remainingUsd.toFixed(4) ?? "—"}</strong></div>
              <div><span>Provider spend reserved</span><strong>${providerBudget.data?.reservedUsd.toFixed(4) ?? "—"}</strong></div>
              <div><span>Customer settlements needing review</span><strong>{providerBudget.data?.customerBillingReviewRequired ?? 0}</strong></div>
            </div>
            <button className="secondary-action" disabled={reconcile.isPending} onClick={() => reconcile.mutate()}><RefreshCw size={14}/>{reconcile.isPending ? "Recovering…" : "Recover interrupted settlements"}</button>
            <p className="section-muted">This retries only provider requests already marked succeeded or failed whose customer wallet settlement is still reserved. It does not guess provider costs or override manual-review states.</p>
            <div className="vault-status-list">
              {(providerBudget.data?.usage ?? []).slice(0, 12).map(item => <div key={item.id}>
                <span>#{item.id} · {item.model} · {item.status}</span>
                <strong>{item.billingStatus} · {item.actualCredits}/{item.reservedCredits} credits · ${item.actualUsd.toFixed(6)}</strong>
              </div>)}
            </div>
          </>}
        </section>
        <section className="surface-panel settings-card">
          <div className="panel-heading"><div><span className="section-eyebrow">CUSTOMER SUPPORT</span><h2>Issue credits</h2></div><Gift size={20}/></div>
          <p>Grant credits to a customer. Every grant is recorded in the credit ledger with an audit event.</p>
          <form className="auth-form" onSubmit={submitGrant}>
            <label className="profile-field"><span>Customer user ID</span><input type="number" min="1" step="1" value={userId} onChange={event => setUserId(event.target.value)} required /></label>
            <label className="profile-field"><span>Credits to grant</span><input type="number" min="1" max="10000000" step="1" value={amount} onChange={event => setAmount(event.target.value)} required /></label>
            <label className="profile-field"><span>Reason</span><input value={description} onChange={event => setDescription(event.target.value)} minLength={3} maxLength={500} required /></label>
            <button className="primary-action" type="submit" disabled={grant.isPending}><Gift size={14}/>{grant.isPending ? "Granting…" : "Grant customer credits"}</button>
          </form>
          {notice && <p role="status" className="info-callout"><ShieldCheck size={16}/>{notice}</p>}
        </section>
      </div>
    </main>
  );
}
