import { LiveManager } from "@/services/liveManager";
import { ConnectionState } from "@/types";
import { create } from "zustand";
import { devtools } from "zustand/middleware";

type audioStore = {
  connectionState: ConnectionState;
  liveManagerInstance: LiveManager | null;
  error: string | null;
  connect: () => Promise<void>;
};

export const useAudioStore = create<audioStore>()(
  devtools((set, get) => ({
    connectionState: ConnectionState.DISCONNECTED,
    error: null,
    liveManagerInstance: null,
    connect: async () => {
      const state = get();
      if (
        state.connectionState === ConnectionState.CONNECTED ||
        state.connectionState === ConnectionState.CONNECTING
      ) {
        return;
      }

      set({ error: null });

      //   check permission for microphone access
      try {
        await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (error) {
        set({
          error:
            "Microphone permission denied. Please allow permission to use the app.",
        });
      }

      let manager = state.liveManagerInstance;
      if (!manager) {
        manager = new LiveManager();
        set({ liveManagerInstance: manager });
      }

      manager.startSession();
    },
  })),
);
