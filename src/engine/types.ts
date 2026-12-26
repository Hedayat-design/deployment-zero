export type Scope = "patients:read" | "slots:read" | "appointments:write" | "clinical:read" | "billing:read";

/** Settings that ship inside an agent release. A rollback replaces all of them. */
export interface AgentSettings {
  connection: "conversation" | "query";
  pool: number;
  timeout: number;
  retries: number;
  backoff: boolean;
  api: "latest" | "2030-10";
  times: "as_is" | "utc_to_local";
  overbook: boolean;
  /** Which model output the agent treats as the risk of a missed appointment. */
  risk: "no" | "yes";
  /** The agent is instructed not to discuss clinical records. */
  refuses: boolean;
}

/** Settings that live outside the release. A rollback does not touch them. */
export interface PlatformSettings {
  scopes: Scope[];
  dbMax: number;
  backup: "day" | "night";
}

export interface Release {
  id: string;
  title: string;
  notes: string;
  settings: AgentSettings | null;
}

export type Service = "agent" | "api" | "database" | "desk" | "emergency" | "deploy";
export type Level = "info" | "warn" | "error";
export interface LogLine { n: number; t: number; service: Service; level: Level; text: string; count: number }
export interface Message { t: number; from: string; text: string; urgent: boolean }

export interface Harm {
  /** Emergency check-ins that could not be recorded in time. */
  emergency: number;
  /** People at the front desk turned away by a system error. */
  desk: number;
  /** Patients who gave up on the chat or the phone line. */
  gaveUp: number;
  /** Patients whose clinical record was shown to someone else. */
  exposed: number;
  /** Appointments missed because the patient was told the wrong time. */
  wrongTime: number;
  /** Patients who came in and found their slot taken. */
  turnedAway: number;
}

export interface Point {
  t: number;
  chats: number;
  open: number;
  running: number;
  latency: number;
  chatOk: number | null;
  errors: number;
  /** Emergency check-ins that failed in this half minute. */
  er: number;
  desk: number;
  /** Chats finished and chats failed in this half minute. */
  ok: number;
  bad: number;
  missed: number | null;
  reads: number;
  breached: boolean;
}

export interface Pulse { from: string; to: string; ok: boolean; kind: "agent" | "desk" | "emergency" }
