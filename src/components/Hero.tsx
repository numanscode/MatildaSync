import React from 'react';
import { motion } from 'motion/react';
import { ArrowRight, ArrowDownRight } from 'lucide-react';
import { useCollection } from '../context/CollectionContext';
import { HeroCrestArt } from './HeroCrestArt';

export const Hero: React.FC = () => {
  const { openShop } = useCollection();

  const scrollToStory = () => {
    const el = document.getElementById('about-us');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <section className="relative w-full min-h-[calc(100dvh-4rem)] flex items-center overflow-hidden bg-transparent pt-14 sm:pt-16 pb-10 sm:pb-14">
      <div className="w-full max-w-[1440px] mx-auto px-5 sm:px-10 lg:px-14 grid grid-cols-1 lg:grid-cols-12 items-center gap-6 lg:gap-8 relative z-20">
        {/* Left Editorial Campaign Column */}
        <div className="lg:col-span-6 flex flex-col items-center lg:items-start text-center lg:text-left">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.75, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
            className="w-full"
          >
            <h1 className="font-matilda font-normal lowercase tracking-[-0.025em] text-[#8E1025] leading-[0.86] select-none text-[19vw] sm:text-[116px] lg:text-[128px] xl:text-[154px] whitespace-nowrap">
              matilda
            </h1>
          </motion.div>

          <motion.p
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.75, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="mt-6 max-w-md text-[15px] sm:text-base text-[var(--text-primary)] leading-relaxed lowercase font-normal"
          >
            jewelry meant to live on your skin through ordinary mornings and late nights —{' '}
            <span className="font-serif-italic italic text-[var(--border-maroon)] text-lg">
              some things stay.
            </span>
          </motion.p>

          {/* Primary Collection Entry CTAs */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.75, delay: 0.3, ease: [0.16, 1, 0.3, 1] }}
            className="mt-8 sm:mt-10 flex flex-wrap items-center justify-center lg:justify-start gap-3"
          >
            <button
              type="button"
              onClick={() => openShop('women')}
              className="group inline-flex items-center gap-2.5 px-7 py-3.5 rounded-full bg-[var(--border-maroon)] text-[#FAF6F0] text-xs font-semibold lowercase tracking-[0.08em] hover:bg-[var(--velvet-noir)] transition-all shadow-sm active:scale-[0.98] cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>shop women</span>
              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </button>

            <button
              type="button"
              onClick={() => openShop('men')}
              className="group inline-flex items-center gap-2.5 px-7 py-3.5 rounded-full bg-[var(--velvet-noir)] text-[#FAF6F0] text-xs font-semibold lowercase tracking-[0.08em] hover:bg-[var(--border-maroon)] transition-all shadow-sm active:scale-[0.98] cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>shop men</span>
              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
            </button>

            <button
              type="button"
              onClick={scrollToStory}
              className="inline-flex items-center gap-1.5 px-4 py-3 text-xs font-semibold lowercase tracking-[0.06em] text-[var(--text-dominant)] hover:text-[var(--border-maroon)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <span>our story</span>
              <ArrowDownRight className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        </div>

        {/* Right Geometric Crest Column */}
        <motion.div
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.85, delay: 0.16, ease: [0.16, 1, 0.3, 1] }}
          className="lg:col-span-6 w-full flex flex-col items-center justify-center"
        >
          <HeroCrestArt />
        </motion.div>
      </div>
    </section>
  );
};
