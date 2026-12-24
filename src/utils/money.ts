/**
 * Money helpers: store integer paise in PostgreSQL; send/accept rupees in API JSON.
 */
export function rupeesToPaise(rupees: number): number {
  if (!Number.isFinite(rupees) || rupees < 0) {
    throw new Error('Amount must be a non-negative finite number');
  }
  return Math.round(rupees * 100);
}

export function paiseToRupees(paise: number): number {
  return Number((paise / 100).toFixed(2));
}
