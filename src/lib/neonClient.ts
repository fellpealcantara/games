// Server-Backed Neon PostgreSQL Client for Play Entertainment Platform
// All database operations route through /api/user (zero browser CORS errors, real cloud persistence).

import type { StreamingSettings, WatchProgress } from '../types/streaming';

export interface CloudSave {
  id?: string;
  userId: string;
  gameId: string;
  console: string;
  saveType: 'sram' | 'state';
  saveData: string;
  updatedAt: string;
}

export interface CloudUserRecord {
  id: string;
  email: string;
  username: string;
  avatarUrl?: string;
  statusText: string;
  streamingListIds: string[];
  streamingLikedIds: string[];
  watchProgress: WatchProgress[];
  remindersIds: string[];
  libraryIds: string[];
  wishlistIds: string[];
  streamingSettings: Partial<StreamingSettings>;
  updatedAt?: string;
}

const LOCAL_SAVES_KEY = 'play_games_local_saves_v1';

function getLocalSaves(): Record<string, CloudSave> {
  try {
    const raw = localStorage.getItem(LOCAL_SAVES_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function setLocalSaves(saves: Record<string, CloudSave>) {
  try {
    localStorage.setItem(LOCAL_SAVES_KEY, JSON.stringify(saves));
  } catch {}
}

export class NeonSaveManager {
  public isNeonConnected(): boolean {
    return true;
  }

  public async registerUser(payload: {
    email: string;
    password: string;
    username: string;
    watchProgress?: WatchProgress[];
    streamingListIds?: string[];
    streamingLikedIds?: string[];
    streamingSettings?: StreamingSettings;
  }): Promise<{ ok: true; user: CloudUserRecord } | { ok: false; error: string }> {
    try {
      const res = await fetch('/api/user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'register', ...payload }),
      });
      const data = await res.json();
      if (res.ok && data?.success && data?.user) {
        return { ok: true, user: data.user as CloudUserRecord };
      }
      return { ok: false, error: data?.error || 'Nao foi possivel criar sua conta.' };
    } catch {
      return { ok: false, error: 'Erro de conexao com o servidor. Tente novamente.' };
    }
  }

  public async loginUser(payload: {
    email: string;
    password: string;
  }): Promise<{ ok: true; user: CloudUserRecord } | { ok: false; error: string }> {
    try {
      const res = await fetch('/api/user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', ...payload }),
      });
      const data = await res.json();
      if (res.ok && data?.success && data?.user) {
        return { ok: true, user: data.user as CloudUserRecord };
      }
      return { ok: false, error: data?.error || 'E-mail ou senha invalidos.' };
    } catch {
      return { ok: false, error: 'Erro de conexao com o servidor. Tente novamente.' };
    }
  }

  public async fetchUserProfile(email: string): Promise<CloudUserRecord | null> {
    if (!email || !email.includes('@')) return null;
    try {
      const res = await fetch(`/api/user?email=${encodeURIComponent(email.trim().toLowerCase())}`);
      if (!res.ok) return null;
      const data = await res.json();
      return data?.success && data?.user ? (data.user as CloudUserRecord) : null;
    } catch {
      return null;
    }
  }

  public async syncFullUserProfile(payload: {
    email: string;
    username?: string;
    statusText?: string;
    watchProgress?: WatchProgress[];
    streamingListIds?: string[];
    streamingLikedIds?: string[];
    remindersIds?: string[];
    streamingSettings?: StreamingSettings;
    libraryIds?: string[];
    wishlistIds?: string[];
  }): Promise<boolean> {
    if (!payload.email || !payload.email.includes('@')) return false;
    try {
      const res = await fetch('/api/user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync', ...payload }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  public async saveGame(
    userId: string,
    gameId: string,
    consoleName: string,
    saveType: 'sram' | 'state',
    saveData: string
  ): Promise<boolean> {
    const saveKey = `${userId}_${gameId}_${saveType}`;
    const saveObj: CloudSave = {
      userId,
      gameId,
      console: consoleName,
      saveType,
      saveData,
      updatedAt: new Date().toISOString(),
    };
    const local = getLocalSaves();
    local[saveKey] = saveObj;
    setLocalSaves(local);

    try {
      const res = await fetch('/api/user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_game',
          userId,
          gameId,
          consoleName,
          saveType,
          saveData,
        }),
      });
      return res.ok;
    } catch {
      return true;
    }
  }

  public async loadGame(
    userId: string,
    gameId: string,
    saveType: 'sram' | 'state'
  ): Promise<CloudSave | null> {
    try {
      const res = await fetch('/api/user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'load_game', userId, gameId, saveType }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.save) return data.save as CloudSave;
      }
    } catch {}

    const local = getLocalSaves();
    return local[`${userId}_${gameId}_${saveType}`] ?? null;
  }
}

export const neonSaveManager = new NeonSaveManager();
