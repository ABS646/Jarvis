import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type GmailItem = {
  id: string; threadId: string; from: string; to: string; subject: string;
  date: string; snippet: string; body: string;
};

type GmailApprovalPayload = { input?: { body?: string }; display?: { to?: string; subject?: string }; leadId?: number };
function approvalPayload(detail: string): GmailApprovalPayload {
  try { return JSON.parse(detail) as GmailApprovalPayload; }
  catch { return {}; }
}

export default function Inbox() {
  const [query, setQuery] = useState("in:inbox newer_than:30d");
  const [messages, setMessages] = useState<GmailItem[]>([]);
  const [selected, setSelected] = useState<GmailItem | null>(null);
  const [replyBody, setReplyBody] = useState("");
  const [notice, setNotice] = useState("");
  const cleared = useRef(false);
  const inbox = trpc.gmail.inbox.useQuery({ maxResults: 20 });
  const approvals = trpc.gmail.approvals.useQuery(undefined, { refetchInterval: 10000 });
  const savedResults = trpc.gmail.results.useQuery(undefined, { refetchInterval: 10000 });
  const cleanup = trpc.gmail.clearLegacyApprovals.useMutation();
  const search = trpc.gmail.search.useQuery({ query, maxResults: 25 }, { enabled: false });
  const prepareReply = trpc.gmail.prepareReply.useMutation({
    onSuccess: async () => { setNotice("Reply draft saved. It will only send after you approve it."); setReplyBody(""); setSelected(null); await approvals.refetch(); },
    onError: error => setNotice(error.message),
  });
  const decide = trpc.workflows.approvals.decide.useMutation({
    onSuccess: async () => { setNotice("Approval updated."); await approvals.refetch(); },
    onError: error => setNotice(error.message),
  });

  useEffect(() => {
    if (!cleared.current) {
      cleared.current = true;
      cleanup.mutate(undefined, { onSuccess: result => setNotice(result.cleared ? result.cleared + " old non-lead Gmail approval(s) cleared without sending." : "No old non-lead Gmail approvals were pending."), onError: error => setNotice(error.message) });
    }
  }, []);

  useEffect(() => { if (inbox.data?.messages) setMessages(inbox.data.messages as GmailItem[]); }, [inbox.data]);

  const pending = useMemo(() => approvals.data ?? [], [approvals.data]);
  const runSearch = async () => {
    try { const result = await search.refetch(); if (result.data?.messages) setMessages(result.data.messages as GmailItem[]); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Gmail search failed."); }
  };

  return (
    <main className="min-h-screen bg-background text-foreground p-4 sm:p-8">
      <div className="mx-auto max-w-5xl space-y-5">
        <header className="flex items-center justify-between gap-3">
          <div><p className="text-xs tracking-[0.2em] text-cyan-400">PRIVATE OWNER WORKSPACE</p><h1 className="text-2xl font-semibold">Gmail Inbox</h1><p className="text-sm text-muted-foreground">Lead replies, requested email searches, and approval-gated drafts.</p></div>
          <Button asChild variant="outline"><Link href="/">Back to J.A.R.V.I.S</Link></Button>
        </header>

        {notice && <div role="status" className="rounded-lg border p-3 text-sm">{notice}</div>}
        {inbox.error && <div className="rounded-lg border border-destructive p-3 text-sm">{inbox.error.message}</div>}

        <Card>
          <CardHeader><CardTitle>Search Gmail</CardTitle></CardHeader>
          <CardContent className="flex flex-col gap-2 sm:flex-row">
            <Input value={query} onChange={event => setQuery(event.target.value)} placeholder="Gmail search, e.g. from:client@example.com" />
            <Button onClick={runSearch} disabled={search.isFetching || !query.trim()}>{search.isFetching ? "Searching…" : "Search"}</Button>
            <Button variant="outline" onClick={() => { setMessages((inbox.data?.messages ?? []) as GmailItem[]); setQuery("in:inbox newer_than:30d"); }}>Recent inbox</Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Results requested in chat</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {(savedResults.data ?? []).length === 0 && <p className="text-sm text-muted-foreground">When you ask J.A.R.V.I.S to check Gmail, results will appear here instead of in chat.</p>}
            {(savedResults.data ?? []).map(item => <div key={item.id} className="rounded-lg border p-3 space-y-2">
              <div className="flex justify-between gap-2"><strong className="text-sm">{item.toolName === "gmail.get_message" ? "Opened email" : "Gmail search results"}</strong><span className="text-xs text-muted-foreground">{new Date(item.createdAt).toLocaleString()}</span></div>
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words text-xs">{JSON.stringify(item.result, null, 2)}</pre>
            </div>)}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Pending Gmail drafts ({pending.length})</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {pending.length === 0 && <p className="text-sm text-muted-foreground">No Gmail drafts are waiting for approval.</p>}
            {pending.map(item => {
              const payload = approvalPayload(item.detail);
              return <div key={item.id} className="rounded-lg border p-3 space-y-2">
                <div className="flex flex-wrap justify-between gap-2"><strong>{payload.display?.to ?? item.action}</strong><span className="text-xs text-muted-foreground">{payload.leadId ? "Lead Hunter reply" : "Owner-requested email"}</span></div>
                <p className="text-sm text-muted-foreground">{payload.display?.subject ?? "Gmail reply"}</p>
                <p className="whitespace-pre-wrap text-sm">{payload.input?.body ?? "Draft content unavailable."}</p>
                <div className="flex gap-2"><Button size="sm" onClick={() => decide.mutate({ id: item.id, status: "approved" })} disabled={decide.isPending}>Approve & send</Button><Button size="sm" variant="outline" onClick={() => decide.mutate({ id: item.id, status: "rejected" })} disabled={decide.isPending}>Reject</Button></div>
              </div>;
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Messages ({messages.length})</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {messages.length === 0 && <p className="text-sm text-muted-foreground">No messages loaded. Search Gmail or refresh the recent inbox.</p>}
            {messages.map(message => <div key={message.id} className="rounded-lg border p-3 space-y-2">
              <button className="w-full text-left" onClick={() => { setSelected(selected?.id === message.id ? null : message); setReplyBody(""); }}>
                <div className="flex flex-wrap justify-between gap-2"><strong className="text-sm">{message.from}</strong><span className="text-xs text-muted-foreground">{message.date}</span></div>
                <p className="font-medium">{message.subject || "(No subject)"}</p>
                <p className="text-sm text-muted-foreground">{message.snippet}</p>
              </button>
              {selected?.id === message.id && <div className="space-y-2 border-t pt-3">
                <p className="whitespace-pre-wrap text-sm">{message.body}</p>
                <Textarea value={replyBody} onChange={event => setReplyBody(event.target.value)} placeholder="Write the reply you want J.A.R.V.I.S to prepare…" rows={4} />
                <Button onClick={() => prepareReply.mutate({ messageId: message.id, body: replyBody })} disabled={prepareReply.isPending || !replyBody.trim()}>{prepareReply.isPending ? "Saving draft…" : "Prepare reply for approval"}</Button>
              </div>}
            </div>)}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
