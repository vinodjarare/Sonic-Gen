import { MODEL } from "@/lib/constants";
import { GoogleGenAI, Modality, Session } from "@google/genai";

export class LiveManager {
  private ai: GoogleGenAI;
  private activeSession: Session | null = null;
  constructor() {
    this.ai = new GoogleGenAI({
      apiKey: "",
    });
  }

  async startSession() {
    console.log("Starting live session...");
    const config = {
      responseModalities: [Modality.AUDIO],
      systemInstruction:
        "You are a helpful assistant that provides concise answers.",
    };
    this.activeSession = await this.ai.live.connect({
      model: MODEL,
      config: config,
      callbacks: {
        onopen: () => console.log("Connected to live session"),
        onmessage: (message) => {
          console.log("Received message:", message);
        },
        onerror: (error) => console.error("Live session error:", error),
        onclose: () => console.log("Live session closed"),
      },
    });
  }
}
