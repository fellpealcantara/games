import type { Transition, Variants } from 'motion/react';

// Snappy, tactile springs for switches, pills, and buttons (GPU-composited only)
export const SPRING_SNAPPY: Transition = {
  type: 'spring',
  stiffness: 460,
  damping: 32,
  mass: 0.8,
};

export const SPRING_GENTLE: Transition = {
  type: 'spring',
  stiffness: 320,
  damping: 30,
  mass: 0.9,
};

export const EASE_OUT_EXPO: [number, number, number, number] = [0.22, 1, 0.36, 1];

export const SCREEN_TRANSITION: Transition = {
  duration: 0.22,
  ease: EASE_OUT_EXPO,
};

export const SCREEN_VARIANTS: Variants = {
  initial: { opacity: 0, y: 10 },
  animate: { opacity: 1, y: 0, transition: SCREEN_TRANSITION },
  exit: { opacity: 0, y: -8, transition: { duration: 0.14, ease: EASE_OUT_EXPO } },
};

export const MODAL_BACKDROP_VARIANTS: Variants = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.18 } },
  exit: { opacity: 0, transition: { duration: 0.15 } },
};

export const MODAL_PANEL_VARIANTS: Variants = {
  initial: { opacity: 0, scale: 0.96, y: 14 },
  animate: { opacity: 1, scale: 1, y: 0, transition: { duration: 0.24, ease: EASE_OUT_EXPO } },
  exit: { opacity: 0, scale: 0.97, y: 10, transition: { duration: 0.15, ease: EASE_OUT_EXPO } },
};

export const POPOVER_VARIANTS: Variants = {
  initial: { opacity: 0, scale: 0.95, y: -6 },
  animate: { opacity: 1, scale: 1, y: 0, transition: { duration: 0.16, ease: EASE_OUT_EXPO } },
  exit: { opacity: 0, scale: 0.96, y: -4, transition: { duration: 0.12 } },
};

export const DRAWER_RIGHT_VARIANTS: Variants = {
  initial: { x: '100%', opacity: 0.8 },
  animate: { x: 0, opacity: 1, transition: SPRING_GENTLE },
  exit: { x: '100%', opacity: 0.6, transition: { duration: 0.18, ease: EASE_OUT_EXPO } },
};

export const TAP_BUTTON = { scale: 0.95 };
export const HOVER_BUTTON = { scale: 1.03 };
export const CARD_HOVER = { y: -4, transition: { duration: 0.18, ease: EASE_OUT_EXPO } };
