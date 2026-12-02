/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from "react";

export interface Bar3DProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  gradId: string;
  sideColor: string;
  topColor: string;
  showShadow?: boolean;
  opacity?: number;
}

export const IsometricBar3DShape: React.FC<Bar3DProps> = ({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  gradId,
  sideColor,
  topColor,
  showShadow = false,
  opacity = 1,
}) => {
  if (!width || !height || height <= 0 || Number.isNaN(x) || Number.isNaN(y)) {
    return null;
  }
  const dx = Math.min(8, Math.max(4, Math.round(width * 0.22)));
  const dy = Math.min(6, Math.max(3, Math.round(dx * 0.72)));

  const frontPath = `M ${x},${y} L ${x + width},${y} L ${x + width},${y + height} L ${x},${y + height} Z`;
  const rightPath = `M ${x + width},${y} L ${x + width + dx},${y - dy} L ${x + width + dx},${y + height - dy} L ${x + width},${y + height} Z`;
  const topPath = `M ${x},${y} L ${x + dx},${y - dy} L ${x + width + dx},${y - dy} L ${x + width},${y} Z`;

  return (
    <g opacity={opacity}>
      {showShadow && (
        <ellipse
          cx={x + width / 2 + dx * 0.5}
          cy={y + height + 2}
          rx={width * 0.56}
          ry={3.2}
          fill="rgba(15, 23, 42, 0.16)"
        />
      )}
      <path d={rightPath} fill={sideColor} />
      <path d={topPath} fill={topColor} />
      <path d={frontPath} fill={`url(#${gradId})`} />
      <line
        x1={x}
        y1={y}
        x2={x + width}
        y2={y}
        stroke="rgba(255,255,255,0.45)"
        strokeWidth={1}
      />
      <line
        x1={x + 0.5}
        y1={y}
        x2={x + 0.5}
        y2={y + height}
        stroke="rgba(255,255,255,0.2)"
        strokeWidth={1}
      />
    </g>
  );
};

export const HorizontalBar3DShape: React.FC<Bar3DProps> = ({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  gradId,
  sideColor,
  topColor,
}) => {
  if (!width || !height || width <= 0 || Number.isNaN(x) || Number.isNaN(y)) {
    return null;
  }
  const dx = 6;
  const dy = Math.min(5, Math.max(3, Math.round(height * 0.24)));

  const frontPath = `M ${x},${y} L ${x + width},${y} L ${x + width},${y + height} L ${x},${y + height} Z`;
  const topPath = `M ${x},${y} L ${x + dx},${y - dy} L ${x + width + dx},${y - dy} L ${x + width},${y} Z`;
  const rightPath = `M ${x + width},${y} L ${x + width + dx},${y - dy} L ${x + width + dx},${y + height - dy} L ${x + width},${y + height} Z`;

  return (
    <g>
      <path d={topPath} fill={topColor} />
      <path d={rightPath} fill={sideColor} />
      <path d={frontPath} fill={`url(#${gradId})`} />
      <line
        x1={x}
        y1={y}
        x2={x + width}
        y2={y}
        stroke="rgba(255,255,255,0.35)"
        strokeWidth={1}
      />
    </g>
  );
};
