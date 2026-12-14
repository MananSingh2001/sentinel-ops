export async function transferFunds(pool: {
  connect: () => Promise<{ query: (s: string) => Promise<void>; release: () => void }>;
}) {
  const client = await pool.connect();
  await client.query("BEGIN");
  await client.query("UPDATE accounts SET balance = balance - 10 WHERE id = 1");
  // Buggy: missing try/catch/finally ROLLBACK and client.release()
  await client.query("COMMIT");
}
