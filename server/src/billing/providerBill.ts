import type { ProviderNode } from '../db/providerRepo.js';
import { PROVIDER_LIMITS } from '../provider/limits.js';

const MIN_CHARGE_MS = PROVIDER_LIMITS.minimumChargeSeconds * 1000;

/**
 * The span a node is billed for. Billing runs from launch until termination; a node
 * that ends before 10 minutes is padded to the minimum (the padding is placed right
 * after termination). An alive node has accrued cost up to `now`.
 */
export function billedSpan(node: ProviderNode, now: number): [number, number] {
  if (node.terminatedAt === null) return [node.launchedAt, Math.max(node.launchedAt, now)];
  return [node.launchedAt, Math.max(node.terminatedAt, node.launchedAt + MIN_CHARGE_MS)];
}

export function overlapSeconds(a: [number, number], start: number, end: number): number {
  const ms = Math.max(0, Math.min(a[1], end) - Math.max(a[0], start));
  return Math.round(ms / 1000);
}

/** Cost units for one node inside [start, end). */
export function nodeCostUnits(node: ProviderNode, start: number, end: number, now: number): number {
  return node.rateMicroPerHour * overlapSeconds(billedSpan(node, now), start, end);
}

export interface BillLine {
  nodeId: string;
  type: string;
  interruptible: boolean;
  billedSeconds: number;
  costUnits: number;
}

/** The provider's invoice for a window: what the company actually pays. */
export function providerBill(nodes: ProviderNode[], start: number, end: number, now: number): BillLine[] {
  return nodes
    .map((n) => ({
      nodeId: n.id,
      type: n.type,
      interruptible: n.interruptible,
      billedSeconds: overlapSeconds(billedSpan(n, now), start, end),
      costUnits: nodeCostUnits(n, start, end, now),
    }))
    .filter((l) => l.billedSeconds > 0);
}
