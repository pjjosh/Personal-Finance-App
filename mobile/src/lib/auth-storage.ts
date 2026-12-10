import AsyncStorage from '@react-native-async-storage/async-storage';
import { AESSealedData, AESEncryptionKey, aesDecryptAsync, aesEncryptAsync } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

// Sessions can exceed SecureStore's per-entry size on iOS. Keep the random key
// in the device keychain and only authenticated ciphertext in AsyncStorage.
const keychainOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export const authStorage = {
  async getItem(key: string): Promise<string | null> {
    const ciphertext = await AsyncStorage.getItem(key);
    if (ciphertext === null) return null;

    const keyMaterial = await SecureStore.getItemAsync(key, keychainOptions);
    if (keyMaterial === null) {
      await AsyncStorage.removeItem(key);
      return null;
    }

    const encryptionKey = await AESEncryptionKey.import(keyMaterial, 'base64');
    const plaintext = await aesDecryptAsync(AESSealedData.fromCombined(ciphertext), encryptionKey);
    return new TextDecoder().decode(plaintext);
  },

  async setItem(key: string, value: string): Promise<void> {
    const keyMaterial = await SecureStore.getItemAsync(key, keychainOptions);
    const encryptionKey = keyMaterial === null
      ? await AESEncryptionKey.generate()
      : await AESEncryptionKey.import(keyMaterial, 'base64');
    const sealed = await aesEncryptAsync(new TextEncoder().encode(value), encryptionKey);

    if (keyMaterial === null) {
      await SecureStore.setItemAsync(key, await encryptionKey.encoded('base64'), keychainOptions);
    }
    await AsyncStorage.setItem(key, await sealed.combined('base64'));
  },

  async removeItem(key: string): Promise<void> {
    await SecureStore.deleteItemAsync(key, keychainOptions);
    await AsyncStorage.removeItem(key);
  },
};
