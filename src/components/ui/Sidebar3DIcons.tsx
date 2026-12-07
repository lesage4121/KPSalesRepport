/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";

interface Icon3DProps {
  active?: boolean;
  className?: string;
}

/**
 * Aesthetic 3D bevelled toggle icon for folding/unfolding the sidebar
 */
export const SidebarToggle3DIcon: React.FC<{
  collapsed: boolean;
  className?: string;
}> = ({ collapsed, className = "w-5 h-5" }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    {/* 3D Depth Shadow Layer */}
    <rect
      x="3"
      y="4.5"
      width="18"
      height="16"
      rx="4.5"
      fill="#1F1209"
      fillOpacity="0.6"
    />
    {/* 3D Main Bevel Plate */}
    <rect
      x="3"
      y="3.5"
      width="18"
      height="16"
      rx="4.5"
      fill="url(#togglePlateGrad)"
      stroke="#F7BA42"
      strokeOpacity="0.65"
      strokeWidth="1.2"
    />
    {/* Left Sidebar Rail Accent */}
    <rect
      x="4.5"
      y="5"
      width="4.5"
      height="13"
      rx="2"
      fill="#F7BA42"
      fillOpacity="0.9"
    />
    {/* Top Specular Gloss */}
    <path
      d="M5.5 4.8H18.5"
      stroke="#FFF7E6"
      strokeOpacity="0.45"
      strokeWidth="1"
      strokeLinecap="round"
    />
    {/* Directional Dual-Chevron Arrow */}
    {collapsed ? (
      <>
        <path
          d="M12.2 8.5L15.4 11.5L12.2 14.5"
          stroke="#FAF7F2"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M15.8 9L18.2 11.5L15.8 14"
          stroke="#F7BA42"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    ) : (
      <>
        <path
          d="M17.2 8.5L14 11.5L17.2 14.5"
          stroke="#FAF7F2"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M13.6 9L11.2 11.5L13.6 14"
          stroke="#F7BA42"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    )}
    <defs>
      <linearGradient
        id="togglePlateGrad"
        x1="3"
        y1="3.5"
        x2="21"
        y2="19.5"
        gradientUnits="userSpaceOnUse"
      >
        <stop stopColor="#6E3B1D" />
        <stop offset="1" stopColor="#3B1E0D" />
      </linearGradient>
    </defs>
  </svg>
);

/**
 * 3D Isometric Analytics Bars Icon for Dashboard
 */
export const Dashboard3DIcon: React.FC<Icon3DProps> = ({
  active = false,
  className = "w-5 h-5",
}) => {
  const baseFill = active ? "#321B0A" : "#6E3B1D";
  const bar1Front = active ? "#4C2812" : "#E89C1D";
  const bar1Top = active ? "#7A421D" : "#FDE68A";
  const bar2Front = active ? "#1F1209" : "#F7BA42";
  const bar2Top = active ? "#5C351B" : "#FFFBEB";
  const bar3Front = active ? "#321B0A" : "#D97706";
  const bar3Top = active ? "#6E472B" : "#FCD34D";

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* 3D Isometric Platform Base */}
      <path
        d="M3 17.2L12 21.5L21 17.2L12 13L3 17.2Z"
        fill={baseFill}
        fillOpacity={active ? "0.28" : "0.75"}
      />
      {/* Bar 1 (Left, medium) */}
      <path d="M5.2 11.2L7.7 10L10.2 11.2L7.7 12.4L5.2 11.2Z" fill={bar1Top} />
      <path d="M5.2 11.2L7.7 12.4V17.4L5.2 16.2V11.2Z" fill={bar1Front} />
      <path
        d="M10.2 11.2L7.7 12.4V17.4L10.2 16.2V11.2Z"
        fill={bar1Front}
        fillOpacity="0.72"
      />
      {/* Bar 2 (Center, tallest) */}
      <path d="M9.5 5.6L12 4.4L14.5 5.6L12 6.8L9.5 5.6Z" fill={bar2Top} />
      <path d="M9.5 5.6L12 6.8V19L9.5 17.8V5.6Z" fill={bar2Front} />
      <path
        d="M14.5 5.6L12 6.8V19L14.5 17.8V5.6Z"
        fill={bar2Front}
        fillOpacity="0.75"
      />
      {/* Bar 3 (Right, elevated) */}
      <path d="M13.8 8.8L16.3 7.6L18.8 8.8L16.3 10L13.8 8.8Z" fill={bar3Top} />
      <path d="M13.8 8.8L16.3 10V17.4L13.8 16.2V8.8Z" fill={bar3Front} />
      <path
        d="M18.8 8.8L16.3 10V17.4L18.8 16.2V8.8Z"
        fill={bar3Front}
        fillOpacity="0.72"
      />
    </svg>
  );
};

/**
 * 3D Bevelled Flight Calendar & Plane Icon for Flight Schedule
 */
export const Schedule3DIcon: React.FC<Icon3DProps> = ({
  active = false,
  className = "w-5 h-5",
}) => {
  const cardShadow = active ? "#1F1209" : "#140B05";
  const cardBody = active ? "#FFF7E6" : "#4C2812";
  const headerColor = active ? "#321B0A" : "#E89C1D";
  const planeColor = active ? "#4C2812" : "#F7BA42";
  const ringColor = active ? "#1F1209" : "#FAF7F2";

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* 3D Extruded Back Depth */}
      <rect
        x="4.5"
        y="6"
        width="16.5"
        height="15.5"
        rx="4"
        fill={cardShadow}
        fillOpacity={active ? "0.35" : "0.75"}
      />
      {/* 3D Card Body */}
      <rect
        x="3"
        y="4.5"
        width="16.5"
        height="15.5"
        rx="4"
        fill={cardBody}
        stroke={active ? "#321B0A" : "#F7BA42"}
        strokeOpacity={active ? "0.8" : "0.55"}
        strokeWidth="1.1"
      />
      {/* Calendar Header Band */}
      <path
        d="M3 8.5C3 6.29086 4.79086 4.5 7 4.5H15.5C17.7091 4.5 19.5 6.29086 19.5 8.5V9.5H3V8.5Z"
        fill={headerColor}
      />
      {/* 3D Binding Pins */}
      <rect x="6.5" y="2.5" width="2" height="3.6" rx="1" fill={ringColor} />
      <rect x="14" y="2.5" width="2" height="3.6" rx="1" fill={ringColor} />
      {/* 3D Plane Silhouette inside Calendar */}
      <path
        d="M15.8 13.8L12.7 13.8L10.8 11.2H9.6L10.6 13.8H8.1L7.2 12.6H6.3L6.9 14.5L6.3 16.4H7.2L8.1 15.2H10.6L9.6 17.8H10.8L12.7 15.2H15.8C16.3 15.2 16.7 14.9 16.7 14.5C16.7 14.1 16.3 13.8 15.8 13.8Z"
        fill={planeColor}
      />
    </svg>
  );
};

/**
 * 3D Stacked Manifest Layers Icon for Flights Manifest
 */
export const Manifest3DIcon: React.FC<Icon3DProps> = ({
  active = false,
  className = "w-5 h-5",
}) => {
  const bottomLayer = active ? "#321B0A" : "#8C5214";
  const midLayer = active ? "#4C2812" : "#E89C1D";
  const topLayer = active ? "#FFF7E6" : "#F7BA42";
  const topStroke = active ? "#321B0A" : "#FFFBEB";

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Bottom 3D Perspective Layer */}
      <path
        d="M4 16.2L12 20L20 16.2L12 12.4L4 16.2Z"
        fill={bottomLayer}
        fillOpacity={active ? "0.55" : "0.95"}
      />
      {/* Middle 3D Perspective Layer */}
      <path
        d="M4 12.1L12 15.9L20 12.1L12 8.3L4 12.1Z"
        fill={midLayer}
        fillOpacity={active ? "0.8" : "0.95"}
      />
      {/* Top Glossy 3D Perspective Layer */}
      <path
        d="M4 7.8L12 11.6L20 7.8L12 4L4 7.8Z"
        fill={topLayer}
        stroke={topStroke}
        strokeOpacity="0.65"
        strokeWidth="1"
        strokeLinejoin="round"
      />
    </svg>
  );
};

/**
 * 3D Bevelled Portal/Home Return Icon for Main Menu
 */
export const MainMenu3DIcon: React.FC<{ className?: string }> = ({
  className = "w-5 h-5",
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    {/* 3D Extruded Shadow */}
    <rect
      x="4.5"
      y="4.5"
      width="16.5"
      height="16.5"
      rx="4.5"
      fill="#140B05"
      fillOpacity="0.6"
    />
    {/* 3D Bevel Tile */}
    <rect
      x="3"
      y="3"
      width="16.5"
      height="16.5"
      rx="4.5"
      fill="#4C2812"
      stroke="#E89C1D"
      strokeOpacity="0.55"
      strokeWidth="1.1"
    />
    {/* Specular Top Edge */}
    <path
      d="M6 4.4H16.5"
      stroke="#FFF7E6"
      strokeOpacity="0.35"
      strokeWidth="1"
      strokeLinecap="round"
    />
    {/* Return Arrow */}
    <path
      d="M13.5 7.5L9.2 11.25L13.5 15"
      stroke="#F7BA42"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * 3D Bevelled Credit Card / EMD Document Icon for EMD Management
 */
export const EmdManagement3DIcon: React.FC<Icon3DProps> = ({
  active = false,
  className = "w-6 h-6",
}) => {
  const shadowColor = active ? "#1F1209" : "#140B05";
  const cardBody = active ? "#FFF7E6" : "#4C2812";
  const chipColor = active ? "#E89C1D" : "#F7BA42";
  const stripeColor = active ? "#321B0A" : "#1F1209";

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* 3D Depth Shadow */}
      <rect
        x="3.5"
        y="5.5"
        width="17"
        height="13"
        rx="2.5"
        fill={shadowColor}
        fillOpacity={active ? "0.35" : "0.75"}
      />
      {/* Main Card Body */}
      <rect
        x="2.5"
        y="4"
        width="17"
        height="13"
        rx="2.5"
        fill={cardBody}
        stroke={active ? "#321B0A" : "#F7BA42"}
        strokeOpacity={active ? "0.8" : "0.6"}
        strokeWidth="1.1"
      />
      {/* Magnetic Stripe / Bar */}
      <rect x="2.5" y="6.5" width="17" height="2.5" fill={stripeColor} />
      {/* EMV Chip */}
      <rect x="5.5" y="11" width="3.5" height="2.5" rx="0.5" fill={chipColor} />
      {/* Specular Gloss */}
      <path
        d="M4 4.8H18"
        stroke="#FFF7E6"
        strokeOpacity="0.4"
        strokeWidth="1"
        strokeLinecap="round"
      />
    </svg>
  );
};

/**
 * 3D Bevelled Luggage & Baggage Tag Icon for BAG & EXCESS
 */
export const BagExcess3DIcon: React.FC<Icon3DProps> = ({
  active = false,
  className = "w-6 h-6",
}) => {
  const shadowColor = active ? "#1F1209" : "#140B05";
  const bodyFill = active ? "#FFF7E6" : "#4C2812";
  const accentFill = active ? "#321B0A" : "#E89C1D";
  const tagFill = active ? "#4C2812" : "#F7BA42";

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* 3D Depth Shadow */}
      <rect
        x="5"
        y="7.5"
        width="15"
        height="13.5"
        rx="3"
        fill={shadowColor}
        fillOpacity={active ? "0.35" : "0.75"}
      />
      {/* Suitcase Top Handle */}
      <path
        d="M9 6.5V4.8C9 4.08203 9.58203 3.5 10.3 3.5H13.7C14.418 3.5 15 4.08203 15 4.8V6.5"
        stroke={active ? "#321B0A" : "#F7BA42"}
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      {/* Main Suitcase Body */}
      <rect
        x="4"
        y="6.2"
        width="15"
        height="13.5"
        rx="3"
        fill={bodyFill}
        stroke={active ? "#321B0A" : "#F7BA42"}
        strokeOpacity={active ? "0.85" : "0.6"}
        strokeWidth="1.1"
      />
      {/* Vertical Straps */}
      <rect x="7.3" y="6.2" width="2" height="13.5" fill={accentFill} fillOpacity="0.85" />
      <rect x="13.7" y="6.2" width="2" height="13.5" fill={accentFill} fillOpacity="0.85" />
      {/* 3D Priority Tag */}
      <path
        d="M15.5 11.2L20.5 13.8V18.5L15.5 15.9V11.2Z"
        fill={tagFill}
        stroke={active ? "#FFF7E6" : "#1F1209"}
        strokeWidth="0.8"
      />
    </svg>
  );
};

/**
 * 3D Bevelled Flight Ticket & Financial Revenue Icon for Ticket & Revenu
 */
export const TicketRevenue3DIcon: React.FC<Icon3DProps> = ({
  active = false,
  className = "w-6 h-6",
}) => {
  const shadowColor = active ? "#1F1209" : "#140B05";
  const bodyFill = active ? "#FFF7E6" : "#4C2812";
  const accentFill = active ? "#321B0A" : "#E89C1D";
  const coinFill = active ? "#4C2812" : "#F7BA42";

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* 3D Depth Shadow */}
      <rect
        x="3.5"
        y="6.2"
        width="17"
        height="12.5"
        rx="2.5"
        fill={shadowColor}
        fillOpacity={active ? "0.35" : "0.75"}
      />
      {/* Ticket Coupon Body */}
      <path
        d="M4.5 5H17.5C18.6046 5 19.5 5.89543 19.5 7V9.3C18.6716 9.3 18 9.97157 18 10.8C18 11.6284 18.6716 12.3 19.5 12.3V15C19.5 16.1046 18.6046 17 17.5 17H4.5C3.39543 17 2.5 16.1046 2.5 15V12.3C3.32843 12.3 4 11.6284 4 10.8C4 9.97157 3.32843 9.3 2.5 9.3V7C2.5 5.89543 3.39543 5 4.5 5Z"
        fill={bodyFill}
        stroke={active ? "#321B0A" : "#F7BA42"}
        strokeOpacity={active ? "0.85" : "0.65"}
        strokeWidth="1.1"
      />
      {/* Perforation Stub Line */}
      <path
        d="M14.2 6.8V15.2"
        stroke={accentFill}
        strokeWidth="1.2"
        strokeDasharray="1.8 1.6"
        strokeLinecap="round"
      />
      {/* Boarding Coupon Lines */}
      <rect x="5.5" y="8" width="6.5" height="1.5" rx="0.75" fill={accentFill} />
      <rect x="5.5" y="11" width="4.5" height="1.4" rx="0.7" fill={accentFill} fillOpacity="0.75" />
      {/* 3D Gold Revenue Coin Badge */}
      <circle
        cx="17.5"
        cy="15.8"
        r="4.2"
        fill={coinFill}
        stroke={active ? "#FFF7E6" : "#1F1209"}
        strokeWidth="1"
      />
      <path
        d="M17.5 13.7V17.9M16.1 15.1H18.4C18.8 15.1 19.1 15.4 19.1 15.8C19.1 16.2 18.8 16.5 18.4 16.5H16.6C16.2 16.5 15.9 16.8 15.9 17.2"
        stroke={active ? "#FFF7E6" : "#1F1209"}
        strokeWidth="1.05"
        strokeLinecap="round"
      />
    </svg>
  );
};

/**
 * 3D Bevelled Agent Badge / Directory Icon for Agents
 */
export const Agents3DIcon: React.FC<Icon3DProps> = ({
  active = false,
  className = "w-6 h-6",
}) => {
  const shadowColor = active ? "#1F1209" : "#140B05";
  const plateBody = active ? "#FFF7E6" : "#4C2812";
  const headFill = active ? "#321B0A" : "#F7BA42";
  const bodyFill = active ? "#4C2812" : "#E89C1D";
  const badgeFill = active ? "#E89C1D" : "#FFFBEB";

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* 3D Depth Shadow */}
      <rect
        x="4"
        y="5.2"
        width="17"
        height="15.5"
        rx="3.5"
        fill={shadowColor}
        fillOpacity={active ? "0.35" : "0.75"}
      />
      {/* Main 3D ID Card Plate */}
      <rect
        x="2.8"
        y="3.8"
        width="17"
        height="15.5"
        rx="3.5"
        fill={plateBody}
        stroke={active ? "#321B0A" : "#F7BA42"}
        strokeOpacity={active ? "0.85" : "0.65"}
        strokeWidth="1.1"
      />
      {/* Top Specular Gloss */}
      <path
        d="M5 4.9H17.5"
        stroke="#FFF7E6"
        strokeOpacity="0.45"
        strokeWidth="1"
        strokeLinecap="round"
      />
      {/* Primary Agent Silhouette */}
      <circle cx="9.6" cy="9.6" r="2.3" fill={headFill} />
      <path
        d="M5.6 15.8C5.6 13.8118 7.39086 12.2 9.6 12.2C11.8091 12.2 13.6 13.8118 13.6 15.8V16.4H5.6V15.8Z"
        fill={bodyFill}
      />
      {/* Secondary Agent Badge Silhouette */}
      <circle cx="15" cy="9.8" r="1.5" fill={badgeFill} fillOpacity="0.9" />
      <path
        d="M14.2 15.6H17.4V15.1C17.4 13.8 16.3 12.8 14.9 12.8C14.3 12.8 13.8 12.95 13.4 13.2"
        stroke={badgeFill}
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
};

/**
 * 3D Bevelled Insurance Shield & Protection Emblem for Refund Protect
 */
export const RefundProtect3DIcon: React.FC<Icon3DProps> = ({
  active = false,
  className = "w-6 h-6",
}) => {
  const shadowColor = active ? "#1F1209" : "#140B05";
  const shieldFill = active ? "#FFF7E6" : "#4C2812";
  const shieldBorder = active ? "#321B0A" : "#F7BA42";
  const innerAccent = active ? "#E89C1D" : "#E89C1D";
  const checkColor = active ? "#1F1209" : "#FFF7E6";

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* 3D Depth Shadow */}
      <path
        d="M12.7 3.6L19.5 6.4V11.8C19.5 16.4 16.4 19.9 12.7 21.5C9 19.9 5.9 16.4 5.9 11.8V6.4L12.7 3.6Z"
        fill={shadowColor}
        fillOpacity={active ? "0.35" : "0.75"}
      />
      {/* Main Shield Body */}
      <path
        d="M11.6 2.5L18.4 5.3V10.7C18.4 15.3 15.3 18.8 11.6 20.4C7.9 18.8 4.8 15.3 4.8 10.7V5.3L11.6 2.5Z"
        fill={shieldFill}
        stroke={shieldBorder}
        strokeOpacity={active ? "0.85" : "0.7"}
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {/* Protective Insurance Umbrella Canopy Accent */}
      <path
        d="M7.6 10.2C7.6 8.1 9.4 6.5 11.6 6.5C13.8 6.5 15.6 8.1 15.6 10.2H7.6Z"
        fill={innerAccent}
      />
      {/* Verified Checkmark */}
      <path
        d="M9.1 13.4L10.9 15.2L14.5 11.6"
        stroke={checkColor}
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

/**
 * 3D Bevelled Hub Connections Network Routing Icon for Hub Connections
 */
export const HubConnections3DIcon: React.FC<Icon3DProps> = ({
  active = false,
  className = "w-6 h-6",
}) => {
  const shadowColor = active ? "#1F1209" : "#140B05";
  const plateBody = active ? "#FFF7E6" : "#4C2812";
  const nodeColor = active ? "#321B0A" : "#F7BA42";
  const linkColor = active ? "#4C2812" : "#E89C1D";
  const hubCore = active ? "#E89C1D" : "#FFFBEB";

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* 3D Depth Shadow */}
      <rect
        x="4"
        y="5.2"
        width="17"
        height="15.5"
        rx="3.8"
        fill={shadowColor}
        fillOpacity={active ? "0.35" : "0.75"}
      />
      {/* Main 3D Plate */}
      <rect
        x="2.8"
        y="3.8"
        width="17"
        height="15.5"
        rx="3.8"
        fill={plateBody}
        stroke={active ? "#321B0A" : "#F7BA42"}
        strokeOpacity={active ? "0.85" : "0.65"}
        strokeWidth="1.1"
      />
      {/* Hub-and-Spoke Connection Paths */}
      <path
        d="M6.8 8.2L11.3 11.5L16 8.2M6.8 14.8L11.3 11.5L16 14.8"
        stroke={linkColor}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Outer Spoke Stations */}
      <circle cx="6.8" cy="8.2" r="1.6" fill={nodeColor} />
      <circle cx="16" cy="8.2" r="1.6" fill={nodeColor} />
      <circle cx="6.8" cy="14.8" r="1.6" fill={nodeColor} />
      <circle cx="16" cy="14.8" r="1.6" fill={nodeColor} />
      {/* Central Hub Core */}
      <circle
        cx="11.3"
        cy="11.5"
        r="2.4"
        fill={hubCore}
        stroke={nodeColor}
        strokeWidth="1.2"
      />
    </svg>
  );
};
