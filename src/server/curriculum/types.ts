import type {
  AssessmentQuestion,
  NotebookChapterData,
  RoadmapStageKey,
} from '../../shared/types';

export interface CourseCurriculumBundle {
  slug: string;
  title: string;
  short_description: string;
  full_description: string;
  intro_markdown: string;
  prerequisites: string[];
  learning_objectives: string[];
  syllabus_summary: string;
  career_outlook: {
    disclaimer: string;
    roles: string[];
    skills_summary: string;
  };
  icon_key: string;
  sort_order: number;
  modules: Array<{
    title: string;
    description: string;
    lessons: Array<{
      title: string;
      summary: string;
      content_markdown: string;
      practical_exercise: string;
      code_example: string;
      code_language: string;
      diagram_svg: string;
      assignment_prompt: string;
      duration_minutes: number;
      quiz: Array<{
        id: string;
        question: string;
        options: string[];
        correctIndex: number;
        topicTag?: string;
        explanation?: string;
      }>;
    }>;
  }>;
  notes: Array<{
    title: string;
    description: string;
    scope: 'lesson' | 'module' | 'course';
    is_paid: number;
    price_inr: number;
    content_markdown: string;
    notebook_data: NotebookChapterData;
  }>;
  roadmapStages: Array<{
    stage_key: RoadmapStageKey;
    title: string;
    description: string;
    estimated_hours: number;
    topics: string[];
    required_skills: string[];
    practical_tasks: string[];
    milestone_checkpoints: string[];
    required_lesson_indices: number[];
    min_assessment_score: number;
    linked_project_title: string | null;
    next_action_label: string;
  }>;
  exercises: Array<{
    title: string;
    difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
    sandbox_type: 'web' | 'javascript' | 'checklist';
    instructions_markdown: string;
    steps: string[];
    starter_code: string;
    solution_code: string;
    challenge_prompt: string;
  }>;
  assessments: Array<{
    title: string;
    assessment_type: 'chapter_quiz' | 'module_test' | 'final_exam' | 'practical_assignment';
    description: string;
    passing_score: number;
    max_attempts: number;
    questions: AssessmentQuestion[];
  }>;
  projectBriefs: Array<{
    title: string;
    level: 'Beginner' | 'Intermediate' | 'Advanced' | 'Portfolio' | 'Real-World';
    objective: string;
    skills: string[];
    tools: string[];
    milestones: string[];
    expected_output: string;
    grading_criteria: string[];
    estimated_hours: number;
  }>;
  resources: Array<{
    title: string;
    resource_type:
      | 'cheat_sheet'
      | 'formula_sheet'
      | 'revision_guide'
      | 'syntax_reference'
      | 'code_snippet'
      | 'template'
      | 'dataset'
      | 'official_doc';
    summary: string;
    content_markdown: string;
    external_url: string | null;
  }>;
  glossary: Array<{
    term: string;
    definition: string;
    hinglish_note: string;
    example_usage: string;
  }>;
  careerGuide: {
    title: string;
    content_markdown: string;
    qa_items: Array<{ question: string; guidance: string }>;
  };
}
