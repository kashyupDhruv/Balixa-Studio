export type UserRole = 'student' | 'admin';

export type ProjectStatus =
  | 'draft'
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'changes_requested';

export type PaymentStatus = 'pending' | 'approved' | 'rejected';

export type NoteScope = 'lesson' | 'module' | 'course';

export type AccountStatus = 'active' | 'inactive';

export type PublishStatus = 'draft' | 'scheduled' | 'published' | 'archived';

export type CmsEntityType =
  | 'course'
  | 'module'
  | 'lesson'
  | 'note'
  | 'roadmap_stage'
  | 'assessment'
  | 'exercise'
  | 'project_brief'
  | 'resource';

export interface ContentVersionItem {
  id: number;
  entity_type: CmsEntityType;
  entity_id: number;
  course_id: number;
  version_number: number;
  publish_status: PublishStatus;
  title: string;
  snapshot: Record<string, unknown>;
  change_summary: string;
  created_by: string;
  published_by: string | null;
  published_at: string | null;
  created_at: string;
}

export interface LessonAttachmentItem {
  id: number;
  lesson_id: number;
  course_id: number;
  file_name: string;
  mime_type: string;
  file_size: number;
  attachment_kind: 'pdf' | 'image' | 'video' | 'document';
  created_at: string;
}

export interface AnnouncementItem {
  id: number;
  title: string;
  message: string;
  badge_label: 'ANNOUNCEMENT' | 'EXAM' | 'NEW' | 'UPDATED' | 'RESULT';
  audience_type: 'all' | 'course' | 'module' | 'students';
  course_id: number | null;
  course_title?: string | null;
  module_id: number | null;
  module_title?: string | null;
  target_student_ids: number[];
  status: 'draft' | 'published' | 'archived';
  created_by: string;
  published_by: string | null;
  published_at: string | null;
  created_at: string;
}

export type RoadmapStageKey =
  | 'BEGINNER'
  | 'FOUNDATION'
  | 'INTERMEDIATE'
  | 'ADVANCED'
  | 'PROFESSIONAL'
  | 'PROJECTS'
  | 'CAREER_READY';

export interface PublicCourseSectionsConfig {
  show_overview: boolean;
  show_roadmap: boolean;
  show_syllabus: boolean;
  show_objectives: boolean;
  show_skills: boolean;
  show_prerequisites: boolean;
  show_tools: boolean;
  show_projects: boolean;
  show_duration: boolean;
  show_career: boolean;
}

export interface CourseItem {
  id: number;
  slug: string;
  title: string;
  short_description: string;
  full_description: string;
  intro_markdown?: string;
  prerequisites?: string[];
  learning_objectives?: string[];
  syllabus_summary?: string;
  career_outlook?: {
    disclaimer: string;
    roles: string[];
    skills_summary: string;
  };
  icon_key: string;
  sort_order: number;
  status: 'active' | 'archived' | 'draft';
  is_core_catalogue: number;
  is_public_syllabus?: number;
  estimated_duration?: string;
  tools_and_technologies?: string[];
  public_sections?: PublicCourseSectionsConfig;
  publish_status?: PublishStatus;
  scheduled_at?: string | null;
  module_count?: number;
  lesson_count?: number;
  completed_count?: number;
  progress_pct?: number;
}

export interface PublicCourseModuleSummary {
  id: number;
  title: string;
  description: string;
  sort_order: number;
  chapters: Array<{
    id: number;
    title: string;
    summary: string;
    duration_minutes: number;
    sort_order: number;
  }>;
}

export interface PublicCourseRoadmapStageSummary {
  id: number;
  stage_key: RoadmapStageKey;
  title: string;
  description: string;
  sort_order: number;
  estimated_hours: number;
  topics: string[];
  required_skills: string[];
  practical_tasks: string[];
  milestone_checkpoints: string[];
  linked_project_title: string | null;
}

export interface PublicCourseDetail {
  id: number;
  slug: string;
  public_slug: string;
  title: string;
  short_description: string;
  full_description: string;
  intro_markdown: string;
  syllabus_summary: string;
  estimated_duration: string;
  prerequisites: string[];
  learning_objectives: string[];
  tools_and_technologies: string[];
  skills: string[];
  career_outlook: {
    disclaimer: string;
    roles: string[];
    skills_summary: string;
  };
  icon_key: string;
  public_sections: PublicCourseSectionsConfig;
  modules: PublicCourseModuleSummary[];
  roadmap_stages: PublicCourseRoadmapStageSummary[];
  projects: Array<{
    id: number;
    title: string;
    level: string;
    objective: string;
    skills: string[];
    tools: string[];
    estimated_hours: number;
  }>;
  module_count: number;
  chapter_count: number;
  total_estimated_hours: number;
  is_preview?: boolean;
}

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  topicTag?: string;
  explanation?: string;
}

export interface LessonItem {
  id: number;
  module_id: number;
  course_id: number;
  title: string;
  summary: string;
  content_markdown: string;
  video_url: string | null;
  practical_exercise: string | null;
  code_example: string | null;
  code_language: string | null;
  diagram_svg: string | null;
  assignment_prompt: string | null;
  quiz_questions: QuizQuestion[];
  duration_minutes: number;
  sort_order: number;
  is_published: number;
  publish_status?: PublishStatus;
  scheduled_at?: string | null;
  version?: number;
  updated_at?: string;
  updated_by?: string | null;
  published_at?: string | null;
  published_by?: string | null;
  requires_review?: number;
  badge?: 'NEW' | 'UPDATED' | 'REVIEW' | null;
  attachments?: LessonAttachmentItem[];
  completed?: boolean;
  quiz_score?: number | null;
  assignment_submission?: string | null;
  mentor_feedback?: string | null;
  assignment_score?: number | null;
}

export interface ModuleItem {
  id: number;
  course_id: number;
  title: string;
  description: string;
  sort_order: number;
  is_published: number;
  publish_status?: PublishStatus;
  scheduled_at?: string | null;
  version?: number;
  updated_at?: string;
  lessons: LessonItem[];
}

export interface NotebookSectionPage {
  pageNumber: number;
  sectionLabel: string;
  heading: string;
  simpleIntro: string;
  hinglishNote?: string;
  keyDefinitions: Array<{ term: string; meaning: string }>;
  stepByStep: string[];
  realWorldExample: string;
  tableData?: { headers: string[]; rows: string[][] };
  codeOrFormula?: { label: string; language: string; snippet: string };
  diagramSvg?: string;
  commonMistakes: string[];
  tipsAndShortcuts: string[];
  summaryPoints: string[];
  practiceQuestions: string[];
  interviewQuestions: Array<{ q: string; hint: string }>;
  quickRevision: string[];
}

export interface NotebookChapterData {
  chapterLabel: string;
  chapterTitle: string;
  subtitle: string;
  estimatedReadMinutes: number;
  pages: NotebookSectionPage[];
}

export interface StudentNoteHighlight {
  id: string;
  pageNumber: number;
  snippet: string;
  note?: string;
  createdAt: string;
}

export interface StudentNoteState {
  bookmarks: number[];
  highlights: StudentNoteHighlight[];
  last_page: number;
  completed: boolean;
}

export interface NoteItem {
  id: number;
  course_id: number;
  course_title?: string;
  module_id: number | null;
  module_title?: string | null;
  lesson_id: number | null;
  lesson_title?: string | null;
  title: string;
  description: string;
  scope: NoteScope;
  is_paid: number;
  price_inr: number;
  content_markdown: string;
  notebook_data?: NotebookChapterData | null;
  student_state?: StudentNoteState;
  has_custom_pdf?: boolean;
  unlocked?: boolean;
  pending_payment?: boolean;
  is_published?: number;
  publish_status?: PublishStatus;
  scheduled_at?: string | null;
  source_type?: string;
  version: number;
  updated_at: string;
  updated_by?: string | null;
  published_at?: string | null;
  published_by?: string | null;
  badge?: 'NEW' | 'UPDATED' | null;
}

export interface RoadmapStageItem {
  id: number;
  course_id: number;
  stage_key: RoadmapStageKey;
  title: string;
  description: string;
  sort_order: number;
  estimated_hours: number;
  topics: string[];
  required_skills: string[];
  practical_tasks: string[];
  milestone_checkpoints: string[];
  required_lesson_ids: number[];
  min_assessment_score: number;
  linked_project_title: string | null;
  next_action_label: string | null;
  is_published: number;
  publish_status?: PublishStatus;
  scheduled_at?: string | null;
  version?: number;
  updated_at?: string;
  badge?: 'NEW' | 'UPDATED' | null;
  completed?: boolean;
  eligible?: boolean;
  missing_requirements?: string[];
}

export interface PracticeExerciseItem {
  id: number;
  course_id: number;
  module_id: number | null;
  lesson_id: number | null;
  title: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  sandbox_type: 'web' | 'javascript' | 'checklist';
  instructions_markdown: string;
  steps: string[];
  starter_code: string;
  solution_code: string;
  challenge_prompt: string;
  is_published: number;
  submission?: {
    id: number;
    submission_text: string;
    submission_code: string;
    status: 'submitted' | 'reviewed';
    score: number | null;
    mentor_feedback: string | null;
    updated_at: string;
  } | null;
}

export type AssessmentQuestionType =
  | 'mcq'
  | 'multi_select'
  | 'true_false'
  | 'fill_blank'
  | 'short_answer'
  | 'long_answer'
  | 'matching'
  | 'code'
  | 'practical';

export interface AssessmentQuestion {
  id: string;
  type: AssessmentQuestionType;
  topicTag: string;
  prompt: string;
  options?: string[];
  correctIndex?: number;
  correctIndices?: number[];
  correctBool?: boolean;
  acceptedAnswers?: string[];
  pairs?: Array<{ left: string; right: string }>;
  rightOptions?: string[];
  starterCode?: string;
  explanation: string;
  points: number;
}

export interface AssessmentSessionItem {
  id: number;
  assessment_id: number;
  mode: 'practice' | 'graded';
  assessment_version: number;
  snapshot_title: string;
  snapshot_instructions: string;
  snapshot_passing_score: number;
  snapshot_duration_minutes: number;
  snapshot_negative_marking_pct: number;
  questions: AssessmentQuestion[];
  status: 'in_progress' | 'submitted' | 'expired';
  started_at: string;
  expires_at: string | null;
}

export interface AssessmentItem {
  id: number;
  course_id: number;
  module_id: number | null;
  title: string;
  assessment_type: 'chapter_quiz' | 'module_test' | 'final_exam' | 'practical_assignment';
  description: string;
  instructions?: string;
  questions: AssessmentQuestion[];
  passing_score: number;
  max_attempts: number;
  duration_minutes?: number;
  negative_marking_pct?: number;
  randomize_questions?: number;
  randomize_options?: number;
  available_from?: string | null;
  available_until?: string | null;
  results_published?: number;
  allow_practice_mode: number;
  is_published: number;
  publish_status?: PublishStatus;
  scheduled_at?: string | null;
  version?: number;
  updated_at?: string;
  badge?: 'NEW' | 'UPDATED' | 'EXAM' | null;
  window_state?: 'upcoming' | 'open' | 'closed';
  active_session?: AssessmentSessionItem | null;
  attempts?: AssessmentAttemptItem[];
}

export interface AssessmentAttemptItem {
  id: number;
  session_id?: number | null;
  assessment_id: number;
  assessment_title?: string;
  assessment_version?: number;
  course_id: number;
  course_title?: string;
  student_id?: number;
  student_code?: string;
  student_name?: string;
  mode: 'practice' | 'graded';
  answers: Record<string, unknown>;
  objective_score: number | null;
  final_score: number | null;
  results_published?: number;
  weak_topics: string[];
  subjective_status: 'none' | 'pending_grading' | 'graded';
  mentor_feedback: string | null;
  graded_by: string | null;
  created_at: string;
  graded_at: string | null;
}

export interface ProjectBriefItem {
  id: number;
  course_id: number;
  course_title?: string;
  title: string;
  level: 'Beginner' | 'Intermediate' | 'Advanced' | 'Portfolio' | 'Real-World';
  objective: string;
  skills: string[];
  tools: string[];
  milestones: string[];
  expected_output: string;
  grading_criteria: string[];
  estimated_hours: number;
  is_published: number;
}

export interface CourseResourceItem {
  id: number;
  course_id: number;
  course_title?: string;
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
  is_published: number;
}

export interface GlossaryTermItem {
  id: number;
  course_id: number;
  course_title?: string;
  term: string;
  definition: string;
  hinglish_note: string | null;
  example_usage: string | null;
}

export interface CareerGuideItem {
  id: number;
  course_id: number | null;
  course_title?: string | null;
  category:
    | 'Resume'
    | 'Portfolio'
    | 'GitHub'
    | 'Technical Interview'
    | 'HR Interview'
    | 'Communication'
    | 'Freelancing'
    | 'Job Prep'
    | 'Career Roadmap';
  title: string;
  content_markdown: string;
  qa_items: Array<{ question: string; guidance: string }>;
  sort_order: number;
}

export interface StudyPlanItem {
  id: number;
  student_id: number;
  course_id: number | null;
  course_title?: string | null;
  day_of_week: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';
  focus_topic: string;
  target_minutes: number;
  completed: number;
  notes: string | null;
  updated_at: string;
}

export interface AiContentDraftItem {
  id: number;
  course_id: number;
  course_title?: string;
  draft_kind: 'lesson' | 'notebook' | 'assessment' | 'project_brief';
  title: string;
  payload: Record<string, unknown>;
  status: 'draft' | 'published' | 'discarded';
  created_by: string;
  created_at: string;
  published_at: string | null;
}

export interface PaymentRecord {
  id: number;
  student_id: number;
  student_code?: string;
  student_name?: string;
  course_id: number;
  course_title?: string;
  note_id: number | null;
  note_title?: string | null;
  purchase_type: 'note' | 'course_bundle';
  amount_inr: number;
  upi_id: string;
  utr: string;
  paid_at: string;
  has_screenshot: boolean;
  status: PaymentStatus;
  admin_remark: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface ProjectFileItem {
  id: number;
  project_id: number;
  file_name: string;
  mime_type: string;
  file_size: number;
  file_kind: 'thumbnail' | 'screenshot' | 'document' | 'archive' | 'video';
  created_at: string;
}

export interface ProjectReviewItem {
  id: number;
  project_id: number;
  admin_name: string;
  status: ProjectStatus;
  private_feedback: string | null;
  public_feedback: string | null;
  rating: number | null;
  reviewed_at: string;
}

export interface StudentProject {
  id: number;
  student_id: number;
  student_display_name?: string;
  student_code?: string;
  course_id: number;
  course_title?: string;
  title: string;
  short_description: string;
  full_details: string;
  category: string;
  technologies: string[];
  thumbnail_url: string | null;
  demo_video_url: string | null;
  github_url: string | null;
  live_url: string | null;
  status: ProjectStatus;
  is_public: number;
  public_consent: number;
  anonymous_author: number;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
  files?: ProjectFileItem[];
  latest_review?: ProjectReviewItem | null;
}

export interface PublicShowcaseProject {
  id: number;
  title: string;
  short_description: string;
  full_details: string;
  category: string;
  course_id: number;
  course_title: string;
  technologies: string[];
  author_label: string;
  thumbnail_url: string | null;
  screenshot_urls: string[];
  github_url: string | null;
  live_url: string | null;
  demo_video_url: string | null;
  public_feedback: string | null;
  rating: number | null;
  submitted_at: string | null;
}

export interface NotificationItem {
  id: number;
  title: string;
  message: string;
  badge_label?: string | null;
  audience_type?: string | null;
  course_id?: number | null;
  module_id?: number | null;
  link_view: string | null;
  link_entity_id: number | null;
  is_read: number;
  created_at: string;
}

export interface StudentProfile {
  id: number;
  student_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  avatar_url: string | null;
  must_change_password: number;
  status: AccountStatus;
  valid_from: string;
  valid_until: string;
  last_login_at: string | null;
  created_at: string;
}

export type FeeAdjustmentType = 'charge' | 'discount' | 'scholarship' | 'waiver' | 'correction';
export type FeePaymentMethod = 'upi' | 'bank_transfer' | 'cash' | 'card';
export type FeePaymentStatus = 'pending' | 'approved' | 'rejected' | 'refunded';
export type FeePaymentSource = 'student_claim' | 'admin_entry';

export interface FeeAdjustmentItem {
  id: number;
  fee_account_id: number;
  student_id: number;
  adjustment_type: FeeAdjustmentType;
  amount_paise: number;
  amount_inr: number;
  description: string;
  created_by: string;
  created_at: string;
}

export interface FeeInstallmentItem {
  id: number;
  fee_account_id: number;
  student_id: number;
  installment_number: number;
  title: string;
  amount_paise: number;
  amount_inr: number;
  paid_inr: number;
  remaining_inr: number;
  due_date: string;
  status: 'Upcoming' | 'Due' | 'Partially Paid' | 'Paid' | 'Overdue';
}

export interface FeePaymentItem {
  id: number;
  fee_account_id: number;
  student_id: number;
  student_code?: string;
  student_name?: string;
  amount_paise: number;
  amount_inr: number;
  payment_method: FeePaymentMethod;
  entry_source: FeePaymentSource;
  reference_no: string | null;
  paid_at: string;
  has_screenshot: boolean;
  status: FeePaymentStatus;
  receipt_number: string | null;
  student_note: string | null;
  admin_remark: string | null;
  verified_by: string | null;
  verified_at: string | null;
  refunded_by: string | null;
  refunded_at: string | null;
  refund_reason: string | null;
  previous_outstanding_inr: number | null;
  new_outstanding_inr: number | null;
  created_at: string;
}

export interface FeeLedgerSummary {
  has_plan: boolean;
  fee_account_id: number | null;
  base_fee_inr: number;
  registration_fee_inr: number;
  additional_charges_inr: number;
  discounts_inr: number;
  scholarships_inr: number;
  waivers_inr: number;
  total_payable_inr: number;
  verified_paid_inr: number;
  refunded_inr: number;
  net_paid_inr: number;
  pending_claims_inr: number;
  outstanding_inr: number;
  progress_pct: number;
  next_due_date: string | null;
  overdue_count: number;
  status: 'unassigned' | 'paid' | 'partial' | 'unpaid' | 'overdue';
  notes: string;
}

export type StudentImportFieldKey =
  | 'fullName'
  | 'studentId'
  | 'email'
  | 'phone'
  | 'password'
  | 'assignedCourses'
  | 'status'
  | 'validFrom'
  | 'validUntil'
  | 'address'
  | 'enrollmentDate'
  | 'totalFeeInr'
  | 'discountInr'
  | 'notes';

export type StudentImportMode = 'add_only' | 'update_existing' | 'skip_duplicates' | 'valid_only';

export interface StudentImportRowNormalized {
  rowNumber: number;
  studentId: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  password: string | null;
  assignedCourseIds: number[];
  assignedCourseTitles: string[];
  status: 'active' | 'inactive';
  archived: boolean;
  validFrom: string;
  validUntil: string;
  address: string | null;
  enrollmentDate: string | null;
  totalFeeInr: number | null;
  discountInr: number | null;
  notes: string | null;
}

export interface StudentImportRowPreview {
  rowNumber: number;
  raw: Record<string, string>;
  normalized: StudentImportRowNormalized | null;
  rowStatus: 'valid_new' | 'valid_update' | 'duplicate' | 'invalid';
  existingStudentIdDb?: number | null;
  errors: string[];
  warnings: string[];
}

export interface StudentImportPreviewResponse {
  fileName: string;
  totalRows: number;
  validNewCount: number;
  validUpdateCount: number;
  duplicateCount: number;
  invalidCount: number;
  detectedHeaders: string[];
  suggestedMapping: Record<string, StudentImportFieldKey | ''>;
  rows: StudentImportRowPreview[];
}

export interface StudentImportBatchItem {
  id: number;
  file_name: string;
  import_mode: string;
  total_rows: number;
  imported_count: number;
  updated_count: number;
  skipped_count: number;
  failed_count: number;
  status: 'completed' | 'failed';
  error_summary: string | null;
  imported_by: string;
  created_at: string;
}

export interface RetainedFinancialRecordItem {
  id: number;
  original_student_pk: number;
  student_code: string;
  record_kind: 'fee_payment' | 'note_payment' | 'fee_account_summary';
  receipt_or_ref: string | null;
  amount_inr: number;
  status: string;
  paid_at: string | null;
  summary_json: string;
  retained_reason: string;
  deleted_by: string;
  deleted_at: string;
}

export interface AdditionalCourseItem {
  id: number;
  slug: string;
  title: string;
  short_description: string;
  duration_text: string;
  eligibility: string;
  syllabus_highlights: string[];
  fee_info: string;
  sort_order: number;
  is_published: number;
  created_at: string;
  updated_at: string;
}

export interface BranchItem {
  id: number;
  branch_code: string;
  name: string;
  city: string;
  address: string;
  contact_phone: string;
  courses_summary: string;
  timings: string;
  status: 'active' | 'inactive';
  is_public: number;
  created_at: string;
  updated_at: string;
}

export interface BatchItem {
  id: number;
  course_id: number;
  course_title?: string;
  branch_id: number | null;
  branch_name?: string | null;
  batch_code: string;
  batch_name: string;
  instructor_name: string;
  schedule_text: string;
  start_date: string;
  end_date: string;
  status: 'active' | 'completed' | 'archived';
  student_count?: number;
  created_at: string;
  updated_at: string;
}

export type AttendanceStatus = 'present' | 'absent' | 'late' | 'excused';

export interface StudentAttendanceRecord {
  id: number;
  course_id: number;
  course_title?: string;
  batch_id: number | null;
  batch_name?: string | null;
  student_id: number;
  student_code?: string;
  student_name?: string;
  attendance_date: string;
  status: AttendanceStatus;
  remarks: string | null;
  marked_by: string;
  created_at: string;
  updated_at: string;
}

export type IdCardTemplateKey = 'royal_gold' | 'white_navy' | 'minimal_premium';
export type IdCardOrientation = 'horizontal' | 'vertical';
export type IdCardStatus = 'valid' | 'revoked' | 'reissued';

export interface StudentIdCardItem {
  id: number;
  student_id: number;
  student_code?: string;
  student_name?: string;
  card_number: string;
  verification_token: string;
  template_key: IdCardTemplateKey;
  orientation: IdCardOrientation;
  issue_date: string;
  valid_until: string;
  primary_course_title: string;
  batch_name: string;
  admission_number: string;
  emergency_contact: string;
  has_photo?: boolean;
  photo_url?: string | null;
  status: IdCardStatus;
  display_status?: 'Valid' | 'Expired' | 'Revoked';
  revoked_reason: string | null;
  generated_by: string;
  revoked_by: string | null;
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublicStudentCardVerification {
  valid: boolean;
  institute_name: string;
  contact_phone: string;
  student_name: string;
  student_id: string;
  primary_course: string;
  issue_date: string;
  valid_until: string;
  status: 'Valid' | 'Expired' | 'Revoked';
  revoked_reason: string | null;
  card_number: string;
}

export interface CertificateItem {
  id: number;
  certificate_code: string;
  verification_token: string;
  student_id: number;
  course_id: number;
  student_name_snapshot: string;
  student_code_snapshot: string;
  course_title_snapshot: string;
  issue_date: string;
  grade_remark: string;
  status: 'valid' | 'revoked';
  revoked_reason: string | null;
  issued_by: string;
  revoked_by: string | null;
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublicCertificateVerification {
  found: boolean;
  institute_name: string;
  certificate_code: string;
  student_name: string;
  student_id: string;
  course_name: string;
  issue_date: string;
  grade_remark: string;
  status: 'Valid' | 'Revoked';
  revoked_reason: string | null;
}

export type AdmissionEnquiryStatus =
  | 'New'
  | 'Contacted'
  | 'Interested'
  | 'Follow-up Required'
  | 'Admitted'
  | 'Not Interested';

export interface AdmissionEnquiryItem {
  id: number;
  student_name: string;
  mobile: string;
  email: string | null;
  interested_course: string;
  preferred_branch: string;
  preferred_batch: string;
  qualification: string;
  message: string;
  status: AdmissionEnquiryStatus;
  assigned_to: string;
  follow_up_notes: string;
  is_duplicate: number;
  converted_student_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface FranchiseInquiryItem {
  id: number;
  applicant_name: string;
  organization_name: string;
  mobile: string;
  email: string | null;
  city: string;
  state: string;
  experience: string;
  message: string;
  status: 'New' | 'Contacted' | 'Under Review' | 'Approved' | 'Closed';
  admin_notes: string;
  created_at: string;
  updated_at: string;
}

export interface GalleryItem {
  id: number;
  title: string;
  category: 'Institute' | 'Classroom' | 'Lab' | 'Events' | 'Student Activities' | 'Approved Projects';
  caption: string;
  image_url: string;
  is_published: number;
  sort_order: number;
  created_at: string;
}

export interface FacultyProfileItem {
  id: string;
  name: string;
  designation: string;
  specialization: string;
  bio: string;
}

export interface InstituteAchievementItem {
  id: string;
  title: string;
  year: string;
  description: string;
}

export interface InstituteSiteConfig {
  institute_name: string;
  tagline: string;
  contact_phone: string;
  student_id_prefix: string;
  about_intro: string;
  vision: string;
  mission: string;
  teaching_methodology: string;
  infrastructure: string;
  training_approach: string;
  faculty: FacultyProfileItem[];
  achievements: InstituteAchievementItem[];
  franchise_enabled: boolean;
  franchise_intro: string;
  franchise_benefits: string[];
  franchise_requirements: string[];
  stats_display_note: string;
  razorpay_enabled: boolean;
  razorpay_key_id: string;
}


