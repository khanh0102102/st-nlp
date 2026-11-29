export interface AuthenticatedUser {
  id: string;
  email: string | null;
  display_name: string | null;
  role_codes: string[];
  auth_provider?: string | null;
}

export interface CsrfTokenResponse {
  csrf_token: string;
}

export type AuthStatus =
  | "loading"
  | "authenticated"
  | "anonymous"
  | "error";
