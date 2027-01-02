"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  type ReactNode,
} from "react";
import type { OAuthProvider, Plan } from "@loreum/types";
import { api, ApiError } from "./api";
import { countUnsavedTexts, forgetCopies } from "./co-editing/kept-copies";
import { clearAllDrafts, countDrafts } from "./drafts";
import { forgetGalaxyLayouts } from "./galaxy/layout-cache";
import { onPlanNews } from "./plan-news";
import { forgetProjectThemes } from "./themes/runtime";

interface AuthUser {
  id: string;
  email: string;
  /**
   * False until the account enters the code emailed to it. The API refuses
   * such an account everything but verifying and signing out, and
   * EmailVerificationGate keeps it on the verification page.
   */
  emailVerified: boolean;
  /** The provider the account signs in with. */
  signInProvider: OAuthProvider | null;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  roles: string[];
  /** The plan to show beside the name; FREE also while nothing is sold. */
  plan?: Plan;
}

interface AuthContextValue {
  user: AuthUser | null;
  /**
   * True until the API answers whether anyone is signed in. A null user means
   * signed out only once this is false.
   */
  loading: boolean;
  /**
   * True while the last check got no answer, such as when the API can't be
   * reached. The check repeats on its own; refresh repeats it now.
   */
  failed: boolean;
  /**
   * Reads the signed-in user again, for example after verifying. A check that
   * gets no answer keeps the user as it was, and sets failed.
   */
  refresh: () => Promise<void>;
  /**
   * Signs out and removes this browser's drafts, copies of texts written
   * together (forgetCopies), remembered world themes
   * (forgetProjectThemes), and cached galaxy layouts (forgetGalaxyLayouts). When drafts hold unsaved changes, it asks first
   * (SignOutDialog) and signs out only on confirm.
   */
  logout: () => Promise<void>;
  /** The open "discard drafts and sign out?" question, for SignOutDialog. */
  signOutQuestion: { draftCount: number } | null;
  /** Answers signOutQuestion: true signs out, false keeps the session. */
  answerSignOut: (confirmed: boolean) => Promise<void>;
}

/**
 * Waits before each repeat of a check that got no answer, in milliseconds.
 * The last one is used from then on.
 */
const RETRY_DELAYS = [1000, 2000, 4000, 8000, 16000, 60_000];

/** How long after reading the plan a tab that gets focus doesn't ask again. */
const PLAN_FRESH_MS = 10_000;

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  // Checks in a row that got no answer.
  const [failures, setFailures] = useState(0);

  const refresh = useCallback(
    () =>
      api<AuthUser>("/auth/me")
        .catch((error: unknown) => {
          // Only a 401 says that nobody is signed in. An outage or a rate
          // limit says nothing about the session.
          if (error instanceof ApiError && error.status === 401) return null;
          throw error;
        })
        .then(
          (answer) => {
            setUser(answer);
            setFailures(0);
            setLoading(false);
          },
          () => setFailures((count) => count + 1),
        ),
    [],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (failures === 0) return;
    const delay = RETRY_DELAYS[Math.min(failures, RETRY_DELAYS.length) - 1];
    const timer = setTimeout(() => void refresh(), delay);
    return () => clearTimeout(timer);
  }, [failures, refresh]);

  // The plan can change in another tab, on another device, or when Stripe says
  // so. Only the plan is taken over: an ended session is found by the next
  // request, not by coming back to a tab with unsaved work.
  const signedIn = user !== null;
  useEffect(() => {
    if (!signedIn) return;
    let readAt = Date.now();
    const readPlan = () => {
      readAt = Date.now();
      api<AuthUser>("/auth/me").then(
        ({ id, plan }) =>
          setUser((current) =>
            current?.id === id && current.plan !== plan
              ? { ...current, plan }
              : current,
          ),
        // The next focus asks again.
        () => {},
      );
    };
    const onFocus = () => {
      if (Date.now() - readAt >= PLAN_FRESH_MS) readPlan();
    };
    window.addEventListener("focus", onFocus);
    const stopListening = onPlanNews(readPlan);
    return () => {
      window.removeEventListener("focus", onFocus);
      stopListening();
    };
  }, [signedIn]);

  const [signOutQuestion, setSignOutQuestion] = useState<{
    draftCount: number;
  } | null>(null);

  const userId = user?.id;
  const signOut = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST" });
    } finally {
      try {
        if (userId) await forgetCopies(userId);
      } finally {
        clearAllDrafts();
        forgetProjectThemes();
        forgetGalaxyLayouts();
        setUser(null);
      }
    }
  }, [userId]);

  const logout = useCallback(async () => {
    const draftCount =
      countDrafts() + (userId ? await countUnsavedTexts(userId) : 0);
    if (draftCount > 0) {
      setSignOutQuestion({ draftCount });
      return;
    }
    await signOut();
  }, [signOut, userId]);

  const answerSignOut = useCallback(
    async (confirmed: boolean) => {
      setSignOutQuestion(null);
      if (confirmed) await signOut();
    },
    [signOut],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        failed: failures > 0,
        refresh,
        logout,
        signOutQuestion,
        answerSignOut,
      }}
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
