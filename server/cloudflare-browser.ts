export async function extractPublicPageMarkdown(_rawUrl: string): Promise<never> {
  // Cloudflare Browser Run is usage-billed. Keep this adapter fail-closed
  // until per-user wallet reservation and X-Browser-Ms-Used settlement are wired.
  throw new Error("Browser research is temporarily paused because its provider usage is not yet connected to the shared credit wallet. No browser run was submitted.");
}
