import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { useCollection } from '../context/CollectionContext';
import { X, Send } from 'lucide-react';

export const SayHelloModal: React.FC = () => {
  const { isSayHelloOpen, setIsSayHelloOpen } = useCollection();
  const [submitted, setSubmitted] = useState<boolean>(false);
  const [form, setForm] = useState({ name: '', email: '', message: '' });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.email || !form.message) return;
    setSubmitted(true);
  };

  return (
    <AnimatePresence>
      {isSayHelloOpen && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setIsSayHelloOpen(false)}
            className="absolute inset-0 bg-[#12090B]/55 backdrop-blur-xs"
          />

          <motion.div
            initial={{ scale: 0.95, opacity: 0, y: 10 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.95, opacity: 0, y: 10 }}
            className="relative z-10 w-full max-w-lg bg-[var(--bg-primary)] text-[var(--text-primary)] border border-[var(--border-main)]/50 rounded-3xl p-6 sm:p-8 shadow-2xl"
          >
            <div className="flex justify-between items-start border-b border-[var(--border-main)]/40 pb-4 mb-6 text-xs">
              <div>
                <span className="text-[var(--accent-script)] lowercase tracking-wider block font-serif-italic text-base font-medium">
                  contact & inquiries
                </span>
                <h3 className="font-matilda text-3xl lowercase font-normal text-[var(--text-dominant)] mt-1">
                  say hello
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsSayHelloOpen(false);
                  setSubmitted(false);
                }}
                className="w-9 h-9 rounded-full border border-[var(--border-main)]/60 bg-[var(--card-bg)] flex items-center justify-center text-[var(--text-dominant)] hover:bg-[var(--border-maroon)] hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {submitted ? (
              <div className="text-center py-8 space-y-5 text-xs">
                <p className="font-serif-italic italic text-3xl text-[var(--accent-script)]">
                  we got your message.
                </p>
                <p className="border-y border-[var(--border-main)]/40 py-4 text-sm text-[var(--text-muted)] lowercase">
                  we&apos;ll reply directly to{' '}
                  <strong className="text-[var(--text-dominant)]">{form.email}</strong> within 24 hours. thanks for reaching out.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setIsSayHelloOpen(false);
                    setSubmitted(false);
                  }}
                  className="bg-[var(--border-maroon)] text-white px-8 py-3 rounded-full lowercase hover:bg-[var(--velvet-noir)] transition-colors font-semibold text-xs shadow-sm cursor-pointer"
                >
                  return to store
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4 text-xs">
                <div>
                  <label className="block mb-1.5 font-semibold lowercase tracking-wider text-[var(--text-dominant)]">
                    your name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. matilda"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full bg-[var(--card-bg)] border border-[var(--border-main)]/50 rounded-2xl px-4 py-3 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-maroon)]"
                  />
                </div>

                <div>
                  <label className="block mb-1.5 font-semibold lowercase tracking-wider text-[var(--text-dominant)]">
                    your email
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="you@domain.com"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full bg-[var(--card-bg)] border border-[var(--border-main)]/50 rounded-2xl px-4 py-3 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-maroon)]"
                  />
                </div>

                <div>
                  <label className="block mb-1.5 font-semibold lowercase tracking-wider text-[var(--text-dominant)]">
                    message or inquiry
                  </label>
                  <textarea
                    rows={4}
                    required
                    placeholder="ask about sizing, custom orders, or just say hello."
                    value={form.message}
                    onChange={(e) => setForm({ ...form, message: e.target.value })}
                    className="w-full bg-[var(--card-bg)] border border-[var(--border-main)]/50 rounded-2xl px-4 py-3 text-sm text-[var(--text-primary)] focus:outline-none focus:border-[var(--border-maroon)]"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full py-3.5 rounded-full bg-[var(--border-maroon)] text-white font-semibold lowercase hover:bg-[var(--velvet-noir)] transition-colors text-xs tracking-wider flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                >
                  <Send className="w-4 h-4" />
                  <span>send note</span>
                </button>
              </form>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
