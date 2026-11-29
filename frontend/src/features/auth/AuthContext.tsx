import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode
} from "react";
import { isUnauthorizedError, toErrorMessage } from "../../shared/api/apiError";
import {
  registerCsrfTokenProvider,
  subscribeToUnauthorized
} from "../../shared/api/apiClient";
import { authApi } from "./authApi";
import type { AuthenticatedUser, AuthStatus } from "./authTypes";

interface AuthState {
  status: AuthStatus;
  user: AuthenticatedUser | null;
  csrfToken: string | null;
  error: string | null;
}

type AuthAction =
  | { type: "loading" }
  | { type: "authenticated"; user: AuthenticatedUser; csrfToken: string }
  | { type: "csrfRefreshed"; csrfToken: string }
  | { type: "profileDisplayNameUpdated"; displayName: string | null }
  | { type: "anonymous" }
  | { type: "error"; message: string };

export interface AuthContextValue extends AuthState {
  refreshSession: () => Promise<void>;
  logout: () => Promise<void>;
  beginGoogleLogin: () => void;
  updateDisplayName: (displayName: string | null) => void;
}

const initialState: AuthState = {
  status: "loading",
  user: null,
  csrfToken: null,
  error: null
};

const AuthContext = createContext<AuthContextValue | null>(null);

function authReducer(state: AuthState, action: AuthAction): AuthState {
  switch (action.type) {
    case "loading":
      return {
        ...state,
        status: "loading",
        error: null
      };
    case "authenticated":
      return {
        status: "authenticated",
        user: action.user,
        csrfToken: action.csrfToken,
        error: null
      };
    case "csrfRefreshed":
      return state.status === "authenticated"
        ? { ...state, csrfToken: action.csrfToken }
        : state;
    case "profileDisplayNameUpdated":
      return state.user
        ? { ...state, user: { ...state.user, display_name: action.displayName } }
        : state;
    case "anonymous":
      return {
        status: "anonymous",
        user: null,
        csrfToken: null,
        error: null
      };
    case "error":
      return {
        status: "error",
        user: null,
        csrfToken: null,
        error: action.message
      };
    default:
      return state;
  }
}

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [state, dispatch] = useReducer(authReducer, initialState);
  const requestGeneration = useRef(0);

  const refreshSession = useCallback(async (): Promise<void> => {
    const generation = ++requestGeneration.current;
    dispatch({ type: "loading" });

    try {
      const user = await authApi.getCurrentUser();
      const csrf = await authApi.getCsrfToken();

      if (!csrf.csrf_token) {
        throw new Error("Backend did not return a CSRF token.");
      }

      if (generation === requestGeneration.current) {
        dispatch({
          type: "authenticated",
          user,
          csrfToken: csrf.csrf_token
        });
      }
    } catch (error) {
      if (generation !== requestGeneration.current) {
        return;
      }

      if (isUnauthorizedError(error)) {
        dispatch({ type: "anonymous" });
        return;
      }

      dispatch({
        type: "error",
        message: toErrorMessage(error)
      });
    }
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    const csrfToken = state.csrfToken;
    if (!csrfToken) {
      throw new Error("Không có CSRF token hợp lệ để đăng xuất.");
    }

    await authApi.logout(csrfToken);
    requestGeneration.current += 1;
    dispatch({ type: "anonymous" });
  }, [state.csrfToken]);

  const beginGoogleLogin = useCallback((): void => {
    authApi.beginGoogleLogin();
  }, []);

  const updateDisplayName = useCallback((displayName: string | null): void => {
    dispatch({ type: "profileDisplayNameUpdated", displayName });
  }, []);

  useEffect(() => {
    const unsubscribeUnauthorized = subscribeToUnauthorized(() => {
      requestGeneration.current += 1;
      dispatch({ type: "anonymous" });
    });

    const unregisterCsrfProvider = registerCsrfTokenProvider(async () => {
      const csrf = await authApi.getCsrfToken();
      if (!csrf.csrf_token) {
        throw new Error("Backend did not return a refreshed CSRF token.");
      }
      dispatch({ type: "csrfRefreshed", csrfToken: csrf.csrf_token });
      return csrf.csrf_token;
    });

    void refreshSession();

    return () => {
      unsubscribeUnauthorized();
      unregisterCsrfProvider();
      requestGeneration.current += 1;
    };
  }, [refreshSession]);

  const value = useMemo<AuthContextValue>(
    () => ({
      ...state,
      refreshSession,
      logout,
      beginGoogleLogin,
      updateDisplayName
    }),
    [state, refreshSession, logout, beginGoogleLogin, updateDisplayName]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }
  return context;
}
