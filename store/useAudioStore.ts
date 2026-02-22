import { LiveManager } from "@/services/liveManager";
import { ConnectionState, TranscriptItem } from "@/types";
import { connect } from "http2";
import { create } from "zustand";
import { devtools } from "zustand/middleware";

type audioStore = {
  connectionState: ConnectionState;
  liveManagerInstance: LiveManager | null;
  isMuted: boolean;
  error: string | null;
  transcript: TranscriptItem[];
  connect: () => Promise<void>;
  toggleMute: () => void;
};

export const useAudioStore = create<audioStore>()(
  devtools((set, get) => ({
    connectionState: ConnectionState.DISCONNECTED,
    error: null,
    isMuted: false,
    liveManagerInstance: null,
    transcript: [],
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
          onTranscript: (sender, text, isPartial) => {
            return set((state) => {
              const newTranscriptItem = [...state.transcript];

              const existingIndex = newTranscriptItem.findLastIndex(
                (item) => item.sender === sender && item.isPartial,
              );

              if (existingIndex !== -1) {
                newTranscriptItem[existingIndex] = {
                  ...newTranscriptItem[existingIndex],
                  text,
                  isPartial,
                };

                return { transcript: newTranscriptItem };
              } else {
                if (text) {
                  newTranscriptItem.push({
                    id: crypto.randomUUID(),
                    sender,
                    text,
                    isPartial,
                  });

                  return { transcript: newTranscriptItem };
                }
              }
            });
          },
        });

        set({ liveManagerInstance: manager });
      }

      manager.startSession();
    },
  })),
);
