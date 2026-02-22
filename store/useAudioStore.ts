import { LiveManager } from "@/services/liveManager";
import { ConnectionState } from "@/types";
import { connect } from "http2";
import { create } from "zustand";
import { devtools } from "zustand/middleware";

type audioStore = {
  connectionState: ConnectionState;
  liveManagerInstance: LiveManager | null;
  isMuted: boolean;
  error: string | null;
  connect: () => Promise<void>;
  toggleMute: () => void;
};

export const useAudioStore = create<audioStore>()(
  devtools((set, get) => ({
    connectionState: ConnectionState.DISCONNECTED,
    error: null,
    isMuted: false,
    liveManagerInstance: null,
    toggleMute: () => {
      const state = get();
      set({ isMuted: !state.isMuted });
      state.liveManagerInstance?.setMute(!state.isMuted);
    },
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
        //@ts-ignore
        manager = new LiveManager({
          onStateChange: (state) => set({ connectionState: state }),
          onError: (error) => set({ error: error }),
        });

        set({ liveManagerInstance: manager });
      }

      manager.startSession();
    },
  })),
);
