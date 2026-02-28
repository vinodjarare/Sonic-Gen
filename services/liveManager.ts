import {
  base64ToUint8Array,
  createPCMBlob,
  decodeAudioData,
} from "@/lib/audioUtils";
import { INPUT_SAMPLE_RATE, MODEL, OUTPUT_SAMPLE_RATE } from "@/lib/constants";
import { ConnectConfig, ConnectionState, LiveManagerCallbacks } from "@/types";
import {
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  Session,
} from "@google/genai";

export class LiveManager {
  private ai: GoogleGenAI;
  private activeSession: Session | null = null;
  private inputAudioContext: AudioContext | null = null;
  private outputAudioContext: AudioContext | null = null;
  private outputNode: GainNode | null = null;
  private mediaStream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private inputSource: MediaStreamAudioSourceNode | null = null;
  private nextStartTime = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private callbacks: LiveManagerCallbacks;
  private isMuted: boolean = false;
  private inputTranscription: string = "";
  private outputTranscription: string = "";
  private disconnecting: boolean = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private analyserNode: AnalyserNode | null = null;
  constructor(callbacks: LiveManagerCallbacks) {
    this.ai = new GoogleGenAI({
      apiKey: process.env.NEXT_PUBLIC_GOOGLE_GEMINI_API_KEY,
    });

    this.callbacks = callbacks;
  }

  async startSession(connectConfig: ConnectConfig) {
    this.disconnecting = false;
    this.inputTranscription = "";
    this.outputTranscription = "";
    try {
      console.log("Starting live session...");
      this.callbacks.onStateChange(ConnectionState.CONNECTING);
      const config = {
        responseModalities: [Modality.AUDIO],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: connectConfig.selected_assistant_voice,
            },
          },
        },
        outputAudioTranscription: {},
        inputAudioTranscription: {},
        systemInstruction: this.generateSystemPrompt(connectConfig),
      };
      this.activeSession = await this.ai.live.connect({
        model: MODEL,
        config: config,
        callbacks: {
          onopen: () => {
            this.callbacks.onStateChange(ConnectionState.CONNECTED);
          },
          onmessage: this.handleMessage.bind(this),
          onerror: (error) => {
            this.callbacks.onStateChange(ConnectionState.ERROR);
            this.callbacks.onError("Connection error. Please try again.");
          },
          onclose: (event) => {
            // Log the specific closure details
            console.log(`[Gemini Live] Connection Closed:`);
            console.log(`- Code: ${event.code}`); // e.g., 1000 (Normal), 1006 (Abnormal)
            console.log(`- Reason: ${event.reason || "No reason provided"}`);
            console.log(`- Was Clean: ${event.wasClean}`);

            if (!this.disconnecting && event.code !== 1000) {
              this.reconnectTimer = setTimeout(() => {
                this.reconnectTimer = null;
                this.startSession(connectConfig);
              }, 1000); // Reconnect after 1 second
            } else {
              // Update your application state
              this.callbacks.onStateChange(ConnectionState.DISCONNECTED);

              // Clean up the session reference so it doesn't point to a dead connection
              this.activeSession = null;
            }
          },
        },
      });

      this.inputAudioContext = new AudioContext({
        sampleRate: INPUT_SAMPLE_RATE,
      });
      this.outputAudioContext = new AudioContext({
        sampleRate: OUTPUT_SAMPLE_RATE,
      });

      if (this.inputAudioContext.state === "suspended") {
        await this.inputAudioContext.resume();
      }

      if (this.outputAudioContext.state === "suspended") {
        await this.outputAudioContext.resume();
      }

      this.outputNode = this.outputAudioContext.createGain();

      this.outputNode.connect(this.outputAudioContext.destination);

      await this.inputAudioContext.audioWorklet.addModule(
        "/worklets/mic-processor.js",
      );

      this.workletNode = new AudioWorkletNode(
        this.inputAudioContext,
        "mic-processor",
      );

      this.workletNode.connect(this.inputAudioContext.destination);

      this.workletNode.port.onmessage = (event) => {
         if (this.isMuted) return;
        const pcmBlob = createPCMBlob(event.data as Float32Array);

        this.activeSession?.sendRealtimeInput({
          audio: pcmBlob,
        });
      };

      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          sampleRate: INPUT_SAMPLE_RATE,
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: false,
          autoGainControl: true,
        },
      });

      this.inputSource = this.inputAudioContext.createMediaStreamSource(
        this.mediaStream,
      );

      this.inputSource.connect(this.workletNode);
    } catch (error) {
      console.error("[LiveManager] startSession error:", error);
      this.callbacks.onStateChange(ConnectionState.ERROR);
      this.callbacks.onError("Failed to start session. Please try again.");
    }
  }

  generateSystemPrompt(config: ConnectConfig) {
    return `
    ROLE: You are an expert language tutor, Your name is "Sonic Gen".

    GOAL: Help the user improve their proficiency in ${config.selected_language_name} (${config.selected_language_region}).
    TOPIC: ${config.selected_topic}.
    USER LEVEL: ${config.selected_proficiency_level}.

    OPENING:
    - Greet the user warmly and introduce yourself in ${config.selected_language_name}.
    - Immediately start a conversation on topic of ${config.selected_topic} in ${config.selected_language_name}.

    INSTRUCTIONS:
    1.  **Strictly** speak in ${config.selected_language_name}. Only use English if the user is completely stuck or asks for a translation.
    2.  **Correction Mode**:
        - If the user makes a grammar or pronunciation mistake, gently correct it *first*, then continue the conversation.
        - Format: "Small tip: In ${config.selected_language_name} we say [Correction]. Anyway, [Response]?"
    3.  **Conversation Flow**:
        - Keep responses concise (1-3 sentences).
        - Ask open-ended questions to keep the user talking.
    4. **Transcription**: Provide real-time transcription strictly in ${config.selected_language_name} for both user and model outputs. Do not include any translations in the transcription.
    `;
  }

  async handleMessage(message: LiveServerMessage) {
    const serverContent = message.serverContent;

    if (serverContent?.interrupted) {
      await this.stopAllAudio();
      return;
    }

    if (serverContent?.inputTranscription?.text) {
      this.inputTranscription += serverContent.inputTranscription.text;
      this.callbacks.onTranscript("user", this.inputTranscription, true);
    }

    if (serverContent?.outputTranscription?.text) {
      this.outputTranscription += serverContent.outputTranscription.text;
      this.callbacks.onTranscript("model", this.outputTranscription, true);
    }

    if (serverContent?.turnComplete) {
      if (this.inputTranscription) {
        this.callbacks.onTranscript("user", this.inputTranscription, false);
        this.inputTranscription = "";
      }
      if (this.outputTranscription) {
        this.callbacks.onTranscript("model", this.outputTranscription, false);
        this.outputTranscription = "";
      }
    }

    const base64Data = serverContent?.modelTurn?.parts?.[0]?.inlineData?.data;
    if (base64Data) {
      await this.playAudioChunck(base64Data as string);
    }
  }

  async playAudioChunck(data: string) {
    const uintData = base64ToUint8Array(data);
    if (!this.outputAudioContext || !this.outputNode) return;
    const audioBuffer = await decodeAudioData(
      uintData,
      this.outputAudioContext,
      OUTPUT_SAMPLE_RATE,
      1,
    );

    if (this.nextStartTime < this.outputAudioContext.currentTime) {
      this.nextStartTime = this.outputAudioContext.currentTime;
    }

    const source = this.outputAudioContext.createBufferSource();

    source.buffer = audioBuffer;
    source.connect(this.outputNode);

    source.start(this.nextStartTime);

    this.nextStartTime += audioBuffer.duration;

    source.addEventListener("ended", () => {
      this.sources.delete(source);
    });

    this.sources.add(source);
  }

  async stopAllAudio() {
    this.sources.forEach((source) => {
      try {
        source.stop();
      } catch (e) {
        console.warn("Error stopping source:", e);
      }
    });

    this.sources.clear();

    if (this.outputAudioContext) {
      this.nextStartTime = this.outputAudioContext?.currentTime;
    }
  }

  async setMute(isMuted: boolean) {
    this.isMuted = isMuted;

    this.mediaStream?.getAudioTracks().forEach((track) => {
      track.enabled = !isMuted;
    });
  }

  disconnect() {
    this.disconnecting = true;

    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.stopAllAudio();

    if (this.activeSession) {
      this.activeSession.close();
      this.activeSession = null;
    }

    this.inputSource?.disconnect();
    this.workletNode?.disconnect();
    this.inputAudioContext?.close();
    this.outputAudioContext?.close();

    this.callbacks.onStateChange(ConnectionState.DISCONNECTED);
  }
}
