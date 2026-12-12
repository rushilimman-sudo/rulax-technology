import React from 'react';

const BAR_HEIGHTS = [14, 22, 34, 48, 66, 86, 100, 82, 60, 44, 30, 20, 14];

export default function AudioWaveform({ isSpeaking = false, isListening = false }) {
  const active = isSpeaking || isListening;

  return (
    <div
      className="flex items-center justify-center gap-[5px] sm:gap-[6px] h-9 select-none"
      aria-label={
        isSpeaking
          ? 'Rulax AI voice response active'
          : isListening
          ? 'Microphone listening'
          : 'Audio waveform ready'
      }
    >
      {BAR_HEIGHTS.map((pct, index) => {
        const delay = `${(index * 0.085).toFixed(2)}s`;
        const heightPx = Math.max(5, Math.round((pct / 100) * 30));

        return (
          <span
            key={index}
            style={{
              height: `${heightPx}px`,
              animationDelay: delay,
              animationDuration: isSpeaking ? '0.68s' : isListening ? '0.85s' : '2.2s',
              transform: active ? undefined : `scaleY(${0.38 + (pct / 100) * 0.45})`
            }}
            className={`w-[3.5px] sm:w-[4px] rounded-full transition-colors duration-300 ${
              active ? 'rl-wave-bar' : ''
            } ${
              isSpeaking
                ? 'bg-gradient-to-t from-[#0066FF] via-[#00B4FF] to-[#38BDF8] shadow-[0_0_8px_rgba(0,180,255,0.6)]'
                : isListening
                ? 'bg-gradient-to-t from-[#0052E0] via-[#0099FF] to-[#7DD3FC] shadow-[0_0_8px_rgba(0,114,255,0.5)]'
                : 'bg-gradient-to-t from-[#2563EB]/75 to-[#38BDF8]/80'
            }`}
          />
        );
      })}
    </div>
  );
}
