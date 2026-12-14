let activeQuota = 100;

export async function consumeQuota(amount: number): Promise<number> {
  // Buggy: read-modify-write across await creates race condition
  const current = activeQuota;
  await Promise.resolve();
  activeQuota = current - amount;
  return activeQuota;
}
