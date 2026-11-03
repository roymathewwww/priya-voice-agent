'use client';

import { motion } from 'framer-motion';
import { EASE_OUT } from '@/components/ui/motion';

/**
 * Page-level wrapper. The persistent chrome (sidebar, topbar, auth and
 * role guard) lives in <AppShell> at the root layout, so this only adds
 * the page-enter transition — pages keep using <DashboardLayout> as before.
 */
export default function DashboardLayout({ children }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: EASE_OUT }}
    >
      {children}
    </motion.div>
  );
}
