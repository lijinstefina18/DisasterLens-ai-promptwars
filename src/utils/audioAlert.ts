let sharedCtx: AudioContext | null = null;
let userInteracted = false;
let lastBeepTimestamp = 0;

export function markUserInteractionForAudio(): void {
  userInteracted = true;
  if (typeof window === 'undefined') return;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  if (!sharedCtx) {
    sharedCtx = new AudioCtx();
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
}

export function isAudioUnlocked(): boolean {
  return userInteracted && sharedCtx !== null;
}

export function playHumanDetectedBeep(options: {
  enabled: boolean;
  volume: number;
  cooldownSeconds: number;
  forceBypassCooldown?: boolean;
}): { played: boolean; reason?: string } {
  if (!options.enabled) {
    return { played: false, reason: 'Audio alert muted' };
  }
  if (!userInteracted) {
    return { played: false, reason: 'Awaiting user gesture to unlock Web Audio' };
  }
  const now = Date.now();
  if (!options.forceBypassCooldown && now - lastBeepTimestamp < options.cooldownSeconds * 1000) {
    return { played: false, reason: 'Cooldown active' };
  }

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return { played: false, reason: 'Web Audio API unsupported' };
  }
  if (!sharedCtx) {
    sharedCtx = new AudioCtx();
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }

  lastBeepTimestamp = now;
  const vol = Math.max(0.02, Math.min(1, options.volume));

  // Two-tone tactical alert chime: 880 Hz -> 1174.66 Hz (non-harsh sine+triangle envelope)
  const playTone = (freq: number, startOffset: number, duration: number) => {
    if (!sharedCtx) return;
    const osc = sharedCtx.createOscillator();
    const gain = sharedCtx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, sharedCtx.currentTime + startOffset);

    gain.gain.setValueAtTime(0.001, sharedCtx.currentTime + startOffset);
    gain.gain.exponentialRampToValueAtTime(vol * 0.35, sharedCtx.currentTime + startOffset + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, sharedCtx.currentTime + startOffset + duration);

    osc.connect(gain);
    gain.connect(sharedCtx.destination);
    osc.start(sharedCtx.currentTime + startOffset);
    osc.stop(sharedCtx.currentTime + startOffset + duration);
  };

  playTone(880, 0, 0.16);
  playTone(1174.66, 0.18, 0.22);
  return { played: true };
}
