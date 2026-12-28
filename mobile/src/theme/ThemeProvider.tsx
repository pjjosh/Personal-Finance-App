import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { Appearance, useColorScheme } from 'react-native';

import { themes } from './styles';

type Mode = keyof typeof themes;
export type Preference = 'system' | Mode;
const storageKey = 'finly.appearance';

const Theme = createContext({
  ...themes.light,
  mode: 'light' as Mode,
  preference: 'system' as Preference,
  setPreference: (_value: Preference) => {},
  saveFailed: false,
});

export const useTheme = () => useContext(Theme);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [selection, select] = useState<Preference>();
  const [saveFailed, setSaveFailed] = useState(false);
  const lastWrite = useRef(0);
  const preference = selection ?? 'system';
  const mode = preference === 'system' ? system ?? 'light' : preference;

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(storageKey).then(value => {
      if (active && (value === 'light' || value === 'dark')) {
        // A slow startup read must never replace a more recent choice.
        select(current => current ?? value);
      }
    }).catch(() => { /* Follow the system if storage is unavailable. */ });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    Appearance.setColorScheme(preference === 'system' ? 'auto' : preference);
  }, [preference]);

  function setPreference(value: Preference) {
    select(value);
    setSaveFailed(false);
    const write = ++lastWrite.current;
    void AsyncStorage.setItem(storageKey, value).catch(() => {
      if (lastWrite.current === write) setSaveFailed(true);
    });
  }

  return <Theme.Provider value={{ ...themes[mode], mode, preference, setPreference, saveFailed }}>
    {children}
  </Theme.Provider>;
}
