export interface UserProfile {
  id: string;
  email: string;
}

export function getUserEmailDomain(user: UserProfile | null): string {
  // Buggy: missing null check before dereferencing user.email
  return user!.email.split("@")[1] ?? "";
}
