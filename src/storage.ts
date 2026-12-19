import type { Screen, SessionState } from "./types";

const STORAGE_KEY = "rider_h5_session_v1";

export interface StoredSession {
  token: string;
  sessionId: string;
  candidateId: string;
  state: SessionState;
  screen: Screen;
  channel: string;
  savedAt: number;
}

export function loadStoredSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed.token || !parsed.state?.session_id || !parsed.state?.candidate_id ||
        parsed.sessionId !== parsed.state.session_id || parsed.candidateId !== parsed.state.candidate_id ||
        !Array.isArray(parsed.state.messages) || !parsed.state.progress || !parsed.state.profile ||
        !["chat", "profile", "result", "consent"].includes(parsed.screen) ||
        (parsed.state.consent?.retention_until && Date.parse(parsed.state.consent.retention_until) <= Date.now()) ||
        !Number.isFinite(parsed.savedAt) || Date.now() - parsed.savedAt > 24 * 60 * 60 * 1000) {
      clearStoredSession();
      return null;
    }
    return parsed;
  } catch {
    clearStoredSession();
    return null;
  }
}

export function saveStoredSession(data: StoredSession): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // storage may be unavailable (private mode / quota); UI still works online.
  }
}

export function clearStoredSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}
