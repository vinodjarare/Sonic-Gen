class MicProcessor extends AudioWorkletProcessor {
  process(inputs) {
    if (!inputs.length) return true;
    // mono channel
    const input = inputs[0];
    if (!input.length) return true;
    const channelData = input[0]; // Assuming mono input, use the first channel

    // copy buffer to a new Float32Array to send via postMessage
    const pcm = new Float32Array(channelData.length);
    pcm.set(channelData);

    this.port.postMessage(pcm);
    return true;
  }
}

registerProcessor("mic-processor", MicProcessor);
