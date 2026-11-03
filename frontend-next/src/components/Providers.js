'use client';

import { MotionConfig } from 'framer-motion';
import { FeedbackProvider } from '@/components/ui';

/** Client-side providers: honour reduced-motion and expose toasts/confirm. */
export default function Providers({ children }) {
  return (
    <MotionConfig reducedMotion="user">
      <FeedbackProvider>{children}</FeedbackProvider>
    </MotionConfig>
  );
}
