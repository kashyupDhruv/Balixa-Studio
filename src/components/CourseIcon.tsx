import React from 'react';
import {
  BookOpen,
  Box,
  Brain,
  Code2,
  Cpu,
  Film,
  Globe,
  Layers,
  Layout,
  Shield,
  Terminal,
} from 'lucide-react';

export const COURSE_ICON_OPTIONS: Array<{ key: string; label: string }> = [
  { key: 'code', label: 'Code' },
  { key: 'cpu', label: 'Programming / Logic' },
  { key: 'layout', label: 'Web Design' },
  { key: 'globe', label: 'Web Development' },
  { key: 'layers', label: 'Full Stack' },
  { key: 'brain', label: 'Artificial Intelligence' },
  { key: 'shield', label: 'Cyber Security' },
  { key: 'film', label: 'Video Editing' },
  { key: 'box', label: '3D Animation' },
  { key: 'book', label: 'Office / Diploma' },
  { key: 'terminal', label: 'Systems / CLI' },
];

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
    case 'book':
      return <BookOpen className={className} aria-hidden="true" />;
    case 'terminal':
      return <Terminal className={className} aria-hidden="true" />;
    default:
      return <Code2 className={className} aria-hidden="true" />;
  }
};
