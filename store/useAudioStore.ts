import {
  AVAILABLE_LANGUAGES,
  AVAILABLE_PROFICIENCY_LEVELS,
  AVAILABLE_TOPICS,
  AVAILABLE_VOICES,
} from "@/lib/constants";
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

  selectedLanguage: string;
  selectedProficiencyLevel: string;
  selectedTopic: string;
  selectedAssistantVoice: string;

  setSelectedLanguage: (language: string) => void;
  setSelectedProficiencyLevel: (level: string) => void;
  setSelectedTopic: (topic: string) => void;
  setSelectedAssistantVoice: (voice: string) => void;

  connect: () => Promise<void>;
  toggleMute: () => void;
  disconnect: () => Promise<void>;
};

export const useAudioStore = create<audioStore>()(
  devtools((set, get) => ({
    connectionState: ConnectionState.DISCONNECTED,
    error: null,
    isMuted: false,
    liveManagerInstance: null,
    transcript: [],

    selectedLanguage: AVAILABLE_LANGUAGES[0].code,
    selectedProficiencyLevel: AVAILABLE_PROFICIENCY_LEVELS[0].label,
    selectedTopic: AVAILABLE_TOPICS[0],
    selectedAssistantVoice: AVAILABLE_VOICES[0].name,
    setSelectedLanguage: (language: string) => {
      set({ selectedLanguage: language });
    },
    setSelectedTopic: (topic: string) => {
      set({ selectedTopic: topic });
    },
    setSelectedProficiencyLevel: (level: string) => {
      set({ selectedProficiencyLevel: level });
    },
    setSelectedAssistantVoice: (voice: string) => {
      set({ selectedAssistantVoice: voice });
    },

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
      const selectedLanguageObj = AVAILABLE_LANGUAGES.find(
        (lang) => lang.code === state.selectedLanguage,
      );

      manager.startSession({
        selected_launguage_code: state.selectedLanguage,
        selected_proefficent_level: state.selectedProficiencyLevel,
        selected_topic: state.selectedTopic,
        selected_assistant_voice: state.selectedAssistantVoice,
        selected_launguage_name: selectedLanguageObj?.name || "English",
        selected_launguage_region: selectedLanguageObj?.region || "US",
        context: `User is a ${state.selectedProficiencyLevel} level speaker looking to practice ${state.selectedTopic} in ${selectedLanguageObj?.name || "English"}. The assistant should provide feedback and corrections to help the user improve their language skills.`,
        description: `User is a ${state.selectedProficiencyLevel} level speaker looking to practice ${state.selectedTopic} in ${selectedLanguageObj?.name || "English"}. The assistant should provide feedback and corrections to help the user improve their language skills.`,
      });
    },
    disconnect: async () => {
      const state = get();
      if (state.liveManagerInstance) {
        state.liveManagerInstance.disconnect();
        set({
          liveManagerInstance: null,
          transcript: [],
          isMuted: false,
        });
      }
    },
  })),
);
