import 'react-native-url-polyfill/auto';

import { createClient, processLock } from '@supabase/supabase-js';
import { CryptoDigestAlgorithm, digest, getRandomValues } from 'expo-crypto';

import { authStorage } from './auth-storage';

export const authCallbackUrl = 'personalfinance://auth-callback';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

function createMobileClient(url: string, publishableKey: string) {
  // Supabase uses Web Crypto for PKCE. Back missing native methods with Expo
  // so the verifier uses secure randomness and the challenge uses SHA-256.
  const webCrypto = globalThis.crypto;
  if (!webCrypto?.getRandomValues || !webCrypto.subtle?.digest) {
    const crypto = webCrypto ?? {};
    const subtle = webCrypto?.subtle ?? {};
    if (!webCrypto?.getRandomValues) {
      Object.defineProperty(crypto, 'getRandomValues', { value: getRandomValues });
    }
    if (!webCrypto?.subtle?.digest) {
      Object.defineProperty(subtle, 'digest', {
        value: (algorithm: string, data: BufferSource) => {
          if (algorithm !== 'SHA-256') throw new Error('Unsupported digest algorithm');
          return digest(CryptoDigestAlgorithm.SHA256, data);
        },
      });
    }
    if (!webCrypto?.subtle) {
      Object.defineProperty(crypto, 'subtle', { value: subtle });
    }
    if (!webCrypto) {
      Object.defineProperty(globalThis, 'crypto', { value: crypto, configurable: true });
    }
  }

  return createClient(url, publishableKey, {
    auth: {
      storage: authStorage,
      flowType: 'pkce',
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      lock: processLock,
    },
  });
}

export const supabase = url && publishableKey ? createMobileClient(url, publishableKey) : null;
