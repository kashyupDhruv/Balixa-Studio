export interface PlatformCareerGuideSeed {
  category:
    | 'Resume'
    | 'Portfolio'
    | 'GitHub'
    | 'Technical Interview'
    | 'HR Interview'
    | 'Communication'
    | 'Freelancing'
    | 'Job Prep';
  title: string;
  content_markdown: string;
  qa_items: Array<{ question: string; guidance: string }>;
  sort_order: number;
}

const DISCLAIMER =
  'Educational guidance only — designed to strengthen your readiness. Bright Future Computer Training Centre does not guarantee job offers, internships, or specific income outcomes.';

export const PLATFORM_CAREER_GUIDES: PlatformCareerGuideSeed[] = [
  {
    category: 'Resume',
    title: 'Engineering & Creative Resume Structure That Passes Human Review',
    sort_order: 1,
    content_markdown: `### Clear 1-Page Impact Structure
Hiring managers spend ~15–25 seconds on an initial resume scan. Avoid multi-column progress-bar skill ratings (e.g., "HTML 80%"). Instead write measurable work:

- **Header**: Name, City/Time Zone, Email, GitHub, Portfolio URL.
- **Projects (Top Priority for Learners)**: Action verb + Problem solved + Stack used + Concrete proof (tests passing, size limits defended, live link).
- **Skills Grouped by Layer**: Languages, Frameworks/Tools, Databases, Core Concepts.
- **Education & Certifications**: Clean chronological listing.

*${DISCLAIMER}*`,
    qa_items: [
      {
        question: 'Should I put percentage skill bars like "React 85%" on my resume?',
        guidance: 'No — percentage bars feel subjective. Show concrete projects built using React instead.',
      },
      {
        question: 'How long should a student or early-career resume be?',
        guidance: 'Strictly one clean, scannable A4/Letter page with consistent spacing and zero typos.',
      },
    ],
  },
  {
    category: 'Portfolio',
    title: 'Portfolio Presentation & Case Study Storytelling',
    sort_order: 2,
    content_markdown: `### Turning Class Assignments into Compelling Case Studies
A screenshot gallery alone leaves reviewers guessing your real contribution. Structure every portfolio project around:
1. **The Problem**: What real pain point or constraint did you tackle?
2. **Architecture / Craft Decisions**: Why did you select SQLite vs localStorage, or 85mm lighting vs wide lens?
3. **Challenges & Fixes**: One honest bug or bottleneck you diagnosed and resolved.
4. **Proof**: Clean screenshots, demo video, or testable GitHub link.

*${DISCLAIMER}*`,
    qa_items: [
      {
        question: 'How many portfolio projects are better than 10 unfinished clones?',
        guidance: 'Three polished, thoughtfully documented original projects consistently outperform 10 generic calculator/to-do clones.',
      },
    ],
  },
  {
    category: 'GitHub',
    title: 'GitHub Repository Hygiene & Professional Commits',
    sort_order: 3,
    content_markdown: `### Making Your Codebase Welcoming to Reviewers
Before sharing any repository link on applications:
- Include a crisp \`README.md\` with Setup Steps, Architecture Overview, and 2 clean screenshots.
- Keep secrets, \`.env\`, \`node_modules/\`, and local \`.db\` files inside \`.gitignore\`.
- Write descriptive commits (\`feat: add magic-byte PDF verification\`) rather than \`fix1\`, \`asdf\`.

*${DISCLAIMER}*`,
    qa_items: [
      {
        question: 'What is the quickest red flag reviewers notice on GitHub?',
        guidance: 'Missing READMEs, committed node_modules folders, or hardcoded API keys inside public commits.',
      },
    ],
  },
  {
    category: 'HR Interview',
    title: 'HR & Behavioral Interviews (STAR Method)',
    sort_order: 4,
    content_markdown: `### Structuring Clear Answers Under Pressure
Use the **STAR** framework whenever asked "Tell me about a challenge you solved":
- **S (Situation)**: Brief context (1 sentence).
- **T (Task)**: Your exact responsibility.
- **A (Action)**: Concrete steps YOU took to debug, design, or communicate.
- **R (Result)**: Measurable outcome or key lesson learned.

*${DISCLAIMER}*`,
    qa_items: [
      {
        question: 'How do you answer "Tell me about a mistake or bug you made"?',
        guidance: 'Own it plainly without blaming teammates, explain how you isolated the root cause, and describe the safeguard/test you added so it cannot repeat.',
      },
    ],
  },
  {
    category: 'Communication',
    title: 'Clear Client & Team Technical Communication',
    sort_order: 5,
    content_markdown: `### Explaining Complex Choices Simply
Strong collaborators translate technical trade-offs into user impact. When reporting status: state **what works today**, **what is blocked (if anything)**, and **the concrete next milestone**.

*${DISCLAIMER}*`,
    qa_items: [
      {
        question: 'How should I ask a mentor or senior developer for debugging help?',
        guidance: 'Share: 1) What you expected, 2) Exact error message/output, 3) What 2 things you already verified.',
      },
    ],
  },
  {
    category: 'Freelancing',
    title: 'Freelancing & Independent Project Foundations',
    sort_order: 6,
    content_markdown: `### Protecting Scope, Timelines & Quality
Before writing code, editing footage, or modeling for a freelance client:
- Put exact deliverables, revision counts (e.g., 2 rounds), and milestone checkpoints in writing.
- Confirm asset ownership and payment schedules upfront before delivering raw source files.
- Never promise impossible turnaround timelines — pad realistic review buffer.

*${DISCLAIMER}*`,
    qa_items: [
      {
        question: 'How do new freelancers avoid endless unpaid revisions?',
        guidance: 'Define scope boundaries and maximum revision rounds cleanly in a written project brief before kickoff.',
      },
    ],
  },
  {
    category: 'Job Prep',
    title: 'Internship & Entry-Level Preparation Rhythm',
    sort_order: 7,
    content_markdown: `### Sustainable Weekly Preparation System
Replace random panic cramming with steady weekly habits:
- **2 blocks/week**: Deep concept study + Handwritten Notebook revision.
- **2 blocks/week**: Practical Sandbox exercises + Quiz weak-topic fixes.
- **1 block/week**: Portfolio project progress + GitHub cleanup.

*${DISCLAIMER}*`,
    qa_items: [
      {
        question: 'When am I ready to start applying for internships?',
        guidance: 'Once you have 2–3 end-to-end projects you can explain deeply from scratch and consistent fundamentals in your chosen track.',
      },
    ],
  },
];
