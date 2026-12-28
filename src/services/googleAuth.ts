import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const GOOGLE_SCOPES = ['https://www.googleapis.com/auth/gmail.send'] as const;

const validFirebaseConfig =
  firebaseConfig.apiKey && firebaseConfig.apiKey.trim().length > 0
    ? {
        ...firebaseConfig,
        apiKey: import.meta.env.VITE_FIREBASE_API_KEY || firebaseConfig.apiKey,
      }
    : null;

const app =
  getApps().length > 0
    ? getApp()
    : validFirebaseConfig
      ? initializeApp(validFirebaseConfig)
      : null;

const auth = app ? getAuth(app) : null;

const provider = new GoogleAuthProvider();
for (const scope of GOOGLE_SCOPES) {
  provider.addScope(scope);
}

// Strict in-memory token cache (never stored in localStorage or sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;
let cachedGoogleUser: User | null = null;

export const initGoogleAuth = (
  onAuthSuccess?: (user: User, accessToken: string) => void,
  onAuthFailure?: () => void
) => {
  if (!auth) {
    onAuthFailure?.();
    return () => {};
  }
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      cachedGoogleUser = user;
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedGoogleUser = null;
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
};

export const googleSignIn = async (): Promise<{ user: User; accessToken: string }> => {
  if (!auth) {
    throw new Error('Firebase Auth is not configured. Please provide a valid Firebase API key.');
  }
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not complete Google Gmail authorization.');
    }
    cachedAccessToken = credential.accessToken;
    cachedGoogleUser = result.user;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const youtubeGoogleSignIn = async (): Promise<{
  user: User;
  accessToken: string;
  grantedScopes: string[];
}> => {
  if (!auth) {
    throw new Error('Firebase Auth is not configured.');
  }
  const ytProvider = new GoogleAuthProvider();
  ytProvider.addScope('openid');
  ytProvider.addScope('profile');
  ytProvider.addScope('email');
  ytProvider.addScope('https://www.googleapis.com/auth/youtube');
  ytProvider.addScope('https://www.googleapis.com/auth/youtube.readonly');
  ytProvider.setCustomParameters({
    prompt: 'select_account consent',
    include_granted_scopes: 'true',
  });

  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, ytProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google sign-in did not return a YouTube authorization token.');
    }
    return {
      user: result.user,
      accessToken: credential.accessToken,
      grantedScopes: [
        'openid',
        'profile',
        'email',
        'https://www.googleapis.com/auth/youtube',
        'https://www.googleapis.com/auth/youtube.readonly',
      ],
    };
  } finally {
    isSigningIn = false;
  }
};

export const getGoogleAccessToken = (): string | null => cachedAccessToken;
export const getCurrentGoogleUser = (): User | null => cachedGoogleUser;

export const googleSignOut = async (): Promise<void> => {
  if (auth) {
    await auth.signOut();
  }
  cachedAccessToken = null;
  cachedGoogleUser = null;
};
