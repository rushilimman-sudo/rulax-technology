import React, { useId } from 'react';

export default function RLBrandMark({ className = 'w-28 h-16' }) {
  const uid = useId().replace(/:/g, '');
  const letterGradId = `rlLetterGrad_${uid}`;
  const swooshGradId = `rlSwooshGrad_${uid}`;

  return (
    <svg
      viewBox="0 0 180 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="RL"
    >
      <defs>
        <linearGradient id={letterGradId} x1="20" y1="12" x2="155" y2="88" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00C6FF" />
          <stop offset="45%" stopColor="#0072FF" />
          <stop offset="100%" stopColor="#0044CC" />
        </linearGradient>
        <linearGradient id={swooshGradId} x1="15" y1="78" x2="164" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="50%" stopColor="#0088FF" />
          <stop offset="100%" stopColor="#60A5FA" />
        </linearGradient>
      </defs>

      {/* Italic Futuristic R */}
      <path
        d="M36 80L51 20H87.5C99.8 20 107.2 26.8 104.8 37.8C103.1 45.6 97.2 51.2 88.2 53.6L99.5 80H82.6L73.1 56.2H58.2L52.2 80H36ZM61.5 43.2H79.4C84.8 43.2 88.2 40.5 89.1 36.7C89.9 33 87.2 30.8 81.8 30.8H64.6L61.5 43.2Z"
        fill={`url(#${letterGradId})`}
      />

      {/* Italic Futuristic L */}
      <path
        d="M111.5 20H128.4L116.8 66.2H151.2L147.8 80H96.5L111.5 20Z"
        fill={`url(#${letterGradId})`}
      />

      {/* Signature Sweeping Orbital Swoosh */}
      <path
        d="M25 71C19 55 52 31 102 22C142 15 162 24 146 42"
        stroke={`url(#${swooshGradId})`}
        strokeWidth="2.8"
        strokeLinecap="round"
        opacity="0.92"
      />
      <path
        d="M153 29C158 43 128 66 78 76C42 83 22 76 31 61"
        stroke="#00D4FF"
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.72"
      />
    </svg>
  );
}
