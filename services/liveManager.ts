import {
  base64ToUint8Array,
  createPCMBlob,
  decodeAudioData,
} from "@/lib/audioUtils";
import { INPUT_SAMPLE_RATE, MODEL, OUTPUT_SAMPLE_RATE } from "@/lib/constants";
import { ConnectionState, LiveManagerCallbacks } from "@/types";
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
  constructor(callbacks: LiveManagerCallbacks) {
    this.ai = new GoogleGenAI({
      apiKey: process.env.NEXT_PUBLIC_GOOGLE_GEMINI_API_KEY,
    });

    this.callbacks = callbacks;
  }

  async startSession() {
    try {
      console.log("Starting live session...");
      this.callbacks.onStateChange(ConnectionState.CONNECTING);
      const config = {
        responseModalities: [Modality.AUDIO],
        outputAudioTranscription: {},
        inputAudioTranscription: {},
        systemInstruction:
          "You are a helpful assistant that provides concise answers.",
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
          onclose: () => {
            this.callbacks.onStateChange(ConnectionState.DISCONNECTED);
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
      this.callbacks.onStateChange(ConnectionState.ERROR);
      this.callbacks.onError("Failed to start session. Please try again.");
    }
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
}
