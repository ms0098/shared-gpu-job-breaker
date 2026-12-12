/** The provider has no capacity right now. These come in bursts. */
export class CapacityUnavailableError extends Error {
  constructor(message = 'CapacityUnavailable') {
    super(message);
    this.name = 'CapacityUnavailableError';
  }
}

/** The account already has the maximum number of alive nodes. */
export class NodeLimitExceededError extends Error {
  constructor(limit: number) {
    super(`Node limit of ${limit} alive nodes reached`);
    this.name = 'NodeLimitExceededError';
  }
}
