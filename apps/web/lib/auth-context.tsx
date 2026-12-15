"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  type ReactNode,
} from "react";
import { api } from "./api";
import { clearAllDrafts, countDrafts } from "./drafts";
import { forgetGalaxyLayouts } from "./galaxy/layout-cache";
import { forgetProjectThemes } from "./themes/runtime";

interface AuthUser {
  id: string;
  /** Null when another account proved the address this one signed up with. */
  email: string | null;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  roles: string[];
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  /**
   * Signs out and removes this browser's drafts, remembered world themes
   * (forgetProjectThemes), and cached galaxy layouts (forgetGalaxyLayouts). When drafts hold unsaved changes, it asks first
   * (SignOutDialog) and signs out only on confirm.
   */
  logout: () => Promise<void>;
  /** The open "discard drafts and sign out?" question, for SignOutDialog. */
  signOutQuestion: { draftCount: number } | null;
  /** Answers signOutQuestion: true signs out, false keeps the session. */
  answerSignOut: (confirmed: boolean) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<AuthUser>("/auth/me")
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  const [signOutQuestion, setSignOutQuestion] = useState<{
    draftCount: number;
  } | null>(null);

  const signOut = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } finally {
      clearAllDrafts();
      forgetProjectThemes();
      forgetGalaxyLayouts();
      setUser(null);
    }
  }, []);

  const logout = useCallback(async () => {
    const draftCount = countDrafts();
    if (draftCount > 0) {
      setSignOutQuestion({ draftCount });
      return;
    }
    await signOut();
  }, [signOut]);

  const answerSignOut = useCallback(
    async (confirmed: boolean) => {
      setSignOutQuestion(null);
      if (confirmed) await signOut();
    },
    [signOut],
  );

  return (
    <AuthContext.Provider
      value={{ user, loading, logout, signOutQuestion, answerSignOut }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
