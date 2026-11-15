import React from 'react';
import { motion, useReducedMotion } from 'motion/react';

export const HeroCrestArt: React.FC = () => {
  const prefersReducedMotion = useReducedMotion();

  return (
    <div className="relative w-full max-w-[440px] h-[340px] sm:h-[420px] lg:h-[480px] flex items-center justify-center select-none mx-auto">
      {/* Subtle Architectural Arch Portal */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-10 inset-y-6 rounded-t-[180px] rounded-b-[28px] border border-[var(--border-maroon)]/22 bg-[var(--card-bg)]/35"
      />

      {/* Minimal Crimson & Champagne-Gold Geometric SVG Crest */}
      <svg
        viewBox="0 0 400 440"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label="Matilda geometric crimson and gold crest"
        className="relative z-10 w-full h-full max-w-[360px] sm:max-w-[400px]"
      >
        <defs>
          <radialGradient id="crimsonAura" cx="50%" cy="48%" r="46%">
            <stop offset="0%" stopColor="#8E1025" stopOpacity="0.16" />
            <stop offset="55%" stopColor="#C59B5F" stopOpacity="0.09" />
            <stop offset="100%" stopColor="#8E1025" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="goldHairline" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#D7B57C" stopOpacity="0.85" />
            <stop offset="50%" stopColor="#8E1025" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#C59B5F" stopOpacity="0.85" />
          </linearGradient>
        </defs>

        {/* Soft central halo wash */}
        <circle cx="200" cy="220" r="165" fill="url(#crimsonAura)" />

        {/* Architectural Inner Arch Frame */}
        <path
          d="M 86 356 L 86 184 A 114 114 0 0 1 314 184 L 314 356 Z"
          stroke="#8E1025"
          strokeOpacity="0.28"
          strokeWidth="1"
        />
        <path
          d="M 96 346 L 96 186 A 104 104 0 0 1 304 186 L 304 346"
          stroke="#C59B5F"
          strokeOpacity="0.42"
          strokeWidth="0.9"
        />

        {/* Quiet Axial Construction Hairlines */}
        <line x1="200" y1="36" x2="200" y2="404" stroke="#8E1025" strokeOpacity="0.15" strokeWidth="0.85" />
        <line x1="48" y1="220" x2="352" y2="220" stroke="#C59B5F" strokeOpacity="0.22" strokeWidth="0.85" />

        {/* Slow Rotating Outer Orbit Ring */}
        <motion.g
          style={{ transformOrigin: '200px 220px' }}
          animate={prefersReducedMotion ? undefined : { rotate: 360 }}
          transition={{ duration: 48, repeat: Infinity, ease: 'linear' }}
        >
          <circle
            cx="200"
            cy="220"
            r="138"
            stroke="url(#goldHairline)"
            strokeWidth="1"
            strokeDasharray="4 6"
          />
          <circle cx="200" cy="82" r="3" fill="#C59B5F" />
          <circle cx="200" cy="358" r="2.5" fill="#8E1025" fillOpacity="0.7" />
        </motion.g>

        {/* Counter-Rotating Inner Geometric Diamond Orbit */}
        <motion.g
          style={{ transformOrigin: '200px 220px' }}
          animate={prefersReducedMotion ? undefined : { rotate: -360 }}
          transition={{ duration: 64, repeat: Infinity, ease: 'linear' }}
        >
          <ellipse
            cx="200"
            cy="220"
            rx="102"
            ry="136"
            transform="rotate(-24 200 220)"
            stroke="#8E1025"
            strokeOpacity="0.32"
            strokeWidth="1"
          />
          <ellipse
            cx="200"
            cy="220"
            rx="136"
            ry="102"
            transform="rotate(-24 200 220)"
            stroke="#C59B5F"
            strokeOpacity="0.48"
            strokeWidth="0.9"
          />
        </motion.g>

        {/* Central Crimson & Gold Seal Circle */}
        <circle
          cx="200"
          cy="220"
          r="64"
          fill="#F7F1E8"
          fillOpacity="0.72"
          stroke="#8E1025"
          strokeWidth="1.25"
        />
        <circle
          cx="200"
          cy="220"
          r="56"
          stroke="#C59B5F"
          strokeOpacity="0.75"
          strokeWidth="0.9"
        />

        {/* Faceted Solitaire Diamond Crest Crown */}
        <polygon
          points="200,136 210,148 200,160 190,148"
          fill="#8E1025"
          fillOpacity="0.9"
          stroke="#C59B5F"
          strokeWidth="1"
        />
        <polygon
          points="200,280 207,289 200,298 193,289"
          fill="#C59B5F"
        />

        {/* Editorial Serif Monogram Centerpiece */}
        <text
          x="200"
          y="236"
          textAnchor="middle"
          fill="#8E1025"
          style={{
            fontFamily: "'Viaoda Libre', serif",
            fontSize: '58px',
            letterSpacing: '-0.02em',
          }}
        >
          m
        </text>
      </svg>
    </div>
  );
};
