import React from 'react';
import { motion, useSpring, useTransform } from 'framer-motion';
import { ShieldCheck, Cpu, Sparkles } from 'lucide-react';

export function RulaxCompactLogo() {
  return (
    <div className="inline-flex items-center gap-3 select-none group">
      <div className="relative w-11 h-11 perspective-1000">
        <motion.div
          animate={{ rotateY: [0, 12, 0, -12, 0], rotateX: [0, -6, 0, 6, 0] }}
          transition={{ duration: 8, repeat: Infinity, ease: 'easeInOut' }}
          className="w-full h-full rounded-2xl bg-gradient-to-br from-[#0066FF] via-[#1D7BFF] to-[#003EB3] p-[1.5px] shadow-electric-glow preserve-3d"
        >
          <div className="w-full h-full rounded-[14px] bg-gradient-to-br from-[#0B2A6B] via-[#0052E0] to-[#0077FF] flex items-center justify-center relative overflow-hidden">
            {/* Specular highlight */}
            <div className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/25 to-white/40 opacity-70 pointer-events-none" />
            <svg viewBox="0 0 64 40" className="w-8 h-5 relative z-10 drop-shadow-[0_2px_6px_rgba(255,255,255,0.45)]">
              <defs>
                <linearGradient id="rlCompactGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="100%" stopColor="#BAE6FD" />
                </linearGradient>
              </defs>
              {/* R */}
              <path
                d="M7 31V9h10.2c4.4 0 7.2 2.4 7.2 6.3 0 2.9-1.6 5.1-4.3 5.9L25 31h-5.3l-4.2-8.7h-3.8V31H7zm4.7-12.6h5c2 0 3.2-1 3.2-2.7s-1.2-2.7-3.2-2.7h-5v5.4z"
                fill="url(#rlCompactGrad)"
              />
              {/* + */}
              <path
                d="M32 14.5v11M26.5 20h11"
                stroke="#38BDF8"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
              {/* L */}
              <path
                d="M42.5 9h4.8v17.6H57V31H42.5V9z"
                fill="url(#rlCompactGrad)"
              />
            </svg>
          </div>
        </motion.div>
      </div>

      <div className="flex flex-col leading-none">
        <span className="text-[19px] font-extrabold tracking-[0.14em] text-slate-900">
          RULAX
        </span>
        <span className="text-[10px] font-bold tracking-[0.26em] text-[#0066FF] uppercase mt-1">
          Technology
        </span>
      </div>
    </div>
  );
}

export function RulaxHeroShowcase3D({ mousePos }) {
  const springConfig = { stiffness: 110, damping: 18, mass: 0.6 };
  const rotateY = useSpring((mousePos?.x || 0) * 14, springConfig);
  const rotateX = useSpring(-(mousePos?.y || 0) * 12, springConfig);
  const innerShiftX = useTransform(rotateY, [-14, 14], [-10, 10]);
  const innerShiftY = useTransform(rotateX, [-12, 12], [10, -10]);

  return (
    <div className="relative flex flex-col items-center lg:items-start justify-center w-full select-none">
      {/* Top Floating Brand Pill */}
      <motion.div
        initial={{ opacity: 0, y: -12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6 }}
        className="glass-chip-3d inline-flex items-center gap-2.5 px-4 py-2 rounded-full mb-7"
      >
        <span className="relative flex h-2.5 w-2.5">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#0066FF] opacity-75" />
          <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#0066FF]" />
        </span>
        <span className="text-xs font-bold tracking-[0.2em] uppercase text-[#0052E0]">
          Rulax Technology Portal
        </span>
      </motion.div>

      {/* Massive 3D Animated R+L Monogram Stage */}
      <div className="relative w-full max-w-[440px] aspect-[4/3] sm:aspect-[5/3.6] flex items-center justify-center perspective-1400 my-1">
        {/* Ambient Electric Blue Aura */}
        <div className="absolute w-72 h-72 sm:w-80 sm:h-80 rounded-full bg-gradient-to-tr from-[#0066FF]/30 via-[#38BDF8]/25 to-white/40 blur-[55px] pointer-events-none animate-pulse-ring" />

        {/* Interactive 3D Rotating Container */}
        <motion.div
          style={{ rotateX, rotateY }}
          animate={{ y: [0, -10, 0] }}
          transition={{ y: { duration: 6, repeat: Infinity, ease: 'easeInOut' } }}
          className="relative w-[300px] sm:w-[370px] h-[220px] sm:h-[260px] preserve-3d flex items-center justify-center"
        >
          {/* Layer 1 (Deepest Z): 3D Orbital Ring Back */}
          <div
            style={{ transform: 'translateZ(-55px) rotateX(68deg) rotateY(-14deg)' }}
            className="absolute w-[310px] sm:w-[380px] h-[310px] sm:h-[380px] rounded-full border-2 border-[#0066FF]/25 pointer-events-none"
          >
            <div className="w-full h-full rounded-full border-t-[3px] border-r-[3px] border-[#0066FF]/70 animate-orbit-spin" />
          </div>

          {/* Layer 2 (Mid-Back Z): Secondary Cyan Orbital Ring */}
          <div
            style={{ transform: 'translateZ(-25px) rotateX(72deg) rotateY(18deg)' }}
            className="absolute w-[250px] sm:w-[310px] h-[250px] sm:h-[310px] rounded-full border border-dashed border-[#0EA5E9]/45 pointer-events-none"
          >
            <div
              style={{ animationDirection: 'reverse', animationDuration: '16s' }}
              className="w-full h-full rounded-full border-b-2 border-l-2 border-[#38BDF8]/80 animate-orbit-spin"
            />
          </div>

          {/* Layer 3 (Rear Extrusion Shadow Slab): Frosted Electric Plate */}
          <div
            style={{ transform: 'translateZ(-18px) translateY(8px)' }}
            className="absolute w-[270px] sm:w-[332px] h-[175px] sm:h-[210px] rounded-[36px] bg-gradient-to-br from-[#0066FF]/35 via-[#0EA5E9]/25 to-[#003EB3]/40 blur-[2px] border border-[#38BDF8]/40"
          />

          {/* Layer 4 (Main Glassmorphic 3D Slab): White & Electric Blue Housing */}
          <div
            style={{ transform: 'translateZ(12px)' }}
            className="relative w-[270px] sm:w-[332px] h-[175px] sm:h-[210px] rounded-[36px] glass-panel-3d electric-rim flex items-center justify-center overflow-hidden preserve-3d"
          >
            {/* Internal Grid Pattern */}
            <div className="absolute inset-0 bg-tech-grid opacity-70 pointer-events-none" />

            {/* Animated Specular Sweep */}
            <div className="absolute inset-y-0 w-24 bg-gradient-to-r from-transparent via-white/75 to-transparent animate-shimmer-sweep pointer-events-none" />

            {/* Extruded R + L 3D Depth Shadow Layer */}
            <motion.div
              style={{ x: innerShiftX, y: innerShiftY, transform: 'translateZ(18px)' }}
              className="absolute inset-0 flex items-center justify-center opacity-25 pointer-events-none translate-x-[4px] translate-y-[5px]"
            >
              <svg viewBox="0 0 260 110" className="w-[215px] sm:w-[265px] h-auto">
                <path
                  d="M24 90V20h34c15 0 25 8.2 25 21.6 0 10.2-5.6 17.6-15 20.4L85 90H66.5L51.8 60H39.8V90H24zm15.8-43.2h16.6c6.8 0 11-3.6 11-9.4s-4.2-9.4-11-9.4H39.8v18.8z"
                  fill="#003EB3"
                />
                <path d="M130 35v40M110 55h40" stroke="#0052E0" strokeWidth="11" strokeLinecap="round" />
                <path d="M174 20h16.5v55.5H236V90h-62V20z" fill="#003EB3" />
              </svg>
            </motion.div>

            {/* Primary 3D Sculpted R + L Logo Layer (Front Z) */}
            <motion.div
              style={{ transform: 'translateZ(42px)' }}
              className="relative z-10 flex items-center justify-center"
            >
              <svg
                viewBox="0 0 260 110"
                className="w-[215px] sm:w-[265px] h-auto drop-shadow-[0_14px_24px_rgba(0,82,224,0.34)]"
              >
                <defs>
                  <linearGradient id="rulaxMainBlue" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#0066FF" />
                    <stop offset="55%" stopColor="#0052E0" />
                    <stop offset="100%" stopColor="#0A1E4A" />
                  </linearGradient>
                  <linearGradient id="rulaxPlusGrad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#38BDF8" />
                    <stop offset="100%" stopColor="#0066FF" />
                  </linearGradient>
                </defs>

                {/* R Letter */}
                <path
                  d="M24 90V20h34c15 0 25 8.2 25 21.6 0 10.2-5.6 17.6-15 20.4L85 90H66.5L51.8 60H39.8V90H24zm15.8-43.2h16.6c6.8 0 11-3.6 11-9.4s-4.2-9.4-11-9.4H39.8v18.8z"
                  fill="url(#rulaxMainBlue)"
                />
                {/* Crisp white inner bevel on R */}
                <path
                  d="M26 88V22h31.5c13.8 0 23 7.5 23 19.6"
                  fill="none"
                  stroke="rgba(255,255,255,0.65)"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />

                {/* Animated Glowing + Nexus */}
                <motion.g
                  animate={{ scale: [1, 1.09, 1], rotate: [0, 90, 90] }}
                  transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
                  style={{ transformOrigin: '130px 55px' }}
                >
                  <circle cx="130" cy="55" r="24" fill="rgba(56, 189, 248, 0.14)" />
                  <path
                    d="M130 37v36M112 55h36"
                    stroke="url(#rulaxPlusGrad)"
                    strokeWidth="10.5"
                    strokeLinecap="round"
                  />
                  <path
                    d="M130 37v36M112 55h36"
                    stroke="#FFFFFF"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    opacity="0.7"
                  />
                </motion.g>

                {/* L Letter */}
                <path
                  d="M174 20h16.5v55.5H236V90h-62V20z"
                  fill="url(#rulaxMainBlue)"
                />
                <path
                  d="M176 88V22h12.5"
                  fill="none"
                  stroke="rgba(255,255,255,0.65)"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </motion.div>
          </div>

          {/* Layer 5 (Highest Z): Floating 3D Tech Nodes */}
          <motion.div
            style={{ transform: 'translateZ(68px)' }}
            animate={{ y: [0, -7, 0] }}
            transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
            className="hidden sm:flex absolute -top-4 -right-3 glass-chip-3d px-3.5 py-2 rounded-2xl items-center gap-2"
          >
            <ShieldCheck className="w-4 h-4 text-[#0066FF]" />
            <span className="text-[11px] font-bold text-slate-800">Bcrypt + JWT</span>
          </motion.div>

          <motion.div
            style={{ transform: 'translateZ(58px)' }}
            animate={{ y: [0, 7, 0] }}
            transition={{ duration: 5.2, repeat: Infinity, ease: 'easeInOut', delay: 0.6 }}
            className="hidden sm:flex absolute -bottom-3 -left-4 glass-chip-3d px-3.5 py-2 rounded-2xl items-center gap-2"
          >
            <Cpu className="w-4 h-4 text-[#0EA5E9]" />
            <span className="text-[11px] font-bold text-slate-800">3D Spatial Core</span>
          </motion.div>
        </motion.div>
      </div>

      {/* Exact Requested Hero Text: "Technology Beyond Limits." */}
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.65, delay: 0.12 }}
        className="text-center lg:text-left mt-3 max-w-lg"
      >
        <h1 className="text-3xl sm:text-5xl xl:text-[54px] font-extrabold tracking-tight text-slate-900 leading-[1.08]">
          Technology{' '}
          <span className="bg-gradient-to-r from-[#0066FF] via-[#0052E0] to-[#0EA5E9] bg-clip-text text-transparent">
            Beyond Limits.
          </span>
        </h1>
        <p className="mt-4 text-sm sm:text-base text-slate-600 leading-relaxed max-w-md mx-auto lg:mx-0">
          Next-generation cloud intelligence, neural automation, and zero-trust identity infrastructure engineered by{' '}
          <span className="font-semibold text-slate-900">Rulax Technology</span>.
        </p>

        {/* Subtle 3D Metric Pills */}
        <div className="mt-6 flex flex-wrap items-center justify-center lg:justify-start gap-2.5">
          {[
            { icon: Sparkles, label: 'Enterprise Glass UI' },
            { icon: ShieldCheck, label: 'Zero-Plaintext Vault' }
          ].map(({ icon: Icon, label }) => (
            <div
              key={label}
              className="glass-chip-3d px-3.5 py-1.5 rounded-full flex items-center gap-1.5 text-xs font-semibold text-slate-700"
            >
              <Icon className="w-3.5 h-3.5 text-[#0066FF]" />
              <span>{label}</span>
            </div>
          ))}
        </div>
      </motion.div>
    </div>
  );
}
