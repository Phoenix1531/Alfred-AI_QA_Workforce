// The platforms Alfred works with, as small interfaces. Each tracker, code host, environment provider, quality
// gate and notifier is an adapter in src/adapters/ chosen by alfred.yaml; the workflows only see these shapes.
import type { Model } from "./report/model.js";

export type Ticket = {
  key: string;
  summary: string;
  status: string;
  description: string;
  links: string[]; // every URL on the ticket (remote links, attachments, the description): how its PR is found
  url: string;
};

/** The pull request (or merge request) behind a ticket. */
export type Change = { number: number; url: string; title: string; headRef: string; baseRef: string; headSha: string };

/** A running copy of the product: a hosted URL, or a local preview Alfred started (stop() ends it). */
export type Env = { ref: string; sha: string; url: string; repo: string; stop: () => void };

export interface Tracker {
  name: string; // "Jira", "Azure Boards"…: used in logs and the report
  readyTickets(): Promise<string[]>;
  getTicket(key: string): Promise<Ticket>;
  comment(key: string, text: string): Promise<void>;
  setState(key: string, outcome: "passed" | "failed"): Promise<void>;
  /** Files a bug once per dedupeKey (an open one is returned instead) and relates it to the ticket. */
  createBug(bug: { summary: string; description: string; relatesTo: string; dedupeKey: string; screenshot?: string }): Promise<{ key: string; url: string; created: boolean }>;
  /** The night's report as one item in the tracker (idempotent per night). */
  postReport?(m: Model, nightDir: string, reportUrl?: string): Promise<{ key: string; url: string }>;
  check(): Promise<string>;
}

export interface CodeHost {
  name: string;
  findChange(ticket: Ticket): Promise<Change | undefined>;
  openPr(pr: { branch: string; base: string; title: string; body: string }): Promise<string>;
  check(): Promise<string>;
}

export type EnvTarget = { change?: Change; ref: string; port?: number };

export interface EnvProvider {
  /** base = the product as it is; head = the product with the change under test. */
  open(side: "base" | "head", target: EnvTarget): Promise<Env>;
  /** Can the change be tested yet (deployed to QA, preview ready)? */
  deployed(change: Change): Promise<{ ok: boolean; note: string }>;
  check(): Promise<string>;
}

export type Gate = {
  status: "OK" | "ERROR" | "PENDING" | "NONE"; // PENDING: the PR's latest commit is not analysed yet
  url: string;
  analysedSha?: string;
  failedConditions: { metric: string; actual: string; threshold: string }[];
  issues: { severity: string; type: string; message: string; where: string; rule: string }[];
};

export interface QualityGate {
  name: string;
  gate(change: Change): Promise<Gate | null>;
  check(): Promise<string>;
}

export interface Notifier {
  name: string;
  nightReport(m: Model, nightDir: string, reportUrl?: string): Promise<{ key?: string; url?: string } | void>;
  check(): Promise<string>;
}

/** Fetch that throws a readable error on a non-2xx answer and parses JSON when there is a body. */
export async function http(service: string, url: string, init: RequestInit = {}): Promise<any> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${service} ${init.method ?? "GET"} ${url.replace(/\?.*/, "")} → ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : undefined;
  } catch {
    return text;
  }
}

/** An env var that must be set, with a message that says which one and why. */
export function secret(name: string, what: string) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (${what}); put it in .alfred/.env or the environment`);
  return v;
}
