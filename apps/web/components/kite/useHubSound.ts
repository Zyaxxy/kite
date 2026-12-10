"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  HUB_SOUND_STORAGE_KEY,
  createHubSound,
  isHubSoundSupported,
  type HubSound,
} from "./hub-sound";

export type HubSoundControl = {
  enabled: boolean;
  supported: boolean;
  toggle: () => void;
  playTile: (index: number, x: number) => void;
};

function readPreference(): boolean {
  try {
    return window.localStorage.getItem(HUB_SOUND_STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

/**
 * Opt-in sound for the market hub. Silence by default: the preference is
 * remembered, and a restored preference is unlocked on the next gesture
 * because browsers will not start audio on hover.
 */
export function useHubSound(): HubSoundControl {
  const engine = useRef<HubSound | null>(null);
  const enabledRef = useRef(false);
  const [enabled, setEnabled] = useState(false);
  const [supported, setSupported] = useState(false);

  if (engine.current === null) engine.current = createHubSound();

  useEffect(() => {
    setSupported(isHubSoundSupported());
    if (readPreference()) {
      enabledRef.current = true;
      setEnabled(true);
    }
  }, []);

  useEffect(
    () => () => {
      engine.current?.close();
    },
    [],
  );

  useEffect(() => {
    if (!enabled) return;
    const unlock = () => {
      engine.current?.unlock();
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
    window.addEventListener("pointerdown", unlock, {
      capture: true,
      once: true,
    });
    window.addEventListener("keydown", unlock, { capture: true, once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
  }, [enabled]);

  const toggle = useCallback(() => {
    const next = !enabledRef.current;
    enabledRef.current = next;
    setEnabled(next);
    try {
      window.localStorage.setItem(HUB_SOUND_STORAGE_KEY, next ? "on" : "off");
    } catch {
      // Private mode: the choice still holds for this page.
    }
    const sound = engine.current;
    if (!sound) return;
    sound.unlock();
    if (next) sound.playHome();
    else sound.playOff();
  }, []);

  const playTile = useCallback((index: number, x: number) => {
    if (!enabledRef.current) return;
    engine.current?.playTile(index, x);
  }, []);

  return { enabled, supported, toggle, playTile };
}
