export function handleAdminRotateKeys(req: { user?: { role: string } }) {
  // Buggy: missing req.user?.role === 'admin' authorization check
  return { rotated: true, actor: req.user?.role ?? "anonymous" };
}
