/**
 * Node catalog. Prices are stored as integer micro-dollars per hour so all billing
 * math is exact integer arithmetic (interruptible = 35% stays integral, and every
 * price divides evenly by the node's GPU count).
 */
export interface NodeType {
  name: string;
  gpus: number;
  microDollarsPerHour: number;
}

export const NODE_TYPES: readonly NodeType[] = [
  { name: 'gpu-s', gpus: 1, microDollarsPerHour: 1_000_000 },
  { name: 'gpu-m', gpus: 4, microDollarsPerHour: 4_500_000 },
  { name: 'gpu-l', gpus: 8, microDollarsPerHour: 8_500_000 },
];

export const INTERRUPTIBLE_PRICE_PERCENT = 35;

export function nodeType(name: string): NodeType {
  const t = NODE_TYPES.find((n) => n.name === name);
  if (!t) throw new Error(`Unknown node type "${name}"`);
  return t;
}

export function hourlyRate(type: NodeType, interruptible: boolean): number {
  return interruptible
    ? (type.microDollarsPerHour * INTERRUPTIBLE_PRICE_PERCENT) / 100
    : type.microDollarsPerHour;
}

/** Smallest node type with at least `gpus` GPUs. */
export function smallestTypeFor(gpus: number): NodeType {
  const t = NODE_TYPES.find((n) => n.gpus >= gpus);
  if (!t) throw new Error(`No node type has ${gpus} GPUs`);
  return t;
}
