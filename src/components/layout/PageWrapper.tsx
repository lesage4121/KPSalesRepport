import React from "react";
import { motion } from "motion/react";
import { PageLoader } from "../ui/PageLoader";

interface PageWrapperProps {
  children: React.ReactNode;
  className?: string;
  isLoading?: boolean;
  loadingLabel?: string;
}

export const PageWrapper: React.FC<PageWrapperProps> = ({
  children,
  className = "",
  isLoading = false,
  loadingLabel,
}) => {
  if (isLoading) {
    return (
      <div className={className}>
        <PageLoader variant="contained" label={loadingLabel} />
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0.96, y: 4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.16, ease: "easeOut" }}
      className={className}
    >
      {children}
    </motion.div>
  );
};
