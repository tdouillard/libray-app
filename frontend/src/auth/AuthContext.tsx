import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { auth, consumeHashSession, hub, onSessionChange, updateUser, type SupabaseUser } from "../services/hub";

interface AuthValue {
  user: SupabaseUser | null;
  ready: boolean;
  /* True when this build has a hub OAuth client id: the sign-in page offers "Sign in with your account". */
  ssoEnabled: boolean;
  /* The Hub's address. */
  hubUrl: string;
  /* Starts the sign-in through the hub; the browser comes back to the page the user is on. */
  signInWithHub: () => Promise<void>;
  /* Signed in, and the token lists the library app: otherwise the no-access page is shown. */
  hasAccess: boolean;
  /* app_access.library = "admin": unlocks the scan diagnostics. Only a convenience, the database enforces access. */
  isAdmin: boolean;
  /* True while the user arrived from a password reset email and still has to choose a new password. */
  recovering: boolean;
  displayName: string;
  /* Ends the session here, then goes to the Hub's sign-out page (see services/hub.ts). */
  signOut: () => Promise<void>;
  /* Sets the new password after a reset link and leaves the recovery screen. Throws an Error with a readable message. */
  completeRecovery: (password: string) => Promise<void>;
  skipRecovery: () => void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SupabaseUser | null>(null);
  // The kit's session changes (sign-in, token refresh, sign-out) re-render this provider, so hasAccess and the role
  // are read from the current token.
  const [sessionVersion, setSessionVersion] = useState(0);
  const [ready, setReady] = useState(false);
  const [recovering, setRecovering] = useState(false);

  useEffect(
    () =>
      onSessionChange(() => {
        setUser(hub.user);
        setSessionVersion((v) => v + 1);
      }),
    []
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Session handed over by an email link (password reset, email change).
        const kind = await consumeHashSession(location.hash);
        if (kind) {
          history.replaceState(null, "", location.pathname + location.search);
          if (kind === "recovery" && !cancelled) setRecovering(true);
        }
      } catch {
        /* an invalid link just leaves the login form */
      }
      if (hub.user) {
        try {
          await hub.accessToken(); // refreshes an expired token
        } catch {
          /* expired session: fall back to the login form */
        }
      }
      if (!cancelled) {
        setUser(hub.user);
        setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const signInWithHub = useCallback(() => auth.signIn(), []);

  const signOut = useCallback(async () => {
    await auth.signOut();
    setRecovering(false);
    setUser(null);
  }, []);

  const completeRecovery = useCallback(async (password: string) => {
    setUser(await updateUser({ password }));
    setRecovering(false);
  }, []);

  const skipRecovery = useCallback(() => setRecovering(false), []);

  const value = useMemo<AuthValue>(
    () => ({
      user,
      ready,
      ssoEnabled: auth.ssoEnabled,
      hubUrl: auth.hubUrl,
      signInWithHub,
      hasAccess: Boolean(user) && auth.hasAccess,
      isAdmin: Boolean(user) && auth.role === "admin",
      recovering,
      displayName: auth.displayName,
      signOut,
      completeRecovery,
      skipRecovery,
    }),
    // sessionVersion: the token (and so hasAccess and the role) changes without a new user object.
    [user, sessionVersion, ready, recovering, signInWithHub, signOut, completeRecovery, skipRecovery]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
