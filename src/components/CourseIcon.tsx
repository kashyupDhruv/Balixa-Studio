import React from 'react';
import {
  Box,
  Brain,
  Code2,
  Cpu,
  Film,
  Globe,
  Layers,
  Layout,
  Shield,
} from 'lucide-react';

export const CourseIcon: React.FC<{ iconKey: string; className?: string }> = ({
  iconKey,
  className = 'w-5 h-5',
}) => {
  switch (iconKey) {
    case 'cpu':
      return <Cpu className={className} aria-hidden="true" />;
    case 'layout':
      return <Layout className={className} aria-hidden="true" />;
    case 'globe':
      return <Globe className={className} aria-hidden="true" />;
    case 'layers':
      return <Layers className={className} aria-hidden="true" />;
    case 'brain':
      return <Brain className={className} aria-hidden="true" />;
    case 'shield':
      return <Shield className={className} aria-hidden="true" />;
    case 'film':
      return <Film className={className} aria-hidden="true" />;
    case 'box':
      return <Box className={className} aria-hidden="true" />;
    default:
      return <Code2 className={className} aria-hidden="true" />;
  }
};
