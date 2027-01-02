import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowUpRight,
  BarChart3,
  Bell,
  Bot,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleDot,
  Clock3,
  Code2,
  Command,
  CreditCard,
  Cpu,
  Database,
  Download,
  Github,
  Globe2,
  Headphones,
  Inbox,
  KeyRound,
  Layers3,
  ListTodo,
  Linkedin,
  LockKeyhole,
  Mail,
  Menu,
  Mic,
  MoreHorizontal,
  Network,
  Paperclip,
  Phone,
  PhoneOff,
  Play,
  Radio,
  RefreshCw,
  Rocket,
  Save,
  Search,
  Send,
  Server,
  Settings2,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Unplug,
  Video,
  Wifi,
  Volume2,
  VolumeX,
  X,
  Zap,
  Upload,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Streamdown } from "streamdown";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import ChatVideoCard from "@/components/ChatVideoCard";
import { useLocation } from "wouter";
import { estimateVideoCostFromPricingSkus } from "../../../shared/video-pricing";

type LogKind = "user" | "system" | "info" | "success" | "wait" | "error";
type View = "Overview" | "AI Assistant" | "Agent Runs" | "Tasks & Workflows" | "Leads & Outreach" | "Integrations" | "Video Studio" | "Analytics" | "Approval Center" | "Settings" | "Billing" | "Owner Budget" | "Inbox";
type CommandTool = "chat" | "knowledge" | "video" | "leads" | "tasks" | "connections" | "approvals" | "analytics";
type ConnectionStatus = "Connected" | "Not connected" | "Setup required" | "Pending" | "Error" | "Simulated" | "Ready";

type LogEntry = {
  id: number;
  time: string;
  kind: LogKind;
  message: string;
};

type BrowserSpeechRecognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
};

type BrowserSpeechRecognitionConstructor = new () => BrowserSpeechRecognition;

type ApprovalItem = {
  id: string;
  action: string;
  detail: string;
  tag: string;
  risk: "Review" | "Sensitive";
  status: string;
  icon: LucideIcon;
};

type Connection = {
  id: string;
  label: string;
  description: string;
  meta: string;
  status: ConnectionStatus;
  icon: LucideIcon;
  tone: string;
};

type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high"; storageKey?: string; fileName?: string; size?: number } }
  | { type: "file_url"; file_url: { url: string; mime_type?: string; storageKey?: string; fileName?: string; size?: number } }
  | { type: "video_url"; video_url: { url: string; storageKey?: string; fileName?: string; size?: number } };
type ChatMessage = { role: "user" | "assistant"; content: string | ChatContentPart[]; delivery?: "failed"; videoJobId?: string; videoStartedAt?: number; videoSubmitting?: boolean };
type ChatProgressStep = { id: string; title: string; status: "running" | "completed" | "failed" };
type TaskStage = "Pending" | "Running" | "Reasoning" | "Preparing" | "Awaiting approval" | "Approved" | "Complete" | "Failed" | "Cancelled";
type TaskItem = { id: string; title: string; detail: string; stage: TaskStage; progress: number; approvalRequired: boolean };
type LocalAttachment = { id: string; name: string; type: string; size: number; dataUrl: string; textContent?: string; textTruncated?: boolean; previewUrl?: string; storageKey?: string; file?: File; uploadStatus?: "uploading" | "ready" | "failed"; uploadProgress?: number; uploadError?: string };
type ChatSession = { id: string; title: string; updatedAt: number; messages: ChatMessage[]; archived?: boolean };
type VideoScene = { title: string; caption: string; visual: string; accent: string };
type VideoPlan = { title: string; summary: string; scenes: VideoScene[]; durationSeconds: number; aspectRatio: "16:9" | "9:16" | "1:1"; style: string };
type VideoReferenceImage = { storageKey: string; url: string; fileName: string };

const MAX_ATTACHMENT_BYTES = 2.5 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 2.5 * 1024 * 1024;
const isTextDocumentFile = (file: Pick<File, "type" | "name">) => {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  return file.type.startsWith("text/") || ["application/json", "application/xml", "application/yaml", "application/x-yaml"].includes(file.type) || ["txt", "md", "markdown", "csv", "tsv", "json", "xml", "yaml", "yml", "html", "htm", "log"].includes(extension);
};
const readBlobAsDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error ?? new Error("Could not read attachment"));
  reader.readAsDataURL(blob);
});
const OFFICE_MAX_BYTES = 20 * 1024 * 1024;
const MEDIA_MAX_BYTES = 2.5 * 1024 * 1024;
const officeExtension = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";
const isOfficeDocumentFile = (file: Pick<File, "name">) => ["docx", "xlsx", "pptx"].includes(officeExtension(file.name));
const officeMimeType = (name: string) => ({
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
} as Record<string, string>)[officeExtension(name)] ?? "application/octet-stream";
const readOfficeZipEntries = async (file: File) => {
  const bytes = await file.arrayBuffer();
  const view = new DataView(bytes);
  const minEocd = Math.max(0, bytes.byteLength - 65_557);
  let eocd = -1;
  for (let offset = bytes.byteLength - 22; offset >= minEocd; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) { eocd = offset; break; }
  }
  if (eocd < 0) throw new Error("This Office document is not a valid ZIP package.");
  const count = view.getUint16(eocd + 10, true);
  let cursor = view.getUint32(eocd + 16, true);
  const entries = new Map<string, string>();
  let totalUncompressed = 0;
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error("Office document directory is invalid.");
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(bytes, cursor + 46, nameLength));
    cursor += 46 + nameLength + extraLength + commentLength;
    if (!/\.(?:xml|rels)$/i.test(name) || uncompressedSize === 0) continue;
    totalUncompressed += uncompressedSize;
    if (uncompressedSize > 10 * 1024 * 1024 || totalUncompressed > 40 * 1024 * 1024) throw new Error("This Office document expands beyond the safe extraction limit.");
    if (view.getUint32(localOffset, true) !== 0x04034b50) throw new Error("Office document entry is invalid.");
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = new Uint8Array(bytes, dataOffset, compressedSize);
    let output: ArrayBuffer;
    if (method === 0) output = compressed.slice().buffer;
    else if (method === 8) {
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      output = await new Response(stream).arrayBuffer();
    } else continue;
    entries.set(name, new TextDecoder().decode(output));
  }
  return entries;
};
const officeXmlText = (xml: string) => {
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.querySelector("parsererror")) throw new Error("Office document contains invalid XML.");
  const paragraphs = Array.from(document.getElementsByTagName("*"))
    .filter(node => node.localName === "p")
    .map(paragraph => Array.from(paragraph.getElementsByTagName("*"))
      .filter(node => node.localName === "t")
      .map(node => node.textContent ?? "").join(""))
    .filter(Boolean);
  return paragraphs.length ? paragraphs : Array.from(document.getElementsByTagName("*"))
    .filter(node => ["t", "v"].includes(node.localName))
    .map(node => node.textContent ?? "").filter(Boolean);
};
const extractOfficeText = async (file: File) => {
  const entries = await readOfficeZipEntries(file);
  const ext = officeExtension(file.name);
  let content = "";
  if (ext === "docx") {
    const parts = [...entries.entries()].filter(([name]) => /^word\/(?:document|header\d*|footer\d*)\.xml$/i.test(name)).sort(([a], [b]) => a.localeCompare(b));
    content = parts.map(([, xml]) => officeXmlText(xml).join("")).join("\n\n");
  } else if (ext === "pptx") {
    const slides = [...entries.entries()].filter(([name]) => /^ppt\/slides\/slide\d+\.xml$/i.test(name)).sort(([a], [b]) => Number(a.match(/slide(\d+)/i)?.[1] ?? 0) - Number(b.match(/slide(\d+)/i)?.[1] ?? 0));
    content = slides.map(([name, xml], index) => "Slide " + (index + 1) + "\n" + officeXmlText(xml).join(" ")).join("\n\n");
  } else {
    const sharedXml = entries.get("xl/sharedStrings.xml");
    const shared = sharedXml ? Array.from(new DOMParser().parseFromString(sharedXml, "application/xml").getElementsByTagName("si")).map(item => Array.from(item.getElementsByTagName("t")).map(node => node.textContent ?? "").join("")) : [];
    const sheets = [...entries.entries()].filter(([name]) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name)).sort(([a], [b]) => Number(a.match(/sheet(\d+)/i)?.[1] ?? 0) - Number(b.match(/sheet(\d+)/i)?.[1] ?? 0));
    content = sheets.map(([name, xml], index) => {
      const document = new DOMParser().parseFromString(xml, "application/xml");
      const rows = Array.from(document.getElementsByTagName("row")).map(row => Array.from(row.getElementsByTagName("c")).map(cell => {
        const value = cell.getElementsByTagName("v")[0]?.textContent ?? "";
        return cell.getAttribute("t") === "s" ? shared[Number(value)] ?? "" : cell.getAttribute("t") === "inlineStr" ? Array.from(cell.getElementsByTagName("t")).map(node => node.textContent ?? "").join("") : value;
      }).join("\t"));
      return "Sheet " + (index + 1) + "\n" + rows.join("\n");
    }).join("\n\n");
  }
  if (!content.trim()) throw new Error("No readable text was found in this Office document.");
  return content;
};
const chatMessageText = (content: ChatMessage["content"]) => typeof content === "string"
  ? content
  : content.filter(part => part.type === "text").map(part => part.type === "text" ? part.text : "").join("\n");

const parseLeadCampaignDetail = (detail: string) => {
  try { return JSON.parse(detail) as { requestedMaximum?: number; totalSaved?: number; remainingCapacity?: number; completedMarkets?: number; totalMarkets?: number; activeMarket?: { city: string; country: string } | null; lastUpdatedAt?: string; lastError?: string | null; status?: string; leads?: Array<{ id: number; name: string; city: string; country: string; phone: string | null; email: string | null; score: number; sourceUrl: string }> }; }
  catch { return null; }
};

const parseGmailApproval = (detail: string) => {
  try {
    const payload = JSON.parse(detail) as { toolName?: string; input?: { to?: string; subject?: string; body?: string; messageId?: string }; display?: { to?: string; subject?: string } };
    const input = payload.input;
    if (input?.to && input.subject && input.body) return input;
    if (payload.toolName === "gmail.reply_message" && input?.messageId && input.body) {
      return { to: payload.display?.to ?? "Reply to selected message", subject: payload.display?.subject ?? "Gmail reply", body: input.body };
    }
    return null;
  } catch { return null; }
};

const workspaceRoutes: Record<View, string> = {
  "Overview": "/dashboard",
  "AI Assistant": "/assistant",
  "Agent Runs": "/agents",
  "Tasks & Workflows": "/tasks",
  "Leads & Outreach": "/leads",
  "Inbox": "/inbox",
  "Integrations": "/integrations",
  "Video Studio": "/video",
  "Analytics": "/analytics",
  "Approval Center": "/approvals",
  "Settings": "/settings",
  "Billing": "/billing",
  "Owner Budget": "/admin",
};

const workspaceNav: Array<{ label: View; icon: LucideIcon; group: "Workspace" | "Operations" | "System" }> = [
  { label: "Overview", icon: Command, group: "Workspace" },
  { label: "AI Assistant", icon: Bot, group: "Workspace" },
  { label: "Agent Runs", icon: Network, group: "Workspace" },
  { label: "Leads & Outreach", icon: Users, group: "Operations" },
  { label: "Billing", icon: CreditCard, group: "System" },
  { label: "Settings", icon: Settings2, group: "System" },
];

const routeToView: Record<string, View> = { "/": "AI Assistant", "/assistant": "AI Assistant", "/agents": "Agent Runs", "/dashboard": "Overview", "/tasks": "AI Assistant", "/leads": "Leads & Outreach", "/inbox": "Inbox", "/integrations": "Integrations", "/video": "AI Assistant", "/analytics": "AI Assistant", "/approvals": "AI Assistant", "/settings": "Settings", "/billing": "Billing", "/admin": "Owner Budget" };

const welcomeMessage: ChatMessage = { role: "assistant", content: "Hello. I’m J.A.R.V.I.S, and I’m ready when you are. What do we have today?" };
const cleanVideoText = (value: string) => value
  .replace(/Seedance(?:\s+2\.0\s+Mini)?/gi, "J.A.R.V.I.S")
  .replace(/OpenRouter/gi, "video service")
  .replace(/Shotstack(?:\s+(?:Sandbox|Production))?/gi, "J.A.R.V.I.S")
  .replace(/ElevenLabs/gi, "voice service")
  .replace(/Estimated maximum[^\n]*/gi, "")
  .replace(/Estimated provider cost[^\n]*/gi, "")
  .replace(/Final provider cost[^\n]*/gi, "")
  .replace(/\b(?:gen-vid-[a-zA-Z0-9_-]+|[a-f0-9]{8}-[a-f0-9-]{20,})\b/gi, "")
  .replace(/\s{2,}/g, " ").trim();
const cleanSavedChatMessage = (message: ChatMessage): ChatMessage => typeof message.content === "string" ? { ...message, content: cleanVideoText(message.content) } : message;
const loadChatSessions = (): ChatSession[] => {
  if (typeof window !== "undefined") {
    try {
      const saved = JSON.parse(window.localStorage.getItem("jarvis-chat-sessions") || "null") as ChatSession[] | null;
      if (saved?.length) return saved.map(session => ({ ...session, messages: session.messages.map(cleanSavedChatMessage) }));
    } catch { /* use a clean session */ }
  }
  return [];
};

// sessionStorage survives app minimisation and same-tab navigation, but is cleared
// when the browser tab/app window is fully closed. A fresh launch therefore starts clean.
const loadActiveChatSession = (): ChatSession => {
  const sessions = loadChatSessions();
  if (typeof window !== "undefined") {
    const activeId = window.sessionStorage.getItem("jarvis-active-chat-id");
    const active = sessions.find(session => session.id === activeId && !session.archived);
    if (active) return active;
  }
  const fresh: ChatSession = { id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, title: "New command session", updatedAt: Date.now(), messages: [welcomeMessage] };
  if (typeof window !== "undefined") window.sessionStorage.setItem("jarvis-active-chat-id", fresh.id);
  return fresh;
};

const isVideoRequest = (text: string) =>
  /\b(create|generate|make|produce|render)\b.{0,45}\b(video|clip|short|movie)\b|\b(video|clip|short|movie)\b.{0,35}\b(create|generate|make|produce|render)\b/i.test(text);

const estimateChatVideoCost = (pricingSkus: unknown, duration: number, resolution: string, generateAudio = false): number | null =>
  estimateVideoCostFromPricingSkus(pricingSkus, duration, resolution, generateAudio);

const initialLogs: LogEntry[] = [];

const initialConnections: Connection[] = [
  { id: "gmail", label: "Gmail", description: "Inbox, drafts & outbound mail", meta: "Provider setup required", status: "Setup required", icon: Mail, tone: "coral" },
  { id: "github", label: "GitHub", description: "Repos, branches & pull requests", meta: "Provider setup required", status: "Setup required", icon: Github, tone: "violet" },
  { id: "vercel", label: "Vercel", description: "Projects, builds & deployments", meta: "Provider setup required", status: "Setup required", icon: Globe2, tone: "slate" },
  { id: "linkedin", label: "LinkedIn", description: "Lead discovery & prospect lists", meta: "No supported adapter configured", status: "Setup required", icon: Linkedin, tone: "blue" },
  { id: "apify", label: "Apify", description: "Actor runs & lead discovery", meta: "API token required", status: "Setup required", icon: Code2, tone: "amber" },
  { id: "n8n", label: "n8n", description: "Workflow orchestration & webhooks", meta: "Webhook URL required · execution adapter pending", status: "Setup required", icon: Network, tone: "violet" },
  { id: "video", label: "Video stack", description: "Generate, review & export content", meta: "Local browser renderer · no generation API required", status: "Ready", icon: Video, tone: "amber" },
];

const actionData = [
  { id: "outreach", label: "Start Outreach", description: "Requires a connected lead and outreach adapter", icon: Inbox, stat: "Not connected", tint: "cyan" },
  { id: "video", label: "Generate Video", description: "Requires a configured video provider", icon: Video, stat: "Local renderer ready", tint: "violet" },
  { id: "deploy", label: "Deploy Project", description: "Requires an approved deployment workflow", icon: Rocket, stat: "Not connected", tint: "amber" },
];

const connectionRequirements: Record<string, string> = {
  gmail: "Configure GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET and PUBLIC_APP_URL in Vercel",
  github: "Missing GITHUB_CLIENT_ID / SECRET or PUBLIC_APP_URL",
  vercel: "Missing VERCEL_CLIENT_ID / SECRET or PUBLIC_APP_URL",
  linkedin: "LinkedIn developer app + approved OAuth scopes required",
  apify: "Save APIFY_API_TOKEN in the API Vault",
  n8n: "Save N8N_API_KEY and N8N_WEBHOOK_URL in Settings → API Vault",
  openai: "Managed by J.A.R.V.I.S · no separate connection needed",
  video: "Local motion-graphics renderer is available; external AI footage providers are optional",
};

const formatTime = () => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date());
const formatDate = () => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" }).format(new Date()).toUpperCase();

type AuthController = ReturnType<typeof useAuth>;

function AuthScreen({ auth }: { auth: AuthController }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const result = mode === "login" ? await auth.signIn(email, password) : await auth.signUp(email, password, displayName);
      setNotice(result);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Authentication failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const signInGoogle = async () => {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await auth.signInWithGoogle();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Google sign-in could not be started.");
      setBusy(false);
    }
  };

  return (
    <main className="auth-screen">
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-orb"><span>J</span></div>
        <span className="eyebrow accent-eyebrow">SECURE OPERATOR ACCESS</span>
        <h1 id="auth-title">J.A.R.V.I.S <em>online.</em></h1>
        <p>Sign in to your private workspace using your Supabase account.</p>
        {!auth.configured && <div className="auth-message error" role="alert">Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to the Vercel project.</div>}
        <button className="auth-google-button" type="button" onClick={signInGoogle} disabled={busy || !auth.configured}>
          <Globe2 size={16} /> Continue with Google
        </button>
        <div className="auth-divider"><span>OR WITH EMAIL</span></div>
        <form className="auth-form" onSubmit={submit}>
          {mode === "signup" && <label className="profile-field"><span>What should J.A.R.V.I.S call you?</span><input type="text" value={displayName} onChange={event => setDisplayName(event.target.value)} autoComplete="name" placeholder="Your preferred name" required maxLength={80} disabled={busy || !auth.configured} /></label>}
          <label className="profile-field"><span>Email address</span><input type="email" value={email} onChange={event => setEmail(event.target.value)} autoComplete="email" required maxLength={320} disabled={busy || !auth.configured} /></label>
          <label className="profile-field"><span>Password</span><input type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} required minLength={6} maxLength={128} disabled={busy || !auth.configured} /></label>
          {error && <div className="auth-message error" role="alert">{error}</div>}
          {notice && <div className="auth-message notice" role="status">{notice}</div>}
          <button className="auth-login-button auth-submit" type="submit" disabled={busy || !auth.configured}>{busy ? "Working..." : mode === "login" ? "Sign in with email" : "Create account"}</button>
        </form>
        <button className="auth-mode-toggle" type="button" onClick={() => { setMode(value => value === "login" ? "signup" : "login"); setError(""); setNotice(""); }} disabled={busy}>
          {mode === "login" ? "New to J.A.R.V.I.S? Create an account" : "Already have an account? Sign in"}
        </button>
        <div className="auth-footnote"><ShieldCheck size={12} /> Supabase-secured session · no Manus sign-in</div>
      </section>
    </main>
  );
}

function VideoStudioPanel({ onNotice }: { onNotice: (title: string, detail: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [prompt, setPrompt] = useState("Create a focused launch video for a futuristic AI command platform.");
  const [style, setStyle] = useState<"cinematic" | "social" | "product" | "anime" | "minimal">("cinematic");
  const [durationSeconds, setDurationSeconds] = useState(12);
  const [aspectRatio, setAspectRatio] = useState<"16:9" | "9:16" | "1:1">("16:9");
  const [plan, setPlan] = useState<VideoPlan | null>(null);
  const [videoUrl, setVideoUrl] = useState("");
  const [rendering, setRendering] = useState(false);
  const createPlan = trpc.video.createPlan.useMutation();
  const dimensions = aspectRatio === "9:16" ? { width: 360, height: 640 } : aspectRatio === "1:1" ? { width: 540, height: 540 } : { width: 640, height: 360 };

  const generateStoryboard = async () => {
    if (prompt.trim().length < 8) { onNotice("Describe the video first", "Give J.A.R.V.I.S a little more direction for the video."); return; }
    try {
      const result = await createPlan.mutateAsync({ prompt: prompt.trim(), style, durationSeconds, aspectRatio });
      setPlan({ ...result, aspectRatio, style });
      setVideoUrl(previous => { if (previous) URL.revokeObjectURL(previous); return ""; });
      onNotice("AI storyboard ready", "J.A.R.V.I.S generated and validated the scene plan. Review it before any paid footage is generated.");
    } catch (error) {
      onNotice("Storyboard generation failed", error instanceof Error ? error.message : "The AI director could not create a plan.");
    }
  };

  const renderDraft = async () => {
    if (!plan || !canvasRef.current || !("MediaRecorder" in window)) { onNotice("Video rendering unavailable", "Use a current Chrome, Edge, or Firefox browser and create a storyboard first."); return; }
    setRendering(true);
    const canvas = canvasRef.current; canvas.width = dimensions.width; canvas.height = dimensions.height;
    const context = canvas.getContext("2d");
    if (!context || !canvas.captureStream) { setRendering(false); onNotice("Video rendering unavailable", "This browser does not support canvas video capture."); return; }
    const stream = canvas.captureStream(30);
    const mimeType = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find(type => MediaRecorder.isTypeSupported(type)) || "video/webm";
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_500_000 });
    const chunks: Blob[] = []; recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    const finished = new Promise<Blob>((resolve, reject) => { recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType })); recorder.onerror = () => reject(new Error("The browser stopped recording the draft.")); });
    recorder.start(); const startedAt = performance.now();
    const frame = (now: number) => {
      const elapsed = Math.min(plan.durationSeconds, (now - startedAt) / 1000);
      const sceneIndex = Math.min(plan.scenes.length - 1, Math.floor((elapsed / plan.durationSeconds) * plan.scenes.length));
      const scene = plan.scenes[sceneIndex]; const accent = /^#[0-9a-fA-F]{6}$/.test(scene.accent) ? scene.accent : "#59e7ff";
      const gradient = context.createRadialGradient(canvas.width * .52, canvas.height * .42, 2, canvas.width * .52, canvas.height * .42, canvas.width * .78); gradient.addColorStop(0, `${accent}44`); gradient.addColorStop(1, "#050a11"); context.fillStyle = gradient; context.fillRect(0, 0, canvas.width, canvas.height);
      context.strokeStyle = `${accent}18`; context.lineWidth = 1; for (let x = 0; x < canvas.width; x += Math.max(32, canvas.width / 12)) { context.beginPath(); context.moveTo(x, 0); context.lineTo(x, canvas.height); context.stroke(); } for (let y = 0; y < canvas.height; y += Math.max(32, canvas.height / 8)) { context.beginPath(); context.moveTo(0, y); context.lineTo(canvas.width, y); context.stroke(); }
      const pulse = 0.82 + Math.sin(now / 430) * .08; context.beginPath(); context.arc(canvas.width / 2, canvas.height * .42, Math.min(canvas.width, canvas.height) * .17 * pulse, 0, Math.PI * 2); context.fillStyle = `${accent}1f`; context.fill(); context.strokeStyle = `${accent}b8`; context.lineWidth = 2; context.stroke(); context.beginPath(); context.arc(canvas.width / 2, canvas.height * .42, Math.min(canvas.width, canvas.height) * .1 * pulse, 0, Math.PI * 2); context.fillStyle = accent; context.shadowColor = accent; context.shadowBlur = 30; context.fill(); context.shadowBlur = 0;
      context.textAlign = "center"; context.fillStyle = "#e8f5ff"; context.font = `600 ${Math.max(18, canvas.width * .045)}px Space Grotesk, sans-serif`; context.fillText(scene.title, canvas.width / 2, canvas.height * .72); context.fillStyle = "#9bb3c2"; context.font = `${Math.max(10, canvas.width * .018)}px IBM Plex Mono, monospace`; context.fillText(scene.caption.slice(0, 90), canvas.width / 2, canvas.height * .8); context.textAlign = "left"; context.fillStyle = `${accent}d9`; context.font = `${Math.max(8, canvas.width * .014)}px IBM Plex Mono, monospace`; context.fillText(`J.A.R.V.I.S // ${plan.style.toUpperCase()}`, canvas.width * .06, canvas.height * .09); context.fillStyle = `${accent}55`; context.fillRect(canvas.width * .06, canvas.height * .93, canvas.width * .88, 3); context.fillStyle = accent; context.fillRect(canvas.width * .06, canvas.height * .93, canvas.width * .88 * (elapsed / plan.durationSeconds), 3);
      if (elapsed < plan.durationSeconds) requestAnimationFrame(frame); else recorder.stop();
    };
    requestAnimationFrame(frame);
    try { const blob = await finished; setVideoUrl(previous => { if (previous) URL.revokeObjectURL(previous); return URL.createObjectURL(blob); }); onNotice("Draft rendered", "Your video is ready for local preview and download. Nothing was published."); } catch (error) { onNotice("Render failed", error instanceof Error ? error.message : "The browser could not render this draft."); } finally { setRendering(false); stream.getTracks().forEach(track => track.stop()); }
  };

  return <div className="video-studio-grid"><div className="surface-panel video-control-panel"><div className="panel-heading"><div><span className="section-eyebrow">DIRECTOR CONSOLE</span><h2>Create from an idea</h2></div><Sparkles size={18} /></div><p className="section-description">The AI director turns your brief into a reviewed scene plan. Paid footage generation requires a separate cost estimate and confirmation.</p><label className="profile-field"><span>Video brief</span><textarea className="video-brief-input" value={prompt} onChange={event => setPrompt(event.target.value)} maxLength={2400} rows={6} placeholder="Describe the story, product, mood, and audience..." /></label><div className="video-options"><label className="profile-field"><span>Style</span><select value={style} onChange={event => setStyle(event.target.value as typeof style)}><option value="cinematic">Cinematic</option><option value="social">Social short</option><option value="product">Product launch</option><option value="anime">Anime-inspired</option><option value="minimal">Minimal</option></select></label><label className="profile-field"><span>Format</span><select value={aspectRatio} onChange={event => setAspectRatio(event.target.value as typeof aspectRatio)}><option value="16:9">Landscape 16:9</option><option value="9:16">Vertical 9:16</option><option value="1:1">Square 1:1</option></select></label><label className="profile-field"><span>Duration (seconds, max 10 minutes)</span><input type="number" min={4} max={600} value={durationSeconds} onChange={event => setDurationSeconds(Math.min(600, Math.max(4, Number(event.target.value) || 12)))} /></label></div><div className="video-action-row"><button className="primary-action" onClick={() => void generateStoryboard()} disabled={rendering || createPlan.isPending}><Sparkles size={15} /> {createPlan.isPending ? "Planning..." : "Create AI storyboard"}</button>{plan && <button className="secondary-action" onClick={() => void renderDraft()} disabled={rendering}><Play size={14} /> {rendering ? "Rendering..." : "Render WebM"}</button>}</div><div className="info-callout"><ShieldCheck size={16} /><div><strong>Approval-safe by default</strong><span>Video drafts stay in this workspace. Downloading is local; publishing requires a separate approved adapter.</span></div></div></div><div className="surface-panel video-preview-panel"><div className="panel-heading"><div><span className="section-eyebrow">LIVE PREVIEW</span><h2>{plan?.title || "No storyboard yet"}</h2></div><span className="connection-state ready"><span /> LOCAL RENDERER</span></div><div className="video-canvas-wrap">{plan ? <canvas ref={canvasRef} className="video-canvas" style={{ aspectRatio: `${dimensions.width} / ${dimensions.height}` }} /> : <div className="video-empty"><Video size={30} /><strong>Describe your next video</strong><span>J.A.R.V.I.S will turn the brief into scenes you can review before rendering.</span></div>}</div>{plan && <><p className="video-summary">{plan.summary}</p><div className="video-scene-list">{plan.scenes.map((scene, index) => <div className="video-scene-row" key={`${scene.title}-${index}`}><span style={{ background: scene.accent }} /><strong>{String(index + 1).padStart(2, "0")}</strong><div><b>{scene.title}</b><small>{scene.visual}</small></div></div>)}</div></>}{videoUrl && <div className="video-output"><video controls src={videoUrl} /><a className="primary-action" href={videoUrl} download={`${(plan?.title || "jarvis-video").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.webm`}><Download size={14} /> Download draft</a></div>}</div></div>;
}


function OwnerBudgetPanel({ onNotice }: { onNotice: (title: string, detail: string) => void }) {
  const budget = trpc.admin.providerBudget.useQuery(undefined, { retry: false });
  const [budgetValue, setBudgetValue] = useState("1");
  const update = trpc.admin.updateProviderBudget.useMutation({
    onSuccess: async result => {
      await budget.refetch();
      setBudgetValue(result.budgetUsd.toFixed(2));
      onNotice("Shared budget updated", `The AI and video spending limit is now ${result.budgetUsd.toFixed(2)}.`);
    },
    onError: error => onNotice("Budget update failed", error.message),
  });
  useEffect(() => {
    if (budget.data) setBudgetValue(budget.data.budgetUsd.toFixed(2));
  }, [budget.data?.budgetUsd]);
  const money = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 }).format(value);
  const submit = () => {
    const amount = Number(budgetValue);
    if (!Number.isFinite(amount) || amount < 0.01 || amount > 10000) {
      onNotice("Invalid budget", "Enter a USD limit between $0.01 and $10,000.");
      return;
    }
    update.mutate({ budgetUsd: amount });
  };
  if (budget.isLoading) return <div className="surface-panel"><div className="empty-state"><Activity size={24} /><span>Loading the shared provider budget…</span></div></div>;
  if (budget.isError || !budget.data) return <div className="surface-panel"><div className="empty-state"><AlertTriangle size={24} /><strong>Budget data unavailable</strong><span>{budget.error?.message || "The billing database could not be reached."}</span><button className="secondary-action" onClick={() => void budget.refetch()}>Retry</button></div></div>;
  return <div className="owner-budget-workspace">
    <div className="metric-grid analytics-metrics">
      <div className="metric-card"><span>SHARED LIMIT</span><strong>{money(budget.data.budgetUsd)}</strong><small>Owner-controlled USD cap</small></div>
      <div className="metric-card"><span>SPENT</span><strong>{money(budget.data.spentUsd)}</strong><small>Settled AI and video usage</small></div>
      <div className="metric-card"><span>RESERVED</span><strong>{money(budget.data.reservedUsd)}</strong><small>Requests and video jobs in progress</small></div>
      <div className="metric-card"><span>AVAILABLE</span><strong>{money(budget.data.remainingUsd)}</strong><small>Remaining shared capacity</small></div>
      <div className="metric-card"><span>CUSTOMER BILLING REVIEW</span><strong>{budget.data.customerBillingReviewRequired}</strong><small>Settlements needing owner reconciliation</small></div>
    </div>
    <div className="surface-panel settings-card">
      <div className="panel-heading"><div><span className="section-eyebrow">OWNER SPEND CONTROL</span><h2>Shared AI + video budget</h2></div><ShieldCheck size={18} /></div>
      <p className="section-description">One hard limit covers paid AI chat and video generation. Requests are blocked when spent plus reserved usage would exceed this amount.</p>
      <div className="video-options">
        <label className="profile-field"><span>New limit (USD)</span><input type="number" min="0.01" max="10000" step="0.01" value={budgetValue} onChange={event => setBudgetValue(event.target.value)} /></label>
        <button className="primary-action" onClick={submit} disabled={update.isPending}>{update.isPending ? "Saving…" : "Save shared budget"}</button>
      </div>
      <p className="section-description">The limit cannot be reduced below costs already spent or reserved. This changes J.A.R.V.I.S's internal cap; it does not add funds to the provider account.</p>
    </div>
    <div className="surface-panel approval-history-panel">
      <div className="panel-heading"><div><span className="section-eyebrow">USAGE LEDGER</span><h2>Recent provider activity</h2></div><button className="text-action" onClick={() => void budget.refetch()}><RefreshCw size={14} /> Refresh</button></div>
      {budget.data.usage.length ? <div className="approval-history-list">{budget.data.usage.map(item => <div className="approval-history-row" key={item.id}><div><strong>{item.provider} · {item.model}</strong><small>{new Date(item.createdAt).toLocaleString()} · User {item.userId ?? "unknown"} · Provider {money(item.actualUsd)} · Customer credits {item.actualCredits}/{item.reservedCredits}</small></div><span className={item.billingStatus === "review_required" ? "history-rejected" : item.status === "succeeded" ? "history-approved" : item.status === "failed" ? "history-rejected" : "history-pending"}>{item.billingStatus === "review_required" ? "BILLING REVIEW REQUIRED" : item.billingStatus.toUpperCase()}</span></div>)}</div> : <div className="empty-state compact"><Clock3 size={20} /><span>No provider usage has been recorded yet.</span></div>}
    </div>
  </div>;
}

function PaidVideoGenerationPanel({ onNotice, isOwner, referenceImage }: { onNotice: (title: string, detail: string) => void; isOwner: boolean; referenceImage: VideoReferenceImage | null }) {
  const models = trpc.video.models.useQuery(undefined, { retry: false });
  const [modelId, setModelId] = useState("");
  const [prompt, setPrompt] = useState("");
  const [duration, setDuration] = useState(5);
  const [aspectRatio, setAspectRatio] = useState<"16:9" | "9:16">("16:9");
  const [resolution, setResolution] = useState<"480p" | "720p" | "1080p">("720p");
  const [generateAudio, setGenerateAudio] = useState(false);
  const [jobId, setJobId] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [jobMessage, setJobMessage] = useState("");
  const [assemblyManifest, setAssemblyManifest] = useState("");
  const [voiceoverUrl, setVoiceoverUrl] = useState("");
  const [narrationText, setNarrationText] = useState("");
  const [musicUrl, setMusicUrl] = useState("");
  const [renderId, setRenderId] = useState("");
  const preferredModelId = "meta/muse-video-2";
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [quotedPrice, setQuotedPrice] = useState<{ estimatedCredits: number; unlimited: boolean; estimatedUsd?: number; model?: string } | null>(null);
  const selected = models.data?.find(item => item.id === modelId);
  const quote = trpc.video.quote.useMutation();
  const generate = trpc.video.generate.useMutation({
    onSuccess: result => { setJobId(result.jobId); setJobMessage("Got it. J.A.R.V.I.S is creating your video."); onNotice("Video submitted", "J.A.R.V.I.S is creating your video."); },
    onError: () => { setJobMessage("J.A.R.V.I.S could not start this video. Please try again."); onNotice("Video could not start", "J.A.R.V.I.S could not start this video. Please try again."); },
  });
  const confirmAndGenerate = async () => {
    try {
      if (!selected) return;
      const price = await quote.mutateAsync({ model: selected.id, duration, resolution, generateAudio });
      if (!referenceImage?.storageKey || !referenceImage.url) {
        setJobMessage("No usable photo reference is attached. Nothing was submitted. Attach the photo again and wait for its upload to finish.");
        return;
      }
      if (selected.id !== "meta/muse-video-2") {
        setJobMessage("The selected model is not configured for this character-reference photo flow. Nothing was submitted.");
        return;
      }
      setQuotedPrice(price);
      setShowConfirmation(true);
    } catch { setJobMessage("J.A.R.V.I.S could not verify the credit amount. Nothing was submitted."); }
  };
  const narration = trpc.video.generateNarration.useMutation({
    onSuccess: result => { setVoiceoverUrl(result.url); setJobMessage(`Narration generated (${result.characterCount.toLocaleString()} characters). The temporary media URL is ready for assembly.`); onNotice("Narration ready", "Your generated narration is attached to the assembly form."); },
    onError: () => { setJobMessage("J.A.R.V.I.S could not generate the narration. Please try again."); onNotice("Narration generation failed", "J.A.R.V.I.S could not generate the narration. Please try again."); },
  });
  const assembly = trpc.video.assemble.useMutation({
    onSuccess: result => { setRenderId(result.renderId); setJobMessage("Your video assembly has been queued."); },
    onError: () => { setJobMessage("J.A.R.V.I.S could not start the video assembly. Please try again."); onNotice("Assembly could not start", "J.A.R.V.I.S could not start the video assembly. Please try again."); },
  });
  const renderStatus = trpc.video.renderStatus.useQuery({ renderId }, {
    enabled: Boolean(renderId),
    refetchInterval: query => ["done", "failed"].includes(query.state.data?.status ?? "") ? false : 10000,
    retry: false,
  });
  const status = trpc.video.status.useQuery({ jobId }, {
    enabled: Boolean(jobId),
    refetchInterval: query => ["completed", "failed", "cancelled", "expired"].includes(query.state.data?.status ?? "") ? false : 12000,
    retry: false,
  });
  useEffect(() => {
    if (!models.data?.length) return;
    const next = models.data.find(item => item.id === preferredModelId);
    if (!next) { if (modelId) setModelId(""); return; }
    if (modelId !== preferredModelId) setModelId(preferredModelId);
    const nextDuration = next.supportedDurations.includes(duration) ? duration : Number(next.supportedDurations[0] ?? 5);
    if (nextDuration !== duration) setDuration(nextDuration);
    const nextResolution = next.supportedResolutions.includes(resolution) ? resolution : next.supportedResolutions.includes("720p") ? "720p" : String(next.supportedResolutions[0] ?? "720p");
    if (nextResolution !== resolution) setResolution(nextResolution as typeof resolution);
  }, [models.data, modelId, duration, resolution]);
  useEffect(() => {
    if (!renderStatus.data) return;
    if (renderStatus.data.status === "done" && renderStatus.data.url) {
      setJobMessage(renderStatus.data.environment === "sandbox" ? "Your video assembly is complete." : "Your video assembly is complete.");
    } else if (renderStatus.data.status === "failed") {
      setJobMessage("J.A.R.V.I.S could not complete the video assembly. Please try again.");
    } else {
      setJobMessage("J.A.R.V.I.S is preparing your video assembly.");
    }
  }, [renderStatus.data]);
  useEffect(() => {
    if (!status.data) return;
    setJobMessage(status.data.billingStatus === "review_required" ? "Your video needs a billing review. J.A.R.V.I.S will update its status after review." : status.data.status === "completed" ? "Your video is ready." : status.data.status === "failed" ? "J.A.R.V.I.S could not complete this video. Please try again." : "J.A.R.V.I.S is creating your video.");
    if (status.data.videoUrl) setVideoUrl(status.data.videoUrl);
  }, [status.data]);
  const supportedDurations = selected?.supportedDurations?.length ? selected.supportedDurations : [5];
  const supportedResolutions = selected?.supportedResolutions?.length ? selected.supportedResolutions : ["720p"];
  const supportedRatios = selected?.supportedAspectRatios?.length ? selected.supportedAspectRatios : ["16:9"];
  return <div className="surface-panel settings-card video-ai-generation">
    <div className="panel-heading"><div><span className="section-eyebrow">AI VIDEO ENGINE</span><h2>Generate real AI footage</h2></div><Video size={18} /></div>
    <label className="profile-field"><span>Video brief</span><textarea className="video-brief-input" value={prompt} onChange={event => setPrompt(event.target.value)} rows={4} maxLength={2400} placeholder="Describe the video you want J.A.R.V.I.S to generate…" /></label>
    <div className="video-options">
      
      <label className="profile-field"><span>Duration</span><select value={duration} onChange={event => setDuration(Number(event.target.value))}>{supportedDurations.map(value => <option key={value} value={value}>{value} seconds</option>)}</select></label>
      <label className="profile-field"><span>Resolution</span><select value={resolution} onChange={event => setResolution(event.target.value as "480p" | "720p" | "1080p")}>{supportedResolutions.map(value => <option key={value} value={value}>{value}</option>)}</select></label>
      <label className="profile-field"><span>Aspect ratio</span><select value={aspectRatio} onChange={event => setAspectRatio(event.target.value as typeof aspectRatio)}>{supportedRatios.filter(value => value === "16:9" || value === "9:16").map(value => <option key={value} value={value}>{value}</option>)}</select></label>
      <label className="profile-field video-audio-toggle"><span>Generated audio</span><input type="checkbox" checked={generateAudio} onChange={event => setGenerateAudio(event.target.checked)} /><small>Include generated audio when a matching audio price is available. Otherwise the request is safely rejected before submission.</small></label>
    </div>
    <p className="section-description">{models.isLoading ? "Preparing video options…" : selected ? "Video settings are ready. J.A.R.V.I.S will confirm the credit amount before submission." : "Video generation is temporarily unavailable."}</p>
    <p className="section-description">J.A.R.V.I.S creates short clips. Use the storyboard planner above and assemble clips into a finished video up to 10 minutes.</p>
    <div className="info-callout"><ShieldCheck size={16} /><div><strong>Shared-budget protection</strong><span>Each request requires a verified price and a credit reservation before submission. The final charge is reconciled after generation.</span></div></div>
    <div className="video-reference-card">
      {referenceImage?.url ? <img src={referenceImage.url} alt="Selected character reference" /> : <div className="video-reference-empty">No photo attached</div>}
      <div><strong>Character reference</strong><span>{referenceImage?.fileName ?? "Attach a photo in chat first"}</span><small>The photo is sent as a reference image, not used as the opening frame.</small></div>
    </div>
    <button className="primary-action" onClick={() => void confirmAndGenerate()} disabled={generate.isPending || Boolean(jobId) || prompt.trim().length < 8 || !selected?.generationEnabled || !referenceImage?.storageKey}>{generate.isPending ? "Submitting…" : selected?.generationEnabled ? "Generate AI video" : "Paid generation locked"}</button>
    {showConfirmation && quotedPrice && referenceImage && <div className="video-confirmation" role="dialog" aria-modal="true" aria-label="Confirm video generation">
      <div className="video-confirmation-card">
        <h3>Confirm video with your photo</h3>
        <img src={referenceImage.url} alt="Photo that will be sent as the character reference" />
        <p><strong>{referenceImage.fileName}</strong></p>
        <p>Your photo will be sent to Meta Muse Video 2 as a character reference, not as the opening frame. Its published model listing supports image references, but does not explicitly guarantee every real-person photo will be accepted.</p>
        <p>{duration}s · {resolution} · {aspectRatio} · {generateAudio ? "Audio on" : "Audio off"}</p>
        <p>{quotedPrice.unlimited ? "Owner account: unlimited credits." : "Maximum charge: " + quotedPrice.estimatedCredits.toLocaleString() + " J.A.R.V.I.S credits."}</p>
        {isOwner && quotedPrice.estimatedUsd !== undefined && <p>{"Estimated provider maximum: $" + quotedPrice.estimatedUsd.toFixed(4) + " USD"}</p>}
        <div className="video-action-row">
          <button className="secondary-action" onClick={() => setShowConfirmation(false)}>Cancel</button>
          <button className="primary-action" onClick={() => { setShowConfirmation(false); generate.mutate({ model: selected!.id, prompt: prompt.trim(), duration, aspectRatio, resolution, generateAudio, referenceImageStorageKey: referenceImage.storageKey }); }}>Confirm &amp; generate</button>
        </div>
      </div>
    </div>}
    {models.isError && <p className="section-description">J.A.R.V.I.S could not load video options. Please try again later.</p>}
    {!selected?.generationEnabled && <p className="section-description">The free local storyboard renderer remains available. No paid video request can be submitted while this control is locked.</p>}
    {jobMessage && <p className="section-description">{cleanVideoText(jobMessage)}</p>}
    {videoUrl && <div className="video-output"><video controls src={videoUrl} /><a className="primary-action" href={videoUrl} target="_blank" rel="noreferrer">Open generated video</a></div>}
    <div className="video-assembly-panel">
      <div className="panel-heading"><div><span className="section-eyebrow">VIDEO ASSEMBLY</span><h3>Combine generated clips</h3></div><Video size={18} /></div>
      <p className="section-description">Paste one public HTTPS video URL per line in the format URL | seconds. Clips are placed one after another. The complete video is limited to 10 minutes in the workspace.</p>
      <label className="profile-field"><span>Video clips</span><textarea className="video-brief-input" value={assemblyManifest} onChange={event => setAssemblyManifest(event.target.value)} rows={5} placeholder="https://your-public-video-url.mp4 | 10&#10;https://another-video-url.mp4 | 12" /></label>
       <label className="profile-field"><span>Narration script</span><textarea className="video-brief-input" value={narrationText} onChange={event => setNarrationText(event.target.value.slice(0, 10000))} rows={4} maxLength={10000} placeholder="Paste the narration script here (up to 10,000 characters)…" /></label>
       <p className="section-description">{narrationText.length.toLocaleString()} / 10,000 characters. Voice generation availability and pricing are confirmed before use.</p>
       <button className="secondary-action" disabled={narration.isPending || !narrationText.trim() || models.data?.[0]?.billingReady !== true} onClick={() => {
         const characters = narrationText.trim().length;
         if (!window.confirm(`Generate narration with J.A.R.V.I.S?\n\nText: ${characters.toLocaleString()} characters\nNarration is temporarily paused until J.A.R.V.I.S can quote and charge the exact cost safely.\n\nContinue?`)) return;
         narration.mutate({ text: narrationText.trim(), confirmed: true });
       }}>{narration.isPending ? "Generating narration…" : "Generate narration"}</button>
      <label className="profile-field"><span>Voiceover URL (optional)</span><input value={voiceoverUrl} onChange={event => setVoiceoverUrl(event.target.value)} placeholder="https://.../voiceover.mp3" /></label>
      <label className="profile-field"><span>Background music URL (optional)</span><input value={musicUrl} onChange={event => setMusicUrl(event.target.value)} placeholder="https://.../music.mp3" /></label>
      <button className="primary-action" disabled={assembly.isPending || !assemblyManifest.trim() || models.data?.[0]?.billingReady !== true} onClick={() => {
        const clips = assemblyManifest.split("\n").map(line => line.trim()).filter(Boolean).map(line => {
          const [url, seconds] = line.split("|").map(value => value.trim());
          return { url, duration: Number(seconds) };
        });
        if (clips.some(clip => !clip.url || !Number.isFinite(clip.duration) || clip.duration < 1 || clip.duration > 600)) {
          setJobMessage("Each line must contain a public HTTPS video URL, a | separator, and a duration from 1 to 600 seconds.");
          return;
        }
        if (clips.reduce((total, clip) => total + clip.duration, 0) > 600) {
          setJobMessage("The complete video cannot exceed 10 minutes (600 seconds).");
          return;
        }
        assembly.mutate({
          clips,
          aspectRatio,
          ...(voiceoverUrl.trim() ? { voiceover: { url: voiceoverUrl.trim() } } : {}),
          ...(musicUrl.trim() ? { music: { url: musicUrl.trim(), volume: 0.25 } } : {}),
        });
      }}>{assembly.isPending ? "Queueing assembly…" : "Assemble video (10-minute max)"}</button>
      {renderId && <p className="section-description">Render ID: {renderId} · Status: {renderStatus.data?.status ?? "queued"}</p>}
      {renderStatus.data?.url && <div className="video-output"><video controls src={renderStatus.data.url} /><a className="primary-action" href={renderStatus.data.url} target="_blank" rel="noreferrer">Open assembled video</a></div>}
      <p className="section-description">Video assembly and narration will unlock when their exact provider prices, wallet reservations, and cost settlement are verified. This assembly step does not submit additional AI footage jobs. Background music remains an optional licensed URL you supply.</p>
    </div>
  </div>;
}

function AppMark() {
  return (
    <div className="app-mark" aria-label="J.A.R.V.I.S logo">
      <span className="app-mark-core"><span /></span>
      <span className="app-wordmark">J.A.R.V.I.S</span>
    </div>
  );
}

function SectionLabel({ eyebrow, title, right }: { eyebrow: string; title: string; right?: React.ReactNode }) {
  return (
    <div className="section-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h2>{title}</h2>
      </div>
      {right}
    </div>
  );
}

function StatusPill({ children, tone = "online" }: { children: React.ReactNode; tone?: "online" | "warning" | "muted" }) {
  return <span className={`status-pill ${tone}`}><span className="status-dot" />{children}</span>;
}


function AssistantMessageActions({ text }: { text: string }) {
  const [notice, setNotice] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, []);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setNotice("Copied"); }
    catch { setNotice("Copy unavailable"); }
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(""), 1600);
  };
  const share = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: "J.A.R.V.I.S", text }); }
      catch (error) { if (error instanceof Error && error.name !== "AbortError") await copy(); }
    } else await copy();
  };
  const readAloud = () => {
    if (!("speechSynthesis" in window)) { setNotice("Read aloud unavailable"); return; }
    if (speaking) { window.speechSynthesis.cancel(); setSpeaking(false); return; }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.replace(/[*#\x60_>]/g, ""));
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };
  return <div className="jarvis-message-actions" aria-label="Assistant message actions">
    <button type="button" onClick={copy}>{notice || "Copy"}</button>
    <button type="button" onClick={share}>Share</button>
    <button type="button" onClick={readAloud}>{speaking ? "Stop" : "Read aloud"}</button>
  </div>;
}

export default function Home() {
  const auth = useAuth();
  const isPublicPreview = !auth.user;
  const operator = auth.user ?? { name: "Guest", email: "", role: "guest", loginMethod: "Public preview", openId: "public-preview" };
  const assistantChat = trpc.assistant.chat.useMutation();
  const mediaUpload = trpc.media.upload.useMutation();
  const chatSessionsQuery = trpc.chats.list.useQuery(undefined, { enabled: Boolean(auth.user), retry: false });
  const chatSessionSave = trpc.chats.save.useMutation();
  const chatSessionDelete = trpc.chats.delete.useMutation();
  const videoModels = trpc.video.models.useQuery(undefined, { enabled: Boolean(auth.user), retry: false });
  const videoJobs = trpc.video.jobs.useQuery(undefined, { enabled: Boolean(auth.user), refetchInterval: 15000, retry: false });
  const videoGenerate = trpc.video.generate.useMutation();
  const videoQuote = trpc.video.quote.useMutation();
  const providerStatus = trpc.assistant.providerStatus.useQuery(undefined, { enabled: false, retry: false });
  const creditSummary = trpc.credits.summary.useQuery(undefined, { enabled: Boolean(auth.user), retry: false });
  const billingHistory = trpc.billing.history.useQuery(undefined, { enabled: Boolean(auth.user), retry: false });
  const billingCheckout = trpc.billing.checkout.useMutation();
  const billingManage = trpc.billing.manageSubscription.useMutation();
  const connectorCatalog = trpc.connections.catalog.useQuery(undefined, { enabled: Boolean(auth.user) });
  const connectorList = trpc.connections.list.useQuery(undefined, { enabled: !isPublicPreview });
  const connectorStart = trpc.connections.start.useMutation();
  const connectorDisconnect = trpc.connections.disconnect.useMutation();
  const environmentQuery = trpc.environment.list.useQuery(undefined, { enabled: !isPublicPreview });
  const environmentUpdate = trpc.environment.update.useMutation({
    onSuccess: async result => {
      await environmentQuery.refetch();
      await activityQuery.refetch();
      setEnvironmentSaveMessage(result.message);
      setEnvironmentValues({ OPENAI_API_KEY: "", APIFY_API_TOKEN: "", N8N_API_KEY: "", N8N_WEBHOOK_URL: "" });
      flash("API Vault updated", "The submitted values were encrypted server-side and masked in the dashboard.");
    },
    onError: error => flash("API Vault update failed", error.message),
  });
  const environmentRemove = trpc.environment.remove.useMutation({ onSuccess: async (_result, variables) => { await environmentQuery.refetch(); await activityQuery.refetch(); flash("Credential removed", `${variables.name} was removed from your API Vault.`); }, onError: error => flash("Credential could not be removed", error.message) });
  const activityQuery = trpc.workflows.activity.list.useQuery(undefined, { enabled: !isPublicPreview, refetchInterval: 10000 });
  const [resolvedGmailLeadReplyApprovals, setResolvedGmailLeadReplyApprovals] = useState<number[]>([]);
  const gmailLeadReplyDecision = trpc.workflows.approvals.decide.useMutation({
    onSuccess: async (_result, variables) => { setResolvedGmailLeadReplyApprovals(current => [...current, variables.id]); await activityQuery.refetch(); flash("Gmail approval updated", "The lead-reply action was processed."); },
    onError: error => flash("Gmail approval failed", error.message),
  });
  const activityRecord = trpc.workflows.activity.record.useMutation({ onSuccess: () => void activityQuery.refetch() });
  const knowledgeDocumentsQuery = trpc.knowledge.list.useQuery(undefined, { enabled: !isPublicPreview });
  const knowledgeAdd = trpc.knowledge.addText.useMutation({ onSuccess: async () => { await knowledgeDocumentsQuery.refetch(); setKnowledgeTitle(""); setKnowledgeContent(""); flash("Knowledge saved", "J.A.R.V.I.S can now retrieve this information when it is relevant."); }, onError: error => flash("Knowledge could not be saved", error.message) });
  const knowledgeDelete = trpc.knowledge.delete.useMutation({ onSuccess: async () => { await knowledgeDocumentsQuery.refetch(); flash("Knowledge removed", "The source was removed from your private Knowledge Base."); }, onError: error => flash("Knowledge could not be removed", error.message) });
  const workflowTasksQuery = trpc.workflows.tasks.list.useQuery(undefined, { enabled: !isPublicPreview, refetchInterval: 5000, refetchIntervalInBackground: true });
  const workflowTaskCreate = trpc.workflows.tasks.create.useMutation({ onSuccess: async () => { await workflowTasksQuery.refetch(); setNewTaskTitle(""); setNewTaskDetail(""); flash("Task saved", "The task was persisted to your workspace."); }, onError: error => flash("Task could not be saved", error.message) });
  const workflowTaskUpdate = trpc.workflows.tasks.update.useMutation({ onSuccess: async () => { await workflowTasksQuery.refetch(); }, onError: error => flash("Task update failed", error.message) });
  const workflowTaskDelete = trpc.workflows.tasks.delete.useMutation({ onSuccess: async () => { await workflowTasksQuery.refetch(); flash("Task deleted", "The task was removed from your workspace."); }, onError: error => flash("Task could not be deleted", error.message) });
  const leadAdvance = trpc.leadCampaigns.advance.useMutation();
  const leadStop = trpc.leadCampaigns.stop.useMutation();
  const advancingRef = useRef(false);
  const hasActiveCampaign = (workflowTasksQuery.data ?? []).some(task => task.title === "Lead Hunter restaurant campaign" && (task.status === "pending" || task.status === "running" || task.status === "failed"));
  useEffect(() => {
    if (!hasActiveCampaign) return;
    const run = async () => {
      if (advancingRef.current) return;
      advancingRef.current = true;
      try {
        await leadAdvance.mutateAsync();
        await workflowTasksQuery.refetch();
      } catch (error) {
        console.warn("[Lead Hunter] advance failed", error);
      } finally {
        advancingRef.current = false;
      }
    };
    void run();
    const timer = window.setInterval(() => void run(), 2000);
    return () => window.clearInterval(timer);
  }, [hasActiveCampaign]);
  const approvalsQuery = trpc.workflows.approvals.list.useQuery(undefined, { enabled: !isPublicPreview, refetchInterval: 5000, refetchIntervalInBackground: true });
  const approvalDecide = trpc.workflows.approvals.decide.useMutation({
    onSuccess: async () => {
      await approvalsQuery.refetch();
      await activityQuery.refetch();
    },
  });
  const profileUpdate = trpc.profile.update.useMutation({
    onSuccess: async () => {
      await auth.refresh();
      setProfileOpen(false);
      flash("Profile updated", "Your J.A.R.V.I.S operator profile is saved.");
    },
    onError: (error: { message: string }) => flash("Profile update failed", error.message),
  });
  const [now, setNow] = useState(new Date());
  const [location, setLocation] = useLocation();
  const view = routeToView[location] ?? "Overview";
  const [commandTool, setCommandTool] = useState<CommandTool>("chat");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>(initialLogs);
  const [connections, setConnections] = useState<Connection[]>(initialConnections);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [approvalHistory, setApprovalHistory] = useState<ApprovalItem[]>([]);
  const [command, setCommand] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [listening, setListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [chatStatus, setChatStatus] = useState<"thinking" | "working" | null>(null);
  const [chatSteps, setChatSteps] = useState<ChatProgressStep[]>([]);
  const [lastAction, setLastAction] = useState("SYSTEM READY");
  const [notification, setNotification] = useState<{ title: string; detail: string } | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [environmentValues, setEnvironmentValues] = useState({ OPENAI_API_KEY: "", APIFY_API_TOKEN: "", N8N_API_KEY: "", N8N_WEBHOOK_URL: "" });
  const [environmentSaveMessage, setEnvironmentSaveMessage] = useState("");
  const [initialChat] = useState<ChatSession>(loadActiveChatSession);
  const [chatSessions, setChatSessions] = useState<ChatSession[]>(loadChatSessions);
  const [currentChatId, setCurrentChatId] = useState(initialChat.id);
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>(initialChat.messages);
  const [chatError, setChatError] = useState("");
  const [showArchivedChats, setShowArchivedChats] = useState(false);
  const [voiceRepliesEnabled, setVoiceRepliesEnabled] = useState(false);
  const [voiceCallMode, setVoiceCallMode] = useState(false);
  const [recordingVoiceNote, setRecordingVoiceNote] = useState(false);
  const [attachments, setAttachments] = useState<LocalAttachment[]>([]);
  const [pendingVideoConfirmation, setPendingVideoConfirmation] = useState<{
    imageUrl: string; fileName: string; modelName: string; duration: number; resolution: string;
    aspectRatio: "16:9" | "9:16"; generateAudio: boolean; costLine: string; ownerLine: string;
    onConfirm: () => Promise<void>; onCancel: () => void;
  } | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskDetail, setNewTaskDetail] = useState("");
  const [knowledgeTitle, setKnowledgeTitle] = useState("");
  const [knowledgeContent, setKnowledgeContent] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const chatInputRef = useRef<HTMLInputElement>(null);
  const terminalRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const voiceCallRef = useRef(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceNoteChunksRef = useRef<Blob[]>([]);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const processingRef = useRef(false);
  const chatHistoryRef = useRef<ChatMessage[]>(initialChat.messages);
  const chatSessionsHydrated = useRef(false);
  const failedRequestRef = useRef<{ text: string; messages: ChatMessage[] } | null>(null);
  const pendingActivityLogsRef = useRef<Array<{ kind: LogKind; message: string }>>([]);
  const drawerTouchStartX = useRef<number | null>(null);
  const chatMessagesRef = useRef<HTMLDivElement>(null);
  const stickToLatestRef = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [chatMoreOpen, setChatMoreOpen] = useState(false);


  // Opening the chat screen or switching chats always starts at the newest message.
  useLayoutEffect(() => {
    stickToLatestRef.current = true;
  }, [view, commandTool, currentChatId]);

  useLayoutEffect(() => {
    const viewport = chatMessagesRef.current;
    if (!viewport || !stickToLatestRef.current) return;
    viewport.scrollTop = viewport.scrollHeight;
    setShowJumpToLatest(false);
  }, [view, commandTool, currentChatId, chatHistory, processing, chatStatus, chatSteps, workflowTasksQuery.data, approvalsQuery.data]);

  const handleChatScroll = () => {
    const viewport = chatMessagesRef.current;
    if (!viewport) return;
    const atLatest = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 88;
    stickToLatestRef.current = atLatest;
    setShowJumpToLatest(!atLatest);
  };

  const jumpToLatest = () => {
    stickToLatestRef.current = true;
    setShowJumpToLatest(false);
    const viewport = chatMessagesRef.current;
    viewport?.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" });
  };

  useEffect(() => {
    setProfileName(operator.name ?? "");
  }, [operator.name]);

  useEffect(() => {
    if (!auth.user || !chatSessionsQuery.isFetched || chatSessionsHydrated.current) return;
    chatSessionsHydrated.current = true;
    const remote = chatSessionsQuery.data ?? [];
    if (remote.length) {
      setChatSessions(remote as ChatSession[]);
      const activeId = window.sessionStorage.getItem("jarvis-active-chat-id");
      const active = remote.find(session => session.id === activeId && !session.archived) ?? remote.find(session => !session.archived) ?? remote[0];
      if (active) {
        window.sessionStorage.setItem("jarvis-active-chat-id", active.id);
        setCurrentChatId(active.id);
        chatHistoryRef.current = active.messages as ChatMessage[];
        setChatHistory((active.messages as ChatMessage[]).map(cleanSavedChatMessage));
      }
    } else {
      for (const session of chatSessions) chatSessionSave.mutate({ id: session.id, title: session.title, messages: session.messages, archived: Boolean(session.archived) });
    }
  }, [auth.user, chatSessionsQuery.isFetched, chatSessionsQuery.data]);

  useEffect(() => {
    if (auth.user && !chatSessionsHydrated.current) return;
    // Do not write to the database for every streamed token; save when the reply is done.
    const last = chatHistory[chatHistory.length - 1];
    if (processing && last?.role === "assistant" && chatMessageText(last.content)) return;
    const firstUserMessage = chatMessageText(chatHistory.find(message => message.role === "user")?.content ?? "").replace(/\n\n\[Evidence (?:staged|attached):[\s\S]*$/, "") || "New command session";
    const existing = chatSessions.find(session => session.id === currentChatId);
    const title = existing?.title === "New command session" || !existing ? firstUserMessage.slice(0, 46) : existing.title;
    const persistedMessages = chatHistory.map(message => ({ ...message, content: chatMessageText(message.content) }));
    const session: ChatSession = { id: currentChatId, title, updatedAt: Date.now(), messages: persistedMessages, archived: existing?.archived };
    setChatSessions(previous => {
      const updated = previous.some(item => item.id === currentChatId) ? previous.map(item => item.id === currentChatId ? session : item) : [session, ...previous];
      const limited = updated.slice(0, 100);
      window.localStorage.setItem("jarvis-chat-sessions", JSON.stringify(limited));
      return limited;
    });
    if (auth.user) chatSessionSave.mutate({ id: session.id, title: session.title, messages: persistedMessages, archived: Boolean(session.archived) });
  }, [chatHistory, currentChatId, auth.user, processing]);

  useEffect(() => {
    setConnections(previous => previous.map(connection => {
      if (connection.id === "video") return { ...connection, status: "Simulated", meta: "Local motion renderer available; external video providers are optional" };
      const catalogRecord = connectorCatalog.data?.find(item => item.provider === connection.id);
      const record = connectorList.data?.find(item => item.provider === connection.id);
      if (record?.status === "connected") return { ...connection, status: "Connected", meta: record.accountLabel || "Connected account" };
      if (record?.status === "pending") return { ...connection, status: "Pending", meta: "OAuth connection is pending" };
      if (record?.status === "error") return { ...connection, status: "Error", meta: "The last connection attempt failed" };
      return { ...connection, status: catalogRecord?.configured ? "Not connected" : "Setup required", meta: catalogRecord?.configured ? "OAuth is configured; connect an account" : connectionRequirements[connection.id] || "Provider configuration required" };
    }));
  }, [connectorCatalog.data, connectorList.data, providerStatus.data]);

  const gmailLeadReplyNotifications = (activityQuery.data ?? []).flatMap(event => {
    try {
      const metadata = JSON.parse(event.metadata ?? "{}") as { kind?: string; approvalId?: number; sender?: string; subject?: string; draft?: string; leadId?: number };
      if (metadata.kind !== "gmail_lead_reply" || !Number.isInteger(metadata.approvalId) || !metadata.draft) return [];
      return [{ eventId: event.id, approvalId: metadata.approvalId!, sender: metadata.sender ?? "Lead", subject: metadata.subject ?? "Lead reply", draft: metadata.draft, leadId: metadata.leadId }];
    } catch { return []; }
  }).filter(item => !resolvedGmailLeadReplyApprovals.includes(item.approvalId)).slice(0, 5);

  useEffect(() => {
    if (!activityQuery.data) return;
    setLogs(activityQuery.data.map(event => ({
      id: event.id,
      time: new Date(event.createdAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      kind: (event.kind as LogKind) || "info",
      message: event.message,
    })));
  }, [activityQuery.data]);

  useEffect(() => {
    if (!workflowTasksQuery.data) return;
    setTasks(workflowTasksQuery.data.map(task => ({
      id: String(task.id),
      title: task.title,
      detail: task.detail,
      stage: task.status === "running" ? "Running" : task.status === "completed" ? "Complete" : task.status === "failed" ? "Failed" : task.status === "cancelled" ? "Cancelled" : task.status === "approved" ? "Approved" : task.status === "awaiting_approval" ? "Awaiting approval" : "Pending",
      progress: task.progress,
      approvalRequired: Boolean(task.approvalRequired),
    })));
  }, [workflowTasksQuery.data]);

  useEffect(() => {
    if (!approvalsQuery.data) return;
    const mappedApprovals = approvalsQuery.data.map(item => ({
      id: String(item.id),
      action: item.action,
      detail: (() => {
        if (item.tag !== "agent_tool") return item.detail;
        try {
          const payload = JSON.parse(item.detail) as { input?: { title?: string; detail?: string }; description?: string };
          const title = payload.input?.title ? `Task title: ${payload.input.title}` : "Internal workspace task";
          const detail = payload.input?.detail ? `\nDetails: ${payload.input.detail}` : "";
          return `J.A.R.V.I.S is requesting permission to create an internal task. ${title}${detail}`;
        } catch { return "J.A.R.V.I.S is requesting permission for an internal workspace action."; }
      })(),
      tag: item.tag,
      risk: item.risk === "sensitive" ? "Sensitive" as const : "Review" as const,
      status: item.status,
      icon: item.tag.toLowerCase().includes("agent") ? ListTodo : item.tag.toLowerCase().includes("content") ? Video : item.tag.toLowerCase().includes("deploy") ? Rocket : Mail,
    }));
    setApprovals(mappedApprovals.filter(item => item.status === "pending"));
    setApprovalHistory(mappedApprovals.filter(item => item.status !== "pending"));
  }, [approvalsQuery.data]);

  useEffect(() => {
    const apify = environmentQuery.data?.find(item => item.name === "APIFY_API_TOKEN");
    if (!apify) return;
    setConnections(previous => previous.map(connection => connection.id === "apify"
      ? { ...connection, status: "Setup required", meta: apify.configured ? "Token saved; provider identity and actor execution are not verified" : "API token required" }
      : connection));
  }, [environmentQuery.data]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    processingRef.current = processing;
  }, [processing]);

  useEffect(() => {
    const browserWindow = window as Window & typeof globalThis & {
      SpeechRecognition?: BrowserSpeechRecognitionConstructor;
      webkitSpeechRecognition?: BrowserSpeechRecognitionConstructor;
    };
    const Recognition = browserWindow.SpeechRecognition ?? browserWindow.webkitSpeechRecognition;
    setVoiceSupported(Boolean(Recognition));
    if (!Recognition) return;

    const recognition = new Recognition();
    recognition.lang = "en-US";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onstart = () => {
      setListening(true);
      setLastAction("LISTENING FOR INSTRUCTION");
      addLog("info", "Microphone armed. J.A.R.V.I.S is listening...");
    };
    recognition.onresult = event => {
      let transcript = "";
      for (let index = 0; index < event.results.length; index += 1) {
        transcript += event.results[index][0].transcript;
      }
      const normalizedTranscript = transcript.trim();
      setCommand(normalizedTranscript);
      if (event.results[event.results.length - 1]?.isFinal && normalizedTranscript) {
        submitText(normalizedTranscript);
      }
    };
    recognition.onerror = event => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        voiceCallRef.current = false;
        setVoiceCallMode(false);
        flash("Microphone permission blocked", "Open J.A.R.V.I.S in Chrome, allow microphone access, then try Voice again.");
      }
      setListening(false);
      setLastAction("SYSTEM READY");
      addLog("error", `Voice input error${event.error ? `: ${event.error}` : "."}`);
      flash("Voice input interrupted", "Check microphone permission and try Voice Mode again.");
    };
    recognition.onend = () => {
      if (voiceCallRef.current) {
        window.setTimeout(() => {
          if (!voiceCallRef.current || recognitionRef.current !== recognition) return;
          try { recognition.start(); } catch { /* browser is already restarting */ }
        }, 180);
        return;
      }
      setListening(false);
      recognitionRef.current = null;
      setLastAction(previous => previous === "LISTENING FOR INSTRUCTION" ? "SYSTEM READY" : previous);
    };
    recognitionRef.current = recognition;
    return () => {
      recognition.abort();
      recognitionRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const typing = target.tagName === "INPUT" || target.tagName === "TEXTAREA";
      if ((event.key === "/" && !typing) || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")) {
        event.preventDefault();
        chatInputRef.current?.focus();
      }
      if ((event.key.toLowerCase() === "c") && !typing) {
        setLocation(workspaceRoutes.Integrations);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (terminalRef.current) terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
  }, [logs]);

  const connectedCount = useMemo(() => connections.filter(connection => connection.status === "Connected").length, [connections]);
  const addLog = (kind: LogKind, message: string) => {
    if (processingRef.current) {
      pendingActivityLogsRef.current.push({ kind, message });
      return;
    }
    activityRecord.mutate({ kind, message });
  };
  const flash = (title: string, detail: string) => {
    setNotification({ title, detail });
    window.setTimeout(() => setNotification(null), 3600);
  };
  const navigateTo = (nextView: View) => {
    if (nextView === "Overview") setLocation("/dashboard");
    else if (nextView === "Settings") setLocation("/settings");
    else if (nextView === "Billing") setLocation("/billing");
    else if (nextView === "Leads & Outreach") setLocation("/leads");
    else if (nextView === "Integrations") setLocation("/integrations");
    else {
      const toolByView: Partial<Record<View, CommandTool>> = { "AI Assistant": "chat", "Tasks & Workflows": "tasks", "Leads & Outreach": "leads", Integrations: "connections", "Video Studio": "video", Analytics: "analytics", "Approval Center": "approvals" };
      setCommandTool(toolByView[nextView] ?? "chat");
      setLocation("/assistant");
    }
    setSidebarOpen(false);
  };

  const startNewChat = () => {
    if (processingRef.current) { flash("Please wait", "J.A.R.V.I.S is still replying."); return; }
    stickToLatestRef.current = true;
    setShowJumpToLatest(false);
    const id = `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    window.sessionStorage.setItem("jarvis-active-chat-id", id);
    setCurrentChatId(id);
    failedRequestRef.current = null;
    setChatError("");
    chatHistoryRef.current = [welcomeMessage];
    setChatHistory([welcomeMessage]);
    flash("New chat ready", "Past conversations remain available in memory.");
  };

  const openChat = (session: ChatSession) => {
    if (processingRef.current) { flash("Please wait", "J.A.R.V.I.S is still replying."); return; }
    stickToLatestRef.current = true;
    setShowJumpToLatest(false);
    window.sessionStorage.setItem("jarvis-active-chat-id", session.id);
    setCurrentChatId(session.id);
    failedRequestRef.current = null;
    setChatError("");
    chatHistoryRef.current = session.messages;
    setChatHistory(session.messages);
    if (auth.user) chatSessionSave.mutate({ id: session.id, title: session.title, messages: session.messages, archived: Boolean(session.archived) });
    flash("Chat restored", session.title);
  };

  const archiveChat = (session: ChatSession) => {
    if (processingRef.current) { flash("Please wait", "J.A.R.V.I.S is still replying."); return; }
    const archived = !session.archived;
    const nextSessions = chatSessions.map(item => item.id === session.id ? { ...item, archived, updatedAt: Date.now() } : item);
    setChatSessions(nextSessions);
    window.localStorage.setItem("jarvis-chat-sessions", JSON.stringify(nextSessions));
    if (auth.user) chatSessionSave.mutate({ id: session.id, title: session.title, messages: session.messages, archived });
    if (session.id === currentChatId) {
      const nextActive = nextSessions.filter(item => !item.archived).sort((a, b) => b.updatedAt - a.updatedAt)[0];
      if (nextActive) openChat(nextActive);
      else startNewChat();
    }
    flash(archived ? "Chat archived" : "Chat restored", archived ? "It has been removed from the active memory rail." : "It is available again in your active chats.");
  };

  const deleteChat = (session: ChatSession) => {
    if (processingRef.current) { flash("Please wait", "J.A.R.V.I.S is still replying."); return; }
    const nextSessions = chatSessions.filter(item => item.id !== session.id);
    setChatSessions(nextSessions);
    window.localStorage.setItem("jarvis-chat-sessions", JSON.stringify(nextSessions));
    if (auth.user) chatSessionDelete.mutate({ id: session.id });
    if (session.id === currentChatId) {
      const nextActive = nextSessions.filter(item => !item.archived).sort((a, b) => b.updatedAt - a.updatedAt)[0];
      if (nextActive) openChat(nextActive);
      else startNewChat();
    }
    flash("Chat deleted", "The conversation was permanently removed from this browser.");
  };

  const approveTask = async (task: TaskItem) => {
    try {
      await workflowTaskUpdate.mutateAsync({ id: Number(task.id), approvalRequired: false });
      addLog("success", `Preparation approved for task: ${task.title}. No workflow execution was started.`);
      flash("Preparation approved", `${task.title} is cleared for preparation only. External execution remains adapter-gated.`);
    } catch (error) {
      flash("Approval could not be saved", error instanceof Error ? error.message : "The task service is unavailable.");
    }
  };

  const createTask = () => {
    const title = newTaskTitle.trim();
    const detail = newTaskDetail.trim();
    if (!title || !detail) { flash("Task details required", "Enter both a task title and a short description."); return; }
    workflowTaskCreate.mutate({ title, detail, approvalRequired: true });
  };

  const editTask = async (task: TaskItem) => {
    const title = window.prompt("Edit task title", task.title);
    if (title === null) return;
    const detail = window.prompt("Edit task description", task.detail);
    if (detail === null) return;
    if (!title.trim() || !detail.trim()) { flash("Invalid task", "Title and description cannot be empty."); return; }
    try {
      await workflowTaskUpdate.mutateAsync({ id: Number(task.id), title: title.trim(), detail: detail.trim() });
      flash("Task updated", "Your changes were saved.");
    } catch {
      // The mutation error handler displays the backend failure.
    }
  };

  const updateTaskStatus = (task: TaskItem, status: "completed" | "cancelled" | "failed") => {
    workflowTaskUpdate.mutate({ id: Number(task.id), status, progress: status === "completed" ? 100 : task.progress });
  };

  const uploadAttachment = async (attachment: LocalAttachment) => {
    if (!attachment.file) return;
    const file = attachment.file;
    setAttachments(previous => previous.map(item => item.id === attachment.id ? { ...item, uploadStatus: "uploading", uploadProgress: 15, uploadError: undefined } : item));
    try {
      const dataUrl = await readBlobAsDataUrl(file);
      setAttachments(previous => previous.map(item => item.id === attachment.id ? { ...item, dataUrl, uploadProgress: 45 } : item));
      const mimeType = attachment.type;
      const allowedMime = mimeType.startsWith("image/") ? (["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mimeType) ? mimeType : "image/jpeg") : mimeType === "application/pdf" ? mimeType : mimeType.startsWith("audio/") ? (["audio/webm", "audio/ogg", "audio/mpeg", "audio/mp4", "audio/wav"].includes(mimeType) ? mimeType : "audio/webm") : mimeType.startsWith("video/") ? (["video/mp4", "video/webm", "video/quicktime"].includes(mimeType) ? mimeType : "video/mp4") : "application/pdf";
      const uploaded = await mediaUpload.mutateAsync({ fileName: file.name, contentType: allowedMime as "image/jpeg" | "image/png" | "image/webp" | "image/gif" | "application/pdf" | "audio/webm" | "audio/ogg" | "audio/mpeg" | "audio/mp4" | "audio/wav" | "video/mp4" | "video/webm" | "video/quicktime", dataBase64: dataUrl.split(",")[1] ?? "" });
      setAttachments(previous => previous.map(item => item.id === attachment.id ? { ...item, dataUrl: uploaded.url, storageKey: uploaded.storageKey, uploadStatus: "ready", uploadProgress: 100, uploadError: undefined } : item));
    } catch {
      setAttachments(previous => previous.map(item => item.id === attachment.id ? { ...item, uploadStatus: "failed", uploadProgress: 0, uploadError: "Upload failed. Check your connection and retry." } : item));
    }
  };
  const retryAttachment = (id: string) => { const item = attachments.find(attachment => attachment.id === id); if (item) void uploadAttachment(item); };

  const handleAttachmentSelection = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    const accepted = files.slice(0, Math.max(0, 5 - attachments.length));
    const staged: LocalAttachment[] = [];
    let remainingMediaBytes = Math.max(0, MAX_TOTAL_ATTACHMENT_BYTES - attachments.filter(item => item.textContent === undefined).reduce((sum, item) => sum + item.size, 0));
    for (const file of accepted) {
      const officeFile = isOfficeDocumentFile(file);
      const textDocument = isTextDocumentFile(file) || officeFile;
      const mediaType = file.type || (officeFile ? officeMimeType(file.name) : "application/octet-stream");
      const supported = mediaType.startsWith("image/") || mediaType === "application/pdf" || mediaType.startsWith("audio/") || mediaType.startsWith("video/") || textDocument;
      if (!supported || file.size > (textDocument ? OFFICE_MAX_BYTES : MAX_ATTACHMENT_BYTES) || (!textDocument && file.size > remainingMediaBytes)) continue;
      if (!textDocument) remainingMediaBytes -= file.size;
      try {
        const rawText = officeFile ? await extractOfficeText(file) : textDocument ? await file.text() : undefined;
        staged.push({ id: typeof crypto.randomUUID === "function" ? crypto.randomUUID() : file.name + "-" + file.lastModified, name: file.name, type: mediaType, size: file.size, dataUrl: "", textContent: rawText?.slice(0, 20000), textTruncated: rawText !== undefined && rawText.length > 20000, previewUrl: file.type.startsWith("image/") || file.type.startsWith("video/") || file.type.startsWith("audio/") ? URL.createObjectURL(file) : undefined, file: textDocument ? undefined : file, uploadStatus: textDocument ? "ready" : "uploading", uploadProgress: textDocument ? 100 : 10 });
      } catch { /* A malformed local document is skipped without discarding other files. */ }
    }
    setAttachments(previous => [...previous, ...staged].slice(-5));
    for (const item of staged) if (item.file) void uploadAttachment(item);
    if (files.length > staged.length) flash("Some files were skipped", "Check file type, size and the five-attachment limit.");
    event.target.value = "";
  };
  const removeAttachment = (id: string) => setAttachments(previous => previous.filter(item => item.id !== id));
  const toggleVoiceNote = async () => {
    if (recordingVoiceNote) { mediaRecorderRef.current?.stop(); return; }
    if (!("MediaRecorder" in window) || !navigator.mediaDevices?.getUserMedia) { flash("Voice notes unavailable", "This browser does not expose microphone recording."); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      voiceNoteChunksRef.current = [];
      recorder.ondataavailable = event => { if (event.data.size) voiceNoteChunksRef.current.push(event.data); };
      recorder.onstop = () => {
        const blob = new Blob(voiceNoteChunksRef.current, { type: recorder.mimeType || "audio/webm" });
        stream.getTracks().forEach(track => track.stop());
        setRecordingVoiceNote(false);
        if (blob.size > MAX_ATTACHMENT_BYTES || attachments.length >= 5) { flash("Voice note not added", "Keep recordings under 2.5 MiB and within the five-file limit."); return; }
        const file = new File([blob], "voice-note-" + Date.now() + ".webm", { type: "audio/webm" });
        const item: LocalAttachment = { id: "voice-" + Date.now(), name: file.name, type: file.type, size: file.size, dataUrl: "", previewUrl: URL.createObjectURL(blob), file, uploadStatus: "uploading", uploadProgress: 10 };
        setAttachments(previous => [...previous, item]);
        void uploadAttachment(item);
        flash("Voice note staged", "Your recording is uploading and will be ready to send shortly.");
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecordingVoiceNote(true);
      flash("Recording voice note", "Speak naturally, then press Voice note again to stop.");
    } catch { flash("Microphone permission required", "Allow microphone access to record a voice note."); }
  };
  const toggleVoiceCall = () => {
    if (!voiceSupported) {
      flash("Voice call unavailable", "Use a browser with Speech Recognition support and allow microphone access.");
      return;
    }
    if (voiceCallMode) {
      voiceCallRef.current = false;
      setVoiceCallMode(false);
      recognitionRef.current?.stop();
      flash("Voice call ended", "The conversation remains visible in the command channel.");
      return;
    }
    voiceCallRef.current = true;
    setVoiceCallMode(true);
    if (recognitionRef.current) {
      recognitionRef.current.continuous = true;
      try { recognitionRef.current.start(); } catch { /* already listening */ }
    }
    flash("Voice call active", "Speak naturally. J.A.R.V.I.S will answer through the conversation channel.");
  };

  const runAction = (id: string, label: string) => {
    setHistory(prev => [label, ...prev].slice(0, 5));
    setLastAction("NO EXECUTION ADAPTER");
    flash(`${label} unavailable`, id === "outreach"
      ? "No lead or outreach backend is connected yet. Nothing was scraped or sent."
      : id === "video"
        ? "No video provider is configured. No draft was generated."
        : "No deployment workflow is connected. Nothing was pushed or deployed.");
  };

  const speakAssistant = (text: string) => {
    if (!voiceRepliesEnabled || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.replace(/[*#`]/g, ""));
    utterance.rate = 0.9;
    utterance.pitch = 1.08;
    utterance.volume = 1;
    const availableVoices = window.speechSynthesis.getVoices();
    const preferredVoice = availableVoices.find(voice => /en[-_](GB|US)/i.test(voice.lang) && /female|zira|samantha|karen|serena|victoria/i.test(voice.name)) ?? availableVoices.find(voice => /en[-_](GB|US)/i.test(voice.lang));
    if (preferredVoice) utterance.voice = preferredVoice;
    window.speechSynthesis.speak(utterance);
  };
  const toggleVoiceReplies = () => {
    setVoiceRepliesEnabled(previous => {
      const next = !previous;
      if (!next && "speechSynthesis" in window) window.speechSynthesis.cancel();
      return next;
    });
  };
  const buildAttachmentPart = (attachment: LocalAttachment): ChatContentPart => attachment.textContent !== undefined
    ? { type: "text", text: `[Attached text document: ${attachment.name}]\n${attachment.textContent}${attachment.textTruncated ? "\n[Document content limited to the first 20,000 characters.]" : ""}` }
    : attachment.type.startsWith("image/")
    ? { type: "image_url", image_url: { url: attachment.dataUrl, detail: "auto", storageKey: attachment.storageKey, fileName: attachment.name, size: attachment.size } }
    : attachment.type.startsWith("video/")
      ? { type: "video_url", video_url: { url: attachment.dataUrl, storageKey: attachment.storageKey, fileName: attachment.name, size: attachment.size } }
      : { type: "file_url", file_url: { url: attachment.dataUrl, mime_type: attachment.type, storageKey: attachment.storageKey, fileName: attachment.name, size: attachment.size } };

  const submitText = async (text: string) => {
    const trimmed = text.trim() || (attachments.length ? "Please inspect the attached files." : "");
    if (!trimmed || processingRef.current) return;
    if (attachments.some(item => item.uploadStatus !== "ready")) { setChatError("Finish or retry each attachment upload before sending."); return; }
    // Some mobile webviews do not expose crypto.randomUUID even when the app is otherwise usable.
    // Keep request creation inside a safe fallback so a tap can never fail before the send UI is updated.
    const requestId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `jarvis-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    const sendStartedAt = typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
    processingRef.current = true;
    setProcessing(true);
    setChatStatus("thinking");
    setChatSteps([]);
    setChatError("");
    setHistory(prev => [trimmed, ...prev].slice(0, 5));
    const submittedAttachments = attachments;
    // Clear the composer immediately; the optimistic user message is persisted by the chat-history effect.
    setCommand(current => current.trim() === trimmed ? "" : current);
    const previousFailure = failedRequestRef.current;
    const isRetry = previousFailure?.text === trimmed;
    let nextMessages: ChatMessage[];
    if (isRetry) {
      nextMessages = previousFailure.messages.map(message => {
        const { delivery: _delivery, ...cleanMessage } = message;
        return cleanMessage;
      });
    } else {
      failedRequestRef.current = null;
      addLog("user", trimmed);
      const attachmentSummary = submittedAttachments.length ? `\n\n[Evidence attached: ${submittedAttachments.map(item => `${item.name} (${item.type})`).join(", ")}]` : "";
      const userContent: ChatMessage["content"] = submittedAttachments.length
        ? [{ type: "text", text: `${trimmed}${attachmentSummary}` }, ...submittedAttachments.map(buildAttachmentPart)]
        : `${trimmed}${attachmentSummary}`;
      nextMessages = [...chatHistoryRef.current, { role: "user" as const, content: userContent }].slice(-24);
      chatHistoryRef.current = nextMessages;
      setChatHistory(nextMessages);
      stickToLatestRef.current = true;
    }
    if (!isRetry && isVideoRequest(trimmed)) {
      const preparingMessage: ChatMessage = { role: "assistant", content: "Preparing your video request…", videoSubmitting: true, videoStartedAt: Date.now() };
      nextMessages = [...nextMessages, preparingMessage].slice(-24);
      chatHistoryRef.current = nextMessages;
      setChatHistory(nextMessages);
      stickToLatestRef.current = true;
    }
    setLastAction("J.A.R.V.I.S IS THINKING");
    addLog("info", "Processing command through the J.A.R.V.I.S reasoning core. No external workflow was started.");
    addLog("info", "J.A.R.V.I.S reasoning core is analyzing the request...");
    setLastAction("REASONING CORE ACTIVE");
    try {
      if (isVideoRequest(trimmed)) {
        const selectedModel = videoModels.data?.find(model => model.id === "meta/muse-video-2");
        let videoReply = "";
        let jobId = "";
        const referenceAttachment = submittedAttachments.find(item => item.type.startsWith("image/") && Boolean(item.storageKey) && item.uploadStatus === "ready");
        if (!referenceAttachment?.storageKey) {
          videoReply = "I can't use a character photo for this request because the latest message has no successfully uploaded image. Nothing was submitted. Attach the photo again and resend the video request.";
        } else if (videoModels.isLoading) {
          videoReply = "I recognised a video request. The reference-capable video model catalogue is still loading; please send the request again in a moment.";
        } else if (!selectedModel) {
          videoReply = "J.A.R.V.I.S could not find the reference-image video model. Nothing was submitted.";
        } else if (!selectedModel.generationEnabled) {
          videoReply = "J.A.R.V.I.S video generation is not available right now. No video was submitted.";
        } else {
          const durations = selectedModel.supportedDurations?.length ? selectedModel.supportedDurations : [5];
          const minuteMatch = trimmed.match(/\b(\d{1,3})\s*(?:minutes?|mins?)\b/i);
          const secondMatch = trimmed.match(/\b(\d{1,3})\s*(?:seconds?|secs?)\b/i);
          const requestedDuration = minuteMatch ? Number(minuteMatch[1]) * 60 : secondMatch ? Number(secondMatch[1]) : null;
          const duration = requestedDuration && durations.includes(requestedDuration) ? requestedDuration : durations.includes(5) ? 5 : Number(durations[0]);
          const resolutions = selectedModel.supportedResolutions?.length ? selectedModel.supportedResolutions : ["720p"];
          const resolution = (resolutions.includes("720p") ? "720p" : resolutions[0]) as "480p" | "720p" | "1080p";
          const ratios = selectedModel.supportedAspectRatios?.length ? selectedModel.supportedAspectRatios : ["16:9"];
          const aspectRatio: "16:9" | "9:16" = /(?:9\s*:\s*16|vertical|portrait|reels|tiktok)/i.test(trimmed) ? "9:16" : "16:9";
          const generateAudio = true;
          const estimate = estimateChatVideoCost(selectedModel.pricingSkus, duration, resolution, generateAudio);
          if (requestedDuration !== null && requestedDuration > 600) {
            videoReply = "J.A.R.V.I.S supports finished videos up to 10 minutes (600 seconds), not longer. No generation was submitted.";
          } else if (requestedDuration !== null && requestedDuration > 30) {
            videoReply = "I recognised your long-form video request. This chat flow currently generates one short clip at a time. Use Video Studio to generate clips and assemble them; no job was submitted.";
          } else if (requestedDuration !== null && !durations.includes(requestedDuration)) {
            videoReply = "That video duration is not currently supported. Please choose a supported duration.";
          } else if (!ratios.includes(aspectRatio)) {
            videoReply = "The selected model does not support the requested 16:9 or 9:16 format. Nothing was submitted.";
          } else if (estimate === null) {
            videoReply = "J.A.R.V.I.S cannot confirm a safe price for those video settings yet. Nothing was submitted.";
          } else {
            const quote = await videoQuote.mutateAsync({ model: selectedModel.id, duration, resolution, generateAudio });
            const costLine = quote.unlimited ? "Your owner account has unlimited credits." : "Maximum charge: " + quote.estimatedCredits.toLocaleString() + " J.A.R.V.I.S credits.";
            const ownerLine = operator.role === "admin" && quote.estimatedUsd !== undefined ? "Model: " + quote.model + " · Estimated maximum: " + quote.estimatedUsd.toFixed(4) + " USD" : "";
            const finishVideoRequest = (reply: string, submittedJobId?: string) => {
              const videoMessage: ChatMessage = { role: "assistant", content: reply, ...(submittedJobId ? { videoJobId: submittedJobId, videoStartedAt: Date.now() } : {}) };
              const updatedMessages = [...nextMessages.slice(0, -1), videoMessage].slice(-24);
              chatHistoryRef.current = updatedMessages;
              setChatHistory(updatedMessages);
              setAttachments(current => current === submittedAttachments ? [] : current);
              setPendingVideoConfirmation(null);
              setLastAction("SYSTEM READY");
              chatSessionSave.mutate({ id: currentChatId, title: chatSessions.find(session => session.id === currentChatId)?.title ?? trimmed.slice(0, 46), messages: updatedMessages, archived: false });
            };
            setPendingVideoConfirmation({
              imageUrl: referenceAttachment.dataUrl,
              fileName: referenceAttachment.name,
              modelName: "Meta Muse Video 2",
              duration,
              resolution,
              aspectRatio,
              generateAudio,
              costLine,
              ownerLine,
              onConfirm: async () => {
                try {
                  const result = await videoGenerate.mutateAsync({
                    model: selectedModel.id,
                    prompt: trimmed,
                    duration,
                    aspectRatio,
                    resolution,
                    generateAudio,
                    referenceImageStorageKey: referenceAttachment.storageKey!,
                  });
                  jobId = result.jobId;
                  finishVideoRequest("J.A.R.V.I.S is creating your video with your attached photo as a character reference.", jobId);
                  addLog("success", "Video request submitted with a verified character reference photo.");
                } catch {
                  finishVideoRequest("The video provider could not accept this photo reference. No video was created. Your photo was not silently replaced with a different character.");
                  addLog("error", "Video submission failed while using the attached character reference.");
                }
              },
              onCancel: () => {
                finishVideoRequest("Video generation cancelled. No video was submitted.");
              },
            });
            return;
          }
        }
        const videoMessage: ChatMessage = { role: "assistant", content: videoReply, ...(jobId ? { videoJobId: jobId, videoStartedAt: Date.now() } : {}) };
        const updatedMessages = [...nextMessages.slice(0, -1), videoMessage].slice(-24);
        chatHistoryRef.current = updatedMessages;
        setChatHistory(updatedMessages);
        failedRequestRef.current = null;
        setCommand(current => current.trim() === trimmed ? "" : current);
        setAttachments(current => current === submittedAttachments ? [] : current);
        addLog("success", videoReply);
        setLastAction("SYSTEM READY");
        return;
      }
      const outgoingMessages = nextMessages.map((message, index) => {
        if (message.role !== "user" || index === nextMessages.length - 1 || !Array.isArray(message.content)) return message;
        const hadAttachment = message.content.some(part => part.type !== "text");
        return hadAttachment
          ? { ...message, content: `${chatMessageText(message.content)}\n\n[Earlier attachment omitted from this follow-up request; its filename is retained above.]` }
          : message;
      });
      // Normalize the full history before either transport: old empty turns are harmless,
      // payloads contain only role/content, and no request exceeds the server's history limits.
      const safeMessages = outgoingMessages
        .map(message => ({
          role: message.role,
          content: typeof message.content === "string"
            ? message.content.trim().slice(0, 6000)
            : message.content.map((part): ChatContentPart => {
              if (part.type === "text") return { ...part, text: part.text.trim().slice(0, 6000) };
              if (part.type === "image_url") return { type: "image_url", image_url: { url: part.image_url.url, detail: part.image_url.detail } };
              if (part.type === "file_url" && (part.file_url.mime_type === "application/pdf" || part.file_url.mime_type?.startsWith("audio/"))) return { type: "file_url", file_url: { url: part.file_url.url, mime_type: part.file_url.mime_type, storageKey: part.file_url.storageKey, fileName: part.file_url.fileName, size: part.file_url.size } };
              const fileName = part.type === "video_url" ? part.video_url.fileName ?? "video" : part.file_url.fileName ?? "file";
              return { type: "text", text: "[Attachment saved: " + fileName + ". J.A.R.V.I.S can preview this file, but cannot analyze this format.]" };
            }),
        }))
        .filter(message => typeof message.content === "string"
          ? Boolean(message.content)
          : message.content.some(part => part.type !== "text" || Boolean(part.text.trim())))
        .slice(-24)
        .map(message => ({ role: message.role, content: message.content }));
      const canStream = submittedAttachments.length === 0;
      console.info("[JARVIS chat client]", { event: "send", requestId, messageCount: outgoingMessages.length, transport: canStream ? "sse" : "trpc" });
      if (canStream) {
        let streamedText = "";
        let firstVisibleWordLogged = false;
        chatHistoryRef.current = nextMessages.slice(-24);
        setChatHistory(chatHistoryRef.current);
        const token = window.localStorage.getItem("jarvis-supabase-access-token");
        const streamResponse = await fetch("/api/assistant/chat-stream", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ requestId, brain: "auto", messages: safeMessages }),
          signal: AbortSignal.timeout(55_000),
        });
        if (!streamResponse.ok) {
          let errorMessage = `Chat stream failed (HTTP ${streamResponse.status}).`;
          try { const body = await streamResponse.json() as { error?: string }; if (body.error) errorMessage = body.error; } catch { /* Keep HTTP fallback. */ }
          throw new Error(errorMessage);
        }
        if (!streamResponse.body) throw new Error("This browser could not open the chat response stream.");
        const reader = streamResponse.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let streamCompleted = false;
        const applyEvent = (rawEvent: string) => {
          const data = rawEvent.split("\n").filter(line => line.startsWith("data:")).map(line => line.slice(5).trim()).join("\n");
          if (!data) return;
          const event = JSON.parse(data) as { type: string; status?: "thinking" | "working"; text?: string; message?: string; step?: ChatProgressStep };
          if (event.type === "status") {
            setChatStatus(event.status ?? "thinking");
            if (event.step) setChatSteps(previous => [...previous.filter(step => step.id !== event.step!.id), event.step!]);
          } else if (event.type === "delta" && event.text) {
            streamedText += event.text;
            const updated = [...nextMessages, { role: "assistant" as const, content: streamedText }].slice(-24);
            chatHistoryRef.current = updated;
            setChatHistory(updated);
            if (!firstVisibleWordLogged && streamedText.trim()) {
              firstVisibleWordLogged = true;
              setChatStatus(null);
              requestAnimationFrame(() => console.info("[JARVIS chat client]", { event: "first_visible_word", requestId, elapsedMs: Math.round(performance.now() - sendStartedAt) }));
            }
          } else if (event.type === "complete") {
            streamCompleted = true;
          } else if (event.type === "error") {
            throw new Error(event.message || "The chat stream failed.");
          }
        };
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
          const events = buffer.split("\n\n");
          buffer = events.pop() ?? "";
          for (const rawEvent of events) applyEvent(rawEvent);
        }
        buffer += decoder.decode();
        if (buffer.trim()) applyEvent(buffer);
        if (!streamCompleted || !streamedText.trim()) throw new Error("The chat stream ended before a complete reply arrived.");
        console.info("[JARVIS chat client]", { event: "stream_complete", requestId, elapsedMs: Math.round(performance.now() - sendStartedAt) });
        failedRequestRef.current = null;
        setCommand(current => current.trim() === trimmed ? "" : current);
        setAttachments(current => current === submittedAttachments ? [] : current);
        setChatStatus(null);
        setChatSteps([]);
        addLog("success", streamedText);
        speakAssistant(streamedText);
        setLastAction("SYSTEM READY");
        return;
      }
      const response = await assistantChat.mutateAsync({ brain: "auto", requestId, messages: safeMessages });
      const responseReceivedAt = performance.now();
      console.info("[JARVIS chat client]", { event: "response_received", requestId, elapsedMs: Math.round(responseReceivedAt - sendStartedAt) });
      if (!response.message?.trim()) throw new Error("J.A.R.V.I.S returned an empty reply. Please retry.");
      const assistantMessage: ChatMessage = { role: "assistant", content: response.message.trim() };
      const normalizedMessages = response.latestAudioTranscript
        ? nextMessages.map((message, index) => index === nextMessages.length - 1 && message.role === "user" && Array.isArray(message.content)
          ? { ...message, content: message.content.map(part => part.type === "file_url" && part.file_url.mime_type?.toLowerCase().startsWith("audio/")
            ? { type: "text" as const, text: response.latestAudioTranscript! }
            : part) }
          : message)
        : nextMessages;
      const updatedMessages = [...normalizedMessages, assistantMessage].slice(-24);
      chatHistoryRef.current = updatedMessages;
      setChatHistory(updatedMessages);
      requestAnimationFrame(() => console.info("[JARVIS chat client]", { event: "first_visible_word", requestId, elapsedMs: Math.round(performance.now() - sendStartedAt) }));
      failedRequestRef.current = null;
      setCommand(current => current.trim() === trimmed ? "" : current);
      setAttachments(current => current === submittedAttachments ? [] : current);
      addLog("success", response.message);
      speakAssistant(response.message);
      addLog("success", "Workflow plan ready. J.A.R.V.I.S has prepared the next action for review.");
      setLastAction("SYSTEM READY");
      flash("J.A.R.V.I.S responded", "The response was generated. No external action was taken.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "The reasoning core is unavailable.";
      const failedMessages = isVideoRequest(trimmed)
        ? [...nextMessages.slice(0, -1), { role: "assistant" as const, content: "J.A.R.V.I.S could not submit this video. Please check your credits and try again. No video was created." }]
        : nextMessages.map((item, index) =>
          index === nextMessages.length - 1 && item.role === "user" ? { ...item, delivery: "failed" as const } : item
        );
      if (!isVideoRequest(trimmed)) failedRequestRef.current = { text: trimmed, messages: nextMessages };
      chatHistoryRef.current = failedMessages;
      setChatHistory(failedMessages);
      // Keep ordinary failed messages retryable; video errors get an explicit in-chat reason.
      setCommand(trimmed);
      setChatStatus(null);
      setChatSteps([]);
      setChatError(isVideoRequest(trimmed) ? "" : `Message was not delivered: ${message}`);
      addLog("error", `${isVideoRequest(trimmed) ? "Video submission failed" : "Reasoning core error"}: ${message}`);
      setLastAction("SYSTEM READY");
      flash("J.A.R.V.I.S needs attention", message);
    } finally {
      setProcessing(false);
      setChatStatus(null);
      processingRef.current = false;
      if (auth.user) {
        const existingSession = chatSessions.find(session => session.id === currentChatId);
        const firstUserMessage = chatMessageText(chatHistoryRef.current.find(message => message.role === "user")?.content ?? "").replace(/\n\n\[Evidence (?:staged|attached):[\s\S]*$/, "") || "New command session";
        const title = existingSession?.title === "New command session" || !existingSession ? firstUserMessage.slice(0, 46) : existingSession.title;
        const persistedMessages = chatHistoryRef.current
          .filter(message => message.role !== "assistant" || chatMessageText(message.content).trim())
          .map(message => ({ role: message.role, content: message.content }));
        chatSessionSave.mutate({ id: currentChatId, title, messages: persistedMessages, archived: Boolean(existingSession?.archived) });
      }
      const pendingActivityLogs = pendingActivityLogsRef.current.splice(0);
      for (const entry of pendingActivityLogs) activityRecord.mutate(entry);
      setLastAction("SYSTEM READY");
    }
  };

  const retryFailedMessage = () => {
    const failed = failedRequestRef.current;
    if (failed) {
      void submitText(failed.text);
      return;
    }
    // Recover a failed turn from persisted chat history after refresh. Rebuild the
    // retry context from the transcript rather than relying on an in-memory ref.
    const messages = chatHistoryRef.current;
    let failedIndex = -1;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index].role === "user" && messages[index].delivery === "failed") {
        failedIndex = index;
        break;
      }
    }
    if (failedIndex < 0) return;
    const failedMessage = messages[failedIndex];
    const text = chatMessageText(failedMessage.content).replace(/\n\n\[Evidence attached:[\s\S]*$/, "").trim();
    if (!text) return;
    const retryMessages = messages.slice(0, failedIndex + 1).map(message => {
      const { delivery: _delivery, ...cleanMessage } = message;
      return cleanMessage;
    });
    failedRequestRef.current = { text, messages: retryMessages };
    void submitText(text);
  };

  const submitCommand = () => submitText(command || "Please review the attached files and tell me what you find.");

  const toggleListening = () => {
    if (!voiceSupported) {
      addLog("error", "Voice Mode is unavailable in this browser.");
      flash("Voice Mode unavailable", "Use a browser with Speech Recognition support and allow microphone access.");
      return;
    }
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    try {
      recognitionRef.current?.start();
      flash("Listening mode enabled", "Speak your instruction now.");
    } catch {
      flash("Voice Mode is already active", "Finish the current transcript before starting another one.");
    }
  };

  const handleConnection = async (id: string) => {
    const connection = connections.find(item => item.id === id);
    if (!connection) return;
    if (id === "apify" || id === "n8n") { navigateTo("Settings"); flash("API Vault", "Add or update the provider credentials in Settings."); return; }
    if (id === "openai" || id === "video") {
      flash(connection.label, id === "openai" ? "OpenAI is an optional fallback provider; use the AI check to inspect the active provider." : "The local renderer is ready in Video Studio. External video publishing is not enabled.");
      return;
    }
    if (connection.status === "Connected") {
      await connectorDisconnect.mutateAsync({ provider: id as "github" | "vercel" | "instagram" | "tiktok" | "linkedin" | "gmail" });
      setConnections(prev => prev.map(item => item.id === id ? { ...item, status: "Not connected", meta: "Connection revoked" } : item));
      addLog("wait", `${connection.label} connection revoked. No new actions will be sent.`);
      flash(`${connection.label} disconnected`, "The server-side token was removed from active use.");
      return;
    }
    const configured = connectorCatalog.data?.find(item => item.provider === id)?.configured;
    if (!configured) {
      flash(`${connection.label} is not ready`, connectionRequirements[id] || "Configure the provider developer app in server secrets before connecting it.");
      addLog("wait", `${connection.label} cannot launch OAuth until its required setup is complete.`);
      return;
    }
    try {
      const result = await connectorStart.mutateAsync({ provider: id as "github" | "vercel" | "instagram" | "tiktok" | "linkedin" | "gmail" });
      window.location.assign(result.url);
    } catch (error) {
      flash(`${connection.label} connection unavailable`, error instanceof Error ? error.message : "Provider OAuth is not configured.");
    }
  };

  const resolveApproval = async (item: ApprovalItem, approved: boolean) => {
    try {
      await approvalDecide.mutateAsync({ id: Number(item.id), status: approved ? "approved" : "rejected" });
      flash(approved ? "Approval recorded" : "Action rejected", approved
        ? item.tag === "agent_tool" ? "The agent run has been queued to resume this approved step." : item.tag === "gmail_chat" ? "The approved email was sent through your connected Gmail account." : `${item.action} is approved and recorded.`
        : item.tag === "agent_tool" ? "The agent run has been stopped. The rejected action will not execute." : "The workflow remains paused and no action was sent.");
    } catch (error) {
      flash("Approval could not be saved", error instanceof Error ? error.message : "The approval service is unavailable.");
    }
  };

  const renderMetric = (label: string, value: string, detail: string, tone: string, icon: LucideIcon) => {
    const Icon = icon;
    return <div className="metric-tile"><div className="metric-tile-top"><span>{label}</span><Icon size={16} /></div><strong>{value}</strong><span className={`metric-tile-detail ${tone}`}>{detail}</span></div>;
  };

  const renderAssistantWorkspace = () => (
    <section className="workspace-page ai-page jarvis-full-chat">
      <div className="ai-conversation">

        <div className="ai-conversation-head jarvis-chat-topline">
          <div className="jarvis-chat-brand">
            <button className="chat-drawer-trigger" aria-label="Open menu" onClick={() => setSidebarOpen(true)}><Menu size={20} /></button>
            <div className="jarvis-chat-heading"><span className="section-eyebrow">J.A.R.V.I.S</span><h2>{chatSessions.find(session => session.id === currentChatId)?.title || "New conversation"}</h2><span className="jarvis-online"><i /> Online</span></div>
          </div>
          <div className="jarvis-chat-actions">
            <button className="secondary-action" onClick={startNewChat}><Sparkles size={14} /><span>New chat</span></button>
            <button className="secondary-action chat-more-trigger" aria-label="More voice options" onClick={() => setChatMoreOpen(value => !value)}><MoreHorizontal size={17} /></button>
            {chatMoreOpen && <div className="chat-more-menu"><button onClick={() => { setChatMoreOpen(false); void toggleVoiceNote(); }}><Radio size={14} /> {recordingVoiceNote ? "Stop voice note" : "Voice note"}</button><button onClick={() => { setChatMoreOpen(false); toggleVoiceCall(); }}>{voiceCallMode ? <PhoneOff size={14} /> : <Phone size={14} />}{voiceCallMode ? "End call" : "Voice call"}</button></div>}
            <button className="chat-profile-trigger" aria-label="Open profile" onClick={() => { if (!isPublicPreview) setProfileOpen(true); }}>{(operator.name ?? "AB").split(" ").map(part => part[0]).join("").slice(0, 2).toUpperCase()}</button>
          </div>
        </div>
        <div ref={chatMessagesRef} onScroll={handleChatScroll} className="ai-messages jarvis-full-chat-messages" aria-live="polite">
          {chatHistory.length === 1 && chatHistory[0].role === "assistant" && !processing ? <div className="jarvis-welcome"><div className="jarvis-welcome-orb"><span>J</span></div><h1>How can I help?</h1><p>Your command channel is ready.</p></div> : chatHistory.map((message, index) => <div className={`ai-message ${message.role} ${message.delivery === "failed" ? "message-failed" : ""}`} key={`${message.role}-${index}-${message.videoJobId ?? (message.videoSubmitting ? "video-pending" : "")}`}><div className="ai-avatar">{message.role === "assistant" ? "J" : "YOU"}</div><div className="ai-bubble"><span>{message.role === "assistant" ? "J.A.R.V.I.S" : message.delivery === "failed" ? "YOU · NOT SENT" : "YOU"}</span><div className="ai-message-markdown"><Streamdown>{cleanVideoText(chatMessageText(message.content))}</Streamdown></div>{message.delivery === "failed" && <small className="message-attachment-note">Not delivered. Use Retry below to send this message again.</small>}{Array.isArray(message.content) && message.content.filter(part => part.type !== "text").map((part, mediaIndex) => { const meta = part.type === "image_url" ? part.image_url : part.type === "video_url" ? part.video_url : part.file_url; const fileName = meta.fileName || "Attachment"; const fileSize = meta.size ? (meta.size / 1024).toFixed(0) + " KB" : ""; if (part.type === "image_url") return <button type="button" className="chat-image-attachment" key={mediaIndex} onClick={() => setLightboxUrl(part.image_url.url)}><img src={part.image_url.url} alt={fileName} /></button>; if (part.type === "video_url") return <div className="chat-media-attachment" key={mediaIndex}><video controls preload="metadata" src={part.video_url.url} /><span>{fileName} · {fileSize}</span></div>; if (part.file_url.mime_type?.startsWith("audio/")) return <div className="chat-media-attachment" key={mediaIndex}><audio controls preload="metadata" src={part.file_url.url} /><span>{fileName} · {fileSize}</span></div>; return <a className="chat-pdf-attachment" key={mediaIndex} href={part.file_url.url} target="_blank" rel="noreferrer"><span>PDF</span><strong>{fileName}</strong><small>{fileSize} · Open document</small></a>; })}{message.videoSubmitting && <ChatVideoCard jobId="" startedAt={message.videoStartedAt} submitting />}{message.videoJobId && <ChatVideoCard jobId={message.videoJobId} startedAt={message.videoStartedAt} />}{message.role === "assistant" && chatMessageText(message.content).trim() && !(processing && index === chatHistory.length - 1) && <AssistantMessageActions text={chatMessageText(message.content)} />}</div></div>)}
          {(workflowTasksQuery.data ?? []).filter(task => task.title === "Lead Hunter restaurant campaign" && (task.status === "pending" || task.status === "running")).slice(0, 1).map(task => {
            const campaign = parseLeadCampaignDetail(task.detail);
            if (!campaign) return null;
            const total = Math.min(100, Math.max(0, campaign.totalSaved ?? 0));
            // Older persisted campaigns may still contain the retired 500-lead target.
            // The current product limit is 100, so never display a larger target.
            const requested = Math.min(100, Math.max(total, campaign.requestedMaximum ?? 100));
            const progress = task.progress ?? 0;
            return <div className="chat-video-status lead-campaign-chat-card" key={task.id} role="status"><strong>LEAD HUNTER · {task.status === "completed" ? "CAMPAIGN COMPLETE" : task.error === "Stopped by you" ? "STOPPED" : task.status === "failed" ? "CAMPAIGN FAILED" : "SEARCHING"}</strong><span>{total} of {requested} leads saved · {campaign.completedMarkets ?? 0}/{campaign.totalMarkets ?? 0} markets · {progress}%</span>{campaign.activeMarket && <span>Current city: {campaign.activeMarket.city}, {campaign.activeMarket.country}</span>}{campaign.lastUpdatedAt && <span>Last update: {new Date(campaign.lastUpdatedAt).toLocaleString()}</span>}{(task.status === "pending" || task.status === "running") && <><button type="button" className="secondary-action" onClick={async () => { try { await leadAdvance.mutateAsync(); await workflowTasksQuery.refetch(); } catch (error) { console.warn("[Lead Hunter] manual retry failed", error); } }}>Retry step</button><button type="button" className="secondary-action" onClick={async () => { await leadStop.mutateAsync(); await workflowTasksQuery.refetch(); }}>Stop search</button></>}{(campaign.lastError || task.error) && <span>Last error: {campaign.lastError || task.error}</span>}{(campaign.leads?.length ?? 0) > 0 && <details open><summary>View {campaign.leads!.length} saved businesses</summary><div className="lead-campaign-chat-list">{campaign.leads!.map(lead => <div className="lead-campaign-chat-row" key={lead.id}><b>{lead.name}</b><small>{lead.city}, {lead.country} · Score {lead.score}</small>{lead.email && <small>Email: {lead.email}</small>}{lead.phone && <small>Phone: {lead.phone}</small>}<a href={lead.sourceUrl} target="_blank" rel="noreferrer">Source record</a></div>)}</div></details>}</div>;
          })}
          {approvals.filter(item => { if (item.tag !== "gmail_chat") return false; try { return Number.isInteger((JSON.parse(item.detail) as { leadId?: number }).leadId); } catch { return false; } }).map(item => {
            const draft = parseGmailApproval(item.detail);
            if (!draft) return null;
            return <div className="chat-video-status lead-campaign-chat-card" key={"chat-approval-" + item.id}><strong>EMAIL APPROVAL REQUIRED</strong><span>To: {draft.to}</span><span>Subject: {draft.subject}</span><p className="chat-approval-body">{draft.body}</p><div className="approval-queue-actions"><button className="approve-action" disabled={approvalDecide.isPending} onClick={() => void resolveApproval(item, true)}><Check size={14} /> Approve & send</button><button className="reject-action" disabled={approvalDecide.isPending} onClick={() => void resolveApproval(item, false)}><X size={14} /> Reject</button><button className="text-action" onClick={() => navigateTo("Approval Center")}>Open Approval Center <ChevronRight size={13} /></button></div></div>;
          })}
          {processing && chatStatus !== null && <div className="ai-message assistant"><div className="ai-avatar">J</div><div className="ai-bubble thinking-bubble"><span>J.A.R.V.I.S · {chatStatus === "working" ? "WORKING…" : "THINKING…"}</span>{chatSteps.length > 0 && <ul className="chat-progress-steps">{chatSteps.map(step => <li key={step.id} data-status={step.status}><span>{step.status === "completed" ? "✓" : step.status === "failed" ? "!" : "•"}</span>{step.title}</li>)}</ul>}{chatStatus !== null && <p><i /><i /><i /></p>}</div></div>}
        </div>
        {lightboxUrl && <div className="chat-image-lightbox" role="dialog" aria-modal="true" onClick={() => setLightboxUrl(null)}><button type="button" aria-label="Close image preview" onClick={() => setLightboxUrl(null)}><X size={20} /></button><img src={lightboxUrl} alt="Attachment preview" /></div>}
        {showJumpToLatest && <button type="button" className="jump-to-latest" onClick={jumpToLatest}>↓ Jump to latest</button>}
        {gmailLeadReplyNotifications.length > 0 && <section className="gmail-lead-reply-cards" aria-label="New Lead Hunter email replies">
          {gmailLeadReplyNotifications.map(item => <article key={item.approvalId} className="ai-message assistant">
            <div className="ai-avatar">J</div>
            <div className="ai-bubble">
              <span>J.A.R.V.I.S · LEAD REPLY</span>
              <strong>{item.sender} — {item.subject}</strong>
              <p className="whitespace-pre-wrap">{item.draft}</p>
              <div className="flex flex-wrap gap-2 pt-2">
                <button type="button" className="primary-action" onClick={() => gmailLeadReplyDecision.mutate({ id: item.approvalId, status: "approved" })} disabled={gmailLeadReplyDecision.isPending}>Approve &amp; send</button>
                <button type="button" className="secondary-action" onClick={() => gmailLeadReplyDecision.mutate({ id: item.approvalId, status: "rejected" })} disabled={gmailLeadReplyDecision.isPending}>Reject</button>
              </div>
            </div>
          </article>)}
        </section>}
        <div className="ai-composer jarvis-full-chat-composer">
          <div className="ai-attachments">{attachments.map(item => <div className="attachment-chip" key={item.id}>{item.type.startsWith("image/") && item.previewUrl ? <img src={item.previewUrl} alt="" /> : item.type.startsWith("video/") ? <Video size={16} /> : item.type.startsWith("audio/") ? <Headphones size={16} /> : <Upload size={13} />}<span className="attachment-chip-main"><b>{item.name}</b><small>{item.uploadStatus === "uploading" ? "Uploading " + (item.uploadProgress ?? 0) + "%" : item.uploadStatus === "failed" ? item.uploadError : item.textContent !== undefined || item.type.startsWith("image/") ? "Ready for J.A.R.V.I.S" : "Saved · preview only"}</small>{item.uploadStatus === "uploading" && <i className="attachment-progress"><i style={{ width: (item.uploadProgress ?? 0) + "%" }} /></i>}</span>{item.uploadStatus === "failed" && <button type="button" onClick={() => retryAttachment(item.id)}>Retry</button>}<button type="button" onClick={() => removeAttachment(item.id)} aria-label={"Remove " + item.name}><X size={12} /></button></div>)}</div>
          <div className="ai-input-row">
            <button className="secondary-action" onClick={() => attachmentInputRef.current?.click()} aria-label="Attach file"><Paperclip size={16} /></button>
            <input ref={chatInputRef} value={command} onChange={event => setCommand(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); submitCommand(); } }} placeholder="Message J.A.R.V.I.S..." aria-label="Message J.A.R.V.I.S" />
            <input ref={attachmentInputRef} className="hidden-file-input" type="file" multiple accept="image/*,audio/*,video/*,.pdf,.txt,.md,.markdown,.csv,.tsv,.json,.xml,.yaml,.yml,.html,.htm,.log,.docx,.xlsx,.pptx" onChange={handleAttachmentSelection} />
            <button className={`secondary-action ${listening ? "selected" : ""}`} onClick={toggleListening} aria-label={listening ? "Stop voice input" : "Start voice input"}><Mic size={16} /></button>
            <button className="primary-action" onClick={submitCommand} disabled={processing || (!command.trim() && !attachments.length)} aria-label="Send message"><Send size={15} /></button>
          </div>
          {chatError && <div className="chat-error" role="alert"><span>{chatError}</span><button type="button" onClick={retryFailedMessage} disabled={processing || (!failedRequestRef.current && !chatHistoryRef.current.some(message => message.role === "user" && message.delivery === "failed") && !command.trim())}>Retry message</button></div>}
        </div>
      </div>
    

</section>
  );

  const renderOverviewChat = () => (
    <aside className="overview-chat-panel">
      <div className="overview-chat-heading">
        <div><span className="section-eyebrow">J.A.R.V.I.S ASSISTANT</span><h2>Command channel</h2></div>
        <StatusPill>Ready</StatusPill>
      </div>
      <div className="ai-messages overview-chat-messages" aria-live="polite">
        {chatHistory.map((message, index) => (
          <div className={"ai-message " + message.role} key={"overview-" + message.role + "-" + index}>
            <div className="ai-avatar">{message.role === "assistant" ? "J" : "YOU"}</div>
            <div className="ai-bubble"><span>{message.role === "assistant" ? "J.A.R.V.I.S" : "YOU"}</span><div className="ai-message-markdown"><Streamdown>{chatMessageText(message.content)}</Streamdown></div></div>
          </div>
        ))}
        {processing && <div className="ai-message assistant"><div className="ai-avatar">J</div><div className="ai-bubble thinking-bubble"><span>J.A.R.V.I.S · THINKING</span><p><i /><i /><i /></p></div></div>}
      </div>
      <div className="ai-composer overview-chat-composer">
        <div className="ai-input-row">
          <input ref={chatInputRef} value={command} onChange={event => setCommand(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); submitCommand(); } }} placeholder="Message J.A.R.V.I.S..." aria-label="Message J.A.R.V.I.S" />
          <button className="primary-action" onClick={submitCommand} disabled={processing || !command.trim()} aria-label="Send message"><Send size={15} /><span>Send</span></button>
        </div>
        {chatError && <div className="chat-error" role="alert"><span>{chatError}</span><button type="button" onClick={retryFailedMessage} disabled={processing || (!failedRequestRef.current && !chatHistoryRef.current.some(message => message.role === "user" && message.delivery === "failed"))}>Retry message</button></div>}
        <p className="overview-chat-hint">Enter to send · External actions remain approval-gated</p>
      </div>
    </aside>
  );
  const renderOverview = () => (
    <section className="workspace-page overview-split jarvis-monochrome">
      <div className="page-intro overview-intro"><div><span className="page-kicker">OVERVIEW / COMMAND CENTER</span><h1>Hello, <em>{operator.name || "there"}.</em></h1><p>How can I help you today?</p></div><div className="intro-actions"><span className="keyboard-hint"><kbd>/</kbd> Focus assistant</span><button className="secondary-action" onClick={() => { void connectorCatalog.refetch(); void connectorList.refetch(); flash("Status refreshed", "Only verified connector configuration is shown."); }}><RefreshCw size={14} /> Refresh status</button></div></div>

      <div className="overview-main-column">
      
      <div className="metric-grid overview-key-metrics">{renderMetric("Pending approvals", String(approvals.length), approvals.length ? "Operator review needed" : "Nothing waiting", approvals.length ? "warning" : "positive", ShieldCheck)}{renderMetric("Open tasks", String(tasks.filter(task => !["Complete", "Cancelled", "Failed"].includes(task.stage)).length), "Persisted workspace tasks", "neutral", ListTodo)}{renderMetric("Connected integrations", String(connectedCount), `Of ${connections.length} available providers`, connectedCount ? "positive" : "warning", Network)}{renderMetric("Activity records", String(logs.length), "Persisted system events", "neutral", Activity)}</div>
      <div className="overview-grid"><div className="surface-panel workflow-panel"><div className="panel-heading"><div><span className="section-eyebrow">ACTIVE WORKFLOWS</span><h2>What J.A.R.V.I.S is doing</h2></div><button className="text-action" onClick={() => navigateTo("Tasks & Workflows")}>View all <ChevronRight size={14} /></button></div><div className="workflow-list"><div className="workflow-row"><span className="workflow-icon cyan"><Radio size={15} /></span><div><strong>{processing ? "Analyzing your latest command" : "Ready for your next instruction"}</strong><span>{processing ? "Reasoning core active · response in progress" : "No background workflow is running"}</span></div><b>{processing ? "ACTIVE" : "IDLE"}</b></div><div className="workflow-row"><span className="workflow-icon green"><RefreshCw size={15} /></span><div><strong>Background worker</strong><span>Worker health is not verified in this deployment.</span></div><b className="green">UNVERIFIED</b></div></div></div><div className="surface-panel approval-preview"><div className="panel-heading"><div><span className="section-eyebrow">APPROVAL CENTER</span><h2>Needs your review</h2></div><span className="count-badge">{approvals.length}</span></div>{approvals.slice(0, 3).map(item => <button className="approval-preview-row" key={item.id} onClick={() => navigateTo("Approval Center")}><span className="approval-preview-icon"><item.icon size={14} /></span><span><strong>{item.action}</strong><small>{item.detail}</small></span><ChevronRight size={14} /></button>)}{approvals.length === 0 && <div className="empty-state compact"><CheckCircle2 size={20} /><span>No pending approvals</span></div>}</div></div>
      <div className="section-block overview-primary-links"><div className="section-heading-v2"><div><span className="page-kicker">WORKSPACE</span><h2>Manage operations</h2></div><span className="section-muted">All work happens in one Command Center</span></div><div className="overview-link-row"><button className="secondary-action" onClick={() => navigateTo("AI Assistant")}><Bot size={14} /> Open Command Center</button><button className="secondary-action" onClick={() => navigateTo("Tasks & Workflows")}><ListTodo size={14} /> View tasks</button><button className="secondary-action" onClick={() => navigateTo("Integrations")}><Network size={14} /> Manage integrations</button></div></div>
      <div className="overview-bottom-grid"><div className="surface-panel activity-preview"><div className="panel-heading"><div><span className="section-eyebrow">RECENT ACTIVITY</span><h2>Latest signals</h2></div><button className="text-action" onClick={() => navigateTo("Analytics")}>Open analytics <ChevronRight size={14} /></button></div><div className="activity-feed">{logs.length ? logs.slice(-4).reverse().map(log => <div className="activity-feed-row" key={log.id}><span className={`activity-marker ${log.kind}`}><span /></span><div><strong>{log.message}</strong><small>{log.kind.toUpperCase()} · {log.time}</small></div></div>) : <div className="empty-state compact"><Activity size={20} /><span>No persisted activity events</span></div>}</div></div></div>

      </div>
    </section>
  );

  const renderBilling = () => (
    <section className="workspace-page">
      <div className="page-intro">
        <div><span className="page-kicker">BILLING & CREDITS</span><h1>Manage your <em>workspace.</em></h1><p>Secure NGN and USD checkout. Credits are added only after server-side payment verification.</p></div>
        <span className="mode-badge"><ShieldCheck size={14} /> Paystack-secured</span>
      </div>
      {creditSummary.data?.unlimited ? (
        <div className="surface-panel settings-card"><div className="panel-heading"><div><span className="section-eyebrow">OWNER ACCOUNT</span><h2>Unlimited platform access</h2></div><CheckCircle2 size={18} /></div><p>Your configured owner account is exempt from customer credit deductions. Customer subscription checkout is not needed for this account.</p></div>
      ) : (
        <>
          <div className="task-summary-grid">
            <div className="summary-card"><span>Current wallet</span><strong>{creditSummary.data?.balance?.toLocaleString("en-NG") ?? "—"}</strong><small>Available credits</small></div>
            <div className="summary-card"><span>Active plan</span><strong>{billingHistory.data?.subscription?.plan_key ? String(billingHistory.data.subscription.plan_key).toUpperCase() : "Free"}</strong><small>{billingHistory.data?.subscription?.status ? String(billingHistory.data.subscription.status) : "No active subscription"}</small></div>
            <div className="summary-card"><span>Payment provider</span><strong>Paystack</strong><small>NGN and USD checkout</small></div>
          </div>
          {Boolean(billingHistory.data?.subscription?.subscription_code) && <div className="surface-panel settings-card"><div className="panel-heading"><div><span className="section-eyebrow">SUBSCRIPTION SETTINGS</span><h2>Manage or cancel your plan</h2></div><CreditCard size={18} /></div><p>Open Paystack's secure subscription portal to update your payment method or stop renewal.</p><button className="secondary-action" disabled={billingManage.isPending} onClick={() => billingManage.mutate(undefined, { onSuccess: result => window.location.assign(result.url), onError: error => flash("Subscription portal unavailable", error.message) })}>{billingManage.isPending ? "Opening portal…" : "Manage subscription"} <ArrowUpRight size={13} /></button></div>}
          <div className="integration-grid">
            <div className="integration-card"><div className="integration-icon cyan"><Zap size={20} /></div><div className="integration-card-main"><div className="integration-card-title"><div><strong>Basic</strong><span>₦10,000 / month</span></div><span className="connection-state ready">1,300 daily credits</span></div><p>Daily workspace allowance for regular use.</p><div className="integration-card-footer"><span>Recurring monthly subscription</span><button className="primary-action" disabled={billingCheckout.isPending} onClick={() => billingCheckout.mutate({ product: "basic_monthly" }, { onSuccess: result => window.location.assign(result.authorizationUrl), onError: error => flash("Checkout unavailable", error.message) })}>Choose Basic <ArrowUpRight size={13} /></button></div></div></div>
            <div className="integration-card"><div className="integration-icon green"><Sparkles size={20} /></div><div className="integration-card-main"><div className="integration-card-title"><div><strong>Pro</strong><span>₦20,000 / month</span></div><span className="connection-state connected">2,600 daily credits</span></div><p>Higher daily allowance for heavier workspace use.</p><div className="integration-card-footer"><span>Recurring monthly subscription</span><button className="primary-action" disabled={billingCheckout.isPending} onClick={() => billingCheckout.mutate({ product: "pro_monthly" }, { onSuccess: result => window.location.assign(result.authorizationUrl), onError: error => flash("Checkout unavailable", error.message) })}>Choose Pro <ArrowUpRight size={13} /></button></div></div></div>
            <div className="integration-card"><div className="integration-icon violet"><Sparkles size={20} /></div><div className="integration-card-main"><div className="integration-card-title"><div><strong>USD</strong><span>$29 / month</span></div><span className="connection-state connected">3,900 daily credits</span></div><p>International monthly subscription billed in US dollars.</p><div className="integration-card-footer"><span>Recurring monthly subscription</span><button className="primary-action" disabled={billingCheckout.isPending} onClick={() => billingCheckout.mutate({ product: "usd_monthly" }, { onSuccess: result => window.location.assign(result.authorizationUrl), onError: error => flash("Checkout unavailable", error.message) })}>Choose USD plan <ArrowUpRight size={13} /></button></div></div></div>
            <div className="integration-card"><div className="integration-icon violet"><CreditCard size={20} /></div><div className="integration-card-main"><div className="integration-card-title"><div><strong>Credit top-up</strong><span>₦3,000</span></div><span className="connection-state ready">10,000 credits</span></div><p>One-time purchase. Purchased credits are not part of the daily allowance.</p><div className="integration-card-footer"><span>One-time payment</span><button className="secondary-action" disabled={billingCheckout.isPending} onClick={() => billingCheckout.mutate({ product: "credit_topup" }, { onSuccess: result => window.location.assign(result.authorizationUrl), onError: error => flash("Checkout unavailable", error.message) })}>Top up credits <ArrowUpRight size={13} /></button></div></div></div>
          </div>
        </>
      )}
      <div className="surface-panel table-panel">
        <div className="panel-heading"><div><span className="section-eyebrow">PAYMENT HISTORY</span><h2>Recent transactions</h2></div><button className="secondary-action" onClick={() => void billingHistory.refetch()}><RefreshCw size={14} /> Refresh</button></div>
        {billingHistory.isLoading ? <p className="section-muted">Loading billing history…</p> : billingHistory.error ? <div className="empty-state compact"><AlertTriangle size={20} /><strong>Billing records are not available yet</strong><span>{billingHistory.error.message}</span></div> : billingHistory.data?.payments.length ? <div className="knowledge-source-list">{billingHistory.data.payments.map(payment => <div className="knowledge-source-row" key={String(payment.reference)}><div className="knowledge-source-icon"><CreditCard size={17} /></div><div className="knowledge-source-copy"><strong>{String(payment.product_key).replaceAll("_", " ")}</strong><span>{String(payment.reference)} · {new Date(String(payment.created_at)).toLocaleString()}</span></div><strong>{String(payment.currency) === "USD" ? "$" : "₦"}{(Number(payment.amount_kobo) / 100).toLocaleString(String(payment.currency) === "USD" ? "en-US" : "en-NG")}</strong><span className="connection-state">{String(payment.status)}</span></div>)}</div> : <div className="empty-state compact"><CreditCard size={20} /><strong>No payments yet</strong><span>Your completed checkouts will appear here after Paystack confirms them.</span></div>}
      </div>
      <div className="info-callout"><ShieldCheck size={17} /><div><strong>Payment protection</strong><span>J.A.R.V.I.S never trusts the browser redirect to grant credits. Paystack webhooks and server-side transaction verification must confirm each payment first.</span></div></div>
    </section>
  );
  
  const renderTasks = () => (
    <section className="workspace-page"><div className="page-intro"><div><span className="page-kicker">TASKS & WORKFLOWS</span><h1>Everything <em>in motion.</em></h1><p>Track persisted work, approval boundaries, and verified worker state.</p></div><span className="mode-badge"><ShieldCheck size={14} /> Approval-gated autonomy</span></div><div className="task-summary-grid"><div className="summary-card"><span>Active tasks</span><strong>{tasks.length}</strong><small>Persisted tasks only</small></div><div className="summary-card"><span>Awaiting approval</span><strong>{tasks.filter(task => task.approvalRequired).length}</strong><small>Operator review required</small></div><div className="summary-card"><span>Worker status</span><strong>Unverified</strong><small>No live worker monitor connected</small></div></div><div className="surface-panel table-panel"><div className="panel-heading"><div><span className="section-eyebrow">WORK QUEUE</span><h2>Active tasks</h2></div><span className="section-muted">{tasks.length} persisted items</span></div><div className="task-create-row"><input value={newTaskTitle} onChange={event => setNewTaskTitle(event.target.value)} placeholder="Task title" maxLength={191} aria-label="Task title" /><input value={newTaskDetail} onChange={event => setNewTaskDetail(event.target.value)} placeholder="What needs to be done?" maxLength={12000} aria-label="Task description" /><button className="primary-action" onClick={createTask} disabled={workflowTaskCreate.isPending}><ListTodo size={14} /> {workflowTaskCreate.isPending ? "Saving..." : "Add task"}</button></div><div className="task-table">{tasks.length ? tasks.map(task => <div className="task-table-row" key={task.id}><span className={`task-state-dot ${task.stage.toLowerCase().replaceAll(" ", "-")}`} /><div className="task-table-main"><strong>{task.title}</strong><span>{task.detail}</span><div className="progress-line"><i><b style={{ width: `${task.progress}%` }} /></i><em>{task.progress}%</em></div></div><span className="task-stage">{task.stage}</span><div className="task-row-actions"><button className="secondary-action compact-action" onClick={() => editTask(task)}>Edit</button>{task.approvalRequired ? <button className="secondary-action compact-action" onClick={() => approveTask(task)}><Check size={13} /> Approve prep</button> : <span className="cleared-label"><CheckCircle2 size={14} /> Prep cleared</span>}{!["Complete", "Cancelled", "Failed"].includes(task.stage) && <button className="secondary-action compact-action" onClick={() => updateTaskStatus(task, "completed")}>Complete</button>}<button className="secondary-action compact-action" onClick={() => updateTaskStatus(task, "cancelled")}>Cancel</button><button className="danger-action compact-action" onClick={() => { if (window.confirm(`Delete "${task.title}"?`)) workflowTaskDelete.mutate({ id: Number(task.id) }); }}><Trash2 size={13} /> Delete</button></div></div>) : <div className="empty-state"><ListTodo size={30} /><strong>No persisted tasks</strong><span>Create a task above to store it in the database. Status changes are persisted.</span></div>}</div></div><div className="surface-panel worker-panel"><div><span className="section-eyebrow">BACKGROUND WORKER</span><h2>Worker status is not verified</h2><p>The queue code exists, but this workspace does not claim a heartbeat or job result until a persisted worker event is available.</p></div><div className="worker-stats"><span><b>—</b> heartbeat</span><span><b>—</b> failed jobs</span><span><b>—</b> workload</span></div></div></section>
  );

  const renderLeads = () => (
    <section className="workspace-page"><div className="page-intro"><div><span className="page-kicker">LEADS & OUTREACH</span><h1>Build the next <em>relationship.</em></h1><p>Lead discovery and outreach are unavailable until a verified provider and persisted lead store are connected.</p></div><button className="primary-action" onClick={() => runAction("outreach", "Start Outreach")} disabled={processing}><Inbox size={15} /> Start outreach</button></div><div className="pipeline-strip"><div><span>DISCOVERED</span><strong>—</strong><small>No lead store</small></div><div><span>QUALIFIED</span><strong>—</strong><small>No lead store</small></div><div><span>STAGED</span><strong>—</strong><small>No lead store</small></div><div><span>SENT</span><strong>—</strong><small>No send adapter</small></div></div><div className="leads-grid"><div className="surface-panel table-panel"><div className="panel-heading"><div><span className="section-eyebrow">PROSPECT PIPELINE</span><h2>Today's lead queue</h2></div><button className="secondary-action" disabled><Search size={14} /> Search</button></div><div className="empty-state"><Users size={30} /><strong>No persisted leads</strong><span>No prospects are being claimed as real until a lead source and database records are connected.</span></div></div><div className="surface-panel outreach-panel"><div className="panel-heading"><div><span className="section-eyebrow">OUTREACH GUARDRAILS</span><h2>Safe by default</h2></div><ShieldCheck size={18} /></div><div className="guardrail-list"><div><CheckCircle2 size={15} /><span>External sending is disabled</span></div><div><CheckCircle2 size={15} /><span>Approval is required before any send</span></div><div><CheckCircle2 size={15} /><span>Provider consent must be verified</span></div><div><AlertTriangle size={15} /><span>Approval and decision history are stored; external execution is not configured</span></div></div><button className="secondary-action full-width" onClick={() => navigateTo("Approval Center")}>Review approval queue <ArrowUpRight size={14} /></button></div></div></section>
  );

  const renderIntegrations = () => (
    <section className="workspace-page"><div className="page-intro"><div><span className="page-kicker">INTEGRATIONS</span><h1>Your connected <em>stack.</em></h1><p>Only verified provider configuration and persisted connection records are shown as connected.</p></div><span className="connection-summary"><span className="status-dot" /> {connectedCount} of {connections.length} connected</span></div><div className="integration-grid">{connections.map(connection => { const Icon = connection.icon; const connected = connection.status === "Connected"; const canConnect = ["github", "vercel", "instagram", "tiktok", "linkedin", "gmail"].includes(connection.id); return <div className="integration-card" key={connection.id}><div className={`integration-icon ${connection.tone}`}><Icon size={20} /></div><div className="integration-card-main"><div className="integration-card-title"><div><strong>{connection.label}</strong><span>{connection.description}</span></div><span className={`connection-state ${connected ? "connected" : "ready"}`}><span />{connection.status}</span></div><p>{connection.meta}</p><div className="integration-card-footer"><span><LockKeyhole size={13} /> {connected ? "Connection verified server-side" : "No active connection"}</span>{canConnect ? <button className={`secondary-action ${connected ? "selected" : ""}`} onClick={() => handleConnection(connection.id)}>{connected ? <><Check size={13} /> Disconnect</> : <>Connect <ArrowUpRight size={13} /></>}</button> : <button className="secondary-action" onClick={() => handleConnection(connection.id)}>{connection.id === "apify" || connection.id === "n8n" ? "Open API Vault" : "Details"}</button>}</div></div></div>; })}</div><div className="info-callout"><ShieldCheck size={17} /><div><strong>Approval boundaries stay intact</strong><span>Connection access does not grant permission to send, publish, deploy, or change external data.</span></div></div></section>
  );

  const renderKnowledge = () => (
    <section className="workspace-page">
      <div className="page-intro"><div><span className="page-kicker">PRIVATE KNOWLEDGE</span><h1>Give J.A.R.V.I.S <em>context.</em></h1><p>Save trusted notes, policies, project details and reference material. Relevant excerpts are retrieved privately when you chat.</p></div><span className="mode-badge"><Database size={14} /> Private to your account</span></div>
      <div className="surface-panel knowledge-editor">
        <div className="panel-heading"><div><span className="section-eyebrow">ADD A SOURCE</span><h2>Save knowledge</h2></div><span className="section-muted">Text sources · up to 100,000 characters</span></div>
        <input className="knowledge-title-input" value={knowledgeTitle} onChange={event => setKnowledgeTitle(event.target.value)} placeholder="Source title — e.g. Rankborn game design brief" maxLength={191} aria-label="Knowledge source title" />
        <textarea className="knowledge-content-input" value={knowledgeContent} onChange={event => setKnowledgeContent(event.target.value)} placeholder="Paste your notes, project documentation, business policies or other reference material here..." maxLength={100000} aria-label="Knowledge source content" rows={8} />
        <div className="knowledge-editor-footer"><span className="section-muted">{knowledgeContent.length.toLocaleString()} / 100,000 characters</span><button className="primary-action" onClick={() => knowledgeAdd.mutate({ title: knowledgeTitle.trim(), content: knowledgeContent.trim() })} disabled={knowledgeAdd.isPending || knowledgeTitle.trim().length < 1 || knowledgeContent.trim().length < 40}><Database size={14} /> {knowledgeAdd.isPending ? "Indexing..." : "Add to Knowledge Base"}</button></div>
      </div>
      <div className="surface-panel knowledge-sources"><div className="panel-heading"><div><span className="section-eyebrow">YOUR SOURCES</span><h2>Knowledge library</h2></div><span className="section-muted">{knowledgeDocumentsQuery.data?.length ?? 0} saved</span></div>
        {knowledgeDocumentsQuery.isLoading ? <p className="section-muted">Loading your private sources...</p> : knowledgeDocumentsQuery.data?.length ? <div className="knowledge-source-list">{knowledgeDocumentsQuery.data.map(source => <div className="knowledge-source-row" key={source.id}><div className="knowledge-source-icon"><Database size={17} /></div><div className="knowledge-source-copy"><strong>{source.title}</strong><span>Text source · Added {new Date(source.createdAt).toLocaleDateString()}</span></div><button className="secondary-action compact-action" onClick={() => knowledgeDelete.mutate({ id: source.id })} disabled={knowledgeDelete.isPending}>Remove</button></div>)}</div> : <div className="empty-state"><Database size={28} /><strong>Your knowledge library is empty</strong><span>Add a source above. J.A.R.V.I.S will retrieve relevant passages in future conversations.</span></div>}
      </div>
    </section>
  );
  const renderVideoStudio = () => (
    <section className="workspace-page">
      <div className="page-intro"><div><span className="page-kicker">VIDEO STUDIO</span><h1>Shape the next <em>signal.</em></h1><p>Create a storyboard locally or generate real AI footage with shared-budget protection.</p></div><span className="mode-badge"><Video size={14} /> AI + local renderer</span></div>
      <VideoStudioPanel onNotice={flash} />
      <PaidVideoGenerationPanel onNotice={flash} isOwner={auth.user?.role === "admin"} referenceImage={(() => {
        const latestUserMessage = [...chatHistory].reverse().find(message => message.role === "user");
        if (!latestUserMessage || typeof latestUserMessage.content === "string") return null;
        const imagePart = latestUserMessage.content.find(part => part.type === "image_url" && Boolean(part.image_url.storageKey));
        return imagePart?.type === "image_url"
          ? { storageKey: imagePart.image_url.storageKey!, url: imagePart.image_url.url, fileName: imagePart.image_url.fileName ?? "Attached photo" }
          : null;
      })()} />
      <div className="surface-panel table-panel">
        <div className="panel-heading"><div><span className="section-eyebrow">PERSISTED VIDEO JOBS</span><h2>Recent generations</h2></div><button className="secondary-action" onClick={() => void videoJobs.refetch()}><RefreshCw size={14} /> Refresh</button></div>
        {videoJobs.isLoading ? <p className="section-muted">Loading saved video jobs…</p> : videoJobs.data?.length ? <div className="knowledge-source-list">{videoJobs.data.map(job => <div className="knowledge-source-row" key={job.jobId}><div className="knowledge-source-icon"><Video size={17} /></div><div className="knowledge-source-copy"><strong>{auth.user?.role === "admin" ? (job.model ?? "Video model") : "J.A.R.V.I.S video"}</strong><span>{auth.user?.role === "admin" && job.estimatedUsd != null ? "Estimated provider cost $" + job.estimatedUsd.toFixed(4) : "Saved generation"}</span></div><button className="secondary-action compact-action" onClick={() => { const messages: ChatMessage[] = [...chatHistory, { role: "assistant" as const, content: "J.A.R.V.I.S is tracking this saved video. Its progress will appear here until it is ready.", videoJobId: job.jobId, videoStartedAt: Date.now() }].slice(-24); chatHistoryRef.current = messages; setChatHistory(messages); navigateTo("AI Assistant"); }}>Track in chat</button></div>)}</div> : <div className="empty-state compact"><Video size={20} /><strong>No saved video jobs</strong><span>Submitted generations will remain available here so tracking can resume after reopening J.A.R.V.I.S.</span></div>}
      </div>
    </section>
  );
  const renderOwnerBudget = () => (
    <section className="workspace-page"><div className="page-intro"><div><span className="page-kicker">OWNER CONTROL CENTRE</span><h1>Control the <em>spend.</em></h1><p>Manage one shared limit for AI chat and video generation, and inspect every recorded provider charge.</p></div><span className="mode-badge"><ShieldCheck size={14} /> Owner only</span></div><OwnerBudgetPanel onNotice={flash} /></section>
  );

  const renderAnalytics = () => (
    <section className="workspace-page"><div className="page-intro"><div><span className="page-kicker">ANALYTICS</span><h1>See the <em>trajectory.</em></h1><p>Only persisted events and verified provider responses belong in this view.</p></div><button className="secondary-action" disabled><Clock3 size={14} /> Last 30 days</button></div><div className="metric-grid analytics-metrics">{renderMetric("Leads discovered", "—", "No event data", "warning", Inbox)}{renderMetric("Messages sent", "—", "No event data", "warning", Send)}{renderMetric("Videos generated", "—", "No event data", "warning", Video)}{renderMetric("Uptime", "—", "No monitor configured", "warning", Activity)}</div><div className="surface-panel"><div className="empty-state"><BarChart3 size={30} /><strong>No analytics events</strong><span>Charts and exports will appear after workflows, approvals, and provider results are persisted.</span></div></div></section>
  );

  const renderApprovals = () => (
    <section className="workspace-page"><div className="page-intro"><div><span className="page-kicker">APPROVAL CENTER</span><h1>Your decision, <em>always.</em></h1><p>Review the exact next step before any connected service acts on your behalf.</p></div><span className="approval-count-large"><strong>{approvals.length}</strong> pending</span></div><div className="approval-layout"><div className="surface-panel approval-queue-panel"><div className="panel-heading"><div><span className="section-eyebrow">WAITING FOR REVIEW</span><h2>Pending actions</h2></div><span className="section-muted">Agent steps resume only after approval</span></div>{approvals.length ? <div className="approval-queue-list">{approvals.map(item => { const Icon = item.icon; return <div className="approval-queue-item" key={item.id}><div className="approval-queue-icon"><Icon size={18} /></div><div className="approval-queue-copy"><div className="approval-queue-meta"><span>{item.tag}</span><span className={item.risk === "Sensitive" ? "sensitive" : "review"}>{item.risk}</span></div><h3>{item.action}</h3><p>{item.detail}</p><div className="approval-queue-actions"><button className="approve-action" onClick={() => resolveApproval(item, true)}><Check size={14} /> Approve</button><button className="reject-action" onClick={() => resolveApproval(item, false)}><X size={14} /> Reject</button><button className="text-action">Review details <ChevronRight size={13} /></button></div></div><time>Submitted today</time></div>; })}</div> : <div className="empty-state"><CheckCircle2 size={30} /><strong>No persisted approvals</strong><span>Nothing is currently waiting for your review.</span></div>}</div><aside className="approval-policy surface-panel"><div className="policy-icon"><ShieldCheck size={22} /></div><span className="section-eyebrow">OPERATOR POLICY</span><h2>Human control stays in the loop.</h2><p>Approval decisions are not claimed as complete until a durable backend state transition and execution result are available.</p><div className="policy-points"><span><CheckCircle2 size={14} /> External sends require explicit owner approval</span><span><CheckCircle2 size={14} /> Kill switch remains respected</span><span><AlertTriangle size={14} /> Lead and outreach audit records are not implemented</span></div></aside></div><div className="surface-panel approval-history-panel"><div className="panel-heading"><div><span className="section-eyebrow">DECISION HISTORY</span><h2>Past decisions</h2></div><span className="section-muted">{approvalHistory.length} recorded</span></div>{approvalHistory.length ? <div className="approval-history-list">{approvalHistory.map(item => <div className="approval-history-row" key={item.id}><div><strong>{item.action}</strong><small>{item.detail}</small></div><span className={item.status === "approved" ? "history-approved" : "history-rejected"}>{item.status.toUpperCase()}</span></div>)}</div> : <div className="empty-state compact"><Clock3 size={20} /><span>No approval decisions recorded yet</span></div>}</div></section>
  );

  const saveEnvironment = () => {
    const payload = {
      ...(environmentValues.OPENAI_API_KEY.trim() ? { OPENAI_API_KEY: environmentValues.OPENAI_API_KEY.trim() } : {}),
      ...(environmentValues.APIFY_API_TOKEN.trim() ? { APIFY_API_TOKEN: environmentValues.APIFY_API_TOKEN.trim() } : {}),
      ...(environmentValues.N8N_API_KEY.trim() ? { N8N_API_KEY: environmentValues.N8N_API_KEY.trim() } : {}),
      ...(environmentValues.N8N_WEBHOOK_URL.trim() ? { N8N_WEBHOOK_URL: environmentValues.N8N_WEBHOOK_URL.trim() } : {}),
    };
    if (!payload.OPENAI_API_KEY && !payload.APIFY_API_TOKEN && !payload.N8N_API_KEY && !payload.N8N_WEBHOOK_URL) {
      flash("Nothing to save", "Enter an OpenAI key, Apify token, or n8n webhook URL.");
      return;
    }
    environmentUpdate.mutate(payload);
  };

  const renderSettings = () => (
    <section className="workspace-page"><div className="page-intro"><div><span className="page-kicker">SETTINGS</span><h1>Keep the system <em>yours.</em></h1><p>Manage your operator profile, workspace preferences, and safety posture.</p></div><StatusPill>Protected session</StatusPill></div><div className="settings-grid"><div className="surface-panel settings-card"><div className="settings-card-head"><div className="settings-avatar">{(operator.name ?? "CEO").split(" ").map(part => part[0]).join("").slice(0, 2).toUpperCase()}</div><div><span className="section-eyebrow">OPERATOR PROFILE</span><h2>{operator.name || "CEO"}</h2><p>{auth.user?.email || "Authenticated operator"}</p></div><button className="secondary-action" onClick={() => setProfileOpen(true)}><Settings2 size={14} /> Edit profile</button></div><div className="settings-detail-grid"><div><span>Role</span><strong>{auth.user?.role === "admin" ? "Administrator" : "Operator"}</strong></div><div><span>Login method</span><strong>{auth.user?.loginMethod || "Supabase account"}</strong></div><div><span>Account ID</span><strong>{auth.user?.openId.slice(0, 12)}…</strong></div></div></div><div className="surface-panel settings-card"><div className="panel-heading"><div><span className="section-eyebrow">SAFETY POSTURE</span><h2>Guardrails</h2></div><ShieldCheck size={18} /></div><div className="settings-toggle-list"><div><span><LockKeyhole size={15} /><span><strong>Approval required</strong><small>External actions wait for your decision.</small></span></span><span className="toggle-state on">ON</span></div><div><span><Volume2 size={15} /><span><strong>Voice replies</strong><small>Text chat is the default. Enable this only when you want J.A.R.V.I.S to speak.</small></span></span><button className={`toggle-state ${voiceRepliesEnabled ? "on" : "off"}`} onClick={toggleVoiceReplies}>{voiceRepliesEnabled ? "ON" : "OFF"}</button></div><div><span><Bell size={15} /><span><strong>Live notifications</strong><small>Keep approval and system signals visible.</small></span></span><span className="toggle-state on">ON</span></div></div></div><div className="surface-panel settings-card vault-card"><div className="panel-heading"><div><span className="section-eyebrow">API VAULT / SYSTEM ENVIRONMENT</span><h2>Secure configuration</h2></div><KeyRound size={18} /></div><p>Values are encrypted on the server and never returned to the browser in plaintext. Chat inference uses the server-side OpenRouter connection. Gemini and direct-provider fallbacks are disabled; the assistant never reads provider keys from browser code.</p><label className="profile-field"><span>OPENAI_API_KEY</span><input type="password" value={environmentValues.OPENAI_API_KEY} onChange={event => setEnvironmentValues(previous => ({ ...previous, OPENAI_API_KEY: event.target.value }))} placeholder={environmentQuery.data?.find(item => item.name === "OPENAI_API_KEY")?.masked ?? "Not configured"} autoComplete="new-password" /></label><label className="profile-field"><span>APIFY_API_TOKEN</span><input type="password" value={environmentValues.APIFY_API_TOKEN} onChange={event => setEnvironmentValues(previous => ({ ...previous, APIFY_API_TOKEN: event.target.value }))} placeholder={environmentQuery.data?.find(item => item.name === "APIFY_API_TOKEN")?.masked ?? "Not configured"} autoComplete="new-password" /></label><label className="profile-field"><span>N8N_API_KEY</span><input type="password" value={environmentValues.N8N_API_KEY} onChange={event => setEnvironmentValues(previous => ({ ...previous, N8N_API_KEY: event.target.value }))} placeholder={environmentQuery.data?.find(item => item.name === "N8N_API_KEY")?.masked ?? "Not configured"} autoComplete="new-password" /></label><label className="profile-field"><span>N8N_WEBHOOK_URL</span><input type="url" value={environmentValues.N8N_WEBHOOK_URL} onChange={event => setEnvironmentValues(previous => ({ ...previous, N8N_WEBHOOK_URL: event.target.value }))} placeholder={environmentQuery.data?.find(item => item.name === "N8N_WEBHOOK_URL")?.masked ?? "Not configured"} autoComplete="url" /></label><div className="vault-actions"><button className="primary-action" onClick={saveEnvironment} disabled={environmentUpdate.isPending}><KeyRound size={14} /> {environmentUpdate.isPending ? "Encrypting..." : "Save Configuration"}</button><span>Server-side encryption required</span></div>{environmentSaveMessage && <div className="info-callout"><CheckCircle2 size={16} /><div><strong>{environmentSaveMessage}</strong><span>Credentials are saved and masked. Provider execution remains unavailable until its adapter is implemented and tested.</span></div></div>}<div className="vault-status-list">{environmentQuery.data?.map(item => <div key={item.name}><span>{item.name}</span><strong>{item.configured ? item.masked : "Not configured"}</strong>{item.configured && <button className="text-action" onClick={() => { if (window.confirm(`Remove ${item.name} from the API Vault?`)) environmentRemove.mutate({ name: item.name as "OPENAI_API_KEY" | "APIFY_API_TOKEN" | "N8N_API_KEY" | "N8N_WEBHOOK_URL" }); }} disabled={environmentRemove.isPending}>Remove</button>}</div>)}</div></div><div className="surface-panel settings-card"><div className="panel-heading"><div><span className="section-eyebrow">SHORTCUTS</span><h2>Command palette</h2></div><Command size={18} /></div><div className="shortcut-list"><span><kbd>/</kbd><small>Focus AI Assistant</small></span><span><kbd>Ctrl K</kbd><small>Focus AI Assistant</small></span><span><kbd>C</kbd><small>Open Integrations</small></span></div></div><div className="surface-panel settings-card danger-card"><div className="panel-heading"><div><span className="section-eyebrow">SESSION</span><h2>Sign out</h2></div><Unplug size={18} /></div><p>End the current authenticated operator session on this device.</p><button className="danger-action" onClick={() => auth.logout()}><Unplug size={14} /> Sign out of J.A.R.V.I.S</button></div></div></section>
  );

  const renderWorkspace = () => {
    switch (view) {
      case "Owner Budget": return operator.role === "admin" ? renderOwnerBudget() : renderOverview();
      case "AI Assistant": return renderAssistantWorkspace();
      case "Tasks & Workflows": return renderTasks();
      case "Leads & Outreach": return renderLeads();
      case "Integrations": return renderIntegrations();
      case "Video Studio": return renderVideoStudio();
      case "Analytics": return renderAnalytics();
      case "Approval Center": return renderApprovals();
      case "Settings": return renderSettings();
      case "Billing": return renderBilling();
      default: return renderOverview();
    }
  };

  if (auth.loading) return <main className="auth-screen"><section className="auth-card loading-card"><div className="auth-orb"><span>J</span></div><h1>Restoring <em>session.</em></h1><p>Verifying your secure J.A.R.V.I.S session…</p></section></main>;
  if (!auth.user) return <AuthScreen auth={auth} />;

  return (
    <div className={`jarvis-shell ${isPublicPreview ? "public-preview" : ""} ${view === "AI Assistant" ? "chat-focus-mode" : ""}`} onTouchStart={event => { drawerTouchStartX.current = event.touches[0]?.clientX ?? null; }} onTouchEnd={event => { const start = drawerTouchStartX.current; const end = event.changedTouches[0]?.clientX; drawerTouchStartX.current = null; if (start === null || end === undefined) return; const delta = end - start; if (start < 28 && delta > 65) setSidebarOpen(true); else if (delta < -65 && sidebarOpen) setSidebarOpen(false); }}>
      <div className="shell-ambient shell-ambient-one" /><div className="shell-ambient shell-ambient-two" />
      {pendingVideoConfirmation && <div className="video-confirmation" role="dialog" aria-modal="true" aria-label="Confirm video with character photo">
        <div className="video-confirmation-card">
          <h3>Confirm video with your photo</h3>
          <img src={pendingVideoConfirmation.imageUrl} alt="Photo that will be sent to the video model as a character reference" />
          <p><strong>{pendingVideoConfirmation.fileName}</strong></p>
          <p>Your photo will be sent to {pendingVideoConfirmation.modelName} as a character reference, not just as the first frame.</p>
          <p>{pendingVideoConfirmation.duration}s · {pendingVideoConfirmation.resolution} · {pendingVideoConfirmation.aspectRatio} · {pendingVideoConfirmation.generateAudio ? "Audio on" : "Audio off"}</p>
          <p>{pendingVideoConfirmation.costLine}</p>
          {pendingVideoConfirmation.ownerLine && <p>{pendingVideoConfirmation.ownerLine}</p>}
          <p className="section-description">The model's public listing supports image references, but does not explicitly guarantee every real-person photo will be accepted. If it refuses the photo, J.A.R.V.I.S will stop rather than substitute another character.</p>
          <div className="video-action-row">
            <button className="secondary-action" onClick={pendingVideoConfirmation.onCancel}>Cancel</button>
            <button className="primary-action" onClick={() => void pendingVideoConfirmation.onConfirm()}>Confirm &amp; generate</button>
          </div>
        </div>
      </div>}
      <header className="app-topbar"><div className="topbar-left"><button className="mobile-menu-button" aria-label="Open navigation" onClick={() => setSidebarOpen(true)}><Menu size={19} /></button><AppMark /><span className="topbar-rule" /><div className="topbar-breadcrumb"><span>OPERATIONS CONSOLE</span><strong>/</strong><span>{view === "AI Assistant" ? "COMMAND CENTER" : view.toUpperCase()}</span></div></div><div className="topbar-right"><div className="topbar-clock"><strong>{formatTime()}</strong><span>{formatDate()}</span></div><StatusPill tone="online">{isPublicPreview ? "Secure session" : "Session active"}</StatusPill><button className="topbar-icon-button" aria-label="Open approvals" onClick={() => navigateTo("Approval Center")}><Bell size={17} /><span>{approvals.length}</span></button><button className="topbar-avatar" aria-label="Open operator profile" onClick={() => { if (!isPublicPreview) setProfileOpen(true); }}>{(operator.name ?? "Operator").split(" ").map((part: string) => part[0]).join("").slice(0, 2).toUpperCase()}</button></div></header>
      <div className="shell-body"><aside className={`app-sidebar ${sidebarCollapsed ? "collapsed" : ""} ${sidebarOpen ? "open" : ""}`}><div className="sidebar-head"><div><span className="sidebar-label">J.A.R.V.I.S</span><span className="sidebar-caption">Command platform</span></div><button className="sidebar-collapse" aria-label="Collapse sidebar" onClick={() => setSidebarCollapsed(previous => !previous)}><ChevronRight size={16} /></button></div><nav className="app-nav" aria-label="Primary navigation">
        <div className="nav-group"><span className="nav-group-label">MENU</span>
          <button className={`app-nav-item ${view === "AI Assistant" ? "active" : ""}`} onClick={() => navigateTo("AI Assistant")}><Bot size={17} /><span>Chat</span></button>
          <button className={`app-nav-item ${view === "Tasks & Workflows" ? "active" : ""}`} onClick={() => navigateTo("Tasks & Workflows")}><Layers3 size={17} /><span>Projects</span></button>
          <button className={`app-nav-item ${view === "Agent Runs" ? "active" : ""}`} onClick={() => { setLocation("/agents"); setSidebarOpen(false); }}><Network size={17} /><span>Agents</span></button>
          <button className={`app-nav-item ${view === "Leads & Outreach" ? "active" : ""}`} onClick={() => { setLocation("/leads"); setSidebarOpen(false); }}><Search size={17} /><span>Lead Hunter</span></button>
          <button className={`app-nav-item ${view === "Inbox" ? "active" : ""}`} onClick={() => { setLocation("/inbox"); setSidebarOpen(false); }}><Mail size={17} /><span>Private Inbox</span></button>
          <button className={`app-nav-item ${view === "Integrations" ? "active" : ""}`} onClick={() => navigateTo("Integrations")}><Unplug size={17} /><span>Connections</span></button>
          <button className="app-nav-item" onClick={() => { setProfileOpen(true); setSidebarOpen(false); }}><Users size={17} /><span>Profile</span></button>
          <button className={`app-nav-item ${view === "Billing" ? "active" : ""}`} onClick={() => navigateTo("Billing")}><CreditCard size={17} /><span>Billing</span></button>
          <button className={`app-nav-item ${view === "Settings" ? "active" : ""}`} onClick={() => navigateTo("Settings")}><Settings2 size={17} /><span>Settings</span></button>
        </div>
        {auth.user?.role === "admin" && <button className="app-nav-item owner-nav-item" onClick={() => { setLocation("/admin"); setSidebarOpen(false); }}><ShieldCheck size={17} /><span>Owner Control Centre</span></button>}
      </nav><div className="drawer-chat-history"><div className="drawer-history-heading"><span>CHAT HISTORY</span><button onClick={startNewChat} aria-label="Start new chat"><Sparkles size={14} /></button></div><div className="drawer-history-list">{chatSessions.filter(session => showArchivedChats ? Boolean(session.archived) : !session.archived).slice().sort((x, y) => y.updatedAt - x.updatedAt).map(session => <div className={`drawer-history-item ${session.id === currentChatId ? "active" : ""}`} key={session.id}><button className="drawer-history-open" onClick={() => { openChat(session); setCommandTool("chat"); setLocation("/assistant"); setSidebarOpen(false); }}><strong>{session.title || "Untitled conversation"}</strong><small>{session.messages.filter(message => message.role === "user").length} messages</small></button><button className="drawer-history-delete" aria-label={`Delete ${session.title}`} onClick={() => deleteChat(session)}><Trash2 size={13} /></button></div>)}</div><button className="drawer-archive-toggle" onClick={() => setShowArchivedChats(value => !value)}>{showArchivedChats ? "Show active chats" : "Show archived chats"}</button></div><div className="sidebar-footer">{auth.user && <div className="sidebar-health"><Zap size={14} /><div><strong>{creditSummary.data?.unlimited ? "UNLIMITED CREDITS" : `${creditSummary.data?.balance ?? "—"} CREDITS`}</strong><small>{creditSummary.isLoading ? "Checking balance" : creditSummary.data?.unlimited ? "Owner account · no deductions" : "Workspace balance"}</small></div></div>}<button className="sidebar-profile" onClick={() => { if (!isPublicPreview) setProfileOpen(true); }}><span className="sidebar-profile-avatar">{(operator.name ?? "Operator").split(" ").map((part: string) => part[0]).join("").slice(0, 2).toUpperCase()}</span><span><strong>{operator.name || "Operator"}</strong><small>{operator.email || "Operator"}</small></span><ChevronRight size={14} /></button></div></aside>{sidebarOpen && <button className="sidebar-overlay" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />}
        <main className="shell-main"><div className="mobile-page-bar"><button className="mobile-menu-button" aria-label="Open navigation" onClick={() => setSidebarOpen(true)}><Menu size={18} /></button><span>{view === "AI Assistant" ? "Command Center" : view}</span><span className="mobile-page-status"><span className="status-dot" /> {isPublicPreview ? "Secure session" : "Session active"}</span></div>{renderWorkspace()}<footer className="shell-footer"><span><span className="footer-core" /> J.A.R.V.I.S · JUST A RATHER VERY INTELLIGENT SYSTEM</span><span>BUILD 2.4.8 · APPROVAL-GATED</span></footer></main></div>

      {notification && <div className="toast-notification"><div className="toast-icon"><Check size={15} /></div><div><strong>{notification.title}</strong><span>{notification.detail}</span></div><button aria-label="Dismiss notification" onClick={() => setNotification(null)}><X size={15} /></button></div>}
      {profileOpen && !isPublicPreview && <div className="profile-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setProfileOpen(false); }}><section className="profile-dialog" role="dialog" aria-modal="true" aria-labelledby="profile-title"><div className="profile-dialog-top"><div><div className="eyebrow accent-eyebrow">OPERATOR PROFILE</div><h2 id="profile-title">Your J.A.R.V.I.S identity</h2></div><button className="profile-close" aria-label="Close profile" onClick={() => setProfileOpen(false)}><X size={17} /></button></div><div className="profile-identity"><div className="profile-avatar">{(operator.name ?? "Operator").split(" ").map((part: string) => part[0]).join("").slice(0, 2).toUpperCase()}</div><div><strong>{operator.email ?? "Authenticated operator"}</strong><span>{operator.role === "admin" ? "Administrator" : "Operator"} · {operator.loginMethod ?? "Supabase account"}</span></div></div><label className="profile-field"><span>Display name</span><input value={profileName} onChange={event => setProfileName(event.target.value)} placeholder="How should J.A.R.V.I.S address you?" maxLength={80} /></label><div className="profile-readonly"><div><span>Account email</span><strong>{operator.email ?? "Not provided"}</strong></div><div><span>Access role</span><strong>{operator.role === "admin" ? "Administrator" : "Operator"}</strong></div><div><span>Account ID</span><strong>{operator.openId.slice(0, 12)}…</strong></div></div><div className="profile-dialog-footer"><button className="logout-button" onClick={() => auth.logout()}><Unplug size={14} /> Sign out</button><button className="save-profile-button" disabled={profileUpdate.isPending || !profileName.trim()} onClick={() => profileUpdate.mutate({ name: profileName.trim() })}><Save size={14} /> {profileUpdate.isPending ? "Saving..." : "Save profile"}</button></div></section></div>}
    </div>
  );
}

function Link2Icon() {
  return <ArrowUpRight size={12} />;
}