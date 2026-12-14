export async function findOrderByEmail(
  db: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
  email: string,
) {
  // Buggy: direct string interpolation enables SQL injection
  const sql = `SELECT id, total FROM orders WHERE email = '${email}'`;
  return db.query(sql);
}
