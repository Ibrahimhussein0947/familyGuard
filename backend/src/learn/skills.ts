/** The skills paths written for this app. The AI teaches a step; the outline and the project are fixed, so they exist without it. */
export interface Track { id: string; group: string; name: string; steps: string[]; project: string }
const t = (id: string, group: string, name: string, steps: string[], project: string): Track => ({ id, group, name, steps, project });

export const TRACKS: Track[] = [
  t('basics', 'Programming', 'Programming basics', ['What a program is', 'Variables', 'Decisions', 'Loops', 'Functions'], 'Write steps that guess a number someone is thinking of.'),
  t('python', 'Programming', 'Python', ['Printing and variables', 'Numbers and text', 'if and else', 'Loops and lists', 'Functions'], 'A quiz that asks five questions and counts the score.'),
  t('javascript', 'Programming', 'JavaScript', ['Values and variables', 'Decisions and loops', 'Functions', 'Arrays and objects', 'A web page that reacts'], 'A button on a page that counts clicks.'),
  t('java', 'Programming', 'Java', ['A first class', 'Types and variables', 'Control flow', 'Methods', 'Objects'], 'A small program that keeps student marks.'),
  t('cpp', 'Programming', 'C++', ['A first program', 'Variables and input', 'Decisions and loops', 'Functions', 'Arrays'], 'A calculator for four operations.'),
  t('dsa', 'Programming', 'Data structures and algorithms', ['Lists and arrays', 'Stacks and queues', 'Searching', 'Sorting', 'How fast is it?'], 'Sort your classmates\' heights by hand and write the steps.'),
  t('ai', 'Artificial intelligence', 'AI fundamentals', ['What AI is and is not', 'Data', 'Learning from examples', 'Generative AI', 'Using AI responsibly'], 'Find three places AI is used near you and one risk of each.'),
  t('ml', 'Artificial intelligence', 'Machine and deep learning', ['Features and labels', 'Training and testing', 'Mistakes and bias', 'Neural networks', 'Checking a model'], 'Make rules to sort fruit from a small table, then test them on new fruit.'),
  t('robotics', 'Technology', 'Robotics and IoT', ['Sensors', 'Motors and actions', 'Control loops', 'Connected devices', 'Safety'], 'Design on paper a system that waters a plant when the soil is dry.'),
  t('security', 'Technology', 'Cybersecurity', ['Strong passwords', 'Scam messages', 'Privacy', 'Updates and backups', 'Ethics of security'], 'Write a short guide to spotting a fake prize message.'),
  t('software', 'Technology', 'Software and cloud', ['From idea to app', 'Versions and teamwork', 'Testing', 'What the cloud is', 'Looking after software'], 'Plan a small app for your school: screens, users and tests.'),
  t('business', 'Life skills', 'Entrepreneurship and money', ['Needs and ideas', 'Costs and price', 'Saving and budgeting', 'Talking to customers', 'Honest business'], 'Budget a small market stall for one week.'),
  t('thinking', 'Life skills', 'Communication and thinking', ['Listening', 'Explaining clearly', 'Asking good questions', 'Checking facts', 'Solving a problem step by step'], 'Explain to a family member how to do something you learned.'),
];

export const COACH_MODES = ['SKILL', 'VOCABULARY', 'GRAMMAR', 'READING', 'WRITING', 'CONVERSATION', 'TRANSLATE', 'ASSESS', 'CONCEPT', 'RESEARCH_QUESTIONS', 'STRUCTURE', 'CITATIONS', 'CAREER'] as const;
export type CoachMode = (typeof COACH_MODES)[number];
export const LANGUAGE_MODES: readonly CoachMode[] = ['VOCABULARY', 'GRAMMAR', 'READING', 'WRITING', 'CONVERSATION', 'TRANSLATE', 'ASSESS'];

const LANGUAGE_TASK: Record<string, string> = {
  VOCABULARY: 'Teach a few useful words with an example sentence each, then ask the pupil to use one.',
  GRAMMAR: 'Explain one grammar point and give a short exercise.',
  READING: 'Give a very short passage and ask one question about it.',
  WRITING: 'Correct the pupil\'s writing and explain each mistake and why, not only the right version.',
  CONVERSATION: 'Have a simple conversation, one or two sentences at a time, and gently explain mistakes.',
  TRANSLATE: 'Translate what the pupil writes and explain one difference between the two languages.',
  ASSESS: 'Ask one question at a time to find the pupil\'s level, and after five say what to practise. Do not give a formal grade.',
};
const RESEARCH_TASK: Record<string, string> = {
  CONCEPT: 'Explain the idea, then ask one question that makes the pupil think critically about it.',
  RESEARCH_QUESTIONS: 'Help turn the topic into three researchable questions and say why each is one.',
  STRUCTURE: 'Show how to structure the assignment, without writing it for the pupil.',
  CITATIONS: 'Teach how to cite and reference, using made-up examples clearly marked as examples.',
};

export const coachTask = (mode: CoachMode, target: string, track?: Track, step?: number) => {
  if (mode === 'SKILL') return ` You are teaching the skills path "${track!.name}", step "${track!.steps[step!]}". This is allowed even though it is not a school subject. Teach it with a small practical exercise and ask the pupil to try.`;
  if (LANGUAGE_MODES.includes(mode)) return ` The pupil is practising ${target}. ${LANGUAGE_TASK[mode]}`;
  if (mode === 'CAREER') return ' The pupil asks about jobs and studies. Describe the schooling, school subjects, skills and a small project to try. Mention several paths, never say the pupil is or is not suited to one, and suggest talking to a teacher or family member.';
  return ` You are a research helper. ${RESEARCH_TASK[mode]} You have no access to books or the internet now. NEVER name or invent a book, article, author, web address or statistic as a source. ` +
    'If asked for references, say you cannot check any, and teach how to find them in a library or with a teacher.';
};
