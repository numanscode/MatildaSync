import React from 'react';
import { motion, useScroll, useTransform } from 'motion/react';
import { useCollection } from '../context/CollectionContext';
import { GradientShader } from './GradientShader';

export const GlobalBackground: React.FC = () => {
  const { viewMode } = useCollection();
  const { scrollY } = useScroll();

  // Gradual opacity settle on scroll into content sections
  const homeOpacity = useTransform(scrollY, [120, 900], [1, 0.78]);

  return (
    <motion.div
      style={{ opacity: viewMode === 'brand' ? homeOpacity : 0.9 }}
      className="fixed inset-0 pointer-events-none overflow-hidden select-none z-0 bg-[var(--bg-primary)] transition-colors duration-700"
    >
      {/* Blurred Slow-Moving Procedural Silk Aura */}
      <GradientShader />

      {/* Soft Diffusion Veil & Film Grain for Crisp Text Contrast */}
      <div className="absolute inset-0 bg-[var(--bg-primary)]/20 pointer-events-none" />
      <div className="absolute inset-0 film-grain opacity-10 pointer-events-none" />
    </motion.div>
  );
};
