import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useCollection } from '../context/CollectionContext';

export const Footer: React.FC = () => {
  const { openBrand, openShop, setIsSayHelloOpen } = useCollection();
  const location = useLocation();
  const navigate = useNavigate();

  const handleHomeTop = () => {
    if (location.pathname !== '/') {
      navigate('/');
    }
    openBrand();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleStory = () => {
    if (location.pathname !== '/') {
      navigate('/');
      setTimeout(() => {
        openBrand();
        setTimeout(() => document.getElementById('about-us')?.scrollIntoView({ behavior: 'smooth' }), 150);
      }, 100);
      return;
    }
    openBrand();
    setTimeout(() => document.getElementById('about-us')?.scrollIntoView({ behavior: 'smooth' }), 150);
  };

  return (
    <footer className="relative z-10 w-full bg-transparent text-[var(--text-primary)] pt-8 pb-8">
      <div className="max-w-[1440px] mx-auto px-5 sm:px-10 lg:px-14">
        <div className="pt-6 border-t border-[var(--border-main)]/35 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={handleHomeTop}
              className="font-matilda text-2xl sm:text-[26px] font-normal lowercase tracking-tight text-[var(--border-maroon)] hover:opacity-80 transition-opacity cursor-pointer whitespace-nowrap shrink-0 leading-none"
            >
              matilda.
            </button>
            <span className="hidden sm:inline-block w-px h-4 bg-[var(--border-main)]/40" aria-hidden="true" />
            <span className="text-xs text-[var(--text-muted)] lowercase">
              © 2026 Duha Ajaz Pandith
            </span>
          </div>

          <nav
            aria-label="Footer navigation"
            className="flex items-center gap-5 sm:gap-6 text-xs font-medium lowercase tracking-[0.06em] text-[var(--text-muted)]"
          >
            <button
              type="button"
              onClick={() => {
                if (location.pathname !== '/') navigate('/');
                openShop('women');
              }}
              className="hover:text-[var(--border-maroon)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              women
            </button>
            <button
              type="button"
              onClick={() => {
                if (location.pathname !== '/') navigate('/');
                openShop('men');
              }}
              className="hover:text-[var(--border-maroon)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              men
            </button>
            <button
              type="button"
              onClick={handleStory}
              className="hover:text-[var(--border-maroon)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              story
            </button>
            <button
              type="button"
              onClick={() => setIsSayHelloOpen(true)}
              className="hover:text-[var(--border-maroon)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              contact
            </button>
          </nav>
        </div>
      </div>
    </footer>
  );
};
