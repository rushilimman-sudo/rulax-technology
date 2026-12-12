import React from 'react';
import RLBrandMark from './RLBrandMark';

export default function CentralRLAnimation({ isListening = false, isSpeaking = false }) {
  const isEnergized = isListening || isSpeaking;

  return (
    <div className="relative flex items-center justify-center w-[280px] h-[280px] sm:w-[350px] sm:h-[350px] lg:w-[390px] lg:h-[390px] xl:w-[430px] xl:h-[430px] select-none">
      {/* Soft Radial Cyan / Electric-Blue Atmospheric Halo */}
      <div
        className={`absolute w-[74%] h-[74%] rounded-full blur-[48px] transition-all duration-500 pointer-events-none ${
          isSpeaking
            ? 'bg-gradient-to-tr from-[#00D4FF]/40 via-[#0072FF]/30 to-[#38BDF8]/35 scale-110'
            : isListening
            ? 'bg-gradient-to-tr from-[#0066FF]/40 via-[#00C6FF]/35 to-[#7DD3FC]/35 scale-105'
            : 'bg-gradient-to-tr from-[#38BDF8]/28 via-[#0072FF]/18 to-[#BAE6FD]/35 scale-100'
        }`}
      />

      {/* Wide Horizontal / Diagonal Tilted Elliptical Orbital Rings (Reference Signature) */}
      <svg
        viewBox="0 0 600 300"
        fill="none"
        className="absolute w-[142%] sm:w-[155%] h-auto pointer-events-none overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="tiltedOrbitGrad1" x1="20" y1="180" x2="580" y2="110" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#0066FF" stopOpacity="0.15" />
            <stop offset="35%" stopColor="#0099FF" stopOpacity="0.85" />
            <stop offset="68%" stopColor="#00D4FF" stopOpacity="0.8" />
            <stop offset="100%" stopColor="#0066FF" stopOpacity="0.12" />
          </linearGradient>
          <linearGradient id="tiltedOrbitGrad2" x1="0" y1="150" x2="600" y2="150" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#93C5FD" stopOpacity="0.1" />
            <stop offset="50%" stopColor="#0072FF" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.15" />
          </linearGradient>
        </defs>

        <g transform="rotate(-11 300 150)">
          <ellipse
            cx="300"
            cy="150"
            rx="275"
            ry="62"
            stroke="url(#tiltedOrbitGrad2)"
            strokeWidth="1.4"
          />
          <ellipse
            cx="300"
            cy="150"
            rx="246"
            ry="50"
            stroke="url(#tiltedOrbitGrad1)"
            strokeWidth="2.8"
            strokeDasharray="240 160 95 220"
          />
          <path
            d="M 55 152 A 246 50 0 0 0 520 165"
            stroke="#0088FF"
            strokeWidth="4.5"
            strokeLinecap="round"
            opacity="0.72"
          />
        </g>
      </svg>

      {/* Ring 1 (Outermost): Subtle Dotted Tech Perimeter - Clockwise Slow */}
      <svg
        viewBox="0 0 440 440"
        className="absolute inset-0 w-full h-full rl-spin-cw-slow pointer-events-none"
        aria-hidden="true"
      >
        <circle
          cx="220"
          cy="220"
          r="208"
          fill="none"
          stroke="#60A5FA"
          strokeWidth="1.5"
          strokeDasharray="3 9"
          opacity="0.55"
        />
        <circle cx="220" cy="12" r="3.5" fill="#0088FF" />
        <circle cx="220" cy="428" r="2.5" fill="#38BDF8" />
      </svg>

      {/* Ring 2: Large Segmented Electric-Blue & Cyan HUD Arcs - Anticlockwise */}
      <svg
        viewBox="0 0 400 400"
        className="absolute w-[89%] h-[89%] rl-spin-ccw-slow pointer-events-none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="ring2Grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0066FF" />
            <stop offset="50%" stopColor="#00C6FF" />
            <stop offset="100%" stopColor="#38BDF8" />
          </linearGradient>
        </defs>
        <circle
          cx="200"
          cy="200"
          r="186"
          fill="none"
          stroke="#BFDBFE"
          strokeWidth="1.5"
          opacity="0.65"
        />
        <circle
          cx="200"
          cy="200"
          r="178"
          fill="none"
          stroke="url(#ring2Grad)"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray="175 110 80 140 130 95"
          opacity="0.88"
        />
        <circle
          cx="200"
          cy="200"
          r="167"
          fill="none"
          stroke="#0EA5E9"
          strokeWidth="2.5"
          strokeDasharray="55 75 120 90"
          opacity="0.7"
        />
      </svg>

      {/* Ring 3: Mid-Outer Technical Mechanical Arcs - Clockwise Medium */}
      <svg
        viewBox="0 0 340 340"
        className={`absolute w-[75%] h-[75%] rl-spin-cw-mid pointer-events-none transition-transform duration-500 ${
          isEnergized ? 'scale-[1.03]' : 'scale-100'
        }`}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="ring3Grad" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#0052E0" />
            <stop offset="60%" stopColor="#0099FF" />
            <stop offset="100%" stopColor="#22D3EE" />
          </linearGradient>
        </defs>
        <circle
          cx="170"
          cy="170"
          r="152"
          fill="none"
          stroke="url(#ring3Grad)"
          strokeWidth="8.5"
          strokeDasharray="135 55 45 95 110 85"
          opacity="0.9"
        />
        <circle
          cx="170"
          cy="170"
          r="140"
          fill="none"
          stroke="#7DD3FC"
          strokeWidth="2"
          strokeDasharray="24 18"
          opacity="0.75"
        />
      </svg>

      {/* Ring 4: Mid-Inner Luminous Cyan Arcs - Anticlockwise Medium */}
      <svg
        viewBox="0 0 280 280"
        className="absolute w-[61%] h-[61%] rl-spin-ccw-mid pointer-events-none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="ring4Grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#00E5FF" />
            <stop offset="50%" stopColor="#0077FF" />
            <stop offset="100%" stopColor="#38BDF8" />
          </linearGradient>
        </defs>
        <circle
          cx="140"
          cy="140"
          r="126"
          fill="none"
          stroke="url(#ring4Grad)"
          strokeWidth="5.5"
          strokeLinecap="round"
          strokeDasharray="120 48 68 85"
          opacity="0.92"
        />
        <circle
          cx="140"
          cy="140"
          r="116"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2.5"
          strokeDasharray="70 110"
          opacity="0.85"
        />
      </svg>

      {/* Ring 5 (Innermost Accent Ring): Fast Clockwise Cyan Glow */}
      <svg
        viewBox="0 0 230 230"
        className="absolute w-[50%] h-[50%] rl-spin-cw-fast pointer-events-none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="ring5Grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#00F0FF" />
            <stop offset="50%" stopColor="#0072FF" />
            <stop offset="100%" stopColor="#FFFFFF" />
          </linearGradient>
        </defs>
        <circle
          cx="115"
          cy="115"
          r="104"
          fill="none"
          stroke="url(#ring5Grad)"
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeDasharray="95 65 40 80"
        />
      </svg>

      {/* Floating Glossy Orbital Particles (Matching Reference Spheres) */}
      <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
        <span
          className="absolute top-[14%] right-[8%] w-4 h-4 rounded-full bg-gradient-to-br from-[#60A5FA] via-[#0066FF] to-[#003EB3] shadow-[0_6px_14px_rgba(0,102,255,0.45)] rl-orb-float"
          style={{ animationDelay: '0s' }}
        />
        <span
          className="absolute bottom-[18%] left-[4%] w-4 h-4 rounded-full bg-gradient-to-br from-[#7DD3FC] via-[#0EA5E9] to-[#0052E0] shadow-[0_6px_14px_rgba(14,165,233,0.45)] rl-orb-float"
          style={{ animationDelay: '1.2s' }}
        />
        <span
          className="absolute top-[22%] left-[9%] w-2.5 h-2.5 rounded-full bg-gradient-to-br from-[#38BDF8] to-[#0066FF] shadow-[0_4px_10px_rgba(0,102,255,0.4)] rl-orb-float"
          style={{ animationDelay: '2.4s' }}
        />
        <span
          className="absolute bottom-[28%] right-[6%] w-2.5 h-2.5 rounded-full bg-gradient-to-br from-[#38BDF8] to-[#0052E0] shadow-[0_4px_10px_rgba(0,102,255,0.4)] rl-orb-float"
          style={{ animationDelay: '0.8s' }}
        />
        <span
          className="absolute top-[33%] -right-[14%] w-3.5 h-3.5 rounded-full bg-gradient-to-br from-[#93C5FD] via-[#0072FF] to-[#003EB3] shadow-[0_6px_14px_rgba(0,102,255,0.4)] rl-orb-float hidden sm:block"
          style={{ animationDelay: '1.8s' }}
        />
      </div>

      {/* STATIONARY CENTRAL RL CORE (Never rotates while rings spin around it) */}
      <div
        className={`relative z-20 w-[41%] h-[41%] rounded-full bg-gradient-to-br from-white via-[#F4FAFF] to-[#E1F1FF] border-[2.5px] border-white flex items-center justify-center rl-core-glow transition-transform duration-500 ${
          isSpeaking ? 'scale-105' : isListening ? 'scale-[1.03]' : 'scale-100'
        }`}
      >
        {/* Inner glowing cyan rim */}
        <div className="absolute inset-1.5 rounded-full border-2 border-[#38BDF8]/65 pointer-events-none" />
        <div className="absolute inset-3 rounded-full bg-gradient-to-b from-white/95 to-[#EBF5FF]/80 pointer-events-none" />

        {/* Large Stationary RL Logo */}
        <RLBrandMark className="w-[74%] h-auto relative z-10 drop-shadow-[0_6px_16px_rgba(0,102,255,0.28)]" />
      </div>
    </div>
  );
}
