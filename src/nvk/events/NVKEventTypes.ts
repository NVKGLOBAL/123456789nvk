export type NVKEvent =
  | { type: "intent.detected"; intent: string; prompt: string }
  | { type: "plan.created"; taskId: string; steps: any[] }
  | { type: "tool.started"; tool: string }
  | { type: "tool.completed"; tool: string; result: unknown }
  | { type: "artifact.created"; artifactId: string }
  | { type: "task.completed"; taskId: string; result: unknown }
  | { type: "task.failed"; taskId: string; error: unknown }
  | { type: "risk-tier.trace"; capabilityId: string; tier: 0 | 1 | 2; intent: string; action: string; state: string; at: number }
  | { type: "risk-tier.toast"; capabilityId: string; message: string; at: number }
  | { type: "risk-tier.pending"; capabilityId: string; pendingId: string; at: number }
  | { type: "ui.state_changed"; state: "IDLE" | "THINKING" | "PLANNING" | "SEARCHING" | "RESEARCHING" | "PROCESSING" | "CREATING" | "EXECUTING" | "VERIFYING" | "COMPLETED" | "FAILED" | "WAITING" };
