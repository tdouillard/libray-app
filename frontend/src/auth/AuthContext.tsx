import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { avatarPath } from "../services/avatar";
import {
  auth,
  consumeHashSession,
  forgetSession,
  hub,
  onSessionChange,
  reauthenticate,
  removeObject,
  resetPasswordForEmail,
  rest,
  signedUrl,
  signOutOthers,
  updateUser,
  uploadObject,
  type SupabaseUser,
} from "../services/hub";

interface AuthValue {
  user: SupabaseUser | null;
  ready: boolean;
  /* True when this build has a hub OAuth client id: the sign-in page offers "Sign in with your account". */
  ssoEnabled: boolean;
  /* The Hub's address (the profile menu links to it). */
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
  initials: string;
  /* Ends the session here, then goes to the Hub's sign-out page (see services/hub.ts). */
  signOut: () => Promise<void>;
  /* Each of these throws an Error with a readable message on failure. */
  saveProfile: (username: string) => Promise<void>;
  /* Remembers the interface language on the account (so every device uses it). */
  saveLanguage: (language: string) => Promise<void>;
  requestEmailCode: () => Promise<void>;
  changeEmail: (email: string, code: string) => Promise<void>;
  /* Emails a link (valid for the signed-in address) that leads to the "new password" screen. */
  sendResetLink: () => Promise<void>;
  /* Sets the new password after a reset link and leaves the recovery screen. */
  completeRecovery: (password: string) => Promise<void>;
  skipRecovery: () => void;
  signOutOthers: () => Promise<void>;
  uploadAvatar: (blob: Blob) => Promise<void>;
  removeAvatar: () => Promise<void>;
  /* Short-lived link to the photo, or "" when there is none. */
  avatarUrl: () => Promise<string>;
  deleteAccount: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

const appUrl = () => location.origin + import.meta.env.BASE_URL;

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

  const saveProfile = useCallback(async (username: string) => {
    setUser(await updateUser({ data: { username: username.trim() } }));
  }, []);

  const saveLanguage = useCallback(async (language: string) => {
    const username = hub.user?.user_metadata?.username ?? "";
    setUser(await updateUser({ data: { username, language } }));
  }, []);

  const requestEmailCode = useCallback(() => reauthenticate(), []);

  const changeEmail = useCallback(async (email: string, code: string) => {
    setUser(await updateUser({ email: email.trim(), nonce: code }, appUrl()));
  }, []);

  const sendResetLink = useCallback(async () => {
    await resetPasswordForEmail(hub.user!.email!, appUrl());
  }, []);

  const completeRecovery = useCallback(async (password: string) => {
    setUser(await updateUser({ password }));
    setRecovering(false);
  }, []);

  const skipRecovery = useCallback(() => setRecovering(false), []);

  const uploadAvatar = useCallback(async (blob: Blob) => {
    await uploadObject("avatars", avatarPath(hub.user!.id), blob);
  }, []);

  const removeAvatar = useCallback(async () => {
    await removeObject("avatars", avatarPath(hub.user!.id));
  }, []);

  const avatarUrl = useCallback(async () => {
    if (!hub.user) return "";
    try {
      return await signedUrl("avatars", avatarPath(hub.user.id), 3600);
    } catch {
      return "";
    }
  }, []);

  /* Removes the photo, then the account itself (server-side checks in delete_my_account). */
  const deleteAccount = useCallback(async () => {
    await removeObject("avatars", avatarPath(hub.user!.id)).catch(() => {});
    await rest("/rpc/delete_my_account", { method: "POST", body: {}, schema: "public" });
    forgetSession();
    setUser(null);
  }, []);

  const value = useMemo<AuthValue>(() => {
    const displayName = auth.displayName;
    const parts = displayName.split(/[._\-+\s]+/).filter(Boolean);
    const initials = (parts.length > 1 ? parts[0][0] + parts[1][0] : displayName.slice(0, 2) || "?").toUpperCase();
    return {
      user,
      ready,
      ssoEnabled: auth.ssoEnabled,
      hubUrl: auth.hubUrl,
      signInWithHub,
      hasAccess: Boolean(user) && auth.hasAccess,
      isAdmin: Boolean(user) && auth.role === "admin",
      recovering,
      displayName,
      initials,
      signOut,
      saveProfile,
      saveLanguage,
      requestEmailCode,
      changeEmail,
      sendResetLink,
      completeRecovery,
      skipRecovery,
      signOutOthers,
      uploadAvatar,
      removeAvatar,
      avatarUrl,
      deleteAccount,
    };
  }, [user, sessionVersion, ready, recovering, signInWithHub, signOut, saveProfile, saveLanguage, requestEmailCode, changeEmail, sendResetLink, completeRecovery, skipRecovery, uploadAvatar, removeAvatar, avatarUrl, deleteAccount]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
