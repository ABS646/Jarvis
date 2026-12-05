export const JARVIS_ACTION_KINDS = [
  "read",
  "draft",
  "local_reversible",
  "external_message",
  "publish",
  "spend",
  "delete",
  "production_change",
  "permission_change",
] as const;

export type JarvisActionKind = (typeof JARVIS_ACTION_KINDS)[number];

export type JarvisActionDecision = {
  kind: JarvisActionKind;
  mode: "autonomous" | "approval_required";
  requiresApproval: boolean;
  reason: string;
};

/**
 * Server-side default policy. This classifies intent; it does not execute actions.
 * Unknown or consequential action types must never be silently treated as safe.
 */
export function classifyJarvisAction(kind: JarvisActionKind): JarvisActionDecision {
  if (kind === "read") {
    return { kind, mode: "autonomous", requiresApproval: false, reason: "Read-only inspection does not change external state." };
  }
  if (kind === "draft") {
    return { kind, mode: "autonomous", requiresApproval: false, reason: "Drafts and plans are prepared for operator review; nothing is sent or published." };
  }
  if (kind === "local_reversible") {
    return { kind, mode: "autonomous", requiresApproval: false, reason: "A reversible, local-only operation may proceed when its scope is authorised." };
  }
  return {
    kind,
    mode: "approval_required",
    requiresApproval: true,
    reason: "This action can affect external systems, money, data, production, or access and needs explicit operator approval.",
  };
}
