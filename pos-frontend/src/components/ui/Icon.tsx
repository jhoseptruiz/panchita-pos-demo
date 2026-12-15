import React from 'react';

interface IconProps {
  icon: React.ElementType<any>;
  className?: string;
  size?: number | string;
}

export const Icon: React.FC<IconProps> = ({ icon: IconComponent, className, size }) => (
  <IconComponent size={size} className={`inline-block ${size ? '' : 'w-5 h-5'} ${className || ''}`} />
);
