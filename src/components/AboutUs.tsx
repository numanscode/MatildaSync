import React, { useRef, useState } from 'react';
import { motion, useScroll, useTransform, useSpring } from 'motion/react';
import { ArrowUp, ArrowRight } from 'lucide-react';
import { useCollection } from '../context/CollectionContext';

const DRIVE_FOUNDER_IMAGE = 'https://lh3.googleusercontent.com/d/1bY2b0Kvev6jag6XJiVTcbx2X5dV8Drl2';
const LOCAL_FOUNDER_IMAGE = '/mainsite.jpg';

export const AboutUs: React.FC = () => {
  const { openShop } = useCollection();
  const [imageSrc, setImageSrc] = useState<string>(DRIVE_FOUNDER_IMAGE);

  const sectionRef = useRef<HTMLDivElement>(null);
  const philosophyRef = useRef<HTMLDivElement>(null);
  const narrativeRef = useRef<HTMLDivElement>(null);

  const { scrollYProgress: philosophyProgress } = useScroll({
    target: philosophyRef,
    offset: ['start end', 'end start'],
  });

  const { scrollYProgress: narrativeProgress } = useScroll({
    target: narrativeRef,
    offset: ['start end', 'end start'],
  });

  const smoothPhilosophy = useSpring(philosophyProgress, { stiffness: 80, damping: 25 });
  const smoothNarrative = useSpring(narrativeProgress, { stiffness: 80, damping: 25 });

  const philosophyY = useTransform(smoothPhilosophy, [0, 1], [36, -24]);
  const quoteY = useTransform(smoothPhilosophy, [0, 1], [48, -28]);
  const imgY = useTransform(smoothNarrative, [0, 1], [28, -22]);
  const textY = useTransform(smoothNarrative, [0, 1], [48, -16]);

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleImageError = () => {
    if (imageSrc !== LOCAL_FOUNDER_IMAGE) {
      setImageSrc(LOCAL_FOUNDER_IMAGE);
    }
  };

  return (
    <section
      id="about-us"
      ref={sectionRef}
      className="w-full py-16 sm:py-24 bg-transparent text-[var(--text-primary)] transition-colors duration-500 relative overflow-hidden"
    >
      <div className="max-w-6xl mx-auto px-6 sm:px-8 space-y-20 sm:space-y-28">
        {/* Philosophy Masthead */}
        <div ref={philosophyRef} className="max-w-3xl mx-auto text-center space-y-6">
          <motion.div style={{ y: philosophyY }}>
            <h2 className="font-matilda text-4xl sm:text-5xl font-normal lowercase tracking-tight text-[var(--text-dominant)]">
              some things stay.
            </h2>
          </motion.div>

          <motion.p
            style={{ y: quoteY }}
            className="text-[var(--text-primary)] text-base sm:text-[17px] text-center leading-relaxed font-normal font-serif-italic italic lowercase"
          >
            in a world where everything moves too fast and gets replaced before it even gets worn in, matilda is built for the quiet stuff that sticks around. jewelry isn't meant to sit in a box waiting for a "special occasion". it is meant to live on your skin through tuesday mornings, late nights, spilled coffee and eventually, the piece stops feeling like something you bought and starts feeling like a piece of who you are. some things stay.
          </motion.p>
        </div>

        {/* Founder & Studio Narrative Grid */}
        <div ref={narrativeRef} className="grid grid-cols-1 md:grid-cols-12 gap-8 lg:gap-14 items-center pt-4">
          {/* Permanent Founder Image */}
          <motion.div style={{ y: imgY }} className="md:col-span-5">
            <div className="relative w-full flex items-center justify-center overflow-hidden rounded-3xl border border-[var(--border-main)]/60 bg-[var(--card-bg)] shadow-sm">
              <img
                src={imageSrc}
                alt="Duha Ajaz Pandith, Founder & Creative Head"
                loading="eager"
                decoding="async"
                onError={handleImageError}
                className="w-full h-auto max-h-[580px] object-cover rounded-3xl"
                referrerPolicy="no-referrer"
              />
            </div>
          </motion.div>

          {/* Story Narrative with Parallax Float */}
          <motion.div style={{ y: textY }} className="md:col-span-7 space-y-5">
            <h3 className="font-matilda text-3xl sm:text-4xl font-normal lowercase tracking-tight text-[var(--text-dominant)]">
              meet Duha
            </h3>

            <div className="text-sm sm:text-[15px] text-[var(--text-primary)] leading-relaxed font-normal space-y-4">
              <p className="text-[var(--text-dominant)] font-medium">
                matilda was founded by Duha Ajaz Pandith.
              </p>
              <p>
                she named it after MATILDA from the necklace: a tale centered on yearning for beauty. yet Duha set out to reshape that story. rather than reserving jewellery strictly for "special events" or pursuing an elusive ideal of luxury, MATILDA centers on discovering genuine, quiet bliss within life’s subtle daily moments.
              </p>
              <p className="font-serif-italic italic text-lg text-[var(--accent-script)] pt-1">
                each piece serves as a simple invitation to cherish everything surrounding you today.
              </p>
            </div>

            <div className="pt-5 border-t border-[var(--border-main)]/40 flex items-center justify-end text-xs">
              <button
                type="button"
                onClick={scrollToTop}
                className="text-xs text-[var(--border-maroon)] hover:text-[var(--text-dominant)] font-semibold lowercase flex items-center gap-1.5 transition-all group cursor-pointer"
              >
                <span>back to top</span>
                <ArrowUp className="w-3.5 h-3.5 transition-transform group-hover:-translate-y-0.5" />
              </button>
            </div>
          </motion.div>
        </div>

        {/* Velvet-Noir & Crimson Bottom Store Entry Banner */}
        <div className="rounded-3xl bg-[var(--velvet-noir)] text-[#FAF6F0] p-8 sm:p-12 text-center space-y-6 border border-[#3B171E] shadow-lg relative overflow-hidden">
          <div className="relative z-10">
            <h3 className="text-3xl sm:text-5xl font-matilda font-normal lowercase tracking-tight text-[#FAF6F0]">
              explore the store
            </h3>
          </div>

          <div className="relative z-10 flex flex-wrap items-center justify-center gap-3.5 pt-1">
            <button
              type="button"
              onClick={() => openShop('women')}
              className="inline-flex items-center gap-2 px-7 py-3 rounded-full bg-[var(--border-maroon)] text-[#FAF6F0] text-xs font-semibold lowercase tracking-[0.08em] hover:bg-[#FAF6F0] hover:text-[var(--velvet-noir)] transition-all shadow-sm cursor-pointer"
            >
              <span>women's edit</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => openShop('men')}
              className="inline-flex items-center gap-2 px-7 py-3 rounded-full bg-transparent border border-[#FAF6F0]/35 text-[#FAF6F0] text-xs font-semibold lowercase tracking-[0.08em] hover:bg-[#FAF6F0] hover:text-[var(--velvet-noir)] transition-all cursor-pointer"
            >
              <span>men's edit</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
